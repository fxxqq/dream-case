// ---------- 造梦酒馆 ----------
// 一句话说出「我想要一个……」，别人点「我也想要」表达需求热度；
// 有本事的创作者点「我来实现」认领，做完把作品挂上来，卡片自动变「已实现」。
let ideas = readJSON('ideas.json', []);
if (!Array.isArray(ideas)) ideas = [];
const IDEA_TITLE_MAX = 80;
const IDEA_DETAIL_MAX = 200;     // 可选「使用场景 / 期望效果」，让创作者知道到底要做什么
const IDEA_KEEP_MAX = 2000;      // 最多保留条数
function saveIdeas() {
  if (ideas.length > IDEA_KEEP_MAX) ideas.length = IDEA_KEEP_MAX;
  writeJSON('ideas.json', ideas);
}
function ideaById(id) { return ideas.find(i => i.id === id) || null; }

// 想法下的结构化讨论：不是自由评论区，只有三种有信息量的发言
//   scene    补一句使用场景   solution  推荐现成方案 / 类似工具   progress  认领者更新进展
// 单独存一份文件，不混进 comments.json —— 作品评论的计数、榜单评分都按 workId 走，混进去会串数。
let ideaDiscussions = readJSON('idea-discussions.json', []);
if (!Array.isArray(ideaDiscussions)) ideaDiscussions = [];
const IDEA_DISCUSSION_KINDS = ['scene', 'solution', 'progress'];
const IDEA_DISCUSSION_TEXT_MAX = 300;
const IDEA_DISCUSSION_KEEP_MAX = 5000;
function saveIdeaDiscussions() {
  if (ideaDiscussions.length > IDEA_DISCUSSION_KEEP_MAX) ideaDiscussions.length = IDEA_DISCUSSION_KEEP_MAX;
  writeJSON('idea-discussions.json', ideaDiscussions);
}
function discussionCountOf(ideaId) {
  let n = 0;
  for (const d of ideaDiscussions) if (d.ideaId === ideaId && !d.hidden) n++;
  return n;
}
function publicDiscussion(d, idea, user, admin) {
  return {
    id: d.id,
    kind: IDEA_DISCUSSION_KINDS.includes(d.kind) ? d.kind : 'scene',
    text: d.text,
    author: displayNameOf(d.author),
    // 11-17：跟作品评论、散座回应同一套头像口径
    username: d.author || '',
    avatar: avatarUrlOf(userByName(d.author)),
    createdAt: d.createdAt,
    mine: !!(user && d.userId && d.userId === user.id) || !!admin,
    isAuthor: !!(idea.userId && d.userId && d.userId === idea.userId),
    isClaimer: !!(idea.claimer && d.userId && d.userId === idea.claimer.userId)
  };
}
// 相似想法：只做轻量归一化（小写 + 去空白标点），命中后让前端二次确认「去顶一下」，
// 避免「AI 写作 / ai写作」这种重复把想要票数分散到两张卡上。
function normIdeaTitle(s) {
  return String(s || '').toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '');
}
function findSimilarIdea(title, exceptId) {
  const n = normIdeaTitle(title);
  if (n.length < 4) return null;
  return ideas.find(i => !i.hidden && i.id !== exceptId && (() => {
    const m = normIdeaTitle(i.title);
    if (m.length < 4) return false;
    return m === n || (m.length >= 6 && n.length >= 6 && (m.includes(n) || n.includes(m)));
  })()) || null;
}
// 点「我也想要」的身份：登录按账号，未登录按 IP，都终身只计一次
function ideaWantKey(req, user) {
  if (user) return 'u:' + user.id;
  return 'ip:' + crypto.createHash('sha256').update('idea:' + clientIp(req)).digest('hex').slice(0, 16);
}
// ---------- 酒馆追更（2026-11-17）----------
// 追的是「这一帖/这一条想法后续有没有人接话」，不是关注作者本人（那是另一套关系）。
// 状态就挂在帖子/想法自己的 watchKeys 上：删除即消失，不用再维护一张订阅表；
// 只收站内账号，匿名访客不开放——没账号就没地方收提醒。
function barWatchKey(user) { return user ? 'u:' + user.id : ''; }
function barWatchList(item) { return Array.isArray(item.watchKeys) ? item.watchKeys : (item.watchKeys = []); }
function barWatchOut(item, req, user) {
  const key = barWatchKey(user);
  return {
    watching: !!(key && barWatchList(item).includes(key)),
    watchCount: barWatchList(item).length
  };
}
// ---------- 酒馆帖子收藏（2026-12-01）----------
// 跟作品收藏的区别：作品收藏挂 user.favs（一份清单跨页复用），帖子/想法则是「内容自己带名单」——
// 收藏状态就存在这条帖子/想法的 favKeys 上（和 watchKeys 同款思路）：删除即消失，不用再维护一张订阅表。
// 只收站内账号：收藏要能在「我的收藏」里按账号找回，匿名没地方存。
function barFavKey(user) { return user ? 'u:' + user.id : ''; }
function barFavList(item) { return Array.isArray(item.favKeys) ? item.favKeys : (item.favKeys = []); }
function barFavOut(item, req, user) {
  const key = barFavKey(user);
  return {
    faved: !!(key && barFavList(item).includes(key)),
    favCount: barFavList(item).length
  };
}
// 详情页「关注楼主」：单条接口才带关注态和粉丝数，列表仍不带——500 张卡每人多查两遍不值得。
function withBarAuthorFollow(out, raw, user) {
  const au = userByName(raw.author);
  out.authorId = au ? (au.id || au.username) : '';
  out.authorFollowing = !!(user && au && isFollowing(user.id, au.id));
  out.authorFollowers = au ? followerCount(au.id) : 0;
  return out;
}
// 想法和闲聊共用这一颗开关；save 传对应表的落盘函数，out 传对应的 public* 序列化函数
function toggleBarWatch(req, res, item, save, out) {
  const user = requireUser(req, res);
  if (!user) return;
  if (!item || item.hidden) return res.status(404).json({ error: '这条已经不在了' });
  if (!rateLimit('barwatch:' + clientIp(req), 120, 3600e3)) {
    return res.status(429).json({ error: '点太快了，歇一会儿' });
  }
  const key = barWatchKey(user);
  const list = barWatchList(item);
  const i = list.indexOf(key);
  if (i >= 0) list.splice(i, 1); else list.push(key);
  save();
  res.json(out(item, req, user));
}
// 帖子/想法共用这一颗收藏开关（2026-12-01）：和追更同款，save 传对应表的落盘函数，out 传对应的 public* 序列化函数。
// 收的是「要登录」——收藏要跟账号走，登录后才能进「我的收藏」页找回。
function toggleBarFav(req, res, item, save, out) {
  const user = requireUser(req, res);
  if (!user) return;
  if (!item || item.hidden) return res.status(404).json({ error: '这条已经不在了' });
  if (!rateLimit('barfav:' + clientIp(req), 120, 3600e3)) {
    return res.status(429).json({ error: '点太快了，歇一会儿' });
  }
  const key = barFavKey(user);
  const list = barFavList(item);
  const i = list.indexOf(key);
  if (i >= 0) list.splice(i, 1); else list.push(key);
  save();
  res.json(out(item, req, user));
}
// 追更者的合并提醒：同一帖同一人一小时最多一条，热帖不会把铃铛刷爆。
// 已经按「帖子作者 / 想法提出者+认领者」身份收到通知的人不再重复发。
function watcherUids(item, user, already) {
  const skip = new Set(already.filter(Boolean).map(String));
  if (user) skip.add(String(user.id));
  return barWatchList(item)
    .filter(k => k.startsWith('u:'))
    .map(k => k.slice(2))
    .filter(uid => uid && !skip.has(uid));
}
const BAR_WATCH_NOTICE_KEY = (kind, id, hour) => `bar-watch:${kind}:${id}:${hour}`;
function publicIdea(i, req, user) {
  const key = ideaWantKey(req, user);
  const w = i.workId ? works.find(x => x.id === i.workId) : null;
  // 2026-11-17 酒馆信息流「大气版」：卡片要画头像；11-17 晚卡片上的关注按钮撤掉，
  // 换成「追更」——追这条帖子的后续，而不是关注这个人。authorRef/头像仍下发给楼层展示用。
  const au = userByName(i.author);
  return {
    id: i.id,
    title: i.title,
    authorRef: au ? (au.id || au.username) : '',
    authorAvatar: avatarUrlOf(au),
    ...barWatchOut(i, req, user),
    ...barFavOut(i, req, user),
    // 想法池的分档就是「找工具」（2026-11-14 主题化）：入口不再叫「提想法」，
    // 但卡片角标、话题筛选跟散座同一套口径，别让时间线上两种皮肤
    topic: '找工具',
    detail: i.detail || '',
    images: normalizeBarImages(i.images),
    category: i.category || '',
    author: displayNameOf(i.author),
    mine: !!(user && i.userId && i.userId === user.id),
    wants: i.wants || 0,
    discussionCount: discussionCountOf(i.id),
    wanted: Array.isArray(i.wantKeys) && i.wantKeys.includes(key),
    status: i.status || 'open',
    claimer: i.claimer ? { name: i.claimer.name, mine: !!(user && i.claimer.userId === user.id) } : null,
    work: w ? { id: w.id, title: w.title } : null,
    createdAt: i.createdAt,
    // 状态变更时间：提想法的人靠它判断「有没有新进展」（订阅消息个人主体开不了，走站内提醒）
    updatedAt: i.updatedAt || i.createdAt,
    hidden: !!i.hidden
  };
}

