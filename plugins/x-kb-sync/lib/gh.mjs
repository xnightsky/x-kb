/**
 * @file gh.mjs — GitHub CLI 薄封装。runGh 是注入缝（测试可替身）；GhError 承载失败态。
 */
import { spawnSync } from 'node:child_process';

export class GhError extends Error {
  /** @param {number} status @param {string} stderr */
  constructor(status, stderr) {
    super(`gh 失败（status ${status}）`);
    this.name = 'GhError';
    this.status = status;
    this.stderr = stderr;
  }
}

/**
 * 跑 `gh <args>`。内容经 opts.input 走 stdin。返回 spawnSync 结果形。
 * @param {string[]} args
 * @param {{ input?: string, env?: object, cwd?: string }} [opts]
 * @returns {{ status: number|null, stdout: string, stderr: string, error: Error|null }}
 */
export function runGh(args, opts = {}) {
  const r = spawnSync('gh', args, {
    input: opts.input,
    env: opts.env ?? process.env,
    cwd: opts.cwd,
    encoding: 'utf-8',
  });
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '', error: r.error ?? null };
}

/** 把 runGh 结果里的失败态归一成 GhError（gh 缺失→127）。命中失败即抛。 */
export function ensureOk(r) {
  if (r.error) throw new GhError(r.error.code === 'ENOENT' ? 127 : 1, r.error.message);
  if (r.status !== 0) throw new GhError(r.status ?? 1, r.stderr);
  return r;
}
