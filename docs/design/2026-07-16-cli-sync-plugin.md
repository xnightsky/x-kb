---
status: approved
date: 2026-07-16
---

# 拓扑云同步外部子命令插件 `x-kb-sync`（设计）

## 一句话
新增一个**外部子命令插件** `x-kb-sync`，把当前库的运行时拓扑 `.kb-topology.yaml`（`$X_KB_DIR` 目录下，gitignored）**push/pull 同步到私有 GitHub gist**。核心是一道 push/pull **共用的三方冲突分析闸**：只在「你要动的那侧自共同祖先未变」时快进，否则硬拦——要么 `--force` 按方向覆盖（各有保底），要么把冲突**物化成一组固定文件 + 可判别退出码**交给任意外部工具/插件分析合并。插件是宿主无关外挂，走既有 Git 式外部子命令分发（`x-kb sync …` → spawn `x-kb-sync …`），**不 import 核心、不加运行时依赖、不写 KB sync 标记**。

## 背景与动机
- `.kb-topology.yaml` 是消费方**自己维护**的运行时配置（`extends: .kb-topology.base.yaml` 之上的增量），默认 gitignored——换机、误删、多机协作时没有云侧退路。
- 已落地的外部子命令插件协议（`docs/design/2026-07-16-cli-external-subcommand-plugin.md`）正是为「把画图/同步等能力做成外挂而不塞进内核」而生。`x-kb-sync` 是该协议的第二个真实消费者，沿用 `plugins/x-kb-version` 骨架。
- 「同步」易退化为盲目覆盖。本设计把**冲突分析**摆到 push/pull 之前作为一等机制，是本插件的核心价值，而非事后补丁。

## 载体与布局
新 npm 包 `plugins/x-kb-sync`，镜像 `plugins/x-kb-version`：
- `package.json`：`"type": "module"`、`"bin": { "x-kb-sync": "./bin/x-kb-sync.mjs" }`、`engines.node >= 18`、**零运行时依赖**（`gh` 是外部工具不是 npm 依赖；hash 用 `node:crypto`；YAML 不解析、按字节整文件搬运，无需 `yaml` 依赖）。
- `bin/x-kb-sync.mjs`：入口，解析子命令 + 全局 flag，分发到各命令处理器。
- `lib/`：`locate.mjs`（定位拓扑文件）、`state.mjs`（sidecar 读写）、`conflict.mjs`（三方分析，纯函数）、`gh.mjs`（`runGh` 注入缝）、`providers/gist.mjs`（provider 实现）、`providers/index.mjs`（注册表）。
- `README.md`：装法（`npm link`）、子命令、认证、隐私告示。

分发由核心既有机制驱动：`x-kb sync <args>` 未命中内置 → Git 式剥名 spawn `x-kb-sync <args>`。核心 CLI 一行不改。

## 子命令全集

### v1 实现
| 子命令 | 参数 | 行为 |
|---|---|---|
| `push` | `[--force] [--write-conflict] [--analyze <cmd>] [--json]` | 三方分析 → 可快进则推；冲突默认只打印、双端与 base 均不修改。`--write-conflict` 才把 marker 写入本地供人工解决。成功后推进 base。 |
| `pull` | `[<gist-id\|url>] [--force] [--write-conflict] [--analyze <cmd>] [--json]` | 三方分析 → 可快进则**先备份**再原子覆盖并 validate；冲突默认只打印、零落盘。`--write-conflict` 才进入 Git 式工作区冲突模式。成功后推进 base。 |
| `status` | `[--json]` | 只读。复用三方分析，输出五态 + gist id/url + 本地/远端 hash、mtime、`updated_at`。 |
| `open` | `[--json]` | `gh gist view <id> --web` 打开已关联 gist（`--json` 只打印 url）。 |
| `unlink` | `[--json]` | 删 `.kb-sync/` 关联状态（忘记 gist_id），**不删远端 gist**。 |

### 元命令
- `x-kb sync`（裸调）→ 简短 usage + 子命令清单。
- `--help`/`-h` → 详版用法，含**隐私告示**（见下）。
- `--x-kb-plugin-manifest` → 打印 `{name, version, apiVersion, capabilities}`（骨架约定，宿主 v1 不消费）。

