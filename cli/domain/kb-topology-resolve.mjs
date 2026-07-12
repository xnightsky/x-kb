#!/usr/bin/env node
/**
 * @file kb-topology-resolve.mjs — 命名链模板展开（route_to → hops）
 * @module cli/domain/kb-topology-resolve
 *
 * 确定性场景匹配（signals/resolveRouting/x-kb resolve）已随「拆掉确定性预路由」下线：
 * 触发是 AI 经 kb-routing/SKILLS.md 决策表的活，CLI 不做确定性触发。本模块只保留
 * 供 `x-kb scenario <id>` 详情展开用的命名链模板取链逻辑。
 */

/**
 * 三态展开 route_to → chain_template：命中命名链 id 则展开其 hops；否则回退为单跳 `[routeTo]`。
 *
 * @param {object} topology
 * @param {string} routeTo
 * @returns {string[]}
 */
export function resolveChainTemplate(topology, routeTo) {
  const chain = (topology.cli?.flow?.chains ?? []).find((item) => item.id === routeTo);
  return chain ? [...chain.hops] : [routeTo];
}
