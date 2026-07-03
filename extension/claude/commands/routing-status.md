---
description: 查看当前正在运行的 KB 链路有几条、各自停在哪个节点（kb-cli flow 活跃链状态）
allowed-tools: Bash(node skills-def/kb/helper/kb-cli.mjs flow list)
---

## 当前 KB 链路状态
!`node skills-def/kb/helper/kb-cli.mjs flow list`

把上面 kb-cli flow 的输出**如实**整理成一段简洁中文报告呈现给用户：

- 一共有几条 KB 链路处于激活/运行态（无则直接说「当前无活跃 KB 链路」，不要编造）。
- 每条链路：共几跳、**当前停在哪个节点（current）**、已完成（done）、还剩哪些（pending）；`▸` 标记的是本会话链路。
- 只转述脚本给出的节点标签与状态，不展开业务语义、不臆造节点细节。
