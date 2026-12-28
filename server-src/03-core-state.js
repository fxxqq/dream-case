// ---------- 系统公告状态账（2026-11-23）：撤下后不再被启动补发复活 ----------
// 背景：编年史 / 上线通告是写死在 server.js 里的启动型公告，靠「用户铃铛里还有没有
// 同 key」去重。后台撤回会把铃铛里同 key 全删掉 —— 下次重启（发版 / pm2 restart）
// 去重条件就失效了，公告原样再推一遍：点几次下架就复活几次。游客公告条同理。
// 这里单独落一份账：
//   done     —— 历史一次性通告视为已全量推过，启动任务不再补发（新用户走注册欢迎语）
//   disabled —— 后台撤回 / 游客公告下架写入，连游客公告条都不再补挂
// 迁移：首次带这份账启动时把已知的一次性通告标 done。不这么做的话，升级重启
// 恰好会多推一轮 —— 正是这次要修的现象。想重新启用某条：删掉账里对应的 key。
const LEGACY_BOOT_NOTICE_KEYS = ['chronicle-announce-1', 'chronicle-launch-2'];
const SYSTEM_NOTICE_KEYS = LEGACY_BOOT_NOTICE_KEYS.concat(['find-fill-1', 'mini-link-fill-1']);
let systemNoticeState = readJSON('system-notice-state.json', null);
if (!systemNoticeState || typeof systemNoticeState !== 'object' || Array.isArray(systemNoticeState)) systemNoticeState = {};
(function migrateSystemNoticeState() {
  let dirty = false;
  const at = new Date().toISOString();
  // 发送账里同 key 的最后一条（数组头是新的）代表当前状态：撤回过的才算站长明确下架。
  // 若撤回后又被后台主动重发，最新那条没有 recalledAt，就不动它。
  const latestOf = new Map();
  (readJSON('broadcasts.json', []) || []).forEach(b => {
    if (b && b.key && !latestOf.has(b.key)) latestOf.set(b.key, b);
  });
  LEGACY_BOOT_NOTICE_KEYS.forEach(k => {
    const rec = latestOf.get(k);
    const wasRecalled = !!(rec && rec.recalledAt);
    if (!systemNoticeState[k]) {
      systemNoticeState[k] = { done: true, at, migrated: true };
      dirty = true;
    }
    if (wasRecalled && !systemNoticeState[k].disabled) {
      systemNoticeState[k].disabled = true;
      systemNoticeState[k].disabledAt = at;
      systemNoticeState[k].disabledFrom = 'migrate-recalled-broadcast';
      dirty = true;
    }
  });
  if (dirty) writeJSON('system-notice-state.json', systemNoticeState);
})();
function legacyRecalledKeys() {
  return LEGACY_BOOT_NOTICE_KEYS.filter(k => {
    const s = systemNoticeState[k];
    return s && s.disabled && s.disabledFrom === 'migrate-recalled-broadcast';
  });
}
function systemNoticeSuppressed(key) {
  const s = systemNoticeState[String(key || '')];
  return !!(s && (s.done || s.disabled));
}
function disableSystemNotice(key, from) {
  const k = String(key || '').trim();
  if (!SYSTEM_NOTICE_KEYS.includes(k)) return false;
  const s = systemNoticeState[k] || (systemNoticeState[k] = {});
  s.disabled = true;
  s.disabledAt = new Date().toISOString();
  s.disabledFrom = String(from || 'admin');
  writeJSON('system-notice-state.json', systemNoticeState);
  return true;
}

let feedback = readJSON('feedback.json', []);  // 意见反馈
let claims = readJSON('claims.json', []);      // 作品认领申请（提交证据 → 管理员审核）
let appeals = readJSON('appeals.json', []);    // 账号申诉（处理不服 → 站长人工判）

// 认领暗号（2026-11-12 起每个作品单独一个，存作品对象 w.claimCode，后台作品列表逐件设置）：
// ≤10 位字符串，作者在前台认领弹窗里填对这件作品的暗号，就当场按「认领通过」的口径归到名下，
// 不进审核队列。认领成功后暗号即删除（用完即废）；没设暗号的作品只能走「交证据 + 人工审核」。
// 全站统一口令已下线（原 claim-cfg.json 不再读写，口令比对的口径不变）。
const CLAIM_CODE_MAX = 10;
let ads = readJSON('ads.json', []);            // 广告（固定几个广告位，后台往里挂）
// 2026-12-21 站长：自荐卡/站头横幅的「一句话简介」有的出现两次。
// 原因：老数据作品的 title 存的是「名字 一句话」拼接体（表单原样），拆分的纯名字另存 titleName、
// 一句话另存 titleTag；建广告单时标题直接照抄 work.title，卡片和悬停浮层又各画一遍 desc（= titleTag），
// 于是「名字+简介」当标题、下面再挂一遍简介。展示层统一收成纯名字：titleName 优先，
// 没存 titleName 的老件再从拼接 title 末尾剥掉 titleTag。只认 redeem 自荐单（运营广告标题后台手填，不动）。
function workPureName(w) {
  if (!w) return '';
  const name = String(w.titleName || '').trim();
  if (name) return name;
  const t = String(w.title || '').trim();
  const tag = String(w.titleTag || '').trim();
  if (tag && t !== tag && t.endsWith(' ' + tag)) return t.slice(0, t.length - tag.length - 1).trim() || t;
  return t;
}
// 2026-12-25 站长：返佣作品不能让用户绕到直连主页。cgref 短链是站内登记的返佣入口，
// 凡作品已有该入口，产品主页（site）只能作为资料字段，不能再作为对外跳转候选。
function isAffiliateUrl(url) {
  try {
    const host = new URL(String(url || '')).hostname.toLowerCase().replace(/\.$/, '');
    return host === 'cgref.cn' || host.endsWith('.cgref.cn');
  } catch { return false; }
}
function affiliateWebLinkOf(w) {
  if (!w) return '';
  const links = w.links && typeof w.links === 'object' ? w.links : {};
  const types = Array.isArray(w.types) && w.types.length ? w.types : (w.type ? [w.type] : []);
  const web = String(links.Web || (types.includes('Web') ? w.link : '') || '').trim();
  return isAffiliateUrl(web) ? web : '';
}
ads.forEach(a => {
  if (!a || a.source !== 'redeem' || !a.workId) return;
  const w = works.find(x => x.id === a.workId);
  const pure = workPureName(w);
  if (pure && a.title !== pure) a.title = pure;
});
// 固定赞助位（新趣集 / Product Hunt / CakeGrowth 三枚页脚徽章 + 找找弹窗的字节火山引擎）的曝光与点击，
// 单独一本账，不混进灯火投放单。2026-12-16 站长把找找弹窗「由阿里智启 AI 支持」换成「由字节 火山引擎 免费支持」，
// 指向火山引擎返佣短链，点击/曝光并进这本账，后台「广告位」tab 能看数。
let footerBadgeStats = readJSON('footer-badge-stats.json', {});
if (!footerBadgeStats || typeof footerBadgeStats !== 'object' || Array.isArray(footerBadgeStats)) footerBadgeStats = {};
// 2026-12-08 补 Product Hunt：12-07 上的官方 embed 徽章一直没埋点，后台徽章统计少一家；
// 它与另两枚同在页脚徽章行，单独记账、不进灯火投放单。
// 2026-12-16 补 volcengine：找找弹窗顶部赞助位，由 data-badge-track="volcengine" 埋点，同走这本账。
const FOOTER_BADGES = { xinquji: '新趣集', producthunt: 'Product Hunt', cakegrowth: 'CakeGrowth', volcengine: '字节火山引擎（找找）' };
// 广告位展示频控（后台「广告位」页可改，存 data/ad-gate.json）：
// { 'home-bottom': 1, footer: 5 } —— 每个位每人每天最多展示几次，0 = 不限制。
// 只对「内容看完之后」的招商位生效；作者用灯火买的曝光位（首页顶部/第一格/详情/榜单）不受影响。
let adGateCfg = readJSON('ad-gate.json', {});
if (!adGateCfg || typeof adGateCfg !== 'object' || Array.isArray(adGateCfg)) adGateCfg = {};
const AD_GATE_DEFAULTS = { 'home-bottom': 1, footer: 5 };
const AD_GATE_MAX = 200;                       // 手滑填个 99999 也不会把访客刷死
function adGateDaily() {
  const out = {};
  Object.keys(AD_GATE_DEFAULTS).forEach(k => {
    const v = Number(adGateCfg[k]);
    out[k] = Number.isFinite(v) && v >= 0 ? Math.min(AD_GATE_MAX, Math.floor(v)) : AD_GATE_DEFAULTS[k];
  });
  return out;
}
const saveAdGate = () => writeJSON('ad-gate.json', adGateCfg);

