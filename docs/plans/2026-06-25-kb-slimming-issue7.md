---
status: completed
---

# #7 KB 减脂：触发体系保留，给触发后的 SOP 卸仪式 + 去重

> 收尾记录。issue #7 范围：`branch pi`，只动 `skills-def/kb/**` 提示词/文档层 + `AGENTS*.md`，不动 `packages/skill-runtime`。
> 验收口径：典型调研/排查任务上 KB 固定开销（宣告/样板/分级判定）显著下降，且**触发覆盖率 + 信源分级 + 人批闸门零回退**。

## 逐项处置

| # | 验收项 | 处置 | 证据 |
| --- | --- | --- | --- |
| ② | manifest 默认值调瘦 | ✅ `ceremony` 默认 `auto→minimal`，**三处同步**：运行时总闸 `helper/kb-manifest.mjs` POLICY_DEFAULTS + 模板 `.kb-manifest.example.yaml` + 文档表 `kb-recall/SKILL.md`。（找总闸：example 只是拷贝模板，运行时回退在 .mjs） | `pnpm run check` 绿 |
| ④ | 三拓扑 + 5链谱 + kb-flow全解 移出 routing 常驻正文 | ✅ 下沉到 **`kb-routing/references/routing-topology-and-chains.md`**（skill 自带 references/ 子目录，随 `npx skills` 安装一起走——子目录会被拷贝，bootstrap-worktree/scripts 为证；正是 kb-curate/kb-doctor 文档化的"正文胖→下沉 references/"范式），routing 正文 255→104 行。链接走 skill 相对 `references/...`，不依赖 cwd=repo、不依赖 `${skills}` 解析 | check 绿 + 真模型召回路由决策不退 |
| ① | 合并宣告铁律为单条 | ✅ 强提示词机制段（4行表 + 插入点铁律 + 再入链路行铁律）合并为**一条规则**；**保留载重的"禁批量加载"硬约束**（防真失败，召回抓不到），只砍仪式（再入链路图绘制、"单成员不得独自出现"）；结尾两 ⚠️ 合并为一条。AGENTS.ai.md:22 已是 D13 单行式、无需动 | check 绿 + 召回决策不退 |
| ③ | 抽 `kb-common.md` 公共前言去重 | ❌ **作废（descoped）**。详见下方「孤立性结论」 | — |
| ⑤ | kb-flow / 多轴分级 收益评估结论 | ✅ 结论见下方「⑤ 评估」 | — |

## 关键结论：skill 注入孤立性（推翻 ③、约束 ④）

用户在 ④/③ 落地中提出："抽到共享目录，安装后孤立模式扫不到这些 md。"实测坐实，且是有据原则（D13）：

- **安装模型**：`npx skills add ./skills-def --full-depth` **按 skill 目录逐个发现安装**（每个含 SKILL.md 的目录 = 一个 skill，装到 `.agents/skills/<skill>` + `.claude/skills/<skill>`）。`skills-def/kb/docs/` **不是 skill（无 SKILL.md），不被安装**。实测 `.agents/skills/kb-routing/` 只有 SKILL.md、无 sibling docs/。
- **注入孤立性（D13，`2026-06-07-kb-v3-family-expansion.md`）**：成员 skill 被触发时只注入它自己那份 SKILL.md，看不到 kb-routing 正文、看不到共享 docs/、更看不到 kb-common.md。
- **③ 因此判死**：宣告必须在下个工具调用前就位（插入点约束），不能依赖"先去 Read 一个共享文件"。成员的最小宣告/样板**必须每份自包含**——duplication 是孤立注入的**结构性代价、不是浪费**。去重只能"就地压缩每份"，不能"外抽共享文件"。剩余压缩收益大半已被 ① 的宣告瘦身覆盖，且要动 7-10 个触发面，风险 > 收益 → 本轮不做。
- **④ 为何仍成立 + 落点演进**：拓扑/链谱是**纯参考料、非路由必需**（召回实证：抽走后路由决策仍全对）。
  - 初版放共享 `skills-def/kb/docs/`、引用走 `${skills}/kb/docs/...`（仓库根相对）。用户追问到**更根本的一层**："`npx skills` 装完只复制这个 skill 的目录进去、整个项目对 skill 不可见，那任何在 skill 目录之外的东西（docs/、`${skills}`、裸路径）都不保证读得到。"
  - 实测安装模型坐实其核心：`.agents/skills/<skill>/` 是按 skill 目录逐个拷贝。共享 `docs/` 不随某个 skill 走；`${skills}` 还要 AI 自己懂解析（kb-routing 不自带解析说明，靠推断）。
  - **终版：下沉到 `kb-routing/references/routing-topology-and-chains.md`（skill 自带子目录）**，链接 skill 相对 `references/...`。**子目录随 `npx skills` 安装一起拷贝**（`.agents/skills/bootstrap-worktree/scripts` 为证），所以无论 copy/symlink/裸跑，doc 都和 SKILL.md 在同一个被复制的目录里、必然在位、不依赖 cwd=repo、不依赖 `${skills}` 解析。这正是 kb-curate:100 / kb-doctor:67 文档化的"正文胖→下沉 `references/`（只搬不删、可逆）"范式。

