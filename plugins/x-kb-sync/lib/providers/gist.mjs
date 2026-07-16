/**
 * @file gist.mjs — 私有 gist provider（泛化接口 describe/fetch/store/webUrl）。全部 gh 调用经注入 runGh 落地。
 *
 * store: 无 gist_id → `gh gist create --filename <name> -`（secret 默认）；有 → `gh gist edit <id> --filename <name> -`。
 * fetch/describe: describe 纯本地（不调 gh，仅回读 ctx.state）；fetch 有 gist_id 才 `gh api gists/<id>` 取内容。
 */
import { ensureOk, GhError } from '../gh.mjs';

export function makeGistProvider({ runGh }) {
  const gistUrl = (gistId) => `https://gist.github.com/${gistId}`;
  const api = (gistId) => {
    const r = ensureOk(runGh(['api', `gists/${gistId}`]));
    return JSON.parse(r.stdout);
  };
  // 从 gist JSON 取目标文件；记录名缺失且恰一个文件时回退用之。
  const pickFile = (json, filename) => {
    const files = json.files ?? {};
    if (files[filename]) return { name: filename, content: files[filename].content };
    const names = Object.keys(files);
    if (names.length === 1) return { name: names[0], content: files[names[0]].content };
    throw new GhError(1, `gist 中找不到文件 ${filename}（现有: ${names.join(', ') || '无'}）`);
  };

  return {
    /** @param {{ state, defaultFilename }} ctx @returns {{ linked, persistBase, url }} */
    describe(ctx) {
      const st = ctx.state ?? {};
      const linked = !!st.gist_id;
      return {
        linked,
        persistBase: { provider: 'gist', gist_id: st.gist_id ?? null, remote_filename: st.remote_filename ?? ctx.defaultFilename },
        url: st.gist_id ? gistUrl(st.gist_id) : null,
      };
    },
    /** @param {{ state, defaultFilename }} ctx @returns {{ content, updatedAt }|{ missing:true }} */
    fetch(ctx) {
      const st = ctx.state ?? {};
      if (!st.gist_id) return { missing: true };
      const json = api(st.gist_id);
      const f = pickFile(json, st.remote_filename ?? ctx.defaultFilename);
      return { content: f.content, updatedAt: json.updated_at };
    },
    /** create-or-update（无 id→create / 有 id→edit）。@param {{ state, defaultFilename }} ctx @param {string} content @returns {{ persist, url, updatedAt }} */
    store(ctx, content) {
      const st = ctx.state ?? {};
      const filename = st.remote_filename ?? ctx.defaultFilename;
      if (!st.gist_id) {
        const r = ensureOk(runGh(['gist', 'create', '--filename', filename, '-'], { input: content }));
        const url = r.stdout.trim().split(/\s+/).pop();
        return { persist: { provider: 'gist', gist_id: url.split('/').pop(), remote_filename: filename }, url, updatedAt: null };
      }
      ensureOk(runGh(['gist', 'edit', st.gist_id, '--filename', filename, '-'], { input: content }));
      return { persist: { provider: 'gist', gist_id: st.gist_id, remote_filename: filename }, url: gistUrl(st.gist_id), updatedAt: null };
    },
    /** @param {object} state @returns {string} 网页 url（不调网络） */
    webUrl(state) { return gistUrl(state.gist_id); },
  };
}
