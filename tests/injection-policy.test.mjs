#!/usr/bin/env node
/**
 * @file injection-policy.test.mjs — 注入策略投影基建（能力矩阵 + 纯解析器 + 交叉校验 + CLI 动词）确定性测试
 * @module tests/injection-policy
 *
 * 用法: node tests/injection-policy.test.mjs  （或 pnpm run test:injection-policy）
 */

import assert from 'node:assert/strict';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import {
  INJECTION_CAPABILITY,
  INJECTION_KINDS,
  STATEFUL_KINDS,
  INJECTION_HOSTS,
} from '../extension/core/injection-capability.mjs';
import { resolveInjectionPolicy, resolveKindConfig, deriveInjectionStatus, INJECTION_STATUS_GLYPH } from '../cli/lib/kb-injection-policy.mjs';
import { validateTopologySchema, loadTopology, baseTopologyPath } from '../cli/lib/kb-topology.mjs';
import { mergeTopology } from '../cli/lib/kb-topology-extends.mjs';
import { validateTopologyExtended } from '../cli/domain/kb-topology-validate.mjs';
import { repoRoot } from '../cli/lib/kb-paths.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const kbRoot = resolve(__dirname, '..');
const cli = join(kbRoot, 'cli', 'kb-cli.mjs');

let pass = 0, fail = 0;
const ok = (n) => { pass++; console.log(`OK   ${n}`); };
const bad = (n, e) => { fail++; console.log(`FAIL ${n}: ${e.message}`); };

// 1. 能力矩阵形状：四 host、七 kind（2026-09-04 +readanchor/readGate）；已接线断言写死
try {
  assert.deepEqual(INJECTION_KINDS, ['bootstrap', 'menu', 'staleness', 'nudge', 'flowGate', 'readanchor', 'readGate']);
  assert.deepEqual(INJECTION_HOSTS, ['claude', 'pi', 'kimi', 'codex']);
  assert.equal(STATEFUL_KINDS.has('staleness'), true);
  assert.equal(STATEFUL_KINDS.has('nudge'), true);
  assert.equal(STATEFUL_KINDS.has('readanchor'), true);   // 2026-09-04：有状态（enabled:false → shadow）
  assert.equal(STATEFUL_KINDS.has('readGate'), true);
  assert.equal(STATEFUL_KINDS.has('bootstrap'), false);
  // v1 已接线真相（设计 §四 + D3）
  assert.equal(INJECTION_CAPABILITY.claude.nudge.supported, true);
  assert.deepEqual(INJECTION_CAPABILITY.claude.nudge.allowedScopes, ['session']);
  assert.equal(INJECTION_CAPABILITY.pi.staleness.supported, true);
  assert.equal(INJECTION_CAPABILITY.pi.nudge.supported, true);       // ⚙ 已迁配置驱动
  assert.equal(INJECTION_CAPABILITY.pi.flowGate.supported, true);    // ⚙ 已迁配置驱动
  assert.equal(INJECTION_CAPABILITY.kimi.staleness.supported, true);  // ⚙ 已迁配置驱动（turns 路径）
  assert.equal(INJECTION_CAPABILITY.kimi.nudge.supported, true);      // ⚙ 已迁配置驱动（global 降级）
  assert.deepEqual(INJECTION_CAPABILITY.kimi.nudge.allowedScopes, ['global']);
  assert.equal(INJECTION_CAPABILITY.kimi.flowGate.supported, true);
  assert.deepEqual(INJECTION_CAPABILITY.pi.staleness.allowedEvents, { inject: ['context'], account: ['agent_end'] });
  assert.equal(INJECTION_CAPABILITY.codex.staleness.supported, true);      // ⚙ 2026-08-03 单列（wrapper 委托 claude adapter）
  assert.equal(INJECTION_CAPABILITY.codex.staleness.configDriven, true);
  assert.deepEqual(INJECTION_CAPABILITY.codex.staleness.allowedEvents, { inject: ['Stop'], account: ['Stop'] });
  assert.deepEqual(INJECTION_CAPABILITY.codex.nudge.allowedScopes, ['session']);
  assert.deepEqual(INJECTION_CAPABILITY.codex.flowGate.allowedEvents, { gate: ['PreToolUse'] });
  assert.equal(INJECTION_CAPABILITY.pi.readanchor.supported, true);   // ⚙ 2026-09-04 P1 接线
  assert.deepEqual(INJECTION_CAPABILITY.pi.readanchor.allowedEvents, { emit: ['context'] });
  assert.equal(INJECTION_CAPABILITY.pi.readGate.supported, true);
  assert.deepEqual(INJECTION_CAPABILITY.pi.readGate.allowedEvents, { modify: ['tool_result'] });
  assert.equal(INJECTION_CAPABILITY.claude.readanchor, undefined, 'readanchor/readGate 仅 pi 接线，其余宿主留口');
  assert.equal(INJECTION_CAPABILITY.kimi.readGate, undefined);
  ok('能力矩阵形状与 v1 已接线真相');
} catch (e) { bad('能力矩阵形状', e); }

