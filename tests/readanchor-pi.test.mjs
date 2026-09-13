#!/usr/bin/env node
/*
 * readanchor-pi.test.mjs — readanchor/readGate 的 Pi adapter 接线确定性测试
 * @module skills-def/kb/tests/readanchor-pi.test
 *
 * 设计依据 docs/design/2026-09-04-read-anchor-gate.md（P1：readLog 采集 + 双 shadow）。
 * mock pi（捕获 pi.on 处理器 + 内存 appendEntry/getEntries）+ 真实 tmp 文件（utimesSync 控 mtime），不花 token。
 * 守护：readLog 采集（agent_end）、readGate shadow/emit、判定豁免、session_compact→context readanchor、fallback=off。
 * 用法 node tests/readanchor-pi.test.mjs （或 pnpm run test:readanchor-pi）
 *
 * @behavior 退出码契约
 *   Given 跑完全部断言 When 任一断言抛错 Then exit 1，全部通过则 exit 0
 */

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, existsSync, writeFileSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const workDir = mkdtempSync(join(tmpdir(), 'kbreadanchor-pi-'));
process.env.KB_DEBT_LOG = join(workDir, 'pi-inject.log');
delete process.env.KB_DEBT_DEBUG;
process.env.KB_MENU_SCENARIOS = '[]';    // 关菜单注入（隔离）
process.env.KB_CORE_JSON = 'null';       // 关 bootstrap core（隔离）

const { default: kbRoutingHook } = await import('../extension/pi/index.mjs');
const { READGATE_STUB_TEXT } = await import('../extension/core/kb-readanchor-core.mjs');

let pass = 0;
let fail = 0;
const ok = (n) => { pass++; console.log(`OK   ${n}`); };
const bad = (n, e) => { fail++; console.log(`FAIL ${n}: ${e.message}`); };

// —— 工具 ——
/** 造一个 mtime 受控的 md 文件。 */
let fileSeq = 0;
const mkfile = (mtimeMs) => {
  const p = join(workDir, `f${++fileSeq}.md`);
  writeFileSync(p, '# t\n');
  utimesSync(p, mtimeMs / 1000, mtimeMs / 1000);
  return p;
};
/** 投影 stub：老五格全 off（隔离），新两格按入参。 */
const usePolicy = (readanchorMode, readGateMode, readGatePaths) => {
  process.env.KB_INJECTION_POLICY_JSON = JSON.stringify({
    configPresent: true,
    kinds: {
      bootstrap: { mode: 'off' }, menu: { mode: 'off' }, staleness: { mode: 'off' },
      nudge: { mode: 'off' }, flowGate: { mode: 'off' },
      readanchor: { mode: readanchorMode, maxEntries: 20 },
      readGate: { mode: readGateMode, ...(readGatePaths ? { paths: readGatePaths } : {}) },
    },
  });
};
const makePi = (entries) => {
  const handlers = {};
  const pi = {
    on: (ev, h) => { handlers[ev] = h; },
    appendEntry: (customType, data) => { entries.push({ customType, data: JSON.parse(JSON.stringify(data)) }); },
  };
  const ctx = { sessionManager: { getEntries: () => entries } };
  return { pi, ctx, handlers };
};
const lastState = (entries) => { const e = [...entries].reverse().find((x) => x.customType === 'kb-debt'); return e ? e.data : null; };
const readLogLines = () => (existsSync(process.env.KB_DEBT_LOG) ? readFileSync(process.env.KB_DEBT_LOG, 'utf-8') : '');
const resetLog = () => { if (existsSync(process.env.KB_DEBT_LOG)) rmSync(process.env.KB_DEBT_LOG); };

const userMsg = (t) => ({ role: 'user', content: [{ type: 'text', text: t }] });
const asstText = (t) => ({ role: 'assistant', content: [{ type: 'text', text: t }] });
const asstRead = (path) => ({ role: 'assistant', content: [{ type: 'toolCall', name: 'read', arguments: { path } }] });
const toolResult = (t) => ({ role: 'toolResult', toolName: 'read', content: [{ type: 'text', text: t }], isError: false });
const agentEnd = (messages) => ({ type: 'agent_end', messages });
const readResult = (path, extra = {}) => ({
  type: 'tool_result', toolName: 'read', input: { path, ...extra },
  content: [{ type: 'text', text: '# full content\n'.repeat(50) }], isError: false,
});