// 推荐位（灯火兑换）同屏条数（后台「广告位」页可改，存 data/ad-display.json，改完即生效不用重启）：
//   2026-12-26 站长定：rankTop（星梦榜页头通栏）已撤，后台配置与榜单页头渲染一并下线。
//   rankSide = 星梦榜页右栏竖排卡列最多条数
//   barSide  = 造梦酒馆页右栏竖排最多条数
//   crSide   = 造梦者书架页右栏竖排最多条数
//   topicsSide = 合集页 /topics 右栏竖排最多条数（2026-12-24 新位）
//   detailSide = 作品详情页右栏自荐位竖排最多条数（2026-11-29 自荐位挪到右栏，默认 3）
//   barPostSide = 酒馆帖子页右栏竖排最多条数（2026-12-01 整站投放位重设计新增）
//   starsSide = 每日之星档案页 /stars 右栏自荐卡竖排最多条数（2026-12-07 新位，站长要求与右栏位同款后台可配）
// 2026-12-01 起 rank 大槽拆成 rank-top / rank-side / bar-side / cr-side 四个语义位（各有各的条数），
// 条数配置键沿用旧名，只是现在各管一个面；老的 rank 合并单在这四个面继续按旧口径通配展示。
const AD_DISPLAY_DEFAULTS = { rankSide: 3, barSide: 2, crSide: 3, topicsSide: 2, detailSide: 3, barPostSide: 2, starsSide: 3 };
const AD_DISPLAY_MAX = 6;
function readAdDisplay() {
  const raw = readJSON('ad-display.json', null) || {};
  const num = (v, def) => (Number.isInteger(v) && v >= 1 && v <= AD_DISPLAY_MAX ? v : def);
  return {
    rankSide: num(raw.rankSide, AD_DISPLAY_DEFAULTS.rankSide),
    barSide: num(raw.barSide, AD_DISPLAY_DEFAULTS.barSide),
    crSide: num(raw.crSide, AD_DISPLAY_DEFAULTS.crSide),
    topicsSide: num(raw.topicsSide, AD_DISPLAY_DEFAULTS.topicsSide),
    detailSide: num(raw.detailSide, AD_DISPLAY_DEFAULTS.detailSide),
    barPostSide: num(raw.barPostSide, AD_DISPLAY_DEFAULTS.barPostSide),
    starsSide: num(raw.starsSide, AD_DISPLAY_DEFAULTS.starsSide)
  };
}
// 投放权重（后台「投放单」页切换，存 data/promo-priority.json，2026-11-13 站长定档）：
// 同一个推荐位同时有多条在投时，谁优先被挑中：
//   user  = 优先用户（默认）：作者用灯火买的单先上，站长代投只在这个位「没有买家单」时补位
//   owner = 优先站长：反过来，站长代投先把位占住（给合作方做曝光时才用）
//   tie   = 平级：不分买家 / 代投，照旧全池随机（旧口径）
// 只决定「挑哪条」，不动扣费与统计：买家单没被挑中就不扣曝光/点击额度，账单口径不变。
const PROMO_PRIORITY_MODES = ['user', 'owner', 'tie'];
const PROMO_PRIORITY_LABEL = { user: '优先用户', owner: '优先站长', tie: '平级' };
let promoPriorityCfg = readJSON('promo-priority.json', {});
if (!promoPriorityCfg || typeof promoPriorityCfg !== 'object' || Array.isArray(promoPriorityCfg)) promoPriorityCfg = {};
function promoPriorityMode() {
  const m = String(promoPriorityCfg.mode || '');
  return PROMO_PRIORITY_MODES.includes(m) ? m : 'user';   // 没配 / 配坏了都按「优先用户」兜底
}
const savePromoPriority = () => writeJSON('promo-priority.json', promoPriorityCfg);
// 单条代投的展示优先级（2026-11-13 站长补）：站长代投弹窗里逐单选，默认「让位买家」。
//   user  = 让位买家：这个位有作者买的单时，代投不抢位（＝全局「优先用户」的单条版）
//   tie   = 齐平随机：和买家单一起随机，不看来源
//   owner = 优先这条：这条压过买家单先展示（等于只给这一条开「优先站长」）
// 存 ad.prio / r.prio；没存的老代投单跟随上面的全局投放权重，不回溯改写。
const COMP_PRIO_MODES = ['user', 'tie', 'owner'];
const COMP_PRIO_LABEL = { user: '让位买家', tie: '齐平随机', owner: '优先这条' };
// 投放单升降权（2026-11-18）：站长对任何单（买家单 / 代投单）单独调上场后的权重。
// 与 prio 正交：prio 决定能不能上场（applyPromoPriority 挑池子），boost 只管上场以后
// 被随机挑中的概率（升权 ≈ 3 倍、降权 ≈ 1/3）与排序先后（升权排前面）。不动扣费与期限。
// 存 ad.boost / r.boost；没存的老单按「正常」兜底，不回溯改写。
const PROMO_BOOSTS = ['up', 'down'];
const PROMO_BOOST_LABEL = { up: '升权', '': '正常', down: '降权' };
// 广告曝光明细：{ 'YYYY-MM-DD': { <adId>: { pv: 3, uv: { 'ip:1.2.3.4': 1, 'u:xxx': 1 } } } }
// PV = 展示次数；UV = 去重访客（登录按账号、未登录按 IP，与站点 UV 口径一致）
let adStats = readJSON('ad-stats.json', {});
if (!adStats || typeof adStats !== 'object' || Array.isArray(adStats)) adStats = {};
// 按「实际展示位置」记的曝光账（2026-12-09 站长）：卡算在哪，就记在哪，不看它是哪个订单投的。
// 每日之星右栏自荐位 stars-promo 没有真实下单，卡全是随机位落过来的；原曝光只按订单 adId 归到
// random-web，导致这行恒为 0。这本账让埋点带 slot=stars-promo，直接记到位置上，不分站长/作者投放。
// 结构：{ 'YYYY-MM-DD': { <slotKey>: { pv, uv: { <visitorKey>:1 } } } }，与 ad-stats 同一访客口径。
// 从上线这版起才记，历史曝光补不回（站长已确认）。
let adSlotExposure = readJSON('ad-slot-exposure.json', {});
if (!adSlotExposure || typeof adSlotExposure !== 'object' || Array.isArray(adSlotExposure)) adSlotExposure = {};
const SLOT_EXPOSURE_KEYS = ['stars-promo'];   // 白名单：只接受这几类位，前端传别的 key 一律忽略
// 积分兑换广告位的订单：{ id, userId, workId, slot, adId, views, price, used, status, createdAt, endsAt }
let redemptions = readJSON('ad-redemptions.json', []);
if (!Array.isArray(redemptions)) redemptions = [];
// 2026-12-01 小程序「一行文字」拆成星梦榜 / 发现页两个独立位。拆分前买的是合并槽，
// 老单迁到 mini-line-combined 继续两处展示（不退款、不缩水）；新单按各自位置单独计。
// 用创建时间 + 一次性标记兜底，重启不会把拆分后的新单再迁走。
const MINI_LINE_SPLIT_AT = Date.parse('2026-12-01T00:00:00+08:00');
const miniLineOfOld = (r) => {
  if (!r || r.miniSplitDone || (r.slot !== 'mini-rank-line' && r.slot !== 'mini-feat-line')) return false;
  const t = r.createdAt ? new Date(r.createdAt).getTime() : 0;
  return !Number.isFinite(t) || t < MINI_LINE_SPLIT_AT;
};
let miniRedeemMigrated = false;
redemptions.forEach(r => {
  if (!miniLineOfOld(r)) return;
  r.slot = 'mini-line-combined';
  r.miniSplitDone = true;
  miniRedeemMigrated = true;
});
// 2026-12-21：梦友推荐从买断改成按曝光从余额扣。之前下的买断单（slot=spotlight、非代投、付过灯火、
// 没打 walletBilled）统一打 legacyFlat，继续按原买断口径跑到 endsAt（不限次、不扣次、不退款）；
// 不打标会被新逻辑当成 budget=0 的普通单立刻误杀。
let legacyFlatMarked = false;
redemptions.forEach(r => {
  if (!r || r.slot !== 'spotlight' || r.walletBilled || r.comp || r.legacyFlat) return;
  if (r.price > 0) { r.legacyFlat = true; legacyFlatMarked = true; }
});
const saveRedemptions = () => writeJSON('ad-redemptions.json', redemptions);
if (miniRedeemMigrated || legacyFlatMarked) saveRedemptions();
// 打赏记录（零和转移账本）：{ id, workId, fromUserId, fromDisplay, toUserId, amount, ipk, createdAt }
// 打赏不产生新灯火：打赏者扣多少、作者得多少，平台总盘不变。记录保留全量（对账 + 防刷审计）。
let tips = readJSON('tips.json', []);
if (!Array.isArray(tips)) tips = [];
const saveTips = () => writeJSON('tips.json', tips);
// 灯火解锁记录：{ 作品id: { 用户id: 解锁时间戳 } }。一次解锁永久有效，作者自己不需要解锁。
let lampUnlockStore = readJSON('lamp-unlocks.json', {});
if (!lampUnlockStore || typeof lampUnlockStore !== 'object') lampUnlockStore = {};
const saveLampUnlocks = () => writeJSON('lamp-unlocks.json', lampUnlockStore);
function lampUnlockOf(workId, uid) {
  const m = lampUnlockStore[workId];
  return !!(uid && m && m[uid]);
}
function lampUnlockCountOf(workId) {
  const m = lampUnlockStore[workId];
  return m ? Object.keys(m).length : 0;
}
// 作品合并跳转记录：{ 被合并件id: 保留件id }。合并后老链接 / 老二维码扫过来 302 到保留件
let workRedirects = readJSON('work-redirects.json', {});
if (!workRedirects || typeof workRedirects !== 'object' || Array.isArray(workRedirects)) workRedirects = {};
const saveWorkRedirects = () => writeJSON('work-redirects.json', workRedirects);
// 固定链接墓碑（2026-12-10）：作品被删了，它买过的 slug 也不能进池子重新卖
// —— 印在名片、README 上的老链接会因此悄悄指到另一件作品，比 404 更糟。
let workSlugTomb = readJSON('work-slug-tomb.json', {});
if (!workSlugTomb || typeof workSlugTomb !== 'object' || Array.isArray(workSlugTomb)) workSlugTomb = {};
const saveWorkSlugTomb = () => writeJSON('work-slug-tomb.json', workSlugTomb);
// 2026-12-10 站长拍板：旧分类里混着「微信登录 / 海外短信验证 / 取件」这种服务项目名，
// 还有 办公效率 / 日常办公 / 办公助手 这类同义拆散。收敛到 13 个四字场景，细分交给关键词。
// 这里必须是最终场景表：启动时「补默认分类」的逻辑会把缺失项重新写回 categories.json，
// 留着旧表等于每次重启都把撤掉的分类又加回来。
// 2026-12-24 站长复核分类：把「运动健康」纳入默认分类（体重/减脂/健身跟练类从居家生活拆出，见 content/scenes.json）
const DEFAULT_CATEGORIES = ['居家生活', '职场办公', '编程开发', '求职应聘', '内容创作', '娱乐游戏',
  '学习充电', '休闲放松', '投资理财', '旅行户外', '阅读资讯', '兴趣社区', '发现好站', '运动健康'];
