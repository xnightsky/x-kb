# x-kb `--format` 输出形态轴 + `tag` 边界包裹 — 设计

- 日期：2026-07-13
- 分支：`worktree-format-tag`
- 状态：待用户过审（brainstorming → spec review gate）

## 1. 背景与问题

x-kb 的返回今天是**三种在带内混杂的形状**：JSON 信封（hook 载荷、各 `--json`）、纯文本菜单（`事实：…`、TSV）、以及作为「声音」的 `**[kb-*]**` 粗体括号标记。没有任何 XML/边界层。

当消费方（尤其接收注入的 Claude）在做一个大任务（如 Lego 流云上游接入 / 发布准入端到端联调）时，x-kb 的注入/steer 文本和用户内容、任务上下文糊在一起，**边界不清**——模型难以把「这是 x-kb 的编排指令」从正事里切出来。

而且这个在带内标记已经有**实证的脆弱性**：`extension/claude/kb-debt-hook.mjs` 带一个 `stripMarkers` 步骤 + 头部注释记录「~81 处文档里的字面 `**[kb-*]**` 曾导致 debt 假归零」。这是同一个标记既当人读标签、又当机器信号、二者相撞。

**目标**：给 x-kb 的「get/披露」类返回加一个专有边界 tag，让消费模型能干净切出 x-kb 的输出；顺带让 hook 能可靠找回、计数自己上一次的注入，退掉 `stripMarkers` 这类脆弱匹配。

## 2. 已定决策（四个分叉，均由用户拍板）

1. **机制** = 给 get 类操作加 `--format` 参数。当前视为 `raw`，新增一个英文 tag 块形态，之后再把默认值切过去。
2. **形态轴共处** = **一步到位统一**：`--format raw|json|tag` 成为唯一输出形态选择器；`--json` 即刻降为 `--format json` 的别名；`--print`/`--status` 保持为正交的「内容/模式」修饰符。代价（同批更新 hook、文档、测试）已接受。
3. **tag 形状** = **薄包裹 + 属性**：单个 root tag `<x-kb …>`，带机器元数据属性，body 逐字不变。不做语义内层 tag（那是 `--format json` 的活，会把 schema 负担请回来）。
4. **默认切换** = 分阶段（用户原话「先 raw 默认，后切默认」），非一步。见 §6。

> 注意两个「一步 vs 分阶段」是不同的东西：**形态轴统一是一步**（`--json` 立即变别名）；**默认输出格式 raw→tag 是分阶段**。二者不冲突。

## 3. `--format` 轴设计

### 3.1 解析（集中在 dispatcher）

今天 `--json` 在 `cli/kb-cli.mjs:28-29` 集中解析、strip 后作为 `wantJson` 透传给各命令。`--format` 精确落在同一处：

```js
// kb-cli.mjs
const DEFAULT_FORMAT = 'raw';               // §6 阶段三时改这一行为 'tag'
const format = parseFormat(rest);           // 'raw' | 'json' | 'tag'
const filteredRest = rest.filter((a) => a !== '--json' && a !== '--format' && !a.startsWith('--format='));
```

`parseFormat(argv)` 规则：
- 默认 `DEFAULT_FORMAT`。
- `--json` → `'json'`（**别名**）。
- `--format <v>` 或 `--format=<v>`，`v ∈ {raw,json,tag}`，否则报错退出非 0。
- `--json` 与 `--format` **同时出现** → 冲突报错（避免歧义）。

各命令签名把 `{ wantJson }` 换成 `{ format }`；命令体首行 `const wantJson = format === 'json'` 保住现有 JSON 分支，再加一个 `tag` 分支。改动小而齐。

### 3.2 兼容锁

- `--format raw` 的输出必须与今天默认输出 **逐字节相同**（回归锁）。
- `--format json` 的输出必须与今天 `--json` **逐字节相同**。
- `--json` 作为别名永久保留（不废弃，只是语义 = `--format json`）。

## 4. `tag` 形态规格

### 4.1 包裹结构

薄包裹：root tag 承载机器元数据属性，body 是**原 raw 文本逐字不动**。

