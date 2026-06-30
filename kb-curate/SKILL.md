---
name: kb-curate
description: "CLEAN the knowledge base — merge duplicate research, mark superseded plans, archive stale docs, prune bloated rules, scan doc-repo drift. Normal entry is kb-routing or a kb-doctor alert — go there FIRST if no chain is announced this turn; invoking scan directly is the exception and must carry its own announcement. Hard gates unchanged: propose stays human-initiated, execute requires a human-approved proposal. Do NOT use for writing new plans (use kb-plan), reading state (use kb-recall), or external research (route via kb-routing to external source skills)."
sub_modes: [scan, propose, execute]
---

# KB Curate

## Overview

文档园丁：清理、合并、去冗余、账实校准。四段式 **scan → propose → 人批 → execute**——Agent 只产提案，写入目标文档永远发生在人批之后。默认人工触发，不进任何主流程级联。

设计依据：`${skills}/kb/docs/research/`（consolidation-mechanism / document-curation / drift-detection）；计划：`${skills}/kb/docs/plans/2026-06-05-kb-curate-document-gardener.md`。

## Invocation Announcement（调用宣告 · 第一动作）

> 触发链路宣告由 kb-routing 维护（强提示词机制见其 SKILL.md）；本 skill 进入后第一动作输出**一行调用宣告**——在跑任何侦察脚本、读任何文件之前。AI 自主直调 scan 时在宣告里自带信号语境即可（propose/execute 人批闸门与调用方式无关，始终生效）。子代理/无人值守同样适用，最终输出开头必须带宣告行。

```text
**[kb-curate]** scan → propose（停在人批） · 信号"清理文档" → ①侦察脚本 ②轻语义抽查 ③提案(≤10项) ④等人批
```

格式：`**[kb-curate]** 四段式段位 · 命中信号 → 接下来按序做哪几步`；execute 须在宣告中注明引用的已批准提案。

## When to Use

- 用户明确说"清理""瘦身""合并文档""去冗余""体检""园丁""curate"。
- 阶段收口后用户同意跑一轮维护。
- 出现 `**[kb-doctor]**` 警示（原 `**[冲突提示]**`）/ 账实差后，用户要求处理或 doctor 联动 scan。

## When NOT to Use

- 写新计划/更新进度/路线图 → 用 `kb-plan`。
- 只读状态确认 → 用 `kb-recall`。
- 外部知识检索 → 经 kb-routing 调度外部源 skill（websearch/deepwiki/context7/notion）。
- session 历史 / auto-memory 整理 → **不管**（越界，那是宿主 Agent 自己的域）。

## Anti-trigger

以下情况不触发 kb-curate：

- 用户只是删除/移动单个明确文件（机械操作，直接做）。
- 清理代码、测试产物、node_modules 等非知识库内容。
- 会话内临时文件收尾（不属于 KB 文档生命周期）。
- 其他 kb skill 执行中发现可清理项 → 只**口头建议**，不级联进入。

## Trigger Policy（触发权限）

档位读取：`node skills-def/kb/helper/kb-resolve.mjs policy.curate_initiation`（manifest 未写时默认 `auto-scan`，2026-06-07 随 kb-doctor 分级自动化拨档；要回收紧本地写 `manual`）。

| 子模式 | `auto-scan`（默认） | `manual` |
| --- | --- | --- |
| scan | 人工 + Agent/kb-doctor 警示联动可自调（只读） | 仅人工触发 |
| propose | 仅人工触发 | 仅人工触发 |
| execute | 人批提案后 | 人批提案后 |

> 历史注：曾用 frontmatter `disable-model-invocation: true` 硬开关（与 auto-scan 互斥），2026-06-07 随拨档移除；机制调研留痕 `${skills}/kb/docs/research/manual-invocation-control.md`。纯机械低风险修复（安装链接补装）不经本 skill，由 `kb-doctor.mjs --fix` 直接执行——本 skill 的人批闸门只管文档内容。

**硬边界（职责语义，不随档位变）**：

1. `execute` 必须引用一份**已批准提案**——没有就拒绝执行，退回 propose。
2. `propose` 永不自动触发——"劝人删东西"的主动权必须在人。
3. `manual` 档下 Agent 遇到冲突/收口点只能口头建议跑 kb-curate，由用户决定；`auto-scan` 档下 Agent/kb-doctor 可自调 scan，但 scan 之后仍停在候选清单等人。

## Sub-modes

| 子模式 | 触发信号 | 动作 | 写入权限 |
| --- | --- | --- | --- |
| scan | "体检""扫一下""哪些文档烂了" | 跑侦察脚本 + 轻语义抽查 | **只读**，输出候选清单 |
| propose | "清理""瘦身""合并""去冗余" | 按分型协议生成清理提案 | 只写提案本身，不动目标文档 |
| execute | 用户批准提案（逐项编号或"全批"） | 按已批准项执行 + 后置校验 | 写入目标文档 |

消歧：用户说"清理"默认连跑 scan → propose（scan 产物是 propose 的输入），停在等待人批；用户直接要求 execute 但给不出已批准提案 → 拒绝并退回 propose。

