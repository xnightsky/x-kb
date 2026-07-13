---
description: 开启召回 trace（cli.trace.enable:true → 每次召回追加 JSONL，区分 hook/manual）
allowed-tools: Bash(node cli/kb-cli.mjs trace-on)
---

运行 `node cli/kb-cli.mjs trace-on` 开启召回 trace。开启后每次召回（scenarios/scenario/attention）追加一行 JSONL，每条标注 source: hook（被动·hook 触发）| manual（主动·直接调），落盘位置默认贴运行时拓扑文件同目录的 recall-trace.jsonl（或 cli.trace.path 指定）。把该命令的输出原样回报给用户（一句话确认即可）。
