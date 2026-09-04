---
status: completed
date: 2026-07-14
design: docs/design/2026-07-14-cli-host-setup-guides.md
---

# CLI 按 AI Coding 宿主拆分接入指南 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将 CLI 接入文档重组为公共基础、Claude Code、Pi、CLI-only 四层，并让所有宿主能力说明与当前 adapter 实现一致。

**Architecture:** `install.md` 只管理 CLI 包，`setup.md` 只管理公共拓扑与宿主导航；三篇 `setup/*.md` 分别拥有宿主安装、运行机制、能力边界与验证。现有 `quickstart.md` 和 `commands.md` 只做入口及命令事实校准，不复制宿主页内容。

**Tech Stack:** Markdown、x-kb CLI、shell/`rg` 静态检查、仓库聚合命令 `pnpm run check`。

对应设计：`docs/design/2026-07-14-cli-host-setup-guides.md`。

---

## 文件结构

- **Create** `docs/guide/cli/setup/claude-code.md` — CC 项目级插件安装、三类 hook、升级和验证。
- **Create** `docs/guide/cli/setup/pi.md` — Pi 项目级 extension、事件、交互命令、升级和验证。
- **Create** `docs/guide/cli/setup/cli-only.md` — Codex/其他未原生适配宿主的手动、全局和项目提示词接入。
- **Modify** `docs/guide/cli/setup.md` — 公共拓扑步骤、总闸、能力矩阵和宿主导航。
- **Modify** `docs/guide/cli/install.md` — 仅保留 CLI 安装、验证和卸载。
- **Modify** `docs/guide/cli/quickstart.md` — 增加 `install → setup → host guide` 入口。
- **Modify** `docs/guide/cli/commands.md` — 校准 CC/Pi 宿主命令说明。

### Task 1: 创建三篇宿主指南

**Files:**
- Create: `docs/guide/cli/setup/claude-code.md`
- Create: `docs/guide/cli/setup/pi.md`
- Create: `docs/guide/cli/setup/cli-only.md`

- [x] **Step 1: 运行结构基线，确认三个目标文件尚不存在**

Run:

```bash
test -f docs/guide/cli/setup/claude-code.md \
  -a -f docs/guide/cli/setup/pi.md \
  -a -f docs/guide/cli/setup/cli-only.md
```

Expected: exit 1，三个文件尚未创建。

- [x] **Step 2: 创建 `setup/claude-code.md`**

页面必须按下列顺序写完整内容：

```markdown
# Claude Code 接入

## 能力与边界
## 前置条件
## 安装项目级插件
## 运行时行为
### SessionStart：菜单只注入一次
### PreToolUse(Bash)：flow 硬闸
### Stop：路由债与停滞催办
## 宿主命令
## 验证
## 升级
## 卸载
```

必须包含：

- 用 `$XKB` 绝对路径注册 marketplace 并安装 `kb@x-kb`。
- `--scope project` 绑定当前目录的提醒。
- 仅承诺 `SessionStart`、`PreToolUse(Bash)`、`Stop`。
- 明确 CC 当前随插件只提供 `/kb:routing-status`，on/off/trace 直接运行 `x-kb`。
- 升级必须 bump `extension/.claude-plugin/plugin.json` 版本、更新 marketplace、卸载重装；`/reload-plugins` 只负责重读新缓存。

- [x] **Step 3: 创建 `setup/pi.md`**

页面必须按下列顺序写完整内容：

```markdown
# Pi 接入

## 能力与边界
## 前置条件
## 安装项目级 extension
## 运行时行为
### context：首次菜单注入
### agent_end：路由债累计
### 下一次 context：提醒注入
## 交互命令
## 验证
## 升级
## 卸载
```

必须包含：

- `pi install "$XKB/extension" -l` 项目级安装。
- 菜单在会话首次 `context` 注入一次。
- `agent_end` 每次用户回应结束检查，提醒在下一次 `context` 注入。
- 交互态提供 `/kb-status`、`/kb-on`、`/kb-off`、`/kb-trace-on`、`/kb-trace-off`。
- 明确当前没有 CC 的 `PreToolUse` 物理硬闸与 flow 停滞催办。
- 升级重跑安装；残留时先卸载再安装。

- [x] **Step 4: 创建 `setup/cli-only.md`**

页面必须按下列顺序写完整内容：

```markdown
# Codex 与其他 CLI-only 宿主接入

## 适用范围与边界
## 前置条件
## 方式一：每个会话手动首次注入
## 方式二：Codex 全局提示词
## 方式三：Codex 项目提示词（推荐）
## 其他 AI Coding 宿主
## 日常使用
## 验证
```

