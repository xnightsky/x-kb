# Pi 接入

Pi 是 x-kb 当前提供原生适配的宿主之一。它通过进程内 extension 事件投递 CLI 当前 core + 场景 bootstrap、累计路由债，并提供一组交互态命令。

## 能力与边界

| 能力 | Pi 适配状态 |
|---|---|
| 启动 bootstrap | 会话首次 `context` 注入一次；core 失败时 menu-only 降级 |
| 路由债检查 | 每次用户回应结束的 `agent_end` |
| 路由债提醒 | 达到阈值后，在下一次 `context` 注入 |
| flow 物理硬闸 | 当前不支持 |
| flow 停滞催办 | 当前不支持 |
| CLI 动词 | 直接运行 `x-kb flow list --mine` / `enable` / `disable` / `trace-on` / `trace-off` |

Pi adapter 不是 Claude Code 的进程外 hook。两者共享 bootstrap 正文渲染与路由债核心，但事件模型和能力边界不同。Pi 0.80.6 会自动发现用户级 `~/.agents/skills`；adapter 不依赖该 skill，而是直接从 CLI 取得 core。

## 前置条件

先完成公共 [`setup.md`](../setup.md)：

1. `x-kb --help` 可运行。
2. 目标仓已有运行时 `.kb-topology.yaml`。
3. `x-kb validate` 通过。
4. `x-kb enable` 已开启路由总闸。

还需要本机已安装 `pi` CLI。

## 安装项目级 extension

先记录 x-kb 源码位置，再进入目标仓。`-l` 表示项目级安装，配置写入目标仓 `.pi/settings.json`：

```bash
cd /path/to/x-kb
XKB=$(pwd)

cd /path/to/target-repo
pi install "$XKB/extension" -l
```

只有目标仓就是 x-kb 源仓时，才可使用 `pi install ./extension -l`。`.pi/settings.json` 是每台机的安装态，不应提交到仓库。

## 运行时行为

### context：首次 bootstrap 注入

每个 Pi 会话的首次 `context` 事件依次读取 `x-kb skills get core --json` 与 `x-kb scenarios --json`，把共享 bootstrap 注入给模型。完整路径下，模型直接运行 `x-kb scenario <id> --json` 并执行 `next_action`。闭包标记保证同一会话只尝试一次；新进程或恢复会话重新加载 extension 时会再次建立会话级上下文。

core 失败但场景可用时投递 menu-only 降级；总闸关闭、场景为空或 CLI 不可用时，adapter 静默继续，不中断会话。

### agent_end：路由债累计

`agent_end` 在一次用户回应的完整 agent loop 结束后触发一次。adapter 根据这一回应中的消息与 KB 同步标记更新路由债状态，并通过 `pi.appendEntry` 持久化，供 continue/resume 重建。

它不会使用更细粒度的 `turn_end`，避免一次回应中的多次工具往返反复触发。

### 下一次 context：提醒注入

当 `agent_end` 判定路由债达到阈值时，提醒先进入 pending；下一次 `context` 才把提醒作为 `<system-reminder>` 注入，注入一次后清除 pending。

Pi 当前没有 CC 的 `PreToolUse(Bash)` 物理硬闸，也没有 flow 停滞实例催办。需要推进或校验 flow 时，直接使用 `x-kb flow`、`x-kb attention` 与 `x-kb run-node`。

## CLI 动词

Pi 已移除 /kb-* slash 命令，开关与状态查询改用 CLI 动词直接调用，不经过模型往返：

| Pi CLI 动词 | 对应 CLI |
|---|---|
| `x-kb flow list --mine` | 本会话 KB 链路状态 |
| `x-kb enable` | 开启 KB 路由总闸（cli.enable:true） |
| `x-kb disable` | 关闭 KB 路由总闸（cli.enable:false） |
| `x-kb trace-on` | 开启召回 trace（每次召回追加 JSONL） |
| `x-kb trace-off` | 关闭召回 trace（回默认态） |

`pi -p` 等 headless 模式同样适用上述 CLI 动词。

## 验证

1. 在目标仓运行 `x-kb validate` 与 `x-kb enable`。
2. 启动一个新的交互 Pi 会话，运行 `x-kb flow list --mine`；无实例时应报告当前会话没有活跃 flow。
3. 运行 `x-kb disable` 后执行 `x-kb scenarios`，应无场景输出；再运行 `x-kb enable` 恢复。
4. 需要审计 bootstrap 注入时，运行 `x-kb trace-on` 后新开会话；首次 context 触发的 core/scenarios 召回应记为 `source=hook`、`event=context`。

## 升级

重跑项目级安装即可更新：

```bash
cd /path/to/target-repo
pi install "$XKB/extension" -l
```

如果旧行为残留，先按原安装路径卸载，再重新安装。

## 卸载

在目标仓执行，路径与安装时保持一致：

```bash
pi uninstall "$XKB/extension" -l
```

卸载 extension 不会删除 x-kb CLI 或运行时 `.kb-topology.yaml`。
