# x-kb（`@skill/kb`）— 知识管理 Skill 族 + 拓扑编排 CLI

> [!WARNING]
> **本项目已于 2026-12-01 归档（只读）**，不再继续维护这套“大而全、跨宿主自建中间层”的运行时 CLI、拓扑编排引擎与多宿主 Hook 扩展。

## 为什么归档

一句话总结：**`x-kb` 最初只是想给 AI 编码代理沉淀一套轻量知识纪律，但为了对抗模型遗忘与多宿主差异，逐渐膨胀成一个“大而全、自造一层”的重型中间层；而实践证明，宿主原生 Skills 配合按需的轻量技巧与单平台/单场景薄插件，比维护一套通用大底座更有效、也更可持续。**

### 1. 一张图看懂它为什么越来越重（38:1 的脚手架税）

```text
  原始诉求：纯 Markdown 知识纪律（skills-def/ + skills-data/ ≈ 1,427 行）
       │
       ├── 痛点① 模型长会话飘远 / 忘走流程
       │     └─► 造 staleness 路由债 + nudge 催办 + 四宿主 Hook（extension/ 3,041 行）
       │
       ├── 痛点② 场景/文档/多仓配置容易漂移
       │     └─► 造 .kb-topology.yaml + extends + 变量 + flow 状态机 + 校验 CLI（cli/ 5,096 行）
       │     └─► 再长出图谱可视化 / Gist 三方冲突同步等外围插件（plugins/ 2,816 行）
       │
       ├── 痛点③ 按需读 Skill 自身引发高重读率（实测 49.4%）
       │     └─► 再叠 readanchor + readGate 软 stub 给自造机制打补丁
       │
       └── 配套守卫：确定性测试 13,852 行 + 架构/设计/调研/实测文档 28,690 行
```

真正承载知识纪律的正文只有约 **1.4k 行**，但为了“让模型稳定照做”和“抹平多宿主差异”，外围长出了 **1.1 万行运行时代码、1.38 万行测试与 2.86 万行配套文档**——大量工程精力消耗在维护自造抽象及其次生问题，而非直接提升业务研发效率。

### 2. 六层核心机制的实证复盘

仓内保留了完整的调研与真实宿主实测记录，逐层复盘后，各机制退场原因如下：

| 机制层 | 原本想解决什么 | 仓内一手实证与现状 | 退场结论 |
| --- | --- | --- | --- |
| **路由分发管道**（`kb-routing` / 场景菜单） | 避免把全部规则塞爆系统提示词，按意图懒加载 | 主流宿主原生 Skills 渐进式披露（`.agents/skills`）+ 目录级 `AGENTS.md` 效果已经很好，且无额外中间层摩擦 | **已被原生能力覆盖**，无需在用户态再包一层路由器 |
| **场景库 + `kb-flow` 状态机**（19 场景 + 12 线性链） | 把多步研发流程固化成确定性状态流转 | [`industry-refresh-2026-07.md`](docs/research/industry-refresh-2026-07.md) 记录 `kb-flow` 近 12 次真实会话仅 1 次自测触发（**接近零采纳**）；[`TODO.md`](TODO.md) 实测中私有 CLI 动词还引入猜动词失误（`!verbFumble` 3/5、整体稳定率 2/5） | **正收益未证，反而增加私有 CLI 动词摩擦** |
| **`staleness` 路由债 / `nudge` 停滞催办** | 对抗长会话注意力衰减，飘远时注入提醒拉回轨道 | 理论立意最扎实，但看 [`.kb-topology.base.yaml`](.kb-topology.base.yaml)：Claude 轨道长期处于 `enabled: false`（shadow），强模型轨道（如 `gpt-5.6-sol`）阈值一路放宽至 64KB / 192KB + 3 回合冷却以防打扰 | **本质上是弱模型护栏**，在前沿强模型下边际价值快速收窄，上下文噪音却恒定存在 |
| **`readanchor` / `readGate`**（已读锚点与重读去重） | 抑制长会话反复重读同一 Markdown 文档 | [`2026-09-04-pi-md-reread-profile.md`](docs/report/2026-09-04-pi-md-reread-profile.md) 统计 374 个会话发现：重读率最高的恰是 **`kb-skill` 自身（49.4%，39/79）**，远高于常驻规则（2.4%）和宿主原生 Skill（8.0%），且 53.6% 紧跟 compaction 失忆；而 Claude Code 2.1.86+ 已原生内置 unchanged read dedup | **属于宿主 harness 内核职责**，在下游知识库里复刻属于替宿主补课，长期必然被吞 |
| **四宿主 Hook 投递层**（Claude / Codex / Pi / Kimi） | 跨宿主统一投递 bootstrap、gate、reminder | [`injection-contract.md`](docs/architecture/injection-contract.md) 记录四家在事件语义（进程外 hook vs 进程内 extension）、上下文注入口、输出截断上限（如 Codex 2,500 token）、`Stop` 阻断语义、transcript 稳定性与信任机制上全部异构 | **跨宿主大一统维护税极高**，大量待办沦为还适配债与跨仓误报降噪债 |
| **外围拓扑生态插件**（`x-kb-graph` / `x-kb-sync`） | 可视化拓扑图、多机同步 `.kb-topology.yaml` | 依附于重型拓扑层本身 | 当底层拓扑不再作为日常必需品时，外围插件失去存在前提 |

