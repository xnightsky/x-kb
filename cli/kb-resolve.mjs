#!/usr/bin/env node
/**
 * @file kb-resolve.mjs — 解析默认路径别名的 CLI。
 * @module x-kb/cli/kb-resolve
 *
 * 用法: node cli/kb-resolve.mjs <key>
 *   key: plans / research / roadmap / guides / rules / panel / skills / memory
 * 输出: stdout 打印默认路径，exit 0；未知 key 走 stderr + exit 1
 * 路径值来自内置默认表，不读任何配置文件。
 * 外侧可通过显式上下文或 CLI 参数覆盖。
 *
 * @example
 *   node cli/kb-resolve.mjs plans   # → docs/plans
 *   node cli/kb-resolve.mjs skills  # → skills-def/skills
 */

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  repoRoot,
  DEFAULT_PATHS,
} from './lib/kb-paths.mjs';

const key = process.argv[2];
if (!key) {
  console.error('Usage: node cli/kb-resolve.mjs <key>');
  process.exit(1);
}

const result = DEFAULT_PATHS[key];
if (!result) {
  console.error(`[kb-resolve] 未知 key: ${key}，可用: ${Object.keys(DEFAULT_PATHS).join(', ')}`);
  process.exit(1);
}

const resolved = resolve(repoRoot, result);
if (!existsSync(resolved)) {
  console.error(`[kb-resolve] 警告: 路径不存在 ${result}`);
}

console.log(result);
