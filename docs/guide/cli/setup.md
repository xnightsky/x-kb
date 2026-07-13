# 在你的仓库里接入 x-kb（消费方配置）

这篇教程带你从零把 x-kb 接进一个仓库，直到「会话里能召回候选场景库」。

x-kb 有**两种玩法**，区别只在「场景召回怎么被触发」：

- **玩法 A · CLI + hooks（首选）**：装 extension，hook 在会话事件里**确定性自动注入**场景菜单。
- **玩法 B · 纯 CLI，无 hooks（降级）**：不装 extension，靠 `CLAUDE.md`/`AGENTS.md` 提示词让 AI **主动**召回。会漏、不保证，仅在装不了 hook 时用。

**能装 hook 就用 A。** 下面先做两种玩法都要的公共步骤，再分开讲 A / B。

x-kb 本身**宿主无关**——不含任何具体仓库的专属信息，下面每步都是通用动作。

> **命令怎么读——先说清两个会变的东西，后面每步不再重复解释：**
>
> 1. **CLI 入口有两套等价写法，本教程不强制你用哪套**，正文统一写 `x-kb <动词>`：
>    - **global 套**：把 x-kb 全局装一次（`npm install -g .`），此后任意仓直接 `x-kb <动词>`。
>    - **project 套**：不全局装，用 x-kb 源码里的入口 `node skills-def/kb/cli/kb-cli.mjs <动词>`（x-kb vendored 进消费仓时的惯例位置）。
>
>    看到 `x-kb <动词>` 就按你的套子替换，两者行为完全一致。
>
> 2. **`cp 拓扑` 和 `装 extension` 的路径 = x-kb 源码所在位置**，随你怎么放 x-kb 而变：
>    - 在 **x-kb 源仓**里 → 都在仓根（`./extension`、`.kb-topology.example.yaml`）。
>    - 在**消费仓**里 → 消费仓通常**不含** x-kb 源码（全局装最常见），路径得指向你那份 x-kb 检出 / 全局包；若把 x-kb vendored 成子目录（如 `skills-def/kb/`），就用那个前缀。**别照抄 `./`**——消费仓根下没有 `extension/`。
>
>    每处的具体写法见下面对应步骤。

---

## 公共步骤（A / B 都要）

### 1. 装 CLI

按上面「CLI 入口」二选一：

- **global**：在 x-kb 源仓根 `npm install -g .`（pnpm / npx 等备选见 [`install.md`](install.md)），此后 `x-kb <动词>` 全局可用。
- **project**：不装，直接 `node skills-def/kb/cli/kb-cli.mjs <动词>` 调（x-kb vendored 在消费仓时）。

跑通 `x-kb --help`（或 project 形式）即算 CLI 就位。

### 2. 起底运行时拓扑

路由数据源是运行时文件 `.kb-topology.yaml`（每台机一份、不入 git、gitignore，靠 `extends` 继承 base）。**没有 `init` 动词**——起底 = 一次 `cp` + 一处 `extends` 修正：

```bash
# 目标永远是「运行时文件」：消费仓根的 .kb-topology.yaml（或 $X_KB_DIR 目录里）。
# 先记住 x-kb 源码位置（装 extension 时复用同一个 $XKB）：
XKB=/path/to/x-kb            # 全局装 / 独立检出：填你的 x-kb 检出路径
# XKB=$(pwd)/skills-def/kb   # 若 x-kb vendored 进本仓
# XKB=$(pwd)                 # 若你此刻就在 x-kb 源仓里

cp "$XKB/.kb-topology.example.yaml" .kb-topology.yaml
```

拷出来的头一行是 `extends: .kb-topology.base.yaml`——**相对路径，只在 base 与运行时文件同目录时成立**。消费仓里 base 不在仓根，把它改成 x-kb 的**拓扑内置变量**（注意：这是 x-kb 自己解析的 `${X_KB_HOME}`，跟上面 shell 的 `$XKB` 是两回事），免写死绝对路径、换机也不用改：