// ---------- 应用 ----------
const app = express();
// 不对外暴露 "X-Powered-By: Express"（少一个指纹，攻击面小一点）
app.disable('x-powered-by');
// 注意：trust proxy=true 时 req.ip 取的是 XFF 最左段，客户端自己就能填，别直接拿它做限流/统计。
// 取真实 IP 统一走 clientIp(req)（只信代理追加的最后一段）。
app.set('trust proxy', true);

// ---------- A7s 服务端 AI 爬虫采集已下线（2026-12-23 站长令）----------
// 与前端 a7s 脚本一并移除（原按 A7S_SECRET_KEY 向 a7s.ai/api/collect 上报爬虫访问的中间件），
// 备份见 `_tmp/bak-a7s-slim-20261223/10-bar-app.js`。

// 环境切换（本地开发专用，线上是空壳）：必须挂在 express.json() 之前，
// 这样请求体还没被解析，可以直接 pipe 给生产；切到生产时这里就短路返回，后面的路由全不执行
// frontendDir：api 模式下 /w/:id 本地没这件作品时，页面会转发到线上拿 SSR HTML。
// 那份 HTML 里的详情模板是线上的旧版（没有右栏 .detail-aside），本地新样式套不上去，
// 于是直链打开还是旧的左右排布。交给 dev-env：转发回来的 HTML 把详情模板换成本地这份。
const devEnv = createDevEnv({ dataDir: DATA_DIR, frontendDir: path.join(__dirname, 'frontend') });
app.use(devEnv.middleware());

