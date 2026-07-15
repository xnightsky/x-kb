---
status: approved
date: 2026-07-15
---

# KB_CLI_PATH 重定向 x-kb CLI（干净测 dev 版）（设计）

## 一句话
让一个环境变量 `KB_CLI_PATH` 成为「x-kb CLI 文件」的唯一真相源：全局 `x-kb` 自身在入口处**蹦床（trampoline）重执**到该路径，hook / pi extension 的 spawn 也一并认它。于是测 worktree/dev 版时，**模型在 bash 里敲的 `x-kb`** 也命中被测 CLI，无需 npm-link / branch-switch / PATH-shim 这些全局副作用或压不过宿主快照的 hack。

## 背景：为什么 PATH 压不过、变量却能过
- 全局 `x-kb` = npm-link 符号链接 → `@skill/kb/cli/kb-cli.mjs` → 规范仓 `cli/kb-cli.mjs`（实测 `readlink -f` 确认）。
- **CC bash 工具**在每条命令前 source `~/.claude/shell-snapshots/*.sh`，快照**末尾一条 `export PATH=…` 把 nvm bin 重新前置**（position 3）。启动环境的 PATH 前置被这条覆写压掉 → 模型敲的 `x-kb` 恒解析到全局（= 规范仓）。
- 关键实测：快照**只**重导出 `PATH`，从不 `env -i` / `unset` 任意变量。启动态设的普通环境变量**存活进 bash 工具**——本会话 `env` 里 `X_KB_DIR=.tmp/.x-kb` 就是活证（PATH 被洗、它没被洗）。
- pi bash 工具用非交互 `/bin/bash -c` 直接继承启动 PATH+env，本无此问题。

**推论**：靠 PATH 改写解决模型敲的 `x-kb` 走不通（方案 B/C 见末尾），但**靠一个存活的环境变量 + 全局 CLI 自重执**能统一覆盖 CC 与 pi。

## 变量：单一真相源 `KB_CLI_PATH`
- **复用**现有 `KB_CLI_PATH`（已被 CC hook `runKbCliJson` 读、已有测试 `tests/debt-hook.test.mjs`、已在 `docs/plans/2026-07-10-kb-hook-gate-closure.md` 记录）。
- 语义从「hook 该 spawn 哪个 CLI」**扩宽**为「权威 x-kb CLI 文件」——由 (1) 全局 CLI 蹦床自身、(2) CC hook spawn、(3) pi extension spawn 三处共同认。**一处定义，三处读**。
- 取值 = **CLI 文件绝对路径**（如 `<worktree>/cli/kb-cli.mjs`），非目录；未设即禁用重定向（零开销、零行为改变）。
- 不改名为 `X_KB_CLI`：破坏现有测试/文档、需加别名，收益（前缀一致）不抵成本。

## 机制 A：全局 CLI 蹦床（`cli/kb-cli.mjs` 入口最顶，早于 arg 解析）
判据：`KB_CLI_PATH` 已设 **且** `realpathSync` 解析为**存在的文件** **且** 该文件**不等于本文件**（realpath 对比）时：

```
spawnSync(process.execPath, [target, ...process.argv.slice(2)],
          { stdio: 'inherit', env: { ...process.env, _X_KB_REDIRECTED: '1' } });
process.exit(child.status ?? 1);
```

- **载体唯一**：`stdio:'inherit'` 透传 stdin/stdout/stderr，退出码原样转发 → JSON / 文本消费方无感。
- **防环双保险**：
  1. realpath 自比 —— worktree CLI 被重执后，见 `KB_CLI_PATH` 指向的正是自己，判据不成立，正常跑（不再蹦床）。
  2. 哨兵 `_X_KB_REDIRECTED=1` 置于子进程 env —— 即便 realpath 因病态路径失配，子进程见哨兵即跳过蹦床。单跳封顶，永不链式。
- **开销**：未设变量时仅一次 env 读、零额外进程；仅 dev/test 设变量时多一次进程跳。生产路径零影响。
- **跨平台**：直接 `node <script>` 调用，无需 shell；Windows 同样成立。

## 机制 B：变量指错时的行为（告警回退）
`KB_CLI_PATH` 已设但 **目标缺失 / 非文件 / spawn 报错** → **stderr 打一行醒目告警，然后回退跑自身（全局）**。
- 理由：只在**变量配错**（用户失误）时触发；告警**可见**（tester 不会被静默的全局码骗成假红）；且**永不 brick** `x-kb`——hook 仍能跑路由。契合本仓「绝不卡回合 / 异常降级」既有哲学。
- 告警走 stderr，`--json` 的 stdout 不受污染。
- 不采用硬失败退出：那会让一个陈旧变量令**每条** `x-kb`（含 hook 召回）全挂。

