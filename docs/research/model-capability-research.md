---
title: 模型能力评估
status: living
last_verified: 2026-08-07
---

# 模型能力评估

> 本文只回答“如何评估模型能力”，范围止于评估方法、证据与结论表达。

## 结论摘要

模型能力评估不是查一次排行榜，而是围绕目标工作负载组合多类证据：

1. 用第三方评测平台建立候选集和能力概览；
2. 用厂商官方资料确认模型与端点的硬边界；
3. 回到原始 benchmark 核对任务、数据、评分和测试条件；
4. 用目标工作负载做同条件、可重复的实测；
5. 输出带日期、适用范围、置信度和失效条件的判断。

Artificial Analysis 是第一类证据的一种玩法，适合横向筛选，不是模型能力的唯一真相源。

## 一、先定义评估对象

“模型”不是一个足够精确的评估对象。至少需要同时记录以下五项：

| 对象 | 要记录什么 | 为什么 |
| --- | --- | --- |
| model | 精确 model id、版本或发布日期 | 同系列模型可能能力不同 |
| endpoint | 提供方、区域、API 版本 | 同一模型在不同端点的性能和可用能力可能不同 |
| reasoning | 推理档位、temperature、token 上限 | 配置会影响质量、成本和延迟 |
| harness | 系统提示、工具集、权限、最大步数、重试 | Agent 表现是模型与运行环境的共同结果 |
| workload | 任务类型、输入规模、成功标准 | 能力判断必须对应实际用途 |

例如，不能把“某模型在高推理档位、带工具 harness 下的成绩”写成“该模型默认就有这个能力”。

