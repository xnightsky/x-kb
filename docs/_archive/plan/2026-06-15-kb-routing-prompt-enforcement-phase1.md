---
status: completed（Phase 2 由 hook 路线承接，见 design 2026-06-16）
---

# 路由自发率收口 · Phase 1（纯提示词强制 + 可复跑观察）

- 状态：active
- 日期：2026-06-15
- 来源：用户核查发现 kb-flow（多跳链状态机）建成 + 接进 kb-routing + 自测过，但**真实路由会话零采纳**（近 12 会话仅 1 次为开发自测）。进一步发现连 kb-routing 自身的**自发触发率**都低（本会话冷启动即被点到才路由）。用户决定强制机制**分两阶段**：先做提示词层强制并观察其效果（Phase 1），再决定是否上硬强制（Phase 2）。
- 调研留痕：本轮 kb-websearch（长上下文指令衰减 / lost-in-the-middle / 再注入策略）已沉淀 [`docs/research/instruction-decay-reinjection.md`](../research/instruction-decay-reinjection.md)（U 形位置偏置 S1、指令稀释 S1、再注入有效形态=决策点·最大 recency·单一用途、强制反方齐全）。本 spec 是该研究在 KB 机制上的落地。
- 关联：kb-flow 设计与其杀死条件见 [`2026-06-13-kb-flow-dynamic-workflow.md`](2026-06-13-kb-flow-dynamic-workflow.md)（本 Phase **不动 kb-flow 采纳**，留作后续）。

## 背景与病灶（kb-recall 实测，2026-06-15）

盘点当前 KB 提示词强制面 × 注意力位置，病灶有三：

1. **Bootstrap 缺口**：除 ① kb-routing skill description（常驻·渐进披露）、② `AGENTS.ai.md:22`（条件加载的一行）外，**所有强制条款（含 kb-flow 接线）都只活在 `kb-routing/SKILL.md` 里——而它只有"已 invoke kb-routing 之后"才在上下文**。"要路由"的完整指令只在"已路由后"才完整出现。触发"路由这个动作"本身，仅靠那两个位。
2. **kb-flow 双重埋没** = 中段（SKILL.md 126–137 + 决策表 item7@153）+ on-demand；连最高注意力的末位（251）都只强制"打第一条宣告"，只字未提 kb-flow / 链路续接。位置上完美解释零采纳。
3. **末位 251 是被浪费的杠杆**：SKILL.md 内最高注意力位，却只用来强制"第一条宣告"，没用来强化"决策点再入自检"。

与既有沉淀同向：`harness-patterns.md`「长上下文漂移」、`document-curation.md`「指令淹没」、`industry-refresh-2026-07.md`「回写靠会话自觉、遵从率业界无解」。

## 不可消除的地板（诚实记录）

纯提示词强制有天花板（研究 S1）：位置偏置 + 注意力预算决定**埋在中段或仅 on-demand 的指令必然衰减**，且**冷启动**（尚未 load 任何 KB skill 时）只能靠 description 这个唯一真常驻位。Phase 1 **不引入 hook**，因此够不到的部分够不到——这是**设计意图而非缺陷**：Phase 1 故意不动 description（冷启动杠杆），让"冷启动自发率仍低"成为 Phase 2 该不该做的**干净证据**。要消除地板只能引入 PreToolUse 钩子（= Phase 2）。

## Decision Log（2026-06-15）

| # | 决策 | 依据 |
| --- | --- | --- |
| P1-1 | **Phase 1 靶子 = 路由自发率**（确保该走 kb-routing 时真的走）；**不冲 kb-flow 采纳**（更深一层，留后续） | 用户选「先收口路由自发率」；bootstrap 缺口是第一痛点 |
| P1-2 | **强化力度 = B（中）**：锐化 `AGENTS.ai.md:22` 枚举决策点 + 回收 `SKILL.md:251` 末位加"决策点自检"；**不动 description** | 用户选 B；研究=高注意力位 + 决策点 + 单一用途；description 已收口、留作 Phase-2 信号 |
| P1-3 | **观察 = 可复跑扫描脚本** `kb-trigger-rate.mjs`，手动跑、只读，输出粗自发率 + 候选 miss 清单 | 用户选「可复跑小脚本」；Phase-2 决策需客观数据，纯人工 eyeball 不够 |
| P1-4 | **脚本只 surface 候选、不下判决**，首行打诚实头 | [[ai-semantic-over-regex-enumeration]]：「该不该路由」是语义判断，正则只列候选、语义留人 |
| P1-5 | 末位只加**一段、单一用途**，不重述整套规则 | 研究反方 2：周期性重注入整套规则触发指令稀释反噬 |
| P1-6 | spec 落 `skills-def/kb/docs/plans/`，**不进** brainstorming 默认 `docs/superpowers/specs/` | [[kb-module-standalone-standardization]]：KB 文档收拢进模块 docs/ |

## 机制

### 改动一 · `AGENTS.ai.md:22`（锐化常驻层一行，长度基本不变）

**before**
```
- **KB 路由**：任何涉及仓库知识的任务（读状态/调研/写计划/清理/诊断）默认先经 `kb-routing`（零读取、先宣告、可再入；AI 自主直调成员亦可，宣告随行）——成员、组合、判据全由路由决定，本文不教用法
```
**after**
```
- **KB 路由**：**即将 Read/Bash 读 docs·TODO·plans·AGENTS、web 搜生态、或写计划/清理/诊断之前**，默认先经 `kb-routing`（零读取、先宣告、可再入；AI 自主直调成员亦可，宣告随行）——成员、组合、判据全由路由决定，本文不教用法
```
变化：把抽象的"任何涉及仓库知识的任务（…）"换成**绑定到具体工具动作的决策点**——提醒落在"即将动手"的决策点（研究最有效形态）。

