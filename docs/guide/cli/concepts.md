# 核心概念：拓扑文件与 machines 编排模型

本篇讲清楚 `x-kb` 背后的**数据模型**——先懂模型，再看 [`commands.md`](commands.md) 的动词细节会顺畅很多。

## 拓扑文件是唯一真相源

`x-kb` 不调用 LLM，也不做确定性场景匹配（触发/意图判断归 AI，见 `kb-routing/SKILLS.md` 决策表）。它只做一件事：**读写一份拓扑文件，并围绕它提供确定性动词**（校验 / 渲染 / 状态机 / 配置）。

拓扑文件根级只有三段：

| 段 | 内容 |
| --- | --- |
| `version` | 固定为 `2`（schema 版本） |
| `skills` | kb-* skill **配置层**（自由形态）：`sub_modes` / 人批 `gates` / `entry_signals` / `enable` |
| `cli` | 确定性编排数据：`router`（调度器 id）、`enable`（总闸）、`nodes`（**节点注册表**：每个节点 `kind: prompt \| script \| skill` + 可选 `args`）、`flow.machines`（statechart 库）、`scenarios`（路由场景表） |

三份实体文件，靠 `extends` 分层：

```
.kb-topology.base.yaml      ← 生产真相源（9 成员、12 条 machines、19 个场景），本身不带 extends
.kb-topology.example.yaml   ← extends: .kb-topology.base.yaml，演示增量（新增节点/场景，含 enable:false 示例）
.kb-topology.yaml           ← 运行时实体（gitignored），消费方 copy example 后按需扩展
```

加载优先级（`resolveTopologyPath`）：env `X_KB_DIR` 指定目录下的 `.kb-topology.yaml`（若存在）→ 宿主根 `.kb-topology.yaml` → 回退 `.kb-topology.example.yaml`。写动词（`chain`/`node`/`enable`/`disable`）默认落盘目标同样遵循这个优先级（见 `topologyPath` 常量）。`extends` 在 schema 校验**之前**展开，派生文件因此可以只写增量，不必复述强制段。

## `flow.machines`：一个 statechart 原语统一链/树/图

