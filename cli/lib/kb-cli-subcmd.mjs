/**
 * @file kb-cli-subcmd.mjs — 外部子命令插件分发（Git 式）。
 * @module cli/lib/kb-cli-subcmd
 *
 * 内置未命中时才在 PATH 上解析并 spawn `x-kb-<name>` 独立可执行体，透传 argv/stdio、
 * 转发退出码、忠实转发信号；不启动即扫 PATH、不 import 插件代码、不写 KB sync 标记。
 * 防递归：env 深度哨兵 SUBCMD_SENTINEL（正交于蹦床 REDIRECT_SENTINEL，防「外挂→x-kb→外挂」）。
 * 解析器为纯决策（注入 platform/probe，Linux 上可确定性测 win32 分支）；Windows 走
 * PATHEXT 探测 + cmd/powershell 包装（原生 spawn 忽略 PATHEXT、起不动 npm 的 .cmd/.ps1 shim）。
 * 设计见 docs/design/2026-07-16-cli-external-subcommand-plugin.md。
 */
import { spawnSync as nodeSpawnSync } from 'node:child_process';
import { accessSync, constants as FS, readdirSync, statSync } from 'node:fs';
import { posix, win32 } from 'node:path';

/** env 深度哨兵：防「外挂→x-kb→外挂」递归。与蹦床 `_X_KB_REDIRECTED` 正交、不复用。 */
export const SUBCMD_SENTINEL = '_X_KB_SUBCMD_DEPTH';

/** 外部分发允许的最大深度（1 = 允许 x-kb→插件一跳；插件内再触发外部子命令即拒绝）。 */
export const MAX_SUBCMD_DEPTH = 1;

/** 合法子命令名：小写字母/数字开头，其后小写/数字/连字符。拒绝路径分隔、点、空白、大写。 */
const NAME_RE = /^[a-z0-9][a-z0-9-]*$/;

/** @param {unknown} name @returns {boolean} */
export function isValidSubcommandName(name) {
  return typeof name === 'string' && NAME_RE.test(name);
}

