// ---------- 访问统计：PV / UV ----------
// 结构：{ days: { '2026-10-31': { pv: 12, uv: { 'u:<userId>': 1, 'v:<dm_vid>': 1 } } } }
// UV 身份（2026-12-01 起）：登录按账号；网页未登录按浏览器 dm_vid（与广告/随便逛逛同口径）；
// 只有拿不到 dm_vid 的老页面/小程序才退回 IP/设备 ID。共享出口（公司、校园、CGNAT）不再并成一人。
const VISIT_RETENTION_DAYS = 90;
// 作品每日明细单独留久一点：作者数据看板要能看「近半年」趋势，站点级 visits 仍按 90 天清。
const WORK_VISIT_RETENTION_DAYS = 180;
let visits = readJSON('visits.json', { days: {} });
if (!visits || typeof visits !== 'object' || !visits.days) visits = { days: {} };
// 累计不同访客全量账：{ 'u:<账号>': 'YYYY-MM-DD', 'd:<设备>': 'YYYY-MM-DD', 'ip:<IP>': 'YYYY-MM-DD' }
// 值是这个身份「第一次来访」的日期，用来给编年史里程碑算「哪一天累计越过 N 人」。
// 关键：它挂在 visits 顶层，不随 days 的 90 天窗口滚动删除——「累计」必须是真累计，
// 而不是最近 90 天的去重人数（页脚那两个「累计 X 人」受窗口限制，这个不受）。
if (!visits.allUv || typeof visits.allUv !== 'object' || Array.isArray(visits.allUv)) visits.allUv = {};

function dateKey(d = new Date()) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// ---------- 单个访客每日 PV 上限 ----------
// 一个人（或自己）把站点刷 400 次，不该全算成 400 次站点访问：正常人一天也就看十几页。
// 超过上限的部分照旧记进 pvBy（原始数据不丢），只在展示统计时截断。
// 注意：只影响站点 PV/UV 展示；广告曝光/点击的计费走独立接口，一点不受影响。
const VISIT_PV_CAP_PER_ID = 50;

// ---------- 排除名单：极端情况下整段不计入站点统计 ----------
// 站长每天刷自己的站几百次，会把页脚 PV 冲到离谱；把你的身份加进 data/visit-exclude.json 即可。
// 2026-12-08：网页认人 12-01 起从 IP 改成 dm_vid，裸 IP 对网页主身份已匹配不上，
// 故补 v: 写法并标注 IP 仅限兜底——否则照旧注释填 IP 会白填（老页面/小程序才走 ip:）。
// 文件是字符串数组，四种写法都认：
//   'u:<userId>'                           → 按登录账号排除（换 IP / 换浏览器都排除，最稳）
//   'v:<dm_vid>'                           → 按网页未登录的浏览器标识排除（清缓存/换浏览器会变）
//   'd:<deviceId>'                         → 按小程序设备排除
//   '203.0.113.10' 或 'ip:203.0.113.10' → 按 IP 排除，只对拿不到 dm_vid 的老页面/小程序兜底有效
// 改完文件即时生效（按修改时间自动重载），不用重启。
// PV 按访客身份（pvBy）记录，所以名单是事后生效的：今天加上，今天之前的数字也会被扣除。
let visitExcludeCache = { mtime: 0, set: new Set() };
function visitExcludeSet() {
  try {
    const st = fs.statSync(fileOf('visit-exclude.json'));
    if (st.mtimeMs !== visitExcludeCache.mtime) {
      visitExcludeCache.mtime = st.mtimeMs;
      const raw = readJSON('visit-exclude.json', []);
      const norm = s => {
        s = String(s || '').trim();
        if (!s) return '';
        // 裸 IP 自动补 ip: 前缀；带 ::ffff: 的也归一
        if (/^\d{1,3}(\.\d{1,3}){3}$/.test(s)) return 'ip:' + s;
        if (s.startsWith('::ffff:')) return 'ip:' + stripMapped(s);
        return s;
      };
      visitExcludeCache.set = new Set((Array.isArray(raw) ? raw : []).map(norm).filter(Boolean));
    }
  } catch (e) { /* 文件不存在 = 空名单 */ }
  return visitExcludeCache.set;
}
// 一个 PV 分桶（day / day.mini）里「不该计入」的次数：
//   命中排除名单 → 全部不计；其他身份 → 超过单日上限的部分不计
function uncountedPvOf(bucket, ex) {
  const by = bucket && bucket.pvBy;
  if (!by) return 0;
  let n = 0;
  Object.keys(by).forEach(k => {
    const c = by[k] || 0;
    n += ex.has(k) ? c : Math.max(0, c - VISIT_PV_CAP_PER_ID);
  });
  return n;
}

let visitSaveTimer = null;
function scheduleVisitSave() {
  if (visitSaveTimer) return;
  visitSaveTimer = setTimeout(() => {
    visitSaveTimer = null;
    try { writeJSONAsync('visits.json', visits); } catch (e) { /* 统计失败不影响主流程 */ }
  }, 20000);   // 2026-12-24：3s → 20s，8.8MB 每重写一次 ~0.5s CPU；统计账本攒一下再落盘
}

// 一次性回填：老数据只有 days[*].uv，把里面出现过的身份按「最早那天」补进 allUv。
// 之后 days 滚出 90 天窗口也不影响累计人数——账已经在顶层固化了。
// 排除名单不做物理删除（站长事后加名单要能追溯扣掉），展示和编年史统一读时过滤。
{
  let backfillDirty = false;
  Object.entries(visits.days || {}).forEach(([day, d]) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return;
    const keys = [...Object.keys(d.uv || {}), ...Object.keys((d.mini && d.mini.uv) || {})];
    keys.forEach(k => {
      const first = visits.allUv[k];
      if (!first || day < first) { visits.allUv[k] = day; backfillDirty = true; }
    });
  });
  if (backfillDirty) scheduleVisitSave();
}

// ---------- 流量构成：来源域名 / 设备 / 落地页 ----------
// 只做「画像」，不参与 PV/UV 口径：PV/UV 仍然是上面那套（身份去重 + 排除名单 + 单日上限），
// 这里记的是原始动作数，用来回答「人从哪来、用什么设备、第一眼落在哪个页」。
// 自己记而不接百度统计/51la 的原因：口径能和站内业务对齐（作者自己不算、排除名单同样不记），
// 也不用为三个基础维度给首屏塞一个外部脚本。
const TRAFFIC_REF_MAX = 40;                 // 单日来源域名最多记 40 个，多的归「其他来源」
const TRAFFIC_REF_URL_MAX = 60;             // 单日来源明细链接最多记 60 条，多的归「其他链接」
const TRAFFIC_REF_URL_TOP = 40;             // 聚合后来源明细最多返回 40 条（后台展开用）
const TRAFFIC_REF_URL_OTHER = '(其他链接)';
const TRAFFIC_LAND_MAX = 60;                // 单日落地页最多记 60 个，多的归「其他页面」
const TRAFFIC_VIEW_MAX = 120;               // 单日页面浏览路径最多记 120 个，多的归「其他页面」
const TRAFFIC_REF_OTHER = '(其他来源)';
const TRAFFIC_LAND_OTHER = '(其他页面)';
const TRAFFIC_VIEW_OTHER = '(其他页面)';
const TRAFFIC_DIRECT = '直接访问';
const TRAFFIC_INNER = '站内跳转';
// 来源渠道看板（?fr=）管的是「我们主动投放的渠道」；这里管的是「自然来路」，
// 两者口径不同、互不替代：外宣链接落地时 referrer 通常是空的，会记成「直接访问」。
const REF_MERGE = [
  [/^(?:[\w-]+\.)*baidu\.com$/i, 'baidu.com'],
  [/^(?:[\w-]+\.)*google\.[a-z.]+$/i, 'google'],
  [/^(?:[\w-]+\.)*(?:bing|msn)\.com$/i, 'bing.com'],
  [/^(?:[\w-]+\.)*sogou\.com$/i, 'sogou.com'],
  [/^(?:[\w-]+\.)*so\.com$/i, '360 搜索'],
  [/^(?:[\w-]+\.)*sm\.cn$/i, '神马搜索'],
  [/^t\.co$/i, 'x.com'],
  [/^(?:[\w-]+\.)*(?:x|twitter)\.com$/i, 'x.com'],
  [/^(?:[\w-]+\.)*weixin\.qq\.com$/i, '微信公众号'],
  [/^(?:[\w-]+\.)*weibo\.(?:com|cn)$/i, '微博'],
  [/^(?:[\w-]+\.)*zhihu\.com$/i, '知乎'],
  [/^(?:[\w-]+\.)*juejin\.cn$/i, '掘金'],
  [/^(?:[\w-]+\.)*v2ex\.com$/i, 'v2ex.com'],
  [/^(?:[\w-]+\.)*news\.ycombinator\.com$/i, 'Hacker News'],
  [/^(?:[\w-]+\.)*github\.com$/i, 'github.com'],
  [/^(?:[\w-]+\.)*douyin\.com$/i, '抖音'],
  [/^(?:[\w-]+\.)*xiaohongshu\.com$/i, '小红书'],
];

// 来源名 → 跳转地址（后台来源榜点名字直达）。合并过的渠道名不是域名，得单独给个产品主页；
// 没进这张表的名字当普通域名处理（https:// + 名字）。给不出地址的返回空串，前端就不做链接。
const REF_SITE_URL = {
  'baidu.com': 'https://www.baidu.com',
  'google': 'https://www.google.com',
  'bing.com': 'https://www.bing.com',
  'sogou.com': 'https://www.sogou.com',
  '360 搜索': 'https://www.so.com',
  '神马搜索': 'https://m.sm.cn',
  'x.com': 'https://x.com',
  '微信公众号': 'https://mp.weixin.qq.com',
  '微博': 'https://weibo.com',
  '知乎': 'https://www.zhihu.com',
  '掘金': 'https://juejin.cn',
  'v2ex.com': 'https://www.v2ex.com',
  'Hacker News': 'https://news.ycombinator.com',
  'github.com': 'https://github.com',
  '抖音': 'https://www.douyin.com',
  '小红书': 'https://www.xiaohongshu.com'
};
function refUrlOf(name) {
  const s = String(name || '').trim();
  if (!s) return '';
  if (REF_SITE_URL[s]) return REF_SITE_URL[s];
  // 形如域名的才当链接：「(其他来源)」这类聚合名不给跳
  if (/^[a-z0-9][a-z0-9.-]*(\.[a-z]{2,})$/i.test(s)) return 'https://' + s;
  return '';
}

// 本机 host 集合：referrer 指向自己域名说明是站内跳转，不该算「来源」
function selfHostSet(req) {
  const h = String((req && req.headers && req.headers.host) || '')
    .split(':')[0].trim().toLowerCase().replace(/^www\./, '');
  const s = new Set(['localhost', '127.0.0.1', '0.0.0.0']);
  if (h) s.add(h);
  return s;
}

function normRefHost(raw, selfHosts) {
  const s = String(raw || '').trim().slice(0, 300);
  if (!s) return TRAFFIC_DIRECT;               // 没有 referrer：直接输网址 / 书签 / 客户端内打开
  let host = '';
  try { host = new URL(s).hostname.toLowerCase(); } catch { return TRAFFIC_DIRECT; }
  if (!host) return TRAFFIC_DIRECT;
  host = host.replace(/^www\./, '');
  if (selfHosts.has(host)) return TRAFFIC_INNER;
  for (const [re, name] of REF_MERGE) if (re.test(host)) return name;
  return host.slice(0, 60);
}

// 来源明细链接：不只记「从哪个域名来」，还要记「从那个域名的哪个页面来」。
// 只留 host + path（去 www、去 query/hash）：query 里有 utm_* / 会话参数，同一个页面
// 会散成几百行，跟落地页 normLanding 同一套取舍。根路径记成裸 host（= 从对方首页进的）。
// 返回 '' 表示记不了（解析失败 / 本来就没 referrer）。
function normRefUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  let u;
  try { u = new URL(s); } catch { return ''; }
  if (!u.hostname) return '';
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  let p = u.pathname || '/';
  if (!p.startsWith('/')) p = '/' + p;
  if (p === '/') p = '';
  return (host + p).slice(0, 150);
}

// UA 粗分。顺序有讲究：微信内置浏览器同时带 Mobile，要先认出来；
// 爬虫（含移动版 Googlebot）要在 mobile 之前拦掉，否则会被算成手机用户。
function deviceOf(req, mini) {
  if (mini) return 'mini';
  const ua = String((req && req.headers && req.headers['user-agent']) || '');
  if (!ua) return 'unknown';
  if (/MicroMessenger|WeChat/i.test(ua)) return 'wechat';
  // 2026-12-13 补 Meta 抓取器：meta-externalagent / facebookexternalhit 不带 bot 字样，
  // 之前只靠「UA 里没有 Mozilla」误打误撞挡住，遇到伪浏览器的 UA 就会漏进作品浏览和站点统计。
  if (/bot|spider|crawl|slurp|headless|preview|lighthouse|chatgpt-user|perplexity-user|oai-searchbot|externalagent|facebookexternalhit/i.test(ua)) return 'bot';
  if (/iPad|Tablet|PlayBook|Silk/i.test(ua)) return 'tablet';
  if (/Mobile|Android|iPhone|iPod|HarmonyOS|MIUI/i.test(ua)) return 'mobile';
  return 'desktop';
}

