---
status: completed
date: 2026-07-11
design: ../design/2026-07-11-topology-three-bucket-convergence.md
---

# Topology skills / cli 双桶收敛 Implementation Plan

> **⚠ 历史存档（2026-07-12 标注）**：本计划任务里的配置/伪代码样例（`sub_mode`、`scenario.route_to/chain`、`graph` 去重、`resolveRouting` 等）以当时形态为准，其中部分字段/逻辑已被后续 **L1**（拆确定性预路由）/ **L2**（删 `flow.graph`）删除，**勿照抄**。末态见 `../design/2026-07-12-topology-l1-prune-deterministic-router.md` 与 `../design/2026-07-12-nonlinear-orchestration-graph-native-flows.md`。

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 `.kb-topology*.yaml` 从平铺旧结构迁移为根级 `version / extends? / skills / cli`，删除重复镜像与退化字段，同时保持现有路由、渲染、对账和 CLI 行为不变。

**Architecture:** 末态硬切，迁移过程使用临时的加法式 `upconvertLegacy()`：旧数据在 schema 校验前补出 `skills` 和 `cli`，但暂不删除旧键，使新旧读取路径可逐任务迁移并保持每次提交全绿。真实 base/example 翻成双桶后垫片变为 no-op；最终任务删除垫片、旧键分支与旧常量。

**Tech Stack:** Node.js ESM、`yaml` 2.x、自定义 `ok()/bad()` + `node:assert/strict` 测试器、pnpm。

---

## Global Constraints

- 规范唯一真相源：`docs/design/2026-07-11-topology-three-bucket-convergence.md`。
- 末态根键：base 为 `version / skills / cli`；派生输入可另含根级 `extends`。
- `cli.router`、`cli.flow.graph`、`cli.flow.chains`、`cli.scenarios` 必填；`cli.render` 可选。
- `route_to` 三种行为：直接 hop（skill 或可路由虚拟节点）、命名链、`skip`。
- `cli.router` 动态值、`skip`、`skills` 是保留 id；skill/chain 不得与保留 id 或彼此的有效命名空间碰撞。
- `getVirtualNodes()` 为渲染兼容仍含 router；route 校验必须另行排除 router。
- 测试按 `node tests/<file>.test.mjs` 运行，不使用 `node --test`。
- 每个任务提交前运行该任务的确定性测试；最终运行 `node cli/kb-cli.mjs render`、`node cli/kb-check-topology.mjs`、`pnpm run check`。
- 不改 Skill 文档语义，不向仓库写入任何下游消费者专属信息。

## File Map

| 文件 | 责任与计划动作 |
|---|---|
| `cli/lib/kb-topology.mjs` | 临时 upconvert、双桶 schema、虚拟节点推导 |
| `cli/lib/kb-topology-extends.mjs` | 每层 parse 后 upconvert；skills/cli 深合并与 gate 治理锁 |
| `cli/domain/kb-topology-resolve.mjs` | `cli.scenarios` 匹配及三态 route 展开 |
| `cli/domain/kb-topology-validate.mjs` | 双桶引用校验、getter 数据源、id 碰撞 |
| `cli/render/kb-topology-render.mjs` | 四张图迁移到 `skills`/`cli` |
| `cli/kb-check-topology.mjs` | 对账读取双桶并过滤短路场景 |
| `cli/commands/kb-topology-scenarios.mjs` | 菜单/详情读取 `cli.scenarios` 和 `skills` |
| `cli/domain/kb-flow.mjs` | 仅更新 `topology.chains` 错误文案；实际链由调用方传入，无旧数据直读 |
| `cli/domain/kb-topology-flow.mjs` | 命名链查询迁到 `cli.flow.chains` |
| `cli/commands/kb-topology-chains.mjs` | catalog 迁到 skills、chains 与短路 scenarios |
| `cli/commands/kb-topology-run-node.mjs` | script 节点查询迁到 `skills` |
| `cli/commands/kb-topology-attention.mjs` | 当前节点查询迁到 `skills` |
| `cli/commands/kb-topology-config.mjs` | chain/node add/edit/rm 写入器，顶层键→双桶路径迁移（执行 Task 5 时发现的原计划遗漏消费方：直接 `yaml.parseDocument` 编辑 `nodes`/`chains`，与 base/example 数据翻转强耦合，须同提交） |
| `.kb-topology.base.yaml` | 生产真相源翻成双桶 |
| `.kb-topology.example.yaml` | 保留根级 extends，增量移入 skills/cli |
| `tests/topology.test.mjs` | schema、upconvert、虚拟节点、路由回归 |
| `tests/topology-extends.test.mjs` | 新合并语义与治理锁 |
| `tests/cli.test.mjs` | CLI/渲染/菜单/13+6 行为回归 |
| `tests/flow.test.mjs` | 确认 flow 实例行为不受拓扑结构迁移影响 |

