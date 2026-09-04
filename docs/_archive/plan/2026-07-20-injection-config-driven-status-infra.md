# 注入配置驱动状态基建 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 [`docs/architecture/injection-config-driven-status.md`](../architecture/injection-config-driven-status.md) 定义的生命周期阶梯（`— / 🚧 / 🔒 / ⚙`）从「文档 + 注释」抬成**代码可辨 + 测试兜底 + CLI 可见**的事实：给能力矩阵加 `configDriven`/`roadmap` 字段、派生状态函数、投影输出与 `injection-policy --explain`/`--status` 渲染、文档表镜像测试。**不碰任何 adapter 运行时**——只做矩阵/校验/文档/渲染。

**Architecture:** 真相住 `extension/core/injection-capability.mjs`（`configDriven` 挂 supported 格、`roadmap` 挂 unsupported 格）；纯派生 `deriveInjectionStatus()` + 字形表住 `cli/lib/kb-injection-policy.mjs`；`injection-policy --explain` 单格显阶梯、`--status` 打全矩阵；`tests/injection-policy.test.mjs` 加不变量 + 文档镜像断言。现状全 `🔒/🚧/🚧°`，无一 `⚙`。

**Tech Stack:** Node ESM、`node:assert/strict`、`spawnSync` 驱动 CLI、`pnpm run check`。

**测试环境脆性：** 聚合校验一律 `X_KB_DIR= pnpm run check`；单测 `X_KB_DIR= node tests/injection-policy.test.mjs`。

**范围硬约束：** 只碰 `extension/core/injection-capability.mjs`、`cli/lib/kb-injection-policy.mjs`、`cli/commands/kb-injection-policy.mjs`、`tests/injection-policy.test.mjs`、状态文档。**不改任何 `extension/*/`（含 pi/claude/kimi/codex）adapter、不改 `kb-debt-core.mjs`。** 每 Task 前 `git diff --stat` 守边界。提交不加 Co-authored-by。

**与其它 plan 的关系（[冲突提示]）：** 本基建须在 [`2026-07-20-pi-staleness-config-driven.md`](2026-07-20-pi-staleness-config-driven.md)（P-Pi）**翻第一格之前落地**——P-Pi 迁移完成时需把 `pi.staleness.configDriven` 翻 `true` + 更新状态文档表那格（🔒→⚙），本基建提供的镜像测试会兜底那次更新。执行顺序：**本基建 → P-Pi**。

---

## File Structure

| 文件 | 职责 | 改动 |
| --- | --- | --- |
| `extension/core/injection-capability.mjs` | 能力矩阵真相 | Task 1（加 `configDriven`/`roadmap` 字段 + 文档注释） |
| `cli/lib/kb-injection-policy.mjs` | 投影 + 派生 | Task 1（`deriveInjectionStatus`/`INJECTION_STATUS_GLYPH`）、Task 2（投影 out 加 `configDriven`） |
| `cli/commands/kb-injection-policy.mjs` | CLI 渲染 | Task 2（`--explain` 显阶梯 + `--status` 全矩阵） |
| `tests/injection-policy.test.mjs` | 确定性测试 | Task 1（不变量）、Task 2（投影/CLI）、Task 3（文档镜像） |
| `docs/architecture/injection-config-driven-status.md` | 状态真相文档 | Task 3（§六 checkbox 勾掉已落地项） |

序：Task 1（字段+派生+不变量）→ Task 2（投影+CLI 渲染）→ Task 3（文档镜像+收尾）。

---

## Task 1: 能力矩阵加 `configDriven`/`roadmap` + 派生函数 + 不变量

**Files:**
- Modify: `extension/core/injection-capability.mjs`（JSDoc + `INJECTION_CAPABILITY` 全块）
- Modify: `cli/lib/kb-injection-policy.mjs`（新增 `deriveInjectionStatus` + `INJECTION_STATUS_GLYPH` 导出）
- Test: `tests/injection-policy.test.mjs`（不变量 + 派生断言）

- [ ] **Step 1: 写失败测试**

`tests/injection-policy.test.mjs`：顶部 import（当前 `import { resolveInjectionPolicy, resolveKindConfig } from '../cli/lib/kb-injection-policy.mjs';`）改为：

```js
import { resolveInjectionPolicy, resolveKindConfig, deriveInjectionStatus, INJECTION_STATUS_GLYPH } from '../cli/lib/kb-injection-policy.mjs';
```

在测试 11（末尾 `validate 闭合 model 维盲区…` 那块）之后追加：

