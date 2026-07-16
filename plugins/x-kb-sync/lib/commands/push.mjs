/**
 * @file push.mjs — 上传本地拓扑到 gist：三方分析 → create/push/noop/conflict。
 */
import { existsSync, readFileSync } from 'node:fs';
import { analyze, decidePush } from '../conflict.mjs';
import { materializeConflict, runAnalyzeCmd } from '../materialize.mjs';
import { readBaseCache, readState, writeBaseCache, writeState } from '../state.mjs';
import { sha256 } from '../util.mjs';

const DEFAULT_FILENAME = 'kb-topology.yaml';

/**
 * @param {{ topoDir, topoPath, provider, force, analyzeCmd, now, json, defaultFilename?, repoId?, repoUrl? }} deps
 *   defaultFilename —— bin 由 repo-id 算出的 kb-topology.gh-<id>.yaml（缺省回退 DEFAULT_FILENAME）；repoId/repoUrl 写进 state。
 * @returns {{ exitCode, json, lines }}
 */
export function runPush({ topoDir, topoPath, provider, force, analyzeCmd, now, json, defaultFilename, repoId, repoUrl }) {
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
  if (action === 'conflict') {
    const files = materializeConflict({ topoPath, localBytes, remoteBytes: remote.content ?? '', baseBytes: readBaseCache(topoDir) });
    if (analyzeCmd) runAnalyzeCmd(analyzeCmd, { topoPath, files });
    const out = {
      status: 'conflict', verdict, provider: 'gist', gist_id: gistId,
      files, hashes: { local: localHash, remote: remoteHash, base: state.base_hash ?? null },
      hint: `远端领先/双改。--force 覆盖远端（gist 有 revision 可回退），或用工具分析 ${files.remote} 后再 push`,
    };
    return { exitCode: 3, json: out, lines: [`冲突（${verdict}）`, `  本地=${files.local}`, `  远端=${files.remote}`, ...(files.base ? [`  祖先=${files.base}`] : []), `  → --force 覆盖远端，或分析后重推`] };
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
