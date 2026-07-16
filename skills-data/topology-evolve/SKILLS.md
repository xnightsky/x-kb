---
name: topology-evolve
description: 拓扑自进化——回扫本次 session 产出增量强提示；接受即按消费方安全改法直接进化当前 repo 运行时拓扑（纯追加+软禁用候选；判断回 topology-curate、机制回 topology）
---

# 拓扑自进化 · 回扫本次会话、进化当前 repo 拓扑

被**显式召回**(用户/agent 明确要进化拓扑,通常在收尾时):回扫**刚结束/进行中的这次 session**,
据此给一条拓扑进化**强提示**;用户接受就**直接改当前 repo 的运行时 `.kb-topology.yaml`**,
忽视或答 `n` 就放弃、不碰任何文件。**不靠宿主自动触发**——收口 hook 实测不可靠(SessionEnd 会被杀、Stop 每 turn 触发),
故本 skill 走**显式场景召回**(场景 id `finish`,触发词「拓扑/进化/自进化」,与 stage-summary 收口区分)。

判断规则(哪些场景该改、凭什么改)回 `x-kb skills get topology-curate`;
改拓扑的机制(备份 / validate / 动词 / 变量)回 `x-kb skills get topology`。这里不重抄,只讲**收口这一轮怎么走**。

## 硬前提:这是单会话自省,不是多会话策展

证据只来自**当前这次 session 的 in-context 回看**(可选:开了 trace 就读 `recall-trace.jsonl` 校准)。
单会话样本薄,所以本流程**只允许**两类动作:

- **纯追加**:给缺口新增场景别名、给 base 抽象业务槽填 `payload`。
- **软禁用候选**:把疑似死场景**标记**出来,提示去攒 trace 再定——**不当场禁用**。

**绝不**在单会话据此做:删 base 场景、禁用 base 场景、调场景顺序。那些是破坏性/全下游影响,
必须走 `topology-curate` 的多会话 trace 证据 + base-owner 流程。证据不足,宁可不动。

## 第 1 步:回扫这次 session(分析一轮)

从当前对话回看,只挑**结构性信号**,不做感想:

| 看什么 | 进化线索 |
|---|---|
| 出现过的知识/任务意图 | 有没有反复出现、却**没有场景接住**的模式 → 缺口 |
| 命中过的场景 | 有没有一个场景**反复接住差异极大的意图** → 固化(候选裂,仅提示) |
| 报了却没人选的场景 | 疑似**死场景**(仅标记软禁用候选) |
| 动词/消费摩擦 | fumble、只挑子集、漏 `--json` → 多为 skill/正文问题,一般不是拓扑增量 |
| 已填/未填的业务槽 | base 抽象槽(`business-implement` / `business-fix` / `external-sources` / `persist` …)这次本该填却空着 → 填槽候选 |

开了 trace 就读运行时同目录的 `recall-trace.jsonl`(`{verb:"scenario", matched:false}` = 缺口硬证据)校准;
但**没 trace 不阻塞**——单会话 in-context 就是本流程的默认证据面。

## 第 2 步:出强提示 + 单闸

把回扫结论收敛成**一条**强提示,逐条列拟追加的增量、每条带**本会话证据锚点**,末尾一句 y/n:

```
**[topology-evolve]** 本会话回扫 → 建议进化当前 repo 拓扑:
  1. 新增场景 `<id>`（label「<…>」→ route_to <node/machine>）— 证据:本会话「<意图>」出现 N 次、无场景接住
  2. 填业务槽 `<slot-id>`（payload:<一句话>）— 证据:本会话走到 <链路> 时该槽为空
  3. [软禁用候选] 场景 `<id>` 本会话报了没选 — 先记着,去开 trace 攒窗口再定,本轮不动
接受直接改?(y/n)
```

- **忽视 或 `n`** → 放弃,**不写任何文件**,收工。
- **y(或明确接受)** → 进第 3 步。只应用你列出的这批;用户想删改某条,让其在提示里划掉再确认。

## 第 3 步:接受后直接进化(消费方安全改法)

1. **定位运行时拓扑**:`x-kb validate --json` 读 `path`。
   - `path` 是运行时 `.kb-topology.yaml`(host root 或 `X_KB_DIR`)→ 就改它。
   - `path` 落到 `.kb-topology.example.yaml` 或 base(= 没有运行时文件)→ 在 host root(或 `X_KB_DIR`)**新建**
     `.kb-topology.yaml`,首行 `extends: ${X_KB_HOME}/.kb-topology.base.yaml`,把增量加进去。
2. **快照**:运行时文件非 git 托管、手编不经 CLI 不自动备份 → 覆盖前先
   `cp .kb-topology.yaml .kb-topology.yaml.bak-$(date +%Y%m%d-%H%M%S)`。
3. **手编,纯追加**:
   - 新场景 → 加**新 id** 到 `cli.scenarios` 末尾(= 最低匹配优先级);要抢在某宽 base 场景前命中,末尾不够 → 那是 base-owner 调序,回 `topology-curate`。
   - 填业务槽 / 新节点 → `cli.nodes.<id>`,**一律内联 `payload`**(不用 `path`——`path` 相对 x-kb 安装根,够不到你本地文件);跨仓路径用 `${REPO_ROOT}` 插值。
   - 软禁用候选**不在本轮落地**(见硬前提)。
4. **只读校验**:`x-kb validate`(展开 extends 校验合并后整体)。本轮纯追加、**没有**动顺序/删条目,到此为止,不必 `pnpm run check`。
5. 回报:改了哪个文件、快照名、validate 结果。

机制细节(为什么写动词对跨仓增量用不了、merge 语义、变量插值)一律回 `x-kb skills get topology`。

## 边界

- 只进化**当前 repo** 的运行时拓扑,绝不改 x-kb 安装根的 `.kb-topology.base.yaml`。
- 单会话只提**追加 + 软禁用候选**;真删/禁/调序 → `topology-curate`。
- 用户忽视/`n` = 明确放弃,零文件改动,不追问。
- 证据锚点必须是**本会话可见事实**,不拿臆测当证据。
