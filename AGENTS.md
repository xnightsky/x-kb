# AGENTS.md

## 响应与沟通

- 始终使用简体中文回答。
- 每次回复末尾必须附带单独一行 `[by=x-kb]`。
- 在探索、编码、验证前，先用 1 到 2 句话说明当前目标和下一步动作。
- 完成任务时，必须说明已验证项、未验证项和剩余风险。
- 若在设计、架构、计划或实现推演中发现边界冲突、设计冲突、阶段切口冲突或隐藏的全局一致性风险，必须第一时间单独高亮提示用户，不得等到实现后或最终验收时再集中暴露。高亮提示默认使用 `**[冲突提示]**` 前缀，并明确写出：冲突点、影响范围、建议停点和是否需要先更新计划/文档。

## 工作方式

- 先做非破坏性探索，再进入实现。
- 变更前说明目标、范围和预期影响；如果发现方案需要扩大范围，先明确说明再继续。
- 进入会话后，先在仓库根目录执行 `rg --files --max-depth 1 -g 'AGENTS.md' -g 'AGENTS.*.md'`，仅检查根目录规则文件；不得递归搜索子目录，也不得在启动阶段枚举或扫描下级边界规则文件。
- 启动阶段的最小必要读取范围仅限仓库根目录已存在且与当前宿主、当前流程直接相关的规则文件；上一步 `rg AGENTS.*.md` 发现的根目录平台扩展即属根规则集，命中（与当前宿主/流程相关）且文件存在即读取——无需在本文件维护逐个路由索引；与当前宿主无关的扩展不读取。
- 未完成上述根目录最小必要读取前，不得继续探索、计划或实现。
- 后续如进入具体边界，再根据实际进入的目录按需感知并读取该边界内的局部规则文件。
- 优先用 `rg` 搜索文件和文本；优先使用非交互式命令。
- 不在未说明的情况下做大规模重构、跨模块接口改写或批量重命名。
- 不回退不是自己产生的改动，除非用户明确要求。
- 发现的根目录扩展按约定分层，不逐个登记：`AGENTS.local.md`（本地私有、`.gitignore` 不提交）为最高优先本地覆盖层；`AGENTS.<host>.md`（如 `AGENTS.ai.md`）为对应宿主/平台扩展，命中时在其适用范围内优先于 `AGENTS.md` 默认。冲突处优先级：本地覆盖层 > 命中的平台扩展 > `AGENTS.md`。


## 搜索与文档感知

- 搜索输出应包含执行的命令与命中路径/行号（`rg`/`fd` 优先，见「工作方式」）。
- 规则文件发现命令优先级（遵「工作方式」启动约定：默认仅根目录 `--max-depth 1`、不递归下级；仅在需要跨边界排查时才去掉深度限制）：
  - 首选：`rg --files --max-depth 1 -g 'AGENTS.md' -g 'AGENTS.*.md'`
  - 备选：`fd -HI --max-depth 1 -g 'AGENTS*.md' .`
  - 兜底：`find . -maxdepth 1 \( -type f -o -type l \) -name 'AGENTS*.md'`
- 内容搜索示例：`rg -n "关键词" cli/`、`rg -n "关键词" skills-def/`。
- 文件查找示例：`rg --files cli/ | rg "pattern"`（或 `fd "pattern" cli/`）。


## 本项目不维护下游信息（硬约束）

x-kb 是**上游、与具体宿主无关**的工具。仓内**不得**出现任何**下游消费者专属信息**：

- 宿主项目名、宿主仓库的目录约定、宿主的规则文件名；
- 宿主专属的外部源锚点（如某项目选定的某上游 library ID）；
- 宿主的项目教训（`skills-def/skills/kb-memory/lessons/` 出厂为空模板，真实教训留在各消费方仓库）。

宿主专属配置在各宿主仓库根自行维护。x-kb 不提供配置文件机制；路径使用默认约定值（见 `cli/lib/kb-paths.mjs` `DEFAULT_PATHS`），外侧可通过调用方上下文覆盖。

> **新增内容前自问**：这条信息是否只对某个具体消费者成立？若是，它属于那个消费者的仓库，不属于 x-kb。提交信息同样不写下游宿主名。

## 路径解析

skill 正文用 `${key}` 变量表示默认约定路径。路径由 skill 文档枚举，执行时调用方可传入覆盖；未覆盖时使用 skill 表格中的默认值。宿主根由 `findRepoRoot(cwd)` 向上找 `.git` 标记定位。

## 知识操作入口

任何涉及仓库知识的操作（读规则/计划、查外部、写计划、文档体检）默认先经 **kb-routing** 调度（路由判断 + 触发链路宣告 + 分发）。详见 `skills-def/skills/kb-routing/SKILLS.md`。

## 测试

`pnpm run check`——无 token 静态自洽（consistency / routing / paths / flow / debt）。行为判分走各 `.recall/` recall-eval 队列（`--live` 真调模型）。所有 cli 机制必配确定性测试并纳入聚合 `check`，不留孤儿测试。

- `*.ittest.*` 是真实集成测试。
- `*.token.ittest.*` 是会调用模型、消耗 token 的集成测试。
- recall-eval 只验证单 skill；hooks / 宿主编排验证走 `*.token.ittest.*`。
- 装/迭代宿主 extension：`bin/setup-extension.mjs`（`--scope` / `--refresh` 强刷 / `--dev` 会话加载），marketplace 全局坑与 loop 见 `docs/guide/cli/extension-dev.md`；消费方接入见 `docs/guide/cli/setup.md`。

## 常用命令

### Lint（oxlint，配置见 `.oxlintrc.json`）

| 命令 | 用途 |
| --- | --- |
| `pnpm run lint` | 严格门禁（`--deny-warnings`，warning 即失败）；`pnpm run check` 聚合首环 |
| `npx oxlint` | 宽松查看（默认仅 error 失败），用于调研存量问题 |
| `npx oxlint --fix` | 自动修可修项（不动行为）；`--fix-suggestions` 可能改行为，慎用 |

- 有意设计的违规用行内豁免并注明原因：`// oxlint-disable-next-line <rule> -- 原因`；测试目录已在配置中关闭 `no-thenable`（用例故意构造 thenable）。

## 职责边界（2026-07 瘦身）

- **Skill 层** = 能力说明 + 最小独立降级协议。SKILLS.md 只描述是什么、何时用、输入/输出、默认值、合法值、降级规则、handoff。Skill 完全不知道 CLI、topology、flow 的存在。
- **路径层** = 默认约定路径，由 skill 文档维护的表格枚举。覆盖来自调用方上下文，不来自任何配置文件。
- **CLI 层** = 确定性执行器，读取 AI/用户维护的 topology/config 数据，不内建 skill 语义真相。CLI 不是 skill 的前置入口。
- **AI/调用方** = 负责选择 skill、传参、维护 topology/config。


## Commit 规范

- 提交信息标题默认遵循 `Conventional Commits`，使用 `type(scope): summary` 格式。
- `type` 必须使用英文，优先使用：`feat`、`fix`、`docs`、`chore`、`refactor`、`test`、`build`、`ci`。
- `scope` 必须使用英文，优先映射实际变更边界，例如：`demo-l1-basic`、`demo-l2-loop`、`model-kit`、`agent-browser`、`evidence-kit`、`repo`、`docs`、`test`。
- `summary` 默认使用简短中文短句，直接描述本次变更，不写空泛标题。
- 提交示例：
  `feat(module-a): add initialization step`
  `docs(quality): document commit message rules`
  `chore(repo): align root scripts`
