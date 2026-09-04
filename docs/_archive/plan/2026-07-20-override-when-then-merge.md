# override {when, then} 形态 + 按-when 合并 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把注入 `override` 从平铺 `{when, ...字段}` 收敛成 `{when, then}`，并让 extends 里 `override` 列表**按 `when` 键合并**（同 when 整项替换、新 when 追加、base 独有保留），附只读 `injection-policy --explain` 观测；全程零 adapter 运行时改动。

**Architecture:** 设计真相源 `docs/design/2026-07-20-override-when-then-merge.md`。三层：①纯解析器 `cli/lib/kb-injection-policy.mjs`（投影时把 `then` 深合并到 baseline）②extends 合并 `cli/lib/kb-topology-extends.mjs`（`mergeCli` 从「cli.hook 通用整替」升级为「结构感知：override 按 when 键合并」，对齐既有 `mergeScenarios`）③CLI 动词 `cli/commands/kb-injection-policy.mjs`（`--explain` 渲染解析轨迹）。schema 校验在 `cli/lib/kb-topology.mjs`。能力矩阵常量 `extension/core/injection-capability.mjs` **不动**。

**Tech Stack:** Node ESM（`.mjs`）、`node:assert/strict` 手写断言测试（`tests/injection-policy.test.mjs` / `tests/topology-extends.test.mjs`）、`yaml`、`pnpm run check` 聚合校验。

**测试环境脆性（每个 Task 都适用）：** 本仓 `.tmp` 软链会让拓扑测试加载真拓扑造成**假红**。跑聚合校验一律带前缀：`X_KB_DIR= pnpm run check`；跑单测：`X_KB_DIR= node tests/injection-policy.test.mjs`。看到 `test:topology` 报「2 失败」而你没碰 topology.mjs，先加 `X_KB_DIR=` 复跑再判断。

**范围硬约束：** 只碰 CLI 侧（形态/合并/校验/投影渲染）。**不改 `extension/*/` 任何 adapter 运行时**，`extension/core/injection-capability.mjs` 常量不动。每个 Task 结束前 `git diff --stat` 确认无 `extension/claude|pi|kimi` 改动。

---

## File Structure

| 文件 | 职责 | 本计划改动 |
| --- | --- | --- |
| `cli/lib/kb-injection-policy.mjs` | 纯投影解析器 + 交叉校验 | Task 1（`then` 深合并、R1 读 `then`）、Task 3（`resolveKindConfigTraced` 轨迹） |
| `cli/lib/kb-topology.mjs` | 拓扑 schema 校验 | Task 1（override 条目 `then` 类型校验） |
| `cli/lib/kb-topology-extends.mjs` | extends 继承合并 | Task 2（`mergeHook` + `mergeInjectionOverrides` + `whenKey`） |
| `cli/commands/kb-injection-policy.mjs` | `injection-policy` 动词 IO 壳 | Task 3（`--explain` 渲染） |
| `.kb-topology.base.yaml` | 生产基线拓扑 | Task 1（3 条 staleness override → `{when, then}`） |
| `tests/injection-policy.test.mjs` | 解析器/校验/CLI 确定性测试 | Task 1（迁移 fixtures）、Task 3（`--explain` 断言） |
| `tests/topology-extends.test.mjs` | extends 合并测试 | Task 2（by-when 合并断言） |
| 4 份文档 | 设计/标准/架构对齐 | Task 4（reconcile，纯文档，不走 TDD） |

任务序：**Task 1（形态）→ Task 2（合并）→ Task 3（观测）→ Task 4（文档）**。Task 2 依赖 Task 1 的 `{when, then}` fixtures；Task 3 复用 Task 1 的 `then` 解析。

---

## Task 1: P1 —— override 条目采 `{when, then}`

**Files:**
- Modify: `cli/lib/kb-injection-policy.mjs:64-69`（resolveKindConfig 合并循环）、`:164`（R1 读 enabled）
- Modify: `cli/lib/kb-topology.mjs:290-292`（override 条目 schema，加 `then` 类型校验）
- Modify: `.kb-topology.base.yaml:94-104`（3 条 staleness override）
- Test: `tests/injection-policy.test.mjs`（迁移所有 override fixtures 到 `{when, then}`）