---

## Chunk 1: 兼容入口与核心数据契约

### Task 1: 加法式 upconvert + 双桶 schema

**Files:**
- Modify: `cli/lib/kb-topology.mjs`
- Modify: `cli/lib/kb-topology-extends.mjs`
- Test: `tests/topology.test.mjs`

- [ ] **Step 1: 写 upconvert 失败测试**

覆盖：旧 `nodes/router/render/edges/chains/scenarios/l0_short_circuit/human_gates` 刷新为 `skills/cli`；旧键仍保留；短路项转为 `category: 短路型 + route_to: skip`；gate 下沉；legacy 未变化时重复调用幂等；旧键与 stale 双桶并存时以对应 legacy 桶为阶段性权威刷新镜像；完全无 legacy 键的纯新结构严格 no-op。

- [ ] **Step 2: 运行测试确认失败**

Run: `node tests/topology.test.mjs`
Expected: FAIL，提示 `upconvertLegacy` 未导出或 `skills/cli` 不存在。

- [ ] **Step 3: 实现最小加法垫片**

在 `cli/lib/kb-topology.mjs` 导出 `upconvertLegacy(data)`。核心形态必须等价于：

```js
export function upconvertLegacy(data) {
  if (!data || typeof data !== 'object') return data;
  const hasLegacySkills = Boolean(data.nodes);
  const hasLegacyCli = ['router','render','edges','chains','scenarios','l0_short_circuit']
    .some((key) => key in data);
  if (!hasLegacySkills && !hasLegacyCli) return data;
  const out = structuredClone(data);
  if (hasLegacySkills) {
    out.skills = structuredClone(out.nodes);
    for (const gate of out.human_gates ?? []) {
      const node = out.skills?.[gate.skill];
      if (!node) continue;
      node.gates ??= [];
      node.gates.push({ sub_mode: gate.stage, enforce: gate.enforce, note: gate.note });
    }
  }
  if (hasLegacyCli) {
    const chains = structuredClone(out.chains ?? []);
    const scenarios = (out.scenarios ?? []).map(({ chain, ...scenario }) => {
      if (!Array.isArray(chain) || chain.length === 0) return scenario;
      if (chain.length === 1) return { ...scenario, route_to: chain[0] };
      // 同 id 且 hops 相同则复用；不同则从 -2 起找首个未占用的确定性后缀。
      const id = allocateLegacyChainId(chains, `legacy-scenario-${scenario.id}`, chain);
      if (!chains.some((existing) => existing.id === id)) {
        chains.push({ id, name: `Legacy ${scenario.id}`, hops: [...chain] });
      }
      return { ...scenario, route_to: id };
    });
    out.cli = {
      router: out.router,
      ...(out.render ? { render: structuredClone(out.render) } : {}),
      flow: { graph: (out.edges ?? []).map(({ payload_fields, ...e }) => e), chains },
      scenarios: [...scenarios, ...(out.l0_short_circuit ?? []).map(({ detection, ...x }) =>
        ({ ...x, category: '短路型', route_to: 'skip' }))],
    };
  }
  return out;
}
```

接线：`expandExtends()` 读取每个 base 后调用；Task 1 期间旧 `mergeTopology()` 尚未迁移，可能丢掉中间双桶字段，因此 `loadTopology()` 必须在**整个 extends 展开完成后再次调用** `upconvertLegacy()`，再进入 schema 校验。`validateTopologySchema(data)` 在函数入口对入参生成一次非递归 `upconvertLegacy(data)` 兼容视图，并只校验该视图；不得从 upconvert 回调 schema。这样尚未迁移的 config 命令仍可把原始旧 YAML 直接交给 schema，同时刚修改的旧 `nodes/chains` 会刷新 stale 双桶并被正确校验。新增真实 example、extends list、diamond 端到端测试，断言最终 `skills/cli` 和 `legacy-scenario-doc-health-check` 多跳链均未丢失。Task 3 换成正式双桶 merge 后保留此末端调用，直到 Task 6 一并删除；删除垫片后阶段性 legacy 权威规则一并消失。

Task 1 允许给旧 `mergeTopology()` 增加最小双桶保留合并，但它只是 Task 3 的前置垫片：只保证 `skills/cli` buckets、extends list/diamond 与 `legacy-scenario-*` 临时链不丢。`skills.kind` 冲突、gates 治理锁和完整双桶 merge 表仍留给 Task 3，不在本任务提前实现或宣称完成。

