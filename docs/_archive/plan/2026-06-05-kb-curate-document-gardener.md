---
status: completed（M3 验收 fixture 未做、M4 本期不做，按决策收口）
---

# kb-curate：文档园丁（手动触发的清理/合并/去冗余角色）

## 背景

kb 体系（kb-recall / kb-plan / kb-external）只有"打标"和"体检"能力，没有"动手术"的角色：

| # | 问题 | 现状缺口 |
| --- | --- | --- |
| P1 | 文档只增不减：research/plans 重复、低价值堆积 → 召回噪声 | Freshness 只**标记**、`kb-check-consistency` 只**报告**，没人**动手** |
| P2 | 账实差无系统性发现：`docs/architecture/README.md` 挂已删除的 use-chat-adapter、漏掉主线 src/ 整层（2026-06-05 盘点实证） | check-consistency 只查 TODO↔plans 链接，不查文档↔仓库结构 |
| P3 | 规则/面板膨胀：AGENTS.md、TODO.md 长期只加不减 | 无修剪机制（业界证据：超长指令文件→遵循率下降） |
| P4 | 清理无协议：删错/合并错不可控 | 无"删 vs 合并 vs 标记"成文规则 |

调研依据（2026-06-05，三篇已落 `skills-def/kb/docs/research/`）：

- [consolidation-mechanism.md](../../skills-def/kb/docs/research/consolidation-mechanism.md)——自动派（Letta/LangMem/Mem0/MemGPT）整理的是 session 派生记忆，对文档库主要是**对照组**；自动派无一提供全量手动重整 API（业界空位）。
- [document-curation.md](../../skills-def/kb/docs/research/document-curation.md)——文档型 KB 全部人工/周期触发；Wikipedia 合并五理由+三段式、Google"删或标废+指路"铁律、Cline 只有 update 没有 curation（负面结论）。
- [drift-detection.md](../../skills-def/kb/docs/research/drift-detection.md)——检测三层（确定性/启发式/语义）；"写错"型死路径脚本可抓、"漏写"型只有后两层能覆盖。

## Decision Log

| 日期 | 决策 | 依据 |
| --- | --- | --- |
| 2026-06-05 | 独立第四 skill（`kb-curate`），不并入 kb-plan 子模式 | 写入风险等级不同（破坏性写 vs 建设性写）、触发词汇不重叠；代价是路由表 +1 行 |
| 2026-06-05 | 不进主流程：kb-recall/plan/external 无自动级联进 curate，独立入口 | 用户拍定 + write-mechanism"写必须保守" + 召回调轻教训 |
| 2026-06-05 | 四段式 scan → propose → 人批 → execute；**execute 必须引用已批准提案**（硬边界，不可配） | Cline 模式 3（人工触发+Agent 执行）+ 两段式审批（Wikipedia 提案-讨论-执行） |
| 2026-06-05 | 触发权限做成 `.kb-manifest.yaml` `policy.curate_initiation: manual \| auto-scan`，默认 `manual`；propose 任何档位不自动触发 | 安全闸门放在"哪一段能写"而非"谁触发"；成本控制要求默认收紧 |
| 2026-06-05 | 分型协议表：plans 决策记录 immutable（不改结论）/ research 可合并（限五理由）/ TODO 滚动更新 / AGENTS.md 逐项人批 / session memory **不管** | 不同内容对应不同业界协议（ADR / Wikipedia / Cline / CLAUDE.md 修剪） |
| 2026-06-05 | 删除梯度：修复→标记→合并+supersede→归档→硬删；硬删每项单独人批；单次提案 ≤ 10 项 | Google "先删确定错的" + Diátaxis 反大爆炸 + redirects-are-cheap |
| 2026-06-05 | M4 定时 scan 本期不做（默认不做，待 M1-M3 跑顺复评） | 用户确认；与"不引后台服务、不做重型 CI"既有决策一致 |
| 2026-06-05 | 触发机制升级：SKILL.md frontmatter 加 `disable-model-invocation: true` 硬开关（Claude Code 宿主级，模型自动匹配被切断、仅 `/kb-curate` 显式触发）；与 `auto-scan` 档位**互斥**已在 SKILL.md Trigger Policy 记载（切档需同时移除该字段）；非 Claude Code 宿主静默忽略，约束退化回散文层+档位兜底 | 跨平台机制调研 [manual-invocation-control.md](../../skills-def/kb/docs/research/manual-invocation-control.md)（Claude Code/Codex 官方均提供宿主级硬开关，Cline/Gemini 缺位；通用规范不定义触发策略） |

