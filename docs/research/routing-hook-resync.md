# KB 路由 Hook 再同步注入：债机制特有的调研依据

> 创建 2026-07-10。本篇是设计文档 `../design/2026-06-16-kb-routing-hook-resync-injection.md` 的**配套调研**。
>
> **research-first 命中沉淀**：长上下文注意力衰减的论文级根因（U 形位置偏置 / lost-in-the-middle / 指令稀释 / 注意力预算 / 再注入的有效形态=决策点·最大 recency·单一用途）已由 [instruction-decay-reinjection.md](instruction-decay-reinjection.md) 调研透，**本篇不重复**。resync 债机制正是那篇所述 phase-2「决策点单点再注入」的一种落地；本篇只补前者未展开、且 resync 特有的三点：①**债累加（volume-based staleness）作漂移代理**的依据；②**漂移=可控均衡**而非无界衰减，「累加→到点提醒→归零 re-arm」是否为有效控制律；③**换杠杆（L1→L2）而非加音量**、以及节流/一次性注入的依据。
>
> **源调度**：websearch ✓ · research-first ✓命中沉淀([instruction-decay-reinjection.md](instruction-decay-reinjection.md)) · deepwiki ⏭跳过(无需)

## 调研问题

1. 用「上下文体量累加」（而非语义判断「是不是 KB 动作」）作漂移 / staleness 代理，有无论文或业界依据？边界是什么？
2. 多轮漂移是无界衰减，还是可控均衡？resync 的「债越阈 → 注入把注意力拉回 → KB 同步归零 re-arm」这种控制律是否被证据支持？
3. 为什么「同通道反复弱提醒」（L1 反复喊）会失效、需要「换杠杆」（L2 直接贴真状态）？节流 / 一次性注入的依据？

## 结论摘要

1. **漂移是可控均衡，不是无界衰减（Q2 成立，强结论）**：*Drift No More? Context Equilibria in Multi-Turn LLM Interactions*（arXiv 2510.07777）把多轮漂移形式化为**逐回合 KL 散度的有界随机过程**——带 restoring force，不会无限累积，而是**稳定在有限均衡**；轻量 goal reminder 能把该均衡**整体下移**。这直接印证 resync 的设计意图：**不追求消灭漂移，只把它压在低位**——债累加到阈就注入一次「建议再入 kb-routing」把注意力拉回，KB 同步后归零 re-arm，让系统在「低漂移均衡」附近震荡。
2. **体量作漂移代理有据、但必须封顶（Q1 部分成立）**：注意力预算论（见 [instruction-decay-reinjection.md](instruction-decay-reinjection.md) Q2-2：每 token 消耗有限预算、长程 context rot）确立了「上下文体量 ≈ 注意力消耗」的定性关系；resync 以 **transcript 增量字节**做 `volume` 累加，是这一预算观的直接工程化，且**刻意与「是不是 KB 动作」解耦**——遗忘恰恰发生在「跑去做别的事」那段中间上下文。**边界**：naive 线性体量会被「读一个 7202 行 lockfile」这类单条超大消息直接冲到 L2 → 需权重曲线 / 封顶来校准（留给 Phase 5，见 `../design/2026-07-10-resync-behavior-replay-calibration.md`）。
3. **换杠杆优于加音量（Q3 成立，反方即证据）**：检索到有研究发现 **naive user-role 周期性再注入原目标块在 SW=4096 下未能恢复对提醒 span 的注意**（late textual access alone 不足以改善滞后召回）——这正是 resync「L1 弱建议与被稀释的原提示走同一通道、会被同样忽略 → L2 不再喊『去读』而是**直接把诊断真状态贴到眼前**、去掉『模型得自己选择去读』一步」的升级设计依据。防「提醒退化成噪声」的两个通用机制——**one-shot flag（每次 agent run 至多 fire 一次）+ attempt budget（可重复提醒设上限）**（见终端编码 agent 工程论文 2603.05344）——对应 resync 的**冷却窗节流** + Pi adapter「注一次即清」。

## 信源校准

