# kb-cli 人类操作教程

这是一份给**人**看的命令行操作教程，不是 AI 路由协议，也不是架构决策记录。你手上如果拿着一个意图，想快速确认该进哪个 KB 成员、链谱该怎么跑、拓扑/文档有没有挂，就读这里。

`kb-cli` 是 KB 族的**拓扑与链路 CLI**：从 `topology.yaml` 读取成员、链谱、L0 短路判据和场景信号，提供路由目录、拓扑校验、Mermaid 生成、场景确定性匹配、多跳链路状态机等动词。脚本本身不调用 LLM，所有判断都是确定性的，适合人机协作与 CI 接入。

---

## 快速上手（3 条最常用）

这三条命令足够覆盖 80% 的日常排查：先看路由目录，再校验拓扑，最后按需重新生成 Mermaid。

```bash
# 1. 查看当前路由目录 + 对某意图的命中建议
node cli/kb-cli.mjs chains --text "修 bug"
```

输出片段：

```text
**[kb-routing]** 路由目录（topology.yaml 运行时投影）

## 命中建议
**[kb-routing]** 信号「bug」→ kb-recall(L1)
链路模板: kb-recall

## 活跃链路实例（0）
无

## 链谱模板（12）
tech-selection  技术选型  kb-recall → external-sources → comparison-matrix → kb-plan
...
```

```bash
# 2. 校验 topology.yaml 是否自洽
node cli/kb-cli.mjs validate
# → ✓ topology.yaml 校验通过 (...)
```

```bash
# 3. 重新生成 Mermaid 生成物（拓扑 / 链谱）
node cli/kb-cli.mjs render
# 产物写入 kb-routing/references/generated-*.mmd.md，勿手改
```

---

## 按场景使用每个动词

### `chains` — 路由目录

`chains` 把 `topology.yaml` 里的链谱、成员、L0 短路判据，叠加 `kb-flow` 的活跃实例态，打印成一份运行时目录。

| 场景 | 命令 |
| --- | --- |
| 给人看的完整目录 | `node cli/kb-cli.mjs chains` |
| 带命中建议 | `node cli/kb-cli.mjs chains --text "拆分任务步骤"` |
| hook 只读实例态 | `node cli/kb-cli.mjs chains --status` |
| 机器消费 | `node cli/kb-cli.mjs chains --json` |

命中建议示例：

```bash
node cli/kb-cli.mjs chains --text "查外部 API"
```

如果信号没命中任何场景，会输出 `留白：交 AI 判断`；这正是 KB 路由的「留白」设计——不是每个意图都必须被脚本硬路由。

`--status` 只吐活跃实例态，供 hook 注入探针使用；**无活跃实例时输出为空**（不是占位文字，而是真的什么都不打印）。

> `--status` 不会写 `sync` 标记，避免 hook 自己形成假同步回路。

---

### `validate` / `render` — 拓扑校验与渲染

`validate` 检查 `topology.yaml` 的 schema + 结构约束：无环、跳数、成员存在、闸门声明等。

```bash
node cli/kb-cli.mjs validate
node cli/kb-cli.mjs validate --json   # 输出 { ok, errors, path }
```

`render` 在校验通过后，把拓扑渲染成 4 份 Mermaid 生成物：

| 产物 | 说明 |
| --- | --- |
| `kb-routing/references/generated-topology-macro.mmd.md` | 宏观任务生命周期（KB 作为再入调度面） |
| `kb-routing/references/generated-topology-meso.mmd.md` | 中观多级决策树 |
| `kb-routing/references/generated-topology-micro.mmd.md` | 微观成员协作网 |
| `kb-routing/references/generated-chains.mmd.md` | 链谱 hop 序列 |

```bash
node cli/kb-cli.mjs render            # 写盘
node cli/kb-cli.mjs render --stdout   # 只打印，不写盘（调试/查看）
```

> 这些生成物都是「真相源导出件」，不要手改。改了也会在下次 `render` 时被覆盖。

---

### `resolve` — 场景特征确定性匹配

`resolve` 根据 `topology.yaml` 里的 `scenarios` 和 `l0_short_circuit` 做规则级匹配，无命中时输出 `留白：交 AI 判断`。

```bash
node cli/kb-cli.mjs resolve --text "拆分任务步骤"
# → **[kb-routing]** 信号「拆分」→ kb-plan(plan-write·L2)
#   链路模板: kb-plan
```

L0 短路示例：

