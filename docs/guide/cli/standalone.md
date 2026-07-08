# 独立脚本（B 类）

除了 `x-kb` 统一入口，仓库还保留了几个独立的确定性脚本，可供人/CI 直接调用。

> 在宿主项目里，这些脚本通常位于 `skills-def/kb/cli/` 下；在 x-kb 仓库本身，入口就是仓库根下的 `cli/`。

| 脚本 | 典型用法 | 说明 |
| --- | --- | --- |
| `kb-resolve` | `node cli/kb-resolve.mjs plans` / `policy.default_depth` / `external_sources` | 解析 `.kb-manifest.yaml` 的 `${key}` 路径与 policy 档位；manifest 缺失时回退默认值。 |
| `kb-scan-drift` | `node cli/kb-scan-drift.mjs [--json]` | 死路径侦察，只读、只报账实断言类的脏链。输出喂给 `kb-curate scan`，propose/execute 仍需人批。 |
| `kb-check-consistency` | `node cli/kb-check-consistency.mjs` | TODO.md 归档链接、plans status、superseded_by 指向、manifest 路径。 |
| `kb-check-routing` | `node cli/kb-check-routing.mjs` | 触发词互斥、子模式 fixture 覆盖、级联引用闭合。 |
| `kb-check-topology` | `node cli/kb-check-topology.mjs` | `.kb-topology.example.yaml` ↔ README 单向对账。 |

> 这些独立 check 脚本目前未注册为 `x-kb` 子命令，均通过 `node cli/<script>.mjs` 直接运行。它们定位为 standalone checks，不属于 x-kb 主 CLI（其范围是 topology/node/flow/attention 编排）。

## 示例

```bash
node cli/kb-resolve.mjs plans
# → docs/plans（.kb-manifest.yaml 缺失时回退默认值）

node cli/kb-resolve.mjs policy.default_depth
# → L1

node cli/kb-scan-drift.mjs
# → **[kb-scan-drift]** 死路径侦察候选清单...
#    ✓ 无死路径候选。
```