// 客户端形态（后台「最后活跃端」用）。UA 只能分出四种，另外几种必须靠客户端自报：
//   mini  ← 小程序 utils/api.js 每个请求带的 x-client:mini（wx.request 的 UA 也带 MicroMessenger，不自己报就跟微信内 H5 一样）
//   app   ← 安卓 APP 是 Capacitor 套壳加载线上站，WebView 的 UA 与普通安卓浏览器一样；
//           网页端 app-src/01-core.js 摸到原生桥 window.Capacitor 后落 dm_cli=app cookie（2026-12-20）
//   pwa   ← 网页端 app.js 在 standalone 时落的 dm_cli=pwa cookie（display-mode 只有浏览器里才知道；
//           用 cookie 是因为它跟着每个请求自动走，fetch / sendBeacon / 图片都覆盖得到）
// 顺序有讲究：小程序头 → 爬虫 → APP / PWA 标记 → UA（微信内 / 手机 / 平板 / 电脑）。
const CLIENT_TEXT = {
  mini: '小程序', app: '安卓 APP', wechat: '微信内', pwa: '桌面图标(PWA)',
  mobile: '手机浏览器', tablet: '平板', desktop: '电脑浏览器', bot: '爬虫', unknown: '未知'
};
function clientKindOf(req) {
  const h = (req && req.headers) || {};
  if (String(h['x-client'] || '').trim().toLowerCase() === 'mini') return 'mini';
  const dev = deviceOf(req, false);
  if (dev === 'bot') return 'bot';
  const cli = parseCookies(req).dm_cli;
  if (cli === 'app') return 'app';
  if (cli === 'pwa') return 'pwa';
  return dev;   // wechat / desktop / mobile / tablet / unknown
}

// 落地页只留路径：query 里带 ?ref= 会有无数种组合，留着会让统计散成几百行
function normLanding(raw) {
  let p = String(raw || '/').split('#')[0].split('?')[0].trim();
  if (!p) return '/';
  if (!p.startsWith('/')) p = '/' + p;
  return p.slice(0, 120);
}

// 记流量构成。排除名单里的身份、以及超过单日 PV 上限的身份一律不记 ——
// 站长自己刷自己的站，能把设备/来源分布带得完全失真。PV/UV 不受影响。
// 2026-11-16 起每次同时写两份账：
//   1) 日桶（原有）—— 近 7 天 / 30 天 / 累计按自然日聚合用；
//   2) 分时桶 bucket.hours[<小时>]（结构与日桶一致）—— 后台「近24小时」滚动窗口专用，
//      隔天的分时桶不单独清，随日期桶一起被 VISIT_RETENTION_DAYS 裁掉。
// 另外给每个维度补一份去重访客（devUv / refUv / refUrlUv / landUv / hUv），后台「访问人数」口径用；
// 老数据没有这些字段，聚合出来为空，前端按「—」展示。
function trackTrafficShape(req, bucket, vid, mini, o) {
  if (visitExcludeSet().has(vid)) return;
  if ((bucket.pvBy[vid] || 0) > VISIT_PV_CAP_PER_ID) return;

  bucket.hours = bucket.hours || {};
  const hKey = String(new Date().getHours()).padStart(2, '0');
  const hb = bucket.hours[hKey] || (bucket.hours[hKey] = {});
  const cnt = (dst, k) => { dst[k] = (dst[k] || 0) + 1; };
  const markUv = (dst, k) => { (dst[k] || (dst[k] = {}))[vid] = 1; };
  const bumpCapped = (dst, k, max, otherKey) => {
    if (dst[k] != null) dst[k] += 1;
    else if (Object.keys(dst).length < max) dst[k] = 1;
    else dst[otherKey] = (dst[otherKey] || 0) + 1;
  };

  bucket.devs = bucket.devs || {};
  const dev = deviceOf(req, mini);
  cnt(bucket.devs, dev); cnt(hb.devs = hb.devs || {}, dev);
  bucket.devUv = bucket.devUv || {}; markUv(bucket.devUv, dev);
  hb.devUv = hb.devUv || {}; markUv(hb.devUv, dev);
  if (mini) return;   // 小程序入口固定，没有 referrer 也没有「落地页」概念
  // 爬虫只留一个数量（能看出站点 PV 里有多少是机器），不进来源和落地页：
  // 「人从哪来、第一眼落在哪」讲的是人，把蜘蛛算进去只会把真实来源稀释掉
  if (dev === 'bot') return;

  // 网页访客去重（不含小程序 / 爬虫，与 refs 同口径）：后台头部「访问人数」就是它
  (bucket.hUv = bucket.hUv || {})[vid] = 1;
  (hb.hUv = hb.hUv || {})[vid] = 1;

  bucket.refs = bucket.refs || {};
  const ref = normRefHost(o.ref, selfHostSet(req));
  bumpCapped(bucket.refs, ref, TRAFFIC_REF_MAX, TRAFFIC_REF_OTHER);
  bumpCapped(hb.refs = hb.refs || {}, ref, TRAFFIC_REF_MAX, TRAFFIC_REF_OTHER);
  // 每个来路域名同时记一份去重访客（友链「来量 N · M 人」的人数口径）。
  // refs 超上限溢出到「其他来源」时 ref 也落到同一个溢出键，两份账的 key 恒一致。
  // 2026-11-14 起才有这份数据，之前的天聚合出来人数是 0，前端按「—」展示。
  bucket.refUv = bucket.refUv || {}; markUv(bucket.refUv, ref);
  markUv(hb.refUv = hb.refUv || {}, ref);

  // 来源明细链接（2026-11-15 起）：域名榜回答「从哪个站来」，这里补「从那个站的哪个页面来」。
  // 直接访问 / 站内跳转没有外部页面可记；溢出规则同 refs。
  // 注意 key 是 host + path（不带协议），跳转和展示时前端补 https://。
  if (ref !== TRAFFIC_DIRECT && ref !== TRAFFIC_INNER) {
    const rk = normRefUrl(o.ref);
    if (rk) {
      bumpCapped(bucket.refUrls = bucket.refUrls || {}, rk, TRAFFIC_REF_URL_MAX, TRAFFIC_REF_URL_OTHER);
      bumpCapped(hb.refUrls = hb.refUrls || {}, rk, TRAFFIC_REF_URL_MAX, TRAFFIC_REF_URL_OTHER);
      bucket.refUrlUv = bucket.refUrlUv || {}; markUv(bucket.refUrlUv, rk);
      markUv(hb.refUrlUv = hb.refUrlUv || {}, rk);
    }
  }

  // 全量页面浏览：前端每次切页都会上报 path（只有第一屏带 entry），这里不限 entry，
  // 把「从首页点进榜单」这类站内跳转也记上，用来回答「每个页面到底被看了多少次」。
  // 落地页 land 仍只记第一屏，两套口径互不覆盖；小程序入口没有路径概念，已在上面 return。
  if (o.path) {
    const vp = normLanding(o.path);
    bumpCapped(bucket.viewPages = bucket.viewPages || {}, vp, TRAFFIC_VIEW_MAX, TRAFFIC_VIEW_OTHER);
    bumpCapped(hb.viewPages = hb.viewPages || {}, vp, TRAFFIC_VIEW_MAX, TRAFFIC_VIEW_OTHER);
    markUv(bucket.viewUv = bucket.viewUv || {}, vp);
    markUv(hb.viewUv = hb.viewUv || {}, vp);
  }
  // 落地页只在「本次打开的第一屏」记一次，站内跳转不重复记（否则每个内页都成了落地页）
  if (o.entry && o.path) {
    const p = normLanding(o.path);
    bumpCapped(bucket.land = bucket.land || {}, p, TRAFFIC_LAND_MAX, TRAFFIC_LAND_OTHER);
    bumpCapped(hb.land = hb.land || {}, p, TRAFFIC_LAND_MAX, TRAFFIC_LAND_OTHER);
    bucket.landUv = bucket.landUv || {}; markUv(bucket.landUv, p);
    markUv(hb.landUv = hb.landUv || {}, p);
  }
}

// 小程序访问单独一桶（day.mini），不混进站点 PV/UV：
// 手机几乎都在运营商 NAT 后面，按 IP 去重会把一堆人算成一个人；小程序端用本地 deviceId 去重
function trackVisit(req, opts) {
  const o = opts || {};
  const mini = o.platform === 'mini';
  const key = dateKey();
  const day = visits.days[key] || (visits.days[key] = { pv: 0, uv: {} });
  if (!day.uv) day.uv = {};
  if (mini && !day.mini) day.mini = { pv: 0, uv: {} };
  const bucket = mini ? day.mini : day;
  if (!bucket.uv) bucket.uv = {};
  if (!bucket.pvBy) bucket.pvBy = {};

  const user = currentUser(req);
  // 认人优先级：登录账号 > 小程序设备 ID > 网页本机 dm_vid > IP 兜底。
  // 2026-12-01：网页从 IP 改 dm_vid，和广告 UV / 随便逛逛统一；前端 /api/track 已带 vid。
  // 注意：轮换代理池通常一 IP 一个新浏览器标识，这个改动治的是「共享出口把真人并成一人」，
  // 不负责拦代理；代理流量要靠来源/频率/UA 那几道闸单独处理。
  const vid = user ? 'u:' + user.id
    : (mini && o.deviceId ? 'd:' + o.deviceId : (o.vid ? 'v:' + o.vid : 'ip:' + clientIp(req)));

  bucket.pv = (bucket.pv || 0) + 1;
  bucket.uv[vid] = 1;
  // 累计不同访客：这个身份第一次出现就落账（跨天、跨端只算一次），不受 90 天窗口影响。
  // 爬虫在 /api/track 的 UA 闸已被拦下，不会走到这里；排除名单不在这次硬删，
  // 站长事后加名单时累计人数也要能追溯扣掉，读时按名单过滤即可。
  if (!visits.allUv[vid]) visits.allUv[vid] = key;
  // 每次访问都挂到访客身份上：排除名单是按身份事后扣除的，
  // 事后把某个 IP 加进名单，它今天/之前的访问也能一并扣掉
  bucket.pvBy[vid] = (bucket.pvBy[vid] || 0) + 1;

  trackTrafficShape(req, bucket, vid, mini, o);

  // 只保留最近 N 天
  const keys = Object.keys(visits.days).sort();
  while (keys.length > VISIT_RETENTION_DAYS) delete visits.days[keys.shift()];
  scheduleVisitSave();
}

function visitStats() {
  const days = visits.days || {};
  const ex = visitExcludeSet();
  let pv = 0;
  let miniPv = 0;
  // 不去重的原始计数：bucket.pv 在埋点时全量记着（爬虫本来就不进 trackVisit），
  // 展示层才做单日 50 次上限 + 排除名单扣减；这里把没扣过的原始数也吐出去，
  // 页脚 ⓘ 浮层用（2026-11-18 用户要求补「不去重」口径，网页/小程序都要）
  let pvRaw = 0;
  let miniPvRaw = 0;
  const allUv = new Set();
  const miniUv = new Set();
  // 原始人数：不扣排除名单的 UV（按身份去重仍在——「不去重的人」没法算，
  // 每次访问都算一个人就等于次数了；这里的差别只来自排除名单）
  const allUvRaw = new Set();
  const miniUvRaw = new Set();
  Object.values(days).forEach(d => {
    pv += (d.pv || 0) - uncountedPvOf(d, ex);
    pvRaw += d.pv || 0;
    Object.keys(d.uv || {}).forEach(k => { if (!ex.has(k)) allUv.add(k); });
    Object.keys(d.uv || {}).forEach(k => allUvRaw.add(k));
    if (d.mini) {
      miniPv += (d.mini.pv || 0) - uncountedPvOf(d.mini, ex);
      miniPvRaw += d.mini.pv || 0;
      Object.keys(d.mini.uv || {}).forEach(k => { if (!ex.has(k)) miniUv.add(k); });
      Object.keys(d.mini.uv || {}).forEach(k => miniUvRaw.add(k));
    }
  });
  const today = days[dateKey()] || { pv: 0, uv: {} };
  const todayMini = today.mini || { pv: 0, uv: {} };
  // 累计不同访客（2026-11-30 新增）：全量账按身份去重，网页/小程序合并，
  // 扣掉 visit-exclude.json 名单；不受 days 90 天窗口影响，也不受单日 PV 上限影响
  // （上限只管「次」，这里数的是「人」，一个身份一辈子只出现一次）。
  const totalUvKeys = Object.keys(visits.allUv || {});
  const totalUv = totalUvKeys.filter(k => !ex.has(k)).length;
  // 运营天数：从上线日（含当天）算到今天，页脚「已运营 N 天」用
  const start = Date.parse(SITE_LAUNCH + 'T00:00:00');
  const runDays = Number.isFinite(start)
    ? Math.max(1, Math.floor((Date.now() - start) / 86400e3) + 1) : 0;
  return {
    pv, uv: allUv.size,
    totalUv, totalUvRaw: totalUvKeys.length,
    pvToday: (today.pv || 0) - uncountedPvOf(today, ex),
    uvToday: Object.keys(today.uv || {}).filter(k => !ex.has(k)).length,
    // 不去重的原始计数（未扣单日上限 / 排除名单），只进页脚 ⓘ 浮层，主行不展示
    pvRaw, pvTodayRaw: today.pv || 0,
    uvRaw: allUvRaw.size, uvTodayRaw: Object.keys(today.uv || {}).length,
    // 小程序渠道单独计数（网页端的 pv/uv 不含这部分）
    miniPv, miniUv: miniUv.size,
    miniPvToday: (todayMini.pv || 0) - uncountedPvOf(todayMini, ex),
    miniUvToday: Object.keys(todayMini.uv || {}).filter(k => !ex.has(k)).length,
    miniPvRaw, miniPvTodayRaw: todayMini.pv || 0,
    miniUvRaw: miniUvRaw.size, miniUvTodayRaw: Object.keys(todayMini.uv || {}).length,
    runDays,
    launchDate: SITE_LAUNCH
  };
}

