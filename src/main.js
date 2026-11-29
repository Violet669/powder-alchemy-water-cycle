// 整合入口（C 负责）：装配 A 仿真内核 + B 渲染交互 + C 关卡/配额/判定/存档/UI。
// 加载顺序见 index.html：A 的 UMD 文件先以普通 <script> 加载，再执行本模块。
import { createRenderer } from './render/renderer.js';
import { createPointer } from './ui/input.js';
import { createHud } from './ui/hud.js';
import { createFakeSim } from './sim/fake.js';
import { MAT } from './render/palette.js';
import { LEVEL1, buildLevel } from './game/level.js';
import { evaluate } from './game/rules.js';
import { createQuota } from './game/quota.js';
import { createRecorder, createReplayCursor } from './game/save.js';
import { createGameUi } from './game/ui.js';

const W = 400;
const H = 240;

const VIEWS = ['mat', 'temp', 'both'];
const VIEW_LABEL = { mat: '材料视图', temp: '温度场', both: '温度叠层' };

// ---------- 内核持有者：重开关卡时替换 raw 实例，适配层始终读 holder.raw ----------
const holder = { raw: null, real: false };
let lastCondensedCount = 0;
let condensationObserved = false;

function makeSim() {
  const PA = window.PowderAlchemy;
  if (PA && PA.PowderSim) {
    holder.raw = new PA.PowderSim(W, H, LEVEL1.seed);
    // 把凝结带放在较高处，并设置向种子方向的微风，让蒸汽有时间横向漂移。
    holder.raw.coldRows = LEVEL1.coldRows;
    holder.raw.wind = LEVEL1.wind;
    holder.real = true;
  } else {
    holder.raw = createFakeSim(W, H);
    holder.real = false;
  }
}

function makeState() {
  return {
    W,
    H,
    get raw() { return holder.raw; },
    get life() { return holder.raw.life; },
    get mat() { return holder.raw.cells || holder.raw.mat; },
    get tmp() { return holder.raw.temp || holder.raw.tmp; },
    get seedState() { return holder.raw.seedState || 'dry'; },
    get seedMoisture() { return holder.raw.seedMoisture || 0; },
    get seedMoistureMax() { return holder.raw.seedMoistureMax || 40; },
    get coldRows() { return holder.raw.coldRows || LEVEL1.coldRows; },
    get seedX() { return seedX; },
    get seedY() { return seedY; },
    step() { holder.raw.step(); },
    paint(x, y, m, r) { guardedPaint(x, y, m, r); },
  };
}

// ---------- 关卡玩法状态 ----------
const quota = createQuota(LEVEL1.quota);
const recorder = createRecorder();
let ended = false;
let paused = false;
let waterUsed = false;             // 玩家是否放过水
let waterReactedWithFire = false;   // 是否观察到水与火发生反应（生成蒸汽）
let fireOutBeforeWater = false;     // 用水之前火是否已自行熄灭（若是则不能判胜）
let replayCursor = null;            // 按原始仿真帧推进的回放游标
let replayTargetFrame = null;       // 存档时的最终仿真帧，回放到该帧后暂停
let gameUi = null;
let initialFireCount = 0;
let initialSeedCount = 1;
let seedX = 0;
let seedY = 0;
let seedWatered = false; // 仅当 A 内核状态机进入 sprouted 才算救援成功
let waterExhaustedFrame = null;   // 配额耗尽后给已放置的水留出反应时间
let actionHintText = '';
let actionHintUntil = 0;

function setActionHint(message, frames = 150, kind = 'info') {
  actionHintText = message;
  actionHintUntil = (holder.raw && holder.raw.frame || 0) + frames;
  if (gameUi) gameUi.setHint(message, kind);
}

