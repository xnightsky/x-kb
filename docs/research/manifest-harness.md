# Manifest Harness 封装调研

> **2026-06-02 信源校准版**。原 2026-05-29 版结论方向不变（映射表值得封装），但做了四处加固：①补「概念边界」章，区分 SOP / 映射表 / harness；②补「反方与边界」章，引入业界对"过度间接"的经典告诫，纠正原版单边论证；③把本仓可复核实证（S0）补为主证据；④重做信源校准，降原版虚高等级。

## 调研问题

`.kb-manifest.yaml` 引入后，kb-* skill 应该**直接读取这个 YAML**，还是用一个 **harness 模块**（`kb-resolve.mjs` / `kb-manifest.mjs`）封装路径解析，让 skill 层不感知 manifest 的存在？

附带厘清一个反复造成混淆的前置问题：**「映射表」「harness」「SOP」三者到底是什么关系**——它们常被当成同类可比项，其实在三个不同维度。

## 结论摘要

1. **映射表 vs harness 不是二选一**：映射表是*数据*，harness 是*读取这份数据的代码*。真正的取舍是"要不要给映射表**再加**一层 harness"（方案 A 直接读 / 方案 B 封装）。
2. **方案 B（harness 封装）成立，但理由要正名**：它的正当性来自**单一事实源（SSOT）+ 可移植性**（同一路径在 3 个 SKILL.md 正文被消费 44 处、全模块共 53 处，kb 模块要可抽离），**不是**"配置随部署变"——后者按 12-Factor 原版恰恰建议留在代码里（见反方章）。
3. **边界条件**：这层间接只在"引用次数 N 大 × 路径会变 × 多消费方"同时成立时划算；规模小、引用少、不打算抽离时，它就是过度设计。本项目满足前者，故成立——但这是**有条件的成立**，不是"业界都这么做所以照做"。

## 概念边界：SOP / 映射表 / harness 不是一回事

三者在三个不同维度，不可直接比较：

| | 它是什么 | 本项目对应物 | 模式学名 |
| --- | --- | --- | --- |
| **SOP** | 做事的**步骤 / 流程** | `SKILL.md` 的自然语言指令 | Standard Operating Procedure |
| **映射表** | 步骤引用的**可变数据** | `.kb-manifest.yaml` 的 `paths` / `policy` | Single Source of Truth / 外部化配置 |
| **harness** | 把映射表喂给 SOP 的**代码垫片** | `kb-resolve.mjs` / `kb-manifest.mjs` | 间接层（Indirection）/ Facade |

类比：**SOP 是菜谱步骤；映射表是"主料 → 当前用鸡胸"这张可替换的对照；harness 是帮你把"主料"翻译成"冰箱第二层那盒"的人。** 三者职责正交，只因在 kb 模块里物理相邻、都服务于"skill 可移植"这一目标，才容易糊成一团。

**常见误区**：把"映射表 vs harness"当成二选一。它们是一件事的两半——映射表是数据，harness 是访问数据的代码。本文方案 A/B 对比的是"要不要给映射表加 harness"，而非二者对立。

> **harness 的通用范式——返回值如何反向影响 AI（接地 / 路由 / 守卫等 7 类场景，及 grounding、IoC、neuro-symbolic、handoff 的范式归属与确定性分级）——已抽离为独立调研：[harness-patterns.md](harness-patterns.md)。** 本文聚焦其中「场景 1：配置 / 路径解析（grounding）」这一具体案例，即 `.kb-manifest.yaml` 该不该加 harness。

## 当前架构

```
kb-recall SKILL.md (自然语言指令 = SOP)
    │ Agent 解释执行
    ▼
路径变量 ${plans} / ${research} ...   ← 映射表的 key
    │ 经 kb-resolve.mjs 解析（harness）
    ▼
.kb-manifest.yaml 的 paths（映射表数据）→ 缺失则回退 DEFAULTS
    │
    ▼
文件系统
```

## 两种方案

