# 两层努力档位:Claude Code `/effort` × kb 调用深度

> 写作缘起:在调研「kb 太重、每个任务都冗长变慢」时发现,**控制 Agent「当下花多大力气」的旋钮其实有两层,且在不同层**——一层是 Claude Code 自己的反应努力(`/effort`),一层是 kb skill 的调用深度(Depth Protocol)。两者都能让任务变重或变轻,但作用点完全不同,容易混为一谈。这份文档把两层讲清,并说明它们各自、以及叠加起来对「当下能力」的影响。
>
> 适用模型上下文:本仓运行在 **Opus 4.8 (1M context)**。
> 第 2 节(`/effort`)依据 Claude Code / Claude API 官方文档(见末尾来源);第 3 节(kb 档位)依据本仓 `skills-def/kb/` 实际定义。

---

## 1. 一句话区分

| | 层一:`/effort` | 层二:kb 调用深度 |
|---|---|---|
| **调的是** | 模型**单次请求里愿意花多少 token**(想多深、答多细) | kb skill **读多少仓库文件、输出多少校准仪式** |
| **作用点** | 模型内部推理 / 输出粒度(harness 级) | 上下文获取量 / 召回输出(skill 指令级) |
| **谁执行** | Claude Code + 模型,**硬参数** | Agent 读 SKILL.md 指令后自我约束,**软约束** |
| **改它要动** | `/effort` 命令 / settings / 环境变量 | `kb-recall/SKILL.md`(或将来的 manifest `policy`) |
| **典型症状** | 答案啰嗦、工具分步过细、慢、贵 | 每个动作前先扫描+读一摞文件+吐四组判断 |

**正交**:一个管「模型想多深」,一个管「skill 抓多少上下文 + 输出多少仪式」。两层可以独立调,也会互相叠加放大。

---

## 2. 层一:Claude Code `/effort` —— 模型「想多深」

### 2.1 是什么
`/effort` 是会话级命令,调整**推理努力档位(Effort Level)**——即模型回答每个请求时愿意花多少 token(推理思考、文本输出、工具调用全算)。在 API 层对应 `output_config.effort`,与「选哪个模型」「是否开 extended thinking」**相互独立**。

它是**行为信号,不是硬预算**:告诉模型该多「殷勤」地花 token,而非设死一个 budget。复杂问题上即使低档也可能超额思考。

### 2.2 档位与默认
从低到高:`low` → `medium` → `high` → `xhigh` → `max`,外加 Claude Code 专有的 `ultracode`。

| 档位 | 可用范围 | 定位 |
|---|---|---|
| `low` | 所有支持 effort 的模型 | 最省 token、最快;简单/短任务 |
| `medium` | 同上 | 平衡;成本敏感工作流(Sonnet 4.6 官方建议默认值) |
| `high` | 同上 | 高能力,**Opus 4.8 默认**;= 省略 effort 参数 |
| `xhigh` | **仅 Opus 4.8 / 4.7** | 扩展能力,长时 agentic/编码(>30 分钟、百万 token);token 远高于 high |
| `max` | Opus 4.8/4.7/4.6、Sonnet 4.6 | 绝对最高,无 token 限制,可能过度思考;**仅当前会话有效,不写设置** |
| `ultracode` | **Claude Code 专有,非 API 档位** | 实发 `xhigh` 并额外启动 dynamic workflows(多 agent 编排) |

**Opus 4.8 默认 = `high`**(注意 Opus 4.7 默认是 `xhigh`,不同)。

### 2.3 对「当下能力」的四维影响
| 维度 | 低档(low/medium) | 高档(xhigh/max) |
|---|---|---|
| 推理深度 / 质量 | 简单问题**跳过思考**,复杂问题深度不足 → **能力实打实下降**(不只是变快) | 几乎总会深推,复杂多步任务更稳 |
| 延迟 / 速度 | 更快 | 更慢 |
| token / 成本 | 显著↓ | 显著↑(xhigh/max 可 2–3× 起) |
| 输出冗长度 | 简洁直接,工具调用**合并** | 啰嗦详尽,工具调用**分步**、计划冗长 |

核心:高档是「**用成本/速度换质量**」的交易关系,不是免费改善。

### 2.4 作用域与持久化
- **会话级**:`/effort` 立即改当前会话后续轮次;已发出的请求不受影响。
- 优先级(高→低):环境变量 `CLAUDE_CODE_EFFORT_LEVEL` > skill/subagent frontmatter 的 `effort` 字段 > settings.json 的 `effortLevel` > 模型默认值。
- `max` 与 `ultracode` **只当前会话有效**,不落盘(除非用环境变量)。