// 最近 30 天逐日访问（2026-12-28，公开「站点数据」页 /data 用）：
// 只给聚合数字（每天 PV / UV / 小程序 PV·UV / 双端合并去重 UV），不暴露任何访客身份。
// 口径与页脚「今日」完全一致：扣排除名单 + 单日 50 次上限；uvAll 为网页 identities 与小程序 identities 的并集
// （两边都是 visits.days[k].uv / .mini.uv 的键，登录账号 u: 与 ip: 兜底在两端是同一命名空间，并集即去重）。
function visitDaily30() {
  const days = (visits && visits.days) || {};
  const ex = visitExcludeSet();
  const out = [];
  for (let i = 29; i >= 0; i--) {
    const k = dateKey(new Date(Date.now() - i * 86400e3));
    const dd = days[k] || null;
    const dm = (dd && dd.mini) || null;
    const allU = new Set();
    Object.keys((dd && dd.uv) || {}).forEach(x => { if (!ex.has(x)) allU.add(x); });
    Object.keys((dm && dm.uv) || {}).forEach(x => { if (!ex.has(x)) allU.add(x); });
    out.push({
      d: k,
      pv: dd ? Math.max(0, (dd.pv || 0) - uncountedPvOf(dd, ex)) : 0,
      uv: dd ? Object.keys(dd.uv || {}).filter(x => !ex.has(x)).length : 0,
      mpv: dm ? Math.max(0, (dm.pv || 0) - uncountedPvOf(dm, ex)) : 0,
      muv: dm ? Object.keys(dm.uv || {}).filter(x => !ex.has(x)).length : 0,
      uvAll: allU.size
    });
  }
  return out;
}

// ---------- 机器人防误伤试运行（2026-12-23，dry-run，只观察不改数）----------
// 背景：12-21 起凌晨出现批量代理池/无头浏览器刷量，UV/PV/广告曝光被抬高，但现行口径太松。
// 试运行原则（站长 12-23 确认）：
//   1) 绝不拦访问、绝不改任何现有数字/统计/广告/榜单：这里只往 data/bot-guard.json 记原始会话，
//      对照结果只走后台接口，前台和现有接口一个字段都不动；
//   2) 白名单优先：登录账号、有真实交互手势（前端首次 pointerdown/touchstart/keydown/wheel/scroll
//      上报 action:'engage'）、移动端访客，一律不算机器（防误伤）；
//   3) 「机器」必须同时满足：非登录 + 零交互 + 桌面 UA + 网络层出现代理池形态
//      （同一 /24 或 /16 当天聚集大量零交互单页访客 / 同 IP 多 vid 轮换 / 已知 WARP 段）；
//   4) 只有网络层形态 + 零交互同时命中才标记，标记只是「疑似」，是否启用等 7 天抽样复核确认 0 误伤。
const BOT_GUARD_RETENTION_DAYS = 14;
const BOT_GUARD_POOL24_MIN = 6;    // 同一 /24 当天 ≥6 个「未登录+零交互+桌面」访客
const BOT_GUARD_POOL16_MIN = 30;   // 同一 /16 当天 ≥30 个同类访客
const BOT_GUARD_IPFAN_MIN = 3;     // 同一 IP 当天 ≥3 个不同 vid 且都单页零交互
const BOT_GUARD_MAX_SESSIONS = 20000;   // 单日保护上限，防极端流量打爆内存
let botGuard = readJSON('bot-guard.json', null);
if (!botGuard || typeof botGuard !== 'object' || !botGuard.days) botGuard = { v: 1, days: {} };
let botGuardTimer = null;
function scheduleBotGuardSave() {
  if (botGuardTimer) return;
  botGuardTimer = setTimeout(() => {
    botGuardTimer = null;
    try {
      const ks = Object.keys(botGuard.days).sort();
      while (ks.length > BOT_GUARD_RETENTION_DAYS) delete botGuard.days[ks.shift()];
      writeJSONAsync('bot-guard.json', botGuard);
    } catch (e) { /* 试运行统计失败不影响主流程 */ }
  }, 4000);
}
function botGuardDay(dk) {
  const key = dk || dateKey();
  const day = botGuard.days[key] || (botGuard.days[key] = { s: {}, hb: {}, pe: {} });
  if (!day.s) day.s = {};
  if (!day.hb) day.hb = {};
  if (!day.pe) day.pe = {};
  return day;
}
function bgRefHost(ref) {
  const s = String(ref || '').trim();
  if (!s) return '';
  try {
    const h = new URL(s).hostname.toLowerCase();
    if (!h) return '';
    return /(^|\.)zm94\.com$/.test(h) ? 'inner' : h.slice(0, 60);
  } catch (e) { return ''; }
}
// 记录一次站点 PV 会话（只在 /api/track 通过现有 UA/爬虫闸、真正计入 trackVisit 的同一条件下调用，
// 这样 raw 才能和 visits.json 的原始 uv/pv 对得上）
function botGuardRecord(req, opts) {
  try {
    if (!opts || opts.platform === 'mini') return;   // 小程序单独桶，不混进本站 dry-run
    const day = botGuardDay();
    const user = currentUser(req);
    const ip = clientIp(req);
    const vid = opts.vid || '';
    const key = user ? 'u:' + user.id : (vid ? 'v:' + vid : 'ip:' + ip);
    if (!day.s[key] && Object.keys(day.s).length >= BOT_GUARD_MAX_SESSIONS) return;
    const ua = String(req.headers['user-agent'] || '');
    const p = String(opts.path || '/').slice(0, 120);
    const now = Date.now();
    let s = day.s[key];
    if (!s) {
      s = day.s[key] = {
        ip: ip,
        m: /Mobile|Android|iPhone|iPad|iPod|MicroMessenger/i.test(ua) ? 1 : 0,
        u: user ? 1 : 0,
        pv: 0,
        p: p,
        r: bgRefHost(opts.ref),
        e: day.pe[key] ? 1 : 0,
        ua: ua.slice(0, 120),
        t: now,
        l: now
      };
    }
    s.pv = (s.pv || 0) + 1;
    s.l = now;
    if (p !== s.p && s.p.length < 140 && s.p.indexOf(p) < 0) s.p += ' | ' + p;
    scheduleBotGuardSave();
  } catch (e) { /* 试运行失败不影响真人访问 */ }
}
// 前端首次真实交互（手势）上报：把该访客当天列为「有交互」白名单，永不标机器
function botGuardEngage(req, body) {
  try {
    const day = botGuardDay();
    const user = currentUser(req);
    const vid = /^[A-Za-z0-9_-]{8,40}$/.test(String((body && body.vid) || '')) ? String(body.vid) : '';
    const key = user ? 'u:' + user.id : (vid ? 'v:' + vid : '');
    if (!key) return;
    if (day.s[key]) day.s[key].e = 1;
    else if (Object.keys(day.pe).length < BOT_GUARD_MAX_SESSIONS) day.pe[key] = 1;
    scheduleBotGuardSave();
  } catch (e) { /* 忽略 */ }
}
// 匿名心跳单独记 IP 次数：心跳本身不进 UV，但能反映「纯挂机 IP」（只在用户未登录时调用）
function botGuardBeat(req) {
  try {
    const day = botGuardDay();
    const ip = clientIp(req);
    if (!day.hb[ip] && Object.keys(day.hb).length >= BOT_GUARD_MAX_SESSIONS) return;
    day.hb[ip] = (day.hb[ip] || 0) + 1;
    scheduleBotGuardSave();
  } catch (e) { /* 忽略 */ }
}
function bgNetKey(ip, bits) {
  const s = String(ip || '');
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(s)) {
    const a = s.split('.');
    return bits === 24 ? a[0] + '.' + a[1] + '.' + a[2] : a[0] + '.' + a[1];
  }
  if (s.indexOf(':') >= 0) {
    const h = s.toLowerCase().split(':').filter(Boolean);
    return 'v6:' + h.slice(0, bits === 24 ? 3 : 2).join(':');
  }
  return '';
}
function bgKnownProxy(ip) { return /^104\.(28|29)\./.test(String(ip || '')); }   // Cloudflare WARP 常见出口段
// 对照汇总：只读计算，不改任何东西。raw = 当天会话原样；filtered = 去掉「疑似机器」后的数
function botGuardSummary(dayKeyArg) {
  const dk = /^\d{4}-\d{2}-\d{2}$/.test(String(dayKeyArg || '')) ? String(dayKeyArg) : dateKey();
  const day = botGuard.days[dk] || { s: {}, hb: {}, pe: {} };
  const s = day.s || {};
  const keys = Object.keys(s);
  const n24 = {}, n16 = {}, byIp = {}, allIps = {};
  let rawPv = 0, engN = 0, loginN = 0, mobileN = 0;
  keys.forEach(k => {
    const x = s[k] || {};
    rawPv += x.pv || 0;
    if (x.e) engN++;
    if (x.u) loginN++;
    if (x.m) mobileN++;
    const ip = x.ip || '';
    if (ip) allIps[ip] = 1;
    // 只有「未登录 + 零交互 + 桌面」的会话才参与代理池聚集判定（白名单不进分母）
    if (x.u || x.e || x.m) return;
    const a24 = bgNetKey(ip, 24), a16 = bgNetKey(ip, 16);
    const b = n24[a24] || (n24[a24] = { n: 0, pv: 0 });
    b.n++; b.pv += x.pv || 0;
    const c = n16[a16] || (n16[a16] = { n: 0, pv: 0 });
    c.n++; c.pv += x.pv || 0;
    const di = byIp[ip] || (byIp[ip] = { n: 0, pv: 0 });
    di.n++; di.pv += x.pv || 0;
  });
  const reasonCount = {}, flagged = [];
  let botUv = 0, botPv = 0;
  keys.forEach(k => {
    const x = s[k] || {};
    if (x.u || x.e || x.m) return;    // 白名单：登录 / 有交互 / 移动端
    const ip = x.ip || '';
    const c24 = n24[bgNetKey(ip, 24)] || { n: 0, pv: 0 };
    const c16 = n16[bgNetKey(ip, 16)] || { n: 0, pv: 0 };
    const di = byIp[ip] || { n: 0, pv: 0 };
    const rs = [];
    if (c24.n >= BOT_GUARD_POOL24_MIN && c24.pv <= c24.n * 2) rs.push('pool24');
    if (c16.n >= BOT_GUARD_POOL16_MIN && c16.pv <= c16.n * 2) rs.push('pool16');
    if (di.n >= BOT_GUARD_IPFAN_MIN && di.pv <= di.n * 2) rs.push('ipfan');
    if (bgKnownProxy(ip)) rs.push('knownproxy');
    // 缺交互标记但同网段有少量交互的，光靠池子不足以判（宁可放过）；这里只保留硬信号叠加
    if (!rs.length) return;
    if ((x.pv || 0) > 2) return;        // 试运行只标「看一眼就走」的疑似，多页仍放白观察
    botUv++; botPv += x.pv || 0;
    rs.forEach(r => { reasonCount[r] = (reasonCount[r] || 0) + 1; });
    flagged.push({ id: k, ip: ip, pv: x.pv || 0, p: x.p || '', r: x.r || '', ua: x.ua || '', rs: rs });
  });
  flagged.sort((a, b) => (b.pv - a.pv) || (a.ip < b.ip ? -1 : 1));
  const hb = day.hb || {};
  const hbIps = Object.keys(hb);
  let hbTotal = 0;
  hbIps.forEach(ip => { hbTotal += hb[ip] || 0; });
  const hbOnly = hbIps.filter(ip => !allIps[ip]);
  const topNets = Object.entries(n24)
    .map(([k, v]) => ({ net: k, n: v.n, pv: v.pv, avg: +(v.pv / Math.max(1, v.n)).toFixed(2) }))
    .filter(x => x.n >= 2)
    .sort((a, b) => b.n - a.n)
    .slice(0, 12);
  return {
    date: dk,
    mode: 'dry-run（只观察，不改现有任何统计数字）',
    raw: { uv: keys.length, pv: rawPv },
    filtered: { uv: keys.length - botUv, pv: rawPv - botPv },
    suspected: { uv: botUv, pv: botPv, uvShare: keys.length ? +(botUv / keys.length).toFixed(3) : 0 },
    reasons: reasonCount,
    engaged: engN,
    loggedIn: loginN,
    mobile: mobileN,
    heartbeat: { total: hbTotal, ips: hbIps.length, onlyIps: hbOnly.length, onlySample: hbOnly.slice(0, 20) },
    topNets: topNets,
    flagged: flagged
  };
}

