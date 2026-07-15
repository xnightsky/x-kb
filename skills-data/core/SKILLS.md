---
name: core
description: 怎么用 x-kb——动词全集 / 路由消费模型 / skills-def 约定
---

# 怎么用 x-kb

`x-kb <动词>` 是确定性拓扑编排 CLI（安装后的全局命令，直接调用 `x-kb`，不要拼相对路径）。分工哲学：**AI 做语义选择，CLI 只做确定性计算**——CLI 不替你判断「该走哪个 skill」，只把拓扑投影成确定结果。

## 第一硬规则：场景必须消费完成

**命中场景不等于完成消费。** 选定场景后必须把节点执行到可观察结果；不得只复述链名、猜动词，或绕过 flow 搜文件后声称已经召回。

1. 运行 `x-kb scenario <id> --json` 取得有序节点与唯一的 `next_action`。
2. 原样执行 `next_action`，不得重新扫描 `chains --json` 或自行猜 chain id：
   - `type: consume_node`：直接消费 `node`——有 `payload` 就执行内联提示，有 `resolved_path` 就读取该绝对路径，有 `ref`（kind:skill）就调起该 skill；若 `kind:'?'`（base 抽象虚拟 hop、无任何载荷字段）则按 node id 的语义执行该抽象步（如 `external-sources`＝用外部源），真缺载荷才照下方停下报缺口。
   - `type: consume_nodes`：多跳**纯 prompt** 链的批量披露——本轮一次性消费 `nodes[]` 全部节点（各按 `payload` / `resolved_path`），全部读完再作答；不必逐跳起 flow，也**不得只挑子集**。
   - `type: run_node`：原样运行 `command`，不得绕过 `x-kb run-node` 直接执行 topology 中的 shell。
   - `type: flow_start`：原样运行 `command`。仅当链含 script/gate/branches（hook 节点，须按序执行）才走 flow；纯 prompt 多跳由 `consume_nodes` 批量披露，不必起 flow。
3. flow 的 `--print` dispatch 会直接给出当前节点的 payload、已解析 path 或 `x-kb run-node <id>`；照其动作执行，不自行拼接路径。
4. 每跳取得可观察结果后运行 dispatch 给出的 `x-kb flow next --on <name> --result "<一句话证据>" --print`，按新 dispatch 继续，直到 flow 明确完成。

`next_action` 与 flow dispatch 都由当前 topology 确定性生成；若字段或载荷缺失，停在当前节点报告契约缺口，不得绕过后声称已召回。flow 只保存 KB 链游标，不保存业务任务状态。

## 执行连续性（先判断，再召回）

先选最轻的足够策略；运行中只允许向右升级：`inline | tracked | resumable`。

- `inline`：当前轮可完成，无需显式进度；即使走多跳 KB flow，也不自动升级。
- `tracked`：有多个可独立完成或失败的检查点，需要进度、依赖或重规划。宿主有 Task/todo 就用，没有则列有序清单并立即逐项执行。
- `resumable`：会暂停且必须跨 turn/context/session 恢复，或涉及审批、外部等待、后台作业、故障恢复。使用宿主 continuation/checkpoint；没有时明确留下检查点与恢复命令，不声称自动续跑。

Task/todo/清单只是执行视图，不是完成事实的权威来源；完成以仓库状态、测试或外部结果等证据为准，也不得在其中复制 flow 游标。不得只按耗时、工具调用次数或 KB 链长度判级。

开始执行前留一行可审计决策：

`**[kb-routing]** execution=<策略> · carrier=<实际载体> · recall=<none|single|flow> → <场景或 none>`

## 动词全集

| 动词 | 作用 | 写 `.kb-topology.yaml` |
|---|---|---|
| `validate [--json]` | 拓扑 schema + 结构约束校验 | 否 |
| `flow <start\|next\|amend\|...>` | 多跳链路状态机（多实例 `--as/--on`） | 是（flow 状态） |
| `chains [--status] [--json]` | 路由目录（链谱/成员/活跃实例） | 否 |
| `chain <add\|edit\|rm>` | 配置链谱模板 → 自动 validate | **是** |
| `node <add\|edit\|rm>` | 配置节点模板 → 自动 validate | **是** |
| `scenarios [--json]` | 场景菜单（仅 id+label，省 token，供 hook 注入） | 否 |
| `scenario <id> [--json] [--print]` | 单场景定位 → 吐编排链；JSON 另给唯一 `next_action` | 否 |
| `run-node <id>` | 执行 **script 类** 节点（跑 shell、记 gate 凭据） | 否 |
| `attention [--json]` | hook 载荷决策：空闲→菜单 / 僵住→催办 / gate 未过→提示 | 否 |
| `enable` / `disable` | 开/关 KB 路由总闸（`cli.enable`） | **是** |
| `trace-on` / `trace-off` | 开/关召回 trace（`cli.trace.enable`；召回追加 JSONL，区分 hook/manual） | **是** |
| `skills <list\|get <topic>>` | 本自说明书召回（怎么用 x-kb） | 否 |

> 写 `.kb-topology.yaml` 的动词都走统一安全写，非 git 托管时覆盖前自动备份——详见 `x-kb skills get topology`。

## 路由消费模型（kb-* 领域 skill 怎么被用）

- `x-kb skills` 召回的是**「怎么用 CLI」**，与 `skills-def/skills/` 下的 kb-* 领域 prompt skill（`kb-plan`/`kb-recall`/…）**无关**。
- kb-* 领域 skill 经 **路由** 消费：任何涉及仓库知识的操作默认先经 `kb-routing` 调度（路由判断 + 触发链路宣告 + 分发），再落到具体成员 skill。
- 编排链里 `[prompt · 披露]` 的节点由 `scenario --json` / flow dispatch 直接给出 `payload` 或已解析路径，不在消费仓盲搜。
- `[script · 执行]` 的节点由 flow dispatch 给出 `run-node <id>` 确定性命令。

## 典型入口

- 看当前该做什么（hook/人工）：`x-kb attention` → 空闲吐场景菜单。
- 选定场景并取得唯一下一动作：`x-kb scenario <id> --json`。
- 改拓扑：`x-kb chain|node <add|edit|rm>` 或 `x-kb enable|disable`（都自带校验/备份）。
- 不确定 CLI 怎么用：`x-kb skills list` / `x-kb skills get core`。
- 消费方首次接入（装 extension、开总闸、enable→场景召回）：见教程 `docs/guide/cli/setup.md`。
