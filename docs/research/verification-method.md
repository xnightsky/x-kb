# 效果验证

## 核心问题

如何证明知识召回系统有效、如何做回归保障。

## 业界方法详解

### Replay 测试

**原理**：录制真实会话的输入，断言召回结果是否符合预期。

**fixture 结构**：

```json
{
  "id": "test-001",
  "input": "更新 TODO.md 的第三项",
  "context": "当前在项目根目录",
  "expect_skill": "kb-plan",
  "expect_read": ["TODO.md", "docs/plans/2026-05-28-*.md"],
  "forbid_read": ["docs/research/*", "docs/roadmap/*"],
  "expect_mode": "plan-update",
  "expect_depth": "L1"
}
```

**覆盖维度**：
- 触发准确度：正确的 skill 被触发
- 召回精度：读了该读的、没读不该读的
- 深度合理性：简单问题没有过度召回
- 子模式正确性：进入了正确的处理路径

**维护策略**：
- 每次发现误触发/漏触发时，新增一条 fixture
- 每次 kb-* skill 改动后跑全量 replay
- fixture 本身也需要随项目演进更新

### A/B 对比

**原理**：同一任务跑两次——有 KB vs 无 KB，对比输出质量。

**评估维度**：
- 规则遵守度：有 KB 时是否更好地遵守了 AGENTS.md 规则
- 计划引用：有 KB 时是否正确引用了当前计划
- 冲突发现：有 KB 时是否发现了无 KB 时遗漏的冲突
- 效率：有 KB 时是否减少了不必要的探索

**局限**：
- 需要可重复的任务（同一输入可能有不同合理输出）
- 评估本身需要人工或 LLM-as-Judge

### LLM-as-Judge

**原理**：用另一个模型评估召回相关性和输出质量。

**评估 prompt 模板**：
```
给定用户问题：{question}
给定召回内容：{retrieved_docs}
请评估：
1. 召回内容与问题的相关度（1-5）
2. 是否有明显无关的内容（列出）
3. 是否有明显遗漏的内容（列出）
```

**可靠性提升**：
- 混合使用 LLM-as-Judge + 程序化检查
- 对 Judge 结果做人工抽检校准
- 多个 Judge 投票取共识

### 边界 case 清单

| 场景 | 验证点 | 预期行为 |
| --- | --- | --- |
| 空仓库 | 无 TODO/plans/research | 优雅降级，不报错 |
| 超大仓库 | docs/ 下 100+ 文件 | 不超时、不超 token、有截断报告 |
| 路径冲突 | 用户的 `docs/plans/` 放的是产品计划 | manifest 语义覆盖或明确报错 |
| manifest 不一致 | 声明的路径不存在 | 明确报错，不静默跳过 |
| 跨 session | 上次会话的决策 | 通过 TODO.md/plans 持久化可召回 |
| 并发修改 | 多个 Agent 同时改同一文件 | 不丢数据、有冲突提示 |
| 循环引用 | A 引用 B，B 引用 A | 检测到循环，不无限递归 |

### RAGAS 自动评估

**端到端评估流程**：
1. 准备 ground truth 数据集（问题 + 标准答案 + 相关文档）
2. 跑 KB 系统得到实际召回和生成结果
3. 计算 Context Precision / Recall / Faithfulness / Answer Relevancy
4. 设置阈值，低于阈值的视为回归

**CI 集成**：
- 每次 kb-* skill 改动触发评估
- 指标下降超过阈值则阻断合并
- 类似单元测试的角色

## 验证成熟度模型

| 级别 | 能力 | 工具 |
| --- | --- | --- |
| L0 | 无验证，纯主观判断 | 无 |
| L1 | Replay fixture + 断言脚本 | JSON fixture + shell |
| L2 | L1 + 边界 case 覆盖 | 同上 + 专项 fixture |
| L3 | L2 + LLM-as-Judge 批量评估 | 评估 pipeline |
| L4 | L3 + RAGAS CI 集成 + A/B 对比 | 完整评估基础设施 |

## 信源

| 来源 | 等级 |
| --- | --- |
| RAGAS 框架 https://docs.ragas.io/ | S1 |
| https://www.getmaxim.ai/articles/rag-evaluation-a-complete-guide-for-2025/ | S2 |
| https://futureagi.substack.com/p/how-to-evaluate-rag-systems-the-complete | S3 |
| https://dev.to/anna_danilec/rag-evaluation-with-ragas-measuring-faithfulness-context-precision-and-recall-in-production-31hj | S3 |
