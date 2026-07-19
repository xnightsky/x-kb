# Codex 与尚未提供 x-kb adapter 的宿主接入

本页面向 x-kb **尚未提供原生 adapter** 的 AI coding 宿主。Codex 当前属于这一类，但要准确区分：

- **Codex 宿主已有载体**：`AGENTS.md`、skills、用户级/项目级 lifecycle hooks、插件随包 hooks；
- **x-kb 尚未交付 Codex adapter**：目前不会自动执行动态 bootstrap、flow-gate、staleness 或 nudge；
- **当前可用接入**：x-kb CLI + Codex 持久规则或用户首次提示。

“未适配”描述的是 x-kb 的交付状态，不是断言 Codex 没有 hooks。

## Codex 当前如何召回

| 层 | 载体 | 当前作用 | 边界 |
| --- | --- | --- | --- |
| 稳定披露 | 全局、仓库和目录级 `AGENTS.md` / `AGENTS.override.md` | 让 Codex 在会话开始时知道何时进入 x-kb | 指令链每次启动构建一次，长会话中仍可能下沉 |
| 主动召回 | 模型或用户直接运行 `x-kb` CLI | 取得当前场景、core 与唯一 `next_action` | 依赖模型在知识决策点想起并执行 |
| 动态再注入 | Codex `SessionStart`、`UserPromptSubmit`、`PreToolUse`、`PostToolUse`、`Stop`、compact hooks | 宿主能力可覆盖 bootstrap、gate、短提醒 | x-kb adapter 尚未实现，不计入当前能力 |

Codex hook 的 model-visible 输出有大小限制，项目 hook 还受项目信任和 hook trust 约束；transcript 格式也不是稳定接口。因此在 x-kb adapter 完成真测前，不建议用户自行复制 Claude hook 并把它当成官方等价接入。

具体事件映射与未实现边界见[注入契约](../../../architecture/injection-contract.md)。

## 前置条件

先完成公共 [`setup.md`](../setup.md)：

1. `x-kb --help` 可运行；
2. 目标仓已有运行时 `.kb-topology.yaml`；
3. `x-kb validate` 通过；
4. `x-kb enable` 已开启路由总闸。

## 推荐：写入 Codex 项目规则

把以下最小规则加入已接入仓库根目录的 `AGENTS.md`：

```markdown
## x-kb 路由

接到新任务、进入新边界或形成结论前，先运行 `x-kb scenarios`：
- 命令不存在、报拓扑未接入或输出为空：静默跳过；
- 有输出：运行 `x-kb skills get core`，按语义选择场景，执行
  `x-kb scenario <id> --json`，再原样消费返回的 `next_action`。
```

项目规则只影响该仓库，团队成员也能看到接入约定，因此比全局规则更适合默认使用。

Codex 启动时从全局范围开始，再从项目根走到当前目录；每级优先选择 `AGENTS.override.md`，否则选择 `AGENTS.md`。修改规则后需要新开一次 Codex 会话，让它重建指令链。

## 可选：全局规则

若个人环境中的大多数仓库都接入了 x-kb，可把同一段规则放在 `~/.codex/AGENTS.md`。必须保留“未接入或场景为空时静默跳过”，否则全局规则会在无 x-kb 的仓库制造噪声。

若同时存在 `~/.codex/AGENTS.override.md`，Codex 会优先使用 override，而不是同级 `AGENTS.md`。排查规则未生效时先检查这一点。

## 临时：每会话手动首次注入

不希望写持久规则时，在新会话首条消息中发送：

```markdown
本会话使用 x-kb 做仓库知识路由。接到新任务、进入新边界或形成结论前，
先运行 `x-kb scenarios`；有场景时再运行 `x-kb skills get core`，
选择一个场景并执行 `x-kb scenario <id> --json` 返回的 `next_action`。
命令不存在、拓扑未接入或场景为空时静默继续当前任务。
```

这只能保证首次披露，不能保证未来知识决策点一定召回；用户仍可在关键时刻直接要求“先走 x-kb”作为保底。

## 不同阶段的主动链路

下表描述的是 Codex 模型或用户根据任务上下文做的**主动判断**，不是 hook 自动识别能力；当前 x-kb 没有 Codex adapter，也没有目标变化、模块边界或不确定性 classifier。

| 时机 | Codex 当前动作 |
| --- | --- |
| 新任务 / 新阶段 | `x-kb scenarios` → `x-kb skills get core` → 选择 scenario |
| 进入新目录或模块边界 | 重新判断是否需要 `boundary-sense` 或仓内召回场景 |
| 出现不确定事实、首次失败或要写结论 | 选择对应调研、根因、风险、阶段总结场景 |
| flow 已启动 | 原样执行 dispatch，直到 flow 明确完成、修订或中止 |
| 怀疑有路由债或停滞 | 主动运行 `x-kb attention --json` |
| 长上下文继续工作 | 当前没有自动 staleness；需要模型或用户再次触发 |

完整主动调用：

```bash
x-kb scenarios
x-kb skills get core
x-kb scenario <id> --json
# 原样执行 next_action；若进入 flow，继续执行每次 dispatch 给出的命令
```

## 其他尚未适配宿主

将同一最小规则写入该宿主**官方支持**的全局或项目持久指令入口。不同产品的文件名、优先级和加载时机不同，本仓不维护未适配宿主的专属路径。

若宿主没有持久指令入口，就使用每会话手动注入。即使宿主自身支持 hooks，在 x-kb 提供并验证专用 adapter 前，也只把它记为“宿主潜在能力”，不能记为 x-kb 当前功能。

## 验证

1. 在目标仓运行 `x-kb validate`，应通过；
2. 运行 `x-kb enable` 后执行 `x-kb scenarios`，应输出候选场景；
3. 新开 Codex 会话，让它说明当前加载的 x-kb 规则来自哪个 `AGENTS*.md`；
4. 给出一个明确的知识决策点，确认 Codex 在关键行动前运行 scenario 并消费 `next_action`；
5. 运行 `x-kb disable` 后再测试，场景为空时应静默继续。

Codex 指令加载与 hook 能力以 OpenAI 官方的 [AGENTS.md 指南](https://developers.openai.com/codex/guides/agents-md)和 [Hooks 文档](https://developers.openai.com/codex/hooks)为准。
