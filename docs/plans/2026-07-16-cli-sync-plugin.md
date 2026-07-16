# x-kb-sync 拓扑云同步插件 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 新增外部子命令插件 `x-kb-sync`，把当前库的 `.kb-topology.yaml` 通过 `gh` push/pull 同步到私有 gist，push/pull 前跑三方冲突分析，冲突时可 `--force` 覆盖或物化交外挂分析。

**Architecture:** 独立零依赖 npm 包 `plugins/x-kb-sync`，由既有 Git 式外部子命令分发驱动（`x-kb sync …` → spawn `x-kb-sync …`）。纯逻辑（定位/冲突判定/状态）与副作用（gh/fs/spawn）分层，副作用经注入缝落地便于确定性测试。gist 后端藏在薄 provider 接口后，未来后端 = 新增一文件。

**Tech Stack:** Node ≥18 ESM，`node:crypto`/`node:fs`/`node:child_process`，外部工具 `gh`（GitHub CLI），测试沿用仓库 `node:assert/strict` + 微型 `test()` runner 风格。

---

## 全局契约（各任务共享，先读再实现）

**目录/文件布局**（`<D>` = 拓扑所在目录 = `$X_KB_DIR` 或仓根）：
```
<D>/.kb-topology.yaml            # 同步对象
<D>/.kb-topology.yaml.bak        # pull 覆盖前备份（可见）
<D>/.kb-topology.yaml.remote     # 冲突物化的远端（可见·外挂入料）
<D>/.kb-topology.yaml.base       # 冲突物化的祖先（可见·外挂入料）
<D>/.kb-sync/state.json          # { provider, gist_id, remote_filename, repo_id, repo_url, base_hash, base_synced_at, remote_updated_at }
<D>/.kb-sync/base.yaml           # 上次同步一致内容缓存
```

`remote_filename` = gist 内文件名 = `kb-topology.gh-<repoId>.yaml`（`gh-`=provider 标签），`<repoId>` 由本仓 remote URL 派生（见 Task 6b）。首推时算出记入 state；之后 push/pull 以 state 记录为准。

**函数签名契约**（后续任务必须与此一致）：
- `sha256(input: string|Buffer): string`（hex），`writeFileAtomic(path, data): void`，`backupFile(path): string|null` — 均在 `lib/util.mjs`。
- `locateTopology({ env, cwd }): { dir, path }` — `lib/locate.mjs`。
- `analyze({ base, local, remote }): string` — `lib/conflict.mjs`；入参为 hash 或 null；返回 verdict ∈ `in-sync|local-ahead|remote-ahead|diverged|first-push|first-contact|remote-only|remote-missing|empty`。
- `decidePush(verdict, force): 'noop'|'create'|'push'|'conflict'` / `decidePull(verdict, force): 'noop'|'pull'|'conflict'|'error'` — `lib/conflict.mjs`。
- `readState(dir)`/`writeState(dir, state)`/`clearState(dir)`/`readBaseCache(dir)`/`writeBaseCache(dir, bytes)`/`sidecarDir(dir)` — `lib/state.mjs`。
- `runGh(args, { input, env, cwd }={}): { status, stdout, stderr, error }` + `class GhError extends Error { status; stderr }` — `lib/gh.mjs`。
- `makeGistProvider({ runGh }): { push, pull, describe, webUrl }` — `lib/providers/gist.mjs`；`getProvider(name, deps)` 默认 `gist` — `lib/providers/index.mjs`。
- `normalizeRepoUrl(url): string`、`deriveRepoId({ cwd, runGit }): { id, slug, url, source }`、`topologyFilename(repoId): string`（=`kb-topology.gh-<repoId>.yaml`）— `lib/repo-id.mjs`（Task 6b）。
- `materializeConflict({ topoPath, localBytes, remoteBytes, baseBytes }): { local, remote, base|null }` + `runAnalyzeCmd(cmd, { topoPath, files, spawn }): void` — `lib/materialize.mjs`。
- 命令处理器 `run(deps): { exitCode, json, lines }`（不直接 `console.log`，由 bin 打印）— `lib/commands/{push,pull,status,open,unlink}.mjs`。push/pull 的 deps 含 `defaultFilename`（缺省回退 `'kb-topology.yaml'`）与 `repoId`/`repoUrl`（写进 state）。

**退出码**：`0` 成功/no-op；`1` 一般错误（文件缺失、pull 无 id）；`2` 用法错误；`3` 冲突（专用，供外部编排分支）；gh 失败透传 gh 的 status。

**测试文件**：全部进 `tests/plugin-sync.test.mjs`（单文件，对齐 `test:plugin-version`），末尾 `console.log('\n${pass} passed, ${fail} failed'); process.exit(fail?1:0)`。

---

## Task 1: 插件骨架 + 接进 check

**Files:**
- Create: `plugins/x-kb-sync/package.json`
- Create: `plugins/x-kb-sync/bin/x-kb-sync.mjs`
- Create: `tests/plugin-sync.test.mjs`
- Modify: `package.json`（根）scripts 加 `test:plugin-sync` 并接进 `check`

- [ ] **Step 1: 写失败测试**（`tests/plugin-sync.test.mjs`）

```js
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
  assert.match(r.stdout, /不加密|private/);
});

test('骨架：裸调 → 打印用法，exit 2', () => {
  const r = runNode([]);
  assert.equal(r.status, 2);
  assert.match(r.stdout + r.stderr, /用法|usage/i);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd plugins/x-kb-sync 2>/dev/null; node ../../tests/plugin-sync.test.mjs`（或从仓根 `node tests/plugin-sync.test.mjs`）
Expected: FAIL — `Cannot find module .../plugins/x-kb-sync/package.json`

- [ ] **Step 3: 写 package.json**

```json
{
  "name": "@x-kb/sync",
  "version": "0.1.0",
  "private": true,
  "description": "x-kb 拓扑云同步外部子命令插件：把 .kb-topology.yaml push/pull 到私有 gist（含三方冲突分析）。",
  "type": "module",
  "bin": {
    "x-kb-sync": "./bin/x-kb-sync.mjs"
  },
  "engines": {
    "node": ">=18"
  }
}
```

- [ ] **Step 4: 写 bin 骨架**（`plugins/x-kb-sync/bin/x-kb-sync.mjs`）—— 仅 manifest/help/裸调，子命令占位下一批任务接

```js
#!/usr/bin/env node
/**
 * @file x-kb-sync.mjs — x-kb 拓扑云同步插件入口。
 * @module plugins/x-kb-sync
 *
 * 子命令：push / pull / status / open / unlink。独立进程、零依赖；宿主不 import 本文件。
 * 认证依赖外部 `gh`（GitHub CLI）；gh 报错原样透传，不自造 preflight。
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const API_VERSION = 1;
const pkgPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'package.json');
const pkg = JSON.parse(readFileSync(pkgPath, 'utf-8'));

const HELP = `用法: x-kb sync <命令> [选项]

命令:
  push [--force] [--analyze <cmd>] [--json]   上传本地 .kb-topology.yaml 到私有 gist
  pull [<gist-id|url>] [--force] [--analyze <cmd>] [--json]
                                              从 gist 下载并覆盖本地（覆盖前自动备份）
  status [--json]                             显示本地/远端同步态（只读）
  open   [--json]                             浏览器打开已关联 gist
  unlink [--json]                             解除本地与 gist 的关联（不删远端）

认证: 复用 gh 登录态（gh auth login）。gh 报错会原样透传。
隐私: private gist 只是不公开、并不加密——有 URL 即可读，别把密钥放进拓扑再同步。
`;

const argv = process.argv.slice(2);

if (argv.includes('--x-kb-plugin-manifest')) {
  process.stdout.write(JSON.stringify({
    name: 'sync', version: pkg.version, apiVersion: API_VERSION,
    capabilities: ['topology:push', 'topology:pull', 'topology:status'],
  }) + '\n');
  process.exit(0);
}

if (argv.includes('--help') || argv.includes('-h')) {
  process.stdout.write(HELP);
  process.exit(0);
}

const sub = argv[0];
if (!sub || sub.startsWith('-')) {
  process.stdout.write(HELP);
  process.exit(2);
}

// 子命令分发在 Task 12 接入；此处占位。
process.stderr.write(`未知 sync 子命令: ${sub}\n`);
process.exit(2);
```

- [ ] **Step 5: 跑测试确认通过**

Run: `node tests/plugin-sync.test.mjs`
Expected: PASS（3 passed, 0 failed）

- [ ] **Step 6: 接进根 package.json 的 check**

Modify `package.json`：`scripts` 增 `"test:plugin-sync": "node tests/plugin-sync.test.mjs"`；把 `&& pnpm run test:plugin-sync` 插到 `check` 里 `test:plugin-version` 之后。

- [ ] **Step 7: 跑聚合确认接入**

Run: `pnpm run test:plugin-sync`
Expected: PASS

- [ ] **Step 8: Commit**

```bash
git add plugins/x-kb-sync/package.json plugins/x-kb-sync/bin/x-kb-sync.mjs tests/plugin-sync.test.mjs package.json
git commit -m "feat(plugin-sync): 插件骨架（manifest/help/裸调）+ 接进 check"
```

---

## Task 2: `lib/util.mjs`（sha256 / 原子写 / 备份）

**Files:**
- Create: `plugins/x-kb-sync/lib/util.mjs`
- Test: `tests/plugin-sync.test.mjs`（追加）

- [ ] **Step 1: 追加失败测试**（插到 runner 定义之后、末尾汇总之前）

```js
import { sha256, writeFileAtomic, backupFile } from '../plugins/x-kb-sync/lib/util.mjs';
import { mkdtempSync, rmSync, writeFileSync, readFileSync as rf, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';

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
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node tests/plugin-sync.test.mjs`
Expected: FAIL — `Cannot find module .../lib/util.mjs`

- [ ] **Step 3: 实现 `lib/util.mjs`**

```js
/**
 * @file util.mjs — 小工具：内容 hash、原子写、备份。纯 fs/crypto，无第三方依赖。
 */
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, renameSync, writeFileSync } from 'node:fs';

/** @param {string|Buffer} input @returns {string} sha256 hex */
export function sha256(input) {
  return createHash('sha256').update(input).digest('hex');
}

/** 原子写：先写同目录 .tmp 再 rename，避免半截文件。@param {string} path @param {string|Buffer} data */
export function writeFileAtomic(path, data) {
  const tmp = path + '.tmp';
  writeFileSync(tmp, data);
  renameSync(tmp, path);
}

/** 存在则复制到 `<path>.bak`，返回 bak 路径；不存在返回 null。@param {string} path @returns {string|null} */
export function backupFile(path) {
  if (!existsSync(path)) return null;
  const bak = path + '.bak';
  copyFileSync(path, bak);
  return bak;
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `node tests/plugin-sync.test.mjs`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugins/x-kb-sync/lib/util.mjs tests/plugin-sync.test.mjs
git commit -m "feat(plugin-sync): util（sha256/原子写/备份）"
```

---

## Task 3: `lib/locate.mjs`（定位拓扑文件）

