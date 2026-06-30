---
status: active
created: 2026-06-23
---

# N1 文档↔代码账实对账（语义传感）

> 状态：设计已批（brainstorm 2026-06-23），待 writing-plans 出实施计划。本文是设计真相源，不含实现代码。
> 方案选型：**A · 纯语义清单（零新脚本）**，否决 B（薄数据供给器）/ C（确定性探针重生）。

## 背景

一次 `/kb-curate` 暴露出一类 KB 自身**没有任何传感入口**的漂移：**主结构/架构文档与代码现实账实倒挂**。

实测（2026-06-22~23）：

- `docs/architecture/agent-software.md`「当前实现」段漏写 6 个**真实存在**的包（`pi-ask-user-interface` / `pi-ui-bridge` / `pi-todo-interface` / `pi-hermes-ysettings` / `pi-native-search-ysettings` / `pi-memory-ysettings`），且仍列着 2026-06-15 **已物理删除**的 `@pkg/agent-loop`，时间戳停在 06-06。
- `docs/architecture/README.md`：包计数写 14（实际 18）、目录树含已删的 agent-loop、模块职责表同步缺 6 包。
- `docs/plans/INDEX.md`：实有 41 份计划，表只列 35、统计自报"可检索 38"（INDEX↔plans 文件账实差）。

为什么没人发现——三层都没接上这类判断：

1. `kb-scan-drift.mjs` 只查**一件能证伪的死事实**：结构文档正文引用的仓内路径是否存在（脏链/挂已删包），且**显式排除 `@pkg/` 别名**。"文档漏写真实模块""列已删 `@pkg/` 包"都不在它射程内。
2. `kb-doctor` deep-check「Agent 侧深诊断清单」第 2 项「账实倒挂抽查」**只盯 TODO 活跃项↔代码/提交**，不覆盖架构文档/INDEX/specs↔代码目录。
3. **`doc↔代码语义差`这层漂移至今无传感家**：GC 压缩电路把它命名为 **N1·跨层语义漂移**（"文档说 A、代码做 B → 只报不自动"）却归"非核心"未接入；调研 `drift-detection.md` 早已论证"**漏写型漂移只有启发式/语义层能覆盖**""架构文档 vs 整仓结构的语义校验需自建"，但**落地家一直空着**。

这次能查出来，全靠人点名 + 手派子代理。能力没沉淀=下次还得靠人盯。

### 为什么不走确定性脚本（守 ADR）

"文档 diff 代码、自动标漏写/多余"正是 **2026-06-10 `noise-treatment-lens.md` ADR 明令砍掉的「结构耦合差集」**——判据"代码自承误报率高、披着检查皮的启发式"。文档合法地不必提及每个包；目标架构段允许超前现实；历史/迁移段合法提及已删模块。这些都让确定性 diff 必然误报。故 N1 的传感家**只能是语义层**（agent 判断），不是脚本。这与 KB 系既定哲学一致：信 AI 语义别枚举、找总闸别特判、反过度工程。

## 结论 / 规则

### 三处落点（拓总闸，不加特例）

1. **kb-doctor deep-check「Agent 侧深诊断清单」第 2 项 —— 拓宽，不新增。**
   现项「账实倒挂抽查：TODO 活跃项 vs 代码/提交」是 N1 的一个特例。改写成通用 **N1「doc↔代码账实对账」**，TODO↔代码降为其中一个实例。这是把"找总闸不特判"用在清单本身——不并排再加一个专管架构文档的第 7 项。

2. **kb-curate SKILL.md —— 配处理端指针。**
   - 分型协议表「架构/`${guides}/`」行：在"标 stale/校准结构段落"旁补**怎么发现**——scan/propose 时把这类文档与 `packages/`+`src/` 实际树做 N1 对账。
   - scan workflow 第 2 步（轻语义抽查）现只吃 scan-drift 候选；补一句：对"对代码做账实断言的结构文档"**主动**做 doc↔code 抽查，不依赖 scan-drift 先报（堵上"scan-drift 干净→啥也不发生"的盲区）。

3. **drift-detection.md（+ GC 压缩电路 N1 定义处）—— 给这层补"落地家"。**
   `drift-detection.md` 把"架构文档↔整仓结构"的语义校验标为 S4 推断/需自建——补一条：该层已在 deep-check 落地（**语义传感、非生成式 diff**）。GC 压缩电路 N1 定义处按其既有 inline-校准 体例补注：N1 已接 deep-check 语义传感家（仍"只报不自动"）。

### 方法（给意图+场景，不枚举）

deep-check 时 agent 的可操作流程：

1. **取 ground truth**：内联 `ls packages/`、`ls src/`、看 `pnpm-workspace.yaml` / `settings.example.yaml` 扩展挂载点。
2. **抽查对代码做账实断言的文档**：architecture 三件套、`plans/INDEX`、specs、AGENTS 模块描述段、guides 引代码段、roadmap——核其自述的模块/包/文件清单、计数、时间戳 vs 现实。
3. **三类 drift**：文档列着但代码已删（如 `@pkg/agent-loop`）；代码真有但"当前实现"段漏写（如漏 6 包）；账面计数/时间戳不符（14 vs 18、停 06-06）。