/** 走一遍「读文件 → agent_end 登记」的标准前置。 */
const seedRead = (handlers, ctx, path) => {
  handlers.agent_end(agentEnd([userMsg('读'), asstRead(path), toolResult('x'), asstText('done')]), ctx);
};

// 1. readLog 采集：agent_end 扫 assistant toolCall read *.md → statSync 登记（shadow 模式下也照采）
try {
  usePolicy('shadow', 'shadow');
  const f1 = mkfile(1000);
  const entries = [];
  const { pi, ctx, handlers } = makePi(entries);
  kbRoutingHook(pi);
  handlers.session_start({ type: 'session_start', reason: 'startup' }, ctx);
  seedRead(handlers, ctx, f1);
  const s = lastState(entries);
  assert.ok(s.readLog && s.readLog[f1], 'readLog 登记已读 md');
  assert.equal(s.readLog[f1].mtimeMs, 1000, '登记 mtimeMs');
  assert.equal(s.readLog[f1].reads, 1);
  seedRead(handlers, ctx, f1);
  const s2 = lastState(entries);
  assert.equal(s2.readLog[f1].reads, 2, '重读累加 reads');
  assert.equal(s2.readLog[f1].firstTs, s.readLog[f1].firstTs, 'firstTs 保留');
  ok('readLog 采集：agent_end 登记 + 重读累加（staleness off 不阻断采集）');
} catch (e) { bad('readLog 采集', e); }

// 2. readGate shadow：重复全文读未变文件 → 不替换（返回 undefined）但照记 shadow 日志
try {
  usePolicy('shadow', 'shadow');
  const f = mkfile(2000);
  const entries = [];
  const { pi, ctx, handlers } = makePi(entries);
  kbRoutingHook(pi);
  handlers.session_start({ type: 'session_start', reason: 'startup' }, ctx);
  const first = handlers.tool_result(readResult(f));
  assert.equal(first, undefined, '首读放行（无记录）');
  seedRead(handlers, ctx, f);
  resetLog();
  const second = handlers.tool_result(readResult(f));
  assert.equal(second, undefined, 'shadow 期不替换');
  assert.match(readLogLines(), new RegExp(`readGate shadow stub.*${f.replace(/[\\/.]/g, '\\$&')}`), 'shadow stub 照记日志（不受 DEBUG 门控）');
  ok('readGate shadow：照算照记不替换');
} catch (e) { bad('readGate shadow', e); }

// 3. readGate emit：重复读全文被 stub 替换（软去重，对齐 CC dedup）+ 文案为统一常量
try {
  usePolicy('shadow', 'emit');
  const f = mkfile(3000);
  const entries = [];
  const { pi, ctx, handlers } = makePi(entries);
  kbRoutingHook(pi);
  handlers.session_start({ type: 'session_start', reason: 'startup' }, ctx);
  seedRead(handlers, ctx, f);
  const r = handlers.tool_result(readResult(f));
  assert.ok(r && Array.isArray(r.content), 'emit 期返回 content 补丁');
  assert.equal(r.content[0].text, READGATE_STUB_TEXT, 'stub 文案 = core 统一常量');
  ok('readGate emit：tool_result stub 替换 + 替代指引文案');
} catch (e) { bad('readGate emit', e); }

// 3b. 拦一次即放生：emit 首次去重标记 gated；模型强行再读 → retry-release 放行全文（不再 stub）
try {
  usePolicy('shadow', 'emit');
  const f = mkfile(3500);
  const entries = [];
  const { pi, ctx, handlers } = makePi(entries);
  kbRoutingHook(pi);
  handlers.session_start({ type: 'session_start', reason: 'startup' }, ctx);
  seedRead(handlers, ctx, f);
  const first = handlers.tool_result(readResult(f));
  assert.ok(first && Array.isArray(first.content), '首次重复读 → stub 补丁');
  assert.equal(lastState(entries).readLog[f].gated, true, 'emit 期标记 gated');
  const second = handlers.tool_result(readResult(f));
  assert.equal(second, undefined, '强行再读 → 放生全文（不替换）');
  ok('readGate emit：同一 mtime 基准去重一次即放生（gated + retry-release）');
} catch (e) { bad('readGate retry-release', e); }

