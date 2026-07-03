/*
 * kb-debt-core.mjs — KB 路由债（staleness）判定纯核心 reducer，两 harness 共用同一套数学
 * @module skills-def/kb/extension/core/kb-debt-core
 * 设计依据 skills-def/kb/docs/design/2026-06-16-kb-routing-hook-resync-injection.md
 *
 * 这是纯函数：零 I/O、零随机。core 只做「债的数学」（arm / 累加 / 归零 / 阈值冷却升级）；
 * 信号「检测」（解析 transcript / messages 认出 KB 同步、量体量）是 harness 专属，放各 adapter
 * adapter 把检查点归一成 KbDebtEvent = {volume, kbSync} 后调本函数，拿 nextState 回写、拿 injection 决定注入
 *
 * ── 核心语义：计数器「休眠 → arm → 漂移 → 提醒」──────────────
 *
 *   关键：「漂移」是相对「上次 KB 同步」而言的。没 engage 过 KB，就没有可漂移的基准 → 计数器休眠、不提醒
 *   只有 KB 路由「被触发过一次」（armed），之后才开始量漂移
 *
 *   {volume, kbSync} ─► evaluateKbDebt(prevState, event)
 *      kbSync=true（本检查点检出 KB 同步/被触发）─► armed=true、kbDebt=0、reminderLevel=0、刷新 lastKbSyncTick  →  归零/arm，不注入
 *      kbSync=false 且 未 armed ─► 休眠：不累加、不注入（本会话还没 engage 过 KB，无基准）
 *      kbSync=false 且 已 armed ─► kbDebt += volume（自上次同步以来流过的上下文体量）
 *                                   └─ 债越当前档阈值 且 过冷却 且 未封顶？
 *                                        └─ 是 ─► 注入 L(reminderLevel+1)、reminderLevel++
 *                                                   L1 = 建议再读 KB（弱）  L2 = 贴真状态（kb-doctor digest）
 *                                                   封顶 L2；L3 硬闸 / L4 出环属 adapter
 *
 * @behavior 休眠（未 arm 不提醒）
 *   Given 从未检出 KB 同步 When 连续 kbSync=false Then 计数器休眠：kbDebt 恒 0、永不注入
 * @behavior arm（首次 KB 触发开启计数）
 *   Given 首个 kbSync=true When evaluate Then armed=true、刷新 lastKbSyncTick、本步不注入；之后才累加漂移
 * @behavior 漂移累加 + 阈值冷却单调升级
 *   Given 已 armed 且后续 kbSync=false When 体量累加越当前档阈值且过冷却 Then 注入 L(reminderLevel+1)、reminderLevel++、达 maxLevel 后不再注入
 * @behavior 再同步归零 re-arm
 *   Given 已 armed When 再次 kbSync=true Then kbDebt=0、reminderLevel=0、刷新 lastKbSyncTick（仍 armed）
 */

/** 默认每会话状态（首次 evaluate 时的种子）。 */
export const DEFAULT_STATE = Object.freeze({
  tick: 0,            // 检查点序号（每回合末 +1）
  armed: false,       // 是否已被 KB 路由触发过（首个 kbSync 置 true）——未 arm 则休眠不提醒
  kbDebt: 0,          // staleness：自上次同步以来流过的上下文体量（字节）
  reminderLevel: 0,   // 自上次归零以来已注入次数（0=未注入；注入后 →1→2）
  lastInjectTick: 0,  // 上次注入的检查点（冷却用）
  lastKbSyncTick: 0,  // 上次同步/arm 的检查点（ticksSinceSync 用）
  lastLines: 0,       // adapter 维护：transcript 已处理到的行数（增量基准，core 只透传不读）
});

/** 默认判定配置（全部可被 adapter/测试覆盖；真值待 behavior-replay 标定，见设计文档 §七）。 */
export const DEFAULT_CONFIG = Object.freeze({
  thresholds: [8192, 24576],   // 字节：L1≈8KB / L2≈24KB 漂移体量（arm 后一个普通漂移回合即够；待 behavior-replay 标定）
  cooldown: 1,                 // 两次注入间至少隔 1 个检查点（回合）
  maxLevel: 2,                 // 纯核心最高升到 L2（贴真状态）；L3/L4 属 adapter/带外
  stallTicks: 2,               // 连续 2 个 Stop 检查点无推进（flow 实例 mtime 未变）即触发催办
});

/**
 * KB 路由债判定 reducer：吃一个检查点事件，产出新状态与（可选）注入决定。
 * @param {Partial<typeof DEFAULT_STATE> | null | undefined} prevState - 上一状态（缺省用 DEFAULT_STATE）。
 * @param {{ volume: number, kbSync: boolean }} event - 归一化检查点事件（adapter 算好 volume 与 kbSync）。
 * @param {Partial<typeof DEFAULT_CONFIG>} [config] - 覆盖默认判定配置。
 * @returns {{ nextState: typeof DEFAULT_STATE, injection: KbDebtInjection | null }}
 */
