# 独立脚本（B 类）

> **CLI 定位**：CLI 是可选的外部确定性执行器，读取 AI/用户维护的 config 数据、驱动流程。
> Skill 本身不依赖 CLI；这些脚本只是可选的自动化工具。

除了 `x-kb` 统一入口，仓库还保留了几个独立的确定性脚本，可供人/CI 直接调用。

> 在宿主项目里，这些脚本通常位于 `skills-def/kb/cli/` 下；在 x-kb 仓库本身，入口就是仓库根下的 `cli/`。

| 脚本 | 典型用法 | 说明 |
| --- | --- | --- |
| `kb-resolve` | `node cli/kb-resolve.mjs plans` | 解析默认路径别名（`DEFAULT_PATHS`）；不读任何配置文件。 |
| `kb-scan-drift` | `node cli/kb-scan-drift.mjs [--json]` | 死路径侦察，只读、只报账实断言类的脏链。输出喂给 `kb-curate scan`，propose/execute 仍需人批。 |
| `kb-check-consistency` | `node cli/kb-check-consistency.mjs` | TODO.md 归档链接、plans status、superseded_by 指向。 |
| `kb-check-routing` | `node cli/kb-check-routing.mjs` | 触发词互斥、子模式 fixture 覆盖、级联引用闭合。 |
| `kb-check-topology` | `node cli/kb-check-topology.mjs` | `.kb-topology.example.yaml` ↔ README 单向对账。 |

> 这些独立 check 脚本目前未注册为 `x-kb` 子命令，均通过 `node cli/<script>.mjs` 直接运行。它们定位为 standalone checks，不属于 x-kb 主 CLI（其范围是 topology/node/flow/attention 编排）。

## 示例

```bash
node cli/kb-resolve.mjs plans
# → docs/plans（内置默认值）

node cli/kb-scan-drift.mjs
# → **[kb-scan-drift]** 死路径侦察候选清单...
#    ✓ 无死路径候选。
```
