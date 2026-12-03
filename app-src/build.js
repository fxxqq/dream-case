#!/usr/bin/env node
// 造梦橱窗前端主脚本构建器（2026-12-02）
//
// 背景：frontend/app.js 曾是 29570 行单文件，改动难定位、合并冲突多。现在源码按业务域拆到
// app-src/NN-*.js（12 个模块，纯行切片，运行时顺序与原文件完全一致），由本脚本按文件名排序
// 拼接回 frontend/app.js。浏览器永远只加载合并后的 /app.js —— 拆的是源码，不是线上请求，
// 所以静态压缩、deploy-patch.sh 发版、回滚逻辑一律不用动。
//
// 用法（在 ai-works-site 根目录执行）：
//   node app-src/build.js            拼接 → frontend/app.js
//   node app-src/build.js --check    只校验 frontend/app.js 是否与 app-src 一致（发版前用）
//   node app-src/build.js --min      拼接后再跑 terser → frontend/app.min.js
//   node app-src/build.js --check --min  两者都做
//
// 约定（踩过的坑，别改）：
// 1. 模块顺序 = 文件名排序。01-core 必须第一（原文件第 2 行 'use strict'; 在里面，
//    拼接后仍在产物顶部，全局严格模式才不丢）。12-main 必须最后（init() 在末尾调用）。
// 2. 模块文件是纯切片，不要往里面加 'use strict'、不要加导出/包装——加了就不是逐字节还原，
//    --check 会报差异，也失去「拆分零副作用」这个最强保证。
// 3. 拼接用 '\n' 连接：每个模块文件末尾不带换行，还原后与拆分前的 app.js 逐字节相同。
// 4. 改完源码务必跑 --min 或手动 npx terser，否则线上发的还是旧压缩版
//    （server.js 按 mtime 判断，产物比源码旧会退回未压缩原文，白白多传 600KB）。
// 5. app-src/ 不在 deploy.sh 的打包范围（只打 frontend/ content/ 和根目录 *.js），
//    线上只会有合并后的 app.js，不会多出一堆源码文件。

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const SRC_DIR = path.join(ROOT, 'app-src');
const OUT_FILE = path.join(ROOT, 'frontend', 'app.js');
const MIN_FILE = path.join(ROOT, 'frontend', 'app.min.js');

const args = new Set(process.argv.slice(2));
const doCheck = args.has('--check');
const doMin = args.has('--min');

function fail(msg) {
  console.error('✗ ' + msg);
  process.exit(1);
}

// ---- 收集模块：只认 NN-*.js，按文件名排序（01 → 12）----
if (!fs.existsSync(SRC_DIR)) fail('找不到 app-src 目录：' + SRC_DIR);
const files = fs.readdirSync(SRC_DIR)
  .filter(f => /^\d{2}-.*\.js$/.test(f))
  .sort();
if (!files.length) fail('app-src 里没有 NN-*.js 模块');

// 首尾模块的硬约束：顺序错了会直接炸首屏
if (!files[0].startsWith('01-')) fail('第一个模块必须是 01-*.js，实际是 ' + files[0]);
if (!files[files.length - 1].startsWith('12-')) fail('最后一个模块必须是 12-*.js，实际是 ' + files[files.length - 1]);

const parts = files.map(f => fs.readFileSync(path.join(SRC_DIR, f), 'utf-8'));
const built = parts.join('\n');

// ---- 校验模式：只比差异，不写盘 ----
if (doCheck) {
  if (!fs.existsSync(OUT_FILE)) fail('frontend/app.js 不存在');
  const cur = fs.readFileSync(OUT_FILE, 'utf-8');
  if (cur === built) {
    console.log(`✓ app.js 与 app-src 一致（${files.length} 个模块，${built.split('\n').length} 行）`);
    // 顺便提示压缩产物是否过期
    if (fs.existsSync(MIN_FILE)) {
      const srcM = fs.statSync(OUT_FILE).mtimeMs;
      const minM = fs.statSync(MIN_FILE).mtimeMs;
      if (minM < srcM) console.log('⚠ app.min.js 比 app.js 旧，发版前请跑 --min 或 npx terser');
    }
    process.exit(0);
  }
  // 找出第一处差异，方便定位是哪个模块被手改了
  const a = cur.split('\n'), b = built.split('\n');
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  console.error(`✗ app.js 与 app-src 不一致，首个差异在第 ${i + 1} 行`);
  console.error('  磁盘: ' + JSON.stringify((a[i] || '').slice(0, 100)));
  console.error('  源码: ' + JSON.stringify((b[i] || '').slice(0, 100)));
  console.error('  如果有人直接改了 app.js，改动会在下次构建时被覆盖；请改 app-src/ 下的模块。');
  process.exit(1);
}

// ---- 构建模式：写盘 ----
const prev = fs.existsSync(OUT_FILE) ? fs.readFileSync(OUT_FILE, 'utf-8') : null;
if (prev === built) {
  console.log(`= app.js 无变化（${files.length} 个模块，${built.split('\n').length} 行）`);
} else {
  fs.writeFileSync(OUT_FILE, built, 'utf-8');
  console.log(`✓ 已生成 frontend/app.js（${files.length} 个模块，${built.split('\n').length} 行）`);
}

// ---- 可选：terser 压缩（参数与项目固定口径一致：passes=2、不改变量名、保留中文）----
if (doMin) {
  console.log('… 正在生成 app.min.js');
  try {
    execFileSync('npx', ['terser', OUT_FILE, '-c', 'passes=2', '-o', MIN_FILE], {
      cwd: ROOT, stdio: 'inherit', shell: process.platform === 'win32'
    });
    const size = fs.statSync(MIN_FILE).size;
    console.log(`✓ 已生成 frontend/app.min.js（${size} 字节）`);
  } catch (e) {
    fail('terser 失败：' + e.message);
  }
}
