# 安装 x-kb CLI

x-kb CLI 与宿主 adapter 分开安装。本页只负责让 `x-kb` 命令可用；CLI 就位后，再到 [`setup.md`](setup.md) 初始化目标仓拓扑并选择 Claude Code、Pi 或 CLI-only 接入方式。

## 方式一：npm 全局安装（推荐）

在 x-kb 仓库根目录执行：

```bash
npm install -g .
```

安装后可以从任意目录使用：

```bash
x-kb --help
```

全局安装会把 `x-kb` 注册到 npm 全局 bin 目录。若命令仍不可用，先确认该目录已加入 `PATH`。

## 方式二：pnpm 全局链接

在 x-kb 仓库根目录执行：

```bash
pnpm link --global
```

Windows 下 pnpm 的全局 bin 目录可能不在系统 `PATH` 中。若 `x-kb` 不可用，优先改用 `npm install -g .`，或把 pnpm 全局 bin 目录加入 `PATH`。

pnpm 偶尔会提示 `WARN @skill/kb has no binaries`；若 shim 已生成，这只是全局链接探测提示，最终以 `x-kb --help` 是否成功为准。

## 方式三：npx 临时调用

无需全局安装时，可以通过包的 `x-kb` bin 临时执行：

```bash
npx --package=@skill/kb x-kb validate
```

`package.json` 只声明 `x-kb` 这个 bin 名，因此 `npx --package=<包> <命令>` 中的命令必须写 `x-kb`。

在 x-kb 源仓内也可以直接使用 npm scripts：

```bash
pnpm run cli           # 等价于 node cli/kb-cli.mjs
pnpm run flow          # 等价于 node cli/kb-cli.mjs flow
pnpm run check         # 运行全套仓库检查
```

## 验证安装

先确认命令入口，再在已有 topology 的仓库验证数据：

```bash
x-kb --help
x-kb validate
x-kb chains
```

- `--help` 成功：CLI 已进入 `PATH`。
- `validate` 成功：当前仓的运行时 topology 可读取且结构有效。
- `chains` 成功：当前路由目录可以展开。

如果 `--help` 成功但 `validate` 报拓扑不存在，说明 CLI 安装正常，只是目标仓尚未接入；继续下一节即可。

## 下一步

进入 [`setup.md`](setup.md) 完成公共接入：

1. 创建运行时 `.kb-topology.yaml`。
2. 运行 `x-kb validate`。
3. 开启或关闭路由总闸。
4. 按 AI Coding 宿主选择原生 adapter 或 CLI-only 指南。

Claude Code 插件、Pi extension 的安装与升级都在各自宿主页维护，不在本页重复。

## 卸载

按安装方式选择对应命令：

```bash
npm uninstall -g @skill/kb

# 或
pnpm uninstall --global @skill/kb

# 清理 pnpm 全局链接
pnpm unlink --global @skill/kb
```

卸载 CLI 不会自动删除各目标仓的 `.kb-topology.yaml`、Claude Code 插件或 Pi extension；这些项目级状态按对应宿主页单独卸载。
