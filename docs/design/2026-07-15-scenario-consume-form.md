---
status: draft
implementation_status: not-started
date: 2026-07-15
scope: 场景→链的消费形态（一把给/流式给）、形态选择权归属、以及 flow 能否托管给宿主 hook 及其力度上限
related:
  - ../research/2026-07-14-agent-task-execution-strategy-calibration.md
  - ./2026-07-12-nonlinear-orchestration-graph-native-flows.md
  - ../architecture/injection-contract.md
  - ../architecture/topology-schema.md
---

# 场景消费形态：一条 chain、两种形态、谁驱动、能否托管

## 结论

一个场景 = 一条 chain。chain 有两种消费**形态**——一把给（整链披露、当轮读完） / 流式给（逐跳 pump）；内容同一份，只是交付粒度不同，**两种都由 AI 驱动、CLI 只做内容源**。

`scenario --json` 现在对多节点链写死 `flow_start`——**接口层替消费方钦定了唯一形态**，这是病根。合法形态由**节点属性**（script/gate/branches）约束，不是由「hook」。

「托管给 hook」只对 flow 形态有意义：**batch 不可托管**（无跨回合游标、无弃链信号）；**flow 可托管，但力度有硬顶**——宿主能强制「多起一轮 + 重注引导」，但**没有任何宿主能替模型发起 tool call**，所以托管永远保证不了「flow 被 pump」，最终触底在 AI 自觉。

## 模型：一条 chain，两种形态

- 一个场景 = 一条 chain。
- 两种消费形态：**一把给**（整链披露、当轮读完） / **流式给**（逐跳 `x-kb flow next` pump）。
- 内容同一份，变的只是交付粒度。**驱动者都是 AI**，内容源都是 CLI——无 runtime 托管（`cli/domain/kb-flow.mjs:8`「每次 pump 仍需 AI 自己发起」）。

## 合法形态由节点属性约束（不是 hook）

决定「哪些形态合法」的是节点自身属性：

- 无 `script` / `gate` / `branches` → 两种形态都合法。
- 有 → 只有流式合法（副作用 / 审批 / 选路必须按序，一把给会漏）。

「hook」是宿主事件（SessionStart / PreToolUse / Stop-等价），与这些节点属性是两回事；早前把它们混叫「hook」才成黑盒。

## 宿主 hook 的角色（三件，都不驱动披露）

1. 会话开始注入菜单 / bootstrap（不可替代：没它零路由）。
2. `enforce:hook` 闸门物理拦截（`cli/commands/kb-topology-run-node.mjs:82`；节点属性与宿主 hook 唯一交汇处）。
3. 结束时（Stop / agent_settled）催办 / 续跑——**这是「托管」问题的落点**，见下。

## 托管分析

### batch 不可托管

托管需要一个**可检测的弃链信号**。flow 有跨回合游标（`<KB_FLOW_DIR>/<会话>/<实例>.json`，盯 mtime 停滞即知未推进）；batch 单回合、跨 Stop 无状态、无游标——**没有可靠信号说「一把给被跳过了」**（只剩弱的 kb-debt marker 启发式，正是 019f6436 里没 arm 的那套）。所以 batch **按构造托管不了**；托管只对 flow 有意义。

### flow 托管力度：A / B / C

| 档 | 机制 | 谁 pump | 判定 |
|---|---|---|---|
| **A 提示** | 结束时注陈述句「flow X 挂着」，下回合可见 | AI（可忽略） | 现状（催办）。弱：AI 真停了就不落地 |
| **B 强制续跑** | 宿主「多起一轮 + 重注引导」 | AI（被推） | 可移植，见下表 |
| **C 自动 next** | hook 自己子进程跑 `flow next` | hook | ❌ 出局，见下 |

### 跨宿主能力（B 可移植；含 pi 更正）

| | Claude Code | pi（`@earendil-works/pi-coding-agent` v0.80.7） |
|---|---|---|
| 强制续跑 | Stop `decision:block`+`reason`（或 exit 2） | `agent_end`/`agent_settled` 里 `sendMessage(deliverAs:"followUp")` → `agent.continue()` |
| 防死循环 | `stop_hook_active` + 连续 8 次封顶（`CLAUDE_CODE_STOP_HOOK_BLOCK_CAP` 可调） | 无硬封顶，需自记「已催过」防循环 |
| 细粒度 | block / 不 block | steer（run 内注） / followUp（起新轮） / nextTurn |

**更正记录**：早前误判「pi 无 B 等价」——那是读 x-kb pi 扩展的*选择*（只用 `context` 注入、"永不破环"），非 pi 的 API。核实（pi 类型定义 `dist/core/extensions/types.d.ts` + deepwiki `earendil-works/pi`）：pi 有命令式续跑 API，比 CC 的阻塞式返回更干净。**B 宿主可移植**，只是机制不同。

### 力度硬顶（宿主无关）

**没有任何宿主能替模型发起 tool call**（CC 官方明述；pi 的 followUp / steer 也是「塞一条消息、模型自己决定做不做」）。因此：

- B 保证的是**「多起一轮 + 重注引导」，不是「flow 被 pump」**——最终仍触底在 AI 自觉。这正是 `kb-flow.mjs:8`「markdown 世界无 runtime」的地板，结构性、消不掉。
- **C（hook 驱动状态机）出局**，理由是语义非能力：`flow next --result` 本该带 AI 的一句话证据，hook 没证据只能伪造；**推游标 ≠ AI 消费**，auto-next 制造的正是 019f6436 的「会撒谎的游标」。pi in-process 更容易手滑 auto-next，更要忍住。

