---
title: CLI 输出与运行时数据结构 Schema —— 按形态对照输入拓扑 / 输出 JSON / flow 状态
date: 2026-07-15
status: active
---

> 常青架构规范。`x-kb` CLI **运行时**吐出的全部数据结构(`scenario`/`scenarios`/`attention`/`chains` 的 `--json`、`kb-flow` 落盘状态)的权威 schema 真相源。
> 拓扑**输入**侧(`.kb-topology.yaml` 的 `skills` / `cli.nodes` / `cli.flow.machines` / `cli.scenarios`)的权威 schema 见 [`topology-schema.md`](topology-schema.md)——本文不复述,只在必要处引用其结论,两文件正交互补(输入 ↔ 运行时输出)。
> 本文按**运行时形态**组织(单跳披露 / 单跳执行 / 多跳纯披露 / 多跳含 hook / gate 拦截 / 空闲与停滞),每节讲清"这类拓扑长什么样 → CLI 吐什么 JSON → (若涉及)flow 状态盘长什么样",而非一份孤立的输出字段表。"形态"一词借自源码本身的注释(`kb-topology-scenarios.mjs:138` "形态判据"),下文用它指代这六类运行时情形,避免与拓扑侧 `cli.scenarios`(场景表,如 `tech-selection`/`solution-comparison` 这些具体条目)的"场景"一词混淆——提到具体 `cli.scenarios` 条目时,本文称其为"场景"并举 id。
> 全部字段/分支均对照 `cli/commands/kb-topology-scenarios.mjs`(唯一真相源)逐行核实。示例分两类:**生产实例**(直接对当前仓 `.kb-topology.base.yaml`/`.kb-topology.example.yaml` 跑 `x-kb scenario <id> --json` 即可复现,已现场核验)与**构造样例**(当前生产/示例拓扑没有该形态的实例,按代码逻辑构造最小 fixture 核验,标注来源——多数直接引用仓库已提交的测试 fixture,而非本文臆造)。

## 一句话

CLI 运行时数据分三层,靠 `id`/`kind` 串联:

1. **拓扑输入**(`.kb-topology.yaml`)—— `cli.nodes`(节点注册表)+ `cli.flow.machines`(statechart)+ `cli.scenarios`(场景表)。见 topology-schema.md。
2. **场景展开输出**(`x-kb scenario <id> --json`)—— 把 `route_to` 展开成 `chain`,并按**唯一确定性判据**吐出四选一的 `next_action`。本文主体,对应形态 A-D。
3. **flow 落盘状态**(`kb-flow` 的 `<会话>/<实例>.json`)—— 仅当 `next_action.type === 'flow_start'` 时才会被创建;记录逐跳 `status`/`result`/(可选)`gatePassed` 凭据。形态 D、E 涉及。

同一个"节点披露"函数(`discloseNode`,`kb-topology-scenarios.mjs:225-241`)在 `consume_node` 与 `consume_nodes` 间**复用**——两者的 `node` 形状恒等,差别只在"一个还是多个"。六类形态速览:

| 形态 | 触发条件 | 对应输出 |
| --- | --- | --- |
| A. 单跳披露 | 单跳,节点 `kind` ≠ `script` | `consume_node` |
| B. 单跳执行 | 单跳,节点 `kind` = `script` | `run_node` |
| C. 多跳纯披露 | 多跳,链上无 script/gate/hook,machine 无 branches | `consume_nodes` |
| D. 多跳含 hook | 多跳,链上有 script/gate/hook 或 machine 有 branches | `flow_start` + flow 状态盘 |
| E. gate 拦截 | flow 进行中,当前节点是未过的 `enforce:hook` 闸 | `attention --json` 的 `gate` 态 |
| F. 空闲/停滞 | 独立入口,不挂在 `scenario` 命令下 | `attention --json` 的 `disabled`/`nudge`/`menu` 态 |

## `scenario <id> --json` 总外壳

不论落到哪种形态,顶层信封形状恒定(`kb-topology-scenarios.mjs:158-166`):

