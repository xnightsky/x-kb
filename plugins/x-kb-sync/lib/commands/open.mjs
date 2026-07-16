/**
 * @file open.mjs — 浏览器打开已关联远端（gist：gh gist view --web 直开；repo：打印文件 URL）。
 */
import { readState } from '../state.mjs';
import { ensureOk } from '../gh.mjs';

/** @param {{ topoDir, provider, runGh, json }} deps */
export function runOpen({ topoDir, provider, runGh, json }) {
  const state = readState(topoDir);
  if (!state || !state.provider) {
    return { exitCode: 1, json: { error: 'not-linked' }, lines: ['未关联（先 x-kb sync push）'] };
  }
  const url = provider.webUrl(state);
  if (json) return { exitCode: 0, json: { url }, lines: [url] };
  if (state.provider === 'gist') {
    ensureOk(runGh(['gist', 'view', state.gist_id, '--web']));
    return { exitCode: 0, json: { url }, lines: [`已打开 ${url}`] };
  }
  // repo 后端无「一键在浏览器打开某文件」的 gh 子命令，打印 URL 供点击。
  return { exitCode: 0, json: { url }, lines: [`在浏览器打开: ${url}`] };
}
