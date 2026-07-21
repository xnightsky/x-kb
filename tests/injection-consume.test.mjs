#!/usr/bin/env node
/* injection-consume.test.mjs — 投影 staleness → reducer 输入的纯映射单测 */
import assert from 'node:assert/strict';
import { stalenessReducerConfig, stalenessVolume, isConfigDriveBroken } from '../extension/core/kb-injection-consume.mjs';

let pass = 0, fail = 0;
const ok = (n) => { pass++; console.log(`OK   ${n}`); };
const bad = (n, e) => { fail++; console.log(`FAIL ${n}: ${e.message}`); };

// 1. 完整阈值 → [arm,hard] + cooldown
try {
  const cfg = stalenessReducerConfig({ mode: 'emit', thresholds: { volumeUnit: 'bytes', arm: 8192, hard: 24576, cooldown: 1 } });
  assert.deepEqual(cfg, { thresholds: [8192, 24576], cooldown: 1 });
  ok('stalenessReducerConfig：完整阈值映射');
} catch (e) { bad('reducerConfig 完整', e); }

// 2. 缺 arm/hard → 不设 thresholds（留 DEFAULT_CONFIG 兜底）；缺 cooldown 同理
try {
  assert.deepEqual(stalenessReducerConfig({ thresholds: { volumeUnit: 'turns' } }), {});
  assert.deepEqual(stalenessReducerConfig({}), {});
  assert.deepEqual(stalenessReducerConfig(null), {});
  assert.deepEqual(stalenessReducerConfig({ thresholds: { arm: 5, hard: 10 } }), { thresholds: [5, 10] });
  ok('stalenessReducerConfig：缺字段留空兜底');
} catch (e) { bad('reducerConfig 缺字段', e); }

// 3. volumeUnit 折算：turns→恒 1；bytes/缺省→原字节量
try {
  assert.equal(stalenessVolume({ thresholds: { volumeUnit: 'turns' } }, 9999), 1);
  assert.equal(stalenessVolume({ thresholds: { volumeUnit: 'bytes' } }, 9999), 9999);
  assert.equal(stalenessVolume({ thresholds: {} }, 9999), 9999);
  assert.equal(stalenessVolume(null, 42), 42);
  ok('stalenessVolume：turns→1 / bytes→原量');
} catch (e) { bad('stalenessVolume', e); }

// 4. 配置驱动断链检测：矩阵声称 ⚙ 却没载到投影 = adapter 正静默退回硬编码（矩阵撒谎）
try {
  assert.equal(isConfigDriveBroken('pi', 'staleness', null), true, 'pi.staleness 是 ⚙，投影 null → 断链');
  assert.equal(isConfigDriveBroken('pi', 'staleness', { mode: 'emit' }), false, '投影在手 → 不算断链');
  ok('isConfigDriveBroken：⚙ 格投影缺失即断链');
} catch (e) { bad('isConfigDriveBroken 断链', e); }

// 5. 非 ⚙ 格（硬编码/未接/未知）投影缺失是常态，不得误报
try {
  assert.equal(isConfigDriveBroken('claude', 'staleness', null), true, 'claude.staleness 已 ⚙ → 无投影即断链');
  assert.equal(isConfigDriveBroken('kimi', 'nudge', null), true, 'kimi.nudge 已 ⚙（global 降级已接）→ 无投影即断链');
  assert.equal(isConfigDriveBroken('nosuchhost', 'staleness', null), false, '未知 host → 不炸不误报');
  assert.equal(isConfigDriveBroken('pi', 'nosuchkind', null), false, '未知 kind(能力矩阵无此键) → 不炸不误报');
  ok('isConfigDriveBroken：非 ⚙ 格不误报');
} catch (e) { bad('isConfigDriveBroken 不误报', e); }

// 6. configPresent 第4参：区分「有投影但无 injection 配置块」与「正常配置驱动」
try {
  // ⚙ 格：有投影但 configPresent=false → 仍算断链（拓扑根本没 injection 块）
  assert.equal(isConfigDriveBroken('pi', 'staleness', { mode: 'emit' }, false), true, 'pi.staleness 有投影但 configPresent=false → 断链');
  // ⚙ 格：有投影且 configPresent=true → 正常
  assert.equal(isConfigDriveBroken('pi', 'staleness', { mode: 'emit' }, true), false, 'pi.staleness 有投影且 configPresent=true → 正常');
  // ⚙ 格：configPresent=false 同样算断链（kimi.nudge 翻 ⚙ 后接替原反例位）
  assert.equal(isConfigDriveBroken('kimi', 'nudge', null, false), true, 'kimi.nudge 已 ⚙，configPresent=false 也断链');
  ok('isConfigDriveBroken：configPresent 第4参真值表');
} catch (e) { bad('isConfigDriveBroken configPresent', e); }

// 7. 不传第4参时结果与旧断言一致（向后兼容）
try {
  assert.equal(isConfigDriveBroken('pi', 'staleness', null), true, '向后兼容：pi.staleness null → 断链');
  assert.equal(isConfigDriveBroken('pi', 'staleness', { mode: 'emit' }), false, '向后兼容：pi.staleness 有投影 → 正常');
  assert.equal(isConfigDriveBroken('kimi', 'nudge', null), true, '向后兼容：kimi.nudge 已 ⚙ → 无投影即断链');
  assert.equal(isConfigDriveBroken('nosuchhost', 'staleness', null), false, '向后兼容：未知 host → 不误报');
  ok('isConfigDriveBroken：不传第4参向后兼容');
} catch (e) { bad('isConfigDriveBroken 向后兼容', e); }

console.log(`\ninjection-consume test: ${pass} ok, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
