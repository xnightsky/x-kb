# 安装与全局注册

## 方式一：npm 全局安装（推荐）

```bash
# 在 x-kb 仓库根目录执行
npm install -g .

# 安装后即可从任意目录使用
x-kb --help
```

全局安装后 `x-kb` 命令注册到系统 PATH（npm 全局 bin 目录通常已在 PATH 中），所有子命令可用。

## 方式二：pnpm 全局链接

```bash
# 在 x-kb 仓库根目录执行
pnpm link --global
```

> ⚠️ **Windows 用户注意**：pnpm 的全局 bin 目录（`$(pnpm bin -g)/global/<id>/node_modules/.bin`）**可能不在系统 PATH 中**。
> 若 `x-kb` 命令不可用，请换用方式一（`npm install -g .`），或将 pnpm 全局 bin 目录手动加入 PATH。
> pnpm 有时会提示 `WARN @skill/kb has no binaries`，这是一个误报——实际 shim 文件已生成，问题仅仅是 PATH 未包含该目录。

## 方式三：npx 临时调用（无需安装）

```bash
# 在 x-kb 仓库内直接通过 pnpm scripts 调用
npx --package=@skill/kb kb validate
```

x-kb 仓库本身也提供了 npm scripts 快捷方式：

```bash
pnpm run cli           # 等价于 node cli/kb-cli.mjs
pnpm run flow          # 等价于 node cli/kb-cli.mjs flow
pnpm run check         # 运行全套校验
```

## 验证安装

执行以下任一命令确认安装成功：

```bash
x-kb validate        # ✓ 拓扑文件校验通过 (...)
x-kb chains          # 打印路由目录
```

## 卸载

```bash
npm uninstall -g @skill/kb
# 或
pnpm uninstall --global @skill/kb
# 或清理 pnpm 链接
pnpm unlink --global @skill/kb
```
