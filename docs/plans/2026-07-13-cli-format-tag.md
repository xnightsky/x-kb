# CLI `--format` 形态轴 + `tag` 边界包裹 实现计划（阶段一）

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 给 4 个披露/get 类 verb 加统一输出形态轴 `--format raw|json|tag`（`--json` 降为 `--format json` 别名），新增薄包裹 `<x-kb …>` tag 形态；默认仍 `raw`、零行为变化。

**Architecture:** 形态在 dispatcher（`cli/kb-cli.mjs`）集中解析（`--json` 今天所在位置），透传 `{ format, wantJson }` 给各命令；新纯函数库 `cli/lib/kb-format.mjs` 提供 `parseFormat` + `wrapTag`。每个披露命令加一个 `format === 'tag'` 分支包裹其原 raw body，raw/json 分支逐字不变（回归锁）。tag 仅限披露 verb，非披露 verb 对 `--format tag` 显式报错。

**Tech Stack:** Node ESM（`.mjs`）、`node:assert/strict`、`node:child_process` spawnSync 测试；无第三方测试框架。

对应设计：`docs/design/2026-07-13-cli-format-tag.md`。

---

## 文件结构

- **Create** `cli/lib/kb-format.mjs` — `parseFormat(argv)`、`wrapTag(spec)`、`TAG_VERBS`、`DEFAULT_FORMAT`。单一职责：形态轴解析 + tag 包裹。
- **Create** `tests/format.test.mjs` — 单元（parseFormat/wrapTag）+ CLI 集成（4 verb tag/raw/json + 负例）测试。
- **Modify** `cli/kb-cli.mjs:27-29,49-109` — 集中解析改用 `parseFormat`；加 tag-verb 守卫；透传 `{ format, wantJson }`。
- **Modify** `cli/commands/kb-topology-scenarios.mjs` — `runScenariosCli` / `runScenarioCli` 加 tag 分支。
- **Modify** `cli/commands/kb-topology-chains.mjs` — `runChainsCli` 加 tag 分支（catalog / status）。
- **Modify** `cli/commands/kb-topology-skills.mjs` — `runSkillsCli` 加 tag 分支（list / get）。
- **Modify** `package.json:9-31` — 加 `test:format` 脚本并纳入 `check` 聚合链。
- **Modify** `docs/guide/cli/commands.md` — 文档化 `--format`（保持 consistency 检查语义一致）。

**兼容策略（关键）：** 披露命令签名保留旧 `opts.wantJson` 作为兼容垫片——`const format = opts.format ?? (opts.wantJson ? 'json' : 'raw')`。这样 `tests/cli.test.mjs` 里以 `{ wantJson: true }` 直接调用 `runScenariosCli`/`runScenarioCli` 的既有用例无需改动。`--json` 作为 CLI 别名永久保留。

---

### Task 1: `cli/lib/kb-format.mjs` — parseFormat + wrapTag（纯函数）

**Files:**
- Create: `cli/lib/kb-format.mjs`
- Test: `tests/format.test.mjs`

- [ ] **Step 1: 写失败的单元测试**

Create `tests/format.test.mjs`:

