// 水循环关卡真实内核整合测试：水灭火→蒸汽上升→高空冷却凝结→降雨→种子萌发。
// 运行：node test/integration_test.js
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { LEVEL1, buildLevel } from '../src/game/level.js';
import { evaluate } from '../src/game/rules.js';

const context = vm.createContext({ console });
const simDir = new URL('../src/sim/', import.meta.url);
vm.runInContext(fs.readFileSync(new URL('materials.js', simDir), 'utf8'), context, { filename: 'materials.js' });
vm.runInContext(fs.readFileSync(new URL('sim.js', simDir), 'utf8'), context, { filename: 'sim.js' });

const { PowderSim, MAT } = context.PowderAlchemy;
const sim = new PowderSim(400, 240, LEVEL1.seed);
sim.coldRows = LEVEL1.coldRows;
sim.wind = LEVEL1.wind;
const scene = buildLevel(sim, LEVEL1);
let waterQuota = LEVEL1.quota[MAT.WATER];
let waterUsed = false;
let waterReactedWithFire = false;
let condensationObserved = false;
let lastCondensed = 0;

function protectedCell(x, y) {
  return Math.abs(x - scene.seedX) <= 12 && y >= scene.seedY - 18 && y <= scene.seedY + 2;
}

function paintBrush(cx, cy, radius) {
  const r2 = radius * radius;
  const points = [];
  let cost = 0;
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      if (dx * dx + dy * dy > r2) continue;
      const x = cx + dx, y = cy + dy;
      if (x < 0 || y < 0 || x >= sim.W || y >= sim.H || protectedCell(x, y)) continue;
      const i = y * sim.W + x;
      if (sim.cells[i] === MAT.WATER || sim.cells[i] === MAT.STEAM || sim.cells[i] === MAT.SEED) continue;
      points.push([x, y]);
      cost++;
    }
  }
  assert.ok(cost <= waterQuota, '水操作不能超过配额');
  waterQuota -= cost;
  for (const [x, y] of points) sim.paint(x, y, MAT.WATER, 0);
  waterUsed = true;
}

function observe() {
  const stats = sim.stats();
  if (waterUsed && stats.steam > 0) waterReactedWithFire = true;
  if (stats.condensed > lastCondensed) condensationObserved = true;
  lastCondensed = Math.max(lastCondensed, stats.condensed);
  return stats;
}

// 用三道水线覆盖火焰上、中、下部；同一批水之后继续参与蒸发、凝结和降雨。
for (const y of [198, 206, 214]) {
  for (let x = 168; x <= 202; x++) paintBrush(x, y, 3);
  for (let i = 0; i < 60; i++) { sim.step(); observe(); }
}

let stats = observe();
assert.equal(stats.fire, 0, '水流应扑灭火盆中的全部明火');
assert.ok(waterReactedWithFire, '水接触火焰应生成蒸汽');
assert.equal(stats.seedState, 'dry', '灭火后种子不应自动获救，必须等待降雨');
assert.ok(waterQuota > 0, '灭火用水后仍应保留部分水配额');

// 玩家试图直接给种子旁边放水时，C 的保护区规则会拒绝；测试中也不直接浇种子。
assert.ok(protectedCell(scene.seedX, scene.seedY), '种子保护区应覆盖种子本体');

let sproutFrame = -1;
for (let i = 0; i < 1500; i++) {
  sim.step();
  stats = observe();
  if (stats.seedState === 'sprouted') { sproutFrame = i; break; }
}
assert.ok(condensationObserved, '高空冷却应使蒸汽凝结成液态水');
assert.ok(stats.condensed > 0, '内核应累计记录凝结水滴');
assert.equal(stats.seedState, 'sprouted', '凝结雨水落到种子旁后应使种子萌发');
assert.equal(stats.sprouted, true);
assert.equal(stats.fire, 0, '通关时明火必须全部熄灭');

const result = evaluate(stats, {
  initialSeed: scene.seedCount,
  waterUsed,
  waterReactedWithFire,
  condensationObserved,
  seedSprouted: true,
  fireOutBeforeWater: false,
  waterExhausted: false,
});
assert.equal(result.status, 'win', '完整水循环并让种子萌发后应当胜利');
console.log('[PASS] 水火反应：水变成蒸汽并熄灭火焰');
console.log('[PASS] 高空冷却：蒸汽遇冷凝结成水滴');
console.log('[PASS] 降雨救援：凝结水落下并使种子萌发（第 ' + sproutFrame + ' 帧）');
console.log('[PASS] 完整通关：剩余水配额 ' + waterQuota + '，累计凝结 ' + stats.condensed + ' 滴');
