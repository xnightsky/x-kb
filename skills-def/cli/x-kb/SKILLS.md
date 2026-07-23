---
name: x-kb
description: >-
  Use when an injected `<x-kb ... kind="menu">` context appears, or when a knowledge need surfaces while working in a repo wired for x-kb
  (where running `x-kb scenarios` lists scenarios): about to recall repo-internal knowledge /
  docs / design rationale, land a plan / TODO / roadmap entry, verify something
  against external sources (web, a library's API, a GitHub repo deep-read), do
  risk / confidence assessment, a stage summary / retrospective, a doc health
  check, or — as a task wraps up (before handoff or commit) — weigh whether this
  session exposed structural gaps worth evolving back into the topology itself
  (拓扑自进化; distinct from a stage summary, which accounts for content and never
  rewrites routing). Skip only if `x-kb scenarios` errors or the command is absent (do not gate on a repo-root `.kb-topology.yaml` file — the topology may live elsewhere).
---

# x-kb

仓库知识编排的**消费侧入口**。本文只做「触发 + 指路」——**真相源不在本文**,一切用法以 `x-kb skills get core` 现打印的内容为准(随 CLI 版本走,不在此重抄)。

## 上下文已有菜单

上下文出现 `<x-kb ... kind="menu">` 菜单时，已经证明当前仓库接入 x-kb：跳过重复自检；先完成宿主/仓库的强制启动规则读取，随后立即运行 `x-kb skills get core`；core 完成前不做任务相关仓库读取或猜测 x-kb 动词，再按 core 选择场景、运行 `x-kb scenario <id> --json` 并原样执行 `next_action`。菜单只表示候选已披露，不表示场景已消费。

## 先自检(没接 x-kb 就熄火)

先跑 `x-kb scenarios`:

- 列出场景菜单 → 本仓已接 x-kb,继续下一节。
- 报 `✗ 拓扑文件不存在 …` 或命令不存在 → 本仓**没接** x-kb → **别强用本 skill**,按常规方式干活。

> 判定只认 `x-kb scenarios` 的输出/退出码。**别** `ls .kb-topology.yaml` 判定——消费方的拓扑可能不在仓根（如 `.tmp/.x-kb/.kb-topology.yaml`）,根目录没有该文件**不代表**没接;`which x-kb` 找得到而根目录没 yaml 时更要以 `x-kb scenarios` 为准。

（本 skill 全局安装、在所有仓都可见,故必须靠这一步自我熄火。）

## 第一动作：调用宣告

消费任何 KB 成员时，第一动作先打一行 `**[kb-<成员>]** 信号 → 动作` 宣告（在读文件 / 取决策地图 / 跑检查之前；子代理·直调·无人值守同样适用）。格式、硬约束、再入与 L0 短路规则以 kb-routing 的「宣告机制」段为准，不在此重抄。

## 怎么用

跑 `x-kb skills get core`,按它说的做。它是「怎么用 x-kb」的权威正文:动词全集、路由消费模型、`[prompt · 披露]` 节点正文如何定位。维护 `.kb-topology.yaml` 另见 `x-kb skills get topology`。

**不要**在本文（或调用方 prompt 里）复制动词表、锚点路径或推导规则——一律以 `x-kb skills get core` 现打印的内容为准,避免二次漂移。
