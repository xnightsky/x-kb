# 长上下文指令衰减与再注入：KB 强制机制（kb-flow / 路由）的设计依据

> 创建 2026-06-15。触发场景：kb-flow（多跳链状态机）已建成 + 接进 kb-routing + 自测过，但**真实路由会话里零采纳**（实测近 12 个会话仅 1 次为开发自测）。用户提出「强制机制分两阶段：先做提示词强制、观察其效果，再决定硬强制；硬强制绕不开『何时再注入把注意力吸回来』」。本篇为该判断查实信源、给反方、定落点。

## 调研问题

1. LLM 指令遵从是否随上下文长度/位置退化？lost-in-the-middle / 近因（recency）/ primacy 位置偏置的论文级证据。
2. 埋在长系统提示/skill 文件**中段**的指令，随对话变长其影响力如何衰减（指令稀释 / context rot）。
3. 业界对抗注意力衰减的做法——周期性再注入 / reminder / 关键指令置末尾，的**效果与代价**（含 Claude Code 自身 system-reminder 机制）。

## 结论摘要

1. **位置偏置真实且未消除（Q1 成立）**：解码器 Transformer 呈 U 形——头部 primacy、尾部 recency 注意力高，**中段塌陷**，相关信息落中段准确率掉 >30%。新长上下文模型**缓解但未根除，且越长越严重**。
2. **直接命中"指令遵从"而非仅检索（Q2 成立）**：U 形在几百 token 的 prompt 里就出现；**单轮=primacy 偏置、多轮编辑=recency 偏置**；**指令条数越多、全部满足的成功率近指数级下滑（指令稀释）**。叠加 Anthropic「注意力预算」论：每个 token 都在消耗预算，长程出现 context rot。
3. **再注入有效但有严格前提（Q3 成立，但反向约束强）**：有效形态 = **短、单一用途、放在最大 recency 处（下一次 LLM 调用前 / 决策点之前）**的 reminder——这正是 Claude Code 的 system-reminder 机制。**反面**：把整套规则周期性重注入会触发指令稀释反噬 + 耗注意力预算；Anthropic 长程 agent 官方打法偏「做减法 + just-in-time」而非「加更长的提醒」。
4. **与本仓既有沉淀同向（research-first 部分命中）**：`harness-patterns.md`「AI 记路径是概率性的——长上下文漂移」、`document-curation.md`「指令淹没」、`industry-refresh-2026-07.md`「回写靠会话自觉，遵从率业界无解」——本篇把这些零散承认升级到论文级根因 + 解法形态。

## 信源校准

- **S0**：本会话现场实证——harness 每隔数轮注入 `TaskCreate` 提醒（最大 recency 处、单一用途再注入的活样本）；以及 kb-flow 零采纳的会话留痕统计。
- **S1**：论文（arXiv/TACL）。位置偏置、指令稀释的根因与量化。
- **S3**：厂商工程博客（**Anthropic context engineering / harnesses、inkeep context-rot 一律 S3 不虚高**，遵循本仓 README 信源政策）；强结论不单独依赖 S3。
- 一致性政策：S3 之间互相转载不算独立；强结论需一源 S1 + 一源（S1/S0）独立印证。

## 发现清单

### Q1 · 位置偏置 / lost-in-the-middle（检索 + 注意力层）

