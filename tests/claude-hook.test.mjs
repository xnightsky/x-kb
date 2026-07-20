#!/usr/bin/env node
/*
 * claude-hook.test.mjs — Claude adapter（kb-debt-hook.mjs）注入配置驱动迁移的失败测试
 * @module tests/claude-hook.test
 *
 * 覆盖 bootstrap/menu 两个注入 kind 从硬编码迁为读 injection-policy 投影驱动的 6 个行为。
 * 全部测试在实现前为红（预期失败），参照 tests/kimi-hook.test.mjs 的形态与 runner 约定。
 *
 * @behavior 配置驱动-bootstrap 关
 *   Given 投影 claude.bootstrap.mode=off When SessionStart Then stdout 空（不注入）
 * @behavior 配置驱动-menu 关+core 失败
 *   Given 投影 claude.menu.mode=off + core 取不到 When SessionStart Then stdout 空（降级支路被掐）
 * @behavior 配置驱动-menu 关不误伤主路（injection-contract 不变量 4）
 *   Given 投影 claude.menu.mode=off + core 正常 When SessionStart Then bootstrap 仍正常注入且仍含场景菜单（menu 开关只闸降级支路）
 * @behavior 配置驱动-断链留痕不受 DEBUG 门控
 *   Given injection-policy 加载失败 + 能力矩阵声称配置驱动 When 投影加载 Then KB_DEBT_LOG 含 WARN config-drive-broken（KB_DEBT_DEBUG 关闭时也必须出现）
 * @behavior 配置驱动-零误报
 *   Given 投影正常 When 投影加载 Then 日志无 config-drive-broken
 * @behavior parity 断言
 *   Given .kb-topology.base.yaml 的 host:claude overlay When 与 DEFAULT_CONFIG 比对 Then volumeUnit/arm/hard/cooldown/stallTicks 忠实镜像
 */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// 静态导入 DEFAULT_CONFIG（仅供 parity 断言，不依赖 hook 实现）
import { DEFAULT_CONFIG } from '../extension/core/kb-debt-core.mjs';

// ── 路径 ────────────────────────────────────────────────────────
const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '..');
const hook = resolve(__dirname, '..', 'extension', 'claude', 'kb-debt-hook.mjs');

// ── 临时工作区 ──────────────────────────────────────────────────
const workDir = mkdtempSync(join(tmpdir(), 'claude-hook-'));
const stateFile = join(workDir, 'state.json');
const logFile = join(workDir, 'claude-inject.log');

// ── fake CLI ─────────────────────────────────────────────────────
const fakeCli = join(workDir, 'fake-kb-cli.mjs');
writeFileSync(fakeCli, `
import { writeFileSync as _wf, appendFileSync as _af } from 'node:fs';
const command = process.argv[2];
if (command === 'scenarios') {
  if (process.env.FAKE_SCENARIOS_FAIL === '1') process.exit(1);
  console.log(JSON.stringify([
    { id: 'write-plan', label: '用户要求写计划' },
    { id: 'fix-bug', label: '用户报告 bug' },
  ]));
} else if (command === 'skills' && process.argv[3] === 'get' && process.argv[4] === 'core') {
  if (process.env.FAKE_CORE_FAIL === '1') process.exit(1);
  console.log(JSON.stringify({ id: 'core', description: 'CLI usage', body: '# 怎么用 x-kb\\n\\nCLI 当前权威协议。' }));
} else if (command === 'injection-policy' && process.argv[3] === '--adapter' && process.argv[4] === 'claude') {
  if (process.env.FAKE_POLICY_SENTINEL) _af(process.env.FAKE_POLICY_SENTINEL, 'injection-policy-called' + String.fromCharCode(10));
  const proj = {
    adapter: 'claude',
    model: null,
    situation: null,
    policyVersion: '2026-07-20.a',
    kinds: {
      bootstrap: { supported: true, configDriven: true, mode: 'emit' },
      menu: { supported: true, configDriven: true, mode: 'emit' },
      staleness: { supported: true, configDriven: false, mode: 'off', thresholds: { volumeUnit: 'turns', arm: 6, hard: 15, cooldown: 1 } },
      nudge: { supported: true, configDriven: false, mode: 'emit', stallTicks: 2, scope: 'session', events: { check: 'Stop' } },
      flowGate: { supported: true, configDriven: false, mode: 'emit', events: { gate: 'PreToolUse' } },
    },
  };
  if (process.env.FAKE_POLICY_FAIL === '1') process.exit(1);
  if (process.env.FAKE_POLICY_BOOTSTRAP_OFF === '1') proj.kinds.bootstrap.mode = 'off';
  if (process.env.FAKE_POLICY_MENU_OFF === '1') proj.kinds.menu.mode = 'off';
  if (process.env.FAKE_POLICY_FLOWGATE_OFF === '1') proj.kinds.flowGate.mode = 'off';
  console.log(JSON.stringify(proj));
} else if (command === 'attention') {
  if (process.env.FAKE_ATTENTION_GATE === '1') {
    console.log(JSON.stringify({ mode: 'gate', passed: false, instance: 'main', node: 'health-check' }));
  } else {
    console.log(JSON.stringify({ mode: 'menu', menu: [] }));
  }
} else if (command === 'chains' && process.argv[3] === '--status') {
  console.log('[fake-chains] active: main@health-check');
} else {
  process.exit(1);
}
`, 'utf-8');

