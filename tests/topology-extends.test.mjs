#!/usr/bin/env node
/* topology-extends.test.mjs — extends 合并/展开纯函数确定性测试 */
import assert from 'node:assert/strict';
import { mergeTopology, expandExtends } from '../cli/lib/kb-topology-extends.mjs';
import { loadTopology, validateTopologySchema } from '../cli/lib/kb-topology.mjs';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let pass = 0, fail = 0;
const ok = (n) => { pass++; console.log(`OK   ${n}`); };
const bad = (n, e) => { fail++; console.log(`FAIL ${n}: ${e.message}`); };

// 1. nodes：数组字段去重追加、标量覆盖、新 id 追加
try {
  const base = {
    version: 2,
    nodes: { a: { kind: 'skill', ref: 'a', io: 'read-only', entry_signals: ['x', 'y'], sub_modes: ['m1'] } },
    edges: [], chains: [], l0_short_circuit: [], scenarios: [], human_gates: [],
  };
  const derived = {
    nodes: {
      a: { io: 'write-constructive', entry_signals: ['y', 'z'] },
      b: { kind: 'prompt', payload: 'hi' },
    },
  };
  const { data, errors } = mergeTopology(base, derived);
  assert.equal(errors.length, 0, '无错误');
  assert.equal(data.nodes.a.io, 'write-constructive', '标量派生覆盖');
  assert.deepEqual(data.nodes.a.entry_signals, ['x', 'y', 'z'], '数组去重追加');
  assert.deepEqual(data.nodes.a.sub_modes, ['m1'], '派生未提供的数组保留 base');
  assert.equal(data.nodes.b.payload, 'hi', '新 id 追加');
  ok('nodes 合并');
} catch (e) { bad('nodes', e); }

// 2. scenarios：整体覆盖保持位置 + 新增追加末尾
try {
  const base = {
    version: 2, nodes: {}, edges: [], chains: [], l0_short_circuit: [], human_gates: [],
    scenarios: [{ id: 's1', signal: 'a', chain: ['x'] }, { id: 's2', signal: 'b', chain: ['y'] }],
  };
  const derived = { scenarios: [{ id: 's1', signal: 'A2', chain: ['z'] }, { id: 's3', signal: 'c', chain: ['w'] }] };
  const { data } = mergeTopology(base, derived);
  assert.equal(data.scenarios[0].signal, 'A2', 's1 原位整体覆盖');
  assert.equal(data.scenarios.length, 3, 's3 追加');
  assert.equal(data.scenarios[2].id, 's3', '新场景在末尾');
  ok('scenarios 合并');
} catch (e) { bad('scenarios', e); }

// 3. human_gates：overridable:false 被覆盖 → 报错
try {
  const base = {
    version: 2, nodes: {}, edges: [], chains: [], l0_short_circuit: [], scenarios: [],
    human_gates: [{ skill: 'kb-curate', stage: 'execute', overridable: false, enforce: 'soft' }],
  };
  const derived = { human_gates: [{ skill: 'kb-curate', stage: 'execute', enforce: 'hook' }] };
  const { errors } = mergeTopology(base, derived);
  assert.ok(errors.some((e) => e.includes('kb-curate') && e.includes('execute')), '治理锁报错');
  ok('human_gates 治理锁');
} catch (e) { bad('gates', e); }

// 4. chains：hops 整体替换；version 冲突报错
try {
  const base = {
    version: 2, nodes: {}, edges: [], l0_short_circuit: [], scenarios: [], human_gates: [],
    chains: [{ id: 'c1', hops: ['a', 'b'] }],
  };
  const { data } = mergeTopology(base, { chains: [{ id: 'c1', hops: ['x', 'y', 'z'] }] });
  assert.deepEqual(data.chains[0].hops, ['x', 'y', 'z'], 'hops 整体替换');
  const { errors } = mergeTopology(base, { version: 3 });
  assert.ok(errors.some((e) => e.includes('version')), 'version 冲突报错');
  ok('chains + version');
} catch (e) { bad('chains', e); }

