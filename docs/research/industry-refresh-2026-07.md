# 业界对标刷新：竞品全景 · 价值评估 · 尚未吸收的优化点

> 本文是 KB 体系的**滚动业界对标**，两层并存：
> - **Part I — 2026-07 竞品与价值评估**（战略层）：这个品类有哪些竞品、x-kb 差异化成不成立、方向会不会被底层 harness 吞掉、值不值得继续投入。
> - **Part II — 2026-06 机制级对标**（战术层）：32 项尚未吸收的机制级优化点（路由/召回/写入协议/治理/测试），落地切口待 roadmap 裁决。

---

# Part I — 2026-07 竞品与价值评估刷新

## 调研问题（本轮）

x-kb（面向 AI 编码代理的纯 Markdown 知识管理 skill 族：kb-routing 路由收口 + recall/plan/websearch+外部源/curate/doctor 成员 + Node CLI 校验 + recall-eval 回放判分）：(1) 这个品类当前有哪些竞品与主流做法；(2) 五个差异化点（纯指令无运行时 / 路由收口 / 深度协议 / 确定性校验 / handoff）成不成立、有没有护城河；(3) 方向会不会被底层 harness/模型能力吞掉；(4) 综合值不值得继续投入。

调研方式：deep-research 工作流（5 角度并行检索 → 23 源提炼 → 75 条断言三票对抗核验）。

> **核验的元结论（本轮最重要的信号）**：75 条断言里 60 条被"推翻"，但逐条看，**推翻的几乎全是断言里"这等于 x-kb""官方已吞掉护城河"这类外推，而事实内核基本被逐字核实为真**。即：竞品/原生能力的**事实成立**，但"原生已完全吞并 x-kb"与"x-kb 有独门护城河"两种叙事**都不成立**——真相在中间，据此校准下面的判断。

## 结论摘要（Part I）

1. **品类分两层，x-kb 踩在夹缝**：① Agent Memory 框架层（Mem0/Letta/Zep/Cognee…，全是向量图 KV + 运行时服务，主打对话式记忆，**无一是编码代理的纯 Markdown 形态**）；② 底层 harness 原生层（Anthropic Memory Tool/Context Editing/Auto memory/Skills 渐进式披露/Subagents/Hooks/Agent Teams **正在把这层吃进去**）。
2. **不是整体被吞，是分层被吞**：管道（路由、加载、编排）会被 harness 吞；**内容纪律与验证设施不会**。强反证：同一 Opus 4.5，**Letta Code 靠押注记忆层以 59.1% 对 41.6% 击败 Claude Code**（因 Claude Code 刻意让记忆层单薄）——押对模型欠配维度的知识层投资并未被吞。
3. **已兑现的护城河是两块**：**④ 确定性校验 + recall-eval** 与 **⑥ 持续注意力机制（resync）**——本质同源（确定性数据资产 + Hook 强制，做 Markdown/模型自觉做不到的事）。resync 的**债累加→决策点单点再注入→归零 re-arm**有论文级根因（lost-in-the-middle / 指令稀释 / Drift No More 2510.07777 漂移=有界均衡）+ 跨三宿主真测，控制的是结构性属性，已兑现。**注意：场景库经两轮校正**——初稿把它和 resync 捆成头号护城河（高估）；后一版又拿"tool 数拐点"把它压成 over-engineering（**错套**——x-kb 走 CLI+Hooks、零 tools，不落 tool-count 退化曲线）。校正后的定性见下方「场景库自身值不值得存在」：**概念成立、架构对路（CLI 确定性匹配、绕开 tool-count 退化），但运行时价值未证**（CLL 调用靠模型自觉 + 链谱留白 + kb-flow 零采纳）——不是"会被吞"，是"没数据证明被用/有用"，需补调用率/采纳率去证。
4. **路由要拆开看**：路由的**分发管道**（按 description 懒加载）确实会被原生 progressive disclosure 吞；但**场景库 + 注意力维持**吞不掉——它正是 Anthropic 自己主张的"确定性强制放 Hook 不放 Markdown"的落地，且做在"路由注意力维持"这个原生/竞品都没做的点上，还直接补上了 ③ 深度协议"模型可遵可不遵"的软肋。
5. **深度协议（③）** 有概念增量但强制脆弱——脆弱性正由 ⑥ 的 resync 再注入兜底；**纯指令（①）与 handoff（⑤）** 是合理工程选择、非差异化。
6. **价值裁决**：当**商业产品**和 Mem0/Zep 竞争 → 不值得（形态错位、基座被原生免费吞）；当**仓库内、可版本化、可跨模型移植的团队级知识工程纪律 + 验证设施 + 抗漂移路由** → 值得、且是稀缺空白（无直接竞品占位）。**继续投入，重心从"复刻管道"转向"深耕原生没有的增量"——而增量的核心是 ④ 与 ⑥。**

## 竞品全景（三层，均已核实）