### 2.5 与相邻旋钮的区别(别混)
- **vs `/fast`(Fast Mode)**:`/fast` 是 **API 基础设施优化**(仅 Opus,2.5× 更快但更贵,**质量不变**,不降级到小模型);`/effort` 是同一模型内的质量/成本折衷。两者可组合。Opus 4.8 是 Fast Mode 默认版本。
- **vs Extended Thinking**:thinking 是「**开不开**显式推理」;effort 是「整体花多少 token」。Opus 4.8 **只支持 adaptive thinking**(手动 `budget_tokens` 会 400 报错),所以 effort 是 Opus 4.8 上控制思考深度的主要方式。
- **vs 选模型**:模型决定**能力天花板**,effort 在天花板内微调。优先级:模型 > effort > fast mode。

### 2.6 必须知道的坑
- **切 effort 会破坏 prompt cache**:每个档位独立缓存,中途切换会让下一轮重算全历史(更慢更贵),Claude Code 会弹确认。**建议会话开始就定档,别中途反复切。**
- 低 effort ≠ 一定快很多(还受网络影响),但一定更省 token。
- `ultracode` 是编排模式,不是 API 档位。

---

## 3. 层二:kb 调用深度 —— skill「读多少、输出多少」

### 3.1 是什么
kb-recall 是「行动前」必经的内部知识召回 skill。它的「调用深度」由 `kb-recall/SKILL.md` 的 **Depth Protocol** + Workflow + Cascade + Source Tracking 共同决定——本质是**指令级软约束**:skill-runtime 只把 frontmatter 透传给 Agent,**没有任何代码强制**,深度全靠 Agent 读了指令自我遵守。

### 3.2 当前档位(默认偏重)
frontmatter:`default_depth: L1`、`max_cascade_depth: 2`。

| 档位 | 文件数上限 | 触发 |
|---|---|---|
| L0 | 0 | 机械操作 / 确信充足 / 重复召回 |
| L1 | ≤5 | 单模块明确任务(**当前默认**) |
| L2 | ≤10 | 需参考规则或计划 |
| L3 | ≤20 | 跨模块、追溯历史 |
| L4 | 20+ | 全局一致性(需确认) |

子模式默认深度:boundary-sense/confidence-check = L1,domain-understand = L2,**history-trace = L3(≤20 文件)**。

每次召回的固定开销(都是「重」的来源):
1. **加载**:`kb-recall/SKILL.md` ≈ 6KB(~1.5–2K token),触发即注入。
2. **强制扫描**:Workflow 步骤 1 规定「先跑 `docs:scan-decisions` 看决策地图」——每次都跑。
3. **多文件读取**:默认 L1 即读 ≤5 文件;升级门槛低(「读完仍有疑问就升级」)。
4. **输出仪式**:步骤 3 的四组判断(当前真相源/历史依据/潜在冲突/未读相关)+ Source Tracking(已读清单+原因+未读+深度+预算)。
5. **级联放大**:boundary→confidence→history **自动**级联(max 2),一次召回可能翻成多次读。

### 3.3 对「当下能力」的影响
- **正向**:把仓库规则、TODO、历史决策、冲突主动拉进上下文 → 答案更贴合本仓真相、少踩边界(这就是「校准很多东西」的价值)。
- **代价**:每个动作前都交「扫描 + 多文件读 + 大段结构化输出」的税 → 任务**冗长、变慢、吃 token**。轻任务也满规格跑一遍时,代价 >> 收益。

### 3.4 旋钮在哪
全在 `skills-def/kb/kb-recall/SKILL.md`:frontmatter `default_depth`、Workflow 步骤 1(扫描)、步骤 3(四组输出)、Depth Protocol 升级信号、Source Tracking 段、Cascade Protocol 段、Anti-trigger / When-to-Use(触发面)。
> 注:目前这些是**硬写在 SKILL.md** 的;`.kb-manifest.yaml` 只配了 `paths`,**档位尚未配置化**。把档位提升为 manifest `policy` 段是一个独立改进项(见第 6 节)。

---

## 4. 两层叠加:对「当下能力」的合成影响

把两层放一起看,才说得清「当下能力」长什么样:

```
            想多深(质量↔成本/速度)              抓多少+说多少(贴合度↔冗长/慢)
  /effort ───────────────────────►      kb 档位 ───────────────────────►
  low ............... max                L0 ............... L4
  模型内部推理 / 输出粒度                  仓库上下文获取 / 召回输出仪式
```

- **质量/贴合天花板** ≈ 两层各自上限的叠加:`/effort` 提供「推理深度」,kb 档位提供「事实接地」。高质量长任务两者都要拉高(`xhigh` + 适当深度)。
- **冗长 / 慢 / 贵** ≈ 两层近似叠乘:高 effort(啰嗦、分步)× 深 kb 档位(扫描+多读+四组输出)= **最重**组合。
- **症状归因**(拆开你感受到的「重」):
  - 「**每个动作前都先读一堆、吐一大段校准**」→ 主要是 **kb 档位**(强制扫描 + 四组输出 + 自动级联)。
  - 「**答案本身啰嗦、工具调用分得很细、整体慢**」→ 主要是 **`/effort` 偏高**。
  - 两者都在时,体验叠加,容易误以为单一原因。