/** 构造一份最小含 cli.hook.injection 的拓扑对象（仅解析器所需字段）。 */
function topoWith(injection) {
  return { cli: { hook: { injection } } };
}

const BASE_INJECTION = {
  policyVersion: '2026-07-20.a',
  bootstrap: { enabled: true },
  menu: { enabled: true },
  staleness: {
    enabled: false, volumeUnit: 'turns', armThreshold: 6, hardThreshold: 15, cooldownTurns: 1,
    override: [
      { when: { host: 'claude' }, then: { volumeUnit: 'bytes', armThreshold: 8192, hardThreshold: 24576, events: { inject: 'Stop', account: 'Stop' } } },
      { when: { host: 'claude', model: 'claude-haiku-4-5' }, then: { enabled: true } },
      { when: { host: 'pi' }, then: { enabled: true, volumeUnit: 'bytes', armThreshold: 8192, hardThreshold: 24576, events: { inject: 'context', account: 'agent_end' } } },
    ],
  },
  nudge: { enabled: true, stallTicks: 2, scope: 'session', events: { check: 'Stop' } },
  flowGate: { enabled: true, events: { gate: 'PreToolUse' } },
};

// 2. mode 三态：enabled×supported×有无状态
try {
  const p = resolveInjectionPolicy(topoWith(BASE_INJECTION), { host: 'claude' }, INJECTION_CAPABILITY);
  assert.equal(p.policyVersion, '2026-07-20.a');
  assert.equal(p.kinds.bootstrap.mode, 'emit');                 // enabled:true & supported
  assert.equal(p.kinds.staleness.configDriven, true, '投影输出含 configDriven（claude staleness 已迁 ⚙）');
  assert.equal(p.kinds.staleness.mode, 'shadow');               // enabled:false & 有状态 & supported
  assert.equal(p.kinds.staleness.thresholds.volumeUnit, 'bytes'); // claude override 生效
  assert.equal(p.kinds.staleness.thresholds.arm, 8192);
  assert.equal(p.kinds.staleness.thresholds.hard, 24576);
  assert.deepEqual(p.kinds.staleness.events, { inject: 'Stop', account: 'Stop' });
  assert.equal(p.kinds.nudge.mode, 'emit');
  assert.equal(p.kinds.nudge.scope, 'session');
  ok('解析器 claude：mode 三态 + override 深合并');
} catch (e) { bad('解析器 claude', e); }

// 3. 能力求交：不支持点 → mode off（无论 enabled）
try {
  const pPi = resolveInjectionPolicy(topoWith(BASE_INJECTION), { host: 'pi' }, INJECTION_CAPABILITY);
  assert.equal(pPi.kinds.staleness.mode, 'emit');               // pi override enabled:true & supported
  assert.deepEqual(pPi.kinds.staleness.events, { inject: 'context', account: 'agent_end' });
  assert.equal(pPi.kinds.nudge.mode, 'emit');                   // pi nudge 已接
  assert.equal(pPi.kinds.nudge.supported, true);
  assert.equal(pPi.kinds.flowGate.mode, 'emit');                // pi flowGate 已接
  const pKimi = resolveInjectionPolicy(topoWith(BASE_INJECTION), { host: 'kimi' }, INJECTION_CAPABILITY);
  assert.equal(pKimi.kinds.staleness.mode, 'shadow');           // kimi staleness 已接：baseline enabled:false & 有状态 → shadow
  assert.equal(pKimi.kinds.flowGate.mode, 'emit');              // kimi flowGate 已接
  ok('解析器：能力求交，不支持点 → off');
} catch (e) { bad('解析器能力求交', e); }

// 4. 最具体者胜：model 维覆盖 host 维
try {
  const p = resolveInjectionPolicy(topoWith(BASE_INJECTION), { host: 'claude', model: 'claude-haiku-4-5' }, INJECTION_CAPABILITY);
  assert.equal(p.kinds.staleness.mode, 'emit');                 // haiku override enabled:true（1 维 host + 2 维 host×model，后者更具体）
  assert.equal(p.kinds.staleness.thresholds.volumeUnit, 'bytes'); // host:claude 的 volumeUnit 仍被继承（haiku 未覆盖）
  ok('解析器：最具体者胜（model 维叠加 host 维）');
} catch (e) { bad('解析器最具体者胜', e); }

// 5. resolveKindConfig 纯合并单元：省略维=*、按 specificity 升序
try {
  const kc = {
    enabled: false,
    override: [
      { when: {}, then: { enabled: true } },                       // 0 维：匹配任意
      { when: { host: 'pi' }, then: { stallTicks: 9 } },           // 1 维
    ],
  };
  const eff = resolveKindConfig(kc, { host: 'pi' });
  assert.equal(eff.enabled, true);                       // 0 维 override 命中
  assert.equal(eff.stallTicks, 9);                       // 1 维 override 命中
  const effClaude = resolveKindConfig(kc, { host: 'claude' });
  assert.equal(effClaude.enabled, true);
  assert.equal(effClaude.stallTicks, undefined);         // host:pi 不命中 claude
  ok('resolveKindConfig：省略维=*、specificity 升序合并');
} catch (e) { bad('resolveKindConfig', e); }

