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
import { mkdtempSync, writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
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
// 默认在 os.tmpdir() 现造（各次运行互不串味、可并行）。但用例的 state/transcript
// fixture 全在这里生成，跑完即弃——测试红了没有 artifact 可查，跨环境也无从复现。
// 故留一个 seam：置 KB_TEST_WORKDIR 即钉到确定路径（如仓内 .tmp/claude-hook-test），
// 保留现场供事后走查。路径无条件打印，红了直接照着去看。
const workDir = process.env.KB_TEST_WORKDIR
  ? (mkdirSync(process.env.KB_TEST_WORKDIR, { recursive: true }), process.env.KB_TEST_WORKDIR)
  : mkdtempSync(join(tmpdir(), 'claude-hook-'));
console.log(`[claude-hook] workDir=${workDir}`);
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
    configPresent: true,
    adapter: 'claude',
    model: null,
    situation: null,
    policyVersion: '2026-07-20.a',
    kinds: {
      bootstrap: { supported: true, configDriven: true, mode: 'emit' },
      menu: { supported: true, configDriven: true, mode: 'emit' },
      staleness: { supported: true, configDriven: true, mode: process.env.FAKE_STALE_MODE || 'emit', thresholds: { volumeUnit: 'bytes', arm: 10, hard: 100, cooldown: 0 } },
      nudge: { supported: true, configDriven: true, mode: process.env.FAKE_NUDGE_MODE || 'emit', stallTicks: Number(process.env.FAKE_NUDGE_STALL_TICKS || 2), scope: 'session', events: { check: 'Stop' } },
      flowGate: { supported: true, configDriven: true, mode: 'emit', events: { gate: 'PreToolUse' } },
    },
  };
  if (process.env.FAKE_POLICY_FAIL === '1') process.exit(1);
  if (process.env.FAKE_POLICY_NO_TOPOLOGY === '1') { console.log(JSON.stringify({ ok: false, errors: ['拓扑文件不存在: /nowhere/.kb-topology.example.yaml'] })); process.exit(1); }
  if (process.env.FAKE_POLICY_BOOTSTRAP_OFF === '1') proj.kinds.bootstrap.mode = 'off';
  if (process.env.FAKE_POLICY_MENU_OFF === '1') proj.kinds.menu.mode = 'off';
  if (process.env.FAKE_POLICY_FLOWGATE_OFF === '1') proj.kinds.flowGate.mode = 'off';
  if (process.env.FAKE_POLICY_CONFIG_MISSING === '1') proj.configPresent = false;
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
//  行为 4b：configPresent=false 断链（成因②）
//  投影在手但 configPresent=false → 日志必须出现 WARN config-drive-broken 且包含「无配置可驱动」。
// ══════════════════════════════════════════════════════════════════
try {
  const cfgLog = join(workDir, 'claude-inject-cfgmiss.log');
  sessionStart({ FAKE_POLICY_CONFIG_MISSING: '1', KB_DEBT_LOG: cfgLog, KB_DEBT_DEBUG: '' });
  const log = existsSync(cfgLog) ? readFileSync(cfgLog, 'utf-8') : '';
  assert.match(log, /WARN.*config-drive-broken/, 'configPresent=false 应有 WARN config-drive-broken');
  assert.match(log, /无配置可驱动/, '日志区分成因②：无 injection 配置块');
  ok('configPresent=false 断链留痕（成因②）');
} catch (e) { bad('4b configPresent false broken', e); }

// ══════════════════════════════════════════════════════════════════
//  行为 4c：无拓扑 cwd 断链（第三成因桶）
//  CLI 跑通但报「拓扑文件不存在」(exit≠0) → 准确文案「未接入 x-kb 拓扑」，
//  不得再叫人「改 .kb-topology.yaml」（该文件根本不存在）。210-WARN 首抓的真实成因。
// ══════════════════════════════════════════════════════════════════
try {
  const ntLog = join(workDir, 'claude-inject-notopo.log');
  sessionStart({ FAKE_POLICY_NO_TOPOLOGY: '1', KB_DEBT_LOG: ntLog, KB_DEBT_DEBUG: '' });
  const log = existsSync(ntLog) ? readFileSync(ntLog, 'utf-8') : '';
  assert.match(log, /WARN.*config-drive-broken/, '无拓扑应有 WARN config-drive-broken');
  assert.match(log, /未接入 x-kb 拓扑/, '无拓扑成因用准确文案「未接入 x-kb 拓扑」');
  assert.doesNotMatch(log, /改 .*\.kb-topology\.yaml/, '无拓扑不得再叫人「改 .kb-topology.yaml」（该文件不存在）');
  ok('无拓扑 cwd 断链留痕（第三成因桶）');
} catch (e) { bad('4c no-topology broken', e); }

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

