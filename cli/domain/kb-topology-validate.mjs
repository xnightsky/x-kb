#!/usr/bin/env node
/**
 * @file kb-topology-validate.mjs — 拓扑文件扩展校验（schema + 结构约束）
 * @module cli/domain/kb-topology-validate
 *
 * 供 kb-cli validate 与 loadTopology 消费；文档对账留在 kb-check-topology.mjs。
 */

import { validateTopologySchema } from '../lib/kb-topology.mjs';

/** 学 GH Actions：单链最大跳数（workflow 嵌套深度类比） */
export const MAX_CHAIN_HOPS = 20;

/** 链谱条目总数硬上限 */
export const MAX_CHAINS = 50;

/** 链内相邻重复 hop 视为自环（禁止） */
export const FORBID_ADJACENT_DUPLICATE_HOPS = true;

/** 链谱中非成员、非虚拟节点的 hop 前缀白名单 */
export const VIRTUAL_HOP_NODES = new Set([
  'external-sources',
  'external-sources-cross',
  'comparison-matrix',
  'business-implement',
  'business-fix',
  'business-spike',
  'persist',
  'kb-routing',
]);

/**
 * 判断 hop 是否为合法节点（成员 skill 或已知虚拟节点）。
 *
 * @param {string} hop
 * @param {Set<string>} memberSet
 * @returns {boolean}
 */
export function isValidHopNode(hop, memberSet) {
  if (memberSet.has(hop)) return true;
  if (VIRTUAL_HOP_NODES.has(hop)) return true;
  if (hop.startsWith('kb-') && hop !== 'kb-routing') return false;
  return true;
}

/**
 * 扩展校验：在 schema 之上检查跳数上限、成员存在性、闸门、链内自环。
 *
 * @param {unknown} data
 * @returns {string[]} 错误列表；空数组表示通过
 */
export function validateTopologyExtended(data) {
  const errors = validateTopologySchema(data);
  if (!data || typeof data !== 'object') return errors;

  /** @type {Record<string, unknown>} */
  const root = /** @type {Record<string, unknown>} */ (data);
  const memberSet = new Set(Object.keys(/** @type {Record<string, unknown>} */ (root.nodes ?? {})));

  const chains = root.chains;
  if (Array.isArray(chains)) {
    if (chains.length > MAX_CHAINS) {
      errors.push(`chains 条目数 ${chains.length} 超过硬上限 ${MAX_CHAINS}`);
    }
    for (const c of chains) {
      const id = c?.id ?? '?';
      const hops = c?.hops;
      if (!Array.isArray(hops)) continue;
      if (hops.length > MAX_CHAIN_HOPS) {
        errors.push(`chains.${id} 跳数 ${hops.length} 超过硬上限 ${MAX_CHAIN_HOPS}`);
      }
      for (let i = 0; i < hops.length; i++) {
        const hop = hops[i];
        if (typeof hop !== 'string') {
          errors.push(`chains.${id} hops[${i}] 必须是字符串`);
          continue;
        }
        if (!isValidHopNode(hop, memberSet)) {
          errors.push(`chains.${id} hops[${i}] 未知节点: ${hop}`);
        }
        if (FORBID_ADJACENT_DUPLICATE_HOPS && i > 0 && hops[i] === hops[i - 1]) {
          errors.push(`chains.${id} hops[${i}] 与前一跳相同（自环）: ${hop}`);
        }
      }
    }
  }

  const edges = root.edges;
  if (Array.isArray(edges)) {
    for (const e of edges) {
      const from = e?.from;
      const to = e?.to;
      if (from && from.startsWith('kb-') && from !== 'kb-routing' && !memberSet.has(from)) {
        errors.push(`edges from 引用未知成员: ${from}`);
      }
      if (to && to.startsWith('kb-') && to !== 'kb-routing' && !memberSet.has(to)
          && to !== 'external-sources' && to !== 'nodes') {
        errors.push(`edges to 引用未知成员: ${to}`);
      }
    }
  }

  if (Array.isArray(root.scenarios)) {
    for (const s of root.scenarios) {
      const route = s?.route_to;
      if (!route) continue;
      if (route === 'kb-routing') continue;
      if (route.startsWith('kb-') && !memberSet.has(route)) {
        errors.push(`scenarios.${s?.id ?? '?'} route_to 未知成员: ${route}`);
      }
    }
  }

  return errors;
}

/**
 * 从 topology 抽取附录链谱编号 → id 映射（替代硬编码第二真相源）。
 *
 * @param {object} topology
 * @returns {{ num: number, id: string }[]}
 */
export function getSpectrumChainIds(topology) {
  return (topology.chains ?? [])
    .map((c) => {
      const m = String(c.source ?? '').match(/链谱\s+(\d+)/);
      return m ? { num: Number(m[1]), id: c.id } : null;
    })
    .filter(Boolean)
    .sort((a, b) => a.num - b.num);
}

/**
 * 从 topology 读取 L0 判据 id 列表。
 *
 * @param {object} topology
 * @returns {string[]}
 */
export function getL0Ids(topology) {
  return (topology.l0_short_circuit ?? []).map((x) => x.id);
}

/**
 * 从 topology 读取人批闸门 skill.stage 列表。
 *
 * @param {object} topology
 * @returns {{ skill: string, stage: string }[]}
 */
export function getRequiredHumanGates(topology) {
  return (topology.human_gates ?? []).map((g) => ({ skill: g.skill, stage: g.stage }));
}
