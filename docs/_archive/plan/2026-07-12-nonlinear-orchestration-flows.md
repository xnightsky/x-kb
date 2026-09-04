---
status: completed（Phase 0/1 已落地；D1/D2/D3 按推荐默认执行；Phase 2 分支导航运行时门槛冻结，待真实非线性用例——登记于 design :119 与 research 的 LangGraph 缺口）
date: 2026-07-12
design: ../design/2026-07-12-nonlinear-orchestration-graph-native-flows.md
research: ../research/2026-07-12-nonlinear-orchestration-state-mgmt-survey.md
---

# 非线性编排（statechart 对齐 flow）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: 用 superpowers:subagent-driven-development（推荐）或 superpowers:executing-plans 逐任务实施。步骤用 `- [ ]` 复选框跟踪。

**Goal:** 让 x-kb 的编排层能声明**非线性**（决策树分叉 + 含回环/再入的图），分支判定归 AI；模型对齐 statechart 词汇、运行时自研轻量 stepper，不引 XState/Camunda 等重依赖。

**Architecture:** 依 [调研](../research/2026-07-12-nonlinear-orchestration-state-mgmt-survey.md) 定论——**无 drop-in 库**满足「声明式+非线性+AI 判分支+Mermaid+人在环」全约束；照 **statechart**（[Harel 1987](https://www.sciencedirect.com/science/article/pii/0167642387900359) / [W3C SCXML](https://www.w3.org/TR/scxml/) / [statecharts.dev](https://statecharts.dev/what-is-a-statechart.html)）建模状态形状，AI 判分支走**两阶段**（AI 在一步内判完→写状态→转移纯查表，先例 Camunda `[✓]` / XState `[✓]` / LangGraph `[?]`）。线性链是退化特例，向后兼容。

**Tech Stack:** Node.js/ESM、`yaml` 2.x、自研 `ok()/bad()` + `node:assert/strict` 测试器、pnpm；**不新增运行时依赖**（Mermaid 渲染沿用自研；`@statelyai/graph` 仅列为 Phase 3 可选）。

## Global Constraints（逐条 binding，取自调研定论）

- **YAGNI 门槛**：kb-flow 近乎零采纳、非线性运行价值未证。**Phase 0（设计定稿）先行且必做**；Phase 1+（写代码）**须先有一个真实非线性用例**作为进入门槛，无用例则本计划止于 Phase 0，不预先建运行时。
- **不引重运行时**：不采用 XState interpreter、不上 Camunda。仅在末态确需可视化编辑时再评估 `@statelyai/graph` 出图（Phase 3 可选，非运行时）。
- **分支判定永远归 AI**：配置只声明 `when` 散文 guard + 图形状；确定性层只校验结构与做纯查表转移，**不建确定性分支求值器**（否则重蹈 L1 砍掉的确定性触发）。
- **节点独立维护**：flow 只引用 `skills` 注册表的 id，**零节点重定义**（延续现状 `hops` 语义）。
- **向后兼容线性**：现有 12 条链谱 + example 的行为在迁移后**逐条不变**（13+6 fixture 对拍）。
- **触发不变**：AI 经 `kb-routing/SKILLS.md` 触发；本计划只动「被路由后怎么编排」，不碰入口。
- 测试按 `node tests/<file>.test.mjs` 运行；每任务提交前跑其确定性测试；末态跑 `node cli/kb-cli.mjs render`、`node cli/kb-check-topology.mjs`、`pnpm run check`。
- **前置状态**：L1（已 commit `a748f0d`：删确定性预路由）+ L2（工作树未 commit：删 flow.graph、micro 简化）已在分支上。本计划叠加其上。

---

## Phase 0 — 设计定稿（必做、无门槛、纯设计产出）

> 现状：设计草案 `2026-07-12-nonlinear-orchestration-graph-native-flows.md` 用的是我自造、已被否的 `orchestrations` 语法；调研定论要求对齐 statechart 词汇。Phase 0 把设计**锁死**为可实施的规范；不锁死不进 Phase 1。

### Task 0.1: 定三个开放决策（人裁）

以下决策直接决定 Phase 1 的文件与代码形态，须在写码前由用户拍板（计划给出推荐默认）：

- [ ] **D1 · 配置 collection 命名与内层形态**。推荐：`flow.machines: [{ id, name?, initial, states: { <skillId>: <state> } }]`，`<state>` 为 `{ next: <id> }`（无条件单后继）∨ `{ branches: [{ when, next|final }] }`（AI 择一）∨ `{ final: true }`（终点）。理由：`machine/initial/states/transition` 是 statechart 标准词汇（[SCXML](https://www.w3.org/TR/scxml/)），不再自造词；回边=某 `next`/`branch.next` 指回已声明 state。
- [ ] **D2 · 旧线性链去留**。推荐：一次性**迁移** 12 条 `chains.hops` 为单 `next` 链式 `machines`（更统一、消灭双结构），而非保留 `hops` 语法糖（避免长期两种写法）。
- [ ] **D3 · 是否现在建运行时（YAGNI 门槛）**。推荐：**先只做 Phase 1（schema+校验+迁移+渲染，声明能力就位、行为不变），Phase 2（kb-flow 分支导航运行时）等第一个真实非线性用例再启**。若用户明确要一步到位，则 Phase 1+2 连做。

### Task 0.2: 重写设计文档为 statechart 对齐规范

- [ ] 用 D1/D2/D3 结论重写 `docs/design/2026-07-12-nonlinear-orchestration-graph-native-flows.md`：删自造 `orchestrations`；给出 `machines` 完整 schema、线性/树/图三形态样例（含回边）、校验规则、渲染契约、`route_to` 映射（指向 machine id / 直接 hop / skip 不变）、以及**唯一特化**（guard 由 AI 判，非确定性布尔——[statecharts.dev](https://statecharts.dev/what-is-a-statechart.html) 背书对齐、Camunda/LangGraph 背书特化）。
- [ ] 文档内每个借用的 statechart 概念**就地标出处**（Harel 1987 / SCXML / statecharts.dev），本项目设计决策标「设计决策（无外部源）」。
- [ ] 自审（占位/矛盾/歧义/范围），改后请用户批准 spec，再进 Phase 1。

**Phase 0 交付**：一份锁死的、statechart 对齐、逐概念带出处的设计规范。**这是本计划在「无真实非线性用例」时的最终交付。**

---

## Phase 1 — schema + 校验 + 线性迁移（**门槛：D3 决定建**；行为不变）

> 目标：`machines` 结构可声明、可校验、可渲染，并把现有 12 链 + example 迁过去，**13+6 行为基线逐条不变**。此阶段不含 AI 分支运行时（Phase 2）。

**Files（Phase 0 锁定 D1 后细化）：**
- Modify: `cli/lib/kb-topology.mjs`（schema：`flow.machines` 校验，取代/并存 `flow.chains`）
- Modify: `cli/domain/kb-topology-validate.mjs`（图结构校验：initial 存在、引用完整、可达性、终止性、`next` XOR `branches`）
- Modify: `cli/domain/kb-topology-resolve.mjs`（`resolveChainTemplate` 从 machine 线性路径取链，兼容旧 route_to）
- Modify: `cli/domain/kb-topology-flow.mjs` / `cli/commands/kb-topology-chains.mjs`（catalog/取链读 `machines`）
- Modify: `.kb-topology.base.yaml` / `.kb-topology.example.yaml`（12 链 + 2 示例迁为 `machines`）
- Test: `tests/topology.test.mjs`、`tests/cli.test.mjs`、`tests/flow.test.mjs`

**任务分解（各含 TDD：先写失败测试→跑红→最小实现→跑绿→提交）：**

- [ ] **Task 1.1 machine schema 校验**：`validateTopologySchema` 认 `flow.machines`——每 machine 必 `id`+`initial`+`states`；每 state 是 `next`∨`branches`∨`final` 三者之一且互斥；`branches` 每条须非空 `when` + (`next`∨`final`)。红→绿→提交。
- [ ] **Task 1.2 图结构校验**：`validateTopologyExtended` 加：`initial` ∈ states；所有 `next`/`branch.next` 指向已声明 state 或已知 skill/虚拟节点；从 `initial` 可达全部 state（无孤儿）；至少一条路径抵 `final`（防纯死环，回边合法）。含正例（线性/树/含回边图）+ 负例（孤儿/无终止/未知引用）。红→绿→提交。
- [ ] **Task 1.3 取链兼容**：`resolveChainTemplate(machine)` 对线性 machine 返回其唯一路径 hops（等价旧 `chains.hops`）；`route_to→machine id` 展开不变。红→绿→提交。
- [ ] **Task 1.4 消费方迁移**：chains catalog / spectrum / flow 实例化读 `machines`（线性路径）。cli.test 的链谱计数/catalog 断言迁移。红→绿→提交。
- [ ] **Task 1.5 数据迁移 + 基线对拍**：base 12 链 + example 2 示例翻为线性 `machines`；13+6 fixture 逐条断言 route_to/chain_template 不变；`render` + `kb-check-topology` 零漂移（生成物按需重渲）。红→绿→提交。

**Phase 1 验收**：`node tests/topology.test.mjs && node tests/cli.test.mjs && node tests/flow.test.mjs && node cli/kb-cli.mjs render && node cli/kb-check-topology.mjs && pnpm run check` 全绿、`Errors:0`、行为基线逐条一致。

---

## Phase 2 — 非线性运行时 + 渲染（**门槛：有真实非线性用例**）

> 目标：kb-flow 能按图推进分叉与回边；AI 判分支走两阶段；渲染出真实形状（含分叉标 `when`、回边成环）消灭「图/链割裂」。

- [ ] **Task 2.1 分支导航（kb-flow）**：`flow next` 走到带 `branches` 的 state 时，输出各 `when` 作为反向提示；AI 回选一条 → 作为 event 推进；转移是**纯查表**（读 AI 的选择，不现算）。回边允许游标回到已访问 state（再入）。TDD：线性 machine 行为不变；分叉 machine 按注入的选择走对；回边不死循环（步数/显式终止）。
- [ ] **Task 2.2 真实形状渲染**：自研 Mermaid 渲染 machine——线性/树/图原生（分叉多出边带 `when`、回边画环、`final` 标终点）。取代 per-flow 的「chains 图」，与「成员总览（L2 保留的 router 分发+闸门）」正交。生成物重渲纳基线。
- [ ] **Task 2.3 人批闸门映射**：进入带 gate 的 state 前暂停（human-in-the-loop），对齐 Camunda human task / LangGraph interrupt 语义（**先补 §Cross-cutting 的 LangGraph 核实再定接口细节**）。

**Phase 2 验收**：分支/回边端到端可跑；线性行为仍不变；四类形状渲染正确；全套测试 + check 绿。

---

## Phase 3 — 生产迁移 + 可选工具（gated，最克制）

- [ ] **Task 3.1**：把生产里本就非线性、此前被线性硬掰的编排（如维护环 doctor→curate→plan→(未消)→doctor）改写成真图 machine，逐个验证。
- [ ] **Task 3.2（可选）**：若确需可视化编辑，评估引入 `@statelyai/graph`（`@statelyai/graph/mermaid`，一次性依赖非运行时）或 Stately Studio（免费档仅公开项目——见调研 §4 锁定风险）。默认不引。

---

## Cross-cutting — 补上调研最大缺口（可与 Phase 0 并行）

- [ ] **Task X.1 LangGraph 专项核实**：针对官方文档（`addConditionalEdges` / `interrupt()` / `Command`）补一轮独立三票核实——把「LLM 决定条件边 + cycles + 人在环 interrupt」从调研里的 `[✗1-2]`/`[?]` 要么坐实、要么明确排除。结论回填调研文档 §7 与本计划 Task 2.3 的闸门接口设计。
- [ ] **Task X.2（若走 D1 的 XState 词汇更进一步）** 核实调研 `[✗1-2]`「XState guard/action 经 setup() 字符串引用保持 config JSON 可序列化」——直接关系 YAML 声明可行性；仅在决定借 XState config 格式时才需要。

---

## 文档一致性收口（Doc Reconciliation）

> 依 2026-07-12 全仓设计扫描（Explore 不一致地图）：本重构叠加 L1/L2 会造成的全部配置文档不一致，在此统一登记与处置。原则：**活文档/AI 参考必须与现状一致；历史设计/计划存档不回改、仅在冲突处加历史标注**。

### 已收口（L1/L2 造成、独立于非线性实施，已于本轮修复）
- `docs/guide/cli/quickstart.md`：删「场景信号/场景确定性匹配」表述；`#1` 示例 `x-kb chains --text` 命中建议输出 → 改为纯 `x-kb chains` 目录（原示例照抄会看到已删功能）。
- `docs/guide/cli/commands.md`：`chains` 小节删「带命中建议」行 + 命中建议示例 + 留白段，标注 `--text` 已随 L1 下线。
- `README.md`：`kb-topology-chains.mjs` 描述删「命中建议」；文档表死链 `docs/kb-cli-guide.md` → `docs/guide/cli/`，删「场景匹配」。
- `skills-def/kb-routing/references/routing-topology-and-chains.md`：micro「成员协作网/◄── handoff 边」描述 → 「router 分发扇出 + 闸门」，与 L2 重渲后的 `generated-topology-micro.mmd.md` 对齐。

### Phase 1 落地时须同步（组三：`chains → machines` 改名带来的字段级过时）

- [ ] **Task 1.6 文档字段名收口**（随 Task 1.5 数据迁移同提交）：若 D1/D2 按推荐把 `cli.flow.chains`/`hops` 改为 `cli.flow.machines`/`states`，则同步更新以下**活文档的字段名/内部实现描述**（面向用户的外部行为承诺"13+6 不变"，故只改字段名，不改语义）：
  - `docs/guide/cli/commands.md`：`chain add/edit/rm --hops` 配置动词族说明（若动词/参数随之改，同步）。
  - `docs/guide/cli/quickstart.md`：「链谱模板」示例输出格式（若展示随结构变）。
  - `skills-def/kb-routing/references/routing-topology-and-chains.md`：`kb-cli flow start --chain <id>`、「真相源为 `topology.yaml` `chains:`」等字段名表述。
  - `README.md:318`：目录树注释 `kb-topology-flow.mjs # topology.cli.flow.chains → …` 字段名。
  - 验收：`grep -rnE "flow\.chains|\bhops\b|chains:" docs/guide skills-def/kb-routing README.md` 命中项均已随迁移更新或明确标注。

### 提案自身内部一致性（Phase 0 收口）— 已解
- `docs/design/2026-07-12-nonlinear-orchestration-graph-native-flows.md` 原用已被否的 `orchestrations`/`steps` 语法，与本计划冲突 → **已于 2026-07-12 按推荐默认（D1=`flow.machines`）重写为 statechart 对齐规范，逐概念带出处（Harel/SCXML/statecharts.dev），与本计划、调研 §6 术语一致**。Task 0.2 正式「定稿」仍待用户拍 D1/D2/D3（当前为按推荐默认的 draft）。

### 历史存档（不回改，仅需时加历史标注）
- `docs/design/2026-07-11-topology-three-bucket-convergence.md`（规范样例含 signal/signals/sub_mode/default_depth/graph；`route_to` 三态说 `resolveRouting` 分发）、其配套 plan、`docs/plans/2026-07-11-cli-skill-decoupling.md`（`resolveRouting` import 样例）、`docs/design/2026-07-09-prompt-path-fragment-plan.md`、`docs/design/2026-07-04-routing-cli-runtime-skill-shell.md`、`docs/design/2026-07-06-kb-node-engine.md`（已自带 historical-draft）——均为点对点已完成设计/计划的**历史依据**，字段已被 L1/L2 局部取代；**不回改**，读者不应照抄其配置样例。如需，可在各文头加一行「配置样例以当时形态为准，末态见 L1/L2 及本计划」。

---

## Verify Matrix

| 目标 | 确定性证据 |
|---|---|
| 设计对齐 statechart、逐概念带出处 | Phase 0 spec 自审 + 用户批准 |
| 非线性可声明（树/含回边图） | Task 1.1/1.2 schema+图校验正负例 |
| 线性行为不变 | Task 1.5 13+6 fixture 对拍 + render/check 零漂移 |
| 分支判定归 AI（无确定性求值器） | Task 2.1 纯查表转移 + 注入选择测试 |
| 真实形状渲染、消灭图/链割裂 | Task 2.2 四形态渲染 |
| 不引重运行时 | package.json 无新增运行时依赖（除 Phase 3 可选） |
| LangGraph 缺口收口 | Task X.1 三票核实结论回填 |

## Execution Notes

- 分支：沿用 `feat/kb-node-engine`，不另开 worktree。
- **强烈建议先只落 Phase 0**（纯设计、零风险、忠于 YAGNI），拿到真实非线性用例再评估 Phase 1+。
- L2（工作树未 commit）与本计划关系：Phase 1 的 `machines` 是「编排内的转移图」，与 L2 删的「退化旧 graph 边」不是同一物；默认保留 L2 现状叠加，Phase 0 spec 里再确认。