// Waffo 支付回调（POST /api/waffo/notify）验签要比对原始请求体字节：必须挂在 express.json 之前，
// 否则 body 先被解析成对象，这里拿不到原文（2026-12-21）。只给该路径留 raw Buffer。
app.use('/api/waffo/notify', express.raw({ type: 'application/json', limit: '1mb' }));
app.use(express.json({ limit: '1mb' }));
// 支付宝异步通知是 application/x-www-form-urlencoded 表单（不是 JSON）：只在通知路径上补表单解析，
// 避免给全站其它接口引入额外 body 解析行为。
app.use('/api/alipay/notify', express.urlencoded({ extended: false, limit: '1mb' }));
// 定点投放（2026-12-22）：广告下发前先按出口 IP 判一次访客地区，挂到 req._visitorArea 上供同步的
// visibleAdsFor / liteFirstPromoFor 过滤用（ip2region 搜索是异步的，这里提前 await；缓存命中近乎零成本）。
// 只对可能用到广告的请求跑：/api/ads、/api/lite/feed 和页面 GET；静态资源 / 其它 API 直接跳过。
app.use((req, res, next) => {
  if (req.method !== 'GET') return next();
  const p = req.path || '';
  const need = p === '/api/ads' || p === '/api/lite/feed' || (!p.startsWith('/api/') && !/\.[A-Za-z0-9]+$/.test(p));
  if (!need) return next();
  ipAreaOf(clientIp(req)).then(a => { req._visitorArea = a; next(); }).catch(() => next());
});
devEnv.routes(app);   // GET/POST /__dev/env：读状态、切模式（只收本机请求）

// 永久免登录：滑动续期。会话剩余时间不足一半时自动续满 1 年并刷新 cookie，
// 这样只要用户隔半年内回来过一次，就永远不会被登出
app.use((req, res, next) => {
  const sid = parseCookies(req).sid;
  const rec = sid && sessions[sid];
  if (rec && rec.uid && Date.now() <= rec.exp && Date.now() > rec.exp - SESSION_TTL / 2) {
    rec.exp = Date.now() + SESSION_TTL;
    saveSessions();
    res.setHeader('Set-Cookie', `sid=${sid}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${COOKIE_MAX_AGE}`);
  }
  next();
});

// 最后活跃时间：登录态用户每次请求都顺手刷新 lastActiveAt，但节流到 5 分钟才改一次内存值、
// 再合并 3 秒落盘一次，避免高频请求把 users.json 写爆
const ACTIVE_THROTTLE_MS = 5 * 60 * 1000;
let activeSaveTimer = null;
function scheduleActiveSave() {
  if (activeSaveTimer) return;
  activeSaveTimer = setTimeout(() => {
    activeSaveTimer = null;
    try { userIndex = null; writeJSONAsync('users.json', users); } catch (e) { /* 落盘失败不影响主流程 */ }
    try { saveUserDays(); } catch (e) { /* 台账落盘失败同样不影响主流程 */ }
  }, 3000);
}

// ---------- 每日活跃台账 ----------
// data/user-days.json = { days: { 'YYYY-MM-DD': { <uid>: 1(小程序) | 2(网页) } } }
// touchActive 节流命中时顺手记一笔「今天谁活跃、用的哪个端」，
// 后台注册统计页用它算每天的新用户 / 老用户活跃和回头率。
// 只能从部署之日起积累，历史日子补不回来——后台对没有台账的天显示「—」。
const USER_DAYS_RETAIN = 400;   // 保留天数：覆盖 90 天窗口 + 余量，超过裁最旧的
let userDays = null;
let userDaysDirty = false;
function loadUserDays() {
  if (userDays) return userDays;
  userDays = readJSON('user-days.json', { days: {} }) || { days: {} };
  if (!userDays.days || typeof userDays.days !== 'object') userDays.days = {};
  return userDays;
}
function saveUserDays() {
  if (!userDaysDirty || !userDays) return;
  userDaysDirty = false;
  const days = userDays.days;
  const keys = Object.keys(days).sort();
  while (keys.length > USER_DAYS_RETAIN) delete days[keys.shift()];
  writeJSON('user-days.json', userDays);
}
function markUserDay(uid, kind, day) {
  if (!uid || !day || kind === 'bot') return;   // 爬虫带着会话来一趟不能算真人活跃
  const d = loadUserDays().days;
  const rec = d[day] || (d[day] = {});
  // 同一天两端都来过：按小程序记（更特殊的端优先）；纯网页来过就不降级
  if (kind === 'mini') rec[uid] = 1;
  else if (rec[uid] == null) rec[uid] = 2;
  userDaysDirty = true;
}
function touchActive(req, user) {
  if (!user) return;
  const now = Date.now();
  let dirty = false;
  // 最后活跃端：只在「换了端」时写，不受 5 分钟节流限制——
  // 同一个人 PC 上刚动过、5 分钟内又开小程序，否则这一笔会被节流吃掉，后台仍显示 PC。
  // 爬虫 / 没有 UA 的请求不写：预渲染、health check、脚本带着会话 cookie 来一趟，
  // 会把真人最后用的端盖成「爬虫」，这个字段就没意义了
  const kind = clientKindOf(req);
  const prev = user.lastClient && user.lastClient.kind;
  if (kind !== 'bot' && kind !== 'unknown' && prev !== kind) {
    user.lastClient = { kind, at: new Date(now).toISOString() };
    dirty = true;
  }
  const last = user.lastActiveAt ? new Date(user.lastActiveAt).getTime() : 0;
  // 最近活跃 IP：换 IP 时立刻记（不受 5 分钟节流限制，否则「换了出口」这一笔会被吃掉），
  // 没换就跟着活跃刻度刷新一下时间，后台能看出最后一次露头是什么时候。
  const ipNow = ipRawOf(req);
  if (ipNow && user.lastIp !== ipNow) {
    user.lastIp = ipNow;
    user.lastIpAt = new Date(now).toISOString();
    dirty = true;
  }
  // 今日访问计数：每次真实活跃刻度（≥5 分钟一次）记 1 次，按北京时间切天，
  // 只存当天一天的量，跨天自动清零重计（口径是下限：5 分钟内的连续请求不算多次）。
  // 跨天那笔不受节流限制：昨天刚活跃过、今天 5 分钟内又来的用户，也必须记到今天，
  // 否则每日活跃台账和今日回头率会把这种人整个漏掉
  const day = new Date(now + 8 * 3600 * 1000).toISOString().slice(0, 10);
  const dayChanged = user.actDay !== day;
  if (now - last >= ACTIVE_THROTTLE_MS || dayChanged) {
    user.lastActiveAt = new Date(now).toISOString();
    if (ipNow) user.lastIpAt = new Date(now).toISOString();
    if (dayChanged) { user.actDay = day; user.actToday = 0; }
    user.actToday = (user.actToday || 0) + 1;
    // 每日活跃台账：同一个节流刻度记一笔，供后台算新/老用户活跃与回头率
    markUserDay(user.id, kind, day);
    dirty = true;
  }
  if (dirty) scheduleActiveSave();
}
app.use((req, res, next) => {
  const u = currentUser(req);
  // 2026-12-02 站长只读预览：别把站长的这次访问记成对方的活跃 / IP / 今日访问，
  // 否则后台「最近活跃」「今日访问」和注册统计会被代看污染。
  if (u && !isViewingAsUser(req)) touchActive(req, u);
  next();
});
// 只读闸门：代看期间前台所有写操作一律挡住（签到、投稿、打赏、改资料……），
// 后台接口放行——那边的身份靠 dm_admin 票，跟当前 sid 是谁无关。
app.use((req, res, next) => {
  if (!isViewingAsUser(req)) return next();
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  if (String(req.path || '').startsWith('/api/admin/')) return next();
  return res.status(403).json({
    error: '站长正在只读预览这个账号，写操作已禁用；点页面底部的「退出代看」恢复自己的账号',
    viewOnly: true
  });
});

