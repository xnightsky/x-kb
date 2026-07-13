#!/usr/bin/env node
/**
 * @file kb-paths.mjs — kb 路径默认值与仓库根工具
 * @module x-kb/cli/lib/kb-paths
 *
 * 路径不再通过宿主级中心配置文件承载；skill 使用默认约定路径，
 * 外侧可通过显式上下文/CLI 参数覆盖。
 */

import { existsSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';

/**
 * 定位宿主仓库根：从起点（默认 process.cwd()）向上走，遇到含 `.git`
 * 的目录即为宿主根；到文件系统根仍未命中则回退起点。
 *
 * @param {string} [start=process.cwd()] - 起始目录。
 * @returns {string} 宿主仓库根的绝对路径。
 */
export function findRepoRoot(start = process.cwd()) {
  let dir = resolve(start);
  for (;;) {
    if (existsSync(join(dir, '.git'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return resolve(start);
    dir = parent;
  }
}

/** 宿主仓库根（按调用进程 cwd 解析）。 */
export const repoRoot = findRepoRoot();

/** 默认路径别名表（skill 独立运行时 `${key}` 的解析目标） */
export const DEFAULT_PATHS = {
  rules: '.',
  panel: '.',
  plans: 'docs/plans',
  research: 'docs/research',
  roadmap: 'docs/roadmap',
  guides: 'docs/guides',
  skills: 'skills-def/skills',
  memory: 'kb-memory', // boundary-allow: 路径默认值（memory 目录约定名，非 skill 引用）
};
