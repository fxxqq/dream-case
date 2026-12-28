// ---------- 全站置顶横幅广告位（2026-12-07）----------
// 独立于站头的顶部通栏：和上面的「游客公告条」是两套东西——那个在内容区、只给游客；
// 这条在最顶端、登录/游客都可见，服务端直出避免首屏抖动。数据驱动，换内容改 JSON 或走后台。
// 关闭状态按 key 记在访客本机 localStorage（跨页面、跨登录态），同 key 只留一条。
let topBanners = readJSON('top-banner.json', []);
if (!Array.isArray(topBanners)) topBanners = [];
function saveTopBanners() { writeJSON('top-banner.json', topBanners); }
function upsertTopBanner(item) {
  const k = String((item && item.key) || '').trim() || ('tb-' + Date.now().toString(36));
  const clean = {
    key: k,
    badge: String((item && item.badge) || '').trim().slice(0, 12),
    title: String((item && item.title) || '').trim().slice(0, 80),
    text: String((item && item.text) || '').trim().slice(0, 200),
    cta: String((item && item.cta) || '去看看').trim().slice(0, 12),
    link: noticeLinkOf(String((item && item.link) || '').trim()),
    active: (item && item.active) !== false,
    // 2026-12-08：点过按钮就不再展示（默认关，行为和以前一样：只有手动关掉才 30 天不显示）。
    // 开关开时，访客点了 CTA 就在他本机按 key 记一条「已点过」，之后所有页面都不再挂这条。
    hideAfterClick: !!(item && item.hideAfterClick),
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    createdAt: new Date().toISOString()
  };
  const i = topBanners.findIndex(n => n && n.key === k);
  if (i >= 0) { clean.createdAt = topBanners[i].createdAt || clean.createdAt; topBanners[i] = clean; }
  else topBanners.unshift(clean);
  saveTopBanners();
  return clean;
}
// 横幅曝光/点击统计（2026-12-07，2026-12-08 补点击 UV）：曝光按「key+出口IP+当天」去重——刷新不重复计、
// 同一天同一出口只算 1 个曝光人数（views，本来就是 UV）；clicks 一直是点击次数（PV），
// 新增 clickUv 按同一把尺子（出口 IP + 当天）记点击人数。跨天再来算新的人，不冒充跨天去重。
// 老横幅没有点击人明细，只显示次数，不回补。
// 去重集合只存当天且不落盘：重启最多让当天已计过的出口多计 1 次，不值得为它存 IP 明细。
// 打点是高频小写入：内存累积、15 秒批量落一次盘（unref 不阻碍进程退出）。
let topBannerStats = readJSON('top-banner-stats.json', {});
if (!topBannerStats || typeof topBannerStats !== 'object' || Array.isArray(topBannerStats)) topBannerStats = {};
let tbStatsTimer = null;
function saveTopBannerStats() { writeJSON('top-banner-stats.json', topBannerStats); }
function saveTopBannerStatsSoon() {
  if (tbStatsTimer) return;
  tbStatsTimer = setTimeout(() => { tbStatsTimer = null; saveTopBannerStats(); }, 15000);
  if (tbStatsTimer.unref) tbStatsTimer.unref();
}
function tbStatOf(key) {
  // 2026-12-08：新字段只在新建统计时给齐全，老记录靠读取时的 || 0 兜底，不改历史数字。
  if (!topBannerStats[key]) topBannerStats[key] = { views: 0, clicks: 0, clickUv: 0, updatedAt: '' };
  return topBannerStats[key];
}
let tbViewSeen = new Set();
let tbViewSeenDay = '';
function tbViewOnce(key, ip) {
  const day = new Date().toISOString().slice(0, 10);
  if (day !== tbViewSeenDay) { tbViewSeen.clear(); tbViewSeenDay = day; }
  const tag = key + '|' + ip;
  if (tbViewSeen.has(tag)) return false;
  tbViewSeen.add(tag);
  return true;
}
// 点击人数跟曝光人数用同一套去重（IP + 当天），另开一个集合，免得「看过」把「点过」顶掉。
let tbClickSeen = new Set();
let tbClickSeenDay = '';
function tbClickOnce(key, ip) {
  const day = new Date().toISOString().slice(0, 10);
  if (day !== tbClickSeenDay) { tbClickSeen.clear(); tbClickSeenDay = day; }
  const tag = key + '|' + ip;
  if (tbClickSeen.has(tag)) return false;
  tbClickSeen.add(tag);
  return true;
}
function trackTopBanner(key, type, ip) {
  if (type !== 'view' && type !== 'click') return false;
  const s = tbStatOf(key);
  if (type === 'view') {
    if (!tbViewOnce(key, ip)) return true;
    s.views++;
    s.updatedAt = new Date().toISOString();
  } else {
    s.clicks = (s.clicks || 0) + 1;
    if (tbClickOnce(key, ip)) s.clickUv = (s.clickUv || 0) + 1;
    s.updatedAt = new Date().toISOString();
  }
  saveTopBannerStatsSoon();
  return true;
}
// 同上：被 seed*GuestOnce 补回来的游客条也一并清掉，免得下次重启又挂上去。
(function cleanupResurrectedGuestNotices() {
  const keys = legacyRecalledKeys();
  if (!keys.length) return;
  const before = guestNotices.length;
  guestNotices = guestNotices.filter(n => !(n && keys.includes(n.key)));
  if (guestNotices.length !== before) {
    saveGuestNotices();
    console.log('[notices] 已清理撤回后复活的游客公告条');
  }
})();
function upsertGuestNotice({ key, title, text, link }) {
  const k = String(key || '').trim() || 'gn-' + Date.now().toString(36);
  const item = {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    key: k,
    title: String(title || '').slice(0, 60),
    text: String(text || '').slice(0, 300),
    link: noticeLinkOf(link),
    active: true,
    createdAt: new Date().toISOString()
  };
  const i = guestNotices.findIndex(n => n && n.key === k);
  if (i >= 0) { item.createdAt = guestNotices[i].createdAt; guestNotices[i] = item; }
  else guestNotices.unshift(item);
  saveGuestNotices();
  return item;
}
// 编年史公告补发到游客通道：key 去重，重启不重复
function seedChronicleGuestOnce() {
  if (systemNoticeSuppressed('chronicle-announce-1')) return;
  if (guestNotices.some(n => n && n.key === 'chronicle-announce-1')) return;
  guestNotices.unshift({
    id: 'chronicle-guest-1',
    key: 'chronicle-announce-1',
    title: '「造梦编年史」上线了',
    text: '从第一位造梦者到今天，站里发生的事都记在这条时间线上了：第一批作品、第一批被采纳的建议、第一批被点亮的人。点开看看，你出现在哪一天。',
    link: CHRON_URL,
    active: true,
    createdAt: new Date().toISOString()
  });
  saveGuestNotices();
  console.log('[notices] 编年史公告已补发到游客公告条');
}

