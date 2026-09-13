---
title: 注入配置驱动状态（config-driven status）—— 每个注入点在生命周期阶梯的哪一格
status: draft（架构定义 + 当前状态；code-backing 已落地；剩 validate inert-INFO 待后续）
---

> 追踪每个 `(adapter, kind)` **走到了注入生命周期的哪一格**：从「能力未实装」到「已接线硬编码」再到「配置驱动」。
> 核心问题：编辑 `cli.hook.injection` 那格 yaml **到底有没有运行时效果**。与「想不想开」（`enabled`，yaml 意图）正交。
> 何点注何物的真相源见 [`injection-contract.md`](injection-contract.md)；能力矩阵见
> [`../design/2026-07-20-injection-policy-topologization-design.md`](../design/2026-07-20-injection-policy-topologization-design.md) §四。

## 一、这是一条生命周期阶梯（不是单个布尔）

一个注入点从「不存在」到「yaml 说了算」要爬四级：

```text
—  不可行/待核  ──►  🚧 能力有、未实装(TODO)  ──►  🔒 已接线·硬编码  ──►  ⚙ 已接线·配置驱动
(host 无机制         (host 机制已核实，          (adapter 做了，但      (adapter 读投影，
 or 降级待解锁)       adapter 未接线；yaml         写死/env；yaml         yaml 旋钮 live)
                     现无对象)                    旋钮 inert)
```

**关键：`🚧` 与 `🔒` 是两条不同的轴，别混。**

- `🚧→🔒`（**接线**）跨的是 `supported`/wired 轴：adapter 有没有做这件事。
- `🔒→⚙`（**迁移**）跨的是 `configDriven` 轴：adapter 是硬编码还是读投影。

三个正交事实撑起这条阶梯：

| 事实 | 问题 | 载体 | 决定 |
| --- | --- | --- | --- |
| `roadmap` | host 机制**可不可行**（可行/待核/降级/不可行） | 代码常量字段 `roadmap`（已加，unsupported 格） | `—` vs `🚧` |
| `supported` | adapter **接没接线** | 代码常量 `INJECTION_CAPABILITY.supported`（已有） | `🚧` vs `🔒/⚙` |
| `configDriven` | adapter **读不读投影**（vs 硬编码/env） | 代码常量字段 `configDriven`（已加，supported 格） | `🔒` vs `⚙` |
| `enabled` | **想不想开**（强弱意图） | yaml `cli.hook.injection` | 正交（旋钮值） |

`roadmap`/`supported`/`configDriven` 都是**代码事实**（adapter 代码写死了可不可行、接没接、读不读投影）；`enabled` 是**配置意图**。本仓既有定论「代码事实与配置意图同源会互相污染」——故这三者住代码、`enabled` 住 yaml，**都不靠手维护的表**。

## 二、常量该长什么样、不变量

原先 `INJECTION_CAPABILITY[host][kind]` 只有 `supported` 布尔——把「不可行」和「能力有但未接（TODO）」**都拍平成 `supported:false`**，真实区别只写在注释里。现已加两字段让阶梯机器可辨：

```js
pi: {
  staleness: { supported: true,  configDriven: true,  allowedEvents: {…} },     // ⚙ 已迁
  nudge:     { supported: true,  configDriven: true,  allowedEvents: {…} },     // ⚙ 已迁
  flowGate:  { supported: true,  configDriven: true,  allowedEvents: {…} },     // ⚙ 已迁
},
kimi: {
  staleness: { supported: true,  configDriven: true,  allowedEvents: {…} },     // ⚙ 已迁（turns 路径）
  nudge:     { supported: true,  configDriven: true,  allowedEvents: {…} },     // ⚙ 已迁（global 降级）
},
```

- `roadmap ∈ { 'todo'（能力已核实、未接） | 'unverified'（待核） | 'degraded'（仅降级可行） | 'infeasible'（不可行） }`，**仅 `supported:false` 时有意义**。
- `configDriven: bool`，**仅 `supported:true` 时有意义**；现四轨五格老 kind + pi 列 readanchor/readGate 共二十二格全为 `true`。
- 不变量（测试钉死）：`configDriven===true ⟹ supported===true`；`supported===true ⟹ roadmap 缺省`（已接线不谈 roadmap）；`supported===false ⟹ roadmap` 必填。
- 进阶（让 flag 不撒谎）：`configDriven[<host>][*]===true` 当且仅当该 adapter 真读了投影（grep `loadInjectionKinds` / `kindPolicy`：pi 在 `extension/pi/index.mjs`、kimi 在 `extension/kimi/kb-kimi-hook.mjs`）。断链时对应文件会写 `WARN config-drive-broken <host>.<kind>`，使「声称 ⚙ 却没读到投影」不再静默。两者的告警都走无条件写日志、**不受 DEBUG 门控**（走 DEBUG 等于生产静默）。

