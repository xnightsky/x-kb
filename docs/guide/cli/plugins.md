# 外部子命令插件（Git 式）

x-kb 支持像 `git` / `cargo` / `kubectl` 那样的**外部子命令插件**：当你敲 `x-kb <name>` 而 `<name>` 不是 x-kb 内置动词时，x-kb 会在 PATH 上找一个名为 `x-kb-<name>` 的独立可执行体，把活透传给它。插件是独立进程、独立 npm 包，x-kb 核心**不 import 它的代码**——插件崩了压不垮 x-kb。

> 首个参考实现见 [`plugins/x-kb-version`](../../../plugins/x-kb-version)；协议与强制约束的设计真相源见 [`docs/design/2026-07-16-cli-external-subcommand-plugin.md`](../../design/2026-07-16-cli-external-subcommand-plugin.md)。

## 分发规则（用户可见行为）

- **内置优先**：只有 `<name>` 不是内置动词时才找插件；同名插件永远被内置压过。
- **仅显式触发**：只在你敲了某个未命中的 `<name>` 那一刻才查 `x-kb-<name>`；x-kb 启动时**不**扫 PATH。
- **argv git 剥名**：`x-kb version --json` → 插件收到 `["--json"]`（不含 `version`）。所以 `x-kb version --json` 与直接 `x-kb-version --json` 行为完全一致。
- **退出码 / 信号保真**：插件退出码原样成为 x-kb 的退出码；你按 Ctrl+C 会中断插件；插件被信号打死时 x-kb 同信号退出。
- **未命中**：既非内置又找不到 `x-kb-<name>` → 报「未知子命令」并提示对应插件名。

## 看当前有哪些插件

普通 `x-kb --help` 保持静态，不扫描环境；需要查看时显式运行：

```bash
x-kb plugins list
x-kb plugins list --json
```

这里的“可发现”严格指**当前进程 PATH 中存在可调用的 `x-kb-*` 可执行体**，不等同于某个包管理器声称已经安装。列表按 PATH 顺序展示实际生效路径，并诊断：

- 同名插件被更靠前的路径遮蔽；
- 插件名与 x-kb 内置命令冲突，因此永远不会被调用；
- 文件名符合约定但不可执行。

扫描只读取目录和文件属性，**不会执行插件，也不会调用 `--x-kb-plugin-manifest`**。Windows 下 npm 同目录生成的 `.cmd` / `.ps1` 多 shim 会归并为一个插件，不重复展示。

## 装一个插件

插件通过 npm `bin` 暴露 `x-kb-<name>`。开发态用 `npm link` 挂到 PATH：

```bash
cd plugins/x-kb-version
npm link
x-kb version            # 命中插件
x-kb version --json
```

正式分发时，插件作为独立 npm 包全局安装（`npm i -g <pkg>`）即可，只要 `x-kb-<name>` 落到 PATH。

## 写一个插件

最小骨架（照 `plugins/x-kb-version`）：

`package.json`：

```json
{ "name": "@x-kb/<name>", "type": "module", "bin": { "x-kb-<name>": "./bin/x-kb-<name>.mjs" } }
```

`bin/x-kb-<name>.mjs`（`#!/usr/bin/env node` 开头，执行位 755）：读 `process.argv.slice(2)`（已是剥名后的参数）、干活、`process.exit(code)`。

约定：

- 名字 `x-kb-<name>`，`<name>` 限小写字母/数字开头 + 小写/数字/连字符。
- 可选响应 `--x-kb-plugin-manifest`，打印 `{name, version, apiVersion, capabilities}` 供人工诊断；**x-kb 当前不要求、不消费它**。
- 别依赖 x-kb 内部：插件只消费 x-kb 未来提供的稳定只读 JSON 投影（如 `topology inspect`），不 import `cli/lib/*`、不直接解析 `.kb-topology.yaml`。

## Windows 注意

- 插件靠 npm 生成的 `.cmd` / `.ps1` shim 暴露；x-kb 会按 `%PATHEXT%` 探测并用正确方式启动（`.cmd`→`cmd /c`、`.ps1`→PowerShell）。
- 含引号/括号等特殊字符的参数在 Windows `.cmd` 透传的转义 v1 未完全处理；这类调用建议直接用 `x-kb-<name>`。

## 已知边界

- x-kb 入口保留 `--format` / `--json` 形态 token 的全局解析：`--json` 仍会透传给插件，但 `--format tag`（作用于非披露动词）或非法 `--format` 值会被 x-kb 提前拒绝、不到达插件。需要时直接调 `x-kb-<name>` 绕过。
- 插件卡死 / fork 炸弹：x-kb 不设超时（避免误杀 `--open` 等正常长跑）；只保证 fault 隔离（崩溃不连累），不保证 liveness。
- 防递归：`x-kb <name>` → 插件内再触发外部子命令会被深度哨兵拒绝；插件回调 `x-kb chains` 等**内置**动词不受此限。
