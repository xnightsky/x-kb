---
status: approved
date: 2026-07-16
---

# 拓扑图可视化扩展 x-kb-graph（本地 HTTP 服务 + maxGraph）（设计）

## 一句话
`x-kb graph` 起一个**本地 HTTP 服务**，浏览器里用 **maxGraph** 画出目标仓的有效拓扑（场景 / machine / 节点 / 状态转移 / 分支 / 闸门 / 来源）。数据来自 **import x-kb 导出的投影函数**——不是单独的 CLI 命令、不是版本化 JSON 契约。用户只维护 `x-kb-graph` 一个扩展包；`x-kb graph` 经已进 main 的外部子命令分发把活交给它。

## 背景 / 边界
- 目标：拓扑**只读**可视化外挂。硬边界：扩展**不解析 `.kb-topology.yaml`**（extends 展开 / schema 校验 / machine 展开是 x-kb 核心职责）。
- **决策 A（本设计前提）**：拓扑投影**内化**为 x-kb 的公开导出函数；扩展 **import** 它拿数据。不做单独 `inspect` 命令、不 steward 独立 JSON 契约。这放宽了「插件只消费 JSON 投影、不 import」的旧边界，换取「只维护一个扩展」——用户明确取舍。
- 交付面：`x-kb graph` → 分发（main 已有 `cli/lib/kb-cli-subcmd.mjs`）→ spawn `x-kb-graph`；argv git 剥名透传、Ctrl+C/退出码保真——长跑 server 正吃这套。

## 机制 A：x-kb 侧——公开投影导出（小改）
- 新模块（`lib/inspect.mjs`），**复用现有内部**：`findRepoRoot` / `loadTopology`（含 extends 展开+merge）/ `getNodeIds` / `getVirtualNodes` / machine 展开 / 结构校验诊断。
- 经 package.json `exports` 暴露公开子路径（如 `@skill/kb/inspect`），**不暴露其余私有 `cli/lib`**。
- 签名：`inspectTopology({ cwd } = {}) => TopologyProjection`（返回类型即契约，随 x-kb 版本走，无独立文档）。
- 返回对象：
  ```
  { enabled,                                  // cli.enable 总闸
    repo: { root, topologyPath, extends[] },
    nodes: [ { id, kind:'prompt|script|skill', payload?, path?, resolvedPath?, ref?,
               gate?, enforce?, args?, responsibility?, entrySignals?, origin } ],
    machines: [ { id, name, spectrum?, initial,
                  states: { <key>: { effectiveNode,        // = node ?? key（领域身份）
                                     isVirtual,            // effectiveNode 不在 cli.nodes
                                     next? | final? | branches?[ { when, next?|final? } ] } },
                  origin } ],
    scenarios: [ { id, label, category, routeTo, routeKind:'node|machine|virtual|skip',
                   enabled, origin } ],
    virtualNodes: [ { id, referencedBy[] } ],
    l0: [ { id, label } ],                     // 短路型场景
    diagnostics: [ { level:'error|warn', code, message, ref? } ] }  // 复用 validate 结构校验
  ```
- **原始 machine 不线性化**：`states` 给完整转移 + `branches`，不走 `machineLinearPath` 的截断——这是 `chains --json` 画不出图的根因。
- **origins（base/local）**：由「仅 base 装载 vs 合并装载」按 id 求差得出（base 有=`base`，合并新增=`local`）。若 provenance 成本高，v1 可先返回 `origin:'unknown'` 占位、次版补——**不阻塞图先出**。

## 机制 B：x-kb-graph 侧——本地 HTTP 服务（唯一维护产物）
- 独立 npm 包（落 `plugins/x-kb-graph/`，与 `x-kb-version` 同址），`bin: { "x-kb-graph": "./bin/x-kb-graph.mjs" }`；依赖 `@skill/kb`（投影）+ `@maxgraph/core`（渲染）。
  - **`@skill/kb` 是 private、未发 npm**：扩展经**本地 link** 解析——`file:../..` 依赖或 `npm link @skill/kb`，不走公有源。这也是为何扩展落在 x-kb 仓 `plugins/` 内（就近 link）。
- 命令行：`x-kb graph [--port <n>] [--open]`——**无 `--output`**（纯 server，静态离线导出明确不做）。
- Node 内置 `http` 起服务（零框架依赖）：
  - 默认端口 **4319**，`--port <n>` 覆盖；**端口被占 → 明确报错并提示改 `--port`**（不静默顺延，行为可预期）。
  - `--open`：起服务后开系统浏览器到 `http://localhost:<port>`。
  - **前台常驻**，`SIGINT`(Ctrl+C) 优雅关闭；分发层已保证信号透传到本进程。
