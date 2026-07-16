#!/usr/bin/env node
/**
 * @file plugin-graph-server.test.mjs — x-kb-graph 本地 HTTP 服务集成（注入 inspect，免装 @skill/kb 链接）。
 * 用法: node tests/plugin-graph-server.test.mjs （或 pnpm run test:plugin-graph-server）
 */
import assert from 'node:assert/strict';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspectTopology } from '../lib/inspect.mjs';
import { createGraphServer } from '../plugins/x-kb-graph/lib/server.mjs';

const kbRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

let pass = 0;
let fail = 0;
const test = async (n, fn) => {
  try { await fn(); pass++; console.log(`OK   ${n}`); }
  catch (e) { fail++; console.log(`FAIL ${n}: ${e.message}`); }
};

const listen = (server) =>
  new Promise((r) => server.listen(0, '127.0.0.1', () => r(server.address().port)));

await test('server：GET /api/topology → 200 + projection + model（真载本仓）', async () => {
  const server = createGraphServer({ cwd: kbRoot, inspect: inspectTopology });
  const port = await listen(server);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/topology`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.ok(Array.isArray(body.projection.machines) && body.projection.machines.length >= 1);
    assert.ok(Array.isArray(body.model.nodes) && body.model.nodes.length >= 1);
  } finally { server.close(); }
});

await test('server：GET / → 200 HTML 外壳', async () => {
  const server = createGraphServer({ cwd: kbRoot, inspect: inspectTopology });
  const port = await listen(server);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') || '', /html/);
    assert.match(await res.text(), /<div id="graph"|x-kb/i);
  } finally { server.close(); }
});

await test('server：/api/topology 每请求重读（注入变化 inspect → 结果变化）', async () => {
  let n = 0;
  const varying = () => ({
    enabled: true, nodes: [], scenarios: [], virtualNodes: [], l0: [], diagnostics: [],
    machines: [{ id: 'm' + (++n), name: 'x', initial: 'a', states: { a: { effectiveNode: 'a', isVirtual: true, final: true } } }],
  });
  const server = createGraphServer({ cwd: kbRoot, inspect: varying });
  const port = await listen(server);
  try {
    const a = await (await fetch(`http://127.0.0.1:${port}/api/topology`)).json();
    const b = await (await fetch(`http://127.0.0.1:${port}/api/topology`)).json();
    assert.notEqual(a.projection.machines[0].id, b.projection.machines[0].id); // 每请求重算
  } finally { server.close(); }
});

await test('server：未知路径 → 404', async () => {
  const server = createGraphServer({ cwd: kbRoot, inspect: inspectTopology });
  const port = await listen(server);
  try {
    assert.equal((await fetch(`http://127.0.0.1:${port}/nope`)).status, 404);
  } finally { server.close(); }
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
