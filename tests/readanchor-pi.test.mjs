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
const { READGATE_BLOCK_REASON } = await import('../extension/core/kb-readanchor-core.mjs');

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
const usePolicy = (readanchorMode, readGateMode) => {
  process.env.KB_INJECTION_POLICY_JSON = JSON.stringify({
    configPresent: true,
    kinds: {
      bootstrap: { mode: 'off' }, menu: { mode: 'off' }, staleness: { mode: 'off' },
      nudge: { mode: 'off' }, flowGate: { mode: 'off' },
      readanchor: { mode: readanchorMode, maxEntries: 20 },
      readGate: { mode: readGateMode },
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
const readCall = (path, extra = {}) => ({ type: 'tool_call', toolName: 'read', input: { path, ...extra } });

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

// 2. readGate shadow：重复全文读未变文件 → 不拦（返回 undefined）但照记 shadow 日志；shadow 不持久化 gated（每次都照记，保测量真值）
try {
  usePolicy('shadow', 'shadow');
  const f = mkfile(2000);
  const entries = [];
  const { pi, ctx, handlers } = makePi(entries);
  kbRoutingHook(pi);
  handlers.session_start({ type: 'session_start', reason: 'startup' }, ctx);
  const first = handlers.tool_call(readCall(f));
  assert.equal(first, undefined, '首读放行（无记录）');
  seedRead(handlers, ctx, f);
  resetLog();
  const second = handlers.tool_call(readCall(f));
  assert.equal(second, undefined, 'shadow 期不拦');
  assert.match(readLogLines(), new RegExp(`readGate shadow block.*${f.replace(/[/.]/g, '\\$&')}`), 'shadow block 照记日志（不受 DEBUG 门控）');
  assert.equal(lastState(entries).readLog[f].gated, undefined, 'shadow 不持久化 gated 标记');
  const third = handlers.tool_call(readCall(f));
  assert.equal(third, undefined, 'shadow 期第三次也不拦');
  const blocks = readLogLines().split('\n').filter((l) => l.includes('readGate shadow block')).length;
  assert.equal(blocks, 2, 'shadow 期每次 would-block 都照记（放生语义不进 shadow）');
  ok('readGate shadow：照算照记不拦 + 不标记 gated');
} catch (e) { bad('readGate shadow', e); }

// 3. readGate emit：真 block + reason 为统一常量；拦一次后强行再读 → 放生
try {
  usePolicy('shadow', 'emit');
  const f = mkfile(3000);
  const entries = [];
  const { pi, ctx, handlers } = makePi(entries);
  kbRoutingHook(pi);
  handlers.session_start({ type: 'session_start', reason: 'startup' }, ctx);
  seedRead(handlers, ctx, f);
  const r = handlers.tool_call(readCall(f));
  assert.ok(r && r.block === true, 'emit 期真拦');
  assert.equal(r.reason, READGATE_BLOCK_REASON, 'reason = core 统一常量');
  assert.equal(lastState(entries).readLog[f].gated, true, '拦后持久化 gated 标记');
  const r2 = handlers.tool_call(readCall(f));
  assert.equal(r2, undefined, '强行读第二次 → 放生（retry-release）');
  const r3 = handlers.tool_call(readCall(f));
  assert.equal(r3, undefined, '同 mtime 基准下持续放生（不纠结）');
  utimesSync(f, 3500 / 1000, 3500 / 1000);   // 文件变更 → 新基准，gated 清零
  const r4 = handlers.tool_call(readCall(f));
  assert.equal(r4, undefined, 'mtime 已变放行');
  assert.equal(lastState(entries).readLog[f].gated, undefined, '新基准 gated 清零');
  const r5 = handlers.tool_call(readCall(f));
  assert.ok(r5 && r5.block === true, '新基准下重读又可拦一次');
  ok('readGate emit：拦一次 → 放生 → 变更后基准重置可再拦');
} catch (e) { bad('readGate emit', e); }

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
  const r = handlers.tool_call(readCall(f));
  assert.equal(r, undefined, 'mtime 已变放行（即便 emit）');
  assert.equal(lastState(entries).readLog[f].mtimeMs, 5000, '记录更新到新 mtime');
  ok('readGate：mtime 已变放行 + 更新记录');
} catch (e) { bad('readGate changed', e); }

// 5. offset/limit 豁免：带参数的抽样读不拦也不记 shadow block
try {
  usePolicy('shadow', 'shadow');
  const f = mkfile(6000);
  const entries = [];
  const { pi, ctx, handlers } = makePi(entries);
  kbRoutingHook(pi);
  handlers.session_start({ type: 'session_start', reason: 'startup' }, ctx);
  seedRead(handlers, ctx, f);
  resetLog();
  const r = handlers.tool_call(readCall(f, { offset: 10, limit: 5 }));
  assert.equal(r, undefined, '抽样读放行');
  assert.ok(!readLogLines().includes('readGate shadow block'), '抽样豁免不记 block');
  ok('readGate：offset/limit 豁免（逃生口）');
} catch (e) { bad('readGate sampled', e); }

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
  const r = handlers.tool_call(readCall(f));
  assert.equal(r, undefined, 'fallback off：不拦');
  assert.ok(!readLogLines().includes('readGate'), 'fallback off：无 readGate 日志');
  ok('fallback=off：投影不可用时新 kind 整段静默');
} catch (e) { bad('fallback off', e); }

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
