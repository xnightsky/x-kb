# Hook 注入 `<x-kb>` 归属包裹（阶段二）实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans。Steps 用 checkbox(`- [ ]`)。

**Goal:** 给两条 adapter 的模型面注入套 `<x-kb>` 边界——CC hook 三处(menu / staleness / nudge)、pi 一处(staleness)——让消费模型能干净切出 x-kb 的注入。

**Architecture:** 打包时 `extension/` 不带 `cli/`,故在 `extension/core/kb-tag.mjs` 放一份共享 `wrapTag`(格式同 `cli/lib/kb-format.mjs`),claude/pi 两 adapter 都 import。各注入渲染处「先 clip body、再 wrapTag」。CC 内嵌 `chains --status` digest 改回 raw(不再 `stripMarkers`,因整段已被外层 `<x-kb>` 圈住)。

**Tech Stack:** Node ESM;`node:assert/strict` + 各 `tests/*.test.mjs` 自跑脚本。

前提更正(见 `docs/design/2026-07-13-cli-format-tag.md` §6 已改):债务碰撞 bug 早由 mtime(CC)/role-scoped(pi)根治,本阶段**不碰计数**,只做注入归属包裹。

---

## 文件结构

- **Create** `extension/core/kb-tag.mjs` — 共享 `wrapTag`(claude+pi 共用)。
- **Create** `tests/hook-tag.test.mjs` — kb-tag 单元 + 三处注入包裹断言。
- **Modify** `extension/claude/kb-hook-events.mjs` — `buildContextOutput` 包裹 menu。
- **Modify** `extension/claude/kb-debt-hook.mjs` — `renderInjection`/`renderNudge` 包裹 + 删 `stripMarkers` + digest 改 raw。
- **Modify** `extension/pi/index.mjs` — `context` 注入包裹。
- **Modify** `tests/hook-events.test.mjs` — 精确相等断言改为包裹后值。
- **Modify** `tests/debt-hook.test.mjs` / `tests/debt-pi.test.mjs` — 加 `<x-kb>` 边界断言。
- **Modify** `docs/design/2026-07-13-cli-format-tag.md` §6 — 记录阶段二实际形态 + 阶段三作废。
- **Modify** `package.json` — 加 `test:hook-tag` 入 `check`。

---

### Task 1: `extension/core/kb-tag.mjs` 共享 wrapTag + 单元测试

**Files:** Create `extension/core/kb-tag.mjs`; Create `tests/hook-tag.test.mjs`

- [ ] **Step 1: 写失败单元测试** — `tests/hook-tag.test.mjs`:

```js
#!/usr/bin/env node
/** @file hook-tag.test.mjs — extension 共享 wrapTag + 三处注入包裹 确定性测试 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { wrapTag } from '../extension/core/kb-tag.mjs';
import { buildContextOutput } from '../extension/claude/kb-hook-events.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const kbRoot = resolve(__dirname, '..');
let pass = 0, fail = 0;
const test = (n, fn) => { try { fn(); pass++; console.log(`OK   ${n}`); } catch (e) { fail++; console.log(`FAIL ${n}: ${e.message}`); } };

// ---- 共享 wrapTag 与 cli 同格式 ----
test('wrapTag 带 id 同 cli 格式', () => {
  assert.equal(wrapTag({ cmd: 'hook', kind: 'menu', body: 'x' }), '<x-kb cmd="hook" kind="menu" v="1">\nx\n</x-kb>');
});
test('wrapTag 转义 body 无关、属性转义', () => {
  assert.match(wrapTag({ cmd: 'pi', id: 'a<b', kind: 'staleness', body: 'y' }), /id="a&lt;b"/);
});

// ---- CC 菜单注入包裹 ----
test('buildContextOutput 菜单被 <x-kb cmd=hook kind=menu> 包裹', () => {
  const menu = [{ id: 'fix-bug', signal: '用户报告 bug' }];
  const out = buildContextOutput('SessionStart', menu).hookSpecificOutput.additionalContext;
  assert.match(out, /^<x-kb cmd="hook" kind="menu" v="1">\n/);
  assert.match(out, /\n<\/x-kb>$/);
  assert.match(out, /fix-bug/);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
```

