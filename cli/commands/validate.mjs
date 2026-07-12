#!/usr/bin/env node
/**
 * @file validate.mjs — 拓扑校验（validate 动词）
 * @module cli/commands/validate
 *
 * 从拓扑文件加载拓扑，执行 schema + 结构约束校验，
 * 输出人类可读或 JSON 格式结果。
 */

import { loadTopology, resolveTopologyPath } from '../lib/kb-topology.mjs';
import { validateTopologyExtended } from '../domain/kb-topology-validate.mjs';

/**
 * validate 子命令 CLI 入口。
 *
 * @param {string[]} args
 * @param {{ wantJson?: boolean, topologyPath?: string }} opts
 * @returns {number} 退出码
 */
export function runValidateCli(args, opts = {}) {
  const wantJson = opts.wantJson ?? false;
  // 回落到实际解析路径（X_KB_CONFIG → .kb-topology.yaml → example），
  // 否则不显式传 --topology 时成功文案会打印 "(undefined)"。
  const topologyPath = opts.topologyPath ?? resolveTopologyPath();
  const loaded = loadTopology(topologyPath);
  const errors = loaded.ok && loaded.data
    ? validateTopologyExtended(loaded.data)
    : loaded.errors;
  const ok = errors.length === 0;
  if (wantJson) {
    console.log(JSON.stringify({ ok, errors, path: topologyPath }, null, 2));
  } else {
    if (ok) console.log(`✓ 拓扑文件校验通过 (${topologyPath})`);
    else for (const e of errors) console.error(`✗ ${e}`);
  }
  return ok ? 0 : 1;
}
