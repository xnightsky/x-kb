# 文档园丁（curation）

## 调研问题

文档型知识库（docs-as-code / wiki / ADR / Agent memory bank）的 curation（清理/合并/去冗余）角色：操作清单是什么、合并 vs 删除的判断标准、触发节律、安全协议。背景是为 git 仓库内的 Markdown KB 设计一个手动触发的"文档园丁"角色。调研日期 2026-06-05，所有引文 URL 均实际打开核验。

## 结论摘要

1. **角色普遍存在，且全部是人工/周期性触发**：wiki gardener（人类专职角色）、GitLab 月度维护 issue + DRI 分派、Google freshness 3 个月提醒、Cline 手动命令。没有文档型系统做自动后台清理。
2. **最成熟的协议是 Wikipedia**：合并 5 正当理由 + 2 不合并理由；提案→讨论→执行三段式（明显无争议可 bold merge 跳过讨论）；**执行是瓶颈**——"合并积压数百篇的主因是支持合并的人忽略了最后执行那一步"。
3. **删除是末位手段，业界梯度一致**：Editing → Tagging → Merging → Redirecting → Draft 孵化 → 最后才 Delete；Google 铁律"删或显式标废+指路，禁止沉默腐烂"；Nygard ADR superseded 不删不改。
4. **但反对囤积同样明确**：Google "一小撮新鲜准确的文档好过一大堆失修文档"、盆栽比喻（"alive but frequently trimmed"）、"先删确定错的，不确定的先放过"。
5. **Cline 的重要负面结论**：`update memory bank` 协议**只有 update 没有 curation**——官方 .clinerules 逐字核验无任何删/并/修剪指令，本质增量累积偏置。"手动命令触发全量 review"模式已被验证可行，但删/并/废动作是它的缺口。
6. **规则文件膨胀有官方治理标准**：Anthropic 逐行测试"删掉这行会让 Claude 犯错吗？不会就砍"+"定期修剪"；Cursor 500 行上限；社区量化（S3）：超 1000 词与 agent 表现负相关。
7. **Diátaxis 反对大爆炸清理**：每次触发处理有界的一小批（"每一小步正确方向的改进都值得立即发布"），不做全量重组。
8. **反方（不清理派）存在但各有边界**：lab notebook append-only 的动机是法律证据（git history 已天然满足）；Generative Agents 靠专门构建的加权检索层（Markdown KB 没有）；Roam 退潮反对的是预先性过度组织，不是反对事后清理。

## 业界案例详解

### Wikipedia 合并/删除/重定向协议（S1，官方政策）

**合并的 5 个正当理由**：Duplicate（同主题同范围，新并入旧）/ Overlap（大量重叠致冗余）/ Short text（过短且难扩展）/ Context（同篇阅读更利理解）/ 主题不够格独立。**不合并的 2 个理由**：合并后过长臃肿；各主题有独立发展潜力。

**三段式**：Propose（争议性合并挂模板提名；明显无争议可 bold merge）→ Discuss（talk page 共识；stub 可跳过）→ Perform（任何编辑可执行，不限管理员）。执行三步：复制内容+edit summary 注明来源（署名要求）→ 二次整理去重 → 源页替换为 `#REDIRECT`。

**运营教训**："the main reason that the merge backlog includes hundreds of articles is because the people who support the merge neglect to undertake this final step"——**提案容易，执行才是瓶颈**。

**删除三层级**：Speedy（毫无幸存可能，管理员见即删）/ PROD（明显无争议，挂 7 天**任何一人反对即终止**）/ AfD（至少 7 天讨论，"不数人头，看引用政策的论证质量"）。政策核心倾向："If editing can address all relevant reasons for deletion, this should be done rather than deleting the page."

**redirect 哲学**："redirects are cheap"——保留是默认，删除是例外。理由：入链来自旧版本、编辑摘要、站外互联网，"你控制不了所有引用方，所以入口必须保活"；redirect 还"降低重复条目再生概率"（防止已合并主题被再次新建）；redirect 页可能承载非平凡编辑历史。

### Google（S1/S2）

- **《Software Engineering at Google》第 10 章**：docs-as-code 三要求（有政策可循、进版本控制、**有明确 owner**）；GooWiki 失败案例证明 ownership 缺失是腐烂根因；freshness 元数据 `freshness: { owner: 'username' reviewed: '2019-02-27' }` + 3 个月未动自动邮件提醒。
- **废弃处理铁律**："when a document no longer serves any purpose, either remove it or identify it as obsolete (and, if available, indicate where to go for new information)"——禁止沉默腐烂，二选一：删 or 显式标废+指路。
- **styleguide docguide**："A small set of fresh and accurate docs is better than a large assembly of 'documentation' in various states of disrepair." / "Docs work best when they are alive but frequently trimmed, like a bonsai tree." / "Dead docs are bad. They misinform, they slow down, they incite despair." 实操降级："First delete what you're certain is wrong, ignore what's unclear"；去重原则："Do not write your own guide to a common technology. Link to it instead."

