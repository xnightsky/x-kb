---
title: overrides —— (host × model × situation) 目标选择器：按运行时身份门控任意策略（设计文档）
status: draft（通用拓扑标准；注入策略是首个消费者，其余消费者随用随接）
date: 2026-07-20
---

> 本文定义一个**通用拓扑构件** `overrides`：用 `(host, model, situation)` 三维、省略即 `*`、最具体者胜的规则表，
> 给**任意策略**（注入 / 场景可见性 / skill 加载 / 特性开关）做**确定性门控**。
> 第一个消费者是注入策略，见 [`2026-07-20-injection-policy-topologization-design.md`](2026-07-20-injection-policy-topologization-design.md)。
> host/model 的分层依据见 [`../architecture/injection-contract.md`](../architecture/injection-contract.md)「适配的是宿主，不是模型名」；
> 实验臂 `host + model + policyVersion` 见 [`../research/recall/calibration.md`](../research/recall/calibration.md)。

## 一句话

`overrides` 是拓扑里的**目标选择器**：一张规则表，每条用 `when: {host, model, situation}` 圈定一个运行时目标，`set:` 调值、`disable:` 关掉某些场景/skill/特性。**省略维即 `*`（任意）**，**最具体者胜**。`host` 是事件/能力面（一 host 一份 adapter，不按模型分叉）、`model` 是策略层（可 `default`、可第三方）、`situation` 是运行情形（开放词表）。它是**通用框架**：注入策略先用，场景/skill/特性门控随后复用同一套。

`adapters:`（注入设计里的 host-only 覆盖）是本构件 `when: {host: …}` 的**退化形**——本文把它一般化。

## 二、动机

- **一维不够**：现在只能按 host 覆盖策略。但同一 host 换模型、进子代理、resume 后，合适的策略强弱并不同——需要 `(host, model, situation)` 才能把策略过滤准。
- **模型是独立轴且早有依据**：injection-contract 明确 host = 事件面（一 host 一 adapter，不按模型分叉），但**模型策略在同一 adapter 上分别标定**；calibration 要求参数绑定 `host + model + policyVersion`。`model` 维就是把这条已预留的策略层显式化。
- **横切复用**：弱模型下、子代理下、某 x-kb 场景下不开某些 skill/特性——这类门控不止注入要用。与其每个消费者各造一套 host/model 键，不如定义一次 `overrides`、大家引用。
- **确定性**：`host`（哪个 adapter）、`model`（宿主已知的运行模型）、`situation`（下节，均为确定性可识别信号）在解析点都可确定得到，故门控是确定性计算，符合「CLI 确定性、AI 语义」的分工——AI 仍做语义选择，`overrides` 只做确定性过滤。

## 三、命名与定位

- **字段名 `overrides`**（替 `adapters:`）：`adapters` 命名的是代码桥（extension/claude|pi），但该字段的职责是「按运行时身份筛选策略的条件覆盖」，名实不符；扩到 model/situation 后 `adapters` 更装不下。`overrides` 诚实——就是带条件的覆盖。
- **第三维名 `situation`**（不用 `context`：撞 pi `context` 事件与「上下文」重载；不用 `mode`：撞注入的 emit/shadow/off；不用 `scope`：撞 nudge 的 session/global）。
- **定位：通用拓扑标准**，不寄生注入文档。注入是首个消费者。

## 四、选择器三维

| 维 | 取值 | 省略 | 含义 |
| --- | --- | --- | --- |
| `host` | `claude` / `pi` / `kimi` / `codex` / … | `*` | AI 工具（= adapter / 事件面），一 host 一份 |
| `model` | `default`（宿主默认）/ `<model-id>`（含第三方）/ `*` | `*` | 该 host 上运行的模型，**策略层** |
| `situation` | 开放词表（见 §五） | `*` | 运行情形（子代理 / 会话来源 / x-kb 场景 …） |

**默认规则：任一维省略即 `*`（匹配全部）。** 故 `when: {host: claude}` ≡ `{host: claude, model: "*", situation: "*"}`。

**运行时注意（2026-08-03 现状）**：注入消费方（claude/pi/kimi adapter）调用投影时均未传 `model`，`when.model`（含 `host:"*" + model` 的写法）当前只在手动 `x-kb injection-policy --adapter X --model Y` 时命中，真实 hook 会话里 model 维是盲区。打通 hook→投影的 model 传递后本条作废。

## 五、situation 词表（调研结果）

