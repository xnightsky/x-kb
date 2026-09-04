---
status: active（2026-09-04 准 A 归档：Claude 自动消费验收 RED 未过，开放问题 Q2/N7 由 research 2026-07-14-agent-task-execution-strategy-calibration 承接跟踪；结论已沉降 injection-contract 与同名 design）
date: 2026-07-14
design: docs/design/2026-07-14-cli-sourced-bootstrap-injection.md
---

# CLI-sourced bootstrap 注入 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Every behavior change follows RED → GREEN; do not rename deterministic tests to `*.ittest.*` or model tests away from `*.token.ittest.*`.

**Goal:** 让 Claude Code 与 Pi adapter 在会话开始时从 x-kb CLI 动态取得 core + scenarios，投递不依赖用户级 x-kb skill 的完整 bootstrap，并保持失败时不破坏宿主。

**Architecture:** `extension/core/kb-menu.mjs` 提供唯一共享纯渲染器；两个 adapter 只负责调用 CLI、选择完整或降级载荷并套宿主 tag。CLI/topology 仍是运行时真相源，adapter 不缓存 core，Task/todo 不成为权威状态源。

**Tech Stack:** Node.js ESM、Claude Code hooks、Pi extension、`node:assert`、Pi + DeepSeek V4 Flash token integration test。

对应设计：`docs/design/2026-07-14-cli-sourced-bootstrap-injection.md`。

## grill-me 后的计划调整

- 将 adapter 正文一致性设为独立验收，不只分别验证“能注入”。
- 将 core/scenarios 单边失败、双失败、超预算列为一等测试分支。
- 完整 bootstrap 与 menu-only 降级使用不同 `kind`，避免观测口径误报成功。
- 真实模型测试屏蔽用户级 skills，首条主动 x-kb 命令必须直接是 `scenario`。
- 不扩大到 carrier/resumable；这些继续留在后续 N1。

## Task 1：共享 bootstrap 渲染器

**Files:**
- Modify: `tests/hook-events.test.mjs`
- Modify: `extension/core/kb-menu.mjs`
- Modify: `extension/claude/kb-hook-events.mjs`

- [x] **Step 1（RED）：新增共享渲染测试**

覆盖 `renderBootstrap({ core, menu })`：完整 core、合法 `{id,label}`、`scenario <id> --json` 过渡提示、执行 `next_action`、坏输入返回 `null`、超预算返回 `null`、场景过多时按条目裁剪且正文不超过 9000 字符。

Run:

```bash
pnpm run test:hook-events
```

Expected: 因 `renderBootstrap` 尚未导出或断言不满足而失败。

- [x] **Step 2（GREEN）：实现最小共享渲染器**

在 `extension/core/kb-menu.mjs` 导出：

```js
export function renderBootstrap({ core, menu })
```

函数只接受 CLI JSON；core 正文和固定 transition hint 优先，剩余预算逐条加入场景，不对最终字符串盲切。core 缺失、菜单为空或固定内容超过 9000 字符时返回 `null`。保留 `renderScenarioMenu(menu)` 作为 menu-only 降级。

- [x] **Step 3（GREEN）：让 Claude 纯逻辑选择完整/降级载荷**

将 `buildContextOutput(eventName, { core, menu })` 改为：完整渲染成功时 `kind=bootstrap`；core 不可用但 menu 可用时 `kind=menu`；无可用 menu 时返回 `null`。从 `kb-hook-events.mjs` 继续导出两个渲染器供契约测试复用。

Run:

```bash
pnpm run test:hook-events && pnpm run test:hook-tag
```

Expected: 两个测试通过，tag 均闭合。

## Task 2：Claude Code SessionStart 接入 core + scenarios

**Files:**
- Modify: `tests/debt-hook.test.mjs`
- Modify: `extension/claude/kb-debt-hook.mjs`

- [x] **Step 1（RED）：扩展进程级 fake CLI 与降级矩阵**

fake CLI 支持 `skills get core --json`；断言完整路径包含 core、场景与 `kind=bootstrap`，并用环境 seam 分别验证 core 失败 → menu-only、scenarios 失败 → 静默、两者失败 → 静默。所有事件进程退出码保持 0。

Run:

```bash
pnpm run test:debt-hook
```

Expected: 当前 SessionStart 只调用 scenarios，完整路径断言失败。

- [x] **Step 2（GREEN）：SessionStart 顺序读取并注入**

在 `SessionStart` 先调用 `runKbCliJson(cwd, ['skills','get','core','--json'])`，再调用 scenarios；把两份结构化结果交给 `buildContextOutput`，仅非 null 时输出。异常继续吞掉并恒 exit 0。

Run:

```bash
pnpm run test:debt-hook
```

Expected: 完整与降级矩阵全部通过。

## Task 3：Pi 首个 context 接入 core + scenarios

**Files:**
- Modify: `tests/debt-pi.test.mjs`
- Modify: `extension/pi/index.mjs`

- [x] **Step 1（RED）：新增 Pi bootstrap 与降级测试**

新增 `KB_CORE_JSON` 测试 seam；断言首个 context 注入 `kind=bootstrap`、含 core + menu、返回 `{messages}`、再次 context 不重注。另测 core 失败 → menu-only、scenarios 失败 → 静默、两者失败 → 静默。

Run:

```bash
pnpm run test:debt-pi
```

Expected: 当前 Pi 不读取 core，完整路径断言失败。

- [x] **Step 2（GREEN）：复用一个结构化 CLI helper**

将 `fetchScenarios()` 收敛为可传 argv 与测试 seam 的只读 helper；首个 context 顺序取得 core 与 scenarios，使用共享 `renderBootstrap`，失败时按设计降级。保留 `push + return`、每会话一次、`X_KB_SOURCE=hook` 与不破 agent loop 契约。