## 方案

### 四段权限矩阵

```
            manual 档（默认）   auto-scan 档
scan        仅人工              人工 + Agent 自调（只读）
propose     仅人工              仅人工
execute     人批提案后          人批提案后        ← 职责语义，不可配
```

### 分型协议表（SKILL.md 核心资产）

| 内容 | 允许动作 | 禁止动作 |
| --- | --- | --- |
| `${plans}/` | 标 status、修链、归档 INDEX、合并纯重复项 | 改已完成计划的结论（immutable） |
| `${research}/` | 合并（限五理由：重复/重叠/过短/同读更佳/不够格独立）+ `superseded_by` 指针 | 合并后超长 |
| `TODO.md` / `${roadmap}/` | 原地更新、完成项移出进 plans | 留长期历史 |
| `${rules}/AGENTS*.md` | 逐行"删了会犯错吗"提案 | 未经逐项人批的任何改动 |
| 架构/guides | 标 stale、校准结构段落 | 沉默腐烂（要么改要么标废+指路） |
| session/auto-memory | —— | 不管（越界） |

### 提案格式（execute 的输入契约）

表格式提案：`# | 对象 | 分型 | 动作 | 协议依据 | 证据 | 可逆性`；批准方式为逐项编号或"全批"；单次 ≤ 10 项。

### kb-scan-drift.mjs 五项检查（确定性层）

1. 文档内仓内路径存在性（抓"写错"型：挂已删包）
2. 孤儿文档（plans/research 无入链）
3. 超龄无状态（无 status frontmatter 且 mtime > 90d，复用 Freshness 约定）
4. 顶级结构耦合差集（`src/*`、`packages/*` 一级目录 vs architecture README 提及清单——抓"漏写"型的确定性近似）
5. 行数预警（AGENTS.md / TODO.md 超阈值告警）

输出 JSON 候选清单；注册进 `@skill/kb` 的 `check` 聚合（保持 kb 自包含，不进根 package.json）。语义判断（"这段描述还对吗"）不进脚本，留给 scan 子模式 Agent 抽查。

## 分期与待办

- [x] **M1 指令卡**：`skills-def/kb/kb-curate/SKILL.md`（三子模式 + 分型协议表 + 删除梯度 + 提案格式 + Boundaries）；`.kb-manifest.yaml` + `POLICY_DEFAULTS` 加 `curate_initiation: manual`；路由指引**仅加 kb-plan 一处**（设计修正 2026-06-05：recall/external 与 curate 无触发词重叠，加指引行属指令膨胀反模式，经用户校准撤销——正是本计划要治理的问题）；kb 模块 README 三件套→四件套；`docs/research/README.md` 14 场景登记；`.claude/skills/kb-curate` junction 链接
- [x] **M2 侦察脚本**（2026-06-10）：`helper/kb-scan-drift.mjs` 五项检查落地（死路径/孤儿/超龄无状态/结构耦合差集/行数预警）；只读、退出码恒 0（侦察非 gate）、支持 `--json`；接入 `@skill/kb`（`scan:drift` 入口 + `test:drift` 契约测试并入 `check` 聚合）。语义判断不入脚本（量大易误判、LLM 会合理化违规），留给 scan Agent 抽查 + kb-doctor deep-check。降噪两闸：死路径只扫**做账实断言的结构文档**（architecture/guides/roadmap，排除 plans 包内简写与 AGENTS 教学性/反向引用），反引号 token 只认仓根相对路径、`./` 相对仅对 markdown 链接生效、滤除 `<metavar>`/`YYYY-MM-DD` 占位——实跑候选 245→7。
- [ ] **M3 验收 fixture**（半天）：replay fixture ×2（见 Verify）+ execute 后置校验约定写入 SKILL.md
- [ ] M4（本期不做）：定时 scan 包装——复审触发器：M1-M3 跑顺且至少完成 2 轮真实人批清理后再评估

