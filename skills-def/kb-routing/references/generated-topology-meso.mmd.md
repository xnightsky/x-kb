<!-- GENERATED — 勿手改 -->
<!-- 真相源: .kb-topology.example.yaml · 再生: x-kb render -->

# generated-topology-meso

```mermaid
flowchart TD
  signal["收到信号"]
  l0{"L0 短路?"}
  signal --> l0
  l0 -->|是| skip["宣告一行 · 不走 KB"]
  l0 -->|否| intent["意图分类"]
  intent --> ___["任务型"]
  ___ --> implement_feature["实现功能<br/>→ kb-plan<br/>子模式 — · 深度 L2"]
  ___ --> tech_selection["技术选型 / 调研<br/>→ kb-websearch<br/>子模式 — · 深度 E1"]
  ___ --> write_plan["写执行计划<br/>→ kb-plan<br/>子模式 plan-write · 深度 L2"]
  ___ --> fix_bug["修 Bug<br/>→ kb-recall<br/>子模式 — · 深度 L1"]
  intent --> ___["分析型"]
  ___ --> root_cause["根因分析<br/>→ kb-recall<br/>子模式 history-trace · 深度 L3"]
  ___ --> risk_assessment["风险评估<br/>→ kb-recall<br/>子模式 domain-understand · 深度 L2"]
  ___ --> solution_comparison["方案评估 / 对比<br/>→ kb-routing<br/>子模式 comparison · 深度 E2"]
  intent --> ___["报告型"]
  ___ --> stage_summary["阶段总结 / 收口<br/>→ kb-plan<br/>子模式 stage-summary · 深度 L2"]
  ___ --> retrospective["复盘 / 教训<br/>→ kb-plan<br/>子模式 retrospective · 深度 L3"]
  intent --> ___["感知型"]
  ___ --> boundary_sense["进入新模块 / 边界<br/>→ kb-recall<br/>子模式 boundary-sense · 深度 L1"]
  ___ --> confidence_check["出现「可能/大概」<br/>→ kb-recall<br/>子模式 confidence-check · 深度 L1"]
  ___ --> fragment_consume["片段化消费（示例）<br/>→ fragment-recall<br/>子模式 — · 深度 L1"]
  intent --> ___["方向型"]
  ___ --> roadmap["方向类元问题<br/>→ kb-plan<br/>子模式 roadmap · 深度 —"]
  intent --> ___["维护型"]
  ___ --> curate_maintenance["清理/瘦身/合并文档<br/>→ kb-curate<br/>子模式 scan · 深度 L2"]
  ___ --> doc_health_check["文档健康检查（示例）<br/>→ health-check<br/>子模式 — · 深度 L1"]
```
