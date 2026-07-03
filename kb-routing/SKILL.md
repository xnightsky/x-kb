---
name: kb-routing
description: "Use the MOMENT a knowledge need first appears, BEFORE invoking any kb-* member or reading repo docs yourself — about to check TODO.md / docs/plans / AGENTS rules or a module's current state; asking 'why was this designed this way'; about to web-search ecosystem practice, look up a known library's API/signatures, or deep-read a GitHub repo; about to write a plan/TODO/roadmap entry; docs feel messy or KB health in doubt. Zero-read dispatcher: classifies intent through a multi-level decision tree, prints the human-readable chain announcement (the strong-prompt protocol), then dispatches. RE-ENTRANT: whenever a new knowledge gap surfaces mid-task, come back here first."
---

# KB Routing

## Overview

KB 族**默认入口**与可再入调度器。**只做三件事：判断、宣告、分发**——判断零读取，分发带目录：路由判断仍不读文件；宣告后第一动作跑 `node skills-def/kb/helper/kb-cli.mjs chains --text "<意图>"` 看运行时目录，再分发。把「要不要走 KB、走哪个、按什么顺序」的决策收口在这里，并以人类可读的强提示词留下独立可评测的决策产物。

它不是闸门：AI 有自己的思路时可以自主直调成员（见「留白原则」）；它也不是一次性门卫：业务流程中途随时可以再入（见「再入环」）。

设计依据：路由与召回拆分评估 + 业界对照（Anthropic routing / Adaptive-RAG 前置分类 / LlamaIndex selector / LangGraph supervisor 环图再入 / IRCoT·FLARE 推理中途主动检索），Decision Log 见 `${skills}/kb/docs/plans/2026-06-07-kb-v3-family-expansion.md`。

## 拓扑（按需加载）

三层任务拓扑（宏观生命周期再入 / 中观入口决策树 / 微观成员协作网）+ kb-flow 多跳操作 + 5 条参考链谱已移出常驻正文，见 `references/routing-topology-and-chains.md`（本 skill 目录内，随安装一起走）——排链 / 再入 / 多跳 / 维护环需要细节时按需读。目录速览用 `kb-cli chains`，细节拓扑仍见 references 文档。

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

## 留白原则（软自由 × 硬开关 × 脚本感知，三层不冲突）

- **提示词层 = 软约束留白**：路由是默认协议不是强制闸门；AI 有自己的思路时自主直调、改链路、跳过路由都合法——代价只有一个：宣告必须随行（上表）。本文不写"只能/必须经路由"的反例。
- **配置层 = 硬开关**：`.kb-manifest.yaml` 的 `external_sources.*.enabled/probe` 与 `policy.*` 档位是真正的硬约束——源关了就是不能用，留白不豁免。
- **感知层 = harness 脚本**：调用对应提示词时通过 `kb-resolve` / `kb-doctor.mjs` 探测读到硬开关状态（cli 源脚本可代探、mcp 源会话内探），AI 自主直调同样会感知到——所以留白与治理不冲突：自由的是**路径选择**，不自由的是**开关与留痕**。

## 决策表（判断零读取，按序判断；树形展开见拓扑文档）

0. 非 L0 短路且非斜杠直通：宣告后跑 `node skills-def/kb/helper/kb-cli.mjs chains --text "<意图>"` 看目录（链谱模板、成员、L0、活跃实例、命中建议），再分发。
1. 用户斜杠点名 或 AI 自主直调判断成立 → 直通成员（宣告随行）。
2. L0 短路判据命中 → 不走 KB。
3. 需要内部已有知识 → kb-recall（子模式与深度由其决策树二三级定）；需要**过往教训/踩过的坑** → kb-memory（recall）。
4. 需要外部知识：单源信号明确 → 直达对应源 skill；广域 → kb-websearch；多源交叉（E2/E3）/对比/沉淀 → 按共享协议排链。
5. 需要落笔 → kb-plan；记**新教训/坑** → kb-memory（capture）。
6. 清理意图（人发起）→ kb-curate；KB 健康疑问/警示跟进 → kb-doctor；**记忆校准/倒挂** → kb-memory（calibrate，破坏性写改走人批）。
7. 复合任务（多跳链）→ 按依赖排出链后交 `node skills-def/kb/helper/kb-cli.mjs flow start --chain <id> --as <名> --print`（steer 模式），由其逐跳返回的反向提示 dispatch + 打印；单跳/L0 不起 flow。业务执行中产生新知识需求 → 再入本表（必要时 `node skills-def/kb/helper/kb-cli.mjs flow amend --on <名>` 改余链）。kb-flow 操作全解见 `references/routing-topology-and-chains.md`（本 skill 目录内，随安装一起走）。

**编排归属（路由是「处理者」还是「先行闸门」，决定这次操作归谁）**：

- **单成员任务** → 路由只是**先行闸门**：宣告后控制权即交给被分发的成员，这次操作的**处理者是那个成员**（路由先行、成员落地）。
- **排链类任务**（对比/选型、复合多步、多跳、多源交叉沉淀、维护环 doctor→curate）→ 路由**自身**持续做可见工作（排链 + 宣告 + 驱动 kb-flow + 组织对比矩阵），这次操作的**处理者就是路由本人**。链里的第一跳（常是 kb-recall 读内部约束）只是**被编排的一环**，不是这次操作的归属者——别把第一跳误当成"被选中的那个成员"而把链路降格成单点分发。

判据一句话：**要跨成员协同就归路由，只落到一个成员才归那个成员**。归路由的编排任务没有"先调哪个成员"一说（路由就是起点本身）。

## 降级路径

- **CLI 不可用 / topology 损坏**：skill 内打宣告行「目录不可用，凭 frontmatter 直觉分发」，路由照走不阻塞业务；此时退化为 frontmatter 描述 + 判断性协议分发，零依赖降级。
- **hook 卸载**：只失去自动再同步与催办；L0 独立层与 CLI 全功能，不影响路由本身。

## Boundaries

- 判断零读取：路由判断不读文件、不跑脚本；分发时跑 `kb-cli chains` 是为了给 AI 提供目录，不是判断本身。
- 不执行业务：分发后控制权归成员，本 skill 不替成员干活。
- 不拦直通、不禁自主：用户点名放行，AI 自主直调合法（宣告随行）。
- 误路由处理：成员进入后发现不该自己干 → 口头更正 + 按成员 Handoff 表交接，不回弹本 skill。
- 人批闸门（curate propose/execute）与调用方式无关，任何路径都不可绕过。
- **topology.yaml 是路由编排真相源**：成员增删、链谱变化经 `node skills-def/kb/helper/kb-cli.mjs chain add/edit/rm` 修改（自动 validate+render），`kb-cli chains` 目录是其运行时投影；本文只承载判断性协议。三层拓扑/链谱细节见 `references/routing-topology-and-chains.md`（本 skill 目录内，随安装一起走）（按需加载）。

## Verification

决策表行为评测见 `${skills}/kb/.recall/`（first-touch / routing 队列，decision 具名裁决）与迁移 doc `docs/design/2026-06-09-recall-eval-migration.md`。

---

⚠️ **第一动作**：先打 `**[kb-routing]**` 触发链路行（或 L0 短路行）；若非 L0 短路且非斜杠直通，紧跟 `node skills-def/kb/helper/kb-cli.mjs chains --text "<意图>"` 看目录，再调用任何成员/工具。别把本次加载批量塞进同一条消息。**之后整会话**：每次将 Read/web 搜/写计划前自检"是否新知识缺口、要不要再入 kb-routing"——是则先补一行链路追加。路由不是开局一次性闸门。
