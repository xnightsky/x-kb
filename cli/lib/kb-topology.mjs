#!/usr/bin/env node
/**
 * @file kb-topology.mjs — topology.yaml 的唯一解析入口
 * @module skills-def/kb/cli/lib/kb-topology
 *
 * 对齐 kb-manifest.mjs 的地位：其余消费方（doctor / check / 测试）共享此模块，不重复实现解析。
 * Phase 1 只做加载 + schema 校验；resolve/render/flow 属 Phase 2。
 */

import { readFileSync, existsSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { findRepoRoot, repoRoot } from './kb-manifest.mjs';

/** topology.yaml 在宿主仓库根的绝对路径 */
export const topologyPath = resolve(repoRoot, 'topology.yaml');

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
  'members',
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

  if (root.version !== 1) {
    errors.push(`version 必须为 1，当前: ${String(root.version)}`);
  }

  const members = root.members;
  if (members && typeof members === 'object') {
    /** @type {Record<string, unknown>} */
    const memberMap = /** @type {Record<string, unknown>} */ (members);
    for (const id of MEMBER_IDS) {
      if (!(id in memberMap)) errors.push(`members 缺少成员: ${id}`);
    }
    for (const id of Object.keys(memberMap)) {
      if (!MEMBER_IDS.includes(id)) errors.push(`members 含未知成员: ${id}`);
      const m = memberMap[id];
      if (!m || typeof m !== 'object') continue;
      /** @type {Record<string, unknown>} */
      const entry = /** @type {Record<string, unknown>} */ (m);
      for (const field of ['responsibility', 'io', 'constraint_dimension', 'entry_signals']) {
        if (!(field in entry)) errors.push(`members.${id} 缺少字段: ${field}`);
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
 * 从指定路径加载并校验 topology.yaml。
 *
 * @param {string} [filePath=topologyPath]
 * @returns {TopologyLoadResult}
 */
export function loadTopology(filePath = topologyPath) {
  if (!existsSync(filePath)) {
    return { ok: false, data: null, errors: [`topology.yaml 不存在: ${filePath}`], missing: true };
  }
  let raw;
  try {
    raw = readFileSync(filePath, 'utf-8');
  } catch (e) {
    return {
      ok: false,
      data: null,
      errors: [`读取 topology.yaml 失败: ${/** @type {Error} */ (e).message}`],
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
      errors: [`topology.yaml YAML 解析失败: ${/** @type {Error} */ (e).message}`],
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
 * 解析 topology（便捷入口：成功返回 data，失败抛错）。
 *
 * @param {string} [filePath=topologyPath]
 * @returns {object}
 */
export function parseTopology(filePath = topologyPath) {
  const result = loadTopology(filePath);
  if (!result.ok) {
    throw new Error(result.errors.join('; '));
  }
  return /** @type {object} */ (result.data);
}

/**
 * 按 cwd 定位宿主根并返回 topology 路径（供测试注入临时目录）。
 *
 * @param {string} [start=process.cwd()]
 * @returns {string}
 */
export function resolveTopologyPath(start = process.cwd()) {
  return join(findRepoRoot(start), 'topology.yaml');
}
