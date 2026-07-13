---
name: topology
description: 怎么维护 .kb-topology.yaml——手动起底 + edit + 备份规则
---

# 怎么维护 `.kb-topology.yaml`

## 三文件模型

| 文件 | 角色 | 入 git |
|---|---|---|
| `.kb-topology.base.yaml` | 基础生产真相源（成员/链谱/场景/闸门全枚举） | 是 |
| `.kb-topology.example.yaml` | 提交模板（`extends: base` + 增量演示） | 是 |
| `.kb-topology.yaml` | **运行时实体**（每机一份，靠 `extends` 继承 base） | **否**（默认 gitignored） |

加载优先级：**`X_KB_DIR` 指定目录下的 `.kb-topology.yaml`（存在则）** > 宿主根 `.kb-topology.yaml` > `.kb-topology.example.yaml`。`X_KB_DIR` 是「配置放哪」的**目录级**覆盖（相对路径按宿主根解析），写动词的默认落盘目标 `topologyPath` 也随它走。

## 两层 schema（skills 配置 / cli.nodes 节点）

`.kb-topology.yaml` 分两层（权威规范见 [`docs/architecture/topology-schema.md`](../../docs/architecture/topology-schema.md)）：

- **根级 `skills`** —— kb-* skill 的**配置**（`sub_modes` / 人批 `gates` / `entry_signals` / `enable`）。自由形态，不遵守 node 规范。
- **`cli.nodes`** —— **节点注册表**：flow/scenarios 可引用的可执行位。每个节点 `kind` ∈ {prompt, script, skill} + 载入目标（prompt 的 `payload`/`path`、script 的 `run`、skill 的 `ref===id`）+ 可选 `args`（参数袋）。**业务节点 / 内联 prompt / script 都加在这里，不是 root `skills`。**

一句判据：**带 `kind` 的是节点 → `cli.nodes`；只描述某 kb-* skill 怎么配的 → root `skills`。**

## 起底（手动，无 init 动词）

运行时文件由人工/AI 手动起底——没有 `kb-cli init` 动词。**注意 `X_KB_DIR`**：设了就落在该目录下，否则落宿主根。

```bash
# 默认（未设 X_KB_DIR）
cp .kb-topology.example.yaml .kb-topology.yaml
# 或：设了 X_KB_DIR 时落在该目录下
cp .kb-topology.example.yaml "$X_KB_DIR/.kb-topology.yaml"

node cli/kb-cli.mjs validate    # 起底后手动校验一次（validate 读同一 X_KB_DIR 覆盖，无需额外参数）
```

之后按需在运行时文件里增量加业务节点/链谱（`extends` 会把 base 合并进来，运行时文件只写增量即可）。

## 内置变量（免写死绝对路径）

加载态会对拓扑里的**字符串值**做 `${VAR}` 替换。两个内置变量，**零配置、跟随正在跑的 x-kb**：

| 变量 | 解析为 | 典型用途 |
|---|---|---|
| `${X_KB_HOME}` | x-kb 安装根（跟随正在跑的 `x-kb` 二进制自动推导） | 下游仓跨仓引 base：`extends: ${X_KB_HOME}/.kb-topology.base.yaml` |
| `${REPO_ROOT}` | 宿主仓根（`findRepoRoot(cwd)`） | 消费仓自加节点锚定自身：`run: node ${REPO_ROOT}/scripts/x.mjs` |

**为什么要它**：下游仓的运行时文件（常放在 `$X_KB_DIR` 目录，与 x-kb install 不同仓）想 `extends` 上游 base，只能写**跨仓绝对路径**——换机器/换克隆路径就断。用 `${X_KB_HOME}` 后该行恒可移植：

```yaml
# 之前（写死、脆）        extends: /path/to/x-kb/.kb-topology.base.yaml
# 之后（可移植）          extends: ${X_KB_HOME}/.kb-topology.base.yaml
```

规则细节：

- **只认大写 SNAKE**（`${X_KB_HOME}`）。小写 `${skills}`/`${plans}`（skill 正文层路径别名）原样穿过、零碰撞。
- **未知大写变量 → 报错**（列出可用），不留空、不绕成「文件不存在」。
- **替换只在内存加载态**：磁盘文件**永远保留 `${VAR}` 原文**。经 CLI 写动词（chain/node/enable/disable）改写走文档级定点编辑，也不会把变量烤成绝对路径。手撸编辑同理——写 `${X_KB_HOME}` 就好，别自己展开。

## 编辑（edit）

优先用动词改，别手撸 YAML（动词自带文档级编辑、保留注释、自动 validate）：

- `kb-cli chain <add|edit|rm> ...` — 链谱模板（`cli.flow.machines`）。
- `kb-cli node <add|edit|rm> ...` — 节点模板（写 **`cli.nodes`**）。root `skills` 配置目前手编（无专用动词）。
- `kb-cli enable` / `kb-cli disable` — 路由总闸 `cli.enable`。

> **改哪些场景、凭什么改**（删/禁用死场景、给缺口新增、把固化的宽场景裂开）——本文只讲机制,判断另见 `kb-cli skills get topology-curate`。

## 备份规则（关键）

**任何写 `.kb-topology.yaml` 前**，先判 git 托管状态：

- **已 git 托管** → 直接写（git 已有历史，不拿 `.bak` 污染工作区）。
- **非 git 托管**（gitignored/未跟踪/不在 git 仓，即默认情形）→ 覆盖前先快照
  `.kb-topology.yaml.bak-<YYYYMMDD-HHmmss>`，再写新内容。

经 CLI 动词（chain/node/enable/disable）改写时**自动**执行此规则（统一安全写）。
**手动 `cp`/手撸编辑运行时文件时，请自己照此备份**——手动改不经 CLI，规则不会自动生效。

判定命令：`git ls-files --error-unmatch <运行时文件>`（exit 0 = 已托管）。`<运行时文件>` 默认是宿主根 `.kb-topology.yaml`，设了 `X_KB_DIR` 则是 `$X_KB_DIR/.kb-topology.yaml`（备份 `.bak-<时间戳>` 也落在同目录）。