// ══════════════════════════════════════════════════════════════════
//  staleness 配置驱动迁移（用例 11-18）
//
//  三态 mode：
//    emit  = 评估 + 记账 + 真发注入文本
//    shadow = 评估 + 记账，但不发
//    off     = 不评估、不记账、不发
//
//  env 与环境变量优先级（由高到低）：
//    KB_DEBT_EMIT === '1' → 强制发，压过投影 mode
//    KB_DEBT_EMIT 有定义但不等于 '1' → 强制不发，压过投影 mode
//    KB_DEBT_EMIT 未定义 → 完全跟随投影 mode
//
//  fixture 约定：
//    状态文件通过 KB_DEBT_STATE 指向各用例独立临时路径，用例间不串扰。
//    arm 语义：首次 Stop 检测到 sync 标记 mtime 变化即 arm；
//    第二次 Stop 才可能越阈（不加新 sync 标记）。
//    用 projection thresholds (arm=10, hard=100) 而非 DEFAULT_CONFIG (8192/24576)。
// ══════════════════════════════════════════════════════════════════

// ── staleness 测试辅助 ────────────────────────────────────────────
const STALE_FLOW_DIR = join(workDir, 'staleness-flow');

/** 驱动 Stop hook。*/
const sessionStop = (transcriptPath, extraEnv = {}) => execFileSync(process.execPath, [hook], {
  input: JSON.stringify({
    hook_event_name: 'Stop',
    session_id: 'test-session',
    cwd: repoRoot,
    transcript_path: transcriptPath,
  }),
  encoding: 'utf-8',
  env: {
    ...process.env,
    KB_CLI_PATH: fakeCli,
    KB_FLOW_DIR: STALE_FLOW_DIR,
    ...extraEnv,
  },
}).trim();

/** 建 sync 标记文件（<KB_FLOW_DIR>/<session>.sync），返回路径。*/
const touchSync = () => {
  mkdirSync(STALE_FLOW_DIR, { recursive: true });
  const p = join(STALE_FLOW_DIR, 'test-session.sync');
  writeFileSync(p, '');
  return p;
};

/** 写 jsonl 首行（新建/覆写）。*/
const initTranscript = (path) => { writeFileSync(path, JSON.stringify({ role: 'user', content: 'x' }) + '\n'); };

/** 追加一行到 jsonl。*/
const appendTranscript = (path, size) => {
  writeFileSync(path, JSON.stringify({ role: 'user', content: 'x'.repeat(size) }) + '\n', { flag: 'a' });
};

/** 建 flow 实例文件（<KB_FLOW_DIR>/<session>/<name>.json）。*/
const makeFlowInstance = (name) => {
  const dir = join(STALE_FLOW_DIR, 'test-session');
  mkdirSync(dir, { recursive: true });
  const p = join(dir, name + '.json');
  writeFileSync(p, JSON.stringify({ status: 'active' }));
  return p;
};

/** 读状态文件 JSON。*/
const readStateFile = (path) => existsSync(path) ? JSON.parse(readFileSync(path, 'utf-8')) : null;

/**
 * 取 Stop hook stdout 里的 additionalContext 正文；无输出 → 空串。
 *
 * **必须先 parse 再匹配**：stdout 是 JSON 原文，additionalContext 内的引号是转义的
 * （原文里是 `kind=\"nudge\"` 而非 `kind="nudge"`）。直接对原文跑 /kind="nudge"/
 * 永远匹配不上——assert.match 会让写对的实现照样红，assert.doesNotMatch 则永远
 * 空绿。两种误用都出现过，本辅助是唯一入口。
 * @param {string} out - Stop hook 的 stdout（已 trim）
 * @returns {string}
 */
const stopContext = (out) => {
  if (!out) return '';
  try { return JSON.parse(out)?.hookSpecificOutput?.additionalContext || ''; } catch { return ''; }
};

// ══════════════════════════════════════════════════════════════════
//  行为 11：staleness mode=emit、env 未设、越阈 → stdout 含 staleness
//  [预期：红——当前 hook 不按投影模式走，且 EMIT_STALENESS 需 KB_DEBT_EMIT=1]
// ══════════════════════════════════════════════════════════════════
try {
  const state = join(workDir, 'state-case11.json');
  const t = join(workDir, 't-case11.jsonl');
  touchSync();
  initTranscript(t);

  // Stop 1：首次检测 sync → arm，不注入
  sessionStop(t, { KB_DEBT_STATE: state, FAKE_STALE_MODE: 'emit', KB_FLOW_NUDGE: '0' });

  // 追加一定体积的 transcript 行（远 > projection arm=10），不足 DEFAULT_CONFIG 的 8192
  appendTranscript(t, 500);

  // Stop 2：越阈 → 应注入
  const out = sessionStop(t, { KB_DEBT_STATE: state, FAKE_STALE_MODE: 'emit', KB_FLOW_NUDGE: '0' });
  assert.match(stopContext(out), /kind="staleness"/, 'mode=emit 越阈 → stdout 含 staleness 段');
  ok('staleness mode=emit 越阈输出');
} catch (e) { bad('11 staleness emit over threshold', e); }

