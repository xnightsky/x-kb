#!/usr/bin/env node
/**
 * @file kb-topology.mjs — `.kb-topology.yaml` 的唯一解析入口
 * @module cli/lib/kb-topology
 *
 * 作为 topology 的唯一解析入口：其余消费方（doctor / check / 测试）共享此模块，不重复实现解析。
 * Phase 1 只做加载 + schema 校验；resolve/render/flow 属 Phase 2。
 *
 * 加载策略：env `X_KB_CONFIG`（存在则）覆盖 → 宿主根 `.kb-topology.yaml`（运行时实体）
 * → 回退 `.kb-topology.example.yaml`（提交模板）。
 */

import { readFileSync, existsSync } from 'node:fs';
import { resolve, join, dirname, isAbsolute } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { findRepoRoot, repoRoot } from './kb-paths.mjs';
import { expandExtends } from './kb-topology-extends.mjs';

/** 默认虚拟 hop 节点（抽象 wiring 词汇，非 skill 名）。可被 topology.virtual_nodes 覆盖。 */
export const DEFAULT_VIRTUAL_NODES = [
  'external-sources',
  'external-sources-cross',
  'comparison-matrix',
  'business-implement',
  'business-fix',
  'business-spike',
  'persist',
];

/** @param {object} topology @returns {string} 调度器节点 id */
export function getRouterId(topology) {
  return topology?.router ?? 'kb-routing'; // boundary-allow
}

/** @param {object} topology @returns {Set<string>} 虚拟 hop 节点集（含调度器 id，供 hop 合法性判断） */
export function getVirtualNodes(topology) {
  const list = topology?.virtual_nodes ?? DEFAULT_VIRTUAL_NODES;
  return new Set([...list, getRouterId(topology)]);
}

/**
 * 调用方上下文覆盖：env `X_KB_CONFIG` 指定运行时拓扑文件位置（相对路径按宿主根解析）。
 * 返回覆盖的绝对路径；未设置返回 null。属通用 caller-context 覆盖（AGENTS.md 允许「外侧覆盖」），
 * 只承载「文件在哪」，不含任何宿主专属语义。参照 x-basalt 的 `X_BASALT_DIR`。
 *
 * @param {string} [root=repoRoot]
 * @returns {string|null}
 */
export function envTopologyOverride(root = repoRoot) {
  const override = process.env.X_KB_CONFIG;
  if (!override || override.trim() === '') return null;
  return isAbsolute(override) ? override : resolve(root, override);
}

/** `.kb-topology.yaml`（运行时实体，gitignored）绝对路径；env `X_KB_CONFIG` 覆盖优先（写动词的默认落盘目标）。 */
export const topologyPath = envTopologyOverride() ?? resolve(repoRoot, '.kb-topology.yaml');

/** `.kb-topology.example.yaml`（提交模板，消费方可 copy 为 topologyPath 后扩展） */
export const exampleTopologyPath = resolve(repoRoot, '.kb-topology.example.yaml');

/** `.kb-topology.base.yaml`（基础生产真相源，被 example 与运行时实体通过 extends 继承） */
export const baseTopologyPath = resolve(repoRoot, '.kb-topology.base.yaml');

/**
 * 成员 skill 的 canonical id 列表 —— 从加载后的 topology nodes 段派生（唯一真相源）。
 * nodes 段只含成员节点；调度器与虚拟 hop 不在其中。
 *
 * @param {object} topology
 * @returns {string[]}
 */
