---
type: report
title: pi 会话 md 重读画像与 readGate 拦截重放（P0 量化）
description: 对某下游消费仓 pi 会话存档做确定性统计，量化「md 当 skill 召回导致的反复读取」问题规模、成因结构与拦截机制收益上界，为 read-anchor-gate 设计提供数据地基。
tags:
  - pi
  - context-engineering
  - recall
  - measurement
status: partial
date: 2026-09-04
scope: 机制测量分析（无代码改动）；样本为某下游消费仓 pi 会话存档 374 个 jsonl（2026-08-11 ~ 2026-09-04，约 3.5 周）
related:
  - ../design/2026-09-04-read-anchor-gate.md
  - 2026-07-20-skill-trigger-hook-points.md
  - ../architecture/injection-contract.md
timestamp: 2026-09-04T07:25:22Z
---

# pi 会话 md 重读画像与 readGate 拦截重放（P0 量化）

> 问题起源：在 pi 中实证「把知识 md 当 skill 召回 → 反复 read 同一 md」。本文给出该现象的量化画像与候选机制（readGate/readanchor）的收益上界。机制设计见 [read-anchor-gate](../design/2026-09-04-read-anchor-gate.md)。
>
> 脱敏约定：样本取自下游消费仓，本文只出现类别级聚合数字，不出现下游仓名、路径与文件名；类别判定只看路径形态（`docs/`、`.tmp/`、`skills-def/skills/` 等）。

## 复现

全部数字由仓内脚本产出（输入无关，会话目录经 argv 传入）：

```bash
node tools/md-reread-profile/replay.mjs <pi sessions 目录>
```

判定义（统一口径）：全文读 = `read` 且不带 `offset>1`/`limit`（分块续读与抽样豁免）；重读 = 同会话同路径第 2+ 次全文读；readGate 放行 = 距上次全文读之间出现同路径 `edit`/`write`（变更复核）；字节数取当时 toolResult 真实大小。

## 摘要

| 子问题 | 一句话答案 | 状态 |
| --- | --- | --- |
| 重读规模多大？ | 207 次 / 1.96MB / 3.5 周，占全文 md 读取 6.7% | 已验证 |
| 主因是什么？ | 失忆型：53.6% 重读前刚发生 compaction；82% 重读间隔 >10min | 已验证 |
| 短期重触发会真读吗？ | skill 类几乎不（短间隔真读占比 2~5%），知识文档会（37%） | 已验证 |
| 哪类文件最重？ | kb 成员 skill 重读率 49.4%（39/79），为各类之首 | 已验证 |
| readGate 收益上界？ | block 181 次、省 1.67MB 真实字节；另 26 次因读间有 edit/write 放行 | 已验证（上界） |
| description 太宽是不是主因？ | 否——若为主因应见短间隔聚集，实测重读 82% 在 >10min 后 | 已验证（否证） |

## 1. 样本与方法

- 样本：某下游消费仓 pi 会话存档 374 个 jsonl（2026-08-11 ~ 2026-09-04，约 3.5 周，数百 MB 级）。
- 方法：逐行解析会话 jsonl，`toolCall.id ↔ toolResult.toolCallId` 配对取真实读取字节；按事件流维护每路径已读状态，重放 readGate 判定。
- 已知上界偏差：变更检测只见 `edit`/`write` 工具调用，bash/git/外部改动不可见 → block 数与节省字节为**上界**；真实实现的 mtime 判定会再放行一部分。

## 2. 重读画像（A 类数字）

重读发生的机制链路（本报告全部数字都在这条链上量出）：

```mermaid
flowchart LR
  A["系统提示常驻<br/>description + 路径"] -->|模型判断匹配| B["read 全文<br/>toolResult 进上下文"]
  B --> C{会话变长}
  C -->|compaction| D["正文被摘要掉<br/>模型失忆"]
  C -->|长会话漂移| E["不确定内容是否仍有效"]
  D -->|description 仍常驻<br/>再次匹配| B
  E --> B
  B -.->|占上下文<br/>加速触顶| C
```

要点：description 常驻而正文易失——失忆后模型所见现场与「从没读过」相同，重读是信息结构决定的必然；且重读本身反哺循环（占上下文 → 更快触顶 compaction）。

| 指标 | 数值 |
| --- | --- |
| 全文 md 读取 | 3088 次 |
| 真重读 | 207 次（6.7%），1.96MB 真实字节 |
| 重读前刚发生 compaction | 111 次（53.6%）；有 compaction 的会话 59 个 |
| 重读间隔分布 | <2min 15 / 2-10min 22 / 10-60min 76 / >1h 94 |
| 同会话同文件最高重读次数 | 8 次（严格全文口径） |