```json
{
  "id": "string",
  "label": "string",
  "route_to": "string",
  "chain": [ { "id": "string", "kind": "prompt|script|skill|?", "mode": "披露|执行" } ],
  "next_action": { "type": "consume_node|consume_nodes|run_node|flow_start", "...": "..." }
}
```

- `chain` —— `resolveChainTemplate(topology, route_to)`(`kb-topology-resolve.mjs:48-52`)展开出的**有序 id 序列**,逐个查 `cli.nodes` 补 `kind`(查不到则退化为字面量 `'?'`,见形态 A 边界情况)与 `mode`(`kind==='script'` → `执行`,否则 → `披露`)——`kb-topology-scenarios.mjs:126-132`。
- `next_action` —— 本文档核心,四选一,由 `chain.length` 与 `isFlowRequired()` 共同判定,见「判据总表」。
- `scenarios --json`(菜单,无 `chain`/`next_action`)是本形状的**前置窄化视图**:`[{id, label}]`(`kb-topology-scenarios.mjs:56-58`,过滤逻辑见 `getRoutedScenarios` 即 `getEnabledScenarios` 剔除 `enable:false` 后再滤 `category==='短路型'`,`kb-topology-scenarios.mjs:22-24`)。菜单只服务"选场景",不携带任何消费信息。生产实例(本仓当前 `.kb-topology.yaml` 缺省回退到 `.kb-topology.example.yaml`,继承 base):

  ```json
  [ { "id": "implement-feature", "label": "实现功能" }, { "id": "tech-selection", "label": "技术选型 / 调研" } ]
  ```

  (完整菜单当前 13 项,此处截取前两项示意。)

## 形态 A —— 单跳披露(prompt / skill 节点)→ `consume_node`

**拓扑输入**:`route_to` 不是 machine id,直接落到单跳(`resolveChainTemplate` 未命中 `cli.flow.machines` 时回退为 `[routeTo]`,`kb-topology-resolve.mjs:48-52`);该跳节点 `kind` 为 `prompt`/`skill`,或压根未在 `cli.nodes` 注册(见下文边界情况)。

**判据**(`kb-topology-scenarios.mjs:141-145`):`chain.length===1` 且首跳 `kind !== 'script'`。

**输出**:

```json
{ "type": "consume_node", "node": { "id": "...", "kind": "prompt", "...": "..." } }
```

`node` 由 `discloseNode(id, node)` 生成(`kb-topology-scenarios.mjs:230-241`):

| `node.kind` | 附带字段 | 语义 |
| --- | --- | --- |
| `prompt` + `payload` | `payload` | 内联提示词,直接执行 |
| `prompt` + `path` | `path` + `resolved_path` | `path` 是拓扑里的原始相对路径;`resolved_path = isAbsolute(path) ? path : resolve(KB_ROOT, path)`(`kb-topology-scenarios.mjs:236-238`),`KB_ROOT` = 本模块位置上溯两级(`cli/commands/../..`,`kb-topology-scenarios.mjs:17`)——**与 `${X_KB_HOME}` 同一算法、同一值**(`kb-topology-vars.mjs:26` 独立复现,非共享同一常量),但**与拓扑文件所在目录(`X_KB_DIR`)无关**:即便运行时拓扑放在别的仓,`resolved_path` 也永远指向 x-kb 自身安装根下的文件 |
| `skill` | `ref`(恒等于 `id`) | 需消费方已装且激活该 skill;生产 0 用例(9 个 kb-* 全是 `prompt+path`) |
| 未命中 `cli.nodes`(见下) | (无) | 空披露,见边界情况 |

生产实例(可直接复现,`x-kb scenario tech-selection --json`):

```json
{
  "id": "tech-selection", "label": "技术选型 / 调研", "route_to": "kb-websearch",
  "chain": [ { "id": "kb-websearch", "kind": "prompt", "mode": "披露" } ],
  "next_action": {
    "type": "consume_node",
    "node": {
      "id": "kb-websearch", "kind": "prompt",
      "path": "skills-def/skills/kb-websearch/SKILLS.md",
      "resolved_path": "/<x-kb安装根>/skills-def/skills/kb-websearch/SKILLS.md"
    }
  }
}
```

