# 知识时效性

## 核心问题

旧知识被当成当前事实召回，导致决策基于过期信息。

## 业界方案详解

### Mem0 Memory Decay

https://mem0.ai/blog/memory-decay-for-long-running-agents

**机制**：
- 每条记忆带 `last_accessed_at`、`access_count`、`created_at`
- 检索时综合 relevance score 和 recency score
- 长期未访问的记忆逐渐降权但不删除
- 公式：`final_score = α * relevance + (1-α) * recency_decay(age)`

**A/B 测试结果**：
- 有衰减 vs 无衰减：0.15 分差（在长对话中差距更大）
- 长期运行 Agent（>100 轮对话）效果最明显
- 短期任务中差异不显著

### LLM Wiki Confidence Levels

**四级置信度**：
- EXTRACTED — 直接从源材料提取，有原文证据
- INFERRED — 从多个源推导，有推理链
- AMBIGUOUS — 多源矛盾或信息不完整
- UNVERIFIED — 单源无交叉验证

**验证强制**：
- EXTRACTED 和 INFERRED 必须附带 `evidence` 字段
- AMBIGUOUS 必须标注矛盾来源
- `validate-step1.sh` 脚本强制校验

### agent-swarm file_index

**Git-based 时效检测**：
- 用 commit hash 判断文件是否自上次索引后变过
- 变过的文件触发重新索引
- 比内容 hash 更轻量（不需要读文件内容）
- 适合文件系统锚定的记忆

### AKS recency boost

**新鲜度加权**：
- 知识条目带 `last_seen_at` 时间戳
- 向量检索时，相似度相近的结果按时间排序
- 新文档在相关度接近时优先返回
- 可配置时间衰减曲线（线性/指数/阶梯）

### RAG Knowledge Base Freshness

https://tianpan.co/blog/2026-04-20-rag-knowledge-base-freshness-index-rot

**Index Rot 问题**：
- 源文档更新但旧版本仍在索引中
- 查询返回语义相关但事实过期的结果
- 用户无法区分"相关且正确"和"相关但过期"

**缓解策略**：
- 定期全量重建索引（成本高但最可靠）
- 增量更新 + 旧版本标记（成本低但有漏网之鱼）
- 时间窗口过滤（简单但可能误杀仍有效的旧文档）

## 时效性判断的难点

| 难点 | 说明 | 案例 |
| --- | --- | --- |
| 不是所有旧知识都过期 | 架构决策可能 2 年不变 | AGENTS.md 的基础规则 |
| 过期不等于错误 | 旧计划可能仍有参考价值 | 已完成的 plan 的设计思路 |
| 时间戳不等于有效期 | 1 天前的 hotfix 可能已被 revert | 快速迭代期的代码 |
| 多文档交叉引用 | A 引用 B，B 过期了，A 还有效吗 | plan 引用的 research |
| 隐式过期 | 没有显式标记但事实已变 | 代码重构后的旧设计文档 |

## 信源

| 来源 | 等级 |
| --- | --- |
| Mem0 Memory Decay https://mem0.ai/blog/memory-decay-for-long-running-agents | S2 |
| https://atlan.com/know/llm-knowledge-base-staleness/ | S2 |
| https://tianpan.co/blog/2026-04-20-rag-knowledge-base-freshness-index-rot | S2 |
| https://github.com/Agent-Knowledge-Standard/AKS-Specification | S1 |
| https://fast.io/resources/ai-agent-knowledge-base-management/ | S2 |
| https://www.emergentmind.com/open-problems/agent-memory-what-to-store-compress-prevent-staleness | S2 |