**迁移规则（贯穿本 Task）：** 每条 override 条目，把 `when` 以外的所有键**整体移进 `then: {}` 子对象**。`when` 保持在顶层。当 override 条目本就只有 `when`（无载荷）时保持不变。

- [ ] **Step 1: 改测试 fixture（先红）—— 迁移 `BASE_INJECTION` 与各 override fixtures**

`tests/injection-policy.test.mjs` 的 `BASE_INJECTION.staleness.override`（当前 L62-66）改为：

```js
    override: [
      { when: { host: 'claude' }, then: { volumeUnit: 'bytes', armThreshold: 8192, hardThreshold: 24576, events: { inject: 'Stop', account: 'Stop' } } },
      { when: { host: 'claude', model: 'claude-haiku-4-5' }, then: { enabled: true } },
      { when: { host: 'pi' }, then: { enabled: true, events: { inject: 'context', account: 'agent_end' } } },
    ],
```

测试 5 的 `kc.override`（当前 L113-116）改为：

```js
    override: [
      { when: {}, then: { enabled: true } },                 // 0 维：匹配任意
      { when: { host: 'pi' }, then: { stallTicks: 9 } },      // 1 维
    ],
```

测试 8 的四处 fixture（当前 L185/189/193/201）改为：

```js
  const bad1 = validateTopologyExtended(fullTopo({ nudge: { enabled: true, override: [{ when: { host: 'pi' }, then: { enabled: true } }] } }));
  // ...
  const bad2 = validateTopologyExtended(fullTopo({ flowGate: { enabled: true, override: [{ when: { host: 'kimi' }, then: { events: { gate: 'Stop' } } }] } }));
  // ...
  const bad3 = validateTopologyExtended(fullTopo({ staleness: { enabled: false, armThreshold: 20, hardThreshold: 5, override: [{ when: { host: 'claude' }, then: { events: { inject: 'Stop', account: 'Stop' } } }] } }));
  // ...
  const good = validateTopologyExtended(fullTopo({ staleness: { enabled: false, override: [{ when: { host: 'claude' }, then: { events: { inject: 'Stop', account: 'Stop' } } }, { when: { host: 'pi' }, then: { enabled: true, events: { inject: 'context', account: 'agent_end' } } }] } }));
```

测试 11 的四处 fixture（当前 L253/258/262/266）改为：

```js
  const badModelEvt = validateTopologyExtended(fullTopo({ staleness: { enabled: false, armThreshold: 6, hardThreshold: 15, override: [{ when: { host: 'claude' }, then: { events: { inject: 'Stop', account: 'Stop' } } }, { when: { host: 'claude', model: 'claude-haiku-4-5' }, then: { events: { inject: 'BOGUS' } } }] } }));
  // ...
  const badModelArm = validateTopologyExtended(fullTopo({ staleness: { enabled: false, override: [{ when: { host: 'claude' }, then: { events: { inject: 'Stop', account: 'Stop' } } }, { when: { host: 'claude', model: 'weak' }, then: { armThreshold: 100, hardThreshold: 5 } }] } }));
  // ...
  const badHost = validateTopologyExtended(fullTopo({ staleness: { enabled: false, override: [{ when: { host: 'cluade' }, then: { armThreshold: -5 } }] } }));
  // ...
  const goodModel = validateTopologyExtended(fullTopo({ staleness: { enabled: false, override: [{ when: { host: 'claude' }, then: { events: { inject: 'Stop', account: 'Stop' } } }, { when: { host: 'claude', model: 'claude-haiku-4-5' }, then: { enabled: true } }] } }));
```

测试 6/7 的 override fixture（`{ when: { host: 'pi' } }` 无载荷、`{ stallTicks: 3 }` 缺 when、`nudge: { enabled, stallTicks }` 无 override）**保持不变**（无载荷或本就无 override）。测试 10 断言 `inj.staleness.override.length` **保持 3**（base 仍 3 条）。

