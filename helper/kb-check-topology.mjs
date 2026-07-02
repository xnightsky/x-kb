#!/usr/bin/env node
/**
 * @file kb-check-topology.mjs — topology.yaml ↔ SKILL.md/README 单向对账（无 LLM）
 * @module skills-def/kb/helper/kb-check-topology
 *
 * 机器化 kb-routing Boundaries「决策表与成员清单是路由真相源」条款：
 * 数据为源、文档为镜——漂移即报错，不做 MD 反向生成。
 *
 * 用法: node helper/kb-check-topology.mjs
 */

import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadTopology, MEMBER_IDS } from './kb-topology.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const kbRoot = resolve(__dirname, '..');

let errors = 0;
let checks = 0;
/** @param {string} m @returns {void} */
const ok = (m) => { checks++; console.log(`✓ ${m}`); };
/** @param {string} m @returns {void} */
const fail = (m) => { checks++; errors++; console.log(`✗ ${m}`); };

/**
 * 从 kb-routing/SKILL.md 成员清单表抽取 kb-* 成员 id。
 *
 * @param {string} content
 * @returns {string[]}
 */
export function extractMembersFromRoutingSkill(content) {
  const idx = content.indexOf('## 成员清单');
  if (idx < 0) return [];
  const nextIdx = content.indexOf('\n## ', idx + 1);
  const section = nextIdx >= 0 ? content.slice(idx, nextIdx) : content.slice(idx);
  const ids = [];
  for (const m of section.matchAll(/\|\s*(kb-[a-z0-9-]+)\s*\|/g)) {
    if (m[1] !== 'kb-routing') ids.push(m[1]);
  }
  return [...new Set(ids)];
}

/**
 * 从 README 场景速查表抽取 { label, route_to, sub_mode, default_depth }。
 *
 * @param {string} content
 * @returns {{ label: string, route_to: string, sub_mode: string|null, default_depth: string|null }[]}
 */
export function extractScenariosFromReadme(content) {
  const idx = content.indexOf('### 场景 → Skill 路由速查表');
  if (idx < 0) return [];
  const lines = content.slice(idx).split('\n');
  const headerIdx = lines.findIndex((l) => l.includes('场景') && l.includes('路由到'));
  if (headerIdx < 0) return [];
  const rows = [];
  for (let i = headerIdx + 2; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim().startsWith('|')) break;
    const cells = line.split('|').map((c) => c.trim()).filter(Boolean);
    if (cells.length < 5 || cells[0] === '---') continue;
    const routeRaw = cells[2];
    let route_to = routeRaw;
    if (routeRaw.includes('kb-routing')) route_to = 'kb-routing';
    else if (routeRaw.includes('kb-websearch')) route_to = 'kb-websearch';
    else {
      const m = routeRaw.match(/^(kb-[a-z0-9-]+)/);
      route_to = m ? m[1] : routeRaw;
    }
    let sub_mode = cells[3];
    if (routeRaw.includes('comparison') || routeRaw.includes('排链')) sub_mode = 'comparison';
    else if (sub_mode === '—' || sub_mode === '') sub_mode = null;
    else if (sub_mode.includes('→')) sub_mode = 'scan';
    let default_depth = cells[4];
    if (default_depth === '—' || default_depth === '') default_depth = null;
    rows.push({ label: cells[0], route_to, sub_mode, default_depth });
  }
  return rows;
}

/**
 * 从 routing-topology-and-chains.md 抽取链谱编号（1–5）。
 *
 * @param {string} content
 * @returns {number[]}
 */
export function extractChainSpectrumNumbers(content) {
  const nums = [];
  for (const m of content.matchAll(/\*\*链谱\s+(\d+)/g)) nums.push(Number(m[1]));
  return [...new Set(nums)].sort((a, b) => a - b);
}

/**
 * 从各成员 SKILL.md frontmatter 抽取 sub_modes。
 *
 * @returns {Record<string, string[]>}
 */
export function loadSkillSubModes() {
  /** @type {Record<string, string[]>} */
  const out = {};
  for (const id of MEMBER_IDS) {
    const path = join(kbRoot, id, 'SKILL.md');
    if (!existsSync(path)) continue;
    const content = readFileSync(path, 'utf-8');
    const m = content.match(/^sub_modes:\s*\[([^\]]*)\]/m);
    out[id] = m ? m[1].split(',').map((s) => s.trim()).filter(Boolean) : [];
  }
  return out;
}

/**
 * 对账 topology 与文档镜像（纯函数，供测试调用）。
 *
 * @param {object} topology
 * @param {{ routingSkill: string, readme: string, chainsDoc: string, skillSubModes: Record<string, string[]> }} sources
 * @returns {string[]} 错误消息列表
 */
