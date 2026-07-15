#!/usr/bin/env node
/*
 * debt-hook.test.mjs — Claude adapter（kb-debt-hook.mjs）的进程级集成测试
 * @module skills-def/kb/tests/debt-hook.test
 *
 * 照 Claude Code 真实方式驱动 hook：合成 transcript jsonl fixture + stdin JSON + Stop 检查点
 * 验证新语义：休眠(未同步)→ 首个 CLI sync 标记 arm → 漂移累加 L1→L2 → marker mtime 变 re-arm。
 * 并专门看：transcript 里的 marker / Skill 工具调用不再触发归零（行为反转看护）。
 * 用法 node tests/debt-hook.test.mjs （或 pnpm -F @skill/kb run test:debt-hook）
 *
 * @behavior 退出码契约
 *   Given 跑完全部断言 When 任一断言抛错 Then exit 1，全部通过则 exit 0
 */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const hook = resolve(__dirname, '..', 'extension', 'claude', 'kb-debt-hook.mjs');
const hooksConfig = resolve(__dirname, '..', 'extension', 'claude', 'hooks', 'hooks.json');
const repoRoot = resolve(__dirname, '..', '..', '..'); // tests → kb → skills-def → repo 根

const workDir = mkdtempSync(join(tmpdir(), 'kbdebt-hook-'));
const stateDir = join(workDir, 'state');
const flowDir = join(workDir, 'flow');
mkdirSync(flowDir, { recursive: true });
const transcript = join(workDir, 't.jsonl');
writeFileSync(transcript, '');
const fakeCli = join(workDir, 'fake-kb-cli.mjs');
writeFileSync(fakeCli, `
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
} else if (command === 'attention') {
  const mode = process.env.FAKE_ATTENTION_MODE || 'menu';
  if (mode === 'gate' && process.env.KB_FLOW_SESSION === 'event-session') console.log(JSON.stringify({ mode: 'gate', instance: 'main', node: 'health-check', passed: false }));
  else console.log(JSON.stringify({ mode: 'menu', menu: [] }));
} else if (command === 'chains' && process.argv[3] === '--status') {
  console.log('[fake-chains] active: main@health-check');
} else {
  process.exit(1);
}
`, 'utf-8');

let pass = 0;
let fail = 0;
const ok = (n) => { pass++; console.log(`OK   ${n}`); };
const bad = (n, e) => { fail++; console.log(`FAIL ${n}: ${e.message}`); };

// ── transcript fixture 构造（mimic CC jsonl）──
const writeLine = (obj) => appendFileSync(transcript, `${JSON.stringify(obj)}\n`);
const asst = (...blocks) => writeLine({ type: 'assistant', message: { role: 'assistant', content: blocks } });
const usr = (...blocks) => writeLine({ type: 'user', message: { role: 'user', content: blocks } });
const text = (s) => ({ type: 'text', text: s });
const toolUse = (name, input) => ({ type: 'tool_use', name, input });
const toolResult = (s) => ({ type: 'tool_result', content: s });
const big = (n) => 'x'.repeat(n);

// 用 KB_DEBT_THRESHOLDS 环境变量把阈值调小（L1=1000B / L2=2000B），漂移块用 ~1.5KB 即可跨阈
const THRESHOLDS = '1000,2000';

const runHook = (session = 's', extraEnv = {}) => {
  const out = execFileSync(process.execPath, [hook], {
    input: JSON.stringify({ session_id: session, transcript_path: transcript, cwd: repoRoot }),
    encoding: 'utf-8',
    env: {
      ...process.env,
      KB_DEBT_DIR: stateDir,
      KB_FLOW_DIR: flowDir,
      KB_DEBT_SESSION: session,
      KB_DEBT_STATE: '',
      KB_DEBT_THRESHOLDS: THRESHOLDS,
      KB_DEBT_EMIT: '1',
      ...extraEnv,
    },
  });
  return out.trim() ? JSON.parse(out) : null;
};
const ctxOf = (r) => r?.hookSpecificOutput?.additionalContext || '';
const readSt = (session = 's') => JSON.parse(readFileSync(join(stateDir, `${session}.json`), 'utf-8'));
const markerPath = (session = 's') => join(flowDir, `${session}.sync`);
const instancePath = (session = 's', name = 'main') => join(flowDir, session, `${name}.json`);
const runEvent = (hookEventName, eventPayload = {}, extraEnv = {}) => {
  const out = execFileSync(process.execPath, [hook], {
    input: JSON.stringify({
      session_id: 'event-session', transcript_path: transcript, cwd: repoRoot,
      hook_event_name: hookEventName, ...eventPayload,
    }),
    encoding: 'utf-8',
    env: { ...process.env, KB_CLI_PATH: fakeCli, ...extraEnv },
  });
  return out.trim() ? JSON.parse(out) : null;
};

