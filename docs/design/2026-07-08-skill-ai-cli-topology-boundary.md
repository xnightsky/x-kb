---
title: Skill / CLI / Hooks / Topology 职责边界 —— 独立使用与渐进增强
date: 2026-07-08
status: active
---

> 本文是 2026-07 职责瘦身后的架构边界文档，用来统一 README、AGENTS、SKILLS、CLI 文档的口径。
> 旧设计中出现的 `.kb-manifest.yaml`、skill 调 CLI、CLI/topology 作为 skill 语义真相源等说法，均应按本文边界重新解释或迁移。
>
> **2026-07-11 修订**：头条叙事从「四角色所有权」改为「独立使用 + 渐进增强」，补三张架构图（渐进增强三态 / 依赖方向 / opaque-id 防火墙）。原因：所有权叙事读起来像一条四段流水线，反而暗示耦合；真正防漂移的心智模型是「各自能独立跑、增强是可选叠加」。本次修订取代纯散文版，四角色所有权降级为后文细节。

## 一句话

**skills 和 CLI 是两条能各自独立使用的轨；hooks 是架在 CLI 上的可选增强。**

三者渐进叠加、互不强依赖：只用 skills 得**最小能力**（纯提示词，AI 自主路由）；只用 CLI 得**确定性执行**（读配置、校验、渲染、状态机）；CLI 接上 hooks 再得**自动化增强**（把 CLI 输出自动注入对话）。skill 不知道 CLI/hook/topology 存在，CLI 不认识任何具体 skill——它们只通过一层**外侧配置数据（topology）**间接相遇，谁也不焊死谁。

## 渐进增强三态

每一态都能独立成立，右边是在左边之上叠加的**可选**增强，不是前置依赖：

```
   最小能力              确定性执行              自动化增强
  ┌──────────┐         ┌──────────┐          ┌──────────────┐
  │  skills  │         │   CLI    │          │  CLI + hooks │
  │  独立    │         │  独立    │          │              │
  ├──────────┤   +CLI  ├──────────┤  +hooks  ├──────────────┤
  │纯 Markdown│  ─────▶ │读配置/校验│  ──────▶ │SessionStart/ │
  │人/AI 读、 │         │渲染/状态机│          │PostToolUse   │
  │自主路由   │         │跑 script │          │自动注入对话   │
  └──────────┘         └──────────┘          └──────────────┘
   不需要 CLI            不需要 skills           不需要 skills
```

- **skills 独立**：一族纯 Markdown 能力包，人或 AI 直接读、自主选择与路由，零运行时依赖。没有 CLI、没有 hook，skills 照样是一套完整可用的知识协议。
- **CLI 独立**：确定性执行器，读外侧 topology 配置、校验结构、渲染目录、推进多跳状态机、跑 script 节点。它不需要任何 skill 存在也能跑（校验一份 topology、渲染一张图，与装没装 skill 无关）。
- **CLI + hooks**：hooks 是把 CLI 输出送进对话的投递层（SessionStart/PostToolUse 调 CLI 动词、注入结果）。它增强的是 CLI 的**触达方式**，不改变 CLI 的能力边界，更不引入对 skill 的依赖。

## 独立性与依赖方向

这是本文最该记住的一张图。依赖箭头**只能朝下**，上面的每一层都能脱离下面单独跑：

```
     skills              hooks
       │                   │  调 CLI 动词
   (0 出边：              ▼
    不依赖任何人)         CLI
                           │  读取
                           ▼
                       topology
                      (外侧配置数据)
```

**三条不变量（违反即耦合）：**

1. **没有任何箭头指向 skills。** skills 是被 AI/调用方**选择**的，不是被谁**依赖**的。「选择」发生在调用方的判断里，不在任何代码的依赖里。
2. **CLI 只依赖 topology 数据，绝不依赖 skills。** CLI 读 topology 里的节点 id 与参数，但那是外侧配置，不是 CLI 内建知识。CLI 校验的是**结构**（kind 枚举、无环、跳数、闸门位置），不是**某个具体 skill 必须存在**。
3. **hooks 依赖 CLI；CLI 不知道 hooks 存在。** 增强层可以知道被增强对象，反之不行。CLI 的任何行为都不得因为「是否被 hook 驱动」而改变。

## opaque-id 防火墙

skill 的名字（`kb-recall`/`kb-plan`/`kb-routing`…）是**配置数据**，只准活在 topology YAML 里。CLI 读到它们时，只当作**不透明字符串**搬运，永不理解其语义：

```
┌─ topology YAML（配置数据）──────────────────┐
│  nodes: kb-recall / kb-plan / kb-routing …  │  ← skill 名字只准活在这里
└───────────────────┬─────────────────────────┘
                    │ CLI 读入，当作不透明字符串，原样 forward
                    ▼
┌─ CLI 代码 .mjs ─────────────────────────────┐
│  ✗ 不得出现 'kb-recall' 等字面量/枚举/路径   │  ←═══ 防火墙
│  ✓ 只搬运 opaque id，永不理解其语义          │
└─────────────────────────────────────────────┘
```

