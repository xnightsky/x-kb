/**
 * tools/resync-calibration/synth.mjs
 *
 * 合成 transcript 场景生成器：确定性产出覆盖各触发路径的 {volume,kbSync} 事件序列。
 * 无随机、无 I/O。体量值针对基线阈值（L1=8192 / L2=24576）设计，使各场景触发预期档位。
 *   - 9000 > 8192 → arm 后一步触发 L1
 *   - L1 后累计 9000+20000=29000 > 24576 → 触发 L2
 */

const SYNC = Object.freeze({ volume: 0, kbSync: true });
const D = (v) => Object.freeze({ volume: v, kbSync: false });

/** @returns {{name:string, events:{volume:number,kbSync:boolean}[]}[]} */
export function synthScenarios() {
  return [
    { name: 'dormant', events: [D(5000), D(5000), D(5000)] },
    { name: 'arm-drift-l1', events: [SYNC, D(9000)] },
    { name: 'arm-drift-l1-l2', events: [SYNC, D(9000), D(20000)] },
    { name: 're-arm', events: [SYNC, D(9000), SYNC, D(9000)] },
    { name: 'storm', events: [SYNC, D(9000), D(20000), SYNC, D(9000), D(20000)] },
    { name: 'healthy', events: [SYNC, D(2000), SYNC, D(2000), SYNC, D(2000)] },
    { name: 'big-file-spike', events: [SYNC, D(70000)] },
  ];
}