- [ ] **Step 2: 跑测试确认失败**

Run: `X_KB_DIR= node tests/injection-policy.test.mjs`
Expected: FAIL —— 测试 2/4（claude 投影）`thresholds.volumeUnit` 期望 `bytes` 实得 `turns`（解析器仍读平铺 `...fields`，`then` 被当普通字段深合并进 baseline，`volumeUnit` 未生效）；测试 8 `bad1` R1 不再命中（读 `o.enabled` 但值已进 `then`）。

- [ ] **Step 3: 改解析器合并循环读 `then`**

`cli/lib/kb-injection-policy.mjs` 的 `resolveKindConfig`，当前 L64-69：

```js
  let eff = baseline;
  for (const { o } of hits) {
    const { when, ...fields } = o;
    eff = deepMerge(eff, fields);
  }
  return eff;
```

改为：

```js
  let eff = baseline;
  for (const { o } of hits) {
    eff = deepMerge(eff, o?.then ?? {});
  }
  return eff;
```

- [ ] **Step 4: 改 R1 交叉校验读 `then.enabled`**

同文件 L164：

```js
      if ((!cap || cap.supported !== true) && o?.enabled === true) {
```

改为：

```js
      if ((!cap || cap.supported !== true) && o?.then?.enabled === true) {
```

- [ ] **Step 5: 加 schema 对 `then` 的类型校验**

`cli/lib/kb-topology.mjs` 的 override 条目校验（当前 L290-292 的 when 检查之后）追加：

```js
            if (!o.when || typeof o.when !== 'object' || Array.isArray(o.when)) {
              errors.push(`cli.hook.injection.${k}.override 条目缺少 when 对象`);
            }
            if ('then' in o && (!o.then || typeof o.then !== 'object' || Array.isArray(o.then))) {
              errors.push(`cli.hook.injection.${k}.override 条目的 then 必须是对象`);
            }
```

- [ ] **Step 6: 迁移 base.yaml 的 3 条 staleness override**

`.kb-topology.base.yaml` 当前 L94-104：

```yaml
        override:
          - when: { host: claude }          # Claude 冻结现状：按字节
            volumeUnit: bytes
            armThreshold: 8192
            hardThreshold: 24576
            events: { inject: Stop, account: Stop }
          - when: { host: claude, model: claude-haiku-4-5 }  # 弱模型：开路由再同步
            enabled: true
          - when: { host: pi }              # Pi 默认开、跨两事件
            enabled: true
            events: { inject: context, account: agent_end }
```

改为：

```yaml
        override:
          - when: { host: claude }          # Claude 冻结现状：按字节
            then:
              volumeUnit: bytes
              armThreshold: 8192
              hardThreshold: 24576
              events: { inject: Stop, account: Stop }
          - when: { host: claude, model: claude-haiku-4-5 }  # 弱模型：开路由再同步
            then:
              enabled: true
          - when: { host: pi }              # Pi 默认开、跨两事件
            then:
              enabled: true
              events: { inject: context, account: agent_end }
```

- [ ] **Step 7: 跑测试确认全绿**

Run: `X_KB_DIR= node tests/injection-policy.test.mjs`
Expected: PASS —— 末行 `11 passed, 0 failed`。

- [ ] **Step 8: 跑聚合校验确认无回归**

Run: `X_KB_DIR= pnpm run check`
Expected: 退出码 0。（若 `test:topology` 报「2 失败」而你未碰 topology.mjs，确认是否漏了 `X_KB_DIR=` 前缀后复跑。）

- [ ] **Step 9: 确认零 adapter 改动并提交**

Run: `git diff --stat`（确认改动仅限 `cli/lib/kb-injection-policy.mjs`、`cli/lib/kb-topology.mjs`、`.kb-topology.base.yaml`、`tests/injection-policy.test.mjs`，无 `extension/`）