// 安全 / SEO 相关响应头
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  // 2026-11-25：补三件低风险防护。站内大量内联脚本/样式，完整 CSP 会全站挂掉，
  // 所以 CSP 只发 frame-ancestors 这一条（等价于禁止被第三方 iframe 套用）。
  // 2026-11-27：AdSense「广告设置预览」会把站点套进 adsense.google.com 的 iframe，
  // SAMEORIGIN 会把预览挡成哭脸「找不到网页」。X-Frame-Options 不支持域名白名单只能去掉，
  // 改由 CSP frame-ancestors 白名单接管：允许自己 + Google 各域（仍拦普通第三方网站）。
  res.setHeader('Content-Security-Policy', "frame-ancestors 'self' https://*.google.com");
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (req.path.startsWith('/admin')) res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  next();
});

app.use(siteMeta.middleware({ dataDir: DATA_DIR }));

// 公共只读接口的缓存头（2026-11-20）：这几条只依赖站内配置，跟登录态无关。
// max-age=0 让浏览器每次回源拿 304（后台改了配置能马上看到），s-maxage 给共享缓存 5 分钟。
// 白名单之外的接口一律不碰，尤其别把 /api/me、/api/works 这类带用户态的也缓存了。
const PUBLIC_API_CACHE = new Set([
  '/api/platforms', '/api/categories', '/api/type-meta',
  '/api/scene-meta', '/api/site-stats', '/api/friends'
]);
app.use((req, res, next) => {
  if (req.method === 'GET' && PUBLIC_API_CACHE.has(req.path)) {
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=300, stale-while-revalidate=600');
  }
  next();
});

app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  if (req.path === '/api' || req.path.startsWith('/api/')) return next();
  let canonical;
  try { canonical = new URL(seo.baseUrl(req)); } catch { return next(); }
  const requestHost = String(req.hostname || '').toLowerCase();
  const wwwHost = 'www.' + canonical.hostname;
  if (requestHost !== canonical.hostname && requestHost !== wwwHost) return next();
  const targetPath = req.path.length > 1 ? req.path.replace(/\/+$/, '') : '/';
  const hostChanged = requestHost !== canonical.hostname;
  const protocolChanged = req.protocol + ':' !== canonical.protocol;
  const pathChanged = targetPath !== req.path;
  if (!hostChanged && !protocolChanged && !pathChanged) return next();
  const queryAt = req.originalUrl.indexOf('?');
  const query = queryAt >= 0 ? req.originalUrl.slice(queryAt) : '';
  return res.redirect(301, canonical.origin + targetPath + query);
});

// ===== /en 全站前缀（2026-12-04）：入口统一剥前缀，让下面 50+ 个页面路由原样渲染 =====
// 为什么不做成「每个路由再加一条 /en/xxx」：路由有 50 多个，逐个加必然漏，而且以后每加
// 一个页面都要记着同步两份。这里在入口把 /en 剥掉，下游路由看到的还是 /w/:id、/u/:name，
// 一套逻辑同时服务中英两版。/en 与 /en/column 有手写的整页英文 SSR（12-03 站长拍板），
// 保留原样不走这里；其余 /en/xxx 剥前缀后由 sendHtml 统一改语言声明与 canonical。
app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  const p = req.path;
  if (p !== '/en' && !p.startsWith('/en/')) return next();
  if (p === '/en' || p === '/en/column') return next();   // 两页已有英文 SSR，别剥
  req.isEnPath = true;
  // 剥前缀但保留 query；req.url 决定 Express 后面匹配哪条路由，originalUrl 原样留给统计
  const qi = req.url.indexOf('?');
  const q = qi >= 0 ? req.url.slice(qi) : '';
  req.url = p.slice(3) + q;
  next();
});