三种模板统一包含以下消费链：

```markdown
接到新任务或进入新阶段时，先运行 `x-kb scenarios`：
- 命令不存在、报拓扑未接入或输出为空：静默跳过；
- 有输出：按语义选择一个场景，运行 `x-kb scenario <id> --print`，按披露的编排链逐跳执行。
```

Codex 全局位置写 `~/.codex/AGENTS.md`，项目位置写仓库根 `AGENTS.md`；明确 Codex 每次启动只构建一次指令链，修改后需新开会话。其他宿主不猜固定规则文件名，只要求写入其官方支持的全局或项目持久提示词入口。

- [x] **Step 5: 验证三篇页面的结构与关键能力**

Run:

```bash
rg -n "^# |^## |SessionStart|PreToolUse|Stop" docs/guide/cli/setup/claude-code.md
rg -n "^# |^## |context|agent_end|kb-status" docs/guide/cli/setup/pi.md
rg -n "^# |^## |手动首次注入|~/.codex/AGENTS.md|项目提示词|静默跳过" docs/guide/cli/setup/cli-only.md
```

Expected: 三条命令均命中对应路径与行号；CC 无 `UserPromptSubmit`，Pi 不声称物理硬闸，CLI-only 同时含三种启动方式。

- [x] **Step 6: 提交宿主指南**

```bash
git add docs/guide/cli/setup/claude-code.md docs/guide/cli/setup/pi.md docs/guide/cli/setup/cli-only.md
git commit -m "docs(cli): 新增按宿主分类的接入指南"
```

### Task 2: 收敛公共安装与接入入口

**Files:**
- Modify: `docs/guide/cli/install.md`
- Modify: `docs/guide/cli/setup.md`
- Modify: `docs/guide/cli/quickstart.md`

- [x] **Step 1: 记录当前漂移基线**

Run:

```bash
rg -n "extension 安装|UserPromptSubmit|每回合重注|玩法 A|玩法 B" \
  docs/guide/cli/install.md docs/guide/cli/setup.md
```

Expected: 命中 `install.md` 的 extension 章节及 `setup.md` 的旧玩法、每回合重注表述。

- [x] **Step 2: 精简 `install.md`**

保留以下章节：

```markdown
# 安装 x-kb CLI
## 方式一：npm 全局安装（推荐）
## 方式二：pnpm 全局链接
## 方式三：npx 临时调用
## 验证安装
## 下一步
## 卸载
```

删除 CC/Pi extension 安装、升级和卸载正文；“下一步”链接到 `setup.md`，说明原生 adapter 在选择宿主后安装。

- [x] **Step 3: 重写 `setup.md` 为公共入口**

保留当前公共拓扑起底与总闸语义，结构调整为：

```markdown
# 在你的仓库里接入 x-kb
## 接入流程
## 1. 安装 CLI
## 2. 起底运行时拓扑
## 3. 验证并开启总闸
## 4. 选择 AI Coding 宿主
## 后续：配置消费方拓扑
```

“选择 AI Coding 宿主”放入设计文档中的能力矩阵，并分别链接：

```markdown
- [Claude Code](setup/claude-code.md)
- [Pi](setup/pi.md)
- [Codex 与其他 CLI-only 宿主](setup/cli-only.md)
```

- [x] **Step 4: 更新 `quickstart.md` 的首次接入入口**

在导语后增加最短导航：

```markdown
首次接入请先完成 [`install.md`](install.md) 的 CLI 安装，再按
[`setup.md`](setup.md) 初始化拓扑并选择 Claude Code、Pi 或 CLI-only 宿主指南。
```

不在 quickstart 重复任何 adapter 安装命令。

- [x] **Step 5: 验证公共页面完成去宿主化**

Run:

```bash
! rg -n "UserPromptSubmit|每回合重注|玩法 A|玩法 B|extension 安装" docs/guide/cli/setup.md docs/guide/cli/install.md
rg -n "setup/claude-code.md|setup/pi.md|setup/cli-only.md" docs/guide/cli/setup.md
```

Expected: 第一条无命中并 exit 0；第二条命中三个宿主页链接。

- [x] **Step 6: 提交公共入口调整**

```bash
git add docs/guide/cli/install.md docs/guide/cli/setup.md docs/guide/cli/quickstart.md
git commit -m "docs(cli): 收敛公共安装与宿主导航"
```

