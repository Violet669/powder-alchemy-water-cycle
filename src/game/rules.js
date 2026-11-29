// 胜负判定（C 负责）：纯函数，只吃内核 stats() 与关卡上下文，不触碰渲染层。
// stats 字段来自 A 的 PowderSim.stats()：fire / seed / water / sand / steam ...
// ctx:
//   initialSeed      开局种子像素数
//   waterUsed        玩家是否放过水
//   waterReactedWithFire  是否观察到水火反应
//   condensationObserved  是否观察到蒸汽遇冷凝结
//   seedSprouted     A 内核是否确认种子萌发
//   waterExhausted   水配额耗尽且水滴完成演化
// 返回 { status: 'playing' | 'win' | 'lose', reason: string }

export function evaluate(stats, ctx = {}) {
  const initialSeed = ctx.initialSeed ?? 1;

  // A 内核用 seedState 明确记录种子状态；“被烧毁”不能只靠像素数量判断。
  if (stats.burned || stats.seedState === 'burned' || stats.seed <= 0) {
    return { status: 'lose', reason: '种子被火焰烧毁了，救援失败。' };
  }
  if (initialSeed > 1 && stats.seed < initialSeed) {
    return { status: 'lose', reason: '种子材料被破坏，救援失败。' };
  }

  // 通关必须经过完整链条：水火反应 → 蒸汽遇冷凝结 → 雨水使种子萌发 → 明火全部熄灭。
  const seedSprouted = !!(ctx.seedSprouted || stats.sprouted || stats.seedState === 'sprouted');
  if (ctx.waterUsed && ctx.waterReactedWithFire && ctx.condensationObserved && seedSprouted &&
      !ctx.fireOutBeforeWater && stats.fire === 0 && stats.seed >= initialSeed) {
    return { status: 'win', reason: '水循环完成：火焰熄灭，蒸汽凝结成雨，最后一颗种子成功萌发！' };
  }

  if (ctx.waterExhausted && stats.fire > 0) {
    return { status: 'lose', reason: '水已用完，火焰仍未全部熄灭。' };
  }
  if (ctx.waterExhausted && stats.fire === 0 && !seedSprouted) {
    return { status: 'lose', reason: '火焰已熄灭，但没有足够的凝结雨水让种子萌发。' };
  }
  return { status: 'playing', reason: '' };
}