// 友链来量：把 refs 里的域名跟 friends.json 的链接域名对一遍，单独聚合出来。
// 归一必须复用 normRefHost 那套规则 —— 友链写的是 https://www.zhihu.com/xxx，
// refs 里存的可能是合并后的「知乎」，直接比字符串永远对不上。
// 口径提醒：次数（refs）和人数（refUv）都只统计带 referrer 的那部分，
// 微信/App 内打开、复制粘贴、对方页面加了 noreferrer 都会落进「直接访问」，所以是下限。
const FRIEND_REF_WINDOW_DAYS = 30;
function friendRefKey(url) {
  const k = normRefHost(url, new Set());
  return (k === TRAFFIC_DIRECT || k === TRAFFIC_INNER) ? '' : k;
}
// 页脚「更多」闸：收录满 10 天 + 近 30 天带 referrer 的来量 ≤ 1（0 或 1 都收）。
// 12-11 站长定：来量只有 1 次的友链和 0 次一样，都是几乎没人从它进站，页脚主区不值得占位置，
// 一并折进「更多」；用次数口径而不用人数口径，是因为人数 11-14 才记、老友链没有人数会被全误伤。
// 站长手加的友链记 addedAt，申请进来的记 appliedAt；老数据两个都没有，按「已满 10 天」算——
// 否则规则上线后头 10 天一条都收不进去，站长会以为没生效。老链也只收进「更多」，不删除。
function friendGoesToMore(f, by30) {
  // 站长在后台勾了「始终展示」的友链：无视冷门隐藏闸，永远留在页脚（不进隐藏逻辑）
  if (f && f.pinned) return false;
  const t = Date.parse((f && (f.addedAt || f.appliedAt)) || '');
  if (Number.isFinite(t) && Date.now() - t < FRIEND_QUIET_MS) return false;
  const k = friendRefKey(f.url);
  return !(k && by30 && by30[k] > 1);
}
// 返回 { by7, by30, uv7, uv30 }，key 是归一后的域名。
// by* 是次数（PV）；uv* 是去重人数（UV），整个窗口跨天去重 ——
// 同一访客 30 天内从同一域名来了 10 次，来量 +10、人数只 +1。
// refUv 是 2026-11-14 起才记的，老数据没人数字段，聚合出来为 0（前端按「—」展示）。
function friendRefStats() {
  const days = visits.days || {};
  const keys = Object.keys(days).sort().slice(-FRIEND_REF_WINDOW_DAYS);
  const by30 = {}, by7 = {};
  const uvSet30 = {}, uvSet7 = {};   // 先攒访客 id 集合，最后取 size —— 跨天才去重得了
  keys.forEach((k, i) => {
    const d = days[k] || {};
    const refs = d.refs || {};
    const into7 = i >= keys.length - 7;   // 只剩「有数据的日」不足 7 天时按实际天数算
    const uvs = d.refUv || {};
    Object.keys(refs).forEach(h => {
      by30[h] = (by30[h] || 0) + (refs[h] || 0);
      if (into7) by7[h] = (by7[h] || 0) + (refs[h] || 0);
    });
    Object.keys(uvs).forEach(h => {
      const ids = Object.keys(uvs[h] || {});
      if (!ids.length) return;
      const s30 = uvSet30[h] || (uvSet30[h] = new Set());
      ids.forEach(v => s30.add(v));
      if (into7) {
        const s7 = uvSet7[h] || (uvSet7[h] = new Set());
        ids.forEach(v => s7.add(v));
      }
    });
  });
  // REF_MERGE 归一规则上线前的老数据可能存了 zhihu.com 这类裸键，
  // 归一键「知乎」之外把裸键的量也并给友链，历史累计不丢。
  // 裸键两种形态都认：完整 hostname（blog.zhihu.com）和注册域（zhihu.com）。
  // 同一裸域名多条友链共享时只并一次，别重复累加。人数的集合同理并给归一键。
  const merged = new Set();
  friends.forEach(f => {
    const k = friendRefKey(f.url);
    if (!k) return;
    let host = '';
    try { host = new URL(f.url).hostname.toLowerCase(); } catch {}
    if (!host) return;
    const variants = [host.replace(/^www\./, ''), host.split('.').slice(-2).join('.')];
    variants.forEach(raw => {
      if (!raw || raw === k || merged.has(raw)) return;
      merged.add(raw);
      if (by30[raw]) by30[k] = (by30[k] || 0) + by30[raw];
      if (by7[raw]) by7[k] = (by7[k] || 0) + by7[raw];
      if (uvSet30[raw]) {
        const s = uvSet30[k] || (uvSet30[k] = new Set());
        uvSet30[raw].forEach(v => s.add(v));
      }
      if (uvSet7[raw]) {
        const s = uvSet7[k] || (uvSet7[k] = new Set());
        uvSet7[raw].forEach(v => s.add(v));
      }
    });
  });
  const uv30 = {}, uv7 = {};
  Object.keys(uvSet30).forEach(h => { uv30[h] = uvSet30[h].size; });
  Object.keys(uvSet7).forEach(h => { uv7[h] = uvSet7[h].size; });
  return { by7, by30, uv7, uv30 };
}

// 流量构成聚合（只给后台，不进 /api/site-stats —— 来路域名不该公开）。
// 四档口径一起算：昨天看今天汇报、近 7 天看当下投放、近 30 天看月度、累计看规模。
// 注意「累计」只是 visits.days 里还留着的那些天（VISIT_RETENTION_DAYS 天，超期裁掉），
// 所以文案一律写「累计（最多保留 90 天）」，不能说成历史总量。
const TRAFFIC_WINDOW_DAYS = 7;
const TRAFFIC_TOP_N = 8;
function trafficStats() {
  const days = visits.days || {};
  const allKeys = Object.keys(days).sort();
  const addAll = (dst, src) => {
    if (!src || typeof src !== 'object') return;
    Object.keys(src).forEach(k => { dst[k] = (dst[k] || 0) + (src[k] || 0); });
  };
  // UV 并集：把每个日桶/分时桶里「key → {vid:1}」的访客集合并到一起，最后取 size ——
  // 同一访客窗口内来 10 次，次数 +10、人数只 +1
  const unionUv = (dst, src) => {
    if (!src || typeof src !== 'object') return;
    Object.keys(src).forEach(k => {
      const ids = Object.keys(src[k] || {});
      if (!ids.length) return;
      const s = dst[k] || (dst[k] = new Set());
      ids.forEach(v => s.add(v));
    });
  };
  // n > 0 取「最近 n 个自然日内」有数据的天（按日期卡，不是「最后 n 条记录」——
  // 中间断几天的话，后者会把 40 天前的数据当成「近 7 天」）；n = 0 取全部（受保留期限制）
  const cutoff = n => {
    const d = new Date();
    d.setDate(d.getDate() - (n - 1));
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  };
  const aggBy = keys => {
    const refs = {}, devs = {}, land = {}, refUrls = {}, viewPages = {};
    const refsUv = {}, devsUv = {}, landUv = {}, refUrlsUv = {}, viewUv = {};
    const uvSet = new Set();
    let miniPv = 0;
    keys.forEach(k => {
      const d = days[k] || {};
      addAll(refs, d.refs);
      addAll(devs, d.devs);
      addAll(land, d.land);
      addAll(refUrls, d.refUrls);
      addAll(viewPages, d.viewPages);
      unionUv(refsUv, d.refUv);
      unionUv(devsUv, d.devUv);
      unionUv(landUv, d.landUv);
      unionUv(refUrlsUv, d.refUrlUv);
      unionUv(viewUv, d.viewUv);
      Object.keys(d.hUv || {}).forEach(v => uvSet.add(v));
      if (d.mini) {
        miniPv += (d.mini.pv || 0);   // 小程序只进设备分布，没有来路/落地页
        // 小程序的去重人数（deviceId）单独存在 day.mini.devUv，设备列「访问人数」窗口要并进来，
        // 否则近 7 天 / 30 天 / 累计只能显示「—」。
        unionUv(devsUv, d.mini.devUv);
      }
    });
    return { window: 0, keys, refs, devs, land, refUrls, viewPages, miniPv, refsUv, devsUv, landUv, refUrlsUv, viewUv, uvSet };
  };
  const agg = n => aggBy(n > 0 ? allKeys.filter(k => k >= cutoff(n)) : allKeys);
  // 昨天 = 单独一个自然日（cutoff(2) 就是昨天的日期），窗口表里留着它做兜底/对数，页面不再展示
  const yKey = cutoff(2);
  const aYes = aggBy(allKeys.filter(k => k === yKey));
  const a7 = agg(7), a30 = agg(30), aAll = agg(0);
  // 近24小时（2026-11-16）：滚动窗口 = 昨天 hour>当前 的分时桶 + 今天 hour<=当前 的分时桶。
  // 分时桶是本改动才开始记的；一条都没有时退回今天的自然日桶（≈「今日」），别给 0。
  const tKey = dateKey();
  const nowH = new Date().getHours();
  const hourKeysOf = d => Object.keys((d && d.hours) || {}).filter(h => /^\d{1,2}$/.test(h));
  const inH24 = (dk, h) => (dk === tKey ? h <= nowH : h > nowH);
  const a24 = (() => {
    const keys = [yKey, tKey].filter(k => days[k]);
    const refs = {}, devs = {}, land = {}, refUrls = {};
    const refsUv = {}, devsUv = {}, landUv = {}, refUrlsUv = {};
    const uvSet = new Set();
    let miniPv = 0;
    const pick = (b, fromMini) => {
      addAll(refs, b.refs);
      addAll(devs, b.devs);
      addAll(land, b.land);
      addAll(refUrls, b.refUrls);
      unionUv(refsUv, b.refUv);
      unionUv(devsUv, b.devUv);
      unionUv(landUv, b.landUv);
      unionUv(refUrlsUv, b.refUrlUv);
      Object.keys(b.hUv || {}).forEach(v => uvSet.add(v));
      if (fromMini) miniPv += (b.devs && b.devs.mini) || 0;
    };
    let hasHours = false;
    keys.forEach(dk => {
      const d = days[dk] || {};
      hourKeysOf(d).forEach(hh => {
        if (!inH24(dk, parseInt(hh, 10))) return;
        hasHours = true;
        pick(d.hours[hh] || {}, false);
        const mh = d.mini && d.mini.hours && d.mini.hours[hh];
        if (mh) pick(mh, true);
      });
    });
    // 老数据没有分时桶：整桶退回「今天」的自然日聚合（含当日的小时数据进了日桶，不会丢）
    if (!hasHours) {
      const d = days[tKey] || {};
      pick(d, false);
      if (d.mini) {
        miniPv += (d.mini.pv || 0);
        unionUv(devsUv, d.mini.devUv);
      }
    }
    return { window: 'h24', keys, refs, devs, land, refUrls, miniPv, refsUv, devsUv, landUv, refUrlsUv, uvSet };
  })();
  const DEV_KEYS = ['mobile', 'desktop', 'wechat', 'tablet', 'bot', 'unknown'];
  const devsOf = a => {
    const o = {};
    DEV_KEYS.forEach(k => { o[k] = a.devs[k] || 0; });
    o.mini = a.miniPv;
    return o;
  };
  const vOf = a => Object.values(a.refs).reduce((s, n) => s + n, 0);   // 与 refs 同口径的网页访问数
  const topNames = obj => Object.entries(obj)
    .filter(([, v]) => v > 0)
    .sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])))
    .slice(0, TRAFFIC_TOP_N)
    .map(e => e[0]);
  // 榜单名单 = 昨天前 8 ∪ 近 7 天前 8 ∪ 累计前 8，按累计降序：昨天刚起量的、新起量的渠道和曾经的大户都不漏
  const merge = (o7, oAll, oYes) => [...new Set([...(oYes ? topNames(oYes) : []), ...topNames(o7), ...topNames(oAll)])]
    .sort((x, y) => (oAll[y] || 0) - (oAll[x] || 0));
  // 友链域名集合：来源榜给这些域名打标，一眼分出「真友链带来的」和「别处自然来的」
  const friendHosts = new Set(friends.map(f => friendRefKey(f.url)).filter(Boolean));
  // 「直接访问 / 站内跳转」不是来源，从榜位里拿出去单独报数：
  // 否则前 8 名固定被这两格占掉，外部来路一多就看不到友链了
  const extRefs = o => {
    const r = {};
    Object.keys(o).forEach(k => {
      if (k !== TRAFFIC_DIRECT && k !== TRAFFIC_INNER) r[k] = o[k];
    });
    return r;
  };
  const rYes = extRefs(aYes.refs), r7 = extRefs(a7.refs), r30 = extRefs(a30.refs), rAll = extRefs(aAll.refs);
  const uvAt = (m, k) => (m[k] || { size: 0 }).size;   // 窗口内去重人数；老数据没有访客集合时是 0，前端按「—」展示
  const sizeMapOf = m => { const o = {}; Object.keys(m || {}).forEach(k => { o[k] = m[k].size; }); return o; };
  const refs = merge(r7, rAll, rYes).map(name => ({
    name,
    url: refUrlOf(name),                                             // 后台来源榜点名字跳过去用
    count: r7[name] || 0,                                            // 兼容旧前端/回归脚本 = 近 7 天
    c1: rYes[name] || 0,
    c7: r7[name] || 0,
    c30: r30[name] || 0,
    cAll: rAll[name] || 0,
    u1: uvAt(a24.refsUv, name),
    u7: uvAt(a7.refsUv, name),
    u30: uvAt(a30.refsUv, name),
    uAll: uvAt(aAll.refsUv, name),
    friend: friendHosts.has(name)
  }));
  // 来源明细链接：每条具体来路页面挂到所属来源域名（host 与来源榜同名，前端嵌在对应行下展开）。
  // 「(其他链接)」是单日超上限的溢出桶，没有归属域名，url 留空、前端不做成链接。
  // 明细条数远多于域名数，按「累计 ∪ 近24小时」各取前 TRAFFIC_REF_URL_TOP 条，兼顾长期大户和当天热点。
  const uYes = aYes.refUrls || {}, u7 = a7.refUrls || {}, u30 = a30.refUrls || {}, uAll = aAll.refUrls || {};
  // 2026-11-30：名单原来只按累计取前 40 条。当天新帖人数很高、累计还低时进不了明细榜，
  // 后台每个域名再只显示 6 条，近24小时热点就整段看不见（v2ex 域名 33 人、显示的 6 条加起来才 2 人）。
  // 现在取「累计前 40 ∪ 近24小时前 40（人数/次数两种口径各取一次）」的并集，仍按累计排好交给前端。
  const topKeys = (counts, n) => Object.keys(counts || {})
    .filter(k => (counts[k] || 0) > 0)
    .sort((x, y) => counts[y] - counts[x] || String(x).localeCompare(String(y)))
    .slice(0, n);
  const pageKeys = [...new Set([
    ...topKeys(uAll, TRAFFIC_REF_URL_TOP),
    ...topKeys(sizeMapOf(a24.refUrlsUv), TRAFFIC_REF_URL_TOP),
    ...topKeys(a24.refUrls, TRAFFIC_REF_URL_TOP)
  ])].sort((x, y) => (uAll[y] || 0) - (uAll[x] || 0) || String(x).localeCompare(String(y)));
  const refPages = pageKeys.map(k => {
    const isOther = k === TRAFFIC_REF_URL_OTHER;
    return {
      url: isOther ? '' : 'https://' + k,            // 跳回对方那个具体页面
      host: isOther ? '' : normRefHost('https://' + k, new Set()),
      name: k,                                       // host + path，展示时再去协议
      count: u7[k] || 0,
      c1: uYes[k] || 0,
      c7: u7[k] || 0,
      c30: u30[k] || 0,
      cAll: uAll[k] || 0,
      u1: uvAt(a24.refUrlsUv, k),
      u7: uvAt(a7.refUrlsUv, k),
      u30: uvAt(a30.refUrlsUv, k),
      uAll: uvAt(aAll.refUrlsUv, k)
    };
  });
  // 作品详情页的落地量比首页更有意义：直接标上作品名，不然看一屏 /w/xxx 认不出是谁
  const labelOf = p => {
    const m = p.match(/^\/w\/([A-Za-z0-9_-]+)/);
    const w = m && works.find(x => x.id === m[1]);
    return w ? w.title : '';
  };
  const landings = merge(a7.land, aAll.land, aYes.land).map(p => ({
    path: p,
    label: labelOf(p),
    count: a7.land[p] || 0,
    c1: aYes.land[p] || 0,
    c7: a7.land[p] || 0,
    c30: a30.land[p] || 0,
    cAll: aAll.land[p] || 0,
    u1: uvAt(a24.landUv, p),
    u7: uvAt(a7.landUv, p),
    u30: uvAt(a30.landUv, p),
    uAll: uvAt(aAll.landUv, p)
  }));
  // 全量页面浏览（含站内跳转）：落地页口径只看第一屏，这里回答「每个页面被看了多少次」。
  // 2026-12-07 起才逐路径存，之前没有历史数据；老访客窗口空着前端按 0 展示即可。
  const pages = merge(aYes.viewPages, a7.viewPages, aAll.viewPages).map(p => ({
    path: p,
    label: labelOf(p),
    c1: aYes.viewPages[p] || 0,
    c7: a7.viewPages[p] || 0,
    c30: a30.viewPages[p] || 0,
    cAll: aAll.viewPages[p] || 0,
    u1: uvAt(aYes.viewUv, p),
    u7: uvAt(a7.viewUv, p),
    u30: uvAt(a30.viewUv, p),
    uAll: uvAt(aAll.viewUv, p)
  }));
  const winOf = a => ({
    window: a.window,
    days: a.keys.length,
    since: a.keys[0] || '',
    visits: vOf(a),
    uv: a.uvSet.size,                                                // 窗口内去重网页访客（不含小程序/爬虫）
    direct: a.refs[TRAFFIC_DIRECT] || 0,
    directUv: uvAt(a.refsUv, TRAFFIC_DIRECT),
    inner: a.refs[TRAFFIC_INNER] || 0,
    innerUv: uvAt(a.refsUv, TRAFFIC_INNER),
    // 小程序端单独两个数（次数按打开，人数按 deviceId/账号去重），设备列和顶部汇总共用
    miniPv: a.miniPv || 0,
    miniUv: uvAt(a.devsUv, 'mini'),
    devs: devsOf(a),
    devsUv: sizeMapOf(a.devsUv),
    landUv: sizeMapOf(a.landUv),
    refUrlsUv: sizeMapOf(a.refUrlsUv)
  });
  return {
    // 顶层字段保持「近 7 天」口径不变（老前端、tools/test-traffic-dims.js 都读这里）
    window: TRAFFIC_WINDOW_DAYS,
    days: a7.keys.length,
    since: a7.keys[0] || '',
    visits: vOf(a7),
    refs,
    refPages,
    direct: a7.refs[TRAFFIC_DIRECT] || 0,
    inner: a7.refs[TRAFFIC_INNER] || 0,
    devs: devsOf(a7),
    landings,
    pages,
    // 四档口径对照表：h24（近24小时滚动）/ d1（昨天，页面不再展示、留作对数）/ d7 / d30 / all（累计）
    windows: { h24: winOf(a24), d1: winOf(aYes), d7: winOf(a7), d30: winOf(a30), all: winOf(aAll) },
    retentionDays: VISIT_RETENTION_DAYS
  };
}

