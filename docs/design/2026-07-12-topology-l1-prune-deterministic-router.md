---
status: approved
date: 2026-07-12
---

# Topology L1 瘦身：拆掉确定性预路由（Scope A）

> 动机：触发是 AI 的活，CLI 做不了确定性触发。`scenarios` 里的 `signals/signal/sub_mode/default_depth` 与其背后的 `resolveRouting/matchScenarioBySignals/x-kb resolve` 是一条**未被任何 skill/hook 触发、也不进任何 AI 可读生成物**的确定性预路由。本次把它整条拆掉，`scenarios` 退化为「决策树图 + 对账」的纯数据源。

## 目标与非目标

**目标**：删除确定性匹配器及其专用配置字段；`cli.scenarios` 每项末态只剩 `id / label / category / route_to`；行为对**真实触发路径**零影响（AI 经 `kb-routing/SKILLS.md` 决策表触发，本就不读这些）。

**非目标**：不动 `skills` 注册表、`cli.flow.graph`/`chains`、kb-flow、gates；不动护城河 ④ 校验 / ⑥ 注意力；不做 `path/kind/enforce` 约定样板收缩（另议）。这是 L1，不含 L2+。

**已知取舍（用户已拍）**：删 `resolveRouting` 会堵死「补调用率/采纳率度量去证」那条 measure-first 路——用户在明确该冲突后仍选全砍（A）。

## 删除清单

### 配置（`.kb-topology.base.yaml` + `.kb-topology.example.yaml`）
每个场景删 4 个字段：`signals`、`signal`、`sub_mode`、`default_depth`。末态场景形态：

```yaml
- id: implement-feature
  label: 实现功能
  category: 任务型
  route_to: kb-plan
```

短路型场景本就无 `signal/sub_mode/default_depth`，仅删其 `signals`（末态 `id/label/category/route_to:skip`）。base `scenarios` 段约 234 → ~95 行。

### 代码
| 文件 | 动作 |
|---|---|
| `cli/domain/kb-topology-resolve.mjs` | 删 `resolveRouting`、`matchScenarioBySignals`、`x-kb resolve` CLI 入口及其 L0/`duplicate_recall` 短路分发逻辑。**保留 `resolveChainTemplate`**（`x-kb scenarios <id>` 详情展开 route_to→链 hops 仍用）。 |
| `cli/lib/kb-topology.mjs` | schema：删 `signals` 必填、`signal` 必填（现 `:213-214`）；保留 `route_to` 三态校验与 `category:短路型 ↔ route_to:skip` 双向锁；场景必填收敛为 `id/label/category/route_to`。 |
| `cli/commands/kb-topology-scenarios.mjs` | 菜单 `id + signal` → **`id + label`**；详情视图移除 `signal` 行（`label` 已在）。 |
| `cli/commands/kb-topology-chains.mjs` | 删「命中建议」段（依赖 `resolveRouting`）：`x-kb chains <text>` 退化为纯 catalog，不再给路由建议。 |
| `cli/render/kb-topology-render.mjs` | `renderMesoMermaid` 标签去掉「子模式 · 深度」；macro 短路计数不变。**重渲染纳新基线。** |
| `cli/kb-cli.mjs` | 分发器移除 `resolve` 子命令注册。 |

### 对账 + README（用户拍板：同步删两列）
| 文件 | 动作 |
|---|---|
| `cli/kb-check-topology.mjs` | `parseReadmeScenarios`（`:88`）产出对象删 `sub_mode/default_depth`；drift 检查（`:155/159`）删「子模式漂移 / 默认深度漂移」两维；仅保留 `label → route_to` 对账 + 13 行数校验。 |
| `README.md` | 「场景 → Skill 路由速查表」表头 `\| 场景 \| 分类 \| 路由到 \| 子模式 \| 默认深度 \|` → `\| 场景 \| 分类 \| 路由到 \|`；删两列数据。 |

### 文档
- `README.md:237/304`、`docs/kb-cli-guide.md`（原 `docs/guide/cli/commands.md` 等引 `resolve` 子命令 / 场景匹配处）：移除 `resolve` 子命令与「场景特征确定性匹配」描述。
- `cli/domain/kb-topology-resolve.mjs` 头注（`@file`）改述为「仅命名链模板展开」。

## 测试影响
- `tests/cli.test.mjs`：菜单 `signal`→`label` 断言改；所有 `resolveRouting`/`x-kb resolve`/`x-kb chains <text>` 建议相关用例删；scenarios 菜单行数（13）断言保留。
- `tests/topology.test.mjs`：schema `signals`/`signal` 必填负例删；scenario 必填正负例改为 `id/label/category/route_to`；`reconcileTopology` 子模式/深度漂移用例删，保留 route_to 漂移与 13 行数用例。
- `tests/flow.test.mjs`：不受影响（flow/chains 不动）。
- `matchScenarioBySignals` 专项用例整体删除。

## 验收门
```
node tests/topology.test.mjs && node tests/cli.test.mjs \
  && node cli/kb-cli.mjs render && node cli/kb-check-topology.mjs \
  && pnpm run check
```
要求：专项 `0 failed`；render 成功；check `Errors: 0`（生成图新基线人工核对仅为「删子模式/深度标签」的等价变化）；聚合 exit 0。

## 回归重点
- 真实触发路径零改动的确权：AI 经 `kb-routing/SKILLS.md` 触发，不读 config——本次删除不触及任何生产触发。
- `x-kb scenarios` 菜单仍 13 行、`x-kb scenarios <id>` 详情仍能经 `route_to`→`resolveChainTemplate` 展开命名链。
- `x-kb chains <text>` 建议功能移除属**有意的用户可见变更**（依赖已死匹配器）。

## 备份约定
实现落地后（改动未 commit）执行 `git stash` + `git stash apply`：在 stash 留一份 L1 改动快照作备份，工作树保留改动，全程不 commit（遵「批准前不 commit」）。
