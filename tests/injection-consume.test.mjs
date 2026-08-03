#!/usr/bin/env node
/* injection-consume.test.mjs — 投影 staleness → reducer 输入的纯映射单测 */
import assert from 'node:assert/strict';
import { stalenessReducerConfig, stalenessVolume, isConfigDriveBroken, classifyInjectionLoad, configDriveBrokenNote, injectionModelArgs } from '../extension/core/kb-injection-consume.mjs';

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

// 8. classifyInjectionLoad：把 injection-policy 加载原始信号分成断链成因桶
//    （区分「无拓扑 cwd」与「真 CLI 失败」——210-WARN 首抓暴露的标签缺陷根因）
try {
  // spawn 抛错（ENOENT/超时）→ CLI 真不可达
  assert.equal(classifyInjectionLoad({ spawnThrew: true }), 'cli-unreachable', 'spawn 抛错 → cli-unreachable');
  // exit≠0 但 body 是 {ok:false, 拓扑文件不存在} → 此 cwd 未接入 x-kb
  assert.equal(classifyInjectionLoad({ status: 1, parsed: { ok: false, errors: ['拓扑文件不存在: /x/.kb-topology.example.yaml'] } }), 'no-topology', '拓扑文件不存在 → no-topology');
  // exit≠0 且 body 是其它 ok:false（schema 校验失败等）→ CLI 执行报错（非拓扑缺失）
  assert.equal(classifyInjectionLoad({ status: 1, parsed: { ok: false, errors: ['schema 校验失败: cli.hook 非法'] } }), 'cli-error', '其它 ok:false → cli-error');
  // exit≠0 且无可解析 body → CLI 真不可达（与 spawn 抛错同桶）
  assert.equal(classifyInjectionLoad({ status: 1, parsed: null }), 'cli-unreachable', 'exit≠0 无 body → cli-unreachable');
  // exit0 + 有投影 + configPresent=false → 有拓扑但无 injection 块（②）
  assert.equal(classifyInjectionLoad({ status: 0, parsed: { kinds: { staleness: { mode: 'off' } }, configPresent: false } }), 'no-injection-block', 'configPresent=false → no-injection-block');
  // exit0 + 有投影 + configPresent 缺省(视为存在) → 正常
  assert.equal(classifyInjectionLoad({ status: 0, parsed: { kinds: { staleness: { mode: 'emit' } } } }), 'ok', 'configPresent 缺省 → ok');
  assert.equal(classifyInjectionLoad({ status: 0, parsed: { kinds: {}, configPresent: true } }), 'ok', 'configPresent=true → ok');
  ok('classifyInjectionLoad：五桶分类真值表');
} catch (e) { bad('classifyInjectionLoad', e); }

// 9. configDriveBrokenNote：成因 → 准确文案 + 是否投影级（决定 ×5 塌成 ×1）
try {
  assert.equal(configDriveBrokenNote('ok'), null, 'ok → 无告警');
  const noTopo = configDriveBrokenNote('no-topology');
  assert.equal(noTopo.projectionLevel, true, 'no-topology 是投影级失败 → 塌成一行');
  assert.match(noTopo.message, /未接入 x-kb 拓扑/, 'no-topology 文案点明「未接入 x-kb 拓扑」');
  assert.doesNotMatch(noTopo.message, /改 .*\.kb-topology\.yaml/, 'no-topology 文案不得再叫人「改 .kb-topology.yaml」（无此文件）');
  const unreach = configDriveBrokenNote('cli-unreachable');
  assert.equal(unreach.projectionLevel, true, 'cli-unreachable 是投影级失败');
  assert.match(unreach.message, /不可达|无法执行/, 'cli-unreachable 文案点明 CLI 不可达');
  const cliErr = configDriveBrokenNote('cli-error');
  assert.equal(cliErr.projectionLevel, true, 'cli-error 是投影级失败');
  assert.match(cliErr.message, /报错/, 'cli-error 文案点明执行报错');
  const noBlock = configDriveBrokenNote('no-injection-block');
  assert.equal(noBlock.projectionLevel, false, 'no-injection-block 按格报（非投影级）');
  assert.match(noBlock.message, /cli\.hook\.injection 配置块/, 'no-injection-block 文案点明缺 injection 配置块');
  // projection-partial：投影已加载但缺某格（adapter 按格兜底用；非 classifyInjectionLoad 产出）
  const partial = configDriveBrokenNote('projection-partial');
  assert.equal(partial.projectionLevel, false, 'projection-partial 按格报');
  assert.match(partial.message, /投影已加载/, 'projection-partial 文案点明投影已加载但缺该格');
  ok('configDriveBrokenNote：成因→文案+投影级');
} catch (e) { bad('configDriveBrokenNote', e); }

// 10. injectionModelArgs：KB_MODEL 通用 seam → --model 参数（未置位零变化）
try {
  assert.deepEqual(injectionModelArgs({}), [], 'KB_MODEL 未置位 → 不加参数（默认行为零变化）');
  assert.deepEqual(injectionModelArgs({ KB_MODEL: '' }), [], 'KB_MODEL 空串 → 不加参数');
  assert.deepEqual(injectionModelArgs({ KB_MODEL: 'deepseek-v4-flash' }), ['--model', 'deepseek-v4-flash'], 'KB_MODEL 置位 → --model <slug>');
  ok('injectionModelArgs：KB_MODEL seam 真值表');
} catch (e) { bad('injectionModelArgs', e); }

console.log(`\ninjection-consume test: ${pass} ok, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