**边界情况(生产实例已触发,非假设)**:`route_to` 合法但既不是 `cli.nodes` 的 key、也不是 machine id 时——topology-schema.md 定义的"虚拟 hop"(如 `external-sources`,只在某 machine 的 `states.*.next` 里出现,自身从未在 `cli.nodes` 注册)——`resolveChainTemplate` 仍按"未命中 machine"回退成单跳 `[routeTo]`,随后 `nodes[nodeId] ?? {}` 查不到该 id,`kind` 退化为字面量 `'?'`(`kb-topology-scenarios.mjs:129`),`discloseNode` 的三个 `'xxx' in node` 判断全部落空,`node` 里**只剩 `id` + `kind:'?'`,没有 `payload`/`path`/`ref` 中任何一个**。生产库 `.kb-topology.base.yaml` 的 `solution-comparison` 场景(`route_to: external-sources`)正是此形态(`x-kb scenario solution-comparison --json`):

```json
{
  "id": "solution-comparison", "label": "方案评估 / 对比", "route_to": "external-sources",
  "chain": [ { "id": "external-sources", "kind": "?", "mode": "披露" } ],
  "next_action": { "type": "consume_node", "node": { "id": "external-sources", "kind": "?" } }
}
```

这不是校验漏洞——`route_to` 的合法性判据是 `cli.nodes` id 并集虚拟 hop 集合(`directHops`,`kb-topology.mjs:270`、`338-349`),虚拟 hop 天然算合法目标;但**消费端此刻拿到的是零信息节点**,见文末「与现有文档的落差」第 1 条。

## 形态 B —— 单跳执行(script 节点)→ `run_node`

**拓扑输入**:`route_to` 单跳命中一个 `kind:script` 节点。

**判据**(`kb-topology-scenarios.mjs:141-144`):`chain.length===1` 且首跳 `kind==='script'`——此时**不**调用 `discloseNode`,直接给命令。

**输出**:
```json
{ "type": "run_node", "command": "x-kb run-node <id>" }
```

`x-kb run-node <id>` 本身**没有 `--json` 输出**——`kb-topology-run-node.mjs` 全程 `console.log`/`console.error` 纯文本:stdout/stderr 透传 + `退出码: N` + `✓ PASS`/`✗ FAIL`(`kb-topology-run-node.mjs:70-73`)。它是执行器,不是披露器,因此不属于本文"输出 JSON 形状"体系,只在此处点名其存在。`gate:true` 节点失败时额外打印`闸未过,别往下`并非零退出(`kb-topology-run-node.mjs:86-89`);`enforce:'hook'` 节点成功且带 `--on <实例>` 时额外把凭据写回 flow 状态,详见形态 E。

当前生产库 9 个 kb-* 节点全是 `prompt`,`.example.yaml` 的 script 节点(`health-check`)只出现在多跳 machine 里(见形态 D),故本形态目前**无单跳生产实例**——用最小构造 fixture 核验:单跳 `route_to` 直指一个 `{kind:script, run:"..."}` 节点,`x-kb scenario <id> --json` 吐出 `{"next_action":{"type":"run_node","command":"x-kb run-node <该节点id>"}}`,与代码分支逐行一致。

## 形态 C —— 多跳纯披露(无 hook)→ `consume_nodes`

**拓扑输入**:`route_to` 命中一个 machine id,该 machine 线性展开出 ≥2 跳,且链上**没有任何** `kind:script` / `gate:true` / `enforce:'hook'` 节点,machine 的 `states` 里也**没有任何** `branches`。

**判据**:`chain.length>=2` 且 `isFlowRequired(...)===false`(逐字规则见「判据总表」)。

**输出**(`kb-topology-scenarios.mjs:151-156`;**注意:不带 `flow_available` 字段**——早期实现一度加过这个布尔量,已确认从当前代码与三份下游文档同步删除,详见文末「与现有文档的落差」第 4 条,勿按旧记忆加回):

```json
{ "type": "consume_nodes", "nodes": [ { "id": "...", "kind": "...", "...": "..." }, "..." ] }
```

