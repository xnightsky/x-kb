#!/usr/bin/env node
/*
 * readanchor-core.test.mjs — extension/core/kb-readanchor-core.mjs 纯函数的确定性测试
 * @module skills-def/kb/tests/readanchor-core.test
 *
 * 设计依据 docs/design/2026-09-04-read-anchor-gate.md（P1：readLog 采集 + 双 shadow）。
 * 覆盖：decideReadGate 判定矩阵全（含 stub 去重 + 拦一次放生融合语义）、renderReadAnchor 分组/LRU/clip、
 *       upsertReadLog LRU 驱逐与 gated 随基准保留/清零、markReadGated、collectMdReadPaths 提取、normalizeReadPath 规范化。
 * 用法 node tests/readanchor-core.test.mjs （或 pnpm run test:readanchor-core）
 *
 * @behavior 退出码契约
 *   Given 跑完全部断言 When 任一断言抛错 Then exit 1，全部通过则 exit 0
 */

import assert from 'node:assert/strict';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const {
  normalizeReadPath,
  collectMdReadPaths,
  upsertReadLog,
  markReadGated,
  decideReadGate,
  renderReadAnchor,
  READGATE_STUB_TEXT,
} = await import('../extension/core/kb-readanchor-core.mjs');

let pass = 0;
let fail = 0;
const ok = (n) => { pass++; console.log(`OK   ${n}`); };
const bad = (n, e) => { fail++; console.log(`FAIL ${n}: ${e.message}`); };

const CWD = '/repo';
const statOf = (table) => (p) => (table[p] !== undefined ? { mtimeMs: table[p] } : null);

// —— decideReadGate 判定矩阵（设计文档五行 + 边界）——

// 1. 带 offset/limit → 放行（抽样是鼓励的替代动作，也是逃生口）
try {
  const log = { '/repo/a.md': { mtimeMs: 1, firstTs: 1, lastTs: 1, reads: 1 } };
  assert.equal(decideReadGate(log, { path: '/repo/a.md', offset: 10 }, statOf({})).action, 'allow');
  assert.equal(decideReadGate(log, { path: '/repo/a.md', offset: 10 }, statOf({})).why, 'sampled');
  assert.equal(decideReadGate(log, { path: '/repo/a.md', limit: 5 }, statOf({})).action, 'allow');
  ok('decideReadGate: 带 offset/limit → 放行（sampled）');
} catch (e) { bad('matrix sampled', e); }

// 2. 非 .md → 放行
try {
  const log = { '/repo/a.yaml': { mtimeMs: 1, firstTs: 1, lastTs: 1, reads: 1 } };
  const d = decideReadGate(log, { path: '/repo/a.yaml' }, statOf({ '/repo/a.yaml': 1 }));
  assert.equal(d.action, 'allow');
  assert.equal(d.why, 'non-md');
  ok('decideReadGate: 非 .md → 放行（non-md）');
} catch (e) { bad('matrix non-md', e); }

// 3. readLog 无记录 → 放行（首读合法）
try {
  const d = decideReadGate({}, { path: '/repo/a.md' }, statOf({ '/repo/a.md': 1 }));
  assert.equal(d.action, 'allow');
  assert.equal(d.why, 'unread');
  ok('decideReadGate: 无记录 → 放行（unread）');
} catch (e) { bad('matrix unread', e); }

// 4. 有记录且 mtime 未变、未去重过 → stub + 文案给替代指引 + 带回 gated 标记供持久化
try {
  const log = { '/repo/a.md': { mtimeMs: 100, firstTs: 1, lastTs: 1, reads: 1 } };
  const d = decideReadGate(log, { path: '/repo/a.md' }, statOf({ '/repo/a.md': 100 }));
  assert.equal(d.action, 'stub');
  assert.equal(d.why, 'unchanged');
  assert.ok(d.stub.includes('已读过该文件且 mtime 未变'), 'stub 说明已读未变');
  assert.ok(d.stub.includes('offset'), 'stub 给 offset 逃生口');
  assert.equal(d.stub, READGATE_STUB_TEXT, 'stub 用统一常量（信息口吻，非拒绝语义）');
  assert.deepEqual(d.update, { gated: true }, 'stub 带回 gated 标记（去重一次语义）');
  ok('decideReadGate: mtime 未变首次 → stub（unchanged）+ gated 标记');
} catch (e) { bad('matrix stub', e); }