// 5. expandExtends 端到端：派生 extends base，合并后含 base 节点 + 派生节点
try {
  const dir = mkdtempSync(join(tmpdir(), 'ext-'));
  writeFileSync(join(dir, 'base.yaml'),
    'version: 2\nnodes:\n  a:\n    kind: skill\n    ref: a\n    io: read-only\nedges: []\nchains: []\nl0_short_circuit: []\nscenarios: []\nhuman_gates: []\n');
  const derived = { extends: './base.yaml', nodes: { b: { kind: 'prompt', payload: 'hi' } } };
  const expanded = expandExtends(derived, dir);
  assert.ok(expanded.nodes.a && expanded.nodes.b, '含 base.a 与 derived.b');
  assert.equal(expanded.extends, undefined, '展开后 extends 键被移除');
  // 环检测
  writeFileSync(join(dir, 'loop.yaml'), "extends: './loop.yaml'\nversion: 2\n");
  assert.throws(() => expandExtends({ extends: './loop.yaml' }, dir), /环|depth|上限/, '环或深度报错');
  rmSync(dir, { recursive: true, force: true });
  ok('expandExtends 端到端 + 环检测');
} catch (e) { bad('expandExtends', e); }

// 5b. extends 列表：多 base 从左到右折叠（后者覆盖前者），派生再覆盖；diamond 不误判为环
try {
  const dir = mkdtempSync(join(tmpdir(), 'extlist-'));
  const mkBase = (extra) =>
    `version: 2\nnodes:\n${extra}edges: []\nchains: []\nl0_short_circuit: []\nscenarios: []\nhuman_gates: []\n`;
  writeFileSync(join(dir, 'a.yaml'), mkBase('  a:\n    kind: prompt\n    payload: from-a\n  shared:\n    kind: prompt\n    payload: a-shared\n'));
  writeFileSync(join(dir, 'b.yaml'), mkBase('  b:\n    kind: prompt\n    payload: from-b\n  shared:\n    kind: prompt\n    payload: b-shared\n'));
  const derived = { extends: ['./a.yaml', './b.yaml'], nodes: { c: { kind: 'prompt', payload: 'from-c' } } };
  const expanded = expandExtends(derived, dir);
  assert.ok(expanded.nodes.a && expanded.nodes.b && expanded.nodes.c, '含全部 base 与派生节点');
  assert.equal(expanded.nodes.shared.payload, 'b-shared', '列表后者覆盖前者');
  assert.equal(expanded.extends, undefined, '展开后 extends 键被移除');
  // diamond：a、b 都 extends 同一祖先 g，不应误报环
  writeFileSync(join(dir, 'g.yaml'), mkBase('  g:\n    kind: prompt\n    payload: from-g\n'));
  writeFileSync(join(dir, 'a2.yaml'), "extends: './g.yaml'\nversion: 2\nnodes:\n  a:\n    kind: prompt\n    payload: a\n");
  writeFileSync(join(dir, 'b2.yaml'), "extends: './g.yaml'\nversion: 2\nnodes:\n  b:\n    kind: prompt\n    payload: b\n");
  const dia = expandExtends({ extends: ['./a2.yaml', './b2.yaml'] }, dir);
  assert.ok(dia.nodes.g && dia.nodes.a && dia.nodes.b, 'diamond 合并含共同祖先与两支');
  rmSync(dir, { recursive: true, force: true });
  ok('extends 列表折叠 + diamond');
} catch (e) { bad('extends list', e); }

