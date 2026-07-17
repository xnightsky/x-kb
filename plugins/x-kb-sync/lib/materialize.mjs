/**
 * @file materialize.mjs — 冲突物化：把 local/remote/base 落成可见兄弟文件，供任意外挂分析；
 *   可选 --analyze <cmd> 把三份路径交给外部工具。
 */
import { spawnSync } from 'node:child_process';
import { rmSync, writeFileSync } from 'node:fs';

/**
 * @param {{ topoPath: string, localBytes: string|Buffer, remoteBytes: string|Buffer, baseBytes: Buffer|null }} a
 * @returns {{ local: string, remote: string, base: string|null }}
 */
export function materializeConflict({ topoPath, localBytes, remoteBytes, baseBytes }) {
  const local = topoPath + '.local';
  const remote = topoPath + '.remote';
  writeFileSync(local, localBytes);
  writeFileSync(remote, remoteBytes);
  let base = null;
  if (baseBytes != null) {
    base = topoPath + '.base';
    writeFileSync(base, baseBytes);
  } else {
    rmSync(topoPath + '.base', { force: true });
  }
  return { local, remote, base };
}

/**
 * 把冲突三文件交给外部分析/合并工具：位置参 <local> <remote> [<base>] + 环境变量（避入参序歧义）。
 * @param {string} cmd
 * @param {{ topoPath: string, files: { local, remote, base:string|null }, spawn?: Function }} opts
 */
export function runAnalyzeCmd(cmd, { topoPath, files, spawn = spawnSync }) {
  const args = [files.local, files.remote];
  if (files.base) args.push(files.base);
  spawn(cmd, args, {
    stdio: 'inherit',
    env: {
      ...process.env,
      X_KB_SYNC_TOPOLOGY: topoPath,
      X_KB_SYNC_LOCAL: files.local,
      X_KB_SYNC_REMOTE: files.remote,
      X_KB_SYNC_BASE: files.base ?? '',
    },
  });
}