### 明确范围外（列出以示完整，v1 不做）
- `diff`（内建文本 diff；v1 靠冲突物化的文件让用户/外挂自行 diff）
- `link <id>`（只登记不下载；与 `pull` 登记职责重叠）
- `delete`（删远端 gist；破坏性，用户直接 `gh gist delete`）

## 定位拓扑文件（`lib/locate.mjs`）
独立复刻解析规则（宿主无关，约 10 行，不 import 核心 `kb-topology.mjs`）：
1. `process.env.X_KB_DIR` 非空 → `<X_KB_DIR>/.kb-topology.yaml`（相对路径按 cwd 起的仓根解析）；
2. 否则从 cwd 向上找含 `.git` 的目录 = 仓根 → `<root>/.kb-topology.yaml`。

**诚实标注**：这段规则与 `cli/lib/kb-topology.mjs` 的 `envTopologyOverride` 重复约 10 行——刻意为之（插件是宿主无关外挂，不耦合核心内部符号）。在源码注释里点明「真相源是 kb-topology.mjs，此处为插件自持副本」。被否方案：给核心加 `x-kb topology path` 动词——为单一消费者扩核心表面，否。

## sidecar 状态与工作文件布局
所有机器态收进拓扑文件同目录的隐藏目录 **`.kb-sync/`**；面向人/外挂的冲突文件放成**可见兄弟**便于发现与 diff。

```
<X_KB_DIR>/                       # 默认=仓根；消费方=.tmp/.x-kb（已 gitignored）
├── .kb-topology.yaml             # 运行时拓扑（被同步的对象）
├── .kb-topology.yaml.bak         # pull 覆盖前的本地备份（可见）
├── .kb-topology.yaml.merge       # --analyze 模式：分歧合并中间文件（含冲突标记）
├── .kb-topology.yaml.local       # 仅 --write-conflict：合并前本地快照
├── .kb-topology.yaml.remote      # 仅 --write-conflict：远端快照
├── .kb-topology.yaml.base        # 仅 --write-conflict：共同祖先快照（缺 base 则不产）
└── .kb-sync/
    ├── state.json                # { provider, gist_id, remote_filename, repo_id, repo_url, base_hash, base_synced_at, remote_updated_at }
    └── base.yaml                 # 上次同步一致内容的缓存（= base_hash 对应字节，供三方外挂合并）
```

- `state.json` 的 **`base_hash`** 是冲突分析的支点（= 上次成功同步时双方一致内容的 sha256）。
- `remote_filename` 是 gist 内那个文件的名字，**由 repo-url 派生的精简 id 拼成**（见下一节），首推时算出并记入 state；之后 push/pull 一律以 state 记录为准。
- `base.yaml` 缓存 base 的**内容**（不止 hash），使冲突时能给外挂真正的三方（base/local/remote）而非两方。
- **不**把 gist_id 塞进拓扑 YAML：会污染可 `extends`/可共享的配置，且会被同步进 gist 形成自引用。
- **自仓 gitignore**：`.gitignore` 包含 `.kb-sync/`、`.kb-topology.yaml.bak`、`.kb-topology.yaml.merge`、`.kb-topology.yaml.local`、`.kb-topology.yaml.remote`、`.kb-topology.yaml.base`。消费方 X_KB_DIR（`.tmp/.x-kb`）本已整体 ignored。

## gist 内文件名 = repo-url 派生的精简 id（`lib/repo-id.mjs`）
gist 里那个拓扑文件**不叫**泛化的 `kb-topology.yaml`，而叫 `kb-topology.gh-<repoId>.yaml`——`gh-` 是 **provider 标签**（gist=gh，未来他家后端换前缀），`<repoId>` 是从本仓 remote URL 派生的**精简 id**。三重收益：

1. **自识别**：打开 gist 一眼看出这份拓扑属于哪个仓（泛名做不到）。
2. **防拉错仓**：pull 按这个带 id 的文件名在 gist 里精确匹配；当前仓派生的 id 与 gist 里的文件对不上 → 立刻暴露「指错了 gist」，而非把 A 仓拓扑静默灌进 B 仓。
3. **前向兼容「一 gist 多仓」**：即便 v1 是一仓一 gist，带 id 的文件名让将来把多仓拓扑并进同一 gist（各占一个文件）零改造。
4. **顺带绕开 dotfile 坑**：`kb-topology.gh-<id>.yaml` 非点开头，GitHub 改写点开头文件名的历史行为对它天然无关。