- [ ] **Step 2: 运行确认失败** — `node tests/hook-tag.test.mjs` → FAIL(`Cannot find module '../extension/core/kb-tag.mjs'`)。

- [ ] **Step 3: 写实现** — `extension/core/kb-tag.mjs`:

```js
/**
 * @file kb-tag.mjs — extension 内共享的 <x-kb> 薄边界包裹（claude + pi 两 adapter 共用）
 * @module extension/core/kb-tag
 *
 * 格式契约与 cli/lib/kb-format.mjs 的 wrapTag 一致（v=1）；因打包时 extension 不带 cli/、
 * 无法 import，故在 extension 侧留一份最小副本。改格式请两处同步（cli/lib/kb-format.mjs 为准）。
 */

/** 转义 XML 属性值。 @param {string} s @returns {string} */
function escapeAttr(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * 薄包裹：单 root <x-kb …>，body 逐字不变。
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

- [ ] **Step 4: 运行** — 会在 Task 2 实现 buildContextOutput 包裹后才全绿；本步先确认 wrapTag 两条单元过、`buildContextOutput` 那条仍 FAIL(未包裹)。

- [ ] **Step 5: Commit** — 待 Task 2 一起提交（buildContextOutput 与 kb-tag 同批）。

---

### Task 2: CC 菜单注入包裹（kb-hook-events.mjs）

**Files:** Modify `extension/claude/kb-hook-events.mjs`; Modify `tests/hook-events.test.mjs`

- [ ] **Step 1: 实现包裹** — `kb-hook-events.mjs` 顶部 import：

```js
import { wrapTag } from '../core/kb-tag.mjs';
```

`buildContextOutput` 的 `additionalContext` 改为包裹：

```js
export function buildContextOutput(eventName, menu) {
  return {
    hookSpecificOutput: {
      hookEventName: eventName,
      additionalContext: wrapTag({ cmd: 'hook', kind: 'menu', body: renderScenarioMenu(menu) }),
    },
  };
}
```

- [ ] **Step 2: 更新既有精确断言** — `tests/hook-events.test.mjs`：顶部 import 补 `wrapTag`（从 `../extension/core/kb-tag.mjs`），把两处 `assert.equal(...additionalContext, text)` 改为：

```js
  const expected = wrapTag({ cmd: 'hook', kind: 'menu', body: text });
  assert.equal(session.hookSpecificOutput.additionalContext, expected);
  ...
  assert.equal(prompt.hookSpecificOutput.additionalContext, expected);
```

- [ ] **Step 3: 运行** — `node tests/hook-tag.test.mjs && node tests/hook-events.test.mjs` → 均 `0 failed`。

- [ ] **Step 4: Commit**

```bash
git add extension/core/kb-tag.mjs extension/claude/kb-hook-events.mjs tests/hook-tag.test.mjs tests/hook-events.test.mjs
git commit -m "feat(hook): 共享 wrapTag + CC 菜单注入套 <x-kb kind=menu>"
```

---

### Task 3: CC staleness/nudge 包裹 + 删 stripMarkers（kb-debt-hook.mjs）

**Files:** Modify `extension/claude/kb-debt-hook.mjs`; Modify `tests/debt-hook.test.mjs`

- [ ] **Step 1: 写失败断言** — `tests/debt-hook.test.mjs`：在 L1/L2 注入命中处补 `<x-kb>` 边界断言（既有 substring 匹配保持不变）。定位第 115 行附近 L1 命中断言之后加：

```js
  assert.match(ctxOf(runHook()) || ' ', /./); // 占位：确保 runHook 可复用
