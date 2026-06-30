---
name: kb-ext-context7
description: "External KB source — KNOWN-library doc fragments & function signatures via context7 MCP (resolve-library-id → query-docs). Entry: EVEN a clear single-source signal goes through kb-routing FIRST — single-source is a dispatch verdict, not a bypass ticket; kb-routing announces the chain (single-hop or multi-source) then dispatches here; direct invocation is the exception and must carry its own announcement; registry entry external_sources.context7 governs enabled; requires mcp:context7 mounted. Do NOT use for discovery (kb-websearch) or repo-structure deep reads (kb-ext-deepwiki)."
---

# KB Ext: Docs（外部源 · 已知库文档速查 / context7）

薄皮源 skill：只含本源专属配方；公共协议见 [`docs/external-sources-protocol.md`](../docs/external-sources-protocol.md)，开关在注册表。

## 注册表条目

`node skills-def/kb/helper/kb-resolve.mjs external_sources.context7` —— probe=mcp:context7：会话态探测，未挂载 → `⏭跳过(MCP未挂载)`。

## 调用宣告（第一动作）

`**[kb-ext-context7]** 信号"这个函数怎么用" → ①resolve-library-id ②query-docs 取签名/示例`

## 配方

1. 已知库名 → `resolve-library-id` 锁定 → `query-docs` 取文档片段、函数签名、用法示例。
2. **不内置宿主专属锚点**：x-kb 不预置任何特定库的 library ID；消费方若有常用上游库，在自己的使用约定里记录其 ID，本源按需 `resolve-library-id` 锁定即可。
3. 信源等级上限 S1（官方文档片段）。
4. 不可用时回退：仓内文档 + kb-websearch 继续推进，不阻塞。

## 边界

- 只检索就地消费为主；需留档按共享协议 Persist 段沉淀。
- 不替代生态发现（web 标准检索）与仓库结构深读（kb-ext-deepwiki）。
