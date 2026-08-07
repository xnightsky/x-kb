# 子命令详解

> **CLI 定位**：CLI 是可选的外部确定性执行器，读取 AI/用户维护的拓扑数据（`.kb-topology.yaml`），驱动流程。
> Skill 本身不依赖 CLI，它的入参来自调用方上下文，不是来自 CLI 配置。
> 触发/意图判断/分支选路始终归 AI（`kb-routing/SKILLS.md` 决策表）；CLI 不做任何确定性场景匹配。
> 概念先修：不熟悉 `machines`/`states`/`route_to`/`cli.enable` 这些词，先看 [`concepts.md`](concepts.md)。

用 `x-kb --help`（或 `node cli/kb-cli.mjs --help`）随时看可用动词：

```text
用法: x-kb <validate|flow|chains|chain|node|scenarios|scenario|run-node|attention|skills|plugins|enable|disable|trace-on|trace-off> [options]

  validate   拓扑 schema + 结构约束（无环/跳数/成员/闸门）
  flow       链路状态机（多实例：--as/--on）
  chains     路由目录（链谱/成员/L0/活跃实例；--status 只吐实例态）
  chain      配置链谱模板（add/edit/rm；写 .kb-topology.yaml → 自动 validate）
  node       配置节点模板（add/edit/rm；写 .kb-topology.yaml → 自动 validate）
  scenarios  场景菜单（仅 id+label，省 token；供 hook 注入）
  scenario   按 id 精确取一个场景，吐编排链（每节点标注 kind 及披露/执行）
  run-node   执行族节点：以 shell 跑其 run 命令，输出结果与 pass/fail
  attention   hook 载荷决策入口：空闲→场景菜单 / 有实例僵住→催办 pump（只读，不写 sync）
  skills     x-kb 自说明书召回（list / get <topic>；只读）
  plugins    外部插件工具（list；显式扫描 PATH，普通 help 不扫描）
  enable     开启 KB 路由总闸（写运行时 cli.enable:true）
  disable    关闭 KB 路由总闸（cli.enable:false → 不再召回场景）
  trace-on   开启召回 trace（写 cli.trace.enable:true；召回追加 JSONL，区分 hook/manual）
  trace-off  关闭召回 trace（cli.trace.enable:false → 默认态，不再留痕）

运行 `x-kb plugins list` 查看当前 PATH 可发现的外部插件。
```

未知子命令会**先尝试外部子命令插件**（PATH 上的 `x-kb-<name>`，见 [外部子命令插件](plugins.md)）；仍未命中才非零退出并打印可用动词列表。本文下面逐个过一遍内置动词。

`x-kb plugins list [--json]` 是显式插件发现入口：它按 PATH 顺序列出真正可调用的插件及遮蔽/内置冲突诊断，不执行插件。普通 help 与其他命令不会因此扫描 PATH。

---

## 输出形态 `--format raw|json|tag`（披露/get verb 通用）

`scenarios` / `scenario` / `chains` / `skills` 四个披露 verb 共享一条统一输出形态轴：

- `raw`（默认）——人类可读文本，**无兼容承诺**（格式可随时微调，勿机器解析）。
- `json`——结构化输出；`--json` 是 `--format json` 的**别名**（永久保留）。
- `tag`——薄边界包裹 `<x-kb cmd="…" id="…" kind="…" v="1">…</x-kb>`，`body` 即对应 `raw` 文本，只是外面套一层机器可定位的边界；供消费方 / hook 把 x-kb 的输出从上下文里干净切出。`kind` 取值：`menu`（scenarios / skills list）、`disclose`（scenario / skills get）、`steer`（scenario `--print`）、`catalog` / `status`（chains / chains `--status`）。

约束：