// 2026-12-21：旧分类别名表（data/category-aliases.json）不再进搜索字段 —— 它是按现役分类整类挂的，
// 「职场办公」挂着「广告联盟」，导致整类作品被「联盟」等子串搜出来（站长截图 210 件）。详见 SEARCH_FIELDS 注释。
let categories = readJSON('categories.json', DEFAULT_CATEGORIES);
if (!Array.isArray(categories) || !categories.length) categories = DEFAULT_CATEGORIES.slice();
// 历史数据可能因新增分类的并发竞态写入重复项（查重在 AI 审核的 await 之前），启动时去重一次
if (new Set(categories).size !== categories.length) {
  categories = Array.from(new Set(categories));
  writeJSON('categories.json', categories);
  console.log('[fix] categories.json 去重 →', categories.length, '项');
}

// ---------- 场景（按「什么情况下用」逛）----------
// 配置在 content/scenes.json（进部署包；data/ 运行时数据不进包），改场景名/归组不用碰代码。
// 一件作品可以同时属于多个场景，判定顺序：
//   1) 作品自带的 scenes 字段（后台没填就不写；填了以它为准，可人工纠偏）
//   2) 分类命中 scenes[].categories —— 后台改分类，场景自动跟着变，不用维护第二份名单
//   3) 上面一个都没命中时，拿标题 / 一句话 / 关键词兜一层（防止新分类的作品漏掉）
// 0 件的场景不进筛选条（点进去是空列表，纯属噪音，与形态/分类下拉同口径）。
const SCENES_FILE = path.join(__dirname, 'content', 'scenes.json');
let scenesCache = { mtime: -1, list: [] };
function loadScenes() {
  let mtime;
  try { mtime = fs.statSync(SCENES_FILE).mtimeMs; } catch { return scenesCache.list; }
  if (mtime === scenesCache.mtime) return scenesCache.list;   // 文件没动过，直接用上次解析结果
  try {
    const raw = JSON.parse(fs.readFileSync(SCENES_FILE, 'utf-8'));
    if (raw && raw.enabled === false) { scenesCache = { mtime, list: [] }; return []; }
    const rows = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.scenes) ? raw.scenes : []);
    const list = rows.filter(s => s && s.key && s.name).map(s => ({
      key: String(s.key).slice(0, 24),
      name: String(s.name).slice(0, 8),
      desc: String(s.desc || '').slice(0, 60),
      // 只认后台真实存在的分类：分类删了/改名了，这里自动失效，不会留一个筛不出东西的幽灵场景
      categories: Array.isArray(s.categories) ? s.categories.filter(c => categories.includes(c)) : [],
      keywords: Array.isArray(s.keywords)
        ? s.keywords.map(k => String(k || '').trim().toLowerCase()).filter(Boolean).slice(0, 40) : []
    })).filter(s => s.categories.length || s.keywords.length);
    scenesCache = { mtime, list };
  } catch { /* 配置坏了就当没场景：首页少一栏，其它筛选照常 */ }
  return scenesCache.list;
}
// 一件作品属于哪些场景（scenes 需由调用方传入 loadScenes() 的结果，避免每件作品都去 stat 一次文件）
function sceneKeysOf(w, scenes) {
  if (!scenes || !scenes.length) return [];
  if (Array.isArray(w.scenes) && w.scenes.length) {
    const own = w.scenes.filter(k => scenes.some(s => s.key === k));
    if (own.length) return own;
  }
  const cats = catsOf(w);
  const out = [];
  scenes.forEach(s => { if (s.categories.some(c => cats.includes(c))) out.push(s.key); });
  if (out.length) return out;
  const hay = [w.title, w.tag, w.positioning, (Array.isArray(w.keywords) ? w.keywords.join(' ') : '')]
    .filter(Boolean).join(' ').toLowerCase();
  if (!hay) return out;
  scenes.forEach(s => { if (s.keywords.some(k => hay.includes(k))) out.push(s.key); });
  return out;
}