Run:

```bash
pnpm run test:debt-pi
```

Expected: Pi 全部分支通过。

## Task 4：迁移注入契约、版本与 token 真测

**Files:**
- Modify: `tests/hook-tag.test.mjs`
- Modify: `integration-tests/pi-next-action.token.ittest.mjs`
- Modify: `docs/architecture/injection-contract.md`
- Modify: `extension/README.md`
- Modify: `docs/guide/cli/setup/claude-code.md`
- Modify: `docs/guide/cli/setup/pi.md`
- Modify: `extension/.claude-plugin/plugin.json`

- [x] **Step 1（RED）：token 测试改为 adapter 独立口径**

移除 Pi 命令中的 `--skill .../x-kb/SKILLS.md`；断言工具命令序列第一条 x-kb 调用是 `x-kb scenario frontend-unit-test --json`，且不存在 `which`、`--version`、`scenarios`、`skills get core`、`chains --json`。

- [x] **Step 2：迁移文档与发布版本**

把正常会话级投递从 `menu` 更新为 `bootstrap`，注明 core 失败时 `menu` 只是降级；两个 adapter 正文一致，外层 cmd 不同。将 Claude 插件版本从 `0.4.1` 升到 `0.4.2`，保证缓存安装可刷新。

- [x] **Step 3：运行确定性聚合验证**

Run:

```bash
pnpm run check
```

Expected: 全部静态检查与确定性测试通过。

- [x] **Step 4：运行 Pi/DeepSeek V4 Flash token integration test**

Run:

```bash
pnpm run iitest:token:pi-next-action
```

Expected: 真实模型不依赖用户级 skill，直接消费 scenario/next_action 并清理 flow 终态。

## Task 5：Claude Code 隔离复测、报告与收口

**Files:**
- Modify: `docs/research/2026-07-14-agent-task-execution-strategy-calibration.md`
- Modify: `docs/plans/2026-07-14-cli-sourced-bootstrap-injection.md`

- [x] **Step 1：刷新项目插件并做隔离手工样本**

按 `docs/guide/cli/setup/claude-code.md` 刷新插件缓存；使用 `--setting-sources project` 屏蔽用户级 skills 与 Superpowers，问同一前端单测问题。记录首条 x-kb 命令与完整 flow 序列。该样本不维护成 `*.ittest.*`。

- [x] **Step 2：更新持续报告**

记录 deterministic、Pi token、Claude manual 三类证据；明确已完成、未完成和剩余风险。若 Claude 首命令仍探测 CLI，保留真实失败证据，不修改测试口径掩盖。

- [x] **Step 3：最终验证与状态收口**

Run:

```bash
git diff --check
pnpm run check
git status --short
```

Expected: 无空白错误、聚合检查通过、仅有本计划范围内变更。只有全部行为验收通过时才将 `status` 改为 `completed`；本轮因 Claude 隔离样本 RED 保持 `active`，转入 Q2/N7。

## Decision Log

- 2026-07-14：CLI 是基础能力；adapter 依赖 CLI + topology，不依赖用户级 x-kb skill。
- 2026-07-14：采用共享动态 bootstrap，不新增 CLI `bootstrap` 动词，不复制 core 静态正文。
- 2026-07-14：参考 grill-me/grilling 后，把失败分支、宿主正文一致性和无 skill 真测提升为一等验收。
- 2026-07-14：Claude Code 只做隔离手工样本；模型调用测试仅使用 `*.token.ittest.*`。
- 2026-07-14：Claude 两次隔离 bootstrap 样本均拒绝消费；来源自证提示无效并已撤回，后续转入可信载体裁决，不继续堆提示词。

## Evidence

- Task 1 RED：`pnpm run test:hook-events` 因缺少 `renderBootstrap` 导出失败；实现后又由 transition hint 词序断言捕获一次失败。
- Task 1 GREEN：`pnpm run test:hook-events && pnpm run test:hook-tag`，3/3 + 4/4 通过。
- Task 2 RED：`pnpm run test:debt-hook` 在完整路径读取 null 时失败。
- Task 2 GREEN：`pnpm run test:debt-hook`，7/7 通过，包含完整、单边失败和双失败。
- Task 3 RED：`pnpm run test:debt-pi` 因仍注入 `kind=menu` 失败。
- Task 3 GREEN：`pnpm run test:debt-pi`，6/6 通过，包含 bootstrap 每会话一次与降级矩阵。
- Task 4 GREEN：`pnpm run check` 全绿；Pi/DeepSeek V4 Flash 两次真实运行均 `1/1` GREEN，无 skills，直接 scenario → start → next → next。
- Task 5 RED：Claude Code 2.1.206 / claude-sonnet-5 两次 `--setting-sources project` 隔离样本均收到 bootstrap，但先探测 CLI 并以 prompt injection 为由拒绝 scenario/flow。
- Task 5 诊断：补强来源事实后仍失败，相关无效提示已撤回；持续报告新增 Q2/N7 作为下一环境切口。
- Final：`git diff --check`、`claude plugin validate extension`、`pnpm run check` 均 exit 0。

## Verify

- GREEN：`pnpm run check`（仅 3 个既存历史计划 status warning）。
- GREEN：`pnpm run iitest:token:pi-next-action`，以及一次 `--keep-workspace` 复跑，均 1/1。
- RED：Claude Code `--setting-sources project` 两次隔离手工样本；投递成功、消费失败。

## 环境切换恢复点

新环境进入仓库后读取根 `AGENTS*.md`，然后打开本文件。当前实现只剩最终验证/提交；功能后续从持续报告 Q2/N7 恢复：先调研 Claude 插件原生可信载体，禁止继续堆叠来源自证或更强祈使句。完成事实以测试、仓库状态和报告证据为准。