- `--json` 与 `--format` 不可同用（冲突报错，退出码 1）。
- `--format tag` 仅披露 verb 支持；非披露 verb（`validate` / `flow` / `attention` / `run-node` / `chain` / `node` / `enable` / `disable`）遇 `--format tag` 显式报错退出，不静默忽略。
- `attention` 是机器决策通道，本就 JSON-only，无 `raw`/`tag`。

> `tag` = 边界，≠ 可解析。想要**里面**也结构化，用 `--format json`（同轴另一值），别指望 tag 把 `chains` 的空格分隔列变整齐。

---

## `validate` — 拓扑校验

检查拓扑的 schema + 结构约束：无环、machines 三态互斥、成员存在、`route_to` 引用完整、闸门声明合法、`cli.enable`/场景 `enable` 类型等。

```bash
x-kb validate
# ✓ 拓扑文件校验通过 (D:\workspace\project\x-kb\.kb-topology.base.yaml)

x-kb validate --json
```

```json
{
  "ok": true,
  "errors": [],
  "path": "D:\\workspace\\project\\x-kb\\.kb-topology.base.yaml"
}
```

失败时人类可读模式把每条错误各打一行 `✗ ...` 到 stderr，退出码 1；`--json` 模式把 `errors` 数组塞进同一个对象、退出码同样非零。

---

## `flow` — 多跳链路状态机

`flow` 把 `kb-routing` 排出的多跳链落到磁盘状态，按会话/实例两级隔离（`<KB_FLOW_DIR>/<会话键>/<实例名>.json`），24h 未动则惰性淘汰。它专治「AI 只点第一跳」：每推进一次，就给出下一步 dispatch，直到链完成。

| 子命令 | 作用 |
| --- | --- |
| `start "<链>" [--as <名>]` | 手写链播种（逗号分隔，每项 `node` 或 `node:arg`，≥2 跳） |
| `start --chain <id> [--as <名>]` | 从 `.kb-topology.yaml` 的 `cli.flow.machines` 实例化其**线性路径**（machine 里可能有分支/回边，Phase 1 运行时只走展开出的线性前缀） |
| `next [--on <名>] [--result "<一句话>"]` | 当前跳标 done，推进到下一跳；到末跳则完成并清状态 |
| `amend [--on <名>] "<新余链>"` | 替换 cursor 起的余链（保留已 done） |
| `status [--on <名>]` | 只读重打印当前链路态 |
| `list` | 列出所有活跃实例（跨会话；`▸` 标本会话） |
| `abort [--on <名>]` | 中止并清状态 |
| `--print` | 全命令通用：包裹成 `[kb-flow▸AI] ...` 反向提示（instructions-as-data），让 AI 原样 relay + 续 pump；默认不带，只吐干净状态块 |

`--on` 可省略：本会话只有 1 个活跃实例时自动推断；0 个按各命令原行为报错；≥2 个必须显式指定，否则报错列出现有实例名。

### 从链谱启动（`--chain`）

```bash
x-kb flow start --chain recall-external-plan --as demo
```

```text
**[kb-flow]** 链路启动 · 3 跳（实例：demo）
┌─ kb-flow ───────────────────────────
│ → kb-recall        DISPATCH  (1/3)
│   external-sources pending
│   kb-plan          pending
└────────────────────────────────────
下一步：调起 kb-recall；出结论后运行
  x-kb flow next --on demo --result "<一句话>"
```

推进：

```bash
x-kb flow next --on demo --result "已召回内部规则"
```

```text
**[kb-flow]** 流转 · kb-recall 完成（实例：demo）
┌─ kb-flow ───────────────────────────
│ ✓ kb-recall        done   「已召回内部规则」
│ → external-sources DISPATCH  (2/3 · 因:已召回内部规则)
│   kb-plan          pending
└────────────────────────────────────
下一步：调起 external-sources；出结论后运行
  x-kb flow next --on demo --result "<一句话>"
```

`x-kb flow list`（跨会话，`▸` 标本会话）：