```bash
git add cli/lib/kb-injection-policy.mjs cli/lib/kb-topology.mjs .kb-topology.base.yaml tests/injection-policy.test.mjs
git commit -m "refactor(injection): override 条目收敛为 {when, then} 形态"
```

（提交信息不加 Co-authored-by 或任何 trailer。）

---

## Task 2: P2 —— extends 里 override 按 `when` 键合并

**Files:**
- Modify: `cli/lib/kb-topology-extends.mjs`（`mergeCli` L187-191 换用 `mergeHook`；新增 `whenKey`/`mergeInjectionOverrides`/`mergeHook`）
- Test: `tests/topology-extends.test.mjs`（新增 by-when 合并断言）

**背景：** 当前 `mergeCli` 用 `deepMergePlain(base.hook, derived.hook)` 整体深合并，`override` 数组被**整列表替换**——消费方运行时文件写一条 override 会丢掉 base 的其余 when。本 Task 让 `override` 按 when 键合并，对齐 `mergeScenarios`（同 id 整项替换）。

**共享引用陷阱（实现必须规避）：** `deepMergePlain(x, undefined)` 直接**返回 x 的引用**。若某 kind 只在一侧声明，`merged.injection[kind]` 可能与输入 base/derived 同引用；直接 `merged.injection[kind].override = ...` 会**就地改写输入**。故 `mergeHook` 必须先浅拷贝 `injection` map 与被改的 kind 对象再赋值（见下方实现）。测试含「base 未被污染」断言兜底。

- [ ] **Step 1: 写失败测试 —— by-when 合并三条断言**

`tests/topology-extends.test.mjs` 末尾（`console.log` 计数行之前）插入。先确认该文件顶部已 `import { mergeTopology } from '../cli/lib/kb-topology-extends.mjs';`（若无则加）：

```js
// override 按 when 键合并：同 when 整项替换、新 when 追加、base 独有保留、base 不被污染
try {
  const mkTopo = (staleness) => ({ version: 2, skills: {}, cli: { router: 'kb-routing', nodes: {}, scenarios: [], hook: { injection: { staleness } } } });
  const base = mkTopo({ enabled: false, override: [
    { when: { host: 'claude' }, then: { volumeUnit: 'bytes' } },
    { when: { host: 'claude', model: 'claude-haiku-4-5' }, then: { enabled: true } },
    { when: { host: 'pi' }, then: { enabled: true } },
  ] });
  const derived = mkTopo({ override: [ { when: { host: 'pi' }, then: { armThreshold: 10 } } ] });
  const { data, errors } = mergeTopology(base, derived);
  assert.deepEqual(errors, []);
  const ov = data.cli.hook.injection.staleness.override;
  assert.equal(ov.length, 3, '同 when 替换、其余存活 → 仍三条');
  assert.deepEqual(ov[0].when, { host: 'claude' }, 'claude 存活原位');
  assert.deepEqual(ov[2], { when: { host: 'pi' }, then: { armThreshold: 10 } }, 'pi 整条被派生替换');
  assert.equal(base.cli.hook.injection.staleness.override.length, 3, 'base 未被就地改写');
  assert.deepEqual(base.cli.hook.injection.staleness.override[2], { when: { host: 'pi' }, then: { enabled: true } }, 'base pi 条未被篡改');

  // 新 when 追加末尾
  const d2 = mkTopo({ override: [ { when: { host: 'kimi' }, then: { enabled: false } } ] });
  const ov2 = mergeTopology(base, d2).data.cli.hook.injection.staleness.override;
  assert.equal(ov2.length, 4, '新 when 追加末尾');
  assert.deepEqual(ov2[3].when, { host: 'kimi' });
  ok('extends：override 按 when 键合并（替换/追加/base 不污染）');
} catch (e) { bad('override by-when 合并', e); }
```

> 注：`tests/topology-extends.test.mjs` 的 `ok`/`bad`/`pass`/`fail` 计数惯例与断言风格照抄该文件既有测试；若其收尾计数变量名不同，按文件实际命名对齐。

