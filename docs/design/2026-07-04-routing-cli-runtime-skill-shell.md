---
title: 路由 CLI 运行时化 —— skill 薄壳 + chains 目录动词 + flow 多实例 + hook 深绑（设计定稿）
status: completed（2026-07-04 实施完成：645e35e → 65404ee 共 5 个实现提交，pnpm run check 全绿）
date: 2026-07-04
---

> **⚠ 历史存档（2026-07-12 标注）**：本文含 `--text` resolve 命中建议等描述——`resolveRouting`/`x-kb resolve`/命中建议已被 **L1** 删除（触发/场景匹配归 AI）。以当时形态为准，**勿照抄**。末态见 `2026-07-12-topology-l1-prune-deterministic-router.md`。

> 承接 Phase 1/2：[`../plans/2026-07-03-routing-topology-phase1.md`](../plans/2026-07-03-routing-topology-phase1.md) / [`../plans/2026-07-03-routing-topology-phase2.md`](../plans/2026-07-03-routing-topology-phase2.md)。
> 调研源：[`../research/routing-topology-dynamization.md`](../research/routing-topology-dynamization.md)；hook 侧痛点实证：[`2026-06-16-kb-routing-hook-resync-injection.md`](2026-06-16-kb-routing-hook-resync-injection.md)。

## 一句话

Phase 1/2 把 topology.yaml 做成了**构建期**真相源（render 静态 Mermaid + check 对账），但 AI 路由的那一刻不经过 CLI——本设计把这层关系反转：**skill 触发后第一动作跑 `kb-cli chains` 看运行时目录，多跳交 `kb-cli flow` 具名多实例驱动（kb-flow 收编为内部库、独立入口退役），配置阶段收口到 CLI 动词，hook 与 CLI 通过共享 sync 标记深度联动**；SKILL.md 里的枚举性散文全部删除，正文瘦成判断性协议薄壳。

## 背景与差距

| 现状（Phase 2 止） | 差距 |
| --- | --- |
| topology.yaml 数据为源、SKILL.md 散文为镜、doctor 单向对账 | 散文双维护仍在：成员清单/常见组合表烤死在 SKILL.md，AI 从散文认路由 |
| `kb-cli validate/render/resolve/flow` 已具备 | 全部只在 CI/维护时被调用，运行时路径零参与 |
| kb-routing「零读取（不读文件、不跑脚本）」 | 与「运行时吃 CLI」的愿景直接冲突，须修订原则表述 |
| kb-flow 一会话一链（`<tmpdir>/kb-flow/<会话键>.json`） | 无法一个会话并行多条链（主链 + 再入支链） |
| kb-debt hook 靠扫 transcript 找 `**[kb-*]**` 认 KB 同步 | 2026-06-16 实测不可靠：全仓 81 处文档字面量致误归零 |

## 核心决策

1. **分层可降级架构：L0 独立层 + L1 hook 增强层**。skill + CLI 无 hook 必须完整可用（goodwill 地板照旧）；hook 是 **CLI 的 runtime 搭档**而非 skill 的依赖，深绑定体现在共享状态，不复制逻辑。
2. **L2（生成期收编 skill 正文）砍掉**。L0 删除枚举性散文后，SKILL.md 剩余全是判断性内容，在 topology.yaml 中无对应物、无可漂移对象；此时做正文生成只是把手写从 SKILL.md 搬进模板文件，平添模板机制成本。**复活条件**（满足其一再启动）：(a) 成员 skills 也要收编；(b) 需给多个 harness 生成不同外壳；(c) 薄壳被迫重新保留枚举内容。
3. **内卷的物理下限**：harness 发现/触发 skill 的唯一机制是 SKILL.md frontmatter description，CLI 不可替代（hook 触发被「无 hook 独立运行」约束排除）。解耦极限 = 外部 skill 退化为「frontmatter 触发器 + 判断性协议 + 一行第一动作 stub」。
4. **原则修订**：kb-routing「零读取」改写为「**判断零读取，分发带目录**」——路由判断仍不读文件；宣告后跑一次 `kb-cli chains` 属于分发动作，不属于判断。
5. **kb-flow 收编进 CLI**：推翻 Phase 2「委托透传」选型（当时理由是 reducer 职责单一）——运行时统一收口后，`kb-flow.mjs` 独立可执行入口成了第二调用面/漂移源。降级为**内部 reducer 库**：去 shebang 与 argv 解析，导出纯函数；`kb-cli flow` 从 spawnSync 透传改**直接 import**；全仓文档/SKILL.md 调用示例统一为 `kb-cli flow …`，不再出现 `node cli/domain/kb-flow.mjs` 直调。

