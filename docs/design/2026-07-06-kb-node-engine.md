---
title: KB CLI 动态化 —— 通用 node 引擎 + 强披露弱执行 + hook 注意力泵/硬闸（设计草案）
status: draft（2026-07-06 起草，待评审）
date: 2026-07-06
---

> 承接并升维：[`2026-07-04-routing-cli-runtime-skill-shell.md`](2026-07-04-routing-cli-runtime-skill-shell.md)（skill 薄壳 + CLI 运行时化 + hook 深绑）。
> 该设计埋的两条伏笔——「内卷物理下限 = frontmatter 是 harness 触发 skill 的唯一机制」与「去 skill 化时把 hook 升级即可，CLI 不改」——本设计正式兑现。

## 一句话

把 **kb-routing 承担的「路由职能」**从「SKILL.md 散文 + 固定 kb-* 成员枚举」**彻底动态化**成「**CLI 驱动的通用 node 引擎**」：节点多态（`prompt` / `skill` / `kb` / `script`），**披露与执行都只是节点**，设计立场**强披露弱执行**；hook 从「催再入 kb-routing」泛化成**注意力泵 + 硬闸执行器**；四象限（`skill` / `cli` × 独立 / 配 `hook`）各自可用。**`kb-routing/SKILL.md` 一个字不改**——它只调 `kb-cli`，被自然沉为兼容态（上一代玩法）。

## 背景与差距

| 现状（2026-07-04 止） | 差距 / 本设计动机 |
| --- | --- |
| topology.yaml 的 `members` 全是 kb-* 成员、`chains` 全是 KB 链 | 节点被钉死在「KB 成员」，无法引入**多样化业务节点**（跑脚本、注入任意 prompt、露任意 skill） |
| 路由入口靠 kb-routing 的 SKILL.md frontmatter 被 harness 发现 | 「去 skill 化」路径未打通：无 skill 时 AI 无入口感知场景 |
| hook 载荷 = 「再入 kb-routing」/「贴 kb-doctor 真状态」 | 载荷与 kb-routing 强绑，未泛化成「注入场景菜单 + 维持注意力」 |
| `human_gates: overridable:false`「任何路径不可绕过」 | 今天只是**软闸**——散文声明不可绕过，但无 hook 拦截，物理上仍靠合作 |
| topology.yaml 上游冻结、消费者不可扩展 | 与「消费者引入业务节点」冲突：业务节点天然是下游专属的 |

## 核心决策

1. **三层各归其位（`skill` / `cli` / `hook` 是三层，不是一体）**
   - **cli = 大脑 / 编排器**：拥有 node 图，做 resolve + 驱动 + **强披露 + 确定性计算**。对 AI 自助（AI 当普通工具敲），对人自助（人在终端敲）。**不反向依赖 skill**——依赖的是图；某节点可*引用*一个 skill，那是数据不是代码依赖。
   - **hook = 注意力泵 + 硬闸执行器**：注入场景菜单当入口 + 按上下文漂移维持注意力；并承接 CLI 交不了的**物理强制**（`PreToolUse` deny）。
   - **skill = 能力单元 + node 的一种 kind**：仍可 frontmatter 独立触发（`skill` 单独用不废），但在新玩法里降格成 `kind: skill` 的一种节点，入口不再靠它。

2. **节点多态，强披露弱执行——且这是物理必然而非偏好**
   - **披露族**（多数）：`prompt` / `skill` / `kb`——往 AI 上下文露内容。
   - **执行族**（少数）：`script`——需**确定性校验/闸门**（提示词层信不过）时才用。
   - **为什么必弱执行**：CLI 是 AI *自愿*调的子进程，**物理上只能披露/计算，拦不住 AI 硬闯**。强执行（物理阻断）不在 CLI 能力域内，得借 hook。所以「强披露弱执行」是 CLI 这层能力边界推出来的**必然**。

