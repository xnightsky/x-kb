---
status: draft
date: 2026-07-12
method: deep-research（5 角度 fan-out → 24 源抓取 → 97 claim 抽取 → 25 条三票对抗验证 → 17 存活）
scope: 为「声明式配置驱动 · 非线性 · AI 判分支」的多步 agent 路由编排选型
related: 2026-07-12-nonlinear-orchestration-graph-native-flows.md（设计草案，本调研为其选型依据）
---

# 非线性编排的状态管理方案选型调研

> 一句话裁决：**没有任何现成库能同时满足「声明式 + 非线性(链/树/含回环图) + AI 判分支 + Node + Mermaid 渲染 + 人批闸门」全部约束**。证据支持的路线是——**自研轻量 stepper（kb-flow）+ 照 statechart 思想建模状态形状**，按需借 `@statelyai/graph` 出 Mermaid；**不引入完整 XState 运行时，也不上 Camunda 这类重量级 BPM 平台**。YAGNI 成立：kb-flow 近乎零采纳，现在为「将来可能的图」引重依赖是堆料。

> **可信度标注**：本文每条论断标 `[✓3-0]`（三票满票确认）/ `[✓2-1]`（多数确认，措辞从弱）/ `[✗1-2]`/`[✗0-3]`（对抗验证中被推翻，**不得当结论用**）/ `[?]`（未坐实，待核）。

---

## 0. 三处对我先前说法的更正（诚实收口）

前几轮我用轻量搜索给过一些说法，本轮 deep-research 的对抗验证**推翻或未能坐实**其中三条，据实更正：

1. **「XState 的 guard/action 可用 `setup()` 字符串引用、从而 machine config 保持 JSON 可序列化」——未坐实 `[✗1-2]`**。这条恰好直接关系到 x-kb「YAML 声明式配置」的可行性，本轮证据不足以坐实，**降级为待核实**，不能当作「XState config 能干净序列化成 YAML」的依据。（见 §7 待核实）
2. **「`@xstate/graph` 能出 Mermaid、能表达 cycle」——错 `[✓3-0]`**。`@xstate/graph` 是**模型驱动测试/路径遍历**工具，`getSimplePaths` 只给**非循环**路径切片，**结构性表达不了 cycle 本身**；真正的 Mermaid 导出在**另一个独立包 `@statelyai/graph`**（`@statelyai/graph/mermaid` 的 `toMermaidFlowchart`）。
3. **「xstate-viz 可免费自托管做可视化编辑」——不可靠 `[✗0-3]` + `[✓3-0]`**。`statelyai/xstate-viz` 仓库**已于 2024-02-25 归档只读**，官方引导转向云端 state.new；本地无账号自托管**未被证实**。免费可视化编辑的现实是 Stately Studio Community 档（见 §4）。

---

## 1. 全景对比表

> **信源列图例**：`[✓]`=本轮 deep-research 三票验证源；`[前轮]`=更早的轻量单次搜索、未经本轮对抗验证；`[无]`=本轮未取得独立信源，裁决基于一般认知/需补证。

