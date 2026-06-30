# KB 检索过程中的临时状态管理

## 核心问题

KB 检索流程执行过程中，是否需要产生临时文件/flag/缓存？如果需要：
- 存在哪里（内存 / 磁盘 / 虚拟文件系统）？
- 什么生命周期（session / task / TTL）？
- 会不会污染仓库（.gitignore / 自动清理）？
- 业界怎么处理这个问题？

## 业界方案分类

### 方案 1：纯内存，不落盘

**代表**：Pi session history、Claude Code file dedup cache

**机制**：
- 所有中间状态只存在于进程内存
- session 结束即消失，无残留
- Claude Code 的文件去重：同 session 内重复读同一文件同一范围时返回 stub 而非重读
- Pi 的 context compaction：摘要存在 session 历史中，不写磁盘

**优势**：零污染、零清理成本
**劣势**：进程崩溃丢失所有中间状态、跨 session 无法复用

### 方案 2：Session-scoped 虚拟文件

**代表**：pi-ephemeral-files 扩展

**机制**：
- 文件只存在于 session history 中，从不写入文件系统
- Agent 可以"创建"和"读取"这些虚拟文件
- session 结束后自动消失
- 用于：笔记、中间结果、结构化数据积累

**优势**：对 Agent 透明（像真文件一样操作）、零磁盘污染
**劣势**：受 context window 限制、不能跨 session

### 方案 3：Git-ignored 临时目录

**代表**：`tmp/`、`.ephemeral/`、`.scratch/` 约定

**机制**：
- 仓库根目录放一个 git-ignored 的临时目录
- Agent 把工作文件写在这里：计划草稿、测试日志、调研笔记
- 人类可以查看但不会进入版本控制
- 清理策略：手动 / session 结束时 / TTL 过期

**典型结构**：
```
.ephemeral/
├── research/      # 调研笔记
├── plans/         # 计划草稿
├── logs/          # 执行日志
├── cache/         # 检索缓存
└── .cleanup-after # TTL 标记文件
```

**优势**：可审计（人类能看到）、跨 step 持久、不污染 git
**劣势**：磁盘残留需要清理机制、可能被误提交

### 方案 4：进度文件（跨 session 桥接）

**代表**：Anthropic `claude-progress.txt`、OpenClaw pre-compaction flush

**机制**：
- Agent 在 session 结束前或 compaction 前，把当前状态写入一个固定文件
- 下一个 session 开始时读取该文件恢复上下文
- 文件是有意义的、可读的、可提交的（不是临时垃圾）

**Anthropic 做法**：
- `claude-progress.txt`：人类可读的进度日志
- `feature_list.json`：结构化的任务状态
- 每个 session 开始时读取这两个文件 + git log
- 这些文件**可以提交**——它们是有价值的状态记录

**OpenClaw 做法**：
- compaction 触发前，给 Agent 一个"静默 agentic turn"
- Agent 在这个 turn 里把重要状态写入 MEMORY.md
- 然后 history 才被压缩/丢弃
- MEMORY.md 跨 session 持久

**优势**：跨 session 连续性、可审计、有价值
**劣势**：不是"临时"的——是有意义的持久化

### 方案 5：TTL 缓存 + 自动清理

**代表**：Agentlang TTL cache、RAGCache、Redis session cache

**机制**：
- 检索结果缓存带 TTL（如 5 分钟 / 1 小时 / session 生命周期）
- 过期后自动清理
- 可以是内存缓存也可以是磁盘缓存
- 用于：避免重复检索、加速相似查询

**Agentlang 做法**：
- 每个 agent 有独立的 cache namespace
- TTL 可配置（默认 300s）
- 缓存 key = 查询 hash
- 过期后 lazy eviction（下次访问时清理）

**优势**：自动化、无需人工清理
**劣势**：TTL 设置不当可能返回过期结果

## 对 KB 检索流程的适用性分析

KB 检索过程中可能产生的临时状态：

