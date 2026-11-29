// C 模块自测：胜负判定纯函数（ESM）
// 运行：node test/rules_test.js
import assert from 'node:assert';
import { evaluate } from '../src/game/rules.js';

let passed = 0;
function ok(name, cond) {
  if (cond) {
    passed++;
    console.log('  [PASS] ' + name);
  } else {
    console.log('  [FAIL] ' + name);
    process.exitCode = 1;
  }
}

// 胜利：放过水并观察到水火反应、明火熄灭、种子存活
ok('水火反应 + 蒸汽凝结 + 种子萌发 + 明火熄灭 → 胜利',
  evaluate({ fire: 0, seed: 1, sprouted: true, seedState: 'sprouted' }, { initialSeed: 1, waterUsed: true, waterReactedWithFire: true, condensationObserved: true, seedSprouted: true, fireOutBeforeWater: false }).status === 'win');

// 火已灭但小苗没有接触到水时，仍不能判通关
ok('火已灭但种子未萌发 → 仍为进行中',
  evaluate({ fire: 0, seed: 1, seedState: 'dry' }, { initialSeed: 1, waterUsed: true, waterReactedWithFire: true, condensationObserved: true, seedSprouted: false, fireOutBeforeWater: false }).status === 'playing');
ok('种子已直接吸水但未观察到凝结 → 不能胜利',
  evaluate({ fire: 0, seed: 1, sprouted: true }, { initialSeed: 1, waterUsed: true, waterReactedWithFire: true, condensationObserved: false, seedSprouted: true }).status === 'playing');

// 未放水（只放沙/石）时即使火自然烧完也不算通关
ok('没放水火灭 → 仍为进行中',
  evaluate({ fire: 0, seed: 1 }, { initialSeed: 1, waterUsed: false, fireOutBeforeWater: true }).status === 'playing');

// 火在用水之前已经自灭，之后再放水也不能判胜
ok('用水前火已自灭 → 仍为进行中',
  evaluate({ fire: 0, seed: 1 }, { initialSeed: 1, waterUsed: true, waterReactedWithFire: true, fireOutBeforeWater: true }).status === 'playing');

// 只在远处放水、没有水火反应，之后火自然耗尽不能通关
ok('放过水但没有水火反应 → 仍为进行中',
  evaluate({ fire: 0, seed: 1 }, { initialSeed: 1, waterUsed: true, waterReactedWithFire: false, condensationObserved: true, seedSprouted: true, fireOutBeforeWater: false }).status === 'playing');

// 失败 1：种子被火烧毁
ok('种子被烧毁 → 失败', evaluate({ fire: 3, seed: 8, burned: true, seedState: 'burned' }, { initialSeed: 8 }).status === 'lose');

// 失败 2：水配额用尽但火未扑灭
ok('水用尽且火未灭 → 失败', evaluate({ fire: 2, seed: 1 }, { initialSeed: 1, waterExhausted: true }).status === 'lose');

// 进行中：仍有明火、种子还在、水未耗尽
ok('有火有种子且水未尽 → 进行中', evaluate({ fire: 2, seed: 1 }, { initialSeed: 1, waterExhausted: false }).status === 'playing');
ok('多像素种子簇受损 → 失败', evaluate({ fire: 0, seed: 7 }, { initialSeed: 8 }).status === 'lose');

// 失败原因文案可读
assert.match(evaluate({ fire: 3, seed: 0 }, {}).reason, /种子/);

console.log('\nrules 测试通过 ' + passed + ' 项');
