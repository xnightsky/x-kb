---
status: approved
date: 2026-07-11
---

# Topology 根级收敛到 skills / cli 双桶设计

> **⚠ 历史存档（2026-07-12 标注）**：本文聚焦「根级收敛为 skills/cli 双桶」这一维度；其 scenarios/flow 内部字段样例（`signals`/`sub_mode`/`default_depth`、`flow.graph`、`resolveRouting` 三态分发）以撰写时形态为准，其中部分已被后续 **L1**（拆确定性预路由）/ **L2**（删 `flow.graph`）/ **machines-only cutover**（`cli.flow.chains`/`hops` 整体切换为 statechart `cli.flow.machines`/`states`，不兼容旧格式）删除或取代，**勿照抄本文配置样例**。末态见 `2026-07-12-topology-l1-prune-deterministic-router.md` 与 `2026-07-12-nonlinear-orchestration-graph-native-flows.md`。

> 动机来源：用户希望 `.kb-topology*.yaml` 的根级先表达职责边界，而不是平铺实现段。根级只保留文件元数据 `version`、可选继承元数据 `extends`，以及 `skills`（可执行节点注册表）与 `cli`（确定性编排数据）两个内容桶，消除重复维护面与退化字段。

## 目标与非目标

**目标**：`.kb-topology.base.yaml` 根级字面只剩 `version / skills / cli`；派生文件另可出现 `extends`。`skills` 承载可执行节点注册，`cli` 承载 router、render、flow 与 scenarios。删除所有「重复镜像」「退化字段」「零消费装饰」。**行为不变**（resolve 路由结果、render 生成物、对账结论与现状一致）。

**非目标**：不新增路由能力；不改 `extends` 的继承机制本身（只随字段增删调整合并语义）；不动 kb-routing 运行时排链协议；不引入「拼错 hop 报错」等新校验（单独议题）。

## 当前 → 目标 段映射

| 当前顶层段 | 去向 | 处理 |
|---|---|---|
| `version` | 根级元数据 | 保留 |
| `extends` | 根级继承元数据 | 仅派生文件可选；支持字符串或字符串数组，展开后不进入运行态对象 |
| `router` / `render` | **桶② cli** | 平移为 `cli.router` / `cli.render` |
| `nodes` | **桶① skills** | 改名为 `skills`；新增可选 `gates` 属性（承接 human_gates） |
| `edges` | **cli.flow.graph** | 平移；删 `payload_fields` |
| `chains` | **cli.flow.chains** | 平移；链定义唯一收归于此 |
| `scenarios` | **cli.scenarios** | 平移；删退化 `chain` 字段；`route_to` 升级为三态 |
| `virtual_nodes` | 删 | 改由 flow 推导 |
| `l0_short_circuit` | **cli.scenarios** | 并入，`category: 短路型` + `route_to: skip`；删 `detection` |
| `human_gates` | **skills.<id>.gates** | 下沉为节点属性；`overridable:false` 写死进校验 |

## 规范性完整目标结构

以下样例覆盖末态的全部根键、所有内容桶和所有节点/路由分支；省略的是生产枚举数量，不省略任何结构类型。base 文件不得含 `extends`，派生文件可用字符串或字符串数组形式声明 `extends`。

```yaml
version: 2

skills:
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
  inline-review:
    kind: prompt
    payload: 请审查输入内容
  health-check:
    kind: script
    run: node cli/kb-check-topology.mjs
    gate: true
    enforce: soft

cli:
  router: kb-routing
  render:
    output_dir: skills-def/kb-routing/references
  flow:
    graph:
      - { from: kb-recall, to: external-sources, kind: handoff }
      - { from: kb-routing, to: skills, kind: dispatch }
    chains:
      - id: tech-selection
        name: 技术选型
        source: skills-def/kb-routing/SKILLS.md 常见组合
        hops: [kb-recall, external-sources, comparison-matrix, kb-plan]
  scenarios:
    - id: implement-feature
      category: 任务型
      label: 实现功能
      signal: 用户说「新增/实现/开发」
      signals: [add, create, build, implement, 新增, 实现, 开发]
      route_to: kb-plan
      sub_mode: null
      default_depth: L2
    - id: technology-selection
      category: 任务型
      label: 技术选型
      signal: 用户要求比较或选择技术方案
      signals: [compare, evaluate, 对比, 选型]
      route_to: tech-selection
      sub_mode: null
      default_depth: E2
    - id: mechanical
      category: 短路型
      label: 机械操作
      signals: [rename, move, format, 删移单个明确文件]
      route_to: skip
```

