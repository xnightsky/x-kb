#!/usr/bin/env node
/*
 * debt-pi.test.mjs — Pi adapter（extension/pi/index.mjs）的确定性测试
 * @module skills-def/kb/tests/debt-pi.test
 *
 * 非动态/非 LLM：用 mock pi（捕获 pi.on 处理器 + 内存 appendEntry/getEntries）+ 合成 pi 消息驱动，不花 token
 * 守护 Pi 侧解析（pi 的 toolCall/toolResult 形态）+ arm/L1→L2 + context 注入 + **toolResult marker 不误归零** + 持久化重建
 * 用法 node tests/debt-pi.test.mjs （或 pnpm -F @skill/kb run test:debt-pi）
 *
 * @behavior 退出码契约
 *   Given 跑完全部断言 When 任一断言抛错 Then exit 1，全部通过则 exit 0
 */

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// 低阈值 + 隔离日志（在 import 扩展前设好 env，扩展运行时读取）
const workDir = mkdtempSync(join(tmpdir(), 'kbdebt-pi-'));
process.env.KB_DEBT_THRESHOLDS = '500,1500';
process.env.KB_DEBT_LOG = join(workDir, 'pi-inject.log');
delete process.env.KB_DEBT_DEBUG;
process.env.KB_MENU_SCENARIOS = '[]'; // 默认关菜单注入（空场景→null）：staleness 测试不受菜单干扰；菜单测试内临时置真实场景

const { default: kbRoutingHook } = await import('../extension/pi/index.mjs');

let pass = 0;
let fail = 0;
const ok = (n) => { pass++; console.log(`OK   ${n}`); };
const bad = (n, e) => { fail++; console.log(`FAIL ${n}: ${e.message}`); };

// —— mock pi / ctx ——
/** 新建一套 mock pi（捕获处理器 + 内存持久化）与共享 entries。 */
const makePi = (entries) => {
  const handlers = {};
  const pi = {
    on: (ev, h) => { handlers[ev] = h; },
    appendEntry: (customType, data) => { entries.push({ customType, data: JSON.parse(JSON.stringify(data)) }); },
  };
  const ctx = { sessionManager: { getEntries: () => entries } };
  return { pi, ctx, handlers };
};
/** 取最后一条持久化 state（=扩展当前状态快照）。 */
const lastState = (entries) => { const e = [...entries].reverse().find((x) => x.customType === 'kb-debt'); return e ? e.data : null; };

// —— 合成 pi 消息 ——
const userMsg = (t) => ({ role: 'user', content: [{ type: 'text', text: t }] });
const asstText = (t) => ({ role: 'assistant', content: [{ type: 'text', text: t }] });
const asstToolCall = (name, args) => ({ role: 'assistant', content: [{ type: 'toolCall', name, arguments: args }] });
const toolResult = (t) => ({ role: 'toolResult', toolName: 'read', content: [{ type: 'text', text: t }], isError: false });
const agentEnd = (messages) => ({ type: 'agent_end', messages });
const big = (n) => 'x'.repeat(n);

// 1. arm（读 kb-* skill 的 toolCall）→ armed、debt 0；★toolResult 里的 **[kb-routing]** 不该被当同步源（只看 toolCall）
try {
  const entries = [];
  const { pi, ctx, handlers } = makePi(entries);
  kbRoutingHook(pi);
  handlers.session_start({ type: 'session_start', reason: 'startup' }, ctx);
  handlers.agent_end(agentEnd([
    userMsg('读 kb-routing'),
    asstToolCall('read', { file_path: 'skills-def/kb-routing/SKILLS.md' }),
    toolResult('文档里写着协议示例 **[kb-routing]** 触发链路'), // marker 在 toolResult（文件内容）—— 不该影响判定
    asstText('done'),
  ]), ctx);
  const s = lastState(entries);
  assert.equal(s.armed, true, 'arm（读 kb-* skill 的 toolCall）→ armed');
  assert.equal(s.kbDebt, 0, 'arm 后债=0');
  ok('arm（kb-* skill toolCall）+ toolResult marker 不干扰');
} catch (e) { bad('arm', e); }