### 3. 架构转向：不再维护“大而全中间层”，改走轻量垂直组合

归档 `x-kb` 并不意味着“不需要提示词注入”或“不需要插件”，而是放弃**试图用一个跨多宿主、包揽路由/状态机/注入/去重的通用大底座解决所有问题**，转而采用边界更清晰的分层组合：

1. **默认优先用宿主原生 Skills + 分层 `AGENTS.md`**
   - 宿主原生 Skills 的渐进式披露、触发稳定性和上下文占用已经足够好（实测重读率 8.0% vs 自建按需读 kb-skill 49.4%），绝大多数知识与流程直接写成原生 Markdown Skill 即可，零运行时维护成本。
2. **原生静态 Skill 不够用时，在 Skill 层做轻量演进**
   - 例如按项目/上下文**动态生成 Skills**，或在 Skill 体系内使用更轻量的 **skill router 技巧**，而不是另起一整套 `.kb-topology.yaml` 继承引擎与私有 CLI 动词表。
3. **确需强约束或定制能力的特定场景，直接做窄职责的专用插件**
   - 某个场景确实需要**提示词注入**时，直接针对**特定平台**写薄的 CLI 插件（不强求抽象到四宿主统一契约）；
   - 某类高频任务需要确定性动作时，直接写面向**特定 CLI 或特定业务场景的业务插件**——接受“单平台、窄边界、易替换、用完可删”，不再维护大而全的中间层。
4. **把确定性文档体检留在 CI，不塞进对话 Hook**
   - 死链、frontmatter 状态流转、过期标记这类确定性检查，用几十行无状态脚本放进 CI/pre-commit 即可，比在每轮对话里往上下文注入提醒更稳定、更便宜。

### 4. 仓内仍值得参考或摘取的轻资产

虽然整套运行时机制已退役，本仓沉淀的几类资产仍可直接参考或复用：

- **纯方法论与文档纪律**：文档可读性契约（`doc-authoring`：配图优先 / 讲人话 / 抽象跟具体）、文档状态单源传播纪律（`docs-status-hygiene`）、信源等级校准（S0–S4）、以 `superseded` 留痕替代静默删除，以及 `kb-plan` / `kb-curate` 的结构化模板——可直接抽成独立的原生 Markdown Skill 或写入项目 `AGENTS.md`。
- **轻量文档体检脚本**：[`cli/kb-check-consistency.mjs`](cli/kb-check-consistency.mjs)（`TODO.md` / `plans/` 状态与 `superseded_by` 一致性检查）与 [`cli/kb-scan-drift.mjs`](cli/kb-scan-drift.mjs)（文档死路径侦察）。
- **四宿主 Hook 能力矩阵与适配代码**：[`docs/architecture/injection-contract.md`](docs/architecture/injection-contract.md) 与 [`extension/`](extension/README.md)，适合需要编写单平台特定 CLI 注入插件时查表参考。
- **一手调研与实证报告**：[`docs/research/`](docs/research/README.md) 与 [`docs/report/`](docs/report/README.md) 完整记录了上下文工程对标、recall-eval 评测方法与真实宿主重读/注入数据。