**派生（`deriveRepoId({ cwd, runGit })`）：**
- 取 `git config --get remote.origin.url`（注入 `runGit` 缝，便于测试）。
- **归一** `normalizeRepoUrl(url)`：剥协议 / `git@` / 尾 `.git` / 尾斜杠，`ssh` 的 `host:path` 归一成 `host/path`，小写——使同一仓的 **https 与 ssh 两种 URL 派生同一 id**（换机 clone 方式不同也能 pull 到正解）。
- **精简 id** = `<slug>-<hash8>`：`slug` = 仓名末段清洗成 `[a-z0-9-]`（人可读）；`hash8` = `sha256(归一url).slice(0,8)`（抗碰撞）。例：`x-kb-3f9a1c2d` → 文件名 `kb-topology.gh-x-kb-3f9a1c2d.yaml`。
- **无 remote 回退**（本地仓无 origin）：用仓根 basename + `sha256(仓根绝对路径).slice(0,8)`，`source='path'`。**诚实标注**：path 派生是**机器本地**的，换机不保证同 id——文档明示此限，无 remote 的仓跨机 pull 需显式给 `<gist-id|url>`。

**落点：**`remote_filename = kb-topology.gh-<repoId>.yaml`（`topologyFilename(repoId)` 拼；`gh-` 前缀硬编码=当前唯一 provider）。首推时 `deriveRepoId` 算出，连同 `repo_id`/`repo_url` 记入 `state.json`；bin 层算一次经 `defaultFilename` 注入各命令，命令内 `state.remote_filename ?? defaultFilename`。provider 仍只收 `filename` 参数，与 id 派生解耦。

## 冲突分析 + git 式三方合并机制（push/pull 前置闸，核心）

要的是 **git 那种冲突比对效果**：不重叠的改动自动并入，只在两边改同一处时留 `<<<<<<< / ======= / >>>>>>>` 标记，让人像解 `git pull` 冲突那样手工消解。**引擎复用 git 自己的 `git merge-file`（独立 plumbing，实测不需 `.git` 仓库）**，零自研 diff。

### 三方输入
| 记号 | 含义 | 来源 |
|---|---|---|
| **base** | 上次成功同步双方一致的内容（共同祖先）。合并要**内容**（不止 hash） | `state.json.base_hash` + `.kb-sync/base.yaml` 缓存内容 |
| **L** | 当前本地 `.kb-topology.yaml` | 现读现算（内容 + sha256） |
| **R** | 当前远端 gist 目标文件 | `gh api gists/<id>` 取内容（+ sha256） |

push 与 pull **都先抓一次远端**——动手前先比对。

### 第一层：`analyze` 判 no-op / 快进 / 合并
`analyze({base, local, remote})`（纯函数，输入 hash 或 null）仍出五态，`decidePush`/`decidePull` 把它映射成动作：
| verdict | push | pull |
|---|---|---|
| `in-sync` | no-op | no-op |
| `first-push` | create | — |
| `local-ahead` | 快进推 | **merge**（除非 `--force` 硬覆盖本地） |
| `remote-ahead` | **merge**（除非 `--force` 硬覆盖远端） | 快进拉 |
| `diverged` | **merge** | **merge** |
| `first-contact`（无 base） | **merge**（空 base） | 本地无→拉；有→**merge** |
| `remote-missing`/`empty` | force?create:merge | error |

（即：原来判 `conflict` 的格子改判 **`merge`** —— 交给第二层。）

### 第二层：`lib/merge.mjs` 用 `git merge-file` 做三方合并
`threeWayMerge({ base, local, remote, runGit })`：三份内容写进 `os.tmpdir()` 三个临时文件，跑
`git merge-file -p --diff3 -L LOCAL -L BASE -L REMOTE <local> <base> <remote>`：
- **stdout** = 合并结果；不重叠改动**自动并入**，重叠处留 `<<<<<<< LOCAL … ======= … >>>>>>> REMOTE` 标记。
- **退出码** = 冲突数（`0`=干净）。无 base 缓存 → base 用**空文件**（两边差异全成标记）。
- 返回 `{ merged, conflicts, clean }`；`runGit` 注入缝便于测试（真跑 git 二进制、临时目录、**不在 git 仓库内**）。

