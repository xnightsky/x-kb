#!/usr/bin/env node
/**
 * @file skill-map.mjs — KB skill 全名 ↔ kb-flow 节点短名 双向映射
 * @module skills-def/kb/cli/lib/skill-map
 *
 * 本文件为唯一权威来源：kb-topology-flow、kb-flow、kb-topology-chains 三处共享。
 */

/** kb-* 成员 skill id → kb-flow 短 node 名（正向） */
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

/** kb-flow 短 node 名 → kb-* 成员 skill id（反向） */
export const SKILL_MAP = {
  recall: 'kb-recall',
  websearch: 'kb-websearch',
  plan: 'kb-plan',
  deepwiki: 'kb-ext-deepwiki',
  context7: 'kb-ext-context7',
  notion: 'kb-ext-notion',
  curate: 'kb-curate',
  doctor: 'kb-doctor',
  routing: 'kb-routing',
};

/**
 * 单 hop（skill 全名）→ flow node 短名；未知 hop 原样保留。
 *
 * @param {string} hop
 * @returns {string}
 */
export function hopToFlowNode(hop) {
  return HOP_TO_FLOW_NODE[hop] ?? hop;
}

/**
 * node 短名 → skill 全名；未知 node 回退 `kb-<node>`。
 *
 * @param {string} node
 * @returns {string}
 */
export function skillName(node) {
  return SKILL_MAP[node] || `kb-${node}`;
}