### 场景 × 推荐配法
| 场景 | `/effort` | kb 档位 | 理由 |
|---|---|---|---|
| 机械改动 / 简单问答 | low–medium | L0(不召回) | 两层都没必要重 |
| 日常编码 / 单模块任务 | high | L1 且仪式精简 | 质量够用,别每步都全套召回 |
| 跨模块重构 / 根因追溯 | xhigh | L2–L3 + 溯源 | 既要深推,也要把历史/冲突拉全 |
| 全局审计 / 长时 agentic | xhigh–max(或 ultracode) | L3–L4 + 完整溯源 | 接受成本换覆盖度与可追溯 |

---

## 5. 针对「任务冗长变慢」的实操建议
1. **先分清是哪层在重**:若是「每个动作前的召回仪式」,调 **kb 档位**(降默认深度、扫描改懒跑、输出仪式随深度伸缩、级联改 opt-in);若是「答案/工具步骤本身啰嗦慢」,调 **`/effort`** 降档。
2. **kb 档位是「每任务税」的主因**:它卡在每个动作前,降它对「整体变轻」的边际收益最大。
3. **`/effort` 注意 cache 坑**:别为单个任务中途反复切档;会话开始定好。日常可常驻较低档,遇到真需要深推的任务再上调。
4. **两者不替代**:降 `/effort` 不会减少 kb 的强制扫描/读取;降 kb 档位也不会让模型推理变浅。要轻得分别调。

---

## 6. 与「kb 档位配置化」的关系(后续项,未实施)
当前 kb 档位硬写在 `kb-recall/SKILL.md`,只能手改。更好的形态是把它提升为 `.kb-manifest.yaml` 的 `policy` 段,让档位**可配**(改一行 YAML 即调,不碰 skill 正文):

```yaml
policy:
  default_depth: L0       # L0..L4
  scan_decisions: lazy    # always|lazy|off
  ceremony: minimal       # minimal|full
  cascade: off            # off|auto
  max_cascade_depth: 2
```

需要的小改动:`kb-manifest.mjs` 加 `policy` 解析 + 默认值、`kb-resolve.mjs` 支持 `policy.*` 查询、`kb-recall/SKILL.md` 开头加「读 policy」一步并据此调整行为。
**前提澄清**:即便配置化,kb 档位仍是**软约束**(Agent 读了去遵守,非运行时硬上限)——和 `/effort` 那种 harness 级硬参数不同。要硬上限须改 skill-runtime,属另一量级且违背「不碰 runtime」边界。此项目前仅为建议,尚未开发。

---

## 7. 待裁决项（2026-09-04 自 `docs/plans` 清洗提炼）

来自已归档的 2026-06-25 KB 减脂计划（issue #7）的残留后续项：

1. **L0-L4 + E0-E3 是否合并为「轻/标/重」**：该计划判断 L（内部召回深度）/E（外部检索广度）语义重叠（都是「投入多少检索努力」）、可合并为轻/标/重（内/外已由「走哪个成员」表达）；但 `research/recommendations.md:114` 主张 L0-L4 保留、缺硬约束——**两方向相悖、未裁决**。改动跨 kb-recall/kb-websearch 深度协议，裁决前维持现状。
2. **kb-flow 续跳遵从率实测**：kb-flow 的核心价值假设（多跳续跳遵从率显著优于软提示）从未实测，`flow.test.mjs` 只测脚本机械。按其设计杀死条件 #1：跑真实多跳对照，达不到显著提升则正式降级为可选观测器。（后续演进：kb-flow 已收编为 CLI 内部库，见 `design/2026-07-04-routing-cli-runtime-skill-shell.md`。）

---

## 来源
**`/effort`(第 2 节)** — Claude Code / Claude API 官方文档:
- Model configuration: https://code.claude.com/docs/en/model-config.md
- Fast mode: https://code.claude.com/docs/en/fast-mode.md
- Prompt caching(切档破坏缓存): https://code.claude.com/docs/en/prompt-caching.md
- Effort parameter: https://platform.claude.com/docs/en/build-with-claude/effort
- Adaptive thinking: https://platform.claude.com/docs/en/build-with-claude/adaptive-thinking

**kb 档位(第 3 节)** — 本仓实际定义:
- `skills-def/kb/kb-recall/SKILL.md`(frontmatter + Depth Protocol + Workflow + Cascade + Source Tracking)
- `skills-def/kb/README.md`、`skills-def/kb/docs/design/2026-05-29-kb-skill-v2.md`
- `.kb-manifest.yaml` + `skills-def/kb/cli/lib/kb-manifest.mjs`(当前只配 paths)
