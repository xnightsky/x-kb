# 架构规范（常青）

本目录放 kb 模块的**常青架构规范**——描述系统**当前如何构建**的活文档:职责边界、`.kb-topology.yaml` schema、编排模型等。文件名**不带日期前缀**,因为它们随代码演进就地更新,是持续对账的真相源。

## 与 `docs/design/` 的分工

| 目录 | 性质 | 命名 | 何时读 |
| --- | --- | --- | --- |
| `architecture/`（本目录） | 常青规范:当前结构的真相源 | 无日期前缀 | 想知道「现在是怎么设计的」 |
| `design/` | 定点决策记录:某时刻的方案/权衡/取舍 | `YYYY-MM-DD-` 前缀 | 想知道「当初为什么这么定」 |

一条设计决策在 `design/` 里定稿、落地、达到末态后,若它定义的是**当前活结构**,就把该维度收编进本目录的常青规范;`design/` 原文留作历史血缘。

## 内容

| 路径 | 内容 |
| --- | --- |
| [`skill-ai-cli-topology-boundary.md`](skill-ai-cli-topology-boundary.md) | Skill / AI / CLI / Topology 四层职责边界:Skill 能力包、AI/调用方选择者、CLI 确定性执行器、topology 外侧配置数据;opaque-id 防火墙真相源 |
| [`topology-schema.md`](topology-schema.md) | `.kb-topology.yaml` 权威 schema:`skills` 配置层 / `cli.nodes` 节点层两层分家、`kind` 载入轴、`args` 参数袋、派生函数、继承合并、迁移映射 |
| [`injection-contract.md`](injection-contract.md) | 投递层注入契约:注入三类(`menu`/`staleness`/`nudge`)+ flow-gate 闸、CC hooks / pi extension 两 adapter 各自事件表(pi 依 `@earendil-works/pi-coding-agent` types.d.ts 校准)、`context` 注入机制、两边共守的不变量(menu=会话开始一份·自包含·共享渲染) |