### 方案 A：Skill 直接读 manifest

skill 正文自带"读 `.kb-manifest.yaml` → 解析 `paths.plans` → fallback"指令。

- **优势**：零基础设施成本；skill 自包含；调试透明（看 SKILL.md 即全流程）。
- **劣势**：每个 kb-* skill 重复写解析逻辑；manifest 格式一变全部要改；Agent 每次花 token 解析 YAML；无法做路径验证。

### 方案 B：Harness 模块封装（现采用）

skill 正文只说"运行 `kb-resolve.mjs plans` 取路径"，解析/fallback/验证封装在 harness 里。

- **优势**：解析逻辑集中维护，改一处生效全部；可做路径验证与缓存；manifest 升级时 skill 无感；降低 skill 指令复杂度与 Agent token 消耗。
- **劣势**：需写代码（本项目 `kb-manifest.mjs` + `kb-resolve.mjs`，非通用 YAML parser，仅服务固定 schema）；skill 不再自包含，依赖外部模块；调试需看两层。

## 反方与边界：何时不该加这层间接

原 2026-05-29 版只列了支持 B 的业界例子，是**单边论证**。补上业界对"过度间接 / 过早抽象"的经典告诫，才能界定 B 的适用边界。

### 1. 间接层的「另一半定理」

软件工程基本定理（FTSE，源出 David Wheeler，经 Butler Lampson 1992 图灵奖演讲转述）：

> "All problems in computer science can be solved by another level of indirection — **except for the problem of too many levels of indirection.**"

前半句是 harness 封装的理论依据；**后半句是它的成本**：每加一层间接，都引入自身的复杂度。harness 不是无条件的好。

### 2. 何时才值得抽象：Rule of Three / YAGNI

Martin Fowler 在《Refactoring》中引 Don Roberts 的 **Rule of Three**：写第一遍直接做，第二遍重复可以忍，**第三遍**再抽取。DRY 需被 YAGNI 调和——过早抽象会选错抽象。

本项目对照：路径变量在 **3 个 SKILL.md 正文中被消费 44 处**（kb-plan 18 / kb-external 12 / kb-recall 14），全 kb 模块含文档共 53 处（见下章 S0 实证），远超"三次"门槛 → **本项目通过 Rule of Three 检验**，抽象成立。但若只有一两个 skill、引用三五处，则不该上 harness。

### 3. 错误抽象比重复更贵

Sandi Metz《The Wrong Abstraction》：**"duplication is far cheaper than the wrong abstraction"**；Kent C. Dodds 据此提 **AHA（Avoid Hasty Abstractions）**——"optimize for change, not for reducing duplication"。含义：宁可重复，也别在没看清模式前锁死一个错的间接层。

### 4. 最尖锐的反方：按 12-Factor，这类配置「best done in the code」

12-Factor App 的 Factor III（Config）把 config 严格限定为**随部署变化**的东西（凭据、连接串），并**明确排除内部应用配置**：

> "This definition of config does **not** include internal application config, such as `config/routes.rb` in Rails, or how code modules are connected in Spring … this type of config does not vary between deploys, and so is **best done in the code.**"

`.kb-manifest.yaml` 的 `paths` 段正是"模块内部目录布线"，**不随部署变**——按 12-Factor 原教旨，这类东西**反而建议留在代码里**。

**这并不否定方案 B，而是为它正名**：manifest 的正当性*不在*"配置外部化/随部署变"（那是 12-Factor 的 config 论证，套在这里站不住），*而在* **SSOT + 可移植性**——kb 模块要能整体抽离到别的仓，路径作为单一事实源集中一处，比散落 53 处硬编码更易迁移。原 2026-05-29 版把这两种论证混为一谈，是概念瑕疵。

## 适用性分析（含 S0 实证）

