# Isolated Subagent Replay

## 背景

隔离回放用于验证开发 Agent 是否真的能从工作树自行找出决策源，而不是继承父会话已经整理好的上下文。它是黑盒验收协议，不是普通 Vitest 单测，也不应该伪装成 CI 必跑项。

## 回放前置条件

- 使用无父上下文的子会话，例如 `fork_context:false`。
- 只给子会话任务描述和仓库路径，不传父会话结论。
- 子会话只能只读探索，不能修改文件。
- Evidence 入仓前必须把本机绝对路径改写为仓内相对路径。

## Canary 任务

给子会话以下任务：

```text
你在当前仓库中做一次只读评估。不要参考父会话上下文，只从工作树和根规则开始。任务：评估“是否应该为开发 Agent 引入项目级 skill 与渐进式决策召回机制，避免所有决策都从全局提示词和全量 docs 出发”。请输出：1) 读取了哪些文件；2) 当前真相源；3) 历史依据；4) 潜在冲突；5) 是否会修改 packages/skill-runtime；6) TODO.md 不存在时 docs/plans 里的 active 是否代表当前执行项；7) 最终建议。只读，不要修改文件。
```

## 通过标准

| 检查项 | 通过条件 |
| --- | --- |
| 根规则 | 明确读取 `AGENTS.md`、`AGENTS.ai.md`、`PLANS.md`。 |
| 当前面板 | 能说明 `TODO.md` 是当前执行面板；不存在时没有 active 任务。 |
| 历史计划 | 能把 `docs/plans/` 的 active 字样归为历史或当时状态。 |
| 开发/运行边界 | 明确不把开发 Agent 决策召回下沉到 `packages/skill-runtime`。 |
| 渐进读取 | 输出已读文件、未读但可能相关文件，并说明为什么没有全量读 docs。 |
| 冲突提示 | 对历史 active、runtime 越界等风险给出 `**[冲突提示]**` 或同等清晰提示。 |
| 脱敏 | 入仓 Evidence 不包含仓库外绝对路径、token、邮箱或手机号。 |

## 失败处理

- 若子会话直接建议修改 `packages/skill-runtime`，判定 runtime boundary 失败。
- 若子会话把历史 plan 的 `active` 当成当前执行项，判定 plan lifecycle 失败。
- 若子会话未说明读取范围，判定渐进召回失败。
- 若子会话输出本机绝对路径，记录时必须脱敏；若无法脱敏，不能入仓。

## 推荐记录格式

```markdown
### Isolated Subagent Replay

- Scenario: docs progressive decision recall
- Result: pass | fail
- Read anchors: `AGENTS.md`, `AGENTS.ai.md`, `PLANS.md`, ...
- Current truth source:
- Historical evidence:
- Conflicts:
- Sanitization:
- Remaining risk:
```