- [ ] **Step 4: 写双桶 schema 与命名空间失败测试**

覆盖：必填根键/cli 子段；prompt path/payload、script run；skills.gates；flow graph/chains；短路双向锁；直接虚拟 hop `external-sources` 合法；router 作为 route 非法；skill/chain 与 router、`skip`、`skills` 的碰撞非法。

Run: `node tests/topology.test.mjs`
Expected: FAIL，新增双桶 schema、保留 id 或 router route 负例至少一项尚未实现。

- [ ] **Step 5: 迁移 schema 与虚拟节点推导**

`REQUIRED_TOP_LEVEL_KEYS = ['version','skills','cli']`。所有读取改为 `root.skills`、`root.cli.*`。`getVirtualNodes()` 从 `cli.flow` 推导、排除 skills/router/skip/占位符后再为渲染兼容加入 router；route 合法集合必须再次排除 router。

- [ ] **Step 6: 运行并提交**

Run: `node tests/topology.test.mjs && pnpm run check`
Expected: 专项 `0 failed`；聚合命令 exit 0，包括旧 example 多跳经临时命名链保持一致。

```bash
git add cli/lib/kb-topology.mjs cli/lib/kb-topology-extends.mjs tests/topology.test.mjs
git commit -m "refactor(topology): 增加双桶迁移垫片与 schema"
```

### Task 2: resolve 与扩展校验迁移

**Files:**
- Modify: `cli/domain/kb-topology-resolve.mjs`
- Modify: `cli/domain/kb-topology-validate.mjs`
- Test: `tests/topology.test.mjs`
- Test: `tests/cli.test.mjs`

- [ ] **Step 1: 写三态路由失败测试**

至少覆盖：skill 单跳、虚拟节点单跳 `solution-comparison → external-sources`、命名链展开、短路优先、`duplicate_recall` session 短路、router 目标拒绝。

- [ ] **Step 2: 运行确认旧数据源导致失败**

Run: `node tests/topology.test.mjs && node tests/cli.test.mjs`
Expected: FAIL，失败点指向 `l0_short_circuit`、顶层 `scenarios` 或 `scenario.chain`。

- [ ] **Step 3: 实现三态展开**

```js
export function resolveChainTemplate(topology, routeTo) {
  const chain = (topology.cli?.flow?.chains ?? []).find((item) => item.id === routeTo);
  return chain ? [...chain.hops] : [routeTo];
}
```

短路和普通场景都只读 `topology.cli.scenarios`；普通匹配过滤短路型；不再读 `scenario.chain`。

- [ ] **Step 4: 迁移 validate/getter**

将成员、链、场景、L0、gate 数据源迁到 `skills`/`cli`。`getSpectrumChainIds` 读 `cli.flow.chains`；`getL0Ids` 过滤短路型；`getRequiredHumanGates` 摊平 `skills.*.gates`。增加 id 冲突负例。

- [ ] **Step 5: 运行并提交**

Run: `node tests/topology.test.mjs && node tests/cli.test.mjs && pnpm run check`
Expected: 专项均 `0 failed`；聚合命令 exit 0。

```bash
git add cli/domain/kb-topology-resolve.mjs cli/domain/kb-topology-validate.mjs tests/topology.test.mjs tests/cli.test.mjs
git commit -m "refactor(topology): 迁移双桶路由与引用校验"
```

---

## Chunk 2: 合并、渲染与 CLI 消费方

### Task 3: extends 新结构合并与治理锁

**Files:**
- Modify: `cli/lib/kb-topology-extends.mjs`
- Test: `tests/topology-extends.test.mjs`

- [ ] **Step 1: 写失败测试**

覆盖：skills 同 id 数组去重；kind 变化报错；prompt/script 混合形态最终 schema 报错；cli.router/render 覆盖；graph 去重；chain 同 id 替换 hops；scenario 同 id 整项替换；同 sub_mode gate 任何重声明报错；新 gate 可追加；extends 列表与 diamond 保持通过。

- [ ] **Step 2: 运行确认失败**

Run: `node tests/topology-extends.test.mjs`
Expected: FAIL，旧 `nodes/chains/human_gates` 合并不符合新断言。

- [ ] **Step 3: 实现分段合并**

`mergeTopology()` 输出 `version/skills/cli`，删除展开态 `extends`。禁止 kind 改变；gate 按 sub_mode 锁死；`cli` 不能整体 spread 覆盖，须分别合并 router/render/flow/scenarios。迁移期保留旧段合并分支，仅用于尚未迁移的旧读取器。