```
<x-kb cmd="scenario" id="tech-selection" kind="steer" v="1">
**[kb-routing]** 场景「tech-selection」编排链如下，请逐跳执行：
  1. kb-websearch  [prompt · 披露]
请打印以上链节并继续。
</x-kb>
```

- hook / 消费方**不用 regex 那堆 CJK body** 就能从属性拿到 `cmd/id/kind`。
- body 内可能仍含 `**[kb-*]**`，但现在它在一个**机器可找的边界内**——债务记账匹配 `<x-kb>` 边界，而非数标记。

### 4.2 属性

| 属性 | 含义 | 何时出现 |
|---|---|---|
| `cmd` | 产出该块的 CLI 动词（`scenario`/`scenarios`/`chains`/`skills`） | 总是 |
| `id`  | 主体 id（scenario id / skills topic），无主体时省略 | 有主体时 |
| `kind`| 该块性质，见 §4.3 词表 | 总是 |
| `v`   | tag schema 版本，当前 `"1"`（未来演进留口） | 总是 |

属性保持最小且稳定。`<x-kb>` 标签名 = 公开契约，抗撞（不用 `<kb>`/`<context>` 这类易撞名）；演进走 `v`。

### 4.3 `kind` 词表 + 各 verb 映射

| verb | 修饰符 | `cmd` | `id` | `kind` |
|---|---|---|---|---|
| `scenarios` | — | `scenarios` | — | `menu` |
| `scenario <id>` | — | `scenario` | `<id>` | `disclose` |
| `scenario <id>` | `--print` | `scenario` | `<id>` | `steer` |
| `chains` | — | `chains` | — | `catalog` |
| `chains` | `--status` | `chains` | — | `status` |
| `skills list` | — | `skills` | — | `menu` |
| `skills get <topic>` | — | `skills` | `<topic>` | `disclose` |

### 4.4 实现形状

引入一个小共享 helper：

```js
// cli/lib/kb-format.mjs（新）
export function wrapTag({ cmd, id, kind, body, v = '1' }) {
  const attrs = [`cmd="${cmd}"`, id ? `id="${id}"` : null, `kind="${kind}"`, `v="${v}"`]
    .filter(Boolean).join(' ');
  return `<x-kb ${attrs}>\n${body}\n</x-kb>`;
}
```

各命令的 raw 分支从「逐行 `console.log`」改为「累积 `body` 字符串」，末尾 `console.log(format === 'tag' ? wrapTag({...}) : body)`。`chains` 已是 `renderHuman(...) → out.join('\n')`，天然就位；`scenarios`/`scenario`/`skills` 做轻量「先攒后吐」重构。

## 5. 作用范围（哪些 verb 拿 `--format`）

**tag 作用域 = 4 个披露/get 动词**：`scenarios`、`scenario`、`chains`、`skills`（`list`/`get`）。三值 `raw|json|tag` 全支持，默认（阶段一）`raw`。

**范围外**：
- `attention` — 机器 hook 决策通道，本就只吐 JSON；其唯一合法形态是 `json`（不变），`raw`/`tag` 不适用（它不是披露）。
- `validate` — 校验器；保留 `--json`（= `--format json`），不做 `tag`（非披露，低价值）。
- `flow` / `chain` / `node`（config add/edit/rm）/ `run-node` / `enable` / `disable` — 动作/变更/驱动，非披露，不在 tag 范围。

因 `--format` 集中解析，非披露 verb 也会收到它：它们只接受 `raw`/`json`，对 `--format tag` **显式报错**（`该命令不支持 tag 形态`），而非静默忽略——避免消费方误以为拿到了带边界的输出。

## 6. 迁移与分阶段

**阶段一（已交付）**：加 `--format raw|json|tag`；`--json`→别名；默认 `raw`（**零行为变化**）；为 4 个披露动词实现 `tag`。含 §3.2 兼容锁测试。

