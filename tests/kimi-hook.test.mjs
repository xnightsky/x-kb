#!/usr/bin/env node
/*
 * kimi-hook.test.mjs — Kimi adapter（kb-kimi-hook.mjs）的进程级集成测试
 * @module tests/kimi-hook.test
 *
 * 照 Kimi Code 真实方式驱动 command hook：stdin JSON（snake_case）+ 按 hook_event_name 分发。
 * 用 KB_CLI_PATH 指向 fake CLI、KB_KIMI_DIR 隔离会话状态。
 * 验证：UserPromptSubmit 首轮注 bootstrap / 二轮静默 / core 失败退 menu / 无 CLI 留白；
 *      PreToolUse 命中未过闸出 deny、其它留白；恒 exit 0。
 *
 * @behavior 退出码契约
 *   Given 跑完全部断言 When 任一断言抛错 Then exit 1，全部通过则 exit 0
 * @behavior 配置驱动-bootstrap 关
 *   Given FAKE_POLICY_BOOTSTRAP_OFF=1 When 首轮 UserPromptSubmit Then stdout 空（不注入）
 * @behavior 配置驱动-menu 关+core 失败
 *   Given FAKE_POLICY_MENU_OFF=1 + FAKE_CORE_FAIL=1 When UserPromptSubmit Then stdout 空（降级支路被掐）
 * @behavior 配置驱动-menu 关但 core 正常
 *   Given FAKE_POLICY_MENU_OFF=1 When 首轮 UserPromptSubmit Then 仍正常注入 bootstrap（关 menu 不误伤主路）
 * @behavior 配置驱动-flowGate 关
 *   Given FAKE_POLICY_GATE_OFF=1 + 命中未过闸 flow next When PreToolUse Then 不 deny、stdout 空
 * @behavior 配置驱动-断链留痕
 *   Given FAKE_POLICY_FAIL=1（投影不可用）+ 无 KB_KIMI_DEBUG When UserPromptSubmit Then KB_KIMI_LOG 含 WARN config-drive-broken
 * @behavior 配置驱动-零误报
 *   Given 投影正常 When UserPromptSubmit Then KB_KIMI_LOG 无 config-drive-broken
 */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const hook = resolve(__dirname, '..', 'extension', 'kimi', 'kb-kimi-hook.mjs');
const repoRoot = resolve(__dirname, '..');

const workDir = mkdtempSync(join(tmpdir(), 'kbkimi-hook-'));
const stateDir = join(workDir, 'state');
const fakeCli = join(workDir, 'fake-kb-cli.mjs');
writeFileSync(fakeCli, `
import { writeFileSync as _wf } from 'node:fs';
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
} else if (command === 'injection-policy') {
  const proj = {
    configPresent: true,
    adapter: 'kimi',
    model: null,
    situation: null,
    policyVersion: '2026-07-20.a',
    kinds: {
      bootstrap: { supported: true, configDriven: true, mode: 'emit' },
      menu: { supported: true, configDriven: true, mode: 'emit' },
      staleness: { supported: false, configDriven: false, mode: 'off', thresholds: { volumeUnit: 'turns', arm: 6, hard: 15, cooldown: 1 } },
      nudge: { supported: false, configDriven: false, mode: 'off', events: { check: 'Stop' }, stallTicks: 2, scope: 'session' },
      flowGate: { supported: true, configDriven: true, mode: 'emit', events: { gate: 'PreToolUse' } },
    },
  };
  if (process.env.FAKE_POLICY_FAIL === '1') process.exit(1);
  if (process.env.FAKE_POLICY_BOOTSTRAP_OFF === '1') proj.kinds.bootstrap.mode = 'off';
  if (process.env.FAKE_POLICY_MENU_OFF === '1') proj.kinds.menu.mode = 'off';
  if (process.env.FAKE_POLICY_GATE_OFF === '1') proj.kinds.flowGate.mode = 'off';
  if (process.env.FAKE_POLICY_CONFIG_MISSING === '1') proj.configPresent = false;
  console.log(JSON.stringify(proj));
} else if (command === 'attention') {
  // 桶对齐探针：记下本次收到的 KB_FLOW_SESSION（证明 hook 继承而非合成 kimi-<sid>）
  if (process.env.FLOW_SESSION_SINK) _wf(process.env.FLOW_SESSION_SINK, process.env.KB_FLOW_SESSION || '<unset>');
  const mode = process.env.FAKE_ATTENTION_MODE || 'menu';
  if (mode === 'gate') console.log(JSON.stringify({ mode: 'gate', instance: 'main', node: 'health-check', passed: false }));
  else console.log(JSON.stringify({ mode: 'menu', menu: [] }));
} else {
  process.exit(1);
}
`, 'utf-8');

