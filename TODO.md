# TODO / 工作记录

> 运行态记录：真机验证发现 + 待办。已完成工作详情见 `docs/plans/`，正式测试报告见 `docs/report/`；历史完成叙事在 git 历史里，本面板只挂活跃项与带开放子项的近期完成。

---

## 工作记录 — feat/cli-sync-plugin（x-kb-sync 拓扑云同步插件）

> 状态截至 2026-07-16（收工存档）。设计 `docs/design/2026-07-16-cli-sync-plugin.md`；计划 `docs/plans/2026-07-16-cli-sync-plugin.md`（14 Task，每步含完整可跑代码，照做即可）。worktree `.worktrees/feat-cli-sync-plugin`。

**目标**：外部子命令插件 `x-kb-sync`，把当前库 `.kb-topology.yaml` 经 `gh` push/pull 同步到私有 gist，push/pull 前跑三方冲突分析，冲突可 `--force` 或物化交任意外挂分析。

### 已完成（代码，`node tests/plugin-sync.test.mjs` = 25 passed，均已提交）

- **Batch A**：插件骨架（manifest/help/裸调）+ 接进 `check`；`util`（sha256/原子写/备份）；`locate`（X_KB_DIR/仓根定位）。
- **Batch B**：`conflict`（三方 `analyze` + `decidePush`/`decidePull` 纯函数）；`state`（sidecar `.kb-sync/` state.json + base.yaml 缓存）。review 加固：sidecar 原子写、`readBaseCache` 容错、决策全 verdict×force 用例。
- **Batch C**：`gh` 缝（`runGh`/`GhError`/`ensureOk`）；`gist` provider（create/edit + `gh api` pull/describe + webUrl）；providers 注册表；`repo-id`（repo-url 派生精简 id）。review 修 Task 6 edit 分支去二次 `api()`（原计划自撞测试）。
- **两处设计追加（已并进代码+设计+计划）**：
  1. push/pull **三方冲突分析闸**（五态判定；冲突 `exit 3` + 物化 `.remote`/`.base` + `--json` 契约）；冲突除 `--force` 外可 `--analyze <cmd>` 交任意外挂。
  2. gist 文件名 = `kb-topology.gh-<repoId>.yaml`（`gh-`=provider 标签；`<repoId>` 由 repo-url 派生：自识别 / 防拉错仓 / 一 gist 多仓前向兼容；非点名顺带绕开 dotfile 坑）。

### 待办（下次继续，按计划 Task 顺序；两段审查已切「一次性到底 + 末尾终审」档）

- [ ] Task 7 `materialize`（冲突物化 + `--analyze` 钩子）
- [ ] Task 8 `status` 命令
- [ ] Task 9 `push` 命令（核心）
- [ ] Task 10 `pull` 命令（核心：备份 + 原子写 + `x-kb validate`）
- [ ] Task 11 `open` / `unlink` 命令
- [ ] Task 12 bin 分发接线（含 repo-id → defaultFilename 线程化）+ 经宿主 e2e
- [ ] Task 13 `.gitignore` 工作文件 + 插件 README + `docs/guide/cli/sync-plugin.md`
- [ ] Task 14 真机核 `gh gist create/edit-from-stdin` 语义（需 `gh auth`）+ `pnpm run check` 全绿
- [ ] 整分支终审（Batch C code-review 未跑，并入终审）+ 合并决策 `feat/cli-sync-plugin` → main

### 恢复方式

- 跑测试：`node tests/plugin-sync.test.mjs`（当前 25 passed）；全量：`pnpm run check`。
- 已落模块：`plugins/x-kb-sync/{package.json,bin/x-kb-sync.mjs,lib/{util,locate,conflict,state,gh,repo-id}.mjs,lib/providers/{gist,index}.mjs}`；待落：`lib/materialize.mjs`、`lib/commands/{status,push,pull,open,unlink}.mjs`、bin 真分发。

---

## 待办

