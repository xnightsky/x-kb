# 手动触发控制：跨平台 skill 调用策略机制

## 调研问题

Agent Skills 体系中"仅人工触发"如何在**平台机制层**（而非 skill 正文散文）硬性落地？四个主流宿主（Claude Code / OpenAI Codex / Cline / Gemini CLI）各自提供什么字段或文件？通用规范（agentskills.io）的态度是什么？背景：kb-curate 设计为 manual trigger only，但当时只有 description 散文 + `.kb-manifest.yaml` 软档位，模型层面未被切断自动匹配。调研日期 2026-06-05，所有官方文档均实际打开核验。

## 结论摘要

1. **两条已落地的机制路线**：Claude Code 把开关放在 SKILL.md frontmatter（`disable-model-invocation: true`）；Codex 把开关放在 skill 目录内**独立元数据文件** `agents/openai.yaml`（`policy.allow_implicit_invocation: false`）。两者语义等价：切断模型按 description 的隐式匹配，保留用户显式调用（`/name` / `$name`）。
2. **两个平台缺位**：Cline 只有 `name`+`description`，触发控制字段仅停留在已关闭的提案 issue；Gemini CLI 更弱——没有用户显式触发语法，`activate_skill` 是模型专用工具，唯一开关是技能级 enable/disable。
3. **通用规范不管触发策略**：agentskills.io 规范的 frontmatter 只定义 `name`/`description`/`license`/`compatibility`/`metadata`/`allowed-tools`；`metadata` 是留给客户端的开放 string→string map，触发策略被有意留给各实现。
4. **正交维度**：Claude Code 还有 `user-invocable: false`（藏出 `/` 菜单但模型仍可调用）——它与 `disable-model-invocation` 构成"谁能触发"的 2×2 矩阵，不要混淆。

## 信源校准