## 机制 C：补齐另两处 spawn（让一个变量覆盖全面）
- `extension/pi/index.mjs` `resolveKbCli()`：**优先读 `KB_CLI_PATH` override**（pi 当前完全不认它）。命令 handler 与 JSON 读取共用同一解析，一改两得。
- `extension/claude/kb-debt-hook.mjs` `runKbCliSummary()`（`chains --status` 那次 spawn，~line 307）：**也认 override**（当前只有 `runKbCliJson` 认）。抽一个极小的共享解析器让两处一致。
- 说明：hook / pi 的 spawn 是在仓库里定位本仓 CLI，重定向后指向 worktree CLI；它们 spawn 的目标进程也带着 `KB_CLI_PATH`，靠机制 A 的自比不会再蹦床。

## 机制 D：dev 模式接线（`bin/setup-extension.mjs`）
- `devCommand(host, xkbHome)` 增 `env: { KB_CLI_PATH: join(xkbHome, 'cli', 'kb-cli.mjs') }`。
- `renderCmd(cmd)` 支持把 `cmd.env` 渲染成**可直接复制**的内联前缀 `KEY=val bin args`。
- 于是 `--dev` 吐出：
  ```
  KB_CLI_PATH=<worktree>/cli/kb-cli.mjs claude --plugin-dir <worktree>/extension
  KB_CLI_PATH=<worktree>/cli/kb-cli.mjs pi -e <worktree>/extension/pi/index.mjs
  ```
- 因 `XKB_HOME` = 正在跑的源码根，**跑 worktree 自己的** `bin/setup-extension.mjs --dev` 会自动把变量指向 worktree CLI（零手抄）。
- **仅 `--dev` 吐这个前缀**（持久装保持干净）；蹦床对手动设的变量照认，覆盖「用插件时」自定重定向的场景。

## 覆盖闭环（一个变量三处读）
| 消费面 | 未设 `KB_CLI_PATH` | 已设且有效 |
|---|---|---|
| 模型 bash 敲 `x-kb`（全局 CLI 蹦床） | 跑全局/规范仓 | 重执 → 命中被测 CLI |
| CC hook（`runKbCliJson` + `runKbCliSummary`） | 本仓/全局候选 | spawn 指定 CLI |
| pi extension（`resolveKbCli`） | 本仓/全局候选 | spawn 指定 CLI |

## 不可伪造的验收 tell
- **自动化（本仓自含 fixture）**：桩「dev CLI」打印唯一 sentinel；设 `KB_CLI_PATH` 指向它，调**真实全局 CLI**，断言 sentinel 出现（重定向生效）+ 退出码原样转发。
- **手动（真实 consumer 消费仓）**：worktree CLI 对 consumer `frontend-unit-test` → `next_action.type=consume_nodes` 且 `resolved_path` 带 worktree 前缀；main/global → `flow_start`。「重定向生效」= 会话里模型的 `x-kb scenario` 拿到 `consume_nodes` + worktree 前缀路径。

## 测试
- **蹦床成功**：`KB_CLI_PATH`→桩 CLI，跑真实 CLI，断言 sentinel + argv 透传 + 退出码转发。
- **防环**：`KB_CLI_PATH`→自身，只跑一次、不 fork（无堆栈爆 / 进程翻倍）。
- **告警回退**：`KB_CLI_PATH`→缺失/目录 → stderr 有告警 + 回退跑自身 + stdout 干净（`--json` 仍可解析）。
- **pi 解析**：`resolveKbCli` 认 override（stub 断言 cmd/pre 指向 override）。
- **hook 摘要**：`runKbCliSummary` 认 override。
- **setup-extension**：`--dev` 计划的 dev 命令 `renderCmd` 输出含 `KB_CLI_PATH=` 前缀且指向 `<xkbHome>/cli/kb-cli.mjs`。

## 分工 / 范围外
- CLI 保持确定性、纯 Node、跨平台；安装态（topology / settings）不入 git；变量一处定义。
- **范围外**：不改持久装语义（不给持久装自动注变量）；不做 `X_KB_CLI` 改名/别名；不碰 marketplace 全局注册表逻辑（见 `extension-dev.md` 既有坑说明）。
- 文档：扩 `docs/guide/cli/extension-dev.md` 的 loop ②，说明 CLI 重定向与新吐的 `KB_CLI_PATH=` 前缀。

## 落地隔离
按仓库偏好，全部改动在 `.worktrees/feat-cli-redirect`（分支 `feat/cli-redirect`）内做，不碰 main。