```js
#!/usr/bin/env node
/**
 * @file format.test.mjs — --format 形态轴解析 + tag 包裹 确定性测试
 * @module tests/format
 *
 * 用法: node tests/format.test.mjs  （或 pnpm run test:format）
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseFormat, wrapTag, TAG_VERBS, DEFAULT_FORMAT } from '../cli/lib/kb-format.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const kbRoot = resolve(__dirname, '..');
const cli = join(kbRoot, 'cli', 'kb-cli.mjs');

let pass = 0;
let fail = 0;
const test = (n, fn) => {
  try { fn(); pass++; console.log(`OK   ${n}`); }
  catch (e) { fail++; console.log(`FAIL ${n}: ${e.message}`); }
};
const runCli = (args) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf-8' });

// ---- parseFormat ----
test('parseFormat 默认 raw，rest 保留非形态参数', () => {
  const r = parseFormat(['fix-bug', '--print']);
  assert.equal(r.ok, true);
  assert.equal(r.format, 'raw');
  assert.deepEqual(r.rest, ['fix-bug', '--print']);
});

test('parseFormat --json = json 别名，rest 剥除 --json', () => {
  const r = parseFormat(['fix-bug', '--json']);
  assert.equal(r.format, 'json');
  assert.deepEqual(r.rest, ['fix-bug']);
});

test('parseFormat --format tag（空格式）剥除两 token', () => {
  const r = parseFormat(['--format', 'tag', 'fix-bug']);
  assert.equal(r.format, 'tag');
  assert.deepEqual(r.rest, ['fix-bug']);
});

test('parseFormat --format=json（等号式）', () => {
  const r = parseFormat(['--format=json', 'fix-bug']);
  assert.equal(r.format, 'json');
  assert.deepEqual(r.rest, ['fix-bug']);
});

test('parseFormat 非法值报错', () => {
  const r = parseFormat(['--format', 'bogus']);
  assert.equal(r.ok, false);
  assert.match(r.error, /raw\|json\|tag|非法/);
});

test('parseFormat --format 缺值报错', () => {
  const r = parseFormat(['--format']);
  assert.equal(r.ok, false);
});

test('parseFormat --json 与 --format 冲突报错', () => {
  const r = parseFormat(['--json', '--format', 'tag']);
  assert.equal(r.ok, false);
  assert.match(r.error, /冲突/);
});

test('DEFAULT_FORMAT 为 raw；TAG_VERBS 含 4 披露 verb', () => {
  assert.equal(DEFAULT_FORMAT, 'raw');
  assert.deepEqual([...TAG_VERBS].sort(), ['chains', 'scenario', 'scenarios', 'skills']);
});

// ---- wrapTag ----
test('wrapTag 带 id：属性齐全、body 逐字', () => {
  const s = wrapTag({ cmd: 'scenario', id: 'fix-bug', kind: 'steer', body: '正文行' });
  assert.equal(s, '<x-kb cmd="scenario" id="fix-bug" kind="steer" v="1">\n正文行\n</x-kb>');
});

test('wrapTag 无 id：省略 id 属性', () => {
  const s = wrapTag({ cmd: 'scenarios', kind: 'menu', body: 'a\tb' });
  assert.equal(s, '<x-kb cmd="scenarios" kind="menu" v="1">\na\tb\n</x-kb>');
});

test('wrapTag 转义 id 中的特殊字符', () => {
  const s = wrapTag({ cmd: 'scenario', id: 'a<b&"c', kind: 'disclose', body: 'x' });
  assert.match(s, /id="a&lt;b&amp;&quot;c"/);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node tests/format.test.mjs`
Expected: FAIL — `Cannot find module '../cli/lib/kb-format.mjs'`（模块未创建）。

- [ ] **Step 3: 写最小实现**

Create `cli/lib/kb-format.mjs`:

```js
#!/usr/bin/env node
/**
 * @file kb-format.mjs — 输出形态轴（--format raw|json|tag）解析 + tag 边界包裹
 * @module cli/lib/kb-format
 *
 * 形态轴统一：--format 是唯一输出形态选择器；--json 为 --format json 的别名；
 * --print/--status 属正交的内容/模式修饰符，不在本轴。
 * tag = 薄边界包裹（单 root <x-kb …>，body 逐字不变），只用于披露/get 类 verb。
 */

/** 支持 --format tag 的披露/get 类动词集合。 */
export const TAG_VERBS = new Set(['scenarios', 'scenario', 'chains', 'skills']);

/** 合法形态值。 */
const VALID_FORMATS = new Set(['raw', 'json', 'tag']);

/** 默认形态。阶段三切默认时改这里为 'tag'。 */
export const DEFAULT_FORMAT = 'raw';

/**
 * 从 argv 解析输出形态，并返回剥除形态 token 后的剩余参数。
 *
 * @param {string[]} argv
 * @returns {{ ok: true, format: string, rest: string[] } | { ok: false, error: string }}
 */
export function parseFormat(argv) {
  let format = null;
  let sawJson = false;
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') { sawJson = true; continue; }
    if (a === '--format') {
      const v = argv[i + 1];
      if (v === undefined || !VALID_FORMATS.has(v)) {
        return { ok: false, error: `[kb-cli] --format 需要值 raw|json|tag，收到: ${v ?? '(空)'}` };
      }
      if (format !== null && format !== v) {
        return { ok: false, error: '[kb-cli] --format 指定了多个不同值' };
      }
      format = v;
      i++; // 吃掉值 token
      continue;
    }
    if (a.startsWith('--format=')) {
      const v = a.slice('--format='.length);
      if (!VALID_FORMATS.has(v)) {
        return { ok: false, error: `[kb-cli] --format 非法值: ${v}（需 raw|json|tag）` };
      }
      if (format !== null && format !== v) {
        return { ok: false, error: '[kb-cli] --format 指定了多个不同值' };
      }
      format = v;
      continue;
    }
    rest.push(a);
  }
  if (sawJson && format !== null && format !== 'json') {
    return { ok: false, error: '[kb-cli] --json 与 --format 冲突，请只用其一' };
  }
  if (sawJson) format = 'json';
  return { ok: true, format: format ?? DEFAULT_FORMAT, rest };
}

/** 转义 XML 属性值（受控 slug 亦做最小防御）。 @param {string} s @returns {string} */
function escapeAttr(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * 薄包裹：单 root <x-kb …> 承载机器元数据属性，body 逐字不变。
 *
 * @param {{ cmd: string, id?: string, kind: string, body: string, v?: string }} spec
 * @returns {string}
 */
export function wrapTag({ cmd, id, kind, body, v = '1' }) {
  const attrs = [
    `cmd="${escapeAttr(cmd)}"`,
    id ? `id="${escapeAttr(id)}"` : null,
    `kind="${escapeAttr(kind)}"`,
    `v="${escapeAttr(v)}"`,
  ].filter(Boolean).join(' ');
  return `<x-kb ${attrs}>\n${body}\n</x-kb>`;
}
```

- [ ] **Step 4: 运行测试确认通过（仅单元部分；CLI 集成用例在后续 Task 加入）**

Run: `node tests/format.test.mjs`
Expected: PASS — 11 passed, 0 failed。

- [ ] **Step 5: Commit**

```bash
git add cli/lib/kb-format.mjs tests/format.test.mjs
git commit -m "feat(cli): 加 --format 形态轴解析 + tag 薄包裹纯函数库"
```

---

### Task 2: dispatcher 接入 `--format`（kb-cli.mjs）

**Files:**
- Modify: `cli/kb-cli.mjs:27-29`（解析）、`:49-109`（透传）

- [ ] **Step 1: 写失败的 CLI 集成测试**（追加到 `tests/format.test.mjs`，在 `console.log(\`\n${pass}...\`)` 之前插入）

```js
// ---- dispatcher：别名 / 冲突 / 非披露 verb 守卫 ----
test('CLI --json 仍工作（别名），与旧输出一致', () => {
  const a = runCli(['scenarios', '--json']);
  const b = runCli(['scenarios', '--format', 'json']);
  assert.equal(a.status, 0);
  assert.equal(b.status, 0);
  assert.equal(b.stdout, a.stdout);
  JSON.parse(a.stdout); // 可解析
});

test('CLI --format raw 与默认逐字节相同（回归锁）', () => {
  const def = runCli(['scenarios']);
  const raw = runCli(['scenarios', '--format', 'raw']);
  assert.equal(raw.stdout, def.stdout);
});

test('CLI 非法 --format → exit 非 0', () => {
  const r = runCli(['scenarios', '--format', 'bogus']);
  assert.notEqual(r.status, 0);
});

test('CLI --json + --format 冲突 → exit 非 0', () => {
  const r = runCli(['scenario', 'fix-bug', '--json', '--format', 'tag']);
  assert.notEqual(r.status, 0);
});

test('CLI 非披露 verb 对 --format tag 报错（validate）', () => {
  const r = runCli(['validate', '--format', 'tag']);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /不支持|tag/);
});
```