let pass = 0;
let fail = 0;
const ok = (n) => { pass++; console.log(`OK   ${n}`); };
const bad = (n, e) => { fail++; console.log(`FAIL ${n}: ${e.message}`); };

/**
 * 驱动 hook：喂 stdin JSON，收 stdout（raw 字符串）。execFileSync 在 exit≠0 时抛 → 顺带验「恒 exit 0」。
 * @param {object} payload - stdin JSON（含 hook_event_name / session_id / cwd / 事件专属字段）
 * @param {object} extraEnv
 * @returns {string}
 */
const run = (payload, extraEnv = {}) => execFileSync(process.execPath, [hook], {
  input: JSON.stringify({ cwd: repoRoot, ...payload }),
  encoding: 'utf-8',
  env: { ...process.env, KB_CLI_PATH: fakeCli, KB_KIMI_DIR: stateDir, ...extraEnv },
}).trim();

const ups = (session, extraEnv = {}) => run({ hook_event_name: 'UserPromptSubmit', session_id: session }, extraEnv);
const pre = (command, extraEnv = {}) => run(
  { hook_event_name: 'PreToolUse', session_id: 'gate-sess', tool_name: 'Bash', tool_input: { command } },
  extraEnv,
);

// 1. UserPromptSubmit 首轮 → 注 bootstrap；二轮同会话 → 静默
try {
  const first = ups('sess-a');
  assert.match(first, /^<x-kb cmd="kimi" kind="bootstrap" v="1">/, '首轮注 bootstrap');
  assert.match(first, /write-plan: 用户要求写计划/, 'bootstrap 含候选场景');
  assert.ok(existsSync(join(stateDir, 'sess-a.json')), '写会话状态');
  const second = ups('sess-a');
  assert.equal(second, '', '同会话二轮静默（幂等）');
  ok('UserPromptSubmit 首轮注入 + 二轮静默');
} catch (e) { bad('user prompt submit once', e); }

// 2. core 失败 → 退 menu-only（仍自包含）
try {
  const out = ups('sess-b', { FAKE_CORE_FAIL: '1' });
  assert.match(out, /^<x-kb cmd="kimi" kind="menu" v="1">/, 'core 失败退 kind=menu');
  assert.match(out, /候选场景/, 'menu 降级自包含');
  ok('core 失败退 menu 降级');
} catch (e) { bad('core fail degrade', e); }

// 3. CLI 都失败 → 留白，但仍标记已尝试（下一轮不再 spawn）
try {
  const out = ups('sess-c', { FAKE_CORE_FAIL: '1', FAKE_SCENARIOS_FAIL: '1' });
  assert.equal(out, '', 'core+scenarios 都失败 → 无注入');
  assert.ok(existsSync(join(stateDir, 'sess-c.json')), '仍标记已尝试（避免每回合 spawn）');
  ok('CLI 全失败留白且标记已尝试');
} catch (e) { bad('cli all fail', e); }

// 4. CLI 缺失（KB_CLI_PATH 指向不存在）→ 留白、exit 0
try {
  const out = run({ hook_event_name: 'UserPromptSubmit', session_id: 'sess-d' }, { KB_CLI_PATH: join(workDir, 'nope.mjs') });
  assert.equal(out, '', 'CLI 缺失 → 无注入、不破环');
  ok('CLI 缺失静默放行');
} catch (e) { bad('cli missing', e); }

