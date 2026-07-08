---
title: Skill / AI / CLI / Topology 职责边界 —— 能力包、选择者、执行器、外侧配置
date: 2026-07-08
status: active
---

> 本文是 2026-07 职责瘦身后的架构边界文档，用来统一后续 README、AGENTS、SKILLS、CLI 文档的口径。
> 旧设计中出现的 `.kb-manifest.yaml`、skill 调 CLI、CLI/topology 作为 skill 语义真相源等说法，均应按本文边界重新解释或迁移。

## 一句话

**Skill 是能力包，AI/调用方是选择者，CLI 是执行器，topology 是外侧配置数据。**

Skill 不知道自己被谁调用，也不应该知道 CLI、hook、flow、topology 的存在。AI 或其他调用方根据任务选择 skill、组装参数与上下文；CLI 只读取外侧维护的配置数据并执行确定性动作；topology 只是这份外侧配置数据的一种表达，不是 skill 本体的一部分。

## 核心结论

1. **Skill owns capability**：每个 skill 自己维护能力说明、输入/输出、默认路径、枚举项、默认值、合法值、降级规则和 handoff。
2. **AI owns selection**：AI/调用方负责判断当前任务该用哪个 skill、按什么顺序用、传入什么等级或上下文。
3. **CLI owns execution**：CLI 是确定性执行器，负责解析外侧配置、渲染目录、推进状态机、运行脚本、校验结构。CLI 不内建 skill 语义真相。
4. **Topology owns wiring data**：topology 是 AI/用户维护的外侧配置数据，用来描述节点、链路、场景信号和参数。它可以引用 skill，但不定义 skill 的内部语义。
5. **No manifest runtime config**：不再使用 `.kb-manifest.yaml` 承载路径、policy 或外部源注册表。路径使用默认约定；覆盖来自调用上下文。

## 反模式

以下口径应逐步删除或迁移：

- 在 `SKILLS.md` 中写“运行 `kb-cli ...` 后再继续”。
- 在 `SKILLS.md` 中写“由 CLI/topology/flow 注入某策略”。
- 在 skill 文档中把 topology 叫作本 skill 的真相源。
- 让 CLI 文档看起来像“CLI 天然知道有哪些 skill”。
- 让 topology 承担某个 skill 的枚举项、默认值或合法值定义。
- 重新引入 `.kb-manifest.yaml`、`.kb-ext-config.yaml`、`.kb-paths.yaml` 这类宿主级中心化配置来保存 skill 内部语义。

推荐口径：

- “调用方可传入覆盖值；未传入时使用本 skill 默认值。”
- “可用性由调用方上下文或当前会话可见工具判断。”
- “未知枚举值回退默认值，并在输出中说明。”
- “CLI 可根据 topology 执行链路，但 topology 是外侧配置数据。”

## 分层模型

### Skill 层：能力包

Skill 是可被发现、阅读和执行的能力包。它的职责是说清楚：

- 这个能力解决什么问题；
- 什么时候用，什么时候不用；
- 需要什么输入上下文；
- 产出什么输出；
- 有哪些子模式、档位、枚举项；
- 默认值是什么，未知值如何降级；
- 失败或信息不足时如何 handoff。

Skill 不应写：

- 调用者必须是 CLI；
- 必须先跑某个 CLI 命令；
- 参数来自 topology；
- flow 会注入状态；
- hook 会兜底。

Skill 可以写：

- “调用方传入 `depth` 时使用传入值，否则默认 `L1`。”
- “调用方未提供 `${plans}` 覆盖时，默认使用 `docs/plans`。”
- “如果当前会话不可见所需工具，打印跳过原因并交回调用方。”

### AI / 调用方层：选择者

AI/调用方负责解释用户意图，并选择要使用的 skill。它可以是人、agent、hook、CLI 外层脚本或任何 harness。它的职责是：

- 根据任务选择 skill；
- 组织调用顺序；
- 传入路径覆盖、深度、可用性观察、外部源启用状态等上下文；
- 在输出中保留可审计的调用宣告；
- 在 skill handoff 后继续调度下一个能力。

AI/调用方可以借助 CLI，但不等于 CLI。CLI 只是它可选择使用的工具。

### CLI 层：确定性执行器

CLI 的职责是执行确定性工作：

- 读取 topology/config 数据；
- 校验结构；
- 渲染目录或图；
- 根据场景信号给出候选链路；
- 维护多跳状态；
- 运行 script 节点；
- 输出机器可读或人类可读状态。

CLI 不应承担：

- 维护某个 skill 的完整语义；
- 决定某个 skill 的枚举项是否合法；
- 替代 AI 做所有选择；
- 成为 skill 的强制入口。

CLI 可以读取 topology 中写的节点和参数，但那些数据来自 AI/用户维护，不是 CLI 内建知识。

### Topology 层：外侧配置数据

Topology 是外侧配置数据，用来表达“如何把能力包串起来”。它可以包含：

- 节点 ID；
- 节点 kind；
- 场景信号；
- 链路模板；
- 人批闸门；
- 传给节点的参数；
- 可选的脚本节点。