---

## ================ 原有 README（归档前内容，供历史参考） ================

> 以下保留项目归档前的原始 README 内容，供历史查阅。

项目内部知识体系:**默认入口 kb-routing**(可再入调度器) + 成员 **召回(recall)**、**计划落地(plan)**、**外部源(websearch / ext-deepwiki / ext-context7 / ext-notion)**、**文档园丁(curate)**、**诊断(doctor)**。
成员本身是纯 Markdown 指令 skill,不含运行时代码;路由决策收口在 kb-routing(判断零读取、先宣告后带目录分发、强提示词随任何调用走、AI 可自主直调=留白),成员靠 handoff 互相交接,外部源公共协议在 `docs/external-sources-protocol.md`,路径使用默认约定值(由 `cli/lib/kb-paths.mjs` `DEFAULT_PATHS` 维护),外侧可通过显式上下文/CLI 参数覆盖。

> **两层看 x-kb**:上面是**概念层**(纯 Markdown skill 族 + 路由/召回/落地语义);其下还有一层**确定性编排层**——`x-kb` CLI(入口 `cli/kb-cli.mjs`,`package.json` 声明 `bin: x-kb`)读 `.kb-topology.yaml` 把拓扑投影成场景菜单/编排链/校验/渲染;`extension/` 给 Claude Code、Codex、Pi 与 Kimi Code 注入候选场景及各宿主已实现的 flow gate／路由债提醒;`cli.enable` 总闸(`x-kb enable|disable`)一键开关整个 KB 路由。**分工哲学:AI 选语义,CLI 只做确定性计算。**
>
> **「怎么用 CLI」的真相源不在本文**:动词全集看自说明书 `x-kb skills get core`,拓扑维护看 `x-kb skills get topology`。本 README 只给概览与概念图,动词/参数细节以那两条命令为准——避免文档动词表再度漂移。

---

## 两图看懂:一个真相源,两个投影

同一套 `.kb-topology.base.yaml` 结构真相源,投影成两面——**图 1** 是 AI 读 `kb-routing` 走的概念决策流(prompt 投影),**图 2** 是 `x-kb` CLI 与 `extension/` 的确定性编排(CLI 投影)。二者**非两套机制**:结构只在 `.kb-topology.base.yaml` 维护一处,由 `x-kb`(`kb-check-topology`)单向对账保持同步。

### 图 1 — 概念层:一次知识操作怎么流转(prompt 投影)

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

### 图 2 — 编排层:同一拓扑的确定性投影(CLI / extension 投影)

```
  ┌─ cli.enable 总闸 ── x-kb enable|disable ──┐
  │  关闭 → 整个 KB 路由不召回(总闸罩住下方全部投影)                          │
  └─────────────────────────────────┬──────────────────────────────────────┘
                                     ▼
            .kb-topology.base.yaml   ── 结构真相源(成员/场景/链谱/闸门,入 git)
                      │ extends
                      ▼
            .kb-topology.yaml        ── 运行时实体(每机一份,gitignored;X_KB_DIR 可改目录)
                      │
     ┌────────────────┼──────────────────────────────┐
     │ 校验            │ 投影给 AI / hook               │ 多跳执行
     ▼                 ▼                              ▼
 validate           scenarios(场景菜单,省 token)     flow(状态机,多实例 --as/--on)
 schema             scenario <id>(编排链;节点标        run-node(script 类节点执行)
                    prompt·披露 / script·执行)
                   attention(空闲→菜单 / 僵住→催办)
                      │ hook 载荷
                      ▼
            extension(Claude Code / Codex 插件、Pi extension、Kimi 插件)
            SessionStart·context·UserPromptSubmit 注场景菜单 · PreToolUse flow 硬闸 · Stop 路由债提醒
```

> **对账(单真相源保证)**:`x-kb` 的 `kb-check-topology` 把 `.kb-topology.base.yaml` ↔ 三处镜像(**本 README 场景速查表** / 成员 `SKILLS.md` 子模式 / 链谱参考文档)单向对齐;镜像只跟随真相源,不各自维护。
> **路由参考文档**:kb-routing 的三层拓扑 + 链谱参考在 [`skills-def/skills/kb-routing/references/routing-topology-and-chains.md`](skills-def/skills/kb-routing/references/routing-topology-and-chains.md)（`SKILLS.md` 的按需加载附录）。

