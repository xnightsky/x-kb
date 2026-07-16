# TODO / 工作记录 — feat/recall-batch-carrier

> 运行态记录：真机验证发现 + 待办。正式测试报告见 `docs/report/`。

## 真机验证记录

### pi · N=1 · 2026-07-15（「前端单元测试要注意什么？」→ consumer-fe-unittest）

- **环境**：`KB_CLI_PATH=<worktree>` 重定向 + `pi -e <worktree>/extension` + consumer 拓扑；`resolved_path` 带 worktree 前缀，确认跑的是**新码**（非全局旧 main）。
- **结果**：`next_action = consume_nodes`，4 节点全给（不再 flow_start）。
- ✅ **赢**：019f6436 丢的 `xbasalt-recall` / `business-fe-unittest`（**内联 payload**）自动落进 JSON、被消费；consumer 测试规范（`npm run test:jest` 坑、`__tests__/` 收口）进了答案，`[by=consumer]`。
- ⚠️ **残留**：2 个 **path 节点**（`kb-recall` / `kb-plan`，resolved_path 型）只拿路径没 `read`（挑食，违「不得只挑子集」）；`xbasalt-recall` 的「跑 x-basalt」动作只看不做；仍猜动词（`x-kb run`、漏 `--json`）；无 `[kb-routing]` 审计行。
- **结论（N=1，方向性、非稳定率）**：**批量对内联 payload 有效、对 path 仍漏。**

### cc（Claude Code / sonnet）· N=1 · 2026-07-15

- **环境**：同 pi + `--plugin-dir <worktree>/extension` + `--add-dir /path/to/x-kb`；`resolved_path` worktree 前缀确认**新码**。
- **结果**：`consume_nodes`，**仅 3 个工具调用，干净利落**：
  1. `x-kb scenario frontend-unit-test --json`（**直奔正解，零猜动词**）
  2. `Read …/kb-recall/SKILLS.md` ✅
  3. `Read …/kb-plan/SKILLS.md` ✅
- ✅ **全消费**：2 个 path 节点都 `read`（**pi 跳过的**）、`business` 内联 payload 消费、**执行了 x-basalt 动作**（pi 没做）、**打了 `[kb-routing]` 审计行**、**零猜动词**。
- **结论**：前沿模型（sonnet）对 `consume_nodes` **完整照做**。

### 跨模型结论（各 N=1）

- `consume_nodes` 机制两宿主都通（新码经 worktree 前缀确认）。
- **019f6436 的漂移（丢 `xbasalt`+`business`）已修** —— 两模型都消费了这俩**内联 payload**。
- **前沿（cc/sonnet）**：全消费 + 审计行 + 零 fumble。**弱模型（pi）**：内联 payload 消费（核心修复），但 path 节点仍跳、无审计、猜动词 —— 残留弱模型漂移。
- 正好印证 deep-research：**弱模型漂移、需更多信号/强制；前沿模型更服从**。批量披露对**内联**普遍有效；**path 型**在弱模型上仍靠自觉。

## 待办

- [x] 出稳定率 ✅（隔离自动化实跑 pi/deepseek-v4-flash · N=5 → **2/5**）：consume **5/5**（批量披露铁稳）、routingHit 4/5、!verbFumble 3/5、**auditLine 2/5（最弱）**。→ 核心 consume 机制稳，拖稳定率的是 `[kb-routing]` 审计行注入力度（下一个该动的杠杆）。
- [ ] 设计取舍：path 节点是否 resolve 成内联以抗挑食（token 权衡）
- [ ] N1 `tracked` carrier / 渐进批量（宿主探测 + `kb_ref` + tracked+flow 共存）
- [ ] 定义「x-kb → x-basalt chat」明确触发流程：拓扑加召回节点（`script`/`run-node` 跑 `x-basalt chat --quiet`），让 `xbasalt-recall` 从「只看不做」变确定性执行，不靠模型猜动词
- [ ] 端到端验证 AI-call `x-basalt chat --quiet` / `--json` 只回摘要、隐藏 plan→act→observe 过程：x-basalt 层已确定性证实（`--quiet` → 0 过程行、stderr 空、纯答案，保留 no-recall/exhausted 限定）；缺 pi/agent 经 x-kb 触发这条链路的 e2e，确认吞进模型上下文的 tool 结果纯净（pi bash 合并 stdout+stderr，故必须靠 `--quiet` 而非 stderr 分流）
- [ ] 提交/合并决策：`feat/recall-batch-carrier` → main
