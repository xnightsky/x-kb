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
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, utimesSync } from 'node:fs';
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
      staleness: { supported: true, configDriven: true, mode: 'shadow', thresholds: { volumeUnit: 'turns', arm: 2, hard: 4, cooldown: 1 } },
      nudge: { supported: true, configDriven: true, mode: 'off', events: { check: 'Stop' }, stallTicks: 2, scope: 'global' },
      flowGate: { supported: true, configDriven: true, mode: 'emit', events: { gate: 'PreToolUse' } },
    },
  };
  if (process.env.FAKE_POLICY_FAIL === '1') process.exit(1);
  if (process.env.FAKE_POLICY_NO_TOPOLOGY === '1') { console.log(JSON.stringify({ ok: false, errors: ['拓扑文件不存在: /nowhere/.kb-topology.example.yaml'] })); process.exit(1); }
  if (process.env.FAKE_POLICY_BOOTSTRAP_OFF === '1') proj.kinds.bootstrap.mode = 'off';
  if (process.env.FAKE_POLICY_MENU_OFF === '1') proj.kinds.menu.mode = 'off';
  if (process.env.FAKE_POLICY_GATE_OFF === '1') proj.kinds.flowGate.mode = 'off';
  if (process.env.FAKE_POLICY_CONFIG_MISSING === '1') proj.configPresent = false;
  proj.kinds.staleness.mode = process.env.FAKE_STALE_MODE || 'shadow';
  proj.kinds.nudge.mode = process.env.FAKE_NUDGE_MODE || 'off';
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

// Stop 驱动：ambient KB_FLOW_SESSION 一律剥掉（桶键铁律：缺省落 default 桶），除非用例显式给。
const stop = (session, extraEnv = {}) => {
  const env = { ...process.env, KB_CLI_PATH: fakeCli, KB_KIMI_DIR: stateDir, ...extraEnv };
  if (!('KB_FLOW_SESSION' in extraEnv)) delete env.KB_FLOW_SESSION;
  return execFileSync(process.execPath, [hook], {
    input: JSON.stringify({ cwd: repoRoot, hook_event_name: 'Stop', session_id: session }),
    encoding: 'utf-8',
    env,
  }).trim();
};
/** 造 default 桶 sync 标记并钉死 mtime（mtime 变化 = kbSync 信号）。 @returns {string} 标记路径 */
const makeSyncMarker = (flowDir, whenSec) => {
  mkdirSync(flowDir, { recursive: true });
  const marker = join(flowDir, 'default.sync');
  writeFileSync(marker, 'x');
  utimesSync(marker, whenSec, whenSec);
  return marker;
};
/** 造 default 桶 flow 实例并钉死 mtime（mtime 不变 = 停滞信号）。 @returns {string} 实例路径 */
const makeFlowInstance = (flowDir, name, whenSec) => {
  const dir = join(flowDir, 'default');
  mkdirSync(dir, { recursive: true });
  const inst = join(dir, `${name}.json`);
  writeFileSync(inst, '{}');
  utimesSync(inst, whenSec, whenSec);
  return inst;
};
const T0 = Math.floor(Date.now() / 1000) - 3600; // 固定过去时点，避免 mtime 撞当前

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

// 11c. 无拓扑 cwd 断链（第三成因桶）：CLI 跑通但报「拓扑文件不存在」(exit≠0)
//   → 准确文案「未接入 x-kb 拓扑」，不得再叫人「改 .kb-topology.yaml」（该文件不存在）。
try {
  const logPath = join(workDir, 'kimi-inject-notopo.log');
  ups('pol-notopo', { FAKE_POLICY_NO_TOPOLOGY: '1', KB_KIMI_LOG: logPath });
  const log = existsSync(logPath) ? readFileSync(logPath, 'utf-8') : '';
  assert.match(log, /WARN.*config-drive-broken/, '无拓扑应记断链警告');
  assert.match(log, /未接入 x-kb 拓扑/, '无拓扑成因用准确文案「未接入 x-kb 拓扑」');
  assert.doesNotMatch(log, /改 .*\.kb-topology\.yaml/, '无拓扑不得再叫人「改 .kb-topology.yaml」');
  ok('无拓扑 cwd 断链留痕（第三成因桶）');
} catch (e) { bad('policy no-topology log', e); }

// 12. 零误报：投影正常时不写 config-drive-broken
//   [当前通过：hook 不写 KB_KIMI_LOG。实现后须确认不误报]
try {
  const logPath2 = join(workDir, 'kimi-inject-normal.log');
  ups('pol-normal', { KB_KIMI_LOG: logPath2 });
  const log = existsSync(logPath2) ? readFileSync(logPath2, 'utf-8') : '';
  assert.doesNotMatch(log, /config-drive-broken/, '健康态不该误报');
  ok('配置驱动零误报');
} catch (e) { bad('policy no false positive', e); }

