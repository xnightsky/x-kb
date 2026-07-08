# 独立脚本（B 类）

除了 `x-kb` 统一入口，仓库还保留了几个独立的确定性脚本，可供人/CI 直接调用。

> 在宿主项目里，这些脚本通常位于 `skills-def/kb/cli/` 下；在 x-kb 仓库本身，入口就是仓库根下的 `cli/`。

| 脚本 | 典型用法 | 说明 |
| --- | --- | --- |
| `kb-doctor` | `node cli/kb-doctor.mjs` / `--deep` / `--digest` / `--json` / `--fix` | 聚合诊断：一致性、路由结构、源探测、skill 安装链接。`--digest` 恒 exit 0，供 SessionStart hook 注入；`--fix` 只补安装链接。<br>⚠️ 会探测宿主项目的 `skills-def/`、`.claude/skills` 等目录，在 x-kb 自仓运行可能报错，应在消费方仓库使用。 |
| `kb-resolve` | `node cli/kb-resolve.mjs plans` / `policy.default_depth` / `external_sources` | 解析 `.kb-manifest.yaml` 的 `${key}` 路径与 policy 档位；manifest 缺失时回退默认值。 |
| `kb-scan-drift` | `node cli/kb-scan-drift.mjs [--json]` | 死路径侦察，只读、只报账实断言类的脏链。输出喂给 `kb-curate scan`，propose/execute 仍需人批。 |
| `kb-check-consistency` | `node cli/kb-check-consistency.mjs` | TODO.md 归档链接、plans status、superseded_by 指向、manifest 路径。 |
| `kb-check-routing` | `node cli/kb-check-routing.mjs` | 触发词互斥、子模式 fixture 覆盖、级联引用闭合。 |
| `kb-check-topology` | `node cli/kb-check-topology.mjs` | `topology.yaml` ↔ README 单向对账。 |

> 这些脚本目前未注册为 `kb` 子命令，均通过 `node cli/<script>.mjs` 直接运行。如要将它们也注册为全局命令，可在 `package.json` 的 `bin` 字段中追加条目。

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
