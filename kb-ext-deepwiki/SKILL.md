---
name: kb-ext-deepwiki
description: "External KB source — deep-read a LOCKED GitHub repo/package via DeepWiki MCP (structure, public API, version diffs, hidden constraints). Entry: EVEN a clear single-source signal goes through kb-routing FIRST — single-source is a dispatch verdict, not a bypass ticket; kb-routing announces the chain (single-hop or multi-source) then dispatches here; direct invocation is the exception and must carry its own announcement; registry entry external_sources.deepwiki governs enabled/recall; requires mcp:deepwiki mounted in session. Do NOT use for ecosystem discovery (kb-websearch) or quick signature lookup (kb-ext-context7)."
---

# KB Ext: DeepWiki（外部源 · 已锁定仓库深读）

薄皮源 skill：只含本源专属配方；公共协议见 [`docs/external-sources-protocol.md`](../docs/external-sources-protocol.md)，开关在注册表。

## 注册表条目

`node skills-def/kb/helper/kb-resolve.mjs external_sources.deepwiki` —— probe=mcp:deepwiki：**会话态探测**，调度时查当前工具列表/ToolSearch 是否挂载该 server；未挂载 → `⏭跳过(MCP未挂载)`（装回指引见 `skills-def/INSTALL.md` 外部源段）。

## 调用宣告（第一动作）

`**[kb-ext-deepwiki]** 信号"这个仓库的 API 边界" → ①research-first 查沉淀 ②read_wiki_structure 定位 ③ask_question 收口`

## 配方

1. recall=research-first：先查 `${research}` 已沉淀，命中即不重读。
2. **只用于已锁定目标**（仓库/包名已确定），不做广域发现；典型问法：源码结构、公开 API、使用方式、职责边界、版本差异、隐藏约束。
3. 工具顺序：`read_wiki_structure`（定位主题）→ `read_wiki_contents` / `ask_question`（收口具体问题）。
4. 已知盲区：目标仓库未被索引时（如 `earendil-works/pi-mono`）→ 报 `⏭跳过(未索引)`，回退 kb-ext-context7 或本地源码。
5. 信源等级上限 S2（AI 生成的源码摘要，强结论需回源码复核）。

## 边界

- 只检索就地消费为主；需留档按共享协议 Persist 段沉淀。
- 生态发现/热度判断 → kb-websearch；函数签名速查 → kb-ext-context7。
