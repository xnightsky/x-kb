# KB 体系：比对与建议

## 当前状态 vs 业界标准

| 维度 | 当前状态 | 业界标准 | 差距 |
| --- | --- | --- | --- |
| 触发路由 | 3 入口、覆盖 5/13 场景（38%） | 场景分类 + 深度分级 + 反向指引 | 缺分析型/报告型/感知型触发 |
| 召回精度 | 无指标、无回归基线 | RAGAS 指标 + replay 测试 | 完全缺失 |
| 目录可移植性 | 硬编码路径 | 约定 + manifest 双层 | 缺 manifest 层 |
| 知识时效性 | 无时效标记 | status frontmatter + TTL 衰减 | 完全缺失 |
| 成本控制 | L0-L4 分级已有但无上限 | 深度自适应 + 文件数上限 + 缓存 | 缺约束机制 |
| 冲突检测 | `**[冲突提示]**` 纯主观判断 | 结构化校验 + 写入时检测 | 缺自动化检测 |
| 效果验证 | 无 | replay + A/B + 边界 case | 完全缺失 |

---

## 触发路由

### 覆盖度现状

已覆盖（5/13）：实现功能、技术选型、写执行计划、修 Bug、调研

未覆盖（8/13）：根因分析、风险评估、方案评估、阶段总结、复盘、边界感知、确信度验证、业务理解

### 子模式扩展设计

**kb-recall 增加 4 个子模式**：

| 子模式 | 职责 | 触发场景 |
| --- | --- | --- |
| 边界感知 | 进入新目录时加载局部规则和上下文 | 进入 demos/*/、packages/*/ |
| 确信度验证 | Agent 不确定时主动查证 | 出现"可能""大概""不确定" |
| 历史追溯 | 追溯某个决策的来龙去脉 | "为什么""当初""历史原因" |
| 业务理解 | 理解模块职责和设计意图 | "这个模块是干什么的""架构" |

**kb-plan 增加 2 个子模式**：

| 子模式 | 职责 | 触发场景 |
| --- | --- | --- |
| 阶段总结 | 收集当前阶段完成情况和验证记录 | "总结""收口""汇报" |
| 复盘输出 | 对比原始目标与实际结果 | "复盘""回顾""教训" |

**kb-external 增加 1 个子模式**：

| 子模式 | 职责 | 触发场景 |
| --- | --- | --- |
| 方案对比 | 搜索业界做法用于 trade-off 分析 | "哪个方案好""对比""trade-off" |

### 其他建议

- 召回深度分级 L0-L4 保留，每层明确触发条件
- 增加反向指引：机械操作、确信度充足、重复召回、用户拒绝时不触发

---

## 召回精度

- 建立 replay fixture：`{input, expected_files, forbidden_files}` 做回归断言
- 召回结果附带 source tracking（读了哪些文件、为什么读）
- 定期抽检：随机取历史会话评估召回质量
- 当前验证成熟度：L0（无验证），目标先到 L1（replay fixture）

**技术可行性注意（review 校准）**：
- kb-* skill 是纯 Markdown，Agent 执行路径有不确定性，“断言读了哪些文件”需要 observability hook
- 可行路径 A：包装 `read` tool，记录调用日志（需 Pi 扩展支持）
- 可行路径 B：Pi session artifact 导出（待确认 Pi 是否提供）
- 可行路径 C：LLM-as-Judge 事后评估（不做实时 trace，用输出反推召回范围）
- **建议**：P0 启动前先做 2h Spike 确认可行路径，否则工作量估算可能偏差 2-3x

---

## 目录可移植性

引入 `.kb-manifest.yaml`：

```yaml
version: 1
paths:
  rules: "."
  panel: "."
  plans: "docs/plans"
  research: "docs/research"
  roadmap: "docs/roadmap"
  guides: "docs/guides"
  skills: "skills-def"
triggers:
  boundary_enter:
    - "demos/*/"
    - "packages/*/"
```

原则：
- 没有 manifest 时回退到当前硬编码约定（零破坏）
- 只有路径可配，职责语义不可配
- 声明的路径不存在时明确报错
- 渐进式采用——先只支持 paths 映射

---

## 知识时效性

