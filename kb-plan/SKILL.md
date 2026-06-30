---
name: kb-plan
description: "WRITE execution plans — TODO.md, docs/plans/ entries, Decision Log, Evidence, roadmap updates and direction synthesis. Normal entry is kb-routing — if it has not announced a chain this turn, go there FIRST; direct invocation is the exception and must carry its own one-line announcement with the trigger signal. Do NOT use for read-only state checks (use kb-recall) or external research (external source skills cover that)."
sub_modes: [plan-write, roadmap, stage-summary, retrospective]
---

# KB Plan

## Overview

落地执行计划与长期路线图。支持灵活存储:临时文档或规范归档位置,由调用者决定。合并了原 kb-roadmap 的路线图维护职责。

## Invocation Announcement（调用宣告 · 第一动作）

> 触发链路宣告由 kb-routing 维护（强提示词机制见其 SKILL.md）；本 skill 进入后第一动作输出**一行调用宣告**——在读任何文件、写任何内容之前。AI 自主直调时在宣告里自带信号语境即可。子代理/无人值守同样适用，最终输出开头必须带宣告行。多子模式命中时宣告中必须列出执行顺序（即 Sub-mode 消歧规则的"显式告知"在此完成）。

```text
**[kb-plan]** stage-summary → plan-write · 信号"总结并写新计划" → ①读 TODO+计划 Verify 段 ②输出阶段总结 ③落新计划
```

格式：`**[kb-plan]** 子模式（多个按序列出） · 命中信号 → 接下来按序做哪几步`。

## When to Use

- 用户要求落地、记录、更新执行计划。
- 大型任务进入执行、阶段冻结或验收口径变化。
- 需要维护 Decision Log、Evidence、Progress。
- 快速记录 spike 笔记或会话内临时计划。
- 需要更新 `${roadmap}/` 路线图、能力优先级或专家建议。
- 需要阶段总结或复盘。

## When NOT to Use

- 只是口头建议或提交拆分草案(直接在对话中给)。
- 只需要读取内部状态 → 用 `kb-recall`。
- 只需要外部检索 → 经 kb-routing 调度外部源 skill（websearch/deepwiki/context7/notion）。
- 调研发现沉淀到 `${research}/` → 不归本 skill：那是外部源 skill 的 Persist 阶段（按外部源共享协议执行，含信源校准）；本 skill 只写计划/TODO/路线图。
- 清理/合并/归档**既有**文档 → 用 `kb-curate`(plan 写新内容,curate 清旧内容)。

## Sub-modes

| 子模式 | 触发信号 | 动作 | 输出 |
| --- | --- | --- | --- |
| plan-write | "落地""记录""写计划" | 创建/更新 TODO + `${plans}/` | 计划文件 + TODO 链接 |
| roadmap | "先做什么""以后做什么""下一步""优先级""路线图" | 读取+更新 `${roadmap}/` | 路线图 + 专家建议 |
| stage-summary | "总结""收口""汇报" | 读 TODO + 当前计划 + 验证记录 | 已完成/未完成/验证状态/剩余风险 |
| retrospective | “复盘”“回顾”“教训” | 读原始计划 Evidence + TODO 历史 | 目标vs结果 + 偏差分析 + 方法论沉淀 |

### Sub-mode 消歧规则

当用户输入同时命中多个子模式的触发信号时（如“总结一下并写个新计划”同时命中 stage-summary 和 plan-write）：

1. **先读后写**：先执行只读子模式（stage-summary / retrospective），再执行写入子模式（plan-write / roadmap）。
2. **不合并**：每个子模式独立产出，不把两个子模式的输出混在一起。
3. **显式告知**：当检测到多子模式命中时，先告知用户将按什么顺序执行，再开始。
4. **优先级排序**（同类冲突时）：retrospective > stage-summary > plan-write > roadmap。

**跨 skill 消歧**：方向类元问题（“以后做什么”“下一步计划”，即使无写入动词）归 roadmap，不归 kb-recall；roadmap 的 workflow 第 1 步先 cascade kb-recall 读 TODO/plans 确认现状。纯“当前状态/做到哪了”类只读问题才归 kb-recall。

## Path Resolution

正文中 `${key}` 变量表示可配路径,执行前先解析为实际路径:

1. 运行 `node skills-def/kb/helper/kb-resolve.mjs <key>` 获取路径
2. 脚本不存在或 manifest 缺失时,使用默认值(见下表)

| 变量 | 默认值 | 含义 |
| --- | --- | --- |
| `${plans}` | `docs/plans` | 执行计划归档 |
| `${research}` | `docs/research` | 调研文档 |
| `${roadmap}` | `docs/roadmap` | 路线图 |
| `${guides}` | `docs/guides` | 指南文档 |
| `${skills}` | `skills-def` | Skill 源码 |
| `${rules}` | `.` | 仓库根规则(AGENTS*.md) |
| `${panel}` | `.` | 执行面板(TODO.md) |

## Freshness Protocol

读取 `${plans}/*.md` 时检查 frontmatter status:
- `active` → 正常使用
- `done` / `completed` / `archived` → 仅作历史参考,不当作当前事实(`done`=已完成,`archived`=已归档/废弃)
- `superseded` → 跳过,读取 superseded_by 指向的文件
- 无 status → 检查文件修改时间,>90d 标注 `[stale: Nd]`

