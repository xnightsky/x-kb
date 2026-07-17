---
status: approved
date: 2026-07-17
type: design
title: 外部子命令插件发现
description: 定义显式扫描 PATH 的 x-kb plugins list，同时保持默认 help 静态。
tags:
  - cli plugin discovery
timestamp: 2026-07-17T00:49:32Z
sha256: 60ed68f93af47f344e12c1214626455dc870f56fa93929c0d2740392d51d14de
---

# 外部子命令插件发现（设计）

## 决策

保留 `x-kb --help` 的静态、零扫描行为，在 help 中增加一行静态提示；新增内置命令 `x-kb plugins list`，仅在用户显式调用时扫描 `PATH` 中的 `x-kb-*` 可执行体。支持 `--json` 机器输出。

该切口对齐 `kubectl plugin list`：插件安装态仍由 PATH 决定，核心不维护注册表、不 import 插件代码，也不在普通启动时扫描环境。

## 用户契约

```text
x-kb --help
x-kb plugins list
x-kb plugins list --json
```

- help 只展示内置命令与 `plugins list` 提示，不扫描 PATH。
- 文本列表展示插件子命令名、实际生效路径和诊断告警。
- JSON 输出稳定返回 `{ plugins, warnings }`；插件记录包含 `name`、`path`、`status`，被遮蔽记录增加 `shadowedBy`。
- 空列表是成功状态，输出明确说明未发现插件。
- 未知 `plugins` 子命令与非法参数退出码为 2。

## 发现与安全

扫描沿 PATH 顺序逐目录读取文件，只接受 `x-kb-<name>` 且 `<name>` 满足既有 `[a-z0-9][a-z0-9-]*` 契约。

- POSIX：仅列出具备执行权限的文件；同名前项生效，后项标记 `shadowed`。
- Windows：按 `PATHEXT` 识别 `.COM/.EXE/.BAT/.CMD/.PS1` 等候选；npm 同目录生成的多 shim 归并为同一插件，不误报互相遮蔽。
- 与内置命令重名的插件标记 `blocked-by-builtin`，因为永远不会进入外部分发。
- 空 PATH 元素继续忽略，避免把当前目录引入发现面。
- 列表操作绝不执行候选插件，也不调用 `--x-kb-plugin-manifest`。manifest 检查留给未来显式的单插件 inspect 能力。

## 代码边界

- `cli/lib/kb-cli-subcmd.mjs`：复用命名与平台解析规则，新增纯扫描/归并函数；不承担输出。
- `cli/commands/kb-plugins.mjs`：参数解析与文本/JSON 渲染。
- `cli/kb-cli.mjs`：静态 help 提示及 `plugins` 内置分发。
- `tests/cli-subcmd.test.mjs`：跨平台纯扫描矩阵。
- `tests/cli.test.mjs`：入口 help、文本/JSON 与错误契约。

## 非目标

- 不提供插件市场、安装、卸载或更新。
- 不保存“已安装插件”快照；输出始终代表当前进程 PATH 可发现状态。
- 不读取 npm 全局包清单，因为可分发真相源是 PATH，不是单一包管理器。
- 不执行 manifest，不展示插件描述、版本或 capabilities。

## 验收

1. 普通 help 不触发目录扫描，并提示 `x-kb plugins list`。
2. POSIX 与 Windows fixture 能列出有效插件、忽略空 PATH、稳定处理重复与内置冲突。
3. Windows 同目录多 shim 只产生一条有效记录。
4. JSON stdout 可直接解析，诊断不污染 stdout。
5. `pnpm run test:cli-subcmd`、`pnpm run test:cli` 通过；聚合 check 不新增失败。
