# @skill/kb — 知识管理 Skill 族

项目内部知识体系:**默认入口 kb-routing**(可再入调度器) + 成员 **召回(recall)**、**计划落地(plan)**、**外部源(websearch / ext-deepwiki / ext-context7 / ext-notion)**、**文档园丁(curate)**、**诊断(doctor)**。
全部是纯 Markdown 指令 skill,不含运行时代码;路由决策收口在 kb-routing(判断零读取、先宣告后带目录分发、强提示词随任何调用走、AI 可自主直调=留白),成员靠 handoff 互相交接,外部源公共协议在 `docs/external-sources-protocol.md`,靠 `.kb-manifest.yaml` 统一路径与外部源硬开关。

---

## 一图看懂:一次知识操作怎么流转

```
              用户输入 / Agent 执行中发现信息不足
                          │
                          ▼
              ┌─────────────────────────────────────┐
              │  kb-routing(默认入口,零读取,可再入)    │◄── 业务流程中途再入
              │  ① L0 短路?── 机械操作/确信充足/重复  │──→ 宣告一行,不走 KB
              │  ② 宣告触发链路(强提示词,人类可读)     │    AI 自主直调成员=留白
              │  ③ 多级决策树分发                     │    合法,宣告随行
              └─────────────────┬───────────────────┘
          ┌─────────────────┼─────────────────┐
          │ 读内部状态        │ 查外部世界        │ 要落笔
          ▼                  ▼                  ▼
    ┌───────────┐    ┌──────────────┐    ┌───────────┐
    │ kb-recall │    │ 外部源 skills  │    │  kb-plan  │
    │   只读     │    │ websearch    │    │    写     │
    └─────┬─────┘    │ ext-deepwiki │    └─────┬─────┘
          │ 子模式 ×4  │ ext-context7 │          │ 子模式 ×4
          ▼          │ ext-notion   │          ▼
    深度 L0–L4       └─────┬────────┘     存储策略
    (按文件数分层)         │ 信源 S0–S4      (临时 / 规范)
                    (校准+探测+跳过,共享协议)
          │                  │                  │
          └────────┬─────────┴────────┬─────────┘
                   ▼                   ▼
            结果校验 / 冲突检测     级联 & Handoff
            (source tracking)     (互相交接,见下)
```

> **拓扑真相源**：完整调度拓扑（含薄皮源直达、external 公共层三种进入条件、doctor↔curate 联动）见 [`skills-def/kb-routing/references/`](skills-def/kb-routing/references/) 下 **Mermaid 生成物**（`generated-topology-*.mmd.md`，由 `topology.yaml` 经 `kb-cli render` 导出）与运行时目录动词 `kb-cli chains`；本图只画主干。

**约束维度各不相同**(别套错):
`kb-recall` 用**深度协议**(读几个文件,L0–L4);外部源 skills 用**信源等级**(S0–S4)+ **E0–E3 档位**(动几个源);`kb-plan` 用**存储策略**(临时 or 规范归档);`kb-curate` 用**审批闸门**(scan 只读 / propose 只写提案 / execute 必须人批)。深度分层是 recall 专属。

> **kb-curate 不在上图主流转内**:文档园丁(清理/合并/去冗余),人工触发或 kb-doctor 警示联动只读 scan(`policy.curate_initiation` 档位);propose 仍人发起、execute 必须人批。详见 [`skills-def/kb-curate/SKILLS.md`](skills-def/kb-curate/SKILLS.md)。

---

## 成员 Skill 的职责边界

