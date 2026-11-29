// 材料定义：A 负责，B/C 只读引用
// 新增材料请追加在末尾，不要改动已有编号（存档与渲染都依赖编号）
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PowderAlchemyMaterials = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MAT = {
    EMPTY: 0,
    SAND: 1,
    WATER: 2,
    FIRE: 3,
    STONE: 4,
    SEED: 5,
    STEAM: 6,
  };

  // type 决定运动规则，density 越大越重（用于同格交换）
  const MATERIALS = [
    { id: MAT.EMPTY, name: 'empty', type: 'empty',  density: 0,   color: [0, 0, 0],       ascii: '.' },
    { id: MAT.SAND,  name: 'sand',  type: 'powder', density: 60,  color: [222, 184, 96],  ascii: 's' },
    { id: MAT.WATER, name: 'water', type: 'liquid', density: 40,  color: [48, 108, 220],  ascii: '~' },
    { id: MAT.FIRE,  name: 'fire',  type: 'flame',  density: 1,   color: [255, 120, 30],  ascii: '*' },
    { id: MAT.STONE, name: 'stone', type: 'solid',  density: 100, color: [130, 130, 138], ascii: '#' },
    { id: MAT.SEED,  name: 'seed',  type: 'solid',  density: 55,  color: [120, 220, 92],  ascii: 'o' },
    { id: MAT.STEAM, name: 'steam', type: 'gas',    density: 2,   color: [200, 210, 225], ascii: '^' },
  ];

  return { MAT, MATERIALS };
});
