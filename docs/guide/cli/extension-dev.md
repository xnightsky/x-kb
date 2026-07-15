# x-kb extension 开发与迭代（给维护者）

面向**改 x-kb 宿主 extension** 的人（Claude Code 插件 + Pi extension）：改 `extension/` 源、强刷安装、反复迭代测试。
**消费方怎么接入**（装已发布的 x-kb）见 [`setup/claude-code.md`](setup/claude-code.md) / [`setup/pi.md`](setup/pi.md)；extension 组件总览见 [`../../../extension/README.md`](../../../extension/README.md)。

## 核心坑：Claude marketplace 是全局注册表（隔离双项目实测确认）

Claude Code 的 marketplace **按名字全局单例**，存于 `~/.claude/plugins/known_marketplaces.json`；项目级 `extraKnownMarketplaces` **只记录、不参与路径解析**。

- `claude plugin marketplace add <path>`（**任何 scope**）都会把全局 `x-kb` → 该 path，**last-write-wins**。
- `claude plugin install` **从全局注册表解析源**，按 (项目, 版本) 缓存到 `~/.claude/plugins/cache/x-kb/kb/<version>/`；旧缓存把冲突藏住，直到该项目**重装 / `--refresh`** 才重解析。

**推论**：从 `.worktrees/<branch>/extension` 做**持久装**，会把全局 `x-kb` 悄悄指到 worktree —— 规范仓下次 refresh 就静默拉到 worktree 版（跨项目冲突）。

**规矩**：持久装（project/user）**只用规范源** `/path/to/x-kb/extension`（main checkout），别用 `.worktrees/*`。误 clobber 后把 `known_marketplaces.json` 的 `path` + `installLocation` 改回规范源即还原。

> Pi 侧按**路径**记 settings（`-l` 项目 / 无 `-l` 全局），**无此全局冲突**。

## 迭代 loop ①：改源 → 强刷安装（测「持久装」这条真实路径）

`claude plugin install` 对**同版本已装**是 no-op（不刷新）。改了 `extension/` 源又不想 bump 版本，用 **`--refresh`**（= `disable` busting 缓存 → `install` 重解析重拷）：

```bash
node "$XKB/bin/setup-extension.mjs" <目标仓> --refresh --host claude
# 等价手工：
claude plugin disable kb@x-kb && claude plugin install kb@x-kb --scope project   # 或 --scope user
```

**实测**：改源（不 bump 版本）后 `disable→install`，缓存 `…/cache/x-kb/kb/<ver>/` **被重拷成新内容**（marker 0→1）。所以强刷 loop 可行、无需版本号递增。刷新后**重启宿主会话**（或 `/reload-plugins`）令 CC 重读。

## 迭代 loop ②：`--dev` 会话加载（更轻，零全局污染，测 worktree 版首选）

不持久装，直接会话内加载源目录 —— 改完重启会话即生效，无需 install/refresh、**不碰 marketplace**：

```bash
node "$XKB/bin/setup-extension.mjs" <目标仓> --dev   # 建 topology + 吐下面两条命令（已带 KB_CLI_PATH= 前缀）
KB_CLI_PATH="$XKB/cli/kb-cli.mjs" claude --plugin-dir "$XKB/extension"      # claude：会话内加载 + 重定向 CLI
KB_CLI_PATH="$XKB/cli/kb-cli.mjs" pi -e "$XKB/extension/pi/index.mjs"       # pi：同理
```

**实测**（marker）：`--plugin-dir` 加载的是**该目录当前内容**、SessionStart 注入到达模型，与持久装行为一致。因它天然避开上面的全局 clobber，**测 worktree/dev 版走这条**。代价：每次起会话带 flag。

> **为什么带 `KB_CLI_PATH=`**：`--plugin-dir` / `-e` 只加载 worktree 的 **extension/hook**，管不到「模型在 bash 里敲的 `x-kb`」——那条命令经宿主快照 PATH 恒解析到全局（= 规范仓）CLI。`KB_CLI_PATH` 指向 worktree 的 `cli/kb-cli.mjs` 后，全局 CLI 在入口**蹦床重执**到它（该变量随启动 env 存活进 CC bash 工具，不被快照的 `export PATH` 洗掉），于是模型敲的 `x-kb` 也命中被测 dev 码。hook / pi 的 spawn 同认此变量。变量指错时全局 CLI 会 stderr 告警并回退跑自身，不会静默假红。验证 tell：对已知场景跑 `x-kb scenario <id> --json`，`resolved_path` 带 worktree 前缀即重定向生效。

## 两条 loop 怎么选

| 你在干嘛 | 用 |
| --- | --- |
| 改 worktree/dev 版、快速试 | **`--dev`**（会话加载，零污染，改完重启会话即生效） |
| 必须验证「持久装」这条真实路径 | **`--refresh`**（disable→install 强刷；**仅规范源**，别 worktree） |
| 发版给消费方 | bump `extension/.claude-plugin/plugin.json` 的 `version`，正常 install |

## 版本号 vs 刷新

`plugin.json` 的 `version` 只在**发版**时 bump（消费方靠它判更新）。**迭代中不必 bump**：`--refresh` 强刷或 `--dev` 会话加载都能带出最新源、缓存按需重拷。