**Files:**
- Create: `plugins/x-kb-sync/lib/locate.mjs`
- Test: `tests/plugin-sync.test.mjs`（追加）

- [ ] **Step 1: 追加失败测试**

```js
import { locateTopology } from '../plugins/x-kb-sync/lib/locate.mjs';
import { mkdirSync } from 'node:fs';

test('locate：X_KB_DIR 绝对 → <X_KB_DIR>/.kb-topology.yaml', () => {
  const r = locateTopology({ env: { X_KB_DIR: '/abs/kbdir' }, cwd: '/somewhere' });
  assert.equal(r.dir, '/abs/kbdir');
  assert.equal(r.path, '/abs/kbdir/.kb-topology.yaml');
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
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node tests/plugin-sync.test.mjs`
Expected: FAIL — `Cannot find module .../lib/locate.mjs`

- [ ] **Step 3: 实现 `lib/locate.mjs`**

```js
/**
 * @file locate.mjs — 定位运行时拓扑文件（宿主无关自持副本）。
 *
 * 真相源是核心 cli/lib/kb-topology.mjs 的 envTopologyOverride；此处刻意复刻
 * 约 10 行规则，不 import 核心（插件是宿主无关外挂）。规则若变，两处对齐。
 */
import { existsSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';

const TOPOLOGY_FILENAME = '.kb-topology.yaml';

function findRepoRoot(start) {
  let dir = resolve(start);
  for (;;) {
    if (existsSync(join(dir, '.git'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return resolve(start);
    dir = parent;
  }
}

/**
 * @param {{ env: object, cwd: string }} ctx
 * @returns {{ dir: string, path: string }} 拓扑所在目录（= sidecar 落点）与文件绝对路径
 */
export function locateTopology({ env, cwd }) {
  const xdir = env.X_KB_DIR;
  const root = findRepoRoot(cwd);
  const dir = (xdir && xdir.trim() !== '')
    ? (isAbsolute(xdir) ? xdir : resolve(root, xdir))
    : root;
  return { dir, path: join(dir, TOPOLOGY_FILENAME) };
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `node tests/plugin-sync.test.mjs`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugins/x-kb-sync/lib/locate.mjs tests/plugin-sync.test.mjs
git commit -m "feat(plugin-sync): locate（X_KB_DIR / 仓根定位拓扑）"
```

---

## Task 4: `lib/conflict.mjs`（三方分析 + 决策）

**Files:**
- Create: `plugins/x-kb-sync/lib/conflict.mjs`
- Test: `tests/plugin-sync.test.mjs`（追加）

- [ ] **Step 1: 追加失败测试**

```js
import { analyze, decidePush, decidePull } from '../plugins/x-kb-sync/lib/conflict.mjs';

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

test('decidePush：可快进 vs 冲突 vs force', () => {
  assert.equal(decidePush('in-sync', false), 'noop');
  assert.equal(decidePush('first-push', false), 'create');
  assert.equal(decidePush('local-ahead', false), 'push');
  assert.equal(decidePush('remote-ahead', false), 'conflict');
  assert.equal(decidePush('remote-ahead', true), 'push');
  assert.equal(decidePush('diverged', false), 'conflict');
  assert.equal(decidePush('diverged', true), 'push');
  assert.equal(decidePush('first-contact', false), 'conflict');
  assert.equal(decidePush('remote-missing', true), 'create');
});

test('decidePull：可快进 vs 冲突 vs error', () => {
  assert.equal(decidePull('in-sync', false), 'noop');
  assert.equal(decidePull('remote-ahead', false), 'pull');
  assert.equal(decidePull('remote-only', false), 'pull');
  assert.equal(decidePull('local-ahead', false), 'conflict');
  assert.equal(decidePull('local-ahead', true), 'pull');
  assert.equal(decidePull('diverged', false), 'conflict');
  assert.equal(decidePull('first-push', false), 'error');
  assert.equal(decidePull('empty', false), 'error');
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node tests/plugin-sync.test.mjs`
Expected: FAIL — `Cannot find module .../lib/conflict.mjs`

- [ ] **Step 3: 实现 `lib/conflict.mjs`**

```js
/**
 * @file conflict.mjs — 三方（base/local/remote）冲突分析与 push/pull 决策。纯函数。
 * 入参均为内容 hash（string）或 null（缺失）。见 docs/design/2026-07-16-cli-sync-plugin.md。
 */

/** @param {{ base: string|null, local: string|null, remote: string|null }} h @returns {string} verdict */
export function analyze({ base, local, remote }) {
  if (remote == null) {
    if (local == null) return 'empty';
    return base == null ? 'first-push' : 'remote-missing';
  }
  if (local == null) return 'remote-only';
  if (local === remote) return 'in-sync';
  if (base == null) return 'first-contact';
  const localChanged = local !== base;
  const remoteChanged = remote !== base;
  if (localChanged && !remoteChanged) return 'local-ahead';
  if (!localChanged && remoteChanged) return 'remote-ahead';
  return 'diverged';
}

/** @returns {'noop'|'create'|'push'|'conflict'} */
export function decidePush(verdict, force) {
  switch (verdict) {
    case 'in-sync': return 'noop';
    case 'first-push': return 'create';
    case 'local-ahead': return 'push';
    case 'remote-missing': return force ? 'create' : 'conflict';
    case 'remote-ahead':
    case 'diverged':
    case 'first-contact': return force ? 'push' : 'conflict';
    default: return 'conflict';
  }
}

/** @returns {'noop'|'pull'|'conflict'|'error'} */
export function decidePull(verdict, force) {
  switch (verdict) {
    case 'in-sync': return 'noop';
    case 'remote-ahead':
    case 'remote-only': return 'pull';
    case 'local-ahead':
    case 'diverged':
    case 'first-contact': return force ? 'pull' : 'conflict';
    default: return 'error'; // first-push / remote-missing / empty：无远端可拉
  }
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `node tests/plugin-sync.test.mjs`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugins/x-kb-sync/lib/conflict.mjs tests/plugin-sync.test.mjs
git commit -m "feat(plugin-sync): conflict（三方 analyze + decidePush/Pull）"
```

---

## Task 5: `lib/state.mjs`（sidecar + base 缓存）

**Files:**
- Create: `plugins/x-kb-sync/lib/state.mjs`
- Test: `tests/plugin-sync.test.mjs`（追加）

- [ ] **Step 1: 追加失败测试**

```js
import { readState, writeState, clearState, readBaseCache, writeBaseCache, sidecarDir } from '../plugins/x-kb-sync/lib/state.mjs';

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
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node tests/plugin-sync.test.mjs`
Expected: FAIL — `Cannot find module .../lib/state.mjs`

- [ ] **Step 3: 实现 `lib/state.mjs`**

```js
/**
 * @file state.mjs — 同步机器态 sidecar（<dir>/.kb-sync/）：state.json + base.yaml 缓存。
 * 写用 writeFileAtomic（tmp+rename，防半截）；读 fail-closed 到 null。
 */
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { writeFileAtomic } from './util.mjs';

const SIDECAR = '.kb-sync';
const STATE_FILE = 'state.json';
const BASE_FILE = 'base.yaml';

/** @param {string} dir 拓扑所在目录 @returns {string} sidecar 目录路径 */
export function sidecarDir(dir) { return join(dir, SIDECAR); }

/** @param {string} dir @returns {object|null} */
export function readState(dir) {
  const p = join(sidecarDir(dir), STATE_FILE);
  if (!existsSync(p)) return null;
  try { return JSON.parse(readFileSync(p, 'utf-8')); } catch { return null; }
}

/** @param {string} dir @param {object} state */
export function writeState(dir, state) {
  const sd = sidecarDir(dir);
  mkdirSync(sd, { recursive: true });
  writeFileAtomic(join(sd, STATE_FILE), JSON.stringify(state, null, 2) + '\n');
}

/** 删除整个 sidecar（含 base 缓存）。@param {string} dir */
export function clearState(dir) {
  rmSync(sidecarDir(dir), { recursive: true, force: true });
}

/** @param {string} dir @returns {Buffer|null}（读失败 fail-closed 到 null） */
export function readBaseCache(dir) {
  const p = join(sidecarDir(dir), BASE_FILE);
  if (!existsSync(p)) return null;
  try { return readFileSync(p); } catch { return null; }
}

/** @param {string} dir @param {Buffer|string} bytes */
export function writeBaseCache(dir, bytes) {
  const sd = sidecarDir(dir);
  mkdirSync(sd, { recursive: true });
  writeFileAtomic(join(sd, BASE_FILE), bytes);
}
```

- [ ] **Step 4: 跑测试确认通过 + Commit**

Run: `node tests/plugin-sync.test.mjs` → PASS

```bash
git add plugins/x-kb-sync/lib/state.mjs tests/plugin-sync.test.mjs
git commit -m "feat(plugin-sync): state（sidecar state.json + base.yaml 缓存）"
```

---

## Task 6: `lib/gh.mjs` + `lib/providers/`（gist provider + 注册表）

**Files:**
- Create: `plugins/x-kb-sync/lib/gh.mjs`
- Create: `plugins/x-kb-sync/lib/providers/gist.mjs`
- Create: `plugins/x-kb-sync/lib/providers/index.mjs`
- Test: `tests/plugin-sync.test.mjs`（追加）

> **真机 tell（实现期实测，勿臆测）**：`gh gist create --filename <name> -`（stdin）实际存的文件名——GitHub 历史上改写以 `.` 开头名。故本插件对拓扑用**非点名** `kb-topology.gh-<repoId>.yaml`（Task 6b 派生）作 gist 内文件名（记入 state.remote_filename），与本地点名解耦、天然绕开该坑。`gh gist edit <id> --filename <name> -` 从 stdin 改写指定文件的确切 flag 亦在真机核定（Task 14）。provider 全经注入 `runGh`，单测只断言"用什么 args 调 runGh"，不真连网。

- [ ] **Step 1: 追加失败测试**（注入假 runGh，断言 args 组织与解析）

