# Harness 脚本范式调研：AI 与确定性程序的协作场景

> **2026-06-02 创建**。从 [`manifest-harness.md`](manifest-harness.md) 抽离。后者讨论"要不要给 `.kb-manifest.yaml` 加 harness"这个**具体案例**；本文抽出更通用的问题：**harness 脚本（Agent 调用的确定性程序）在 agent 体系里有哪些场景，每种"程序返回值如何影响 AI 行为"对应什么已确立的技术范式，哪些命名是硬的、哪些是广义类比。** 信源复用 manifest-harness 调研同一轮检索（未额外深挖，见末尾「待验证项」）。

## 调研问题

Agent 调用一个确定性脚本，脚本的返回值反过来影响 Agent 的后续行为。这种协作有哪些典型场景？每种场景的**准确命名**是什么、**确定性**多高？

## 核心区分：harness 返回值的三种「力度」

harness 不只是"被 AI 调用的工具"——它的返回值对 AI 的**约束力度**分三档，这是理解全部场景的主轴：

| 力度 | 返回什么 | 对 AI 的作用 | 控制流方向 |
| --- | --- | --- | --- |
| 弱 | **事实 / 数据** | AI 拿去接地，自己决定怎么用 | 单向（AI 主导） |
| 中 | **决策 / 路由** | AI 据此转向某分支 | 反转（脚本主导下一步） |
| 强 | **指令 / prompt** | AI 上下文被改写，行为跳转 | 反转（脚本主导内容） |

力度越往下，控制权越从「认知层（LLM）」翻转向「harness 层（确定性代码）」——即**控制反转**（见下「统摄范式」）。

## 场景分类（7 类）

| # | 场景 | 返回什么 | 范式锚点 | 本仓对应 |
| --- | --- | --- | --- | --- |
| 1 | 路径 / 配置解析 | 事实 | grounding | `kb-resolve.mjs plans → docs/plans`（详见 manifest-harness.md） |
| 2 | 路由 / 交接 | 决策 | handoff / Command / IoC | kb skill 的 `Handoff` ＋ `Handoff Payload` 表 |
| 3 | 返回提示词 | 指令 | instructions-as-data / 动态注入 | skill 机制本身（invoke 后返回的是指令） |
| 4 | 校验 / 守卫 | pass / fail | guard rail | `kb-check-consistency.mjs`、Freshness 守卫 |
| 5 | 状态外置 | 当前状态 | externalized state | manifest `policy` 段、frontmatter status |
| 6 | 确定性计算外包 | 算好的值 | 消除幻觉的"计算接地" | 引用计数、跑测试、token 估算 |
| 7 | 编排 | 调度 agent | IoC / orchestration | `Workflow` 工具（脚本编排 agent） |

### 1. 路径 / 配置解析 → grounding（弱力度）