- 路由：
  - `GET /` → HTML 外壳 + 客户端 JS。
  - `GET /api/topology` → `inspectTopology({cwd})` 的 JSON，**每次请求重读**（改 YAML 后刷新浏览器即见新图，无需重启）。
  - `GET /assets/*` → 从扩展 node_modules 吐 `@maxgraph/core` 浏览器构建等静态资源（本地服务，无自包含/CSP 约束）。
- `cwd` 继承 `x-kb graph` 调用时的目录 → 投影据此 `findRepoRoot` 定位目标仓。

## 机制 C：投影 → maxGraph 图模型（客户端纯函数）
- **领域 vs 视图节点**：machine 每个 `state` = 一个视图节点 `<machine>/<key>`，`effectiveNode` 决定它长成哪个领域节点的样子；同一领域节点被多个 state 引用（重访 `kb-plan-reprise`、多场景共享）**各画各的视图节点，绝不折叠执行顺序**。
- **边**：`next` → 顺序边；`branches[]` → 每分支一条带 `when` 标签的边；`final` → 终态标记。
- **场景**：`scenarios[]` → 从场景入口连到 `routeTo`，`routeKind`(node/machine/virtual/skip) 决定样式。
- **标记**：`kind`（prompt/script/skill/虚拟）配色 · `gate/enforce` 闸门徽标 · `enabled:false` 灰显 · `origin`(base/local) 区分 · `diagnostics` 命中标红 · `l0` 短路场景单列。
- 布局：maxGraph `HierarchicalLayout`（层级最贴 statechart），确定性（同输入稳定布局）。
- 交互：缩放/平移/选择/搜索 · 按 scenario 或 machine 聚焦 · 详情面板（读节点 payload/path/args/gate 等）。

## 数据流（一次 `x-kb graph`）
```
x-kb graph --port 4319 --open
  → 分发 spawn x-kb-graph（argv 剥名 = [--port, 4319, --open]）
  → x-kb-graph 起 http:4319、开浏览器
  → 浏览器 GET / → 外壳；GET /api/topology → import inspectTopology(cwd) 重读投影
  → 客户端 maxGraph 建图渲染
  → 改 .kb-topology.yaml → 刷新浏览器 → /api/topology 重读 → 新图
  → Ctrl+C → 优雅关闭
```

## 不可伪造的验收 tell
- 对当前仓（base+example）跑 `x-kb graph`：浏览器出现 machine（如 `tech-selection`：`kb-recall → external-sources`(虚拟)`→ kb-plan`）与全部路由场景节点；`solution-comparison` 的虚拟 hop `external-sources` 明确标虚拟。
- `--port 5555` → 服务真在 5555；`--open` 真开浏览器。
- 改 YAML 加一个 machine → **刷新浏览器即见新节点**（证明每请求重读）。

## 测试
- **x-kb 投影导出**（确定性单测，纳入 `check`）：对构造/生产 fixture 断言 `nodes` / `machines`(原始 states+branches **不截断**) / `scenarios` / `virtualNodes` / `l0` / `diagnostics` / `origins`；虚拟 hop `isVirtual:true`；别名 state `effectiveNode≠key`；禁用场景 `enabled:false`。
- **扩展 server**（扩展自带测试）：起服务 → `GET /api/topology` 返回合法投影 JSON；`--port` 生效；端口占用报错；`GET /` 返回 HTML；`GET /assets/*` 命中 maxGraph。
- **图模型映射**（纯函数、浏览器无关）：投影 → `{nodes,edges}` 构建函数单测（视图节点不折叠、branches 成带标签边、场景边、各标记）。
- **经宿主 e2e**：symlink `x-kb-graph` 到 PATH，`x-kb graph --port <闲口>` 起服务 → `curl /api/topology` 得投影 → `SIGINT` 收干净。

## 分工 / 范围外
- x-kb 只加**一个公开投影导出**（复用现有内部），不新增 CLI 命令、不 steward JSON 契约、核心纯净不破。
- 扩展是**唯一维护产物**；`@maxgraph/core` 是扩展的依赖，**不进 x-kb 核心**。
- **范围外**：`--output` 静态离线 HTML（明确不做）；maxGraph/Cytoscape/G6 三库赛马（**选定 maxGraph**，Cytoscape 仅作 0.x API 咬人时的退路，不并行）；写回/编辑拓扑（只读）；常驻守护 / 多用户 / 鉴权。

## 落地隔离
worktree `.worktrees/feat-topology-graph`（分支 `feat/topology-graph`），从含插件的 main 切出，不碰 main。本设计仅定形态与「投影 / 服务 / 映射」边界，**不含实现**。
