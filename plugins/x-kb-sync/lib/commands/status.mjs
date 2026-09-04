/**
 * @file status.mjs — 只读同步态（provider 无关）：复用三方 analyze，输出 not-linked 或五态。
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { analyze } from '../conflict.mjs';
import { readState } from '../state.mjs';
import { sha256 } from '../util.mjs';

/**
 * @param {{ topoDir, topoPath, provider, json, defaultFilename?, repoId?, repoUrl? }} deps
 *   provider —— 泛化接口 { describe(ctx), fetch(ctx) }；ctx = { state, repoId, repoUrl, defaultFilename }。
 * @returns {{ exitCode, json, lines }}
 */
export function runStatus({ topoDir, topoPath, provider, json: _json, defaultFilename, repoId, repoUrl }) {
  const state = readState(topoDir) ?? {};
  const localExists = existsSync(topoPath);
  const localBytes = localExists ? readFileSync(topoPath) : null;
  const localHash = localExists ? sha256(localBytes) : null;
  const ctx = { state, repoId, repoUrl, defaultFilename };

  const d = provider.describe(ctx);
  if (!d.linked) {
    const out = { verdict: 'not-linked', local: topoPath, local_exists: localExists };
    return { exitCode: 0, json: out, lines: [`未关联（先 x-kb sync push）  本地=${topoPath}${localExists ? '' : ' [缺失]'}`] };
  }

  const remote = provider.fetch(ctx);
  const remoteHash = remote.missing ? null : sha256(remote.content);
  const verdict = analyze({ base: state.base_hash ?? null, local: localHash, remote: remoteHash });
  const mtime = localExists ? statSync(topoPath).mtime.toISOString() : null;
  const out = {
    verdict, url: d.url,
    local_hash: localHash, local_mtime: mtime,
    remote_hash: remoteHash, remote_updated_at: remote.missing ? null : remote.updatedAt,
  };
  return {
    exitCode: 0, json: out,
    lines: [`同步态: ${verdict}`, `  远端: ${d.url}`, `  本地: ${localHash?.slice(0, 12)} (${mtime ?? '缺失'})`, `  远端内容: ${remoteHash ? remoteHash.slice(0, 12) : '缺失'} (${remote.missing ? '缺失' : remote.updatedAt})`],
  };
}
