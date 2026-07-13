# 子命令详解

> **CLI 定位**：CLI 是可选的外部确定性执行器，读取 AI/用户维护的拓扑数据（`.kb-topology.yaml`），驱动流程。
> Skill 本身不依赖 CLI，它的入参来自调用方上下文，不是来自 CLI 配置。
> 触发/意图判断/分支选路始终归 AI（`kb-routing/SKILLS.md` 决策表）；CLI 不做任何确定性场景匹配。
> 概念先修：不熟悉 `machines`/`states`/`route_to`/`cli.enable` 这些词，先看 [`concepts.md`](concepts.md)。

用 `x-kb --help`（或 `node cli/kb-cli.mjs --help`）随时看可用动词：

```text
用法: x-kb <validate|render|flow|chains|chain|scenarios|scenario|run-node|enable|disable> [options]

  validate   拓扑 schema + 结构约束（无环/跳数/成员/闸门）
  render     .kb-topology.yaml → Mermaid 生成物（默认写 topology.render.output_dir 指定目录）
  flow       链路状态机（多实例：--as/--on）
  chains     路由目录（链谱/成员/L0/活跃实例；--status 只吐实例态）
  chain      配置链谱模板（add/edit/rm；写 .kb-topology.yaml → 自动 validate → 自动 render）
  node       配置节点模板（add/edit/rm；写 .kb-topology.yaml → 自动 validate → 自动 render）
  scenarios  场景菜单（仅 id+label，省 token；供 hook 注入）
  scenario   按 id 精确取一个场景，吐编排链（每节点标注 kind 及披露/执行）
  run-node   执行族节点：以 shell 跑其 run 命令，输出结果与 pass/fail
  attention   hook 载荷决策入口：空闲→场景菜单 / 有实例僵住→催办 pump（只读，不写 sync）
  enable     开启 KB 路由总闸（写运行时 cli.enable:true）
  disable    关闭 KB 路由总闸（cli.enable:false → 不再召回场景）
```

未知子命令会非零退出并打印同样的可用动词列表；本文下面逐个过一遍。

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

## `render` — 拓扑渲染

校验通过后把拓扑渲染成 4 份 Mermaid 生成物：

| 产物 | 说明 |
| --- | --- |
| `kb-routing/references/generated-topology-macro.mmd.md` | 宏观任务生命周期（KB 作为再入调度面） |
| `kb-routing/references/generated-topology-meso.mmd.md` | 中观多级决策树 |
| `kb-routing/references/generated-topology-micro.mmd.md` | 微观成员协作网（router 分发扇出 + 人批闸门） |
| `kb-routing/references/generated-chains.mmd.md` | 链谱 hop 序列 |

写盘目录由 `topology.cli.render.output_dir` 指定（生产值 `skills-def/skills/kb-routing/references`），相对仓库根拼接。

```bash
x-kb render            # 写盘（无 --stdout 时的默认目标）
x-kb render --stdout   # 只打印，不写盘（调试/查看）
x-kb render --strict   # 目标目录缺失导致有生成物被跳过时，视为失败（非零退出）
```

`--stdout` 真实输出片段（对生产 `.kb-topology.base.yaml`）：

~~~text
--- skills-def/skills/kb-routing/references/generated-topology-macro.mmd.md ---
<!-- GENERATED — 勿手改 -->
<!-- 真相源: .kb-topology.base.yaml · 再生: x-kb render -->

# generated-topology-macro

```mermaid
flowchart LR
  s0["理解需求"] --> s1["设计选型"]
  ...
```
~~~

> 这些生成物都是「真相源导出件」，不要手改。改了也会在下次 `render` 时被覆盖。
> 无 `--stdout`/`--strict` 时，目标目录不存在会对每个生成物打印 `⚠ 跳过写入 <relPath>（目录不存在）` 并优雅降级（不 throw），仍返回 0——只有 `--strict` 才把「有跳过」当失败。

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

> 「节点」段的 `信号:` 列取自 `skills.<id>.entry_signals`（职责列取自 `.responsibility`）——生产 9 个成员都是 `kind:prompt`（提示词读自各自 `SKILLS.md`），拓扑里没有重复维护这两个字段，所以显示为 `—`；schema 只对 `kind:skill` **强制要求**这两个字段，但没有禁止其它 kind 附带同名字段，手工补上同样会显示出来。

`x-kb chains --json` 输出 `{ ok, instances, chains, nodes, l0 }`：`chains[].hops` 是每条 machine 展开后的线性 effective-node 序列（同 `x-kb scenario` 的编排链取自同一套展开逻辑）。