// ————————————————————————————————————————————————————
// configPresent 布尔字段：区分「拓扑有 injection 块」与「完全缺失」
// ————————————————————————————————————————————————————
try {
  const withInj = resolveInjectionPolicy(topoWith(BASE_INJECTION), { host: 'pi' }, INJECTION_CAPABILITY);
  assert.equal(withInj.configPresent, true, '有 injection 块 → configPresent true');

  const noInj = resolveInjectionPolicy({}, { host: 'pi' }, INJECTION_CAPABILITY);
  assert.equal(noInj.configPresent, false, '空拓扑 → configPresent false');

  // 回归断言：空拓扑下各 kind mode 与改动前一致（只加字段不改语义）
  assert.equal(noInj.kinds.bootstrap.mode, 'off', '空拓扑 bootstrap → off');
  assert.equal(noInj.kinds.menu.mode, 'off', '空拓扑 menu → off');
  assert.equal(noInj.kinds.staleness.mode, 'shadow', '空拓扑 staleness → shadow（有状态、无 enabled 仍是 shadow）');
  assert.equal(noInj.kinds.nudge.mode, 'shadow', '空拓扑 nudge → shadow');
  assert.equal(noInj.kinds.flowGate.mode, 'off', '空拓扑 flowGate → off');
  ok('configPresent：有块 true／无块 false，且 mode 语义不变');
} catch (e) { bad('configPresent', e); }

// ── Task 3: cli.hook.injection 结构 schema 校验 ─────────────────────────

/** 断言 errors 里有含 substr 的条目。 */
const hasErr = (errors, substr) => errors.some((e) => e.includes(substr));

// 6. hook 段结构 schema：类型/未知 kind/override 形状
try {
  const good = validateTopologySchema({ version: 2, skills: {}, cli: { router: 'kb-routing', nodes: {}, flow: { machines: [] }, scenarios: [], hook: { injection: { policyVersion: 'v', staleness: { enabled: false, override: [{ when: { host: 'pi' } }] } } } } });
  assert.equal(hasErr(good, 'hook.injection'), false, 'hook 段结构合法不应报 hook 错误');

  const badType = validateTopologySchema({ version: 2, skills: {}, cli: { router: 'kb-routing', nodes: {}, flow: { machines: [] }, scenarios: [], hook: { injection: 'nope' } } });
  assert.equal(hasErr(badType, 'cli.hook.injection 必须是对象'), true);

  const badKind = validateTopologySchema({ version: 2, skills: {}, cli: { router: 'kb-routing', nodes: {}, flow: { machines: [] }, scenarios: [], hook: { injection: { frobnicate: {} } } } });
  assert.equal(hasErr(badKind, '未知 kind: frobnicate'), true);

  const badEnabled = validateTopologySchema({ version: 2, skills: {}, cli: { router: 'kb-routing', nodes: {}, flow: { machines: [] }, scenarios: [], hook: { injection: { staleness: { enabled: 'yes' } } } } });
  assert.equal(hasErr(badEnabled, 'staleness.enabled 必须是布尔'), true);

  const badOverride = validateTopologySchema({ version: 2, skills: {}, cli: { router: 'kb-routing', nodes: {}, flow: { machines: [] }, scenarios: [], hook: { injection: { nudge: { override: [{ stallTicks: 3 }] } } } } });
  assert.equal(hasErr(badOverride, 'override 条目缺少 when'), true);
  ok('hook.injection 结构 schema：类型/未知 kind/enabled/override 形状');
} catch (e) { bad('hook 结构 schema', e); }

// schema 拒绝平铺 override 条目（旧形态残留护栏）
try {
  const flatOverride = validateTopologySchema({ version: 2, skills: {}, cli: { router: 'kb-routing', nodes: {}, flow: { machines: [] }, scenarios: [], hook: { injection: { staleness: { enabled: false, override: [{ when: { host: 'pi' }, enabled: true }] } } } } });
  assert.equal(hasErr(flatOverride, '顶层键 "enabled"'), true, '平铺 override 被拒');
  const flatDouble = validateTopologySchema({ version: 2, skills: {}, cli: { router: 'kb-routing', nodes: {}, flow: { machines: [] }, scenarios: [], hook: { injection: { staleness: { enabled: false, override: [{ when: { host: 'pi' }, then: { enabled: true }, note: 'x' }] } } } } });
  assert.equal(hasErr(flatDouble, '顶层键 "note"'), true, '额外键 note 也被拒');
  ok('schema 拒绝平铺 override 条目（护栏生效）');
} catch (e) { bad('schema 平铺护栏', e); }

