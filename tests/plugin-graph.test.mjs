#!/usr/bin/env node
/**
 * @file plugin-graph.test.mjs — x-kb-graph 扩展：图模型映射（纯函数、浏览器无关）+ server 集成。
 * 用法: node tests/plugin-graph.test.mjs （或 pnpm run test:plugin-graph）
 */
import assert from 'node:assert/strict';
import { projectTopology } from '../lib/inspect.mjs';
import { buildGraphModel } from '../plugins/x-kb-graph/lib/graph-model.mjs';
import { parseArgs, DEFAULT_PORT } from '../plugins/x-kb-graph/lib/cli.mjs';

let pass = 0;
let fail = 0;
const test = (n, fn) => {
  try { fn(); pass++; console.log(`OK   ${n}`); }
  catch (e) { fail++; console.log(`FAIL ${n}: ${e.message}`); }
};

const T = {
  version: 2,
  skills: {},
  cli: {
    router: 'kb-routing',
    enable: true,
    nodes: {
      'kb-recall': { kind: 'prompt', path: 'x/SKILLS.md' },
      'biz-impl': { kind: 'prompt', payload: '业务…' },
      'health': { kind: 'script', run: 'x', gate: true, enforce: 'soft' },
      'kb-plan': { kind: 'prompt', payload: 'plan' },
    },
    flow: {
      machines: [
        { id: 'm1', name: '机器一', initial: 'kb-recall', states: {
          'kb-recall': { next: 'ext-sources' },
          'ext-sources': { next: 'kb-plan' },
          'kb-plan': { next: 'kb-plan-reprise' },
          'kb-plan-reprise': { node: 'kb-plan', final: true },
        } },
        { id: 'm2', name: '分支机', initial: 'health', states: {
          'health': { branches: [ { when: '需要外部', next: 'biz-impl' }, { when: '够了', final: true } ] },
          'biz-impl': { final: true },
        } },
      ],
    },
    scenarios: [
      { id: 'mech', label: '机械', category: '短路型', route_to: 'skip' },
      { id: 'feat', label: '功能', category: '任务型', route_to: 'biz-impl' },
      { id: 'tech', label: '选型', category: '任务型', route_to: 'm1' },
      { id: 'cmp', label: '对比', category: '感知型', route_to: 'ext-sources' },
      { id: 'off', label: '关掉', category: '任务型', route_to: 'biz-impl', enable: false },
    ],
  },
};
const G = buildGraphModel(projectTopology(T, { kbRoot: '/xkb' }));
const node = (id) => G.nodes.find((n) => n.id === id);
const edge = (s, t) => G.edges.find((e) => e.source === s && e.target === t);

test('图：每 machine 一个 group', () => {
  const ids = G.groups.map((g) => g.id).sort();
  assert.deepEqual(ids, ['machine:m1', 'machine:m2']);
});

test('图：machine 每 state 一个 view 节点，别名重访不折叠', () => {
  assert.ok(node('state:m1/kb-recall'));
  assert.ok(node('state:m1/kb-plan'));
  const rep = node('state:m1/kb-plan-reprise');
  assert.ok(rep, '重访 state 必须是独立 view 节点');
  assert.equal(rep.effectiveNode, 'kb-plan');           // 领域身份指 kb-plan
  assert.notEqual(rep.id, node('state:m1/kb-plan').id);  // 与 kb-plan view 节点不折叠
});

test('图：view 节点带 group/初态/虚拟/kind/闸门标记', () => {
  const init = node('state:m1/kb-recall');
  assert.equal(init.group, 'machine:m1');
  assert.equal(init.isInitial, true);
  assert.equal(init.kind, 'prompt');
  const virt = node('state:m1/ext-sources');
  assert.equal(virt.isVirtual, true);
  const gate = node('state:m2/health');
  assert.equal(gate.gate, true);
  assert.equal(gate.enforce, 'soft');
});

test('图：转移边——next / branch(带 when) / final→terminal', () => {
  assert.equal(edge('state:m1/kb-recall', 'state:m1/ext-sources').type, 'next');
  const br = edge('state:m2/health', 'state:m2/biz-impl');
  assert.equal(br.type, 'branch');
  assert.equal(br.label, '需要外部');
  const bf = edge('state:m2/health', 'terminal:m2');
  assert.equal(bf.label, '够了');
  assert.ok(edge('state:m1/kb-plan-reprise', 'terminal:m1'), 'final 状态连 terminal');
});

test('图：scenario 节点 + 禁用标记', () => {
  assert.ok(node('scenario:feat'));
  assert.equal(node('scenario:off').disabled, true);
  assert.equal(node('scenario:feat').disabled, false);
});

test('图：scenario 路由边按 routeKind——machine初态/node/virtual/skip', () => {
  assert.ok(edge('scenario:tech', 'state:m1/kb-recall'), 'machine → 初态 view 节点');
  assert.ok(edge('scenario:feat', 'node:biz-impl'), 'node → 独立领域节点');
  assert.ok(edge('scenario:cmp', 'virtual:ext-sources'), 'virtual → 独立虚拟节点');
  assert.ok(edge('scenario:mech', 'skip'), 'skip → skip 哨兵');
});

test('bin args：默认端口 + --port/--open/--host/manifest/help 解析', () => {
  assert.equal(parseArgs([]).port, DEFAULT_PORT);
  assert.equal(parseArgs([]).host, '127.0.0.1');
  assert.equal(parseArgs(['--port', '5555']).port, 5555);
  assert.equal(parseArgs(['--port=6000']).port, 6000);
  assert.equal(parseArgs(['--open']).open, true);
  assert.equal(parseArgs(['--host', '0.0.0.0']).host, '0.0.0.0');
  assert.equal(parseArgs(['--x-kb-plugin-manifest']).manifest, true);
  assert.equal(parseArgs(['--help']).help, true);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
