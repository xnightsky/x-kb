---
name: kb-doctor
description: "DIAGNOSE KB health — run dedicated deterministic checks (consistency via kb-check-consistency.mjs, routing via kb-check-routing.mjs, topology via kb-check-topology.mjs, drift via kb-scan-drift.mjs), grade findings by risk (low=auto-fix via dedicated tool if exists, mid=dispatch kb-curate scan, high=verbal advice only), and forward actionable findings to the right handler. Normal entry is kb-routing or a **[kb-doctor]** manual request — go there FIRST if no chain is announced this turn; direct invocation is the exception and must carry its own announcement. Do NOT use for cleaning docs (kb-curate executes), writing plans (kb-plan), or external research (route via kb-routing to external source skills)."
sub_modes: [fast-check, deep-check, followup]
---

# KB Doctor

## Overview

KB 体系的诊断与警示者。**只诊断、分级、转交，不动文档内容**——确定性检查跑各专用独立脚本（`kb-check-consistency.mjs`、`kb-check-routing.mjs`、`kb-check-topology.mjs`、`kb-scan-drift.mjs` 等），语义级判断走 Agent 侧深诊断清单，处置按风险分级表分发（低=有专用工具时可自动修，中=联动 kb-curate scan，高=口头建议人批）。

警示载体：Agent 在诊断过程中以 `**[kb-doctor]**` 头输出问题摘要——警示头是统一口径（kb-recall 的冲突播报同用此头）。

## Invocation Announcement（调用宣告 · 第一动作）

> 触发链路宣告由 kb-routing 维护（强提示词机制见其 SKILL.md）；本 skill 进入后第一动作输出**一行调用宣告**——在跑任何脚本之前。AI 自主直调时在宣告里自带信号语境即可。

```text
**[kb-doctor]** deep-check · 按需调独立脚本: consistency → routing → topology → drift → Agent 侧深诊断
```

格式：`**[kb-doctor]** 子模式 · 接下来按序做哪几步`。

## When to Use

- 用户问"KB 哪里不一致""体检一下 KB""账实有没有漂移"。
- 其他 kb skill 报出 `**[kb-doctor]**` 冲突后需要系统性核查。
- 阶段收口/每周维护时的低频深检。

## When NOT to Use

- 实际清理/合并/修剪文档 → kb-curate（本 skill 只转交不执行）。
- 写计划或登记后续项 → kb-plan。
- 单纯读状态 → kb-recall。

## Sub-modes

| 子模式 | 触发信号 | 动作 | 频率 |
| --- | --- | --- | --- |
| fast-check | "体检 KB""哪里不一致" | 按需调独立检查脚本：`kb-check-consistency.mjs`（链接/status/superseded/manifest 路径）、`kb-check-routing.mjs`（触发词互斥/子模式覆盖/级联闭合）、`kb-check-topology.mjs`（拓扑对账）、`kb-scan-drift.mjs`（死路径侦察）+ Agent 侧 C2/C3 结构传感（TODO active ↔ plans status / superseded 未收口） | 按需 |
| deep-check | "深检""收口体检" | fast-check 全部 + bloat/naming 检查 + Agent 侧深诊断清单 | 低频：阶段收口或每周 |
| followup | 独立脚本已有发现 | 按风险分级表逐项处置 | 随发现 |

## 风险分级表（处置协议 · 与 kb-curate 联动）

| 级别 | 判定 | 处置 | 谁执行 |
| --- | --- | --- | --- |
| **低** | 纯机械、确定性、可逆（例如：skill 安装链接缺失） | 有专用修复工具时自动修，修完报告；doctor 本身不写文件，只转交 | 专用工具执行，doctor 不直接写盘 |
| **中** | 账面问题需语义甄别（一致性 fail、路由结构 fail、源探测不过、AGENTS 臃肿、命名不规范、**C2 状态倒挂、C3 废弃未标**） | 联动 kb-curate **scan**（只读出候选清单后停下）；源探测类则提示装回或本地关源 | Agent 自动调 scan（`curate_initiation: auto-scan` 档） |
| **高** | 改/删文档内容、改名、合并、归档 | 仅口头建议跑 kb-curate propose；**propose 人发起、execute 人批，闸门不变** | 人 |

三档与噪点处置三分同构（理论依据见 `${skills}/kb/docs/research/noise-taxonomy.md`）：**低≈减法**（确定性可删/可修，自动）、**中≈对账**（失真/倒挂，须语义甄别现实再纠正）、**高≈重建**（改结构/合并/归档，人判断）。

