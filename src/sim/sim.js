// 材料模拟内核：双缓冲 + 温度扩散 + 分块休眠
// 浏览器：<script src="src/sim/materials.js"></script> 再加载本文件，使用 window.PowderAlchemy
// Node：const { PowderSim } = require('./src/sim/sim.js')
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./materials.js'));
  } else {
    root.PowderAlchemy = factory(root.PowderAlchemyMaterials);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (M) {
  'use strict';

  const { MAT, MATERIALS } = M;

  const AMBIENT = 20;          // 常温
  const HEAT_DIFFUSE = 0.12;   // 空气的热扩散系数
  const HEAT_COOL = 0.01;      // 向环境散热
  const FIRE_TEMP = 120;       // 火焰温度
  const FIRE_LIFE = 3600;      // 火焰寿命（帧），给玩家留出充分的引水时间

  // ---------- 相变：蒸汽由温度决定凝结 ----------
  const STEAM_TEMP = 95;       // 水蒸发后的温度
  const CONDENSE_TEMP = 45;    // 低于此温度开始凝结
  const CONDENSE_CHANCE = 0.35; // 达到凝结温度后每帧的凝结概率，避免整片蒸汽瞬间变水
  const STEAM_CONDUCT = 0.015; // 蒸汽导热倍率：远低于空气，才能把热量带到高空冷却区
  const STEAM_LIFE = 900;      // 保险寿命（帧）：只用于防止气体永久存在
  const STEAM_LIFE_MIN = 780;

  // ---------- 高空冷却区 ----------
  const COLD_TEMP = 10;        // 冷却区温度
  const COLD_ROWS_RATIO = 0.3; // 从上往下占画布高度的比例
  const COLD_PULL = 0.08;      // 冷却区每帧向冷温靠拢的比例

  // ---------- 种子 ----------
  const SEED_MOISTURE_MAX = 40;   // 萌发所需水分
  const SEED_ABSORB_CHANCE = 0.10; // 相邻水被吸收的概率（每帧）
  const SEED_ABSORB_GAIN = 4;      // 每吸收一格水增加的湿度

  const BOIL_TEMP = 85;        // 高于此温度水沸腾
  const GLASS_CHANCE = 0.12;   // 火把沙烧成石（玻璃）的概率
  const LIQUID_SPREAD = 2;     // 液体每帧水平铺开格数
  const WIND_DRIFT = 0.3;      // 有风时蒸汽每帧顺风横移的概率
  const CHUNK = 16;            // 休眠区块边长
  const SLEEP_FRAMES = 45;     // 连续无变化多少帧后休眠
  const FORCE_WAKE = 150;      // 强制全图唤醒周期

  const DENSITY = MATERIALS.map((m) => m.density);
  const TYPE = MATERIALS.map((m) => m.type);

  const NB4 = [[0, -1], [0, 1], [-1, 0], [1, 0]];

  // ---------- 视觉参数：颜色渐变与像素抖动 ----------
  const BACKGROUND = [10, 10, 13];   // 空格子（背景）

  // 火焰：新生最亮，临近熄灭转为暗红
  const FIRE_GRAD = [
    [255, 246, 200],
    [255, 205, 96],
    [255, 143, 42],
    [232, 78, 20],
    [148, 34, 10],
    [64, 16, 8],
  ];

  // 蒸汽：新生偏白，接近凝结时转为灰蓝并变透明
  const STEAM_GRAD = [
    [246, 249, 255],
    [219, 228, 242],
    [184, 197, 214],
    [148, 166, 188],
  ];

  // 每种材料的抖动幅度（0 表示不平铺纹理）
  const JITTER = MATERIALS.map((m) => {
    if (m.type === 'powder') return 16;
    if (m.type === 'liquid') return 7;
    if (m.type === 'solid') return 10;
    return 0;
  });

  function clampByte(v) {
    return v < 0 ? 0 : v > 255 ? 255 : v | 0;
  }

  // 稳定的整数哈希，用于逐格纹理；同格子同 salt 结果固定
  function hash2(i, salt) {
    let x = (i ^ Math.imul(salt | 0, 0x9E3779B1)) >>> 0;
    x ^= x >>> 16;
    x = Math.imul(x, 0x7feb352d) >>> 0;
    x ^= x >>> 15;
    x = Math.imul(x, 0x846ca68b) >>> 0;
    x ^= x >>> 16;
    return (x >>> 0) / 4294967296;
  }

  // 在色带上按 t(0..1) 取色
  function gradient(table, t, out) {
    const n = table.length - 1;
    const x = (t < 0 ? 0 : t > 1 ? 1 : t) * n;
    const i0 = Math.min(Math.floor(x), n - 1);
    const f = x - i0;
    const a = table[i0], b = table[i0 + 1];
    out[0] = Math.round(a[0] + (b[0] - a[0]) * f);
    out[1] = Math.round(a[1] + (b[1] - a[1]) * f);
    out[2] = Math.round(a[2] + (b[2] - a[2]) * f);
  }

  // 可复现随机数，保证同一 seed 结果一致
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  class PowderSim {
    constructor(W = 320, H = 180, seed = 20260101) {
      this.W = W;
      this.H = H;
      const n = W * H;

      this.cells = new Uint8Array(n);      // 对外可读的当前状态
      this.next = new Uint8Array(n);       // 本帧写入缓冲
      this.temp = new Float32Array(n);     // 温度
      this.tempNext = new Float32Array(n); // 温度扩散缓冲
      this.life = new Uint16Array(n);      // 火/蒸汽剩余寿命；火焰寿命超过 255 帧
      this.moved = new Uint8Array(n);      // 本帧已移动标记

      this.temp.fill(AMBIENT);
      this.tempNext.fill(AMBIENT);

      this.rng = mulberry32(seed);
      this.frame = 0;

      this.cw = Math.ceil(W / CHUNK);
      this.chh = Math.ceil(H / CHUNK);
      this.chunkN = this.cw * this.chh;
      this.quiet = new Uint16Array(this.chunkN); // 每个区块的静止帧数
      this.activeChunks = this.chunkN;

      this._colorBuf = new Uint8Array(4);  // colorOf 复用的输出缓冲

      // 高空冷却区：C 可以按关卡高度改这两项
      this.coldRows = Math.round(H * COLD_ROWS_RATIO);
      this.coldTemp = COLD_TEMP;

      // 风向：0 无风，1 向右，-1 向左；C 用它把蒸汽云送到种子一侧
      this.wind = 0;

      // 种子状态机：dry → germinating → sprouted；被烧为 burned
      this.seedState = 'dry';
      this.seedMoisture = 0;
      this.seedMoistureMax = SEED_MOISTURE_MAX;
      // 累计由蒸汽冷却凝结成水的次数，供 C 号判定水循环是否真正发生。
      this.condensedCount = 0;
    }

    inb(x, y) { return x >= 0 && y >= 0 && x < this.W && y < this.H; }
    idx(x, y) { return y * this.W + x; }
    chunkAt(i) {
      const x = i % this.W, y = (i - x) / this.W;
      return Math.floor(y / CHUNK) * this.cw + Math.floor(x / CHUNK);
    }

    // 唤醒某个格子所在的区块
    wakeAt(i) { this.quiet[this.chunkAt(i)] = 0; }

    // 笔刷：在 (x,y) 半径 r 内写入材料
    paint(x, y, mat, r = 3) {
      const r2 = r * r;
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (dx * dx + dy * dy > r2) continue;
          const px = x + dx, py = y + dy;
          if (!this.inb(px, py)) continue;
          const i = this.idx(px, py);

          if (mat === MAT.EMPTY) {
            this.cells[i] = MAT.EMPTY;
            this.life[i] = 0;
          } else if (mat === MAT.WATER && this.cells[i] === MAT.FIRE) {
            // 玩家把水直接画在火焰上时也必须发生水火反应，不能静默覆盖火焰。
            this.cells[i] = MAT.STEAM;
            this.life[i] = this.newSteamLife();
            this.temp[i] = STEAM_TEMP;
          } else if (mat === MAT.WATER && (this.cells[i] === MAT.STEAM || this.cells[i] === MAT.SEED)) {
            // 重叠笔刷不抹掉刚生成的蒸汽；C 号还会保护种子区域，救援必须来自自然降雨。
          } else {
            this.cells[i] = mat;
            if (mat === MAT.FIRE) { this.life[i] = FIRE_LIFE; this.temp[i] = FIRE_TEMP; }
            else if (mat === MAT.STEAM) { this.life[i] = STEAM_LIFE; this.temp[i] = STEAM_TEMP; }
            else this.life[i] = 0;
          }
          this.wakeAt(i);
        }
      }
      // 笔刷边缘也要唤醒，避免把材料画进休眠区
      for (let dy = -r - 1; dy <= r + 1; dy++) {
        for (let dx = -r - 1; dx <= r + 1; dx++) {
          const px = x + dx, py = y + dy;
          if (this.inb(px, py)) this.wakeAt(this.idx(px, py));
        }
      }
    }

    // 推进一帧
    step() {
      this.next.set(this.cells);
      this.moved.fill(0);
      this.diffuseHeat();

      let active = 0;
      for (let cy = this.chh - 1; cy >= 0; cy--) {
        for (let cx = 0; cx < this.cw; cx++) {
          const c = cy * this.cw + cx;
          if (this.quiet[c] >= SLEEP_FRAMES) continue;
          active++;
          this.processChunk(cx, cy);
        }
      }
      this.activeChunks = active;

      this.cells.set(this.next);
      this.tidySleep();

      this.frame++;
      if (this.frame % FORCE_WAKE === 0) this.quiet.fill(0);
    }

    processChunk(cx, cy) {
      const W = this.W;
      const x0 = cx * CHUNK, x1 = Math.min(x0 + CHUNK, this.W);
      const y0 = cy * CHUNK, y1 = Math.min(y0 + CHUNK, this.H);
      // 每帧交替左右方向，避免材料总是偏向一侧
      const dir = (this.frame & 1) ? 1 : -1;

      for (let y = y1 - 1; y >= y0; y--) {
        for (let k = 0; k < x1 - x0; k++) {
          const x = dir > 0 ? x0 + k : x1 - 1 - k;
          const i = y * W + x;
          if (this.moved[i]) continue;
          const m = this.next[i];
          if (m === MAT.EMPTY || m === MAT.STONE) continue;
          this.updateCell(i, x, y, m, dir);
        }
      }
    }

    updateCell(i, x, y, m, dir) {
      const n = this.next;

      // ---------- 反应 ----------
      if (m === MAT.FIRE) {
        this.temp[i] = Math.max(this.temp[i], FIRE_TEMP);
        this.life[i] = this.life[i] > 0 ? this.life[i] - 1 : 0;

        for (let k = 0; k < NB4.length; k++) {
          const nx = x + NB4[k][0], ny = y + NB4[k][1];
          if (!this.inb(nx, ny)) continue;
          const j = this.idx(nx, ny);
          this.wakeAt(j); // 火持续加热，唤醒邻接区块，避免水在休眠块里不沸腾
          const o = n[j];

          if (o === MAT.WATER) {           // 水浇灭火，生成蒸汽
            n[j] = MAT.STEAM; this.life[j] = this.newSteamLife(); this.temp[j] = STEAM_TEMP;
            this.moved[j] = 1; // 新蒸汽从下一帧开始上升，避免刚生成就被同帧移动
            n[i] = MAT.EMPTY; this.life[i] = 0; this.moved[i] = 1;
            this.wakeAt(j); this.wakeAt(i);
            return;
          }
          if (o === MAT.SEED) {            // 种子被烧毁（关卡失败条件）
            n[j] = MAT.EMPTY; this.moved[j] = 1;
            this.seedState = 'burned';
            this.seedMoisture = 0;
            this.wakeAt(j);
          }
          if (o === MAT.SAND && this.rng() < GLASS_CHANCE) {
            n[j] = MAT.STONE; this.moved[j] = 1;
            this.wakeAt(j);
          }
        }

        if (this.life[i] === 0) {
          n[i] = MAT.EMPTY; this.moved[i] = 1;
          this.wakeAt(i);
          return;
        }

        // 火焰是燃烧区域，不是普通气体颗粒：保留在火盆内，
        // 由渲染层逐帧闪烁表现火苗；只有蒸汽继续使用向上运动规则。
        return;
      } else if (m === MAT.WATER) {
        if (this.temp[i] > BOIL_TEMP) {     // 高温水沸腾
          n[i] = MAT.STEAM; this.life[i] = this.newSteamLife();
          this.moved[i] = 1; this.wakeAt(i);
          return;
        }
      } else if (m === MAT.STEAM) {
        // 凝结由温度决定：温度降到阈值以下才可能凝结，寿命只是保险
        this.life[i] = this.life[i] > 0 ? this.life[i] - 1 : 0;

        // 只有进入高空冷却区且温度降到阈值以下，蒸汽才会凝结。
        // 寿命仅作为气体维护计时，不允许高温蒸汽仅因时间到期就凭空变成水。
        if (y < this.coldRows && this.temp[i] <= CONDENSE_TEMP && this.rng() < CONDENSE_CHANCE) {
          this.condenseSteam(i);
          return;
        }
        if (this.life[i] === 0) {
          this.life[i] = STEAM_LIFE_MIN;
        }
      } else if (m === MAT.SEED) {
        this.updateSeedCell(i, x, y);
        return;  // 种子是静止的固体，不参与运动
      }

      // ---------- 运动 ----------
      const type = TYPE[m];
      if (type === 'powder') this.fallPowder(x, y, i, dir);
      else if (type === 'liquid') this.flowLiquid(x, y, i, dir);
      else if (type === 'gas') this.riseGas(x, y, i, dir);
    }

    // 新建蒸汽的寿命在 [STEAM_LIFE_MIN, STEAM_LIFE] 内随机，错开凝结时间
    newSteamLife() {
      return STEAM_LIFE_MIN + Math.floor(this.rng() * (STEAM_LIFE - STEAM_LIFE_MIN + 1));
    }

    // 蒸汽凝结：原地变成水，温度随材料一起保留，随后按液体规则下落成雨
    condenseSteam(i) {
      this.next[i] = MAT.WATER;
      this.condensedCount++;
      this.life[i] = 0;
      this.moved[i] = 1;
      this.wakeAt(i);
    }

    // 种子：被明火烤到会烧毁；相邻的水会被吸收并累积湿度，满值后萌发
    updateSeedCell(i, x, y) {
      if (this.seedState === 'burned') return;

      for (let k = 0; k < NB4.length; k++) {
        const nx = x + NB4[k][0], ny = y + NB4[k][1];
        if (!this.inb(nx, ny)) continue;
        const j = this.idx(nx, ny);
        const o = this.next[j];

        if (o === MAT.FIRE) {
          this.seedState = 'burned';
          this.seedMoisture = 0;
          return;
        }
        if (o === MAT.WATER && this.seedState !== 'sprouted' && this.rng() < SEED_ABSORB_CHANCE) {
          this.next[j] = MAT.EMPTY;      // 水被种子吸收，参与水循环的消耗
          this.moved[j] = 1;
          this.wakeAt(j);
          this.seedMoisture = Math.min(this.seedMoistureMax, this.seedMoisture + SEED_ABSORB_GAIN);
          this.seedState = this.seedMoisture >= this.seedMoistureMax ? 'sprouted' : 'germinating';
        }
      }
    }

    fallPowder(x, y, i, dir) {
      if (this.moveTo(i, x, y + 1)) return;
      const first = this.rng() < 0.5 ? 1 : -1;
      if (this.moveTo(i, x + first * dir, y + 1)) return;
      this.moveTo(i, x - first * dir, y + 1);
    }

    flowLiquid(x, y, i, dir) {
      if (this.moveTo(i, x, y + 1)) return;
      if (this.rng() < 0.5) {
        if (this.moveTo(i, x + 1, y + 1) || this.moveTo(i, x - 1, y + 1)) return;
      } else {
        if (this.moveTo(i, x - 1, y + 1) || this.moveTo(i, x + 1, y + 1)) return;
      }
      // 水平铺开
      let cur = i, cx = x;
      for (let s = 0; s < LIQUID_SPREAD; s++) {
        const nx = cx + dir;
        if (!this.inb(nx, y)) return;
        const j = this.idx(nx, y);
        if (this.next[j] !== MAT.EMPTY || this.moved[j]) return;
        if (!this.move(cur, j)) return;
        cur = j; cx = nx;
      }
    }

    riseGas(x, y, i, dir) {
      // 顺风漂移：C 可以把 sim.wind 设为 ±1，让蒸汽云飘向种子一侧
      const wx = this.wind | 0;
      if (this.inb(x, y - 1)) {
        const j = this.idx(x, y - 1);
        if (!this.moved[j] && this.move(i, j)) {
          if (wx !== 0 && this.rng() < WIND_DRIFT) {
            const nx = x + wx, ny = y - 1;
            if (this.inb(nx, ny)) {
              const k = this.idx(nx, ny);
              if (!this.moved[k]) this.move(j, k);
            }
          }
          return;
        }
      }
      const first = wx !== 0 ? wx : (this.rng() < 0.5 ? 1 : -1);
      if (this.moveTo(i, x + first, y - 1)) return;
      if (this.moveTo(i, x - first, y - 1)) return;
      if (wx !== 0 && this.moveTo(i, x + wx, y)) return;
      if (this.moveTo(i, x + dir, y)) return;
      this.moveTo(i, x - dir, y);
    }

    // 尝试把 i 处的材料移动到 (nx,ny)
    moveTo(i, nx, ny) {
      if (!this.inb(nx, ny)) return false;
      const j = this.idx(nx, ny);
      if (this.moved[j]) return false;
      return this.move(i, j);
    }

    // 密度大者下沉；温度与寿命随材料一起移动
    move(i, j) {
      const n = this.next;
      const a = n[i], b = n[j];
      // 普通颗粒不能把火焰源当作可挤开的气体；水应在相邻位置触发灭火反应。
      if (a === MAT.EMPTY || b === MAT.FIRE || DENSITY[a] <= DENSITY[b]) return false;

      n[j] = a; n[i] = b;

      const t = this.temp[i]; this.temp[i] = this.temp[j]; this.temp[j] = t;
      const l = this.life[i]; this.life[i] = this.life[j]; this.life[j] = l;

      this.moved[i] = 1; this.moved[j] = 1;
      this.wakeAt(i); this.wakeAt(j);
      return true;
    }

    diffuseHeat() {
      const { W, H, temp, tempNext } = this;
      const cells = this.cells;
      const coldRows = this.coldRows;
      for (let y = 0; y < H; y++) {
        const row = y * W;
        const cold = y < coldRows;
        for (let x = 0; x < W; x++) {
          const i = row + x;
          let sum = 0, cnt = 0;
          if (x > 0) { sum += temp[i - 1]; cnt++; }
          if (x < W - 1) { sum += temp[i + 1]; cnt++; }
          if (y > 0) { sum += temp[i - W]; cnt++; }
          if (y < H - 1) { sum += temp[i + W]; cnt++; }

          // 蒸汽导热差、散热也慢，热量才能被带上去；其余材料按空气系数扩散
          const isSteam = cells[i] === MAT.STEAM;
          const k = isSteam ? HEAT_DIFFUSE * STEAM_CONDUCT : HEAT_DIFFUSE;
          let v = temp[i] + k * ((sum / cnt) - temp[i]);
          if (cold) v += (this.coldTemp - v) * COLD_PULL;  // 高空冷却区持续散热
          v += (AMBIENT - v) * (isSteam ? HEAT_COOL * STEAM_CONDUCT : HEAT_COOL);
          tempNext[i] = v;
        }
      }
      temp.set(tempNext);
    }

    tidySleep() {
      for (let c = 0; c < this.chunkN; c++) {
        if (this.quiet[c] >= SLEEP_FRAMES) continue;
        if (this.quiet[c] + 1 >= SLEEP_FRAMES && this.hasGas(c)) {
          // 含火/蒸汽的区块不能休眠，否则寿命计时会停住
          this.quiet[c] = 0;
        } else {
          this.quiet[c]++;
        }
      }
    }

    // 区块内是否还有需要持续更新计时的气体
    hasGas(c) {
      const cx = c % this.cw, cy = (c - cx) / this.cw;
      const x0 = cx * CHUNK, x1 = Math.min(x0 + CHUNK, this.W);
      const y0 = cy * CHUNK, y1 = Math.min(y0 + CHUNK, this.H);
      const n = this.next;
      for (let y = y0; y < y1; y++) {
        const row = y * this.W;
        for (let x = x0; x < x1; x++) {
          const m = n[row + x];
          if (m === MAT.FIRE || m === MAT.STEAM) return true;
          // 种子要持续吸水，未萌发/未烧毁时所在区块不能休眠
          if (m === MAT.SEED && this.seedState !== 'sprouted' && this.seedState !== 'burned') return true;
        }
      }
      return false;
    }

    // 取第 i 格的颜色，写入 out（Uint8Array，长度 4：r,g,b,a）
    // out 可复用；返回的就是 out，不要长期保存引用
    colorOf(i, out) {
      const m = this.cells[i];

      if (m === MAT.EMPTY) {
        out[0] = BACKGROUND[0]; out[1] = BACKGROUND[1]; out[2] = BACKGROUND[2]; out[3] = 255;
        return out;
      }

      if (m === MAT.FIRE) {
        // t: 0 = 刚点燃，1 = 即将熄灭
        const t = 1 - Math.min(this.life[i], FIRE_LIFE) / FIRE_LIFE;
        gradient(FIRE_GRAD, t, out);
        // 每 4 帧换一次亮度抖动，制造跳动感
        const f = hash2(i, (this.frame >> 2) + 1) * 2 - 1;
        const k = 1 + f * 0.13;
        out[0] = clampByte(out[0] * k);
        out[1] = clampByte(out[1] * k);
        out[2] = clampByte(out[2] * k);
        out[3] = 255;
        return out;
      }

      if (m === MAT.STEAM) {
        // 颜色与透明度跟着温度走：越冷越灰、越透明，接近凝结时几乎看不见
        const span = STEAM_TEMP - CONDENSE_TEMP;
        let t = (STEAM_TEMP - this.temp[i]) / span;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        gradient(STEAM_GRAD, t, out);
        const j = (hash2(i, 11) - 0.5) * 6;
        out[0] = clampByte(out[0] + j);
        out[1] = clampByte(out[1] + j);
        out[2] = clampByte(out[2] + j);
        out[3] = Math.round(185 - 115 * t);
        return out;
      }

      // 沙/水/石/种子：基础色 + 固定逐格抖动，形成颗粒感
      const base = MATERIALS[m].color;
      const amp = JITTER[m];
      const j = amp ? (hash2(i, 7) - 0.5) * amp : 0;
      out[0] = clampByte(base[0] + j);
      out[1] = clampByte(base[1] + j);
      out[2] = clampByte(base[2] + j);
      out[3] = 255;
      return out;
    }

    // 把整图写进 ImageData.data（Uint8ClampedArray，长度 W*H*4）
    renderToRGBA(data) {
      const buf = this._colorBuf;
      const n = this.cells.length;
      for (let i = 0; i < n; i++) {
        this.colorOf(i, buf);
        const o = i << 2;
        data[o] = buf[0]; data[o + 1] = buf[1]; data[o + 2] = buf[2]; data[o + 3] = buf[3];
      }
      return data;
    }

    // 给 C 做关卡判定用
    stats() {
      const counts = new Array(MATERIALS.length).fill(0);
      let dynamic = 0;
      const cells = this.cells;
      for (let i = 0; i < cells.length; i++) {
        const m = cells[i];
        counts[m]++;
        if (m !== MAT.EMPTY && m !== MAT.STONE) dynamic++;
      }
      return {
        frame: this.frame,
        counts,
        sand: counts[MAT.SAND],
        water: counts[MAT.WATER],
        fire: counts[MAT.FIRE],
        steam: counts[MAT.STEAM],
        condensed: this.condensedCount,
        seed: counts[MAT.SEED],
        dynamic,
        activeChunks: this.activeChunks,
        chunkTotal: this.chunkN,

        // 种子状态机：dry → germinating → sprouted；遇到明火变 burned
        seedState: this.seedState,
        seedMoisture: this.seedMoisture,
        seedMoistureMax: this.seedMoistureMax,
        seedWatered: this.seedState === 'germinating' || this.seedState === 'sprouted',
        sprouted: this.seedState === 'sprouted',
        burned: this.seedState === 'burned',

        // 高空冷却区，B/C 用它画云层与判定
        coldRows: this.coldRows,
        coldTemp: this.coldTemp,
      };
    }

    // 调试：把区域转成字符画
    ascii(x0 = 0, y0 = 0, w = this.W, h = this.H) {
      const chars = MATERIALS.map((m) => m.ascii);
      let out = '';
      const xe = Math.min(x0 + w, this.W);
      const ye = Math.min(y0 + h, this.H);
      for (let y = y0; y < ye; y++) {
        let line = '';
        for (let x = x0; x < xe; x++) line += chars[this.cells[y * this.W + x]];
        out += line + '\n';
      }
      return out;
    }
  }

  function countMaterial(sim, mat) {
    let c = 0;
    for (let i = 0; i < sim.cells.length; i++) if (sim.cells[i] === mat) c++;
    return c;
  }

  return { PowderSim, countMaterial, MAT, MATERIALS };
});