// 将已通过 C 规则检查的笔刷操作交给内核；不直接改 cells（保留火寿命与区块唤醒）
function isSeedProtectionCell(x, y) {
  // 保护种子周边区域：禁止玩家直接把水画到种子旁边，必须靠高空凝结后的雨水救援。
  return Math.abs(x - seedX) <= 12 && y >= seedY - 18 && y <= seedY + 2;
}

function paintDirect(x, y, m, r) {
  const raw = holder.raw;
  if (m === MAT.WATER && typeof raw.paint === 'function') {
    // 水刷避开种子保护区；逐格调用半径 0，仍由 A 内核负责水火反应与区块唤醒。
    const radius = Math.max(0, Math.floor(Number(r) || 0));
    const r2 = radius * radius;
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (dx * dx + dy * dy > r2) continue;
        const px = x + dx, py = y + dy;
        if (px < 0 || py < 0 || px >= W || py >= H || isSeedProtectionCell(px, py)) continue;
        raw.paint(px, py, m, 0);
      }
    }
    return;
  }
  if (typeof raw.paint === 'function') {
    raw.paint(x, y, m, r);
    return;
  }
  const cells = raw.cells || raw.mat;
  const r2 = r * r;
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      if (dx * dx + dy * dy > r2) continue;
      const px = x + dx, py = y + dy;
      if (px < 0 || py < 0 || px >= W || py >= H) continue;
      if (m === MAT.WATER && isSeedProtectionCell(px, py)) continue;
      cells[py * W + px] = m;
    }
  }
}

// 计算一个笔刷圆形区域里真正会改变材料类型的格数。
// 这样连续拖动画笔时，重叠区域、重复涂同一种材料不会反复消耗配额。
function countChangedCells(raw, x, y, m, r) {
  const cells = raw.cells || raw.mat;
  if (!cells) return 0;
  const radius = Math.max(0, Math.floor(Number(r) || 0));
  const r2 = radius * radius;
  let count = 0;
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      if (dx * dx + dy * dy > r2) continue;
      const px = x + dx;
      const py = y + dy;
      if (px < 0 || py < 0 || px >= W || py >= H) continue;
      const current = cells[py * W + px];
      if (current === m) continue;
      // 种子区域必须由自然降雨救援，玩家不能直接浇水；水刷也不能覆盖蒸汽。
      if (m === MAT.WATER && (isSeedProtectionCell(px, py) || current === MAT.SEED || current === MAT.STEAM)) continue;
      count++;
    }
  }
  return count;
}

// 统一的受控落笔入口。玩家绘制和回放都走这里，保证配额/任务状态一致。
function applyPaint(x, y, m, r, { record = true } = {}) {
  const raw = holder.raw;
  const changed = countChangedCells(raw, x, y, m, r);
  if (changed <= 0) {
    if (m === MAT.WATER && Math.abs(x - seedX) <= 16 && y >= seedY - 22) {
      setActionHint('这里是种子保护区，不能直接浇水。请让蒸汽先进入高空冷却区，凝结成雨后自然落到种子上。', 180, 'warning');
    }
    return false;
  }

  if (m !== MAT.EMPTY) {
    if (!quota.canUse(m)) {
      const name = m === MAT.WATER ? '水' : m === MAT.SAND ? '沙子' : m === MAT.STONE ? '石头' : '该材料';
      setActionHint(name + '配额已经用完。请重开关卡，或改用其他材料。', 180, 'warning');
      return false;
    }
    if (!quota.trySpendAmount(m, changed)) {
      const name = m === MAT.WATER ? '水' : m === MAT.SAND ? '沙子' : m === MAT.STONE ? '石头' : '材料';
      setActionHint(name + '剩余数量不足以完成这次笔刷操作。缩小笔刷或分多次放置。', 180, 'warning');
      return false;
    }
    if (m === MAT.WATER) waterUsed = true;
  }

  if (record) recorder.record({ frame: raw.frame || 0, x, y, mat: m, r });
  paintDirect(x, y, m, r);
  if (m === MAT.WATER) setActionHint('水已放置。让水接触火焰变成蒸汽；蒸汽会随微风上升到蓝色冷却云层，凝结后再降雨救种子。', 180);
  else if (m === MAT.EMPTY) setActionHint('已擦除该位置的材料。', 60);
  return true;
}

