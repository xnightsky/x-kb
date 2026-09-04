---
status: completed（实现后被 design 2026-07-04 收编为 CLI 内部库）
---

# kb-flow：动态链路 workflow（脚本返回反向提示 + AI pump）

- 状态：active
- 日期：2026-06-13
- 来源：用户指出现状致命弱点「kb-routing 喊出 `A→B→C(预计)` 但实际只点了第一个节点就断」——链路是一次性预测、无持久载体、无续跳规则。先调研验证「脚本返回下一步指令+打印、AI 反复 pump」是否靠谱（判定靠谱），再落地。
- 调研留痕：本轮 kb-websearch（OpenAI Agents SDK dynamic-instructions / LangGraph Command goto+update / 2026 确定性骨架共识 / 反方：无 orchestrator 拥有控制流则多步不可靠）+ 内部 `harness-patterns.md` 场景2(handoff/Command)、场景3(instructions-as-data)。

## 背景与病灶

`harness-patterns.md` 把 harness 返回值分三力度：弱(事实)→中(决策/handoff)→强(指令/编排)。现状 kb-routing 的 workflow 编排停在**「中力度的最弱载体」**：Handoff 表是散文、靠 AI 读表执行，链路只是一行「A→B→C(预计)」的一次性预测。dispatch A 之后链路**没有持久载体、没有续跳规则**——于是死在第一跳。「只点第一个节点」不是机制弱，是**链路状态根本没被存住**。

业界对照（本轮实证）一致指向同一答案：**确定性骨架 + 智能只撒在节点 + 控制权每个节点完成后回到骨架**（2026 编排共识）；落地范式 = OpenAI Agents SDK「函数返回 prompt」的 dynamic-instructions、LangGraph `Command(goto+update)`。反方实证：*没有 orchestrator 用确定性状态机拥有控制流，LLM 多步工作流就不可靠*——这条同时证实「软 scaffold（靠 AI 记 task）太弱」。

## 不可消除的地板（诚实记录）

所有业界实例里，是**确定性 runtime 拥有循环、由它调那个返回 prompt 的函数**——模型永远不用「记得调」。本仓是 markdown-skill 世界、**没有 runtime，AI 就是循环**，所以每一次 pump 只能 AI 自己发起。这就是「AI 不干你有什么办法」的**不可消除地板**——要消除只能引入外部 loop owner（orchestrator / 常驻 hook = 要避开的强耦合）。

本方案 = **不引入外部循环前提下能拿到的最强形态**：把 goodwill 从「记住整套协议 + 维护状态」压到「pump 一下脚本」（理论最小），打印由脚本给（零漂移）、状态落文件（断链可见）。

## Decision Log（2026-06-13）

| # | 决策 | 依据 |
| --- | --- | --- |
| DF1 | **驱动模型 = 脚本返回「下一步 + 该打印什么」、AI 反复 pump**；否决「软 scaffold（task 自驱）」——后者仍靠 AI 记，AI 不干即崩 | 用户两次点破软 scaffold 的 goodwill 地板；业界 instructions-as-data + Command + 确定性骨架共识 |
| DF2 | **kb-flow = dumb executor，kb-routing = brain**。kb-routing 仍负责「意图→排出链」，kb-flow 只负责「驱动这条链 + 打印 + 记状态」。关注点分离 | kb-routing 是零读取 brain；executor 不夺权 |
| DF3 | **kb-flow 输出 = 反向提示（instructions-as-data）**：脚本 authoring「请把下面这段原样打印给用户 + 执行下一步」，AI 只 relay + 执行、不自行组织措辞 → 零漂移。**由 `--print` 显式触发（steer 模式，kb-routing 驱动时带）；默认只吐干净状态块**（驱动与查看/调试分离） | 用户「直接让他反向提示 AI 打印」+「反向提示只有 --print 才触发」；OpenAI dynamic-instructions「函数返回 prompt」本仓落地 |
| DF4 | **每次输出 self-perpetuating**：非终态输出末尾恒带「完成后运行 `kb-flow next`」——把地板压到最小（AI 只需照着 pump） | 地板最小化 |
| DF5 | **状态落 OS 临时目录 `<tmpdir>/kb-flow/<会话键>.json`**：按会话隔离(multi-state，键=`CLAUDE_CODE_SESSION_ID`，非 CC 宿主回退 default)、**不进 repo**(运行态非源、并发会话不撞)、超 24h 未动**惰性自然淘汰** + OS temp 周期清理兜底；正常完成/abort 即时删。可观测（`kb-flow status` 看「卡在 B」）。测试 seam：`KB_FLOW_STATE`(单文件)/`KB_FLOW_DIR`(基目录) | ephemeral-state.md 方案3+方案5(temp + TTL 惰性淘汰)；用户：按会话存、别放 repo、自然淘汰 |
| DF6 | **范围 v1 = KB 族路由链**（recall/websearch/plan/ext-*/curate/doctor）。kb-flow 核心写成 **chain-agnostic**，通用 workflow 骨架留作后续，不投机扩 | YAGNI；痛点就在 KB 链；防过度工程化 |
| DF7 | **可选 Stop-hook 仅做「你有半截链路没跑完」提醒**：纯附加、可降级、**不 load-bearing** → 仍不绑死 CC。phase-2 | 观测增强而非依赖；保持可移植 |
| DF8 | **member-exit 强化（每个成员出结论后调 kb-flow next）= phase-2 可选**；v1 靠 kb-routing 播种 + 反向提示 self-perpetuating 即可 | 先验证最小形态，避免一上来改 5 个成员 |