```js
import { GhError } from '../plugins/x-kb-sync/lib/gh.mjs';
import { makeGistProvider } from '../plugins/x-kb-sync/lib/providers/gist.mjs';
import { getProvider } from '../plugins/x-kb-sync/lib/providers/index.mjs';

const okGh = (stdout) => () => ({ status: 0, stdout, stderr: '', error: null });

test('gist.push：无 gist_id → gist create（secret，含 --filename），解析出 id/url', () => {
  let seen = null;
  const runGh = (args, opts) => { seen = { args, opts }; return { status: 0, stdout: 'https://gist.github.com/u/abc123\n', stderr: '', error: null }; };
  const p = makeGistProvider({ runGh });
  const r = p.push({ content: 'DATA', filename: 'kb-topology.yaml', gistId: null });
  assert.equal(r.id, 'abc123');
  assert.match(r.url, /abc123/);
  assert.match(seen.args.join(' '), /gist create/);
  assert.match(seen.args.join(' '), /--filename kb-topology\.yaml/);
  assert.ok(!seen.args.includes('--public'), 'private=secret 默认，不得 --public');
  assert.equal(seen.opts.input, 'DATA', '内容走 stdin');
});

test('gist.push：有 gist_id → gist edit <id>', () => {
  let seen = null;
  const runGh = (args) => { seen = args; return { status: 0, stdout: '', stderr: '', error: null }; };
  const p = makeGistProvider({ runGh });
  p.push({ content: 'D', filename: 'kb-topology.yaml', gistId: 'g9' });
  assert.match(seen.join(' '), /gist edit g9/);
});

test('gist.pull：gh api → 取 files[name].content + updated_at', () => {
  const api = JSON.stringify({ updated_at: '2026-07-16T00:00:00Z', html_url: 'https://gist.github.com/u/g1', files: { 'kb-topology.yaml': { content: 'REMOTE' } } });
  const p = makeGistProvider({ runGh: okGh(api) });
  const r = p.pull({ gistId: 'g1', filename: 'kb-topology.yaml' });
  assert.equal(r.content, 'REMOTE');
  assert.equal(r.updatedAt, '2026-07-16T00:00:00Z');
});

test('gist.pull：记录文件名缺但仅一个文件 → 回退用之并回填 filename', () => {
  const api = JSON.stringify({ updated_at: 't', html_url: 'u', files: { 'kb-topology.yaml': { content: 'R' } } });
  const p = makeGistProvider({ runGh: okGh(api) });
  const r = p.pull({ gistId: 'g1', filename: 'no-such.yaml' });
  assert.equal(r.content, 'R');
  assert.equal(r.filename, 'kb-topology.yaml');
});

test('gh 失败 → 抛 GhError（带 status + stderr）', () => {
  const runGh = () => ({ status: 4, stdout: '', stderr: 'gh: not logged in', error: null });
  const p = makeGistProvider({ runGh });
  assert.throws(() => p.describe({ gistId: 'g1', filename: 'x' }), (e) => e instanceof GhError && e.status === 4 && /not logged in/.test(e.stderr));
});

test('gh 缺失（error ENOENT）→ GhError status 127', () => {
  const runGh = () => ({ status: null, stdout: '', stderr: '', error: Object.assign(new Error('spawn gh ENOENT'), { code: 'ENOENT' }) });
  const p = makeGistProvider({ runGh });
  assert.throws(() => p.describe({ gistId: 'g1', filename: 'x' }), (e) => e instanceof GhError && e.status === 127);
});

test('getProvider：默认 gist；未知名抛错', () => {
  assert.ok(getProvider('gist', { runGh: okGh('{}') }));
  assert.ok(getProvider(undefined, { runGh: okGh('{}') }));
  assert.throws(() => getProvider('dropbox', { runGh: okGh('{}') }), /provider/i);
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node tests/plugin-sync.test.mjs`
Expected: FAIL — `Cannot find module .../lib/gh.mjs`

- [ ] **Step 3: 实现 `lib/gh.mjs`**

```js
/**
 * @file gh.mjs — GitHub CLI 薄封装。runGh 是注入缝（测试可替身）；GhError 承载失败态。
 */
import { spawnSync } from 'node:child_process';

export class GhError extends Error {
  /** @param {number} status @param {string} stderr */
  constructor(status, stderr) {
    super(`gh 失败（status ${status}）`);
    this.name = 'GhError';
    this.status = status;
    this.stderr = stderr;
  }
}

/**
 * 跑 `gh <args>`。内容经 opts.input 走 stdin。返回 spawnSync 结果形。
 * @param {string[]} args
 * @param {{ input?: string, env?: object, cwd?: string }} [opts]
 * @returns {{ status: number|null, stdout: string, stderr: string, error: Error|null }}
 */
export function runGh(args, opts = {}) {
  const r = spawnSync('gh', args, {
    input: opts.input,
    env: opts.env ?? process.env,
    cwd: opts.cwd,
    encoding: 'utf-8',
  });
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '', error: r.error ?? null };
}

/** 把 runGh 结果里的失败态归一成 GhError（gh 缺失→127）。命中失败即抛。 */
export function ensureOk(r) {
  if (r.error) throw new GhError(r.error.code === 'ENOENT' ? 127 : 1, r.error.message);
  if (r.status !== 0) throw new GhError(r.status ?? 1, r.stderr);
  return r;
}
```

- [ ] **Step 4: 实现 `lib/providers/gist.mjs`**

```js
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
```

- [ ] **Step 5: 实现 `lib/providers/index.mjs`**

```js
/**
 * @file index.mjs — provider 注册表。默认 gist；未来后端在此登记。
 */
import { makeGistProvider } from './gist.mjs';

const REGISTRY = { gist: makeGistProvider };

/** @param {string} [name='gist'] @param {{ runGh }} deps @returns {object} provider */
export function getProvider(name = 'gist', deps) {
  const make = REGISTRY[name];
  if (!make) throw new Error(`未知 provider: ${name}（现支持: ${Object.keys(REGISTRY).join(', ')}）`);
  return make(deps);
}
```

- [ ] **Step 6: 跑测试确认通过 + Commit**

Run: `node tests/plugin-sync.test.mjs` → PASS

```bash
git add plugins/x-kb-sync/lib/gh.mjs plugins/x-kb-sync/lib/providers/ tests/plugin-sync.test.mjs
git commit -m "feat(plugin-sync): gh 缝 + gist provider + 注册表"
```

---

## Task 6b: `lib/repo-id.mjs`（repo-url → 精简 id → gist 文件名）

**Files:**
- Create: `plugins/x-kb-sync/lib/repo-id.mjs`
- Test: `tests/plugin-sync.test.mjs`（追加）

- [ ] **Step 1: 追加失败测试**

```js
import { normalizeRepoUrl, deriveRepoId, topologyFilename } from '../plugins/x-kb-sync/lib/repo-id.mjs';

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

test('repo-id：topologyFilename → kb-topology.gh-<id>.yaml（gh- provider 前缀·非点开头）', () => {
  assert.equal(topologyFilename('repo-3f9a1c2d'), 'kb-topology.gh-repo-3f9a1c2d.yaml');
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node tests/plugin-sync.test.mjs`
Expected: FAIL — `Cannot find module .../lib/repo-id.mjs`

- [ ] **Step 3: 实现 `lib/repo-id.mjs`**

```js
/**
 * @file repo-id.mjs — 从本仓 remote URL 派生精简 id，拼成 gist 内文件名 kb-topology.gh-<id>.yaml。
 *
 * 收益：远端文件自识别属于哪个仓、防拉错仓、前向兼容「一 gist 多仓」、非点名绕开 GitHub dotfile 坑。
 * git 经注入 runGit 缝，便于确定性测试。
 */
import { spawnSync } from 'node:child_process';
import { basename, resolve } from 'node:path';
import { sha256 } from './util.mjs';

/** 归一 ssh/https 等 remote URL 到 `host/path`（小写、无协议/无 git@/无尾 .git/无尾斜杠）。 */
export function normalizeRepoUrl(url) {
  let s = String(url).trim();
  s = s.replace(/^ssh:\/\//, '').replace(/^https?:\/\//, '').replace(/^git:\/\//, '');
  s = s.replace(/^git@/, '');
  s = s.replace(/^([^/:]+):/, '$1/'); // scp 式 host:path → host/path
  s = s.replace(/\.git$/, '').replace(/\/+$/, '');
  return s.toLowerCase();
}

/** slug = 末段仓名清洗成 [a-z0-9-]。 */
function slugify(s) {
  const seg = s.split('/').filter(Boolean).pop() || 'repo';
  return seg.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'repo';
}

/** 默认 git 缝：读 origin remote URL。 */
function defaultRunGit(args, cwd) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf-8' });
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

/**
 * @param {{ cwd: string, runGit?: Function }} ctx
 * @returns {{ id: string, slug: string, url: string|null, source: 'remote'|'path' }}
 */
export function deriveRepoId({ cwd, runGit }) {
  const run = runGit ?? ((args) => defaultRunGit(args, cwd));
  const r = run(['config', '--get', 'remote.origin.url'], cwd);
  const raw = r.status === 0 ? (r.stdout || '').trim() : '';
  if (raw) {
    const url = normalizeRepoUrl(raw);
    const slug = slugify(url);
    return { id: `${slug}-${sha256(url).slice(0, 8)}`, slug, url, source: 'remote' };
  }
  // 回退：无 origin → 机器本地的 path 派生（换机不保证同 id，文档明示）。
  const root = resolve(cwd);
  const slug = slugify(basename(root));
  return { id: `${slug}-${sha256(root).slice(0, 8)}`, slug, url: null, source: 'path' };
}

/** @param {string} repoId @returns {string} gist 内文件名 */
export function topologyFilename(repoId) {
  return `kb-topology.gh-${repoId}.yaml`; // gh- = provider 标签（gist），未来他家后端换前缀
}
```

- [ ] **Step 4: 跑测试确认通过 + Commit**

Run: `node tests/plugin-sync.test.mjs` → PASS

```bash
git add plugins/x-kb-sync/lib/repo-id.mjs tests/plugin-sync.test.mjs
git commit -m "feat(plugin-sync): repo-id（repo-url 派生精简 id → gist 文件名）"
```

---

## Task 7: `lib/materialize.mjs`（冲突物化 + 外挂调用）

**Files:**
- Create: `plugins/x-kb-sync/lib/materialize.mjs`
- Test: `tests/plugin-sync.test.mjs`（追加）

- [ ] **Step 1: 追加失败测试**

```js
import { materializeConflict, runAnalyzeCmd } from '../plugins/x-kb-sync/lib/materialize.mjs';

test('materialize：写 .remote / .base（有 base）兄弟文件，返回路径', () => {
  const d = mkdtempSync(join(tmpdir(), 'kbsync-mat-'));
  try {
    const topoPath = join(d, '.kb-topology.yaml');
    writeFileSync(topoPath, 'LOCAL');
    const f = materializeConflict({ topoPath, localBytes: 'LOCAL', remoteBytes: 'REMOTE', baseBytes: Buffer.from('BASE') });
    assert.equal(f.local, topoPath);
    assert.equal(rf(f.remote, 'utf-8'), 'REMOTE');
    assert.equal(rf(f.base, 'utf-8'), 'BASE');
    assert.equal(f.remote, topoPath + '.remote');
    assert.equal(f.base, topoPath + '.base');
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('materialize：无 base 缓存 → base=null，不产 .base', () => {
  const d = mkdtempSync(join(tmpdir(), 'kbsync-mat2-'));
  try {
    const topoPath = join(d, '.kb-topology.yaml');
    writeFileSync(topoPath, 'LOCAL');
    const f = materializeConflict({ topoPath, localBytes: 'LOCAL', remoteBytes: 'REMOTE', baseBytes: null });
    assert.equal(f.base, null);
    assert.equal(existsSync(topoPath + '.base'), false);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('runAnalyzeCmd：spawn 收到位置参 <local> <remote> [<base>] + 环境变量', () => {
  let seen = null;
  const files = { local: '/L', remote: '/R', base: '/B' };
  runAnalyzeCmd('mytool', { topoPath: '/T', files, spawn: (cmd, args, opts) => { seen = { cmd, args, opts }; return { status: 0 }; } });
  assert.equal(seen.cmd, 'mytool');
  assert.deepEqual(seen.args, ['/L', '/R', '/B']);
  assert.equal(seen.opts.env.X_KB_SYNC_LOCAL, '/L');
  assert.equal(seen.opts.env.X_KB_SYNC_REMOTE, '/R');
  assert.equal(seen.opts.env.X_KB_SYNC_BASE, '/B');
  assert.equal(seen.opts.env.X_KB_SYNC_TOPOLOGY, '/T');
  assert.equal(seen.opts.stdio, 'inherit');
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node tests/plugin-sync.test.mjs`
Expected: FAIL — `Cannot find module .../lib/materialize.mjs`

