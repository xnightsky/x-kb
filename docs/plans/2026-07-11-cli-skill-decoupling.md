# CLI ↔ Skill 解耦改造计划（opaque-id 防火墙落地）

> **⚠ 历史存档（2026-07-12 标注）**：本计划的测试/代码样例含 `import { resolveRouting } from '../cli/domain/kb-topology-resolve.mjs'` 等——`resolveRouting` 已被 **L1** 删除，该 import 现在会失败；`nodes` 段亦已在双桶收敛中改名 `skills`。样例以当时形态为准，**勿照抄**。末态见 `../design/2026-07-12-topology-l1-prune-deterministic-router.md`。

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 CLI 源码里所有 skill 名字面量/枚举/路径清出去，让 CLI 只经 topology 配置数据认识成员（opaque id），并补一条静态守卫锁死边界。

**Architecture:** 真相源单一化——`.kb-topology.base.yaml` 的 `nodes` 段即成员注册表，CLI 一律从加载后的 topology 派生成员集，不再持有硬编码清单；调度器 id、渲染输出路径、宣告前缀等原先钉在代码里的 skill 身份全部下沉为 topology 顶层配置字段；flow 内部改用 opaque 全名，删除 full↔short 映射模块；最后加 `check:boundary` 扫描 CLI 源码，任何 skill 字面量即 CI 失败。

**Tech Stack:** Node.js ESM（`.mjs`）、`yaml` 包、自养测试（`node tests/*.test.mjs`，`assert/strict` + 自定义 pass/fail 计数）、pnpm scripts 聚合 `check`。

## Global Constraints

- 目标边界真相源：`docs/design/2026-07-08-skill-ai-cli-topology-boundary.md`（本计划落地其「代码合规」验收项）。
- 判据：topology YAML 里出现 skill 名 = 合法；CLI `.mjs` 源码里出现 skill 名字面量/枚举/路径 = 违规。
- 抽象 wiring 词汇（`external-sources`/`business-implement`/`comparison-matrix`/`persist` 等）**不是** skill 名，不受防火墙约束，但需去重为单一导出常量。
- 测试风格照仓库现状：不引入新框架；每个测试文件用 `assert/strict` + `try/catch` + `ok()/bad()` 计数，末尾 `process.exit`。新增脚本必须同步加 `test:*` 并接进 `package.json` 的 `check`。
- 每个 Task 结束跑 `pnpm -F @skill/kb run check` 全绿才算完成；红线：不留孤儿测试。
- 提交信息结尾附：`Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`。

---

## File Structure

**修改：**
- `cli/lib/kb-topology.mjs` — 删 `MEMBER_IDS` 常量与 schema 里的成员存在性断言；新增 `getMemberIds(topology)`、`getRouterId(topology)`、`getVirtualNodes(topology)`；`VIRTUAL_HOP_NODES` 常量收敛。
- `cli/domain/kb-topology-validate.mjs` — `MEMBER_SET` 改为从 `data.nodes` 派生；`kb-routing` 字面量改读 `getRouterId`；删除本文件重复的 `VIRTUAL_HOP_NODES`。
- `cli/render/kb-topology-render.mjs` — `MEMBER_IDS` 迭代改 `getMemberIds`；`kb-routing` 字面量改 `getRouterId`；`GENERATED_ARTIFACT_PATHS` 输出目录改读 topology 配置；缺目录优雅降级。
- `cli/domain/kb-topology-resolve.mjs` — 宣告前缀 `**[kb-routing]**` 改读 `getRouterId`。
- `cli/commands/kb-topology-scenarios.mjs` — 同上前缀改造。
- `cli/commands/kb-topology-chains.mjs` — 同上前缀改造；`skillName` 调用随 skill-map 删除改为直接用 opaque id。
- `cli/kb-check-topology.mjs` — `MEMBER_IDS` 改 `getMemberIds`；README route_to 猜测逻辑保留（是 README 侧解析，不是 CLI 内建 skill 知识，但把 `kb-routing`/`kb-websearch` 常量下沉为从 topology 读）。
- `cli/kb-check-routing.mjs` — 删 `SKILLS` 硬编码数组，改文件系统约定发现（`readdir skills-def/` 取含 `SKILLS.md` 的目录）。
- `cli/domain/kb-topology-flow.mjs` — 删 `hopToFlowNode`，`instantiateChainFromTopology` 直接 join 全名。
- `cli/domain/kb-flow.mjs` — 删 `skillName` import，内部 node 存 opaque 全名，显示直接用 node。
- `.kb-topology.base.yaml` — 顶层新增 `router: kb-routing`、`virtual_nodes: [...]`、`render.output_dir`；`solution-comparison` 场景 `route_to` 改真实目的地。
- `package.json` — 新增 `test:boundary`/`check:boundary` 脚本，接进 `check`。
- `tests/topology.test.mjs`、`tests/cli.test.mjs`、`tests/flow.test.mjs`、`tests/topology-extends.test.mjs` — 随接口变更更新断言。