- [ ] **Step 2: 跑测试确认失败**

Run: `X_KB_DIR= node tests/topology-extends.test.mjs`
Expected: FAIL —— `ov.length` 期望 3 实得 1（`deepMergePlain` 整列表替换，只剩派生那条 pi）。

- [ ] **Step 3: 加三个合并函数**

`cli/lib/kb-topology-extends.mjs`，在 `mergeCli` 函数**之前**（紧接 `mergeScenarios` 之后）插入：

```js
/** 规范化 when 指纹为合并键：维序固定、省略维即 '*'（与 overrides「省略=*」自洽）。 */
function whenKey(when = {}) {
  return ['host', 'model', 'situation'].map((d) => when?.[d] ?? '*').join('|');
}

/** injection.<kind>.override 按 when 键合并：同 when 整项替换（原位）、新 when 追加、base 独有保留。 */
function mergeInjectionOverrides(base = [], derived = []) {
  const out = [...base];
  const idx = new Map(base.map((o, i) => [whenKey(o?.when), i]));
  for (const d of derived) {
    const k = whenKey(d?.when);
    if (idx.has(k)) out[idx.get(k)] = d;
    else { idx.set(k, out.length); out.push(d); }
  }
  return out;
}

/**
 * cli.hook 结构感知合并：先通用深合并（policyVersion/各 kind 基线标量等），
 * 再把 injection.<kind>.override 数组改用按-when 键合并（覆盖 deepMergePlain 的整列表替换）。
 * 浅拷贝 injection map 与被改 kind 对象，避免就地改写输入（deepMergePlain 对单侧键返回原引用）。
 */
function mergeHook(base, derived) {
  if (derived === undefined) return base;
  if (base === undefined) return derived;
  const merged = deepMergePlain(base, derived);
  const bInj = base.injection, dInj = derived.injection;
  if (bInj || dInj) {
    const injOut = { ...merged.injection };
    for (const kind of Object.keys(injOut)) {
      const bOv = bInj?.[kind]?.override, dOv = dInj?.[kind]?.override;
      if (Array.isArray(bOv) || Array.isArray(dOv)) {
        injOut[kind] = { ...injOut[kind], override: mergeInjectionOverrides(bOv ?? [], dOv ?? []) };
      }
    }
    merged.injection = injOut;
  }
  return merged;
}
```

- [ ] **Step 4: `mergeCli` 换用 `mergeHook`**

同文件 `mergeCli` 内，当前 L187-191：

```js
  // cli.hook（注入策略等 hook 域配置）经 extends 存活：深合并子段（injection 块含 kind/override/policyVersion）；
  // 两侧皆无则省略该键（保持既有 deepEqual 断言不被平白加键破坏）。数组（如 override 列表）整体替换。
  if (base.hook !== undefined || derived.hook !== undefined) {
    merged.hook = deepMergePlain(base.hook, derived.hook);
  }
```

改为：

```js
  // cli.hook（注入策略等 hook 域配置）经 extends 存活：结构感知合并——
  // injection.<kind>.override 数组按 when 键合并（同 when 整项替换、新 when 追加、base 独有保留，
  // 对齐 mergeScenarios），其余子段深合并；两侧皆无则省略该键。
  if (base.hook !== undefined || derived.hook !== undefined) {
    merged.hook = mergeHook(base.hook, derived.hook);
  }
```

- [ ] **Step 5: 跑测试确认全绿**

Run: `X_KB_DIR= node tests/topology-extends.test.mjs && X_KB_DIR= node tests/injection-policy.test.mjs`
Expected: 两个测试均 PASS（injection-policy 测试 7「cli.hook 深合并存活」仍绿——非 override 子段仍走深合并）。

- [ ] **Step 6: 聚合校验 + 提交**

Run: `X_KB_DIR= pnpm run check`（退出码 0）；`git diff --stat`（仅 `cli/lib/kb-topology-extends.mjs`、`tests/topology-extends.test.mjs`，无 `extension/`）