3. **`gate` 是跨层能力：CLI 算，hook 拦（两级 `enforce`）**
   - **软闸 `enforce: soft`**（CLI 能做）：CLI 确定性跑 gate 脚本 → 真 pass/fail（退出码是硬的，不是 vibes）→ **强披露失败**（「闸未过，别往下」）。拦不住硬闯，靠留白合作。与全系统软约束哲学一致。
   - **硬闸 `enforce: hook`**（只有 hook 能做）：真正物理不可绕过，靠 hook 在 harness 控制流位置 deny/强制续。要真闸就把节点绑 hook，不绑 CLI。
   - 现有 `human_gates`（curate propose/execute、memory calibrate）据此**显式标注 `enforce`**——想真硬就升 `hook`，否则诚实承认是 `soft`。

4. **hook 保留机制、换新载荷、不做 v1 兼容模式（选 A）**
   - **泵机制留且泛化**：`evaluateKbDebt` 纯函数核本就非 KB 专属（arm → 按体量累加漂移 → 越阈注入 → 检出同步归零再武装），照留当新玩法注意力主干。
   - **载荷全权委托 CLI**：hook 变纯泵，`kb-cli` 决定此刻注入啥（空闲→场景菜单 / 僵链→催办 pump / 越阈→重注菜单）。v1 那句「再入 kb-routing」只是 CLI *可以* 返回的一种载荷，既然 kb-routing 沉为 legacy，默认新载荷是场景菜单。
   - **新增职责**：hook 把**场景菜单作为入口注入**（`SessionStart` / `UserPromptSubmit`）——去 skill 化后没了 frontmatter 入口，靠 hook 送到 AI 面前。
   - **不做 v1 兼容开关**：老 kb-routing SKILL 单独用靠自己 frontmatter 降级（本就 OK），不再吃 hook backup。避免双码路 / 双载荷维护。

5. **不碰 kb-routing SKILL；「彻底动态化」发生在图与 CLI，不在散文**
   - `kb-routing/SKILL.md`、成员 SKILL 全部原地不动——它们只调 `kb-cli`，改的是 CLI 内部读的图，不是散文。
   - 「彻底动态化」= 图升维（`members` 变 `kind:skill` 节点、新增 `prompt`/`script`/`gate`/`enforce`）+ CLI 学会按 kind 披露/执行。老玩法自然沉为「引擎能表达的一个特例」。

6. **文件收敛成两对 dotfile（各带 example），同一套「模板提交 + 实体 gitignore + 缺失回退」机制**
   - `topology.yaml` → `.kb-topology.yaml`（+ `.kb-topology.example.yaml`），与 `.kb-manifest.yaml` 同约定。
   - 图从**上游冻结**变**消费者可扩展**：上游给默认（example），下游 copy 后加业务节点（live，gitignored）。

## 四象限矩阵（原始诉求：各自可用）

| 组合 | 入口 | 注意力维持 | 定位 |
| --- | --- | --- | --- |
| `skill` 单独 | frontmatter 触发 | 无（一次性） | 兼容态（legacy kb-routing 走这，无 CLI 时降级 frontmatter 直觉分发） |
| `skill` + `hook` | frontmatter 触发 | hook 泵 | 兼容态 |
| `cli` 单独 | 人敲 / AI 当工具敲 | 无（一次性） | 工具态；无场景注入、无再入纪律，AI 拿原始目录凭自身判断 |
| **`cli` + `hook`** | **hook 注入场景菜单** | **hook 泵 + 委托 CLI 载荷** | **主玩法**：场景注入 + 编排 + 注意力维持闭环 |

每格独立可用；相邻格叠加即增强，无格互为前置硬依赖。

## ① 组件与职责