派生文件的最小输入形态（`version` 可显式声明，也可由 base 继承）：

```yaml
version: 2
extends:
  - ./.kb-topology.base.yaml
skills: {}
cli:
  flow: { graph: [], chains: [] }
  scenarios: []
```

空数组遵循加法合并语义，不表示清空 base；若派生文件没有对应增量，推荐直接省略该子段。

根级合法性：展开后的运行态对象必填 `version / skills / cli`；派生输入可只声明 `extends` 与需要覆盖的 `skills`/`cli` 子段。末态禁止根级出现 `nodes / router / render / flow / scenarios / edges / chains / virtual_nodes / l0_short_circuit / human_gates`。

## 关键机制

### 1. `route_to` 三态分发（resolve）

`route_to` 取值三态，`resolveRouting` 按此分发：

| `route_to` 值 | 语义 | chain_template |
|---|---|---|
| 直接 hop id：某 `skills` 成员 id 或由 `cli.flow` 推导出的虚拟节点 id | 单跳路由 | `[route_to]` |
| 某 `cli.flow.chains` 链 id | 展开命名链 | 该链的 `hops` |
| 字面 `skip` | 短路，不走 KB | 无（宣告「不走 KB」） |

- “三态”按分发行为计数：直接 hop、命名链、短路。直接 hop 内含注册节点和虚拟节点两个来源，不另算第四种分发行为。
- 生产路由场景当前以单跳为主，其中 `solution-comparison → external-sources` 是虚拟节点单跳；`example.yaml` 的 `doc-health-check`（现内联 `chain: [doc-review, health-check]`）改为 `cli.flow.chains` 里定义一条命名链 + 场景 `route_to: <该链 id>`。
- 退化的 `cli.scenarios[].chain` 字段整体删除。resolve 现有兜底 `scenario.chain?.length ? scenario.chain : [route_to]` 改为按 `route_to` 三态判定。
- id 命名空间必须无歧义：`cli.router` 的实际值、`skip` 与占位符 `skills` 都是保留 id；`skills` id 和 `cli.flow.chains[].id` 均不得使用这些保留 id，chain id 还不得与任何直接 hop id 重名。同名 flow 引用若已是 `skills` 成员，按注册节点处理，不再计入虚拟节点。

### 2. 短路优先级（resolve）

- resolve 先匹配 `category: 短路型` 的场景，再匹配其余（保持 l0 优先于场景的现有行为）。实现上以 `topology.cli.scenarios` 为唯一数据源。
- `duplicate_recall` 的 **session 短路**（靠 `input.sessionRecallDone` 标志、不靠文本 signals）逻辑原样保留——改为在短路型场景里 `find(s => s.id === 'duplicate_recall')`。

### 3. 虚拟节点推导（getVirtualNodes）

- `getVirtualNodes(topology)` 改为：收集 `cli.flow.graph` 的 `from`/`to` ∪ `cli.flow.chains` 各 `hops`，减去 `skills` 成员 id、减去 `cli.router`、减去字面 `skip` 与保留词 `skills`（dispatch 边的 `to: skills` 是占位符非真实节点）→ 得虚拟节点集，再并入 router（仅沿用渲染侧“集合含调度器 id”的既有约定）。
- route 校验不得直接把 `getVirtualNodes()` 全集视为可直达目标；可直达虚拟 hop = `getVirtualNodes()` 再排除 `cli.router`。`route_to: cli.router` 始终非法，不因 router 出现在渲染节点集合而新增路由能力。
- 删除 `DEFAULT_VIRTUAL_NODES` 常量与 yaml `virtual_nodes` 段。虚拟节点集永远与 flow 实际引用自洽，零手工维护。

### 4. 人批闸门下沉（skills.<id>.gates）

- 节点可选 `gates: [{ sub_mode, enforce, note }]`。`sub_modes` 保持纯字符串数组不动（`loadSkillSubModes` 对账、`extends` 合并、相关测试零改动）。
- `overridable: false` 是所有闸门恒定值，不再入 yaml——写死进校验与 `extends` 治理锁（见下）。
- `getRequiredHumanGates(topology)` 改为遍历 `skills[id].gates` 摊平成 `{ skill: id, stage: sub_mode }[]`（对外契约不变，供既有消费方）。

