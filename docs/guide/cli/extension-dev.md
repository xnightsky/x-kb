# x-kb extension 开发与迭代（给维护者）

面向**改 x-kb 宿主 extension** 的人（Claude Code／Codex 插件 + Pi extension + Kimi 插件）：改 `extension/` 源、强刷安装、反复迭代测试。
**消费方怎么接入**（装已发布的 x-kb）见 [`setup/claude-code.md`](setup/claude-code.md) / [`setup/codex.md`](setup/codex.md) / [`setup/pi.md`](setup/pi.md)；extension 组件总览见 [`../../../extension/README.md`](../../../extension/README.md)。

## 核心坑：Claude marketplace 是全局注册表（隔离双项目实测确认）

Claude Code 的 marketplace **按名字全局单例**，存于 `~/.claude/plugins/known_marketplaces.json`；项目级 `extraKnownMarketplaces` **只记录、不参与路径解析**。

- `claude plugin marketplace add <path>`（**任何 scope**）都会把全局 `x-kb` → 该 path，**last-write-wins**。
- `claude plugin install` **从全局注册表解析源**，按 (项目, 版本) 缓存到 `~/.claude/plugins/cache/x-kb/kb/<version>/`；旧缓存把冲突藏住，直到该项目**重装 / `--refresh`** 才重解析。

**推论**：从 `.worktrees/<branch>/extension` 做**持久装**，会把全局 `x-kb` 悄悄指到 worktree —— 规范仓下次 refresh 就静默拉到 worktree 版（跨项目冲突）。

**规矩**：持久装（project/user）**只用规范源** `/path/to/x-kb/extension`（main checkout），别用 `.worktrees/*`。误 clobber 后把 `known_marketplaces.json` 的 `path` + `installLocation` 改回规范源即还原。

> Pi 侧按**路径**记 settings（`-l` 项目 / 无 `-l` 全局），**无此全局冲突**。

## 跨 worktree 接入：install 与 enablement 两条正交轴（Claude v2.1.200+）

> 上一节的「规范源」是 marketplace **来源**（插件代码从哪来）；本节是安装/启用**机制**（装进哪、开关在哪）——两个正交的轴，别混。

一个消费仓有多个 git worktree 时（主 checkout `<repo>` + 若干 worktree `<wt-a>`、`<wt-b>`），Claude v2.1.200+ 对 worktree 的处理可拆成两条互不相干的轴：

**轴一：install 传播 = 自动、全 worktree**
`claude plugin install` 的 install 记录落在 `~/.claude/plugins/`（全局），插件 bytes 在 `~/.claude/plugins/cache/`。Claude v2.1.200+ 能识别同 repo 的多个 worktree 共享同一份 `.git`，因此 install 记录一旦建立，对该 repo 的**所有 worktree 都生效**。在 `<repo>`、`<wt-a>` 或 `<wt-b>` 里执行 project-scope install，结果都一样：同 repo 的每个 worktree 都被视为"已安装"。

**轴二：enablement 开关 = per-worktree 的 `.claude/settings.json`**
插件是否真正加载，由执行 `claude` 时**当前目录**对应的 `.claude/settings.json` 里的 `enabledPlugins` 决定。每个 worktree 的 `.claude/settings.json` 是各自独立的文件（通常被 gitignore，不随 git 分发）。因此，install 传播到位 ≠ 插件在每个 worktree 都打开。

> 一手依据：官方 `worktrees.md`（标 min-version 2.1.200）："Plugins installed at project scope from the main checkout also load in worktrees of the same repository..." 这里的 "load" 应理解为 install 记录的 worktree-aware 传播；enablement 仍由各自 worktree 的 settings 决定。

### 原理：两条轴怎么交互

1. **install 记录全局一份**：`~/.claude/plugins/` 与 git 状态无关，同 repo 的任一 worktree 执行 install 都会让整个 repo 的 worktree 获得 install 资格。
2. **enablement 闸在每个 worktree 自己的 `.claude/settings.json`**：`<repo>/.claude/settings.json`、`<wt-a>/.claude/settings.json`、`<wt-b>/.claude/settings.json` 相互独立。claude 从磁盘读这些文件，**不理会 gitignore**（git 跟踪与否都读）。
3. 所以：
   - 若 `.claude/*.json` 被 gitignore，每个 worktree 必须各自补 `enabledPlugins: { "kb@x-kb": true }`。
   - 若想让所有 worktree 自动生效，取消 gitignore 并 commit `.claude/settings.json`，git 会把 `enabledPlugins` checkout 进每个 worktree。

