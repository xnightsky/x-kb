# Dev skills project 安装

`skills-def/dev/` 保存 x-kb 自身开发时使用的 project skills。它们不属于消费侧 `skills-def/cli/`，也不由 `bin/setup-skills.mjs` 安装。

## 安装 `linking-worktree-shared-dirs`

在 x-kb 主 checkout 根执行：

```bash
mkdir -p .agents/skills .claude/skills
ln -s ../../skills-def/dev/linking-worktree-shared-dirs .agents/skills/linking-worktree-shared-dirs
ln -s ../../skills-def/dev/linking-worktree-shared-dirs .claude/skills/linking-worktree-shared-dirs
```

两个相对软链都指向仓内同一份 `SKILL.md`：

- `.agents/skills`：Codex、Pi 及遵循通用 agents skill 目录的宿主。
- `.claude/skills`：Claude Code project skill。

把安装软链提交到仓库后，新 clone 与 linked worktree 会随 checkout 自动获得 project skill。宿主在新会话扫描到 frontmatter，并在开始探索、编码、测试或验证任务时按 description 召回它。

## 检查

```bash
test -L .agents/skills/linking-worktree-shared-dirs
test -f .agents/skills/linking-worktree-shared-dirs/SKILL.md
test -L .claude/skills/linking-worktree-shared-dirs
test -f .claude/skills/linking-worktree-shared-dirs/SKILL.md
```

源码通过软链实时生效，不需要复制或刷新。新增安装后需重启宿主会话，使其重新扫描 project skills。

若目标路径已经存在，不要用 `ln -sfn` 覆盖；先确认它是否为本 skill 的正确安装。卸载时只删除 `.agents/skills/`、`.claude/skills/` 下的安装软链，保留 `skills-def/dev/` 真相源。
