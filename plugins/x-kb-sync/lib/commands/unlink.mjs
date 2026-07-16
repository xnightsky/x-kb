/**
 * @file unlink.mjs — 解除本地与 gist 的关联（删 sidecar），不删远端 gist。
 */
import { clearState, readState } from '../state.mjs';

/** @param {{ topoDir, json }} deps */
export function runUnlink({ topoDir, json }) {
  const state = readState(topoDir);
  clearState(topoDir);
  const gid = state?.gist_id ?? null;
  return { exitCode: 0, json: { status: 'ok', unlinked: gid }, lines: [gid ? `已解除关联 gist ${gid}（远端未删）` : '本无关联，已清理'] };
}