### GitLab handbook 月度维护（S1）

"On a regular basis (currently monthly), an issue with a list of maintenance tasks is created and assigned to the relevant DRIs."——任务清单模板 + 按职责分派。Content 任务：CODEOWNERS 核查（移除离职者）、图片清理、内外链校验、**按到期日注释移除 redirect**（redirect 自带"可删除日期"——可借鉴为 tombstone 文件机制）。缺口：除 redirect 外无更广义的"内容何时归档"标准。

### wiki gardener（S3，比预期薄）

- modell-aachen 7 任务清单：修死链、主动建链、催 owner 复审到期项（**园丁不直接改，提示 owner**）、移除重复（"merge or delete"，**无选择标准**）、统一格式、维护词汇表、修错别字。无频率建议。
- Fedora："嫁接优于删除"——内容迁移（graft）而非直接删；Page Stewards（每页有 owner + 订阅变更通知）。
- Wikipedia:WikiGnome（S3 essay）：低调小修者画像——错别字/断链/消歧义/格式/redirect，勾 minor edit。

### Cline Memory Bank `update memory bank`（S1 文档 / S2 源文件）

- 触发条件 4 种，其中用户显式命令时 "MUST review ALL files"。
- 四步流程：Review ALL Files → Document Current State → Clarify Next Steps → Document Insights & Patterns。
- "I MUST review every memory bank file, even if some don't require updates. Focus particularly on activeContext.md and progress.md."
- **负面结论（可靠，.clinerules 逐字核验）**：协议中完全没有 delete/merge/trim 指令——只有 update 协议，没有 curation 协议。

### 规则文件膨胀治理（CLAUDE.md / Cursor rules）

- **Anthropic（S1）**："Keep it concise. For each line, ask: 'Would removing this cause Claude to make mistakes?' If not, cut it. Bloated CLAUDE.md files cause Claude to ignore your actual instructions!" / "Treat CLAUDE.md like code: review it when things go wrong, **prune it regularly**" / 失败模式修法："Ruthlessly prune. If Claude already does something correctly without the instruction, delete it or convert it to a hook." 收纳分流：偶尔才相关的放 skills 按需加载。
- **Cursor（S1）**："Keep rules under 500 lines"、大规则拆小、"Start simple. Add rules only when you notice Agent making the same mistake repeatedly."
- **社区量化（S3，原始数据集未公开，引用需注明转述）**：声称分析 2500+ 仓库——超 500 词收益递减、超 1000 词与表现负相关；精修后 40-80 行、100 行内合理上限。膨胀根因诊断："出了问题就记下来防再犯"的文档本能**对指令文件是错的**——应诊断根因、改用 hook/linter 等确定性工具。

### Diátaxis：反大爆炸的渐进整理（S1）

"Every step in the right direction is worth publishing immediately."（每一小步正确方向的改进都值得立即发布）四步循环：选小目标 → 批判性评估 → 决定单个改进动作 → 完成并视为完成。"Good structure develops from within"——结构从内部长出，不是强加。警告不要先建空骨架。

## 反方观点：不清理派

| 立场 | 机制 | 边界（S4 推断） | 信源 |
| --- | --- | --- | --- |
| lab notebook | "Never erase or obliterate an entry"——划线保留，错误本身是数据；法律有效记录 | 动机是法律证据与可追溯，**git commit history 已天然提供**——"工作区可删、历史不可篡改"同时满足两派 | S3（Rice 指南） |
| Generative Agents（UIST 2023） | memory stream append-only，无任何删除机制；过滤全在检索时（recency+importance+relevance 加权）；reflection 做"向上合成"非删除 | 依赖专门构建的加权检索层；Agent 读 Markdown KB 是 glob+grep+全文读入，**没有好检索层时 append-only 的成本直接转嫁为上下文污染**（与"指令淹没"证据互证） | S2（同行评审论文） |
| PKM 反整理转向 | Roam 式精细组织退潮："a garbage dump full of crufty links"；替代哲学=无摩擦捕获+可靠检索 | 反对的是**预先性过度组织**（anticipatory organization），不是反对事后清理死内容 | S3（Every 文章） |

Generative Agents 的 reflection 机制（在旧记忆之上长出摘要层、保留底层原料）可视为 curation 的替代品——与 git KB 的"superseded 文档保留 + 上层 index"结构同构（S4 推断）。

## 横向对照表（S4 整理）