// ---------- 外宣渠道统计（外宣包链接带 ?fr=<平台key>，落地时前端上报一次） ----------
// 结构：{ 'v2ex': { pv: 12, uv: { 'u:<userId>': 1, 'ip:<ip>': 1 }, works: { '<workId>': 3 }, lastAt: '...' } }
const promoVisits = (() => {
  const raw = readJSON('promo-visits.json', {});
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
})();

let promoVisitSaveTimer = null;
function schedulePromoVisitSave() {
  if (promoVisitSaveTimer) return;
  promoVisitSaveTimer = setTimeout(() => {
    promoVisitSaveTimer = null;
    try { writeJSONAsync('promo-visits.json', promoVisits); } catch (e) { /* 统计失败不影响主流程 */ }
  }, 3000);
}

function trackPromoVisit(req, key, workId) {
  const k = normFrKey(key);   // ?fr=vx 和 ?fr=v2ex 归到同一个渠道
  if (!k) return false;
  recordChannelTouch(req, k);
  const rec = promoVisits[k] || (promoVisits[k] = { pv: 0, uv: {}, works: {}, lastAt: '', regs: 0 });
  if (!rec.uv) rec.uv = {};
  if (!rec.works) rec.works = {};
  if (!rec.regs) rec.regs = 0;
  rec.pv = (rec.pv || 0) + 1;
  const user = currentUser(req);
  rec.uv[user ? 'u:' + user.id : 'ip:' + clientIp(req)] = 1;
  if (workId && works.some(w => w.id === workId)) rec.works[workId] = (rec.works[workId] || 0) + 1;
  rec.lastAt = new Date().toISOString();
  schedulePromoVisitSave();
  return true;
}

// 后台展示：平台名从 promo-guide.js 取，指南没收的渠道用常见中文名兜底，再不行原样显示 key
const FR_NAMES = {
  xhs: '小红书', zhihu: '知乎', bilibili: 'B站', weibo: '微博', douyin: '抖音',
  wechat: '微信', twitter: 'X（推特）', x: 'X（推特）', reddit: 'Reddit',
  wechatmoments: '朋友圈', friend: '熟人转发', share: '站内分享', other: '其他'
};
// 渠道 key：投放链接的 ?fr= 和活动兑换码前缀共用同一套命名。
// 为了短，常用渠道用 2 个字母（VX / GZ …），这里统一归一到标准 key，统计口径才不会散成两套。
const FR_CANON = {
  vx: 'v2ex', v2ex: 'v2ex',
  gz: 'wechat', wx: 'wechat', wechat: 'wechat',
  zh: 'zhihu', zhihu: 'zhihu',
  xh: 'xhs', xhs: 'xhs',
  bl: 'bilibili', bilibili: 'bilibili',
  jk: 'jike', jike: 'jike',
  sp: 'sspai', sspai: 'sspai',
  xm: 'appinn', appinn: 'appinn',
  ph: 'producthunt', producthunt: 'producthunt',
  hn: 'hn', tw: 'twitter', twitter: 'twitter',
  wb: 'weibo', weibo: 'weibo', dy: 'douyin', douyin: 'douyin'
};
// 生成兑换码时用的前缀（反向映射）：标准 key → 2 个小写字母
// 2026-11-30 站长口径：码统一小写；校验仍不区分大小写，历史大写码照旧能兑。
const FR_SHORT = {
  v2ex: 'vx', wechat: 'gz', zhihu: 'zh', xhs: 'xh', bilibili: 'bl', jike: 'jk',
  sspai: 'sp', appinn: 'xm', producthunt: 'ph', hn: 'hn', twitter: 'tw', weibo: 'wb', douyin: 'dy'
};
function normFrKey(s) {
  const k = String(s || '').trim().toLowerCase().slice(0, 24);
  if (!/^[a-z0-9_-]{2,24}$/.test(k)) return '';
  return FR_CANON[k] || k;
}
function frShortOf(key) { return FR_SHORT[key] || String(key || '').slice(0, 2).toLowerCase(); }
// 从兑换码本身认渠道：只有「XX-」开头的批量码才认，DM 是没配渠道的默认前缀
function frOfGiftCode(code) {
  const raw = String(code || '').trim();
  if (!/^[A-Za-z0-9]{2}-/.test(raw)) return '';
  const p = raw.slice(0, 2).toLowerCase();
  if (p === 'dm') return '';
  return FR_CANON[p] || (/^[a-z0-9]{2}$/.test(p) ? p : '');
}
function frNameOf(key) {
  const k = String(key || '');
  const p = PLATFORMS.find(x => x.key === k);
  return p ? String(p.name).split(' · ')[0] : (FR_NAMES[k] || k);
}
// 记「这台机器是从哪个渠道来的」。不带作者归属也认 —— 自己投放的链接通常只有 ?fr=v2ex 而没有 ref。
// 只记 7 天内的首触，注册时落成用户身上的 acqFr。
function recordChannelTouch(req, key) {
  const k = normFrKey(key);
  if (!k) return '';
  const ip = ipRecOf(ipKeyOf(req));
  const now = Date.now();
  if (!ip.attrCh || now - ip.attrCh.at > SHARE_ATTR_DAYS * 86400e3) {
    ip.attrCh = { key: k, at: now };
    saveShareSoon();
  }
  return k;
}

function promoStatsForAdmin() {
  // 用户身上记的首触渠道（acqFr）：链接带来的、兑换码带来的都算，口径一致
  const fromCount = {};
  users.forEach(u => { if (u.acqFr) fromCount[u.acqFr] = (fromCount[u.acqFr] || 0) + 1; });
  return Object.entries(promoVisits).map(([key, r]) => ({
    key,
    name: frNameOf(key),
    pv: r.pv || 0,
    uv: Object.keys(r.uv || {}).length,
    regs: r.regs || 0,
    redeems: r.redeems || 0,          // 从这个渠道的兑换码领取的人数（含未走链接的老用户）
    fromUsers: fromCount[key] || 0,   // 首触渠道被记为它、且从没换过渠道的用户数
    works: Object.keys(r.works || {}).length,
    lastAt: r.lastAt || ''
  })).sort((a, b) => b.pv - a.pv);
}

// ---------- 作品维度访问统计（每个作品的 PV / UV） ----------
// 结构：{ '<workId>': { pv: 12, uv: { 'u:<userId>': 1, 'ip:<ip>': 1 }, days: { '2026-10-31': { pv: 3, uv: {...} } } } }
const workVisits = (() => {
  const raw = readJSON('work-visits.json', {});
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
})();

let workVisitSaveTimer = null;
function scheduleWorkVisitSave() {
  if (workVisitSaveTimer) return;
  workVisitSaveTimer = setTimeout(() => {
    workVisitSaveTimer = null;
    try { writeJSONAsync('work-visits.json', workVisits); } catch (e) { /* 统计失败不影响主流程 */ }
  }, 15000);   // 2026-12-24：3s → 15s（同上，降低整份重写频率）
}

// 浏览数是跟着访问一起涨的，同样节流落盘（每次打开都同步写 works.json 太重）
let worksSaveTimer = null;
function scheduleWorksSave() {
  if (worksSaveTimer) return;
  worksSaveTimer = setTimeout(() => {
    worksSaveTimer = null;
    try { saveWorks(); } catch (e) { /* 同上 */ }
  }, 3000);
}

