#!/usr/bin/env node
/**
 * @file kb-check-topology.mjs — `.kb-topology.base.yaml` ↔ README 单向对账（无 LLM）
 * @module cli/kb-check-topology
 *
 * 对账真相源 = `.kb-topology.base.yaml`（基础生产真相源，9 生产 skill / 路由场景 / 链谱均在此）；
 * `.kb-topology.example.yaml` 是 extends 继承演示，不参与生产对账。base 不符即报错，防止提交物漂移。
 * 注意：本对账不锁 base 的绝对场景数，只校验 README 镜像与 base 双向一致（行数相等 + 逐行 route_to 一致）——
 * base 合法增删路由场景无需回改此文件，只要 README 速查表同步跟改即绿。
 *
 * 用法: node cli/kb-check-topology.mjs
 */

import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  loadTopology, baseTopologyPath, getMemberIds, getNodeIds, getRouterId, getVirtualNodes,
} from './lib/kb-topology.mjs';
import { validateTopologyExtended, getSpectrumChainIds } from './domain/kb-topology-validate.mjs';
import { ok as okPrint, fail as failPrint } from './lib/output.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const kbRoot = resolve(__dirname, '..');

let errors = 0;
let checks = 0;
/** @param {string} m @returns {void} */
const ok = (m) => { checks++; okPrint(m); };
/** @param {string} m @returns {void} */
const fail = (m) => { checks++; errors++; failPrint(m); };

/**
 * 从 topology 派生合法路由 id 集（成员 ∪ 调度器 ∪ 虚拟节点），按长度降序供归一化匹配用
 * （长 id 优先，避免 `external-sources` 抢先命中 `external-sources-cross` 的场景）。
 *
 * @param {object} topology
 * @returns {string[]}
 */
function deriveRouteIds(topology) {
  // 可路由 id 集 = 节点(cli.nodes) ∪ 调度器 ∪ 虚拟 hop；route_to 指向节点，故用 getNodeIds 而非 skill 配置。
  const ids = new Set([...getNodeIds(topology), getRouterId(topology), ...getVirtualNodes(topology)]);
  return [...ids].sort((a, b) => b.length - a.length);
}

/**
 * 把自由文本（README 单元格 / topology.route_to）归一化为 topology 合法路由 id：
 * 取第一个作为子串出现的 id；都不含时按既有兜底（去括号 trim）。
 *
 * @param {string} text
 * @param {string[]} routeIds 已按长度降序排列（deriveRouteIds 产出）
 * @returns {string}
 */
function normalizeRouteId(text, routeIds) {
  const s = String(text);
  for (const id of routeIds) {
    if (s.includes(id)) return id;
  }
  return s.replace(/\(.*\)/, '').trim();
}

/**
 * 从 README 场景速查表抽取 { label, route_to }。
 *
 * @param {string} content
 * @param {object} topology 用于派生合法路由 id 集（归一化用，见 deriveRouteIds）
 * @returns {{ label: string, route_to: string }[]}
 */
