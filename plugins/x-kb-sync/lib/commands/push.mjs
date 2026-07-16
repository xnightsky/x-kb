/**
 * @file push.mjs — 上传本地拓扑到 gist：三方分析 → create/push/noop/merge（git 式三方合并）。
 */
import { existsSync, readFileSync } from 'node:fs';
import { analyze, decidePush } from '../conflict.mjs';
import { materializeConflict, runAnalyzeCmd } from '../materialize.mjs';
import { threeWayMerge } from '../merge.mjs';
import { readBaseCache, readState, writeBaseCache, writeState } from '../state.mjs';
import { backupFile, sha256, writeFileAtomic } from '../util.mjs';

const DEFAULT_FILENAME = 'kb-topology.yaml';

/**
 * @param {{ topoDir, topoPath, provider, force, analyzeCmd, validate, runGit?, now, json, defaultFilename?, repoId?, repoUrl? }} deps
 *   defaultFilename —— bin 由 repo-id 算出的 kb-topology.gh-<id>.yaml（缺省回退 DEFAULT_FILENAME）；repoId/repoUrl 写进 state。
 *   validate(): { status:number, stderr:string } —— 合并 clean 后回调 `x-kb validate`；runGit 注入进 threeWayMerge（缺省用真 git）。
 * @returns {{ exitCode, json, lines }}
 */
export function runPush({ topoDir, topoPath, provider, force, analyzeCmd, validate, runGit, now, json, defaultFilename, repoId, repoUrl }) {
  if (!existsSync(topoPath)) {
    return { exitCode: 1, json: { error: 'topology-missing', path: topoPath }, lines: [`本地拓扑不存在: ${topoPath}`] };
  }
  const localBytes = readFileSync(topoPath);
  const localHash = sha256(localBytes);
  const state = readState(topoDir) ?? {};
  const gistId = state.gist_id ?? null;
  const filename = state.remote_filename ?? defaultFilename ?? DEFAULT_FILENAME;

  const remote = gistId ? provider.pull({ gistId, filename }) : { missing: true };
  const remoteHash = remote.missing ? null : sha256(remote.content);
  const verdict = analyze({ base: state.base_hash ?? null, local: localHash, remote: remoteHash });
  const action = decidePush(verdict, force);

  if (action === 'noop') {
    return { exitCode: 0, json: { status: 'ok', action: 'noop', verdict }, lines: [`已同步（${verdict}），无需 push`] };
  }
  if (action === 'merge') {
    const baseBytes = readBaseCache(topoDir);
    const { merged, conflicts, clean } = threeWayMerge({ base: baseBytes, local: localBytes, remote: remote.content, runGit });
    backupFile(topoPath);
    writeFileAtomic(topoPath, merged);
    if (!clean) {
      const files = materializeConflict({ topoPath, localBytes, remoteBytes: remote.content, baseBytes });
      if (analyzeCmd) runAnalyzeCmd(analyzeCmd, { topoPath, files });
      return { exitCode: 3, json: { status: 'conflict', verdict, conflicts, provider: 'gist', gist_id: gistId, files, hashes: { local: localHash, remote: remoteHash, base: state.base_hash ?? null }, hint: `${conflicts} 处冲突已写进本地（git 标记）；解完重跑 push，或 --force 覆盖远端` }, lines: [`合并冲突（${conflicts} 处，git 标记写入 ${files.local}）`, `  → 解冲突后重跑 push，或 --force`] };
    }
    const v = validate();
    if (v.status !== 0) return { exitCode: v.status || 1, json: { status: 'validate-failed', verdict, stderr: v.stderr }, lines: [`⚠ 合并结果未过 x-kb validate：`, v.stderr, `  已写本地（.bak 存原文件）`] };
    const res = provider.push({ content: merged, filename, gistId });
    writeState(topoDir, { provider: 'gist', gist_id: res.id, remote_filename: res.filename, repo_id: repoId ?? state.repo_id ?? null, repo_url: repoUrl ?? state.repo_url ?? null, base_hash: sha256(merged), base_synced_at: now(), remote_updated_at: res.updatedAt ?? now() });
    writeBaseCache(topoDir, merged);
    return { exitCode: 0, json: { status: 'ok', action: 'merge', verdict, conflicts: 0, gist_id: res.id, url: res.url }, lines: [`已合并两端改动并推上 gist: ${res.url}`] };
  }
  // create / push
  const res = provider.push({ content: localBytes, filename, gistId: action === 'create' ? null : gistId });
  writeState(topoDir, {
    provider: 'gist', gist_id: res.id, remote_filename: res.filename,
    repo_id: repoId ?? state.repo_id ?? null, repo_url: repoUrl ?? state.repo_url ?? null,
    base_hash: localHash, base_synced_at: now(), remote_updated_at: res.updatedAt ?? now(),
  });
  writeBaseCache(topoDir, localBytes);
  return { exitCode: 0, json: { status: 'ok', action, verdict, gist_id: res.id, url: res.url }, lines: [`已 ${action === 'create' ? '创建' : '更新'} gist: ${res.url}`] };
}
