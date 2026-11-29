// 关卡 UI（C 负责）：水循环进度、动态提示、配额、状态行和结算弹层。
export function createGameUi(els, callbacks = {}) {
  const {
    goal, quotaLines, statusLine, hintBox, progressLine, cycleSteps,
    overlay, resultTitle, resultReason, btnRestart, btnSave,
  } = els;

  function init(level) {
    if (goal) goal.textContent = level.objective;
    if (hintBox) hintBox.textContent = '选中水，在中央火焰上方拖动。观察蒸汽上升到高空冷却区，凝结成雨后落向种子。';
    if (progressLine) progressLine.textContent = '火焰等待扑灭 · 种子等待雨水救援';
    if (btnRestart) btnRestart.addEventListener('click', () => callbacks.onRestart && callbacks.onRestart());
    if (btnSave) btnSave.addEventListener('click', () => callbacks.onSave && callbacks.onSave());
    hideResult();
  }

  function update({ quota, stats, status, reason, hint, progress, cycleStage = 0, hintKind = 'info' }) {
    if (quotaLines) {
      quotaLines.forEach((line) => {
        const mat = Number(line.dataset.mat);
        line.querySelector('.q-left').textContent = String(quota.left(mat));
        line.classList.toggle('empty', quota.left(mat) <= 0);
      });
    }
    if (hintBox && hint) {
      hintBox.textContent = hint;
      hintBox.className = 'hint ' + hintKind;
    }
    if (progressLine && progress) progressLine.textContent = progress;

    if (cycleSteps) {
      cycleSteps.forEach((step) => {
        const index = Number(step.dataset.cycleStep);
        step.classList.toggle('done', index < cycleStage);
        step.classList.toggle('active', index === cycleStage && status !== 'win');
        if (index < cycleStage) step.querySelector('.num').textContent = '✓';
        else step.querySelector('.num').textContent = String(index + 1);
      });
      if (status === 'win') cycleSteps.forEach((step) => { step.classList.add('done'); step.classList.remove('active'); step.querySelector('.num').textContent = '✓'; });
    }

    if (statusLine) {
      if (status === 'win') {
        statusLine.textContent = '🌱 ' + reason;
        statusLine.className = 'status win';
      } else if (status === 'lose') {
        statusLine.textContent = '⚠ ' + reason;
        statusLine.className = 'status lose';
      } else {
        const seedText = stats.seedState === 'sprouted' ? '已萌发' : stats.seedState === 'germinating' ? '吸水中' : stats.seedState === 'burned' ? '已烧毁' : '干燥';
        statusLine.textContent = '🔥 明火 ' + stats.fire + ' 格  ·  ☁ 蒸汽 ' + (stats.steam || 0) + ' 格  ·  💧 已凝结 ' + (stats.condensed || 0) + ' 滴  ·  🌱 种子 ' + seedText;
        statusLine.className = 'status';
      }
    }
  }

  function showResult(status, reason) {
    if (!overlay) return;
    overlay.style.display = 'flex';
    if (resultTitle) {
      resultTitle.textContent = status === 'win' ? '🌱 最后一颗种子获救了！' : '救援失败';
      resultTitle.className = 'result-title ' + status;
    }
    if (resultReason) resultReason.textContent = reason;
  }

  function hideResult() {
    if (overlay) overlay.style.display = 'none';
  }

  function setHint(message, kind = 'info') {
    if (!hintBox) return;
    hintBox.textContent = message;
    hintBox.className = 'hint ' + kind;
  }

  return { init, update, showResult, hideResult, setHint };
}