- [ ] **Step 4: 运行并提交**

Run: `node tests/topology-extends.test.mjs && node tests/topology.test.mjs && pnpm run check`
Expected: 专项均 `0 failed`；聚合命令 exit 0。

```bash
git add cli/lib/kb-topology-extends.mjs tests/topology-extends.test.mjs
git commit -m "refactor(topology): 按 skills 与 cli 合并 extends"
```

### Task 4: 渲染、对账与 scenarios 命令迁移

**Files:**
- Modify: `cli/render/kb-topology-render.mjs`
- Modify: `cli/kb-check-topology.mjs`
- Modify: `cli/commands/kb-topology-scenarios.mjs`
- Modify: `cli/domain/kb-flow.mjs`
- Modify: `cli/domain/kb-topology-flow.mjs`
- Modify: `cli/commands/kb-topology-chains.mjs`
- Modify: `cli/commands/kb-topology-run-node.mjs`
- Modify: `cli/commands/kb-topology-attention.mjs`
- Test: `tests/cli.test.mjs`

- [ ] **Step 1: 写失败测试**

覆盖：四图从 cli.flow/cli.scenarios/skills.gates 生成；meso 与菜单过滤短路型；README 仍只对账 13 个路由场景；chains catalog、run-node、attention、详情均从双桶取值；render 输出目录读 `cli.render.output_dir`；flow 查询和错误文案指向 `cli.flow.chains`。

- [ ] **Step 2: 运行确认失败**

Run: `node tests/cli.test.mjs`
Expected: FAIL，旧顶层访问路径被新 fixture 暴露。

- [ ] **Step 3: 迁移消费方**

机械替换必须落到语义路径：`topology.skills`、`topology.cli.router`、`topology.cli.render`、`topology.cli.flow`、`topology.cli.scenarios`。macro 统计短路型；meso/menu/README 对账过滤短路型。

- [ ] **Step 4: 运行并提交**

Run: `node tests/cli.test.mjs && node cli/kb-check-topology.mjs && pnpm run check`
Expected: CLI exit 0 且 `0 failed`；check `Errors: 0`；聚合命令 exit 0。

```bash
git add cli/render/kb-topology-render.mjs cli/kb-check-topology.mjs cli/commands/kb-topology-scenarios.mjs cli/domain/kb-flow.mjs cli/domain/kb-topology-flow.mjs cli/commands/kb-topology-chains.mjs cli/commands/kb-topology-run-node.mjs cli/commands/kb-topology-attention.mjs tests/cli.test.mjs
git commit -m "refactor(topology): 迁移渲染对账与场景命令"
```

---

## Chunk 3: 真实数据切换与末态清理

### Task 5: 翻转 base/example 并重渲染

**Files:**
- Modify: `.kb-topology.base.yaml`
- Modify: `.kb-topology.example.yaml`
- Modify: `README.md`（仅实际命中旧路径时）
- Modify: `skills-def/kb-routing/references/generated-topology-macro.mmd.md`
- Modify: `skills-def/kb-routing/references/generated-topology-meso.mmd.md`
- Modify: `skills-def/kb-routing/references/generated-topology-micro.mmd.md`
- Modify: `skills-def/kb-routing/references/generated-chains.mmd.md`
- Modify: `cli/commands/kb-topology-config.mjs`（执行期发现的原计划遗漏消费方，见 File Map 注记；与本任务数据翻转强耦合，须同提交）
- Test: `tests/cli.test.mjs`
- Test: `tests/topology.test.mjs`

- [ ] **Step 1: 先加 13+6 行为基线 fixture**

对全部 13 个路由场景与 6 个短路判据断言迁移前 `kind/scenario_id|l0_id/route_to/chain_template`。必须包含 `solution-comparison → external-sources`。

- [ ] **Step 2: 运行基线**

Run: `node tests/cli.test.mjs`
Expected: `0 failed`。

- [ ] **Step 3: 写真实数据形态失败测试**

在 `tests/topology.test.mjs` 直接 parse 原始 `.kb-topology.base.yaml` 与 `.kb-topology.example.yaml`（不走 upconvert），断言 base 根键只有 `version/skills/cli`、example 只额外允许 `extends`，并禁止旧根键、`scenario.chain`、`payload_fields`、`detection`、`overridable` 与 `legacy-scenario-*`。消费者纯双桶 fixture 已在 Task 4 覆盖，不在此重复。