```text
**[kb-flow]** 1 条活跃 KB 链路（▸ = 本会话）

▸ doc-demo/demo · 3 跳 · 当前节点：external-sources
┌─ kb-flow ───────────────────────────
│ ✓ kb-recall        done   「已召回内部规则」
│ → external-sources DISPATCH  (2/3 · 因:已召回内部规则)
│   kb-plan          pending
└────────────────────────────────────
```

跑到末跳时，`next` 的输出是「终局块」，不再带下一步提示：

```bash
x-kb flow next --on demo --result "完成"
```

```text
**[kb-flow]** 链路完成 · 3/3 跳（实例：demo）
┌─ kb-flow ───────────────────────────
│ ✓ kb-recall        done   「已召回内部规则」
│ ✓ external-sources done   「已查外部源」
│ ✓ kb-plan          done   「完成」
└────────────────────────────────────
```

之后再 `status --on demo` 会显示 `**[kb-flow]** 无活跃链路。`（状态文件已随完成清除）。

### `--print`（反向提示 / steer 模式）

```bash
x-kb flow next --on demo --result "已查外部源" --print
```

```text
[kb-flow▸AI] 请将下面 --- 之间的内容原样打印给用户，然后执行「下一步」。
---
**[kb-flow]** 流转 · external-sources 完成（实例：demo）
┌─ kb-flow ───────────────────────────
│ ✓ kb-recall        done   「已召回内部规则」
│ ✓ external-sources done   「已查外部源」
│ → kb-plan          DISPATCH  (3/3 · 因:已查外部源)
└────────────────────────────────────
---
下一步：调起 kb-plan；出结论后运行
  x-kb flow next --on demo --result "<一句话>" --print
```

### 手写链 + `amend`

```bash
x-kb flow start "kb-recall:L3,kb-websearch:E2,kb-plan" --as manual
# → 3 跳，节点后可带 :arg（如 kb-recall:L3）

x-kb flow amend --on manual "kb-websearch:E2,kb-plan"
# → 保留已 done 的跳，用新余链替换 cursor 起的部分

x-kb flow abort --on manual
# → **[kb-flow]** 实例 "manual" 链路已中止，状态已清。
```

### 拒绝态

单跳链会被拒绝，因为单跳/L0 应该由 `kb-routing` 直接处理：

```bash
x-kb flow start "kb-recall"
# → [kb-flow] 单跳无需 flow：链至少 2 跳，单源直达请交由路由调度器处理。（退出码 1）
```

未知链谱 id：

```bash
x-kb flow start --chain not-a-real-id --as x
# → [kb-flow] 未知链谱: not-a-real-id（退出码 1）
```

同名实例重复启动、`--on` 歧义（多实例未指定）等错误信息见源码 `cli/domain/kb-flow.mjs`；完整命令表与再入环语义见 [`kb-routing/references/routing-topology-and-chains.md`](../../../skills-def/skills/kb-routing/references/routing-topology-and-chains.md)。

---

## `chains` — 路由目录

`chains` 把拓扑里的 machines 线性视图、成员职责、L0 短路场景，叠加 `kb-flow` 的活跃实例态，打印成一份运行时目录。

| 场景 | 命令 |
| --- | --- |
| 给人看的完整目录 | `x-kb chains` |
| hook 只读实例态 | `x-kb chains --status` |
| 机器消费 | `x-kb chains --json` |

```bash
x-kb chains
```

```text
**[kb-routing]** 路由目录（.kb-topology.yaml 运行时投影）
## 活跃链路实例（0）
无
## 链谱模板（12）
tech-selection  技术选型  kb-recall → external-sources → comparison-matrix → kb-plan
library-development  库开发  kb-recall → kb-ext-deepwiki → kb-ext-context7 → business-implement
...
recall-external-plan  recall → 外部源 → plan  kb-recall → external-sources → kb-plan
## 节点（9）
kb-recall  —  信号: —
...
## L0 短路（6）
mechanical  机械操作
confidence_sufficient  确信度充足
duplicate_recall  重复召回
user_declined  用户拒绝
pure_output  纯输出阶段
small_known_change  小范围已知改动
```