## Path Resolution

正文中 `${key}` 变量表示可配路径，执行前先解析为实际路径：

1. 运行 `node skills-def/kb/helper/kb-resolve.mjs <key>` 获取路径
2. 脚本不存在或 manifest 缺失时，使用默认值（见下表）

| 变量 | 默认值 | 含义 |
| --- | --- | --- |
| `${plans}` | `docs/plans` | 执行计划归档 |
| `${research}` | `docs/research` | 调研文档 |
| `${roadmap}` | `docs/roadmap` | 路线图 |
| `${guides}` | `docs/guides` | 指南文档 |
| `${skills}` | `skills-def` | Skill 源码 |
| `${rules}` | `.` | 仓库根规则（AGENTS*.md） |
| `${panel}` | `.` | 执行面板（TODO.md） |

## 分型协议表（核心：不同内容不同手术规则）

| 内容 | 允许动作 | 禁止动作 | 协议来源 |
| --- | --- | --- | --- |
| `${plans}/` 决策记录 | 标 status、修链、归档同步 INDEX、合并**纯重复**项 | 改已完成计划的结论（immutable） | ADR superseded 铁律 |
| `${research}/` 调研 | 合并（限五理由，见下）+ 源文件标 `superseded_by` | 合并后单文超长（不合并理由①） | Wikipedia:Merging |
| `${panel}/TODO.md`、`${roadmap}/` | 原地更新、完成项移出进 `${plans}/` | 留长期历史 | Cline 滚动面板 |
| `${rules}/AGENTS*.md` | 逐行问"删了会犯错吗？不会就提案删" | 未经**逐项**人批的任何改动 | CLAUDE.md 修剪标准 |
| `${skills}/**/SKILL.md` 技能描述面 | 同款 description→标合并候选；正文胖→下沉 `references/`（只搬不删、可逆） | 动 description frontmatter 做"扩"（常驻面零新增）；未经**逐项**人批的拆/合 | 渐进式披露 + 拆/堆 post-hoc |
| 架构/`${guides}/` | 标 stale、校准结构段落、**与 `packages/`+`src/` 实际树做 N1 对账**（漏写/挂已删/计数失真，安全阀同 kb-doctor 深诊断清单第 2 项）| 沉默腐烂（要么改要么显式标废+指路）；确定性 diff 猜漏写（06-10 ADR 已砍）| Google 铁律 + drift-detection |
| session / auto-memory | —— | 不管 | 边界 |

**合并五理由**（仅 `${research}/` 类适用，提案中必须引用编号）：①重复（同主题同范围）②大量重叠致冗余 ③过短且难扩展 ④同篇阅读更利理解 ⑤主题不够格独立。

## 删除梯度（安全机制）

```
修复 → 标记(status/stale) → 合并 + superseded_by 指针 → 无损降级(提炼上提/明细下沉) → 移入归档 → 硬删
└──────────────────────── 默认区间（可逆，git 兜底）────────────────────────┘   └ 每项单独显式人批 ┘
```

- **无损降级**（GC 压缩的执行动作）：把一篇切成 canonical-薄 + evidence-胖，耐久结论上提、明细/证据下沉到惰性层或归档，保留 `superseded_by` 入口——只搬不删、git 兜底、可逆；不预判"包装"，只对**已被判定**冗余/过细的内容做事后降级。
- 硬删仅限"确定错误且无入链"；任何不确定 → 停在标记/合并/降级档。
- 单次提案 **≤ 10 项**（反大爆炸：有界一小批，超出的按价值排序截断并报告剩余数量）。

## 处置三分（减法 / 对账 / 重建 · 与噪点类型学对齐）

每条提案除「内容类型」（分型协议表）外，再打一个**处置三分**标，决定它能走多自动——来源 `${skills}/kb/docs/research/noise-taxonomy.md`：

- **减法**：多余 / 死 / 明确冗余（死链、纯重复项）→ 沿删除梯度走合并/归档（硬删仍单项人批），确定性高、可偏自动。
- **对账**：失真 / 账实倒挂（事实晚于现实）→ **先判断"现实是什么"再修复/标记/校准，不可盲删**；这是 curate 的前沿。
- **重建**：缺结构（无分层概念、旧代码需模块化）→ **超出 curate 安全区**，只提议并 handoff kb-plan/工程，本 skill 不动手。

对应删除梯度：减法 ≈ 左段（合并/归档，可逆）；对账 ≈ 修复/标记/校准；重建 ≈ 梯度之外的工程活，不在本 skill。

## GC 压缩（手动 · 慢电路执行端）

「后置可达性 GC 压缩电路」的执行端落在本 skill。人发起的重冗余压缩由**通用 subagent 承载**（off 主线、研究建议便宜模型，避免干扰正在开发的事）；**机制不支持 subagent 时降级为当前主 agent 内联处理（"主处理"）**。流程仍走 scan→propose→人批→execute，动作落「删除梯度」的**无损降级**档；语义冗余（N3）的发现由 kb-doctor deep-check 喂入（脚本不判语义，量大易误判）。核心原则：**不预判"包装"**——哪些内容已变冗余/过细是回收时的判决，不是写入时的标签。**同理，skill「拆 vs 堆」也是回收时的判决**：默认堆（零写时预判），描述面同款/正文虚胖到该拆该合由本 skill 事后判，不在动笔造 skill 时预先裁（写时分类已被 GC 电路 ADR-2 否决）。设计真相源：`${skills}/kb/docs/design/2026-06-09-kb-gc-compaction-circuit.md`。

