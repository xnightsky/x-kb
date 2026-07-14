# Codex 与其他 CLI-only 宿主接入

本页面向 x-kb **尚未提供原生 adapter** 的 AI Coding 宿主。Codex 当前属于这一类：Codex 产品本身具备自己的扩展与 hooks 能力，但 x-kb 尚未提供对应 adapter，因此接入方式仍是 CLI + 用户提示词。

## 适用范围与边界

CLI-only 接入可以完整使用 `scenarios`、`scenario`、`flow`、`run-node`、`enable`、`disable` 等确定性能力，但没有 x-kb adapter 提供的：

- 会话事件自动菜单注入；
- `PreToolUse` 物理硬闸；
- 回合末路由债提醒；
- flow 停滞催办；
- x-kb 宿主命令。

触发依赖用户首次提示或持久规则，AI 可能漏跑。因此分类名是“x-kb 未原生适配”，不是断言宿主本身没有 hooks。

## 前置条件

先完成公共 [`setup.md`](../setup.md)：

1. `x-kb --help` 可运行。
2. 目标仓已有运行时 `.kb-topology.yaml`。
3. `x-kb validate` 通过。
4. `x-kb enable` 已开启路由总闸。

## 方式一：每个会话手动首次注入

不写任何持久规则。每次新会话由用户先发送下面这段提示词：

```markdown
本会话使用 x-kb 做仓库知识路由。接到新任务或进入新阶段时，先运行 `x-kb scenarios`：
- 命令不存在、报拓扑未接入或输出为空：静默跳过；
- 有输出：按语义选择一个场景，运行 `x-kb scenario <id> --json`，原样执行返回的 `next_action` 并逐跳推进。
```

适合临时试用或不希望改规则文件的仓库。缺点是每个新会话都要由用户重复发送。

## 方式二：Codex 全局提示词

把以下内容加入 `~/.codex/AGENTS.md`，让该用户启动的 Codex 会话都获得 x-kb 启动规则：

```markdown
## x-kb 路由

接到新任务或进入新阶段时，先运行 `x-kb scenarios`：
- 命令不存在、报拓扑未接入或输出为空：静默跳过，不影响当前任务；
- 有输出：按语义选择一个场景，运行 `x-kb scenario <id> --json`，原样执行返回的 `next_action` 并逐跳推进。
```

全局规则适合大多数仓库都已安装 x-kb 的个人环境。静默跳过分支不可省略，否则未接入仓库会产生无意义报错。

Codex 启动时只构建一次 AGENTS 指令链；修改全局规则后需要新开会话。

## 方式三：Codex 项目提示词（推荐）

把以下内容加入已接入仓库根目录的 `AGENTS.md`：

```markdown
## x-kb 路由

接到新任务或进入新阶段时，先运行 `x-kb scenarios`：
- 命令不存在、报拓扑未接入或输出为空：静默跳过；
- 有输出：按语义选择一个场景，运行 `x-kb scenario <id> --json`，原样执行返回的 `next_action` 并逐跳推进。
```

项目规则只影响该仓库，团队成员也能看到接入约定，噪声和误触发最少，因此是推荐路径。若目录下还有更近的 `AGENTS.override.md` 或嵌套规则，Codex 会按自身规则优先级合并；修改后同样需要新开会话。

## 其他 AI Coding 宿主

将同一段规则写入该宿主**官方支持**的全局或项目持久提示词入口。不同产品的文件名、作用域和加载时机不同，本仓不猜测也不维护未适配宿主的私有约定。

若宿主没有持久提示词入口，就使用“每个会话手动首次注入”。即使宿主自身支持 hooks，在 x-kb 提供并验证专用 adapter 前，也仍按 CLI-only 方式接入。

## 日常使用

没有原生 adapter 时，完整主动链路是：

```bash
# 1. 召回候选场景
x-kb scenarios

# 2. AI 按任务语义选定场景后取得唯一下一动作
x-kb scenario <id> --json

# 3. 原样执行 next_action；若启动 flow，按每次 dispatch 给出的命令推进
x-kb flow next --on <instance> --result "<本跳结论>" --print
```

需要查看当前是否有门控、催办或菜单载荷时，可主动运行：

```bash
x-kb attention --json
```

`attention` 只做确定性计算；没有宿主 adapter 时，它不会自行注入或拦截任何操作。

## 验证

1. 在目标仓运行 `x-kb validate`，应通过。
2. 运行 `x-kb enable` 后执行 `x-kb scenarios`，应输出候选场景；若为空，检查运行时拓扑和总闸。
3. 手动注入：新开会话并发送模板，确认 AI 在新任务开始时主动运行 `x-kb scenarios`。
4. Codex 持久规则：新开 Codex 会话，让它概述当前加载的 x-kb 指令，确认来自全局或项目 `AGENTS.md`。
5. 运行 `x-kb disable` 后再测试，AI 应在场景输出为空时静默继续当前任务。

Codex 的 AGENTS 加载层级与验证方式以 [OpenAI 官方说明](https://learn.chatgpt.com/docs/agent-configuration/agents-md.md) 为准。