### 合并落地：干净自动应用，冲突默认只打印
- **干净（clean, 0 冲突）——自动应用（真 git 行为）**：
  - `pull`：备份本地→`.bak` → 原子写合并结果到本地 → `x-kb validate` → 推进 `base_hash=R`、缓存 `base.yaml=R`。（本地随后 local-ahead，下次 push 快进上去。）
  - `push`：备份 → 写合并结果到本地 → validate → `gh gist edit` 上传合并结果 → 推进 `base=合并结果`。（三方齐平 = in-sync。）
- **有冲突（conflicts>0）——默认只计算与打印**：
  - LOCAL/BASE/REMOTE 只在临时目录参与 `git merge-file`；本地拓扑、远端、base 与 sidecar **均不修改**。
  - 终端使用 diff3 marker 风格打印冲突；JSON 返回结构化 `conflictDetails`。能从 YAML 缩进上下文确定时附 `path`；BASE 缺失时明确降级为 LOCAL/REMOTE 两方展示。
  - 退**专用码 `3`**，提示三条显式路径：人工审阅输出、`--write-conflict`、或有数据丢失风险的 `--force`。
- **`--write-conflict`——显式进入 Git 式工作区冲突模式**：
  - 备份本地到 `.bak`，把 marker 写入 `.kb-topology.yaml`，并物化独立 `.local/.base/.remote` 三方证据。
  - 与 `--force` 互斥；仅 `push` / `pull` 接受冲突落盘参数。无 BASE 时删除同路径的旧 `.base`，避免后续误认共同祖先。
  - 不 validate、不推进 base、不上传/覆盖远端；人工解完 marker 后重跑原命令。

### `--force` = 硬覆盖（跳过合并，取你这侧）
- `push --force`：不合并，本地直接覆盖远端（丢远端改动；**保底 = gist revision 历史**）。
- `pull --force`：不合并，远端直接覆盖本地（丢本地改动；**保底 = `.bak`**）。

### 外挂分析（显式增强）
`--analyze <cmd>` 隐含 `--write-conflict`。与 `--write-conflict`（直接写 `.kb-topology.yaml`）不同，`--analyze` 使用 **`.merge` 文件模式**：带冲突标记的合并结果写入 `.kb-topology.yaml.merge`，真实拓扑文件在解决完成前**不被触碰**。物化 `.local/.base/.remote` 后，外部工具对此 `.merge` 文件读写。工具退出后检查 `.merge` 状态：

| `.merge` 状态 | 含义 | 插件动作 | 退出码 |
|---|---|---|---|
| 哈希未变 | 用户取消 | 删所有侧车，拓扑文件未碰过 | `0` |
| 无冲突标记 | 完全解决 | 交换 `.merge`→`.kb-topology.yaml`，删侧车 | `0` |
| 仍有标记 | 部分解决 | 保留 `.merge`，提示继续 | `3` |

**命令解析**（`lib/materialize.mjs` `runAnalyzeCmd`）：`<cmd>` 字符串按空白拆分为词组，首词为 `command`、剩余为 `cmdArgs`，最终 `spawn(command, [...cmdArgs, local, remote, base?, mergeFile])`。`mergeFile` 固定为第 4 位置参（即 `.kb-topology.yaml.merge`），外部工具写回解决结果至此文件。注意三种调用模式：

| 模式 | 命令 | 位置参个数 | 效果 |
|---|---|---|---|
| 只读查看 | `code --wait --diff` | 2 | 左右双栏，不能编辑 |
| 行内按钮 | `code --wait` | 0（`--analyze` 仍会追加 4 参，工具忽略多余参） | 标记上方点「采纳当前/传入/两方」 |
| 三栏编辑器 | `code --wait --merge` | 4 | 左/中/右三栏，可保存回写 mergeFile |

环境变量新增 `X_KB_SYNC_MERGE`（指向 `.merge` 文件），原有 `X_KB_SYNC_TOPOLOGY`/`X_KB_SYNC_LOCAL`/`X_KB_SYNC_REMOTE`/`X_KB_SYNC_BASE` 不变。

