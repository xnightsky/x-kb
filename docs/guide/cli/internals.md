# 架构内部（给维护者）

本篇讲 `x-kb` 怎么**搭起来**的：拓扑文件结构、machines/statechart 模型的落地方式、代码分层、AI 在环路由如何与 flow 状态机协作、`cli.enable` 总闸如何门控各消费方。概念层的详细讲解见 [`concepts.md`](concepts.md)；命令细节见 [`commands.md`](commands.md)。

## 拓扑文件：三段 + extends 分层

唯一解析入口是 `cli/lib/kb-topology.mjs`（其余消费方——独立 check 脚本、测试、渲染——都共享这一处，不重复实现解析）。三份实体：

| 文件 | 角色 | 备注 |
| --- | --- | --- |
| `.kb-topology.base.yaml` | 生产真相源 | 9 成员、12 条 `flow.machines`、19 个场景（6 短路型 + 13 路由场景）；本身**不带** `extends` |
| `.kb-topology.example.yaml` | 提交模板 | `extends: .kb-topology.base.yaml` + 演示增量（`doc-review`/`health-check`/`fragment-recall` 三种非成员节点、一条演示 machine、一个 `enable:false` 演示场景） |
| `.kb-topology.yaml` | 运行时实体（gitignored） | 消费方 copy example 后按需扩展；写动词（`chain`/`node`/`enable`/`disable`）默认落盘目标 |

加载策略（`resolveTopologyPath` / `loadTopology`）：

```
env X_KB_DIR（若其下 .kb-topology.yaml 存在）
  → 宿主根 .kb-topology.yaml
    → 回退 .kb-topology.example.yaml
```

`expandExtends`（`cli/lib/kb-topology-extends.mjs`）**必须在 schema 校验之前**跑——派生文件只写 `extends` + 增量，展开后才凑齐强制段（`version`/`skills`/`cli`）；对裸候选对象直接跑 `validateTopologySchema` 会因缺 `router`/`flow` 假失败（`enable`/`disable` 动词落盘后正是靠“展开后校验”，而非对裸文档校验，见下文写动词一节）。

根级恰好三段：

- **`version`**：固定 `2`。
- **`skills`**：节点注册表。`kind: prompt`（`payload` 内联或 `path` 引用文件二选一）/ `script`（`run` 命令，可选 `gate`+`enforce: soft|hook`，或更细粒度的 `gates: [{sub_mode, enforce}]`）/ `skill`（`ref` 须等于自身 id，另需 `responsibility`/`io`/`constraint_dimension`/`entry_signals` 四字段——目前无生产用例，CLI `node add` 也没有对应 flag 能填这四个字段，见 [`commands.md`](commands.md) 的 `node` 一节）。
- **`cli`**：确定性编排数据——`router`（调度器 id，默认 `kb-routing`）、`enable`（总闸，可选布尔）、`render.output_dir`（生成物写盘目录）、`flow.machines`（statechart 库）、`scenarios`（路由场景表）。

## machines/statechart 模型（实现落点）

概念详解见 [`concepts.md`](concepts.md)；这里只记落地位置：

| 关注点 | 代码位置 |
| --- | --- |
| schema 校验（三态互斥、`initial`∈`states`、id 碰撞、`node` 非空字符串） | `cli/lib/kb-topology.mjs` `validateTopologySchema` |
| 扩展结构校验（可达性/终止性等更深层检查） | `cli/domain/kb-topology-validate.mjs` `validateTopologyExtended` |
| 线性路径展开（`machineLinearPath`，取 effective node = `state.node ?? key`，`seen` 防环按 key 判） | `cli/domain/kb-topology-resolve.mjs` |
| `route_to` 三态展开（direct hop / machine id → 线性路径 / `skip`） | `cli/domain/kb-topology-resolve.mjs` `resolveChainTemplate` |
| 从 machine id 实例化 `kb-flow` 状态（`flow start --chain`） | `cli/domain/kb-topology-flow.mjs` `instantiateChainFromTopology` |
| `chain add/edit/rm` 的 hops→machine 字段转换（重复 hop 生成 `<node>-N` 别名 state） | `cli/commands/kb-topology-config.mjs` `hopsToMachineFields` |
| 虚拟 hop 节点集合（非 skill 的合法 `route_to`/`next` 目标，如 `external-sources`） | `cli/lib/kb-topology.mjs` `getVirtualNodes` |

