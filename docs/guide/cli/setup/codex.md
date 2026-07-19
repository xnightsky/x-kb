# Codex 原生 hooks 接入

本页用于把 x-kb 的 Codex plugin 安装到本机用户级 Codex 环境。adapter 通过原生 `SessionStart`、`PreToolUse(Bash)` 和 `Stop` hooks 提供启动 bootstrap、标准 flow gate 与回合末路由债／停滞提醒。

> **安装影响范围**：Codex plugin 当前只有**用户级**安装语义，会影响该 `CODEX_HOME` 下的所有仓库和 worktree。`--scope project|user` 对 Codex 都不生效，安装器也不会把 scope 参数传给 Codex。运行安装命令前应先确认你接受这个范围。

## 激活条件（用户级安装 ≠ 处处生效）

plugin 虽然装在用户级，但 x-kb 的知识配置属于各仓。**只有当前 Git 仓维护着一份有效且已启用的仓内运行时 topology 时，三类 hooks 才会生效**；否则本次事件在读取任何 flow / 债务状态、写任何日志、启动 delegate 之前就静默退出，既不注入也不阻断。

每个 hook 事件独立判定，判定顺序为：解析输入 → 事件白名单与 `stop_hook_active` 短路 → 严格向上定位真实 `.git` → 选定仓内运行时 topology → 无副作用探针校验。

| 情形 | 结果 |
|---|---|
| 仓内 `.kb-topology.yaml` 有效且 `cli.enable` 未关闭 | **生效**：既有 bootstrap / gate / Stop 行为不变 |
| 只有 `.kb-topology.example.yaml` | 静默。模板不是「本仓已接入」的证据 |
| `.kb-topology.yaml` 缺失或畸形 | 静默 |
| `cli.enable: false` | 静默 |
| 当前目录不在任何 Git 仓内 | 静默 |
| `X_KB_DIR` 指向**当前仓之外** | 静默；不会退回用仓根 topology 顶替 |
| 仓根 topology 是逃逸到仓外的 symlink / junction | 静默 |

要点：

- Codex 若使用 `X_KB_DIR`，该路径必须位于**当前仓内**（相对路径按仓根解析）。其 `.kb-topology.yaml` 存在时优先于仓根；不存在时回退仓根 runtime。
- 授权成功后，delegate 与其召回的 CLI 被钉死到该 topology 所在目录并强制严格运行时解析，因此**不会**在中途竞态回退到 example。
- **普通 `x-kb` CLI 与其他宿主不受影响**：手工调用仍保留既有 `.kb-topology.example.yaml` fallback，本硬闸只作用于 Codex hooks 的激活判定。

## 前置条件

1. 已完成公共 [`setup.md`](../setup.md)，目标仓的 `x-kb validate` 通过且总闸已开启。
2. `codex --version` 可运行。
3. 能从 x-kb 源码根运行 `bin/setup-extension.mjs`。
4. **命令行上的 `x-kb` 与本 plugin 同代**——即该 CLI 已包含激活探针。plugin 与 CLI 是两条独立分发链：hook 会调用 `x-kb` 完成激活握手，旧版 CLI 不认识该私有动词而无副作用失败，于是 plugin 在**所有**仓库都保持静默。装完 plugin 却处处没反应时，先怀疑这一条。

安装器会创建／校验目标仓的运行时 topology，但不会替你信任 hooks，也不会修改目标仓的 Codex hooks 配置文件。

## 安装、信任与新线程验证

在 x-kb 源码根执行：

```bash
# 先预览：不调用 Codex，不写文件
node bin/setup-extension.mjs <目标仓> --host codex --dry-run

# 安装用户级 plugin，并为目标仓创建／校验 topology
node bin/setup-extension.mjs <目标仓> --host codex
```

安装器会在首个 Codex 写操作前明确打印“用户级安装”和“需要 `/hooks` 信任”两条提示。完整链路如下：

```text
setup-extension
  └─ codex marketplace add → codex plugin add（用户级）
       └─ 启动 Codex → /hooks 审查并信任
            └─ 新开线程
                 ├─ SessionStart：注入 core + 候选场景
                 ├─ PreToolUse(Bash)：检查标准 flow next
                 └─ Stop：必要时触发一次有界 continuation
```

安装完成后必须依次做：