`situation` **不是扁平枚举，是若干条"轴"**，每轴一个小值集；**可检测性逐 (host, situation) 不同**——测不到就当不了确定性 gate。

| 轴 | 值集 | Claude | Pi | Kimi | Codex | v1 |
| --- | --- | --- | --- | --- | --- | --- |
| **代理角色** | `main` / `subagent[:type]` | ✅ `agent_id` 存在即 subagent；`SubagentStart/Stop`；可按 type matcher | ？（有 `pi-subagents` 包，**待核**） | ？待核 | ？待核 | **收（仅 Claude 写实）** |
| **会话来源** | `startup`/`resume`/`clear`/`compact`（pi 另有 `reload`/`new`/`fork`） | ✅ `SessionStart.source` | ✅ `session_start` source | △ SessionStart 只观察 | ✅ `SessionStart(startup\|resume\|clear\|compact)` | **收** |
| **x-kb 场景** | 19 个 scenario id 之一 | ✅ 全确定（x-kb 自身即真相源） | ✅ 同 | ✅ 同 | ✅ 同 | **收（最稳；bootstrap 时尚无场景，选定后生效）** |
| 压缩触发 | `manual` / `auto` | ✅ matcher | ✅ `session_compact` | ？ | ✅ Pre/PostCompact | 缓（词表登记） |
| 项目信任 | `trusted` / `untrusted` | ⚠️ hook 内不可读，只能反推 | ✅ `project_trust` 事件 | ？ | ✅ 隐式（项目 hook 仅可信项目加载） | 缓（可检测性逐宿主相反） |
| 交互性/载体 | `interactive`/`headless`/`remote`/`background` | ⚠️ **headless 实时测不到**（仅 `SessionEnd` 事后 `prompt_input_exit`）；`remote` ✅ `CLAUDE_CODE_REMOTE_SESSION_ID` | ？ | ？ | ？ | 缓（最弱；需启动脚本自注入 env） |

**要点**：
- **子代理（Claude 写实）**：`agent_id` 字段只在 subagent 内出现，主会话没有；`agent_type` 单用有歧义（`claude --agent` 启动的主会话也带），须配 `agent_id`。Pi/Kimi/Codex 子代理可检测性**待核**。
- **x-kb 场景是最稳一轴**：与宿主无关、全确定。唯一 caveat：bootstrap 时还没选场景，场景门控在选定后生效。
- **弱轴（信任/交互性）默认不进 v1 词表**：标为「登记、detectable 矩阵按宿主填、暂缓」，避免测不到却当真门控。

## 六、解析：合并，不是路由

先给直觉：`override` 不是「第一个命中的规则生效、其余跳过」的路由表，而是**把所有命中的规则按固定顺序排成一条链、逐条深合并**。链上靠后的规则同名 key 赢，靠前规则的独有 key 全部保留。排序只看两个键：**先比具体度（非 `*` 维数，少者先合并），同具体度才比声明顺序（先声明者先合并）**。所以「写在后面」不保证赢，「更具体」才保证赢。

有效策略 = 从 `defaults`（baseline）起，把**所有命中的 override 按具体度从低到高依次深合并**（实现：`cli/lib/kb-injection-policy.mjs` `resolveKindConfigTraced`）：

1. 命中 = 每一维要么等于当前运行时值、要么是 `*`；**命中即参与，无短路**。
2. **具体度 = `when` 里非 `*` 维的数量**；具体度高的后合并、覆盖低的。
3. 同具体度：以**声明顺序靠后者胜**（先声明者先合并，后被覆盖）。设计承诺的「同具体度且集合相交 → 歧义告警」**尚未实现**（低优先登记，见 [`2026-07-20-override-when-then-merge.md`](2026-07-20-override-when-then-merge.md) §四），当前静默按顺序决胜。

```text
defaults ──▶ 命中的 0-维 ──▶ 1-维 ──▶ 2-维 ──▶ 3-维（全指定）
（越具体越靠右、越后合并、越覆盖左侧；每一级内部按声明顺序）
```

### 6.1 深合并细则：继承 + 覆盖 + 新增

合并是逐 key 的 `deepMerge`（`cli/lib/kb-injection-policy.mjs` 第 24–33 行）：

- **普通对象递归逐 key 合并**（如 `events`）：同名子 key 由后合并者赢，异名子 key 共存；
- **数组与标量整体替换**（通用规则；注入配置当前无数组字段，未来其它消费者适用）：后者给什么就是什么，不逐元素；
- **`undefined` 不能删除字段**：`over === undefined` 时保留 base 值——没有 unset/delete 语义，粗规则设过的字段只能被覆盖、不能被撤销。