```bash
git add cli/lib/kb-topology-extends.mjs tests/topology-extends.test.mjs
git commit -m "feat(injection): override 列表经 extends 按 when 键合并（补齐 deepMergePlain 整替缺口）"
```

---

## Task 3: P3 —— `injection-policy --explain` 只读解析轨迹

**Files:**
- Modify: `cli/lib/kb-injection-policy.mjs`（新增 `resolveKindConfigTraced` 导出；`resolveKindConfig` 改为委托它）
- Modify: `cli/commands/kb-injection-policy.mjs`（解析 `--explain`、渲染轨迹）
- Test: `tests/injection-policy.test.mjs`（`--explain` 文本断言）

- [ ] **Step 1: 写失败测试 —— `--explain` 文本轨迹**

`tests/injection-policy.test.mjs`，在测试 9（`runInjectionCli`）之后插入（复用已定义的 `runInjectionCli`）：

```js
// CLI --explain：文本轨迹含 baseline / 命中 override / effective mode
try {
  const res = runInjectionCli(['injection-policy', '--adapter', 'claude', '--model', 'claude-haiku-4-5', '--explain']);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /staleness/);
  assert.match(res.stdout, /baseline/);
  assert.match(res.stdout, /when\{host:claude\}/);                         // 命中的 host 维 override
  assert.match(res.stdout, /when\{host:claude,model:claude-haiku-4-5\}/);  // model 维 override
  assert.match(res.stdout, /mode=EMIT/);                                   // haiku enabled:true → emit
  ok('CLI injection-policy --explain：解析轨迹');
} catch (e) { bad('CLI --explain', e); }
```

- [ ] **Step 2: 跑测试确认失败**

Run: `X_KB_DIR= node tests/injection-policy.test.mjs`
Expected: FAIL —— `--explain` 未实现，走默认文本渲染，`res.stdout` 无 `baseline` / `when{...}` 字样，`assert.match` 抛错。

- [ ] **Step 3: 抽出 `resolveKindConfigTraced`（DRY，`resolveKindConfig` 委托它）**

`cli/lib/kb-injection-policy.mjs`，把 `resolveKindConfig` 整个函数（当前 `export function resolveKindConfig(...) { ... return eff; }`）替换为：

```js
/**
 * 带轨迹的 kind 投影：返回 baseline（不含 override）、命中的 override（按 specificity 升序、含 when/spec/then）、
 * 及深合并后的 eff。供 --explain 渲染与 resolveKindConfig 复用。
 */
export function resolveKindConfigTraced(kindCfg = {}, target = {}) {
  const { override, ...baseline } = kindCfg ?? {};
  const hits = [];
  (Array.isArray(override) ? override : []).forEach((o, i) => {
    const spec = matchSpecificity(o?.when, target);
    if (spec >= 0) hits.push({ when: o?.when ?? {}, spec, then: o?.then ?? {}, i });
  });
  hits.sort((a, b) => (a.spec - b.spec) || (a.i - b.i));
  let eff = baseline;
  for (const h of hits) eff = deepMerge(eff, h.then);
  return { baseline, hits, eff };
}

/** 某 kind 的有效字段（不含 override）——resolveKindConfigTraced 的 eff 投影。 */
export function resolveKindConfig(kindCfg = {}, target = {}) {
  return resolveKindConfigTraced(kindCfg, target).eff;
}
```

（`resolveInjectionPolicy` 无需改——它已调用 `resolveKindConfig`。）

- [ ] **Step 4: 命令渲染 `--explain`**

`cli/commands/kb-injection-policy.mjs`：

顶部 import 补充 `resolveKindConfigTraced` 与 `getInjectionConfig`、`INJECTION_KINDS`：

```js
import { resolveInjectionPolicy, resolveKindConfigTraced, getInjectionConfig } from '../lib/kb-injection-policy.mjs';
import { INJECTION_CAPABILITY, INJECTION_HOSTS, INJECTION_KINDS } from '../../extension/core/injection-capability.mjs';
```

