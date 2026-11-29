// C 模块自测：配额扣减与按帧回放
// 运行：node test/game_test.js
import assert from 'node:assert/strict';
import { createQuota } from '../src/game/quota.js';
import { createReplayCursor } from '../src/game/save.js';
import { createFakeSim } from '../src/sim/fake.js';
import { LEVEL1, buildLevel } from '../src/game/level.js';
import { MAT } from '../src/render/palette.js';

const q = createQuota({ 1: 10, 2: 4 });
assert.equal(q.left(1), 10);
assert.equal(q.trySpendAmount(1, 6), true);
assert.equal(q.left(1), 4, '按实际变化的 6 格扣减');
assert.equal(q.trySpendAmount(1, 5), false, '额度不足时整笔拒绝');
assert.equal(q.left(1), 4, '拒绝后不应扣减');
assert.equal(q.trySpendAmount(1, 0), true);
q.reset();
assert.equal(q.left(1), 10, '重开后恢复配额');
console.log('[PASS] 配额按实际格数扣减，拒绝时不扣减，重开可恢复');

const cursor = createReplayCursor([
  { frame: 3, x: 3, y: 0, mat: 2, r: 1 },
  { frame: 0, x: 0, y: 0, mat: 1, r: 1 },
  { frame: 3, x: 4, y: 0, mat: 0, r: 1 },
]);
const seen = [];
assert.equal(cursor.applyFrame(0, (...op) => seen.push(op)), 1);
assert.deepEqual(seen.map(x => x[0]), [0], '第 0 帧只执行第 0 帧操作');
assert.equal(cursor.applyFrame(2, (...op) => seen.push(op)), 0, '未到时间不能提前执行');
assert.equal(cursor.applyFrame(3, (...op) => seen.push(op)), 2, '第 3 帧执行两条操作');
assert.deepEqual(seen.map(x => x[0]), [0, 3, 4], '同帧操作保持记录顺序');
assert.equal(cursor.done, true);
assert.equal(cursor.remaining, 0);
console.log('[PASS] 回放按原始帧调度，且同一帧保持操作顺序');

// 假内核备用路径也必须能被 C 的关卡初始化正确装配。
const fake = createFakeSim(400, 240);
const scene = buildLevel(fake, LEVEL1);
assert.equal(fake.mat[scene.seedY * fake.W + scene.seedX], MAT.SEED);
assert.equal(scene.seedCount, 8, '开局应是一颗可见的干燥种子，而不是已经长成的小苗');
assert.equal(scene.fireCount > 50, true, '火焰应有不规则的火苗轮廓');
assert.equal(fake.mat[(fake.H - 1) * fake.W + 20], MAT.STONE, '底部应有石地板');
assert.equal(fake.mat[20 * fake.W + 20], MAT.EMPTY, '假内核预置场景应被清空');
assert.equal(fake.life[210 * fake.W + 180], 3600, '火焰应设置足够长的寿命');
assert.equal(fake.tmp.length, fake.W * fake.H, '假内核温度数组必须可被渲染层读取');
// 玩家将水直接画在火焰上时，假内核也必须产生蒸汽。
fake.paint(180, 210, MAT.WATER, 0);
assert.ok(fake.mat.includes(MAT.STEAM), '水直接接触火焰应生成蒸汽');
const seedCell = scene.seedY * fake.W + scene.seedX;
fake.paint(scene.seedX, scene.seedY, MAT.WATER, 0);
assert.equal(fake.mat[seedCell], MAT.SEED, '浇水不应直接擦掉目标小苗');
console.log('[PASS] 假内核可使用统一关卡初始化，并支持最小水火反应');

console.log('game 测试通过 3 项');