// 4b. 有记录且 mtime 未变、已去重过（gated）→ 放行（强行读第二次放生全文，2026-09-07 策略）
try {
  const log = { '/repo/a.md': { mtimeMs: 100, firstTs: 1, lastTs: 1, reads: 1, gated: true } };
  const d = decideReadGate(log, { path: '/repo/a.md' }, statOf({ '/repo/a.md': 100 }));
  assert.equal(d.action, 'allow');
  assert.equal(d.why, 'retry-release');
  assert.equal(d.update, undefined, '放生不带 update（不刷记录）');
  ok('decideReadGate: 已去重过且未变 → 放生（retry-release）');
} catch (e) { bad('matrix retry-release', e); }

// 5. 有记录且 mtime 已变 → 放行 + 带回新 mtime 供更新（变更复合理性）
try {
  const log = { '/repo/a.md': { mtimeMs: 100, firstTs: 1, lastTs: 1, reads: 1 } };
  const d = decideReadGate(log, { path: '/repo/a.md' }, statOf({ '/repo/a.md': 200 }));
  assert.equal(d.action, 'allow');
  assert.equal(d.why, 'changed');
  assert.deepEqual(d.update, { mtimeMs: 200 }, '带回新 mtime 供 adapter 更新记录');
  ok('decideReadGate: mtime 已变 → 放行（changed）+ 更新记录');
} catch (e) { bad('matrix changed', e); }

// 6. 边界：stat 失败（文件消失/不可读）→ 放行，让 read 自己报错
try {
  const log = { '/repo/a.md': { mtimeMs: 100, firstTs: 1, lastTs: 1, reads: 1 } };
  const d = decideReadGate(log, { path: '/repo/a.md' }, () => null);
  assert.equal(d.action, 'allow');
  assert.equal(d.why, 'stat-fail');
  const d2 = decideReadGate(log, { path: '/repo/a.md' }, () => { throw new Error('EACCES'); });
  assert.equal(d2.action, 'allow', 'statFn 抛错同样放行（永不破环）');
  ok('decideReadGate: stat 失败/抛错 → 放行（stat-fail）');
} catch (e) { bad('matrix stat-fail', e); }

// 7. 边界：无 path → 放行
try {
  const d = decideReadGate({}, {}, statOf({}));
  assert.equal(d.action, 'allow');
  assert.equal(d.why, 'no-path');
  ok('decideReadGate: 无 path → 放行（no-path）');
} catch (e) { bad('matrix no-path', e); }

// 7b. paths 作用域：配置 scope 后域外放行（out-of-scope），域内照判；缺省/空 = 全量
try {
  const log = { '/repo/a.md': { mtimeMs: 100, firstTs: 1, lastTs: 1, reads: 1 } };
  const inside = decideReadGate(log, { path: '/repo/a.md' }, statOf({ '/repo/a.md': 100 }), { scope: ['/repo'] });
  assert.equal(inside.action, 'stub', '域内照判 stub');
  const outside = decideReadGate(log, { path: '/repo/a.md' }, statOf({ '/repo/a.md': 100 }), { scope: ['/other'] });
  assert.equal(outside.action, 'allow');
  assert.equal(outside.why, 'out-of-scope');
  const sibLog = { '/repo2/b.md': { mtimeMs: 1, firstTs: 1, lastTs: 1, reads: 1 } };
  const sib = decideReadGate(sibLog, { path: '/repo2/b.md' }, statOf({ '/repo2/b.md': 1 }), { scope: ['/repo'] });
  assert.equal(sib.why, 'out-of-scope', '前缀撞名不误伤（/repo2 不在 /repo 内）');
  const def = decideReadGate(log, { path: '/repo/a.md' }, statOf({ '/repo/a.md': 100 }));
  assert.equal(def.action, 'stub', '未配置 = 全量');
  const empty = decideReadGate(log, { path: '/repo/a.md' }, statOf({ '/repo/a.md': 100 }), { scope: [] });
  assert.equal(empty.action, 'stub', '空数组 = 全量');
  ok('decideReadGate: paths 作用域（域外放行/前缀撞名防误伤/缺省全量）');
} catch (e) { bad('matrix scope', e); }

// —— upsertReadLog ——

// 8. 新建/更新语义 + 不污染入参（纯函数）
try {
  const base = { '/repo/a.md': { mtimeMs: 1, firstTs: 10, lastTs: 10, reads: 1 } };
  const n1 = upsertReadLog(base, '/repo/b.md', 5, 20);
  assert.equal(Object.keys(base).length, 1, '入参不被修改');
  assert.deepEqual(n1['/repo/b.md'], { mtimeMs: 5, firstTs: 20, lastTs: 20, reads: 1 }, '新建条目');
  const n2 = upsertReadLog(n1, '/repo/b.md', 7, 30);
  assert.deepEqual(n2['/repo/b.md'], { mtimeMs: 7, firstTs: 20, lastTs: 30, reads: 2 }, '更新保留 firstTs、累加 reads');
  ok('upsertReadLog: 新建/更新 + 纯函数不污染入参');
} catch (e) { bad('upsert basic', e); }