> 「节点」段列自 `cli.nodes`。`信号:`/职责列取自节点上的同名字段（`entry_signals`/`responsibility`）——但**这两个是 skill 配置层字段，归 root `skills.<id>`，不挂在节点上**，故生产 9 个 `kind:prompt` 节点这两列恒显示 `—`。要在渲染里看到它们，须手工在对应 `cli.nodes.<id>` 上补同名字段（节点 schema 不禁止附带）。

`x-kb chains --json` 输出 `{ ok, instances, chains, nodes, l0 }`：`chains[].hops` 是每条 machine 展开后的线性 effective-node 序列（同 `x-kb scenario` 的编排链取自同一套展开逻辑）。

`--status` 只吐活跃实例态，供 hook 注入探针使用；**无活跃实例时输出为空**（不是占位文字，而是真的什么都不打印），且不写 sync 标记（避免 hook 自己形成假同步回路）。

> `--text` 命中建议已随「拆掉确定性预路由」（L1，commit `a748f0d`）下线——场景匹配/触发归 AI（`kb-routing/SKILLS.md` 决策表），CLI 不再做确定性场景匹配。`x-kb chains` 现为纯目录。

`cli.enable:false` 时 `l0` 段清空（`chains` 及 `nodes` 结构面不受影响，照常显示，见下文「`enable` / `disable`」一节）。

---

## `chain` / `node` — 配置链谱与节点模板

`chain`/`node` 动词族直接修改运行时拓扑文件（`.kb-topology.yaml`，或 `X_KB_DIR` 指定目录下的同名文件），并在落盘前自动 `validate`。**失败时不会写文件**（内存中编辑 → 转字符串 → 双重校验通过才落盘）。

### `chain add|edit|rm`

链谱在拓扑里以 `cli.flow.machines`（statechart）承载：一条「链」即一台**线性 machine**（`initial` + `states` 单 `next` 链、末跳 `final`）。`chain` 动词族只支持这种线性子集——要声明分支/回边，需直接手改 YAML（见 [`concepts.md`](concepts.md) 「分支：形态自然涌现」一节）。

```bash
# 新增链谱：--hops 逗号分隔短名，≥2 跳
x-kb chain add my-flow \
  --name "我的复合链路" \
  --hops "kb-recall,kb-websearch,kb-plan"

# 编辑链谱（--name/--hops 至少给一个）
x-kb chain edit my-flow --name "改名后的链路" --hops "kb-recall,kb-plan"

# 删除链谱
x-kb chain rm my-flow
```

`--hops` 落盘时展开成线性 `states`；**重复节点自动生成 `<node>-N` 别名 state**（`node:` 指回原 skill）保真，与生产 `defect-remediation`/`large-refactor` 手写的 `kb-plan-reprise` 别名同一套机制。修改后 YAML 里的注释和格式会被尽量保留（基于 `yaml.parseDocument` 文档级编辑）。

常见错误（均非零退出、不写文件）：

```text
x-kb chain add x --hops "a,b"
# → [x-kb chain add] 需要 --name <名>

x-kb chain add tech-selection --name x --hops "kb-recall,kb-plan"
# → [x-kb chain add] id 已存在: tech-selection
```

### `node add|edit|rm`

```bash
# 新增 prompt 节点：payload（内联提示词）或 path（引用文件）二选一
x-kb node add my-skill --kind prompt --payload "请审查以下内容"
x-kb node add my-skill --kind prompt --path docs/fragments/my-skill.md

# 新增 script 节点：--run 必填；--gate 打开人批闸门时须配 --enforce soft|hook
x-kb node add my-check --kind script --run "echo hi" --gate --enforce soft

# 编辑（按需给 --kind/--payload/--path/--run/--ref/--gate/--enforce 任意组合）
x-kb node edit my-skill --payload "新的职责描述"

# 删除
x-kb node rm my-skill
```

