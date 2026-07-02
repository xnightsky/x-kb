# 路由拓扑动态化调研：MD 路由 → 拓扑数据 + CLI + per-repo 链模板

## 调研问题

把 kb-routing 的 MD 路由（决策表 + 成员清单 + 三层拓扑 + 链谱）彻底动态化为拓扑/结构化数据 + CLI，让每个业务 repo 基于共享拓扑组装自有链路模板、按「场景特征」自动命中链路——这个玩法业界成熟吗？有哪些技法？

调研方式：deep-research 工作流（6 角度并行检索 → 28 源抓取 → 130 条候选断言 → 25 条送三票对抗核验 → 19 确认 / 6 驳倒）。核验通过的断言标 ✅，未送核验的抓取素材标注原文引语。上一轮业界对标（[industry-refresh-2026-06.md](industry-refresh-2026-06.md)）聚焦记忆/写入/治理，未覆盖本方向，本文是其补集。

## 结论摘要

**成熟度评级：组件级成熟、组合级前沿——没有现成整机可抄，但每个零件都有生产级或论文级先例。**

1. **「场景特征 → 链路」的规则化路由有 2026 年论文级背书**：WWW'26 接收的 rule-driven routing 框架实证了「查询类型与检索路径的对齐存在稳定规律，可用系统性规则捕捉」，且规则路由在准确率上持续优于学习型路由基线（[arXiv 2510.02388](https://arxiv.org/pdf/2510.02388) ✅）。这几乎就是你想做的事的 RAG 版。
2. **业界主流图编排框架全部是 graph-as-code，不是 graph-as-data**：LangGraph、pydantic-graph 的拓扑都嵌在代码里（函数/类型注解），只支持单向导出 Mermaid，不支持从数据编译回执行（✅ 多条）。你要做的「拓扑作为独立数据真相源」在框架界反而是空档——既是机会也是警示。
3. **MD ↔ 结构化的业界共识是「分层共存」而非「编译转换」**：YAML 管编排结构、Markdown 管指令内容（SKILL.md 的 frontmatter+正文即此模式 ✅）；AGENTS.md 60k+ 仓库采用且刻意无 schema（✅）占极简端，GitHub Actions reusable workflows 占强结构端。不要把 MD 全部编译掉。
4. **per-repo 分层继承先例三家收敛**：ESLint flat config extends、GitHub Actions reusable workflows、Claude Code settings 四层作用域——且后者显式区分「标量覆盖 vs 数组合并」两种语义并提供治理锁。直接可抄。
5. **反面证据充分**：Anthropic「最简方案 + right altitude」原则、模型越强越应少预定义结构、声明式 DSL 有 2-3× 调用开销、n8n 静态 IF/Switch 处理复杂分支是反面教材。v2 的结构化对象应该是**枚举性内容**（成员、边、链谱、闸门），不是**判断性内容**（何时再入、如何取舍）——后者正是 v1 留白原则的领地，动不得。

## 一、成熟度定位：谁在做类似的事

| 玩法组件 | 成熟度 | 代表 |
| --- | --- | --- |
| 规则/决策表路由（特征→路径） | ★★★ 生产级+论文背书 | OPA（CNCF 毕业、Netflix/Pinterest 40 万 QPS）、rule-driven RAG routing（WWW'26） |
| 声明式链模板 + 分层继承 | ★★★ 生产级 | ESLint extends、GH Actions reusable workflows、Claude Code settings |
| embedding 语义路由 | ★★☆ 成熟但校准成本高 | semantic-router（3.7k stars、94 releases、活跃至 2026-05）、vLLM Semantic Router |
| LLM 分类器路由 | ★★☆ 成熟（模型选择场景） | RouteLLM（省 85% 成本保 95% 性能 ✅）、Adaptive-RAG（NAACL 2024） |
| 拓扑序列化为独立数据 + 编译回执行 | ★☆☆ 空档 | 主流框架均 graph-as-code；Vellum 的 UI↔code 双向同步是孤例 |
| MD ↔ 结构化数据双向转换 | ★☆☆ 无先例 | 业界选择「分层共存」（hybrid）绕过了这个问题 |

最接近你整机形态的两个东西：