// ── runner 辅助 ──────────────────────────────────────────────────
let pass = 0;
let fail = 0;
const ok = (n) => { pass++; console.log(`OK   ${n}`); };
const bad = (n, e) => { fail++; console.log(`FAIL ${n}: ${e.message}`); };

/**
 * 驱动 Claude adapter 的 SessionStart hook。
 * 通过 stdin 喂 CC 格式 JSON，收 stdout raw 字符串。
 * @param {object} extraEnv
 * @returns {string} stdout raw（trim）
 */
const sessionStart = (extraEnv = {}) => execFileSync(process.execPath, [hook], {
  input: JSON.stringify({
    hook_event_name: 'SessionStart',
    session_id: 'test-session',
    cwd: repoRoot,
    source: 'startup',
  }),
  encoding: 'utf-8',
  env: {
    ...process.env,
    KB_CLI_PATH: fakeCli,
    KB_DEBT_STATE: stateFile,
    ...extraEnv,
  },
}).trim();

/**
 * 驱动 Claude adapter 的 PreToolUse hook。
 * 喂一条 Bash 命令，收 stdout raw。
 * @param {string} toolCommand - Bash tool 的 command 文本
 * @param {object} extraEnv
 * @returns {string} stdout raw（trim）
 */
const preToolUse = (toolCommand, extraEnv = {}) => execFileSync(process.execPath, [hook], {
  input: JSON.stringify({
    hook_event_name: 'PreToolUse',
    session_id: 'test-session',
    cwd: repoRoot,
    tool_name: 'Bash',
    tool_input: { command: toolCommand },
  }),
  encoding: 'utf-8',
  env: {
    ...process.env,
    KB_CLI_PATH: fakeCli,
    KB_DEBT_STATE: stateFile,
    ...extraEnv,
  },
}).trim();

// ══════════════════════════════════════════════════════════════════
//  行为 1：bootstrap 关
//  投影 claude.bootstrap.mode=off → SessionStart 触发 → stdout 空（不注入）
//  [预期失败：当前 hook 不读 injection-policy，bootstrap 照常注入]
// ══════════════════════════════════════════════════════════════════
try {
  const out = sessionStart({ FAKE_POLICY_BOOTSTRAP_OFF: '1' });
  assert.equal(out, '', 'bootstrap off → SessionStart 无注入');
  ok('配置驱动 bootstrap 关');
} catch (e) { bad('1 bootstrap off', e); }

// ══════════════════════════════════════════════════════════════════
//  行为 2：menu 关 + core 失败
//  投影 claude.menu.mode=off + core 取不到 → stdout 空（降级支路被掐）
//  [预期失败：当前 hook 不读 injection-policy，core 失败仍退 menu degrade]
// ══════════════════════════════════════════════════════════════════
try {
  const out = sessionStart({ FAKE_POLICY_MENU_OFF: '1', FAKE_CORE_FAIL: '1' });
  assert.equal(out, '', 'menu off + core 失败 → 降级支路被掐，无注入');
  ok('配置驱动 menu 关 + core 失败留白');
} catch (e) { bad('2 menu off + core fail', e); }

