# KB 写入机制

## 核心问题

KB 体系的"读"可以自动化（触发路由 + 召回），但"写"怎么做？
- 谁来写（人 / Agent / 混合）？
- 什么时候写（实时 / 阶段性 / 按需）？
- 写什么（全量 / 提炼 / 事实级）？
- 怎么保证写入质量（不引入噪点）？

## 业界写入模式

### 模式 1：纯人工维护

**代表**：本体系的 kb-plan、Cline Memory Bank（部分）

**机制**：
- 人类手动创建和更新 docs/plans/、TODO.md、research/
- Agent 只读不写，或只在人类指令下写
- 写入时机完全由人类决定

**优势**：
- 精度最高——人类知道什么值得记录
- 无噪点——不会写入无意义的东西
- 可审计——每次写入都有明确意图

**劣势**：
- 依赖人类纪律——忘了更新就过期
- 不可规模化——项目大了维护不过来
- 滞后——决策发生和记录之间有时间差

### 模式 2：Agent 自动写入

**代表**：Claude Code Auto Memory、Mem0

**Claude Code Auto Memory 机制**：
- Agent 在工作过程中自动识别值得记住的信息
- 分 4 类写入：user（角色偏好）、feedback（纠正确认）、project（决策上下文）、reference（外部资源位置）
- 写入 `.claude/memory/` 目录
- 下次 session 开始时自动加载
- 触发条件：用户纠正 Agent 行为时、发现新的构建命令时、学到调试技巧时

**Mem0 写入机制**：
- 每次对话后自动提取事实（fact extraction）
- 用 LLM 判断：ADD（新事实）/ UPDATE（更新旧事实）/ DELETE（废弃旧事实）/ NOOP（不操作）
- 三层控制：
  - Custom instructions：定义什么该记、什么该忽略
  - Confidence threshold：只有高置信度事实才持久化
  - Memory rules：领域特定的写入规则

**优势**：
- 零人工成本——自动捕获
- 实时——决策发生时立即记录
- 不遗漏——人类可能忘记，Agent 不会

**劣势**：
- 噪点风险——可能写入无意义的东西
- 质量不可控——LLM 提取的事实可能有误
- 膨胀——长期运行后记忆库越来越大

### 模式 3：人工触发 + Agent 执行

**代表**：Cline Memory Bank、本体系的 kb-plan

**Cline Memory Bank 机制**：
- 人类通过命令触发：`update memory bank`
- Agent 收到命令后，review 所有 memory bank 文件
- 重点更新 `activeContext.md` 和 `progress.md`
- 人类负责"什么时候更新"，Agent 负责"怎么更新"

**优势**：
- 人类控制写入时机（精度）
- Agent 执行写入内容（效率）
- 不会无意义膨胀

**劣势**：
- 仍依赖人类记得触发
- Agent 可能更新不准确（需要人类校验）

### 模式 4：写入时检测 + 合并策略

**代表**：Mem0 consolidation、Zep Graphiti、Hindsight

**四杠杆框架**（来自 Hindsight）：

| 杠杆 | 职责 | 决策 |
| --- | --- | --- |
| Importance | 什么成为记忆 | 事实提取作为过滤器——对话填充物不入库 |
| Merge | 同一实体的多条事实如何统一 | 实体解析 + 事实去重 + 冲突处理 |
| Decay | 旧事实的置信度如何衰减 | 指数衰减 / 步函数 / 线性 |
| Eviction | 什么时候彻底删除 | 仅用于合规（GDPR），不用于性能 |

**冲突处理三策略**：
- Recency wins：新事实覆盖旧事实（适合状态变更）
- Source wins：可信来源覆盖不可信来源（需要信任模型）
- Confidence wins：高置信度覆盖低置信度（需要校准）

## 写入质量控制

| 方法 | 原理 | 适用 |
| --- | --- | --- |
| 事实级存储 | 不存原始对话，只存提取的原子事实 | 长期记忆 |
| 写入时实体解析 | 写入时就做去重，不等查询时 | 避免碎片化 |
| Confidence threshold | 低置信度事实不持久化 | 过滤噪点 |
| Custom instructions | 定义"什么该记什么不该记" | 领域定制 |
| 人工审批 | 关键写入需要人类确认 | 高风险知识 |
| 结构化 schema | 写入必须符合固定格式 | 保证可检索性 |

## 读 vs 写的本质区别

| 维度 | 读（召回） | 写（落地） |
| --- | --- | --- |
| 容错性 | 高——读错了可以再读 | 低——写错了会污染后续所有读 |
| 自动化安全性 | 高——最多浪费 token | 低——可能引入噪点 |
| 时效性要求 | 高——需要最新信息 | 中——可以批量/延迟 |
| 人类参与必要性 | 低——机器可以判断读什么 | 高——人类更知道什么值得记 |
| 回滚成本 | 零——不读就行 | 高——已写入的可能已被引用 |

**核心洞察**：读可以激进自动化（错了代价低），写必须保守（错了代价高）。

## 写入时机分类

| 时机 | 触发方式 | 写什么 | 质量保证 |
| --- | --- | --- | --- |
| 决策落地 | 人工触发 | plans/、ADR、TODO.md | 人类审批 |
| 调研沉淀 | 人工触发 | research/ | 信源校准 |
| 规则更新 | 人工触发 | AGENTS.md | 人类审批 |
| 阶段收口 | 人工触发 | Evidence、验证记录 | 验证命令输出 |
| 纠正学习 | 自动捕获 | 偏好/纠正记录 | Agent 自判 |

**纠正学习写入条件（review 校准）**：
- 必须同时满足：① 明确的否定（“不对”“不是这样”）+ ② 明确的替代方案（“应该是 X”）
- 只有否定没有替代方案时不写入（防止只积累负面记忆）
- 写入格式参考 Mem0 原子事实结构：`{fact, source: "user_correction", confidence: "high", context}`
- 存储位置待定（候选：`.kb-cache/corrections/` git-ignored，或 session history 虚拟文件）
| 边界发现 | 自动捕获 | 模块上下文缓存 | 路径验证 |
| 冲突记录 | 自动捕获 | 冲突日志 | 结构化格式 |

## 信源

| 来源 | 等级 |
| --- | --- |
| https://code.claude.com/docs/en/memory | S1 |
| https://docs.mem0.ai/cookbooks/essentials/controlling-memory-ingestion | S1 |
| https://hindsight.vectorize.io/blog/2026/05/21/agent-memory-consolidation | S1 |
| https://docs.cline.bot/best-practices/memory-bank | S1 |
| https://github.com/cline/prompts/blob/main/.clinerules/memory-bank.md | S1 |
| https://deepwiki.com/cline/prompts/3.1-memory-bank-system | S1 |
| https://fast.io/resources/ai-agent-knowledge-base-management/ | S2 |
| https://www.cognee.ai/blog/fundamentals/ai-agent-knowledge-base | S2 |
| https://aws.amazon.com/blogs/machine-learning/building-smarter-ai-agents-agentcore-long-term-memory-deep-dive/ | S2 |

## 更新时间

- 2026-05-29（创建）
