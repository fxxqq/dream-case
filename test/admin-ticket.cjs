#!/usr/bin/env node
// 2026-12-30 回归：后台票据带签发/过期时间、域隔离，以及 ?key= 线上默认禁用
// 抽取 server-src/11-admin-gate-api.js 的真实片段，用桩注入依赖，不连线上、不写 data/
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const src = fs.readFileSync(path.join(__dirname, '..', 'server-src/11-admin-gate-api.js'), 'utf8');

const seg = (from, to) => {
  const a = src.indexOf(from), b = src.indexOf(to);
  if (a < 0 || b < 0 || b <= a) throw new Error('抽取失败: ' + from);
  return src.slice(a, b);
};
const head = seg('const ADMIN_TTL =', '// ---------- 权限模块定义 ----------');
const owner = seg('function adminIsOwner(', '// 把前端传来的一堆 key');
const ticket = seg('function adminTicketName(', '// 把一笔后台写操作翻成人话');

function load(env) {
  const ADMIN_KEY = 'test-admin-key';
  const ADMIN_COOKIE = 'dm_admin';
  const ADMIN_ROOT_COOKIE = 'dm_admin_root';
  const parseCookies = req => req.cookies || {};
  const loadAdmins = () => ({ admins: [{ username: 'alice' }] });
  const body = head + '\n' + owner + '\n' + ticket + `
    return { ADMIN_TTL, ADMIN_TICKET_TTL, ALLOW_QUERY_ADMIN_KEY, isHttpsReq,
      signAdminTicket, issueAdminToken, verifyAdminTicket, adminCookieAttrs,
      isAdmin, adminIsOwner, adminTicketName, adminWho, adminRootOk };`;
  return new Function('crypto', 'ADMIN_KEY', 'ADMIN_COOKIE', 'ADMIN_ROOT_COOKIE',
    'parseCookies', 'loadAdmins', 'process', body)(
    crypto, ADMIN_KEY, ADMIN_COOKIE, ADMIN_ROOT_COOKIE, parseCookies, loadAdmins, { env });
}

let pass = 0, fail = 0;
function eq(name, got, want) {
  if (got === want) { pass++; console.log('✓', name); }
  else { fail++; console.error('✗', name, 'got', got, 'want', want); }
}

// 模拟线上：设了 SITE_ORIGIN → ?key= 默认禁用
const api = load({ SITE_ORIGIN: 'https://zm94.com' });
eq('线上 ?key= 默认禁用', api.ALLOW_QUERY_ADMIN_KEY, false);
eq('线上 ?key= 口令不能鉴权', api.isAdmin({ headers: {}, query: { key: 'test-admin-key' }, cookies: {} }), false);
eq('线上 ?key= 口令不算站长', api.adminIsOwner({ headers: {}, query: { key: 'test-admin-key' }, cookies: {} }), false);
eq('header 口令仍可用', api.isAdmin({ headers: { 'x-admin-key': 'test-admin-key' }, query: {}, cookies: {} }), true);
eq('header 口令算站长', api.adminIsOwner({ headers: { 'x-admin-key': 'test-admin-key' }, query: {}, cookies: {} }), true);

// 本地开发：无 SITE_ORIGIN / SITE_URL → ?key= 兼容
const local = load({});
eq('本地 ?key= 兼容开启', local.ALLOW_QUERY_ADMIN_KEY, true);
eq('本地 ?key= 可鉴权', local.isAdmin({ headers: {}, query: { key: 'test-admin-key' }, cookies: {} }), true);
eq('显式 ALLOW_QUERY_ADMIN_KEY=1 可开启', load({ ALLOW_QUERY_ADMIN_KEY: '1', SITE_ORIGIN: 'https://zm94.com' }).ALLOW_QUERY_ADMIN_KEY, true);

// 票据签发与校验
const root = api.issueAdminToken('root');
const alice = api.issueAdminToken('admin:alice');
eq('站长票通过校验', api.verifyAdminTicket(root, 'root'), true);
eq('站长票识别为站长', api.adminTicketName({ cookies: { dm_admin: root } }), '站长');
eq('站长票算站长权限', api.adminIsOwner({ headers: {}, query: {}, cookies: { dm_admin: root } }), true);
eq('站长票不能当管理员票用', api.verifyAdminTicket(root, 'admin:alice'), false);
eq('管理员票识别为 alice', api.adminTicketName({ cookies: { dm_admin: alice } }), 'alice');
eq('管理员票不算站长', api.adminIsOwner({ headers: {}, query: {}, cookies: { dm_admin: alice } }), false);
eq('管理员票不能当 root 代看票', api.adminRootOk({ cookies: { dm_admin_root: alice } }), false);
eq('root 代看票通过', api.adminRootOk({ cookies: { dm_admin_root: root } }), true);

// 篡改 / 过期 / 超长有效期
eq('篡改签名被拒', api.verifyAdminTicket(root.slice(0, -2) + 'xx', 'root'), false);
const now = Date.now();
const expired = api.signAdminTicket('root', now - 2 * 3600e3, now - 1000);
eq('过期票被拒', api.verifyAdminTicket(expired, 'root'), false);
const tooLong = api.signAdminTicket('root', now, now + api.ADMIN_TICKET_TTL + 1000);
eq('超长有效期票被拒', api.verifyAdminTicket(tooLong, 'root'), false);
const future = api.signAdminTicket('root', now + 3600e3, now + 3600e3 + 1000);
eq('未来签发票被拒', api.verifyAdminTicket(future, 'root'), false);
eq('无点号旧版静态票据被拒', api.verifyAdminTicket(crypto.createHmac('sha256', 'test-admin-key').update('dm-admin-v1').digest('hex'), 'root'), false);

// Cookie 属性
const secureAttrs = api.adminCookieAttrs('root', true, true);
eq('HTTPS 带 Secure', secureAttrs.includes('; Secure'), true);
eq('勾记住带 Max-Age', /Max-Age=\d+/.test(secureAttrs), true);
eq('HttpOnly + SameSite=Lax', secureAttrs.includes('HttpOnly') && secureAttrs.includes('SameSite=Lax'), true);
eq('本地 HTTP 不带 Secure', api.adminCookieAttrs('root', false, false).includes('Secure'), false);
eq('不勾记住无 Max-Age', api.adminCookieAttrs('root', false, false).includes('Max-Age'), false);

console.log(`\n结果 ${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);
