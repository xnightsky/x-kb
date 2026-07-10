---
title: KB CLI 动态化 —— 通用 node 引擎 + 强披露弱执行 + hook 注意力泵/硬闸（历史设计草案）
status: historical-draft（2026-07-10 已按现行职责边界校准；CLI/node、hook 静态闭环与 Claude Code headless 走查均已验证）
date: 2026-07-06
---

> 承接并升维：[`2026-07-04-routing-cli-runtime-skill-shell.md`](2026-07-04-routing-cli-runtime-skill-shell.md)（skill 薄壳 + CLI 运行时化 + hook 深绑）。
> 该设计埋的两条伏笔——「内卷物理下限 = frontmatter 是 harness 触发 skill 的唯一机制」与「去 skill 化时把 hook 升级即可，CLI 不改」——本设计正式兑现。
>
> **现行边界说明（2026-07-10）**：本文保留 node schema、执行器与 hook 的历史设计依据；职责口径以 [`2026-07-08-skill-ai-cli-topology-boundary.md`](2026-07-08-skill-ai-cli-topology-boundary.md) 为准：Skill 是能力包，AI/调用方是选择者，CLI 是确定性执行器，topology 是外侧配置数据。本文不再把 CLI 描述为路由大脑，也不要求任何 skill 以 CLI 为前置入口。

## 一句话

把固定的 KB 成员图泛化为一个**由 AI/调用方维护 topology、由 CLI 确定性执行的通用 node 引擎**：节点支持 `prompt` / `skill` / `script`，披露与执行都可建模为节点；hook 从「催再入 kb-routing」泛化成可选的注意力泵与硬闸执行器。Skill、CLI、hook 可独立组合，但彼此不构成前置依赖；`kb-routing` 仍可按自身决策表独立分发，CLI 驱动只是可选增强。

## 背景与差距

| 现状（2026-07-04 止） | 差距 / 本设计动机 |
| --- | --- |
| topology.yaml 的 `members` 全是 kb-* 成员、`chains` 全是 KB 链 | 节点被钉死在「KB 成员」，无法引入**多样化业务节点**（跑脚本、注入任意 prompt、露任意 skill） |
| 路由入口靠 kb-routing 的 SKILL.md frontmatter 被 harness 发现 | 「去 skill 化」路径未打通：无 skill 时 AI 无入口感知场景 |
| hook 载荷 = 「再入 kb-routing」/「贴 kb-doctor 真状态」 | 载荷与 kb-routing 强绑，未泛化成「注入场景菜单 + 维持注意力」 |
| `human_gates: overridable:false`「任何路径不可绕过」 | 今天只是**软闸**——散文声明不可绕过，但无 hook 拦截，物理上仍靠合作 |
| topology.yaml 上游冻结、消费者不可扩展 | 与「消费者引入业务节点」冲突：业务节点天然是下游专属的 |

## 核心决策

1. **四层各归其位（`skill` / AI·调用方 / `cli` / topology；hook 是可选宿主增强）**
   - **skill = 能力包**：维护自身语义、输入输出、默认值与降级规则；可由 frontmatter 或其他调用方独立发现，不知道 CLI、hook、flow、topology 的存在。
   - **AI / 调用方 = 选择者**：识别场景、选择节点或 skill、组织调用顺序并提供上下文；可以使用 CLI，但不把选择职责交给 CLI。
   - **cli = 确定性执行器**：读取外侧 topology，执行 resolve、状态推进、脚本运行、校验与渲染；不内建 skill 语义真相，也不是 skill 的前置入口。
   - **topology = 外侧配置数据**：由 AI/用户维护，描述节点、场景与链路；可以引用 skill，但不拥有 skill。
   - **hook = 可选宿主增强**：负责菜单注入、注意力维持和宿主控制流上的物理强制；不改变上述四层职责。

2. **节点多态，强披露弱执行——且这是物理必然而非偏好**
   - **披露族**（多数）：`prompt` / `skill`——往 AI 上下文露内容。
   - **执行族**（少数）：`script`——需**确定性校验/闸门**（提示词层信不过）时才用。
   - **为什么必弱执行**：CLI 是 AI *自愿*调的子进程，**物理上只能披露/计算，拦不住 AI 硬闯**。强执行（物理阻断）不在 CLI 能力域内，得借 hook。所以「强披露弱执行」是 CLI 这层能力边界推出来的**必然**。