// 3c. shadow 不标记 gated（每次 would-stub 都照记，保测量真值）
try {
  usePolicy('shadow', 'shadow');
  const f = mkfile(3600);
  const entries = [];
  const { pi, ctx, handlers } = makePi(entries);
  kbRoutingHook(pi);
  handlers.session_start({ type: 'session_start', reason: 'startup' }, ctx);
  seedRead(handlers, ctx, f);
  handlers.tool_result(readResult(f));
  assert.equal((lastState(entries).readLog[f] || {}).gated, undefined, 'shadow 期不标记 gated');
  const r = handlers.tool_result(readResult(f));
  assert.equal(r, undefined, 'shadow 期重复读仍不替换');
  assert.ok(readLogLines().split('\n').filter((l) => l.includes('readGate shadow stub')).length >= 2, '每次都照记 stub 日志');
  ok('readGate shadow：不标记 gated，每次 would-stub 照记（保测量真值）');
} catch (e) { bad('readGate shadow 不标记', e); }

// 4. mtime 已变 → 放行 + 更新记录（变更复合理性，硬语义）
try {
  usePolicy('shadow', 'emit');
  const f = mkfile(4000);
  const entries = [];
  const { pi, ctx, handlers } = makePi(entries);
  kbRoutingHook(pi);
  handlers.session_start({ type: 'session_start', reason: 'startup' }, ctx);
  seedRead(handlers, ctx, f);
  utimesSync(f, 5000 / 1000, 5000 / 1000);   // 外部改动
  const r = handlers.tool_result(readResult(f));
  assert.equal(r, undefined, 'mtime 已变放行（即便 emit）');
  assert.equal(lastState(entries).readLog[f].mtimeMs, 5000, '记录更新到新 mtime');
  ok('readGate：mtime 已变放行 + 更新记录');
} catch (e) { bad('readGate changed', e); }

// 5. offset/limit 豁免：带参数的抽样读不替换也不记 shadow stub
try {
  usePolicy('shadow', 'shadow');
  const f = mkfile(6000);
  const entries = [];
  const { pi, ctx, handlers } = makePi(entries);
  kbRoutingHook(pi);
  handlers.session_start({ type: 'session_start', reason: 'startup' }, ctx);
  seedRead(handlers, ctx, f);
  resetLog();
  const r = handlers.tool_result(readResult(f, { offset: 10, limit: 5 }));
  assert.equal(r, undefined, '抽样读放行');
  assert.ok(!readLogLines().includes('readGate shadow stub'), '抽样豁免不记 stub');
  ok('readGate：offset/limit 豁免（逃生口）');
} catch (e) { bad('readGate sampled', e); }

// 5b. paths 作用域：域外 md 不去重（即便已读未变且 emit），域内（abs 前缀）照去重
try {
  const f = mkfile(6500);
  usePolicy('shadow', 'emit', ['.']);            // 作用域 = 会话 cwd（tmp 文件在域外）
  const entries = [];
  const { pi, ctx, handlers } = makePi(entries);
  kbRoutingHook(pi);
  handlers.session_start({ type: 'session_start', reason: 'startup' }, ctx);
  seedRead(handlers, ctx, f);
  const r = handlers.tool_result(readResult(f));
  assert.equal(r, undefined, '域外放行（tmp 不在 cwd 内）');
  usePolicy('shadow', 'emit', [workDir]);        // 作用域 = tmp 目录（abs 前缀）
  const entries2 = [];
  const { pi: pi2, ctx: ctx2, handlers: h2 } = makePi(entries2);
  kbRoutingHook(pi2);
  h2.session_start({ type: 'session_start', reason: 'startup' }, ctx2);
  seedRead(h2, ctx2, f);
  const r2 = h2.tool_result(readResult(f));
  assert.ok(r2 && Array.isArray(r2.content), '域内照去重（stub 补丁）');
  usePolicy('shadow', 'emit', ['*']);            // '*' = 全量哨兵（不过滤）
  const entries3 = [];
  const { pi: pi3, ctx: ctx3, handlers: h3 } = makePi(entries3);
  kbRoutingHook(pi3);
  h3.session_start({ type: 'session_start', reason: 'startup' }, ctx3);
  seedRead(h3, ctx3, f);
  const r3 = h3.tool_result(readResult(f));
  assert.ok(r3 && Array.isArray(r3.content), "'*' 全量：域外也照去重");
  ok('readGate paths：域外放行、域内去重、* 全量');
} catch (e) { bad('readGate paths', e); }