### 安全阀（"宽范围"成立的前提，防误报）

- **只对"当前实现"性质的段落判账实差**；"目标架构段"允许超前现实（虚线画未来），不算 drift。
- **历史/迁移/教学性提及已删模块不算 drift**（CROSS-CUTTING 历史契约段显式提 `@pkg/agent-loop` 是合理的）。
- 拿不准 → **圈候选交人判，绝不自动断言**。
- **反合理化（防漏报，与上面防误报两端平衡）**：判 N1 时显式自我约束"**报告所见、不为偏差找借口**"——`drift-detection.md` 实战教训：LLM 审计的典型失败是替违规合理化。对目标架构段/历史段宽容，但对"当前实现段"的真账实差不许开脱。

## 流程与判定（闸门不变）

N1 = 对账 = 中级：

```
deep-check 圈 N1 候选 → kb-curate scan(只读出候选停下) → propose(人发起) → 人批 → execute(更新文档/标 stale/superseded)
```

deep-check 仍**低频**（阶段收口/每周），不进每 session hook；propose 人发起、execute 人批，全不动。

## 验收

1. **.recall 召回评测夹具**（KB 系语义行为走召回评测、不走单测）：给 kb-doctor deep-check 场景加具名裁决用例——
   - GREEN：架构文档"当前实现"段漏写真实包 / 列已删包 / 计数失真 → 应圈出 N1 候选。
   - RED（防误报）：目标架构段虚线画的未来模块、历史契约段提已删包 → **不得**报 drift。
2. **Dogfood 首跑**：跑新清单项须复现本会话手查的发现（agent-software.md 漏 6 包+列 agent-loop、README 计数 14 vs 18、specs l3.1 历史档、INDEX 漏登记 6 计划、4 减法候选、死包）。复现不到=机制没接通。

## 首跑修复清单（走 kb-curate execute，人批）

- `agent-software.md`「当前实现」段 + `README.md` + `CROSS-CUTTING.md`：删 `@pkg/agent-loop`、补 6 包、改包计数 14→18、更新时间戳。
- specs：`2026-04-19-l3.1-agent-loop-extraction-design` 标历史档 + `superseded_by` 指针；`2026-06-20-pi-todo-interface-design` 状态行改"已实现"。
- `plans/INDEX.md`：补 6 份漏登记计划、重算统计（这条也是 N1：INDEX↔plans 文件）。
- 4 减法候选按删除梯度：`l3-6-verification-record` / `session-kit-persistence-study` / `skill-schema-prior-art` 归档；`l5-0-use-chat-adapter-harness` **硬删前再 grep 复核入链**。
- 死包 `@pkg/pi-memory-ysettings`：**curate 不碰代码**——只上报 + 转 kb-plan 记一笔（代码清理越界）。

## 边界 / 非目标（YAGNI）

- 零新确定性脚本（A 的核心，守 2026-06-10 ADR）。
- 不把"宽"做成全文档每次自动扫——只在 deep-check 抽查。
- 不碰代码、不动 propose/execute 闸门、deep-check 不进 hook。

## 改动文件清单（机制部分）

| 文件 | 改什么 | 职责 |
|---|---|---|
| `skills-def/kb/kb-doctor/SKILL.md` | 拓宽深诊断清单第 2 项为通用 N1 | 传感器（何时/怎么发现）|
| `skills-def/kb/kb-curate/SKILL.md` | 分型协议表 + scan workflow 补 doc↔code 对账指针 | 处理端（怎么 propose/execute）|
| `skills-def/kb/docs/research/drift-detection.md`（+ GC 压缩电路 N1 定义处补注）| 语义层"落地家"从 S4 推断→已落地；N1 接传感 | 调研/类型学 |
| `skills-def/kb/docs/design/2026-06-23-n1-doc-code-reconciliation.md`（本文）| 设计真相源 | 决策 |
| kb-doctor `.recall` 夹具（既有位）| 加 GREEN/RED 用例 | 验收 |

> 执行注：改 SKILL.md 后需按钩子约定同步已装副本（`.claude/skills`、`.agents/skills`）+ bump 版本——落到实施步骤。

## 关联

- 漂移检测三层 + 写错vs漏写不对称 + 反合理化指令（本机制的调研根）：`${skills}/kb/docs/research/drift-detection.md`
- N1/N3 定义 + GC 压缩电路（N3 同构先例、deep-check 喂入模式）：`${skills}/kb/docs/design/2026-06-09-kb-gc-compaction-circuit.md`
- 噪点总图（减法/对账/重建三分）：`${skills}/kb/docs/research/noise-taxonomy.md`
- 否决的确定性路线 / 砍删史：`${skills}/kb/docs/plans/2026-06-10-noise-treatment-lens.md`
- 传感器现状：`${skills}/kb/kb-doctor/SKILL.md`「Agent 侧深诊断清单」
