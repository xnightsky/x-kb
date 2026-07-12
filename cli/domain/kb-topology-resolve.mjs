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
 * state key 是流程位置（唯一），可选 `states[cur].node` 是它运行的 skill（缺省 = key）：
 * 真实数据里有链重复访问同一 skill（…→kb-plan→business-X→kb-plan），须靠不同 key 表达同一流程
 * 两次落到同一 node。path 收集 effective node（`node ?? key`），`seen` 防环仍守 key——
 * 两个不同 key 即便 effective node 相同也不应互相触发环停。
 *
 * @param {{ initial: string, states: Record<string, any> }} machine
 * @returns {string[]}
 */
function machineLinearPath(machine) {
  const path = [];
  const seen = new Set();
  let cur = machine.initial;
  while (typeof cur === 'string' && Object.prototype.hasOwnProperty.call(machine.states, cur) && !seen.has(cur)) {
    const state = machine.states[cur];
    path.push((state && typeof state === 'object' && state.node) ? state.node : cur); // effective node
    seen.add(cur); // guard on KEY, not effective node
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

/**
 * 统一线性链投影：machines 线性化优先，chains 回退（strangler 并存期）。
 *
 * 数据未翻迁前（本 base 仍是 chains），恒回退 chains 分支，行为与迁移前逐字等价；
 * 迁移完成后（machines 非空）透明切到 machines 路径，消费方无需改动。
 *
 * @param {object} topology
 * @returns {{ id: string, name: string, hops: string[], spectrum: number | null }[]}
 */
export function getLinearChains(topology) {
  const machines = topology.cli?.flow?.machines ?? [];
  if (machines.length > 0) {
    return machines.map((m) => ({
      id: m.id,
      name: m.name,
      hops: machineLinearPath(m),
      spectrum: typeof m.spectrum === 'number' ? m.spectrum : null,
    }));
  }
  return (topology.cli?.flow?.chains ?? []).map((c) => {
    const mm = String(c.source ?? '').match(/链谱\s+(\d+)/);
    return { id: c.id, name: c.name, hops: [...(c.hops ?? [])], spectrum: mm ? Number(mm[1]) : null };
  });
}