- [ ] 设计取舍：path 节点是否 resolve 成内联以抗挑食（token 权衡）
- [x] **Codex host:codex 列真机验（2026-08-03 已验）**：真实 CODEX_HOME（plugin 已装+hooks 已信任）跑 `codex exec "hi"` ×2——rollout history 含 `<x-kb cmd="hook" kind="bootstrap">` developer 注入；Stop delegate 落盘债务状态（session id 与 rollout 一致，armed/tick 正常）；spy CLI（KB_CLI_PATH 记录 argv 透传）抓到真实会话里 `injection-policy --adapter codex --json` 多次调用、零 `--adapter claude`。残余：staleness emit 行为面（>16384 字节触发降频提醒）未真机触发过；`*.token.ittest.*` 未随本轮重跑。
- [ ] **claude/pi/kimi 原生 model 探测接线（model 维通用层）**：通用 seam 已落（`KB_MODEL` env → `injection-policy --model`，四 adapter 同构，`injectionModelArgs()`）；`when:{host:'*',model:...}` 合并在 CLI 投影层免费，`host:'*'`+model 的 I1 校验已闭合（展开全已知 host）。**codex 已自动喂入并真机验（2026-08-03）**：wrapper 从官方 payload `model` 字段写 `KB_MODEL`，spy 抓真实会话 4 次 `injection-policy --adapter codex --model deepseek-v4-flash --json`、零 `--adapter claude`；**pi 经显式 KB_MODEL seam 真机验（同日）**：无头 `pi -p --model deepseek-v4-flash` + `KB_MODEL` env，spy 抓 2 次 `--adapter pi --model deepseek-v4-flash`，投影保 pi 自有 events（context/agent_end）。**剩余未接**：claude（候选：`ANTHROPIC_MODEL` env 待核）/ pi（`model_select` 事件）/ kimi（待研究）原生探测——未接的宿主 model 维规则运行时惰性，仅手动 `--model` 投影或显式 `KB_MODEL` 可见。另：model slug 归一（别名表，如 `deepseek-v4-flash` 各家命名差异）待做；Flash 统一档的 staleness emit 行为面（>16384 字节真触发降频提醒）未真机触发过。
- [ ] **claude staleness 仍 shadow**：`base.yaml` 的 `host:claude` override 是 `enabled:false`（记账不推），与 pi 的默认开不对称。迁移只做了「配置驱动」不改取值，是否要开是独立的调优决策（现在改一行 yaml 即可，无需动码）。
- [ ] **P-Kimi-mig 未验证**：配置驱动五格（2026-07-21 由三格扩为五格，+staleness/nudge）未经真 Kimi 宿主端到端。已验的是直喂 hook 的真实 spawn 路径（A/B/C/D 四组，含「只改 yaml 即改行为」）与进程级测试（fake CLI seam）；「Kimi 真把 hook stdout 追加进上下文」沿用既有结论，未随本轮重测。**Stop deny-JSON 的「阻断 Stop、reason 写回上下文让模型继续」真机语义未验**（文档契约与 PreToolUse 已验证用法同款，但 Stop 上是否等同 CC block 继续未实测）。
- [ ] **kimi staleness 开量与 nudge opt-in 是独立调优决策**：staleness 骑 baseline `enabled:false`=shadow（照记账不推）、nudge 加 kimi override `enabled:false`=shadow（照测不推）。开量（改 `enabled:true`）是后续独立调优，现在改一行 yaml 即可，无需动码（同 claude staleness 条目口径）。
- [ ] **evals 种子库补 `resolved_path` path 节点专用场景**（`README` 标「待补 path-挑食」，现有种子全是内联 payload）。
  - 已知（2026-07-21 临时 fixture，**N=1**）：Kimi k3 对 path 节点**落 cc 档·完整 read**，非 pi 档挑食——探针文件埋校验码 + 标题计数，模型两项都答对。但那是 scratchpad 一次性 fixture，未进种子库、无 N=5 打分。
  - 与「path 节点是否 resolve 成内联以抗挑食」取舍联动决策。
