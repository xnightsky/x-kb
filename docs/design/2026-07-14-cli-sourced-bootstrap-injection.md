---
status: approved
implementation_status: partial
date: 2026-07-14
scope: Claude Code 与 Pi adapter 在会话开始时从 x-kb CLI 取得 core 与场景菜单，形成不依赖用户级 skill 的 bootstrap 注入
related:
  - ../architecture/injection-contract.md
  - ../research/2026-07-14-agent-task-execution-strategy-calibration.md
---

# CLI-sourced bootstrap 注入设计

## 结论

x-kb CLI 是基础能力和运行时真相入口；Claude Code、Pi adapter 只是按宿主事件增强投递；用户级 `x-kb` skill 是可选的行为强化，不是运行前置。

会话开始时，adapter 分别调用：

```text
x-kb skills get core --json
x-kb scenarios --json
```

然后由共享纯函数把 CLI 当场返回的 `core.body` 与场景菜单组成一份 bootstrap 上下文。模型收到完整 core 后，第一条主动 x-kb 命令直接是 `x-kb scenario <id> --json`；不再要求模型重复运行 `x-kb skills get core`。

## 问题

当前菜单内联了“先运行 `x-kb skills get core`”的说明，但 Claude Code 隔离真测表明：屏蔽用户级 skills 后，模型会主动插入 `which / command -v / type x-kb`，随后才回到 core 和场景 flow。flow 连续性成立，首动作契约不成立。

根因不是 CLI 不可用，也不是 adapter 无法注入，而是菜单只告诉模型“去取得协议”，没有直接交付当前协议。用户级 `x-kb` skill 可强化行为，但将它设为硬依赖会违反 hooks 不依赖 skill 的既有边界。

## grill-me 校准

