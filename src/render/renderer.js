import { BG, COLORS, FIRE_GRAD, STEAM_GRAD, MAT_COUNT, SIM_CONST } from './palette.js';

const TMIN = -20;
const TMAX = 220;
const FIRE_LEVELS = 8;
const STEAM_LEVELS = 8;

// 温度色带：常温（20 度，A 的 AMBIENT）落在深色区，越热越亮
const TEMP_STOPS = [
  [0.00, 40, 90, 190],
  [0.17, 24, 28, 38],
  [0.30, 60, 26, 40],
  [0.45, 150, 50, 30],
  [0.62, 240, 120, 40],
  [0.80, 255, 200, 100],
  [1.00, 255, 251, 236]
];

function pack(r, g, b) {
  return ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0;
}

function clampByte(v) {
  return v < 0 ? 0 : v > 255 ? 255 : v | 0;
}

// 在"位置-颜色"表上按 u(0..1) 线性取色
function sample(stops, u) {
  let a = stops[0];
  let b = stops[stops.length - 1];
  for (let i = 0; i < stops.length - 1; i++) {
    if (u >= stops[i][0] && u <= stops[i + 1][0]) {
      a = stops[i];
      b = stops[i + 1];
      break;
    }
  }
  const k = (u - a[0]) / ((b[0] - a[0]) || 1);
  return [
    a[1] + (b[1] - a[1]) * k,
    a[2] + (b[2] - a[2]) * k,
    a[3] + (b[3] - a[3]) * k
  ];
}

function withPositions(table) {
  const last = table.length - 1;
  return table.map((c, k) => [k / last, c[0], c[1], c[2]]);
}

function buildTempRamp() {
  const lut = new Uint32Array(256);
  for (let q = 0; q < 256; q++) {
    const u = q / 255;
    const c = sample(TEMP_STOPS, u);
    lut[q] = pack(clampByte(c[0]), clampByte(c[1]), clampByte(c[2]));
  }
  return lut;
}

function buildFireLut() {
  const stops = withPositions(FIRE_GRAD);
  const lut = new Uint32Array(FIRE_LEVELS * 3);
  for (let l = 0; l < FIRE_LEVELS; l++) {
    const c = sample(stops, l / (FIRE_LEVELS - 1));
    for (let s = 0; s < 3; s++) {
      const k = 1 + (s - 1) * 0.09;
      lut[l * 3 + s] = pack(clampByte(c[0] * k), clampByte(c[1] * k), clampByte(c[2] * k));
    }
  }
  return lut;
}

// 蒸汽带透明度：预先合成到背景上，避免整帧做 alpha 混合
function buildSteamLut() {
  const stops = withPositions(STEAM_GRAD);
  const lut = new Uint32Array(STEAM_LEVELS * 3);
  for (let l = 0; l < STEAM_LEVELS; l++) {
    const t = l / (STEAM_LEVELS - 1);
    const c = sample(stops, t);
    // 透明度从 0.87 淡到 0.15：蒸汽接近凝结时先淡出，再变成水珠落下，避免颜色突变
    const a = (222 - 185 * t) / 255;
    for (let s = 0; s < 3; s++) {
      const k = 1 + (s - 1) * 0.04;
      lut[l * 3 + s] = pack(
        clampByte(c[0] * k * a + BG[0] * (1 - a)),
        clampByte(c[1] * k * a + BG[1] * (1 - a)),
        clampByte(c[2] * k * a + BG[2] * (1 - a))
      );
    }
  }
  return lut;
}


function lerp(a, b, t) {
  return a + (b - a) * t;
}

function noise2(x, y) {
  let v = Math.imul(x + 374761393, 668265263) ^ Math.imul(y + 1274126177, 2246822519);
  v = Math.imul(v ^ (v >>> 13), 1274126177);
  return ((v ^ (v >>> 16)) >>> 0) / 4294967295;
}

function blendPacked(a, b, alpha) {
  const ar = a & 255, ag = (a >>> 8) & 255, ab = (a >>> 16) & 255;
  const br = b & 255, bg = (b >>> 8) & 255, bb = (b >>> 16) & 255;
  return pack(
    clampByte(ar + (br - ar) * alpha),
    clampByte(ag + (bg - ag) * alpha),
    clampByte(ab + (bb - ab) * alpha)
  );
}