// 7. extends 合并：cli.hook 经 mergeTopology 存活 + 深合并（派生只写 policyVersion 也保留 base 块）
try {
  const base = { version: 2, skills: {}, cli: { router: 'kb-routing', nodes: {}, scenarios: [], hook: { injection: { policyVersion: 'a', nudge: { enabled: true, stallTicks: 2 } } } } };
  const derived = { version: 2, skills: {}, cli: { router: 'kb-routing', nodes: {}, scenarios: [], hook: { injection: { policyVersion: 'b' } } } };
  const { data, errors } = mergeTopology(base, derived);
  assert.deepEqual(errors, []);
  assert.equal(data.cli.hook.injection.policyVersion, 'b', '派生覆盖 policyVersion');
  assert.equal(data.cli.hook.injection.nudge.enabled, true, 'base 的 nudge 块深合并存活');
  assert.equal(data.cli.hook.injection.nudge.stallTicks, 2);

  // 两侧皆无 hook → 不平白加 hook 键（保护既有 deepEqual 断言）
  const plain = mergeTopology(
    { version: 2, skills: {}, cli: { router: 'kb-routing', nodes: {}, scenarios: [] } },
    { version: 2, skills: {}, cli: { router: 'kb-routing', nodes: {}, scenarios: [] } },
  );
  assert.equal('hook' in plain.data.cli, false, '两侧无 hook 时不产出该键');
  ok('extends：cli.hook 深合并存活 + 缺省不加键');
} catch (e) { bad('extends cli.hook 合并', e); }

// ── Task 5: validate 语义交叉校验接线 ────────────────────────────────

/** 最小结构合法 topology + 给定 injection 块。 */
function fullTopo(injection) {
  return {
    version: 2, skills: {},
    cli: {
      router: 'kb-routing', nodes: {}, flow: { machines: [] }, scenarios: [],
      hook: { injection },
    },
  };
}

// 8. 交叉校验经 validateTopologyExtended 生效：R1 不支持点 enabled:true
try {
  // R1 反例迁移：kimi nudge 已接线（⚙）→ override enabled:true 不再被「不支持点」拦（迁移前此例报 R1）。
  // 矩阵 15 格全 supported 后 R1 无可触发实例，此断言钉死「不误报」一侧。
  const ok1 = validateTopologyExtended(fullTopo({ nudge: { enabled: true, override: [{ when: { host: 'kimi' }, then: { enabled: true, scope: 'global' } }] } }));
  assert.equal(hasErr(ok1, '不支持点 (kimi, nudge)'), false, 'R1：kimi nudge 已接 → override enabled:true 不再误报');
  assert.equal(ok1.some((e) => e.includes('hook.injection')), false, 'kimi nudge 合法 override（enabled:true + scope:global）零错误');

  // R2：已接点 events 越白名单
  const bad2 = validateTopologyExtended(fullTopo({ flowGate: { enabled: true, override: [{ when: { host: 'kimi' }, then: { events: { gate: 'Stop' } } }] } }));
  assert.equal(hasErr(bad2, 'events.gate=Stop 不在允许集'), true, 'R2：kimi flowGate 只允许 PreToolUse');

  // R3：hard < arm
  const bad3 = validateTopologyExtended(fullTopo({ staleness: { enabled: false, armThreshold: 20, hardThreshold: 5, override: [{ when: { host: 'claude' }, then: { events: { inject: 'Stop', account: 'Stop' } } }] } }));
  assert.equal(hasErr(bad3, 'hardThreshold(5) < armThreshold(20)'), true, 'R3：hard<arm');

  // R4：nudge scope 越 allowedScopes
  const bad4 = validateTopologyExtended(fullTopo({ nudge: { enabled: true, scope: 'global', events: { check: 'Stop' } } }));
  assert.equal(hasErr(bad4, 'scope=global 不在允许集'), true, 'R4：claude nudge 仅 session');

  // R5：readGate paths 形状校验 + 合法放行
  const bad5 = validateTopologyExtended(fullTopo({ readGate: { enabled: false, paths: 'docs' } }));
  assert.equal(hasErr(bad5, 'paths 须为字符串数组'), true, 'R5：paths 非数组被拒');
  const bad5b = validateTopologyExtended(fullTopo({ readGate: { enabled: false, paths: ['docs', ''] } }));
  assert.equal(hasErr(bad5b, 'paths 须为字符串数组'), true, 'R5：paths 含空串被拒');
  const good5 = validateTopologyExtended(fullTopo({ readGate: { enabled: false, paths: ['${REPO_ROOT}'] } }));
  assert.equal(good5.some((e) => e.includes('paths')), false, 'R5：合法 paths 放行（nudge/kimi 既有 R4 噪声与本用例无关）');

  // 合法块不报 hook 错误（nudge 块须带 kimi scope:global override——kimi allowedScopes=['global']，
  // 缺省时 resolver 默认 scope=session 会触发 R4，与真实 base 拓扑同款写法）
  const good = validateTopologyExtended(fullTopo({
    staleness: { enabled: false, override: [{ when: { host: 'claude' }, then: { events: { inject: 'Stop', account: 'Stop' } } }, { when: { host: 'pi' }, then: { enabled: true, events: { inject: 'context', account: 'agent_end' } } }] },
    nudge: { enabled: true, scope: 'session', override: [{ when: { host: 'kimi' }, then: { scope: 'global' } }] },
  }));
  assert.equal(good.some((e) => e.includes('hook.injection')), false, '合法块无 hook 交叉校验错误');
  ok('validate 交叉校验：R1/R2/R3/R4 + 合法放行');
} catch (e) { bad('validate 交叉校验', e); }

