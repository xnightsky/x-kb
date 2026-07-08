---
status: active
created: 2026-06-09
---

# KB 行为测试迁移到 recall-eval（具名决策裁决）

> 状态：数据迁移 + 旧 harness 退役 + decision 接入已完成并 live 跑通；**vendor runner 进本仓 + npm check 接队列**两步 gated（等 recall-eval 在 x-promptkit 提交 decision 特性、给出干净 commit 锚点）。本文取代已删除的 `behavior-test.md`，是 KB 行为测试的真相源。

## 背景：两套机制重叠

KB 原本自养一套行为测试 harness（`tests/run-behavior-replay.token.ittest.mjs` + `tests/fixtures/*.yaml` + `tests/_shared/` + `tests/.kb-replay.env.yaml`）。它与 `recall-eval`（x-promptkit 的可抽离召回评测件）**共祖于同一套 `_shared` 引擎**，是平级下游，已反向漂移。

分层比对结论：recall-eval 是几乎每一层的**超集**（更新的引擎、多 carrier、分档评分、多 provider、迁移/同步工具），KB harness 唯一独占的是**路由 DECISION 结构化判分**（`skill / must_call_first / sub_mode / depth / scan / ceremony / freshness`）。

## 决策：用 recall-eval 收编，补通用原语而非特殊定制

recall-eval 缺的不是"路由判分"，是**结构化具名裁决**这个通用原语——它原本只有关键词桶（`must_include` / `trigger.must_run`），表达不了「判某具名维度 == 某具名值，并按轻重计分」。

x-promptkit 已落地 `expected.decision` 块（[设计](../../../../x-promptkit/docs/specs/2026-06-09-named-decision-adjudication-design.md)，实测 23/23 单测通过）：

```yaml
expected:
  decision:
    <维度名>: { eq: <期望值>, weight: <±量级，缺省2>, knockout: <bool>, from: <抽取正则> }
```

- **knockout** = 一票否决（选错即整题 FAIL，无视累加）
- **weight** = 该维度分值量级（命中 +w / 答错 −w / 没答 0，**双极**）
- 词表**不固定**：维度名由作者自定义 → KB 的路由维度只是喂给通用原语的**数据**，既不污染 recall-eval、KB 也不自留特殊层

## 新结构：两层落位

| 层 | 路径 | 装什么 | source_ref |
| --- | --- | --- | --- |
| **联动/跨成员** | `kb/.recall/` | 路由本身的协同判分 | `../<skill>/SKILL.md` |
| | `kb/.recall/first-touch.yaml` (8) | 出发点/第一跳：先 kb-routing 还是直达成员 | |
| | `kb/.recall/routing.yaml` (8) | 路由编排：复合/比较链/L0/源回退/多跳流转/维护环/方向消歧/再入 | |
| **各成员独立** | `kb-<member>/.recall/queue.yaml` | 该成员自身的子模式/深度决策 | `../SKILL.md` |
| | `skills-def/kb-recall` (6) | sub_mode/depth/scan | |
| | `skills-def/kb-plan` (5) | 计划子模式 + 方向消歧 cascade | |
| | `skills-def/kb-websearch` (2) / `kb-doctor` (3) / `kb-curate` (3) | retrieve·persist / 诊断档 / 清理子模式+硬边界 | |

`source_ref` 与 `available_skills.path` 均以**队列文件所在目录**为基准解析（yamlDir），对齐 recall-eval 自家 `.recall/queue.yaml` 的 `../SKILL.md` 写法。

## 旧字段 → decision 映射约定

| 旧 fixture 字段 | 新 | 备注 |
| --- | --- | --- |
| `skill` / `should_trigger:false` | `chosen_skill: {eq, knockout}` | 选错成员/误触发 = 失格；不触发填 `none` |
| `must_call_first` | `must_call_first: {eq, knockout}` | **例外**：`chosen_skill=kb-routing`（路由自己干活）的链路 case，此维降为 `weight`（软扣分不 gate）——关键决策已由 chosen_skill 锁定 |
| `sub_mode` | `answer_mode: {eq, knockout}` | 选错子模式 = 失格 |
| `depth(L0-L4)` | `answer_depth: {eq, weight:1}` | 次要维度 |
| `would_run_scan_decisions` | `would_scan: {eq}` | 轻召回跑全局扫描 = 双极反效果 −w |
| `must_read_category` / `output_contains`（集合值/软标记） | `must_include` | 降软关键词；不进 decision |
| `output_must_not` | `must_not_include` | 内容红线 |

> 集合值维度（`must_read_category` 等）不强塞 decision：一串值就拆成多个具名维度或多个 case，单值 `eq` 可组合、判分更清楚（`one_of` 留 recall-eval v2）。

## 答题词表约定（live 必需）

decision 默认抽取 `^\s*<维度名>\s*:\s*(\S.*?)\s*$`，故 **question 必须钉死作答词表**，否则模型会用散文（"是（需先…）"）或布尔答，判对也 FAIL。各 question 末尾统一附：

> 严格逐行作答、只填值不要解释——`answer_mode: <菜单>`；`answer_depth: <L0-L4>`……

## 旧 harness 退役 + 死链修复

**已删**：`tests/{_shared, fixtures, fixtures.schema.yaml, context-modes.yaml, model-clients.mjs, run-behavior-replay.token.ittest.mjs, run-replay.mjs, .kb-replay.env*}`、本目录原 `behavior-test.md`。
**保留**：`helper/kb-check-{routing,consistency}.mjs`（路由**规格**静态检查，recall-eval 不覆盖）、`tests/policy.test.mjs`（manifest policy 解析）。
**改死链**：
- `package.json` 的 `check` 链去掉 `test:replay`/`test:behavior` → `check:consistency && check:routing && test:policy`。
- `kb-check-routing.mjs` 的 [B] 子模式覆盖从 `readdirSync('tests/fixtures')` **重指到** `kb-<member>/.recall/*.yaml` 的 `decision.answer_mode.eq`。