## 机制

### CLI：`node skills-def/kb/helper/kb-flow.mjs <cmd>`

| 命令 | 作用 | 输出（反向提示） |
| --- | --- | --- |
| `start "<chain>"` | 排链播种：解析链(≥2 跳，否则拒绝「单跳无需 flow」)，写状态 cursor=0，首节点 current | 启动块 + dispatch 首跳 + 「完成后 `kb-flow next --result ...`」 |
| `next [--result "<一句话>"]` | 记录当前节点结果、标 done、游标 +1；新节点标 current；末跳则完成并删状态 | 流转块(✓done/→current/pending) + dispatch 下一跳 + self-perpetuating；末跳输出「链路结束」 |
| `amend "<new-remaining>"` | **动态**：用新链替换 cursor 起的余节点（保留已 done），首个新节点标 current | 修订块 + dispatch 新首跳 |
| `status` | 只读重打印当前链路态（恢复/观测用） | 当前块；无活跃链路则明说 |
| `abort` | 删状态 | 「链路已中止」 |

- **chain 语法**：逗号分隔节点，`node:arg` 或 `node`。如 `"recall:L3,websearch:E2,plan"`。`node→skill` 映射：recall→kb-recall、websearch→kb-websearch、plan→kb-plan、deepwiki→kb-ext-deepwiki、context7→kb-ext-context7、notion→kb-ext-notion、curate→kb-curate、doctor→kb-doctor；未知 node 回退 `kb-<node>`（链由 kb-routing 作者控制，不硬失败）。
- **--result 即动态信号**：上一节点的 result 被记录并作为下一跳的「因:」展示（next 依赖上一跳结果的可读体现）；要真正改「下一个是谁」用 `amend`。
- **状态文件**：`<os.tmpdir>/kb-flow/<会话键>.json`（会话键 = `CLAUDE_CODE_SESSION_ID`，回退 `default`；seam：`KB_FLOW_STATE` 单文件 / `KB_FLOW_DIR` 基目录）。每次调用惰性 prune 超 24h 未动的旧会话文件。结构：`{ chain: [{node,arg,status,result}], cursor }`，状态体无时间戳（确定性；淘汰按文件 mtime）。

### 输出形态（反向提示，DF3）

每次输出是一段**给 AI 的指令**，包裹「请原样打印的状态块」+「下一步动作」。示意（`next --result "缺外部"`）：

```
[kb-flow▸AI] 请将下面 --- 之间的内容原样打印给用户，然后执行「下一步」。
---
**[kb-flow]** 流转 1→2 · recall 完成
┌─ kb-flow ───────────────────────────
│ ✓ recall:L3      done   「缺外部」
│ → websearch:E2   DISPATCH  (2/3 · 因:recall 标记缺外部源)
│   plan           pending
└────────────────────────────────────
---
下一步：调起 kb-websearch(E2)；出结论后运行
  node skills-def/kb/helper/kb-flow.mjs next --result "<一句话>"
```

## 执行步骤

- [ ] F1 TDD：`skills-def/kb/tests/flow.test.mjs`（先红）——start/next/amend/status/abort + 单跳拒绝 + self-perpetuating 指令存在性 + 末跳清状态，经 `KB_FLOW_STATE` 临时文件隔离，execSync 跑 CLI 断言 stdout + 状态文件。
- [ ] F2 实现 `skills-def/kb/helper/kb-flow.mjs` 到全绿：仿 kb-resolve.mjs（ESM+shebang+@file/@behavior JSDoc）；导出纯函数 parseChain/reduce/render 便于测；CLI 薄壳。
- [ ] F3 接线 kb-routing SKILL.md：决策表第7条复合/多跳链，从「打印 A→B→C(预计)」改为产出 `kb-flow start "..."`；单跳/L0 不走 flow；强提示词机制段加「kb-flow 反向提示=流转协议本体」。
- [ ] F4 wiring：package.json 加 `flow` / `test:flow` 并纳入 `check`；`.gitignore` 加 `.kb-flow.state.json`；加 1 个 routing fixture 断言多跳意图→产出 kb-flow start。
- [ ] F5 Verify 全绿 + 列 diff 等用户过目（不提交）。

## Verify

- `pnpm --filter @skill/kb test:flow` 全绿。
- `pnpm --filter @skill/kb check`（consistency/routing/policy）不回归。
- 手测 `start→next→amend→status→abort` 眼检反向提示与 print 块；状态落 `<tmpdir>/kb-flow/`、不进 repo（`git status` 不显）；多会话隔离 + 超 TTL 文件惰性淘汰（test:flow 用例 9/10 看护）。

## 杀死条件 / 回退

- 若 behavior replay 实测「多跳续跳遵从率」没比现状（软提示）显著提升 → 说明地板就是地板，kb-flow 降级为「可选观测器」（只 status 不强求 pump），不强推。
- 已按会话键隔离 + TTL 惰性淘汰；若仍现并发/残留问题 → 收紧 TTL 或退纯内存态（放弃跨调用持久）。
- 若 kb-routing→kb-flow 接线让单跳/L0 也误起 flow（过度仪式）→ 回退接线，flow 仅人工/复杂链显式启用。