- [ ] **Step 3: 实现 `lib/materialize.mjs`**

```js
/**
 * @file materialize.mjs — 冲突物化：把 local/remote/base 落成可见兄弟文件，供任意外挂分析；
 *   可选 --analyze <cmd> 把三份路径交给外部工具。
 */
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

/**
 * @param {{ topoPath: string, localBytes: string|Buffer, remoteBytes: string|Buffer, baseBytes: Buffer|null }} a
 * @returns {{ local: string, remote: string, base: string|null }}
 */
export function materializeConflict({ topoPath, localBytes, remoteBytes, baseBytes }) {
  const remote = topoPath + '.remote';
  writeFileSync(remote, remoteBytes);
  let base = null;
  if (baseBytes != null) {
    base = topoPath + '.base';
    writeFileSync(base, baseBytes);
  }
  // local 就是原封不动的工作文件；localBytes 已在其中，不重写。
  return { local: topoPath, remote, base };
}

/**
 * 把冲突三文件交给外部分析/合并工具：位置参 <local> <remote> [<base>] + 环境变量（避入参序歧义）。
 * @param {string} cmd
 * @param {{ topoPath: string, files: { local, remote, base:string|null }, spawn?: Function }} opts
 */
export function runAnalyzeCmd(cmd, { topoPath, files, spawn = spawnSync }) {
  const args = [files.local, files.remote];
  if (files.base) args.push(files.base);
  spawn(cmd, args, {
    stdio: 'inherit',
    env: {
      ...process.env,
      X_KB_SYNC_TOPOLOGY: topoPath,
      X_KB_SYNC_LOCAL: files.local,
      X_KB_SYNC_REMOTE: files.remote,
      X_KB_SYNC_BASE: files.base ?? '',
    },
  });
}
```

- [ ] **Step 4: 跑测试确认通过 + Commit**

Run: `node tests/plugin-sync.test.mjs` → PASS

```bash
git add plugins/x-kb-sync/lib/materialize.mjs tests/plugin-sync.test.mjs
git commit -m "feat(plugin-sync): materialize（冲突物化 + --analyze 外挂钩子）"
```

---

## Task 8: `lib/commands/status.mjs`

**Files:**
- Create: `plugins/x-kb-sync/lib/commands/status.mjs`
- Test: `tests/plugin-sync.test.mjs`（追加）

- [ ] **Step 1: 追加失败测试**

```js
import { runStatus } from '../plugins/x-kb-sync/lib/commands/status.mjs';

test('status：未关联 → not-linked，exit 0', () => {
  const d = mkdtempSync(join(tmpdir(), 'kbsync-status-'));
  try {
    writeFileSync(join(d, '.kb-topology.yaml'), 'L');
    const provider = { describe: () => { throw new Error('should not call'); } };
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
    const provider = { pull: () => ({ content: 'SAME', filename: 'kb-topology.yaml', updatedAt: 't' }), webUrl: () => 'u' };
    const r = runStatus({ topoDir: d, topoPath, provider, json: true });
    assert.equal(r.json.verdict, 'in-sync');
    assert.equal(r.json.gist_id, 'g1');
  } finally { rmSync(d, { recursive: true, force: true }); }
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node tests/plugin-sync.test.mjs`
Expected: FAIL — `Cannot find module .../commands/status.mjs`

- [ ] **Step 3: 实现 `lib/commands/status.mjs`**

```js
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
```

- [ ] **Step 4: 跑测试确认通过 + Commit**

Run: `node tests/plugin-sync.test.mjs` → PASS

```bash
git add plugins/x-kb-sync/lib/commands/status.mjs tests/plugin-sync.test.mjs
git commit -m "feat(plugin-sync): status 命令（复用 analyze）"
```

---

## Task 9: `lib/commands/push.mjs`

**Files:**
- Create: `plugins/x-kb-sync/lib/commands/push.mjs`
- Test: `tests/plugin-sync.test.mjs`（追加）

- [ ] **Step 1: 追加失败测试**

```js
import { runPush } from '../plugins/x-kb-sync/lib/commands/push.mjs';

const fixedNow = () => '2026-07-16T00:00:00Z';

test('push：首推（无 state）→ create，写 state + base 缓存，exit 0', () => {
  const d = mkdtempSync(join(tmpdir(), 'kbsync-push-'));
  try {
    const topoPath = join(d, '.kb-topology.yaml');
    writeFileSync(topoPath, 'HELLO');
    let created = null;
    const provider = { pull: () => ({ missing: true }), push: (a) => { created = a; return { id: 'g1', url: 'https://gist.github.com/u/g1', filename: 'kb-topology.yaml', updatedAt: 't' }; } };
    const r = runPush({ topoDir: d, topoPath, provider, force: false, analyzeCmd: null, now: fixedNow, json: true });
    assert.equal(r.exitCode, 0);
    assert.equal(created.gistId, null);
    const st = readState(d);
    assert.equal(st.gist_id, 'g1');
    assert.equal(st.base_hash, sha256('HELLO'));
    assert.equal(readBaseCache(d).toString(), 'HELLO');
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('push：in-sync → no-op（不调 provider.push）', () => {
  const d = mkdtempSync(join(tmpdir(), 'kbsync-push2-'));
  try {
    const topoPath = join(d, '.kb-topology.yaml');
    writeFileSync(topoPath, 'SAME');
    writeState(d, { provider: 'gist', gist_id: 'g1', remote_filename: 'kb-topology.yaml', base_hash: sha256('SAME') });
    let pushed = false;
    const provider = { pull: () => ({ content: 'SAME', filename: 'kb-topology.yaml', updatedAt: 't' }), push: () => { pushed = true; } };
    const r = runPush({ topoDir: d, topoPath, provider, force: false, analyzeCmd: null, now: fixedNow, json: true });
    assert.equal(r.exitCode, 0);
    assert.equal(r.json.verdict, 'in-sync');
    assert.equal(pushed, false);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('push：remote-ahead 无 force → 冲突 exit 3，物化 .remote，json 契约', () => {
  const d = mkdtempSync(join(tmpdir(), 'kbsync-push3-'));
  try {
    const topoPath = join(d, '.kb-topology.yaml');
    writeFileSync(topoPath, 'BASECONTENT'); // 本地==base（未改）
    writeState(d, { provider: 'gist', gist_id: 'g1', remote_filename: 'kb-topology.yaml', base_hash: sha256('BASECONTENT') });
    writeBaseCache(d, Buffer.from('BASECONTENT'));
    const provider = { pull: () => ({ content: 'REMOTECHANGED', filename: 'kb-topology.yaml', updatedAt: 't' }), push: () => { throw new Error('should not push'); }, webUrl: () => 'u' };
    const r = runPush({ topoDir: d, topoPath, provider, force: false, analyzeCmd: null, now: fixedNow, json: true });
    assert.equal(r.exitCode, 3);
    assert.equal(r.json.status, 'conflict');
    assert.equal(r.json.verdict, 'remote-ahead');
    assert.equal(rf(topoPath + '.remote', 'utf-8'), 'REMOTECHANGED');
    assert.equal(rf(topoPath + '.base', 'utf-8'), 'BASECONTENT');
    assert.ok(r.json.files.remote.endsWith('.remote'));
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('push：diverged + --force → 覆盖远端（调 provider.push edit），推进 base', () => {
  const d = mkdtempSync(join(tmpdir(), 'kbsync-push4-'));
  try {
    const topoPath = join(d, '.kb-topology.yaml');
    writeFileSync(topoPath, 'LOCALNEW');
    writeState(d, { provider: 'gist', gist_id: 'g1', remote_filename: 'kb-topology.yaml', base_hash: sha256('OLDBASE') });
    let pushed = null;
    const provider = { pull: () => ({ content: 'REMOTENEW', filename: 'kb-topology.yaml', updatedAt: 't' }), push: (a) => { pushed = a; return { id: 'g1', url: 'u', filename: 'kb-topology.yaml', updatedAt: 't2' }; }, webUrl: () => 'u' };
    const r = runPush({ topoDir: d, topoPath, provider, force: true, analyzeCmd: null, now: fixedNow, json: true });
    assert.equal(r.exitCode, 0);
    assert.equal(pushed.gistId, 'g1');
    assert.equal(readState(d).base_hash, sha256('LOCALNEW'));
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('push：本地文件缺失 → exit 1', () => {
  const d = mkdtempSync(join(tmpdir(), 'kbsync-push5-'));
  try {
    const provider = { pull: () => ({ missing: true }), push: () => { throw new Error('no'); } };
    const r = runPush({ topoDir: d, topoPath: join(d, '.kb-topology.yaml'), provider, force: false, analyzeCmd: null, now: fixedNow, json: true });
    assert.equal(r.exitCode, 1);
  } finally { rmSync(d, { recursive: true, force: true }); }
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node tests/plugin-sync.test.mjs`
Expected: FAIL — `Cannot find module .../commands/push.mjs`

- [ ] **Step 3: 实现 `lib/commands/push.mjs`**

