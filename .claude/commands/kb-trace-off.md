---
description: 关闭召回 trace（cli.trace.enable:false → 回默认态，不再留痕）
allowed-tools: Bash(node cli/kb-cli.mjs trace-off)
---

运行 `node cli/kb-cli.mjs trace-off` 关闭召回 trace（回到默认态：召回不再追加 JSONL）。把该命令的输出原样回报给用户（一句话确认即可）。