### 6.2 工作示例：粗规则（`host: "*"`）与细规则并存

```yaml
staleness:
  enabled: false                                  # baseline
  armThreshold: 6
  hardThreshold: 15
  override:
    - when: { host: '*', model: 'weak' }          # 粗规则 · 具体度 1
      then:
        enabled: true
        events: { inject: Stop, account: Stop }
        armThreshold: 8192
        hardThreshold: 24576
    - when: { host: 'claude', model: 'weak' }     # 细规则 · 具体度 2
      then:
        events: { inject: Context }
        armThreshold: 42
```

对 target `(host: claude, model: weak)`，两条都命中，合并链 = 粗（spec 1）→ 细（spec 2），结果：

```json
{
  "enabled": true,                                       // 继承：细规则没写，粗规则的值生效
  "events": { "inject": "Context", "account": "Stop" },  // 嵌套对象递归合并：inject 被细覆盖、account 保留
  "armThreshold": 42,                                    // 覆盖：细规则比粗规则的 8192 更具体，赢
  "hardThreshold": 24576                                 // 继承：细规则没写，粗规则的值生效
}
```

要点：细规则即使**声明在前也照样后合并**（排序先比具体度），`inject: Context` 赢；粗规则没被细规则碰过的字段以「继承」形式留在结果里。

### 6.3 同级相交：声明顺序是唯一胜负键

```yaml
override:
  - when: { host: 'claude' }                # spec 1，先声明
    then: { armThreshold: 999 }
  - when: { host: '*', model: 'weak' }      # spec 1，后声明
    then: { armThreshold: 1 }
```

对 `(claude, weak)` 两条同为 spec 1、同时命中：后声明者赢（结果 `1`）；交换声明顺序结果变 `999`，且 validate **不报任何歧义**。想表达「claude 下的 weak 例外」，应写成 `{host: 'claude', model: 'weak'}`（spec 2），与任何单维规则都不再同级相交。

## 七、负向门控（`disable`）

override 不只调值，还能**关**：

```yaml
disable: { scenarios: [tech-selection], skills: [kb-plan], features: [staleness] }
```

- `scenarios` / `skills` / `features` 是被门控对象的命名空间；`disable` 从「该目标下可用集」里剔除它们。
- 与 `set: {<kind>: {enabled:false}}` 的区别：`disable` 面向**外部对象**（场景菜单项、skill、特性名），`set.enabled` 面向**当前策略块自己的 kind**。两者可共存。

## 八、可检测性矩阵（`(host × situation) → detectable`，住代码）

`situation` 是开放词表，但**不是每个 situation 在每个 host 都测得到**。仿 injection 的能力矩阵，在 CLI 代码里维护：

```
(host, situation) → { detectable: bool, signal: "<字段/env/事件>" }
```

- 反映 adapter **真能不能在运行时确定该 situation**（如 `(claude, subagent)` = `detectable:true, signal:"agent_id 存在"`；`(claude, headless)` = `detectable:false`）。
- `validate` 交叉校验：`when` 里出现一个该 host **测不到**的 situation → **报错**（否则该 override 静默永不命中，是暗坑）。
- `host: "*"` + 某 situation：要求该 situation 在**它可能作用的所有 host** 都 detectable。x-kb 场景轴天然全 host detectable（x-kb 自身即真相源），故 `host:"*" + situation:<scenario>` 合法；host 特有 situation（如 subagent 目前仅 Claude 写实）必须 pin `host`。

这把 §五那张表变成机器可校验的事实：能门控的一眼可辨，测不到的写了就被拦。

## 九、消费者（本地字段，像 `disable` 一样到处用）

`override` **不是中央表，是本地字段**——像 `disable` 一样，写在对象自己身上、作为 `disable` 的**兄弟节点**，**只改「自己」**在某 target 下的取值/开关。`disable` 用在哪些地方，`override` 就能用在哪些地方；无中央登记、不跨对象控制、无上游聚合。

| 对象（谁身上写） | override 改自己的什么 | 状态 |
| --- | --- | --- |
| 注入 kind（`staleness`/`nudge`/…） | 自己的 `enabled` / 阈值 / `mode` | **首个消费者**（注入设计的 host-only 覆盖是其退化形） |
| skill 节点 | 自己的 `disable`（条件版：某 target 下不载入我） | 未来：弱模型/子代理下不载入重 skill |
| 场景节点 | 自己的 `disable`（条件版：某 target 下不进菜单） | 未来：某 situation 下自己隐藏 |
| 任意带 `disable`/开关的对象 | 自己的那个开关 | 未来：随用随接 |

