---
title: .kb-topology.yaml Schema —— skills 配置层 / cli.nodes 节点层
status: active
---

> 常青架构规范。`.kb-topology.yaml`(及其 `.base` / `.example` / 运行时实体)的**权威 schema 真相源**。
> 职责边界见 [`skill-ai-cli-topology-boundary.md`](skill-ai-cli-topology-boundary.md);本文只管**数据形态**。
> 历史演进(node-engine v2 / 三桶收敛 / machines-only cutover)留在 `docs/design/` 定点记录,勿以那些样例为准。
> 本文管拓扑**输入**侧 schema;这份输入在运行时如何展开成 `scenario --json` 的 `next_action` 与 flow 状态,按形态分类的对照见 [`cli-schema.md`](cli-schema.md)(输入拓扑 ↔ 输出 JSON ↔ flow 状态)。

## 一句话

拓扑有**两层**,概念正交、schema 分家:

- **`skills`(根级)** —— 每个 kb-\* skill 的**独有配置**(sub_modes / gates / enable / entry_signals…)。自由形态,**不遵守 node 规范**,只给 skill 自身与 cli/mjs 消费(人批闸门、子模式派发、render 取列)。
- **`cli.nodes`** —— **节点注册表**。编排图里的可执行位:kb-\* 的载入形态、业务槽、内联 prompt、script。遵守 node 规范:`kind` + 载入目标 + `args`。flow/scenarios 只引用 `cli.nodes` 的 id。

一句判据:**拿到带 `kind` 的东西(prompt/script/skill),它就是 node,归 `cli.nodes`;只描述"某个 skill 怎么配"的,归根级 `skills`。**

## 为什么分层(背景)

历史上根级 `skills` 段被当**节点注册表**用(`x-kb node` 动词写的就是它),但名字叫 `skills`——于是 `kind:prompt` 的业务槽、script 也被塞进 `skills`,消费方(如 consumer)注释通篇写"节点"却挂在 `skills` 下。这是 2026-07-11 三桶收敛把 `nodes` 段**改名** `skills` 时留下的误名。四重"skill"歧义(`skills-def/` 领域 skill / `x-kb skills` 自说明书 / `kind:skill` / 根 `skills` 段)由此而生。

本 schema 终结该误名:节点回到 `cli.nodes`(与 `x-kb node` 动词、代码"可执行节点注册表"注释对齐),根级 `skills` 归还其字面含义——**skill 的配置**。

## 根级结构

```yaml
version: 2                    # 文件元数据
extends: …                    # 仅派生文件可选(字符串或字符串数组);展开后不入运行态对象
skills: { … }                 # 层①:skill 配置(自由形态)
cli: { … }                    # 层②:确定性编排(router / nodes / flow / scenarios / enable / trace)
```

展开后的运行态对象必填 `version / skills / cli`;派生输入可只声明 `extends` 与需覆盖的子段。

## 规范性完整样例

以下单块覆盖**全部根键、两层、三种 `kind`、`args`、两类 gate、machines(线性/别名/分支)、scenarios 全类别**。省略的只是生产枚举数量,不省略任何结构类型。逐字段行内注释即约束。