```yaml
extends: ${X_KB_HOME}/.kb-topology.base.yaml   # ${X_KB_HOME}=正在跑的 x-kb 安装根，x-kb 自动上溯（非 shell 变量）
```

改完只跑一条只读校验（它会展开 extends、校验合并后的整体）：

```bash
x-kb validate                      # ✓ 确认合并后的拓扑完整
```

> 不想让 `.kb-topology.yaml` 落在仓根、污染工作区？设全局 env `X_KB_DIR` 指向一个已 gitignore 的目录，运行时文件就落到 `$X_KB_DIR/.kb-topology.yaml`，所有读写动词跟着走。
>
> 起底只是空壳。真正的活是**往这份增量里织领域知识**——加场景 alias、填实 base 的抽象槽、自建 flow。那是一整册心得，见 [`consumer-topology/`](consumer-topology/README.md)（`${X_KB_HOME}` / `X_KB_DIR` / 合并语义细节在 [`config-model.md`](consumer-topology/config-model.md)）。

### 3. 总闸 kb-on / kb-off

```bash
x-kb enable        # /kb-on ：开启路由召回
x-kb disable       # /kb-off：完全静默，不再召回任何场景
```

总闸的门控对 A / B **一视同仁**：`x-kb scenarios` 在 `cli.enable:false`（kb-off）时短路返回空（`0` 行 / `[]`）。所以无论哪种玩法，都**无需在别处判断 enable**——kb-off 自动静默。

> 一个例外：`x-kb skills`（自说明书，教你怎么用 CLI）**不受总闸影响、也不经任何自动注入**。即便 kb-off，你和 AI 照样能 `x-kb skills get core` 查用法。

---

## 玩法 A：CLI + hooks（首选）

### 装 extension

x-kb 的 `extension/`（core + Claude 插件 + Pi 扩展）注册 hooks 与 `/kb-on` `/kb-off` 等 slash 命令，**只支持项目级、每台机装一次**（配置落 gitignored 的 `.claude/settings.json`，不入库）。

**完整装/卸/升级命令见 [`install.md`](install.md) 的「extension 安装」节（升级有坑：改了源必须 bump `plugin.json` 版本号，否则 CC 吃旧缓存）。** 这里只提最容易踩的坑：`--scope project` 绑**你当前所在的仓**，所以要**先 `cd` 进目标仓**再装；而 `cd` 走后 `./extension` 就不再指向 x-kb 了——得先在 x-kb 目录 `XKB=$(pwd)` 把它记进 shell 变量，再用 `"$XKB/extension"`（`./extension` 只在 CWD=x-kb 源仓时能用）。

装完，hook 挂在四个事件：`SessionStart`、`UserPromptSubmit`、`PreToolUse(Bash)`、`Stop`——各干什么见下一节。

### 运行时行为：hook 在四个事件上各干什么

装完 extension、总闸一开，下一个会话起，四个事件各司其职（都由同一个 adapter 分发，**恒不阻塞会话**，只在「真有东西要说」时才注入）：

| 事件 | 触发时机 | hook 干什么 | 默认 |
| --- | --- | --- | --- |
| `SessionStart` | 会话开始 | 跑 `x-kb scenarios --json`，把**轻量场景菜单**作为 `additionalContext` 确定性注入 | 开（kb-off 时注入空、静默） |
| `UserPromptSubmit` | 每次你发话 | 同上——**每回合重注一次**，不靠 AI 记性 | 同上 |
| `PreToolUse(Bash)` | 跑 Bash 命令前 | **仅当**命令是 `x-kb flow next` **且**当前 flow 卡在未过的硬闸节点时，**拒绝**并提示先 `run-node <node>` 过闸；其它命令一律放行 | 开（无 flow 时天然静默） |
| `Stop` | 回合末 | 扫活跃 flow 实例：**连续多回合停在同一节点未推进** → 催办「实例挂着未推进，去 pump / abort」 | 催办**开**（`KB_FLOW_NUDGE=0` 关）；另有一档 staleness 提醒默认**静默**（`KB_DEBT_EMIT=1` 开） |