| 组件 | 改动 |
| --- | --- |
| `.kb-topology.yaml`（图·schema v2） | `members` 泛化为 `nodes`（多态 kind）；新增 `prompt`/`script` kind、`gate`/`enforce` 字段；`scenarios` 升级为「`signal`(进菜单) + `chain`(call 才吐)」；`chains`/`edges`/`l0_short_circuit` 沿用；`human_gates` 加 `enforce` |
| `kb-cli scenarios`（新动词） | 吐场景菜单（仅 `id + signal`，省 token）；`--json` 程序读（hook 注入用） |
| `kb-cli <场景>` / `resolve --scenario`（升级） | 拿场景 id → 吐**编排后的链路**（node 序列，按 kind 标注披露/执行）；`--print` steer 模式 |
| `kb-cli run-node <id>`（新动词） | 执行族节点：CLI 侧真跑 `run` 脚本，返回 stdout + pass/fail；`gate` 节点失败强披露「别往下」 |
| `kb-cli flow`（沿用 + 扩展） | 多实例驱动沿用；逐跳按 node kind 分派（披露→返回注入文本；执行→调 run-node） |
| `kb-cli node/chain add/edit/rm`（配置动词族） | 配置阶段收口：写 `.kb-topology.yaml` → 自动 validate → 自动 render；AI/人不手搓 YAML |
| `kb-cli attention --status`（新动词） | hook 载荷决策入口：空闲→场景菜单 / 有实例僵住→催办 pump / 漂移越阈→重注菜单 |
| hook（`extension/`） | 泵机制留；载荷来源改指 `kb-cli attention --status`；新增 `SessionStart`/`UserPromptSubmit` 注入场景菜单；`enforce:hook` 节点接 `PreToolUse` deny |
| `cli/lib/kb-topology.mjs`（改） | 加载点 `topology.yaml` → `.kb-topology.yaml`（缺失回退 `.kb-topology.example.yaml`，同 manifest DEFAULTS 套路） |
| `kb-check-topology.mjs`（改） | 对账真相源从 `topology.yaml` 改 `.kb-topology.example.yaml` |

## ② node schema（`.kb-topology.example.yaml` v2 骨架）

```yaml
version: 2

nodes:
  <id>:
    kind: prompt | skill | script
    # —— 披露族 ——
    payload: "<prompt 文本>"      # kind: prompt —— 内联注入
    path: "<MD 文件路径>"         # kind: prompt —— 按路径引用（与 payload 二选一）
    ref: <skillId>               # kind: skill  —— 露/触发某 skill（legacy kb-* 成员即此类）
    # —— 执行族 ——
    run: "<命令>"                # kind: script
    gate: true | false           # 执行结果是否作闸
    enforce: soft | hook         # soft=CLI 算+强披露 / hook=硬闸物理拦

scenarios:                       # signal 进 hook 菜单；chain 待 call 才吐
  - id: <场景名>
    signal: "<触发信号（注入给 AI 认）>"
    chain: [<nodeId>, ...]

chains: [...]          # ≥2 跳可复用链谱模板（沿用）
edges: [...]           # 跨节点 handoff 边（沿用）
l0_short_circuit: [...]  # L0 机械判据（沿用）
human_gates:           # 升级：显式 enforce
  - node: <id>
    stage: <阶段>
    enforce: hook       # 想真硬用 hook，否则 soft
    note: "<语义>"
```

现有 9 个 kb-* 成员 = 9 个 `kind: skill` 节点（`ref: kb-recall` …），零语义损失地迁入 v2。

## ③ 运行时数据流（cli + hook 主玩法一次典型触发）

```text
SessionStart → hook 调 kb-cli scenarios --json → 注入场景菜单（轻）
   ↓
AI 干活中自认落入某场景 → 主动 kb-cli <场景> --print
   ↓
CLI 吐编排链（node 序列，标注披露/执行）→ AI 逐跳：
   · 披露节点 → CLI 返回文本 → AI 注入上下文
   · 执行节点 → AI 调 kb-cli run-node <id> → CLI 真跑 → pass/fail
        └ gate 且 enforce:soft 且 fail → CLI 强披露「别往下」（软拦，靠合作）
        └ gate 且 enforce:hook            → 由 PreToolUse hook 物理 deny（硬拦）
   ↓
期间每次 CLI 调用刷新 sync 标记
   ↓
Stop 检查点 → hook 泵按体量算漂移 → 越阈 → 调 kb-cli attention --status 取载荷 →
   空闲? 重注场景菜单 / 有实例僵? 催办 pump → 注入 → AI 再入
```