**关键落地事实**：state key 与运行节点分离（effective node = `node ?? key`）是为了让「同一 skill 在同一条链里出现两次」既能在展开后的线性路径里如实体现两次（如 `defect-remediation` 的两次 `kb-plan`），又不在 statechart 层面构成非法自环——因为两次出现用的是不同 key（`kb-plan` 与 `kb-plan-reprise`）。这是本模型相对「纯 skill-id 序列」的核心增益。

**当前分期（Phase 1 已实现，Phase 2 未实现）**：schema/校验/渲染已支持 `branches`（分叉）与回边（图），但 **`kb-flow` 运行时只走线性路径**——`machineLinearPath` 遇到没有顶层 `next` 的 state（即 `branches` 或非线性形态）就停止展开，只返回已收集的线性前缀，不评估 `when`、不选分支。生产 12 条 machines 目前**全部是线性链**，尚无分支/回边用例。分支导航运行时（`kb-flow next` 遇 `branches` 时反向提示各 `when` 供 AI 选择、`amend` 支持回到已访问 state）是 Phase 2，按 YAGNI 纪律等真实非线性用例出现再开工——详见 [`docs/design/2026-07-12-nonlinear-orchestration-graph-native-flows.md`](../../design/2026-07-12-nonlinear-orchestration-graph-native-flows.md) 的「运行时（kb-flow）与分期」一节。

## 代码分层

`cli/` 目录结构一句话：根目录放 x-kb 主入口和独立 check/resolver 脚本，`lib/` 是共享内核+持久化，`domain/` 是领域逻辑，`render/` 是 Mermaid 渲染，`commands/` 是子命令 handler。

| 目录 | 代表文件 | 职责 |
| --- | --- | --- |
| `cli/` | `kb-cli.mjs`（x-kb 主入口）、独立 check/resolver 脚本（`kb-resolve.mjs`、`kb-check-consistency.mjs`、`kb-check-routing.mjs`、`kb-check-topology.mjs`、`kb-check-boundary.mjs`、`kb-scan-drift.mjs`） | 可执行入口；主 CLI 范围是 topology/node/flow/attention 编排，独立脚本不属于主 CLI |
| `cli/lib/` | `kb-paths.mjs`、`kb-topology.mjs`、`kb-topology-extends.mjs`、`artifacts.mjs` | 共享解析、`extends` 展开、写盘 |
| `cli/domain/` | `kb-topology-validate.mjs`、`kb-topology-resolve.mjs`、`kb-topology-flow.mjs`、`kb-flow.mjs` | 校验、链模板展开、machine 实例化、flow 状态机 reducer |
| `cli/render/` | `kb-topology-render.mjs` | 拓扑 → Mermaid |
| `cli/commands/` | `validate.mjs`、`render.mjs`、`kb-topology-chains.mjs`、`kb-topology-config.mjs`、`kb-topology-scenarios.mjs`、`kb-topology-run-node.mjs`、`kb-topology-attention.mjs`、`kb-topology-toggle.mjs` | 子命令 handler，一文件对一/两个动词 |

`kb-cli.mjs` 是纯分发器：按 `process.argv` 的第一个 token 动态 `import()` 对应 handler、转发退出码；`flow` 子命令直接调用已收编的 `kb-flow.mjs` reducer（不再是独立脚本）。

详细的完整目录树见仓库根 [`README.md`](../../../README.md) 的「目录结构」一节。

## 写动词的落盘协议

`chain`/`node`/`enable`/`disable` 四个写动词共享一套模式：**内存编辑 → 转字符串 → 双重校验 → 校验通过才落盘**（用 `yaml.parseDocument` 做文档级编辑，保留原文件的注释与格式）：

- `chain`/`node`：编辑内存中的 YAML 文档树 → `doc.toString()` → 重新 `parseYaml` 成对象 → 跑 `validateTopologySchema` + `validateTopologyExtended` → 全通过才 `writeFileSync`，随后同步渲染 Mermaid 生成物（`renderTopologyArtifacts` + `writeArtifacts`；目标目录不存在时优雅降级——`writeArtifacts` 打印 `⚠ 跳过写入 ...` 并跳过，不 throw）。
- `enable`/`disable`：只改 `cli.enable` 一个字段 → 写盘 → 用 `loadTopology()`（**展开 `extends` 后**）重新校验，因为运行时文件本身可能只有 `extends` + 增量、裸校验会假失败；若校验不过，**自动回滚写回原始内容**并非零退出。

