---
title: override 条目形态与合并 —— {when, then} 收敛形 + 按-when 键合并（设计文档）
status: active（P1 {when, then} 形态、P2 按 when 键合并、P3 --explain 均已落地）
date: 2026-07-20
---

> 本文给 `override` 构件定两件事：**条目形态**从平铺 `{when, ...字段}` 收敛成 `{when, then}`（`when`=结构化选择器，`then`=载荷收敛键），
> 以及 **extends 合并语义**从「整列表替换」改成「按 `when` 键合并」（同 when 整条替换、新 when 追加、base 独有保留）。
> 附一个只读观测动词 `injection-policy --explain`。
> 三者都是 [`2026-07-20-overrides-target-selector.md`](2026-07-20-overrides-target-selector.md) 通用标准的细化，注入策略是首个落地点
> （[`2026-07-20-injection-policy-topologization-design.md`](2026-07-20-injection-policy-topologization-design.md)、已并入 main 的 CLI 基建切片
> `docs/plans/2026-07-20-injection-policy-cli-infra.md`）。**本文不含 adapter 运行时改动。**

**落地状态**：P1/P2/P3 均已实现——base 与测试 fixture 已采 `{when, then}` 形态；`mergeHook`/`mergeInjectionOverrides` 已进 `cli/lib/kb-topology-extends.mjs`；`--explain` 已进 `cli/commands/kb-injection-policy.mjs`。行为证据见 `tests/injection-policy.test.mjs` 与 `tests/topology-extends.test.mjs`。

## 一句话

已并入的注入 CLI 切片里，`override` 是**唯一一个经 extends 会丢 base 条目的拓扑数组**——`cli.hook` 走通用
`deepMergePlain`，数组整体替换，所以消费方运行时文件只要写一条 `override`，base 里其它 `when`（claude / pi / haiku）**全部消失**。
拓扑里其它每一种列表（`scenarios` / `flow.machines` / `skills.gates` / `entry_signals`）都有**定制的按键合并**保住 base。
本文把 `override` 拉回一致：**按 `when` 键合并**（对齐 `mergeScenarios` 的「同 id 整项替换」），并顺手把条目形态收敛成
`{when, then}` 让这个「键」和「载荷」各归其位。

## 二、三项变更（可分拆）

| # | 变更 | 性质 | 依赖 |
| --- | --- | --- | --- |
| **P1** | 条目形态 `{when, ...字段}` → `{when, then}` | DSL 收敛（人体工学 + 合并单元原子化） | 独立；是 P2 的**使能项**非前置 |
| **P2** | extends 里 `override` 按 `when` 键合并（非整列表替换） | **行为修复**（一致性缺口） | 可单独做（平铺形态也能按 when 合并） |
| **P3** | `injection-policy --explain` 打印解析轨迹 | 只读观测 | 独立 |

**P2 是真正的行为修复**，P1 是让 P2 边界变干净的形态收敛，P3 是可观测性。三者可独立落地，但 **P1 先行 → P2 的合并单元变成 `then` 一棵子树**，最干净。若只想修行为，P2 单做即可（在平铺形态上按 when 合并也成立）。

> **元编程视角**：[`docs/architecture/config-meta-programming.md`](../architecture/config-meta-programming.md) 把「配置本身如何被继承/启用/条件判定/覆盖」编成四个元关键字 `extends` / `enable` / `when` / `override`。本设计只动其中两个：**P1 重塑 `override` 构件的形态**（`override[*].<key>` → `override[].then.<key>`），**P2 给 `override` 补上它在 `extends`『各段按字段硬编码』合并清单里唯一缺失的那条策略**（该清单现列 `skills`/`nodes`/`machines`/`scenarios`，独缺 `override`——正因它至今落到通用整替）。换言之，本设计不是加新元关键字，是把 `override` 拉齐到目录里其它构件的成熟度。

---

## 三、P1：override 条目采 `{when, then}`

### 现状 vs 目标

```yaml
# 现状（平铺）：when 与载荷字段平级，resolver 靠 const { when, ...fields } = o 剥离
override:
  - when: { host: claude }
    volumeUnit: bytes
    armThreshold: 8192
    hardThreshold: 24576
    events: { inject: Stop, account: Stop }

# 目标（收敛）：when=结构化选择器，then=载荷收敛键
override:
  - when: { host: claude }
    then:
      volumeUnit: bytes
      armThreshold: 8192
      hardThreshold: 24576
      events: { inject: Stop, account: Stop }
```

