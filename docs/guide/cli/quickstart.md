# 快速上手

`x-kb` 是 KB 族的**拓扑与链路 CLI**：从 `topology.yaml` 读取成员、链谱、L0 短路判据和路由场景，提供路由目录、拓扑校验、Mermaid 生成、多跳链路状态机等动词。脚本本身不调用 LLM，所有判断都是确定性的，适合人机协作与 CI 接入。（触发/场景匹配归 AI，CLI 不做确定性场景匹配——见拆掉确定性预路由的 L1 收敛。）

## 3 条最常用命令

这三条命令足够覆盖 80% 的日常排查：先看路由目录，再校验拓扑，最后按需重新生成 Mermaid。

```bash
# 1. 查看当前路由目录（链谱 / 成员 / L0 短路 / 活跃实例）
x-kb chains
```

输出片段：

```text
**[kb-routing]** 路由目录（topology.yaml 运行时投影）

## 活跃链路实例（0）
无

## 链谱模板（12）
tech-selection  技术选型  kb-recall → external-sources → comparison-matrix → kb-plan
...
```

```bash
# 2. 校验 topology.yaml 是否自洽
x-kb validate
# → ✓ topology.yaml 校验通过 (...)
```

```bash
# 3. 重新生成 Mermaid 生成物（拓扑 / 链谱）
x-kb render
# 产物写入 skills-def/kb-routing/references/generated-*.mmd.md，勿手改
```

## 一句话总结

日常操作三板斧：`x-kb chains` 看目录，`x-kb validate` 保健康，`x-kb render` 同步图；多跳链交给 `x-kb flow` 管状态；拓扑配置用 `x-kb chain add|edit|rm`；定期检查交给 `kb-scan-drift` / `kb-check-*` 独立脚本。
