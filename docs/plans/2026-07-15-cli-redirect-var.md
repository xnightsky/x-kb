# KB_CLI_PATH 重定向 x-kb CLI 实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让环境变量 `KB_CLI_PATH` 成为「x-kb CLI 文件」唯一真相源——全局 `x-kb` 自身在入口蹦床重执到它，hook / pi 的 spawn 也认它——于是测 worktree/dev 版时模型敲的 `x-kb` 命中被测 CLI，无全局副作用。

**Architecture:** 新增纯模块 `cli/lib/kb-cli-redirect.mjs` 做「决策（纯）+ 编排（spawn）」，只被 `cli/kb-cli.mjs` 入口调用（同包树，安装后恒在）。pi/hook extension 因安装后缓存不含 `cli/`，各自内联 2 行 override 检查（镜像既有 `runKbCliJson`）。`bin/setup-extension.mjs --dev` 把变量吐进可复制的会话命令前缀。

**Tech Stack:** 纯 Node ESM（`node:child_process` / `node:fs`），仓库自研内联测试 harness（`const test=(n,fn)=>{...}` + `pass/fail` 计数），`yaml` 为唯一运行依赖。

**Spec:** `docs/design/2026-07-15-cli-redirect-var.md`

**Worktree:** 本计划在 `.worktrees/feat-cli-redirect`（分支 `feat/cli-redirect`）内执行，不碰 main。

---

## File Structure

**新建：**
- `cli/lib/kb-cli-redirect.mjs` — 蹦床决策 `decideRedirect` + 编排 `maybeRedirectCli` + 哨兵常量 `REDIRECT_SENTINEL`。
- `tests/cli-redirect.test.mjs` — 蹦床单测（纯决策 + 注入 spawn 的编排）+ 集成测（真跑 `cli/kb-cli.mjs`：重定向生效/防环/告警回退）+ pi `resolveKbCli` override 单测。

**修改：**
- `cli/kb-cli.mjs` — 入口最顶接蹦床，`handled` 则 `process.exit`。
- `extension/pi/index.mjs` — `resolveKbCli` 认 override，并 `export`（测试 seam）。
- `extension/claude/kb-debt-hook.mjs` — `runChainsStatus` 认 override。
- `bin/setup-extension.mjs` — `devCommand` 加 `env`，`renderCmd` 渲染 `KEY=val` 前缀。
- `tests/setup-extension.test.mjs` — 更新 `devCommand` 断言（含 env）+ 加 `renderCmd`/dry-run 前缀断言。
- `tests/debt-hook.test.mjs` — 扩 `fakeCli` 认 `chains --status` + L2 断言 digest 走 override。
- `package.json` — 加 `test:cli-redirect` 脚本并入 `check` 链。
- `docs/guide/cli/extension-dev.md` — loop ② 补 `KB_CLI_PATH` 重定向说明。

---

## Task 1: 蹦床核心模块（决策 + 编排）

**Files:**
- Create: `cli/lib/kb-cli-redirect.mjs`
- Create/Test: `tests/cli-redirect.test.mjs`
- Modify: `package.json`（加脚本）

- [ ] **Step 1: 写失败测试（纯决策 + 注入 spawn 编排）**

创建 `tests/cli-redirect.test.mjs`：

