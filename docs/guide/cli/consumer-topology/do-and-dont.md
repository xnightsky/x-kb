# 设计原则：不加转发节点，只做三种正确增量

这是本册的灵魂章。配置动作都不难，难在**分清「该加什么」和「加了纯属多余」**。

## 反模式：别加 1:1 转发节点

最常见的过度构建，是给某个 skill 造一条 `场景 → 节点 → "去用 skill X"` 的转发链：

```yaml
# ✗ 反模式：纯多余指针
cli:
  nodes:
    use-my-linter:
      kind: prompt
      payload: "本任务请使用 my-linter skill 检查代码。"   # ← 这句话本身就是 my-linter 的 description 该说的
  scenarios:
    - id: lint-code
      route_to: use-my-linter
```

**为什么多余**：一个 skill 靠自身 `description`/`SKILLS.md` 就会被 AI 自召回。你再立一个「指向它」的节点，等于在召回系统之上叠一层手写指针——skill 改名/改职责时它不同步，纯负担。x-kb 的分工底线是「触发/选路归 AI，CLI 只摆确定性菜单」（见 [`../concepts.md`](../concepts.md)），转发节点恰好越界去替 AI 做召回判断，还做得更差。

> 判据：如果一个节点的 `payload` 只是「去用某个 skill」，删掉它——那个 skill 自己会被召回。节点该承载的是**流程编排里的一步业务判断**，不是「指向另一个能力」的书签。

## 该做的三件事

消费方增量的正当价值全在这三件事，都是把 base 的编排能力**接出来、填满、织进去**。

### a. 场景 alias（index）——把藏起来的多跳链搬进菜单

base 有 12 条命名多跳链（`cli.flow.machines`），但 **13 个路由场景的 `route_to` 全是单跳直达节点**，没有一个指向 machine id（见 [`../concepts.md`](../concepts.md)「`route_to` 三态」一节）。也就是说：**base 的多跳编排链，光看场景菜单是看不见的。**

消费方 alias 的关键价值就在这：用领域措辞起一个 `cli.scenarios` 入口，把 `route_to` 指向 base 的**命名链 id**，等于把一条连续编排搬进了场景菜单。

```yaml
cli:
  scenarios:
    - id: upstream-integration               # 你的领域措辞
      label: "上游接入 / 端到端联调"
      category: 任务型
      route_to: sense-implement               # → 一条多跳 flow（下面 c 自建），展开即多跳链
```

`route_to` 指向 machine id 时，`x-kb scenario <id>` 会经 `resolveChainTemplate`（`cli/domain/kb-topology-resolve.mjs` 第 48–52 行）把它展开成完整线性链。alias 是**纯索引**——不新增能力，只把已有能力用你听得懂的话接出来。

### b. 填实 base 的抽象业务槽

base 的 flow 里埋了一批**抽象槽位**：`business-implement` / `business-fix` / `business-spike` / `external-sources` / `comparison-matrix` / `external-sources-cross` / `persist`。它们只出现在 `flow.states`，**没在 base 的 `cli.nodes` 注册表里登记**（base 的 `cli.nodes` 只有 9 个 `kb-*` 节点；base 另在 root `skills` 给这 9 个配了 `sub_modes`/`gates`）。

后果：`x-kb scenario` 展开这些槽时，节点 kind 取不到，显示 `[?·披露]`（`cli/commands/kb-topology-scenarios.mjs` 第 120、125 行——`nodes = topology.cli?.nodes`、`kind = node.kind ?? '?'`）——一个等着被填的空位。

消费方在自己的 `cli.nodes` 里用**同名 id** + `kind:prompt` + 业务 `payload` 登记，就把业务正文**插进了原有流程**，展开随之变 `[prompt·披露]`：

```yaml
cli:
  nodes:
    business-implement:          # ← 与 base flow 里的槽同名
      kind: prompt
      payload: "本仓业务实现步：落到相应 <domain-skill>，并守其领域纪律（契约/门禁/回归等正文）"
```

这不是新建流程，是**给 base 已经画好的流程骨架填肉**。base 决定「实现步在链里的哪个位置」，你决定「实现步在你这仓具体干什么」。

### c. 自建 flow——织入 base 链没有的步骤

有些步骤 base 链里根本没有（比如「进 plan 前先用某个历史召回工具/脚本预取既有设计与实现」）。这类步骤没有现成槽可填，得自建 `cli.flow.machines`，把三种节点按序串起来：

```yaml
cli:
  flow:
    machines:
      - id: sense-implement
        name: 感知→实现
        initial: kb-recall
        states:
          kb-recall:          { next: prefetch-recall }     # base 元节点
          prefetch-recall:    { next: biz-implement }       # 你的自定义节点（前置召回）
          biz-implement:      { next: kb-plan }             # 填实的 base 槽
          kb-plan:            { final: true }               # base 元节点
```

一条自建链里能自由混用：**base 元节点**（`kb-recall`/`kb-plan`，白拿）＋ **填实的业务槽**（上面 b）＋ **纯自定义节点**（`prefetch-recall`，base 完全没有的步）。串好后，用场景 alias（上面 a）route 到它，整条链就出现在菜单里、展开可逐跳执行。

## 三件事怎么组合

它们是一套连招，不是三选一：**c 自建链**把步骤排好序，其中的空位用 **b 填实**，最后用 **a 场景 alias** 把整条链接进菜单。一份完整落地的连招逐段拆解见 [`worked-example.md`](worked-example.md)。
