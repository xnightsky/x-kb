#!/usr/bin/env node
/**
 * @file topology.test.mjs — `.kb-topology.example.yaml` 解析 + 对账 + 缺失/畸形回退（确定性）
 * @module skills-def/kb/tests/topology
 *
 * 用法: node tests/topology.test.mjs  （或 pnpm run test:topology）
 */

import assert from 'node:assert/strict';
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import {
  loadTopology,
  parseTopology,
  validateTopologySchema,
  getMemberIds,
  upconvertLegacy,
  topologyPath,
  baseTopologyPath,
} from '../cli/lib/kb-topology.mjs';
import {
  reconcileTopology,
  loadSkillSubModes,
} from '../cli/kb-check-topology.mjs';
import { readFileSync } from 'node:fs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const kbRoot = resolve(__dirname, '..');
const checkTopologyCli = join(kbRoot, 'cli', 'kb-check-topology.mjs');

// 成员 id 列表已不再硬编码导出；测试 fixture 里仍需要一份现成列表来批量拼装 nodes，
// 改从 getMemberIds(data) 派生（唯一真相源 = base topology 的 nodes 段）。
const MEMBER_IDS = getMemberIds(parseTopology(baseTopologyPath));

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
  assert.equal(Object.keys(result.data.nodes).length, 12);
  ok('loadTopology 默认回退加载 .kb-topology.example.yaml schema 通过');
} catch (e) { bad('load repo topology', e); }

// 2. parseTopology 便捷入口
try {
  const data = parseTopology();
  assert.ok(Array.isArray(data.chains) && data.chains.length >= 5);
  ok(`parseTopology 默认回退返回 ${data.chains.length} 条链谱`);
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
    router: 'kb-routing',
    nodes: {
      'kb-recall': {
        kind: 'skill', ref: 'kb-recall',
        responsibility: 'x', io: 'r', constraint_dimension: 'd', entry_signals: [],
      },
    },
    edges: [],
    chains: [{ id: 'x', hops: ['a', 'b'] }],
    l0_short_circuit: [],
    scenarios: [{ id: 's', category: '任务型', label: 'test', signal: 'test', signals: ['test'], chain: ['kb-recall'] }],
    human_gates: [],
  });
  assert.ok(!errors.some((e) => e.includes('nodes 缺少节点')));
  assert.equal(errors.length, 0, errors.join('; '));
  ok('validateTopologySchema 不再断言具体 skill 成员必须存在');
} catch (e) { bad('schema missing member', e); }

// 6. human_gates 迁移时只保留 sub_mode / enforce / note
try {
  const converted = upconvertLegacy({
    version: 2,
    nodes: Object.fromEntries(MEMBER_IDS.map((id) => [id, {
      kind: 'skill', ref: id,
      responsibility: 'x', io: 'r', constraint_dimension: 'd', entry_signals: [],
    }])),
    edges: [],
    chains: [{ id: 'x', hops: ['a', 'b'] }],
    l0_short_circuit: [{ id: 'mechanical' }],
    scenarios: [{ id: 's', signal: 'test', chain: ['kb-recall'] }],
    human_gates: [{ skill: 'kb-curate', stage: 'execute', overridable: true, enforce: 'soft' }],
  });
  assert.deepEqual(converted.skills['kb-curate'].gates[0], {
    sub_mode: 'execute', enforce: 'soft', note: undefined,
  });
  ok('upconvertLegacy 闸门只保留末态字段');
} catch (e) { bad('schema human gates', e); }

// 12. human_gates enforce 缺失报错
try {
  const errors = validateTopologySchema({
    version: 2,
    nodes: Object.fromEntries(MEMBER_IDS.map((id) => [id, {
      kind: 'skill', ref: id,
      responsibility: 'x', io: 'r', constraint_dimension: 'd', entry_signals: [],
    }])),
    edges: [],
    chains: [{ id: 'x', hops: ['a', 'b'] }],
    l0_short_circuit: [{ id: 'mechanical' }],
    scenarios: [{ id: 's', signal: 'test', chain: ['kb-recall'] }],
    human_gates: [{ skill: 'kb-curate', stage: 'execute', overridable: false }],
  });
  assert.ok(errors.some((e) => e.includes('enforce')));
  ok('validateTopologySchema human_gates 缺 enforce 报错');
} catch (e) { bad('schema human gates enforce', e); }

