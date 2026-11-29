// 存档与回放（C 负责）：记录玩家的每一次落笔操作，可序列化保存，也可在新内核上重放。
// 操作项：{ frame, x, y, mat, r }，mat=0 表示橡皮擦除。

export function createRecorder() {
  const ops = [];

  return {
    record(op) {
      ops.push({ frame: op.frame, x: op.x, y: op.y, mat: op.mat, r: op.r });
    },
    clear() {
      ops.length = 0;
    },
    get ops() {
      return ops.slice();
    },
    // 生成可 JSON 序列化的存档（关卡 seed、帧计数、操作序列）
    snapshot(meta = {}) {
      return {
        version: 1,
        savedAt: new Date().toISOString(),
        ...meta,
        ops: ops.slice(),
      };
    },
    // 从存档恢复操作序列
    restore(json) {
      ops.length = 0;
      const list = (json && json.ops) || [];
      for (const o of list) ops.push({ ...o });
      return ops.slice();
    },
  };
}

// 按原始仿真帧调度操作。每次 applyFrame(frame) 只执行截至该帧应发生的操作。
// 同一帧的操作保持原始记录顺序，旧存档缺少 frame 时按第 0 帧处理。
export function createReplayCursor(ops = []) {
  const list = ops.map((op, order) => ({
    ...op,
    frame: Math.max(0, Math.floor(Number(op.frame) || 0)),
    _order: order,
  })).sort((a, b) => a.frame - b.frame || a._order - b._order);

  let index = 0;
  return {
    applyFrame(frame, paintFn) {
      let applied = 0;
      const currentFrame = Math.max(0, Math.floor(Number(frame) || 0));
      while (index < list.length && list[index].frame <= currentFrame) {
        const op = list[index++];
        paintFn(op.x, op.y, op.mat, op.r);
        applied++;
      }
      return applied;
    },
    get done() {
      return index >= list.length;
    },
    get remaining() {
      return list.length - index;
    },
  };
}
