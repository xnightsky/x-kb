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
| 真机模型消费（pi/cc 会不会真全消费 4 节点） | 已验（N=1×2，方向性） | cc(sonnet) 全消费、pi(弱) 部分；worktree `resolved_path` 前缀证明跑的是新码。详见下方 + `TODO.md` |

确定性层（CLI / 契约 / 文档 / 测试）全绿。**真机模型消费已验（各 N=1，方向性、非稳定率）**——经 `KB_CLI_PATH` redirect 让两宿主的模型都命中 worktree 新码（`resolved_path` 带 `…/feat-recall-batch-carrier/…` 前缀为证）：

- **019f6436 的漂移已修**：它丢的 `xbasalt-recall` + `business-fe-unittest` 是内联 payload，批量披露后两模型都消费了，consumer 测试规范（`test:jest` 坑、`@api` mock、`__tests__/` 收口）进了答案。
- **cc（sonnet）完整照做**：`x-kb scenario … --json` → `Read` 两个 path 节点（`kb-recall` / `kb-plan`）→ 执行 `x-basalt` 动作 → 打 `[kb-routing]` 审计行，零猜动词（仅 3 个工具调用）。
- **pi（弱）部分照做**：内联 payload 消费（核心修复到位），但 path 节点只拿路径没 `read`、无审计行、猜动词（`x-kb run`）——残留弱模型漂移，与 `docs/research/2026-07-15-forced-continuation-vs-reminding.md`「弱模型需更多信号」一致。

即：批量披露对**内联**普遍有效、对 **path** 型在弱模型上仍漏（后续可议 path→内联，代价 token）。验证明细见 `TODO.md`。

## 非目标（本增量不含）

- 不做 A/B 强制续跑力度（hook/adapter 层，另一增量；见 `docs/research/2026-07-15-forced-continuation-vs-reminding.md`）。
- 不做完整 `tracked` carrier（宿主探测 / `kb_ref` / tracked+flow → 台账 N1，另议）；但已**去掉 `consume_nodes` 的 inline 锁**（删「本轮一次性…全读完再答」），载体 inline/tracked 交 core 执行连续性阶梯自判——依据 `instruction-decay-reinjection.md`（S1：最小提示=减法）。
- 不锁死形态选择权归属（接口层 vs 消费侧，留最小 forward-compatible 默认）。
