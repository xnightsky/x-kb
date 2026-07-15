---
status: stable
date: 2026-07-15
scope: consume_nodes 形态（多跳纯 prompt 批量披露）落地的验收与测试报告
related:
  - ../design/2026-07-15-scenario-consume-form.md
  - ../architecture/cli-schema.md
---

# 实施报告：consume_nodes 形态（多跳纯 prompt 批量披露）

> `scenario --json` 对多跳链的 next_action 判据从「节点数（`length>=2`）」改为「有无 hook」：纯 prompt 无 hook 链改吐 `consume_nodes`（批量披露全部节点），含 script/gate/branches 才 `flow_start`。设计见 [scenario-consume-form](../design/2026-07-15-scenario-consume-form.md)，数据结构见 [cli-schema](../architecture/cli-schema.md)。
>
> 报告约定：本文从设计文档的「实施结果」小节拆出，独立落 `docs/report/`（一特性一报告，与设计/研究正交）。

## 验收标准

1. 单跳不变（prompt → `consume_node`、script → `run_node`）。
2. 多跳纯 prompt（无 script/gate/branches）→ `consume_nodes`，`nodes[]` 含全部节点的披露载荷。
3. 多跳含 hook（script/gate/enforce:hook/branches）→ 仍 `flow_start`。
4. 契约（`core/SKILLS.md`）与消费方文档（commands/internals）与代码一致；无 `flow_available` 冗余字段。
5. `pnpm run check` 通过（含 rebase 到 main 后的 cli-redirect / setup 全套）。
6. 真机消费方（consumer）拓扑上 `frontend-unit-test` 确定性吐 `consume_nodes`，含 019f6436 曾丢失的两节点。

## 2026-07-15 实施结果

| 验收面 | 结果 | 证据 |
| --- | --- | --- |
| 判据换成 `isFlowRequired`（script / gate / enforce:hook / branches） | 通过 | `cli/commands/kb-topology-scenarios.mjs`；`cli.test.mjs` 57b |
| 多跳纯 prompt → `consume_nodes` 批量披露全部节点 | 通过（TDD 红→绿） | `cli.test.mjs` 57b（fixture `HOOKFREE_MULTIPROMPT`） |
| 多跳含 script+gate 仍 `flow_start` | 通过（边界守护） | `cli.test.mjs` test 28 `doc-health-check`、test 57 `chained-a` |
| 契约 core 更新（批量 / 必全消费 / 仅 hook 才 flow / `consume_node` 四形状） | 通过（TDD 红→绿） | `skills.test.mjs`；`skills-data/core/SKILLS.md` |
| 全 `pnpm run check` | 通过 exit 0 | rebase 到 main（`ba762cc`）后含 cli-redirect / setup 全套 |
| 真机 consumer `frontend-unit-test` → `consume_nodes` | 通过（确定性 CLI E2E） | worktree CLI + `X_KB_DIR=consumer`：`nodes=[kb-recall, xbasalt-recall, business-fe-unittest, kb-plan]` |
| 落差修复（`consume_node` 补 ref/`kind:'?'`、commands 补 `run_node`、internals 单跳 split） | 通过 | `cli-schema.md`「落差」节标本次已对齐 |
| 真机模型消费（pi/cc 会不会真全消费 4 节点） | **未验** | 确定性 CLI 已验；弱模型行为未验 |

确定性层（CLI / 契约 / 文档 / 测试）全绿。**唯一未验 = 真机弱模型是否稳定全消费**——即 019f6436 那类漂移是否真被 `consume_nodes` 消掉（全节点摆进 `next_action`，比 flow 少了可跳过的 pump 关）。该验证此前卡在 Claude Code 的 `x-kb` PATH 解析到旧码；现 `KB_CLI_PATH` redirect（本轮 rebase 已合入 main）解锁，属下一步真机试跑，不影响本增量的确定性验收。

## 非目标（本增量不含）

- 不做 A/B 强制续跑力度（hook/adapter 层，另一增量；见 `docs/research/2026-07-15-forced-continuation-vs-reminding.md`）。
- 不做完整 `tracked` carrier（宿主探测 / `kb_ref` / tracked+flow → 台账 N1，另议）；但已**去掉 `consume_nodes` 的 inline 锁**（删「本轮一次性…全读完再答」），载体 inline/tracked 交 core 执行连续性阶梯自判——依据 `instruction-decay-reinjection.md`（S1：最小提示=减法）。
- 不锁死形态选择权归属（接口层 vs 消费侧，留最小 forward-compatible 默认）。