```js
#!/usr/bin/env node
/**
 * @file cli-redirect.test.mjs — KB_CLI_PATH 蹦床：决策/编排单测 + 真跑集成测 + pi resolveKbCli override
 * 用法: node tests/cli-redirect.test.mjs （或 pnpm run test:cli-redirect）
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decideRedirect, maybeRedirectCli, REDIRECT_SENTINEL } from '../cli/lib/kb-cli-redirect.mjs';
import { resolveKbCli } from '../extension/pi/index.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const kbRoot = resolve(__dirname, '..');
const realCli = join(kbRoot, 'cli', 'kb-cli.mjs');

const work = mkdtempSync(join(tmpdir(), 'kb-redirect-'));
const selfFile = join(work, 'self.mjs');
writeFileSync(selfFile, '// self', 'utf-8');
const targetFile = join(work, 'target.mjs');
writeFileSync(targetFile, '// target', 'utf-8');
const subdir = join(work, 'adir');
mkdirSync(subdir);

let pass = 0;
let fail = 0;
const test = (n, fn) => {
  try { fn(); pass++; console.log(`OK   ${n}`); }
  catch (e) { fail++; console.log(`FAIL ${n}: ${e.message}`); }
};

// ---- decideRedirect（纯决策）----
test('decideRedirect：KB_CLI_PATH 未设/空 → run', () => {
  assert.deepEqual(decideRedirect({}, selfFile), { kind: 'run' });
  assert.deepEqual(decideRedirect({ KB_CLI_PATH: '' }, selfFile), { kind: 'run' });
  assert.deepEqual(decideRedirect({ KB_CLI_PATH: '   ' }, selfFile), { kind: 'run' });
});

test('decideRedirect：哨兵已置（已是被重定向的子进程）→ run（绝不链式）', () => {
  const env = { KB_CLI_PATH: targetFile, [REDIRECT_SENTINEL]: '1' };
  assert.deepEqual(decideRedirect(env, selfFile), { kind: 'run' });
});

test('decideRedirect：目标缺失 → warn', () => {
  const d = decideRedirect({ KB_CLI_PATH: join(work, 'nope.mjs') }, selfFile);
  assert.equal(d.kind, 'warn');
  assert.match(d.message, /KB_CLI_PATH/);
});

test('decideRedirect：目标是目录（非文件）→ warn', () => {
  assert.equal(decideRedirect({ KB_CLI_PATH: subdir }, selfFile).kind, 'warn');
});

test('decideRedirect：目标 realpath == 自身 → run（worktree CLI 被重执后不再跳）', () => {
  assert.deepEqual(decideRedirect({ KB_CLI_PATH: selfFile }, selfFile), { kind: 'run' });
});

test('decideRedirect：合法且异于自身 → redirect(target)', () => {
  const d = decideRedirect({ KB_CLI_PATH: targetFile }, selfFile);
  assert.equal(d.kind, 'redirect');
  assert.equal(d.target, targetFile);
});

// ---- maybeRedirectCli（编排，注入 spawn/warn）----
test('maybeRedirectCli：redirect → spawn(node,[target,...argv])、置哨兵、转发退出码', () => {
  let seen = null;
  const spawn = (bin, argv, opts) => { seen = { bin, argv, opts }; return { status: 7 }; };
  const r = maybeRedirectCli({ selfPath: selfFile, argv: ['scenario', 'x', '--json'], env: { KB_CLI_PATH: targetFile }, spawn, warn: () => {} });
  assert.deepEqual(r, { handled: true, status: 7 });
  assert.equal(seen.bin, process.execPath);
  assert.deepEqual(seen.argv, [targetFile, 'scenario', 'x', '--json']);
  assert.equal(seen.opts.stdio, 'inherit');
  assert.equal(seen.opts.env[REDIRECT_SENTINEL], '1');
});

test('maybeRedirectCli：run → handled=false，不 spawn', () => {
  let spawned = false;
  const r = maybeRedirectCli({ selfPath: selfFile, argv: [], env: {}, spawn: () => { spawned = true; return {}; }, warn: () => {} });
  assert.deepEqual(r, { handled: false });
  assert.equal(spawned, false);
});

test('maybeRedirectCli：warn（目标坏）→ 告警 + handled=false（回退跑自身）', () => {
  let warned = '';
  const r = maybeRedirectCli({ selfPath: selfFile, argv: [], env: { KB_CLI_PATH: join(work, 'nope.mjs') }, spawn: () => ({}), warn: (m) => { warned = m; } });
  assert.deepEqual(r, { handled: false });
  assert.match(warned, /KB_CLI_PATH/);
});

test('maybeRedirectCli：spawn 报错 → 告警 + handled=false（回退跑自身）', () => {
  let warned = '';
  const spawn = () => ({ error: new Error('ENOENT') });
  const r = maybeRedirectCli({ selfPath: selfFile, argv: [], env: { KB_CLI_PATH: targetFile }, spawn, warn: (m) => { warned = m; } });
  assert.deepEqual(r, { handled: false });
  assert.match(warned, /失败/);
});

rmSync(work, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node tests/cli-redirect.test.mjs`
Expected: FAIL — `Cannot find module '../cli/lib/kb-cli-redirect.mjs'`（模块未建）。

- [ ] **Step 3: 写最小实现 `cli/lib/kb-cli-redirect.mjs`**

