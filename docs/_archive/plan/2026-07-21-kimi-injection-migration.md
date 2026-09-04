---
status: completed
date: 2026-07-21
type: plan
title: Kimi 列注入迁移收尾（staleness unverified→⚙ / nudge degraded→⚙）实施计划
---

# Kimi 列注入迁移收尾 Implementation Plan

**Goal:** 把能力矩阵 kimi 列最后两格从 `🚧°` 抬到 `⚙`：`staleness`（roadmap: unverified → supported + configDriven，turns 路径）与 `nudge`（roadmap: degraded → supported + configDriven，global 降级）。kimi adapter 新增 `Stop` 事件handler，投影驱动、行为默认零变化（staleness 默认 shadow、nudge 默认 off 需 opt-in）。

**Architecture:** 完全镜像 claude 轨（`extension/claude/kb-debt-hook.mjs`）已跑通的接线形态，共享件一律复用：reducer `extension/core/kb-debt-core.mjs`（`evaluateKbDebt`/`evaluateFlowStall`）、投影映射 `extension/core/kb-injection-consume.mjs`（`stalenessReducerConfig`/`stalenessVolume`/`nudgeConfig`/`isConfigDriveBroken`）、渲染 `extension/core/kb-menu.mjs` + `kb-tag.mjs`。kimi 侧新增纯函数进 `extension/kimi/kb-kimi-events.mjs`，I/O 进 `extension/kimi/kb-kimi-hook.mjs`。

**关键定案（2026-07-21 核实）：**

- **事件载体已核实**（官方文档 <https://www.kimi.com/code/docs/en/kimi-code-cli/customization/hooks.html>）：Kimi Code CLI 的 `Stop` 事件存在且**可阻断**——「if blocked, a message can be appended to let the model continue」。stdout JSON `{hookSpecificOutput:{permissionDecision:'deny', permissionDecisionReason}}` 是文档记载的阻断契约，与本仓 flowGate 在 PreToolUse 上的已验证用法同款。→ staleness 的 unverified、nudge 的 degraded 事件前提均成立。
- **staleness 走 turns**：Kimi Stop payload 无 transcript（官方基础字段仅 `hook_event_name/session_id/cwd`），字节路径不可行；`stalenessVolume` 已内建 turns→每检查点恒 1（`kb-injection-consume.mjs:33`），reducer 零改动。
- **kbSync 信号 = default 桶 sync 标记 mtime**：CLI 在 flow 操作时写 `<KB_FLOW_DIR|tmpdir/kb-flow>/<sessionKey>.sync`（`cli/domain/kb-flow.mjs:65`）；kimi 无 `KB_FLOW_SESSION` 注入手段（`kb-kimi-hook.mjs:221-227` 长注释），模型 bash 与 hook 同落 `default` 桶 → 监视 `default.sync` mtime，同 claude `detectSyncMarker` 逻辑、桶键换成 flow 桶键（`process.env.KB_FLOW_SESSION || 'default'`），**不**用 kimi 的 session_id。
- **nudge scope=global**：flow 实例目录同样读 default 桶（`readFlowInstances` 同款逻辑，目录 `<KB_FLOW_DIR>/default/`）。矩阵 `allowedScopes: ['global']`。
- **注入通道 = Stop 阻断**：staleness 触发档与 nudge 催办都经 deny-JSON 把文案塞回上下文让模型继续。回环防护复用 reducer 语义：nudge 严格 `staleTicks === stallTicks` 只 fire 一次；staleness 有 cooldown + maxLevel 封顶。
- **fallback 方向**：staleness 无投影 → 不评估不记账（对齐 claude「迁移前默认关」；kimi 此前根本没有 staleness，「现状」= 无）；nudge 无投影 → 退回评估且发（对齐 claude/pi「迁移前默认开」）？**否**——kimi 此前没有 nudge，「现状」= 无，故无投影同样不评估不发。两格都无 env 压制开关（pi 轨同款 minimal，拓扑是唯一旋钮；claude 的 KB_DEBT_EMIT/KB_FLOW_NUDGE 三态 env 不引入）。
- **默认行为零变化**：staleness 骑 baseline `enabled:false`（=shadow，照记账不推）；nudge 加 kimi override `enabled:false`（架构文档既定「默认关须显式 opt-in」）。开量都是后续独立调优决策。

## 全局执行约束

- 在主 checkout `D:\workspace\project\x-kb` 直接执行，不开 worktree（用户在场、改动集中）；提交前另行确认。
- 所有可执行行为先写失败测试，再写最小实现。
- 不修改 `extension/core/kb-debt-core.mjs` 与 `kb-injection-consume.mjs`（现有纯函数已够用）。
- 不在仓库写任何下游消费者专属信息。
- JSDoc 遵循 code-documentation：同步参数/返回类型，不新增 `@example`。
- Stop handler 恒 exit 0（吞一切异常），与现有 `main()` 契约一致；注入只走 stdout deny-JSON。
- `writeState` 是全量覆盖写：Stop 路径建 nextState 必须 `{...prev, ...}` 保留 `bootstrapped` 键，不得冲掉 bootstrap 幂等键。