## 校验（validateTopologySchema / validateTopologyExtended）变更

- 根级校验：base 必须含 `[version, skills, cli]`，派生输入可另含 `extends`；展开后的运行态对象不得保留 `extends`。`cli.router`、`cli.flow.graph`、`cli.flow.chains`、`cli.scenarios` 必填；`cli.render` 可选，缺失时使用单点默认输出目录。
- **cli.flow 段校验**（新）：`cli.flow.graph` 每条须 `from`/`to`/`kind`；`cli.flow.chains` 每条须 `id` + `hops`(≥2)，链 id 唯一。
- **cli.scenarios 校验**（改）：
  - `signal`（单数，人读）**仅路由型必填**（`category !== 短路型`）——它喂 `x-kb scenarios` 菜单，`cli.test` 有断言。短路型（原 l0）**不带 `signal`**（原 l0 本就无此字段，也从不进菜单），只需 `label` + `signals`。
  - 删「`chain` 必须非空数组」规则；改校验 `route_to`：须为直接 hop id（`skills` 成员或推导虚拟节点）∨ `cli.flow.chains` 链 id ∨ 字面 `skip`。
  - 短路型场景（`category: 短路型`）须 `route_to: skip`；反之 `route_to: skip` 须 `category: 短路型`（双向锁，防漏填）。
- **skills.gates 校验**（新）：`gate.sub_mode` 须在该节点 `sub_modes` 内；`enforce ∈ {soft, hook}`。删除独立 `human_gates` 段校验。
- hop 合法性（`isValidHopNode`）、边引用校验：数据源从 `edges`/`chains` 改为 `cli.flow.graph`/`cli.flow.chains`；hop 集合额外容忍字面 `skip` 不作为 hop。
- `getSpectrumChainIds` / `getL0Ids`：
  - `getSpectrumChainIds(topology)` 数据源 `chains` → `cli.flow.chains`。
  - `getL0Ids(topology)` 从 `l0_short_circuit` → `cli.scenarios.filter(category==='短路型').map(id)`。

## 渲染（kb-topology-render）变更

四张 Mermaid 图改数据源，输出应与现状**字节一致**（或等价，须重渲染并接受新 diff 作为基线）：

- `renderMacroMermaid`：L0 计数 `l0_short_circuit.length` → `cli.scenarios.filter(短路型).length`。
- `renderMesoMermaid`：`cli.scenarios` 分组按 `category`。为保持生成物稳定，过滤 `category: 短路型`，短路仍只在 macro 计数体现。
- `renderMicroMermaid`：边 `edges` → `cli.flow.graph`；闸门 `human_gates` → 遍历 `skills.*.gates`（`skill`=节点 id，`stage`=sub_mode）。
- `renderChainsMermaid`：`chains` → `cli.flow.chains`。

> 生成物 diff 处理：改完先 `x-kb render` 重生成，人工核对 diff 仅为「数据源迁移导致的等价变化」而非语义漂移，再把新生成物纳入基线。

## 对账（kb-check-topology）变更

- **scenarios 条数对账**（关键坑）：`reconcileTopology` 改从 `topology.cli.scenarios` 取值；短路型并入后共 19 条，须先过滤 `category !== '短路型'` 再与 README 的 13 行逐行对账。
- 短路型场景**不进 README 速查表**（README 速查表是路由场景文档，与现状一致；l0 现也不在该表）。
- **`x-kb scenarios` 菜单**（`cli/commands/kb-topology-scenarios.mjs`）：须过滤 `category !== '短路型'`，菜单保持 13 行 `id+signal`（短路型无 `signal`，且现 l0 从不进菜单——过滤后行为与现状一致）。
- 子模式对账（`loadSkillSubModes` vs `skills.*.sub_modes`）：`sub_modes` 纯数组不动。
- 链谱对账（`extractChainSpectrumNumbers` vs `getSpectrumChainIds`）：`getSpectrumChainIds` 数据源改 `cli.flow.chains`，逻辑不变。
- `cli.render.output_dir` 兜底、`checkGeneratedArtifactsSync` 逻辑不变。

