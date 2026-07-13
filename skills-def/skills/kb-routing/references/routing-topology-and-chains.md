# kb-routing 拓扑 · kb-flow 操作 · 参考链谱（按需加载附录）

> 本文是 `skills-def/skills/kb-routing/SKILLS.md` 的**按需加载附录**：三层任务拓扑 + kb-flow 多跳操作 + 5 条通用链谱。
> 2026-06-25（issue #7 ④「KB 减脂」）从 routing 常驻正文移出——routing 正文保留**决策表 + L0 短路 + 一行宣告规则**即可完成路由；排链 / 再入 / 多跳 / 维护环需要细节时来读这里。
> 这些多为「KB 如何编排自己」的元文档，对单次路由判断边际帮助小，故不常驻、按需加载。

## 拓扑 · 宏观：任务生命周期嵌入（KB 是可再入调度面，不是前置关卡）

> **生成视图**：[`generated-topology-macro.mmd.md`](generated-topology-macro.mmd.md) — 由外侧 `topology.yaml` 经 `node cli/kb-cli.mjs render` 单向导出，勿手改。

**再入环铁律**：先走 KB → 走业务 → 再走 KB 是常态而非例外。任一业务步骤中 Agent 发现信息不足，即构成一次再入信号（成员的 Agent-Initiated Retrieval 条款是本环的成员侧表述）；每次再入照常宣告，链路宣告可口头追加（`链路追加：… → kb-recall(再入·信号"实现中发现接口语义不明")`）。

## 拓扑 · 中观：入口多级决策树（一级意图 → 二级目标 → 三级档位）

> **生成视图**：[`generated-topology-meso.mmd.md`](generated-topology-meso.mmd.md)

三级档位是软约束，默认值在各 skill 内维护，也可由调用方上下文或 topology 场景参数携带。

## 拓扑 · 微观：router 分发扇出 + 人批闸门

> **生成视图**：[`generated-topology-micro.mmd.md`](generated-topology-micro.mmd.md)

边类型：──► 分发（router → 各成员）· ✋ = 人批闸门（与调用方式无关，始终生效）。跨成员协作边（`cli.flow.graph` 的 handoff/linkage）已于 L2 下线——成员间流转由命名链（chains/machines）表达，micro 图只留分发扇出与闸门。

## 多跳链流转：kb-flow（确定性载体，治"只点第一跳"）

CLI 驱动模式下，多跳链的流转可不靠 AI 记：调用方排出链后可交 **kb-cli flow** 脚本驱动——脚本持有链路状态（落 OS 临时目录、按会话隔离、TTL 自然淘汰，`kb-cli flow list` 可看断链）。使用 `--print`（**steer 模式**）时，每跳返回一段**反向提示（instructions-as-data）**：`[kb-flow▸AI] 请把下面这段原样打印 + 执行下一步`；打印内容、下一跳 dispatch、续 pump 指令**全由脚本 author**，AI 只 relay + pump → 零漂移、每跳 self-perpetuating。不带 `--print` 时只吐干净状态块（查看/调试用）。

| 命令 | 作用 |
| --- | --- |
| `kb-cli flow start --chain <id> --as <名> --print` | 排链播种（≥2 跳；单跳/L0 不起 flow），打印首跳 dispatch |
| `kb-cli flow start --chain <id> --as <名>` | 从 `topology.yaml` 链谱实例化（干净状态块） |
| `kb-cli flow next --on <名> [--result "<一句话>"]` | 记上一跳结果→标 done→推进；末跳完成清状态 |
| `kb-cli flow amend --on <名> "<new-remaining>"` | 动态改余链（再入环的脚本表述：下一个是谁随结果变） |
| `kb-cli flow list` / `status --on <名>` / `abort --on <名>` | 列全部活跃实例（`▸` 标本会话）/ 重打印当前态 / 中止清状态 |

**诚实的地板**：markdown-skill 世界无外部 runtime，pump 仍需 AI 自己发起——kb-flow 把 goodwill 压到「pump 一下脚本」的理论最小，并非消除。设计依据/杀死条件见 `skills-def/kb/docs/plans/2026-06-13-kb-flow-dynamic-workflow.md`（仓库内文档，非本 skill 包内）。

## 嵌套场景链谱（参考链库 · 通用业务范式）

> 这是给 AI 的**参考谱**，不是强制流程：AI 可按自己的思路简化或改道（留白原则），但简化的前提是看过完整谱，且宣告随行。每条链都体现「KB→业务→KB→业务」嵌套——KB 不是前菜，固定业务动作（读源码/写实现/跑验证/修缺陷）应嵌在 KB 流程里循环穿插。
> 场景全部是**通用范式**（动作类型层），不点名具体工件；图例：`◆业务` =非 KB 业务动作 · `↩` =再入 routing · `⏭/⛔` =源跳过/禁用 · `✋` =人批闸门
>
> **链谱 hop 序列（生成物）**：[`generated-chains.mmd.md`](generated-chains.mmd.md) — 完整叙事分支见各链原文注释；线性 hop 真相源为 `topology.yaml` `cli.flow.machines`（statechart 线性 machine：`initial` + `states` 单 `next` 链，`resolveChainTemplate` 取其线性路径）。

**链谱 1 · 接入第三方依赖/上游能力**（`third-party-integration`）

**链谱 2 · 缺陷治理（从用户反馈到收口）**（`defect-remediation`）

**链谱 3 · 技术选型嵌套 spike**（comparison 全谱 · `tech-selection-spike`）

**链谱 4 · KB 维护环**（doctor↔curate 全闸门 · `kb-maintenance-loop`）

**链谱 5 · 大型重构/改造（多轮拍板型）**（`large-refactor`）
