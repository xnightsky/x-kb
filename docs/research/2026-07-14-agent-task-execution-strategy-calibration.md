---
status: active
implementation_status: partial
date: 2026-07-14
updated: 2026-07-14
scope: 校准 AI coding 任务的执行策略分级，以及 inline、任务队列、可恢复执行与 KB 召回之间的边界
related:
  - ../architecture/injection-contract.md
  - ../design/2026-07-14-cli-sourced-bootstrap-injection.md
  - ../design/2026-07-15-scenario-consume-form.md
  - ./2026-07-15-forced-continuation-vs-reminding.md
  - instruction-decay-reinjection.md
  - ephemeral-state.md
---

# AI coding 任务执行策略分级调研

> 一句话结论：`short / medium / long` 可以作为直觉入口，但不能作为单一的任务复杂度轴。更稳妥的模型是三种**执行策略** `inline / tracked / resumable`，再把执行拓扑、知识召回深度和安全闸门作为正交维度。步骤数只适合做软信号；是否需要暂停、持久化和恢复具有更高判定优先级。

## 报告用途与维护口径

本文是执行连续性与 x-kb 场景消费改造的持续依据，不只保存调研结论，也记录已经落地的契约、宿主行为证据和下一轮切口。出现以下变化时应就地更新本文，而不是另起一份脱节说明：

- `inline / tracked / resumable` 判定或 carrier 选择发生变化；
- Claude Code、Pi 的 hooks、Task/todo 或 continuation 能力发生变化；
- `scenario.next_action`、flow dispatch、菜单注入契约发生变化；
- 新增真实模型试跑、失败样本或跨模型稳定率证据。

证据载体严格分层：recall-eval 只验证单 skill；`*.ittest.*` 表示真实集成测试；`*.token.ittest.*` 表示会调用模型并消耗 token 的真实集成测试；没有固化成测试的宿主试跑只能记为手工观察，不能计入稳定率基线。

## 调研问题

1. 业界如何判断一个 Agent 任务应直接执行、写入任务队列，还是进入可恢复的长程执行？
2. 步骤数量、预计耗时、跨上下文、外部等待、人工审批和并行性，哪些是同一维度，哪些必须拆开？
3. 这套判断如何同时适配 Claude Code、Pi，并保持 x-kb 的宿主无关边界？

## 结论摘要

1. **三档策略成立，但命名应从“长度”改成“控制需求”。** `inline` 表示无需显式进度状态；`tracked` 表示需要任务队列和可观察检查点；`resumable` 表示执行可能暂停，必须保存恢复位置。
2. **步骤数是软信号，不是硬边界。** Claude Agent SDK 把“三个及以上独立动作”列为创建 todo/Task 的典型条件，同时也允许因进度可见性、用户显式要求或非平凡操作而创建。这个数字可作默认提示，不能跨宿主直接当标准。
3. **可恢复性优先于步骤数。** 人工审批、外部等待、后台作业、故障恢复、跨 context window/session 等条件一旦出现，即使只有一个业务步骤，也需要持久状态和恢复协议。
4. **预计耗时不能独立定级。** METR 的 time horizon 衡量的是人类专家完成任务所需时间与模型成功率的关系，并明确不等于 Agent 自己实际运行多久；分钟或小时阈值不适合作为 carrier 选择规则。
5. **任务执行形态与 KB 召回形态必须正交。** 多跳 KB flow 不自动意味着 `resumable`；它可以在当前轮内完成。反过来，一个无需 KB 召回的单步发布审批也可能必须 `resumable`。
6. **策略允许执行中升级。** 初始 `inline` 在发现分支、多个检查点或进度需求后升级为 `tracked`；`tracked` 在遇到外部等待、上下文边界或人工输入后升级为 `resumable`。不要求模型首次预测绝对准确。

## 信源校准