### Task 3: 校准命令说明并完成全量验证

**Files:**
- Modify: `docs/guide/cli/commands.md`
- Modify: `docs/plans/2026-07-14-cli-host-setup-guides.md`

- [x] **Step 1: 修正 `commands.md` 的宿主命令口径**

把 `enable` / `disable` 与 trace 章节中的“配套 Claude slash 命令”改为：

- CC 插件当前随包只提供 `/kb:routing-status`；开关与 trace 直接运行对应 `x-kb` 命令。
- Pi 交互态提供 `/kb-status`、`/kb-on`、`/kb-off`、`/kb-trace-on`、`/kb-trace-off`。
- 宿主接入细节统一链接 `setup/claude-code.md` 与 `setup/pi.md`。

- [x] **Step 2: 检查 Markdown 相对链接**

Run:

```bash
node - <<'NODE'
const fs = require('fs');
const path = require('path');
const root = 'docs/guide/cli';
const files = [];
function walk(dir) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    const s = fs.statSync(p);
    if (s.isDirectory()) walk(p);
    else if (p.endsWith('.md')) files.push(p);
  }
}
walk(root);
const bad = [];
for (const file of files) {
  const text = fs.readFileSync(file, 'utf8');
  for (const m of text.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) {
    const href = m[1];
    if (/^(?:https?:|#|mailto:)/.test(href)) continue;
    const target = href.split('#')[0];
    if (target && !fs.existsSync(path.resolve(path.dirname(file), target))) bad.push(`${file}: ${href}`);
  }
}
if (bad.length) { console.error(bad.join('\n')); process.exit(1); }
console.log(`OK ${files.length} markdown files: relative targets exist`);
NODE
```

Expected: `OK <N> markdown files: relative targets exist`，exit 0。

- [x] **Step 3: 检查已知漂移表述**

Run:

```bash
! rg -n "UserPromptSubmit|每回合重注|玩法 A|玩法 B|Pi.*物理硬闸|Codex.*无 hooks" docs/guide/cli
rg -n "SessionStart|PreToolUse|Stop" docs/guide/cli/setup/claude-code.md
rg -n "context|agent_end" docs/guide/cli/setup/pi.md
```

Expected: 失真搜索无命中；CC/Pi 事件搜索命中对应宿主页。

- [x] **Step 4: 运行仓库检查与 diff 检查**

Run:

```bash
pnpm run check
git diff --check
```

Expected: `pnpm run check` exit 0；`git diff --check` 无输出。

- [x] **Step 5: 更新计划状态与证据**

把 frontmatter `status` 改为 `completed`，勾选全部步骤，并在本文末尾写入实际验证命令及结果。仅记录本任务文件，不吸收工作树中其他用户改动。

- [x] **Step 6: 提交校准与计划收口**

```bash
git add docs/guide/cli/commands.md docs/plans/2026-07-14-cli-host-setup-guides.md
git commit -m "docs(cli): 校准宿主命令并完成接入文档验收"
```

## Decision Log

- 2026-07-14：分类依据定为“x-kb 原生 adapter 支持”，不按宿主是否拥有 hooks 分类。
- 2026-07-14：公共入口保留 `setup.md`，宿主页放入 `setup/` 子目录。
- 2026-07-14：Codex/CLI-only 同时提供手动首次注入、全局规则、项目规则；项目规则为推荐路径。
- 2026-07-14：文档按当前实现陈述 CC slash 能力，不在本任务补实现。

## Evidence

- 设计已批准并固化：`docs/design/2026-07-14-cli-host-setup-guides.md`（commit `76fd55b`）。
- CC 事件注册真相源：`extension/claude/hooks/hooks.json`。
- Pi 事件与交互命令真相源：`extension/pi/index.mjs`。
- 现状搜索已确认 `install.md` / `setup.md` 混有 extension 安装、旧玩法与 `UserPromptSubmit` 漂移表述。
- 新增三篇宿主指南：commit `de6176d`。
- 公共安装与宿主导航收敛：commit `f74d5cc`。
- Markdown 相对链接检查通过：`OK 15 markdown files: relative targets exist`。
- 已知漂移搜索无命中：旧玩法、每回合重注、旧 CC/Pi slash 承诺均已移除。
- 最终 `pnpm run check` exit 0；保留 3 个既有旧计划缺 status frontmatter 警告，Errors 为 0。
- 最终 `git diff --check` 无输出。

## Verify

- `pnpm run check`
- Markdown 相对链接检查
- 已知漂移表述搜索
- `git diff --check`