// 9. LRU：超过 cap 驱逐 lastTs 最旧
try {
  let log = {};
  for (let i = 1; i <= 5; i++) log = upsertReadLog(log, `/repo/f${i}.md`, i, i);
  log = upsertReadLog(log, '/repo/f6.md', 6, 6, 5);   // 超 cap=5 → 驱逐 f1
  assert.equal(Object.keys(log).length, 5);
  assert.ok(!log['/repo/f1.md'], '最旧的 f1 被驱逐');
  assert.ok(log['/repo/f6.md'], '新的 f6 保留');
  ok('upsertReadLog: LRU 驱逐最旧（cap 默认 50，此处传 5）');
} catch (e) { bad('upsert lru', e); }

// 9b. gated 随 mtime 基准：同 mtime 更新保留，mtime 变了清零
try {
  let log = { '/repo/a.md': { mtimeMs: 100, firstTs: 1, lastTs: 1, reads: 1, gated: true } };
  log = upsertReadLog(log, '/repo/a.md', 100, 5);
  assert.equal(log['/repo/a.md'].gated, true, '同 mtime 更新保留 gated');
  log = upsertReadLog(log, '/repo/a.md', 200, 9);
  assert.equal(log['/repo/a.md'].gated, undefined, 'mtime 变了（新基准）gated 清零');
  assert.equal(log['/repo/a.md'].mtimeMs, 200);
  ok('upsertReadLog: gated 随 mtime 基准保留/清零');
} catch (e) { bad('upsert gated', e); }

// 9c. markReadGated：置标记、纯函数、entry 不存在则原样
try {
  const base = { '/repo/a.md': { mtimeMs: 1, firstTs: 1, lastTs: 1, reads: 1 } };
  const marked = markReadGated(base, '/repo/a.md');
  assert.equal(marked['/repo/a.md'].gated, true, '置 gated');
  assert.equal(base['/repo/a.md'].gated, undefined, '入参不被修改');
  assert.equal(marked['/repo/a.md'].reads, 1, '其余字段不动');
  const noop = markReadGated(base, '/repo/absent.md');
  assert.equal(noop['/repo/absent.md'], undefined, '不存在的路径不产生条目');
  assert.equal(noop['/repo/a.md'].gated, undefined, '不存在时其他条目不动');
  ok('markReadGated: 置标记 + 纯函数 + 缺路径 no-op');
} catch (e) { bad('markReadGated', e); }

// —— renderReadAnchor ——

// 10. 空 readLog → null（没有可说的就不注）
try {
  assert.equal(renderReadAnchor({}, statOf({})), null);
  ok('renderReadAnchor: 空 readLog → null');
} catch (e) { bad('anchor empty', e); }

// 11. mtime 巡检分两组：已读未变 / 读后有变更；stat 不到的跳过
try {
  const log = {
    '/repo/same.md': { mtimeMs: 1, firstTs: 1, lastTs: 3, reads: 2 },
    '/repo/changed.md': { mtimeMs: 1, firstTs: 2, lastTs: 2, reads: 1 },
    '/repo/gone.md': { mtimeMs: 1, firstTs: 1, lastTs: 1, reads: 1 },
  };
  const body = renderReadAnchor(log, statOf({ '/repo/same.md': 1, '/repo/changed.md': 9 }));
  assert.ok(body.includes('/repo/same.md'), '未变组含 same');
  assert.ok(body.includes('/repo/changed.md'), '变更组含 changed');
  assert.ok(!body.includes('/repo/gone.md'), 'stat 不到的跳过');
  assert.ok(body.indexOf('/repo/same.md') < body.indexOf('/repo/changed.md'), '未变组在前、变更组在后');
  assert.match(body, /未变/, '有未变组标题');
  assert.match(body, /变更/, '有变更组标题');
  ok('renderReadAnchor: 两组分组 + gone 跳过 + 顺序');
} catch (e) { bad('anchor groups', e); }

// 12. LRU cap：只取最近 maxEntries 条（按 lastTs 倒序）
try {
  let log = {};
  for (let i = 1; i <= 5; i++) log = upsertReadLog(log, `/repo/f${i}.md`, 1, i);
  const body = renderReadAnchor(log, statOf({ '/repo/f1.md': 1, '/repo/f2.md': 1, '/repo/f3.md': 1, '/repo/f4.md': 1, '/repo/f5.md': 1 }), { maxEntries: 2 });
  assert.ok(body.includes('/repo/f5.md') && body.includes('/repo/f4.md'), '保留最近两条');
  assert.ok(!body.includes('/repo/f1.md'), '最旧的不进清单');
  ok('renderReadAnchor: maxEntries 截断（lastTs 倒序）');
} catch (e) { bad('anchor cap', e); }

