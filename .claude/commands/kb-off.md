---
description: 关闭 KB 路由总闸（cli.enable:false → 第一次 session 起不再召回场景）
allowed-tools: Bash(node cli/kb-cli.mjs disable)
---

运行 `node cli/kb-cli.mjs disable` 关闭 KB 路由总闸。关闭后 attention hook 不再注入场景菜单（第一次 session 输入零场景召回）。把该命令的输出原样回报给用户（一句话确认即可）。