- [ ] **validate 的 inert / 未实装 INFO 提示**（注入基建非目标；需给 `validateInjectionPolicy` 加独立 notices 通道、勿污染 errors[]）。状态文档 §六 末项 `- [ ]`。
- [ ] **pi turns 切换**：staleness pilot 只镜像 bytes 现状；切 turns 是独立调优（一次 yaml 编辑），过渡期 `KB_DEBT_THRESHOLDS` env 仍压过投影，后续单独一版删。
- [ ] N1 `tracked` carrier / 渐进批量（宿主探测 + `kb_ref` + tracked+flow 共存）
- [ ] 定义「x-kb → x-basalt chat」明确触发流程：拓扑加召回节点（`script`/`run-node` 跑 `x-basalt chat --quiet`），让 `xbasalt-recall` 从「只看不做」变确定性执行，不靠模型猜动词
- [ ] 端到端验证 AI-call `x-basalt chat --quiet` / `--json` 只回摘要、隐藏 plan→act→observe 过程：x-basalt 层已确定性证实（`--quiet` → 0 过程行、stderr 空、纯答案，保留 no-recall/exhausted 限定）；缺 pi/agent 经 x-kb 触发这条链路的 e2e，确认吞进模型上下文的 tool 结果纯净（pi bash 合并 stdout+stderr，故必须靠 `--quiet` 而非 stderr 分流）
- [ ] 提交/合并决策：`feat/recall-batch-carrier` → main

### 近期完成（留开放子项，详情见对应 commit / plan / report）

- [x] **210-WARN 断链首抓** → 已排查+修（2026-07-22）：根因是某 claude 会话把全局扩展跑在**无可达 x-kb 拓扑的 cwd**（守卫工作正常，首抓成功）；修法给无拓扑 cwd 出准确文案「未接入 x-kb 拓扑」（不再误导「改 .kb-topology.yaml」），core 加 `classifyInjectionLoad`/`configDriveBrokenNote` + 三宿主 `loadInjectionProbe` 保留 exit-1 body；claude+kimi 真机双证、健康仓零误报、`pnpm run check` 全绿。
  - **开放欠账**：① 投影级失败仍 ⚙ 每格刷 ×5（未塌 ×1）、跨触发未 session-dedup（×42）——`kimi-hook.test.mjs`/`debt-pi.test.mjs` 依赖 `<host>.<kind>` 标签，塌行需重排语义，作独立降噪项。② pi 真 spawn 路径未单独 standalone 真机驱（probe 与 claude/kimi 同源 + 单测绿 + 那两宿主真机）。
- [x] **注入配置缺失 = off**（已决策 2026-07-22）：缺配置一律 `off`、不回落 baseline——全局扩展绝不能往从没接入 x-kb 的仓注入场景/硬闸。
  - [x] **CLI/scenario 路径的无拓扑静默落回** → 已修（2026-07-22，`fix(scenario)`）：真机复现三态定性——裸仓/无 example 是**响亮报错**（exit 1「拓扑文件不存在」，注入路径已覆盖）；真正静默只在「**外部仓 + example 回退成功**」（有 `.kb-topology.example.yaml`、base 经 `${X_KB_HOME}` 可达、无运行时实体），此时 exit 0 吐 x-kb 自家 base 场景、`resolved_path` 直指 x-kb 安装根。判决：example 回退是有意降级（x-kb 自身 dev 也依赖），不拒绝落回，套「让静默可观测」配方——core 加纯函数 `exampleFallbackNote`（仅 `hostRoot≠kbRoot` 的 example 回退时出文案），scenario/scenarios 向 **stderr** 留一行准确 WARN、保 stdout/JSON 纯净。真 spawn `tests/scenario-fallback.test.mjs` 4/4 + `exampleFallbackNote` 单测 4/4、`pnpm run check` 全绿。
    - **残余风险（独立项）**：注入路径的**同款 example-fallback 盲区**——外部消费仓仅 example 无 runtime 时，injection hook 的 `n --json` 会静默注入 x-kb 自家 base 菜单（我的 stderr WARN 走 hook stderr 日志、不进模型上下文）。上次注入修复只处理 `no-topology`（文件缺失），未覆盖「example 回退成功」这条；需在 injection 侧也接 `exampleFallbackNote` 或等价判定。
- [x] **稳定率 N=5 = 2/5**（隔离实跑 pi/deepseek-v4-flash）：consume **5/5** 铁稳、routingHit 4/5、!verbFumble 3/5、**auditLine 2/5（最弱）= 下一个该动的杠杆**。
  - 补证据（claude 真会话 `--resume 25ce1ed5` 回放）：漂移不止弱模型——claude 机制全对但审计行自报 `recall=flow`、实为单跳 `single`。优化点：审计行 recall 档位（none/single/flow）自报准确率。