```bash
node cli/kb-cli.mjs resolve --text "rename utils.ts"
# → **[kb-routing]** L0 短路 · 机械操作 → 不走 KB
```

> L0 机械操作按 `rename / move / format` 等英文信号词命中（中文意图未必触发）；完整 6 类 L0 判据见 `chains` 输出的「L0 短路」小节。

常用开关：

| 开关 | 作用 |
| --- | --- |
| `--text "..."` | 待匹配意图文本 |
| `--depth L1` | 强制覆盖 depth（否则取 scenario 默认或 `.kb-manifest.yaml` 的 `policy.default_depth`） |
| `--session-recall-done` | 触发「同 session 重复 recall」的 L0 短路 |
| `--json` | 输出完整 JSON（含 `scenario_id`、`route_to`、`sub_mode`、`default_depth`、`chain_template`） |

---

### `flow` — 多跳链路状态机

`flow` 把 `kb-routing` 排出的多跳链落到磁盘状态，按会话/实例两级隔离，24h 未动则惰性淘汰。它专治「AI 只点第一跳」：每推进一次，`kb-flow` 就给出下一步 dispatch，直到链完成。

| 命令 | 作用 |
| --- | --- |
| `start "<链>" [--as <名>]` | 手写链播种（逗号分隔，每项 `node` 或 `node:arg`，≥2 跳） |
| `start --chain <id> [--as <名>]` | 从 `topology.yaml` 的 `chains` 实例化 |
| `next --on <名> --result "..."` | 当前跳标 done，推进到下一跳 |
| `amend --on <名> "<新余链>"` | 替换 cursor 起的余链（保留已 done） |
| `status --on <名>` | 只读重打印当前链路态 |
| `list` | 列出所有活跃实例（`▸` 标本会话） |
| `abort --on <名>` | 中止并清状态 |
| `--print` | 反向提示模式：输出包裹成 `[kb-flow▸AI] ...`，让 AI relay + 续 pump |

最小示例（从链谱启动）：

```bash
node cli/kb-cli.mjs flow start --chain recall-external-plan --as demo
```

输出：

```text
**[kb-flow]** 链路启动 · 3 跳（实例：demo）
┌─ kb-flow ───────────────────────────
│ → recall           DISPATCH  (1/3)
│   external-sources pending
│   plan             pending
└────────────────────────────────────
下一步：调起 kb-recall；出结论后运行
  node skills-def/kb/cli/kb-cli.mjs flow next --on demo --result "<一句话>"
```

推进：

```bash
node cli/kb-cli.mjs flow next --on demo --result "已召回内部规则"
```

输出：

```text
**[kb-flow]** 流转 · recall 完成（实例：demo）
┌─ kb-flow ───────────────────────────
│ ✓ recall           done   「已召回内部规则」
│ → external-sources DISPATCH  (2/3 · 因:已召回内部规则)
│   plan             pending
└────────────────────────────────────
```

单跳链会被拒绝，因为单跳/L0 应该由 `kb-routing` 直接处理：

```bash
node cli/kb-cli.mjs flow start "kb-recall"
# → [kb-flow] 单跳无需 flow：链至少 2 跳，单源直达请由 kb-routing 处理。
```

完整命令表与再入环语义见 [`kb-routing/references/routing-topology-and-chains.md`](kb-routing/references/routing-topology-and-chains.md)。

---

### `chain add / edit / rm` — 配置链谱模板

`chain` 动词族直接修改 `topology.yaml`，并在落盘前自动 `validate` + 自动 `render`。失败时不会写文件。

```bash
# 新增链谱
node cli/kb-cli.mjs chain add my-flow \
  --name "我的复合链路" \
  --hops "kb-recall,kb-websearch,kb-plan"

# 编辑链谱
node cli/kb-cli.mjs chain edit my-flow --name "改名后的链路" --hops "kb-recall,kb-plan"

# 删除链谱
node cli/kb-cli.mjs chain rm my-flow
```

`--hops` 接受逗号分隔的短名，支持 `node:arg` 形式（如 `kb-recall:L3`）。修改后 `topology.yaml` 里的注释和格式会被尽量保留（基于 `yaml.parseDocument` 文档级编辑）。

---

## 独立脚本（B 类：直接按路径跑）

除了 `kb-cli` 统一入口，仓库还保留了几个独立的确定性脚本，供人/CI 按路径直接调用。