// 13. kind:prompt 缺 payload 报错
try {
  const errors = validateTopologySchema({
    version: 2,
    nodes: Object.fromEntries([...MEMBER_IDS.map((id) => [id, {
      kind: 'skill', ref: id,
      responsibility: 'x', io: 'r', constraint_dimension: 'd', entry_signals: [],
    }]), ['test-prompt', { kind: 'prompt' }]]),
    edges: [],
    chains: [{ id: 'x', hops: ['a', 'b'] }],
    l0_short_circuit: [{ id: 'mechanical' }],
    scenarios: [{ id: 's', signal: 'test', chain: ['kb-recall'] }],
    human_gates: [{ skill: 'kb-curate', stage: 'execute', overridable: false, enforce: 'soft' }],
  });
  assert.ok(errors.some((e) => e.includes('payload')));
  ok('validateTopologySchema kind:prompt 缺 payload 报错');
} catch (e) { bad('schema prompt missing payload', e); }

// 14. kind:script 缺 run 报错
try {
  const errors = validateTopologySchema({
    version: 2,
    nodes: Object.fromEntries([...MEMBER_IDS.map((id) => [id, {
      kind: 'skill', ref: id,
      responsibility: 'x', io: 'r', constraint_dimension: 'd', entry_signals: [],
    }]), ['test-script', { kind: 'script', gate: true, enforce: 'soft' }]]),
    edges: [],
    chains: [{ id: 'x', hops: ['a', 'b'] }],
    l0_short_circuit: [{ id: 'mechanical' }],
    scenarios: [{ id: 's', signal: 'test', chain: ['kb-recall'] }],
    human_gates: [{ skill: 'kb-curate', stage: 'execute', overridable: false, enforce: 'soft' }],
  });
  assert.ok(errors.some((e) => e.includes('run')));
  ok('validateTopologySchema kind:script 缺 run 报错');
} catch (e) { bad('schema script missing run', e); }

// 15. script gate:true 但无 enforce 报错
try {
  const errors = validateTopologySchema({
    version: 2,
    nodes: Object.fromEntries([...MEMBER_IDS.map((id) => [id, {
      kind: 'skill', ref: id,
      responsibility: 'x', io: 'r', constraint_dimension: 'd', entry_signals: [],
    }]), ['test-gate', { kind: 'script', run: 'echo hi', gate: true }]]),
    edges: [],
    chains: [{ id: 'x', hops: ['a', 'b'] }],
    l0_short_circuit: [{ id: 'mechanical' }],
    scenarios: [{ id: 's', signal: 'test', chain: ['kb-recall'] }],
    human_gates: [{ skill: 'kb-curate', stage: 'execute', overridable: false, enforce: 'soft' }],
  });
  assert.ok(errors.some((e) => e.includes('enforce')));
  ok('validateTopologySchema gate:true 无 enforce 报错');
} catch (e) { bad('schema gate no enforce', e); }

// 16. enforce 非法值报错
try {
  const errors = validateTopologySchema({
    version: 2,
    nodes: Object.fromEntries([...MEMBER_IDS.map((id) => [id, {
      kind: 'skill', ref: id,
      responsibility: 'x', io: 'r', constraint_dimension: 'd', entry_signals: [],
    }]), ['test-bad-enforce', { kind: 'script', run: 'echo hi', gate: true, enforce: 'hard' }]]),
    edges: [],
    chains: [{ id: 'x', hops: ['a', 'b'] }],
    l0_short_circuit: [{ id: 'mechanical' }],
    scenarios: [{ id: 's', signal: 'test', chain: ['kb-recall'] }],
    human_gates: [{ skill: 'kb-curate', stage: 'execute', overridable: false, enforce: 'soft' }],
  });
  assert.ok(errors.some((e) => e.includes('enforce')));
  ok('validateTopologySchema enforce 非法值（hard）报错');
} catch (e) { bad('schema enforce invalid', e); }

// 17. chain 引用未知 node 报错
try {
  const errors = validateTopologySchema({
    version: 2,
    nodes: Object.fromEntries([...MEMBER_IDS.map((id) => [id, {
      kind: 'skill', ref: id,
      responsibility: 'x', io: 'r', constraint_dimension: 'd', entry_signals: [],
    }])]),
    edges: [],
    chains: [{ id: 'x', hops: ['a', 'b'] }],
    l0_short_circuit: [{ id: 'mechanical' }],
    scenarios: [{ id: 's', signal: 'test', chain: ['nonexistent-node'] }],
    human_gates: [{ skill: 'kb-curate', stage: 'execute', overridable: false, enforce: 'soft' }],
  });
  assert.ok(errors.some((e) => e.includes('nonexistent-node')));
  ok('validateTopologySchema chain 引用未知节点报错');
} catch (e) { bad('schema chain unknown ref', e); }