**Windows 兼容**：`spawn` 设 `shell: process.platform === 'win32'`，确保 `.cmd` 批处理文件经 `cmd.exe` 正确解析。`code` 不需要 `.cmd` 后缀。

**existing-conflict 拦截**：同时检查 `.kb-topology.yaml`（`--write-conflict` 模式）和 `.kb-topology.yaml.merge`（`--analyze` 模式）的冲突标记。有残留标记时返回 `existing-conflict` 或 `existing-partial`，不重复调用外挂。

**Windows 兼容**：`spawn` 设 `shell: process.platform === 'win32'`，确保 `.cmd` 批处理文件经 `cmd.exe` 正确解析。`code` 不需要 `.cmd` 后缀。

**existing-conflict 拦截**：若工作文件已含 marker（来自前次 `--write-conflict`），`existingConflictResult` 在 `handleMergeConflict` 之前提前返回，不会再次调用外挂。用户需先解完冲突或清理 sidecar 后再重试。

## push 流程
1. `locate` 拓扑；不存在 → 错误退出。读本地算 L，读 `state`（gist_id/base_hash/remote_filename/repo_id）。
2. 有 gist_id → `provider.pull` 抓远端算 R；无 → `first-push`。
3. `analyze` → `decidePush(verdict, force)`：
   - `noop` → 退 0；`create`/`push`（快进）→ `gh gist create`（secret）/`gh gist edit` 上传本地；
   - `merge` → `threeWayMerge(base 内容, 本地, 远端)`：干净则写合并结果到本地 + validate + 上传；冲突默认只打印并退 3，`--write-conflict` 才备份并写 marker；
   - `--force` → 硬覆盖远端（跳过合并）。
4. 成功 → 更新 `state.json`（base_hash=已同步内容、时间戳、repo_id/repo_url）+ 缓存 `base.yaml`。
5. 输出（`--json` 对应）。

## pull 流程
1. 解析 gist_id（参数 > state），无 → 错误。参数 id 与记录不一致且无 `--force` → 拒（防拉错 gist）。
2. `provider.pull` 抓远端算 R；读本地算 L（可能无）；读 base 内容。
3. `analyze` → `decidePull(verdict, force)`：
   - `noop` → 退 0；`pull`（快进：本地未变或本地无文件）→ 备份 + 原子写远端 + validate；
   - `merge` → `threeWayMerge`：干净则备份 + 写合并结果 + validate + 推进 base=R；冲突默认只打印并退 3，`--write-conflict` 才备份并写 marker；
   - `--force` → 硬覆盖本地；`error` → 无可拉。
4. 仅成功应用、`--force` 或 `--write-conflict` 会写本地；写前先 `.bak`。合法 YAML 写后运行 `x-kb validate`；显式 marker 模式跳过 validate。
5. 成功 → 更新 `state.json`（base_hash、时间戳）+ 缓存 `base.yaml`。
6. 输出（`--json` 对应）。

## status 流程
只读复用 `analyze`：输出 `not-linked`（无 state）或五态之一 + gist id/url + 本地路径/存在性/hash/mtime + 远端 `updated_at`/revision。不写任何文件。

## provider 缝（`lib/providers/`）
薄接口，仅落 `gist`：
```
interface Provider {
  push(content: Buffer|string, state) → { id, url, filename, updatedAt }   // create 或 edit
  pull(state|id) → { content, filename, updatedAt } | { missing: true }
  describe(state) → { url, updatedAt, revision } | { missing: true }
}
```
`providers/index.mjs` 注册表 `{ gist }`，默认 `gist`。全部经 `gh.mjs` 的 `runGh` 缝落地。未来后端 = 新增一个文件，插件其余机器（定位/状态/冲突/备份/校验）provider 无关。

## 认证与错误处理
- **依赖 gh 原生报错，不自造 preflight**：直接跑 `gh gist …`；失败时**原样透传 gh 的 stderr + 退出码**，仅在末尾补一行提示 `如未登录: gh auth login`。（用户明确要求：gh 认证不过让 gh 自己报错。）
- `gh` 不在 PATH → 明确错误 `需安装 GitHub CLI（gh）` + 退非 0。
- gist 多文件时只认/搬运 `state.json.remote_filename` 指定的那个；远端缺该文件 → 报异常态。