### 为什么 `then` 是对的收敛键（回答「when 是不是同级 key 去收敛一堆配置」）

前面反复问的「收敛键」——答案是：**收敛键是 `then`，不是 `when`**。`when` 继续当**结构化选择器**（原生 YAML 校验各维、不降格成 `host=claude&model=X` 字符串键、不引入迷你语法），`then` 当**载荷收敛器**。两个平级 key 各管一件事，正是规则引擎（when→then）、Ansible `when:`、k8s admission 的通用惯例，自解释：「当 host=claude，则 volumeUnit=bytes」。

四条好处：

1. **选择器/载荷边界变硬**：`o.when` / `o.then` 显式两分，去掉 `const { when, ...fields } = o` 的 rest-spread 剥离。
2. **消除命名碰撞**：平铺形态下载荷永远不能出现叫 `when` 的字段（会被当选择器）；`then` 包一层后载荷命名空间干净。
3. **合并单元原子化**（对 P2 最关键）：`then` 是**具名子树**，「同 when 整条替换」= 换 `o.then` 整棵，边界一句话说清，不会误把 `when` 合进载荷。
4. **条目元数据可扩展**：未来加 `note` / `disabled` / `priority` 就是再加平级 key（`{when, then, note}`），不污染载荷。

### 为什么不用「map keyed by when」

把 `override` 从列表改成「以 when 字符串为键的 map」能白拿 `deepMergePlain` 的 per-key 合并，但 `override` 的身份是**复合选择器**（`host×model×situation`），塞进 YAML 标量键必须**字符串编码**（`host=claude&model=X`，`&` 撞 anchor 还得引号）→ 引入迷你语法、丢结构化校验、背离 overrides 标准。对照：`skills.<id>` / `cli.nodes.<id>` 之所以能 map-keyed，是因为它们身份是**标量 id**。**身份是标量 → map-keyed 香；身份是复合选择器 → 结构化列表 + 定制键合并香**（正是 `scenarios`/`machines` 的选择）。

### 触点（P1，全部收敛、`when` 不动）

| 文件:行 | 现状 | 改为 |
| --- | --- | --- |
| `cli/lib/kb-injection-policy.mjs:66-68` | `const { when, ...fields } = o; eff = deepMerge(eff, fields)` | `const fields = o.then ?? {}; eff = deepMerge(eff, fields)` |
| `cli/lib/kb-injection-policy.mjs:164` | `o?.enabled === true`（R1） | `o?.then?.enabled === true` |
| `cli/lib/kb-injection-policy.mjs:132-134` | 读 `o?.when?.host/model` | **不变**（`when` 仍在顶层） |
| `cli/lib/kb-topology.mjs:286-293` | 只校验 `o.when` 是对象 | 加：`then`（若在）须是对象；可选强制 `then` 必填 |
| `.kb-topology.base.yaml:94-112` | 平铺 override | 重写成 `{when, then}` |

---

## 四、P2：extends 里 override 按 `when` 键合并

### 现在的坑（worked example）

base（`.kb-topology.base.yaml`）staleness 有三条 override：`{host:claude}`、`{host:claude,model:haiku}`、`{host:pi}`。
消费方运行时文件想微调 pi 阈值，写：

```yaml
extends: ./.kb-topology.base.yaml
cli:
  hook:
    injection:
      staleness:
        override:
          - when: { host: pi }
            then: { armThreshold: 10 }
```

**现结果**：`mergeCli` 走 `merged.hook = deepMergePlain(base.hook, derived.hook)`（`kb-topology-extends.mjs:190`），`override` 是数组 → **整体替换**。base 的 claude / haiku 两条**静默消失**，只剩改过的 pi 一条。这是**拓扑里唯一**不保 base 的列表——对照：

| 列表 | 合并函数 | base 存活？ |
| --- | --- | --- |
| `scenarios` | `mergeScenarios`（同 id 整项替换、新 id 追加） | ✅ |
| `flow.machines` | `mergeKeyedList`（同 id upsert） | ✅ |
| `skills.gates` | `mergeSkillGates`（治理锁） | ✅ |
| `skills.*.entry_signals/sub_modes` | `dedupe`（去重追加） | ✅ |
| **`override`** | **`deepMergePlain` 整替** | ❌ **base 全丢** |

### 新语义：按 `when` 键合并（对齐 mergeScenarios）

```text
override 合并 = 以「规范化 when 指纹」为键：
  1. 同 when   → 派生条目整条替换 base 那条（在原位置，含 then 整棵）
  2. 新 when   → 追加末尾
  3. base 独有 → 保留
```

