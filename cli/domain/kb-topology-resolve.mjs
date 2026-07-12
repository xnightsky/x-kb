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
 * 从线性 machine 的 initial 起沿 `states[cur].next` 走出其线性路径。
 *
 * 分支判定归 AI：遇分叉（`states[cur].next` 非字符串，如 branches 状态无顶层 next）即停，
 * 返回已收集的线性前缀，不评估 when、不选分支。同时防回边自环导致死循环。
 *
 * @param {{ initial: string, states: Record<string, any> }} machine
 * @returns {string[]}
 */
function machineLinearPath(machine) {
  const path = [];
  const seen = new Set();
  let cur = machine.initial;
  while (typeof cur === 'string' && Object.prototype.hasOwnProperty.call(machine.states, cur) && !seen.has(cur)) {
    seen.add(cur);
    path.push(cur);
    const state = machine.states[cur];
    if (state.final === true) break;
    if (typeof state.next !== 'string') break;
    cur = state.next;
  }
  return path;
}

/**
 * 三态展开 route_to → chain_template：machines 优先（对线性 machine 返回其唯一路径 hops），
 * 未命中回退现有命名链 chains 展开，再未命中回退为单跳 `[routeTo]`。
 *
 * strangler 并存期：machines、chains 并存，互不干扰；迁移完成后仅 machines 命中。
 *
 * @param {object} topology
 * @param {string} routeTo
 * @returns {string[]}
 */
export function resolveChainTemplate(topology, routeTo) {
  const machine = (topology.cli?.flow?.machines ?? []).find((item) => item.id === routeTo);
  if (machine) return machineLinearPath(machine);
  const chain = (topology.cli?.flow?.chains ?? []).find((item) => item.id === routeTo);
  return chain ? [...chain.hops] : [routeTo];
}
