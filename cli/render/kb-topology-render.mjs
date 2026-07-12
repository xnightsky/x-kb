#!/usr/bin/env node
/**
 * @file kb-topology-render.mjs — 拓扑文件 → Mermaid 生成物（单向导出）
 * @module cli/render/kb-topology-render
 */

import { getMemberIds, getRouterId } from '../lib/kb-topology.mjs';
import { getSpectrumChainIds, getL0Ids, getRequiredHumanGates } from '../domain/kb-topology-validate.mjs';

/** 非短路型（13 路由场景）过滤：meso/菜单类消费方只关心可路由场景，短路型另计（见 getL0Ids）。
 * @param {object} topology @returns {object[]} */
function getRoutedScenarios(topology) {
  return (topology.cli?.scenarios ?? []).filter((s) => s.category !== '短路型');
}

const GENERATED_HEADER = [
  '<!-- GENERATED — 勿手改 -->',
  '<!-- 真相源: .kb-topology.base.yaml · 再生: x-kb render -->',
  '',
].join('\n');

/** @param {string} id @returns {string} */
function mermaidId(id) {
  return id.replace(/[^a-zA-Z0-9_]/g, '_');
}

/**
 * 渲染宏观生命周期图（成员再入嵌入）。
 *
 * @param {object} topology
 * @returns {string}
 */
export function renderMacroMermaid(topology) {
  const stages = ['理解需求', '设计选型', '实现', '验证', '收口复盘'];
  const lines = ['```mermaid', 'flowchart LR'];
  for (let i = 0; i < stages.length - 1; i++) {
    lines.push(`  s${i}["${stages[i]}"] --> s${i + 1}["${stages[i + 1]}"]`);
  }
  lines.push(`  subgraph routing["${getRouterId(topology)} 再入调度面"]`);
  lines.push('    direction TB');
  lines.push('    r1["① recall 读规则/现状"]');
  lines.push('    r2["② 源 skill 调研→plan"]');
  lines.push('    r3["③ 实现中信息不足→recall/源 skill"]');
  lines.push('    r4["④ 验证缺口→websearch"]');
  lines.push('    r5["⑤ plan 收口 / doctor→curate"]');
  lines.push('    r1 --> r2 --> r3 --> r4 --> r5');
  lines.push('  end');
  const l0Count = getL0Ids(topology).length;
  lines.push(`  note["L0 短路判据 ×${l0Count}"] -.-> routing`);
  lines.push('```');
  return lines.join('\n');
}

/**
 * 渲染中观入口决策树。
 *
 * @param {object} topology
 * @returns {string}
 */
export function renderMesoMermaid(topology) {
  const routedScenarios = getRoutedScenarios(topology);
  const categories = [...new Set(routedScenarios.map((s) => s.category))];
  const lines = ['```mermaid', 'flowchart TD'];
  lines.push('  signal["收到信号"]');
  lines.push('  l0{"L0 短路?"}');
  lines.push('  signal --> l0');
  lines.push('  l0 -->|是| skip["宣告一行 · 不走 KB"]');
  lines.push('  l0 -->|否| intent["意图分类"]');
  for (const cat of categories) {
    const cid = mermaidId(cat);
    lines.push(`  intent --> ${cid}["${cat}"]`);
    const scenarios = routedScenarios.filter((s) => s.category === cat);
    for (const s of scenarios) {
      const sid = mermaidId(s.id);
      const depth = s.default_depth ?? '—';
      const sub = s.sub_mode ?? '—';
      lines.push(`  ${cid} --> ${sid}["${s.label}<br/>→ ${s.route_to}<br/>子模式 ${sub} · 深度 ${depth}"]`);
    }
  }
  lines.push('```');
  return lines.join('\n');
}

/**
 * 渲染微观成员协作网（edges 驱动）。
 *
 * @param {object} topology
 * @returns {string}
 */
