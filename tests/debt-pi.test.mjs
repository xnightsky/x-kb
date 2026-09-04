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
import { mkdtempSync, rmSync, readFileSync, existsSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildContextOutput } from '../extension/claude/kb-hook-events.mjs';

// 低阈值 + 隔离日志（在 import 扩展前设好 env，扩展运行时读取）
const workDir = mkdtempSync(join(tmpdir(), 'kbdebt-pi-'));
process.env.KB_DEBT_THRESHOLDS = '500,1500';
process.env.KB_DEBT_LOG = join(workDir, 'pi-inject.log');
delete process.env.KB_DEBT_DEBUG;
process.env.KB_MENU_SCENARIOS = '[]'; // 默认关菜单注入（空场景→null）：staleness 测试不受菜单干扰；菜单测试内临时置真实场景
process.env.KB_CORE_JSON = 'null';      // 默认关 core 注入；bootstrap 测试内临时置真实 core
process.env.KB_INJECTION_POLICY_JSON = 'null'; // 默认无投影 → pi 退回现状硬编码（既有 6 例行为不变、零 spawn）

const { default: kbRoutingHook } = await import('../extension/pi/index.mjs');

let pass = 0;
let fail = 0;
const ok = (n) => { pass++; console.log(`OK   ${n}`); };
const bad = (n, e) => { fail++; console.log(`FAIL ${n}: ${e.message}`); };