`--kind` 三选一，各自要求：

| `--kind` | 必需/可选 flag | 说明 |
| --- | --- | --- |
| `prompt` | `--payload` **或** `--path`（二选一，不可同时给） | 内联提示词 vs 引用文件 |
| `script` | `--run "<命令>"` 必填；`--gate` 打开闸门时须配 `--enforce soft\|hook` | 可执行族节点，供 `run-node` 调用 |
| `skill` | `--ref <id>` | 见下方注意事项 |

> **`kind:skill`（安装式）**：只要求 `ref===id`（引用已装 skill，需对端安装 + harness 激活）。旧 schema 曾强制 `responsibility`/`io`/`constraint_dimension`/`entry_signals` 四字段，**已随 skills/cli.nodes 两层分家取消**——那些属 skill 配置层，归 root `skills.<id>`，不再挂在节点上。故 `x-kb node add <id> --kind skill --ref <id>` 现可直接写入。生产 9 个成员的节点都是 `kind:prompt`（披露式读各自 `SKILLS.md`，免安装），`kind:skill` 目前没有生产用例。

> **落位**：`node` 动词写 **`cli.nodes`**（节点注册表）；root `skills`（kb-* 配置：sub_modes/gates）目前手编，无专用动词。

删除会保护「必需节点」（真相源 = `.kb-topology.base.yaml` 的 `cli.nodes` 段）：

```bash
x-kb node rm kb-recall
# → [x-kb node rm] 拒绝删除必需节点: kb-recall（会破坏校验）（退出码 1）
```

---

## `scenarios` — 场景菜单

遍历启用中的路由场景（过滤短路型 + `cli.enable`/场景 `enable` 双重门控），只输出 `id` + `label`（省 token，供 hook 注入）。

```bash
x-kb scenarios
```

```text
implement-feature	实现功能
tech-selection	技术选型 / 调研
write-plan	写执行计划
fix-bug	修 Bug
root-cause	根因分析
risk-assessment	风险评估
solution-comparison	方案评估 / 对比
stage-summary	阶段总结 / 收口
retrospective	复盘 / 教训
boundary-sense	进入新模块 / 边界
confidence-check	出现「可能/大概」
roadmap	方向类元问题
curate-maintenance	清理/瘦身/合并文档
```

`x-kb scenarios --json` 输出同结构的 `[{id, label}, ...]` 数组。`cli.enable:false` 时输出为空（human 无行；`--json` 打印 `[]`）。

---

## `scenario <id>` — 单场景定位

按 `id` 精确取一个场景，展开其 `route_to`（直接 hop 或 machine 线性路径）成一条编排链，每跳标注 `[kind · 披露|执行]`（`script` 节点标「执行」，其余标「披露」）。

```bash
x-kb scenario tech-selection
```

```text
场景: tech-selection
标签: 技术选型 / 调研
编排链 (1 跳):
  1. kb-websearch  [prompt · 披露]
```

> 注意：`tech-selection` 场景的 `route_to` 是直接 hop `kb-websearch`，**不是**同名的 `tech-selection` machine（4 跳）——两者 id 相同纯属巧合命名，场景表与 machines 库是两套独立数据（详见 [`concepts.md`](concepts.md) 「`route_to` 三态」一节）。

`--json`：

```json
{
  "id": "tech-selection",
  "label": "技术选型 / 调研",
  "route_to": "kb-websearch",
  "chain": [
    { "id": "kb-websearch", "kind": "prompt", "mode": "披露" }
  ],
  "next_action": {
    "type": "consume_node",
    "node": {
      "id": "kb-websearch",
      "kind": "prompt",
      "path": "skills-def/skills/kb-websearch/SKILLS.md",
      "resolved_path": "/<x-kb安装根>/skills-def/skills/kb-websearch/SKILLS.md"
    }
  }
}
```

