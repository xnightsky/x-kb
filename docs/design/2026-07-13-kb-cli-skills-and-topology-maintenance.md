# kb-cli skills（CLI 自说明书）+ 拓扑维护（安全写备份）

- 日期：2026-07-13
- 状态：设计定稿（待实现）
- 关联：受 x-basalt `skill-data` / `skills get core` 启发；实证见 scratchpad `selfread-exp/`

## 背景与动机

x-kb 是「路由编排 CLI + 一族 kb-* prompt skill」。当前**没有一个动词教 AI/用户怎么用 kb-cli 本身**——用法散在 `AGENTS.md` / `README.md` / `kb-routing/SKILLS.md`，且 README 的动词表已漂移（还在描述 `validate/render/chains/flow` 旧集，真相源其实是 topology YAML + `cli/` 代码）。

实证（6 次 `claude -p` + `pi -p` deepseek-v4-flash 自读实验，锚点为 kb-plan 的调用宣告行）：模型**都能**找对文件并照做，但**无一例外**先要啃 `AGENTS.md` 学约定、再 `ls`/`find` 定位、还反查 `.kb-topology.base.yaml` 的 path 字段；弱模型过度探索（读 5–7 个文件、1 次误读进无关文档）。结论：**这不是正确性问题，是每次都付一段确定性发现弯路的摩擦税。**

x-basalt 的对策是 `skills get core`——一条「CLI 自我说明书」一等 skill，恒可用。x-kb 学这个：用 `kb-cli skills get core` 一条命令替掉那段侦探活。

## 目标 / 非目标

**目标**
- 新增 `kb-cli skills`：教 AI/用户**怎么用 kb-cli**（自说明书召回，只读、确定性）。
- 统一维护写侧的**安全写备份规则**（非 git 托管时覆盖前快照 `.bak`）。
- 顺带修 README 动词漂移，以新的 `skills-data/core/SKILLS.md` 为对齐锚。

**非目标（明确 YAGNI）**
- **不做** Fuse 模糊 `recall`——模糊匹配 = CLI 替 AI 做语义选择，违背 x-kb「AI 选语义、CLI 只做确定性计算」的立身哲学。只做 `list` + `get`（确定性）。
- `kb-cli skills` **不**列、不吐 kb-* 领域 skill（kb-plan/kb-recall…）。那些经路由消费，不归本命令。
- **不做 `kb-cli init` 动词**——起底运行时 `.kb-topology.yaml` 由人工/AI 手动完成（`cp .kb-topology.example.yaml .kb-topology.yaml`）；`topology/SKILLS.md` 把手动步骤与备份规矩讲清即可。
- 不引入 `show-node`（早期草案，已废弃）。

## 术语与目录

两个目录物理分开、语义分明：

```
skills-data/                 # 新增：kb-cli 自说明书「怎么用工具」
├── core/SKILLS.md           # 怎么用 kb-cli（动词全集 / 路由模型 / skills-def 约定）
└── topology/SKILLS.md       # 怎么维护 .kb-topology.yaml（手动起底 + edit + 备份规则）
skills-def/                  # 原有：kb-* 领域 prompt skill（经路由消费）
├── kb-plan/SKILLS.md
└── ...
```

- 命名 `skills-data/` 对齐 x-basalt 的 `skill-data`（其「CLI 自说明召回数据」）；内部沿用 x-kb 自己的 `<name>/SKILLS.md` 惯例，不用 x-basalt 那种扁平 json5。
- 每个主题一个目录，`SKILLS.md` 带 frontmatter：`name` + `description`。
- **加一个主题 = 丢一个目录，零改码**（命令按目录扫描）。

## Part A — `kb-cli skills`（只读召回）

### 命令面

```
kb-cli skills              # 无参 = list（同 x-basalt 习惯）
kb-cli skills list         # 列使用主题：id + 一行 description
kb-cli skills get <topic>  # 吐该主题 SKILLS.md 正文
kb-cli skills list --json
kb-cli skills get <topic> --json
```

初始主题：`core`、`topology`。

### 行为

- `list`：扫 `skills-data/*/SKILLS.md`，取目录名为 id、frontmatter `description` 为描述。
  - 人类可读：`<id>\t<description>` 每行一条（与 `scenarios` 菜单风格一致）。
  - `--json`：`[{ "id": ..., "description": ... }, ...]`。
- `get <topic>`：读 `skills-data/<topic>/SKILLS.md` 正文打到 stdout。
  - `--json`：`{ "id", "description", "body" }`。
- 未命中 `get`：`✗ 未找到主题「x」。可用主题: core, topology` + exit 1（照 `scenario` 的既有错误风格）；`--json` 时 `{ ok:false, error, available_ids }`。
- **手动命令**任何时候可跑（读用法手册无害、且是用户显式发起，不算「触发」）。
- **无任何 hook 自动注入**：`skills` 不接入 SessionStart/UserPromptSubmit 等 hook。hook 现存唯一注入是场景菜单（`scenarios`），已受 `cli.enable` 门控。因此 **`kb-off`（`cli.enable:false`）后不会自动触发任何额外的 `skills core` 之类上下文**——kb-off 保持完全静默。

### 内容源（防漂）

- `skills-data/core/SKILLS.md` = 权威简明 CLI 手册（动词全集、路由模型、`skills-def/<id>/SKILLS.md` 约定）。它同时是**修 README 漂移要对齐的锚**。
- `skills-data/topology/SKILLS.md` = 怎么维护 `.kb-topology.yaml`（见 Part B 的行为，含备份规则）。

