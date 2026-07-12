---
status: completed
date: 2026-07-09
---

# prompt 支持 `path` 引用 + 废除 `kind: kb` — 实现计划

> **⚠ 历史存档（2026-07-12 标注）**：本计划的 scenario 样例含 `signal/signals/route_to/chain/sub_mode/default_depth` 全字段及 `edges:` 锚点——其中 `signals/sub_mode/default_depth` 已被 **L1** 删除、`edges`/`flow.graph` 已被 **L2** 删除。样例以当时形态为准，**勿照抄**。末态见 `2026-07-12-topology-l1-prune-deterministic-router.md` 与 `2026-07-12-nonlinear-orchestration-graph-native-flows.md`。

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让 `kind: prompt` 除内联 `payload` 外可用 `path` 引用 MD 文件（片段化消费），并废除冗余的 `kind: kb`。

**Architecture:** 纯 schema/CLI 层改动。schema 校验（`cli/lib/kb-topology.mjs`）与配置 CLI（`cli/commands/kb-topology-config.mjs`）各改一处；example yaml 加演示节点/场景；测试用 `tests/cli.test.mjs` 现有自研 harness（`try/catch` + `ok/bad`，`node:assert`）。render/flow/resolve 不按 node kind 分派，无需改。

**Tech Stack:** Node.js ESM、`yaml` 包、自研测试 harness（非 vitest）。

## Global Constraints

- schema 校验函数 `validateTopologySchema` 是纯函数，**不得读文件系统**（不校验 path 指向的文件是否存在）。
- `.kb-topology.example.yaml` 演示节点须**宿主无关**，可删可换。
- 「触发读」「不重复读」**不落 YAML、不加散文**——前者复用既有 scenario→chain，后者交给 AI 天性（判断性内容，按文件自我约束不写入）。
- 字段名固定为 **`path`**（非 `payload_ref`/`source`/`ref`）。
- 依赖此文件工作的 spec：`docs/design/2026-07-09-prompt-path-fragment.md`。
- 测试 harness 无单测过滤：验证「某用例失败/通过」＝跑整个 `node tests/cli.test.mjs`，在输出里找对应 `OK`/`FAIL` 行。

---

## File Structure

- `cli/lib/kb-topology.mjs` — schema 校验唯一入口。改 `kind==='prompt'` 分支（互斥校验）+ 从 `knownKinds` 删 `kb` + 删 `kind==='kb'` 分支。
- `cli/commands/kb-topology-config.mjs` — `node add/edit` 配置动词。`add` 加 `--path` 互斥、删 kb 分支；`edit` 加 `--path`、删死掉的 `--source`。
- `.kb-topology.example.yaml` — 加 `path` 演示 prompt 节点 + 演示 scenario；改演示区注释。
- `docs/design/2026-07-06-kb-node-engine.md` — 同步 schema 示例（去 kb、补 path）。
- `tests/cli.test.mjs` — 改写第 42 号 kb 用例为 prompt-path 用例族；加 schema 三态测试与 kb 已废测试；import 增 `validateTopologySchema`。

---

## Task 1: `kind: prompt` 支持 `path`（schema + CLI + example + 测试）

**Files:**
- Modify: `cli/lib/kb-topology.mjs`（`kind==='prompt'` 分支，约 122-125 行）
- Modify: `cli/commands/kb-topology-config.mjs`（`node add` 249-255、`node edit` 290-316）
- Modify: `.kb-topology.example.yaml`（demo 节点区、scenarios 末尾）
- Modify: `tests/cli.test.mjs`（import 15 行；第 42 号用例；新增 schema 三态块）

**Interfaces:**
- Consumes: 无（首任务）。
- Produces:
  - schema 规则：`kind:prompt` 节点 `payload` 与 `path` **恰有其一**非空。
  - CLI：`node add --kind prompt --path <p>`；`--payload` 与 `--path` 互斥。`node edit ... --path <p>`。
  - example 新增节点 `fragment-recall`（`kind:prompt` + `path`）与 scenario `fragment-consume`。

