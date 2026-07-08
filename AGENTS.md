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
- 进入会话后，先在仓库根目录执行 `rg --files --max-depth 0 -g 'AGENTS.md' -g 'AGENTS.*.md'`，仅检查根目录规则文件；不得递归搜索子目录，也不得在启动阶段枚举或扫描下级边界规则文件。
- 启动阶段的最小必要读取范围仅限仓库根目录已存在且与当前宿主、当前流程直接相关的规则文件；根目录平台扩展属于根规则集，仅在 `AGENTS.md` 明确路由且对应文件已存在时读取一个命中的扩展，不得读取未命中扩展。
- 未完成上述根目录最小必要读取前，不得继续探索、计划或实现。
- 后续如进入具体边界，再根据实际进入的目录按需感知并读取该边界内的局部规则文件。
- 优先用 `rg` 搜索文件和文本；优先使用非交互式命令。
- 不在未说明的情况下做大规模重构、跨模块接口改写或批量重命名。
- 不回退不是自己产生的改动，除非用户明确要求。


## 本项目不维护下游信息（硬约束）

x-kb 是**上游、与具体宿主无关**的工具。仓内**不得**出现任何**下游消费者专属信息**：

- 宿主项目名、宿主仓库的目录约定、宿主的规则文件名；
- 宿主专属的外部源锚点（如某项目选定的某上游 library ID）；
- 宿主的项目教训（`skills-def/kb-memory/lessons/` 出厂为空模板，真实教训留在各消费方仓库）。

宿主专属配置一律由**消费方**在自己仓库根的 `.kb-manifest.yaml` 提供（`paths` 路径变量 / `policy` 召回档位 / `external_sources` 注册表）；x-kb 只提供默认值与机制（模板见 `.kb-manifest.example.yaml`）。

> **新增内容前自问**：这条信息是否只对某个具体消费者成立？若是，它属于那个消费者的仓库，不属于 x-kb。提交信息同样不写下游宿主名。

## 路径解析

skill 正文用 `${key}` 变量表示可配路径，执行前经 `kb-resolve` 解析——读**调用进程 cwd 所在宿主根**的 `.kb-manifest.yaml`，缺失则回退内置默认（见 `cli/lib/kb-manifest.mjs` 的 `DEFAULTS`）。宿主根由 `findRepoRoot(cwd)` 向上找 `.git` / `.kb-manifest.yaml` 标记定位（不再假定固定挂载位置）。

## 知识操作入口

任何涉及仓库知识的操作（读规则/计划、查外部、写计划、文档体检）默认先经 **kb-routing** 调度（路由判断 + 触发链路宣告 + 分发）。详见 `skills-def/kb-routing/SKILLS.md`。

## 测试

`pnpm run check`——无 token 静态自洽（consistency / routing / policy / flow / debt）。行为判分走各 `.recall/` recall-eval 队列（`--live` 真调模型）。所有 cli 机制必配确定性测试并纳入聚合 `check`，不留孤儿测试。


## Commit 规范

- 提交信息标题默认遵循 `Conventional Commits`，使用 `type(scope): summary` 格式。
- `type` 必须使用英文，优先使用：`feat`、`fix`、`docs`、`chore`、`refactor`、`test`、`build`、`ci`。
- `scope` 必须使用英文，优先映射实际变更边界，例如：`demo-l1-basic`、`demo-l2-loop`、`model-kit`、`agent-browser`、`evidence-kit`、`repo`、`docs`、`test`。
- `summary` 默认使用简短中文短句，直接描述本次变更，不写空泛标题。
- 提交示例：
  `feat(module-a): add initialization step`
  `docs(quality): document commit message rules`
  `chore(repo): align root scripts`