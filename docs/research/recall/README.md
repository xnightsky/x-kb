---
type: index
title: 召回时机与注意力研究索引
description: 指向召回时机、注意力衰减、宿主注入契约、标定与案例的唯一真相源。
tags:
  - recall
  - attention
  - resync
status: active
timestamp: 2026-07-19T00:25:46Z
---
# 召回时机与注意力研究索引

本目录不再维护另一套“初次召回、遗忘、宿主载体、注入策略”平行正文。相关问题分别归入研究、架构和接入层，避免同一事实跨多篇漂移。

## 三层真相源

| 层 | 真相源 | 回答什么 |
| --- | --- | --- |
| 研究 | [召回时机、注意力衰减与再注入](../instruction-decay-reinjection.md) | 为什么会漏召回、什么构成知识决策点、前瞻召回与 armed 后再同步如何区分 |
| 架构 | [注入契约](../../architecture/injection-contract.md) | Claude Code、Pi、Kimi Code、Codex 分别能在哪个宿主检查点观察、注入或阻断，x-kb 当前实现到哪里 |
| 接入 | [CLI 宿主接入](../../guide/cli/setup.md) | 当前用户如何在不同宿主安装或启用 x-kb |

模型与宿主不能混为一层：adapter 适配的是宿主事件、消息位置、状态和权限；同一宿主换模型时，需要重新标定提醒文案、线索显式度、阈值和采用率，而不是复制一套 adapter。

## 实验与证据

| 文档 | 作用 |
| --- | --- |
| [召回时机与策略配置标定](calibration.md) | 区分宿主 raw event、确定性派生与概率语义分类，研究 silent/L1/L2/resync、预算冷却与跨宿主实验 |
| [Kimi scenario 从未触发](../../report/2026-07-18-kimi-scenario-never-triggered.md) | 零调用自然样本；只定位断链区间，不唯一归因 |

## 相关既有研究

- [Hook 再同步债机制调研](../routing-hook-resync.md)：volume-based staleness、L1/L2 与换杠杆。
- [再同步实现设计](../../design/2026-06-16-kb-routing-hook-resync-injection.md)：arm、debt、cooldown、reset/re-arm。
- [标定框架设计](../../design/2026-07-10-resync-behavior-replay-calibration.md)：阈值、权重和行为重放。

## 阅读顺序

1. 先读注意力研究，确定正在讨论的是首次召回前还是 armed 后；
2. 再读注入契约，选择宿主实际可用的载体；
3. 需要落地时进入对应接入指南；
4. 需要下结论时使用标定文档，不以单次 CLI 调用率代替召回效果。
