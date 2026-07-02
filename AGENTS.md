# AGENTS.md — x-kb

x-kb 是一个**可复用的知识管理 skill 族**：默认入口 **kb-routing**（零读取路由调度）+ 成员 recall / plan / curate / doctor / memory + 外部源 websearch / ext-deepwiki / ext-context7 / ext-notion。作为**上游工具**被各项目以 git submodule 或安装产物方式消费。

## 本项目不维护下游信息（硬约束）

x-kb 是**上游、与具体宿主无关**的工具。仓内**不得**出现任何**下游消费者专属信息**：

- 宿主项目名、宿主仓库的目录约定、宿主的规则文件名；
- 宿主专属的外部源锚点（如某项目选定的某上游 library ID）；
- 宿主的项目教训（`kb-memory/lessons/` 出厂为空模板，真实教训留在各消费方仓库）。

宿主专属配置一律由**消费方**在自己仓库根的 `.kb-manifest.yaml` 提供（`paths` 路径变量 / `policy` 召回档位 / `external_sources` 注册表）；x-kb 只提供默认值与机制（模板见 `.kb-manifest.example.yaml`）。

> **新增内容前自问**：这条信息是否只对某个具体消费者成立？若是，它属于那个消费者的仓库，不属于 x-kb。提交信息同样不写下游宿主名。

## 路径解析

skill 正文用 `${key}` 变量表示可配路径，执行前经 `kb-resolve` 解析——读**调用进程 cwd 所在宿主根**的 `.kb-manifest.yaml`，缺失则回退内置默认（见 `helper/kb-manifest.mjs` 的 `DEFAULTS`）。宿主根由 `findRepoRoot(cwd)` 向上找 `.git` / `.kb-manifest.yaml` 标记定位（不再假定固定挂载位置）。

## 知识操作入口

任何涉及仓库知识的操作（读规则/计划、查外部、写计划、文档体检）默认先经 **kb-routing** 调度（路由判断 + 触发链路宣告 + 分发）。详见 `kb-routing/SKILL.md`。

## 测试

`pnpm run check`——无 token 静态自洽（consistency / routing / policy / flow / debt）。行为判分走各 `.recall/` recall-eval 队列（`--live` 真调模型）。所有 helper 机制必配确定性测试并纳入聚合 `check`，不留孤儿测试。


## Commit 规范

- 提交信息标题默认遵循 `Conventional Commits`，使用 `type(scope): summary` 格式。
- `type` 必须使用英文，优先使用：`feat`、`fix`、`docs`、`chore`、`refactor`、`test`、`build`、`ci`。
- `scope` 必须使用英文，优先映射实际变更边界，例如：`demo-l1-basic`、`demo-l2-loop`、`model-kit`、`agent-browser`、`evidence-kit`、`repo`、`docs`、`test`。
- `summary` 默认使用简短中文短句，直接描述本次变更，不写空泛标题。
- 提交示例：
  `feat(module-a): add initialization step`
  `docs(quality): document commit message rules`
  `chore(repo): align root scripts`