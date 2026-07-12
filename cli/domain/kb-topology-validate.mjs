#!/usr/bin/env node
/**
 * @file kb-topology-validate.mjs — 拓扑文件扩展校验（schema + 结构约束）
 * @module cli/domain/kb-topology-validate
 *
 * 供 kb-cli validate 与 loadTopology 消费；文档对账留在 kb-check-topology.mjs。
 */

import { validateTopologySchema, getVirtualNodes, getRouterId } from '../lib/kb-topology.mjs';
import { getLinearChains } from './kb-topology-resolve.mjs';

/** 学 GH Actions：单链最大跳数（workflow 嵌套深度类比） */
export const MAX_CHAIN_HOPS = 20;

/** 链谱条目总数硬上限 */
export const MAX_CHAINS = 50;

/** 链内相邻重复 hop 视为自环（禁止） */
export const FORBID_ADJACENT_DUPLICATE_HOPS = true;

/** machine 条目总数硬上限 */
export const MAX_MACHINES = 50;

/** 单 machine 状态数硬上限 */
export const MAX_MACHINE_STATES = 30;

/**
 * 判断 hop 是否为合法节点（成员 skill、调度器或已知虚拟节点）。
 *
 * @param {string} hop
 * @param {Set<string>} memberSet
 * @param {Set<string>} virtualSet
 * @returns {boolean}
 */
