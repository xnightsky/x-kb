#!/usr/bin/env node
/*
 * debt.test.mjs — kb-debt-core.mjs 判定 reducer 的确定性测试
 * @module skills-def/kb/tests/debt.test
 *
 * 非动态/非 LLM：纯函数直接 import 调用，无子进程、无状态文件
 * 用法 node tests/debt.test.mjs （或 pnpm -F @skill/kb run test:debt）
 *
 * @behavior 退出码契约
 *   Given 跑完全部断言 When 任一断言抛错 Then exit 1，全部通过则 exit 0
 */

import assert from 'node:assert/strict';
import {
  evaluateKbDebt,
  KB_MARKER_RE,
  isKbDoctorCommand,
  isKbSkillPath,
  DEFAULT_STATE,
} from '../extension/core/kb-debt-core.mjs';

let pass = 0;
let fail = 0;
const ok = (n) => { pass++; console.log(`OK   ${n}`); };
const bad = (n, e) => { fail++; console.log(`FAIL ${n}: ${e.message}`); };

const ARM = { kbSync: true };          // 一次 KB 同步 = arm / re-arm
const V = (n) => ({ volume: n });      // 一次漂移检查点

/**
 * 把一串检查点事件喂给 reducer，线程化状态，收集每步状态与注入。
 * @param {object[]} events @param {object} [cfg]
 * @returns {{state: object, states: object[], injections: (object|null)[]}}
 */
const seq = (events, cfg = {}) => {
  let state = null;
  const states = [];
  const injections = [];
  for (const e of events) {
    const r = evaluateKbDebt(state, e, cfg);
    state = r.nextState;
    states.push(state);
    injections.push(r.injection);
  }
  return { state, states, injections };
};

// 1. 休眠：从未 arm（无 kbSync）→ 不累加、永不注入（没 engage 过 KB 就没有可漂移的基准）。
try {
  const { states, injections } = seq([V(99999), V(99999), V(99999)]);
  assert.equal(states.at(-1).armed, false, '从未 arm');
  assert.equal(states.at(-1).kbDebt, 0, '休眠期债恒 0（即使体量很大）');
  assert.equal(injections.filter(Boolean).length, 0, '休眠期永不注入');
  ok('休眠（未 arm 不累加不提醒）');
} catch (e) { bad('dormant', e); }

// 2. arm：首个 kbSync → armed、刷新 lastKbSyncTick、本步不注入。
try {
  const r = evaluateKbDebt(null, ARM);
  assert.equal(r.nextState.armed, true, '首个 kbSync → armed');
  assert.equal(r.injection, null, 'arm 步不注入');
  assert.equal(r.nextState.lastKbSyncTick, r.nextState.tick, '刷新 lastKbSyncTick');
  ok('arm（首次 KB 触发开启计数）');
} catch (e) { bad('arm', e); }

// 3. arm 后累加：漂移按 volume 单调累加。
try {
  const { states } = seq([ARM, V(6), V(6), V(6)]);
  assert.equal(states[1].kbDebt, 6, 'arm 后首检查点债=volume');
  assert.equal(states[3].kbDebt, 18, '三检查点累加=18');
  ok('arm 后累加（漂移体量·相关性无关）');
} catch (e) { bad('accumulate after arm', e); }

// 4. 阈值 + 单调升级 L1→L2（arm 后）。
try {
  const cfg = { thresholds: [10, 20], cooldown: 1, maxLevel: 2 };
  const { injections, states } = seq([ARM, V(6), V(6), V(6), V(6)], cfg);
  assert.equal(injections[0], null, 'arm 步不注入');
  assert.equal(injections[1], null, 'tick2 debt6<10 不注入');
  assert.equal(injections[2]?.level, 1, 'tick3 debt12≥10 → L1');
  assert.equal(injections[3], null, 'tick4 debt18<20 不注入');
  assert.equal(injections[4]?.level, 2, 'tick5 debt24≥20 → 升级 L2');
  assert.equal(states[4].reminderLevel, 2, 'reminderLevel 升到 2');
  ok('阈值 + 单调升级 L1→L2');
} catch (e) { bad('threshold/escalation', e); }

// 5. 冷却：warm-up + 注入间冷却。
try {
  const cfg = { thresholds: [10, 10], cooldown: 3, maxLevel: 2 };
  const { injections } = seq([ARM, V(6), V(6), V(6), V(6), V(6), V(6)], cfg);
  assert.equal(injections[1], null, 'tick2 越阈但 warm-up 冷却未到 → 不注入');
  assert.equal(injections[2]?.level, 1, 'tick3 冷却到 → L1');
  assert.equal(injections[3], null, 'tick4 刚注入 → 注入间冷却抑制');
  assert.equal(injections[5]?.level, 2, 'tick6 冷却再到 → L2');
  ok('冷却（warm-up + 注入间）');
} catch (e) { bad('cooldown', e); }

// 6. 终态稳定：封顶 L2 后不再注入。
try {
  const cfg = { thresholds: [10, 10], cooldown: 1, maxLevel: 2 };
  const { injections, states } = seq([ARM, V(12), V(12), V(12), V(12)], cfg);
  assert.equal(injections.filter(Boolean).length, 2, '最多注入 2 次（L1+L2）');
  assert.equal(states.at(-1).reminderLevel, 2, '封顶 reminderLevel=2');
  assert.equal(injections.at(-1), null, '封顶后不再注入');
  ok('终态稳定（封顶不再注入）');
} catch (e) { bad('terminal', e); }

