#!/usr/bin/env node
// 统一回归入口：搜索自测 + test/ 下纯本地隔离用例（不连线上、不写 data/、不装依赖）
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const cases = [
  ['search', path.join(ROOT, 'search-selftest.js'), ['--check']],
  ...fs.readdirSync(__dirname).filter(f => f.endsWith('.cjs') && f !== 'run.cjs').sort()
    .map(f => [f, path.join(__dirname, f), []])
];
let failed = 0;
for (const [name, file, args] of cases) {
  const r = spawnSync(process.execPath, [file, ...args], { stdio: 'inherit', cwd: ROOT });
  if (r.status !== 0) { failed++; console.error('✗ 用例失败:', name); }
  else console.log('✓ 用例通过:', name);
}
console.log(`\n回归汇总 ${cases.length - failed}/${cases.length}`);
process.exit(failed ? 1 : 0);
