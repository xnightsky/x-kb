---
status: completed
---

# 路由拓扑 Phase 1：topology.yaml 数据化 + doctor 对账

> 规格来源：[`docs/research/routing-topology-dynamization.md`](../research/routing-topology-dynamization.md) §六 分期第 1 步。
> 范围：零行为变化——只新增编排层数据真相源 + 单向对账，不改 SKILL.md 路由行为、不动 kb-flow、不做 CLI resolve/render。

## 交付物

| 项 | 路径 | 说明 |
| --- | --- | --- |
| 编排真相源 | `topology.yaml` | 9 成员 + 边/handoff + 12 链谱 + L0 判据 + 13 场景 + 人批闸门 |
| 解析入口 | `helper/kb-topology.mjs` | 唯一 loader + schema 校验 |
| 对账检查 | `helper/kb-check-topology.mjs` | topology ↔ kb-routing/README/链谱附录 |
| doctor 接入 | `helper/kb-doctor.mjs` | fast 档委托 `topology` 检查 |
| 确定性测试 | `tests/topology.test.mjs` | schema / 对账 / 缺失畸形回退 |
| 聚合 check | `package.json` | `test:topology` 接入 `pnpm run check` |

## Kill condition 核查

开工前比对 `kb-routing/SKILL.md` 决策表与 `README.md` 13 场景速查表：**未发现同信号指向不同成员的矛盾**，未触发 Kill condition。

## 验收（DoD）

- [x] `pnpm run check` 全绿（含新增 `test:topology`）
- [x] 人为删 topology 成员 / SKILL 加假成员——`tests/topology.test.mjs` 与 `kb-check-topology.mjs` 均可报错（单元测试覆盖，未留脏改动）
- [x] `topology.yaml` 含 schema 注释头（顶层 key 语义 + 「枚举性 only」声明）
- [x] 本文档落 `docs/plans/`，TODO/归档链接过 `check:consistency`

## 后续（Phase 2+，本阶段不做）

- CLI `resolve` / `validate` / `render` / flow 从 topology 实例化
- per-repo `extends` 与闸门锁死合并语义
- 误路由 fixture → 规则修订提案环