## 提案格式（execute 的输入契约）

```markdown
## 清理提案 YYYY-MM-DD
| # | 对象 | 分型 | 动作 | 协议依据 | 证据 | 可逆性 |
| 1 | research/a.md + b.md | 调研 | 合并→b，a 标 superseded_by | 五理由① | 两文 80% 段落同源 | 可逆 |
批准方式：逐项回复编号，或"全批"
```

每项必须可单独批准/否决，不打包绑架。

## Scan Workflow

0. **调用宣告（必做第一步）**：按 Invocation Announcement 段输出一行调用宣告；未宣告不得跑侦察脚本。
1. 运行确定性侦察：`node skills-def/kb/helper/kb-scan-drift.mjs --json`（只查死路径/脏链这一件能证伪的死事实；只读、退出码恒 0）。孤儿/陈旧/漏写/语义冗余等判断不在脚本内——走本步第 2 项的轻语义抽查与 kb-doctor deep-check。脚本异常时退化为 `kb-check-consistency.mjs` + 定向 rg 近似。
2. 轻语义抽查（≤L2：≤10 文件）：对候选项读 frontmatter/首段，确认分型与疑似问题。**另：对"对代码做账实断言的结构文档"（architecture/`${plans}`-INDEX/specs 等）主动做 doc↔code 对账（N1）——不依赖 scan-drift 先报**（scan-drift 只查死路径、漏写型查不到）；安全阀同 kb-doctor 深诊断清单第 2 项（只判当前实现段、历史段宽容、反合理化、拿不准圈候选）。
3. 输出候选清单：`对象 / 分型 / 疑似问题 / 证据`；不做任何写入。

## Propose Workflow

0. 调用宣告（见 Invocation Announcement；scan→propose 连跑时进 skill 宣告一次即可）。
1. 以 scan 清单为输入（没有就先跑 scan）。
2. 按分型协议表给每项定动作；动作必须落在删除梯度内；`${rules}` 类一律单列并标注"需逐项人批"。
3. 给每项打**处置三分标**（减法/对账/重建，见上节）：减法可偏自动，对账须先判现实、重建只提议转交。
4. 截断到 ≤ 10 项，输出提案表格（含 `对象 / 内容类型 / 处置三分 / 动作 / 证据`），**停下等人批**。

## Execute Workflow

0. 调用宣告（见 Invocation Announcement；execute 须注明引用的已批准提案）。
1. 校验输入：提案存在 + 含用户批准记录（会话内逐项编号/"全批"）。缺任一 → 拒绝，退回 propose。
2. 仅执行被批准项。合并动作三步走：内容并入目标 → 二次整理去重 → 源文件标 `status: superseded` + `superseded_by`（保留入口，不删文件）。
3. 同步 `${plans}/INDEX.md` 与相关链接；归档遵循 `${plans}/_archive/` 既有约定。
4. 后置校验：`node skills-def/kb/helper/kb-check-consistency.mjs` 必须 0 error，链接完整性不得变差。
5. 输出执行报告：已执行 / 跳过 / 失败原因。

## Handoff

| 条件 | 交接目标 |
| --- | --- |
| 清理中发现需要新计划或路线调整 | → kb-plan |
| 清理判断需要历史决策依据 | → kb-recall |

## Handoff Payload

### → kb-plan

| 必传字段 | 说明 |
| --- | --- |
| finding | 清理中发现的、超出清理范围的问题摘要 |
| proposal_ref | 当前提案位置（避免新计划与清理动作冲突） |

### → kb-recall

| 必传字段 | 说明 |
| --- | --- |
| question | 需要历史佐证的具体问题（如"该 plan 的结论是否被引用"） |
| candidate_files[] | 待裁决的清理候选文件 |

## Boundaries

- execute 无已批准提案 → 拒绝执行，退回 propose。
- 不改已完成/已收口计划的结论（immutable，只动 status/链接）。
- 默认动作停在可逆区间；硬删每项单独显式人批。
- 不碰 `packages/skill-runtime`、不引后台服务、不做 CI gate。
- 不管 session / auto-memory。
- 不从其他 kb skill 自动级联进入（只接受口头建议→人确认的路径）。

## Verification Protocol

验收协议见 `skills-def/kb/docs/subagent-replay-protocol.md`。curate 场景行为评测在 `kb-curate/.recall/queue.yaml`（scan / propose / execute 三子模式 + 硬边界，decision 具名裁决；见 `docs/design/2026-06-09-recall-eval-migration.md`）。

---

⚠️ **现在的第一动作**：先输出 `**[kb-curate]**` 一行调用宣告，然后才允许跑第一个侦察脚本。
