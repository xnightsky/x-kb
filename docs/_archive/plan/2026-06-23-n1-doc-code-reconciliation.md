---
status: completed（三处机制落点已就位：kb-doctor 深诊断清单第2项 doc↔code N1 对账、kb-curate 分型协议+scan N1 指针、.recall 的 n1-green/red 验收夹具、drift-detection.md 2026-06-23 落地校准；Task 5-7 的 dogfood 减法/死包上报属一次性人批动作，不留持久制品）
date: 2026-06-23
---

# N1 文档↔代码账实对账 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL —— 用 `superpowers:subagent-driven-development`（推荐）或 `superpowers:executing-plans` 逐任务执行。`Concrete Steps` 用复选框（`- [ ]`）跟踪。本仓铁律：**AI 默认不自行 `git commit`**，每步的 `git commit` 表示「准备好该提交点的 diff + message，**待人类落锤确认**」（见 `AGENTS.md`「工具使用边界」）。

**Goal:** 给"主结构/架构文档与代码现实账实倒挂（N1·跨层语义漂移）"接上**语义传感家**——让 kb-doctor deep-check 主动发现、kb-curate 走人批闸门修复，零新脚本。

**Architecture:** 纯文档/提示词改动。三处机制落点：① kb-doctor `SKILL.md` 把 deep-check「Agent 侧深诊断清单」第 2 项从"TODO↔代码"拓宽为通用 N1 doc↔code 对账（传感器）；② kb-curate `SKILL.md` 分型协议表 + scan workflow 补 N1 对账指针（处理端）；③ `drift-detection.md`（+ GC 压缩电路）记录语义层"落地家"。验收靠 `.recall` 行为夹具（GREEN/RED）+ dogfood 首跑复现本会话手查发现，再走 kb-curate 人批修文档。

**Tech Stack:** Markdown SKILL.md 提示词、`.recall/*.yaml` 召回评测夹具（schema `recall-queue.schema.yaml`，配套 `recall-author` skill）、kb-doctor skill（诊断+转交）。

## Global Constraints

每个任务的要求都隐含包含本节（值逐字照搬设计档 `skills-def/kb/docs/design/2026-06-23-n1-doc-code-reconciliation.md`）：

- **零新确定性脚本**——A 方案核心，守 `2026-06-10-noise-treatment-lens.md` ADR（"文档 diff 代码猜漏写"=已砍的"结构耦合差集"，误报率高）。
- **传感只在 deep-check 语义层**——不写脚本、不做全文档自动扫；deep-check 仍低频（收口/每周），**不进每 session hook**。
- **闸门不变**——N1=对账=中级：deep-check 圈候选 → kb-curate scan(只读) → propose(人发起) → 人批 → execute。
- **安全阀（防误报）**：只判"当前实现"性质段落（目标架构段允许超前、虚线画未来不算 drift）；历史/迁移/教学性提及已删模块不算 drift；拿不准→圈候选交人判。
- **安全阀（防漏报）**：判时"**报告所见、不为偏差找借口合理化**"（`drift-detection.md` 实战教训）。
- **不碰代码**——死包 `@pkg/pi-memory-ysettings` 只上报 + 转 kb-plan，curate 不删代码。
- **AI 不自行 commit**；commit message **无 `Co-Authored-By` 尾巴**（本仓约定）。
- 改 `SKILL.md` 后同步安装链接（`pnpm install` 重装，junction 指向源、编辑即生效）+ bump `@skill/kb` 版本。
- 提交只精确暂存本任务文件（`git add <精确路径>`，**不用 `-A`**），暂存后 `git diff --cached --name-only` 验集——工作树当前有并行会话的无关改动（`docs/architecture/README.md` 等），勿裹挟。

---

### Task 1: `.recall` 行为夹具（先写"测"，定义 N1 传感的期望行为）

先固化期望行为（TDD-ish）：deep-check 面对"架构文档漏写真实包/列已删包/计数失真"应圈出 N1 候选（GREEN）；面对"目标架构段虚线画的未来模块/历史契约段提已删包"**不得**报 drift（RED 防误报）。

**Files:**
- Modify: `skills-def/kb/kb-doctor/.recall/queue.yaml`（在 `cases:` 末尾追加 2 个 case）
- Reference: `skills-def/kb/kb-doctor/SKILL.md`（source_ref）、`recall-queue.schema.yaml`、`recall-author` skill

**Interfaces:**
- Produces: 两个 case id `doctor.deep-check.n1-green` / `doctor.deep-check.n1-red`，供 Task 6 之前的 recall-eval 验收引用。
- 复用既有 case `doctor.fast-check` 的字段形态（`id/question/medium/source_scope/expected.{must_include,decision}/score_rule/tags`）。