**新增：**
- `cli/kb-check-boundary.mjs` — 扫描 `cli/**/*.mjs` 是否出现 skill 名字面量的静态守卫。
- `tests/boundary.test.mjs` — 守卫的确定性测试。

**删除：**
- `cli/lib/skill-map.mjs` — full↔short 映射（100% skill 字面量），随 flow 改 opaque id 后删除。

---

## Task 1: 成员集从 topology 派生，删除 MEMBER_IDS

**Files:**
- Modify: `cli/lib/kb-topology.mjs`
- Modify: `cli/domain/kb-topology-validate.mjs`
- Modify: `cli/render/kb-topology-render.mjs:7,86`
- Modify: `cli/kb-check-topology.mjs:15,87`
- Test: `tests/topology.test.mjs`

**Interfaces:**
- Produces: `getMemberIds(topology): string[]` — 返回 `Object.keys(topology.nodes ?? {})`。所有需要成员集的消费方改调它。

- [ ] **Step 1: 写失败测试** — 在 `tests/topology.test.mjs` 末尾（`process.exit` 之前）加：

```js
// N. getMemberIds 从 nodes 段派生成员集（不再硬编码）
try {
  const { getMemberIds } = await import('../cli/lib/kb-topology.mjs');
  const data = parseTopology(baseTopologyPath);
  const ids = getMemberIds(data);
  assert.deepEqual(ids, Object.keys(data.nodes));
  assert.ok(ids.includes('kb-recall') && ids.includes('kb-memory') && !ids.includes('kb-routing'));
  ok(`getMemberIds 派生 ${ids.length} 个成员`);
} catch (e) { bad('getMemberIds', e); }
```

同时把文件顶部 `import { ... MEMBER_IDS ... }`（第 19 行）删掉 `MEMBER_IDS`（下一步会让它不存在）。

- [ ] **Step 2: 跑测试确认失败**

Run: `node tests/topology.test.mjs`
Expected: FAIL —— `getMemberIds is not a function`（或 import 报错）。

- [ ] **Step 3: 实现 getMemberIds，删除 MEMBER_IDS 与存在性断言**

在 `cli/lib/kb-topology.mjs`：删除 `MEMBER_IDS` 常量（第 40-51 行整段），改为：

```js
/**
 * 成员 skill 的 canonical id 列表 —— 从加载后的 topology nodes 段派生（唯一真相源）。
 * nodes 段只含成员节点；调度器与虚拟 hop 不在其中。
 *
 * @param {object} topology
 * @returns {string[]}
 */
export function getMemberIds(topology) {
  return Object.keys(topology?.nodes ?? {});
}
```

删除 `validateTopologySchema` 里的成员存在性断言（第 101-103 行）：

```js
    for (const id of MEMBER_IDS) {
      if (!(id in nodeMap)) errors.push(`nodes 缺少节点: ${id}`);
    }
```

整段删掉——CLI 只校验「每个 node 结构合法」（kind/字段/gate，保留），不再断言「某些具体 skill 必须存在」。

- [ ] **Step 4: 更新其余 MEMBER_IDS 消费方**

`cli/render/kb-topology-render.mjs`：
- 第 7 行 `import { MEMBER_IDS } from '../lib/kb-topology.mjs';` → `import { getMemberIds } from '../lib/kb-topology.mjs';`
- 第 86 行 `for (const id of MEMBER_IDS) {` → `for (const id of getMemberIds(topology)) {`

`cli/kb-check-topology.mjs`：
- 第 15 行 import 去掉 `MEMBER_IDS`，改导入 `getMemberIds`。
- `loadSkillSubModes()`（第 84-95 行）签名改为 `loadSkillSubModes(topology)`，第 87 行 `for (const id of MEMBER_IDS)` → `for (const id of getMemberIds(topology))`；第 213 行调用点改 `loadSkillSubModes(loaded.data)`。

`cli/domain/kb-topology-validate.mjs`：
- 第 9 行 import 去掉 `MEMBER_IDS`。
- 第 32 行 `const MEMBER_SET = new Set(MEMBER_IDS);` 删除（改为函数内派生，见下）。
- `isValidHopNode(hop)`（第 40 行）需要成员集——改签名为 `isValidHopNode(hop, memberSet)`；调用点在 `validateTopologyExtended` 内传入 `new Set(Object.keys(root.nodes ?? {}))`。
- 第 93/96/108 行的 `MEMBER_SET.has(...)` 改用函数内派生的 `memberSet`。

