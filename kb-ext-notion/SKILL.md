---
name: kb-ext-notion
description: "External KB source — personal/project Notion knowledge via ntn CLI (Notion CLI, Beta). COMMITTED DEFAULT DISABLED (external_sources.notion enabled:false); only usable when the local gitignored .kb-manifest.yaml flips it on AND cli:ntn probes OK on PATH. Entry: EVEN a clear single-source signal goes through kb-routing FIRST — single-source is a dispatch verdict, not a bypass ticket; kb-routing announces the chain (single-hop or multi-source) then dispatches here; direct invocation is the exception and must carry its own announcement. Do NOT use for public-web knowledge (kb-websearch)."
---

# KB Ext: Notion（外部源 · 个人/项目 Notion 知识，默认关闭）

薄皮源 skill：只含本源专属配方；公共协议见 [`docs/external-sources-protocol.md`](../docs/external-sources-protocol.md)，开关在注册表。

## 注册表条目

`node skills-def/kb/helper/kb-resolve.mjs external_sources.notion` —— **提交默认 `enabled:false`**（个人工作流源，不是所有人都用）；本地 gitignore 外的根 `.kb-manifest.yaml` 翻 `true` 才参与调度。probe=cli:ntn：PATH 探测（`ntn --version`），kb-doctor 可脚本化代探。

## 调用宣告（第一动作）

`**[kb-ext-notion]** 信号"查我 Notion 里的 X" → ①探测 ntn ②检索页面 ③产出摘要+S2`

## 配方

1. 先确认注册表 enabled=true 且 `ntn` 在 PATH，任一不满足 → `⛔禁用(enabled:false)` / `⏭跳过(cli:ntn 不在 PATH)`。
2. 用 `ntn` CLI 检索/读取目标页面或数据库（Beta 工具，命令面以 `ntn --help` 当次输出为准，不在本文硬编码子命令）。
3. 信源等级上限 S2（私有知识库，可审计但非公开发布）。

## 边界

- 只检索就地消费为主；需留档按共享协议 Persist 段沉淀（注意脱敏）。
- 公网知识 → kb-websearch；不把 Notion 私有内容未脱敏直接写进公开文档。