// ══════════════════════════════════════════════════════════════════
//  行为 12：staleness mode=shadow、env 未设、越阈 → stdout 无 staleness，
//          但状态文件 tick 递增、kbDebt 累积
//  [预期：当前实现已写状态文件 → 绿；但 shadow 不与 emit 区分 → 行级绿]
// ══════════════════════════════════════════════════════════════════
try {
  const state = join(workDir, 'state-case12.json');
  const t = join(workDir, 't-case12.jsonl');
  touchSync();
  initTranscript(t);

  // Stop 1：arm
  sessionStop(t, { KB_DEBT_STATE: state, FAKE_STALE_MODE: 'shadow', KB_FLOW_NUDGE: '0' });
  appendTranscript(t, 500);

  // Stop 2：越阈但 shadow → 不发，但记账
  const out = sessionStop(t, { KB_DEBT_STATE: state, FAKE_STALE_MODE: 'shadow', KB_FLOW_NUDGE: '0' });
  assert.equal(out, '', 'shadow 越阈 → stdout 空（不注入）');
  const s = readStateFile(state);
  assert.ok(s, 'shadow 应写状态文件');
  assert.ok(s.tick >= 2, 'shadow 应累加 tick');
  assert.ok(s.kbDebt > 0, 'shadow 应累加 kbDebt');
  ok('staleness mode=shadow 记账不发');
} catch (e) { bad('12 staleness shadow record only', e); }

// ══════════════════════════════════════════════════════════════════
//  行为 13：staleness mode=off、env 未设 → stdout 无 staleness，
//          且 tick 不因本次 Stop 递增（评估整体跳过）
//  [预期：红——当前实现总会调用 evaluateKbDebt，tick 递增]
// ══════════════════════════════════════════════════════════════════
try {
  const state = join(workDir, 'state-case13.json');
  const t = join(workDir, 't-case13.jsonl');
  touchSync();
  initTranscript(t);

  // 跑两次 Stop，mode=off
  sessionStop(t, { KB_DEBT_STATE: state, FAKE_STALE_MODE: 'off', KB_FLOW_NUDGE: '0' });
  appendTranscript(t, 500);
  const out = sessionStop(t, { KB_DEBT_STATE: state, FAKE_STALE_MODE: 'off', KB_FLOW_NUDGE: '0' });
  assert.equal(out, '', 'off → stdout 空');

  // tick 不得递增：因 mode=off 跳过了 evaluateKbDebt
  const s = readStateFile(state);
  assert.ok(s, '状态文件应存在');
  assert.equal(s.tick, 0, 'off 不应因 Stop 而递增 tick');
  ok('staleness mode=off 不评估不记账');
} catch (e) { bad('13 staleness off no eval', e); }

// ══════════════════════════════════════════════════════════════════
//  行为 14：staleness mode=shadow 但 KB_DEBT_EMIT=1 → 仍然发。
//  Codex 的命脉：env 强制发压过投影 mode。
//  [预期：红——当前 EMIT_STALENESS 依赖 KB_DEBT_EMIT===1，
//   但 evaluateKbDebt 用 DEFAULT_CONFIG 的 8192，500 bytes 不越阈]
// ══════════════════════════════════════════════════════════════════
try {
  const state = join(workDir, 'state-case14.json');
  const t = join(workDir, 't-case14.jsonl');
  touchSync();
  initTranscript(t);

  // Stop 1：arm
  sessionStop(t, { KB_DEBT_STATE: state, FAKE_STALE_MODE: 'shadow', KB_DEBT_EMIT: '1', KB_FLOW_NUDGE: '0' });
  appendTranscript(t, 500);

  // Stop 2：投影是 shadow，但 KB_DEBT_EMIT=1 强制发
  const out = sessionStop(t, { KB_DEBT_STATE: state, FAKE_STALE_MODE: 'shadow', KB_DEBT_EMIT: '1', KB_FLOW_NUDGE: '0' });
  assert.match(stopContext(out), /kind="staleness"/,
    'KB_DEBT_EMIT=1 压过投影 shadow → 仍出 staleness');
  ok('staleness env 强制发压过 shadow');
} catch (e) { bad('14 staleness env force-emit over shadow', e); }

// ══════════════════════════════════════════════════════════════════
//  行为 15：staleness mode=emit 但 KB_DEBT_EMIT=0 → 不发。
//
//  **判别性断言（防假绿）**：只断言「stdout 空」是不够的——当前实现用 DEFAULT_CONFIG
//  的 8192 阈值，500 bytes 根本没越阈，injection 本就是 null，于是「不发」与
//  KB_DEBT_EMIT=0 毫无关系，这条会空绿。故追加断言：reducer 必须**确实算出了越阈**
//  （投影 arm=10 被消费 → reminderLevel 前进），证明唯一挡住发送的就是 env 压制。
//  [预期：红——投影阈值尚未被消费，reminderLevel 停在 0]
// ══════════════════════════════════════════════════════════════════
try {
  const state = join(workDir, 'state-case15.json');
  const t = join(workDir, 't-case15.jsonl');
  touchSync();
  initTranscript(t);

  // Stop 1：arm
  sessionStop(t, { KB_DEBT_STATE: state, FAKE_STALE_MODE: 'emit', KB_DEBT_EMIT: '0', KB_FLOW_NUDGE: '0' });
  appendTranscript(t, 500);

  // Stop 2：投影是 emit 且越阈，但 KB_DEBT_EMIT=0 强制不发
  const out = sessionStop(t, { KB_DEBT_STATE: state, FAKE_STALE_MODE: 'emit', KB_DEBT_EMIT: '0', KB_FLOW_NUDGE: '0' });
  assert.equal(out, '', 'KB_DEBT_EMIT=0 压过投影 emit → stdout 空');
  const st15 = readStateFile(state);
  assert.ok(st15 && st15.reminderLevel >= 1,
    `env 只准掐「发」不准掐「算」：reducer 应已按投影 arm=10 算出越阈（reminderLevel≥1），实得 ${st15 && st15.reminderLevel}——否则本条是假绿`);
  ok('staleness env 强制不发压过 emit');
} catch (e) { bad('15 staleness env force-suppress over emit', e); }

