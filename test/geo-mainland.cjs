// 自检：「中国大陆」定点投放档（刷新器 + 服务端白名单/匹配 + 前端文案）
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.error('  ✗ ' + name + (extra ? ' → ' + extra : '')); }
}

// 1) 刷新器 buildPayload：用模拟的 Umami 会话行
const refreshSrc = fs.readFileSync(path.join(ROOT, 'tools/geo-audience-refresh.cjs'), 'utf8');
const refreshBody = refreshSrc.replace(/^#!.*\n/, '').replace(/\nmain\(\);\s*$/, '\n');
const refreshMod = { exports: {} };
new Function('module', 'exports', 'require', '__dirname', 'process', refreshBody + '\nmodule.exports = { buildPayload };')(
  refreshMod, refreshMod.exports, require, path.join(ROOT, 'tools'), process
);
const rows = [
  { tag: 'total', a: '', b: '', n: 14148 },
  { tag: 'city', a: 'CN-BJ', b: 'beijing', n: 1794 },
  { tag: 'city', a: 'CN-GD', b: 'guangzhou', n: 379 },
  { tag: 'prov', a: 'CN-GD', b: '', n: 629 },
  { tag: 'prov', a: 'CN-ZJ', b: '', n: 192 },
  { tag: 'country', a: 'CN', b: '', n: 13104 },
  { tag: 'country', a: 'HK', b: '', n: 120 },
  { tag: 'country', a: 'US', b: '', n: 329 },
  { tag: 'country', a: 'SG', b: '', n: 440 },
  { tag: 'country', a: 'JP', b: '', n: 75 },
  { tag: 'country', a: 'KR', b: '', n: 22 },
  { tag: 'country', a: 'FR', b: '', n: 16 }
];
const payload = refreshMod.exports.buildPayload(rows);
const mg = payload.groups.find(g => g.type === 'mainland');
ok('刷新器输出 mainland 组', !!mg && mg.name === '中国大陆');
ok('大陆次数 = country=CN 全部会话', mg && mg.items.length === 1 && mg.items[0].key === 'mainland' && mg.items[0].visitors === 13104, JSON.stringify(mg));
ok('分组顺序：中国大陆在最前', payload.groups[0].type === 'mainland');
const ovs = payload.groups.find(g => g.type === 'overseas');
ok('海外汇总仍含港澳台（1044）', ovs.items[0].key === 'overseas' && ovs.items[0].visitors === 120 + 329 + 440 + 75 + 22 + 16, JSON.stringify(ovs.items[0]));

// 2) 服务端：从 server.js 截取定点投放段，验证白名单校验与匹配
const server = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
const from = server.indexOf('// ---------- 定点投放（2026-12-22 站长）----------');
const to = server.indexOf('function adGeoOf(a)');
if (from < 0 || to < 0) throw new Error('server.js 中未找到定点投放代码段');
const geoChunk = server.slice(from, to) + '\nreturn { GEO_AUDIENCE_FALLBACK, GEO_AUDIENCE_TYPES, geoAudienceClean, geoAudienceBuildTargets, geoAudienceTargetOf, geoAudiencePayload, geoNormRegion, geoAudienceMatchOne, geoAudienceMatch, GEO_TARGETS };';
const geo = new Function('fs', 'fileOf', 'readJSON', geoChunk)(
  fs, () => path.join(ROOT, 'data/geo-audience.json'), () => null
);
const cleaned = geo.geoAudienceClean(payload);
ok('geoAudienceClean 接受 mainland 组', !!cleaned && cleaned.groups.some(g => g.type === 'mainland'));
geo.GEO_AUDIENCE = cleaned;
geo.geoAudienceBuildTargets();
const t = geo.geoAudienceTargetOf('mainland');
ok('白名单注册 mainland key', !!t && t.type === 'mainland' && t.label === '中国大陆', JSON.stringify(t));
const area = (kind, prov, city, country) => ({ kind, prov: prov || '', city: city || '', country: country || '' });
ok('中国大陆命中大陆访客', geo.geoAudienceMatchOne(t, area('cn', '广东', '广州', '中国')) === true);
ok('中国大陆不命中港澳台', geo.geoAudienceMatchOne(t, area('hmt', '香港', '香港', '中国')) === false);
ok('中国大陆不命中海外', geo.geoAudienceMatchOne(t, area('oversea', '', '', '美国')) === false);
ok('中国大陆不命中查不到归属地的访客', geo.geoAudienceMatchOne(t, null) === false);
const tOvs = geo.geoAudienceTargetOf('overseas');
ok('海外及港澳台仍命中港澳台', geo.geoAudienceMatchOne(tOvs, area('hmt', '香港', '香港', '中国')) === true);
ok('海外及港澳台仍命中海外', geo.geoAudienceMatchOne(tOvs, area('oversea', '', '', '美国')) === true);
const tBj = geo.geoAudienceTargetOf('city:beijing');
ok('北京卡片仍按省市精确命中', !!tBj && geo.geoAudienceMatchOne(tBj, area('cn', '北京', '北京', '中国')) === true && geo.geoAudienceMatchOne(tBj, area('cn', '广东', '广州', '中国')) === false);

// 3) 前端产物文案
const grow = fs.readFileSync(path.join(ROOT, 'frontend/app-grow.js'), 'utf8');
const i18n = fs.readFileSync(path.join(ROOT, 'frontend/i18n.js'), 'utf8');
ok('前端 app-grow.js 含中国大陆说明', grow.includes('「中国大陆」不含港澳台，港澳台计入「海外及港澳台」'));
ok('i18n 含中国大陆英文映射', i18n.includes("'中国大陆': 'Mainland China'"));
ok('i18n 正则同步新说明', i18n.includes('「中国大陆」不含港澳台，港澳台计入「海外及港澳台」。$/'));

console.log(`\n结果：${pass} 通过，${fail} 失败`);
process.exit(fail ? 1 : 0);