类别分化（重读率 = 重读/首读；短间隔 = <10min 重读占比）：

| 类别 | 首读 | 重读 | 重读率 | 重读字节 | 短间隔占比 |
| --- | --- | --- | --- | --- | --- |
| rules（AGENTS 类，常驻注入） | 1272 | 31 | 2.4% | 179KB | 45% |
| host-skill（宿主全局 skills） | 527 | 42 | 8.0% | 275KB | 2% |
| **kb-skill（本仓成员 SKILLS.md）** | 79 | 39 | **49.4%** | 299KB | 5% |
| docs/（知识文档） | 511 | 38 | 7.4% | 673KB | 37% |
| .tmp/（计划/规格） | 191 | 21 | 11.0% | 292KB | 10% |
| TODO/README | 96 | 20 | 20.8% | 121KB | 15% |

三个结构性读数：

1. **失忆是主因**：53.6% 重读紧跟 compaction；间隔 >10min 的占 82%（170/207）。重读不是「短期反复触发」，是「隔久了上下文丢了重拉」。
2. **消费语义决定重读率**：常驻注入的 rules 仅 2.4%；一次性程序型 host-skill 8.0%；被当协议/参照反复对照的 kb-skill 达 49.4%——越像参照，重读越多。
3. **skill 的短期自律成立**：host-skill/kb-skill 短间隔真读占比仅 2%/5%（模型记得刚读过就不重读）；docs 类 37% 的短间隔重读多为理性（活文档变更、精确值复核、上次是抽样读）。

## 3. readGate 重放（B 类数字）

判定规则：重复全文读且读间无同路径 `edit`/`write` → block（省下该次真实字节）；有 → 放行。

| 指标 | 数值 |
| --- | --- |
| block | 181 次（占全文读 5.9%） |
| 节省 | 1.67MB 真实 toolResult 字节 / 3.5 周 |
| edit/write 放行 | 26 次（理性重读，不得拦截） |

按类别（block 次 / 节省）：docs 32/555KB、kb-skill 39/299KB、host-skill 42/275KB、rules 31/179KB、tmp-plan 10/159KB、todo-readme 11/80KB、other 16/118KB。**skill 家族合计 81 次/574KB，占节省 34%**——与「skill 重读是纯浪费（静态内容）」的判断互证。

## 4. 外部依据（机制形态的对位先例）

- **Anthropic《Effective context engineering for AI agents》(2025-09)**：context 是有限注意力预算，目标「smallest set of high-signal tokens」；Claude Code compaction 官方形态 = 摘要 + 最近访问的 5 个文件指针（readanchor 的直接先例）；tool result clearing 是「最安全轻量的 compaction」（重复 toolResult 防冗的对偶）。
- **Chroma《Context Rot》(2025-07)**：18 个主流模型在受控简单任务上性能随输入变长持续退化；LongMemEval 113k 全文 vs 聚焦输入一致性退化——冗余上下文是性能税。
- **Lost in the Middle**（Liu et al., TACL 2024, arXiv:2307.03172）：相关信息落在长上下文中段时召回显著退化——重读回全文不如指针 + 按需定位片段。
- **Claude Code 已读门禁**：其 Edit/Write 工具内置「File has been modified since read」校验（会话级已读登记 + 时间戳对比，本机安装二进制中实证）——readGate 的 readLog+mtime 结构与之同构，用途对偶（CC 防过期写，readGate 防冗余读）。

## 5. 结论对方案的指向

1. 直接字节收益中等（≈1.67MB/3.5 周，集中长会话），**不足以单独支撑专门机制**；真正价值在未计入项：block 省掉的后续连锁（重处理全文、协议链重走）与 compaction 压力缓解。
2. 机制组合应与成因对口：**readanchor（compaction 后指针重注入）治 53.6% 的主因；readGate（mtime 判定拦截）做兜底；consume_nodes 轨道迁移（B1→B2）治 docs 类首读与全链路**——三者覆盖不同子集，不互相替代。
3. kb 成员 skill 49.4% 的重读率支持「协议内核提升到常驻层、正文按需」的瘦身方向。

## 6. 剩余风险与非目标

- 首读误触发（description 过宽导致）在 transcript 中无法区分，**未量化**——不能用本报告数字推断该问题规模。
- replay 的 block 数为上界；真实 mtime 判定下的误拦率需 shadow 期实测。
- 连锁节省（block 后的行为改善）无法离线量化。
- 本文不含任何机制实现；实现与验收另见设计文档与后续实施报告。