// 6. session_compact → context readanchor shadow：照算照记不注、注一次即清位
try {
  usePolicy('shadow', 'shadow');
  const f = mkfile(7000);
  const entries = [];
  const { pi, ctx, handlers } = makePi(entries);
  kbRoutingHook(pi);
  handlers.session_start({ type: 'session_start', reason: 'startup' }, ctx);
  seedRead(handlers, ctx, f);
  handlers.session_compact({ type: 'session_compact', reason: 'threshold' }, ctx);
  assert.equal(lastState(entries).compactedPending, true, 'compact 置位并持久化');
  resetLog();
  const ev = { type: 'context', messages: [userMsg('hi')] };
  handlers.context(ev, ctx);
  assert.equal(ev.messages.length, 1, 'shadow 期不注入');
  assert.match(readLogLines(), /readanchor shadow/, 'shadow 照记日志');
  assert.equal(lastState(entries).compactedPending, false, '注一次即清位');
  const linesBefore = readLogLines().split('\n').filter((l) => l.includes('readanchor shadow')).length;
  handlers.context(ev, ctx);
  const linesAfter = readLogLines().split('\n').filter((l) => l.includes('readanchor shadow')).length;
  assert.equal(linesAfter, linesBefore, '清位后不再记');
  ok('readanchor shadow：compact 置位 → context 照记不注 → 清位');
} catch (e) { bad('readanchor shadow', e); }

// 7. readanchor emit：注入 <system-reminder> 指针清单（含已读未变路径），注一次即清
try {
  usePolicy('emit', 'shadow');
  const f = mkfile(8000);
  const entries = [];
  const { pi, ctx, handlers } = makePi(entries);
  kbRoutingHook(pi);
  handlers.session_start({ type: 'session_start', reason: 'startup' }, ctx);
  seedRead(handlers, ctx, f);
  handlers.session_compact({ type: 'session_compact', reason: 'manual' }, ctx);
  const ev = { type: 'context', messages: [userMsg('hi')] };
  handlers.context(ev, ctx);
  assert.equal(ev.messages.length, 2, 'emit 期注入一条');
  const text = ev.messages[1].content[0].text;
  assert.match(text, /<x-kb cmd="pi" kind="readanchor" v="1">/, 'x-kb 包裹 kind=readanchor');
  assert.ok(text.includes(f), '清单含已读未变路径');
  assert.match(text, /已读未变/, '未变组标题在');
  assert.equal(lastState(entries).compactedPending, false, '注后即清');
  handlers.context(ev, ctx);
  assert.equal(ev.messages.length, 2, '不重复注入');
  ok('readanchor emit：compaction 后注指针清单（注一次即清）');
} catch (e) { bad('readanchor emit', e); }

// 8. fallback=off：无投影（KB_INJECTION_POLICY_JSON='null'）→ 新两格整段静默（不采不记不拦）
try {
  process.env.KB_INJECTION_POLICY_JSON = 'null';
  const f = mkfile(9000);
  const entries = [];
  const { pi, ctx, handlers } = makePi(entries);
  kbRoutingHook(pi);
  handlers.session_start({ type: 'session_start', reason: 'startup' }, ctx);
  seedRead(handlers, ctx, f);
  assert.equal((lastState(entries) || {}).readLog, undefined, 'fallback off：不采集 readLog');
  handlers.session_compact({ type: 'session_compact', reason: 'threshold' }, ctx);
  assert.equal((lastState(entries) || {}).compactedPending, undefined, 'fallback off：compact 不置位');
  resetLog();
  const r = handlers.tool_result(readResult(f));
  assert.equal(r, undefined, 'fallback off：不替换');
  assert.ok(!readLogLines().includes('readGate'), 'fallback off：无 readGate 日志');
  ok('fallback=off：投影不可用时新 kind 整段静默');
} catch (e) { bad('fallback off', e); }

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
