# read-anchor-gate 启用指南：readanchor / readGate 是什么，要不要开

> 面向消费仓维护者的决策文档：读完应能回答「这能力在我的仓要不要开、开多大、怎么开、出问题怎么退」。
> 实现设计真相源：[`../../design/2026-09-04-read-anchor-gate.md`](../../design/2026-09-04-read-anchor-gate.md)；注入语义契约：[`../../architecture/injection-contract.md`](../../architecture/injection-contract.md)。

## 一句话：它是什么，为什么存在

AI 在会话里**重复全文读同一个 `.md`**，主因不是误触发，而是**失忆**——374 会话重放量化显示 53.6% 的重读紧跟 compaction（上下文压缩把「我读过这个文件」这件事压丢了）。read-anchor-gate 用确定性机制（会话级已读账本 + 文件 mtime）回答「读过没有、文件变没变」，不靠模型回忆。

它由两个配套 kind 组成，共享同一份已读账本 `readLog`（path → mtime/ts，LRU 50 条）：

| kind | 角色 | 干什么 | 直觉类比 |
| --- | --- | --- | --- |
| `readanchor` | 提醒（失忆补偿） | compaction 后往上下文注一份「已读文件指针清单」 | 书签夹：压缩后塞一张小纸条「这些读过且没变，这些读过但后来改了」 |
| `readGate` | 去重（浪费止损） | 模型又要**全文**读一个「本会话已读且文件未变」的 `.md` 时，把结果替换成一句「去重提示」 | 图书管理员：同一本书没改版，再整本借就给你一张「你借过了」的便签；执意再借第二次也给你；查片段（rg）或抽样（offset）随意 |

**宿主范围：当前仅 pi**（进程内 extension，挂点最齐）。其他宿主的 capability 表没有这两个条目 → 恒 off；`x-kb validate` 会拦「给不支持的宿主写 enabled」。

## readanchor：compaction 后的已读指针清单

```mermaid
flowchart LR
  A[session_compact 事件] -->|置位 compactedPending| B[下一次 context 组装前]
  B --> C{投影 mode}
  C -->|emit| D[注入已读指针清单<br/>system-reminder，注一次即清]
  C -->|shadow| E[照算清单、照记日志<br/>不注入]
  C -->|off| F[什么都不做]
```

注入的是**指针不是全文**：按注入前 mtime 巡检分两组——「已读未变（勿全文重读）」/「读后有变更（需要可重读）」，LRU 上限 20 条，超长发截断（≤ 9,000 字符不变量）。

具体例子：会话里读过 `docs/architecture/injection-contract.md`，随后发生 compaction。emit 时模型会在压缩后的第一轮上下文里看到一段 `<x-kb cmd="pi" kind="readanchor">`，列出该文件在「已读未变」组——于是不必再全文读一遍，直接引用记忆或 rg 定位片段即可。

## readGate：重复全文读的软闸

判定矩阵是**硬语义**（不可调，无 knob）：

| 条件 | 动作 | 理由 |
| --- | --- | --- |
| read 带 `offset`/`limit` | 放行 | 抽样定位是鼓励的替代动作；也是去重的逃生口 |
| 非 `.md` | 放行 | 数据支撑只覆盖 md，不外扩 |
| 配了 `paths` 且 path 在作用域外 | 放行（out-of-scope） | 出厂作用域 = 当前仓（`${REPO_ROOT}`），仓外 md 不去重 |
| readLog 无记录 | 放行 | 首读合法 |
| 有记录且 mtime **未变**、本基准未去重过 | **stub 替换全文** + 标记已去重 | 失忆型重读，纯浪费；调用照常成功，不拒绝（对齐 Claude Code dedup） |
| 有记录且 mtime **未变**、本基准已去重过 | 放行全文（retry-release） | 去重一次已给指引，强行再读即放生（2026-09-07 策略） |
| 有记录且 mtime **已变** | 放行 + 更新记录（已去重标记随新基准清零） | 变更复合理性：文件真改了，重读是对的 |

stub 时模型收到的提示（作为 tool result 正常返回，信息口吻而非拒绝）：

> readGate 去重：本会话已读过该文件且 mtime 未变，内容与早前读取完全相同，请直接引用早前的读取结果。需定位片段用 rg/grep 搜索；确需重读全文请带 offset/limit 参数抽样。

## 三态：off / shadow / emit

每个 kind 由配置 `enabled` × 宿主能力 × 有无状态投影成三态之一（`deriveMode`）：

| 态 | 行为 | 模型感知 | 产出 |
| --- | --- | --- | --- |
| `emit` | 真注入 / 真去重 | 有 | 实际省 token、省上下文 |
| `shadow` | 判定照算、日志照记，**不注不替换** | 无 | 误拦率、清单质量等决策数据 |
| `off` | 逻辑不跑 | 无 | 无 |

映射规则：`enabled: true → emit`；`enabled: false` → 有状态 kind（含这两个）落 **shadow**；宿主不支持 → **off**；投影加载失败也回落 **off**（新增能力绝不悄悄开启）。

具体例子：base yaml 默认 `readGate.enabled: false`，pi 会话里它处于 shadow——模型重复读已读文件时**照常读成功**，但日志里会多一行 `readGate shadow stub path=...`，供你评估「如果开了会去重多少次、有没有误判」。

## 怎么开：消费仓拓扑加一段配置