// ── Stop：staleness 接线（配置驱动，turns 路径）────────────────────────
// 13. emit + 越 arm 阈值 → Stop stdout 出 deny-JSON 含 staleness 文案
//   [预期失败：当前 hook 不分发 Stop]
try {
  const flowDir = join(workDir, 'flow-stale-a');
  makeSyncMarker(flowDir, T0);
  const env = { KB_FLOW_DIR: flowDir, FAKE_STALE_MODE: 'emit', FAKE_NUDGE_MODE: 'off' };
  assert.equal(stop('stale-a', env), '', 'Stop#1 首次见标记 → arm 不注入');
  assert.equal(stop('stale-a', env), '', 'Stop#2 debt=1 未越 arm=2');
  const out = stop('stale-a', env);
  const parsed = JSON.parse(out);
  assert.equal(parsed.hookSpecificOutput.permissionDecision, 'deny', 'Stop#3 debt=2 越 arm → deny');
  assert.match(parsed.hookSpecificOutput.permissionDecisionReason, /<x-kb cmd="hook" kind="staleness"/, '含 staleness 段');
  assert.match(parsed.hookSpecificOutput.permissionDecisionReason, /路由状态可能已过期/, 'staleness 文案');
  ok('Stop staleness emit 越阈出 deny-JSON');
} catch (e) { bad('stop staleness emit', e); }

// 14. shadow（缺省）→ 照记账（tick/kbDebt 递增）但 stdout 空
//   [预期失败：当前 hook 不分发 Stop]
try {
  const flowDir = join(workDir, 'flow-stale-b');
  makeSyncMarker(flowDir, T0);
  const env = { KB_FLOW_DIR: flowDir, FAKE_NUDGE_MODE: 'off' }; // FAKE_STALE_MODE 缺省 = shadow
  for (let i = 0; i < 3; i++) assert.equal(stop('stale-b', env), '', `shadow Stop#${i + 1} stdout 空`);
  const st = JSON.parse(readFileSync(join(stateDir, 'stale-b.json'), 'utf-8'));
  assert.equal(st.armed, true, 'shadow 照 arm');
  assert.equal(st.tick, 3, 'shadow 照记 tick');
  assert.equal(st.kbDebt, 2, 'shadow 照记 kbDebt（turns 恒 1/回合）');
  ok('Stop staleness shadow 记账不注入');
} catch (e) { bad('stop staleness shadow', e); }

// 15. off → 不评估不记账、stdout 空
//   [预期失败：当前 hook 不分发 Stop]
try {
  const flowDir = join(workDir, 'flow-stale-c');
  makeSyncMarker(flowDir, T0);
  const env = { KB_FLOW_DIR: flowDir, FAKE_STALE_MODE: 'off', FAKE_NUDGE_MODE: 'off' };
  for (let i = 0; i < 3; i++) assert.equal(stop('stale-c', env), '', `off Stop#${i + 1} stdout 空`);
  assert.equal(existsSync(join(stateDir, 'stale-c.json')), false, 'off → 不记账（state 文件都不建）');
  ok('Stop staleness off 不评估不记账');
} catch (e) { bad('stop staleness off', e); }

// 16. kbSync（default.sync mtime 变化）→ armed/归零、不注入
//   [预期失败：当前 hook 不分发 Stop]
try {
  const flowDir = join(workDir, 'flow-stale-d');
  const marker = makeSyncMarker(flowDir, T0);
  const env = { KB_FLOW_DIR: flowDir, FAKE_STALE_MODE: 'emit', FAKE_NUDGE_MODE: 'off' };
  stop('stale-d', env); // arm
  stop('stale-d', env); // debt=1
  utimesSync(marker, T0 + 60, T0 + 60); // 模型跑了 x-kb flow 操作 → 标记 mtime 推进
  assert.equal(stop('stale-d', env), '', 'kbSync 回合不注入');
  const st = JSON.parse(readFileSync(join(stateDir, 'stale-d.json'), 'utf-8'));
  assert.equal(st.armed, true, 'kbSync 后仍 armed');
  assert.equal(st.kbDebt, 0, 'kbSync → 债归零');
  ok('Stop staleness kbSync 归零');
} catch (e) { bad('stop staleness kbsync', e); }