3. **`gate` 是跨层能力：CLI 算，hook 拦（两级 `enforce`）**
   - **软闸 `enforce: soft`**（CLI 能做）：CLI 确定性跑 gate 脚本 → 真 pass/fail（退出码是硬的，不是 vibes）→ **强披露失败**（「闸未过，别往下」）。拦不住硬闯，靠留白合作。与全系统软约束哲学一致。
   - **硬闸 `enforce: hook`**（只有 hook 能做）：`run-node <gate> --on <instance>` 成功后给当前 flow 节点写一次通过凭据；Claude `PreToolUse(Bash)` 仅在调用方试图执行 `flow next` 且当前 gate 无凭据时 deny。诊断、修复、重跑 gate 与 abort 不受阻，避免全局封锁造成死锁。
   - **硬闸边界**：它保证不能经标准 flow 命令越过未通过节点，不承诺拦截任意宿主工具或恶意绕过内部状态文件；CLI 仍负责确定性计算与凭据记录，hook 只执行宿主控制流上的 deny。
   - 现有 `human_gates`（curate propose/execute、memory calibrate）据此**显式标注 `enforce`**——想真硬就升 `hook`，否则诚实承认是 `soft`。

4. **hook 保留机制、换新载荷、不做 v1 兼容模式（选 A）**
   - **泵机制留且泛化**：`evaluateKbDebt` 纯函数核本就非 KB 专属（arm → 按体量累加漂移 → 越阈注入 → 检出同步归零再武装），照留当新玩法注意力主干。
   - **载荷由外侧 topology 与运行态共同决定**：hook 负责触发，CLI 只按调用方给定的 topology 和状态确定性计算载荷（空闲→场景菜单 / 僵链→催办 pump / 越阈→重注菜单）。`kb-routing` 仍可独立工作，不因新载荷而降级为 legacy。
   - **新增职责**：hook 可在 `SessionStart` / `UserPromptSubmit` 注入候选场景菜单，作为 frontmatter 等既有发现入口之外的增强通道。
   - **不做 v1 兼容开关**：`kb-routing` 仍可依靠自身 frontmatter 与决策表独立工作，不再复用旧 hook backup 载荷，避免双码路 / 双载荷维护。

5. **Skill 语义不由 CLI/topology 接管**
   - `kb-routing` 与成员 skill 保持独立能力包；它们不要求先运行 `kb-cli`，也不把参数真相源交给 topology。
   - 图的动态化只发生在外侧 wiring 数据与 CLI 执行能力：`members` 泛化为 `kind:skill` 节点，并新增 `prompt` / `script` / `gate` / `enforce`。Skill 直调与 CLI 驱动是两种并存入口。

6. **Topology 收敛成一对 dotfile，采用「模板提交 + 实体 gitignore + 缺失回退」机制**
   - `topology.yaml` → `.kb-topology.yaml`（+ `.kb-topology.example.yaml`）。`.kb-manifest.yaml` 已退出现行机制，不再作为类比或运行时依赖。
   - 上游只提交宿主无关的 example；消费者若需要专属业务节点，只在自己的仓库根维护 live topology，任何消费者名称、路径约定或专属锚点都不得回写 x-kb。

## 四象限矩阵（原始诉求：各自可用）

| 组合 | 入口 | 注意力维持 | 定位 |
| --- | --- | --- | --- |
| `skill` 单独 | frontmatter 触发 | 无（一次性） | 兼容态（legacy kb-routing 走这，无 CLI 时降级 frontmatter 直觉分发） |
| `skill` + `hook` | frontmatter 触发 | hook 泵 | 兼容态 |
| `cli` 单独 | 人敲 / AI 当工具敲 | 无（一次性） | 工具态；无场景注入、无再入纪律，AI 拿原始目录凭自身判断 |
| **`cli` + `hook`** | **hook 注入候选场景，AI/调用方选择** | **hook 泵 + CLI 确定性计算载荷** | **增强玩法**：场景注入 + 执行 + 注意力维持闭环 |

