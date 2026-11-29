// 材料配额（C 负责）：按笔刷落笔覆盖格数估算扣减，额度为 0 时拒绝落笔。
// limits: { 材料编号: 可放置格数 }；未列入的材料（如橡皮 0）不受限。

// 计算半径 r 的圆形笔刷覆盖格数（与 sim.paint 的圆判定一致）
function brushCells(r) {
  let n = 0;
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      if (dx * dx + dy * dy <= r * r) n++;
    }
  }
  return n;
}

export function createQuota(limits) {
  const remaining = { ...limits };

  return {
    // 某材料当前是否还能放置
    canUse(mat) {
      return (remaining[mat] ?? 0) > 0;
    },

    // 该材料剩余额度
    left(mat) {
      return remaining[mat] ?? 0;
    },

    // 按实际发生变化的格数扣减；额度不足时整笔拒绝，不会扣成负数。
    // amount 由 C 的入口根据笔刷覆盖区域与当前网格比较后计算。
    trySpendAmount(mat, amount) {
      if (!(mat in remaining)) return true; // 未限制材料直接放行
      const need = Math.max(0, Math.floor(Number(amount) || 0));
      if (remaining[mat] < need) return false;
      remaining[mat] -= need;
      return true;
    },

    // 兼容旧调用：按一个完整圆形笔刷估算。
    trySpend(mat, r) {
      return this.trySpendAmount(mat, brushCells(r));
    },

    // 某材料是否已耗尽（用于“水用完仍未灭火”的失败判定）
    exhausted(mat) {
      return (remaining[mat] ?? 0) <= 0;
    },

    // 重开关卡时恢复全部额度
    reset() {
      for (const k in limits) remaining[k] = limits[k];
    },
  };
}