export function extractScenariosFromReadme(content, topology) {
  const idx = content.indexOf('### 场景 → Skill 路由速查表');
  if (idx < 0) return [];
  const lines = content.slice(idx).split('\n');
  const headerIdx = lines.findIndex((l) => l.includes('场景') && l.includes('路由到'));
  if (headerIdx < 0) return [];
  const routeIds = deriveRouteIds(topology);
  const rows = [];
  for (let i = headerIdx + 2; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim().startsWith('|')) break;
    const cells = line.split('|').map((c) => c.trim()).filter(Boolean);
    if (cells.length < 3 || cells[0] === '---') continue;
    const routeRaw = cells[2];
    const route_to = normalizeRouteId(routeRaw, routeIds);
    rows.push({ label: cells[0], route_to });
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
 * @param {object} topology
 * @returns {Record<string, string[]>}
 */
export function loadSkillSubModes(topology) {
  /** @type {Record<string, string[]>} */
  const out = {};
  for (const id of getMemberIds(topology)) {
    const path = join(kbRoot, 'skills-def', 'skills', id, 'SKILLS.md');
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
 * @param {{ readme: string, chainsDoc: string, skillSubModes: Record<string, string[]> }} sources
 * @returns {string[]} 错误消息列表
 */
export function reconcileTopology(topology, sources) {
  const issues = [];

  const readmeScenarios = extractScenariosFromReadme(sources.readme, topology);
  // 对账仅认路由场景：cli.scenarios 混有短路型（category==='短路型'，route_to:'skip'），须过滤
  // 掉才能与 README「场景 → Skill 路由速查表」的行数对齐（该表不收录短路型判据）。
  const topoScenarios = (topology.cli?.scenarios ?? []).filter((s) => s.category !== '短路型');
  const routeIds = deriveRouteIds(topology);
  // 结构不变量 = README 镜像 ↔ base 双向一致，不锁 base 的绝对场景数：base 合法增删路由场景时无需手改此处魔数，
  // 只需 README 速查表同步跟改即绿；两侧行数不等 = 镜像漂移（README 漏改/多改，或 section 被改错）。
  if (readmeScenarios.length !== topoScenarios.length) {
    issues.push(`README 场景速查表 ${readmeScenarios.length} 行 ↔ cli.scenarios ${topoScenarios.length} 路由场景，行数不一致（镜像漂移）`);
  }
  for (let i = 0; i < Math.min(readmeScenarios.length, topoScenarios.length); i++) {
    const r = readmeScenarios[i];
    const t = topoScenarios[i];
    const normRoute = (v) => normalizeRouteId(v, routeIds);
    if (normRoute(r.route_to) !== normRoute(t.route_to)) {
      issues.push(`场景「${r.label}」路由漂移: README→${r.route_to}, topology→${t.route_to}`);
    }
  }

  for (const [skillId, modes] of Object.entries(sources.skillSubModes)) {
    const topoModes = topology.skills?.[skillId]?.sub_modes ?? [];
    for (const m of modes) {
      if (!topoModes.includes(m)) issues.push(`skills.${skillId}.sub_modes 缺少 SKILL frontmatter 子模式: ${m}`);
    }
    for (const m of topoModes) {
      if (modes.length > 0 && !modes.includes(m)) {
        issues.push(`skills.${skillId}.sub_modes 多余子模式 ${m}（SKILL frontmatter 未声明）`);
      }
    }
  }

  const chainNums = extractChainSpectrumNumbers(sources.chainsDoc);
  const spectrumByNum = new Map(getSpectrumChainIds(topology).map((s) => [s.num, s.id]));
  for (const num of chainNums) {
    if (!spectrumByNum.has(num)) {
      issues.push(`cli.flow.machines 缺少链谱 ${num} 对应条目（spectrum 须为 ${num}）`);
    }
  }

  return issues;
}

// 仅作为主模块执行时才跑 CLI：顶层 process.exit 会把静态 import 本文件的测试进程无声杀死（exit 0 假绿），
// 2026-07-04 实测 cli.test/topology.test 因此从未真正执行过断言——库用途必须走此闸门。
const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) runCheckTopologyCli();

/** check-topology CLI 主流程（对账 + 生成物 sync，错误数决定退出码）。 @returns {void} */
function runCheckTopologyCli() {
console.log('KB Topology Reconciliation (.kb-topology.base.yaml ↔ 文档镜像)');
console.log('='.repeat(50));

const loaded = loadTopology(baseTopologyPath);
if (!loaded.ok) {
  for (const e of loaded.errors) fail(e);
  console.log(`\nChecks: ${checks}, Errors: ${errors}`);
  process.exit(1);
}
const extErrors = validateTopologyExtended(loaded.data);
if (extErrors.length === 0) {
  ok('.kb-topology.base.yaml schema + 结构校验通过');
} else {
  for (const e of extErrors) fail(e);
}

const readme = readFileSync(join(kbRoot, 'README.md'), 'utf-8');
// routing doc 落在 router skill 的 references 下；router id 从拓扑读，不硬编码 skill 名（边界防火墙）。
const chainsDoc = readFileSync(
  join(kbRoot, 'skills-def', 'skills', getRouterId(loaded.data), 'references', 'routing-topology-and-chains.md'),
  'utf-8',
);
const skillSubModes = loadSkillSubModes(loaded.data);

console.log('\n[D] topology ↔ 文档对账');
const reconcileIssues = reconcileTopology(loaded.data, {
  readme,
  chainsDoc,
  skillSubModes,
});
if (reconcileIssues.length === 0) {
  ok('子模式 / 场景 / 链谱 与文档镜像一致');
} else {
  for (const issue of reconcileIssues) fail(issue);
}

console.log('');
console.log(`Checks: ${checks}, Errors: ${errors}`);
process.exit(errors > 0 ? 1 : 0);
}