| # | 机制 / 证据 | 信源 | 对本仓的落点 | 不能照搬 / 边界 |
|---|---|---|---|---|
| Q1-1 | U 形位置曲线：头尾高、中段低，中段准确率掉 >30%（多文档 QA） | S1 Liu et al. *Lost in the Middle*（TACL 2023） | kb-flow 指令埋在 22KB SKILL.md 中段 = 结构性落在塌陷区，解释零采纳 | 原文测的是检索任务，指令遵从需 Q2 论文补强 |
| Q1-2 | 校准注意力偏置可恢复中段利用率（"found-in-the-middle"） | S1 [2406.16008](https://arxiv.org/abs/2406.16008) | 证明可缓解≠已解决；缓解靠模型侧/解码侧，prompt 层够不到 | 需改推理栈，skill 层无法实施 |
| Q1-3 | 根因：causal masking → 早 token 过注意（attention sink 放大 primacy）；RoPE 远距衰减压低中段；softmax 集中 | S1 [2310.01427](https://arxiv.org/pdf/2310.01427)、[2406.02536](https://arxiv.org/pdf/2406.02536) | "为什么越长越糟"的机制底座 | 架构级，纯 prompt 不可逆转，只能规避（位置/长度管理） |

### Q2 · 指令遵从衰减 / 指令稀释（直接打到"规则被不被执行"）

| # | 机制 / 证据 | 信源 | 落点 | 边界 |
|---|---|---|---|---|
| Q2-1 | U 形"lost-in-the-middle"在几百 token prompt 即现；**单轮 primacy、多轮编辑 recency**；多约束指令成功率随条数近指数下滑 | S1 [*Order Matters* 2502.17204](https://arxiv.org/pdf/2502.17204) | **直接证据**：埋中段的链路纪律会被漏；且"再加更多规则"会反噬 | 测的是多约束单 prompt，会话级漂移需 S3 + S0 补 |
| Q2-2 | 注意力预算（attention budget）：每 token 消耗有限预算，长程 context rot | S3 [Anthropic context engineering](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents) | "最小高信号 token"原则 → phase-2 别做胖常驻片段 | 工程博客 S3，作设计指导不作强论据 |
| Q2-3 | 仓内既有承认：长上下文漂移 / 指令淹没 / 会话自觉遵从率无解 | S2-S3（内部 `harness-patterns.md`/`document-curation.md`/`industry-refresh-2026-07.md`） | 本仓早已是同一判断的受害者，非新发现 | — |

### Q3 · 再注入 / reminder（对抗手段）

| # | 机制 / 证据 | 信源 | 落点 | 边界 / 代价 |
|---|---|---|---|---|
| Q3-1 | 短、单一用途 reminder 注入在**最大 recency**（下次 LLM 调用前、决策点之前）能把漂走的任务拉回完成 | S1 [2603.05344](https://arxiv.org/pdf/2603.05344)（正文未取，摘要线索）+ S3 [Fighting Context Rot](https://inkeep.com/blog/fighting-context-rot) | **phase-2 的确切形态**：决策点触发 + 最大 recency + 一行，而非周期重述 | S1 正文未读全；机制描述主体是 S3 |
| Q3-2 | Claude Code system-reminder：role=user 的简短提醒，置于会话末尾、紧接下次调用前 | S0（本会话实测收到 TaskCreate 提醒）+ S3 同上 | 直接可借的实现范式（PreToolUse 钩子打一行） | S0 是行为观察，非官方文档 |
| Q3-3 | 长程 agent 官方打法：compaction / 记忆笔记 / just-in-time 检索，强调精简 | S3 [Anthropic harnesses for long-running agents](https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents) | 反对"靠加提醒续命"，支持"减噪 + 按需" | 工程博客 S3 |

## 反方观点（强制，直接改设计取舍）

1. **"lost-in-the-middle 已被新模型解决"——半真**：新长上下文模型显著缓解但未消除，越长越严重（Q1-2/Q1-3）。结论：别把它当"致命缺陷"夸大，但梯度真实存在，不能假设"模型够强会自己读到中段的 kb-flow 规则"。
2. **"再注入越多越好"——错**：指令稀释证据（Q2-1）表明指令越多、全部遵从率指数掉。**周期性重注入整套链路规则会反噬**——耗注意力预算 + 稀释其它指令。只支持**外科式、单一用途、决策点触发**。
3. **Anthropic 主张做减法（Q2-2/Q3-3）**：最优解常是「移噪 + just-in-time」而非「写一条更长的常驻提醒」。phase-2 若做成胖常驻片段，方向与证据相悖。

## 对 KB / kb-flow 的落点（设计依据）

- **phase-1（现在）= 纯提示词强制 + 观察命中率**。合理：零基建、可观测。本会话 S0 实测一例：被用户点到才走 kb-routing，自发率仍低 → 印证提示词强制的天花板。符合 [[posthoc-judgment-over-upfront-prediction]]、[[noise-ratchet-kb-guided-capability]]（别一上来重型基建）。
- **phase-2（数据够了再做）= 单点 PreToolUse reminder**，不是常驻胖片段：
  - 触发条件：即将 Read/Bash/web 却本回合无 `**[kb-routing]**` 宣告；
  - 形态：一行、单一用途、置于工具调用前（最大 recency）；
  - 内容压到最小（"该先 kb-routing 吗？"），**不重述链路规则全文**（反方 2）。
- **kb-flow 零采纳的根因被本篇解释**：它埋在 SKILL.md 中段（Q1-1）+ 靠会话自觉 pump（Q2-1/Q2-3）。两条都指向「位置 + 自觉」是死穴，**提示词层无法自救**，必须靠 harness 侧决策点注入（Q3）才能真正改变遵从率。

## 待验 / 杀死条件

- phase-1 命中率需真实统计（多少次该路由却没路由）——这是 phase-2 该不该做的唯一闸门，业界无现成解（Q2-3），须本仓自测。
- 若 phase-2 PreToolUse reminder 上线后，路由自发率无显著提升或引入明显 distraction → 本路线作废，回退纯提示词 + 接受软约束天花板。
- 关联文档：kb-flow 设计与其自身杀死条件见 `docs/plans/2026-06-13-kb-flow-dynamic-workflow.md`；触发路由总论见 [trigger-routing.md](trigger-routing.md)、[manual-invocation-control.md](manual-invocation-control.md)。