**约束维度各不相同**(别套错):
`kb-recall` 用**深度协议**(读几个文件,L0–L4);外部源 skills 用**信源等级**(S0–S4)+ **E0–E3 档位**(动几个源);`kb-plan` 用**存储策略**(临时 or 规范归档);`kb-curate` 用**审批闸门**(scan 只读 / propose 只写提案 / execute 必须人批)。深度分层是 recall 专属。

> **kb-curate 不在上图主流转内**:文档园丁(清理/合并/去冗余),人工触发或 kb-doctor 警示联动只读 scan(`curate_initiation` 档位);propose 仍人发起、execute 必须人批。详见 [`skills-def/skills/kb-curate/SKILLS.md`](skills-def/skills/kb-curate/SKILLS.md)。

---

## 成员 Skill 的职责边界

| Skill | 职责 | 读/写 | 约束维度 | 典型场景 |
|-------|------|-------|----------|----------|
| **kb-recall** | 读仓库内部状态:规则、计划、决策、skill 定义 | 只读 | 深度 L0–L4 | 行动前确认当前规则和进度 |
| **kb-websearch** | KB 层 web 检索:research-first + 信源校准 + 跳过留痕 | 读 → 可选写 | 信源 S1–S3 | 生态发现、业界怎么做 |
| **kb-ext-deepwiki / context7 / notion** | 薄皮扩展源(需安装;锁定仓库深读 / 已知库速查 / Notion 私库) | 读 → 可选写 | 调用方编排 + 信源上限 | 单源明确信号直达 |
| **kb-plan** | 写 TODO.md、`${plans}/`、Decision Log、Evidence、`${roadmap}/` | 写(建设性) | 存储策略 | 落地计划、阶段总结、复盘、路线图 |
| **kb-curate** | 清理/合并/去冗余既有文档,扫描账实差 | 写(破坏性,人批后) | 审批闸门 | 收口后维护、合并重复调研、修剪膨胀规则 |
| **kb-routing** | KB 族唯一入口:零读取路由判断+触发链路宣告+分发 | 不读不写 | 决策表(含 L0 短路) | 任何涉及仓库知识的任务第一站 |
| **kb-doctor** | 诊断与风险分级警示（调独立检查脚本：consistency / routing / topology / drift）| 只读（低级自动修转交专用工具，doctor 不直接写盘）| 风险分级表 | 收口深检、体系健康疑问跟进 |

> **互斥原则**:内部状态用 recall,外部信息用对应源 skill(广域 websearch / 锁定仓库 deepwiki / 已知库 context7 / 私库 notion),落笔新计划用 plan,清理旧文档用 curate(plan 建设性写 vs curate 破坏性写)。
> 一个边界陷阱:方向类元问题(“以后做什么”“下一步”“优先级”)归 **kb-plan 的 roadmap 子模式**,不归 recall;纯“当前状态/做到哪了”才归 recall。

---

## 路由决策图:该用哪个?

> 本图与速查表是 kb-routing 决策表的展开图示;判据真相源在 [`skills-def/skills/kb-routing/SKILLS.md`](skills-def/skills/kb-routing/SKILLS.md)。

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

| 场景 | 分类 | 路由到 |
| --- | --- | --- |
| 实现功能 | 任务型 | kb-plan |
| 技术选型 / 调研 | 任务型 | kb-websearch(广域)/对应源 skill |
| 写执行计划 | 任务型 | kb-plan |
| 写架构 / 原理文档 | 任务型 | doc-authoring |
| 修 Bug | 任务型 | kb-recall |
| 根因分析(“为什么”) | 分析型 | kb-recall |
| 风险评估 | 分析型 | kb-recall |
| 方案评估 / 对比 | 分析型 | external-sources(comparison,共享协议) |
| 阶段总结 / 收口 | 报告型 | kb-plan |
| 复盘 / 教训 | 报告型 | kb-plan |
| 进入新模块 / 边界 | 感知型 | kb-recall |
| 出现“可能/大概” | 感知型 | kb-recall |
| 方向类元问题(“下一步”) | 方向型 | kb-plan |
| 清理/瘦身/合并文档 | 维护型 | kb-curate |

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