| Skill | 职责 | 读/写 | 约束维度 | 典型场景 |
|-------|------|-------|----------|----------|
| **kb-recall** | 读仓库内部状态:规则、计划、决策、skill 定义 | 只读 | 深度 L0–L4 | 行动前确认当前规则和进度 |
| **kb-websearch** | KB 层 web 检索:research-first + 信源校准 + 跳过留痕 | 读 → 可选写 | 信源 S1–S3 | 生态发现、业界怎么做 |
| **kb-ext-deepwiki / context7 / notion** | 薄皮扩展源(需安装;锁定仓库深读 / 已知库速查 / Notion 私库) | 读 → 可选写 | 注册表硬开关 + 信源上限 | 单源明确信号直达 |
| **kb-plan** | 写 TODO.md、`${plans}/`、Decision Log、Evidence、`${roadmap}/` | 写(建设性) | 存储策略 | 落地计划、阶段总结、复盘、路线图 |
| **kb-curate** | 清理/合并/去冗余既有文档,扫描账实差 | 写(破坏性,人批后) | 审批闸门 | 收口后维护、合并重复调研、修剪膨胀规则 |
| **kb-routing** | KB 族唯一入口:零读取路由判断+触发链路宣告+分发 | 不读不写 | 决策表(含 L0 短路) | 任何涉及仓库知识的任务第一站 |
| **kb-doctor** | 诊断与风险分级警示（调独立检查脚本：consistency / routing / topology / drift）| 只读（低级自动修转交专用工具，doctor 不直接写盘）| 风险分级表 | 收口深检、体系健康疑问跟进 |

> **互斥原则**:内部状态用 recall,外部信息用对应源 skill(广域 websearch / 锁定仓库 deepwiki / 已知库 context7 / 私库 notion),落笔新计划用 plan,清理旧文档用 curate(plan 建设性写 vs curate 破坏性写)。
> 一个边界陷阱:方向类元问题(“以后做什么”“下一步”“优先级”)归 **kb-plan 的 roadmap 子模式**,不归 recall;纯“当前状态/做到哪了”才归 recall。

---

## 路由决策图:该用哪个?

> 本图与速查表是 kb-routing 决策表的展开图示;判据真相源在 [`skills-def/kb-routing/SKILLS.md`](skills-def/kb-routing/SKILLS.md)。

```
                          收到一个意图
                               │
                        [kb-routing 宣告]
                               │
       ┌───────────────────────┼───────────────────────┐
       │                       │                       │
  只是想知道              想知道外面              想把结论 / 计划
  仓库里现在是             有什么 / 怎么做           固化下来
  什么状态?               / 哪个好?                / 更新路线?
       │                       │                       │
       ▼                       ▼                       ▼
  ┌──────────┐           ┌────────────┐          ┌──────────┐
  │ kb-recall│           │ 外部源 skills │          │ kb-plan  │
  └──────────┘           └────────────┘          └──────────┘
       │                       │                       │
  「为什么/当初」→历史追溯   「查一下/有什么库」→websearch 「落地/记录」→plan-write
  「这模块干嘛」→域理解     「这仓库的API」→ext-deepwiki  「以后做什么」→roadmap
  「进新目录」→边界感知     「这函数怎么用」→ext-context7 「总结/收口」→stage-summary
  「可能/大概」→确信度验证  「对比/沉淀/多源」→routing排链 「复盘/教训」→retrospective
```

### 场景 → Skill 路由速查表

| 场景 | 分类 | 路由到 | 子模式 | 默认深度 |
| --- | --- | --- | --- | --- |
| 实现功能 | 任务型 | kb-plan | — | L2 |
| 技术选型 / 调研 | 任务型 | kb-websearch(广域)/对应源 skill | — | E1 |
| 写执行计划 | 任务型 | kb-plan | plan-write | L2 |
| 修 Bug | 任务型 | kb-recall | — | L1 |
| 根因分析(“为什么”) | 分析型 | kb-recall | history-trace | L3 |
| 风险评估 | 分析型 | kb-recall | domain-understand | L2 |
| 方案评估 / 对比 | 分析型 | kb-routing 排链(comparison,共享协议) | — | E2 |
| 阶段总结 / 收口 | 报告型 | kb-plan | stage-summary | L2 |
| 复盘 / 教训 | 报告型 | kb-plan | retrospective | L3 |
| 进入新模块 / 边界 | 感知型 | kb-recall | boundary-sense | L1 |
| 出现“可能/大概” | 感知型 | kb-recall | confidence-check | L1 |
| 方向类元问题(“下一步”) | 方向型 | kb-plan | roadmap | — |
| 清理/瘦身/合并文档 | 维护型 | kb-curate | scan → propose →(人批)→ execute | L2 |
| 文档健康检查（示例） | 维护型 | health-check | — | L1 |