// ---------- 广告位定义 ----------
// 广告位（位置）是写死在前端页面里的固定空位，后台只能选择「把这支广告挂到哪个位置」，
// 这样版式可控，不会因为运营乱挂把页面撑坏。key 必须和 index.html 里的 data-ad-slot 一致。
// platform 字段只是给后台展示用的标记（web = 网页端，mini = 小程序端），后端逻辑不区分。
const AD_SLOTS = [
  { key: 'home-top', name: '首页顶部横幅', where: '首页首屏，作品数据条（627 件作品那条）正上方', size: '建议 1400 × 280' },
  { key: 'spotlight', name: '梦友推荐·点亮一天', where: '首页右栏（作品列表右侧）的「梦友推荐」区域', size: '卡位 · 用作品封面' },
  { key: 'list-first', name: '首页第一格', where: '首页作品列表第一张卡（置顶作品之后）', size: '卡位 · 用作品封面' },
  // 首屏叠层卡（2026-11-26）：桌面首屏右列那叠作品卡，付费自荐位和免费内容共用同一个展示位。
  // 与 list-first 分开——那边是信息流第一格，这里是首屏右列的叠层轮播，视觉和口径都不一样。
  { key: 'hero', name: '首屏叠层卡', where: '首页首屏右列叠层轮播（桌面端）', size: '卡位 · 用作品封面' },
  { key: 'home-bottom', name: '首页列表底部', where: '作品列表末尾、加载更多上方', size: '建议 1400 × 240' },
  // 2026-12-07：站长纠正——广告挂「个人主页右侧」，不进日志正文。
  // key 沿用 log-top / log-bottom 是为了让后台已有投放单继续生效，只在展示层把位置挪到右栏；
  // 空位前端自动收起，不占位。只做后台商业广告配置，不开放灯火自助兑换。
  { key: 'log-top', name: '个人主页·右栏上', where: '作者主页右栏、作品数据卡下方', size: '推荐位 · 用作品封面' },
  { key: 'log-bottom', name: '个人主页·右栏下', where: '作者主页右栏、勋章墙下方', size: '推荐位 · 用作品封面' },
  // 每日之星档案页右栏（2026-12-07）：/stars 双栏化后右栏留给商业广告，
  // 整页 SSR、不加载 app.js，所以卡片直接服务端渲染，不走前端 renderAdSlot。
  { key: 'stars-side', name: '每日之星·右栏', where: '每日之星档案页 /stars 右栏（PC 宽屏竖排）', size: '文字卡 · 标题+一句话' },
  // 2026-12-07 站长：右栏商业广告下方再开灯火自荐位（2 盏档）。当晚定稿合成一个位
  // stars-promo，展示跟右栏竖排位同款、并入随机位落点面；AD_SLOTS 条目照常设
  // （redeemSlotView 从这里取 name/where；key 在 REDEEM_SLOT_KEYS 里，不会进商业位下拉）。
  { key: 'stars-promo', name: '每日之星·右栏自荐', where: '每日之星档案页 /stars 右栏、商业广告下方（PC 宽屏竖排）', size: '推荐位 · 文字卡（标题+一句话）' },
  { key: 'detail', name: '作品详情页', where: '详情弹窗右栏、作者名片同列（PC 宽屏竖排）', size: '推荐位 · 用作品封面' },
  // ---- 2026-12-01 整站投放位重设计：rank 大槽拆成四个语义位 + 三个新位 ----
  // 拆分理由：旧 rank 一次购买四处轮展（星梦榜页头/右栏 + 酒馆右栏 + 书架右栏），
  // 作者买的时候不知道自己的横幅会出现在哪，预览也只能画一个模糊弹窗，价值感知差。
  // 拆成独立位后各有各的定价、库存和专属预览，「花多少钱、出现在哪」一目了然。
  // 兼容：老 rank 在投单不迁移（见下方 LEGACY_RANK_SURFACES），在四个面继续按旧口径通配展示。
  // 2026-12-26 站长定：榜单页头通栏已下线；条目保留供后台历史单/报表认名，不再渲染也不再下单
  { key: 'rank-top', name: '榜单·页头通栏', where: '榜单页头下方、榜单列表上方（不占名次）', size: '推荐位 · 用作品封面' },
  { key: 'rank-side', name: '榜单·右栏', where: '榜单页右栏竖排（PC 宽屏）', size: '推荐位 · 用作品封面' },
  { key: 'bar-side', name: '酒馆·右栏', where: '酒馆页右栏竖排、近7日热门上方（PC 宽屏）', size: '推荐位 · 用作品封面' },
  { key: 'cr-side', name: '创作者·右栏', where: '创作者页右栏竖排（PC 宽屏）', size: '推荐位 · 用作品封面' },
  // 合集·右栏（2026-12-24）：合集页 /topics 右侧 300px 侧栏、换个方式逛下方，2 盏档，规则与其它右栏位一致。
  { key: 'topics-side', name: '合集·右栏', where: '合集页右栏竖排、换个方式逛下方（PC 宽屏）', size: '推荐位 · 用作品封面' },
  // 新位（2026-12-01）：酒馆帖子独立页右栏。读具体帖子的人兴趣最集中，是「精准」位。
  { key: 'bar-post', name: '酒馆·帖子右栏', where: '酒馆帖子详情页右栏（PC 宽屏）', size: '推荐位 · 用作品封面' },
  // 发现第一格：和首页第一格同口径的原生作品卡，插在发现页作品网格第一张。
  { key: 'discover-first', name: '发现·第一格', where: '发现页作品网格第一张卡', size: '卡位 · 用作品封面' },
  // 极简版·随便看看第一格（2026-12-21 站长）：极简版首页「随便看看」第一张卡，
  // 只收 iOS / Android 形态作品，按访问设备形态精准推——iPhone 访客看到 iOS 作品、安卓访客看到安卓作品，
  // 方便大家下载 App。与 PC 端 discover-first 是两条独立投放线，各自下单/扣费/统计。
  { key: 'lite-first', name: '极简版·随便看看第一格', where: '极简版首页「随便看看」第一张卡（安卓 / iOS 按设备精准投放，小程序两端通用）', size: '卡位 · 用作品封面' },
  // 一盏（2026-12-03）：发现页第二排随机一格的原生作品卡。与第一格自荐位完全独立，
  // 同页可并存——自荐卡照占第一排，一盏按网格实际列数随机落在第二排某一格。
  { key: 'discover-lamp', name: '一盏·发现第二排', where: '发现页作品网格第二排随机一格', size: '卡位 · 用作品封面' },
  // 发现页顶部一行文字：移动端版式在专栏条下方，PC 在筛选工具栏下方，两处轮展（对齐小程序发现页一行文字位的体验）。
  { key: 'discover-line', name: '发现·顶部一行（已停售）', where: '发现页顶部一行文字（移动端 + PC 工具栏下方，两处轮展）', size: '文字行 · 一行标题' },
  // 旧版合并位（2026-12-01 停止售卖，仅供老单渲染与后台管理）：仍挂在四个面上通配展示。
  { key: 'rank', name: '榜单+酒馆+书架（旧合并位）', where: '旧版合并位：星梦榜页头/右栏 + 酒馆右栏 + 书架右栏', size: '推荐位 · 用作品封面', legacy: true },
  // 页脚友链区徽章位（2026-12-01）：紧邻「新趣集 / CakeGrowth」徽章那一行，跟徽章同形态的小卡。
  // 与 footer（全站页脚通栏，商业位）是两个东西：这里卖的是灯火兑换的产品位，卡面用作品封面 + 标题。
  { key: 'footer-badge', name: '页脚友链区·徽章位', where: '页脚友链区、新趣集与 CakeGrowth 徽章旁（全站每页）', size: '徽章位 · 用作品封面' },
  // 站头置顶横幅（2026-12-09 站长）：页面最顶端的全站通栏，和后台「置顶横幅」共用同一条。
  // 有人投就显示作者作品卡（带「作者自荐」眉标），没投放时回落到后台公告。
  // 与 home-top（首页 Hero 下方横幅，商业位）不是一回事：这条在最顶端、全站每页都有。
  { key: 'top-banner', name: '站头横幅·全站通栏', where: '页面最顶端、站头导航上方（全站每页，登录/游客都可见）', size: '通栏横幅 · 用作品封面 + 标题' },
  { key: 'footer', name: '全站页脚上方', where: '所有页面底部通栏', size: '建议 1400 × 200' },
  // 随机位（2026-12-02）：一次投放，每次下发在 2 盏档的网页端位置里随机落一个面（12-07 起六个面，12-24 起七个面，含合集右栏）。
  // 站长 12-02 二次收紧口径：不是五面同时铺开、也不是下单时就定死某一面，而是每次展示随机挑一个面——
  // 同一份下发数据里这张卡只在一个面出现，刷新/重新拉数据时才换面。
  // 数据和旧的 rank 合并单一模一样——一条广告、一个订单、一份额度，不按面数翻五倍扣费，
  // 退款、统计、后台也都按这一个 key 走。
  // 与旧 rank 的区别：旧 rank 是 12-01 拆分前的历史单、已停售；这个位在售，且各面都是当前在售的独立位。
  { key: 'random-web', name: '随机·2 盏位', where: '2 盏档七个网页端位置随机落一个（榜单右栏 / 酒馆右栏 / 创作者右栏 / 合集右栏 / 作品详情页 / 酒馆帖子右栏 / 每日之星右栏）', size: '跟随落点 · 用作品封面' },
  // 小程序端：位置渲染在 zaomeng-mini 的 components/ad-card，与网页端互不干扰
  { key: 'mini-home-top', name: '小程序·首页顶部横幅', where: '小程序首页筛选栏下方、作品流上方', size: '建议 1080 × 360', platform: 'mini' },
  { key: 'mini-rank', name: '小程序·榜单页顶部', where: '小程序榜单分段栏下方一行（手机屏幕小，渲染成一行文字）', size: '文字行 · 一行标题', platform: 'mini' },
  { key: 'mini-detail', name: '小程序·作品详情页', where: '小程序详情页、评论区上方一行（手机屏幕小，渲染成一行文字）', size: '文字行 · 一行标题', platform: 'mini' },
  // 小程序端「推荐」的四个兑换位：首页第一格是原生作品卡（独占），
  // 榜单 / 发现是小程序里最省地方的一行文字——手机屏幕小，横幅会把内容挤下去。
  // 2026-12-01 起这两处拆开单独卖（对齐网页端 rank 拆分）：各管各的库存和预览，价位沿用原合并槽 3 盏/次。
  { key: 'mini-home-first', name: '小程序·首页第一格', where: '小程序首页作品流第一张卡（独占）', size: '卡位 · 用作品封面', platform: 'mini' },
  { key: 'mini-bar', name: '小程序·酒馆', where: '小程序酒馆页头下方、热搜板上方（每次展示一条）', size: '卡位 · 用作品封面', platform: 'mini' },
  { key: 'mini-rank-line', name: '小程序·榜单一行文字', where: '小程序榜单分段栏下方（一行文字）', size: '文字行 · 一行标题', platform: 'mini' },
  { key: 'mini-feat-line', name: '小程序·发现一行文字', where: '小程序发现页顶部、平台/分类筛选下方（一行文字）', size: '文字行 · 一行标题', platform: 'mini' },
  // 拆分前的合并位：老订单/老广告继续在两处轮展，不再挂新内容
  { key: 'mini-line-combined', name: '小程序·一行文字（旧合并位）', where: '榜单分段栏下方 + 发现页顶部（历史投放两处轮展）', size: '文字行 · 一行标题', platform: 'mini', legacy: true }
];
const AD_SLOT_KEYS = AD_SLOTS.map(s => s.key);
if (!Array.isArray(ads)) ads = [];
// 广告形式：image = 图文（图片铺底），text = 纯文字卡片。老数据没有 kind 的按有没有图推断
ads.forEach(a => { if (a && a.kind !== 'image' && a.kind !== 'text') a.kind = a.image ? 'image' : 'text'; });
// 同订单口径：拆分前买的合并槽迁到 mini-line-combined，榜单/发现两面继续展示；新广告按各自位挂。
let miniAdMigrated = false;
ads.forEach(a => {
  if (!miniLineOfOld(a)) return;
  a.slot = 'mini-line-combined';
  a.miniSplitDone = true;
  miniAdMigrated = true;
});
if (miniAdMigrated) saveAds();