规范化 when 指纹（省略维即 `*`，维序固定，与 overrides §四「省略即 `*`」自洽）：

```js
const whenKey = (when = {}) =>
  ['host', 'model', 'situation'].map((d) => when?.[d] ?? '*').join('|');
// {host:claude} 与 {host:claude, model:'*', situation:'*'} → 同键（语义本就等价）
```

参考实现（**结构与 `mergeScenarios` 同构**——同键整项替换、新键追加）：

```js
function mergeInjectionOverrides(base = [], derived = []) {
  const out = [...base];
  const idx = new Map(base.map((o, i) => [whenKey(o.when), i]));
  for (const d of derived) {
    const k = whenKey(d.when);
    if (idx.has(k)) out[idx.get(k)] = d;              // 同 when 整条替换
    else { idx.set(k, out.length); out.push(d); }     // 新 when 追加
  }
  return out;
}
```

上例新结果：base 的 claude / haiku 保留，pi 那条被派生整条替换 → 三条都在。✅

### 同 when：整条替换 vs 深合并（决策）

用户倾向**整条替换**，采纳，理由：

- **匹配 `mergeScenarios`**（同 id 整项替换），拓扑内一致；
- 边界最简：「这个 when 的最具体声明整棵赢」。

代价（可接受）：想只改 claude 的一个阈值，得把 claude 那条 `then` 整棵重写（否则丢 `then` 内其它字段）——与 scenarios「改一条写全条」同款，且**远小于**现状「整列表全丢」。若未来实证「只改一字段」诉求强，可局部改成 `then` 深合并（`deepMerge(base.then, derived.then)`），两者都比整列表替换好；v1 取替换。

### 挂载点与边界迁移（**[冲突提示]**）

**冲突点**：当前 `cli.hook` 经 extends 是**通用自由深合并**（`deepMergePlain`，注释明说「供 cli.hook 等自由嵌套配置存活」，数组一律整替）。按-when 合并要求 `mergeCli` **对 injection 结构感知**——`cli.hook` 从「通用 blob」升级成「schema 感知合并结构」。

**影响范围**：`cli/lib/kb-topology-extends.mjs` 的 `mergeCli`（`:189-191`）——把 `merged.hook = deepMergePlain(base.hook, derived.hook)` 换成结构感知的 `mergeHook`：injection 的**标量/基线字段仍深合并**（policyVersion、各 kind 的 `armThreshold` 等），**只有 `injection.<kind>.override` 数组走 `mergeInjectionOverrides`**；`cli.hook` 下 injection 以外的自由配置继续 `deepMergePlain`。加对应 extends 合并测试。

**建议停点**：实现前定死「`cli.hook` 是否接受结构感知」。**推荐接受**——`mergeCli` 里 `scenarios`/`machines`/`nodes` 本就都是结构感知合并，injection override 加入同一范式是**收敛不是发散**；「通用 blob」当初是给 injection 之外的未知 hook 配置留的自由度，那部分保留 `deepMergePlain` 即可，两者不冲突。

**是否需先更新计划/文档**：本文即该设计；落地时需同步 reconcile 两份上游文档的「合并语义」措辞（见 §八）。

### 附带：post-merge 重复 when 校验

合并后若同一 kind 出现两条 `whenKey` 相同的 override（例如 base 与派生各写一条 `{host:claude}` 却因某 bug 未合并），属暗坑。`validate` 可加：同 kind 内 `whenKey` 去重，撞键报错（对应 overrides §六「同具体度且相交 → 歧义」的退化情形：完全同 when）。低优先，登记。

---

## 五、P3：`injection-policy --explain`（只读观测）

现状 `x-kb injection-policy --adapter <a> [--model] [--situation] [--json]` 只吐**结果**（每 kind 的有效策略）。`--explain` 加打印**解析轨迹**，让「为什么是这个值」一眼可见——对调 override、排查「写了不命中」极有用。

```
$ x-kb injection-policy --adapter claude --model claude-haiku-4-5 --explain

staleness  (supported ✓)
  baseline           enabled=false volumeUnit=turns arm=6 hard=15 cooldown=1
  ← when{host:claude}            [spec 1]  volumeUnit=bytes arm=8192 hard=24576 events{inject:Stop,account:Stop}
  ← when{host:claude,model:haiku}[spec 2]  enabled=true
  = effective        mode=EMIT volumeUnit=bytes arm=8192 hard=24576 events{inject:Stop,account:Stop}
                     （enabled=true × supported=true → emit）

nudge      (supported ✓)
  baseline           enabled=true stallTicks=2 scope=session events{check:Stop}
  （无命中 override）
  = effective        mode=EMIT stallTicks=2 scope=session
...
```