- [ ] **Step 2: 运行确认失败**

Run: `node tests/format.test.mjs`
Expected: FAIL — 例如「非法 --format」仍 exit 0（dispatcher 尚未接入），冲突用例不报错等。

- [ ] **Step 3: 改 dispatcher 解析头**

在 `cli/kb-cli.mjs` 顶部 import 区加：

```js
import { parseFormat, TAG_VERBS } from './lib/kb-format.mjs';
```

将 `cli/kb-cli.mjs:27-29`：

```js
const [cmd, ...rest] = process.argv.slice(2);
const wantJson = rest.includes('--json');
const filteredRest = rest.filter((a) => a !== '--json');
```

替换为：

```js
const [cmd, ...rest] = process.argv.slice(2);
const parsedFormat = parseFormat(rest);
if (!parsedFormat.ok) {
  console.error(parsedFormat.error);
  process.exit(1);
}
const format = parsedFormat.format;
// tag 仅限披露/get verb；非披露 verb 对 --format tag 显式报错，不静默忽略。
if (format === 'tag' && !TAG_VERBS.has(cmd)) {
  console.error(`[kb-cli] 命令「${cmd}」不支持 --format tag（仅 ${[...TAG_VERBS].join(' / ')} 支持）`);
  process.exit(1);
}
const wantJson = format === 'json';
const filteredRest = parsedFormat.rest;
```

- [ ] **Step 4: 透传 format 给披露命令**

在 `cli/kb-cli.mjs` 四处披露命令调用补 `format`（其余非披露命令保持 `{ wantJson }` 不变）：

- `:52` `runValidateCli(filteredRest, { wantJson })` → 不变（validate 非披露，`--format tag` 已在守卫拦截）。
- `:77` `runChainsCli(filteredRest, { wantJson })` → `runChainsCli(filteredRest, { format, wantJson })`
- `:83` `runScenariosCli(filteredRest, { wantJson })` → `runScenariosCli(filteredRest, { format, wantJson })`
- `:89` `runScenarioCli(filteredRest, { wantJson })` → `runScenarioCli(filteredRest, { format, wantJson })`
- `:102` `runAttentionCli(statusFiltered, { wantJson })` → 不变（attention 非披露，json-only）。
- `:108` `runSkillsCli(filteredRest, { wantJson })` → `runSkillsCli(filteredRest, { format, wantJson })`

> 注：命令内部会以 `opts.format ?? (opts.wantJson ? 'json' : 'raw')` 兜底，故此步只需补 `format`。tag 分支在 Task 3–5 落地；本步 CLI 集成测试里 tag 相关断言尚未加入，仅验证别名/冲突/守卫/回归。

- [ ] **Step 5: 运行确认通过**

Run: `node tests/format.test.mjs`
Expected: PASS — 单元 11 + dispatcher 5 = 16 passed, 0 failed。

- [ ] **Step 6: 回归——既有 CLI 测试不破**

Run: `pnpm run test:cli && pnpm run test:skills`
Expected: 两个测试文件均 `0 failed`（`--json` 别名 + `wantJson` 垫片保证既有行为不变）。

- [ ] **Step 7: Commit**

```bash
git add cli/kb-cli.mjs tests/format.test.mjs
git commit -m "feat(cli): dispatcher 集中解析 --format，--json 降为别名 + 非披露 verb 守卫"
```

