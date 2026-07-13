# AGENTS.ai.md

> `AGENTS.md` 的 **AI 编码代理平台扩展**（启动 `rg AGENTS.*.md` 自动发现，无需在 `AGENTS.md` 逐个登记）：当宿主为具备 skills / superpowers 技能体系的 AI 编码代理时命中读取。本文件规则在其适用范围内优先于 `AGENTS.md` 的对应默认；非此类宿主不读取本文件。

## Superpowers 产物落位重定向

superpowers 各 skill 默认把产物写到 `docs/superpowers/specs|plans/`。**本仓库不使用该默认**，改按既有目录约定落位（`brainstorming` / `writing-plans` skill 正文均声明「用户偏好覆盖默认位置」）：

| 阶段 / skill | skill 默认位置 | 本仓库落位 |
|---|---|---|
| 设计 spec（`brainstorming`） | `docs/superpowers/specs/` | `docs/design/` |
| 实现计划（`writing-plans`） | `docs/superpowers/plans/` | `docs/plans/` |

- 命名沿用既有约定 `YYYY-MM-DD-<topic>.md`：不加 `-design` / `-plan` 后缀，不加 `x-kb-` 前缀（仓库本身即 x-kb）。
- **不要**新建 `docs/superpowers/` 命名空间。`.superpowers/` 已在 `.gitignore`（工具运行态，不提交）。