**判据一句话**：topology YAML 里出现 skill 名 = 合法（那是配置的地盘）；CLI `.mjs` 源码里出现 skill 名字面量、枚举或路径 = **击穿防火墙**。

> 现存代码与本判据的差距，以及把 CLI 收敛到防火墙内的步骤，见改造计划 [`docs/plans/2026-07-11-cli-skill-decoupling.md`](../plans/2026-07-11-cli-skill-decoupling.md)。本 spec 只定边界，不列具体反例。

## 四层职责（细节）

> 换个角度看同一件事：**谁拥有什么**。这张所有权分解是上面独立性模型的静态切片，用来落到每一层的具体职责——但记忆锚点是上面的「独立 + 渐进增强」，不是这张表。

**Skill 是能力包，AI/调用方是选择者，CLI 是执行器，topology 是外侧配置数据。**

1. **Skill owns capability**：每个 skill 自己维护能力说明、输入/输出、默认路径、枚举项、默认值、合法值、降级规则和 handoff。
2. **AI owns selection**：AI/调用方负责判断当前任务该用哪个 skill、按什么顺序用、传入什么等级或上下文。
3. **CLI owns execution**：CLI 是确定性执行器，负责解析外侧配置、渲染目录、推进状态机、运行脚本、校验结构。CLI 不内建 skill 语义真相。
4. **Topology owns wiring data**：topology 是 AI/用户维护的外侧配置数据，用来描述节点、链路、场景信号和参数。它可以引用 skill，但不定义 skill 的内部语义。
5. **No manifest runtime config**：不再使用 `.kb-manifest.yaml` 承载路径、policy 或外部源注册表。路径使用默认约定；覆盖来自调用上下文。

### Skill 层：能力包

Skill 是可被发现、阅读和执行的能力包。它的职责是说清楚：这个能力解决什么问题；什么时候用、什么时候不用；需要什么输入上下文；产出什么输出；有哪些子模式/档位/枚举项；默认值是什么、未知值如何降级；失败或信息不足时如何 handoff。

Skill **不应写**：调用者必须是 CLI；必须先跑某个 CLI 命令；参数来自 topology；flow 会注入状态；hook 会兜底。

Skill **可以写**：

- “调用方传入 `depth` 时使用传入值，否则默认 `L1`。”
- “调用方未提供 `${plans}` 覆盖时，默认使用 `docs/plans`。”
- “如果当前会话不可见所需工具，打印跳过原因并交回调用方。”

### AI / 调用方层：选择者

AI/调用方负责解释用户意图并选择要使用的 skill。它可以是人、agent、hook、CLI 外层脚本或任何 harness。职责：根据任务选择 skill；组织调用顺序；传入路径覆盖、深度、可用性观察、外部源启用状态等上下文；在输出中保留可审计的调用宣告；在 skill handoff 后继续调度下一个能力。

AI/调用方可以借助 CLI，但不等于 CLI。CLI 只是它可选择使用的工具。

### CLI 层：确定性执行器

CLI 的职责是执行确定性工作：读取 topology/config 数据；校验结构；渲染目录或图；根据场景信号给出候选链路；维护多跳状态；运行 script 节点；输出机器可读或人类可读状态。

CLI **不应承担**：维护某个 skill 的完整语义；决定某个 skill 的枚举项是否合法；替代 AI 做所有选择；成为 skill 的强制入口。

CLI 可以读取 topology 中写的节点和参数，但那些数据来自 AI/用户维护，不是 CLI 内建知识。

### Topology 层：外侧配置数据

Topology 是外侧配置数据，用来表达「如何把能力包串起来」。它可以包含：节点 ID；节点 kind；场景信号；链路模板；人批闸门；传给节点的参数；可选的脚本节点。

Topology 可以引用 skill，但不拥有 skill。新增 skill 时，应先让 skill 自己定义能力边界，再由外侧 topology 选择是否引用它。

## 反模式与推荐口径

以下口径应逐步删除或迁移：

- 在 `SKILLS.md` 中写“运行 `kb-cli ...` 后再继续”。
- 在 `SKILLS.md` 中写“由 CLI/topology/flow 注入某策略”。
- 在 skill 文档中把 topology 叫作本 skill 的真相源。
- 让 CLI 文档或**代码**看起来像“CLI 天然知道有哪些 skill”。
- 让 topology 承担某个 skill 的枚举项、默认值或合法值定义。
- 重新引入 `.kb-manifest.yaml`、`.kb-ext-config.yaml`、`.kb-paths.yaml` 这类宿主级中心化配置来保存 skill 内部语义。

推荐口径：

- “调用方可传入覆盖值；未传入时使用本 skill 默认值。”
- “可用性由调用方上下文或当前会话可见工具判断。”
- “未知枚举值回退默认值，并在输出中说明。”
- “CLI 可根据 topology 执行链路，但 topology 是外侧配置数据。”

## kb-routing 的位置