## Storage Strategy

| 场景 | 存储位置 | 要求 |
| --- | --- | --- |
| 大型任务、需归档追溯 | `${plans}/YYYY-MM-DD-<topic>.md` | 完整:背景/Decision Log/Evidence/Verify |
| 快速记录、spike、临时计划 | 项目根或任意 .md | 最小:目标/步骤/杀死条件 |
| 当前执行入口 | `TODO.md` | 只挂活跃项,链接到对应计划 |
| 长期路线图 | `${roadmap}/README.md` | 理想路线图 + 最小路线图 + 专家建议 |

规则:
- 临时文档后续可升级为规范位置,迁移时补全必要段落。
- 文件存在即"还在推进",删除即"结束"。
- `TODO.md` 不存在表示没有活跃执行面板。

## Plan Mode Workflow

0. **调用宣告(必做第一步)**:按 Invocation Announcement 段输出一行调用宣告;未宣告不得读写任何文件。
1. 判断是否需要落地(对话建议不写文件)。
2. 选择存储位置(临时 or 规范)。
3. 用 kb-recall 确认当前面板和相关锚点。
4. 写入计划,`TODO.md` 只挂当前活跃项。
5. 规范位置需包含 Decision Log、Evidence、Verify。
6. 归档旧计划时同步 `${plans}/INDEX.md`。
7. 写入后检查路径泄漏和链接完整性。

## Roadmap Sub-mode

当任务涉及"先做什么、暂缓什么、能力优先级"时,进入路线图子模式:

0. 调用宣告(见 Invocation Announcement)。
1. 读取当前路线图、相关 `${research}/` 和 `TODO.md`。
2. 理想路线图承载趋势;最小路线图只承载 1-3 个最阻塞切口。
3. 专家建议维护为章节(见下方模板)。
4. 新增能力不自动进 `TODO.md`,需要时切回 Plan Mode。
5. 证据不足的判断标为待验证,不写成确定建议。

### Expert Advice Template

- 推荐切口:当前最该先做什么
- 为什么现在做:阻塞度、风险、机会窗口
- 证据锚点:对应 research/plan/源码/官方来源
- 立即做:1-3 个最小动作
- 暂缓做:诱人但会扩大范围的事项
- 杀死条件:跑到什么证据就停止
- 复审触发器:何时重新评估

## Stage-summary Sub-mode

当触发"总结""收口""汇报"时:

0. 调用宣告(见 Invocation Announcement)。
1. 读取 `TODO.md` 当前活跃项。
2. 读取对应 `${plans}/*.md` 的 Progress / Evidence / Verify 段落。
3. 汇总输出:已完成项 / 未完成项 / 验证状态 / 剩余风险。
4. 若发现计划与实际偏差,标注偏差原因和建议调整。

## Retrospective Sub-mode

当触发"复盘""回顾""教训"时:

0. 调用宣告(见 Invocation Announcement)。
1. 读取原始计划的目标定义和验收标准。
2. 读取 Evidence 段落和实际产出。
3. 输出:目标 vs 结果对比 → 偏差分析(主观失误 vs 客观限制)→ 方法论沉淀(可执行 SOP)。
4. 复盘输出必须是具体改进动作,不是感想。
5. **skill 涌现引导**:复盘中发现本阶段有重复出现的任务模式且无对应 skill 覆盖 → 建议固化为 skill(业务定制用 `biz-` 前缀放 skills-def 顶层,创建走 superpowers:writing-skills);只建议,固化与否用户拍板。

## Handoff

| 条件 | 交接目标 |
| --- | --- |
| 计划需要外部知识支撑 | → 经 kb-routing 调度外部源 skill（websearch/deepwiki/context7/notion） |
| 计划需要内部状态确认 | → kb-recall |

## Handoff Payload

### → 外部源 skill（经 kb-routing）

| 必传字段 | 说明 |
| --- | --- |
| question | 计划中需要外部验证的具体问题 |
| known_constraints[] | 已确定的内部约束(避免检索不兼容方案) |

### → kb-recall

| 必传字段 | 说明 |
| --- | --- |
| check_items[] | 需要确认的内部状态项 |
| plan_context | 当前计划的一句话摘要 |

## Boundaries

- 不把路线图写进 `TODO.md`。
- 不把外部文章直接写成计划结论,先按外部源协议校准（`docs/external-sources-protocol.md`）。
- 不把长期历史留在 `TODO.md`,完成的进 `${plans}/`。
- 不把趋势清单当路线图结论。
- 不把实现细节写进路线图,实现步骤进 `${plans}/`。
- 证据不足不给确定建议,退回外部检索补调研(经 kb-routing)。

## Agent-Initiated Retrieval

Agent 在执行任何任务过程中,如果发现需要落地计划、更新进度或阶段收口,可主动调用 kb-plan。不需要等场景分类器,携带明确的 intent + 当前上下文即可触发对应子模式。

---

⚠️ **现在的第一动作**:先输出 `**[kb-plan]**` 一行调用宣告,然后才允许读写第一个文件。