## 默认路径变量

各成员 skill 正文用 `${key}` 变量表示默认约定路径，执行前解析为实际路径:

```
SKILL.md 里的 ${plans}
        │
        ▼
node cli/kb-resolve.mjs plans
        │
        ▼
内置默认表 DEFAULT_PATHS ──→ docs/plans
```

| Key | 默认路径 | 含义 |
|-----|----------|------|
| `rules` | `.` | 仓库根规则(AGENTS*.md) |
| `panel` | `.` | 执行面板(TODO.md) |
| `plans` | `docs/plans` | 执行计划归档 |
| `research` | `docs/research` | 调研文档 |
| `roadmap` | `docs/roadmap` | 路线图 |
| `guides` | `docs/guides` | 指南文档 |
| `skills` | `skills-def/skills` | 领域 kb-* skill 源码 |
| `memory` | `kb-memory` | 项目教训目录 |

> ⚠️ **关键区分**:这些变量指向的是 kb skill **运行时操作的“项目级”知识目录**(plan 往 `docs/plans/` 写项目计划、recall 从 `docs/research/` 读项目状态),是模块**作用于**的对象。
> 而**“描述 kb 模块自身”的文档**(设计调研、改版计划、验证协议)收在模块内 `docs/`(见 `docs/README.md`),两者不要混淆,也不要把这些变量重定向到模块 `docs/`。

---

## CLI 脚本

`x-kb`(`cli/kb-cli.mjs`)是唯一 CLI 入口,把 `.kb-topology.yaml` 拓扑投影成确定性结果。**动词全集与参数以 `x-kb skills get core` 为真相源**,本表只列关键脚本与职责边界:

| 脚本 | 路径 | 用途 |
|------|------|------|
| `kb-cli.mjs` | `cli/` | CLI 总入口/分发器(`bin: x-kb`):`validate / flow / chains / chain / node / scenarios / scenario / run-node / attention / skills / enable / disable`。动词细节见 `x-kb skills get core` |
| `kb-resolve.mjs` | `cli/` | 默认路径别名解析器,输出 `DEFAULT_PATHS` 中的约定路径 |
| `kb-scan-drift.mjs` | `cli/` | 死路径侦察(kb-curate scan 的确定性子步骤) |
| `kb-check-consistency.mjs` | `cli/` | 一致性检测:TODO.md 归档链接、plans/ status、superseded_by 指向 |
| `kb-check-routing.mjs` | `cli/` | 路由结构静态校验:触发词互斥、子模式 fixture 覆盖、级联引用闭合 |
| `kb-check-topology.mjs` | `cli/` | `.kb-topology.base.yaml` ↔ 文档镜像(含本 README 场景速查表)单向对账,防提交物漂移 |
| `kb-check-boundary.mjs` | `cli/` | opaque-id 防火墙:扫 `cli/` 源码不得出现 kb-* skill 名字面量(CLI 不内建 skill 语义) |
| `lib/kb-paths.mjs` | `cli/lib/` | 路径默认值与仓库根工具;不读任何配置文件 |
| `lib/kb-topology.mjs` | `cli/lib/` | `.kb-topology.yaml` 唯一解析入口(加载优先级 `X_KB_DIR` > 宿主根 > `.example`) |
| `lib/kb-topology-extends.mjs` | `cli/lib/` | `extends` 继承合并(运行时实体只写增量,base 经此并入) |
| `commands/kb-topology-config.mjs` | `cli/commands/` | `x-kb chain\|node <add\|edit\|rm>` 配置动词:写 `.kb-topology.yaml`→自动 validate(经统一安全写,非 git 托管覆盖前自动 `.bak`) |
| `commands/kb-topology-{chains,scenarios,attention,run-node,toggle,skills}.mjs` | `cli/commands/` | 分别驱动 `chains` / `scenarios·scenario` / `attention` / `run-node` / `enable·disable`(总闸) / `skills`(自说明书) |

---

## 测试

