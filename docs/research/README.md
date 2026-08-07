# KB 体系调研索引

## 专题入口

| 专题 | 入口 | 核心问题 |
| --- | --- | --- |
| 召回时机与注意力 | [recall/README.md](recall/README.md) | 如何发现召回时机、维持未来召回意图，并把 Claude Code / Pi / Kimi / Codex 的宿主载体映射到统一注入契约 |

## 维度

| 维度 | 文件 | 核心问题 |
| --- | --- | --- |
| 噪点是什么 | [noise-taxonomy.md](noise-taxonomy.md) | 噪点/技术债完整类型学：10 类 TD + 架构侵蚀 + 减法/对账/重建三分（curate/doctor 的认知底座） |
| 触发路由 | [trigger-routing.md](trigger-routing.md) | 什么时候触发、触发哪个、走哪个子模式 |
| 召回精度 | [recall-precision.md](recall-precision.md) | 召回是否相关、噪点来自哪里 |
| 写入机制 | [write-mechanism.md](write-mechanism.md) | 谁写、什么时候写、写什么、质量控制 |
| 临时状态 | [ephemeral-state.md](ephemeral-state.md) | 检索过程中的缓存/flag/临时文件与清理 |
| 目录可移植性 | [directory-portability.md](directory-portability.md) | 固定路径如何通用化 |
| 知识时效性 | [knowledge-freshness.md](knowledge-freshness.md) | 旧知识被当成当前事实 |
| 成本控制 | [cost-control.md](cost-control.md) | token 预算与召回深度的平衡 |
| 冲突检测 | [conflict-detection.md](conflict-detection.md) | 规则/计划/实现之间矛盾的发现 |
| 效果验证 | [verification-method.md](verification-method.md) | 如何证明 KB 有效、如何回归 |
| 记忆整理 | [consolidation-mechanism.md](consolidation-mechanism.md) | 自动记忆系统何时/如何合并压缩、代价与失败模式 |
| 文档园丁 | [document-curation.md](document-curation.md) | 文档库谁来清理、按什么协议合并/删除/标记 |
| 漂移检测 | [drift-detection.md](drift-detection.md) | 文档与仓库实际的账实差如何被系统性发现 |
| 手动触发控制 | [manual-invocation-control.md](manual-invocation-control.md) | "仅人工触发"如何在平台机制层硬性落地（四宿主 + 规范对照） |
| 业界对标刷新 | [industry-refresh-2026-07.md](industry-refresh-2026-07.md) | 滚动业界对标（两层）：Part I 2026-07 竞品与价值评估（三层竞品全景 + 差异化判定：④确定性校验 与 ⑥持续注意力 resync 为已兑现护城河、场景库经专项审查（含 CLI+Hooks 架构校正）定为"概念成立·架构对路（CLI 确定性匹配、零 tools 绕开 tool-count 退化）·运行时价值未证（调用靠自觉+链谱零采纳），需补调用率/采纳率度量去证"、只对路由分发管道做减法 + Bitter Lesson 双方证据 + 值不值得投入的裁决）；Part II 2026-06 机制级 32 项未吸收优化点 + recall-eval S0 对照 |
| 路由拓扑动态化 | [routing-topology-dynamization.md](routing-topology-dynamization.md) | v2 方向调研：MD 路由→拓扑数据+CLI+per-repo 链模板的业界成熟度（组件成熟/组合前沿）、技法盘点与设计建议 |
| 指令衰减与再注入 | [instruction-decay-reinjection.md](instruction-decay-reinjection.md) | 长上下文指令遵从衰减（U 形位置偏置/指令稀释/注意力预算）的论文级根因 + 再注入有效形态（决策点·最大 recency·单一用途）+ 反方；KB 强制机制 phase-1/phase-2 设计依据 |
| 路由 Hook 再同步 | [routing-hook-resync.md](routing-hook-resync.md) | resync 债机制特有调研：债累加(volume staleness)作漂移代理 + 漂移=可控均衡的控制律(Drift No More) + L1→L2 换杠杆非加音量的信源；2026-06-16 resync 设计的配套调研，根因 research-first 复用 instruction-decay 不重复 |
| Agent 任务执行策略 | [2026-07-14-agent-task-execution-strategy-calibration.md](2026-07-14-agent-task-execution-strategy-calibration.md) | 持续依据与开发进度账本：以 inline/tracked/resumable 表达执行连续性，明确 DONE/PARTIAL/NOT STARTED/DECISION PENDING、宿主真测证据和下一步切口 |
| 模型能力评估 | [model-capability-research.md](model-capability-research.md) | Artificial Analysis 横向筛选、官方资料与原始 benchmark 核验、目标任务实测、证据时效与复测条件 |

