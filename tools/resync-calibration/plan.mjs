#!/usr/bin/env node
/**
 * tools/resync-calibration/plan.mjs
 *
 * Dry-run 计划器：枚举 Phase 5 behavior-replay A/B 标定候选组合并打印计划。
 * 不调用任何真实模型、网络或子进程；纯确定性输出，exit 0。
 *
 * 本脚本是“只搭框架”产物。真跑接入点（runCalibration）故意留空，
 * 需待独立 gate 批准后，再接入隔离回放 runner（基于 docs/subagent-replay-protocol.md）。
 */

// 旋钮矩阵：默认值必须与 extension/core/kb-debt-core.mjs DEFAULT_CONFIG 及设计文档一致。
const KNOB_MATRIX = [
  {
    name: 'volumeUnit',
    defaultValue: 'bytes',
    scanRange: ['bytes', 'log2'],
    impact: '决定 transcript 增量如何映射到漂移体量；log2 会压缩超大消息。',
  },
  {
    name: 'weightCurve',
    defaultValue: 'linear',
    scanRange: ['linear', 'piecewise-1.5x', 'cap-64KB'],
    impact: '控制 drift 随上下文体量的增长斜率与封顶。',
  },
  {
    name: 'l1Threshold',
    defaultValue: 8192,
    scanRange: [4096, 8192, 12288, 16384],
    impact: '首次建议再入 KB 的触发点。',
  },
  {
    name: 'l2Threshold',
    defaultValue: 24576,
    scanRange: [16384, 24576, 32768, 49152],
    impact: '贴真状态（强提醒）的触发点。',
  },
  {
    name: 'cooldown',
    defaultValue: 1,
    scanRange: [1, 2, 3, 4],
    impact: '两次注入间最少间隔的检查点（回合）数。',
  },
  {
    name: 'l2Snapshot',
    defaultValue: 'off',
    scanRange: ['off', 'topology-only', 'topology+lastSync'],
    impact: 'L2 空发现时是否用 KB 健康态快照替代。',
  },
  {
    name: 'selfPacedBudget',
    defaultValue: 'off',
    scanRange: ['off', 'soft-hint', 'hard-clamp'],
    impact: '模型自报 budget 是否参与阈值计算。',
  },
  {
    name: 'stallTicks',
    defaultValue: 2,
    scanRange: [2, 3, 4],
    impact: 'KB flow 实例停滞判定所需的连续检查点数。',
  },
];

// 基线参数（A 组），与 DEFAULT_CONFIG 对齐。
const BASELINE = {
  volumeUnit: 'bytes',
  weightCurve: 'linear',
  l1Threshold: 8192,
  l2Threshold: 24576,
  cooldown: 1,
  l2Snapshot: 'off',
  selfPacedBudget: 'off',
  stallTicks: 2,
};

// 候选组合（B 组）。每个候选只改动一个关键维度，便于归因。
const CANDIDATES = [
  { label: '低阈值下探', l1Threshold: 4096, l2Threshold: 16384 },
  { label: '高阈值上抬', l1Threshold: 12288, l2Threshold: 32768 },
  { label: '保守冷却窗', cooldown: 2 },
  { label: '更保守冷却窗', cooldown: 3 },
  { label: 'log2 压缩体量', volumeUnit: 'log2', weightCurve: 'linear' },
  { label: '分段加速权重', weightCurve: 'piecewise-1.5x' },
  { label: '64KB 封顶', weightCurve: 'cap-64KB' },
  { label: 'L2 健康态快照', l2Snapshot: 'topology-only' },
  { label: 'L2 快照+最近同步', l2Snapshot: 'topology+lastSync' },
  { label: 'self-paced 软提示', selfPacedBudget: 'soft-hint' },
  { label: 'self-paced 硬 clamp', selfPacedBudget: 'hard-clamp' },
  { label: 'stallTicks=3', stallTicks: 3 },
];

// 评估指标（与框架文档 §3 一致）。
const METRICS = [
  'misrouteRate',
  'noiseRate',
  'dropDelta',
  'hitRate',
  'stormRate',
];