## ④ 文件布局与迁移

- `topology.yaml` 内容整体搬进 **`.kb-topology.example.yaml`**（提交），并升级 schema v2。
- `.kb-topology.yaml`（运行时实体）加入 `.gitignore`——与 `.kb-manifest.yaml` 同待遇，每消费者一份、可加业务节点。
- x-kb 本仓：只提交两个 `.example.yaml`；两个 live dotfile gitignored。
- 缺失回退链：`.kb-topology.yaml` 缺 → 回退 `.kb-topology.example.yaml`（内置默认图）。
- **迁移无损**：老 `kb-cli chains/flow/resolve` 走 CLI，文件改名与 schema 升级对 SKILL 散文透明。

## ⑤ 错误处理与降级

- **CLI 不可用 / 图损坏**：`skill` 侧维持既有降级（宣告「目录不可用，凭 frontmatter 直觉分发」）；`cli+hook` 侧 hook 注入退化为「无菜单」，AI 凭自身判断，业务不阻塞。
- **hook 卸载**：`cli` 全功能，仅失去场景注入与注意力维持——回落到 `cli` 单独态。
- **执行节点 run 失败（非 gate）**：CLI 报错但不断链，披露警告续跑。
- **`enforce:hook` 但 hook 未装**：CLI 侧 `run-node` 检测到「需硬闸却无 hook」→ 降级软披露 + 显式警示「硬闸未生效（hook 未装）」，宁可提醒不静默放行。
- **sync 标记写失败**：静默忽略，hook 侧表现为不归零——宁可多提醒不误归零（沿用）。

## ⑥ 测试与对账

- `tests/topology.test.mjs`：v2 schema 校验——多态 kind 合法性、`gate` 必伴 `enforce`、`kind:skill` 节点 `ref` 存在性。
- `tests/cli.test.mjs`：`scenarios` 菜单结构 / `<场景>` 吐链 / `run-node` 执行族 pass/fail / `attention --status` 三态（空闲/僵链/越阈）。
- `tests/flow.test.mjs`：逐跳按 kind 分派（披露 vs 执行）；多实例沿用。
- `tests/enforce.test.mjs`（新）：`soft` 只披露不拦 / `hook` 走 deny / `hook` 但未装→降级警示。
- hook 侧：`attention --status` 载荷决策确定性用例；`SessionStart` 注入场景菜单到达用例。
- 配置动词 round-trip：`node add` → validate 过 → render diff 非空 → `rm` 还原。
- 对账：`kb-check-topology.mjs` 真相源改指 `.kb-topology.example.yaml`；topology↔README 速查表对账保留。

## ⑦ 范围外（明确不做）

- **不碰 `kb-routing/SKILL.md` 与成员 SKILL**：本期只动图与 CLI 与 hook。
- **不做业务节点建模**：引擎给 `kind:script`/`prompt` 的位置，具体业务节点由消费者在自己 `.kb-topology.yaml` 填。
- **不做 v1 hook 兼容开关**（决策 4A）。
- **Pi adapter 硬闸**：`enforce:hook` 本期只做 Claude 侧 `PreToolUse`；`core/kb-debt-core.mjs` 保持纯函数不动，Pi 侧硬闸留缝后续。

## ⑧ 待补（阻塞前的最后一块）

- **一条真实首发业务链**：本稿 schema/动词已定，但缺一条「非 KB 路由」的真实链验证引擎通用性（避免拿 kb-routing 自证）。下一步请补一条你**最近手动重复做、想自动唤起**的场景（`场景名 / signal / chain`），替换 §② 的占位样例，再进 writing-plans。
