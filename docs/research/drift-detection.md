# 漂移检测（doc-code drift）

## 调研问题

文档与代码/仓库实际状态的漂移（账实差）如何被**系统性发现**，而不是靠人偶然撞见。触发场景：架构文档挂着已删除的包、漏掉了当前主线的整个 src/ 层。调研日期 2026-06-05，所有引文 URL 均实际打开核验。

## 结论摘要

1. **检测分三层**（无统一发表的分类法，本节为 S4 归纳，各支撑点有一手实践）：
   - **确定性层**：路径存在性、相对链接、生成物 up-to-date、AST 指纹——lychee、GitLab docs-lint、terraform-docs `--output-check`、Fiberplane drift。
   - **启发式信号层**：代码动了→关联文档"疑似过期"，只标记不判真伪——Swimm 信号直方图、Danger.js "改了 X 没动 Y" 规则。
   - **语义判断层**："这段描述还对吗"——semcheck、LLM 定时审计、学术线（代码-注释不一致检测 F1 0.850）。
2. **"写错" vs "漏写"不对称**：死路径检查抓得住"挂着已删除的包"（文档写错）；抓不住"漏掉整个新层"（文档没写）——漏写型漂移只有启发式与语义层能覆盖。
3. **结构性事实的最强解是"重新生成再 diff"**：文档中的结构段落由工具从仓库实际状态生成，CI 以 check 模式重生成比对，有差异即 fail（terraform-docs / embedme 已验证此模式）。
4. **LLM 审计的前提与失败模式**：精准性前提是显式维护"代码路径→文档文件"映射表；失败模式是 LLM 会替违规找借口合理化，需显式指令 "Report what you see. Do NOT rationalize away violations."
5. **反方有原典级立场**：Ambler "Update Only When It Hurts"——文档允许滞后，唯一更新标准是消费者受到不成比例的伤害；但滞后许可只适用于内部辅助文档，且"痛了"本身就是触发器。

## 业界案例详解

### 确定性层

**Fiberplane drift（S3，开源工具机制一手描述）**：与"文档声明结构 vs 仓库实际"最贴近。文档声明 anchor 三段式 `路径#符号@git-sha`——路径必填（天然含路径存在性检查）、符号指向函数/类、`@sha` 记录上次人工审查时的提交。tree-sitter 解析代码、规范化 AST 哈希指纹比对，纯重排版不误报。`drift check` 跑 CI，锚定代码变了但 spec 未刷新即阻止合并。作者**显式反 LLM**：这类检查"应该是平凡的"（a trivial check），故意用确定性方案。

**lychee（S1）**：Markdown 相对路径链接默认解析为本地文件并验证存在性；`--root-dir` 支持根相对链接——"docs 引用的文件路径存在性检查"的现成工具。

**GitLab docs 流水线（S1，注意与 handbook 月度维护是两套机制）**：改 `.md` 的 MR 自动跑 Vale/markdownlint/相对链接校验/重定向检查；最有意思的是**反向耦合检查**——校验从 `.rb`/`.js`/`.vue` 源码指向文档的链接是否有效（代码删了，指向它的文档链接立即报死）。全部本地确定性校验，跳过联网链接。

**"重新生成再 diff"模式（S1/S2）**：
- terraform-docs：`--output-check`——"check if content of output file is up to date"，文档过期则 CI 非零退出。
- embedme：代码块首行注释指向源文件，`--verify`——"Verify that running embedme would result in no changes. Useful for CI"。
- **S4 推断**：同一模式对"目录树/模块清单"可低成本自建——脚本生成 tree/包清单注入文档标记区块，CI 重生成 + `git diff --exit-code`。未找到现成的目录树专用工具。

**Rust doctest（S1，理念源头）**："rustdoc supports executing your documentation examples as tests. This makes sure that examples within your documentation are up to date and working."——文档的事实断言进入与代码相同的 CI 失败路径。

### 启发式信号层

**Swimm Auto-sync（S1，厂商一手）**：文档引用的代码片段作锚点，逐 commit 重验证。不做语言级语义解析，聚合多种弱信号（行标记、行号、token 引用、变更大小、版本历史）成"直方图"判定：代码只是移动→自动同步；trivial 变更→自动同步；信号不足→**转人工复查**——"We'd rather ask you to reselect a snippet than offer a strange suggestion."

**Danger.js（S1）**：官方教程规则原型——`lib/` 下文件变了但 `CHANGELOG.md` 未动则警告；强调规则做窄（改 README 不要求 CHANGELOG）。可直接换成"src/X 变了但 docs/Y 没变"或"新增顶级目录必须动架构文档"。

### 语义判断层

**semcheck（S2，开源）**：LLM 校验"实现是否符合规范"。绑定方式：代码内联注释 `semcheck:file(./spec.md)` 或 yaml 规则关联 spec 与实现 glob。pre-commit 模式只对含暂存变更的规则跑 LLM（控成本）；建议每条规则关联文件数保持小。

**claude-code-action 合并后审计 workflow（S3，含完整可复现配置）**：PR 合入 main 触发：读 diff → 按 CLAUDE.md 中的"代码路径→文档文件"映射表定位受影响文档 → 需要更新则开分支提后续 PR 并解释。明确跳过规则：纯内部变更、修 bug 使行为回归文档描述的。关键引文："With a CLAUDE.md file, Claude knows exactly which files map to which code paths"——**显式维护账实对照表是 LLM 审计精准性的前提**。

**ADR fitness function 实战（S3，质量较高）**：核心论点"Documentation tells people what the decision was. Operationalization puts that decision in the path of delivery."（文档告诉人决策是什么；可操作化把决策放进交付路径）。让 AI 读 ADR 的 Decision/Consequences 当规则检查 PR diff。三个实战教训：**LLM 会替违规找借口**，需显式指令 "Report what you see. Do NOT rationalize away violations."；20+ ADR 必须摘要优先否则超时；提示词迭代 7 次才稳定。权衡结论：绝对精确的规则保留传统静态分析，跨语言结构性策略漂移交给 AI。