## `extends` 合并语义（kb-topology-extends）变更

`mergeTopology` 逐段合并表随字段增删调整：

| 段 | 合并键 | 同键行为 | 治理锁 |
|---|---|---|---|
| `skills` | `id` | `kind` 不可跨继承改变；数组字段(`entry_signals`/`sub_modes`)去重追加；`gates` 按 `sub_mode` 合并；其余标量由派生覆盖，展开后重新执行节点形态互斥校验 | ✋ |
| `cli.flow.graph` | `from`+`to`+`kind` | 去重追加 | — |
| `cli.flow.chains` | `id` | `hops` 派生整体替换；其余覆盖 | — |
| `cli.scenarios` | `id` | 派生整体覆盖，新键追加末尾（顺序=优先级） | — |

- 删除 `virtual_nodes`、`edges`、`chains`、`l0_short_circuit`、`human_gates` 的顶层合并分支。
- `cli` 不整体覆盖：`router`/`render` 按既有标量或对象规则覆盖，`flow` 与 `scenarios` 按上表合并。
- 顶层 `version` 一致性校验不变。
- `skills` 同 id 的治理规则：派生声明不同 `kind` 直接冲突；同 kind 时 `path/payload/run/gate/enforce` 等普通字段按派生覆盖，合并结果仍须满足 prompt 的 `path XOR payload`、script 的 `run` 必填及 `gate:true → enforce∈{soft,hook}`。派生若造成混合形态，schema 报错，不静默清理字段。
- gate 没有 `soft/hook` 强弱排序：base 已存在某 `sub_mode` gate 时，派生对该项的任何再次声明（包括只改 `note`）均报治理锁冲突；新 `sub_mode` gate 可追加，但仍须通过 schema。删除 gate 不提供配置语义。

## 影响面清单

**代码（12 文件）**
- `cli/lib/kb-topology.mjs`：`REQUIRED_TOP_LEVEL_KEYS`、`getVirtualNodes`（推导）、`validateTopologySchema`（`skills` 与 `cli` 子段）、删 `DEFAULT_VIRTUAL_NODES`。
- `cli/domain/kb-topology-resolve.mjs`：读取 `cli.scenarios`/`cli.flow.chains`，实现 `route_to` 三态分发、短路型过滤匹配、`duplicate_recall` session 短路。
- `cli/domain/kb-topology-validate.mjs`：读取 `skills`/`cli.flow`，迁移引用校验与各 getter 数据源。
- `cli/render/kb-topology-render.mjs`：四图数据源迁移。
- `cli/kb-check-topology.mjs`：scenarios 对账过滤短路型、`EXPECTED_SCENARIOS` 语义。
- `cli/commands/kb-topology-scenarios.mjs`：菜单过滤 `category !== 短路型`。
- `cli/lib/kb-topology-extends.mjs`：`mergeTopology` 合并表、gates 治理锁。
- `cli/domain/kb-topology-flow.mjs`：命名链查询迁到 `cli.flow.chains`。
- `cli/commands/kb-topology-chains.mjs`：catalog 迁到 `skills`、`cli.flow.chains` 与短路型 scenarios。
- `cli/commands/kb-topology-run-node.mjs`：可执行节点查询迁到 `skills`。
- `cli/commands/kb-topology-attention.mjs`：当前节点查询迁到 `skills`。
- `cli/commands/kb-topology-config.mjs`：`chain`/`node` add/edit/rm 写入器，`doc.get('nodes')`/`doc.get('chains')` → `doc.get('skills')`/`doc.getIn(['cli','flow','chains'])`（原 11 文件清单遗漏的消费方，Task 5 执行期发现：它直接用 `yaml.parseDocument` 编辑顶层键，与 base/example 真实数据翻转强耦合，翻转当场即会打断此消费方，故补入影响面）。

**数据/文档**
- `.kb-topology.base.yaml`：重写为 `version / skills / cli` 形态 + 顶部注释更新。
- `.kb-topology.example.yaml`：保留根级 `extends`，其扩展内容迁入 `skills` 与 `cli`。
- `README.md`：顶部段落/对账说明若引用旧段名则更新；场景速查表仍 13 行（不动）。
- 生成物（`generated-topology-*.mmd.md` ×4）：`x-kb render` 重生成。
- `routing-topology-and-chains.md`：链谱编号引用不变（`cli.flow.chains[].source` 保留「链谱 N」）。