`kb-routing` 本质上也是一个 skill，而不是 CLI 的前置入口——它是「skills 独立」这条轨上的一员，正是独立性的正例。它可以作为纯提示词路由协议存在：判断当前意图；打调用宣告；分发到成员 skill；处理 L0 短路；描述再入与 handoff 规则。

`kb-routing` 不应要求自己必须调用 CLI。若调用方已经提供运行时目录或链路状态，`kb-routing` 可以参考；若没有，则按自身决策表分发。

> **2026-07 收口**：一行「调用宣告」此前在每个成员 skill 里各留一份最小副本（2026-06-07 D13，理由是「skill 注入孤立性：直通/调度路径看不到 kb-routing 正文」）。现已收口——机制本体归 `kb-routing`「宣告机制」段，入口义务归 cli 侧 `x-kb` doorbell（宿主直装恒可见，补上孤立性缺口）；**成员 skill 不再各自维护宣告段**。

反过来，**CLI 也不应认识 `kb-routing`**：它不是 CLI 的一个成员节点、不是任何场景的强制 `route_to` 目的地、更不是 CLI 输出该冠的名义前缀。CLI 驱动模式应写在 CLI 文档或附录中，而不是作为 `kb-routing` 的必需第一动作。

## CLI 驱动模式

CLI 驱动模式是「CLI + hooks」增强态的运行方式，是一种**可选增强**，不是 skill 的前置依赖：

1. AI/用户维护 topology。
2. CLI 读取 topology。
3. CLI 输出场景、链路、状态或执行脚本。
4. AI/调用方根据 CLI 输出调用 skill。
5. Skill 按自身规则执行。

这个模式的价值是确定性、可测试、可观察。去掉它，skills 仍能独立路由，CLI 仍能独立校验/渲染——这正是渐进增强的含义。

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

枚举项和值域由 skill 自己维护：

- `kb-recall` 维护 `L0..L4`、`scan_decisions`、`ceremony`、`cascade`。
- 外部源 skill 维护自己的 `source_grade` 上限与 `research-first` 语义。
- `kb-curate` 维护 `scan / propose / execute` 与人批闸门。
- `kb-memory` 维护 `recall / capture / calibrate` 与校准默认值。

调用方可以传入选择结果，但不能改变枚举定义。传入未知值时，skill 应回退默认值并说明。

## 外部源策略

外部源 skill 是独立能力包，不依赖中心注册表。每个外部源 skill 自己维护：它是什么源；默认是否启用；需要什么工具；工具不可见时如何跳过；信源等级上限；是否先查 `${research}` 沉淀；persist 规则。

调用方可以传入：本轮是否启用；当前会话可见工具观察；已知目标库/仓库/page；期望外部深度；多源链路中的位置。

多源编排是调用方责任。CLI 可以按 topology 执行多源链，但这只是执行外侧配置。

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

**文档口径**（本 spec 直接约束）：

- `SKILLS.md` 不要求 CLI/topology/flow 存在。
- `SKILLS.md` 中枚举项、默认值、降级规则由 skill 自己描述。
- `SKILLS.md` 中只出现“调用方 / 上下文 / 当前会话可见工具”，不出现“CLI 注入 / topology 参数 / flow 注入”。
- README 和 AGENTS 明确：skills 独立、CLI 独立、hooks 是 CLI 的可选增强；四层职责为其静态切片。
- CLI 文档明确：CLI 执行 AI/用户维护的配置，不内建 skill 语义真相。
- `.kb-manifest.yaml` 不再作为当前机制出现。

**代码合规**（本 spec 定目标，落地与静态守卫见改造计划）：

- CLI `.mjs` 源码不出现任何 skill 名字面量、枚举或路径（opaque-id 防火墙）。
- CLI 校验只针对结构（kind 枚举、无环、跳数、闸门），不断言某个具体 skill 必须存在。
- 缺成员 / 缺目录时优雅降级（warn + skip），不硬失败。
- 补一条静态检查（如 `check:boundary`），扫描 CLI 源码是否出现 skill 字面量，让边界从此自己说话、不再靠人反复口头强调。
- 具体收敛步骤与验证见改造计划 [`docs/plans/2026-07-11-cli-skill-decoupling.md`](../plans/2026-07-11-cli-skill-decoupling.md)。

## 与历史设计的关系

- `2026-07-04-routing-cli-runtime-skill-shell.md` 记录了“skill 薄壳 + CLI 运行时化”的上一阶段设计。该设计中“skill 第一动作跑 CLI”的口径，在本文之后应降级为“CLI 驱动模式的可选增强”。
- `2026-07-06-kb-node-engine.md` 记录了“通用 node 引擎”的探索。其“CLI = 编排器/大脑”的措辞，在本文之后应收敛为“CLI = 执行器；AI/调用方 = 选择者；topology = 外侧配置”。
- 本次 2026-07-11 修订取代本文早先的纯散文版：叙事以「独立 + 渐进增强」为头条，四角色所有权降为细节，新增三张架构图。
- 历史文档保留为设计演进记录，不批量改写；当前边界以本文为准。