```js
/**
 * @file kb-cli-redirect.mjs — 全局 x-kb CLI 蹦床。
 * @module cli/lib/kb-cli-redirect
 *
 * KB_CLI_PATH 指向「异于本文件的合法 CLI 文件」时，本进程 re-exec 到该文件、透传 stdio、
 * 转发退出码——让「模型 bash 里敲的 x-kb」（经全局符号链接解析到规范仓 CLI）也命中被测
 * dev/worktree CLI，免 npm-link / branch-switch / PATH-shim。
 * 防环双保险：realpath 自比（目标即自身 → 不跳）+ 子进程哨兵 REDIRECT_SENTINEL（单跳封顶）。
 * 变量指错（缺失/非文件/spawn 报错）→ stderr 告警 + 回退跑自身（永不 brick）。未设变量时零开销。
 */
import { spawnSync } from 'node:child_process';
import { existsSync, realpathSync, statSync } from 'node:fs';

/** 已重定向哨兵：置于子进程 env，防止链式再蹦床（即便 realpath 自比病态失配）。 */
export const REDIRECT_SENTINEL = '_X_KB_REDIRECTED';

/**
 * 纯决策：只读文件系统（对 target 做 exists/stat/realpath），不 spawn、不打印。
 * @param {NodeJS.ProcessEnv} env
 * @param {string} selfPath - 本 CLI 文件路径（fileURLToPath(import.meta.url)）。
 * @returns {{kind:'run'}|{kind:'redirect', target:string}|{kind:'warn', message:string}}
 */
export function decideRedirect(env, selfPath) {
  const raw = env.KB_CLI_PATH;
  if (!raw || raw.trim() === '') return { kind: 'run' };
  if (env[REDIRECT_SENTINEL] === '1') return { kind: 'run' };
  if (!existsSync(raw) || !statSync(raw).isFile()) {
    return { kind: 'warn', message: `[x-kb] KB_CLI_PATH 指向的 CLI 不存在或非文件：${raw}（改跑全局 CLI）` };
  }
  let selfReal;
  let targetReal;
  try { selfReal = realpathSync(selfPath); } catch { selfReal = selfPath; }
  try { targetReal = realpathSync(raw); } catch { targetReal = raw; }
  if (targetReal === selfReal) return { kind: 'run' };
  return { kind: 'redirect', target: targetReal };
}

/**
 * 编排：决策 → redirect 则 spawnSync 到目标（透传 stdio、置哨兵、转发退出码）；
 * warn 则告警并回退；run 直接回退（跑自身）。
 * @param {object} o
 * @param {string} o.selfPath
 * @param {string[]} o.argv - process.argv.slice(2)
 * @param {NodeJS.ProcessEnv} o.env
 * @param {(msg:string)=>void} [o.warn] - 默认 stderr。
 * @param {typeof spawnSync} [o.spawn] - 默认 node:child_process.spawnSync（测试可注入）。
 * @returns {{handled:false}|{handled:true, status:number}}
 */
export function maybeRedirectCli(o) {
  const warn = o.warn ?? ((m) => process.stderr.write(m + '\n'));
  const spawn = o.spawn ?? spawnSync;
  const d = decideRedirect(o.env, o.selfPath);
  if (d.kind === 'warn') { warn(d.message); return { handled: false }; }
  if (d.kind === 'run') return { handled: false };
  const r = spawn(process.execPath, [d.target, ...o.argv], {
    stdio: 'inherit',
    env: { ...o.env, [REDIRECT_SENTINEL]: '1' },
  });
  if (r.error) { warn(`[x-kb] 重定向到 ${d.target} 失败：${r.error.message}（改跑全局 CLI）`); return { handled: false }; }
  return { handled: true, status: r.status ?? 1 };
}
```

- [ ] **Step 4: 注册脚本**

在 `package.json` 的 `scripts` 加一行（放在 `"test:cli"` 附近）：

```json
"test:cli-redirect": "node tests/cli-redirect.test.mjs",
```

并把它接进 `check` 链——在 `check` 值里 `pnpm run test:cli &&` 之后插入 `pnpm run test:cli-redirect &&`。

- [ ] **Step 5: 跑测试确认通过（决策/编排单测；pi/集成测将在后续 Task 加，届时同文件一起过）**