**阶段二（已交付）——给 hook 注入套 `<x-kb>` 归属边界。**
> 前提更正：原以为阶段二要「退 `stripMarkers` 修 81 处假归零碰撞 bug」。实读代码后确认**那个 bug 早已根治**——CC hook 同步信号已是 `.sync` 文件 mtime 制（`detectSyncMarker`）、不扫 transcript 文本；pi 侧是 role-scoped（只扫 assistant message 的 `**[kb-*]**`、不扫 toolResult 文件内容，`debt-pi.test.mjs` 守之）。所以阶段二**不碰计数**，真正做的是**归属边界**：
- CC hook（`kb-debt-hook.mjs` + `kb-hook-events.mjs`）三处模型面注入各套一层 `<x-kb cmd="hook" kind="menu|staleness|nudge">`。
- pi（`pi/index.mjs`）的 `context` 注入套 `<system-reminder><x-kb cmd="pi" kind="staleness">…</x-kb></system-reminder>`。
- 共享 `wrapTag` 落 `extension/core/kb-tag.mjs`（打包时 extension 不带 `cli/`，无法 import，故留一份副本，格式以 `cli/lib/kb-format.mjs` 为准）。
- 内嵌 `chains --status` digest 改回 **raw**（其 `**[kb-*]**` 由外层 `<x-kb>` 圈住）；残留的 `stripMarkers` **删除**（本就不参与计数）。
- 单层包裹、不嵌套；先 clip body 再包 tag，保闭合 tag 不被截。
- 已知边：极端情形 staleness+nudge 双段各近 9000 时，外层 `clip(parts.join, 9000)` 可能截断第二段的闭合 tag——现实体量（菜单/digest 均 <1KB）几乎不可能触发；单段已 clip-before-wrap 保完整（提炼自已归档的阶段二计划自审段）。

**阶段三（切全局默认）——作废。**
> 本意是「AI 操作时默认 tag、人不用改」。但**全局把 `DEFAULT_FORMAT` 翻成 `tag` 会连人手敲 CLI 也一起 tag**，违背原意；且「按 `CLAUDE_CODE` 自动探测」会打断在 Claude Code 里跑的 `pnpm run check`（`raw` 回归锁当场翻车）。结论：**人类默认永远 `raw`，不加 env、不搞探测**；「AI 面默认 tag」由 hook 一层**显式**表达（阶段二已落）——覆盖面就到 hook，agent 在 Bash 直跑 x-kb 想要 tag 自己加 `--format tag`。`DEFAULT_FORMAT` 保持 `raw` 不动。

## 7. 非目标（tag 不解决什么 —— 重要）

- **不**让 `chains` 那堆空格分隔的 ragged 列变可解析。`<x-kb>` 包住 ragged 列，列还是 ragged。想要里面可解析 = `--format json`（同轴另一值）。**tag = 边界，≠ 可解析。**
- **不**重构披露的 prompt body（YAML + 散文 + fenced + ①②③）。
- `raw` 显式声明为 **「人眼看、无兼容承诺」**：这样以后还能悄悄清理 ragged 列，不算破坏契约。（`json`/`tag` 才是有契约的机器面。）

## 8. 测试

- `parseFormat` 单测：默认 `raw`、`--json` 别名、`--format <v>`、非法值报错、`--json`+`--format` 冲突报错。
- 每个披露 verb：
  - `--format raw` 与今日默认输出逐字节相同（回归锁）。
  - `--format json` 与今日 `--json` 逐字节相同。
  - `--format tag` 包裹正确、`cmd/id/kind/v` 属性正确、body == 对应 raw body。
- `wrapTag` 单测：有/无 `id`、属性顺序、转义边界。
- 阶段二：hook 边界检测/剥除的幂等与往返（注入回声不再被当新同步）。

## 9. 风险

- `<x-kb>` 标签名成公开契约——一旦 hook 与外部消费方按它匹配，改名即破坏；演进走 `v` 属性。
- `--format json` 必须与旧 `--json` 逐字节一致，否则打断既有管线（回归锁兜底）。
- 属性值若含 `"`/`<`/`>` 需转义（当前 cmd/id/kind 都是受控枚举/slug，风险低，但 `wrapTag` 应对 id 做最小转义防御）。
- 阶段二前若有人已把默认误切到 `tag`，会打断尚未适配的消费方——默认切换严格压在阶段三、且置于 hook 适配之后。