### 隐私告示（写进 `--help` 与 README）
private gist **只是不公开、并不加密**：有 URL 即可读，可能被缓存/索引。**别把密钥/凭据放进拓扑再同步**。（对齐环境安全约束：发往外部服务即已发布。）

### 落地期真机 tell（仓库文化，实现时实测标注）
远端文件名用非点名 `kb-topology.gh-<repoId>.yaml`（见「repo-url 派生精简 id」节），已绕开 GitHub 改写点开头文件名的历史坑。仍需真机核定的是：`gh gist create --filename <name> -`（stdin）实际存成的文件名是否恰为传入名，以及 `gh gist edit <id> --filename <name> -` 从 stdin 改写指定文件的确切 flag 语义。**真机核定，不臆测**（provider 全经注入 `runGh`，单测只断言调用 args，真连语义在收口任务实测）。

## 与既有机制的边界
- **不写 KB sync 标记**：插件是独立进程，天然不碰 `writeSyncMarker()`（`cli/domain/kb-flow.mjs`）。命名「x-kb sync」与内部「sync 标记」（hook 债信号）是**两条正交轴**，插件永不写后者。
- **命名遮蔽**：若核心未来新增内置 `sync`，按协议「内置无条件优先」会遮蔽本插件——低风险，文档标注。
- **递归哨兵**：插件回调 `x-kb validate` 是**内置动词**，不受 `_X_KB_SUBCMD_DEPTH` 限制（协议机制 E）。
- **蹦床协同**：外部回退活在实际处理命令的 CLI 里，天然在 `KB_CLI_PATH` 蹦床之后，无需特殊协调。

## 测试（纳入聚合 `check`，不留孤儿测试）
- `conflict.mjs`（纯函数）：verdict 全覆盖 + `decidePush`/`decidePull` 把冲突态判成 `merge`（force 时硬覆盖）。
- `merge.mjs`：注入假 `runGit` 断言 `git merge-file -p --diff3 -L…` 的 args 组织；真跑 git 二进制断言**不重叠自动合并（clean）**与**重叠留 `<<<<<<< ======= >>>>>>>` 标记（conflicts>0）**，且**不在 git 仓库内**（临时目录）。
- `state.mjs`：读写 round-trip、缺字段容错、base.yaml 缓存一致。
- `locate.mjs`：`X_KB_DIR` 绝对/相对、回退找 `.git`。
- `repo-id.mjs`：`normalizeRepoUrl` 归一 ssh/https 同仓同串、`deriveRepoId` 有 remote → `slug-hash8`（https/ssh 同 id）、无 remote 回退 path 派生、`topologyFilename` 拼 `kb-topology.gh-<id>.yaml`。
- push：注入假 `runGh`/`runGit` → 首推、no-op、干净 merge、冲突默认双端/base 零修改、`--write-conflict` 显式写 marker、`--force` 硬覆盖。
- pull：快进备份+原子写+validate、干净 merge、冲突默认双端/base 零修改、`--write-conflict` 显式写 marker、id 防错与 validate 失败保 `.bak`。
- `--analyze <cmd>`：注入桩 cmd → 断言收到位置参与环境变量，插件在其退出后退出。
- 认证降级：`gh` 缺失/`runGh` 报错 → 透传 + 提示、`--json` stdout 不被污染。
- 分发冒烟：`x-kb sync --help` 经 Git 式剥名路由到插件（复用外部子命令 fixture）。
- 新增 `test:plugin-sync` 脚本并接进 `package.json` 的 `check`。

## 分工 / 范围外
- 核心 CLI 保持确定性、纯 Node、近零依赖、不维护插件清单。
- 三方合并复用 `git merge-file`（不自研 diff 算法、不在仓内跑）。范围外（各自另议）：`diff`/`link`/`delete` 子命令、GitHub 以外 provider、插件市场/安装器/注册表、冲突自动续跑（解完标记要用户重跑）、纯 JS diff3 实现。

## 落地隔离
全部改动在 `.worktrees/feat-cli-sync-plugin`（分支 `feat/cli-sync-plugin`）内做，不碰 main（仓库偏好）。

---

## R2：`repo` provider —— 可算稳定指针后端（新增，且改为默认后端）