- [ ] **Step 5: 更新受影响的既有断言**

`tests/topology.test.mjs:44` 断言 `Object.keys(result.data.nodes).length === 12` 保持（example.yaml 仍 12 节点）。搜索全测试目录对 `MEMBER_IDS` 的 import/引用并改为 `getMemberIds(data)`。

Run: `node tests/topology.test.mjs && node tests/cli.test.mjs`
Expected: 两者 PASS。

- [ ] **Step 6: 全量 check + 提交**

Run: `pnpm -F @skill/kb run check`
Expected: 全绿。

```bash
git add cli/lib/kb-topology.mjs cli/domain/kb-topology-validate.mjs cli/render/kb-topology-render.mjs cli/kb-check-topology.mjs tests/topology.test.mjs
git commit -m "refactor(cli): 成员集从 topology nodes 派生，删除 MEMBER_IDS 硬编码"
```

---

## Task 2: 调度器 id 下沉为 topology 配置，去重 virtual 词汇

**Files:**
- Modify: `.kb-topology.base.yaml`
- Modify: `cli/lib/kb-topology.mjs`
- Modify: `cli/domain/kb-topology-validate.mjs`
- Modify: `cli/lib/kb-topology-extends.mjs`（合并语义，若需要）
- Test: `tests/topology.test.mjs`、`tests/topology-extends.test.mjs`

**Interfaces:**
- Produces: `getRouterId(topology): string` — 返回 `topology.router ?? 'kb-routing'`（默认值仅为向后兼容，CLI 代码本身不再出现 `kb-routing` 字面量除该单一回退点）。
- Produces: `getVirtualNodes(topology): Set<string>` — 返回 `new Set(topology.virtual_nodes ?? DEFAULT_VIRTUAL)`。

- [ ] **Step 1: base.yaml 顶层声明 router 与 virtual_nodes**

在 `.kb-topology.base.yaml` `version: 2` 之后插入：

```yaml
# 调度器节点 id（skills 腿的编排器；不是成员、不是可路由目的地）
router: kb-routing

# 抽象 wiring 节点：出现在 chains/edges/scenarios 里但不是成员 skill 也不是调度器
virtual_nodes:
  - external-sources
  - external-sources-cross
  - comparison-matrix
  - business-implement
  - business-fix
  - business-spike
  - persist
```

- [ ] **Step 2: 写失败测试**

`tests/topology.test.mjs` 末尾加：

```js
// N. router / virtual_nodes 从配置读取
try {
  const { getRouterId, getVirtualNodes } = await import('../cli/lib/kb-topology.mjs');
  const data = parseTopology(baseTopologyPath);
  assert.equal(getRouterId(data), 'kb-routing');
  assert.ok(getVirtualNodes(data).has('external-sources'));
  assert.ok(!getVirtualNodes(data).has('kb-routing'));
  ok('getRouterId / getVirtualNodes 从 topology 配置读取');
} catch (e) { bad('router/virtual config', e); }
```

Run: `node tests/topology.test.mjs` → FAIL（函数未定义）。

- [ ] **Step 3: 实现 getRouterId / getVirtualNodes，收敛 VIRTUAL_HOP_NODES**

`cli/lib/kb-topology.mjs`：将现有 `VIRTUAL_HOP_NODES`（第 19-29 行）改名并去掉 `kb-routing`（调度器现由 `router` 表达），作为默认值常量：

```js
/** 默认虚拟 hop 节点（抽象 wiring 词汇，非 skill 名）。可被 topology.virtual_nodes 覆盖。 */
export const DEFAULT_VIRTUAL_NODES = [
  'external-sources',
  'external-sources-cross',
  'comparison-matrix',
  'business-implement',
  'business-fix',
  'business-spike',
  'persist',
];

/** @param {object} topology @returns {string} 调度器节点 id */
export function getRouterId(topology) {
  return topology?.router ?? 'kb-routing';
}

/** @param {object} topology @returns {Set<string>} 虚拟 hop 节点集（含调度器 id，供 hop 合法性判断） */
export function getVirtualNodes(topology) {
  const list = topology?.virtual_nodes ?? DEFAULT_VIRTUAL_NODES;
  return new Set([...list, getRouterId(topology)]);
}
```

