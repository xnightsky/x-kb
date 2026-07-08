#!/usr/bin/env node
/**
 * @file render.mjs — 拓扑渲染（render 动词）
 * @module skills-def/kb/cli/commands/render
 *
 * 从拓扑文件加载拓扑，校验通过后渲染为 Mermaid 生成物，
 * 默认写入 skills-def/kb-routing/references/，--stdout 时只打印不写入。
 */

import { loadTopology } from '../lib/kb-topology.mjs';
import { validateTopologyExtended } from '../domain/kb-topology-validate.mjs';
import { renderTopologyArtifacts } from '../render/kb-topology-render.mjs';
import { writeArtifacts } from '../lib/artifacts.mjs';

/**
 * render 子命令 CLI 入口。
 *
 * @param {string[]} args
 * @param {{ topologyPath?: string, kbRoot?: string }} opts
 * @returns {number} 退出码
 */
export function runRenderCli(args, opts = {}) {
  const topologyPath = opts.topologyPath;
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
