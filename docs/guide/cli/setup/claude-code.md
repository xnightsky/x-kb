# Claude Code 接入

Claude Code 是 x-kb 当前提供原生适配的宿主之一。项目级插件负责在会话开始时投递 CLI 当前 core + 场景 bootstrap、在标准 flow 推进点执行物理硬闸，并在回合结束时检查路由债与停滞实例。

## 能力与边界

| 能力 | Claude Code 适配状态 |
|---|---|
| 启动 bootstrap | `SessionStart` 注入一次；core 失败时 menu-only 降级 |
| flow 物理硬闸 | `PreToolUse(Bash)` 拦截未过闸的标准 `x-kb flow next` |
| 路由债提醒 | `Stop` 检查；默认仅记账，`KB_DEBT_EMIT=1` 才输出 staleness 提醒 |
| flow 停滞催办 | `Stop` 检查；默认开启，`KB_FLOW_NUDGE=0` 可关闭 |
| CLI 动词 | 直接运行 `x-kb flow list` / `enable` / `disable` / `trace-on` / `trace-off` |

插件不会替 AI 选择场景。完整 bootstrap 到达后，由 AI 按任务语义选择，第一条主动 x-kb 命令直接运行 `x-kb scenario <id> --json`，再原样执行返回的 `next_action`。

## 前置条件

先完成公共 [`setup.md`](../setup.md)：

1. `x-kb --help` 可运行。
2. 目标仓已有运行时 `.kb-topology.yaml`。
3. `x-kb validate` 通过。
4. `x-kb enable` 已开启路由总闸。

还需要本机已安装 `claude` CLI。

## 安装项目级插件

`--scope project` 绑定**执行命令时所在的目录**。先记住 x-kb 源码位置，再进入需要启用插件的目标仓：

```bash
# 在 x-kb 源码目录记录绝对路径
cd /path/to/x-kb
XKB=$(pwd)

# 进入要接入 x-kb 的仓库
cd /path/to/target-repo
claude plugin marketplace add "$XKB/extension" --scope project
claude plugin install kb@x-kb --scope project
```

只有在目标仓就是 x-kb 源仓时，`./extension` 才指向正确位置；其他仓一律使用 `$XKB/extension` 或等价绝对路径。插件安装态写入该仓的 `.claude/settings.json`，属于每台机的项目级状态，不应提交到仓库。

> 上面手工两条的等价一键：`node "$XKB/bin/setup-extension.mjs" [目标仓]`（自动拼绝对 `extension` 路径、探测 claude/pi、建并校验 topology）。选项 `--scope project|user`、`-H/--host`、`-r/--refresh`、`--dev`、`-n/--dry-run`，详见 `--help`。

## 范围：project / user（跨 worktree 一次覆盖）

scope 决定装多广（一键 `--scope`，或手工 `claude plugin install --scope`）。对 Claude 而言，要分清两条正交的轴：

| 轴 | 机制 | 落点 | 覆盖范围 |
| --- | --- | --- | --- |
| **install** | `claude plugin install` | `~/.claude/plugins/` + cache | v2.1.200+ 对同 repo 全部 worktree 生效 |
| **enablement** | `.claude/settings.json` 里的 `enabledPlugins` | 各 worktree 自己的 `.claude/settings.json` | 只控制当前目录/worktree |

| scope | 落点 | 覆盖范围 |
| --- | --- | --- |
| `project`（默认） | 该仓 `.claude/settings.json`（一个 projectPath） | 该目录；**enablement 只写这里** |
| `user` | 用户级 settings（**无 projectPath**） | **所有仓 / 所有 worktree**，装一次遍地可见 |

**跨一堆 worktree 用 x-kb，两条路：**

- **`--scope project` 装在「主 checkout」**：v2.1.200+ 的 install 记录会传播到同 repo 全部 worktree，但 **enablement（`enabledPlugins`）是 per-worktree 的**。如果消费仓把 `.claude/*.json` gitignore 了，每个 worktree 还要各自补 `enabledPlugins`，或取消 gitignore 并 commit `.claude/settings.json` 让 git 自动分发到所有 worktree。**建议从主 checkout 执行 install**，避免各 worktree 的 enablement 文件乱成多份——`bin/setup-extension.mjs` 对 worktree 目标的 claude 持久 project 装会**拦下**、改指主 checkout。原理/图/易错见 [`../extension-dev.md`](../extension-dev.md)「跨 worktree 接入」。
- **`--scope user`**：全局装一次，`repo` 及全部 `.worktrees/*` 都可见（不想区分主/子 checkout 时用；footprint 靠 topology 存在性守卫兜底）。