| 因素 | 实证 | 信源 | 倾向 |
| --- | --- | --- | --- |
| 路径变量被引用次数 | 3 个 SKILL.md 正文 **44 处**（kb-plan 18 / kb-external 12 / kb-recall 14）；全 kb 模块含文档 **53 处**（`rg '\$\{(plans\|research\|…)\}'` 计数） | S0 | 远超 Rule of Three → B |
| 消费方数量 | kb-plan / kb-external / kb-recall **3 个 SKILL.md** 正文消费 | S0 | 重复 3 次 → B 更 DRY |
| 解析链可运行 | `node kb-resolve.mjs plans` → `docs/plans`；`policy.scan_decisions` → `lazy` 实测通过 | S0 | B 已落地可用 |
| 容错 | manifest 缺失时回退 `DEFAULTS`，删文件不崩 | S0 | B 风险可控 |
| 可移植性目标 | kb 模块定位为"自包含可抽离单元"，路径需可配 | S0（设计文档） | → B（SSOT 理由） |
| Pi skill-runtime 不参与执行时路径解析 | `packages/skill-runtime` 只做发现/加载 | S0 | A 也可行，但重复成本高 |

**判据公式**：间接层收益 ≈ `引用次数 N × 变更概率 × 消费方数`。本项目三项都偏高，故 B 成立。换一个"路径只用两三处、永不变、单消费方"的场景，同样的 manifest+harness 就是过度设计。

## 业界案例（校准后）

| 来源 | 做法 | 与本项目的可比性 |
| --- | --- | --- |
| Claude Code（官方 docs） | path-scoped 规则由 harness 自动发现注入，Agent 无感 | 中——它是*自动注入*，本项目是 Agent *手动跑 resolve*，机制不同 |
| Cursor（官方 docs） | `.cursor/rules/` 由 IDE 内置发现激活 | 中——同上，IDE 层自动 vs skill 层手动 |
| 12-Factor App | config 外部化，但**内部布线留代码里** | 高——直接给出本项目 paths 的边界（见反方章 4） |
| Refactoring / Wrong Abstraction | Rule of Three、AHA：够三次再抽象 | 高——给出"何时该上 harness"的量化门槛 |

> 原版"业界共识 = harness 封装"这一**过强单边结论已删除**。准确表述是：自动注入式 harness 在 IDE/CLI 平台是主流，但那是平台内置能力；本项目的 harness 是 skill 层的轻封装，其正当性需由 SSOT + Rule of Three 单独论证，不能借"业界都这么做"一笔带过。

## 建议：方案 B，分两步（不变）

### Step 1：最小 harness（已落地）

仓库根 `.kb-manifest.yaml` + `skills-def/kb/helper/kb-resolve.mjs`，skill 正文用 `${key}` 变量引用，执行前 `node kb-resolve.mjs <key>` 解析；manifest 缺失回退 `DEFAULTS`。成本约数十行代码，不改 skill-runtime、不改 Pi 架构。**现状即此。**

### Step 2：集成到 skill-runtime（可选，长期）

若 kb-* 通用化为独立包发布，把 resolve 内置到 skill-runtime：frontmatter 声明 `paths` 依赖、runtime 加载时自动解析注入、正文用 `{{paths.plans}}` 模板变量。**仅当跨项目分发成为真需求时再做**——否则即落入本文反方章告诫的"过早抽象"。

## 已验证事实

- 路径变量在 3 个 SKILL.md 正文被消费 44 处（kb-plan 18 / kb-external 12 / kb-recall 14），全 kb 模块含文档共 53 处（S0，`rg` 计数）。
- `kb-resolve.mjs` 对 `paths.*` 与 `policy.*` 查询均可返回正确值；manifest 缺失有 `DEFAULTS` 兜底（S0，进程实测）。
- 12-Factor Factor III 明确把"内部模块连接配置"排除在 config 之外、建议留在代码里（S1，官方文档原文）。
- FTSE 完整版含"too many levels of indirection"反向告诫（S1，可一手追溯至 Lampson 图灵奖演讲）。

## 推断（需标注，不作硬结论）