```yaml
version: 2                              # 必填,固定为 2

extends: .kb-topology.base.yaml         # 仅派生文件可选;字符串或字符串数组(左→右折叠,后覆前);展开后不入运行态对象

# ───────── 层①:skills —— skill 配置(自由形态,不遵守 node 规范:无 kind/path/payload/run/args)─────────
skills:
  kb-recall:                            # id = kb-* skill 名(与 cli.nodes 同 id 关联,但两处各管各的)
    sub_modes: [boundary-sense, confidence-check, history-trace, domain-understand]  # 可选:子模式枚举
    entry_signals: [进入新模块/边界, 出现「可能/大概」]   # 可选:render「信号」列
  kb-curate:
    sub_modes: [scan, propose, execute]
    gates:                              # 可选:人批闸门(sub_mode 定向);getRequiredHumanGates 摊平供 hook 消费
      - sub_mode: propose               #   必填:须 ∈ 同条 sub_modes
        enforce: soft                   #   必填:soft | hook
        note: 清理提案须人发起，任何路径不可绕过   #   可选:说明
      - { sub_mode: execute, enforce: soft, note: 破坏性写改须人逐项批准 }
    enable: true                        # 可选:skill 配置级开关(预留字段)

# ───────── 层②:cli —— 确定性编排数据 ─────────
cli:
  router: kb-routing                    # 必填:调度器节点 id(非成员、非可路由目的地、保留 id)
  enable: true                          # 可选:KB 路由总闸;默认 true,仅显式 false 关闭
  trace:                                # 可选:召回 trace 观测开关(默认关,与总闸默认相反)
    enable: false                       #   true 或 `x-kb trace-on` 开启
    path: ${REPO_ROOT}/.tmp/.x-kb/recall-trace.jsonl  # 可选;缺省=拓扑同目录/recall-trace.jsonl;load 时插值、写回保留字面

  # ── 节点注册表:flow.states 与 scenarios.route_to 只能引用这里的 id(或 machine id / 虚拟 hop / skip)──
  nodes:
    kb-recall:                          # 披露式 prompt:召回时读 SKILLS.md,不依赖 KB 安装 / harness 激活
      kind: prompt                      #   必填:prompt | script | skill
      path: skills-def/skills/kb-recall/SKILLS.md   # kind:prompt 二选一:path 或 payload,不可同时
    business-implement:                 # 业务槽:内联 payload(root skills 里没有它——它不是 skill)
      kind: prompt
      payload: "consumer 业务实现步：按当前场景域落到领域 skill 并守其纪律……"   # 与 path 互斥
      args: { domain: fullstack }       #   可选:执行参数(prompt 模板变量);跨 kind 通用的参数袋
    health-check:                       # script 节点
      kind: script
      run: node cli/kb-check-topology.mjs   # kind:script 必填
      args: { strict: true }            #   可选:执行参数(script 视为 argv/flags)
      gate: true                        #   可选:script 可作闸门(仅 script 允许 gate)
      enforce: soft                     #   gate:true 时必填:soft | hook
    kb-ext-context7-vendor:             # 安装式:引用已装 skill(需对端装 + harness 激活);生产默认不用
      kind: skill
      ref: kb-ext-context7-vendor       #   kind:skill 必填,须等于自身 id

  # ── flow:statechart machines(machines-only,不兼容旧 chains/hops)──
  flow:
    machines:
      - id: tech-selection              # 必填:machine id(与 node id 分属不同引用空间,但不得同名相撞)
        name: 技术选型                   # 必填:显示名
        spectrum: 1                     # 可选:附录链谱编号(整数)
        initial: kb-recall              # 必填:起始 state key,须 ∈ states
        states:                         # 必填:对象;每个 state 恰有 next / branches / final 之一
          kb-recall: { next: external-sources }   # next 目标须是本 machine 已声明 state;external-sources 无 node 定义 = 虚拟 hop
          external-sources: { next: kb-plan }
          kb-plan: { final: true }      # 终态
      - id: defect-remediation
        name: 缺陷治理
        initial: kb-recall
        states:
          kb-recall: { next: kb-websearch }
          kb-websearch: { next: kb-plan }
          kb-plan: { next: business-fix }
          business-fix: { next: kb-plan-reprise }
          # 别名 state:key 唯一(流程位置),node 指实际运行目标 → effective node = kb-plan(支持一条链重复访问同一节点)
          kb-plan-reprise: { node: kb-plan, final: true }
      - id: branchy-example             # 分支/图形态:schema/校验已支持;运行时线性展开遇 branches 即停(Phase 2)
        name: 分支示例
        initial: kb-recall
        states:
          kb-recall:
            branches:                   # 与 next/final 互斥;非空数组
              - { when: 需要外部源, next: kb-websearch }   # 每个分支:when 必填 + (next | final) 恰一;when 真假由 AI 判,确定性层不评估
              - { when: 内部足够, final: true }
          kb-websearch: { final: true }

  # ── scenarios:顺序即匹配优先级(调顺序=改路由行为,须过 check 回归)──
  scenarios:
    - id: mechanical                    # 短路型:category 与 route_to 强绑
      label: 机械操作
      category: 短路型                   #   短路型 ⟺ route_to: skip(双向强制)
      route_to: skip
    - id: implement-feature
      label: 实现功能
      category: 任务型
      route_to: kb-plan                 # route 到 cli.nodes id
    - id: tech-selection
      label: 技术选型 / 调研
      category: 任务型
      route_to: tech-selection          # route 到 machine id(展开成链)
    - id: fragment-consume
      label: 片段化消费
      category: 感知型
      route_to: fragment-recall
      enable: false                     # 可选:显式 false 剔除该场景(默认 true)
```

### 结构约束速查