import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

/** 在临时目录写一份运行时拓扑（extends 仓库 base），spawn CLI 并回收。 */
function runInjectionCli(cliArgs) {
  const dir = mkdtempSync(join(tmpdir(), 'kb-inj-'));
  // 直接写完整 example 的副本太重；改为 extends 仓库 base（base 自带 hook 块，Task 8 后成立）。
  writeFileSync(join(dir, '.kb-topology.yaml'), `extends: ${join(kbRoot, '.kb-topology.base.yaml')}\n`);
  const res = spawnSync(process.execPath, [cli, ...cliArgs], {
    encoding: 'utf-8',
    env: { ...process.env, X_KB_DIR: dir, X_KB_RUNTIME_TOPOLOGY_ONLY: '1' },
  });
  rmSync(dir, { recursive: true, force: true });
  return res;
}

// 9. CLI 动词：--adapter 必填校验 + JSON 投影输出
try {
  const miss = spawnSync(process.execPath, [cli, 'injection-policy', '--json'], { encoding: 'utf-8' });
  assert.equal(miss.status, 1, '缺 --adapter 退出 1');

  const res = runInjectionCli(['injection-policy', '--adapter', 'pi', '--json']);
  assert.equal(res.status, 0, res.stderr);
  const out = JSON.parse(res.stdout);
  assert.equal(out.adapter, 'pi');
  assert.equal(out.policyVersion, '2026-09-04.a');       // 来自 base 块（2026-09-04 readanchor/readGate 入块）
  assert.equal(out.kinds.staleness.mode, 'emit');        // pi override enabled:true
  assert.equal(out.kinds.staleness.thresholds.volumeUnit, 'bytes', 'pi override 镜像 adapter 现状：bytes');
  assert.equal(out.kinds.staleness.thresholds.arm, 8192, 'pi 镜像 DEFAULT_CONFIG L1=8192');
  assert.equal(out.kinds.staleness.thresholds.hard, 24576, 'pi 镜像 DEFAULT_CONFIG L2=24576');
  assert.equal(out.kinds.nudge.mode, 'emit');            // pi nudge 已接 ⚙
  assert.equal(out.kinds.flowGate.mode, 'emit');         // pi flowGate 已接 ⚙
  assert.equal(out.kinds.readanchor.mode, 'shadow');     // 2026-09-04 P1：有状态 kind 默认 enabled:false → shadow
  assert.equal(out.kinds.readGate.mode, 'shadow');
  assert.deepEqual(out.kinds.readGate.paths, [repoRoot], 'readGate paths 投影：${REPO_ROOT} 加载态已展开为仓根绝对路径');
  assert.equal(out.kinds.readanchor.maxEntries, 20, 'readanchor 清单 LRU 上限投影');
  ok('CLI injection-policy：--adapter 校验 + JSON 投影');
} catch (e) { bad('CLI injection-policy', e); }

// 9b. CLI 动词：codex 单列投影（2026-08-03，host:codex override 生效，Flash 档降频阈值）
try {
  const res = runInjectionCli(['injection-policy', '--adapter', 'codex', '--json']);
  assert.equal(res.status, 0, res.stderr);
  const out = JSON.parse(res.stdout);
  assert.equal(out.adapter, 'codex');
  assert.equal(out.kinds.staleness.mode, 'emit');            // codex override enabled:true
  assert.equal(out.kinds.staleness.thresholds.volumeUnit, 'bytes');
  assert.equal(out.kinds.staleness.thresholds.arm, 16384, 'codex 降频 L1（Flash 档标定）');
  assert.equal(out.kinds.staleness.thresholds.hard, 49152, 'codex 降频 L2');
  assert.deepEqual(out.kinds.staleness.events, { inject: 'Stop', account: 'Stop' });
  assert.equal(out.kinds.bootstrap.mode, 'emit');            // 其余四格继承 baseline
  assert.equal(out.kinds.menu.mode, 'emit');
  assert.equal(out.kinds.nudge.mode, 'emit');
  assert.equal(out.kinds.flowGate.mode, 'emit');
  ok('CLI injection-policy：codex 单列投影');
} catch (e) { bad('CLI codex 投影', e); }