Artificial Analysis 的性能方法也区分模型与实际推理端点，并测量吞吐、首 token 延迟等端点表现。引用这些数据时，应保留测试时间与条件。[Artificial Analysis Performance Benchmarking](https://artificialanalysis.ai/methodology/performance-benchmarking)

## 二、能力维度

评估维度应由 workload 决定，不默认追求一个综合总分。

| 维度 | 典型问题 | 常见指标 |
| --- | --- | --- |
| 推理 | 能否完成多步、约束密集的问题 | 任务成功率、步骤正确率 |
| 知识与事实性 | 能否正确回答并在未知时克制 | 准确率、幻觉率、拒答校准 |
| 指令遵循 | 能否满足格式、顺序和禁止项 | 约束满足率、违规率 |
| 编码 | 能否生成、理解和修改代码 | pass@1、测试通过率 |
| Agent 能力 | 能否规划、调用工具并完成长任务 | 端到端成功率、工具错误率 |
| 长上下文 | 能否从长输入中检索并推理 | 不同位置和长度下的正确率 |
| 多语言/多模态 | 能否处理目标语言和输入模态 | 分语言、分模态成绩 |
| 效率 | 达成相同结果需要多少资源 | 成本、token、延迟、吞吐 |
| 稳定性 | 重复运行是否得到一致结果 | 均值、方差、置信区间、失败分布 |

综合指数只是一种压缩表达。真正做选择时，应优先查看与 workload 直接相关的分项。

## 三、证据组合

```mermaid
flowchart LR
    A[目标 workload] --> B[第三方横向筛选]
    B --> C[厂商官方资料]
    C --> D[原始 benchmark 核验]
    D --> E[目标任务实测]
    E --> F[带置信度与时效的结论]
```

### 1. 第三方评测平台

用于快速建立候选集、发现相关 benchmark、比较质量与效率。它提供的是统一条件下的外部观测，不自动等于目标 workload 的结果。

### 2. 厂商官方资料

用于确认上下文长度、输入模态、工具调用、结构化输出、推理参数、弃用计划和已知限制。官方资料可以确认产品事实，但不能代替独立效果评测。

### 3. 原始 benchmark

需要核对：

- 数据集测了什么、没有测什么；
- prompt、工具、最大步数和采样参数；
- pass@1、部分分、LLM judge 或程序验证器的差别；
- 题目数量、重复次数和置信区间；
- 数据污染、饱和与版本过旧风险；
- 结果针对 model、endpoint 还是完整 agent variant。

### 4. 目标任务实测

候选模型应在同一 workload、同一 harness 和相同成功标准下重复运行。至少记录：

- 成功率及失败类型；
- 运行次数与波动；
- token、成本和耗时；
- 工具错误、重试和人工介入；
- 实际配置与日期。

外部 benchmark 与目标任务结论冲突时，优先采用可复现的目标任务证据，并说明差异可能来自哪些测试条件。

## 四、玩法：Artificial Analysis

### 适合解决什么

- 快速了解当前模型和 endpoint 候选；
- 横向比较 intelligence、coding、agentic、价格和性能指标；
- 查看综合指数由哪些 benchmark 构成；
- 找到值得继续深读的原始评测。

Artificial Analysis 将 capability index 拆成组成评测，并明确说明指数存在局限，未必直接适用于每个具体用例。因此应查看分项与方法，而不是只看总分。[Capability Indices Methodology](https://artificialanalysis.ai/methodology/capability-indices)

### 操作步骤

1. **先写 workload**：明确任务、输入、工具环境、成功标准和成本约束。
2. **选相关分项**：只选择与 workload 有可解释关系的 capability index 或 benchmark。
3. **锁定评估对象**：记录 model、endpoint、reasoning、harness 与访问日期。
4. **读当前 methodology**：记录指数版本、组成数据集、权重、prompt、重复次数、scoring 和版本历史。Artificial Analysis 会调整评测组合与权重，旧版结论不能无条件沿用。[Intelligence Benchmarking Methodology](https://artificialanalysis.ai/methodology/intelligence-benchmarking)
5. **做可迁移性判断**：逐项说明 benchmark 与 workload 的相似点、差异和未覆盖能力。
6. **形成短名单**：保留少量候选，并标明选择理由与证据日期。
7. **回到目标任务实测**：用相同条件验证短名单，不直接把平台排名写成最终结论。

### 不能怎么用

- 不能只凭综合分判断模型适用性；
- 不能混合不同 endpoint、reasoning 或 harness 后归因给模型本体；
- 不能把历史榜单、搜索摘要或截图当作当前事实；
- 不能用第三方 benchmark 替代目标任务实测；
- 不能忽略评测版本和测试日期。

## 五、玩法：多维与反方校验

HELM 将模型评估组织为“场景 × 指标”，同时关注准确性、鲁棒性、校准和效率等维度，并显式暴露未覆盖区域。这种方法适合检查单一榜单遗漏了什么。[HELM](https://crfm.stanford.edu/helm/v1.0/)

选择 benchmark 时还应检查题集是否饱和、是否足够新、质量是否可靠、实现能否复现。HELM Capabilities 将这些因素作为能力评测质量的重要部分。[HELM Capabilities](https://crfm.stanford.edu/2025/03/20/helm-capabilities.html)

形成强结论前，主动寻找至少一种反方证据：

- 高综合分但目标任务失败的样本；
- 低成本模型在目标任务上已足够的样本；
- 更换 harness 后排名反转的样本；
- benchmark 分项与真实结果不一致的样本。

反方证据不能推翻全部评测，但能帮助限定结论的适用范围。

## 六、证据等级

| 等级 | 证据 |
| --- | --- |
| S0 | 目标 workload 的可复现实测、原始日志和程序化验收 |
| S1 | 厂商官方资料；评测机构对自身方法和数据的官方说明 |
| S2 | 官方仓库、数据集、schema 和评测实现 |
| S3 | 社区文章和经验帖，只作线索 |
| S4 | 从 benchmark 到目标 workload 的推断，必须绑定待验证项 |
| X | 来源、版本或测试条件不明，不能支撑结论 |

同一事实优先使用原始来源。关于“某平台如何评测”的事实引用该平台方法页；关于“某模型支持什么”的事实回到模型厂商资料；关于“是否适合当前任务”的结论优先使用 S0。

## 七、输出模板

```text
调研问题：
目标 workload：
候选对象：model / endpoint / reasoning / harness
评估日期：

已验证事实：
第三方评测发现：
官方能力边界：
benchmark 与 workload 的映射：
目标任务实测：
反方证据：

结论与适用范围：
置信度：
不能直接外推的点：
待验证项：
失效条件：
剩余风险：
```

结论必须是条件句。例如：“在指定 endpoint、推理档位、工具集和任务集合下，候选 A 的成功率更高”，而不是“候选 A 能力最强”。

## 八、时效与复测

`last_verified` 只表示本文的方法和引用在该日期完成核对，不表示任何模型结论永久有效。

出现下列任一事件，应重新评估：

- model id、版本、endpoint 或默认 reasoning 配置变化；
- 评测指数版本、数据集、权重、judge 或 harness 变化；
- 目标 workload、工具集或成功标准变化；
- 重复实测出现明显稳定性退化；
- 费用、延迟或可用区域改变，影响原结论成立条件。

稳定的评估方法可以在本文持续维护；具体候选模型的比较结果应保留评估日期，不把历史排名伪装成当前事实。

## 九、已验证事实、推断与缺口

### 已验证事实

- Artificial Analysis 官方方法将综合指数拆为组成评测，并公开方法限制与版本历史。
- Artificial Analysis 分别评估模型能力与推理端点性能，二者不能混为一个指标。
- HELM 使用场景和多维指标组织模型评估，支持暴露覆盖缺口。

### 推断

- Artificial Analysis 适合作为候选筛选入口，但这一适用性仍需由目标 workload 验证。
- 静态 model-id 分档会随模型、端点和评测方法变化而过时。

### 待验证项

- 形成具体候选后，逐一核对厂商官方模型资料与实际端点配置。
- 为目标 workload 定义重复次数、统计口径和最低可接受成功率。
- 验证 harness 变化是否导致候选排序改变。

### 剩余风险

- 第三方 benchmark 与目标 workload 存在不可消除的分布差异；
- LLM judge、测试 harness 和数据污染可能影响外部分数；
- API 行为、价格与默认配置变化可能让已保存结论迅速过期。

## 主要来源

- [Artificial Analysis: Capability Indices Methodology](https://artificialanalysis.ai/methodology/capability-indices)（访问：2026-08-07）
- [Artificial Analysis: Intelligence Benchmarking Methodology](https://artificialanalysis.ai/methodology/intelligence-benchmarking)（访问：2026-08-07）
- [Artificial Analysis: Performance Benchmarking](https://artificialanalysis.ai/methodology/performance-benchmarking)（访问：2026-08-07）
- [Stanford CRFM: Holistic Evaluation of Language Models](https://crfm.stanford.edu/helm/v1.0/)（访问：2026-08-07）
- [Stanford CRFM: HELM Capabilities](https://crfm.stanford.edu/2025/03/20/helm-capabilities.html)（访问：2026-08-07）
