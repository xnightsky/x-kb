#!/usr/bin/env node
/**
 * @file kb-topology-chains.mjs — 路由目录（chains 动词）数据装配与输出
 * @module cli/commands/kb-topology-chains
 *
 * 数据为源：从拓扑文件提取链谱模板、成员职责、L0 短路判据，并叠加
 * kb-flow 的活跃实例清单。--status 模式供 hook 读取，不写 sync 标记。
 */

import { loadTopology, getRouterId, isKbEnabled, getEnabledScenarios } from '../lib/kb-topology.mjs';
import { listActiveInstances } from '../domain/kb-flow.mjs';
import { getLinearChains } from '../domain/kb-topology-resolve.mjs';
import { wrapTag } from '../lib/kb-format.mjs';

/**
 * 装配路由目录数据。
 *
 * @param {object} topology
 * @returns {{chains: {id:string,name:string,hops:string[]}[], nodes: {id:string,kind:string,ref?:string,responsibility:string,entry_signals:string[]}[], l0: {id:string,label:string}[]}}
 */
export function buildChainsCatalog(topology) {
  return {
    chains: getLinearChains(topology).map((c) => ({
      id: c.id,
      name: c.name,
      hops: c.hops,
    })),
    nodes: Object.entries(topology.cli?.nodes || {}).map(([id, n]) => ({
      id,
      kind: n.kind,
      ref: n.ref,
      responsibility: n.responsibility,
      entry_signals: n.entry_signals,
    })),
    // L0 短路判据现落在 cli.scenarios（category:'短路型'），非独立顶层段。
    // 受总闸 + per-scenario 双重过滤；machines/nodes 结构面不受影响，照常显示。
    l0: isKbEnabled(topology)
      ? getEnabledScenarios(topology).filter((s) => s.category === '短路型').map((r) => ({ id: r.id, label: r.label }))
      : [],
  };
}

/**
 * 渲染当前活跃实例态（供 hook 注入）。
 *
 * @returns {string}
 */
function renderStatus() {
  const instances = listActiveInstances();
  if (instances.length === 0) return '';
  const lines = [`活跃 KB 链路 ${instances.length} 条：`];
  for (const { session, name, state, mine } of instances) {
    const total = state.chain.length;
    const done = state.chain.filter((n) => n.status === 'done').length;
    const cur = state.chain.find((n) => n.status === 'current');
    const curText = cur
      ? `${cur.node}${cur.arg ? `(${cur.arg})` : ''}`
      : '(无)';
    const marker = mine ? '（本会话）' : '';
    lines.push(`- ${session}/${name}${marker} · ${total} 跳 · 停在 ${curText} · 已完成 ${done} 跳`);
  }
  return lines.join('\n');
}

/**
 * 渲染人类可读目录。
 *
 * @param {object} topology
 * @param {string[]} args
 * @returns {string}
 */
function renderHuman(topology, _args) {
  const out = [];
  out.push(`**[${getRouterId(topology)}]** 路由目录（.kb-topology.yaml 运行时投影）`);

  const instances = listActiveInstances();
  out.push(`## 活跃链路实例（${instances.length}）`);
  if (instances.length === 0) {
    out.push('无');
  } else {
    for (const { session, name, state, mine } of instances) {
      const total = state.chain.length;
      const done = state.chain.filter((n) => n.status === 'done').length;
      const cur = state.chain.find((n) => n.status === 'current');
      const curText = cur
        ? `${cur.node}${cur.arg ? `(${cur.arg})` : ''}`
        : '(无)';
      const marker = mine ? '（本会话）' : '';
      out.push(`- ${session}/${name}${marker} · ${total} 跳 · 停在 ${curText} · 已完成 ${done} 跳`);
    }
  }

  const catalog = buildChainsCatalog(topology);

  out.push(`## 链谱模板（${catalog.chains.length}）`);
  for (const c of catalog.chains) {
    out.push(`${c.id}  ${c.name}  ${c.hops.join(' → ')}`);
  }

  out.push(`## 节点（${catalog.nodes.length}）`);
  for (const n of catalog.nodes) {
    out.push(`${n.id}  ${n.responsibility ?? '—'}  信号: ${(n.entry_signals ?? []).join(' / ') || '—'}`);
  }

  out.push(`## L0 短路（${catalog.l0.length}）`);
  for (const r of catalog.l0) {
    out.push(`${r.id}  ${r.label}`);
  }

  return out.join('\n');
}

/**
 * 渲染 JSON 目录。
 *
 * @param {object} topology
 * @param {string[]} args
 * @returns {object}
 */
function buildJson(topology, _args) {
  const instances = listActiveInstances();
  const catalog = buildChainsCatalog(topology);
  return {
    ok: true,
    instances: instances.map(({ session, name, state }) => {
      const cur = state.chain.find((n) => n.status === 'current');
      return {
        session,
        name,
        hops: state.chain.length,
        cursor: state.cursor,
        current: cur
          ? `${cur.node}${cur.arg ? `(${cur.arg})` : ''}`
          : null,
      };
    }),
    ...catalog,
  };
}

/**
 * chains 子命令 CLI 入口。
 *
 * @param {string[]} args
 * @param {{ wantJson?: boolean, topologyPath?: string }} opts
 * @returns {number} 退出码
 */
export function runChainsCli(args, opts = {}) {
  const format = opts.format ?? (opts.wantJson ? 'json' : 'raw');
  const wantJson = format === 'json';
  const loaded = loadTopology(opts.topologyPath);
  if (!loaded.ok || !loaded.data) {
    if (wantJson) {
      console.log(JSON.stringify({ ok: false, errors: loaded.errors }, null, 2));
    } else {
      for (const e of loaded.errors) console.error(`✗ ${e}`);
    }
    return 1;
  }
  const topology = loaded.data;

  if (args.includes('--status')) {
    const status = renderStatus();
    if (!status) return 0; // 无实例：与原行为一致，不输出
    console.log(format === 'tag' ? wrapTag({ cmd: 'chains', kind: 'status', body: status }) : status);
    return 0;
  }

  if (wantJson) {
    console.log(JSON.stringify(buildJson(topology, args), null, 2));
    return 0;
  }

  const body = renderHuman(topology, args);
  console.log(format === 'tag' ? wrapTag({ cmd: 'chains', kind: 'catalog', body }) : body);
  return 0;
}