// ===== 英文面请求上下文（2026-12-14）=====
// 为什么用 AsyncLocalStorage：publicWork() 有 40 多个调用点、visibleWorks() 20 多处，
// 逐个加 req 参数必然漏一处就中英混排；这里把当前 req 挂到请求链上，
// 展示层（publicWork）和列表过滤（enList）统一从上下文认语言，下游一行不用改。
// 必须挂在 /en 剥前缀中间件之后：上面先给 req 打 isEnPath，这里存的是同一个 req 引用，
// /en、/en/column 路由里 sendEnPage 后补的 isEnPath 也能被 isEnNow() 读到。
const { AsyncLocalStorage } = require('async_hooks');
const zmReqAls = new AsyncLocalStorage();
app.use((req, res, next) => { zmReqAls.run(req, next); });
// 当前请求是否英文面（/en 前缀路径 或 前端显式 x-zm-lang: en 头）
function isEnNow() { return isEnReq(zmReqAls.getStore()); }
// 英文作品判定口径（站长 2026-12-14 拍板）：填了英文简介（introEn 非空）才算
function isEnWork(w) { return !!String((w && w.introEn) || '').trim(); }
// 列表出口的英文过滤：中文请求原样返回同一个数组，英文请求只留英文作品
function enList(list) { return isEnNow() ? (list || []).filter(isEnWork) : (list || []); }

// 老反馈地址 /feedback 已被搜索引擎收录，但反馈入口早就合并进首页弹窗（/?feedback=1）。
// 原来它落进 SPA 壳返回 404 + canonical 指首页，两套信号打架；这里直接 301 过去（2026-12-02 SEO 审计）。
app.get('/feedback', (req, res) => {
  const q = req.originalUrl.indexOf('?');
  res.redirect(301, '/?feedback=1' + (q >= 0 ? req.originalUrl.slice(q) : ''));
});

// 二维码图片：给分享卡片用。同一文本指纹命中后长缓存，省得重复计算
const qrCache = new Map();
app.get('/api/qr', (req, res) => {
  const text = String(req.query.text || '').slice(0, 600).trim();
  const size = Math.min(1024, Math.max(120, parseInt(req.query.size, 10) || 480));
  if (!text) return res.status(400).json({ error: '缺少 text 参数' });
  if (!rateLimit('qr:' + clientIp(req), 120, 60000)) return res.status(429).json({ error: '请求过于频繁' });
  const key = size + '|' + text;
  const hit = qrCache.get(key);
  const send = buf => {
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.end(buf);
  };
  if (hit) return send(hit);
  QRCode.toBuffer(text, { type: 'png', width: size, margin: 1, errorCorrectionLevel: 'M' })
    .then(buf => {
      if (qrCache.size > 500) qrCache.clear();
      qrCache.set(key, buf);
      send(buf);
    })
    .catch(() => res.status(500).json({ error: '二维码生成失败' }));
});

// ---------- CSS 压缩：style.css 是渲染阻塞资源，注释和缩进占了 1/3 体积 ----------
// 源文件照常带注释维护，对外只发压缩版。保守压缩：只去注释/行首缩进/空行，
// 不动规则内的空格和引号内容，零行为风险。按 mtime 缓存，改完文件自动重新压缩。
const cssMinCache = new Map();   // 绝对路径 -> { mtime, body }
function minifyCssText(css) {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, '')       // 注释（style.css 的注释占了 1/4 体积）
    .split('\n').map(l => l.replace(/^[ \t]+/, '')).join('\n')
    .replace(/\n{2,}/g, '\n')               // 空行
    .trim();
}
app.get(/\/[^/]*\.css$/, (req, res, next) => {
  if (req.path.startsWith('/t/')) return next();
  const file = path.join(path.join(__dirname, 'frontend'), path.basename(req.path));
  if (!fs.existsSync(file)) return next();   // frontend 下没有就交给 static / 404
  try {
    const st = fs.statSync(file);
    let hit = cssMinCache.get(file);
    if (!hit || hit.mtime !== st.mtimeMs) {
      hit = { mtime: st.mtimeMs, body: minifyCssText(fs.readFileSync(file, 'utf-8')) };
      cssMinCache.set(file, hit);
    }
    res.type('text/css; charset=utf-8');
    res.setHeader('Cache-Control', req.query.v
      ? 'public, max-age=31536000, immutable'
      : 'no-cache');
    return res.send(hit.body);
  } catch { return next(); }
});

