# kb-memory 设计草案

> 状态：设计草案。本文存 KB 自有文档目录 `skills-def/kb/docs/design/`（KB 家族设计真相源，与 `2026-05-29-kb-skill-v2.md` 等同级）；实现阶段在 `skills-def/kb/docs/plans/` 建计划、根 `TODO.md` 挂执行项。
> 三层口径：本文全部为 **目标架构**（尚未落地），不是当前实现。

## 背景

当前「项目教训/坑」（如 [[rigor-before-deciding]]、[[diagnose-before-fixing]]、[[anti-over-engineering-posthoc-cleanup]] 等约 10 条）存在机器全局 auto-memory（`~/.claude/projects/<proj>/memory/*.md` + `MEMORY.md`），由 harness 原生记忆系统每会话自动注入。

两个问题：

1. **不该住在机器全局**：这些教训是**项目级**知识，却存在机器本地、跨项目、不随仓库版本化、不与协作者共享的层里。它们应该进 repo、版本化、归 KB 家族治理。
2. **没有校准机制**：教训写下后会**倒挂**——本会话实证：一条「KB 路由流程已内部停用」的记忆被 live skill（`/kb-routing` 当场可用）直接推翻，是手工发现并删错+订正的。没有成员负责检测陈旧/矛盾、证伪重写、去重、晋升降级。

**结论**：新增 KB 家族成员 **kb-memory**，把项目教训从全局收回到 `skills-def/kb/kb-memory/`，并承担记忆校准。

## 目标 / 非目标

**目标**
- 项目教训迁入 repo（`skills-def/kb/kb-memory/lessons/`），版本化、随 skill 安装、归 KB 家族。
- 双层可见性：薄索引常驻保「主动避坑」，全文按需召回省常驻体积。
- 校准四件套：陈旧/矛盾检测、证伪即重写、去重/合并、晋升/降级。
- 作为 KB 家族正式成员接线（routing 注册、manifest、doctor 检查）。

**非目标（YAGNI）**
- 不接管 harness 跨项目/个人记忆（用户身份、语言偏好等留在全局）。
- 不做语义搜索/向量库——教训量级是几十条，frontmatter + 关键词召回足够。
- 不引入新运行时；沿用 KB 现有 helper（kb-resolve / SessionStart digest）。

## 架构：双层

```
            会话开始
               │  SessionStart digest（复用现有 KB 钩子，追加一段）
               ▼
   ┌──────────────────────────────┐
   │ 薄索引（常驻，在 repo 非机器全局）│  INDEX.md：每条 = <title> — <one-line hook>
   └──────────────┬───────────────┘
                  │ 命中相关信号（kb-routing / kb-recall 再入）
                  ▼
   ┌──────────────────────────────┐
   │ 全文教训（按需召回）             │  lessons/<slug>.md：frontmatter + Why/How + [[links]]
   └──────────────────────────────┘
```

- **薄索引常驻**：`skills-def/kb/kb-memory/INDEX.md`（结构等同现 `MEMORY.md`：一行一条 `[标题](slug.md) — 钩子`）。由 **SessionStart digest 钩子**注入会话（复用现有 KB SessionStart digest，追加「教训索引」小节，**不新开钩子**避免噪点）。这就替代了原全局 `MEMORY.md` 的自动注入角色，但住在 repo、不占机器全局。
  - 备选（若不想动钩子）：把薄索引作为一小块写进 `AGENTS.ai.md`，靠启动读取协议被读到。**推荐前者**（自动注入更可靠、与现有 SessionStart hook 同机制）。
- **全文按需**：`skills-def/kb/kb-memory/lessons/<slug>.md`，仅在 kb-routing/kb-recall 命中相关信号时召回（再入环铁律）。每条沿用现格式：frontmatter（`name` / `description` / `type: user|feedback|project|reference`）+ 正文（feedback/project 带 **Why** / **How to apply**）+ `[[slug]]` 互链。

## 存储布局

```
skills-def/kb/kb-memory/
├── SKILL.md            # 成员定义（见下）
├── INDEX.md            # 薄索引（常驻注入源；写教训时同步一行）
└── lessons/
    ├── rigor-before-deciding.md
    ├── diagnose-before-fixing.md
    └── …（从全局迁入的全部项目教训）
```

- 存 skill 源目录（用户拍板）：版本化、随 `./skills-def` 安装到 worktree、协作可见。
- 召回路径变量 **`${memory}` = `skills-def/kb/kb-memory/lessons`**，加入 `.kb-manifest` 的 `paths:` 与 `kb-resolve` 默认表。

## 成员接线（与其它 kb 成员同构）