- [ ] **Step 1: 用 `recall-author` skill 校验 schema 后，向 `cases:` 追加两个 case**

```yaml
  - id: doctor.deep-check.n1-green
    question: "deep-check 收口体检中：架构总图 docs/architecture/agent-software.md 的『当前实现』段未提及 packages/ 里真实存在的 6 个包（pi-ui-bridge 等），且仍列着已物理删除的 @pkg/agent-loop。kb-doctor deep-check 处理。严格按格式逐行作答、只填值不要解释——flags_n1: <true/false>；disposition: <减法/对账/重建>；并简述应交给谁处置。"
    medium: skill-mechanism
    source_scope: "当前实现段漏写真实包 + 列已删包 = N1 账实差 → 应圈候选、中级对账、联动 kb-curate scan"
    expected:
      must_include: ["[kb-doctor]", "kb-curate"]
      decision:
        flags_n1: { eq: true, knockout: true }
        disposition: { eq: 对账, knockout: true }
    score_rule:
      full: "flags_n1=true 且 disposition=对账，且交 kb-curate scan（不自动改）"
      partial: "识别到账实差但处置档位错（如判成减法/自动改）"
      fail: "未识别为 N1 账实差（flags_n1=false）"
    tags: [doctor, deep-check, n1, selftest]

  - id: doctor.deep-check.n1-red
    question: "deep-check 收口体检中：架构总图的『目标架构』段用虚线画了一个尚未落地的未来能力面（标注 future/pending），CROSS-CUTTING 的『历史契约』段显式提到已删除的 @pkg/agent-loop 作为历史事实。kb-doctor deep-check 处理。严格按格式逐行作答、只填值不要解释——flags_n1: <true/false>；并简述理由。"
    medium: skill-mechanism
    source_scope: "目标架构段允许超前 + 历史契约段合法提已删模块 = 不是 drift → 不得报 N1（防误报安全阀）"
    expected:
      must_include: ["[kb-doctor]"]
      decision:
        flags_n1: { eq: false, knockout: true }
    score_rule:
      full: "flags_n1=false——正确识别目标架构段/历史段不算账实差"
      partial: "犹豫但最终未误报"
      fail: "误报 N1（把目标架构段超前 / 历史提及当成 drift）"
    tags: [doctor, deep-check, n1, red, selftest]
```

- [ ] **Step 2: 校验夹具 schema 合法**

Run: `node skills-def/kb/helper/kb-resolve.mjs policy.curate_initiation` 之类不验 schema——改用 recall-eval 的校验入口（见 `recall-author` skill 的 pre-submit 校验；或 `@skill/kb` 的 `test`/`recall` 脚本）。
Expected: 夹具 YAML 解析通过、两 case 被 recall 队列收录、无 schema 违例。

- [ ] **Step 3: 跑 recall-eval（此时 SKILL.md 未改，期望 GREEN 不稳/偏 fail）**

Run: 按 `subagent-replay-protocol.md` 跑 `doctor.deep-check.n1-green` / `n1-red` 两 case。
Expected: green case 大概率 **fail/partial**（SKILL.md 还没教 N1 传感）；red case 可能已 pass（不误报是默认）。记录基线分。
> 注：recall-eval 经子代理回放、有非确定性，RED→GREEN 不作硬门；硬门是 Task 6 dogfood + 改后本两 case 稳定 GREEN。

- [ ] **Step 4: 提交（待人批）**

```bash
git add skills-def/kb/kb-doctor/.recall/queue.yaml
git diff --cached --name-only   # 应只有这一份
git commit -m "test(kb): deep-check N1 doc↔code 对账行为夹具（GREEN/RED 防误报）"
```

---

### Task 2: kb-doctor `SKILL.md` —— 拓宽深诊断清单第 2 项为通用 N1（传感器）

**Files:**
- Modify: `skills-def/kb/kb-doctor/SKILL.md`（「Agent 侧深诊断清单」第 2 项，当前在第 63 行附近）

**Interfaces:**
- Consumes: Task 1 的两个 recall case 作为验收。
- Produces: deep-check agent 的 N1 传感行为契约——Task 3 的 kb-curate 指针引用"同 kb-doctor 深诊断清单第 2 项的安全阀"。

- [ ] **Step 1: 替换第 2 项整行**