每格独立可用；相邻格叠加即增强，无格互为前置硬依赖。

## ① 组件与职责

| 组件 | 改动 |
| --- | --- |
| `.kb-topology.yaml`（图·schema v2） | `members` 泛化为 `nodes`（多态 kind）；新增 `prompt`/`script` kind、`gate`/`enforce` 字段；`scenarios` 升级为「`signal`(进菜单) + `chain`(call 才吐)」；`chains`/`edges`/`l0_short_circuit` 沿用；`human_gates` 加 `enforce` |
| `kb-cli scenarios`（新动词） | 吐场景菜单（仅 `id + signal`，省 token）；`--json` 程序读（hook 注入用） |
| `kb-cli <场景>` / `resolve --scenario`（升级） | 接收 AI/调用方选定的场景 id → 按 topology 吐链路（node 序列，按 kind 标注披露/执行）；`--print` steer 模式 |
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

## ③ 运行时数据流（cli + hook 增强玩法的一次典型触发）

```text
SessionStart → hook 调 kb-cli scenarios --json → 注入候选场景菜单（轻）
   ↓
AI/调用方结合用户意图选择场景 → 主动 kb-cli <场景> --print
   ↓
CLI 按选定场景与 topology 确定性展开链路（node 序列，标注披露/执行）→ AI/调用方逐跳：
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
- `.kb-topology.yaml`（运行时实体）加入 `.gitignore`；消费者需要专属业务节点时，仅在各自仓库根维护，不进入 x-kb 上游提交。
- x-kb 本仓只提交 `.kb-topology.example.yaml`；live `.kb-topology.yaml` 保持 gitignored。
- 缺失回退链：`.kb-topology.yaml` 缺 → 回退 `.kb-topology.example.yaml`（内置默认图）。
- **迁移无损**：老 `kb-cli chains/flow/resolve` 走 CLI，文件改名与 schema 升级对 SKILL 散文透明。

## ⑤ 错误处理与降级

- **CLI 不可用 / 图损坏**：skill 仍按自身规则独立工作；`cli+hook` 侧退化为无菜单，AI/调用方凭可见能力自行选择，业务不阻塞。
- **hook 卸载**：`cli` 全功能，仅失去场景注入与注意力维持——回落到 `cli` 单独态。
- **执行节点 run 失败（非 gate）**：CLI 报错但不断链，披露警告续跑。
- **`enforce:hook` 但调用方未提供 hook 可用性**：不得假定物理硬闸存在；CLI 降级为软披露并显式警示「硬闸未生效」，宁可提醒不静默放行。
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

- **不改 `kb-routing` 与成员 skill 的能力语义**：本期只动外侧图、CLI 与 hook；历史路径名 `SKILL.md` 已迁移为当前的 `skills-def/*/SKILLS.md`。
- **不做业务节点建模**：引擎给 `kind:script`/`prompt` 的位置，具体业务节点由消费者在自己 `.kb-topology.yaml` 填。
- **不做 v1 hook 兼容开关**（决策 4A）。
- **Pi adapter 硬闸**：`enforce:hook` 本期只做 Claude 侧 `PreToolUse`；`core/kb-debt-core.mjs` 保持纯函数不动，Pi 侧硬闸留缝后续。

## ⑧ 剩余闭环

- **宿主无关的通用性验证**：上游只保留合成或通用示例，用 `prompt` / `script` 的最小链证明引擎不依赖 KB 路由；真实消费者场景及其名称、路径、外部锚点留在各消费者仓库。
- **hook 闭环已完成并通过两级真实宿主走查**：确定性测试覆盖 `SessionStart` / `UserPromptSubmit` 菜单注入、`PreToolUse` 标准 flow-next 硬闸、会话隔离与 CLI 缺失降级；Claude Code `2.1.206` 先以 `--plugin-dir` 直载工作树，再以独立临时本地 marketplace 完成安装/启用后的交互走查，均验证菜单事件到达、未通过 gate 时 deny、`run-node --on` 写凭据及通过后放行。严格反证同时确认：删除本地 marketplace 源目录后，插件不会从 installPath cache 独立启动；远端/打包 marketplace 的缓存独立加载仍待分支可获取后验证。临时安装与 live topology 已清理。
