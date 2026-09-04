---
status: completed
date: 2026-07-17
---

# CLI sync 冲突诊断与零污染收口计划

**Goal:** 让 `x-kb sync pull/push` 在冲突时输出可识别的 Git 风格详情，同时默认不修改本地、远端、base 或 sidecar。

**Architecture:** `git merge-file --diff3` 只在临时目录计算；`conflict-details.mjs` 解析 hunk 与 YAML 路径，`conflict-report.mjs` 统一构造 pull/push 的文本和 JSON。默认冲突只打印；`--write-conflict` 才显式备份、写 marker 并物化 `.local/.base/.remote`。

对应设计：[`docs/design/2026-07-16-cli-sync-plugin.md`](../design/2026-07-16-cli-sync-plugin.md)「冲突分析 + git 式三方合并机制」。

## 已完成

- [x] 为冲突输出补充行号、LOCAL/BASE/REMOTE、截断提示与结构化 `conflictDetails`。
- [x] 使用 Git diff3 marker 风格；BASE 缺失时明确降级为 LOCAL/REMOTE 两方展示。
- [x] 从 YAML 缩进上下文推导冲突键路径；无法可靠诊断时返回 `source-contaminated` / `source-incomplete`。
- [x] 抽取共享 `handleMergeConflict` / `buildConflictResult`，删除 pull/push 的落盘与报告重复逻辑。
- [x] 默认冲突模式改为只打印，保证本地、远端、base 和 sidecar 零修改。
- [x] 新增 `--write-conflict` 显式工作区模式：备份、写 marker、物化 `.local/.base/.remote`。
- [x] 既有 marker 以当前工作文件为定位真相；无 BASE 物化时清除旧 `.base`。
- [x] 校验冲突参数仅限 push/pull、与 `--force` 互斥；`--analyze` 隐含显式落盘。
- [x] 更新 `.gitignore`、插件 README、CLI help 和确定性测试。

## 验证记录

- `pnpm run test:plugin-sync`：70 项通过，0 项失败。
- 真实 `x-kb sync pull` 冲突路径：退出码 `3`，打印 LOCAL/REMOTE；监控的本地拓扑、三方文件、备份、state/base 共 7 个路径变化数为 `0`。
- `git diff --check`：通过。
- `pnpm run check`：直接运行会受会话 `X_KB_DIR=./.tmp/.x-kb` 注入影响；清除该变量后已通过 topology、CLI、inspect、graph 与 graph-server，随后 Windows Node/Libuv 在进程退出阶段触发原生断言（退出码 `3221226505`），聚合检查未执行完。
- 分段续跑已通过 `trace` 至 `calibration`；`test:setup-skills` 为 18 项通过、1 项既有 Windows HOME 重定向断言失败，后续聚合项未据此宣称通过。

## 剩余风险

- 无共同 base 时只能展示两方冲突，无法推断共同祖先语义。
- YAML 路径由文本缩进上下文推导，不是完整 YAML AST；复杂 block scalar 或非常规键可能只得到较粗路径，原始 marker 内容仍是最终证据。