1. 启动 Codex，运行 `/hooks`。
2. 审查 `kb` plugin 注册的三类 hooks：
   - `SessionStart`
   - `PreToolUse`，matcher 为 `Bash`
   - `Stop`
3. 明确信任这些 hooks。安装器不会、也不应替你完成信任。
4. **新开线程**。已启动线程不会自动获得刚安装或刚变更的 hooks。
5. 在新线程中确认 `SessionStart` bootstrap 到达模型；若 topology 没有可见场景，先在目标仓运行 `x-kb validate`、`x-kb enable` 和 `x-kb scenarios` 排查。

## 验证 flow gate 与 Stop

### PreToolUse gate

在目标仓选择一条包含 `gate:true`、`enforce:hook` 节点的 topology flow，用不与现有实例冲突的名字启动：

```bash
x-kb flow start --chain <含-hook-gate的链> --as <测试实例> --print
```

推进到未通过的 gate 后，直接执行 dispatch 给出的标准命令：

```bash
x-kb flow next --on <测试实例> --result "<本跳结论>" --print
```

预期 `PreToolUse(Bash)` 阻止推进，并要求先执行 dispatch 指定的 `x-kb run-node <node> --on <测试实例>`。gate 通过后再次运行同一条 `flow next`，应能继续。不要在生产中的活动 flow 上做此测试；结束后按需运行 `x-kb flow abort --on <测试实例>`。

### Stop continuation

Codex adapter 在 `Stop` 时固定启用路由债与 flow 停滞检查。命中提醒时，它把既有 `additionalContext` 转为一次 `{decision:"block", reason}` continuation；continuation 触发的下一次 `Stop` 带 `stop_hook_active:true`，wrapper 会留白，避免无限循环。

债务状态默认按原始 Codex session 隔离在：

```text
<系统临时目录>/kb-debt/codex/<session>.json
```

可用 `KB_DEBT_DIR` 改目录，或用 `KB_DEBT_STATE` 指定单文件。Codex 的注入日志固定与状态文件同目录，默认是 `<系统临时目录>/kb-debt/codex/inject.log`；`KB_DEBT_DEBUG` 另把每个检查点决策写到 stderr。

## flow 桶隔离

x-kb CLI 选择 flow 桶的顺序是 `KB_FLOW_SESSION` → `CLAUDE_CODE_SESSION_ID` → `default`。Codex 把 session id 交给 hook stdin，但没有把同一个值稳定注入模型 shell；因此 adapter 不拿 Codex session id 另造 flow 桶，而是与模型运行的普通 CLI 使用同一选择链。

未显式设置时，多个 Codex 会话甚至不同仓库会共享 `<系统临时目录>/kb-flow/default/`。这能保证 gate 读取模型实际写入的状态，但共享 sync marker、实例和停滞提醒可能相互影响。需要隔离时，用唯一且稳定的 bucket 启动整个 Codex 进程：

```bash
KB_FLOW_SESSION=<唯一-bucket> codex
```

PowerShell：

```powershell
$env:KB_FLOW_SESSION = '<唯一-bucket>'
codex
```

同一会话内不要更换 bucket，否则模型 CLI 与 hook 会看到不同状态。债务状态仍按原始 Codex session 隔离，不受 flow bucket 名影响。

## 刷新、worktree 与卸载

修改了 extension 源或需要强制重建 plugin cache 时：

```bash
node bin/setup-extension.mjs <目标仓> --host codex --refresh
```

`--refresh` 会先 `codex plugin remove kb@x-kb`，成功后再 `plugin add`。刷新后重新运行 `/hooks` 审查变更并信任，然后新开线程。

Codex plugin 是用户级的；同一 repo 家族无需为每个 worktree 重复安装。若还要给每个 worktree 分别创建／校验 topology，可从主 checkout 运行：

```bash
node bin/setup-extension.mjs <主-checkout> --host codex --broadcast
```

安装器只在主 checkout 语义区执行一次 Codex add，同时保留每个 worktree 的 topology／validate 步骤。

卸载：

```bash
node bin/setup-extension.mjs <目标仓> --host codex --uninstall
```

卸载只移除用户级 `kb@x-kb` plugin，不删除目标仓 topology。已加载的 hooks 要到新开线程或重新加载 Codex 后才消失。

## 故障排查

### 安装器显示未发现 Codex

运行 `codex --version` 并确认 Codex 可执行文件在启动安装器的 `PATH` 中。`--host codex` 只调用本机 Codex CLI，不下载或安装 Codex。

