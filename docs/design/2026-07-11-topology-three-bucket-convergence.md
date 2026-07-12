---
status: draft
date: 2026-07-11
---

# Topology 顶层收敛到三桶（nodes / flow / scenarios）设计

> 动机来源：用户对 `.kb-topology.base.yaml` 的心智模型 = **只维护 nodes、flow（图或链）、scenarios 三件事**，其余顶层段要么是这三桶的派生/变体，要么是零消费装饰。本 spec 把当前 8 个「其他」顶层段全部收敛回三桶 + 三标量，消除重复维护面与退化字段。

## 目标与非目标

**目标**：`.kb-topology.base.yaml` 顶层字面只剩 `nodes / flow / scenarios` 三个内容桶，外加 `version / router / render` 三个标量。删除所有「重复镜像」「退化字段」「零消费装饰」。**行为不变**（resolve 路由结果、render 生成物、对账结论与现状一致）。

**非目标**：不新增路由能力；不改 `extends` 的继承机制本身（只随字段增删调整合并语义）；不动 kb-routing 运行时排链协议；不引入「拼错 hop 报错」等新校验（单独议题）。

## 当前 → 目标 段映射

| 当前顶层段 | 去向 | 处理 |
|---|---|---|
| `version` / `router` / `render` | 保留（标量） | 不动 |
| `nodes` | **桶① nodes** | 保留；新增可选 `gates` 属性（承接 human_gates） |
| `edges` | **桶② flow.graph** | 平移进 `flow.graph`；删 `payload_fields` |
| `chains` | **桶② flow.chains** | 平移进 `flow.chains`；链定义唯一收归于此 |
| `scenarios` | **桶③ scenarios** | 保留；删退化 `chain` 字段；`route_to` 升级为三态 |
| `virtual_nodes` | 删 | 改由 flow 推导 |
| `l0_short_circuit` | **桶③ scenarios** | 并入 scenarios，`category: 短路型` + `route_to: skip`；删 `detection` |
| `human_gates` | **桶① nodes.gates** | 下沉为节点属性；`overridable:false` 写死进校验 |

## 目标文件形态

```yaml
version: 2
router: kb-routing
render:
  output_dir: skills-def/kb-routing/references

nodes:
  kb-recall:
    kind: prompt
    path: skills-def/kb-recall/SKILLS.md
    sub_modes: [boundary-sense, confidence-check, history-trace, domain-understand]
  kb-curate:
    kind: prompt
    path: skills-def/kb-curate/SKILLS.md
    sub_modes: [scan, propose, execute]
    gates:                                    # ← human_gates 下沉
      - { sub_mode: propose, enforce: soft, note: 清理提案须人发起，任何路径不可绕过 }
      - { sub_mode: execute, enforce: soft, note: 破坏性写改须人逐项批准 }
  kb-memory:
    kind: prompt
    path: skills-def/kb-memory/SKILLS.md
    sub_modes: [recall, capture, calibrate]
    gates:
      - { sub_mode: calibrate, enforce: soft, note: 记忆校准/破坏性写改须人批 }
  # …其余 6 节点同形（无 gates）

flow:
  graph:                                      # ← 原 edges，删 payload_fields
    - { from: kb-recall, to: external-sources, kind: handoff }
    - { from: kb-recall, to: kb-plan, kind: handoff }
    - { from: external-sources, to: kb-plan, kind: handoff }
    - { from: kb-plan, to: external-sources, kind: handoff }
    - { from: kb-doctor, to: kb-curate, kind: linkage }
    - { from: kb-routing, to: nodes, kind: dispatch }
  chains:                                     # ← 原 chains，链定义唯一真相源
    - { id: tech-selection, name: 技术选型, source: "…常见组合",
        hops: [kb-recall, external-sources, comparison-matrix, kb-plan] }
    - { id: third-party-integration, name: 接入第三方依赖/上游能力,
        source: "…链谱 1",
        hops: [kb-recall, kb-ext-context7, business-implement, kb-websearch, kb-plan] }
    # …其余链同形

scenarios:
  # 路由型（route_to = 节点 id | flow.chains 链 id）
  - { id: implement-feature, category: 任务型, label: 实现功能,
      signal: "用户说「新增/实现/开发」",
      signals: [add, create, build, implement, 新增, 实现, 开发],
      route_to: kb-plan, sub_mode: null, default_depth: L2 }
  # …其余 12 路由场景
  # 短路型（route_to = skip）—— 原 l0_short_circuit 并入
  - { id: mechanical, category: 短路型, label: 机械操作,
      signals: [rename, move, format, 删移单个明确文件],
      route_to: skip }
  # …其余 5 短路判据
```

