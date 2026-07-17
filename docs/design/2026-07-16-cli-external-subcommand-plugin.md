---
status: approved
date: 2026-07-16
---

# 外部子命令插件分发（Git 式）（设计）

## 一句话
给 `x-kb` 加一条**仅在末尾触发**的外部子命令回退：用户显式敲的 `<name>` **未命中任何内置命令**时，才去 PATH 上解析并 spawn 一个名叫 `x-kb-<name>` 的独立可执行体，透传 argv/cwd/stdio/信号/退出码，然后原样退出。CLI **不启动即扫 PATH、不 import 插件代码、不写 KB sync 标记**——插件是宿主无关的外挂，核心 CLI 的确定性与纯净不被触碰。

## 背景：为什么用这个玩法（已验证是成熟范式，非新赌注）
- 现状：`cli/kb-cli.mjs` 是一条扁平 `if (cmd === …)` 分发链，未知命令在 **`kb-cli.mjs:147`** 硬失败（`未知子命令: <cmd>`）。想让画图等能力做成**外挂**而不塞进内核，唯一插入点就是这条硬失败**之前**。
- 该模式 = git / cargo / kubectl 生产级 CLI 近乎同构的实现（deep research 2026-07-16，22 源 / 25 验证 / 23 确认，全一手源），甚至被抽成通用库（`gitlike-commands`）。核心属性——宿主无关扩展、崩溃隔离、无需注册表——都是一手文档明说的性质，低风险、地道。
- 研究同时把一批「可选优化」证成**强制项**：内置无条件优先、argv 契约要显式选、信号/退出码保真在 Node 非自动、Windows 要专门工程化、解析要确定性防 PATH 劫持。本设计逐条焊死。