## ① 组件与职责

| 组件 | 改动 |
| --- | --- |
| `kb-cli chains`（新动词） | 吐路由目录：链谱模板 + 成员职责/信号摘要 + L0 判据 + **活跃实例清单**；`--text "<意图>"` 附 resolve 命中建议（AI 可覆盖，守留白）；`--json` 程序读；`--status` 只吐活跃实例态（hook 注入用） |
| `kb-cli flow`（收编 + 多实例） | `kb-flow.mjs` 降为内部 reducer 库（去独立入口，kb-cli 直接 import 替代 spawnSync 透传）；动词升级多实例：`start --chain <id> --as <名>`；`next / amend / abort --on <名>`；`list` 跨会话列全部实例（▸ 标本会话）；会话内仅一个实例时 `--on` 可省 |
| `kb-cli chain add/edit/rm`（新动词族） | 配置阶段收口：写 topology.yaml → 自动 validate → 自动 render 一步到位，AI/人不手搓 YAML |
| sync 标记（新） | CLI 每次被调用（chains/resolve/flow/chain\*）顺手写 `<tmpdir>/kb-flow/<会话键>.sync`（时间戳），给 hook 的**确定性** KB 同步信号 |
| kb-debt hook（改） | KB 同步检测从扫 transcript 改为**读 sync 标记**（根治字面量误归零）；L2「贴真状态」注入物 = `kb-cli chains --status` 输出；新增「实例挂着超 2 个 Stop 检查点未 pump」催办注入（阈值常量与债阈值同收 debt-core） |
| `kb-routing/SKILL.md`（瘦身） | 删成员清单表、常见组合速查；决策表保留但枚举项改为引用运行时目录；第一动作 = 宣告行 + `kb-cli chains`；判断性散文（再入/留白/宣告协议/编排归属）原样保留 |

## ② 状态文件布局

`<tmpdir>/kb-flow/<会话键>.json` → `<tmpdir>/kb-flow/<会话键>/<实例名>.json`；sync 标记同目录（`<会话键>.sync`）。24h 未动惰性淘汰保持不变——长周期链隔天有 pump 即存活。测试 seam：`KB_FLOW_DIR` 语义不变；`KB_FLOW_STATE`（单文件）随单文件布局一并退役，相关测试改用 `KB_FLOW_DIR`。

## ③ 数据流（一次典型触发）

skill 触发 → 打宣告行 → `kb-cli chains --text "<意图>"` → AI 拿目录 + 建议做决策（留白：可覆盖建议）→ 单跳直达成员 / 多跳 `flow start --chain <id> --as <名>` 逐跳 pump → 期间每次 CLI 调用刷新 sync 标记 → hook 在 Stop 检查点读标记归零债 → 债越阈或实例僵住 → 注入目录 + 状态 / 催办 → AI 再入 kb-routing。

## ④ 错误处理与降级

- **CLI 不可用 / topology 损坏**：skill 内写死降级路径——宣告「目录不可用，凭 frontmatter 直觉分发」，路由照走不阻塞业务（零依赖降级）。
- **hook 卸载**：L0 全功能，仅失去自动再同步与催办。
- **实例名冲突**：start 拒绝并列出现有实例；**多实例且 `--on` 缺省**：非零退出并列名。
- **sync 标记写失败**：静默忽略；hook 侧表现为不归零——宁可多提醒，不误归零。

## ⑤ 测试与对账

- `tests/cli.test.mjs`：chains 动词 fixture（目录内容 / `--text` 命中 / `--json` 结构 / `--status`）。
- `tests/flow.test.mjs`：多实例——并行两实例互不干扰、`--on` 寻址、缺省报错、惰性淘汰；入口改走 `kb-cli flow`（或库函数直调），并加一条全仓扫描：无残留 `node cli/domain/kb-flow.mjs` 直调引用。
- 配置动词 round-trip：add → validate 过 → render diff 非空 → rm 还原。
- hook 侧：debt-core 读 sync 标记的确定性归零用例，替换原 transcript 探针用例。
- **对账调整**：`kb-check-topology.mjs` 中 topology ↔ SKILL.md 成员表对账在瘦身后**删除**（表没了无账可对）；保留 topology ↔ README 速查表对账。

## ⑥ 范围外（明确不做）

业务节点建模；成员 skills 收编（随 L2 一并搁置）；UserPromptSubmit 自动 resolve（留缝：将来去 skill 化时把 hook 升级即可，CLI 不改）；Pi adapter 的 hook 深绑（本期只做 Claude 侧，`core/kb-debt-core.mjs` 保持纯函数不动）。
