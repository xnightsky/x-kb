---
status: approved
date: 2026-07-12
---

# cli.enable 总闸 + per-scenario enable + slash 开关（设计）

## 一句话
给编排层加一个**总 kill-switch `cli.enable`**（默认 true）与**每场景 `enable`**（默认 true）；`cli.enable: false` 时**第一次 session 输入就不再召回场景**（hook/attention 零注入）——用它证明「这套路由规划对下游没有任何影响」。配一对 slash 命令（Claude 先落）在运行时切换。

## 核心语义
- **`cli.enable`（顶层，可选布尔，absent=true）**：KB 路由总闸。`false` 时**召回/菜单面全静默**；纯工具/维护面（validate / render / flow / chain·node 配置）**照常可用**（关了 KB 也能修拓扑）。
  - **主战场 = `attention` hook 入口**：`false` 时 attention **输出为空**（human 无输出；json `{"mode":"disabled"}`）→ 第一次 session 输入零场景召回。这是本特性的核心价值。
- **`scenario.enable`（每场景，可选布尔，absent=true）**：`false` 的场景从**菜单 / 目录 l0 / attention / scenario 定位全线剔除**（等于该场景不存在），不影响其它场景。

## 判据 helper（`cli/lib/kb-topology.mjs` 导出）
- `isKbEnabled(topology)` → `topology?.cli?.enable !== false`
- `getEnabledScenarios(topology)` → `(topology?.cli?.scenarios ?? []).filter((s) => s.enable !== false)`

## 消费方门控
| 消费方 | `cli.enable=false` | per-scenario `enable=false` |
|---|---|---|
| `attention`（hook 入口） | 顶层短路：输出空 / `{"mode":"disabled"}`，退出 0 | menu 模式用 getEnabledScenarios 过滤 |
| `scenarios` 菜单 | 输出空（human 无行；json `[]`） | 过滤（连同既有短路型过滤） |
| `scenario <id>` 定位 | 视为不可用（未找到/`{ok:false, disabled:true}`） | 该场景不在候选 → 未找到 |
| `chains` 目录 | l0/场景部分为空；machines/nodes 结构面仍显示 | l0 过滤该场景 |
| validate/render/flow/chain·node | **不受影响**（工具/维护面） | — |

## 校验（schema，`validateTopologySchema`）
- `cli.enable` 若存在须为布尔 → 否则 `cli.enable 必须是布尔`。
- 每 `scenario.enable` 若存在须为布尔 → 否则 `cli.scenarios.<id> enable 必须是布尔`。
- 默认省略即启用，向后兼容（现有无 enable 字段的数据行为不变）。

## slash 开关
- **新 CLI 动词 `x-kb enable` / `x-kb disable`**（`cli/commands/kb-topology-toggle.mjs`，`runToggleCli`）：用 `yaml.parseDocument` 把 `cli.enable: true/false` 写进**运行时 `.kb-topology.yaml`**（topologyPath；base 提交真相源不动），落盘前 `validateTopologySchema` 自检，打印确认。`kb-cli.mjs` 加 `enable`/`disable` 分发。
- **Claude slash**：`.claude/commands/kb-on.md` + `kb-off.md`——各自跑 `node cli/kb-cli.mjs enable` / `disable` 并回报当前态。
- **pi slash**：机制不同，本期不做（留 follow-up）。

## example.yaml 演示
`cli:` 段顶层加 `enable: true`（显式演示总闸字段）；把一个演示场景（`fragment-consume`）标 `enable: false`，展示单场景关停。

## 向后兼容 / 范围外
- 所有 enable 字段可选，省略=启用；现有 base/example/测试数据不加字段行为逐字不变。
- pi slash、attention 关停时对「进行中 flow 实例」的处理细化（当前：disabled 直接静默，不再 nudge/gate）留观察。

## 测试
schema（enable 布尔正/负例）· helper（isKbEnabled 默认/false、getEnabledScenarios 过滤）· attention（disabled→空、enabled+场景禁用→菜单剔除）· scenarios（gate+过滤）· chains（l0 过滤）· enable/disable 动词 round-trip（写运行时文件→cli.enable 翻转→validate 过）。
