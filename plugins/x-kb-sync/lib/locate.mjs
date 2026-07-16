/**
 * @file locate.mjs — 定位运行时拓扑文件（宿主无关自持副本）。
 *
 * 真相源是核心 cli/lib/kb-topology.mjs 的 envTopologyOverride；此处刻意复刻
 * 约 10 行规则，不 import 核心（插件是宿主无关外挂）。规则若变，两处对齐。
 */
import { existsSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';

const TOPOLOGY_FILENAME = '.kb-topology.yaml';

function findRepoRoot(start) {
  let dir = resolve(start);
  for (;;) {
    if (existsSync(join(dir, '.git'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return resolve(start);
    dir = parent;
  }
}

/**
 * @param {{ env: object, cwd: string }} ctx
 * @returns {{ dir: string, path: string }} 拓扑所在目录（= sidecar 落点）与文件绝对路径
 */
export function locateTopology({ env, cwd }) {
  const xdir = env.X_KB_DIR;
  const root = findRepoRoot(cwd);
  const dir = (xdir && xdir.trim() !== '')
    ? (isAbsolute(xdir) ? xdir : resolve(root, xdir))
    : root;
  return { dir, path: join(dir, TOPOLOGY_FILENAME) };
}