升降级铁律：低级自动修一旦出现误修（改了不该改的）→ 立即降档为全口头建议并回炉分级表。

C2 状态倒挂 / C3 废弃未标是「后置可达性 GC 压缩电路」的核心冲突自动触发判据（确定性结构传感，doc↔doc 对账；doc↔代码语义差归 N1、「该废而无人声明」归 N3，均非核心、脚本不判）。设计真相源：`${skills}/kb/docs/design/2026-06-09-kb-gc-compaction-circuit.md`。

## Agent 侧深诊断清单（deep-check 时逐项过，脚本无数据源的语义判断）

1. **业务 skill 涌现**：近期 `${plans}/`、`${research}/` 高频主题是否缺对应 skill 覆盖（业务定制用 `biz-` 前缀）？只提建议，固化决定走 kb-plan。
2. **账实倒挂抽查（doc↔代码 · N1 跨层语义漂移）**：对"对代码做账实断言的文档"——architecture 三件套、`${plans}/INDEX`、specs、AGENTS 模块描述段、guides 引代码段、roadmap、TODO 活跃项——抽查其自述的模块/包/文件清单、计数、时间戳 vs 实际 `packages/`+`src/` 树（内联 `ls`/Glob 取 ground truth）。三类 drift：①文档列着但代码已删（如 `@pkg/agent-loop`）②代码真有但"当前实现"段漏写 ③账面计数/时间戳失真。**安全阀**：只判"当前实现"性质段落（目标架构段允许超前、虚线画未来不算 drift）；历史/迁移/教学性提及已删模块不算 drift；判时"报告所见、不为偏差找借口合理化"，但拿不准→圈候选交人判、不自动断言。命中=中级对账→联动 kb-curate scan。（TODO↔代码/提交 是本项的一个实例，参考历史教训：P1 账面倒挂；确定性 diff 猜漏写=06-10 ADR 已砍。）
3. **description 触发面互踩**：新增 skill 后各 description 是否出现宽窄打架（behavior-test 路由层掉分是硬信号）。
4. **警示疲劳**：hook 警示是否反复出现同一中/高级项而无人处置 → 提请用户拍板。
5. **语义冗余（N3，GC 压缩入料）**：同一心得是否被多篇明细重述（跨文件语义重复）？只圈候选、不自动触发（量大易误判，属非核心）；交手动 GC 压缩处置（kb-curate 无损降级）。不预判"包装"——是否冗余是回收时判决。设计见 `${skills}/kb/docs/design/2026-06-09-kb-gc-compaction-circuit.md`。
6. **skill 描述面膨胀（常驻面，拆/堆 post-hoc 入料）**：跨 skill 的 description 是否出现同款模板（同一段边界警卫语付多遍 → 合并候选），或某 SKILL.md 正文胖到混职责（→ 下沉 `references/`）？常驻 description 改动影响每个 session、量小但敏感——只圈候选、不自动；交 kb-curate「技能描述面」分型处置（人批）。**默认堆、拆/合是回收时判**，不在造 skill 时写时预判（ADR-2）。设计见 GC 压缩电路。

## Path Resolution

正文中 `${key}` 变量解析同族约定：`node skills-def/kb/cli/kb-resolve.mjs <key>`；缺省见 `cli/lib/kb-manifest.mjs`。

## Handoff

| 条件 | 交接目标 | 必传字段 |
| --- | --- | --- |
| 中级发现需出候选清单 | → kb-curate（scan） | findings[]（级别+检查名+描述）、来源（hook/手动） |
| 发现需登记后续项/计划 | → kb-plan | finding 摘要、建议处置、风险级 |
| 判定需要历史依据 | → kb-recall | question、candidate_files[] |

## Boundaries

- 不写、不删、不改任何文档内容；低级自动修只在对应专用工具存在时才可做；doctor 本身不写文件，只转交。
- 确定性检查以各独立脚本（`kb-check-consistency.mjs` 等）的输出为判定依据；Agent 不绕过专用工具结果自行断言。
- 不绕过 kb-curate 的 propose 人发起/execute 人批闸门。
- deep-check 是低频动作，不自动触发。

## Verification Protocol

验收协议见 `skills-def/kb/docs/subagent-replay-protocol.md`。

---

⚠️ **现在的第一动作**：先输出 `**[kb-doctor]**` 一行调用宣告，然后才允许跑第一个脚本。
