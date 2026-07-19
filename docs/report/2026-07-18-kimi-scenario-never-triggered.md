---
type: report
title: Kimi Code 中 x-kb 召回入口未触发：自然会话观察报告
description: 基于匿名化 Kimi Code 长会话，定位召回纪律已披露但未发生真实路由调用的断链，并区分时机发现与召回意图遗忘。
tags:
  - recall
  - kimi
  - case-study
status: observed
timestamp: 2026-07-19T00:17:07Z
sha256: 0dfd7b7713f7e0e4af5dc194713e048a7828920e4c69fc3aa40cd588510ca4c6
---
# Kimi Code 中 x-kb 召回入口未触发：自然会话观察报告

- 日期：2026-07-18
- 研究位置：召回纪律已披露、自然任务存在候选 knowledge decision point，但未发生首次 engage
- 宿主 / 模型：Kimi Code 0.26 级别 / k3
- 样本：1 个主会话；另有 1 个自然会话作弱对照
- 证据等级：O1 日志直接观察 + O2 源码和确定性测试
- 匿名化复核：2026-07-19 通过

## 摘要

主样本中，x-kb bootstrap 确实在首轮进入上下文，但会话全程没有发生真实的 x-kb 场景路由调用，也没有输出运行时 `[kb-routing]` 决策行。x-kb 入口 skill 同时存在于系统提示的 skill catalog 中，但没有被调用。

这组证据可以支持：

> 在该次 Kimi Code 功能调优会话中，“召回纪律与候选已披露”没有转化为“真实路由调用”。

它不能单独支持：

> 未调用必然由一次性消息下沉、触发措辞抽象或某个唯一机制导致。

后者仍是需要受控实验区分的竞争假设。

## 1. 样本边界

主会话是自然发生的 AI coding 长任务，不是预先设计的路由评测：

- 用户目标是调优既有交互功能；
- 会话包含大量代码探索、实现和验证；
- 未要求模型显式使用 x-kb；
- 分析时日志曾持续增长，因此保留多个快照；
- 最终主快照在会话停止增长后冻结。

为遵守仓库边界，本报告不保存原始会话 ID、用户路径、完整 prompt、原始 wire 或业务内容。

## 2. 冻结快照

| 指标 | 快照 A | 快照 B | 主快照 C |
| --- | ---: | ---: | ---: |
| wire 行数 | 1408 | 1668 | 1703 |
| `turn.prompt` | 4 | 6 | 6 |
| `turn.steer` | 3 | 4 | 4 |
| `llm.request` | 203 | 207 | 211 |
| `context.append_message` | 30 | 34 | 34 |
| 全部真实工具调用 | 未冻结 | 未冻结 | 248 |
| Bash 工具调用 | 未冻结 | 未冻结 | 115 |
| Skill 工具调用 | 未冻结 | 未冻结 | 1 |
| x-kb 路由类 CLI 调用 | 0 | 0 | 0 |
| bootstrap `hook_result` | 1 | 1 | 1 |

主快照的匿名摘要 SHA-256：

`77F8D93B70255B0DE84D1FDD46978AC8EA4FDA02DDD53129193F95C2E7DA57BE`

该哈希只用于确认本报告统计基于同一冻结输入；原始输入不进入仓库。

## 3. 直接观察

### O1-1：bootstrap 注入发生一次

日志中有 1 条 `origin.kind=hook_result`、`event=UserPromptSubmit` 的上下文消息。它包含 x-kb core 说明和当前场景菜单。

这证明“披露”发生，不证明模型选择或消费了场景。

### O1-2：真实 x-kb 路由调用为 0

统计从结构化 `tool.call` 事件提取 Bash 命令，仅识别以下路由入口：

- `x-kb scenarios`；
- `x-kb scenario`；
- `x-kb attention`；
- `x-kb flow`；
- `x-kb skills`；
- 等价的 `kb-cli.mjs` 子命令。

主快照 115 次 Bash 调用中，上述真实路由调用为 0。bootstrap 正文里出现的命令模板没有计入。

### O1-3：x-kb 入口 skill 未调用

主快照有 1 次真实 Skill 工具调用，目标是另一项代码文档 skill；没有 x-kb Skill 调用。

### O1-4：未观察到运行时路由决策行