## 文件职责地图

| 文件 | 动作 | 单一职责 |
|---|---|---|
| `extension/kimi/kb-kimi-events.mjs` | 修改 | 新增纯函数：`buildStalenessMessage`/`buildNudgeMessage`（wrapTag cmd=hook kind=staleness/nudge，镜像 claude renderInjection/renderNudge 文案）、`buildStopDecision(text)`（deny-JSON 包装） |
| `extension/kimi/kb-kimi-hook.mjs` | 修改 | `handleStop(payload)`：模式判定 → evaluateKbDebt（turns）+ evaluateFlowStall → 状态落盘 → deny-JSON 注入；`KIMI_INJECTION_KINDS` 扩为五格；`detectSyncMarker`/`readFlowInstances` 本地实现（桶键 = KB_FLOW_SESSION \|\| 'default'） |
| `extension/kimi.plugin.json` | 修改 | 注册第三条 hook：`Stop` → `node ./kimi/kb-kimi-hook.mjs`（timeout 10） |
| `extension/core/injection-capability.mjs` | 修改 | kimi.staleness → `{supported:true, configDriven:true, allowedEvents:{inject:['Stop'],account:['Stop']}}`；kimi.nudge → `{supported:true, configDriven:true, allowedEvents:{check:['Stop']}, allowedScopes:['global']}`；删 roadmap 注释 |
| `.kb-topology.base.yaml` | 修改 | staleness override 加 `when:{host:kimi} then:{events:{inject:Stop,account:Stop}}`；nudge override 加 `when:{host:kimi} then:{enabled:false, scope:global}`；policyVersion 2026-07-20.a → 2026-07-21.a；更新块头注释（「其余 kind/adapter 仍各自硬编码」已过时） |
| `tests/kimi-hook.test.mjs` | 修改 | fake CLI 投影 staleness/nudge 翻 supported/configDriven；新增 FAKE_STALE_MODE/FAKE_NUDGE_MODE 开关；新增 Stop 进程级用例（见 Task 2/3 矩阵） |
| `tests/kimi-hook-events.test.mjs` | 修改 | 新纯函数的单测（staleness/nudge 文案、deny-JSON 形状） |
| `tests/injection-policy.test.mjs` | 修改 | Test 12 硬编码断言（`:349` 全 ⚙ 计数 13→15、`:353-354` kimi 两格字形）、`:45`、`:97`、`:215` 同步 |
| `tests/injection-consume.test.mjs` | 修改 | `:45/:58/:66`「kimi.nudge 非 ⚙ 不误报」类断言按新矩阵同步 |
| `docs/architecture/injection-config-driven-status.md` | 修改 | §三表 kimi 两格 🚧°→⚙（镜像测试比对对象）、§二过时句（claude 仍写「false」）顺手修正 |
| `TODO.md` | 修改 | 「下一条线：Kimi」条目清账（staleness turns 解锁、nudge global 降级接线）；`:103` 接线轨条目核销 |
| `extension/README.md` / `docs/guide/cli/setup/*.md` | 修改（若提及 kimi 事件清单） | kimi hook 事件从两条变三条（+Stop） |

## Task 1: 纯函数锁定 Stop 注入协议（TDD）

- [x] 1.1 `tests/kimi-hook-events.test.mjs` 先写失败测试：`buildStalenessMessage({level, kbDebt, tick, ticksSinceSync, digest})` L1/L2 文案（镜像 claude renderInjection：L1 陈述句、L2 贴 chains digest、digest 空不留悬空冒号）、`buildNudgeMessage({stalled, digest})`、`buildStopDecision(text)` → `{hookSpecificOutput:{permissionDecision:'deny', permissionDecisionReason:text}}`。
- [x] 1.2 `extension/kimi/kb-kimi-events.mjs` 最小实现三函数（复用 `wrapTag`、clip 预算常量局部定义）。
- [x] 1.3 跑 `node --test tests/kimi-hook-events.test.mjs` 转绿。

## Task 2: kimi.staleness 接线（TDD）

- [x] 2.1 `tests/kimi-hook.test.mjs` fake CLI：投影 staleness 翻 `{supported:true, configDriven:true, mode 由 FAKE_STALE_MODE 控制（缺省 shadow）, thresholds:{volumeUnit:'turns',arm,hard,cooldown}}`；先写失败进程级用例：
  - a. emit + 越 arm 阈值 → Stop stdout 出 deny-JSON 含 staleness 文案；
  - b. shadow → 照记账（state 文件 tick/kbDebt 递增）但 stdout 空；
  - c. off → 不评估不记账、stdout 空；
  - d. kbSync（default.sync mtime 变化）→ armed/归零、不注入；
  - e. 无投影（FAKE_POLICY_FAIL）→ 不评估不记账（fallback=现状无）；
  - f. 断链留痕：矩阵声称 ⚙ 但投影不可用 → KB_KIMI_LOG 含 config-drive-broken staleness；
  - g. state 保留 `bootstrapped` 键不被 Stop 路径冲掉。