```js
/**
 * @file push.mjs — 上传本地拓扑到 gist：三方分析 → create/push/noop/conflict。
 */
import { existsSync, readFileSync } from 'node:fs';
import { analyze, decidePush } from '../conflict.mjs';
import { materializeConflict, runAnalyzeCmd } from '../materialize.mjs';
import { readBaseCache, readState, writeBaseCache, writeState } from '../state.mjs';
import { sha256 } from '../util.mjs';

const DEFAULT_FILENAME = 'kb-topology.yaml';

/**
 * @param {{ topoDir, topoPath, provider, force, analyzeCmd, now, json, defaultFilename?, repoId?, repoUrl? }} deps
 *   defaultFilename —— bin 由 repo-id 算出的 kb-topology.gh-<id>.yaml（缺省回退 DEFAULT_FILENAME）；repoId/repoUrl 写进 state。
 * @returns {{ exitCode, json, lines }}
 */
export function runPush({ topoDir, topoPath, provider, force, analyzeCmd, now, json, defaultFilename, repoId, repoUrl }) {
  if (!existsSync(topoPath)) {
    return { exitCode: 1, json: { error: 'topology-missing', path: topoPath }, lines: [`本地拓扑不存在: ${topoPath}`] };
  }
  const localBytes = readFileSync(topoPath);
  const localHash = sha256(localBytes);
  const state = readState(topoDir) ?? {};
  const gistId = state.gist_id ?? null;
  const filename = state.remote_filename ?? defaultFilename ?? DEFAULT_FILENAME;

  const remote = gistId ? provider.pull({ gistId, filename }) : { missing: true };
  const remoteHash = remote.missing ? null : sha256(remote.content);
  const verdict = analyze({ base: state.base_hash ?? null, local: localHash, remote: remoteHash });
  const action = decidePush(verdict, force);

  if (action === 'noop') {
    return { exitCode: 0, json: { status: 'ok', action: 'noop', verdict }, lines: [`已同步（${verdict}），无需 push`] };
  }
  if (action === 'conflict') {
    const files = materializeConflict({ topoPath, localBytes, remoteBytes: remote.content ?? '', baseBytes: readBaseCache(topoDir) });
    if (analyzeCmd) runAnalyzeCmd(analyzeCmd, { topoPath, files });
    const out = {
      status: 'conflict', verdict, provider: 'gist', gist_id: gistId,
      files, hashes: { local: localHash, remote: remoteHash, base: state.base_hash ?? null },
      hint: `远端领先/双改。--force 覆盖远端（gist 有 revision 可回退），或用工具分析 ${files.remote} 后再 push`,
    };
    return { exitCode: 3, json: out, lines: [`冲突（${verdict}）`, `  本地=${files.local}`, `  远端=${files.remote}`, ...(files.base ? [`  祖先=${files.base}`] : []), `  → --force 覆盖远端，或分析后重推`] };
  }
  // create / push
  const res = provider.push({ content: localBytes, filename, gistId: action === 'create' ? null : gistId });
  writeState(topoDir, {
    provider: 'gist', gist_id: res.id, remote_filename: res.filename,
    repo_id: repoId ?? state.repo_id ?? null, repo_url: repoUrl ?? state.repo_url ?? null,
    base_hash: localHash, base_synced_at: now(), remote_updated_at: res.updatedAt ?? now(),
  });
  writeBaseCache(topoDir, localBytes);
  return { exitCode: 0, json: { status: 'ok', action, verdict, gist_id: res.id, url: res.url }, lines: [`已 ${action === 'create' ? '创建' : '更新'} gist: ${res.url}`] };
}
```

- [ ] **Step 4: 跑测试确认通过 + Commit**

Run: `node tests/plugin-sync.test.mjs` → PASS

```bash
git add plugins/x-kb-sync/lib/commands/push.mjs tests/plugin-sync.test.mjs
git commit -m "feat(plugin-sync): push 命令（三方分析 → create/push/noop/conflict）"
```

---

## Task 10: `lib/commands/pull.mjs`

**Files:**
- Create: `plugins/x-kb-sync/lib/commands/pull.mjs`
- Test: `tests/plugin-sync.test.mjs`（追加）

- [ ] **Step 1: 追加失败测试**

```js
import { runPull } from '../plugins/x-kb-sync/lib/commands/pull.mjs';

const okValidate = () => ({ status: 0, stderr: '' });

test('pull：remote-ahead → 备份本地 + 原子覆盖 + validate，推进 base', () => {
  const d = mkdtempSync(join(tmpdir(), 'kbsync-pull-'));
  try {
    const topoPath = join(d, '.kb-topology.yaml');
    writeFileSync(topoPath, 'OLDLOCAL'); // == base（本地未改）
    writeState(d, { provider: 'gist', gist_id: 'g1', remote_filename: 'kb-topology.yaml', base_hash: sha256('OLDLOCAL') });
    const provider = { pull: () => ({ content: 'NEWREMOTE', filename: 'kb-topology.yaml', updatedAt: 't' }), webUrl: () => 'u' };
    const r = runPull({ topoDir: d, topoPath, provider, gistArg: null, force: false, analyzeCmd: null, validate: okValidate, now: () => 't', json: true });
    assert.equal(r.exitCode, 0);
    assert.equal(rf(topoPath, 'utf-8'), 'NEWREMOTE');
    assert.equal(rf(topoPath + '.bak', 'utf-8'), 'OLDLOCAL', '覆盖前备份');
    assert.equal(readState(d).base_hash, sha256('NEWREMOTE'));
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('pull：无 id 且无 state → exit 1', () => {
  const d = mkdtempSync(join(tmpdir(), 'kbsync-pull2-'));
  try {
    const provider = { pull: () => { throw new Error('no'); } };
    const r = runPull({ topoDir: d, topoPath: join(d, '.kb-topology.yaml'), provider, gistArg: null, force: false, analyzeCmd: null, validate: okValidate, now: () => 't', json: true });
    assert.equal(r.exitCode, 1);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('pull：local-ahead 无 force → 冲突 exit 3，不覆盖本地', () => {
  const d = mkdtempSync(join(tmpdir(), 'kbsync-pull3-'));
  try {
    const topoPath = join(d, '.kb-topology.yaml');
    writeFileSync(topoPath, 'LOCALCHANGED');
    writeState(d, { provider: 'gist', gist_id: 'g1', remote_filename: 'kb-topology.yaml', base_hash: sha256('BASE') });
    const provider = { pull: () => ({ content: 'BASE', filename: 'kb-topology.yaml', updatedAt: 't' }), webUrl: () => 'u' }; // 远端==base（未改）
    const r = runPull({ topoDir: d, topoPath, provider, gistArg: null, force: false, analyzeCmd: null, validate: okValidate, now: () => 't', json: true });
    assert.equal(r.exitCode, 3);
    assert.equal(r.json.verdict, 'local-ahead');
    assert.equal(rf(topoPath, 'utf-8'), 'LOCALCHANGED', '冲突不覆盖本地');
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('pull：validate 失败 → exit 非0，.bak 完好', () => {
  const d = mkdtempSync(join(tmpdir(), 'kbsync-pull4-'));
  try {
    const topoPath = join(d, '.kb-topology.yaml');
    writeFileSync(topoPath, 'OLDLOCAL');
    writeState(d, { provider: 'gist', gist_id: 'g1', remote_filename: 'kb-topology.yaml', base_hash: sha256('OLDLOCAL') });
    const provider = { pull: () => ({ content: 'BADYAML', filename: 'kb-topology.yaml', updatedAt: 't' }), webUrl: () => 'u' };
    const failValidate = () => ({ status: 1, stderr: 'schema error' });
    const r = runPull({ topoDir: d, topoPath, provider, gistArg: null, force: false, analyzeCmd: null, validate: failValidate, now: () => 't', json: true });
    assert.notEqual(r.exitCode, 0);
    assert.equal(rf(topoPath + '.bak', 'utf-8'), 'OLDLOCAL');
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('pull：gistArg 与 state 记录不一致且无 force → 拒绝 exit 1', () => {
  const d = mkdtempSync(join(tmpdir(), 'kbsync-pull5-'));
  try {
    const topoPath = join(d, '.kb-topology.yaml');
    writeFileSync(topoPath, 'L');
    writeState(d, { provider: 'gist', gist_id: 'g1', remote_filename: 'kb-topology.yaml', base_hash: sha256('L') });
    const provider = { pull: () => { throw new Error('should not pull'); } };
    const r = runPull({ topoDir: d, topoPath, provider, gistArg: 'gDIFFERENT', force: false, analyzeCmd: null, validate: okValidate, now: () => 't', json: true });
    assert.equal(r.exitCode, 1);
    assert.match(r.lines.join(' '), /不一致|--force/);
  } finally { rmSync(d, { recursive: true, force: true }); }
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node tests/plugin-sync.test.mjs`
Expected: FAIL — `Cannot find module .../commands/pull.mjs`

- [ ] **Step 3: 实现 `lib/commands/pull.mjs`**

```js
/**
 * @file pull.mjs — 从 gist 拉取覆盖本地：解析 id → 三方分析 → 备份+原子写+validate。
 */
import { existsSync, readFileSync } from 'node:fs';
import { analyze, decidePull } from '../conflict.mjs';
import { materializeConflict, runAnalyzeCmd } from '../materialize.mjs';
import { readBaseCache, readState, writeBaseCache, writeState } from '../state.mjs';
import { backupFile, sha256, writeFileAtomic } from '../util.mjs';

const DEFAULT_FILENAME = 'kb-topology.yaml';

/** 解析 gist id：URL 取末段；裸 id 原样。 */
function parseGistId(arg) { return arg.includes('/') ? arg.split('/').filter(Boolean).pop() : arg; }

/**
 * @param {{ topoDir, topoPath, provider, gistArg, force, analyzeCmd, validate, now, json, defaultFilename?, repoId?, repoUrl? }} deps
 *   validate(): { status:number, stderr:string } —— 注入的 `x-kb validate` 缝；defaultFilename/repoId/repoUrl 同 push。
 * @returns {{ exitCode, json, lines }}
 */
export function runPull({ topoDir, topoPath, provider, gistArg, force, analyzeCmd, validate, now, json, defaultFilename, repoId, repoUrl }) {
  const state = readState(topoDir) ?? {};
  const argId = gistArg ? parseGistId(gistArg) : null;
  const gistId = argId ?? state.gist_id ?? null;
  if (!gistId) {
    return { exitCode: 1, json: { error: 'no-gist-id' }, lines: ['缺 gist id：给 `x-kb sync pull <id|url>` 或先 push 建立关联'] };
  }
  if (argId && state.gist_id && argId !== state.gist_id && !force) {
    return { exitCode: 1, json: { error: 'gist-id-mismatch', arg: argId, recorded: state.gist_id }, lines: [`参数 gist(${argId}) 与已关联(${state.gist_id})不一致；确认请加 --force`] };
  }
  const filename = state.remote_filename ?? defaultFilename ?? DEFAULT_FILENAME;
  const remote = provider.pull({ gistId, filename });
  const remoteHash = sha256(remote.content);
  const localExists = existsSync(topoPath);
  const localBytes = localExists ? readFileSync(topoPath) : null;
  const localHash = localExists ? sha256(localBytes) : null;

  const verdict = analyze({ base: state.base_hash ?? null, local: localHash, remote: remoteHash });
  const action = decidePull(verdict, force);

  if (action === 'noop') {
    return { exitCode: 0, json: { status: 'ok', action: 'noop', verdict }, lines: [`已同步（${verdict}），无需 pull`] };
  }
  if (action === 'error') {
    return { exitCode: 1, json: { status: 'error', verdict }, lines: [`无可拉内容（${verdict}）`] };
  }
  if (action === 'conflict') {
    const files = materializeConflict({ topoPath, localBytes: localBytes ?? '', remoteBytes: remote.content, baseBytes: readBaseCache(topoDir) });
    if (analyzeCmd) runAnalyzeCmd(analyzeCmd, { topoPath, files });
    const out = {
      status: 'conflict', verdict, provider: 'gist', gist_id: gistId,
      files, hashes: { local: localHash, remote: remoteHash, base: state.base_hash ?? null },
      hint: `本地领先/双改。--force 覆盖本地（先写 .bak），或用工具分析 ${files.remote} 后再定`,
    };
    return { exitCode: 3, json: out, lines: [`冲突（${verdict}）`, `  本地=${files.local}`, `  远端=${files.remote}`, ...(files.base ? [`  祖先=${files.base}`] : []), `  → --force 覆盖本地，或分析后再定`] };
  }
  // pull：备份 → 原子写 → validate
  const bak = backupFile(topoPath);
  writeFileAtomic(topoPath, remote.content);
  const v = validate();
  if (v.status !== 0) {
    return { exitCode: v.status || 1, json: { status: 'validate-failed', stderr: v.stderr, backup: bak }, lines: [`⚠ 拉下来的拓扑未通过 x-kb validate：`, v.stderr, bak ? `  原文件已备份: ${bak}` : ''] };
  }
  writeState(topoDir, {
    provider: 'gist', gist_id: gistId, remote_filename: remote.filename ?? filename,
    repo_id: repoId ?? state.repo_id ?? null, repo_url: repoUrl ?? state.repo_url ?? null,
    base_hash: remoteHash, base_synced_at: now(), remote_updated_at: remote.updatedAt,
  });
  writeBaseCache(topoDir, remote.content);
  return { exitCode: 0, json: { status: 'ok', action: 'pull', verdict, gist_id: gistId, backup: bak }, lines: [`已从 gist 拉取覆盖本地${bak ? `（原文件备份 ${bak}）` : ''}`] };
}
```