| 方案 | 表达 链/树/图+cycle | AI 判分支契合 | 库/标准 · Node | Mermaid | 免费可视化编辑 | 采纳/维护 | 对 x-kb 裁决 | 信源 |
|---|---|---|---|---|---|---|---|---|
| **XState v5** | 状态机原生回环 | guard 须**纯同步布尔** `[✓2-1]`，AI 判需外包裹 | 库(重)·Node ✓ | 经独立包 `@statelyai/graph` | Stately Community（仅公开项目） | 最活跃 5.32.4、~495万周下载/2.96万★ `[✓3-0]` | **借思想，不引运行时** | `[✓]`[guards](https://stately.ai/docs/guards)·[graph](https://stately.ai/docs/xstate-graph)·[npmtrends](https://npmtrends.com/javascript-state-machine-vs-robot3-vs-xstate)·[async-guards反证](https://github.com/rlaffers/xstate-async-guards) |
| **@xstate/store** | ✗（无具名状态/转移图） | 不适用 | 库(轻)·Node ✓ | ✗ | — | 活跃（XState 团队） | 出局：非状态机、表达不了图 | `[前轮]`[docs](https://stately.ai/docs/xstate-store) |
| **@xstate/fsm** | ✗（扁平 FSM） | — | 库·Node ✓ | ✗ | — | **已弃用**，v5 主仓移除代码 `[✓3-0]` | 出局：已退役 | `[✓]`[npm](https://www.npmjs.com/package/@xstate/fsm)·[v4 docs](https://stately.ai/docs/xstate-v4/xstate/packages/xstate-fsm) |
| **javascript-state-machine** | 有限 | — | 库·Node ✓ | ✗ | — | **停维**：3.1.0，8年无发版 `[✓3-0]` | 出局：bus-factor 已爆 | `[✓]`[npmtrends](https://npmtrends.com/javascript-state-machine-vs-robot3-vs-xstate) |
| **robot3** | FSM 级 | — | 库(微型)·Node ✓ | robot3-viz Mermaid **未证实** `[✗0-3]` | 弱 | 活跃，~6.4–8.7万周下载/2000+★ `[✓3-0]` | 备选，但 Mermaid 无证据 | `[✓]`[repo](https://github.com/matthewp/robot)·[npmtrends](https://npmtrends.com/javascript-state-machine-vs-robot3-vs-xstate) |
| **Zag（zagjs）** | 组件级 | — | 库(UI逻辑)·Node ✓ | ✗ | — | 活跃 | 出局：定位是 UI 组件交互，非编排 | `[前轮]`[zagjs](https://zagjs.com/overview/introduction) |
| **@edium/fsm · Finity** | FSM 级 | — | 库(微型)·Node ✓ | ✗ | — | 长尾小众，无独立采纳数据 | 出局：bus-factor 高 | `[无]` 本轮未取得独立信源 |
| **LangGraph / LangGraph.js** | 节点+条件边+cycles | **最贴**（条件边可由 LLM 决定）——本轮**证据薄弱** `[✗1-2]` | 库(重，主力 Python)·.js 生态弱 | ✗ | ✗ | 生态大但本轮深挖不足 | 语义参照系，不引依赖 | `[✗1-2]`[repo](https://github.com/langchain-ai/langgraphjs) + 佐证博客 [Elastic HITL](https://www.elastic.co/search-labs/blog/human-in-the-loop-hitllanggraph-elasticsearch)·[router 模式](https://shafiqulai.github.io/blogs/blog_10.html) |
| **ASL / Argo / CWL / BPMN** | 「Iterative Execution」7平台皆支持 `[✓2-1]`，但**多为有限 Map/Retry，非图级 cycle** | 确定性条件，非 AI 判 | 标准(多含厂商运行时)·多不原生 | 部分 | 各异 | 成熟 | 出局：确定性、循环≠再入图、非 Node 原生 | `[✓]`[Serverless Workflow 对比表](https://github.com/serverlessworkflow/specification/blob/main/comparison.md) |
| **Camunda agentic BPMN** | 图级（BPM 引擎） | **先例**：AI=非确定性部分，叠加确定性 BPMN 上、不替代 `[✓3-0]` | 重量级商业·JVM ✗ | ✗ | 商业 | 新产品线，生产落地存疑(~11%) `[?]` | **架构隐喻参考**，非 drop-in | `[✓]`[docs](https://docs.camunda.io/docs/components/agentic-orchestration/agentic-orchestration-overview/)·[blog](https://camunda.com/blog/2025/07/ai-agent-or-based-rule-dmn-ai-powered-orchestration/) |
| **AgentSPEX**（学术） | if/while/for_each/parallel/call（**结构化循环，非任意图重入**） | 面向 LLM-agent 流水线 | 学术原型·Node 未知 | 未知 | 自带编辑器 | **几乎零采纳** `[✓3-0]` | **设计参照**（最像 x-kb 在做的事），非成熟库 | `[✓]`[arXiv 2604.13346](https://arxiv.org/abs/2604.13346)·[repo](https://github.com/ScaleML/AgentSPEX) |
| **Structured Graph Harness**（学术） | **DAG-only，执行前 acyclic 校验，无重入** `[✓3-0]` | 确定性 | 学术 | — | — | 学术 | 反例参照（与 cycle 需求直接冲突） | `[✓]`[arXiv 2604.11378](https://arxiv.org/pdf/2604.11378) |
| **Microsoft Agent Framework**（声明式 workflows） | 声明式 agent 编排 | 大厂方向，本轮未深挖 | 一手源，未纳入核心结论 | — | — | 新 | 留意，非本轮候选 | `[前轮/一手]`[MS docs](https://learn.microsoft.com/en-us/agent-framework/workflows/declarative) |

---

## 2. 逐候选详评（要点 + 信源）

> 每个候选的信源链接见 §1 表末「信源」列；下文内联的 `[✓3-0]`/`[✓2-1]`/`[✗1-2]`/`[✗0-3]` 是该具体论断在三票对抗验证中的票数，`[?]` 为未坐实。

### 2.1 XState v5 —— 生态最强，但两处结构性张力
- **最活跃**：5.32.4（本轮约 10 天前发布，9 年仓库），~495 万周下载 / ~2.96 万 GitHub★，与其它 FSM 库断层领先 `[✓3-0]`。
- **张力一（AI 判分支）**：官方**建议/强烈倾向** guard 为「纯同步、只返 true/false」的函数 `[✓2-1]`；社区专门有第三方 `xstate-async-guards` 反证官方不原生支持异步 guard；主流做法是把异步逻辑拆到独立 `invoke` 的 actor 里。→ 用 XState 表达「AI 判分支」，必须建模成**「先 invoke actor 跑完 LLM 判断、写入 context，再让同步 guard 读 context 做布尔判断」**，guard 本身不能 await LLM。
- **张力二（cycle 可视化）**：`@xstate/graph` 是模型测试/遍历，`getSimplePaths` 只出**非循环**路径 `[✓3-0]`，表达不了 cycle 本身；Mermaid 导出在独立包 `@statelyai/graph`。
- **序列化性**：能否用 `setup()` 字符串引用让 config 保持纯 JSON/YAML 可序列化——**本轮未坐实 `[?]`**。

### 2.2 微型 FSM 库 —— bus-factor 已经兑现为事实
- `javascript-state-machine`：8 年无发版、事实停维 `[✓3-0]`——**排除**。
- `@xstate/fsm`：已正式弃用、v5 主仓移除相关代码 `[✓3-0]`——**排除**。
- `robot3`：仍活跃（~6.4–8.7 万周下载 / 2000+★），函数式不可变；但 **robot3-viz 是否支持 Mermaid 未被证实 `[✗0-3]`**——走它则 x-kb「Mermaid 渲染」硬约束没有可验证支撑。
- `@edium/fsm` / `Finity`：本轮未取得独立采纳数据，属长尾小众，bus-factor 风险高，不建议长期依赖。

### 2.3 LangGraph —— 语义最贴 x-kb，却是本轮**最大证据缺口**
- 直觉上最匹配（节点 + LLM 决定的条件边 + cycles + interrupt 人在环），`recommendations.md` 也早列为对标。
- **但**本轮关于 LangGraph.js 的两条 claim（「底层编排框架」自我定位、原生 human-in-the-loop）**均被对抗验证推翻 `[✗1-2]`**——不是说它没有，而是本轮证据不足以坐实，是当前证据链最薄的一环（见 §7 待核实）。
- 一个**未经三票坐实、但值得记的先例模式**（来自博客抓取）：LangGraph 的 router 函数应是纯函数——只读 state、返回下一节点名字符串，**不调用 LLM**；真正的 AI 判定发生在 router **之前**的普通节点（如 classify 节点调 LLM 写入 state），router 只做「结果→节点名」查表。→ 与 XState 的「actor 判 → 写 context → 同步 guard 读」**是同一架构**（见 §5）。

### 2.4 确定性工作流标准（ASL / Argo / CWL / BPMN / Serverless Workflow）
- Serverless Workflow 官方对比表：7 个平台（含 ASL/Argo/BPMN/Prefect/Dagster）均标「Iterative Execution」支持 `[✓2-1]`（**注意：该表是规范作者自评，有自证偏向**）。
- **关键澄清**：这些「循环」多是**有限次 Map/Retry 迭代**，**不等于** x-kb 需要的**图级 cycle / 再入**；且它们的条件是**确定性**表达式，不处理「AI 判分支」。→ 借「Choice/Default 分支」词汇可以，但语义不能照搬。

### 2.5 Camunda agentic BPMN —— 「AI 判分支」的可查证业界先例
- 明确把 AI agent 定位为处理流程**「非确定性部分」**的组件，与人工任务、确定性规则集在同一端到端流程协同，**叠加在 BPMN 既有确定性建模之上、而非取代** `[✓3-0]`；架构文档更强佐证「在不牺牲可预测性的前提下混合确定性与 AI 驱动编排」，职责划分为「LLM 决定调哪个工具 / 引擎执行确定性 activity」。
- → 这正是 x-kb 想要的取向（AI 判分支 ≠ 确定性 guard）的**架构隐喻**。但 Camunda 是 JVM 重量级商业 BPM 引擎，**非可嵌入 CLI 的 drop-in 库**；且 agentic 产品线新、生产落地比例存疑 `[?]`。

### 2.6 新兴学术方向（2026）
- **AgentSPEX**（arXiv 2604.13346 / github ScaleML/AgentSPEX）：**声明式 YAML** 描述 LLM-agent 工作流，typed steps（task/if/while/for_each/parallel/call）、显式状态、checkpointing、与 Python 解耦，**自带图形+YAML 可视化编辑器** `[✓3-0]`。**设计理念上最像 x-kb 正在做的事**——但发布仅数月、**几乎零生态采纳**，且 while/for_each 是**结构化循环**而非任意拓扑图重入，只能当**设计参照**，不是可采用的成熟库。
- **Structured Graph Harness**（arXiv 2604.11378）：**DAG-only、执行前 acyclic 校验、节点无重入** `[✓3-0]`——与 x-kb 的 cycle 需求**直接冲突**，只作「确定性无环编排」反例参照。
- 另有 **Microsoft Agent Framework 的 declarative workflows**（learn.microsoft.com，一手源）作为大厂声明式 agent 编排方向，可留意但本轮未纳入核心结论。

---

## 3. 四个核心问题的回答

**Q1：有没有可直接采用的库？** —— **没有 drop-in**。同时卡住「声明式 + 非线性含 cycle + AI 判分支 + Node + Mermaid + 人在环」全部约束的现成库不存在。最接近的 XState 生态在「AI 判分支」「cycle 可视化」「config 纯序列化」三点都需外部包裹或另有局限；LangGraph 语义贴但非声明式 YAML、且是重运行时（主力 Python），本轮证据还最薄。→ 只能**照标准/思想建模**，不是照搬某个库。

**Q2：引运行时 vs 只借格式+图工具？** —— 证据倾向**只借思想、运行时自研**。引完整 XState interpreter：换来状态跟踪 + 生态，但 ① guard 纯同步与「AI 判分支」硬冲突，得整套 actor 包裹；② config 纯 YAML 序列化未坐实；③ cycle 可视化要另引 `@statelyai/graph`；④ kb-flow 现有落盘逻辑要让位。成本明显高于收益，尤其在 kb-flow 近乎零采纳时。→ **保留自研轻量 stepper**，仅在「要出图」时按需借 `@statelyai/graph/mermaid`（可选，非必需）。

**Q3：业界怎么处理「AI 决定分支」而非确定性 guard？** —— 收敛到**同一模式**（见 §5）：把「AI 决策」与「转移选择」**拆成两阶段**——AI 在**节点/actor** 里算出结果写入状态，**转移/guard/router 只做纯查表**。Camunda（AI 负责非确定性部分 + 引擎执行确定性）`[✓3-0]`、XState（invoke actor → context → 同步 guard）`[✓2-1]`、LangGraph（LLM 节点 → state → 纯 router，`[?]` 未坐实）三方同构。

**Q4：免费可视化编辑 + 锁定风险？** —— Stately Studio **Community 档永久免费但仅限公开项目**，私有/未列出需付费（Pro $39/月起）`[✓3-0]`；旧开源 xstate-viz **已归档、自托管不可靠** `[✗0-3]`。→ 免费全功能拖拽编辑 = 项目必须公开云端；要私有免费只能退回 Mermaid（无 XState 语义）或 AgentSPEX 自带编辑器（不成熟）。锁定风险体现为「私有可视化需付费」，非完全锁死（machine 可导 JSON/Mermaid）。

---

## 4. 关键架构模式：AI 判分支 = 「算在节点、转移只查表」

本轮最有价值的横切结论——**三个独立体系收敛到同一模式**，正是 x-kb 该照搬的：

```
AI 决策阶段（节点/actor）          转移选择阶段（guard/router/边）
─────────────────────────         ─────────────────────────────
LLM 读上下文 → 产出判定 → 写入状态  →  纯函数读状态 → 映射到下一步
（非确定性，归 AI）                    （确定性、无副作用、可校验/可视化）
```

- **Camunda** `[✓3-0]`：AI agent 处理非确定性部分，底层引擎执行确定性 activity。
- **XState** `[✓2-1]`：`invoke` actor 跑 LLM 判断 → 写 context → **同步 guard** 读 context 做布尔判断。
- **LangGraph** `[?]`：classify 节点调 LLM 写 state → **纯 router** 查表返回节点名（本轮未三票坐实，仅博客证据）。

对 x-kb 的直接含义：设计里的 `branches`/`when` 不应是「配置里塞条件让引擎/AI 现算」，而是 **AI 在一步里判完、把选择作为 event/state 交给 stepper，stepper 只做「合法转移 + 存当前态」**。这与前一版设计草案「分支判定归 AI、guard 仅硬约束」方向一致，且现在有三方业界背书。

---

## 5. 对 x-kb 的裁决 + YAGNI 判断

**裁决**：
1. **不引 XState 运行时、不上 Camunda**——收益不抵成本，且 kb-flow 零采纳期不该加重依赖。
2. **保留自研轻量 stepper**，把 flow 状态形状**照 statechart 思想建模**（状态=步骤、事件=转移、回环=再入），但只借**概念词汇**，不背运行时。
3. **AI 判分支照 §4 两阶段模式**：AI 一步内判完 → 选择作为 event → stepper 纯转移。
4. **可视化/校验按需、可选**：要出图时借 `@statelyai/graph/mermaid`（一次性依赖，非运行时）；或继续现有 Mermaid 生成。免费拖拽编辑（Stately Community）仅在能接受配置公开时可选。
5. **AgentSPEX 作设计参照**盯着——它是唯一「声明式 YAML + 显式控制流 + 可视化」的同类，成熟后再评估。

**YAGNI 判断**：**现在不值得为「将来的图」上任何重方案**。证据显示无 drop-in、最贴的候选证据最薄、而 x-kb 的编排层本身「运行时价值未证（kb-flow 近乎零采纳）」。合理动作是**先把模型词汇对齐 statechart（轻，纯设计收益）**，运行时维持线性、逐步验证真实非线性用例，用采纳数据决定要不要再投入——与 `recommendations.md`「场景库需挣得存在、只对分发管道做减法」一致。

---

## 6. x-kb flow ↔ statechart 映射草案（修正版）

> **先摆 statechart 的出处**（否则「照 statechart 建模」只是空话）——以下均为权威一手源，属标准/奠基论文，无需对抗验证：
> - **Harel 1987**《Statecharts: A Visual Formalism for Complex Systems》（Science of Computer Programming 8:231–274）：在状态转移图上引入**层级(hierarchy)、并发(concurrency)、通信(communication)** 三要素，是 statechart 的原始形式化。[ScienceDirect](https://www.sciencedirect.com/science/article/pii/0167642387900359) · [PDF](https://dubroy.com/refs/Statecharts_a_visual_formalism_for_complex_systems.pdf)
> - **W3C SCXML**（State Chart XML，2015 正式 Recommendation）：基于 Harel State Tables 的通用状态机执行环境标准。[W3C TR/scxml](https://www.w3.org/TR/scxml/) · [2015 Rec 公告](https://www.w3.org/news/2015/state-chart-xml-scxml-state-machine-notation-for-control-abstraction-is-a-w3c-recommendation/)
> - **guard 机制**：guard 是加在 transition 上的条件；**同一 event 可挂多条 transition，运行时由各自 guard 求值择一**——这正是 x-kb「分叉」要对齐的机制（区别仅在 guard 由谁判，见特化）。[statecharts.dev: what-is-a-statechart](https://statecharts.dev/what-is-a-statechart.html)

| x-kb 概念 | statechart 对应 | 证据/出处 |
|---|---|---|
| flow 步骤 `node`（引用 skills id，不重定义节点） | state | node 独立维护=本项目设计决策（无外部源）；state 概念见 [W3C SCXML](https://www.w3.org/TR/scxml/) |
| 无条件推进 `next`（单后继） | 无 guard 的 transition | [W3C SCXML §transition](https://www.w3.org/TR/scxml/) |
| 分叉 `branches:[{when,next}]` | 同 event 多 transition + guard 择一 | [statecharts.dev: guard](https://statecharts.dev/what-is-a-statechart.html)（**x-kb 特化：guard 由 AI 判，见下**） |
| 回环 / 再入 | transition 指回已访问 state | statechart 即状态机、环为内在语义 [Harel 1987](https://www.sciencedirect.com/science/article/pii/0167642387900359) |
| 人批闸门 gate | 进某 state 前 human-in-the-loop 暂停 | 先例：Camunda human task `[✓3-0]`；LangGraph interrupt `[?]`（待核，见 §7） |
| 出图 | `@statelyai/graph/mermaid`（可选、非运行时） | `[✓3-0]` [@xstate/graph](https://stately.ai/docs/xstate-graph) |

**唯一特化**：statechart/SCXML 的 guard 是**确定性布尔**（[statecharts.dev](https://statecharts.dev/what-is-a-statechart.html)）；x-kb 的 `when` 是**散文、由 AI 判**——落地按 §4「AI 节点里判完 → 选择作为 event」，stepper 的转移仍是纯查表。此特化有 Camunda `[✓3-0]` / LangGraph `[?]` 先例背书（§4）。

---

## 7. 局限与待核实（引用前必看）

- **时效**：XState 5.32.4 距抓取仅约 10 天，npm/★ 数字会漂移，引用前复查发布日期。
- **[最大缺口] LangGraph 机制未坐实**：LangGraph.js 的条件边/interrupt/HITL 两条 claim 本轮均被推翻 `[✗1-2]`——而它恰是最贴 x-kb 的候选。**若要正式引 LangGraph 作先例，须对官方文档（`addConditionalEdges`/`interrupt()`/`Command`）单独补一轮验证。**
- **XState config 的纯 JSON/YAML 可序列化性未坐实** `[✗1-2]`：`setup()` 字符串引用能否让 config 脱离 TS 闭包完整序列化，需单独核实——直接关系 x-kb「YAML 声明」可行性。
- **Serverless Workflow 对比表有自证偏向**：其「循环支持」是作者自评；且各标准「循环」语义（有限 Map vs 图 cycle）在表格粒度分不清，不可照搬为「都支持再入图」。
- **Camunda 生产成熟度存疑** `[?]`：agentic BPMN 新，独立报告提及仅约 11% agentic 用例进生产——作先例可，作成熟度背书需补独立源。
- **AgentSPEX** 的执行 harness 是否有 Node/JS 版、Mermaid 能力如何，本轮完全未触及，借鉴其 DSL 前需补调研。
- **robot3-viz / 微型库的 Mermaid 能力** 无可验证支撑 `[✗0-3]`。

---

## 信源（按可信度）

**statechart / SCXML 标准与奠基（权威一手，标准/论文本身，无需对抗验证；本轮跟进补齐）**
- [Harel 1987《Statecharts: A Visual Formalism for Complex Systems》(ScienceDirect)](https://www.sciencedirect.com/science/article/pii/0167642387900359) · [PDF](https://dubroy.com/refs/Statecharts_a_visual_formalism_for_complex_systems.pdf)
- [W3C SCXML Recommendation (TR/scxml)](https://www.w3.org/TR/scxml/) · [2015 正式 Recommendation 公告](https://www.w3.org/news/2015/state-chart-xml-scxml-state-machine-notation-for-control-abstraction-is-a-w3c-recommendation/)
- [statecharts.dev: what is a statechart（guard/transition 机制）](https://statecharts.dev/what-is-a-statechart.html)

**一手（primary，本轮 deep-research 三票验证）**
- XState：[Guards](https://stately.ai/docs/guards) · [@xstate/graph](https://stately.ai/docs/xstate-graph) · [Studio Community plan](https://stately.ai/docs/studio-community-plan) · [Pricing](https://stately.ai/pricing) · [xstate-viz 仓库(已归档)](https://github.com/statelyai/xstate-viz) · [@xstate/fsm(v4 文档)](https://stately.ai/docs/xstate-v4/xstate/packages/xstate-fsm) · [@xstate/fsm npm](https://www.npmjs.com/package/@xstate/fsm)
- 采纳数据：[npmtrends: javascript-state-machine vs robot3 vs xstate](https://npmtrends.com/javascript-state-machine-vs-robot3-vs-xstate) · [robot3 仓库](https://github.com/matthewp/robot)
- 标准/先例：[Serverless Workflow 对比表](https://github.com/serverlessworkflow/specification/blob/main/comparison.md) · [Camunda agentic orchestration](https://docs.camunda.io/docs/components/agentic-orchestration/agentic-orchestration-overview/)
- 新兴：[AgentSPEX(arXiv 2604.13346)](https://arxiv.org/abs/2604.13346) · [AgentSPEX 仓库](https://github.com/ScaleML/AgentSPEX) · [Structured Graph Harness(arXiv 2604.11378)](https://arxiv.org/pdf/2604.11378) · [LangGraph.js 仓库](https://github.com/langchain-ai/langgraphjs) · [Microsoft Agent Framework declarative](https://learn.microsoft.com/en-us/agent-framework/workflows/declarative)
- workaround 反证：[xstate-async-guards](https://github.com/rlaffers/xstate-async-guards)

**博客（LangGraph 人在环/router 模式，本轮未三票坐实，仅佐证方向）**
- [Elastic: HITL with LangGraph](https://www.elastic.co/search-labs/blog/human-in-the-loop-hitllanggraph-elasticsearch) · [LangGraph router 模式(shafiqulai)](https://shafiqulai.github.io/blogs/blog_10.html) · [Camunda: AI agent orchestration](https://camunda.com/blog/2025/07/ai-agent-or-based-rule-dmn-ai-powered-orchestration/)