// ---------- 反刷闸门 ----------
// 统计不是账本，但被刷高了会误导作者、也会污染榜单排序，所以在埋点入口就把闸立住
const WORK_PV_PER_IP_HOUR = 30;              // 同一 IP 对同一作品，每小时最多计 30 次 PV
const WORK_PV_PER_IP_DAY = 100;              // 同一 IP 对同一作品，每天最多计 100 次 PV
const WORK_UV_DEVICES_PER_IP = 50;           // 同一 IP 对同一作品，每天最多计 50 个「设备访客」UV
// 2026-12-03：移除「同 IP 每天 3 个登录账号」「注册不满 24 小时的新号每作品每天 10 个」两条 UV 闸。
// 原因：登录账号比匿名 vid 更可信却卡得更严，小程序早因 NAT 误伤豁免、网页端一直没跟上；
// 新号闸还按请求次数扣配额，一个号反复打开就能吃光当天名额。设备闸与 PV 限频保留，
// 真出现刷量作品按作品单独看，不再全局一刀切。

// 设备访客的 IP 配额：{ '<workId>|<日期>': Map<ipHash, Set<vid>> }
// 为什么单独设限：vid 是浏览器里的一个随机串，换一个就是一个新「访客」。PV 频次闸（100 次/天）
// 已经把单 IP 的刷量压在 100 次以内，但 100 次能刷出 100 个 UV = 200 分，仍比一次真实点赞（5 分）划算。
// 50 个的上限能覆盖绝大多数共享出口（公司 / 校园 / 家庭一个出口一天内看同一作品的人数），
// 同时把单个出口靠换 vid 刷分的收益压在 100 分以内。超限的只计 PV，不再计 UV。
const uvIpDevices = new Map();
function uvDeviceAllowed(workId, ipHash, vidVal) {
  const dk = dateKey();
  if (uvIpDevices.size > 5000) {
    for (const k of uvIpDevices.keys()) if (!k.endsWith('|' + dk)) uvIpDevices.delete(k);
  }
  const key = workId + '|' + dk;
  let m = uvIpDevices.get(key);
  if (!m) { m = new Map(); uvIpDevices.set(key, m); }
  let set = m.get(ipHash);
  if (!set) { set = new Set(); m.set(ipHash, set); }
  if (set.has(vidVal)) return true;                        // 同一台设备重复浏览不占配额
  if (set.size >= WORK_UV_DEVICES_PER_IP) return false;    // 这个出口当天已经计够 50 台设备
  set.add(vidVal);
  return true;
}

function trackWorkVisit(req, workId, opts) {
  const o = opts || {};
  const mini = o.platform === 'mini';
  const w = workId && works.find(x => x.id === workId);
  if (!w) return;
  const user = currentUser(req);
  // 作者打开自己的作品不计数：预览几次就能给自己刷出 PV / UV，作者会误判有人在看
  if (user && w.userId && w.userId === user.id) return;
  // 真实浏览器都带 UA；脚本直连（curl / python requests）默认没有，直接丢
  // 小程序 wx.request 的 UA 带 MicroMessenger，正常通过
  const ua = String(req.headers['user-agent'] || '');
  if (!/Mozilla|Chrome|Safari|Firefox|Edg|MicroMessenger/i.test(ua)) return;
  // 2026-12-13：跟站点 PV 走同一道 bot 闸。爬虫 UA 大多带 Mozilla/Chrome，
  // 光靠上面的「UA 形态」挡不住；作品浏览数和作品 UV 是作者看板口径，不能混机器流量。
  // deviceOf 先认 MicroMessenger，小程序照常不误伤。
  if (deviceOf(req, false) === 'bot') return;
  const ipHash = ipKeyOf(req);
  // 小程序按 deviceId 限频（NAT 后同一 IP 可能是几百人，按 IP 限会把正常访问也挡掉）
  const rateKey = mini && o.deviceId ? 'd:' + o.deviceId : ipHash;
  // 单 IP（小程序为单设备）单作品的 PV 频次上限：挡住一台机器循环刷新
  if (!rateLimit('wv:' + workId + ':' + rateKey, WORK_PV_PER_IP_HOUR, 3600000)) return;
  if (!rateLimit('wvd:' + workId + ':' + rateKey, WORK_PV_PER_IP_DAY, 86400000)) return;

  // 浏览数（卡片/详情/SEO 都读这个）只从这条门里涨：
  // 经过作者过滤、UA 校验和频次限制的有效访问才 +1，不再跟着接口调用涨，
  // 所以「浏览数」和「访问次数」是同一个口径，不会出现两个对不上的数字。
  w.views = (w.views || 0) + 1;
  scheduleWorksSave();

  const rec = workVisits[workId] || (workVisits[workId] = { pv: 0, uv: {}, uvDays: {}, days: {} });
  if (!rec.uv) rec.uv = {};
  if (!rec.uvDays) rec.uvDays = {};   // 每个访客来过多少个自然日（2026-11-16 起记账；2026-12-17 起回访加分改按次数算，不再用于计分）
  if (!rec.days) rec.days = {};
  rec.pv = (rec.pv || 0) + 1;

  // UV：一人一票。三套键语义统一成「一个人」——
  //   登录 → 账号 u:<id>（换端不变，最准）
  //   小程序未登录 → 设备 d:<deviceId>
  //   网页 / H5 / App webview 未登录 → 本机标识 v:<vid>（前端 dm_vid，广告计费也用它）
  // 以前网页端按出口 IP 认人：运营商 CGNAT 后面一个小区共用一个出口，几百人并成 1 个访客，
  // 网页端和 App 里的 UV 被严重低估、和「一起统计」的小程序对不上。换成本机标识后三端同尺。
  // 取不到本机标识（老浏览器 / 隐私模式写不进存储）才退回 IP 兜底，不至于漏计。
  // 2026-12-03：登录账号不再受同 IP 账号数、注册年龄限制，跟小程序一样不按 IP 卡人。
  let uvKey = '';
  let countUv = true;
  if (user) {
    uvKey = 'u:' + user.id;
  } else if (mini && o.deviceId) {
    uvKey = 'd:' + o.deviceId;
  } else if (o.vid) {
    uvKey = 'v:' + o.vid;
    if (!uvDeviceAllowed(workId, ipHash, o.vid)) countUv = false;            // 同一出口当天设备数超限，只计 PV
  } else {
    uvKey = 'ip:' + clientIp(req);
  }

  const dk = dateKey();
  const day = rec.days[dk] || (rec.days[dk] = { pv: 0, uv: {} });
  if (!day.uv) day.uv = {};
  day.pv = (day.pv || 0) + 1;
  if (countUv) {
    // 2026-11-16 起 uv 从「来过没」的标记（1）改成累计打开次数（含第一次）：
    // 回访加分要按人计次（每人最多 10 次），老数据里的 1 当作「来过 1 次」沿用。
    rec.uv[uvKey] = (rec.uv[uvKey] || 0) + 1;
    if (!day.uv[uvKey]) rec.uvDays[uvKey] = (rec.uvDays[uvKey] || 0) + 1;   // 该访客今天头一回来：记账用（2026-12-17 起回访加分按次数算，此账不再计分）
    day.uv[uvKey] = (day.uv[uvKey] || 0) + 1;
  }
  // 2026-12-12：给每个访客记「最后一次点开这件作品的时刻」。随便逛逛的「看过」标记要能分辨
  // 「清空标记之后又来看过」——只按天记（days）同一天里清完再点开就分不出来。
  // 按作品存、和 uv 同构，体积只跟 uv 一样涨；老数据没有这个字段，判定时退回日期明细。
  if (!rec.uvAt) rec.uvAt = {};
  rec.uvAt[uvKey] = Date.now();
  // 每个作品只保留最近 N 天明细（比站点级 visits 留得久，供作者看近半年趋势）
  const keys = Object.keys(rec.days).sort();
  while (keys.length > WORK_VISIT_RETENTION_DAYS) delete rec.days[keys.shift()];
  // 行为流水：谁在什么时候点开了哪件作品、从哪一块点进来的。
  // 人键就是上面算出来的 uvKey；IP 兜底的 'ip:xxx' 会被 behaviorLog 的格式校验挡掉（认不出人就不记）。
  behaviorLog(uvKey, 'view', { w: workId, f: behaviorSource(o.path) });
  // 别处点开的详情也算「逛过」（2026-11-20 站长拍板）：发现/最新/最热/榜单/搜索/作者页
  // 只要点进了详情，就把这件作品写进这个人的已看名单，随便逛逛取卡时一并排除。
  // 人键与 behavior 同源；ip: 兜底那种认不出人的，markWanderSeen 内部会跳过。
  markWanderSeen(uvKey, workId);
  // 口味画像：同一次有效详情点击，顺手学这个人的兴趣。作者本人早在函数开头 return，进不来。
  // 2026-12-11 站长定「攒够分才算喜欢」：搜索来源点开详情也照常记录（+1/+0.4/+0.3），
  // 单次攒不过猜你喜欢的过线分（HERO_LIKE_MIN），所以搜一次点一下不会立刻霸屏；
  // 同类反复点、或点开又收藏/点赞才过线。过线闸在 heroRecTaste，这里只管累加。
  recordTaste(uvKey, w);
  scheduleWorkVisitSave();
}

function workVisitStats(workId) {
  const rec = workVisits[workId];
  if (!rec) return { pv: 0, uv: 0, pvToday: 0, uvToday: 0 };
  const today = (rec.days && rec.days[dateKey()]) || { pv: 0, uv: {} };
  return {
    pv: rec.pv || 0,
    uv: Object.keys(rec.uv || {}).length,
    pvToday: today.pv || 0,
    uvToday: Object.keys(today.uv || {}).length
  };
}

// 榜单用：作品在周期内的 PV / UV（days=36500 表示全部）。
// 2026-12-17 站长定：回访加分改按「回访次数」算，不再按天数——
//   revisitCap = Σ 每人 min(再来的次数, VIEW_REVISIT_PER_PERSON)，再来的次数 = 打开次数 - 1。
// 第 1 次打开由「访客×1」计分，第 2 次起才算回访；同一人最多计 10 次回访。
// 周期口径从 days 明细逐日累出来；累计口径（36500）读 rec.uv 的按人次数。
// 老数据里 uv 值是「1」（来过没的标记），减 1 后为 0，只少不多。
const VIEW_REVISIT_PER_PERSON = 10;
function capRevisits(map, cap) {
  let s = 0;
  for (const k in map) s += Math.min(Math.max(0, (map[k] || 1) - 1), cap);
  return s;
}
function workPvUv(workId, days) {
  const rec = workVisits[workId];
  if (!rec) return { pv: 0, uv: 0, revisitCap: 0 };
  if (days >= 36500) {
    return {
      pv: rec.pv || 0,
      uv: Object.keys(rec.uv || {}).length,
      revisitCap: capRevisits(rec.uv || {}, VIEW_REVISIT_PER_PERSON)
    };
  }
  const from = dateKey(new Date(Date.now() - days * 86400000));
  let pv = 0; const cnt = {};
  Object.entries(rec.days || {}).forEach(([k, d]) => {
    if (k < from) return;
    pv += d.pv || 0;
    Object.entries(d.uv || {}).forEach(([k2, v]) => {
      cnt[k2] = (cnt[k2] || 0) + (v || 1);
    });
  });
  return { pv, uv: Object.keys(cnt).length, revisitCap: capRevisits(cnt, VIEW_REVISIT_PER_PERSON) };
}

// 卡片「本周趋势」（2026-11-26）：近 7 天与上一个 7 天的访客人数，都按人去重。
// 累计浏览只说明过去，趋势才回答「现在值不值得点开」；口径与 workPvUv 的 uv 一致
// （登录按账号、未登录按本机标志、小程序按设备），所以和榜单里的「访问人数」对得上。
// 只给卡片数据行用：两周都 0 的新作品由前端回落累计浏览，不在这里造数。
function weekTrendOf(workId) {
  const rec = workVisits[workId];
  if (!rec || !rec.days) return { cur: 0, prev: 0 };
  const fromCur = dateKey(new Date(Date.now() - 6 * 86400000));   // 含今天，共 7 天
  const fromPrev = dateKey(new Date(Date.now() - 13 * 86400000));
  const cur = new Set(), prev = new Set();
  Object.entries(rec.days).forEach(([k, d]) => {
    if (k < fromPrev) return;
    const set = k >= fromCur ? cur : prev;
    for (const vk in (d.uv || {})) set.add(vk);
  });
  return { cur: cur.size, prev: prev.size };
}

// ---------- 行为流水（谁 · 什么时候 · 做了什么） ----------
// 和上面几张表的区别：search-log 只回答「哪个词热」，work-visits 只回答「哪件作品火」，
// 两张表都对不上「人」。这份按人记流水，回答的是「这个人爱看什么 / 搜了什么没点开 / 从哪进来的」。
// 一行一条 JSON，追加写（不复写全量，避免和 writeJSON 抢文件），按月切：
//   data/behavior/2026-11.jsonl
// 人键沿用 PV/UV 那一套，不新造一套口径：
//   u:<userId>  登录账号
//   v:<dm_vid>  网页 / H5 / App webview 未登录的本机标识
//   d:<deviceId> 小程序未登录设备
// 不存明文 IP、不存 UA 原文、不存 Referer 原文（来源只存归一化后的桶名）。
// 用户侧的清空入口走 POST /api/behavior/clear。
const BEHAVIOR_RETENTION_DAYS = Math.max(7, Number(process.env.BEHAVIOR_RETENTION_DAYS) || 180);
const BEHAVIOR_MONTH_MAX_BYTES = 40 * 1024 * 1024;   // 单月文件上限，超了当月停写（异常刷量兜底）
const BEHAVIOR_FIELD_MAX = 40;                        // 单字段长度上限
const BEHAVIOR_PERSON_RE = /^[uvd]:[A-Za-z0-9_-]{3,64}$/;

