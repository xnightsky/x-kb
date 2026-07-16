/**
 * @file gist.mjs — 私有 gist provider。全部 gh 调用经注入 runGh 落地。
 *
 * push: 无 id → `gh gist create --filename <name> -`（secret 默认）；有 id → `gh gist edit <id> --filename <name> -`。
 * pull/describe: `gh api gists/<id>` 取 JSON（files[name].content / updated_at / html_url）。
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
    /** @param {{ content: string, filename: string, gistId: string|null }} a */
    push({ content, filename, gistId }) {
      if (!gistId) {
        const r = ensureOk(runGh(['gist', 'create', '--filename', filename, '-'], { input: content }));
        const url = r.stdout.trim().split(/\s+/).pop();
        const id = url.split('/').pop();
        return { id, url, filename, updatedAt: null };
      }
      ensureOk(runGh(['gist', 'edit', gistId, '--filename', filename, '-'], { input: content }));
      // 不追加 api() 二次往返取 updated_at：edit 无结构化回执，交调用方按 push 结果 ?? now() 兜底（同 create 分支）。
      return { id: gistId, url: gistUrl(gistId), filename, updatedAt: null };
    },
    /** @param {{ gistId: string, filename: string }} a @returns {{ content, filename, updatedAt }} */
    pull({ gistId, filename }) {
      const json = api(gistId);
      const f = pickFile(json, filename);
      return { content: f.content, filename: f.name, updatedAt: json.updated_at };
    },
    /** @param {{ gistId: string, filename: string }} a */
    describe({ gistId }) {
      const json = api(gistId);
      return { url: json.html_url, updatedAt: json.updated_at };
    },
    /** @param {string} gistId @returns {string} 网页 url（不调网络） */
    webUrl(gistId) { return gistUrl(gistId); },
  };
}
