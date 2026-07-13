# 通用范例：一份消费方运行时增量

把前面的原则落到一份完整文件上。这里用**抽象占位**演示——`<host-repo>` 是你的宿主根，`<domain-skill>` 是你仓里的领域 skill，id 都是通用名。照抄结构、把占位换成你仓的真实内容即可。运行时文件位置由 `X_KB_DIR` 决定（见 [`config-model.md`](config-model.md)），例如 `<host-repo>/<config-dir>/.kb-topology.yaml`。

## 骨架一览

```yaml
extends: ${X_KB_HOME}/.kb-topology.base.yaml   # 跨仓引 base，跟着二进制走

cli:
  enable: true
  nodes:                    # 5 个消费方节点（节点注册表）
    prefetch-recall:        #   自定义节点：前置召回（base 链没有的步）
    biz-implement:          #   填实 base 槽
    biz-fix:                #   填实 base 槽
    external-sources-cross: #   填实 base 槽
    persist:                #   填实 base 槽
  flow:
    machines:               # 3 条自建 flow
      - sense-implement
      - sense-remediate
      - sense-crosscheck
  scenarios:                # 5 个场景 route 到上面 3 条 flow
    - upstream-integration
    - component-iterate
    - perf-remediation
    - defect-remediation
    - contract-crosscheck
```

继承 base 的 9 节点 / 12 链 / 13 场景 / 人批闸门全部白拿；下面这些是消费方的纯增量。

## 5 个节点：1 个自定义 + 4 个填实

**1 个自定义节点** `prefetch-recall`——base 完全没有的「前置召回」步：进 `kb-plan` 前，先用某个历史召回工具/脚本预取既有设计/决策/踩坑与实现，避免重复造轮子/踩老坑。`payload` 里给的是操作指令，例如：

```
用 <历史召回工具> 检索 "<当前任务相关的历史设计/接口/组件问题>"
```

> 这个「历史召回工具」是什么由你仓决定——可以是一段内部检索脚本、一个知识库查询命令，或某个 Obsidian/vault 召回 CLI。关键是它跑在 `kb-plan` **之前**，把历史上下文捞全再进 plan。它和 x-kb 各管一段：x-kb 管编排与仓内召回，前置召回工具管你自己知识库的语义检索。

**4 个填实节点**——与 base flow 的抽象槽**同名**，`kind:prompt` + 本仓业务 `payload`：

| id（= base 槽名） | 填的业务正文（举例方向） |
| --- | --- |
| `biz-implement` | 落到相应 `<domain-skill>`、按本仓契约/门禁纪律做实现 |
| `biz-fix` | 复现 → 定位 → 改 → 回归 → 过门禁 |
| `external-sources-cross` | 内部代码/接口 ＋ 需求/原型 ＋ 外部采样 多方字段逐一对齐 |
| `persist` | 差距清单/结论写回 plan 或设计文档，并维护其元数据 |

> 注意 `biz-implement`/`biz-fix` 是本例给自定义节点起的名；若你要**填实 base 的抽象槽**，节点 id 必须与 base 槽名**完全一致**（`business-implement`/`business-fix`/`external-sources-cross`/`persist` 等，见 [`do-and-dont.md`](do-and-dont.md)）。填实前这些槽展开是 `[?·披露]`，填实后变 `[prompt·披露]`——业务正文正式插进 base 流程。

## 3 条 flow：同一个「前置召回」骨架

三条自建链共享同一形状：`kb-recall → prefetch-recall → <业务节点> → kb-plan`——base 仓内召回打底，前置召回补历史感知，再落到业务节点，最后收进 plan。

| machine id | 业务节点 | 干什么 |
| --- | --- | --- |
| `sense-implement` | `biz-implement` | 感知 → 实现 |
| `sense-remediate` | `biz-fix` | 感知 → 缺陷治理 |
| `sense-crosscheck` | `external-sources-cross → persist` | 感知 → 多源核对 → 落库 |

每条链把 **base 元节点**（`kb-recall`/`kb-plan`）、**自定义节点**（`prefetch-recall`）、**填实的 base 槽**三类混串——正是 [`do-and-dont.md`](do-and-dont.md) 讲的连招。

## 5 个场景：领域措辞的入口

场景用你的领域话起名，`route_to` 指到上面 3 条 flow（machine id，非 `kb-` 前缀，校验放行）：

| scenario id | category | route_to |
| --- | --- | --- |
| `upstream-integration` | 任务型 | `sense-implement` |
| `component-iterate` | 任务型 | `sense-implement` |
| `perf-remediation` | 分析型 | `sense-remediate` |
| `defect-remediation` | 分析型 | `sense-remediate` |
| `contract-crosscheck` | 分析型 | `sense-crosscheck` |

场景 id/label 最好取自**你仓真实反复出现的任务形状**（凭经验，或洗 session history 归纳）。场景 route 到 flow 后，`x-kb scenario upstream-integration` 展开就是含前置召回 + 业务节点的连续多跳链。

## 复用这份范例

照抄结构，替换三处即可落到你自己的仓：

1. 把填实槽的 `payload` 换成**你这仓的业务纪律**（填实 base 槽时保留 base 槽名，那是 id）。
2. 按你要织入的自定义步骤增删 flow（本例用的是前置召回，你可能是别的前置/后置步）。
3. 场景 id/label 换成**你仓真实反复出现的任务形状**。

改完走 [`mechanics-gotchas.md`](mechanics-gotchas.md) 的三步：快照 → 手编 → `x-kb validate`。
