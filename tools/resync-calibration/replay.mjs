#!/usr/bin/env node
/**
 * tools/resync-calibration/replay.mjs
 *
 * 静态重放标定 runner：对基线 + 可标定候选跑合成场景，统计「触发时机」分布指标，
 * 输出候选 vs 基线对比报告。复用 extension/core 纯函数，绝不调模型/网络/子进程。
 * 效果类指标（误路由/掉分）与绝对判定门不在本 runner 范围，留待真模型抽样。
 */
import { evaluateKbDebt } from '../../extension/core/kb-debt-core.mjs';
import {
  BASELINE, CANDIDATES, TIMING_FIELDS, NON_TIMING_SKIP, makeCandidate, diffParams,
} from './config.mjs';
import { synthScenarios } from './synth.mjs';
import { fileURLToPath } from 'node:url';

// 整形拐点/封顶：语义为「前 8KB 按原速、64KB 封顶」，是 weightCurve 的固定语义值，
// 独立于 l1Threshold，首期刻意不与阈值联动（若将来加同改 l1+weightCurve 的候选须一并处理）。
const PIECEWISE_KNEE = 8192;
const VOLUME_CAP = 65536;

/** weightCurve 体量整形（保持字节单位，拐点/封顶为固定语义值，不随阈值走）。 */
export function shapeVolume(volume, weightCurve) {
  const v = Math.max(0, Number(volume) || 0);
  switch (weightCurve) {
    case 'piecewise-1.5x': return v <= PIECEWISE_KNEE ? v : PIECEWISE_KNEE + (v - PIECEWISE_KNEE) * 1.5;
    case 'cap-64KB': return Math.min(v, VOLUME_CAP);
    case 'linear':
    default: return v;
  }
}

/** 候选参数 → core config（只映射 core 认的字段：thresholds / cooldown）。 */
export function paramsToConfig(params) {
  return { thresholds: [params.l1Threshold, params.l2Threshold], cooldown: params.cooldown };
}

/** 重放单个场景，返回注入序列 [{tick, level}]。 */
export function replayScenario(events, params) {
  if (params.volumeUnit && params.volumeUnit !== 'bytes') {
    throw new Error(`replayScenario 不建模 volumeUnit=${params.volumeUnit}：单位变换需阈值配套缩放，此类候选应经 classifyCandidate 跳过`);
  }
  const cfg = paramsToConfig(params);
  let state = null;
  const injections = [];
  for (const e of events) {
    const shaped = e.kbSync ? e : { volume: shapeVolume(e.volume, params.weightCurve), kbSync: false };
    const r = evaluateKbDebt(state, shaped, cfg);
    state = r.nextState;
    if (r.injection) injections.push({ tick: r.injection.tick, level: r.injection.level });
  }
  return injections;
}

function median(arr) {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** 聚合「触发时机」分布指标（无需标注、无需真模型）。 */
export function computeMetrics(scenarios, params) {
  let checkpoints = 0;
  let injects = 0;
  let l1 = 0;
  let l2 = 0;
  let stormScenarios = 0;
  const armToL1 = [];
  for (const sc of scenarios) {
    checkpoints += sc.events.length;
    const inj = replayScenario(sc.events, params);
    injects += inj.length;
    for (const i of inj) { if (i.level === 1) l1 += 1; else if (i.level === 2) l2 += 1; }
    if (inj.length >= 3) stormScenarios += 1;
    const firstL1 = inj.find((i) => i.level === 1);
    if (firstL1) {
      let armTick = 0;
      for (let t = 0; t < sc.events.length; t += 1) {
        if (sc.events[t].kbSync && t + 1 <= firstL1.tick) armTick = t + 1;
      }
      if (armTick) armToL1.push(firstL1.tick - armTick);
    }
  }
  return {
    injectFreq: checkpoints ? Number((injects / checkpoints).toFixed(4)) : 0,
    stormRate: scenarios.length ? Number((stormScenarios / scenarios.length).toFixed(6)) : 0,
    levelDist: { l1, l2 },
    medianArmToL1: median(armToL1),
  };
}

/** 候选是否只改动「触发时机」字段（可静态标定）；否则给出逐字段跳过原因。 */
export function classifyCandidate(candidate) {
  const diffs = diffParams(BASELINE, candidate);
  const skipReasons = [];
  for (const d of diffs) {
    if (!TIMING_FIELDS.includes(d.key)) {
      skipReasons.push(`${d.key}: ${NON_TIMING_SKIP[d.key] || '非触发时机字段，首期不标定'}`);
    }
  }
  return { ok: skipReasons.length === 0, skipReasons };
}

function fmt(m) {
  return `freq=${m.injectFreq} storm=${Number(m.stormRate).toFixed(3)} L1:L2=${m.levelDist.l1}:${m.levelDist.l2} armToL1=${m.medianArmToL1}`;
}

function main() {
  const wantJson = process.argv.includes('--json');
  const scenarios = synthScenarios();
  const base = computeMetrics(scenarios, makeCandidate('baseline', {}));
  const rows = [];
  const skipped = [];
  for (const spec of CANDIDATES) {
    const cand = makeCandidate(spec.label, spec);
    const { ok: okc, skipReasons } = classifyCandidate(cand);
    if (!okc) { skipped.push({ label: spec.label, skipReasons }); continue; }
    rows.push({ label: spec.label, metrics: computeMetrics(scenarios, cand) });
  }
  if (wantJson) {
    console.log(JSON.stringify({ scenarios: scenarios.length, baseline: base, candidates: rows, skipped }, null, 2));
    return;
  }
  console.log('=== Resync 静态重放标定 · 分布指标对比（合成样本）===');
  console.log(`场景数: ${scenarios.length}`);
  console.log(`\n[基线]  ${fmt(base)}`);
  console.log(`\n[可静态标定候选 vs 基线]  ${rows.length} 个`);
  const baseLine = fmt(base);
  for (const r of rows) {
    const note = fmt(r.metrics) === baseLine ? '  ⚠ 与基线无差异（当前合成样本对此旋钮无区分力，见 Task 6 真实样本校准）' : '';
    console.log(`- ${r.label.padEnd(16)} ${fmt(r.metrics)}${note}`);
  }
  console.log(`\n[首期跳过]  ${skipped.length} 个（非触发时机 / core 未接入）`);
  for (const s of skipped) console.log(`- ${s.label}: ${s.skipReasons.join('; ')}`);
  console.log('\n注：分布指标为相对比较，无绝对判定门；效果类（误路由/掉分）留待真模型抽样。');
}

// 仅在直接执行时跑 main（被 import 时不跑）。
if (process.argv[1] === fileURLToPath(import.meta.url)) main();