## 设计

| 文件 | 内容 |
| --- | --- |
| [routing-implementation.md](routing-implementation.md) | 13 场景完整路由实现方案 + 决策链点阵图 |
| [topology-design.md](topology-design.md) | 触发拓扑总图：场景分类→Skill路由→子模式→深度→级联→降级 |
| [manifest-harness.md](manifest-harness.md) | .kb-manifest.yaml 是否需要 harness 封装（结论：有条件成立——SSOT+可移植性，非配置外部化；2026-06-02 信源校准） |
| [harness-patterns.md](harness-patterns.md) | harness 脚本在 agent 体系的 7 类场景 + 范式归属（grounding / IoC / handoff / neuro-symbolic）与命名确定性分级 |

## 项目建议

所有比对分析和落地建议统一收录在 [recommendations.md](recommendations.md)。

## 历史 13 场景分类

> 本节是 2026-05 至 2026-06 的设计与落地快照，保留用于追溯，不代表当前运行时菜单。
> 截至 2026-07-19，`x-kb scenarios` 返回 19 个场景；当前菜单与标签以 CLI 输出为准，
> AI coding 任务只作为召回时机与遗忘机制的分层样本，不再维护另一套任务场景分类。
> 当前研究框架见[召回时机与遗忘专题](recall/README.md)。

| 场景 | 分类 | 路由到 | 子模式 | 默认深度 | 当前覆盖 |
| --- | --- | --- | --- | --- | --- |
| 实现功能 | 任务型 | kb-plan | — | L2 | ✓ |
| 技术选型 | 任务型 | kb-external | — | L1 | ✓ |
| 写执行计划 | 任务型 | kb-plan | — | L2 | ✓ |
| 修 Bug | 任务型 | kb-recall | — | L1 | ✓ |
| 调研 | 任务型 | kb-external | — | L1 | ✓ |
| 根因分析 | 分析型 | kb-recall | 历史追溯 | L3 | ✓ |
| 风险评估 | 分析型 | kb-recall | 业务理解 | L2 | ✓ |
| 方案评估 | 分析型 | kb-external | 方案对比 | L2 | ✓ |
| 阶段总结 | 报告型 | kb-plan | 阶段总结 | L2 | ✓ |
| 复盘 | 报告型 | kb-plan | 复盘输出 | L3 | ✓ |
| 边界感知 | 感知型 | kb-recall | 边界感知 | L1 | ✓ |
| 确信度验证 | 感知型 | kb-recall | 确信度验证 | L1 | ✓ |
| 业务理解 | 感知型 | kb-recall | 业务理解 | L2 | ✓ |
| 清理/瘦身 | 维护型 | kb-curate | scan / propose / execute | L2 | ✓（2026-06-05 新增第 14 场景） |

历史快照覆盖度：**14/14**——13 场景子模式于 2026-06-02 落地（见 [recommendations.md](recommendations.md) 完成状态表），第 14 场景 kb-curate 于 2026-06-05 新增。此数字不用于描述当前 CLI 菜单。

## 非目标（Skill 机制约束下明确不做的事）

以下项目因 kb-* skill 的纯 Markdown 指令架构、Pi skill-runtime 的当前能力边界、或收益/成本不匹配而明确排除：