## 三、当前状态矩阵

> **真相源 = 常量的 `roadmap`/`supported`/`configDriven`。本表由测试镜像该派生矩阵（改常量忘改表即红），非手维护。**

图例（阶梯从低到高）：**—** 不可行 · **🚧** 能力有/待核、adapter 未接线（yaml 无对象） · **🔒** 已接线但硬编码/env（yaml 旋钮 **inert**） · **⚙** 已接线且配置驱动（yaml 旋钮 **live**）

| kind \ host | claude | pi | kimi | codex |
| --- | --- | --- | --- | --- |
| `bootstrap` | ⚙ | ⚙ | ⚙ | ⚙ |
| `menu` | ⚙ | ⚙ | ⚙ | ⚙ |
| `staleness` | ⚙ | ⚙ | ⚙ ¹ | ⚙ ³ |
| `nudge` | ⚙ | ⚙ | ⚙ ² | ⚙ |
| `flowGate` | ⚙ | ⚙ | ⚙ | ⚙ |
| `readanchor` | — | ⚙ ⁴ | — | — |
| `readGate` | — | ⚙ ⁴ | — | — |

脚注（kimi 两格的接线形态，2026-07-21 收尾）：

1. **kimi staleness**：走 `turns`（Stop payload 无 transcript，`bytes` 不可行）；注入/记账同落 `Stop`（deny-JSON 阻断写回上下文）；骑 baseline `enabled:false` = shadow（照记账不推）。
2. **kimi nudge**：`default` 桶无法按会话隔离 → `scope:global` 降级；kimi override `enabled:false` 默认关（shadow：照测不推），须显式 opt-in 开量。
3. **codex 全列（2026-08-03 单列）**：薄 wrapper 委托 claude adapter，事件面与 allowedEvents/allowedScopes 同 claude 列；delegate 经 `KB_DEBT_ADAPTER=codex` 读 `host:codex` 投影，staleness override `enabled:true` + 通用阈值 16384/49152（Flash 档标定），其余四格继承 baseline（emit）。`gpt-5.6-sol` 以模型级覆盖保留 emit，并降频至 65536/196608、cooldown 3。
4. **pi readanchor/readGate（2026-09-04，read-anchor-gate 设计 P1）**：会话级已读记忆（compaction 锚点重注入 + 重复 read 去重 stub）；默认全 shadow（照算照记、不注不替换），fallback=off；仅 pi 接线，其余宿主留口不实现（P4 另案）。2026-09-06 起 readGate 落点 `tool_call` block → `tool_result` 软 stub（对齐 CC dedup）。

**现状：bootstrap/menu/staleness/nudge/flowGate 五格在 claude / pi / kimi / codex 四轨整列全 ⚙，无 🔒 无 🚧；readanchor/readGate 两格仅 pi ⚙（2026-09-04 P1），其余宿主 —（留口未实现）。**

## 四、反烂机制（照本仓「代码=真相 / 校验兜底 / 文档渲染」范式）

1. **真相住常量**：`roadmap`/`supported`/`configDriven`（§二）。
2. **不变量测试**：§二三条。
3. **文档镜像测试**：断言本文档 §三表 == 常量派生阶梯（照本仓 `base↔README 结构镜像对账`，无魔数）——改常量忘改表即红。
4. **投影 + 校验把 inert/未接 变可见**（价值所在）：
   - `resolveInjectionPolicy` 每 kind 输出加 `configDriven`；`injection-policy --explain` 打 `🚧/🔒/⚙`。
   - **validate 提示**：yaml 给一个 `🔒`（supported 但 !configDriven）格写了 `enabled`/阈值 → **INFO**「旋钮 inert：adapter 尚未读投影」；给一个 `🚧` 格写 → **INFO**「注入点未实装：能力有/待核但 adapter 未接线」（R1 已拦 `enabled:true` 碰不支持点，此为更友好的现状提示）。

## 五、演进：一格一格往上爬