编排层的核心结构是 `cli.flow.machines`——一个数组，每一项是一台 **statechart**（[W3C SCXML](https://www.w3.org/TR/scxml/) 词汇：`machine`/`initial`/`state`/`final`）：

```yaml
cli:
  flow:
    machines:
      - id: tech-selection        # machine id（scenario.route_to 可指向它）
        name: 技术选型             # 人读名
        spectrum: 3                # 可选整数，附录「链谱 N」编号
        initial: kb-recall         # 起始 state key
        states:
          kb-recall:         { next: external-sources }
          external-sources:  { next: comparison-matrix }
          comparison-matrix: { next: kb-plan }
          kb-plan:           { final: true }
```

### state 的三态互斥

每个 `states.<key>` 恰好是以下三者之一（`validateTopologySchema` 强制互斥）：

| 形态 | 语义 | 例 |
| --- | --- | --- |
| `{ next: <stateKey> }` | 唯一无条件后继（确定性推进） | `kb-recall: { next: external-sources }` |
| `{ branches: [{ when, next\|final }, ...] }` | 分叉——AI 读 `when`（散文判据）选一条 | 见下「分支」 |
| `{ final: true }` | 终点 | `kb-plan: { final: true }` |

`next` / `branches` 的目标（`next` 或 `branches[].next`）指向的是**同一 machine 内的 state key（流程位置）**，不是节点 id——两者的区别下一节讲。

### state key（位置） vs 运行节点（`node`，effective node）

一个 state key 是流程里的**一个位置**，它*运行*哪个节点由 **effective node = `state.node ?? key`** 决定：

- **缺省**（不写 `node`）：state key 本身就是运行节点。绝大多数 state 如此，例如 `kb-recall: { next: … }` 就是「在 kb-recall 这一步」。
- **别名**（写 `node: <skillId>`）：当**同一节点要在一条链里出现在多个位置**时用——statechart 的 state key 在 machine 内必须唯一，重复出现的那次换个 key，用 `node` 指回真实节点。生产例（`defect-remediation`，缺陷治理：计划 → 干活 → 再计划）：

  ```yaml
  kb-plan:         { next: business-fix }
  business-fix:    { next: kb-plan-reprise }
  kb-plan-reprise: { node: kb-plan, final: true }   # 位置独立，运行的仍是 kb-plan
  ```

  展开线性路径（`resolveChainTemplate`/`machineLinearPath`）时取 effective node，还原成 `kb-recall → kb-websearch → kb-plan → business-fix → kb-plan`（5 跳，两次 kb-plan）。而图结构层面的可达性/终止性/环检测仍按 **key** 判断——两个不同 key 即便 effective node 相同也不构成自环。

`node` 与 `next`/`branches`/`final` 正交，不参与三态互斥计数；校验只要求它是非空字符串。

### 分支：形态自然涌现

| 形状 | 结构特征 | 生产现状 |
| --- | --- | --- |
| **链**（线性） | 每 state ≤1 个 `next`，无 `branches`，无环 | **当前全部 12 条生产 machines 都是线性链** |
| **树**（分叉） | 出现 `branches`，无回边 | 模型层已支持，暂无生产用例 |
| **图**（一般） | 出现回边或多入汇合 | 模型层已支持（如维护环 doctor→curate→plan→(未消)→doctor），暂无生产用例 |

`branches[].when` 是**人/AI 可读的散文判据，不是确定性匹配器**——运行时该由 AI 读当前状态 + 可选转移，自选一条并宣告。确定性层只做「合法转移 + 记当前态」这一半（statechart guard 的确定性求值在 x-kb 里被替换成 AI 判断，两阶段模式：AI 决策 → stepper 纯查表转移）。

**当前落地阶段（Phase 1）**：schema、校验、渲染都已支持树/图声明；但 **`kb-flow` 运行时只走线性路径**——`resolveChainTemplate`/`machineLinearPath` 遇到 `branches` 就停止展开，只返回已收集的线性前缀，不评估分支、不选路。分支导航运行时（`kb-flow next` 遇 `branches` 反向提示各 `when` 供 AI 选择）是 Phase 2，需要真实非线性用例才会开工（YAGNI 纪律）。详见设计 [`docs/design/2026-07-12-nonlinear-orchestration-graph-native-flows.md`](../../design/2026-07-12-nonlinear-orchestration-graph-native-flows.md)。

### 校验都查什么

`x-kb validate` 对 machines 做的结构校验（`cli/lib/kb-topology.mjs` `validateTopologySchema`）：

- `initial` 存在且 ∈ `states`。
- 每个 state 恰为 `next`/`branches`/`final` 之一；`branches` 每条须非空 `when` + 恰有 `next` 或 `final`。
- machine id 不与 router / `skip` / `nodes` / `skills` 保留字冲突，不与直接 hop id 碰撞；id 在 `cli.flow.machines` 内不重复。
- `node`（若给出）须是非空字符串。

（可达性「所有 state 从 initial 可达」与终止性「至少一条路径抵 final」属扩展校验层，随分支/图用例落地一并加固——见 `cli/domain/kb-topology-validate.mjs`。）

## `route_to` 三态

`cli.scenarios[].route_to` 只有三种取值：

1. **直接 hop**——一个 skill id 或虚拟节点 id（如 `kb-recall`、`external-sources`），场景就是单跳直达。
2. **machine id**——`cli.flow.machines` 里的某个 `id`，场景对应一条（可能多跳的）编排链。
3. **`skip`**——短路型场景专用（`category: 短路型` 必须搭配 `route_to: skip`，反之亦然），表示「宣告一行、不走 KB」。

**生产现状**：19 个场景（6 短路型 + 13 路由场景）里，**全部 13 个路由场景的 `route_to` 都是直接 hop**，没有一个直接指向 machine id。12 条 `flow.machines` 是一份独立的「参考链谱库」——AI 判断某个任务需要走完整多跳编排时，显式用 `x-kb flow start --chain <machine-id>` 实例化，而不是靠 `scenario.route_to` 自动映射。这与「触发/编排选路都归 AI」的设计一致：CLI 只提供确定性的展开与状态机，选哪条链由 AI 决定。

## cli.enable 总闸 + per-scenario enable

两级开关，都默认开启（省略 = 启用），语义完全对称于「省略不改变现有行为」：

| 开关 | 位置 | 默认 | `false` 时的效果 |
| --- | --- | --- | --- |
| **总闸** `cli.enable` | 顶层 | `true`（省略即真） | **召回/菜单面全静默**：`attention` 输出为空（json `{"mode":"disabled"}`），`scenarios`/`scenario` 视为空/不可用；`chains` 的 l0 段清空。**validate/flow/chain·node 配置面不受影响**（关了 KB 也能修拓扑）。 |
| **场景闸** `cli.scenarios[].enable` | 每个场景 | `true`（省略即真） | 该场景从菜单/`chains` l0/`attention`/`scenario` 定位**全线剔除**，不影响其它场景。 |

判据 helper（`cli/lib/kb-topology.mjs` 导出，供其它模块复用）：

```js
isKbEnabled(topology)          // topology?.cli?.enable !== false
getEnabledScenarios(topology)  // (topology?.cli?.scenarios ?? []).filter(s => s?.enable !== false)
```

切换方式见 [`commands.md`](commands.md) 的 `enable`/`disable` 一节；设计全文见 [`docs/design/2026-07-12-cli-enable-toggle.md`](../../design/2026-07-12-cli-enable-toggle.md)。

## 小结：从概念到命令的映射

| 概念 | 对应命令 |
| --- | --- |
| 校验拓扑结构/machines 形状 | `x-kb validate` |
| 展开某条 machine 的线性路径并驱动状态机 | `x-kb flow start --chain <id>` |
| 列全部 machines + 节点 + 短路场景 | `x-kb chains` |
| 增删改 machine（`chain` 是历史命名，内部落 `cli.flow.machines`） | `x-kb chain add\|edit\|rm` |
| 增删改节点（`cli.nodes` 注册表） | `x-kb node add\|edit\|rm` |
| 看/定位路由场景 | `x-kb scenarios` / `x-kb scenario <id>` |
| 执行 script 节点（人批闸门） | `x-kb run-node <id>` |
| hook 载荷决策（menu/gate/nudge/disabled 四态） | `x-kb attention` |
| 切总闸 | `x-kb enable` / `x-kb disable` |

命令细节、真实输出样例见 [`commands.md`](commands.md)；架构与模块布局见 [`internals.md`](internals.md)。
