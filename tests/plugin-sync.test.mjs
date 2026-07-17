#!/usr/bin/env node
/**
 * @file plugin-sync.test.mjs — x-kb-sync 插件：骨架 / 定位 / 冲突判定 / 状态 /
 *   provider / 物化 / push·pull·status·open·unlink / 经宿主分发。
 * 用法: node tests/plugin-sync.test.mjs （或 pnpm run test:plugin-sync）
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256, writeFileAtomic, backupFile } from '../plugins/x-kb-sync/lib/util.mjs';
import { mkdtempSync, rmSync, writeFileSync, readFileSync as rf, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { locateTopology } from '../plugins/x-kb-sync/lib/locate.mjs';
import { mkdirSync } from 'node:fs';
import { analyze, decidePush, decidePull } from '../plugins/x-kb-sync/lib/conflict.mjs';
import { readState, writeState, clearState, readBaseCache, writeBaseCache, sidecarDir } from '../plugins/x-kb-sync/lib/state.mjs';
import { GhError } from '../plugins/x-kb-sync/lib/gh.mjs';
import { makeGistProvider } from '../plugins/x-kb-sync/lib/providers/gist.mjs';
import { makeRepoProvider } from '../plugins/x-kb-sync/lib/providers/repo.mjs';
import { getProvider } from '../plugins/x-kb-sync/lib/providers/index.mjs';
import { normalizeRepoUrl, deriveRepoId, topologyFilename } from '../plugins/x-kb-sync/lib/repo-id.mjs';
import { materializeConflict, runAnalyzeCmd } from '../plugins/x-kb-sync/lib/materialize.mjs';
import { threeWayMerge } from '../plugins/x-kb-sync/lib/merge.mjs';
import { formatConflictDetails, parseConflictDetails } from '../plugins/x-kb-sync/lib/conflict-details.mjs';
import { buildConflictResult, existingConflictResult } from '../plugins/x-kb-sync/lib/conflict-report.mjs';
import { runStatus } from '../plugins/x-kb-sync/lib/commands/status.mjs';
import { runPush } from '../plugins/x-kb-sync/lib/commands/push.mjs';
import { runPull } from '../plugins/x-kb-sync/lib/commands/pull.mjs';
import { runOpen } from '../plugins/x-kb-sync/lib/commands/open.mjs';
import { runUnlink } from '../plugins/x-kb-sync/lib/commands/unlink.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const kbRoot = resolve(__dirname, '..');
const pluginDir = join(kbRoot, 'plugins', 'x-kb-sync');
const pluginBin = join(pluginDir, 'bin', 'x-kb-sync.mjs');
const pkgVersion = JSON.parse(readFileSync(join(pluginDir, 'package.json'), 'utf-8')).version;

let pass = 0;
let fail = 0;
const test = (n, fn) => {
  try { fn(); pass++; console.log(`OK   ${n}`); }
  catch (e) { fail++; console.log(`FAIL ${n}: ${e.message}`); }
};
const runNode = (args, opts = {}) => spawnSync(process.execPath, [pluginBin, ...args], { encoding: 'utf-8', ...opts });

test('骨架：--x-kb-plugin-manifest → JSON（name=sync, apiVersion=1, 版本同包）', () => {
  const r = runNode(['--x-kb-plugin-manifest']);
  assert.equal(r.status, 0);
  const m = JSON.parse(r.stdout);
  assert.equal(m.name, 'sync');
  assert.equal(m.apiVersion, 1);
  assert.equal(m.version, pkgVersion);
  assert.ok(Array.isArray(m.capabilities));
});

test('骨架：--help → exit 0，含子命令与隐私告示', () => {
  const r = runNode(['--help']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /push/);
  assert.match(r.stdout, /pull/);
  assert.match(r.stdout, /--write-conflict/);
  assert.match(r.stdout, /不加密|private/);
});

test('骨架：裸调 → 打印用法，exit 2', () => {
  const r = runNode([]);
  assert.equal(r.status, 2);
  assert.match(r.stdout + r.stderr, /用法|usage/i);
});

test('CLI：--force 与冲突落盘参数互斥，且冲突参数仅限 push/pull', () => {
  const a = runNode(['pull', '--force', '--write-conflict', '--json']);
  assert.equal(a.status, 2);
  assert.equal(JSON.parse(a.stdout).error, 'option-conflict');

  const b = runNode(['status', '--analyze', 'tool', '--json']);
  assert.equal(b.status, 2);
  assert.equal(JSON.parse(b.stdout).error, 'option-not-allowed');

  const c = runNode(['push', '--analyze', '--json']);
  assert.equal(c.status, 2);
  assert.equal(JSON.parse(c.stdout).error, 'option-missing-value');
});

test('util：sha256 稳定且对 string/Buffer 一致', () => {
  const a = sha256('hello');
  assert.equal(a, sha256(Buffer.from('hello')));
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.notEqual(a, sha256('world'));
});

test('util：writeFileAtomic 写入内容且不留 .tmp', () => {
  const d = mkdtempSync(join(tmpdir(), 'kbsync-util-'));
  try {
    const p = join(d, 'f.txt');
    writeFileAtomic(p, 'DATA');
    assert.equal(rf(p, 'utf-8'), 'DATA');
    assert.equal(existsSync(p + '.tmp'), false);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('util：backupFile 存在则复制到 .bak 返回路径；不存在返回 null', () => {
  const d = mkdtempSync(join(tmpdir(), 'kbsync-bak-'));
  try {
    const p = join(d, 'f.txt');
    assert.equal(backupFile(p), null);
    writeFileSync(p, 'X');
    const bak = backupFile(p);
    assert.equal(bak, p + '.bak');
    assert.equal(rf(bak, 'utf-8'), 'X');
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('locate：X_KB_DIR 绝对 → <X_KB_DIR>/.kb-topology.yaml', () => {
  const r = locateTopology({ env: { X_KB_DIR: '/abs/kbdir' }, cwd: '/somewhere' });
  assert.equal(r.dir, '/abs/kbdir');
  assert.equal(r.path, join('/abs/kbdir', '.kb-topology.yaml'));
});

test('locate：X_KB_DIR 相对 → 按 cwd 起的仓根解析', () => {
  const d = mkdtempSync(join(tmpdir(), 'kbsync-loc-'));
  try {
    mkdirSync(join(d, '.git'));
    const r = locateTopology({ env: { X_KB_DIR: '.tmp/.x-kb' }, cwd: d });
    assert.equal(r.dir, join(d, '.tmp/.x-kb'));
    assert.equal(r.path, join(d, '.tmp/.x-kb', '.kb-topology.yaml'));
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('locate：无 X_KB_DIR → 向上找 .git 作仓根', () => {
  const d = mkdtempSync(join(tmpdir(), 'kbsync-loc2-'));
  try {
    mkdirSync(join(d, '.git'));
    const nested = join(d, 'a', 'b');
    mkdirSync(nested, { recursive: true });
    const r = locateTopology({ env: {}, cwd: nested });
    assert.equal(r.dir, d);
    assert.equal(r.path, join(d, '.kb-topology.yaml'));
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('analyze：五态 + 边界', () => {
  assert.equal(analyze({ base: 'b', local: 'x', remote: 'x' }), 'in-sync');
  assert.equal(analyze({ base: 'b', local: 'L', remote: 'b' }), 'local-ahead');
  assert.equal(analyze({ base: 'b', local: 'b', remote: 'R' }), 'remote-ahead');
  assert.equal(analyze({ base: 'b', local: 'L', remote: 'R' }), 'diverged');
  assert.equal(analyze({ base: null, local: 'L', remote: 'R' }), 'first-contact');
  assert.equal(analyze({ base: null, local: 'L', remote: null }), 'first-push');
  assert.equal(analyze({ base: 'b', local: 'L', remote: null }), 'remote-missing');
  assert.equal(analyze({ base: null, local: null, remote: 'R' }), 'remote-only');
  assert.equal(analyze({ base: null, local: null, remote: null }), 'empty');
});

test('decidePush：可快进 vs 三方合并 vs force', () => {
  assert.equal(decidePush('in-sync', false), 'noop');
  assert.equal(decidePush('first-push', false), 'create');
  assert.equal(decidePush('local-ahead', false), 'push');
  assert.equal(decidePush('remote-ahead', false), 'merge');
  assert.equal(decidePush('remote-ahead', true), 'push');
  assert.equal(decidePush('diverged', false), 'merge');
  assert.equal(decidePush('diverged', true), 'push');
  assert.equal(decidePush('first-contact', false), 'merge');
  assert.equal(decidePush('first-contact', true), 'push');
  assert.equal(decidePush('remote-missing', false), 'merge');
  assert.equal(decidePush('remote-missing', true), 'create');
  assert.equal(decidePush('remote-only', false), 'merge');
  assert.equal(decidePush('remote-only', true), 'merge');
  assert.equal(decidePush('empty', false), 'merge');
  assert.equal(decidePush('empty', true), 'merge');
});

test('decidePull：可快进 vs 三方合并 vs error', () => {
  assert.equal(decidePull('in-sync', false), 'noop');
  assert.equal(decidePull('remote-ahead', false), 'pull');
  assert.equal(decidePull('remote-only', false), 'pull');
  assert.equal(decidePull('local-ahead', false), 'merge');
  assert.equal(decidePull('local-ahead', true), 'pull');
  assert.equal(decidePull('diverged', false), 'merge');
  assert.equal(decidePull('diverged', true), 'pull');
  assert.equal(decidePull('first-contact', false), 'merge');
  assert.equal(decidePull('first-contact', true), 'pull');
  assert.equal(decidePull('first-push', false), 'error');
  assert.equal(decidePull('first-push', true), 'error');
  assert.equal(decidePull('remote-missing', false), 'error');
  assert.equal(decidePull('remote-missing', true), 'error');
  assert.equal(decidePull('empty', false), 'error');
  assert.equal(decidePull('empty', true), 'error');
});

test('state：无 sidecar → readState null / readBaseCache null', () => {
  const d = mkdtempSync(join(tmpdir(), 'kbsync-st-'));
  try {
    assert.equal(readState(d), null);
    assert.equal(readBaseCache(d), null);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('state：write→read round-trip；base 缓存字节一致；clear 后归零', () => {
  const d = mkdtempSync(join(tmpdir(), 'kbsync-st2-'));
  try {
    writeState(d, { provider: 'gist', gist_id: 'g1', remote_filename: 'kb-topology.yaml', base_hash: 'h' });
    assert.deepEqual(readState(d).gist_id, 'g1');
    writeBaseCache(d, Buffer.from('BASE'));
    assert.equal(readBaseCache(d).toString(), 'BASE');
    assert.ok(existsSync(sidecarDir(d)));
    clearState(d);
    assert.equal(readState(d), null);
    assert.equal(existsSync(sidecarDir(d)), false);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

const okGh = (stdout) => () => ({ status: 0, stdout, stderr: '', error: null });

test('gist.store：无 gist_id → gist create（secret，含 --filename），返回 persist.gist_id/url', () => {
  let seen = null;
  const runGh = (args, opts) => { seen = { args, opts }; return { status: 0, stdout: 'https://gist.github.com/u/abc123\n', stderr: '', error: null }; };
  const p = makeGistProvider({ runGh });
  const r = p.store({ state: {}, defaultFilename: 'kb-topology.yaml' }, 'DATA');
  assert.equal(r.persist.provider, 'gist');
  assert.equal(r.persist.gist_id, 'abc123');
  assert.equal(r.persist.remote_filename, 'kb-topology.yaml');
  assert.match(r.url, /abc123/);
  assert.match(seen.args.join(' '), /gist create/);
  assert.match(seen.args.join(' '), /--filename kb-topology\.yaml/);
  assert.ok(!seen.args.includes('--public'), 'private=secret 默认，不得 --public');
  assert.equal(seen.opts.input, 'DATA', '内容走 stdin');
});

test('gist.store：有 gist_id → gist edit <id>，沿用记录文件名', () => {
  let seen = null;
  const runGh = (args) => { seen = args; return { status: 0, stdout: '', stderr: '', error: null }; };
  const p = makeGistProvider({ runGh });
  const r = p.store({ state: { gist_id: 'g9', remote_filename: 'kb-topology.yaml' } }, 'D');
  assert.match(seen.join(' '), /gist edit g9/);
  assert.equal(r.persist.gist_id, 'g9');
  assert.equal(r.persist.remote_filename, 'kb-topology.yaml');
});

test('gist.fetch：有 gist_id → gh api → 取 files[name].content + updated_at', () => {
  const api = JSON.stringify({ updated_at: '2026-07-16T00:00:00Z', html_url: 'https://gist.github.com/u/g1', files: { 'kb-topology.yaml': { content: 'REMOTE' } } });
  const p = makeGistProvider({ runGh: okGh(api) });
  const r = p.fetch({ state: { gist_id: 'g1', remote_filename: 'kb-topology.yaml' } });
  assert.equal(r.content, 'REMOTE');
  assert.equal(r.updatedAt, '2026-07-16T00:00:00Z');
});

test('gist.fetch：无 gist_id → missing（不调 gh）', () => {
  const p = makeGistProvider({ runGh: () => { throw new Error('should not call gh'); } });
  const r = p.fetch({ state: {}, defaultFilename: 'kb-topology.yaml' });
  assert.deepEqual(r, { missing: true });
});

test('gist.fetch：记录文件名缺但仅一个文件 → 回退用之', () => {
  const api = JSON.stringify({ updated_at: 't', html_url: 'u', files: { 'kb-topology.yaml': { content: 'R' } } });
  const p = makeGistProvider({ runGh: okGh(api) });
  const r = p.fetch({ state: { gist_id: 'g1', remote_filename: 'no-such.yaml' } });
  assert.equal(r.content, 'R');
});

test('gist.describe：无 gist_id → linked=false，url=null，persistBase 带默认文件名（不调 gh）', () => {
  const p = makeGistProvider({ runGh: () => { throw new Error('should not call gh'); } });
  const d = p.describe({ state: {}, defaultFilename: 'kb-topology.yaml' });
  assert.equal(d.linked, false);
  assert.equal(d.url, null);
  assert.equal(d.persistBase.provider, 'gist');
  assert.equal(d.persistBase.remote_filename, 'kb-topology.yaml');
});

test('gist.describe：有 gist_id → linked=true，url 含 id（不调 gh）', () => {
  const p = makeGistProvider({ runGh: () => { throw new Error('should not call gh'); } });
  const d = p.describe({ state: { gist_id: 'g1', remote_filename: 'x.yaml' } });
  assert.equal(d.linked, true);
  assert.match(d.url, /g1/);
  assert.equal(d.persistBase.gist_id, 'g1');
});

test('gh 失败 → fetch 抛 GhError（带 status + stderr）', () => {
  const runGh = () => ({ status: 4, stdout: '', stderr: 'gh: not logged in', error: null });
  const p = makeGistProvider({ runGh });
  assert.throws(() => p.fetch({ state: { gist_id: 'g1', remote_filename: 'x' } }), (e) => e instanceof GhError && e.status === 4 && /not logged in/.test(e.stderr));
});

test('gh 缺失（error ENOENT）→ fetch 抛 GhError status 127', () => {
  const runGh = () => ({ status: null, stdout: '', stderr: '', error: Object.assign(new Error('spawn gh ENOENT'), { code: 'ENOENT' }) });
  const p = makeGistProvider({ runGh });
  assert.throws(() => p.fetch({ state: { gist_id: 'g1', remote_filename: 'x' } }), (e) => e instanceof GhError && e.status === 127);
});

test('getProvider：默认 gist；未知名抛错', () => {
  assert.ok(getProvider('gist', { runGh: okGh('{}') }));
  assert.ok(getProvider(undefined, { runGh: okGh('{}') }));
  assert.throws(() => getProvider('dropbox', { runGh: okGh('{}') }), /provider/i);
});

const REPO_OWNER = 'octocat', REPO_STORE = 'x-kb-sync-store';
const notFoundGh = { status: 1, stdout: '', stderr: 'gh: Not Found (HTTP 404)', error: null };

test('repo.describe：未关联(无 provider/store) → linked=false，url=null，persistBase 带算出 path', () => {
  const p = makeRepoProvider({ runGh: () => { throw new Error('should not call gh'); }, env: {} });
  const d = p.describe({ state: {}, repoId: 'repo-aaaa1111', defaultFilename: 'x' });
  assert.equal(d.linked, false);
  assert.equal(d.url, null);
  assert.equal(d.persistBase.provider, 'repo');
  assert.equal(d.persistBase.remote_path, 'kb-topology-repo-aaaa1111.yaml');
});

test('repo.describe：已关联(provider=repo+store+owner) → linked=true，url 含 owner/store/path（不调 gh）', () => {
  const p = makeRepoProvider({ runGh: () => { throw new Error('should not call gh'); }, env: {} });
  const d = p.describe({ state: { provider: 'repo', owner: REPO_OWNER, store: REPO_STORE, remote_path: 'kb-topology-repo-aaaa1111.yaml' }, repoId: 'repo-aaaa1111' });
  assert.equal(d.linked, true);
  assert.match(d.url, /octocat\/x-kb-sync-store\/blob\/HEAD\/kb-topology-repo-aaaa1111\.yaml/);
});

test('repo.fetch：contents 命中 → { content, updatedAt:null }', () => {
  const repoId = 'repo-bbbb2222';
  const path = `kb-topology-${repoId}.yaml`;
  const runGh = (args) => {
    if (args[0] === 'api' && args[1] === '/user') return { status: 0, stdout: `${REPO_OWNER}\n`, stderr: '', error: null };
    if (args[0] === 'api' && args[1] === `/repos/${REPO_OWNER}/${REPO_STORE}/contents/${path}` && args.length === 2) {
      return { status: 0, stdout: JSON.stringify({ content: Buffer.from('REMOTE').toString('base64'), sha: 'sha1' }), stderr: '', error: null };
    }
    throw new Error('unexpected gh call: ' + args.join(' '));
  };
  const p = makeRepoProvider({ runGh, env: {} });
  const r = p.fetch({ state: {}, repoId, defaultFilename: 'x' });
  assert.equal(r.content, 'REMOTE');
  assert.equal(r.updatedAt, null);
});

test('repo.fetch：contents 404 → missing:true', () => {
  const repoId = 'repo-cccc3333';
  const path = `kb-topology-${repoId}.yaml`;
  const runGh = (args) => {
    if (args[0] === 'api' && args[1] === '/user') return { status: 0, stdout: `${REPO_OWNER}\n`, stderr: '', error: null };
    if (args[0] === 'api' && args[1] === `/repos/${REPO_OWNER}/${REPO_STORE}/contents/${path}` && args.length === 2) return notFoundGh;
    throw new Error('unexpected gh call: ' + args.join(' '));
  };
  const p = makeRepoProvider({ runGh, env: {} });
  const r = p.fetch({ state: {}, repoId, defaultFilename: 'x' });
  assert.deepEqual(r, { missing: true });
});

test('repo.store：首推 → store 仓 404 自动建仓 + contents 404 → PUT 无 sha', () => {
  const repoId = 'repo-dddd4444';
  const path = `kb-topology-${repoId}.yaml`;
  const calls = [];
  let putBody = null;
  const runGh = (args, opts) => {
    calls.push(args);
    if (args[0] === 'api' && args[1] === '/user') return { status: 0, stdout: `${REPO_OWNER}\n`, stderr: '', error: null };
    if (args[0] === 'api' && args[1] === `/repos/${REPO_OWNER}/${REPO_STORE}` && args.length === 2) return notFoundGh;
    if (args[0] === 'repo' && args[1] === 'create') return { status: 0, stdout: '', stderr: '', error: null };
    if (args[0] === 'api' && args[1] === `/repos/${REPO_OWNER}/${REPO_STORE}/contents/${path}` && args.length === 2) return notFoundGh;
    if (args[0] === 'api' && args[1] === '-X' && args[2] === 'PUT') { putBody = opts.input; return { status: 0, stdout: '{}', stderr: '', error: null }; }
    throw new Error('unexpected gh call: ' + args.join(' '));
  };
  const p = makeRepoProvider({ runGh, env: {} });
  const r = p.store({ state: {}, repoId, defaultFilename: 'x' }, 'CONTENT');
  assert.ok(calls.some((a) => a[0] === 'repo' && a[1] === 'create'), '仓不存在应自动建私有 store 仓');
  const body = JSON.parse(putBody);
  assert.equal(body.content, Buffer.from('CONTENT').toString('base64'));
  assert.ok(!('sha' in body), '首推（contents 404）不带 sha');
  assert.ok(body.message);
  assert.equal(r.persist.provider, 'repo');
  assert.equal(r.persist.owner, REPO_OWNER);
  assert.equal(r.persist.store, REPO_STORE);
  assert.equal(r.persist.remote_path, path);
});

test('repo.store：更新 → store 仓已存在(不重建) + contents 200 → PUT 带 sha', () => {
  const repoId = 'repo-eeee5555';
  const path = `kb-topology-${repoId}.yaml`;
  let repoCreateCalled = false;
  let putBody = null;
  const runGh = (args, opts) => {
    if (args[0] === 'api' && args[1] === '/user') return { status: 0, stdout: `${REPO_OWNER}\n`, stderr: '', error: null };
    if (args[0] === 'api' && args[1] === `/repos/${REPO_OWNER}/${REPO_STORE}` && args.length === 2) return { status: 0, stdout: '{}', stderr: '', error: null };
    if (args[0] === 'repo' && args[1] === 'create') { repoCreateCalled = true; return { status: 0, stdout: '', stderr: '', error: null }; }
    if (args[0] === 'api' && args[1] === `/repos/${REPO_OWNER}/${REPO_STORE}/contents/${path}` && args.length === 2) {
      return { status: 0, stdout: JSON.stringify({ content: Buffer.from('OLD').toString('base64'), sha: 'shaXYZ' }), stderr: '', error: null };
    }
    if (args[0] === 'api' && args[1] === '-X' && args[2] === 'PUT') { putBody = opts.input; return { status: 0, stdout: '{}', stderr: '', error: null }; }
    throw new Error('unexpected gh call: ' + args.join(' '));
  };
  const p = makeRepoProvider({ runGh, env: {} });
  p.store({ state: {}, repoId, defaultFilename: 'x' }, 'NEWCONTENT');
  assert.equal(repoCreateCalled, false, '仓已存在不应再建');
  const body = JSON.parse(putBody);
  assert.equal(body.sha, 'shaXYZ');
  assert.equal(body.content, Buffer.from('NEWCONTENT').toString('base64'));
});

test('repo：gh 非 404 失败 → GhError 透传', () => {
  const runGh = (args) => {
    if (args[0] === 'api' && args[1] === '/user') return { status: 1, stdout: '', stderr: 'gh: not logged in', error: null };
    throw new Error('unexpected gh call: ' + args.join(' '));
  };
  const p = makeRepoProvider({ runGh, env: {} });
  assert.throws(() => p.fetch({ state: {}, repoId: 'repo-ffff6666', defaultFilename: 'x' }), (e) => e instanceof GhError && /not logged in/.test(e.stderr));
});

test('getProvider：注册 repo', () => {
  const p = getProvider('repo', { runGh: okGh('{}'), env: {} });
  assert.ok(p);
  assert.equal(typeof p.store, 'function');
  assert.equal(typeof p.describe, 'function');
});

test('repo-id：normalizeRepoUrl 归一 ssh/https 到同一 host/path', () => {
  const want = 'github.com/user/repo';
  assert.equal(normalizeRepoUrl('git@github.com:user/repo.git'), want);
  assert.equal(normalizeRepoUrl('https://github.com/user/repo.git'), want);
  assert.equal(normalizeRepoUrl('https://github.com/User/Repo/'), want);
  assert.equal(normalizeRepoUrl('ssh://git@github.com/user/repo.git'), want);
});

test('repo-id：deriveRepoId 有 remote → slug-hash8，https/ssh 同 id，source=remote', () => {
  const runGitHttps = () => ({ status: 0, stdout: 'https://github.com/user/repo.git\n' });
  const runGitSsh = () => ({ status: 0, stdout: 'git@github.com:user/repo.git\n' });
  const a = deriveRepoId({ cwd: '/x', runGit: runGitHttps });
  const b = deriveRepoId({ cwd: '/x', runGit: runGitSsh });
  assert.equal(a.id, b.id, 'https 与 ssh 同一仓派生同 id');
  assert.match(a.id, /^repo-[0-9a-f]{8}$/);
  assert.equal(a.slug, 'repo');
  assert.equal(a.source, 'remote');
  assert.equal(a.url, 'github.com/user/repo');
});

test('repo-id：无 remote → 回退仓根 basename + path hash，source=path，url=null', () => {
  const runGitNone = () => ({ status: 1, stdout: '', stderr: 'fatal: no such remote' });
  const r = deriveRepoId({ cwd: '/home/me/myproj', runGit: runGitNone });
  assert.equal(r.source, 'path');
  assert.equal(r.url, null);
  assert.match(r.id, /^myproj-[0-9a-f]{8}$/);
});

test('repo-id：topologyFilename → kb-topology.<id>.yaml（非点开头）', () => {
  assert.equal(topologyFilename('repo-3f9a1c2d'), 'kb-topology.gh-repo-3f9a1c2d.yaml');
});

test('materialize：独立保存合并前 .local / .remote / .base 三方原文', () => {
  const d = mkdtempSync(join(tmpdir(), 'kbsync-mat-'));
  try {
    const topoPath = join(d, '.kb-topology.yaml');
    writeFileSync(topoPath, 'LOCAL');
    const f = materializeConflict({ topoPath, localBytes: 'LOCAL', remoteBytes: 'REMOTE', baseBytes: Buffer.from('BASE') });
    assert.equal(f.local, topoPath + '.local');
    assert.equal(rf(f.local, 'utf-8'), 'LOCAL');
    assert.equal(rf(f.remote, 'utf-8'), 'REMOTE');
    assert.equal(rf(f.base, 'utf-8'), 'BASE');
    assert.equal(f.remote, topoPath + '.remote');
    assert.equal(f.base, topoPath + '.base');
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('conflict report：共享入口从干净三方源输出 YAML 键路径', () => {
  const d = mkdtempSync(join(tmpdir(), 'kbsync-report-'));
  try {
    const topoPath = join(d, '.kb-topology.yaml');
    const localBytes = 'cli:\n  enable: false\n';
    const baseBytes = 'cli:\n  enable: true\n';
    const remoteBytes = 'cli:\n  enable: remote\n';
    const files = materializeConflict({ topoPath, localBytes, baseBytes, remoteBytes });
    const merged = 'cli:\n<<<<<<< LOCAL\n  enable: false\n||||||| BASE\n  enable: true\n=======\n  enable: remote\n>>>>>>> REMOTE\n';
    const r = buildConflictResult({ topoPath, merged, conflicts: 1, verdict: 'diverged', files, command: 'pull' });
    assert.equal(r.exitCode, 3);
    assert.equal(r.json.diagnostics.status, 'ok');
    assert.equal(r.json.conflictDetails[0].path, 'cli.enable');
    assert.ok(r.lines.some((line) => line.includes('CONFLICT cli.enable')));
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('conflict report：三方源污染或缺 BASE 时明确降级，不伪造详情', () => {
  const d = mkdtempSync(join(tmpdir(), 'kbsync-report-bad-source-'));
  try {
    const topoPath = join(d, '.kb-topology.yaml');
    const polluted = materializeConflict({ topoPath, localBytes: '<<<<<<< LOCAL\nx\n=======\ny\n>>>>>>> REMOTE\n', baseBytes: 'base', remoteBytes: 'remote' });
    const a = buildConflictResult({ topoPath, merged: 'ignored', conflicts: 1, verdict: 'diverged', files: polluted, command: 'pull' });
    assert.equal(a.json.diagnostics.status, 'source-contaminated');
    assert.deepEqual(a.json.conflictDetails, []);
    assert.ok(a.lines.some((line) => line.includes('无法可靠识别冲突')));

    const incomplete = materializeConflict({ topoPath, localBytes: 'local', baseBytes: null, remoteBytes: 'remote' });
    const twoWayMerged = '<<<<<<< LOCAL\nlocal\n=======\nremote\n>>>>>>> REMOTE\n';
    const b = buildConflictResult({ topoPath, merged: twoWayMerged, conflicts: 1, verdict: 'diverged', files: incomplete, command: 'push' });
    assert.equal(b.json.diagnostics.status, 'source-incomplete');
    assert.equal(b.json.conflictDetails.length, 1);
    assert.equal(b.json.conflictDetails[0].base, null);
    assert.ok(b.lines.some((line) => line.includes('BASE 不可用')));
    assert.ok(b.lines.includes('<<<<<<< LOCAL'));
    assert.ok(b.lines.includes('>>>>>>> REMOTE'));
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('materialize：无 base 缓存 → base=null，不产 .base', () => {
  const d = mkdtempSync(join(tmpdir(), 'kbsync-mat2-'));
  try {
    const topoPath = join(d, '.kb-topology.yaml');
    writeFileSync(topoPath, 'LOCAL');
    writeFileSync(topoPath + '.base', 'STALE BASE');
    const f = materializeConflict({ topoPath, localBytes: 'LOCAL', remoteBytes: 'REMOTE', baseBytes: null });
    assert.equal(f.base, null);
    assert.equal(existsSync(topoPath + '.base'), false);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('existing conflict：以当前工作文件的 marker 与行号为真相，不用 sidecar 重算覆盖', () => {
  const d = mkdtempSync(join(tmpdir(), 'kbsync-existing-current-'));
  try {
    const topoPath = join(d, '.kb-topology.yaml');
    const current = 'prefix\n<<<<<<< LOCAL\nEDITED-LOCAL\n=======\nEDITED-REMOTE\n>>>>>>> REMOTE\n';
    writeFileSync(topoPath, current);
    materializeConflict({ topoPath, localBytes: 'ORIGINAL-LOCAL', baseBytes: 'ORIGINAL-BASE', remoteBytes: 'ORIGINAL-REMOTE' });
    const runGit = () => ({ status: 1, stdout: '<<<<<<< LOCAL\nORIGINAL-LOCAL\n||||||| BASE\nORIGINAL-BASE\n=======\nORIGINAL-REMOTE\n>>>>>>> REMOTE\n', stderr: '', error: null });
    const r = existingConflictResult({ content: current, topoPath, command: 'pull', runGit });
    assert.equal(r.json.conflictDetails[0].startLine, 2);
    assert.equal(r.json.conflictDetails[0].local, 'EDITED-LOCAL');
    assert.ok(r.lines.some((line) => line.includes('EDITED-REMOTE')));
    assert.equal(r.lines.some((line) => line.includes('已按 --write-conflict 写入本地')), false);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('runAnalyzeCmd：有 base → 4 位置参 <local> <remote> <base> <mergeFile> + 环境变量', () => {
  let seen = null;
  const files = { local: '/L', remote: '/R', base: '/B' };
  runAnalyzeCmd('mytool', { topoPath: '/T', files, mergeFile: '/M', spawn: (cmd, args, opts) => { seen = { cmd, args, opts }; return { status: 0 }; } });
  assert.equal(seen.cmd, 'mytool');
  assert.deepEqual(seen.args, ['/L', '/R', '/B', '/M'], '应有 4 位置参：local remote base mergeFile');
  assert.equal(seen.opts.env.X_KB_SYNC_LOCAL, '/L');
  assert.equal(seen.opts.env.X_KB_SYNC_REMOTE, '/R');
  assert.equal(seen.opts.env.X_KB_SYNC_BASE, '/B');
  assert.equal(seen.opts.env.X_KB_SYNC_MERGE, '/M');
  assert.equal(seen.opts.env.X_KB_SYNC_TOPOLOGY, '/T');
  assert.equal(seen.opts.stdio, 'inherit');
});

test('runAnalyzeCmd：无 base → 自动创建空 .base.empty 占位，保证 4 参', () => {
  let seen = null;
  let written = null;
  let removed = null;
  const files = { local: '/L', remote: '/R', base: null };
  const fakeWrite = (p) => { written = p; };
  const fakeRm = (p) => { removed = p; };
  runAnalyzeCmd('mytool', {
    topoPath: '/T', files, mergeFile: '/M',
    spawn: (cmd, args, opts) => { seen = { cmd, args, opts }; return { status: 0 }; },
    writeFile: fakeWrite, rmFile: fakeRm,
  });
  assert.ok(written, '无 base 时应写一个空占位文件');
  assert.match(written, /\.base\.empty$/);
  assert.deepEqual(seen.args, ['/L', '/R', written, '/M'], '占位文件应在第 3 参，mergeFile 在第 4 参');
  assert.equal(removed, written, 'spawn 结束后应清理占位文件');
});

test('runAnalyzeCmd：cmdArgs 拆分 — "code --wait --merge" → cmdArgs=[--wait,--merge] 前置', () => {
  let seen = null;
  const files = { local: '/L', remote: '/R', base: '/B' };
  runAnalyzeCmd('code --wait --merge', { topoPath: '/T', files, mergeFile: '/M', spawn: (cmd, args) => { seen = { cmd, args }; return { status: 0 }; } });
  assert.equal(seen.cmd, 'code');
  assert.deepEqual(seen.args, ['--wait', '--merge', '/L', '/R', '/B', '/M'], 'cmdArgs 应前置，位置参在后');
});

test('merge：注入 runGit → 断言 git merge-file -p -L 三标签 的 args，clean=status0', () => {
  let seen = null;
  const runGit = (args) => { seen = args; return { status: 0, stdout: 'MERGED', stderr: '', error: null }; };
  const r = threeWayMerge({ base: 'B', local: 'L', remote: 'R', runGit });
  assert.equal(r.clean, true);
  assert.equal(r.conflicts, 0);
  assert.equal(r.merged, 'MERGED');
  assert.equal(seen[0], 'merge-file');
  assert.ok(seen.includes('-p'));
  assert.ok(seen.includes('--diff3'), '冲突输出应携带 BASE 段，便于诊断三方差异');
  assert.deepEqual(seen.filter((_, i) => seen[i - 1] === '-L'), ['LOCAL', 'BASE', 'REMOTE']);
});

test('merge：注入 runGit status>0 → conflicts 数、clean=false、merged 带标记', () => {
  const runGit = () => ({ status: 2, stdout: '<<<<<<< LOCAL\nx\n=======\ny\n>>>>>>> REMOTE\n', stderr: '', error: null });
  const r = threeWayMerge({ base: 'B', local: 'L', remote: 'R', runGit });
  assert.equal(r.clean, false);
  assert.equal(r.conflicts, 2);
  assert.match(r.merged, /<<<<<<< LOCAL/);
});

test('merge：真跑 git（不在 .git 仓库内）——不重叠自动合并 clean', () => {
  // 两处单行改动需隔开足够上下文行，否则 git merge-file 会因行距过近判为冲突
  // （实测：3 行文件相邻行各改一处 → git 判冲突；隔 2 行不变上下文 → 判 clean）。
  const r = threeWayMerge({ base: 'a\nb\nc\nd\ne\n', local: 'a\nB2\nc\nd\ne\n', remote: 'a\nb\nc\nd\nE2\n' });
  assert.equal(r.clean, true);
  assert.equal(r.merged, 'a\nB2\nc\nd\nE2\n');
});

test('merge：真跑 git——重叠改动留 <<<<<<< ======= >>>>>>> 标记', () => {
  const r = threeWayMerge({ base: 'a\nb\nc\n', local: 'a\nMINE\nc\n', remote: 'a\nYOURS\nc\n' });
  assert.equal(r.clean, false);
  assert.ok(r.conflicts >= 1);
  assert.match(r.merged, /<<<<<<< LOCAL[\s\S]*=======[\s\S]*>>>>>>> REMOTE/);
});

test('conflict details：解析多个 diff3 hunk，保留三方内容与合并文件行号', () => {
  const merged = [
    'before',
    '<<<<<<< LOCAL',
    'local one',
    '||||||| BASE',
    'base one',
    '=======',
    'remote one',
    '>>>>>>> REMOTE',
    'between',
    '<<<<<<< LOCAL',
    '',
    '=======',
    'remote two',
    '>>>>>>> REMOTE',
    'after',
  ].join('\n');

  assert.deepEqual(parseConflictDetails(merged), [
    { index: 1, startLine: 2, endLine: 8, local: 'local one', base: 'base one', remote: 'remote one' },
    { index: 2, startLine: 10, endLine: 14, local: '', base: null, remote: 'remote two' },
  ]);
});

test('conflict details：按 Git diff3 marker 格式输出定位、三方内容与截断', () => {
  const details = [
    {
      index: 1,
      startLine: 7,
      endLine: 18,
      local: Array.from({ length: 8 }, (_, i) => `local-${i + 1}`).join('\n'),
      base: 'base-value',
      remote: 'remote-value',
    },
    { index: 2, startLine: 30, endLine: 34, local: '', base: null, remote: 'remote-only' },
  ];
  const lines = formatConflictDetails(details, { file: '.kb-topology.yaml', maxChars: 8 });
  assert.deepEqual(lines, [
    'CONFLICT #1 (.kb-topology.yaml:7-18)',
    '<<<<<<< LOCAL',
    'local-1',
    'local-2',
    'local-3',
    'local-4',
    'local-5',
    '... <3 lines omitted>',
    '||||||| BASE',
    'base-val... <line truncated>',
    '=======',
    'remote-v... <line truncated>',
    '>>>>>>> REMOTE',
    'CONFLICT #2 (.kb-topology.yaml:30-34)',
    '<<<<<<< LOCAL',
    '=======',
    'remote-o... <line truncated>',
    '>>>>>>> REMOTE',
  ]);
});

test('status：未关联 → not-linked，exit 0（不调 fetch）', () => {
  const d = mkdtempSync(join(tmpdir(), 'kbsync-status-'));
  try {
    writeFileSync(join(d, '.kb-topology.yaml'), 'L');
    const provider = { describe: () => ({ linked: false, persistBase: {}, url: null }), fetch: () => { throw new Error('should not call fetch'); } };
    const r = runStatus({ topoDir: d, topoPath: join(d, '.kb-topology.yaml'), provider, json: true });
    assert.equal(r.exitCode, 0);
    assert.equal(r.json.verdict, 'not-linked');
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('status：已关联且远端一致 → in-sync', () => {
  const d = mkdtempSync(join(tmpdir(), 'kbsync-status2-'));
  try {
    const topoPath = join(d, '.kb-topology.yaml');
    writeFileSync(topoPath, 'SAME');
    writeState(d, { provider: 'gist', gist_id: 'g1', remote_filename: 'kb-topology.yaml', base_hash: sha256('SAME') });
    const provider = {
      describe: () => ({ linked: true, persistBase: { provider: 'gist', gist_id: 'g1', remote_filename: 'kb-topology.yaml' }, url: 'https://gist.github.com/g1' }),
      fetch: () => ({ content: 'SAME', updatedAt: 't' }),
    };
    const r = runStatus({ topoDir: d, topoPath, provider, json: true });
    assert.equal(r.json.verdict, 'in-sync');
    assert.equal(r.json.url, 'https://gist.github.com/g1');
  } finally { rmSync(d, { recursive: true, force: true }); }
});

const fixedNow = () => '2026-07-16T00:00:00Z';
const okValidate = () => ({ status: 0, stderr: '' });

test('push：首推（无 state）→ create，走 store()，写 state + base 缓存，exit 0', () => {
  const d = mkdtempSync(join(tmpdir(), 'kbsync-push-'));
  try {
    const topoPath = join(d, '.kb-topology.yaml');
    writeFileSync(topoPath, 'HELLO');
    let stored = null;
    const provider = {
      fetch: () => ({ missing: true }),
      store: (ctx, content) => { stored = { ctx, content }; return { persist: { provider: 'gist', gist_id: 'g1', remote_filename: 'kb-topology.yaml' }, url: 'https://gist.github.com/u/g1', updatedAt: 't' }; },
    };
    const r = runPush({ topoDir: d, topoPath, provider, force: false, analyzeCmd: null, now: fixedNow, json: true });
    assert.equal(r.exitCode, 0);
    assert.equal(stored.content.toString(), 'HELLO');
    const st = readState(d);
    assert.equal(st.gist_id, 'g1');
    assert.equal(st.base_hash, sha256('HELLO'));
    assert.equal(readBaseCache(d).toString(), 'HELLO');
    assert.equal(r.json.gist_id, 'g1', 'store 的 persist 字段并入返回 json');
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('push：in-sync → no-op（不调 provider.store）', () => {
  const d = mkdtempSync(join(tmpdir(), 'kbsync-push2-'));
  try {
    const topoPath = join(d, '.kb-topology.yaml');
    writeFileSync(topoPath, 'SAME');
    writeState(d, { provider: 'gist', gist_id: 'g1', remote_filename: 'kb-topology.yaml', base_hash: sha256('SAME') });
    let stored = false;
    const provider = { fetch: () => ({ content: 'SAME', updatedAt: 't' }), store: () => { stored = true; } };
    const r = runPush({ topoDir: d, topoPath, provider, force: false, analyzeCmd: null, now: fixedNow, json: true });
    assert.equal(r.exitCode, 0);
    assert.equal(r.json.verdict, 'in-sync');
    assert.equal(stored, false);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('push：remote-ahead 无 force → 三方合并 clean → 自动应用+上传合并结果，推进 base', () => {
  const d = mkdtempSync(join(tmpdir(), 'kbsync-push3-'));
  try {
    const topoPath = join(d, '.kb-topology.yaml');
    writeFileSync(topoPath, 'BASECONTENT'); // 本地==base（未改）
    writeState(d, { provider: 'gist', gist_id: 'g1', remote_filename: 'kb-topology.yaml', base_hash: sha256('BASECONTENT') });
    writeBaseCache(d, Buffer.from('BASECONTENT'));
    let stored = null;
    const provider = {
      fetch: () => ({ content: 'REMOTECHANGED', updatedAt: 't' }),
      store: (ctx, content) => { stored = { ctx, content }; return { persist: { provider: 'gist', gist_id: 'g1', remote_filename: 'kb-topology.yaml' }, url: 'u', updatedAt: 't2' }; },
    };
    const runGit = () => ({ status: 0, stdout: 'MERGEDCONTENT', stderr: '', error: null });
    const r = runPush({ topoDir: d, topoPath, provider, force: false, analyzeCmd: null, validate: okValidate, runGit, now: fixedNow, json: true });
    assert.equal(r.exitCode, 0);
    assert.equal(stored.content, 'MERGEDCONTENT');
    assert.equal(readState(d).base_hash, sha256('MERGEDCONTENT'));
    assert.equal(rf(topoPath, 'utf-8'), 'MERGEDCONTENT');
    assert.equal(rf(topoPath + '.bak', 'utf-8'), 'BASECONTENT');
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('push：diverged 无 force → 只打印冲突，双端与 base 均不修改', () => {
  const d = mkdtempSync(join(tmpdir(), 'kbsync-push3b-'));
  try {
    const topoPath = join(d, '.kb-topology.yaml');
    writeFileSync(topoPath, 'LOCALNEW');
    writeState(d, { provider: 'gist', gist_id: 'g1', remote_filename: 'kb-topology.yaml', base_hash: sha256('OLDBASE') });
    writeBaseCache(d, Buffer.from('OLDBASE'));
    const provider = { fetch: () => ({ content: 'REMOTENEW', updatedAt: 't' }), store: () => { throw new Error('should not store'); } };
    const runGit = () => ({ status: 1, stdout: '<<<<<<< LOCAL\nLOCALNEW\n=======\nREMOTENEW\n>>>>>>> REMOTE\n', stderr: '', error: null });
    const r = runPush({ topoDir: d, topoPath, provider, force: false, analyzeCmd: null, validate: okValidate, runGit, now: fixedNow, json: true });
    assert.equal(r.exitCode, 3);
    assert.equal(r.json.status, 'conflict');
    assert.equal(r.json.verdict, 'diverged');
    assert.equal(r.json.conflictDetails[0].local, 'LOCALNEW');
    assert.ok(r.lines.some((line) => line.includes('CONFLICT #1')));
    assert.ok(r.lines.includes('<<<<<<< LOCAL'));
    assert.ok(r.lines.includes('>>>>>>> REMOTE'));
    assert.ok(r.lines.some((line) => line.includes('LOCALNEW')));
    assert.ok(r.lines.some((line) => line.includes('x-kb sync push')));
    assert.equal(rf(topoPath, 'utf-8'), 'LOCALNEW', '冲突时本地原文件不得改写');
    assert.equal(existsSync(topoPath + '.local'), false);
    assert.equal(existsSync(topoPath + '.remote'), false);
    assert.equal(existsSync(topoPath + '.base'), false);
    assert.equal(existsSync(topoPath + '.bak'), false, '未改原文件无需生成备份');
    assert.ok(r.lines.some((line) => line.includes('本地与远端均未修改')));
    assert.equal(r.json.files, null);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('push：冲突 + writeConflict → 仅显式模式备份并把 marker 写入本地，不上传远端', () => {
  const d = mkdtempSync(join(tmpdir(), 'kbsync-push-write-conflict-'));
  try {
    const topoPath = join(d, '.kb-topology.yaml');
    writeFileSync(topoPath, 'LOCAL');
    writeState(d, { provider: 'gist', gist_id: 'g1', base_hash: sha256('BASE') });
    writeBaseCache(d, Buffer.from('BASE'));
    const provider = {
      fetch: () => ({ content: 'REMOTE', updatedAt: 't' }),
      store: () => { throw new Error('should not store'); },
    };
    const runGit = () => ({ status: 1, stdout: '<<<<<<< LOCAL\nLOCAL\n||||||| BASE\nBASE\n=======\nREMOTE\n>>>>>>> REMOTE\n', stderr: '', error: null });
    const r = runPush({ topoDir: d, topoPath, provider, force: false, writeConflict: true, analyzeCmd: null, validate: okValidate, runGit, now: fixedNow, json: true });
    assert.equal(r.exitCode, 3);
    assert.match(rf(topoPath, 'utf-8'), /<<<<<<</);
    assert.equal(rf(topoPath + '.bak', 'utf-8'), 'LOCAL');
    assert.equal(rf(topoPath + '.local', 'utf-8'), 'LOCAL');
    assert.equal(rf(topoPath + '.remote', 'utf-8'), 'REMOTE');
    assert.equal(rf(topoPath + '.base', 'utf-8'), 'BASE');
    assert.ok(r.lines.some((line) => line.includes('已按 --write-conflict 写入本地')));
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('push：diverged + --force → 覆盖远端（跳过合并，直接 store），推进 base', () => {
  const d = mkdtempSync(join(tmpdir(), 'kbsync-push4-'));
  try {
    const topoPath = join(d, '.kb-topology.yaml');
    writeFileSync(topoPath, 'LOCALNEW');
    writeState(d, { provider: 'gist', gist_id: 'g1', remote_filename: 'kb-topology.yaml', base_hash: sha256('OLDBASE') });
    let stored = null;
    const provider = {
      fetch: () => ({ content: 'REMOTENEW', updatedAt: 't' }),
      store: (ctx, content) => { stored = { ctx, content }; return { persist: { provider: 'gist', gist_id: 'g1', remote_filename: 'kb-topology.yaml' }, url: 'u', updatedAt: 't2' }; },
    };
    const r = runPush({ topoDir: d, topoPath, provider, force: true, analyzeCmd: null, now: fixedNow, json: true });
    assert.equal(r.exitCode, 0);
    assert.equal(stored.content.toString(), 'LOCALNEW');
    assert.equal(readState(d).base_hash, sha256('LOCALNEW'));
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('push：本地已有未解决冲突 → 不再合并或上传，直接报告现有详情', () => {
  const d = mkdtempSync(join(tmpdir(), 'kbsync-push-existing-conflict-'));
  try {
    const topoPath = join(d, '.kb-topology.yaml');
    const conflicted = '<<<<<<< LOCAL\nlocal\n=======\nremote\n>>>>>>> REMOTE\n';
    writeFileSync(topoPath, conflicted);
    const provider = { fetch: () => { throw new Error('should not fetch'); }, store: () => { throw new Error('should not store'); } };
    const r = runPush({ topoDir: d, topoPath, provider, force: false, analyzeCmd: null, validate: okValidate, runGit: () => { throw new Error('should not merge'); }, now: fixedNow, json: true });
    assert.equal(r.exitCode, 3);
    assert.equal(r.json.status, 'existing-conflict');
    assert.equal(r.json.diagnostics.status, 'source-incomplete');
    assert.equal(r.json.conflictDetails[0].local, 'local');
    assert.equal(r.json.conflictDetails[0].remote, 'remote');
    assert.equal(rf(topoPath, 'utf-8'), conflicted);
    assert.ok(r.lines.some((line) => line.includes('当前工作文件 marker 为准')));
    assert.ok(r.lines.some((line) => line.includes('不要再次 push')));
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('push：本地文件缺失 → exit 1', () => {
  const d = mkdtempSync(join(tmpdir(), 'kbsync-push5-'));
  try {
    const provider = { fetch: () => ({ missing: true }), store: () => { throw new Error('no'); } };
    const r = runPush({ topoDir: d, topoPath: join(d, '.kb-topology.yaml'), provider, force: false, analyzeCmd: null, now: fixedNow, json: true });
    assert.equal(r.exitCode, 1);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('pull：remote-ahead → 备份本地 + 原子覆盖 + validate，推进 base', () => {
  const d = mkdtempSync(join(tmpdir(), 'kbsync-pull-'));
  try {
    const topoPath = join(d, '.kb-topology.yaml');
    writeFileSync(topoPath, 'OLDLOCAL'); // == base（本地未改）
    writeState(d, { provider: 'gist', gist_id: 'g1', remote_filename: 'kb-topology.yaml', base_hash: sha256('OLDLOCAL') });
    const provider = {
      describe: () => ({ linked: true, persistBase: { provider: 'gist', gist_id: 'g1', remote_filename: 'kb-topology.yaml' }, url: 'u' }),
      fetch: () => ({ content: 'NEWREMOTE', updatedAt: 't' }),
    };
    const r = runPull({ topoDir: d, topoPath, provider, gistArg: null, force: false, analyzeCmd: null, validate: okValidate, now: () => 't', json: true });
    assert.equal(r.exitCode, 0);
    assert.equal(rf(topoPath, 'utf-8'), 'NEWREMOTE');
    assert.equal(rf(topoPath + '.bak', 'utf-8'), 'OLDLOCAL', '覆盖前备份');
    assert.equal(readState(d).base_hash, sha256('NEWREMOTE'));
    assert.equal(readState(d).gist_id, 'g1', 'describe 的 persistBase 并入 state');
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('pull：无 id 且无 state → exit 1（不落地）', () => {
  const d = mkdtempSync(join(tmpdir(), 'kbsync-pull2-'));
  try {
    const provider = { describe: () => ({ linked: false, persistBase: {}, url: null }), fetch: () => ({ missing: true }) };
    const r = runPull({ topoDir: d, topoPath: join(d, '.kb-topology.yaml'), provider, gistArg: null, force: false, analyzeCmd: null, validate: okValidate, now: () => 't', json: true });
    assert.equal(r.exitCode, 1);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('pull：local-ahead 无 force → 三方合并 clean → 自动应用，推进 base=远端', () => {
  const d = mkdtempSync(join(tmpdir(), 'kbsync-pull3-'));
  try {
    const topoPath = join(d, '.kb-topology.yaml');
    writeFileSync(topoPath, 'LOCALCHANGED');
    writeState(d, { provider: 'gist', gist_id: 'g1', remote_filename: 'kb-topology.yaml', base_hash: sha256('BASE') });
    writeBaseCache(d, Buffer.from('BASE'));
    const provider = {
      describe: () => ({ linked: true, persistBase: { provider: 'gist', gist_id: 'g1', remote_filename: 'kb-topology.yaml' }, url: 'u' }),
      fetch: () => ({ content: 'BASE', updatedAt: 't' }), // 远端==base（未改）
    };
    const runGit = () => ({ status: 0, stdout: 'MERGED', stderr: '', error: null });
    const r = runPull({ topoDir: d, topoPath, provider, gistArg: null, force: false, analyzeCmd: null, validate: okValidate, runGit, now: () => 't', json: true });
    assert.equal(r.exitCode, 0);
    assert.equal(rf(topoPath, 'utf-8'), 'MERGED');
    assert.equal(rf(topoPath + '.bak', 'utf-8'), 'LOCALCHANGED', '覆盖前备份');
    assert.equal(readState(d).base_hash, sha256('BASE'), 'pull base 推进为远端内容 R');
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('pull：diverged 无 force → 只打印冲突，双端与 base 均不修改', () => {
  const d = mkdtempSync(join(tmpdir(), 'kbsync-pull3b-'));
  try {
    const topoPath = join(d, '.kb-topology.yaml');
    writeFileSync(topoPath, 'LOCALCHANGED');
    writeState(d, { provider: 'gist', gist_id: 'g1', remote_filename: 'kb-topology.yaml', base_hash: sha256('BASE') });
    writeBaseCache(d, Buffer.from('BASE'));
    const provider = {
      describe: () => ({ linked: true, persistBase: { provider: 'gist', gist_id: 'g1', remote_filename: 'kb-topology.yaml' }, url: 'u' }),
      fetch: () => ({ content: 'REMOTECHANGED', updatedAt: 't' }),
    };
    const runGit = () => ({ status: 1, stdout: '<<<<<<< LOCAL\nLOCALCHANGED\n=======\nREMOTECHANGED\n>>>>>>> REMOTE\n', stderr: '', error: null });
    const r = runPull({ topoDir: d, topoPath, provider, gistArg: null, force: false, analyzeCmd: null, validate: okValidate, runGit, now: () => 't', json: true });
    assert.equal(r.exitCode, 3);
    assert.equal(r.json.verdict, 'diverged');
    assert.equal(r.json.conflictDetails[0].remote, 'REMOTECHANGED');
    assert.ok(r.lines.some((line) => line.includes('CONFLICT #1')));
    assert.ok(r.lines.includes('<<<<<<< LOCAL'));
    assert.ok(r.lines.includes('>>>>>>> REMOTE'));
    assert.ok(r.lines.some((line) => line.includes('REMOTECHANGED')));
    assert.ok(r.lines.some((line) => line.includes('x-kb sync pull')));
    assert.equal(rf(topoPath, 'utf-8'), 'LOCALCHANGED', '冲突时本地原文件不得改写');
    assert.equal(existsSync(topoPath + '.local'), false);
    assert.equal(existsSync(topoPath + '.remote'), false);
    assert.equal(existsSync(topoPath + '.base'), false);
    assert.equal(existsSync(topoPath + '.bak'), false, '未改原文件无需生成备份');
    assert.ok(r.lines.some((line) => line.includes('本地与远端均未修改')));
    assert.equal(readState(d).base_hash, sha256('BASE'), '冲突不推进 base');
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('pull：冲突 + writeConflict → 仅显式模式备份并把 marker 写入本地', () => {
  const d = mkdtempSync(join(tmpdir(), 'kbsync-pull-write-conflict-'));
  try {
    const topoPath = join(d, '.kb-topology.yaml');
    writeFileSync(topoPath, 'LOCAL');
    writeState(d, { provider: 'gist', gist_id: 'g1', base_hash: sha256('BASE') });
    writeBaseCache(d, Buffer.from('BASE'));
    const provider = {
      describe: () => ({ persistBase: { provider: 'gist', gist_id: 'g1' } }),
      fetch: () => ({ content: 'REMOTE', updatedAt: 't' }),
    };
    const runGit = () => ({ status: 1, stdout: '<<<<<<< LOCAL\nLOCAL\n||||||| BASE\nBASE\n=======\nREMOTE\n>>>>>>> REMOTE\n', stderr: '', error: null });
    const r = runPull({ topoDir: d, topoPath, provider, gistArg: null, force: false, writeConflict: true, analyzeCmd: null, validate: okValidate, runGit, now: fixedNow, json: true });
    assert.equal(r.exitCode, 3);
    assert.match(rf(topoPath, 'utf-8'), /<<<<<<</);
    assert.equal(rf(topoPath + '.bak', 'utf-8'), 'LOCAL');
    assert.equal(rf(topoPath + '.local', 'utf-8'), 'LOCAL');
    assert.equal(rf(topoPath + '.remote', 'utf-8'), 'REMOTE');
    assert.equal(rf(topoPath + '.base', 'utf-8'), 'BASE');
    assert.ok(r.lines.some((line) => line.includes('已按 --write-conflict 写入本地')));
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('pull：validate 失败 → exit 非0，.bak 完好', () => {
  const d = mkdtempSync(join(tmpdir(), 'kbsync-pull4-'));
  try {
    const topoPath = join(d, '.kb-topology.yaml');
    writeFileSync(topoPath, 'OLDLOCAL');
    writeState(d, { provider: 'gist', gist_id: 'g1', remote_filename: 'kb-topology.yaml', base_hash: sha256('OLDLOCAL') });
    const provider = {
      describe: () => ({ linked: true, persistBase: { provider: 'gist', gist_id: 'g1', remote_filename: 'kb-topology.yaml' }, url: 'u' }),
      fetch: () => ({ content: 'BADYAML', updatedAt: 't' }),
    };
    const failValidate = () => ({ status: 1, stderr: 'schema error' });
    const r = runPull({ topoDir: d, topoPath, provider, gistArg: null, force: false, analyzeCmd: null, validate: failValidate, now: () => 't', json: true });
    assert.notEqual(r.exitCode, 0);
    assert.equal(rf(topoPath + '.bak', 'utf-8'), 'OLDLOCAL');
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('pull：本地已有未解决冲突 → 不抓远端、不再合并，直接报告现有详情', () => {
  const d = mkdtempSync(join(tmpdir(), 'kbsync-pull-existing-conflict-'));
  try {
    const topoPath = join(d, '.kb-topology.yaml');
    const conflicted = '<<<<<<< LOCAL\nlocal\n||||||| BASE\nbase\n=======\nremote\n>>>>>>> REMOTE\n';
    writeFileSync(topoPath, conflicted);
    const provider = { describe: () => { throw new Error('should not describe'); }, fetch: () => { throw new Error('should not fetch'); } };
    const r = runPull({ topoDir: d, topoPath, provider, gistArg: null, force: false, analyzeCmd: null, validate: okValidate, runGit: () => { throw new Error('should not merge'); }, now: fixedNow, json: true });
    assert.equal(r.exitCode, 3);
    assert.equal(r.json.status, 'existing-conflict');
    assert.equal(r.json.diagnostics.status, 'source-incomplete');
    assert.equal(r.json.conflictDetails[0].base, 'base');
    assert.equal(r.json.conflictDetails[0].remote, 'remote');
    assert.equal(rf(topoPath, 'utf-8'), conflicted);
    assert.ok(r.lines.some((line) => line.includes('当前工作文件 marker 为准')));
    assert.ok(r.lines.some((line) => line.includes('不要再次 pull')));
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('pull：gistArg 与 state 记录不一致且无 force → 拒绝 exit 1（不调 provider）', () => {
  const d = mkdtempSync(join(tmpdir(), 'kbsync-pull5-'));
  try {
    const topoPath = join(d, '.kb-topology.yaml');
    writeFileSync(topoPath, 'L');
    writeState(d, { provider: 'gist', gist_id: 'g1', remote_filename: 'kb-topology.yaml', base_hash: sha256('L') });
    const provider = { describe: () => { throw new Error('should not describe'); }, fetch: () => { throw new Error('should not fetch'); } };
    const r = runPull({ topoDir: d, topoPath, provider, gistArg: 'gDIFFERENT', force: false, analyzeCmd: null, validate: okValidate, now: () => 't', json: true });
    assert.equal(r.exitCode, 1);
    assert.match(r.lines.join(' '), /不一致|--force/);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('open：已关联 → 调 gh gist view --web，exit 0（webUrl 收到完整 state）', () => {
  const d = mkdtempSync(join(tmpdir(), 'kbsync-open-'));
  try {
    writeState(d, { provider: 'gist', gist_id: 'g1', remote_filename: 'kb-topology.yaml' });
    let seen = null;
    let seenState = null;
    const provider = { webUrl: (s) => { seenState = s; return 'https://gist.github.com/g1'; } };
    const runGh = (args) => { seen = args; return { status: 0, stdout: '', stderr: '', error: null }; };
    const r = runOpen({ topoDir: d, provider, runGh, json: false });
    assert.equal(r.exitCode, 0);
    assert.match(seen.join(' '), /gist view g1 --web/);
    assert.equal(seenState.gist_id, 'g1', 'webUrl(state) 契约：收完整 state 而非裸 id');
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('open：未关联 → exit 1', () => {
  const d = mkdtempSync(join(tmpdir(), 'kbsync-open2-'));
  try {
    const r = runOpen({ topoDir: d, provider: { webUrl: () => 'u' }, runGh: () => ({ status: 0 }), json: false });
    assert.equal(r.exitCode, 1);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('unlink：删 sidecar，exit 0；再 status 为 not-linked', () => {
  const d = mkdtempSync(join(tmpdir(), 'kbsync-unlink-'));
  try {
    writeState(d, { provider: 'gist', gist_id: 'g1', remote_filename: 'kb-topology.yaml' });
    const r = runUnlink({ topoDir: d, json: true });
    assert.equal(r.exitCode, 0);
    assert.equal(readState(d), null);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

import { chmodSync, mkdirSync as mkd, symlinkSync } from 'node:fs';

if (process.platform !== 'win32') {
  // 造一个假 gh：gist create/edit/api 照旧；另加 repo provider 的探针 —— /user、store 仓探测（404→自动建仓）、
  // contents 探测（404→首推 PUT 无 sha）、PUT 落地。
  const mkFakeGh = (work) => {
    const bin = join(work, 'bin');
    mkd(bin, { recursive: true });
    const gh = join(bin, 'gh');
    writeFileSync(gh, `#!/usr/bin/env node
const a = process.argv.slice(2);
if (a[0]==='gist' && a[1]==='create') { console.log('https://gist.github.com/u/fakeid'); process.exit(0); }
if (a[0]==='gist' && a[1]==='edit') { process.exit(0); }
if (a[0]==='api' && a[1]==='/user') { console.log('octofake'); process.exit(0); }
if (a[0]==='api' && a.length===2 && a[1].startsWith('/repos/') && !a[1].includes('/contents/')) { console.error('gh: Not Found (HTTP 404)'); process.exit(1); }
if (a[0]==='repo' && a[1]==='create') { process.exit(0); }
if (a[0]==='api' && a.length===2 && a[1].includes('/contents/')) { console.error('gh: Not Found (HTTP 404)'); process.exit(1); }
if (a[0]==='api' && a[1]==='-X' && a[2]==='PUT') { console.log('{}'); process.exit(0); }
if (a[0]==='api') { console.log(JSON.stringify({ updated_at:'t', html_url:'https://gist.github.com/u/fakeid', files:{ 'kb-topology.yaml':{ content:'REMOTE' } } })); process.exit(0); }
process.exit(0);
`, 'utf-8');
    chmodSync(gh, 0o755);
    return bin;
  };

  test('e2e：x-kb-sync push --provider gist（首推）→ 建 state + exit 0，gh create 被调', () => {
    const work = mkdtempSync(join(tmpdir(), 'kbsync-e2e-'));
    try {
      mkd(join(work, '.git'), { recursive: true });
      writeFileSync(join(work, '.kb-topology.yaml'), 'LOCAL');
      const ghBin = mkFakeGh(work);
      // 默认 provider 现为 repo，显式 --provider gist 保留 gist 首推覆盖。
      const r = spawnSync(process.execPath, [pluginBin, 'push', '--provider', 'gist', '--json'], {
        encoding: 'utf-8', cwd: work,
        env: { ...process.env, PATH: `${ghBin}:${process.env.PATH}`, X_KB_DIR: '' },
      });
      assert.equal(r.status, 0, r.stderr);
      const out = JSON.parse(r.stdout);
      assert.equal(out.gist_id, 'fakeid');
    } finally { rmSync(work, { recursive: true, force: true }); }
  });

  test('e2e：经宿主 x-kb sync status → Git 剥名分发到插件（symlink 无扩展名）', () => {
    const work = mkdtempSync(join(tmpdir(), 'kbsync-e2e2-'));
    try {
      mkd(join(work, '.git'), { recursive: true });
      writeFileSync(join(work, '.kb-topology.yaml'), 'LOCAL');
      const ghBin = mkFakeGh(work);
      chmodSync(pluginBin, 0o755);
      symlinkSync(pluginBin, join(ghBin, 'x-kb-sync'));
      const realCli = join(kbRoot, 'cli', 'kb-cli.mjs');
      const r = spawnSync(process.execPath, [realCli, 'sync', 'status', '--json'], {
        encoding: 'utf-8', cwd: work,
        env: { ...process.env, PATH: `${ghBin}:${process.env.PATH}`, KB_CLI_PATH: '', X_KB_DIR: '' },
      });
      assert.equal(r.status, 0, r.stderr);
      assert.match(r.stdout, /not-linked/);
    } finally { rmSync(work, { recursive: true, force: true }); }
  });

  test('e2e：x-kb-sync push --provider repo（首推）→ 建 store 仓 + PUT 无 sha，exit 0，state.provider=repo', () => {
    const work = mkdtempSync(join(tmpdir(), 'kbsync-e2e3-'));
    try {
      mkd(join(work, '.git'), { recursive: true });
      writeFileSync(join(work, '.kb-topology.yaml'), 'LOCAL');
      const ghBin = mkFakeGh(work);
      const r = spawnSync(process.execPath, [pluginBin, 'push', '--provider', 'repo', '--json'], {
        encoding: 'utf-8', cwd: work,
        env: { ...process.env, PATH: `${ghBin}:${process.env.PATH}`, X_KB_DIR: '' },
      });
      assert.equal(r.status, 0, r.stderr);
      const out = JSON.parse(r.stdout);
      assert.equal(out.provider, 'repo');
      assert.equal(out.owner, 'octofake');
      assert.equal(out.store, 'x-kb-sync-store');
      assert.match(out.remote_path, /^kb-topology-.*\.yaml$/);
      assert.equal(readState(work).provider, 'repo');
    } finally { rmSync(work, { recursive: true, force: true }); }
  });
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