// 行为类型只有三种，加新的先想清楚看板怎么用：
//   search = 执行了一次站内搜索（带 q 与结果条数 n，n=0 就是「搜了没东西」）
//   view   = 点开了一件作品的详情（带 w 与来源 f）
//   click  = 在「随便逛逛」模块里点了卡片（带 w，与曝光分母同口径）
const BEHAVIOR_ACTIONS = { search: 1, view: 1, click: 1 };
const BEHAVIOR_SRC_LABEL = {
  home: '首页最新', search: '搜索结果', rank: '榜单页', bar: '造梦酒馆',
  author: '作者主页', discover: '随便逛逛', detail: '详情直链', chronicle: '大事记',
  invite: '邀请页', mini: '小程序页', other: '其他 / 未知'
};

function behaviorMonthKey(t) {
  return dateKey(new Date(Number(t) || Date.now())).slice(0, 7);
}
function behaviorDirPath() {
  const d = path.join(DATA_DIR, 'behavior');
  try { fs.mkdirSync(d, { recursive: true }); } catch { /* 建不出来就静默降级 */ }
  return d;
}
function behaviorFileOf(monthKey) { return path.join(behaviorDirPath(), monthKey + '.jsonl'); }

// 当月文件当前大小（缓存住，省掉每条一次 statSync）
const behaviorSizeCache = new Map();
// 看板缓存：后台来回切 tab 不必每次重扫文件；写新流水时整体失效
let behaviorStatsCache = new Map();
// 作者看板的「浏览来源」也读同一份流水，但按各人的作品集合分组，不能复用全站那份结果。
// 只留短时缓存，避免每次打开数据板都重扫几个月的 jsonl；写入时和全站缓存一起失效。2026-12-07
let authorSourceCache = new Map();

// 写一条。认不出人（IP 兜底的人键、空键）就不写——宁缺不错。
// 任何异常都吞掉：统计不能反过来影响浏览。
function behaviorLog(personKey, action, extra) {
  const p = String(personKey || '');
  if (!BEHAVIOR_PERSON_RE.test(p)) return false;
  const a = String(action || '');
  if (!BEHAVIOR_ACTIONS[a]) return false;
  const x = extra || {};
  const rec = { t: Date.now(), p, a };
  if (x.w) rec.w = String(x.w).slice(0, BEHAVIOR_FIELD_MAX);
  // 找找整句要能完整展示给作者看（2026-12-16）：字面搜索词沿用 30 字截断（热词榜口径），
  // f='find' 的整句放宽到 100 字，和 find-log 里存的原文一致。配对按人+时间+顺序，不看 q 长短。
  if (x.q) rec.q = (a === 'search' && x.f === 'find')
    ? String(x.q).replace(/\s+/g, ' ').trim().slice(0, 100) : normSearchQ(x.q);
  if (typeof x.n === 'number' && x.n >= 0) rec.n = x.n;
  if (x.f) rec.f = String(x.f).slice(0, 16);
  try {
    const mk = behaviorMonthKey(rec.t);
    const size = behaviorSizeCache.has(mk) ? behaviorSizeCache.get(mk) : (() => {
      try { return fs.statSync(behaviorFileOf(mk)).size; } catch { return 0; }
    })();
    if (size > BEHAVIOR_MONTH_MAX_BYTES) return false;
    const line = JSON.stringify(rec) + '\n';
    fs.appendFileSync(behaviorFileOf(mk), line);
    behaviorSizeCache.set(mk, size + Buffer.byteLength(line));
    behaviorStatsCache.clear();
    authorSourceCache.clear();
    return true;
  } catch { return false; }
}

// 来源归一化：前端把打开详情时的 location.pathname + search 原样带上来，
// 这里只留桶名——看板要的是「从哪一块点进来的」，不是每个具体 URL。
function behaviorSource(raw) {
  const s = String(raw || '');
  if (!s) return '';
  if (/[?&]q=/.test(s)) return 'search';
  if (s === '/' || s.startsWith('/?') || s === '') return 'home';
  if (s.startsWith('/rank')) return 'rank';
  if (s.startsWith('/bar')) return 'bar';
  if (s.startsWith('/u/')) return 'author';
  if (s.startsWith('/w/')) return 'detail';
  if (s.startsWith('/chronicle')) return 'chronicle';
  if (s.startsWith('/invite')) return 'invite';
  if (s.startsWith('/mini')) return 'mini';
  return 'other';
}

// 从 fromMs 到 toMs 覆盖到的月份（含头含尾），月份键 'YYYY-MM' 可直接字符串比较
function behaviorMonthsBetween(fromMs, toMs) {
  const out = [];
  let [y, m] = behaviorMonthKey(fromMs).split('-').map(Number);
  const end = behaviorMonthKey(toMs);
  for (let i = 0; i < 36; i++) {
    const k = y + '-' + String(m).padStart(2, '0');
    out.push(k);
    if (k >= end) break;
    m += 1;
    if (m > 12) { m = 1; y += 1; }
  }
  return out;
}

function behaviorRead(days) {
  const to = Date.now();
  const from = to - Math.max(1, days) * 86400000;
  const out = [];
  for (const mk of behaviorMonthsBetween(from, to)) {
    let raw = '';
    try { raw = fs.readFileSync(behaviorFileOf(mk), 'utf-8'); } catch { continue; }
    for (const line of raw.split('\n')) {
      if (!line) continue;
      let e = null;
      try { e = JSON.parse(line); } catch { continue; }
      if (!e || !e.p || !e.a || !(Number(e.t) >= from)) continue;
      out.push(e);
    }
  }
  return out;
}

// 协同过滤共现表（2026-11-27）：「看过这件的人也看了什么」，给 relatedWorksOf 混排用。
// 数据源就是 behaviorLog 的 view 流水（人键 u:/v:/d:），不用新埋点；扫近 60 天，
// 同一个键对同一件作品去重（一个人反复开详情只算一次），再按「人」聚合作品对。
// 单人看过太多件（>40）大概率是脚本在扫站而不是真在逛，整人跳过，别把推荐带歪。
// 缓存 30 分钟重建一次、请求只读内存表，绝不在详情请求里现扫文件（流水可能几十 MB）。
// 任何异常都吞掉：推荐是锦上添花，建不出来就沿用旧表 / null（相关位退回纯关键词打分）。
let relatedCfCache = null;
let relatedCfBuilding = false;
function rebuildRelatedCf() {
  if (relatedCfBuilding) return;
  relatedCfBuilding = true;
  try {
    const perPerson = new Map();
    for (const e of behaviorRead(60)) {
      if (e.a !== 'view' || !e.w) continue;
      let s = perPerson.get(e.p);
      if (!s) { s = new Set(); perPerson.set(e.p, s); }
      s.add(e.w);
    }
    const co = new Map();
    for (const s of perPerson.values()) {
      if (s.size < 2 || s.size > 40) continue;
      const arr = Array.from(s);
      for (let i = 0; i < arr.length; i++) {
        let m = co.get(arr[i]);
        if (!m) { m = new Map(); co.set(arr[i], m); }
        for (let j = 0; j < arr.length; j++) {
          if (j === i) continue;
          m.set(arr[j], (m.get(arr[j]) || 0) + 1);
        }
      }
    }
    relatedCfCache = co;
  } catch { /* 保留旧表 */ }
  relatedCfBuilding = false;
}
// 启动后 15 秒再建第一份，别抢启动时的活；之后每 30 分钟刷新一次拿新行为
setTimeout(rebuildRelatedCf, 15 * 1000).unref();
setInterval(rebuildRelatedCf, 30 * 60 * 1000).unref();

// 过期月份整个文件删掉（按月切就是为了能整块扔）
function pruneBehavior() {
  const keepFrom = behaviorMonthKey(Date.now() - BEHAVIOR_RETENTION_DAYS * 86400000);
  let files = [];
  try { files = fs.readdirSync(behaviorDirPath()); } catch { return 0; }
  let n = 0;
  for (const f of files) {
    const m = /^(\d{4}-\d{2})\.jsonl$/.exec(f);
    if (!m || m[1] >= keepFrom) continue;
    try { fs.unlinkSync(path.join(behaviorDirPath(), f)); behaviorSizeCache.delete(m[1]); n++; } catch { /* 删不掉下次再删 */ }
  }
  return n;
}

function behaviorPersonName(p) {
  const key = String(p || '');
  if (key.startsWith('u:')) {
    const u = users.find(x => x.id === key.slice(2));
    return (u && (u.nickname || u.username)) ? '@' + (u.nickname || u.username) : '账号 ' + key.slice(2, 8);
  }
  if (key.startsWith('d:')) return '小程序 ' + key.slice(2, 6);
  return '访客 ' + key.slice(2, 6);
}

