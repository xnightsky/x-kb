# Dev skills project 安装

`skills-def/dev/` 保存 x-kb 自身开发时使用的 project skills。它们不属于消费侧 `skills-def/cli/`，也不由 `bin/setup-skills.mjs` 安装。

## 安装 `linking-worktree-shared-dirs`

在 x-kb 主 checkout 根执行：

```bash
npx skills add ./skills-def/dev \
  --skill linking-worktree-shared-dirs \
  --agent codex \
  --agent claude-code \
  --yes
```

`npx skills` 默认使用 project scope，无需 `--global`：

- 把 skill 安装到 project 的 `.agents/skills/` 规范目录，作为 Codex 的 universal project skill。
- 创建 `.claude/skills/` 到该规范目录的相对软链，供 Claude Code 发现。
- 记录 `skills-lock.json`，便于对账 project skill 状态。

默认安装模式支持 project 软链；不要加 `--copy`，该选项会改为给各 agent 复制独立副本。

把 `npx skills` 生成的 project 安装产物提交后，新 clone 与 linked worktree 会随 checkout 获得该 skill。宿主在新会话扫描到 frontmatter，并在开始探索、编码、测试或验证任务时按 description 召回它。

## 检查

```bash
npx skills list --agent codex --json
npx skills list --agent claude-code --json
```

修改 `skills-def/dev/` 真相源后，重跑同一条 `npx skills add` 命令刷新 project 安装产物。首次安装或刷新后需重启宿主会话，使其重新扫描 project skills。

卸载同样交给 `npx skills`，不要手工删除或覆盖 agent 目录：

```bash
npx skills remove linking-worktree-shared-dirs \
  --agent codex \
  --agent claude-code \
  --yes
```

卸载 project 安装产物时保留 `skills-def/dev/` 真相源。