// 判定门（与框架文档 §5 一致）。
const GATES = [
  { name: 'validity', rule: 'L1 < L2 且 cooldown >= 1' },
  { name: 'noise', rule: 'noiseRate <= baseline_noiseRate + 5%' },
  { name: 'misroute', rule: 'misrouteRate <= baseline_misrouteRate + 3%' },
  { name: 'drop', rule: 'dropDelta >= 0（候选不劣于基线）' },
  { name: 'hit', rule: 'hitRate >= baseline_hitRate（或 >= 70%）' },
  { name: 'storm', rule: 'stormRate <= 5%' },
];

/**
 * 构造候选参数的完整对象（未覆盖字段继承基线）。
 */
function makeCandidate(label, overrides) {
  return { label, ...BASELINE, ...overrides };
}

/**
 * 列出候选与基线的差异字段。
 */
function diffParams(baseline, candidate) {
  const diffs = [];
  for (const key of Object.keys(baseline)) {
    if (baseline[key] !== candidate[key]) {
      diffs.push(`${key}: ${baseline[key]} -> ${candidate[key]}`);
    }
  }
  return diffs;
}

/**
 * 生成一个 A/B 标定计划项。
 */
function buildPlanItem(index, candidateSpec) {
  const candidate = makeCandidate(candidateSpec.label, candidateSpec);
  const diffs = diffParams(BASELINE, candidate);
  const isValid = candidate.l1Threshold < candidate.l2Threshold && candidate.cooldown >= 1;

  return {
    run: index + 1,
    baseline: BASELINE,
    candidate,
    diffs,
    isValid,
    metrics: METRICS,
    gates: GATES.map((g) => ({ name: g.name, rule: g.rule })),
    killConditions: [
      'A/B 掉分：dropDelta < 0 且统计显著',
      '噪声超收益：misrouteRate + noiseRate 超过 hitRate 收益',
      '注入风暴：stormRate > 5% 或单会话注入 >= 3 次占比过高',
    ],
    fallback: isValid
      ? '若触发杀死条件，退 L1-only；仍超标则退纯 SessionStart'
      : '组合无效，直接拒绝',
  };
}

/**
 * 真跑接入点（dry-run 阶段故意为空实现）。
 * 待独立 gate 批准后，在此接入隔离回放 runner。
 */
function runCalibration(planItem) {
  // 真跑时：调用隔离回放 runner，执行 A/B 两组，采集指标。
  // 本轮不实现，避免任何模型/网络/子进程调用。
  return null;
}

/**
 * 主入口：枚举并打印计划。
 */
function main() {
  console.log('=== KB Resync Behavior-Replay Calibration Plan (DRY-RUN) ===');
  console.log(`Generated: ${new Date().toISOString()}`);
  console.log(`Total candidates: ${CANDIDATES.length}`);
  console.log(`Baseline: ${JSON.stringify(BASELINE)}`);
  console.log('');
  console.log('--- Knob Matrix ---');
  for (const knob of KNOB_MATRIX) {
    console.log(`- ${knob.name}: default=${knob.defaultValue}, scan=[${knob.scanRange.join(', ')}]`);
    console.log(`  impact: ${knob.impact}`);
  }
  console.log('');
  console.log('--- A/B Runs ---');

  for (let i = 0; i < CANDIDATES.length; i++) {
    const plan = buildPlanItem(i, CANDIDATES[i]);
    console.log(`\nRun #${plan.run}`);
    console.log(`  label: ${plan.candidate.label}`);
    console.log(`  valid: ${plan.isValid}`);
    console.log(`  diffs:`);
    for (const d of plan.diffs) {
      console.log(`    - ${d}`);
    }
    console.log(`  metrics: [${plan.metrics.join(', ')}]`);
    console.log(`  gates:`);
    for (const g of plan.gates) {
      console.log(`    - ${g.name}: ${g.rule}`);
    }
    console.log(`  killConditions: [${plan.killConditions.map((c) => `"${c}"`).join(', ')}]`);
    console.log(`  fallback: ${plan.fallback}`);

    // 触发真跑接入点签名，但 dry-run 不返回任何结果。
    runCalibration(plan);
  }

  console.log('\n=== End of plan (no models/network/subprocesses invoked) ===');
  process.exit(0);
}

main();