> 说明：`getVirtualNodes` 把调度器 id 并入返回集，因为 hop 合法性判断需要认调度器；但调度器 id 来自配置，代码里只剩 `getRouterId` 一处 `'kb-routing'` 回退默认值（可接受的单一向后兼容点，非"内建 skill 知识"）。

- [ ] **Step 4: validate 改用配置派生的虚拟集与调度器 id**

`cli/domain/kb-topology-validate.mjs`：
- 删除本文件第 21-30 行重复的 `VIRTUAL_HOP_NODES`。
- `isValidHopNode(hop, memberSet, virtualSet)`：`if (virtualSet.has(hop)) return true;` 第 43 行 `hop !== 'kb-routing'` 改为 `!virtualSet.has(hop)`。
- `validateTopologyExtended` 内构造 `const virtualSet = getVirtualNodes(root);`，传入。
- 第 93/96 行 `from !== 'kb-routing'` / `to !== ...` 改用 `!virtualSet.has(from)`。
- 第 107 行 `if (route === 'kb-routing') continue;` → `if (getRouterId(root) === route) continue;`（import `getRouterId`）。
- `cli/lib/kb-topology.mjs` 顶部 `VIRTUAL_HOP_NODES`（供 `validateTopologySchema` 第 165 行 `VIRTUAL_HOP_NODES.has(cid)` 用）改为函数内 `getVirtualNodes(root)`。

- [ ] **Step 5: extends 合并语义支持新顶层键**

检查 `cli/lib/kb-topology-extends.mjs`：`router`（标量）与 `virtual_nodes`（数组）是新顶层键。确认合并逻辑对未在六段显式定义的顶层键的处理——若默认 derived 覆盖 base 标量、数组去重追加，则 `router` 用覆盖、`virtual_nodes` 用追加即可。在 `tests/topology-extends.test.mjs` 加一条：派生文件覆盖 `router` 时展开后取派生值。

Run: `node tests/topology-extends.test.mjs` → PASS。

- [ ] **Step 6: check + 提交**

Run: `pnpm -F @skill/kb run check` → 全绿。

```bash
git add .kb-topology.base.yaml cli/lib/kb-topology.mjs cli/domain/kb-topology-validate.mjs cli/lib/kb-topology-extends.mjs tests/
git commit -m "refactor(cli): 调度器 id 与 virtual 词汇下沉为 topology 配置，去重 VIRTUAL_HOP_NODES"
```

---

## Task 3: 宣告前缀改读 topology.router

**Files:**
- Modify: `cli/domain/kb-topology-resolve.mjs:72,104,118`
- Modify: `cli/commands/kb-topology-scenarios.mjs:115`
- Modify: `cli/commands/kb-topology-chains.mjs:87`
- Test: `tests/cli.test.mjs`

**Interfaces:**
- Consumes: `getRouterId(topology)`（Task 2）。所有 `**[kb-routing]**` 字面量改 `` `**[${getRouterId(topology)}]**` ``。

- [ ] **Step 1: 写失败测试**

`tests/cli.test.mjs` 加：断言 `resolveRouting` 的 announcement 前缀等于 `**[${getRouterId(data)}]**`，且源码不含 `[kb-routing]` 字面量（后者由 Task 8 守卫兜底，这里先测行为）：

```js
try {
  const { resolveRouting } = await import('../cli/domain/kb-topology-resolve.mjs');
  const { getRouterId, parseTopology, baseTopologyPath } = await import('../cli/lib/kb-topology.mjs');
  const data = parseTopology(baseTopologyPath);
  const r = resolveRouting(data, { text: 'trade-off' });
  assert.ok(r.announcement.startsWith(`**[${getRouterId(data)}]**`));
  ok('resolve 宣告前缀来自 topology.router');
} catch (e) { bad('announce prefix', e); }
```

Run: `node tests/cli.test.mjs` → 现状已巧合通过（router 默认 kb-routing）；本步真正目的是锁住"前缀 = 配置值"契约。若要看红，临时把 base.yaml `router` 改成 `kb-router-x` 跑一次确认断言随配置变，再改回。

- [ ] **Step 2: 改造三处**

`kb-topology-resolve.mjs`：
- `buildScenarioAnnouncement(scenario, matchedSignal, depth, routerId)` 增参；第 72 行返回 `` `**[${routerId}]** 信号「${matchedSignal}」→ ${target}` ``。
- `resolveRouting` 内 `const routerId = getRouterId(topology);`；第 104、118 行 L0 宣告同样用 `` `**[${routerId}]** L0 短路 · ...` ``；调用 `buildScenarioAnnouncement(..., routerId)`。import `getRouterId`。