export function evaluateKbDebt(prevState, event, config = {}) {
  const cfg = { ...DEFAULT_CONFIG, ...config };
  const s = { ...DEFAULT_STATE, ...(prevState || {}) };
  s.tick += 1;

  // 检出 KB 同步/被触发：arm（首次）或 re-arm（再同步），归零复位，本步不注入
  if (event && event.kbSync) {
    return { nextState: { ...s, armed: true, kbDebt: 0, reminderLevel: 0, lastKbSyncTick: s.tick }, injection: null };
  }

  // 未 arm：休眠——本会话还没 engage 过 KB，没有可漂移的基准，不累加也不提醒
  if (!s.armed) {
    return { nextState: s, injection: null };
  }

  // 已 arm：累加漂移体量（相关性无关：做别的事债照涨）
  s.kbDebt += Math.max(0, Number(event && event.volume) || 0);

  // 注入决定：越当前档阈值 + 过冷却 + 未封顶 → 按 fireLevel 注入并升级
  const threshold = cfg.thresholds[Math.min(s.reminderLevel, cfg.thresholds.length - 1)];
  const cooledDown = s.tick - s.lastInjectTick >= cfg.cooldown;
  if (s.reminderLevel < cfg.maxLevel && s.kbDebt >= threshold && cooledDown) {
    const fireLevel = s.reminderLevel + 1; // 1=L1(建议再读) / 2=L2(贴真状态)
    s.reminderLevel = fireLevel;
    s.lastInjectTick = s.tick;
    return {
      nextState: s,
      injection: { level: fireLevel, kbDebt: s.kbDebt, tick: s.tick, ticksSinceSync: s.tick - s.lastKbSyncTick },
    };
  }
  return { nextState: s, injection: null };
}

/**
 * 评估 KB 链路实例是否停滞：连续多个 Stop 检查点 mtime 未变，即认为实例未推进。
 * 只以 mtime 变化作为推进信号（被 pump 的实例会刷新 mtime），不解读内容。
 *
 * @param {{[name:string]:{mtimeMs:number, staleTicks:number}}|null|undefined} prevSeen - 上一检查点见过的实例记录。
 * @param {{name:string, mtimeMs:number}[]} instances - 当前检查点扫描到的实例清单。
 * @param {Partial<typeof DEFAULT_CONFIG>} [config] - 覆盖默认判定配置。
 * @returns {{nextSeen:{[name:string]:{mtimeMs:number, staleTicks:number}}, stalled:string[]}}
 *
 * @behavior 首见不计停滞
 *   Given 实例首次出现在 prevSeen 中 When 评估 Then staleTicks=0、不进入 stalled
 * @behavior 到点触发一次
 *   Given 实例 mtime 连续未变 When staleTicks 累加到 config.stallTicks 时 Then name 进入 stalled；第 3、4… 次不再重复
 * @behavior 推进后归零重计
 *   Given 实例 mtime 发生变化 When 评估 Then staleTicks 归零，之后重新从 0 开始计数
 * @behavior 消失即剔除
 *   Given 实例已不在当前 instances 中 When 评估 Then 不会出现在 nextSeen 里（自然剔除）
 */
export function evaluateFlowStall(prevSeen, instances, config = {}) {
  const cfg = { ...DEFAULT_CONFIG, ...config };
  const stallTicks = Number(cfg.stallTicks) || 2;
  const nextSeen = {};
  const stalled = [];
  for (const { name, mtimeMs } of instances || []) {
    if (!name) continue;
    const prev = prevSeen && prevSeen[name];
    const staleTicks = prev && prev.mtimeMs === mtimeMs ? (prev.staleTicks || 0) + 1 : 0;
    nextSeen[name] = { mtimeMs, staleTicks };
    if (staleTicks === stallTicks) stalled.push(name);
  }
  return { nextSeen, stalled };
}

// ── 归零信号的检测原语（adapter 解析 transcript/messages 时复用；core 不做解析，只给确定性谓词）──

/** 模型自己新发的宣告头 marker（adapter 须限定 assistant 角色，排除文件内容/注入回显）。 */
export const KB_MARKER_RE = /\*\*\[kb-[a-z-]+\]\*\*/;
/** 命令是否在跑 kb-doctor / kb-resolve。 @param {string} cmd @returns {boolean} */
export const isKbDoctorCommand = (cmd) => /kb-(?:doctor|resolve)\.mjs/.test(String(cmd || ''));
/** 路径是否在读某个 kb-* skill。 @param {string} p @returns {boolean} */
export const isKbSkillPath = (p) => /skills-def[/\\]kb[/\\]kb-[a-z-]+/.test(String(p || ''));

/**
 * @typedef {Object} KbDebtInjection
 * @property {1|2} level - 注入档位：1=建议再读 KB / 2=贴真状态（kb-doctor digest）。
 * @property {number} kbDebt - 触发时的债值（字节）。
 * @property {number} tick - 触发时的检查点序号。
 * @property {number} ticksSinceSync - 距上次同步的检查点数。
 */