在 `runInjectionPolicyCli` 里解析 `--explain`（放在 `const situation = getOpt(...)` 之后）：

```js
  const wantExplain = args.includes('--explain');
```

在算出 `policy`（`const policy = resolveInjectionPolicy(...)`）之后、`const result = {...}` 之前插入 explain 分支：

```js
  if (wantExplain && !wantJson) {
    const cfg = getInjectionConfig(loaded.data);
    const target = { host, model, situation };
    console.log(`adapter: ${host}  model: ${model ?? '*'}  situation: ${situation ?? '*'}  policyVersion: ${policy.policyVersion ?? '—'}`);
    for (const kind of INJECTION_KINDS) {
      const k = policy.kinds[kind];
      const { baseline, hits } = resolveKindConfigTraced(cfg[kind], target);
      console.log(`\n${kind}  (${k.supported ? 'supported ✓' : 'unsupported ✗'})`);
      console.log(`  baseline           ${JSON.stringify(baseline)}`);
      for (const h of hits) {
        const dims = ['host', 'model', 'situation']
          .filter((d) => h.when?.[d] !== undefined && h.when[d] !== '*')
          .map((d) => `${d}:${h.when[d]}`).join(',');
        console.log(`  ← when{${dims}} [spec ${h.spec}]  ${JSON.stringify(h.then)}`);
      }
      const effStr = kind === 'staleness' ? JSON.stringify(k.thresholds)
        : kind === 'nudge' ? `scope=${k.scope} stallTicks=${k.stallTicks}`
        : (k.events ? JSON.stringify(k.events) : '');
      console.log(`  = effective        mode=${k.mode.toUpperCase()}  ${effStr}`);
    }
    return 0;
  }
```

- [ ] **Step 5: 跑测试确认全绿**

Run: `X_KB_DIR= node tests/injection-policy.test.mjs`
Expected: PASS —— `12 passed, 0 failed`（新增 `--explain` 用例）。

- [ ] **Step 6: 人眼核对 --explain 输出（非阻断，确认可读性）**

Run: `X_KB_DIR= node cli/kb-cli.mjs injection-policy --adapter claude --model claude-haiku-4-5 --explain`（在带 base 拓扑的目录下，或临时 `extends` base）
Expected: staleness 段列出 `baseline` + 两条命中 override（`when{host:claude}` spec 1、`when{host:claude,model:claude-haiku-4-5}` spec 2）+ `= effective mode=EMIT`。

- [ ] **Step 7: 聚合校验 + 提交**

Run: `X_KB_DIR= pnpm run check`（退出码 0）；`git diff --stat`（仅 `cli/lib/kb-injection-policy.mjs`、`cli/commands/kb-injection-policy.mjs`、`tests/injection-policy.test.mjs`，无 `extension/claude|pi|kimi`）

```bash
git add cli/lib/kb-injection-policy.mjs cli/commands/kb-injection-policy.mjs tests/injection-policy.test.mjs
git commit -m "feat(injection): injection-policy --explain 打印解析轨迹（baseline→override→effective）"
```

---

## Task 4: 文档 reconcile（纯文档，不走 TDD）

> 依 `AGENTS.ai.md`「TDD 适用边界」：本 Task 只改 Markdown 正文，**不造文档契约测试**。按「证据核验 → 写作 → 链接检查」验收。

**Files:**
- Modify: `docs/design/2026-07-20-overrides-target-selector.md`（§九/§十 schema 形状）
- Modify: `docs/design/2026-07-20-injection-policy-topologization-design.md`（§三「合并语义」+ §十二 落差表）
- Modify: `docs/architecture/config-meta-programming.md`（§继承 硬编码清单补 override；§覆盖 表 `override[*].<key>`）
- Modify: `.kb-topology.base.yaml`（顶部注释若举 override 平铺例则同步）

- [ ] **Step 1: overrides 标准 §九/§十 —— 形态改 `{when, then}`**