export function isValidHopNode(hop, memberSet, virtualSet) {
  if (memberSet.has(hop)) return true;
  if (virtualSet.has(hop)) return true;
  if (hop.startsWith('kb-') && !virtualSet.has(hop)) return false;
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
  const memberSet = new Set(Object.keys(/** @type {Record<string, unknown>} */ (root.skills ?? {})));
  const cli = /** @type {Record<string, any>} */ (root.cli ?? {});

  const chains = cli.flow?.chains;
  if (Array.isArray(chains)) {
    if (chains.length > MAX_CHAINS) {
      errors.push(`chains 条目数 ${chains.length} 超过硬上限 ${MAX_CHAINS}`);
    }
    for (const c of chains) {
      const id = c?.id ?? '?';
      const hops = c?.hops;
      if (!Array.isArray(hops)) continue;
      // hop 合法性须排除候选链自身对 virtualSet 的自证清白：getVirtualNodes 会把 cli.flow.chains
      // 的全部 hops 也计入扫描源，若直接拿它验证同一批 chains，「未知 hop」检测对被检验对象恒真。
      // 逐链自排除（而非整体禁用 chains 贡献）：只剔除当前链自己，其它链声明的合法虚拟 hop 仍受信任，
      // 从而既堵住「链拿自身 hop 自证清白」，又保留「虚拟节点可仅由 chains 声明」这条既有契约。
      const chainVirtualSet = getVirtualNodes({
        ...root,
        cli: { ...cli, flow: { graph: cli.flow?.graph ?? [], chains: chains.filter((o) => o.id !== c.id) } },
      });
      if (hops.length > MAX_CHAIN_HOPS) {
        errors.push(`chains.${id} 跳数 ${hops.length} 超过硬上限 ${MAX_CHAIN_HOPS}`);
      }
      for (let i = 0; i < hops.length; i++) {
        const hop = hops[i];
        if (typeof hop !== 'string') {
          errors.push(`chains.${id} hops[${i}] 必须是字符串`);
          continue;
        }
        if (!isValidHopNode(hop, memberSet, chainVirtualSet)) {
          errors.push(`chains.${id} hops[${i}] 未知节点: ${hop}`);
        }
        if (FORBID_ADJACENT_DUPLICATE_HOPS && i > 0 && hops[i] === hops[i - 1]) {
          errors.push(`chains.${id} hops[${i}] 与前一跳相同（自环）: ${hop}`);
        }
      }
    }
  }

  // machines（statechart）图语义校验：引用完整、可达性、终止性。与 chains 校验并存，互不干扰。
  // schema 层（kb-topology.mjs validateTopologySchema）已保证结构形状（三态互斥、initial 存在、
  // initial 是字符串等），本块只做「跑得通」层面的图语义检查。
  const machines = cli.flow?.machines;
  if (Array.isArray(machines)) {
    if (machines.length > MAX_MACHINES) {
      errors.push(`machines 条目数 ${machines.length} 超过硬上限 ${MAX_MACHINES}`);
    }
    for (const m of machines) {
      const mid = m?.id ?? '?';
      const states = m?.states;
      if (!states || typeof states !== 'object') continue; // schema 层已报「states 必须是对象」

      const stateKeys = Object.keys(states);
      const keySet = new Set(stateKeys);

      if (stateKeys.length > MAX_MACHINE_STATES) {
        errors.push(`machines.${mid} 状态数 ${stateKeys.length} 超过硬上限 ${MAX_MACHINE_STATES}`);
      }

      // state key 节点合法性须逐 machine 自排除（同 chains 的逐链自排除套路，见上）：
      // getVirtualNodes 会把本 machine 自己的 state key 也计入虚拟节点源，若直接拿它校验
      // 同一批 state key，「未知节点」检测对被检对象恒真（自证清白）。只剔当前 machine 自己，
      // 其它 machine/chain 声明的合法虚拟节点仍受信。
      const machineVirtualSet = getVirtualNodes({
        ...root,
        cli: { ...cli, flow: { ...cli.flow, machines: machines.filter((o) => o.id !== m.id) } },
      });
      // state key 合法性判 effective node（state.node ?? key）：state 是流程位置（key 唯一），
      // node 是它运行的 skill。错误文案沿用 state key（便于定位），不是 effective node。
      for (const key of stateKeys) {
        const st = states[key];
        const effectiveNode = (st && typeof st === 'object' && st.node) ? st.node : key;
        if (!isValidHopNode(effectiveNode, memberSet, machineVirtualSet)) {
          errors.push(`machines.${mid} state ${key} 未知节点`);
        }
      }

      // 收集转移边（next / branches[].next）；branches[].when 的真假由 AI 判分支，确定性层不评估。
      const edges = [];
      for (const [key, st] of Object.entries(states)) {
        if (!st || typeof st !== 'object') continue;
        if (typeof st.next === 'string') edges.push([key, st.next]);
        if (Array.isArray(st.branches)) {
          for (const b of st.branches) {
            if (b && typeof b.next === 'string') edges.push([key, b.next]);
          }
        }
      }

      // 引用完整性：每个转移目标须是本 machine 已声明的 state。
      for (const [, to] of edges) {
        if (!keySet.has(to)) {
          errors.push(`machines.${mid} 转移目标未声明 state: ${to}`);
        }
      }

      // 可达性 + 终止性：仅当 initial 合法（字符串且在 states 中）时才做；非法 initial 已由 schema 报，
      // 此处跳过避免重复噪音。回边合法（不因存在环报错），只在「无任何可达 final」时报无终点。
      if (typeof m?.initial === 'string' && keySet.has(m.initial)) {
        const adjacency = new Map();
        for (const [from, to] of edges) {
          if (!keySet.has(to)) continue; // 只走 keySet 内目标，未声明目标已在上面报过
          if (!adjacency.has(from)) adjacency.set(from, []);
          adjacency.get(from).push(to);
        }
        const seen = new Set();
        const stack = [m.initial];
        while (stack.length) {
          const cur = stack.pop();
          if (seen.has(cur)) continue;
          seen.add(cur);
          for (const next of adjacency.get(cur) ?? []) {
            if (!seen.has(next)) stack.push(next);
          }
        }
        for (const key of stateKeys) {
          if (!seen.has(key)) {
            errors.push(`machines.${mid} state ${key} 从 initial 不可达（孤儿）`);
          }
        }

        const hasReachableFinal = [...seen].some((key) => {
          const st = states[key];
          if (!st || typeof st !== 'object') return false;
          if (st.final === true) return true;
          if (Array.isArray(st.branches)) return st.branches.some((b) => b?.final === true);
          return false;
        });
        if (!hasReachableFinal) {
          errors.push(`machines.${mid} 无可达终点（final）`);
        }
      }
    }
  }

  if (Array.isArray(cli.scenarios)) {
    for (const s of cli.scenarios) {
      const route = s?.route_to;
      if (!route) continue;
      if (getRouterId(root) === route) continue;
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
  return getLinearChains(topology)
    .filter((c) => typeof c.spectrum === 'number')
    .map((c) => ({ num: c.spectrum, id: c.id }))
    .sort((a, b) => a.num - b.num);
}

/**
 * 从 topology 读取 L0 判据 id 列表（`cli.scenarios` 中 `category:'短路型'` 的条目）。
 *
 * @param {object} topology
 * @returns {string[]}
 */
export function getL0Ids(topology) {
  return (topology.cli?.scenarios ?? [])
    .filter((s) => s.category === '短路型')
    .map((x) => x.id);
}

/**
 * 从 topology 读取人批闸门 skill.stage 列表（摊平 `skills.<id>.gates[]`）。
 * 对外接口 `{ skill, stage }` 保持不变（旧 `stage` 对应新 `gate.sub_mode`）。
 *
 * @param {object} topology
 * @returns {{ skill: string, stage: string }[]}
 */
export function getRequiredHumanGates(topology) {
  const skills = topology.skills ?? {};
  const out = [];
  for (const [id, skill] of Object.entries(skills)) {
    for (const gate of skill?.gates ?? []) {
      out.push({ skill: id, stage: gate.sub_mode });
    }
  }
  return out;
}