// 6. loadTopology 展开后过 schema（派生文件本身缺强制段，展开后满足）
try {
  const dir = mkdtempSync(join(tmpdir(), 'load-'));
  const realBase = readFileSync('.kb-topology.base.yaml', 'utf-8');
  writeFileSync(join(dir, 'base.yaml'), realBase);
  writeFileSync(join(dir, 'derived.yaml'), "extends: './base.yaml'\n");
  const res = loadTopology(join(dir, 'derived.yaml'));
  assert.equal(res.ok, true, `派生展开后过 schema（errors: ${(res.errors || []).join(';')}）`);
  rmSync(dir, { recursive: true, force: true });
  ok('loadTopology 展开后校验');
} catch (e) { bad('loadTopology', e); }

// 7. router（标量覆盖）+ virtual_nodes（数组去重追加）
try {
  const base = {
    version: 2, nodes: {}, edges: [], chains: [], l0_short_circuit: [], scenarios: [], human_gates: [],
    router: 'kb-routing', virtual_nodes: ['persist', 'external-sources'],
  };
  const derived = { router: 'kb-routing-2', virtual_nodes: ['persist', 'new-virtual'] };
  const { data } = mergeTopology(base, derived);
  assert.equal(data.router, 'kb-routing-2', '派生覆盖 router 标量');
  assert.deepEqual(data.virtual_nodes, ['persist', 'external-sources', 'new-virtual'], 'virtual_nodes 去重追加');
  ok('router 覆盖 + virtual_nodes 去重追加');
} catch (e) { bad('router/virtual_nodes merge', e); }

// 8. skills 桶（新结构）：数组字段去重追加、标量覆盖、新 id 追加
try {
  const base = {
    version: 2,
    skills: { a: { kind: 'skill', ref: 'a', io: 'read-only', entry_signals: ['x', 'y'], sub_modes: ['m1'] } },
    cli: { router: 'kb-routing', flow: { graph: [], chains: [] }, scenarios: [] },
  };
  const derived = {
    skills: {
      a: { io: 'write-constructive', entry_signals: ['y', 'z'] },
      b: { kind: 'prompt', payload: 'hi' },
    },
  };
  const { data, errors } = mergeTopology(base, derived);
  assert.equal(errors.length, 0, '无错误');
  assert.equal(data.skills.a.io, 'write-constructive', '标量派生覆盖');
  assert.deepEqual(data.skills.a.entry_signals, ['x', 'y', 'z'], '数组去重追加');
  assert.deepEqual(data.skills.a.sub_modes, ['m1'], '派生未提供的数组字段保留 base');
  assert.equal(data.skills.b.payload, 'hi', '新 id 追加');
  ok('skills 桶合并');
} catch (e) { bad('skills bucket', e); }

// 9. skills 同 id kind 跨继承改变 → 报错
try {
  const base = {
    version: 2,
    skills: { a: { kind: 'skill', ref: 'a', io: 'read-only' } },
    cli: { router: 'kb-routing', flow: { graph: [], chains: [] }, scenarios: [] },
  };
  const derived = { skills: { a: { kind: 'prompt', payload: 'x' } } };
  const { errors } = mergeTopology(base, derived);
  assert.ok(errors.some((e) => e.includes('skills.a') && e.includes('kind')), 'kind 变化治理锁报错');
  ok('skills kind 变化治理锁');
} catch (e) { bad('skills kind lock', e); }

// 10. prompt 混合形态（payload + path 并存）：合并本身不报错，由最终 schema 兜底报错
try {
  const base = {
    version: 2,
    skills: { a: { kind: 'prompt', payload: 'hi' } },
    cli: { router: 'kb-routing', flow: { graph: [], chains: [] }, scenarios: [] },
  };
  const derived = { skills: { a: { kind: 'prompt', path: 'skills-def/a/SKILLS.md' } } };
  const { data, errors } = mergeTopology(base, derived);
  assert.equal(errors.length, 0, '合并本身不重复实现 schema 校验');
  const schemaErrors = validateTopologySchema(data);
  assert.ok(schemaErrors.some((e) => e.includes('payload') && e.includes('path')), '混合形态由最终 schema 报错');
  ok('prompt 混合形态最终 schema 报错');
} catch (e) { bad('mixed shape schema', e); }