---

### Task 3: `scenarios` / `scenario` 的 tag 分支

**Files:**
- Modify: `cli/commands/kb-topology-scenarios.mjs:27-56`（scenarios）、`:65-144`（scenario）
- Test: `tests/format.test.mjs`

- [ ] **Step 1: 写失败的 tag 测试**（追加到 `tests/format.test.mjs`，在 summary 前）

```js
// ---- scenarios / scenario tag ----
test('scenarios --format tag：<x-kb cmd=scenarios kind=menu> 包裹菜单', () => {
  const r = runCli(['scenarios', '--format', 'tag']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^<x-kb cmd="scenarios" kind="menu" v="1">\n/);
  assert.match(r.stdout, /\n<\/x-kb>\n?$/);
  assert.match(r.stdout, /fix-bug\t/); // body 逐字含菜单行
});

test('scenario <id> --format tag：kind=disclose 带 id', () => {
  const r = runCli(['scenario', 'fix-bug', '--format', 'tag']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^<x-kb cmd="scenario" id="fix-bug" kind="disclose" v="1">\n/);
  assert.match(r.stdout, /场景: fix-bug/);
});

test('scenario <id> --print --format tag：kind=steer，body 为反向提示', () => {
  const r = runCli(['scenario', 'fix-bug', '--print', '--format', 'tag']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^<x-kb cmd="scenario" id="fix-bug" kind="steer" v="1">\n/);
  assert.match(r.stdout, /请打印以上链节并继续。/);
  assert.doesNotMatch(r.stdout, /场景: fix-bug/); // steer 只含反向提示，不含人读详情
});

test('scenario --format raw 与默认逐字节相同（回归锁）', () => {
  const def = runCli(['scenario', 'fix-bug']);
  const raw = runCli(['scenario', 'fix-bug', '--format', 'raw']);
  assert.equal(raw.stdout, def.stdout);
  const defP = runCli(['scenario', 'fix-bug', '--print']);
  const rawP = runCli(['scenario', 'fix-bug', '--print', '--format', 'raw']);
  assert.equal(rawP.stdout, defP.stdout);
});
```

- [ ] **Step 2: 运行确认失败**

Run: `node tests/format.test.mjs`
Expected: FAIL — tag 用例拿到未包裹的 raw 文本（tag 分支未实现）。

- [ ] **Step 3: 实现 scenarios tag 分支**

在 `cli/commands/kb-topology-scenarios.mjs` 顶部 import 补：

```js
import { wrapTag } from '../lib/kb-format.mjs';
```

`runScenariosCli`（`:27-56`）头部改：

```js
export function runScenariosCli(args, opts = {}) {
  const format = opts.format ?? (opts.wantJson ? 'json' : 'raw');
  const wantJson = format === 'json';
```

其 raw 输出段（`:52-55` 的 `for...console.log`）替换为：

```js
  if (format === 'tag') {
    const body = scenarios.map((s) => `${s.id}\t${s.label}`).join('\n');
    console.log(wrapTag({ cmd: 'scenarios', kind: 'menu', body }));
    return 0;
  }
  for (const s of scenarios) {
    console.log(`${s.id}\t${s.label}`);
  }
  return 0;
```

- [ ] **Step 4: 实现 scenario tag 分支**

`runScenarioCli`（`:65-66`）头部改：

```js
export function runScenarioCli(args, opts = {}) {
  const format = opts.format ?? (opts.wantJson ? 'json' : 'raw');
  const wantJson = format === 'json';
  const wantPrint = args.includes('--print');
```

将末段 `:126-143`（人类可读 + `if (wantPrint)` steer）替换为：

