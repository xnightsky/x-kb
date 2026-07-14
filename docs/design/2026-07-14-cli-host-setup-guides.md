---
status: approved
date: 2026-07-14
---

# CLI 按 AI Coding 宿主拆分接入指南（设计）

## 一句话

把现有按“有 hooks / 无 hooks”混写的 CLI 接入教程，重组为“公共接入基础 + Claude Code + Pi + CLI-only 宿主”四层结构；分类依据是 **x-kb 是否提供原生适配器**，不是宿主产品本身是否具备 hooks。

## 背景与问题

当前 `docs/guide/cli/install.md` 同时承担 CLI、Claude Code 插件和 Pi extension 安装，`setup.md` 又同时描述公共拓扑、CC hooks 与纯 CLI 降级。读者必须先理解 x-kb 内部接入形态，才能判断自己该读哪一段。

现有说明还与实现发生漂移：

- CC 当前只在 `SessionStart` 注入一次菜单，不再通过 `UserPromptSubmit` 每回合重注。
- CC 的 hook 事件是 `SessionStart`、`PreToolUse(Bash)`、`Stop`。
- Pi 通过进程内 extension 的 `context` 与 `agent_end` 事件工作，不应笼统称为 CC 式 hooks。
- Pi 没有 CC 的 `PreToolUse` 物理硬闸，也没有当前 CC 的 flow 停滞催办。
- CC 插件包当前只携带路由状态命令；仓根 `.claude/commands/` 中的 on/off/trace 命令不会随插件复制到消费仓。
- Codex 产品本身具备 hooks，但 x-kb 当前没有 Codex adapter。因此应称为“x-kb 未原生适配”，而不是“Codex 无 hooks”。

## 目标

1. 用户先完成一次公共 CLI 与拓扑接入，再按宿主进入唯一对应的指南。
2. CC、Pi 与 CLI-only 三条路径分别陈述真实能力，不用最低公分母模糊差异。
3. Codex 用户可以在“手动首次注入、全局提示词、项目提示词”三种方式中明确选择。
4. 保留 `setup.md` 旧入口，避免既有链接失效。
5. 宿主能力说明能直接对照当前 adapter 源码，减少再次漂移。

## 非目标

- 不新增或修改 CC、Pi、Codex adapter。
- 不补齐 CC 插件缺失的 slash 命令。
- 不为更多 AI Coding 宿主承诺原生适配。
- 不改变 CLI、topology、flow 或 extension 的运行行为。
- 不引入任何消费方项目名、路径或专属配置。

## 文件布局

```text
docs/guide/cli/
├── quickstart.md
├── install.md
├── setup.md
├── setup/
│   ├── claude-code.md
│   ├── pi.md
│   └── cli-only.md
├── concepts.md
├── commands.md
├── standalone.md
├── internals.md
└── consumer-topology/
    ├── README.md
    ├── config-model.md
    ├── do-and-dont.md
    ├── mechanics-gotchas.md
    └── worked-example.md
```

## 页面职责

### `install.md`

只负责 CLI 包本身：全局安装、全局链接、临时调用、验证与卸载。CC 插件与 Pi extension 的安装、升级、卸载全部迁到宿主页。

### `setup.md`

作为所有宿主共享的接入入口，包含：

1. 安装 CLI 的链接。
2. 创建运行时 `.kb-topology.yaml`。
3. 配置 `${X_KB_HOME}`、按需使用 `X_KB_DIR`。
4. 运行 `x-kb validate`。
5. 说明 `enable` / `disable` 总闸。
6. 展示宿主能力矩阵并导航到三篇宿主页。

不再在此页重复任何宿主安装命令或事件细节。

### `setup/claude-code.md`

包含项目级插件安装、真实 hook 事件、运行机制、当前随包命令、升级缓存陷阱、卸载和验证。明确菜单只在 `SessionStart` 注入一次，硬闸只针对标准 `x-kb flow next`，Stop 负责路由债与 flow 停滞催办。

### `setup/pi.md`

包含项目级 extension 安装、`context` 首次菜单注入、`agent_end` 路由债累计、下次 `context` 注入提醒、交互态 slash 命令、升级、卸载和验证。明确没有 CC 式物理硬闸与 flow 停滞催办。