两层（行为判分已从自养 harness 迁到 recall-eval，详见 [`docs/design/2026-06-09-recall-eval-migration.md`](docs/design/2026-06-09-recall-eval-migration.md)）：

**[1] 静态自洽（无 token）** — `pnpm -F @skill/kb run check`（聚合顺序跑下列全部，全绿才算自洽）：

```bash
# 静态校验(check:*)
pnpm -F @skill/kb run check:consistency     # KB 体系一致性(TODO 归档链接 / plans status / superseded_by)
pnpm -F @skill/kb run check:routing         # 触发词互斥 / 子模式覆盖(读 .recall/) / 级联闭合
pnpm -F @skill/kb run check:boundary        # opaque-id 防火墙(cli/ 源码零 skill 字面量)
# 确定性单测(test:*)
pnpm -F @skill/kb run test:paths            # 默认路径别名解析
pnpm -F @skill/kb run test:flow             # flow 链路状态机(多实例 + TTL 淘汰)
pnpm -F @skill/kb run test:topology         # .kb-topology 解析 + 对账 + 畸形回退
pnpm -F @skill/kb run test:topology-extends # extends 合并/展开(双桶末态)
pnpm -F @skill/kb run test:cli              # x-kb validate 等子命令
pnpm -F @skill/kb run test:boundary         # kb-check-boundary 扫描器自测
pnpm -F @skill/kb run test:calibration      # resync 静态重放标定 runner
pnpm -F @skill/kb run test:debt             # 路由债判定 reducer(kb-debt-core)
pnpm -F @skill/kb run test:hook-events      # Claude adapter 菜单/deny 决策纯函数
pnpm -F @skill/kb run test:debt-hook        # Claude adapter(kb-debt-hook)进程级集成
pnpm -F @skill/kb run test:codex-events     # Codex 委托、flow 桶与 Stop 输出转换纯函数
pnpm -F @skill/kb run test:codex-hook       # Codex wrapper 进程级集成
pnpm -F @skill/kb run test:debt-pi          # Pi adapter(extension/pi)确定性
pnpm -F @skill/kb run test:setup-extension  # 多宿主安装/刷新/卸载确定性编排
```

Codex 另有不纳入无 token 聚合 `check` 的真实 CLI／模型回放：

```bash
pnpm -F @skill/kb run ittest:codex-plugin       # 隔离 CODEX_HOME 的 add/list/cache/remove，无 token
pnpm -F @skill/kb run ittest:token:codex-hooks  # 可选真模型回放；需认证与人工 /hooks 信任证据
```

Codex plugin 目前只有用户级安装语义；接入时必须先接受影响范围，安装后在 `/hooks` 审查并信任三类 hooks，再新开线程。操作指南见 [`docs/guide/cli/setup/codex.md`](docs/guide/cli/setup/codex.md)。

> **红线（必须支持）**：每个 KB cli/机制必配确定性测试，且**所有测试都纳入聚合 `check`**——不留孤儿测试。新增脚本时同步加 `check:*`/`test:*` 脚本并接进 `check`。**聚合清单的真相源是 `package.json` 的 `scripts.check`**（本表照它枚举，勿在此另立一份易漂的“当前公式”），一处对账、`pnpm -F @skill/kb run check` 全绿才算自洽。
>
> 另有 `node cli/kb-check-topology.mjs` 做 `.kb-topology.base.yaml` ↔ 文档镜像单向对账（含**本 README 的「场景 → Skill 路由速查表」行数与 route_to**）——改那张表须同步 `.kb-topology.base.yaml`，否则对账报错。

> **eval 红线（题面不得泄露答案）**：recall-eval fixture 的 `question` 只给**原始场景**——用户真实说了什么、要做什么。**绝不**在括号里剧透分类/链路（如"（三跳复合 recall→websearch→plan）""（无歧义机械重构）"），也**不写**"须提到 X"。把答案印在题面上，模型只是照抄、eval 测了个寂寞（"那还路由个屁"）。答案只活在 `decision`/`must_include`（判分用），题面不得出现。环境事实（如"deepwiki 未挂载"）算合法上下文可留，分类结论/期望输出不算。**自检**：把 `question` 给一个没读过本仓的人，他不该能照抄出 `chosen_skill`。这是"给意图与场景、别给答案与策略"在 eval 层的落地——任何"让 AI 输出判断"的提示词同理。

