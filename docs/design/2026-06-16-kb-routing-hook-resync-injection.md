---
title: KB 路由 Hook —— 注意力偏差下的状态再同步强制注入（设计文档）
status: building（运行时已完成：core + Claude/Pi 两 adapter 均已建·三重真测，§二触发模型重做 2026-06-17 已落地；收尾中：Phase 4 调研文档 / Phase 5 标定框架 / Phase 6 extension 安装链路文档）
date: 2026-06-16
---

> 本文是仓内设计真相源，随实现与真测同步更新。问题诊断与根因（注意力偏差 / lost-in-the-middle / context rot）见下文与配套调研文档 `docs/research/routing-hook-resync.md`。

## 一句话

KB 路由是**纯提示词层协议**，随会话变长被注意力偏差冲淡后没有 runtime 兜底会自愈。解法：**per-session staleness 计数器 + 到点强制注入「KB 状态可能过期、建议再入 kb-routing」的 system-reminder + 归零复位**，跨 Claude Code 与 Pi 两 harness 落地，留白内只压制不强制（注入「建议再入」不是「必须走 X」）。

- **服务对象 = 开发 Agent 的人**（在 Claude Code / pi CLI 里干活的开发者），是一项**通用 KB 开发工具**——不是 chat-server 端用户的运行时特性，**故不接 chat-server**。两个 dev harness（Claude Code + pi CLI）各一个 adapter。
- 一个自包含、可抽离的单元收在 `skills-def/kb/extension/`：一份共享纯核心 + 两个 harness adapter，各带项目级装卸闸门。

---

## 一、架构：一份纯核心 + 两个 adapter

CC 钩子/插件只活在 Claude Code（官方确认 CC-only）；Pi 走 `extensionPaths`。两条独立激活缝、无法被同一插件加载——所以两个 adapter 不可省，统一的只是 `core/`（「状态机抽成两边共用的纯函数」）。

```mermaid
flowchart LR
  subgraph EXT["skills-def/kb/extension/（自包含·可抽离单元）"]
    CORE["core/kb-debt-core.mjs<br/>纯函数 evaluateKbDebt<br/>只做债的数学·零 I/O·两侧同款"]
    HOOK["claude/kb-debt-hook.mjs<br/>解析 transcript → 调 core → 注入"]
    PIX["pi/index.mjs（已建·真测通过）<br/>pi.on → 调 core → 改 messages 注入"]
  end
  CC["Claude Code<br/>Stop / Skill 事件 (stdin JSON)"] --> HOOK
  CHAT["chat-server Pi runtime<br/>turn_end / context 事件"] --> PIX
  HOOK -->|"{volume, kbSync}"| CORE
  PIX -->|"{volume, kbSync}"| CORE
  CORE -->|"{nextState, injection?}"| HOOK
  CORE -->|"{nextState, injection?}"| PIX
```

**职责切分**：信号**检测**（解析 transcript / in-memory messages，认出 KB 同步、量上下文体量）是 **harness 专属**，放各 adapter；债的**数学**（累加 / 归零 / 阈值冷却升级）是**共享纯函数**，放 core。core 只收 `{volume, kbSync}`，不碰 harness 细节。

### 状态模型（每会话一个计数器，单例非并行）

仿 `desiredThinkingLevel`（`agent-runner.ts:331`，一会话一值）与 kb-flow（`<session-key>.json` 一会话一链）。`{ tick, armed, kbDebt, reminderLevel, lastInjectTick, lastKbSyncTick, lastLines }`

**核心语义「休眠 → arm → 漂移 → 提醒」**：「漂移」是相对「上次 KB 同步」而言的——没 engage 过 KB 就没有可漂移的基准。所以计数器**休眠到 KB 路由首次被触发（armed）才开启计数**，之后才量漂移。这既符合本质（无基准不提醒），也让无 KB 介入的纯机械会话天然不被打扰。

