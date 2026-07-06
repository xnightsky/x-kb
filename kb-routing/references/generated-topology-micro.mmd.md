<!-- GENERATED — 勿手改 -->
<!-- 真相源: .kb-topology.example.yaml · 再生: node cli/kb-cli.mjs render -->

# generated-topology-micro

```mermaid
flowchart TB
  routing["kb-routing"]
  kb_recall["kb-recall"]
  routing --> kb_recall
  kb_plan["kb-plan"]
  routing --> kb_plan
  kb_websearch["kb-websearch"]
  routing --> kb_websearch
  kb_ext_deepwiki["kb-ext-deepwiki"]
  routing --> kb_ext_deepwiki
  kb_ext_context7["kb-ext-context7"]
  routing --> kb_ext_context7
  kb_ext_notion["kb-ext-notion"]
  routing --> kb_ext_notion
  kb_curate["kb-curate"]
  routing --> kb_curate
  kb_doctor["kb-doctor"]
  routing --> kb_doctor
  kb_memory["kb-memory"]
  routing --> kb_memory
  ext["external-sources<br/>(websearch/deepwiki/context7/notion)"]
  kb_recall -->|handoff| ext
  kb_recall -->|handoff| kb_plan
  ext -->|handoff| kb_plan
  kb_plan -->|handoff| ext
  kb_doctor -->|linkage| kb_curate
  kb_curate -.->|✋ propose| gate_kb_curate_propose["人批闸门"]
  kb_curate -.->|✋ execute| gate_kb_curate_execute["人批闸门"]
  kb_memory -.->|✋ calibrate| gate_kb_memory_calibrate["人批闸门"]
```