// 11. cli.router / cli.render 覆盖（标量/对象覆盖，非整体 spread）
try {
  const base = {
    version: 2, skills: {},
    cli: { router: 'kb-routing', render: { output_dir: 'a/b' }, flow: { graph: [], chains: [] }, scenarios: [] },
  };
  const derived = { cli: { router: 'kb-routing-2', render: { output_dir: 'c/d' } } };
  const { data } = mergeTopology(base, derived);
  assert.equal(data.cli.router, 'kb-routing-2', 'router 覆盖');
  assert.equal(data.cli.render.output_dir, 'c/d', 'render 覆盖');
  assert.deepEqual(data.cli.flow, { graph: [], chains: [] }, 'flow 未被 derived 缺省清空');
  ok('cli.router/render 覆盖');
} catch (e) { bad('cli router/render', e); }

// 12. cli.flow.graph 去重（同 from|to|kind 去重，新增追加）
try {
  const base = {
    version: 2, skills: {},
    cli: { router: 'r', flow: { graph: [{ from: 'a', to: 'b', kind: 'handoff' }], chains: [] }, scenarios: [] },
  };
  const derived = { cli: { flow: { graph: [{ from: 'a', to: 'b', kind: 'handoff' }, { from: 'c', to: 'd', kind: 'dispatch' }] } } };
  const { data } = mergeTopology(base, derived);
  assert.equal(data.cli.flow.graph.length, 2, '同边去重，新边追加');
  ok('cli.flow.graph 去重');
} catch (e) { bad('cli flow graph', e); }

// 13. cli.flow.chains 同 id → hops 整体替换
try {
  const base = {
    version: 2, skills: {},
    cli: { router: 'r', flow: { graph: [], chains: [{ id: 'c1', hops: ['a', 'b'] }] }, scenarios: [] },
  };
  const derived = { cli: { flow: { chains: [{ id: 'c1', hops: ['x', 'y', 'z'] }] } } };
  const { data } = mergeTopology(base, derived);
  assert.deepEqual(data.cli.flow.chains[0].hops, ['x', 'y', 'z'], 'hops 整体替换');
  ok('cli.flow.chains hops 替换');
} catch (e) { bad('cli flow chains', e); }

// 14. cli.scenarios 同 id → 整项替换
try {
  const base = {
    version: 2, skills: {},
    cli: {
      router: 'r', flow: { graph: [], chains: [] },
      scenarios: [{ id: 's1', label: 'x', signal: 'a', signals: ['a'], route_to: 'skip' }],
    },
  };
  const derived = { cli: { scenarios: [{ id: 's1', label: 'y', signal: 'b', signals: ['b'], route_to: 'c1' }] } };
  const { data } = mergeTopology(base, derived);
  assert.equal(data.cli.scenarios.length, 1, 's1 整项替换不追加新条目');
  assert.equal(data.cli.scenarios[0].route_to, 'c1', 's1 整项替换');
  ok('cli.scenarios 整项替换');
} catch (e) { bad('cli scenarios', e); }

// 15. skills.<id>.gates（新结构）：同 sub_mode 任何重声明报错；新 sub_mode 可追加
try {
  const base = {
    version: 2,
    skills: {
      s: {
        kind: 'prompt', payload: 'x', sub_modes: ['p1', 'p2'],
        gates: [{ sub_mode: 'p1', enforce: 'soft', note: 'n1' }],
      },
    },
    cli: { router: 'r', flow: { graph: [], chains: [] }, scenarios: [] },
  };
  const derivedRedeclare = { skills: { s: { gates: [{ sub_mode: 'p1', enforce: 'hook', note: 'n2' }] } } };
  const { errors: e1 } = mergeTopology(base, derivedRedeclare);
  assert.ok(e1.some((e) => e.includes('p1')), '同 sub_mode 重声明报错（即便只改 note/enforce）');

  const derivedNew = { skills: { s: { gates: [{ sub_mode: 'p2', enforce: 'soft', note: 'n3' }] } } };
  const { data, errors: e2 } = mergeTopology(base, derivedNew);
  assert.equal(e2.length, 0, '新 sub_mode 追加无错误');
  assert.equal(data.skills.s.gates.length, 2, '新 gate 追加成功');
  assert.ok(data.skills.s.gates.some((g) => g.sub_mode === 'p1'), 'base 原 gate 保留');
  ok('skills.gates 治理锁（按 sub_mode）');
} catch (e) { bad('skills gates lock', e); }