// ══════════════════════════════════════════════════════════════════
//  行为 3：menu 关但 core 正常（injection-contract 不变量 4）
//  投影 claude.menu.mode=off 但 core 正常 → bootstrap 主路**完全不受影响**：
//  照常注入、且**仍含场景菜单**。menu 开关只闸「core 失败时的降级支路」，
//  绝不参与主路渲染——参照 extension/kimi/kb-kimi-events.mjs:30-37，
//  allowMenu 只与 hasMenu（!bootstrap 时的兜底）相与，不进 renderBootstrap。
//  [当前即绿：这是**回归守卫**——防止实现把 allowMenu 误接进主路渲染]
// ══════════════════════════════════════════════════════════════════
try {
  const raw = sessionStart({ FAKE_POLICY_MENU_OFF: '1' });
  const parsed = JSON.parse(raw);
  const ctx = parsed.hookSpecificOutput.additionalContext;
  // 主路仍在：bootstrap tag 存在（不得降级成 kind="menu"）
  assert.match(ctx, /^<x-kb cmd="hook" kind="bootstrap"/, 'menu 关但 core 正常 → 仍是 bootstrap 主路，不降级');
  // 场景菜单**必须**仍在：关 menu 不得误伤主路（injection-contract 不变量 4）
  assert.match(ctx, /write-plan/, 'menu 关不得从 bootstrap 主路里摘掉场景菜单');
  assert.match(ctx, /fix-bug/, 'menu 关不得从 bootstrap 主路里摘掉场景菜单');
  ok('配置驱动 menu 关不误伤主路');
} catch (e) { bad('3 menu off core ok', e); }

// ══════════════════════════════════════════════════════════════════
//  行为 4：断链留痕，且不受 DEBUG 门控
//  injection-policy 加载失败 + 能力矩阵声称该 kind 是配置驱动 →
//  KB_DEBT_LOG 必须出现 WARN config-drive-broken。
//  专门断言 KB_DEBT_DEBUG 关闭这一路（DEBUG 门控不拦截它）。
//  [预期失败：当前 hook 不读 injection-policy → 不写 KB_DEBT_LOG]
// ══════════════════════════════════════════════════════════════════
try {
  // 显式关闭 KB_DEBT_DEBUG（门控关闭态），验证断链留痕不受 DEBUG 影响
  sessionStart({ FAKE_POLICY_FAIL: '1', KB_DEBT_LOG: logFile, KB_DEBT_DEBUG: '' });
  const log = existsSync(logFile) ? readFileSync(logFile, 'utf-8') : '';
  assert.match(log, /WARN.*config-drive-broken/, '投影失败 → 日志应有 WARN config-drive-broken（DEBUG 关闭态）');
  ok('配置驱动断链留痕（DEBUG 关闭态）');
} catch (e) { bad('4 config drive broken log', e); }

// ══════════════════════════════════════════════════════════════════
//  行为 5：零误报
//  投影正常时 → 日志没有 config-drive-broken。
//  （参考 kimi-hook.test.mjs 测试 12 相同模式：日志不存在或内容正常即通过）
// ══════════════════════════════════════════════════════════════════
try {
  const logPath = join(workDir, 'claude-inject-clean.log');
  sessionStart({ KB_DEBT_LOG: logPath });
  const log = existsSync(logPath) ? readFileSync(logPath, 'utf-8') : '';
  assert.doesNotMatch(log, /config-drive-broken/, '健康态不该误报');
  ok('配置驱动零误报');
} catch (e) { bad('5 no false positive', e); }

