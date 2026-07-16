# Worktree 共享目录开发 Skill 设计

## 背景

x-kb 的 linked worktree 需要复用主 checkout 的 `.tmp` 与 `node_modules`，避免每个 worktree 重建运行时数据和依赖。该行为属于 x-kb 自身开发环境 bootstrap，不属于 extension 安装，因此不进入 `bin/setup-extension.mjs`。

当前约束如下：

- 通过 project skill 的描述触发，在 Agent 开始开发任务时召回；不承诺在 `git worktree add` 返回的瞬间执行。
- 只处理 linked worktree；主 checkout 中召回时无操作。
- 只补缺失目标。已有普通目录、文件、正确或错误软链均不覆盖。
- 主 checkout 的源目录缺失时跳过并告警，不创建空目录或悬空软链。
- 仓内不写任何下游消费者专属信息。

## 方案

新增开发 skill `linking-worktree-shared-dirs`，真相源位于：

```text
skills-def/dev/
├── install.md
└── linking-worktree-shared-dirs/
    ├── SKILL.md
    └── scripts/
        └── link-shared-dirs.mjs
```

project 安装使用指向真相源的相对目录软链：

```text
.agents/skills/linking-worktree-shared-dirs
  -> ../../skills-def/dev/linking-worktree-shared-dirs
.claude/skills/linking-worktree-shared-dirs
  -> ../../skills-def/dev/linking-worktree-shared-dirs
```

软链与 skill 真相源一并提交。每个新 worktree checkout 后都会得到指向自身分支 skill 源码的 project 安装入口，无需逐 worktree 重装。`skills-def/dev/install.md` 说明安装、检查、刷新和卸载方式，并明确“已安装可发现”与“description 匹配后召回执行”的区别。

不扩展 `bin/setup-skills.mjs`：该脚本继续只负责 `skills-def/cli/*/SKILLS.md` 消费侧入口，dev skill 保持 project-only 的独立职责。

## Skill 行为

`SKILL.md` 的 description 覆盖“在该项目开始开发、探索、编码或验证任务”的触发场景。正文要求 Agent 在其他开发动作前运行随 skill 提供的脚本，并根据退出结果继续：

1. 从当前工作目录定位 Git checkout 根。
2. 读取 `git worktree list --porcelain`，以第一条 worktree 作为主 checkout。
3. 当前 checkout 等于主 checkout 时输出 no-op 并成功退出。
4. 对 `.tmp`、`node_modules` 逐项应用非破坏性规则。
5. 输出每项的 `linked`、`kept`、`skipped` 状态；只要没有执行错误即成功退出。

skill 不内联重写 shell 逻辑，避免不同 Agent 对路径、软链和冲突策略作出不同解释。

## 确定性脚本

`scripts/link-shared-dirs.mjs` 使用 Node.js 标准库，不增加依赖。接口为：

```text
node scripts/link-shared-dirs.mjs [--cwd <path>] [--dry-run]
```

- `--cwd` 默认为 `process.cwd()`，用于 Agent 调用与隔离测试。
- `--dry-run` 只打印计划，不改文件系统。
- 主 checkout 通过 `git worktree list --porcelain` 确定，不依赖仓库固定目录名或 `.worktrees/` 布局。
- 软链目标使用主 checkout 中对应目录的绝对路径；Windows 目录链接使用 Node 支持的目录链接类型。

单项目标决策表：

| 主 checkout 源 | 当前 worktree 目标 | 动作 |
| --- | --- | --- |
| 缺失 | 任意 | `skipped`，告警源缺失 |
| 存在目录 | 缺失 | 创建目录软链，`linked` |
| 存在目录 | 已有任意实体 | 保留不动，`kept`；若不是指向预期源的软链则告警 |
| 非目录实体 | 任意 | `skipped`，告警源类型非法 |

链接创建若失败，脚本打印包含目录名与路径的错误并以非零状态退出；已成功创建的其他链接不回滚，因为每项操作独立且可重复执行。

## 测试策略

### Skill RED/GREEN

按 `superpowers:writing-skills` 做基线与前向测试：

- 无 skill：给 Agent 一个 linked worktree 开发任务，观察其是否遗漏共享目录 bootstrap 或采取破坏性覆盖。
- 有 skill：同类任务应先调用脚本，并遵守“只补缺失、保留冲突”的规则。

skill 前向测试不接触真实主仓目录，使用临时 Git 仓库与 worktree。

### 脚本 TDD

新增确定性测试覆盖：

- 主 checkout no-op。
- linked worktree 中两个目标均缺失时创建正确软链。
- 已有普通目录不覆盖。
- 已有错误软链不覆盖。
- 主源缺失时不创建悬空软链。
- `--dry-run` 零写入。
- 从非 Git 目录调用时给出明确错误与非零退出码。

测试使用临时目录创建真实 Git 仓库和 linked worktree，不 mock Git 输出或文件系统。对应测试命令纳入 `pnpm run check`，不留孤儿测试。

## 验收标准

1. project skill 在 `.agents/skills` 与 `.claude/skills` 均可发现，且两个入口指向同一真相源。
2. 在新 linked worktree 开始开发任务时，Agent 召回 skill 并运行脚本。
3. 缺失的 `.tmp`、`node_modules` 链接到主 checkout 对应目录。
4. 任何已有目标均不被覆盖或删除；异常状态有清晰告警。
5. 主源缺失不产生空目录或悬空链接。
6. 新增确定性测试进入 `pnpm run check`，完整静态自洽检查通过。

## 非目标

- 不增加 Git hook，不保证 worktree 创建完成瞬间执行。
- 不自动安装依赖，不创建主 checkout 的 `.tmp` 或 `node_modules`。
- 不处理 `.claude/settings.json` enablement；project skill 发现与宿主插件 enablement 是不同机制。
- 不改变 extension、topology、flow 或消费方仓库配置。