// ══════════════════════════════════════════════════════════════════
//  行为 16：staleness mode=off，同时存在停滞的 flow 实例 → stdout
//          仍然有 kind="nudge" 的段。off 不准误伤 nudge。
//  [预期：红——当前实现 mode=off 做不到跳过评估但仍跑 nudge 的逻辑]
// ══════════════════════════════════════════════════════════════════
try {
  const state = join(workDir, 'state-case16.json');
  const t = join(workDir, 't-case16.jsonl');
  touchSync();
  initTranscript(t);
  // 造一个 flow 实例，mtime 在整个测试序列中不变
  makeFlowInstance('main');

  // 跑 3 次 Stop（mode=off），flow 实例 staleTicks 累加：0→1→2（触发）
  sessionStop(t, { KB_DEBT_STATE: state, FAKE_STALE_MODE: 'off', KB_FLOW_NUDGE: '1', KB_FLOW_DIR: STALE_FLOW_DIR });
  appendTranscript(t, 100);
  sessionStop(t, { KB_DEBT_STATE: state, FAKE_STALE_MODE: 'off', KB_FLOW_NUDGE: '1', KB_FLOW_DIR: STALE_FLOW_DIR });
  appendTranscript(t, 100);
  const out = sessionStop(t, { KB_DEBT_STATE: state, FAKE_STALE_MODE: 'off', KB_FLOW_NUDGE: '1', KB_FLOW_DIR: STALE_FLOW_DIR });

  // off 只掐 staleness，不得误伤 nudge
  assert.match(stopContext(out), /kind="nudge"/, 'staleness off 不应误伤 nudge');
  assert.doesNotMatch(stopContext(out), /kind="staleness"/, 'staleness off 不应出 staleness');
  ok('staleness off 不误伤 nudge');
} catch (e) { bad('16 staleness off nudge intact', e); }

// ══════════════════════════════════════════════════════════════════
//  行为 17：投影给的阈值真的被消费。
//  projection arm=10，喂 500 bytes transcript → 越阈注入。
//  若实现仍用 DEFAULT_CONFIG 的 8192，本条会红。
//  [预期：红——当前实现用 DEFAULT_CONFIG / readConfig() env，
//   不消费 projection 的 thresholds]
// ══════════════════════════════════════════════════════════════════
try {
  const state = join(workDir, 'state-case17.json');
  const t = join(workDir, 't-case17.jsonl');
  touchSync();
  initTranscript(t);

  // Stop 1：arm
  sessionStop(t, { KB_DEBT_STATE: state, FAKE_STALE_MODE: 'emit', KB_FLOW_NUDGE: '0' });
  appendTranscript(t, 500);

  // Stop 2：projection arm=10 → 500 > 10 → 越阈，但实现可能仍用 8192 → 不越
  const out = sessionStop(t, { KB_DEBT_STATE: state, FAKE_STALE_MODE: 'emit', KB_FLOW_NUDGE: '0' });
  assert.match(stopContext(out), /kind="staleness"/,
    'projection arm=10 被消费 → 500 bytes 越阈注入');
  ok('staleness 投影阈值被消费');
} catch (e) { bad('17 staleness projection threshold consumed', e); }

// ══════════════════════════════════════════════════════════════════
//  行为 18：断链留痕覆盖 staleness
//  投影加载失败时日志应出现 claude.staleness 一条 WARN。
//  [预期：红——当前 CLAUDE_INJECTION_KINDS 不含 'staleness']
// ══════════════════════════════════════════════════════════════════
try {
  const state = join(workDir, 'state-case18.json');
  const t = join(workDir, 't-case18.jsonl');
  const log = join(workDir, 'staleness-broken.log');
  touchSync();
  initTranscript(t);

  // 调用 Stop，FAKE_POLICY_FAIL 模拟投影加载失败
  sessionStop(t, {
    KB_DEBT_STATE: state,
    FAKE_STALE_MODE: 'emit',
    FAKE_POLICY_FAIL: '1',
    KB_DEBT_LOG: log,
    KB_DEBT_DEBUG: '',
    KB_FLOW_NUDGE: '0',
  });

  const logContent = existsSync(log) ? readFileSync(log, 'utf-8') : '';
  assert.match(logContent, /claude\.staleness/, '投影失败 → 日志应有 claude.staleness WARN');
  ok('断链留痕覆盖 staleness');
} catch (e) { bad('18 broken chain staleness', e); }

