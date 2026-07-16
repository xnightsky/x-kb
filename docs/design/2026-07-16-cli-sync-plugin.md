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
| `push` | `[--force] [--analyze <cmd>] [--json]` | 三方分析 → 可快进则推（首推 `gh gist create` 默认 secret=私有、非首推 `gh gist edit`）；冲突则拦。成功后推进 base（写 sidecar + 缓存 base 内容）。 |
| `pull` | `[<gist-id\|url>] [--force] [--analyze <cmd>] [--json]` | id 取自「参数 > sidecar」，都无 → 报错。三方分析 → 可快进则**先备份**再原子覆盖、跑 `x-kb validate` 复核；冲突则拦。成功后推进 base。 |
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
├── .kb-topology.yaml.remote      # 冲突时物化的远端内容（可见·外挂分析入料）
├── .kb-topology.yaml.base        # 冲突时物化的共同祖先（可见·外挂分析入料，缺 base 缓存则不产）
└── .kb-sync/
    ├── state.json                # { provider, gist_id, remote_filename, repo_id, repo_url, base_hash, base_synced_at, remote_updated_at }
    └── base.yaml                 # 上次同步一致内容的缓存（= base_hash 对应字节，供三方外挂合并）
```

- `state.json` 的 **`base_hash`** 是冲突分析的支点（= 上次成功同步时双方一致内容的 sha256）。
- `remote_filename` 是 gist 内那个文件的名字，**由 repo-url 派生的精简 id 拼成**（见下一节），首推时算出并记入 state；之后 push/pull 一律以 state 记录为准。
- `base.yaml` 缓存 base 的**内容**（不止 hash），使冲突时能给外挂真正的三方（base/local/remote）而非两方。
- **不**把 gist_id 塞进拓扑 YAML：会污染可 `extends`/可共享的配置，且会被同步进 gist 形成自引用。
- **自仓 gitignore**：`.gitignore` 追加 `.kb-sync/`、`.kb-topology.yaml.bak`、`.kb-topology.yaml.remote`、`.kb-topology.yaml.base`。消费方 X_KB_DIR（`.tmp/.x-kb`）本已整体 ignored。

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

## 冲突分析机制（push/pull 前置闸，核心）

### 三方模型
| 记号 | 含义 | 来源 |
|---|---|---|
| **base** | 上次成功同步双方一致内容的 hash（共同祖先） | `state.json.base_hash` |
| **L** | 当前本地 `.kb-topology.yaml` 的 hash | 现读现算（`node:crypto` sha256） |
| **R** | 当前远端 gist 目标文件的 hash | `gh gist view <id>` 取内容现算 |

push 与 pull **都先抓一次远端算 R**——这就是「动手前的冲突分析」。

### 判定表（纯函数 `analyze({base, local, remote}) → verdict`）
| L vs base | R vs base | verdict | push | pull |
|---|---|---|---|---|
| = | = | `in-sync` | no-op | no-op |
| ≠ | = | `local-ahead` | ✅ 快进推 | ⛔ 需 `--force`（会丢本地改） |
| = | ≠ | `remote-ahead` | ⛔ 需 `--force`（会丢远端改） | ✅ 快进拉 |
| ≠ | ≠ 且 L≠R | `diverged`（真冲突） | ⛔ 硬拦 | ⛔ 硬拦 |
| base 未知 | 远端不存在 | `first-push` | ✅ create | — |
| base 未知 | 远端有内容 | `first-contact` | ⛔ 当 diverged | 本地无→✅拉；有且异→⛔ |

一句话：**只在「你要动的那侧自 base 未变」才快进;对侧领先或双改一律拦。**

### 拦截时的两条出路

**出路 A — `--force`（按方向覆盖，各有保底）**
- `push --force`：认了丢远端改动、覆盖远端。**保底 = gist revision 历史**（`gh gist view <id> --rev <sha>` 找回）。
- `pull --force`：认了丢本地改动、覆盖本地。**保底 = 覆盖前写 `.kb-topology.yaml.bak`**。

**出路 B — 冲突物化，交任意外挂分析（"拿出来任意外挂分析"）**
拦截时（`diverged` / 需 force 的两态）执行：
1. 物化可见兄弟文件：`local`=原封不动的 `.kb-topology.yaml`、`remote`=`.kb-topology.yaml.remote`、`base`=`.kb-topology.yaml.base`（有缓存才产）。
2. 以**专用冲突退出码 `3`** 退出（区别于 gh/usage 等一般失败），供外部编排 `if exit==3 then …` 精确分支。
3. `--json` stdout 输出机器契约：
   ```json
   { "status": "conflict", "verdict": "diverged",
     "provider": "gist", "gist_id": "…",
     "files": { "local": "…", "remote": "…", "base": "…|null" },
     "hashes": { "local": "…", "remote": "…", "base": "…" },
     "hint": "…" }
   ```
   人类 stdout：清晰冲突说明 + 三份文件路径 + 下一步（`--force` 方向，或跑任意分析/合并工具后再 push）。
4. **`--analyze <cmd>` 便捷钩子**：给了则物化后 spawn `<cmd>`（`stdio:'inherit'`），既按位置传 `<local> <remote> [<base>]`，也置环境变量 `X_KB_SYNC_TOPOLOGY/LOCAL/REMOTE/BASE`（避各家合并工具入参序不一）。`<cmd>` 退出后本插件即退出（不自动续跑）；用户用工具解决后自行 `push`/`push --force`。`<cmd>` 可为任意外部工具或另一个 x-kb 插件（如未来的 `x-kb-merge`）。

### 不做行级合并
拓扑 YAML 带 `extends`/锚点/注释，机器行级合并易产坏文件。v1 只做**整文件** block+force，把合并交回人/外挂。与既有「手编+备份+validate」哲学一致。

## push 流程
1. `locate` 拓扑文件；不存在 → 错误退出。
2. 读本地字节、算 L。读 `state.json`（可能无）。
3. 有 gist_id → `provider.pull` 抓远端算 R；无 gist_id → `first-push`/`first-contact` 判定。
4. `analyze` → `in-sync` no-op（退 0）；`local-ahead`/`first-push` 快进；其余按「冲突物化」处理（除非 `--force`）。
5. 快进/`--force`：首推 `gh gist create`（无 `--public`=secret）解析 id/url；非首推 `gh gist edit <id>`。写临时后原子 rename 只针对本地写；gist 写由 gh 负责。
6. 成功 → 更新 `state.json`（gist_id、base_hash=L、base_synced_at、remote_updated_at）+ 缓存 `base.yaml`=本地字节。
7. 输出 gist url + verdict（`--json` 对应结构）。

## pull 流程
1. 解析 gist_id（参数 > sidecar），无 → 错误。参数 id 与 sidecar 记录不一致且无 `--force` → 拒（防拉错 gist）。
2. `provider.pull` 抓远端算 R；读本地算 L（本地可能不存在）；读 base。
3. `analyze` → `in-sync` no-op；`remote-ahead`/本地无文件 快进；其余按「冲突物化」处理（除非 `--force`）。
4. 快进/`--force`：本地存在则先 `.kb-topology.yaml.bak` 备份 → 临时文件写远端内容 → 原子 rename 覆盖。
5. **`x-kb validate`**（内置动词，继承同 cwd/`X_KB_DIR`，不受递归哨兵限制）复核拉下来的文件；失败 → 大声告警 + 指明 `.bak` 完好，退非 0。
6. 成功 → 更新 `state.json`（base_hash=R、时间戳）+ 缓存 `base.yaml`=远端字节。
7. 输出 verdict（`--json` 对应）。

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
- `conflict.mjs`（纯函数）：六态 verdict 全覆盖（含 base 未知的 first-push/first-contact）。
- `state.mjs`：读写 round-trip、缺字段容错、base.yaml 缓存一致。
- `locate.mjs`：`X_KB_DIR` 绝对/相对、回退找 `.git`。
- `repo-id.mjs`：`normalizeRepoUrl` 归一 ssh/https 同仓同串、`deriveRepoId` 有 remote → `slug-hash8`（https/ssh 同 id）、无 remote 回退 path 派生、`topologyFilename` 拼 `kb-topology.gh-<id>.yaml`。
- push：注入假 `runGh` → 首推 create、非首推 edit、`in-sync` no-op、冲突物化（产 remote/base 文件 + 退出码 3 + `--json` 契约）、`--force` 越闸。
- pull：快进备份+原子写+调 validate、冲突物化、id 缺失/不一致、validate 失败保 `.bak`。
- `--analyze <cmd>`：注入桩 cmd → 断言收到位置参与环境变量，插件在其退出后退出。
- 认证降级：`gh` 缺失/`runGh` 报错 → 透传 + 提示、`--json` stdout 不被污染。
- 分发冒烟：`x-kb sync --help` 经 Git 式剥名路由到插件（复用外部子命令 fixture）。
- 新增 `test:plugin-sync` 脚本并接进 `package.json` 的 `check`。

## 分工 / 范围外
- 核心 CLI 保持确定性、纯 Node、近零依赖、不维护插件清单。
- 范围外（各自另议）：`diff`/`link`/`delete` 子命令、GitHub 以外 provider、插件市场/安装器/注册表、`--analyze` 之外的自动合并续跑、内建三方合并算法。

## 落地隔离
全部改动在 `.worktrees/feat-cli-sync-plugin`（分支 `feat/cli-sync-plugin`）内做，不碰 main（仓库偏好）。
