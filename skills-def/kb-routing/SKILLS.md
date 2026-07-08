---
name: kb-routing
description: "Use the MOMENT a knowledge need first appears, BEFORE invoking any kb-* member or reading repo docs yourself — about to check TODO.md / docs/plans / AGENTS rules or a module's current state; asking 'why was this designed this way'; about to web-search ecosystem practice, look up a known library's API/signatures, or deep-read a GitHub repo; about to write a plan/TODO/roadmap entry; docs feel messy or KB health in doubt. Zero-read dispatcher: classifies intent through a multi-level decision tree, prints the human-readable chain announcement (the strong-prompt protocol), then dispatches. RE-ENTRANT: whenever a new knowledge gap surfaces mid-task, come back here first."
---

# KB Routing

## Overview

KB 族**默认入口**与可再入调度器。**只做三件事：判断、宣告、分发**——判断零读取，分发凭决策表直觉。把「要不要走 KB、走哪个、按什么顺序」的决策收口在这里，并以人类可读的强提示词留下独立可评测的决策产物。

它不是闸门：AI 有自己的思路时可以自主直调成员（见「留白原则」）；它也不是一次性门卫：业务流程中途随时可以再入（见「再入环」）。

设计依据：路由与召回拆分评估 + 业界对照（Anthropic routing / Adaptive-RAG 前置分类 / LlamaIndex selector / LangGraph supervisor 环图再入 / IRCoT·FLARE 推理中途主动检索），Decision Log 见 `${skills}/kb/docs/plans/2026-06-07-kb-v3-family-expansion.md`。

## 再入环

**再入是常态**：先走 KB → 走业务 → 再走 KB 不是例外。业务任一步发现信息不足即构成一次再入信号（成员的 Agent-Initiated Retrieval 条款是其成员侧表述），照常宣告、链路口头追加（如 `链路追加：… → kb-recall(再入·信号"接口语义不明")`）。

## L0 短路（不走 KB，判据上移自各成员 Anti-trigger）

命中任一 → 宣告一行后直接干活，不进任何成员：机械操作（rename/move/format、删移单个明确文件）/ 确信度充足（无疑问词、不涉规则边界）/ 同 session 已完成相同召回检索 / 用户明确说"不用查了" / 纯输出阶段。

短路宣告：`**[kb-routing]** L0 短路（机械操作）→ 直接执行，不走 KB`

## 宣告机制（一行 = 协议本体，随任何 KB 调用走）

每次 KB 调用，在它与上一个工具调用**之间**打**一行**宣告——这是 AI 在留白下表达"遵守 KB 路由制"的唯一可验收痕迹，是机制本体而非装饰：

- **格式**：`**[kb-<成员>]** 信号 → 动作`（如 `**[kb-recall]** confidence-check · L1 · 信号"输出现'大概'" → 验证`）。经路由分发时 routing 先打一行触发链路（`**[kb-routing]** 触发链路：A → B + 理由`），成员再打自己那行；AI 自主直调 / 斜杠直通时，成员那行**自带信号语境**即等价完成路由义务。
- **多源 / 排链**：多打一行调度摘要（源探测/跳过/落点，见共享协议）。**再入**：业务中途照打一行（`链路追加：… → kb-recall(再入·信号"…")`）。
- **唯一硬约束（防真失败，非仪式）**：宣告必须有物理插入点——**别把多个 KB skill 批量塞进同一条消息**，否则没处打、协议失效（2026-06-07 实测：routing→recall→plan 连环加载全程零打印）。加载完 skill 后的下一段输出必须先是宣告行。

输出头：`**[kb-routing]**`=路由决策 / `**[kb-<成员>]**`=成员调用 / `**[kb-doctor]**`=警示与诊断（原 `**[冲突提示]**` 已并入）/ `**[kb-flow]**`=多跳流转（脚本 authored，AI 原样 relay）。

## 留白原则

- **提示词层 = 软约束留白**：路由是默认协议不是强制闸门；AI 有自己的思路时自主直调、改链路、跳过路由都合法——代价只有一个：宣告必须随行。本文不写"只能/必须经路由"的反例。
- **配置层 = 调用方传入**：外部源可用性、深度档位等参数由调用方在任务上下文中传入。留白不豁免传入后的约束。

## 决策表（判断零读取，按序判断；树形展开见拓扑文档）

0. 非 L0 短路且非斜杠直通：按决策表直觉判断后宣告分发。若调用方提供了运行时链路状态或目录，可参考其判断。
1. 用户斜杠点名 或 AI 自主直调判断成立 → 直通成员（宣告随行）。
2. L0 短路判据命中 → 不走 KB。
3. 需要内部已有知识 → kb-recall（子模式与深度由其决策树二三级定）；需要**过往教训/踩过的坑** → kb-memory（recall）。
4. 需要外部知识：单源信号明确 → 直达对应源 skill；广域 → kb-websearch；多源交叉（E2/E3）/对比/沉淀 → 按共享协议排链。
5. 需要落笔 → kb-plan；记**新教训/坑** → kb-memory（capture）。
6. 清理意图（人发起）→ kb-curate；KB 健康疑问/警示跟进 → kb-doctor；**记忆校准/倒挂** → kb-memory（calibrate，破坏性写改走人批）。
7. 复合任务（多跳链）→ 按依赖排出链后逐跳 dispatch，每跳完成后评估下一跳。业务执行中产生新知识需求 → 再入本表。

**编排归属（路由是「处理者」还是「先行闸门」，决定这次操作归谁）**：

- **单成员任务** → 路由只是**先行闸门**：宣告后控制权即交给被分发的成员，这次操作的**处理者是那个成员**（路由先行、成员落地）。
- **排链类任务**（对比/选型、复合多步、多跳、多源交叉沉淀、维护环 doctor→curate）→ 路由**自身**持续做可见工作（排链 + 宣告 + 组织对比矩阵），这次操作的**处理者就是路由本人**。链里的第一跳（常是 kb-recall 读内部约束）只是**被编排的一环**，不是这次操作的归属者——别把第一跳误当成"被选中的那个成员"而把链路降格成单点分发。

判据一句话：**要跨成员协同就归路由，只落到一个成员才归那个成员**。归路由的编排任务没有"先调哪个成员"一说（路由就是起点本身）。

## 降级路径

- 无外部运行时状态：skill 退化为凭 frontmatter 描述 + 判断性协议分发，零依赖降级。

## Boundaries

- 判断零读取：路由判断不读文件、不跑脚本。
- 不执行业务：分发后控制权归成员，本 skill 不替成员干活。
- 不拦直通、不禁自主：用户点名放行，AI 自主直调合法（宣告随行）。
- 误路由处理：成员进入后发现不该自己干 → 口头更正 + 按成员 Handoff 表交接，不回弹本 skill。
- 人批闸门（curate propose/execute）与调用方式无关，任何路径都不可绕过。
- 本 skill 只承载判断性协议。参考链路模板和编排细节见本 skill 目录下的 `references/routing-topology-and-chains.md`（按需加载）。

## Verification

决策表行为评测见 `${skills}/kb/.recall/`（first-touch / routing 队列，decision 具名裁决）与迁移 doc `docs/design/2026-06-09-recall-eval-migration.md`。

---

⚠️ **第一动作**：先打 `**[kb-routing]**` 触发链路行（或 L0 短路行），再执行调用成员或工具。别把多个 kb skill 批量塞进同一条消息。**之后整会话**：每次将 Read/web 搜/写计划前自检"是否新知识缺口、要不要再入 kb-routing"——是则先补一行链路追加。路由不是开局一次性闸门。