## 关键机制

### 1. `route_to` 三态分发（resolve）

`route_to` 取值三态，`resolveRouting` 按此分发：

| `route_to` 值 | 语义 | chain_template |
|---|---|---|
| 某 `nodes` 成员 id | 单跳路由 | `[route_to]` |
| 某 `flow.chains` 链 id | 展开命名链 | 该链的 `hops` |
| 字面 `skip` | 短路，不走 KB | 无（宣告「不走 KB」） |

- 现 13 路由场景全是单跳（`route_to = 节点`）；`example.yaml` 的 `doc-health-check`（现内联 `chain: [doc-review, health-check]`）改为 `flow.chains` 里定义一条命名链 + 场景 `route_to: <该链 id>`。
- 退化的 `scenarios[].chain` 字段整体删除。resolve 现有兜底 `scenario.chain?.length ? scenario.chain : [route_to]` 改为按 `route_to` 三态判定。

### 2. 短路优先级（resolve）

- resolve 先匹配 `category: 短路型` 的场景，再匹配其余（保持 l0 优先于场景的现有行为）。实现上：`matchL0ShortCircuit(text, scenarios.filter(s => s.category === '短路型'))` → 命中则宣告不走 KB；未命中再 `matchScenarioBySignals(text, scenarios.filter(s => s.category !== '短路型'))`。
- `duplicate_recall` 的 **session 短路**（靠 `input.sessionRecallDone` 标志、不靠文本 signals）逻辑原样保留——改为在短路型场景里 `find(s => s.id === 'duplicate_recall')`。

### 3. 虚拟节点推导（getVirtualNodes）

- `getVirtualNodes(topology)` 改为：收集 `flow.graph` 的 `from`/`to` ∪ `flow.chains` 各 `hops`，减去 `nodes` 成员 id、减去 `router`、减去字面 `skip` 与保留词 `nodes`（dispatch 边的 `to: nodes` 是占位符非真实节点）→ 得虚拟节点集，再并入 router（沿用现有「含调度器 id」约定）。
- 删除 `DEFAULT_VIRTUAL_NODES` 常量与 yaml `virtual_nodes` 段。虚拟节点集永远与 flow 实际引用自洽，零手工维护。

### 4. 人批闸门下沉（nodes.gates）

- 节点可选 `gates: [{ sub_mode, enforce, note }]`。`sub_modes` 保持纯字符串数组不动（`loadSkillSubModes` 对账、`extends` 合并、相关测试零改动）。
- `overridable: false` 是所有闸门恒定值，不再入 yaml——写死进校验与 `extends` 治理锁（见下）。
- `getRequiredHumanGates(topology)` 改为遍历 `nodes[id].gates` 摊平成 `{ skill: id, stage: sub_mode }[]`（对外契约不变，供既有消费方）。

## 校验（validateTopologySchema / validateTopologyExtended）变更

- `REQUIRED_TOP_LEVEL_KEYS`：`[version, nodes, edges, chains, l0_short_circuit, scenarios, human_gates]` → `[version, nodes, flow, scenarios]`。
- **flow 段校验**（新）：`flow.graph` 每条须 `from`/`to`/`kind`；`flow.chains` 每条须 `id` + `hops`(≥2)，链 id 唯一。
- **scenarios 校验**（改）：
  - `signal`（单数，人读）**仅路由型必填**（`category !== 短路型`）——它喂 `x-kb scenarios` 菜单，`cli.test` 有断言。短路型（原 l0）**不带 `signal`**（原 l0 本就无此字段，也从不进菜单），只需 `label` + `signals`。
  - 删「`chain` 必须非空数组」规则；改校验 `route_to`：须为 `nodes` 成员 id ∨ `flow.chains` 链 id ∨ 字面 `skip`。
  - 短路型场景（`category: 短路型`）须 `route_to: skip`；反之 `route_to: skip` 须 `category: 短路型`（双向锁，防漏填）。