// 2026-12-12：场景统一为站长拍板的 13 场景，和分类同一套口径。
// 人工纠偏优先，否则直接按作品分类归场景；分类缺失时才用关键词兜底。
// 旧 scenesAI 是 6 场景时代的产物，不再参与判定，避免把「极简简历」覆盖成「上班干活」。
function effectiveSceneKeysOf(w, scenes) {
  return sceneKeysOf(w, scenes);
}

// 作品形态：可在后台增删 / 调序 / 换图标（[{ name, icon, svg }]）
// icon = 旧版 emoji（纯文本场景仍在用，如 typeText 拼进 escapeHtml）；svg = 图标库 key（UI 上的单色图标）
const DEFAULT_TYPES = [
  { name: 'Web', icon: '🌐', svg: 'web' },
  { name: 'iOS', icon: '🍎', svg: 'ios' },
  { name: 'Android', icon: '🤖', svg: 'android' },
  { name: 'macOS', icon: '💻', svg: 'mac' },
  { name: 'Windows', icon: '🪟', svg: 'win' },
  { name: 'Linux', icon: '🐧', svg: 'linux' },
  { name: '小程序', icon: '📱', svg: 'mini' },
  { name: '浏览器插件', icon: '🧩', svg: 'ext' },
  { name: '机器人', icon: '🦾', svg: 'robot' },
  { name: 'API', icon: '🔌', svg: 'api' }
];
// 后台新增形态时可选的图标库（与 frontend/icons.js 的 ICONS key 对应）
const TYPE_ICON_LIB = [
  { key: 'web', label: '浏览器' }, { key: 'ios', label: 'iOS' }, { key: 'android', label: 'Android' },
  { key: 'mac', label: 'macOS' }, { key: 'win', label: 'Windows' }, { key: 'linux', label: 'Linux' },
  { key: 'mini', label: '小程序' }, { key: 'ext', label: '插件' }, { key: 'robot', label: '机器人' },
  { key: 'api', label: 'API' }, { key: 'other', label: '三点' },
  { key: 'globe', label: '地球' }, { key: 'shapes', label: '图形' }, { key: 'bolt', label: '闪电' },
  { key: 'chat', label: '对话' }, { key: 'link', label: '链接' }, { key: 'star', label: '星标' }
];
const TYPE_ICON_KEYS = TYPE_ICON_LIB.map(i => i.key);
let workTypes = readJSON('types.json', DEFAULT_TYPES.map(t => ({ ...t })));
(function normalizeWorkTypes() {
  if (!Array.isArray(workTypes)) workTypes = [];
  workTypes = workTypes
    .map(t => (typeof t === 'string' ? { name: t, icon: '', svg: '' } : { name: String((t && t.name) || ''), icon: String((t && t.icon) || ''), svg: String((t && t.svg) || '') }))
    .filter(t => t.name);
  if (!workTypes.some(t => t.name === 'Web')) workTypes.unshift({ name: 'Web', icon: '🌐', svg: 'web' });
  workTypes.forEach(t => {
    if (!t.icon) t.icon = '✨';
    // 老数据没有 svg 字段：按同名默认形态补齐，升级后图标不会突然从 SVG 掉回 emoji
    if (!t.svg) {
      const d = DEFAULT_TYPES.find(x => x.name === t.name);
      if (d) t.svg = d.svg;
    }
    if (t.svg && !TYPE_ICON_KEYS.includes(t.svg)) t.svg = '';
  });
})();

