#!/usr/bin/env node
/*
 * calibration.test.mjs — resync 静态重放标定 runner 的确定性测试
 * 非动态/非 LLM：纯函数直接 import，无子进程、无真模型。
 * 用法 node tests/calibration.test.mjs
 */
import assert from 'node:assert/strict';
import { synthScenarios } from '../tools/resync-calibration/synth.mjs';
import { shapeVolume, paramsToConfig, replayScenario, computeMetrics, classifyCandidate } from '../tools/resync-calibration/replay.mjs';
import { makeCandidate } from '../tools/resync-calibration/config.mjs';

let pass = 0;
let fail = 0;
const ok = (n) => { pass++; console.log(`OK   ${n}`); };
const bad = (n, e) => { fail++; console.log(`FAIL ${n}: ${e.message}`); };

// 1. 合成场景基本形态
try {
  const scenarios = synthScenarios();
  assert.ok(Array.isArray(scenarios) && scenarios.length >= 7, '至少 7 个场景');
  for (const sc of scenarios) {
    assert.ok(typeof sc.name === 'string' && sc.name.length > 0, '场景有名字');
    assert.ok(Array.isArray(sc.events) && sc.events.length > 0, `${sc.name} 有事件`);
    for (const e of sc.events) {
      assert.equal(typeof e.kbSync, 'boolean', 'event.kbSync 是布尔');
      if (e.kbSync) assert.equal(e.volume, 0, 'kbSync 事件 volume=0');
    }
  }
  const names = scenarios.map((s) => s.name);
  for (const need of ['dormant', 'arm-drift-l1-l2', 're-arm', 'storm', 'healthy']) {
    assert.ok(names.includes(need), `覆盖场景 ${need}`);
  }
  ok('合成场景基本形态与覆盖');
} catch (e) { bad('synth scenarios', e); }

// 2. 体量整形 shapeVolume
try {
  assert.equal(shapeVolume(5000, 'linear'), 5000, 'linear 原样');
  assert.equal(shapeVolume(8192, 'piecewise-1.5x'), 8192, 'piecewise 拐点前原样');
  assert.equal(shapeVolume(8192 + 1000, 'piecewise-1.5x'), 8192 + 1500, 'piecewise 拐点后 1.5x');
  assert.equal(shapeVolume(70000, 'cap-64KB'), 65536, 'cap 封顶 64KB');
  assert.equal(shapeVolume(50000, 'cap-64KB'), 50000, 'cap 以下原样');
  ok('体量整形 shapeVolume');
} catch (e) { bad('shapeVolume', e); }

// 3. paramsToConfig 只映射 core 认的字段
try {
  const cfg = paramsToConfig(makeCandidate('x', { l1Threshold: 4096, l2Threshold: 16384, cooldown: 2 }));
  assert.deepEqual(cfg.thresholds, [4096, 16384], 'thresholds 映射');
  assert.equal(cfg.cooldown, 2, 'cooldown 映射');
  ok('paramsToConfig 字段映射');
} catch (e) { bad('paramsToConfig', e); }

// 4. replayScenario 在基线参数下的注入序列（arm-drift-l1-l2）
try {
  const base = makeCandidate('baseline', {});
  const sc = synthScenarios().find((s) => s.name === 'arm-drift-l1-l2');
  const inj = replayScenario(sc.events, base);
  assert.equal(inj.length, 2, '注入 2 次（L1 + L2）');
  assert.deepEqual(inj.map((i) => i.level), [1, 2], '先 L1 后 L2');
  assert.deepEqual(inj.map((i) => i.tick), [2, 3], 'tick=2 触发 L1、tick=3 触发 L2');
  // dormant 场景：从不 arm → 零注入
  const dorm = synthScenarios().find((s) => s.name === 'dormant');
  assert.equal(replayScenario(dorm.events, base).length, 0, 'dormant 零注入');
  ok('replayScenario 注入序列');
} catch (e) { bad('replayScenario', e); }

// 5. computeMetrics 基线分布指标（合成样本，确定性可精确断言）
try {
  const scenarios = synthScenarios();
  const m = computeMetrics(scenarios, makeCandidate('baseline', {}));
  // storm 场景 4 次注入（>=3）→ 唯一风暴场景；7 场景 → stormRate = 1/7
  assert.ok(Math.abs(m.stormRate - 1 / 7) < 1e-6, `stormRate=1/7，实际 ${m.stormRate}`);
  assert.ok(m.levelDist.l1 > 0 && m.levelDist.l2 > 0, 'L1/L2 均有触发');
  assert.ok(m.injectFreq > 0 && m.injectFreq <= 1, 'injectFreq 在 (0,1]');
  assert.equal(m.medianArmToL1, 1, 'arm 后 1 个漂移回合即触发 L1（中位=1）');
  ok('computeMetrics 基线分布指标');
} catch (e) { bad('computeMetrics', e); }

// 6. classifyCandidate 区分可标定与需跳过
try {
  const timing = classifyCandidate(makeCandidate('低阈值下探', { l1Threshold: 4096, l2Threshold: 16384 }));
  assert.equal(timing.ok, true, '阈值候选可静态标定');
  const snap = classifyCandidate(makeCandidate('L2 健康态快照', { l2Snapshot: 'topology-only' }));
  assert.equal(snap.ok, false, 'l2Snapshot 候选需跳过');
  assert.ok(snap.skipReasons.some((r) => r.includes('l2Snapshot')), '跳过原因点名 l2Snapshot');
  const budget = classifyCandidate(makeCandidate('self-paced 软提示', { selfPacedBudget: 'soft-hint' }));
  assert.equal(budget.ok, false, 'selfPacedBudget 候选需跳过');
  ok('classifyCandidate 分类与跳过原因');
} catch (e) { bad('classifyCandidate', e); }

console.log(`\ncalibration test: ${pass} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
