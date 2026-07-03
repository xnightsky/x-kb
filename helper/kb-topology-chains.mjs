#!/usr/bin/env node
/**
 * @file kb-topology-chains.mjs — 路由目录（chains 动词）数据装配与输出
 * @module skills-def/kb/helper/kb-topology-chains
 *
 * 数据为源：从 topology.yaml 提取链谱模板、成员职责、L0 短路判据，并叠加
 * kb-flow 的活跃实例清单。--status 模式供 hook 读取，不写 sync 标记。
 */

import { loadTopology } from './kb-topology.mjs';
import { resolveRouting } from './kb-topology-resolve.mjs';
import { listActiveInstances } from './kb-flow.mjs';

/**
 * node 名 → KB 成员 skill 名映射；与 kb-flow.mjs 的 SKILL_MAP 保持同规则。
 * kb-flow.mjs 未导出该映射，故在本模块内复刻并注释说明来源。
 */
const SKILL_MAP = {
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
 * 将节点名转换为 skill 显示名。
 *
 * @param {string} node
 * @returns {string}
 */
function skillName(node) {
  return SKILL_MAP[node] || `kb-${node}`;
}

/**
 * 从命令行参数中提取 --text 后的文本。
 *
 * @param {string[]} args
 * @returns {string|null}
 */
function parseText(args) {
  const idx = args.indexOf('--text');
  if (idx >= 0) return args[idx + 1] ?? null;
  return null;
}

/**
 * 装配路由目录数据。
 *
 * @param {object} topology
 * @returns {{chains: {id:string,name:string,hops:string[]}[], members: {id:string,responsibility:string,entry_signals:string[]}[], l0: {id:string,label:string,signals:string[]}[]}}
 */
export function buildChainsCatalog(topology) {
  return {
    chains: (topology.chains || []).map((c) => ({
      id: c.id,
      name: c.name,
      hops: c.hops,
    })),
    members: Object.entries(topology.members || {}).map(([id, m]) => ({
      id,
      responsibility: m.responsibility,
      entry_signals: m.entry_signals,
    })),
    l0: (topology.l0_short_circuit || []).map((r) => ({
      id: r.id,
      label: r.label,
      signals: r.signals,
    })),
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
      ? `${skillName(cur.node)}${cur.arg ? `(${cur.arg})` : ''}`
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
function renderHuman(topology, args) {
  const out = [];
  out.push('**[kb-routing]** 路由目录（topology.yaml 运行时投影）');

  const text = parseText(args);
  if (text !== null) {
    out.push('## 命中建议');
    const suggestion = resolveRouting(topology, { text });
    if (suggestion.blank) {
      out.push(suggestion.message);
    } else {
      out.push(suggestion.announcement);
      if (suggestion.chain_template?.length) {
        out.push(`链路模板: ${suggestion.chain_template.join(' → ')}`);
      }
    }
  }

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
        ? `${skillName(cur.node)}${cur.arg ? `(${cur.arg})` : ''}`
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

  out.push(`## 成员（${catalog.members.length}）`);
  for (const m of catalog.members) {
    out.push(`${m.id}  ${m.responsibility}  信号: ${m.entry_signals.join(' / ')}`);
  }

  out.push(`## L0 短路（${catalog.l0.length}）`);
  for (const r of catalog.l0) {
    out.push(`${r.id}  ${r.label}  ${r.signals.join(' / ')}`);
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
function buildJson(topology, args) {
  const text = parseText(args);
  const suggestion = text !== null ? resolveRouting(topology, { text }) : null;
  const instances = listActiveInstances();
  const catalog = buildChainsCatalog(topology);
  return {
    ok: true,
    suggestion,
    instances: instances.map(({ session, name, state }) => {
      const cur = state.chain.find((n) => n.status === 'current');
      return {
        session,
        name,
        hops: state.chain.length,
        cursor: state.cursor,
        current: cur
          ? `${skillName(cur.node)}${cur.arg ? `(${cur.arg})` : ''}`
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
  const wantJson = opts.wantJson ?? false;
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
    if (status) console.log(status);
    return 0;
  }

  if (wantJson) {
    console.log(JSON.stringify(buildJson(topology, args), null, 2));
    return 0;
  }

  console.log(renderHuman(topology, args));
  return 0;
}