`kb-topology-scenarios.mjs:115`：`` `**[${getRouterId(loaded.data)}]** 场景「${scenario.id}」编排链如下...` ``。

`kb-topology-chains.mjs:87`：`renderHuman(topology, args)` 内 `` out.push(`**[${getRouterId(topology)}]** 路由目录（...）`) ``。

- [ ] **Step 3: check + 提交**

Run: `pnpm -F @skill/kb run check` → 全绿。

```bash
git add cli/domain/kb-topology-resolve.mjs cli/commands/kb-topology-scenarios.mjs cli/commands/kb-topology-chains.mjs tests/cli.test.mjs
git commit -m "refactor(cli): 宣告前缀改读 topology.router，移除 [kb-routing] 字面量"
```

---

## Task 4: 渲染输出目录下沉配置 + 缺目录优雅降级

**Files:**
- Modify: `.kb-topology.base.yaml`
- Modify: `cli/render/kb-topology-render.mjs`
- Modify: `cli/commands/render.mjs`（写盘处降级）
- Test: `tests/cli.test.mjs`

**Interfaces:**
- Consumes: `topology.render.output_dir`（字符串，相对 kb 包根）。
- Produces: `renderTopologyArtifacts(topology)` 的返回 key 前缀改由配置拼接，不再硬编码 `skills-def/kb-routing/references/`。

- [ ] **Step 1: base.yaml 声明输出目录**

`.kb-topology.base.yaml` 顶层加：

```yaml
render:
  output_dir: skills-def/kb-routing/references
```

- [ ] **Step 2: 写失败测试**

`tests/cli.test.mjs` 加：断言 `renderTopologyArtifacts(data)` 的所有 key 以 `data.render.output_dir` 开头。

```js
try {
  const { renderTopologyArtifacts } = await import('../cli/render/kb-topology-render.mjs');
  const data = parseTopology(baseTopologyPath);
  const arts = renderTopologyArtifacts(data);
  assert.ok(Object.keys(arts).every(k => k.startsWith(data.render.output_dir)));
  ok('render 输出目录来自 topology.render.output_dir');
} catch (e) { bad('render output dir', e); }
```

Run: `node tests/cli.test.mjs` → FAIL（当前 key 硬编码，但恰好同前缀；把 base.yaml output_dir 临时改一个别的值确认断言随之变，再改回）。

- [ ] **Step 3: 改 render 用配置拼接目录**

`cli/render/kb-topology-render.mjs`：删除 `GENERATED_ARTIFACT_PATHS` 里的目录前缀，改为「文件名 → 渲染函数」映射 + 运行时拼接：

```js
/** 生成物文件名 → 渲染函数 */
export const GENERATED_ARTIFACTS = {
  'generated-topology-macro.mmd.md': renderMacroMermaid,
  'generated-topology-meso.mmd.md': renderMesoMermaid,
  'generated-topology-micro.mmd.md': renderMicroMermaid,
  'generated-chains.mmd.md': renderChainsMermaid,
};

const DEFAULT_OUTPUT_DIR = 'skills-def/kb-routing/references';

export function renderTopologyArtifacts(topology) {
  const dir = topology?.render?.output_dir ?? DEFAULT_OUTPUT_DIR;
  /** @type {Record<string, string>} */
  const out = {};
  for (const [name, fn] of Object.entries(GENERATED_ARTIFACTS)) {
    const relPath = `${dir}/${name}`;
    out[relPath] = `${GENERATED_HEADER}\n# ${name.replace('.mmd.md', '')}\n\n${fn(topology)}\n`;
  }
  return out;
}
```

同步更新 `GENERATED_HEADER` 第 12 行注释里的真相源路径为 `.kb-topology.base.yaml`（现写的是 example）。

- [ ] **Step 4: 写盘处缺目录降级**

`cli/commands/render.mjs`：写盘前若目标目录不存在，`console.warn` 提示并 skip 该文件（不 throw），返回非零仅当 `--strict`。查 `cli/lib/artifacts.mjs` 的批量写盘实现，在其写单文件处包 `existsSync(dirname)` 判断。

- [ ] **Step 5: check + 提交**

Run: `pnpm -F @skill/kb run check` → 全绿。

```bash
git add .kb-topology.base.yaml cli/render/kb-topology-render.mjs cli/commands/render.mjs cli/lib/artifacts.mjs tests/cli.test.mjs
git commit -m "refactor(cli): 渲染输出目录下沉 topology.render.output_dir，缺目录优雅降级"
```

---

## Task 5: check-routing / check-topology 改约定发现

**Files:**
- Modify: `cli/kb-check-routing.mjs:30,95,105`
- Test: `tests/cli.test.mjs`（或专用 test）

**Interfaces:**
- Produces: `discoverSkillDirs(skillsRoot): string[]` — `readdirSync(skillsRoot)` 里含 `SKILLS.md` 的目录名。约定发现，零硬编码。

- [ ] **Step 1: 写失败测试**

新增断言：`discoverSkillDirs('skills-def')` 返回集合等于文件系统实际含 `SKILLS.md` 的目录（含 kb-routing/kb-memory/kb-ext-*，即当前 `SKILLS` 数组的漂移都被自动纠正）。

```js
try {
  const { discoverSkillDirs } = await import('../cli/kb-check-routing.mjs');
  const dirs = discoverSkillDirs(join(kbRoot, 'skills-def'));
  assert.ok(dirs.includes('kb-ext-deepwiki'));  // 旧 SKILLS 数组遗漏的
  assert.ok(dirs.includes('kb-routing'));
  ok(`discoverSkillDirs 约定发现 ${dirs.length} 个 skill 目录`);
} catch (e) { bad('discoverSkillDirs', e); }
```

- [ ] **Step 2: 实现约定发现，删 SKILLS 数组**

`cli/kb-check-routing.mjs`：删除第 30 行 `const SKILLS = [...]`，改为：

```js
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
// ...
/**
 * 约定发现：skills-def/ 下含 SKILLS.md 的目录即一个 skill。
 * @param {string} skillsRoot @returns {string[]}
 */