- **node.gates 校验**（新）：`gate.sub_mode` 须在该节点 `sub_modes` 内；`enforce ∈ {soft, hook}`。删除独立 `human_gates` 段校验。
- hop 合法性（`isValidHopNode`）、边引用校验：数据源从 `edges`/`chains` 改为 `flow.graph`/`flow.chains`；hop 集合额外容忍字面 `skip` 不作为 hop（skip 只出现在 scenario.route_to，不入 flow）。
- `getSpectrumChainIds` / `getL0Ids`：
  - `getSpectrumChainIds(topology)` 数据源 `chains` → `flow.chains`。
  - `getL0Ids(topology)` 从 `l0_short_circuit` → `scenarios.filter(category==='短路型').map(id)`。

## 渲染（kb-topology-render）变更

四张 Mermaid 图改数据源，输出应与现状**字节一致**（或等价，须重渲染并接受新 diff 作为基线）：

- `renderMacroMermaid`：L0 计数 `l0_short_circuit.length` → `scenarios.filter(短路型).length`。
- `renderMesoMermaid`：`scenarios` 分组按 `category`；短路型作为一个 category 出现，其条目 `route_to: skip` 渲染为「不走 KB」。**决策**：meso 图是否展示短路型？现状 meso 只画路由场景（l0 不在 meso，另在 macro 以计数出现）。为保持生成物稳定，**meso 渲染过滤掉 `category: 短路型`**，短路仍只在 macro 计数体现——与现状一致。
- `renderMicroMermaid`：边 `edges` → `flow.graph`；闸门 `human_gates` → 遍历 `nodes[].gates`（`skill`=节点 id，`stage`=sub_mode）。
- `renderChainsMermaid`：`chains` → `flow.chains`。

> 生成物 diff 处理：改完先 `x-kb render` 重生成，人工核对 diff 仅为「数据源迁移导致的等价变化」而非语义漂移，再把新生成物纳入基线。

## 对账（kb-check-topology）变更

- **scenarios 条数对账**（关键坑）：`reconcileTopology` 现在拿 `topology.scenarios.length` 与 README 速查表（13 行）比。短路型并入后 `scenarios` = 13 路由 + 6 短路 = 19。**必须先过滤 `category !== '短路型'` 再与 README 的 13 行逐行对账**，否则假红。`EXPECTED_SCENARIOS = 13` 语义改为「路由型场景数」。
- 短路型场景**不进 README 速查表**（README 速查表是路由场景文档，与现状一致；l0 现也不在该表）。
- **`x-kb scenarios` 菜单**（`cli/commands/kb-topology-scenarios.mjs`）：须过滤 `category !== '短路型'`，菜单保持 13 行 `id+signal`（短路型无 `signal`，且现 l0 从不进菜单——过滤后行为与现状一致）。
- 子模式对账（`loadSkillSubModes` vs `nodes[].sub_modes`）：`sub_modes` 纯数组不动，**零改动**。
- 链谱对账（`extractChainSpectrumNumbers` vs `getSpectrumChainIds`）：`getSpectrumChainIds` 数据源改 `flow.chains`，逻辑不变。
- `render.output_dir` 兜底、`checkGeneratedArtifactsSync` 逻辑不变。

## `extends` 合并语义（kb-topology-extends）变更

`mergeTopology` 逐段合并表随字段增删调整：