- **S0**（本仓可复核）：resync 自身真测——设计文档 2026-06-16 §六 的 inject.log（`L1 tick=3 debt=9` / `L2 tick=6 debt=23`）、模型一字不差贴回注入原文、false-zero 误归零的暴露与修正、`claude -p` headless Stop hook 真 fire 自验；确定性测试 `tests/{debt,debt-hook,debt-pi}.test.mjs` 全绿。
- **S1**（论文）：[2510.07777 *Drift No More? Context Equilibria*](https://arxiv.org/abs/2510.07777)（漂移=有界随机过程 + restoring force + reminder 下移均衡）；[2603.05344 终端编码 agent 工程](https://arxiv.org/pdf/2603.05344)（one-shot flag / attempt budget 防噪，机制描述取自检索摘要，正文未全读，故该点结论标 S1↓）；lost-in-the-middle / 指令稀释 / 注意力预算的一级论文由 [instruction-decay-reinjection.md](instruction-decay-reinjection.md) 转引，本篇不重复 URL。
- **S3**（工程博客，不虚高）：role pinning（周期性把精简系统提示重注入到上下文尾部以维持有效注意力权重）、re-anchoring（检查点处用自己的话复述目标）——概念与出处见 [instruction-decay-reinjection.md](instruction-decay-reinjection.md)，强结论不单独依赖 S3。
- **一致性政策**：强结论（漂移=可控均衡的控制律）由 **S1(2510.07777) + S0(resync 真测)** 双源独立印证，不靠单一 S3。

## 发现清单

| # | 机制 / 证据 | 信源 | 对 resync 的落点 | 不能照搬 / 边界 |
|---|---|---|---|---|
| Q1-1 | 注意力预算：每 token 消耗有限预算，长程 context rot | S3（见 instruction-decay Q2-2） | `volume=增量字节` 是「体量≈注意力消耗」的工程化；与「是否 KB 动作」解耦，量的是漂移距离 | 定性关系，非精确度量；字节→债的映射需标定 |
| Q1-2 | 单条超大消息（7202 行 lockfile）可直接冲顶 | S0（resync §六 arm 走查） | 说明 naive 线性体量的失真面，佐证需权重曲线/封顶 | 封顶阈值凭经验，未标定 |
| Q2-1 | 多轮漂移=逐回合 KL 的有界随机过程，稳定于有限均衡；轻量 reminder 下移均衡 | S1 [2510.07777](https://arxiv.org/abs/2510.07777) | **核心依据**：resync 不消灭漂移、只压低均衡；「越阈注入→同步归零」是把系统拉回低漂移均衡的控制律 | 论文用合成 + 模拟任务，未在本仓 KB 债场景定量验证 |
| Q3-1 | naive 周期性再注入目标块（SW=4096）未恢复对提醒 span 的注意 | S1（检索摘要，正文未全读） | 印证 L1 同通道弱提醒会被同样忽略 → L2 换杠杆「贴真状态」 | 具体实验设置未全核，作方向性证据 |
| Q3-2 | one-shot flag（至多 fire 一次）+ attempt budget（重复提醒设上限）防提醒退化为噪声 | S1 [2603.05344](https://arxiv.org/pdf/2603.05344) | 对应冷却窗节流 + Pi「注一次即清」；升级=换杠杆不是加音量 | 机制取自摘要，阈值仍需本仓标定 |

## 已验证事实（S0 / S1）

- resync 机制在真 CC / headless `-p` / Pi `pi -p` 三处会话里 fire 并被模型接收（S0，§六 + `tests/debt*.test.mjs`）。
- 漂移在多轮交互中收敛于有限均衡而非无界发散，且轻量 reminder 可下移均衡（S1 2510.07777）。
- 「同通道反复弱提醒」的效果上限低于「换杠杆」（S1 检索证据 + resync L1→L2 设计）。

## 推断（S4，标注为推断，绑定待验证项）

- **[推断]** resync 的「债越阈→注入→归零 re-arm」等价于 2510.07777 所述「用可控 intervention 把 drift 均衡下移」的一个离散工程实例——若成立，则阈值/冷却窗即该控制律的调参面。**待验证**：需 Phase 5 behavior-replay 用本仓真会话定量拟合，才能确认理论吻合度。
- **[推断]** 以增量字节做 volume 在「读大文件」场景失真，log/分段权重可能显著改善命中率。**待验证**：Phase 5 旋钮矩阵 A/B。

## 待验证项 / 剩余风险

- 体量单位 / 权重曲线 / 高低阈值（现 8KB/24KB）/ 冷却窗的最优值 = Phase 5 behavior-replay 标定，**框架已搭、未真跑**（见 `../design/2026-07-10-resync-behavior-replay-calibration.md`）。
- 2510.07777 的均衡理论在本仓 KB 债场景的**定量吻合度未实测**——本篇只做定性对齐，不宣称已验证的参数化结论。
- 2603.05344 的 one-shot/attempt-budget 机制取自检索摘要，正文未全读；作方向性依据，不作精确阈值来源。

## 关联

- 设计真相源：[../design/2026-06-16-kb-routing-hook-resync-injection.md](../design/2026-06-16-kb-routing-hook-resync-injection.md)
- 根因调研（本篇不重复）：[instruction-decay-reinjection.md](instruction-decay-reinjection.md)
- Phase 5 标定框架：[../design/2026-07-10-resync-behavior-replay-calibration.md](../design/2026-07-10-resync-behavior-replay-calibration.md)
