# 冲突检测

## 核心问题

知识库内部规则/计划/实现之间出现矛盾时，如何自动发现。

## 业界方案详解

### 写入时检测（0latency.ai）

https://0latency.ai/blog/contradiction-detection.html

**机制**：
- 新知识入库时，与已有知识做语义对比
- 检测维度：直接否定、数值矛盾、时序冲突、条件冲突
- 发现冲突时阻止写入，要求人工决策
- 配置化的解决策略：newest-wins / manual / merge

**优势**：冲突在入口就被拦截，不会污染下游
**劣势**：写入延迟增加、需要维护对比索引

### 查询时检测（TCR 框架）

https://knowledgeplane.io/blog/s/traceable-ai-answers-detecting-knowledge-conflicts

**Transparent Conflict Resolution 流程**：
1. 召回多条结果后，两两比较关键断言
2. 用 NLI（Natural Language Inference）判断蕴含/矛盾/中立
3. 发现矛盾时标记冲突对，附带置信度
4. 将冲突对呈现给用户/Agent，要求显式决策
5. 决策结果回写知识库（更新或废弃旧条目）

**关键设计**：
- 分离检测和诊断——知道有矛盾 ≠ 知道为什么矛盾
- 解决策略是 query-context-aware——同一冲突在不同上下文可能有不同解法

### 多 Agent 对抗（ContraGen）

arxiv:2510.03418

**机制**：
- 多个 Agent 独立回答同一问题
- 比较答案差异，差异大的地方可能有冲突
- 用于生成带可控矛盾的合成语料（用于训练检测器）

**启示**：
- 可以用"让两个 Agent 分别基于不同文档回答"来暴露文档间矛盾
- 不需要复杂 NLI，差异本身就是信号

### 结构化规则校验

**通用实践**：
- 用 schema/类型系统做硬性一致性检查
- 链接完整性：A 引用 B，B 是否存在
- 状态一致性：A 说"进行中"，B 说"已完成"
- 数值一致性：A 说"3 个模块"，B 列了 5 个

**优势**：确定性、可 CI、零误判
**劣势**：只能检测结构性矛盾，语义矛盾检测不了

## 冲突类型

| 类型 | 示例 | 检测难度 | 适用方案 |
| --- | --- | --- | --- |
| 直接矛盾 | 规则 A 说"必须用 X"，规则 B 说"禁止用 X" | 低 | 关键词/NLI |
| 隐式矛盾 | 计划说"Phase 1 完成"，TODO 还有 Phase 1 条目 | 中 | 结构化校验 |
| 时序矛盾 | 旧决策与新决策冲突但旧的未标记废弃 | 中 | 时效性 + 版本对比 |
| 跨层矛盾 | 架构文档说 A，代码实现了 B | 高 | 代码分析 + 测试 |
| 条件矛盾 | 规则 A 在条件 X 下成立，规则 B 在条件 Y 下成立，X 和 Y 重叠 | 高 | 逻辑推理 |

## 检测时机对比

| 时机 | 优势 | 劣势 | 适用 |
| --- | --- | --- | --- |
| 写入时 | 入口拦截、不污染下游 | 写入延迟、需要全量对比 | 高频更新的知识库 |
| 查询时 | 只检查当前相关的子集 | 冲突已存在、可能影响输出 | 低频更新、大规模知识库 |
| 定期扫描 | 不影响读写性能 | 有时间窗口、冲突可能已造成影响 | CI/CD 集成 |
| 人工审计 | 最高准确度 | 不可规模化 | 关键决策前 |

## 信源

| 来源 | 等级 |
| --- | --- |
| https://0latency.ai/blog/contradiction-detection.html | S2 |
| https://knowledgeplane.io/blog/s/traceable-ai-answers-detecting-knowledge-conflicts | S2 |
| ContraGen (arxiv:2510.03418) | S2 |
| https://fast.io/resources/ai-agent-knowledge-base-management/ | S2 |
| https://www.linkedin.com/pulse/when-ai-agents-disagree-building-contradiction-aware-multi-agent-rao-og2me | S3 |
