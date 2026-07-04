#!/usr/bin/env node
/**
 * @file kb-topology-flow.mjs — topology.chains → kb-flow 链字符串实例化
 * @module skills-def/kb/cli/domain/kb-topology-flow
 */

import { HOP_TO_FLOW_NODE, hopToFlowNode } from '../lib/skill-map.mjs';
export { HOP_TO_FLOW_NODE, hopToFlowNode };

/**
 * 从 topology.chains 实例化 kb-flow 逗号链（≥2 跳）。
 *
 * @param {object} topology
 * @param {string} chainId
 * @returns {string}
 */
export function instantiateChainFromTopology(topology, chainId) {
  const chain = (topology.chains ?? []).find((c) => c.id === chainId);
  if (!chain) throw new Error(`未知链谱: ${chainId}`);
  const hops = chain.hops ?? [];
  if (hops.length < 2) {
    throw new Error(`链谱 ${chainId} 仅 ${hops.length} 跳，flow 至少需要 2 跳`);
  }
  return hops.map(hopToFlowNode).join(',');
}

/**
 * 列出可用链谱 id（供 flow start --chain 提示）。
 *
 * @param {object} topology
 * @returns {string[]}
 */
export function listChainIds(topology) {
  return (topology.chains ?? [])
    .filter((c) => Array.isArray(c.hops) && c.hops.length >= 2)
    .map((c) => c.id);
}
