#!/usr/bin/env node
// 隔离启动真实服务的 HTTP 冒烟：后台票据、?key= 禁用、上传类型闸门
// DATA_DIR / UPLOAD_DIR 指向系统临时目录，不碰线上与本地 data/，端口随机避让冲突
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const ROOT = path.join(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'zm94-smoke-'));
const PORT = 3900 + Math.floor(Math.random() * 90);
const BASE = 'http://127.0.0.1:' + PORT;
const KEY = 'smoke-admin-key';
const child = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
  cwd: ROOT,
  env: Object.assign({}, process.env, {
    PORT: String(PORT), DATA_DIR: TMP, UPLOAD_DIR: path.join(TMP, 'uploads'),
    ADMIN_KEY: KEY, SITE_ORIGIN: 'https://zm94.com'
  }),
  stdio: ['ignore', 'pipe', 'pipe']
});
let bootErr = '';
child.stderr.on('data', d => { bootErr += d.toString(); });
child.stdout.on('data', d => { if (process.env.VERBOSE) process.stdout.write(d); });

const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
function eq(name, got, want) {
  if (got === want) { pass++; console.log('✓', name); }
  else { fail++; console.error('✗', name, 'got', got, 'want', want, bootErr.slice(-400)); }
}
async function waitBoot() {
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(BASE + '/api/platforms'); if (r.ok) return true; } catch {}
    await sleep(250);
  }
  return false;
}
(async () => {
  try {
    if (!await waitBoot()) throw new Error('服务未启动: ' + bootErr.slice(-600));
    const r1 = await fetch(BASE + '/api/admin/stats?key=' + KEY);
    eq('线上 ?key= 被拒 403', r1.status, 403);
    const r2 = await fetch(BASE + '/api/admin/stats', { headers: { 'x-admin-key': KEY } });
    eq('header 口令放行 200', r2.status, 200);
    const r3 = await fetch(BASE + '/api/admin/session', { method: 'POST', headers: { 'x-admin-key': KEY, 'content-type': 'application/json' }, body: '{}' });
    eq('登录换票 200', r3.status, 200);
    const sc = r3.headers.get('set-cookie') || '';
    eq('Set-Cookie 含 HttpOnly/SameSite', sc.includes('dm_admin=') && sc.includes('HttpOnly') && sc.includes('SameSite=Lax'), true);
    const ticket = (sc.match(/dm_admin=([^;]+)/) || [])[1] || '';
    eq('票据带 iat.exp.sig 三段', ticket.split('.').length, 3);
    const r4 = await fetch(BASE + '/api/admin/stats', { headers: { cookie: 'dm_admin=' + ticket } });
    eq('有效票据访问后台 200', r4.status, 200);
    const bad = ticket.slice(0, -2) + (ticket.endsWith('xx') ? 'yy' : 'xx');
    const r5 = await fetch(BASE + '/api/admin/stats', { headers: { cookie: 'dm_admin=' + bad } });
    eq('篡改票据被拒 403', r5.status, 403);
    const fd = new FormData();
    fd.append('avatar', new Blob(['<script>alert(1)</script>'], { type: 'text/html' }), 'evil.html');
    const r6 = await fetch(BASE + '/api/me/avatar', { method: 'POST', body: fd });
    eq('上传 .html 被类型闸门拒绝 400', r6.status, 400);
    const upDir = path.join(TMP, 'uploads');
    eq('uploads 无落盘文件', fs.existsSync(upDir) ? fs.readdirSync(upDir).length : 0, 0);
  } catch (e) {
    fail++;
    console.error('✗ 异常:', e.message);
  } finally {
    child.kill('SIGTERM');
    await sleep(200);
    try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {}
  }
  console.log(`\n结果 ${pass}/${pass + fail}`);
  process.exit(fail ? 1 : 0);
})();
