#!/usr/bin/env node
/**
 * @file topology.test.mjs — `.kb-topology.example.yaml` 解析 + 对账 + 缺失/畸形回退（确定性）
 * @module skills-def/kb/tests/topology
 *
 * 用法: node tests/topology.test.mjs  （或 pnpm run test:topology）
 *
 * ★本文件断言的是**仓库源拓扑**（example/base）与默认回退行为，与「调用方指向哪个运行时拓扑」无关。
 *   故下方清掉 X_KB_DIR：该 env 会让 loadTopology() 覆盖到调用方指定的运行时配置目录，
 *   把「默认回退」类断言劫持成假红。清掉后无论调用环境有没有它，本套结果恒定——
 *   `pnpm run check` 不再需要调用方记得补 `X_KB_DIR=` 前缀（该前缀在 Windows cmd 下本就不可用）。
 *
 *   生效原理（别照搬到别处）：ESM import 被 hoist，故此 delete 跑在所有 import **求值之后**；
 *   它仍生效，是因为 `loadTopology()` 经 `resolveTopologyPath()` 在**调用时**读 env。
 *   反例：`kb-topology.mjs` 的模块级 `export const topologyPath = envTopologyOverride() ?? …`
 *   在 import 时就已固化，不受此 delete 影响——依赖那个常量的断言不能靠本手法修。
 */

delete process.env.X_KB_DIR;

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
  isKbEnabled,
  isTraceEnabled,
  getEnabledScenarios,
  exampleFallbackNote,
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
  MAX_MACHINES,
} from '../cli/domain/kb-topology-validate.mjs';
import { getLinearChains } from '../cli/domain/kb-topology-resolve.mjs';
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
  assert.equal(Object.keys(result.data.skills).length, 9);
  assert.equal(Object.keys(result.data.cli.nodes).length, 15);
  ok('loadTopology 默认回退加载 .kb-topology.example.yaml schema 通过（skills 9 配置层 + cli.nodes 15 节点层）');
} catch (e) { bad('load repo topology', e); }

// 2. parseTopology 便捷入口
try {
  const data = parseTopology();
  assert.ok(Array.isArray(data.cli.flow.machines) && data.cli.flow.machines.length >= 5);
  ok(`parseTopology 默认回退返回 ${data.cli.flow.machines.length} 条链谱`);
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
    skills: {},
    cli: {
      router: 'kb-routing',
      nodes: {
        'kb-recall': {
          kind: 'skill', ref: 'kb-recall',
          responsibility: 'x', io: 'r', constraint_dimension: 'd', entry_signals: [],
        },
      },
      flow: { machines: [{ id: 'x', initial: 'a', states: { a: { next: 'b' }, b: { final: true } } }] },
      scenarios: [{ id: 's', category: '任务型', label: 'test', signal: 'test', signals: ['test'], route_to: 'kb-recall' }],
    },
  });
  assert.ok(!errors.some((e) => e.includes('nodes 缺少节点')));
  assert.equal(errors.length, 0, errors.join('; '));
  ok('validateTopologySchema 不再断言具体 node 成员必须存在');
} catch (e) { bad('schema missing member', e); }

