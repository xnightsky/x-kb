#!/usr/bin/env node
/**
 * @file kb-topology-validate.mjs — 拓扑文件扩展校验（schema + 结构约束）
 * @module cli/domain/kb-topology-validate
 *
 * 供 kb-cli validate 与 loadTopology 消费；文档对账留在 kb-check-topology.mjs。
 */

import { validateTopologySchema, getVirtualNodes, getRouterId } from '../lib/kb-topology.mjs';

/** 学 GH Actions：单链最大跳数（workflow 嵌套深度类比） */
export const MAX_CHAIN_HOPS = 20;

/** 链谱条目总数硬上限 */
export const MAX_CHAINS = 50;

/** 链内相邻重复 hop 视为自环（禁止） */
export const FORBID_ADJACENT_DUPLICATE_HOPS = true;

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

  const edges = cli.flow?.graph;
  if (Array.isArray(edges)) {
    for (const e of edges) {
      const from = e?.from;
      const to = e?.to;
      // 与 chains 同一原则：edges 自身同样是 getVirtualNodes 的扫描源之一，直接复用未收窄的
      // virtualSet 会让陌生端点靠「出现在自己这条 edge 里」逃过检测。逐边自排除：只剔除当前
      // edge 自己（chains 贡献照常保留），其它 edge/chain 声明的合法虚拟端点仍受信任。
      // 排除须按内容 key（from|to|kind）而非对象引用比较——graph 没有唯一性约束（不同于 chains
      // 有 id 重复检查），两条内容完全相同的坏边若按引用排除，彼此仍互相留在对方的扫描集里，
      // 会把陌生端点贡献进对方的 virtualSet，导致重复坏边互相担保绕过未知端点校验。
      const edgeKey = (o) => `${o?.from}|${o?.to}|${o?.kind}`;
      const edgeVirtualSet = getVirtualNodes({
        ...root,
        cli: { ...cli, flow: { graph: edges.filter((o) => edgeKey(o) !== edgeKey(e)), chains: cli.flow?.chains ?? [] } },
      });
      if (from && from.startsWith('kb-') && !edgeVirtualSet.has(from) && !memberSet.has(from)) {
        errors.push(`edges from 引用未知成员: ${from}`);
      }
      if (to && to.startsWith('kb-') && !edgeVirtualSet.has(to) && !memberSet.has(to)
          && to !== 'external-sources' && to !== 'skills') {
        errors.push(`edges to 引用未知成员: ${to}`);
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
  return (topology.cli?.flow?.chains ?? [])
    .map((c) => {
      const m = String(c.source ?? '').match(/链谱\s+(\d+)/);
      return m ? { num: Number(m[1]), id: c.id } : null;
    })
    .filter(Boolean)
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
