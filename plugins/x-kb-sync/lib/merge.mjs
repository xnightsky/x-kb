/**
 * @file merge.mjs — git 式三方合并（复用 git merge-file，独立 plumbing，不需 .git 仓库）。
 * 不重叠改动自动并入，重叠处留 <<<<<<< ======= >>>>>>> 标记；退出码=冲突数。runGit 注入缝。
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function defaultRunGit(args) {
  const r = spawnSync('git', args, { encoding: 'utf-8' });
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '', error: r.error ?? null };
}

/**
 * @param {{ base: string|Buffer|null, local: string|Buffer, remote: string|Buffer, runGit?: Function }} a
 * @returns {{ merged: string, conflicts: number, clean: boolean }}
 */
export function threeWayMerge({ base, local, remote, runGit }) {
  const run = runGit ?? defaultRunGit;
  const dir = mkdtempSync(join(tmpdir(), 'kbsync-merge-'));
  try {
    const lp = join(dir, 'local'), bp = join(dir, 'base'), rp = join(dir, 'remote');
    writeFileSync(lp, local);
    writeFileSync(bp, base ?? '');
    writeFileSync(rp, remote);
    const r = run(['merge-file', '-p', '--diff3', '-L', 'LOCAL', '-L', 'BASE', '-L', 'REMOTE', lp, bp, rp]);
    if (r.error) throw new Error(`git merge-file 启动失败: ${r.error.message}（需 git 在 PATH）`);
    if ((r.status == null || r.status < 0) && !r.stdout) throw new Error(`git merge-file 异常: ${r.stderr || 'unknown'}`);
    const conflicts = r.status > 0 ? r.status : 0;
    return { merged: r.stdout, conflicts, clean: conflicts === 0 };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
