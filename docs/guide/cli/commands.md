# 子命令详解

> **CLI 定位**：CLI 是可选的外部确定性执行器，读取 AI/用户维护的 topology/config 数据（`topology.yaml`），驱动流程。
> Skill 本身不依赖 CLI，它的入参来自调用方上下文，不是来自 CLI 配置。

## `chains` — 路由目录

`chains` 把 `topology.yaml` 里的链谱、成员、L0 短路判据，叠加 `kb-flow` 的活跃实例态，打印成一份运行时目录。

| 场景 | 命令 |
| --- | --- |
| 给人看的完整目录 | `x-kb chains` |
| 带命中建议 | `x-kb chains --text "拆分任务步骤"` |
| hook 只读实例态 | `x-kb chains --status` |
| 机器消费 | `x-kb chains --json` |

命中建议示例：

```bash
x-kb chains --text "查外部 API"
```

如果信号没命中任何场景，会输出 `留白：交 AI 判断`；这正是 KB 路由的「留白」设计——不是每个意图都必须被脚本硬路由。

`--status` 只吐活跃实例态，供 hook 注入探针使用；**无活跃实例时输出为空**（不是占位文字，而是真的什么都不打印）。

> `--status` 不会写 `sync` 标记，避免 hook 自己形成假同步回路。

---

## `validate` / `render` — 拓扑校验与渲染

`validate` 检查 `topology.yaml` 的 schema + 结构约束：无环、跳数、成员存在、闸门声明等。

```bash
x-kb validate
x-kb validate --json   # 输出 { ok, errors, path }
```

`render` 在校验通过后，把拓扑渲染成 4 份 Mermaid 生成物：

| 产物 | 说明 |
| --- | --- |
| `kb-routing/references/generated-topology-macro.mmd.md` | 宏观任务生命周期（KB 作为再入调度面） |
| `kb-routing/references/generated-topology-meso.mmd.md` | 中观多级决策树 |
| `kb-routing/references/generated-topology-micro.mmd.md` | 微观成员协作网 |
| `kb-routing/references/generated-chains.mmd.md` | 链谱 hop 序列 |

```bash
x-kb render            # 写盘
x-kb render --stdout   # 只打印，不写盘（调试/查看）
```

> 这些生成物都是「真相源导出件」，不要手改。改了也会在下次 `render` 时被覆盖。

---

## `resolve` — 场景特征确定性匹配

`resolve` 根据 `topology.yaml` 里的 `scenarios` 做规则级匹配（含 `category: 短路型` 的短路判据项，`l0_short_circuit` 顶层段已废除、并入 scenarios），无命中时输出 `留白：交 AI 判断`。

```bash
x-kb resolve --text "拆分任务步骤"
# → **[kb-routing]** 信号「拆分」→ kb-plan(plan-write·L2)
#   链路模板: kb-plan
```

L0 短路示例：

```bash
x-kb resolve --text "rename utils.ts"
# → **[kb-routing]** L0 短路 · 机械操作 → 不走 KB
```

> L0 机械操作按 `rename / move / format` 等英文信号词命中（中文意图未必触发）；完整 6 类 L0 判据见 `chains` 输出的「L0 短路」小节。

常用开关：

| 开关 | 作用 |
| --- | --- |
| `--text "..."` | 待匹配意图文本 |
| `--depth L1` | 强制覆盖 depth（否则取 scenario 默认 depth；scenario 也缺失时回退内置 L1） |
| `--session-recall-done` | 触发「同 session 重复 recall」的 L0 短路 |
| `--json` | 输出完整 JSON（含 `scenario_id`、`route_to`、`sub_mode`、`default_depth`、`chain_template`） |

---

## `flow` — 多跳链路状态机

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
x-kb flow start --chain recall-external-plan --as demo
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
  x-kb flow next --on demo --result "<一句话>"
```

推进：

```bash
x-kb flow next --on demo --result "已召回内部规则"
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
x-kb flow start "kb-recall"
# → [kb-flow] 单跳无需 flow：链至少 2 跳，单源直达请由 kb-routing 处理。
```

完整命令表与再入环语义见 [`kb-routing/references/routing-topology-and-chains.md`](../kb-routing/references/routing-topology-and-chains.md)。

---

## `chain` / `node` — 配置链谱与节点模板

`chain` / `node` 动词族直接修改 `topology.yaml`，并在落盘前自动 `validate` + 自动 `render`。失败时不会写文件。

```bash
# 新增链谱
x-kb chain add my-flow \
  --name "我的复合链路" \
  --hops "kb-recall,kb-websearch,kb-plan"

# 编辑链谱
x-kb chain edit my-flow --name "改名后的链路" --hops "kb-recall,kb-plan"

# 删除链谱
x-kb chain rm my-flow
```

`--hops` 接受逗号分隔的短名，支持 `node:arg` 形式（如 `kb-recall:L3`）。修改后 `topology.yaml` 里的注释和格式会被尽量保留（基于 `yaml.parseDocument` 文档级编辑）。

节点配置类似：

```bash
# 新增节点
x-kb node add my-skill \
  --kind skill \
  --responsibility "..."


# 编辑节点
x-kb node edit my-skill --responsibility "新的职责描述"

# 删除节点
x-kb node rm my-skill
```