---

## 子模式总览

| Skill | 子模式 | 触发信号 | 输出 |
|-------|--------|----------|------|
| **kb-recall** | boundary-sense | 进入新 `demos/*`、`packages/*` | 局部规则 + 模块摘要 |
| | confidence-check | 输出现“可能/大概/应该是” | 验证结果 + 证据来源 |
| | history-trace | “为什么/当初/历史原因” | 根因假设 + 证据链 |
| | domain-understand | “这模块干嘛/架构” | 模块职责 + 接口 + 依赖 |
| **外部源 skills** | （无子模式,按源分工） | websearch=广域 / ext-deepwiki=锁定仓库 / ext-context7=已知库 / ext-notion=私库 | 候选+信源等级;persist/comparison 走共享协议 |
| **kb-plan** | plan-write | “落地/记录/写计划” | 计划文件 + TODO 链接 |
| | roadmap | “先做什么/以后做什么/优先级” | 路线图 + 专家建议 |
| | stage-summary | “总结/收口/汇报” | 已完成/未完成/验证状态/剩余风险 |
| | retrospective | “复盘/回顾/教训” | 目标vs结果 + 偏差分析 + 方法论沉淀 |
| **kb-curate** | scan | “体检/扫一下/哪些文档烂了” | 候选清单(只读) |
| | propose | “清理/瘦身/合并/去冗余” | 清理提案(≤10 项,等人批) |
| | execute | 用户批准提案(逐项编号或“全批”) | 变更 + 后置校验报告 |

---

## 深度协议(kb-recall 专属):读多少文件

```
  L0  不召回 ──────────── 机械操作 / 确信充足 / 重复召回
   │  ▲ 触发命中
   ▼  │ 信息够了就停
  L1  ≤5 文件 ─────────── 单模块明确任务
   │  ▲
   ▼  │  ↑ 升级:读完仍有未解答的问题
  L2  ≤10 文件 ────────── 需参考规则或计划
   │  ▲
   ▼  │  ↑ 升级:发现跨模块依赖 / 历史决策冲突
  L3  ≤20 文件 ────────── 跨模块、追溯历史决策
   │  ▲
   ▼  │  ↑ 升级:架构级变更,全局一致性
  L4  20+ 文件 ────────── 需显式确认
```

- **升级信号**:读完直接相关文件仍有疑问 → 升一级。
- **降级信号**:已读文件 >50% 与任务无关 → 降一级;token 即将耗尽 → 强制截断并报告“已读 N/M,未完全召回”。

---

## 级联 & Handoff:三件套怎么互相接力

```
            ┌──────────────────── 自动级联(kb-recall 内,max_depth=2)
            │
   边界感知 ──→ 确信度验证 ──→ 历史追溯
   (boundary)  (confidence)   (history)
            超过累计文件上限则降级 / 终止

  ── 跨 skill Handoff(带 payload 交接)──

        ┌─────────────┐  需外部知识   ┌─────────────┐
        │  kb-recall  │ ───────────→  │ 外部源 skills │
        │   (只读)     │ ←───────────  │ (读→可选写)  │
        └──────┬──────┘  对照内部状态  └──────┬──────┘
               │ 要落地                       │ 要落地 / 路线判断
               ▼                              ▼
        ┌─────────────────────────────────────────┐
        │              kb-plan (写)                 │
        │   plan-write / roadmap / summary / retro  │
        └─────────────────────────────────────────┘
```