- [x] 2.2 `kb-kimi-hook.mjs` 实现 `handleStop` staleness 半幅 + `KIMI_INJECTION_KINDS` 加 staleness。
- [x] 2.3 `kimi.plugin.json` 注册 Stop 事件。
- [x] 2.4 跑 `node --test tests/kimi-hook.test.mjs` 转绿。

## Task 3: kimi.nudge 接线（TDD）

- [x] 3.1 失败用例（fake CLI nudge 翻 supported/configDriven，FAKE_NUDGE_MODE 缺省 off）：
  - a. emit + default 桶实例 mtime 连续不变达 stallTicks → deny-JSON 含 nudge 催办文案；
  - b. 严格相等只 fire 一次（stallTicks+1 不再发）；
  - c. off → 不评估、stdout 空；
  - d. shadow → 评估记账（flowSeen 落盘）不发；
  - e. 实例 mtime 推进 → staleTicks 归零；
  - f. 断链留痕 nudge；
  - g. staleness 与 nudge 同回合命中 → deny-JSON reason 拼接两段。
- [x] 3.2 `handleStop` nudge 半幅 + `readFlowInstances`（default 桶）+ `KIMI_INJECTION_KINDS` 加 nudge。
- [x] 3.3 跑 `node --test tests/kimi-hook.test.mjs` 转绿。

## Task 4: 矩阵翻格 + 拓扑 override + 受影响测试同步

- [x] 4.1 `injection-capability.mjs` 两格翻 ⚙（含 allowedEvents/allowedScopes）。
- [x] 4.2 `.kb-topology.base.yaml` 加两条 kimi override + policyVersion bump + 注释更新。
- [x] 4.3 `x-kb validate` 绿；`x-kb injection-policy --adapter kimi --json` 投影 staleness=shadow(turns,Stop/Stop)、nudge=shadow(global,Stop)；`--status` kimi 两格显 ⚙。
  （执行注：原计划写 nudge=off——与设计 §3.1/§五「有状态 kind 的 enabled:false=shadow」冲突；nudge 属 STATEFUL_KINDS，`enabled:false` 投影即 shadow（照测不推），与设计文档「默认关须显式 opt-in」的配置草图一致，按设计语义执行为 shadow。）
- [x] 4.4 `tests/injection-policy.test.mjs`（Test 12/13、:45/:97/:215）与 `tests/injection-consume.test.mjs`（:45/:58/:66）同步转绿。

## Task 5: 文档与欠账清账

- [x] 5.1 `docs/architecture/injection-config-driven-status.md` §三表两格 ⚙ + §二过时句修正。
- [x] 5.2 `TODO.md`：Kimi 线清账（staleness turns 已解锁、nudge global 已接线默认 off）；接线轨条目核销；新增遗留「kimi staleness 开量（enabled:true）与 nudge opt-in 是独立调优决策」「kimi 三格未经真机端到端验证（P-Kimi-mig 扩为五格）」。
- [x] 5.3 `extension/README.md` 与 setup 文档中 kimi 事件清单 +Stop（若存在）。

## Task 6: 聚合验收

- [x] 6.1 `pnpm run check` 全绿。
- [x] 6.2 本计划 checkbox 全勾、frontmatter status → completed。

## Verify

- `node --test tests/kimi-hook.test.mjs tests/kimi-hook-events.test.mjs tests/injection-policy.test.mjs tests/injection-consume.test.mjs` 全绿。
- `x-kb validate && x-kb injection-policy --adapter kimi --json && x-kb injection-policy --status` 输出符合 4.3。
- `pnpm run check` 全绿。
- 手工模拟：`KB_KIMI_DIR=$(mktemp -d)` 下对 hook 喂 Stop payload，投影 emit + default 桶造停滞实例 → stdout deny-JSON（最终由进程级用例覆盖，人工抽查一次）。

## 剩余风险 / 明确不做

- kimi Stop deny 的「模型继续」语义在真 Kimi 宿主的行为（是否等同 CC block 继续）未真机验证 → 记 TODO 遗留，归 P-Kimi 真机轨。
- staleness 开量（shadow→emit）与 nudge off→on 均为独立调优决策，不在本计划。
- claude 的 `KB_DEBT_EMIT`/`KB_FLOW_NUDGE` env 压制三态不引入 kimi（pi 轨同款 minimal）。
- `validate 的 inert/未实装 INFO 提示`（架构文档 §六欠账）不在本计划。
