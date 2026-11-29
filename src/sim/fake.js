export function createFakeSim(W, H) {
  const n = W * H;
  const mat = new Uint8Array(n);
  const tmp = new Float32Array(n);
  const life = new Uint16Array(n);
  const stamp = new Uint16Array(n);
  const buf = new Float32Array(n);
  let tick = 0;

  function idx(x, y) {
    return y * W + x;
  }

  function moveTo(i, j) {
    mat[j] = mat[i];
    tmp[j] = tmp[i];
    mat[i] = 0;
    tmp[i] = 0;
    stamp[j] = tick;
  }

  function swap(a, b) {
    const m = mat[a];
    mat[a] = mat[b];
    mat[b] = m;
    const t = tmp[a];
    tmp[a] = tmp[b];
    tmp[b] = t;
    stamp[a] = tick;
    stamp[b] = tick;
  }

  function sand(i, x, y) {
    if (y + 1 < H) {
      const b = idx(x, y + 1);
      if (mat[b] === 0) return moveTo(i, b);
      if (mat[b] === 2) return swap(i, b);
    }
    const first = Math.random() < 0.5 ? -1 : 1;
    for (const dx of [first, -first]) {
      const nx = x + dx;
      if (nx < 0 || nx >= W || y + 1 >= H) continue;
      const j = idx(nx, y + 1);
      if (mat[j] === 0) return moveTo(i, j);
    }
  }

  function water(i, x, y) {
    if (y + 1 < H) {
      const b = idx(x, y + 1);
      if (mat[b] === 0) return moveTo(i, b);
    }
    const first = Math.random() < 0.5 ? -1 : 1;
    for (const dx of [first, -first]) {
      const nx = x + dx;
      if (nx < 0 || nx >= W) continue;
      if (y + 1 < H) {
        const j = idx(nx, y + 1);
        if (mat[j] === 0) return moveTo(i, j);
      }
      const j = idx(nx, y);
      if (mat[j] === 0) return moveTo(i, j);
    }
  }

  function fire(i, x, y) {
    if (life[i] === 0) life[i] = 26 + ((Math.random() * 26) | 0);
    if (tmp[i] < 95) tmp[i] = 95 + Math.random() * 40;
    life[i]--;
    if (life[i] <= 0) {
      mat[i] = 0;
      return;
    }
    const dirs = [[0, -1], [0, 1], [-1, 0], [1, 0]];
    for (const d of dirs) {
      const nx = x + d[0];
      const ny = y + d[1];
      if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
      const j = idx(nx, ny);
      if (tmp[j] < tmp[i] - 12) tmp[j] = tmp[i] - 12;
      if (mat[j] === 2) {
        // 假内核也模拟最基本的水火反应：水变蒸汽，火熄灭。
        mat[j] = 6;
        life[j] = 40;
        tmp[j] = Math.max(tmp[j], 95);
        mat[i] = 0;
        life[i] = 0;
        stamp[j] = tick;
        return;
      }
      if (mat[j] === 5 && Math.random() < 0.3) {
        mat[j] = 3;
        life[j] = 26 + ((Math.random() * 26) | 0);
        stamp[j] = tick;
      }
    }
  }

  function step() {
    tick++;
    if (tick > 60000) {
      stamp.fill(0);
      tick = 1;
    }
    for (let y = H - 1; y >= 0; y--) {
      const flip = (y & 1) === 0;
      for (let k = 0; k < W; k++) {
        const x = flip ? W - 1 - k : k;
        const i = idx(x, y);
        if (stamp[i] === tick) continue;
        const m = mat[i];
        if (m === 1) sand(i, x, y);
        else if (m === 2) water(i, x, y);
        else if (m === 3) fire(i, x, y);
        else if (m === 6) {
          life[i] = life[i] > 0 ? life[i] - 1 : 0;
          if (life[i] === 0) mat[i] = 2;
        }
      }
    }
    diffuse();
  }

  function diffuse() {
    buf.set(tmp);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = idx(x, y);
        const l = x > 0 ? i - 1 : i;
        const r = x < W - 1 ? i + 1 : i;
        const u = y > 0 ? i - W : i;
        const d = y < H - 1 ? i + W : i;
        const c = buf[i];
        tmp[i] = (c + (buf[l] + buf[r] + buf[u] + buf[d] - 4 * c) * 0.14) * 0.998;
      }
    }
  }

  function paint(cx, cy, material, radius = 3) {
    const r2 = radius * radius;
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (dx * dx + dy * dy > r2) continue;
        const x = cx + dx, y = cy + dy;
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        const i = idx(x, y);
        if (material === 0) {
          mat[i] = 0; life[i] = 0; tmp[i] = 20;
        } else if (material === 2 && mat[i] === 3) {
          // 假内核也保持与正式内核一致：水直接画在火上会产生蒸汽。
          mat[i] = 6; life[i] = 180; tmp[i] = 95;
        } else if (material === 2 && (mat[i] === 5 || mat[i] === 6)) {
          // 备用内核中也保护种子材料，重复笔刷不覆盖种子或蒸汽。
        } else {
          mat[i] = material;
          if (material === 3) { life[i] = 3600; tmp[i] = 120; }
          else if (material === 6) { life[i] = 180; tmp[i] = 95; }
          else life[i] = 0;
        }
        stamp[i] = tick;
      }
    }
  }

  function touch() {}

  function seedScene() {
    for (let x = 0; x < W; x++) {
      for (let y = H - 3; y < H; y++) mat[idx(x, y)] = 4;
    }
    for (let y = H - 6; y < H - 3; y++) {
      for (let x = 250; x < 380; x++) mat[idx(x, y)] = 4;
    }
    for (let y = H - 34; y < H - 6; y++) {
      for (let x = 96; x < 150; x++) mat[idx(x, y)] = 2;
    }
    for (let y = H - 26; y < H - 6; y++) {
      for (let x = 300; x < 330; x++) mat[idx(x, y)] = 1;
    }
    for (let k = 0; k < 6; k++) {
      const x = 200 + k * 3;
      const y = H - 6;
      mat[idx(x, y)] = 1;
    }
  }

  seedScene();

  return { W, H, mat, tmp, life, get frame() { return tick; }, step, paint, touch };
}
