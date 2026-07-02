#!/usr/bin/env node
/**
 * @file topology.test.mjs — topology.yaml 解析 + 对账 + 缺失/畸形回退（确定性）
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
} from '../helper/kb-topology.mjs';
import {
  reconcileTopology,
  extractMembersFromRoutingSkill,
  loadSkillSubModes,
} from '../helper/kb-check-topology.mjs';
import { readFileSync } from 'node:fs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const kbRoot = resolve(__dirname, '..');
const checkTopologyCli = join(kbRoot, 'helper', 'kb-check-topology.mjs');

let pass = 0;
let fail = 0;
/** @param {string} n @returns {void} */
const ok = (n) => { pass++; console.log(`OK   ${n}`); };
/** @param {string} n @param {Error} e @returns {void} */
const bad = (n, e) => { fail++; console.log(`FAIL ${n}: ${e.message}`); };

// 1. 仓库根 topology.yaml 可加载且 schema 通过
try {
  const result = loadTopology(topologyPath);
  assert.equal(result.ok, true, result.errors.join('; '));
  assert.equal(Object.keys(result.data.members).length, 9);
  ok('loadTopology 仓库根 topology.yaml schema 通过');
} catch (e) { bad('load repo topology', e); }

// 2. parseTopology 便捷入口
try {
  const data = parseTopology(topologyPath);
  assert.ok(Array.isArray(data.chains) && data.chains.length >= 5);
  ok(`parseTopology 返回 ${data.chains.length} 条链谱`);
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
  const badPath = join(dir, 'topology.yaml');
  writeFileSync(badPath, 'members:\n  - [unclosed\n');
  const result = loadTopology(badPath);
  assert.equal(result.ok, false);
  assert.equal(result.malformed, true);
  rmSync(dir, { recursive: true, force: true });
  ok('loadTopology 畸形 YAML 返回 malformed:true');
} catch (e) { bad('malformed yaml', e); }

// 5. schema 校验：缺成员
try {
  const errors = validateTopologySchema({
    version: 1,
    members: { 'kb-recall': {} },
    edges: [],
    chains: [{ id: 'x', hops: ['a', 'b'] }],
    l0_short_circuit: [],
    scenarios: new Array(13).fill({ id: 's' }),
    human_gates: [{ skill: 'kb-curate', stage: 'execute', overridable: false }],
  });
  assert.ok(errors.some((e) => e.includes('members 缺少成员')));
  ok('validateTopologySchema 缺成员报错');
} catch (e) { bad('schema missing member', e); }

// 6. human_gates overridable 必须为 false
try {
  const errors = validateTopologySchema({
    version: 1,
    members: Object.fromEntries(MEMBER_IDS.map((id) => [id, {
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
  const topology = parseTopology(topologyPath);
  const routingSkill = readFileSync(join(kbRoot, 'kb-routing', 'SKILL.md'), 'utf-8');
  const readme = readFileSync(join(kbRoot, 'README.md'), 'utf-8');
  const chainsDoc = readFileSync(
    join(kbRoot, 'kb-routing', 'references', 'routing-topology-and-chains.md'),
    'utf-8',
  );
  const issues = reconcileTopology(topology, {
    routingSkill,
    readme,
    chainsDoc,
    skillSubModes: loadSkillSubModes(),
  });
  assert.deepEqual(issues, [], issues.join('\n'));
  ok('reconcileTopology 当前仓库零漂移');
} catch (e) { bad('reconcile current repo', e); }

// 8. 对账检出：topology 删成员
try {
  const topology = parseTopology(topologyPath);
  const broken = structuredClone(topology);
  delete broken.members['kb-memory'];
  const routingSkill = readFileSync(join(kbRoot, 'kb-routing', 'SKILL.md'), 'utf-8');
  const issues = reconcileTopology(broken, {
    routingSkill,
    readme: readFileSync(join(kbRoot, 'README.md'), 'utf-8'),
    chainsDoc: readFileSync(join(kbRoot, 'kb-routing', 'references', 'routing-topology-and-chains.md'), 'utf-8'),
    skillSubModes: loadSkillSubModes(),
  });
  assert.ok(issues.some((i) => i.includes('kb-memory')));
  ok('reconcileTopology 检出 topology 删成员');
} catch (e) { bad('reconcile missing member', e); }

// 9. 对账检出：SKILL.md 假成员（模拟）
try {
  const topology = parseTopology(topologyPath);
  const routingSkill = readFileSync(join(kbRoot, 'kb-routing', 'SKILL.md'), 'utf-8');
  const fakeRouting = routingSkill.replace(
    '| kb-memory |',
    '| kb-fake-member |',
  );
  const docMembers = extractMembersFromRoutingSkill(fakeRouting);
  assert.ok(docMembers.includes('kb-fake-member'));
  const issues = reconcileTopology(topology, {
    routingSkill: fakeRouting,
    readme: readFileSync(join(kbRoot, 'README.md'), 'utf-8'),
    chainsDoc: readFileSync(join(kbRoot, 'kb-routing', 'references', 'routing-topology-and-chains.md'), 'utf-8'),
    skillSubModes: loadSkillSubModes(),
  });
  assert.ok(issues.some((i) => i.includes('kb-fake-member')));
  ok('reconcileTopology 检出 SKILL 假成员');
} catch (e) { bad('reconcile fake member', e); }

// 10. kb-check-topology CLI 全绿
try {
  const r = spawnSync(process.execPath, [checkTopologyCli], { encoding: 'utf-8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  ok('kb-check-topology.mjs CLI exit 0');
} catch (e) { bad('check topology cli', e); }

console.log(`\ntopology test: ${pass} ok, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