// 9b-1. gpt-5.6-sol 强模型档：保留 Codex emit/events/bytes，只扩大阈值与冷却窗
try {
  const res = runInjectionCli(['injection-policy', '--adapter', 'codex', '--model', 'gpt-5.6-sol', '--json']);
  assert.equal(res.status, 0, res.stderr);
  const out = JSON.parse(res.stdout);
  assert.equal(out.kinds.staleness.mode, 'emit');
  assert.equal(out.kinds.staleness.thresholds.volumeUnit, 'bytes');
  assert.equal(out.kinds.staleness.thresholds.arm, 65536);
  assert.equal(out.kinds.staleness.thresholds.hard, 196608);
  assert.equal(out.kinds.staleness.thresholds.cooldown, 3);
  assert.deepEqual(out.kinds.staleness.events, { inject: 'Stop', account: 'Stop' });
  ok('CLI injection-policy：gpt-5.6-sol 强模型降频档');
} catch (e) { bad('CLI gpt-5.6-sol 投影', e); }

// 9c. Flash 统一档（when:{host:'*',model:deepseek-v4-flash}）：跨宿主投影生效，host 单维规则经深合并保留
try {
  // claude+flash：统一档降频阈值生效，events 继承 claude 单维规则
  const claudeFlash = JSON.parse(runInjectionCli(['injection-policy', '--adapter', 'claude', '--model', 'deepseek-v4-flash', '--json']).stdout);
  assert.equal(claudeFlash.kinds.staleness.mode, 'emit');
  assert.equal(claudeFlash.kinds.staleness.thresholds.volumeUnit, 'bytes');
  assert.equal(claudeFlash.kinds.staleness.thresholds.arm, 16384, 'claude+flash 统一档 L1');
  assert.equal(claudeFlash.kinds.staleness.thresholds.hard, 49152, 'claude+flash 统一档 L2');
  assert.deepEqual(claudeFlash.kinds.staleness.events, { inject: 'Stop', account: 'Stop' });

  // pi+flash：统一档阈值生效，但 pi 的 events（context/agent_end）不被统一档覆盖
  const piFlash = JSON.parse(runInjectionCli(['injection-policy', '--adapter', 'pi', '--model', 'deepseek-v4-flash', '--json']).stdout);
  assert.equal(piFlash.kinds.staleness.mode, 'emit');
  assert.equal(piFlash.kinds.staleness.thresholds.arm, 16384);
  assert.equal(piFlash.kinds.staleness.thresholds.hard, 49152);
  assert.deepEqual(piFlash.kinds.staleness.events, { inject: 'context', account: 'agent_end' }, 'pi 跨事件接线保留');

  // kimi+flash：spec-2 恢复 turns 基线（bytes 阈值在 turns 路径下永不触发）；nudge 从 shadow 翻 emit
  const kimiFlash = JSON.parse(runInjectionCli(['injection-policy', '--adapter', 'kimi', '--model', 'deepseek-v4-flash', '--json']).stdout);
  assert.equal(kimiFlash.kinds.staleness.mode, 'emit');
  assert.equal(kimiFlash.kinds.staleness.thresholds.volumeUnit, 'turns', 'kimi spec-2 压过统一档 bytes 阈值');
  assert.equal(kimiFlash.kinds.staleness.thresholds.arm, 6);
  assert.equal(kimiFlash.kinds.staleness.thresholds.hard, 15);
  assert.equal(kimiFlash.kinds.nudge.mode, 'emit', 'kimi+flash nudge 经统一档翻开');
  assert.equal(kimiFlash.kinds.nudge.scope, 'global', 'kimi 单维规则 scope 保留');

  // codex+flash：与 codex 单列现状一致（同阈值，事件不变）
  const codexFlash = JSON.parse(runInjectionCli(['injection-policy', '--adapter', 'codex', '--model', 'deepseek-v4-flash', '--json']).stdout);
  assert.equal(codexFlash.kinds.staleness.mode, 'emit');
  assert.equal(codexFlash.kinds.staleness.thresholds.arm, 16384);
  assert.equal(codexFlash.kinds.staleness.thresholds.hard, 49152);
  assert.deepEqual(codexFlash.kinds.staleness.events, { inject: 'Stop', account: 'Stop' });

  // 回归守卫：claude 不带 --model → 现状零变化（shadow + 8192/24576）
  const claudeDefault = JSON.parse(runInjectionCli(['injection-policy', '--adapter', 'claude', '--json']).stdout);
  assert.equal(claudeDefault.kinds.staleness.mode, 'shadow', 'claude 无 model 仍 shadow');
  assert.equal(claudeDefault.kinds.staleness.thresholds.arm, 8192);
  assert.equal(claudeDefault.kinds.staleness.thresholds.hard, 24576);
  ok('CLI injection-policy：Flash 统一档跨宿主投影');
} catch (e) { bad('CLI Flash 统一档', e); }

// —— --status 全矩阵（纯常量派生，无需拓扑）——
try {
  const res = spawnSync(process.execPath, [cli, 'injection-policy', '--status'], { encoding: 'utf-8' });
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /staleness/);
  // 图例行含全部字形（🔒/🚧 是图例不是格），只能断言数据行：四轨二十格全 ⚙
  const rows = res.stdout.split('\n').filter((l) => /^(bootstrap|menu|staleness|nudge|flowGate)\t/.test(l));
  assert.equal(rows.length, 5, '五个 kind 数据行');
  for (const r of rows) {
    assert.match(r, /⚙/, '数据行含 ⚙');
    assert.doesNotMatch(r, /🔒|🚧/, `数据行无硬编码/TODO 格: ${r}`);
  }
  ok('CLI injection-policy --status：全矩阵字形');
} catch (e) { bad('CLI --status', e); }