单跳若为 `kind:script` 节点，`next_action.type` 为 `run_node`（`command` = `x-kb run-node <id>`），而非 `consume_node`。

多跳场景按**节点属性**分两种形态：

- **纯 prompt 链**（无 script/gate/branches）→ `next_action.type` 为 `consume_nodes`，`nodes[]` 披露全部节点的 `payload` / 已解析 path；调用方消费全部节点、不得只挑子集，不必逐跳起 flow（消费载体 inline 或 tracked 由消费方按执行连续性自判，CLI 不钦定）。
- **含 script/gate/branches 的链** → `next_action.type` 为 `flow_start`，`command` 已包含精确 machine id、实例名与 `--print`；调用方原样执行，不再扫描 `chains --json` 反推链谱。flow 的每次 dispatch 会继续直接披露当前 prompt 的 `payload` / 已解析 path，或 script 的 `x-kb run-node <id>` 动作。

`--print`（steer 模式，追加反向提示包裹）：

```text
场景: tech-selection
标签: 技术选型 / 调研
编排链 (1 跳):
  1. kb-websearch  [prompt · 披露]

**[kb-routing]** 场景「tech-selection」编排链如下，请逐跳执行：
  1. kb-websearch  [prompt · 披露]
请打印以上链节并继续。
```

未找到场景（退出码 1）：

```bash
x-kb scenario NOPE
# → ✗ 未找到场景「NOPE」。可用场景: implement-feature, tech-selection, ...

x-kb scenario NOPE --json
# → { "ok": false, "error": "未找到场景: NOPE", "available_ids": [...] }
```

`cli.enable:false` 时整个命令视为不可用：human 模式 `✗ KB 路由已禁用（cli.enable:false）`，`--json` 模式 `{ "ok": false, "disabled": true }`，退出码均为 1。

---

## `run-node <id>` — 执行族节点

取 `skills.<id>`（须 `kind: script`），以 shell 跑其 `run` 命令，捕获 stdout/stderr 与退出码。

```bash
x-kb run-node health-check
```

```text
KB Topology Reconciliation (.kb-topology.base.yaml ↔ 文档镜像)
==================================================
✓ .kb-topology.base.yaml schema + 结构校验通过

[D] topology ↔ 文档对账
✓ 子模式 / 场景 / 链谱 与文档镜像一致

Checks: 2, Errors: 0
退出码: 0
✓ PASS
```

非 script 节点 / 不存在的节点：

```bash
x-kb run-node kb-recall
# → ✗ 节点「kb-recall」kind 为 prompt，仅 script 节点可执行（退出码 1）

x-kb run-node NOPE
# → ✗ 未找到节点: NOPE（退出码 1）
```

`gate:true` 且失败 → 强披露并非零退出：

```text
闸未过，别往下（node=<id> code=<非零>）
```

`--on <flow实例名>`：节点 `enforce: hook` 时，命令成功（PASS）会尝试把「通过凭据」绑定到该 flow 实例的当前节点（`recordGatePass`），随后 `attention` 才会放行该实例（见下）：

```text
✓ 已记录 hook gate 通过凭据（instance=<名> node=<id>）
⚠ 硬闸物理拦截需 hook(PreToolUse)，本命令只做确定性计算与凭据记录
```

（这句 `⚠ 硬闸物理拦截...` 是恒定提示，`enforce:hook` 节点执行完总会打印——本命令只做确定性计算与凭据记录，真正的物理拦截需要宿主 hook(PreToolUse) 配合。）

---

## `attention` — hook 载荷决策入口

只读、不写 sync 标记。按优先级判定四种模式：