// ══════════════════════════════════════════════════════════════════
//  行为 19：投影加载失败时，staleness 必须退回**迁移前的现状 = 默认关**。
//
//  「无投影 → 退回现状、永不破环」对 bootstrap/menu/flowGate 意味着「恒发」，
//  因为那三个 kind 迁移前本就默认开。但 claude 的 staleness **迁移前默认关**
//  （原 `EMIT_STALENESS = process.env.KB_DEBT_EMIT === '1'`，env 不设即不发）。
//  故其 fallback 必须是「不发」——若写成 fallback 到 'emit'，断链时反而会把
//  关了很久的 staleness 悄悄打开，恰好发生在最不该有惊喜的场景（投影已失效）。
//
//  这里不设投影阈值（投影加载失败），故用 DEFAULT_CONFIG 的 8192，喂 30000 字节越阈。
// ══════════════════════════════════════════════════════════════════
try {
  const state = join(workDir, 'state-case19.json');
  const t = join(workDir, 't-case19.jsonl');
  touchSync();
  initTranscript(t);

  // Stop 1：arm（投影失败，走 DEFAULT_CONFIG）
  sessionStop(t, { KB_DEBT_STATE: state, FAKE_POLICY_FAIL: '1', KB_FLOW_NUDGE: '0' });
  appendTranscript(t, 30000);            // 越 DEFAULT_CONFIG 的 arm=8192

  // Stop 2：债已越阈，但 env 未设 + 无投影 → 按迁移前现状，不发
  const out = sessionStop(t, { KB_DEBT_STATE: state, FAKE_POLICY_FAIL: '1', KB_FLOW_NUDGE: '0' });
  assert.doesNotMatch(stopContext(out), /kind="staleness"/,
    '投影失败 + KB_DEBT_EMIT 未设 → 退回迁移前默认关，不得擅自打开 staleness');
  // 判别性：记账必须照跑（证明「不发」是 emit 判定挡的，不是根本没越阈）
  const st19 = readStateFile(state);
  assert.ok(st19 && st19.reminderLevel >= 1,
    `无投影时记账仍应照跑并算出越阈（reminderLevel≥1），实得 ${st19 && st19.reminderLevel}`);
  ok('无投影时 staleness 退回默认关');
} catch (e) { bad('19 staleness fallback stays off', e); }

// ══════════════════════════════════════════════════════════════════
//  nudge 配置驱动迁移（用例 20-29）
//
//  三态 mode（nudge 也是有状态 kind，故有 shadow）：
//    emit  = 评估 + 更新 flowSeen + 发催办文本
//    shadow = 评估 + 更新 flowSeen，但不发
//    off    = 不评估、不更新 flowSeen、不发
//
//  env 优先级（KB_FLOW_NUDGE 三态）：
//    等于字符串 '0' → 强制不发，压过投影 mode
//    有定义但不等于 '0' → 强制发，压过投影 mode
//    未定义 → 跟随投影 mode
//
//  **fallback 方向与 staleness 相反**：nudge 迁移前默认开
//  （原 `process.env.KB_FLOW_NUDGE !== '0'` 即启用）。故无投影时退回「发」。
//  而 staleness 迁移前默认关、无投影时退回「不发」。两个 kind 的 fallback
//  方向相反，不要统一。
//
//  stallTicks 由投影驱动（nudgeConfig），env KB_DEBT_STALL_TICKS 仍压过投影。
// ══════════════════════════════════════════════════════════════════

// ── nudge 测试辅助 ────────────────────────────────────────────
/** 每 nudge 用例独立 flow 目录，避免跨用例串味。建实例文件并返回 KB_FLOW_DIR 值。*/
const nudgeSetup = (caseNum, name) => {
  const dir = join(workDir, `nudge-fd-${caseNum}`);
  const instDir = join(dir, 'test-session');
  mkdirSync(instDir, { recursive: true });
  writeFileSync(join(instDir, name + '.json'), JSON.stringify({ status: 'active' }));
  return dir;
};

// ══════════════════════════════════════════════════════════════════
//  行为 20：nudge mode=emit、env 未设、有停滞实例 → 出 kind 为 nudge 的段。
//  回归守卫，现应绿。
// ══════════════════════════════════════════════════════════════════
try {
  const state = join(workDir, 'state-case20.json');
  const t = join(workDir, 't-case20.jsonl');
  const fd20 = nudgeSetup(20, 'n20');
  initTranscript(t);

  // Stop 1：首见，staleTicks=0
  sessionStop(t, { KB_DEBT_STATE: state, KB_FLOW_DIR: fd20 });
  // Stop 2：staleTicks=1
  sessionStop(t, { KB_DEBT_STATE: state, KB_FLOW_DIR: fd20 });
  // Stop 3：staleTicks=2 → stallTicks 到点，触发 nudge
  const out = sessionStop(t, { KB_DEBT_STATE: state, KB_FLOW_DIR: fd20 });

  assert.match(stopContext(out), /kind="nudge"/, 'mode=emit 越停顿时序 → stdout 含 nudge 段');
  ok('nudge mode=emit 有停滞实例出 nudge');
} catch (e) { bad('20 nudge emit triggers', e); }

