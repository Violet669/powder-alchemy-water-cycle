// A 模块自测（CJS 运行版）：工程 type=module，.js 会被当 ESM，
// 因此这里用 vm 按老脚本方式加载 A 的 UMD 内核，再跑原有断言。
// 运行：node test/sim_test.cjs
'use strict';

const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const assert = require('node:assert');

const base = path.join(__dirname, '../src/sim');
const ctx = vm.createContext({ console });
vm.runInContext(fs.readFileSync(path.join(base, 'materials.js'), 'utf8'), ctx, { filename: 'materials.js' });
vm.runInContext(fs.readFileSync(path.join(base, 'sim.js'), 'utf8'), ctx, { filename: 'sim.js' });

const { PowderSim, countMaterial, MAT, MATERIALS } = ctx.PowderAlchemy;

let passed = 0;
function ok(name, fn) {
  fn();
  passed++;
  console.log('  [PASS] ' + name);
}

function newSim(W, H, seed) {
  const sim = new PowderSim(W, H, seed === undefined ? 1 : seed);
  // 底部与左右两侧加石墙，避免材料掉出边界
  for (let x = 0; x < W; x++) sim.paint(x, H - 1, MAT.STONE, 0);
  for (let y = 0; y < H; y++) { sim.paint(0, y, MAT.STONE, 0); sim.paint(W - 1, y, MAT.STONE, 0); }
  return sim;
}

// 返回某种材料第一次出现的下标，找不到返回 -1
function indexOf(sim, mat) {
  for (let i = 0; i < sim.cells.length; i++) if (sim.cells[i] === mat) return i;
  return -1;
}

console.log('材料表：' + MATERIALS.map((m) => m.id + ':' + m.name).join(' '));

// 1. 沙子下落并停在石板上
ok('沙子受重力落到地面', () => {
  const sim = newSim(16, 16);
  sim.paint(8, 2, MAT.SAND, 0);
  for (let f = 0; f < 30; f++) sim.step();
  assert.strictEqual(sim.cells[14 * 16 + 8], MAT.SAND, '沙子应停在 y=14');
  assert.strictEqual(countMaterial(sim, MAT.SAND), 1, '沙子数量不应变化');
});

// 2. 质量守恒
ok('沙子长时间模拟后数量守恒', () => {
  const sim = newSim(32, 32);
  sim.paint(16, 4, MAT.SAND, 3);
  const before = countMaterial(sim, MAT.SAND);
  for (let f = 0; f < 200; f++) sim.step();
  const after = countMaterial(sim, MAT.SAND);
  assert.strictEqual(after, before, '沙粒数应保持 ' + before + '，实际 ' + after);
});

// 3. 水会水平铺开（比沙堆更平）
ok('水在底面铺开', () => {
  const sim = newSim(48, 24);
  sim.paint(24, 3, MAT.WATER, 2);
  for (let f = 0; f < 300; f++) sim.step();

  let minX = 1e9, maxX = -1;
  for (let x = 0; x < 48; x++) {
    if (sim.cells[22 * 48 + x] === MAT.WATER) { if (x < minX) minX = x; if (x > maxX) maxX = x; }
  }
  assert.ok(maxX - minX >= 3, '底部水应铺开至少 3 格，实际跨度 ' + (maxX - minX));
});

// 4. 水浇灭火并产生蒸汽
ok('水浇灭火并生成蒸汽', () => {
  const sim = newSim(16, 16);
  sim.paint(8, 14, MAT.FIRE, 0);
  sim.paint(8, 10, MAT.WATER, 1);
  for (let f = 0; f < 20; f++) sim.step();
  assert.strictEqual(countMaterial(sim, MAT.FIRE), 0, '火应被浇灭');
  assert.ok(countMaterial(sim, MAT.STEAM) > 0, '应生成蒸汽');
});

// 5. 火焰作为火盆中的燃烧区域保持位置，不再像蒸汽一样每帧向上漂移。
ok('火焰保持在燃烧位置，视觉闪烁由渲染层负责', () => {
  const sim = newSim(24, 24);
  sim.paint(12, 12, MAT.FIRE, 0);
  for (let f = 0; f < 20; f++) sim.step();
  assert.strictEqual(sim.cells[12 * 24 + 12], MAT.FIRE, '火焰应留在原燃烧位置');
  assert.strictEqual(countMaterial(sim, MAT.FIRE), 1, '单个火焰源不应散成漂浮气体');
});

// 6. 玩家直接把水画在火焰位置，也必须产生蒸汽而不是覆盖火焰。
ok('水直接画在火焰上会立即生成蒸汽', () => {
  const sim = newSim(24, 24);
  sim.paint(12, 12, MAT.FIRE, 0);
  sim.paint(12, 12, MAT.WATER, 0);
  assert.strictEqual(sim.cells[12 * 24 + 12], MAT.STEAM, '火焰位置应变为蒸汽');
  assert.strictEqual(countMaterial(sim, MAT.FIRE), 0, '直接接触后火焰应熄灭');
});