- [x] **Step 1: 写失败的 schema 三态测试**

在 `tests/cli.test.mjs` 第 15 行 import 改为：

```js
import { parseTopology, validateTopologySchema } from '../cli/lib/kb-topology.mjs';
```

在文件第 96 行（测试 4 的 `} catch (e) { bad('unknown hop', e); }` 之后）插入新块：

```js
// 4b. prompt payload/path 互斥 schema 三态
try {
  const base = parseTopology();
  const mk = (node) => { const t = structuredClone(base); t.nodes['demo-frag'] = node; return t; };
  const errNeither = validateTopologySchema(mk({ kind: 'prompt' }));
  assert.ok(errNeither.some((e) => e.includes('payload 或 path')), '都缺应报错');
  const errBoth = validateTopologySchema(mk({ kind: 'prompt', payload: 'x', path: 'y.md' }));
  assert.ok(errBoth.some((e) => e.includes('不可同时')), '都给应报错');
  assert.equal(validateTopologySchema(mk({ kind: 'prompt', path: 'y.md' })).length, 0, '仅 path 应通过');
  assert.equal(validateTopologySchema(mk({ kind: 'prompt', payload: 'x' })).length, 0, '仅 payload 应通过');
  ok('prompt payload/path 互斥 schema 三态');
} catch (e) { bad('prompt path schema', e); }
```

- [x] **Step 2: 跑测试确认新块失败**

Run: `node tests/cli.test.mjs`
Expected: 出现 `FAIL prompt path schema: ...`（当前 schema 只认 payload，`都缺应报错` 断言命中的是旧文案 `缺少或为空: payload`，不含 `payload 或 path`，故失败）。

- [x] **Step 3: 改 schema 的 prompt 分支 + 删 kb 分支**

`cli/lib/kb-topology.mjs`，将（122-129 行）：

```js
      } else if (kind === 'prompt') {
        if (!entry.payload || String(entry.payload).trim() === '') {
          errors.push(`nodes.${id} kind:prompt 缺少或为空: payload`);
        }
      } else if (kind === 'kb') {
        if (!entry.source || String(entry.source).trim() === '') {
          errors.push(`nodes.${id} kind:kb 缺少或为空: source`);
        }
      } else if (kind === 'script') {
```

替换为：

```js
      } else if (kind === 'prompt') {
        const hasPayload = entry.payload !== undefined && String(entry.payload).trim() !== '';
        const hasPath = entry.path !== undefined && String(entry.path).trim() !== '';
        if (!hasPayload && !hasPath) {
          errors.push(`nodes.${id} kind:prompt 需 payload 或 path 其一非空`);
        } else if (hasPayload && hasPath) {
          errors.push(`nodes.${id} kind:prompt 的 payload 与 path 不可同时给出`);
        }
      } else if (kind === 'script') {
```

并把第 94 行 `knownKinds` 去掉 `'kb'`：

```js
    const knownKinds = ['skill', 'prompt', 'script'];
```

- [x] **Step 4: 跑测试确认 schema 三态通过**

Run: `node tests/cli.test.mjs`
Expected: `OK   prompt payload/path 互斥 schema 三态`；此时旧的第 42 号 `node add kinds (kb+script)` 会 `FAIL`（kb 已非法），Step 6 修复它，暂时忽略。

- [x] **Step 5: 改 example yaml —— 加 `path` 演示节点与 scenario**

`.kb-topology.example.yaml`，在 `health-check` 节点之后（约 152 行后、`edges:` 之前）追加：

```yaml

  fragment-recall:
    kind: prompt
    path: docs/fragments/recall-cheatsheet.md   # 片段化消费：按路径引用整篇正文，与内联 payload 二选一
```

在 `scenarios:` 的最后一条 `doc-health-check`（约 577 行）之后追加：

```yaml

  - id: fragment-consume
    label: 片段化消费（示例）
    category: 感知型
    signal: 用户说「片段召回/正文片段」
    signals:
      - 片段召回
      - 正文片段
    route_to: fragment-recall
    chain:
      - fragment-recall
    sub_mode: null
    default_depth: L1
```