export function discoverSkillDirs(skillsRoot) {
  return readdirSync(skillsRoot)
    .filter((d) => {
      const p = join(skillsRoot, d);
      return statSync(p).isDirectory() && existsSync(join(p, 'SKILLS.md'));
    })
    .sort();
}

const SKILLS = discoverSkillDirs(join(kbRoot, 'skills-def'));
```

其余引用 `SKILLS` 的循环（第 95、105、125、143、156 行）不变——数组来源变了，逻辑不动。

> 注：`kb-check-topology.mjs` 的 `loadSkillSubModes` 已在 Task 1 改为从 `getMemberIds(topology)` 派生（对账针对 topology.nodes，正确）；check-routing 是 skill 卫生检查，用文件系统发现，两者语义不同，各自正确。

- [ ] **Step 3: check + 提交**

Run: `pnpm -F @skill/kb run check` → 全绿（注意：若某 skill 目录有 SKILLS.md 但无 .recall/，check-routing 的 B 项覆盖检查行为不变，`readdirSync` 的 try/catch 已容缺）。

```bash
git add cli/kb-check-routing.mjs tests/cli.test.mjs
git commit -m "refactor(cli): check-routing 改文件系统约定发现，删除漂移的 SKILLS 硬编码数组"
```

---

## Task 6: flow 改 opaque 全名，删除 skill-map

**Files:**
- Delete: `cli/lib/skill-map.mjs`
- Modify: `cli/domain/kb-topology-flow.mjs`
- Modify: `cli/domain/kb-flow.mjs:44` 及 `skillName` 调用点
- Modify: `cli/commands/kb-topology-chains.mjs:14,72,113,163`
- Test: `tests/flow.test.mjs`

**Interfaces:**
- 变更：flow 内部 `node` 字段与链字符串统一用 **opaque 全名**（`kb-recall`、`external-sources`、`kb-plan`），不再有 short 名。用户侧 `flow start "kb-recall:L3,external-sources:E2,kb-plan"`。

> ⚠️ 本 Task 风险最高：改动 flow 状态格式与用户可见链字符串。先读 `tests/flow.test.mjs` 摸清现有链字符串断言，逐一改为全名。

- [ ] **Step 1: 更新 flow 测试为全名链**

`tests/flow.test.mjs` 中所有形如 `"recall:L3,websearch:E2,plan"` 的链字符串改为全名 `"kb-recall:L3,kb-websearch:E2,kb-plan"`；断言里对 `node` 值的期望（如 `recall`）改 `kb-recall`。

Run: `node tests/flow.test.mjs` → FAIL（实现仍产 short 名）。

- [ ] **Step 2: topology-flow 直接 join 全名**

`cli/domain/kb-topology-flow.mjs`：删除第 7-8 行 `HOP_TO_FLOW_NODE`/`hopToFlowNode` 的 import 与 re-export；第 24 行 `return hops.map(hopToFlowNode).join(',');` → `return hops.join(',');`。

- [ ] **Step 3: kb-flow 去 skillName，显示直接用 node**

`cli/domain/kb-flow.mjs`：删除第 44 行 `import { skillName } from '../lib/skill-map.mjs';`。所有 `skillName(x)` 调用改为 `x`（node 已是全名）。检查落盘/读盘无需迁移旧状态（状态文件 24h 自然淘汰，且是 gitignored 临时态）。

- [ ] **Step 4: chains 去 skillName**

`cli/commands/kb-topology-chains.mjs`：删第 14 行 `import { skillName }`；第 72、113、163 行 `skillName(cur.node)` → `cur.node`。

- [ ] **Step 5: 删除 skill-map.mjs**

```bash
git rm cli/lib/skill-map.mjs
```

全仓 grep 确认无残留 import：`grep -rn "skill-map" cli/ tests/` 应为空。

- [ ] **Step 6: check + 提交**

Run: `pnpm -F @skill/kb run check` → 全绿。

```bash
git add -A
git commit -m "refactor(cli): flow 改 opaque 全名，删除 skill-map full↔short 映射"
```

---

## Task 7: base.yaml 修 solution-comparison 悬空 route_to（改指 external-sources）

**Files:**
- Modify: `.kb-topology.base.yaml`（`solution-comparison` 场景）
- Modify: `README.md` 场景速查表「方案评估 / 对比」行
- Modify: `cli/kb-check-topology.mjs`（reconcile 归一化，见 Step 3）
- Test: `tests/cli.test.mjs`（resolve solution-comparison 的 route_to 断言）

**决策（已定 = A）：** `solution-comparison` 从 `route_to: kb-routing` / `chain: [kb-routing]` 改为 `route_to: external-sources` / `chain: [external-sources]`，`sub_mode: comparison` 保留。语义=多源对比落到外部源虚拟节点，调用方选具体源 skill；hook 腿走到此场景不再悬空回调度器。

- [ ] **Step 1: 改 base.yaml**

```yaml
  - id: solution-comparison
    label: 方案评估 / 对比
    category: 分析型
    signal: 用户说「哪个方案好/trade-off」
    signals:
      - 哪个方案好
      - trade-off
      - 优劣
      - 对比方案
    route_to: external-sources
    chain:
      - external-sources
    sub_mode: comparison
    default_depth: E2