**Handoff payload(关键字段)**:
- `recall → 外部源`:`question` / `internal_context` / `conflicts[]`
- `recall → plan`:`current_todo_exists` / `active_items[]` / `conflicts[]` / `unread_but_relevant[]`
- `外部源 → plan`:`findings[]`(URL+信源等级) / `gaps[]` / `queries_used[]` / `persist_path`
- `plan → 外部源`:`question` / `known_constraints[]`(避免检索不兼容方案)

> **Agent-Initiated(再入)**:所有成员都支持业务执行中主动调用——发现信息不足即构成 kb-routing 再入信号,带上 `question + 当前上下文`,宣告随行;同样受深度上限/级联深度/硬开关约束。

---

## 不触发条件(反向指引)

| 条件 | 原因 | 判断方式 |
| --- | --- | --- |
| 机械操作 | rename/move/format 不需要知识 | 动词匹配 |
| 确信度充足 | 已有足够信息 | 无疑问词、无不确定表达 |
| 重复召回 | 同 session 已召回过 | 缓存命中 |
| 用户拒绝 | “不用查了” | 显式否定 |
| 纯输出阶段 | 正在生成已有结论 | 生成阶段标记 |
| 小范围已知改动 | 单文件、无跨模块依赖 | 影响范围分析 |

---

## 路径变量:`.kb-manifest.yaml`

各成员 skill 正文用 `${key}` 变量表示可配路径,执行前解析为实际路径:

```
SKILL.md 里的 ${plans}
        │
        ▼
node skills-def/kb/cli/kb-resolve.mjs plans
        │
        ▼
读仓库根 .kb-manifest.yaml 的 paths.plans ──(缺失/解析失败)──→ 回退硬编码 DEFAULTS
        │
        ▼
   docs/plans
```

| Key | 默认路径 | 含义 |
|-----|----------|------|
| `rules` | `.` | 仓库根规则(AGENTS*.md) |
| `panel` | `.` | 执行面板(TODO.md) |
| `plans` | `docs/plans` | 执行计划归档 |
| `research` | `docs/research` | 调研文档 |
| `roadmap` | `docs/roadmap` | 路线图 |
| `guides` | `docs/guides` | 指南文档 |
| `skills` | `skills-def` | Skill 源码 |

> ⚠️ **关键区分**:这些变量指向的是 kb skill **运行时操作的“项目级”知识目录**(plan 往 `docs/plans/` 写项目计划、recall 从 `docs/research/` 读项目状态),是模块**作用于**的对象。
> 而**“描述 kb 模块自身”的文档**(设计调研、改版计划、验证协议)收在模块内 `docs/`(见 `docs/README.md`),两者不要混淆,也不要把这些变量重定向到模块 `docs/`。

---

## CLI 脚本

| 脚本 | 路径 | 用途 |
|------|------|------|
| `kb-manifest.mjs` | `cli/lib/` | `.kb-manifest.yaml` 的唯一解析入口;其余消费方共享此模块,避免重复实现 |
| `kb-resolve.mjs` | `cli/` | CLI 工具,按 key 输出 manifest 对应路径(缺失时回退默认值) |
| `kb-check-consistency.mjs` | `cli/` | 一致性检测:TODO.md 归档链接、plans/ status、superseded_by 指向、manifest 路径 |
| `kb-check-routing.mjs` | `cli/` | 路由结构静态校验:触发词互斥、子模式 fixture 覆盖、级联引用闭合 |
| `kb-cli.mjs` | `cli/` | KB 路由 CLI 总入口:`validate/render/resolve/chains/flow/chain add|edit|rm`;`kb-flow` 已收编为内部 reducer 库,不再直调 |
| `kb-topology-chains.mjs` | `cli/commands/` | 构建 `kb-cli chains` 运行时目录（链谱模板、成员、L0、活跃实例、命中建议） |
| `kb-topology-config.mjs` | `cli/commands/` | `kb-cli chain add/edit/rm` 配置动词:写 topology.yaml→自动 validate→自动 render |

---

## 测试

