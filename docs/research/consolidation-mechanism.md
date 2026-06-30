# 记忆整理机制（consolidation）

## 调研问题

AI Agent 记忆系统的 consolidation（合并/去重/压缩/清理）机制：触发方式有哪几种、触发经济学如何、合并的失败模式是什么、自动派系统是否保留手动入口。调研日期 2026-06-05，所有引文 URL 均实际打开核验。

## 结论摘要

1. **四种触发模式，无一在主回答路径内做重整理**：步数触发（Letta sleeptime，默认每 5 步取模）、防抖延迟触发（LangMem ReflectionExecutor）、写入时触发（Mem0/Zep）、容量压力触发（MemGPT 两级阈值）。
2. **触发经济学只有定性结论，没有公开实测曲线**：官方仅有"过频昂贵且收益递减"；sleep-time compute 论文给出的判据是"查询可由上下文预测时预整理才划算"。
3. **学术证据指向不舒服的结论**：consolidation 的主要回报是成本/延迟（token -54%、延迟 -61%），精度上是净负项（-2.2 至 -3~8 分）；检索方法对精度的影响（20 分）远大于写策略（3-8 分）。
4. **安全机制业界共识：标记/失效，不删除**。Graphiti 设 `invalid_at`、MemGPT 用 recall storage 无损兜底、ChatGPT 用版本链+降级。删除仅用于合规。
5. **自动派系统的手动入口普遍残缺**：没有任何一家提供"对全量存量记忆按需重整"的一等公民 API——文档型 KB 的手动 curation 角色没有现成可抄，是业界空位。
6. **反方成立但有边界**：raw 存储+好检索 ≥ 昂贵写管线（LoCoMo 上）；反方证据只覆盖 QA 召回精度维度，不覆盖上下文窗口预算与容量压力场景。

## 业界案例详解

### Letta sleeptime agent（步数触发）

- 主 agent 每走 N 步（默认 5），sleeptime agent 作为组内独立后台 agent 被异步调用，反思原始上下文、提炼 "learned context" 写回共享 memory blocks。
- 官方警告："triggering the sleep-time agent too often can be expensive (due to high token usage) and has diminishing returns"（过频触发因高 token 用量而昂贵，且收益递减），建议间隔保持 5 或 10。
- 源码级触发逻辑（`letta/groups/sleeptime_multi_agent_v4.py`）：组级计数器取模——`turns_counter % sleeptime_agent_frequency == 0` 才派发后台任务；frequency 为 `None` 则每步触发。
- **手动入口**：存在隐藏 REST 端点 `POST /{agent_id}/messages/capture`（`include_in_schema=False`，未进 OpenAPI），但内部**仍走 counter 取模检查**——"手动"调用并不无条件触发。官方文档未记载任何手动触发方式。（注意：DeepWiki 对该仓的 AI 生成回答声称此路径绕过 counter，与源码不符，勿采信。）
- 社区帖建议用便宜模型跑 sleeptime（"Cheaper models handle this fine"），并告诫 "Don't over-consolidate - you lose granularity"（不要过度合并——会丢失颗粒度）。

### Sleep-time compute 论文（arXiv 2504.13171）

- 量化结果：同等准确率下 test-time 计算量减少约 5 倍（Stateful GSM-Symbolic / Stateful AIME）；扩大 sleep-time 计算量再提升准确率最多 +13% / +18%；同一 context 下 10 查询时单查询平均成本降 2.5 倍。
- **适用边界（对触发经济学最重要）**："sleep-time compute is most effective in settings where the query is more predictable from the context"——上下文与未来查询相关性越强，预整理预算越划算；查询不可预测时收益递减。

### MemGPT（容量压力触发，arXiv 2310.08560）

第三种触发模式的原型，两级阈值：