```

- [ ] **Step 2: 同步 README 速查表**

`README.md`「方案评估 / 对比」行的「路由到」列由 `kb-routing 排链(comparison,共享协议)` 改为 `external-sources(comparison,共享协议)`，`子模式` 列保持逻辑一致。

- [ ] **Step 3: reconcile 归一化认 external-sources**

`cli/kb-check-topology.mjs` 的 `normRoute`（第 120-124 行）与 `extractScenariosFromReadme`（第 50-51 行）当前把 `排链`/`routing` 归一到 `kb-routing`。新增分支：含 `external-sources` → 归一到 `external-sources`；确保 README 侧解析与 topology 侧 `external-sources` 对齐，对账不漂移。

- [ ] **Step 4: 更新 resolve fixture 断言**

`tests/cli.test.mjs` 中 solution-comparison 的 resolve 断言：text 保持 `'trade-off'`，期望 `route_to === 'external-sources'`。`kb-topology-resolve.mjs:206` 的 `SCENARIO_RESOLVE_FIXTURES` 条目 `scenario_id` 不变（仍匹配到 solution-comparison）。

- [ ] **Step 5: check + 提交**

Run: `pnpm -F @skill/kb run check` → 全绿。

```bash
git add .kb-topology.base.yaml README.md cli/kb-check-topology.mjs tests/
git commit -m "fix(topology): solution-comparison 改指 external-sources，hook 腿不再悬空回调度器"
```

---

## Task 8: check:boundary 静态守卫（收尾锁死）

**Files:**
- Create: `cli/kb-check-boundary.mjs`
- Create: `tests/boundary.test.mjs`
- Modify: `package.json`（`test:boundary` + `check:boundary`，接进 `check`）

**Interfaces:**
- Produces: `scanBoundaryViolations(cliRoot): {file:string, line:number, token:string}[]` — 扫 `cli/**/*.mjs`，命中 skill 名字面量即一条违规。

- [ ] **Step 1: 写失败测试**

`tests/boundary.test.mjs`：

```js
import assert from 'node:assert/strict';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanBoundaryViolations } from '../cli/kb-check-boundary.mjs';

const kbRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const ok = (n) => { pass++; console.log(`OK   ${n}`); };
const bad = (n, e) => { fail++; console.log(`FAIL ${n}: ${e.message}`); };

