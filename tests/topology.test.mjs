#!/usr/bin/env node
/**
 * @file topology.test.mjs — `.kb-topology.example.yaml` 解析 + 对账 + 缺失/畸形回退（确定性）
 * @module skills-def/kb/tests/topology
 *
 * 用法: node tests/topology.test.mjs  （或 pnpm run test:topology）
 */

import assert from 'node:assert/strict';
import { writeFileSync, mkdtempSync, rmSync, readdirSync, statSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import {
  loadTopology,
  parseTopology,
  validateTopologySchema,
  baseTopologyPath,
  exampleTopologyPath,
} from '../cli/lib/kb-topology.mjs';
import { parse as parseYamlRaw } from 'yaml';
import {
  reconcileTopology,
  loadSkillSubModes,
} from '../cli/kb-check-topology.mjs';
import {
  validateTopologyExtended,
  getSpectrumChainIds,
  getL0Ids,
  getRequiredHumanGates,
  MAX_CHAIN_HOPS,
} from '../cli/domain/kb-topology-validate.mjs';
import { readFileSync } from 'node:fs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const kbRoot = resolve(__dirname, '..');
const checkTopologyCli = join(kbRoot, 'cli', 'kb-check-topology.mjs');

let pass = 0;
let fail = 0;
/** @param {string} n @returns {void} */
const ok = (n) => { pass++; console.log(`OK   ${n}`); };
/** @param {string} n @param {Error} e @returns {void} */
const bad = (n, e) => { fail++; console.log(`FAIL ${n}: ${e.message}`); };

// 1. 仓库根拓扑文件可加载且 schema 通过
try {
  const result = loadTopology();
  assert.equal(result.ok, true, result.errors.join('; '));
  assert.equal(Object.keys(result.data.skills).length, 12);
  ok('loadTopology 默认回退加载 .kb-topology.example.yaml schema 通过');
} catch (e) { bad('load repo topology', e); }

// 2. parseTopology 便捷入口
try {
  const data = parseTopology();
  assert.ok(Array.isArray(data.cli.flow.chains) && data.cli.flow.chains.length >= 5);
  ok(`parseTopology 默认回退返回 ${data.cli.flow.chains.length} 条链谱`);
} catch (e) { bad('parseTopology', e); }

// 3. 缺失文件回退：missing 标记 + ok:false
try {
  const missingPath = join(tmpdir(), `kb-topology-missing-${Date.now()}.yaml`);
  const result = loadTopology(missingPath);
  assert.equal(result.ok, false);
  assert.equal(result.missing, true);
  assert.equal(result.data, null);
  ok('loadTopology 缺失文件返回 missing:true');
} catch (e) { bad('missing file', e); }

// 4. 畸形 YAML
try {
  const dir = mkdtempSync(join(tmpdir(), 'kb-topology-malformed-'));
  const badPath = join(dir, 'custom-test-file.yaml');
  writeFileSync(badPath, 'nodes:\n  - [unclosed\n');
  const result = loadTopology(badPath);
  assert.equal(result.ok, false);
  assert.equal(result.malformed, true);
  rmSync(dir, { recursive: true, force: true });
  ok('loadTopology 畸形 YAML 返回 malformed:true');
} catch (e) { bad('malformed yaml', e); }

// 5. schema 校验：单成员 topology 不再因「缺其它成员」报错（成员数不是结构断言范畴，改由 getMemberIds 派生）
try {
  const errors = validateTopologySchema({
    version: 2,
    skills: {
      'kb-recall': {
        kind: 'skill', ref: 'kb-recall',
        responsibility: 'x', io: 'r', constraint_dimension: 'd', entry_signals: [],
      },
    },
    cli: {
      router: 'kb-routing',
      flow: { graph: [], chains: [{ id: 'x', hops: ['a', 'b'] }] },
      scenarios: [{ id: 's', category: '任务型', label: 'test', signal: 'test', signals: ['test'], route_to: 'kb-recall' }],
    },
  });
  assert.ok(!errors.some((e) => e.includes('nodes 缺少节点')));
  assert.equal(errors.length, 0, errors.join('; '));
  ok('validateTopologySchema 不再断言具体 skill 成员必须存在');
} catch (e) { bad('schema missing member', e); }

// 12. human_gates enforce 缺失报错（摊平为 skills.<id>.gates）
try {
  const errors = validateTopologySchema({
    version: 2,
    skills: { worker: { kind: 'script', run: 'echo hi', sub_modes: ['execute'], gates: [{ sub_mode: 'execute' }] } },
    cli: {
      router: 'router',
      flow: { graph: [], chains: [] },
      scenarios: [{ id: 's', category: '任务型', label: 'test', signal: 'test', signals: ['test'], route_to: 'worker' }],
    },
  });
  assert.ok(errors.some((e) => e.includes('enforce')));
  ok('validateTopologySchema human_gates 缺 enforce 报错');
} catch (e) { bad('schema human gates enforce', e); }

// 13. kind:prompt 缺 payload 报错
try {
  const errors = validateTopologySchema({
    version: 2,
    skills: { 'test-prompt': { kind: 'prompt' } },
    cli: {
      router: 'router',
      flow: { graph: [], chains: [] },
      scenarios: [{ id: 's', category: '任务型', label: 'test', signal: 'test', signals: ['test'], route_to: 'test-prompt' }],
    },
  });
  assert.ok(errors.some((e) => e.includes('payload')));
  ok('validateTopologySchema kind:prompt 缺 payload 报错');
} catch (e) { bad('schema prompt missing payload', e); }

// 14. kind:script 缺 run 报错
try {
  const errors = validateTopologySchema({
    version: 2,
    skills: { 'test-script': { kind: 'script', gate: true, enforce: 'soft' } },
    cli: {
      router: 'router',
      flow: { graph: [], chains: [] },
      scenarios: [{ id: 's', category: '任务型', label: 'test', signal: 'test', signals: ['test'], route_to: 'test-script' }],
    },
  });
  assert.ok(errors.some((e) => e.includes('run')));
  ok('validateTopologySchema kind:script 缺 run 报错');
} catch (e) { bad('schema script missing run', e); }

// 15. script gate:true 但无 enforce 报错
try {
  const errors = validateTopologySchema({
    version: 2,
    skills: { 'test-gate': { kind: 'script', run: 'echo hi', gate: true } },
    cli: {
      router: 'router',
      flow: { graph: [], chains: [] },
      scenarios: [{ id: 's', category: '任务型', label: 'test', signal: 'test', signals: ['test'], route_to: 'test-gate' }],
    },
  });
  assert.ok(errors.some((e) => e.includes('enforce')));
  ok('validateTopologySchema gate:true 无 enforce 报错');
} catch (e) { bad('schema gate no enforce', e); }

// 16. enforce 非法值报错
try {
  const errors = validateTopologySchema({
    version: 2,
    skills: { 'test-bad-enforce': { kind: 'script', run: 'echo hi', gate: true, enforce: 'hard' } },
    cli: {
      router: 'router',
      flow: { graph: [], chains: [] },
      scenarios: [{ id: 's', category: '任务型', label: 'test', signal: 'test', signals: ['test'], route_to: 'test-bad-enforce' }],
    },
  });
  assert.ok(errors.some((e) => e.includes('enforce')));
  ok('validateTopologySchema enforce 非法值（hard）报错');
} catch (e) { bad('schema enforce invalid', e); }

// 17. scenario route_to 引用未知节点报错（scenario.chain 字段已废，多跳改由 route_to 指向 cli.flow.chains）
try {
  const errors = validateTopologySchema({
    version: 2,
    skills: { worker: { kind: 'prompt', payload: 'x' } },
    cli: {
      router: 'router',
      flow: { graph: [], chains: [] },
      scenarios: [{ id: 's', category: '任务型', label: 'test', signal: 'test', signals: ['test'], route_to: 'nonexistent-node' }],
    },
  });
  assert.ok(errors.some((e) => e.includes('nonexistent-node')));
  ok('validateTopologySchema scenario route_to 引用未知节点报错');
} catch (e) { bad('schema chain unknown ref', e); }

// 18. 含新 kind 的正例：prompt + script 节点通过校验
try {
  const errors = validateTopologySchema({
    version: 2,
    skills: {
      'my-prompt': { kind: 'prompt', payload: '审查文本' },
      'my-script': { kind: 'script', run: 'node test.js', gate: true, enforce: 'hook' },
    },
    cli: {
      router: 'kb-routing',
      flow: { graph: [], chains: [{ id: 'x', hops: ['my-prompt', 'my-script'] }] },
      scenarios: [{ id: 's', category: '任务型', label: 'test', signal: 'test', signals: ['test'], route_to: 'my-prompt' }],
    },
  });
  assert.equal(errors.length, 0, errors.join('; '));
  ok('validateTopologySchema 新 kind（prompt+script）正例通过');
} catch (e) { bad('schema new kinds positive', e); }

// 7. 对账逻辑：当前仓库文档镜像应一致（对账真相源 = base）
try {
  const topology = parseTopology(baseTopologyPath);
  const readme = readFileSync(join(kbRoot, 'README.md'), 'utf-8');
  const chainsDoc = readFileSync(
    join(kbRoot, 'skills-def', 'kb-routing', 'references', 'routing-topology-and-chains.md'),
    'utf-8',
  );
  const issues = reconcileTopology(topology, {
    readme,
    chainsDoc,
    skillSubModes: loadSkillSubModes(topology),
  });
  assert.deepEqual(issues, [], issues.join('\n'));
  ok('reconcileTopology 当前仓库零漂移');
} catch (e) { bad('reconcile current repo', e); }

// 8. 对账检出：topology 删成员（拓扑缺成员应由 schema/validate 检出，这里只验证对账本身不崩溃）
try {
  const topology = parseTopology(baseTopologyPath);
  const broken = structuredClone(topology);
  // reconcileTopology 的 sub_modes 对账读 skills 双桶（Task 4/5 后 skills 是唯一真相源），
  // 直接删该桶即可模拟「成员已删」。
  delete broken.skills['kb-memory'];
  const issues = reconcileTopology(broken, {
    readme: readFileSync(join(kbRoot, 'README.md'), 'utf-8'),
    chainsDoc: readFileSync(join(kbRoot, 'skills-def', 'kb-routing', 'references', 'routing-topology-and-chains.md'), 'utf-8'),
    skillSubModes: loadSkillSubModes(topology),
  });
  // 成员表已随薄壳化从 SKILL.md 退役，reconcileTopology 不再对 SKILL 成员表；
  // 但子模式对账仍应检出被删成员的 frontmatter 与 topology 不一致。
  assert.ok(issues.some((i) => i.includes('kb-memory')));
  ok('reconcileTopology 检出 topology 删成员');
} catch (e) { bad('reconcile missing member', e); }

// 9. 对账检出：README 场景漂移（替换原 SKILL 假成员用例）
// 成员表已从 SKILL.md 退役，无账可对；README 场景速查表仍与 topology.scenarios 对账。
try {
  const topology = parseTopology(baseTopologyPath);
  const readme = readFileSync(join(kbRoot, 'README.md'), 'utf-8');
  const fakeReadme = readme.replace(
    '| 实现功能 | 任务型 | kb-plan | — | L2 |',
    '| 实现功能 | 任务型 | kb-fake-plan | — | L2 |',
  );
  assert.notEqual(fakeReadme, readme, 'fakeReadme 应被修改');
  const issues = reconcileTopology(topology, {
    readme: fakeReadme,
    chainsDoc: readFileSync(join(kbRoot, 'skills-def', 'kb-routing', 'references', 'routing-topology-and-chains.md'), 'utf-8'),
    skillSubModes: loadSkillSubModes(topology),
  });
  assert.ok(issues.some((i) => i.includes('kb-fake-plan')));
  ok('reconcileTopology 检出 README 场景漂移');
} catch (e) { bad('reconcile readme drift', e); }

// 10. kb-check-topology CLI 全绿
try {
  const r = spawnSync(process.execPath, [checkTopologyCli], { encoding: 'utf-8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  ok('kb-check-topology.mjs CLI exit 0');
} catch (e) { bad('check topology cli', e); }

// 11. 全仓扫描：不存在 "node ...kb-flow.mjs" 直调残留（SKILL.md 薄壳化后，入口统一为 kb-cli flow）
try {
  const r = spawnSync(
    process.execPath,
    [
      '-e',
      `const{readdirSync,statSync,readFileSync}=require('fs');const{join,extname}=require('path');const walk=(d)=>{for(const n of readdirSync(d)){if(n==='node_modules'||n==='.git'||n==='docs')continue;const p=join(d,n);const s=statSync(p);if(s.isDirectory())walk(p);else if(s.isFile()&&/\.(md|mjs|js|json|yaml|yml)$/.test(extname(p))){const c=readFileSync(p,'utf-8');if(/node\s+\S*kb-flow\.mjs/.test(c))throw new Error(p);}}};walk('${kbRoot.replace(/\\/g,'\\\\')}');`,
    ],
    { encoding: 'utf-8', cwd: kbRoot },
  );
  assert.equal(r.status, 0, r.stderr);
  ok('全仓无直调 kb-flow.mjs 残留');
} catch (e) { bad('no kb-flow.mjs direct invocation', e); }

// N. getMemberIds 从 skills 段派生成员集（不再硬编码）
try {
  const { getMemberIds } = await import('../cli/lib/kb-topology.mjs');
  const data = parseTopology(baseTopologyPath);
  const ids = getMemberIds(data);
  assert.deepEqual(ids, Object.keys(data.skills));
  assert.ok(ids.includes('kb-recall') && ids.includes('kb-memory') && !ids.includes('kb-routing'));
  ok(`getMemberIds 派生 ${ids.length} 个成员`);
} catch (e) { bad('getMemberIds', e); }

// N+1. router / virtual_nodes 从配置读取
try {
  const { getRouterId, getVirtualNodes } = await import('../cli/lib/kb-topology.mjs');
  const data = parseTopology(baseTopologyPath);
  assert.equal(getRouterId(data), 'kb-routing');
  assert.ok(getVirtualNodes(data).has('external-sources'));
  assert.ok(getVirtualNodes(data).has('kb-routing'));
  ok('getRouterId / getVirtualNodes 从 topology 配置读取');
} catch (e) { bad('router/virtual config', e); }

// N+4. gates 畸形须返回 schema error，不得抛异常
try {
  const base = {
    version: 2,
    skills: { worker: { kind: 'prompt', payload: 'x', sub_modes: ['review'], gates: 'bad' } },
    cli: {
      router: 'router',
      flow: { graph: [], chains: [] },
      scenarios: [{ id: 'work', category: '任务型', label: '工作', signal: 'work', signals: ['work'], route_to: 'worker' }],
    },
  };
  assert.ok(validateTopologySchema(base).some((e) => e.includes('gates 必须为数组')));
  base.skills.worker.gates = [null, 'bad'];
  assert.ok(validateTopologySchema(base).some((e) => e.includes('gate 必须是对象')));
  ok('validateTopologySchema gates 畸形返回错误而不抛');
} catch (e) { bad('schema malformed gates', e); }

// N+7. 真实 example 双桶数据完整；extends diamond 展开后节点齐全（纯双桶 fixture，无 legacy 镜像）
try {
  const real = loadTopology();
  assert.equal(real.ok, true, real.errors.join('; '));
  assert.ok(real.data.skills);
  const docHealthCheckChain = real.data.cli.flow.chains.find((c) => c.id === 'doc-health-check');
  assert.ok(docHealthCheckChain, 'doc-health-check 应为真实具名链');
  assert.deepEqual(docHealthCheckChain.hops, ['doc-review', 'health-check']);
  const dir = mkdtempSync(join(tmpdir(), 'kb-topology-diamond-'));
  try {
    const root = 'version: 2\nskills:\n  root: { kind: prompt, payload: root }\ncli:\n  router: router\n  flow: { graph: [], chains: [{ id: many-chain, hops: [root, virtual] }] }\n  scenarios:\n    - { id: many, category: 任务型, label: many, signal: many, signals: [many], route_to: many-chain }\n';
    writeFileSync(join(dir, 'root.yaml'), root);
    writeFileSync(join(dir, 'left.yaml'), 'extends: ./root.yaml\nskills:\n  left: { kind: prompt, payload: left }\n');
    writeFileSync(join(dir, 'right.yaml'), 'extends: ./root.yaml\nskills:\n  right: { kind: prompt, payload: right }\n');
    writeFileSync(join(dir, 'leaf.yaml'), 'extends: [./left.yaml, ./right.yaml]\nskills:\n  leaf: { kind: prompt, payload: leaf }\n');
    const diamond = loadTopology(join(dir, 'leaf.yaml'));
    assert.equal(diamond.ok, true, diamond.errors.join('; '));
    assert.deepEqual(Object.keys(diamond.data.skills).sort(), ['leaf', 'left', 'right', 'root']);
    assert.ok(diamond.data.cli.flow.chains.some((c) => c.id === 'many-chain'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
  ok('loadTopology 真实 example 数据完整 + extends diamond 展开节点齐全（双桶）');
} catch (e) { bad('load topology migration expansion', e); }

// N+8. 双桶 schema 子段、flow/gates、短路锁与命名空间矩阵
try {
  const valid = {
    version: 2,
    skills: { worker: { kind: 'prompt', payload: 'x', sub_modes: ['review'], gates: [{ sub_mode: 'review', enforce: 'soft', note: 'x' }] } },
    cli: {
      router: 'router',
      flow: { graph: [{ from: 'router', to: 'skills', kind: 'dispatch' }, { from: 'worker', to: 'virtual', kind: 'handoff' }], chains: [{ id: 'named', hops: ['worker', 'virtual'] }] },
      scenarios: [{ id: 'virtual', category: '任务型', label: '虚拟', signal: 'virtual', signals: ['virtual'], route_to: 'virtual' }],
    },
  };
  assert.deepEqual(validateTopologySchema(valid), []);
  assert.ok(validateTopologySchema({ version: 2, skills: {} }).some((e) => e.includes('cli')));
  assert.ok(validateTopologySchema({ ...valid, cli: { router: 'router', flow: {}, scenarios: [] } }).some((e) => e.includes('flow.graph')));
  assert.ok(validateTopologySchema({ ...valid, cli: { ...valid.cli, scenarios: [{ id: 'bad', category: '短路型', label: 'bad', signals: ['bad'], route_to: 'worker' }] } }).some((e) => e.includes('短路型')));
  assert.ok(validateTopologySchema({ ...valid, cli: { ...valid.cli, scenarios: [{ id: 'bad', category: '任务型', label: 'bad', signal: 'bad', signals: ['bad'], route_to: 'skip' }] } }).some((e) => e.includes('skip')));
  assert.ok(validateTopologySchema({ ...valid, cli: { ...valid.cli, scenarios: [{ id: 'bad', category: '任务型', label: 'bad', signal: 'bad', signals: ['bad'], route_to: 'router' }] } }).some((e) => e.includes('route_to')));
  for (const id of ['router', 'skip', 'skills']) {
    assert.ok(validateTopologySchema({ ...valid, skills: { [id]: { kind: 'prompt', payload: 'x' } } }).some((e) => e.includes('保留 id')));
    assert.ok(validateTopologySchema({ ...valid, cli: { ...valid.cli, flow: { ...valid.cli.flow, chains: [{ id, hops: ['worker', 'virtual'] }] } } }).some((e) => e.includes('保留 id')));
  }
  assert.ok(validateTopologySchema({ ...valid, cli: { ...valid.cli, flow: { ...valid.cli.flow, chains: [{ id: 'worker', hops: ['worker', 'virtual'] }] } } }).some((e) => e.includes('碰撞')));
  assert.ok(validateTopologySchema({ ...valid, cli: { ...valid.cli, flow: { ...valid.cli.flow, chains: [{ id: 'virtual', hops: ['worker', 'virtual'] }] } } }).some((e) => e.includes('直接 hop')));
  ok('validateTopologySchema 覆盖双桶结构、短路与命名空间');
} catch (e) { bad('schema double bucket matrix', e); }

// N+9. 纯双桶 single/list/diamond extends 不得被空 legacy 镜像清空
try {
  const dir = mkdtempSync(join(tmpdir(), 'kb-topology-modern-extends-'));
  try {
    const modern = (id) => `version: 2\nskills:\n  ${id}: { kind: prompt, payload: ${id} }\ncli:\n  router: router\n  flow: { graph: [], chains: [] }\n  scenarios: []\n`;
    writeFileSync(join(dir, 'root.yaml'), modern('root'));
    writeFileSync(join(dir, 'single.yaml'), 'extends: ./root.yaml\nskills:\n  single: { kind: prompt, payload: single }\n');
    writeFileSync(join(dir, 'left.yaml'), 'extends: ./root.yaml\nskills:\n  left: { kind: prompt, payload: left }\n');
    writeFileSync(join(dir, 'right.yaml'), 'extends: ./root.yaml\nskills:\n  right: { kind: prompt, payload: right }\n');
    writeFileSync(join(dir, 'diamond.yaml'), 'extends: [./left.yaml, ./right.yaml]\nskills:\n  leaf: { kind: prompt, payload: leaf }\n');
    const single = loadTopology(join(dir, 'single.yaml'));
    assert.equal(single.ok, true, single.errors.join('; '));
    assert.deepEqual(Object.keys(single.data.skills).sort(), ['root', 'single']);
    assert.equal(single.data.cli.router, 'router');
    assert.deepEqual(single.data.cli.flow, { graph: [], chains: [] });
    assert.deepEqual(single.data.cli.scenarios, []);
    for (const key of ['nodes', 'edges', 'chains', 'scenarios']) assert.equal(key in single.data, false);
    const diamond = loadTopology(join(dir, 'diamond.yaml'));
    assert.equal(diamond.ok, true, diamond.errors.join('; '));
    assert.deepEqual(Object.keys(diamond.data.skills).sort(), ['leaf', 'left', 'right', 'root']);
    assert.equal(diamond.data.cli.router, 'router');
    assert.deepEqual(diamond.data.cli.flow, { graph: [], chains: [] });
    assert.deepEqual(diamond.data.cli.scenarios, []);
  } finally { rmSync(dir, { recursive: true, force: true }); }
  ok('loadTopology 纯双桶 single/list/diamond 不制造 legacy 键');
} catch (e) { bad('modern extends no legacy keys', e); }

// N+11. 路由型 scenario.signal 必须为 trim 后非空字符串
try {
  const fixture = (signal) => ({
    version: 2,
    skills: { worker: { kind: 'prompt', payload: 'x' } },
    cli: { router: 'router', flow: { graph: [], chains: [] }, scenarios: [{ id: 'work', category: '任务型', label: 'work', signal, signals: ['work'], route_to: 'worker' }] },
  });
  for (const signal of ['', '   ', null]) {
    assert.ok(validateTopologySchema(fixture(signal)).some((e) => e.includes('signal 必须为非空字符串')));
  }
  ok('validateTopologySchema 拒绝空白 signal');
} catch (e) { bad('schema blank signal', e); }

// N+12. validateTopologyExtended 迁移后须从 skills/cli 双桶读取（纯 bucket fixture，无 legacy 镜像）
// 覆盖：跳数硬上限、未知 hop 节点、scenario route_to 未知成员、chain id 冲突负例、router 自身作为 route_to 被拒绝。
try {
  const bucketOnly = {
    version: 2,
    skills: {
      'kb-recall': {
        kind: 'skill', ref: 'kb-recall',
        responsibility: 'x', io: 'r', constraint_dimension: 'd', entry_signals: [],
      },
    },
    cli: {
      router: 'kb-routing',
      flow: {
        graph: [{ from: 'kb-routing', to: 'kb-recall', kind: 'dispatch' }],
        chains: [
          { id: 'too-long', hops: new Array(MAX_CHAIN_HOPS + 1).fill('kb-recall') },
          { id: 'too-long', hops: ['kb-recall', 'kb-recall'] }, // 重复 id（冲突负例）
          { id: 'unknown-hop', hops: ['kb-recall', 'kb-nonexistent-skill'] },
        ],
      },
      scenarios: [
        { id: 'bad-route', category: '任务型', label: 'bad', signal: 'bad', signals: ['bad'], route_to: 'kb-nonexistent-skill' },
        { id: 'router-target', category: '任务型', label: '拒绝', signal: 'router-sig', signals: ['router-sig'], route_to: 'kb-routing' },
      ],
    },
  };
  const errors = validateTopologyExtended(bucketOnly);
  assert.ok(errors.some((e) => e.includes('硬上限')), '应从 cli.flow.chains 读出跳数硬上限');
  assert.ok(errors.some((e) => e.includes('未知节点')), '应从 cli.flow.chains 读出未知 hop 节点');
  assert.ok(errors.some((e) => e.includes('bad-route') && e.includes('route_to 未知成员')), '应从 cli.scenarios 读出未知 route_to 成员');
  assert.ok(errors.some((e) => e.includes('id 重复')), 'chain id 冲突负例应被拒绝');
  assert.ok(errors.some((e) => e.includes('router-target') && e.includes('route_to')), 'router 自身作为 route_to 应被拒绝（schema 层）');
  assert.ok(!errors.some((e) => e.includes('route_to 未知成员: kb-routing')), 'extended 层不得对 router 目标重复报未知成员');
  ok('validateTopologyExtended 迁移后从 skills/cli 双桶读取（无 legacy 镜像）');
} catch (e) { bad('validateTopologyExtended bucket-only', e); }

// N+13. getSpectrumChainIds 迁移后从 cli.flow.chains 读取（无 legacy chains 镜像）
try {
  const bucketOnly = {
    cli: {
      flow: {
        chains: [
          { id: 'alpha', source: '链谱 3' },
          { id: 'beta', source: '链谱 1' },
        ],
      },
    },
  };
  const spectrum = getSpectrumChainIds(bucketOnly);
  assert.deepEqual(spectrum, [{ num: 1, id: 'beta' }, { num: 3, id: 'alpha' }]);
  ok('getSpectrumChainIds 迁移后读 cli.flow.chains（排序正确）');
} catch (e) { bad('getSpectrumChainIds bucket-only', e); }

// N+14. getL0Ids 迁移后从 cli.scenarios 过滤短路型（无 legacy l0_short_circuit 镜像）
try {
  const bucketOnly = {
    cli: {
      scenarios: [
        { id: 'mechanical', category: '短路型', route_to: 'skip' },
        { id: 'normal-scenario', category: '任务型', route_to: 'kb-recall' },
        { id: 'duplicate_recall', category: '短路型', route_to: 'skip' },
      ],
    },
  };
  assert.deepEqual(getL0Ids(bucketOnly), ['mechanical', 'duplicate_recall']);
  ok('getL0Ids 迁移后从 cli.scenarios 过滤短路型');
} catch (e) { bad('getL0Ids bucket-only', e); }

// N+15. getRequiredHumanGates 迁移后从 skills.*.gates 摊平，对外接口 {skill,stage} 不变（无 legacy human_gates 镜像）
try {
  const bucketOnly = {
    skills: {
      'kb-curate': {
        kind: 'script', run: 'x',
        gates: [
          { sub_mode: 'propose', enforce: 'soft', note: 'a' },
          { sub_mode: 'execute', enforce: 'soft', note: 'b' },
        ],
      },
      'kb-memory': {
        kind: 'script', run: 'y',
        gates: [{ sub_mode: 'calibrate', enforce: 'soft', note: 'c' }],
      },
      'kb-recall': { kind: 'skill', ref: 'kb-recall' },
    },
  };
  const gates = getRequiredHumanGates(bucketOnly);
  assert.deepEqual(gates, [
    { skill: 'kb-curate', stage: 'propose' },
    { skill: 'kb-curate', stage: 'execute' },
    { skill: 'kb-memory', stage: 'calibrate' },
  ]);
  ok('getRequiredHumanGates 迁移后摊平 skills.*.gates，接口 {skill,stage} 不变');
} catch (e) { bad('getRequiredHumanGates bucket-only', e); }

// N+16. validateTopologyExtended chains hop 合法性须逐链自排除（而非整体禁用 chains 贡献）：
// 虚拟 hop 若只在其它链声明，当前链引用它仍应合法；同时既有单链自证清白负例须继续报错。
try {
  const bucketOnly = {
    version: 2,
    skills: {
      'kb-recall': { kind: 'skill', ref: 'kb-recall', responsibility: 'x', io: 'r', constraint_dimension: 'd', entry_signals: [] },
      'kb-plan': { kind: 'skill', ref: 'kb-plan', responsibility: 'x', io: 'r', constraint_dimension: 'd', entry_signals: [] },
    },
    cli: {
      router: 'kb-routing',
      flow: {
        graph: [],
        chains: [
          // kb-virtualhop 只在此链声明，未注册为 skill、未出现在 graph；chain-2 跨链引用它仍应合法。
          { id: 'chain-1', hops: ['kb-recall', 'kb-virtualhop'] },
          { id: 'chain-2', hops: ['kb-plan', 'kb-virtualhop'] },
          // 对照组：单链自证清白负例（无其它链/graph 声明）仍须报未知节点。
          { id: 'chain-solo-unknown', hops: ['kb-recall', 'kb-nonexistent-skill'] },
        ],
      },
      scenarios: [],
    },
  };
  const errors = validateTopologyExtended(bucketOnly);
  assert.ok(!errors.some((e) => e.includes('chain-2') && e.includes('未知节点')), 'chain-2 跨链引用 chain-1 声明的虚拟 hop 不应报未知节点');
  assert.ok(!errors.some((e) => e.includes('chain-1') && e.includes('未知节点')), 'chain-1 自身声明的虚拟 hop 也不应报未知节点');
  assert.ok(errors.some((e) => e.includes('chain-solo-unknown') && e.includes('未知节点') && e.includes('kb-nonexistent-skill')), '单链自证清白负例仍应报未知节点');
  ok('validateTopologyExtended chains hop 合法性逐链自排除（跨链虚拟 hop 合法，单链自证清白仍报错）');
} catch (e) { bad('validateTopologyExtended chains per-chain self-exclusion', e); }

// N+17. validateTopologyExtended edges from/to 合法性须逐边自排除（不得复用未收窄的整体 virtualSet 自证清白）。
try {
  const bucketOnly = {
    version: 2,
    skills: {
      'kb-recall': { kind: 'skill', ref: 'kb-recall', responsibility: 'x', io: 'r', constraint_dimension: 'd', entry_signals: [] },
      'kb-plan': { kind: 'skill', ref: 'kb-plan', responsibility: 'x', io: 'r', constraint_dimension: 'd', entry_signals: [] },
    },
    cli: {
      router: 'kb-routing',
      flow: {
        // kb-bogus 只出现在这一条 edge 的 to 里，未注册为 skill、未在别处出现：不得被自身这条 edge 收编为「虚拟」。
        graph: [{ from: 'kb-recall', to: 'kb-bogus', kind: 'handoff' }],
        chains: [],
      },
      scenarios: [],
    },
  };
  const errors = validateTopologyExtended(bucketOnly);
  assert.ok(errors.some((e) => e.includes('edges') && e.includes('kb-bogus') && e.includes('未知成员')), 'edge to 陌生端点应报未知成员，不得被自身收编为虚拟节点');
  ok('validateTopologyExtended edges 合法性逐边自排除');
} catch (e) { bad('validateTopologyExtended edges per-edge self-exclusion', e); }

// N+17b. edges 自排除须按内容 key（from|to|kind）而非对象引用比较：两条内容完全相同、
// 指向同一未知端点的重复坏边，不得因「排除单个引用后另一条仍在扫描集里」而互相担保逃过校验。
// （chains 侧按 id 排除已堵住该漏洞的对称场景，edges 侧此前仍靠对象引用排除，留了这个口子。）
try {
  const bucketOnly = {
    version: 2,
    skills: {
      'kb-recall': { kind: 'skill', ref: 'kb-recall', responsibility: 'x', io: 'r', constraint_dimension: 'd', entry_signals: [] },
    },
    cli: {
      router: 'kb-routing',
      flow: {
        // 两条内容完全相同的坏边，均指向未知端点 kb-bogus。
        graph: [
          { from: 'kb-recall', to: 'kb-bogus', kind: 'handoff' },
          { from: 'kb-recall', to: 'kb-bogus', kind: 'handoff' },
        ],
        chains: [],
      },
      scenarios: [],
    },
  };
  const errors = validateTopologyExtended(bucketOnly);
  assert.ok(
    errors.some((e) => e.includes('edges') && e.includes('kb-bogus') && e.includes('未知成员')),
    '重复坏边不得互相担保绕过未知端点校验（自排除须按内容 key 而非对象引用）',
  );
  ok('validateTopologyExtended edges 重复坏边不得互相担保绕过校验');
} catch (e) { bad('validateTopologyExtended edges duplicate bad edges', e); }

// N+18. Task 5 Step3 护栏：直接 parse 原始 .kb-topology.base.yaml / .kb-topology.example.yaml
// （不走 extends 展开），断言末态根键与禁止旧结构残留。
try {
  const rawBase = parseYamlRaw(readFileSync(baseTopologyPath, 'utf-8'));
  assert.deepEqual(Object.keys(rawBase).sort(), ['cli', 'skills', 'version'], 'base 根键须只有 version/skills/cli');
  assert.equal('extends' in rawBase, false, 'base 不得含 extends');

  const rawExample = parseYamlRaw(readFileSync(exampleTopologyPath, 'utf-8'));
  assert.deepEqual(Object.keys(rawExample).sort(), ['cli', 'extends', 'skills'], 'example 根键只额外允许 extends');

  const FORBIDDEN_ROOT_KEYS = ['nodes', 'router', 'render', 'edges', 'chains', 'scenarios', 'l0_short_circuit', 'human_gates', 'virtual_nodes'];
  for (const raw of [rawBase, rawExample]) {
    for (const key of FORBIDDEN_ROOT_KEYS) {
      assert.equal(key in raw, false, `禁止残留旧根键: ${key}`);
    }
  }

  const rawText = readFileSync(baseTopologyPath, 'utf-8') + readFileSync(exampleTopologyPath, 'utf-8');
  assert.ok(!/\bchain:\s*\n/.test(rawText), '禁止残留 scenario.chain 字段');
  assert.ok(!rawText.includes('payload_fields'), '禁止残留 payload_fields');
  assert.ok(!rawText.includes('detection:'), '禁止残留 detection 判据字段');
  assert.ok(!rawText.includes('overridable'), '禁止残留 overridable 字段');
  assert.ok(!rawText.includes('legacy-scenario-'), '禁止残留 legacy-scenario-* 合成链 id');
  ok('原始 base/example YAML 根键仅 version/skills/cli(+extends)，无旧结构残留');
} catch (e) { bad('raw base/example root key shape', e); }

// N+19. 残留扫描：cli/**/*.mjs 与根 .kb-topology*.yaml 禁止残留迁移垫片与旧结构 token。
// 只禁旧结构专属、无歧义的 token——不裸禁 .nodes/.edges/.router/.scenarios 等子串，
// 避免误杀 cli.router / cli.flow.chains / cli.scenarios / skills.*.gates 等合法双桶新词。
// 白名单：本文件自身（含 forbidden token 字面量）与 docs/** 不参与扫描（扫描范围本就只含 cli/ 与根 yaml，天然不覆盖 tests/、docs/）。
try {
  const FORBIDDEN_TOKENS = [
    'upconvertLegacy',
    'DEFAULT_VIRTUAL_NODES',
    'l0_short_circuit',
    'human_gates',
    'payload_fields',
    'virtual_nodes',
    'overridable',
    'detection',
  ];
  /** @param {string} dir @returns {string[]} 递归收集目录下所有 .mjs 文件绝对路径 */
  const collectMjsFiles = (dir) => {
    const out = [];
    for (const name of readdirSync(dir)) {
      if (name === 'node_modules' || name === '.git') continue;
      const p = join(dir, name);
      const stat = statSync(p);
      if (stat.isDirectory()) out.push(...collectMjsFiles(p));
      else if (p.endsWith('.mjs')) out.push(p);
    }
    return out;
  };
  const cliFiles = collectMjsFiles(join(kbRoot, 'cli'));
  const yamlFiles = ['.kb-topology.yaml', '.kb-topology.base.yaml', '.kb-topology.example.yaml']
    .map((n) => join(kbRoot, n))
    .filter((p) => existsSync(p));

  const hits = [];
  for (const file of cliFiles) {
    const content = readFileSync(file, 'utf-8');
    for (const token of FORBIDDEN_TOKENS) {
      if (content.includes(token)) hits.push(`${file}: 残留 token「${token}」`);
    }
    // scenario 内联 chain: 字段的对象/数组字面量形态——`chain:` 紧跟 `[`/`{`。
    // 属性访问 state.chain、标识符值 chain: chainInfo、JSDoc 类型 {chain: any[]} 均不满足此形态，零误报；
    // 而 kb-flow.mjs/kb-topology-chains.mjs/kb-topology-attention.mjs 的合法 state.chain 用法与
    // kb-topology-resolve.mjs 的 chain.hops 展开也不含 `chain:` 紧跟 `[`/`{`，不受影响。
    if (/\bchain:\s*[[{]/.test(content)) hits.push(`${file}: 残留 scenario.chain 内联字面量（chain: [ 或 chain: {）`);
  }
  for (const file of yamlFiles) {
    const content = readFileSync(file, 'utf-8');
    for (const token of FORBIDDEN_TOKENS) {
      if (content.includes(token)) hits.push(`${file}: 残留 token「${token}」`);
    }
    // scenario.chain 单数字段（旧多跳表达）——单数词边界，不误杀复数 cli.flow.chains。
    if (/\bchain:\s*\n/.test(content)) hits.push(`${file}: 残留 scenario.chain 字段（chain:）`);
  }
  assert.deepEqual(hits, [], `发现旧结构残留：\n${hits.join('\n')}`);
  ok(`残留扫描：cli/**/*.mjs（${cliFiles.length} 文件）与根 .kb-topology*.yaml（${yamlFiles.length} 文件）无垫片/旧结构 token 残留`);
} catch (e) { bad('residue scan: no legacy shim tokens', e); }

console.log(`\ntopology test: ${pass} ok, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