## ⑤ 评估

**A. kb-flow（确定性多跳载体，276行脚本+231行测试）→ 本轮不删，软化接线 + 挂实测。**
自承"诚实地板"：markdown 世界无 runtime，pump 仍须 AI 自发起，kb-flow 没消除"AI 不干就断链"。**核心价值（多跳续跳遵从率是否比软提示显著提升）从未实测**——`flow.test.mjs` 只测脚本机械。按其设计文档杀死条件 #1：不盲删也不盲推，建议把 routing 决策表 item 7 的"复合即起 flow"软化为"可选"，补 TODO 跑真实多跳遵从率对照，达不到显著提升再正式降级。

**B. 5 条正交分级尺 → S/doctor风险/ceremony 保留；L0-L4 + E0-E3 合并为一把"轻/标/重"。**
S 防幻觉/污染、doctor 风险闸门、ceremony 旋钮——各防具体失败，留。L(内部召回深度)/E(外部检索广度)语义重叠（都是"投入多少检索努力"），可合并为轻/标/重（内/外已由"走哪个成员"表达）。但要跨 `kb-recall`/`kb-websearch`/`effort-and-depth-layers.md` 改深度协议，**超出本轮减脂低风险范围 → 单列后续项**。

## 验收

- **确定性闸门**：`pnpm run check`（consistency/routing/policy/flow/debt×3）全程绿；唯一 warning（7 plans 缺 status frontmatter）预存、与本轮无关。
- **行为闸门（真模型 deepseek live 召回，routing+first-touch 16 例）+ baseline 对照**（git stash 改动→pre-#7 跑同套→比对）：
  - **路由决策 chosen_skill：baseline 与 current 所有评出用例全对——零回退。**
  - 软标记 must_include miss（read-state/web-discovery/write-plan/compound-chain）与 must_call_first 翻动（library-signature/compound-chain）：**baseline 同样存在 → 模型固有不确定性，非 #7 引入**。
  - 唯一可归因 #7 的差异：`flow-multihop` 软标记 2→1（模型正文不再提"kb-flow 驱动"，因 ④ 把 kb-flow 全解搬去 docs）；chosen_skill=kb-routing 仍正确。属 ④ 搬迁的预期代价，非决策回归。

## 残留后续项

- [ ] kb-flow：真实多跳任务跑"续跳遵从率 vs 软提示"对照；达不到显著提升按设计文档杀死条件 #1 正式降级为可选观测器。
- [ ] 多轴分级：L0-L4 + E0-E3 合并为"轻/标/重"（跨 kb-recall/kb-websearch/effort-and-depth-layers.md 的深度协议改动）。
- [ ] （可选）③ 残留：若将来要进一步压成员 SKILL.md 样板，只能就地压缩、不可外抽共享文件（孤立性）。