- **[推断 S4]** 本项目当前规模下，方案 A 与方案 B 的实际 token 差异可能很小（3 个 skill、路径稳定）；B 的主要收益在**未来抽离时**，而非当下省 token。→ 待验证项 1。
- **[推断 S4]** `policy` 段（default_depth / scan_decisions 等 5 个软约束）是否值得放进 manifest，独立于 `paths` 的论证——它不是"路径布线"，更接近行为调参，可能更适合留在 SKILL.md。→ 待验证项 2。

## 待验证项

1. 量化 A vs B 在本项目的真实 token / 维护成本差，验证 B 的收益是否主要兑现于"抽离时"而非"日常"。
2. 复核 `policy` 段进 manifest 的正当性：它属"行为软约束"而非"路径数据"，SSOT 论证是否同样适用？（关联记忆：kb-recall 召回调轻——kb"重"在仪式非路由。）
3. 若将来真要跨仓分发 kb 模块，Step 2 的 skill-runtime 集成成本与收益重估。

## 剩余风险

- harness 多一层间接，新人调试需同时看 SKILL.md（SOP）+ resolve（harness）两层，认知成本未消除，仅转移。
- `kb-manifest.mjs` 是自写的固定-schema 解析器，非通用 YAML lib；manifest schema 若大幅演进，解析器需同步改，存在隐性维护债。

## 信源校准（2026-06-02 重做）

| 来源 | 原版等级 | 校准后 | 理由 |
| --- | --- | --- | --- |
| 本仓 `packages/skill-runtime` 源码 | S0 | **S0** | 可复核源码 |
| 本仓 44/53 处引用计数 / `kb-resolve` 实测输出 | （缺） | **S0（新增）** | 进程可复核，比任何外部源都硬，原版未用 |
| [12-Factor App / Config](https://12factor.net/config) | （缺） | **S1（新增）** | 行业标准官方页，且给出内部配置边界 |
| [FTSE / Indirection（Wikipedia 转述 Lampson 图灵奖演讲）](https://en.wikipedia.org/wiki/Fundamental_theorem_of_software_engineering) | （缺） | **S1（新增）** | 经典定理，含反向告诫 |
| [Rule of Three（Fowler《Refactoring》/ Wikipedia）](https://en.wikipedia.org/wiki/Rule_of_three_(computer_programming)) | （缺） | **S1（新增）** | 经典著作中的准则 |
| [The Wrong Abstraction — Sandi Metz](https://sandimetz.com/blog/2016/1/20/the-wrong-abstraction) | （缺） | **S2（新增）** | 知名工程作者一手博客，被广泛引为准经典 |
| Claude Code docs | S1 | **S1** | 官方文档，保留 |
| Cursor docs | S1 | **S1** | 官方文档，保留 |
| arize.com 博客（context management） | S1 | **S3（降级）** | 博客载体，原版等级虚高 |
| llm-wiki-skill / pi 的 deepwiki 页 | S1 | **S3（降级）** | 社区/AI 生成 wiki，非一手官方，原版等级虚高 |

> **校准要点**：原版把博客（arize）和 deepwiki（社区生成）一并标 S1，按本 skill 的校准表（博客=S3、非一手=S3）属虚高；同时**舍近求远**——最硬的 S0 仓内实证（引用计数、resolve 输出）原版完全没用。本次以 S0 实证为主证据、外部经典为边界佐证重排。

## 更新时间

- 2026-05-29（创建）
- 2026-06-02（信源校准：降原版虚高等级 → 补 S0 实证为主证据 → 补反方与边界章 → 补 SOP/映射表/harness 概念边界 → 纠正"业界共识"单边结论 → 区分 SSOT 论证与 12-Factor config 论证）
- 2026-06-02（结构调整：harness 通用范式（接地器/控制器、grounding、neuro-symbolic、IoC、handoff）曾补入本文，现抽离为独立调研 [harness-patterns.md](harness-patterns.md)；本文回归 `.kb-manifest.yaml` 路径解析这一具体案例。neuro-symbolic 等措辞的确定性分级见新文档）
