# 代码分层（给维护者）

`cli/` 目录结构一句话：根目录是可执行入口，`lib/` 是共享内核+持久化，`domain/` 是领域逻辑，`render/` 是 Mermaid 渲染，`commands/` 是子命令 handler。

| 目录 | 代表文件 | 职责 |
| --- | --- | --- |
| `cli/` | `kb-cli.mjs`、`kb-doctor.mjs`、`kb-resolve.mjs`… | 可执行入口 |
| `cli/lib/` | `kb-manifest.mjs`、`kb-topology.mjs`、`skill-map.mjs`、`artifacts.mjs` | 共享解析、映射、写盘 |
| `cli/domain/` | `kb-topology-validate.mjs`、`kb-topology-resolve.mjs`、`kb-topology-flow.mjs`、`kb-flow.mjs` | 校验、匹配、链实例化、状态机 |
| `cli/render/` | `kb-topology-render.mjs` | topology.yaml → Mermaid |
| `cli/commands/` | `validate.mjs`、`render.mjs`、`kb-topology-chains.mjs`、`kb-topology-config.mjs` | 子命令 handler |

详细的完整目录树见仓库根 [`README.md`](../../README.md) 的「目录结构」一节。