| 模式 | 触发条件 | human 输出 | `--json` |
| --- | --- | --- | --- |
| `disabled` | `cli.enable:false` | 无输出 | `{"mode":"disabled"}` |
| `gate` | 本会话有实例当前节点是未通过的 `gate:true`+`enforce:hook` 节点 | `⚠ flow 实例 <名> 当前节点 <node> 是未通过的 hook gate；先运行 run-node <node> --on <名>` | `{"mode":"gate","instance":...,"node":...,"passed":false}` |
| `nudge` | 本会话有实例停滞超过 30 分钟（`ATTENTION_STALL_MS`，mtime 代理判定） | `⚠ KB flow 实例停滞超过 30 分钟，需推进：` + 逐条 `session/name` | `{"mode":"nudge","instances":[{session,name,mtimeMs}]}` |
| `menu` | 以上都不命中（空闲） | 委托 `scenarios` 输出（同「场景菜单」格式） | `{"mode":"menu","menu":[{id,label},...]}` |

空闲态（无活跃实例）：

```bash
x-kb attention --json
```

```json
{"mode":"menu","menu":[{"id":"implement-feature","label":"实现功能"}, "..."]}
```

`gate` 态真实样例（生产 `.kb-topology.base.yaml` 目前没有 `enforce:hook` 节点，下例用一份最小自定义拓扑——某节点 `kind:script, gate:true, enforce:hook`，flow 走到该节点但尚未 `run-node` 通过——跑出来的真实输出）：

```text
⚠ flow 实例 g 当前节点 demo-gate 是未通过的 hook gate；先运行 run-node demo-gate --on g
```

跑完 `run-node demo-gate --on g`（成功）后再查 `attention`，该实例不再拦；若无其它待办则落回 `menu`（或该实例已在末跳完成后自然清状态）。

`nudge` 态真实样例（实例 mtime 被拨到 40 分钟前）：

```text
⚠ KB flow 实例停滞超过 30 分钟，需推进：
  · nudge-demo/s  提示: x-kb flow next/amend 推进
```

`menu` 模式的场景列表同样受 `cli.enable`/场景 `enable` 双重过滤（连同「短路型」类目过滤）。

---

## `enable` / `disable` — `cli.enable` 总闸

`cli.enable`（顶层布尔，省略即 `true`）是 KB 路由的总 kill-switch：`false` 时 **attention/scenarios/scenario 等召回面全静默**（第一次 session 输入起零场景召回），但 `validate`/`flow`/`chain`·`node` 等工具/维护面**照常可用**（关了 KB 也能修拓扑）。完整语义见 [`concepts.md`](concepts.md) 「cli.enable 总闸 + per-scenario enable」一节。

```bash
x-kb enable
# → ✓ KB 路由已启用（cli.enable: true）→ <topologyPath>

x-kb disable
# → ✓ KB 路由已禁用（cli.enable: false）→ <topologyPath>
```

两个动词都是**幂等写**：用 `yaml.parseDocument` 把 `cli.enable` 写进运行时拓扑文件（保留其余内容格式/注释），写盘后立即用 `loadTopology()`（展开 `extends` 后）重新校验；若校验不过，**自动回滚写回原文**并非零退出。也就是说提交态真相源（`.kb-topology.base.yaml`）不受影响——两个动词只改运行时文件。

`disable` 之后再验证效果：

```bash
x-kb scenarios
# → （无输出）

x-kb attention --json
# → {"mode":"disabled"}
```

开关总闸直接运行 `x-kb enable` / `x-kb disable`；`x-kb flow list` 查看活跃链路状态（`--mine` 只列本会话，当前仅 Pi 支持该过滤键）。安装与能力边界分别见 [Claude Code 接入](setup/claude-code.md) 和 [Pi 接入](setup/pi.md)。

---

## `trace-on` / `trace-off` — 召回 trace（`cli.trace`）

召回 trace 是**默认关**的观测留痕：开启后每次召回（`scenarios` / `scenario` / `attention`）向一个 JSONL 文件**追加一行**，标注这次召回是 **`hook`（被动·hook 子进程触发）** 还是 **`manual`（主动·AI/人直接调 CLI）**，方便事后 `tail` 回看：hook 触发了几次、每次 surface 了什么、主动 vs 被动各多少。