- [ ] **Step 4: 跑测试确认通过 + Commit**

Run: `node tests/plugin-sync.test.mjs` → PASS

```bash
git add plugins/x-kb-sync/lib/commands/pull.mjs tests/plugin-sync.test.mjs
git commit -m "feat(plugin-sync): pull 命令（分析 → 备份+原子写+validate / 冲突）"
```

---

## Task 11: `lib/commands/open.mjs` + `unlink.mjs`

**Files:**
- Create: `plugins/x-kb-sync/lib/commands/open.mjs`
- Create: `plugins/x-kb-sync/lib/commands/unlink.mjs`
- Test: `tests/plugin-sync.test.mjs`（追加）

- [ ] **Step 1: 追加失败测试**

```js
import { runOpen } from '../plugins/x-kb-sync/lib/commands/open.mjs';
import { runUnlink } from '../plugins/x-kb-sync/lib/commands/unlink.mjs';

test('open：已关联 → 调 gh gist view --web，exit 0', () => {
  const d = mkdtempSync(join(tmpdir(), 'kbsync-open-'));
  try {
    writeState(d, { provider: 'gist', gist_id: 'g1', remote_filename: 'kb-topology.yaml' });
    let seen = null;
    const provider = { webUrl: () => 'https://gist.github.com/g1' };
    const runGh = (args) => { seen = args; return { status: 0, stdout: '', stderr: '', error: null }; };
    const r = runOpen({ topoDir: d, provider, runGh, json: false });
    assert.equal(r.exitCode, 0);
    assert.match(seen.join(' '), /gist view g1 --web/);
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
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node tests/plugin-sync.test.mjs`
Expected: FAIL — `Cannot find module .../commands/open.mjs`

- [ ] **Step 3: 实现 `lib/commands/open.mjs`**

```js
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
```

- [ ] **Step 4: 实现 `lib/commands/unlink.mjs`**

```js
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
```

- [ ] **Step 5: 跑测试确认通过 + Commit**

Run: `node tests/plugin-sync.test.mjs` → PASS

```bash
git add plugins/x-kb-sync/lib/commands/open.mjs plugins/x-kb-sync/lib/commands/unlink.mjs tests/plugin-sync.test.mjs
git commit -m "feat(plugin-sync): open / unlink 命令"
```

---

## Task 12: bin 分发接线 + 经宿主 e2e 冒烟

**Files:**
- Modify: `plugins/x-kb-sync/bin/x-kb-sync.mjs`（把占位换成真分发）
- Test: `tests/plugin-sync.test.mjs`（追加 e2e）

- [ ] **Step 1: 追加失败测试**（e2e：注入假 gh 到 PATH，经 bin 真跑 push/status；再经宿主分发）

```js
import { chmodSync, mkdirSync as mkd, symlinkSync } from 'node:fs';

if (process.platform !== 'win32') {
  // 造一个假 gh：create 回 URL、api 回 JSON、edit 成功
  const mkFakeGh = (work) => {
    const bin = join(work, 'bin');
    mkd(bin, { recursive: true });
    const gh = join(bin, 'gh');
    writeFileSync(gh, `#!/usr/bin/env node
const a = process.argv.slice(2);
if (a[0]==='gist' && a[1]==='create') { console.log('https://gist.github.com/u/fakeid'); process.exit(0); }
if (a[0]==='gist' && a[1]==='edit') { process.exit(0); }
if (a[0]==='api') { console.log(JSON.stringify({ updated_at:'t', html_url:'https://gist.github.com/u/fakeid', files:{ 'kb-topology.yaml':{ content:'REMOTE' } } })); process.exit(0); }
process.exit(0);
`, 'utf-8');
    chmodSync(gh, 0o755);
    return bin;
  };

  test('e2e：x-kb-sync push（首推）→ 建 state + exit 0，gh create 被调', () => {
    const work = mkdtempSync(join(tmpdir(), 'kbsync-e2e-'));
    try {
      mkd(join(work, '.git'), { recursive: true });
      writeFileSync(join(work, '.kb-topology.yaml'), 'LOCAL');
      const ghBin = mkFakeGh(work);
      const r = spawnSync(process.execPath, [pluginBin, 'push', '--json'], {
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
}
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node tests/plugin-sync.test.mjs`
Expected: FAIL — push 未接线（占位 exit 2 / 无 JSON）

- [ ] **Step 3: 接线 bin**（替换 Task 1 里 `// 子命令分发在 Task 12 接入` 占位段及其后的两行）

```js
import { spawnSync } from 'node:child_process';
import { locateTopology } from '../lib/locate.mjs';
import { runGh, GhError } from '../lib/gh.mjs';
import { getProvider } from '../lib/providers/index.mjs';
import { deriveRepoId, topologyFilename } from '../lib/repo-id.mjs';
import { runPush } from '../lib/commands/push.mjs';
import { runPull } from '../lib/commands/pull.mjs';
import { runStatus } from '../lib/commands/status.mjs';
import { runOpen } from '../lib/commands/open.mjs';
import { runUnlink } from '../lib/commands/unlink.mjs';

// —— flag 解析（极简，够用）——
const rest = argv.slice(1);
const has = (f) => rest.includes(f);
const valOf = (f) => { const i = rest.indexOf(f); return i >= 0 ? rest[i + 1] : null; };
const json = has('--json');
const force = has('--force');
const analyzeCmd = valOf('--analyze');
const positional = rest.filter((a, i) => !a.startsWith('-') && rest[i - 1] !== '--analyze');

const { dir: topoDir, path: topoPath } = locateTopology({ env: process.env, cwd: process.cwd() });
const provider = getProvider('gist', { runGh });
// repo-url 派生精简 id → gist 内文件名（默认，首推时落 state；之后以 state.remote_filename 为准）。
const { id: repoId, url: repoUrl } = deriveRepoId({ cwd: process.cwd() });
const defaultFilename = topologyFilename(repoId);
const now = () => new Date().toISOString();
// x-kb validate 缝：继承 cwd/env（内置动词，不受递归哨兵限制）。
const validate = () => {
  const r = spawnSync('x-kb', ['validate'], { encoding: 'utf-8', cwd: process.cwd(), env: process.env });
  return { status: r.error ? 1 : (r.status ?? 1), stderr: (r.stderr ?? '') + (r.error ? String(r.error.message) : '') };
};

function emit(result) {
  if (json) process.stdout.write(JSON.stringify(result.json) + '\n');
  else for (const l of result.lines) { if (l) process.stdout.write(l + '\n'); }
  process.exit(result.exitCode);
}

try {
  switch (sub) {
    case 'push':   emit(runPush({ topoDir, topoPath, provider, force, analyzeCmd, now, json, defaultFilename, repoId, repoUrl })); break;
    case 'pull':   emit(runPull({ topoDir, topoPath, provider, gistArg: positional[0] ?? null, force, analyzeCmd, validate, now, json, defaultFilename, repoId, repoUrl })); break;
    case 'status': emit(runStatus({ topoDir, topoPath, provider, json })); break;
    case 'open':   emit(runOpen({ topoDir, provider, runGh, json })); break;
    case 'unlink': emit(runUnlink({ topoDir, json })); break;
    default:
      process.stderr.write(`未知 sync 子命令: ${sub}\n${HELP}`);
      process.exit(2);
  }
} catch (e) {
  if (e instanceof GhError) {
    if (e.stderr) process.stderr.write(e.stderr.endsWith('\n') ? e.stderr : e.stderr + '\n');
    process.stderr.write('（如未登录: gh auth login）\n');
    process.exit(e.status || 1);
  }
  process.stderr.write(`x-kb sync 失败: ${e.message}\n`);
  process.exit(1);
}
```

> 注：删除 Task 1 占位的 `process.stderr.write('未知 sync 子命令...')` + `process.exit(2)` 两行（被上面的 switch default 取代）。`sub`/`HELP`/`argv` 沿用 Task 1 已声明的常量。

- [ ] **Step 4: 跑测试确认通过**

Run: `node tests/plugin-sync.test.mjs`
Expected: PASS（含 e2e）

- [ ] **Step 5: Commit**

```bash
git add plugins/x-kb-sync/bin/x-kb-sync.mjs tests/plugin-sync.test.mjs
git commit -m "feat(plugin-sync): bin 分发接线（push/pull/status/open/unlink）+ 经宿主 e2e"
```

---

## Task 13: gitignore + README + 用户指南

**Files:**
- Modify: `.gitignore`（自仓忽略 sync 工作文件）
- Create: `plugins/x-kb-sync/README.md`
- Create: `docs/guide/cli/sync-plugin.md`（用户指南）

- [ ] **Step 1: 追加 .gitignore**（在 `.kb-topology.yaml` 相关行附近）

```gitignore
# x-kb-sync 工作文件（机器态 + 冲突物化 + 备份）
.kb-sync/
.kb-topology.yaml.bak
.kb-topology.yaml.remote
.kb-topology.yaml.base
```

- [ ] **Step 2: 校验 ignore 生效**

Run: `git check-ignore .kb-sync/state.json .kb-topology.yaml.bak .kb-topology.yaml.remote`
Expected: 三行都被列出（= 已忽略）

- [ ] **Step 3: 写 `plugins/x-kb-sync/README.md`**

内容要点（照 `plugins/x-kb-version/README.md` 风格）：
- 一句话 + 安装（`cd plugins/x-kb-sync && npm link` 挂 PATH；需 `gh` 且 `gh auth login`）。
- 五个子命令用法与示例（push/pull/status/open/unlink，`--force`/`--analyze`/`--json`）。
- 冲突模型：三方分析五态表 + `--force` 方向与保底（gist revision / `.bak`）+ 冲突物化文件（`.remote`/`.base`）与退出码 `3`。
- **gist 文件名 = `kb-topology.gh-<repoId>.yaml`**：`gh-`=provider 标签，`<repoId>` 由 repo-url 派生（自识别属于哪个仓 / 防拉错仓 / 一 gist 多仓前向兼容）；无 remote 的仓 id 是机器本地的、跨机 pull 需显式给 `<gist-id|url>`。
- **隐私告示**：private gist 不加密，别放密钥。
- 与内部「sync 标记」无关（不同轴）。