Topology 可以引用 skill，但不拥有 skill。新增 skill 时，应先让 skill 自己定义能力边界，再由外侧 topology 选择是否引用它。

## 路径策略

路径不再通过 `.kb-manifest.yaml` 配置。默认路径是约定，不是宿主配置机制。

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `${rules}` | `.` | 仓库根规则 |
| `${panel}` | `.` | 执行面板 |
| `${plans}` | `docs/plans` | 执行计划归档 |
| `${research}` | `docs/research` | 调研文档 |
| `${roadmap}` | `docs/roadmap` | 路线图 |
| `${guides}` | `docs/guides` | 指南文档 |
| `${skills}` | `skills-def` | Skill 源码 |
| `${memory}` | `kb-memory` | 项目教训目录 |

覆盖规则：

1. 调用方明确传入路径覆盖时，使用覆盖值。
2. 未传入时，使用 skill 文档内的默认值。
3. CLI 可以提供一个默认路径别名解析器，但它只是便捷工具，不是配置真相源。
4. 路径不存在时，报告缺失并按 skill 的降级规则继续或停止。

## 枚举与参数策略

枚举项和值域由 skill 自己维护。

示例：

- `kb-recall` 维护 `L0..L4`、`scan_decisions`、`ceremony`、`cascade`。
- 外部源 skill 维护自己的 `source_grade` 上限与 `research-first` 语义。
- `kb-curate` 维护 `scan / propose / execute` 与人批闸门。
- `kb-memory` 维护 `recall / capture / calibrate` 与校准默认值。

调用方可以传入选择结果，但不能改变枚举定义。传入未知值时，skill 应回退默认值并说明。

## 外部源策略

外部源 skill 是独立能力包。它们不依赖中心注册表。

每个外部源 skill 自己维护：

- 它是什么源；
- 默认是否启用；
- 需要什么工具；
- 工具不可见时如何跳过；
- 信源等级上限；
- 是否先查 `${research}` 沉淀；
- persist 规则。

调用方可以传入：

- 本轮是否启用；
- 当前会话可见工具观察；
- 已知目标库/仓库/page；
- 期望外部深度；
- 多源链路中的位置。

多源编排是调用方责任。CLI 可以按 topology 执行多源链，但这只是执行外侧配置。

## kb-routing 的位置

`kb-routing` 本质上也是一个 skill，而不是 CLI 的前置入口。它可以作为纯提示词路由协议存在：

- 判断当前意图；
- 打调用宣告；
- 分发到成员 skill；
- 处理 L0 短路；
- 描述再入与 handoff 规则。

`kb-routing` 不应要求自己必须调用 CLI。若调用方已经提供运行时目录或链路状态，`kb-routing` 可以参考；若没有，则按自身决策表分发。

CLI 驱动模式应写在 CLI 文档或附录中，而不是作为 `kb-routing` 的必需第一动作。

## CLI 驱动模式

CLI 驱动模式是一种增强运行方式：

1. AI/用户维护 topology。
2. CLI 读取 topology。
3. CLI 输出场景、链路、状态或执行脚本。
4. AI/调用方根据 CLI 输出调用 skill。
5. Skill 按自身规则执行。

这个模式的价值是确定性、可测试、可观察，但它不是 skill 的前置依赖。

## 迁移规则

后续收口按以下规则改文档：

| 旧说法 | 新说法 |
| --- | --- |
| `CLI/topology 注入参数` | `调用方传入参数` |
| `flow 注入可用性` | `调用方上下文提供可用性观察` |
| `运行 kb-cli chains 后再分发` | `如调用方提供运行时目录，可参考；否则按决策表分发` |
| `topology 是 skill 真相源` | `topology 是外侧配置数据` |
| `kb-resolve 解析 manifest` | `默认路径别名解析器` |
| `.kb-manifest.yaml` | 删除，不再作为当前机制 |

## 验收清单

当前真相源应满足：

- `SKILLS.md` 不要求 CLI/topology/flow 存在。
- `SKILLS.md` 中枚举项、默认值、降级规则由 skill 自己描述。
- `SKILLS.md` 中只出现“调用方 / 上下文 / 当前会话可见工具”，不出现“CLI 注入 / topology 参数 / flow 注入”。
- README 和 AGENTS 明确四层职责：Skill 能力包、AI/调用方选择者、CLI 执行器、topology 外侧配置数据。
- CLI 文档明确：CLI 执行 AI/用户维护的配置，不内建 skill 语义真相。
- `.kb-manifest.yaml` 不再作为当前机制出现。

## 与历史设计的关系

- `2026-07-04-routing-cli-runtime-skill-shell.md` 记录了“skill 薄壳 + CLI 运行时化”的上一阶段设计。该设计中“skill 第一动作跑 CLI”的口径，在本文之后应降级为“CLI 驱动模式的可选增强”。
- `2026-07-06-kb-node-engine.md` 记录了“通用 node 引擎”的探索。其“CLI = 编排器/大脑”的措辞，在本文之后应收敛为“CLI = 执行器；AI/调用方 = 选择者；topology = 外侧配置”。
- 历史文档保留为设计演进记录，不批量改写；当前边界以本文为准。
