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
3. **`--analyze <cmd>`：交给外部合并工具**。冲突发生时，插件把三方证据物化为 `.local`/`.base`/`.remote` 兄弟文件，再将带冲突标记的结果写入 **`.kb-topology.yaml.merge`**——这是整个架构的 **中间分歧文件（`.merge` 文件）**：合并工具的所有读写都发生在这个 `.merge` 文件上，`.kb-topology.yaml`（真实拓扑）在解决完成前**不会被触碰**。

   **文件的职责分工**：

   ```
   .kb-topology.yaml         ← 真相源，解决完成前保持不变（永远不会被标记污染）
   .kb-topology.yaml.merge   ← `.merge`：包含 `<<<<<<<` 标记，外部工具对此文件读写
   .kb-topology.yaml.local   ← 证据：你的版本
   .kb-topology.yaml.base    ← 证据：共同祖先（若有缓存）
   .kb-topology.yaml.remote  ← 证据：远端版本
   ```

   **`--diff` vs `--merge` 的关键区别**：VS Code 的 `--diff` 和 `--merge` 是两种完全不同的能力，`--analyze` 通过 `<cmd>` 里选的子命令来决定用哪种：

   | 子命令 | 位置参数个数 | 行为 | 能否解决冲突并回写 |
   |---|---|---|---|
   | `code --diff <f1> <f2>` | 2 个 | 只读对比两文件，左右分栏查看差异 | ❌ 不能编辑，不能保存 |
   | `code --merge <local> <remote> <base> <result>` | 4 个 | 三方合并编辑器，左/中/右三栏，有按钮「采纳当前」「采纳传入」「采纳两方」 | ✅ 解决后保存，结果直接写回 `<result>` 文件 |

   **命令解析规则**：`<cmd>` 字符串的首词为可执行文件，后续空格分隔的词为前置参数。插件固定追加 **4 个位置参数**：`<local> <remote> [<base>] [<result>]`，其中 `<result>` 是合并结果写回的目标路径（即 `.kb-topology.yaml` 本身）。工具只需取自己需要的那几个参数即可——`code --diff` 只用前 2 个（只读查看），`code --merge` 用全 4 个（可写回）。

   例如：

   ```
   --analyze "code --wait --diff"
       → 实际执行: code --wait --diff <local> <remote>  (忽略后 2 参，只读)

   --analyze "code --wait --merge"
       → 实际执行: code --wait --merge <local> <remote> <base> <result>
         (4 参全用，打开合并编辑器，保存后写回 <result>)
   ```

   **环境变量**（位置参之外的第二重寻址）：

   | 变量 | 值 |
   |---|---|
   | `X_KB_SYNC_TOPOLOGY` | 真实拓扑文件路径（`.kb-topology.yaml`，不被修改） |
   | `X_KB_SYNC_MERGE` | `.merge` 文件路径（`.kb-topology.yaml.merge`，工具写回的落点） |
   | `X_KB_SYNC_LOCAL` | 本地版本文件路径 |
   | `X_KB_SYNC_REMOTE` | 远端版本文件路径 |
   | `X_KB_SYNC_BASE` | 三方共同祖先路径（可能为空） |

   **Windows 兼容**：自动走 `cmd.exe`（`shell: true`），`code` 无须加 `.cmd` 后缀。

   **三种结果**：工具退出后，插件检查 `.merge` 文件的状态来决定下一步：

   | 用户行为 | `.merge` 哈希 | `.merge` 有无标记 | 插件处理 | 退出码 |
   |---|---|---|---|---|
   | 直接关掉，没动过 | 没变 | — | 删所有侧车文件，`.kb-topology.yaml` 未被触碰 | `0` |
   | 全部解决并保存 | 变了 | 无 | 交换 `.merge` → 真实拓扑，清理侧车 | `0` |
   | 部分解决（仍有标记） | 变了 | 还有 | 保留 `.merge` 文件供下次继续 | `3` |

   **常见用法**：VS Code 三种冲突界面，通过 `--analyze` 的参数值切换：

   ```bash
   # ── 模式 1：只读查看差异 ──
   x-kb sync pull --analyze "code --wait --diff"
      # 左右双栏对比，不能编辑，不能解决

   # ── 模式 2：行内按钮解决 ──
   x-kb sync pull --analyze "code --wait"
      # 普通编辑器，每段 <</>> 标记上方有「采纳当前」「采纳传入」「采纳两方」链接

   # ── 模式 3：三栏编辑器解决（推荐）──
   x-kb sync pull --analyze "code --wait --merge"
      # 左 Incoming / 中 Result(可编辑) / 右 Current
      # 每处冲突支持 Accept Combination（智能合并）、Ignore 等
      # 右上角「Complete Merge」一键收尾
   ```

   其他外部工具同理：

   ```bash
   x-kb sync pull --analyze "meld"        # Meld 图形合并
   x-kb sync push --analyze "kdiff3"      # KDiff3
   x-kb sync pull --analyze "./my-merge.sh"  # 自定义脚本
   ```

   **解决后的完整工作流**（以 `code --merge` 为例）：

   ```
   x-kb sync pull --analyze "code --wait --merge"
       ↓  VS Code 弹出三方合并编辑器
       ↓  左边＝你的版本(LOCAL)  右边＝远端版本(REMOTE)  中间＝`.merge`
       ↓  每处冲突点按钮「采纳当前」「采纳传入」「采纳两方」
       ↓  全部解决后保存 (Ctrl+S)
       ↓  关闭 VS Code
       ↓  检测到 `.merge` 文件变干净 → 交换到 .kb-topology.yaml，清理侧车
       ↓  退出码 0，完成

   # 第 2 步：推进同步状态
   x-kb sync pull    # 判为 local-ahead → 快进
   x-kb sync push    # 推上远端
   ```

   **`--analyze` 与 `--write-conflict` 的关系**：两者都隐含物化侧车文件，但分歧落点不同：
   - `--write-conflict`（单独用）：marker 直接写入 `.kb-topology.yaml`，手工编辑
   - `--analyze`：marker 写入 `.kb-topology.yaml.merge`，真实拓扑文件不被污染
   - 如果本地已残留未解决的 `.merge` 或标记文件，插件会提前拦截报
     `existing-conflict`/`existing-partial`，需要先清理或继续解决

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