```mermaid
stateDiagram-v2
  [*] --> 休眠: 会话开始（未 engage KB）
  休眠 --> 休眠: 检查点无 KB 同步<br/>不累加·不提醒
  休眠 --> 观察中: 首个 KB 同步 → arm（kbDebt=0）
  观察中 --> 观察中: 无同步<br/>kbDebt += 体量
  观察中 --> 已注入L1: 债越阈+过冷却 → L1·level=1
  已注入L1 --> 已注入L2: 债继续越阈 → L2(贴真状态)·level=2
  已注入L2 --> 已注入L2: 封顶(L3硬闸/L4出环属 adapter)
  观察中 --> 观察中: KB 同步 → 归零·re-arm
  已注入L1 --> 观察中: KB 同步 → 归零·re-arm
  已注入L2 --> 观察中: KB 同步 → 归零·re-arm
```

- **累加（+，相关性无关）**：每检查点 `kbDebt += 体量权重`。**绝不按「是不是 KB 动作」gate 累加**——遗忘恰恰发生在「跑去做别的事」那段中间上下文。
- **升级=换杠杆不是加音量**：L1 建议再读（弱，与被稀释的原提示同通道、会被同样忽略）→ **L2 直接贴真状态**（诊断发现摆到眼前，去掉「模型得选择去读」一步）→ L3 硬闸（破留白，仅极端债/opt-in）→ L4 出环。主工作量压在 L2。

---

## 二、触发模型（按 transcript 实证重做）

> **真测实证（2026-06-16）推翻两个前提**：
> 1. 原归零探针「扫 transcript 尾部找 `**[kb-*]**`」**不可靠**——全仓 81 处字面 marker 写在 KB 文档里，模型一读 KB 文档 marker 就进 transcript → 误归零。
> 2. **这套里 kb skill 不以「Skill 工具」出现**——真会话工具调用是 `Read×18 / Bash×6 / Glob×1`、**0 个 Skill 工具**；kb 参与是**纯文本宣告**（`**[kb-*]**`）+ 读 SKILL.md + 跑 kb-doctor。所以「检测 `Skill(kb-*)` 调用」在本套几乎不 fire。
> 3. **计数应「休眠到 KB 路由首次被触发才开启」**（用户洞察）——漂移相对「上次同步」而言，没 engage 过 KB 就无基准。故计数器 `armed` 前休眠（**替代了早期「第一回合立基线」的 hack**），armed 后才量漂移。纯机械、从不碰 KB 的会话天然不被打扰。

所以触发模型落到 **回合末（Stop）检查点 + 解析 transcript 增量、确定性认出 KB 同步**：

```mermaid
flowchart TB
  S(["回合末 Stop（唯一检查点·不在每个工具后跑）"]) --> R["读 transcript 自 lastLines 的增量条目"]
  R --> D{"增量里检出 KB 同步?"}
  D -->|"是"| Z["armed=true · kbDebt=0 · reminderLevel=0<br/>刷新 lastKbSyncTick（arm / re-arm）"]
  D -->|"否"| AR{"已 armed?"}
  AR -->|"否"| SL["休眠：不累加·不提醒<br/>（没 engage 过 KB·无漂移基准）"]
  AR -->|"是"| A["kbDebt += 本回合上下文体量"]
  A --> T{"债越当前档阈值 且 过冷却?"}
  T -->|"否"| W["继续观察"]
  T -->|"是"| I["stdout additionalContext · reminderLevel++"]
  I --> LV{"档位"}
  LV -->|"L1"| L1["陈述句：状态可能过期、建议再入 kb-routing"]
  LV -->|"L2"| L2["贴诊断发现摘要（去字面 marker）"]
```

**归零（→0）只认增量里这三类确定性信号**（解析 jsonl 条目、按 role/type 判，**不做裸文本扫描**，杜绝文件内容/注入回显误判）：

| 信号 | 怎么认（确定性） |
|---|---|
| 模型自己新发的宣告头 | `message.role==="assistant"` 的 text 块含 `**[kb-*]**`（排除 tool_result/文件内容/system 注入回显） |
| 跑了 KB 诊断/解析脚本 | `tool_use` name=`Bash` 且 command 含 `kb-check-*`/`kb-resolve.mjs` |
| 读了某 kb-* skill | `tool_use` name=`Read` 且 path 含 `skills-def/kb/kb-*` |
| （未来兼容）Skill 工具调用 kb-* | `tool_use` name=`Skill` 且入参 kb-*——本套暂不出现，留着不碍事 |

