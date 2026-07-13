# 在你的仓库里接入 x-kb（消费方配置）

这篇教程带你从零把 x-kb 接进一个仓库，直到「会话里能召回候选场景库」。

x-kb 有**两种玩法**，区别只在「场景召回怎么被触发」：

- **玩法 A · CLI + hooks（首选）**：装 extension，hook 在会话事件里**确定性自动注入**场景菜单。
- **玩法 B · 纯 CLI，无 hooks（降级）**：不装 extension，靠 `CLAUDE.md`/`AGENTS.md` 提示词让 AI **主动**召回。会漏、不保证，仅在装不了 hook 时用。

**能装 hook 就用 A。** 下面先做两种玩法都要的公共步骤，再分开讲 A / B。

x-kb 本身**宿主无关**——不含任何具体仓库的专属信息，下面每步都是通用动作。

---

## 公共步骤（A / B 都要）

### 1. 装 CLI

若 `x-kb --help` 还跑不通，先按 [`install.md`](install.md) 全局装（`npm install -g .`）。本教程命令统一写 `x-kb <动词>`；宿主项目里等价于 `node skills-def/kb/cli/kb-cli.mjs <动词>`。

### 2. 起底运行时拓扑

路由数据源是运行时文件 `.kb-topology.yaml`（每台机一份、不入 git，靠 `extends` 继承 `.kb-topology.base.yaml`）。手动起底（**没有 `init` 动词**，就是一次 `cp`）：

```bash
cp .kb-topology.example.yaml .kb-topology.yaml
x-kb validate                      # 校验一次，确认拓扑完整
```

> 想集中管理配置？设 `X_KB_DIR` 指向一个目录，运行时文件就落在 `$X_KB_DIR/.kb-topology.yaml`，所有读写动词跟着走。细节见 `x-kb skills get topology`。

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

`extension/` 是项目级插件，注册 hooks 与 `/kb-on` `/kb-off` 等 slash 命令。**每台机装一次**，配置写进 gitignored 的 `.claude/settings.json`：

```bash
claude plugin marketplace add ./extension --scope project
claude plugin install kb@x-kb --scope project
pi install ./extension -l          # 如果也用 pi 宿主
```

装完，hook 挂在四个事件：`SessionStart`、`UserPromptSubmit`、`PreToolUse(Bash)`、`Stop`。

### 运行时行为：enable ⇒ 自动召回场景 list

总闸一开，下一个会话起，`SessionStart` / `UserPromptSubmit` 时 hook 替你跑 `x-kb scenarios --json`，把一份**轻量场景菜单**（id+label，省 token）作为 `additionalContext` **确定性注入**——模型看得见、你看不见、**每回合都有、不靠 AI 记性**。你手动跑同一条命令，看到的就是被注入的东西：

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