// ══════════════════════════════════════════════════════════════════
//  行为 21：nudge mode=off、env 未设、有停滞实例 → 无 nudge 段，且 flowSeen
//          未被更新（off 不评估不记账）。
//  [现应红：当前实现不读投影 mode，nudge 照常触发]
// ══════════════════════════════════════════════════════════════════
try {
  const state = join(workDir, 'state-case21.json');
  const t = join(workDir, 't-case21.jsonl');
  const fd21 = nudgeSetup(21, 'n21');
  initTranscript(t);

  sessionStop(t, { KB_DEBT_STATE: state, FAKE_NUDGE_MODE: 'off', KB_FLOW_DIR: fd21 });
  sessionStop(t, { KB_DEBT_STATE: state, FAKE_NUDGE_MODE: 'off', KB_FLOW_DIR: fd21 });
  const out = sessionStop(t, { KB_DEBT_STATE: state, FAKE_NUDGE_MODE: 'off', KB_FLOW_DIR: fd21 });

  assert.equal(stopContext(out), '', 'mode=off → stdout 无 nudge');
  // 判别性：off 跳过了 evaluateFlowStall，flowSeen 不应被更新
  const s = readStateFile(state);
  const staleTicks = (s && s.flowSeen && s.flowSeen.n21 && s.flowSeen.n21.staleTicks) || 0;
  assert.equal(staleTicks, 0, 'off 不应评估 flowSeen（staleTicks 应为 0）');
  ok('nudge mode=off 不触发不记账');
} catch (e) { bad('21 nudge off no emit', e); }

// ══════════════════════════════════════════════════════════════════
//  行为 22：nudge mode=shadow、有停滞实例 → 无 nudge 段，但状态文件里
//          flowSeen 的 staleTicks 仍在累加（评估照跑）。
//  这条和 21 配对才能区分 shadow 与 off。
//  [现应红：当前实现无 shadow 概念]
// ══════════════════════════════════════════════════════════════════
try {
  const state = join(workDir, 'state-case22.json');
  const t = join(workDir, 't-case22.jsonl');
  const fd22 = nudgeSetup(22, 'n22');
  initTranscript(t);

  sessionStop(t, { KB_DEBT_STATE: state, FAKE_NUDGE_MODE: 'shadow', KB_FLOW_DIR: fd22 });
  sessionStop(t, { KB_DEBT_STATE: state, FAKE_NUDGE_MODE: 'shadow', KB_FLOW_DIR: fd22 });
  const out = sessionStop(t, { KB_DEBT_STATE: state, FAKE_NUDGE_MODE: 'shadow', KB_FLOW_DIR: fd22 });

  // 不发
  assert.equal(stopContext(out), '', 'shadow → stdout 无 nudge');
  // 但 flowSeen 照记
  const s = readStateFile(state);
  assert.ok(s && s.flowSeen && s.flowSeen.n22, 'shadow 应写 flowSeen');
  assert.ok(s.flowSeen.n22.staleTicks >= 2,
    `shadow 应累加 staleTicks（≥2），实得 ${s && s.flowSeen && s.flowSeen.n22 && s.flowSeen.n22.staleTicks}`);
  ok('nudge mode=shadow 记账不发');
} catch (e) { bad('22 nudge shadow record only', e); }

// ══════════════════════════════════════════════════════════════════
//  行为 23：nudge mode=off 不得误伤 staleness
//  同时让 staleness mode=emit 且越阈 → 仍出 staleness 段，且状态文件
//  tick 正常递增。
//  [现应绿：回归守卫——nudge 不干扰 staleness 评估]
// ══════════════════════════════════════════════════════════════════
try {
  const state = join(workDir, 'state-case23.json');
  const t = join(workDir, 't-case23.jsonl');
  touchSync();
  initTranscript(t);
  // 不设 flow 实例：只测 staleness，nudge 无实例可停滞

  // Stop 1：arm（staleness mode=emit 默认）
  sessionStop(t, { KB_DEBT_STATE: state, FAKE_NUDGE_MODE: 'off', FAKE_STALE_MODE: 'emit', KB_FLOW_NUDGE: '1', KB_FLOW_DIR: STALE_FLOW_DIR });
  appendTranscript(t, 500);

  // Stop 2：投影 arm=10 → 500 > 10 越阈
  const out = sessionStop(t, { KB_DEBT_STATE: state, FAKE_NUDGE_MODE: 'off', FAKE_STALE_MODE: 'emit', KB_FLOW_NUDGE: '1', KB_FLOW_DIR: STALE_FLOW_DIR });

  assert.match(stopContext(out), /kind="staleness"/, 'nudge off 不应误伤 staleness');
  const s = readStateFile(state);
  assert.ok(s && s.tick >= 2, 'tick 正常递增');
  ok('nudge mode=off 不误伤 staleness');
} catch (e) { bad('23 nudge off staleness intact', e); }

