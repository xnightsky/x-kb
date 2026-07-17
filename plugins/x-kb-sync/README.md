# x-kb-sync

`x-kb` 的**拓扑云同步外部子命令插件**——把当前库的 `.kb-topology.yaml`（`$X_KB_DIR` 目录下，gitignored）push/pull 同步到私有 GitHub gist，push/pull 前跑一道**三方冲突分析闸**。和 `plugins/x-kb-version` 同一骨架：独立进程、零运行时依赖、不 import 核心、不写 KB 的内部 sync 标记。

## 装（开发态）

```bash
cd plugins/x-kb-sync
npm link            # 把 x-kb-sync 挂到 PATH
```

需要：
- `gh`（GitHub CLI）在 PATH 上，且已 `gh auth login`（认证失败时 gh 的报错会原样透传，本插件不自造 preflight）。
- `git` 在 PATH 上——三方合并复用 `git merge-file`（独立 plumbing，**不需要当前目录是 `.git` 仓库**）。

## 跑

```bash
x-kb sync push  [--force] [--write-conflict] [--analyze <cmd>] [--json]   # 上传本地 .kb-topology.yaml 到私有 gist
x-kb sync pull  [<gist-id|url>] [--force] [--write-conflict] [--analyze <cmd>] [--json]
                                                        # 从 gist 拉取覆盖本地（覆盖前自动备份）
x-kb sync status [--json]                              # 本地/远端同步态（只读）
x-kb sync open   [--json]                              # 浏览器打开已关联 gist
x-kb sync unlink [--json]                               # 解除本地与 gist 的关联（不删远端 gist）
```

`x-kb-sync push --json` 等直接调用与经 `x-kb sync push --json` 完全一致（Git 式剥名的等价性）。

## 冲突模型：git 式三方合并（不是整文件 block）

push/pull 动手前都先抓一次远端，用**三方**（base=上次同步一致的内容 / local=本地现状 / remote=远端现状）判定：

| verdict | push（无 `--force`） | pull（无 `--force`） |
|---|---|---|
| `in-sync` | no-op | no-op |
| `first-push`（从未同步过） | 直接 `gh gist create` | 报错（无可拉） |
| `local-ahead`（只本地改了） | 快进推 | 合并 |
| `remote-ahead`（只远端改了） | 合并 | 快进拉 |
| `diverged` / `first-contact`（两边都改了 / 无 base） | 合并 | 合并 |
| `remote-missing` / `empty` | 合并（或 `--force` 时直接 create） | 报错 |

**"合并"就是真的 `git merge-file`**：三方内容分别写进临时文件，跑 `git merge-file -p --diff3 -L LOCAL -L BASE -L REMOTE`——不重叠的改动**自动并入**，只有两边改到同一处才留标记：

```
<<<<<<< LOCAL
你这边的版本
=======
对方（gist）的版本
>>>>>>> REMOTE
```

- **干净合并（0 处冲突）**：自动应用——备份本地为 `.kb-topology.yaml.bak`、把合并结果原子写回本地、跑一遍 `x-kb validate`；push 时再把合并结果传上 gist。之后本地/远端/base 三方齐平。
- **有冲突**：默认只在终端打印基于内存三方原文计算的 diff3 冲突，本地文件、远端内容、base 与 sidecar 均不修改，退出码 **`3`**。只有显式传入 `--write-conflict` 时，才备份本地、把带 marker 的结果写入 `.kb-topology.yaml`，并保存 `.local` / `.base` / `.remote` 供人工解决。任一来源含冲突标记或缺失时会明确报告 `source-contaminated` / `source-incomplete`，不会从污染后的工作文件伪造详情。

`--force`：**跳过合并**，直接拿你这一侧硬覆盖对方：
- `push --force`：本地内容原样覆盖远端（丢远端改动）。保底 = gist 有版本历史，可在网页上翻回上一版。
- `pull --force`：远端内容原样覆盖本地（丢本地改动）。保底 = 写之前自动生成的 `.kb-topology.yaml.bak`。