本设计按 [mattpocock/skills 的 `grill-me`](https://github.com/mattpocock/skills/blob/main/skills/productivity/grill-me/SKILL.md) 与其委托的 [`grilling`](https://github.com/mattpocock/skills/blob/main/skills/productivity/grilling/SKILL.md) 做过决策树复核。该方法要求环境事实由 agent 自查、产品决策逐项确认、依赖关系逐枝收敛后再实施。

已收敛的关键分支：

1. 权威边界：adapter 依赖 CLI + topology，不依赖用户级 skill；用户级 skill 只作可选强化。
2. 正常路径：adapter 直接交付 core 与场景菜单，模型第一条主动 x-kb 命令从 `scenario` 开始。
3. 失败路径：core/scenarios 单边失败、双失败和超预算分别进入明确降级，不把 menu-only 伪装成完整 bootstrap。
4. 宿主一致性：Claude Code 与 Pi 共享正文渲染，只允许外层 `cmd` 与宿主事件载体不同。
5. 范围边界：本切口只修复启动消费连续性，不引入 Task/todo 权威状态，也不实现 resumable 业务检查点。

## 层级契约

| 层级 | 职责 | 必需依赖 | 不拥有的内容 |
| --- | --- | --- | --- |
| x-kb CLI | 场景投影、core 披露、flow 状态机、确定性下一动作 | topology | 宿主事件时机、业务任务状态 |
| Claude/Pi adapter | 在宿主事件上调用 CLI、投递 bootstrap、执行 gate/nudge | CLI + topology | core 静态副本、场景语义真相、业务完成事实 |
| 用户级 `x-kb` skill | 帮助模型主动发现和理解 CLI | CLI | 运行时必需状态、宿主适配职责 |

“adapter 独立”只表示不依赖用户级 skill；不表示 adapter 可以脱离 CLI 或 topology 工作。

```mermaid
flowchart LR
    T["topology\n场景与 flow 真相"] --> CLI["x-kb CLI\n确定性运行时入口"]
    CLI -->|"skills get core --json"| C["core JSON"]
    CLI -->|"scenarios --json"| M["scenario menu JSON"]
    C --> R["shared renderBootstrap\n唯一正文渲染"]
    M --> R
    R --> CC["Claude Code adapter\nSessionStart"]
    R --> PI["Pi adapter\nfirst context"]
    CC --> MODEL["模型上下文\nkind=bootstrap"]
    PI --> MODEL
    SKILL["用户级 x-kb skill\n可选行为强化"] -. "非运行前置" .-> MODEL
```

图中的实线是运行时必需依赖；虚线表示用户级 skill 可以强化主动发现，但 adapter 在它缺席时仍能交付完整协议。

## 备选方案

### A. 强制插件与用户级 skill 同时安装

优点是实现成本最低，共存真测已通过。缺点是增加安装耦合、形成两个必须同步的投递面，并与“hooks 不依赖 skill”冲突，因此不采用。

### B. adapter 从 CLI 动态取得 core 并注入（采用）

优点是 CLI 仍是单一真相源，两个宿主共享同一实时协议，不依赖模型主动加载 skill，也不需要新增 CLI 动词。代价是会话开始多一次只读 CLI 子进程和约 3K 字符上下文，可接受。

### C. PreToolUse/toolCall 首动作硬闸

可以物理拒绝 core 之前的其他 x-kb 命令，但 Claude Code 与 Pi 的工具事件能力不对称，还要维护会话级“core 已消费”状态。它适合将来作为高保证模式，不作为当前最小修复。

## 数据流

```text
SessionStart / first context
  ├─ adapter → x-kb skills get core --json → { id, description, body }
  ├─ adapter → x-kb scenarios --json       → [{ id, label }]
  └─ shared renderer
       ├─ core.body
       ├─ scenarios
       └─ transition hint: 选择场景 → scenario --json → next_action
            ↓
       <x-kb cmd="hook|pi" kind="bootstrap">…</x-kb>
```

Claude Code 通过 `SessionStart.additionalContext` 投递；Pi 在首个 `context` 中用既有 `push + return` 双保险投递。两者继续保持每会话一次。

## 组件改动

### 共享渲染器

将当前 `renderScenarioMenu(menu)` 演进为可组合的 bootstrap 渲染：

```text
renderBootstrap({ core, menu }) -> string | null
```

输入只接受 CLI 结构化结果；纯函数不读文件、不启动进程。输出包含：

1. CLI 当前 core 正文；
2. `{id, label}` 场景清单；
3. core 已经披露的事实，以及下一条主动命令应为 `x-kb scenario <id> --json`；
4. 必须原样执行 `next_action` 并推进到明确完成的过渡提示。

保留原有 `renderScenarioMenu(menu)`，但只用于 core 获取失败时的 menu-only 降级和既有调用兼容；正常路径统一调用 `renderBootstrap`。该 helper 只维护降级说明，不复制 core 正文。

### Claude Code adapter

`SessionStart` 使用现有 `runKbCliJson` 分别获取 core 和 scenarios。两者成功时注入完整 bootstrap；任何异常仍恒 exit 0。

### Pi adapter

复用 `resolveKbCli`，新增结构化只读调用 helper，分别获取 core 和 scenarios。沿用会话一次语义，但变量和日志改为 bootstrap 口径。

## 载荷与截断

2026-07-14 实测：

- `x-kb skills get core`：约 3,066 字符；
- 当前共享菜单：约 711 字符；
- 合计低于 adapter 的 9,000 字符安全上限。

截断必须保留结构边界，不能对拼接后的整段盲目 `slice`，否则可能截断 core 或闭合 tag。推荐按优先级预算：

1. 固定保留 transition hint；
2. 保留完整 core；
3. 剩余预算用于场景条目；
4. 外层 tag 在裁剪后添加，保证闭合。

若未来 core 本身超过预算，adapter 不自行摘要，因为摘要会制造第二份语义；应报告 debug 诊断并进入降级。

## 降级规则

| core | scenarios | 行为 |
| --- | --- | --- |
| 成功 | 成功且非空 | 注入完整 bootstrap |
| 成功 | 失败或为空 | 不注入场景 bootstrap；CLI-only 能力仍可手工使用 |
| 失败 | 成功 | 注入现有 menu-only 降级提示，要求模型主动运行 `skills get core`；标记为降级，不宣称首动作可靠 |
| 失败 | 失败 | 静默，不破坏宿主 loop |

```mermaid
flowchart TD
    A["会话首次注入事件"] --> B{"core 可用且未超预算？"}
    B -->|是| C{"scenarios 有合法条目？"}
    B -->|否| D{"scenarios 有合法条目？"}
    C -->|是| E["kind=bootstrap\ncore + menu + transition"]
    C -->|否| F["静默\n不注入残缺 bootstrap"]
    D -->|是| G["kind=menu\n明确降级，模型主动取 core"]
    D -->|否| F
    E --> H["第一条主动命令\nscenario id --json"]
    G --> I["不宣称首动作可靠"]
```

降级只保障可用性，不把失败伪装成完整支持。debug 模式应区分 `core unavailable`、`scenarios unavailable` 与 `payload over budget`。

## 测试设计

### 确定性测试

- 共享渲染器：core/menu 正常、坏输入、预算截断、tag 闭合、transition hint。
- Claude Code：SessionStart 调用 core + scenarios；完整、menu-only、全失败三条路径；恒 exit 0。
- Pi：首个 context 调用 core + scenarios；每会话只一次；`push + return` 保持；降级路径不破环。
- 契约：两个 adapter 的 bootstrap 正文一致，只允许外层 `cmd` 不同。

### 真实模型验证

- Pi 保留现有 `*.token.ittest.*`，期望命令序列改为以 `scenario <id> --json` 开始，不再要求模型主动运行 core；仍断言无 CLI 探测、无 chains 扫描、flow 终态清理。
- Claude Code 不新增 ittest；用 `--setting-sources project` 屏蔽用户级 skills 和 Superpowers，按研究报告中的手工命令复测。

## 验收标准

1. CLI-only 用法不受影响。
2. 没有用户级 `x-kb` skill 时，Claude Code 与 Pi 都能收到 CLI 当前 core 和场景菜单。
3. 完整 bootstrap 下，模型第一条主动 x-kb 命令是 `x-kb scenario <id> --json`，不运行 `which`、`--version`、`scenarios` 或 `skills get core`。
4. 模型原样执行 `next_action`，多跳 flow 推进到终态。
5. core 更新后无需修改 adapter 静态文本。
6. 任一 CLI 调用或渲染失败都不破坏宿主 loop。
7. `pnpm run check` 与 Pi token ittest 通过；Claude Code 隔离手工样本记录到持续报告。

## 2026-07-14 实施结果

| 验收面 | 结果 | 证据 |
| --- | --- | --- |
| 共享渲染、预算、降级、tag 闭合 | 通过 | `hook-events`、`hook-tag` |
| Claude/Pi adapter 正文一致 | 通过 | `debt-pi` 逐字正文对比 |
| Claude SessionStart / Pi first context 取得 core + scenarios | 通过 | `debt-hook`、`debt-pi` |
| Pi 无用户级 skill 的首动作与 flow | 通过，两次真实 DeepSeek V4 Flash 样本 | `pi-next-action.token.ittest.mjs` |
| Claude 无用户级 skill 的首动作与 flow | **失败，两次隔离样本均拒绝消费** | 持续报告的 Claude bootstrap 复测 |

Claude Code 2.1.206 / `claude-sonnet-5` 确实收到 `kind=bootstrap`，但仍先执行 `ls/find/which/type` 探测，并把 additionalContext 中的“硬规则 / 必须 / 不得”判作 prompt injection，拒绝运行 scenario。一次最小来源声明补强复测仍失败，已撤回该无效文案。

因此本设计的**投递机制已落地**，但“Claude 插件单独即可驱动自动消费”的行为验收未完成。后续不能继续靠自证来源或强化祈使句堆提示词；需要单独调研 Claude Code 的宿主原生可信指令载体，或明确把 Claude hook bootstrap 降格为 best-effort disclosure。该裁决不影响 CLI 权威边界，也不把用户级 skill 重新变成运行前置。

## 非目标

- 不让 adapter 选择场景。
- 不把 core 复制进 extension 源码。
- 不新增 CLI `bootstrap` 动词。
- 不在本切口实现 Task/todo carrier、`resumable` checkpoint 或业务任务状态。
- 不新增 Claude Code ittest。

## 后续关系

本设计只解决进度账本 Q1。完成后再进入 N1 `tracked` carrier 适配；carrier 只消费 execution 决策，不改变 CLI、adapter、skill 三层权威边界。