| 临时状态 | 产生时机 | 生命周期 | 是否需要落盘 |
| --- | --- | --- | --- |
| 已读文件列表 | 每次召回后 | session | 否——内存即可 |
| manifest 解析结果 | 首次读取 manifest | session | 否——内存缓存 |
| 路径验证结果 | manifest 路径检查 | session | 否——内存即可 |
| 召回结果摘要 | 深度召回后 | session | 可选——用于 source tracking |
| 冲突检测结果 | 结构化校验后 | session | 可选——用于冲突日志 |
| 深度升级决策记录 | L1→L2 升级时 | session | 否——内存即可 |
| 级联触发链路 | 场景级联时 | session | 否——内存即可 |
| 边界上下文缓存 | 进入新模块时 | session | 可选——加速重复进入 |

## 是否需要临时文件？

**结论：大部分不需要落盘，少数可选。**

### 不需要落盘的（纯内存）

- 已读文件列表（去重用）
- manifest 解析缓存
- 路径验证结果
- 深度决策记录
- 级联触发链路

这些状态生命周期 = session，进程内存足够，不需要磁盘残留。

### 可选落盘的（有审计价值）

- **召回 source tracking**：记录"读了什么、为什么读"，用于效果验证和调试
- **冲突检测结果**：发现的冲突需要持久化，否则下次还会重复发现
- **边界上下文缓存**：如果同一 session 反复进出同一模块，缓存有价值

### 如果落盘，放哪里？

| 选项 | 优势 | 劣势 | 适用 |
| --- | --- | --- | --- |
| 内存（不落盘） | 零污染 | 崩溃丢失 | 大部分临时状态 |
| session history（虚拟文件） | 零磁盘污染、可回溯 | 吃 context | source tracking |
| `.kb-cache/`（git-ignored） | 可审计、跨 step 持久 | 需要清理机制 | 边界缓存、冲突日志 |
| 正式文档（提交） | 永久价值 | 不是临时的 | 冲突日志（如果有持久价值） |

## 清理机制

如果选择磁盘缓存（`.kb-cache/`），需要清理策略：

| 策略 | 机制 | 适用 |
| --- | --- | --- |
| Session 结束清理 | harness 在 session 结束时删除 | 纯临时状态 |
| TTL 过期 | 文件带时间戳，超过 N 小时自动删除 | 边界缓存 |
| 显式清理命令 | `pnpm run kb:clean-cache` | 手动维护 |
| 启动时清理 | 新 session 开始时清理上次残留 | 防止积累 |
| 大小上限 | 超过 N MB 时 LRU 淘汰 | 长期运行 |

## 污染风险评估

| 风险 | 场景 | 缓解 |
| --- | --- | --- |
| 误提交 | `.kb-cache/` 没加 .gitignore | 模板自动加 .gitignore |
| 磁盘膨胀 | 长期不清理 | TTL + 大小上限 |
| 过期缓存被读取 | 文件变了但缓存没更新 | 用 mtime 或 hash 校验 |
| 跨 session 污染 | 上次 session 的缓存影响本次判断 | 启动时清理或 session ID 隔离 |
| 并发冲突 | 多个 Agent 同时写同一缓存 | 文件锁或 session ID 命名空间 |

## 信源

| 来源 | 等级 |
| --- | --- |
| https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents | S1 |
| https://arize.com/blog/context-management-in-agent-harnesses/ | S1 |
| https://github.com/harms-haus/pi-ephemeral-files | S1 |
| https://elite-ai-assisted-coding.dev/p/keep-a-git-ignored-temp-folder-for-ephemeral-agent-notes | S2 |
| https://www.stanza.dev/concepts/openclaw-sessions-memory | S2 |
| https://deepwiki.com/agentlang-ai/agentlang/11.7-state-management-and-caching | S2 |
| https://skillsmp.com/skills/kabaka-spc-player-github-skills-ephemeral-files-skill-md | S2 |
| https://code.claude.com/docs/en/memory | S1 |

## 更新时间

- 2026-05-29（创建）