// ---------- JS 压缩：app.js 1.38MB/gzip 461KB → 817KB/gzip 252KB（2026-11-25）----------
// 源码照常带注释维护，对外只发压缩产物 frontend/app.min.js（terser：去注释/压缩，不改变量名，
// 中文原样保留）。双保险：装了 terser 就按 mtime 现压；没装就用随包发布的 app.min.js；
// 两者都没有才回退原文——绝不因为压缩环节让首页脚本挂掉。
// 注意：app.js 改了必须重新生成 app.min.js，否则线上会继续发旧压缩版（mtime 更旧就自动回退原文）。
let terserLib = null;
try { terserLib = require('terser'); }
catch (e) { /* 线上没装依赖属正常，走预生成产物 */ }
const jsMinCache = new Map();
app.get(/^\/app\.js$/, async (req, res, next) => {
  const srcFile = path.join(__dirname, 'frontend', 'app.js');
  if (!fs.existsSync(srcFile)) return next();
  try {
    const st = fs.statSync(srcFile);
    let hit = jsMinCache.get(srcFile);
    if (!hit || hit.mtime !== st.mtimeMs) {
      let body = '';
      if (terserLib) {
        const r = await terserLib.minify(fs.readFileSync(srcFile, 'utf-8'), {
          format: { comments: false, ascii_only: false },
          compress: { defaults: true, passes: 2 },
          mangle: false
        });
        if (r.error) throw r.error;
        body = r.code;
      } else {
        const minFile = path.join(__dirname, 'frontend', 'app.min.js');
        if (!fs.existsSync(minFile)) return next();
        const mst = fs.statSync(minFile);
        if (mst.mtimeMs < st.mtimeMs) return next();   // 产物比源码旧，发原文更安全
        body = fs.readFileSync(minFile, 'utf-8');
      }
      hit = { mtime: st.mtimeMs, body };
      jsMinCache.set(srcFile, hit);
    }
    res.type('application/javascript; charset=utf-8');
    res.setHeader('Cache-Control', req.query.v
      ? 'public, max-age=31536000, immutable'
      : 'no-cache');
    return res.send(hit.body);
  } catch (e) {
    console.warn('[app.js 压缩] 失败，回退原文:', e.message);
    return next();
  }
});

app.use('/uploads', express.static(UPLOAD_DIR, { maxAge: '30d', immutable: true }));

// ---------- 缩略图：/t/<宽>/<原文件名> ----------
// 背景：卡片上的 thumb 过去直接等于原图，一张 660K 的封面塞进 180px 的格子，
// 首页 12 张卡片在手机上能吃掉好几 MB。这里按需生成 webp 并落盘缓存，
// 存量图不用迁移、上传逻辑也不用改 —— 第一次请求生成，之后直接发文件。
const THUMB_DIR = path.join(UPLOAD_DIR, '.thumb');
const THUMB_SIZES = [32, 400, 800, 1200, 1600];
// 1600：详情大图全屏查看用（2026-11-13），比详情档更清晰
// 32：卡片封面模糊占位 LQIP（2026-11-27）——32px webp 只有几百字节，前端拉大 + CSS blur
// 当封面骨架，主图加载完淡出。档位只增不减：旧档位有线上 .thumb 缓存和前端硬编码引用，删了会 404 破图。
const thumbPending = new Map();     // 同一张图的并发请求只生成一次
// 2026-12-24：坏图 / sharp 不支持的文件，每次请求都会重试解码一遍（每次几百毫秒 native CPU）。
// 失败过的产物 10 分钟内直接回退原图，别反复解码。成功后清除。
const thumbFailAt = new Map();      // 产物路径 -> 上次失败时间戳
const THUMB_FAIL_TTL = 10 * 60e3;
let sharpLib = null;
try { sharpLib = require('sharp'); if (sharpLib.concurrency) sharpLib.concurrency(1); }   // 2026-12-24：缩略图生成限 1 线程，2 核机器上别把事件循环饿住
catch (e) { console.warn('[thumb] sharp 未安装，缩略图请求将回退原图:', e.message); }

app.get('/t/:size/:file', async (req, res) => {
  const size = parseInt(req.params.size, 10);
  const file = path.basename(String(req.params.file || ''));
  const sendOriginal = () => res.setHeader('Cache-Control', 'public, max-age=3600')
    .redirect(302, '/uploads/' + encodeURIComponent(file));

  if (!THUMB_SIZES.includes(size) || !file || file.startsWith('.')) return res.status(404).end();
  if (!sharpLib) return sendOriginal();

  const src = path.join(UPLOAD_DIR, file);
  const out = path.join(THUMB_DIR, String(size), file.replace(/\.[^.]+$/, '') + '.webp');
  // 0 字节是 sharp 解码失败时 toFile 先建空壳再抛错留下的，不能当有效缓存发出（12-14 踩）
  const outOk = () => { try { return fs.statSync(out).size > 0; } catch { return false; } };
  const sendOut = () => res.type('image/webp')
    .setHeader('Cache-Control', 'public, max-age=31536000, immutable')
    .sendFile(out);
  // 已生成过且非空：直接发，零解码。空壳交给下面重新生成
  if (outOk()) return sendOut();
  const failAt = thumbFailAt.get(out);
  if (failAt && Date.now() - failAt < THUMB_FAIL_TTL) return sendOriginal();

  try {
    if (!fs.existsSync(src)) return res.status(404).end();
    const key = out;
    if (!thumbPending.has(key)) {
      thumbPending.set(key, (async () => {
        await fs.promises.mkdir(path.dirname(out), { recursive: true });
        await sharpLib(src).rotate().resize({ width: size, withoutEnlargement: true })
          .webp({ quality: 78, effort: 4 }).toFile(out);
        return out;
      })().finally(() => thumbPending.delete(key)));
    }
    await thumbPending.get(key);
    if (!outOk()) throw new Error('缩图产物为空');   // sharp 有可能静默产 0 字节
    thumbFailAt.delete(out);
    return sendOut();
  } catch (e) {
    // 解码失败留下的 0 字节半成品要删掉，否则下次请求会再命中空壳（12-14）
    try { fs.unlinkSync(out); } catch { /* 没生成过，忽略 */ }
    thumbFailAt.set(out, Date.now());   // 负数缓存：10 分钟内同一张不再重试
    // sharp 不支持的文件（坏图 / 特殊格式）别把列表页拖死，退回原图
    console.warn('[thumb] 生成失败，回退原图:', file, e.message);
    return sendOriginal();
  }
});

