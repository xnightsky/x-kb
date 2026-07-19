#!/usr/bin/env node
/**
 * @file kb-runtime-probe.mjs — Codex 插件使用的私有运行时拓扑探针
 * @module cli/commands/kb-runtime-probe
 */

import { realpathSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import {
  isKbEnabled,
  loadTopology,
  resolveTopologyPath,
} from '../lib/kb-topology.mjs';
import { validateTopologyExtended } from '../domain/kb-topology-validate.mjs';

/** 私有探针输出协议版本。 */
export const RUNTIME_PROBE_PROTOCOL = 'x-kb-runtime-probe/v1';

/**
 * 将协议展示路径 canonicalize，而不改变 topology 的加载路径。
 *
 * @param {string} filePath - resolver 返回的链接侧或实体路径。
 * @returns {string} canonical 绝对路径；目标缺失时尽量 canonicalize 父目录。
 */
function canonicalizeProbePath(filePath) {
  const absolute = resolve(filePath);
  try {
    return realpathSync(absolute);
  } catch {
    try {
      return join(realpathSync(dirname(absolute)), basename(absolute));
    } catch {
      return absolute;
    }
  }
}

/**
 * 只读加载并校验当前运行时拓扑，输出固定协议 JSON。
 *
 * 参数闸门是纵深防御：主防线在 `cli/kb-cli.mjs`——它先于 redirect 与格式解析精确
 * 匹配 `__runtime-probe --json`，因此唯一调用方传入的参数恒满足此处校验。
 *
 * @param {string[]} args - 已剥除格式参数的剩余参数。
 * @param {{wantJson?: boolean, rawArgs?: string[]}} [opts] - CLI 格式与原始参数上下文。
 * @returns {number} 拓扑有效时返回 0，无效时返回 1，参数不匹配时返回 2。
 */
export function runRuntimeProbeCli(args = [], opts = {}) {
  const rawArgs = opts.rawArgs ?? [];
  const exactJson = rawArgs.length === 1 && rawArgs[0] === '--json';
  if (!opts.wantJson || args.length !== 0 || !exactJson) return 2;

  const resolvedPath = resolveTopologyPath(process.cwd(), { runtimeOnly: true });
  const loaded = loadTopology(resolvedPath);
  const errors = loaded.ok && loaded.data
    ? validateTopologyExtended(loaded.data)
    : loaded.errors;
  const ok = errors.length === 0;
  const enabled = ok && isKbEnabled(loaded.data);
  const path = canonicalizeProbePath(resolvedPath);

  console.log(JSON.stringify({
    protocol: RUNTIME_PROBE_PROTOCOL,
    ok,
    enabled,
    path,
    errors,
  }));
  return ok ? 0 : 1;
}
