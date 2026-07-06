<!-- GENERATED — 勿手改 -->
<!-- 真相源: .kb-topology.example.yaml · 再生: node cli/kb-cli.mjs render -->

# generated-chains

```mermaid
flowchart TB
  subgraph tech_selection["技术选型"]
    direction LR
    tech_selection_h0["recall"]
    tech_selection_h1["external-sources"]
    tech_selection_h0 --> tech_selection_h1
    tech_selection_h2["comparison-matrix"]
    tech_selection_h1 --> tech_selection_h2
    tech_selection_h3["plan"]
    tech_selection_h2 --> tech_selection_h3
  end
  subgraph library_development["库开发"]
    direction LR
    library_development_h0["recall"]
    library_development_h1["ext-deepwiki"]
    library_development_h0 --> library_development_h1
    library_development_h2["ext-context7"]
    library_development_h1 --> library_development_h2
    library_development_h3["business-implement"]
    library_development_h2 --> library_development_h3
  end
  subgraph spike["Spike"]
    direction LR
    spike_h0["websearch"]
    spike_h1["plan"]
    spike_h0 --> spike_h1
  end
  subgraph capability_roadmap["能力规划"]
    direction LR
    capability_roadmap_h0["external-sources"]
    capability_roadmap_h1["plan"]
    capability_roadmap_h0 --> capability_roadmap_h1
  end
  subgraph conflict_remediation["冲突处理"]
    direction LR
    conflict_remediation_h0["doctor"]
    conflict_remediation_h1["curate"]
    conflict_remediation_h0 --> conflict_remediation_h1
  end
  subgraph deep_research["深度调研"]
    direction LR
    deep_research_h0["recall"]
    deep_research_h1["external-sources-cross"]
    deep_research_h0 --> deep_research_h1
    deep_research_h2["persist"]
    deep_research_h1 --> deep_research_h2
  end
  subgraph third_party_integration["链谱 1 · 接入第三方依赖/上游能力"]
    direction LR
    third_party_integration_h0["recall"]
    third_party_integration_h1["ext-context7"]
    third_party_integration_h0 --> third_party_integration_h1
    third_party_integration_h2["business-implement"]
    third_party_integration_h1 --> third_party_integration_h2
    third_party_integration_h3["websearch"]
    third_party_integration_h2 --> third_party_integration_h3
    third_party_integration_h4["plan"]
    third_party_integration_h3 --> third_party_integration_h4
  end
  subgraph defect_remediation["链谱 2 · 缺陷治理"]
    direction LR
    defect_remediation_h0["recall"]
    defect_remediation_h1["websearch"]
    defect_remediation_h0 --> defect_remediation_h1
    defect_remediation_h2["plan"]
    defect_remediation_h1 --> defect_remediation_h2
    defect_remediation_h3["business-fix"]
    defect_remediation_h2 --> defect_remediation_h3
    defect_remediation_h4["plan"]
    defect_remediation_h3 --> defect_remediation_h4
  end
  subgraph tech_selection_spike["链谱 3 · 技术选型嵌套 spike（comparison 全谱）"]
    direction LR
    tech_selection_spike_h0["recall"]
    tech_selection_spike_h1["websearch"]
    tech_selection_spike_h0 --> tech_selection_spike_h1
    tech_selection_spike_h2["ext-deepwiki"]
    tech_selection_spike_h1 --> tech_selection_spike_h2
    tech_selection_spike_h3["business-spike"]
    tech_selection_spike_h2 --> tech_selection_spike_h3
    tech_selection_spike_h4["comparison-matrix"]
    tech_selection_spike_h3 --> tech_selection_spike_h4
    tech_selection_spike_h5["plan"]
    tech_selection_spike_h4 --> tech_selection_spike_h5
  end
  subgraph kb_maintenance_loop["链谱 4 · KB 维护环"]
    direction LR
    kb_maintenance_loop_h0["doctor"]
    kb_maintenance_loop_h1["curate"]
    kb_maintenance_loop_h0 --> kb_maintenance_loop_h1
    kb_maintenance_loop_h2["plan"]
    kb_maintenance_loop_h1 --> kb_maintenance_loop_h2
  end
  subgraph large_refactor["链谱 5 · 大型重构/改造"]
    direction LR
    large_refactor_h0["recall"]
    large_refactor_h1["websearch"]
    large_refactor_h0 --> large_refactor_h1
    large_refactor_h2["plan"]
    large_refactor_h1 --> large_refactor_h2
    large_refactor_h3["business-implement"]
    large_refactor_h2 --> large_refactor_h3
    large_refactor_h4["plan"]
    large_refactor_h3 --> large_refactor_h4
  end
  subgraph recall_external_plan["recall → 外部源 → plan"]
    direction LR
    recall_external_plan_h0["recall"]
    recall_external_plan_h1["external-sources"]
    recall_external_plan_h0 --> recall_external_plan_h1
    recall_external_plan_h2["plan"]
    recall_external_plan_h1 --> recall_external_plan_h2
  end
  note["附录链谱 1, 2, 3, 4, 5"]
```
