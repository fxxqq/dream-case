#!/usr/bin/env node
// 2026-12-30 回归：上传落盘扩展名白名单 + 图片/视频类型闸门
// 抽取 server-src/10-bar-app.js 的真实片段，用桩注入 multer，不写 uploads/
'use strict';
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'server-src/10-bar-app.js'), 'utf8');
const from = src.indexOf('const UPLOAD_EXT_IMAGE =');
const to = src.indexOf('const upload = multer({');
if (from < 0 || to < 0) throw new Error('抽取上传白名单片段失败');
const snippet = src.slice(from, to);
const multerStub = {
  diskStorage: opt => opt,
  fields: () => ({})
};
const mod = new Function('multer', 'path', 'UPLOAD_DIR',
  snippet + '\nreturn { UPLOAD_EXT_IMAGE, UPLOAD_EXT_VIDEO, safeUploadExt, storage, uploadTypeFilter };')(
  multerStub, path, path.join(__dirname, '..', 'uploads'));

let pass = 0, fail = 0;
function eq(name, got, want) {
  if (got === want) { pass++; console.log('✓', name); }
  else { fail++; console.error('✗', name, 'got', got, 'want', want); }
}
const file = (originalname, mimetype, fieldname = 'image') => ({ originalname, mimetype, fieldname });
const filter = (f) => {
  let result = 'pending';
  mod.uploadTypeFilter({}, f, (err, ok) => { result = err ? 'reject:' + err.message : (ok ? 'accept' : 'reject'); });
  return result;
};

// 1) 落盘扩展名白名单：危险扩展名一律 .bin
eq('png 保持 .png', mod.safeUploadExt(file('a.png', 'image/png')), '.png');
eq('JPEG 大写归一 .jpeg', mod.safeUploadExt(file('A.JPEG', 'image/jpeg')), '.jpeg');
eq('mp4 保持 .mp4', mod.safeUploadExt(file('v.mp4', 'video/mp4')), '.mp4');
eq('html 落 .bin', mod.safeUploadExt(file('x.html', 'text/html')), '.bin');
eq('svg 落 .bin', mod.safeUploadExt(file('x.svg', 'image/svg+xml')), '.bin');
eq('php 落 .bin', mod.safeUploadExt(file('x.php', 'application/x-php')), '.bin');
eq('无扩展名+图片MIME 落 .jpg', mod.safeUploadExt(file('blob', 'image/png')), '.jpg');
eq('无扩展名无MIME 落 .bin', mod.safeUploadExt(file('blob', '')), '.bin');

// 2) 落盘文件名确实使用白名单扩展名
let filename = '';
mod.storage.filename({}, file('evil.html', 'text/html'), (err, name) => { filename = name; });
eq('evil.html 落盘名为 .bin', /^\d+-[0-9a-z]+\.bin$/.test(filename), true);
mod.storage.filename({}, file('hero.webp', 'image/webp'), (err, name) => { filename = name; });
eq('hero.webp 落盘名为 .webp', /^\d+-[0-9a-z]+\.webp$/.test(filename), true);

// 3) fileFilter 拦截与放行
eq('拒绝 .html', filter(file('evil.html', 'text/html')).startsWith('reject'), true);
eq('拒绝 .svg', filter(file('evil.svg', 'image/svg+xml')).startsWith('reject'), true);
eq('拒绝 .php', filter(file('evil.php', 'application/x-php')).startsWith('reject'), true);
eq('放行 jpg', filter(file('a.jpg', 'image/jpeg')), 'accept');
eq('放行 png', filter(file('a.png', 'image/png')), 'accept');
eq('放行匿名 MIME 的图片扩展名', filter(file('a.webp', '')), 'accept');
eq('放行图片 MIME 但扩展名异常（落盘仍安全）', filter(file('a.exe', 'image/png')), 'accept');
eq('liveVideo 放行 mp4', filter(file('v.mp4', 'video/mp4', 'liveVideo')), 'accept');
eq('liveVideo 拒绝 html', filter(file('v.html', 'text/html', 'liveVideo')).startsWith('reject'), true);
eq('liveVideo 拒绝 jpg', filter(file('v.jpg', 'image/jpeg', 'liveVideo')).startsWith('reject'), true);

console.log(`\n结果 ${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);
