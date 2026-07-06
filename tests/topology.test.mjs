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
  MEMBER_IDS,
  topologyPath,
  exampleTopologyPath,
} from '../cli/lib/kb-topology.mjs';
import {
  reconcileTopology,
  loadSkillSubModes,
} from '../cli/kb-check-topology.mjs';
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
  assert.equal(Object.keys(result.data.nodes).length, 9);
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

// 5. schema 校验：缺成员
try {
  const errors = validateTopologySchema({
    version: 2,
    nodes: { 'kb-recall': {} },
    edges: [],
    chains: [{ id: 'x', hops: ['a', 'b'] }],
    l0_short_circuit: [],
    scenarios: new Array(13).fill({ id: 's' }),
    human_gates: [{ skill: 'kb-curate', stage: 'execute', overridable: false }],
  });
  assert.ok(errors.some((e) => e.includes('nodes 缺少节点')));
  ok('validateTopologySchema 缺节点报错');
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
    scenarios: new Array(13).fill({ id: 's', route_to: 'kb-plan' }),
    human_gates: [{ skill: 'kb-curate', stage: 'execute', overridable: true }],
  });
  assert.ok(errors.some((e) => e.includes('overridable: false')));
  ok('validateTopologySchema 闸门 overridable 必须为 false');
} catch (e) { bad('schema human gates', e); }

// 7. 对账逻辑：当前仓库文档镜像应一致
try {
  const topology = parseTopology(exampleTopologyPath);
  const readme = readFileSync(join(kbRoot, 'README.md'), 'utf-8');
  const chainsDoc = readFileSync(
    join(kbRoot, 'kb-routing', 'references', 'routing-topology-and-chains.md'),
    'utf-8',
  );
  const issues = reconcileTopology(topology, {
    readme,
    chainsDoc,
    skillSubModes: loadSkillSubModes(),
  });
  assert.deepEqual(issues, [], issues.join('\n'));
  ok('reconcileTopology 当前仓库零漂移');
} catch (e) { bad('reconcile current repo', e); }

// 8. 对账检出：topology 删成员（拓扑缺成员应由 schema/validate 检出，这里只验证对账本身不崩溃）
try {
  const topology = parseTopology(exampleTopologyPath);
  const broken = structuredClone(topology);
  delete broken.nodes['kb-memory'];
  const issues = reconcileTopology(broken, {
    readme: readFileSync(join(kbRoot, 'README.md'), 'utf-8'),
    chainsDoc: readFileSync(join(kbRoot, 'kb-routing', 'references', 'routing-topology-and-chains.md'), 'utf-8'),
    skillSubModes: loadSkillSubModes(),
  });
  // 成员表已随薄壳化从 SKILL.md 退役，reconcileTopology 不再对 SKILL 成员表；
  // 但子模式对账仍应检出被删成员的 frontmatter 与 topology 不一致。
  assert.ok(issues.some((i) => i.includes('kb-memory')));
  ok('reconcileTopology 检出 topology 删成员');
} catch (e) { bad('reconcile missing member', e); }

// 9. 对账检出：README 场景漂移（替换原 SKILL 假成员用例）
// 成员表已从 SKILL.md 退役，无账可对；README 场景速查表仍与 topology.scenarios 对账。
try {
  const topology = parseTopology(exampleTopologyPath);
  const readme = readFileSync(join(kbRoot, 'README.md'), 'utf-8');
  const fakeReadme = readme.replace(
    '| 实现功能 | 任务型 | kb-plan | — | L2 |',
    '| 实现功能 | 任务型 | kb-fake-plan | — | L2 |',
  );
  assert.notEqual(fakeReadme, readme, 'fakeReadme 应被修改');
  const issues = reconcileTopology(topology, {
    readme: fakeReadme,
    chainsDoc: readFileSync(join(kbRoot, 'kb-routing', 'references', 'routing-topology-and-chains.md'), 'utf-8'),
    skillSubModes: loadSkillSubModes(),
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

console.log(`\ntopology test: ${pass} ok, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