AI 自己"记住 `docs/plans`"是**概率性**的（长上下文漂移、幻觉）；脚本输出是**确定、可复核**的。把"路径是什么"从 AI 记忆挪到脚本输出 = **LLM grounding（接地）**：用外部确定事实锚定生成。这是"为什么不写死路径给 AI"的最深答案——写死只是"此刻对"，resolve 是"每次都对且可复核"。
> 边界：按 [12-Factor Config](https://12factor.net/config)，这类"内部模块布线"严格说属于 best-done-in-code，manifest 的正当性在 **SSOT + 可移植性**而非"配置外部化"（详见 manifest-harness.md 反方章）。

### 2. 路由 / 交接 → handoff / IoC（中力度）

脚本返回一个"下一步去哪"的决策，AI 据此转向。工程载体：[LangGraph `Command(goto=…)`](https://blog.langchain.com/command-a-new-tool-for-multi-agent-architectures-in-langgraph/)——节点返回时**既 update state 又 goto 下一节点**，destination + payload。本仓 kb skill 的 `Handoff`（交接目标）＋ `Handoff Payload`（必传字段）**结构上等价**，只是现在靠 Agent 读表执行、未硬编码成 `Command`。

### 3. 返回提示词 → instructions-as-data（强力度）

脚本直接返回一段 prompt，AI 上下文被改写、行为彻底跳转。**skill 机制本身就是这个**：skill 被 invoke 后"返回内容"即 AI 要 follow 的指令——返回的是*指令*不是*数据*。学术上无统一专名，工程叫 prompt steering / instructions-as-data。

### 4. 校验 / 守卫 → guard rail（中力度，否定式）

脚本返回 pass/fail，fail 时阻断或改道 AI 行为。`kb-check-consistency.mjs`（plan 引用、status 覆盖、manifest paths 存在性）、Freshness 守卫属此类。本质是用确定性断言给概率性生成加护栏。

### 5. 状态外置 → externalized state（弱力度）

AI 不自持状态，每次查权威源。manifest `policy` 段（default_depth / scan_decisions）、frontmatter status 都是外置状态——AI 行为随外部状态调整，而非靠上下文记忆。

### 6. 确定性计算外包 → 计算接地（弱力度）

把 AI 算不准的（精确计数、测试结果、token 估算）交给脚本，返回确定值。本质是 grounding 的"计算"变体——LLM 不擅长精确算术/枚举，外包给确定性代码消除这类幻觉。

### 7. 编排 → IoC / orchestration（最强）

确定性脚本主导整个控制流，AI 是被它调度的组件。`Workflow` 工具（`pipeline` / `parallel` 编排 agent）是教科书式控制反转——脚本是 main program，agent 在受控节点决策。

## 统摄范式（及其确定性 / 争议）

### 控制反转（Inversion of Control）—— **确定**

场景 2/3/7 的共同本质。[Martin Fowler — IoC](https://www.martinfowler.com/bliki/InversionOfControl.html)：Hollywood Principle "Don't call us, we'll call you"；Fowler 点明 **IoC 正是框架区别于库的关键**（库是你调它，框架是它调你）。这是本文最硬、可一手追溯、争议最小的命名。

### neuro-symbolic「符号当控制器」—— **广义类比，有争议**

把"LLM 调确定性脚本"归为 neuro-symbolic（神经侧 LLM + 符号侧脚本），**成立于广义定义但有学界争议**：
- 支持广义：[MRKL / AI Agents are Neuro-Symbolic（Aurelio AI）](https://www.aurelio.ai/learn/ai-agents)、[LLMs Are Neurosymbolic Reasoners（arXiv 2401.09334）](https://arxiv.org/pdf/2401.09334) 主张 ReAct/tool-use 即 neuro-symbolic。
- 反方：检索显示 **窄义 tool-calling 被视为 neuro-symbolic 的 "minimal / incomplete view"**；严格 neuro-symbolic 指神经与符号的**深度融合**（知识图谱推理、可微逻辑、符号求解器嵌入学习循环），见 [Defining Neurosymbolic AI（arXiv 2507.11127）](https://arxiv.org/pdf/2507.11127)、[Wikipedia](https://en.wikipedia.org/wiki/Neuro-symbolic_AI)。
> **结论**：称 `kb-resolve` 为 neuro-symbolic 是**广义类比**，属该范式最小/边缘形态，**不是定论**。精确命名应落回 IoC + handoff（场景 2/7）或 grounding（场景 1）。

### 双向控制流 / 认知架构 —— **概念有据，具体命名非标准**

"控制在认知层与执行层间双向流动"的概念见分层认知架构文献：[CoALA（arXiv 2309.02427）](https://arxiv.org/pdf/2309.02427)、[ACE（arXiv 2310.06775）](https://arxiv.org/pdf/2310.06775)。但 **"Cognitive Layer ↔ Harness Layer"这个具体双层命名查不到权威固定出处**——是准确的描述，非确立专名。其确立对应物：mixed-initiative（Horvitz 1999）＋ IoC。

## 命名的确定性分级（直接回答「叫什么、确定吗」）

| 术语 | 确定度 | 出处 |
| --- | --- | --- |
| Inversion of Control / Hollywood Principle | **确定** | Fowler（一手 bliki） |
| handoff / Command 路由 | **确定** | LangGraph 官方 |
| LLM grounding | **确定**（广泛使用） | 综述/工程共识 |
| guard rail | **确定**（工程通用） | 业界通用 |
| instructions-as-data / prompt steering | 工程叫法，**非学术专名** | 各家工程 |
| neuro-symbolic「符号当控制器」 | **广义类比，有争议** | arXiv，存在 debate |
| bidirectional control flow（cognitive↔harness） | 概念有据，**具体命名非标准** | CoALA/ACE（概念）；双层命名无出处 |

## 已验证事实

- IoC = Hollywood Principle，是框架区别于库的关键（S1，Fowler 一手）。
- LangGraph `Command` 从节点返回时同时 update state 与 goto 下一节点（S1，官方 blog）。
- neuro-symbolic 对 LLM+tool 是否够格存在明确 debate；窄义 tool-calling 被视为 minimal view（S1/S2，arXiv + 检索）。
- 分层认知架构（CoALA/ACE）含层间双向控制流概念（S1/S2，arXiv）。
- 本仓 kb `Handoff`+`Handoff Payload` 结构对应 LangGraph handoff 的 destination+payload（S0，仓内可复核）。

## 推断（标注，不作硬结论）

- **[推断 S4]** 场景 4（guard rail）、5（externalized state）、6（计算外包）目前每类只有仓内单源 + 工程常识支撑，未找一手权威专名背书 → 待验证项 1。
- **[推断 S4]** 7 类场景的边界并非互斥（如 6 是 1 的计算变体、2/7 同属 IoC），分类是为可读性而非正交划分。

## 待验证项

1. guard rail / externalized state / 双向控制流三类补一手权威源（arXiv / 官方），消除当前单源。
2. 复核"instructions-as-data"是否已有学界统一命名（本轮未找到）。
3. 若 kb 模块跨仓分发，场景 2 的 `Handoff` 是否值得从"AI 读表"硬编码为 `Command` 式确定性路由。

## 剩余风险

- 本文信源按用户选择**复用 manifest-harness 同一轮检索**，未对 7 类逐一深挖；guard rail / 状态外置 / 双向控制流的命名硬度低于 IoC/handoff，引用时需保留"工程叫法 / 有争议"标注。
- neuro-symbolic 一词易被读者当定论，全文已标注"广义类比·有争议"，迁移/引用时不可去掉该限定。

## 信源校准

| 来源 | 等级 | 用于 |
| --- | --- | --- |
| 本仓 kb `Handoff` 表 / `Workflow` / `kb-resolve` / `kb-check-consistency` | **S0** | 场景 1/2/4/7 仓内对应 |
| [Inversion of Control — Martin Fowler](https://www.martinfowler.com/bliki/InversionOfControl.html) | **S1** | 控制反转（确定命名） |
| [LangGraph Command（LangChain 官方）](https://blog.langchain.com/command-a-new-tool-for-multi-agent-architectures-in-langgraph/) | **S1** | handoff / 路由 |
| [12-Factor Config](https://12factor.net/config) | **S1** | 场景 1 边界 |
| [Neuro-symbolic AI（Wikipedia）](https://en.wikipedia.org/wiki/Neuro-symbolic_AI) | **S1** | 范式定义 |
| [Defining Neurosymbolic AI（arXiv 2507.11127）](https://arxiv.org/pdf/2507.11127) | **S2** | 论文级定义（窄义） |
| [LLMs Are Neurosymbolic Reasoners（arXiv 2401.09334）](https://arxiv.org/pdf/2401.09334) | **S2** | 广义支持方 |
| [CoALA（arXiv 2309.02427）](https://arxiv.org/pdf/2309.02427) ／ [ACE（arXiv 2310.06775）](https://arxiv.org/pdf/2310.06775) | **S1 / S2** | 双向控制流 / 认知架构 |
| [AI Agents are Neuro-Symbolic（Aurelio AI）](https://www.aurelio.ai/learn/ai-agents) | **S3** | 广义主张（非定论，标注用） |
| [LLM Grounding（术语解释）](https://www.iguazio.com/glossary/llm-grounding/) | **S3·辅助** | grounding 工程说法 |

## 更新时间

- 2026-06-02（创建：从 manifest-harness.md 抽离 harness 通用范式；7 类场景 + 确定性分级；neuro-symbolic 降级为「广义类比·有争议」，硬命名落回 IoC/handoff）