// 生成像素风户外背景：天空、太阳、云、远山和近处山坡。
// 背景只绘制在 EMPTY 格子下方，不会覆盖玩家放置的材料。
function createBackdrop(W, H) {
  const pixels = new Uint32Array(W * H);
  const skyTop = [124, 185, 211];
  const skyBottom = [220, 226, 194];
  const farHill = [112, 151, 153];
  const midHill = [111, 158, 123];
  const nearHill = [98, 145, 101];

  for (let y = 0; y < H; y++) {
    const v = y / Math.max(1, H - 1);
    for (let x = 0; x < W; x++) {
      const n = (noise2(x >> 1, y >> 1) - 0.5) * 5;
      let r = lerp(skyTop[0], skyBottom[0], v) + n;
      let g = lerp(skyTop[1], skyBottom[1], v) + n;
      let b = lerp(skyTop[2], skyBottom[2], v) + n;

      const ridge1 = 119 + 10 * Math.sin(x * 0.025) + 6 * Math.sin(x * 0.071 + 1.1);
      const ridge2 = 148 + 9 * Math.sin(x * 0.021 + 0.7) + 5 * Math.sin(x * 0.053);
      const ridge3 = 181 + 5 * Math.sin(x * 0.018 + 2.0) + 3 * Math.sin(x * 0.083);
      if (y >= ridge1) {
        const shade = Math.min(1, (y - ridge1) / 45) * 0.18;
        r = lerp(r, farHill[0], 0.78) - shade * 12 + n;
        g = lerp(g, farHill[1], 0.78) - shade * 8 + n;
        b = lerp(b, farHill[2], 0.78) - shade * 5 + n;
      }
      if (y >= ridge2) {
        r = lerp(r, midHill[0], 0.82) + n;
        g = lerp(g, midHill[1], 0.82) + n;
        b = lerp(b, midHill[2], 0.82) + n;
      }
      if (y >= ridge3) {
        r = lerp(r, nearHill[0], 0.76) + n;
        g = lerp(g, nearHill[1], 0.76) + n;
        b = lerp(b, nearHill[2], 0.76) + n;
      }
      pixels[y * W + x] = pack(clampByte(r), clampByte(g), clampByte(b));
    }
  }

  function pixel(x, y, color) {
    if (x >= 0 && y >= 0 && x < W && y < H) pixels[y * W + x] = pack(color[0], color[1], color[2]);
  }
  function rect(x0, y0, x1, y1, color) {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) pixel(x, y, color);
  }

  // 太阳及柔和光晕。
  for (let y = 20; y <= 66; y++) {
    for (let x = 314; x <= 360; x++) {
      const d = Math.hypot(x - 337, y - 43);
      const i = y * W + x;
      if (d <= 12) pixels[i] = pack(255, 220, 132);
      else if (d <= 21) pixels[i] = blendPacked(pixels[i], pack(255, 228, 157), 0.22);
    }
  }

  // 分层像素云，边缘错落，避免背景显得空白。
  const cloud = [239, 244, 226];
  const cloudShade = [207, 226, 219];
  rect(48, 48, 64, 51, cloudShade); rect(54, 44, 68, 50, cloud);
  rect(43, 49, 72, 52, cloud); rect(58, 41, 64, 44, cloud);
  rect(142, 76, 154, 78, cloudShade); rect(147, 72, 161, 76, cloud);
  rect(138, 77, 166, 79, cloud); rect(152, 69, 158, 72, cloud);

  // 高空冷却云层：分层的冷灰蓝云团，蒸汽进入这里后会在 A 内核中降温凝结。
  const coolCloud = [207, 224, 225];
  const coolLight = [239, 247, 239];
  rect(82, 35, 111, 42, coolCloud); rect(91, 29, 104, 35, coolLight); rect(102, 32, 121, 39, cloud);
  rect(198, 43, 226, 51, coolCloud); rect(205, 37, 218, 44, coolLight); rect(220, 40, 237, 47, cloud);
  rect(286, 57, 314, 64, coolCloud); rect(293, 51, 307, 58, coolLight); rect(307, 55, 323, 62, cloud);
  rect(24, 67, 43, 72, coolCloud); rect(29, 62, 39, 68, coolLight);

  // 山坡上的稀疏树冠像素，作为前景层次，不与可交互材料重叠。
  const tree = [71, 122, 91];
  for (const [tx, ty] of [[22, 184], [34, 181], [104, 187], [124, 183], [286, 186], [370, 182], [386, 187]]) {
    rect(tx - 1, ty + 5, tx + 1, ty + 12, [105, 111, 84]);
    rect(tx - 4, ty, tx + 4, ty + 5, tree);
    rect(tx - 2, ty - 3, tx + 2, ty + 2, [88, 139, 96]);
  }
  return pixels;
}

