#!/usr/bin/env node
/**
 * @file kb-topology-flow.mjs — topology.cli.flow.machines 线性投影 → kb-flow 链字符串实例化
 * @module cli/domain/kb-topology-flow
 */

import { getLinearChains } from './kb-topology-resolve.mjs';

/**
 * 从统一线性链投影实例化 kb-flow 逗号链（≥2 跳）。
 *
 * @param {object} topology
 * @param {string} chainId
 * @returns {string}
 */
export function instantiateChainFromTopology(topology, chainId) {
  const chain = getLinearChains(topology).find((c) => c.id === chainId);
  if (!chain) throw new Error(`未知链谱: ${chainId}`);
  const hops = chain.hops ?? [];
  if (hops.length < 2) {
    throw new Error(`链谱 ${chainId} 仅 ${hops.length} 跳，flow 至少需要 2 跳`);
  }
  return hops.join(',');
}

/**
 * 列出可用链谱 id（供 flow start --chain 提示）。
 *
 * @param {object} topology
 * @returns {string[]}
 */
export function listChainIds(topology) {
  return getLinearChains(topology)
    .filter((c) => Array.isArray(c.hops) && c.hops.length >= 2)
    .map((c) => c.id);
}