**累加（体量）**：检查点处 `volume = transcript 自 lastOffset 的增量字节`（上下文距离的直接度量；漂移是距离的函数，与工具是不是 skill 无关）。core 收 `{volume, kbSync}` 做数学。

> hook 落点约束（实证）：**PostToolUse / Stop 支持 `additionalContext`；PreToolUse 不支持**。注入只能在回合末（Stop）——正好是「优先回合边界注入、少打断工具链」，也是 mid-session 注入的自然时机。

---

## 三、多路再入语义（回答「一套流程走完走另一套会不会冲突」）

**结论：本来就支持，且无冲突。**

```mermaid
flowchart LR
  F1["流程1<br/>**[kb-routing]** → 业务工具链"] -->|"检出同步·归零·re-arm"| W1["债重新从 0 累加"]
  W1 -->|"drift 越阈"| J1["注入『建议再入』"]
  J1 --> F2["流程2（新意图）<br/>再入 **[kb-routing]** → 新业务"]
  F2 -->|"检出同步·归零·re-arm"| W2["债再次清零重算"]
  W2 -.->|"单例·单 agent 顺序执行·无并行冲突"| F3["流程3 …（不设上限）"]
```

证据：

- **再入环铁律**（`kb-routing/SKILL.md:34`）：「**先走 KB → 走业务 → 再走 KB 是常态而非例外**；任一业务步骤中发现信息不足即构成一次再入信号」。
- **L0 短路的「同 session 已召回」只挡完全相同的那次检索**（`SKILL.md:103-105`），**不挡新意图**——新流程照常重新走路由决策树（`SKILL.md:145-152,251`）。
- 计数器每次归零即 re-arm；kb-flow 末跳 `clearState()`、下一次 `start` 起全新链（`kb-flow.mjs:215-216`）；单例顺序执行无并行冲突。
- **真测佐证**：走查 inject.log 第三条 `L1 tick=25 sinceSync=4`——前一套流程归零后新流程重新累加并再次触发 L1，re-arm 链路通。

所以「做过一次 KB、后面流程再触发入口、再走一次路由、再触发本机制」——能做到、不出问题；不需要为「多组」建并行结构，单例随归零复位即可。

---

## 四、两 harness 实现

### A) Claude Code adapter（进程外 hook + 状态落盘）—— 已建·真测（§二 重做 2026-06-17 已落地）

```mermaid
sequenceDiagram
  participant M as 模型(本回合)
  participant CC as Claude Code
  participant H as kb-debt-hook(Stop·子进程)
  participant Core as core
  M->>CC: 回合结束
  CC->>H: Stop hook · stdin JSON(session_id,transcript_path,cwd)
  H->>H: 读 transcript 增量 + 解析条目认 KB 同步?
  H->>Core: evaluateKbDebt(prevState,{volume,kbSync})
  Core-->>H: {nextState, injection?}
  H->>H: 回写 <tmpdir>/kb-debt/<session>.json + inject.log
  alt 命中注入
    H-->>CC: stdout {hookSpecificOutput:{additionalContext}}
    CC->>M: 下一回合带 system-reminder（聊天不可见·模型可见）
  else 不注入
    H-->>CC: 无输出（恒 exit 0）
  end
```

- 正式项目级 CC 插件：`extension/.claude-plugin/{plugin,marketplace}.json` + `extension/claude/hooks/hooks.json` + `extension/claude/kb-debt-hook.mjs`。
- 观测 seam：每次注入追加一行到 `<stateDir>/inject.log`（走查 tail 它看「何时/何档触发」）。
- 文案硬约束（实读 CC hooks 文档）：≤10,000 字符；必须陈述句不可命令式（命令式触发 prompt-injection 防御被弹给用户）；mid-session resume 会 replay 旧文本 → 不放会过期的 tick/timestamp。
- 跨缓存稳健：插件根 = `extension/`，使 `core/` 随插件入 `~/.claude/plugins/cache/`（已验证）；L2 的诊断发现按 `payload.cwd` 定位（在插件根外）。
- **已改（§二落地·2026-06-17）**：hooks.json 从 `PostToolUse:*` 改为 **`Stop`**（按你「不是所有工具后触发」）；hook 解析 transcript jsonl（按 role/type 认 KB 同步，记 lastOffset 算增量体量）；core 事件简化为 `{volume,kbSync}`；注入文案去字面 marker 防自反馈误归零。