**Anthropic Routines（S3，InfoQ 转述）**：把"文档漂移扫描"列为定时 agent 的官方一等用例（定时/API/webhook 三种触发）——"定时 agent 跑 doc audit"已是厂商官方支持形态。

**学术线（S3，arXiv 预印本）**：CoCC 代码-注释不一致检测——代码/注释/关系三维特征，22 个 Java 项目 40,247 commits，Random Forest precision 92.1% / recall 78.9% / F1 0.850。意义：语义级漂移检测在"注释↔代码"粒度上有量化可行性证据；外推到"架构文档 vs 整仓结构"是 S4 推断。

## 反方观点：允许滞后派 / 不维护派

**Ambler "Update Only When It Hurts"（S3，敏捷文档派原典）**：
- "The customer of the documentation is being inordinately harmed... because the documentation is not updated (e.g. it hurts)."——唯一更新标准是消费者受到不成比例伤害。
- "Do you want to write software or write documentation?"
- **例外边界**：契约模型（供外部消费的接口约定）和随系统交付的文档必须先于/随发布更新——滞后许可**只适用于内部辅助文档**。

**Nygard ADR（S3，原典）**："Large documents are never kept up to date."（大文档从来不会被维持最新）——所以不写大文档，改为小型不可变记录+superseded 标记；账实差被显式编码为记录间关系，而非靠同步消除。同时警告："Documents that assist the team itself can have value, but only if they are kept up to date."

**生成派（S1，DeepWiki）**：手写架构文档注定腐烂→全部从代码重新生成；`.devin/wiki.json` 控制生成、提交后重生成。（官方页未给自动刷新频率，证据不足处理。）

## 已验证事实

- 死路径/相对链接检查有现成工具与 CI 流水线先例（lychee、GitLab docs-lint）。
- "重新生成再 diff"模式有两个独立工具实现（terraform-docs `--output-check`、embedme `--verify`）。
- 反向耦合检查（代码→文档链接）在 GitLab 生产流水线运行。
- LLM 定时文档审计是厂商官方支持形态（Routines 用例），且有完整可复现 workflow 配置公开。
- LLM 审计会合理化违规，需显式反合理化指令（实战教训）。

## 推断（S4，显式标注）

- 三层分层法（确定性/启发式/语义）为本调研归纳，未见统一发表的分类法。
- 目录树/模块清单的"生成+diff"校验需自建（从 terraform-docs/embedme 模式外推）。
- 针对"挂已删包 vs 漏掉新层"的映射：前者死路径检查当天可上；后者需 (a) 生成式清单+check 模式、(b) Danger 式耦合规则（新增顶级目录必须动架构文档）、(c) 定时 LLM 审计三选一或组合。

## 待验证项

- Simon Brown / C4 对文档滞后的明确表态：c4model.com/faq 实际打开**不含**相关问答，"diagrams as point in time snapshot"说法未能核实。
- mcpmarket 上 "Documentation Drift Detector" skill 声称的 structural/factual/referential 三分法（页面 429 未打开，不计入正式发现）。
- ICSE 2025 LLM 注释纠偏论文（C4RLLaMA）仅见摘要未深读。
- DeepWiki 自动刷新频率（官方页无原文）。

## 剩余风险

- 确定性工具全部面向"文档写错"类漂移；"漏写"类只有启发式/语义层覆盖，而这两层都有误报/合理化风险。
- LLM 审计的成本与稳定性依赖映射表的维护——映射表自身也会漂移（递归问题，业界无解法记载）。

## 信源

| 来源 | 等级 |
| --- | --- |
| https://lychee.cli.rs/recipes/local-folder/ | S1 |
| https://docs.gitlab.com/development/documentation/testing/ | S1 |
| https://terraform-docs.io/reference/terraform-docs/ | S1 |
| https://doc.rust-lang.org/rustdoc/write-documentation/documentation-tests.html | S1 |
| https://swimm.io/blog/how-does-swimm-s-auto-sync-feature-work | S1（厂商一手，有营销立场） |
| https://danger.systems/js/tutorials/node-library | S1 |
| https://docs.devin.ai/work-with-devin/deepwiki | S1 |
| https://github.com/zakhenry/embedme | S2 |
| https://github.com/rejot-dev/semcheck/ | S2 |
| https://fiberplane.com/blog/drift-documentation-linter/ | S3 |
| https://platformtoolsmith.com/blog/operationalizing-adrs-fitness-functions/ | S3 |
| https://understandingdata.com/posts/doc-drift-detection-ci/ | S3 |
| https://www.infoq.com/news/2026/05/anthropic-routines-claude/ | S3 |
| https://arxiv.org/html/2403.00251v1 （CoCC） | S3 |
| https://agilemodeling.com/essays/agiledocumentation.htm | S3 |
| https://cognitect.com/blog/2011/11/15/documenting-architecture-decisions | S3 |
| https://www.writethedocs.org/guide/tools/testing/ | S3 |

## 更新时间

- 2026-06-05（创建：三层检测分层 / 写错vs漏写不对称 / 生成+diff 模式 / LLM 审计前提与失败模式 / 反方边界）
- 2026-06-23（落地校准：本调研"语义判断层"针对"架构文档↔整仓结构"已在 kb-doctor deep-check「Agent 侧深诊断清单」第 2 项落地——**语义传感、非生成式 diff**；"漏写型只有语义层覆盖"由此接通传感家。设计：`../design/2026-06-23-n1-doc-code-reconciliation.md`）
