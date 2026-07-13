---
name: x-kb
description: >-
  Use when a knowledge need surfaces while working in a repo wired for x-kb
  (one that has a .kb-topology.yaml): about to recall repo-internal knowledge /
  docs / design rationale, land a plan / TODO / roadmap entry, verify something
  against external sources (web, a library's API, a GitHub repo deep-read), do
  risk / confidence assessment, a stage summary / retrospective, or a doc health
  check. Skip in repos that have no x-kb topology.
---

# x-kb

仓库知识编排的**消费侧入口**。本文只做「触发 + 指路」——**真相源不在本文**,一切用法以 `x-kb skills get core` 现打印的内容为准(随 CLI 版本走,不在此重抄)。

## 先自检(没接 x-kb 就熄火)

先跑 `x-kb scenarios`:

- 列出场景菜单 → 本仓已接 x-kb,继续下一节。
- 报 `✗ 拓扑文件不存在 …` 或命令不存在 → 本仓**没接** x-kb → **别强用本 skill**,按常规方式干活。

（本 skill 全局安装、在所有仓都可见,故必须靠这一步自我熄火。）

## 怎么用

跑 `x-kb skills get core`,按它说的做。它是「怎么用 kb-cli」的权威正文:动词全集、路由消费模型、`[prompt · 披露]` 节点正文如何定位。维护 `.kb-topology.yaml` 另见 `x-kb skills get topology`。

**不要**在本文（或调用方 prompt 里）复制动词表、锚点路径或推导规则——一律以 `x-kb skills get core` 现打印的内容为准,避免二次漂移。
