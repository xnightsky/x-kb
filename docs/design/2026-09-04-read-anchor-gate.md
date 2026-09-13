---
title: read-anchor-gate —— pi 会话级已读记忆：compaction 锚点重注入 + 重复 read 去重（设计文档）
status: draft（仅设计 + 分期路线图，实现拆后续 plan；implementation: P1-done（readLog 采集 + 双 shadow，7a20dc1）；2026-09-06 P1.1 力度收敛：block → 软 stub，落点 tool_call → tool_result；2026-09-07 融合拦一次即放生：gated + retry-release）
date: 2026-09-04
---

> 数据地基：[`docs/report/2026-09-04-pi-md-reread-profile.md`](../report/2026-09-04-pi-md-reread-profile.md)（374 会话重放量化）。
> 注入语义真相源：[`docs/architecture/injection-contract.md`](../architecture/injection-contract.md)；配置驱动沿 [`2026-07-20-injection-policy-topologization-design.md`](2026-07-20-injection-policy-topologization-design.md) 的投影三态。
> 本文只定机制形状、判定语义、分期与验证点，**不含实现**。

## 一句话

给 pi extension 加一层**会话级已读记忆**：`readLog`（path → {mtimeMs, ts}）随现有 `appendEntry` 持久化；compaction 后注入「已读未变 / 读后有变更」指针清单（**readanchor**），重复全文 `read` 且文件未变时去重（**readGate**：stub 替换全文，不拒绝调用）。核心思想：「读过没有、文件变没变」由确定性机制回答，不靠模型回忆——因为重读的主因是失忆（53.6% 重读紧跟 compaction），不是误触发。

## 宿主范围决策：先落 pi，其他宿主留口不实现

1. **验证闭环只在 pi 成立**：replay 脚本、shadow 日志、前后对比的度量链路都长在 pi 会话 jsonl 上。
2. **pi 挂点最齐**：进程内 extension；`session_compact` 事件官方存在（extensions.md）；`tool_call` 可 block（flowGate 已实证拦 bash）；`appendEntry` 持久化现成。CC 是进程外 hook + transcript 解析，Kimi 无可阻断的工具级事后点——同机制在 pi 是「加一路」，在 CC 是「另起一套」。
3. **core/adapter 分层即留口**：判定与渲染进 `extension/core/` 纯函数，pi adapter 只接 I/O；CC 平移另案评估。

## 分期（每期一个可验证出口）

| 期 | 内容 | 出口验证 |
| --- | --- | --- |
| P0 | 离线 replay（已完成） | 收益上界：block 181 次 / 省 1.67MB / 3.5 周；放行 26 次 |
| P1 | readLog 采集 + readanchor/readGate 双 shadow（照算照记日志，不注不拦） | shadow 日志出误拦率、清单质量 |
| P2 | readanchor 切 emit（compaction 后注指针清单） | 前后对比 compaction 后重读率 |
| P3 | readGate 切 emit（真 stub 替换） | shadow 误拦率 <5% 才进 |
| P4 | CC 移植评估（另案） | pi 数据达标后议 |

## 状态模型

```js
// 并入现有 state（'kb-debt' appendEntry 一起持久化、session_start 重建），无新持久化机制
state.readLog = { [absPath]: { mtimeMs, firstTs, lastTs, reads, gated? } };  // LRU 上限 50 条；gated=本 mtime 基准已拦过一次
state.compactedPending = false;  // session_compact 置位，注入即清
```

## 事件挂点（全部复用 extension/pi/index.mjs 现有骨架）

| 事件 | 动作 | 现状参照 |
| --- | --- | --- |
| `session_compact`（新增订阅） | `compactedPending = true` + persist | extensions.md 官方事件，含 reason: manual/threshold/overflow |
| `agent_end`（扩 scanResponse） | 遇 `toolCall read *.md`：`statSync` 取 mtimeMs 登记/更新 readLog | 现有体量扫描同位顺手做 |
| `context`（第三种 kind） | `compactedPending` 时注 readanchor，注一次即清 | 与 ①bootstrap ②staleness 并列同构 |
| `tool_result`（加 read 分支） | readGate 判定 + stub 替换全文 | `tool_result` 可改 result（extensions.md），与 CC dedup 同构 |

