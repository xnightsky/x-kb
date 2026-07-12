---
status: implemented
date: 2026-07-10
---

> **2026-07-10 落地**：base+example 分层、六段合并、展开后校验、对账真相源切 base、生成物真相源切 base（`kb-cli render` 无参默认渲染 base）。`extends` 已扩展为支持 `str | list[str]`（多 base 从左到右折叠合并，后者覆盖前者）。
>
> **⚠ 历史存档（2026-07-12 标注）**：本文 `chains`（`hops` 整体替换）合并样例以撰写时形态为准——编排层已经 **machines-only cutover** 切换为 `cli.flow.machines`/`states`（statechart，不兼容旧格式），`extends` 合并相应改为 `machines` 按 id upsert。末态见 `2026-07-12-nonlinear-orchestration-graph-native-flows.md`。

# Topology `extends` yaml 继承机制 设计

> 设计真相源：调研 [`../research/routing-topology-dynamization.md`](../research/routing-topology-dynamization.md)（ESLint extends / GH Actions reusable / Claude Code settings 三家先例 + 三种合并语义 + 治理锁）。本文把该调研落成 x-kb 同 repo 的 base+派生分层实现规格。

## 目标与动机

启用 topology 的 `extends` yaml 继承：把生产真相源抽到 **base**，派生文件靠继承只写差异，消除 `.kb-topology.example.yaml` 单文件复杂度（**616 行 → 约 40 行**）。

- 动机 = **消单文件复杂度**（同 repo base + 演示分层），**不是** per-repo 跨仓复用。调研 line 126 曾建议 extends 等真实第二 repo 驱动；此处动机不同（简化），风险更低（同 repo、无跨仓抽象）。

## 文件结构

| 文件 | 角色 | 内容 |
|---|---|---|
| `.kb-topology.base.yaml`（新·生产真相源） | 基础，被继承 | 现 example 的**全部生产内容**：9 个 kb-* skill 节点 + edges + 13 chains + l0_short_circuit + 13 生产 scenarios + human_gates |
| `.kb-topology.example.yaml`（瘦身） | 派生·演示样板 | `extends: .kb-topology.base.yaml` + 仅演示（doc-review/health-check/fragment-recall 节点 + doc-health-check/fragment-consume 场景） |
| `.kb-topology.yaml`（运行时实体·gitignored） | 派生·可选 | 消费方 `extends: .kb-topology.base.yaml` + 本地覆写/扩展 |

## `extends` 语法

- 顶层键：`extends: <相对路径>` 或 `extends: [<路径1>, <路径2>, …]`（均相对**本文件所在目录**解析）。
- **单 base**（字符串）或**多 base**（字符串数组）：多 base 按数组顺序从左到右折叠合并（后者覆盖前者，合并语义同下表），最后派生文件本身覆盖全部 base。空数组视作无 `extends`。
- 链式继承允许（base 亦可 `extends`）；**深度上限 5**（学 GH Actions 防无限继承，超限报错）。
- 自引用 / 环：检测到即报错。环检测按继承路径分支隔离——多 base 共享同一祖先（diamond）合法，不误判为环。

## 合并语义（`base ⊕ derived`，派生方向为覆盖端）

必须逐段显式定义（调研核验结论：嵌套合并语义无跨工具标准，必须自己写死）：

| 段 | 合并键 | 同键行为 | 新键 | 锁 |
|---|---|---|---|---|
| `nodes` | `id` | 数组字段(`entry_signals`/`sub_modes`)去重**追加**；标量字段(`kind`/`ref`/`responsibility`/`io`/`constraint_dimension`/`payload`/`path`/`run`/`gate`/`enforce`)派生**覆盖** | 追加 | — |
| `edges` | `from`+`to`+`kind` | `payload_fields` 去重追加 | 追加 | — |
| `chains` | `id` | `hops` 派生**整体替换**（顺序敏感，不逐元素合并）；其余字段覆盖 | 追加 | — |
| `l0_short_circuit` | `id` | `signals` 去重追加；`detection`/`label` 覆盖 | 追加 | — |
| `scenarios` | `id` | 派生**整体覆盖** | 追加（base 在前、派生在后，保持顺序=匹配优先级） | — |
| `human_gates` | `skill`+`stage` | `overridable:false` 的项被派生覆盖 → **报错**（治理锁）；`overridable:true` 或缺省则覆盖 | 追加 | ✋ |

- 标量 vs 数组的区分是显式的（上表列全），不靠类型猜测。
- 顶层 `version`：base 与派生须一致，不一致报错。

## schema / 校验时机

- 展开点：`loadTopology` 的 `parseYaml` 之后、`validateTopologySchema` 之前。
- `REQUIRED_TOP_LEVEL_KEYS`（7 段）与 `MEMBER_IDS`（9 skill）在**展开后**校验——派生文件本身只需 `extends` + 自己的增量，无需满足强制段。
- 无 `extends` 的文件（如 base 本身、旧式完整文件）走原路径，行为不变（向后兼容）。

## 对账真相源变更

`kb-check-topology.mjs` 的对账真相源从 `.kb-topology.example.yaml` 改为 **`.kb-topology.base.yaml`**——README / SKILL 镜像的 9 skill、13 scenario、链谱都在 base；example 的演示节点/场景**不参与** README 对账（它们是"如何扩展"的样板，非生产真相）。

## 影响面

- `cli/lib/kb-topology.mjs`：新增 `expandExtends` + `mergeTopology`；`loadTopology` 接线。
- `cli/kb-check-topology.mjs`：对账真相源指向 base。
- `.kb-topology.base.yaml`（迁入）+ `.kb-topology.example.yaml`（瘦成 extends+演示）。
- `tests/topology.test.mjs`（节点数断言）、`tests/cli.test.mjs`（fixture 展开后等价）。
- README 镜像 / mermaid 生成物（对账源变 base 后须同步）。

## 非目标

- 多 base 数组继承、per-repo 跨仓继承、运行时热重载。
- 改动 schema 的 6 段结构本身（extends 是**分层**不是**融合**——base 仍保全部段，派生靠继承简化）。

## 验收锚点

- `parseTopology('.kb-topology.example.yaml')` 展开后与"旧 616 行完整文件"节点/场景/链谱**集合等价**（迁移无损）。
- `overridable:false` 的 human_gate 被派生覆盖 → 展开报错。
- 深度 >5 或环 → 报错。
- `pnpm run check` 全绿（含对账真相源切到 base 后的镜像一致）。
