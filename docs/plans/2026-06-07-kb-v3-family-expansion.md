---
status: active
---

# KB v3 族扩张：路由唯一入口 + 外部源注册表 + doctor 诊断警示

- 状态：active
- 日期：2026-06-07
- 来源：用户提出「kb call 和 KB 路由要拆开，路由完之后未必需要召回」→ 业界对照（Anthropic routing 模式 / Adaptive-RAG 前置分类 / LlamaIndex selector 解耦 / OTel GenAI retrieval span）确认方向 → 用户宣布 KB 族继续膨胀，独立路由收益曲线翻转 → 本轮对话逐项拍板。
- 调研留痕：对话内 kb-external Phase 1（未单独沉淀 research 文档；业界信源 URL 见 Decision Log D1 备注）。

## 背景与动机

1. **耦合诊断**：路由判据（Anti-trigger/L0）藏在 kb-recall 内部 = 循环依赖（要知道不该召回得先加载 skill，~2K token 假阳性税）；路由宣告是进 skill 后的事后留痕，不是路由决策本体。
2. **可观测缺口**：路由错（不该召回/召错方向）与执行错（召回执行差）无法归因；宣告无判分维度（`skills-def/kb/docs/behavior-test.md` 已知边界）。业界两派（外置分类器 vs 内联决策）共同点 = 决策必须留下独立可评测产物。
3. **体感印证**：用户对 context7「从来没用过」的体感与 S0 证据（Row 9 校准实战用过且关键）相反——调用黑盒导致账实体感漂移，**输出人类可读**被提为硬需求。

## Decision Log（2026-06-07，逐项用户拍板）

