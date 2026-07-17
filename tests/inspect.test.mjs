#!/usr/bin/env node
/**
 * @file inspect.test.mjs — 拓扑投影导出：纯函数 projectTopology（注入式确定性）+ IO 包装 inspectTopology（真载）。
 * 用法: node tests/inspect.test.mjs （或 pnpm run test:inspect）
 */
import assert from 'node:assert/strict';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { projectTopology, inspectTopology } from '../lib/inspect.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const kbRoot = resolve(__dirname, '..');

let pass = 0;
let fail = 0;
const test = (n, fn) => {
  try { fn(); pass++; console.log(`OK   ${n}`); }
  catch (e) { fail++; console.log(`FAIL ${n}: ${e.message}`); }
};

// ── 构造 fixture：四 kind / 别名重访 / 分支带 when / 虚拟 hop / 各 routeKind / 禁用 / 短路 ──
const T = {
  version: 2,
  skills: { 'kb-recall': { sub_modes: ['a'], entry_signals: ['进入边界'] } },
  cli: {
    router: 'kb-routing',
    enable: true,
    nodes: {
      'kb-recall': { kind: 'prompt', path: 'skills-def/skills/kb-recall/SKILLS.md' },
      'biz-impl': { kind: 'prompt', payload: '业务实现步…', args: { domain: 'x' } },
      'health': { kind: 'script', run: 'node check.mjs', gate: true, enforce: 'soft' },
      'ext-skill': { kind: 'skill', ref: 'ext-skill' },
    },
    flow: {
      machines: [
        { id: 'm1', name: '机器一', initial: 'kb-recall', states: {
          'kb-recall': { next: 'ext-sources' },
          'ext-sources': { next: 'kb-plan' },           // 虚拟 hop（无 node 定义）
          'kb-plan': { next: 'kb-plan-reprise' },
          'kb-plan-reprise': { node: 'kb-plan', final: true },   // 别名重访 → effectiveNode=kb-plan≠key
        } },
        { id: 'm2', name: '分支机', initial: 'health', states: {
          'health': { branches: [ { when: '需要外部', next: 'biz-impl' }, { when: '够了', final: true } ] },
          'biz-impl': { final: true },
        } },
      ],
    },
    scenarios: [
      { id: 'mech', label: '机械', category: '短路型', route_to: 'skip' },
      { id: 'feat', label: '功能', category: '任务型', route_to: 'biz-impl' },      // node
      { id: 'tech', label: '选型', category: '任务型', route_to: 'm1' },            // machine
      { id: 'cmp', label: '对比', category: '感知型', route_to: 'ext-sources' },     // virtual
      { id: 'off', label: '关掉', category: '任务型', route_to: 'biz-impl', enable: false }, // disabled
    ],
  },
};
const baseIds = { nodes: new Set(['kb-recall']), machines: new Set(), scenarios: new Set(['mech']) };
const P = projectTopology(T, { baseIds, kbRoot: '/xkb' });

test('投影：enabled 反映 cli.enable', () => {
  assert.equal(P.enabled, true);
});

test('投影 nodes：四 kind 字段齐 + resolvedPath + entrySignals(取自 skills 层)', () => {
  const by = Object.fromEntries(P.nodes.map((n) => [n.id, n]));
  assert.equal(by['biz-impl'].kind, 'prompt');
  assert.equal(by['biz-impl'].payload, '业务实现步…');
  assert.deepEqual(by['biz-impl'].args, { domain: 'x' });
  assert.equal(by['kb-recall'].path, 'skills-def/skills/kb-recall/SKILLS.md');
  assert.equal(by['kb-recall'].resolvedPath, resolve('/xkb', 'skills-def/skills/kb-recall/SKILLS.md'));
  assert.deepEqual(by['kb-recall'].entrySignals, ['进入边界']);
  assert.equal(by['health'].kind, 'script');
  assert.equal(by['health'].gate, true);
  assert.equal(by['health'].enforce, 'soft');
  assert.equal(by['ext-skill'].ref, 'ext-skill');
});

test('投影 machines：原始 states 不线性化、effectiveNode/isVirtual、别名重访不折叠、分支带 when', () => {
  const m1 = P.machines.find((m) => m.id === 'm1');
  assert.deepEqual(Object.keys(m1.states).sort(), ['ext-sources', 'kb-plan', 'kb-plan-reprise', 'kb-recall']);
  assert.equal(m1.states['ext-sources'].isVirtual, true);
  assert.equal(m1.states['ext-sources'].effectiveNode, 'ext-sources');
  assert.equal(m1.states['ext-sources'].next, 'kb-plan');
  assert.equal(m1.states['kb-recall'].isVirtual, false);
  // 别名 state：key=kb-plan-reprise 独立存在（不折叠），effectiveNode 指 kb-plan
  assert.equal(m1.states['kb-plan-reprise'].effectiveNode, 'kb-plan');
  assert.equal(m1.states['kb-plan-reprise'].final, true);
  const m2 = P.machines.find((m) => m.id === 'm2');
  assert.deepEqual(m2.states['health'].branches, [
    { when: '需要外部', next: 'biz-impl' }, { when: '够了', final: true },
  ]);
});

test('投影 scenarios：routeKind 分类 + 禁用标记', () => {
  const by = Object.fromEntries(P.scenarios.map((s) => [s.id, s]));
  assert.equal(by['mech'].routeKind, 'skip');
  assert.equal(by['feat'].routeKind, 'node');
  assert.equal(by['tech'].routeKind, 'machine');
  assert.equal(by['cmp'].routeKind, 'virtual');
  assert.equal(by['off'].enabled, false);
  assert.equal(by['feat'].enabled, true);
});

test('投影 virtualNodes：含 ext-sources、不含 router', () => {
  const ids = P.virtualNodes.map((v) => v.id);
  assert.ok(ids.includes('ext-sources'));
  assert.ok(!ids.includes('kb-routing'));
});

test('投影 l0：短路型场景', () => {
  assert.deepEqual(P.l0, [{ id: 'mech', label: '机械' }]);
});

test('投影 diagnostics：合法拓扑 → 空', () => {
  assert.deepEqual(P.diagnostics, []);
});

test('投影 origins：base 集判 base/local', () => {
  const by = Object.fromEntries(P.nodes.map((n) => [n.id, n]));
  assert.equal(by['kb-recall'].origin, 'base');
  assert.equal(by['biz-impl'].origin, 'local');
});

// ── IO 包装：真载本仓 base/example ──
test('inspectTopology：真载本仓拓扑 → 合法投影（有 machines/scenarios/nodes）', () => {
  const proj = inspectTopology({ cwd: kbRoot });
  assert.equal(typeof proj.enabled, 'boolean');
  assert.ok(Array.isArray(proj.machines) && proj.machines.length >= 1);
  assert.ok(Array.isArray(proj.scenarios) && proj.scenarios.length >= 1);
  assert.ok(Array.isArray(proj.nodes) && proj.nodes.length >= 1);
  assert.ok('repo' in proj && typeof proj.repo.root === 'string');
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