`nodes[]` 逐项复用**同一个** `discloseNode`(`kb-topology-scenarios.mjs:154`),字段语义与形态 A 的 `node` 完全一致,顺序即 `chain` 顺序。当前 `.kb-topology.base.yaml`/`.example.yaml` 里**没有场景真落到这条分支**——生产 13 个路由场景 `route_to` 全是直跳 `cli.nodes` id 或未注册虚拟 hop(单跳,形态 A),`.example.yaml` 唯一的 machine 场景 `doc-health-check` 因含 script 节点走形态 D。用仓库已提交测试的 fixture 复现(`tests/cli.test.mjs:988-1024`,`HOOKFREE_MULTIPROMPT`:两个纯 `payload` prompt 节点,线性 2 跳):

```json
{
  "id": "batch-a", "label": "批量披露场景", "route_to": "prompt-chain",
  "chain": [
    { "id": "p-one", "kind": "prompt", "mode": "披露" },
    { "id": "p-two", "kind": "prompt", "mode": "披露" }
  ],
  "next_action": {
    "type": "consume_nodes",
    "nodes": [
      { "id": "p-one", "kind": "prompt", "payload": "第一步提示内容" },
      { "id": "p-two", "kind": "prompt", "payload": "第二步提示内容" }
    ]
  }
}
```

(以上字段是该测试用例的真实断言目标,`assert.equal(j.next_action.type, 'consume_nodes')` 等,`tests/cli.test.mjs:1018-1021`。)消费方读完 `nodes[]` 全部条目即视为完成,**不强制**起 flow;若该多跳工作本身需要跨轮恢复,消费方可自行改起 `x-kb flow start --chain <route_to>`(这是消费方的执行策略选择——`next_action` 本身**不携带**任何"可选升级"信号位,判断权完全在消费方,SKILLS.md 现行文本与此一致)。

## 形态 D —— 多跳含 hook(script / gate / branches)→ `flow_start` → flow 状态机

**拓扑输入**:`route_to` 命中一个 machine id 且线性展开 ≥2 跳,链上**至少一个**节点 `kind==='script'` 或 `gate===true` 或 `enforce==='hook'`,**或** machine 的 `states`(不限于已展开的线性前缀,见下)里**存在任意** `branches` 状态。

**判据**:`chain.length>=2` 且 `isFlowRequired(...)===true`。

**输出**(`kb-topology-scenarios.mjs:146-150`):
```json
{ "type": "flow_start", "command": "x-kb flow start --chain <route_to> --as <scenario.id> --print" }
```

`command` 已含精确 machine id、实例名(= 场景 id)、`--print`,消费方原样执行,不再反查 `chains --json`。

生产实例(`.kb-topology.example.yaml` 的 `doc-health-check` 场景,同名 machine,2 跳:`doc-review`(prompt)→`health-check`(script + gate:true + enforce:soft),`x-kb scenario doc-health-check --json`):

```json
{
  "id": "doc-health-check", "label": "文档健康检查（示例）", "route_to": "doc-health-check",
  "chain": [
    { "id": "doc-review", "kind": "prompt", "mode": "披露" },
    { "id": "health-check", "kind": "script", "mode": "执行" }
  ],
  "next_action": {
    "type": "flow_start",
    "command": "x-kb flow start --chain doc-health-check --as doc-health-check --print"
  }
}
```

### flow 落盘状态(触发后才存在)

`x-kb flow start --chain <id>` 先用 `instantiateChainFromTopology`(`kb-topology-flow.mjs:16-24`)把该 machine **再展开一次**——复用同一个 `getLinearChains`/`machineLinearPath`,与 `scenario --json` 的 `chain` 字段**同源**,两者恒一致——拼成逗号链字符串交给 `kb-flow` reducer 落盘。状态文件路径 `<KB_FLOW_DIR>/<会话键>/<实例名>.json`(`kb-flow.mjs:53-62`),形状(`parseChain`,`kb-flow.mjs:85-96` + 顶层 `cursor`,`kb-flow.mjs:337`):

```json
{
  "chain": [
    { "node": "doc-review", "arg": null, "status": "done", "result": "已读" },
    { "node": "health-check", "arg": null, "status": "current", "result": null }
  ],
  "cursor": 1
}
```