**测试**
- `tests/topology.test.mjs`：schema fixtures `chain: [...]` → `route_to`；flow 段/gates 校验用例。
- `tests/cli.test.mjs`：`resolve chain_template` 断言（现盯 `scenario.chain`）改为盯 `route_to` 三态展开；scenarios 菜单 `id+signal` 断言不变。
- `tests/topology-extends.test.mjs`：`virtual_nodes` 去重追加用例删除/改写；scenarios `chain` → `route_to`；`flow`/`gates` 合并用例新增。
- `tests/flow.test.mjs`：链展开数据源若引用旧 `chains` 段则跟随迁移（须核查）。

## 迁移与验收

- **末态硬切、过程兼容**：迁移期允许加法式 upconvert 垫片保证每次提交全绿；base/example 翻成双桶后垫片变为 no-op；最终任务删除垫片及全部旧键读取分支。末态不兼容旧根段。
- upconvert 按 legacy 键存在性逐桶刷新，不因已有 `skills` 或 `cli` 就整体早退：只要存在旧 `nodes`，就以它及 `human_gates` 为阶段性权威重新派生 `skills`；只要存在任一旧 CLI 编排键，就以旧编排字段为阶段性权威重新派生 `cli`。这样尚未迁移的 config 命令修改旧字段后不会被 stale 双桶镜像遮蔽。完全无 legacy 键的纯新结构严格 no-op；legacy 输入未变化时重复刷新幂等。最终任务删除垫片及旧键后，该阶段性权威规则随之消失。
- upconvert 必须消化 legacy `scenarios[].chain`：长度大于 1 时在 `cli.flow.chains` 追加确定性临时链 id（如 `legacy-scenario-<scenario.id>`），并把场景 `route_to` 改指该链；长度为 1 时直接以该 hop 作为 `route_to`。若目标临时链 id 已存在且 hops 完全相同则复用；若 hops 不同则从 `-2` 起递增选择首个未占用后缀，并让 `route_to` 指向新 id，绝不静默复用错误 hops。这样新 resolve 停读 `scenario.chain` 后，真实数据翻转前仍保持多跳行为。临时链在真实 base/example 翻转时替换为正式命名链，最终不得残留 `legacy-scenario-*`。
- 在正式双桶 `mergeTopology` 落地前，旧 merge 可能丢弃每层 parse 后补出的双桶字段；过渡期 `loadTopology` 须在完整 extends 展开结束后再次 upconvert，再做 schema 校验。`validateTopologySchema(data)` 也须先生成一次非递归 upconvert 兼容视图再校验，使尚未迁移的 config 命令可直接提交原始旧结构，并能校验其刚修改的旧字段。正式 merge 仍须覆盖字符串/数组 extends 与 diamond；最终随垫片一起删除末端 upconvert 接线。
- Task 1 可在旧 `mergeTopology` 中加入最小双桶保留合并作为 Task 3 的前置垫片，但范围仅限保证 `skills/cli` buckets、extends list/diamond 与 `legacy-scenario-*` 临时链在展开中不丢失；`skills.kind` 冲突、gates 治理锁及完整双桶合并语义仍由 Task 3 实现和验收，不得在 Task 1 宣称完成。
- 验收门：`node cli/kb-cli.mjs render` 成功，随后 `node cli/kb-check-topology.mjs` 确认生成物与 topology 同步，最后 `pnpm run check` 全绿。人工 diff 只评审生成物的等价迁移，不以整个工作树必须干净作为验收前提。
- 行为回归重点：将 13 个路由场景 + 6 个短路判据全部纳入确定性 fixture，对迁移前后的 `route_to`、`chain_template`、短路结论逐条对拍；其中必须覆盖虚拟节点直达 `solution-comparison → external-sources`，以及 skill/chain 与 `skip`、`skills`、动态 `cli.router` 值的碰撞负例。

## 待实现时确认的细节

- `flow.chains[].source` 保留原样（含「链谱 N」供 spectrum 对账）——非链谱链的 `source: "…常见组合"` 是否一并删？倾向删（死字），但保留亦无害，实现时按「零消费即删」原则处理。
- meso 图过滤短路型的决策已在上文锁定（保持生成物稳定）。
