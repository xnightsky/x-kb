# kb 模块文档

本目录收录**描述 kb 模块自身**的文档——设计调研、改版计划、验证协议、行为测试。目的是让整个 `skills-def/kb/` 自包含,将来可独立标准化、整体抽离。

> **与项目级 `docs/` 的区别**:默认路径 `${plans}` / `${research}` / `${guides}` / `${roadmap}` 指向**项目运行时**知识目录——kb-plan 往 `docs/plans/` 写项目计划、kb-recall 从 `docs/research/` 读项目状态。那些是 kb skill **作用于**的对象,不在本目录。本目录只放**关于 kb 模块自身**的文档,两者不要混淆。

## 内容

| 路径 | 内容 |
| --- | --- |
| [`architecture/`](architecture/README.md) | **常青架构规范**(无日期前缀):职责边界、topology schema 等「当前如何构建」的活规范;与 `design/` 的定点决策记录分家 |
| [`research/`](research/README.md) | kb 体系多维设计调研、路由/拓扑/历史 manifest 设计与落地建议 |
| [`research/recall/`](research/recall/README.md) | 召回时机与注意力研究索引：连接研究、宿主注入契约、标定与案例 |
| [`design/2026-05-29-kb-skill-v2.md`](design/2026-05-29-kb-skill-v2.md) | v2 改版方案:子模式 / 深度协议 / 级联 / 路径变量化(status: completed) |
| [`design/2026-06-09-kb-gc-compaction-circuit.md`](design/2026-06-09-kb-gc-compaction-circuit.md) | 后置可达性 GC 压缩电路:垃圾回收时算可达性、无损降级(status: active) |
| [`design/2026-06-09-recall-eval-migration.md`](design/2026-06-09-recall-eval-migration.md) | 行为测试迁移到 recall-eval 具名决策裁决:31 fixture→6 `.recall/` 队列、旧 harness 退役、decision 接入(status: active，**取代原 behavior-test.md**) |
| [`design/2026-06-23-n1-doc-code-reconciliation.md`](design/2026-06-23-n1-doc-code-reconciliation.md) | N1 文档↔代码账实对账:给"主结构/架构文档与代码现实倒挂"接语义传感(拓 deep-check 清单第2项 + kb-curate 对账指针 + 噪点学 N1 毕业);零新脚本、守 06-10 ADR(status: active) |
| [`design/2026-07-04-routing-cli-runtime-skill-shell.md`](design/2026-07-04-routing-cli-runtime-skill-shell.md) | 路由 CLI 运行时化的上一阶段方案:skill 薄壳化 + flow 具名多实例 + 配置动词族 + hook 经 sync 标记深绑(status: completed;其中“第一动作跑 CLI”口径已被 2026-07-08 边界取代) |
| [`architecture/skill-ai-cli-topology-boundary.md`](architecture/skill-ai-cli-topology-boundary.md) | Skill / AI / CLI / Topology 职责边界:Skill 能力包、AI/调用方选择者、CLI 执行器、topology 外侧配置(常青规范) |
| [`subagent-replay-protocol.md`](subagent-replay-protocol.md) | 隔离子代理回放验证协议;被 `kb-recall/SKILL.md` 的 Verification Protocol 引用 |
| [`effort-and-depth-layers.md`](effort-and-depth-layers.md) | 两层努力档位:Claude Code `/effort`(harness 硬参数) × kb 调用深度(skill 软约束),及对当下能力的影响 |
| [`guide/cli/install.md`](guide/cli/install.md) | [安装与全局注册](guide/cli/install.md) |
| [`guide/cli/quickstart.md`](guide/cli/quickstart.md) | [3 条最常用命令](guide/cli/quickstart.md) |
| [`guide/cli/commands.md`](guide/cli/commands.md) | [全子命令详解](guide/cli/commands.md) |
| [`guide/cli/standalone.md`](guide/cli/standalone.md) | [独立脚本(B类)](guide/cli/standalone.md) |
| [`guide/cli/internals.md`](guide/cli/internals.md) | [代码分层(给维护者)](guide/cli/internals.md) |
| [`guide/cli/extension-dev.md`](guide/cli/extension-dev.md) | [extension 开发与迭代(给维护者):marketplace 全局注册表坑、`--refresh` 强刷 / `--dev` 会话加载 loop](guide/cli/extension-dev.md) |
| [`guide/cli/read-anchor-gate.md`](guide/cli/read-anchor-gate.md) | [read-anchor-gate 启用指南(给消费仓维护者):readanchor/readGate 概念、off/shadow/emit 三态、开启与回退、决策清单](guide/cli/read-anchor-gate.md) |

## 历史血缘

kb 体系的最早形态是 `repo-decision-recall` skill。其计划记录 `2026-05-15-docs-progressive-decision-recall.md` 经判定无独立价值,2026-06-10 物理删除(git 留痕)。集成测试 `integration-tests/repo/decision-recall.test.ts` 用 `mkdtemp` 合成临时夹具自带同名文件,**不依赖**该真实文件,删除不影响测试。