- [ ] **Step 4: 写 `docs/guide/cli/sync-plugin.md`**

面向用户：装法、认证、五命令、冲突处理三条路（--force / 手改后 push / `--analyze <tool>` 交外挂）、退出码表、隐私与 dotfile-in-gist 注意。交叉链接到 `docs/design/2026-07-16-cli-sync-plugin.md` 与外部子命令插件指南。

- [ ] **Step 5: Commit**

```bash
git add .gitignore plugins/x-kb-sync/README.md docs/guide/cli/sync-plugin.md
git commit -m "docs(plugin-sync): gitignore 工作文件 + 插件 README + 用户指南"
```

---

## Task 14: 真机核定 + 全绿收口

**Files:**
- 视核定结果可能微调：`plugins/x-kb-sync/lib/providers/gist.mjs`

- [ ] **Step 1: 真机核定 gh 语义**（需本机 `gh` 已登录；若无则跳过并在 PR 描述标注"gist 真连未核"）

Run（在临时目录）：
```bash
tmp=$(mktemp -d); printf 'k: v\n' > "$tmp/.kb-topology.yaml"
gh gist create --filename kb-topology.yaml - < "$tmp/.kb-topology.yaml"   # 记下返回 URL 与实际文件名
# 用返回的 <id> 核定 edit-from-stdin 与 api 取 content：
printf 'k: v2\n' | gh gist edit <id> --filename kb-topology.yaml -
gh api gists/<id> --jq '.files | keys[]'                                   # 确认文件名未被改写
gh gist delete <id> --yes                                                  # 清理
```
Expected: 文件名恒为 `kb-topology.yaml`；edit-from-stdin 生效。若 `gh gist edit ... -` 语义与实现不符 → 按真机修 `gist.mjs` 的 edit args（并补/改单测断言）。

- [ ] **Step 2: 若有出入则修正实现并复跑单测**

Run: `node tests/plugin-sync.test.mjs`
Expected: PASS

- [ ] **Step 3: 跑全仓聚合 check**

Run: `pnpm run check`
Expected: 全绿（含新 `test:plugin-sync`）

- [ ] **Step 4: 用 verify 技能真跑一遍端到端**（可选但推荐）

在一个带 `.git` 的临时仓：`x-kb sync push` → `x-kb sync status`（in-sync）→ 改本地 → `push`（local-ahead 快进）→ 另处 `pull <id>` → 造双改 → `push`（应 exit 3 + 物化 `.remote`）→ `--force` 覆盖。

- [ ] **Step 5: Commit（若 Step 2 有改动）**

```bash
git add -A
git commit -m "fix(plugin-sync): 按真机 gh 语义核定 gist provider"
```

---

## Self-Review（写完计划的对账）

**Spec 覆盖：**
- 载体/布局 → Task 1；定位 → Task 3；sidecar+base 缓存 → Task 5；三方冲突分析（五态+决策）→ Task 4，push/pull 消费 → Task 9/10；`--force` 两向+保底 → Task 9/10；冲突物化+退出码 3+`--json` 契约 → Task 7/9/10；`--analyze` 外挂钩子 → Task 7；provider 缝 → Task 6；**repo-url 派生精简 id → gist 文件名 → Task 6b，经 bin defaultFilename 注入 push/pull（Task 12/9/10），state 存 repo_id/repo_url**；gh 认证透传 → Task 6（GhError）+ Task 12（bin catch）；隐私告示 → Task 1（help）+ Task 13；gh gist create/edit 真机语义 tell → Task 6 注 + Task 14；status/open/unlink → Task 8/11；validate 复核 → Task 10；不写 sync 标记（天然，独立进程）→ 无需代码，README 注（Task 13）；测试纳入 check → Task 1 接线 + 各任务追加；worktree 隔离 → 已在 `.worktrees/feat-cli-sync-plugin`。全部有对应任务。
- **命名遮蔽**风险仅文档层（Task 13 README 注），无代码任务——符合设计（低风险、标注即可）。

**占位扫描：** 无 TBD/TODO；每个代码步给了完整代码；Task 13 Step 3/4 README/指南为文档，给了要点清单而非代码（合理）。

**类型一致：** `runPush`/`runPull`/`runStatus`/`runOpen`/`runUnlink` 均返回 `{ exitCode, json, lines }`，bin 的 `emit` 统一消费；provider 方法名 `push/pull/describe/webUrl` 全任务一致；`readState`/`writeState`/`readBaseCache`/`writeBaseCache`/`clearState`/`sidecarDir` 签名跨 Task 5/8/9/10/11 一致；`analyze`/`decidePush`/`decidePull` 返回值与消费端匹配；`materializeConflict` 返回 `{local,remote,base}` 与 push/pull 消费一致。

---

## 执行交接
计划完成，保存于 `docs/plans/2026-07-16-cli-sync-plugin.md`。执行见文首 REQUIRED SUB-SKILL。

---

## 修订 R1：冲突改 git 式三方合并（取代整文件 block）

> 背景：用户要 **git 那种冲突比对**——不重叠改动自动并入，重叠处留 `<<<<<<< ======= >>>>>>>` 标记，像解 `git pull` 冲突那样手工消解。引擎 = `git merge-file`（独立 plumbing，**实测不需 `.git` 仓库**）。原「冲突→物化+block」改为「冲突→`merge`：干净自动应用、冲突留标记退 3」。`--force` 变为「跳过合并、硬覆盖你这侧」。以下改committed 代码，全程 TDD，每步 commit，末尾 `pnpm run check` 全绿。

### 决策映射（新语义）
| verdict | decidePush | decidePull |
|---|---|---|
| in-sync | noop | noop |
| first-push | create | error |
| local-ahead | push | force?pull:**merge** |
| remote-ahead | force?push:**merge** | pull |
| remote-only | (default merge) | pull |
| diverged | force?push:**merge** | force?pull:**merge** |
| first-contact | force?push:**merge** | force?pull:**merge** |
| remote-missing | force?create:**merge** | error |
| empty | (default merge) | error |

**merge 落地**：`threeWayMerge(base 内容, 本地, 远端)` →
- **clean**（0 冲突）：写合并结果到本地（先 `.bak`）→ `validate` → **push**：上传合并结果、base=合并结果；**pull**：base=远端 R、base.yaml=R。
- **conflicts>0**：先 `.bak` → 把带标记的合并结果写本地 → 物化 `.remote`/`.base` + `--analyze` → 退 `3`，**不** validate/上传/推进 base。

### R1-a：新增 `lib/merge.mjs`（TDD）

- [ ] 失败测试（追加 `tests/plugin-sync.test.mjs`）：

```js
import { threeWayMerge } from '../plugins/x-kb-sync/lib/merge.mjs';

test('merge：注入 runGit → 断言 git merge-file -p -L 三标签 的 args，clean=status0', () => {
  let seen = null;
  const runGit = (args) => { seen = args; return { status: 0, stdout: 'MERGED', stderr: '', error: null }; };
  const r = threeWayMerge({ base: 'B', local: 'L', remote: 'R', runGit });
  assert.equal(r.clean, true);
  assert.equal(r.conflicts, 0);
  assert.equal(r.merged, 'MERGED');
  assert.equal(seen[0], 'merge-file');
  assert.ok(seen.includes('-p'));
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
  // 两处改动须隔开足够上下文：相邻单行改动 git 会判重叠冲突。此处改 line2 与 line5。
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
```

- [ ] 实现 `plugins/x-kb-sync/lib/merge.mjs`：

```js
/**
 * @file merge.mjs — git 式三方合并（复用 git merge-file，独立 plumbing，不需 .git 仓库）。
 * 不重叠改动自动并入，重叠处留 <<<<<<< ======= >>>>>>> 标记；退出码=冲突数。runGit 注入缝。
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function defaultRunGit(args) {
  const r = spawnSync('git', args, { encoding: 'utf-8' });
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '', error: r.error ?? null };
}

/**
 * @param {{ base: string|Buffer|null, local: string|Buffer, remote: string|Buffer, runGit?: Function }} a
 * @returns {{ merged: string, conflicts: number, clean: boolean }}
 */
export function threeWayMerge({ base, local, remote, runGit }) {
  const run = runGit ?? defaultRunGit;
  const dir = mkdtempSync(join(tmpdir(), 'kbsync-merge-'));
  try {
    const lp = join(dir, 'local'), bp = join(dir, 'base'), rp = join(dir, 'remote');
    writeFileSync(lp, local);
    writeFileSync(bp, base ?? '');
    writeFileSync(rp, remote);
    const r = run(['merge-file', '-p', '-L', 'LOCAL', '-L', 'BASE', '-L', 'REMOTE', lp, bp, rp]);
    if (r.error) throw new Error(`git merge-file 启动失败: ${r.error.message}（需 git 在 PATH）`);
    if ((r.status == null || r.status < 0) && !r.stdout) throw new Error(`git merge-file 异常: ${r.stderr || 'unknown'}`);
    const conflicts = r.status > 0 ? r.status : 0;
    return { merged: r.stdout, conflicts, clean: conflicts === 0 };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
```

- [ ] 绿 + commit `feat(plugin-sync): merge（git merge-file 三方合并·不需 .git）`

### R1-b：`lib/conflict.mjs` decide 改判 `merge`（TDD）

把 `decidePush`/`decidePull` 里原返回 `'conflict'` 的分支改成 `'merge'`（逻辑同上表）；返回类型注释 `'conflict'` → `'merge'`。**更新 conflict 测试**：把 `decidePush`/`decidePull` 断言里的 `'conflict'` 期望改成 `'merge'`（全 verdict×force 覆盖不变）。绿 + commit `refactor(plugin-sync): 决策 conflict→merge（交三方合并处理）`。

### R1-c：`lib/commands/push.mjs` merge 分支（TDD）

`runPush` deps 加 `validate, runGit`；顶部加 `import { threeWayMerge } from '../merge.mjs';` 与 `import { backupFile, sha256, writeFileAtomic } from '../util.mjs';`（sha256 已在，合并进去）。把 `if (action === 'conflict') {…}` 整块换成：

```js
  if (action === 'merge') {
    const baseBytes = readBaseCache(topoDir);
    const { merged, conflicts, clean } = threeWayMerge({ base: baseBytes, local: localBytes, remote: remote.content, runGit });
    backupFile(topoPath);
    writeFileAtomic(topoPath, merged);
    if (!clean) {
      const files = materializeConflict({ topoPath, localBytes, remoteBytes: remote.content, baseBytes });
      if (analyzeCmd) runAnalyzeCmd(analyzeCmd, { topoPath, files });
      return { exitCode: 3, json: { status: 'conflict', verdict, conflicts, provider: 'gist', gist_id: gistId, files, hashes: { local: localHash, remote: remoteHash, base: state.base_hash ?? null }, hint: `${conflicts} 处冲突已写进本地（git 标记）；解完重跑 push，或 --force 覆盖远端` }, lines: [`合并冲突（${conflicts} 处，git 标记写入 ${files.local}）`, `  → 解冲突后重跑 push，或 --force`] };
    }
    const v = validate();
    if (v.status !== 0) return { exitCode: v.status || 1, json: { status: 'validate-failed', verdict, stderr: v.stderr }, lines: [`⚠ 合并结果未过 x-kb validate：`, v.stderr, `  已写本地（.bak 存原文件）`] };
    const res = provider.push({ content: merged, filename, gistId });
    writeState(topoDir, { provider: 'gist', gist_id: res.id, remote_filename: res.filename, repo_id: repoId ?? state.repo_id ?? null, repo_url: repoUrl ?? state.repo_url ?? null, base_hash: sha256(merged), base_synced_at: now(), remote_updated_at: res.updatedAt ?? now() });
    writeBaseCache(topoDir, merged);
    return { exitCode: 0, json: { status: 'ok', action: 'merge', verdict, conflicts: 0, gist_id: res.id, url: res.url }, lines: [`已合并两端改动并推上 gist: ${res.url}`] };
  }
```