### plugin cache 仍是旧内容

若 `codex plugin marketplace list` 显示 `x-kb` 已指向当前正确的 x-kb 源，但安装的 bytes 仍是旧版本，先用 `--dry-run` 核对计划，再运行 `--refresh`。它只在**同一个 marketplace 源**上执行 `plugin remove` → `plugin add`，用于强刷 cache，不会更改 marketplace 路径。

维护 worktree 版本时不要污染真实 home，使用 [`extension-dev.md`](../extension-dev.md) 的隔离 `CODEX_HOME` 流程。

### marketplace `x-kb` 指向旧源

`--refresh` 不能修复旧 marketplace 路径。下面每条命令都会修改用户级 Codex 状态；确认影响范围后，在当前 Codex home 中先清掉旧 plugin 与旧 marketplace：

```bash
# plugin 若已安装则先卸载；“已不存在”是良性成功
codex plugin remove kb@x-kb
codex plugin marketplace remove x-kb
```

然后切到**正确的 x-kb 源码根**，让安装器重新注册 marketplace 并安装 plugin：

```bash
node bin/setup-extension.mjs <目标仓> --host codex
```

安装成功后重新启动 Codex，在 `/hooks` 审查并信任三类 `kb` hooks，再新开线程验证 `SessionStart`。不要把同源 cache 旧与 marketplace 路径旧混为一类。

### `/hooks` 看不到或 hooks 没执行

确认 `codex plugin list` 能看到 `kb@x-kb`；然后运行 `/hooks`，逐项审查并信任。安装、刷新、信任后都要新开线程。不要把“plugin 已安装”等同于“hooks 已信任并加载”。

### refresh 或 uninstall 失败

`plugin remove` 对“已经不存在”会成功；其他非零退出被安装器视为真实故障，不会继续 add，也不会误报成功。保留 stderr 后先修复 Codex plugin 状态，再重跑原命令。

### `CODEX_HOME` 不存在

普通安装使用当前 Codex home。只有 `--dev --host codex` 的隔离联调要求你预先创建单独的 `CODEX_HOME`；安装器只打印命令，不复制真实 `auth.json`。详见 [`extension-dev.md`](../extension-dev.md)。

### 所有仓都没反应（而不是某一个仓）

多半是命令行上的 `x-kb` 版本落后于 plugin：激活握手用的是一个私有动词，旧 CLI 不认识它就无副作用失败，硬闸随之在每个仓都判静默。这是 fail-closed 的预期方向，不是故障，但需要你把 CLI 升到与 plugin 同代。

区分「CLI 太旧」和「本仓没接入」：换到一个**确定已接入**的仓再开新线程；若那里也毫无反应，问题在 CLI 版本而不在 topology。升级后重新开线程即可，不需要重装或重新 `/hooks`。

### hooks 已信任，但某个仓完全没反应

先按「[激活条件](#激活条件用户级安装--处处生效)」自查——这多半是硬闸按预期静默，而不是故障。在该仓内依次确认：

```bash
git rev-parse --show-toplevel   # 必须在 Git 仓内
x-kb validate                   # 运行时 topology 必须有效
x-kb enable                     # cli.enable 必须为 true
```

若使用了 `X_KB_DIR`（含从 shell profile 继承来的全局值），确认它指向**当前仓内**的目录；指向别的仓时本仓不会被激活。

### gate 看到了别的会话实例

这是默认 `flow/default` 桶共享的表现。退出相关 Codex 会话，以不同 `KB_FLOW_SESSION` 值重新启动每个需要隔离的会话；不要只在某一条 shell 命令前临时设置。

## 最小验收清单

- [ ] 目标仓在 Git 仓内，且维护着**仓内**有效、已启用的运行时 topology（否则 hooks 按设计静默）。
- [ ] `x-kb validate` 通过，`x-kb scenarios` 与 topology 预期一致。
- [ ] 安装前看到了用户级范围与 `/hooks` 信任提示。
- [ ] `/hooks` 中三类 `kb` hooks 已逐项审查并信任。
- [ ] 新线程收到 `SessionStart` bootstrap。
- [ ] 未通过的标准 `flow next` 被 deny，gate 通过后可推进。
- [ ] Stop 提醒最多 continuation 一次。
- [ ] 需要并发隔离时，Codex 从唯一 `KB_FLOW_SESSION` 启动。