| 信源 | 等级 | 说明 |
| --- | --- | --- |
| [Claude Code skills 官方文档](https://code.claude.com/docs/en/skills) | S1 | frontmatter 字段表、触发矩阵、permission 段落 |
| [Codex Agent Skills 官方文档](https://developers.openai.com/codex/skills) | S1 | `agents/openai.yaml` 完整结构与 `allow_implicit_invocation` 语义 |
| [agentskills.io 规范](https://agentskills.io/specification.md) | S1 | frontmatter 全字段清单与 `metadata` 定义 |
| [Cline skills 官方文档](https://docs.cline.bot/customization/skills) | S1 | 仅 `name`/`description`；斜杠命令显式触发 |
| [Gemini CLI skills 官方文档](https://github.com/google-gemini/gemini-cli/blob/main/docs/cli/skills.md) | S1 | 自动激活流程、`activate_skill` 模型专用、`/skills enable/disable` |
| [cline/cline#9934](https://github.com/cline/cline/issues/9934) | S2 | `invocation:` 字段提案原文（已 closed 未实现） |

## 业界案例（已验证事实）

### Claude Code：frontmatter 内开关

- `disable-model-invocation: true`：模型不自动加载该 skill，**description 不进入系统提示词**，也阻止 Skill 工具调用与 subagent 预载；用户仍可 `/skill-name` 触发。
- `user-invocable: false`：仅从 `/` 菜单隐藏，**不**阻止模型调用（官方明确：要阻止模型必须用 `disable-model-invocation`）。
- 触发矩阵（官方）：

| `disable-model-invocation` | `user-invocable` | 用户可触发 | 模型可触发 |
| --- | --- | --- | --- |
| false（默认） | true（默认） | ✓ | ✓ |
| true | true | ✓ | ✗ |
| false | false | ✗ | ✓ |

- 另有 permission 规则 `Skill(name)` 可在 settings 层做精细控制。
- Claude Code 字段表**不含**开放 `metadata:` 字段（写了被忽略，不报错也不消费）。

### OpenAI Codex：独立元数据文件 `agents/openai.yaml`

与 SKILL.md 平级的文件，承载三类配置：

```yaml
interface:            # UI 元数据（display_name / icon / brand_color / default_prompt）
policy:
  allow_implicit_invocation: false   # 默认 true；false = 不按 prompt 隐式调用，$skill 显式提及仍有效
dependencies:
  tools:              # MCP 等工具依赖声明
    - type: "mcp"
      value: "openaiDeveloperDocs"
```

用户显式调用：`$skill-name` 或 `/skills` 列表。SKILL.md frontmatter 本身只有 `name`+`description`。

### Cline：缺位

- frontmatter 仅 `name`+`description`；手动触发走聊天框 `/skill-name`。
- `invocation: {manual: true, auto: false}` 字段出自 [#9934](https://github.com/cline/cline/issues/9934)，**提案已关闭未实现**（作者自述 first PR is parsing only，无维护者表态）。

### Gemini CLI：最弱

- 触发全自动：启动注入 name+description → 模型匹配 → 调 `activate_skill`（**用户不能手动调用此工具**）→ UI 确认提示。
- 没有 `/skill-name` 显式触发语法；没有任何 frontmatter 触发控制字段。
- `/skills disable <name>` 是技能级权限启停（默认 user scope，`--scope workspace` 可改），不是触发策略。

### agentskills.io 规范

- frontmatter 全字段：`name`（必）/ `description`（必）/ `license` / `compatibility` / `metadata` / `allowed-tools`（实验）。
- `metadata`：可选，string→string map，"Clients can use this to store additional properties not defined by the spec"，建议 key 取唯一名防冲突。
- **规范不定义触发策略字段**——`disable-model-invocation` 与 `agents/openai.yaml` 都是宿主级增强。

## 对项目的启发

1. kb-curate 的"manual trigger only"可以在 Claude Code 宿主下用 `disable-model-invocation: true` 硬性落地，与"propose 永不自动触发"硬边界对齐。
2. Codex 的 `agents/openai.yaml` 路线印证了 `.kb-manifest.yaml` 的设计直觉：调用策略放仓库级元数据文件是业界已验证的形态——只是 Codex 放在 skill 目录内、本仓放在仓库根。
3. 跨宿主可移植性必须分层表述：**硬开关是宿主级增强**（Claude Code 专有），**职责语义靠 SKILL.md 正文 + manifest 档位**（任何宿主都读得到正文）。两层互补而非替代。

## 不能直接照搬的点 / 推断（S4）

- `disable-model-invocation: true` 是**全有全无**开关：设了之后 Agent 经 Skill 工具的调用一并被禁，`.kb-manifest.yaml` 的 `curate_initiation: auto-scan` 档位（Agent 可自调只读 scan）将形同虚设。两者互斥需在 SKILL.md 显式记载切换条件。（推断依据：官方文档明示阻止 Skill 工具访问，未实测）
- 非 Claude Code 宿主（如 Pi skill-runtime）对未知 frontmatter 字段的行为未验证——大概率静默忽略（agentskills.io 把扩展槽位放在 `metadata`，顶层未知字段不在规范内），届时手动触发约束退化回正文散文。

## 待验证项

- [ ] Pi skill-runtime / `npx skills` 安装器对顶层未知字段 `disable-model-invocation` 是否报错或剥离（S0 实测）。
- [ ] Claude Code 下实测：设字段后 description 确实不进系统提示词、`/kb-curate` 仍可触发（S0 实测）。
- [ ] `skills-ref validate` 对含该字段的 SKILL.md 是否告警（规范校验器与宿主增强的兼容性）。

## 剩余风险

- 字段语义随 Claude Code 版本演进（如未来支持按子模式粒度控制）；本文为 2026-06-05 快照。
- Cline #9934 若日后被实现，触发矩阵需更新。

## 更新时间

- 2026-06-05（创建：四平台机制核验 + 规范定位 + kb-curate 落地权衡）