```js
  // steer 反向提示块：DRY——tag steer 分支与 raw --print 共用。
  const steerLines = chainInfo
    .map((c, i) => `  ${i + 1}. ${c.id}  [${c.kind} · ${c.mode}]`)
    .join('\n');
  const steerBlock = `**[${getRouterId(loaded.data)}]** 场景「${scenario.id}」编排链如下，请逐跳执行：\n${steerLines}\n请打印以上链节并继续。`;

  if (format === 'tag') {
    if (wantPrint) {
      console.log(wrapTag({ cmd: 'scenario', id: scenario.id, kind: 'steer', body: steerBlock }));
    } else {
      const detail = [
        `场景: ${scenario.id}`,
        `标签: ${scenario.label ?? '—'}`,
        `编排链 (${chainInfo.length} 跳):`,
        ...chainInfo.map((c, i) => `  ${i + 1}. ${c.id}  [${c.kind} · ${c.mode}]`),
      ].join('\n');
      console.log(wrapTag({ cmd: 'scenario', id: scenario.id, kind: 'disclose', body: detail }));
    }
    return 0;
  }

  // 人类可读（raw，逐字保持原行为）
  console.log(`场景: ${scenario.id}`);
  console.log(`标签: ${scenario.label ?? '—'}`);
  console.log(`编排链 (${chainInfo.length} 跳):`);
  for (let i = 0; i < chainInfo.length; i++) {
    const c = chainInfo[i];
    console.log(`  ${i + 1}. ${c.id}  [${c.kind} · ${c.mode}]`);
  }

  if (wantPrint) {
    console.log(`\n${steerBlock}`);
  }

  return 0;
```

- [ ] **Step 5: 运行确认通过 + 回归**

Run: `node tests/format.test.mjs && pnpm run test:cli`
Expected: 两者均 `0 failed`（tag 用例通过；raw 逐字节回归锁通过；cli.test.mjs 既有 scenarios/scenario 用例不破）。

- [ ] **Step 6: Commit**

```bash
git add cli/commands/kb-topology-scenarios.mjs tests/format.test.mjs
git commit -m "feat(cli): scenarios/scenario 加 --format tag 分支（menu/disclose/steer）"
```

---

### Task 4: `chains` 的 tag 分支

**Files:**
- Modify: `cli/commands/kb-topology-chains.mjs:147-173`
- Test: `tests/format.test.mjs`

- [ ] **Step 1: 写失败的 tag 测试**（追加）

```js
// ---- chains tag ----
test('chains --format tag：kind=catalog 包裹目录', () => {
  const r = runCli(['chains', '--format', 'tag']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^<x-kb cmd="chains" kind="catalog" v="1">\n/);
  assert.match(r.stdout, /链谱模板/); // body 逐字
});

test('chains --format raw 与默认逐字节相同（回归锁）', () => {
  const def = runCli(['chains']);
  const raw = runCli(['chains', '--format', 'raw']);
  assert.equal(raw.stdout, def.stdout);
});
```

- [ ] **Step 2: 运行确认失败**

Run: `node tests/format.test.mjs`
Expected: FAIL — chains tag 用例拿到未包裹目录。

- [ ] **Step 3: 实现**

在 `cli/commands/kb-topology-chains.mjs` 顶部 import 补：

```js
import { wrapTag } from '../lib/kb-format.mjs';
```

`runChainsCli`（`:147-148`）头部改：

```js
export function runChainsCli(args, opts = {}) {
  const format = opts.format ?? (opts.wantJson ? 'json' : 'raw');
  const wantJson = format === 'json';
```

将 `:160-172`（`--status` / json / 人类可读三段）替换为：

```js
  if (args.includes('--status')) {
    const status = renderStatus();
    if (!status) return 0; // 无实例：与原行为一致，不输出
    console.log(format === 'tag' ? wrapTag({ cmd: 'chains', kind: 'status', body: status }) : status);
    return 0;
  }

  if (wantJson) {
    console.log(JSON.stringify(buildJson(topology, args), null, 2));
    return 0;
  }

  const body = renderHuman(topology, args);
  console.log(format === 'tag' ? wrapTag({ cmd: 'chains', kind: 'catalog', body }) : body);
  return 0;
```