// 7. re-arm：arm→漂移→L1→再 kbSync 归零（仍 armed）→ 重新从 L1 起。
try {
  const cfg = { thresholds: [10, 10], cooldown: 1, maxLevel: 2 };
  const { injections, states } = seq([ARM, V(6), V(6), ARM, V(6), V(6)], cfg);
  assert.equal(injections[2]?.level, 1, 'tick3 注入 L1');
  assert.equal(injections[3], null, 'tick4 再 kbSync 归零、不注入');
  assert.equal(states[3].kbDebt, 0, '再同步 → 债清零');
  assert.equal(states[3].armed, true, '再同步后仍 armed');
  assert.equal(injections[5]?.level, 1, '归零后重新从 L1 起（re-arm）');
  ok('再同步归零 re-arm（多路再入不残留档位）');
} catch (e) { bad('re-arm', e); }

// 8. 健壮性：null 种子不崩；DEFAULT_STATE（冻结）作入参不被原地改。
try {
  const r = evaluateKbDebt(null, V(5));
  assert.equal(r.nextState.tick, 1, 'null 种子 → tick=1');
  evaluateKbDebt(DEFAULT_STATE, ARM);
  assert.equal(DEFAULT_STATE.armed, false, 'DEFAULT_STATE 不被原地改');
  ok('健壮性（null 种子 + 不改入参）');
} catch (e) { bad('robustness', e); }

// 9. 检测原语：marker 限 assistant 由 adapter 保证，这里只验正则/谓词本身。
try {
  assert.equal(KB_MARKER_RE.test('一行 **[kb-routing]** L0'), true, '宣告头命中');
  assert.equal(KB_MARKER_RE.test('plain kb-routing 文本'), false, '裸文本不命中');
  assert.equal(isKbDoctorCommand('node skills-def/kb/helper/kb-doctor.mjs --digest'), true, 'kb-doctor 命中');
  assert.equal(isKbDoctorCommand('ls -la'), false, '普通命令不命中');
  assert.equal(isKbSkillPath('skills-def/kb/kb-recall/SKILL.md'), true, 'kb-* skill 路径命中');
  assert.equal(isKbSkillPath('skills-def/kb/docs/plans/x.md'), false, 'kb 文档（非 skill）不命中');
  ok('检测原语 KB_MARKER_RE / isKbDoctorCommand / isKbSkillPath');
} catch (e) { bad('detection primitives', e); }

// 10. 链路停滞判定：evaluateFlowStall 纯函数。
try {
  const { evaluateFlowStall, DEFAULT_CONFIG } = await import('../extension/core/kb-debt-core.mjs');

  // a) 首见实例 staleTicks=0 不触发
  const r1 = evaluateFlowStall(null, [{ name: 'a', mtimeMs: 100 }]);
  assert.deepEqual(r1.nextSeen, { a: { mtimeMs: 100, staleTicks: 0 } });
  assert.deepEqual(r1.stalled, [], '首见不触发催办');

  // b) 连续 2 次 mtime 不变 → 恰第 2 次触发 stalled
  const r2 = evaluateFlowStall(r1.nextSeen, [{ name: 'a', mtimeMs: 100 }]);
  assert.deepEqual(r2.nextSeen, { a: { mtimeMs: 100, staleTicks: 1 } });
  assert.deepEqual(r2.stalled, [], '第 2 次仍不到阈值');
  const r3 = evaluateFlowStall(r2.nextSeen, [{ name: 'a', mtimeMs: 100 }]);
  assert.deepEqual(r3.nextSeen, { a: { mtimeMs: 100, staleTicks: 2 } });
  assert.deepEqual(r3.stalled, ['a'], '第 3 次（连续第 2 次未推进）触发催办');

  // c) 第 3 次不重复触发
  const r4 = evaluateFlowStall(r3.nextSeen, [{ name: 'a', mtimeMs: 100 }]);
  assert.deepEqual(r4.nextSeen, { a: { mtimeMs: 100, staleTicks: 3 } });
  assert.deepEqual(r4.stalled, [], '已到点过的实例不再重复触发');

  // d) mtime 变化归零后再停 2 次又触发
  const r5 = evaluateFlowStall(r4.nextSeen, [{ name: 'a', mtimeMs: 200 }]);
  assert.deepEqual(r5.nextSeen, { a: { mtimeMs: 200, staleTicks: 0 } }, 'mtime 变 → 归零');
  const r6 = evaluateFlowStall(r5.nextSeen, [{ name: 'a', mtimeMs: 200 }]);
  const r7 = evaluateFlowStall(r6.nextSeen, [{ name: 'a', mtimeMs: 200 }]);
  assert.deepEqual(r7.stalled, ['a'], '归零后再停 2 次再次触发');

  // e) 实例消失从 nextSeen 剔除
  const r8 = evaluateFlowStall(r7.nextSeen, []);
  assert.deepEqual(r8.nextSeen, {}, '消失实例被剔除');
  assert.deepEqual(r8.stalled, [], '消失不触发');

  ok('链路停滞判定 evaluateFlowStall');
} catch (e) { bad('flow stall', e); }

console.log(`\ndebt test: ${pass} ok, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
