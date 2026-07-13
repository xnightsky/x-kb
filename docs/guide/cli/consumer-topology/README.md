# 消费方拓扑配置心得（consumer cookbook）

面向**接入仓**（把 x-kb 当共享包引用的宿主）的配置心得：你已经按 [`../setup.md`](../setup.md) 接好 x-kb，现在要给自己这台机写一份**运行时 `.kb-topology.yaml`**，把领域知识织进 base 的编排层。

这不是「怎么用 CLI」（那看 [`../commands.md`](../commands.md)），也不是「数据模型是什么」（那看 [`../concepts.md`](../concepts.md)）。这里只讲一件事：**作为消费方，增量该怎么写、为什么这么写、哪些坑别踩。**

## 一句话心智模型

> 你的 `.kb-topology.yaml` 是一份 `extends: base` 的**纯增量**。base 已经给了 9 个节点、12 条链、13 个路由场景、人批闸门。你的活不是重造，而是**用领域措辞把 base 的能力接出来、把 base 留的抽象槽填实、把 base 没有的步骤织进去**——全靠手编一份加法式 YAML。

## 三件事，别多做

消费方增量只该做三件事（都是纯加法，[`do-and-dont.md`](do-and-dont.md) 讲透「为什么」）：

| # | 做什么 | 本质 |
| --- | --- | --- |
| a | **场景 alias**：用领域措辞起 `cli.scenarios` 入口，`route_to` 指向 base 既有节点或命名链 | 纯索引——把 base 藏起来的多跳链搬进场景菜单 |
| b | **填实抽象槽**：base flow 里的 `business-implement`/`business-fix`/`external-sources-cross`/`persist` 等空槽，在 `cli.nodes` 用同名 id + `kind:prompt` + 业务 `payload` 登记 | 把业务节点**插进**原有流程 |
| c | **自建 flow**：base 链没有的步骤（如「前置召回历史设计」）自建 `cli.flow.machines`，串起 base 元节点 + 填实的业务节点 + 自定义节点 | 织入 base 覆盖不到的编排 |

**别做的那件事**：不要为「一个 skill」造一个 `场景 → 节点 → "去用 skill X"` 的 1:1 转发节点。skill 靠自身 `description` 自召回，转发节点是纯多余指针。详见 [`do-and-dont.md`](do-and-dont.md)。

## 本册目录

| 文档 | 一句话 |
| --- | --- |
| [`config-model.md`](config-model.md) | 增量文件长什么样：`extends` 纯增量、`X_KB_DIR` 重定向、`${X_KB_HOME}` 插值、合并语义 |
| [`do-and-dont.md`](do-and-dont.md) | 设计原则：为什么不加转发节点、三种正确增量各解决什么 |
| [`mechanics-gotchas.md`](mechanics-gotchas.md) | 机制卡点：`payload` 不用 `path`、没有 `scenario add`、写动词为什么用不了、备份规则 |
| [`worked-example.md`](worked-example.md) | 通用范例：5 节点 + 3 flow + 5 场景 + 前置召回步，逐段拆解 |

## 三条操作红线

1. **只手编，不用写动词**。`x-kb node/chain add|edit|rm` 对**跨仓增量文件用不了**（校验不展开 extends、`node rm` 够不到 base），而且**根本没有 `scenario add`**——你最主要的增量（场景 alias）只能手编。见 [`mechanics-gotchas.md`](mechanics-gotchas.md)。
2. **改前快照 + 只读校验**。覆盖前手动 `cp .kb-topology.yaml .kb-topology.yaml.bak-$(date +%Y%m%d-%H%M%S)`，改完 `x-kb validate`（只读、会展开 extends 校验合并后的整体）。
3. **业务正文走 `payload` 内联**，别用 `path`——`path` 相对 x-kb 安装根解析，够不到你本地文件。见 [`mechanics-gotchas.md`](mechanics-gotchas.md)。