// ══════════════════════════════════════════════════════════════════
//  行为 24：KB_FLOW_NUDGE=0 压过投影 emit → 不发。
//  现应绿（回归）。
// ══════════════════════════════════════════════════════════════════
try {
  const state = join(workDir, 'state-case24.json');
  const t = join(workDir, 't-case24.jsonl');
  const fd24 = nudgeSetup(24, 'n24');
  initTranscript(t);

  sessionStop(t, { KB_DEBT_STATE: state, KB_FLOW_NUDGE: '0', KB_FLOW_DIR: fd24 });
  sessionStop(t, { KB_DEBT_STATE: state, KB_FLOW_NUDGE: '0', KB_FLOW_DIR: fd24 });
  const out = sessionStop(t, { KB_DEBT_STATE: state, KB_FLOW_NUDGE: '0', KB_FLOW_DIR: fd24 });

  assert.equal(stopContext(out), '', 'KB_FLOW_NUDGE=0 压过投影 emit → 无 nudge');
  ok('nudge KB_FLOW_NUDGE=0 强制不发');
} catch (e) { bad('24 nudge env suppress', e); }

// ══════════════════════════════════════════════════════════════════
//  行为 25：KB_FLOW_NUDGE=1 压过投影 off → 仍发。
//  [现应红：当前实现不读投影 mode，KB_FLOW_NUDGE=1 走旧路径已触发——
//   但迁移后须走新路径才判定为「env 压过投影」]
// ══════════════════════════════════════════════════════════════════
try {
  const state = join(workDir, 'state-case25.json');
  const t = join(workDir, 't-case25.jsonl');
  const fd25 = nudgeSetup(25, 'n25');
  initTranscript(t);

  sessionStop(t, { KB_DEBT_STATE: state, FAKE_NUDGE_MODE: 'off', KB_FLOW_NUDGE: '1', KB_FLOW_DIR: fd25 });
  sessionStop(t, { KB_DEBT_STATE: state, FAKE_NUDGE_MODE: 'off', KB_FLOW_NUDGE: '1', KB_FLOW_DIR: fd25 });
  const out = sessionStop(t, { KB_DEBT_STATE: state, FAKE_NUDGE_MODE: 'off', KB_FLOW_NUDGE: '1', KB_FLOW_DIR: fd25 });

  assert.match(stopContext(out), /kind="nudge"/, 'KB_FLOW_NUDGE=1 压过投影 off → 仍发');
  ok('nudge KB_FLOW_NUDGE=1 强制发压过 off');
} catch (e) { bad('25 nudge env force over off', e); }

// ══════════════════════════════════════════════════════════════════
//  行为 26：投影 stallTicks 被消费
//  投影给 stallTicks 为 3 → 连续 Stop 时应在第 3 拍才触发，第 2 拍不触发。
//  若实现仍用 DEFAULT_CONFIG 的 2，这条会红。
//  [现应红：当前实现不消费投影 stallTicks]
// ══════════════════════════════════════════════════════════════════
try {
  const state = join(workDir, 'state-case26.json');
  const t = join(workDir, 't-case26.jsonl');
  const fd26 = nudgeSetup(26, 'n26');
  initTranscript(t);

  // Stop 1：首见，staleTicks=0
  sessionStop(t, { KB_DEBT_STATE: state, FAKE_NUDGE_STALL_TICKS: '3', KB_FLOW_DIR: fd26 });
  // Stop 2：staleTicks=1，投影 stallTicks=3 应尚未触发
  const out2 = sessionStop(t, { KB_DEBT_STATE: state, FAKE_NUDGE_STALL_TICKS: '3', KB_FLOW_DIR: fd26 });
  assert.equal(stopContext(out2), '', 'stallTicks=3 时第 2 拍不应触发 nudge');

  // Stop 3：staleTicks=2，仍不应触发（stallTicks=3）
  const out3 = sessionStop(t, { KB_DEBT_STATE: state, FAKE_NUDGE_STALL_TICKS: '3', KB_FLOW_DIR: fd26 });
  assert.equal(stopContext(out3), '', 'stallTicks=3 时第 3 拍不应触发 nudge');

  // Stop 4：staleTicks=3 → stallTicks 到点
  const out4 = sessionStop(t, { KB_DEBT_STATE: state, FAKE_NUDGE_STALL_TICKS: '3', KB_FLOW_DIR: fd26 });
  assert.match(stopContext(out4), /kind="nudge"/, 'stallTicks=3 时第 4 拍应触发 nudge');
  ok('nudge 投影 stallTicks 被消费');
} catch (e) { bad('26 nudge projection stallTicks consumed', e); }