两层（行为判分已从自养 harness 迁到 recall-eval，详见 [`docs/design/2026-06-09-recall-eval-migration.md`](docs/design/2026-06-09-recall-eval-migration.md)）：

**[1] 静态自洽（无 token）** — `pnpm -F @skill/kb run check`：

```bash
pnpm -F @skill/kb run check:consistency  # KB 体系一致性
pnpm -F @skill/kb run check:routing      # 触发词互斥 / 子模式覆盖(读 .recall/) / 级联闭合
pnpm -F @skill/kb run test:policy        # manifest policy 解析(确定性)
pnpm -F @skill/kb run test:flow          # kb-cli flow 链路状态机(start/next/amend + 多会话隔离 + TTL 淘汰)
```

> **红线（必须支持）**：每个 KB cli/机制必配确定性测试，且**所有测试都纳入聚合 `check`**——不留孤儿测试。新增脚本时同步加 `test:*` 脚本并接进 `check`（当前 `check = consistency && routing && policy && flow`），一处对账、`pnpm -F @skill/kb run check` 全绿才算自洽。

> **eval 红线（题面不得泄露答案）**：recall-eval fixture 的 `question` 只给**原始场景**——用户真实说了什么、要做什么。**绝不**在括号里剧透分类/链路（如"（三跳复合 recall→websearch→plan）""（无歧义机械重构）"），也**不写**"须提到 X"。把答案印在题面上，模型只是照抄、eval 测了个寂寞（"那还路由个屁"）。答案只活在 `decision`/`must_include`（判分用），题面不得出现。环境事实（如"deepwiki 未挂载"）算合法上下文可留，分类结论/期望输出不算。**自检**：把 `question` 给一个没读过本仓的人，他不该能照抄出 `chosen_skill`。这是"给意图与场景、别给答案与策略"在 eval 层的落地——任何"让 AI 输出判断"的提示词同理。

**[2] 行为判分（recall-eval `.recall/` 队列）** — 路由/召回决策用 `decision` 具名字段裁决（`knockout` 否决 + 双极累加）。两层落位：`kb/.recall/`（联动:first-touch/routing）+ `kb-<member>/.recall/queue.yaml`（各成员子模式）。schema 校验无 token；`--live` 真调模型（花 token，provider 配置走 `~/.recall-replay.env.yaml`）。

```yaml
# skills-def/kb-recall/.recall/queue.yaml 片段
expected:
  must_include: ["局部规则", "模块摘要"]        # 软关键词桶
  decision:
    answer_mode:  { eq: boundary-sense, knockout: true }  # 选错子模式=失格
    answer_depth: { eq: L1, weight: 1 }
    would_scan:   { eq: no, weight: 1 }          # 轻召回跑扫描=双极反效果
```

> 分层口径:`[1]` 只证明规格自洽,**不代表 Agent 行为正确**——后者靠 `[2]` 真实模型回放。

---

## 文档

模块自身的设计/调研/协议文档收在 `docs/`,见 [`docs/README.md`](docs/README.md):

| 路径 | 内容 |
| --- | --- |
| `docs/research/` | kb 体系设计调研(9 维度 + 路由/拓扑/manifest 设计 + 建议,共 14 篇) |
| `docs/design/2026-05-29-kb-skill-v2.md` | v2 改版方案:子模式/深度协议/级联/路径变量化 |
| `docs/subagent-replay-protocol.md` | 隔离子代理回放验证协议(被 kb-recall 引用) |
| `docs/design/2026-06-09-recall-eval-migration.md` | 行为测试迁移 recall-eval(decision 具名裁决,取代 behavior-test.md) |
| `docs/kb-cli-guide.md` | kb-cli 人类操作教程:路由目录、拓扑校验与渲染、场景匹配、flow 多跳链、独立脚本与 CI 接入 |

---

## 目录结构