// 13. clip 到 maxChars
try {
  let log = {};
  for (let i = 1; i <= 30; i++) log = upsertReadLog(log, `/repo/${'x'.repeat(40)}${i}.md`, 1, i);
  const body = renderReadAnchor(log, () => ({ mtimeMs: 1 }), { maxEntries: 50, maxChars: 200 });
  assert.ok(body.length <= 200, `clip 到 200 字符（实际 ${body.length}）`);
  ok('renderReadAnchor: maxChars clip');
} catch (e) { bad('anchor clip', e); }

// —— collectMdReadPaths（扫 assistant toolCall read *.md）——

// 14. 提取 + 规范化 + 去重；非 md / 非 read / 非 assistant 不收
try {
  const msgs = [
    { role: 'user', content: [{ type: 'text', text: '读 a.md 和 b.yaml' }] },
    { role: 'assistant', content: [
      { type: 'toolCall', name: 'read', arguments: { path: 'docs/a.md' } },
      { type: 'toolCall', name: 'read', arguments: { path: '/abs/b.md', offset: 5 } }, // 带参数的也登记（读过即知 mtime）
      { type: 'toolCall', name: 'read', arguments: { path: 'c.yaml' } },               // 非 md 不收
      { type: 'toolCall', name: 'bash', arguments: { command: 'cat d.md' } },          // 非 read 不收
    ] },
    { role: 'toolResult', toolName: 'read', content: [{ type: 'text', text: '...' }] }, // toolResult 不收
    { role: 'assistant', content: [{ type: 'toolCall', name: 'read', arguments: { path: 'docs/a.md' } }] }, // 重复去重
  ];
  const paths = collectMdReadPaths(msgs, CWD);
  assert.deepEqual(paths, [resolve('/repo/docs/a.md'), resolve('/abs/b.md')], '相对路径 resolve 到 cwd、去重、只收 read *.md');
  ok('collectMdReadPaths: 提取/规范化/去重/过滤');
} catch (e) { bad('collect basic', e); }

// 15. arguments 为 JSON 字符串（容错）与坏形状不炸
try {
  const msgs = [
    { role: 'assistant', content: [
      { type: 'toolCall', name: 'read', arguments: '{"path":"e.md"}' },
      { type: 'toolCall', name: 'read', arguments: null },
      { type: 'toolCall', name: 'read' },
      null,
    ] },
    null,
  ];
  assert.deepEqual(collectMdReadPaths(msgs, CWD), [resolve('/repo/e.md')]);
  assert.deepEqual(collectMdReadPaths([], CWD), []);
  assert.deepEqual(collectMdReadPaths(undefined, CWD), []);
  ok('collectMdReadPaths: JSON 字符串参数容错 + 坏形状不炸');
} catch (e) { bad('collect robust', e); }

// —— normalizeReadPath（镜像 pi resolveToCwd 规则）——

// 16. 相对/绝对/~/@前缀/file:// 各形态
try {
  assert.equal(normalizeReadPath('docs/a.md', CWD), resolve('/repo/docs/a.md'), '相对 → resolve(cwd)');
  assert.equal(normalizeReadPath('/abs/a.md', CWD), resolve('/abs/a.md'), '绝对原样');
  assert.equal(normalizeReadPath('~/x.md', CWD), resolve(homedir(), 'x.md'), '~ 展开');
  assert.equal(normalizeReadPath('@docs/a.md', CWD), resolve('/repo/docs/a.md'), '@ 前缀剥离');
  assert.equal(normalizeReadPath('./docs/../a.md', CWD), resolve('/repo/a.md'), '. .. 归一');
  // file:// 期望值由平台决定（Windows 下无盘符的 file:///abs/… 非法 → null），用同一 API 推导保持确定性
  let fileUrlExpected = null;
  try { fileUrlExpected = resolve(fileURLToPath('file:///abs/f.md')); } catch { /* 非法 file URL → null */ }
  assert.equal(normalizeReadPath('file:///abs/f.md', CWD), fileUrlExpected, 'file:// 转路径');
  assert.equal(normalizeReadPath('a\u202Fb.md', CWD), resolve('/repo/a b.md'), 'unicode 窄空格归一');
  assert.equal(normalizeReadPath('', CWD), null, '空串 → null');
  assert.equal(normalizeReadPath(undefined, CWD), null, 'undefined → null');
  assert.equal(normalizeReadPath(42, CWD), null, '非字符串 → null');
  ok('normalizeReadPath: 全形态规范化 + 非法输入 null');
} catch (e) { bad('normalize forms', e); }

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
