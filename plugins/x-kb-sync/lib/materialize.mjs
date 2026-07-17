/**
 * @file materialize.mjs — 冲突物化：把 local/remote/base 落成可见兄弟文件，供任意外挂分析；
 *   可选 --analyze <cmd> 把三份路径交给外部工具。
 */
import { spawnSync } from 'node:child_process';
import { rmSync, writeFileSync } from 'node:fs';

/**
 * @param {{ topoPath: string, localBytes: string|Buffer, remoteBytes: string|Buffer, baseBytes: Buffer|null, writeFile?: Function, rmFile?: Function }} a
 * @returns {{ local: string, remote: string, base: string|null }}
 */
export function materializeConflict({ topoPath, localBytes, remoteBytes, baseBytes, writeFile = writeFileSync, rmFile = rmSync }) {
  const local = topoPath + '.local';
  const remote = topoPath + '.remote';
  writeFile(local, localBytes);
  writeFile(remote, remoteBytes);
  let base = null;
  if (baseBytes != null) {
    base = topoPath + '.base';
    writeFile(base, baseBytes);
  } else {
    rmFile(topoPath + '.base', { force: true });
  }
  return { local, remote, base };
}

/**
 * 把冲突三文件交给外部分析/合并工具：位置参 <local> <remote> [<base>] [<result>] + 环境变量（避入参序歧义）。
 * 其中 <result> = mergeFile（中间分歧文件），外部工具解决后将内容写回此文件，调用方再据此交换到真实拓扑文件。
 * cmd 可带自身参数，如 `"code --wait --merge"`，首词为可执行文件，后续为前置参数。
 * @param {string} cmdStr
 * @param {{ topoPath: string, files: { local, remote, base:string|null }, mergeFile: string, spawn?: Function }} opts
 */
export function runAnalyzeCmd(cmdStr, { topoPath, files, mergeFile, spawn = spawnSync, writeFile = writeFileSync, rmFile = rmSync }) {
  const parts = cmdStr.match(/(?:[^\s"]+|"[^"]*")+/g) ?? [cmdStr];
  const command = parts[0];
  const cmdArgs = parts.slice(1);
  const emptyBaseMarker = topoPath + '.base.empty';
  const args = [...cmdArgs, files.local, files.remote];
  if (files.base) {
    args.push(files.base);
  } else {
    writeFile(emptyBaseMarker, '');
    args.push(emptyBaseMarker);
  }
  args.push(mergeFile);
  spawn(command, args, {
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: {
      ...process.env,
      X_KB_SYNC_TOPOLOGY: topoPath,
      X_KB_SYNC_MERGE: mergeFile,
      X_KB_SYNC_LOCAL: files.local,
      X_KB_SYNC_REMOTE: files.remote,
      X_KB_SYNC_BASE: files.base ?? '',
    },
  });
  rmFile(emptyBaseMarker, { force: true });
}
