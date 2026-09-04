/**
 * @file pull.mjs — 从远端拉取覆盖本地（provider 无关）：定位 → 三方分析 → 备份+原子写+validate/merge。
 */
import { existsSync, readFileSync } from 'node:fs';
import { analyze, decidePull } from '../conflict.mjs';
import { existingConflictResult, handleMergeConflict } from '../conflict-report.mjs';
import { threeWayMerge } from '../merge.mjs';
import { readBaseCache, readState, writeBaseCache, writeState } from '../state.mjs';
import { backupFile, sha256, writeFileAtomic } from '../util.mjs';

/** 解析 gist id：URL 取末段；裸 id 原样。（仅 gist provider 认这个定位符；repo provider 用算出的 path，忽略它） */
function parseGistId(arg) { return arg.includes('/') ? arg.split('/').filter(Boolean).pop() : arg; }

/**
 * @param {{ topoDir, topoPath, provider, gistArg, force, writeConflict?, analyzeCmd, validate, runGit?, now, json, defaultFilename?, repoId?, repoUrl? }} deps
 *   provider —— 泛化接口 { describe(ctx), fetch(ctx), store(ctx, content), webUrl(state) }；ctx = { state, repoId, repoUrl, defaultFilename }。
 *   validate(): { status:number, stderr:string } —— 注入的 `x-kb validate` 缝；runGit 注入进 threeWayMerge（缺省用真 git）；defaultFilename/repoId/repoUrl 同 push。
 * @returns {{ exitCode, json, lines }}
 */
export function runPull({ topoDir, topoPath, provider, gistArg, force, writeConflict = false, analyzeCmd, validate, runGit, now, json: _json, defaultFilename, repoId, repoUrl }) {
  const state = readState(topoDir) ?? {};
  const argId = gistArg ? parseGistId(gistArg) : null;
  if (argId && state.gist_id && argId !== state.gist_id && !force) {
    return { exitCode: 1, json: { error: 'gist-id-mismatch', arg: argId, recorded: state.gist_id }, lines: [`参数 gist(${argId}) 与已关联(${state.gist_id})不一致；确认请加 --force`] };
  }
  const localExists = existsSync(topoPath);
  const localBytes = localExists ? readFileSync(topoPath) : null;
  const existingConflict = localBytes == null ? null : existingConflictResult({ content: localBytes, topoPath, command: 'pull' });
  if (existingConflict) return existingConflict;
  // 显式给了定位符 → 并入本次 ctx.state 供 gist provider 抓取（repo provider 用算出的 path，忽略此字段）。
  const ctx = { state: argId ? { ...state, gist_id: argId } : state, repoId, repoUrl, defaultFilename };

  const remote = provider.fetch(ctx);
  if (remote.missing) {
    return { exitCode: 1, json: { error: 'no-gist-id' }, lines: ['缺 gist id：给 `x-kb sync pull <id|url>` 或先 push 建立关联'] };
  }
  const { persistBase } = provider.describe(ctx);
  const remoteHash = sha256(remote.content);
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
    if (!clean) {
      return handleMergeConflict({ topoPath, merged, conflicts, verdict, sources: { local: localBytes ?? '', base: baseBytes, remote: remote.content }, command: 'pull', writeConflict, analyzeCmd, extraJson: { provider: state.provider ?? 'gist', hashes: { local: localHash, remote: remoteHash, base: state.base_hash ?? null } } });
    }
    const bak = backupFile(topoPath);
    writeFileAtomic(topoPath, merged);
    const v = validate();
    if (v.status !== 0) return { exitCode: v.status || 1, json: { status: 'validate-failed', verdict, stderr: v.stderr, backup: bak }, lines: [`⚠ 合并结果未过 validate：`, v.stderr, bak ? `  原文件备份: ${bak}` : ''] };
    writeState(topoDir, { ...persistBase, repo_id: repoId ?? state.repo_id ?? null, repo_url: repoUrl ?? state.repo_url ?? null, base_hash: remoteHash, base_synced_at: now(), remote_updated_at: remote.updatedAt });
    writeBaseCache(topoDir, remote.content);
    return { exitCode: 0, json: { status: 'ok', action: 'merge', verdict, conflicts: 0, ...persistBase, backup: bak }, lines: [`已合并远端改动到本地${bak ? `（原文件备份 ${bak}）` : ''}`] };
  }
  // pull：备份 → 原子写 → validate
  const bak = backupFile(topoPath);
  writeFileAtomic(topoPath, remote.content);
  const v = validate();
  if (v.status !== 0) {
    return { exitCode: v.status || 1, json: { status: 'validate-failed', stderr: v.stderr, backup: bak }, lines: [`⚠ 拉下来的拓扑未通过 x-kb validate：`, v.stderr, bak ? `  原文件已备份: ${bak}` : ''] };
  }
  writeState(topoDir, {
    ...persistBase, repo_id: repoId ?? state.repo_id ?? null, repo_url: repoUrl ?? state.repo_url ?? null,
    base_hash: remoteHash, base_synced_at: now(), remote_updated_at: remote.updatedAt,
  });
  writeBaseCache(topoDir, remote.content);
  return { exitCode: 0, json: { status: 'ok', action: 'pull', verdict, ...persistBase, backup: bak }, lines: [`已从远端拉取覆盖本地${bak ? `（原文件备份 ${bak}）` : ''}`] };
}