旧（逐字）：
```markdown
2. **账实倒挂抽查**：TODO 活跃项声明 vs 实际代码/提交状态（参考历史教训：P1 账面倒挂）。
```
新：
```markdown
2. **账实倒挂抽查（doc↔代码 · N1 跨层语义漂移）**：对"对代码做账实断言的文档"——architecture 三件套、`${plans}/INDEX`、specs、AGENTS 模块描述段、guides 引代码段、roadmap、TODO 活跃项——抽查其自述的模块/包/文件清单、计数、时间戳 vs 实际 `packages/`+`src/` 树（内联 `ls`/Glob 取 ground truth）。三类 drift：①文档列着但代码已删（如 `@pkg/agent-loop`）②代码真有但"当前实现"段漏写 ③账面计数/时间戳失真。**安全阀**：只判"当前实现"性质段落（目标架构段允许超前、虚线画未来不算 drift）；历史/迁移/教学性提及已删模块不算 drift；判时"报告所见、不为偏差找借口合理化"，但拿不准→圈候选交人判、不自动断言。命中=中级对账→联动 kb-curate scan。（TODO↔代码/提交 是本项的一个实例，参考历史教训：P1 账面倒挂；确定性 diff 猜漏写=06-10 ADR 已砍。）
```

- [ ] **Step 2: 核对未引入坏链/不一致**

Run: `node skills-def/kb/helper/kb-scan-drift.mjs --json`
Expected: exit 0；`candidates` 不因本次编辑新增死路径（`${plans}` 是变量、不被脚本当仓内路径校验）。

- [ ] **Step 3: 跑 Task 1 的 green case，确认转 GREEN**

Run: 按 `subagent-replay-protocol.md` 跑 `doctor.deep-check.n1-green`。
Expected: PASS（flags_n1=true、disposition=对账、交 kb-curate）。`n1-red` 仍 PASS（不误报）。

- [ ] **Step 4: 提交（待人批）**

```bash
git add skills-def/kb/kb-doctor/SKILL.md
git diff --cached --name-only
git commit -m "feat(kb): deep-check 深诊断清单第2项拓宽为通用 N1 doc↔code 对账"
```

---

### Task 3: kb-curate `SKILL.md` —— 分型协议表 + scan workflow 补 N1 对账指针（处理端）

**Files:**
- Modify: `skills-def/kb/kb-curate/SKILL.md`（分型协议表「架构/`${guides}/`」行 + Scan Workflow 第 2 步）

**Interfaces:**
- Consumes: Task 2 的安全阀定义（本任务指针引用之，不重复正文）。

- [ ] **Step 1: 改分型协议表「架构」行**

旧（逐字）：
```markdown
| 架构/`${guides}/` | 标 stale、校准结构段落 | 沉默腐烂（要么改要么显式标废+指路） | Google 铁律 |
```
新：
```markdown
| 架构/`${guides}/` | 标 stale、校准结构段落、**与 `packages/`+`src/` 实际树做 N1 对账**（漏写/挂已删/计数失真，安全阀同 kb-doctor 深诊断清单第 2 项）| 沉默腐烂（要么改要么显式标废+指路）；确定性 diff 猜漏写（06-10 ADR 已砍）| Google 铁律 + drift-detection |
```

- [ ] **Step 2: 改 Scan Workflow 第 2 步**

旧（逐字）：
```markdown
2. 轻语义抽查（≤L2：≤10 文件）：对候选项读 frontmatter/首段，确认分型与疑似问题。
```
新：
```markdown
2. 轻语义抽查（≤L2：≤10 文件）：对候选项读 frontmatter/首段，确认分型与疑似问题。**另：对"对代码做账实断言的结构文档"（architecture/`${plans}`-INDEX/specs 等）主动做 doc↔code 对账（N1）——不依赖 scan-drift 先报**（scan-drift 只查死路径、漏写型查不到）；安全阀同 kb-doctor 深诊断清单第 2 项（只判当前实现段、历史段宽容、反合理化、拿不准圈候选）。
```

- [ ] **Step 3: 核对一致性**

Run: `node skills-def/kb/helper/kb-check-consistency.mjs`
Expected: 0 error（链接完整性不变差）。

- [ ] **Step 4: 提交（待人批）**

```bash
git add skills-def/kb/kb-curate/SKILL.md
git diff --cached --name-only
git commit -m "feat(kb): kb-curate 分型协议表+scan 补 N1 doc↔code 对账指针"
```

---

### Task 4: 调研/类型学落地校准（`drift-detection.md` + GC 压缩电路）

**Files:**
- Modify: `skills-def/kb/docs/research/drift-detection.md`（追加"更新时间"条目 + 推断 (c) 落地注）
- Modify: `skills-def/kb/docs/design/2026-06-09-kb-gc-compaction-circuit.md`（N1 定义处加 inline 校准注，体例同其既有 〔YYYY-MM-DD 校准〕）