| 段 | 合并键 | 同键行为 | 治理锁 |
|---|---|---|---|
| `nodes` | `id` | 数组字段(`entry_signals`/`sub_modes`)去重追加；`gates` **按 `sub_mode` upsert**，派生不得删除/削弱 base 中 `enforce` 已声明的 gate → 冲突报错（**治理锁从 human_gates 迁移至此**）；其余标量派生覆盖 | ✋ |
| `flow.graph` | `from`+`to`+`kind` | 去重追加（无 payload_fields 可并） | — |
| `flow.chains` | `id` | `hops` 派生整体替换；其余覆盖 | — |
| `scenarios` | `id` | 派生整体覆盖，新键追加末尾（顺序=优先级） | — |

- 删除 `virtual_nodes`、`edges`、`chains`、`l0_short_circuit`、`human_gates` 的顶层合并分支。
- `flow` 段：base 与派生各有 `flow.{graph,chains}` 时按上表逐子段合并（非整体覆盖）。
- 顶层 `version` 一致性校验不变。

## 影响面清单

**代码（5 文件）**
- `cli/lib/kb-topology.mjs`：`REQUIRED_TOP_LEVEL_KEYS`、`getVirtualNodes`（推导）、`validateTopologySchema`（flow/scenarios/gates 段）、删 `DEFAULT_VIRTUAL_NODES`。
- `cli/domain/kb-topology-resolve.mjs`：`route_to` 三态分发、短路型过滤匹配、`duplicate_recall` session 短路。
- `cli/domain/kb-topology-validate.mjs`：flow 引用校验、`getSpectrumChainIds`/`getL0Ids`/`getRequiredHumanGates` 数据源。
- `cli/render/kb-topology-render.mjs`：四图数据源迁移。
- `cli/kb-check-topology.mjs`：scenarios 对账过滤短路型、`EXPECTED_SCENARIOS` 语义。
- `cli/commands/kb-topology-scenarios.mjs`：菜单过滤 `category !== 短路型`。
- `cli/lib/kb-topology-extends.mjs`：`mergeTopology` 合并表、gates 治理锁。

**数据/文档**
- `.kb-topology.base.yaml`：重写为三桶形态 + 顶部注释更新。
- `.kb-topology.example.yaml`：改新形态（`doc-health-check` 多跳改 `flow.chains` 命名链 + `route_to`）。
- `README.md`：顶部段落/对账说明若引用旧段名则更新；场景速查表仍 13 行（不动）。
- 生成物（`generated-topology-*.mmd.md` ×4）：`x-kb render` 重生成。
- `routing-topology-and-chains.md`：链谱编号引用不变（`flow.chains[].source` 保留「链谱 N」）。

**测试**
- `tests/topology.test.mjs`：schema fixtures `chain: [...]` → `route_to`；flow 段/gates 校验用例。
- `tests/cli.test.mjs`：`resolve chain_template` 断言（现盯 `scenario.chain`）改为盯 `route_to` 三态展开；scenarios 菜单 `id+signal` 断言不变。
- `tests/topology-extends.test.mjs`：`virtual_nodes` 去重追加用例删除/改写；scenarios `chain` → `route_to`；`flow`/`gates` 合并用例新增。
- `tests/flow.test.mjs`：链展开数据源若引用旧 `chains` 段则跟随迁移（须核查）。

## 迁移与验收

- **一次性重写**（非渐进兼容）：base/example/生成物/测试同批改。旧段名（`edges`/`chains`/`l0_short_circuit`/`human_gates`/`virtual_nodes`）不再兼容读取——本仓自持，无外部消费方，可硬切。
- 验收门：`node cli/kb-check-topology.mjs` 全绿 + 全测试套件绿 + `x-kb render` 后 `git diff` 生成物仅等价迁移变化。
- 行为回归重点：`x-kb resolve --text ...` 对 13 路由场景 + 6 短路判据的路由结论与迁移前逐条一致（可用现 `SCENARIO_RESOLVE_FIXTURES` + l0 fixture 对拍）。

## 待实现时确认的细节

- `flow.chains[].source` 保留原样（含「链谱 N」供 spectrum 对账）——非链谱链的 `source: "…常见组合"` 是否一并删？倾向删（死字），但保留亦无害，实现时按「零消费即删」原则处理。
- meso 图过滤短路型的决策已在上文锁定（保持生成物稳定）。