// 17. 无投影（FAKE_POLICY_FAIL）→ 不评估不记账（fallback=现状无，两格此前不存在）
//   [预期失败：当前 hook 不分发 Stop]
try {
  const flowDir = join(workDir, 'flow-stale-e');
  makeSyncMarker(flowDir, T0);
  const env = { KB_FLOW_DIR: flowDir, FAKE_POLICY_FAIL: '1', FAKE_STALE_MODE: 'emit', FAKE_NUDGE_MODE: 'emit' };
  for (let i = 0; i < 3; i++) assert.equal(stop('stale-e', env), '', `无投影 Stop#${i + 1} stdout 空`);
  assert.equal(existsSync(join(stateDir, 'stale-e.json')), false, '无投影 → 不评估不记账');
  ok('Stop 无投影 fallback=不评估不记账不发');
} catch (e) { bad('stop staleness no projection', e); }

// 17b. 断链留痕：矩阵声称 ⚙ 但投影不可用 → KB_KIMI_LOG 含 config-drive-broken staleness / nudge
//   （上轮推迟：依赖 Task 4 矩阵翻格；不受 DEBUG 门控）
try {
  const flowDir = join(workDir, 'flow-broken-f');
  makeSyncMarker(flowDir, T0);
  const logPath = join(workDir, 'kimi-inject-stop-broken.log');
  stop('broken-f', { KB_FLOW_DIR: flowDir, FAKE_POLICY_FAIL: '1', FAKE_STALE_MODE: 'emit', FAKE_NUDGE_MODE: 'emit', KB_KIMI_LOG: logPath });
  const log = existsSync(logPath) ? readFileSync(logPath, 'utf-8') : '';
  assert.match(log, /WARN config-drive-broken kimi\.staleness/, 'staleness 断链留痕');
  assert.match(log, /WARN config-drive-broken kimi\.nudge/, 'nudge 断链留痕');
  ok('Stop 断链留痕 staleness+nudge');
} catch (e) { bad('stop config-drive-broken log', e); }

// 18. writeState 全量覆盖：Stop 路径必须保留 prev 的 bootstrapped 键
//   [预期失败：当前 hook 不分发 Stop]
try {
  const flowDir = join(workDir, 'flow-stale-g');
  makeSyncMarker(flowDir, T0);
  ups('boot-stop'); // 先 bootstrap → state 有 bootstrapped:true
  stop('boot-stop', { KB_FLOW_DIR: flowDir, FAKE_NUDGE_MODE: 'off' });
  const st = JSON.parse(readFileSync(join(stateDir, 'boot-stop.json'), 'utf-8'));
  assert.equal(st.bootstrapped, true, 'Stop 落盘不冲掉 bootstrap 幂等键');
  assert.equal(st.tick, 1, 'Stop 正常记账');
  ok('Stop state 保留 bootstrapped 键');
} catch (e) { bad('stop state preserve bootstrapped', e); }

// ── Stop：nudge 接线（配置驱动，default 桶 flow 实例停滞检测）────────────
// 19. emit + default 桶实例 mtime 连续不变达 stallTicks → deny-JSON 含 nudge 催办文案
//   [预期失败：当前 handleStop 未接 nudge]
try {
  const flowDir = join(workDir, 'flow-nudge-a');
  makeFlowInstance(flowDir, 'inst-a', T0);
  const env = { KB_FLOW_DIR: flowDir, FAKE_STALE_MODE: 'off', FAKE_NUDGE_MODE: 'emit' };
  assert.equal(stop('nudge-a', env), '', 'Stop#1 首见实例不计停滞');
  assert.equal(stop('nudge-a', env), '', 'Stop#2 staleTicks=1 未到 stallTicks=2');
  const out = stop('nudge-a', env);
  const parsed = JSON.parse(out);
  assert.equal(parsed.hookSpecificOutput.permissionDecision, 'deny', 'Stop#3 staleTicks=2 → deny');
  assert.match(parsed.hookSpecificOutput.permissionDecisionReason, /<x-kb cmd="hook" kind="nudge"/, '含 nudge 段');
  assert.match(parsed.hookSpecificOutput.permissionDecisionReason, /inst-a/, 'nudge 点名停滞实例');
  assert.match(parsed.hookSpecificOutput.permissionDecisionReason, /未推进/, 'nudge 催办文案');
  ok('Stop nudge emit 停滞达阈出 deny-JSON');
} catch (e) { bad('stop nudge emit', e); }