- [x] **Step 6: 改写第 42 号 CLI 用例为 prompt-path 用例族**

`tests/cli.test.mjs`，将第 812-851 行整块（注释 `// 42) node add kb/script 类型...` 到该块 `} catch (e) { bad(testName, e); }`）替换为：

```js
// 42) node add prompt(--path) 与 script 类型
{
  const testName = 'node add kinds (prompt-path+script)';
  try {
    const dir = mkdtempSync(join(tmpdir(), 'kbnode-' + Date.now() + '-'));
    const topo = join(dir, 'test-topology.yaml');
    const tempKbRoot = join(dir, 'kb-root');
    writeFileSync(topo, readFileSync(join(kbRoot, '.kb-topology.example.yaml'), 'utf-8'), 'utf-8');

    // prompt node with --path
    const codePath = runNodeConfigCli([
      'add', 'my-frag', '--kind', 'prompt', '--path', 'docs/fragments/x.md',
    ], { topologyPath: topo, kbRoot: tempKbRoot });
    assert.equal(codePath, 0);
    assert.equal(parseTopology(topo).nodes['my-frag'].path, 'docs/fragments/x.md');

    // 同时给 --payload 与 --path → 失败
    const codeBoth = runNodeConfigCli([
      'add', 'my-both', '--kind', 'prompt', '--payload', 'x', '--path', 'y.md',
    ], { topologyPath: topo, kbRoot: tempKbRoot });
    assert.notEqual(codeBoth, 0, 'prompt 同时给 payload+path 应失败');

    // 两者都缺 → 失败
    const codeNeither = runNodeConfigCli([
      'add', 'my-none', '--kind', 'prompt',
    ], { topologyPath: topo, kbRoot: tempKbRoot });
    assert.notEqual(codeNeither, 0, 'prompt 缺 payload/path 应失败');

    // script node with gate+enforce
    const codeScript = runNodeConfigCli([
      'add', 'my-script', '--kind', 'script', '--run', 'npm test', '--gate', '--enforce', 'hook',
    ], { topologyPath: topo, kbRoot: tempKbRoot });
    assert.equal(codeScript, 0);
    assert.equal(parseTopology(topo).nodes['my-script'].run, 'npm test');
    assert.equal(parseTopology(topo).nodes['my-script'].gate, true);
    assert.equal(parseTopology(topo).nodes['my-script'].enforce, 'hook');

    // cleanup
    runNodeConfigCli(['rm', 'my-frag'], { topologyPath: topo, kbRoot: tempKbRoot });
    runNodeConfigCli(['rm', 'my-script'], { topologyPath: topo, kbRoot: tempKbRoot });

    rmSync(dir, { recursive: true, force: true });
    ok(testName);
  } catch (e) { bad(testName, e); }
}
```

- [x] **Step 7: 跑测试确认 CLI 用例失败（--path 未实现）**

Run: `node tests/cli.test.mjs`
Expected: `FAIL node add kinds (prompt-path+script): ...`（`node add --kind prompt --path` 当前无 `--path` 处理，缺 `--payload` 直接报错退出 → `codePath !== 0`，断言 `codePath===0` 失败）。

- [x] **Step 8: 实现 `node add` 的 `--path` 互斥 + 删 kb 分支**

`cli/commands/kb-topology-config.mjs`，将（249-262 行）：

```js
    if (kind === 'prompt') {
      const payload = parseOption(args, '--payload');
      if (!payload) {
        console.error('[kb-cli node add] kind:prompt 需要 --payload "<文本>"');
        return 1;
      }
      entry.payload = payload;
    } else if (kind === 'kb') {
      const source = parseOption(args, '--source');
      if (!source) {
        console.error('[kb-cli node add] kind:kb 需要 --source "<..>"');
        return 1;
      }
      entry.source = source;
    } else if (kind === 'script') {
```

替换为：

