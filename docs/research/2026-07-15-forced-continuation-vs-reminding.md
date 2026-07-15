---
status: active
implementation_status: not-started
date: 2026-07-15
scope: 业界证据——agent harness 在多步流程（KB flow）未完成时，结束钩子该「提示」还是「强制续跑」，力度如何随模型 tier 分档
related:
  - ../design/2026-07-15-scenario-consume-form.md
  - ./2026-07-14-agent-task-execution-strategy-calibration.md
  - ../architecture/injection-contract.md
method: deep-research（5 路检索 → 22 主源 → 100 声明抽取 → 25 声明 3 票对抗验证；24 confirmed / 1 refuted / 0 unverified）
---

# 强制续跑 vs 提示：业界证据与分档建议

> 一句话结论：决定任务完成度的**不是「强制 vs 提示」，而是注入的那一轮有没有带「新的、具体的外部信号」**（缺哪个 node / 缺什么）。无信号的重注（「keep going」/「are you sure」）实证会**掉分**；带可靠外部信号的重注才有效。因此**默认 A（提示·带信号）**；**B（强制续跑）仅在弱模型宿主或检测到停滞时条件升级、且永远封顶**；**C（hook 自跑 next）出局**。

## 报告用途

本文是 [`2026-07-15-scenario-consume-form.md`](../design/2026-07-15-scenario-consume-form.md) 里「flow 托管力度 A/B/C」决策的证据底座。设计文档只放可执行结论；本文放完整证据、投票、信源与诚实边界。力度判据或宿主能力变化时就地更新本文。

## 核心重构：力度不是主轴，「信号」才是

| | 带信号（缺哪个 node / 缺什么） | 无信号（泛 keep-going / are you sure） |
|---|---|---|
| 效果 | 可靠有效 | **实证掉分** |
| 对应机制 | 可靠外部反馈 / CRITIC 式 tool feedback | 内在自纠正（intrinsic self-correction） |

`flow` 的「当前缺 node X」是**确定性状态机产出的外部信号**，非模型自造——落在「有效」一侧（比论文里的「正确性反馈」略泛化，但确属外部）。

## 分档建议（模型 tier + 停滞门控）

| 宿主 / 模型 | 默认力度 | 依据 |
|---|---|---|
| **弱/小模型**（pi / DeepSeek V4 Flash） | **A+B，带节点信号**（harness 泵这一跳） | 小模型不自发下一跳、只在强外部验证器下才自纠（2404.17140）；SLM agent 化「No Delegation」失败，完成率 99.67%→79.92%→72.01%（2604.19299） |
| **前沿模型**（Claude Code） | **A，带具体缺失步**；仅检测到无推进时升 B | 前沿盲 challenge 掉分最狠；多轮 +112% 不可靠性、迷路后不恢复 → 重启优于硬续（2505.06120） |

**三条铁律（任何档都适用）**：

1. **只带信号强制**，绝不无内容 keep-going（无信号强制 = 失败档）。
2. **永远封顶**（CC 8 次 block / OpenAI `max_turns`→`MaxTurnsExceeded`），并随连续 block 递减力度——无界自迭代放大 self-bias / 震荡 / 不可靠。
3. **门控在停滞检测**而非纯 tier——漂移非单调于模型大小；off-track 时重启优于硬续。

## 已验证证据（8 条，均经 3 票对抗验证）