// saveWorks 已上移到存储层（带 300ms 合并），这里不再重复定义
function saveReports() { writeJSON('reports.json', reports); }
function saveTools() { writeJSON('tools.json', tools); }
function saveCategories() { writeJSON('categories.json', categories); }

// 企业认证产品跟普通作品同池（2026-11-22 站长改规则）：tools.json 里 cert:true 且还在投放的条目，
// 在作品库里落一份作品（id=certtool-<工具id>），榜单、随便逛逛、搜索、详情、点赞收藏评论、
// 浏览统计全走作品那套；作者名显示核验主体，卡片挂企业认证小盾章。工具清单仍由后台维护，
// 改了工具字段下次同步即生效，工具删掉 / 停用 / 取消认证时对应作品一并撤下。
// 非认证的工具卡仍是推广位：不进榜单、不算作品数（见首页 mountToolCards 与 /rules 第十一节）。
const CERT_WORK_PREFIX = 'certtool-';
function syncCertToolWorks() {
  const wanted = new Map();
  let toolPatched = false;
  tools.forEach(t => {
    if (!t || t.active === false || !t.cert || !t.name || !t.url) return;
    const id = CERT_WORK_PREFIX + String(t.id || '');
    if (!t.createdAt) { t.createdAt = new Date().toISOString(); toolPatched = true; }
    wanted.set(id, t);
  });
  let changed = false;
  // 只动同步生成的作品（certToolId），作者手动上传的作品一根手指都不碰
  for (let i = works.length - 1; i >= 0; i--) {
    const w = works[i];
    if (!w || w.certToolId === undefined) continue;
    const t = wanted.get(w.id);
    if (!t) { works.splice(i, 1); changed = true; continue; }
    const subject = String(t.certSubject || t.name || '');
    const patch = {
      title: String(t.name).slice(0, 60),
      titleName: String(t.name).slice(0, 60),
      titleTag: String(t.desc || '').slice(0, 120),
      prompt: String(t.detail || t.desc || ''),
      link: String(t.url).slice(0, 500),
      author: subject || '企业认证',
      certSubject: subject,
      certAt: String(t.certAt || ''),
      partner: !!t.partner
    };
    Object.keys(patch).forEach(k => { if (w[k] !== patch[k]) { w[k] = patch[k]; changed = true; } });
    wanted.delete(w.id);
  }
  wanted.forEach((t, id) => {
    const subject = String(t.certSubject || t.name || '');
    works.push({
      id,
      title: String(t.name).slice(0, 60),
      titleName: String(t.name).slice(0, 60),
      titleTag: String(t.desc || '').slice(0, 120),
      prompt: String(t.detail || t.desc || ''),
      link: String(t.url).slice(0, 500),
      author: subject || '企业认证',
      certSubject: subject,
      certAt: String(t.certAt || ''),
      partner: !!t.partner,
      // 下面是「普通作品」那一套默认值：进审核池、已上线、Web 形态，互动计数从零开始攒
      certProduct: true, certToolId: String(t.id || ''),
      status: 'approved', stage: 'live', hidden: false,
      types: ['Web'], type: 'Web',
      category: '', categories: [],
      anonymous: false,
      createdAt: t.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      likes: 0, favs: 0, views: 0
    });
    changed = true;
  });
  if (toolPatched) saveTools();
  if (changed) saveWorksNow();
}
syncCertToolWorks();

// ---------- 一次性迁移（每个 key 只跑一次，避免后台删掉的默认项被反复加回来） ----------
// 线上 data/ 不进部署包，所以「新增默认分类/形态」这类改动不会自动生效，
// 用迁移在发版后第一次启动时补进去，且把已执行的 key 记在 data/migrations.json。
const migrations = (() => {
  const raw = readJSON('migrations.json', {});
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
})();
function runMigration(key, fn) {
  if (migrations[key]) return;
  try {
    fn();
    migrations[key] = new Date().toISOString().slice(0, 10);
    writeJSON('migrations.json', migrations);
  } catch (e) {
    console.error('[migration]', key, e.message);
  }
}