```text
   ~/.claude/plugins/                              ← install 记录：全局一份，worktree-aware
   ~/.claude/plugins/cache/<mkt>/<plugin>/<ver>/   ← 插件 bytes：全局一份
          ▲
          │ 同一 repo 的任一 worktree install 后，记录对所有 worktree 生效
          │
  ┌───────┴──────────────────────────────────────────────────┐
  │   一个 git 仓库（共享同一份 .git：对象库 + refs）         │
  │                                                           │
  │   <repo>/          主 checkout                            │
  │     ├─ .claude/settings.json ── enabledPlugins: 插件 ✔   │  ← 只控制主 checkout
  │     │                                                     │
  │     │  各 worktree 的 .claude/settings.json 相互独立       │
  │     │  （gitignore 时内容不共享，各自维护）                │
  │     │                                                     │
  │   <wt-a>/          worktree A                             │
  │     ├─ .claude/settings.json ── enabledPlugins: 插件 ✔/✗  │  ← 只控制 <wt-a>
  │     │                                                     │
  │   <wt-b>/          worktree B                             │
  │     └─ .claude/settings.json ── enabledPlugins: 插件 ✔/✗  │  ← 只控制 <wt-b>
  └───────────────────────────────────────────────────────────┘
```

### 实验证据

构造：一个 worktree `<wt-a>`，topology 经 `.tmp` symlink 共享，install 传播到位（`user-scope` 被关闭）。仅摘掉 `<wt-a>` 自己 `.claude/settings.json` 里的 `enabledPlugins`：

- 摘掉 → 在该 worktree 起新 claude 会话，`SessionStart` 菜单从「有 x-kb 场景」变「无」。
- 放回 → 菜单恢复。

这说明 **install 传播与 enablement 是正交的两件事**：install 已经全局/全 worktree 存在，但插件是否出现取决于**本 worktree 的 `.claude/settings.json`**。

### 实际影响

- 想让每个 worktree 都自动打开：把 `.claude/settings.json` 解除 gitignore 并提交，让每个 worktree 通过 git checkout 得到 `enabledPlugins`。
- 想让各 worktree 独立控制：保持 gitignore，每个 worktree 各自 `claude plugin install kb@x-kb --scope project`（或手工写 settings.json）。注意这并不会改变 install 状态（install 早已全 repo 传播），只是给本 worktree 写了 enablement 开关。
- 最省事：`--scope user` 全局装一次，覆盖所有仓/所有 worktree（footprint 靠 topology 存在性守卫兜底）。

### 脚本防守 + 一键铺开（`bin/setup-extension.mjs`）

- **拦截**：对 worktree 目标做 `--host claude` 的持久 `--scope project` 装时**拦下**，提示改指主 checkout（或 `--scope user` / `--dev`）。pi 无 worktree 传播，此拦截只针对 claude。
- **`--broadcast`**（仅 `--scope project`，从 repo 家族任一目录跑）**一键把家族铺齐**：
  - claude 只装**主 checkout**（v2.1.200+ 的 install 记录自动传播全 worktree）；
  - 对每个非主 worktree 先跑一次 `claude plugin uninstall --scope project`（幂等·未装即良性失败），**自动清掉先前错装进 worktree 的 claude project 装**；
  - pi 逐 worktree `-l` 装（pi 无传播）；每 worktree 各建/校验 topology。
- **已知 footgun**：`--refresh` 会先执行 `claude plugin disable kb@x-kb`，claude 的 disable 按插件 ID 生效、**不区分 scope**，会顺手关掉同一机器的 `user-scope` 兜底。在 `--broadcast` 场景下应避免带 `--refresh`，或明确提示 user-scope 兜底会被关掉。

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

## Codex loop：隔离 `CODEX_HOME`，不碰真实用户 plugin

Codex 没有 Claude Code 的 `--plugin-dir` 等价入口。维护 worktree/dev 版时，`--dev --host codex` 只创建／校验目标 topology，并打印一组使用**同一个隔离 `CODEX_HOME`** 的命令；它不会修改真实 Codex home，也不会复制认证：

```bash
node "$XKB/bin/setup-extension.mjs" <目标仓> --host codex --dev
```

