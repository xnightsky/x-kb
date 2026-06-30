# 成本控制

## 核心问题

知识召回消耗 token 预算，召回深度与成本如何平衡。

## 业界策略详解

### Token Budget Partition

**来源**：Token-Budget-Aware LLM Reasoning (ACL 2025)

**核心思想**：context window 按职责分区，每区有预算上限。

典型分配（128K context window）：

```
系统规则：  ~10%（12K）— 固定开销，不可压缩
召回内容：  ~40%（50K）— 弹性区，按任务复杂度调整
对话历史：  ~20%（25K）— 滑动窗口，旧轮次压缩
推理+输出：~30%（40K）— 必须保证，否则推理质量下降
```

**关键约束**：
- 召回内容占比过高 → 挤压推理空间 → 输出质量下降
- 召回内容占比过低 → 信息不足 → 幻觉增加
- 最佳平衡点因任务类型而异

### SelfBudgeter（自适应 token 分配）

**来源**：arxiv:2505.11274

**机制**：
- 训练模型预测每个查询需要多少推理 token
- 简单查询分配少量 token，复杂查询分配多
- 比固定预算节省 40-60% token，质量损失 <2%

**对知识召回的启示**：
- 不是所有召回都需要同等深度
- 可以先做浅层判断，再决定是否深入

### Adaptive-RAG（深度自适应）

**来源**：NAACL 2024

**查询复杂度分类器**：
- 训练一个轻量分类器（可以是规则或小模型）
- 输入：用户查询 + 当前上下文
- 输出：复杂度等级 → 检索策略

| 复杂度 | 信号 | 检索策略 | 预期文件数 |
| --- | --- | --- | --- |
| 低 | 单一明确问题、已有充足上下文 | 不检索或单文件 | 0-1 |
| 中 | 需要参考规则或计划 | 定向检索 | 2-5 |
| 高 | 跨模块、需要追溯历史决策 | 多步迭代检索 | 5-15 |
| 极高 | 架构级变更、全局一致性 | 全量扫描 | 15+ |

**实验结果**：比固定策略提升 10-15%，同时减少 30% 不必要检索。

### 缓存复用

**通用实践**：
- 同 session 内已读文件不重复读取
- 文件内容 hash 判断是否需要刷新
- LRU 策略管理缓存大小

### 压缩摘要

**策略**：
- 长文档先提取摘要再注入 context
- 摘要保留关键断言和结构，丢弃细节
- 需要细节时再展开原文
- 分层加载：先读索引/目录，按需展开

## 成本失控的信号

| 信号 | 含义 | 应对 |
| --- | --- | --- |
| 单次召回 >20 文件 | 深度过深或范围过宽 | 强制截断 + 报告 |
| 召回内容 >50K token | 挤压推理空间 | 压缩或分批 |
| 同文件被读 >2 次/session | 缓存失效 | 检查缓存机制 |
| 召回后未使用 | 过度加载 | 收窄触发条件 |

## 信源

| 来源 | 等级 |
| --- | --- |
| Token-Budget-Aware LLM Reasoning (ACL 2025, aclanthology.org/2025.findings-acl.1274) | S2 |
| SelfBudgeter (arxiv:2505.11274) | S2 |
| Adaptive-RAG (NAACL 2024) | S2 |
| https://www.tokenoptimize.dev/guides/llm-token-optimization-strategies | S3 |
| https://redis.io/blog/llm-token-optimization-speed-up-apps/ | S3 |
| https://github.com/pleasedodisturb/awesome-llm-token-optimization | S3 |
| https://sitepoint.com/optimizing-token-usage-context-compression-techniques/ | S3 |