## readGate 判定矩阵

| 条件 | 动作 | 理由 |
| --- | --- | --- |
| 带 `offset`/`limit` | 放行 | 抽样定位是鼓励的替代动作；也是去重的逃生口 |
| 非 `.md` | 放行 | 数据支撑只覆盖 md，不外扩 |
| 配了 `paths` 且 path 在作用域外 | 放行（out-of-scope） | 作用域收敛（2026-09-07）：出厂 `${REPO_ROOT}`，只 gate 当前 KB 域 |
| readLog 无记录 | 放行 | 首读合法（登记在 agent_end，tool_call 在读前） |
| 有记录且 mtime **未变**、本基准未去重过 | stub 替换全文 + 标记 `gated`（shadow 期只记日志、不标记） | 失忆型重读，纯浪费；去重不拒绝，对齐 CC dedup |
| 有记录且 mtime **未变**、本基准已去重过 | 放行全文（retry-release） | 去重一次已给替代指引；模型强行再读即放生，再 stub 只伤体验（2026-09-07 策略） |
| 有记录且 mtime **已变** | 放行 + 更新记录（`gated` 随新基准清零） | 变更复合理性（replay 实证 26 次） |

stub 文案必须给替代指引：「本会话已读过该文件且 mtime 未变，请直接引用早前的读取结果；需片段用 rg 定位，确需全文带 offset 参数抽样」。

## 力度对齐（2026-09-06 收敛：block → 软 stub；2026-09-07 融合拦一次即放生）

初版 readGate 在 `tool_call` 硬 block（拒绝语义）。问题：作用域是全量 `.md`，自然的文档重读也被拦，模型决定权被剥夺，产生噪点。收敛依据 = 业界先例：

- **Claude Code 2.1.86+ 内置同语义 dedup**（官方 changelog：「Read tool … deduplicates unchanged re-reads, reducing token usage」；机制实证 `anthropics/claude-code#88118`）：同 path + 同 offset/limit + mtime 未变 → 返回 `file_unchanged` **成功结果**（"Wasted call — file unchanged since your last Read. Refer to that earlier tool_result instead."）——**不拒绝调用、无 repo 作用域限制、无大小/频率门槛**。作用域全量化因此有 S1 级先例，不是噪点来源；噪点来源是拒绝语义。
- 已知风险同构：`#64882` 模型无视 stub 循环重读——软 stub 不能杜绝模型行为问题，但消除了拒绝语义的扰动。

落点迁移：`tool_call`（block）→ `tool_result`（content 替换为 stub；pi extensions.md「tool_result can modify result」）。判定条件不变，动作 `READGATE_BLOCK_REASON` → `READGATE_STUB_TEXT`（信息口吻，成功语义）。2026-09-07 再融合并行设计的频率维度：同一 mtime 基准只去重一次（`gated` 标记），模型强行再读则 retry-release 放生全文——软 stub 解决「拒绝语义噪点」，拦一次放生解决「犟驴死锁」，两者正交。

**作用域收敛（2026-09-07 续）**：软 stub 把「误 gate 域外文件」的代价降到一次软提示，但机制上仍全量——在工作 repo 里依然会 gate 非本 KB 的 md。补 `paths` 白名单 knob 把作用域收窄到配置边界：出厂 `['${REPO_ROOT}']`（topology 内置变量，加载态展开为仓根绝对路径，adapter 零解析负担）；`'*'` 为全量哨兵（override 改回全量用）；裸相对路径兑底按会话 cwd resolve（不推荐）。这是 readGate 唯一 knob，偏离 CC dedup 无作用域的先例——取舍依据：CC 是全量 dedup 且「引用早前结果」恒成立，而 x-kb 跨仓场景里「早前结果」可能属于另一个项目的上下文，域外去重收益不明、噪点可免。

## readanchor 渲染