// v46：线上 categories.json 是早期版本建的，缺「个人站」→ 补齐缺失的默认分类（保留原有顺序与自定义项）
runMigration('categories-merge-2026-11', () => {
  const missing = DEFAULT_CATEGORIES.filter(c => !categories.includes(c));
  if (!missing.length) return;
  // 「其他」保持收尾：它是最后一项时，缺的默认分类插到它前面，否则直接追加
  const last = categories[categories.length - 1];
  categories = last === '其他'
    ? categories.slice(0, -1).concat(missing, ['其他'])
    : categories.concat(missing);
  saveCategories();
  console.log('[migration] categories 补齐：', missing.join('、'));
});

// 「其他」兜底项下线：分类/形态都不再保留「其他」，由投稿时的「＋ 新分类 / ＋ 新形态」按需创建具体项
runMigration('remove-other-2026-11', () => {
  const CAT_FALLBACK = DEFAULT_CATEGORIES[0];   // 挂「其他」分类的作品改挂第一个默认分类
  let worksTouched = false;
  if (categories.includes('其他')) { categories = categories.filter(c => c !== '其他'); saveCategories(); }
  if (workTypes.some(t => t.name === '其他')) { workTypes = workTypes.filter(t => t.name !== '其他'); saveTypes(); }
  works.forEach(w => {
    if (Array.isArray(w.categories) && w.categories.includes('其他')) {
      w.categories = Array.from(new Set(w.categories.map(c => (c === '其他' ? CAT_FALLBACK : c))));
      w.category = w.categories[0];
      worksTouched = true;
    }
    if (w.category === '其他') { w.category = CAT_FALLBACK; worksTouched = true; }
    if (Array.isArray(w.types) && w.types.includes('其他')) {
      w.types = Array.from(new Set(w.types.map(t => (t === '其他' ? 'Web' : t))));
      w.type = w.types[0];
      worksTouched = true;
    }
    if (w.type === '其他') { w.type = 'Web'; worksTouched = true; }
  });
  if (worksTouched) {
    saveWorks();
    console.log('[migration] 「其他」下线：相关作品已改挂具体分类/形态');
  }
});

// 标题分隔符：老数据是「名字，一句话介绍」（后台/投稿表单两个框拼的），
// 现改成中间只留一个空格 —— 卡片标题少一个字符更短，也不会被逗号读成半句话。
// 只动形状刚好是「名字(≤10)，介绍(≤20)」的标题，自己手写长句里的逗号不碰。
runMigration('title-sep-space-2026-11', () => {
  const RE = /^([^，,·\s]{1,10})[，,·]\s*([^，,·\s][^，,·]{0,19})$/;
  let n = 0;
  works.forEach(w => {
    const t = String(w.title || '');
    const m = t.match(RE);
    if (!m) return;
    w.title = m[1] + ' ' + m[2].trim();
    n++;
  });
  if (n) {
    saveWorks();
    console.log('[migration] 标题分隔符改空格：', n, '件');
  }
});

// 友情链接：站长安插的外站入口，展示在页脚（[{ name, desc, url }]，数组顺序即展示顺序）
// 2026-11-14 起 name 只放站名，一句话简介单独放 desc —— 之前老数据把「站名-简介」塞在
// name 一个字段里，页脚渲染出来是一整行同灰度文字，站名和简介分不开（也挤没了名字）。
const FRIEND_DESC_MAX = 40;
let friends = readJSON('friends.json', []);
if (!Array.isArray(friends)) friends = [];
// 老数据一次性拆名：只在「破折号两侧都有内容、右半截像句话（≥4 字且含中文或空格）」时拆，
// 「XX-Studio」这种站名自带的连字符不动它；拆完写回 friends.json，跑过一次就不会再拆。
function splitFriendName(raw) {
  const s = String(raw || '').trim();
  const m = s.match(/^(.{2,20}?)\s*[-–—|｜]\s*(\S.*)$/);
  if (m) {
    const left = m[1].trim(), right = m[2].trim();
    if (right.length >= 4 && /[\u4e00-\u9fa5]|\s/.test(right)) return { name: left, desc: right.slice(0, FRIEND_DESC_MAX) };
  }
  return { name: s, desc: '' };
}
let splitCount = 0;
friends = friends
  .map(f => {
    const src = (f && typeof f === 'object') ? f : {};
    const name = String(src.name || '').trim();
    const desc = String(src.desc || '').trim();
    const url = String(src.url || '').slice(0, 500);
    // 保留对象上的其它字段（contact / username / appliedAt / fromReq 等审批时带过来的信息）。
    // 以前这里只重建 { name, desc, url }，等于每次重启都把联系方式洗掉，联系方式存了也没用。
    if (desc) return Object.assign({}, src, { name: name.slice(0, 20), desc: desc.slice(0, FRIEND_DESC_MAX), url });
    const sp = splitFriendName(name);
    if (sp.desc) splitCount++;
    return Object.assign({}, src, { name: sp.name.slice(0, 20), desc: sp.desc, url });
  })
  .filter(f => f.name && /^https?:\/\/.+/i.test(f.url));
const saveFriends = () => writeJSON('friends.json', friends);
if (splitCount) {
  saveFriends();
  console.log('[migration] 友链名称拆出简介：', splitCount, '条');
}

// 友链申请：访客在前台弹窗提交，站长在后台「友情链接」tab 审批。
// 通过 = 从申请堆里删掉 + 塞进 friends；忽略 = 直接删（对方可以重新提交，没有黑名单语义）。
const FRIEND_REQ_MAX = 100;   // 待审批堆积上限，防脚本灌库
const FRIEND_MAX = 50;        // 页脚最多展示多少条（多了页脚也塞不下）
const FRIEND_QUIET_DAYS = 10; // 收录满 10 天且近 30 天来量为 0 的友链，前台页脚不展示（后台仍可见）
const FRIEND_QUIET_MS = FRIEND_QUIET_DAYS * 24 * 60 * 60 * 1000;
let friendReqs = readJSON('friend-requests.json', []);
if (!Array.isArray(friendReqs)) friendReqs = [];
const saveFriendReqs = () => writeJSON('friend-requests.json', friendReqs);