// CLI --explain：文本轨迹含 baseline / 命中 override / effective mode
try {
  const res = runInjectionCli(['injection-policy', '--adapter', 'claude', '--model', 'claude-haiku-4-5', '--explain']);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /staleness/);
  assert.match(res.stdout, /baseline/);
  assert.match(res.stdout, /when\{host:claude\}/);
  assert.match(res.stdout, /when\{host:claude,model:claude-haiku-4-5\}/);
  assert.match(res.stdout, /mode=EMIT/);
  assert.match(res.stdout, /staleness\s+⚙ config-driven/, '--explain 单格显阶梯字形 ⚙');
  ok('CLI injection-policy --explain：解析轨迹');
} catch (e) { bad('CLI --explain', e); }

// —— 脚本收尾计数（本行放文件最末，替代此前无 summary 的临时约定）——
// 10. base 拓扑自带 hook.injection 块且过 validateTopologyExtended（含交叉校验）
try {
  const loaded = loadTopology(baseTopologyPath);
  assert.equal(loaded.ok, true, (loaded.errors || []).join('; '));
  const inj = loaded.data.cli.hook.injection;
  assert.equal(inj.policyVersion, '2026-09-04.a');
  assert.equal(inj.staleness.override.length, 8);
  const errs = validateTopologyExtended(loaded.data);
  assert.equal(errs.some((e) => e.includes('hook.injection')), false, `base 块交叉校验须通过: ${errs.join('; ')}`);
  ok('base .kb-topology.base.yaml 自带合法 hook.injection 块');
} catch (e) { bad('base hook 块', e); }

// 11. 交叉校验闭合 model 维盲区（I1）+ 未知 host 拒绝（M2）
try {
  // I1: 坏 event 藏在 model 维 override → 现在被抓，且错误串标注 model 维
  const badModelEvt = validateTopologyExtended(fullTopo({ staleness: { enabled: false, armThreshold: 6, hardThreshold: 15, override: [{ when: { host: 'claude' }, then: { events: { inject: 'Stop', account: 'Stop' } } }, { when: { host: 'claude', model: 'claude-haiku-4-5' }, then: { events: { inject: 'BOGUS' } } }] } }));
  assert.equal(hasErr(badModelEvt, 'events.inject=BOGUS 不在允许集'), true, 'I1：model 维坏 event 被抓');
  assert.equal(hasErr(badModelEvt, 'claude/claude-haiku-4-5'), true, 'I1：错误串标注 model 维');

  // I1: 坏阈值藏在 model 维 → 被抓
  const badModelArm = validateTopologyExtended(fullTopo({ staleness: { enabled: false, override: [{ when: { host: 'claude' }, then: { events: { inject: 'Stop', account: 'Stop' } } }, { when: { host: 'claude', model: 'weak' }, then: { armThreshold: 100, hardThreshold: 5 } }] } }));
  assert.equal(hasErr(badModelArm, 'hardThreshold(5) < armThreshold(100)'), true, 'I1：model 维坏阈值被抓');

  // M2: 未知/拼错 host → 被拒（即便不带 enabled:true）
  const badHost = validateTopologyExtended(fullTopo({ staleness: { enabled: false, override: [{ when: { host: 'cluade' }, then: { armThreshold: -5 } }] } }));
  assert.equal(hasErr(badHost, 'when.host=cluade 不是已知 host'), true, 'M2：拼错 host 被拒');

  // I1 闭合：host:'*' + model 的坏值藏在通配背后 → 展开全已知 host 投影校验后被抓
  const badStarEvt = validateTopologyExtended(fullTopo({ staleness: { enabled: false, override: [{ when: { host: '*' , model: 'weak' }, then: { events: { inject: 'BOGUS' } } }] } }));
  assert.equal(hasErr(badStarEvt, 'events.inject=BOGUS 不在允许集'), true, "I1：host:'*'+model 坏 event 被抓");
  assert.equal(hasErr(badStarEvt, '/weak'), true, "I1：host:'*' 展开后错误串标注 model 维");

  // 合法 model 维 override 不误报（nudge 块带 kimi scope:global override，同 Test 8 注）
  const goodModel = validateTopologyExtended(fullTopo({
    staleness: { enabled: false, override: [{ when: { host: 'claude' }, then: { events: { inject: 'Stop', account: 'Stop' } } }, { when: { host: 'claude', model: 'claude-haiku-4-5' }, then: { enabled: true } }] },
    nudge: { enabled: true, scope: 'session', override: [{ when: { host: 'kimi' }, then: { scope: 'global' } }] },
  }));
  assert.equal(goodModel.some((e) => e.includes('hook.injection')), false, '合法 model 维 override 不误报');
  ok('validate 闭合 model 维盲区（I1）+ 未知 host 拒绝（M2）');
} catch (e) { bad('validate model 维 + 未知 host', e); }