框架相同（选择器语义 + 解析 + 可检测性门控），挂载点各在对象本地。

## 十、schema 形状

`override` 是**本地字段**——写在对象自己身上、兄弟于 `disable`；谁要在某 target 下变，就在谁的定义处写，**只改「自己」**，无中央表、不跨对象。

```yaml
# 注入 kind：staleness 自己声明「弱模型下开我」
# （v1 落地：注入块实际路径 cli.hook.injection，且**未采用** defaults: 包层——各 kind 直接挂
#  injection 下；见注入设计 §三 与 plan 决策 D1、D4。本草图保留原选择器语义，仅路径/包层对齐实现。）
cli:
  hook:
    injection:
      staleness:
        enabled: false
        override:                          # 兄弟于 enabled；只改本 kind 自己
          - when: { host: claude, model: claude-haiku-4-5 }
            then:
              enabled: true                # 弱模型：开路由再同步

# 未来消费者：某 skill 自己声明「子代理下不载入我」
skills:
  kb-plan:
    disable: false                         # 无条件开关（现有字段，已用在很多地方）
    override:                              # 条件版 disable，兄弟节点，只改自己
      - when: { host: claude, situation: subagent }
        then:
          disable: true                    # 子代理下不载入「我自己」

# 未来消费者：某场景自己声明「写文档场景/子代理下不进菜单」
scenarios:
  tech-selection:
    override:
      - when: { host: claude, situation: subagent }
        then:
          disable: true                    # 只隐藏「我自己」
```

`validate` 规则汇总：`when` 各维取值合法性；`situation` 在对应 host 的可检测性（§八）；`override` 只能改**本对象**的字段（不得跨对象）；同具体度歧义告警。

## 十一、与注入设计的衔接

- 注入设计里的 `adapters: {claude: {…}}` **等价于** `overrides: [{ when:{host:claude}, set:{…} }]`——host-only 退化形。
- 迁移：注入文档的 `adapters` 段改写为 `overrides`，`hosts.<host>.models/contexts` 那版嵌套作废（嵌套表达不了交叉积、还逼出 `_` 魔法键，已弃）。
- 注入的 `events`（角色→宿主事件）、`mode`（emit/shadow/off）不变，只是它们现在挂在 `overrides` 命中后的有效策略上。

## 十二、非目标 / 待定

- **弱轴延后**：交互性（headless 实时测不到）、Claude 项目信任（hook 内不可读）不进 v1 词表；要用得靠启动脚本自注入 env 或等宿主补字段。
- **Pi/Kimi/Codex 子代理可检测性待核**：v1 只把 `(claude, subagent)` 写实；其余标待核，核实前不得当 detectable。
- **`model` 的第三方标识规范化待定**：不同 host 报告的 model id 格式不一，`default` 如何解析成具体 id、第三方模型如何归一，留后续。
- **解析冲突的确定性**：同具体度「声明顺序靠后者胜」是初版约定；若实践证明易错，可改为「拒绝歧义、强制 pin」。
- **不做语义门控**：`situation` 只收确定性可识别信号；目标变化/复杂度等语义判断不进本维（那是 classifier 的事）。

## 血缘

- 首个消费者（注入策略拓扑化）：[`2026-07-20-injection-policy-topologization-design.md`](2026-07-20-injection-policy-topologization-design.md)
- host/model 分层依据：[`../architecture/injection-contract.md`](../architecture/injection-contract.md)（「适配的是宿主，不是模型名」+「模型策略分别标定」）
- 实验臂 host+model+policyVersion：[`../research/recall/calibration.md`](../research/recall/calibration.md)
- Claude situation 可检测性校准源：Claude Code 官方 [hooks](https://code.claude.com/docs/en/hooks.md) / [sub-agents](https://code.claude.com/docs/en/sub-agents.md) / [env-vars](https://code.claude.com/docs/en/env-vars.md)（`agent_id`、`SessionStart.source`、`SessionEnd.session_end_reason`、`CLAUDE_CODE_REMOTE_SESSION_ID`）
- Pi/Codex situation：[`../architecture/injection-contract.md`](../architecture/injection-contract.md)（`session_start` sources、`project_trust`、Codex `SessionStart(startup\|resume\|clear\|compact)`）