// 水 brush 再次扫过蒸汽/小苗时，不应擦除反应产物或目标材料。
ok('重复水刷保留蒸汽并保护目标小苗', () => {
  const sim = newSim(24, 24);
  sim.paint(8, 8, MAT.STEAM, 0);
  sim.paint(12, 12, MAT.SEED, 0);
  sim.paint(8, 8, MAT.WATER, 0);
  sim.paint(12, 12, MAT.WATER, 0);
  assert.strictEqual(sim.cells[8 * 24 + 8], MAT.STEAM, '重复水刷不能覆盖已生成的蒸汽');
  assert.strictEqual(sim.cells[12 * 24 + 12], MAT.SEED, '浇水不能直接删除小苗');
});

// 7. 火会烧毁种子（关卡失败条件）
ok('火烧毁种子', () => {
  const sim = newSim(16, 16);
  sim.paint(8, 13, MAT.SEED, 0);
  sim.paint(8, 14, MAT.FIRE, 0);
  for (let f = 0; f < 40; f++) sim.step();
  assert.strictEqual(countMaterial(sim, MAT.SEED), 0, '种子应被烧毁');
});

// 6. 同 seed 结果可复现
ok('同 seed 结果一致', () => {
  const a = newSim(32, 32, 7);
  const b = newSim(32, 32, 7);
  a.paint(10, 5, MAT.SAND, 2);
  a.paint(22, 5, MAT.WATER, 2);
  b.paint(10, 5, MAT.SAND, 2);
  b.paint(22, 5, MAT.WATER, 2);
  for (let f = 0; f < 120; f++) { a.step(); b.step(); }
  assert.strictEqual(Buffer.compare(Buffer.from(a.cells), Buffer.from(b.cells)), 0, '两次结果应完全一致');
});

// 7. 温度扩散：火焰所在格温度升高，并向周围传导
ok('火焰加热自身与周围温度', () => {
  const sim = newSim(32, 32);
  sim.paint(16, 30, MAT.FIRE, 2);
  for (let f = 0; f < 10; f++) sim.step();

  let maxTemp = 0;
  for (let i = 0; i < sim.temp.length; i++) if (sim.temp[i] > maxTemp) maxTemp = sim.temp[i];
  assert.ok(maxTemp > 80, '火焰格温度应明显高于常温，实际最高 ' + maxTemp.toFixed(1));

  let warm = 0;
  for (let i = 0; i < sim.temp.length; i++) if (sim.temp[i] > 25) warm++;
  assert.ok(warm > 10, '热量应扩散到周围若干格，实际 ' + warm + ' 格高于 25 度');
});

// 8. 温度低于凝结阈值时，蒸汽变成水，且水继承温度
ok('蒸汽降温后凝结成水', () => {
  const sim = newSim(32, 32);
  const i = 5 * 32 + 16; // 必须位于高空冷却区
  sim.cells[i] = MAT.STEAM;
  sim.life[i] = 900;
  sim.temp[i] = 30;                 // 低于 45℃
  sim.wakeAt(i);

  let waterIdx = -1;
  for (let f = 0; f < 20; f++) {
    sim.step();
    waterIdx = indexOf(sim, MAT.WATER);
    if (waterIdx >= 0) break;
  }
  assert.ok(waterIdx >= 0, '高空低温蒸汽应凝结成水');
  assert.ok(sim.temp[waterIdx] <= 50, '凝结水应继承低温，实际 ' + sim.temp[waterIdx].toFixed(1));
  assert.ok(sim.stats().condensed > 0, '内核应累计记录真实凝结事件');
});

// 9. 高温蒸汽保持气态，不会因"寿命"凭空变水
ok('高温蒸汽保持气态', () => {
  const sim = newSim(48, 48);
  sim.temp.fill(90);
  const i = 24 * 48 + 24;
  sim.cells[i] = MAT.STEAM;
  sim.life[i] = 900;
  sim.temp[i] = 90;
  sim.wakeAt(i);
  for (let f = 0; f < 6; f++) sim.step();
  assert.ok(countMaterial(sim, MAT.STEAM) > 0, '90℃ 的蒸汽不应凝结');
});

// 高温蒸汽即使寿命计数耗尽，也不能仅因时间到期就凝结。
ok('高温蒸汽寿命到期仍保持气态，必须进入冷却区', () => {
  const sim = newSim(48, 48);
  sim.temp.fill(90);
  const i = 20 * 48 + 24; // 位于 coldRows 以下
  sim.cells[i] = MAT.STEAM;
  sim.life[i] = 1;
  sim.temp[i] = 90;
  sim.wakeAt(i);
  for (let f = 0; f < 4; f++) sim.step();
  assert.ok(countMaterial(sim, MAT.STEAM) > 0, '高温蒸汽不能因寿命到期直接变成水');
  assert.strictEqual(sim.stats().condensed, 0, '未进入冷却区时不应计入凝结事件');
});