// —— mock pi / ctx ——
/** 新建一套 mock pi（捕获处理器 + 内存持久化）与共享 entries。 */
const makePi = (entries) => {
  const handlers = {};
  const sentMessages = [];
  const pi = {
    on: (ev, h) => { handlers[ev] = h; },
    appendEntry: (customType, data) => { entries.push({ customType, data: JSON.parse(JSON.stringify(data)) }); },
    sendMessage: (message, options) => { sentMessages.push({ message, options }); },
  };
  const ctx = { sessionManager: { getEntries: () => entries } };
  return { pi, ctx, handlers, sentMessages };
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

// 6. 首轮 bootstrap：首个 context 注 core + menu；并覆盖 menu-only / 静默降级矩阵
try {
  const entries = [];
  const { pi, ctx, handlers } = makePi(entries);
  kbRoutingHook(pi);
  handlers.session_start({ type: 'session_start', reason: 'startup' }, ctx);
  const core = { id: 'core', description: 'CLI usage', body: '# 怎么用 x-kb\n\nCLI 当前权威协议。' };
  const menu = [{ id: 'frontend-unit-test', label: '前端写单元测试' }];
  process.env.KB_CORE_JSON = JSON.stringify(core);
  process.env.KB_MENU_SCENARIOS = JSON.stringify(menu);
  const ev = { type: 'context', messages: [userMsg('hi')] };
  const ret = handlers.context(ev, ctx);
  process.env.KB_CORE_JSON = 'null';
  process.env.KB_MENU_SCENARIOS = '[]'; // 复位，别影响后续
  assert.equal(ev.messages.length, 2, '首个 context 注入 bootstrap（messages +1）');
  const injected = ev.messages[1].content[0].text;
  assert.match(injected, /<x-kb cmd="pi" kind="bootstrap" v="1">/, '完整载荷被 <x-kb cmd=pi kind=bootstrap> 包裹');
  assert.match(injected, /CLI 当前权威协议/, '含 CLI 动态 core 正文');
  assert.match(injected, /frontend-unit-test: 前端写单元测试/, '含场景清单（读 label）');
  assert.doesNotMatch(injected, /x-kb skills get core/, '完整 bootstrap 不要求模型重复取 core');
  assert.match(injected, /scenario <id> --json.*next_action/s, 'scenario 直接返回唯一下一动作');
  const bodyOf = (text) => text.match(/<x-kb[^>]*>\n([\s\S]*?)\n<\/x-kb>/)?.[1];
  const claude = buildContextOutput('SessionStart', { core, menu }).hookSpecificOutput.additionalContext;
  assert.equal(bodyOf(injected), bodyOf(claude), 'Pi/Claude bootstrap 正文逐字一致，仅外层 cmd 不同');
  assert.ok(ret && Array.isArray(ret.messages), 'context 返回 {messages}（push+return 双保险）');
  handlers.context(ev, ctx); // 再次 context 不应再注 bootstrap
  assert.equal(ev.messages.length, 2, 'bootstrap 每会话一次，不重注');

  const menuOnly = makePi([]);
  kbRoutingHook(menuOnly.pi);
  menuOnly.handlers.session_start({ type: 'session_start', reason: 'startup' }, menuOnly.ctx);
  process.env.KB_CORE_JSON = 'null';
  process.env.KB_MENU_SCENARIOS = JSON.stringify([{ id: 'fix-bug', label: '修 Bug' }]);
  const menuOnlyEvent = { type: 'context', messages: [userMsg('hi')] };
  menuOnly.handlers.context(menuOnlyEvent, menuOnly.ctx);
  assert.match(menuOnlyEvent.messages[1].content[0].text, /<x-kb cmd="pi" kind="menu" v="1">/, 'core 失败时 menu-only 降级');
  assert.match(menuOnlyEvent.messages[1].content[0].text, /skills get core/);

  const coreOnly = makePi([]);
  kbRoutingHook(coreOnly.pi);
  coreOnly.handlers.session_start({ type: 'session_start', reason: 'startup' }, coreOnly.ctx);
  process.env.KB_CORE_JSON = JSON.stringify({ id: 'core', body: 'core only' });
  process.env.KB_MENU_SCENARIOS = '[]';
  const coreOnlyEvent = { type: 'context', messages: [userMsg('hi')] };
  assert.equal(coreOnly.handlers.context(coreOnlyEvent, coreOnly.ctx), undefined);
  assert.equal(coreOnlyEvent.messages.length, 1, 'scenarios 失败时静默');

  const allFailed = makePi([]);
  kbRoutingHook(allFailed.pi);
  allFailed.handlers.session_start({ type: 'session_start', reason: 'startup' }, allFailed.ctx);
  process.env.KB_CORE_JSON = 'null';
  const allFailedEvent = { type: 'context', messages: [userMsg('hi')] };
  assert.equal(allFailed.handlers.context(allFailedEvent, allFailed.ctx), undefined);
  assert.equal(allFailedEvent.messages.length, 1, 'core/scenarios 双失败时静默');
  ok('首轮 bootstrap（每会话一次）+ adapter 正文一致 + Pi 降级矩阵');
} catch (e) { bad('bootstrap inject', e); }

// 7. 投影 mode=shadow：reducer 照算记账（level 照升），但不设 pending（不推模型）
try {
  const entries = [];
  const { pi, ctx, handlers } = makePi(entries);
  process.env.KB_INJECTION_POLICY_JSON = JSON.stringify({ configPresent: true, kinds: { staleness: { mode: 'shadow', thresholds: { volumeUnit: 'bytes', arm: 500, hard: 1500, cooldown: 1 } } } });
  kbRoutingHook(pi);
  handlers.session_start({ type: 'session_start', reason: 'startup' }, ctx);
  handlers.agent_end(agentEnd([userMsg('读 kb'), asstToolCall('read', { file_path: 'skills-def/kb-recall/SKILLS.md' }), toolResult('x'), asstText('done')]), ctx);
  handlers.agent_end(agentEnd([userMsg('读大文件'), asstToolCall('read', { file_path: 'pnpm-lock.yaml' }), toolResult(big(3000)), asstText('done')]), ctx);
  process.env.KB_INJECTION_POLICY_JSON = 'null';
  const s = lastState(entries);
  assert.equal(s.reminderLevel, 1, 'shadow：reducer 照算（level 照升）');
  assert.equal(s.pending == null, true, 'shadow：不设 pending（不推）');
  ok('投影 mode=shadow：照算记账、不推');
} catch (e) { process.env.KB_INJECTION_POLICY_JSON = 'null'; bad('shadow mode', e); }

// 8. 投影 mode=off：agent_end 早退，不评估、无任何持久化
try {
  const entries = [];
  const { pi, ctx, handlers } = makePi(entries);
  process.env.KB_INJECTION_POLICY_JSON = JSON.stringify({ configPresent: true, kinds: { staleness: { mode: 'off', thresholds: { volumeUnit: 'bytes', arm: 500, hard: 1500, cooldown: 1 } } } });
  kbRoutingHook(pi);
  handlers.session_start({ type: 'session_start', reason: 'startup' }, ctx);
  handlers.agent_end(agentEnd([userMsg('读 kb'), asstToolCall('read', { file_path: 'skills-def/kb-recall/SKILLS.md' }), toolResult('x'), asstText('done')]), ctx);
  handlers.agent_end(agentEnd([userMsg('读大文件'), asstToolCall('read', { file_path: 'pnpm-lock.yaml' }), toolResult(big(3000)), asstText('done')]), ctx);
  process.env.KB_INJECTION_POLICY_JSON = 'null';
  assert.equal(lastState(entries), null, 'off：agent_end 早退，无持久化（entries 空）');
  ok('投影 mode=off：整段跳过');
} catch (e) { process.env.KB_INJECTION_POLICY_JSON = 'null'; bad('off mode', e); }

// 9. 投影 volumeUnit=turns：每回合体量恒 1，两漂移回合越 arm=2 → L1（与字节无关）
//    ★须临时撤 KB_DEBT_THRESHOLDS：按 D-M-env，env 阈值压过投影 → 不撤则投影 arm:2 被 env 500 盖掉，本例测不到投影驱动。
try {
  const entries = [];
  const { pi, ctx, handlers } = makePi(entries);
  delete process.env.KB_DEBT_THRESHOLDS;
  process.env.KB_INJECTION_POLICY_JSON = JSON.stringify({ configPresent: true, kinds: { staleness: { mode: 'emit', thresholds: { volumeUnit: 'turns', arm: 2, hard: 5, cooldown: 1 } } } });
  kbRoutingHook(pi);
  handlers.session_start({ type: 'session_start', reason: 'startup' }, ctx);
  handlers.agent_end(agentEnd([userMsg('读 kb'), asstToolCall('read', { file_path: 'skills-def/kb-recall/SKILLS.md' }), toolResult('x'), asstText('done')]), ctx); // arm
  handlers.agent_end(agentEnd([userMsg('a'), asstText('小回合无 KB')]), ctx);   // +1
  handlers.agent_end(agentEnd([userMsg('b'), asstText('又一小回合')]), ctx);     // +1 → debt=2≥arm
  process.env.KB_INJECTION_POLICY_JSON = 'null';
  process.env.KB_DEBT_THRESHOLDS = '500,1500';
  const s = lastState(entries);
  assert.equal(s.reminderLevel, 1, 'turns：两漂移回合各 +1 越 arm=2 → L1（与字节无关）');
  ok('投影 volumeUnit=turns：按回合计量驱动 + 投影阈值生效');
} catch (e) { process.env.KB_INJECTION_POLICY_JSON = 'null'; process.env.KB_DEBT_THRESHOLDS = '500,1500'; bad('turns volumeUnit', e); }

// 10. 配置驱动断链告警：矩阵说 pi.staleness 是 ⚙、投影却载不到 → 必须留痕。
//     ★不得走 dbg()：dbg 由 KB_DEBT_DEBUG 门控，生产默认关 → 那样仍是静默失效（本例 KB_DEBT_DEBUG 已 delete）。
try {
  const logPath = process.env.KB_DEBT_LOG;
  rmSync(logPath, { force: true });
  const entries = [];
  const { pi, ctx, handlers } = makePi(entries);
  process.env.KB_INJECTION_POLICY_JSON = 'null';       // 载不到投影（spawn 失败/无拓扑的等价物）
  kbRoutingHook(pi);
  handlers.session_start({ type: 'session_start', reason: 'startup' }, ctx);
  handlers.agent_end(agentEnd([userMsg('hi'), asstText('done')]), ctx);
  assert.equal(existsSync(logPath), true, '断链时必须写日志（非 dbg 门控）');
  const log = readFileSync(logPath, 'utf-8');
  assert.match(log, /config-drive-broken/, '日志含机器可 grep 的断链标记');
  assert.match(log, /pi\.staleness/, '标明是哪个格断链');
  ok('配置驱动断链 → 无条件留痕（不被 KB_DEBT_DEBUG 门控）');
} catch (e) { bad('config-drive-broken 告警', e); }

// 10b. 无拓扑 cwd 断链：CLI 跑通但报「拓扑文件不存在」(exit≠0) → 准确文案，不得再叫人「改 .kb-topology.yaml」。
//      走原始信号 stub seam KB_INJECTION_PROBE_JSON（喂 exit-1 body，parsed-stub 表达不了 exit 码）。
try {
  const logPath = process.env.KB_DEBT_LOG;
  rmSync(logPath, { force: true });
  const entries = [];
  const { pi, ctx, handlers } = makePi(entries);
  process.env.KB_INJECTION_PROBE_JSON = JSON.stringify({ status: 1, parsed: { ok: false, errors: ['拓扑文件不存在: /somewhere/.kb-topology.example.yaml'] } });
  kbRoutingHook(pi);
  handlers.session_start({ type: 'session_start', reason: 'startup' }, ctx);
  handlers.agent_end(agentEnd([userMsg('hi'), asstText('done')]), ctx);
  delete process.env.KB_INJECTION_PROBE_JSON;
  assert.equal(existsSync(logPath), true, '无拓扑断链时必须写日志');
  const log = readFileSync(logPath, 'utf-8');
  assert.match(log, /config-drive-broken/, '日志含机器可 grep 的断链标记');
  assert.match(log, /未接入 x-kb 拓扑/, '无拓扑成因用准确文案「未接入 x-kb 拓扑」');
  assert.doesNotMatch(log, /改 .*\.kb-topology\.yaml/, '无拓扑不得再叫人「改 .kb-topology.yaml」（该文件不存在）');
  ok('无拓扑 cwd 断链 → 准确文案（第三成因桶）');
} catch (e) { delete process.env.KB_INJECTION_PROBE_JSON; bad('no-topology 断链文案', e); }

// 11. 投影正常时不得误报（避免告警疲劳把真信号淹掉）
try {
  const logPath = process.env.KB_DEBT_LOG;
  rmSync(logPath, { force: true });
  const entries = [];
  const { pi, ctx, handlers } = makePi(entries);
  // fixture 须含**全部已接线 kind**：真实投影总是全给；只给一个 kind 会让守卫如实报另两格断链（那是对的）。
  process.env.KB_INJECTION_POLICY_JSON = JSON.stringify({ configPresent: true, kinds: {
    bootstrap: { mode: 'emit' },
    menu: { mode: 'emit' },
    staleness: { mode: 'emit', thresholds: { volumeUnit: 'bytes', arm: 500, hard: 1500, cooldown: 1 } },
    nudge: { mode: 'emit' },
    flowGate: { mode: 'emit' },
    readanchor: { mode: 'shadow', maxEntries: 20 },
    readGate: { mode: 'shadow' },
  } });
  kbRoutingHook(pi);
  handlers.session_start({ type: 'session_start', reason: 'startup' }, ctx);
  handlers.agent_end(agentEnd([userMsg('hi'), asstText('done')]), ctx);
  process.env.KB_INJECTION_POLICY_JSON = 'null';
  const log = existsSync(logPath) ? readFileSync(logPath, 'utf-8') : '';
  assert.doesNotMatch(log, /config-drive-broken/, '投影正常 → 零告警');
  ok('投影正常 → 不误报断链');
} catch (e) { process.env.KB_INJECTION_POLICY_JSON = 'null'; bad('断链不误报', e); }

// 11b. configPresent=false 断链：投影在手但拓扑无 injection 配置块 → 必须留痕（成因②）
try {
  const logPath = process.env.KB_DEBT_LOG;
  rmSync(logPath, { force: true });
  const entries = [];
  const { pi, ctx, handlers } = makePi(entries);
  process.env.KB_INJECTION_POLICY_JSON = JSON.stringify({ configPresent: false, kinds: {
    bootstrap: { mode: 'emit' },
    menu: { mode: 'emit' },
    staleness: { mode: 'emit', thresholds: { volumeUnit: 'bytes', arm: 500, hard: 1500, cooldown: 1 } },
    nudge: { mode: 'emit' },
    flowGate: { mode: 'emit' },
    readanchor: { mode: 'shadow', maxEntries: 20 },
    readGate: { mode: 'shadow' },
  } });
  kbRoutingHook(pi);
  handlers.session_start({ type: 'session_start', reason: 'startup' }, ctx);
  handlers.agent_end(agentEnd([userMsg('hi'), asstText('done')]), ctx);
  process.env.KB_INJECTION_POLICY_JSON = 'null';
  assert.equal(existsSync(logPath), true, 'configPresent=false 断链时必须写日志');
  const log = readFileSync(logPath, 'utf-8');
  assert.match(log, /config-drive-broken/, '日志含机器可 grep 的断链标记');
  assert.match(log, /无配置可驱动/, '日志区分成因②：无 injection 配置块');
  assert.match(log, /pi\.staleness/, '标明是哪个格断链');
  ok('configPresent=false 断链 → 无条件留痕（成因②）');
} catch (e) { process.env.KB_INJECTION_POLICY_JSON = 'null'; bad('configPresent=false 断链', e); }

// —— bootstrap / menu 配置驱动（契约：bootstrap 会话级一次；menu 是 core 失败的降级支路，非独立注入）——
/** 起一个装好扩展、已 session_start 的 pi，返回首个 context 事件的注入结果。 */
const firstContextText = (handlers, ctx) => {
  const ev = { type: 'context', messages: [userMsg('hi')] };
  handlers.context(ev, ctx);
  return ev.messages.length > 1 ? ev.messages[1].content[0].text : null;
};

// 12. 投影 bootstrap.mode=off → 首个 context 不注 bootstrap（core/scenarios 都健在也不注）
try {
  const { pi, ctx, handlers } = makePi([]);
  process.env.KB_INJECTION_POLICY_JSON = JSON.stringify({ configPresent: true, kinds: { bootstrap: { mode: 'off' }, menu: { mode: 'emit' } } });
  process.env.KB_CORE_JSON = JSON.stringify({ id: 'core', body: 'core 正文' });
  process.env.KB_MENU_SCENARIOS = JSON.stringify([{ id: 'fix-bug', label: '修 Bug' }]);
  kbRoutingHook(pi);
  handlers.session_start({ type: 'session_start', reason: 'startup' }, ctx);
  const text = firstContextText(handlers, ctx);
  process.env.KB_INJECTION_POLICY_JSON = 'null'; process.env.KB_CORE_JSON = 'null'; process.env.KB_MENU_SCENARIOS = '[]';
  assert.equal(text, null, 'bootstrap off → 首个 context 零注入');
  ok('投影 bootstrap.mode=off：首个 context 不注');
} catch (e) {
  process.env.KB_INJECTION_POLICY_JSON = 'null'; process.env.KB_CORE_JSON = 'null'; process.env.KB_MENU_SCENARIOS = '[]';
  bad('bootstrap off', e);
}

// 13. 投影 menu.mode=off + core 失败 → 静默（不退 menu-only）；★menu 是降级支路，关它只该掐降级、不该掐 bootstrap
try {
  const { pi, ctx, handlers } = makePi([]);
  process.env.KB_INJECTION_POLICY_JSON = JSON.stringify({ configPresent: true, kinds: { bootstrap: { mode: 'emit' }, menu: { mode: 'off' } } });
  process.env.KB_CORE_JSON = 'null';                                    // core 失败 → 本会走 menu-only 降级
  process.env.KB_MENU_SCENARIOS = JSON.stringify([{ id: 'fix-bug', label: '修 Bug' }]);
  kbRoutingHook(pi);
  handlers.session_start({ type: 'session_start', reason: 'startup' }, ctx);
  const text = firstContextText(handlers, ctx);
  process.env.KB_INJECTION_POLICY_JSON = 'null'; process.env.KB_MENU_SCENARIOS = '[]';
  assert.equal(text, null, 'menu off + core 失败 → 静默，不发菜单');
  ok('投影 menu.mode=off：core 失败时静默（非照发菜单）');
} catch (e) {
  process.env.KB_INJECTION_POLICY_JSON = 'null'; process.env.KB_CORE_JSON = 'null'; process.env.KB_MENU_SCENARIOS = '[]';
  bad('menu off', e);
}

// 14. menu.mode=off 但 core 健在 → bootstrap 照发（关降级支路不得误伤主路）
try {
  const { pi, ctx, handlers } = makePi([]);
  process.env.KB_INJECTION_POLICY_JSON = JSON.stringify({ configPresent: true, kinds: { bootstrap: { mode: 'emit' }, menu: { mode: 'off' } } });
  process.env.KB_CORE_JSON = JSON.stringify({ id: 'core', body: 'core 正文' });
  process.env.KB_MENU_SCENARIOS = JSON.stringify([{ id: 'fix-bug', label: '修 Bug' }]);
  kbRoutingHook(pi);
  handlers.session_start({ type: 'session_start', reason: 'startup' }, ctx);
  const text = firstContextText(handlers, ctx);
  process.env.KB_INJECTION_POLICY_JSON = 'null'; process.env.KB_CORE_JSON = 'null'; process.env.KB_MENU_SCENARIOS = '[]';
  assert.match(String(text), /kind="bootstrap"/, 'menu off 不影响 bootstrap 主路');
  ok('menu.mode=off 不误伤 bootstrap 主路');
} catch (e) {
  process.env.KB_INJECTION_POLICY_JSON = 'null'; process.env.KB_CORE_JSON = 'null'; process.env.KB_MENU_SCENARIOS = '[]';
  bad('menu off 不误伤 bootstrap', e);
}

// 15. 投影不可用（null）→ bootstrap/menu 全退回现状（恒注），既有部署零突变
try {
  const { pi, ctx, handlers } = makePi([]);
  process.env.KB_INJECTION_POLICY_JSON = 'null';
  process.env.KB_CORE_JSON = JSON.stringify({ id: 'core', body: 'core 正文' });
  process.env.KB_MENU_SCENARIOS = JSON.stringify([{ id: 'fix-bug', label: '修 Bug' }]);
  kbRoutingHook(pi);
  handlers.session_start({ type: 'session_start', reason: 'startup' }, ctx);
  const text = firstContextText(handlers, ctx);
  process.env.KB_CORE_JSON = 'null'; process.env.KB_MENU_SCENARIOS = '[]';
  assert.match(String(text), /kind="bootstrap"/, '无投影 → 退回现状恒注 bootstrap');
  ok('投影不可用 → bootstrap/menu 退回现状');
} catch (e) {
  process.env.KB_CORE_JSON = 'null'; process.env.KB_MENU_SCENARIOS = '[]';
  bad('bootstrap/menu 无投影退回', e);
}

// ── flow gate（tool_call 硬闸）──

// 16. 命中未过闸的 x-kb flow next → 返回 block:true 且 reason 含节点名
try {
  process.env.KB_ATTENTION_JSON = JSON.stringify({ mode: 'gate', passed: false, node: 'my-node', instance: 'main' });
  const entries = [];
  const { pi, ctx, handlers } = makePi(entries);
  kbRoutingHook(pi);
  handlers.session_start({ type: 'session_start', reason: 'startup' }, ctx);
  const r = handlers.tool_call({ type: 'tool_call', toolCallId: 'tc1', toolName: 'bash', input: { command: 'x-kb flow next' } });
  delete process.env.KB_ATTENTION_JSON;
  assert.ok(r && r.block === true, 'block:true');
  assert.match(String(r.reason), /my-node/, 'reason 含节点名');
  ok('flowGate: x-kb flow next blocked');
} catch (e) { delete process.env.KB_ATTENTION_JSON; bad('flowGate block', e); }

// 17. 已过闸（attention.passed === true）→ 不阻断
try {
  process.env.KB_ATTENTION_JSON = JSON.stringify({ mode: 'gate', passed: true, node: 'my-node', instance: 'main' });
  const entries = [];
  const { pi, ctx, handlers } = makePi(entries);
  kbRoutingHook(pi);
  handlers.session_start({ type: 'session_start', reason: 'startup' }, ctx);
  const r = handlers.tool_call({ type: 'tool_call', toolCallId: 'tc2', toolName: 'bash', input: { command: 'x-kb flow next' } });
  delete process.env.KB_ATTENTION_JSON;
  assert.equal(r, undefined, 'passed=true → 不阻断（undefined）');
  ok('flowGate: passed gate → no block');
} catch (e) { delete process.env.KB_ATTENTION_JSON; bad('flowGate passed', e); }

// 18. 非 flow next 的普通 Bash 命令 → 不阻断
try {
  const entries = [];
  const { pi, ctx, handlers } = makePi(entries);
  kbRoutingHook(pi);
  handlers.session_start({ type: 'session_start', reason: 'startup' }, ctx);
  const r = handlers.tool_call({ type: 'tool_call', toolCallId: 'tc3', toolName: 'bash', input: { command: 'ls -la' } });
  assert.equal(r, undefined, '非 flow next → 不阻断');
  ok('flowGate: normal bash → no block');
} catch (e) { bad('flowGate normal bash', e); }

// 19. attention 取不到（stub 给 null）→ 不阻断、不抛
try {
  process.env.KB_ATTENTION_JSON = 'null';
  const entries = [];
  const { pi, ctx, handlers } = makePi(entries);
  kbRoutingHook(pi);
  handlers.session_start({ type: 'session_start', reason: 'startup' }, ctx);
  const r = handlers.tool_call({ type: 'tool_call', toolCallId: 'tc4', toolName: 'bash', input: { command: 'x-kb flow next' } });
  delete process.env.KB_ATTENTION_JSON;
  assert.equal(r, undefined, 'attention null → 不阻断');
  ok('flowGate: attention null → no block, no throw');
} catch (e) { delete process.env.KB_ATTENTION_JSON; bad('flowGate attention null', e); }

// —— nudge（agent_settled 催办）────────────────────────────────────────

/** 在临时目录的会话子目录下创建 flow 实例文件（readFlowInstances 读 <KB_FLOW_DIR>/<sessionKey>/*.json）。 */
const makeFlowInstance = (dir, sessionKey, name) => {
  const sessionDir = join(dir, sessionKey);
  mkdirSync(sessionDir, { recursive: true });
  const p = join(sessionDir, `${name}.json`);
  writeFileSync(p, JSON.stringify({ status: 'idle' }));
  return p;
};

// 20. 实例 mtime 连续 stallTicks 次未变 → sendMessage({customType:'kb-nudge'}, {deliverAs:'followUp'})，content 含实例名
try {
  const flowDir = mkdtempSync(join(tmpdir(), 'kbflow-nudge20-'));
  process.env.KB_FLOW_DIR = flowDir;
  process.env.KB_FLOW_SESSION = 'test-session-20';
  process.env.KB_DEBT_STALL_TICKS = '2';
  makeFlowInstance(flowDir, 'test-session-20', 'my-flow');

  const entries = [];
  const { pi, ctx, handlers, sentMessages } = makePi(entries);
  kbRoutingHook(pi);
  handlers.session_start({ type: 'session_start', reason: 'startup' }, ctx);

  handlers.agent_settled({ type: 'agent_settled' });  // staleTicks=0
  assert.equal(sentMessages.length, 0, 'settled 1: not stalled');
  handlers.agent_settled({ type: 'agent_settled' });  // staleTicks=1
  assert.equal(sentMessages.length, 0, 'settled 2: not stalled');
  handlers.agent_settled({ type: 'agent_settled' });  // staleTicks=2 = stallTicks → stalled

  assert.equal(sentMessages.length, 1, 'settled 3: nudge sent');
  assert.equal(sentMessages[0].message.customType, 'kb-nudge', 'customType is kb-nudge');
  assert.match(sentMessages[0].message.content, /my-flow/, 'content contains instance name');
  assert.equal(sentMessages[0].options.deliverAs, 'followUp', 'deliverAs is followUp');

  delete process.env.KB_FLOW_DIR; delete process.env.KB_FLOW_SESSION; delete process.env.KB_DEBT_STALL_TICKS;
  rmSync(flowDir, { recursive: true, force: true });
  ok('nudge: stalled triggers sendMessage(followUp)');
} catch (e) {
  delete process.env.KB_FLOW_DIR; delete process.env.KB_FLOW_SESSION; delete process.env.KB_DEBT_STALL_TICKS;
  bad('nudge stall', e);
}

// 21. 未达 stallTicks → 不发 nudge
try {
  const flowDir = mkdtempSync(join(tmpdir(), 'kbflow-nudge21-'));
  process.env.KB_FLOW_DIR = flowDir;
  process.env.KB_FLOW_SESSION = 'test-21';
  process.env.KB_DEBT_STALL_TICKS = '5';
  makeFlowInstance(flowDir, 'test-21', 'slow-flow');

  const entries = [];
  const { pi, ctx, handlers, sentMessages } = makePi(entries);
  kbRoutingHook(pi);
  handlers.session_start({ type: 'session_start', reason: 'startup' }, ctx);

  handlers.agent_settled({ type: 'agent_settled' });  // 0
  handlers.agent_settled({ type: 'agent_settled' });  // 1
  handlers.agent_settled({ type: 'agent_settled' });  // 2 < 5

  assert.equal(sentMessages.length, 0, 'below stallTicks: no nudge');

  delete process.env.KB_FLOW_DIR; delete process.env.KB_FLOW_SESSION; delete process.env.KB_DEBT_STALL_TICKS;
  rmSync(flowDir, { recursive: true, force: true });
  ok('nudge: below stallTicks → no sendMessage');
} catch (e) {
  delete process.env.KB_FLOW_DIR; delete process.env.KB_FLOW_SESSION; delete process.env.KB_DEBT_STALL_TICKS;
  bad('nudge below stallTicks', e);
}

// 22. 超过 stallTicks（staleTicks=3 > stallTicks=2）→ 不再发 nudge（防回环第一层）
try {
  const flowDir = mkdtempSync(join(tmpdir(), 'kbflow-nudge22-'));
  process.env.KB_FLOW_DIR = flowDir;
  process.env.KB_FLOW_SESSION = 'test-22';
  process.env.KB_DEBT_STALL_TICKS = '2';
  makeFlowInstance(flowDir, 'test-22', 'loop-flow');

  const entries = [];
  const { pi, ctx, handlers, sentMessages } = makePi(entries);
  kbRoutingHook(pi);
  handlers.session_start({ type: 'session_start', reason: 'startup' }, ctx);

  handlers.agent_settled({ type: 'agent_settled' });  // staleTicks=0
  handlers.agent_settled({ type: 'agent_settled' });  // staleTicks=1
  handlers.agent_settled({ type: 'agent_settled' });  // staleTicks=2 → stalled, nudge sent
  assert.equal(sentMessages.length, 1, 'staleTicks=2 → first nudge');

  handlers.agent_settled({ type: 'agent_settled' });  // staleTicks=3 → 3 !== 2, no duplicate
  assert.equal(sentMessages.length, 1, 'staleTicks=3 → no duplicate (layer 1)');

  delete process.env.KB_FLOW_DIR; delete process.env.KB_FLOW_SESSION; delete process.env.KB_DEBT_STALL_TICKS;
  rmSync(flowDir, { recursive: true, force: true });
  ok('nudge: staleTicks > stallTicks → no duplicate (layer 1)');
} catch (e) {
  delete process.env.KB_FLOW_DIR; delete process.env.KB_FLOW_SESSION; delete process.env.KB_DEBT_STALL_TICKS;
  bad('nudge anti-loop layer1', e);
}

// 23. nudgeInFlight=true 时的下一次 settled → 直接 return 不发（防回环第二层）
try {
  const flowDir = mkdtempSync(join(tmpdir(), 'kbflow-nudge23-'));
  process.env.KB_FLOW_DIR = flowDir;
  process.env.KB_FLOW_SESSION = 'test-23';
  process.env.KB_DEBT_STALL_TICKS = '2';
  makeFlowInstance(flowDir, 'test-23', 'inflight-flow');

  const entries = [];
  const { pi, ctx, handlers, sentMessages } = makePi(entries);
  kbRoutingHook(pi);
  handlers.session_start({ type: 'session_start', reason: 'startup' }, ctx);

  handlers.agent_settled({ type: 'agent_settled' });  // staleTicks=0
  handlers.agent_settled({ type: 'agent_settled' });  // staleTicks=1
  handlers.agent_settled({ type: 'agent_settled' });  // staleTicks=2 → nudge, nudgeInFlight=true
  assert.equal(sentMessages.length, 1, 'nudge sent');

  // nudgeInFlight=true → 直接 return，不发、不评估
  handlers.agent_settled({ type: 'agent_settled' });
  assert.equal(sentMessages.length, 1, 'nudgeInFlight=true → no second nudge (layer 2)');

  // 再来一次：nudgeInFlight 已清除，但 staleTicks=4 > 2，layer 1 兜住
  handlers.agent_settled({ type: 'agent_settled' });
  assert.equal(sentMessages.length, 1, 'still no re-nudge after layer 2 clear');

  delete process.env.KB_FLOW_DIR; delete process.env.KB_FLOW_SESSION; delete process.env.KB_DEBT_STALL_TICKS;
  rmSync(flowDir, { recursive: true, force: true });
  ok('nudge: nudgeInFlight → direct return (layer 2)');
} catch (e) {
  delete process.env.KB_FLOW_DIR; delete process.env.KB_FLOW_SESSION; delete process.env.KB_DEBT_STALL_TICKS;
  bad('nudge anti-loop layer2', e);
}

// 24. 无任何 flow 实例 / 目录不存在 → 不发 nudge、不抛
try {
  const entries = [];
  const { pi, ctx, handlers, sentMessages } = makePi(entries);
  process.env.KB_FLOW_SESSION = 'test-24-nonexistent';

  kbRoutingHook(pi);
  handlers.session_start({ type: 'session_start', reason: 'startup' }, ctx);

  handlers.agent_settled({ type: 'agent_settled' });
  handlers.agent_settled({ type: 'agent_settled' });
  handlers.agent_settled({ type: 'agent_settled' });

  assert.equal(sentMessages.length, 0, 'no flow dir → no nudge');

  delete process.env.KB_FLOW_SESSION;
  ok('nudge: no flow instances → no sendMessage, no throw');
} catch (e) {
  delete process.env.KB_FLOW_SESSION;
  bad('nudge no instances', e);
}

rmSync(workDir, { recursive: true, force: true });
console.log(`\ndebt-pi test: ${pass} ok, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
