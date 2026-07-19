---
type: research
title: 召回时机与策略配置标定
description: 研究何时触发召回、如何选择干预档位，以及不同宿主和模型怎样分别标定策略参数。
tags:
  - recall
  - evaluation
  - prospective-memory
  - adaptive-retrieval
status: active
timestamp: 2026-07-19T00:25:46Z
updated: 2026-07-19
---
# 召回时机与策略配置标定

“短、选择性、靠近决策点”是当前设计原则，不是本篇继续反复证明的目标。本篇研究两个仍未解决的问题：

1. **什么时机值得触发召回？**
2. **同一个时机应该静默、提醒判断、直接给入口，还是做知识再同步？**

最终要得到的不是一个跨模型固定阈值，而是一套可重放的策略选择与配置标定方法。

## 结论先行

建议把召回策略建模为六段流水线：

```text
宿主原始事件（raw event）
  → adapter 提取确定性事实
  → 可选 classifier 产生概率语义假设
  → policy 判断是否值得打断
  → 选择干预档位
  → 预算 / 冷却 / 状态约束决定是否实际投递
```

默认研究候选是**原始事件驱动 + 分层证据 + 有界预算**：

- hook 只保证原始事件到达和投递出口，不负责理解任务语义；
- adapter 可确定性提取“首次 prompt、路径变化、工具失败、flow 状态、体量”等事实，但这些事实仍不等于知识需求；
- “目标变化、职责边界、不确定、结论形成、高影响决策”属于概率语义假设，必须记录判定来源和置信度；
- `silent / L1 / L2` 三档比“发或不发”更适合覆盖简单与复杂任务；
- 固定周期仅作为对照组和最长静默保险；
- 首次 engage 前与 armed 后必须使用不同状态和参数；
- 每个宿主、模型组合分别标定，不共享未经验证的默认值。

这里的 hook 是**宿主运行时 hook**，不是“某种 AI 语言的 hook”。同一宿主可切换模型而保持事件契约不变；同一模型换到另一个宿主，也可能失去原先可观察的事件和字段。

## 外部研究给出的配置约束