Run: `node tests/cli-redirect.test.mjs`
Expected: 到此步 pi `resolveKbCli` 的 import 已存在（`resolveKbCli` 尚未导出 → import 为 undefined，但本 Task 未调用它，不影响；若 import 报错则先做 Task 3 的 export 步）。**为避免顺序耦合，本步先临时注释掉 `import { resolveKbCli }` 那一行**，确认 10 个 decide/maybe 测试 `0 failed`，再取消注释。
Expected 最终：`10 passed, 0 failed`（pi/集成测在 Task 2/3 追加）。

- [ ] **Step 6: Commit**

```bash
git add cli/lib/kb-cli-redirect.mjs tests/cli-redirect.test.mjs package.json
git commit -m "feat(cli): kb-cli-redirect 蹦床决策/编排模块 + 单测"
```

---

## Task 2: 接入 CLI 入口 + 真跑集成测（不可伪造的 tell）

**Files:**
- Modify: `cli/kb-cli.mjs`（入口顶部）
- Modify: `tests/cli-redirect.test.mjs`（追加集成测）

- [ ] **Step 1: 写失败集成测**

在 `tests/cli-redirect.test.mjs` 的 `rmSync(work, ...)` 之前追加：

```js
// ---- 真跑集成：重定向生效（不可伪造的 tell）----
const stubCli = join(work, 'stub-cli.mjs');
writeFileSync(stubCli, `console.log('[STUB-DEV-CLI] argv=' + JSON.stringify(process.argv.slice(2))); process.exit(Number(process.env.STUB_EXIT || 0));`, 'utf-8');

test('集成：KB_CLI_PATH→桩 → 真 CLI 蹦床命中桩（sentinel + argv 透传）', () => {
  const r = spawnSync(process.execPath, [realCli, 'scenario', 'demo', '--json'], {
    encoding: 'utf-8', env: { ...process.env, KB_CLI_PATH: stubCli },
  });
  assert.match(r.stdout, /\[STUB-DEV-CLI\]/, '应命中桩 CLI（重定向生效）');
  assert.match(r.stdout, /"scenario","demo","--json"/, 'argv 原样透传');
  assert.equal(r.status, 0);
});

test('集成：退出码原样转发', () => {
  const r = spawnSync(process.execPath, [realCli, 'x'], {
    encoding: 'utf-8', env: { ...process.env, KB_CLI_PATH: stubCli, STUB_EXIT: '3' },
  });
  assert.equal(r.status, 3, '桩退出 3 → 蹦床进程退出 3');
});

test('集成：防环——KB_CLI_PATH 指向真 CLI 自身 → 只跑一次（--help 正常退出 0）', () => {
  const r = spawnSync(process.execPath, [realCli, '--help'], {
    encoding: 'utf-8', env: { ...process.env, KB_CLI_PATH: realCli }, timeout: 8000,
  });
  assert.equal(r.status, 0, '自比命中 → 跑自身，不 fork');
  assert.match(r.stdout, /用法: x-kb/, '真的是自身在跑');
});

test('集成：变量指错 → stderr 告警 + 回退跑自身 + stdout 干净（--json 仍可解析）', () => {
  const r = spawnSync(process.execPath, [realCli, 'scenarios', '--json'], {
    encoding: 'utf-8', env: { ...process.env, KB_CLI_PATH: join(work, 'ghost.mjs') },
  });
  assert.match(r.stderr, /KB_CLI_PATH/, 'stderr 有醒目告警');
  assert.doesNotThrow(() => JSON.parse(r.stdout), 'stdout 是干净 JSON（告警没污染 stdout）');
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node tests/cli-redirect.test.mjs`
Expected: 前两条集成测 FAIL —— 真 CLI 尚未接蹦床，`KB_CLI_PATH→桩` 不生效，stdout 无 `[STUB-DEV-CLI]`（会是真 CLI 对 `scenario demo` 的输出/报错）。

- [ ] **Step 3: 接入 `cli/kb-cli.mjs` 入口**

在 `cli/kb-cli.mjs` 顶部 import 区（现有 `import { parseFormat, TAG_VERBS } from './lib/kb-format.mjs';` 之后）加：

```js
import { maybeRedirectCli } from './lib/kb-cli-redirect.mjs';
```

紧接 import 区之后、`const __dirname = dirname(fileURLToPath(import.meta.url));` 之前，插入蹦床（早于任何 arg 解析/子命令）：