```js
    if (kind === 'prompt') {
      const payload = parseOption(args, '--payload');
      const path = parseOption(args, '--path');
      if ((payload === undefined) === (path === undefined)) {
        console.error('[kb-cli node add] kind:prompt 需 --payload 或 --path 其一（不可同时给）');
        return 1;
      }
      if (payload !== undefined) entry.payload = payload;
      else entry.path = path;
    } else if (kind === 'script') {
```

并把第 237 行提示语与第 240 行 `knownKinds` 去掉 `kb`：

```js
      console.error('[kb-cli node add] 需要 --kind <skill|prompt|script>');
```
```js
    const knownKinds = ['skill', 'prompt', 'script'];
```

- [x] **Step 9: 实现 `node edit` 的 `--path` + 删死掉的 `--source`**

`cli/commands/kb-topology-config.mjs`，`node edit` 块（290-316 行）：

第 292 行 `const source = parseOption(args, '--source');` 改为：

```js
    const path = parseOption(args, '--path');
```

「至少需要」守卫（298-309 行）把 `source` 换成 `path`：

```js
    if (
      kind === undefined &&
      payload === undefined &&
      path === undefined &&
      run === undefined &&
      ref === undefined &&
      !hasGate &&
      enforce === undefined
    ) {
      console.error('[kb-cli node edit] 至少需要 --kind / --payload / --path / --run / --ref / --gate / --enforce 之一');
      return 1;
    }
```

第 314 行 `if (source !== undefined) node.set('source', source);` 改为：

```js
    if (path !== undefined) node.set('path', path);
```

- [x] **Step 10: 跑全量测试确认绿**

Run: `node tests/cli.test.mjs`
Expected: 全部 `OK`，无 `FAIL`（含 `OK node add kinds (prompt-path+script)`、`OK prompt payload/path 互斥 schema 三态`）。

- [x] **Step 11: 校验 example yaml + 无漂移**

Run: `node cli/kb-cli.mjs validate && node cli/kb-check-topology.mjs`
Expected: 两条均 exit 0（validate 通过、无账实漂移）。

- [x] **Step 12: Commit**

```bash
git add cli/lib/kb-topology.mjs cli/commands/kb-topology-config.mjs .kb-topology.example.yaml tests/cli.test.mjs
git commit -m "feat(topology): kind:prompt 支持 path 引用（片段化消费）"
```

---

## Task 2: 废除 `kind: kb`（残留清理 + 注释/文档同步 + 回归测试）

**Files:**
- Modify: `.kb-topology.example.yaml`（演示区注释，约 142-143 行）
- Modify: `docs/design/2026-07-06-kb-node-engine.md`（schema 示例，88-92 行）
- Modify: `tests/cli.test.mjs`（新增「kb 已废」schema 测试）

**Interfaces:**
- Consumes: Task 1 已从 `knownKinds`（schema 与 CLI 两处）删除 `kb`、删除 `kind==='kb'` 分支。本任务只清「文档/注释残留」并加回归测试锁死。
- Produces: `kind:kb` 在 schema 层报 `kind 非法`；文档不再出现 `kind: kb`。

- [x] **Step 1: 写失败的「kb 已废」测试**

`tests/cli.test.mjs`，在 Task 1 新增的 `// 4b.` 块之后插入：

```js
// 4c. kind:kb 已废除，schema 应判非法
try {
  const t = structuredClone(parseTopology());
  t.nodes['dead-kb'] = { kind: 'kb', source: 'x' };
  const errs = validateTopologySchema(t);
  assert.ok(errs.some((e) => e.includes('kind 非法')), 'kb 应为非法 kind');
  ok('kind:kb 已废除');
} catch (e) { bad('kb removed', e); }
```

- [x] **Step 2: 跑测试确认通过（Task 1 已删 kb）**

Run: `node tests/cli.test.mjs`
Expected: `OK   kind:kb 已废除`（Task 1 已把 `kb` 移出 `knownKinds`，此测试直接绿，作为防回归锁）。

> 说明：本步是「防回归锁」而非红→绿。若此步意外 `FAIL`，说明 Task 1 的 `knownKinds` 清理遗漏，回 Task 1 Step 3 核对。

