/**
 * @file kb-cli-redirect.mjs — 全局 x-kb CLI 蹦床。
 * @module cli/lib/kb-cli-redirect
 *
 * KB_CLI_PATH 指向「异于本文件的合法 CLI 文件」时，本进程 re-exec 到该文件、透传 stdio、
 * 转发退出码——让「模型 bash 里敲的 x-kb」（经全局符号链接解析到规范仓 CLI）也命中被测
 * dev/worktree CLI，免 npm-link / branch-switch / PATH-shim。
 * 防环双保险：realpath 自比（目标即自身 → 不跳）+ 子进程哨兵 REDIRECT_SENTINEL（单跳封顶）。
 * 变量指错（缺失/非文件/spawn 报错）→ stderr 告警 + 回退跑自身（永不 brick）。未设变量时零开销。
 */
import { spawnSync } from 'node:child_process';
import { existsSync, realpathSync, statSync } from 'node:fs';

/** 已重定向哨兵：置于子进程 env，防止链式再蹦床（即便 realpath 自比病态失配）。 */
export const REDIRECT_SENTINEL = '_X_KB_REDIRECTED';

/**
 * 纯决策：只读文件系统（对 target 做 exists/stat/realpath），不 spawn、不打印。
 * @param {NodeJS.ProcessEnv} env
 * @param {string} selfPath - 本 CLI 文件路径（fileURLToPath(import.meta.url)）。
 * @returns {{kind:'run'}|{kind:'redirect', target:string}|{kind:'warn', message:string}}
 */
export function decideRedirect(env, selfPath) {
  const raw = env.KB_CLI_PATH;
  if (!raw || raw.trim() === '') return { kind: 'run' };
  if (env[REDIRECT_SENTINEL] === '1') return { kind: 'run' };
  if (!existsSync(raw) || !statSync(raw).isFile()) {
    return { kind: 'warn', message: `[x-kb] KB_CLI_PATH 指向的 CLI 不存在或非文件：${raw}（改跑全局 CLI）` };
  }
  let selfReal;
  let targetReal;
  try { selfReal = realpathSync(selfPath); } catch { selfReal = selfPath; }
  try { targetReal = realpathSync(raw); } catch { targetReal = raw; }
  if (targetReal === selfReal) return { kind: 'run' };
  return { kind: 'redirect', target: targetReal };
}

/**
 * 编排：决策 → redirect 则 spawnSync 到目标（透传 stdio、置哨兵、转发退出码）；
 * warn 则告警并回退；run 直接回退（跑自身）。
 * @param {object} o
 * @param {string} o.selfPath
 * @param {string[]} o.argv - process.argv.slice(2)
 * @param {NodeJS.ProcessEnv} o.env
 * @param {(msg:string)=>void} [o.warn] - 默认 stderr。
 * @param {typeof spawnSync} [o.spawn] - 默认 node:child_process.spawnSync（测试可注入）。
 * @returns {{handled:false}|{handled:true, status:number}}
 */
export function maybeRedirectCli(o) {
  const warn = o.warn ?? ((m) => process.stderr.write(m + '\n'));
  const spawn = o.spawn ?? spawnSync;
  const d = decideRedirect(o.env, o.selfPath);
  if (d.kind === 'warn') { warn(d.message); return { handled: false }; }
  if (d.kind === 'run') return { handled: false };
  const r = spawn(process.execPath, [d.target, ...o.argv], {
    stdio: 'inherit',
    env: { ...o.env, [REDIRECT_SENTINEL]: '1' },
  });
  if (r.error) { warn(`[x-kb] 重定向到 ${d.target} 失败：${r.error.message}（改跑全局 CLI）`); return { handled: false }; }
  return { handled: true, status: r.status ?? 1 };
}
