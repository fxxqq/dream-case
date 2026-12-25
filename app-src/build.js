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

// ---- 惰性分包（2026-12-12）----
// 08/09/10 三块的顶层只有函数/常量声明、没有立即执行语句（扫描脚本 scan-module-top 验过），
// 所以可以后置加载而不打乱初始化顺序；调用侧靠 ZMLazy 的 need/on 兜住。
// 拆出去以后主包少约 710KB 源码（gzip 约 -120KB），首屏只解析真正要用的模块。
// 2026-12-23：07-detail.js 也拆成 detail 分包（首页首屏用不到详情弹窗那套，点卡片才要）。
//   它与 08/09/10 略有不同：顶层有一条 document 点击委托（#insightAsk 小住客），分包脚本加载时
//   执行即可（只绑监听、不依赖主包初始化顺序）；跨模块引用靠主包 01-core.js 里的同名占位门面
//   （openWork / closeEmojiFloat / invalidateWorkData / observeWorkCards / openWorkSlugModal /
//   paintAiTakeBox）和 ZMLazy.on('detail', …) 兜住，共享状态 auHomeReturn 声明在主包。
const SPLIT = { '07-detail.js': 'detail', '08-upload.js': 'upload', '09-bar.js': 'bar', '10-grow.js': 'grow' };

const splitFiles = files.filter(f => SPLIT[f]);
const mainFiles = files.filter(f => !SPLIT[f]);
const parts = mainFiles.map(f => fs.readFileSync(path.join(SRC_DIR, f), 'utf-8'));
const built = parts.join('\n');

// ---- 校验模式：只比差异，不写盘 ----
if (doCheck) {
  if (!fs.existsSync(OUT_FILE)) fail('frontend/app.js 不存在');
  const cur = fs.readFileSync(OUT_FILE, 'utf-8');
  if (cur === built) {
    console.log(`✓ app.js 与 app-src 一致（${mainFiles.length} 个模块 + ${splitFiles.length} 个分包，${built.split('\n').length} 行）`);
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
  console.log(`= app.js 无变化（${mainFiles.length} 个模块 + ${splitFiles.length} 个分包，${built.split('\n').length} 行）`);
} else {
  fs.writeFileSync(OUT_FILE, built, 'utf-8');
  console.log(`✓ 已生成 frontend/app.js（${mainFiles.length} 个模块 + ${splitFiles.length} 个分包，${built.split('\n').length} 行）`);
}

// ---- 分包产物：每个模块一个文件，统一走 terser（线上只发压缩版）----
// 补 'use strict'：主包是严格模式，分包若跑在非严格模式下，未声明变量赋值这类行为会变，
// 等于给同一份代码换语义——宁可多一行也不能省。
if (!doCheck) {
  for (const f of splitFiles) {
    const name = SPLIT[f];
    const out = path.join(ROOT, 'frontend', 'app-' + name + '.js');
    const tmp = path.join(ROOT, '.tmp-split-' + name + '.js');
    fs.writeFileSync(tmp, "'use strict';\n" + fs.readFileSync(path.join(SRC_DIR, f), 'utf-8'), 'utf-8');
    try {
      execFileSync('npx', ['terser', tmp, '-c', 'passes=2', '-o', out], {
        cwd: ROOT, stdio: 'inherit', shell: process.platform === 'win32'
      });
      console.log(`  ✓ frontend/app-${name}.js（${Math.round(fs.statSync(out).size / 1024)}KB）`);
    } catch (e) {
      fail('分包 ' + name + ' 压缩失败：' + e.message);
    } finally {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    }
  }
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
