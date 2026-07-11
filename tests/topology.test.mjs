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
    nodes: {
      'kb-recall': {
        kind: 'skill', ref: 'kb-recall',
        responsibility: 'x', io: 'r', constraint_dimension: 'd', entry_signals: [],
      },
    },
    edges: [],
    chains: [{ id: 'x', hops: ['a', 'b'] }],
    l0_short_circuit: [],
    scenarios: [{ id: 's', signal: 'test', chain: ['kb-recall'] }],
    human_gates: [{ skill: 'kb-curate', stage: 'execute', overridable: false, enforce: 'soft' }],
  });
  assert.ok(!errors.some((e) => e.includes('nodes 缺少节点')));
  assert.equal(errors.length, 0, errors.join('; '));
  ok('validateTopologySchema 不再断言具体 skill 成员必须存在');
} catch (e) { bad('schema missing member', e); }

// 6. human_gates overridable 必须为 false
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
    human_gates: [{ skill: 'kb-curate', stage: 'execute', overridable: true, enforce: 'soft' }],
  });
  assert.ok(errors.some((e) => e.includes('overridable: false')));
  ok('validateTopologySchema 闸门 overridable 必须为 false');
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
    nodes: Object.fromEntries([...MEMBER_IDS.map((id) => [id, {
      kind: 'skill', ref: id,
      responsibility: 'x', io: 'r', constraint_dimension: 'd', entry_signals: [],
    }]), ['my-prompt', { kind: 'prompt', payload: '审查文本' }],
      ['my-script', { kind: 'script', run: 'node test.js', gate: true, enforce: 'hook' }],
    ]),
    edges: [],
    chains: [{ id: 'x', hops: ['a', 'b'] }],
    l0_short_circuit: [{ id: 'mechanical' }],
    scenarios: [{ id: 's', signal: 'test', chain: ['my-prompt', 'my-script'] }],
    human_gates: [{ skill: 'kb-curate', stage: 'execute', overridable: false, enforce: 'soft' }],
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

console.log(`\ntopology test: ${pass} ok, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