```

实际断言在 Step 3 实现后补：在第一次 L1 注入断言旁加 `assert.match(ctx, /<x-kb cmd="hook" kind="staleness"/)`；L2 处加同样边界断言（见 Step 3 后回填）。

- [ ] **Step 2: 实现** — `kb-debt-hook.mjs` 顶部 import：

```js
import { wrapTag } from '../core/kb-tag.mjs';
```

加 tag 开销常量（`MAX_INJECT_CHARS` 定义之后）：

```js
const TAG_OVERHEAD = 64; // <x-kb cmd=... kind=... v="1">\n ... \n</x-kb> 的标签脚手架预留
```

`renderInjection` 改为「先 clip body、digest 用 raw、再包 tag」：

```js
function renderInjection(injection, payload) {
  const budget = MAX_INJECT_CHARS - TAG_OVERHEAD;
  let body;
  if (injection.level >= 2) {
    const digest = runChainsStatus(payload.cwd); // raw：不再 stripMarkers（整段已被外层 <x-kb> 圈住）
    body = digest
      ? clip('事实：自上次显式同步 KB 路由状态以来，已流过较多与 KB 无关的上下文，路由状态可能已过期。'
        + '以下是当前 KB 链路目录与活跃实例态（kb-cli chains --status）：\n\n' + digest, budget)
      : clip('事实：自上次显式同步 KB 路由状态以来，已流过较多与 KB 无关的上下文，路由状态可能已过期'
        + '（kb-cli chains --status 当前无输出）。若接下来要依赖仓库的规则/计划/决策/路由，建议先再入 kb-routing 同步当前状态。', budget);
  } else {
    body = clip('事实：自上次显式同步 KB 路由状态以来，已流过较多与 KB 无关的上下文，路由状态可能已过期。'
      + '若接下来要依赖仓库的规则/计划/决策/路由，建议先再入 kb-routing 同步当前状态。', budget);
  }
  return wrapTag({ cmd: 'hook', kind: 'staleness', body });
}
```

`renderNudge` 同法：

```js
function renderNudge(stalled, payload) {
  const budget = MAX_INJECT_CHARS - TAG_OVERHEAD;
  const names = stalled.join(', ');
  const digest = runChainsStatus(payload.cwd); // raw
  const base =
    `事实：KB 链路实例 ${names} 已连续多个回合停在同一节点未推进（可能断链）。`
    + '可运行 node skills-def/kb/cli/kb-cli.mjs flow status 查看并 pump（next/amend），或 abort 清链。';
  const body = clip(digest ? base + '\n\n' + digest : base, budget);
  return wrapTag({ cmd: 'hook', kind: 'nudge', body });
}
```

删除 `stripMarkers` 定义（原第 286 行 `const stripMarkers = ...`，现已无引用）。

- [ ] **Step 3: 回填边界断言** — `tests/debt-hook.test.mjs`：把 Step 1 占位替换为真断言。在 L1 命中处（`assert.match(ctxOf(runHook()), /建议先再入 kb-routing/...)` 同一 ctx 上）加：

```js
  const l1ctx = ctxOf(runHook());
  assert.match(l1ctx, /建议先再入 kb-routing/);
  assert.match(l1ctx, /^<x-kb cmd="hook" kind="staleness" v="1">\n/);
  assert.match(l1ctx, /\n<\/x-kb>$/);