// 5. PreToolUse：命中未过闸 flow next → deny；其它留白
try {
  const denied = pre('x-kb flow next --on main', { FAKE_ATTENTION_MODE: 'gate' });
  const parsed = JSON.parse(denied);
  assert.equal(parsed.hookSpecificOutput.permissionDecision, 'deny', 'gate 未过 → deny');
  assert.match(parsed.hookSpecificOutput.permissionDecisionReason, /run-node health-check --on main/, 'deny 给补救');

  assert.equal(pre('x-kb flow status', { FAKE_ATTENTION_MODE: 'gate' }), '', '非 flow next 留白');
  assert.equal(pre('x-kb flow next --on main', { FAKE_ATTENTION_MODE: 'menu' }), '', '非 gate 态留白');
  assert.equal(
    run({ hook_event_name: 'PreToolUse', session_id: 'g', tool_name: 'Read', tool_input: {} }, { FAKE_ATTENTION_MODE: 'gate' }),
    '', '非 Bash 工具留白',
  );
  ok('PreToolUse 硬闸仅拦未过闸 flow next');
} catch (e) { bad('pre tool gate', e); }

// 5b. 桶对齐回归：hook 给 attention 的 KB_FLOW_SESSION 必须**继承** ambient（= 模型 bash 同款桶），
//     绝不合成 kimi-<sid>——否则读 kimi-<sid> 空桶、硬闸永不 fire（原 bug；stub 曾掩盖，故此处专测）。
try {
  const sink = join(workDir, 'flow-session-sink.txt');
  // ① ambient 设了 KB_FLOW_SESSION=my-bucket → hook 应原样继承传给 attention
  pre('x-kb flow next --on main', { FAKE_ATTENTION_MODE: 'gate', FLOW_SESSION_SINK: sink, KB_FLOW_SESSION: 'my-bucket' });
  assert.equal(readFileSync(sink, 'utf-8'), 'my-bucket', 'hook 继承 ambient KB_FLOW_SESSION（不覆盖）');
  // ② ambient 未设 KB_FLOW_SESSION → attention 收到 <unset>（落 default 桶，= 模型 flow 所在），绝不是 kimi-<sid>
  const env2 = { FAKE_ATTENTION_MODE: 'gate', FLOW_SESSION_SINK: sink };
  const clean = { ...process.env }; delete clean.KB_FLOW_SESSION;
  execFileSync(process.execPath, [hook], {
    input: JSON.stringify({ cwd: repoRoot, hook_event_name: 'PreToolUse', session_id: 'sess-x', tool_name: 'Bash', tool_input: { command: 'x-kb flow next --on main' } }),
    encoding: 'utf-8', env: { ...clean, KB_CLI_PATH: fakeCli, KB_KIMI_DIR: stateDir, ...env2 },
  });
  const got = readFileSync(sink, 'utf-8');
  assert.equal(got, '<unset>', '未设时不合成 → 落 default 桶（与模型 bash 一致）');
  assert.doesNotMatch(got, /kimi-/, '绝不合成 kimi-<sid>（原 bug 回归守卫）');
  ok('flow 桶对齐：attention 继承 ambient KB_FLOW_SESSION，不合成 kimi-<sid>');
} catch (e) { bad('pre tool gate', e); }

// 6. 坏/空 stdin、未知事件 → 留白、exit 0
try {
  assert.equal(execFileSync(process.execPath, [hook], { input: '', encoding: 'utf-8', env: { ...process.env, KB_CLI_PATH: fakeCli, KB_KIMI_DIR: stateDir } }).trim(), '', '空 stdin 留白');
  assert.equal(execFileSync(process.execPath, [hook], { input: 'not json', encoding: 'utf-8', env: { ...process.env, KB_CLI_PATH: fakeCli, KB_KIMI_DIR: stateDir } }).trim(), '', '坏 JSON 留白');
  assert.equal(run({ hook_event_name: 'SessionStart', session_id: 's' }), '', '只观察事件（SessionStart）留白');
  ok('坏输入 / 未处理事件恒留白 exit 0');
} catch (e) { bad('robustness', e); }