按输出执行前先创建隔离 home。下面以 POSIX shell 展示同一组 add/login/start 命令；PowerShell 请直接复制安装器为当前平台渲染的命令：

```bash
CODEX_DEV_HOME=/path/to/isolated-codex-home
mkdir -p "$CODEX_DEV_HOME"

CODEX_HOME="$CODEX_DEV_HOME" codex plugin marketplace add "$XKB/extension"
CODEX_HOME="$CODEX_DEV_HOME" codex plugin add kb@x-kb

# 隔离 home 没有认证时，在这个 home 单独登录；禁止复制真实 auth.json
CODEX_HOME="$CODEX_DEV_HOME" codex login
CODEX_HOME="$CODEX_DEV_HOME" codex
```

进入隔离 Codex 后运行 `/hooks`，逐项审查并信任 `SessionStart`、`PreToolUse(Bash)`、`Stop`，再新开线程做 bootstrap／gate／Stop 回放。

改源后在同一隔离 home 强刷 cache：

```bash
CODEX_HOME="$CODEX_DEV_HOME" codex plugin remove kb@x-kb
CODEX_HOME="$CODEX_DEV_HOME" codex plugin add kb@x-kb
```

刷新后 hooks bytes 已变，必须重新 `/hooks` 审查并信任，再新开线程。清理隔离环境时可先运行：

```bash
CODEX_HOME="$CODEX_DEV_HOME" codex plugin remove kb@x-kb
```

随后仅删除你明确创建的隔离 home；不要让脚本猜测或清理真实 `CODEX_HOME`。无 token 的 CLI 安装闭环用 `pnpm run ittest:codex-plugin`，真模型回放用 `pnpm run ittest:token:codex-hooks`，后者还需要人工信任证据，缺失时应报告 SKIP。

## 核实宿主 API（改 adapter 前的第一步，两个坑）

要判断「某宿主能不能挂这个事件 / 拦这个工具」时，**以本机实装包的类型定义为准**。两个坑各坑过一次：

**坑一：同名包多版本共存，别读错那份。** 机器上常有多份 `@earendil-works/pi-coding-agent`——
若干工具包各自嵌套旧版（如 `@capyup/pi-goal` 下的 `0.74.0`），实装版在 `<nvm>/node_modules/` 顶层。
随手 `find` 到的第一份很可能是旧的，据此会误判「新 API 不存在」。先按版本排序定位：

```bash
find <nvm-root> -type d -name "pi-coding-agent" 2>/dev/null | while read d; do
  echo "$(grep -m1 '\"version\"' "$d/package.json" | tr -d ' \",' | cut -d: -f2)|$d"
done | sort -rV | head -3     # 取第一行 = 实装版
```

**坑二：DeepWiki 索引仓库 main，与本机实装可能不同代。** 它答「某 API 不存在」时不等于本机没有。
实测案例：DeepWiki 称 `agent_settled` 未经 `pi.on()` 暴露、只是 AgentHarness 内部事件，
而实装 0.80.6 的 `dist/core/extensions/types.d.ts` 明写 `on(event: "agent_settled", …)`。
**结论：DeepWiki 适合问「设计意图 / runtime 怎么串」，「这台机器上能不能用」以本地类型定义为准。**

判可订阅事件的全集，直接读实装包：

```bash
grep -n 'on(event: "' "$PKG/dist/core/extensions/types.d.ts"
```

## 两条 loop 怎么选

| 你在干嘛 | 用 |
| --- | --- |
| 改 worktree/dev 版、快速试 | **`--dev`**（会话加载，零污染，改完重启会话即生效） |
| 改 Codex worktree/dev 版 | **`--dev --host codex`**（隔离 `CODEX_HOME` 的 add/login/start 指引） |
| 必须验证「持久装」这条真实路径 | **`--refresh`**（disable→install 强刷；**仅规范源**，别 worktree） |
| 必须验证 Codex 真实用户级持久装 | **`--refresh --host codex`**（remove→add；先接受用户级影响） |
| 发版给消费方 | bump `extension/.claude-plugin/plugin.json` 的 `version`，正常 install |

## 版本号 vs 刷新

Claude 与 Codex 两份 `plugin.json` 的 `name` / `version` 必须保持一致；版本只在**发版**时 bump（消费方靠它判更新）。**迭代中不必 bump**：`--refresh` 强刷或 `--dev` 隔离加载都能带出最新源、缓存按需重拷。