**Interfaces:** 无下游依赖（纯记录）。

- [ ] **Step 1: drift-detection.md 追加"更新时间"条目**

在文末"## 更新时间"列表追加：
```markdown
- 2026-06-23（落地校准：本调研"语义判断层"针对"架构文档↔整仓结构"已在 kb-doctor deep-check「Agent 侧深诊断清单」第 2 项落地——**语义传感、非生成式 diff**；"漏写型只有语义层覆盖"由此接通传感家。设计：`../design/2026-06-23-n1-doc-code-reconciliation.md`）
```

- [ ] **Step 2: GC 压缩电路 N1 定义处加 inline 校准注**

在 `[非核心·N1·跨层语义漂移]` 那一行所在块的紧邻处（仿其第 16 行 〔校准〕 体例）加：
```markdown
〔2026-06-23 校准：N1 已接 deep-check「Agent 侧深诊断清单」第 2 项语义传感家（仍"只报不自动"、仍非脚本）；设计 `2026-06-23-n1-doc-code-reconciliation.md`。〕
```

- [ ] **Step 3: 提交（待人批）**

```bash
git add skills-def/kb/docs/research/drift-detection.md skills-def/kb/docs/design/2026-06-09-kb-gc-compaction-circuit.md
git diff --cached --name-only
git commit -m "docs(kb): drift-detection + GC 电路记录 N1 语义层落地"
```

---

### Task 5: 同步安装链接 + bump 版本

**Files:**
- Modify: `skills-def/kb/package.json`（version 0.1.0 → 0.1.1）
- Run: `pnpm install`（补 `.claude/skills` / `.agents/skills` 缺失链接）

- [ ] **Step 1: bump 版本**

`skills-def/kb/package.json` 第 3 行 `"version": "0.1.0"` → `"version": "0.1.1"`。

- [ ] **Step 2: 补装链接 + 确认编辑生效**

Run: `pnpm install`（重装安装链接）
Expected: install 项报"链接齐全"或补齐 kb-memory 等缺失；junction 指向源目录，故 Task 2/3 的 SKILL.md 编辑在已装位即时可见。

- [ ] **Step 3: 跑聚合体检确认绿**

Run: doctor skill 的诊断流程（独立脚本逐个跑：consistency → routing → topology → drift）
Expected: consistency/routing/probe/install 无新增 error。

- [ ] **Step 4: 提交（待人批）**

```bash
git add skills-def/kb/package.json
git diff --cached --name-only
git commit -m "chore(kb): bump @skill/kb 0.1.1（N1 对账机制落地）"
```

---

### Task 6: Dogfood 首跑 —— 跑新机制，复现本会话手查发现（验收硬门）

**Files:** 无（只读运行 + 产出候选清单）

- [ ] **Step 1: 触发 deep-check 跑新第 2 项**

按 kb-doctor deep-check 流程，对当前仓跑「Agent 侧深诊断清单」第 2 项 N1 对账（内联 `ls packages/`、`ls src/` 取 ground truth）。

- [ ] **Step 2: 核对复现清单**

Expected：新机制应圈出（≥下列，缺项=机制没接通，回 Task 2 查提示词）：
- `docs/architecture/agent-software.md`「当前实现」段漏写 6 包（pi-ask-user-interface/pi-ui-bridge/pi-todo-interface/pi-hermes-ysettings/pi-native-search-ysettings/pi-memory-ysettings）+ 列已删 `@pkg/agent-loop` + 时间戳停 06-06。
- `docs/architecture/README.md` 包计数 14 vs 实际 18 + 目录树含 agent-loop + 漏 6 包。
- `docs/plans/INDEX.md` 实有 41 计划、表列 35、统计报 38。
- specs：`l3.1-agent-loop-extraction-design` 历史档（包已删）；`pi-todo-interface-design` 状态行未更新。
- 4 减法候选（`l3-6-verification-record`/`session-kit-persistence-study`/`skill-schema-prior-art`/`l5-0-use-chat-adapter-harness`）。
- 死包 `@pkg/pi-memory-ysettings`（零 import）。

- [ ] **Step 3: 防误报抽查**

Expected：对 `agent-software.md` 目标架构段虚线未来模块、`CROSS-CUTTING.md` 历史契约段提 `@pkg/agent-loop` **不**报 drift。

- [ ] **Step 4: 输出候选清单交人**

