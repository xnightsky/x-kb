/**
 * @file open.mjs — 浏览器打开已关联 gist（gh gist view <id> --web）。
 */
import { readState } from '../state.mjs';
import { ensureOk } from '../gh.mjs';

/** @param {{ topoDir, provider, runGh, json }} deps */
export function runOpen({ topoDir, provider, runGh, json }) {
  const state = readState(topoDir);
  if (!state || !state.gist_id) {
    return { exitCode: 1, json: { error: 'not-linked' }, lines: ['未关联 gist（先 x-kb sync push）'] };
  }
  const url = provider.webUrl(state.gist_id);
  if (json) return { exitCode: 0, json: { url }, lines: [url] };
  ensureOk(runGh(['gist', 'view', state.gist_id, '--web']));
  return { exitCode: 0, json: { url }, lines: [`已打开 ${url}`] };
}