- plans/research 加 frontmatter `status: active | archived | superseded`
- kb-recall 读取时按 status 过滤，默认不加载 archived
- 可选：召回时显示 `[stale: 90d+]` 警告，让 Agent 自判是否可信
- TODO.md 存在即代表有活跃项（已有约定），plans/ 下旧文件缺乏状态标记是当前最大缺口

---

## 成本控制

- 每层设文件数上限：L1 ≤ 5、L2 ≤ 10、L3 ≤ 20
- 超过上限时强制截断并报告"未完全召回，已读 N/M"
- 同 session 内已读文件缓存，不重复计入成本
- 当前 L0-L4 分级已是正确方向，缺的是硬性约束而非设计

---

## 冲突检测

增加结构化检测（可脚本化）：
- TODO.md 与 plans/ 的链接完整性（声明的计划文件是否存在）
- plans/ 内部 status 与 TODO.md 是否一致（TODO 有但 plan 已 archived）
- AGENTS.md 规则与实际代码行为的偏差（需要测试辅助，长期目标）

可用 `pnpm run kb:check-consistency` 脚本化前两项。

---

## 效果验证

- 最小可行：replay fixture + 断言脚本
- 进阶：每次 kb-* skill 改动后跑 replay 回归
- KP 专项：拿一个完全不同结构的项目做 smoke test
- 长期：RAGAS CI 集成

---

## 完成状态（截至 2026-06-02）

> 原始 P0–P3 优先级表已基本落地，下表取代旧表记录实际状态（历史估时见 git history）。

| 原建议项 | 状态 | 落点 / 说明 |
| --- | --- | --- |
| replay 测试框架 | ✅ 完成 | `tests/run-replay.mjs`（lint）+ `run-behavior-replay.token.ittest.mjs`（多模型动态基准）|
| 知识时效性 frontmatter | ✅ 完成 | 35/35 计划补 `status`；Freshness 识别 active/done/archived/superseded；`kb-check-consistency` 覆盖率告警 |
| `.kb-manifest.yaml`（+ `kb-resolve.mjs`）| ✅ 完成 | manifest + `helper/kb-resolve.mjs`，正文路径变量化 |
| 触发路由扩展（13 场景）| ✅ 完成 | 三 skill 子模式覆盖 13 场景 |
| 冲突检测脚本 | ✅ 完成 | `helper/kb-check-consistency.mjs` |
| 召回 source tracking | ✅ 完成 | kb-recall `Source Tracking` 段（指令级）|
| 子模式实现 | ✅ 完成 | recall×4 / plan×4 / external×3 |
| 成本控制上限 | ◔ 部分 | 深度分层 + 懒扫描 + `policy` 档位可配；硬上限仍是软约束（skill 纯 Markdown，无运行时强制）|

新增（超出原建议，2026-06-02）：

| 项 | 状态 | 落点 |
| --- | --- | --- |
| 召回档位配置化 | ✅ 完成 | `.kb-manifest.yaml` `policy:` 段 + kb-recall 懒扫描；详见 [`../effort-and-depth-layers.md`](../effort-and-depth-layers.md) |
| behavior 执行努力判分 | ✅ 完成 | harness 新增 `would_run_scan_decisions` / `recall_ceremony` 硬判分维度 |

已决策不做：

- **硬成本上限**：需改 skill-runtime，违背"不碰 runtime"边界；软约束（深度分层 + 档位）在纯 Markdown skill 约束下已是上限，**暂保持不做**。
- **重型 CI（GitHub Actions 等）**：项目无现成 CI 基础设施，不为 kb 单独引入。三道免费校验聚合在 kb 包内（`@skill/kb` 的 `check` 脚本 = consistency + routing + fixture-lint），仓库根 `pnpm -F @skill/kb run check` 或 `cd skills-def/kb && pnpm run check` 一条命令跑即可，**不在根 package.json 注册**（保持 kb 自包含）。2026-06-03 决策。

已落地：

- Freshness 的**动态行为测试**：基于现有 behavior ittest harness 扩 `freshness` 判分维度 + `recall-freshness.yaml` fixture，验证召回历史计划时按 status 排除 superseded/archived（确定性判分，2026-06-03）。

## 2026-06 对标刷新（新一轮建议来源）