| # | 非目标 | 原因 |
|---|--------|------|
| 1 | 引入向量数据库 / embedding 索引 | skill 是纯文本指令，无法调用外部服务；当前仓库规模不需要向量检索 |
| 2 | 跨仓库知识同步 | skill 作用域 = 单仓库，跨仓库需要服务层而非 skill 层解决 |
| 3 | 实时 Agent 训练 / fine-tune | skill 是 prompt-only 架构，不控制模型权重 |
| 4 | 用户行为追踪 / 偏好学习 | 隐私边界；skill 无持久化存储能力，不应积累用户画像 |
| 5 | 多 Agent 并发写入同一知识库 | skill 无锁机制，并发写入必然冲突；当前场景是单 Agent |
| 6 | 图数据库存储实体关系 | AKS 等方案过重，需要运行时服务；skill 只能操作文件系统 |
| 7 | 自定义 NLI 模型做语义冲突检测 | skill 无法调用外部推理服务；结构化校验已足够 |
| 8 | 全量代码 AST 索引（类 Aider Repo Map） | 需要构建步骤和运行时服务；skill 只能指导 Agent 用 rg/read 做定向检索 |
| 9 | 实时流式知识更新（类 Windsurf RAG 索引） | 需要后台服务持续监听文件变更；skill 是无状态的按需触发 |

简言之：**skill 是“给 Agent 的指令卡”，不是“运行时服务”**。凡是需要后台进程、外部服务、持久化存储或模型训练的能力，都不在 kb-* skill 的设计范围内。

---

## 维度关系

```
触发路由 ──→ 召回精度 ──→ 成本控制
    │              │
    ▼              ▼
目录可移植性    知识时效性
    │              │
    ▼              ▼
manifest-harness  冲突检测 ──→ 效果验证
```

## 更新时间

- 2026-07-19（收敛召回时机与注意力专题：初次召回并入指令衰减真相源；宿主差异并入注入契约；保留标定与 Kimi 自然会话案例）
- 2026-07-14（Agent 任务执行策略报告升级为持续维护依据：补齐落地状态、Pi 正式 token ittest、Claude Code 共存环境手工真测、证据分层与下一轮切口）
- 2026-07-12（industry-refresh 后缀 2026-06 → 2026-07，并入 Part I 竞品与价值评估刷新：三层竞品全景 + 五差异化判定 + Bitter Lesson 双方证据 + 价值裁决；同步 5 处引用链接）
- 2026-07-10（新增 routing-hook-resync：resync 债机制特有调研——漂移=可控均衡(Drift No More 2510.07777)/体量作漂移代理/换杠杆非加音量；根因 research-first 复用 instruction-decay 不重复，补 resync 真测 S0，并补实设计文档 2026-06-16 的 dead link）
- 2026-07-03（新增 routing-topology-dynamization：v2 路由动态化方向的 deep-research 调研——成熟度评级、graph-as-code vs graph-as-data 空档、规则级联匹配与 extends 继承先例、分期落地建议）
- 2026-06-15（新增 instruction-decay-reinjection：长上下文指令衰减论文级根因 + 再注入有效形态 + 反方；起因 kb-flow 零采纳，为 KB 强制机制两阶段设计提供依据）
- 2026-06-10（新增 noise-taxonomy：噪点/技术债完整类型学总图——10 类 TD 骨架 + 架构侵蚀四症状 + 减法/对账/重建三分法，垫在 consolidation/document-curation/drift-detection 三篇清理专文底下）
- 2026-06-07（覆盖表账面回写 ✗→✓ 对齐 recommendations 完成状态；kb-curate 首轮清理候选之一就地消解）
- 2026-06-06（新增 industry-refresh-2026-06：全网对标刷新，32 项未吸收优化点 + 横切结论 + 负面结论；含 x-promptkit recall-eval S0 对照与两项账实冲突）
- 2026-06-05（新增 manual-invocation-control：四宿主"仅人工触发"机制核验，支撑 kb-curate 加 `disable-model-invocation` 硬开关）
- 2026-06-05（新增清理角色三维度：consolidation-mechanism / document-curation / drift-detection——为"手动触发的文档园丁"角色调研业界机制、协议与发现手段）
- 2026-06-02（新增 harness-patterns.md：harness 通用范式从 manifest-harness 抽离独立成文；7 类场景 + 命名确定性分级）
- 2026-06-02（manifest-harness.md 信源校准：降虚高等级、补 S0 实证与反方边界、补 SOP/映射表/harness 概念边界）
- 2026-05-29（review 校准：补充非目标清单、维度关系图保留）
- 2026-05-29（补充：harness 调研、拓扑设计、维度关系图、文件链接）
- 2026-05-28（创建）