// 18. 含新 kind 的正例：prompt + script 节点通过校验
try {
  const errors = validateTopologySchema({
    version: 2,
    router: 'kb-routing',
    nodes: Object.fromEntries([...MEMBER_IDS.map((id) => [id, {
      kind: 'skill', ref: id,
      responsibility: 'x', io: 'r', constraint_dimension: 'd', entry_signals: [],
    }]), ['my-prompt', { kind: 'prompt', payload: '审查文本' }],
      ['my-script', { kind: 'script', run: 'node test.js', gate: true, enforce: 'hook' }],
    ]),
    edges: [],
    chains: [{ id: 'x', hops: ['a', 'b'] }],
    l0_short_circuit: [{ id: 'mechanical', label: '机械', signals: ['move'] }],
    scenarios: [{ id: 's', category: '任务型', label: 'test', signal: 'test', signals: ['test'], chain: ['my-prompt', 'my-script'] }],
    human_gates: [],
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
  delete broken.nodes['kb-memory'];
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

// N. getMemberIds 从 nodes 段派生成员集（不再硬编码）
try {
  const { getMemberIds } = await import('../cli/lib/kb-topology.mjs');
  const data = parseTopology(baseTopologyPath);
  const ids = getMemberIds(data);
  assert.deepEqual(ids, Object.keys(data.nodes));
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

// N+2. legacy 键是迁移期权威源：即使双桶已存在，旧字段变化也须刷新镜像且保持幂等
try {
  const legacy = {
    version: 2,
    nodes: { worker: { kind: 'prompt', payload: 'new' } },
    skills: { worker: { kind: 'prompt', payload: 'stale' } },
    router: 'router',
    edges: [{ from: 'router', to: 'skills', kind: 'dispatch' }],
    chains: [],
    scenarios: [{ id: 'work', category: '任务型', label: '工作', signal: 'work', signals: ['work'], route_to: 'worker', chain: [] }],
    l0_short_circuit: [],
    cli: { router: 'stale', flow: { graph: [], chains: [] }, scenarios: [] },
  };
  const converted = upconvertLegacy(legacy);
  assert.equal(converted.skills.worker.payload, 'new');
  assert.equal(converted.cli.router, 'router');
  assert.deepEqual(upconvertLegacy(converted), converted);
  assert.deepEqual(validateTopologySchema(legacy), []);
  ok('upconvertLegacy 以 legacy 键刷新双桶且幂等');
} catch (e) { bad('upconvert legacy authoritative', e); }

// N+3. 完全不含 legacy 键的纯新结构严格 no-op
try {
  const modern = {
    version: 2,
    skills: { worker: { kind: 'prompt', payload: 'x' } },
    cli: {
      router: 'router',
      flow: { graph: [{ from: 'router', to: 'skills', kind: 'dispatch' }], chains: [] },
      scenarios: [{ id: 'work', category: '任务型', label: '工作', signal: 'work', signals: ['work'], route_to: 'worker' }],
    },
  };
  assert.deepEqual(upconvertLegacy(modern), modern);
  ok('upconvertLegacy 纯新结构 no-op');
} catch (e) { bad('upconvert modern no-op', e); }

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

// N+5. legacy 未声明 router 时不得静默注入默认值
try {
  const converted = upconvertLegacy({ version: 2, edges: [], chains: [], scenarios: [], l0_short_circuit: [] });
  assert.equal(converted.cli.router, undefined);
  assert.ok(validateTopologySchema(converted).some((e) => e.includes('cli.router')));
  ok('upconvertLegacy 不默认 legacy router');
} catch (e) { bad('upconvert missing router', e); }

// N+6. legacy 全字段映射与 scenario.chain 0/1/>1
try {
  const converted = upconvertLegacy({
    version: 2,
    nodes: { worker: { kind: 'prompt', payload: 'x', sub_modes: ['review'] }, second: { kind: 'prompt', payload: 'y' } },
    router: 'router', render: { output_dir: 'out' },
    edges: [{ from: 'router', to: 'skills', kind: 'dispatch', payload_fields: ['input'] }],
    chains: [{ id: 'named', hops: ['worker', 'second'] }],
    scenarios: [
      { id: 'zero', category: '任务型', label: 'zero', signal: 'zero', signals: ['zero'], route_to: 'worker', chain: [] },
      { id: 'one', category: '任务型', label: 'one', signal: 'one', signals: ['one'], chain: ['second'] },
      { id: 'many', category: '任务型', label: 'many', signal: 'many', signals: ['many'], chain: ['worker', 'second'] },
    ],
    l0_short_circuit: [{ id: 'mechanical', label: '机械', signals: ['move'], detection: 'legacy' }],
    human_gates: [{ skill: 'worker', stage: 'review', enforce: 'soft', note: '人批', overridable: false }],
  });
  assert.deepEqual(converted.skills.worker.gates, [{ sub_mode: 'review', enforce: 'soft', note: '人批' }]);
  assert.deepEqual(converted.cli.render, { output_dir: 'out' });
  assert.deepEqual(converted.cli.flow.graph, [{ from: 'router', to: 'skills', kind: 'dispatch' }]);
  assert.ok(converted.cli.flow.chains.some((c) => c.id === 'named'));
  assert.deepEqual(converted.cli.scenarios.slice(0, 3).map((s) => [s.id, s.route_to, 'chain' in s]), [
    ['zero', 'worker', false], ['one', 'second', false], ['many', 'legacy-scenario-many', false],
  ]);
  assert.deepEqual(converted.cli.flow.chains.at(-1), { id: 'legacy-scenario-many', hops: ['worker', 'second'] });
  assert.equal('detection' in converted.cli.scenarios.at(-1), false);
  assert.equal(converted.cli.scenarios.at(-1).route_to, 'skip');
  for (const key of ['nodes', 'router', 'render', 'edges', 'chains', 'scenarios', 'l0_short_circuit', 'human_gates']) {
    assert.ok(key in converted, `upconvert 后应保留 legacy 根键 ${key}`);
  }
  ok('upconvertLegacy 完整映射 legacy 字段与 chain 三态');
} catch (e) { bad('upconvert full mapping', e); }

// N+7. 真实 example、多 base list 与 diamond 展开后双桶和临时链不丢
try {
  const real = loadTopology();
  assert.equal(real.ok, true, real.errors.join('; '));
  assert.ok(real.data.skills);
  assert.deepEqual(
    real.data.cli.flow.chains.find((c) => c.id === 'legacy-scenario-doc-health-check'),
    { id: 'legacy-scenario-doc-health-check', hops: ['doc-review', 'health-check'] },
  );
  const dir = mkdtempSync(join(tmpdir(), 'kb-topology-diamond-'));
  try {
    const root = 'version: 2\nnodes:\n  root: { kind: prompt, payload: root }\nrouter: router\nedges: []\nchains: []\nscenarios:\n  - { id: many, category: 任务型, label: many, signal: many, signals: [many], chain: [root, virtual] }\nl0_short_circuit: []\nhuman_gates: []\n';
    writeFileSync(join(dir, 'root.yaml'), root);
    writeFileSync(join(dir, 'left.yaml'), 'extends: ./root.yaml\nnodes:\n  left: { kind: prompt, payload: left }\n');
    writeFileSync(join(dir, 'right.yaml'), 'extends: ./root.yaml\nnodes:\n  right: { kind: prompt, payload: right }\n');
    writeFileSync(join(dir, 'leaf.yaml'), 'extends: [./left.yaml, ./right.yaml]\nnodes:\n  leaf: { kind: prompt, payload: leaf }\n');
    const diamond = loadTopology(join(dir, 'leaf.yaml'));
    assert.equal(diamond.ok, true, diamond.errors.join('; '));
    assert.deepEqual(Object.keys(diamond.data.skills).sort(), ['leaf', 'left', 'right', 'root']);
    assert.ok(diamond.data.cli.flow.chains.some((c) => c.id === 'legacy-scenario-many'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
  ok('loadTopology 真实 example/list/diamond 保留双桶与临时链');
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

// N+10. legacy scenario 临时链碰撞同 hops 复用、异 hops 使用确定性后缀
try {
  const legacy = (chains) => upconvertLegacy({
    version: 2,
    nodes: { a: { kind: 'prompt', payload: 'a' }, b: { kind: 'prompt', payload: 'b' } },
    router: 'router', edges: [], chains,
    scenarios: [{ id: 'work', category: '任务型', label: 'work', signal: 'work', signals: ['work'], chain: ['a', 'b'] }],
    l0_short_circuit: [], human_gates: [],
  });
  const same = legacy([{ id: 'legacy-scenario-work', hops: ['a', 'b'] }]);
  assert.equal(same.cli.flow.chains.filter((c) => c.id === 'legacy-scenario-work').length, 1);
  assert.equal(same.cli.scenarios[0].route_to, 'legacy-scenario-work');
  const different = legacy([
    { id: 'legacy-scenario-work', hops: ['x', 'y'] },
    { id: 'legacy-scenario-work-2', hops: ['x', 'z'] },
  ]);
  assert.deepEqual(different.cli.flow.chains.at(-1), { id: 'legacy-scenario-work-3', hops: ['a', 'b'] });
  assert.equal(different.cli.scenarios[0].route_to, 'legacy-scenario-work-3');
  ok('upconvertLegacy 临时链碰撞确定性复用或避让');
} catch (e) { bad('legacy temporary chain collision', e); }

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

console.log(`\ntopology test: ${pass} ok, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
