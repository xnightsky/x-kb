# x-kb-version

`x-kb` 的 **version 外部子命令插件**——报告插件版本、`apiVersion` 与运行环境（Node / 平台 / 架构）。它是 Git 式外部子命令分发的参考实现：独立进程、零依赖、不触碰 topology。真实插件（如未来的 `x-kb-graph`）沿用同一骨架。

## 装（开发态）

```bash
cd plugins/x-kb-version
npm link            # 把 x-kb-version 挂到 PATH
```

## 跑

```bash
x-kb version                        # 文本：版本 + node/平台/架构
x-kb version --json                 # {"plugin":"x-kb-version","version":"0.1.0","apiVersion":1,"node":"…","platform":"…","arch":"…"}
x-kb-version --json                 # 直接调，行为与经 x-kb 完全一致（git 剥名的等价性）
x-kb version --x-kb-plugin-manifest # {"name":"version","version":"0.1.0","apiVersion":1,"capabilities":["version:report"]}
```

## 它演示的契约

| 契约点 | 表现 |
|---|---|
| **内置优先** | `version` 非内置动词，才轮到本插件；同名内置永远压过插件 |
| **argv git 剥名** | `x-kb version --json` → 插件收到 `["--json"]`（不含 `version`）；与 `x-kb-version --json` 一致 |
| **退出码/信号保真** | 插件退出码原样成为 `x-kb` 的退出码；被信号打死则宿主同信号自杀 |
| **崩溃隔离** | 独立进程；插件崩溃不拖垮 `x-kb`（宿主不 import 插件代码） |
| **版本单一真相源** | 版本号取自本包 `package.json`，不硬编码 |
| **可选 manifest** | `--x-kb-plugin-manifest` 打印元数据；宿主 v1 不要求、不消费 |

契约与强制约束详见 `docs/design/2026-07-16-cli-external-subcommand-plugin.md`。
