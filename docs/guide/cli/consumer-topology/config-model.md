# 消费方配置模型：一份 `extends: base` 的纯增量

先看 [`../concepts.md`](../concepts.md) 建立「拓扑文件是唯一真相源」的心智；本篇只补消费方视角：**你写的不是完整拓扑，是一份加法式增量。**

## 运行时文件的身份

`.kb-topology.yaml` 是**运行时实体**——每台机一份、`gitignore`、由全局 env `X_KB_DIR` 目录级重定向。它靠 `extends` 继承 base，自己只写增量。

```yaml
extends: ${X_KB_HOME}/.kb-topology.base.yaml   # 跨仓引 base，别写死绝对路径

cli:                    # 增量几乎都落 cli：节点注册表 + flow + 场景 + 总闸
  enable: true          # 总闸（可选）
  nodes:                # 只写你新增/填实的节点（节点注册表：kind + 载入目标）
    # ...
  flow:                 # 只写你新增的 machine
    # ...
  scenarios:            # 只写你新增的场景
    # ...
```

合并后的完整根级仍是 `version` / `skills` / `cli` 三段（`version` 从 base 继承，无需复述；见 `cli/lib/kb-topology-extends.mjs` `mergeTopology`，第 184–199 行，末态 `data` 组装第 193–197 行）。但**消费方的增量几乎只写 `extends` + `cli`**（`cli.nodes` / `flow` / `scenarios` / `enable`）：业务节点、填实的抽象槽、自定义节点全归 `cli.nodes` 节点注册表；根级 `skills` 是 kb-\* skill 的**配置层**（`sub_modes` / `gates` / `entry_signals` 等，不遵守 node 规范），消费方不改 kb-\* 配置时**整段省略**——base 已把 9 个 kb-\* 的配置给全。只有当你要覆盖某个 kb-\* skill 的配置时，才在增量里补一段根级 `skills`。

## `X_KB_DIR`：把运行时文件搬出仓外

不想让 `.kb-topology.yaml` 落在仓根、污染工作区？设全局 env `X_KB_DIR` 指向一个目录，x-kb 就去 `$X_KB_DIR/.kb-topology.yaml` 读写（`cli/lib/kb-topology.mjs` `envTopologyOverride`，第 73–78 行；写动词默认落盘目标 `topologyPath`，第 81 行）。

- 相对路径按**宿主根**解析（例如 `X_KB_DIR=<config-dir>`，落在 `<host-repo>/<config-dir>/.kb-topology.yaml`；挑一个已 gitignore 的目录即可）。
- **存在性守卫**：`resolveTopologyPath`（第 362–371 行）只有目标真存在才采用 `X_KB_DIR` 覆盖，否则回退宿主根 `.kb-topology.yaml` / `.kb-topology.example.yaml`——一条全局 `X_KB_DIR` 不会误伤没接入 x-kb 的其它仓。

## `${X_KB_HOME}` / `${REPO_ROOT}`：跨仓引路，别写死绝对路径

`extends` 路径与任何字符串值都支持两个内置变量插值（`cli/lib/kb-topology-vars.mjs`）：

| 变量 | 值 | 来源 |
| --- | --- | --- |
| `${X_KB_HOME}` | x-kb 安装根 | 从正在跑的二进制位置自动上溯（`cli/lib` → `../..`），**零配置**（第 26 行） |
| `${REPO_ROOT}` | 宿主仓根 | `findRepoRoot(cwd)`（第 37 行） |

只认**大写 SNAKE** 令牌 `${UPPER_SNAKE}`（第 42 行）；小写 `${skills}`/`${plans}` 那套是 skill 正文层路径别名，原样穿过、零碰撞。未知大写令牌 **fail loud 报错**（第 59–62 行），拼错立刻暴露，不会绕圈报「文件不存在」。

> 所以跨仓引 base 一律写 `extends: ${X_KB_HOME}/.kb-topology.base.yaml`——它跟着你正在跑的 x-kb 二进制走，换机、换安装路径都不用改文件。

插值发生在**内存加载态**；磁盘文件永远保留可移植的 `${VAR}` 原文（第 18–19 行注释），不会被烤成绝对路径。

## 合并语义：为什么手编纯加法是安全的

`extends` 在 schema 校验**之前**展开（`cli/lib/kb-topology.mjs` 第 421–423 行），逐段合并（`cli/lib/kb-topology-extends.mjs`），语义都偏向「派生只加、少破坏」：

| 段 | 合并规则 | 出处 |
| --- | --- | --- |
| `cli.nodes.<新 id>` | 追加 | `mergeNodes` 第 96 行 |
| `cli.nodes.<同 id>.kind` | **不可跨继承改**（冲突报错） | `mergeNodes` 第 97–100 行 |
| `cli.nodes.<id>.args` | **浅合并** | `mergeNodes` 第 102–104 行 |
| `skills.<新 id>`（root 配置层） | 追加 | `mergeSkills` 第 67 行 |
| `skills.<同 id>` | `sub_modes`/`entry_signals` 去重追加、`gates` 按 `sub_mode` 治理锁、其余标量覆盖（**无 kind-lock**——skills 不带 kind） | `mergeSkills` 第 69–78 行（gates 锁 `mergeSkillGates` 第 39–54 行） |
| `cli.scenarios[同 id]` | **原位整项替换** | `mergeScenarios` 第 134 行 |
| `cli.scenarios[新 id]` | 追加**末尾**（顺序 = 优先级） | 同上（第 135 行） |
| `cli.flow.machines[id]` | 按 id **upsert**（同 id 覆盖标量、新 id 追加） | `mergeKeyedList` 第 110–127 行（第 154 行调用） |
| `cli.enable` | 派生覆盖（`??` 保留显式 `false`） | `mergeCli` 第 169–170 行 |

**推论**：你在增量里写的每个新 id 都是纯追加，不动 base；填实同名槽是「补字段」不是「改 kind」；场景同 id 才替换、新 id 只追加。手编一份加法式 YAML 不会静默破坏 base——真出错（如改了 kind、引了不存在的成员）会在 `x-kb validate` 挡下。

### override 规则之间：合并，不是短路

上面表格管的是 extends **跨文件**合并；**同一份文件里 override 规则之间也是合并**——所有命中的规则都参与，按「具体度升序 → 同具体度按声明顺序」逐条深合并，越具体越后合并、后合并者赢同名 key。例如 `{host:'*', model:'weak'}`（具体度 1）设 `enabled:true`，`{host:'claude', model:'weak'}`（具体度 2）只改 `armThreshold`：claude 上最终 `enabled:true` 被继承、阈值来自细规则。完整语义与暗坑见 [`2026-07-20-overrides-target-selector.md`](../../design/2026-07-20-overrides-target-selector.md) §六 与 [`mechanics-gotchas.md`](mechanics-gotchas.md)。

## 校验走哪条路

改完只跑一条只读命令：

```bash
x-kb validate      # 展开 extends → 校验合并后的整体（schema + 图语义）
```

`validate` 经 `loadTopology` → `expandExtends`（`cli/lib/kb-topology.mjs` 第 423 行）先把 base 合进来，再校验。所以它看到的是**合并后的完整拓扑**——你增量里 `route_to: kb-recall`、machine 里串 `kb-plan` 这些 base 节点都能被认出来。

> ⚠️ 写动词（`node/chain add`）的内部校验**不**走这条路——它校验的是**未展开的增量**，base 节点会被当「未知节点」挡下。这正是消费方不该用写动词的原因之一，详见 [`mechanics-gotchas.md`](mechanics-gotchas.md)。