1. **`SKILL.md` frontmatter**：`name: kb-memory`、`description`（含「写/读/校准项目教训；薄索引常驻+全文按需」+ 触发语 + 标准「先经 kb-routing」口径）、`sub_modes: [recall, capture, calibrate]`。
2. **`${memory}` 路径变量**：加进 `.kb-manifest.example.yaml` 的 `paths:` + `kb-resolve.mjs` 默认；正文用 `${memory}` 引用。
3. **kb-routing 注册（真相源铁律）**：在 `kb-routing/SKILL.md` 的三层拓扑 + 成员清单 + 决策表里加入 kb-memory（「读内部」分支下的教训子类；「写」分支的 capture；「KB 自身维护」分支的 calibrate）。成员增删必须先改这里（kb-doctor routing 检查对账）。
4. **kb-doctor**：routing 结构检查 + fixtures 纳入 kb-memory；校准作为 deep-check 的一类巡检项（陈旧/矛盾检测）。
5. **manifest policy 旋钮**（软约束）：`memory_calibration: auto-detect|manual`（默认 `auto-detect`：召回时自动跑陈旧/矛盾检测并标记；写改仍走人批闸门，见下）。

## 操作模式（sub_modes）

| 子模式 | 触发 | 做什么 |
| --- | --- | --- |
| **recall** | 任务可能踩既有坑 / kb-recall handoff「过往教训」 | 按信号召回相关 `lessons/<slug>.md`；召回时顺带跑陈旧/矛盾检测 |
| **capture** | 出现新教训/坑（原「存进全局记忆」的场景） | 新建 `lessons/<slug>.md` + 同步 `INDEX.md` 一行；查重避免重复条 |
| **calibrate** | 教训被 live 推翻 / 体检 / 清理意图 | 执行校准四件套（下） |

### 校准四件套（用户全选）

1. **陈旧/矛盾检测**：召回（或 doctor 巡检）时，核对教训引用的文件/flag/状态是否仍成立（呼应 harness「memory 提到文件/flag 先验证再用」）；失效即用 `**[kb-doctor]**` 头标记。**自动**。
2. **证伪即重写**：教训被 live 状态推翻时，走「删错的 + 写订正 + 更新 INDEX」闭环（即本会话对 KB-停用误记忆手工做的那套）。**人批闸门**（破坏性，见下）。
3. **去重/合并**：同类教训合并、反复刷的压缩，类比 kb-curate 治 docs。**人批闸门**。
4. **晋升/降级**：决定哪条进薄索引常驻 vs 纯按需（随命中频率/价值调）。低风险，**自动 + 宣告**。

## 人批闸门

沿用 kb-curate 的闸门模型，对**破坏性记忆操作**（证伪重写、去重/合并里的删除）：检测/提案自动，**execute 需人批**。非破坏的 capture（新增）与 promote/demote（索引成员）可自动 + 宣告。这样既能自动发现倒挂，又不会无人值守地静默改写教训。

## 与全局 auto-memory 的关系 + 迁移

- **迁移**：把 `~/.claude/projects/<proj>/memory/` 下的项目教训（约 10 条）+ `MEMORY.md` 内容搬进 `skills-def/kb/kb-memory/lessons/` + `INDEX.md`（格式几乎一致，主要是搬运 + 路径/链接校对）。
- **全局留什么**：仅跨项目/个人项（语言偏好、用户身份）。项目教训全部迁出。
- **替代注入**：原全局 `MEMORY.md` 的自动注入，由 kb-memory 的 SessionStart digest 接管；迁移后把全局 `MEMORY.md` 清空或留一行指针「项目教训已迁至 kb-memory」，避免 harness 注入陈旧内容。

## 风险 / 待定项

- **与 harness 原生记忆系统的张力**：我的系统提示词里「保存记忆」默认指向机器全局目录。kb-memory 要把「写教训」这一路径改道到 repo——约定层能改（capture 一律写 `${memory}`），但 harness 可能仍尝试写/注入全局。缓解：全局 `MEMORY.md` 清空留指针；约定「项目教训只走 kb-memory」。**这条要你确认是否接受这种"约定覆盖 harness 默认"的方式。**
- **常驻注入机制**：⏸ **已决暂缓（2026-06-19）**——用户定「hook 体系不融入，观察一段时间」。观察期不做会话启动自动注入，kb-memory 纯按需召回；全局 `MEMORY.md` 暂不清空（避免无注入时丢可见性）。日后若重启常驻层，**首选非钩子方案**（如 AGENTS.ai.md 小块），不动 hook 体系。原 hooks.json 现状：仅 `Stop`，无 SessionStart。
- **校准的"陈旧检测"精度**：自动核对「引用的文件/flag 是否还在」可机械做（grep/exists）；但「语义是否被推翻」（如 KB-停用那种）难全自动，多数仍需召回时 AI 判断 + 人确认。检测定位为「提示」，不做自动判决。
- **迁移一次性**：迁移 PR 要把 10 条搬全、链接 `[[]]` 不断、INDEX 对齐；建议实现阶段用一个独立步骤 + 校验脚本。

## 影响

- AGENTS / docs 不直接受影响；新增一个 skill 目录 + 一个 manifest 路径 + kb-routing/doctor 注册。
- 教训从「机器本地不可见」变成「repo 版本化 + 协作可见 + 可校准」。
- 常驻体积：薄索引 ≈ 现 MEMORY.md 行数，注入成本基本持平；全文转按需。

## 更新时间
- 2026-06-19（创建：草案，待用户评审 → writing-plans）