## Part B — 拓扑维护（安全写备份）

### 起底：手动，不做动词

运行时 `.kb-topology.yaml` 的起底由人工/AI 手动完成——`cp .kb-topology.example.yaml .kb-topology.yaml`，需要时再手动 `kb-cli validate`。**不新增 `init` 动词**。`topology/SKILLS.md` 把手动起底步骤、以及手动改文件时也该守的备份规矩写清。

### 统一安全写 `writeTopologySafely()`

抽一个共享写函数，**所有经 CLI 改** `.kb-topology.yaml` 的动词都走它：`chain add|edit|rm` / `node add|edit|rm` / `enable|disable`。

一处实现备份规则：

```
写 .kb-topology.yaml 前：
  探测 git 托管：git ls-files --error-unmatch .kb-topology.yaml
    exit 0（已托管）      → 直接写（git 已有历史，别拿 .bak 污染工作区）
    非 0（非托管/被 ignore）→ 若旧文件存在，先快照 .kb-topology.yaml.bak-<时间戳>，再写
```

- 时间戳格式：`YYYYMMDD-HHmmss`（本地时间；真实 CLI 代码用 `Date`，非 workflow 环境无限制）。
- 本仓 `.gitignore:21` 已 ignore `.kb-topology.yaml` → 默认走**非托管**分支；下游消费者若选择 git 托管则走**不备份**分支。规则同时覆盖两态。
- 现有 `enable/disable`（`kb-topology-toggle.mjs`，doc-level 编辑 + 失败回滚）与 `chain/node`（`kb-topology-config.mjs`）改为经此函数落盘；回滚逻辑保留，备份在写之前。

## 单元划分

| 单元 | 职责 | 依赖 |
|---|---|---|
| `cli/commands/kb-topology-skills.mjs` | `skills list/get` 入口：扫 `skills-data/` → 输出/JSON | fs、frontmatter 解析 |
| `cli/lib/kb-topology-write.mjs` | `writeTopologySafely(path, content)`：托管判定 + 备份 + 落盘 | `git ls-files`、fs |
| `skills-data/core/SKILLS.md` | CLI 用法权威正文 | — |
| `skills-data/topology/SKILLS.md` | 拓扑维护权威正文（手动起底 + 备份规则） | — |
| `cli/kb-cli.mjs` | 注册 `skills` 动词到分发器与 help | 上面各命令 |

## 测试（确定性）

- `skills list`：快照两主题 id+description；`--json` 形态。
- `skills get core`：吐正文非空、含关键锚点；`get 不存在` → exit 1 + 可用主题。
- 备份规则两分支：
  - **非托管**：存在旧 `.kb-topology.yaml` → 写后出现 `.bak-*` 且内容 == 旧；
  - **已托管**（`git add` 后）→ 写后**无** `.bak`。
- 现有 `enable/disable`、`chain/node` 改走安全写后回归不破。

## Part C — 消费方接入教程（docs/guide）

`skills` 的两个主题（`core`/`topology`）是**skill 格式**的自说明；面向「目标 repo 怎么接入 x-kb」的**教程**另置于 `docs/guide/cli/setup.md`（纯 md 教程笔法，不是 skill，不进 `skills-data/`）。教程覆盖：

1. 装 CLI → 装 extension（hook + slash）→ 起底运行时拓扑（含 `X_KB_DIR` 目录级覆盖）→ 开总闸。
2. **运行时行为 `enable ⇒ 场景 list 召回`**：kb-on 时 hook 注入场景菜单；kb-off 时 `scenarios` 短路空 → 完全静默。
3. **两种接法（hook 首选 / 提示词降级）**：
   - ✅ **hook（首选）**：extension 在 `SessionStart`/`UserPromptSubmit` **确定性自动注入**菜单，每回合都有、不靠 AI 记性；
   - ⤵ **提示词（降级兜底）**：在 `CLAUDE.md`/`AGENTS.md` 写常驻指令让 AI **主动** `x-kb scenarios` 召回——靠提示词强度、可能漏，仅在**装不了 extension** 时用。
   - 门控层面两者一致：都由 `x-kb scenarios` 在 `cli.enable:false` 时短路返回空兜底，**无需在提示词里判断 enable**；差别只在触发可靠性。
- `core/SKILLS.md` 末尾加一行指向该教程（轻交叉链，不使 setup 成为 skill）。

## 收尾

- 按 `skills-data/core/SKILLS.md` **重写 README 漂移段**（旧动词表 → 现动词全集，含新增 `skills`）。
- `topology/SKILLS.md` 与 Part B 代码同批落地，保持文档=行为。

## 已知既有问题（非本次范围）

- `tests/cli.test.mjs` 的「scenarios menu」用例**在本次改动前即失败**（stash 验证）：其 expected 只按 `category` 过滤、未过滤 per-scenario `enable:false`，而 CLI `scenarios` 经 `getEnabledScenarios` 过滤，故 example 含 `enable:false` 演示后 `14 !== 15`。根因是最近给 example 加 enable 演示时漏更新该测试，另行小修，不并入本 feature。

## 构建顺序

一个 spec、一批实现，但落地次序建议：内容源与只读 A 先（低风险）→ `writeTopologySafely` + 既有写路径改接 → `topology/SKILLS.md` 与 README 修漂收口。