// 前 7 个 Task 清理后，CLI 源码应零 skill 字面量
try {
  const v = scanBoundaryViolations(join(kbRoot, 'cli'));
  assert.deepEqual(v, [], '残留 skill 字面量:\n' + v.map(x => `  ${x.file}:${x.line} ${x.token}`).join('\n'));
  ok('CLI 源码零 skill 字面量');
} catch (e) { bad('boundary clean', e); }

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
```

Run: `node tests/boundary.test.mjs` → 若前序 Task 有残留则 FAIL 并列出位置；全清则 PASS。

- [ ] **Step 2: 实现守卫**

`cli/kb-check-boundary.mjs`：

```js
#!/usr/bin/env node
/**
 * @file kb-check-boundary.mjs — opaque-id 防火墙静态守卫。
 * 扫 cli/**/*.mjs：CLI 源码不得出现 kb-* skill 名字面量。
 * 真相源边界见 docs/design/2026-07-08-skill-ai-cli-topology-boundary.md。
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { resolve, join, dirname, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** kb 成员/调度器 skill 名的字面量模式（wiring 词汇如 external-sources 不在内）。 */
const SKILL_LITERAL = /['"`]kb-(recall|plan|websearch|ext-[a-z0-9]+|curate|doctor|memory|routing)['"`]/g;

/** 唯一豁免：getRouterId 的向后兼容默认值（单点，注释标记）。 */
const ALLOW_MARK = 'boundary-allow';

/** @param {string} dir @returns {string[]} */
function walkMjs(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walkMjs(p));
    else if (name.endsWith('.mjs')) out.push(p);
  }
  return out;
}

/** @param {string} cliRoot @returns {{file:string,line:number,token:string}[]} */
export function scanBoundaryViolations(cliRoot) {
  const violations = [];
  for (const file of walkMjs(cliRoot)) {
    const lines = readFileSync(file, 'utf-8').split('\n');
    lines.forEach((line, i) => {
      if (line.includes(ALLOW_MARK)) return;
      for (const m of line.matchAll(SKILL_LITERAL)) {
        violations.push({ file: relative(cliRoot, file), line: i + 1, token: m[0] });
      }
    });
  }
  return violations;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  const cliRoot = resolve(dirname(fileURLToPath(import.meta.url)));
  const v = scanBoundaryViolations(cliRoot);
  if (v.length === 0) { console.log('✓ CLI 源码零 skill 字面量（opaque-id 防火墙）'); process.exit(0); }
  console.error('✗ 击穿防火墙的 skill 字面量：');
  for (const x of v) console.error(`  ${x.file}:${x.line}  ${x.token}`);
  process.exit(1);
}
```

> `getRouterId` 里的 `?? 'kb-routing'` 回退行末尾加注释 `// boundary-allow: 单点向后兼容默认值`。

- [ ] **Step 3: 接进 package.json**

`package.json` `scripts`：
- 加 `"test:boundary": "node tests/boundary.test.mjs"`
- 加 `"check:boundary": "node cli/kb-check-boundary.mjs"`
- `check` 串联末尾追加 `&& pnpm run check:boundary && pnpm run test:boundary`

- [ ] **Step 4: 全量 check + 提交**

Run: `pnpm -F @skill/kb run check`
Expected: 全绿，含 `✓ CLI 源码零 skill 字面量`。

```bash
git add cli/kb-check-boundary.mjs tests/boundary.test.mjs package.json
git commit -m "feat(cli): 加 check:boundary 静态守卫，锁死 CLI 零 skill 字面量"
```

---

## Self-Review

**Spec coverage**（对 `docs/design/2026-07-08` 代码合规验收四项）：
- CLI 源码零 skill 字面量 → Task 1/2/3/4/6 清理 + Task 8 守卫。✅
- 校验只针对结构、不断言具体 skill 存在 → Task 1 删存在性断言。✅
- 缺成员/缺目录优雅降级 → Task 1（不断言）+ Task 4（缺目录 warn+skip）。✅
- 补 check:boundary 静态检查 → Task 8。✅
- 附带修 MEMBER_IDS/SKILL_MAP/SKILLS 三处漂移 → Task 1/5/6。✅

**Placeholder scan：** 无 TBD/TODO；Task 7 的语义选项是显式待你拍板项，非占位符。

**Type consistency：** `getMemberIds`/`getRouterId`/`getVirtualNodes`/`discoverSkillDirs`/`scanBoundaryViolations` 命名跨 Task 一致；`isValidHopNode` 签名从 1 参改 3 参在 Task 1/2 内部闭合。

**已知风险：** Task 6（flow 全名）触及用户可见链字符串与状态格式，风险最高，置于守卫前、单独提交，便于回滚。Task 7 语义已定（A：改指 external-sources）。