// ---------- 积分兑换广告位（展示 + 点击双计费） ----------
// 计费：按位置的单价预扣（展示包 + 点击包各自定价），投放时按次扣额度。
// 卡片内容（标题/简介/封面）只能取自自己名下、已过审的站内作品，不用人工审稿；
// 点击去向二选一：默认开作品详情页；也可以填一个自己的链接（落地页/下载页/上架页），
// 卡上会明示「打开链接 ↗」、新标签打开并带 nofollow sponsored，只认 http/https。
//
// 【外链定价：外链点击单价 = 站内点击单价 × 2】
//   站内点击只是把人带进本站的作品详情页；外链点击是把访客直接带离本站、送到你指定的页面，
//   对投放者的价值明显更高，翻倍定价既拉开差距、又不至于贵到没人愿意试。曝光单价不变
//   （卡片长得一样，曝光价值相同）。外链订单的 clickPoints 在下单时锁的是外链价，退款同口径。
//
// 【外链只能买点击包，不能拿曝光包搭外链】
//   曝光包按「被看到」计费，点击只计数、不扣额度（没有 clickLeft 就没有点击计价），
//   所以「曝光包 + 外链去向」等于让外链跳转免费——买曝光包的人白拿了本该按外链价
//   （站内点击 ×2）买的外链流量，
//   和上面的翻倍定价直接打架，平台还白白把人送出站。所以：外链去向必须买点击包，这里硬性拒单。
//   （站内详情页去向不受影响：点击只把人留在站里看作品，不额外收费无所谓。）
//
// 几个位置的性质不一样，配置也分开：
//   detail     —— 详情页横幅：同一个位置可以同时挂多条（前端每次随机挑一条），不独占
//   rank       —— 榜单页顶部横幅：同上，多条随机挑一条。放在榜单列表之外、带「推荐」角标，
//                 不占名次编号——榜单是按数据排的客观名次，付费推广不能混进排名里
//   list-first —— 首页第一格：一张卡，库存只有 1，必须「独占 + 排队」，否则两条宣传卡会一起糊在信息流顶部
// 非独占位的 maxActive 是「同一用户全局在投上限」，不是单个位置的库存，几个位置保持一致。
// 2 → 3 → 5（2026-11-14 站长定 5）：让一个作者能同时推 5 件作品、五个位置都能占上
// （手里灯火有去处，也愿意多攒），位置上不设容量上限，谁来都能投，不会因为别人占了就排队。
//
// 【定价口径（2026-11-29 点击价按位重定）：单价必须是整数盏/次，showViews 恒为 1】
//   按次扣额度、撤下退剩余次数 × 单价，单价整数 → 退款天然是整数盏，不会出现 12.5 这种数。
//   一盏 = 一次曝光 = 一次有效分享来访（SHARE_VISIT_POINTS=1），作者挣来的曝光和买来的曝光同价，
//   好讲、好算、不会因为零头出现「多退半盏 / 少退半盏」的争议。
//   曝光单价按端、按位置分层：网页基准 1 盏/次、小程序黄金位 4 盏/次（真机全屏、打开即目标用户，
//   含金量高一档）；同一端内首页第一格是黄金位（每个进首页的人第一眼看到的就是它）收基准 3 倍，
//   榜单/发现一行字收 3 盏/次（2026-12-01 拆分后各算各位，不再两处打包），详情页是页面最深处、
//   曝光少但都是真在挑作品的人，收基准价——它的价值在精准，不在量。
//   点击价 = 曝光价 × 30（2026-11-12 站长定档）：一个点击值 30 次曝光，所以
//   网页 30 / 60 / 90，小程序 60 / 60 / 90 / 120；网页外链再 ×2（60 / 120 / 180）。
//   为什么必须跟着曝光分层走（原来一刀切 30 是错的）：曝光 1/2/3 分层、点击却统收 30，
//   等于「曝光越贵的位置点击越便宜」——首页第一格卖 30 盏/点击、详情页也卖 30，
//   所有人都会去挤首页（单价一样、位置更好），详情和榜单的点击包卖不动，队列被打爆。
//   按 ×30 定完，各位置的打平点击率统一是 1/30 = 3.3%，和线上实测（详情 2.0 / 首页格 2.7 /
//   榜单+酒馆 4.1 / 小程序首页 2.8）同一量级：曝光包/点击包谁更省，取决于该位的实际 CTR，
//   不再取决于位置贵不贵——作者自己就能算，不用背规则。
//   CTR 会漂：以后调价先看后台「兑换总览」的位置点击率，别拍脑袋。
//
// 「首页第一格」的刚发布提醒：首页默认排序是「最新发布」，刚上传的作品本来就排在置顶作品之后第一张，
// 正好是 list-first 这个位置要占的地方——这时买第一格，多出来的主要是一张「推荐」角标，不是位置。
// 所以刚发布的作品买这两位时先劝一句（不硬拦，灯火是作者自己的），前端弹一次确认，
// 用户点「仍然要投」再带 ackFresh 下单。新鲜期口径放这里，前后端不各写一份。
const PROMO_FRESH_HOURS = 12;              // 作品发布后多少小时内买「首页第一格」会先提醒
const REDEEM_SLOTS = [
  // 随机位（2026-12-02 站长定，同日二次收紧口径）：在 2 盏这行最前面加一个「随机」，投一次，
  // 每次展示在若干个 2 盏位里随机落一个面（不是全部面同时铺，也不是下单时定死某一面；
  // 2026-12-07 起为六个面，并入每日之星右栏自荐；2026-12-24 起七个面，再并入合集右栏 topics-side）。
  // 单价/档位与 2 盏档其他位完全一致，不额外收钱——买家拿到的是各面的平均流量，
  // 不是某一个面的确定位置；想要固定位置就选具体位。
  // 实现：一条广告一份额度，visibleAdsFor 每次下发为它抽一个落点、只在那个面进池，
  // 前端 adMatchesSlot 认这个落点（不再多面通配）；刷新/重新拉数据时落点可能换。
  {
    key: 'random-web', name: '随机·2 盏位', where: '2 盏档七个网页端位置随机落一个',
    showViews: 1, showPoints: 2, clickPoints: 60, extClickPoints: 120,
    showPacks: [50, 100, 200], clickPacks: [10, 20, 50], showMax: 1000, clickMax: 100,
    exclusive: false, maxActive: 5, maxQueued: 0,
    note: '一次投放，作品卡每次展示时在榜单右栏 / 酒馆右栏 / 创作者右栏 / 合集右栏 / 作品详情页 / 酒馆帖子右栏 / 每日之星右栏这七个位置里随机落一个；同一时刻只在一个面出现，刷新后可能换位置 · 只扣一份灯火 · 兑换后 10 分钟内你这边会优先展示自己那条，方便确认效果（自己看不扣灯火）'
  },
  // 2026-12-02 站长定：作品详情页从 1 盏档挪到 2 盏档，和三个右栏精准位同价——
  // 投放页位置胶囊按单价自动分行，改默认值后卡片自然落到「2 盏」那一行；
  // 外链点击价跟着站内 ×2 的老口径一起调，别让 detail 一位破坏倍数关系。老单已锁价不受影响。
  {
    key: 'detail', name: '作品详情页', where: '详情弹窗右栏、作者名片同列（PC 宽屏竖排）',
    showViews: 1, showPoints: 2, clickPoints: 60, extClickPoints: 120,
    showPacks: [50, 100, 200], clickPacks: [10, 20, 50], showMax: 1000, clickMax: 100,
    exclusive: false, maxActive: 5, maxQueued: 0,
    note: '多条同时投放，每次随机展示一条，各家机会均等 · 兑换后 10 分钟内你这边会优先展示自己那条，方便确认效果（自己看不扣灯火）'
  },
  // ---- 2026-12-01 整站投放位重设计：rank 拆成的四个语义位 ----
  // 星梦榜页头通栏：留给站外广告投放，不开放个人作品用灯火自助投。
  // 2026-12-01 站长定：以后这个面走商业广告，个人投放位里直接不出现。
  // legacy + offSale 双保险：不进购买选项、下单接口也拦；定义留着给老单渲染/退款/后台统计认。
  {
    key: 'rank-top', name: '榜单·页头通栏', where: '榜单页头下方、榜单列表上方（不占名次）',
    legacy: true, offSale: true,
    showViews: 1, showPoints: 3, clickPoints: 90, extClickPoints: 180,
    showPacks: [50, 100, 200], clickPacks: [10, 20, 50], showMax: 1000, clickMax: 100,
    exclusive: false, maxActive: 5, maxQueued: 0,
    note: '横幅出现在榜单页头下方、榜单列表之外，不占名次 · 多位投放每次随机展示一条 · 兑换后 10 分钟内你这边会优先展示自己那条，方便确认效果（自己看不扣灯火）'
  },
  // 星梦榜右栏 / 酒馆右栏 / 书架右栏：三个右栏竖排面，规则与旧 rank 相同（多人随机、各占条数），
  // 单价维持旧 rank 的 2 倍基准——位置没变、只是分开卖，已投作者不吃亏、新作者买得明白。
  {
    key: 'rank-side', name: '榜单·右栏', where: '榜单页右栏竖排（PC 宽屏）',
    showViews: 1, showPoints: 2, clickPoints: 60, extClickPoints: 120,
    showPacks: [50, 100, 200], clickPacks: [10, 20, 50], showMax: 1000, clickMax: 100,
    exclusive: false, maxActive: 5, maxQueued: 0,
    note: '竖排卡在榜单页右栏，多位投放每次随机展示一条 · 不占榜单名次 · 兑换后 10 分钟内你这边会优先展示自己那条，方便确认效果（自己看不扣灯火）'
  },
  {
    key: 'bar-side', name: '酒馆·右栏', where: '酒馆页右栏竖排、近7日热门上方（PC 宽屏）',
    showViews: 1, showPoints: 2, clickPoints: 60, extClickPoints: 120,
    showPacks: [50, 100, 200], clickPacks: [10, 20, 50], showMax: 1000, clickMax: 100,
    exclusive: false, maxActive: 5, maxQueued: 0,
    note: '竖排卡在酒馆页右栏，多位投放每次随机展示一条 · 不占想法排序 · 兑换后 10 分钟内你这边会优先展示自己那条，方便确认效果（自己看不扣灯火）'
  },
  {
    key: 'cr-side', name: '创作者·右栏', where: '创作者页右栏竖排（PC 宽屏）',
    showViews: 1, showPoints: 2, clickPoints: 60, extClickPoints: 120,
    showPacks: [50, 100, 200], clickPacks: [10, 20, 50], showMax: 1000, clickMax: 100,
    exclusive: false, maxActive: 5, maxQueued: 0,
    note: '竖排卡在创作者页右栏，多位投放每次随机展示一条 · 兑换后 10 分钟内你这边会优先展示自己那条，方便确认效果（自己看不扣灯火）'
  },
  // 合集·右栏（2026-12-24）：合集页 /topics 右栏，2 盏档，与其它右栏位同价同规则，也并入随机位落点面。
  {
    key: 'topics-side', name: '合集·右栏', where: '合集页右栏竖排、换个方式逛下方（PC 宽屏）',
    showViews: 1, showPoints: 2, clickPoints: 60, extClickPoints: 120,
    showPacks: [50, 100, 200], clickPacks: [10, 20, 50], showMax: 1000, clickMax: 100,
    exclusive: false, maxActive: 5, maxQueued: 0,
    note: '竖排卡在合集页右栏，多位投放每次随机展示一条 · 不占合集排序 · 兑换后 10 分钟内你这边会优先展示自己那条，方便确认效果（自己看不扣灯火）'
  },
  // 酒馆帖子右栏（2026-12-01 新位）：读具体帖子的人兴趣最集中，属「精准」位，定价与三个右栏同档。
  {
    key: 'bar-post', name: '酒馆·帖子右栏', where: '酒馆帖子详情页右栏（PC 宽屏）',
    showViews: 1, showPoints: 2, clickPoints: 60, extClickPoints: 120,
    showPacks: [50, 100, 200], clickPacks: [10, 20, 50], showMax: 1000, clickMax: 100,
    exclusive: false, maxActive: 5, maxQueued: 0,
    note: '竖排卡在酒馆帖子详情页右栏，看帖子的人兴趣最集中 · 多位投放每次随机展示一条 · 兑换后 10 分钟内你这边会优先展示自己那条，方便确认效果（自己看不扣灯火）'
  },
  // 每日之星右栏三个自荐位（2026-12-07 站长）：2 盏档，和三个右栏精准位同价同计费口径。
  // 一位一张卡，多位投同一个位时每次进页面随机挑一条；自己看不扣灯火（trackAdShow 里按作品作者过滤）。
  // 不做「10 分钟本机优先」承诺：/stars 是 SSR 页，不走 app.js 的本机预览标记。
  // 23:2x 站长看投放页后改口径「跟榜单/酒馆/详情页那些规则一样」：三固定位合成一个位
  // stars-promo，展示改成右栏竖排同款（在投的一起摆出），并加入 RANDOM_WEB_SURFACES
  // 成为随机位第 6 个落点面。原 stars-side-1/2/3 上线半小时零投放，直接下线不做老单兼容。
  {
    key: 'stars-promo', name: '每日之星·右栏自荐', where: '每日之星档案页 /stars 右栏、商业广告下方（PC 宽屏竖排）',
    showViews: 1, showPoints: 2, clickPoints: 60, extClickPoints: 120,
    showPacks: [50, 100, 200], clickPacks: [10, 20, 50], showMax: 1000, clickMax: 100,
    exclusive: false, maxActive: 5, maxQueued: 0,
    note: '竖排卡在每日之星档案页 /stars 右栏、商业广告下方，在投的卡一起竖排展示 · 也是「随机位」的落点面之一 · 看每日冠军日历的人会顺手看到 · 自己看不扣灯火'
  },
  // 发现页第一格（2026-12-01 新位）：与首页第一格同价的黄金位，同口径（5 条在投、一次一条、自选期限）。
  {
    key: 'discover-first', name: '发现·第一格', where: '发现页作品网格第一张卡',
    showViews: 1, showPoints: 3, clickPoints: 90, extClickPoints: 180,
    showPacks: [50, 100, 200], clickPacks: [10, 20, 50], showMax: 1000, clickMax: 100,
    exclusive: false, maxActive: 5, maxQueued: 5,
    daysPick: true, maxDays: 14,
    onePerView: true,
    freshHours: PROMO_FRESH_HOURS,
    note: '同时最多 5 条在投，每次进页面随机展示一条、浏览期间不切换；投放期限可选 1-14 天，到期没投完按原价退回'
  },
  // 极简版·随便看看第一格（2026-12-21 站长）：极简版首页「随便看看」第一张卡，4 盏/次曝光（对齐小程序首页第一格黄金位）。
  // 只收移动可用形态作品（2026-12-22 站长：小程序也能投，保存图片扫码很方便）——iOS / Android / 小程序；
  // Web / 桌面件投进来给手机访客看没落点，仍不收。
  // 下发时按访问设备形态精准匹配：iPhone 访客优先 iOS 作品、安卓访客优先安卓作品，小程序两端通用（两类都算命中）；
  // 电脑访问两端 + 小程序都算。上架前先过形态闸（下单校验 + 面板过滤）。
  // 一次一条、浏览期间不切换、5 条在投、1-14 天自选，与 discover-first 同口径，两条线独立。
  {
    key: 'lite-first', name: '极简版·随便看看第一格', where: '极简版首页「随便看看」第一张卡（安卓 / iOS 按设备精准投放，小程序两端通用）',
    showViews: 1, showPoints: 4, clickPoints: 120, extClickPoints: 240,
    showPacks: [20, 50, 100], clickPacks: [10, 20, 50], showMax: 500, clickMax: 100,
    exclusive: false, maxActive: 5, maxQueued: 5,
    daysPick: true, maxDays: 14,
    onePerView: true,
    allowedTypes: ['iOS', 'Android', '小程序'],   // 只收这三种形态的作品；下单校验 + 投放面板都读它
    deviceTargeted: true,                // 下发按设备形态精准匹配（iOS 机看 iOS 作品 / 安卓机看安卓作品 / 小程序两端通用）
    note: '作品卡出现在极简版首页「随便看看」第一张卡 · 只收 iOS / Android / 小程序 形态的作品，安卓 / iOS 按设备精准投放：安卓手机访客看到 Android 作品、iPhone / iPad 访客看到 iOS 作品，小程序两端都展示（保存图片扫码打开很方便） · 同时最多 5 条在投，每次进页面随机展示一条、浏览期间不切换 · 投放期限 1-14 天，到期没投完按原价退回'
  },
  // 一盏（2026-12-03 站长定，全量开放）：发现页第二排随机一格。与「发现·第一格」自荐位并存，
  // 各自独立下单/扣费/统计；第一格有自荐卡时，一盏仍按网格实际列数落在第二排，不挤第一排。
  // 曝光 1 盏/次、点击 30 盏/次（外链 ×2 = 60），沿用全站「点击价 = 曝光价 ×30」的口径。
  // 卡片做成正常作品卡（可点赞收藏、点详情），但不带「自荐」角标——站长明确不要展示自荐标识。
  // 2026-12-04 站长：一次只随机展示 1 件作品、多人同投也只挑 1 条，曝光积累慢；位置卡说明里必须写明，别让作者误以为同屏多条。
  {
    key: 'discover-lamp', name: '一盏·发现第二排', where: '发现页作品网格第二排随机一格',
    showViews: 1, showPoints: 1, clickPoints: 30, extClickPoints: 60,
    showPacks: [50, 100, 200], clickPacks: [10, 20, 50], showMax: 1000, clickMax: 100,
    exclusive: false, maxActive: 5, maxQueued: 5,
    onePerView: true,   // 一次只显一条：多条在投时进页面随机挑一条，浏览期间不切换
    note: '作品卡随机出现在发现页第二排的某一格，第一格有自荐卡时照常在第二排露出 · 每次进页面只随机展示 1 件作品，多人同投也只挑 1 条、浏览期间不切换 · 同屏不会并排出现多条，曝光积累会比较慢 · 到期没投完按原价退回'
  },
  // 发现页顶部一行（2026-12-01 新位）：一行文字，移动端 + PC 两处轮展，对齐小程序发现页一行文字位的定价与形态。
  {
    key: 'discover-line', name: '发现·顶部一行', where: '发现页顶部一行文字（移动端 + PC 工具栏下方，两处轮展）',
    // 2026-12-01 站长定：一行文字不作为推广位出售。定义保留给老单/后台统计认，
    // 但不进购买选项（legacy + offSale 双保险），下单接口也不再认这个 key。
    legacy: true, offSale: true,
    showViews: 1, showPoints: 3, clickPoints: 90, extClickPoints: 90,
    showPacks: [20, 50, 100], clickPacks: [10, 20, 50], showMax: 500, clickMax: 100,
    exclusive: false, maxActive: 5, maxQueued: 0,
    note: '一行文字，移动端在专栏条下方、PC 在筛选工具栏下方，两处都展示 · 多位投放每次随机一条，各家机会均等'
  },
  // 页脚友链区徽章位（2026-12-03 站长改口径）：单档 6000 盏 / 30 天，开放个人投放。
  // 仍是按次扣费（1 盏/次），6000 次曝光是买到的额度、30 天是这单最多挂多久；
  // 固定档位和期限由服务端兜底，接口传别的值也按这一档一价处理（避免同一位出现两种价）。
  // 同日站长加 6 折：原价 10000 盏记在 originalPack，展示端据此算折扣/划线价；
  // 后台若通过 promo-price.json 改 showPacks，折扣会跟着重算，不用再改前端文案。
  // 对应 ¥60/30 天（1 元 = 100 盏），/ads 刊例同步按 30 天档展示。
  {
    key: 'footer-badge', name: '页脚友链区·徽章位', where: '页脚友链区、新趣集与 CakeGrowth 徽章旁（全站每页）',
    showViews: 1, showPoints: 1, clickPoints: 30, extClickPoints: 60,
    showPacks: [1500, 6000], clickPacks: [10, 20, 50], showMax: 6000, clickMax: 100,
    // 2026-12-09 站长：页脚徽章位从「固定 30 天单档」改成「一周 / 一个月」两档可选。
    // 档位即包段：1500 盏 = 7 天，6000 盏 = 30 天；天数跟着档位走，不再单独选。
    // 原价按同比例给（7 天 2500、30 天 10000），两档都维持原有 6 折。
    originalPacks: [2500, 10000],
    fixedPack: true, viewOnly: true,   // 只卖曝光包，点击档只是历史字段留着给老单/后台看
    packDays: [7, 30],                 // 与 showPacks 一一对应：选哪档就挂多少天
    // 2026-12-09 站长：6 折标成「限时」促销，折扣角标统一由 saleTag 拼接（前端只看这个字段，不写死文案）
    saleTag: '限时',
    exclusive: false, maxActive: 5, maxQueued: 0,
    daysPick: false, defaultDays: 30, maxDays: 30, fixedDays: true,
    note: '小卡出现在页脚友链区、和新趣集/CakeGrowth 徽章并排，全站每页都有 · 两档可选：1500 盏 = 1500 次曝光，7 天有效（限时 6 折，原价 2500 盏）；6000 盏 = 6000 次曝光，30 天有效（限时 6 折，原价 10000 盏）· 按次扣费，几位作者就并几枚，和固定徽章一样常驻，不轮换 · 到期没投完按原价退回'
  },
  // 站头置顶横幅（2026-12-09 站长）：最顶端全站通栏，和后台「置顶横幅」共用同一条。
  // 有人投就显示作者作品卡（带「作者自荐」眉标），没投放时回落到后台公告。
  // 2026-12-09 晚改口径：**独占位**——同一时刻只挂一条，后面的人下单进队列排队，
  // 前一单到期/撤下/投完后自动接上队头（exclusive 的扶正逻辑见 promoteQueued）。
  // 独占 100% 命中，价格因此上调：原价 15000 / 50000，限时 6 折 = 9000 盏 / 7 天、30000 盏 / 30 天。
  // maxQueued 必须 > 0：exclusive 的下单闸是「我在这个位已有 maxActive 条在投 or 已有 maxQueued 条排队」，
  // 填 0 会让 0 >= 0 恒真，谁都下不了单。给 1 = 同一人最多「1 条在投 + 1 条排队」，防止一个人占满队列。
  {
    key: 'top-banner', name: '站头横幅·全站通栏', where: '页面最顶端、站头导航上方（全站每页，登录/游客都可见）',
    showViews: 1, showPoints: 1, clickPoints: 60, extClickPoints: 120,
    showPacks: [9000, 30000], clickPacks: [10, 20, 50], showMax: 30000, clickMax: 100,
    originalPacks: [15000, 50000],
    fixedPack: true, viewOnly: true,
    packDays: [7, 30],
    saleTag: '限时',
    exclusive: true, maxActive: 1, maxQueued: 1,
    onePerView: true,
    daysPick: false, defaultDays: 30, maxDays: 30, fixedDays: true,
    note: '你的作品出现在页面最顶端的全站通栏（登录/游客都可见）· 独占一条：同一时刻只有你在上面，后来的人排队等 · 两档可选：9000 盏 = 9000 次曝光，7 天有效（限时 6 折，原价 15000 盏）；30000 盏 = 30000 次曝光，30 天有效（限时 6 折，原价 50000 盏）· 按次扣费，排队等待不计天数、随时可取消全额退回 · 没人投时这里显示站内公告 · 到期没投完按原价退回'
  },
  // 旧版合并位（2026-12-01 起停止售卖）：只留定义不删——老单渲染、退款口径、后台管理都还要认它。
  // 购买入口已由 REDEEM_SALE_KEYS 过滤掉，下单接口选它会落到默认位。
  {
    key: 'rank', name: '榜单 + 酒馆顶部（旧合并位）', where: '榜单页右栏 + 酒馆页头下方（两处轮展）', legacy: true,
    showViews: 1, showPoints: 2, clickPoints: 60, extClickPoints: 120,
    showPacks: [50, 100, 200], clickPacks: [10, 20, 50], showMax: 1000, clickMax: 100,
    exclusive: false, maxActive: 5, maxQueued: 0,
    note: '旧版合并位（已停止售卖）：在投老单继续在榜单页头/右栏、酒馆右栏、书架右栏通配展示'
  },
  // 首页第一格：同时最多 5 条在投，但一次只显示一条（2026-11-11 站长拍板：不做自动轮播切换）。
  // 每次进页面随机挑一条（各家机会均等，与详情/榜单位同口径）；访客关掉当前条后从剩下的里再随机补一条。
  // 一单最多能挂多久直接决定后面排队的人等多久：
  // 所以这个位单独放权给作者自己选，1-14 天（daysPick + maxDays），从「真正开始投放」那一刻起算——
  // 排队期间等待不算天数（2026-11-15 站长拍板：7 → 14，短了投不完，长一点曝光节奏也好排）。
  // 注意：天数只改「这单能挂多久」，不改「按次扣费」——到期没投完的照样按原价退回余额，
  // 所以选短了不亏灯火，只是把位置更早让出来。
  // 一次只显 1 条意味着每位投放者约分到 1/人数 的进页面流量（原独占时 100% 命中），单价口径维持不变，
  // 仅曝光被均分——若日后觉得不划算可再议价。
  {
    key: 'list-first', name: '首页第一格', where: '首页作品列表第一张卡（置顶作品之后）',
    showViews: 1, showPoints: 3, clickPoints: 40, extClickPoints: 80,
    showPacks: [50, 100, 200], clickPacks: [10, 20, 50], showMax: 1000, clickMax: 100,
    exclusive: false, maxActive: 5, maxQueued: 5,
    daysPick: true, maxDays: 14,      // 作者自选投放期限，最长 14 天
    onePerView: true,                 // 一次只显 1 条、浏览期间不切换（每次进页面随机挑一条）
    freshHours: PROMO_FRESH_HOURS,   // 刚发布的作品本来就顶在这儿，买之前先劝一句
    note: '同时最多 5 条在投，每次进页面随机展示一条、浏览期间不切换；投放期限可选 1-14 天，到期没投完按原价退回'
  },
  // 首屏叠层卡（2026-11-26）：曝光价和首页第一格同（3 盏/曝光），点击价按实测 60 盏
  // （11-29 从 90 下调；只有 4 个点击，比首页格的 40 保守一档，样本够了再重算），
  // 但展示位在首屏右列那叠卡里，跟免费的高光榜前 20 / CPA 作品混在一起等概率轮播。
  // 非独占：多位自荐随机轮展；这里的「等概率」是展示池口径，站长调的升/降权仍生效。
  // 2026-12-22 站长：首页叠层卡展示位已在首屏瘦身 V1 里 CSS 隐藏（08:06 上线），此位不再对外卖。
  // 与 rank-top / discover-line 同口径：legacy + offSale 双保险——推广页不列、下单接口拦、
  // 后台价格表/推荐效果统计也不列；定义保留给在投的 comp 老单渲染到到期、后台历史数据认。
  {
    key: 'hero', name: '首屏叠层卡', where: '首页首屏右列叠层轮播（桌面端，与高光榜前20/企业认证作品一起轮展）',
    legacy: true, offSale: true,
    showViews: 1, showPoints: 3, clickPoints: 60, extClickPoints: 120,
    showPacks: [50, 100, 200], clickPacks: [10, 20, 50], showMax: 1000, clickMax: 100,
    exclusive: false, maxActive: 5, maxQueued: 0,
    daysPick: true, maxDays: 14,
    onePerView: true,
    note: '作品卡出现在首屏右列的叠层轮播里，与高光榜前20作品、企业认证作品一起等概率展示；20 秒换一张，投放期限可选 1-14 天，到期没投完按原价退回'
  },
  // 梦友推荐（2026-12-21 站长改）：从「300 盏买断 24h」改成按曝光从账户余额后扣（3 盏/次）。
  // 规则：同时展示 5 席（与首页右栏 5 条一致），5 席满了排队（队列最多 5 人，FIFO）；
  // 每次扶正后最多展示 24 小时，到点直接结束（不续排，想投重新排队）；
  // 余额不足 3 盏时下一次曝光即下线并扶正下一位。下单不预扣、撤下/到期不退款。
  // 老买断单（2026-12-17~12-21 下的 price=300 单）在启动时打 legacyFlat，继续按 24h 买断跑到到期。
  {
    key: 'spotlight', name: '梦友推荐', where: '首页右栏（作品列表右侧）的「梦友推荐」区域',
    showViews: 1, showPoints: 3, clickPoints: 0,
    showPacks: [1], clickPacks: [], showMax: 1, clickMax: 0,
    walletBilled: true,               // 按次从余额后扣（不预扣）；unit = showPoints（3 盏/次）
    capacity: 5,                      // 同时展示 5 席（首页右栏最多 5 条）
    exclusive: false, maxActive: 1, maxQueued: 5,   // 每人同时最多 1 件；队列上限 5 人
    fixedDays: true, defaultDays: 1, maxDays: 1,
    note: '按曝光从账户余额扣费：每被有效曝光 1 次扣 3 盏灯火 · 同时展示 5 席，5 席满了排队（最多 5 人）· 每次最多点亮 24 小时，到点直接结束 · 余额不足自动下线 · 下单不预扣、撤下/到期不退款'
  },
  // ---- 小程序端（手机）四个兑换位 ----
  // 手机端是真机访问、打开即目标用户，曝光含金量比网页高，再按位置分层：
  // 首页第一格 4（黄金位）、星梦榜/发现页一行字各 3（2026-12-01 拆开卖）、详情页与酒馆 1（页面最深处，精准但量小，
  // 2026-11-12 站长拍板从 2 降到 1：这两位本来就是「顺手多看一眼」的位置，便宜才有人试）。
  // 点击价 11-29 起按实测重定：首页第一格 120→40（曝光包买一个点击实测只要约 19 盏），
  // 详情页 30、酒馆 30 不动，一行文字 90 先不动（13.2% CTR 但只有 26 次计费曝光，埋点存疑）。
  // 旧价 ×30 的毛病见上面总口径：黄金位点击包贵 2~6 倍，根本卖不动。
  // 套餐档位压小（20/50/100 次）：详情位 20 次曝光 = 40 盏，签到 + 分享几天就能试一次，不至于一买就是几百盏把人吓走。
  // 小程序里点开外链只能复制到剪贴板，体验差且容易被判导流，所以这四个位只做「跳站内作品详情页」
  // （internalOnly），extClickPoints 与 clickPoints 同价占位，下单接口对外链直接拒单。
  // 2026-11-06 13:01 随小程序上架一起放开购买（onSale 撤掉，internalOnly 保留）。
  // 要临时收回：给这个位置加回 onSale:false + pendingNote，前端会自动显示「内测中」。
  {
    key: 'mini-home-first', name: '小程序·首页第一格', where: '小程序首页作品流第一张卡',
    showViews: 1, showPoints: 4, clickPoints: 40, extClickPoints: 40,
    showPacks: [20, 50, 100], clickPacks: [10, 20, 50], showMax: 500, clickMax: 100,
    exclusive: false, maxActive: 5, maxQueued: 5,
    daysPick: true, maxDays: 14,      // 和网页首页第一格同口径：作者自选 1-14 天
    onePerView: true,                 // 同上：一次只显 1 条，不自动切换
    internalOnly: true,
    freshHours: PROMO_FRESH_HOURS,   // 同上：小程序首页作品流也是新的在最前
    note: '同时最多 5 条在投，每次进页面随机展示一条、浏览期间不切换；投放期限可选 1-14 天，到期没投完按原价退回'
  },
  // 详情页那一行：页面上最"深"的位置（点进作品的人才看得到），曝光少但都是真在挑作品的人，
  // 所以曝光单价不往上调——它的价值在精准，不在量。
  {
    key: 'mini-detail', name: '小程序·作品详情页', where: '小程序详情页、评论区上方一行',
    showViews: 1, showPoints: 1, clickPoints: 30, extClickPoints: 30,
    showPacks: [20, 50, 100], clickPacks: [10, 20, 50], showMax: 500, clickMax: 100,
    exclusive: false, maxActive: 5, maxQueued: 0,
    internalOnly: true,
    note: '一行文字，多位投放时每次随机展示一条'
  },
  // 2026-12-01 拆分：星梦榜与发现页的一行文字各成一个位（对齐网页端 rank 拆分），
  // 各自有库存、预览和价格面板，不再一次购买两处轮展。价位沿用原合并槽 3 盏/次。
  {
    key: 'mini-rank-line', name: '小程序·榜单一行文字', where: '小程序榜单分段栏下方',
    showViews: 1, showPoints: 3, clickPoints: 90, extClickPoints: 90,
    showPacks: [20, 50, 100], clickPacks: [10, 20, 50], showMax: 500, clickMax: 100,
    exclusive: false, maxActive: 5, maxQueued: 0,
    internalOnly: true,
    note: '一行文字出现在榜单分段栏下方 · 多位投放每次随机一条，各家机会均等 · 兑换后 10 分钟内你这边会优先展示自己那条，方便确认效果（自己看不扣灯火）'
  },
  {
    key: 'mini-feat-line', name: '小程序·发现一行文字', where: '小程序发现页顶部、平台/分类筛选下方',
    showViews: 1, showPoints: 3, clickPoints: 90, extClickPoints: 90,
    showPacks: [20, 50, 100], clickPacks: [10, 20, 50], showMax: 500, clickMax: 100,
    exclusive: false, maxActive: 5, maxQueued: 0,
    internalOnly: true,
    note: '一行文字出现在发现页顶部 · 多位投放每次随机一条，各家机会均等 · 兑换后 10 分钟内你这边会优先展示自己那条，方便确认效果（自己看不扣灯火）'
  },
  // 拆分前的合并位：停止售卖，老单继续在两处轮展、退款按原锁价算
  {
    key: 'mini-line-combined', name: '小程序·一行文字（旧合并位）', where: '星梦榜分段栏下方 + 发现页顶部（历史订单两处轮展）',
    showViews: 1, showPoints: 3, clickPoints: 90, extClickPoints: 90,
    showPacks: [20, 50, 100], clickPacks: [10, 20, 50], showMax: 500, clickMax: 100,
    exclusive: false, maxActive: 5, maxQueued: 0,
    internalOnly: true, legacy: true,
    note: '旧版合并位（已停止售卖）：历史订单继续在榜单和发现页两处展示'
  },
  // 小程序·造梦酒馆：页头下方一张作品推荐卡，手机屏幕一次只展示一条（不并排），
  // 多位投放时随机挑一条，各家机会均等。定位和发现页一致。
  // 2026-11-09 的「临时价 1/3」、11-11 的小程序档 2/60 都已作废：11-12 起是 1/30，11-29 未动。
  {
    key: 'mini-bar', name: '小程序·酒馆', where: '小程序酒馆页头下方、热搜板上方（每次展示一条）',
    showViews: 1, showPoints: 1, clickPoints: 30, extClickPoints: 30,
    showPacks: [20, 50, 100], clickPacks: [10, 20, 50], showMax: 500, clickMax: 100,
    exclusive: false, maxActive: 5, maxQueued: 0,
    internalOnly: true,
    note: '一条作品推荐卡，多位投放时每次随机展示一条'
  }
];
const REDEEM_SLOT_KEYS = REDEEM_SLOTS.map(s => s.key);
// 开放购买的位（排除 legacy：旧 rank 位停止售卖，只剩老单渲染/退款/后台管理还认它）
const REDEEM_SALE_KEYS = REDEEM_SLOTS.filter(s => !s.legacy).map(s => s.key);
// 旧合并单的通配面：rank 拆成四个面、小程序一行文字拆成榜单/发现两面，
// 老单都继续在原来那几处展示，买过两处/四处的人不吃亏。
// 2026-12-26 站长定：榜单页头通栏（rank-top）撤掉，只剩三个右栏面继续承接老单。
const LEGACY_RANK_SURFACES = ['rank-side', 'bar-side', 'cr-side'];
const LEGACY_MINI_LINE_SURFACES = ['mini-rank-line', 'mini-feat-line'];
// 随机位（2026-12-02）覆盖的面：2 盏档的网页端位置。与旧 rank 不同——旧 rank 是停售的历史合并单，
// 这里是当前在售的位，买家明确选「随机」才落这个 key。站长同日二次收紧：一次展示只落其中一个面，
// 不是全部面都进池；落点由 visibleAdsFor 每次下发时抽一次，见 a.randomLanding。
// 2026-12-07 面从五个扩到六个：并入每日之星右栏自荐位（stars-promo，站长拍板「跟榜单/酒馆/详情同规则」）。
// 2026-12-24 面从六个扩到七个：并入合集页右栏 topics-side（同样 2 盏档、同规则）。
const RANDOM_WEB_SURFACES = ['detail', 'rank-side', 'bar-side', 'cr-side', 'topics-side', 'bar-post', 'stars-promo'];
// 一条广告是否属于某个展示面：精确 key 命中，或老合并单命中通配面，或随机位命中本次抽中的落点面。
// 随机位不再对五个面通配——那会让同一张卡一次铺满五处；改成只认 a.randomLanding。
function adMatchesSlot(a, slot) {
  if (!a) return false;
  if (a.slot === slot) return true;
  if (a.slot === 'rank' && LEGACY_RANK_SURFACES.includes(slot)) return true;
  if (a.slot === 'random-web') return a.randomLanding === slot;
  return a.slot === 'mini-line-combined' && LEGACY_MINI_LINE_SURFACES.includes(slot);
}
// 商业广告位（站长后台「广告位」页自己建的运营广告，接付费单用的）：
// 首页顶部/底部横幅、页脚、小程序公告位。2026-11-22 站长定：产品推广位（灯火兑换的那些位子，
// 用户自投和站长代投都是「产品」，同池同规则）与商业位彻底拆开——互不兜底、互不混投。
// 后台只能把广告挂到商业位；产品位只收灯火兑换的单，下发时也按这个口径各走各的。
const COMMERCIAL_SLOT_KEYS = AD_SLOT_KEYS.filter(k => !REDEEM_SLOT_KEYS.includes(k));
// 投放价格后台可配（2026-12-01）：覆盖式配置 data/promo-price.json。
// 默认价仍写在 REDEEM_SLOTS 里（代码即默认值，删配置即回滚），后台只存改过的字段。
// 为什么覆盖式而非整表可配：价格改错是要退灯火的，覆盖式能一眼看出「这个位被改过」，
// 且新增位/新字段没进配置时自动回落代码默认，不会因为后台旧配置缺字段而下单失败。
// 现读现改、不用重启（跟 readAdDisplay 同口径；下单/扣费/退款都走 redeemCfg，老单下单时已锁价不受影响）。
// 白名单只放价格字段——onSale / internalOnly / exclusive 这些是开关，误改会放出不该卖的位，
// 绝不能让后台价格面板碰到。
// 2026-12-09：packDays / originalPacks 也放进来——包段位（页脚徽章、站头横幅）「选哪档挂多少天」
// 和「每档原价」是价格的一部分，只能写死在代码里的话，站长在后台改了档位价就会发现天数还是老值。
// 两个都是与 showPacks 一一对应的数组，所以跟 showPacks / clickPacks 一样走数组校验。
const PROMO_PRICE_FIELDS = ['showPacks', 'packDays', 'originalPacks', 'clickPacks', 'showPoints', 'clickPoints', 'extClickPoints', 'showMax', 'clickMax', 'maxDays', 'flatPrice'];
const PROMO_PRICE_ARRS = ['showPacks', 'packDays', 'originalPacks', 'clickPacks'];
const PROMO_PRICE_LIMITS = {
  showPacks: { min: 1, max: 100000 }, clickPacks: { min: 1, max: 100000 },
  packDays: { min: 1, max: 365 }, originalPacks: { min: 0, max: 100000 },
  showPoints: { min: 1, max: 1000 }, clickPoints: { min: 1, max: 10000 },
  extClickPoints: { min: 1, max: 20000 }, showMax: { min: 1, max: 100000 },
  clickMax: { min: 1, max: 100000 }, maxDays: { min: 1, max: 365 },
  flatPrice: { min: 1, max: 1000000 }   // 梦友推荐·点亮一天的固定价（盏/24h）
};
function readPromoPrice() {
  const raw = readJSON('promo-price.json', null);
  return (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
}
// 把后台覆盖值套到某个位的配置上，返回新对象（不改 REDEEM_SLOTS 本体）。
// 展示（redeemSlotView）和下单/扣费（redeemCfg）都过这一层，两处价格才不会打架。
function effectiveRedeemCfg(c) {
  const over = readPromoPrice()[c.key];
  if (!over || typeof over !== 'object') return c;
  const out = Object.assign({}, c);
  for (const f of PROMO_PRICE_FIELDS) {
    if (!(f in over)) continue;
    const lim = PROMO_PRICE_LIMITS[f];
    if (PROMO_PRICE_ARRS.includes(f)) {
      const arr = over[f];
      if (Array.isArray(arr) && arr.length >= 1 && arr.length <= 4
          && arr.every(v => Number.isInteger(v) && v >= lim.min && v <= lim.max)) {
        out[f] = arr.slice();
      }
    } else if (Number.isInteger(over[f]) && over[f] >= lim.min && over[f] <= lim.max) {
      out[f] = over[f];
    }
  }
  // 自定义上限不能小于最大预设档，否则用户选了预设档反而被下单接口挡掉
  if (out.showMax && out.showPacks && out.showMax < Math.max(...out.showPacks)) out.showMax = Math.max(...out.showPacks);
  if (out.clickMax && out.clickPacks && out.clickMax < Math.max(...out.clickPacks)) out.clickMax = Math.max(...out.clickPacks);
  // 2026-12-09：packDays / originalPacks 与 showPacks 是一一对应的三条平行数组。
  // 站长在后台加/删了一个档位、却只填了「曝光档位」时，这两条会错位——错位的后果是
  // 选某个档算出 undefined 天数再回落成 maxDays，变成「明明买的 7 天档却挂了 30 天」，
  // 而原价错位会让折扣标显示成错的折数。所以档数一变就按原位对齐：
  // 多出来的档沿用最后一档的天数/原价（0 = 不打折），少了的档直接截断。
  if (Array.isArray(out.showPacks) && out.showPacks !== c.showPacks) {
    const n = out.showPacks.length;
    for (const f of ['packDays', 'originalPacks']) {
      if (f in over) continue;   // 后台这一位自己填了这条数组，就按后台的来，别再按老配置对齐
      const base = Array.isArray(c[f]) ? c[f] : [];
      if (!base.length) continue;
      const arr = base.slice();
      while (arr.length < n) arr.push(f === 'packDays' ? (arr[arr.length - 1] || c.defaultDays || 30) : 0);
      out[f] = arr.slice(0, n);
    }
  }
  return out;
}
function redeemCfg(slot) {
  return effectiveRedeemCfg(REDEEM_SLOTS.find(s => s.key === slot) || REDEEM_SLOTS[0]);
}
// 买断位（历史）：2026-12-21 起 spotlight 改成按曝光从余额扣费，不再有新买断位；老单靠 r.legacyFlat 兼容。
function isFlatSlot(slot) { return !!(REDEEM_SLOTS.find(s => s.key === slot) || {}).flat; }
function isWalletSlot(slot) { return !!(REDEEM_SLOTS.find(s => s.key === slot) || {}).walletBilled; }
function isLegacyFlatRedemption(r) { return !!(r && r.legacyFlat); }
function redeemUnitOf(r, slot) {
  const c = redeemCfg(slot || (r && r.slot));
  // 定点投放（2026-12-22）：每曝光加价存在 geoSurcharge（按次从余额扣时同样生效）
  return Math.max(1, Math.round((r && typeof r.showPoints === 'number' ? r.showPoints : c.showPoints) || 3))
    + Math.max(0, Number(r && r.geoSurcharge) || 0);
}
// 梦友推荐按次后扣：从账户余额扣 unit 盏，同一单只维护一条汇总流水（否则每次曝光都 unshift 一条，
// 会把用户最近 60 条其它明细全挤出 SHARE_LOG_MAX）；余额不足返回 false，由调用方下线并扶正队头。
function redeemWalletCharge(r, unit) {
  const rec = shareRecOf(r.userId);
  if ((rec.points || 0) < unit) return false;
  rec.points = Math.max(0, (rec.points || 0) - unit);
  if (!Array.isArray(rec.log)) rec.log = [];
  let e = rec.log.find(x => x && x.kind === 'redeem' && x.walletOrderId === r.id);
  if (e) { e.points = (Number(e.points) || 0) - unit; e.t = Date.now(); }
  else rec.log.unshift({ t: Date.now(), kind: 'redeem', workId: r.workId || '', points: -unit, walletOrderId: r.id });
  if (rec.log.length > SHARE_LOG_MAX) rec.log.length = SHARE_LOG_MAX;
  saveShareSoon();
  return true;
}
// 作品自己登记的产品主页/下载链接（投稿/编辑时填的）：外链推广只允许跳这些地址，
// 跳出去的每个链接都是投稿时过过目的，不接受下单时随手填第三方地址
function workLinksOf(w) {
  const links = w && w.links && typeof w.links === 'object' ? Object.values(w.links) : [];
  const affiliate = affiliateWebLinkOf(w);
  // 返佣作品只允许投到返佣入口，直连主页不进候选，也不能被下单时的“已登记地址”校验放行。
  if (affiliate) {
    const site = String(w && w.site || '').trim();
    const rest = [...links, w && w.link].map(x => String(x || '').trim()).filter(u => u && u !== affiliate && u !== site);
    return [affiliate, ...rest];
  }
  return [w && w.site, ...links, w && w.link].map(x => String(x || '').trim()).filter(Boolean);
}
function workSiteOf(w) { return workLinksOf(w)[0] || ''; }
// 归一化匹配（忽略结尾斜杠和大小写），命中返回登记时的原样地址（广告跳转用它）
function workSiteMatch(w, link) {
  const norm = u => String(u || '').trim().replace(/\/+$/, '').toLowerCase();
  return workLinksOf(w).find(u => norm(u) === norm(link)) || '';
}
// 带形态标签的链接清单（推荐面板「产品主页/下载链接」去向的候选列表）：
// 产品主页在最前（不与形态链接重复时），其后按作品勾选的形态顺序各列各的下载/安装链接。
// 和 workLinksOf 是同一批地址（都来自投稿/编辑时登记的 site / links / link），只是多了「哪个形态」的标签，
// 推荐面板据此渲染成可点选的候选——作品填了多个地址时，让作者自己挑点广告后落到哪一个
function workLinkEntriesOf(w) {
  const out = [];
  const seen = new Set();
  const push = (t, url) => {
    const u = String(url || '').trim();
    if (!u || seen.has(u)) return;
    seen.add(u);
    out.push({ t: t || '', url: u });
  };
  const affiliate = affiliateWebLinkOf(w);
  if (!affiliate) push('', w && w.site);                    // 产品主页（返佣作品不提供直连主页候选）
  const links = w && w.links && typeof w.links === 'object' ? w.links : {};
  const types = Array.isArray(w && w.types) && w.types.length ? w.types : (w && w.type ? [w.type] : []);
  types.forEach(t => push(t, links[t]));                   // 按勾选的形态顺序列各形态自己的链接
  Object.keys(links).forEach(t => push(t, links[t]));      // 兜底：links 里有但形态里没勾的，补在后面
  if (w && w.link) push('', w.link);                       // 更老的单链接字段
  return out;
}
// 老订单（没有锁定单价记录的历史数据）退款时按 redeemCfg('detail') 折算
const REDEEM_MAX_DAYS = 14;               // 兜底有效期：开始投放后 14 天没投完也下线，剩余额度按原价退回（与撤下同口径）
const ADMIN_COMP_MAX_DAYS = 30;           // 站长代投的期限上限（天）：运营位想挂多久自己定，1-30 天之间
// 投放期限（天）：2026-12-02 站长定「不管哪个位置都可以设置期限，默认 14 天」——
// 原来只有两个「首页第一格」能选，其余位一律 14 天兜底；现在所有位都吃 body.days，
// 没传 / 传坏才回落到 14 天的默认值。页脚徽章位 maxDays 仍是 90，其它位上限 14。
// 起算点是真正开始投放那一刻：排队中的单子从轮到它算，等待期不占天数（否则排三天再投七天，等于买了十天位）。
function redeemDaysOf(slot, raw, views) {
  const c = redeemCfg(slot);
  const max = c.maxDays || REDEEM_MAX_DAYS;
  // 档位绑天数的位（页脚徽章位 / 站头横幅位，2026-12-09）：天数跟所选曝光档走，无视 body.days。
  // 例如 showPacks=[1500,6000]、packDays=[7,30]，选 1500 就挂 7 天、选 6000 就挂 30 天。
  if (Array.isArray(c.packDays) && c.packDays.length) {
    const packs = c.showPacks || [];
    const i = packs.indexOf(Number(views));
    return Math.min(max, c.packDays[i >= 0 ? i : 0] || max);
  }
  // 固定期限位（老固定单档位）：无视 body.days，防止绕过面板买成别的天数。
  if (c.fixedDays) return Math.min(max, c.defaultDays || max);
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n) || n <= 0) return Math.min(max, c.defaultDays || REDEEM_MAX_DAYS);   // 没传 / 传坏 = 该位默认天数
  return Math.min(max, Math.max(1, n));
}
// 单子实际用几天：下单时锁进 r.days；老数据没有这个字段就落到该位置的上限
function redemptionDaysOf(r) {
  const n = r && r.days;
  return Number.isFinite(n) && n > 0 ? n : redeemDaysOf(r && r.slot);
}
// 每个访客每天最多能消耗多少额度：防止一个人的反复刷新（或竞品恶意点击）把别人的推广吃掉。
// 超出后广告照常展示、点击照常记录，只是不再扣这单的灯火——用户买到的次数只会被「更多不同的人」消耗。
// 访客口径：登录按账号，未登录按本机访客 ID（浏览器里存的 dm_vid），都不用 IP。
// 旧口径按 IP：公司/校园/运营商 CGNAT 出口下几千人共用一个 IP，等于整栋楼一天只扣 1 次，
// 投放者买的 200 次曝光永远烧不完；换成访客 ID 后一人一账，换网络也还是同一个访客。
const REDEEM_DAY_CAP_VIEWS = 1;            // 同一访客同一广告，每天最多扣 1 次曝光额度
const REDEEM_DAY_CAP_CLICKS = 3;           // 同一访客同一广告，每天最多扣 3 次点击额度
// 访客 ID 存在浏览器里，清掉就能换个新身份，所以再按 IP 压一道兜底（值要高于共享出口的正常用量，别误伤）。
const REDEEM_IP_CAP_VIEWS = 20;            // 同一 IP 每天最多扣 20 次曝光额度
const REDEEM_IP_CAP_CLICKS = 20;           // 同一 IP 每天最多扣 20 次点击额度
const REDEEM_DAY_MS = 86400e3;             // 以「首次计数」为起点滚动 24 小时，不按自然日清零（跨零点刷也没用）