| 实践 | 触发方式 | 删 or 留 | 两段式审批 | 频率 |
| --- | --- | --- | --- | --- |
| Wikipedia merge/delete | 任意编辑提案 | 优先编辑/合并/redirect，删除末位 | 是（提案→7 天讨论→执行；无争议可 bold） | 持续 |
| Google g3doc | freshness 元数据到期自动邮件 | 删 or 显式标废+指路，禁沉默腐烂 | 否（owner 自治+code review） | 3 个月 |
| GitLab handbook | 月度维护 issue | redirect 按到期注释删 | 否（DRI 分派） | 每月 |
| Cline Memory Bank | 手动命令 | **只更新，无删并** | 否 | 按需 |
| CLAUDE.md（Anthropic） | 出问题时 review | 逐行"删了会犯错吗"测试 | 否 | "定期修剪" |
| lab notebook | — | 永不删，划线保留 | — | — |
| Generative Agents | — | 永不删，检索过滤+reflection 合成 | — | — |

## 已验证事实

- Wikipedia 的提案-讨论-执行三段式、删除替代梯度、redirect 保留哲学（官方政策页）。
- Google freshness 元数据+3 个月提醒、"删或标废+指路"铁律、盆栽哲学（出版书+官方 styleguide）。
- GitLab 月度维护 issue + DRI 模式、redirect 到期日注释（官方 handbook）。
- Cline `update memory bank` 无删/并指令（官方 .clinerules 逐字核验的可靠负面结论）。
- Anthropic/Cursor 对规则文件的修剪标准与行数建议（官方文档）。

## 推断（S4，显式标注）

- Wikipedia redirect ≈ git KB 的 frontmatter `superseded_by` / tombstone 文件——旧对话记录/commit message 里的旧路径引用与"edit summaries 入链"同构。
- GitLab "redirect 带到期日注释" 可移植为"tombstone 文件写明可删除日期"。
- 完整园丁 = Cline 的"手动命令+全量 review"外壳 + Wikipedia/Google 的删/并/废协议内核——两者拼合，业界没有现成一体方案。
- 园丁角色应设计为"每次触发处理有界一小批"而非全库大扫除（由 Diátaxis 反大爆炸立场外推）。

## 待验证项

- wiki gardener 的频率建议：唯一有明确节律的是 GitLab 每月、Google 3 个月；第三方"关键内容季度、其余年度"说法未深读原文，不予采信。
- 原始 WikiGardener 概念页（c2.com / meatballwiki）本次无法抓取，概念源头未核验。
- NIH ELN append-only 政策 PDF 抓到但未能逐字解析，仅作旁证。
- agents.md 官方规范对长度的建议未核验。

## 剩余风险

- wiki gardener 两个信源（厂商博客+社区任务页）单薄且陈旧，"园丁"作为正式角色的最佳实践主要靠 Wikipedia 政策层支撑。
- 规则文件膨胀的量化数据（2500 仓库分析）原始数据集未公开，只能当 S3 转述引用。

## 信源

| 来源 | 等级 |
| --- | --- |
| https://en.wikipedia.org/wiki/Wikipedia:Merging | S1 |
| https://en.wikipedia.org/wiki/Wikipedia:Deletion_policy | S1 |
| https://en.wikipedia.org/wiki/Wikipedia:Redirect | S1 |
| https://google.github.io/styleguide/docguide/best_practices.html | S1 |
| https://handbook.gitlab.com/docs/development/maintenance/ | S1 |
| https://docs.cline.bot/prompting/cline-memory-bank | S1 |
| https://code.claude.com/docs/en/best-practices | S1 |
| https://cursor.com/docs/context/rules | S1 |
| https://diataxis.fr/how-to-use-diataxis/ | S1 |
| https://abseil.io/resources/swe-book/html/ch10.html | S2 |
| https://raw.githubusercontent.com/cline/prompts/main/.clinerules/memory-bank.md | S2 |
| https://ar5iv.labs.arxiv.org/html/2304.03442 （Generative Agents） | S2 |
| https://modell-aachen.de/en/7-tasks-wiki-gardener-0 | S3 |
| https://fedoraproject.org/wiki/Wiki_Gardening_tasks | S3 |
| https://en.wikipedia.org/wiki/Wikipedia:WikiGnome | S3 |
| https://www.writethedocs.org/blog/newsletter-october-2019/ （ROT/OUCH/MUSTY rubric） | S3 |
| https://tianpan.co/blog/2026-02-14-writing-effective-agent-instruction-files | S3 |
| https://www.ruf.rice.edu/~bioslabs/tools/notebook/notebook.html | S3 |
| https://every.to/superorganizers/the-fall-of-roam | S3 |

## 更新时间

- 2026-06-05（创建：Wikipedia 三段式协议 / Google 铁律 / GitLab 月度模式 / Cline 负面结论 / 规则文件膨胀 / 反方与边界）