// 2. arm 后漂移（大 toolResult、无 KB）→ L1，并把 pending 持久化
try {
  const entries = [];
  const { pi, ctx, handlers } = makePi(entries);
  kbRoutingHook(pi);
  handlers.session_start({ type: 'session_start', reason: 'startup' }, ctx);
  handlers.agent_end(agentEnd([userMsg('读 kb'), asstToolCall('read', { file_path: 'skills-def/kb-recall/SKILLS.md' }), toolResult('x'), asstText('done')]), ctx);
  handlers.agent_end(agentEnd([userMsg('读大文件'), asstToolCall('read', { file_path: 'pnpm-lock.yaml' }), toolResult(big(3000)), asstText('done')]), ctx);
  const s = lastState(entries);
  assert.equal(s.reminderLevel, 1, '漂移越阈 → L1');
  assert.ok(s.pending && s.pending.level === 1, 'pending(L1) 已持久化');
  ok('arm 后漂移 → L1 + pending 持久化');
} catch (e) { bad('drift L1', e); }

// 3. context 注入：有 pending → 往 messages 塞 <system-reminder>，注一次即清
try {
  const entries = [];
  const { pi, ctx, handlers } = makePi(entries);
  kbRoutingHook(pi);
  handlers.session_start({ type: 'session_start', reason: 'startup' }, ctx);
  handlers.agent_end(agentEnd([userMsg('读 kb'), asstToolCall('read', { file_path: 'skills-def/kb-plan/SKILLS.md' }), toolResult('x'), asstText('done')]), ctx);
  handlers.agent_end(agentEnd([userMsg('读大文件'), asstToolCall('read', { file_path: 'pnpm-lock.yaml' }), toolResult(big(3000)), asstText('done')]), ctx);
  const ev = { type: 'context', messages: [userMsg('hi')] };
  handlers.context(ev, ctx);
  assert.equal(ev.messages.length, 2, 'context 注入后 messages +1');
  assert.match(ev.messages[1].content[0].text, /system-reminder.*建议先再入 kb-routing/s, '注入的是 <system-reminder> 再入提醒');
  assert.match(ev.messages[1].content[0].text, /<x-kb cmd="pi" kind="staleness" v="1">/, '注入被 <x-kb> 包裹');
  assert.match(ev.messages[1].content[0].text, /<\/x-kb><\/system-reminder>$/, '闭合正确');
  handlers.context(ev, ctx); // 第二次不应再注
  assert.equal(ev.messages.length, 2, '注一次即清，不重复注入');
  ok('context 注入 <system-reminder>（注一次即清）');
} catch (e) { bad('context inject', e); }

// 4. ★false-zero：漂移回合的 toolResult 文件内容含 **[kb-*]**，但 assistant 无 KB → 不该归零（债照涨）
try {
  const entries = [];
  const { pi, ctx, handlers } = makePi(entries);
  kbRoutingHook(pi);
  handlers.session_start({ type: 'session_start', reason: 'startup' }, ctx);
  handlers.agent_end(agentEnd([userMsg('读 kb'), asstToolCall('read', { file_path: 'skills-def/kb-recall/SKILLS.md' }), toolResult('x'), asstText('done')]), ctx);
  const before = lastState(entries).kbDebt;
  handlers.agent_end(agentEnd([
    userMsg('读文档'),
    asstToolCall('read', { file_path: 'README.md' }),
    toolResult(`${big(1000)} 文件里写着 **[kb-routing]** 协议示例`), // marker 在 toolResult，不该归零
    asstText('done'),
  ]), ctx);
  const s = lastState(entries);
  assert.ok(s.kbDebt > before, 'toolResult 里的 marker 不归零 → 债照涨');
  assert.equal(s.armed, true, '仍 armed（未被误归零）');
  ok('false-zero 修复：toolResult marker 不误归零');
} catch (e) { bad('false-zero', e); }