### 改动二 · `SKILL.md:251` 末位（回收最高注意力位，加一段决策点自检）

**before**
```
⚠️ **现在的第一动作**：先输出 `**[kb-routing]**` 触发链路行（或 L0 短路行），然后才允许调用任何成员 Skill 或其他工具——成员 Skill 不得与本次加载批量在同一条消息里。
```
**after**（加一段，单一用途）
```
⚠️ **现在的第一动作**：先输出 `**[kb-routing]**` 触发链路行（或 L0 短路行），然后才允许调用任何成员 Skill 或其他工具——成员 Skill 不得与本次加载批量在同一条消息里。

⚠️ **本回合之后（贯穿整个会话）**：每次即将 Read/Bash（读 docs·TODO·plans·AGENTS）、web 搜、或写计划之前，先自检「是不是新知识缺口、要不要再入 kb-routing」——是则先打一行链路追加再动手（再入环铁律）。路由不是开局一次性闸门。
```

### 改动三 · 观察件 `skills-def/kb/helper/kb-trigger-rate.mjs`（新建，只读，手动跑）

| 项 | 行为 |
| --- | --- |
| 输入 | 一个 transcript `.jsonl` 路径；或默认扫项目 transcript 目录最近 N 个会话（N 可传参，默认 5） |
| 启发式 | 逐 assistant turn，检出 `Read/Bash/WebSearch/WebFetch/Grep/Glob` 调用；该 turn 无任何 `**[kb-` 宣告标记 → 记一条**候选 miss** |
| 输出 | 汇总行 `已扫 N turns ｜ 知识动作 X ｜ 带宣告 Y ｜ 候选 miss Z ｜ 粗自发率 Y/X`；+ 每条 miss 一行（turn# + 工具 + 目标）供人复核 |
| 诚实头（硬要求） | 首行打印「『该不该路由』是语义判断；本脚本用工具目标正则只 surface 候选、不下判决，候选需人/AI 复核」 |
| 边界 | 只读不写；不进会话内自动运行（手动跑）；候选 miss ≠ 确定 miss |

> 启发式刻意保持最小、可审计——不枚举"什么算知识动作"的大正则（[[ai-semantic-over-regex-enumeration]]）；它只把"有知识动作却无宣告"的 turn 列出来，真假留人/AI 判。

## 验收 + Phase-2 决策闸门

1. **落地后立刻跑 baseline**：扫现有会话（含本会话）得当前自发率当 "before"。
2. **观察期**：后续几个会话复跑，看自发率（尤其冷启动 miss）有没有动。
3. **Phase-2 闸门**：B 强化后**冷启动 miss 仍在/自发率没起色** → 即"纯提示词够不到、该上 PreToolUse 钩子"的硬证据，开 Phase 2；起色够大 → Phase 2 不必做，结。
4. **Phase 1 自身杀死条件**：脚本候选信号太吵、不够决策级 → 降级回纯人工 eyeball。

## Evidence（2026-06-15 落地）

- [x] **改动一/二落地**：`AGENTS.ai.md:22`（锐化决策点）+ `skills-def/kb/kb-routing/SKILL.md:251`（加"本回合之后"决策点自检段）。`.claude/skills/kb-routing` 是 symlink → 真相源，安装副本自动同步，无需 reinstall。
- [x] **kb-doctor 仍绿**：`9 通过 / 0 发现`——`consistency ✓` `routing ✓` `install（14 skill 链接齐全）✓` `C2/C3 ✓`。SKILL.md 真相源契约未破。
- [x] **`kb-trigger-rate.mjs` 跑通 baseline**（window=5；改动只对新会话生效，故为干净 "before"）：
  - `da4c9c02`：assistant 140 ｜ 知识动作 44 ｜ 覆盖 6 ｜ 候选 miss 38（29 簇）｜ **粗自发率 14%**
  - `9bb62aec`（本会话）：assistant 157 ｜ 知识动作 33 ｜ 覆盖 8 ｜ 候选 miss 25（18 簇）｜ **粗自发率 24%**
- [x] **诚实头实测有效**：候选 miss 含大量非知识 Bash（git commit / vitest / typecheck，如 da4c9c02 turn#113–125），印证"候选≠确定、须人滤"；真知识 miss 仍清晰浮出（da4c9c02 turn#54 Read plans、本会话冷启动 turn#2–36 transcript 取证全程无路由）。
- 观察基线 = **改动前粗自发率 14%~24%**。后续新会话复跑对比；若冷启动 miss 不降 → 触发 Phase-2 闸门（PreToolUse 钩子）。
- [x] **recall 行为评测（子代理伴随模拟 + recall-eval runner 确定性判分）**：
  - `first-touch` 8 例：**路由先行（must_call_first=kb-routing）+ 成员选择全程 8/8 正确**。初轮 4 例 `chosen_skill` 填成 kb-routing → 经 2×2 A/B 隔离证实为**模拟 prompt 漏讲 chosen_skill 字段约定**的伪因（新行+说明 / 旧行+说明 均 `+4 PASS`），**与 AGENTS 改动无关**。
  - `routing` spot-check（带 SKILL.md 正文含新末位）：`reentry` `+2 PASS`（末位再入提醒生效，正确 kb-recall）、`l0-shortcircuit` `+5 PASS`（none/none/L0，自检结论"不必再入"——**新末位未造成 L0 过度触发**，回应研究反方 2）。
  - 结论：**Phase 1 改动零路由回归；路由先行 100%；L0 不过度触发**。kb-doctor routing 结构检查另已 green。