**前两个是召回**（把场景菜单摆到模型眼前），**后两个是护栏**（硬闸挡住跳步的 `flow next`、催办救回挂死的链路）。

#### 召回（SessionStart / UserPromptSubmit）

注入的是一份**轻量场景菜单**（省 token 的陈述句，模型看得见、你在聊天界面看不见）。你手动跑 `x-kb scenarios`，看到的就是这份菜单的内容：

```bash
x-kb scenarios
```
```text
implement-feature   实现功能
tech-selection      技术选型 / 调研
write-plan          写执行计划
fix-bug             修 Bug
...
```

AI 拿到菜单后按语义自选场景，再 `x-kb scenario <id>` 展开成编排链逐跳执行。**选哪个是 AI 的语义判断，CLI 只把菜单和链路确定性地摆出来**——这是 x-kb 的分工底线。kb-off 后 hook 注入零场景，完全静默。

#### 护栏（PreToolUse / Stop）

这两条只在你**真的在跑多跳 flow**（`x-kb flow start …`）时才有戏；不碰 flow 的普通会话完全感知不到：

- **PreToolUse 硬闸**：flow 走到带闸门的节点、还没过闸就想 `flow next`，hook 直接拦下并让你先 `run-node <node>` 记下 gate 凭据。它**只拦这一种命令**，诊断、修复、别的工具一概放行。
- **Stop 催办**：某个 flow 实例连续几个回合没推进（多半是断链忘了），回合末提醒你去 pump（`flow next` / `amend`）或 `abort` 清链。嫌吵用 `KB_FLOW_NUDGE=0` 关。

> 硬闸 / 闸门 / `run-node` 的确切语义与动词全集，以 `x-kb skills get core` 现打印的为准，别在别处另抄一份。

---

## 玩法 B：纯 CLI，无 hooks（降级）

> ⚠️ **本节专用于「没装 / 装不了 extension」的宿主，不与玩法 A 叠加。** 只要按玩法 A 装了 hook，召回就是确定性自动的，**不要**再在提示词里写召回指令——那是多余且误导。**装了 hook 就跳过本节。**

无 hook 时，退而求其次：在宿主的 `CLAUDE.md` / `AGENTS.md` 里写一条常驻指令，靠 AI 记得主动召回场景库：

```markdown
## KB 路由
接到新任务、或进入新阶段时，先跑 `x-kb scenarios` 召回候选场景库：
- 有输出 → 按语义选一个 → `x-kb scenario <id>` 展开编排链逐跳执行；
- 输出为空 → 忽略（说明路由未启用，别打扰）。
```

指令只需写成「跑一下，空就跳过」——kb-off 时 `scenarios` 短路返回空，总闸门控由 CLI 兜底（见公共步骤 3），不必在提示词里自己判 enable。

**局限**：触发靠「提示词强度」，AI 可能漏跑，不像 hook 那样每回合确定性注入。所以这是降级方案，**能 hook 就回到玩法 A**。

---

## 小结

| | 玩法 A · CLI + hooks | 玩法 B · 纯 CLI 无 hooks |
|---|---|---|
| 层级 | ✅ 首选 | ⤵ 降级（无 hook 时） |
| 装 extension | 要 | 不要 |
| 召回触发 | hook **自动**注入（确定性） | AI 按提示词**主动**跑（可能漏） |
| enable 门控 | `scenarios` 短路（自动） | `scenarios` 短路（自动） |

公共步骤（装 CLI / 起底拓扑 / 总闸）两者一致；**差别只在召回接法**。想深入：路由决策表看 [`concepts.md`](concepts.md)，动词全集看 [`commands.md`](commands.md)，或 `x-kb skills get core`。