滚动业界对标收录在 [industry-refresh-2026-07.md](industry-refresh-2026-07.md)，两层：
- **Part I（2026-07 竞品与价值评估）**：三层竞品全景（Agent Memory 框架 / 原生 harness / 平台规则）+ 差异化判定（**④ 确定性校验 + recall-eval** 与 **⑥ 持续注意力机制 resync**〔`routing-hook-resync` 抗漂移再注入〕为已兑现头号护城河，二者同源；**场景库经专项审查（含 CLI+Hooks 架构校正）**——确定性预路由业界有量化价值；x-kb 用 CLI 确定性匹配、零 tools，**绕开了 tool-count 退化**（撤回上一版拿 tool 拐点压它的错套），判"概念成立·架构对路·运行时价值未证（CLL 调用靠自觉 + 链谱零采纳），需补调用率/采纳率度量去证"；只对"按 description 懒加载"的分发管道做减法）+ Bitter Lesson 双方证据（Letta Code 59.1% vs 41.6% 反证 + Drift No More 2510.07777 作"控制结构性属性不被模型吞"的反例）+ 值不值得投入的裁决（作团队级知识工程纪律值得、作商业产品不值得）。
- **Part II（2026-06 机制级对标）**：**32 项尚未吸收的优化点**（路由/召回/写入协议/治理/测试五组），含横切结论、负面结论（语义矛盾轻量检测无解、LoCoMo 数字不可信等）与 x-promptkit recall-eval 的 S0 回抄对照。

落地切口待 roadmap 裁决，本文件完成状态表不预先吸收。

## 更新时间

- 2026-07-12（对标指针 → industry-refresh-2026-07.md：并入 Part I 竞品与价值评估，后缀 2026-06 → 2026-07）
- 2026-06-06（加 2026-06 对标刷新指针 → industry-refresh-2026-06.md）
- 2026-06-02（优先级表 → 完成状态：多数 P0–P3 已落地；新增档位配置化 / 执行努力判分；标注仍未做项）
- 2026-05-29（review 校准：修复重复段落、补充 replay 可行性注意、harness 优先级表去重）
- 2026-05-29（补充：manifest harness 封装建议、拓扑设计引用）
- 2026-05-28（创建）

---

## 写入机制

详见 `write-mechanism.md`。核心结论：

**读可以激进自动化，写必须保守。**

当前本体系的写入是纯人工触发（模式 1），这实际上是正确的默认策略。建议渐进式引入自动化：

| 写入类型 | 当前 | 建议 | 风险 |
| --- | --- | --- | --- |
| 决策落地（plans/TODO） | 人工触发 | 保持人工触发 | 自动化会写入废话 |
| 调研沉淀（research/） | 人工触发 | 保持人工触发 | 自动化缺乏信源校准 |
| 规则更新（AGENTS.md） | 人工触发 | 保持人工触发 | 最高风险写入 |
| 纠正学习 | 无 | **可自动化**：Agent 被纠正时自动记录 | 低风险，类似 Claude Auto Memory |
| 边界上下文缓存 | 无 | **可自动化**：进入新模块时自动缓存摘要 | 低风险，不污染正式文档 |
| 冲突日志 | 无 | **可自动化**：发现冲突时自动记录 | 中风险，需要结构化格式 |
| 阶段收口 | 人工触发 | **改为人工触发 + Agent 执行** | 类似 Cline `update memory bank` |

实施顺序：
1. 先不动当前的人工写入流程（已证明有效）
2. 先加“纠正学习”自动写入（最低风险、最高收益）
3. 再加“边界缓存”和“冲突日志”
4. 最后考虑“阶段收口”的半自动化

---

## Manifest Harness 封装

详见 `manifest-harness.md`。结论：

- **需要 harness 封装**，不让 skill 直接解析 YAML
- 业界主流做法：路径解析是基础设施的事，Agent/LLM 不应直接解析配置文件
- Step 1：`helper/kb-resolve.mjs`（~30 行，不改 skill-runtime）
- Step 2（可选）：集成到 skill-runtime，用模板变量注入路径
- 收益：消除 3 个 skill 的重复解析逻辑、减少 Agent token 消耗、manifest 升级时只改一处

harness 封装（`kb-resolve.mjs`）已完成。各项当前状态见上方「完成状态（截至 2026-06-02）」，不再单列重复的优先级表。