export function reconcileTopology(topology, sources) {
  const issues = [];
  const docMembers = extractMembersFromRoutingSkill(sources.routingSkill);
  const topoMembers = Object.keys(topology.members ?? {});

  for (const id of MEMBER_IDS) {
    if (!topoMembers.includes(id)) issues.push(`topology.members 缺少文档成员: ${id}`);
    if (!docMembers.includes(id)) issues.push(`kb-routing/SKILL.md 成员清单缺少 topology 成员: ${id}`);
  }
  for (const id of docMembers) {
    if (!MEMBER_IDS.includes(id)) issues.push(`kb-routing/SKILL.md 出现未入 topology 的成员: ${id}`);
  }
  for (const id of topoMembers) {
    if (!docMembers.includes(id)) issues.push(`topology 成员 ${id} 未在 kb-routing/SKILL.md 成员清单出现`);
  }

  const readmeScenarios = extractScenariosFromReadme(sources.readme);
  const topoScenarios = topology.scenarios ?? [];
  if (readmeScenarios.length !== 13) {
    issues.push(`README 场景速查表行数异常: ${readmeScenarios.length}（期望 13）`);
  }
  if (topoScenarios.length !== 13) {
    issues.push(`topology.scenarios 行数: ${topoScenarios.length}（期望 13）`);
  }
  for (let i = 0; i < Math.min(readmeScenarios.length, topoScenarios.length); i++) {
    const r = readmeScenarios[i];
    const t = topoScenarios[i];
    const normRoute = (v) => {
      if (String(v).includes('routing') || String(v).includes('排链')) return 'kb-routing';
      if (String(v).includes('websearch')) return 'kb-websearch';
      return String(v).replace(/\(.*\)/, '').trim();
    };
    if (normRoute(r.route_to) !== normRoute(t.route_to)) {
      issues.push(`场景「${r.label}」路由漂移: README→${r.route_to}, topology→${t.route_to}`);
    }
    if (String(r.sub_mode) !== String(t.sub_mode)) {
      issues.push(`场景「${r.label}」子模式漂移: README→${r.sub_mode}, topology→${t.sub_mode}`);
    }
    if (r.default_depth !== t.default_depth && !(r.default_depth === null && t.default_depth === null)) {
      if (String(r.default_depth) !== String(t.default_depth)) {
        issues.push(`场景「${r.label}」默认深度漂移: README→${r.default_depth}, topology→${t.default_depth}`);
      }
    }
  }

  for (const [skillId, modes] of Object.entries(sources.skillSubModes)) {
    const topoModes = topology.members?.[skillId]?.sub_modes ?? [];
    for (const m of modes) {
      if (!topoModes.includes(m)) issues.push(`topology.members.${skillId}.sub_modes 缺少 SKILL frontmatter 子模式: ${m}`);
    }
    for (const m of topoModes) {
      if (modes.length > 0 && !modes.includes(m)) {
        issues.push(`topology.members.${skillId}.sub_modes 多余子模式 ${m}（SKILL frontmatter 未声明）`);
      }
    }
  }

  const chainNums = extractChainSpectrumNumbers(sources.chainsDoc);
  const topoChainIds = new Set((topology.chains ?? []).map((c) => c.id));
  const expectedSpectrumIds = [
    'third-party-integration',
    'defect-remediation',
    'tech-selection-spike',
    'kb-maintenance-loop',
    'large-refactor',
  ];
  for (let i = 0; i < chainNums.length; i++) {
    const expectedId = expectedSpectrumIds[i];
    if (expectedId && !topoChainIds.has(expectedId)) {
      issues.push(`topology.chains 缺少链谱 ${chainNums[i]} 对应条目: ${expectedId}`);
    }
  }

  const l0Ids = new Set((topology.l0_short_circuit ?? []).map((x) => x.id));
  for (const id of ['mechanical', 'confidence_sufficient', 'duplicate_recall', 'user_declined', 'pure_output', 'small_known_change']) {
    if (!l0Ids.has(id)) issues.push(`topology.l0_short_circuit 缺少判据: ${id}`);
  }

  const gates = topology.human_gates ?? [];
  for (const req of [
    { skill: 'kb-curate', stage: 'propose' },
    { skill: 'kb-curate', stage: 'execute' },
    { skill: 'kb-memory', stage: 'calibrate' },
  ]) {
    const g = gates.find((x) => x.skill === req.skill && x.stage === req.stage);
    if (!g) issues.push(`human_gates 缺少 ${req.skill}.${req.stage}`);
    else if (g.overridable !== false) issues.push(`human_gates ${req.skill}.${req.stage} 须 overridable: false`);
  }

  return issues;
}

console.log('KB Topology Reconciliation (topology.yaml ↔ 文档镜像)');
console.log('='.repeat(50));

const loaded = loadTopology();
if (!loaded.ok) {
  for (const e of loaded.errors) fail(e);
  console.log(`\nChecks: ${checks}, Errors: ${errors}`);
  process.exit(1);
}
ok('topology.yaml schema 校验通过');

const routingSkill = readFileSync(join(kbRoot, 'kb-routing', 'SKILL.md'), 'utf-8');
const readme = readFileSync(join(kbRoot, 'README.md'), 'utf-8');
const chainsDoc = readFileSync(
  join(kbRoot, 'kb-routing', 'references', 'routing-topology-and-chains.md'),
  'utf-8',
);
const skillSubModes = loadSkillSubModes();

console.log('\n[D] topology ↔ 文档对账');
const reconcileIssues = reconcileTopology(loaded.data, {
  routingSkill,
  readme,
  chainsDoc,
  skillSubModes,
});
if (reconcileIssues.length === 0) {
  ok('成员 / 子模式 / 场景 / 链谱 / L0 / 人批闸门 与文档镜像一致');
} else {
  for (const issue of reconcileIssues) fail(issue);
}

console.log('');
console.log(`Checks: ${checks}, Errors: ${errors}`);
process.exit(errors > 0 ? 1 : 0);