function glowBackground(mat, i, x, y, background, W, H) {
  // 当前关卡火盆位于画布下半部，天空区域不必逐格搜索邻居。
  if (y < 199 || y > 224) return background;
  let strength = 0;
  for (let dy = -3; dy <= 3; dy++) {
    for (let dx = -3; dx <= 3; dx++) {
      if (dx === 0 && dy === 0) continue;
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      if (mat[ny * W + nx] !== 3) continue;
      const d = Math.abs(dx) + Math.abs(dy);
      strength = Math.max(strength, d === 1 ? 0.26 : d <= 3 ? 0.16 : 0.08);
    }
  }
  return strength > 0 ? blendPacked(background, pack(255, 128, 47), strength) : background;
}

function flickerPacked(color, amount) {
  const r = color & 255, g = (color >>> 8) & 255, b = (color >>> 16) & 255;
  return pack(clampByte(r * amount), clampByte(g * amount), clampByte(b * amount));
}

function drawWorldOverlay(ctx, state, W, H) {
  if (typeof ctx.fillText !== 'function') return;
  const coldRows = Math.max(24, Math.min(H - 1, Number(state.coldRows) || 44));
  const frame = state.raw && Number(state.raw.frame) || 0;
  ctx.save();

  // 高空冷却层边界与温度标签；轻透明，不遮住真实蒸汽/凝结水粒子。
  ctx.fillStyle = 'rgba(74, 139, 172, 0.055)';
  ctx.fillRect(0, 0, W, coldRows);
  if (ctx.beginPath && ctx.moveTo && ctx.lineTo && ctx.stroke) {
    ctx.strokeStyle = 'rgba(62, 123, 151, 0.55)';
    ctx.lineWidth = 0.7;
    if (typeof ctx.setLineDash === 'function') ctx.setLineDash([3, 3]);
    ctx.beginPath(); ctx.moveTo(0, coldRows + 0.5); ctx.lineTo(W, coldRows + 0.5); ctx.stroke();
    if (typeof ctx.setLineDash === 'function') ctx.setLineDash([]);
  }

  ctx.font = 'bold 7px sans-serif';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = 'rgba(235, 247, 245, 0.88)';
  ctx.fillRect(7, 6, 76, 11);
  ctx.fillStyle = 'rgba(39, 83, 100, 0.96)';
  ctx.fillText('高空冷却区 10°C', 11, 14);

  // 地面目标区标牌。
  ctx.fillStyle = 'rgba(244, 246, 225, 0.82)';
  ctx.fillRect(164, 186, 26, 11);
  ctx.fillStyle = 'rgba(22, 39, 34, 0.92)';
  ctx.fillText('火焰区', 167, 194);

  const sx = Number(state.seedX);
  const sy = Number(state.seedY);
  if (Number.isFinite(sx) && Number.isFinite(sy) && sx > 0) {
    const seedState = state.seedState || 'dry';
    ctx.fillStyle = 'rgba(250, 246, 221, 0.88)';
    ctx.fillRect(sx - 21, sy - 27, 43, 10);
    ctx.fillStyle = 'rgba(65, 67, 39, 0.96)';
    ctx.fillText(seedState === 'sprouted' ? '种子已萌发' : seedState === 'germinating' ? '种子吸水中' : seedState === 'burned' ? '种子已烧毁' : '最后一颗种子', sx - 18, sy - 20);

    // 目标种子由内核的状态机驱动外观变化，未萌发时是埋在土面的棕色种子。
    if (seedState === 'sprouted') {
      const sway = Math.sin(frame * 0.08) * 0.7;
      ctx.fillStyle = '#347c48';
      ctx.fillRect(sx - 1, sy - 13, 2, 12);
      ctx.fillRect(sx - 5 + sway, sy - 12, 5, 2);
      ctx.fillRect(sx + 1, sy - 10, 5, 2);
      ctx.fillRect(sx - 8 + sway, sy - 15, 5, 3);
      ctx.fillRect(sx + 3, sy - 14, 5, 3);
      ctx.fillStyle = '#77b95b';
      ctx.fillRect(sx - 7 + sway, sy - 16, 4, 2);
      ctx.fillRect(sx + 4, sy - 15, 4, 2);
      ctx.fillStyle = '#9d7041';
      ctx.fillRect(sx - 3, sy - 2, 6, 3);
    } else if (seedState === 'germinating') {
      const h = 3 + Math.min(6, Number(state.seedMoisture) / 6);
      ctx.fillStyle = '#4c9658';
      ctx.fillRect(sx, sy - h, 2, h);
      ctx.fillRect(sx - 3, sy - h, 4, 2);
      ctx.fillStyle = '#a47a46';
      ctx.fillRect(sx - 3, sy - 1, 6, 3);
    } else if (seedState === 'dry') {
      ctx.fillStyle = '#704526';
      ctx.fillRect(sx - 4, sy - 2, 8, 4);
      ctx.fillStyle = '#c99a5a';
      ctx.fillRect(sx - 2, sy - 2, 3, 1);
      ctx.fillStyle = 'rgba(255,255,255,0.6)';
      ctx.fillRect(sx - 8, sy - 7, 16, 1);
    } else if (seedState === 'burned') {
      ctx.fillStyle = '#3d3530';
      ctx.fillRect(sx - 4, sy - 2, 8, 3);
      ctx.fillStyle = '#80766e';
      ctx.fillRect(sx - 2, sy - 4, 2, 2);
    }
  }
  ctx.restore();
}