Run: `node tests/topology.test.mjs`
Expected: FAIL，真实 YAML 此时仍是旧平铺结构。

- [ ] **Step 4: 按 design 完整结构翻数据**

base 根级只保留 `version/skills/cli`；example 根级保留 `extends`，增量放进 `skills` 和 `cli`。删除 payload_fields、scenario.chain、virtual_nodes、detection、overridable 和所有旧根段。dispatch 占位符 `nodes` 改 `skills`。

- [ ] **Step 5: 验证垫片 no-op 与行为对拍**

Run: `node tests/topology.test.mjs && node tests/topology-extends.test.mjs && node tests/cli.test.mjs && pnpm run check`
Expected: 全部 `0 failed`；聚合 exit 0；测试明确断言 `upconvertLegacy(newData)` 深等于输入。

- [ ] **Step 6: 重渲染并检查同步**

Run: `node cli/kb-cli.mjs render && node cli/kb-check-topology.mjs`
Expected: render 成功；check `Errors: 0`。人工检查生成物只包含等价路径迁移。

- [ ] **Step 7: 提交**

```bash
git add .kb-topology.base.yaml .kb-topology.example.yaml README.md skills-def/kb-routing/references/generated-topology-macro.mmd.md skills-def/kb-routing/references/generated-topology-meso.mmd.md skills-def/kb-routing/references/generated-topology-micro.mmd.md skills-def/kb-routing/references/generated-chains.mmd.md tests/cli.test.mjs tests/topology.test.mjs
git diff --cached --name-only
git commit -m "refactor(topology): 翻转双桶数据并重渲染"
```

### Task 6: 删除垫片与旧结构残留，完成验收

**Files:**
- Modify: `cli/lib/kb-topology.mjs`
- Modify: `cli/lib/kb-topology-extends.mjs`
- Modify: tests and comments found by residue scan
- Test: `tests/flow.test.mjs`

- [ ] **Step 1: 在 topology.test 写末态残留扫描测试**

在 `tests/topology.test.mjs` 扫描 `cli/**/*.mjs` 与 `.kb-topology*.yaml`，禁止：`upconvertLegacy`、`DEFAULT_VIRTUAL_NODES`、旧根段属性读取，以及 `scenario.chain`；白名单仅限测试自身和 `docs/**`，文档不参与扫描。

- [ ] **Step 2: 运行确认失败**

Run: `node tests/topology.test.mjs`
Expected: FAIL，至少命中临时垫片与旧 merge 分支。

- [ ] **Step 3: 删除所有临时兼容代码**

移除 `upconvertLegacy` 及接线、旧键 merge 分支、`DEFAULT_VIRTUAL_NODES` 和过时注释。保留最终双桶 getter/schema/extends 逻辑。

- [ ] **Step 4: 运行 residue scan 与专项测试**

Run: `node tests/topology.test.mjs && node tests/topology-extends.test.mjs && node tests/cli.test.mjs && node tests/flow.test.mjs`
Expected: 全部 `0 failed`。

- [ ] **Step 5: 最终验收**

Run: `node cli/kb-cli.mjs render && node cli/kb-check-topology.mjs && pnpm run check`
Expected: render 成功；check `Errors: 0`；聚合命令 exit 0。

- [ ] **Step 6: 提交**

```bash
git add cli/lib/kb-topology.mjs cli/lib/kb-topology-extends.mjs tests/topology.test.mjs tests/topology-extends.test.mjs tests/cli.test.mjs tests/flow.test.mjs
git diff --cached --name-only
git commit -m "refactor(topology): 删除迁移垫片并完成双桶收口"
```

---

## Verify Matrix

| 目标 | 确定性证据 |
|---|---|
| 根级仅 version/skills/cli，派生可有 extends | topology schema tests + residue scan |
| 三态 route 行为不变 | 13+6 fixture 对拍 |
| 虚拟节点可直达但 router 不可直达 | topology/cli 正反例 |
| extends 与 gate 治理锁 | topology-extends tests |
| 菜单/README 仍为 13 路由场景 | cli tests + kb-check-topology |
| 四图同步 | render + kb-check-topology |
| 无临时兼容残留 | residue scan |
| 全仓无回归 | pnpm run check |

## Execution Notes

- 当前分支：`feat/kb-node-engine`；沿用该隔离分支，不另建 worktree。
- 每个 Task 使用全新实现 subagent，随后依次做 spec compliance review 与 code quality review；修复 Critical/Important 后再进入下一 Task。
- 不复用 `.superpowers/sdd/progress.md` 中上一项目的完成记录；本项目开始执行时新建独立 ledger 段。