- **rule-driven routing 框架**（[2510.02388](https://arxiv.org/pdf/2510.02388) ✅）：路由 agent 按显式规则给候选路径打分选路 + 「规则制定专家 agent」依 QA 反馈持续修订规则集 + 路径级元缓存（语义相似查询复用历史路由决策）。三件套 = 规则引擎 + LLM 改写规则 + embedding 缓存的混合，实验显示准确率持续优于静态策略与学习型路由。
- **vLLM Semantic Router 的 rule pack**：路由规则以「类别 + 8–15 条语义锚点」的声明式数据包分发，阈值按模型校准，失败模式与修复手法有官方 playbook（详见第三节）。

## 二、技法盘点

### 2.1 语义/意图路由：三条路线与生产级级联

- **embedding 路由**（semantic-router）：路由规则 = 「route 名 + 示例语句（utterances）」声明式定义，向量相似度匹配，主打比 LLM 路由快（✅ 两条）。
- **LLM 分类器路由**（RouteLLM）：用偏好数据训练轻量路由器在强/弱模型间选择（✅）；路由器有跨模型对迁移能力。Adaptive-RAG 用小型前置分类器按查询复杂度在「无检索/单步/多步」三档间路由（NAACL 2024，注：该表述在核验中 1-2 存疑，按论文摘要原文为准）。
- **规则路由**：见 2.4。

**生产级形态是两阶段级联**（[sureprompts](https://sureprompts.com/blog/semantic-router-implementation)，S3 博客）：Stage 1 embedding 快路径（阈值 + margin 双检，任一不过即 fallback）→ Stage 2 LLM 兜底（带路由定义 + top-K 分数提示）。LLM 路由的成本可量化：每查询多 500–1500ms 延迟 + 数百 token，只为决定加载哪个 prompt stack。

**对 x-kb 的判断**：9 个成员、13 个场景的规模，embedding 路由的校准成本（标注 100–200 条 held-out 查询集调阈值、每换 embedding 模型重校准）高于收益。你现在的「MD 决策表 + AI 判断」本质上已经是「规则快路径 + LLM 兜底」级联——v2 要做的是把规则那一半变成数据，而不是引入向量。

### 2.2 图编排框架：拓扑声明与可序列化性

| 框架 | 拓扑声明方式 | 可序列化性 |
| --- | --- | --- |
| LangGraph | Python builder（add_node/add_edge），nodes/edges 存为结构化对象属性（dict/set ✅），但节点和边本质是函数（✅） | 条件路由 = Python 路由函数，仅「返回值→下一节点」映射可用 dict 表达（✅）；可视化 Mermaid/PNG 单向导出，无原生 JSON/YAML 反向编译 |
| pydantic-graph | 节点 run() 的返回类型注解即边定义（graph-as-code ✅ 两条） | 单向导出 Mermaid（✅）；**声明的拓扑同时是运行时契约**——返回类型在运行时强制校验，节点行为偏离声明立即报错 |
| CrewAI Flows | @start/@listen/@router 装饰器，事件驱动的确定性编排层，叠在自由委派之上 | — |
| Mastra | Agent Networks：LLM router 动态决定哪个 agent 接手，免手写路由逻辑 | — |
| Vellum | 可视化图 ↔ Python 代码**双向同步**（编辑任一侧传播到另一侧） | 「图作为单一真相源」的唯一商业先例 |
| n8n | 画布 + 静态 IF/Switch 节点 | 复杂运行时分支下画布成为负担（反面教材） |

三条可直接借用的机制：LangGraph 的 **Command 原语**（状态更新 + 路由决策合并为节点单一返回值——kb-flow 的 `next --result` 已隐式如此）；LangGraph 拓扑可版本化演进（对有持久化状态的线程改拓扑，仅暂停中的线程禁止删/改名节点）；pydantic-graph 的**声明即契约**（拓扑数据不只描述、还校验运行时行为——这是「拓扑作为单一真相源」最有力的实现范式，对应到 x-kb 就是宣告行 vs 声明拓扑的对账）。

### 2.3 声明式工作流 DSL 与 agent manifest：MD↔YAML 光谱

- **极简端 AGENTS.md**：60k+ 非 fork 仓库采用、Linux Foundation 旗下 Agentic AI Foundation 治理、20+ 工具支持（✅）；**刻意无 schema、无必填字段**（✅）。OpenAI 自家仓库 88 个 AGENTS.md 嵌套使用。⚠️ 注意：「就近优先=最高优先级」的嵌套语义在核验中被 3-0 驳倒——**嵌套 MD 的优先级语义并无跨工具标准**，per-repo 继承的合并语义必须自己显式定义。
- **强结构端 GitHub Actions reusable workflows**：纯 YAML、job 级引用、**最多十层嵌套且禁止环**、inputs 强类型（boolean/number/string）、secrets 多跳不隐式透传（A→B→C 每跳显式声明）、建议按 commit SHA 引用保证版本确定性。这组约束几乎就是链路拓扑 schema 的现成设计清单。
- **中间形态 SKILL.md**：YAML frontmatter（name/description 必填，启动时预载入系统提示词）+ MD 正文 + 按需引用的捆绑文件 = 三层渐进披露（✅ 两条）；可捆绑确定性脚本，Claude 不载入上下文直接执行（✅）；2025-12 已发布为开放标准 agentskills.io。
- **社区经验法则**（Microsoft Q&A，S3）：「Markdown 用于沟通，YAML 用于 agent 与工作流的协调」；生产系统普遍 hybrid——YAML 管结构与编排，MD 管字段内的指令内容；纯 MD 随规模增长在强制结构、段落边界、可靠解析三方面吃亏。
- **DSPy / 声明式 Prompt DSL**（emergentmind，S2）：把 prompt 当可编程可优化活动有大幅实测收益（案例：13.1%→52.3%），但 grammar-constrained generation 最多带来 2–3× API 调用开销，且结构化约束不消除模型能力上限。

### 2.4 规则引擎/决策表路线

OPA 的三输入决策模型：**Input(JSON) + Policy(Rego) + Data(JSON) = Decision**，策略决策与执行彻底解耦。CodiLime 生产案例（40+ MCP 工具、多租户 ABAC）最有启发的一点：**规则集保持稳定，复杂度全部推入数据文件**——最终 30 行 Rego 管全部授权。映射到 x-kb：路由决策表应该拆成「小而稳的匹配规则」+「可增长的场景特征数据」两层，新增场景 = 加数据行，不改规则逻辑。

## 三、「场景特征 → 链路」匹配的具体技法

**特征定义**（业界四类，x-kb 均已有雏形）：

1. 信号词/关键词（[routing-implementation.md](routing-implementation.md) 的 13 场景信号词表——直接可编译成规则数据）
2. 文件路径/glob（Cursor rules、Copilot applyTo、Claude Code skills 的 `paths`——上轮调研 A1 条）
3. repo 元数据（`.kb-manifest.yaml` 的硬开关与档位——已有）
4. 会话状态（同 session 已召回、纯输出阶段——L0 短路判据已有）

**匹配机制取舍**：

| 机制 | 优点 | 失败模式 |
| --- | --- | --- |
| 规则优先级（确定性） | 可审计、可回归测试、零延迟；WWW'26 实证准确率优于学习型基线（✅） | recall 差——信号词覆盖不到的表述漏掉 |
| embedding 相似度 | 泛化到未见表述 | 阈值不可跨模型迁移（0.10 vs 0.70 量级差）；良性输入漂移到敏感锚点（假阳性，修复靠加「负空间锚点」而非黑名单）；utterances 过时；多意图查询被单一路由吞掉；质心平均误判 |
| LLM 分类器 | 最强泛化 | 500–1500ms + 数百 token/次；黑箱不可控（2510.02388 对学习型路由的批评 ✅ 同源） |
| **混合级联（推荐）** | 规则快路径 + LLM 兜底，兼得审计性与泛化 | 需要维护两层的一致性 |

**规则可进化**：rule-making expert agent 依 QA 反馈修订规则集（✅）——对应 x-kb 已有的「真实路由失误必沉淀为新 fixture」单向阀（上轮 E9），v2 可加一步：失误 fixture 积累后生成规则修订建议，人批后改拓扑数据。

## 四、per-repo 组装自有链路的先例

三家收敛的分层继承模式，合并语义各有精化：

- **ESLint flat config**：`extends` 数组元素可以是预设名/配置对象/配置数组（多粒度复用）；extends 之后声明的本地配置覆盖被继承值；多配置对象命中同一文件时级联合并、后者胜；**部分字段是 merge 而非 replace**（如 globals）；配置文件本身是可执行数据结构，可动态生成。
- **GitHub Actions**：见 2.3——嵌套上限、无环、强类型接口、显式状态传播。
- **Claude Code settings**：四层作用域（Managed > Local > Project > User）；**标量覆盖式 vs 数组拼接去重式两种合并语义显式区分**；`strictPluginOnlyCustomization` 治理锁——上层可禁止下层覆盖特定面。

对 x-kb 的直接映射：共享拓扑（skill 包内）+ repo 级 `.kb-manifest.yaml` extends 共享拓扑 + 本地链模板覆写。**必须显式定义**：哪些字段覆盖（默认深度、档位）、哪些合并（链谱追加、成员扩展）、哪些锁死不可覆盖（人批闸门 ✋——类比治理锁；这与 v1「人批闸门与调用方式无关」的边界一致）。

## 五、坑与反面证据

1. **Anthropic workflow vs agent 光谱**（[building-effective-agents](https://www.anthropic.com/research/building-effective-agents)）：workflow = 预定义代码路径编排；agent = LLM 动态自主指挥。官方立场：**找最简单的可行方案，仅在必要时加复杂度**；Routing 模式适用于「类别清晰可枚举」的任务；框架引入的抽象层掩盖 prompt、诱导过度工程，建议先直接手写。
2. **Right altitude 原则**（[context engineering](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)）：指令要「具体到能引导行为，灵活到留出强启发式空间」——过度 if-else 硬编码脆弱、维护成本飙升；过于模糊失去引导力。**模型越强，越应让其自主导航，而非用更多预定义拓扑约束**。Claude Code 自身就是 hybrid：CLAUDE.md 静态注入 + glob/grep 运行时按需检索。
3. **过度结构化伤召回**：HippoRAG 2 论文级警示（上轮 B3 已沉淀）；2510.02388 补充：无差别合并多个检索源引入噪声与成本、无一致性收益（✅ 同源）——链路要按场景选择性组装，不要全量拼接。
4. **声明式 DSL 的隐藏成本**：解析健壮性、schema 遵从、幻觉处理都要额外工程；grammar 约束最多 2–3× 调用开销。
5. **双真相源漂移是最大工程风险**：GH Actions 没有这个问题（只有 YAML）；你要保留 MD 可读性，就必须选定单向关系（数据生成文档，或文档 frontmatter 即数据）+ 机检看护，绝不做双向自由编辑。Vellum 做双向同步是靠全托管平台，MD 世界没有这个条件。
6. **MD 留白优势会不会丢**：会，如果结构化错了对象。业界证据一致指向——**枚举性内容**（成员清单、边、链谱、闸门、信号词表）结构化收益高风险低；**判断性内容**（何时再入、要不要走 KB、链路怎么简化）结构化即脆化，这正是 right altitude 的「过度具体」端。v1 的留白原则（自由的是路径选择，不自由的是开关与留痕）在 v2 应原样保留。
7. **kb-flow 的「诚实的地板」依然存在**：CLI 把 goodwill 压到理论最小，不消除——拓扑数据化不改变「markdown-skill 世界无外部 runtime、pump 靠 AI 自发」这个前提。

## 六、v2 设计建议（映射到 x-kb 现状）

**推荐技术组合：topology.yaml（编排层真相源）+ SKILL.md（判断层散文）+ CLI（resolve/validate/render/flow）+ 规则级联匹配 + extends 继承。**

1. **真相源策略——「数据为源，文档为镜」单向**：新增 `topology.yaml`（或 manifest 扩展）承载：成员清单（含进入信号）、边与 handoff、链谱（≥2 跳模板）、L0 短路判据、场景特征规则（13 场景信号词表编译进来）、人批闸门标记。kb-routing SKILL.md 保留：宣告协议、留白原则、再入环哲学（判断性内容）。CLI validate 对账两者（成员增删必先改数据——现有 Boundaries「决策表是真相源」条款的机器化），接 kb-doctor routing 检查。
2. **CLI 子命令**（kb-flow 升级为其中一个动词）：
   - `resolve <features>` → 命中链路（规则级联：信号词/glob/manifest 档位/会话状态 → 无命中则输出「留白：交 AI 判断」而非强制兜底）
   - `validate` → 拓扑 schema、无环、嵌套深度上限（学 GH Actions 设硬上限）、成员存在性、闸门不可覆盖检查
   - `render` → 拓扑→Mermaid 单向导出（业界皆单向，勿做反向编译；三层拓扑图从手绘 ASCII 变成生成物，根治图与表漂移）
   - `flow start/next/amend/status/abort` → 原 kb-flow，链模板从 topology.yaml 链谱实例化
3. **拓扑即契约**：宣告行（`**[kb-*]** 信号 → 动作`）本就是机器可解析的决策留痕——CLI/doctor 可将会话宣告序列与声明拓扑对账（pydantic-graph 的 runtime enforcement 思路），fixture 回归照旧吃这份数据。
4. **per-repo 组装**：repo 的 `.kb-manifest.yaml` 加 `extends: <共享拓扑>` + 本地 `chains:` 覆写/追加；显式声明三种合并语义（覆盖/合并/锁死），闸门字段锁死。新场景 = repo 数据文件加行（OPA 式「复杂度进数据不进规则」）。
5. **匹配引擎分两层**：确定性规则是快路径（可回归测试、零成本），AI 自主判断是兜底与否决层（留白原则原样保留——AI 可改道，代价仍是宣告随行）。不上 embedding；若未来场景数上百再评估 semantic-router（彼时注意其四大失败模式与阈值校准成本）。
6. **规则进化环**：误路由 fixture 积累 → CLI 汇总 → 生成规则修订提案 → 人批 → 改 topology.yaml（rule-making agent 的人批版；与 curate propose✋execute✋ 同构）。
7. **分期**：先把决策表/成员清单/链谱编译成数据并让 doctor 对账（纯增益、零行为变化）→ 再上 CLI resolve/flow（替换 kb-flow）→ 最后做 per-repo extends（需要真实第二 repo 驱动，避免过早抽象）。

## 信源列表

**✅ 三票核验通过的主要来源**：[RouteLLM 论文](https://arxiv.org/abs/2406.18665) · [RouteLLM 博客](https://www.lmsys.org/blog/2024-07-01-routellm/) · [semantic-router](https://github.com/aurelio-labs/semantic-router) · [LangGraph Graph API](https://docs.langchain.com/oss/python/langgraph/graph-api) · [StateGraph 参考](https://reference.langchain.com/python/langgraph/graph/state/StateGraph) · [pydantic-graph](https://ai.pydantic.dev/graph/) · [agents.md](https://agents.md/) · [Anthropic Agent Skills](https://www.anthropic.com/engineering/equipping-agents-for-the-real-world-with-agent-skills) · [rule-driven routing (WWW'26)](https://arxiv.org/pdf/2510.02388)

**抓取素材（未逐条核验，强结论已注明）**：[Building Effective Agents](https://www.anthropic.com/research/building-effective-agents) · [Context Engineering](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents) · [Adaptive-RAG](https://aclanthology.org/2024.naacl-long.389/) · [GH Actions reuse](https://docs.github.com/en/actions/how-tos/reuse-automations/reuse-workflows) · [ESLint config](https://eslint.org/docs/latest/use/configure/configuration-files) · [ESLint shareable](https://eslint.org/docs/latest/extend/shareable-configs) · [Claude Code settings](https://code.claude.com/docs/en/settings) · [OPA for AI agents (CodiLime)](https://codilime.com/blog/why-use-open-policy-agent-for-your-ai-agents/) · [vLLM Semantic Router](https://vllm-semantic-router.com/docs/tutorials/signal/learned/embedding-design-principles/) · [semantic router 实现 (S3)](https://sureprompts.com/blog/semantic-router-implementation) · [YAML vs MD (Microsoft Q&A, S3)](https://learn.microsoft.com/en-us/answers/questions/5856865/when-should-we-choose-yaml-over-md-in-agent-workfl) · [Declarative Prompt DSLs](https://www.emergentmind.com/topics/declarative-prompt-dsls) · [框架对比 (Speakeasy, S3)](https://www.speakeasy.com/blog/ai-agent-framework-comparison) · [AGENTS.md 报道 (InfoQ)](https://www.infoq.com/news/2025/08/agents-md/)

**被核验驳倒、本文未采信**：RouteLLM 四路由器架构细节（0-3）、AGENTS.md 就近优先语义（0-3）、Adaptive-RAG 三策略表述（1-2，仅按论文摘要原文引用）、GH Actions workflow_call 类比表述（1-2，仅引机制事实）。

## 更新时间

- 2026-07-03（创建：deep-research 6 角度调研；v2 路由拓扑动态化方向的成熟度评级与设计建议）