function levelOf(life, max, levels) {
  const v = 1 - (life > max ? max : life) / max;
  const l = (v * levels) | 0;
  return l < 0 ? 0 : l > levels - 1 ? levels - 1 : l;
}

export function createRenderer(canvas, state) {
  const W = state.W;
  const H = state.H;
  const n = W * H;
  const backdrop = createBackdrop(W, H);

  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d', { alpha: false });
  const img = ctx.createImageData(W, H);
  const buf = new Uint32Array(img.data.buffer);

  const base = new Uint32Array(MAT_COUNT * 3);
  for (let m = 0; m < MAT_COUNT; m++) {
    const c = COLORS[m];
    for (let s = 0; s < 3; s++) {
      base[m * 3 + s] = c ? pack(c[s][0], c[s][1], c[s][2]) : pack(BG[0], BG[1], BG[2]);
    }
  }

  const ramp = buildTempRamp();
  const fireLut = buildFireLut();
  const steamLut = buildSteamLut();

  const shade = new Uint8Array(n);
  let hs = 2166136261;
  for (let i = 0; i < n; i++) {
    hs = (hs ^ (i * 2654435761)) >>> 0;
    hs = (hs * 16777619) >>> 0;
    shade[i] = hs % 3;
  }

  let view = 'mat';
  const span = TMAX - TMIN;
  const FL = SIM_CONST.FIRE_LIFE;
  const ST = SIM_CONST.STEAM_TEMP;

  // 叠层用：材料色 × 32 档热度，预先合成好，逐格只查一次表
  const HEAT_BINS = 32;
  const heatMix = new Uint32Array(MAT_COUNT * 3 * HEAT_BINS);
  const alphaLut = new Float32Array(256);
  for (let q = 0; q < 256; q++) alphaLut[q] = Math.pow(q / 255, 1.4) * 0.85;
  for (let row = 0; row < MAT_COUNT * 3; row++) {
    const c = base[row];
    const r0 = c & 255, g0 = (c >>> 8) & 255, b0 = (c >>> 16) & 255;
    for (let k = 0; k < HEAT_BINS; k++) {
      const h = ramp[Math.round(k * 255 / (HEAT_BINS - 1))];
      const a = alphaLut[Math.round(k * 255 / (HEAT_BINS - 1))];
      heatMix[row * HEAT_BINS + k] = pack(
        clampByte(r0 + ((h & 255) - r0) * a),
        clampByte(g0 + (((h >>> 8) & 255) - g0) * a),
        clampByte(b0 + (((h >>> 16) & 255) - b0) * a)
      );
    }
  }
  const bgHeat = new Uint32Array(HEAT_BINS);
  for (let k = 0; k < HEAT_BINS; k++) bgHeat[k] = heatMix[k];

  function render() {
    const mat = state.mat;
    const tmp = state.tmp;
    const life = state.life;

    if (view === 'temp') {
      for (let i = 0; i < n; i++) {
        let q = ((tmp[i] - TMIN) * 255 / span) | 0;
        q = q < 0 ? 0 : (q > 255 ? 255 : q);
        buf[i] = ramp[q];
      }
      ctx.putImageData(img, 0, 0);
      drawWorldOverlay(ctx, state, W, H);
      return;
    }

    if (view === 'both') {
      for (let i = 0; i < n; i++) {
        const m = mat[i];
        const s = shade[i];
        let q = ((tmp[i] - TMIN) * 255 / span) | 0;
        q = q < 0 ? 0 : (q > 255 ? 255 : q);
        const k = q >> 3;
        if (m === 0) {
          const heat = ramp[q];
          buf[i] = blendPacked(backdrop[i], heat, alphaLut[Math.round(k * 255 / (HEAT_BINS - 1))] * 0.62);
          continue;
        }
        if ((m === 3 || m === 6) && life) {
          // 火和蒸汽的颜色随寿命变，只有这类格子走算术混合
          const c = m === 3
            ? fireLut[levelOf(life[i], FL, FIRE_LEVELS) * 3 + s]
            : steamLut[levelOf(tmp[i], ST, STEAM_LEVELS) * 3 + s];
          const a = alphaLut[q];
          const r0 = c & 255, g0 = (c >>> 8) & 255, b0 = (c >>> 16) & 255;
          const h = ramp[q];
          buf[i] = pack(
            clampByte(r0 + ((h & 255) - r0) * a),
            clampByte(g0 + (((h >>> 8) & 255) - g0) * a),
            clampByte(b0 + (((h >>> 16) & 255) - b0) * a)
          );
          continue;
        }
        const row = m * 3 + s;
        buf[i] = row < MAT_COUNT * 3 ? heatMix[row * HEAT_BINS + k] : bgHeat[k];
      }
      ctx.putImageData(img, 0, 0);
      drawWorldOverlay(ctx, state, W, H);
      return;
    }

    for (let i = 0; i < n; i++) {
      const m = mat[i];
      const s = shade[i];
      const x = i % W;
      const y = (i - x) / W;
      let c;
      if (m === 0) {
        c = glowBackground(mat, i, x, y, backdrop[i], W, H);
      } else if (m === 3 && life) {
        const ageLevel = levelOf(life[i], FL, FIRE_LEVELS);
        // 火舌尖端偏白黄，越靠近火焰根部越偏橙红。
        const heightLevel = Math.max(0, Math.min(FIRE_LEVELS - 1, Math.floor((y - 198) * 0.42)));
        const fireLevel = Math.max(ageLevel, heightLevel);
        const baseFire = fireLut[fireLevel * 3 + s];
        const frame = state.raw && Number(state.raw.frame) || 0;
        const pulse = 0.84 + 0.20 * (0.5 + 0.5 * Math.sin(frame * 0.43 + i * 0.17));
        c = flickerPacked(baseFire, pulse);
      } else if (m === 6 && tmp) {
        c = steamLut[levelOf(tmp[i], ST, STEAM_LEVELS) * 3 + s];
      } else {
        c = base[m * 3 + s] || base[0];
      }
      buf[i] = c;
    }
    ctx.putImageData(img, 0, 0);
    drawWorldOverlay(ctx, state, W, H);
  }

  return {
    W,
    H,
    ctx,
    render,
    get view() {
      return view;
    },
    set view(v) {
      view = v === 'temp' || v === 'both' ? v : 'mat';
    }
  };
}
