# Worktree 共享目录开发 Skill 设计

## 目标

用 project skill 指导 Agent 在开始开发任务时，让 linked worktree 复用主 checkout 的 `.tmp` 与 `node_modules`。实现只包含 Markdown，不增加脚本、Git hook或运行时依赖。

该行为属于 x-kb 自身开发环境 bootstrap，不进入 `bin/setup-extension.mjs` 或消费侧 `bin/setup-skills.mjs`。

## 文件

```text
skills-def/dev/
├── install.md
└── linking-worktree-shared-dirs/
    └── SKILL.md
```

`SKILL.md` 是唯一行为真相源；`install.md` 说明如何用 `npx skills` 从本地 `skills-def/dev` 安装到 project scope 的 Codex 与 Claude Code skill 目录。project 安装产物提交后，新 clone 与 linked worktree 会随 checkout 获得 skill，宿主在开发任务匹配 description 时自动召回。

## 行为

Agent 在完成仓库规则读取后、开始探索或编码前：

1. 用 Git 命令识别当前 checkout、主 checkout、linked worktree 与 submodule。
2. 主 checkout 中直接 no-op。
3. linked worktree 中依次检查 `.tmp` 与 `node_modules`。
4. 主源必须是现有目录；否则跳过告警，不创建空目录或悬空链接。
5. worktree 目标只有完全缺失时才链接到主源的绝对路径。
6. 普通目录、文件、正确/错误/悬空软链均保留不动并报告。
7. 新链接用 `test -L` 与 `readlink` 验证，然后继续原任务。

## 决策表

| 主 checkout 源 | 当前 worktree 目标 | 动作 |
| --- | --- | --- |
| 缺失或不是目录 | 任意 | `skipped`，告警 |
| 现有目录 | 完全缺失 | 创建软链，`linked` |
| 现有目录 | 任意已有实体或软链 | 保留不动，`kept` |

## 验收

- Skill 的触发描述覆盖探索、编码、测试与验证任务。
- 指令能从任意 linked worktree 定位主 checkout，不依赖 `.worktrees/` 固定布局。
- 缺失项被链接；已有项与主源缺失都不产生破坏性变更。
- 安装文档说明 `npx skills` 的 project 安装、刷新、检查、安全卸载，以及提交后随 worktree 分发和重启会话生效。

## 非目标

- 不保证 `git worktree add` 返回瞬间执行；召回由宿主匹配开发任务触发。
- 不写确定性脚本或仓内测试，不安装依赖。
- 不修改 extension、topology、flow 或下游消费者配置。
