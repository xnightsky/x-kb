#!/usr/bin/env node
/**
 * @file render.mjs — 拓扑渲染（render 动词）
 * @module cli/commands/render
 *
 * 从拓扑文件加载拓扑，校验通过后渲染为 Mermaid 生成物，
 * 默认写入 skills-def/kb-routing/references/，--stdout 时只打印不写入。
 */

import { loadTopology, baseTopologyPath } from '../lib/kb-topology.mjs';
import { validateTopologyExtended } from '../domain/kb-topology-validate.mjs';
import { renderTopologyArtifacts } from '../render/kb-topology-render.mjs';
import { writeArtifacts } from '../lib/artifacts.mjs';

/**
 * render 子命令 CLI 入口。
 *
 * 提交态路由文档的真相源 = base：无显式 topologyPath 时默认渲染 .kb-topology.base.yaml
 * （9 生产 skill，不含 example 的演示节点），与 kb-check-topology 的生成物对账源保持一致。
 *
 * @param {string[]} args
 * @param {{ topologyPath?: string, kbRoot?: string }} opts
 * @returns {number} 退出码
 */
export function runRenderCli(args, opts = {}) {
  const topologyPath = opts.topologyPath ?? baseTopologyPath;
  const kbRoot = opts.kbRoot;
  const loaded = loadTopology(topologyPath);
  if (!loaded.ok || !loaded.data) {
    for (const e of loaded.errors) console.error(`✗ ${e}`);
    return 1;
  }
  const extErrors = validateTopologyExtended(loaded.data);
  if (extErrors.length > 0) {
    for (const e of extErrors) console.error(`✗ ${e}`);
    return 1;
  }
  const artifacts = renderTopologyArtifacts(loaded.data);
  const toStdout = args.includes('--stdout');
  if (toStdout) {
    for (const [relPath, content] of Object.entries(artifacts)) {
      console.log(`--- ${relPath} ---\n${content}`);
    }
  } else {
    writeArtifacts(kbRoot, artifacts);
  }
  return 0;
}