// ══════════════════════════════════════════════════════════════════
//  行为 6：parity 断言
//  .kb-topology.base.yaml host:claude staleness override 的值与
//  DEFAULT_CONFIG 忠诚镜像——任何一边改了另一边没跟上就红。
// ══════════════════════════════════════════════════════════════════
try {
  // 读拓扑 YAML 提取 claude staleness override 值（纯文本 grep 定位 host:claude 作用域块）
  const topoPath = resolve(__dirname, '..', '.kb-topology.base.yaml');
  const topoYaml = readFileSync(topoPath, 'utf-8');
  const lines = topoYaml.split('\n');

  // 找到 host: claude 块起始行（YAML 格式：- when: { host: claude }）
  const claudeIdx = lines.findIndex(l => l.trim().includes('{ host: claude }'));
  assert.ok(claudeIdx >= 0, '拓扑应有 host: claude override 块');
  const thenIdx = lines.findIndex((l, i) => i > claudeIdx && l.trim().startsWith('then:'));
  assert.ok(thenIdx >= 0, 'host: claude 块应有 then:');

  // 从 then 行之后收集缩进键值对（直到降缩进或空行）
  const claudeVals = {};
  const baseIndent = lines[thenIdx + 1] ? lines[thenIdx + 1].match(/^\s*/)[0].length : 0;
  for (let i = thenIdx + 1; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const indent = raw.match(/^\s*/)[0].length;
    if (indent < baseIndent && trimmed.length > 0) break; // 降缩进 → 退出 claude 块
    const kv = trimmed.match(/^(\w+):\s*(.*)$/);
    if (kv) claudeVals[kv[1]] = kv[2];
  }

  // 全局键值（cooldownTurns 在 global staleness 块；stallTicks 在 global nudge 块）
  const globalCooldownLine = lines.find(l => l.trim().startsWith('cooldownTurns:'));
  const globalStallLine = lines.find(l => l.trim().startsWith('stallTicks:'));
  assert.ok(globalCooldownLine, '拓扑应有 cooldownTurns');
  assert.ok(globalStallLine, '拓扑应有 stallTicks');

  const topoVolume = claudeVals.volumeUnit || '';
  const topoArm = Number(claudeVals.armThreshold || '');
  const topoHard = Number(claudeVals.hardThreshold || '');
  const topoCooldown = Number(globalCooldownLine.split(':')[1].trim());
  const topoStall = Number(globalStallLine.split(':')[1].trim());

  assert.ok(Number.isFinite(topoArm), `可读 topology armThreshold, 得到=${topoArm}`);
  assert.ok(Number.isFinite(topoHard), `可读 topology hardThreshold, 得到=${topoHard}`);
  assert.ok(!!topoVolume, `可读 topology volumeUnit, 得到=${topoVolume}`);
  assert.ok(Number.isFinite(topoCooldown), `可读 topology cooldownTurns, 得到=${topoCooldown}`);
  assert.ok(Number.isFinite(topoStall), `可读 topology stallTicks, 得到=${topoStall}`);

  // —— parity 断言 ——
  // volumeUnit bytes ↔ DEFAULT_CONFIG 按字节算体积（无 volumeUnit 字段，默认为 bytes）
  assert.equal(topoVolume, 'bytes', 'parity: claude override volumeUnit=bytes（与 DEFAULT_CONFIG 字节语义一致）');

  // armThreshold 8192 ↔ DEFAULT_CONFIG.thresholds[0] 8192
  assert.equal(topoArm, DEFAULT_CONFIG.thresholds[0],
    `parity: claude override armThreshold ${topoArm} === DEFAULT_CONFIG.thresholds[0] ${DEFAULT_CONFIG.thresholds[0]}`);

  // hardThreshold 24576 ↔ DEFAULT_CONFIG.thresholds[1] 24576
  assert.equal(topoHard, DEFAULT_CONFIG.thresholds[1],
    `parity: claude override hardThreshold ${topoHard} === DEFAULT_CONFIG.thresholds[1] ${DEFAULT_CONFIG.thresholds[1]}`);

  // cooldownTurns 1 ↔ DEFAULT_CONFIG.cooldown 1
  assert.equal(topoCooldown, DEFAULT_CONFIG.cooldown,
    `parity: global cooldownTurns ${topoCooldown} === DEFAULT_CONFIG.cooldown ${DEFAULT_CONFIG.cooldown}`);

  // stallTicks 2 ↔ DEFAULT_CONFIG.stallTicks 2
  assert.equal(topoStall, DEFAULT_CONFIG.stallTicks,
    `parity: global stallTicks ${topoStall} === DEFAULT_CONFIG.stallTicks ${DEFAULT_CONFIG.stallTicks}`);

  ok('配置驱动 parity 断言（topology ↔ DEFAULT_CONFIG 忠实镜像）');
} catch (e) { bad('6 parity check', e); }

