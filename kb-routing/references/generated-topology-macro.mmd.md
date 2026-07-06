<!-- GENERATED — 勿手改 -->
<!-- 真相源: .kb-topology.example.yaml · 再生: node cli/kb-cli.mjs render -->

# generated-topology-macro

```mermaid
flowchart LR
  s0["理解需求"] --> s1["设计选型"]
  s1["设计选型"] --> s2["实现"]
  s2["实现"] --> s3["验证"]
  s3["验证"] --> s4["收口复盘"]
  subgraph routing["kb-routing 再入调度面"]
    direction TB
    r1["① recall 读规则/现状"]
    r2["② 源 skill 调研→plan"]
    r3["③ 实现中信息不足→recall/源 skill"]
    r4["④ 验证缺口→websearch"]
    r5["⑤ plan 收口 / doctor→curate"]
    r1 --> r2 --> r3 --> r4 --> r5
  end
  note["L0 短路判据 ×6"] -.-> routing
```
