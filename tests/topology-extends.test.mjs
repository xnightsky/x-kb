#!/usr/bin/env node
/* topology-extends.test.mjs — extends 合并/展开纯函数确定性测试（双桶末态，无 legacy 镜像） */
import assert from 'node:assert/strict';
import { mergeTopology, expandExtends } from '../cli/lib/kb-topology-extends.mjs';
import { loadTopology, validateTopologySchema } from '../cli/lib/kb-topology.mjs';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let pass = 0, fail = 0;
const ok = (n) => { pass++; console.log(`OK   ${n}`); };
const bad = (n, e) => { fail++; console.log(`FAIL ${n}: ${e.message}`); };

// 1. skills 桶合并：数组字段去重追加、标量覆盖、新 id 追加
try {
  const base = {
    version: 2,
    skills: { a: { kind: 'skill', ref: 'a', io: 'read-only', entry_signals: ['x', 'y'], sub_modes: ['m1'] } },
    cli: { router: 'kb-routing', flow: { machines: [] }, scenarios: [] },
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

// 2. cli.nodes 同 id kind 跨继承改变 → 报错（kind-lock 现在在节点层，非 skill 配置层）
try {
  const base = {
    version: 2, skills: {},
    cli: { router: 'kb-routing', nodes: { a: { kind: 'skill', ref: 'a' } }, flow: { machines: [] }, scenarios: [] },
  };
  const derived = { cli: { nodes: { a: { kind: 'prompt', payload: 'x' } } } };
  const { errors } = mergeTopology(base, derived);
  assert.ok(errors.some((e) => e.includes('cli.nodes.a') && e.includes('kind')), 'kind 变化治理锁报错');
  ok('cli.nodes kind 变化治理锁');
} catch (e) { bad('cli.nodes kind lock', e); }

// 3. prompt 混合形态（payload + path 并存）：合并本身不报错，由最终 schema 兜底报错（节点层）
try {
  const base = {
    version: 2, skills: {},
    cli: { router: 'kb-routing', nodes: { a: { kind: 'prompt', payload: 'hi' } }, flow: { machines: [] }, scenarios: [] },
  };
  const derived = { cli: { nodes: { a: { kind: 'prompt', path: 'skills-def/a/SKILLS.md' } } } };
  const { data, errors } = mergeTopology(base, derived);
  assert.equal(errors.length, 0, '合并本身不重复实现 schema 校验');
  const schemaErrors = validateTopologySchema(data);
  assert.ok(schemaErrors.some((e) => e.includes('payload') && e.includes('path')), '混合形态由最终 schema 报错');
  ok('prompt 混合形态最终 schema 报错');
} catch (e) { bad('mixed shape schema', e); }

// 4. cli.router 覆盖（标量覆盖，非整体 spread；flow 不被 derived 缺省清空）
try {
  const base = {
    version: 2, skills: {},
    cli: { router: 'kb-routing', flow: { machines: [] }, scenarios: [] },
  };
  const derived = { cli: { router: 'kb-routing-2' } };
  const { data } = mergeTopology(base, derived);
  assert.equal(data.cli.router, 'kb-routing-2', 'router 覆盖');
  assert.deepEqual(data.cli.flow, { machines: [] }, 'flow 未被 derived 缺省清空');
  ok('cli.router 覆盖');
} catch (e) { bad('cli router', e); }

// 6. cli.flow.machines 同 id → states/initial 整体替换
try {
  const base = {
    version: 2, skills: {},
    cli: { router: 'r', flow: { machines: [{ id: 'm1', initial: 'a', states: { a: { next: 'b' }, b: { final: true } } }] }, scenarios: [] },
  };
  const derived = { cli: { flow: { machines: [{ id: 'm1', initial: 'x', states: { x: { final: true } } }] } } };
  const { data } = mergeTopology(base, derived);
  assert.deepEqual(data.cli.flow.machines[0].states, { x: { final: true } }, 'states 整体替换');
  assert.equal(data.cli.flow.machines[0].initial, 'x', 'initial 整体替换');
  ok('cli.flow.machines 同 id 整体替换');
} catch (e) { bad('cli flow machines', e); }

// 6b. cli.flow.machines 新 id 追加合并（非替换）：base m1 + derived 不同 id m2 → 合并后两者并存
try {
  const base = {
    version: 2, skills: {},
    cli: { router: 'r', flow: { machines: [{ id: 'm1', initial: 'a', states: { a: { next: 'b' }, b: { final: true } } }] }, scenarios: [] },
  };
  const derived = { cli: { flow: { machines: [{ id: 'm2', initial: 'x', states: { x: { final: true } } }] } } };
  const { data } = mergeTopology(base, derived);
  assert.deepEqual(data.cli.flow.machines.map((m) => m.id).sort(), ['m1', 'm2'], '新 id 追加，非替换 base 原有 m1');
  ok('cli.flow.machines 新 id 追加合并（base m1 + derived m2 并存）');
} catch (e) { bad('cli flow machines new id append', e); }

// 6c. cli.enable（总闸）经 extends 合并存活——回归：mergeCli 曾只拼 router/flow/scenarios
// 丢掉 enable，致运行时 extends 文件的 cli.enable 被静默清除、enable/disable 动词对其失效。
try {
  const baseNoEnable = { version: 2, skills: {}, cli: { router: 'r', flow: { machines: [] }, scenarios: [] } };
  const d1 = mergeTopology(baseNoEnable, { cli: { enable: true } });
  assert.equal(d1.data.cli.enable, true, '派生 cli.enable:true 经合并存活（不被丢弃）');
  const d2 = mergeTopology(baseNoEnable, { cli: { enable: false } });
  assert.equal(d2.data.cli.enable, false, '派生 cli.enable:false 显式关经合并保留（?? 不误当缺省）');
  const d3 = mergeTopology({ version: 2, skills: {}, cli: { router: 'r', enable: false, flow: { machines: [] }, scenarios: [] } }, { cli: { router: 'r2' } });
  assert.equal(d3.data.cli.enable, false, 'base cli.enable 在派生未覆盖时保留');
  const d4 = mergeTopology(baseNoEnable, { cli: { router: 'r2' } });
  assert.equal('enable' in d4.data.cli, false, '两侧皆无 enable 时不平白加键（默认启用）');
  ok('cli.enable 经 extends 合并存活/覆盖/省略');
} catch (e) { bad('cli enable merge preservation', e); }

// 6d. cli.trace（召回观测开关）经 extends 合并存活——同 cli.enable 教训：mergeCli 须显式保留，
// 否则消费方运行时文件只写 trace.enable:true 会被静默清除、trace-on/off 对其失效。
try {
  const baseNoTrace = { version: 2, skills: {}, cli: { router: 'r', flow: { machines: [] }, scenarios: [] } };
  const d1 = mergeTopology(baseNoTrace, { cli: { trace: { enable: true } } });
  assert.equal(d1.data.cli.trace.enable, true, '派生 cli.trace.enable:true 经合并存活');
  // 子段浅合并：派生只写 enable，仍继承 base 的 path
  const baseWithPath = { version: 2, skills: {}, cli: { router: 'r', trace: { path: '/base/t.jsonl' }, flow: { machines: [] }, scenarios: [] } };
  const d2 = mergeTopology(baseWithPath, { cli: { trace: { enable: true } } });
  assert.equal(d2.data.cli.trace.enable, true, '派生 enable 覆盖');
  assert.equal(d2.data.cli.trace.path, '/base/t.jsonl', '未被派生覆盖的 base trace.path 保留（子段浅合并）');
  const d3 = mergeTopology(baseNoTrace, { cli: { router: 'r2' } });
  assert.equal('trace' in d3.data.cli, false, '两侧皆无 trace 时不平白加键（默认关）');
  ok('cli.trace 经 extends 合并存活/子段浅合并/省略');
} catch (e) { bad('cli trace merge preservation', e); }

// 7. cli.scenarios 同 id → 整项替换
try {
  const base = {
    version: 2, skills: {},
    cli: {
      router: 'r', flow: { machines: [] },
      scenarios: [{ id: 's1', label: 'x', signal: 'a', signals: ['a'], route_to: 'skip' }],
    },
  };
  const derived = { cli: { scenarios: [{ id: 's1', label: 'y', signal: 'b', signals: ['b'], route_to: 'c1' }] } };
  const { data } = mergeTopology(base, derived);
  assert.equal(data.cli.scenarios.length, 1, 's1 整项替换不追加新条目');
  assert.equal(data.cli.scenarios[0].route_to, 'c1', 's1 整项替换');
  ok('cli.scenarios 整项替换');
} catch (e) { bad('cli scenarios', e); }

// 8. skills.<id>.gates：同 sub_mode 任何重声明报错；新 sub_mode 可追加
try {
  const base = {
    version: 2,
    skills: {
      s: {
        kind: 'prompt', payload: 'x', sub_modes: ['p1', 'p2'],
        gates: [{ sub_mode: 'p1', enforce: 'soft', note: 'n1' }],
      },
    },
    cli: { router: 'r', flow: { machines: [] }, scenarios: [] },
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

// 9. skills.gates diamond 幂等豁免：共享祖先声明的 gate 经两条分支合并到同一 sub_mode，内容相同 → 静默 no-op，不报错、不重复
try {
  const dir = mkdtempSync(join(tmpdir(), 'gate-diamond-'));
  const g = 'version: 2\nskills:\n  shared:\n    kind: prompt\n    payload: shared-g\n    gates:\n      - sub_mode: execute\n        enforce: soft\n        note: shared gate from ancestor\ncli:\n  flow:\n    machines: []\n  scenarios: []\n';
  writeFileSync(join(dir, 'g.yaml'), g);
  writeFileSync(join(dir, 'a2.yaml'), "extends: './g.yaml'\nversion: 2\nskills:\n  a:\n    kind: prompt\n    payload: from-a\ncli:\n  flow:\n    machines: []\n  scenarios: []\n");
  writeFileSync(join(dir, 'b2.yaml'), "extends: './g.yaml'\nversion: 2\nskills:\n  b:\n    kind: prompt\n    payload: from-b\ncli:\n  flow:\n    machines: []\n  scenarios: []\n");
  const dia = expandExtends({ extends: ['./a2.yaml', './b2.yaml'] }, dir);
  assert.ok(dia.skills.shared && dia.skills.a && dia.skills.b, 'diamond 合并含共同祖先与两支');
  assert.equal(dia.skills.shared.gates.length, 1, '共享祖先 gate 经两条分支到达，幂等去重不重复');
  assert.equal(dia.skills.shared.gates[0].sub_mode, 'execute', 'sub_mode 保留');
  rmSync(dir, { recursive: true, force: true });
  ok('skills.gates diamond 幂等豁免');
} catch (e) { bad('skills gates diamond idempotent', e); }

// 10. skills.gates 真实冲突仍报错：两条独立分支各自对同一新 sub_mode 声明不同内容的 gate（非共同祖先继承）
try {
  const dir = mkdtempSync(join(tmpdir(), 'gate-conflict-'));
  const gg = 'version: 2\nskills:\n  shared:\n    kind: prompt\n    payload: shared-gg\ncli:\n  flow:\n    machines: []\n  scenarios: []\n';
  writeFileSync(join(dir, 'gg.yaml'), gg);
  writeFileSync(join(dir, 'aa2.yaml'), "extends: './gg.yaml'\nversion: 2\nskills:\n  shared:\n    gates:\n      - sub_mode: review\n        enforce: soft\n        note: n1\ncli:\n  flow:\n    machines: []\n  scenarios: []\n");
  writeFileSync(join(dir, 'bb2.yaml'), "extends: './gg.yaml'\nversion: 2\nskills:\n  shared:\n    gates:\n      - sub_mode: review\n        enforce: hook\n        note: n2\ncli:\n  flow:\n    machines: []\n  scenarios: []\n");
  assert.throws(() => expandExtends({ extends: ['./aa2.yaml', './bb2.yaml'] }, dir), /review/, '同 sub_mode 不同内容仍报治理锁冲突');
  rmSync(dir, { recursive: true, force: true });
  ok('skills.gates 真实冲突仍报错（幂等豁免未放行真冲突）');
} catch (e) { bad('skills gates real conflict', e); }

// 11. expandExtends 端到端：派生 extends base，合并后含 base 节点 + 派生节点；环检测
try {
  const dir = mkdtempSync(join(tmpdir(), 'ext-'));
  writeFileSync(join(dir, 'base.yaml'),
    'version: 2\nskills:\n  a:\n    kind: skill\n    ref: a\n    io: read-only\ncli:\n  flow: { machines: [] }\n  scenarios: []\n');
  const derived = { extends: './base.yaml', skills: { b: { kind: 'prompt', payload: 'hi' } } };
  const expanded = expandExtends(derived, dir);
  assert.ok(expanded.skills.a && expanded.skills.b, '含 base.a 与 derived.b');
  assert.equal(expanded.extends, undefined, '展开后 extends 键被移除');
  // 环检测
  writeFileSync(join(dir, 'loop.yaml'), "extends: './loop.yaml'\nversion: 2\n");
  assert.throws(() => expandExtends({ extends: './loop.yaml' }, dir), /环|depth|上限/, '环或深度报错');
  rmSync(dir, { recursive: true, force: true });
  ok('expandExtends 端到端 + 环检测');
} catch (e) { bad('expandExtends', e); }

// 12. extends 列表：多 base 从左到右折叠（后者覆盖前者），派生再覆盖；diamond 不误判为环
try {
  const dir = mkdtempSync(join(tmpdir(), 'extlist-'));
  const mkBase = (extra) =>
    `version: 2\nskills:\n${extra}cli:\n  flow: { machines: [] }\n  scenarios: []\n`;
  writeFileSync(join(dir, 'a.yaml'), mkBase('  a:\n    kind: prompt\n    payload: from-a\n  shared:\n    kind: prompt\n    payload: a-shared\n'));
  writeFileSync(join(dir, 'b.yaml'), mkBase('  b:\n    kind: prompt\n    payload: from-b\n  shared:\n    kind: prompt\n    payload: b-shared\n'));
  const derived = { extends: ['./a.yaml', './b.yaml'], skills: { c: { kind: 'prompt', payload: 'from-c' } } };
  const expanded = expandExtends(derived, dir);
  assert.ok(expanded.skills.a && expanded.skills.b && expanded.skills.c, '含全部 base 与派生节点');
  assert.equal(expanded.skills.shared.payload, 'b-shared', '列表后者覆盖前者');
  assert.equal(expanded.extends, undefined, '展开后 extends 键被移除');
  // diamond：a、b 都 extends 同一祖先 g，不应误报环
  writeFileSync(join(dir, 'g.yaml'), mkBase('  g:\n    kind: prompt\n    payload: from-g\n'));
  writeFileSync(join(dir, 'a2.yaml'), "extends: './g.yaml'\nversion: 2\nskills:\n  a:\n    kind: prompt\n    payload: a\n");
  writeFileSync(join(dir, 'b2.yaml'), "extends: './g.yaml'\nversion: 2\nskills:\n  b:\n    kind: prompt\n    payload: b\n");
  const dia = expandExtends({ extends: ['./a2.yaml', './b2.yaml'] }, dir);
  assert.ok(dia.skills.g && dia.skills.a && dia.skills.b, 'diamond 合并含共同祖先与两支');
  rmSync(dir, { recursive: true, force: true });
  ok('extends 列表折叠 + diamond');
} catch (e) { bad('extends list', e); }

// 13. loadTopology 展开后过 schema（派生文件本身缺强制段，展开后满足）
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

// 14. version 冲突报错
try {
  const base = { version: 2, skills: {}, cli: { router: 'r', flow: { machines: [] }, scenarios: [] } };
  const { errors } = mergeTopology(base, { version: 3 });
  assert.ok(errors.some((e) => e.includes('version')), 'version 冲突报错');
  ok('version 冲突报错');
} catch (e) { bad('version conflict', e); }

// override 按 when 键合并：同 when 整项替换、新 when 追加、base 独有保留、base 不被污染
try {
  const mkTopo = (staleness) => ({ version: 2, skills: {}, cli: { router: 'kb-routing', nodes: {}, scenarios: [], hook: { injection: { staleness } } } });
  const base = mkTopo({ enabled: false, override: [
    { when: { host: 'claude' }, then: { volumeUnit: 'bytes' } },
    { when: { host: 'claude', model: 'claude-haiku-4-5' }, then: { enabled: true } },
    { when: { host: 'pi' }, then: { enabled: true } },
  ] });
  const derived = mkTopo({ override: [ { when: { host: 'pi' }, then: { armThreshold: 10 } } ] });
  const { data, errors } = mergeTopology(base, derived);
  assert.deepEqual(errors, []);
  const ov = data.cli.hook.injection.staleness.override;
  assert.equal(ov.length, 3, '同 when 替换、其余存活 → 仍三条');
  assert.deepEqual(ov[0].when, { host: 'claude' }, 'claude 存活原位');
  assert.deepEqual(ov[2], { when: { host: 'pi' }, then: { armThreshold: 10 } }, 'pi 整条被派生替换');
  assert.equal(base.cli.hook.injection.staleness.override.length, 3, 'base 未被就地改写');
  assert.deepEqual(base.cli.hook.injection.staleness.override[2], { when: { host: 'pi' }, then: { enabled: true } }, 'base pi 条未被篡改');

  // 新 when 追加末尾
  const d2 = mkTopo({ override: [ { when: { host: 'kimi' }, then: { enabled: false } } ] });
  const ov2 = mergeTopology(base, d2).data.cli.hook.injection.staleness.override;
  assert.equal(ov2.length, 4, '新 when 追加末尾');
  assert.deepEqual(ov2[3].when, { host: 'kimi' });
  ok('extends：override 按 when 键合并（替换/追加/base 不污染）');
} catch (e) { bad('override by-when 合并', e); }

console.log(`\ntopology-extends test: ${pass} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