try {
  // 1. 无 marker + 大体量 transcript → 休眠不 arm、不注入
  usr(toolResult(big(1500)));
  assert.equal(runHook(), null, '无 sync 标记时（未 arm）不注入');
  assert.equal(readSt().armed, false, '未 arm');
  assert.equal(readSt().kbDebt, 0, '休眠期债=0');

  // 2. 写 marker → arm 归零不注入
  writeFileSync(markerPath(), 'sync');
  assert.equal(runHook(), null, 'sync 标记首次出现 → arm，不注入');
  assert.equal(readSt().armed, true, 'sync 标记 arm');
  assert.equal(readSt().kbDebt, 0, 'arm 后债=0');

  // 3. marker 不动 + 体量增量 → L1 → L2（L2 文案含 chains --status 相关内容或降级陈述）
  usr(toolResult(big(1500)));
  const l1ctx = ctxOf(runHook());
  assert.match(l1ctx, /建议先再入 kb-routing/, 'marker 不动、漂移 → 注入 L1');
  assert.match(l1ctx, /^<x-kb cmd="hook" kind="staleness" v="1">\n/, 'L1 注入被 <x-kb> 包裹');
  assert.match(l1ctx, /\n<\/x-kb>$/, 'L1 闭合正确');

  usr(toolResult(big(1500)));
  const r4 = runHook('s', { KB_CLI_PATH: fakeCli });
  const ctx4 = ctxOf(r4);
  assert.match(ctx4, /x-kb chains --status/, '升级 L2 → 文案含 chains --status 相关信息');
  assert.match(ctx4, /\[fake-chains\]/, 'L2 digest 走 KB_CLI_PATH 重定向的 chains --status 输出');
  assert.match(ctx4, /^<x-kb cmd="hook" kind="staleness" v="1">\n/, 'L2 注入被 <x-kb> 包裹');
  assert.match(ctx4, /\n<\/x-kb>$/, 'L2 闭合正确');
  assert.equal(readSt().reminderLevel, 2, 'reminderLevel 升到 2');

  // 4. 用 utimesSync 把 marker mtime 改到新时间 → re-arm 归零
  utimesSync(markerPath(), new Date(1000), new Date(2000));
  assert.equal(runHook(), null, 'marker mtime 变化 → 再同步、不注入');
  assert.equal(readSt().kbDebt, 0, '再同步 → 债清零');
  assert.equal(readSt().reminderLevel, 0, 'reminderLevel 复位');
  assert.equal(readSt().armed, true, '再同步后仍 armed');

  // 5. 行为反转看护：transcript 里塞 assistant 的 **[kb-routing]** 文本与 Skill 工具调用，marker 不动 → 不归零、债照涨
  asst(text('**[kb-routing]** 这是文档/注入回显里的字面 marker'), toolUse('Skill', { skill: 'kb-plan', args: '' }));
  usr(toolResult(big(1500)));
  const r5 = runHook();
  assert.match(ctxOf(r5), /建议先再入 kb-routing/, 'transcript 内 marker / Skill 不再归零 → 照常漂移 → L1');
  assert.ok(readSt().kbDebt > 0, '未归零，债照涨');

  ok('sync marker 主链路：休眠 / arm / 漂移 L1→L2 / re-arm / 行为反转');
} catch (e) { bad('hook sync marker integration', e); }

try {
  // 6. 催办：临时 KB_FLOW_DIR 会话目录放一个实例 json，连跑 3 个 Stop（体量喂小 + EMIT 关）
  const session = 'nudge';
  mkdirSync(join(flowDir, session), { recursive: true });
  writeFileSync(instancePath(session, 'main'), JSON.stringify({ chain: [] }));
  // 第 1 跑：首次见实例，不计停滞
  assert.equal(runHook(session, { KB_DEBT_EMIT: '0' }), null, '催办第 1 跑：首见不注入');
  // 第 2 跑：staleTicks=1，未达阈值
  assert.equal(runHook(session, { KB_DEBT_EMIT: '0' }), null, '催办第 2 跑：未到阈值');
  // 第 3 跑：staleTicks=2，恰触发一次
  const r3 = runHook(session, { KB_DEBT_EMIT: '0' });
  assert.match(ctxOf(r3), /未推进/, '催办第 3 跑：注入含未推进语义');
  assert.match(ctxOf(r3), /main/, '催办文案含实例名');
  // 第 4 跑：staleTicks=3，不重复触发
  assert.equal(runHook(session, { KB_DEBT_EMIT: '0' }), null, '催办第 4 跑：已触发过，不再重复');
  // 更新实例 mtime → 归零，再跑无注入
  utimesSync(instancePath(session, 'main'), new Date(1000), new Date(3000));
  assert.equal(runHook(session, { KB_DEBT_EMIT: '0' }), null, '实例 mtime 更新后 → 归零，无注入');

  ok('催办：实例停滞到点才触发、不重复、mtime 更新后归零');
} catch (e) { bad('hook nudge', e); }