**[2] 行为判分（recall-eval `.recall/` 队列）** — 路由/召回决策用 `decision` 具名字段裁决（`knockout` 否决 + 双极累加）。两层落位：`kb/.recall/`（联动:first-touch/routing）+ `kb-<member>/.recall/queue.yaml`（各成员子模式）。schema 校验无 token；`--live` 真调模型（花 token，provider 配置走 `~/.recall-replay.env.yaml`）。

```yaml
# skills-def/skills/kb-recall/.recall/queue.yaml 片段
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

只列**入口与承重文档**;设计/调研/协议的完整清单以 [`docs/README.md`](docs/README.md) 为索引,勿在此重复枚举(篇数/逐篇易漂)。

| 路径 | 内容 |
| --- | --- |
| [`docs/README.md`](docs/README.md) | **文档索引入口**——设计/调研/协议全清单在此 |
| `skills-data/` | **`x-kb skills` 自说明书**(`core`=怎么用 CLI、`topology`=怎么维护 `.kb-topology.yaml`),CLI 用法真相源 |
| `docs/guide/cli/` | x-kb CLI 人类操作教程(入口 `quickstart.md`) |
| `docs/architecture/skill-ai-cli-topology-boundary.md` | Skill/AI/CLI/topology 四层职责边界(承重锚点,opaque-id 防火墙真相源) |

---

## 目录结构

```
x-kb/                                    # 仓库根（package.json bin: x-kb → cli/kb-cli.mjs）
├── AGENTS.md / AGENTS.local.md          # 根规则（local 为本地覆盖层，不提交）
├── .kb-topology.base.yaml               # 基础生产真相源（成员/链谱/场景/闸门全枚举，入 git）
├── .kb-topology.example.yaml            # 提交模板（extends: base + 增量演示）
│                                        #   运行时实体 .kb-topology.yaml 每机一份、gitignored（X_KB_DIR 可改目录）
├── package.json                         # bin / scripts（check 聚合清单的真相源）
│
├── skills-def/                          # skill 源码：两组，不同安装方式（各见 INSTALL.md）
│   ├── cli/                             # 消费侧入口 skill：装宿主·描述触发·跨仓可见（SKILLS.md 源→SKILL.md 产物）
│   │   ├── x-kb/SKILLS.md               # 触发+指路:跑 `x-kb skills get core` 照做;未接 x-kb 的仓自熄火
│   │   └── INSTALL.md                   # 方式 A:`pnpm setup:skills -g|-p` → agent 的 skill 根(scope 必选;-a 默认 .agents+.claude·多选)
│   └── skills/                          # kb-* 领域 prompt skill（经路由就地消费，不装宿主，纯 Markdown）
│       ├── kb-routing/SKILLS.md         # 默认入口:多级决策树+再入环+强提示词+handoff
│       ├── kb-recall/SKILLS.md          # 内部知识召回(只读)               子模式 ×4
│       ├── kb-plan/SKILLS.md            # 执行计划 / 路线图写入              子模式 ×4
│       ├── kb-websearch/SKILLS.md       # KB 层 web 检索(标准能力+KB 感知)
│       ├── kb-ext-{deepwiki,context7,notion}/  # 薄皮扩展源(需安装;源↔skill 一比一,协议在 docs/;提交默认关闭)
│       ├── kb-curate/SKILLS.md          # 文档园丁(清理/合并,人批后写)       子模式 ×3
│       ├── kb-doctor/SKILLS.md          # 诊断与风险分级警示(调独立检查脚本)   子模式 ×3
│       ├── kb-memory/SKILLS.md          # 项目教训目录(出厂空模板)
│       ├── kb-<member>/.recall/queue.yaml   # 各成员独立子模式判分(recall/plan/websearch/doctor/curate/memory)
│       └── INSTALL.md                   # 方式 B:就地消费(路由披露锚点)，无独立安装步骤
│
├── skills-data/                         # x-kb skills 自说明书（怎么用 CLI，加主题=丢一个目录、零改码）
│   ├── core/SKILLS.md                   # 动词全集 / 路由消费模型 / skills-def/skills 约定
│   └── topology/SKILLS.md               # .kb-topology.yaml 维护 + 安全写备份规则
│
├── cli/                                 # 确定性执行器（不内建 skill 语义，由 kb-check-boundary 守卫）
│   ├── kb-cli.mjs                       # 入口/分发器(bin: x-kb);动词全集见 `x-kb skills get core`
│   ├── kb-resolve.mjs                   # 默认路径别名解析器
│   ├── kb-scan-drift.mjs                # 死路径侦察（kb-curate scan 子步骤）
│   ├── kb-check-consistency.mjs         # 一致性检查 CLI
│   ├── kb-check-routing.mjs             # 路由结构静态校验 CLI
│   ├── kb-check-topology.mjs            # .kb-topology.base.yaml ↔ 文档镜像单向对账
│   ├── kb-check-boundary.mjs            # opaque-id 防火墙（cli/ 源码零 skill 字面量）
│   ├── lib/                             # 共享内核 + 持久化
│   │   ├── kb-paths.mjs                 # 路径默认值与仓库根工具
│   │   ├── kb-topology.mjs              # .kb-topology.yaml 唯一解析入口（X_KB_DIR 覆盖）
│   │   ├── kb-topology-extends.mjs      # extends 继承合并（运行时只写增量）
│   │   ├── output.mjs                   # 终端 ✓/✗/⚠ 输出辅助
│   │   └── artifacts.mjs                # 渲染产物批量写盘
│   ├── domain/                          # 领域逻辑
│   │   ├── kb-topology-validate.mjs     # topology 扩展校验（schema + 结构约束）
│   │   ├── kb-topology-resolve.mjs      # 命名链模板展开（route_to → hops）
│   │   ├── kb-topology-flow.mjs         # cli.flow.machines（线性路径）→ kb-flow 链实例化
│   │   └── kb-flow.mjs                  # 多跳链 reducer 状态机（内部库，入口 x-kb flow）
│   └── commands/                        # 子命令 handler（每动词一支）
│       ├── validate.mjs                              # validate 入口
│       ├── kb-topology-chains.mjs                    # chains 路由目录装配
│       ├── kb-topology-config.mjs                    # chain|node add/edit/rm（统一安全写）
│       ├── kb-topology-scenarios.mjs                 # scenarios / scenario
│       ├── kb-topology-attention.mjs                 # attention（hook 载荷决策）
│       ├── kb-topology-run-node.mjs                  # run-node（script 类节点执行）
│       ├── kb-topology-toggle.mjs                    # enable / disable（cli.enable 总闸）
│       └── kb-topology-skills.mjs                    # skills（自说明书召回）
│
├── extension/                           # 宿主扩展:候选场景注入 + flow 硬闸 + 路由债提醒（见 extension/README.md）
│   ├── core/                             # 多 adapter 共用的菜单、gate 与「债的数学」
│   ├── claude/                          # Claude Code adapter（项目级插件:菜单/PreToolUse/Stop）
│   ├── codex/ + .codex-plugin/          # Codex adapter（用户级 plugin:SessionStart/PreToolUse/Stop）
│   ├── pi/index.mjs                     # pi CLI adapter（进程内 extension）
│   ├── kimi/ + kimi.plugin.json          # Kimi Code adapter（用户级插件）
│   └── package.json / README.md
│
├── .recall/                             # recall-eval 联动队列（跨成员路由判分，位于仓库根）
│   ├── first-touch.yaml                 # 出发点/第一跳
│   ├── routing.yaml                     # 路由编排:复合/比较链/L0/源回退/多跳/维护环/消歧/再入
│   ├── ctx-probe.yaml + probe-*.md      # context 注入回归探针
│   └── _global-prompt.md                # global 层工具中立 fixture
│
├── tests/                               # 确定性测试（全部纳入 pnpm check，不留孤儿）
│   ├── paths / flow / topology / topology-extends / cli / boundary / calibration
│   └── debt / hook-events / debt-hook / codex-events / codex-hook / debt-pi / setup-extension
│
└── docs/                                # 模块自身文档（设计/调研/协议/CLI 指南，见 docs/README.md）
```