- [ ] **Step 4: 运行确认通过 + 回归**

Run: `node tests/format.test.mjs && pnpm run test:cli`
Expected: 两者均 `0 failed`。

- [ ] **Step 5: Commit**

```bash
git add cli/commands/kb-topology-chains.mjs tests/format.test.mjs
git commit -m "feat(cli): chains 加 --format tag 分支（catalog/status）"
```

---

### Task 5: `skills` 的 tag 分支

**Files:**
- Modify: `cli/commands/kb-topology-skills.mjs:63-104`
- Test: `tests/format.test.mjs`

- [ ] **Step 1: 写失败的 tag 测试**（追加）

```js
// ---- skills tag ----
test('skills list --format tag：kind=menu', () => {
  const r = runCli(['skills', 'list', '--format', 'tag']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^<x-kb cmd="skills" kind="menu" v="1">\n/);
  assert.match(r.stdout, /core\t/);
});

test('skills get core --format tag：kind=disclose 带 id=core', () => {
  const r = runCli(['skills', 'get', 'core', '--format', 'tag']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^<x-kb cmd="skills" id="core" kind="disclose" v="1">\n/);
  assert.match(r.stdout, /动词全集/); // 正文逐字
});

test('skills get core --format raw 与默认逐字节相同（回归锁）', () => {
  const def = runCli(['skills', 'get', 'core']);
  const raw = runCli(['skills', 'get', 'core', '--format', 'raw']);
  assert.equal(raw.stdout, def.stdout);
});
```

- [ ] **Step 2: 运行确认失败**

Run: `node tests/format.test.mjs`
Expected: FAIL — skills tag 用例拿到未包裹正文。

- [ ] **Step 3: 实现**

在 `cli/commands/kb-topology-skills.mjs` 顶部 import 补：

```js
import { wrapTag } from '../lib/kb-format.mjs';
```

`runSkillsCli`（`:63-65`）头部改：

```js
export function runSkillsCli(args, opts = {}) {
  const format = opts.format ?? (opts.wantJson ? 'json' : 'raw');
  const wantJson = format === 'json';
  const dir = opts.skillsDataDir ?? DEFAULT_SKILLS_DATA_DIR;
```

list 段（`:70-78` 的 `if (!sub || sub === 'list')` 体）替换为：

```js
  if (!sub || sub === 'list') {
    const topics = listSkillTopics(dir);
    if (wantJson) {
      console.log(JSON.stringify(topics.map(({ id, description }) => ({ id, description })), null, 2));
      return 0;
    }
    if (format === 'tag') {
      const body = topics.map((t) => `${t.id}\t${t.description}`).join('\n');
      console.log(wrapTag({ cmd: 'skills', kind: 'menu', body }));
      return 0;
    }
    for (const t of topics) console.log(`${t.id}\t${t.description}`);
    return 0;
  }
```

get 段成功输出（`:97-102`）替换为：

```js
    const { front, body } = parseSkillDoc(readFileSync(topic.path, 'utf-8'));
    if (wantJson) {
      console.log(JSON.stringify({ id: topic.id, description: front.description ?? '', body: body.trimEnd() }, null, 2));
      return 0;
    }
    const out = body.trimEnd();
    console.log(format === 'tag' ? wrapTag({ cmd: 'skills', id: topic.id, kind: 'disclose', body: out }) : out);
    return 0;
```

> 错误分支（未知 topic / 未知 sub）保持不变：错误走 `console.error`（stderr）或 `--json` 错误对象，**不包 tag**（错误非披露载荷）。

- [ ] **Step 4: 运行确认通过 + 回归**

Run: `node tests/format.test.mjs && pnpm run test:skills`
Expected: 两者均 `0 failed`。