```js
// 12. configDriven/roadmap 字段不变量 + deriveInjectionStatus 派生
try {
  for (const host of INJECTION_HOSTS) {
    for (const kind of INJECTION_KINDS) {
      const cap = INJECTION_CAPABILITY[host][kind];
      if (cap.supported === true) {
        assert.equal(typeof cap.configDriven, 'boolean', `${host}.${kind}: supported → configDriven 须布尔`);
        assert.equal('roadmap' in cap, false, `${host}.${kind}: supported → 不谈 roadmap`);
      } else {
        assert.ok(['todo', 'unverified', 'degraded', 'infeasible'].includes(cap.roadmap), `${host}.${kind}: !supported → roadmap 合法`);
        assert.notEqual(cap.configDriven, true, `${host}.${kind}: !supported → 不可 configDriven`);
      }
    }
  }
  const st = deriveInjectionStatus();
  const cells = INJECTION_HOSTS.flatMap((h) => INJECTION_KINDS.map((k) => st[h][k]));
  assert.equal(cells.includes('config-driven'), false, '现状：一格 ⚙ 都没有');
  assert.equal(st.pi.staleness, 'hardcoded', 'pi staleness = 🔒');
  assert.equal(st.pi.nudge, 'todo', 'pi nudge = 🚧 TODO（能力有未接）');
  assert.equal(st.kimi.staleness, 'unverified', 'kimi staleness = 🚧° 待核');
  assert.equal(st.kimi.nudge, 'degraded', 'kimi nudge = 🚧° 降级');
  assert.equal(st.claude.flowGate, 'hardcoded', 'claude flowGate = 🔒');
  assert.equal(INJECTION_STATUS_GLYPH.hardcoded, '🔒');
  assert.equal(INJECTION_STATUS_GLYPH.todo, '🚧');
  assert.equal(INJECTION_STATUS_GLYPH.unverified, '🚧°');
  ok('configDriven/roadmap 不变量 + deriveInjectionStatus 派生');
} catch (e) { bad('configDriven/roadmap', e); }
```

- [ ] **Step 2: 跑测试确认失败**

Run: `X_KB_DIR= node tests/injection-policy.test.mjs`
Expected: FAIL —— `deriveInjectionStatus is not a function`（未导出）；且字段未加。

- [ ] **Step 3: 能力矩阵加字段**

`extension/core/injection-capability.mjs`：JSDoc（当前 `* adapter × kind → 能力条目：` 那段）改为：

```js
/**
 * adapter × kind → 能力条目：
 * - supported: adapter 代码当前是否已接该 kind（🚧→🔒 轴）；
 * - configDriven: 仅 supported 时有意义——adapter 是否读投影驱动（🔒→⚙ 轴），现全 false；
 * - roadmap: 仅 !supported 时有意义——'todo'（能力已核实未接）｜'unverified'（待核）｜'degraded'（仅降级可行）｜'infeasible'（不可行）；
 * - allowedEvents: 角色 → 允许的宿主事件白名单（配置 events 须为其子集）；
 * - allowedScopes: 仅 nudge 有意义，允许的 scope 集。
 * 阶梯定义见 docs/architecture/injection-config-driven-status.md。
 */
```

`INJECTION_CAPABILITY` 整块（当前 `export const INJECTION_CAPABILITY = Object.freeze({ … });`）替换为：

```js
export const INJECTION_CAPABILITY = Object.freeze({
  claude: {
    bootstrap: { supported: true, configDriven: false, allowedEvents: { emit: ['SessionStart'] } },
    menu: { supported: true, configDriven: false, allowedEvents: { emit: ['SessionStart'] } },
    staleness: { supported: true, configDriven: false, allowedEvents: { inject: ['Stop'], account: ['Stop'] } },
    nudge: { supported: true, configDriven: false, allowedEvents: { check: ['Stop'] }, allowedScopes: ['session'] },
    flowGate: { supported: true, configDriven: false, allowedEvents: { gate: ['PreToolUse'] } },
  },
  pi: {
    bootstrap: { supported: true, configDriven: false, allowedEvents: { emit: ['context'] } },
    menu: { supported: true, configDriven: false, allowedEvents: { emit: ['context'] } },
    staleness: { supported: true, configDriven: false, allowedEvents: { inject: ['context'], account: ['agent_end'] } },
    nudge: { supported: false, roadmap: 'todo', allowedEvents: {} },     // 🚧 能力已核实（agent_settled→sendMessage），adapter 未接（P1）
    flowGate: { supported: false, roadmap: 'todo', allowedEvents: {} },  // 🚧 能力已核实（tool_call→block），adapter 未接（P1）
  },
  kimi: {
    bootstrap: { supported: true, configDriven: false, allowedEvents: { emit: ['UserPromptSubmit'] } },
    menu: { supported: true, configDriven: false, allowedEvents: { emit: ['UserPromptSubmit'] } },
    staleness: { supported: false, roadmap: 'unverified', allowedEvents: {} }, // 🚧° Stop 无 transcript；turns 路径待核（P3）
    nudge: { supported: false, roadmap: 'degraded', allowedEvents: {} },       // 🚧° default 桶无法隔离；global 降级待接（P3）
    flowGate: { supported: true, configDriven: false, allowedEvents: { gate: ['PreToolUse'] } },
  },
});
```