## 命名与暴露契约
- 外挂 = **独立 npm 包**，`bin` 暴露 `x-kb-<name>`（例：`{"bin": {"x-kb-graph": "./bin/x-kb-graph.mjs"}}`）。开发态 `npm link` 即可挂 PATH；**不要求**与 `x-kb` 同物理目录。
- 分发键 = 子命令 `<name>` ↔ 可执行体 `x-kb-<name>`。`<name>` 限 `[a-z0-9][a-z0-9-]*`（小写、连字符；拒绝路径分隔符 `/ \`、`.`、空白——否则解析面被参数污染）。
- x-kb 核心**不维护插件注册表**，不记录「有哪些插件」；有没有装，敲的那一刻按 PATH 现查。

## 机制 A：分发判据与插入点（内置优先，尾部回退）
在 `cli/kb-cli.mjs` 所有内置 `if (cmd === …)` 分支**之后**、`kb-cli.mjs:147` 的「未知子命令」`console.error` **之前**插入回退：

判据（全部成立才触发）：
1. `cmd` 非空且形如合法 `<name>`（上节字符集）；
2. `cmd` **未命中任何内置命令**（走到这里天然成立——所有内置分支都 `process.exit` 了）；
3. PATH 上解析得到存在且可执行的 `x-kb-<cmd>`（机制 D）。

命中 → 交给机制 C spawn 并原样退出；**任一不成立** → 落回原有 `kb-cli.mjs:147` 硬失败，但把提示扩为：`未知子命令: <cmd>；若为外部插件，请确认已安装名为 x-kb-<cmd> 的可执行体并在 PATH 中`。

- **内置无条件优先**：判据 2 由现有控制流保证——同名插件永不遮蔽内置（对齐 kubectl「同名插件永不执行」）。
- **仅显式触发、不启动扫 PATH**：解析只发生在「用户敲了未命中的 `<name>`」这一刻，且只查 `x-kb-<cmd>` 这**一个**名字，不枚举 PATH。（未来若要 `x-kb plugins list` 菜单，纯为列举遍历 PATH 有先例——cargo `--list`/kubectl `plugin list`——可另议；**本版不做**。）

## 机制 B：argv 契约（git 式「剥名」）
`x-kb <name> <args...>` → spawn `x-kb-<name>`，argv 传 `<args...>`（**剥掉 `<name>` 本身**）。

- 采 git 语义（`git foo bar` → `git-foo bar`），**不采** cargo 的「在 argv[1] 回注子命令名」。
- 理由：使 `x-kb graph --open` 与直接 `x-kb-graph --open` **行为完全一致**——原始需求明确要的等价性；每个插件 = 一个 bin = 一件事，无需从 argv 反推自己是被谁调起。
- `cwd` 原样继承（不改工作目录，插件按 `x-kb` 被调用时的 cwd 定位目标仓）。环境变量继承（叠加机制 E 的哨兵）。
- **已知边界（宿主保留 `--format`/`--json` token）**：入口的全局形态解析（`parseFormat`，`kb-cli.mjs:39`）先于回退运行。插件参数里的 `--json` 仍被透传（原始 `rest` 不被改写，插件照收），但 `--format tag`（作用于非披露 verb）或非法 `--format` 值会在 `kb-cli.mjs:40-49` 被宿主提前拒绝、不到达插件。缓解：插件不要依赖经 `x-kb <name>` 透传 `--format tag`/非法 `--format`；需要时直接调 `x-kb-<name>` 绕过宿主形态轴。v1 接受此窄边界，不为它重排入口解析。

## 机制 C：进程透传——stdio / 退出码 / 信号保真
复用蹦床（`cli/lib/kb-cli-redirect.mjs`）已验证的 `spawnSync` + `stdio:'inherit'` 形状，**并补齐蹦床不需要的信号保真**（蹦床是内部自重执，插件是前台交互程序，Ctrl+C 必须真中断）：

```
const r = spawnSync(resolved.cmd, resolved.args.concat(passthroughArgs), {
  stdio: 'inherit',
  env: { ...process.env, [SUBCMD_SENTINEL]: String(depth + 1) },
});
if (r.error) { /* 机制 D 的解析/启动失败分支：告警 + 落回硬失败 */ }
if (r.signal) { process.kill(process.pid, r.signal); }   // 被信号打死 → x-kb 同信号自杀，退出态忠实
process.exit(r.status ?? 1);                              // 否则原样转发退出码
```

- **stdio 透传**：`inherit` 直连父进程 stdin/stdout/stderr，保 TTY 交互性；`--json` 型插件输出不被污染。
- **退出码保真**：`r.status` 原样转发。
- **信号保真**：终端 Ctrl+C 由 OS 投递给整个前台进程组（含子进程），交互中断天然生效；子进程**被信号打死**时读 `r.signal` 并 `process.kill(self, signal)` 让 x-kb 死于同一信号，而非静默退 0。
- **诚实天花板**（写入文档，不藏）：`SIGKILL` 不可代理（OS 限制）；Windows 上致命信号可能仅表现为退出码 1。programmatic（非终端）信号中继需 async `spawn`+手动 forward 的 foreground-child 模式——**本版 YAGNI**，仅在未来出现「x-kb 被程序化 kill 需精确转发给插件」需求时再引入。

## 机制 D：Windows 正确启动（手写纯 Node 解析，零新依赖）
x-kb 核心运行时仅依赖 `yaml`。为守核心纯净，**不引入 `cross-spawn` 等库**，自写解析器 `resolvePluginExecutable(name, env)`（纯读文件系统，不 spawn、不打印，便于确定性测试）：

- **POSIX**：遍历 `PATH` 各目录，找可执行的 `x-kb-<name>`；命中即以其绝对路径为 `cmd`、`args=[]`。
- **Windows**：原生 `spawn` 忽略 `PATHEXT` 且**起不动** npm 用 `cmd-shim` 生成的 `.cmd`/`.ps1` 包装文件。故遍历 `PATH` × `PATHEXT`（`.COM;.EXE;.BAT;.CMD;.PS1;…`）探 `x-kb-<name><ext>`；对 `.cmd`/`.bat` 走 `cmd.exe /c`、对 `.ps1` 走 PowerShell、对 `.exe` 直启——由解析器返回正确的 `{cmd, args}` 前缀，spawn 处不含平台分支。
- **解析确定性/防 PATH 劫持**：解析结果必须是**全限定绝对路径**；忽略空 PATH 元素（= cwd）与不可执行项，绝不隐式落到当前目录（对齐 MITRE T1574.008 / CWE-427 的「用全限定路径」缓解）。
- **待实现时实测的点**（研究里「cmd-shim 恰好写 3 文件」被证伪 0-3）：目标 Node 版本下 npm 实际生成的 shim 文件集与必须探测的 `PATHEXT` 子集，按真机核定；并针对 CVE-2024-27980（Node 18/20/21 后 spawn `.bat/.cmd` 不带 `shell` 会 `EINVAL`）走硬化语义。

## 机制 E：递归/防环哨兵（正交于蹦床 REDIRECT_SENTINEL）
新增 env 深度哨兵 `SUBCMD_SENTINEL = '_X_KB_SUBCMD_DEPTH'`：

- x-kb spawn 插件时置 `_X_KB_SUBCMD_DEPTH = depth+1`（机制 C）。读取时**未设/空视为 0**。
- 哨兵**只闸机制 A 的外部回退**——即在 `cmd` 已确认未命中任何内置**之后**、真正 spawn `x-kb-<cmd>` **之前**，若 `depth >= MAX_DEPTH`（默认 1）→ **拒绝并硬失败**：`拒绝分发外部子命令 x-kb-<cmd>：疑似递归（深度 <depth>）`，不再 spawn。
- **内置命令不受此哨兵限制**：插件回调 `x-kb chains --json`、`x-kb scenario …` 等**内置动词**在任何深度都正常执行（它们不重新进入外部回退轴，无递归风险）。哨兵拦的只是「外部→外部」的再分发。
- **与蹦床 `_X_KB_REDIRECTED`（`cli/lib/kb-cli-redirect.mjs`）正交、互不复用**：后者防「蹦床→蹦床」单跳封顶；本哨兵防「`x-kb graph`→`x-kb-graph`→插件内又调 `x-kb graph`→…」的插件递归轴。两根独立刹车都要在。
- 顺序：入口先跑蹦床（机制 A 之前，`kb-cli.mjs` 顶部），内置分发居中，外部回退收尾——三者不冲突。

## 机制 F：与既有机制的边界
- **不写 KB sync 标记**：外部回退分支**不调** `writeSyncMarker()`（`cli/domain/kb-flow.mjs:72`）。理由同 `kb-cli.mjs:98`「`--status` 不写标记」——外挂不透明、不是 KB 召回/flow 动作，写了会往 hook 的「债」信号灌假的「已同步」。只读动词（scenarios/attention/skills）本就不写，此处一致。
- **崩溃隔离仅 fault 级**：插件是独立进程，panic/crash 压不垮 x-kb（`spawnSync` 拿到非零 status，落回硬失败告警）。**天花板**：插件卡死/fork 炸弹/OOM 仍能拖住宿主——本版**不加超时**（怕误杀 `--open` 等正常长跑），仅将该 liveness 限制写入文档；未来如需，另设 `--timeout` 或运行时看门狗。
- **蹦床协同**：`KB_CLI_PATH` 重定向在入口先把 `x-kb` 自身重执到目标 CLI；外部回退活在**实际处理命令**的那个 CLI 里，天然在蹦床之后，无需特殊协调。

## 可选：自诊断 manifest（首版 CLI 不消费）
- 约定插件**可**响应 `x-kb-<name> --x-kb-plugin-manifest`，打印 `{ name, version, apiVersion, capabilities }`。
- **首版 CLI 既不要求、也不调用、更不扫描 manifest**——它纯供人工诊断与未来版本协商。CLI 的分发判据只认「PATH 上有没有 `x-kb-<name>`」，与 manifest 无关。
- 明确排除首版：插件市场、安装器、注册表、自动发现、自动更新。

## 覆盖闭环（一次 `x-kb <name>` 的判定链）
| 阶段 | 条件 | 结果 |
|---|---|---|
| 蹦床 | `KB_CLI_PATH` 有效且非自身 | 重执到目标 CLI（既有机制，不变） |
| 内置分发 | `cmd` 命中内置 | 走内置（无条件优先，**不受深度哨兵影响**） |
| 外部回退·递归哨兵 | `cmd` 未命中内置 且 `depth >= MAX_DEPTH` | 拒绝 + 硬失败（机制 E） |
| 外部回退·解析 | `cmd` 未命中内置 且 `depth < MAX_DEPTH` 且 `cmd` 合法 且 PATH 有 `x-kb-<cmd>` | spawn 透传（机制 B/C/D） |
| 外部回退·未命中 | 否则（无 `x-kb-<cmd>` 或 `cmd` 非法） | 原有硬失败 + 插件提示（机制 A） |

## 不可伪造的验收 tell
- **确定性（本仓自含 fixture）**：桩插件 `x-kb-echo`（打印唯一 sentinel + 回显 argv + 指定退出码）。断言：`x-kb echo --foo` → sentinel 出现、子进程收到的 argv 恰为 `['--foo']`（git 式剥名）、退出码原样转发。
- **内置优先**：造一个与内置同名的桩 `x-kb-validate`，敲 `x-kb validate` → 走内置、桩**不**执行。
- **递归拒绝**：置 `_X_KB_SUBCMD_DEPTH=1` 调 `x-kb echo` → 硬失败且**不** spawn。
- **不写标记**：`x-kb echo` 跑完，sync 标记时间戳**未**更新（与 `scenarios` 一致）。

## 测试
所有机制配确定性测试并纳入聚合 `pnpm run check`，不留孤儿测试。
- **解析器**（`resolvePluginExecutable`，纯函数、注入假 fs/env）：POSIX 命中/未命中/不可执行忽略；Windows PATH×PATHEXT 命中 `.cmd`/`.ps1`/`.exe` 各返回正确 `{cmd,args}`；空 PATH 元素被忽略；结果恒为绝对路径。
- **argv 剥名**：透传集恰为 `<name>` 之后的原始 argv。
- **退出码/信号**：桩以码 `7` 退 → x-kb 退 `7`；桩自杀于 `SIGTERM` → x-kb 死于 `SIGTERM`（可在子进程内断言 `r.signal` 分支）。
- **内置优先 / 递归拒绝 / 不写 sync 标记**：如上验收 tell。
- **跨平台**：解析器测试用注入的 `platform`/`env` 双跑 POSIX 与 Windows 分支，不依赖真机（真机 shim 集另在实现期实测标注）。
- **降级**：`cmd` 非法字符 / spawn `r.error` → 落回硬失败且 stderr 有插件提示、`--json` 的 stdout 不受污染。

## 分工 / 范围外
- CLI 保持确定性、纯 Node、跨平台、近零依赖（不新增运行时依赖）；插件语义真相不入核心；不维护下游/插件清单。
- **范围外（各自另开文档）**：
  - 画图外挂 `x-kb-graph` 本体与渲染库赛马（maxGraph / Cytoscape / G6）；
  - 喂图数据的只读投影 `topology inspect --json` 的 schema；
  - 插件市场 / 安装器 / 注册表 / 自动发现 / manifest 消费。

> 后续承接：显式 PATH 发现入口已由 [`2026-07-17-cli-plugin-discovery.md`](2026-07-17-cli-plugin-discovery.md) 单独设计；它保留普通 help/启动不扫描的约束，只在用户运行 `x-kb plugins list` 时列举，不引入注册表或 manifest 执行。
- 文档：落地后于 `docs/guide/cli/` 增一节「外部子命令插件」说明命名、装法（`npm link`）、四个坑的用户可见行为与 Windows 注意事项。

## 落地隔离
按仓库偏好，全部改动在 `.worktrees/feat-cli-subcmd-plugin`（分支 `feat/cli-subcmd-plugin`）内做，不碰 main。本设计仅定协议，**不含**任何插件实现。