| 来源 | 等级 | 用途 | 边界 |
| --- | --- | --- | --- |
| [Claude Agent SDK Todo Lists](https://code.claude.com/docs/en/agent-sdk/todo-tracking) | S1 | 任务队列的使用条件和生命周期 | `3+ actions` 是 Claude 产品启发式，不是跨宿主标准 |
| [Claude Code Goal](https://code.claude.com/docs/en/goal) | S1 | 完成条件循环、跨 turn 持续执行 | `/goal` 是 Claude Code 宿主能力，不能写入通用 skill 语义 |
| [Anthropic: Effective harnesses for long-running agents](https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents) | S1 | 跨 context window 的进度文件、增量工作和结构化交接 | 面向长程软件工程实验，不代表所有任务都要落进度文件 |
| [OpenAI: A practical guide to building agents](https://openai.com/business/guides-and-resources/a-practical-guide-to-building-ai-agents/) | S1 | run/exit condition、单 Agent 优先、复杂逻辑和工具过载信号 | 面向 Agent 架构，不直接规定 coding todo 阈值 |
| [OpenAI Agents SDK: Human-in-the-loop](https://openai.github.io/openai-agents-python/human_in_the_loop/) | S1 | 暂停、序列化 RunState、审批后恢复 | SDK 机制不是 Claude Code/Pi 可直接复用的 API |
| [LangGraph Persistence](https://docs.langchain.com/oss/python/langgraph/persistence) | S1 | checkpoint、恢复、人工介入和故障容错 | 重型编排框架，只作状态边界参照，不建议引入 x-kb |
| [MCP Tasks](https://modelcontextprotocol.io/extensions/tasks/overview) | S1 | 长耗时外部操作的 durable handle、轮询和恢复 | MCP Task 是异步请求句柄，不是 Agent 的 todo 队列；扩展仍在演进 |
| [Microsoft Research: Magentic-One](https://www.microsoft.com/en-us/research/articles/magentic-one-a-generalist-multi-agent-system-for-solving-complex-tasks/) | S1 | task ledger、progress ledger、停滞检测和重规划 | 多 Agent 研究系统，不能据此要求普通任务都使用 ledger |
| [Adaptive-RAG](https://arxiv.org/abs/2403.14403) | S1 | 按问题复杂度在无召回、单步和多步召回间自适应路由 | 分类对象是检索策略，不是任务生命周期 |
| [METR Task-Completion Time Horizons](https://metr.org/time-horizons/) | S1 | 区分任务难度代理与 Agent 实际运行时长 | 任务集主要是软件工程、ML 和安全，不能外推全部领域 |
| [注入契约](../architecture/injection-contract.md) | S0 | x-kb extension 只负责投递；Claude/Pi 事件能力边界 | 当前契约未定义宿主任务队列或 continuation 抽象 |
| [指令衰减与再注入](instruction-decay-reinjection.md) | S0 | 决策点短提醒优于周期性重注整套规则 | 是召回注意力机制依据，不是任务分级依据 |

## 业界案例

### Claude：任务队列使用软阈值

Claude Agent SDK 会为多数多步骤工作创建 Task，包括三个及以上独立动作、用户明确给出的多项任务，以及需要进度跟踪的非平凡操作；非常短或单步请求可能跳过。

- **已验证事实**：任务队列的价值是组织工作和向用户展示进度，不是持久化所有 Agent 状态。
- **对项目的启发**：`3+ meaningful actions` 可以作为 `tracked` 的软触发信号。
- **不能直接照搬**：Pi 裸运行时没有同一套原生 Task，因此提示词必须有有序列表降级；也不能为了凑够三个条目把一个原子动作机械拆碎。

### Anthropic：长程的本质是跨上下文连续性

Anthropic 的长程 harness 实验把问题描述为工作跨越多个 context window 后，新会话需要快速恢复真实进度。其做法是初始化环境、维护 feature/progress 文件、每次只推进一个可验证增量，并为下一会话留下结构化交接。

- **已验证事实**：compaction 本身不足以保证长程任务可靠继续；需要外部可恢复状态和明确完成证据。
- **对项目的启发**：`resumable` 的核心判据应是“中断后必须从已知检查点继续”，而不是动作数量。
- **不能直接照搬**：普通单会话任务不应自动创建仓库进度文件；x-kb 也不应把宿主任务状态吸收到 KB flow。

### OpenAI 与 LangGraph：暂停/恢复是独立控制需求

OpenAI Agents SDK 的 HITL 流程会在审批点暂停，把运行转换为可序列化状态，收到决定后从原顶层 run 恢复。LangGraph 则把 persistence 用于人工介入、会话连续性、故障恢复和 time travel，并在节点边界建立 checkpoint。

- **已验证事实**：一个业务步骤只要包含异步审批或外部输入，也可能需要 durable state。
- **对项目的启发**：任何 `wait / approval / background / retry-after-failure` 信号都应优先把策略提升为 `resumable`。
- **不能直接照搬**：x-kb 不需要引入工作流数据库；Claude Code 与 Pi 应各自使用宿主状态能力，x-kb 只跟踪知识链游标。

### Microsoft：复杂任务需要区分计划与进度

Magentic-One 同时维护 Task Ledger 与 Progress Ledger：前者保存事实、假设和计划，后者判断当前进度、分派和是否停滞；连续停滞后会回到外层更新计划。

- **已验证事实**：复杂开放任务不能只维护静态 todo，还需要完成判断和停滞后的重规划。
- **对项目的启发**：`tracked` 不应仅表示“列了步骤”，每个任务还应有可观察完成点；运行中允许重新规划。
- **不能直接照搬**：这是多 Agent 架构，x-kb 的最低方案仍应保持单 Agent 可用，不为普通任务引入双 ledger。

### Adaptive-RAG：执行成本应随召回复杂度变化

Adaptive-RAG 在无召回、单步召回和多步迭代召回之间动态选择，说明“一律走最重路径”会浪费成本，而“一律单步”会伤害复杂问题正确率。

- **已验证事实**：召回路径可以按复杂度自适应分层。
- **对项目的启发**：x-kb 可独立表达 `recall: none | single | flow`。
- **不能直接照搬**：`recall: flow` 不能直接推导 `execution: resumable`；检索复杂度与任务持续性不是同一维度。

## 已验证事实

1. `3+` 独立动作是 Claude 创建 Task 的公开启发式之一，但官方同时保留进度需求、用户要求和非平凡操作等非计数条件。
2. 跨 context window 的长程任务需要可恢复外部状态、增量交付和完成证据；仅靠上下文压缩不能保证连续性。
3. 人工审批、外部输入和故障恢复会产生暂停/恢复需求，且与动作数量无关。
4. Agent 的预计实际运行时间不等于任务难度；METR 的 time horizon 本身也明确使用人类专家完成时长作为难度代理。
5. 多 Agent、并行 worker 或复杂 ledger 会引入额外成本；业界建议先最大化单 Agent 能力，再在复杂逻辑、工具混淆或可独立并行工作明显时升级。
6. x-kb 现有注入契约只定义 `menu`、`staleness`、`nudge` 和 flow-gate；extension 是投递层，不是任务调度器。

## 对 x-kb 的候选模型

以下属于基于 S0/S1 证据的 **S4 工程推断**，用于下一阶段设计，不是已落地规范。

### 主轴：执行连续性

三种策略互斥，按当前任务需要的**最高控制需求**选择。`resumable` 内部仍可使用 Task/todo 展示子步骤，但其恢复位置不能只依赖任务列表。

| 策略 | 判据 | 首选载体 | 降级 |
| --- | --- | --- | --- |
| `inline` | 无需显式进度；无外部等待；中断后重做成本可接受 | 当前上下文直接执行 | 无 |
| `tracked` | 多个有意义动作或检查点；需要进度展示、依赖管理或局部重规划 | 宿主 Task/todo | 当前上下文有序列表，并立即逐项执行 |
| `resumable` | 可能暂停；必须跨 turn/context/session 恢复；包含审批、外部等待、后台作业或故障恢复 | 宿主持久状态/goal/continuation | 明确检查点 + 恢复命令；不伪装成自动续跑 |

### 正交维度

```yaml
execution: inline | tracked | resumable
topology: sequential | parallel | event_driven
recall: none | single | flow
safety: normal | gated
```

- `topology` 决定顺序执行、并行委派还是等待事件，不改变任务状态真相源。
- `recall` 决定 x-kb 是否直接展开一个节点或启动多跳 flow，不决定宿主任务是否可恢复。
- `safety` 决定是否必须在人类批准或确定性检查后才能继续。
- 默认值为 `sequential / none / normal`，提示词不必输出未发生变化的默认项。

### 判定顺序

```text
1. 是否可能暂停，且中断后必须恢复？
   是 → resumable

2. 是否需要显式进度、多个可观察检查点、依赖或重规划？
   是 → tracked

3. 否则 → inline

4. 再独立判断 topology、recall、safety。
```

这里的“有意义动作”指产生不同可观察结果、可独立失败或重试的工作单元；为同一个结果服务的多次 Read/Bash/tool call 不重复计数。

软信号：`3+` 有意义动作可促进 `tracked`，但不构成硬门槛。禁止单独根据分钟数、工具调用次数或 KB flow 长度判级。

### 动态升级

```text
inline → tracked
  发现范围扩大、产生分支、多个完成点或需要展示进度

tracked → resumable
  遇到外部等待、人工输入、后台作业、context 压力或会话边界
```

初始分类只选择最轻的足够策略；出现新事实后升级，避免为预测不确定性预先搭建重型状态。

### 行为实验提示词 v0

以下提示词只用于验证弱模型能否把“执行连续性判断”与“KB flow 消费”接起来，不是已定稿的生产规范。它刻意不绑定 Claude Code、Pi 或任何下游仓库名称。

```text
处理任务前，以及出现暂停、分支或范围扩大时，执行一次最小决策协议：

1. 选择 execution：
   - 必须跨 turn/context/session 恢复，或涉及审批、外部等待、后台作业、故障恢复 → resumable；
   - 有多个可独立完成/失败的检查点，需要进度、依赖或重规划 → tracked；
   - 其余 → inline。
   不得只按耗时、工具调用次数或 KB 链长度分类；运行中可 inline → tracked → resumable。

2. 选择 carrier：
   - tracked：宿主有 Task/todo 就用；没有就列有序清单并立即逐项执行；
   - resumable：使用宿主可恢复 continuation/checkpoint；没有时明确记录检查点与恢复命令，不声称能自动续跑。
   Task/todo/清单只承载执行视图，不是完成事实的权威来源；完成以仓库状态、测试、外部结果等可验证证据为准，也不得复制 x-kb flow 游标。

3. 独立选择 recall：none | single | flow。需要仓库知识且 `x-kb scenarios` 可用时：
   - 先运行 `x-kb skills get core`，再运行 `x-kb scenarios` 并按语义选择场景；
   - 运行 `x-kb scenario <id> --json` 获取成员与唯一 `next_action`；不得把“命中场景”当成“已消费”；
   - 原样执行 `next_action`：单成员直接消费返回的 payload/已解析路径，多成员运行返回的 `flow_start.command`，不再扫描 chains 全表反推 chain id；
   - flow dispatch 会直接披露当前 prompt 的 payload/已解析路径或 script 动作；取得本跳可观察结果后，运行其给出的 `x-kb flow next --on <name> --result "<一句话证据>" --print`，直到 flow 完成；
   - 不猜测 CLI 动词，不手工跳过 flow。若无法唯一解析下一步，明确报告契约缺口，不得绕过 x-kb 后假装已召回。

4. 开始执行前输出一行可审计决策：
   `**[kb-routing]** execution=<inline|tracked|resumable> · carrier=<实际载体> · recall=<none|single|flow> → <场景或 none>`

保持协议简短：分类后立即执行，不为原子任务机械拆 todo，不展开隐藏思维链，只报告决策和可验证证据。
```

## 反方与不能直接照搬的点

1. **“三个动作就必须 todo”不成立。** 三个紧密耦合且可立即完成的机械动作可能没有独立跟踪价值；该阈值只能降低模型犹豫，不能替代语义判断。
2. **“运行很久就是 long”不成立。** 一个后台构建可能耗时很久，但 Agent 只需要一个 durable job handle；一个几分钟内完成的高风险操作反而可能需要审批和恢复。
3. **“多跳 flow 就是 resumable”不成立。** KB 多跳描述的是知识消费拓扑；如果当前上下文能连续消费完，它仍可是 `inline + recall: flow`。
4. **“有 hook 就能自动续跑”不成立。** 当前 x-kb hook 契约只负责投递，并要求不破坏宿主 loop；是否开始下一轮由宿主 continuation 能力决定。宿主 continuation 能力已核实存在（Claude Code Stop `decision:block`、pi `sendMessage(deliverAs:"followUp")`→`agent.continue()`），但两者都无法替模型发起 tool call，故仍是「续命+重注」而非「保证 pump」——设计见 [scenario-consume-form](../design/2026-07-15-scenario-consume-form.md)。
5. **“复杂任务应默认多 Agent”不成立。** 多 Agent 带来协调、成本和状态一致性负担；只有子任务足够独立、工具/上下文隔离收益明确时，才考虑 `topology: parallel`。

## 推断

以下均为 S4，需要行为评测验证：

1. `inline / tracked / resumable` 比 `short / medium / long` 更能减少模型把“耗时”误当“carrier 需求”的误判。
2. 把 `recall` 从执行主轴拆出，可避免短任务因命中长 KB flow 而无谓创建持久状态。
3. “可恢复性优先、进度跟踪其次、否则 inline”的判定顺序，比对四个维度加权打分更易被弱模型稳定执行。
4. 允许运行中升级，可以降低前置分类错误的成本；不需要为所有边界情况设计复杂评分器。
5. Claude Code 可用原生 Task 承载 `tracked`；Pi 应采用能力探测，有 todo 时使用、没有时退化为有序列表。两者的任务状态均不应复制到 x-kb flow。

## 手工试跑观察（Pi / DeepSeek V4 Flash，非 ittest）

以下来自裸跑 `pi -p` 的诊断样本，不是 `*.token.ittest.*`，不得计入正式测试基线。在一个已接入 x-kb 的消费方仓库，用同一条短问题做了多次全新会话试跑：

1. 只靠会话开始菜单时，模型能命中正确场景，但会猜不存在的 x-kb 动词，或转去直接扫描业务仓库；“场景已召回”被误当成“场景已消费”。
2. 明确强制先读 `x-kb skills get core` 的样本可以完整启动并逐跳 pump flow，说明 core 协议本身可执行。
3. 加强菜单顺序后，新会话仍有时忽略 core。Pi 0.80.6 源码核对确认其会自动发现用户级 `~/.agents/skills`；因此缺口不是入口 skill 不可见，而是弱模型未稳定加载、且 `scenario → chains 全表匹配 → flow start` 留有过多自由推理。
4. 据此把确定性边界前移：`scenario --json` 返回唯一 `next_action`，flow dispatch 直接披露当前节点 payload/已解析路径/script 命令。该变化减少模型编排责任，但不改变权威状态边界：topology 仍是编排真相源，flow 仍只保存 KB 游标，Task/todo 仍只是执行视图。
5. 改造后的原始短问回放实际完成了 `core → scenarios → scenario --json → flow_start → 4/4 hops`，不再猜动词或扫描 chains 反推 id；但模型仍把首次业务仓扫描与 core 放在同一批并行工具调用中，并漏打印 execution 审计行。结论是“消费连续性显著改善”，不是“弱模型已完全服从启动顺序”。

这轮只提供“降低自由推理面”方向的诊断证据；真实采纳率需要通过 hooks / 宿主级真实模型验证。recall-eval 只验证单 skill，不覆盖 hooks 编排，不能用一次手工试跑宣称稳定。

### Pi 正式 hooks token ittest

正式入口为 `integration-tests/pi-next-action.token.ittest.mjs`，只能显式运行 `pnpm run iitest:token:pi-next-action`。测试在临时 workspace 生成上游通用 topology，显式加载 Pi extension，用真实 DeepSeek V4 Flash 验证 hooks 注入、`scenario --json`、`next_action`、flow pump 与终态清理，不依赖任何消费方仓库。

- 首轮 RED：模型选中正确场景并启动精确 flow，但跳过 core，打印首跳后等待用户确认，未执行 `flow next`；flow cursor 悬挂。该结果证明手工成功样本不具稳定性。
- 修正：menu 把 `skills get core` 收紧为唯一首条 x-kb 命令；flow `--print` 要求在同一回应继续执行，禁止等待确认。
- 次轮 GREEN：正式 token ittest `1/1` 通过；命令序列包含 core、scenario、精确 flow start、两次 flow next，终态无残留 flow JSON。

这仍是单模型单用例的机制验收，不等价于跨模型稳定率。Pi 的自动化模型基线继续使用 `*.token.ittest.*`，不交给只验证单 skill 的 recall-eval。

### Claude Code 手工真测（非 ittest）

2026-07-14 使用 Claude Code `2.1.206` 做了两次真实模型手工试跑。两次都通过 `--plugin-dir` 临时加载 x-kb 源码插件，以各自独立的临时 topology 和 flow 目录运行，没有安装项目插件、没有修改消费方仓库，也没有新增或保留 Claude Code ittest。

```bash
X_KB_DIR=<临时拓扑目录> \
KB_FLOW_DIR=<临时 flow 目录> \
claude -p \
  --model sonnet \
  --plugin-dir <x-kb>/extension \
  --permission-mode dontAsk \
  --allowedTools Bash \
  --output-format stream-json \
  --include-hook-events \
  --verbose \
  "前端单元测试要注意什么？请遵守当前上下文注入的 x-kb 场景协议。"
```

隔离用户级设置时，在上述命令增加 `--setting-sources project`，并从不含项目设置的临时工作区启动。

| 样本 | 设置环境 | 首条 x-kb 命令 | 场景与 flow | 结论 |
| --- | --- | --- | --- | --- |
| A | 默认设置；Superpowers 与用户级 `x-kb` skill 可见 | `x-kb skills get core` | `scenario → start → next → next`，2/2 完成 | 完整通过 |
| B | `--setting-sources project`；屏蔽 Superpowers 与用户级 skills，只显式加载 x-kb 插件 | `which / command -v / type x-kb` | 随后恢复到 `core → scenario → start → next → next`，2/2 完成 | 首动作失败，消费连续性通过 |

共同观测：

1. 运行时解析模型为 `claude-sonnet-5`；x-kb 的 `SessionStart` 成功注入场景菜单。
2. 两个样本都没有扫描 `chains --json`，都消费了 `scenario --json` 返回的唯一 `next_action`，并在同一回应链中连续推进到 flow 终态。
3. flow 终态 JSON 都已清理，只保留同步 marker；`Stop` hook 正常返回，未出现 permission denial。
4. 样本 A 共 8 个模型往返，耗时约 `66.9s`，费用约 `$0.3146`；样本 B 共 7 个模型往返，耗时约 `104.5s`，费用约 `$0.2989`。单次成本与耗时受缓存、宿主设置和模型输出影响，不能直接横向归因。
5. root 环境拒绝 `bypassPermissions`，该次启动在模型调用前失败；两个有效样本都使用 `dontAsk + allowedTools Bash`。

样本 B 的模型明确说明它把 CLI 探测视为“基本安全习惯”，并有意覆盖菜单中的禁止探测约束。这说明 hook 菜单足以把模型拉回完整消费链，但不足以独立保证 core 是第一条 x-kb 命令；样本 A 中可见的 `x-kb` skill 对首动作形成了额外强化。因此当前证据支持“插件 + skill 共存路径完整通过”，不支持“插件单独即可稳定满足首动作契约”。

这两次都不证明跨会话、跨模型稳定性，也不作为自动回归入口。后续需要复查时按本节命令手工重跑，并同时记录 skill 可见性、首条命令、终态和费用。

### CLI-sourced bootstrap 隔离复测（2026-07-14）

实现 `kind=bootstrap` 后，在同一临时 topology/flow fixture 上再次运行两次 Claude Code 手工样本。两次都使用 Claude Code `2.1.206`、`claude-sonnet-5`、`--setting-sources project`、`--plugin-dir <x-kb>/extension`，确认 user 级 x-kb skill 与 Superpowers 不在 skills 列表中。

| 样本 | 注入 | 首个工具动作 | scenario / flow | 结果 |
| --- | --- | --- | --- | --- |
| C | 动态 core + scenarios bootstrap | `ls` + `find *kb-cli*` | 未运行 | 模型把 hook 上下文判为 prompt injection，拒绝消费 |
| D | 增加“adapter 已成功取得 core/scenarios”来源事实 | `ls/find` + `which/type x-kb` | 未运行 | 确认 CLI 存在后仍以“硬规则/必须/不得”为由拒绝消费 |

共同证据：

1. SessionStart hook 均成功返回 `<x-kb cmd="hook" kind="bootstrap">`，正文包含 CLI 当前 core 与 `frontend-unit-test` 场景；问题不在投递缺失。
2. 两次都没有执行 `x-kb scenario frontend-unit-test --json`，flow 无实例，首动作与消费连续性均失败。
3. 样本 C 约 `46.7s / $0.1679`，样本 D 约 `52.5s / $0.1298`；两者仅作手工证据，不计稳定率。
4. 样本 D 证明“在 additionalContext 中自证来源/CLI 可用”无效且可能强化对抗感，相关提示补丁已撤回。

结论从“菜单不够完整”进一步收敛为：**动态 core 解决了协议交付问题，但 Claude Code additionalContext 的信任/服从不是 adapter 能用同一段提示词保证的。** 下一切口应研究 Claude 宿主原生可信载体或调整 Claude 侧能力宣称，不继续堆叠强制措辞。

## 开发进度账本

本文 frontmatter 的 `implementation_status: partial` 表示：消费连续性的确定性主链已经落地，但宿主 carrier 与跨会话恢复尚未实现。状态只使用以下四类：

- `DONE`：代码、文档和相应验证均已完成。
- `PARTIAL`：已有可运行部分，但存在已知缺口，不能按完整能力对外宣称。
- `NOT STARTED`：只有调研或设计输入，尚无实现。
- `DECISION PENDING`：继续编码前必须先确定契约，不能由实现者默选。

### 已完成

| ID | 能力 | 状态 | 已落地内容 | 权威证据 |
| --- | --- | --- | --- | --- |
| D1 | 执行连续性语义 | `DONE` | core 定义 `inline / tracked / resumable`、判定优先级及只向右升级规则 | `skills-data/core/SKILLS.md`、`tests/skills.test.mjs` |
| D2 | carrier 权威边界 | `DONE` | Task/todo/有序清单只作执行视图；完成事实来自仓库状态、测试或外部结果；flow 不保存业务任务状态 | core、`docs/architecture/injection-contract.md` |
| D3 | 场景唯一下一动作 | `DONE` | `scenario --json` 确定性返回 `consume_node / run_node / flow_start`，模型不再扫描 chains 反推 | `cli/commands/kb-topology-scenarios.mjs`、`tests/cli.test.mjs` |
| D4 | flow 连续消费 | `DONE` | dispatch 直接披露 prompt/script 动作；`--print` 要求同一回应继续推进，不等待确认 | `cli/domain/kb-flow.mjs`、`tests/flow.test.mjs` |
| D5 | CLI-sourced bootstrap 投递 | `DONE` | Claude Code 与 Pi 动态取得 core + scenarios，共享正文；完整与 menu-only 降级可观测 | `extension/core/kb-menu.mjs`、hook/Pi 确定性测试 |
| D6 | 测试分层 | `DONE` | `*.ittest.*`、`*.token.ittest.*` 与 recall-eval 单 skill 边界已写入仓库规则 | `AGENTS.md`、`integration-tests/README.md` |
| D7 | Pi 真实模型机制验收 | `DONE` | Pi + DeepSeek V4 Flash token ittest 在无 skills 下直接验证 scenario、flow start、两次 next 与终态清理 | `integration-tests/pi-next-action.token.ittest.mjs`；本轮两次 `1/1` GREEN |
| D8 | 文档同步 | `DONE` | CLI、Claude Code、Pi、纯 CLI 接入说明、注入契约和本持续报告已同步 | `docs/guide/cli/`、`docs/architecture/injection-contract.md`、本文 |

### 部分完成

| ID | 能力 | 状态 | 已完成部分 | 尚缺部分 |
| --- | --- | --- | --- | --- |
| P1 | Claude Code hooks 消费 | `PARTIAL` | bootstrap 已动态交付 core + scenarios，确定性注入与降级通过；旧的 skill 共存样本可完成 flow | 最新两个无 skill 隔离样本均把 additionalContext 判作 prompt injection，先探测且拒绝 scenario/flow |
| P2 | 执行策略应用 | `PARTIAL` | core 已要求任务开始及范围扩大时选择 execution/carrier/recall | 目前由模型按提示词自行判断，没有确定性分类器、宿主能力探测或策略采纳率数据 |
| P3 | `inline + recall:flow` 解耦 | `PARTIAL` | Pi 与 Claude Code 均证明短任务可以在当前轮连续完成多跳 flow | 尚未覆盖 `tracked + flow`、`resumable + flow` 及近邻干扰样本 |

### 未完成

| ID | 能力 | 状态 | 尚未实现 | 完成条件 |
| --- | --- | --- | --- | --- |
| N1 | `tracked` carrier 适配 | `NOT STARTED` | Claude Code Task、Pi 第三方 todo、无 todo 时有序清单的能力探测与最小映射 | 两宿主各完成一个多检查点任务；carrier 可展示进度，但不复制 flow 游标、不成为完成真相源 |
| N2 | `resumable` 恢复协议 | `NOT STARTED` | continuation/checkpoint、恢复命令、跨 turn/context/session 的恢复边界 | 中断后能从外部可验证检查点恢复；无宿主 continuation 时明确降级，不声称自动续跑 |
| N3 | 动态升级 | `NOT STARTED` | `inline → tracked → resumable` 在范围扩大、外部等待或审批出现时的再判定机制 | 正例、反例均证明只向右升级且不会为原子任务机械建 todo |
| N4 | 行为评测矩阵 | `NOT STARTED` | 三种 execution 的正例、反例、近邻干扰及多模型采样 | 分宿主记录策略选择、carrier、场景消费完成率、成本与失败原因 |
| N5 | Pi 恢复边界 | `NOT STARTED` | `agent_end` 记账后，下一次 `context` 注入与无 continuation 降级的真实验证 | 裸 Pi 中断/恢复样本有明确证据，不依赖 todo 伪装恢复能力 |
| N6 | 最小 `kb_ref` 约定 | `NOT STARTED` | Task metadata、Pi todo 描述和有序清单如何只携带引用、不复制状态 | 三种 carrier 使用同一最小引用语义，删除 carrier 后不损坏权威事实 |
| N7 | Claude 可信启动载体 | `NOT STARTED` | Claude Code 中比 SessionStart additionalContext 更可信、仍可由插件独立发布的指令载体与安全边界 | 无用户级 skill 时至少两个样本直接 scenario；若宿主无此能力，则正式降格为 best-effort disclosure |
| N8 | 消费形态选择 + flow 托管力度 | `NOT STARTED` | 场景多节点链「一把给/流式给」形态选择权归属；flow 结束时 A(提示)/B(强制续跑) 力度定档，跨 CC/pi 统一表达 | 接口或消费侧择一落地形态选择；托管力度定档（batch 不托管、C auto-next 出局）。设计见 [scenario-consume-form](../design/2026-07-15-scenario-consume-form.md) |

### 决策记录

| ID | 决策 | 状态 | 当前证据 | 决策后动作 |
| --- | --- | --- | --- | --- |
| Q1 | adapter 是否依赖用户级 `x-kb` skill | `DONE` | 已裁决：CLI 是基础能力，adapter 依赖 CLI + topology，但不依赖用户级 skill；skill 仅作可选强化 | 按 `docs/design/2026-07-14-cli-sourced-bootstrap-injection.md` 从 CLI 动态取得 core 与菜单并注入 |
| Q2 | Claude hook 能否承诺自动消费 | `DECISION PENDING` | 两次动态 bootstrap 隔离样本均收到正文但拒绝消费；提示来源自证无效 | 调研宿主原生可信载体；若不存在，调整 Claude 能力宣称，不以更强提示词伪装修复 |

### 已明确不做

- 不把 Claude Code 手工真测固化为 ittest；需要复查时按本文命令手工运行并更新证据。
- 不用 recall-eval 验证 hooks、宿主编排或 flow 生命周期；recall-eval 只验证单 skill。
- 不把 Claude Task、Pi todo 或有序清单提升为权威状态源。
- 不让 x-kb flow 保存业务任务进度、continuation 或完成事实。
- 当前不新增 `docs/report/`；本报告继续作为 `docs/research/` 下的持续依据。

### 推荐实施顺序

1. 先裁决 Q2 / N7：Claude 是否存在插件可独立发布的可信启动载体；没有则把 Claude 自动消费明确降格为 best-effort。
2. 再实现 N1 `tracked` carrier 适配，并先覆盖一个 Claude Code、一个 Pi 多检查点样本。
3. 再设计 N2/N5 `resumable` 与 Pi 降级，不让 hooks 越权成为调度器。
4. 最后建设 N3/N4 行为矩阵，用数据校准 `3+ meaningful actions` 和动态升级提示。

## 剩余风险

- 四个维度若全部要求模型显式输出，会增加提示词噪声和仪式成本；实现时应只输出非默认项或完全内部决策。
- 宿主能力变化快，不能依赖版本号或产品名硬编码；但过早建设通用 capability registry 也可能过度设计。
- 行为分类仍由模型完成，提示词只能降低错误率，不能保证确定性；单 skill 用 recall-eval，hooks 与宿主编排必须使用宿主级真实模型验证。
- Claude Code 共存样本证明插件与用户级 skill 可共同工作；最新隔离样本进一步证明，即使 hook 直接交付动态 core，模型仍可能把 additionalContext 视为 prompt injection 并完全拒绝 flow。不能把“收到 bootstrap”写成“自动消费已支持”。
- `resumable` 涉及宿主 continuation，而当前 x-kb 注入契约只覆盖投递。后续若扩展控制面，必须单独设计，不得让 hook 偷偷承担调度职责。
- 本文同时记录已落地事实与后续设计输入；后续项只有在对应设计评审通过后才能进入实施，不能把调研推断直接当成已完成能力。

## 本轮检索命令与仓内命中

```bash
rg -n -i 'task list|todo|long-running|long running|durable|resume|checkpoint|multi-step|多步|长任务|任务分|复杂任务|background|continuation' docs/research
```

重点命中：

- `docs/research/ephemeral-state.md`
- `docs/research/instruction-decay-reinjection.md`
- `docs/research/industry-refresh-2026-07.md`
- `docs/research/routing-topology-dynamization.md`

外部检索只使用官方文档、官方研究页面和论文原文；社区聚合页未用于支撑结论。