// 玩家落笔：回放期間锁住手动编辑，避免混入新的操作。
function guardedPaint(x, y, m, r) {
  if (replayCursor) {
    setActionHint('正在回放历史操作，回放结束后才能继续绘制。', 90, 'warning');
    return false;
  }
  return applyPaint(x, y, m, r, { record: true });
}

// 在当前仿真帧开始前执行所有到期操作，确保回放保留原来的先后和时间间隔。
function applyReplayOperations() {
  if (!replayCursor) return;
  replayCursor.applyFrame(holder.raw.frame || 0, (x, y, m, r) => {
    applyPaint(x, y, m, r, { record: false });
  });
}

// 读取内核统计；假内核没有 stats() 时现场计数兜底
function readStats(raw) {
  if (typeof raw.stats === 'function') return raw.stats();
  const cells = raw.cells || raw.mat;
  const counts = new Array(7).fill(0);
  for (let i = 0; i < cells.length; i++) counts[cells[i]]++;
  return { fire: counts[3], seed: counts[5], water: counts[2], sand: counts[1], steam: counts[6], condensed: 0, seedState: raw.seedState || 'dry', seedMoisture: raw.seedMoisture || 0, burned: raw.seedState === 'burned', sprouted: raw.seedState === 'sprouted' };
}

// ---------- DOM 装配 ----------
makeSim();
const state = makeState();

const canvas = document.getElementById('view');
const renderer = createRenderer(canvas, state);
const hud = createHud(document.getElementById('hud'));
const ctx = renderer.ctx;

const els = {
  goal: document.getElementById('goal'),
  quotaLines: Array.from(document.querySelectorAll('.quota-line')),
  statusLine: document.getElementById('statusLine'),
  hintBox: document.getElementById('hintBox'),
  progressLine: document.getElementById('progressLine'),
  cycleSteps: Array.from(document.querySelectorAll('[data-cycle-step]')),
  overlay: document.getElementById('resultOverlay'),
  resultTitle: document.getElementById('resultTitle'),
  resultReason: document.getElementById('resultReason'),
  btnRestart: document.getElementById('btnRestart'),
  btnSave: document.getElementById('btnSave'),
};

gameUi = createGameUi(els, { onRestart: restart, onSave: saveSnapshot });
gameUi.init(LEVEL1);
const panelSaveButton = document.getElementById('btnSavePanel');
if (panelSaveButton) panelSaveButton.addEventListener('click', saveSnapshot);
const overlayRestartButton = document.getElementById('btnRestartOverlay');
if (overlayRestartButton) overlayRestartButton.addEventListener('click', restart);

const ctl = {
  mat: MAT.WATER,
  size: 3,
  eraser: false,
  cursor: { x: 0, y: 0, visible: false },
  onZoom: (dir) => zoom(dir),
};
createPointer(canvas, state, ctl);

// ---------- 缩放 ----------
const stage = document.getElementById('stage');
let scale = 3;
let manual = false;

function applyScale() {
  canvas.style.width = (W * scale) + 'px';
  canvas.style.height = (H * scale) + 'px';
  document.getElementById('zoom').textContent = scale.toFixed(1) + 'x';
}
function fit() {
  if (manual) return;
  const w = stage.clientWidth - 40;
  const h = stage.clientHeight - 40;
  scale = Math.max(1, Math.min(4, Math.round(Math.min(w / W, h / H) * 2) / 2));
  applyScale();
}
function zoom(dir) {
  manual = true;
  scale = Math.min(8, Math.max(1, Math.round((scale + dir * 0.5) * 2) / 2));
  applyScale();
}
fit();
addEventListener('resize', fit);