// 16. skills.gates diamond 幂等豁免：共享祖先声明的 gate 经两条分支合并到同一 sub_mode，内容相同 → 静默 no-op，不报错、不重复
try {
  const dir = mkdtempSync(join(tmpdir(), 'gate-diamond-'));
  const g = 'version: 2\nskills:\n  shared:\n    kind: prompt\n    payload: shared-g\n    gates:\n      - sub_mode: execute\n        enforce: soft\n        note: shared gate from ancestor\ncli:\n  flow:\n    graph: []\n    chains: []\n  scenarios: []\n';
  writeFileSync(join(dir, 'g.yaml'), g);
  writeFileSync(join(dir, 'a2.yaml'), "extends: './g.yaml'\nversion: 2\nskills:\n  a:\n    kind: prompt\n    payload: from-a\ncli:\n  flow:\n    graph: []\n    chains: []\n  scenarios: []\n");
  writeFileSync(join(dir, 'b2.yaml'), "extends: './g.yaml'\nversion: 2\nskills:\n  b:\n    kind: prompt\n    payload: from-b\ncli:\n  flow:\n    graph: []\n    chains: []\n  scenarios: []\n");
  const dia = expandExtends({ extends: ['./a2.yaml', './b2.yaml'] }, dir);
  assert.ok(dia.skills.shared && dia.skills.a && dia.skills.b, 'diamond 合并含共同祖先与两支');
  assert.equal(dia.skills.shared.gates.length, 1, '共享祖先 gate 经两条分支到达，幂等去重不重复');
  assert.equal(dia.skills.shared.gates[0].sub_mode, 'execute', 'sub_mode 保留');
  rmSync(dir, { recursive: true, force: true });
  ok('skills.gates diamond 幂等豁免');
} catch (e) { bad('skills gates diamond idempotent', e); }

// 17. skills.gates 真实冲突仍报错：两条独立分支各自对同一新 sub_mode 声明不同内容的 gate（非共同祖先继承）
try {
  const dir = mkdtempSync(join(tmpdir(), 'gate-conflict-'));
  const gg = 'version: 2\nskills:\n  shared:\n    kind: prompt\n    payload: shared-gg\ncli:\n  flow:\n    graph: []\n    chains: []\n  scenarios: []\n';
  writeFileSync(join(dir, 'gg.yaml'), gg);
  writeFileSync(join(dir, 'aa2.yaml'), "extends: './gg.yaml'\nversion: 2\nskills:\n  shared:\n    gates:\n      - sub_mode: review\n        enforce: soft\n        note: n1\ncli:\n  flow:\n    graph: []\n    chains: []\n  scenarios: []\n");
  writeFileSync(join(dir, 'bb2.yaml'), "extends: './gg.yaml'\nversion: 2\nskills:\n  shared:\n    gates:\n      - sub_mode: review\n        enforce: hook\n        note: n2\ncli:\n  flow:\n    graph: []\n    chains: []\n  scenarios: []\n");
  assert.throws(() => expandExtends({ extends: ['./aa2.yaml', './bb2.yaml'] }, dir), /review/, '同 sub_mode 不同内容仍报治理锁冲突');
  rmSync(dir, { recursive: true, force: true });
  ok('skills.gates 真实冲突仍报错（幂等豁免未放行真冲突）');
} catch (e) { bad('skills gates real conflict', e); }

console.log(`\ntopology-extends test: ${pass} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
