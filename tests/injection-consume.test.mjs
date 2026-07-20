#!/usr/bin/env node
/* injection-consume.test.mjs — 投影 staleness → reducer 输入的纯映射单测 */
import assert from 'node:assert/strict';
import { stalenessReducerConfig, stalenessVolume } from '../extension/core/kb-injection-consume.mjs';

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

console.log(`\ninjection-consume test: ${pass} ok, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
