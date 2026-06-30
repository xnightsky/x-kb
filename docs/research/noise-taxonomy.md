# 噪点是什么（noise / technical-debt 类型学）

## 调研问题

"项目有很多噪点"——但"噪点"到底指哪些东西？需要一张**有权威背书、可逐项对照**的完整地图，作为 kb-curate（清理）/ kb-doctor（诊断）以及人/AI 日常判断"这算不算噪点、该怎么治"的认知底座。本文是总图，文档侧的具体清理机制见同目录 [drift-detection.md](drift-detection.md)、[consolidation-mechanism.md](consolidation-mechanism.md)、[document-curation.md](document-curation.md)。调研日期 2026-06-10。

## 结论摘要

1. **噪点 = 仓库里"还杵着、但已不为当前真相服务"的东西**——它不是 bug（功能没坏），是**信噪比里的"噪"**：读代码/改代码/读文档时制造干扰、误导或徒增体积。学界对应概念是 **technical debt（技术债）**，最权威的完整类型学是 Li/Avgeriou/Liang 2015 系统映射研究归纳的 **10 类**（S1/S2）。
2. **噪点不只是"多余该删"。** 按处理方式分三种，这条比"分类"更重要：
   - **减法**：多余、确定性可删（死代码、没用的 import、格式）——能扫、随手修。
   - **对账**：失真、需对齐现实（文档脏链/过期、架构图与实现的裂缝）——扫只是起点，真功夫是"判断现实是什么再纠正"。
   - **重建**：缺结构，需重新施加（没有分层概念、旧代码需模块化）——既不是删也不是改字面，是重构。
3. **"减法"类工具能扫；"对账/重建"类扫出来只是起点**，真正的活是判断与重构，无法外包给一个无脑系统——这是噪点治理不该做成重型自动化的根本原因。
4. **根因有原典**：Lehman 软件演化第二定律——系统复杂度随演化**单调上升，除非显式投入对抗**（S2）。噪点不是"哪里做错了"，是不主动收拾就必然累积。
5. **反方**：技术债的**绝对量化不可盲信**（SonarQube 假精度高、误报多、测不到架构/文档债）；文档允许滞后派（Ambler）认为"数量多≠噪点，未维护才是"。所以判断噪点要看**是否仍服务当前真相**，而非单纯计数。

## 完整地图：10 类技术债（Li/Avgeriou/Liang 2015，骨架）

| # | 类型 | 是什么 | 处理倾向 |
| --- | --- | --- | --- |
| 1 | 需求债 | 功能半截、需求与实现对不上 | 对账 |
| 2 | **架构债** | 架构决策过时、需校准；架构侵蚀 | 重建/对账 |
| 3 | 设计债 | 模块内设计异味 | 重建 |
| 4 | 代码债 | 代码异味（长函数/重复/死代码…） | 减法/重建 |
| 5 | 测试债 | 缺测试、脆测试、覆盖不足 | 重建 |
| 6 | 构建债 | 构建慢/坏、没用的依赖 | 减法 |
| 7 | **文档债** | 脏链 / 过期失真 / 冗余该压 | 对账/减法 |
| 8 | 基础设施债 | 配置/环境次优 | 重建 |
| 9 | 版本债 | 同一东西多版本并存 | 减法/重建 |
| 10 | 缺陷债 | 已知没修的 bug | 对账 |

后续文献常补：流程债、自动化债、人员/知识债。

## 细目 catalog（给上面几类做放大镜）

- **代码债的细目** = Fowler/Beck 代码异味 7 类：Bloaters（长方法/大类/长参数表）、Change Preventers（发散式修改/霰弹式修改）、Dispensables（重复代码/死代码/惰性类）、Couplers（依恋情结/狎昵关系）、OO Abusers、Encapsulators、Others（S1 原典 / S3 整理）。
- **架构债的细目** = Arcan 架构异味：循环依赖（违反无环依赖原则）、中枢依赖（hub-like）、上帝组件（god component，LOC 过大）、不稳定依赖（依赖了比自己更不稳定的子系统）（S2）。
- **架构侵蚀症状**（Li 2022 系统映射，S1/S2）：侵蚀 = **"设计意图的架构"与"实际实现的架构"之间的裂缝**，四类症状：
  - 结构症状（循环依赖）
  - **违规症状（违反分层模式）** ← "没有分层概念/分层出问题"对应这里
  - 质量症状（缺陷率高）
  - 演化症状（僵化、脆弱、一改就崩）

## 文档噪点（第 7 类放大，链到已有专文）

文档债的具体类型（S3 社区共识，但定义稳定）：**脏链/坏引用、过期失真、冗余需合并（consolidation）、找不到（discoverability）**。本仓已有对应机制专文：

- 失真/账实差怎么被系统性发现 → [drift-detection.md](drift-detection.md)（确定性/启发式/语义三层；写错 vs 漏写不对称）
- 冗余怎么合并压缩 → [consolidation-mechanism.md](consolidation-mechanism.md)
- 谁来清、按什么协议删/标记 → [document-curation.md](document-curation.md)
- 落地的后置 GC 压缩电路 → `../design/2026-06-09-kb-gc-compaction-circuit.md`

## 反方观点（强结论必配）

- **量化怀疑派**：SonarQube 等把债折算成分钟/金额给"精确"假象，但与专家判断偏差大、误报多、测不到架构/文档/测试债（CodeScene Code Health 对齐专家高约 6×）。→ 判断噪点看"是否仍服务真相"，宁用相对趋势不用绝对评分。
- **文档滞后许可派**（Ambler "Update Only When It Hurts"、Nygard "大文档从不被维持最新"）：文档唯一更新标准是消费者受到不成比例伤害；数量多不是噪点，未维护/误导才是。
- **架构异味影响存疑**：部分实证给出架构异味与某些缺陷相关性的负结果——架构噪点宜作参考信号、给人判断，不作硬性阻断。

## 信源

| 来源 | 等级 |
| --- | --- |
| Li, Avgeriou, Liang 2015《A systematic mapping study on technical debt and its management》JSS（10 类技术债） | S1/S2 |
| Li 等 2022《Understanding software architecture erosion: A systematic mapping study》（侵蚀四症状） | S1/S2 |
| Fowler《Refactoring》code smells（Beck 提出，Mika Mäntylä 7 类整理） | S1/S3 |
| Arcan 架构异味（Fontana 等，docs.arcan.tech） | S2 |
| Lehman 软件演化定律（Wikipedia / uwaterloo plg） | S2 |
| Fowler Technical Debt Quadrant + SQALE | S1/S2 |
| SonarQube 量化准确性反方（Saarimäki 等；CodeScene 对照） | S2/S3 |
| 文档债类型（Brightspot content-debt / DTALES documentation-debt） | S3 |

## 更新时间

- 2026-06-10（创建：10 类技术债总图 + 减法/对账/重建三分 + 架构侵蚀四症状 + 文档债链到已有专文 + Lehman 根因 + 量化反方）
