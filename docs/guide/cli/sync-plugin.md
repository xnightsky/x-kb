# 拓扑云同步插件 `x-kb-sync`

`x-kb-sync` 是一个[外部子命令插件](plugins.md)：把当前库的运行时拓扑 `.kb-topology.yaml`（默认 gitignored，换机/多机协作没有云侧退路）push/pull 同步到你自己的私有 GitHub gist。push/pull 前都会先跑一道**三方冲突分析**，冲突时留下 git 风格的合并标记，而不是静默互相覆盖。

设计细节（冲突判定全表、gist 文件名派生规则、provider 接口）见真相源 [`docs/design/2026-07-16-cli-sync-plugin.md`](../../design/2026-07-16-cli-sync-plugin.md)；外部子命令分发协议本身见 [`docs/guide/cli/plugins.md`](plugins.md)。

## 装 + 认证

```bash
cd plugins/x-kb-sync
npm link                # 把 x-kb-sync 挂到 PATH（正式分发时改为 npm i -g 对应包）

gh auth login           # 首次使用需要登录 GitHub CLI；此后插件复用 gh 的登录态
```

插件依赖两个外部命令：
- `gh`（GitHub CLI）——实际发起 gist 的 push/pull。gh 报错（未登录/网络失败/权限不足）会**原样透传**到终端，插件不自造额外的预检。
- `git`——只用它的 `merge-file` 这个独立 plumbing 做三方合并，**不要求当前目录是 `.git` 仓库**。

## 五个命令

```bash
x-kb sync push  [--force] [--analyze <cmd>] [--json]
x-kb sync pull  [<gist-id|url>] [--force] [--analyze <cmd>] [--json]
x-kb sync status [--json]
x-kb sync open   [--json]
x-kb sync unlink [--json]
```

| 命令 | 作用 |
|---|---|
| `push` | 三方分析后把本地 `.kb-topology.yaml` 推上私有 gist（第一次推是 `gh gist create`，之后是 `gh gist edit`）。 |
| `pull` | 从 gist 拉取覆盖本地。取 id 的顺序是「命令行参数 > 上次 push/pull 留下的关联记录」，两者都没有就报错。覆盖前自动备份。 |
| `status` | 只读，显示本地/远端的同步态（`in-sync`/`local-ahead`/`remote-ahead`/`diverged`/… 见下）、gist 地址、hash、更新时间。不写任何文件。 |
| `open` | 浏览器打开已关联的 gist 页面。 |
| `unlink` | 删掉本地记录的 gist 关联（下次 push 会当成从未同步过），**不删除远端 gist**。 |

`--json` 对五个命令都生效，把人类可读文本换成结构化 JSON（供脚本/CI 消费）。

## 冲突处理：像解一次 `git pull` 冲突

push/pull 动手前都会先抓一次远端内容，和「上次成功同步时双方一致的内容」（base）、本地现状三方比对：

- 只有一侧变了 → 直接快进（push 推 / pull 拉），不需要合并。
- 两侧都变了（或从未记录过 base）→ **合并**：用 `git merge-file` 做真三方合并。不重叠的改动自动并入；只有两边改到同一处，才会在本地 `.kb-topology.yaml` 里留下：

  ```
  <<<<<<< LOCAL
  你这边的版本
  =======
  对方（gist 上）的版本
  >>>>>>> REMOTE
  ```

  此时命令退出码是 **`3`**（专用于「冲突」，区别于普通错误）。原文件已经被自动备份成 `.kb-topology.yaml.bak`，远端和已记录的同步基线都**没有被动过**。

### 解冲突的三条路

1. **手动编辑再重跑**（默认路径，开箱即用）：像解 `git pull` 冲突一样，打开本地 `.kb-topology.yaml`，删掉三种标记、留下你想要的最终内容，然后重新跑同一个命令（刚才 push 冲突就再 `push`，pull 冲突就再 `pull`）。这次会判成「本地更新」快进过去。
2. **`--force` 硬覆盖**：不合并，直接拿你这一侧的版本覆盖对方。
   - `push --force`：本地覆盖远端，丢弃远端改动。保底：gist 自带版本历史，网页上能翻回上一版。
   - `pull --force`：远端覆盖本地，丢弃本地改动。保底：`.kb-topology.yaml.bak`。
3. **`--analyze <cmd>`：交给外部合并工具**。冲突发生时，插件会把三方内容物化成可见的兄弟文件——`.kb-topology.yaml.base`（共同祖先，若有缓存）、本地 `.kb-topology.yaml`（含标记）、`.kb-topology.yaml.remote`——然后 spawn `<cmd> <local> <remote> [<base>]`（同时设了环境变量 `X_KB_SYNC_TOPOLOGY`/`X_KB_SYNC_LOCAL`/`X_KB_SYNC_REMOTE`/`X_KB_SYNC_BASE`），把差异交给你偏好的三方合并/diff 工具去处理。这条路和 git 标记正交——不传 `--analyze` 时，标记已经写进本地了，`--analyze` 只是额外多一份物化文件供工具读取。

## 退出码

| 退出码 | 含义 |
|---|---|
| `0` | 成功，或本就同步无需动作（no-op）。 |
| `1` | 一般错误（本地拓扑缺失、pull 缺 gist id、`x-kb validate` 未过等）；gh 失败时会透传 gh 自己的退出码。 |
| `2` | 用法错误（裸调 / 未知子命令）。 |
| `3` | 冲突——三方合并留下了标记，需要手动解决或 `--force`（专用码，便于外部编排脚本按码分支）。 |

## gist 里的文件名 + 跨仓/跨机注意

远端文件名不是泛化的 `kb-topology.yaml`，而是 `kb-topology.gh-<repoId>.yaml`：`<repoId>` 由本仓 `git remote.origin.url` 归一后派生（https 和 ssh 两种 clone 方式派生出同一个 id），既能让你在 gist 网页上一眼认出这份拓扑属于哪个仓，也让 `pull` 能核对出「这是不是我这仓的拓扑」，防止手滑拉错 gist 灌进别的仓库。

如果本仓没有 `origin` remote，id 会退化成按本机路径派生——**换一台机器这个 id 不保证一致**，这类仓做跨机 `pull` 时需要显式带上 `<gist-id|url>`，不能只靠自动关联。

## 隐私

**private gist 只是「不公开」，并不加密。** 只要拿到 URL 就能读到内容，也可能被缓存或索引。不要把密钥、token、凭据之类的敏感信息写进拓扑再同步上去。

## 和内部「sync 标记」没关系

x-kb 核心里另有一个用于 hook 债信号的「sync 标记」机制（`writeSyncMarker()`）。命名撞了「sync」这个词，但和本插件是两回事：本插件是独立进程，运行时天然不会去写那个标记。
