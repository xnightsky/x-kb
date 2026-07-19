#!/usr/bin/env node
/**
 * @file kb-runtime-probe.mjs — Codex 插件使用的私有运行时拓扑探针
 * @module cli/commands/kb-runtime-probe
 */

import {
  isKbEnabled,
  loadTopology,
  resolveTopologyPath,
} from '../lib/kb-topology.mjs';
import { validateTopologyExtended } from '../domain/kb-topology-validate.mjs';

/** 私有探针输出协议版本。 */
export const RUNTIME_PROBE_PROTOCOL = 'x-kb-runtime-probe/v1';

/**
 * 只读加载并校验当前运行时拓扑，输出固定协议 JSON。
 *
 * @returns {number} 拓扑有效时返回 0，否则返回 1。
 */
export function runRuntimeProbeCli() {
  const path = resolveTopologyPath(process.cwd(), { canonical: true });
  const loaded = loadTopology(path);
  const errors = loaded.ok && loaded.data
    ? validateTopologyExtended(loaded.data)
    : loaded.errors;
  const ok = errors.length === 0;
  const enabled = ok && isKbEnabled(loaded.data);

  console.log(JSON.stringify({
    protocol: RUNTIME_PROBE_PROTOCOL,
    ok,
    enabled,
    path,
    errors,
  }));
  return ok ? 0 : 1;
}