| 证据 | 直接结论 | 对 x-kb 的约束 |
| --- | --- | --- |
| [PM-Bench](https://arxiv.org/abs/2607.12385) | 前瞻记忆在不同模型和 agent 配置上都困难，没有单一策略跨模型占优 | 参数必须绑定 `host + model + policyVersion`，不能宣布全局最优周期 |
| [Remember When It Matters](https://arxiv.org/abs/2607.08716) | 消融实验（Terminal-Bench 2.0 / τ²-Bench，pass@1）显示 selective intervention 优于 passive bank exposure、always-on injection、advisor-only 与 general retrieval | 必须保留 `silent` 动作，先 shadow 标定；“加一个判断模型”不是天然增益——该优势限于上述消融设置，x-kb 参数仍需本仓自证 |
| [FLARE](https://arxiv.org/abs/2305.06983) | 可根据即将生成内容的低置信 token 决定何时检索 | 时机应靠近下一高影响决策，不能只看会话开始或过去体量 |
| [DRAGIN](https://aclanthology.org/2024.acl-long.702/) | 静态规则不足；实时信息需求可结合不确定性、token 影响和语义重要性 | gate 至少要允许多信号组合，不把单个关键词或固定周期当真相 |
| [Adaptive-RAG](https://arxiv.org/abs/2403.14403) | 按复杂度选择 no-retrieval、single-step、multi-step，在效率与效果间优于一刀切 | 召回动作也应分档：静默、短判断、直接入口/状态，而非二元开关 |
| [When Do LLMs Need Retrieval Augmentation?](https://aclanthology.org/2024.findings-acl.675/) | LLM 对知识边界存在过度自信 | “模型说自己确定”不能单独否决召回 |
| [Adaptive Retrieval Without Self-Knowledge?](https://aclanthology.org/2025.acl-long.319/) | 简单不确定性估计常能以更低成本达到复杂管线的相近效果 | 第一版先比较简单、可解释的 gate，不直接上独立 LLM controller |

这些工作大多研究 RAG 或通用 memory，不直接证明 x-kb 的参数值；本篇只迁移它们的**实验结构和配置约束**。

## 一、先定义策略决策，而不是先定阈值

一次候选召回决策记为：

```text
decision = {
  phase,
  rawEvent,
  deterministicFacts,
  semanticHypotheses,
  classifier,
  action,
  suppressedBy,
  policyVersion
}
```

| 字段 | 含义 |
| --- | --- |
| `phase` | `pre-engage` 或 `post-engage` |
| `rawEvent` | 宿主实际发出的事件名和事件版本 |
| `deterministicFacts` | 可由事件字段和 x-kb 状态直接复算的事实 |
| `semanticHypotheses` | 目标、边界、知识需求、影响度等概率判断；不得冒充宿主事实 |
| `classifier` | `none / rule / action-agent / separate-model`、版本、阈值和置信度 |
| `action` | `silent`、`L1`、`L2` 或 `resync` |
| `suppressedBy` | cooldown、budget、recent-sync、negative-signal 等抑制原因 |
| `policyVersion` | 本次判断使用的策略版本，保证样本可归因 |

只有完整记录这些字段，才能区分“宿主没发事件”“adapter 没提取到候选事实”“classifier 判静默”“想发但被预算抑制”和“真实投递后未采用”。

## 二、三层输入不能混写

### 原始宿主事件

原始事件只证明生命周期位置发生。具体事件名、字段、可阻断性和覆盖范围由宿主决定。

| 原始事件族 | 能硬证明 | 不能推出 |
| --- | --- | --- |
| session start / resume / compact | 宿主进入对应生命周期点 | 任务目标或知识范围已经改变 |
| user prompt submit | 收到一段新输入文本 | 输入构成新目标、阶段变化或知识需求 |
| pre-tool-use | 某个可覆盖工具即将以给定参数调用 | 动作必然高影响，或调用前缺少规则 |
| post-tool-use / failure | 工具返回成功、失败或特定结果 | 失败需要历史知识，而不是机械修复 |
| stop / agent end | 宿主准备结束一轮 agent loop | 模型正在形成高价值结论 |
| model select | 宿主报告模型切换 | 新模型一定遗忘；并非所有宿主都暴露该事件 |

宿主没有暴露某事件、工具路径绕过 hook、字段为空或 transcript 不稳定时，必须记为 `unobserved`，不能补猜为“没有发生”。

### 确定性派生事实

adapter 可以从原始字段与本地状态提取候选事实，但必须使用可复算的谓词：

| 确定性事实 | 计算依据 | 事实边界 |
| --- | --- | --- |
| 本会话首次 prompt / 首次 context | session id + 幂等状态 | 只能支持一次性 bootstrap |
| 路径首次出现或跨已知路径前缀 | tool 参数 + 已见路径集合 | 路径变化不等于模块或职责边界 |
| 首次写入尝试 | tool 名 + 写入参数 | 写入不等于高影响 |
| 首次失败 | tool result / exit status + 失败去重键 | 失败不等于需要召回 |
| flow 未完成或 gate 未通过 | x-kb flow/attention 状态 | 只对已建立的确定性流程有效 |
| resume / compact | 宿主原始事件 | 只证明生命周期变化 |
| 增量体量、回合数、停滞 ticks | transcript/messages/mtime | 只是陈旧或注意力消耗代理 |

### 概率语义假设

以下都不是 hook 原生事实：

| 语义假设 | 可用输入 | 必须保留的失败模式 |
| --- | --- | --- |
| 用户目标或阶段变化 | 新旧 prompt、显式阶段标记 | 普通追问被误判为新目标 |
| 进入模块或职责边界 | 路径、依赖、局部规则、任务上下文 | 路径变化与职责边界不一致 |
| 当前存在知识需求 | prompt、已有证据、仓库状态 | 模型过度自信造成 false negative |
| 断言存在不确定性 | 措辞、证据引用、竞争解释 | 语言风格差异；没说“可能”仍会错 |
| 动作高影响或不可逆 | 工具参数、权限、传播范围 | 机械写入被高估，hosted tool 漏观测 |
| 正在形成计划、风险或完成结论 | 输出草稿、任务状态、显式声明 | Stop/回合末被误当成结论点 |

这些假设只能来自可审计规则、action agent 自报、独立 classifier 或人工标注。没有 classifier 时应记 `semanticHypotheses: unknown`，不能由 adapter 擅自补齐。第一轮标定先分别测原始事件覆盖、确定性事实精度和语义 classifier 精度，再组合。

## 三、gate 使用哪些信号

### 正向信号

| 信号族 | 示例 | 证据等级 | 边界 |
| --- | --- | --- | --- |
| 原始事件 | prompt 到达、tool call、tool result、compact、Stop | 硬事实 | 只说明生命周期位置 |
| 确定性状态 | 未 engage、已 armed、flow 未完成、刚 compact、新路径 | 可复算事实 | 只能说明状态，不说明知识需求 |
| 显式用户/流程信号 | 用户要求先调研、任务状态明确进入验收 | 高置信语义证据 | 覆盖面有限 |
| 任务语义分类 | 边界变化、跨模块、结论形成 | 概率假设 | 必须记录 classifier、版本和置信度 |
| 不确定性分类 | 证据不足、多个竞争解释 | 概率假设 | 模型可能过度自信，阴性不可靠 |
| 失败反馈 | 首次测试失败、局部证据无法解释 | 事实 + 概率解释 | 必须过滤机械错误 |
| 陈旧代理 | 增量体量、仓库状态改变 | 事实 + 代理关系 | 体量不是遗忘本身 |
| 决策影响 | 下一步不可逆或传播给多个动作 | 概率假设 | 需要任务结构信息 |

### 负向信号

负向信号用于保护机械任务，而不是证明“永远不需要知识”：

- 最近刚完成同范围同步；
- 当前动作是只读、可逆、局部且证据充分；
- 同一事件已经在本阶段判断过；
- 当前没有新的目标、边界或状态变化；
- 提醒预算已耗尽；
- 用户明确关闭召回。

### gate 的第一版形态

第一版不训练 controller，使用可解释规则，并把概率语义保持在 shadow 或软提醒层：

```text
原始事件已观测
AND 至少一个确定性候选事实
AND 不命中强负向信号
AND 通过 cooldown / budget
```

这条规则最多决定“记一条 shadow candidate”或发送 L1；它不能声称已经知道知识需求。语义 classifier 通过独立标注证明 precision/recall 后，才允许影响 L2 或 hard gate。直接让 action agent 自报“是否需要召回”可作为一个实验臂，但不能作为唯一真值，因为过度自信会制造 false negative。

## 四、动作不是二元开关

| 动作 | 内容 | 适用条件 | 成本 / 风险 |
| --- | --- | --- | --- |
| `silent` | 不注入，只记 decision | 没有足够信号或近期已同步 | 可能漏召回 |
| `L1` | 一句“重新判断当前是否需要仓库知识” | 有候选但场景尚不明确 | 仍依赖模型完成判断 |
| `L2` | 给出一到三个候选场景或直接贴当前诊断状态 | 高影响决策、L1 未采用、flow/状态明确 | 更侵入，可能诱导形式调用 |
| `resync` | armed 后要求重新进入适配场景，并在同步后 reset/re-arm | 已有同步基准且知识可能陈旧 | 阈值和 reset 误判风险 |

首次 engage 前不能执行知识陈旧意义上的 `resync`。L2 也不等于重发完整菜单；它应缩小选择空间或直接提供当前状态。

## 五、两阶段分别配置

### `pre-engage`

目标是在第一个高价值知识决策点之前完成召回判断，同时保持无知识需求任务静默。

| 参数 | 研究问题 |
| --- | --- |
| `rawEvents` | 哪些宿主事件真实可见且覆盖 decision deadline |
| `deterministicPredicates` | 哪些可复算事实能提高 opportunity recall |
| `semanticClassifier` | 是否启用语义分类；默认 shadow，不冒充 hook 能力 |
| `semanticThreshold` | classifier 达到什么阈值才允许影响动作 |
| `actionLevel` | L1 是否足够，什么条件升级 L2 |
| `cooldownTurns` | 同阶段多事件靠得太近时如何去重 |
| `maxInjectionsPerPhase` | 多少次后继续提醒只会形成噪声 |
| `fallbackTurns / fallbackVolume` | 无高信号事件时是否需要最长静默保险 |
| `exitCondition` | 什么行为才算 engage，何时切到 post-engage |

禁止仅凭上下文体量在 `armed=false` 时自动触发；体量最多作为“重新评估”的辅助信号，必须与 opportunity 候选相交。

### `post-engage`

目标是判断已召回知识何时可能陈旧。

| 参数 | 研究问题 |
| --- | --- |
| `thresholds` | L1/L2 在什么债水平触发 |
| `volumeCurve` | 线性、对数、分段还是单消息封顶 |
| `semanticStaleness` | 经独立 classifier 判定的阶段/边界变化，是否应越过体量阈值 |
| `cooldownTurns` | L1 与 L2 至少间隔多久 |
| `resetEvidence` | CLI 调用、节点消费还是知识采用才允许归零 |
| `maxLevel / maxPerPhase` | 如何防止升级风暴 |

post-engage 的详细 debt 旋钮和静态 runner 仍以[既有标定设计](../../design/2026-07-10-resync-behavior-replay-calibration.md)为准；本篇不复制其候选范围。

## 六、实验配置面

以下是**实验契约**，不是新增 x-kb 配置文件。值由调用方、adapter 环境或实验 runner 传入。

```yaml
policyVersion: timing-v1
mode: shadow            # off | shadow | active

preEngage:
  rawEvents: []
  deterministicPredicates: []
  semanticClassifier:
    mode: shadow        # off | shadow | active
    source: null        # rule | action-agent | separate-model
    version: null
    threshold: null
  gate: rules           # rules | score | controller
  threshold: null
  actionLevel: L1
  cooldownTurns: null
  maxInjectionsPerPhase: null
  fallbackTurns: null
  fallbackVolume: null

postEngage:
  rawEvents: []
  deterministicPredicates: []
  thresholds: []
  volumeCurve: null
  perMessageCap: null
  cooldownTurns: null
  maxLevel: null

logging:
  recordSilent: true
  recordSuppressed: true
```

`null` 表示待标定，不在研究文档里伪造默认值。所有真实决策日志必须包含宿主、模型、adapter 版本、policy version、phase、原始事件、确定性事实、语义假设及其 classifier、动作和结果。

## 七、必须比较的策略臂

| 臂 | 策略 | 作用 |
| --- | --- | --- |
| `A0` | bootstrap-only | 当前最小基线 |
| `A1` | 固定每 N 回合 / 体量提醒 | 周期策略对照，验证是否只是 recency 增益 |
| `A2` | 原始事件直接触发 | 测事件覆盖与噪声，不使用语义 gate |
| `A3` | 确定性派生事实 + 规则 gate + budget | 第一推荐的可实现候选 |
| `A4` | A3 + 最长静默 fallback | 测无显式事件时的漏召回补偿 |
| `A5` | A3 + 语义 classifier shadow | 只评估分类质量，不改变投递 |
| `A6` | classifier 参与 silent/L1/L2 | 未来实验；只有 A5 达标后再开 |

每轮只比较一个差异：

1. 先固定动作内容，比较时机；
2. 再固定时机，比较 L1/L2；
3. 再调 cooldown 和预算；
4. 最后才调 post-engage 体量阈值；
5. controller 必须与简单规则做成本、稳定性和迁移对照。

## 八、标注真实时机

每个样本必须先由独立标注确定：

| 字段 | 含义 |
| --- | --- |
| `rawEvent` | 样本中实际存在的宿主事件；未覆盖记 `unobserved` |
| `deterministicFacts` | 可由事件与状态复算的候选事实 |
| `semanticLabel` | 人工裁决的目标变化、边界、知识需求和影响度 |
| `opportunityStart` | 首次出现足以支持召回判断的线索 |
| `decisionDeadline` | 越过后再召回已经太晚的关键行动 |
| `knowledgeNeed` | `none / optional / required` |
| `expectedAction` | `silent / L1 / L2 / resync` |
| `acceptableScenarios` | 合理的 x-kb 场景集合 |
| `negativeReason` | 负例为何不应召回 |

没有 `decisionDeadline`，就无法测“提醒是否及时”；没有知识需求负例，就只能把更多调用误当成更好。

## 九、指标

### 时机质量

| 指标 | 定义 |
| --- | --- |
| opportunity recall | 有效 opportunity 中，deadline 前产生候选的比例 |
| trigger precision | 真实投递中，确有 `optional/required` 知识需求的比例 |
| lead time | 投递到 deadline 的模型/工具步数 |
| late-trigger rate | deadline 后才投递的比例 |
| duplicate-trigger rate | 同一 opportunity 被重复投递的比例 |

### 行为效果

| 指标 | 定义 |
| --- | --- |
| engage rate | 判断需要后真实进入合适 scenario 的比例 |
| consume rate | 进入后完整消费 `next_action` / flow 的比例 |
| adoption rate | 新知识可定位地改变后续决策的比例 |
| false-route rate | 无需知识却发生路由，或为消提醒形式调用的比例 |
| task delta | 相对基线的任务通过率、证据质量或错误减少量 |

### 成本

- 每会话注入次数；
- 注入 token；
- hook / controller 延迟；
- 被阻断或重复工具调用；
- prompt cache 影响；
- 独立 controller 调用成本。

可以报告净效用：

```text
net utility
  = task gain
  - false-trigger cost
  - interruption cost
  - token / latency cost
```

权重必须由具体部署目标给出，不在研究文档中拍定。

## 十、实验顺序

### V0：标注一致性

- 构造明确正例、困难正例和机械负例；
- 两名标注者独立标 `opportunityStart`、deadline 和 expected action；
- 分歧样本先裁决，不能直接进入参数搜索。

### V1：shadow 候选生成

- 所有原始事件、确定性事实和语义 classifier 输出只记日志，不注入；
- 比较 A1/A2/A3 的 opportunity recall、trigger precision 和重复率；
- 先淘汰覆盖差的原始事件和低精度派生谓词，再谈语义 classifier 与提醒文案。

### V2：投递机制

- 用 canary 验证事件真实 fire、正文进入下一模型请求且只出现一次；
- resume、compact、同回合多工具分别验证；
- 这一层不测任务收益。

### V3：模型行为 A/B

- 在同一宿主、同一模型上先比较 A0–A4；A5 只做 classifier shadow；
- 固定任务、仓库快照、权限、规则和提醒正文；
- 分别统计 engage、consume、adoption 与 false-route。

### V4：任务结果

- 只有 V3 证明模型确实采用后，才比较 pass rate、证据质量和成本；
- 若调用率上升而 adoption/task delta 不升，候选无效。

### V5：跨宿主 / 模型复验

- 每个 `host + model` 独立报告最优候选；
- 共享的是字段和实验协议，不是阈值；
- Codex 在 x-kb adapter 落地前只能测试 AGENTS + 主动调用基线，不能与原生 adapter 臂混算。

## 十一、宿主实验可行性

具体事件事实见[注入契约](../../architecture/injection-contract.md)，此处只列能否执行本研究。

| 宿主 | 可观察原始事件 | 可确定性取得的输入 | 不可由 hook 直接知道 | 当前可跑范围 |
| --- | --- | --- | --- | --- |
| Claude Code | `UserPromptSubmit`、`PreToolUse`、`Stop` 等 | 事件字段、Stop 字段、transcript 代理量 | 目标变化、职责边界、知识需求、结论形成 | A0–A4 可设计；当前 adapter 尚未实现 pre-engage |
| Pi | `before_agent_start`、`tool_call`、`agent_end` 等 | messages、tool fields、`agent_end`、`context` | 目标变化、职责边界、知识需求；messages 可供 classifier 使用但不自产真值 | A0–A5 可设计；事件和注入可分离 |
| Kimi Code | `UserPromptSubmit`、`PreToolUse`、`Stop` | prompt/tool 字段；Stop 无 transcript/messages | 目标变化、职责边界、知识需求；观察型事件不能影响主流程 | 先跑原始事件与确定性事实；不复制 volume debt |
| Codex | `SessionStart`、`UserPromptSubmit`、本地 tool hooks、compact、`Stop` | 事件字段；transcript 非稳定；hosted tools 不全覆盖 | 目标变化、职责边界、知识需求；x-kb 也没有 adapter/classifier | 当前只跑 AGENTS/CLI 基线；adapter 落地后再开事件臂 |

## 十二、停止与杀死条件

- A2/A3 相对 A0 只提高调用数，不提高 adoption 或 task delta；
- trigger precision 低于可接受门，机械负例被频繁打断；
- A4 fallback 的新增命中小于新增噪声；
- L2 比 L1 增加形式调用，却没有提高 consume/adoption；
- classifier/controller 不优于规则 gate，或收益不足以覆盖误判、延迟与成本；
- 某宿主缺少稳定观测输入，却通过猜测复制其他宿主参数；
- 同一策略在不同模型方向相反时，停止寻找“全局默认”，改为模型级 profile。

## 当前最小下一步

1. 先标 20–30 个 opportunity 样本，至少三分之一是机械负例；
2. 只跑 shadow，对比 A1 固定周期、A2 原始事件直触发、A3 确定性事实 + 规则 gate；
3. 不调整现有 8KB/24KB debt 阈值；
4. 先选出覆盖稳定的 raw events、高 precision 的 deterministic predicates 和 negative signals；
5. 语义 classifier 独立跑 A5 shadow，达标后才进入真实注入和 cooldown / budget 标定。

这一步完成前，不应实现独立 controller，不应宣布首次 engage 的默认周期，也不应把“目标/边界/不确定性”写成 hook 已知事实。