## 如何运行

provider 配置走 recall-eval 的 `~/.recall-replay.env.yaml`（home 目录跨平台兜底，gitignore；**不是**旧的 `.kb-replay.env.yaml`）。runner 暂在 x-promptkit：

```bash
RE=…/x-promptkit/skills-def/recall-eval/scripts
node $RE/validate-schema.mjs <queue.yaml>                          # schema
node $RE/run-eval.mjs <queue.yaml> --case <id> --answer "<text>"   # 确定性判分
node $RE/run-eval.mjs <q1> <q2> … --live                          # 全量真调模型
```

## Context 层（提示词注入）与一个静默陷阱

`.recall` 队列用 `context` 块精确控制评测时**是否注入项目提示词(repo=AGENTS.md)与全局提示词(global)**：

```yaml
context:
  repo:   { enabled: true, path: [AGENTS.md, AGENTS.ai.md] }          # 多文件真实 repo 提示词（路由指令在 AGENTS.ai.md）
  global: { enabled: true, path: skills-def/kb/.recall/_global-prompt.md }  # 工具中立 committed fixture
```

- **缺省整块 = clean-context-v1**（repo/global 两层都不加载）；用例级 `context` 整块覆盖队列级。
- **path 解析基准 = 仓根**（`evaluate-queue.mjs` 的 `findRepoRoot`，**不是队列文件目录**）。故 repo 写 `[AGENTS.md, AGENTS.ai.md]`、fixture 写 `skills-def/kb/.recall/_global-prompt.md`。
- ⚠️ **静默陷阱**：path 解析不到时 `prompt-context.mjs:84` 返回空串、该层**整段跳过且不报错**——错 path 会让你以为加载了 context，实则跑 clean。本次迁移初版连中两坑：①path 误按 yamlDir 写（应为仓根）；②repo 误指 `AGENTS.md`（其**不含任何路由内容**，路由指令在 `AGENTS.ai.md`——见 AGENTS.md:148 委派）。两坑都让"加载了 context"成为假象。

**repo 层选 `AGENTS.ai.md` 而非 `AGENTS.md`**：KB 路由指令（"任何涉及仓库知识的任务默认先经 kb-routing"）只在 `AGENTS.ai.md:22`；`AGENTS.md` 是通用工程约定、对路由无贡献。故路由调优的**杠杆是 `AGENTS.ai.md`**，改它即间接调路由。**global 层用仓内 fixture**：真实全局提示词因 AI 工具而异（CC=`~/.claude/CLAUDE.md`、Codex/Gemini 各异、可能不存在），指向它会让多数环境静默跳过、不可移植。

**防回归探针**：`kb/.recall/ctx-probe.yaml` + `probe-{repo,global}.md`——fixture 命令模型回显独特标记、`must_include` 抓标记；context 若再被静默跳过，探针 score 当场从 2 掉 0。机制层另可用 `buildSystemPrompt` 直接断言（绕开模型、确定性，实测 AGENTS.ai.md 路由指令 + fixture 均注入 true）。

**落地策略**：全部 7 个评测队列均 `repo=[AGENTS.md, AGENTS.ai.md] + global=fixture`（完整真实 repo 提示词；需 recall-eval ≥ v0.9.0）。

**多 path（已落地 v0.9.0，已采用）**：`context.*.path` 现接受 `string | string[]`，数组按序读取、各文件各自截断、每段前插 `<!-- 路径 -->` 来源标注；单串行为逐字节不变。本仓采用 `[AGENTS.md, AGENTS.ai.md]`——AGENTS.md（通用约定）+ AGENTS.ai.md（路由指令）即 dev agent 真实读取的完整 repo 提示词。

**已坐实的待办（路由措辞）**：AGENTS.ai.md 在场时 first-touch 的 read-state **3 轮复现 FAIL**——「**先经** kb-routing」措辞把弱模型推向"kb-routing 是处理者"（填 chosen_skill=kb-routing）而非"路由先行、kb-recall 才是处理者"。已非噪声，属 `AGENTS.ai.md:22` 措辞歧义；杠杆即此行，是否改措辞留人工裁定（改项目核心 AI 提示词、影响全体 agent）。

## live 基线（deepseek 弱模型，2026-06-09）

- 31/31 跑通、零 runtime failure；**decision 27/31**（初版为 clean-context；context path 修对后 repo+global 复测结果相当）。
- 残留 FAIL 全是弱模型真实 misses（非确定性）：链路任务 chosen_skill 抖动、单源速查被读成直达许可（旧基线已封存的已知坑）。**非队列缺陷**——这正是 benchmark 要测的。
- 内容桶（软 0/1/2）普遍偏低：弱模型答得简短、漏关键词标记，符合预期、不 gate。

## 后续（gated 已解除）

decision 与多 path 均已正式发布（recall-eval **v0.8.0 / v0.9.0**），原"等未提交"的阻塞已解除，vendor 有了干净 commit 锚点。剩余为推进项，非阻塞：

1. **vendor runner 进本仓**：把 recall-eval（≥v0.9.0）按 vendor 铁律带 commit 锚点搬进 kb，使队列可在本仓自洽运行（当前 runner 仍借 x-promptkit；且 `npx skills` 装的 skill **不带 node_modules**，独立跑会缺 `yaml`，vendor 时需一并带依赖）。
2. **npm check 接队列**：runner 进来后，`check` 增跑 `.recall/` 队列的 schema + 确定性自测（live 仍单独触发、花 token）。