- [ ] **Step 4: 加派生函数 + 字形表**

`cli/lib/kb-injection-policy.mjs`：在 `deriveMode` 函数之后（`resolveInjectionPolicy` 之前）加：

```js
/** 状态 → 字形（与 docs/architecture/injection-config-driven-status.md 图例一致）。 */
export const INJECTION_STATUS_GLYPH = Object.freeze({
  'config-driven': '⚙', hardcoded: '🔒', todo: '🚧', unverified: '🚧°', degraded: '🚧°', infeasible: '—',
});

/**
 * 派生每个 (host, kind) 在生命周期阶梯的状态：
 * supported → 'config-driven'（读投影）｜'hardcoded'（硬编码）；!supported → roadmap（'todo'/'unverified'/'degraded'/'infeasible'）。
 * @param {object} [capability=INJECTION_CAPABILITY]
 * @returns {Record<string, Record<string, string>>}
 */
export function deriveInjectionStatus(capability = INJECTION_CAPABILITY) {
  const out = {};
  for (const host of Object.keys(capability)) {
    out[host] = {};
    for (const kind of INJECTION_KINDS) {
      const cap = capability[host]?.[kind] ?? {};
      out[host][kind] = cap.supported === true
        ? (cap.configDriven === true ? 'config-driven' : 'hardcoded')
        : (cap.roadmap ?? 'infeasible');
    }
  }
  return out;
}
```

- [ ] **Step 5: 跑测试确认通过**

Run: `X_KB_DIR= node tests/injection-policy.test.mjs`
Expected: PASS —— `13 passed, 0 failed`（原 12 + 新用例）。

- [ ] **Step 6: 全量 + 提交**

Run: `X_KB_DIR= pnpm run check`（EXIT=0）；`git diff --stat`（仅 `injection-capability.mjs`、`kb-injection-policy.mjs`、`injection-policy.test.mjs`；**无 `extension/claude|pi|kimi`**）

```bash
git add extension/core/injection-capability.mjs cli/lib/kb-injection-policy.mjs tests/injection-policy.test.mjs
git commit -m "feat(injection): 能力矩阵加 configDriven/roadmap 字段 + deriveInjectionStatus 派生"
```

---

## Task 2: 投影输出 configDriven + `--explain` 显阶梯 + `--status` 全矩阵

**Files:**
- Modify: `cli/lib/kb-injection-policy.mjs`（`resolveInjectionPolicy` 每 kind out 加 `configDriven`）
- Modify: `cli/commands/kb-injection-policy.mjs`（imports + `--status` 分支 + `--explain` 阶梯字形）
- Test: `tests/injection-policy.test.mjs`（投影字段 + CLI 渲染）

- [ ] **Step 1: 写失败测试**

`tests/injection-policy.test.mjs`：

(a) 测试 2（claude 投影）中，`assert.equal(p.kinds.bootstrap.mode, 'emit');` 之后追加：

```js
  assert.equal(p.kinds.staleness.configDriven, false, '投影输出含 configDriven（现 false）');
```

(b) `--explain` 用例（当前断言 `mode=EMIT` 那段）追加：

```js
  assert.match(res.stdout, /staleness\s+🔒 hardcoded/, '--explain 单格显阶梯字形 🔒');
```

(c) 测试 9 之后追加 `--status` 用例（`--status` 不需拓扑，直接 spawn）：

```js
// —— --status 全矩阵（纯常量派生，无需拓扑）——
try {
  const res = spawnSync(process.execPath, [cli, 'injection-policy', '--status'], { encoding: 'utf-8' });
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /staleness/);
  assert.match(res.stdout, /🔒/, '含硬编码格');
  assert.match(res.stdout, /🚧/, '含 TODO 格（pi nudge / kimi）');
  ok('CLI injection-policy --status：全矩阵字形');
} catch (e) { bad('CLI --status', e); }
```

- [ ] **Step 2: 跑测试确认失败**