// 推广清单（2026-11-17）：站长自己记的合作产品，四栏——产品名字 / 访问地址 / 账号 / 备注。
// 2026-11-17 晚加第五栏「认证」：记这个产品的联盟计划要不要企业资质（个人可申请 / 需企业认证 / 待确认）。
// 不上前台、不发 notifications，只给后台「推广」栏增删改查；整栏站长专属（接口挂 requireOwner）。
// 数据文件 data/promotions.json，格式 [{ id, name, url, account, note, verify, createdAt, updatedAt }]。
const PROMO_NAME_MAX = 40, PROMO_URL_MAX = 500, PROMO_ACCOUNT_MAX = 100, PROMO_NOTE_MAX = 200, PROMO_MAX = 200;
const PROMO_VERIFY = ['', 'personal', 'company'];   // '' 待确认 / personal 个人可申请 / company 需企业认证
let promotions = readJSON('promotions.json', []);
if (!Array.isArray(promotions)) promotions = [];
promotions = promotions.map(p => {
  const o = p && typeof p === 'object' ? p : {};
  return {
    id: String(o.id || '').slice(0, 40) || Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    name: String(o.name || '').trim().slice(0, PROMO_NAME_MAX),
    url: String(o.url || '').trim().slice(0, PROMO_URL_MAX),
    account: String(o.account || '').trim().slice(0, PROMO_ACCOUNT_MAX),
    note: String(o.note || '').trim().slice(0, PROMO_NOTE_MAX),
    verify: PROMO_VERIFY.includes(o.verify) ? o.verify : '',
    createdAt: o.createdAt || new Date().toISOString(),
    updatedAt: o.updatedAt || ''
  };
}).filter(p => p.name && p.url).slice(0, PROMO_MAX);
const savePromotions = () => writeJSON('promotions.json', promotions);

// 作品的分类列表：新数据用 categories 数组（1-3 个），老数据只有 category 单值
function catsOf(w) {
  if (Array.isArray(w.categories) && w.categories.length) return w.categories.filter(c => categories.includes(c));
  return w.category && categories.includes(w.category) ? [w.category] : [];
}
// 2026-12-21 移除 searchCatsOf（现分类+旧分类别名）：别名整类挂靠会把无关作品全带进搜索，见 SEARCH_FIELDS。
// 解析请求里的分类（JSON 字符串 / 数组 / 逗号分隔），只保留已知分类，去重后最多 3 个
function parseCats(raw) {
  let arr;
  if (Array.isArray(raw)) arr = raw;
  else { try { arr = JSON.parse(String(raw || '[]')); } catch { arr = String(raw || '').split(','); } }
  if (!Array.isArray(arr)) arr = [];
  const seen = [];
  arr.map(c => String(c || '').trim()).forEach(c => {
    if (c && categories.includes(c) && !seen.includes(c)) seen.push(c);
  });
  return seen.slice(0, 3);
}
function saveTypes() { writeJSON('types.json', workTypes); }
function typeIconMap() {
  const map = {};
  workTypes.forEach(t => { map[t.name] = t.icon || '✨'; });
  return map;
}
function saveUsers() { userIndex = null; writeJSON('users.json', users); }
function saveSessions() { writeJSON('sessions.json', sessions); }
function saveComments() { writeJSON('comments.json', comments); }
function saveFeedback() { writeJSON('feedback.json', feedback); }
function saveClaims() { writeJSON('claims.json', claims); }
function saveAppeals() { writeJSON('appeals.json', appeals); }
// 认领暗号：比对一律不区分大小写（作者是从聊天消息里手抄过来的，大小写不该成为门槛）。
// 长度按「字符」算（Array.from），中文 / emoji 各算 1 位，和后台输入框的 maxlength=10 对齐。
function normClaimCode(s) { return String(s == null ? '' : s).trim().toLowerCase(); }
function claimCodeOn(w) { return !!normClaimCode(w && w.claimCode); }
function claimCodeLen(s) { return Array.from(String(s || '')).length; }
// 后台新建 / 编辑作品表单里填的暗号，与「认领暗号」按钮走同一个校验口径：
// 空串 = 没设 / 清除；带空格直接拒（作者手抄时容易多一位少一位）。
// 返回 { code } 或 { err }，调用方先校验再动作品字段（别改到一半才报错）。
function claimCodeInput(raw) {
  const s = String(raw == null ? '' : raw).trim();
  if (!s) return { code: '' };
  if (/\s/.test(s)) return { err: '暗号里不能带空格，作者手抄时容易多一位少一位' };
  if (claimCodeLen(s) > CLAIM_CODE_MAX) return { err: `暗号最多 ${CLAIM_CODE_MAX} 位` };
  return { code: s };
}
// 暗号认领的额外奖励（2026-11-12 站长加）：后台建 / 编辑作品时可以给这件作品单独承诺
// 「作者填对暗号，除默认上传奖励外再送 X 盏」，并把原因写在站内消息里。
// 三条口径：① 与默认上传奖励（首件 200 / 后续 50）是加法，不覆盖；
//          ② 只在「暗号认领」这条路发，交证据人工审核 / 授权一键认领都不吃；
//          ③ 和暗号同生共死：暗号一清（手动清除或已被认领），这笔奖励跟着失效，
//             免得挂在作品上却永远没有发放入口。存 w.claimBonus = { points, reason }。
const CLAIM_BONUS_MAX = 1000;                  // 上限防手滑：多按一个 0 也不至于送出去一万盏
const CLAIM_BONUS_REASON_MAX = 60;
function claimBonusInput(pointsRaw, reasonRaw) {
  const raw = String(pointsRaw == null ? '' : pointsRaw).trim();
  if (!raw) return { bonus: null };            // 空 = 没设 / 清除
  if (!/^\d+$/.test(raw)) return { err: '认领额外奖励请填整数盏灯火（留空或 0 = 不发）' };
  const n = parseInt(raw, 10);
  if (n > CLAIM_BONUS_MAX) return { err: `认领额外奖励最多 ${CLAIM_BONUS_MAX} 盏` };
  if (n === 0) return { bonus: null };         // 0 = 不发，等价于没设
  return {
    bonus: {
      points: n,
      reason: String(reasonRaw == null ? '' : reasonRaw).trim().slice(0, CLAIM_BONUS_REASON_MAX)
    }
  };
}
// 作品上当前生效的那笔额外奖励；结构坏了 / 点数不是正数一律当没设（发钱前先过一遍）
function claimBonusOf(w) {
  const b = w && w.claimBonus;
  const n = b ? Number(b.points) : 0;
  if (!Number.isFinite(n) || n <= 0) return null;
  return {
    points: Math.min(CLAIM_BONUS_MAX, Math.round(n)),
    reason: String(b.reason || '').slice(0, CLAIM_BONUS_REASON_MAX)
  };
}
function saveAds() { writeJSON('ads.json', ads); }
function saveNotices() { writeJSON('notices.json', notices); }
// 历史撤回过的系统公告：把之前被启动补发复活的存量清掉。只靠账里的标记跑一次，
// 之后每次重启都是空操作；站长主动重发的新公告（最新发送账没有 recalledAt）不受影响。
(function cleanupResurrectedSystemNotices() {
  const keys = legacyRecalledKeys();
  if (!keys.length) return;
  const before = notices.length;
  notices = notices.filter(n => !(n && keys.includes(n.key)));
  if (notices.length !== before) {
    saveNotices();
    console.log(`[notices] 已清理 ${before - notices.length} 条撤回后复活的系统公告`);
  }
})();