// 社交分享专用缩略图 /og/<文件>：输出 JPEG（2026-11-25）。
// 微信/QQ 的分享卡抓取器对 WebP 支持不稳，og:image 老老实实给 JPEG 最保险；
// 1200 宽比卡片缩略图清楚、又远小于动辄几百 KB 的原图。缓存与并发去重照抄 /t/。
app.get('/og/:file', async (req, res) => {
  const file = path.basename(String(req.params.file || ''));
  if (!file || file.startsWith('.')) return res.status(404).end();
  const sendOriginal = () => res.setHeader('Cache-Control', 'public, max-age=3600')
    .redirect(302, '/uploads/' + encodeURIComponent(file));
  if (!sharpLib) return sendOriginal();

  const src = path.join(UPLOAD_DIR, file);
  const out = path.join(THUMB_DIR, 'og', file.replace(/\.[^.]+$/, '') + '.jpg');
  // 0 字节是 sharp 解码失败时 toFile 先建空壳再抛错留下的，不能当有效缓存发出（12-14 踩）
  const outOk = () => { try { return fs.statSync(out).size > 0; } catch { return false; } };
  const sendOut = () => res.type('image/jpeg')
    .setHeader('Cache-Control', 'public, max-age=31536000, immutable')
    .sendFile(out);
  // 已生成过且非空：直接发，零解码。空壳交给下面重新生成
  if (outOk()) return sendOut();
  const failAt = thumbFailAt.get(out);
  if (failAt && Date.now() - failAt < THUMB_FAIL_TTL) return sendOriginal();

  try {
    if (!fs.existsSync(src)) return res.status(404).end();
    const key = out;
    if (!thumbPending.has(key)) {
      thumbPending.set(key, (async () => {
        await fs.promises.mkdir(path.dirname(out), { recursive: true });
        await sharpLib(src).rotate().resize({ width: 1200, withoutEnlargement: true })
          .jpeg({ quality: 82, mozjpeg: true }).toFile(out);
        return out;
      })().finally(() => thumbPending.delete(key)));
    }
    await thumbPending.get(key);
    if (!outOk()) throw new Error('缩图产物为空');   // sharp 有可能静默产 0 字节
    thumbFailAt.delete(out);
    return sendOut();
  } catch (e) {
    // 解码失败留下的 0 字节半成品要删掉，否则下次请求会再命中空壳（12-14）
    try { fs.unlinkSync(out); } catch { /* 没生成过，忽略 */ }
    thumbFailAt.set(out, Date.now());   // 负数缓存：10 分钟内同一张不再重试
    console.warn('[og] 生成失败，回退原图:', file, e.message);
    return sendOriginal();
  }
});

// 独立页的 .html 老地址统一收口（2026-11-25）：这些页面的站头改成由服务端注入（见 site-shell.html），
// 若还让 express.static 直接吐原文件，访问 .html 地址会看到没有站头的裸页面。
// 所以在 static 之前先 301 到规范地址：/medals.html → /medals，/creators.html → /creators，
// /journals.html → /journals（2026-12-02 期刊往期页同款，别让 static 吐无站头的裸页）。
// /advertisers.html → /advertisers（2026-12-03 投放名录页同款）。
app.get(['/medals.html', '/creators.html', '/journals.html', '/global.html', '/advertisers.html', '/friends.html'], (req, res) => {
  const canon = { '/creators.html': '/creators', '/journals.html': '/journals', '/global.html': '/global', '/advertisers.html': '/advertisers', '/friends.html': '/friends' };
  res.redirect(301, canon[req.path] || '/medals');
});

app.use(express.static(path.join(__dirname, 'frontend'), {
  index: false,
  setHeaders(res, filePath) {
    // 带 ?v=<mtime> 的 style.css / app.js 用强缓存：URL 变了缓存自然失效；
    // 没带版本号的静态文件仍走协商缓存，改完刷新就能看到新版
    const hasVer = res.req && res.req.query && res.req.query.v;
    res.setHeader('Cache-Control', hasVer
      ? 'public, max-age=31536000, immutable'
      : 'no-cache');
  }
}));

