import { stroke } from '../render/brush.js';

export function createPointer(canvas, state, ctl) {
  let down = false;
  let lx = 0;
  let ly = 0;

  function toGrid(e) {
    const rc = canvas.getBoundingClientRect();
    const x = Math.floor((e.clientX - rc.left) / rc.width * state.W);
    const y = Math.floor((e.clientY - rc.top) / rc.height * state.H);
    return [
      Math.min(state.W - 1, Math.max(0, x)),
      Math.min(state.H - 1, Math.max(0, y))
    ];
  }

  function apply(ax, ay, bx, by) {
    const m = ctl.eraser ? 0 : ctl.mat;
    // 真内核自己管火/蒸汽的温度，这里的 t 只给假内核兜底
    stroke(state, ax, ay, bx, by, ctl.size, m, 0);
  }

  function begin(e) {
    down = true;
    canvas.setPointerCapture(e.pointerId);
    const p = toGrid(e);
    lx = p[0];
    ly = p[1];
    ctl.cursor.x = p[0];
    ctl.cursor.y = p[1];
    ctl.cursor.visible = true;
    apply(lx, ly, lx, ly);
    e.preventDefault();
  }

  function move(e) {
    const p = toGrid(e);
    ctl.cursor.x = p[0];
    ctl.cursor.y = p[1];
    ctl.cursor.visible = true;
    if (!down) return;
    if (p[0] === lx && p[1] === ly) return;
    apply(lx, ly, p[0], p[1]);
    lx = p[0];
    ly = p[1];
    e.preventDefault();
  }

  function end(e) {
    down = false;
    if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
  }

  canvas.addEventListener('pointerdown', begin);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  canvas.addEventListener('pointerenter', move);
  canvas.addEventListener('pointerleave', () => {
    ctl.cursor.visible = false;
  });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    ctl.onZoom(e.deltaY < 0 ? 1 : -1);
  }, { passive: false });

  return { apply };
}