- [ ] **Step 5: Commit**

```bash
git add cli/commands/kb-topology-skills.mjs tests/format.test.mjs
git commit -m "feat(cli): skills list/get 加 --format tag 分支"
```

---

### Task 6: 纳入聚合 check + 文档 + 全绿验收

**Files:**
- Modify: `package.json:20,31`
- Modify: `docs/guide/cli/commands.md`

- [ ] **Step 1: 加 test:format 脚本**

`package.json` 的 scripts 里，`"test:skills"` 行后加：

```json
    "test:format": "node tests/format.test.mjs",
```

并把 `test:format` 纳入 `check` 聚合链——在 `"check"` 值中 `pnpm run test:skills &&` 之后插入 `pnpm run test:format &&`。

- [ ] **Step 2: 文档化 --format**

在 `docs/guide/cli/commands.md` 披露 verb（scenarios / scenario / chains / skills）章节补一段（放在文件"通用选项"或各 verb 选项处）：

```markdown
### `--format raw|json|tag`（披露/get verb 通用）

统一输出形态轴，适用于 `scenarios` / `scenario` / `chains` / `skills`：

- `raw`（默认）——人类可读文本，无兼容承诺。
- `json`——结构化；`--json` 是 `--format json` 的别名。
- `tag`——薄边界包裹 `<x-kb cmd id kind v>…</x-kb>`，body 即对应 raw 文本；供消费方/hook 从边界干净切出 x-kb 输出。

`--json` 与 `--format` 不可同用；非披露 verb（validate/flow/attention…）对 `--format tag` 报错。
```

- [ ] **Step 3: 全绿验收**

Run: `pnpm run check`
Expected: 全链 `0 failed` / 全绿，含新 `test:format`。若 `check:consistency` 因文档新增段报不一致，按其提示对齐（本改动不动 topology/场景/链谱真相源，通常不触发）。

- [ ] **Step 4: 端到端手验四形态**

Run:
```bash
node cli/kb-cli.mjs scenario fix-bug --format tag
node cli/kb-cli.mjs scenario fix-bug --print --format tag
node cli/kb-cli.mjs chains --format tag
node cli/kb-cli.mjs skills get core --format tag
node cli/kb-cli.mjs scenarios            # 默认 raw，与改动前一致
node cli/kb-cli.mjs validate --format tag # 预期非 0 报错
```
Expected: 前四条输出 `<x-kb …>` 包裹；`scenarios` 无包裹（默认 raw）；`validate --format tag` 报「不支持」并非零退出。

- [ ] **Step 5: Commit**

```bash
git add package.json docs/guide/cli/commands.md
git commit -m "test(cli): test:format 纳入 check 聚合 + docs 文档化 --format 轴"
```

---

## 自审（写完对照 spec）

- **Spec 覆盖：** `--format` 轴解析（Task 1–2）✓；`--json` 别名 + 冲突（Task 1–2）✓；薄包裹属性/kind 词表（Task 1、3–5）✓；4 披露 verb 作用域 + 非披露报错（Task 2）✓；raw/json 逐字节兼容锁（Task 3–5 回归用例）✓；attention json-only 不动（Task 2 透传保持）✓；非目标（tag≠可解析、raw 无兼容承诺）——不需代码，文档 Task 6 已述 ✓；阶段二（hook 退 stripMarkers）/阶段三（切默认）——**不在本计划**，spec §6 明确分阶段。
- **占位扫描：** 无 TBD/TODO；每个改动步给出完整代码与预期。
- **类型/命名一致：** `parseFormat` 返回 `{ ok, format, rest }` 全程一致；`wrapTag({cmd,id,kind,body,v})` 各调用点签名一致；`TAG_VERBS` 成员与守卫、dispatcher、测试断言一致（chains/scenario/scenarios/skills）；命令内兜底 `opts.format ?? (opts.wantJson ? 'json':'raw')` 四处一致。
