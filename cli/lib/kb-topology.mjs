#!/usr/bin/env node
/**
 * @file kb-topology.mjs — `.kb-topology.yaml` 的唯一解析入口
 * @module skills-def/kb/cli/lib/kb-topology
 *
 * 对齐 kb-manifest.mjs 的地位：其余消费方（doctor / check / 测试）共享此模块，不重复实现解析。
 * Phase 1 只做加载 + schema 校验；resolve/render/flow 属 Phase 2。
 *
 * 加载策略：优先读宿主根下的 `.kb-topology.yaml`（运行时实体），缺失则回退
 * `.kb-topology.example.yaml`（提交模板），与 `.kb-manifest.yaml` 同约定。
 */

import { readFileSync, existsSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { findRepoRoot, repoRoot } from './kb-manifest.mjs';

/** `.kb-topology.yaml`（运行时实体，gitignored）在宿主仓库根的绝对路径 */
export const topologyPath = resolve(repoRoot, '.kb-topology.yaml');

/** `.kb-topology.example.yaml`（提交模板，消费方可 copy 为 topologyPath 后扩展） */
export const exampleTopologyPath = resolve(repoRoot, '.kb-topology.example.yaml');

/** 9 个成员 skill 的 canonical id 列表（不含 kb-routing 调度器） */
export const MEMBER_IDS = [
  'kb-recall',
  'kb-plan',
  'kb-websearch',
  'kb-ext-deepwiki',
  'kb-ext-context7',
  'kb-ext-notion',
  'kb-curate',
  'kb-doctor',
  'kb-memory',
];

/** schema 要求的顶层段 */
export const REQUIRED_TOP_LEVEL_KEYS = [
  'version',
  'nodes',
  'edges',
  'chains',
  'l0_short_circuit',
  'scenarios',
  'human_gates',
];

/**
 * @typedef {object} TopologyLoadResult
 * @property {boolean} ok
 * @property {object|null} data - 解析成功时的拓扑对象
 * @property {string[]} errors - 解析或 schema 校验错误
 * @property {boolean} [missing] - 文件不存在
 * @property {boolean} [malformed] - YAML 解析失败
 */

/**
 * 校验 topology 对象 schema（枚举性结构，不含运行时 resolve）。
 *
 * @param {unknown} data
 * @returns {string[]} 错误列表；空数组表示通过
 */
export function validateTopologySchema(data) {
  const errors = [];
  if (!data || typeof data !== 'object') {
    errors.push('topology 根节点必须是对象');
    return errors;
  }
  /** @type {Record<string, unknown>} */
  const root = /** @type {Record<string, unknown>} */ (data);

  for (const key of REQUIRED_TOP_LEVEL_KEYS) {
    if (!(key in root)) errors.push(`缺少顶层键: ${key}`);
  }

  if (root.version !== 2) {
    errors.push(`version 必须为 2，当前: ${String(root.version)}`);
  }

  const nodes = root.nodes;
  if (nodes && typeof nodes === 'object') {
    const knownKinds = ['skill'];
    /** @type {Record<string, unknown>} */
    const nodeMap = /** @type {Record<string, unknown>} */ (nodes);
    for (const id of MEMBER_IDS) {
      if (!(id in nodeMap)) errors.push(`nodes 缺少节点: ${id}`);
    }
    for (const id of Object.keys(nodeMap)) {
      if (!MEMBER_IDS.includes(id)) errors.push(`nodes 含未知节点: ${id}`);
      const n = nodeMap[id];
      if (!n || typeof n !== 'object') continue;
      /** @type {Record<string, unknown>} */
      const entry = /** @type {Record<string, unknown>} */ (n);
      if (!('kind' in entry)) {
        errors.push(`nodes.${id} 缺少字段: kind`);
      } else if (!knownKinds.includes(String(entry.kind))) {
        errors.push(`nodes.${id} kind 非法: ${String(entry.kind)}（合法值: ${knownKinds.join(', ')}）`);
      }
      if (entry.kind === 'skill' && entry.ref !== id) {
        errors.push(`nodes.${id} ref 必须等于自身 id（期望 ${id}，当前: ${String(entry.ref)}）`);
      }
      for (const field of ['responsibility', 'io', 'constraint_dimension', 'entry_signals']) {
        if (!(field in entry)) errors.push(`nodes.${id} 缺少字段: ${field}`);
      }
    }
  }

  if (Array.isArray(root.scenarios) && root.scenarios.length !== 13) {
    errors.push(`scenarios 必须为 13 条，当前: ${root.scenarios.length}`);
  }

  if (Array.isArray(root.chains)) {
    for (const c of root.chains) {
      if (!c?.id) errors.push('chains 条目缺少 id');
      if (!Array.isArray(c?.hops) || c.hops.length < 2) {
        errors.push(`chains.${c?.id ?? '?'}  hops 必须 ≥2 跳`);
      }
    }
  }

  if (Array.isArray(root.human_gates)) {
    for (const g of root.human_gates) {
      if (g.overridable !== false) {
        errors.push(`human_gates ${g.skill}.${g.stage} 须标记 overridable: false`);
      }
    }
  }

  return errors;
}

/**
 * 按 cwd 定位宿主根并返回拓扑实体路径（优先 `.kb-topology.yaml`，缺失回退 `.kb-topology.example.yaml`）。
 * 回退逻辑与 kb-manifest.mjs 的 existsSync 检查 + 默认值回退同风格。
 *
 * @param {string} [start=process.cwd()]
 * @returns {string}
 */
export function resolveTopologyPath(start = process.cwd()) {
  const root = findRepoRoot(start);
  const livePath = join(root, '.kb-topology.yaml');
  if (existsSync(livePath)) return livePath;
  return join(root, '.kb-topology.example.yaml');
}

/**
 * 从指定路径加载并校验拓扑文件。
 * 不传 filePath 时优先读宿主根 `.kb-topology.yaml`，缺失则回退 `.kb-topology.example.yaml`。
 *
 * @param {string} [filePath]
 * @returns {TopologyLoadResult}
 */
export function loadTopology(filePath) {
  const activePath = filePath ?? resolveTopologyPath();
  if (!existsSync(activePath)) {
    return { ok: false, data: null, errors: [`拓扑文件不存在: ${activePath}`], missing: true };
  }
  let raw;
  try {
    raw = readFileSync(activePath, 'utf-8');
  } catch (e) {
    return {
      ok: false,
      data: null,
      errors: [`读取拓扑文件失败: ${/** @type {Error} */ (e).message}`],
      malformed: true,
    };
  }
  let data;
  try {
    data = parseYaml(raw);
  } catch (e) {
    return {
      ok: false,
      data: null,
      errors: [`拓扑文件 YAML 解析失败: ${/** @type {Error} */ (e).message}`],
      malformed: true,
    };
  }
  const schemaErrors = validateTopologySchema(data);
  if (schemaErrors.length > 0) {
    return { ok: false, data: /** @type {object} */ (data), errors: schemaErrors, malformed: true };
  }
  return { ok: true, data: /** @type {object} */ (data), errors: [] };
}

/**
 * 解析拓扑文件（便捷入口：成功返回 data，失败抛错）。
 * 不传 filePath 时使用 resolveTopologyPath() 的优先→回退策略。
 *
 * @param {string} [filePath]
 * @returns {object}
 */
export function parseTopology(filePath) {
  const result = loadTopology(filePath);
  if (!result.ok) {
    throw new Error(result.errors.join('; '));
  }
  return /** @type {object} */ (result.data);
}