**更新 push 测试**：删「remote-ahead 无 force → 冲突物化 exit 3」旧例；换两例（注入假 `runGit` + `validate=()=>({status:0,stderr:''})`）：
- **clean merge**：remote-ahead（本地==base、远端改），`runGit` 回 `{status:0, stdout:'MERGEDCONTENT'}` → 断言 exit 0、`provider.push` 收到 `content:'MERGEDCONTENT'`、state.base_hash==sha256('MERGEDCONTENT')、本地被写成 MERGEDCONTENT、有 `.bak`。
- **conflict merge**：diverged，`runGit` 回 `{status:1, stdout:'<<<<<<< LOCAL\\n…\\n>>>>>>> REMOTE\\n'}` → 断言 exit 3、本地文件含 `<<<<<<<`、`.bak` 存原、`provider.push` 未被调用、`.remote` 物化存在。
- `--force`（diverged + force）→ 硬覆盖远端：断言走 `provider.push`（content=本地）、不调 runGit。

绿 + commit `feat(plugin-sync): push merge 分支（干净自动上传合并·冲突留标记退 3）`。

### R1-d：`lib/commands/pull.mjs` merge 分支（TDD）

`runPull` deps 加 `runGit`；顶部加 `import { threeWayMerge } from '../merge.mjs';`。把 `if (action === 'conflict') {…}` 整块换成：

```js
  if (action === 'merge') {
    const baseBytes = readBaseCache(topoDir);
    const { merged, conflicts, clean } = threeWayMerge({ base: baseBytes, local: localBytes ?? '', remote: remote.content, runGit });
    const bak = backupFile(topoPath);
    writeFileAtomic(topoPath, merged);
    if (!clean) {
      const files = materializeConflict({ topoPath, localBytes: localBytes ?? '', remoteBytes: remote.content, baseBytes });
      if (analyzeCmd) runAnalyzeCmd(analyzeCmd, { topoPath, files });
      return { exitCode: 3, json: { status: 'conflict', verdict, conflicts, provider: 'gist', gist_id: gistId, files, hashes: { local: localHash, remote: remoteHash, base: state.base_hash ?? null }, backup: bak, hint: `${conflicts} 处冲突已写进本地（git 标记）；解完重跑 pull，或 --force 覆盖本地` }, lines: [`合并冲突（${conflicts} 处，git 标记写入 ${files.local}）`, `  → 解冲突后重跑，或 --force`] };
    }
    const v = validate();
    if (v.status !== 0) return { exitCode: v.status || 1, json: { status: 'validate-failed', verdict, stderr: v.stderr, backup: bak }, lines: [`⚠ 合并结果未过 validate：`, v.stderr, bak ? `  原文件备份: ${bak}` : ''] };
    writeState(topoDir, { provider: 'gist', gist_id: gistId, remote_filename: remote.filename ?? filename, repo_id: repoId ?? state.repo_id ?? null, repo_url: repoUrl ?? state.repo_url ?? null, base_hash: remoteHash, base_synced_at: now(), remote_updated_at: remote.updatedAt });
    writeBaseCache(topoDir, remote.content);
    return { exitCode: 0, json: { status: 'ok', action: 'merge', verdict, conflicts: 0, gist_id: gistId, backup: bak }, lines: [`已合并远端改动到本地${bak ? `（原文件备份 ${bak}）` : ''}`] };
  }
```

**更新 pull 测试**：删「local-ahead 无 force → 冲突 exit 3 不覆盖」旧例；换两例（注入 `runGit`）：
- **clean merge**：local-ahead（本地改、远端==base），`runGit` 回 `{status:0,stdout:'MERGED'}`、`validate` 回 `{status:0}` → 断言 exit 0、本地被写成 MERGED、`.bak` 存原、state.base_hash==remoteHash。
- **conflict merge**：diverged，`runGit` 回 `{status:1, stdout:'<<<…>>>'}` → 断言 exit 3、本地含标记、`.bak` 存原、不推进 base（state 不变）。
- 保留：id 缺失、id 不一致、`--force` 硬覆盖本地、validate 失败保 `.bak`（force 路径不经合并）。

绿 + commit `feat(plugin-sync): pull merge 分支（干净自动应用·冲突留标记退 3）`。

### R1-e：bin 传 `validate` 给 `runPush`（Task 12 微调）

`plugins/x-kb-sync/bin/x-kb-sync.mjs` 的 `case 'push'`：给 `runPush({…})` 补 `validate`（`runPull` 已有）。两者都**不**必传 `runGit`（`threeWayMerge` 缺省用真 git）。e2e 不变（push 首推=create 不走 merge）。绿。

### R1 收口
`node tests/plugin-sync.test.mjs` 全绿 + `pnpm run check` 全绿。commit `test(plugin-sync): 更新 push/pull 冲突用例为 merge 语义` 若测试单独提交。

---

## 修订 R2：`repo` provider（可算稳定指针后端）+ 泛化 provider 接口

> 目标：新增 repo 文件后端（`/repos/{owner}/{store}/contents/{path}`，三段全本地算 → 一次 GET 判碰撞、无 LIST、无随机 id），并**改为默认后端**（gist 仍在，`--provider gist` 可选；bin 默认 repo，lib 级 getProvider 缺省仍 gist 为内部默认）。为此把命令层对 gist 的直连抽成 provider 三方法 `describe/fetch/store`（ctx 传 `{state,repoId,repoUrl,defaultFilename}`）。全程 TDD，`pnpm run check` 绿。详见设计 doc「R2」节。

### 泛化接口契约（gist 与 repo 都实现）
```
describe(ctx) → { linked:boolean, persistBase:{provider,...locator}, url:string|null }
fetch(ctx)    → { content, updatedAt } | { missing:true }        // 取远端
store(ctx, content) → { persist:{provider,...locator}, url, updatedAt }   // create-or-update，内部判
webUrl(state) → string
```
`persistBase`/`persist` 同形（要 merge 进 state 的 provider+locator 字段）。命令层只调这四个，**不再碰 gist_id/filename**。

### R2-a：泛化 `gist.mjs` 到 describe/fetch/store（TDD）
把现有 `push/pull/describe` 收敛成：
```js
describe(ctx) {
  const st = ctx.state ?? {};
  const linked = !!st.gist_id;
  return { linked, persistBase: { provider: 'gist', gist_id: st.gist_id ?? null, remote_filename: st.remote_filename ?? ctx.defaultFilename }, url: st.gist_id ? gistUrl(st.gist_id) : null };
}
fetch(ctx) {
  const st = ctx.state ?? {};
  if (!st.gist_id) return { missing: true };
  const json = api(st.gist_id);
  const f = pickFile(json, st.remote_filename ?? ctx.defaultFilename);
  return { content: f.content, updatedAt: json.updated_at };
}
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
}
webUrl(state) { return gistUrl(state.gist_id); }
```
更新 gist 单测断言到新方法（create/edit 的 args 断言不变，只是经 `store(ctx,content)`；`fetch`/`describe` 新增）。commit `refactor(plugin-sync): gist provider 泛化到 describe/fetch/store`。

### R2-b：新增 `lib/providers/repo.mjs`（TDD）
```js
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
```
测试（注入假 runGh，按 args 分派返回）：`describe` linked 判定；`fetch` 命中/404→missing；`store` 首推（仓 404→建仓 + contents 404→PUT 无 sha）、更新（contents 200→PUT 带 sha）、断言 PUT body base64 + message；GhError 透传。commit `feat(plugin-sync): repo provider（可算稳定指针·contents API·自动建 store 仓）`。

### R2-c：`providers/index.mjs` 注册 repo
```js
import { makeGistProvider } from './gist.mjs';
import { makeRepoProvider } from './repo.mjs';
const REGISTRY = { gist: makeGistProvider, repo: makeRepoProvider };
export function getProvider(name = 'gist', deps) {
  const make = REGISTRY[name];
  if (!make) throw new Error(`未知 provider: ${name}（现支持: ${Object.keys(REGISTRY).join(', ')}）`);
  return make(deps);
}
```
commit `feat(plugin-sync): provider 注册表加 repo`。

### R2-d：命令层去 gist 专属，改用 ctx + describe/fetch/store（TDD）
三命令统一构 `const ctx = { state, repoId, repoUrl, defaultFilename };`（state=readState）。触点替换：
- **push**：`const remote = provider.fetch(ctx)`（替原 `gistId?provider.pull(...):missing`）；成功落地时 `const { persist, url, updatedAt } = provider.store(ctx, contentToStore); writeState(topoDir, { ...persist, repo_id: repoId ?? state.repo_id ?? null, repo_url: repoUrl ?? state.repo_url ?? null, base_hash: sha256(contentToStore), base_synced_at: now(), remote_updated_at: updatedAt ?? now() }); writeBaseCache(topoDir, contentToStore);`（`contentToStore` = 快进时 localBytes / merge 干净时 merged）。**create/push/merge-clean/force 都走这一条 store()**，不再区分 create vs edit。
- **pull**：`const { linked, persistBase } = provider.describe(ctx)`；`const remote = provider.fetch(ctx)`；写本地后 `writeState(topoDir, { ...persistBase, repo_id..., repo_url..., base_hash: remoteHash, ... }); writeBaseCache(topoDir, remote.content)`。
- **status**：`const d = provider.describe(ctx); if (!d.linked) return not-linked; const remote = provider.fetch(ctx); ... 用 d.url`。
更新命令测试的假 provider 到 `{describe, fetch, store, webUrl}`。commit `refactor(plugin-sync): 命令层 provider 无关（describe/fetch/store）`。

### R2-e：bin 选 provider + `--provider` flag
```js
const argProvider = valOf('--provider');
const preState = readState(topoDir);           // 需 import { readState }
const providerName = preState?.provider ?? argProvider ?? 'gist';
const provider = getProvider(providerName, { runGh, env: process.env });
```
`--help` 补 `--provider gist|repo` 与 repo 需 `repo` scope 的说明。commit `feat(plugin-sync): bin 选 provider（state.provider > --provider > gist）`。

### R2 收口
`node tests/plugin-sync.test.mjs` 全绿 + `pnpm run check` 全绿。真机验（建真 store 仓）单独跟用户确认后再跑。