/** 默认探针：存在、是文件、且当前进程可执行（POSIX 查 X_OK；Windows 上 X_OK≈存在，执行性靠 PATHEXT）。 */
function defaultProbe(p) {
  try {
    if (!statSync(p).isFile()) return false;
    accessSync(p, FS.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** Windows 命中后按扩展名决定启动前缀（.cmd/.bat 走 cmd.exe /c；.ps1 走 powershell -File；其余直启）。 */
function winLaunch(cand, ext, env) {
  const e = ext.toLowerCase();
  if (e === '.cmd' || e === '.bat') {
    return { kind: 'found', cmd: env.ComSpec || 'cmd.exe', args: ['/c', cand] };
  }
  if (e === '.ps1') {
    return { kind: 'found', cmd: 'powershell.exe', args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', cand] };
  }
  return { kind: 'found', cmd: cand, args: [] };
}

/**
 * 纯决策：把子命令名解析为 `x-kb-<name>` 的启动前缀，不 spawn、不打印。
 * 结果绝对/全限定（防 PATH 劫持）；空 PATH 元素（=cwd）被丢弃。
 *
 * @param {string} name
 * @param {{ env?: NodeJS.ProcessEnv, platform?: string, probe?: (p:string)=>boolean }} [opts]
 * @returns {{kind:'found', cmd:string, args:string[]} | {kind:'none'} | {kind:'invalid'}}
 */
export function resolvePluginExecutable(name, opts = {}) {
  if (!isValidSubcommandName(name)) return { kind: 'invalid' };
  const env = opts.env ?? process.env;
  const platform = opts.platform ?? process.platform;
  const probe = opts.probe ?? defaultProbe;
  const isWin = platform === 'win32';
  const pathlib = isWin ? win32 : posix;
  const dirs = String(env.PATH ?? env.Path ?? '').split(isWin ? ';' : ':').filter(Boolean);
  const base = `x-kb-${name}`;
  if (isWin) {
    const exts = String(env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD')
      .split(';').map((e) => e.trim()).filter(Boolean);
    for (const dir of dirs) {
      for (const ext of exts) {
        const cand = pathlib.join(dir, base + ext);
        if (probe(cand)) return winLaunch(cand, ext, env);
      }
    }
    return { kind: 'none' };
  }
  for (const dir of dirs) {
    const cand = pathlib.join(dir, base);
    if (probe(cand)) return { kind: 'found', cmd: cand, args: [] };
  }
  return { kind: 'none' };
}

/**
 * 显式扫描 PATH 中可分发的 `x-kb-*` 外部子命令，不执行候选程序。
 * 结果保持 PATH 顺序；Windows 同目录的多种 shim 按 PATHEXT 优先级归并。
 *
 * @param {{
 *   env?: NodeJS.ProcessEnv,
 *   platform?: string,
 *   readDir?: (dir:string)=>string[],
 *   probe?: (path:string)=>boolean,
 *   builtinNames?: Set<string>,
 * }} [opts]
 * @returns {{plugins:Array<{name:string,path:string,status:'available'|'shadowed'|'blocked-by-builtin',shadowedBy?:string}>, warnings:Array<{code:string,name:string,path:string,shadowedBy?:string}>}}
 */
export function listPluginExecutables(opts = {}) {
  const env = opts.env ?? process.env;
  const platform = opts.platform ?? process.platform;
  const readDir = opts.readDir ?? ((dir) => readdirSync(dir));
  const probe = opts.probe ?? defaultProbe;
  const builtinNames = opts.builtinNames ?? new Set();
  const isWin = platform === 'win32';
  const pathlib = isWin ? win32 : posix;
  const dirs = String(env.PATH ?? env.Path ?? '').split(isWin ? ';' : ':').filter(Boolean);
  const extensions = isWin
    ? String(env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';').map((ext) => ext.trim().toLowerCase()).filter(Boolean)
    : [];
  const plugins = [];
  const warnings = [];
  const firstByName = new Map();

  for (const dir of dirs) {
    let names;
    try { names = readDir(dir); } catch { continue; }
    const candidates = new Map();
    for (const filename of names) {
      const text = String(filename);
      let name;
      let rank = 0;
      if (isWin) {
        const lower = text.toLowerCase();
        const ext = extensions.find((item) => lower.endsWith(item));
        if (!ext) continue;
        const stem = text.slice(0, -ext.length);
        if (!stem.toLowerCase().startsWith('x-kb-')) continue;
        name = stem.slice(5).toLowerCase();
        rank = extensions.indexOf(ext);
      } else {
        if (!text.startsWith('x-kb-')) continue;
        name = text.slice(5);
      }
      if (!isValidSubcommandName(name)) continue;
      const path = pathlib.join(dir, text);
      const prior = candidates.get(name);
      if (!prior || rank < prior.rank) candidates.set(name, { name, path, rank });
    }

    for (const candidate of [...candidates.values()].sort((a, b) => a.name.localeCompare(b.name))) {
      if (!probe(candidate.path)) {
        warnings.push({ code: 'not-executable', name: candidate.name, path: candidate.path });
        continue;
      }
      if (builtinNames.has(candidate.name)) {
        plugins.push({ name: candidate.name, path: candidate.path, status: 'blocked-by-builtin' });
        warnings.push({ code: 'blocked-by-builtin', name: candidate.name, path: candidate.path });
        continue;
      }
      const shadowedBy = firstByName.get(candidate.name);
      if (shadowedBy) {
        plugins.push({ name: candidate.name, path: candidate.path, status: 'shadowed', shadowedBy });
        warnings.push({ code: 'shadowed', name: candidate.name, path: candidate.path, shadowedBy });
        continue;
      }
      firstByName.set(candidate.name, candidate.path);
      plugins.push({ name: candidate.name, path: candidate.path, status: 'available' });
    }
  }
  return { plugins, warnings };
}

/**
 * 编排：内置未命中后尝试外部子命令分发。解析 → 命中则（过递归哨兵后）spawn 透传。
 * 决策与副作用分离：spawn/warn/resolve 均可注入以便确定性测；不调 process.exit（由入口据返回值退出）。
 *
 * @param {object} o
 * @param {string} o.cmd - 用户敲的子命令名（已确认未命中内置）。
 * @param {string[]} [o.args] - `<name>` 之后的原始透传参数（git 剥名：不含 name 本身）。
 * @param {NodeJS.ProcessEnv} o.env
 * @param {number} [o.maxDepth] - 默认 MAX_SUBCMD_DEPTH。
 * @param {(name:string, opts:object)=>object} [o.resolve] - 默认 resolvePluginExecutable。
 * @param {typeof nodeSpawnSync} [o.spawn] - 默认 node:child_process.spawnSync。
 * @param {(msg:string)=>void} [o.warn] - 默认 stderr。
 * @returns {{handled:false} | {handled:true, status:number, signal?:string|null}}
 */
export function maybeDispatchSubcommand(o) {
  const warn = o.warn ?? ((m) => process.stderr.write(m + '\n'));
  const spawn = o.spawn ?? nodeSpawnSync;
  const resolve = o.resolve ?? resolvePluginExecutable;
  const env = o.env ?? process.env;
  const maxDepth = o.maxDepth ?? MAX_SUBCMD_DEPTH;
  const passthrough = o.args ?? [];

  const r = resolve(o.cmd, { env });
  if (r.kind !== 'found') return { handled: false }; // none/invalid → 回落原有「未知子命令」硬失败

  const parsed = Number.parseInt(env[SUBCMD_SENTINEL], 10);
  const depth = Number.isFinite(parsed) ? parsed : 0;
  if (depth >= maxDepth) {
    warn(`[x-kb] 拒绝分发外部子命令 x-kb-${o.cmd}：疑似递归（深度 ${depth}）`);
    return { handled: true, status: 1 };
  }

  const res = spawn(r.cmd, r.args.concat(passthrough), {
    stdio: 'inherit',
    env: { ...env, [SUBCMD_SENTINEL]: String(depth + 1) },
  });
  if (res.error) {
    warn(`[x-kb] 启动外部子命令 x-kb-${o.cmd} 失败：${res.error.message}（回退未知子命令提示）`);
    return { handled: false };
  }
  return { handled: true, status: res.status ?? 1, signal: res.signal ?? null };
}
