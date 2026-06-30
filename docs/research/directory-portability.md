# 目录可移植性

## 核心问题

知识检索系统的路径依赖如何通用化到不同项目结构，而不引入召回噪点。

## 业界共识

「约定优于配置 + manifest 声明」双层模式。没有成功的"完全自由路径配置"案例。

```
第一层：约定（Convention）
  └─ 固定目录名，零配置即可工作
  └─ 例：.agents/skills/、wiki/entities/、docs/plans/

第二层：声明（Manifest / Schema）
  └─ 锚点文件声明"结构是什么、路径在哪"
  └─ 例：.wiki-schema.md、mcp.json、.kb-manifest.yaml
```

## 案例详解

### llm-wiki-skill `.wiki-schema.md`

**锚点文件机制**：
- 仓库根目录放 `.wiki-schema.md` 作为 wiki 系统的"宪法"
- 脚本通过检测该文件存在来定位 wiki root
- 目录结构在 schema 中声明但不完全自由——有固定的 `raw/`、`wiki/entities/`、`wiki/topics/`、`wiki/sources/`、`wiki/synthesis/` 约定

**schema 内容**：
- Metadata：topic、language、versioning
- Alias Table：同义词映射（LLM = Large Language Model）
- Ingest Rules：Full vs Simplified 处理（1000 字符阈值）
- Relationship Vocabulary：Mermaid 标签标准集（实现、依赖、矛盾）

**模板系统**：
- `templates/entity-template.md`、`templates/topic-template.md` 等
- 每个模板有固定 frontmatter 结构（YAML block）
- `scripts/init-wiki.sh` 用 Perl 变量替换填充模板

**验证机制**：
- `scripts/validate-step1.sh` 校验 JSON 输出的结构完整性
- Confidence Levels 必须是 EXTRACTED / INFERRED / AMBIGUOUS / UNVERIFIED
- `scripts/lint-fix.sh` 自动修复目录-索引一致性

### .agents Protocol

**双层覆盖**：
- 全局层 `~/.agents/` — 用户级默认配置
- 工作区层 `./.agents/` — 项目级覆盖
- 工作区覆盖全局，同名资源以工作区为准

**固定子目录**：
- `skills/` — 可复用能力定义
- `agents/` — Agent 配置
- `tasks/` — 任务定义
- `memories/` — 持久化记忆

**元数据方式**：frontmatter，不依赖 YAML 配置文件

**vendor-neutral**：不绑定任何特定 AI 平台

### AKS (Agent Knowledge Standard)

**编译型知识**：
- 定义 Knowledge Stack 格式：entity + relationship + confidence + source traceability
- 通过 JSON Schema 做结构验证
- 通过标准 API 做查询接口

**过重的原因**：
- 需要运行时服务（不是纯文件系统）
- 需要编译步骤（raw → structured）
- 需要图数据库存储关系

### Cursor .mdc 规则系统

**4 种激活模式**：
- Always：每次会话无条件加载
- Intelligent：模型自判是否需要（语义匹配）
- Glob：文件路径模式匹配（`src/**/*.ts`）
- Manual：用户显式 @mention 触发

**glob 的已知问题**：
- 过宽的 glob（`*.md`）会误匹配无关文件
- Intelligent 模式的存在证明纯 glob 不够，还需要语义判断
- 规则数量多时，glob 匹配本身有性能开销

### Claude Code path-scoped rules

**层级覆盖机制**：
- 支持在不同目录放置 CLAUDE.md
- 进入该目录时自动加载局部规则
- 子目录规则追加到父目录规则之上（不替换）
- `.claude/rules/` 目录支持按文件类型分规则

**局限**：
- 只解决规则加载，不解决"计划/调研/路线图"等多类型知识的检索路由
- 没有 manifest 概念，路径完全靠约定

## 配置化引入噪点的真正风险

噪点不来自"路径可配"本身，而来自：

| 风险 | 机制 | 缓解 |
| --- | --- | --- |
| 路由歧义 | "这个文件属于哪个类型"判断出错 | 职责类型固定不可配 |
| 过度加载 | 配了太多路径，每次都读太多 | 每层设文件数上限 |
| 配置漂移 | 配置和实际目录不同步 | manifest 可验证 |
| 语义模糊 | 同名目录在不同项目含义不同 | 用 manifest 显式声明语义 |

**关键洞察**：检索精度本身不会因为路径可配而降低——只要路由器知道"这个路径下的东西是什么类型"，检索就能精确。问题在于"路由器如何知道"。

## 三种可移植性策略对比

| 策略 | 原理 | 优势 | 劣势 | 代表 |
| --- | --- | --- | --- | --- |
| 纯约定 | 固定目录名，不可配置 | 零噪点、零配置成本 | 不同项目无法复用 | 当前默认 |
| 约定 + manifest | 默认约定 + 锚点文件可覆盖 | 零配置可用 + 可定制 | 需要维护 manifest | llm-wiki、.agents |
| 完全配置 | 所有路径都可配 | 最大灵活性 | 入门成本高、配置漂移 | 无成功案例 |

## 关键设计原则

1. 没有 manifest 时完全正常工作（回退到约定）
2. 只有物理路径可配，职责语义不可配
3. manifest 与实际目录可交叉验证
4. 有合理默认值
5. 渐进式采用——先只支持 paths 映射

## 信源

| 来源 | 等级 |
| --- | --- |
| https://dotagentsprotocol.com/ | S1 |
| https://github.com/Agent-Knowledge-Standard/AKS-Specification | S1 |
| https://deepwiki.com/sdyckjq-lab/llm-wiki-skill/2.2-wiki-directory-schema-and-templates | S1 |
| https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f | S1 |
| https://llm-wiki.net/ | S1 |
| https://code.claude.com/docs/en/memory | S1 |
| https://cursor.com/docs | S1 |
