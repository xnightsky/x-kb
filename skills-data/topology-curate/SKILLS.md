---
name: topology-curate
description: 怎么策展 .kb-topology.yaml 场景——trace 挖死场景 / 软禁用 vs 删 / 固化裂场景 / 消费方 vs base 分工
---

# 怎么策展 `.kb-topology.yaml` 场景

`topology` skill 教「怎么**安全改**拓扑」(机制);本文教「**改哪些场景、凭什么改**」(判断)。机制细节(备份 / validate / 动词 / 变量)一律回 `kb-cli skills get topology`,这里不重抄。

三类动作,一一对应可从 trace 读出的信号:**删/禁用**死场景、给**缺口新增**、把**固化**的宽场景裂开。

## 硬前提:先有证据,别拍脑袋

场景策展是数据活,不是审美活。动手前:

1. `kb-cli trace-on`(或 skill `kb-trace-on`)开召回留痕。
2. 攒一个**代表性窗口**——若干真实 session、几天用量。别拿三五条就下结论。
3. 回看 `recall-trace.jsonl`(默认落**运行时拓扑同目录**;消费方 `X_KB_DIR=.tmp/.x-kb` → 落 `.tmp/.x-kb/recall-trace.jsonl`)。

三种记录形状就是你的全部证据(每行还带 `ts / source / event / session / repo`):

| 记录 | 含义 |
|---|---|
| `{verb:"scenarios", ids:[…]}` | 一次菜单**报了**哪些场景(仅路由型;短路型不进菜单) |
| `{verb:"scenario", id, matched:true}` | 某场景被**选中**并展开编排链 |
| `{verb:"scenario", matched:false}` | 查了场景**没命中**任何条目 → 缺口信号 |

trace 从没开过 = 没有证据 = **不要策展**。先开、先攒。

## 三类信号 → 三类动作

| 信号(从 trace 读) | 判据 | 动作 |
|---|---|---|
| **死场景** | 在 `scenarios.ids` 报过,窗口内却从无 `scenario matched:true` | **先禁用(软),观察一窗,仍死再删** |
| **缺口** | `scenario matched:false` 反复出现(尤其同类意图) | **新增**一个场景接住它 |
| **固化** | 某 id `matched:true` 高频且稳定 | 保留;若它反复接住**差异极大**的意图 → 考虑**裂**成更 specific 的子场景 |

三条铁律,别踩:

- **频率低 ≠ 该删**。`root-cause` / `risk-assessment` 这类天生低频但关键——是保险,不是噪音。删的判据是「**该报却没人选**」,不是「选得少」。
- **禁用先于删除**。`enable:false` 可逆、留痕;删了就没了。先软退一窗,确认真死再硬删。
- **改顺序 = 改路由**。base 注明「scenarios 顺序即匹配优先级」——动顺序必过 `pnpm run check` 回归。

## 消费方 vs base-owner:谁能做什么

`extends` 合并 `scenarios` 的语义(实测 `mergeScenarios`):**同 id 整项替换、保持原位;新 id 追加末尾;没有 remove 语义。** 这把「谁能删」钉死了。

**消费方**(运行时 `.kb-topology.yaml` `extends` base,即多数情形):

- **禁用 base 场景** → 在运行时文件 `cli.scenarios` 里**同 id 整项重声明** + `enable: false`。整项替换,须带全 `label` / `category` / `route_to`(照抄 base 那条、加一行 `enable: false`)。base 不动,只在你这台生效。
- **删 base 场景** → **做不到**(extends 无 remove 语义)。消费方的「删」= 上面的软禁用。真要清库存,提给 base-owner。
- **新增场景** → 加**新 id**,追加在末尾 = **最低匹配优先级**。若新场景要抢在某个宽 base 场景前命中,末尾位置不够——需 base-owner 调序(消费方改不了 base 内位置)。

**base-owner**(改 `.kb-topology.base.yaml` 本身):

- 才有权**真删**条目 / **调整顺序**。任一改动**影响所有下游仓**——删前想清楚谁在用,`kb-cli validate` + `pnpm run check` 回归缺一不可。

## 收尾:每次改完必做

1. `kb-cli validate` —— `route_to` 必指已声明 member/flow;短路型必 `route_to: skip`(反之亦然)。
2. 非 git 托管的运行时文件,覆盖前按 `topology` skill 的备份规则先快照(手编不经 CLI,不自动备份)。
3. 动过顺序 / 删过条目 → 跑 `pnpm run check` 回归,确认路由没塌。

## source 归因:别把菜单噪音当需求

每条 trace 带 `source: hook | manual`(hook 子进程置 `hook`,AI/人直调记 `manual`)。据此分:

- 只在 `source:hook` 的菜单里被**报过**、却从没 `source:manual` 被**主动选**过 → 多半是菜单噪音,不是真需求,优先禁用候选。
- `source:manual` 的 `matched:true` 才是「人真的要用它」的强信号。