// 2026-12-30 上传安全：uploads/ 由 Nginx 直接托管，落盘扩展名必须白名单化。
// 之前直接取 path.extname(originalname)，把 .html / .svg / .php 改名上传也会原样落盘；
// 现在所有 multer 实例（共用 storage）只落白名单扩展名，其余一律 .bin（不可执行）。
const UPLOAD_EXT_IMAGE = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.avif', '.tif', '.tiff', '.ico', '.bmp']);
const UPLOAD_EXT_VIDEO = new Set(['.mp4', '.webm']);
const UPLOAD_MIME_IMAGE = /^image\/(jpeg|png|gif|webp|avif|tiff|x-icon|vnd\.microsoft\.icon|bmp)$/i;
const UPLOAD_MIME_VIDEO = /^video\/(mp4|webm)$/i;
const IMAGE_TYPES = /\.(jpe?g|png|gif|webp|avif|tiff?|ico|bmp)$/i;
function safeUploadExt(file) {
  const ext = String(path.extname(file.originalname || '').toLowerCase());
  if (UPLOAD_EXT_IMAGE.has(ext) || UPLOAD_EXT_VIDEO.has(ext)) return ext;
  const mime = String(file.mimetype || '').toLowerCase();
  if (UPLOAD_MIME_IMAGE.test(mime)) return '.jpg';
  if (UPLOAD_MIME_VIDEO.test(mime)) return '.mp4';
  return '.bin';
}
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => {
    cb(null, Date.now() + '-' + Math.random().toString(36).slice(2, 8) + safeUploadExt(file));
  }
});
// 2026-12-21 站长：作品「实况图」——作者可选传一段短视频，卡片悬停 / 详情长按播放，像 iOS 实况照片。
// 视频字段单独一个（不并进 image/thumb，压缩流水线只管图片）。类型在 fileFilter 里卡 mp4/webm，
// 体积沿用 25MB 上限（本地无 ffmpeg，不做转码；短视频压到 10MB 内体验最好，前端有提示）。
const VIDEO_TYPES = /\.(mp4|webm)$/i;
// 统一图片/视频类型闸门：扩展名与 MIME 至少一项命中白名单，避免 .html/.svg 等直接近似落盘。
function uploadTypeFilter(req, file, cb) {
  const ext = String(path.extname(file.originalname || '').toLowerCase());
  const mime = String(file.mimetype || '').toLowerCase();
  if (file.fieldname === 'liveVideo') {
    const extOk = VIDEO_TYPES.test(file.originalname || '');
    const mimeOk = UPLOAD_MIME_VIDEO.test(mime);
    // 有些浏览器上传 webm 时 mimetype 为空，扩展名对就放行；反之扩展名怪但声明是 video 也放行
    if (!extOk && !mimeOk) return cb(new Error('实况视频只支持 mp4 / webm 格式'));
    if (ext && !UPLOAD_EXT_VIDEO.has(ext)) return cb(new Error('实况视频只支持 mp4 / webm 格式'));
    return cb(null, true);
  }
  if (!IMAGE_TYPES.test(file.originalname || '') && !UPLOAD_MIME_IMAGE.test(mime)) {
    return cb(new Error('只支持 jpg / png / gif / webp / avif / tiff 图片'));
  }
  cb(null, true);
}
const upload = multer({
  storage,
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: uploadTypeFilter
}).fields([
  { name: 'image', maxCount: 1 },
  { name: 'thumb', maxCount: 1 },
  { name: 'qrcode', maxCount: 1 },
  // 2026-12-10：作品图标（favicon），投稿时选填。首页「即将上架」那排小方块用的就是它；
  // 不传也行（没有就跳过、不拿封面顶替），所以单独一个字段、不并进 image/thumb。
  { name: 'favicon', maxCount: 1 },
  { name: 'images', maxCount: 9 }, // 宣传图，最多 9 张
  { name: 'liveVideo', maxCount: 1 } // 实况图短视频（2026-12-21）
]);

// ---------- 上传兜底压缩 ----------
// 25MB 上限只是防爆内存，不代表真该存 5MB 的相机原图——这些文件会直接变成列表 / 详情页的图。
// 落盘后再压一遍，规则：
//   · 宽度超过 1600 的等比缩到 1600（手机直出 4000px 对网页毫无意义）
//   · 按 EXIF 摆正方向（竖拍照片不会躺倒）
//   · 输出格式与原文件一致（png 保持 png，避免透明底变黑；gif 直接跳过，别把动图压成静图）
//   · qrcode 字段一律不碰：压缩会让二维码扫不出来
//   · 任何一步失败都保留原图，压缩是优化，不能让上传失败
const UPLOAD_MAX_W = 1600;
const UPLOAD_SKIP_BELOW = 200 * 1024;   // 200K 以下压了，画质亏得比体积赚得多

async function compressOneUpload(file, maxW = UPLOAD_MAX_W) {
  if (!file || !file.path) return;
  const p = file.path;
  try {
    const st = await fs.promises.stat(p);
    if (st.size < UPLOAD_SKIP_BELOW) return;
    // 走 buffer 而不是文件路径：multer 刚写完的文件在 Windows 上让 libvips 直接 open
    // 会报 "UNKNOWN: unknown error, open"（句柄还没完全释放），读成 Buffer 可以绕开。
    // 仍失败就重试几次，最终失败也只是保留原图。
    let input = null;
    for (let i = 0; i < 3 && !input; i++) {
      try { input = await fs.promises.readFile(p); }
      catch (e) { if (i === 2) throw e; await new Promise(r => setTimeout(r, 80)); }
    }
    const meta = await sharpLib(input, { failOn: 'none' }).metadata();
    if (!meta.width || !meta.height) return;
    if (meta.format === 'gif') return;                        // 动图不动
    if (!['jpeg', 'jpg', 'png', 'webp', 'avif', 'tiff'].includes(meta.format)) return;
    const tooWide = meta.width > maxW;
    if (!tooWide && st.size < 1024 * 1024) return;            // 尺寸合适、不到 1MB，没必要

    let pipe = sharpLib(input, { failOn: 'none' })
      .rotate()
      .resize({ width: maxW, withoutEnlargement: true });
    // 保持格式：扩展名和内容必须对得上，否则 express.static 会按扩展名给错 content-type
    if (meta.format === 'png') pipe = pipe.png({ compressionLevel: 9 });
    else if (meta.format === 'webp') pipe = pipe.webp({ quality: 82 });
    else if (meta.format === 'avif') pipe = pipe.avif({ quality: 60 });
    else pipe = pipe.jpeg({ quality: 82, mozjpeg: true });

    const buf = await pipe.toBuffer();
    if (buf.length >= st.size * 0.95) return;                 // 压不下去就别白换一次内容
    await fs.promises.writeFile(p, buf);
  } catch (e) {
    console.warn('[upload] 压缩失败，保留原图:', path.basename(p), e.message);
  }
}

// 在 upload(...) 回调的 err 判断之后调用；qrcode 故意不处理
// 串行处理而不是 Promise.all：宣传图最多 9 张，并发解码大图内存峰值可能上百 MB。
async function compressUploads(req) {
  if (!sharpLib || !req.files) return;
  for (const field of ['image', 'thumb', 'images']) {
    for (const f of (req.files[field] || [])) await compressOneUpload(f);
  }
  // favicon 是首页那排小方块（26px），压到 256 就够清楚，别留着几百 KB 的原图
  for (const f of (req.files.favicon || [])) await compressOneUpload(f, 256);
}

