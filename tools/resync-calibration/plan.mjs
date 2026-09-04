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

import {
  KNOB_MATRIX, BASELINE, CANDIDATES, METRICS, GATES,
  makeCandidate, diffParams, formatDiffs,
} from './config.mjs';

// 旋钮矩阵：默认值必须与 extension/core/kb-debt-core.mjs DEFAULT_CONFIG 及设计文档一致。
function buildPlanItem(index, candidateSpec) {
  const candidate = makeCandidate(candidateSpec.label, candidateSpec);
  const diffs = diffParams(BASELINE, candidate);
  const isValid = candidate.l1Threshold < candidate.l2Threshold && candidate.cooldown >= 1;

  return {
    run: index + 1,
    baseline: BASELINE,
    candidate,
    diffs: formatDiffs(diffs),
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
function runCalibration(_planItem) {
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
