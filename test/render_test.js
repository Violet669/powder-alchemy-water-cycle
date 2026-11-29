// B/C 渲染联调测试：背景、材料颜色和火焰动画均应写入 ImageData。
// 运行：node test/render_test.js
import assert from 'node:assert/strict';
import { createRenderer } from '../src/render/renderer.js';
import { MAT } from '../src/render/palette.js';

const W = 400, H = 240;
let lastPixels = null;
const ctx = {
  createImageData(w, h) {
    return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
  },
  putImageData(image) {
    lastPixels = new Uint8ClampedArray(image.data);
  },
  save() {},
  restore() {},
  fillText() {},
  fillRect() {},
  beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, setLineDash() {},
};
const canvas = { width: 0, height: 0, getContext: () => ctx };
const mat = new Uint8Array(W * H);
const tmp = new Float32Array(W * H).fill(20);
const life = new Uint16Array(W * H);
const raw = { frame: 0 };
const state = { W, H, mat, tmp, life, raw, seedX: 320, seedY: 220, seedState: 'dry', seedMoisture: 0, coldRows: 44 };
const renderer = createRenderer(canvas, state);

function pixel(x, y) {
  const i = (y * W + x) * 4;
  return Array.from(lastPixels.slice(i, i + 3));
}

renderer.render();
const sky = pixel(12, 15);
assert.ok(sky.some(v => v > 100), '空白区域应显示明亮的天空背景，不能是纯黑');
assert.ok(sky[2] > sky[0], '天空背景应有蓝绿色调');

const seedIndex = 220 * W + 320;
mat[seedIndex] = MAT.SEED;
renderer.render();
const seedColor = pixel(320, 220);
assert.ok(seedColor[0] > seedColor[1] && seedColor[0] > seedColor[2], '干燥种子应呈棕褐色，不能开局就是绿色小苗');
state.seedState = 'sprouted';
renderer.render();
assert.ok(lastPixels.length === W * H * 4, '种子萌发状态应可正常绘制');

const fireIndex = 210 * W + 184;
mat[fireIndex] = MAT.FIRE;
life[fireIndex] = 3600;
raw.frame = 0;
renderer.render();
const fireFrameA = pixel(184, 210);
raw.frame = 3;
renderer.render();
const fireFrameB = pixel(184, 210);
assert.notDeepEqual(fireFrameA, fireFrameB, '火焰应随仿真帧闪烁变化');

renderer.view = 'temp';
renderer.render();
assert.equal(lastPixels.length, W * H * 4, '温度视图仍应完整输出像素数据');

console.log('[PASS] 空白区域显示天空背景');
console.log('[PASS] 干燥种子使用棕褐色调，萌发状态由画面叠加显示');
console.log('[PASS] 火焰颜色随时间闪烁');
console.log('[PASS] 温度视图正常生成像素数据');
console.log('渲染测试通过 4 项');