// ══════════════════════════════════════════════════════════════════
//  行为 27：防回环红线（最重要的回归守卫）
//  mtime 保持不变连续跑 4 次 Stop，催办有且只有一次（在 staleTicks 到点
//  那一拍），第 3、4 拍不得重复触发。
//  evaluateFlowStall 用的是 staleTicks 严格等于 stallTicks，不是大于等于；
//  改成大于等于就会每拍都触发、引入自激回环。
//  [现应绿：红线]——注释里写明这是红线。
// ══════════════════════════════════════════════════════════════════
try {
  const state = join(workDir, 'state-case27.json');
  const t = join(workDir, 't-case27.jsonl');
  const fd27 = nudgeSetup(27, 'n27');
  initTranscript(t);

  // Stop 1：首见，staleTicks=0
  sessionStop(t, { KB_DEBT_STATE: state, KB_FLOW_DIR: fd27 });
  // Stop 2：staleTicks=1
  sessionStop(t, { KB_DEBT_STATE: state, KB_FLOW_DIR: fd27 });
  // Stop 3：staleTicks=2 → stallTicks 到点，催办触发
  const out3 = sessionStop(t, { KB_DEBT_STATE: state, KB_FLOW_DIR: fd27 });
  assert.match(stopContext(out3), /kind="nudge"/, '第 3 拍 staleTicks=2 应触发 nudge');

  // Stop 4：staleTicks=3 > stallTicks=2，不得重复触发
  const out4 = sessionStop(t, { KB_DEBT_STATE: state, KB_FLOW_DIR: fd27 });
  // **红线**：assert.doesNotMatch 对空字符串也通过，但空字符串意味着 strickly equals 防回环
  assert.doesNotMatch(stopContext(out4), /kind="nudge"/,
    '【红线】第 4 拍 staleTicks=3 > stallTicks=2，不得重复触发 nudge——evaluateFlowStall 用 === 不是 >=');
  ok('nudge 防回环红线守卫');
} catch (e) { bad('27 nudge anti-loop red line', e); }

// ══════════════════════════════════════════════════════════════════
//  行为 28：断链留痕覆盖 nudge
//  投影加载失败 → 日志出现 claude.nudge 一条 WARN。
//  [现应红：当前 CLAUDE_INJECTION_KINDS 不含 'nudge']
// ══════════════════════════════════════════════════════════════════
try {
  const state = join(workDir, 'state-case28.json');
  const t = join(workDir, 't-case28.jsonl');
  const log = join(workDir, 'nudge-broken.log');
  initTranscript(t);

  // 投影加载失败 + nudge 是 configDriven → 应触发断链告警
  sessionStop(t, {
    KB_DEBT_STATE: state,
    FAKE_POLICY_FAIL: '1',
    KB_DEBT_LOG: log,
    KB_DEBT_DEBUG: '',
  });

  const logContent = existsSync(log) ? readFileSync(log, 'utf-8') : '';
  assert.match(logContent, /claude\.nudge/, '投影失败 → 日志应有 claude.nudge WARN');
  ok('断链留痕覆盖 nudge');
} catch (e) { bad('28 broken chain nudge', e); }

// ══════════════════════════════════════════════════════════════════
//  行为 29：投影加载失败时 nudge 必须退回迁移前现状 = 默认开。
//
//  nudge 迁移前默认开（原 `KB_FLOW_NUDGE !== '0'` 即启用），与 staleness
//  迁移前默认关的 fallback 方向**相反**，此处是判别性守卫。
//
//  投影加载失败 + KB_FLOW_NUDGE 未设 + 有停滞实例 → **仍然发**。
//  若写成 fallback 到 'off'，断链时反而会把常用的催办悄悄关掉，
//  恰好在最不该有惊喜的场景（投影已失效）。
//  [现应红：当前实现不读投影，经旧路径已发——迁移后须经投影 fallback
//   路径判定为 emit]
// ══════════════════════════════════════════════════════════════════
try {
  const state = join(workDir, 'state-case29.json');
  const t = join(workDir, 't-case29.jsonl');
  const fd29 = nudgeSetup(29, 'n29');
  initTranscript(t);

  // 投影加载失败 + KB_FLOW_NUDGE 未设 → 退回默认开
  sessionStop(t, { KB_DEBT_STATE: state, FAKE_POLICY_FAIL: '1', KB_FLOW_DIR: fd29 });
  sessionStop(t, { KB_DEBT_STATE: state, FAKE_POLICY_FAIL: '1', KB_FLOW_DIR: fd29 });
  const out = sessionStop(t, { KB_DEBT_STATE: state, FAKE_POLICY_FAIL: '1', KB_FLOW_DIR: fd29 });

  assert.match(stopContext(out), /kind="nudge"/,
    '投影失败 + KB_FLOW_NUDGE 未设 → 退回迁移前默认开，应仍发');
  ok('无投影时 nudge 退回默认开（与 staleness fallback 相反）');
} catch (e) { bad('29 nudge fallback emit', e); }

// ── 汇总 ────────────────────────────────────────────────────────
console.log(`\nclaude-hook test: ${pass} ok, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
