/**
 * tools/resync-calibration/config.mjs
 *
 * Phase 5 标定候选空间与共享工具（单一真相）。plan.mjs（dry-run 计划器）与
 * replay.mjs（静态重放 runner）共用；默认值必须与 extension/core/kb-debt-core.mjs
 * DEFAULT_CONFIG 及设计文档一致。
 */

export const KNOB_MATRIX = [
  { name: 'volumeUnit', defaultValue: 'bytes', scanRange: ['bytes', 'log2'], impact: '决定 transcript 增量如何映射到漂移体量；log2 会压缩超大消息。' },
  { name: 'weightCurve', defaultValue: 'linear', scanRange: ['linear', 'piecewise-1.5x', 'cap-64KB'], impact: '控制 drift 随上下文体量的增长斜率与封顶。' },
  { name: 'l1Threshold', defaultValue: 8192, scanRange: [4096, 8192, 12288, 16384], impact: '首次建议再入 KB 的触发点。' },
  { name: 'l2Threshold', defaultValue: 24576, scanRange: [16384, 24576, 32768, 49152], impact: '贴真状态（强提醒）的触发点。' },
  { name: 'cooldown', defaultValue: 1, scanRange: [1, 2, 3, 4], impact: '两次注入间最少间隔的检查点（回合）数。' },
  { name: 'l2Snapshot', defaultValue: 'off', scanRange: ['off', 'topology-only', 'topology+lastSync'], impact: 'L2 空发现时是否用 KB 健康态快照替代。' },
  { name: 'selfPacedBudget', defaultValue: 'off', scanRange: ['off', 'soft-hint', 'hard-clamp'], impact: '模型自报 budget 是否参与阈值计算。' },
  { name: 'stallTicks', defaultValue: 2, scanRange: [2, 3, 4], impact: 'KB flow 实例停滞判定所需的连续检查点数。' },
];

export const BASELINE = {
  volumeUnit: 'bytes',
  weightCurve: 'linear',
  l1Threshold: 8192,
  l2Threshold: 24576,
  cooldown: 1,
  l2Snapshot: 'off',
  selfPacedBudget: 'off',
  stallTicks: 2,
};

export const CANDIDATES = [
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

export const METRICS = ['misrouteRate', 'noiseRate', 'dropDelta', 'hitRate', 'stormRate'];

export const GATES = [
  { name: 'validity', rule: 'L1 < L2 且 cooldown >= 1' },
  { name: 'noise', rule: 'noiseRate <= baseline_noiseRate + 5%' },
  { name: 'misroute', rule: 'misrouteRate <= baseline_misrouteRate + 3%' },
  { name: 'drop', rule: 'dropDelta >= 0（候选不劣于基线）' },
  { name: 'hit', rule: 'hitRate >= baseline_hitRate（或 >= 70%）' },
  { name: 'storm', rule: 'stormRate <= 5%' },
];

/** 影响债注入「触发时机」、且 core 当前可确定性静态标定的参数字段。 */
export const TIMING_FIELDS = ['l1Threshold', 'l2Threshold', 'cooldown', 'weightCurve'];

/** 非触发时机字段被候选改动时的跳过原因（no silent cap：runner 必打印）。 */
export const NON_TIMING_SKIP = {
  volumeUnit: '单位变换需阈值配套缩放，首期不静态标定（体量整形改用 weightCurve）',
  l2Snapshot: '仅影响 L2 注入内容而非触发时机，分布指标无差异',
  selfPacedBudget: 'core DEFAULT_CONFIG 未接入该旋钮，需先扩展 core 才能标定',
  stallTicks: '属催办链 evaluateFlowStall，非债注入分布指标',
};

/** 候选参数的完整对象（未覆盖字段继承基线）。 */
export function makeCandidate(label, overrides) {
  return { label, ...BASELINE, ...overrides };
}

/** 候选与基线的差异字段（结构化）。 */
export function diffParams(baseline, candidate) {
  const diffs = [];
  for (const key of Object.keys(baseline)) {
    if (baseline[key] !== candidate[key]) diffs.push({ key, from: baseline[key], to: candidate[key] });
  }
  return diffs;
}

/** 结构化 diff → 人类可读字符串数组（plan.mjs 打印用）。 */
export function formatDiffs(diffs) {
  return diffs.map((d) => `${d.key}: ${d.from} -> ${d.to}`);
}
