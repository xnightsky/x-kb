# 召回精度

## 核心问题

召回的内容是否相关（precision）、该召回的是否被召回了（recall）、噪点从哪来。

## 业界评估框架

### RAGAS（主流）

https://docs.ragas.io/

| 指标 | 定义 | 层级 | 计算方式 |
| --- | --- | --- | --- |
| Context Precision | 召回内容中相关条目占比 | 检索层 | 相关 chunk 数 / 总召回 chunk 数 |
| Context Recall | 应召回内容被实际召回的比例 | 检索层 | 被召回的 ground truth 句子 / 总 ground truth 句子 |
| Faithfulness | 生成内容是否忠于召回内容 | 生成层 | 可归因断言数 / 总断言数 |
| Answer Relevancy | 最终输出对用户问题的相关度 | 端到端 | 反向生成问题与原问题的余弦相似度 |

### 其他指标

| 指标 | 定义 | 来源 |
| --- | --- | --- |
| Hit@K | top-K 结果中是否包含正确答案 | IR 经典指标 |
| NDCG@K | 考虑排序位置的相关度折扣 | IR 经典指标 |
| Context Utilisation | 召回内容中实际被模型使用的比例 | RAGAS 扩展 |
| F-beta | precision 和 recall 的加权调和 | 通用 |

### 评估方法对比

| 方法 | 优势 | 劣势 | 成本 |
| --- | --- | --- | --- |
| LLM-as-Judge | 无需标注数据、可批量 | 评估模型本身有偏差 | 中 |
| 人工标注 | 最高置信度 | 不可规模化 | 高 |
| 程序化检查 | 确定性、可 CI | 只能检查结构性问题 | 低 |
| 混合方法 | 兼顾覆盖和置信度 | 实现复杂 | 中高 |

## 噪点来源分类

| 噪点类型 | 机制 | 危害程度 | 检测难度 |
| --- | --- | --- | --- |
| 过期知识 | 旧文档被当成当前事实 | 高——误导决策 | 中——需要时效性判断 |
| 路由误触发 | 场景分错类，加载无关知识 | 中——吃 token、干扰推理 | 低——replay 可检测 |
| 过度加载 | 深度追溯读太多文件 | 中——token 爆炸 | 低——计数即可 |
| 路径失效 | 配置与实际目录不一致 | 高——静默丢失 | 低——路径存在性检查 |
| 语义模糊 | 同名目录在不同项目含义不同 | 中——错误分类 | 高——需要语义理解 |
| 部分相关 | 文档整体相关但大部分内容无关 | 低——浪费 token | 中——需要 chunk 级评估 |

## Replay 测试设计

核心结构：

```json
{
  "input": "用户输入或场景描述",
  "expect_skill": "应触发的 skill",
  "expect_read": ["应读取的文件列表"],
  "forbid_read": ["不应读取的文件列表"],
  "expect_mode": "应进入的子模式（可选）",
  "expect_depth": "L0-L4（可选）"
}
```

覆盖维度：
- 触发准确度：正确的 skill 被触发
- 召回精度：读了该读的、没读不该读的
- 深度合理性：简单问题没有过度召回
- 子模式正确性：进入了正确的处理路径

## 信源

| 来源 | 等级 |
| --- | --- |
| RAGAS 框架 https://docs.ragas.io/ | S1 |
| https://www.confident-ai.com/blog/rag-evaluation-metrics-answer-relevancy-faithfulness-and-more | S2 |
| https://langcopilot.com/posts/2025-09-17-rag-evaluation-101-from-recall-k-to-answer-faithfulness | S2 |
| https://community.ibm.com/community/user/blogs/aditya-santhosh/2025/10/03/understanding-metrics-ndcg-f-beta-etc | S2 |
| https://www.getmaxim.ai/articles/rag-evaluation-a-complete-guide-for-2025/ | S2 |