// ══════════════════════════════════════════════════════════════════
//  flowGate 用例：PreToolUse 硬闸配置驱动迁移
//  复用已有 fakeCli、workDir 和 runner（ok/bad）。
// ══════════════════════════════════════════════════════════════════

// ══════════════════════════════════════════════════════════════════
//  行为 7：flowGate 默认开 + 命中未过闸 → deny
//  投影 flowGate.mode=emit，attention 为 gate 模式且 passed=false
//  → buildPreToolDecision 产出 permissionDecision=deny。
//  [当前即绿：回归守卫——当前实现无条件走硬闸]
// ══════════════════════════════════════════════════════════════════
try {
  const out = preToolUse('x-kb flow next --on main', { FAKE_ATTENTION_GATE: '1' });
  const parsed = JSON.parse(out);
  assert.equal(parsed.hookSpecificOutput.permissionDecision, 'deny', 'flowGate 开 + 未过闸 → deny');
  ok('flowGate 默认开命中 deny');
} catch (e) { bad('7 flowGate on deny', e); }

// ══════════════════════════════════════════════════════════════════
//  行为 8：flowGate 关 + 命中未过闸 → 无 deny
//  投影 flowGate.mode=off，即使 attention 为 gate 且未过闸也不拦截。
//  [预期失败：当前 hook 不读 injection-policy，flowGate 照常走硬闸]
// ══════════════════════════════════════════════════════════════════
try {
  const out = preToolUse('x-kb flow next --on main', { FAKE_ATTENTION_GATE: '1', FAKE_POLICY_FLOWGATE_OFF: '1' });
  assert.equal(out, '', 'flowGate 关 + 命中未过闸 → stdout 空');
  ok('flowGate 关不 deny');
} catch (e) { bad('8 flowGate off no deny', e); }

// ══════════════════════════════════════════════════════════════════
//  行为 9：普通 Bash 不触发 injection-policy 加载
//  非 flow-next 命令（ls -la）→ stdout 空，且 injection-policy 未被调用。
//  验证：sentinel 文件不存在或不含记录。
//  [当前即绿：回归守卫——防止投影检查前置到 isFlowNextCommand 之前]
// ══════════════════════════════════════════════════════════════════
try {
  const sentinel = join(workDir, 'injection-policy-sentinel.log');
  const out = preToolUse('ls -la', { FAKE_POLICY_SENTINEL: sentinel });
  assert.equal(out, '', '普通 Bash → stdout 空');
  const log = existsSync(sentinel) ? readFileSync(sentinel, 'utf-8') : '';
  assert.doesNotMatch(log, /injection-policy-called/, '普通 Bash 不应触发 injection-policy');
  ok('普通 Bash 不触发 injection-policy 加载');
} catch (e) { bad('9 plain bash no injection-policy', e); }

// ══════════════════════════════════════════════════════════════════
//  行为 10：断链留痕覆盖 flowGate
//  injection-policy 加载失败时，日志除 claude.bootstrap 和 claude.menu
//  外还应出现 claude.flowGate 一条 WARN（能力矩阵扩展后）。
//  [预期失败：当前 CLAUDE_INJECTION_KINDS 不含 flowGate]
// ══════════════════════════════════════════════════════════════════
try {
  const flowGateLogFile = join(workDir, 'claude-flowgate-broken.log');
  sessionStart({ FAKE_POLICY_FAIL: '1', KB_DEBT_LOG: flowGateLogFile, KB_DEBT_DEBUG: '' });
  const log = existsSync(flowGateLogFile) ? readFileSync(flowGateLogFile, 'utf-8') : '';
  assert.match(log, /claude\.flowGate/, '投影失败 → 日志应有 claude.flowGate WARN');
  ok('配置驱动断链留痕覆盖 flowGate');
} catch (e) { bad('10 broken chain flowGate', e); }

// ── 汇总 ────────────────────────────────────────────────────────
console.log(`\nclaude-hook test: ${pass} ok, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