export function getMemberIds(topology) {
  return Object.keys(topology?.nodes ?? {});
}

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
    const knownKinds = ['skill', 'prompt', 'script'];
    /** @type {Record<string, unknown>} */
    const nodeMap = /** @type {Record<string, unknown>} */ (nodes);
    for (const id of Object.keys(nodeMap)) {
      const n = nodeMap[id];
      if (!n || typeof n !== 'object') continue;
      /** @type {Record<string, unknown>} */
      const entry = /** @type {Record<string, unknown>} */ (n);
      if (!('kind' in entry)) {
        errors.push(`nodes.${id} 缺少字段: kind`);
        continue;
      }
      const kind = String(entry.kind);
      if (!knownKinds.includes(kind)) {
        errors.push(`nodes.${id} kind 非法: ${kind}（合法值: ${knownKinds.join(', ')}）`);
        continue;
      }

      if (kind === 'skill') {
        if (entry.ref !== id) {
          errors.push(`nodes.${id} ref 必须等于自身 id（期望 ${id}，当前: ${String(entry.ref)}）`);
        }
        for (const field of ['responsibility', 'io', 'constraint_dimension', 'entry_signals']) {
          if (!(field in entry)) errors.push(`nodes.${id} 缺少字段: ${field}`);
        }
      } else if (kind === 'prompt') {
        const hasPayload = entry.payload !== undefined && String(entry.payload).trim() !== '';
        const hasPath = entry.path !== undefined && String(entry.path).trim() !== '';
        if (!hasPayload && !hasPath) {
          errors.push(`nodes.${id} kind:prompt 需 payload 或 path 其一非空`);
        } else if (hasPayload && hasPath) {
          errors.push(`nodes.${id} kind:prompt 的 payload 与 path 不可同时给出`);
        }
      } else if (kind === 'script') {
        if (!entry.run || String(entry.run).trim() === '') {
          errors.push(`nodes.${id} kind:script 缺少或为空: run`);
        }
      }

      // gate 仅 script 可带
      if ('gate' in entry && kind !== 'script') {
        errors.push(`nodes.${id} gate 仅允许 kind:script，当前 kind:${kind}`);
      }
      if (entry.gate === true) {
        if (!entry.enforce || !['soft', 'hook'].includes(String(entry.enforce))) {
          errors.push(`nodes.${id} gate:true 但 enforce 缺失或非法（须为 soft 或 hook）`);
        }
      }
    }
  }

  if (Array.isArray(root.scenarios)) {
    // 收集所有 node id、chains id 与虚拟 hop 节点供 chain 引用校验
    const allNodeIds = new Set(Object.keys(/** @type {Record<string,unknown>} */ (root.nodes || {})));
    const allChainIds = new Set((root.chains || []).map((c) => c?.id).filter(Boolean));
    const virtualNodes = getVirtualNodes(root);

    for (const s of root.scenarios) {
      if (!s.signal || typeof s.signal !== 'string' || String(s.signal).trim() === '') {
        errors.push(`scenarios.${s?.id ?? '?'} signal 必须为非空字符串`);
      }
      if (!Array.isArray(s.chain) || s.chain.length === 0) {
        errors.push(`scenarios.${s?.id ?? '?'} chain 必须为非空数组`);
      } else {
        for (const cid of s.chain) {
          if (!allNodeIds.has(cid) && !allChainIds.has(cid) && !virtualNodes.has(cid)) {
            errors.push(`scenarios.${s?.id ?? '?'} chain 成员 ${cid} 未声明（不在 nodes、chains 或虚拟节点列表中）`);
          }
        }
      }
    }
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
    const validEnforce = new Set(['soft', 'hook']);
    for (const g of root.human_gates) {
      if (g.overridable !== false) {
        errors.push(`human_gates ${g.skill}.${g.stage} 须标记 overridable: false`);
      }
      if (!g.enforce || !validEnforce.has(String(g.enforce))) {
        errors.push(`human_gates ${g.skill}.${g.stage} enforce 缺失或非法（须为 soft 或 hook）`);
      }
    }
  }

  return errors;
}

/**
 * 按 cwd 定位宿主根并返回拓扑实体路径（优先 `.kb-topology.yaml`，缺失回退 `.kb-topology.example.yaml`）。
 *
 * @param {string} [start=process.cwd()]
 * @returns {string}
 */
export function resolveTopologyPath(start = process.cwd()) {
  const root = findRepoRoot(start);
  // env 覆盖优先，但仅当目标存在才采用：全局 $PROFILE 里的 X_KB_CONFIG 会对所有仓库生效，
  // 存在性守卫让没有该实体的仓库自然回退到自身根 `.kb-topology.yaml` / example（防外部 env 污染）。
  const override = envTopologyOverride(root);
  if (override && existsSync(override)) return override;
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
  // extends 展开须在 schema 校验之前：派生文件可只写 extends + 扩展，展开后才满足强制段
  try {
    data = expandExtends(data, dirname(activePath));
  } catch (e) {
    return {
      ok: false,
      data: null,
      errors: [`extends 展开失败: ${/** @type {Error} */ (e).message}`],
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