(以上为按 `doc-health-check` 链实跑一步后的真实落盘内容,字段名/形状对照 `kb-flow.mjs` 无删改。)`status` ∈ `pending|current|done`(`kb-flow.mjs:94` 初始 `pending`、`kb-flow.mjs:336` 首跳置 `current`、`kb-flow.mjs:355` 完成置 `done`);`enforce:'hook'` 节点通过后 `recordGatePass`(`kb-flow.mjs:110-119`)会在**当前节点**的记录上追加 `gatePassed:true` + `gatePassedNode:<id>`(仅当 id 精确匹配当前节点才写入,防误发凭据给其它节点)——见形态 E。

**flow 推进不返回 JSON**,`x-kb flow next --on <名> --result "..."` 打印文本状态块(`box()`,`kb-flow.mjs:224-237`)+ 下一步 dispatch 行(`nodeActionLine`,`kb-flow.mjs:244-263`,四分支:`prompt+payload` → "当前节点指令:…";`prompt+path` → "当前节点动作:读取并执行 `<resolved_path>`";`script` → "当前节点动作:x-kb run-node `<id>`";`skill+ref` → "当前节点动作:调起 skill `<ref>`")。`--print` 时整体包裹成反向提示(instructions-as-data),详见 [`commands.md`](../guide/cli/commands.md)「`flow` — 多跳链路状态机」一节,本文不重复渲染细节,只管数据形状。

### `machineLinearPath` 截断说明(承接判据的"任意 `branches` 状态")

`isFlowRequired` 判定 branches 时扫的是 machine **全部** `states`(`Object.values(machine.states)`,`kb-topology-scenarios.mjs:259-261`),**不限于** `chain` 里实际展开出的线性前缀——因为 `machineLinearPath`(`kb-topology-resolve.mjs:25-38`)一旦沿 `initial→next→next…` 走到某个状态**本身**是 `branches` 形态(无顶层 `next`),会把该状态**本身**当作路径最后一跳收进去(先 `push` 再判断 `next` 类型,`kb-topology-resolve.mjs:31-34`),然后停止展开,不再评估 `when`、不选任何分支。也就是说:**`chain` 数组的最后一项可能其 `mode` 仍标「披露」,但其实是个分叉点**——消费方看到的 `chain` 只是"确定性可展开的前缀",分叉之后的形态需要靠 `flow_start` 转交 flow(它的每步 dispatch 只读 AI 上一步宣告的走向,不预判 `when`)。截断行为有仓库已提交测试佐证(`tests/cli.test.mjs:185-202`,对分叉 machine `resolveChainTemplate` 只返回 `['a','b']`,`b` 即分叉状态本身);"单靠 branches、无任何 script/gate 节点参与也会判定 `flow_start`"这一支已按同构 fixture 实跑核验一致——2 跳线性前缀(均 `kind:prompt`)、尾跳本身是纯 `branches` 状态的 machine,`next_action.type` 照样落 `flow_start`。

## 形态 E —— gate 拦截(`kind:script` + `gate:true` + `enforce:'hook'`)

**拓扑输入**:节点 `kind:script` 且 `gate:true` 且 `enforce:'hook'`。schema 强制 `gate` 只允许挂在 `kind:script` 上(`kb-topology.mjs:236-241`)——因此 `isFlowRequired` 三元判据里的 `gate===true`/`enforce==='hook'` 两支,在当前 schema 约束下**蕴含** `kind==='script'`,与第一支存在实践重叠;代码仍显式三态并列判断,为 schema 未来放宽预留(`kb-topology-scenarios.mjs:253-256`)。

**交互面**:不是 `scenario --json` 的输出,而是 flow 推进途中的另一条确定性面——`attention --json`。flow 实例的 `cursor` 走到该节点(`status:'current'`)且尚无 `gatePassed:true` 时,`attention --json` 在 `nudge`/`menu` 判断**之前**优先短路(`blocked` 判定四条件,`kb-topology-attention.mjs:58-61`:`node.kind==='script' && node.gate===true && node.enforce==='hook' && current.gatePassed!==true`):