1. **Warning threshold（如 70% 上下文窗口）**：插入"memory pressure"系统警告，给 agent 自救窗口——自主调用函数把 FIFO 队列中重要信息存入 working context 或归档存储。
2. **Flush threshold（100%）**：驱逐一批消息（如上下文窗口的 50%），用已有递归摘要+被驱逐消息生成新递归摘要，固定放在队首。
3. **无损兜底**：被驱逐消息"stored indefinitely in recall storage"——递归摘要有损，但原始消息 append-only 保留，靠检索补偿。

### LangMem（防抖延迟触发）

- 官方论证的是**过早/过频处理**的三宗罪：redundant work、incomplete context、unnecessary token consumption。
- `ReflectionExecutor` 防抖：新消息到来即取消未执行任务并重排，"only processes after the specified delay"，确保处理完整对话上下文而非碎片。
- 注意：LangMem 文档中**没有** "合并过度损精度" 的显式论述，只有防抖动机。

### Mem0（写入时触发 + batch 裸 CRUD）

- 托管 API 仅提供 `PUT /v1/batch/`（单次 ≤1000 条 batch update/delete），每条只接受 `memory_id` + `text`——**裸 CRUD，不触发 ADD/UPDATE/DELETE/NOOP 推理管线**。不存在"对存量记忆重跑去重/合并"的 API。

### ChatGPT memory（一方产品实践）

- 双层：saved memories（显式）+ reference chat history（隐式派生）。
- 合并是**用户请求驱动**："updating, combining, or removing them *when asked*"。
- 自动容量管理（Plus/Pro 可关闭）：按 recency + frequency **降级（移入后台、gray 显示）而非删除**，防"memory full"。
- **版本链**：saved memories 可按日期查看并恢复早期版本——update/combine 是非破坏性覆写。
- 官方承认隐式层做有损滚动更新："details from past chats can change over time... ChatGPT doesn't retain every detail"。
- 删除留痕：已删 saved memories 日志最长保留 30 天。

### Claude Code auto memory（一方产品实践）

- `MEMORY.md` 索引 + topic 文件；每会话只载入 MEMORY.md 前 200 行或 25KB（先到为准），topic 文件按需读。
- consolidation 相关的官方表述只有一句："Claude keeps `MEMORY.md` concise by moving detailed notes into separate topic files."
- **明确缺位**（官方文档通读确认）：无 decay、无去重、无自动清理、无手动整理命令——"plain markdown you can edit or delete at any time"，**清理责任在人**。

## 失败模式：over-consolidation 的证据

### TierMem（arXiv 2602.17913）：write-before-query barrier

- 核心概念："compression decisions are made before the system knows what a future query will hinge on"（压缩决策发生在知道未来查询取决于什么之前）——有损压缩的根本困境。
- LoCoMo 量化：摘要式记忆 0.851 vs always-raw 基线 0.873（**精度代价 ≈2.2 分**），换来输入 token -54.1%、延迟 -60.7%。
- 缓解方案：默认查摘要索引，证据不足时运行时路由升级到不可变原始日志——**把压缩决策推迟到查询时 + 保留溯源链**。

### Diagnosing（arXiv 2603.02473）：写策略只值 3-8 分，检索值 20 分

- 3×3 因子实验（写策略 × 检索方法，LoCoMo）："retrieval method is the dominant factor: accuracy varies by 20 points across retrieval methods but only 3 to 8 points across write strategies"。
- 零 LLM 调用的 raw chunk 存储在所有检索方法下**持平或超过** Mem0 风格事实抽取与 MemGPT 风格情景摘要。
- 政策建议：资源应投向"retrieval precision, reranking, and query understanding"而非日益复杂的写管线。

## 反方观点：「不做 consolidation」派

| 立场 | 论据 | 信源 |
| --- | --- | --- |
| 学术反方（最硬） | raw 存储持平/超过昂贵写策略（见 Diagnosing） | S2 |
| 文件+grep 派 | "Embeddings are lossy... The background agent never knows when to fire."（后台 agent 永远不知道何时该触发）；"The simple thing won. LLM plus markdown plus a bash tool." | S3（Bustamante 博客） |
| append-only 派 | 每会话一个不可变 JSONL + BM25 检索；把存储增长当可接受默认，问题定义为"可搜索"而非"管理生命周期" | S3（Tramel 博客） |

