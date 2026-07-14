# skills-def/skills — 领域 kb-* skill（方式 B：就地消费 · 不装宿主）

`skills/` 组是 kb-* **领域 prompt skill**（`kb-routing` / `kb-recall` / `kb-plan` / `kb-doctor` / …）。与 `cli/` 入口 skill 不同，**它们不拷贝到宿主 skill 目录**——经路由**就地消费**：

1. AI 或 hook 跑 `x-kb scenario <id> --json`，取得编排链与唯一 `next_action`。
2. 单跳 prompt 的 `next_action.node.resolved_path` 已由 `x-kb` 安装位解析；多跳由 flow dispatch 逐次披露 payload/已解析路径，AI 直接读取并照做。
3. 消费方无需 vendor / 软链本组到业务仓，也无需自行拼 `skills-def/skills/<id>/SKILLS.md`。

即：**没有独立安装步骤**。只要 `x-kb` CLI 可用、本仓接了 `.kb-topology.yaml`，本组即就地可用。权威消费模型见 `x-kb skills get core`（「路由消费模型」段）。

## 为什么不装宿主

- 领域 skill 由**路由**按需披露，不靠宿主 `description` 全量触发——装宿主反而污染全局召回面。
- 正文随 CLI 版本走；就地读避免多份拷贝漂移（对照 [`../cli/INSTALL.md`](../cli/INSTALL.md) 的方式 A）。

## 新增一个领域 skill

1. 建 `skills-def/skills/<id>/SKILLS.md`（`<id>` 即 skill id，约定发现靠这个文件名）。
2. 在 `.kb-topology.base.yaml` 注册节点（`skills.<id>` + `path: skills-def/skills/<id>/SKILLS.md`）及其链谱 / 场景。
3. 跑 `pnpm run check` 回归（约定发现 + 边界禁用集 + 路由对账）。