// ---------- 屏蔽统计：首页「最新」降权的唯一依据 ----------
// 屏蔽的真相在 user.blocked 里（谁屏蔽了什么），但排序要的是反过来的索引——
// 「这件作品被几个人屏蔽」。每次请求扫全体用户太贵，这里增量维护一份反查表：
//   { [workId]: { by: { [userId]: 屏蔽时间戳 }, resetAt? } }
// 计票规则（与站长约定）：
//   站长 3 分 / 登录用户 1 分 / 匿名不计。未登录点「不再看」会引导登录——匿名屏蔽只能靠 IP +
//   本地存储去重，清一次缓存就是一张新票，给它算票等于开放刷榜入口。
// 生效范围：只有「首页无筛选的最新列表」。≥2 分才降权，位移 = min(floor(分), 8) 位，
// 只统计最近 30 天（含后台重置时间）——否则几个早期访客就能把一件作品永久埋在列表中部。
const BLOCK_RULE = { threshold: 2, cap: 8, windowDays: 30, ownerWeight: 3, userWeight: 1 };
let blockStats = readJSON('block-stats.json', {});
if (!blockStats || typeof blockStats !== 'object' || Array.isArray(blockStats)) blockStats = {};
let blockStatsTimer = null;
function saveBlockStatsSoon() {
  if (blockStatsTimer) return;
  blockStatsTimer = setTimeout(() => { blockStatsTimer = null; writeJSON('block-stats.json', blockStats); }, 800);
}
function saveBlockStats() { writeJSON('block-stats.json', blockStats); }

// 站长账号：后台「用户管理」点「设为站长」，或用 SITE_OWNERS 环境变量（逗号分隔）预置，
// 两处取并集。站长权重 3 分，一个人就能触发降权，所以后台会给他的屏蔽单独打标。
let siteOwners = readJSON('site-owners.json', []);
if (!Array.isArray(siteOwners)) siteOwners = [];
String(process.env.SITE_OWNERS || '').split(',').map(s => s.trim()).filter(Boolean).forEach(n => {
  if (siteOwners.indexOf(n) === -1) siteOwners.push(n);
});
function saveSiteOwners() { writeJSON('site-owners.json', siteOwners); }
const isSiteOwner = u => !!u && siteOwners.indexOf(u.username) !== -1;

function recordBlockStat(user, workId, on) {
  if (!user || !workId) return;
  const rec = blockStats[workId] || (blockStats[workId] = { by: {} });
  if (!rec.by || typeof rec.by !== 'object') rec.by = {};
  if (on) rec.by[user.id] = Date.now();
  else delete rec.by[user.id];
  if (!Object.keys(rec.by).length && !rec.resetAt) delete blockStats[workId];
  saveBlockStatsSoon();
}
// 账号注销：把他的票一并撤掉，否则这个 id 会永远留在统计里（排序算不到人，但计数会虚高）
function forgetUserBlocks(userId) {
  let dirty = false;
  Object.keys(blockStats).forEach(id => {
    const rec = blockStats[id];
    if (!rec || !rec.by || !rec.by[userId]) return;
    delete rec.by[userId];
    dirty = true;
    if (!Object.keys(rec.by).length && !rec.resetAt) delete blockStats[id];
  });
  if (dirty) saveBlockStats();
}
// 一次算完整页的降权位数：内部只建一次 userId → user 的索引，别在循环里 users.find
function blockShiftMap(ids) {
  const out = new Map();
  const uById = new Map(users.map(u => [u.id, u]));
  const since = Date.now() - BLOCK_RULE.windowDays * 86400000;
  ids.forEach(id => {
    const rec = blockStats[id];
    if (!rec || !rec.by) return;
    const from = Math.max(since, Number(rec.resetAt) || 0);
    let score = 0;
    Object.keys(rec.by).forEach(uid => {
      if ((Number(rec.by[uid]) || 0) <= from) return;
      score += isSiteOwner(uById.get(uid)) ? BLOCK_RULE.ownerWeight : BLOCK_RULE.userWeight;
    });
    if (score >= BLOCK_RULE.threshold) out.set(id, Math.min(Math.floor(score), BLOCK_RULE.cap));
  });
  return out;
}
function blockShiftOf(workId) { return blockShiftMap([workId]).get(workId) || 0; }
// 位移：按「取出 → 往后插 N 位」实现，语义就是字面上的「退 N 位」。
// 不用「给每件算目标下标再重排」——那样被降权作品腾出的空位会被后面一件立刻填上，
// 实际只退了 N-1 位，站长在后台看到的数字和自己数的位置会对不上。
// 置顶作品不参与位移（置顶是站方意志，不该被屏蔽票推翻）。
function applyBlockShift(list, shifts) {
  if (!shifts || !shifts.size) return list;
  const pinned = [], normal = [];
  list.forEach(w => (w.pinned ? pinned : normal).push(w));
  if (!normal.length) return list;
  const out = normal.slice();
  normal.forEach(w => {
    const s = shifts.get(w.id) || 0;
    if (!s) return;
    const cur = out.indexOf(w);
    const to = Math.min(cur + s, out.length - 1);
    if (to <= cur) return;
    out.splice(cur, 1);
    out.splice(to, 0, w);
  });
  return pinned.concat(out);
}