// 展示费 = 展示次数 / 每档次数 × 每档灯火。单价是整数盏/次（showViews=1），所以这个除法是恒等的，
// 老订单（showViews=10 时代的 0.2 / 0.5 盏/次）也照旧能算，Math.round 只是兜底不产生小数。
function redeemShowPriceOf(views, slot, extraPerView) {
  const c = redeemCfg(slot);
  // 买断位（梦友推荐·点亮一天）：固定价包一天，与曝光次数无关，直接返回配置里的固定价。
  if (c.flat) return Math.max(1, Math.round(c.flatPrice || 0));
  // 定点投放（2026-12-22）：目标地区每曝光加价 extraPerView（默认 0），与单价同乘次数
  // 老订单（showViews=10 时代）仍按 Math.round 兜底不产生小数。
  return Math.round(views / c.showViews * ((c.showPoints || 1) + (Number(extraPerView) || 0)));
}
// 点击费 = 点击次数 × 单价
function redeemClickPriceOf(clicks, slot) {
  return Math.max(0, clicks | 0) * redeemCfg(slot).clickPoints;
}
// 订单总额 = 展示费 + 点击费
function redeemPriceOf(views, clicks, slot) {
  return redeemShowPriceOf(views, slot) + redeemClickPriceOf(clicks, slot);
}