// 看板缓存：后台来回切 tab 不必每次重扫文件；写新流水时整体失效
function behaviorStats(days) {
  days = Math.max(1, Math.min(BEHAVIOR_RETENTION_DAYS, parseInt(days, 10) || 7));
  if (behaviorStatsCache.has(days)) return behaviorStatsCache.get(days);
  pruneBehavior();
  const evts = behaviorRead(days);

  const peopleMap = new Map(), worksMap = new Map(), srcMap = new Map(), dayMap = new Map();
  const searchMap = new Map(), byPerson = new Map();
  let searches = 0, zeroSearches = 0, views = 0, clicks = 0;

  for (const e of evts) {
    const dk = dateKey(new Date(Number(e.t)));
    const day = dayMap.get(dk) || { d: dk, events: 0, searches: 0, views: 0, people: new Set() };
    day.events += 1;
    day.people.add(e.p);
    dayMap.set(dk, day);

    const per = peopleMap.get(e.p) || { p: e.p, events: 0, searches: 0, views: 0, clicks: 0, lastAt: 0, words: new Map() };
    per.events += 1;
    per.lastAt = Math.max(per.lastAt, Number(e.t) || 0);
    peopleMap.set(e.p, per);

    const seq = byPerson.get(e.p);
    if (seq) seq.push(e); else byPerson.set(e.p, [e]);

    if (e.a === 'search') {
      searches += 1; day.searches += 1; per.searches += 1;
      if (Number(e.n) === 0) zeroSearches += 1;
      const k = String(e.q || '').toLowerCase();
      if (k) {
        const s = searchMap.get(k) || { q: e.q, n: 0, zero: 0, clicked: new Set(), people: new Set() };
        s.n += 1;
        s.people.add(e.p);
        if (Number(e.n) === 0) s.zero += 1;
        searchMap.set(k, s);
        per.words.set(e.q, (per.words.get(e.q) || 0) + 1);
      }
    } else if (e.a === 'view') {
      views += 1; day.views += 1; per.views += 1;
      if (e.w) {
        const w = worksMap.get(e.w) || { id: e.w, views: 0, people: new Set() };
        w.views += 1;
        w.people.add(e.p);
        worksMap.set(e.w, w);
      }
      if (e.f) srcMap.set(e.f, (srcMap.get(e.f) || 0) + 1);
    } else if (e.a === 'click') {
      clicks += 1; per.clicks += 1;
    }
  }

  // 搜索 → 点击：同一个人、30 分钟内、下一次搜索之前、且来源是搜索结果页的 view 才算。
  // 三个限定都必要：不卡 f 会把「搜完又去首页点了一篇」算成搜索结果；
  // 不排除 n=0 的词，会让「搜了个没结果的词」凭空拿到 100% 转化。
  // 站内没有会话埋点，这仍只是近似归因，看板标题里写明口径，别当精确漏斗用。
  for (const seq of byPerson.values()) {
    const arr = seq.slice().sort((a, b) => (Number(a.t) || 0) - (Number(b.t) || 0));
    for (let i = 0; i < arr.length; i++) {
      const e = arr[i];
      if (e.a !== 'search' || !e.q || !(Number(e.n) > 0)) continue;
      const s = searchMap.get(String(e.q).toLowerCase());
      if (!s) continue;
      for (let j = i + 1; j < arr.length; j++) {
        const x = arr[j];
        if (x.a === 'search') break;
        if ((Number(x.t) || 0) - (Number(e.t) || 0) > 30 * 60000) break;
        if (x.a === 'view' && x.w && x.f === 'search') s.clicked.add(x.w);
      }
    }
  }

  const searchRows = [...searchMap.values()]
    .map(r => ({ q: r.q, n: r.n, zero: r.zero, clicked: r.clicked.size, ctr: r.n ? Math.round(r.clicked.size / r.n * 100) : 0, people: r.people.size }))
    .sort((a, b) => b.n - a.n)
    .slice(0, 40);

  const workRows = [...worksMap.values()]
    .sort((a, b) => b.views - a.views)
    .slice(0, 20)
    .map(r => {
      const w = works.find(x => x && x.id === r.id);
      return { id: r.id, title: (w && w.title) || r.id, views: r.views, people: r.people.size, online: !!(w && isVisible(w)) };
    });

  const peopleRows = [...peopleMap.values()]
    .sort((a, b) => b.events - a.events || b.lastAt - a.lastAt)
    .slice(0, 30)
    .map(r => ({
      p: r.p, name: behaviorPersonName(r.p), events: r.events, searches: r.searches,
      views: r.views, clicks: r.clicks, lastAt: r.lastAt,
      words: [...r.words.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(x => x[0])
    }));

  const daily = [...dayMap.values()]
    .sort((a, b) => (a.d < b.d ? -1 : 1))
    .map(r => ({ d: r.d, events: r.events, searches: r.searches, views: r.views, people: r.people.size }));

  const out = {
    days,
    from: dateKey(new Date(Date.now() - days * 86400000)),
    to: dateKey(),
    retentionDays: BEHAVIOR_RETENTION_DAYS,
    counts: { events: evts.length, people: peopleMap.size, searches, zeroSearches, views, clicks },
    daily,
    searches: searchRows,
    works: workRows,
    people: peopleRows,
    sources: [...srcMap.entries()].sort((a, b) => b[1] - a[1])
      .map(([k, n]) => ({ f: k, label: BEHAVIOR_SRC_LABEL[k] || k, n }))
  };
  behaviorStatsCache.set(days, out);
  return out;
}

// 作者看板的「浏览来源」：和后台 sources 同一份流水、同一套桶名（BEHAVIOR_SRC_LABEL），
// 区别是先按本人作品 ID 筛一遍——作者要看「我的作品从哪几块被点开」，不是全站分布。
// 固定近 7 天，不跟趋势图的 7/30/180 切换：这块讲的是最近一周的来路，跟趋势图混一个窗口会看串。2026-12-07
function authorSourceStats(workIds, days = 7) {
  const ids = [...new Set((workIds || []).filter(Boolean))].sort();
  const key = ids.join(',') + '|' + days;
  const hit = authorSourceCache.get(key);
  if (hit && Date.now() - hit.at < 60 * 1000) return hit.val;
  const own = new Set(ids);
  const src = new Map();
  let views = 0;
  if (own.size) {
    for (const e of behaviorRead(days)) {
      if (e.a !== 'view' || !own.has(e.w)) continue;
      views++;
      const f = String(e.f || 'other');
      src.set(f, (src.get(f) || 0) + 1);
    }
  }
  const val = {
    views,
    sources: [...src.entries()].sort((a, b) => b[1] - a[1])
      .map(([f, n]) => ({ f, label: BEHAVIOR_SRC_LABEL[f] || '其他 / 未知', n, pct: views ? Math.round(n / views * 100) : 0 }))
  };
  // 缓存上限：作者数有上限，但换窗口/作品集仍可能攒出不少键，简单清一次即可
  if (authorSourceCache.size > 500) authorSourceCache.clear();
  authorSourceCache.set(key, { at: Date.now(), val });
  return val;
}

// 作者看板的「搜索词带来浏览」：别人搜了什么词，随后点开了作者的哪件作品（2026-12-14 站长要）。
// 口径和后台行为流水的「搜索→点开」完全一致（behaviorStats 里那段）：同一个人、30 分钟内、
// 下一次搜索之前、且来源是搜索结果(f=search)的 view 才算；再按本人作品集合过滤，只留作者自己的。
// 为什么不能直接数 view 的 q：view 流水只在搜索那一条记 q，点开那条只记 w+f；必须按人把
// 「一次搜索 + 紧随的点开」串起来才知道这个词带来了哪件作品的点击。固定近 7 天，跟来源块同窗，
// 不跟趋势图 7/30/180 切；复用 authorSourceCache 的失效节奏，写入流水时一起失效。
function authorSearchWordStats(workIds, days = 7) {
  const ids = [...new Set((workIds || []).filter(Boolean))].sort();
  const key = 'sw:' + ids.join(',') + '|' + days;
  const hit = authorSourceCache.get(key);
  if (hit && Date.now() - hit.at < 60 * 1000) return hit.val;
  const own = new Set(ids);
  const byPerson = new Map();
  if (own.size) {
    for (const e of behaviorRead(days)) {
      let arr = byPerson.get(e.p);
      if (!arr) { arr = []; byPerson.set(e.p, arr); }
      arr.push(e);
    }
  }
  // word -> { q, clicks, people:Set, works:Map<id,n>, find:bool }
  const words = new Map();
  for (const arr of byPerson.values()) {
    arr.sort((a, b) => (Number(a.t) || 0) - (Number(b.t) || 0));
    for (let i = 0; i < arr.length; i++) {
      const e = arr[i];
      if (e.a !== 'search' || !e.q || !(Number(e.n) > 0)) continue;
      const q = String(e.q).toLowerCase();
      let rec = words.get(q);
      // f='find' 是找找整句带来的搜索（logFind 里补记的），前端据此挂「找找」小标。
      // 同一个 q 既被字面搜过又被找找问过时，两边都算，标成 find 让作者看得出来源（2026-12-16）。
      if (!rec) { rec = { q, clicks: 0, people: new Set(), works: new Map(), find: false }; words.set(q, rec); }
      if (e.f === 'find') rec.find = true;

      for (let j = i + 1; j < arr.length; j++) {
        const x = arr[j];
        if (x.a === 'search') break;
        if ((Number(x.t) || 0) - (Number(e.t) || 0) > 30 * 60000) break;
        if (x.a === 'view' && x.w && x.f === 'search' && own.has(x.w)) {
          rec.clicks += 1;
          rec.people.add(e.p);
          rec.works.set(x.w, (rec.works.get(x.w) || 0) + 1);
        }
      }
    }
  }
  const rows = [...words.values()]
    .filter(r => r.clicks > 0)
    .map(r => ({
      q: r.q, clicks: r.clicks, people: r.people.size, via: r.find ? 'find' : 'search',
      works: [...r.works.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5)
        .map(([id, n]) => ({ id, title: (works.find(w => w && w.id === id) || {}).title || id, n }))
    }))
    .sort((a, b) => b.clicks - a.clicks || b.people - a.people)
    .slice(0, 20);
  const val = { days, words: rows, totalClicks: rows.reduce((s, r) => s + r.clicks, 0) };
  if (authorSourceCache.size > 500) authorSourceCache.clear();
  authorSourceCache.set(key, { at: Date.now(), val });
  return val;
}

// 清空某个人的全部流水（用户自己的「清空浏览记录」）。
// 流水是按行追加的，只能整文件重写一遍——量小（几千行），当场做完最省心。
function behaviorClear(personKey) {
  const p = String(personKey || '');
  if (!BEHAVIOR_PERSON_RE.test(p)) return { removed: 0 };
  let files = [];
  try { files = fs.readdirSync(behaviorDirPath()).filter(f => /^\d{4}-\d{2}\.jsonl$/.test(f)); } catch { return { removed: 0 }; }
  let removed = 0;
  for (const f of files) {
    const full = path.join(behaviorDirPath(), f);
    let raw = '';
    try { raw = fs.readFileSync(full, 'utf-8'); } catch { continue; }
    const keep = [];
    let hit = 0;
    for (const line of raw.split('\n')) {
      if (!line) continue;
      let e = null;
      try { e = JSON.parse(line); } catch { keep.push(line); continue; }
      if (e && e.p === p) { hit += 1; continue; }
      keep.push(line);
    }
    if (!hit) continue;
    removed += hit;
    try { fs.writeFileSync(full, keep.length ? keep.join('\n') + '\n' : ''); } catch { /* 写不进去就下次再清 */ }
  }
  if (removed) { behaviorSizeCache.clear(); behaviorStatsCache.clear(); authorSourceCache.clear(); }
  // 口味画像跟着一起清：这是「忘掉这个人」的操作，不能清了流水却留着偏好继续影响推荐。
  tasteClear(p);
  return { removed };
}

// ---------- 体验动作埋点（访问 / 下载 / 扫码意图） ----------
// 浏览量只回答「多少人看到了」，回答不了「多少人真的去用了」。
// 所以按动作分开记：visit=点开网站/网页版，download=点商店或安装包，scan=看/存小程序码。
// 小程序真正的扫码发生在微信里、站外，网页侧只能记「扫码意图」，所以单独放 scan，绝不和 visit 混算。
const WORK_ACTION_RETENTION_DAYS = 90;
const WORK_ACTION_PER_IP_HOUR = 60;          // 同一 IP 对同一作品同一动作，每小时最多计 60 次
// visit/download = 真点了按钮；scan = 真扫码（短链落地，服务器亲眼看到）；scan_intent = 小程序码被点开看/存（意图下限）
const WORK_ACTIONS = ['visit', 'download', 'scan', 'scan_intent'];
let workActions = (() => {
  const raw = readJSON('work-actions.json', {});
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const from = dateKey(new Date(Date.now() - WORK_ACTION_RETENTION_DAYS * 86400000));
  const out = {};
  for (const [id, rec] of Object.entries(raw)) {
    if (!rec || typeof rec !== 'object') continue;
    const days = {};
    for (const [k, d] of Object.entries(rec.days || {})) {
      if (k < from && d && typeof d === 'object') continue;
      if (d && typeof d === 'object') {
        // 旧版本把「扫码意图」记在 scan 上；新版 scan 只算真实扫码，一次性改名，避免两个口径糊在一起
        if (d.scan && d.scan_intent === undefined) { d.scan_intent = d.scan; d.scan = 0; }
        days[k] = d;
      }
    }
    const item = {
      visit: Number(rec.visit) || 0, download: Number(rec.download) || 0,
      scan: Number(rec.scan) || 0, scan_intent: Number(rec.scan_intent) || 0,
      byType: rec.byType && typeof rec.byType === 'object' ? rec.byType : {}, days
    };
    // 旧数据顶层 scan 也是「意图」口径：总量同理迁到 scan_intent
    if (item.scan && item.scan_intent === 0) { item.scan_intent = item.scan; item.scan = 0; }
    if (item.visit || item.download || item.scan || item.scan_intent || Object.keys(days).length) out[id] = item;
  }
  return out;
})();

let workActionSaveTimer = null;
function scheduleWorkActionSave() {
  if (workActionSaveTimer) return;
  workActionSaveTimer = setTimeout(() => {
    workActionSaveTimer = null;
    try { writeJSONAsync('work-actions.json', workActions); } catch (e) { /* 统计失败不影响主流程 */ }
  }, 3000);
}

function bumpWorkAction(workId, action, type) {
  const rec = workActions[workId] || (workActions[workId] = { visit: 0, download: 0, scan: 0, scan_intent: 0, byType: {}, days: {} });
  if (!rec.byType) rec.byType = {};
  if (!rec.days) rec.days = {};
  rec[action] = (rec[action] || 0) + 1;
  const dk = dateKey();
  const day = rec.days[dk] || (rec.days[dk] = {});
  day[action] = (day[action] || 0) + 1;
  // 记下入口形态（iOS / Android / 产品主页…），键带动作前缀（scan:iOS / visit:产品主页）——
  // 不带前缀的话「产品主页 3」分不清是点开的还是扫进来的，作者看不出哪个渠道真有人用
  const t = String(type || '').slice(0, 20);
  if (t) {
    const k = action + ':' + t;
    rec.byType[k] = (rec.byType[k] || 0) + 1;
  }
  const keys = Object.keys(rec.days).sort();
  while (keys.length > WORK_ACTION_RETENTION_DAYS) delete rec.days[keys.shift()];
  scheduleWorkActionSave();
}

function trackWorkAction(req, workId, action, type) {
  if (!WORK_ACTIONS.includes(action)) return;
  const w = workId && works.find(x => x.id === workId);
  if (!w) return;
  const user = currentUser(req);
  // 作者自己点按钮不算：自己试几次就能刷出几十个「访问」，会误判有人在用
  if (user && w.userId && w.userId === user.id) return;
  const ua = String(req.headers['user-agent'] || '');
  if (!/Mozilla|Chrome|Safari|Firefox|Edg|MicroMessenger/i.test(ua)) return;
  if (deviceOf(req, false) === 'bot') return;   // 2026-12-13：访问/下载按钮的计数同样不收机器流量
  const ipHash = ipKeyOf(req);
  if (!rateLimit('wa:' + workId + ':' + action + ':' + ipHash, WORK_ACTION_PER_IP_HOUR, 3600000)) return;
  bumpWorkAction(workId, action, type);
}

// 作者看板用：动作累计；传 days（如 7）则只算最近 N 天
function workActionStats(workId, days) {
  const rec = workActions[workId] || {};
  if (!days || days >= 36500) {
    return {
      visit: rec.visit || 0, download: rec.download || 0,
      scan: rec.scan || 0, scan_intent: rec.scan_intent || 0,
      // 入口构成（产品主页 / iOS / Android…各被点了几次），给作者看「哪个形态真有人用」
      byType: Object.assign({}, rec.byType || {})
    };
  }
  const from = dateKey(new Date(Date.now() - days * 86400000));
  const out = { visit: 0, download: 0, scan: 0, scan_intent: 0 };
  Object.entries(rec.days || {}).forEach(([k, d]) => {
    if (k < from || !d) return;
    WORK_ACTIONS.forEach(a => { out[a] += d[a] || 0; });
  });
  return out;
}

