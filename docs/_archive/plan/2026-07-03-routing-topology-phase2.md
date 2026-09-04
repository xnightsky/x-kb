---
status: completed
---

# 路由拓扑 Phase 2：拓扑 CLI 动词化（validate / render / resolve + flow 链谱实例化）

> 规格来源：[`docs/research/routing-topology-dynamization.md`](../research/routing-topology-dynamization.md) §六.2/§六.3/§六.5。
> 承接 Phase 1：[`2026-07-03-routing-topology-phase1.md`](2026-07-03-routing-topology-phase1.md)（commit d637d3e）。

## CLI 选型

新增统一入口 **`helper/kb-cli.mjs`**（非升级 kb-flow 为总入口）：

| 理由 | 说明 |
| --- | --- |
| kb-flow 职责单一 | 链路状态机 reducer，不宜混入 validate/render |
| kb-resolve.mjs 已占用 | manifest 路径解析，与拓扑 resolve 不同域 |
| 委托模式 | `kb-cli flow …` 透传 kb-flow；`start --chain` 在 kb-flow 内读 topology |

## 交付物

| 项 | 路径 | 说明 |
| --- | --- | --- |
| 统一 CLI | `helper/kb-cli.mjs` | validate / render / resolve / flow |
| 扩展校验 | `helper/kb-topology-validate.mjs` | schema + 跳数上限 + 成员/hop + 闸门 |
| Mermaid 渲染 | `helper/kb-topology-render.mjs` | 三层拓扑 + 链谱生成物 |
| 场景 resolve | `helper/kb-topology-resolve.mjs` | 规则级联 + JSON/人类双模式 |
| flow 实例化 | `helper/kb-topology-flow.mjs` + `kb-flow.mjs` | `start --chain <id>` |
| 生成物 | `kb-routing/references/generated-*.mmd.md` | GENERATED 头，check sync |
| 测试 | `tests/cli.test.mjs` + `tests/flow.test.mjs` | 纳入 `pnpm run check` |

## Kill condition 核查

`topology.chains` 模板为**线性 hop 列表**，与 kb-flow `parseChain` 逗号链**兼容**——跳内条件分支/再入环由 ASCII 叙事保留在散文中，不写入 chains schema，未触发 Kill condition。

## 验收（DoD）

- [x] `pnpm run check` 全绿（含新增 CLI 测试）
- [x] render 后生成物 diff 为空校验有效（手改生成物一行，check 能报错，验证后还原）
- [x] resolve 对 13 场景信号词各给一条 fixture：命中链路与 `topology.scenarios` 一致
- [x] resolve 无命中输入输出「留白」而非任意成员
- [x] 本文档落 `docs/plans/`，DoD 勾选状态与实现一致

## 提交拆分

1. **commit 1**：validate + render + 第二真相源清理（check 链谱/L0/闸门改读 topology）
2. **commit 2**：resolve + flow 链谱实例化 + 本计划文档

## 后续（Phase 3+）

- per-repo `extends` 与闸门锁死合并语义
- 误路由 fixture → 规则修订提案环
- 宣告序列与声明拓扑 runtime 对账