```json
{ "mode": "gate", "instance": "<flow 实例名>", "node": "<节点id>", "passed": false }
```

(`kb-topology-attention.mjs:65-79`)消费方须先 `x-kb run-node <节点id> --on <实例名>`。该命令成功(`status===0`)且带 `--on` 时把凭据写回该实例状态文件当前节点(`recordGatePass`,严格按 id 匹配,`kb-topology-run-node.mjs:76-81` → `kb-flow.mjs:110-119`),之后 `attention --json` 的 `blocked` 判断因 `current.gatePassed===true` 不再命中,自然退回 `nudge`/`menu`。**恒定提示**"⚠ 硬闸物理拦截需 hook(PreToolUse)…"(`kb-topology-run-node.mjs:82`)标注:本命令只做确定性计算与凭据记录,真正阻止 AI 越过该节点继续操作需要宿主(如 Claude Code)的 `PreToolUse` hook 配合物理拦截——CLI 自身不持有这个能力。

本次按此链路端到端实跑核验(构造 fixture,`kind:script,gate:true,enforce:hook`,2 跳 machine):`scenario --json` → `flow_start` → `flow start` → `flow next` 推进到 gate 节点 → `attention --json` 吐 `{"mode":"gate","instance":"...","node":"...","passed":false}` → `run-node <id> --on <实例>` 打印 `✓ PASS` + `✓ 已记录 hook gate 通过凭据` → 再次 `attention --json` 不再是 `gate` 模式。该链路与仓库已提交测试 `tests/cli.test.mjs:663-702`(test 32c "attention hook gate 优先级与通过退场")断言完全一致:该测试直接写状态文件模拟 `gatePassed:true` 前后两态,断言 `attention --json` 分别为 `{mode:'gate',...,passed:false}` 与 `mode !== 'gate'`。

`gate:true` + `enforce:'soft'`(而非 `'hook'`)**不**参与 `attention` 的拦截短路(`blocked` 判断显式要求 `enforce==='hook'`,`kb-topology-attention.mjs:60`)——`soft` 闸只在 `run-node` 失败时打印"闸未过"并非零退出,把"要不要往下走"的判断权留给 AI 自己,不落 `attention` 的确定性拦截面。生产 `.example.yaml` 的 `health-check` 节点正是 `enforce:soft`(未强拦截)。

## 形态 F —— 空闲 / 停滞 → `attention --json`

不涉及 `scenario` 命令,是**独立入口**,按优先级判定四态(`kb-topology-attention.mjs:37-120` 全函数):

| 模式 | 触发 | `--json` 形状 | 代码位置 |
| --- | --- | --- | --- |
| `disabled` | `cli.enable:false` | `{"mode":"disabled"}` | `kb-topology-attention.mjs:45-49` |
| `gate` | 本会话有实例当前节点是未过的 hook gate(形态 E) | `{"mode":"gate","instance","node","passed":false}` | `kb-topology-attention.mjs:65-79` |
| `nudge` | 本会话有实例停滞超过 `ATTENTION_STALL_MS`(30 分钟,mtime 代理,`kb-topology-attention.mjs:28`) | `{"mode":"nudge","instances":[{"session","name","mtimeMs"}]}` | `kb-topology-attention.mjs:81-102` |
| `menu` | 以上均未命中(空闲) | `{"mode":"menu","menu":[{"id","label"}]}`(与 `scenarios --json` 同构子集) | `kb-topology-attention.mjs:104-119` |

四态互斥、按上表顺序短路判定;`menu` 态的场景列表复用与 `scenarios --json` 相同的过滤(`getEnabledScenarios` 剔除 `enable:false`,再滤 `category==='短路型'`)。生产实例(本仓当前 idle,无活跃 flow 实例,`x-kb attention --json`):

```json
{"mode":"menu","menu":[{"id":"implement-feature","label":"实现功能"},{"id":"tech-selection","label":"技术选型 / 调研"}]}
```

(完整菜单当前 13 项,此处截取前两项示意,过滤逻辑与 `scenarios --json` 完全相同。)

## 判据总表(discriminator,逐字对照代码)