### 动机
gist 的 id 是 GitHub 随机发的、**算不出**,create/update 只能靠本地 sidecar 记的 `gist_id`;sidecar 在 `X_KB_DIR`(gitignored、每机一份)不跨机 → **换机/新克隆会 create 出重复 gist**。GitHub gist API 也没有「按文件名/属性查」的端点,发现只能 `LIST 全量 + 本地 filter`。

repo 不一样:**`owner/repo/path` 可确定寻址,而三段都能本地算** → 一次 `GET …/contents/{path}` 判碰撞(200=update / 404=create),**O(1)、无 LIST、丢 sidecar 也能重算收敛到同一处**。这就是「可算的稳定指针」。

### 可算稳定指针
```
owner = gh api /user .login        （或 X_KB_SYNC_OWNER 覆盖）
store = x-kb-sync-store            （default 仓名；X_KB_SYNC_STORE 覆盖）
path  = kb-topology-<repoId>.yaml  （repoId 由 repo-url 算出；repo 内不需 gh- 标签）
指针  = /repos/{owner}/{store}/contents/{path}
```
一个 store 仓可放多仓的拓扑(每 repoId 一个文件)。

### push（纯 GET，无 LIST）
1. `GET /repos/{owner}/{store}` → **404 就自动建私有 store 仓**（`gh repo create {owner}/{store} --private`）。
2. `GET …/contents/{path}`：
   - **404** → 远端不存在 = `first-push` → `PUT`（无 sha）create。
   - **200** → 响应带 `content`(base64) + blob `sha`;content = 远端 R → 三方合并 → `PUT`（带 sha）update。
3. 合并/base/repo-id 全复用（`conflict.mjs`/`merge.mjs` 不动）。**保底 = repo 自带 git 版本历史**(覆盖可回退，比 gist revision 更强)。

### pull
`GET …/contents/{path}`（`Accept: raw`）取 R → 与本地三方合并（同 gist）。碰撞检测就是这一次 contents GET。

### 泛化 provider 接口（命令层 provider 无关）
把命令层对 gist 的两处直连抽成 provider 方法,ctx 传 `{ state, repoId, repoUrl, defaultFilename }`：
```
interface Provider {
  fetch(ctx) → { content, updatedAt } | { missing: true }      // 取远端(gist:按id+名 / repo:按算出的path)
  store(ctx, content) → { persist, url, updatedAt }            // create-or-update,provider 内部判;返回要落 state 的字段
  isLinked(state) → boolean                                    // status 用(gist:有 gist_id / repo:有 store)
  webUrl(ctx) → string
}
```
- **gist 实现**：`fetch`=有 gist_id 才 GET;`store`=无 id create / 有 id edit;`persist`={provider:'gist', gist_id, remote_filename}。
- **repo 实现**：`fetch`=GET 算出的 path(404=missing);`store`=确保 store 仓→GET sha→PUT create/update;`persist`={provider:'repo', store, remote_path}。**不存随机 id**。
- 命令层 `push`/`pull`/`status` 只调 `fetch`/`store`/`isLinked`/`webUrl`;create vs update 由 provider 内部决定,命令不再区分。

### provider 选择
默认 **`repo`**（可算稳定指针）；gist 仍在，`--provider gist` 可选。首推把 `provider` 落进 state → 之后自动沿用。选择优先级：`state.provider`（已关联）> `--provider` flag > 默认 `repo`。bin 层读 state 定 provider 名再 `getProvider(name, {runGh})`。（lib 级 `getProvider` 缺省参数仍 `gist`，纯内部默认；产品默认由 bin 定为 repo。）

### sidecar（repo 形态）
`{ provider:'repo', store:'x-kb-sync-store', remote_path:'kb-topology-<repoId>.yaml', repo_id, repo_url, base_hash, base_synced_at, remote_updated_at }`。**无随机 id** —— 指针可重算,sidecar 纯缓存/加速。

### 认证
复用 gh。需 `repo` scope（建仓 + 写 contents），比 gist 的 `gist` scope 高。缺 scope → gh 报错原样透传。

### 范围内/外
- 内：`repo.mjs` provider、接口泛化、命令层去 gist 专属、`--provider` flag、provider 选择、TDD、真机验（建 store 仓那步显式确认）。
- 外：store 仓的清理/GC、多 owner/org store、按内容搜（GitHub 不支持）、gist→repo 迁移器。