- **接线**（`🚧→🔒`）：某 adapter 接上某 kind（如 pi 接 nudge），翻 `supported:true`、去掉 `roadmap`，那格 🚧→🔒。
- **迁移**（`🔒→⚙`）：某已接 kind 改读投影，翻 `configDriven:true`，那格 🔒→⚙。
- **pilot（首个 🔒→⚙）**：pi `staleness`（2026-07-20 完成；执行计划已归档）。
- 优先级（弱模型优先）见注入设计 §七：Pi 接线/迁移 → Kimi（降级路径）→ Claude（冻结后迁）→ Codex（整机）。每步落地即翻对应格、镜像测试随之绿。

## 六、code-backing 状态（基建已落地，剩 validate INFO）

本文档 ① 定义阶梯与 `roadmap`/`configDriven` 事实及不变量；② 如实记录当前状态。下列 code-backing 已由基建 plan（2026-07-20，已归档）落地（**未碰任何 adapter**，只做矩阵/文档/校验）；仅末项待后续：

- [x] `injection-capability.mjs` 加 `configDriven`（supported 格）+ `roadmap`（unsupported 格）字段，把注释里的现状抬成机器可辨；
- [x] 三条不变量测试；
- [x] `resolveInjectionPolicy` 输出加 `configDriven` + `injection-policy --explain` 渲染 🚧/🔒/⚙；
- [x] 本文档 §三表的镜像测试；
- [ ] validate 的 inert / 未实装 INFO 提示。

落地后，各 adapter 接线/迁移 plan（pilot 起）只负责「把自己那一格往上翻」。

## 七、「无 injection 块」≠「显式 enabled:false」

`cli.hook.injection` 配置块缺失与块内各 kind 的 `enabled:false`，是两种语义不同的状态。
本仓刻意区分二者，而非把缺配置静默等成 `enabled:false` 或回退 `enabled:true`。

| 状态 | configPresent | 各 kind 投影 | 可观测性 |
| --- | --- | --- | --- |
| 拓扑无 `cli.hook.injection` 块 | `false` | 全 kind 缺省：非状态类(`bootstrap/menu/flowGate`) → `off` / 状态类(`staleness/nudge`) → `shadow` | ① `resolveInjectionPolicy` 输出 `configPresent:false`；② adapter 断链守卫写 **WARN config-drive-broken**（成因②：「无配置可驱动」）；③ `injection-policy --status/--explain` 人读末尾显式提示 |
| 有 injection 块但某 kind `enabled:false` | `true` | 仅该 kind `off`/`shadow`，其余按配置 | 由投影各 kind 的 mode 字段正常表达 |

### 设计取舍

为什么要多花一层 `configPresent` 检测 + 断链守卫 + CLI 提示，而不是缺配置时直接回退 `enabled:true` 基线？

- **手写极简拓扑不应被静默打开注入**。如果缺块等价于 `enabled:true`，一个只写了 `cli.hook.resync:10` 的手写拓扑就会在静默中启动 5 个注入点——未经用户同意。这与「被静默关闭」是同一种反模式在另一方向的镜像。
- **本仓的主张是让二者可区分、可观测**。用户看到 `configPresent:false` → 知道投影跑了但缺配置；看到警告日志 → 知道哪格在断链；看到 CLI 提示 → 知道该补什么。每种状态都有对应的输出，不会静默做任何事。
- 三个观测点覆盖三个角色：**adapter 日志**（开发者排错）、**CLI 输出**（operator 排查）、**投影 JSON**（自动化消费方），各取所需。

## 血缘

- 能力矩阵（`supported`/`roadmap`/`configDriven` 真相源）：`extension/core/injection-capability.mjs`
- 投影 `configPresent` 字段与 `isConfigDriveBroken` 第 4 参：`cli/lib/kb-injection-policy.mjs`、`extension/core/kb-injection-consume.mjs`
- 「无 injection 块」CLI 提示：`cli/commands/kb-injection-policy.mjs`（`--status` / `--explain` 人读路径）
- 何点注何物 / adapter 接线真相 + P1/P3/P4 路线图：[`injection-contract.md`](injection-contract.md)、[`../design/2026-07-20-injection-policy-topologization-design.md`](../design/2026-07-20-injection-policy-topologization-design.md) §七
- 配置元编程（`enabled`/`override` 等 yaml 关键字）：[`config-meta-programming.md`](config-meta-programming.md)
- 首个翻格 pilot：pi `staleness`（2026-07-20；执行计划已归档）
