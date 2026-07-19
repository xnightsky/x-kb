# 在你的仓库里接入 x-kb

本页只做所有 AI Coding 宿主共享的接入：让目标仓能够运行 x-kb、加载运行时 topology，并通过总闸控制召回。公共步骤完成后，再选择当前宿主的专页；x-kb 已原生适配 Claude Code、Pi、Codex 与 Kimi Code，尚未适配的宿主走通用 CLI 指南。

x-kb 是上游、与消费仓无关的工具。目标仓的场景、业务节点和规则都留在目标仓自己的运行时 topology 与规则文件中。

## 接入流程

```text
安装 CLI → 创建运行时 topology → validate / enable → 选择宿主接入
                                                    ├─ Claude Code 插件
                                                    ├─ Pi extension
                                                    ├─ Codex plugin + hooks 信任
                                                    ├─ Kimi Code 插件
                                                    └─ 未适配宿主：CLI + 持久规则
```

## 1. 安装 CLI

优先按 [`install.md`](install.md) 全局安装：

```bash
npm install -g .
x-kb --help
```

如果 x-kb 以源码形式 vendored 在目标仓，也可以直接运行源码入口，例如：

```bash
node skills-def/kb/cli/kb-cli.mjs <动词>
```

下文统一写成 `x-kb <动词>`；源码入口的参数与行为相同。

## 2. 起底运行时 topology

路由数据源是运行时 `.kb-topology.yaml`。它是每台机的本地状态，不提交到 git；通过 `extends` 继承 x-kb 的 base topology。

x-kb 当前没有 `init` 动词。先记住 x-kb 源码根，再复制 example：

```bash
XKB=/path/to/x-kb

# 在目标仓根执行
cp "$XKB/.kb-topology.example.yaml" .kb-topology.yaml
```

example 默认的相对 `extends` 只适用于 base 与运行时文件同目录。消费仓应改用 x-kb 内置变量：

```yaml
extends: ${X_KB_HOME}/.kb-topology.base.yaml
```

`${X_KB_HOME}` 由正在运行的 x-kb 二进制自动定位，不是 shell 环境变量，也不需要写死安装路径。

如果不希望运行时文件位于仓根，可以设置 `X_KB_DIR` 指向一个已 gitignore 的目录；所有 CLI 读写动词会改为使用 `$X_KB_DIR/.kb-topology.yaml`。

## 3. 验证并开启总闸

先校验展开后的完整 topology：

```bash
x-kb validate
```

校验通过后按需控制召回总闸：

```bash
x-kb enable        # cli.enable:true，允许场景召回
x-kb disable       # cli.enable:false，召回面完全静默
```

总闸对所有宿主一视同仁：`cli.enable:false` 时，`x-kb scenarios` 输出为空，`scenario` / `attention` 等召回面静默；`validate`、`flow`、`chain`、`node` 等维护能力仍可使用。

`x-kb skills` 是 CLI 自说明入口，不受总闸影响：

```bash
x-kb skills get core
```

## 4. 选择 AI Coding 宿主

分类依据是 **x-kb 是否提供已验证的原生 adapter**，不是宿主产品本身是否拥有 hooks。

| 能力 | Claude Code | Pi | Codex | Kimi Code | 其他未适配宿主 |
|---|---|---|---|---|---|
| x-kb 接入方式 | 项目级插件 | 项目级 extension | 用户级插件 | 用户级插件 | CLI + 持久规则/用户提示词 |
| 场景菜单 | `SessionStart` 注入一次 | 首次 `context` 注入一次 | `SessionStart` 注入一次 | 首个 `UserPromptSubmit` 注入一次 | 用户首次注入或持久规则触发 |
| flow 物理硬闸 | `PreToolUse(Bash)` | 未实现 | `PreToolUse(Bash)` | `PreToolUse(Bash)` | 未实现 |
| 路由债提醒 | `Stop` | `agent_end` 后在下次 `context` 注入 | `Stop`，必要时一次 continuation | 未实现 | 未实现 |
| flow 停滞催办 | 已实现 | 未实现 | 已实现 | 未实现 | 未实现 |
| 状态/开关 | 直接运行 `x-kb` | 直接运行 `x-kb` | 直接运行 `x-kb` | 直接运行 `x-kb` | 直接运行 `x-kb` |
| 启用要求 | 安装并启用插件 | 安装 extension | 安装后在 `/hooks` 审查并信任，再新开线程 | 安装后 `/reload` 或新开会话 | 依赖持久规则，可能漏跑 |
| 当前触发方式 | 原生事件驱动 | 原生事件驱动 | 原生事件驱动 | 原生事件驱动 | 依赖规则和模型判断，可能漏跑 |

按宿主继续：

- [Claude Code](setup/claude-code.md)：安装项目级插件，获得 SessionStart 菜单、flow 硬闸与 Stop 检查。
- [Pi](setup/pi.md)：安装项目级 extension，获得 context 菜单与 agent_end 路由债。
- [Codex](setup/codex.md)：安装用户级 plugin，在 `/hooks` 审查并信任三类 hooks，然后新开线程验证。仅当所在仓维护了有效且启用的仓内运行时 topology 时才生效。
- [Kimi Code](../../../extension/README.md)：安装 per-user 插件，获得首回合 bootstrap 与 PreToolUse flow 硬闸；当前没有路由债提醒。
- [其他未适配宿主](setup/cli-only.md)：由用户手动首次注入，或写入宿主官方支持的持久规则。

同一仓只需选择当前实际使用的宿主路径。已安装并启用原生 adapter 时，不必再额外写一份主动召回提示词。

## 后续：配置消费方 topology

公共接入只提供 base 能力。要加入消费仓自己的场景 alias、业务节点或 flow，继续阅读 [`consumer-topology/`](consumer-topology/README.md)。

配置完成后至少运行：

```bash
x-kb validate
x-kb scenarios
x-kb scenario <id> --json
```

第一条验证合并后的 topology；后两条确认场景能被列出，并返回预期编排链与唯一 `next_action`。