`renderReadAnchor(readLog, statFn)`（core 纯函数）：注入前 mtime 巡检分两组——「已读未变（勿全文重读）」/「读后有变更（需要可重读）」；LRU cap 20 条、clip 到 `MAX_INJECT_CHARS`；整段 `wrapTag({cmd:'pi', kind:'readanchor'})` 进 `<system-reminder>`，与 staleness 同构。只注指针不注全文（「smallest set of high-signal tokens」；Claude Code compaction 的「摘要+最近 5 文件」同形态）。

## 设计图

```mermaid
flowchart TD
  subgraph 事件源（pi 进程内）
    E1[session_compact<br/>官方事件] 
    E2[agent_end<br/>scanResponse 扩]
    E3[context<br/>注入点]
    E4[tool_result read 分支<br/>新增]
  end

  subgraph 状态（appendEntry 持久化，session_start 重建）
    S1[readLog<br/>path → mtimeMs/ts/reads<br/>LRU 50]
    S2[compactedPending]
  end

  subgraph core 纯函数（extension/core/kb-readanchor-core.mjs）
    C1[renderReadAnchor<br/>mtime 巡检分组 + LRU cap + clip]
    C2[decideReadGate<br/>判定矩阵]
  end

  E1 -->|置位| S2
  E2 -->|read *.md 登记 statSync mtime| S1
  E3 -->|compactedPending 时| C1
  S1 --> C1
  C1 -->|system-reminder 注一次即清| OUT1[已读未变/已变 指针清单]
  OUT1 -->|清位| S2
  E4 --> C2
  S1 --> C2
  C2 -->|mtime 未变| OUT2[stub 替换 + 替代指引]
  C2 -->|mtime 已变/无记录/带参数| OUT3[放行]

  CFG[cli.hook.injection 配置块<br/>shadow/emit/off] -.投影驱动.-> E3
  CFG -.投影驱动.-> E4
```

控制面与数据面分离：实线是数据流（读→记→注/拦），虚线是配置投影（改 yaml 即调强弱，不动 adapter 代码）。

## 配置开关

两个新 kind 全部纳入现有 `cli.hook.injection` 配置块，与五格老 kind 同机制：

```yaml
# .kb-topology.base.yaml → cli.hook.injection 追加（默认全 shadow）
hook:
  injection:
    policyVersion: 2026-09-04.a        # 随本次变更递增，自动盖进 recall-trace
    readanchor:
      enabled: false                   # 有状态 kind：false → shadow（算清单、记日志、不注入）
      maxEntries: 20                   # 清单 LRU 上限
      # maxChars 复用 MAX_INJECT_CHARS 常量，不进配置（YAGNI）
    readGate:
      enabled: false                   # 有状态 kind：false → shadow（判定照算、日志照记、不 block）
      paths: ['${REPO_ROOT}']          # 唯一 knob：去重作用域白名单（topology 内置变量，加载态展开为仓根；'*' = 全量）
      # 其余无 knob：判定矩阵是硬语义（offset/limit 豁免、mtime 放行、同一基准去重一次即放生，均不可调）
      override:
        - when: { host: pi }           # P2/P3 达标后逐 host 切 emit；本例示 P2
          then: { enabled: true }
```

三态映射沿用 `deriveMode`（`cli/lib/kb-injection-policy.mjs`）：`!supported → off`；`enabled:true → emit`；`enabled:false → 有状态 kind 进 shadow，无状态 kind 进 off`。两个新 kind 都**有状态**（shadow 期要照算记账才能产出误拦率/清单质量数据），须加入 `STATEFUL_KINDS`。

**fallback 方向：投影加载失败时两者均不发**（off）。依据 injection-contract「fallback 按 kind 而异」原则：bootstrap/menu 等老 kind 迁移前默认开、fallback 恒发是冻结现状；readanchor/readGate 是新增能力，投影失效时悄悄开启才是惊喜——与 staleness 的 fallback=不发 同理。

需动的代码常量（全部在册，无隐含开关）：