// ---------- 材料按钮（关卡不允许的材料禁用） ----------
const matBtns = Array.from(document.querySelectorAll('button[data-mat]'));

function refreshMaterialButtons() {
  matBtns.forEach((b) => {
    const m = Number(b.dataset.mat);
    b.disabled = !LEVEL1.allowed.includes(m);
  });
}

function selectMat(v) {
  ctl.mat = v;
  ctl.eraser = false;
  matBtns.forEach((b) => b.classList.toggle('on', Number(b.dataset.mat) === v));
  document.getElementById('eraser').classList.remove('on');
}
matBtns.forEach((b) => {
  b.addEventListener('click', () => selectMat(Number(b.dataset.mat)));
});

document.getElementById('eraser').addEventListener('click', (e) => {
  ctl.eraser = !ctl.eraser;
  e.currentTarget.classList.toggle('on', ctl.eraser);
});

// 笔刷尺寸
const sizeInput = document.getElementById('size');
sizeInput.addEventListener('input', () => {
  ctl.size = Number(sizeInput.value);
  document.getElementById('sizeVal').textContent = String(ctl.size * 2 + 1) + ' px';
});
ctl.size = Number(sizeInput.value);
document.getElementById('sizeVal').textContent = String(ctl.size * 2 + 1) + ' px';

// 视图切换
const viewBtn = document.getElementById('viewBtn');
function cycleView() {
  const next = VIEWS[(VIEWS.indexOf(renderer.view) + 1) % VIEWS.length];
  renderer.view = next;
  viewBtn.textContent = VIEW_LABEL[next];
  viewBtn.classList.toggle('on', next !== 'mat');
}
viewBtn.addEventListener('click', cycleView);

// 暂停 / 单步
const pauseBtn = document.getElementById('pauseBtn');
function togglePause() {
  paused = !paused;
  pauseBtn.textContent = paused ? '继续' : '暂停';
  pauseBtn.classList.toggle('on', paused);
}
pauseBtn.addEventListener('click', togglePause);

document.getElementById('stepBtn').addEventListener('click', () => {
  advanceFrame();
  drawRing();
});

document.getElementById('zoomIn').addEventListener('click', () => zoom(1));
document.getElementById('zoomOut').addEventListener('click', () => zoom(-1));
document.getElementById('btnReplay').addEventListener('click', replaySnapshot);

addEventListener('keydown', (e) => {
  if (e.code === 'Space') {
    e.preventDefault();
    togglePause();
  } else if (e.key === 't' || e.key === 'T') {
    cycleView();
  }
});