| # | 决策 | 依据/备注 |
| --- | --- | --- |
| D1 | **kb-routing 独立 skill = KB 族唯一入口**；所有成员（recall/external/plan/curate/doctor）经路由调度，成员 description 收窄 | 膨胀前提下收益曲线翻转；业界对照：Anthropic routing、Adaptive-RAG 分类器、LlamaIndex selector（URL 见本计划同日对话；正方+反方 Self-RAG 内联派均要求决策可独立评测）。`/kb-curate` 等用户手敲斜杠直通口保留 |
| D2 | **kb-external 注册表驱动拆分**：源 = `.kb-manifest.yaml` `external_sources` 声明式条目，四字段契约 `enabled / probe / recall / source_grade`；加源=加 YAML 不加 skill | 三选一（独立 skill / 薄调度+契约卡 / 注册表）用户选注册表，preview schema 已确认 |
| D3 | 初始源：web（builtin）/ deepwiki（mcp）/ context7（mcp）+ **notion（cli:ntn，提交默认 enabled:false）** | ntn 0.16.0 已实测在 PATH。用户：本地开、提交默认关 |
| D4 | **context7 保留**（enabled:true） | 用户初判移除；S0 反证后保留：Row 9 Pi 上游校准实战（`PI-RUNTIME-TODO.md:171,344`）+ deepwiki 的 pi-mono 未索引 → context7 是 Pi 上游文档唯一速查通道 |
| D5 | **自动化分级**：低风险纯机械项（死链修复/INDEX 同步/status 标记）doctor 可自动执行；合并/归档/删除仍人批。curate 拨 `auto-scan` 档 + 删 frontmatter `disable-model-invocation: true`（两处一起改，互斥关系既有文档已载明），硬边界改写为风险分级表 | 用户三选一选「分级：低风险全自动」 |
| D6 | **doctor 警示载体 = SessionStart hook**（确定性脚本，检出问题注入警示摘要；时机设计用户委托） | 自动化行为需 harness 级 hook，模型自觉不构成机制 |
| D7 | 根 `.kb-manifest.yaml` 退出 git 跟踪（本地配置）；`skills-def/kb/.kb-manifest.example.yaml` 为提交真相源（已落地） | 用户指令；本地 notion 开、提交默认关 |
| D8 | **外部召回强化三件**：① research-first（检索前先查 `${research}` 已沉淀，命中不重搜）② 外部深度档位协议 ③ per-source 统一探测/召回/跳过契约 | 用户多选全选 |
| D9 | **输出人类可读**：路由宣告与源调度 print 必须源级可见（命中/跳过(原因)/禁用），人看输出即知哪个 KB 在干活 | context7 体感漂移的根因修复；同时定义 D 阶段判分口径 |
| D10 | 顺序 A→B→C，D（判分维度+fixture 看护）穿插 | 依赖序：A 定成员清单 → B 写决策表 → C 以 A/B 为诊断输入 |
| D11 | **D2 修订（用户当日反转）**：需安装的扩展源做薄皮 per-source skill（kb-ext-deepwiki / kb-ext-context7 / kb-ext-notion，~30 行：触发句+源配方+注册表指针）；**web 回归 AI 标准能力**不设薄 skill；kb-external 瘦身为公共层（调度/persist/校准/comparison）。注册表与 enabled/probe 机制不变 | 动机：路由表直接看到每个源、源级可观测；web 不是"外部扩展" |
| D12 | **常驻层只知路由**：AGENTS.ai.md 仅保留"唯一入口 kb-routing + 三条强化铁律"，成员清单/组合模式从常驻层撤出，全部由路由决定 | 常驻层最小化；kb-plan 等成员被路由到时按路由策略进流程，不在常驻层点名 |
| D13 | **kb-external 重定位 + 直达默认 + 改名**（用户当日追加）：单源信号明确一律 kb-routing 直达薄皮源；kb-external 只在三种情况被路到（多源交叉 E2/E3 / comparison / persist），web 标准检索配方留它执行；kb-ext-docs 改名 **kb-ext-context7**（源↔skill 一比一）；AGENTS.ai.md 进一步压成**一行**（全局感知即可，用法归路由）；kb-routing 增加**置顶拓扑线框图 + 组合链图**并声明为路由真相源；成员内保留最小调用宣告段经评估维持（skill 注入孤立性：直通/调度路径看不到 kb-routing 正文） | 用户："external 没必要做必经点""AGENTS 只维护一行""拓扑要一眼可见" |
| D14 | **kb-external 撤销（用户当日再反转，物理删除）**：扩展全部独立成薄皮 skill；web 升级为 **kb-websearch**（标准能力+KB 层感知：research-first/信源校准细则/搜索技巧/跳过留痕）；原公共层协议（注册表契约/探测/跳过/调度行/E0-E3/校准等级/persist/comparison）下沉为共享文档 `skills-def/kb/docs/external-sources-protocol.md`；多源编排由 kb-routing 排链 | 用户："扩展就按独立来分，不要维护那个了；websearch 的校准感知在 KB 层维护" |
| D15 | **留白原则 + 强提示词机制 + 拓扑三层化**：成员描述不写"只能经路由"反例，AI 自主直调合法（宣告随行=表达遵守的唯一可验收方式）；硬约束只在 yaml 开关层（harness 脚本调用时感知）；kb-routing 拓扑升级为宏观（任务生命周期再入环，IRCoT/FLARE/LangGraph supervisor 依据）+中观（多级决策树）+微观（成员协作网含人批闸门）+嵌套场景链谱（5 条本仓真实战例，KB↔业务嵌套）；AGENTS 一行改"默认先经" | 用户："不要写反例留足留白；拓扑太简单要复杂决策树+嵌套业务场景；维护工作不进 TODO" |

## 执行步骤

### A：kb-external 注册表驱动改造
- [x] A1 `kb-manifest.mjs`：解析 `external_sources` 段（嵌套两级，超出现有 parseSection 能力，需扩展）+ `EXTERNAL_SOURCE_DEFAULTS`
- [x] A2 `kb-resolve.mjs`：支持 `external_sources` 列表与 `external_sources.<name>.<field>` 查询
- [x] A3 `kb-external/SKILL.md` 重写：注册表调度（检索工具选择表 → 源注册表）、probe/skip 协议（enabled:false 或探测不过 → 跳过且**打印原因**）、research-first 召回步骤、外部深度档位（E1 速查单源 / E2 标准双源 / E3 交叉全源+反方）、源级人类可读输出规范
- [x] A4 example yaml 与根 manifest 同步（已部分落地：schema 初版）