// 20. 严格相等只 fire 一次（staleTicks=stallTicks+1 不再发）
//   [预期失败：当前 handleStop 未接 nudge]
try {
  const flowDir = join(workDir, 'flow-nudge-b');
  makeFlowInstance(flowDir, 'inst-b', T0);
  const env = { KB_FLOW_DIR: flowDir, FAKE_STALE_MODE: 'off', FAKE_NUDGE_MODE: 'emit' };
  stop('nudge-b', env); // 首见
  stop('nudge-b', env); // stale=1
  assert.notEqual(stop('nudge-b', env), '', 'stale=2 触发一次');
  assert.equal(stop('nudge-b', env), '', 'stale=3 不再发（严格相等防护回环）');
  assert.equal(stop('nudge-b', env), '', 'stale=4 仍不发');
  ok('Stop nudge 严格相等只 fire 一次');
} catch (e) { bad('stop nudge fire once', e); }

// 21. off（缺省）→ 不评估、stdout 空
//   [预期失败：当前 handleStop 未接 nudge；缺省 off 时该用例现在也绿，作回归守卫]
try {
  const flowDir = join(workDir, 'flow-nudge-c');
  makeFlowInstance(flowDir, 'inst-c', T0);
  const env = { KB_FLOW_DIR: flowDir, FAKE_STALE_MODE: 'off' }; // FAKE_NUDGE_MODE 缺省 = off
  for (let i = 0; i < 3; i++) assert.equal(stop('nudge-c', env), '', `off Stop#${i + 1} stdout 空`);
  assert.equal(existsSync(join(stateDir, 'nudge-c.json')), false, 'off → 不评估不记账');
  ok('Stop nudge off 不评估');
} catch (e) { bad('stop nudge off', e); }

// 22. shadow → 评估记账（flowSeen 落盘）不发
//   [预期失败：当前 handleStop 未接 nudge]
try {
  const flowDir = join(workDir, 'flow-nudge-d');
  makeFlowInstance(flowDir, 'inst-d', T0);
  const env = { KB_FLOW_DIR: flowDir, FAKE_STALE_MODE: 'off', FAKE_NUDGE_MODE: 'shadow' };
  for (let i = 0; i < 3; i++) assert.equal(stop('nudge-d', env), '', `shadow Stop#${i + 1} stdout 空`);
  const st = JSON.parse(readFileSync(join(stateDir, 'nudge-d.json'), 'utf-8'));
  assert.equal(st.flowSeen['inst-d'].staleTicks, 2, 'shadow 照记 flowSeen.staleTicks');
  ok('Stop nudge shadow 记账不发');
} catch (e) { bad('stop nudge shadow', e); }

// 23. 实例 mtime 推进 → staleTicks 归零
//   [预期失败：当前 handleStop 未接 nudge]
try {
  const flowDir = join(workDir, 'flow-nudge-e');
  const inst = makeFlowInstance(flowDir, 'inst-e', T0);
  const env = { KB_FLOW_DIR: flowDir, FAKE_STALE_MODE: 'off', FAKE_NUDGE_MODE: 'emit' };
  stop('nudge-e', env); // 首见
  stop('nudge-e', env); // stale=1
  utimesSync(inst, T0 + 120, T0 + 120); // 实例被 pump → mtime 推进
  assert.equal(stop('nudge-e', env), '', 'mtime 推进回合不催办');
  const st = JSON.parse(readFileSync(join(stateDir, 'nudge-e.json'), 'utf-8'));
  assert.equal(st.flowSeen['inst-e'].staleTicks, 0, 'mtime 推进 → staleTicks 归零');
  ok('Stop nudge mtime 推进归零重计');
} catch (e) { bad('stop nudge mtime reset', e); }

// 24. staleness 与 nudge 同回合命中 → deny-JSON reason 拼接两段
//   [预期失败：当前 handleStop 未接 nudge]
try {
  const flowDir = join(workDir, 'flow-both-g');
  makeSyncMarker(flowDir, T0);
  makeFlowInstance(flowDir, 'inst-g', T0);
  const env = { KB_FLOW_DIR: flowDir, FAKE_STALE_MODE: 'emit', FAKE_NUDGE_MODE: 'emit' };
  stop('both-g', env); // staleness arm；nudge 首见
  stop('both-g', env); // debt=1；stale=1
  const out = stop('both-g', env); // debt=2 越 arm → L1；stale=2 → nudge
  const parsed = JSON.parse(out);
  assert.equal(parsed.hookSpecificOutput.permissionDecision, 'deny');
  const reason = parsed.hookSpecificOutput.permissionDecisionReason;
  assert.match(reason, /<x-kb cmd="hook" kind="staleness"/, '拼接含 staleness 段');
  assert.match(reason, /<x-kb cmd="hook" kind="nudge"/, '拼接含 nudge 段');
  ok('Stop staleness+nudge 同回合拼接注入');
} catch (e) { bad('stop both inject', e); }

console.log(`\nkimi-hook test: ${pass} ok, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
