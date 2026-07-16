/**
 * @file repo.mjs — repo 文件后端 provider（可算稳定指针）。
 * 指针 /repos/{owner}/{store}/contents/{path}：owner=gh /user、store=env|default、path=kb-topology-<repoId>.yaml。
 * store 仓缺失自动建私有；create/update 靠 contents GET 的 404/200 判；无随机 id、无 LIST。全部经注入 runGh。
 */
import { Buffer } from 'node:buffer';
import { ensureOk, GhError } from '../gh.mjs';

const DEFAULT_STORE = 'x-kb-sync-store';
const is404 = (r) => r.status !== 0 && /404|not found/i.test(r.stderr || '');

export function makeRepoProvider({ runGh, env = process.env }) {
  const resolveOwner = (st) => st?.owner || env.X_KB_SYNC_OWNER || ensureOk(runGh(['api', '/user', '--jq', '.login'])).stdout.trim();
  const resolveStore = (st) => st?.store || env.X_KB_SYNC_STORE || DEFAULT_STORE;
  const resolvePath = (ctx) => ctx.state?.remote_path || `kb-topology-${ctx.repoId}.yaml`;
  const webUrlOf = (owner, store, path) => `https://github.com/${owner}/${store}/blob/HEAD/${path}`;

  // GET contents → {exists, content, sha}；404（文件或仓不存在）→ {exists:false}；其它错误抛。
  const getContents = (owner, store, path) => {
    const r = runGh(['api', `/repos/${owner}/${store}/contents/${path}`]);
    if (r.status === 0) {
      const j = JSON.parse(r.stdout);
      return { exists: true, content: Buffer.from(j.content ?? '', 'base64').toString('utf-8'), sha: j.sha };
    }
    if (is404(r)) return { exists: false };
    return ensureOk(r); // 抛 GhError
  };
  const ensureStoreRepo = (owner, store) => {
    const r = runGh(['api', `/repos/${owner}/${store}`]);
    if (r.status === 0) return;
    if (is404(r)) { ensureOk(runGh(['repo', 'create', `${owner}/${store}`, '--private', '-d', 'x-kb-sync topology store'])); return; }
    ensureOk(r);
  };

  return {
    describe(ctx) {
      const st = ctx.state ?? {};
      const store = resolveStore(st);
      const path = resolvePath(ctx);
      const linked = !!(st.provider === 'repo' && st.store);
      const url = linked && st.owner ? webUrlOf(st.owner, store, path) : null;
      return { linked, persistBase: { provider: 'repo', owner: st.owner ?? null, store, remote_path: path }, url };
    },
    fetch(ctx) {
      const owner = resolveOwner(ctx.state);
      const store = resolveStore(ctx.state);
      const path = resolvePath(ctx);
      const cur = getContents(owner, store, path); // 这一次 GET = O(1) 碰撞检测
      return cur.exists ? { content: cur.content, updatedAt: null } : { missing: true };
    },
    store(ctx, content) {
      const owner = resolveOwner(ctx.state);
      const store = resolveStore(ctx.state);
      const path = resolvePath(ctx);
      ensureStoreRepo(owner, store);
      const cur = getContents(owner, store, path);
      const body = JSON.stringify({ message: `x-kb-sync: ${path}`, content: Buffer.from(content).toString('base64'), ...(cur.exists ? { sha: cur.sha } : {}) });
      ensureOk(runGh(['api', '-X', 'PUT', `/repos/${owner}/${store}/contents/${path}`, '--input', '-'], { input: body }));
      return { persist: { provider: 'repo', owner, store, remote_path: path }, url: webUrlOf(owner, store, path), updatedAt: null };
    },
    webUrl(state) { return webUrlOf(state.owner ?? '<owner>', resolveStore(state), state.remote_path ?? ''); },
  };
}