// 12. human_gates enforce 缺失报错（摊平为 skills.<id>.gates）
try {
  const errors = validateTopologySchema({
    version: 2,
    skills: { worker: { kind: 'script', run: 'echo hi', sub_modes: ['execute'], gates: [{ sub_mode: 'execute' }] } },
    cli: {
      router: 'router',
      flow: { machines: [] },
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
    skills: {},
    cli: {
      router: 'router',
      nodes: { 'test-prompt': { kind: 'prompt' } },
      flow: { machines: [] },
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
    skills: {},
    cli: {
      router: 'router',
      nodes: { 'test-script': { kind: 'script', gate: true, enforce: 'soft' } },
      flow: { machines: [] },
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
    skills: {},
    cli: {
      router: 'router',
      nodes: { 'test-gate': { kind: 'script', run: 'echo hi', gate: true } },
      flow: { machines: [] },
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
      flow: { machines: [] },
      scenarios: [{ id: 's', category: '任务型', label: 'test', signal: 'test', signals: ['test'], route_to: 'test-bad-enforce' }],
    },
  });
  assert.ok(errors.some((e) => e.includes('enforce')));
  ok('validateTopologySchema enforce 非法值（hard）报错');
} catch (e) { bad('schema enforce invalid', e); }

// 17. scenario route_to 引用未知节点报错（scenario.chain 字段已废，多跳改由 route_to 指向 cli.flow.machines）
try {
  const errors = validateTopologySchema({
    version: 2,
    skills: { worker: { kind: 'prompt', payload: 'x' } },
    cli: {
      router: 'router',
      flow: { machines: [] },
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
    skills: {},
    cli: {
      router: 'kb-routing',
      nodes: {
        'my-prompt': { kind: 'prompt', payload: '审查文本' },
        'my-script': { kind: 'script', run: 'node test.js', gate: true, enforce: 'hook' },
      },
      flow: { machines: [{ id: 'x', initial: 'my-prompt', states: { 'my-prompt': { next: 'my-script' }, 'my-script': { final: true } } }] },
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
    join(kbRoot, 'skills-def', 'skills', 'kb-routing', 'references', 'routing-topology-and-chains.md'),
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
    chainsDoc: readFileSync(join(kbRoot, 'skills-def', 'skills', 'kb-routing', 'references', 'routing-topology-and-chains.md'), 'utf-8'),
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
    '| 实现功能 | 任务型 | kb-plan |',
    '| 实现功能 | 任务型 | kb-fake-plan |',
  );
  assert.notEqual(fakeReadme, readme, 'fakeReadme 应被修改');
  const issues = reconcileTopology(topology, {
    readme: fakeReadme,
    chainsDoc: readFileSync(join(kbRoot, 'skills-def', 'skills', 'kb-routing', 'references', 'routing-topology-and-chains.md'), 'utf-8'),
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

// 11. 全仓扫描：不存在 kb-flow.mjs 的 node 直调残留（SKILL.md 薄壳化后，入口统一为 kb-cli flow）
try {
  const r = spawnSync(
    process.execPath,
    [
      '-e',
      `const{readdirSync,statSync,readFileSync}=require('fs');const{join,extname}=require('path');const walk=(d)=>{for(const n of readdirSync(d)){if(n==='node_modules'||n==='.git'||n==='docs')continue;const p=join(d,n);const s=statSync(p);if(s.isDirectory())walk(p);else if(s.isFile()&&/\\.(md|mjs|js|json|yaml|yml)$/.test(extname(p))){const c=readFileSync(p,'utf-8');if(/node\\s+\\S*kb-flow\\.mjs/.test(c))throw new Error(p);}}};walk('${kbRoot.replace(/\\/g,'\\\\')}');`,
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
      flow: { machines: [] },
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
  const docHealthCheckChain = getLinearChains(real.data).find((c) => c.id === 'doc-health-check');
  assert.ok(docHealthCheckChain, 'doc-health-check 应为真实具名链');
  assert.deepEqual(docHealthCheckChain.hops, ['doc-review', 'health-check']);
  const dir = mkdtempSync(join(tmpdir(), 'kb-topology-diamond-'));
  try {
    const root = 'version: 2\nskills: {}\ncli:\n  router: router\n  nodes: { root: { kind: prompt, payload: root } }\n  flow: { machines: [{ id: many-chain, initial: root, states: { root: { next: virtual }, virtual: { final: true } } }] }\n  scenarios:\n    - { id: many, category: 任务型, label: many, signal: many, signals: [many], route_to: many-chain }\n';
    writeFileSync(join(dir, 'root.yaml'), root);
    writeFileSync(join(dir, 'left.yaml'), 'extends: ./root.yaml\ncli:\n  nodes:\n    left: { kind: prompt, payload: left }\n');
    writeFileSync(join(dir, 'right.yaml'), 'extends: ./root.yaml\ncli:\n  nodes:\n    right: { kind: prompt, payload: right }\n');
    writeFileSync(join(dir, 'leaf.yaml'), 'extends: [./left.yaml, ./right.yaml]\ncli:\n  nodes:\n    leaf: { kind: prompt, payload: leaf }\n');
    const diamond = loadTopology(join(dir, 'leaf.yaml'));
    assert.equal(diamond.ok, true, diamond.errors.join('; '));
    assert.deepEqual(Object.keys(diamond.data.cli.nodes).sort(), ['leaf', 'left', 'right', 'root']);
    assert.ok(diamond.data.cli.flow.machines.some((c) => c.id === 'many-chain'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
  ok('loadTopology 真实 example 数据完整 + extends diamond 展开节点齐全（双桶）');
} catch (e) { bad('load topology migration expansion', e); }

// N+8. 双桶 schema 子段、flow/gates、短路锁与命名空间矩阵
try {
  const valid = {
    version: 2,
    skills: { worker: { sub_modes: ['review'], gates: [{ sub_mode: 'review', enforce: 'soft', note: 'x' }] } },
    cli: {
      router: 'router',
      nodes: { worker: { kind: 'prompt', payload: 'x' } },
      flow: { machines: [{ id: 'named', initial: 'worker', states: { worker: { next: 'virtual' }, virtual: { final: true } } }] },
      scenarios: [{ id: 'virtual', category: '任务型', label: '虚拟', signal: 'virtual', signals: ['virtual'], route_to: 'virtual' }],
    },
  };
  assert.deepEqual(validateTopologySchema(valid), []);
  assert.ok(validateTopologySchema({ version: 2, skills: {} }).some((e) => e.includes('cli')));
  assert.ok(validateTopologySchema({ ...valid, cli: { router: 'router', flow: {}, scenarios: [] } }).some((e) => e.includes('machines')));
  assert.ok(validateTopologySchema({ ...valid, cli: { ...valid.cli, scenarios: [{ id: 'bad', category: '短路型', label: 'bad', signals: ['bad'], route_to: 'worker' }] } }).some((e) => e.includes('短路型')));
  assert.ok(validateTopologySchema({ ...valid, cli: { ...valid.cli, scenarios: [{ id: 'bad', category: '任务型', label: 'bad', signal: 'bad', signals: ['bad'], route_to: 'skip' }] } }).some((e) => e.includes('skip')));
  assert.ok(validateTopologySchema({ ...valid, cli: { ...valid.cli, scenarios: [{ id: 'bad', category: '任务型', label: 'bad', signal: 'bad', signals: ['bad'], route_to: 'router' }] } }).some((e) => e.includes('route_to')));
  for (const id of ['router', 'skip', 'nodes', 'skills']) {
    assert.ok(validateTopologySchema({ ...valid, cli: { ...valid.cli, nodes: { [id]: { kind: 'prompt', payload: 'x' } } } }).some((e) => e.includes('保留 id')));
  }
  ok('validateTopologySchema 覆盖双桶结构、短路与命名空间');
} catch (e) { bad('schema double bucket matrix', e); }

// N+9. 纯双桶 single/list/diamond extends 不得被空 legacy 镜像清空
try {
  const dir = mkdtempSync(join(tmpdir(), 'kb-topology-modern-extends-'));
  try {
    const modern = (id) => `version: 2\nskills: {}\ncli:\n  router: router\n  nodes:\n    ${id}: { kind: prompt, payload: ${id} }\n  flow: { machines: [] }\n  scenarios: []\n`;
    writeFileSync(join(dir, 'root.yaml'), modern('root'));
    writeFileSync(join(dir, 'single.yaml'), 'extends: ./root.yaml\ncli:\n  nodes:\n    single: { kind: prompt, payload: single }\n');
    writeFileSync(join(dir, 'left.yaml'), 'extends: ./root.yaml\ncli:\n  nodes:\n    left: { kind: prompt, payload: left }\n');
    writeFileSync(join(dir, 'right.yaml'), 'extends: ./root.yaml\ncli:\n  nodes:\n    right: { kind: prompt, payload: right }\n');
    writeFileSync(join(dir, 'diamond.yaml'), 'extends: [./left.yaml, ./right.yaml]\ncli:\n  nodes:\n    leaf: { kind: prompt, payload: leaf }\n');
    const single = loadTopology(join(dir, 'single.yaml'));
    assert.equal(single.ok, true, single.errors.join('; '));
    assert.deepEqual(Object.keys(single.data.cli.nodes).sort(), ['root', 'single']);
    assert.equal(single.data.cli.router, 'router');
    assert.deepEqual(single.data.cli.flow, { machines: [] });
    assert.deepEqual(single.data.cli.scenarios, []);
    for (const key of ['nodes', 'edges', 'scenarios']) assert.equal(key in single.data, false);
    const diamond = loadTopology(join(dir, 'diamond.yaml'));
    assert.equal(diamond.ok, true, diamond.errors.join('; '));
    assert.deepEqual(Object.keys(diamond.data.cli.nodes).sort(), ['leaf', 'left', 'right', 'root']);
    assert.equal(diamond.data.cli.router, 'router');
    assert.deepEqual(diamond.data.cli.flow, { machines: [] });
    assert.deepEqual(diamond.data.cli.scenarios, []);
  } finally { rmSync(dir, { recursive: true, force: true }); }
  ok('loadTopology 纯双桶 single/list/diamond 不制造 legacy 键');
} catch (e) { bad('modern extends no legacy keys', e); }


// N+12. validateTopologyExtended 迁移后须从 skills/cli 双桶读取（纯 bucket fixture，无 legacy 镜像）
// 覆盖：scenario route_to 未知成员、router 自身作为 route_to 被拒绝。
// （MAX_CHAIN_HOPS/chain id 冲突/chains 未知 hop 特性已随 chains 整体下线，machine 等价负例见 N+29/N+39。）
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
        machines: [{ id: 'm-basic', initial: 'kb-recall', states: { 'kb-recall': { final: true } } }],
      },
      scenarios: [
        { id: 'bad-route', category: '任务型', label: 'bad', signal: 'bad', signals: ['bad'], route_to: 'kb-nonexistent-skill' },
        { id: 'router-target', category: '任务型', label: '拒绝', signal: 'router-sig', signals: ['router-sig'], route_to: 'kb-routing' },
      ],
    },
  };
  const errors = validateTopologyExtended(bucketOnly);
  assert.ok(errors.some((e) => e.includes('bad-route') && e.includes('route_to 未知成员')), '应从 cli.scenarios 读出未知 route_to 成员');
  assert.ok(errors.some((e) => e.includes('router-target') && e.includes('route_to')), 'router 自身作为 route_to 应被拒绝（schema 层）');
  assert.ok(!errors.some((e) => e.includes('route_to 未知成员: kb-routing')), 'extended 层不得对 router 目标重复报未知成员');
  ok('validateTopologyExtended 迁移后从 skills/cli 双桶读取（无 legacy 镜像）');
} catch (e) { bad('validateTopologyExtended bucket-only', e); }

// N+13. getSpectrumChainIds 迁移后从 cli.flow.machines 的 spectrum 字段读取（无 legacy chains 镜像）
try {
  const bucketOnly = {
    cli: {
      flow: {
        machines: [
          { id: 'alpha', spectrum: 3, initial: 's', states: { s: { final: true } } },
          { id: 'beta', spectrum: 1, initial: 's', states: { s: { final: true } } },
        ],
      },
    },
  };
  const spectrum = getSpectrumChainIds(bucketOnly);
  assert.deepEqual(spectrum, [{ num: 1, id: 'beta' }, { num: 3, id: 'alpha' }]);
  ok('getSpectrumChainIds 迁移后读 cli.flow.machines spectrum 字段（排序正确）');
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

// N+16. validateTopologyExtended machines state key 合法性须逐 machine 自排除（而非整体禁用 machines 贡献）：
// 虚拟 state 若只在其它 machine 声明，当前 machine 引用它仍应合法；同时既有单 machine 自证清白负例须继续报错。
try {
  const bucketOnly = {
    version: 2,
    skills: {},
    cli: {
      router: 'kb-routing',
      nodes: {
        'kb-recall': { kind: 'skill', ref: 'kb-recall', responsibility: 'x', io: 'r', constraint_dimension: 'd', entry_signals: [] },
        'kb-plan': { kind: 'skill', ref: 'kb-plan', responsibility: 'x', io: 'r', constraint_dimension: 'd', entry_signals: [] },
      },
      flow: {
        machines: [
          // kb-virtualhop 只在此 machine 声明，未注册为 node、未出现在 graph；machine-2 跨 machine 引用它仍应合法。
          { id: 'machine-1', initial: 'kb-recall', states: { 'kb-recall': { next: 'kb-virtualhop' }, 'kb-virtualhop': { final: true } } },
          { id: 'machine-2', initial: 'kb-plan', states: { 'kb-plan': { next: 'kb-virtualhop' }, 'kb-virtualhop': { final: true } } },
          // 对照组：单 machine 自证清白负例（无其它 machine/graph 声明）仍须报未知节点。
          { id: 'machine-solo-unknown', initial: 'kb-recall', states: { 'kb-recall': { next: 'kb-nonexistent-skill' }, 'kb-nonexistent-skill': { final: true } } },
        ],
      },
      scenarios: [],
    },
  };
  const errors = validateTopologyExtended(bucketOnly);
  assert.ok(!errors.some((e) => e.includes('machine-2') && e.includes('未知节点')), 'machine-2 跨 machine 引用 machine-1 声明的虚拟 state 不应报未知节点');
  assert.ok(!errors.some((e) => e.includes('machine-1') && e.includes('未知节点')), 'machine-1 自身声明的虚拟 state 也不应报未知节点');
  assert.ok(errors.some((e) => e.includes('machine-solo-unknown') && e.includes('未知节点') && e.includes('kb-nonexistent-skill')), '单 machine 自证清白负例仍应报未知节点');
  ok('validateTopologyExtended machines state key 合法性逐 machine 自排除（跨 machine 虚拟 state 合法，单 machine 自证清白仍报错）');
} catch (e) { bad('validateTopologyExtended machines per-machine self-exclusion', e); }

// edges（cli.flow.graph）逐边自排除/重复坏边担保等校验用例已随 L2「删跨成员协作边」整体移除：
// graph 段已下线，micro 图改为纯 router 分发扇出 + 闸门，虚拟节点仅从 machines.states 推导。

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
// 避免误杀 cli.router / cli.flow.machines / cli.scenarios / skills.*.gates 等合法双桶新词。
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
    // 而 kb-flow.mjs/kb-topology-chains.mjs/kb-topology-attention.mjs 的合法 state.chain 用法
    // 也不含 `chain:` 紧跟 `[`/`{`，不受影响。
    if (/\bchain:\s*[[{]/.test(content)) hits.push(`${file}: 残留 scenario.chain 内联字面量（chain: [ 或 chain: {）`);
  }
  for (const file of yamlFiles) {
    const content = readFileSync(file, 'utf-8');
    for (const token of FORBIDDEN_TOKENS) {
      if (content.includes(token)) hits.push(`${file}: 残留 token「${token}」`);
    }
    // scenario.chain 单数字段（旧多跳表达）——单数词边界，不误杀 chainsDoc 等合法复数标识符。
    if (/\bchain:\s*\n/.test(content)) hits.push(`${file}: 残留 scenario.chain 字段（chain:）`);
  }
  assert.deepEqual(hits, [], `发现旧结构残留：\n${hits.join('\n')}`);
  ok(`残留扫描：cli/**/*.mjs（${cliFiles.length} 文件）与根 .kb-topology*.yaml（${yamlFiles.length} 文件）无垫片/旧结构 token 残留`);
} catch (e) { bad('residue scan: no legacy shim tokens', e); }

// N+20. machines schema 正例：线性 machine（tech-selection 形态）通过校验
try {
  const errors = validateTopologySchema({
    version: 2,
    skills: {},
    cli: {
      router: 'router',
      nodes: {},
      flow: {
        machines: [
          {
            id: 'tech-selection',
            name: '技术选型',
            spectrum: 3,
            initial: 'kb-recall',
            states: {
              'kb-recall': { next: 'external-sources' },
              'external-sources': { next: 'comparison-matrix' },
              'comparison-matrix': { next: 'kb-plan' },
              'kb-plan': { final: true },
            },
          },
        ],
      },
      scenarios: [],
    },
  });
  assert.equal(errors.length, 0, errors.join('; '));
  ok('validateTopologySchema 线性 machine 正例通过');
} catch (e) { bad('machine linear positive', e); }

// N+21. machines schema 正例：树+图 machine（conflict-remediation 形态，含回边）通过校验
try {
  const errors = validateTopologySchema({
    version: 2,
    skills: {},
    cli: {
      router: 'router',
      nodes: {},
      flow: {
        machines: [
          {
            id: 'conflict-remediation',
            name: '冲突处理',
            initial: 'kb-doctor',
            states: {
              'kb-doctor': {
                branches: [
                  { when: '发现真实冲突、需人发起清理', next: 'kb-curate' },
                  { when: '仅诊断确认、无需改动', final: true },
                ],
              },
              'kb-curate': { next: 'kb-plan' },
              'kb-plan': {
                branches: [
                  { when: '冲突未消，需回到诊断重判', next: 'kb-doctor' },
                  { when: '已收口', final: true },
                ],
              },
            },
          },
        ],
      },
      scenarios: [],
    },
  });
  assert.equal(errors.length, 0, errors.join('; '));
  ok('validateTopologySchema 树+图 machine（含回边）正例通过');
} catch (e) { bad('machine graph positive', e); }

// N+22. machines 缺 initial 报错
try {
  const errors = validateTopologySchema({
    version: 2, skills: {},
    cli: { router: 'router', flow: { machines: [{ id: 'm1', states: { a: { final: true } } }] }, scenarios: [] },
  });
  assert.ok(errors.some((e) => e.includes('缺少 initial')));
  ok('validateTopologySchema machines 缺 initial 报错');
} catch (e) { bad('machine missing initial', e); }

// N+23. machines initial 不在 states 中报错
try {
  const errors = validateTopologySchema({
    version: 2, skills: {},
    cli: { router: 'router', flow: { machines: [{ id: 'm1', initial: 'nope', states: { a: { final: true } } }] }, scenarios: [] },
  });
  assert.ok(errors.some((e) => e.includes('initial') && e.includes('不在 states 中')));
  ok('validateTopologySchema machines initial 不在 states 中报错');
} catch (e) { bad('machine initial not in states', e); }

// N+24. machines 某 state 同时有 next 和 branches（互斥）报错
try {
  const errors = validateTopologySchema({
    version: 2, skills: {},
    cli: {
      router: 'router',
      flow: {
        machines: [{
          id: 'm1', initial: 'a',
          states: { a: { next: 'b', branches: [{ when: 'x', next: 'b' }] }, b: { final: true } },
        }],
      },
      scenarios: [],
    },
  });
  assert.ok(errors.some((e) => e.includes('须恰为 next / branches / final 之一')));
  ok('validateTopologySchema machines state next+branches 互斥报错');
} catch (e) { bad('machine state mutual exclusion', e); }

// N+25. machines 某 state 三态都无报错
try {
  const errors = validateTopologySchema({
    version: 2, skills: {},
    cli: { router: 'router', flow: { machines: [{ id: 'm1', initial: 'a', states: { a: {} } }] }, scenarios: [] },
  });
  assert.ok(errors.some((e) => e.includes('须恰为 next / branches / final 之一')));
  ok('validateTopologySchema machines state 三态都无报错');
} catch (e) { bad('machine state none', e); }

// N+26. machines branch 缺 when 报错
try {
  const errors = validateTopologySchema({
    version: 2, skills: {},
    cli: {
      router: 'router',
      flow: { machines: [{ id: 'm1', initial: 'a', states: { a: { branches: [{ next: 'b' }] }, b: { final: true } } }] },
      scenarios: [],
    },
  });
  assert.ok(errors.some((e) => e.includes('branches[0] 缺少 when')));
  ok('validateTopologySchema machines branch 缺 when 报错');
} catch (e) { bad('machine branch missing when', e); }

// N+27. machines branch 既无 next 也无 final 报错
try {
  const errors = validateTopologySchema({
    version: 2, skills: {},
    cli: {
      router: 'router',
      flow: { machines: [{ id: 'm1', initial: 'a', states: { a: { branches: [{ when: 'x' }] } } }] },
      scenarios: [],
    },
  });
  assert.ok(errors.some((e) => e.includes('须恰有 next 或 final')));
  ok('validateTopologySchema machines branch 既无 next 也无 final 报错');
} catch (e) { bad('machine branch missing next/final', e); }

// N+28. machine id 撞保留 id 报错
try {
  const errors = validateTopologySchema({
    version: 2, skills: {},
    cli: { router: 'router', flow: { machines: [{ id: 'router', initial: 'a', states: { a: { final: true } } }] }, scenarios: [] },
  });
  assert.ok(errors.some((e) => e.includes('为保留 id')));
  ok('validateTopologySchema machines id 撞保留 id 报错');
} catch (e) { bad('machine id reserved', e); }

// N+28b. machine id 撞已注册 skill id（直接 hop）报碰撞
try {
  const errors = validateTopologySchema({
    version: 2,
    skills: {},
    cli: {
      router: 'router',
      nodes: {
        'kb-recall': { kind: 'skill', ref: 'kb-recall', responsibility: 'x', io: 'r', constraint_dimension: 'd', entry_signals: [] },
      },
      flow: { machines: [{ id: 'kb-recall', initial: 'a', states: { a: { final: true } } }] },
      scenarios: [],
    },
  });
  assert.ok(errors.some((e) => e.includes('碰撞')));
  ok('validateTopologySchema machine id 撞已注册 node id 报碰撞');
} catch (e) { bad('machine id collide skill', e); }

// N+28c. machine id 撞虚拟节点 id（另一 machine 的无-node state key）报碰撞
try {
  const errors = validateTopologySchema({
    version: 2,
    skills: {},
    cli: {
      router: 'router',
      flow: {
        machines: [
          { id: 'external-sources', initial: 'a', states: { a: { final: true } } },
          {
            id: 'other-machine',
            initial: 'external-sources',
            states: { 'external-sources': { next: 'end' }, end: { final: true } },
          },
        ],
      },
      scenarios: [],
    },
  });
  assert.ok(errors.some((e) => e.includes('碰撞')));
  ok('validateTopologySchema machine id 撞虚拟节点 id 报碰撞');
} catch (e) { bad('machine id collide virtual node', e); }

// N+29. 两 machine id 重复报错
try {
  const errors = validateTopologySchema({
    version: 2, skills: {},
    cli: {
      router: 'router',
      flow: {
        machines: [
          { id: 'dup', initial: 'a', states: { a: { final: true } } },
          { id: 'dup', initial: 'b', states: { b: { final: true } } },
        ],
      },
      scenarios: [],
    },
  });
  assert.ok(errors.some((e) => e.includes('machines id 重复: dup')));
  ok('validateTopologySchema machines id 重复报错');
} catch (e) { bad('machine id duplicate', e); }

// N+30. getVirtualNodes 应纳入 machines 的 state key（虚拟节点，如非 skill 的 some-virtual）
try {
  const { getVirtualNodes } = await import('../cli/lib/kb-topology.mjs');
  const data = {
    version: 2, skills: {},
    cli: {
      router: 'router',
      flow: { machines: [{ id: 'm1', initial: 'some-virtual', states: { 'some-virtual': { final: true } } }] },
      scenarios: [],
    },
  };
  assert.ok(getVirtualNodes(data).has('some-virtual'));
  ok('getVirtualNodes 含 machines 的 topology 纳入 state key 虚拟节点');
} catch (e) { bad('getVirtualNodes machines', e); }

// N+32. cli.flow.machines 缺失报错（machines-only 终态：chains 已整体下线，不再有「两皆缺」并存判定）
try {
  const errors = validateTopologySchema({
    version: 2, skills: {},
    cli: { router: 'router', flow: {}, scenarios: [] },
  });
  assert.ok(errors.some((e) => e.includes('machines 必填')));
  ok('validateTopologySchema cli.flow.machines 缺失报错');
} catch (e) { bad('flow machines missing', e); }

// N+33. validateTopologyExtended machines 正例1：线性 machine（真实 member skill id）0 相关错误
try {
  const data = {
    version: 2,
    skills: {},
    cli: {
      router: 'kb-routing',
      nodes: {
        'kb-recall': { kind: 'skill', ref: 'kb-recall', responsibility: 'x', io: 'r', constraint_dimension: 'd', entry_signals: [] },
        'kb-plan': { kind: 'skill', ref: 'kb-plan', responsibility: 'x', io: 'r', constraint_dimension: 'd', entry_signals: [] },
      },
      flow: { machines: [{ id: 'm-linear', initial: 'kb-recall', states: { 'kb-recall': { next: 'kb-plan' }, 'kb-plan': { final: true } } }] },
      scenarios: [{ id: 's', category: '任务型', label: 'test', signal: 'test', signals: ['test'], route_to: 'kb-recall' }],
    },
  };
  const errors = validateTopologyExtended(data);
  assert.equal(errors.length, 0, errors.join('; '));
  ok('validateTopologyExtended machines 线性正例（真实 node id）0 错误');
} catch (e) { bad('machines extended linear positive', e); }

// N+34. 正例2：树 machine（root state 分支到不同 state，各以 final 收尾）
try {
  const data = {
    version: 2,
    skills: {},
    cli: {
      router: 'router',
      nodes: {},
      flow: {
        machines: [{
          id: 'm-tree', initial: 'root-state',
          states: {
            'root-state': { branches: [{ when: 'a', next: 'leaf-a' }, { when: 'b', next: 'leaf-b' }] },
            'leaf-a': { final: true },
            'leaf-b': { final: true },
          },
        }],
      },
      scenarios: [],
    },
  };
  const errors = validateTopologyExtended(data);
  assert.equal(errors.length, 0, errors.join('; '));
  ok('validateTopologyExtended machines 树正例（分支各自 final）0 错误');
} catch (e) { bad('machines extended tree positive', e); }

// N+35. 正例3：图 machine（含回边），有可达 final 不报错（回边合法，只在无可达 final 时才报）
try {
  const data = {
    version: 2,
    skills: {},
    cli: {
      router: 'router',
      nodes: {},
      flow: {
        machines: [{
          id: 'm-graph', initial: 'start',
          states: {
            start: { branches: [{ when: 'go', next: 'mid' }] },
            mid: { branches: [{ when: 'loop-back', next: 'start' }, { when: 'done', final: true }] },
          },
        }],
      },
      scenarios: [],
    },
  };
  const errors = validateTopologyExtended(data);
  assert.equal(errors.length, 0, errors.join('; '));
  ok('validateTopologyExtended machines 图正例（回边合法，有可达 final）0 错误');
} catch (e) { bad('machines extended graph positive with back edge', e); }

// N+36. 负例：孤儿 state（未被任何转移指向）→ 不可达/孤儿
try {
  const data = {
    version: 2,
    skills: {},
    cli: {
      router: 'router',
      flow: {
        machines: [{
          id: 'm-orphan', initial: 'start',
          states: { start: { next: 'end' }, end: { final: true }, 'orphan-state': { final: true } },
        }],
      },
      scenarios: [],
    },
  };
  const errors = validateTopologyExtended(data);
  assert.ok(errors.some((e) => e.includes('不可达') || e.includes('孤儿')), errors.join('; '));
  ok('validateTopologyExtended machines 孤儿 state 报不可达');
} catch (e) { bad('machines extended orphan', e); }

// N+37. 负例：无出口环（a↔b 无 final）→ 无可达终点
try {
  const data = {
    version: 2,
    skills: {},
    cli: {
      router: 'router',
      flow: { machines: [{ id: 'm-loop', initial: 'a', states: { a: { next: 'b' }, b: { next: 'a' } } }] },
      scenarios: [],
    },
  };
  const errors = validateTopologyExtended(data);
  assert.ok(errors.some((e) => e.includes('无可达终点')), errors.join('; '));
  ok('validateTopologyExtended machines 无出口环报无可达终点');
} catch (e) { bad('machines extended no-exit loop', e); }

// N+38. 负例：转移目标未声明 state
try {
  const data = {
    version: 2,
    skills: {},
    cli: {
      router: 'router',
      flow: { machines: [{ id: 'm-undeclared', initial: 's1', states: { s1: { next: 'nowhere' } } }] },
      scenarios: [],
    },
  };
  const errors = validateTopologyExtended(data);
  assert.ok(errors.some((e) => e.includes('转移目标未声明') && e.includes('nowhere')), errors.join('; '));
  ok('validateTopologyExtended machines 转移目标未声明报错');
} catch (e) { bad('machines extended undeclared target', e); }

// N+39. 负例：state key 未知节点（kb- 前缀但非 skill 非他处虚拟）
try {
  const data = {
    version: 2,
    skills: {},
    cli: {
      router: 'router',
      flow: { machines: [{ id: 'm-unknown', initial: 'start', states: { start: { next: 'kb-nonexistent' }, 'kb-nonexistent': { final: true } } }] },
      scenarios: [],
    },
  };
  const errors = validateTopologyExtended(data);
  assert.ok(errors.some((e) => e.includes('未知节点') && e.includes('kb-nonexistent')), errors.join('; '));
  ok('validateTopologyExtended machines state key 未知节点报错');
} catch (e) { bad('machines extended unknown state key', e); }

// N+41. Task 1.4b：schema 校验 state.node 别名字段——非字符串报错，正确别名 0 错误
try {
  const validAlias = {
    version: 2,
    skills: {},
    cli: {
      router: 'kb-routing',
      nodes: {
        'kb-recall': { kind: 'skill', ref: 'kb-recall', responsibility: 'x', io: 'r', constraint_dimension: 'd', entry_signals: [] },
        'kb-plan': { kind: 'skill', ref: 'kb-plan', responsibility: 'x', io: 'r', constraint_dimension: 'd', entry_signals: [] },
      },
      flow: {
        machines: [{
          id: 'm-alias', initial: 'kb-recall',
          states: {
            'kb-recall': { next: 'kb-plan' },
            'kb-plan': { next: 'a2' },
            a2: { node: 'kb-plan', final: true },
          },
        }],
      },
      scenarios: [],
    },
  };
  assert.equal(validateTopologySchema(validAlias).length, 0, validateTopologySchema(validAlias).join('; '));

  const badNode = structuredClone(validAlias);
  badNode.cli.flow.machines[0].states.a2.node = 5;
  const errs = validateTopologySchema(badNode);
  assert.ok(errs.some((e) => e.includes('node 必须是非空字符串')), errs.join('; '));
  ok('validateTopologySchema state.node 别名正例通过，非字符串报错');
} catch (e) { bad('schema state.node alias', e); }

// N+42. Task 1.4b：getVirtualNodes 计入 effective node——别名 key 本身不污染虚拟集，
// 真正虚拟 state key（无 node）仍照常计入
try {
  const { getVirtualNodes } = await import('../cli/lib/kb-topology.mjs');
  const data = {
    version: 2,
    skills: {
      'kb-plan': { kind: 'skill', ref: 'kb-plan', responsibility: 'x', io: 'r', constraint_dimension: 'd', entry_signals: [] },
    },
    cli: {
      router: 'kb-routing',
      flow: {
        machines: [{
          id: 'm-alias-virtual', initial: 'kb-plan',
          states: {
            'kb-plan': { next: 'external-sources' },
            'external-sources': { next: 'kb-plan-reprise' },
            'kb-plan-reprise': { node: 'kb-plan', final: true },
          },
        }],
      },
      scenarios: [],
    },
  };
  const virtual = getVirtualNodes(data);
  assert.ok(!virtual.has('kb-plan-reprise'), '别名 key 不应污染虚拟集');
  assert.ok(virtual.has('external-sources'), '真正虚拟 state key 仍应计入');
  ok('getVirtualNodes 别名 state 计入 effective node，别名 key 不污染虚拟集');
} catch (e) { bad('getVirtualNodes alias state', e); }

// N+43. Task 1.4b：validateTopologyExtended 用 effective node 判 state key 合法性——
// 别名 effective node 合法（真实 skill）→ 0 相关错误；未知 effective node → 命中「未知节点」
try {
  const okData = {
    version: 2,
    skills: {},
    cli: {
      router: 'kb-routing',
      nodes: {
        'kb-recall': { kind: 'skill', ref: 'kb-recall', responsibility: 'x', io: 'r', constraint_dimension: 'd', entry_signals: [] },
        'kb-plan': { kind: 'skill', ref: 'kb-plan', responsibility: 'x', io: 'r', constraint_dimension: 'd', entry_signals: [] },
      },
      flow: {
        machines: [{
          id: 'm-alias-ext', initial: 'kb-recall',
          states: {
            'kb-recall': { next: 'kb-plan' },
            'kb-plan': { next: 'a2' },
            a2: { node: 'kb-plan', final: true },
          },
        }],
      },
      scenarios: [],
    },
  };
  const okErrors = validateTopologyExtended(okData);
  assert.ok(!okErrors.some((e) => e.includes('未知节点')), okErrors.join('; '));
  assert.ok(!okErrors.some((e) => e.includes('不可达')), okErrors.join('; '));
  assert.ok(!okErrors.some((e) => e.includes('无可达终点')), okErrors.join('; '));

  const badData = structuredClone(okData);
  badData.cli.flow.machines[0].states.a2.node = 'kb-bogus';
  const badErrors = validateTopologyExtended(badData);
  assert.ok(badErrors.some((e) => e.includes('未知节点')), badErrors.join('; '));
  ok('validateTopologyExtended 别名 state effective node 合法通过、未知报错');
} catch (e) { bad('validateTopologyExtended alias state', e); }

// N+44. validateTopologyExtended machines 条目数超过硬上限 MAX_MACHINES（50）报错
try {
  const machines = [];
  for (let i = 0; i <= MAX_MACHINES; i++) {
    machines.push({ id: `m${i}`, initial: 'kb-recall', states: { 'kb-recall': { final: true } } });
  }
  const data = {
    version: 2,
    skills: {
      'kb-recall': { kind: 'skill', ref: 'kb-recall', responsibility: 'x', io: 'r', constraint_dimension: 'd', entry_signals: [] },
    },
    cli: { router: 'kb-routing', flow: { machines }, scenarios: [] },
  };
  const errors = validateTopologyExtended(data);
  assert.ok(errors.some((e) => e.includes('超过硬上限 50')), errors.join('; '));
  ok('validateTopologyExtended machines 条目数超过硬上限 50 报错');
} catch (e) { bad('machines max count', e); }

// N+45. isKbEnabled：总闸判据——absent/true→true，显式 false→false
try {
  assert.equal(isKbEnabled({ cli: {} }), true, 'cli.enable 缺省应视为启用');
  assert.equal(isKbEnabled({ cli: { enable: true } }), true);
  assert.equal(isKbEnabled({ cli: { enable: false } }), false);
  ok('isKbEnabled 缺省/true→true，显式 false→false');
} catch (e) { bad('isKbEnabled', e); }

// N+46. getEnabledScenarios：per-scenario enable 默认 true，仅显式 false 剔除，顺序保持
try {
  const topology = {
    cli: {
      scenarios: [
        { id: 'a', enable: false },
        { id: 'b', enable: true },
        { id: 'c' },
      ],
    },
  };
  const enabled = getEnabledScenarios(topology);
  assert.deepEqual(enabled.map((s) => s.id), ['b', 'c']);
  ok('getEnabledScenarios 剔除 enable:false，保留 true/缺省，顺序不变');
} catch (e) { bad('getEnabledScenarios', e); }

// N+47. schema 负例：cli.enable 非布尔报错
try {
  const errors = validateTopologySchema({
    version: 2, skills: {},
    cli: {
      router: 'router',
      enable: 'yes',
      flow: { machines: [] },
      scenarios: [],
    },
  });
  assert.ok(errors.some((e) => e.includes('cli.enable 必须是布尔')), errors.join('; '));
  ok('validateTopologySchema cli.enable 非布尔报错');
} catch (e) { bad('schema cli.enable non-boolean', e); }

// N+48. schema 负例：scenario.enable 非布尔报错
try {
  const errors = validateTopologySchema({
    version: 2, skills: {},
    cli: {
      router: 'router',
      flow: { machines: [] },
      scenarios: [{ id: 's', category: '短路型', label: 'test', signal: 'test', signals: ['test'], route_to: 'skip', enable: 1 }],
    },
  });
  assert.ok(errors.some((e) => e.includes('cli.scenarios.s enable 必须是布尔')), errors.join('; '));
  ok('validateTopologySchema scenario.enable 非布尔报错');
} catch (e) { bad('schema scenario.enable non-boolean', e); }

// N+49. schema 正例/兼容：合法 cli.enable:false + scenario.enable:false → 就 enable 而言 0 错误
try {
  const errors = validateTopologySchema({
    version: 2, skills: {},
    cli: {
      router: 'router',
      enable: false,
      flow: { machines: [] },
      scenarios: [{ id: 's', category: '短路型', label: 'test', signal: 'test', signals: ['test'], route_to: 'skip', enable: false }],
    },
  });
  assert.ok(!errors.some((e) => e.includes('enable 必须是布尔')), errors.join('; '));
  ok('validateTopologySchema 合法 cli.enable:false + scenario.enable:false 通过（就 enable 而言）');
} catch (e) { bad('schema enable valid combo', e); }

// N+50. schema 兼容：既有 base/example 真实拓扑不写 enable 字段，仍 0 错误
try {
  const data = parseTopology(baseTopologyPath);
  const errors = validateTopologySchema(data);
  assert.equal(errors.length, 0, errors.join('; '));
  ok('validateTopologySchema 既有 base 拓扑无 enable 字段仍 0 错误（向后兼容）');
} catch (e) { bad('schema backward compat no enable field', e); }

// N+51. example.yaml 真实演示：cli.enable:true + fragment-consume enable:false → per-scenario 过滤生效
try {
  const data = parseTopology(exampleTopologyPath);
  assert.equal(data.cli.enable, true, 'example cli.enable 应为 true（演示字段经 extends 展开后仍在）');
  const fragmentConsume = data.cli.scenarios.find((s) => s.id === 'fragment-consume');
  assert.ok(fragmentConsume, 'example 应含 fragment-consume 场景');
  assert.equal(fragmentConsume.enable, false, 'fragment-consume 应演示 enable:false');
  const enabledIds = getEnabledScenarios(data).map((s) => s.id);
  assert.ok(!enabledIds.includes('fragment-consume'), 'getEnabledScenarios 应剔除 fragment-consume');
  assert.ok(enabledIds.includes('doc-health-check'), 'getEnabledScenarios 应保留 doc-health-check');
  ok('example.yaml 真实演示：cli.enable + per-scenario enable 对真实数据生效');
} catch (e) { bad('example.yaml enable demo', e); }

// N+52. isTraceEnabled：观测开关判据——缺省/absent/显式 false → false，仅显式 true → true（与总闸默认相反）
try {
  assert.equal(isTraceEnabled({ cli: {} }), false, 'cli.trace 缺省应视为关闭');
  assert.equal(isTraceEnabled({ cli: { trace: {} } }), false, 'trace.enable 缺省应视为关闭');
  assert.equal(isTraceEnabled({ cli: { trace: { enable: false } } }), false);
  assert.equal(isTraceEnabled({ cli: { trace: { enable: true } } }), true);
  assert.equal(isTraceEnabled(null), false, 'null 拓扑不误开');
  ok('isTraceEnabled 默认关，仅显式 true 开启');
} catch (e) { bad('isTraceEnabled', e); }

// N+53. schema 负例：cli.trace 非对象报错
try {
  const errors = validateTopologySchema({
    version: 2, skills: {},
    cli: { router: 'router', trace: 'on', flow: { machines: [] }, scenarios: [] },
  });
  assert.ok(errors.some((e) => e.includes('cli.trace 必须是对象')), errors.join('; '));
  ok('validateTopologySchema cli.trace 非对象报错');
} catch (e) { bad('schema cli.trace non-object', e); }

// N+54. schema 负例：cli.trace.enable 非布尔 / cli.trace.path 非字符串 / cli.trace.maxBytes 非非负数值报错
try {
  const errors = validateTopologySchema({
    version: 2, skills: {},
    cli: { router: 'router', trace: { enable: 'yes', path: 123, maxBytes: -1 }, flow: { machines: [] }, scenarios: [] },
  });
  assert.ok(errors.some((e) => e.includes('cli.trace.enable 必须是布尔')), errors.join('; '));
  assert.ok(errors.some((e) => e.includes('cli.trace.path 必须是字符串')), errors.join('; '));
  assert.ok(errors.some((e) => e.includes('cli.trace.maxBytes 必须是非负数值')), errors.join('; '));
  ok('validateTopologySchema cli.trace.enable/path/maxBytes 类型校验');
} catch (e) { bad('schema cli.trace field types', e); }

// N+55. schema 正例：合法 cli.trace{enable:true,path:'...'} → 0 错误
try {
  const errors = validateTopologySchema({
    version: 2, skills: {},
    cli: { router: 'router', trace: { enable: true, path: '/tmp/recall-trace.jsonl' }, flow: { machines: [] }, scenarios: [] },
  });
  assert.ok(!errors.some((e) => e.includes('cli.trace')), errors.join('; '));
  ok('validateTopologySchema 合法 cli.trace 通过');
} catch (e) { bad('schema cli.trace valid', e); }

// ── exampleFallbackNote：无运行时拓扑、静默落回 example 模板的降级态检测（纯函数） ──
// 与注入路径的 classifyInjectionLoad/configDriveBrokenNote 同族——让「静默落回」变可观测。

// F1. 外部消费仓（hostRoot ≠ kbRoot）落回自带 example 模板 → 出准确 WARN
try {
  const note = exampleFallbackNote({
    activePath: '/some/consumer/.kb-topology.example.yaml',
    hostRoot: '/some/consumer',
    kbRoot: '/opt/x-kb',
  });
  assert.ok(note, '外部仓 example 回退应出 WARN');
  assert.match(note, /无运行时 \.kb-topology\.yaml/, 'WARN 点明缺运行时拓扑');
  assert.match(note, /\/some\/consumer/, 'WARN 含具体 cwd 路径');
  ok('exampleFallbackNote 外部仓 example 回退出准确 WARN');
} catch (e) { bad('exampleFallbackNote foreign', e); }

// F2. x-kb 自身仓落回自带 example（hostRoot === kbRoot）→ 不告警（正常 dev 态）
try {
  const note = exampleFallbackNote({
    activePath: '/opt/x-kb/.kb-topology.example.yaml',
    hostRoot: '/opt/x-kb',
    kbRoot: '/opt/x-kb',
  });
  assert.equal(note, null, 'x-kb 自身仓落回自带 example 不应告警');
  ok('exampleFallbackNote x-kb 自身仓 example 回退不告警');
} catch (e) { bad('exampleFallbackNote self-repo', e); }

// F3. 生效的是运行时/override 拓扑（非 example 回退）→ 不告警
try {
  const note = exampleFallbackNote({
    activePath: '/some/consumer/.kb-topology.yaml',
    hostRoot: '/some/consumer',
    kbRoot: '/opt/x-kb',
  });
  assert.equal(note, null, '运行时拓扑生效时不应告警');
  ok('exampleFallbackNote 运行时拓扑生效不告警');
} catch (e) { bad('exampleFallbackNote runtime', e); }

// F4. 缺参防御 → 返回 null，绝不抛错
try {
  assert.equal(exampleFallbackNote(), null);
  assert.equal(exampleFallbackNote({ activePath: '/x/.kb-topology.example.yaml' }), null);
  assert.equal(exampleFallbackNote({ hostRoot: '/x' }), null);
  ok('exampleFallbackNote 缺参返回 null 不炸');
} catch (e) { bad('exampleFallbackNote guard', e); }

console.log(`\ntopology test: ${pass} ok, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
