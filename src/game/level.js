// 关卡定义（C 负责）：第一关「引水灭火救种子」
// 分辨率固定 400×240，与 A 仿真内核、B 渲染层保持一致。
import { MAT } from '../render/palette.js';

export const LEVEL1 = {
  id: 'level-1',
  name: '第一关 · 最后一颗种子',
  seed: 20261129,
  // A 内核提供的高空冷却带与风向；蒸汽先上升，在冷区凝结后向右侧种子降雨。
  coldRows: 44,
  wind: 1,
  objective: '任务：让同一批水完成一次水循环。水接触火焰后变成蒸汽，蒸汽上升进入高空冷却区，遇冷凝结成水滴并落下。雨水到达干燥种子后，种子吸水萌发才算获救。不能直接在种子旁放水。',
  quota: {
    [MAT.SAND]: 600,
    [MAT.WATER]: 1200,
    [MAT.FIRE]: 0,
    [MAT.STONE]: 300,
    [MAT.SEED]: 0,
    [MAT.STEAM]: 0,
  },
  allowed: [MAT.SAND, MAT.WATER, MAT.STONE],
};

function cellArray(sim) {
  const cells = sim.cells || sim.mat;
  if (!cells) throw new Error('仿真对象缺少 cells/mat 网格数组');
  return cells;
}

function cellIndex(sim, x, y) {
  return typeof sim.idx === 'function' ? sim.idx(x, y) : y * sim.W + x;
}

function paintRect(sim, x0, y0, x1, y1, mat) {
  const cells = cellArray(sim);
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (x < 0 || y < 0 || x >= sim.W || y >= sim.H) continue;
      if (typeof sim.inb === 'function' && !sim.inb(x, y)) continue;
      const i = cellIndex(sim, x, y);
      cells[i] = mat;
      if (sim.life) sim.life[i] = 0;
      if (sim.temp) sim.temp[i] = 20;
      if (sim.tmp) sim.tmp[i] = 20;
      if (typeof sim.wakeAt === 'function') sim.wakeAt(i);
    }
  }
}

function terrainTop(x) {
  // 柔和起伏的地面，避免整条底边像一堵笔直的灰墙。
  return 224 + Math.round(2.3 * Math.sin(x * 0.035) + 1.2 * Math.sin(x * 0.091));
}

function paintFireShape(sim) {
  // 三个相互交叠的火舌：中间最高，两侧略低，底部汇成较宽的火焰根部。
  // 这样比整块矩形火焰更接近像素风篝火的轮廓。
  const cells = cellArray(sim);
  const occupied = new Set();
  const lobes = [
    { cx: 184, tipY: 198, height: 20, maxHalf: 8 },
    { cx: 176, tipY: 204, height: 14, maxHalf: 4 },
    { cx: 192, tipY: 203, height: 15, maxHalf: 4 },
  ];

  for (const lobe of lobes) {
    for (let dy = 0; dy <= lobe.height; dy++) {
      const y = lobe.tipY + dy;
      const half = Math.max(1, Math.round(lobe.maxHalf * Math.pow(dy / lobe.height, 0.82)));
      for (let dx = -half; dx <= half; dx++) {
        const x = lobe.cx + dx;
        // 轻微缺口与不对称边缘形成跳动的火舌轮廓。
        const edge = Math.abs(dx) === half;
        if (edge && ((x * 13 + y * 7) % 5 === 0)) continue;
        occupied.add(y * sim.W + x);
      }
    }
  }

  for (const i of occupied) {
    const x = i % sim.W;
    const y = (i - x) / sim.W;
    if (x < 0 || y < 0 || x >= sim.W || y >= sim.H) continue;
    cells[i] = MAT.FIRE;
    if (sim.life) sim.life[i] = 3600;
    if (sim.temp) sim.temp[i] = 120;
    if (sim.tmp) sim.tmp[i] = 120;
    if (typeof sim.wakeAt === 'function') sim.wakeAt(i);
  }
  return occupied.size;
}

// 在指定矩形内写入材料，并唤醒所在区块（若内核支持）。
export function buildLevel(sim, level = LEVEL1) {
  const W = sim.W;
  const H = sim.H;
  const cells = cellArray(sim);

  // 关卡重建时同步重置仿真物理状态和水循环计数。
  if ('coldRows' in sim) sim.coldRows = level.coldRows ?? sim.coldRows;
  if ('wind' in sim) sim.wind = level.wind ?? sim.wind;
  if ('seedState' in sim) sim.seedState = 'dry';
  if ('seedMoisture' in sim) sim.seedMoisture = 0;
  if ('condensedCount' in sim) sim.condensedCount = 0;

  cells.fill(MAT.EMPTY);
  if (sim.life) sim.life.fill(0);
  if (sim.temp) sim.temp.fill(20);
  if (sim.tmp) sim.tmp.fill(20);

  // 起伏地面：让世界下半部有可辨认的地形，不再只有一条平直底板。
  for (let x = 0; x < W; x++) {
    const top = terrainTop(x);
    paintRect(sim, x, top, x, H - 1, MAT.STONE);
  }

  // 两处天然岩层，作为搭建水道时的参照物。
  paintRect(sim, 42, 216, 91, 222, MAT.STONE);
  paintRect(sim, 260, 218, 285, 223, MAT.STONE);

  // 中央石制火盆：底座与两侧挡边围出燃烧区域。
  paintRect(sim, 158, 222, 212, 229, MAT.STONE);
  paintRect(sim, 158, 213, 164, 221, MAT.STONE);
  paintRect(sim, 206, 213, 212, 221, MAT.STONE);
  const fireCount = paintFireShape(sim);

  // 右侧干燥种子：开局不是已经长成的小苗，而是一颗等待雨水救援的种子。
  // 使用 7 个相连像素保持可见；B 渲染层会根据 dry/germinating/sprouted 绘制不同外观。
  const seedX = 230;
  const groundY = terrainTop(seedX);
  const seedY = groundY - 1;
  const seedPattern = [
    [-1, -1], [0, -1], [1, -1],
    [-2, 0], [-1, 0], [0, 0], [1, 0], [2, 0],
  ];
  for (const [dx, dy] of seedPattern) {
    const x = seedX + dx;
    const y = seedY + dy;
    if (x < 0 || y < 0 || x >= W || y >= H) continue;
    const i = cellIndex(sim, x, y);
    cells[i] = MAT.SEED;
    if (sim.life) sim.life[i] = 0;
    if (typeof sim.wakeAt === 'function') sim.wakeAt(i);
  }

  return {
    seedCount: seedPattern.length,
    seedX,
    seedY,
    fireCount,
  };
}
