#!/usr/bin/env node
/**
 * @file kb-topology-flow.mjs — topology.chains → kb-flow 链字符串实例化
 * @module skills-def/kb/helper/kb-topology-flow
 */

/** kb-* 成员 id → kb-flow 短 node 名 */
export const HOP_TO_FLOW_NODE = {
  'kb-recall': 'recall',
  'kb-plan': 'plan',
  'kb-websearch': 'websearch',
  'kb-ext-deepwiki': 'deepwiki',
  'kb-ext-context7': 'context7',
  'kb-ext-notion': 'notion',
  'kb-doctor': 'doctor',
  'kb-curate': 'curate',
  'kb-routing': 'routing',
};

/**
 * 单 hop → flow node 名（虚拟节点如 business-implement 原样保留）。
 *
 * @param {string} hop
 * @returns {string}
 */
export function hopToFlowNode(hop) {
  return HOP_TO_FLOW_NODE[hop] ?? hop;
}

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