// 10. 高空冷却区自己会降到低温
ok('高空冷却区温度低于常温', () => {
  const sim = newSim(64, 64);
  for (let f = 0; f < 80; f++) sim.step();
  const t = sim.temp[5 * 64 + 32];
  assert.ok(t < 15, '冷却区应接近 10℃，实际 ' + t.toFixed(1));
});

// 11. 蒸汽升入冷却区后凝结降雨
ok('蒸汽进入冷却区后凝结降雨', () => {
  const sim = newSim(64, 64);            // coldRows = 19
  const i = 21 * 64 + 32;
  sim.cells[i] = MAT.STEAM;
  sim.life[i] = 900;
  sim.temp[i] = 95;
  sim.wakeAt(i);

  let condensed = false;
  for (let f = 0; f < 60; f++) {
    sim.step();
    if (countMaterial(sim, MAT.WATER) > 0) { condensed = true; break; }
  }
  assert.ok(condensed, '进入高空的蒸汽应凝结成水并下落');
});

// 12. 种子吸水后进入萌发状态
ok('种子吸水后萌发', () => {
  const sim = newSim(48, 48);
  sim.paint(24, 45, MAT.SEED, 1);      // 种子落在地面
  sim.paint(24, 42, MAT.WATER, 3);     // 水积在种子周围
  for (let f = 0; f < 300; f++) sim.step();
  const st = sim.stats();
  assert.ok(st.seedMoisture > 0, '种子应吸收到水分');
  assert.notStrictEqual(st.seedState, 'dry', '种子应进入萌发或幼苗状态');
});

// 13. 明火会烧毁种子
ok('明火烧毁种子', () => {
  const sim = newSim(32, 32);
  sim.paint(16, 20, MAT.SEED, 1);
  sim.paint(16, 18, MAT.FIRE, 1);
  for (let f = 0; f < 3; f++) sim.step();
  assert.strictEqual(sim.stats().seedState, 'burned');
});

// 14. 有风时蒸汽横向漂移
ok('顺风时蒸汽横向漂移', () => {
  const sim = newSim(64, 64);
  sim.wind = 1;
  const i = 40 * 64 + 20;
  sim.cells[i] = MAT.STEAM;
  sim.life[i] = 900;
  sim.temp[i] = 95;
  sim.wakeAt(i);

  let x = 20;
  for (let f = 0; f < 40; f++) {
    sim.step();
    const idx = indexOf(sim, MAT.STEAM);
    if (idx >= 0) x = idx % 64;
  }
  assert.ok(x > 25, '顺风应向右漂移，实际 x=' + x);
});

console.log('\n字符画演示（沙 + 水 + 火 + 石地板）：');
{
  const sim = newSim(60, 20);
  sim.paint(12, 2, MAT.SAND, 4);
  sim.paint(30, 2, MAT.WATER, 4);
  sim.paint(48, 16, MAT.FIRE, 1);
  for (let f = 0; f < 120; f++) sim.step();
  console.log(sim.ascii(0, 0, 60, 20));
  const s = sim.stats();
  console.log('统计：沙=' + s.sand + ' 水=' + s.water + ' 火=' + s.fire + ' 蒸汽=' + s.steam +
    ' 活跃区块=' + s.activeChunks + '/' + s.chunkTotal);
}

// 8. 性能：320x180 满图跑 300 帧
{
  const W = 320, H = 180;
  const sim = new PowderSim(W, H);
  for (let x = 40; x < 280; x += 3) sim.paint(x, 20, MAT.SAND, 3);
  sim.paint(160, 40, MAT.WATER, 12);

  const t0 = process.hrtime.bigint();
  for (let f = 0; f < 300; f++) sim.step();
  const t1 = process.hrtime.bigint();
  const totalMs = Number(t1 - t0) / 1e6;

  const s = sim.stats();
  console.log('\n性能（320x180，300 帧）：');
  console.log('  总耗时 ' + totalMs.toFixed(1) + ' ms，平均 ' + (totalMs / 300).toFixed(2) + ' ms/帧');
  console.log('  理论帧率 ' + (1000 / (totalMs / 300)).toFixed(0) + ' FPS');
  console.log('  末尾活跃区块 ' + s.activeChunks + '/' + s.chunkTotal +
    '（占比 ' + (100 * s.activeChunks / s.chunkTotal).toFixed(0) + '%）');

  assert.ok(totalMs / 300 < 16, '单帧应低于 16ms，实际 ' + (totalMs / 300).toFixed(2) + ' ms');
}

console.log('\n全部 ' + passed + ' 项测试通过');
