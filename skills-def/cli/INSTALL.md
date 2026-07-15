# skills-def/cli — 入口 skill 安装（方式 A：装宿主 · 描述触发）

`cli/` 组是 x-kb 的**消费侧入口 skill**。装到宿主全局 skill 目录后，AI 在**任意仓库**遇到「仓库知识召回 / 计划落地 / 外部源查证 / 文档体检」时，按 `description` 触发它；它只做「触发 + 指路」，把权威用法交给 `x-kb skills get core`。

与 `skills/` 组（kb-* 领域 skill，就地消费、**不装宿主**——见 [`../skills/INSTALL.md`](../skills/INSTALL.md)）走**不同安装方式**。

## 概念分层

| 路径 | 角色 | 是否入仓 |
| --- | --- | --- |
| `skills-def/cli/<name>/SKILLS.md` | **真相源**：入口 skill 源码（随 CLI 版本走） | ✅ 入仓 |
| `~/.claude/skills/<name>/SKILL.md` + `~/.agents/skills/<name>/SKILL.md` | **安装产物**：脚本拷贝生成，供宿主 AI 全局发现 | ❌ 各机各装 |

> 源用 `SKILLS.md`（与本仓 kb-* 一致）；安装产物落为 `SKILL.md`（宿主发现约定）——脚本自动改名。

## 安装

```bash
pnpm setup:skills -g                 # global × [agents, claude-code]
pnpm setup:skills -g -a claude-code  # global，只 Claude Code
pnpm setup:skills -p ../repo         # project：装进某个仓的 skill 根
pnpm setup:skills -g --dry-run       # 只看计划
```

遍历 `skills-def/cli/` 下每个含 `SKILLS.md` 的子目录，按选定 **agent × scope** 拷贝到对应 skill 根（覆盖旧产物，`SKILLS.md`→`SKILL.md`）。纯 Node、跨平台、零依赖。

**agent 维度**（对齐 `npx skills` 词汇，`-a` 多选、`'*'`=全部）：

| id | project 根 | global 根 | 谁读 |
| --- | --- | --- | --- |
| `agents`（默认） | `.agents/skills` | `~/.agents/skills` | 通用（Pi 实测＋遵守 `.agents` 协议者） |
| `claude-code`（默认） | `.claude/skills` | `~/.claude/skills` | Claude Code 专属 |
| `pi` | `.pi/skills` | `~/.pi/agent/skills` | Pi 私有（可选；`agents` 已覆盖 Pi 发现） |

**scope 维度**（`-g`/`-p` 二选一，**必选、无默认** —— 强制显式决策，避免误装到非预期层）：`-g/--global` 装 agent 的 HOME 根 / `-p/--project` 装 `<目标仓>/…`（目标仓默认 cwd）。agent 默认 `agents claude-code`（`~/.agents/skills` + `~/.claude/skills`），故 `-g` 即等于历史两根，零回归。

**前置**：`x-kb` bin 已全局可用（`npm link` 或全局安装）——入口 skill 的 guard 与指路都靠它。

## 生效

1. 跑 `pnpm run skills:install`。
2. **重启 AI 会话**（重新扫描全局 skill 目录）。
3. 之后在**任意仓**，匹配场景下 AI 召回该 skill → 跑 `x-kb skills get core` 照做。
4. 未接 x-kb 的仓：skill 内 guard（`x-kb scenarios` 报「拓扑文件不存在」）令其**自熄火**，不强用。

## 排错

- **装完看不到**：确认已重启会话；确认 `~/.claude/skills/<name>/SKILL.md` 存在且 frontmatter 合法。
- **改了不生效**：产物是拷贝，改 `skills-def/cli/` 后必须重跑 `pnpm run skills:install`，别手改 `~/.claude/skills/` 或 `~/.agents/skills/`。