export function renderMicroMermaid(topology) {
  const routerId = getRouterId(topology);
  const lines = ['```mermaid', 'flowchart TB'];
  lines.push(`  routing["${routerId}"]`);
  for (const id of getMemberIds(topology)) {
    lines.push(`  ${mermaidId(id)}["${id}"]`);
    lines.push(`  routing --> ${mermaidId(id)}`);
  }
  lines.push('  ext["external-sources<br/>(websearch/deepwiki/context7/notion)"]');
  for (const e of topology.cli?.flow?.graph ?? []) {
    const from = e.from === 'external-sources' ? 'ext'
      : e.from === routerId ? 'routing' : mermaidId(e.from);
    const to = e.to === 'external-sources' ? 'ext'
      : e.to === 'skills' ? null : mermaidId(e.to);
    if (!to) continue;
    const kind = e.kind ?? 'edge';
    lines.push(`  ${from} -->|${kind}| ${to}`);
  }
  for (const g of getRequiredHumanGates(topology)) {
    lines.push(`  ${mermaidId(g.skill)} -.->|✋ ${g.stage}| gate_${mermaidId(g.skill)}_${g.stage}["人批闸门"]`);
  }
  lines.push('```');
  return lines.join('\n');
}

/**
 * 渲染链谱图（topology.cli.flow.chains）。
 *
 * @param {object} topology
 * @returns {string}
 */
export function renderChainsMermaid(topology) {
  const spectrum = getSpectrumChainIds(topology);
  const spectrumNums = new Set(spectrum.map((s) => s.num));
  const lines = ['```mermaid', 'flowchart TB'];
  for (const c of topology.cli?.flow?.chains ?? []) {
    const cid = mermaidId(c.id);
    const m = String(c.source ?? '').match(/链谱\s+(\d+)/);
    const label = m ? `链谱 ${m[1]} · ${c.name}` : c.name;
    lines.push(`  subgraph ${cid}["${label}"]`);
    lines.push('    direction LR');
    const hops = c.hops ?? [];
    for (let i = 0; i < hops.length; i++) {
      const nid = `${cid}_h${i}`;
      const hopLabel = hops[i].replace(/^kb-/, '');
      lines.push(`    ${nid}["${hopLabel}"]`);
      if (i > 0) lines.push(`    ${cid}_h${i - 1} --> ${nid}`);
    }
    lines.push('  end');
  }
  if (spectrumNums.size > 0) {
    lines.push(`  note["附录链谱 ${[...spectrumNums].sort((a, b) => a - b).join(', ')}"]`);
  }
  lines.push('```');
  return lines.join('\n');
}

/** 生成物文件名 → 渲染函数（目录由 topology.cli.render.output_dir 在渲染时拼接，不写死在 key 里） */
export const GENERATED_ARTIFACTS = {
  'generated-topology-macro.mmd.md': renderMacroMermaid,
  'generated-topology-meso.mmd.md': renderMesoMermaid,
  'generated-topology-micro.mmd.md': renderMicroMermaid,
  'generated-chains.mmd.md': renderChainsMermaid,
};

/** `topology.cli.render.output_dir` 缺失时的单点回退默认值（路径非 skill 名，标注仅为与防火墙豁免惯例一致）。
 * 导出供 kb-check-topology.mjs 复用，避免默认值字面量两处漂移。 */
export const DEFAULT_OUTPUT_DIR = 'skills-def/kb-routing/references'; // boundary-allow

/**
 * 渲染全部生成物（不写盘，供 render CLI 与 sync 校验）。
 *
 * @param {object} topology
 * @returns {Record<string, string>} 相对路径（`topology.cli.render.output_dir` 拼文件名）→ 文件内容
 */
export function renderTopologyArtifacts(topology) {
  const dir = topology?.cli?.render?.output_dir ?? DEFAULT_OUTPUT_DIR;
  /** @type {Record<string, string>} */
  const out = {};
  for (const [name, fn] of Object.entries(GENERATED_ARTIFACTS)) {
    const relPath = `${dir}/${name}`;
    out[relPath] = `${GENERATED_HEADER}\n# ${name.replace('.mmd.md', '')}\n\n${fn(topology)}\n`;
  }
  return out;
}
