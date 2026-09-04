---
status: completed
---

# KB 噪点改造：三分尺子 + kb-scan-drift 砍至死事实

## 缘起

基于 [`../research/noise-taxonomy.md`](../research/noise-taxonomy.md)（什么是噪点）的讨论收口：KB **不该长成噪点扫描器**，该磨利已有的"判断层"。本计划记方向、边界与已落地结果。

## 范围收口（先划清边界，这条最重要）

- KB **只 own**：文档债（taxonomy #7）+ KB 自身健康。
- 其他类型（架构 #2 / 代码 #4 / 版本 #9 / 测试 #6 …）：KB 顶多靠"准确的文档"顺带 inform，**不 own、不扫描、不改造**。真正的修复是工程活，在 KB 范围外。
- **非目标**：不给 KB 加代码/架构噪点扫描器。（依据：taxonomy 结论 3「对账/重建类扫出来只是起点、无法外包给无脑系统」+ KB README 非目标「skill 是指令卡非运行时服务」+ 2026-06-10 一次把噪点做成项目级重型基建、被全部回滚的教训。）

## 改造一：把"减法 / 对账 / 重建"做成一等公民 ✅ 已落地 + 召回验证

三分尺子来自 taxonomy 结论 2，比"分类"更可操作。落到既有机制（纯指令层 SKILL.md）：

- **kb-curate** propose 给每条候选打「处置三分」标：减法（死链/纯重复）可偏自动 / 对账（失真/账实倒挂）须先判现实再纠正 / 重建（缺结构）只提议转交。
- **kb-doctor** 风险三档对齐：低 ≈ 减法 / 中 ≈ 对账 / 高 ≈ 重建——给分级补上理论依据。
- **验收（召回，非单元测试）**：新增**特征驱动**召回 case `kb-curate/.recall/noise-lens.yaml` + `kb-doctor/.recall/noise-lens.yaml`——给具体噪点特征（重复冗余/失真过期/无分层；安装链接缺失/状态倒挂/合并归档），看 agent 读 SKILL 会不会**自己用三分判对**（应用题，非复述）。live 各 2/2、decision +6。过程中召回当场抓出 SKILL 术语"性质"vs"三分"不一致并已修正。

## 改造二（已调整方向）：kb-scan-drift 砍至死路径单检查

原设想"把对账/drift 做成 KB 前沿"，实际评估 `kb-scan-drift` 后**反向收敛**：它原五项检查里，孤儿（substring 猜入链）、超龄无状态（与 consistency 的 status 检查重复 + 武断 90d）、结构耦合差集（substring 猜漏写、代码自承误报高）、行数预警（武断阈值）四项都是**披着检查皮的启发式/判断**——确定性脚本不该假装能判。

**处置：砍掉这四项，只留死路径（脏链）这一个能证伪的死事实。** 判断项（孤儿/陈旧/漏写/语义冗余）归 scan 子模式 Agent 语义抽查 + kb-doctor deep-check，验收走召回。连带删糊弄单元测试 `drift.test.mjs`（测 exit 码/json 形状/字段存在 = 套套逻辑）+ `package.json` 去 `test:drift`。

## Decision Log

- **D1** KB 不做噪点扫描器——只磨判断层。
- **D2** kb-recall 保持瘦，不加"架构感知/改造"职责；架构感知 = 对账保持文档真实后、recall 顺带读到的副产品。
- **D3** KB 拥有边界 = 文档债 + KB 自身健康；其余类型只通过准确文档 inform。
- **D4**（2026-06-11）确定性脚本只留**能证伪的死事实**（死路径）；启发式/判断项一律摘除，不在脚本里假装能判。
- **D5**（2026-06-11）prompt/指令层改动的验收 = **召回评测（.recall）**，不是单元测试；对提示词上单元测试 = 糊弄，已删 `drift.test.mjs`。召回 case 须**特征驱动**（给特征看会不会用机制判），不是复述机制。

## 已验证

- **召回**：`curate/doctor noise-lens.yaml` live 各 **2/2、decision +6**（特征驱动应用题）。
- **回归**：kb `check` 聚合 18 检查 0 错；policy 5/5；biome 干净；精简后 scan-drift 实跑正常。
- **召回机制澄清**：`source_ref`（SKILL）经 `lib/model-agent.mjs` 注入给 live LLM 作答；`context`（repo/global）与三分无关故不加载——不是污染，是源被载、无关层不载。

## 待办 / 残留

- [ ] **召回 infra 洞（独立基建问题）**：recall-eval runner 在本机未装依赖（缺 `yaml`，临时拷入才跑起来）；已有 `kb-curate/.recall/queue.yaml` 用多文件 `context.repo.path` 在旧 runner integrity FAIL（需更新 runner 或改单文件路径）。需单独修，不属本噪点改造。
- [ ] （可选）召回反例 case：加"判错位"负例，测它会不会误判（当前只有正例）。

## 更新时间

- 2026-06-10（创建：讨论收口——两条改造方向 + 边界收口 + 三条 Decision）
- 2026-06-11（账实校准：改造一标记已落地+召回验证；改造二由"对账前沿"**调整为**"砍 scan-drift 至死路径单检查"；补 D4/D5 + 已验证段 + 召回 infra 残留）
