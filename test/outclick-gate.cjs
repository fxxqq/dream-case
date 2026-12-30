// 2026-12-30 自检：抽取 13-public-api-social.js 的外链反刷闸，用桩验证与浏览侧同口径
const fs = require('fs');
const src = fs.readFileSync(__dirname + '/../server-src/13-public-api-social.js', 'utf8');
const from = src.indexOf('const OUT_CLICK_PER_IP_HOUR');
const to = src.indexOf('// ---------- 出站链接拼 utm_source ----------');
if (from < 0 || to < 0) throw new Error('找不到新增闸门片段');
const snippet = src.slice(from, to);

const buckets = new Map();
function rateLimit(key, limit, ms) {
  const now = Date.now();
  const rec = buckets.get(key);
  if (!rec || now - rec.start > ms) { buckets.set(key, { start: now, count: 1 }); return true; }
  rec.count++;
  return rec.count <= limit;
}
let dateNow = '2026-12-30';
const dateKey = () => dateNow;
const ipKeyOf = req => 'hash:' + req.ip;
const clientIp = req => req.ip;
let currentUserReq = null;
const currentUser = () => currentUserReq;
const outAuthorMap = () => new Map([['W1', 'u:author']]);
const outClickReqIsAuthor = (req, wid) => currentUser(req) && outAuthorMap().get(wid) === 'u:' + currentUser(req).id;
const outClickIsHuman = req => req.human !== false;
const outVisitorKey = req => req.v || ('ip:' + req.ip);

const make = new Function('rateLimit', 'dateKey', 'ipKeyOf', 'clientIp', 'currentUser',
  'outClickIsHuman', 'outClickReqIsAuthor', 'outVisitorKey',
  snippet + '\nreturn { outClickAllowedToLog, outClickUvDeviceAllowed };');
const { outClickAllowedToLog, outClickUvDeviceAllowed } = make(rateLimit, dateKey, ipKeyOf, clientIp, currentUser,
  outClickIsHuman, outClickReqIsAuthor, outVisitorKey);

const req = (over = {}) => Object.assign({ ip: '45.8.204.112', human: true, v: 'v:a1' }, over);
let pass = 0, fail = 0;
const eq = (name, got, want) => {
  if (got === want) { pass++; console.log('✓', name); }
  else { fail++; console.error('✗', name, 'got', got, 'want', want); }
};

// 1) 单 IP 换 300 个随机 v 刷同一作品：同浏览侧 30/h 上限，最多 30 次记账
let ok = 0;
for (let i = 0; i < 300; i++) if (outClickAllowedToLog(req({ v: 'v:bot' + i }), 'W1')) ok++;
eq('单IP换300v最多记30次(小时闸)', ok, 30);

// 2) 同 IP 另一作品仍可记（按作品分桶），且同一作品第 31 次不记
eq('另一作品独立配额', outClickAllowedToLog(req({ v: 'v:bot999' }), 'W2'), true);
eq('同作品超小时闸不记', outClickAllowedToLog(req({ v: 'v:bot1000' }), 'W1'), false);

// 3) 机器人 / 无Referer / 作者本人一律不记
eq('非真人闸不记', outClickAllowedToLog(req({ human: false, v: 'v:x' }), 'W3'), false);
currentUserReq = { id: 'author' };
eq('作者本人不记', outClickAllowedToLog(req({ v: 'v:y' }), 'W1'), false);
currentUserReq = null;

// 4) 设备配额（50/天/IP）：先直接把 W4 的设备集合填满 50 个
for (let i = 0; i < 50; i++) outClickUvDeviceAllowed('W4', 'hash:1.2.3.4', 'v:anon' + i);
eq('同IP第51个匿名v被设备闸拒', outClickAllowedToLog(req({ ip: '1.2.3.4', v: 'v:anon50' }), 'W4'), false);
currentUserReq = { id: 'realuser' };
eq('登录用户不受设备配额卡', outClickAllowedToLog(req({ ip: '1.2.3.4', v: 'v:anon51' }), 'W4'), true);
currentUserReq = null;

// 5) 跨天设备配额刷新（同时模拟小时桶过期）
dateNow = '2026-12-31';
buckets.clear();
eq('跨天设备配额刷新', outClickAllowedToLog(req({ ip: '1.2.3.4', v: 'v:anon52' }), 'W4'), true);

console.log(`\n结果 ${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);