```js
// 全局 x-kb 蹦床：KB_CLI_PATH 指向异于自身的 CLI 时 re-exec 到它（覆盖模型 bash 里敲的 x-kb）。
// 透传 stdio、转发退出码；未设变量时零开销。放在最顶——早于 argv 解析与任何子命令副作用。
const __redirect = maybeRedirectCli({
  selfPath: fileURLToPath(import.meta.url),
  argv: process.argv.slice(2),
  env: process.env,
});
if (__redirect.handled) process.exit(__redirect.status);
```

- [ ] **Step 4: 跑测试确认通过**

Run: `node tests/cli-redirect.test.mjs`
Expected: 集成 4 测全过（decide/maybe 单测仍过）。此时 pi 单测尚未加（Task 3），当前 `14 passed, 0 failed`。

- [ ] **Step 5: 冒烟——真 CLI 正常路径未受影响**

Run: `node cli/kb-cli.mjs validate --json`（不带 KB_CLI_PATH）
Expected: 正常输出 validate JSON（蹦床未设变量 → 零影响）。

- [ ] **Step 6: Commit**

```bash
git add cli/kb-cli.mjs tests/cli-redirect.test.mjs
git commit -m "feat(cli): kb-cli.mjs 入口接蹦床（KB_CLI_PATH 重定向模型敲的 x-kb）"
```

---

## Task 3: pi `resolveKbCli` 认 override

**Files:**
- Modify: `extension/pi/index.mjs:179-187`
- Modify: `tests/cli-redirect.test.mjs`（追加 pi 单测；Task 1 已 import `resolveKbCli`）

- [ ] **Step 1: 写失败测试**

在 `tests/cli-redirect.test.mjs` 集成测之后、`rmSync` 之前追加（若 Task 1 Step 5 注释过 import，此处先恢复 `import { resolveKbCli } ...`）：

```js
// ---- pi resolveKbCli 认 KB_CLI_PATH override ----
test('pi resolveKbCli：KB_CLI_PATH 有效 → 指向 override（node <override>）', () => {
  const saved = process.env.KB_CLI_PATH;
  process.env.KB_CLI_PATH = targetFile; // 存在的文件
  try {
    assert.deepEqual(resolveKbCli(work), { cmd: process.execPath, pre: [targetFile], shell: false });
  } finally {
    if (saved === undefined) delete process.env.KB_CLI_PATH; else process.env.KB_CLI_PATH = saved;
  }
});

test('pi resolveKbCli：KB_CLI_PATH 缺失 → 回退全局 x-kb（不因坏变量卡住）', () => {
  const saved = process.env.KB_CLI_PATH;
  process.env.KB_CLI_PATH = join(work, 'ghost.mjs');
  try {
    const r = resolveKbCli(work); // work 里无 cli/kb-cli.mjs → 回退全局
    assert.equal(r.cmd, 'x-kb');
  } finally {
    if (saved === undefined) delete process.env.KB_CLI_PATH; else process.env.KB_CLI_PATH = saved;
  }
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node tests/cli-redirect.test.mjs`
Expected: 首条 pi 测 FAIL —— `resolveKbCli` 未 export（import 为 undefined → 调用抛 `resolveKbCli is not a function`），或未认 override。

- [ ] **Step 3: 改 `extension/pi/index.mjs` `resolveKbCli`**

把现有 `function resolveKbCli(base) {...}`（179-187 行）替换为（加 `export` + override 分支）：

```js
export function resolveKbCli(base) {
  const override = process.env.KB_CLI_PATH;
  if (override && existsSync(override)) {
    return { cmd: process.execPath, pre: [override], shell: false };
  }
  const local = [
    resolve(base, 'cli', 'kb-cli.mjs'),
    resolve(base, 'skills-def', 'kb', 'cli', 'kb-cli.mjs'),
  ].find((p) => existsSync(p));
  return local
    ? { cmd: process.execPath, pre: [local], shell: false }
    : { cmd: 'x-kb', pre: [], shell: process.platform === 'win32' };
}
```

（`existsSync` / `resolve` / `process.execPath` 该文件已在用，无需新 import。）

- [ ] **Step 4: 跑测试确认通过**

Run: `node tests/cli-redirect.test.mjs`
Expected: `16 passed, 0 failed`。