// 5. 持久化重建：新扩展实例 + session_start 带 entries → 还原 armed/debt
try {
  const entries = [];
  const a = makePi(entries);
  kbRoutingHook(a.pi);
  a.handlers.session_start({ type: 'session_start', reason: 'startup' }, a.ctx);
  a.handlers.agent_end(agentEnd([userMsg('读 kb'), asstToolCall('read', { file_path: 'skills-def/kb-routing/SKILLS.md' }), toolResult('x'), asstText('done')]), a.ctx);
  // 新进程模拟：新实例 + 同 entries，session_start(resume) 重建
  const b = makePi(entries);
  kbRoutingHook(b.pi);
  b.handlers.session_start({ type: 'session_start', reason: 'resume' }, b.ctx);
  b.handlers.agent_end(agentEnd([userMsg('读大文件'), asstToolCall('read', { file_path: 'pnpm-lock.yaml' }), toolResult(big(3000)), asstText('done')]), b.ctx);
  const s = lastState(entries);
  assert.equal(s.armed, true, 'resume 重建后仍 armed（持久化跨实例）');
  assert.equal(s.reminderLevel, 1, '重建后漂移直接 L1（未因丢 arm 而重新休眠）');
  ok('appendEntry 持久化跨实例重建');
} catch (e) { bad('persistence', e); }

// 6. 首轮菜单注入：首个 context 注一份自包含菜单（<x-kb cmd=pi kind=menu>），再次 context 不重注
try {
  const entries = [];
  const { pi, ctx, handlers } = makePi(entries);
  kbRoutingHook(pi);
  handlers.session_start({ type: 'session_start', reason: 'startup' }, ctx);
  process.env.KB_MENU_SCENARIOS = JSON.stringify([{ id: 'frontend-unit-test', label: '前端写单元测试' }]);
  const ev = { type: 'context', messages: [userMsg('hi')] };
  const ret = handlers.context(ev, ctx);
  process.env.KB_MENU_SCENARIOS = '[]'; // 复位，别影响后续
  assert.equal(ev.messages.length, 2, '首个 context 注入菜单（messages +1）');
  const injected = ev.messages[1].content[0].text;
  assert.match(injected, /<x-kb cmd="pi" kind="menu" v="1">/, '菜单被 <x-kb cmd=pi kind=menu> 包裹');
  assert.match(injected, /frontend-unit-test: 前端写单元测试/, '含场景清单（读 label）');
  assert.match(injected, /skills get core/, '自包含消费说明书');
  assert.match(injected, /第一条 x-kb 命令.*skills get core.*不得先运行.*which.*--version.*scenarios/s, 'core 是唯一允许的首条 x-kb 命令');
  assert.match(injected, /skills get core.*scenario <id>/s, '消费顺序：先 core、再 scenario');
  assert.match(injected, /scenario <id> --json.*next_action/s, 'scenario 直接返回唯一下一动作');
  assert.match(injected, /命中.*不等于.*消费/, '菜单命中不是消费完成信号');
  assert.match(injected, /强制启动规则.*skills get core.*任务相关仓库读取/s, 'core 位于启动规则之后、任务读取之前');
  assert.ok(ret && Array.isArray(ret.messages), 'context 返回 {messages}（push+return 双保险）');
  handlers.context(ev, ctx); // 再次 context 不应再注菜单
  assert.equal(ev.messages.length, 2, '菜单每会话一次，不重注');
  ok('首轮菜单注入（自包含 + 每会话一次）');
} catch (e) { bad('menu inject', e); }

rmSync(workDir, { recursive: true, force: true });
console.log(`\ndebt-pi test: ${pass} ok, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
