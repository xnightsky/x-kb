---
name: kb-recall
description: "Read internal repository state — AGENTS rules, TODO.md, docs/plans/, skill definitions, prior decisions. Read-only; never writes files. Normal entry is kb-routing — if it has not announced a chain this turn, go there FIRST; direct invocation is the exception and must carry its own one-line announcement with the trigger signal. Do NOT use for external knowledge (external source skills cover that)."
sub_modes: [boundary-sense, confidence-check, history-trace, domain-understand]
default_depth: L1
max_cascade_depth: 2
---

# KB Recall

## Overview

项目内部知识召回。读取规则、计划、决策和 skill 状态，生成决策地图，识别冲突。不写入任何文件。

## Invocation Announcement（调用宣告 · 第一动作）

> 触发链路宣告由 kb-routing 维护（强提示词机制见其 SKILL.md）；本 skill 进入后第一动作输出**一行调用宣告**——在读任何文件、跑任何脚本之前（零读取，慢召回必须在宣告之后）。AI 自主直调（未经路由）时在宣告里自带信号语境即可，同样合法。子代理/无人值守同样适用，最终输出开头必须带宣告行。

```text
**[kb-recall]** history-trace · L3(≤20文件) · 信号"为什么当初" → ①决策地图扫描 ②读 plans/Evidence ③git log ④输出根因假设+证据链
```

格式：`**[kb-recall]** 子模式 · 深度 · 命中信号 → 接下来按序做哪几步`；L0/L1 或 `ceremony: minimal` 时步骤可省。

## When to Use

- 任务涉及 `AGENTS.md`、`AGENTS.ai.md`、`PLANS.md`、`TODO.md`、`${plans}/`、repo skills 或 package README/schema。
- 需要梳理历史决策、判断当前执行状态或识别边界冲突。
- 需要读取 `${research}/` 作为历史依据。
- 需要区分开发 Agent 与运行 Agent 边界。

## When NOT to Use

- 需要搜索外部知识（生态/库/方案）→ 经 kb-routing 调度外部源 skill（websearch/deepwiki/context7/notion）。
- 需要写入执行计划 → 用 `kb-plan`。
- 问“接下来做什么/下一步/先做什么/优先级/路线图”这类**方向综合** → 用 `kb-plan`（roadmap 子模式）。kb-recall 只回答“当前状态/历史/边界”，不做方向决策。

## Anti-trigger

以下情况不触发 kb-recall：
- 机械操作（rename/move/format）
- 确信度充足（无疑问词、无不确定表达）
- 同 session 已完成相同召回
- 用户明确说"不用查了"
- 纯输出阶段（已完成分析，正在生成最终产物）

## Depth Protocol

> 深度协议是 kb-recall 专属机制。kb-plan 和外部源 skill 不使用文件数深度分层，
> 它们的约束维度是子模式（sub_mode）和信源等级（S0–S4）。

| 层级 | 文件数上限 | 触发条件 |
| --- | --- | --- |
| L0 | 0 | 机械操作、确信度充足、重复召回 |
| L1 | ≤5 | 单模块明确任务 |
| L2 | ≤10 | 需参考规则或计划 |
| L3 | ≤20 | 跨模块、追溯历史决策 |
| L4 | 20+ | 全局一致性检查（需显式确认） |

判断顺序：先检查反向指引（是否 L0）→ 判断任务复杂度 → 选择深度。
超过当前层级文件数上限时，停止读取并报告"已读 N/M，未完全召回"。

## Sub-modes

| 子模式 | 触发信号 | 深度 | 输出 |
| --- | --- | --- | --- |
| boundary-sense | 进入新 demos/*/、packages/*/ | L1 | 局部规则 + 模块摘要 |
| confidence-check | 输出中出现"可能""大概""应该是" | L1 | 验证结果 + 证据来源 |
| history-trace | "为什么""当初""历史原因" | L3 | 根因假设 + 证据链 |
| domain-understand | "这个模块是干什么的""架构" | L2 | 模块职责 + 接口 + 依赖 |

## Cascade Protocol

- 最大级联深度：2 层
- 级联前检查累计已读文件数，达到或超过当前深度上限则终止级联
- 自动级联：boundary-sense → confidence-check → history-trace
- 需确认的级联（跨 skill，需用户确认）：召回中若需横向比较外部方案 → 交接 kb-routing 排 comparison 组合链（见外部源共享协议文档）

## Path Resolution

正文中 `${key}` 变量表示可配路径，执行前先解析为实际路径：

1. 运行 `node skills-def/kb/helper/kb-resolve.mjs <key>` 获取路径
2. 脚本不存在或 manifest 缺失时，使用默认值（见下表）