- **根级**:必填 `version(=2)` / `skills` / `cli`;派生文件另可 `extends`;展开后不得保留 `extends`。
- **`skills.<id>`**:对象;若含 `gates` 则每 `gate.sub_mode ∈ 同条 sub_modes`、`enforce ∈ {soft,hook}`。未知字段放行。
- **`cli.nodes.<id>`**:必含 `kind ∈ {prompt,script,skill}`;`prompt`→`payload`|`path` 恰一;`script`→`run` 必填、`gate` 仅此 kind 可带(`gate:true` 须伴 `enforce`);`skill`→`ref===id`;`args` 若给须为对象。id 不得为保留字(`router` 值 / `skip` / `nodes` / `skills`)。
- **`cli`**:必填 `router` / `nodes` / `flow.machines`(数组)/ `scenarios`(数组);可选 `enable`(布尔)/ `trace`(对象)。
- **`machines[]`**:`id` 唯一且不撞 node/虚拟 hop;`initial ∈ states`;`states.<key>` 恰有 `next`|`branches`|`final` 之一;`node` 若给须非空串(与三态正交);转移目标须已声明 state;从 `initial` 全可达且有可达 `final`。上限 `MAX_MACHINES=50` / `MAX_MACHINE_STATES=30`。
- **`scenarios[]`**:`label` 必填;`短路型 ⟺ route_to:skip`;非短路 `route_to` 须解析到 node id / machine id。

## 层① `skills` —— skill 配置

**不遵守 node 规范**:无 `kind` / `path` / `payload` / `run` / `args`。每个 id 对应一个 kb-\* skill,承载**只属于该 skill、且节点表不该管**的配置。

```yaml
skills:
  kb-recall:
    sub_modes: [boundary-sense, confidence-check, history-trace, domain-understand]
  kb-curate:
    sub_modes: [scan, propose, execute]
    gates:                                    # 人批策略:引用同条 sub_modes,cross-ref 本地可校验
      - { sub_mode: propose, enforce: soft, note: 清理提案须人发起，任何路径不可绕过 }
      - { sub_mode: execute, enforce: soft, note: 破坏性写改须人逐项批准 }
  kb-memory:
    sub_modes: [recall, capture, calibrate]
    gates:
      - { sub_mode: calibrate, enforce: soft, note: 记忆校准/破坏性写改须人批 }
```

### 字段(全部可选,自由形态)

| 字段 | 类型 | 语义 | 消费方 |
| --- | --- | --- | --- |
| `sub_modes` | `string[]` | 该 skill 的子模式枚举 | render / gates 引用 / 调度对账 |
| `gates` | `object[]` | 人批闸门:`{ sub_mode, enforce, note? }`;`sub_mode` 须落在同条 `sub_modes` 内;`enforce ∈ {soft, hook}` | `getRequiredHumanGates` → hook 人批 |
| `entry_signals` | `string[]` | 进入信号(render「信号」列) | render |
| `enable` | `boolean` | 该 skill 配置级开关(预留) | skill / cli |

> **校验纪律**:root `skills` 只做**轻校验**——是对象;若给 `gates` 则 `gate.sub_mode ∈ sub_modes`、`enforce ∈ {soft,hook}`。**不校验** kind/载入(那是 node 的事)。未知字段放行(自由形态,前向兼容)。

## 层② `cli.nodes` —— 节点注册表

编排图的可执行位。遵守 node 规范。flow `states` 与 `scenarios.route_to` 只能引用这里的 id(或 machine id / 虚拟 hop / `skip`)。

```yaml
cli:
  nodes:
    # kb-* 的「flow 参与形态」= 披露式 prompt 节点(召回时读 SKILLS.md,免对端安装 skill)
    kb-recall:
      kind: prompt
      path: skills-def/skills/kb-recall/SKILLS.md
    # 业务槽节点:root skills 里没有它(它不是 skill)
    business-implement:
      kind: prompt
      payload: "consumer 业务实现步……"
    # script 节点,args 承载执行参数
    health-check:
      kind: script
      run: node cli/kb-check-topology.mjs
      args: { strict: true }
      gate: true
      enforce: soft
```

### `kind` —— 载入判别(三态)

| kind | 载入方式 | 必填 | 用途 |
| --- | --- | --- | --- |
| `prompt` | **披露式**:召回时读 `path` 文件或直用 `payload`,**不依赖 KB 安装 / harness 激活** | `payload` 或 `path` 其一(不可同时) | kb-\* 免装载入(`path→SKILLS.md`)、业务槽(`payload`)、片段引用(`path`) |
| `script` | 跑 `run` 命令 | `run` | 确定性检查/闸门 |
| `skill` | **安装式**:引用已装 skill(需对端装 + harness 激活) | `ref`(须等于自身 id) | 保留给愿意安装的消费者;生产默认走 `prompt+path` |

> **载入轴复用 `kind`,不另立 `load:`**:`prompt+path` = 披露(免装),`skill+ref` = 需装。生产 9 个 kb-\* 全走 `prompt+path`——这正是"免对端安装、CLI 召回时读 SKILLS.md"的机制,别退化掉。

### `args` —— 参数袋

节点执行参数,跨 kind 通用。命名用 `args`(非 `kwargs`):短、与 `kind:script` 的 argv 直觉一致、kind 无关。

