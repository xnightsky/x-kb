---
status: completed
date: 2026-07-17
type: plan
title: CLI 插件发现实施计划
description: 以 TDD 落地 PATH 插件扫描、plugins list 输出和用户文档。
tags:
  - cli plugin plan
timestamp: 2026-07-17T01:01:01Z
sha256: 134915848beb4d1302147959cbd0aad937528202c0872b310084d470bf4fb8b3
---

# CLI Plugin Discovery Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 新增显式的 `x-kb plugins list [--json]`，安全列出当前 PATH 可发现插件，同时保持普通 help 静态。

**Architecture:** 扩展现有外部子命令解析库，提供不执行插件的纯扫描/归并函数；独立 command 模块负责参数和输出，统一入口只做内置优先分发与 help 提示。发现结果以 PATH 顺序为真相，并显式表达遮蔽及内置冲突。

**Tech Stack:** Node.js ESM、`node:fs`/`node:path`、现有自制测试 harness、pnpm。

---

## Chunk 1: 扫描契约与实现

### Task 1: PATH 插件扫描器

**Files:**
- Modify: `cli/lib/kb-cli-subcmd.mjs`
- Modify: `tests/cli-subcmd.test.mjs`

- [ ] 在 `tests/cli-subcmd.test.mjs` 增加 POSIX 有效/不可执行、空 PATH、跨目录同名遮蔽用例。
- [ ] 增加 Windows `PATHEXT`、同目录多 shim 归并、跨目录遮蔽用例。
- [ ] 增加内置命令重名为 `blocked-by-builtin` 的用例。
- [ ] 运行 `pnpm run test:cli-subcmd`，确认新用例先失败。
- [ ] 在 `kb-cli-subcmd.mjs` 实现注入 fs/platform/env 的 `listPluginExecutables()` 纯函数。
- [ ] 运行 `pnpm run test:cli-subcmd`，确认扫描矩阵通过。

## Chunk 2: CLI 与用户输出

### Task 2: `plugins list` 命令

**Files:**
- Create: `cli/commands/kb-plugins.mjs`
- Modify: `cli/kb-cli.mjs`
- Modify: `tests/cli.test.mjs`

- [ ] 增加 help 静态提示测试，断言默认 help 不依赖扫描结果。
- [ ] 增加 `plugins list` 文本空态、有效态和告警态测试。
- [ ] 增加 `plugins list --json` 可解析输出及未知参数/子命令退出码测试。
- [ ] 运行 `pnpm run test:cli`，确认新用例先失败。
- [ ] 实现 command 参数解析与文本/JSON 渲染。
- [ ] 在统一入口把 `plugins` 作为内置命令接线，保持内置优先且不写 sync marker。
- [ ] 更新静态 help 与未知命令可用列表。
- [ ] 运行 `pnpm run test:cli` 与 `pnpm run test:cli-subcmd`，确认通过。

## Chunk 3: 文档与闭环

### Task 3: 用户指南和验证

**Files:**
- Modify: `docs/guide/cli/plugins.md`
- Modify: `docs/guide/cli/commands.md`
- Modify: `docs/design/2026-07-16-cli-external-subcommand-plugin.md`

- [ ] 在旧设计的未来能力说明处链接本设计，不改写历史决策。
- [ ] 文档说明“PATH 可发现”与“包管理器已安装”不是同一概念。
- [ ] 文档说明列表不执行 manifest，以及重复、内置冲突、Windows shim 的展示语义。
- [ ] 用 `x-basalt meta apply llm-wiki ... --refresh-derived` 更新本次文档元数据。
- [ ] 运行 `git diff --check`。
- [ ] 运行 `pnpm run test:cli-subcmd`、`pnpm run test:cli`。
- [ ] 清空 `X_KB_DIR` 后运行 `pnpm run check`，确认不新增基线失败；记录既有 Windows `test:inspect` 路径断言。

## 完成记录

- `pnpm run test:cli-subcmd`：22 passed，0 failed。
- `pnpm run test:cli`：82 ok，0 failed。
- 真实 Windows PATH smoke test：发现 `graph`、`sync`、`version` 三个插件，无告警。
- `pnpm run check` 连续两次在 `test:plugin-graph-server` 报告 4/4 通过后触发 Node 24/libuv `UV_HANDLE_CLOSING` 进程断言；紧邻的 `test:plugin-sync` 单跑 70/70。把全部 feature 改动 stash 后，纯 `origin/main@476ff78` 在同环境同样复现该断言，确认是主线既有聚合运行时故障，不是本功能回归。