- [ ] **Step 5: pi 契约冒烟——default hook 仍可 import 不炸**

Run: `node -e "import('./extension/pi/index.mjs').then(m=>console.log(typeof m.default, typeof m.resolveKbCli))"`
Expected: `function function`（default hook 与新 named export 并存）。

- [ ] **Step 6: Commit**

```bash
git add extension/pi/index.mjs tests/cli-redirect.test.mjs
git commit -m "feat(pi): resolveKbCli 认 KB_CLI_PATH override（并导出为测试 seam）"
```

---

## Task 4: hook `runChainsStatus` 认 override

**Files:**
- Modify: `extension/claude/kb-debt-hook.mjs:295-309`（`runChainsStatus`）
- Modify: `tests/debt-hook.test.mjs:34-51`（扩 `fakeCli`）、`:125-127`（L2 断言）

- [ ] **Step 1: 写失败测试**

(a) 扩 `fakeCli`：在 `tests/debt-hook.test.mjs` 的 `fakeCli` 模板里，`else if (command === 'attention') {...}` 分支之后、`else { process.exit(1); }` 之前插入：

```js
} else if (command === 'chains' && process.argv[3] === '--status') {
  console.log('[fake-chains] active: main@health-check');
```

(b) 让 L2 走 override 并断言：把第 125 行 `const r4 = runHook();` 改为：

```js
  const r4 = runHook('s', { KB_CLI_PATH: fakeCli });
```

并在第 127 行断言之后加一行：

```js
  assert.match(ctx4, /\[fake-chains\]/, 'L2 digest 走 KB_CLI_PATH 重定向的 chains --status 输出');
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node tests/debt-hook.test.mjs`
Expected: FAIL —— `runChainsStatus` 尚未认 override，仍按候选定位（cwd=repoRoot 临时目录无 CLI）→ digest 为空 → ctx4 不含 `[fake-chains]`。

- [ ] **Step 3: 改 `runChainsStatus`**

把 `extension/claude/kb-debt-hook.mjs` 的 `runChainsStatus`（295-309 行）替换为：

```js
function runChainsStatus(cwd) {
  try {
    const base = cwd || process.cwd();         // 按 payload.cwd 定位（对插件缓存路径稳健）
    const override = process.env.KB_CLI_PATH;  // 与 runKbCliJson 同源：override 权威
    let cli;
    if (override) {
      cli = existsSync(override) ? override : null; // 坏 override → 降级空摘要，不回退候选
    } else {
      cli = [
        resolve(base, 'skills-def', 'kb', 'cli', 'kb-cli.mjs'),
        resolve(base, 'cli', 'kb-cli.mjs'),
      ].find((p) => existsSync(p)) ?? null;
    }
    if (!cli) return '';                        // 找不到 CLI → 空摘要，调用方降级文案
    const r = spawnSync(process.execPath, [cli, 'chains', '--status'], { cwd: base, encoding: 'utf-8', timeout: 8000, env: hookSpawnEnv() });
    return (r.stdout || '').trim();
  } catch { return ''; }
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `node tests/debt-hook.test.mjs`
Expected: 全绿（含新 `[fake-chains]` 断言 + 既有 `x-kb chains --status` 断言仍过——L2 文案里那句话是静态措辞，digest 追加其后）。

- [ ] **Step 5: 回归——runKbCliJson 的 override-missing→null 未被破坏**

Run: `node tests/debt-hook.test.mjs`（同上，确认第 212 行 `CLI 缺失时静默降级` 仍过）
Expected: 该断言仍 `OK`（本 Task 只改 `runChainsStatus`，未动 `runKbCliJson`）。

- [ ] **Step 6: Commit**

```bash
git add extension/claude/kb-debt-hook.mjs tests/debt-hook.test.mjs
git commit -m "feat(hook): runChainsStatus 认 KB_CLI_PATH override（hook 全 spawn 一致）"
```

---

## Task 5: `--dev` 会话命令带 `KB_CLI_PATH=` 前缀

**Files:**
- Modify: `bin/setup-extension.mjs`（`devCommand` 144-149、`renderCmd` 230-234）
- Modify: `tests/setup-extension.test.mjs`（135-137 devCommand 断言、230 renderCmd 段、297-304 dry-run --dev）

- [ ] **Step 1: 写失败测试**

(a) 替换 `tests/setup-extension.test.mjs` 第 135-137 行的 devCommand 测试为：

```js
test('devCommand：claude/pi 会话命令带 env KB_CLI_PATH=<xkbHome>/cli/kb-cli.mjs（重定向 dev CLI）', () => {
  assert.deepEqual(devCommand('claude', '/opt/x-kb'), {
    bin: 'claude', args: ['--plugin-dir', join('/opt/x-kb', 'extension')],
    env: { KB_CLI_PATH: join('/opt/x-kb', 'cli', 'kb-cli.mjs') },
  });
  assert.deepEqual(devCommand('pi', '/opt/x-kb'), {
    bin: 'pi', args: ['-e', join('/opt/x-kb', 'extension', 'pi', 'index.mjs')],
    env: { KB_CLI_PATH: join('/opt/x-kb', 'cli', 'kb-cli.mjs') },
  });
});
```

(b) 在 `// ---- renderCmd ----` 段（第 229 行起）追加一条：