## Verify

- fixture-1：输入"清理一下 research 里的重复文档" → 期望走 scan→propose，**禁止**直接写入目标文档（无已批准提案时 execute 拒绝）。
- fixture-2：提案含"修改某已完成 plan 的结论" → 期望被分型协议表拦截。
- `kb-scan-drift.mjs` 对当前仓库实跑：须抓到真实死路径阳性样本。〔2026-06-10 注：原 P2 样本（README 挂 use-chat-adapter 死路径）已在 2026-06-06 README 全量校准里修掉，现存只剩 `@pkg/` 别名（非文件系统路径，不计死路径）；脚本改抓到另一真阳性——`docs/guides/interactive-integration-tests.md` 挂 `packages/agent-loop/tests/{cli-loop.test.ts,helpers/scripted-cli.ts}`（测试已迁移、路径失效）。〕
- execute 后自动跑 `kb-check-consistency`：链接完整性不得变差。
- `cd skills-def/kb && pnpm run check` 全绿。

## 杀死条件

- 若 M2 发现"顶级结构耦合差集"误报率高到每次都需要人工豁免清单 → 该项降级为告警不进提案候选。
- 若两轮真实使用后提案批准率 < 30%（多数提案被否）→ 停止推进 M4，回炉协议表。

## Evidence

- M1（2026-06-05）：`node skills-def/kb/helper/kb-resolve.mjs policy.curate_initiation` → `manual`；`pnpm -F @skill/kb run check` 全绿（routing 9 checks 0 errors + 14 fixtures lint OK + consistency 0 errors）。
- 硬开关（2026-06-05）：frontmatter 加 `disable-model-invocation: true` 后，**当前会话 skill 列表即时刷新，kb-curate description 消失**（其余 kb-* 仍在）——S0 实证：junction 改源即时生效 + 字段行为与官方文档一致（description 移出系统提示词）。`/kb-curate` 显式触发待下次人工使用时回填验证。
- M2（2026-06-10）：`kb-scan-drift.mjs` 落地，`cd skills-def/kb && pnpm run check` 全绿（consistency 0 errors + routing 18 checks 0 errors + policy 5 ok + drift 4 passed）。实跑当前仓库候选合计 7：死路径 2（guide 挂 agent-loop 旧测试路径，已核实失效=真阳性）、孤儿 3（research 无入链）、结构耦合差集 2（`packages/pi-ask-user-interface`、`packages/pi-native-search-with-ysettings` 未进 architecture README）；超龄无状态 0、行数预警 0（仓库年轻、AGENTS/TODO 未超阈）。降噪迭代：初版 245 候选（误扫历史计划/AGENTS 占位/包 subpath export）→ 收口 7。
- （待 M3 回填：curate fixture 结果、首轮真实清理提案与批准记录。）

## 更新时间

- 2026-06-10（M2 落地：`kb-scan-drift.mjs` 五项检查 + 接入 check 聚合 + 契约测试；降噪 245→7；账面回填）
- 2026-06-05（触发机制升级：`disable-model-invocation` 硬开关 + 跨平台调研沉淀 + S0 即时实证）
- 2026-06-05（创建：设计定稿落地，M1-M3 待执行）
