# `.kb-topology.yaml` 内置变量插值（`${X_KB_HOME}` / `${REPO_ROOT}`）

- 日期：2026-07-13
- 状态：已实现（分支 `feat/topology-vars`）
- 关联：`X_KB_DIR` 目录级覆盖（`cli/lib/kb-topology.mjs` envTopologyOverride）；extends 继承（`docs/design/2026-07-10-topology-extends-inheritance.md`）

## 背景与动机

下游消费仓（如 consumer）把运行时 `.kb-topology.yaml` 放在自己仓的 `$X_KB_DIR` 目录（`.tmp/.x-kb/`），想 `extends` 上游 x-kb 的 base 真相源。但运行时文件与 x-kb install **不同仓**，`extends` 只能写**跨仓绝对路径**：

```yaml
extends: /path/to/x-kb/.kb-topology.base.yaml   # 写死、换机器/换克隆路径即断
```

文件里其余部分已可移植（`X_KB_DIR` 重定向运行时文件位置、相对 `extends` 按文件自身目录解析），**唯一**不可移植的就是这跨仓一跳。

关键事实：**x-kb 已知道自己装在哪**——`cli/kb-cli.mjs` 从 `import.meta.url` 推出 `kbRoot`。所以一个 `${X_KB_HOME}` 变量可零配置解析。

## 目标 / 非目标

**目标**：加载态支持 `${VAR}` 插值，让 `extends`/`path`/`run` 等免写死绝对路径。内置两变量：`${X_KB_HOME}`（x-kb 安装根）、`${REPO_ROOT}`（宿主仓根）。

**非目标（YAGNI）**：
- **不做** `vars:` 自定义变量段——引入新语义面，当前无需求。
- **不做**任意 `${ENV}` 环境变量透传——最不可控（拼错静默为空），且未知变量报错正是我们要的。
- **不改**写路径——写动词继续走文档级定点编辑，磁盘保留 `${VAR}` 原文。

## 关键推论：为什么必须「全字符串」而非「仅 extends」

`${REPO_ROOT}` 在 `extends` 里**无用**（extends 本就相对文件目录解析；跨仓跳要的是 `X_KB_HOME`）。它的用武之地只在消费仓自加节点的 `path:`/`run:`。故「只在 extends 插值」会让 `${REPO_ROOT}` 变死变量——**变量必须在所有字符串值生效**。

## 设计

**语法**：`${UPPER_SNAKE}`。正则只认大写 SNAKE，小写 `${skills}`/`${plans}`（skill 正文层 `DEFAULT_PATHS` 别名）原样穿过，零碰撞。

**变量集（2 内置，run-global 常量）**：
- `${X_KB_HOME}` = `resolve(<本模块 cli/lib>, '../..')`，即 x-kb 仓根。**不复用** `repoRoot`（那是宿主仓，下游跑时会指向 consumer，取不到 base）。
- `${REPO_ROOT}` = `findRepoRoot(cwd)`（复用 `kb-paths.repoRoot`）。

**何时替换**：加载态，每次 `parseYaml` 之后立刻对该文件对象跑一遍。因两变量都是全局常量，「每文件解析后就地替换」等价于「全展开后统一替换」，且顺带解析 `extends` 路径本身。落点：`loadTopology`（顶层文件，须在 `expandExtends` 前，兼顾无 extends 的运行时文件）+ `expandExtends` 内每个 base（`vars` 透传）。

**未知变量 → 报错**（fail loud，列出可用）。没开 env 透传，未知即拼写错，报错远好过留空绕成「`${X_KB_HOM}/base.yaml` 文件不存在」。

**写回不变式**：替换只在内存加载态；`chain/node/enable/disable` 全走 `yaml.parseDocument` 定点编辑，磁盘永远保留 `${VAR}` 原文。由现有 config/toggle 的 parseDocument 路径天然保证。

## 单元划分

| 单元 | 职责 |
|---|---|
| `cli/lib/kb-topology-vars.mjs`（新） | `buildVarMap()` → `{X_KB_HOME, REPO_ROOT}`；`interpolateVars(obj, vars)` 递归替换 + 未知报错（纯函数） |
| `cli/lib/kb-topology.mjs` `loadTopology` | parse 后、`expandExtends` 前对顶层 data 插值；vars 传入 expandExtends |
| `cli/lib/kb-topology-extends.mjs` `expandExtends` | 新增 `vars` 形参；每个 base parseYaml 后插值 |
| `skills-data/topology/SKILLS.md` / `.kb-topology.example.yaml` | 变量说明与跨仓 extends 示范 |
| `tests/topology-vars.test.mjs`（新） | 见下 |

## 测试（确定性，11 例全绿）

`interpolateVars` 整串/子串/递归/非字符串穿过/小写不误伤/未知报错/纯函数；`buildVarMap` 两键+绝对路径+指向真实安装根+overrides；端到端 `extends: ${X_KB_HOME}/base` 经 `loadTopology` 展开成功、未知变量报可读错误；写回不变式 parseDocument 保留 `${VAR}`。已并入 `pnpm run check`。

## 收尾状态

零回归（唯一红为预先存在的 `scenarios menu` 用例，与本特性正交，见 `.tmp/buffer/tmp.md#4`）。真实 CLI 端到端已验证：`validate`（跨仓 `${X_KB_HOME}` extends，exit 0）+ 写动词 `disable`（磁盘保留 `${X_KB_HOME}`）。