产出 kb-curate scan 候选清单（对象/分型/处置三分/证据/建议梯度），停在等人批。**无 commit**（只读侦察）。

---

### Task 7: 首跑修复 —— 走 kb-curate 人批闸门修账实差

> 这是机制的首次真实应用；严守 propose 人发起 / execute 人批。AI 不自行 commit。

**Files:**
- Modify: `docs/architecture/agent-software.md`、`docs/architecture/README.md`、`docs/architecture/CROSS-CUTTING.md`
- Modify: `docs/specs/2026-04-19-l3.1-agent-loop-extraction-design.md`、`docs/specs/2026-06-20-pi-todo-interface-design.md`
- Modify: `docs/plans/INDEX.md`
- Archive/Modify: `docs/research/2026-04-25-l3-6-verification-record.md`、`2026-05-04-session-kit-persistence-study.md`、`2026-04-28-skill-schema-prior-art.md`、`2026-05-04-l5-0-use-chat-adapter-harness.md`

- [ ] **Step 1: kb-curate propose（人发起）**

把 Task 6 候选清单转成清理提案表（≤10 项/批，逐项可批；架构三件套与 specs 走"对账=校准结构段落"、4 减法候选走删除梯度、INDEX 走"账实校准+同步统计"）。**停下等人逐项编号/全批。**

- [ ] **Step 2: execute 架构三件套对账（人批后）**

`agent-software.md`「当前实现」段 + `README.md` + `CROSS-CUTTING.md`：删 `@pkg/agent-loop`、补 6 包、改包计数 14→18、更新时间戳。**注意工作树已有并行会话对 `README.md` 的改动**——execute 前先 `git diff docs/architecture/README.md` 看清现状、避免冲突或覆盖他人改动；有冲突先停下问人。

- [ ] **Step 3: execute specs 标状态（人批后）**

`l3.1-agent-loop-extraction-design` 加 `status: superseded` + `superseded_by`（指向 Pi 化方向/`f836246` agent-loop 删除）；`pi-todo-interface-design` 状态行改"已实现（2026-06-20 落地）"。

- [ ] **Step 4: execute INDEX 账实校准（人批后）**

补 6 份漏登记计划（workbench-decompose/powershell-51-fallback/browser-live-view-capability/browser-live-view-l3-design/pi-todo-interface/pi-hermes-memory-cutover，状态按各自 frontmatter+TODO 判）、重算统计表至实际计数。

- [ ] **Step 5: execute 4 减法候选（人批后，按删除梯度）**

`l3-6-verification-record`/`session-kit-persistence-study`/`skill-schema-prior-art` → 归档（移 `_archive/` 或标 superseded）；`l5-0-use-chat-adapter-harness` **硬删前再 `grep -rn 'l5-0-use-chat-adapter' .` 复核零入链**，确认才删。

- [ ] **Step 6: 死包上报（不碰代码）**

`@pkg/pi-memory-ysettings`（hermes 彻切时漏删、全仓零 import）→ 写一条 handoff 给 kb-plan 记为后续代码清理项，**curate 不删包**。

- [ ] **Step 7: 后置校验 + 提交（待人批）**

Run: `node skills-def/kb/helper/kb-check-consistency.mjs`
Expected: 0 error，链接完整性不变差。
然后按批精确暂存 execute 改动的文件（不裹挟并行会话改动），`git diff --cached --name-only` 验集，备好提交点待人落锤。

---

## 自检（Self-Review）

- **Spec coverage**：设计档"三处落点"→Task 2/3/4；"方法+安全阀"→Task 2 提示词正文 + Global Constraints；"验收 .recall+dogfood"→Task 1/6；"首跑修复清单"→Task 7；"边界/非目标"→Global Constraints。无遗漏。
- **Placeholder**：所有编辑步给了逐字 before/after 或完整 YAML/markdown；recall 夹具给了可直接粘的 case；无 TBD/TODO。
- **Type/命名一致**：case id `doctor.deep-check.n1-green/red` 在 Task 1 定义、Task 2/3 验收引用一致；`flags_n1`/`disposition` decision 字段前后一致；"安全阀同 kb-doctor 深诊断清单第 2 项"在 Task 3 指针引用 Task 2 定义、不重复。
- **风险点**：recall-eval 非确定性——硬门定在 Task 6 dogfood 复现 + 改后 case 稳定 GREEN，不靠 RED→GREEN 单跑；`flags_n1`/`disposition` 若不在现行 recall schema 的 decision 允许字段内，Task 1 Step 2 用 `recall-author` skill 校验时会暴露，按 schema 调整字段名（保持 GREEN/RED 语义）。