| # | 声明（凝练） | 置信 | 投票 | 关键证据 | 信源 |
|---|---|---|---|---|---|
| 1 | 决定性变量是**信号非强制**：无新外部信号的重注（内在自纠正）不可靠、常掉分——盲 A+B 的核心反证 | high | 3-0 | Huang：GPT-4 GSM8K 95.5%→91.5%→89.0%（两轮自纠反降）；Kamoi：「无任何前作证明 prompted-LLM 反馈能成功自纠」（除极窄可验证任务）；CRITIC 消融：去掉外部工具增益归零或翻负 | 2310.01798 · 2406.01297 · 2305.11738 |
| 2 | 正边界：注入**可靠外部信号**（具体缺失件 / 未完成 node）才可靠有效——「带内容的强制/提示」正当性来源 | high | 3-0 | Kamoi：「自纠在能用可靠外部反馈的任务上工作良好」；CRITIC 三任务族均升；小模型仅在强外部（GPT-4）验证器下 +4.2% vs 自验证器 +0.3% | 2406.01297 · 2305.11738 · 2404.17140 |
| 3 | **无内容质疑**（Are you sure?）系统性削弱正确输出——泛 nudge 会把对的翻成错的 | high | 3-0 | FlipFlop（Laban et al.，Salesforce）：10 模型 × 7 任务，**全部**首末答退化（均 -17%）、翻答 ~46%、73% 实验准确率下降；challenger 话术不含新信息 | 2311.08596 |
| 4 | 高 tier **买不到**多轮可靠性；off-track 该重启而非硬续——对前沿宿主也是盲 A+B 的强警告 | high | 核心 3-0 | 「LLMs Get Lost in Multi-Turn」（ICLR 2026 best paper，200k+ 模拟 / 15 模型）：前沿与小模型在欠指定多轮均降 30-40%；-39% 分解为 -16% 能力 + **+112% 不可靠性**；「走错就迷路且不恢复」；FlipFlop：能力仅**中度**预测抗质疑（ρ=0.52，有反例） | 2505.06120 · 2311.08596 |
| 5 | 小/弱模型**不自发下一跳**、只在外部帮助下自纠——弱模型宿主该由 harness 泵跳（带信号） | high | 核心 3-0 | 小模型需强验证器（≤13B 无法自主自纠，瓶颈在「何时纠」的 verifier）；「Rethinking Scale: SLMs under Agent Paradigms」（<10B）：主导失败是「No/Delegation Failure」，自主多跳编排把完成率 99.67%→79.92%→72.01% | 2404.17140 · 2604.19299 |
| 6 | 漂移**非单调**于模型大小；提示已知信息本身不产生服从——同时警告「按 tier 死分档」与「纯 A 提示能改行为」 | medium | 2604.28031 单篇 | DriftBench（2,146 runs / 7 模型）：「知道却违反」——违反的约束仍 97.3% 声明性 recall；违反率 8%（GPT-5.4）到 99%（Claude Sonnet 4.6 最差），**非单调**；主动注入具体违规警告仅动 +0.02 服从 | 2604.28031 |
| 7 | 生产 harness 让**模型驱动**续跑、harness 只做**有界安全网**——「谁泵下一跳」的机制答案，也印证 hook 硬约束（只能注文本+逼一轮） | high | 3-0 | OpenAI Agents SDK：runner 仅当 LLM 发 tool call / handoff 才重跑、`final_output` 即止——「harness 不自发下一步」；封顶 `max_turns`→`MaxTurnsExceeded`。模型驱动+封顶是常态，harness 泵跳是弱模型例外 | OpenAI Agents SDK docs |
| 8 | 失败模式强制**硬封顶**：无界自迭代放大 self-bias/震荡/不可靠——A+B 必须永远有顶 | high | 3-0 | Pride & Prejudice：self-refine 循环「进一步放大 self-bias」（表面流畅度升、偏差更重）；FlipFlop 46% 翻答；多轮 +112% 不可靠。故各框架都封顶：OpenAI `max_turns`、CC 8 次、LangGraph `recursion_limit`、CrewAI `max_iter` | 2402.11436 · 2311.08596 · 2505.06120 · OpenAI |

## 反方与不能照搬（诚实边界）

