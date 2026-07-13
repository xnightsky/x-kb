---
name: core
description: 怎么用 kb-cli——动词全集 / 路由消费模型 / skills-def 约定
---

# 怎么用 kb-cli

`kb-cli`（`node cli/kb-cli.mjs <动词>`）是确定性拓扑编排 CLI。分工哲学：**AI 做语义选择，CLI 只做确定性计算**——CLI 不替你判断「该走哪个 skill」，只把拓扑投影成确定结果。

## 动词全集

| 动词 | 作用 | 写 `.kb-topology.yaml` |
|---|---|---|
| `validate [--json]` | 拓扑 schema + 结构约束校验 | 否 |
| `flow <start\|next\|amend\|...>` | 多跳链路状态机（多实例 `--as/--on`） | 是（flow 状态） |
| `chains [--status] [--json]` | 路由目录（链谱/成员/活跃实例） | 否 |
| `chain <add\|edit\|rm>` | 配置链谱模板 → 自动 validate | **是** |
| `node <add\|edit\|rm>` | 配置节点模板 → 自动 validate | **是** |
| `scenarios [--json]` | 场景菜单（仅 id+label，省 token，供 hook 注入） | 否 |
| `scenario <id> [--json] [--print]` | 单场景定位 → 吐编排链（每节点标 kind/披露·执行） | 否 |
| `run-node <id>` | 执行 **script 类** 节点（跑 shell、记 gate 凭据） | 否 |
| `attention [--json]` | hook 载荷决策：空闲→菜单 / 僵住→催办 / gate 未过→提示 | 否 |
| `enable` / `disable` | 开/关 KB 路由总闸（`cli.enable`） | **是** |
| `trace-on` / `trace-off` | 开/关召回 trace（`cli.trace.enable`；召回追加 JSONL，区分 hook/manual） | **是** |
| `skills <list\|get <topic>>` | 本自说明书召回（怎么用 kb-cli） | 否 |

> 写 `.kb-topology.yaml` 的动词都走统一安全写，非 git 托管时覆盖前自动备份——详见 `kb-cli skills get topology`。

## 路由消费模型（kb-* 领域 skill 怎么被用）

- `kb-cli skills` 召回的是**「怎么用 CLI」**，与 `skills-def/skills/` 下的 kb-* 领域 prompt skill（`kb-plan`/`kb-recall`/…）**无关**。
- kb-* 领域 skill 经 **路由** 消费：任何涉及仓库知识的操作默认先经 `kb-routing` 调度（路由判断 + 触发链路宣告 + 分发），再落到具体成员 skill。
- 编排链里 `[prompt · 披露]` 的节点，正文按约定在 **`skills-def/skills/<id>/SKILLS.md`**——`scenario <id>` 披露节点 id，AI 据 id 直接读该路径正文并照做。
- `[script · 执行]` 的节点由 `run-node <id>` 跑。

## 典型入口

- 看当前该做什么（hook/人工）：`kb-cli attention` → 空闲吐场景菜单。
- 选定场景看编排链：`kb-cli scenario <id>`。
- 改拓扑：`kb-cli chain|node <add|edit|rm>` 或 `kb-cli enable|disable`（都自带校验/备份）。
- 不确定 CLI 怎么用：`kb-cli skills list` / `kb-cli skills get core`。
- 消费方首次接入（装 extension、开总闸、enable→场景召回）：见教程 `docs/guide/cli/setup.md`。