`--write-conflict`：显式进入 Git 式工作区冲突模式。冲突发生时备份并改写本地拓扑，同时物化 `.local` / `.base` / `.remote`；默认不启用，且不能与 `--force` 同时使用。

`--analyze <cmd>`：隐含 `--write-conflict`。与 `--write-conflict`（直接写 `.kb-topology.yaml`）不同，`--analyze` 将带冲突标记的结果写入 **`.kb-topology.yaml.merge`（简写 `.merge`）**，真实拓扑文件在解决完成前保持不变。物化 `.local`/`.base`/`.remote` 证据文件后，把路径传给外部合并工具。**`<cmd>` 字符串的首词为可执行文件，后续为自身参数**。插件固定追加 **4 个位置参数**：`<local> <remote> [<base>] [<mergeFile>]`，`<mergeFile>` 即 `.kb-topology.yaml.merge`。工具退出后检查 `.merge` 文件状态：

VS Code 三种玩法通过 `<cmd>` 参数切换：
- `--analyze "code --wait --diff"` → **只读查看**（双栏 diff，不能解决）
- `--analyze "code --wait"` → **行内按钮**（标记上方点「采纳当前/传入/两方」）
- `--analyze "code --wait --merge"` → **三栏编辑器**（左/中/右面板，Accept Combination 等）

`.merge` 结果判断：
- 未修改 → 取消，清理侧车，`exit 0`
- 无标记 → 已解决，交换到 `.kb-topology.yaml`，`exit 0`
- 仍有标记 → 部分解决，保留 `exit 3`

示例：
- `--analyze "code --wait --diff"` → `code --wait --diff <local> <remote>`（只用前 2 参，**只读查看**）
- `--analyze "code --wait --merge"` → `code --wait --merge <local> <remote> <base> <mergeFile>`（4 参全用，**可解决并写回**）

设置环境变量 `X_KB_SYNC_TOPOLOGY`/`X_KB_SYNC_MERGE`/`X_KB_SYNC_LOCAL`/`X_KB_SYNC_REMOTE`/`X_KB_SYNC_BASE`。Windows 上自动走 `cmd.exe`（`shell: true`），无需加 `.cmd` 后缀。

上述两个冲突参数仅适用于 `push` / `pull`；用于其他子命令会以退出码 `2` 拒绝。

## gist 里的文件名

gist 内那个文件不叫泛化的 `kb-topology.yaml`，而是 **`kb-topology.gh-<repoId>.yaml`**：`gh-` 是 provider 标签（当前只有 gist 一家；未来他家后端换前缀），`<repoId>` 由本仓 `remote.origin.url` 归一后派生（`slug-hash8`，https/ssh 两种 URL 派生同一个 id）。好处：打开 gist 一眼看出这份拓扑属于哪个仓、pull 时能精确核对不至于把 A 仓拓扑灌进 B 仓、为将来「一 gist 多仓」（各占一个文件）留了口子。

无 `origin` remote 的仓，id 退化为**本机路径派生**（换机不保证同 id）——这类仓跨机 `pull` 需要显式给 `<gist-id|url>`，不能只靠自动关联。

## 隐私告示

**private gist 只是不公开，并不加密。** 有 URL 就能读，可能被缓存/索引。不要把密钥/凭据放进拓扑再同步上去。

## 与内部「sync 标记」无关

这里的「sync」指的是拓扑云同步（本插件），和核心 `cli/domain/kb-flow.mjs` 里 hook 债信号用的 `writeSyncMarker()`「sync 标记」是**两条正交轴**——命名撞了但语义无关；本插件是独立进程，天然不碰后者。

## 更多

外部子命令插件协议的强制约束与真相源见 [`docs/design/2026-07-16-cli-external-subcommand-plugin.md`](../../docs/design/2026-07-16-cli-external-subcommand-plugin.md)；本插件的设计见 [`docs/design/2026-07-16-cli-sync-plugin.md`](../../docs/design/2026-07-16-cli-sync-plugin.md)；用户向导见 [`docs/guide/cli/sync-plugin.md`](../../docs/guide/cli/sync-plugin.md)。