要点：命中的 override 按 **specificity 升序**列出（与 `resolveKindConfig` 的合并序一致：低具体度先、高具体度后覆盖），末行给 `enabled × supported → mode` 的三态推导。纯读投影，**不改解析逻辑**，只在 `runInjectionPolicyCli` 里加一条渲染分支（`resolveKindConfig` 需能顺带回吐命中轨迹，或 `--explain` 时重算一遍带轨迹的版本）。

---

## 六、非目标

- **不动 adapter 运行时**：与已并入的 CLI 切片同范围约束——adapter 仍走各自硬编码默认，本文只碰 CLI 侧（形态 / 合并 / 校验 / 投影渲染）。
- **不引入 situation 可检测性强校验**：沿用切片决策 D5，`situation` 结构上接受、参与合并、不强校验。
- **`--explain` 不改解析**：只读渲染，投影结果与不带 `--explain` 完全一致。
- **不做 map-keyed override 形态**（§三已论证复合身份不宜字符串键）。

## 七、验收判据

1. **P1**：base.yaml 与所有测试 fixture 的 override 改 `{when, then}`；`resolveKindConfig`/R1 读 `then`；`X_KB_DIR= pnpm run check` 全绿。
2. **P2**：新增 extends 合并测试——base 三条 override + 派生改一条 → 合并后仍三条（同 when 被替、其余存活）；`mergeInjectionOverrides` 与 `mergeScenarios` 行为对照断言。
3. **P3**：`injection-policy --explain` 快照测试（确定性文本），与 `--json` 结果字段一致性断言。
4. 全程零 adapter 运行时改动（`git diff` 复核 `extension/*/` 无变更，`extension/core/injection-capability.mjs` 常量不动）。

## 八、与既有文档的衔接（落地时 reconcile）

| 文档 | 现述 | 需改 |
| --- | --- | --- |
| `2026-07-20-overrides-target-selector.md` §九/§十 schema 形状 | 平铺 `{when, <字段>}`（示例 `when:{…}` + 平级 `enabled`/`disable`） | 收敛为 `{when, then}`；`disable` 亦入 `then`（`then:{disable:true}`）。标准是 draft，趁早吸收 |
| `2026-07-20-injection-policy-topologization-design.md` §三「合并语义」+ §十二 落差表 | 「基线深合并命中的 override」未提列表合并策略 | 补：override 列表按 when 键合并（同 when 整条替换）；`{when, then}` 形态 |
| `.kb-topology.base.yaml` 注释（`:79`） | 指向 overrides 标准 | 形态改后示例同步 |
| `docs/architecture/config-meta-programming.md` | §继承 硬编码清单**缺 `override`**；§override 表 `override[*].<key>` | ①§继承 补一行 `cli.hook.injection.<kind>.override` 按 when 键合并（同 when 整项替换，随 **P2**）②§override 表 `override[*].<key>`→`override[].then.<key>`（随 **P1**）。〔当下即错的两处（`when` 缺 `situation` 维、`override` 实现误述「浅层」实为深合并）已随本设计单独修正提交，不入 P1/P2 reconcile〕|

## 九、时机论证（为何趁现在）

注入块刚并入 main、**还没有外部消费者**照它写过运行时 `.kb-topology.yaml`。现在改：代价≈重写 base.yaml 的 override + 几处 resolver/schema + extends 合并测试。等它铺到真实拓扑后再改 `{when, then}`，得迁移所有下游手编配置。**要动形态，趁 P1/P2 一起、趁现在。**

## 血缘

- 通用标准（本文细化其形态与合并）：[`2026-07-20-overrides-target-selector.md`](2026-07-20-overrides-target-selector.md)
- 首个消费者（投影契约）：[`2026-07-20-injection-policy-topologization-design.md`](2026-07-20-injection-policy-topologization-design.md)
- 已并入的 CLI 基建切片（本文的改动对象）：`docs/plans/2026-07-20-injection-policy-cli-infra.md`（决策 D1–D5）
- 合并语义先例（同构参照）：`cli/lib/kb-topology-extends.mjs` `mergeScenarios` / `mergeKeyedList` / `mergeSkillGates`
- extends 继承总纲：`docs/design/2026-07-10-topology-extends-inheritance.md`
