/**
 * @file pull.mjs — 从 gist 拉取覆盖本地：解析 id → 三方分析 → 备份+原子写+validate/merge（git 式三方合并）。
 */
import { existsSync, readFileSync } from 'node:fs';
import { analyze, decidePull } from '../conflict.mjs';
import { materializeConflict, runAnalyzeCmd } from '../materialize.mjs';
import { threeWayMerge } from '../merge.mjs';
import { readBaseCache, readState, writeBaseCache, writeState } from '../state.mjs';
import { backupFile, sha256, writeFileAtomic } from '../util.mjs';

const DEFAULT_FILENAME = 'kb-topology.yaml';

/** 解析 gist id：URL 取末段；裸 id 原样。 */
function parseGistId(arg) { return arg.includes('/') ? arg.split('/').filter(Boolean).pop() : arg; }

/**
 * @param {{ topoDir, topoPath, provider, gistArg, force, analyzeCmd, validate, runGit?, now, json, defaultFilename?, repoId?, repoUrl? }} deps
 *   validate(): { status:number, stderr:string } —— 注入的 `x-kb validate` 缝；runGit 注入进 threeWayMerge（缺省用真 git）；defaultFilename/repoId/repoUrl 同 push。
 * @returns {{ exitCode, json, lines }}
 */
export function runPull({ topoDir, topoPath, provider, gistArg, force, analyzeCmd, validate, runGit, now, json, defaultFilename, repoId, repoUrl }) {
  const state = readState(topoDir) ?? {};
  const argId = gistArg ? parseGistId(gistArg) : null;
  const gistId = argId ?? state.gist_id ?? null;
  if (!gistId) {
    return { exitCode: 1, json: { error: 'no-gist-id' }, lines: ['缺 gist id：给 `x-kb sync pull <id|url>` 或先 push 建立关联'] };
  }
  if (argId && state.gist_id && argId !== state.gist_id && !force) {
    return { exitCode: 1, json: { error: 'gist-id-mismatch', arg: argId, recorded: state.gist_id }, lines: [`参数 gist(${argId}) 与已关联(${state.gist_id})不一致；确认请加 --force`] };
  }
  const filename = state.remote_filename ?? defaultFilename ?? DEFAULT_FILENAME;
  const remote = provider.pull({ gistId, filename });
  const remoteHash = sha256(remote.content);
  const localExists = existsSync(topoPath);
  const localBytes = localExists ? readFileSync(topoPath) : null;
  const localHash = localExists ? sha256(localBytes) : null;

  const verdict = analyze({ base: state.base_hash ?? null, local: localHash, remote: remoteHash });
  const action = decidePull(verdict, force);

  if (action === 'noop') {
    return { exitCode: 0, json: { status: 'ok', action: 'noop', verdict }, lines: [`已同步（${verdict}），无需 pull`] };
  }
  if (action === 'error') {
    return { exitCode: 1, json: { status: 'error', verdict }, lines: [`无可拉内容（${verdict}）`] };
  }
  if (action === 'merge') {
    const baseBytes = readBaseCache(topoDir);
    const { merged, conflicts, clean } = threeWayMerge({ base: baseBytes, local: localBytes ?? '', remote: remote.content, runGit });
    const bak = backupFile(topoPath);
    writeFileAtomic(topoPath, merged);
    if (!clean) {
      const files = materializeConflict({ topoPath, localBytes: localBytes ?? '', remoteBytes: remote.content, baseBytes });
      if (analyzeCmd) runAnalyzeCmd(analyzeCmd, { topoPath, files });
      return { exitCode: 3, json: { status: 'conflict', verdict, conflicts, provider: 'gist', gist_id: gistId, files, hashes: { local: localHash, remote: remoteHash, base: state.base_hash ?? null }, backup: bak, hint: `${conflicts} 处冲突已写进本地（git 标记）；解完重跑 pull，或 --force 覆盖本地` }, lines: [`合并冲突（${conflicts} 处，git 标记写入 ${files.local}）`, `  → 解冲突后重跑，或 --force`] };
    }
    const v = validate();
    if (v.status !== 0) return { exitCode: v.status || 1, json: { status: 'validate-failed', verdict, stderr: v.stderr, backup: bak }, lines: [`⚠ 合并结果未过 validate：`, v.stderr, bak ? `  原文件备份: ${bak}` : ''] };
    writeState(topoDir, { provider: 'gist', gist_id: gistId, remote_filename: remote.filename ?? filename, repo_id: repoId ?? state.repo_id ?? null, repo_url: repoUrl ?? state.repo_url ?? null, base_hash: remoteHash, base_synced_at: now(), remote_updated_at: remote.updatedAt });
    writeBaseCache(topoDir, remote.content);
    return { exitCode: 0, json: { status: 'ok', action: 'merge', verdict, conflicts: 0, gist_id: gistId, backup: bak }, lines: [`已合并远端改动到本地${bak ? `（原文件备份 ${bak}）` : ''}`] };
  }
  // pull：备份 → 原子写 → validate
  const bak = backupFile(topoPath);
  writeFileAtomic(topoPath, remote.content);
  const v = validate();
  if (v.status !== 0) {
    return { exitCode: v.status || 1, json: { status: 'validate-failed', stderr: v.stderr, backup: bak }, lines: [`⚠ 拉下来的拓扑未通过 x-kb validate：`, v.stderr, bak ? `  原文件已备份: ${bak}` : ''] };
  }
  writeState(topoDir, {
    provider: 'gist', gist_id: gistId, remote_filename: remote.filename ?? filename,
    repo_id: repoId ?? state.repo_id ?? null, repo_url: repoUrl ?? state.repo_url ?? null,
    base_hash: remoteHash, base_synced_at: now(), remote_updated_at: remote.updatedAt,
  });
  writeBaseCache(topoDir, remote.content);
  return { exitCode: 0, json: { status: 'ok', action: 'pull', verdict, gist_id: gistId, backup: bak }, lines: [`已从 gist 拉取覆盖本地${bak ? `（原文件备份 ${bak}）` : ''}`] };
}