// ── 配置驱动测试（投影 policy 开关）────────────────────────
// 7. bootstrap 关 → 首轮无注入
//   [预期失败：当前 hook 不查 injection-policy，等绿步实现]
try {
  const out = ups('pol-bootstrap-off', { FAKE_POLICY_BOOTSTRAP_OFF: '1' });
  assert.equal(out, '', 'bootstrap off → 首轮无注入');
  ok('配置驱动 bootstrap 关');
} catch (e) { bad('policy bootstrap off', e); }

// 8. menu 关 + core 失败 → 降级支路被掐 = stdout 空
//   [预期失败：当前 hook 不查 injection-policy，core 失败仍退 menu]
try {
  const out = ups('pol-menu-off-core-fail', { FAKE_POLICY_MENU_OFF: '1', FAKE_CORE_FAIL: '1' });
  assert.equal(out, '', 'menu off + core 失败 → 无注入（降级支路被掐）');
  ok('配置驱动 menu 关 + core 失败留白');
} catch (e) { bad('policy menu off core fail', e); }

// 9. menu 关但 core 正常 → 主路不受影响（最重要的一条断言）
//   [当前通过：hook 不查 policy → bootstrap 照常注。此为回归守卫，实现后仍须过]
try {
  const out = ups('pol-menu-off-core-ok', { FAKE_POLICY_MENU_OFF: '1' });
  assert.match(out, /^<x-kb cmd="kimi" kind="bootstrap" v="1">/, 'menu 关但 core 正常 → bootstrap 仍注入');
  ok('配置驱动 menu 关不误伤主路');
} catch (e) { bad('policy menu off core ok', e); }

// 10. flowGate 关 → 命中未过闸 flow next 也不 deny
//   [预期失败：当前 hook 不查 injection-policy，硬闸仍 fire]
try {
  const out = pre('x-kb flow next --on main', { FAKE_POLICY_GATE_OFF: '1', FAKE_ATTENTION_MODE: 'gate' });
  assert.equal(out, '', 'flowGate off → 不 deny、stdout 空');
  ok('配置驱动 flowGate 关');
} catch (e) { bad('policy gate off', e); }

// 11. 断链必留痕，且不被 DEBUG 门控
//   [预期失败：当前 hook 不查 injection-policy → 不写 KB_KIMI_LOG]
try {
  const logPath = join(workDir, 'kimi-inject-pol-fail.log');
  ups('pol-fail', { FAKE_POLICY_FAIL: '1', KB_KIMI_LOG: logPath });
  const log = existsSync(logPath) ? readFileSync(logPath, 'utf-8') : '';
  assert.match(log, /WARN.*config-drive-broken/, '投影不可用应记断链警告');
  ok('配置驱动断链留痕');
} catch (e) { bad('policy fail log', e); }

// 11b. configPresent=false 断链（成因②）：投影在手但拓扑无 injection 配置块
//   [预期失败：当前 hook 不查 injection-policy → 不写 KB_KIMI_LOG]
try {
  const logPath = join(workDir, 'kimi-inject-cfgmiss.log');
  ups('pol-cfgmiss', { FAKE_POLICY_CONFIG_MISSING: '1', KB_KIMI_LOG: logPath });
  const log = existsSync(logPath) ? readFileSync(logPath, 'utf-8') : '';
  assert.match(log, /WARN.*config-drive-broken/, 'configPresent=false 应有 WARN config-drive-broken');
  assert.match(log, /无配置可驱动/, '日志区分成因②：无 injection 配置块');
  ok('configPresent=false 断链留痕（成因②）');
} catch (e) { bad('policy config missing log', e); }

// 12. 零误报：投影正常时不写 config-drive-broken
//   [当前通过：hook 不写 KB_KIMI_LOG。实现后须确认不误报]
try {
  const logPath2 = join(workDir, 'kimi-inject-normal.log');
  ups('pol-normal', { KB_KIMI_LOG: logPath2 });
  const log = existsSync(logPath2) ? readFileSync(logPath2, 'utf-8') : '';
  assert.doesNotMatch(log, /config-drive-broken/, '健康态不该误报');
  ok('配置驱动零误报');
} catch (e) { bad('policy no false positive', e); }

console.log(`\nkimi-hook test: ${pass} ok, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
