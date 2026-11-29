// 落笔只有一条路：有真内核时全部交给 sim.paint（它自己会补 life、唤醒脏区），
// 没有真内核时才退回直接写数组。
export function paint(state, cx, cy, r, m, t) {
  if (state.paint) {
    state.paint(cx, cy, m, r);
    return;
  }
  const W = state.W;
  const H = state.H;
  const mat = state.mat;
  const tmp = state.tmp;
  const y0 = Math.max(0, cy - r);
  const y1 = Math.min(H - 1, cy + r);
  const x0 = Math.max(0, cx - r);
  const x1 = Math.min(W - 1, cx + r);
  const r2 = r * r;
  for (let y = y0; y <= y1; y++) {
    const dy = y - cy;
    const row = y * W;
    for (let x = x0; x <= x1; x++) {
      const dx = x - cx;
      if (dx * dx + dy * dy > r2) continue;
      mat[row + x] = m;
      tmp[row + x] = t;
    }
  }
  if (state.touch) state.touch(cx, cy, r + 1);
}

export function stroke(state, ax, ay, bx, by, r, m, t) {
  const steps = Math.max(Math.abs(bx - ax), Math.abs(by - ay)) || 1;
  for (let s = 0; s <= steps; s++) {
    paint(
      state,
      Math.round(ax + (bx - ax) * s / steps),
      Math.round(ay + (by - ay) * s / steps),
      r, m, t
    );
  }
}