- **类比桥接（最重要）**：自纠正文献测**答案正确性**、多轮迷路测**欠指定用户对话**——**没有**任何论文直接对「harness 强制推进确定性 KB 状态机」做实验。承重映射（盲 nudge = 无信号内在自纠正；节点注入 = 可靠外部反馈）紧但仍是类比；本建议由**机制**支撑，非 Stop-hook A/B 实测。
- **框架覆盖不全**：设问点名的框架里，**只有 OpenAI Agents SDK** 以存活验证声明背书。LangGraph（`interrupt()`/`Command(resume)`/`recursion_limit`/GraphRecursionError）、AutoGen/Magentic-One（progress ledger + stall≤2→replan）、CrewAI（`max_iter`）、Claude Code Stop 内部（`decision:block`/8 次/`stop_hook_active`）、Ralph loop——**机制名视作「给定」，本轮未独立证实**。
- **FlipFlop 范围**：其质疑是「doubt-casting」，最直接指控**带质疑的**重注；严格中性的「keep going」贴合稍松（由多轮 +112% 不可靠性覆盖）。
- **弱/单源**：非单调性（#6）依据单篇、单作者、未评审预印本（2604.28031），域为科学 ideation，transfer 属推断，medium/low；SLM-agent 完成率跌（#5 部分）来自 2-1 分裂投票，且测的是**运行时完成率**（错误/超时/畸形输出）非任务准确率——该文仍评单 agent 为最优性价比。tier-抗性（#4 nuance）仅**中度**相关（ρ=0.52，弱模型 Command-XL 反而最稳 -1.3%）。
- **时效**：RL 训练（如 SCoRe）**能**植入真自纠，但属**训练时**、不在 inference-hook 范围；「模型不能自纠」限定于 **prompting**。部分信源为 2026 年 arXiv（2604.* / 2505.06120 已录 ICLR 2026），晚于知识截止但研究中经核实为真。

## 被否声明（0-3 refuted）

- 「多加迭代推理轮次不可靠提升正确性」——**0-3 被否**（源 2604.19299）。不得据此断言「多轮永远无益」。

## 未解问题（需实测，非再想）

1. **头对头缺口**：证据分开了「有信号 vs 无信号」，但**没隔离「强制+信号 vs 提示+信号」**——内容固定时 blocking 比被动注入同一文本多带来什么？DriftBench 暗示主动仅微胜，且仅限 ideation 域。→ **B 相对 A 的边际价值未证**。
2. **停滞检测器**：该门控在什么信号上（而非纯 tier）？对 hop-by-hop flow，什么可靠区分「合法完成」与「卡半途」？（Magentic-One progress ledger + stall≤2 是模式，但本轮无存活声明刻画。）
3. **重启 vs 硬续**：2505.06120 的「重启优于硬续」在**harness 知道确切目标 node 的确定性状态机**上是否仍成立？论文只测了欠指定自由对话。
4. **cap 标定**：8 次 / 10 轮对多跳 KB flow 是否合适？是否该随剩余 node 数缩放、随连续 block 递减？

## 信源（22 主源，均经抓取；下列为进入 top-8 综合者）

| URL | 质量 | 角度 |
|---|---|---|
| https://arxiv.org/abs/2310.01798 | primary | 自纠正有效性（Huang, ICLR 2024） |
| https://arxiv.org/abs/2406.01297 | primary | 何时能自纠（Kamoi, TACL 2024） |
| https://arxiv.org/abs/2305.11738 | primary | CRITIC 外部工具反馈（ICLR 2024） |
| https://arxiv.org/abs/2311.08596 | primary | FlipFlop 无信息质疑掉分 |
| https://arxiv.org/abs/2404.17140 | primary | 小模型需强验证器（ACL 2024 Findings） |
| https://arxiv.org/abs/2505.06120 | primary | LLMs Get Lost in Multi-Turn（ICLR 2026） |
| https://arxiv.org/abs/2604.19299 | primary | SLM under Agent Paradigms（ACL 2026） |
| https://arxiv.org/abs/2604.28031 | primary | DriftBench 知道却违反（单预印本，medium） |
| https://arxiv.org/abs/2402.11436 | primary | Pride & Prejudice self-bias 放大（ACL 2024） |
| https://openai.github.io/openai-agents-python/running_agents/ | primary | 模型驱动 + max_turns/MaxTurnsExceeded |
| https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents | primary | 可验证退出条件 / 长程 harness |
| https://arxiv.org/html/2411.04468v1 | primary | Magentic-One progress ledger + stall→replan |
| https://code.claude.com/docs/en/hooks | primary | Stop hook decision:block / 8 次封顶 |
| https://docs.langchain.com/oss/python/langgraph/interrupts | primary | LangGraph interrupt / HITL |
| https://direct.mit.edu/tacl/article/doi/10.1162/tacl_a_00713/... | primary | Kamoi TACL 正式版 |
