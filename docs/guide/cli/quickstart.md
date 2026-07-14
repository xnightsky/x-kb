# 快速上手

`x-kb` 是 KB 族的**拓扑与链路 CLI**：从 `.kb-topology.yaml` 读取成员节点、路由场景、machines（statechart 编排库）与人批闸门，提供路由目录、拓扑校验、Mermaid 生成、多跳链路状态机等动词。脚本本身**不调用 LLM**，所有判断都是确定性的，适合人机协作与 CI 接入。触发/意图判断/分支选路归 AI（`kb-routing/SKILLS.md` 决策表）——CLI 不做确定性场景匹配，只做「校验/展开/记状态」这些确定性的活。

首次接入请先完成 [`install.md`](install.md) 的 CLI 安装，再按 [`setup.md`](setup.md) 初始化运行时 topology，并选择 Claude Code、Pi 或 CLI-only 宿主指南。

不熟悉 `machines`/`states`/`route_to` 这些词？先看 [`concepts.md`](concepts.md) 建立心智模型，再回来跑命令会顺畅很多。

## 3 条最常用命令

这三条命令足够覆盖 80% 的日常排查：先看路由目录，再校验拓扑，最后按需重新生成 Mermaid。

```bash
# 1. 查看当前路由目录（machines 线性视图 / 成员 / L0 短路 / 活跃实例）
x-kb chains
```

真实输出（对生产 `.kb-topology.base.yaml`）：

```text
**[kb-routing]** 路由目录（.kb-topology.yaml 运行时投影）
## 活跃链路实例（0）
无
## 链谱模板（12）
tech-selection  技术选型  kb-recall → external-sources → comparison-matrix → kb-plan
library-development  库开发  kb-recall → kb-ext-deepwiki → kb-ext-context7 → business-implement
spike  Spike  kb-websearch → kb-plan
...
recall-external-plan  recall → 外部源 → plan  kb-recall → external-sources → kb-plan
## 节点（9）
kb-recall  —  信号: —
...
## L0 短路（6）
mechanical  机械操作
...
```

```bash
# 2. 校验拓扑文件是否自洽
x-kb validate
# → ✓ 拓扑文件校验通过 (D:\workspace\project\x-kb\.kb-topology.base.yaml)
```

## 端到端 worked example：跑通一条链

拿 `recall-external-plan`（recall → 外部源 → plan，3 跳）走一遍从启动到完成的全过程。

```bash
x-kb flow start --chain recall-external-plan --as demo
```

```text
**[kb-flow]** 链路启动 · 3 跳（实例：demo）
┌─ kb-flow ───────────────────────────
│ → kb-recall        DISPATCH  (1/3)
│   external-sources pending
│   kb-plan          pending
└────────────────────────────────────
下一步：调起 kb-recall；出结论后运行
  x-kb flow next --on demo --result "<一句话>"
```

调起首跳（`kb-recall`）拿到结论后，推进：

```bash
x-kb flow next --on demo --result "已召回内部规则"
```

```text
**[kb-flow]** 流转 · kb-recall 完成（实例：demo）
┌─ kb-flow ───────────────────────────
│ ✓ kb-recall        done   「已召回内部规则」
│ → external-sources DISPATCH  (2/3 · 因:已召回内部规则)
│   kb-plan          pending
└────────────────────────────────────
下一步：调起 external-sources；出结论后运行
  x-kb flow next --on demo --result "<一句话>"
```

再推进两次（`external-sources` → `kb-plan`），跑到末跳时链路自动收尾：

```bash
x-kb flow next --on demo --result "已查外部源"
x-kb flow next --on demo --result "完成"
```

```text
**[kb-flow]** 链路完成 · 3/3 跳（实例：demo）
┌─ kb-flow ───────────────────────────
│ ✓ kb-recall        done   「已召回内部规则」
│ ✓ external-sources done   「已查外部源」
│ ✓ kb-plan          done   「完成」
└────────────────────────────────────
```

状态文件在末跳完成后自动清除，`x-kb flow status --on demo` 此后会显示 `无活跃链路`。全部子命令（`start`/`next`/`amend`/`status`/`list`/`abort`/`--print`）细节见 [`commands.md`](commands.md) 的 `flow` 一节。

## 需要临时关闭 KB 路由？

`cli.enable` 是总闸，`false` 时召回/菜单面（`attention`/`scenarios`/`scenario`）全静默，但校验/渲染/flow/配置动词照常可用：

```bash
x-kb disable   # → ✓ KB 路由已禁用（cli.enable: false）→ <路径>
x-kb enable    # → ✓ KB 路由已启用（cli.enable: true）→ <路径>
```

Claude Code 项目级插件当前未随包提供 `/kb-off` / `/kb-on`，请直接运行 CLI；Pi 交互态提供对应 slash 命令。完整语义见 [`concepts.md`](concepts.md)、[`commands.md`](commands.md) 的 `enable`/`disable` 一节，以及 [`setup.md`](setup.md) 的宿主导航。

## 一句话总结

日常操作两板斧：`x-kb chains` 看目录，`x-kb validate` 保健康；多跳链交给 `x-kb flow` 管状态；拓扑配置用 `x-kb chain add|edit|rm` / `x-kb node add|edit|rm`；需要临时熄火用 `x-kb enable` / `x-kb disable`；定期检查交给 `kb-scan-drift` / `kb-check-*` 独立脚本（见 [`standalone.md`](standalone.md)）。