没有模型生成的：

```text
**[kb-routing]** execution=...
```

bootstrap 模板中的示例行不算运行时决策。

### O1-5：没有压缩证据

已观察到的消息计数持续增长，没有回落。结合该样本的大上下文配置，没有证据表明 bootstrap 被物理驱逐。

这只能排除“已观察到的上下文压缩”，不能量化旧消息的注意力权重。

## 4. 源码与确定性测试事实

### O2-1：Kimi bootstrap 设计为一会话一次

`extension/kimi/kb-kimi-hook.mjs` 的 `handleUserPromptSubmit`：

1. 用会话键读取临时状态；
2. 若 `bootstrapped` 已标记则静默；
3. 首次尝试读取 core 与场景菜单；
4. 有正文时写 stdout，由 Kimi 包装为 hook result；
5. 即使 CLI 不可用，也把该会话标为“已尝试”，不在后续轮次重探。

### O2-2：确定性测试只验证机制，不验证模型采用

`tests/kimi-hook.test.mjs` 已覆盖：

- 首轮输出 bootstrap；
- 同会话第二轮静默；
- core 失败退化为 menu；
- CLI 缺失时留白；
- `SessionStart` 留白；
- PreToolUse flow gate。

这些测试证明 adapter 契约符合设计，不能证明模型会调用 x-kb。

### O2-3：skill catalog 是另一条披露面

冻结样本的系统提示包含 x-kb 入口 skill，Skill 工具也带有“匹配时必须调用”的约束。因此一次性 bootstrap 下沉不能解释全部现象：入口 skill 仍在系统层可见，但也没有被调用。

这进一步把问题收窄到“披露之后、真实调用之前”，仍不能从日志区分发现、匹配和服从三个内部步骤。

## 5. 控制链定位

| 控制状态 | 结果 | 证据 |
| --- | --- | --- |
| 初次披露 | 成功 | bootstrap 1 次；skill catalog 存在 |
| recall opportunity | 自然任务中存在候选机会，但没有预标注 ground truth | 任务需要进入仓库、理解实现并修改行为 |
| 首次 engage | 未发生 | x-kb 路由调用 0 |
| `armed` | 按现有控制语义不会开启 | 没有检测到首次 KB 同步 |
| debt 累加 | 不适用 | `armed=false` 时计数器休眠 |
| resync | 不适用 | 没有“上次同步”基准 |
| reset/re-arm | 不适用 | 从未进入 armed 状态 |

因此本案例最精确的定位是：

> 断点发生在“披露”与“首次 engage”之间，导致 armed 后的知识陈旧控制链没有启动。

这个现象与两类解释都相容：模型没有发现召回时机；或者模型没有在未来决策点继续执行“判断是否召回”的延迟意图。也不能仅凭现有日志排除“已判断但未匹配”或“已匹配但未服从”。

## 6. 竞争假设

| 假设 | 支持线索 | 反方或缺口 | 所需实验 |
| --- | --- | --- | --- |
| H1 入口描述过于抽象 | 任务是直接功能调优，x-kb 描述以 knowledge need 为中心 | N=1；没有改写描述的对照 | 固定任务 A/B 描述 |
| H2 一次性 bootstrap 后续下沉 | 注入仅 1 次，后续消息很多 | 首轮同样没有路由；skill catalog 未下沉 | 首轮/后续轮分别注入 |
| H3 `role=user` 载体权威不足 | hook result 进入对话历史 | 没有其他 role 的 Kimi 对照 | 同正文不同角色 A/B |
| H4 缺少每轮元纪律 | 没有常驻“每次先判断路由”的专门约束 | 根规则或其他 skill 可能已有类似纪律 | 加/不加元纪律 A/B |
| H5 其他工作流抢占 | 实际调用了另一项代码文档 skill | 不代表 x-kb 被识别后主动放弃 | 控制 skill catalog |
| H6 模型遵从波动 | MUST-call 没转化为调用 | 没有重复采样 | 同条件至少 3–5 次 |

## 7. 弱对照会话

另一自然会话同样没有运行时 `[kb-routing]` 决策。会话中出现少量 x-kb CLI 使用，但用途是把 CLI 当普通开发工具验证，而不是从场景菜单进入路由。

