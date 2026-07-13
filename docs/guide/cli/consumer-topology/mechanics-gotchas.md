# 机制卡点：手编增量的坑与操作纪律

逐条给可操作结论，都指到具体源码行，方便复核。

## 坑 1 · 业务正文用 `payload` 内联，别用 `path`

`kind:prompt` 节点二选一：`payload`（内联字符串）或 `path`（文件路径），不能同时给（`cli/lib/kb-topology.mjs` `validateTopologySchema` 的 `cli.nodes` 块，第 219–226 行）。

**消费方一律用 `payload`。** 原因：`path` 的相对基准是 **x-kb 安装根**，不是你的消费仓——它够不到你本地的业务文档。所以业务正文直接内联进 `payload`：

```yaml
cli:
  nodes:
    business-fix:
      kind: prompt
      payload: "本仓缺陷修复步：先复现定位再改；改完按本仓手段回归；过门禁才算修复。"
```

要引本地文件内容，就把内容抄进 `payload`，或让 `payload` 写成一句「去读 `docs/xxx.md`」的指令（正文由 AI 现场读），别指望 `path` 帮你 include。

## 坑 2 · 没有 `scenario add` 动词——场景只能手编

x-kb 的配置写动词**只有两个族**：`x-kb chain add|edit|rm`（改 `cli.flow.machines`）和 `x-kb node add|edit|rm`（改 `cli.nodes`）。**没有 `scenario add`**（`cli/kb-cli.mjs` 的分发只认 `chain`/`node`；`cli/commands/kb-topology-config.mjs` 也只实现这两族）。

而消费方**最主要的增量恰恰是场景 alias**（`cli.scenarios`）——它没有任何写动词。所以你至少有一半增量绕不开手编。既然场景必须手编，索性整份文件都手编，保持一套一致的编辑模型（还能保留注释）。

## 坑 3 · 写动词对「跨仓增量文件」用不了

就算是 `node`/`chain` 那两族能改的段，跨仓消费方也**别用写动词**，有两条硬伤：

1. **写动词校验不展开 extends**。它校验的是 `parseYaml(candidate)`——**未合并 base 的裸增量**（`cli/commands/kb-topology-config.mjs` 第 179、373 行 → 第 185、379 行 `validateTopologyExtended`）。你的 machine 里串了 `kb-recall`/`kb-plan`，但增量的 `cli.nodes` 里没有它们，于是 `isValidHopNode` 判 `kb-` 前缀且非成员 → **报「未知节点」拒写**（`cli/domain/kb-topology-validate.mjs` `isValidHopNode` 第 26–31 行）。而只读的 `x-kb validate` 先展开 extends 再校验（[`config-model.md`](config-model.md)），能认出 base 节点——这才是消费方该用的校验。
2. **`node rm` 够不到 base**。它按**消费仓自己的 repoRoot** 拼 `baseTopologyPath = <repoRoot>/.kb-topology.base.yaml`（`cli/lib/kb-topology.mjs` 第 87 行）去读必需节点清单（`getNodeIds` 取 base 的 `cli.nodes` 段，`cli/commands/kb-topology-config.mjs` 第 356 行），可这个文件在消费仓里**根本不存在**（base 在 x-kb 安装根）→ 读失败退出。

> 结论：消费方的运行时文件是 `extends` 增量，天生不适配「就地全量校验」的写动词。统一手编。

## 操作纪律 · 手编 + 快照备份 + 只读校验

固定三步走：

```bash
# 1. 改前快照（非 git 托管的运行时文件，覆盖前留一份）
cp .kb-topology.yaml .kb-topology.yaml.bak-$(date +%Y%m%d-%H%M%S)

# 2. 手编 .kb-topology.yaml（加场景 / 填槽 / 建 flow）

# 3. 只读校验（展开 extends 校验合并后的整体）
x-kb validate
```

这个 `.bak-<YYYYMMDD-HHmmss>` 命名不是拍脑袋——它复刻 x-kb 自己的安全写规则：`writeTopologySafely` 在目标**非 git 托管**（`git ls-files --error-unmatch <file>` 判定，`cli/lib/kb-topology-write.mjs` 第 23–29 行）时，覆盖前快照 `<path>.bak-<时间戳>`（第 52–61 行）。运行时文件默认 gitignore，正好落这条分支。手编时你替 CLI 补上这一步。

## 冷知识 · route_to / category 的校验都很宽

手编时不用怕这两处卡你，但要知道边界在哪：

- **`route_to` 校验很宽**（`cli/domain/kb-topology-validate.mjs` 第 145–154 行）：只对 **`kb-` 前缀** 的 id 强制「必须是成员」；非 `kb-` 前缀（你的自定义节点 id、machine id）一律放行。所以 `route_to: sense-implement`（machine id）、machine 里的 `prefetch-recall`（自定义节点）都自由通过。`route_to` 指到一个 `flow.machines` 的 id 时，`resolveChainTemplate` 会把它展开成多跳链。
- **`category` 无枚举校验**：随便起（`任务型`/`分析型`…），校验不管。唯一被特判的是 `短路型`——它被 `getL0Ids`（第 178–182 行）挑出来当 L0 短路场景。普通业务场景别用 `短路型`。

> 宽校验是双刃：拼错一个自定义节点 id 不会被 `validate` 抓（因为非 `kb-` 前缀放行），但会在 `x-kb scenario` 展开时体现为一个 `[?·披露]` 的空节点。展开自查一眼比只看 validate 更靠谱。