### B：kb-routing 唯一入口
- [x] B1 新建 `skills-def/kb/kb-routing/SKILL.md`：宽网 description（覆盖全知识域）、零读取决策表（含 L0 不走 KB 短路出口=Anti-trigger 判据上移）、宣告协议收口（触发链路由 router 宣告，成员只留一行调用链路）、人类可读输出格式规范
- [x] B2 四成员（recall/external/plan/curate）description 收窄 + 各自 Routing Announcement 段瘦身为「经由 kb-routing 进入 + 一行调用宣告」
- [x] B3 `AGENTS.ai.md` KB 组装路由段改写：唯一入口 = kb-routing；`skills-def/INSTALL.md`、`skills-def/kb/README.md` 路由决策图同步
- [x] B4 安装目录同步（`.claude/skills/` / `.agents/skills/` 按 INSTALL 既有流程重装）

### C：kb-doctor 机制
- [x] C1 `skills-def/kb/helper/kb-doctor.mjs`：聚合诊断（kb-check-consistency + kb-check-routing + cli probe 探测 + manifest schema 校验 + 账实漂移基础项），`--json` 输出 + `--fix` 仅低风险分级表内项；输出人类可读摘要
- [x] C2 风险分级表（写进 doctor SKILL.md + curate 硬边界改写）：低=自动 fix（链接/INDEX/status）；中=自动 curate scan 出候选清单停下；高=口头建议 propose（人批不变）
- [x] C3 `.claude/settings.json` 加 SessionStart hook：跑 `kb-doctor.mjs --digest`，有问题注入警示（输出头统一 `**[kb-doctor]**`，替代旧 `**[冲突提示]**` 口径——kb-recall 冲突播报头同步更名）
- [x] C4 `kb-curate/SKILL.md`：拨 `auto-scan`（manifest）+ 删 `disable-model-invocation`（frontmatter）+ Trigger Policy/硬边界按 D5 改写
- [x] C5 新建 `kb-doctor/SKILL.md`（深诊断/人工全检入口，经 kb-routing 调度）
- [x] C6 `package.json` 加 `kb:doctor` script

### D：判分与看护（穿插）
- [x] D1 behavior-test 加 `routing_announcement` 软维度（宣告存在性+源级可见性）
- [x] D2 kb-routing 决策表 fixture（含 L0 短路用例、源不可用跳过用例）
- [x] D3 `kb-check-routing.mjs` 适配：成员清单含 kb-routing/kb-doctor，触发词互斥校验纳入宽网入口

## Verify
- `node skills-def/kb/helper/kb-doctor.mjs` 全绿（自举：doctor 检自己改完的账）
- `node skills-def/kb/helper/kb-check-consistency.mjs` 0 error
- `node skills-def/kb/helper/kb-check-routing.mjs` 通过（新结构）
- `kb-resolve external_sources.notion.enabled` 在有/无根 manifest 时分别回 true/false（默认回退验证）
- 行为层：routing fixture lint 过；token 级 behavior replay 留作后续基线（不阻塞本批）

> 账面口径（2026-06-07 用户拍板）：**KB 自身的维护工作不进 TODO.md**（业务面板噪点太多）；本计划的执行入口只挂 `docs/plans/INDEX.md` 活跃区，进度以本文 Evidence 为准。