| 位置 | 改动 |
| --- | --- |
| `extension/core/injection-capability.mjs` `INJECTION_KINDS` | 追加 `readanchor`、`readGate`（顺序即投影输出顺序） |
| 同文件 `STATEFUL_KINDS` | 两者加入（enabled:false → shadow） |
| 同文件 `INJECTION_CAPABILITY.pi` | 接线后加条目：readanchor `allowedEvents:{emit:['context']}`；readGate `allowedEvents:{gate:['tool_call']}`；未接线前不写条目（validate 自动拦「给不支持点写 enabled」） |
| `extension/pi/index.mjs` `PI_INJECTION_KINDS` | 追加两者（config-drive-broken 告警自动覆盖） |
| `cli/lib/kb-paths.mjs`/schema 校验 | kind 枚举来自 INJECTION_KINDS，零改动 |

## core / adapter 分层

- 新增 `extension/core/kb-readanchor-core.mjs`：`renderReadAnchor` + `decideReadGate(readLog, args, statFn)` 两个纯函数，不碰 pi API。

## 测试（仓规：确定性测试并入聚合 check）

- core：渲染分组/截断/LRU；判定矩阵全覆盖（含 gated/retry-release）。
- adapter：compact 置位 → 注入一次即清；`session_compact` 接线；readGate 分支的 block/放行。
- 参照 `tests/debt-hook.test.mjs` / `tests/debt-pi.test.mjs` 的 stub seam 模式。

## 验证点（动手前确认）——2026-09-04 全部实证通过

1. **子代理（Agent 工具）的 read 不经过主会话 `tool_call`/`agent_end`** ✅。双证：源码（pi-subagents `child-launch.ts` 前台子代理 `ambientExtensions=false`→`noExtensions:true`，且子会话是独立 `AgentSession` 有自己的 extension runner）；实测（父会话挂 tool_call 探针扩展，子代理 read 哨兵文件，父探针日志零记录）。残留边界：后台 runner 子代理为独立进程、会加载 ambient x-kb 扩展，但扩展 state 是工厂闭包隔离 + appendEntry 按 session 持久化；readLog 用进程内内存态即零污染，无需来源标。
2. **`tool_call` 拦 `read` 实测通过** ✅。`pi -e <探针扩展> -p` 实证：`return {block:true, reason}` 后 read 未执行，reason 作为 tool result 直接喂模型。附带发现：reason 措辞必须像「指令/错误」（模型会把 reason 当文件内容转述，已在探针中复现）。
3. **read path 规范化规则已锁定** ✅（源码 `dist/core/tools/path-utils.js`）：`resolveToCwd` = `~` 展开 + 去 `@` 前缀 + unicode 空格归一 + `file://` 转路径 + 相对 cwd resolve；`tool_call` 的 `event.input.path` 是模型原始输出（未经 resolve），readGate 须自行用等价规则规范化；**pi 不做 realpath**，symlink 不同名路径是已知边界（不处理）。

## 非目标

- 不治首读误触发（description 过宽）：未量化，另案先测量再议（见 [`2026-09-04-md-recall-optimization-directions.md`](2026-09-04-md-recall-optimization-directions.md) S5）。
- 不动 B1→B2（consume_nodes）轨道迁移：与本文正交，针对 docs 类首读与全链路（见方向文档 S1）；kb 协议瘦身、子代理约定见 S4/S6。
- 不做 CC/Kimi/Codex 实现（P4 另案）。
- 不拦活文档的理性重读（mtime 放行是硬语义，不是可调参数）。

## 风险

| 风险 | 缓解 |
| --- | --- |
| 误 stub（外部改动 replay 不可见） | shadow 期实测误拦率，<5% 才切 emit；offset 豁免作逃生口 |
| readanchor 注入膨胀 | LRU 20 条 + clip 上限；注入成本实测仅几十 KB/会话级 |
| 子代理污染 readLog | 验证点 1；未决前 P1 只 shadow |
| stub 后模型改 grep 绕道但拿不到内容 | stub 文案给明确替代路径；shadow 期观察绕道行为；同一基准去重一次即放生（2026-09-07），犟驴重试不会死锁 |