### `setup/cli-only.md`

面向 Codex 以及其他 x-kb 尚未提供原生 adapter 的 AI Coding 宿主。包含三种启动方式：

1. **手动首次注入**：用户在每个新会话发送一次启动提示词。
2. **全局提示词**：以 Codex 为例写入 `~/.codex/AGENTS.md`；必须在 x-kb 未安装、仓库未接入或场景输出为空时静默跳过。
3. **项目提示词（推荐）**：以 Codex 为例写入仓库根 `AGENTS.md`，只对已接入项目生效。

三种方式都让 AI 主动执行 `x-kb scenarios`，按语义选场景，再执行 `x-kb scenario <id>` 并逐跳消费。该页明确主动召回可能漏跑，且没有 adapter 提供的自动菜单、物理硬闸或回合末提醒。

## 宿主能力矩阵

| 能力 | Claude Code | Pi | Codex / 其他 CLI-only 宿主 |
|---|---|---|---|
| x-kb 接入方式 | 项目级插件 | 项目级 extension | CLI + 用户提示词 |
| 场景菜单 | `SessionStart` 注入一次 | 首次 `context` 注入一次 | 用户首次注入或持久规则触发 |
| flow 物理硬闸 | `PreToolUse(Bash)` | 不支持 | 不支持 |
| 路由债提醒 | `Stop` | `agent_end` 后在下次 `context` 注入 | 不支持 |
| flow 停滞催办 | 支持 | 不支持 | 不支持 |
| 宿主命令 | 当前随包仅路由状态命令 | status/on/off/trace | 直接运行 `x-kb` |
| 触发可靠性 | 原生事件驱动 | 原生事件驱动 | 依赖提示词，可能漏跑 |

## 事实来源

| 说明 | 当前真相源 |
|---|---|
| CC 已注册事件 | `extension/claude/hooks/hooks.json` |
| CC 事件行为 | `extension/claude/kb-debt-hook.mjs`、`extension/claude/kb-hook-events.mjs` |
| CC 随包命令 | `extension/claude/commands/` |
| Pi 事件与命令 | `extension/pi/index.mjs` |
| CLI 动词与门控 | `cli/kb-cli.mjs`、`x-kb skills get core` |
| Codex AGENTS 加载 | OpenAI Codex 官方 AGENTS.md 文档 |

## 迁移范围

- 新增 `setup/claude-code.md`、`setup/pi.md`、`setup/cli-only.md`。
- 重写 `setup.md` 为公共步骤与宿主入口。
- 从 `install.md` 移除 extension 安装与升级细节。
- 更新 `quickstart.md`，让新用户按 `install.md` → `setup.md` 进入。
- 修正 `commands.md` 对 CC slash 命令的过度承诺。
- 检查 `docs/guide/cli/` 内所有指向旧章节锚点的链接并迁移。

## 验收标准

1. 三篇宿主页都能从公共 `setup.md` 进入，并独立完成对应接入与验证。
2. CC 文档只描述 `SessionStart`、`PreToolUse`、`Stop`，不再声称每回合重注。
3. Pi 文档只承诺实现中存在的事件、命令与能力。
4. CLI-only 页同时提供手动首次注入、全局提示词、项目提示词模板。
5. 文档统一使用“x-kb 原生适配 / CLI-only”，不把宿主 hooks 能力与 x-kb adapter 支持混为一谈。
6. 新旧 Markdown 相对链接全部可解析。
7. `pnpm run check` 通过。
8. 搜索确认不再存在已知失真表述。

## 风险与后续

- `extension/README.md` 与插件 manifest 仍可能保留 slash 命令的过度描述；它们不在本轮 `docs/guide/cli` 重组范围内，应另立实现或对账任务处理。
- CLI-only 依赖模型遵循提示词，无法达到 adapter 事件注入的确定性；文档必须持续保留该限制。
- 新宿主未来即使本身支持 hooks，也只有在 x-kb 提供并验证 adapter 后，才能从 CLI-only 迁入原生适配列表。
