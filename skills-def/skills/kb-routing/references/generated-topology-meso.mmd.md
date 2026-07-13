<!-- GENERATED — 勿手改 -->
<!-- 真相源: .kb-topology.base.yaml · 再生: x-kb render -->

# generated-topology-meso

```mermaid
flowchart TD
  signal["收到信号"]
  l0{"L0 短路?"}
  signal --> l0
  l0 -->|是| skip["宣告一行 · 不走 KB"]
  l0 -->|否| intent["意图分类"]
  intent --> ___["任务型"]
  ___ --> implement_feature["实现功能<br/>→ kb-plan"]
  ___ --> tech_selection["技术选型 / 调研<br/>→ kb-websearch"]
  ___ --> write_plan["写执行计划<br/>→ kb-plan"]
  ___ --> fix_bug["修 Bug<br/>→ kb-recall"]
  intent --> ___["分析型"]
  ___ --> root_cause["根因分析<br/>→ kb-recall"]
  ___ --> risk_assessment["风险评估<br/>→ kb-recall"]
  ___ --> solution_comparison["方案评估 / 对比<br/>→ external-sources"]
  intent --> ___["报告型"]
  ___ --> stage_summary["阶段总结 / 收口<br/>→ kb-plan"]
  ___ --> retrospective["复盘 / 教训<br/>→ kb-plan"]
  intent --> ___["感知型"]
  ___ --> boundary_sense["进入新模块 / 边界<br/>→ kb-recall"]
  ___ --> confidence_check["出现「可能/大概」<br/>→ kb-recall"]
  intent --> ___["方向型"]
  ___ --> roadmap["方向类元问题<br/>→ kb-plan"]
  intent --> ___["维护型"]
  ___ --> curate_maintenance["清理/瘦身/合并文档<br/>→ kb-curate"]
```