> **已知行为（不在本次文档范围内修复）**：`kb-cli.mjs` 分发 `chain`/`node` 时没有显式传 `kbRoot`（对比 `render` 命令会传 `{ kbRoot }`），`runChainConfigCli`/`runNodeConfigCli` 因此退回默认值 `resolve(__dirname, '..')`——这里 `__dirname` 是 handler 模块自身所在的 `cli/commands/`，退回结果是 `cli/`（而非仓库根）。`cli/skills-def/...` 这个目录并不存在，导致 `chain`/`node` 落盘 `.kb-topology.yaml` 成功后，生成物写入总是被 `writeArtifacts` 判定「目录不存在」而跳过（见 [`commands.md`](commands.md) 「已知行为」提示）。`.kb-topology.yaml` 本体不受影响，只是当次调用不会顺带同步 Mermaid；补跑一次 `x-kb render` 即可。

## AI 在环路由与 flow stepper 如何协作

- **触发/意图判断永远归 AI**：`kb-routing/SKILLS.md` 的决策表决定「这轮该不该路由、路由到哪个场景」。CLI 不做确定性场景匹配（`x-kb chains --text` 命中建议已随 L1 下线）。
- **场景展开是确定性的**：AI 拿到 `scenario.route_to` 后，`x-kb scenario <id>` 把它展开成编排链（direct hop 单跳，或 machine id 展开线性路径）——这一步 CLI 做，AI 不用记 `route_to` 指向什么。
- **多跳推进靠 flow stepper**：`route_to` 指向 machine id 时，AI 用 `x-kb flow start --chain <id>` 落状态，之后每跳完成调 `x-kb flow next --result "..."` 推进——**AI 只需要记得「pump 一下脚本」，链路本身的状态（游标/已完成/下一跳是谁）全部由脚本持有**。这是 kb-flow 的设计初衷（DF1-DF5，见 `docs/plans/2026-06-13-kb-flow-dynamic-workflow.md`）：脚本是 dumb executor，kb-routing 是 brain；`--print` 模式下脚本连「打印什么、下一步跑什么命令」都写死成反向提示（instructions-as-data），AI 只 relay + 执行，零漂移。
- **分支选路（Phase 2）会延续同一分工**：某 machine 出现 `branches` 时，stepper 只做「读 AI 宣告的选择 → 查表转移」，`when` 判据的评估仍在 AI 那一侧完成——不会引入确定性分支求值器。

## `cli.enable` 总闸如何门控各消费方

`cli.enable`（省略即 `true`）与逐场景 `enable`（省略即 `true`）两级开关，判据 helper 都在 `cli/lib/kb-topology.mjs`：`isKbEnabled(topology)` / `getEnabledScenarios(topology)`。各消费方在自己的 handler 里显式调用这两个 helper 做门控——**没有集中的中间件**，门控逻辑分散但一致：

| 消费方 | 总闸 `false` 时的处理 | 代码位置 |
| --- | --- | --- |
| `attention` | 最先判断，短路返回（human 空输出 / `--json` 打印 `{"mode":"disabled"}`） | `kb-topology-attention.mjs` 开头 |
| `scenarios` | 过滤后列表为空（human 无行 / `--json` `[]`） | `kb-topology-scenarios.mjs` `runScenariosCli` |
| `scenario <id>` | 视为不可用（`{ok:false, disabled:true}`） | `kb-topology-scenarios.mjs` `runScenarioCli` |
| `chains` | 只清空 `l0` 段（`chains`/`nodes` 结构面照常显示） | `kb-topology-chains.mjs` `buildChainsCatalog` |
| `validate`/`render`/`flow`/`chain`/`node` | 不受影响 | — |

`attention` 是**主战场**：它是 hook 每次注入的入口，`cli.enable:false` 直接在最前面短路，做到「第一次 session 输入起零场景召回」——这是本特性证明「KB 路由对下游无影响」的核心机制。设计全文见 [`docs/design/2026-07-12-cli-enable-toggle.md`](../../design/2026-07-12-cli-enable-toggle.md)。

## 独立脚本与主 CLI 的边界

独立 check/resolver 脚本（`kb-resolve.mjs`/`kb-scan-drift.mjs`/`kb-check-consistency.mjs`/`kb-check-routing.mjs`/`kb-check-topology.mjs`/`kb-check-boundary.mjs`）**不是** `x-kb` 子命令，只能 `node cli/<script>.mjs` 直接跑（见 [`standalone.md`](standalone.md)）。`kb-check-boundary.mjs` 值得一提：它是一道静态防火墙，扫 `cli/` 目录下全部 `.mjs` 源码，断言里面不出现任何 `kb-*` skill 名字面量——CLI 只认拓扑数据里的 id，不该在源码里硬编码具体 skill 名，这条约束靠这个脚本机械保证（`pnpm run check` 会跑它）。