pi 侧 `--scope user` = 全局装（`pi install <ext>`，无 `-l`）；pi 按路径记 settings、无 worktree 传播。claude/pi 的 user 级装与卸载均实测对称。

> **已知 footgun**：`--refresh` 会先做 `claude plugin disable kb@x-kb`，该 disable 按插件 ID 生效、**不区分 scope**，会顺手关掉同一机器的 `user-scope` 兜底。`--broadcast` 时应避免带 `--refresh`；单 worktree 强刷后若依赖 user-scope 兜底，需检查并重开。

> **改 extension 源、迭代插件本身？** 那是开发者路径（marketplace 全局注册表的坑、`--refresh` 强刷 loop、`--dev` 会话加载），单独见 [`../extension-dev.md`](../extension-dev.md)——本页只管消费方接入。

## 运行时行为

### SessionStart：bootstrap 只注入一次

新会话开始时，插件依次运行 `x-kb skills get core --json` 与 `x-kb scenarios --json`，把 CLI 当前协议和启用中的场景组成共享 bootstrap 注入。当前没有提示提交事件，因此不会在每次用户发言时重复注入。

core 失败但场景可用时投递 menu-only 降级；总闸关闭、场景为空或两次读取都失败时静默退出。

### PreToolUse(Bash)：flow 硬闸

运行 Bash 前，插件只检查一种危险推进：当前 flow 位于尚未通过的 `gate:true + enforce:hook` 节点，同时命令准备执行标准 `x-kb flow next`。

命中时，插件拒绝推进并提示先运行：

```bash
x-kb run-node <node> --on <instance>
```

其他诊断、修复和普通 Bash 命令不受影响。没有活跃 flow 时该 hook 静默。

### Stop：路由债与停滞催办

每次回合结束时，插件执行两类检查：

- 路由债：默认只记账；设置 `KB_DEBT_EMIT=1` 后，超过阈值才注入 staleness 提醒。
- flow 停滞：同一实例连续多个 Stop 检查点没有推进时，提示继续推进、修订或中止；设置 `KB_FLOW_NUDGE=0` 可关闭。

## CLI 动词

/kb-* slash 命令已全部移除，开关与状态查询改用 CLI 动词直接调用：

```bash
x-kb flow list          # 查看活跃链路状态
x-kb enable             # 开启 KB 路由总闸
x-kb disable            # 关闭 KB 路由总闸
x-kb trace-on           # 开启召回 trace
x-kb trace-off          # 关闭召回 trace
```

## 验证

1. 在目标仓运行 `x-kb validate`，确认运行时拓扑有效。
2. 运行 `x-kb enable`，确保场景 bootstrap 未被总闸关闭。
3. 在目标仓启动一个新的 Claude Code 会话；`SessionStart` 只在新会话时触发。
4. 在会话中运行 `x-kb flow list`，无活跃实例时应报告当前无活跃 KB 链路。
5. 需要审计召回来源时，先运行 `x-kb trace-on`，再启动新会话；SessionStart 触发的召回应记为 `source=hook`。

## 升级

Claude Code 按 `extension/.claude-plugin/plugin.json` 的 `version` 缓存插件源码。同一版本号下修改 extension 源码不会刷新缓存，因此升级必须先 bump 版本，再重装：

```bash
# 先在 x-kb 源码中更新 plugin.json 的 version
cd /path/to/target-repo
claude plugin marketplace update x-kb
claude plugin uninstall kb@x-kb --scope project
claude plugin install kb@x-kb --scope project
```

运行中的会话最后执行 `/reload-plugins`，或直接新开会话。`/reload-plugins` 只重读已经安装的新缓存，不能代替 bump 版本和重装。

## 卸载

在当初安装插件的目标仓执行（scope 与安装时一致）：

```bash
claude plugin uninstall kb@x-kb --scope project     # user 级装的则用 --scope user
claude plugin marketplace remove x-kb --scope project
```

`user` 级换 `--scope user` 即可（实测卸载对称）。`--dev` 会话加载**无需卸载**（本就不持久）。卸载插件不会删除 x-kb CLI 或运行时 `.kb-topology.yaml`。