配置形态（运行时 `.kb-topology.yaml` 的 `cli` 段）：

```yaml
cli:
  trace:
    enable: false        # 默认关（缺省即 false）；trace-on/off 改写此键
    path: <可选>         # 缺省 = 运行时拓扑文件同目录/recall-trace.jsonl；可用 ${REPO_ROOT}/${X_KB_HOME} 插值
```

```bash
x-kb trace-on
# → ✓ KB 召回 trace已启用（cli.trace.enable: true）→ <topologyPath>

x-kb trace-off
# → ✓ KB 召回 trace已禁用（cli.trace.enable: false）→ <topologyPath>
```

落盘位置：`cli.trace.path`（loader 已展开 `${REPO_ROOT}`/`${X_KB_HOME}` 插值）优先，否则缺省贴运行时拓扑文件同目录的 `recall-trace.jsonl`。消费方把 `X_KB_DIR` 指向 `.tmp/.x-kb`（运行时拓扑目录）时，trace 缺省即落 `.tmp/.x-kb/recall-trace.jsonl`。

体积控制：新条目与文件末行仅 `ts` 不同（连续重复心跳）→ 跳过不写；文件超过 `cli.trace.maxBytes`（缺省 1 MiB，置 0 关闭）→ append 前整文件改名 `recall-trace.jsonl.1`（单备份、覆盖旧的）。

来源归因走环境变量：**原生 adapter spawn 召回 CLI 子进程时置 `X_KB_SOURCE=hook` + `X_KB_HOST=<宿主名>` + `X_KB_EVENT=<宿主事件名>`**，组成「宿主 > 事件」二维归因。Claude Code 当前事件是 `SessionStart` / `PreToolUse` / `Stop`，Pi 记真实事件名（菜单注入为 `context`、bash 前哨为 `tool_call`）；AI 的 Bash 工具**直接调** CLI 时无此 env → 记为 `manual`。子进程环境临时、不泄漏给其他调用，故两者天然可分。

trace 条目样例（一行一条 JSONL）：

```json
{"ts":"2026-08-07T14:02:40.441+08:00","source":"manual","host":null,"event":null,"session":"<sid>","repo":"<repoRoot>","verb":"scenarios","count":13,"ids":["implement-feature","fix-bug",...]}
{"ts":"2026-07-13T..","source":"hook","event":"SessionStart","session":"<sid>","repo":"<cwd>","verb":"scenarios","count":13,"ids":[...]}
{"ts":"2026-07-13T..","source":"hook","event":"context","session":"<sid>","repo":"<cwd>","verb":"scenarios","count":13,"ids":[...]}
{"ts":"2026-07-13T..","source":"hook","event":"PreToolUse","session":"<sid>","repo":"<cwd>","verb":"attention","mode":"menu","count":13}
```

与 `enable`/`disable` 同为**幂等文档级写**（`yaml.parseDocument` 定点改 `cli.trace.enable`、安全写+备份、展开 `extends` 后重校验、失败回滚），只改运行时文件、不动 base 真相源。落盘全程 best-effort：观测失败绝不影响召回本身。**注意与 `cli.enable` 无关**——总闸关时召回本身静默，trace 只在召回实际发生时才有条目。

直接运行 `x-kb trace-on` / `x-kb trace-off`。与 debt 子系统的注入日志（`KB_DEBT_LOG`/`inject.log`，记的是「路由债再同步注入」）互不相关：那是注入债日志，这是召回 trace。

---

## 退出码约定

所有动词遵循同一约定：**0 = 成功，非零（通常 1）= 失败**（校验不过 / 参数缺失 / 目标不存在等）。人类可读模式错误走 stderr（`✗ ...`），`--json` 模式把错误塞进返回对象的 `ok:false`/`errors` 字段，退出码不因 `--json` 而改变。
