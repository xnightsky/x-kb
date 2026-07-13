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
npx --package=@skill/kb x-kb validate
```

> `package.json` 的 `bin` 字段只声明了一个命令名 `x-kb`（`{"x-kb": "cli/kb-cli.mjs"}`），`npx --package=<包> <命令>` 里的 `<命令>` 必须与 bin 名一致。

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

## extension 安装（Claude 插件 + Pi 扩展 · 仅项目级）

extension 是自包含可抽离单元（core + Claude 插件 + Pi 扩展），与 CLI 分开安装，只支持项目级、每台机各自执行（幂等）。因 `.claude` 的 settings 均被 `.gitignore` 忽略，安装态不入库。

### Claude Code 插件

一个**真陷阱**先讲清：`--scope project` 绑定你**运行命令时所在的目录**（配置写进该仓 `.claude/settings.json`，gitignored），所以装到某仓必须先 `cd` 进去——但 cd 走之后 `./extension` 就不再指向 x-kb 了。稳妥做法是先把 x-kb 位置钉进 shell 变量：

```bash
# 1) 在 x-kb 源码目录记下它（你当前就在 x-kb 里，或先 cd 过去；
#    vendored 时 x-kb 根 = <目标仓>/skills-def/kb）
cd /path/to/x-kb && XKB=$(pwd)

# 2) 进要启用插件的仓，用 $XKB 指回 extension/
cd /path/to/目标仓
claude plugin marketplace add "$XKB/extension" --scope project
claude plugin install  kb@x-kb --scope project   # kb=插件名 @ x-kb=marketplace 名（见 extension/.claude-plugin/marketplace.json），与路径无关
```

**唯一能直接 `./extension` 的情形**：给 x-kb 仓自己装（CWD 本就是 x-kb）。别的仓都用 `$XKB`。

> **装完即入缓存（按版本号）**：插件按 `plugin.json` 的 **`version`** 拷进 `~/.claude/plugins/cache/<marketplace>/<plugin>/<version>/`（如 `~/.claude/plugins/cache/x-kb/kb/0.4.1/`），`$XKB` 只需在执行那刻有效。**改了 extension 源要生效，必须 bump 版本号再重装**——同版本号下 CC 永远吃这份旧缓存拷贝。完整流程见下面「[升级 / 更新 extension](#升级--更新-extension改了源之后)」，别只跑 `disable && install`（同版本号不会重拷）。
> **变量展开**：`claude plugin marketplace add` 自己**不**展开 `${VAR}`——上面靠 **shell** 把 `$XKB` 展成绝对路径才成立。CC 本地示例多用 `./` 相对路径，绝对路径首次用验证一下（或改用从目标仓到 x-kb 的相对路径 `../…/x-kb/extension`）。

卸载：

```bash
claude plugin uninstall kb@x-kb --scope project
claude plugin marketplace remove x-kb --scope project
```

### Pi 扩展

同一套 `$XKB` 变量（`-l` = 项目级，落该仓 `.pi/settings.json`；同样先 `cd` 进目标仓）：

```bash
pi install "$XKB/extension" -l    # 别的仓：用变量指回 x-kb
pi install ./extension -l         # 仅当 CWD 就是 x-kb 源仓
```

卸载：

```bash
pi uninstall "$XKB/extension" -l    # 路径与装时一致；CWD=x-kb 源仓时才可用 ./extension
```

两者装好后，Claude Code 会话即获得候选场景注入/flow hook gate/Stop 路由债提醒，pi 会话获得 agent_end 路由债再同步注入。

### 升级 / 更新 extension（改了源之后）

改完 `extension/` 源码，要让**运行中 / 下一个会话**真正用上——两个 adapter 机制不同。

#### Claude Code —— 必须 bump 版本号（否则永远吃旧缓存）

CC 把插件按 **`plugin.json` 的 `version` 字符串**做缓存 key，落 `~/.claude/plugins/cache/<marketplace>/<plugin>/<version>/`（如 `~/.claude/plugins/cache/x-kb/kb/0.4.1/`）——一份**按版本号命名的源码拷贝**。

> **同一版本号下改了源 = 白改。** `claude plugin marketplace update`、重跑 `marketplace add`、`plugin disable && install`、`/reload-plugins`、乃至新开会话，**都不会在同版本号下重新从源拷贝**。目录源插件也没有 git-SHA 回退——`version` 字符串是**唯一**的缓存失效开关。

所以升级 = **先 bump 版本、再重装**，缺一不可：

```bash
# 1) 改了 extension/ 后，bump 版本号（唯一的缓存失效手段）
#    编辑 extension/.claude-plugin/plugin.json 的 "version"：0.4.1 → 0.4.2
#    （迭代调试可用时间戳版本，如 0.4.1-20260713-1，保证每次都是新 key）

# 2) 刷新 marketplace 元数据（读到新版本号）+ 卸载重装（在新版本号下重拷源）
cd /path/to/目标仓                                 # --scope 绑 CWD，先 cd 进去
claude plugin marketplace update x-kb              # x-kb = marketplace 名
claude plugin uninstall kb@x-kb --scope project
claude plugin install   kb@x-kb --scope project    # install 在新版本目录下重拷源

# 3) 生效：运行中的会话打 /reload-plugins；或直接重启会话
```

> `/reload-plugins` 只让当前会话**重读缓存目录**、不从源拷贝——它是第 2 步 bump + 重装之后「让本会话认新缓存」的收尾，**替代不了 bump**。忘了 bump 就 reload，读到的还是旧版本目录。

#### Pi —— 重装即可（幂等）

```bash
pi install "$XKB/extension" -l     # 重跑安装即升级（幂等）；若旧行为残留，先 pi uninstall "$XKB/extension" -l 再 install
```

## 卸载

```bash
npm uninstall -g @skill/kb
# 或
pnpm uninstall --global @skill/kb
# 或清理 pnpm 链接
pnpm unlink --global @skill/kb
```
