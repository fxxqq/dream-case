#!/usr/bin/env node
// 造梦橱窗后端服务构建器（2026-12-23）
//
// 背景：server.js 在 2026-12-23 已达 49,570 行 / 2.92 MB / 684 个路由注册，
// 单文件编辑与上下文切换成本高。照抄 app-src/build.js 的模式：源码按业务域
// 拆到 server-src/NN-*.js（20 个模块，纯行切片，运行时顺序与原文件完全一致），
// 由本脚本按文件名排序拼接回 server.js。线上永远只发合并后的 server.js ——
// 拆的是源码，不是线上文件，部署、补丁、备份、回滚链路一律不用动。
//
// 用法（在 ai-works-site 根目录执行）：
//   node server-src/build.js          拼接 → server.js
//   node server-src/build.js --check  只校验 server.js 是否与 server-src 一致（改完/发版前用）
//
// 约定（踩过的坑，别改）：
// 1. 模块顺序 = 文件名排序（01 → 20）。01 必须第一（文件头 require 与常量在里面），
//    20 必须最后（app.listen 与退出钩子在末尾）。顺序错会直接炸启动。
// 2. 模块文件是纯行切片：不要加 'use strict'、不要加 export/import、不要包 IIFE、
//    不要改任何一行内容 —— 加了就不是逐字节还原，--check 会报差异，
//    也失去「拆分零副作用」这个最强保证。
// 3. 每个切片保留原始行尾（server.js 为纯 LF、无 BOM、末尾有换行），
//    拼接直接 parts.join('')，还原后与拆分前逐字节相同。
// 4. 改后端必须改 server-src/NN-*.js 再跑本脚本；直接改 server.js 会在下次构建被覆盖。
//    线上打补丁后也要把改动同步合回 server-src 对应模块，并跑 --check。
// 5. server-src/ 不在 deploy.sh 的打包范围，线上只会有合并后的 server.js。

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const SRC_DIR = __dirname;
const OUT_FILE = path.join(ROOT, 'server.js');

const args = new Set(process.argv.slice(2));
const doCheck = args.has('--check');

function fail(msg) {
  console.error('✗ ' + msg);
  process.exit(1);
}

const files = fs.readdirSync(SRC_DIR)
  .filter(f => /^\d{2}-.*\.js$/.test(f))
  .sort();
if (!files.length) fail('server-src 里没有 NN-*.js 模块');
if (!files[0].startsWith('01-')) fail('第一个模块必须是 01-*.js，实际是 ' + files[0]);
if (!files[files.length - 1].startsWith('20-')) fail('最后一个模块必须是 20-*.js，实际是 ' + files[files.length - 1]);

const built = files.map(f => fs.readFileSync(path.join(SRC_DIR, f), 'utf-8')).join('');

if (doCheck) {
  if (!fs.existsSync(OUT_FILE)) fail('server.js 不存在');
  const cur = fs.readFileSync(OUT_FILE, 'utf-8');
  if (cur === built) {
    console.log(`✓ server.js 与 server-src 一致（${files.length} 个模块，${built.split('\n').length - 1} 行，${Buffer.byteLength(built)} 字节）`);
    process.exit(0);
  }
  const a = cur.split('\n'), b = built.split('\n');
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  console.error(`✗ server.js 与 server-src 不一致，首个差异在第 ${i + 1} 行`);
  console.error('  磁盘: ' + JSON.stringify((a[i] || '').slice(0, 100)));
  console.error('  源码: ' + JSON.stringify((b[i] || '').slice(0, 100)));
  console.error('  如果有人直接改了 server.js，改动会在下次构建时被覆盖；请改 server-src/ 下的模块。');
  process.exit(1);
}

const prev = fs.existsSync(OUT_FILE) ? fs.readFileSync(OUT_FILE, 'utf-8') : null;
if (prev === built) {
  console.log(`= server.js 无变化（${files.length} 个模块，${built.split('\n').length - 1} 行）`);
} else {
  fs.writeFileSync(OUT_FILE, built, 'utf8');
  console.log(`✓ 已生成 server.js（${files.length} 个模块，${built.split('\n').length - 1} 行，${Buffer.byteLength(built)} 字节）`);
}

try {
  execFileSync(process.execPath, ['--check', OUT_FILE], { stdio: 'inherit' });
  console.log('✓ server.js 语法检查通过');
} catch (e) {
  fail('server.js 语法检查失败');
}
