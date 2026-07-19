/**
 * @file kb-codex-topology.mjs — Codex wrapper 的仓内运行时 topology 硬闸
 * @module extension/codex/kb-codex-topology
 *
 * Codex plugin 是用户级安装，但 x-kb 的知识配置属于各仓。本模块只回答一个问题：
 * 「当前事件所在的 Git 仓，此刻是否维护着一份有效且启用的**仓内**运行时 topology？」
 *
 * 本模块不复制任何 YAML / schema 语义，判定一律交给 CLI 私有 `__runtime-probe`；
 * 也永不接受 `.kb-topology.example.yaml`——模板不是「本仓已接入」的证据。
 */

import { spawnSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';

/** 私有探针输出协议版本，必须与 `cli/commands/kb-runtime-probe.mjs` 一致。 */
export const RUNTIME_PROBE_PROTOCOL = 'x-kb-runtime-probe/v1';

const TOPOLOGY_FILENAME = '.kb-topology.yaml';

/** 尽力 canonicalize；目标不可解析时返回 resolve 后的绝对路径。 */
function canonical(path) {
  const absolute = resolve(path);
  try {
    return realpathSync(absolute);
  } catch {
    return absolute;
  }
}

/** 平台感知的 canonical 路径相等判定（Windows 大小写不敏感）。 */
function samePath(a, b) {
  const left = canonical(a);
  const right = canonical(b);
  return process.platform === 'win32'
    ? left.toLowerCase() === right.toLowerCase()
    : left === right;
}

/**
 * 从 start 向上严格寻找真实 `.git` 标记。
 * 与 CLI 的 `findRepoRoot` 不同：找不到时返回 null，绝不回退起点。
 *
 * @param {string} start - hook payload 中的工作目录。
 * @returns {string|null} canonical 仓根绝对路径；非 Git 目录返回 null。
 */
export function findStrictRepoRoot(start) {
  let dir;
  try {
    dir = realpathSync(resolve(start));
  } catch {
    return null;
  }
  for (;;) {
    if (existsSync(join(dir, '.git'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/**
 * 按 realpath 后的路径段判断 candidate 是否严格位于 root 内。
 * realpath 让 symlink/junction 逃逸暴露；路径段比较让 sibling-prefix 伪命中失效。
 *
 * @param {string} root - canonical 仓根。
 * @param {string} candidate - 候选文件绝对路径。
 * @returns {boolean}
 */
function isInsideRepo(root, candidate) {
  let realCandidate;
  try {
    realCandidate = realpathSync(candidate);
  } catch {
    return false;
  }
  const rel = relative(root, realCandidate);
  if (!rel || isAbsolute(rel)) return false;
  return rel.split(/[\\/]/)[0] !== '..';
}

/**
 * 定位本次事件唯一可被授权的运行时 topology。
 *
 * 优先级：仓内 `X_KB_DIR/.kb-topology.yaml`（存在时）→ 仓根 `.kb-topology.yaml`。
 * `X_KB_DIR` 命中但落在仓外时整体拒绝，不静默回退仓根——继承自其他仓的绝对
 * 覆盖不能借当前仓的 topology 激活。
 *
 * @param {string} cwd - hook payload 中的工作目录。
 * @param {NodeJS.ProcessEnv} env - 调用方环境。
 * @returns {{root: string, dir: string, path: string}|null} canonical 目标；不可授权时 null。
 */
export function resolveRepoTopology(cwd, env) {
  const root = findStrictRepoRoot(cwd);
  if (!root) return null;

  const overrideDir = env.X_KB_DIR;
  if (overrideDir) {
    const dir = isAbsolute(overrideDir) ? overrideDir : resolve(root, overrideDir);
    const candidate = join(dir, TOPOLOGY_FILENAME);
    if (existsSync(candidate)) {
      if (!isInsideRepo(root, candidate)) return null;
      const path = canonical(candidate);
      return { root, dir: dirname(path), path };
    }
  }

  const rootCandidate = join(root, TOPOLOGY_FILENAME);
  if (!existsSync(rootCandidate) || !isInsideRepo(root, rootCandidate)) return null;
  const path = canonical(rootCandidate);
  return { root, dir: dirname(path), path };
}

/**
 * 复用 delegate 的 CLI 解析优先级：显式 `KB_CLI_PATH` 权威，其次仓内布局，最后全局蹦床。
 *
 * @param {string} root - canonical 仓根。
 * @param {NodeJS.ProcessEnv} env
 * @returns {{file: string, args: string[], shell?: boolean}|null}
 */
function resolveCliCommand(root, env) {
  const override = env.KB_CLI_PATH;
  if (override) {
    return existsSync(override) ? { file: process.execPath, args: [override] } : null;
  }
  const local = [
    join(root, 'cli', 'kb-cli.mjs'),
    join(root, 'skills-def', 'kb', 'cli', 'kb-cli.mjs'),
  ].find((candidate) => existsSync(candidate));
  if (local) return { file: process.execPath, args: [local] };
  return { file: 'x-kb', args: [], shell: process.platform === 'win32' };
}

/**
 * 用无副作用私有探针确认目标 topology 有效且启用。
 *
 * 只接受协议版本、`ok:true`、`enabled:true` 与 canonical path 全部匹配；
 * 旧 CLI 不认识该下划线动词，会无副作用非零退出，因而自然判定为静默。
 *
 * @param {{root: string, dir: string, path: string}} target - `resolveRepoTopology` 的结果。
 * @param {NodeJS.ProcessEnv} env - 调用方环境。
 * @param {number} timeoutMs - 本阶段可用的剩余预算。
 * @returns {{X_KB_DIR: string, X_KB_RUNTIME_TOPOLOGY_ONLY: string}|null} 授权后钉死给 delegate 的 env；未授权时 null。
 */
export function probeRuntimeTopology(target, env, timeoutMs) {
  if (!(timeoutMs > 0)) return null;
  const cli = resolveCliCommand(target.root, env);
  if (!cli) return null;

  const pinned = { X_KB_DIR: target.dir, X_KB_RUNTIME_TOPOLOGY_ONLY: '1' };
  let result;
  try {
    result = spawnSync(cli.file, [...cli.args, '__runtime-probe', '--json'], {
      cwd: target.root,
      input: '',
      encoding: 'utf8',
      timeout: timeoutMs,
      env: { ...env, ...pinned },
      windowsHide: true,
      shell: cli.shell,
    });
  } catch {
    return null;
  }
  if (result.error || result.status !== 0 || !result.stdout) return null;

  let data;
  try {
    data = JSON.parse(result.stdout);
  } catch {
    return null;
  }
  if (data?.protocol !== RUNTIME_PROBE_PROTOCOL) return null;
  if (data.ok !== true || data.enabled !== true) return null;
  if (typeof data.path !== 'string' || !samePath(data.path, target.path)) return null;

  return pinned;
}
