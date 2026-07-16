---
name: linking-worktree-shared-dirs
description: Use when starting repository exploration, coding, testing, or validation in this project, especially when the current checkout may be a Git linked worktree whose .tmp or node_modules is absent.
---

# Linking Worktree Shared Directories

在完成仓库根规则读取后、开始开发动作前，检查当前 checkout 是否需要共享主 checkout 的开发目录。

## 操作

1. 运行 `git rev-parse --show-toplevel --git-dir --git-common-dir` 与 `git rev-parse --show-superproject-working-tree`，确认当前目录属于 Git 仓库且不是 submodule。
2. 运行 `git worktree list --porcelain`。把第一条 `worktree <path>` 作为主 checkout；把 `git rev-parse --show-toplevel` 作为当前 checkout。
3. 若当前 checkout 就是主 checkout，报告 no-op 并继续原任务。
4. 若当前是 linked worktree，依次处理 `.tmp`、`node_modules`：
   - 主 checkout 的同名源不是现有目录：跳过并告警；不得创建源目录或悬空软链。
   - 当前 worktree 的目标满足 `test -e` 或 `test -L`：保留并报告；不得删除、移动、覆盖或修复，即使它是错误/悬空软链。
   - 仅当源是目录且目标完全缺失时，运行 `ln -s "<主 checkout>/<名称>" "<当前 checkout>/<名称>"`。
5. 对新链接运行 `test -L` 与 `readlink`，确认其指向预期绝对路径。
6. 汇报每项结果：`linked`、`kept` 或 `skipped`，然后继续原开发任务。

## 安全边界

- 只补缺失项，绝不覆盖已有实体。
- 不运行依赖安装，不修改主 checkout 内容。
- Git 探测失败或链接创建失败时停止 bootstrap，报告命令、路径和错误；不要猜测主 checkout。