`next_action.type` 由 `chain.length` 与 `isFlowRequired()` 两步确定性判定,**没有第三处判据**(`kb-topology-scenarios.mjs:140-156`):

| `chain.length` | 首跳/链上条件 | `next_action.type` |
| --- | --- | --- |
| `=== 1` | 首跳 `kind==='script'` | `run_node` |
| `=== 1` | 首跳 `kind!=='script'`(含 `prompt`/`skill`/未注册的 `'?'`) | `consume_node` |
| `>= 2` | `isFlowRequired===true` | `flow_start` |
| `>= 2` | `isFlowRequired===false` | `consume_nodes` |

`isFlowRequired(topology, routeTo, chainInfo, nodes)`(`kb-topology-scenarios.mjs:252-262`,**仅在 `chain.length>=2` 时才被调用**,单跳链永远走不到这个函数)逐字规则:

```
hasHookNode = chainInfo 中任一节点满足 kind==='script' 或 gate===true 或 enforce==='hook'
若 hasHookNode → true
否则:找 route_to 对应的 machine;若不存在 → false(理论分支,见下)
若存在 → machine.states 的任意一个 state(不限于 chain 已展开的线性前缀)满足 typeof branches === 数组 → true,否则 false
```

`machine` 查找"未命中"这条分支在实践中不可达:`chain.length>=2` 只可能来自 `resolveChainTemplate` 命中了某 machine 并展开出 ≥2 跳(`kb-topology-resolve.mjs:48-52`,未命中 machine 时恒回退单跳),`isFlowRequired` 内部用同一个 `routeTo` 再查一次同一份 `machines` 数组,必然复现同一次命中——`: false` 分支只是防御性写法,非可达路径。

## 字段语义速查

| 字段 | 出现于 | 语义 |
| --- | --- | --- |
| `payload` | node(prompt) | 内联提示词原文,直接执行 |
| `path` | node(prompt) | 拓扑里的原始相对路径(相对 `KB_ROOT`/`${X_KB_HOME}`,即 x-kb 安装根,**不是**运行时拓扑文件所在目录) |
| `resolved_path` | node(prompt + path) | `path` 解析后的绝对路径,消费方应直接读此路径,不必自行拼接 |
| `ref` | node(skill) | 恒等于节点自身 `id`;需消费方已装且激活该 skill |
| `kind:'?'` | node / chain 条目 | `id` 在 `cli.nodes` 里查不到(通常是被引用为 `route_to` 目标的虚拟 hop)——`node` 除 `id`/`kind` 外无任何字段,是"空披露",消费方无可执行内容 |
| `kind` 合法值(topology 侧) | `cli.nodes.<id>.kind` | `prompt` \| `script` \| `skill`(见 topology-schema.md);运行时输出因未命中而多出的 `'?'` **不是**合法的 topology 输入值,只出现在输出侧 |

## 与现有文档的落差(本次已对齐)

> 下列 4 处代码↔文档不一致,**#1–#3 已在本次会话反向修齐下游文档**(改文档、不改代码语义):SKILLS.md 的 `consume_node` 补齐 `ref`/`kind:'?'`、commands.md 补 `run_node`、internals.md 改单跳 script 表述;#4(`flow_available`)早已移除。各条原文保留作背景与依据。