### A. Agent Memory 框架层（运行时存储服务）
- **Mem0**（~5–6 万 star，采用量最大）：向量库扁平事实存储；LLM 抽取 + ADD/UPDATE/DELETE/NOOP 四操作裁决（[arXiv 2504.19413](https://arxiv.org/abs/2504.19413)，S1）。
- **Letta / MemGPT**（$10M 种子轮；Bilt 生产跑 >100 万 agent 实例）：OS 式分层内存（core=RAM / archival=disk），**有状态服务端 + REST API + Postgres/pgvector**（[docs.letta.com](https://docs.letta.com)，S1/S2）。
- **Zep/Graphiti**（时序知识图谱）、**Cognee**（€750万）、**Supermemory**、**LangMem**、**Redis Agent Memory Server**……
- 共性：Python SDK / 托管 API / 向量图 KV + 运行时，主打**对话式个性化 + 机构知识**两个子问题。**无一面向编码代理的纯 Markdown 指令形态。**
- ⚠️ **负面结论（沿用 Part II）**：LoCoMo/LongMemEval **厂商自评自调、互相撕**（Zep 84%→75%→对手复测 58%），多条核验判定"公开基准不可单独采信"——反证 x-kb"确定性回放判分"方向正确。

### B. 底层 Harness 原生层（最大威胁，Anthropic 正在吞）
- **Memory Tool**：GA、全 Claude 4+、客户端文件 CRUD、API 自动注入"先看 memory 目录"协议（[platform.claude.com](https://platform.claude.com/docs/en/agents-and-tools/tool-use/memory-tool)，S1）→ 对标 kb-routing"默认入口先决策"。
- **Context Editing**：**服务端**自动裁剪陈旧工具调用，100 轮搜索省 84% token（S1，但为官方自评、无独立复现）。
- **Auto memory**：MEMORY.md 索引（前 200 行/25KB）+ 主题文件按需读——**核验确认仅扁平两级，不是 L0–L4 多级深度协议**。
- **Skills 三级渐进式披露**（只预载 name+description）→ 与 kb-routing"零读取分发"**机制同构**，是官方默认能力；且**官方 Skills 鼓励打包可执行脚本**（PDF skill 内置 Python，确定性执行还不占上下文）——"零运行时"是 x-kb 自我约束，非行业标准。
- **Subagents `context:fork`**（隔离交接）、**Hooks**（**真正的确定性强制层，非 Markdown**）、**Agent Teams**（多 agent 编排，研究预览）。
- **agentskills.io**：skill 打包正成为**跨 harness 可移植开放标准** → 格式层差异化被商品化，护城河被迫上移到内容/协议深度。

### C. 平台规则层
- **Cursor Rules**（4 态 always/glob/agent/manual，MDC frontmatter）、**codebase RAG**（tree-sitter AST + embedding + Turbopuffer）、**AGENTS.md 生态**（nearest-file-wins，正成为跨工具共识、被原生吸收）。

## 五个差异化点：逐个判定

| 差异化主张 | 判定 | 理由 |
|---|---|---|
| **① 纯指令 / 零运行时** | ⚠️ 是选择，不是护城河 | 官方 Skills 鼓励打包可执行脚本；真正确定性强制层是 Hooks（代码）。纯指令给"确定性天花板"封了顶。**但注意 x-kb 的 CLI/hook 层已经越过这条自我约束**（见 ④⑥），"零运行时"只描述 skill 正文、不描述整个体系。 |
| **②a 路由分发管道（按 description 懒加载）** | ❌ 会被吞 | 用户态复刻官方渐进式披露；Agent Teams 正原生做编排。**这一窄层**最该随模型变强做减法。 |
| **⑥ 持续注意力机制（resync）** | ✅✅ 已兑现的真护城河 | `routing-hook-resync` **债累加作漂移代理→越阈决策点单点再注入→KB 同步归零 re-arm**，论文级根因（[instruction-decay-reinjection](instruction-decay-reinjection.md)：U 形塌陷/指令稀释/注意力预算 + [routing-hook-resync](routing-hook-resync.md)：Drift No More 2510.07777 漂移=有界均衡、reminder 下移均衡）+ CC/headless `-p`/Pi **三宿主真测**（`tests/debt*.test.mjs` 全绿）。**原生/竞品都无等价物**，正是 Anthropic 主张的"确定性强制放 Hook"的落地；控制结构性属性、不被模型进步吞。 |
| **场景库召回（19 场景 + 链谱）** | ⚠️ 概念成立、架构对路、运行时价值未证 | `.kb-topology.base.yaml` 19 条场景规则 + 链谱 + recall-eval 回归看护，独特角是"场景→多跳链 + 回归测试"。**架构在对的一侧**：`kb-topology-resolve` 是**确定性 CLI 计算**匹配，不是"给模型塞一堆 tool 描述让它自选"——因此**天然绕开 tool-count 退化**（RAG-MCP/Cursor 40 上限那类失效模式对 x-kb 不适用，它没加 tools）。**但运行时价值当前未证**：CLI 的**调用是模型自觉**（无 hook 触发 resolve、`kb-routing/SKILLS.md` 不内联调）、链谱执行是**留白参考谱**、执行器 kb-flow **零采纳**（近 12 会话 1 次自测）。所以这不是"会被模型吞"的退化问题，而是**"19 条规则对 ~9 成员是否值得维护 + 是否真被调用"的维护成本/运行时价值问题**（详见「场景库自身值不值得存在」专项）。 |
| **③ 深度协议 L0–L4** | ✅ 真有增量，脆弱由 ⑥ 兜底 | 无原生机制做显式多级召回深度（auto memory 只扁平两级）。它是提示词、模型可遵可不遵、compaction 有损——**但这个软肋正由 ⑥ 的决策点再注入对冲**（我曾把病写成弱点、漏了药）。 |
| **④ 确定性校验（CLI + recall-eval 回放判分）** | ✅✅ 真正的护城河 | 拓扑校验/路由静态检查/真实模型回放判分**超出 SKILL.md 范畴、无原生等价物**，正踩中"确定性脚本收窄候选、LLM 只裁灰区"的业界元模式（Part II D10）。与 ⑥ 同源：都是确定性数据资产 + 回归看护。 |
| **⑤ handoff 带 payload** | ⚠️ 稳健但不独特 | 就是 Anthropic 自家 subagent + shift-worker 交接模式（Part II 已收录），应用推荐范式非独创。 |

## 专项：场景库自身值不值得存在？（本轮补做，回应"没单独调研场景库"）

> 前面把"场景库"和"持续注意力"捆成 ⑥ 一起夸，但**没单独审场景库本身**。本节把 `.kb-topology.base.yaml` 的 19 条场景规则 + 链谱当作独立能力，专门查它有无业界先例、有无独立价值、该不该存在。

> ⚠️ **读这段前先分清两件事（上一版把它们混了）**：下列业界证据分两半——(甲)"确定性预路由**有价值**"（先收窄再交模型比全量自选好）；(乙)"全量自选**会退化**"的失效曲线（工具数越多越差）。**(乙) 的前提是"把 N 个 tool 注册成模型可选项、让模型读全部描述自选"——x-kb 走 CLI+Hooks、零 tools，(乙) 对它不适用**（这是 x-kb 的架构优势，见下）。能用来审 x-kb 的只有 (甲)：预路由该不该做、值不值得。

**业界先例与量化（确定性预路由确有价值，但有条件）**
- （乙·不适用于 x-kb，仅作 tool 世界背景）官方承认"多工具拖累自选"：OpenAI 建议工具数 <20、推 tool_search 延迟加载（[S1](https://developers.openai.com/api/docs/guides/function-calling)）；Cursor 产品硬设 40 MCP 工具上限（S2/产品行为）。**这是 MCP/function-calling 的失效模式，x-kb 不注册 tool、不落这条曲线。**
- "先收窄候选再交模型"有实测增益：RAG-MCP 全量自选 13.6% → 检索预筛 43.1%（×3）、token 减半，候选 >100 急剧恶化（[arXiv 2505.03275](https://arxiv.org/html/2505.03275v1)，S1）；Meta BFCL 370 工具，自适应只展示 ~7 个即达 90.3% 覆盖、选对率 93.1% vs 固定展示 5 个 87.1%（[arXiv 2605.24660](https://arxiv.org/abs/2605.24660)，S1）；MS 365 Copilot 四级确定性收窄到 5、Salesforce Atlas 第一步 topic 分类路由（S1，均生产架构）。
- Anthropic 官方把 Routing 列为**合法模式**（"分类可由 LLM 或传统分类器/算法处理"），**但同时告诫"只在必要时增复杂度、类别边界清晰才用"**（[building-effective-agents](https://www.anthropic.com/engineering/building-effective-agents)，S1）。
- 反方/上限：[Routing Plateau 2606.07587](https://arxiv.org/abs/2606.07587)（S1）——21 种路由法多数收敛到远低于 oracle 的窄区间；Rasa/Dialogflow 官方自承"意图库越大越易塌、覆盖不全需 LLM fallback"（S3）；over-engineering 批评（dev.to，S3）。

**对撞 x-kb 的实现——关键在这里（已按 CLI+Hooks 架构校正）**
0. **先纠正上一版的错套**：初稿拿"tool 数超 20–30 拐点、模型自选退化"来压场景库，是**把 MCP/function-calling 的失效模式错安到 x-kb 头上**。x-kb **不注册任何 tool**、路由靠"模型读决策表 + 跑确定性 CLL"，根本不进模型的 tool 自选路径 → **那条退化曲线对它不成立，"成员才 ~9 所以不该做路由层"这个论据作废**。反过来这是**被我低估的架构优势**：CLI+Hooks 结构性绕开了竞品（MCP/tool 路线）最头疼的 tool-count 退化。
1. **确定性在"计算"、自觉在"调用"——要分开看**：`kb-topology-resolve` 的匹配**是确定性 CLI**（属于业界验证有价值的"确定性硬收窄"那一侧，不是脆弱的 description 自选）。**但**：没有 hook 触发它、`kb-routing/SKILLS.md` 不内联调用它、链谱是"参考谱可留白改道"（`routing-topology-and-chains.md` 原话）——即**它是否被跑、跑完是否照用，仍是模型自觉**。所以硬收窄的价值只有"模型真去跑 CLI"时才兑现，当前无强制保证。
2. **零采纳红灯**：链谱执行器 kb-flow **真实会话近 12 次仅 1 次（自测）被用**（[instruction-decay-reinjection](instruction-decay-reinjection.md) S0）——直接证据表明链谱模板目前基本没被真跑（注意：这是"链谱执行"零采纳，不牵连 resync hook——后者是强制 fire、不靠采纳）。
3. **剩下的真问题是维护成本、不是模型退化**：三家官方（Anthropic/OpenAI/Cursor）都说"只在模型反复出错时才加规则、别过早优化"。一套 **19 条有序优先级 + 链谱**的独立系统，对 ~9 成员是否值回维护成本，取决于它**实际被调用/被采纳的频率**——而这个数字现在没人测。

**裁决（诚实版，已校正）**
- **概念成立、架构对路**：确定性场景→链路由业界有先例、"确定性收窄再交模型"被量化证明有价值；x-kb 用 CLI 计算匹配正是这一侧，且零 tools **绕开了 tool-count 退化**——架构选择没问题。
- **但运行时价值当前未证**（注意：不是"over-engineering 会被吞"，是"没数据证明它被用/有用"）：CLI 调用靠模型自觉、链谱留白、kb-flow 执行零采纳。缺的是**调用率/采纳率/命中率**这几个数字。
- **它要"挣得存在"需满足其一**（已删掉错误的"等成员数到 20–30"条件）：(a) 从"模型自觉跑 CLL"改成 **Hook/机制强制的确定性收窄**（复用 resync 落地范式，把已在对的一侧的确定性真正接进运行时）；(b) 链谱真被执行且有采纳数据；(c) 先补度量、用命中率/采纳率证明它在 ~9 成员规模下已值回维护成本。其**独特角**"场景→多跳链 + recall-eval 回归看护"业界罕见，但只有被真跑才兑现。
- **对 ⑥ 判定的修正**：⑥ 拆两半——**持续注意力（resync）是已兑现护城河**（控制结构性属性、三宿主真 fire、有测试）；**场景库是概念成立、架构对路、但运行时价值未证**，需靠上面三条之一去证。前文把两者捆成"并列头号护城河"**高估了场景库这一半**，而后一版又拿 tool 拐点**错误地把它压成 over-engineering**——两头都校正到这里。

## 方向会不会被"模型/harness 变强"吞掉（双方证据均核实）

- **怀疑派（Bitter Lesson / harness 技术债）**：手工脚手架（路由器/分层协议/特判）每次模型升级都要重教，好 harness 应"预期被淘汰、易删除"（[leehanchung](https://leehanchung.github.io/blogs/2026/05/08/hidden-technical-debt-agent-harness/) / [hugobowne](https://hugobowne.substack.com/p/ai-agent-harness-3-principles-for)，S3）。→ 对 ②③ 是实打实的风险。
- **反方（强证据，经得起推敲）**：**Letta Code 靠押注记忆层在 Opus 4.5 上 59.1% 对 41.6% 击败 Claude Code**；"薄 harness、肥 skills"原则（领域知识放进人类可读、改错=一次文本编辑的 skill）**直接背书 x-kb 架构选择**（S3，同源）。
- **对"路由脚手架会被吞"的直接反例（⑥）**：怀疑派的核心论据是"手工路由器/特判是 Bitter Lesson 违背"。但 x-kb 的 resync 不是特判——[Drift No More 2510.07777](https://arxiv.org/abs/2510.07777)（S1）把多轮漂移形式化为**有界随机过程（带 restoring force、稳定于有限均衡，轻量 reminder 整体下移均衡）**：这是对一个**结构性属性**（U 形注意力，新长上下文模型缓解但未根除、越长越严重）的**控制律**，不是补当前模型某个 bug 的 hack。模型再强，只要还是 causal-mask + RoPE 的解码器，中段塌陷梯度就在，抗漂移再注入就有位置。**这类"对结构性属性的控制"恰是不会被模型进步吞掉的那种脚手架。**
- **裁决**：不是整体被吞，而是**分层被吞**——分发管道（②a）会被吞，**内容纪律 + 验证设施 + 场景库 + 抗漂移注意力（③④⑥ + curate 治理 + freshness）不会**。

## 价值裁决与投入建议（按 ROI 排序）

**决定性框架：x-kb 是"产品"还是"团队知识工程纪律"？**
- 当商业产品竞争 Mem0/Zep/Letta → **不值得**（形态错位、火力不对等、基座被原生免费吞）。
- 当**仓库内 / 可版本化 / 可跨模型移植的团队级知识管理纪律 + 验证设施** → **值得、稀缺**（多源确认该细分无直接竞品占位；"无竞品"是双刃——可能被低估空白，也可能市场不愿单独付费，但作自用基础设施成本极低、踩在 Bitter Lesson 正确一侧）。

**结论：有价值，继续投入，重心转向"深耕原生没有的增量"——核心是 ④ 与 ⑥。**
1. **⑥ 持续注意力机制（resync）= 头号资产，加厚它**：走完 Phase 5 behavior-replay 标定（体量权重曲线/阈值/冷却窗），把"漂移均衡压多低"从定性做到定量。原生/竞品都无、踩在 Bitter Lesson 正确一侧。
2. **④ 确定性校验 + recall-eval = 并列头号，保住加厚**——与 resync 同源，官方短期不做。
3. **场景库先"证明被用"，别急着堆料**（架构没问题，缺的是运行时证据）：当前 CLL 调用靠自觉 + 链谱零采纳，继续按数量扩 19→N 条规则却不知道它有没有被跑，是盲目加维护成本。**先补一个"场景匹配命中率 / CLL 调用率 / 链谱采纳率"的度量**（和 resync Phase-5 标定可共用一套 replay 基建）；再据此二选一——要么把匹配从"模型自觉跑"改成 **Hook/机制强制的确定性收窄**（复用 resync 落地范式，把已在对的一侧的确定性真正接进运行时），要么**暂缓深投**。（注：删掉上一版"等成员数到 20–30"的建议——那是 tool 拐点错套，与 x-kb 无关。）
4. **③ 深度协议 / freshness / curate 治理**继续，强制继续从 Markdown 往 Hooks 迁（resync 已是范本），解决"模型可遵可不遵"。
5. **对 ②a 分发管道做减法**（不是整个路由！）：按 description 懒加载那一窄层跑"一小时能删=期权"测试、能让位原生 progressive disclosure 就让位。**要加厚的核心是 resync（注意力维持）与 ④，不是场景库**——场景库先按上条挣得存在。
6. **①⑤ 停止当卖点宣传**——合理工程选择，非差异化。

## 信源校准（Part I）
- S0：本仓源码与本文 Part II（2026-06 机制级对标）既有对标结论；⑥ 的真测留痕（`.kb-topology.base.yaml` 场景库、resync inject.log、`tests/debt*.test.mjs`、[instruction-decay-reinjection](instruction-decay-reinjection.md) / [routing-hook-resync](routing-hook-resync.md) 两篇根因调研）。
- S1：官方文档（Claude Code/Platform memory tool、Skills、Cursor rules）、论文（Mem0 arXiv 2504.19413、⑥ 依据 Lost-in-the-Middle / Order Matters 2502.17204 / Drift No More 2510.07777）。
- S2：官方源码/文档（Letta 仓库与 docs、Zep–Mem0 争议 issue）。
- S3：博客一律 S3 不虚高，含 Anthropic 工程博客、leehanchung/hugobowne harness 技术债、Letta 基准帖；强结论（如 Letta Code 59.1% vs 41.6%）已标注为 S3 反证、不单独作定论。
- ⚠️ 本轮 60/75 断言的"推翻"多为外推层，事实层保留——引用时只取被核实的事实内核，避免复用被驳的类比。

---

# Part II — 2026-06 机制级对标（32 项未吸收优化点）

## 调研问题

2025–2026 年业界 agent 知识管理/记忆系统的最新实践中，有哪些本 KB（kb-recall / kb-external / kb-plan / kb-curate）尚未吸收的机制级优化点？

约束前提（检索时已排除，不在建议内）：纯 Markdown 指令 skill、不碰 skill-runtime、无向量库/图库/后台服务/模型训练（见 [README.md](README.md) 非目标清单）。

检索角度 ×4（并行调研代理）：①agent 记忆系统机制（工业系统 + 学术论文）②文件型知识库与上下文工程（主流 AI 编码工具）③召回/路由评估与回归测试方法 ④知识生命周期治理。另含一份 S0 实证：x-promptkit `skills/recall-eval` 与 kb 测试侧的逐项对照（recall-eval 系从 KB 动态 Agent 方案衍生后持续打磨的验证 skill）。

## 结论摘要

**三角互证的横切结论：**

1. **写入侧是杠杆点**：KB 质量瓶颈在入库纪律，不在检索算法。Mem0 四操作协议（S1）× 经验跟随研究"错误经验复利污染，写入质检 > 检索优化"（S1）× Letta 裸文件实验"grep+文件工具胜过专用记忆系统"（S3）。
2. **遗忘 = 降权重排 + 留痕失效，永不静默删除**：MemoryBank 衰减只用于排序（S1）× Zep 冲突时标记 invalidated 不删除（S1）× A-Mem 无版本化静默改写是公认缺陷（S1 反例）。与本仓 git 留痕 + 删除梯度政策同向。
3. **KB 领先项确认（非缺口）**：内容级 Freshness frontmatter、S0–S4 信源等级，业界主流工具均无对应机制；按需深度分层方向正确——Cline 全量读是被实证反噬的反面教材（S3 社区实测 token 爆涨），MemBench 把读写成本列为一等指标（S1）为"召回调轻"路线背书。
4. **负面结论（不必再找轮子）**：轻量非模型的语义矛盾检测业界无解（"轻量"做法都把范围缩到确定性矛盾）；文档信任评分在 Backstage 等头部平台也仍是 roadmap 设想；LoCoMo 厂商数字互撕（Zep 84% → Mem0 复测 58% → Zep 反驳 75%）证明公开基准数字不可单独采信。

## 信源校准

- S0：本仓与 x-promptkit 仓源码/脚本输出（recall-eval 对照部分）。
- S1：论文（arXiv/ACL/ICLR/NeurIPS/EMNLP）、官方文档（Claude Code / Codex / Cursor / Devin / Kiro / KCS v6 / RFC）。
- S2：官方源码/schema/可审计实现（structured-madr、openai/evals、agentskills skills-ref、lychee、Letta sleep-time 仓库、Zep–Mem0 争议 issue）。
- S3：博客一律 S3 不虚高，含厂商官方工程博客（Anthropic context engineering、Letta、Manus、Dosu）。S3 条目均已标注，强结论不单独依赖 S3。

## 发现清单

每条含：机制 / 信源 / 对项目的启发（落点）/ 不能直接照搬的点。编号沿用会话内 A–E 分组。

### A. 路由与触发（frontmatter 层）

| # | 机制 | 信源 | 落点 | 不能照搬的点 |
|---|---|---|---|---|
| A1 | `paths` glob 限定 skill 触发，叠加 description 路由做硬过滤 | S1 三家收敛：[Claude Code skills](https://code.claude.com/docs/en/skills)、[Copilot applyTo](https://docs.github.com/en/copilot/how-tos/configure-custom-instructions-in-your-ide/add-repository-instructions-in-your-ide)、[Cursor rules](https://cursor.com/docs/rules) | 未来按目录绑定的局部规则可用 | kb 四 skill 多为"任务意图路由"，无文件锚点，glob 表达不了 |
| A2 | `when_to_use` 触发句独立字段；description+when_to_use ≤1536 字符、关键用例前置；skill 描述总量 1–2% 上下文红线（Claude Code 1%、Codex ~2%/8k 字符） | S1 [Claude Code](https://code.claude.com/docs/en/skills)、[Codex skills](https://developers.openai.com/codex/skills) | 审计四 skill description 总量；触发句与功能描述分离 | Claude Code 扩展字段，Pi 宿主可能静默忽略（同 disable-model-invocation 已知问题，散文层兜底） |
| A3 | trigger（何时召回）与 content（召回什么）显式分离的条目写法 | S1 [Devin Knowledge](https://docs.devin.ai/product-guides/knowledge) | description 只写触发条件、正文只写内容的纪律 | 不解决语义匹配可靠性下界，只利于审计 |
| A4 | Cursor 四态激活矩阵（always / glob / agent-requested / manual）；Kiro 四态 inclusion 同构 | S1 [Cursor](https://cursor.com/docs/rules)、[Kiro steering](https://kiro.dev/docs/steering/) | kb 只实现了 agent-requested 一态 + manual（curate）；分级思想可借 | 社区实测 agent-requested 态不稳定（S3），印证 description 路由需要兜底而非可被替代 |

### B. 召回执行面（kb-recall）

| # | 机制 | 信源 | 落点 | 不能照搬的点 |
|---|---|---|---|---|
| B1 | `context: fork` + `agent: Explore` 把深读隔离到子代理，回传压缩摘要 1–2k token | S1 [sub-agents](https://code.claude.com/docs/en/sub-agents)、S3 [Anthropic context engineering](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents) | L3/L4 深读的执行面：深度协议目前只管"读多少"，不管"读到哪个上下文里" | fork 后无对话历史；Claude Code 专有，Pi 下需用 subagent 等价物 |
| B2 | 检索排序三信号：relevance × recency × importance（写入时自评） | S1 [Generative Agents](https://dl.acm.org/doi/fullHtml/10.1145/3586183.3606763) | 召回排序规则：grep 命中 × frontmatter 日期 × priority 字段 | importance 自评被多项后续工作指出校准差，只作降序不作闸门 |
| B3 | 沿显式链接扩展 1–2 跳的多跳召回（PPR 思想低配版）；同时 S1 警示：过度结构化会伤害基础事实召回 | S1 [HippoRAG 2](https://arxiv.org/abs/2502.14802) | 召回指令加"沿 see-also 扩一跳"；以及"KB 不要过度结构化"的论文级依据 | 依赖 C4（链接生成）先落地 |
| B4 | 衰减曲线 R=e^(−t/S)：召回命中即强化（回写 `last_recalled`/`recall_count`） | S1 [MemoryBank](https://arxiv.org/abs/2305.10250) + KCS reuse-is-review | Freshness 的行为闭环：被用到的条目活得久 | 参数化是类比非实证（S1 综述批评）；低频≠低价值；回写靠会话自觉，遵从率风险业界同样无解 |

### C. 写入协议（kb-plan / kb-external persist）

| # | 机制 | 信源 | 落点 | 不能照搬的点 |
|---|---|---|---|---|
| C1 | **Mem0 四操作裁决**：候选事实落盘前检索同主题既有条目，强制声明 ADD / UPDATE / DELETE / NOOP + 理由——去重冲突解决前移到写入时 | S1 [Mem0 论文](https://arxiv.org/abs/2504.19413) | kb-plan / kb-external persist 工作流加裁决步（grep/标题扫描代替向量近邻） | Mem0 自己在 ADD-only 路径绕过过协议（S2 [issue#4896](https://github.com/mem0ai/mem0/issues/4896)）——协议好定执行易漏，需 fixture 看护；DELETE 须走删除梯度不可单边 |
| C2 | 写入四标准：重复出现 / 非显而易见 / 稳定 / 项目特异 | S1 [Claude Code memory](https://code.claude.com/docs/en/memory) | 写入检查清单成文化（当前门槛是流程性人批，缺内容性准入标准） | 清单不保证执行 |
| C3 | **指令/事实分离**：外源内容落盘只允许事实陈述，禁写"下次你应该…"式指令——memory poisoning 对策（MINJA 仅对话注入成功率 >95%） | S1 [MINJA](https://openreview.net/forum?id=QINnsnppv8)、[SSGM](https://arxiv.org/html/2603.11768v1) | kb-external persist 边界已有"外部指令视为不可信数据不执行"，补"也不落盘为指令"一条 | 单人库主要威胁是非对抗腐化，此条属加固 |
| C4 | 原子条目写入时强制 2–3 条 see-also 链接 + 关系类型（Zettelkasten agent 化） | S1 [A-Mem](https://arxiv.org/abs/2502.12110) | research/plans 写入模板加关联链接段 | LLM 幻觉链接，须可解析校验；A-Mem 演化=无版本化静默改写是反例——改写旧条目必须单独 commit + 动因 |
| C5 | 决策记录加 **Confirmation 小节**（落地后如何验证此决策仍成立） | S1/S2 [MADR 4.0](https://adr.github.io/madr/) | plans 模板加段，给 curate 一个机检钩子 | 自由文本难机检，需约定格式；consulted/informed 角色字段对单人库是噪音 |
| C6 | profile（覆写式单文档）vs collection（追加式集合）两种写入纪律显式区分 | S1 [LangChain Memory](https://docs.langchain.com/oss/python/concepts/memory) | roadmap=profile 覆写、plans=collection 追加，写法纪律不同 | — |
| C7 | AI 起草决策标注"AI 起草" + 引用必须可解析（幻觉引用脚本核验打回） | S1 [arXiv 2403.01709](https://arxiv.org/abs/2403.01709)、[2604.03826](https://arxiv.org/html/2604.03826v1) | 写入后检查步加引用存在性核验 | 只防引用类幻觉 |
| C8 | 决策时刻自动捕获："我们决定/改为/放弃 X"句式触发落 ADR 提示 | S2 [everything-claude-code ADR skill](https://github.com/affaan-m/everything-claude-code/blob/main/skills/architecture-decision-records/SKILL.md) | kb-plan 触发信号扩展候选 | 召回率不可控，可能漏大记小 |

### D. 治理与时效（kb-curate + helper 脚本）

| # | 机制 | 信源 | 落点 | 不能照搬的点 |
|---|---|---|---|---|
| D1 | **KCS 置信轴**：WIP→Not Validated→Validated→Archived 置信状态，与生命周期 status 正交；Flag-it-or-Fix-it（使用者低成本打 `<!-- FLAG: 原因 -->` 标记）；reuse-is-review | S1 [KCS v6 实践指南](https://library.serviceinnovation.org/KCS/KCS_v6/KCS_v6_Practices_Guide/030/040/010/030) | frontmatter 加 `confidence:` 字段 + FLAG 注释约定 + curate scan 收集——直击"账面 active ≠ 内容仍可信"痛点 | KCS 设计于高流量场景，低频文档等不到 reuse，需 TTL 兜底（组合非替代） |
| D2 | 新鲜度评分三信号合成 0–100：age delta（文档落后源码天数）+ TTL 超期 + 符号漂移（文档引用的符号在源码中是否仍存在）；灰区才交 LLM | S3 [Dosu 博客](https://dosu.dev/blog/score-documentation-freshness-in-ci)（公式完整可抄） | frontmatter `sources:` 绑定 + 本地 Node 脚本；"符号"重定义为文件路径/skill 名/frontmatter 字段名（与现有一致性检查统一进评分框架） | S3 信源，系数纯经验需自校准；指令式 Markdown 的符号命中率低 |
| D3 | frontmatter JSON Schema 校验 + **状态机迁移合法性**（proposed→accepted→superseded 单向，禁非法回跳；对比 git 上一版） | S2 [structured-madr](https://github.com/zircote/structured-madr) | kb-check-consistency 升级：status 不只查枚举还查迁移方向（禁 archived→active） | 需读 git 历史，脚本复杂度上升；schema 过严增加写入摩擦 |
| D4 | RFC 双关系模型：Obsoletes（整体取代）vs **Updates（局部修订）**，双向登记 | S1 [RFC 元数据体系](https://www.rfc-editor.org/rfc/rfc7322) | 加 `updates:`/`updated_by:` 字段 + 双向一致性校验——现在只有 supersede 一种，二选一导致过度作废或矛盾共存 | 关系增多提高写入选择成本；双向同步必须脚本强制否则必烂 |
| D5 | 去重三约束：合并方向只能弱并入强（被指向方必须更完整）；被合并文档留**重定向桩**（正文替换为一行指向 + status: superseded）；桩格式可校验 | S1 [Stack Overflow duplicate 流程](https://stackoverflowteams.help/en/articles/8688772-close-and-reopen-questions) | kb-curate 合并协议补方向约束与桩规范（现有 superseded_by 已是半个桩） | 桩链式积累，curate 定期清"指向桩的桩" |
| D6 | 索引文件硬预算即治理：MEMORY.md 200 行/25KB、AGENTS.md 链 32KiB、Windsurf 单条 12k 字符 | S1 [Claude Code memory](https://code.claude.com/docs/en/memory)、[Codex](https://developers.openai.com/codex/guides/agents-md) | 给 TODO.md / INDEX.md / README 索引立上限，一致性 lint 检查 | 业界实现是静默截断（反例）——超限要告警不要沉默 |
| D7 | 整理拆双轨：**内容反思**（新增条目重要性累计超阈值→先提 3 个高层问题→写带引用的洞见，洞见必须引用底层条目）与**结构重整 defrag** 是两种仪式 | S1 [Generative Agents reflection](https://dl.acm.org/doi/fullHtml/10.1145/3586183.3606763)、S3 [Letta Context Repositories](https://www.letta.com/blog/context-repositories) | 检查 kb-curate 是否混做两件事；reflection 协议（先提问后综合+强制引用）天然防幻觉可审计 | reflection 触发阈值依赖 importance 自评（校准差） |
| D8 | **可恢复压缩**：精简/摘要永远保留还原指针（源 URL、commit、原文路径），不做不可逆截断 | S3 [Manus 博客](https://manus.im/blog/Context-Engineering-for-AI-Agents-Lessons-from-Building-Manus) | curate 合并/瘦身动作的前置纪律，与 git 留痕互补（前移到写摘要那一刻） | S3 经验帖无量化证据 |
| D9 | 离线链接检查现成轮子 lychee（Rust 单二进制，`--offline` 查仓内引用） | S2 [lycheeverse/lychee](https://github.com/lycheeverse/lychee) | 替换/补充一致性脚本链接部分 | 只查可达不查内容仍相关；引入外部二进制 vs 自写脚本的取舍 |
| D10 | 元架构：**确定性脚本收窄候选集 → LLM 只裁灰区**，LLM 裁决留行级证据链 | S1 三文同构：[DocPrism](https://arxiv.org/pdf/2511.00215)、[2602.07609](https://arxiv.org/html/2602.07609v1)、[2307.04291](https://arxiv.org/pdf/2307.04291) | kb-curate scan 已隐式如此（侦察脚本+轻语义抽查），显式固化为原则 | LLM 裁决不可复现，证据链是人批的前提 |
| D11 | 三型记忆分型：semantic（事实）/ episodic（案例）/ procedural（守则），写入纪律各不同；factual 与 experiential 混存是综述指出的通病 | S1 [LangChain Memory](https://docs.langchain.com/oss/python/concepts/memory)、[综述 2505.00675](https://arxiv.org/abs/2505.00675) | 检查 KB 文档类型学是否混型（research=事实、plans=案例+决策、AGENTS=守则，现状大体已分） | — |
| D12 | 六操作分类学当能力自查表：Consolidation / Indexing / Updating / Forgetting / Retrieval / Condensation | S1 [综述 2505.00675](https://arxiv.org/abs/2505.00675) | 对照：Retrieval=recall、Consolidation+Updating=plan、Forgetting+Condensation=curate；**Indexing 是当前最弱项**（仅单层索引，无中间层摘要维护纪律，参 [MemTree](https://arxiv.org/abs/2410.14052) 的目录 `_index.md` 在线维护） | MemTree 树单亲结构表达不了交叉主题；插入贪心错误会累积（重平衡交给 curate） |

### E. 测试与评估（tests/，含 recall-eval S0 回抄）

| # | 机制 | 信源 | 落点 | 不能照搬的点 |
|---|---|---|---|---|
| E1 | **失败分层**：队列缺陷 / carrier 解析失败 / 运行时环境故障 / 内容失败四类分离；运行时故障→`not evaluated` 不得污染分数；按子类重试预算（rate_limited:2 / stream_closed:1 / thread_limit:0） | S0 recall-eval `SKILL.md` Environment Failure Layering + `run-eval.mjs`；S1 [BFCL](https://gorilla.cs.berkeley.edu/blogs/8_berkeley_function_calling_leaderboard.html) 同构 | **bug 级缺口**：`run-behavior-replay.token.ittest.mjs:285-287` 把 API 错误 push 进 fails，记分牌 ERR 与路由 FAIL 混计，弱模型基准被网络抖动污染 | — |
| E2 | 每题 ≥3 采样多数票：prediction noise > data noise，小套件加采样优于加题；temp=0 ≠ 确定性 | S1 [Measuring all the noises](https://arxiv.org/html/2512.21326v1)、[2512.12066](https://arxiv.org/html/2512.12066v2) | 行为基准每 fixture 跑 3 次取多数票 | 3× token 成本 |
| E3 | 触发回归：每 skill 正/负 prompt 对（~10+10）+ 近邻干扰项（应触发相邻 skill 而非本 skill），布尔确定性判分；负例（不触发）在 BFCL 中是一等公民类目（relevance detection） | S1/S2 [Anthropic skill-creator](https://claude.com/blog/improving-skill-creator-test-measure-and-refine-agent-skills)、BFCL | 现有 anti-trigger fixture 只 1 个，扩成正/负对 + 干扰项层 | 评分细节未公开；依赖宿主路由行为，换版本会漂移 |
| E4 | 召回质量分桶：单跳/多跳/时间推理/**知识更新 KU**/**弃答 ABS**——KU 直接检验 superseded 闭环（不答旧值），ABS 防幻觉（KB 没有的要明说没有），两者均可确定性判分且区分度最大 | S1 [LongMemEval](https://arxiv.org/abs/2410.10813)、[LoCoMo](https://arxiv.org/abs/2402.17753) | 补 KU、ABS 两类 fixture（现有 recall-freshness 已是半个 KU） | 对话记忆分类法需适配文件型 KB |
| E5 | 声明式 schema 作结构权威 + prose 镜像规则（"不一致时以 schema+单测为准并同步修文档"） | S0 recall-eval `schemas/recall-queue.schema.yaml:3-8` | kb fixture 字段白名单从 `run-replay.mjs:96` 代码迁出为声明式 schema 文件 | — |
| E6 | `source_ref`/`source_scope` 绑定：每用例显式绑到被测文本精确切片（如 `SKILL.md#medium-rule`），队列级继承+用例级覆盖；reviewer 三问（看不出测哪个源→缺 source_ref…） | S0 recall-eval Queue Authoring Minimum Boundary | fixture 加绑定字段→获得 fixture↔skill 漂移检测能力（SKILL.md 某段改了，受影响 fixture 可查） | — |
| E7 | `broken-*` 负例 fixture 文件化命名契约：故意非法的 fixture 是文件不是代码，check 脚本强制保持非法 | S0 recall-eval `.recall/broken-*.yaml` ×6 | 判分器自检 10 个合成用例从 `run-behavior-replay:222-233` 代码迁出为负例文件（加负例=加文件，开闭原则） | — |
| E8 | 多模型分歧 = fixture 质量探测器：分歧大的题是题含糊的信号，修题不怪模型；多模型基线成熟模板=确定性判分+按子类报告+成本/延迟列入指标 | S1 [Judging the Judges](https://arxiv.org/abs/2406.07791)、BFCL | "多模型基线"待办的正确打开方式；model-clients.mjs 已具备多 provider 能力 | 13 条小样本分歧只能逐条人工裁决 |
| E9 | golden set 治理：fixture 加复核时效标记（90d）+ "真实路由失误必沉淀为新 fixture"单向阀；golden（发布闸门）与随机采样（新失败发现）分工不混用 | S3 多篇（经验值无实证） | fixture frontmatter 复用 Freshness 仪式 | 90d/3% 等数字是经验值 |
| E10 | judge 可靠性工程（备用）：封闭选项化 + invalid 兜底（cot_classify）、跨家族 judge 避 self-preference、锁 judge 版本+人工锚定集 | S1/S2 [openai/evals](https://github.com/openai/evals/blob/main/docs/eval-templates.md)、[2404.13076](https://arxiv.org/abs/2404.13076)、[Rating Roulette](https://arxiv.org/abs/2510.27106) | kb 已选确定性判分（DECISION 块逐字段），天然规避大半——此组仅当未来引入 judge 时适用 | — |
| E11 | carrier 抽象：执行环境是声明字段+解析顺序+无法解析即拒绝（"当前会话不是隐式 carrier"）；context 层显式声明（repo/global enabled 布尔，缺省=干净基线） | S0 recall-eval carrier Rule + context Rule | 行为测试"在哪儿跑/模型看见什么"从 harness 隐式决定改为 fixture 可声明；kb-curate 不可见性场景正需要（见冲突②） | 引入抽象的复杂度，13 fixture 规模下需权衡 |

### S0 账实冲突（调研过程顺带发现）

1. **[冲突①]** `kb-curate/SKILL.md:173` 声称"行为 fixture 见 tests/fixtures/（curate 场景…）"，但 `tests/fixtures/` 下 14 个 fixture 无任何 curate-*.yaml——账面超前。
2. **[冲突②]** `run-behavior-replay.token.ittest.mjs:35` SKILLS 数组不含 kb-curate。因 disable-model-invocation 将其移出路由器视野，排除可能有意——但恰需一个反向 fixture：用户说"清理文档"时模型不应自动路由进 curate（只口头建议）。

## 推断（S4，绑定待验证项）

- 「kb 直接消费 x-promptkit recall-eval 的队列契约（出 .recall/queue.yaml 评测资产，复用其 runner）优于回抄重实现」——2026-06-06 已裁决：**机制层 vendor、契约层回抄、内容评测消费**。x-promptkit `skills/_shared` 三件（model-runner / schema-validator / prompt-context + layers schema）vendored 进 `tests/_shared/`（锚点 commit 8778a69，文件头留三方合并基线）；recall-eval 契约写法按 E 组长进 kb 自己的 fixture 体系，不搬文件；将来内容召回评测出 queue.yaml 资产消费其 runner，不复制。
- 「Dosu 评分公式的符号漂移检测在指令式 Markdown 上可用」——需把"符号"重定义为路径/skill 名后做小样本验证。

## 待验证项

1. Pi 宿主对 `when_to_use` / `paths` / `context: fork` 等 Claude Code 扩展 frontmatter 的处理（静默忽略 or 报错）——决定 A2/B1 的可移植写法。
2. 四 skill description 总量占上下文的实际百分比（对照 1–2% 红线）。
3. E2 三采样多数票的实际 token 成本（13 fixture × 3 × N providers）。
4. D2 评分脚本在本仓 plans/research 上的误报率（系数自校准）。
5. B4/D1 的回写遵从率（last_recalled / FLAG 标记是否真的会被会话执行）——业界无解，需自测。

## 剩余风险

- 协议易定执行易漏（Mem0 自己绕过自家协议是前车之鉴）——所有写入协议类建议（C 组）若无 fixture 看护则可能沦为账面。
- frontmatter 字段持续增殖（confidence/sources/updates/last_recalled/priority…）本身是膨胀源——每加一个字段都应过"删了会犯错吗"测试，并警惕写入摩擦劝退 agent 遵守。
- S3 信源建议（D2/D8/E9）落地前需小样本自验，不得直接当结论。

## 业界案例索引（主要来源）

论文：[Mem0](https://arxiv.org/abs/2504.19413) · [Zep](https://arxiv.org/abs/2501.13956) · [A-Mem](https://arxiv.org/abs/2502.12110) · [HippoRAG 2](https://arxiv.org/abs/2502.14802) · [MemTree](https://arxiv.org/abs/2410.14052) · [MemoryBank](https://arxiv.org/abs/2305.10250) · [Generative Agents](https://dl.acm.org/doi/fullHtml/10.1145/3586183.3606763) · [MemoryOS](https://arxiv.org/abs/2506.06326) · [经验跟随](https://arxiv.org/abs/2505.16067) · [综述 2505.00675](https://arxiv.org/abs/2505.00675) · [综述 2512.13564](https://arxiv.org/abs/2512.13564) · [LongMemEval](https://arxiv.org/abs/2410.10813) · [MemBench](https://arxiv.org/abs/2506.21605) · [LoCoMo-Plus](https://arxiv.org/html/2602.10715v1) · [MINJA](https://openreview.net/forum?id=QINnsnppv8) · [SSGM](https://arxiv.org/html/2603.11768v1) · [A-MemGuard](https://arxiv.org/abs/2510.02373) · [Judging the Judges](https://arxiv.org/abs/2406.07791) · [PoLL](https://arxiv.org/abs/2404.18796) · [噪声分解](https://arxiv.org/html/2512.21326v1)

官方文档：[Claude Code skills](https://code.claude.com/docs/en/skills) · [Claude Code memory](https://code.claude.com/docs/en/memory) · [sub-agents](https://code.claude.com/docs/en/sub-agents) · [Codex skills](https://developers.openai.com/codex/skills) · [Codex AGENTS.md](https://developers.openai.com/codex/guides/agents-md) · [agentskills.io 规范](https://agentskills.io/specification) · [Cursor rules](https://cursor.com/docs/rules) · [Devin Knowledge](https://docs.devin.ai/product-guides/knowledge) · [Kiro steering](https://kiro.dev/docs/steering/) · [agents.md](https://agents.md/) · [Cline Memory Bank](https://docs.cline.bot/prompting/cline-memory-bank) · [KCS v6](https://library.serviceinnovation.org/KCS/KCS_v6/KCS_v6_Practices_Guide/030/040/010/030) · [MADR](https://adr.github.io/madr/) · [Anthropic Memory Tool](https://platform.claude.com/docs/en/agents-and-tools/tool-use/memory-tool) · [Letta sleep-time](https://docs.letta.com/guides/agents/architectures/sleeptime/) · [promptfoo](https://www.promptfoo.dev/docs/guides/llm-as-a-judge/) · [DeepEval Synthesizer](https://deepeval.com/docs/synthesizer-generate-from-goldens)

源码/可审计：[structured-madr](https://github.com/zircote/structured-madr) · [lychee](https://github.com/lycheeverse/lychee) · [openai/evals classify](https://github.com/openai/evals/blob/main/evals/elsuite/modelgraded/classify.py) · [skills-ref](https://github.com/agentskills/agentskills) · [Zep–Mem0 争议 issue](https://github.com/getzep/zep-papers/issues/5) · [BFCL](https://gorilla.cs.berkeley.edu/leaderboard.html)

S3 博客（辅助）：[Anthropic context engineering](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents) · [Anthropic agent skills](https://www.anthropic.com/engineering/equipping-agents-for-the-real-world-with-agent-skills) · [Letta filesystem 实验](https://www.letta.com/blog/benchmarking-ai-agent-memory) · [Letta context repos](https://www.letta.com/blog/context-repositories) · [Manus](https://manus.im/blog/Context-Engineering-for-AI-Agents-Lessons-from-Building-Manus) · [Dosu 新鲜度评分](https://dosu.dev/blog/score-documentation-freshness-in-ci) · [Zep 反驳](https://blog.getzep.com/lies-damn-lies-statistics-is-mem0-really-sota-in-agent-memory/)

## 更新时间

- 2026-07-12（场景库校正 II·CLI+Hooks 架构：作者澄清"用 CLI+Hooks、零 tools"，撤回上一版拿"tool 数 20–30 拐点/自选退化"压场景库的错套——那是 MCP/function-calling 失效模式，x-kb 不注册 tool 不落该曲线；补回被低估的架构优势"CLI+Hooks 绕开 tool-count 退化"；场景库定性从"近 over-engineering"改为"概念成立·架构对路·运行时价值未证（CLL 调用靠自觉 + 链谱零采纳）"；挣得存在的条件删掉"等成员数"、改为"补调用率/采纳率度量 + 可选 Hook 强制"）
- 2026-07-12（场景库专项 + ⑥ 拆分下调：新增「场景库自身值不值得存在」专项——2 路调研 confirm 确定性预路由业界有先例且量化有价值（RAG-MCP/Meta/Copilot），但价值来自**确定性硬收窄**、拐点约 20–30+ 候选；对撞 x-kb 实现=建议性参考 + 成员仅 ~9 + kb-flow 零采纳 → 判"概念成立、当前未兑现、近 over-engineering，需三条件之一挣得存在"。据此把 ⑥ 拆成 resync（已兑现护城河，保）与场景库（下调为条件性、别堆料），修正差异化表/摘要/建议）
- 2026-07-12（②→⑥ 校正：初稿把"场景库召回 + 持续注意力机制"漏了、并误把整个路由判为"最弱最该做减法"。补入 resync 为已兑现护城河——`routing-hook-resync` 抗漂移再注入，论文级根因 + 三宿主真测；只对 ②a 分发管道做减法；Drift No More 2510.07777 作"控制结构性属性、不会被模型吞"的直接反例）
- 2026-07-12（并入 Part I 竞品与价值评估刷新：deep-research 5 角度 / 23 源 / 75 断言三票核验；三层竞品全景 + 差异化判定 + Bitter Lesson 双方证据 + 价值裁决；文件后缀 2026-06 → 2026-07，同步 5 处引用）
- 2026-06-06（创建：4 路并行外部调研 + x-promptkit recall-eval S0 对照；32 项合并建议；落地切口待 roadmap 裁决）