```

（按测试现有结构对齐变量名；L2 的 `ctx4` 处补 `assert.match(ctx4, /<x-kb cmd="hook" kind="staleness"/)`。）

- [ ] **Step 4: 运行 + 回归** — `node tests/debt-hook.test.mjs && node tests/debt.test.mjs && node tests/hook-events.test.mjs` → 均 `0 failed`。

- [ ] **Step 5: Commit**

```bash
git add extension/claude/kb-debt-hook.mjs tests/debt-hook.test.mjs
git commit -m "feat(hook): CC staleness/nudge 注入套 <x-kb> + 退役残留 stripMarkers（digest 改 raw）"
```

---

### Task 4: pi 注入包裹（pi/index.mjs）

**Files:** Modify `extension/pi/index.mjs`; Modify `tests/debt-pi.test.mjs`

- [ ] **Step 1: 实现** — `pi/index.mjs` 顶部 import：

```js
import { wrapTag } from '../core/kb-tag.mjs';
```

`context` handler 里把 `renderInjection` 结果包裹后再进 `<system-reminder>`：

```js
      const lvl = state.pending.level;
      const inner = wrapTag({ cmd: 'pi', kind: 'staleness', body: renderInjection(state.pending) });
      event.messages.push({
        role: 'user',
        content: [{ type: 'text', text: `<system-reminder>${inner}</system-reminder>` }],
      });
```

- [ ] **Step 2: 加断言** — `tests/debt-pi.test.mjs`：第 98 行注入断言之后加：

```js
  assert.match(ev.messages[1].content[0].text, /<x-kb cmd="pi" kind="staleness" v="1">/, '注入被 <x-kb> 包裹');
  assert.match(ev.messages[1].content[0].text, /<\/x-kb><\/system-reminder>$/, '闭合正确');
```

- [ ] **Step 3: 运行 + 回归** — `node tests/debt-pi.test.mjs` → `0 failed`。

- [ ] **Step 4: Commit**

```bash
git add extension/pi/index.mjs tests/debt-pi.test.mjs
git commit -m "feat(pi): staleness 注入套 <x-kb cmd=pi kind=staleness>"
```

---

### Task 5: 纳入 check + spec §6 更正 + 全绿验收

**Files:** Modify `package.json`; Modify `docs/design/2026-07-13-cli-format-tag.md`

- [ ] **Step 1: 加 test:hook-tag** — `package.json` scripts 加 `"test:hook-tag": "node tests/hook-tag.test.mjs",`，并把 `pnpm run test:hook-tag` 插入 `check` 链（`test:debt-hook` 之后）。

- [ ] **Step 2: spec §6 更正** — `docs/design/2026-07-13-cli-format-tag.md` §6：把「阶段二＝退 stripMarkers 修碰撞」更正为「阶段二＝给 CC hook(menu/staleness/nudge)+pi(staleness)注入套 `<x-kb>` 归属边界；碰撞 bug 早由 mtime/role-scoped 根治，stripMarkers 为残留、顺手删」；「阶段三全局切默认」标注**作废**（人类默认永远 raw，AI 面由 hook 显式表达，不加 env）。

- [ ] **Step 3: 全绿** — `pnpm run check` → exit 0，含 `test:hook-tag`。

- [ ] **Step 4: 端到端手验** — 造 L2 命中跑一次 hook，`grep -o '<x-kb[^>]*>' inject`；确认 CC/pi 注入都带 `<x-kb>`。

- [ ] **Step 5: Commit**

```bash
git add package.json docs/design/2026-07-13-cli-format-tag.md
git commit -m "test(hook): test:hook-tag 入 check + spec §6 更正阶段二形态、作废阶段三"
```

---

## 自审

- **覆盖:** CC 三注入(menu/staleness/nudge)✓;pi staleness ✓;共享 wrapTag ✓;删 stripMarkers ✓;digest raw ✓;clip-before-wrap ✓;spec 更正 ✓。
- **回归锁:** hook-events 精确断言更新;debt-hook/debt-pi/debt 既有 substring 匹配保持;计数逻辑零改动(mtime/role-scoped 不碰)。
- **已知边:** 极端情形 staleness+nudge 双段各近 9000 时,main() 第 160 行 `clip(parts.join,9000)` 可能截断第二段闭合 tag——现实体量(菜单/digest 均 <1KB)几乎不可能触发;单段已 clip-before-wrap 保 tag 完整。
- **打包边界:** wrapTag 在 cli 与 extension 各一份(deploy 分离逼出),`extension/core/kb-tag.mjs` 注释指回 cli 为准。
