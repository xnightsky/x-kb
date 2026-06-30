---
name: kb-memory
description: "读/写/校准项目教训：薄索引常驻、全文按需召回。标准入口是经 kb-routing 调度；AI 自主直调属于例外，必须在调用宣告里自带触发信号。"
sub_modes: [recall, capture, calibrate]
default_depth: L1
max_cascade_depth: 2
---

# KB Memory

## Overview

项目教训的记忆库。把分散在会话、全局 MEMORY.md 或 Agent 本地的项目级教训，收回到仓库内部做版本化治理：读教训（recall）、记教训（capture）、校准教训（calibrate）。

架构采用双层设计：

- 薄索引常驻：`INDEX.md` 保存所有教训的标题与钩子，供快速判断存在性。
- 全文按需：`lessons/<slug>.md` 保存教训全文，只有命中召回条件时才读取具体内容。

## Invocation Announcement（调用宣告 · 第一动作）

> 触发链路宣告由 kb-routing 维护（强提示词机制见其 SKILL.md）；本 skill 进入后第一动作输出**一行调用宣告**——在读任何文件、跑任何脚本之前（零读取，慢召回必须在宣告之后）。AI 自主直调（未经路由）时在宣告里自带信号语境即可，同样合法。子代理/无人值守同样适用，最终输出开头必须带宣告行。

```text
**[kb-memory]** recall · L1 · 信号"这坑" → ①读 INDEX.md ②扫描 lessons/<slug>.md ③输出教训摘要+陈旧/矛盾标记
```

格式：`**[kb-memory]** 子模式 · 深度 · 命中信号 → 接下来按序做哪几步`；L0/L1 或 `ceremony: minimal` 时步骤可省。

## When to Use

- 任务涉及项目历史踩坑、已决约束、失败复盘或重复出现的问题。
- 用户问"以前是不是踩过这个坑""这地方有什么教训"。
- 需要把当前发现的坑写成教训，供后续会话召回。
- 发现已有教训陈旧、矛盾或重复，需要校准。
- 与 kb-recall 交接：kb-recall 在边界召回中发现"过往教训"信号时，把任务交还给 kb-memory。

## When NOT to Use

- 需要读取规则、计划、skill 定义等通用内部状态 → 用 `kb-recall`。
- 需要写入执行计划、roadmap、决策记录 → 用 `kb-plan`。
- 需要搜索外部知识 → 经 `kb-routing` 调度外部源 skill。
- 仅是当前会话内的临时上下文，没有跨会话复用价值 → 不记。

## Anti-trigger

以下情况不触发 kb-memory：

- 机械操作（rename/move/format）且无历史教训关联。
- 确信度充足、无疑问词、无不确定表达，且与项目历史无关。
- 同 session 已完成相同记忆的召回。
- 用户明确说"不用查了""不记这个"。
- 纯输出阶段（已完成分析，正在生成最终产物）。

## Sub-modes

| 子模式 | 触发信号 | 深度 | 输出 |
| --- | --- | --- | --- |
| recall | "以前是不是踩过""这坑""教训" | L1 | 命中的 lessons + 陈旧/矛盾标记 |
| capture | "记下这个坑""存教训""以后注意" | L1 | 新建 lessons/<slug>.md + 同步 INDEX 一行 |
| calibrate | "校准记忆""这条记忆过时了""记忆倒挂" | L2 | 校准四件套（破坏性走人批闸门） |

## Path Resolution

正文中 `${key}` 变量表示可配路径，执行前先解析为实际路径：

1. 运行 `node skills-def/kb/helper/kb-resolve.mjs <key>` 获取路径。
2. 脚本不存在或 manifest 缺失时，使用默认值（见下表）。

| 变量 | 默认值 | 含义 |
| --- | --- | --- |
| `${memory}` | `kb-memory` | kb-memory 数据目录（含 `INDEX.md` + `lessons/`）；消费方可经 `.kb-manifest.yaml` 重指向宿主本地目录 |

示例：

```bash
node skills-def/kb/helper/kb-resolve.mjs memory
```

## Workflow

0. **调用宣告（必做第一步，零读取）**：按 Invocation Announcement 段输出一行调用宣告；未宣告不得执行后续任何步骤。
1. **定位索引**：读 `${memory}/INDEX.md`，判断是否存在相关教训。
2. **子模式执行**：
   - **recall**：按关键词匹配 INDEX 条目，命中后读对应 `${memory}/lessons/<slug>.md`；若 `policy.memory_calibration` 为 `auto-detect`，调用 `kb-memory-calibrate.mjs` 做陈旧/矛盾检测并标记。
   - **capture**：生成 slug（kebab-case，避免冲突），写 `${memory}/lessons/<slug>.md`，并在 `${memory}/INDEX.md` 追加一行索引。
   - **calibrate**：执行校准四件套（见下），破坏性操作必须走人批闸门。
3. **输出**：给出教训摘要、来源文件、陈旧/矛盾标记（如有）。
4. **交接**：如需外部知识或方向决策，按 Handoff 段落交接。

## 人批闸门（破坏性校准）

校准中的破坏性操作沿用 `kb-curate` 的 propose→人批→execute 模型：

- **propose**：Agent 列出拟执行的删除/重写/合并方案，引用证据。
- **人批**：等待人类确认或修改方案。
- **execute**：人类批准后执行文件写入/删除/INDEX 更新。

属于破坏性的操作包括：证伪重写（删除旧教训并写订正）、去重合并（删除重复条目）、降级（把条目移出 INDEX 主索引）。

非破坏性操作（新增 capture、晋升、标记陈旧提示）可自动执行，但必须在输出中明确宣告。

## Handoff

| 条件 | 交接目标 |
| --- | --- |
| 需要读取通用内部状态（规则、计划、skill） | → `kb-recall` |
| 需要外部知识补充 | → 经 `kb-routing` 调度外部源 skill |
| 需要写入执行计划 | → `kb-plan` |
| 校准涉及 KB 治理、归档或成员一致性 | → `kb-curate` |

### 与 kb-recall 的互交接

- **kb-recall → kb-memory**：kb-recall 在边界召回或历史追溯中遇到"过往教训""这坑"类信号时，把任务交回 kb-memory，并附带已读到的相关内部上下文。
- **kb-memory → kb-recall**：kb-memory 在 recall 过程中，如果发现教训指向某个计划、规则或历史决策，需要进一步读取通用内部状态时，交接给 kb-recall，并附带当前已读教训列表。

## Boundaries

- 只处理项目级教训，不记录用户个人隐私、secret 或临时会话偏好。
- 教训文件只写在 `${memory}/lessons`（默认 `kb-memory/lessons`）内，不分散到仓库其他位置。
- 破坏性校准必须走人批闸门，禁止自动删除或重写旧教训。
- 不替代全局 MEMORY.md 中关于用户语言偏好等个人设置；只迁移项目级踩坑与约束。
- 写入文件前检查 slug 冲突；捕获失败时回滚并报告。

---

⚠️ **现在的第一动作**：先输出 `**[kb-memory]**` 一行调用宣告，然后才允许调用第一个工具。
