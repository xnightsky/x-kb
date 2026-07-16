/**
 * @file status.mjs — 只读同步态：复用三方 analyze，输出 not-linked 或五态。
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { analyze } from '../conflict.mjs';
import { readState } from '../state.mjs';
import { sha256 } from '../util.mjs';

/**
 * @param {{ topoDir, topoPath, provider, json }} deps
 * @returns {{ exitCode, json, lines }}
 */
export function runStatus({ topoDir, topoPath, provider, json }) {
  const state = readState(topoDir);
  const localExists = existsSync(topoPath);
  const localBytes = localExists ? readFileSync(topoPath) : null;
  const localHash = localExists ? sha256(localBytes) : null;

  if (!state || !state.gist_id) {
    const out = { verdict: 'not-linked', local: topoPath, local_exists: localExists };
    return { exitCode: 0, json: out, lines: [`未关联 gist（先 x-kb sync push）  本地=${topoPath}${localExists ? '' : ' [缺失]'}`] };
  }

  const remote = provider.pull({ gistId: state.gist_id, filename: state.remote_filename });
  const remoteHash = sha256(remote.content);
  const verdict = analyze({ base: state.base_hash ?? null, local: localHash, remote: remoteHash });
  const url = provider.webUrl(state.gist_id);
  const mtime = localExists ? statSync(topoPath).mtime.toISOString() : null;
  const out = {
    verdict, gist_id: state.gist_id, url,
    local_hash: localHash, local_mtime: mtime,
    remote_hash: remoteHash, remote_updated_at: remote.updatedAt,
  };
  return {
    exitCode: 0, json: out,
    lines: [`同步态: ${verdict}`, `  gist: ${url}`, `  本地: ${localHash?.slice(0, 12)} (${mtime ?? '缺失'})`, `  远端: ${remoteHash.slice(0, 12)} (${remote.updatedAt})`],
  };
}