```
skills-def/kb/
├── skills-def/kb-routing/SKILLS.md     # 默认入口:多级决策树+再入环+强提示词机制+多跳链交 kb-cli flow 流转(拓扑真相源)
├── skills-def/kb-recall/SKILLS.md      # 内部知识召回(只读)        子模式 ×4
├── skills-def/kb-plan/SKILLS.md        # 执行计划 / 路线图写入        子模式 ×4
├── skills-def/kb-websearch/SKILLS.md   # KB 层 web 检索(标准能力+KB 感知)
├── skills-def/kb-ext-deepwiki/        # 薄皮扩展源(需安装:MCP/CLI)
├── skills-def/kb-ext-context7/        #   …源↔skill 一比一,公共协议在 docs/
├── skills-def/kb-ext-notion/          #   …提交默认关闭
├── skills-def/kb-curate/SKILLS.md      # 文档园丁(清理/合并,人批后写)  子模式 ×3
├── skills-def/kb-doctor/SKILLS.md      # 诊断与风险分级警示（调独立检查脚本）        子模式 ×3
├── cli/                         # 共享脚本与路由 CLI 入口（原 helper/ 已分层迁入）
│   ├── kb-cli.mjs               # 入口/分发器（薄壳）：validate / render / resolve / chains / flow / chain add|edit|rm
│   ├── kb-resolve.mjs           # 独立解析 CLI：manifest 路径与 policy 档位
│   ├── kb-scan-drift.mjs        # 死路径侦察（kb-curate scan 的确定性子步骤）
│   ├── kb-check-consistency.mjs # 一致性检查 CLI
│   ├── kb-check-routing.mjs     # 路由结构静态校验 CLI
│   ├── kb-check-topology.mjs    # topology.yaml ↔ README 单向对账 CLI
│   ├── kb-trigger-rate.mjs      # 路由自发率粗测（观察件，手动跑）
│   ├── lib/                     # 共享内核 + 持久化
│   │   ├── kb-manifest.mjs      # .kb-manifest.yaml 唯一解析入口
│   │   ├── kb-topology.mjs      # topology.yaml 唯一解析入口
│   │   ├── skill-map.mjs        # skill 全名 ↔ kb-flow 短名双向映射
│   │   ├── output.mjs           # 终端 ✓/✗/⚠ 输出辅助
│   │   └── artifacts.mjs        # 渲染产物批量写盘
│   ├── domain/                  # 领域逻辑
│   │   ├── kb-topology-validate.mjs  # topology 扩展校验（schema + 结构约束）
│   │   ├── kb-topology-resolve.mjs   # 场景特征确定性匹配
│   │   ├── kb-topology-flow.mjs      # topology.chains → kb-flow 链字符串实例化
│   │   └── kb-flow.mjs               # 多跳链 reducer 状态机（内部库，入口为 kb-cli flow）
│   ├── render/                  # 渲染层
│   │   └── kb-topology-render.mjs    # topology.yaml → Mermaid 生成物
│   └── commands/                # 子命令 handler
│       ├── kb-topology-chains.mjs    # chains 动词数据装配与输出
│       ├── kb-topology-config.mjs    # chain add/edit/rm 配置动词
│       ├── validate.mjs                # validate 子命令入口
│       └── render.mjs                  # render 子命令入口
├── .recall/                # recall-eval 联动队列（跨成员路由判分）
│   ├── first-touch.yaml                      # 出发点/第一跳(8)
│   ├── routing.yaml                          # 路由编排:复合/比较链/L0/源回退/多跳流转/维护环/方向消歧/再入(8)
│   ├── ctx-probe.yaml + probe-*.md           # context 注入回归探针
│   └── _global-prompt.md                     # global 层工具中立 fixture
├── kb-<member>/.recall/queue.yaml            # 各成员独立子模式判分(recall/plan/websearch/doctor/curate)
├── tests/policy.test.mjs   # manifest policy 解析(确定性)
├── tests/flow.test.mjs     # kb-cli flow 链路状态机 + 多会话隔离 + TTL 淘汰(确定性)
├── docs/                   # 模块自身文档(见 docs/README.md)
└── package.json
```