### pi 实现精度

pi 侧检测「真结束、flow 被丢」应挂 **`agent_settled`**（deepwiki 确认：代表「无重试 / compaction / 续跑排队」），**不是** `agent_end`（按每个 low-level run fire，followUp 会再触发）。

## 业界调研结论：力度不是主轴，「信号」才是

来源：deep-research（2026-07-15，5 路检索 → 22 主源 → 25 声明 3 票对抗验证，24 confirmed / 1 refuted）。

**核心重构**：决定任务完成度的不是「强制 vs 提示」，而是**注入的那一轮有没有带「新的、具体的外部信号」**（缺哪个 node / 缺什么）。

- **无信号的重注**（「keep going」/「are you sure」）= 实证会**掉分**的那一档：内在自纠正降低推理准确率（Huang et al. ICLR 2024，GPT-4 GSM8K 95.5%→89.0%）；无信息质疑平均掉 17%、翻答 46%（FlipFlop, Laban et al.）。
- **带可靠外部信号的重注**才可靠有效（Kamoi TACL 2024；CRITIC ICLR 2024；小模型需强验证器 ACL 2024）。**flow 的「当前缺 node X」正是这种外部信号**——确定性状态机产出、非模型自造（比那些论文的「正确性反馈」略泛化，但确属外部）。

**分档建议（按模型 tier + 停滞门控）**：

| 宿主 / 模型 | 默认 | 依据 |
|---|---|---|
| 弱/小模型（pi / DeepSeek V4 Flash） | **A+B，带节点信号**（harness 泵这一跳） | 小模型不自发下一跳、只在强外部验证器下才自纠（2404.17140）；SLM agent 化「No Delegation」失败，完成率 99.67%→79.92%→72.01%（2604.19299） |
| 前沿模型（Claude Code） | **A，带具体缺失步**；仅在检测到无推进时升 B | 前沿模型多半本来就对、盲 challenge 掉分最狠；多轮里 +112% 不可靠性、迷路后不恢复 → **重启优于硬续**（2505.06120） |

**三条铁律（任何档都适用）**：

1. **只带信号强制**，绝不无内容 keep-going（无信号强制 = 失败档）。
2. **永远封顶**（CC 8 次 / OpenAI `max_turns`→`MaxTurnsExceeded`）——无界自迭代放大 self-bias / 震荡 / 不可靠（Pride & Prejudice ACL 2024；FlipFlop 46% 翻答）；并随连续 block 递减力度。
3. **门控在「停滞检测」而非纯 tier**——漂移**非单调**于模型大小（DriftBench：Claude Sonnet 4.6 违反率最高 99%、某小模型仅 16%；「知道却违反」97% recall 仍犯）。off-track 时**重启优于硬续**。

**与前文一致**：**C（hook 自跑 next）仍出局**——业界共识是**模型驱动续跑、harness 只做有界安全网**（OpenAI Agents SDK：仅模型发 tool call/handoff 才续、`final_output` 即停），harness 泵跳是**弱模型专属的例外**，不是常态。

**诚实边界**：证据是**类比桥接**——无任何论文直接对「harness 强推确定性状态机」做 A/B；框架机制除 OpenAI SDK 外未独立验证；非单调性靠单篇未评审预印本。本建议由**机制推断**支撑、非实测，真采纳前应补 token ittest。**完整证据表（8 条 3 票验证）、投票、诚实边界、未解问题与 22 主源清单** → [`../research/2026-07-15-forced-continuation-vs-reminding.md`](../research/2026-07-15-forced-continuation-vs-reminding.md)。

## 接口层的问题

`scenario --json` 只吐一个 `next_action`、对多节点写死 `flow_start`——钦定了唯一形态。要让「AI 要什么形态给什么形态」成立，接口得把形态选择权交出去。

## 怎么切（待定方向）

1. 接口吐 chain 内容 + 合法形态集合，形态由消费方选。
2. 接口默认一把给（无 script/gate/branches），流式作可选升级；含这些属性只给流式。
3. 最小改动：只落「多节点、无 script/gate/branches 不再强制 flow」。

## 待定决策

- 形态选择权放**接口层**（CLI 吐合法形态集、消费方选）还是**消费侧**（CLI 只保证正确披露、形态是 AI 的事）。
- ~~flow 托管力度 A 还是 A+B~~ **已由业界调研收敛（见上「业界调研结论」）**：默认 **A-带信号**；**B 仅在弱模型宿主或检测到停滞时条件升级**、且永远封顶、渐进降力度；**C 出局**。仍待定的三小项：
  1. **停滞检测器**怎么设计（门控 B 的信号，非纯 tier）——对 hop-by-hop flow，什么信号可靠区分「合法完成」与「卡在半途」；
  2. **「强制+信号 vs 提示+信号」内容固定时的边际差**（调研未隔离，需真跑 A/B 或 token ittest）；
  3. 两宿主机制（CC `decision:block` / pi `followUp`）如何**统一表达**，以及 cap 标定（8 次是否随剩余节点数缩放、随连续 block 递减）。

## 明确不做

- 不做 C（auto-next）——撒谎游标。
- 不让 batch 托管（构造上不能）。
- B 若采纳，只作「续命 + 重注」，不宣称保证 pump，不伪装自动续跑。
- 「触发但无匹配场景」必须**优雅 no-op**：`scenarios` 无匹配即静默退出，不报错、不猜动词、不硬造（2026-07-23 收尾自触发计划的降级要求，该计划已归档）。