## Evidence（落地回写）
- 2026-06-07：D7 已落地——example yaml 新建、根 manifest 本地化（gitignore + rm --cached）、notion 本地开/提交默认关。
- 2026-06-07（全批收口）：
  - A：`parseManifestExternalSources` + `EXTERNAL_SOURCE_DEFAULTS`（kb-manifest.mjs）、kb-resolve `external_sources[.*]` 查询实测（本地 notion=true / 无 manifest 回退 false / 未知源 exit 1）；kb-external 重写为公共层（Source Registry/Probe/Skip/Dispatch Output/External Depth E0–E3/research-first）
  - B：kb-routing SKILL.md 新建（宽网 description+决策表+L0 短路+宣告收口）；五成员 description 收窄 + 宣告段瘦身为一行调用宣告；AGENTS.ai.md 收为「只知路由+三铁律」（D12）；junction 安装直链即时生效
  - C：kb-doctor.mjs（fast：consistency/routing/probe/install；deep：bloat/naming；--fix 仅补链接；--digest hook 档）；SessionStart hook 落 .claude/settings.json（管道实测：干净态零输出 exit 0）；curate 拨 auto-scan + 删 disable-model-invocation + 硬边界风险分级；kb-doctor SKILL.md + pnpm kb:doctor[:deep]
  - D11：薄皮源 skill kb-ext-deepwiki/docs/notion 落地（web 回归标准能力）；
  - D：9 个新 fixture（routing×2/curate×3/doctor×3/external-skip×1）lint 23/23；kb-check-routing 扩容六成员 18/18；run-replay 加 kb-routing 零读取豁免（正触发改判宣告头）；behavior-test.md 账面更新
  - 验证汇总：kb:doctor fast 7/7 绿、deep 仅 1 项真实发现（AGENTS.md 179 行/18.4KB 超阈值→curate scan 待办）、policy.test 5/5、13 skill 安装链接齐全
- 2026-06-07（D14/D15 落地）：kb-external 物理删除；kb-websearch 新建（信源校准速查表+搜索技巧+research-first）；共享协议 docs/external-sources-protocol.md；全成员描述留白化（去"只能经路由"反例）；kb-routing 重写=宏/中/微三层拓扑+强提示词机制+留白原则+5 条通用范式嵌套链谱（动作类型层，不点名具体工件）；fixtures：external-*×4 重写为 websearch-*×2+routing-*×2；README/INSTALL×2/AGENTS 一行全量同步。验证：lint 23/23、routing 18/18、doctor fast 7/7（13 skill 链接含 websearch/ext-context7 改名后齐全）

- 2026-06-07（行为基准·烧 token 实测）：harness 升级为 KB v3 全员表面（9 SKILL+共享协议内联 ~45KB，DECISION 枚举全员+路由约定：单意图答落点成员/复合与回退编排答 kb-routing/L0 答 none）；新增 requires_source SKIP 机制（本机未装/禁用的扩展源 → fixture 黄色⚠跳过不计分，schema 字段已声明）；selftest 10/10。**deepseek-v4-flash（弱基线，ctx=none）首轮 18/23 → 修 2 个 fixture 缺陷（curate depth 契约冲突/execute 触发语含糊）+ 1 个真实歧义（persist 被读成 kb-plan：共享协议纳入测试表面 + kb-plan When-NOT 补刀）+ 1 个题错（source-skip 应判 kb-routing 编排，模型本来就答对）→ 复测 23/23 等价（22/23+单修 1/1）**；plan-direction-query(cascade) 曾在首轮掉、修复后过——9-skill 新表面下弱模型路由成立。三档 context 全量基准已收口（deepseek-v4-flash，temp 0 默认——先前"温度抖动"定性有误，默认即零温，抖动属模型非确定性）：
  - **none 21/23 / repo 19/23 / repo+global 20/23**——核心路由面（recall 四子模式/L0 短路/ext 直达/doctor/复合排链）三档全稳，KB v3 新拓扑弱模型成立
  - 系统性依赖点①：`websearch-persist` 三档全挂（"沉淀"稳定路偏 kb-plan；规格缓解后仍偏）→ 强模型依赖点留痕，候选缓解=websearch description 提 persist 为显式触发词
  - 漂移点②：`routing-source-skip` 在 repo/repo+global 档挂（注入真实 AGENTS.md 冲淡"回退编排答 kb-routing"约定）→ 提示词表面敏感点
  - 其余 curate-scan/execute、recall-freshness(depth) 单档摆动 = 零温边界题非确定性
  - 工程配套：harness 逐题进度行（根治黑盒长跑）、--fixture 前缀组过滤、requires_source SKIP+黄色警告、replay env 模板补全（matrix=启用开关；cc-anthropic 段=强模型基线待 key）
## 杀死条件 / 回退
- B 若实测误路由率高于现状（behavior replay 对照 13/13 基线掉分）→ 回退成员直触发形态，router 降级为可选消歧器
- C 的 `--fix` 若出现一次误修（改了不该改的）→ 立即降档为全口头建议，分级表回炉