function drawRing() {
  if (!ctl.cursor.visible) return;
  const r = ctl.size + 0.5;
  ctx.beginPath();
  ctx.arc(ctl.cursor.x + 0.5, ctl.cursor.y + 0.5, r, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(140, 210, 255, 0.55)';
  ctx.lineWidth = 1;
  ctx.stroke();
}

// ---------- 判定与推进 ----------
function judge() {
  const stats = readStats(holder.raw);
  const frame = holder.raw.frame || 0;
  if (!waterUsed && stats.fire === 0) fireOutBeforeWater = true;
  if (waterUsed && stats.steam > 0) waterReactedWithFire = true;
  const condensedNow = Number(stats.condensed || 0);
  if (condensedNow > lastCondensedCount) condensationObserved = true;
  lastCondensedCount = Math.max(lastCondensedCount, condensedNow);
  seedWatered = stats.sprouted === true || stats.seedState === 'sprouted';

  const quotaEmpty = quota.exhausted(MAT.WATER);
  if (quotaEmpty && waterExhaustedFrame === null) waterExhaustedFrame = frame;
  // 凝结、降雨和吸水萌发需要时间；耗尽配额后给已存在的水汽/水滴足够的演化时间。
  const waterExhausted = quotaEmpty && waterExhaustedFrame !== null && frame - waterExhaustedFrame >= 1500;
  const res = evaluate(stats, {
    initialSeed: initialSeedCount,
    waterExhausted,
    waterUsed,
    waterReactedWithFire,
    condensationObserved,
    seedSprouted: seedWatered,
    fireOutBeforeWater,
  });

  const moisture = Number(stats.seedMoisture || 0);
  const moistureMax = Number(stats.seedMoistureMax || 40);
  let hint;
  if (res.status === 'win') {
    hint = '水循环完成！火焰已熄灭，蒸汽在高空遇冷凝结成雨，最后一颗种子吸收雨水成功萌发。';
  } else if (res.status === 'lose' && (stats.burned || stats.seedState === 'burned' || stats.seed <= 0)) {
    hint = '种子被火焰烧毁，救援失败。点击“重开”再试，尽快让水接触火焰并形成降雨。';
  } else if (res.status === 'lose' && waterExhausted && stats.fire > 0) {
    hint = '水已经用完，等待时间也结束，但火焰仍未全部熄灭。重开后尝试分层引水覆盖火舌。';
  } else if (res.status === 'lose' && waterExhausted && !seedWatered) {
    hint = '水已经用完，但凝结雨水没有让种子吸收到足够水分。重开后可调整水量和风向路线。';
  } else if (!waterUsed) {
    hint = '第一步：选中“水”，沿中央火焰上部、中部、下部各横向拖动一笔。水接触火焰后会变成蒸汽，并向右上方飘进蓝色冷却云层。';
  } else if (waterReactedWithFire && stats.fire > 0) {
    hint = '水火反应成功！白色蒸汽正在上升。火焰还剩 ' + stats.fire + ' 格，继续引水覆盖火焰，蒸汽会被高空冷却。';
  } else if (stats.fire === 0 && !waterReactedWithFire) {
    hint = '火焰没有通过水火反应熄灭。本关需要观察到蒸汽生成，才能完成水循环。';
  } else if (waterReactedWithFire && stats.steam > 0 && !condensationObserved) {
    hint = '火焰已熄灭，蒸汽正在向高空冷却区移动。温度降低到凝结阈值后，白色蒸汽会变成蓝色水滴。';
  } else if (condensationObserved && !seedWatered) {
    hint = '已观察到蒸汽遇冷凝结！蓝色水滴正在降落。种子需要吸收到 ' + moistureMax + ' 单位水分，目前 ' + moisture + '/' + moistureMax + '。请耐心等待降雨，不要直接在种子旁画水。';
  } else if (seedWatered && stats.fire > 0) {
    hint = '种子已经吸水萌发，但火焰仍有残留。继续引水熄灭全部明火，完成救援。';
  } else if (stats.fire === 0 && waterReactedWithFire && !condensationObserved) {
    hint = '火焰已经熄灭，蒸汽仍在高空冷却。等待它凝结成水滴并降落。';
  } else {
    hint = '让水先经过火焰，再观察蒸汽、云层凝结和降雨。只有自然降雨使种子萌发，才算救援成功。';
  }

  if (actionHintText && frame <= actionHintUntil && res.status === 'playing' && !(condensationObserved && !seedWatered)) hint = actionHintText;
  const extinguished = Math.max(0, initialFireCount - stats.fire);
  const seedLabel = stats.burned || stats.seedState === 'burned' ? '已烧毁' : seedWatered ? '已萌发' : stats.seedState === 'germinating' ? '正在吸水 ' + moisture + '/' + moistureMax : '干燥待救援';
  const progress = '灭火 ' + extinguished + '/' + initialFireCount + ' · 蒸汽 ' + (stats.steam || 0) + ' · 凝结水滴累计 ' + condensedNow + ' · 种子 ' + seedLabel;
  const cycleStage = seedWatered ? 4 : condensationObserved ? 3 : waterReactedWithFire ? 1 : 0;

  if (res.status !== 'playing' && !ended) {
    ended = true;
    paused = true;
    pauseBtn.textContent = '继续';
    pauseBtn.classList.add('on');
    gameUi.showResult(res.status, res.reason);
  }
  gameUi.update({
    quota, stats, status: res.status, reason: res.reason, hint, progress,
    cycleStage, seedState: stats.seedState || 'dry', seedMoisture: moisture, seedMoistureMax: moistureMax,
    hintKind: res.status === 'win' ? 'success' : res.status === 'lose' || (waterUsed && !waterReactedWithFire) ? 'warning' : condensationObserved ? 'success' : 'info',
  });
  return res;
}

function advanceFrame() {
  applyReplayOperations();
  // 存档记录了最终帧数；所有操作重放完且到达该帧后停住，恢复保存时的时间位置。
  if (replayCursor && replayCursor.done && replayTargetFrame !== null &&
      (holder.raw.frame || 0) >= replayTargetFrame) {
    replayCursor = null;
    replayTargetFrame = null;
    paused = true;
    pauseBtn.textContent = '继续';
    pauseBtn.classList.add('on');
    renderer.render();
    judge();
    return;
  }
  state.step();
  judge();
  renderer.render();
}

// ---------- 重开 / 存档 ----------
function loadLevel() {
  makeSim();
  const scene = buildLevel(holder.raw, LEVEL1);
  initialFireCount = scene.fireCount;
  initialSeedCount = scene.seedCount;
  seedX = scene.seedX;
  seedY = scene.seedY;
  seedWatered = false;
  lastCondensedCount = 0;
  condensationObserved = false;
  quota.reset();
  recorder.clear();
  ended = false;
  paused = false;
  waterUsed = false;
  waterReactedWithFire = false;
  fireOutBeforeWater = false;
  waterExhaustedFrame = null;
  actionHintText = '';
  actionHintUntil = 0;
  replayCursor = null;
  replayTargetFrame = null;
  gameUi.hideResult();
  pauseBtn.textContent = '暂停';
  pauseBtn.classList.remove('on');
}

function restart() {
  loadLevel();
  refreshMaterialButtons();
  selectMat(MAT.WATER);
}

function saveSnapshot() {
  const data = recorder.snapshot({
    level: LEVEL1.id,
    seed: LEVEL1.seed,
    frame: holder.raw.frame || 0,
  });
  try {
    localStorage.setItem('powder-alchemy-save', JSON.stringify(data));
  } catch (e) { /* 隐私模式下忽略本地存储 */ }
  // 导出 JSON 文件，便于提交与演示回放
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'level1-save.json';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// 读取最近一次存档，在重置后的关卡上按操作序列回放
function replaySnapshot() {
  let data = null;
  try {
    data = JSON.parse(localStorage.getItem('powder-alchemy-save') || 'null');
  } catch (e) { data = null; }
  if (!data || !Array.isArray(data.ops)) {
    alert('没有可回放的存档，请先在关卡中落笔后导出存档。');
    return;
  }
  if (data.level && data.level !== LEVEL1.id) {
    alert('这个存档不属于当前关卡，无法回放。');
    return;
  }
  loadLevel();
  replayCursor = createReplayCursor(data.ops);
  const lastOpFrame = data.ops.reduce((max, op) => Math.max(max, Math.floor(Number(op.frame) || 0)), 0);
  replayTargetFrame = Math.max(lastOpFrame, Math.floor(Number(data.frame) || 0));
  paused = false;
  ended = false;
  pauseBtn.textContent = '暂停';
  pauseBtn.classList.remove('on');
  gameUi.hideResult();
}

// ---------- 启动 ----------
refreshMaterialButtons();
selectMat(MAT.WATER);
loadLevel();

let last = performance.now();
function loop(now) {
  const dt = now - last;
  last = now;
  if (!paused) advanceFrame();
  else {
    renderer.render();
    judge();
  }
  drawRing();
  hud.update(dt, W + '×' + H + '  ·  ' + (holder.real ? '真内核' : '假内核'));
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