**反方的边界（推断 S4）**：反方证据集中在 QA 召回精度维度，没有回答 (1) 上下文窗口预算——TierMem 数据显示摘要省 54% token / 61% 延迟；(2) 容量压力场景里"不压缩"不是选项，只能选压缩+无损兜底。反方成立前提是"记忆只服务检索式问答且单查询注入预算充足"。

## 已验证事实

- Letta 默认每 5 步取模触发，手动端点存在但隐藏且仍受频率门控（源码实读）。
- MemGPT 两级阈值 + 递归摘要 + recall storage 无损兜底（论文全文实读）。
- consolidation 在 LoCoMo 上是精度净负项、成本正项（两篇独立第三方论文）。
- Mem0 无 batch consolidation API，只有裸 CRUD（官方 API 文档）。
- ChatGPT 合并是 when-asked 驱动、自动管理为降级非删除、带版本恢复（官方 FAQ，curl 直取核验）。
- Claude Code auto memory 官方无任何清理/合并协议（官方文档通读确认的缺位）。

## 推断（S4，显式标注）

- 四种触发模式的谱系归纳（步数/防抖/写入时/容量压力）为本调研的工程归纳。
- "consolidation 主要回报是成本/延迟而非精度"——综合 TierMem + Diagnosing 的推断；成立条件可能在未被 QA 基准测量的维度（上下文占用、人格一致性）。
- Letta sleeptime agent 理论上可经标准 messages API 直接发消息驱动记忆改写——官方未文档化，效果未验证。
- Claude Code 的 200 行预算构成隐性 eviction 压力、靠模型自觉外移细节。

## 待验证项

- Letta 频率-成本实测曲线（官方无数据，只能自测）。
- TierMem 量化数字出自摘要页，未读全文实验节；引用具体表格前需再核。
- MemGPT 70% warning 阈值的逐字原文（ar5iv 渲染版为举例式表述）建议对 PDF 再核。
- Mem0 GitHub issue #5330（生命周期清理提案）/#3761（缺批量操作）仅见搜索结果，未实读。

## 剩余风险

- 两篇关键论文（TierMem、Diagnosing）均为 2026 年预印本，未经正式同行评审。
- LoCoMo 是 QA 型基准，对"文档型 KB 清理"的外推有效性有限——文档库的消费方式（全文读入）与向量检索不同。

## 信源

| 来源 | 等级 |
| --- | --- |
| https://docs.letta.com/guides/agents/architectures/sleeptime/ | S1 |
| https://www.letta.com/blog/sleep-time-compute | S1 |
| https://docs.mem0.ai/api-reference/memory/batch-update | S1 |
| https://langchain-ai.github.io/langmem/guides/delayed_processing/ | S1 |
| https://help.openai.com/en/articles/8590148-memory-faq | S1 |
| https://code.claude.com/docs/en/memory | S1 |
| https://github.com/letta-ai/letta/blob/main/letta/groups/sleeptime_multi_agent_v4.py | S2 |
| https://github.com/letta-ai/letta/blob/main/letta/server/rest_api/routers/v1/agents.py | S2 |
| https://arxiv.org/html/2504.13171v1 （sleep-time compute） | S2 |
| https://ar5iv.labs.arxiv.org/html/2310.08560 （MemGPT） | S2 |
| https://arxiv.org/abs/2602.17913 （TierMem） | S2 |
| https://arxiv.org/html/2603.02473v2 （Diagnosing） | S2 |
| https://forum.letta.com/t/sleeptime-agents-for-memory-consolidation-best-practices-guide/154 | S3 |
| https://nicolasbustamante.com/blog/agent-memory-engineering | S3 |
| https://eric-tramel.github.io/blog/2026-02-07-searchable-agent-memory/ | S3 |

## 更新时间

- 2026-06-05（创建：触发模式谱系 / 触发经济学 / 失败模式量化 / 手动入口盘点 / 一方实践 / 反方与边界）