| 变量 | 默认值 | 含义 |
| --- | --- | --- |
| `${plans}` | `docs/plans` | 执行计划归档 |
| `${research}` | `docs/research` | 调研文档 |
| `${roadmap}` | `docs/roadmap` | 路线图 |
| `${guides}` | `docs/guides` | 指南文档 |
| `${skills}` | `skills-def` | Skill 源码 |
| `${rules}` | `.` | 仓库根规则（AGENTS*.md） |
| `${panel}` | `.` | 执行面板（TODO.md） |

## Effort Policy（可配档位）

召回的执行努力档位在 `.kb-manifest.yaml` 的 `policy:` 段配置，执行前用 `node skills-def/kb/helper/kb-resolve.mjs policy.<knob>` 读取；manifest 缺失或未写则回退内置默认。这些是**软约束**（读了去遵守，非运行时硬上限）。

| knob | 默认 | 作用 |
| --- | --- | --- |
| `default_depth` | `L1` | 召回默认深度（见 Depth Protocol）；越低越先尽量不读 |
| `scan_decisions` | `lazy` | 决策地图扫描时机：`always` / `lazy` / `off`（见 Workflow 1） |
| `ceremony` | `minimal` | 召回输出仪式：`minimal`（默认轻量）/ `auto`（随深度伸缩）/ `full`（见 Invocation Announcement 与 Source Tracking） |
| `cascade` | `auto` | 是否自动级联子模式：`auto` / `off`（见 Cascade Protocol） |

## Source Types

| 类型 | 来源 | 用途 |
| --- | --- | --- |
| 规则 | `AGENTS*.md`、局部规则 | 当前约束，必须遵守 |
| 面板 | `TODO.md` | 当前执行状态 |
| 计划 | `${plans}/*.md` | Decision Log、Evidence |
| 文档 | `${guides}/`、架构/API | 实现与目标架构 |
| 边界 | package/demo README、schema | 公共行为和验收口径 |
| 历史 | 旧 plans、`${research}/` | 只作依据，不恢复 active |

## Workflow

0. **调用宣告（必做第一步，零读取）**：按 Invocation Announcement 段输出一行调用宣告；未宣告不得执行后续任何步骤。
1. **按需扫描（受 `policy.scan_decisions` 控制，默认 `lazy`）**：`lazy` 时仅 history-trace、冲突排查、或任务直接涉及 `TODO.md`·`${plans}/` 才运行 `pnpm run docs:scan-decisions -- --json` 看决策地图；轻召回（boundary-sense / confidence-check / 单模块明确任务）跳过此步，直接读相关锚点。`always` 则每次都跑，`off` 则从不跑。
2. 根据任务边界批读锚点：规则、面板、相关 skill、相关计划。
3. 输出四组判断：`当前真相源 / 历史依据 / 潜在冲突 / 未读但可能相关`。
4. 若发现冲突，立刻用 `**[kb-doctor]**` 警示头报告（原 `**[冲突提示]**` 已并入该头）。
5. 锚点不足时才追溯 `${research}/` 或更早计划。

## Source Tracking

召回完成后输出：
- 已读文件列表 + 每个文件的读取原因
- 未读但可能相关的文件（带原因）
- 当前深度层级和剩余预算

## Handoff

| 条件 | 交接目标 |
| --- | --- |
| 需要外部知识补充 | → 外部源 skill（经 kb-routing） |
| 需要落地计划 | → kb-plan |

## Handoff Payload

### → 外部源 skill（经 kb-routing）

| 必传字段 | 说明 |
| --- | --- |
| question | 需要外部确认的具体问题 |
| internal_context | 内部已知信息摘要（避免重复搜已有结论） |
| conflicts[] | 内部发现的矛盾点（外部检索需要验证的） |

### → kb-plan

| 必传字段 | 说明 |
| --- | --- |
| current_todo_exists | bool：TODO.md 是否存在 |
| active_items[] | 当前活跃执行项摘要 |
| conflicts[] | 潜在冲突列表 |
| unread_but_relevant[] | 未读但可能相关的文件路径 |

## Boundaries

- 只读不写。写入切到对应 skill。
- 只约束开发 Agent，不改 `packages/skill-runtime`。
- 历史 plan 写着 active 不等于当前 active，先看 `TODO.md`。

## Agent-Initiated Retrieval

Agent 在执行任何任务过程中，如果发现信息不足，可主动调用 kb-recall。不需要等场景分类器，携带明确的 question + 当前已知上下文，同样受深度上限和级联深度约束。

## Verification Protocol

验收协议见 `skills-def/kb/docs/subagent-replay-protocol.md`。

---

⚠️ **现在的第一动作**：先输出 `**[kb-recall]**` 一行调用宣告，然后才允许调用第一个工具。
