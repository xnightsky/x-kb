---
status: implemented
date: 2026-07-12
research: ../research/2026-07-12-nonlinear-orchestration-state-mgmt-survey.md
plan: ../plans/2026-07-12-nonlinear-orchestration-flows.md
note: 本稿已按调研定论从自造的 `orchestrations`/`steps` 语法重写为 statechart 对齐的 `flow.machines`，解掉「设计稿 vs 计划」的内部不一致。开放决策 D1/D2/D3 归口计划 Task 0.1，本稿按其推荐默认成文。**Phase 1 已实现落地（machines-only，chains 彻底删）**；实现期新增了 `node` 别名字段（见「要素定义 · state 的运行节点与别名」）——本稿已据实回填。
---

# 非线性编排：statechart 对齐的 `flow.machines`（chain / tree / graph 归一）

> 动机：当前 `flow.graph`（有向边，L2 已删的退化残料）与 `flow.chains`（线性 hops 序列，route_to/kb-flow/链谱全在其上扩展）是**两套割裂结构**——一肥一残、各说各话。而真实编排本就非线性（决策树分叉、维护环回边、多源汇合）是**必须支持**的常态。本设计把编排收敛为**一个 statechart 原语**（[Harel 1987](https://www.sciencedirect.com/science/article/pii/0167642387900359) / [W3C SCXML](https://www.w3.org/TR/scxml/)）：链是它的线性退化，树是分叉，图是含回边/汇合的一般形态。分叉由 **AI 导航**（配置声明形状 + 决策点，AI 选路），与本系统「触发/决策归 AI」一致，**不引入确定性分支引擎、不引 XState 等运行时**（依 [调研](../research/2026-07-12-nonlinear-orchestration-state-mgmt-survey.md) 定论——无 drop-in 库，照 statechart 思想建模 + 自研轻量 stepper）。

## 目标与非目标

**目标**
- 用**一个** statechart 结构表达 chain / tree / graph 三形态，消除 `graph` 与 `chains` 的割裂。
- 非线性（分叉、回边、汇合）在**配置模型层**成为一等公民、可声明、可校验、可渲染。
- 分叉的**判定权归 AI**：配置给「地图 + 决策提示」，运行时由 AI 依状态选路并宣告；确定性层只校验结构与做纯查表转移，不评估分支条件。
- 每个编排渲染成**它自身真实的形状**（一张图 = 一个 machine），不再「图 vs 链」两张各说各话。

**非目标**
- 不引确定性分支求值器（重蹈 L1 砍掉的确定性触发）；不引 XState interpreter / Camunda（调研裁决：收益不抵成本）。
- 不要求运行时立刻支持分支导航——**运行时可先只跑线性**（见分期）；本设计先把模型定死。
- 不改 `route_to` 三态对外语义、不改 kb-routing 触发协议、不动护城河 ④ 校验 / ⑥ 注意力既有职责（④ 扩到校验图结构）。

## 核心原语：`flow.machines`（statechart）

一个编排 = 一台 **statechart**：`initial` 起始状态 + `states` 状态集；每个状态 key = 一个 skill 成员 id（"处在该 skill"），状态的转移分两类——无条件 `next`（线性/汇合）与带人读 guard 的 `branches`（分叉，AI 导航），或 `final`（终点）。回边合法（= 再入环）。形状**自然涌现**：全部单 `next` 无环 → 链；出现 `branches` → 树；出现回边/汇合 → 图。

> **statechart 词汇出处**：`machine`/`initial`/`state`/`transition`/`final` 是 W3C SCXML 标准构件（[W3C SCXML](https://www.w3.org/TR/scxml/)，基于 Harel State Tables）；`guard`（同一触发点多条 transition、运行时按 guard 择一）见 [statecharts.dev](https://statecharts.dev/what-is-a-statechart.html)。x-kb 唯一特化：guard 由 AI 判、非确定性布尔（见「特化」）。

```yaml
flow:
  machines:
    # ── 线性形态（= 今日 chains 的等价表达）──
    - id: tech-selection
      name: 技术选型
      spectrum: 3                    # 可选：附录链谱编号（原 source「链谱 N」显式化，顺带清 L1 未做的死 source 串）
      initial: kb-recall
      states:
        kb-recall:        { next: external-sources }
        external-sources: { next: comparison-matrix }
        comparison-matrix:{ next: kb-plan }
        kb-plan:          { final: true }

    # ── 树 + 图形态（分叉 + 回边）──
    - id: conflict-remediation
      name: 冲突处理
      initial: kb-doctor
      states:
        kb-doctor:
          branches:
            - when: 发现真实冲突、需人发起清理
              next: kb-curate
            - when: 仅诊断确认、无需改动
              final: true
        kb-curate: { next: kb-plan }
        kb-plan:
          branches:
            - when: 冲突未消，需回到诊断重判      # next 指回已访问 state → 回边 → 图（再入环）
              next: kb-doctor
            - when: 已收口
              final: true
```

**要素定义**
- `id` / `name`：同今。`spectrum`（可选整数）：显式化原 `source:"…链谱 N"` 的正则抠数字 hack。
- `initial`：起始 state id（[SCXML initial](https://www.w3.org/TR/scxml/)）。
- `states: { <stateKey>: <state> }`：状态表。**key = 流程里的一个位置**（在此 machine 内唯一），它*运行*哪个节点由「运行节点」决定（见下）——**只引用、不重定义节点**（节点定义仍独立维护在 `skills` 注册表）。
- state 三选一（转移形态）：`{ next: <stateKey> }`（**单个**无条件后继，顺序推进；不用列表——kb-flow 单游标无并行，多路走 `branches`）∨ `{ branches: [{ when, next|final }] }`（分叉唯一入口）∨ `{ final: true }`（终点）。**转移目标 `next`/`branch.next` 指向的是 state key（位置），不是节点 id。**

**要素定义 · state 的运行节点与别名（`node`，实现期新增）**

一个 state 是流程里的**位置**，它*运行*的 skill/虚拟节点由 **effective node = `state.node ?? key`** 决定（SCXML 里 `<state id>` 与它 `<invoke>` 的 actor 本就分离）：

- **缺省**：不写 `node` 时，state key 本身即运行节点（`kb-recall: { next: … }` 就是「在 kb-recall 这一步」）。绝大多数 state 如此。
- **别名（`node: <skillId>`，可选）**：当**同一节点要在一条链里出现在多个位置**时（statechart state key 须唯一），给重复的那次一个不同的 key + `node` 指回真实节点。例：`defect-remediation`（缺陷治理）是 `kb-recall→kb-websearch→kb-plan→business-fix→kb-plan`（计划→干活→再计划），第二次计划用别名 state：
  ```yaml
  kb-plan:      { next: business-fix }
  business-fix: { next: kb-plan-reprise }
  kb-plan-reprise: { node: kb-plan, final: true }   # 位置独立、运行的仍是 kb-plan
  ```
  `resolveChainTemplate`/`machineLinearPath` 展开时取 **effective node**（`kb-plan-reprise → kb-plan`），故线性化保真为原 5 跳含两次 kb-plan；而图的位置/转移/可达性/终止性全部按 **key** 判（两个 key 不同，不构成自环）。这也让「同一 skill 出现在树/图的多个决策位置」成为一等能力。
- `node` 与 `next`/`branches`/`final` **正交**（不参与三态互斥），可选布尔外的校验只要求它是非空字符串且 effective node 合法。
- `branches[].when`：**人/AI 可读的散文判据**，**不是确定性匹配器**——运行时 AI 读当前 state + 可选转移 + guard，自选一条并宣告。
- **汇合**（多前驱→同一 state）自然发生：多个 state 的 `next`/`branch.next` 指向同一 state 即可。
- 回边（`next`/`branch.next` 指向已声明 state）合法 = 再入环，与 kb-routing「再入是常态」一致。

**为什么 `next` / `branches` 两分**：`next`（确定该走）与 `branches`（AI 判走哪条）在数据层显式隔开「确定性结构」与「AI 决策」——确定性层管 `next` 与整图连通性，AI 只管 `branches` 选路。这是「留白原则」在编排结构上的落地。

## 三形态如何统一

| 形状 | 结构特征 | 例 |
|---|---|---|
| **链（线性）** | 每 state ≤1 个 `next`，无 `branches`，无环 | 今日全部 12 条 chains |
| **树（分叉）** | 出现 `branches`，无回边 | 选型先判「单源/多源」再分链；诊断分「需清理/仅诊断」 |
| **图（一般）** | 出现回边或多入汇合 | 维护环 doctor→curate→plan→(未消)→doctor；多源交叉后汇合 persist |

链是 statechart 的退化特例（每 state 单 `next` 无环），故**旧线性 chains 无损映射**为 machine。迁移方式见计划 **D2**（推荐一次性翻成 machines，消灭双结构；`hops` 语法糖为备选）。

## AI 判分支的落地：两阶段（调研横切结论）

statechart/SCXML 的 guard 是确定性布尔（[statecharts.dev](https://statecharts.dev/what-is-a-statechart.html)）；x-kb 的 `when` 由 AI 判。落地照调研证实的**两阶段模式**（Camunda `[✓]` / XState `[✓]` / LangGraph `[?]` 三方收敛）：

```
AI 决策阶段（在一个 state 内）            转移阶段（stepper）
────────────────────────────           ──────────────────────
AI 读上下文+可选 branches → 选一条 →      stepper 读 AI 的选择(event) → 纯查表转移到目标 state
（非确定性，归 AI；宣告随行）             （确定性、无副作用、可校验/可视化）
```

即：不在配置里塞条件让引擎现算；**AI 在一步内判完、把选择作为 event 交给 stepper，stepper 只做「合法转移 + 存当前态」**。这一特化有 Camunda「AI 处理非确定性部分 + 引擎执行确定性」`[✓]` 与 LangGraph「LLM 节点算 → 纯 router 查表」`[?]`（待核，见调研 §7）先例背书。

## 运行时（kb-flow）与分期（对齐计划）

- **线性 machine**：行为同今——单 `next` 自动推进，`kb-flow next/amend/status` 不变。**现在就有。**
- **分叉 machine（AI 导航）**：`kb-flow next` 到带 `branches` 的 state 时，输出各 `when` 作反向提示 → AI 选一条 → 作为 event 推进；`amend` 仍可动态改余图；回边允许游标回到已访问 state。**这是增量，非本设计前置。**

分期与门槛以**计划**（`../plans/2026-07-12-nonlinear-orchestration-flows.md`）为准：Phase 0 设计定稿（本稿）；Phase 1 schema+校验+线性迁移（行为不变，门槛 D3）；Phase 2 分支导航运行时（门槛=真实非线性用例）；Phase 3 生产迁移。**YAGNI**：kb-flow 近乎零采纳，非线性运行能力等真实用例再上。

## `route_to` 与触发（不变）

- `route_to` 仍三态：直接 hop（skill/虚拟节点）∨ machine id ∨ `skip`；指向的 machine 可线性可非线性，对外语义不变。
- 触发仍是 AI 经 `kb-routing/SKILLS.md` 决策表的活（L1 已确立）；本设计只动「被路由后怎么编排」。

## 校验（④ 护城河扩展）

图结构给确定性校验更实的着力点：
- `initial` 存在且 ∈ `states`。
- 每个 state 的 **effective node（`node ?? key`）**须是**已知** skill 成员或推导虚拟节点；`next` / `branch.next` 须指向**同 machine 内已声明的 state key**；`final` 是终点。
- **可达性**：所有 state 从 `initial` 可达（无孤儿）。
- **终止性**：至少一条路径抵 `final`（防纯死环）；回边合法但不得构成「无出口环」。
- state 是 `next`∨`branches`∨`final` 三者之一且互斥；`branches` 每条须非空 `when` + (`next`∨`final`)。
- 保留 id / 命名空间碰撞规则沿用（machine id 不撞 router/skip/skills，不与直接 hop 重名）。

## 渲染（消除割裂）

- 每个 machine 渲染成**一张 mermaid flowchart**，链/树/图原生表达（分叉多出边带 `when` 标签、回边成环、`final` 标终点）。取代 per-flow 的 chains 图。
- 「成员总览」（今 micro 的 router 分发扇出 + 人批闸门，L2 已简化）保留为一张与编排图**正交**的图，不再混。
- 渲染自研（`@xstate/graph` 表达不了 cycle、Mermaid 在独立包 `@statelyai/graph`——见调研 §0/§2；`@statelyai/graph/mermaid` 仅列 Phase 3 可选依赖，默认自研）。

## 与 L1 / L2 的关系

- **L1（已 commit `a748f0d`）**：删确定性场景匹配器——与本设计**正交且一致**（触发归 AI；`branches` 同样 AI 判）。
- **L2（工作树未 commit）**：删 `flow.graph`（退化的旧跨成员边）。本设计的「图」是 **machine 内的转移图**，与 L2 删的 graph 不是同一物。默认**保留 L2 现状**（线性运行时），本设计的 `machines` 作为 Phase 1+ 新增能力叠加。

## 战略纪律（防堆料）

非线性是用户明确真需求，值得设计通用结构——但守三条（调研 YAGNI）：
1. **分支判定永远归 AI**，配置只给散文 guard，不建确定性分支求值器。
2. **运行时按需分期**，不为「将来的图」现在写重型状态机；线性先行、真实用例门槛。
3. **④ 校验借图结构做实**（可达/终止/引用完整），新增结构**同时**加固护城河。

## 开放决策（归口计划 Task 0.1，本稿按推荐默认成文）

D1（配置形态=`flow.machines`，本稿采用）/ D2（旧线性链：推荐一次性迁 machines）/ D3（现在建不建运行时：推荐先 Phase 0/1、Phase 2 等用例）——详见 [计划](../plans/2026-07-12-nonlinear-orchestration-flows.md) Task 0.1。另需用户提供**真实非线性用例**（本稿以「冲突处理/维护环」示例），作 Phase 2 首个真图校准模型。