`docs/design/2026-07-20-overrides-target-selector.md`：§十 三段 YAML 示例把平铺的 `when:{…}` + 平级 `enabled`/`disable` 改为 `when:{…}` + `then:{…}`（`disable` 亦入 `then`，如 `then: { disable: true }`）；§九 表格「override 改自己的什么」一列措辞点明载荷落 `then`。

- [ ] **Step 2: 注入设计 §三 + §十二 —— 补 override 列表合并策略**

`docs/design/2026-07-20-injection-policy-topologization-design.md`：§三「合并语义」段补一句「override 列表经 extends 按 `when` 键合并（同 when 整项替换、新 when 追加、base 独有保留），条目形态 `{when, then}`」；§十二 v1 落差表加一行记「override 平铺→`{when, then}` + 列表整替→按-when 键合并」的后续修订，指向本 plan 与 `docs/design/2026-07-20-override-when-then-merge.md`。

- [ ] **Step 3: config-meta-programming §继承/§覆盖 —— 补 override 合并行 + then 形态**

`docs/architecture/config-meta-programming.md`：
- §继承「各段按字段硬编码」列表末尾加一项：`- cli.hook.injection.<kind>.override 按 when 键合并（同 when 整项替换、新 when 追加、base 独有保留）。`
- §覆盖 表 `override[*].<key>` 一行改为 `override[].then.<key>`（被覆盖字段收进 `then`）。

- [ ] **Step 4: 链接与一致性检查**

Run: `rg -n "override" docs/design/2026-07-20-override-when-then-merge.md docs/design/2026-07-20-overrides-target-selector.md docs/architecture/config-meta-programming.md`（确认三处形态一致、无残留平铺示例与设计冲突）
Expected: 四份文档对 override 形态（`{when, then}`）与合并语义（按-when 键合并）描述一致。

- [ ] **Step 5: 提交**

```bash
git add docs/design/2026-07-20-overrides-target-selector.md docs/design/2026-07-20-injection-policy-topologization-design.md docs/architecture/config-meta-programming.md .kb-topology.base.yaml
git commit -m "docs(injection): 对齐 override {when, then} 形态与按-when 合并语义"
```

---

## Self-Review

- **Spec 覆盖**：P1（Task 1：resolver/R1/schema/base.yaml/fixtures）✓；P2（Task 2：mergeHook/mergeInjectionOverrides/whenKey + 测试）✓；P3（Task 3：resolveKindConfigTraced + --explain + 测试）✓；文档 reconcile（Task 4，对齐设计 §八 清单）✓。非目标（零 adapter 运行时）由每 Task Step 的 `git diff --stat` 守。
- **类型一致**：`resolveKindConfigTraced` 返回 `{ baseline, hits, eff }`，`hits[]` 元素 `{ when, spec, then, i }`——Task 3 命令渲染与测试断言字段一致；`whenKey`/`mergeInjectionOverrides`/`mergeHook` 签名在 Task 2 定义、仅 Task 2 内部使用，无跨 Task 漂移。
- **Placeholder 扫描**：无 TBD/TODO；除 Task 4（纯文档按 AGENTS.ai 免 TDD）外每步给了确定命令与预期。唯一未给逐字 old/new 的是 `tests/topology-extends.test.mjs` 的收尾计数变量名（该文件既有惯例，实现时照抄）与 Task 4 文档段落（散文对齐，非代码）。
- **风险**：Task 2 共享引用陷阱已在实现与测试（base 不污染断言）双重设防；`X_KB_DIR=` 假红已在每个跑测步显式叮嘱。

## 血缘

- 设计真相源：`docs/design/2026-07-20-override-when-then-merge.md`
- 通用标准：`docs/design/2026-07-20-overrides-target-selector.md`
- 首个消费者设计：`docs/design/2026-07-20-injection-policy-topologization-design.md`
- 元编程目录：`docs/architecture/config-meta-programming.md`
- 已并入的 CLI 基建切片计划：`docs/plans/2026-07-20-injection-policy-cli-infra.md`
