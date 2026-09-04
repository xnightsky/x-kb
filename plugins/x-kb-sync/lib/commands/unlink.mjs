/**
 * @file unlink.mjs — 解除本地与远端的关联（删 sidecar），不删远端数据。
 */
import { clearState, readState } from '../state.mjs';

/** @param {{ topoDir, json }} deps */
export function runUnlink({ topoDir, json: _json }) {
  const state = readState(topoDir);
  clearState(topoDir);
  const prov = state?.provider ?? null;
  const id = state?.gist_id ?? state?.remote_path ?? null;
  return { exitCode: 0, json: { status: 'ok', unlinked: prov }, lines: [prov ? `已解除关联（${prov}${id ? ': ' + id : ''}），远端未删` : '本无关联，已清理'] };
}