// 12. configDriven/roadmap 字段不变量 + deriveInjectionStatus 派生
try {
  for (const host of INJECTION_HOSTS) {
    for (const kind of INJECTION_KINDS) {
      const cap = INJECTION_CAPABILITY[host][kind] ?? { roadmap: 'infeasible' };  // 缺省格 = 留口未实现（—）
      if (cap.supported === true) {
        assert.equal(typeof cap.configDriven, 'boolean', `${host}.${kind}: supported → configDriven 须布尔`);
        assert.equal('roadmap' in cap, false, `${host}.${kind}: supported → 不谈 roadmap`);
      } else {
        assert.ok(['todo', 'unverified', 'degraded', 'infeasible'].includes(cap.roadmap), `${host}.${kind}: !supported → roadmap 合法`);
        assert.notEqual(cap.configDriven, true, `${host}.${kind}: !supported → 不可 configDriven`);
      }
    }
  }
  const st = deriveInjectionStatus();
  const cells = INJECTION_HOSTS.flatMap((h) => INJECTION_KINDS.map((k) => st[h][k]));
  assert.equal(st.pi.staleness, 'config-driven', 'pi staleness = ⚙（pilot 已迁配置驱动）');
  assert.equal(st.pi.bootstrap, 'config-driven', 'pi bootstrap = ⚙');
  assert.equal(st.pi.menu, 'config-driven', 'pi menu = ⚙');
  assert.equal(st.pi.readanchor, 'config-driven', 'pi readanchor = ⚙（2026-09-04 P1）');
  assert.equal(st.pi.readGate, 'config-driven', 'pi readGate = ⚙（2026-09-04 P1）');
  assert.equal(st.claude.readanchor, 'infeasible', 'claude readanchor = —（留口未实现）');
  assert.equal(st.kimi.readGate, 'infeasible', 'kimi readGate = —（留口未实现）');
  assert.equal(st.kimi.bootstrap, 'config-driven', 'kimi bootstrap = ⚙（P-Kimi-mig 已迁）');
  assert.equal(st.kimi.menu, 'config-driven', 'kimi menu = ⚙');
  assert.equal(st.kimi.flowGate, 'config-driven', 'kimi flowGate = ⚙');
  assert.equal(cells.filter((c) => c === 'config-driven').length, 22, '五格老 kind 四轨 20 格 + pi readanchor/readGate 2 格全 ⚙');
  assert.equal(st.claude.staleness, 'config-driven', 'claude staleness = ⚙（本次迁配置驱动）');
  assert.equal(st.pi.nudge, 'config-driven', 'pi nudge = ⚙（已迁配置驱动）');
  assert.equal(st.pi.flowGate, 'config-driven', 'pi flowGate = ⚙（已迁配置驱动）');
  assert.equal(st.kimi.staleness, 'config-driven', 'kimi staleness = ⚙（turns 路径已接）');
  assert.equal(st.kimi.nudge, 'config-driven', 'kimi nudge = ⚙（global 降级已接）');
  assert.equal(st.claude.flowGate, 'config-driven', 'claude flowGate = ⚙');
  assert.equal(INJECTION_STATUS_GLYPH.hardcoded, '🔒');
  assert.equal(INJECTION_STATUS_GLYPH.todo, '🚧');
  assert.equal(INJECTION_STATUS_GLYPH.unverified, '🚧°');
  ok('configDriven/roadmap 不变量 + deriveInjectionStatus 派生');
} catch (e) { bad('configDriven/roadmap', e); }

// 13. 状态文档 §三 表镜像常量派生（改常量忘改表即红；照 base↔README 结构镜像范式）
try {
  const docPath = resolve(kbRoot, 'docs/architecture/injection-config-driven-status.md');
  const doc = readFileSync(docPath, 'utf-8').split('\n');
  const status = deriveInjectionStatus();
  const glyphOf = (cell) => cell.includes('⚙') ? '⚙' : cell.includes('🔒') ? '🔒' : cell.includes('🚧°') ? '🚧°' : cell.includes('🚧') ? '🚧' : cell.includes('—') ? '—' : '?';
  for (const kind of INJECTION_KINDS) {
    const row = doc.find((l) => l.trim().startsWith(`| \`${kind}\``));
    assert.ok(row, `状态文档表含 ${kind} 行`);
    const cells = row.split('|').slice(2, 2 + INJECTION_HOSTS.length).map((c) => c.trim());
    INJECTION_HOSTS.forEach((host, i) => {
      assert.equal(glyphOf(cells[i]), INJECTION_STATUS_GLYPH[status[host][kind]], `文档 ${kind}/${host} 字形与常量派生一致`);
    });
  }
  ok('状态文档 §三 表镜像常量派生');
} catch (e) { bad('状态文档镜像', e); }

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