`--status` 只吐活跃实例态，供 hook 注入探针使用；**无活跃实例时输出为空**（不是占位文字，而是真的什么都不打印），且不写 sync 标记（避免 hook 自己形成假同步回路）。

> `--text` 命中建议已随「拆掉确定性预路由」（L1，commit `a748f0d`）下线——场景匹配/触发归 AI（`kb-routing/SKILLS.md` 决策表），CLI 不再做确定性场景匹配。`x-kb chains` 现为纯目录。

`cli.enable:false` 时 `l0` 段清空（`chains` 及 `nodes` 结构面不受影响，照常显示，见下文「`enable` / `disable`」一节）。

---

## `chain` / `node` — 配置链谱与节点模板

`chain`/`node` 动词族直接修改运行时拓扑文件（`.kb-topology.yaml`，或 `X_KB_DIR` 指定目录下的同名文件），并在落盘前自动 `validate` + 自动 `render`。**失败时不会写文件**（内存中编辑 → 转字符串 → 双重校验通过才落盘）。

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
# → [kb-cli chain add] 需要 --name <名>

x-kb chain add tech-selection --name x --hops "kb-recall,kb-plan"
# → [kb-cli chain add] id 已存在: tech-selection
```

> **已知行为**：本仓库自身跑 `chain add/edit/rm` 时，落盘成功后会看到 4 行 `⚠ 跳过写入 skills-def/skills/kb-routing/references/generated-*.mmd.md（目录不存在）` + `[kb-cli chain] 生成物未同步（目录缺失）`——`.kb-topology.yaml` 本体确已正确写入（可用 `x-kb validate`/`x-kb chains` 确认），只是本次调用没有同步 Mermaid 生成物。想要生成物同步，额外单独跑一次 `x-kb render`。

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

> **注意**：schema 要求 `kind:skill` 节点还须有 `responsibility`/`io`/`constraint_dimension`/`entry_signals` 四个字段，但 `node add/edit` **没有对应的 flag**（`--responsibility` 等不存在）。这意味着 `x-kb node add <id> --kind skill --ref <id>` 单独执行**必然因缺字段被 `validateTopologySchema` 拒绝、不写文件**：
> ```text
> ✗ skills.my-skill2 缺少字段: responsibility
> ✗ skills.my-skill2 缺少字段: io
> ✗ skills.my-skill2 缺少字段: constraint_dimension
> ✗ skills.my-skill2 缺少字段: entry_signals
> ```
> 生产 9 个成员都是 `kind:prompt`（职责/IO/信号写在各自 `SKILLS.md` 正文里，不复制进拓扑），`kind:skill` 目前没有生产用例。如确需要，用 `node add --kind prompt` 起个骨架后手改 YAML 补齐四字段。

删除会保护「必需 skill 成员」（真相源 = `.kb-topology.base.yaml` 的 `skills` 段）：

```bash
x-kb node rm kb-recall
# → [kb-cli node rm] 拒绝删除必需 skill 成员: kb-recall（会破坏校验）（退出码 1）
```

`chain`/`node` 共享同一份「生成物未同步」已知行为，见上文。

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
  "chain": [
    { "id": "kb-websearch", "kind": "prompt", "mode": "披露" }
  ]
}
```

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

[G] 生成物 ↔ topology 同步
✓ Mermaid 生成物与 .kb-topology.base.yaml 同步

Checks: 3, Errors: 0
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
  · nudge-demo/s  提示: kb-cli flow next/amend 推进
```

`menu` 模式的场景列表同样受 `cli.enable`/场景 `enable` 双重过滤（连同「短路型」类目过滤）。

---

## `enable` / `disable` — `cli.enable` 总闸

`cli.enable`（顶层布尔，省略即 `true`）是 KB 路由的总 kill-switch：`false` 时 **attention/scenarios/scenario 等召回面全静默**（第一次 session 输入起零场景召回），但 `validate`/`render`/`flow`/`chain`·`node` 等工具/维护面**照常可用**（关了 KB 也能修拓扑）。完整语义见 [`concepts.md`](concepts.md) 「cli.enable 总闸 + per-scenario enable」一节。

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

配套 Claude slash 命令：`/kb-on`（跑 `enable`）、`/kb-off`（跑 `disable`），各自把 CLI 输出原样回报给用户（`.claude/commands/kb-on.md`/`kb-off.md`）。pi 侧 slash 暂未提供（follow-up）。

---

## 退出码约定

所有动词遵循同一约定：**0 = 成功，非零（通常 1）= 失败**（校验不过 / 参数缺失 / 目标不存在等）。人类可读模式错误走 stderr（`✗ ...`），`--json` 模式把错误塞进返回对象的 `ok:false`/`errors` 字段，退出码不因 `--json` 而改变。
