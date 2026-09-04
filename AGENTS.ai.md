# AGENTS.ai.md

> `AGENTS.md` 的 **AI 编码代理平台扩展**（启动 `rg AGENTS.*.md` 自动发现，无需在 `AGENTS.md` 逐个登记）：当宿主为具备 skills / superpowers 技能体系的 AI 编码代理时命中读取。本文件规则在其适用范围内优先于 `AGENTS.md` 的对应默认；非此类宿主不读取本文件。

## Superpowers 产物落位重定向

superpowers 各 skill 默认把产物写到 `docs/superpowers/specs|plans/`。**本仓库不使用该默认**，按「spec 留仓库、plan 放临时目录」落位（`brainstorming` / `writing-plans` skill 正文均声明「用户偏好覆盖默认位置」）：

| 阶段 / skill | skill 默认位置 | 本仓库落位 |
|---|---|---|
| 设计 spec（`brainstorming`） | `docs/superpowers/specs/` | `docs/design/`（入库） |
| 实现计划（`writing-plans`） | `docs/superpowers/plans/` | `.tmp/plan/`（临时目录，`.tmp/` 已 gitignore，不入库） |

- 定界：spec 是耐久设计资产，留仓库；plan 是阶段性实施草稿，执行完即弃——值得留存的结论提炼进 `docs/design/` 等耐久层，不整篇归档。
- 命名沿用既有约定 `YYYY-MM-DD-<topic>.md`：不加 `-design` / `-plan` 后缀，不加 `x-kb-` 前缀（仓库本身即 x-kb）。
- **不要**新建 `docs/superpowers/` 命名空间。`.superpowers/` 已在 `.gitignore`（工具运行态，不提交）。
- 本条只管 superpowers 产物；kb 体系的 `${plans}`（`docs/plans` 计划归档层，见 kb-plan/kb-curate 路径表）维持不变。

## TDD 适用边界重定向

`superpowers:test-driven-development` 只约束会改变可执行行为的代码实现与缺陷修复。以下纯文档工作不走 TDD，不得为了满足 TDD 仪式先造文档契约测试：

- 编写或完善调研报告、分析报告、复盘、原理说明；
- 整理文档目录、专题索引、案例索引和阅读路径；
- 只修改 Markdown 正文、链接、图表、frontmatter 或其他文档元数据。

若同一任务同时新增脚本、CLI、hook、解析器、校验器或其他可执行机制，则仅该代码部分仍按 TDD 执行；文档内容本身直接按“证据核验 → 写作 → 链接/元数据/仓库检查”流程验收。