- [x] **Step 3: 改 example yaml 演示区注释**

`.kb-topology.example.yaml` 第 142-143 行：

```yaml
  # —— 以下为 schema v2 演示节点 ——
  # 展示三种新 kind，供消费者参考扩展；可删除或替换，不含宿主专属信息。
```

替换为：

```yaml
  # —— 以下为 schema v2 演示节点 ——
  # 展示两种新 kind（prompt / script）；prompt 可内联 payload 或按 path 引用文件。
  # 供消费者参考扩展；可删除或替换，不含宿主专属信息。
```

- [x] **Step 4: 同步旧设计文档的 schema 示例**

`docs/design/2026-07-06-kb-node-engine.md`：

第 88 行 `    kind: prompt | skill | kb | script` 改为：

```yaml
    kind: prompt | skill | script
```

第 90-92 行：

```yaml
    payload: "<prompt 文本>"      # kind: prompt —— 直接注入
    ref: <skillId>               # kind: skill  —— 露/触发某 skill（legacy kb-* 成员即此类）
    source: "<kb 查询 / 路径>"    # kind: kb     —— 披露仓库知识
```

替换为：

```yaml
    payload: "<prompt 文本>"      # kind: prompt —— 内联注入
    path: "<MD 文件路径>"         # kind: prompt —— 按路径引用（与 payload 二选一）
    ref: <skillId>               # kind: skill  —— 露/触发某 skill（legacy kb-* 成员即此类）
```

- [x] **Step 5: 跑全量测试 + 校验 + 漂移确认绿**

Run: `node tests/cli.test.mjs && node cli/kb-cli.mjs validate && node cli/kb-check-topology.mjs`
Expected: 三条均绿（无 `FAIL`、validate/check exit 0）。

- [x] **Step 6: 跑仓库总闸**

Run: `pnpm run check`
Expected: 全链路通过（consistency / routing / topology / cli / paths / flow / debt* 全绿）。

- [x] **Step 7: Commit**

```bash
git add .kb-topology.example.yaml docs/design/2026-07-06-kb-node-engine.md tests/cli.test.mjs
git commit -m "refactor(topology): 废除 kind:kb（并入 prompt path，清理文档/注释残留）"
```

---

## Self-Review

**Spec coverage：**

- spec A 组触点 1（schema prompt 互斥）→ Task 1 Step 3；触点 2（CLI add/edit）→ Task 1 Step 8-9；触点 3（example 节点+scenario+注释）→ Task 1 Step 5（节点/场景）+ Task 2 Step 3（注释）；触点 4（测试）→ Task 1 Step 1/6 + Task 2 Step 1。
- spec B 组触点 1（schema 删 kb）→ Task 1 Step 3（knownKinds）；触点 2（CLI 删 kb + node edit 摘 --source）→ Task 1 Step 8-9；触点 3（改写 42 号用例）→ Task 1 Step 6；触点 4（example 注释）→ Task 2 Step 3；触点 5（旧设计文档）→ Task 2 Step 4。全覆盖。

**Placeholder scan：** 无 TBD/TODO/「类似上文」；每个改码步均附完整替换代码块。

**Type consistency：** 字段名全程 `path`；schema 错误文案 `payload 或 path`/`不可同时` 与测试断言 `.includes('payload 或 path')`/`.includes('不可同时')` 对齐；CLI 提示 `--payload 或 --path` 与测试仅断言退出码（不断言文案）无冲突；`validateTopologySchema` import 在 Task 1 Step 1 加入，Task 2 Step 1 复用。

**决策依据备注：** 演示 scenario `fragment-consume` 置于 `scenarios` 末尾、信号词（`片段召回`/`正文片段`）与既有 13 fixture 文案无交集，不抢占既有匹配（`SCENARIO_RESOLVE_FIXTURES` 回归测试不受影响）；未改 `doc-health-check` 链路，故 `tests/cli.test.mjs:232` 断言不受影响；node 数相关断言（694-714 行）用运行时 `originalLen`，加演示节点不影响。