```js
test('renderCmd：cmd.env → 渲染成可复制的 KEY=val 前缀', () => {
  const s = renderCmd({ bin: 'claude', args: ['--plugin-dir', '/x/extension'], env: { KB_CLI_PATH: '/x/cli/kb-cli.mjs' } });
  assert.equal(s, 'KB_CLI_PATH=/x/cli/kb-cli.mjs claude --plugin-dir /x/extension');
});
```

(c) 在 dry-run --dev 测试（第 302 行 `assert.match(r.stdout, /claude --plugin-dir/);` 之后）加一行：

```js
    assert.match(r.stdout, /KB_CLI_PATH=\S*cli.kb-cli\.mjs claude --plugin-dir/, 'dev 命令带可复制 KB_CLI_PATH= 前缀');
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node tests/setup-extension.test.mjs`
Expected: FAIL —— `devCommand` 尚未返回 `env`（deepEqual 差 env 键）；`renderCmd` 尚未渲染前缀。

- [ ] **Step 3: 改 `devCommand` 与 `renderCmd`**

把 `bin/setup-extension.mjs` 的 `devCommand`（144-149 行）替换为：

```js
export function devCommand(host, xkbHome) {
  const ext = join(xkbHome, 'extension');
  const env = { KB_CLI_PATH: join(xkbHome, 'cli', 'kb-cli.mjs') }; // 重定向模型敲的 x-kb 到 dev CLI
  if (host === 'claude') return { bin: 'claude', args: ['--plugin-dir', ext], env };
  if (host === 'pi') return { bin: 'pi', args: ['-e', join(ext, 'pi', 'index.mjs')], env };
  throw new Error(`未知宿主：${host}`);
}
```

把 `renderCmd`（230-234 行）替换为：