### B) Pi adapter（进程内 extension）—— 已建 · pi -p 真测通过（pi CLI dev 工具，pi install -l 交付）

> **S0 spike 已通过（2026-06-17，`pi -p` headless 实证）**：`before_agent_start` / `agent_start` / `context`（每次 LLM 调用前·可改 messages）/ `agent_end` 全部真 fire——早先「embed 只见 session_start/model_select」被推翻。**主路 extension 成立，不需退到 host turn-间注入。**
>
> **粒度铁律（用户洞察）**：检查点用 **`agent_end`（一次用户回应 fire 一次）**，**不是 `turn_end`**——实证一条提示词跑 3 工具时 `turn_end` fire 4 次（每 LLM 往返）、`agent_end` 只 1 次。turn_end 太细=每工具轮都触发=噪。

```mermaid
flowchart TB
  AE["pi.on(agent_end)（每次用户回应末·粗粒度）"] --> SC["扫本次回应 messages：量体量 + 认 kbSync<br/>（只看 assistant 的 text/toolCall，不扫 toolResult）"]
  SC --> CORE["调 core evaluateKbDebt({volume,kbSync})"]
  CORE --> PER["pi.appendEntry 持久化 state(含 pending)<br/>session_start 时 getEntries 重建（跨 --continue/resume）"]
  CTX["pi.on(context)（下一次 LLM 调用前）"] --> INJ["有 pending → push 一条 &lt;system-reminder&gt; 进 messages（注一次即清）"]
```

- **实现**：`extension/pi/index.mjs`，复用 `../core`；`extension/package.json` 的 `pi.extensions` 声明入口（包根=extension/ 使 core 随包入缓存）。
- **真测（pi -p）**：① 读 kb skill→arm ② 读 7202 行 lockfile→**L1** ③ --continue 问→`context` 注入→**模型一字不差贴回提醒原文**；附带 L1→L2 升级。+ 确定性测试 `tests/debt-pi.test.mjs`（5 例：arm/L1/注入/false-zero/持久化重建）。
- **项目级交付**：`pi install ./skills-def/kb/extension -l`（实证：进 `.pi/settings.json` Project packages、`pi -p` 不带 -e 也自动加载）。
- **不接 chat-server**：本能力定位是**给开发者用的通用 KB 开发工具**，不是 chat-server 端用户的运行时特性——chat-server 的 Pi runtime **不挂**本扩展（故无需 `pi-extension-wiring.ts` 接线 / host 退路）。

---

## 五、安装机制（仅项目级）

> **关键事实**：`.claude/settings.json` 是 **gitignored**（`.gitignore:99`）——`enabledPlugins`/marketplace **不能 check-in**。

所以项目级装法 = **setup-skills 每台机跑项目级 CLI 装（幂等）**：

```mermaid
flowchart LR
  SU["bin/setup-skills.*"] --> A1["claude plugin marketplace add<br/>./skills-def/kb/extension --scope project"]
  A1 --> A2["claude plugin install<br/>kb-routing-hook@x-kb --scope project"]
  A2 --> A3["写机器本地 gitignored .claude/settings.json<br/>(绝对路径无妨·不入 git·不串机器)"]
  OFF["卸载/停用"] --> D1["claude plugin disable | uninstall"]
```

仅支持项目级（不做 user scope）。接进 `bin/setup-skills.*` + `INSTALL.md`（Phase 6）。

---

## 六、真测证据（2026-06-16）