1. **`skills-data/core/SKILLS.md` 的 `consume_node` 描述未覆盖 `kind:'?'` 与 `kind:skill` 两种形状**(`skills-data/core/SKILLS.md:16`:"prompt 有 `payload` 就执行内联提示,有 `resolved_path` 就读取该绝对路径")——只讲了 `prompt` 的两种子形态,没讲 `ref`(skill),更没讲空披露(`kind:'?'`,`payload`/`path`/`ref` 全无)。而空披露**并非纸面假设**——生产 `.kb-topology.base.yaml` 的 `solution-comparison` 场景当前就会触发它(见形态 A)。消费方按 SKILLS.md 字面执行到这类节点会陷入"三个字段全没有,不知道该做什么"。建议 SKILLS.md 补一句兜底(如"三者都没有则该节点无可执行内容,如实汇报并跳过"),或拓扑侧把该场景的 `route_to` 改指一个真实注册节点。
2. **`docs/guide/cli/commands.md` 的 `scenario <id>` 一节没有 `run_node` 的任何示例或提及**(`docs/guide/cli/commands.md:353-421`)——该文档只展示了 `consume_node`(`kb-websearch`)一个例子,随后直接跳到"多跳场景分两种形态"(`consume_nodes`/`flow_start`),完全跳过了单跳 `kind:script` 节点对应的 `run_node` 分支(`skills-data/core/SKILLS.md` 倒是提了一句)。单跳 script 场景当前生产库没有实例(9 个 kb-* 全 `prompt`),但代码分支是活的、`run_node` 是四选一之一,建议补一个构造示例或至少一句话点出这条分支存在。
3. **`docs/guide/cli/internals.md` "单跳直接披露节点载荷"一句不精确**(`docs/guide/cli/internals.md:75`)——该句把单跳场景一概说成"披露节点载荷",实际上单跳 `kind:script` 节点走的是 `run_node`(执行,不是披露);更准确的表述应类似"单跳按 kind 直接执行(script→`run_node`)或披露节点载荷(其余→`consume_node`)"。影响较小(单跳 script 当前生产无实例),但字面确实和代码分支对不上。
4. **`flow_available` 字段已从代码与全部三份下游文档(SKILLS.md/commands.md/internals.md)同步移除,当前无落差**——记录仅为存档:该字段一度存在于 `consume_nodes` 输出(`{type, flow_available:true, nodes}`),用于提示"可选升级为 flow";经复核判定为冗余的硬编码常量(`type==='consume_nodes'` 本身已蕴含"无 hook",不需要再编码一遍),已从代码与三份文档同步删除;`tests/cli.test.mjs:988-1024`/`tests/skills.test.mjs` 现行断言与此一致。本文档写作过程中曾短暂捕获到含该字段的旧输出,此处特别注明其已不存在,避免后续按残留印象加回。

## 进一步维护的结构(简述,非完整 schema)

- **`chains --json` 目录**(`buildJson`,`cli/commands/kb-topology-chains.mjs:120-139`,依赖 `buildChainsCatalog`,同文件 `21-41`)—— `{ ok, instances:[{session,name,hops,cursor,current}], chains:[{id,name,hops}], nodes:[{id,kind,ref,responsibility,entry_signals}], l0:[{id,label}] }`。`chains[].hops`/`nodes` 与 `scenario --json` 的 `chain` 同源(都过 `getLinearChains`/`cli.nodes`),`instances` 是跨会话活跃 flow 实例的**只读**快照(供人工/hook 巡查,不是 `next_action` 家族成员,不驱动任何消费动作)。
- **flow 落盘状态全形状**(`cli/domain/kb-flow.mjs`)—— 顶层 `{ chain, cursor }`;`chain[i]` = `{ node, arg, status, result }` ∪ 可选 `{ gatePassed, gatePassedNode }`(仅 `enforce:'hook'` 节点通过后追加,见形态 E)。`status` ∈ `pending|current|done`。落盘路径 `<KB_FLOW_DIR>/<会话键>/<实例名>.json`,**无 `--json` CLI 输出面**(`flow status`/`list` 只吐人读文本块,`render()`/`box()`,`kb-flow.mjs:220-290`)——本节给出的是磁盘文件真实形状,不是任何命令的 stdout JSON。
- **`attention --json`**——已在形态 E/F 完整覆盖,不再单列。

## 对账口径

本文全部字段/分支的**唯一真相源** = `cli/commands/kb-topology-scenarios.mjs`(四类 `next_action` 的产生处)+ 其直接依赖的 `cli/domain/kb-topology-resolve.mjs`(`chain` 展开)、`cli/domain/kb-flow.mjs`(flow 状态)、`cli/commands/kb-topology-attention.mjs`(`attention` 四态)、`cli/commands/kb-topology-run-node.mjs`(gate 执行侧)。**改这些文件里任何一处输出形状,先改代码,再回来改本文档**——不得反向以本文档为准溯改代码。拓扑**输入**侧 schema 的对账口径见 [`topology-schema.md`](topology-schema.md) 自身的对账约定,两文件正交、互不覆盖。