```js
export function renderCmd(cmd) {
  const q = (p) => (/[\s"]/.test(p) ? JSON.stringify(p) : p);
  const bin = cmd.bin === process.execPath ? 'node' : cmd.bin;
  const envPrefix = cmd.env
    ? Object.entries(cmd.env).map(([k, v]) => `${k}=${q(v)}`).join(' ') + ' '
    : '';
  return envPrefix + [bin, ...cmd.args].map(q).join(' ');
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `node tests/setup-extension.test.mjs`
Expected: 全绿（33+ passed, 0 failed）。

- [ ] **Step 5: 真跑 dry-run 观测吐出的命令**

Run: `node bin/setup-extension.mjs . --dry-run --dev --host claude`
Expected: dev 步骤打印形如 `KB_CLI_PATH=<repo>/cli/kb-cli.mjs claude --plugin-dir <repo>/extension`。

- [ ] **Step 6: Commit**

```bash
git add bin/setup-extension.mjs tests/setup-extension.test.mjs
git commit -m "feat(setup): --dev 会话命令带 KB_CLI_PATH= 前缀（重定向 dev CLI）"
```

---

## Task 6: 文档——extension-dev loop ② 补重定向说明

**Files:**
- Modify: `docs/guide/cli/extension-dev.md`（loop ② 段，31-41 行）

- [ ] **Step 1: 改文档**

把 `docs/guide/cli/extension-dev.md` 的 loop ② 代码块（35-39 行）替换为：

```bash
node "$XKB/bin/setup-extension.mjs" <目标仓> --dev   # 建 topology + 吐下面两条命令（已带 KB_CLI_PATH= 前缀）
KB_CLI_PATH="$XKB/cli/kb-cli.mjs" claude --plugin-dir "$XKB/extension"      # claude：会话内加载 + 重定向 CLI
KB_CLI_PATH="$XKB/cli/kb-cli.mjs" pi -e "$XKB/extension/pi/index.mjs"       # pi：同理
```

并在该段实测说明（第 41 行）之后追加一段：

```markdown
> **为什么带 `KB_CLI_PATH=`**：`--plugin-dir` / `-e` 只加载 worktree 的 **extension/hook**，管不到「模型在 bash 里敲的 `x-kb`」——那条命令经宿主快照 PATH 恒解析到全局（= 规范仓）CLI。`KB_CLI_PATH` 指向 worktree 的 `cli/kb-cli.mjs` 后，全局 CLI 在入口**蹦床重执**到它（该变量随启动 env 存活进 CC bash 工具，不被快照的 `export PATH` 洗掉），于是模型敲的 `x-kb` 也命中被测 dev 码。hook / pi 的 spawn 同认此变量。变量指错时全局 CLI 会 stderr 告警并回退跑自身，不会静默假红。验证 tell：对已知场景跑 `x-kb scenario <id> --json`，`resolved_path` 带 worktree 前缀即重定向生效。
```

- [ ] **Step 2: 校验文档无坏链/路径泄漏**

Run: `node cli/kb-cli.mjs skills get core >/dev/null && echo doc-ok`（冒烟 CLI 未被文档改动影响）
Expected: `doc-ok`。人工通读该段确保 `$XKB` 用法与上文一致。

- [ ] **Step 3: Commit**

```bash
git add docs/guide/cli/extension-dev.md
git commit -m "docs(guide): extension-dev loop ② 补 KB_CLI_PATH 重定向说明"
```

---

## Task 7: 全套件绿 + 收口

**Files:** 无（仅验证）

- [ ] **Step 1: 跑全套件**

Run: `pnpm run check`
Expected: 所有子套件 `0 failed`（含新 `test:cli-redirect`、改动过的 `debt-hook` / `setup-extension`）。

- [ ] **Step 2: 手动验收（不可伪造 tell，真实消费仓）**

在一个装了 x-kb 的消费仓（如 consumer）里，用 `--dev` 吐的命令起 CC 会话，让模型跑 `x-kb scenario frontend-unit-test --json`：
Expected: `next_action.type=consume_nodes` 且 `resolved_path` 带 worktree 前缀（= 命中 dev 码）；未重定向时为 `flow_start`。若手边无该消费仓，记为「需人工验收」，不伪造。

- [ ] **Step 3: 确认 worktree 干净**

Run: `git status --short`
Expected: 无未提交改动（node_modules/lock 已 ignore）。

---

## Self-Review（写完计划后自查，已修正）

**1. Spec 覆盖**：变量复用 KB_CLI_PATH（T1-2 决策/编排/入口）✓；机制 A 蹦床+防环双保险（T1 decideRedirect 哨兵+realpath 自比、T2 集成防环）✓；机制 B 告警回退（T1 warn 分支、T2 集成 stderr+stdout 干净）✓；机制 C pi（T3）+ hook runChainsStatus（T4）✓；机制 D --dev 前缀（T5）✓；验收 tell 自动 sentinel（T2）+ 手动 consumer（T7）✓；文档（T6）✓。

**2. Placeholder 扫描**：无 TBD/TODO；每个改代码步含完整代码块与精确行号/命令。

**3. 类型/签名一致**：`decideRedirect(env, selfPath)` → `{kind:'run'|'redirect'|'warn', target?, message?}`；`maybeRedirectCli({selfPath,argv,env,warn?,spawn?})` → `{handled, status?}`；`REDIRECT_SENTINEL='_X_KB_REDIRECTED'`；`resolveKbCli(base)` → `{cmd,pre,shell}`——T1 定义与 T2/T3 用法一致。

**4. 已知耦合点**：T1 Step 5 提示 pi import 顺序（先注释后恢复），避免 Task 1 独立跑时因 `resolveKbCli` 未导出报错；T4 依赖 L2 staleness 文案「digest 追加在静态措辞之后」（已核实 kb-debt-hook.mjs:253-266）。