消费仓的运行时拓扑文件（`extends` x-kb base）里，只需写要改的键，其余 kind 自动继承 base 默认：

```yaml
cli:
  hook:
    injection:
      readanchor:
        enabled: true   # → emit：compaction 后真注指针清单
      readGate:
        enabled: true   # → emit：重复全文 read 真去重（stub 替换）
        # paths: ['${REPO_ROOT}']   # 去重作用域（base 出厂值，仅当前仓）；'*' = 全量；可列多个前缀
```

`paths` 语义（readGate 唯一 knob，缺省继承 base 的 `['${REPO_ROOT}']`）：

| 写法 | 含义 |
| --- | --- |
| `${REPO_ROOT}` / `${REPO_ROOT}/docs` | 当前宿主仓根 / 仓内子域（topology 内置变量，加载态展开为绝对路径） |
| `'*'` | 全量（哨兵值，含即不过滤）——想回到「所有 md 都去重」的老行为用它 |
| 绝对路径 | 原样生效 |
| 裸相对路径 | 相对会话 cwd 解析（兜底，不推荐——cwd 不一定是仓根） |

改完跑 `x-kb validate` 自检，再用投影命令确认生效档位：

```bash
x-kb injection-policy --adapter pi --json   # 看 readanchor/readGate 的 mode 是否为 emit
```

**建议渐进开**：先只开 `readanchor`（注入类，无阻断风险，效果可直接观察），跑一段确认清单质量后再开 `readGate`（去重类）。两个都开也可——readGate 的 `offset/limit` 豁免和 mtime 放行是硬语义，误判面很窄。

## 观测与回退

- **行为日志**：`${TMPDIR:-/tmp}/kb-debt/pi-inject.log`（`KB_DEBT_LOG` 可覆盖）。行样例：`[pi] readanchor shadow chars=501`、`[pi] readGate shadow stub path=...`。shadow 期看误判率，emit 期看实际去重次数。
- **回退**：把 `enabled` 改回 `false` 即回 shadow（判定照跑、不再影响行为）；删掉整个配置块即回 base 默认（同为 shadow）。纯配置回退，不动代码。

## readGate 安全性与作用域（开去重前必读）

**去重会不会把会话搞死？不会。** stub 的效果只是「这一次 read 的结果被换成一句去重提示」：调用照常成功，模型继续当前回合——同一 mtime 基准也只去重一次，执意再读直接给全文。五层保险：

1. **逃生口是硬语义**：read 带 `offset`/`limit` 必放行；文件 mtime 变了必放行；stat 取不到也放行。模型按提示带参数重试即可拿到内容。
2. **去重一次即放生（2026-09-07 策略）**：同一 mtime 基准只去重一次——模型若坚持无参数重试，第二次直接放行全文；文件变更后基准刷新，「去重一次」额度重置。
3. **故障方向全部 fail-open**：pi adapter 的 tool_result handler 整体 try/catch（异常只写 debug 日志）；kimi / CC 的 hook 超时、崩溃、脚本错误一律默认放行——坏了最差结果是「不去重」，不是「卡死」。
4. **提示口吻经过实测校准**：信息口吻（「readGate 去重：…引用早前读取…」），模型不会把它当成文件内容转述，也不会当成调用失败。
5. **只挡模型的冗余全文读**：用户本人执意要读，随时可自己读，或指示模型带 `offset/limit`——闸门管不到人。

残余行为风险（不致命，但开 emit 前要知道）：模型被去重后可能改用 grep 绕道——shadow 期的日志正是用来观察这类行为的；shadow 档不持久化「已去重」标记（每次 would-stub 都照记），保测量真值。

**去重是按会话隔离的。** readLog 落在会话键状态：pi 是 appendEntry 会话状态（session_start 重建）；claude/codex/kimi 各是 `<tmpdir>` 下按 `session_id` 命名的状态文件。推论：新会话 = 空账本 = 首读必放行；同一会话跨 compaction 存活（这正是它存在的意义——compaction 丢的是模型记忆，不丢磁盘账本）；子代理（Agent 工具）的 read 不入账也不被去重（pi 已实证，属设计内行为）。不存在「别的会话读过导致本会话被去重」的串扰。

**去重是按作用域收窄的。** 出厂 `paths: ['${REPO_ROOT}']` = 只 gate 当前仓内的 md；仓外文件（全局 skills、其他项目的文档）重复读永远原样返回，连 stub 都不会收。想跨仓去重就把 `paths` 加成多个前缀，想回到全量就配 `['*']`。

## 决策清单：什么时候适合开

- **适合全开**：该仓 pi 会话频繁读长 md（规则/文档密集型仓库）、compaction 频繁——这正是它针对的场景。
- **先开 readanchor、readGate 留 shadow**：想先用真实数据量化误判率再去重（设计原定的 P2→P3 节奏：误拦率 <5% 才切 P3）。
- **开了也没用**：该仓主要宿主不是 pi——capability 表无条目，恒 off。

## 已知边界

- **symlink 不同名路径**：pi 不做 realpath，同一文件经不同路径读会被当作不同条目（不处理）。
- **子代理的 read 不进账本**：Agent 工具的子代理是独立会话，其 read 不登记也不被拦（已实证，属设计内行为）。
- **误拦残面**：文件被外部改动但 mtime 判断不到的极端情形；mtime 放行 + offset 逃生口兜底。