它说明“零路由”不是只在一个日志文件中出现，但两次自然会话仍不足以称为系统性概率结论：

- 任务类型不同；
- 会话起始状态不同；
- 是否注入 bootstrap 不同；
- 没有控制模型与候选 skill 的竞争关系。

## 8. 与“召回意图遗忘”的关系

现有 resync 机制有意在首次 KB 路由后才 arm：没有同步基准，就没有知识陈旧意义上的相对漂移。这个设计能避免纯机械会话被无意义提醒，但也意味着它无法修复首次路由前的“召回意图未续持”：

```text
bootstrap 披露
    → 首次 engage 未发生
    → armed=false
    → debt 不累加
    → L1/L2 永不触发
```

因此后续研究必须拆成三组：

1. **时机发现实验**：模型能否把边界变化、证据不足或形成结论识别为知识决策点。
2. **召回意图实验**：先确认纪律已披露，插入受控干扰，再在未来决策点观察是否重新执行召回判断。
3. **知识陈旧实验**：先强制完成一次同步并确认 armed，再注入受控变化，测 debt、L1/L2 和 reset/re-arm。

三组实验不能共用一个“召回率”，否则会把“没看出时机”“没想起要判断”和“召回后没更新”混成同一个失败。

研究框架见[召回时机与遗忘专题](../research/recall/README.md)。

## 9. 修复方向改写为实验

现阶段不直接宣布“应该改哪个机制”，而是按最小变量顺序验证：

1. 只改 x-kb skill 描述：抽象知识词 vs 具体动作词。
2. 固定同一未来线索，只改变中间干扰长度，测召回意图的延迟退化。
3. 比较无提醒、始终提醒和决策点附近选择性短提醒。
4. 固定正文，只比较可用的消息角色或载体。
5. 描述与选择性 re-nudge 做 2×2 实验，检查“建立意图”和“续持意图”是否正交。

每个条件至少重复 3 次，同时记录误触发负例、token 和延迟。若调用率上升但误触发或噪声明显增加，不能判定为改进。

## 10. 结论

### 已验证

- 主样本的 bootstrap 披露发生 1 次；
- x-kb 入口 skill 在系统提示 catalog 中；
- 真实 x-kb 路由调用为 0；
- 运行时 `[kb-routing]` 决策行为 0；
- adapter 的“一会话一次”行为与源码、确定性测试一致；
- 没有观察到上下文压缩。

### 未验证

- 模型是否没有发现 x-kb；
- 模型是否发现但没有判定 match；
- 模型是否判定 match 但未服从；
- bootstrap 位置、消息角色、skill 描述和元纪律各自的因果贡献；
- 不同 recall opportunity、模型和宿主上的时机识别率；
- 召回纪律随延迟与干扰增加的意图执行退化曲线；
- armed 后的知识陈旧与 resync 恢复率。

### 剩余风险

- N=1 主样本容易把任务特性误写成宿主特性；
- 自然日志能看到行为，不能读取模型内部判断；
- 扩大触发描述可能提升调用率，也可能制造高误触发；
- 每轮 re-nudge 可能改善最近性，同时增加 token 和指令噪声；
- 如果只优化触发、不测消费与采用，可能得到“调用更多但任务没有更好”的假胜利。

## 附录：匿名复现口径

调用方自行提供本地日志路径：

```powershell
$wire = '<session-log>'
$rows = Get-Content -LiteralPath $wire | ForEach-Object { $_ | ConvertFrom-Json }

$calls = @($rows | Where-Object {
  $_.type -eq 'context.append_loop_event' -and $_.event.type -eq 'tool.call'
})
$bash = @($calls | Where-Object { $_.event.name -eq 'Bash' })
$skill = @($calls | Where-Object { $_.event.name -eq 'Skill' })

[pscustomobject]@{
  Lines = $rows.Count
  TurnPrompt = @($rows | Where-Object type -eq 'turn.prompt').Count
  LlmRequest = @($rows | Where-Object type -eq 'llm.request').Count
  ToolCalls = $calls.Count
  BashCalls = $bash.Count
  SkillCalls = $skill.Count
}
```

真实 x-kb 调用必须从 `$bash.event.args.command` 解析；不要对整份日志直接搜索 `x-kb scenario`，因为 system prompt 和 bootstrap 模板会产生假阳性。
