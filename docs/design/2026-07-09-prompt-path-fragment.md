# prompt 节点支持 `path` 引用（片段化消费）+ 废除 `kind: kb`

- 日期：2026-07-09
- 状态：设计待复核
- 涉及：`.kb-topology.example.yaml` schema / `cli/lib/kb-topology.mjs` / `cli/commands/kb-topology-config.mjs` / `tests/cli.test.mjs`

## 背景与动机

宿主项目可能**不安装**这 9 个 kb-* skill，而是把某段能力正文当「提示词片段」按需喂进上下文。诉求原始表述为两条机制：

1. **触发读取**：只在特定场景被召回时才读那个 MD 文件。
2. **不重复读取**：内容若已在当前会话上下文中，就不再重复读。

推演后这两条**都不需要新增 YAML 字段**：

- **触发读取**复用既有的 `scenario → chain` 机制——一个节点只要挂进某 scenario 的 `chain`，场景命中→链路宣告→AI 顺着去读，天然就是「按场景召回才读」。
- **不重复读取**是 AI 运行时的自然行为（内容已在上下文，AI 看得见就不会重读），且属**判断性内容**。本文件开头写死「仅承载枚举性内容，判断性内容留在 kb-routing/SKILLS.md 散文里，不得写入此文件」——所以 `dedup` 字段不进 YAML，散文也不加（去重交给 AI 天性）。

于是真正的功能缺口只剩一个：`kind: prompt` 现在只能内联 `payload`（`kb-topology.mjs:123` 写死非空字符串），无法从文件路径读内容。补上「按路径引用」即可承载「整篇 skill 正文当片段」。

顺带处理一个概念冗余：`kind: kb`（带 `source` 字段）本用于「登记知识源指针」，与 `prompt(path)`「逐字注入文件内容」职责重叠且从未有演示节点或真实用例。本期一并**废除 `kind: kb`**。

## 设计

### A. `kind: prompt` 支持 `path`

内容来源从「只能内联」扩展为**二选一**：

```yaml
kind: prompt
payload: "<内联明文>"     # 短片段（现状）
# 或
path: "<MD 文件路径>"      # 整篇正文当片段（新增）
```

- 字段名定 **`path`**：`skill` 用 `ref`、`kb`（将废）用 `source`、`script` 用 `run`，`path` 名字空闲、直白。
- **校验规则**：`payload` 与 `path` **恰有其一非空**。两者都缺 → 报错；两者都给 → 报错（歧义）。
- schema 只做**结构校验**（是否非空字符串），**不查文件是否存在**——`validateTopologySchema` 是纯函数、不碰文件系统；路径存在性属 doctor / drift 层职责，本期不扩。

### B. 废除 `kind: kb`

`kb` 从合法 kind 列表移除，相关校验分支、CLI 分支、死选项一并清除。example yaml 无 `kb` 演示节点，无需删节点，仅改注释。

## 落地触点

### A 组 — prompt 支持 path

1. **`cli/lib/kb-topology.mjs`**（`kind === 'prompt'` 分支，约 122-125 行）：
   改为「`payload` 与 `path` 恰有其一非空」的互斥校验：
   - 都空 → `nodes.${id} kind:prompt 需 payload 或 path 其一非空`
   - 都非空 → `nodes.${id} kind:prompt 的 payload 与 path 不可同时给出`

2. **`cli/commands/kb-topology-config.mjs`**：
   - `node add --kind prompt`（约 249-255 行）：`--payload` 与新增 `--path` 二选一；都缺或都给 → 报错退出。
   - `node edit`（约 290-316 行）：新增 `--path` 读取与 `node.set('path', ...)`；并入「至少需要 …」的选项清单与错误提示。

3. **`.kb-topology.example.yaml`**：
   - 新增一个 `path` 形态的演示 prompt 节点（仿现有 `doc-review`/`health-check` 演示节点，宿主无关、可删可换），例如指向某片段 MD 路径。
   - 把该节点挂进一个演示 scenario 的 `chain`，演示「场景召回 → 读片段」这条路径。
   - 更新顶部演示区注释（约 142-146 行）：说明 prompt 可内联 `payload` 或 `path` 引用。

4. **测试**（并入 B 组第 3 项，见下）。

### B 组 — 废除 kb

1. **`cli/lib/kb-topology.mjs`**：
   - `knownKinds`（第 94 行）去掉 `'kb'`。
   - 删除 `else if (kind === 'kb')` 校验分支（126-129 行）。

2. **`cli/commands/kb-topology-config.mjs`**：
   - `node add`：`--kind` 提示语（237 行）与 `knownKinds`（240 行）去掉 `kb`；删除 `else if (kind === 'kb')` 分支（256-262 行）。
   - `node edit`：摘掉废弃的 `--source`（292、314 行）及错误提示（307 行）中的 `--source`——废 kb 后 node 无字段用 `source`（注意：`chain add/edit` 的 `--source` 是链谱 provenance，另一码事，**保留**）。

3. **`tests/cli.test.mjs`**（第 824 行 `node add --kind kb --source` 用例）：
   改写为 prompt `--path` 用例族，覆盖：
   - `node add --kind prompt --path <p>` 成功；
   - `--payload` 与 `--path` 都缺 → 失败；
   - `--payload` 与 `--path` 都给 → 失败；
   - schema 校验层同覆盖三态（互斥/都缺/都给）。
   （此项同时兑现 A 组第 4 项的测试。）

4. **`.kb-topology.example.yaml` 注释**：顶部「展示三种新 kind」（约 143 行）→「两种新 kind（prompt / script）」，并点明 prompt 双形态。

5. **`docs/design/2026-07-06-kb-node-engine.md`**（第 88、92 行 schema 示例）：
   - `kind: prompt | skill | kb | script` → 去掉 `kb`。
   - 删除 `source: "<kb 查询 / 路径>"  # kind: kb` 那行，补 `path` 说明。

## 不做（YAGNI / 守文件自我约束）

- **不加 `dedup` 字段**：去重是 AI 天性 + 判断性内容，既不进 YAML 也不加散文。
- **不加「触发读」字段**：挂进 scenario 的 `chain` 即触发，复用既有机制。
- **不查 path 文件存在性**：留给 doctor / drift 层，本期 schema 纯结构校验。
- **不改 render / flow / resolve**：这些层不按 node kind 分派（仅处理 edge/chain），prompt 加字段与废 kb 均不触及。

## 验收

- `tests/cli.test.mjs` 全绿，含新增 prompt path 三态用例。
- `node cli/kb-check-topology.mjs`（doctor/账实对账）不漂移。
- example yaml 经 `validateTopologySchema` 通过；含 `path` 演示节点与其 scenario 链路。