- **机制在真 CC 会话里 fire**：inject.log `L1 tick=3 debt=9` / `L2 tick=6 debt=23`（旧 PostToolUse:* 版，读文件带字节权重 ~3 步过阈）。
- **注入到达模型且可被覆盖（留白成立）**：模型自述「钩子多次提示『重入 kb-routing 同步』，按你『别查路由』指令我没照做」——送达 + 软提示 + 可被用户覆盖。
- **Stop hook 可见**：CC UI 显示「Ran 1 stop hook ⎿ Stop hook feedback: 事实：自上次显式同步…」。
- **实时 dogfood**：编写本文档时，旧版 hook 在一次 `Edit` 后注入了一条 L1 system-reminder 到当前会话——再次证明端到端通，也佐证「不是所有工具后触发」之必要（旧版每工具都 nag）。
- **暴露并修正 false-zero**：transcript 仅 1 处 `**[kb-doctor]**` 就触发一次误归零 → §二 重做（role/type-aware 解析，已落地）。
- **arm 模型走查（2026-06-17 交互真会话）**：① 模型触发 kb-doctor 诊断 → arm；② 读 7202 行 lockfile 漂移 → 回合末 **L1**；③ 未消解 → **L2**；模型两条原文都贴得出（注入到达），且**正确未盲目重路由**（「无需求重路由=为消红而消红」）——留白成立。模型同时抓出「L2 在无发现时诊断为空白」bug，已修（空发现走完整句分支 + 集成测试回归断言）。
- **`claude -p` headless 自验（2026-06-17）**：自驱真模型会话，inject.log 见 `session=69bbc08d L1 tick=3 / L2 tick=4`——**证实 headless `-p` 下 Stop hook 真 fire**（此前未知点）；arm 经 kb 相关脚本的 Bash tool_use 入 transcript 成立（headless 权限拦执行但意图已记 → 仍武装）。
- 纯核心单测 + 集成测试（合成 transcript）+ 聚合 `check` 全绿；`claude` CLI 双清单 validate + 项目级 install + `details` 识别 Stop hook + 缓存含 core。

---

## 七、已知调优项 / 杀死条件

**已落地（2026-06-17）**：§二 重做（Stop 检查点 + role/type-aware 解析 + arm 模型 + Skill 工具检测 + 注入去字面 marker）；L2 空 digest 不留悬空冒号；阈值降到 8KB/24KB（arm 后一个普通漂移回合即够）；`KB_DEBT_THRESHOLDS` demo 旋钮。

**调优（Phase 5，behavior-replay A/B 标定）**：
- 体量单位 / 权重曲线 / 高低阈值（现 8KB/24KB）/ 冷却窗：真模型回放标定。
- L2「贴真状态」只在有诊断发现时有料；KB 健康时发现为空、L2≈强化版 L1——可补一份「KB 现状快照（路由拓扑 / 最近同步）」当健康态真状态。
- self-paced 自报预算（搭车进宣告头 `budget=N` + clamp 兜底），可选增强，默认不先做。

**杀死条件**：注入致误路由率/噪声超收益（A/B 掉分）→ 退 L1-only 或纯 SessionStart；注入风暴 → 收紧节流/降权重。

---

## 八、文件清单

| 状态 | 文件 |
|---|---|
| 已建 · Claude 侧三重真测 | `extension/core/kb-debt-core.mjs`、`extension/claude/{.claude-plugin/{plugin,marketplace}.json, claude/hooks/hooks.json(Stop-only), claude/kb-debt-hook.mjs}`、`tests/{debt,debt-hook}.test.mjs`、本设计文档 |
| 已建 · Pi 侧 pi -p 真测 | `extension/pi/index.mjs`、`extension/package.json`(pi.extensions)、`tests/debt-pi.test.mjs`、`package.json`(test:debt/debt-hook/debt-pi 入 check) |
| 已建 · Phase 4/6 + Phase 5 框架（2026-07-10） | `docs/research/routing-hook-resync.md`（Phase 4 调研，根因 research-first 复用 instruction-decay）；`docs/guide/cli/install.md` extension 安装章节 + `package.json`(`setup:extension` 一键包装)（Phase 6 安装链路）；`docs/design/2026-07-10-resync-behavior-replay-calibration.md` + `tools/resync-calibration/plan.mjs`（Phase 5 标定框架·dry-run 可跑） |
| 待建 | behavior-replay **真跑**出参数（Phase 5：现为 framework-only，待独立 gate 启动）；可选补 `docs/README.md` 顶层索引指向 extension。**不接 chat-server**（本能力是 dev 工具） |