Run: `X_KB_DIR= node tests/injection-policy.test.mjs`
Expected: FAIL —— 投影无 `configDriven` 字段（undefined≠false）；`--explain` 仍打 `(supported ✓)` 非字形；`--status` 未实现（走 `--adapter` 必填报错 status 1）。

- [ ] **Step 3: 投影 out 加 configDriven**

`cli/lib/kb-injection-policy.mjs` 的 `resolveInjectionPolicy`，当前：

```js
    const out = { supported, mode: deriveMode(kind, eff.enabled === true, supported) };
```

改为：

```js
    const out = { supported, configDriven: cap.configDriven === true, mode: deriveMode(kind, eff.enabled === true, supported) };
```

- [ ] **Step 4: 命令加 `--status` + `--explain` 阶梯字形**

`cli/commands/kb-injection-policy.mjs`：

(a) 顶部 import（当前 `import { resolveInjectionPolicy, resolveKindConfigTraced, getInjectionConfig } from '../lib/kb-injection-policy.mjs';`）改为：

```js
import { resolveInjectionPolicy, resolveKindConfigTraced, getInjectionConfig, deriveInjectionStatus, INJECTION_STATUS_GLYPH } from '../lib/kb-injection-policy.mjs';
```

(b) `--status` 分支：在 `const wantExplain = args.includes('--explain');` 之后、`if (!host …)` 之前插入（`--status` 无需 host/拓扑）：

```js
  if (args.includes('--status')) {
    const status = deriveInjectionStatus();
    console.log('注入配置驱动状态（⚙ config-driven · 🔒 hardcoded · 🚧 todo · 🚧° 待核/降级 · — 不可行）');
    console.log(['kind\\host', ...INJECTION_HOSTS].join('\t'));
    for (const kind of INJECTION_KINDS) {
      console.log([kind, ...INJECTION_HOSTS.map((h) => INJECTION_STATUS_GLYPH[status[h][kind]])].join('\t'));
    }
    return 0;
  }
```

(c) `--explain` 单格字形：在 explain 分支的 `const target = { host, model, situation };` 之后加：

```js
    const statusMatrix = deriveInjectionStatus();
```

并把该分支里的行

```js
      console.log(`\n${kind}  (${k.supported ? 'supported ✓' : 'unsupported ✗'})`);
```

改为：

```js
      const stt = statusMatrix[host][kind];
      console.log(`\n${kind}  ${INJECTION_STATUS_GLYPH[stt]} ${stt}${stt === 'hardcoded' ? '（yaml 旋钮 inert：adapter 未读投影）' : ''}`);
```

- [ ] **Step 5: 跑测试确认通过**

Run: `X_KB_DIR= node tests/injection-policy.test.mjs`
Expected: PASS —— `13 passed, 0 failed`（+ `--status` 用例）。

- [ ] **Step 6: 人眼核对 --status（非阻断）**

Run: `X_KB_DIR= node cli/kb-cli.mjs injection-policy --status`
Expected: 打出 5×3 矩阵，claude 全 🔒、pi nudge/flowGate 🚧、kimi staleness 🚧°/nudge 🚧°、flowGate 🔒。

- [ ] **Step 7: 全量 + 提交**

Run: `X_KB_DIR= pnpm run check`（EXIT=0）；`git diff --stat`（仅 `kb-injection-policy.mjs`、`commands/kb-injection-policy.mjs`、`injection-policy.test.mjs`；无 `extension/*/` adapter）

```bash
git add cli/lib/kb-injection-policy.mjs cli/commands/kb-injection-policy.mjs tests/injection-policy.test.mjs
git commit -m "feat(injection): 投影输出 configDriven + injection-policy --explain/--status 显阶梯"
```

---

## Task 3: 文档表镜像测试 + 收尾

**Files:**
- Test: `tests/injection-policy.test.mjs`（镜像 §三 表 == 常量派生）
- Modify: `docs/architecture/injection-config-driven-status.md`（§六 勾掉已落地项）

- [ ] **Step 1: 写镜像测试**

`tests/injection-policy.test.mjs`：确认顶部已有 `readFileSync` 导入（若无，在现有 `import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';` 处补 `readFileSync`）。在测试 12 之后追加：

