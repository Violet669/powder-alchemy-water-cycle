export function createHud(el) {
  let ema = 16.7;
  let frames = 0;

  return {
    update(dt, info) {
      if (dt > 0) ema = ema * 0.9 + Math.min(dt, 100) * 0.1;
      frames++;
      if (frames % 8) return;
      el.textContent = 'FPS ' + Math.round(1000 / ema) + '  ·  ' + info;
    }
  };
}