| 脚本 | 典型用法 | 说明 |
| --- | --- | --- |
| `cli/kb-doctor.mjs` | `node cli/kb-doctor.mjs` / `--deep` / `--digest` / `--json` / `--fix` | 聚合诊断：一致性、路由结构、源探测、skill 安装链接。`--digest` 恒 exit 0，供 SessionStart hook 注入；`--fix` 只补安装链接。<br>⚠️ 会探测宿主项目的 `skills-def/`、`.claude/skills` 等目录，在 x-kb 自仓运行可能报错，应在消费方仓库使用。 |
| `cli/kb-resolve.mjs` | `node cli/kb-resolve.mjs plans` / `policy.default_depth` / `external_sources` | 解析 `.kb-manifest.yaml` 的 `${key}` 路径与 policy 档位；manifest 缺失时回退默认值。 |
| `cli/kb-scan-drift.mjs` | `node cli/kb-scan-drift.mjs [--json]` | 死路径侦察，只读、只报账实断言类的脏链。输出喂给 `kb-curate scan`，propose/execute 仍需人批。 |
| `cli/kb-check-consistency.mjs` | `node cli/kb-check-consistency.mjs` | TODO.md 归档链接、plans status、superseded_by 指向、manifest 路径。 |
| `cli/kb-check-routing.mjs` | `node cli/kb-check-routing.mjs` | 触发词互斥、子模式 fixture 覆盖、级联引用闭合。 |
| `cli/kb-check-topology.mjs` | `node cli/kb-check-topology.mjs` | `topology.yaml` ↔ README 单向对账。 |

kb-resolve 示例：

```bash
node cli/kb-resolve.mjs plans
# → docs/plans（.kb-manifest.yaml 缺失时回退默认值）

node cli/kb-resolve.mjs policy.default_depth
# → L1
```

kb-scan-drift 示例：

```bash
node cli/kb-scan-drift.mjs
# → **[kb-scan-drift]** 死路径侦察候选清单...
#    ✓ 无死路径候选。
```

> 在宿主项目里，这些脚本通常位于 `skills-def/kb/cli/` 下；在 x-kb 仓库本身，入口就是仓库根下的 `cli/`。

---

## 代码分层速览（给维护者）

`cli/` 目录结构一句话：根目录是可执行入口，`lib/` 是共享内核+持久化，`domain/` 是领域逻辑，`render/` 是 Mermaid 渲染，`commands/` 是子命令 handler。

| 目录 | 代表文件 | 职责 |
| --- | --- | --- |
| `cli/` | `kb-cli.mjs`、`kb-doctor.mjs`、`kb-resolve.mjs`… | 可执行入口 |
| `cli/lib/` | `kb-manifest.mjs`、`kb-topology.mjs`、`skill-map.mjs`、`artifacts.mjs` | 共享解析、映射、写盘 |
| `cli/domain/` | `kb-topology-validate.mjs`、`kb-topology-resolve.mjs`、`kb-topology-flow.mjs`、`kb-flow.mjs` | 校验、匹配、链实例化、状态机 |
| `cli/render/` | `kb-topology-render.mjs` | topology.yaml → Mermaid |
| `cli/commands/` | `validate.mjs`、`render.mjs`、`kb-topology-chains.mjs`、`kb-topology-config.mjs` | 子命令 handler |

详细的完整目录树见仓库根 [`README.md`](../README.md) 的「目录结构」一节。

---

## 与其它文档的关系

| 文档 | 它管什么 | 什么时候读 |
| --- | --- | --- |
| `kb-routing/SKILL.md` | AI 的零读取路由协议：先宣告、再分发、L0 短路、留白原则 | 写 Agent 提示词或调试路由行为 |
| `kb-routing/references/routing-topology-and-chains.md` | 三层拓扑完整叙事 + `kb-flow` 全命令表 + 5 条通用链谱 | 需要排链/再入/多跳细节时 |
| `docs/design/*.md` | 架构决策记录（routing CLI 运行时化、recall-eval 迁移、N1 对账等） | 想理解为什么这么设计 |
| `README.md` | 模块总览、成员职责、深度协议、目录结构 | 第一次接触 KB 族 |
| 本教程 | 人怎么敲命令、看到什么 | 日常操作与 CI 接入 |

---

## 一句话总结

日常操作三板斧：`chains` 看目录，`validate` 保健康，`render` 同步图；多跳链交给 `flow` 管状态；拓扑配置用 `chain add|edit|rm`；定期检查交给 `kb-doctor` / `kb-scan-drift` / `kb-check-*`。