try {
  // 7. 健壮性：空 / 坏 stdin → 无输出、exit 0
  assert.equal(execFileSync(process.execPath, [hook], { input: '', encoding: 'utf-8' }).trim(), '', '空 stdin → 无输出');
  assert.equal(execFileSync(process.execPath, [hook], { input: 'not json', encoding: 'utf-8' }).trim(), '', '坏 JSON → 无输出');
  ok('健壮性（空/坏 stdin 静默 exit 0）');
} catch (e) { bad('robustness', e); }

try {
  const session = runEvent('SessionStart', { source: 'startup' });
  assert.equal(session.hookSpecificOutput.hookEventName, 'SessionStart');
  assert.match(session.hookSpecificOutput.additionalContext, /^<x-kb cmd="hook" kind="bootstrap" v="1">/);
  assert.match(session.hookSpecificOutput.additionalContext, /CLI 当前权威协议/);
  assert.match(session.hookSpecificOutput.additionalContext, /write-plan/);
  assert.doesNotMatch(session.hookSpecificOutput.additionalContext, /x-kb skills get core/, '完整 bootstrap 不要求模型重复取 core');
  const degraded = runEvent('SessionStart', {}, { FAKE_CORE_FAIL: '1' });
  assert.match(degraded.hookSpecificOutput.additionalContext, /^<x-kb cmd="hook" kind="menu" v="1">/);
  assert.match(degraded.hookSpecificOutput.additionalContext, /skills get core/, 'core 失败时明确 menu-only 降级');
  assert.equal(runEvent('SessionStart', {}, { FAKE_SCENARIOS_FAIL: '1' }), null, 'scenarios 失败时静默');
  assert.equal(runEvent('SessionStart', {}, { FAKE_CORE_FAIL: '1', FAKE_SCENARIOS_FAIL: '1' }), null, 'core/scenarios 双失败时静默');
  // 菜单=会话级一份（同 skills list）：UserPromptSubmit 不再重注（会话开始已注过）
  assert.equal(runEvent('UserPromptSubmit', { prompt: '继续' }), null, 'UserPromptSubmit 不再重注场景菜单');
  ok('SessionStart 注入 bootstrap + 降级矩阵；UserPromptSubmit 不重注');
} catch (e) { bad('bootstrap event injection', e); }

try {
  const denied = runEvent('PreToolUse', {
    tool_name: 'Bash', tool_input: { command: 'x-kb flow next --on main' },
  }, { FAKE_ATTENTION_MODE: 'gate' });
  assert.equal(denied.hookSpecificOutput.hookEventName, 'PreToolUse');
  assert.equal(denied.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(denied.hookSpecificOutput.permissionDecisionReason, /health-check/);
  assert.equal(runEvent('PreToolUse', {
    tool_name: 'Bash', tool_input: { command: 'x-kb flow status --on main' },
  }, { FAKE_ATTENTION_MODE: 'gate' }), null, '非 flow next 不阻断');
  assert.equal(runEvent('PreToolUse', {
    tool_name: 'Bash', tool_input: { command: 'x-kb flow next --on main' },
  }, { FAKE_ATTENTION_MODE: 'menu' }), null, '无 gate 时不阻断');
  ok('PreToolUse 仅阻断未通过 gate 的 flow next');
} catch (e) { bad('pre tool gate integration', e); }

try {
  assert.equal(runEvent('SessionStart', {}, { KB_CLI_PATH: join(workDir, 'missing-cli.mjs') }), null, 'CLI 缺失时静默降级');
  ok('新 hook 事件在 CLI 不可用时静默降级');
} catch (e) { bad('hook event degradation', e); }

try {
  const config = JSON.parse(readFileSync(hooksConfig, 'utf-8')).hooks;
  for (const eventName of ['Stop', 'SessionStart', 'PreToolUse']) {
    assert.ok(Array.isArray(config[eventName]) && config[eventName].length > 0, `${eventName} 应已注册`);
  }
  assert.equal(config.PreToolUse[0].matcher, 'Bash');
  // 菜单=会话开始一份（同 skills list）：UserPromptSubmit 不再注册（不每轮重注菜单）
  assert.equal(config.UserPromptSubmit, undefined, 'UserPromptSubmit 已从 hooks 注销（不再重注菜单）');
  ok('Claude hooks 注册 SessionStart/PreToolUse/Stop 三事件（UPS 已去）');
} catch (e) { bad('hooks registration', e); }

rmSync(workDir, { recursive: true, force: true });
console.log(`\ndebt-hook test: ${pass} ok, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
