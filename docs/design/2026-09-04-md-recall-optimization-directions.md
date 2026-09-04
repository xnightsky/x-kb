---
title: md 召回优化方向全景 —— S1 轨道迁移 / S4 协议瘦身 / S5 descr 量化 / S6 子代理约定（方向文档）
status: draft（方向与触发条件，未定稿不实施；implementation: not-started）
date: 2026-09-04
---

> 数据地基：[`docs/report/2026-09-04-pi-md-reread-profile.md`](../report/2026-09-04-pi-md-reread-profile.md)（374 会话重放量化）。
> 姊妹篇：[`2026-09-04-read-anchor-gate.md`](2026-09-04-read-anchor-gate.md)（S2 readanchor + S3 readGate，已细化到判定矩阵与配置开关）。
> 本文收编其余四个方向（S1/S4/S5/S6），给每个方向定「治什么、怎么做、数据支撑、触发条件」，**不含实现**。

## 一句话

「md 当 skill 召回导致反复读取」的完整解法空间是六个方向：S2/S3（已读记忆 + 拦截）已独立成篇；本文收编剩余四个——**S1 把知识节点的消费形态从 B1（path+read）迁到 B2（consume_nodes 批量披露），S4 把 kb 协议内核提升到常驻层，S5 对 description 误触发先量化后动刀，S6 用子代理拆解长会话**。四者互不替代，各有独立触发条件，不捆绑实施。

## 全景：六方向与成因的对口关系

| 方向 | 治什么 | 数据对口（report） | 状态 |
| --- | --- | --- | --- |
| S2 readanchor | compaction 失忆（53.6% 主因） | §2 | 已细化，见姊妹篇 |
| S3 readGate | 失忆型重读兜底拦截 | §3（上界 181 次/1.67MB） | 已细化，见姊妹篇 |
| **S1 B1→B2 轨道迁移** | docs 类首读与全链路消费形态 | docs 重读 673KB 居各类之首 | 本文 |
| **S4 协议内核常驻化** | kb-skill 49.4% 重读率（协议反复对照） | §2 类别表 | 本文 |
| **S5 descr 量化与收窄** | 首读误触发（规模未知） | §6 未量化项 | 本文 |
| **S6 子代理拆解** | 长会话是重读温床 | 收益集中 top 长会话 | 本文 |

## S1：B1→B2 轨道迁移（知识节点消费形态升级）

- **治什么**：知识文档走 B1 形态（topology 节点 `kind:prompt, path:xx.md`，模型自行 read 全文）——无幂等、无留痕、失忆后重读。B2 形态（`consume_nodes`，payload 随 `scenario --json` 批量披露）确定性、一次性、trace 留痕。形态分析见 [2026-07-20-skill-trigger-hook-points §2](../report/2026-07-20-skill-trigger-hook-points.md)，B2 协议见 [2026-07-15-scenario-consume-form](2026-07-15-scenario-consume-form.md)。
- **怎么做**：按重读字节榜迁移高频知识节点的披露方式，迁一个验证一个 trace 留痕；**活文档（TODO、进行中的 plan）不迁**——其重读理性，归 readGate 的 mtime 放行管。
- **数据支撑**：docs 类重读字节 673KB 居各类之首，且 readGate 只覆盖其重读部分（32 次/555KB），首读与链路成本只有 S1 能动。
- **触发条件**：read-anchor-gate P1 shadow 数据回来后，与 P2 并行启动；首批迁移清单由 replay 脚本按路径重出。
- **边界**：属消费方 topology 数据变更，不改 CLI 代码（opaque-id 防火墙不破）。

## S4：kb 协议内核常驻化（skill 瘦身）

- **治什么**：kb 成员 SKILLS.md 重读率 49.4%——模型每走一步要回去对照协议（宣告格式、再入规则），全文反复进上下文。
- **怎么做**：把协议内核（数百字节：宣告格式 + 再入/短路规则）提升到常驻层（doorbell 入口 skill 正文 / `x-kb skills get core` 输出头部），成员 SKILLS.md 只留能力细节。对照协议看常驻内核，不必重读全文。
- **数据支撑**：kb-skill 重读 39 次/299KB，重读率为各类 6 倍于均值；readGate 重放中 kb-skill 全量可省（静态内容）。
- **业界依据**：Agent Skills 官方两级披露（metadata 常驻、body 按需）的本义用法——内核提常驻层、细节留按需层。
- **触发条件**：随 kb 成员 skill 下次修订顺带做，不单独立项。

## S5：description 误触发——先量化，后动刀

- **治什么**：description 过宽导致的首读误触发（不需要的 md 被拉进上下文）。本报告已否证它是重读主因（重读 82% 在 >10min 后），但首读侧规模**未量化**。
- **怎么做**：先补测量——transcript 扫「read 某 skill 后 5 条消息内无任何该 skill 动作」的比率作为误触发率代理指标；达标（如 >20%）才收窄对应 description。**不凭感觉改 description**。
- **业界依据**：Anthropic 工具设计原则——bloated/ambiguous 集合导致决策点模糊；pi/Agent Skills 文档同款建议（description 决定加载时机，必须具体）。
- **触发条件**：量化脚本（可复用 replay.mjs 骨架扩一个指标）跑出数字后再议。

## S6：长任务子代理拆解（使用约定，不动代码）

- **治什么**：重读收益集中在 5h+ 长会话（top 会话单场 25 次 block）；会话越长，compaction 越多，失忆越频。
- **怎么做**：使用方式约定——长任务拆子代理（干净上下文 + 蒸馏摘要回传），写进宿主侧 AGENTS 约定层，**不改本仓代码**。
- **业界依据**：Anthropic 多智能体研究系统——子代理各用干净 context、回传 1-2K token 蒸馏摘要，复杂任务显著改善。
- **触发条件**：无前置；属各消费仓自己的 AGENTS 约定，不在本仓落地。

## 优先级与依赖

```mermaid
flowchart TD
  P0["P0 replay（已完成）"] --> P1["read-anchor-gate P1 shadow"]
  P1 --> P2["P2 readanchor 切 emit"]
  P2 --> P3["P3 readGate 切 emit<br/>门槛：误拦率 <5%"]
  P1 -->|shadow 数据回来| S1["S1 首批 B1→B2 迁移<br/>与 P2 并行"]
  P0 --> S5["S5 误触发量化脚本<br/>独立、随时可做"]
  S5 -.->|达标才动| S5b["description 收窄"]
  S4["S4 协议内核常驻化<br/>随 kb 成员修订顺带"]
  S6["S6 子代理约定<br/>消费仓自定、不动本仓"]
```

## 非目标

- 不在本文定任何实现；各方向启动时单独立项（spec/plan 按仓约定落位）。
- 不把四方向捆绑成一次变更——它们治不同子集，独立验证独立取舍。
- S1 不借道修改 CLI/skill 语义；S6 不在本仓写约定（下游信息硬约束）。