```js
// 13. 状态文档 §三 表镜像常量派生（改常量忘改表即红；照 base↔README 结构镜像范式）
try {
  const docPath = resolve(kbRoot, 'docs/architecture/injection-config-driven-status.md');
  const doc = readFileSync(docPath, 'utf-8').split('\n');
  const status = deriveInjectionStatus();
  const glyphOf = (cell) => cell.includes('⚙') ? '⚙' : cell.includes('🔒') ? '🔒' : cell.includes('🚧°') ? '🚧°' : cell.includes('🚧') ? '🚧' : cell.includes('—') ? '—' : '?';
  for (const kind of INJECTION_KINDS) {
    const row = doc.find((l) => l.trim().startsWith(`| \`${kind}\``));
    assert.ok(row, `状态文档表含 ${kind} 行`);
    const cells = row.split('|').slice(2, 2 + INJECTION_HOSTS.length).map((c) => c.trim());
    INJECTION_HOSTS.forEach((host, i) => {
      assert.equal(glyphOf(cells[i]), INJECTION_STATUS_GLYPH[status[host][kind]], `文档 ${kind}/${host} 字形与常量派生一致`);
    });
  }
  ok('状态文档 §三 表镜像常量派生');
} catch (e) { bad('状态文档镜像', e); }
```

- [ ] **Step 2: 跑测试确认通过（文档现值已与常量一致）**

Run: `X_KB_DIR= node tests/injection-policy.test.mjs`
Expected: PASS —— `14 passed, 0 failed`。文档 §三 表（Task 未改 adapter，仍全 🔒/🚧/🚧°）与 `deriveInjectionStatus()` 派生一致。

> 若此步 FAIL：说明文档表某格与常量不符——以**常量为准**修文档那格（勿改常量迁就文档）。

- [ ] **Step 3: 勾掉文档 §六 已落地项**

`docs/architecture/injection-config-driven-status.md` §六 的 checkbox，把本 plan 已落地的四项由 `- [ ]` 改 `- [x]`（`configDriven`/`roadmap` 字段、不变量测试、`--explain`/`--status` 渲染、镜像测试），并把「status: draft」行的括注更新为「code-backing 已落地；剩 validate inert-INFO 待后续」。validate 的 inert-INFO 那项（§四.4 后半）留 `- [ ]`（本 plan 不做，见下）。

- [ ] **Step 4: 全量 + 提交**

Run: `X_KB_DIR= pnpm run check`（EXIT=0）；`git diff --stat`（仅 `injection-policy.test.mjs`、状态文档）

```bash
git add tests/injection-policy.test.mjs docs/architecture/injection-config-driven-status.md
git commit -m "test(injection): 状态文档表镜像常量派生 + 勾掉已落地 code-backing"
```

---

## Self-Review

- **Spec 覆盖**（对状态文档 §六 清单）：`configDriven`/`roadmap` 字段（Task 1）✓；三条不变量测试（Task 1 Step 1）✓；投影 `configDriven` + `--explain`/`--status` 渲染 🚧/🔒/⚙（Task 2）✓；文档表镜像测试（Task 3）✓；**validate inert-INFO 未做**——见下「非目标」。
- **类型一致**：`deriveInjectionStatus()`→`{[host]:{[kind]:状态串}}`；`INJECTION_STATUS_GLYPH[状态串]`→字形；Task 1 定义、Task 2/3 消费一致。投影 out 新增 `configDriven:bool`。
- **不破既有**：投影 out 加字段（无 kind 级 deepEqual 断言，安全）；`--status` 在 `--adapter` 检查前分支返回（不触拓扑加载）；能力矩阵加字段不改 `supported`（R1/R2/R3/R4 与 mode 派生不受影响）。
- **Placeholder 扫描**：每 Step 给确定命令与红绿；`readFileSync` 导入按文件现状二选一（Step 1 已说明）。
- **边界**：每 Task Step 6/7 `git diff --stat` 守「不碰任何 adapter、不碰 reducer」。

## 非目标

- **validate 的 inert / 未实装 INFO 提示不做**：需给 `validateInjectionPolicy` 加独立 notices 通道（避免污染现 errors[] 契约破坏既有断言），单独一版再上。状态文档 §六 该项留未勾。
- **不翻任何格**：本 plan 后全矩阵仍全 🔒/🚧/🚧°、无 ⚙。首个 🔒→⚙ 由 P-Pi pilot 负责（届时翻 `pi.staleness.configDriven` + 更新文档表，本 plan 的镜像测试兜底）。

## 血缘

- 架构定义（本 plan 的 spec）：[`../architecture/injection-config-driven-status.md`](../architecture/injection-config-driven-status.md)
- 能力矩阵：`extension/core/injection-capability.mjs`
- 投影契约：`cli/lib/kb-injection-policy.mjs`、[`../design/2026-07-20-injection-policy-topologization-design.md`](../design/2026-07-20-injection-policy-topologization-design.md) §四/§五
- 后续翻第一格：[`2026-07-20-pi-staleness-config-driven.md`](2026-07-20-pi-staleness-config-driven.md)