- `kind:prompt` → 模板变量(填充 payload/path 正文占位)。
- `kind:script` → 执行参数。
- 缺省省略。

> **`args` 只在 `cli.nodes`**,不在 root `skills`。`sub_modes` 等是 **skill 配置**(归 root `skills`),不是节点执行参数,**不进 `args`**。

### `gate` / `enforce`(仅 script)

script 节点可作闸门:`gate: true` + `enforce ∈ {soft, hook}`。与 root `skills.<id>.gates`(sub_mode 定向的 skill 人批)是**两个不同的闸门概念**,勿混。

### 保留 id

`cli.nodes` 的 id 不得为:`cli.router` 值(默认 `kb-routing`)、`skip`、`nodes`、`skills`。

## flow 引用模型(不变量)

flow 用 statechart `cli.flow.machines` / `states`(machines-only,不兼容旧 `chains/hops`)。**本 schema 变更与该模型正交,一个都不动**:

- **state key 唯一 = 流程位置**;可选 `node` 字段指它实际运行的目标,**effective node = `node ?? key`**(别名机制,支持一条链重复访问同一目标)。
- flow 可引用的 **concrete hop 集 = `keys(cli.nodes)` ∪ 虚拟 hop**(原为 `keys(skills)`,拆层后换源)。
- 虚拟 hop = states 里 effective node 落在 concrete 集之外的 key(如 `external-sources`),由 flow 隐式声明。
- `scenarios.route_to` → `cli.nodes` id / machine id / `skip`。

## 派生函数(唯一真相源)

| 函数 | 定义 | 换源说明 |
| --- | --- | --- |
| `getNodeIds(t)` | `keys(t.cli.nodes)` | **新**:可路由节点集(替代旧 `getMemberIds` 在 hop 合法性/route_to/rm 保护中的角色) |
| `getSkillIds(t)` | `keys(t.skills)` | **新**:skill 配置 id 集 |
| `getVirtualNodes(t)` | states 的 effective node − (`nodeIds` ∪ router ∪ `skip` ∪ 保留) | 源从 `t.skills` 换为 `t.cli.nodes` |
| `getRequiredHumanGates(t)` | 摊平 `t.skills.<id>.gates[]` → `{skill, stage}` | **不变**:gates 是 skill 配置,仍读 root `skills` |

## 继承合并(`extends`)

| 段 | 合并语义 |
| --- | --- |
| `skills`(root) | 按 id:新 id 追加;同 id → `sub_modes`/`entry_signals` 去重追加、`gates` 按 `sub_mode` 治理锁(同 sub_mode 异内容报错、同内容幂等)、其余标量覆盖。**无 kind-lock**(skills 无 kind) |
| `cli.nodes` | 按 id:新 id 追加;同 id → `kind` 不可跨继承改变(冲突报错)、`args` 浅合并、其余标量覆盖 |
| `cli.router` / `cli.enable` / `cli.trace` | 标量/子段派生覆盖(`??` 保留显式 false) |
| `cli.flow.machines` | 按 `id` upsert |
| `cli.scenarios` | 同 id 整项替换、新 id 追加末尾 |

## 迁移映射(旧 `skills` 段 → 两层)

| 旧 `skills.<id>` | 去向 |
| --- | --- |
| kb-\*(`kind:prompt` + `path` + `sub_modes`/`gates`) | 载入形态 → `cli.nodes.<id>` = `{kind:prompt, path}`;`sub_modes`/`gates` → `skills.<id>` |
| 业务槽 / 内联 prompt / script(consumer business-\*、example doc-review/health-check) | 整体 → `cli.nodes.<id>`(它们不是 skill,root `skills` 里没有对应项) |

**base**(9 kb-\*):9 条拆成 `cli.nodes`(全 `kind:prompt+path`)+ `skills`(带 sub_modes 的 6 条 / 带 gates 的 kb-curate·kb-memory)。
**example**:演示节点(doc-review/health-check/fragment-recall)→ `cli.nodes`;root `skills` 可留空或演示一条 skill 配置覆盖。
**consumer 运行时**:10 个 business-\*/xbasalt-recall → 全部 `cli.nodes`;root `skills` 留空(consumer 不改 kb-\* 配置)。

## 维护动词

- `x-kb node add/edit/rm` → 操作 **`cli.nodes`**(从旧 root `skills` 换源)。`rm` 保护基础 `cli.nodes` 必需节点不被删。
- root `skills` 配置 → **手编**(自由形态、量小);暂不立 `x-kb skill set` 动词(YAGNI,真需要再加)。
- 消费方运行时实体照旧:手编 + 改前 `.bak-<时间戳>` 备份 + `x-kb validate`(展开 extends 后校验)。
