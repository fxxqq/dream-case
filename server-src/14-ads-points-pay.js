// ---------- 广告（公开） ----------
// 前台一次拿全量启用中的广告，自己按 slot 分发；返回体很小（每支广告只有几十字节）。
function adUrlOf(v) {
  let s = String(v || '').trim();
  if (!s) return '';
  if (s.startsWith('/')) return s.slice(0, 500);   // 站内相对路径（比如 /?feedback=1）原样保留
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  return s.slice(0, 500);
}
// 广告指纹：与前端 app-src/03-cards-ads.js 的 adFingerprint 同算法、同输入顺序。
// /stars 是 SSR 页，右上角 ✕ 关掉的记录要写进同一份 localStorage（dm_ads_closed），
// 指纹一致才能在榜单/首页也认成「同一条已关闭的广告」；内容改过指纹就变，重新出现（2026-12-12）。
function adFingerprint(a) {
  const s = [a.title, a.desc, a.url, a.image, a.cta].join('|');
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}
// 2026-12-17 性能：广告下发池里一条 redeem 单取一次作品快照（publicWork 16 个字段），
// 实测一次 /api/ads 或首页直出有 99 条 redeem 单、去重后只有 23 件作品——原来每条各算一遍，
// 光这步就 60~70ms。这里按 workId 缓存快照 15 秒（按语言分桶）；点赞数/访客数最多晚 15 秒，
// 下发池本身每次随机/有频控，这点延迟没有可感知影响。
let adWorkSnapCache = { at: 0, en: false, map: new Map() };
function publicAd(a) {
  // 纯点击包的兑换位（订单只买点击、没买曝光）标 clickBased：
  // 前端据此做「点过 1 次、本机不再推」的频控——点开过作品的人不用再看这条，
  // 额度自动留给没看过的新访客。展示包 / 运营广告恒为 false（看一眼就走不该终结投放）。
  // 口径与 redeemAdAlive 一致：找不到订单按展示包算。
  let clickBased = false;
  if (a.source === 'redeem') {
    const r = redemptions.find(x => x.id === a.redemptionId);
    clickBased = !!r && !r.comp && !((r.views || 0) > 0);   // 站长代投（comp）按天投，不算纯点击包
  }
  // 灯火自荐位在作品网格里要「当成正常作品」渲染（站长 2026-11-17 定的口径）：
  // 前端拿 workId 去当前列表里找不到这件作品（最新/最热排序时它未必在当页），
  // 所以随广告一起下发一份卡片渲染所需的最小作品快照。只给 redeem 自荐位带，
  // 运营广告（source=admin）没有对应作品，保持原样。字段与前端 cardHtml/listHtml 对齐，
  // 用 publicWork(w,null) 取值保证口径一致，不额外下发详情/解锁等重字段，控制 #dm-boot 体积。
  let work = null;
  if ((a.source === 'redeem' || a.source === 'light') && a.workId) {
    const enNow = isEnNow();
    const nowMs = Date.now();
    if (nowMs - adWorkSnapCache.at > 15000 || adWorkSnapCache.en !== enNow) adWorkSnapCache = { at: nowMs, en: enNow, map: new Map() };
    if (!adWorkSnapCache.map.has(a.workId)) {
      let snap = null;
      const w = works.find(x => x.id === a.workId);
      // 2026-12-14 英文面：自荐位带的作品快照同样只认英文作品，否则英文站会插进中文卡
      if (w && isPublished(w) && !w.hidden && (!enNow || isEnWork(w))) {
        const p = publicWork(w, null);
        snap = {
          id: p.id, title: p.title, titleName: p.titleName, titleTag: p.titleTag,
          cardDesc: p.cardDesc, introText: p.introText,
          author: p.author, authorName: p.authorName, authorId: p.authorId, anonymous: p.anonymous,
          category: p.category, categories: p.categories, type: p.type, types: p.types,
          keywords: p.keywords,
          thumb: p.thumb, image: p.image,
          likes: p.likes, favs: p.favs, commentCount: p.commentCount, views: p.views,
          weekUv: p.weekUv, weekUvPrev: p.weekUvPrev,
          createdAt: p.createdAt, openSource: p.openSource, repo: p.repo,
          paid: p.paid, paidModel: p.paidModel, lampPrice: p.lampPrice,
          pinned: p.pinned, stage: p.stage,
          authorTags: p.authorTags, authorCert: p.authorCert
        };
      }
      adWorkSnapCache.map.set(a.workId, snap);
    }
    work = adWorkSnapCache.map.get(a.workId);
  }
  return {
    id: a.id, slot: a.slot,
    // 随机位本次下发的落点面（2026-12-02）：前端据此判断这张卡该进哪个槽位池子。
    // 普通位没有这个字段，前端 adMatchesSlot 走原来的精确 key 匹配。
    randomLanding: a.randomLanding || '',
    // 买断位（梦友推荐·点亮一天）的到期时间：前端据此显示「剩 X 小时」角标。
    // 只有买断位下发，避免给所有广告都带上一个无用的时间戳。
    flatEndsAt: a.slot === 'spotlight' ? (a.endsAt || 0) : 0,
    kind: a.kind || (a.image ? 'image' : 'text'),
    title: a.title || '', desc: a.desc || '',
    image: a.image || '', url: a.url, cta: a.cta || '', badge: a.badge || '', sort: a.sort || 0,
    // 作者署名：自荐位所有展示形态都要露出，让访客看出是谁在推（《互联网广告可识别性执法指南》第八条）
    authorName: a.authorName || (work && work.authorName) || '',
    workId: a.workId || '',        // 推荐位渲染原生卡片时要用它拿到作品
    extUrl: a.extUrl === true,     // 推荐但点击跳外链：前端据此走 <a> 外链而不是开作品详情
    source: a.source || 'admin',  // 前台据此区分「广告」（运营）和「推荐」（积分兑换）
    boost: adBoostOf(a),          // 站长调的权重档：up 升权 / '' 正常 / down 降权，前台按它加权随机
    clickBased,                    // 纯点击包兑换位 = true，其余 false
    work                           // redeem 自荐位的作品卡片快照（详见上方注释）
  };
}
// 2026-12-15 广告载荷去重：同一件作品（workId）在多个位次原本各带一份完整快照，
// 首屏 109 条广告其实只有 21 件作品，原始 HTML 白胖 84KB（gzip 也省 4.7KB）。
// 这里把快照抽成顶层 works 字典，广告条目只留 workId；前端 applyAdsData 按 workId 还原 a.work，
// 渲染/埋点行为完全不变。首屏直出与 /api/ads 共用此收口，两处口径永远一致。
// 2026-12-23：现金「点亮作品」（支付宝 ¥1/1天、¥10/14天，订单在 alipay-pay.js）直接注入首页「梦友推荐」：
// 站长口径「全部上、不排队」，从付款成功起算到期时间；source='light' 与灯火兑换（redeem）/运营投放（admin）分开——
// 不扣灯火、不计广告费，前端同样挂「今日点亮 · 剩 X 小时/天」角标并走 data-ad 曝光/点击埋点（上报接口对 light: 前缀直接回 ok）。
function lightAdsFor(req) {
  if (!lightPayApi || typeof lightPayApi.activeLights !== 'function') return [];
  const enNow = isEnNow();
  const out = [];
  for (const o of lightPayApi.activeLights()) {
    const w = works.find(x => x.id === o.workId);
    if (!w || !isPublished(w) || w.hidden) continue;
    if (enNow && !isEnWork(w)) continue;
    out.push({
      id: 'light:' + o.outTradeNo, slot: 'spotlight', source: 'light', kind: 'text',
      workId: o.workId, endsAt: o.lightEndsAt, title: w.title || '', url: '/w/' + w.id, sort: 0
    });
  }
  return out;
}
function packAdsPayload(req) {
  const visible = lightAdsFor(req).concat(visibleAdsFor(req)).map(publicAd);
  const works = {};
  const ads = visible.map(a => {
    if (a.work && a.work.id) {
      const wid = a.workId || a.work.id;
      if (!works[wid]) works[wid] = a.work;
      const { work, ...rest } = a;   // 去掉 work，只留 workId（引用 works 字典）
      return rest;
    }
    return a;
  });
  return {
    slots: AD_SLOTS, gate: adGateDaily(), priority: promoPriorityMode(),
    display: readAdDisplay(),
    ads, works
  };
}
// 指向站内作品的广告（workId 或 /w/ 链接），目标作品必须还能公开打开：
// 已过审、未被作者下架。作品退回待审 / 被拒 / 自主下架期间广告先撤下，
// 恢复可见后自动回来——否则卡挂在首页、点开 404，曝光还在白白扣额度。
function adTargetVisible(a) {
  const wid = a.workId || (String(a.url || '').match(/^\/w\/([A-Za-z0-9_-]+)/) || [])[1] || '';
  if (!wid) return true;                       // 外链广告不受影响
  const w = works.find(x => x.id === wid);
  return !!w && isPublished(w) && !w.hidden;
}
// 积分兑换广告是否还活着：展示包看 budget、纯点击包（views=0）看 clickLeft、再看过期时间。
// 旧逻辑只看 budget：纯点击包 budget 恒为 0，会被误判成「额度用完」而从下发列表里消失——
// 点击包买了却一次都不展示，这是既有 bug，在此一并修复（与 expireRedemptions 的口径对齐）。
function redeemAdAlive(a, now) {
  if (a.endsAt && a.endsAt < now) return false;
  const r = redemptions.find(x => x.id === a.redemptionId);
  // 站长代投（comp）和老买断单按天投放、不走展示额度：只看到期时间。
  if (a.comp || isLegacyFlatRedemption(r) || isFlatSlot(a.slot)) return true;
  // 梦友推荐（按次从余额扣）：余额不足 unit 就不下发，免得卡片挂着白露脸；
  // 真正下线（状态收尾/扶正队头）在 trackAdShow / expireRedemptions 里做。
  if (r && r.walletBilled) return shareStatsOf(r.userId).points >= redeemUnitOf(r, a.slot);
  const showBased = !r || (r.views || 0) > 0;   // 兼容老数据：找不到订单按展示包算
  return showBased ? (a.budget || 0) > 0 : (a.clickLeft || 0) > 0;
}
function activeAds() {
  const now = Date.now();
  return ads
    // 2026-12-21 站长：跳转链接改为选填——纯公告/祝福类广告可以没有链接（前台渲染成不可点击的卡片），
    // 不再用 a.url 把这类广告从下发池里滤掉。
    .filter(a => a && a.active !== false && AD_SLOT_KEYS.includes(a.slot))
    // 产品位 / 商业位彻底拆开（2026-11-22 站长定）：产品推广位只出灯火兑换的单（用户自投 +
    // 站长代投一视同仁），商业位（首页横幅/页脚等）只出后台自建的运营广告。老数据或误挂的
    // 跨侧单子一律不下发，规则口径不再有交集。
    .filter(a => REDEEM_SLOT_KEYS.includes(a.slot) ? a.source === 'redeem' : a.source !== 'redeem')
    // 积分兑换的广告还有两道闸：额度（展示/点击按各自口径）没用完、没到兜底有效期
    .filter(a => a.source !== 'redeem' || redeemAdAlive(a, now))
    .filter(adTargetVisible)
    .sort((a, b) => (a.sort || 0) - (b.sort || 0));
}
// 这条广告是不是站长代投（comp）：代投建单时 a.comp 恒为 true；老数据兜底去订单里查一次。
function adIsComp(a) {
  if (!a) return false;
  if (a.comp === true) return true;
  if (a.source !== 'redeem') return false;
  const r = redemptions.find(x => x.id === a.redemptionId);
  return !!r && r.comp === true;
}
// 按优先级挑池子：逐位判断，一个位里才分先后；只剩一类时原样返回，
// 位不能空着（优先 ≠ 独占）。单条代投的 prio 优先于全局投放权重，没设过的老单跟全局走。
// 一个位里的三类角色：买家单（含运营广告）/ 让位代投 / 齐平代投 / 抢位代投。
// 2026-12-07 修：以前「优先这条」的代投会把买家单整批踢出，而 need 兜底表又不含
// 小程序首页/酒馆等位，买家单一次机会都没有——优先被实现成了独占，出现长期 0 曝光。
// 现在口径改为：抢位代投只负责排最前，买家单仍保留在池子里；让位代投依旧让位。
//   - 有「优先这条」的代投：它们排最前（齐平的代投跟着随机），买家单保留在池子里，让位代投不上
//   - 否则有买家单：买家单 + 齐平代投随机，让位代投补位不上
//   - 否则（这个位没有买家单）：所有代投照常补位
function adPrioOf(a) {
  if (!adIsComp(a)) return 'paid';
  const p = String(a.prio || '');
  return COMP_PRIO_MODES.includes(p) ? p : promoPriorityMode();   // 老单：跟随全局
}
// 投放单权重档（2026-11-18）：up 升权 / '' 正常 / down 降权，买家单、代投单都可设。
// 与 prio 正交：prio 管能不能上场（上面挑池子），boost 只管上场以后被挑中的概率与排位。
function adBoostOf(a) {
  return PROMO_BOOSTS.includes(a && a.boost) ? a.boost : '';
}
function applyPromoPriority(list) {
  if (!list.length) return list;
  const bySlot = new Map();
  list.forEach(a => {
    const g = bySlot.get(a.slot) || { paid: [], user: [], tie: [], owner: [] };
    g[adPrioOf(a)].push(a);
    bySlot.set(a.slot, g);
  });
  const keep = new Set();
  bySlot.forEach(g => {
    let win;
    // 抢位代投排最前，但不能把买家单整批挤没：买家单保留在池子里（2026-12-07 修）。
    // 让位代投只在没有买家单可让时才补位，口径与老版本一致。
    if (g.owner.length) win = g.owner.concat(g.tie).concat(g.paid);
    else if (g.paid.length) win = g.paid.concat(g.tie);
    else win = g.user.concat(g.tie);
    win.forEach(a => keep.add(a));
  });
  // 顺序位先按优先级档排（抢位代投 → 买家单/齐平代投 → 让位代投），再按升降权；
  // 随机位前端只看池子，这里不再把买家单整批藏掉。
  const prioRank = a => {
    const p = adPrioOf(a);
    return p === 'owner' ? 0 : (p === 'user' ? 2 : 1);
  };
  const boostRank = a => ({ up: 0, '': 1, down: 2 })[adBoostOf(a)];
  return list.filter(a => keep.has(a))
    .sort((a, b) => prioRank(a) - prioRank(b) || boostRank(a) - boostRank(b));
}
// 曝光/点击都是高频写入，攒一下再落盘，避免每来一个曝光就写一次文件
let adSaveTimer = null;
function scheduleAdSave() {
  if (adSaveTimer) return;
  adSaveTimer = setTimeout(() => {
    adSaveTimer = null;
    try { writeJSONAsync('ads.json', ads); } catch (e) { /* 统计失败不影响主流程 */ }
  }, 3000);
}

// ---------- 广告 PV / UV 统计 ----------
const AD_STATS_RETENTION_DAYS = 90;   // 明细保留 90 天，超出按天淘汰
const AD_UV_MAX_PER_DAY = 20000;      // 单支广告单日 UV 上限，防止异常流量把文件撑爆
let adStatsSaveTimer = null;
function scheduleAdStatsSave() {
  if (adStatsSaveTimer) return;
  adStatsSaveTimer = setTimeout(() => {
    adStatsSaveTimer = null;
    try { writeJSONAsync('ad-stats.json', adStats); } catch (e) { /* 统计失败不影响主流程 */ }
    try { writeJSONAsync('ad-slot-exposure.json', adSlotExposure); } catch (e) { /* 同上 */ }
  }, 3000);
}

// 未登录访客的本机 ID（前端 localStorage 里的 dm_vid，随埋点一起带上来）。
// 之前按 IP 认人，共享出口（公司/校园/运营商 CGNAT）会把几千人并成一个人，
// 结果一天只扣 1 次曝光，投放者买的次数永远消耗不完；换成访客 ID 后一人一账。
// ID 可以清缓存伪造，所以在计费处另有按 IP 的兜底上限。
function visitorIdFrom(req) {
  const raw = String((req.query && req.query.vid) || (req.body && req.body.vid) || '');
  return /^[A-Za-z0-9_-]{8,40}$/.test(raw) ? raw : '';
}
function adVisitorKey(req) {
  const user = currentUser(req);
  if (user) return 'u:' + user.id;          // 登录：按账号，多设备 / 多网络都算同一个人
  const vid = visitorIdFrom(req);
  if (vid) return 'v:' + vid;               // 未登录：按本机访客 ID，共享出口 IP 不再并成一个人
  return 'ip:' + clientIp(req);             // 老页面 / 禁用存储的兜底，与以前口径一致
}

// ---------- 页脚三枚固定徽章的曝光/点击统计 ----------
// 新趣集 / Product Hunt / CakeGrowth 是写死在页脚的合作徽章，不是灯火投放单，也不进 ads 表。
// 这里单独记一本账：同一访客每天只算 1 次曝光（与广告口径一致），点击每次都算 PV、UV 去重。
app.post('/api/footer-badge/track', (req, res) => {
  const badge = String((req.body && req.body.badge) || '');
  const type = String((req.body && req.body.type) || '') === 'click' ? 'clk' : 'imp';
  if (!FOOTER_BADGES[badge]) return res.status(400).json({ error: '未知的徽章' });
  const day = dateKey();
  const byDay = footerBadgeStats[day] || (footerBadgeStats[day] = {});
  const rec = byDay[badge] || (byDay[badge] = { imp: { pv: 0, uv: {} }, clk: { pv: 0, uv: {} } });
  const bucket = rec[type] || (rec[type] = { pv: 0, uv: {} });
  const k = adVisitorKey(req);
  if (!bucket.uv) bucket.uv = {};
  if (type === 'imp' && bucket.uv[k]) return res.json({ ok: true, counted: false });
  bucket.pv = (bucket.pv || 0) + 1;
  if (!bucket.uv[k]) bucket.uv[k] = 1;
  try { writeJSON('footer-badge-stats.json', footerBadgeStats); }
  catch (e) { /* 统计失败不影响访客打开徽章 */ }
  res.json({ ok: true, counted: true });
});

// 后台读：给「广告位」页展示近 30 天明细 + 累计，站长能看到三枚徽章各自带来多少
app.get('/api/admin/footer-badge-stats', requireAdmin, (req, res) => {
  const days = Object.keys(footerBadgeStats).sort().slice(-30);
  const badges = Object.keys(FOOTER_BADGES).map(key => {
    const all = Object.values(footerBadgeStats);
    const sum = { impPv: 0, impUv: new Set(), clkPv: 0, clkUv: new Set() };
    all.forEach(dayMap => {
      const rec = dayMap[key];
      if (!rec) return;
      sum.impPv += (rec.imp && rec.imp.pv) || 0;
      sum.clkPv += (rec.clk && rec.clk.pv) || 0;
      Object.keys((rec.imp && rec.imp.uv) || {}).forEach(x => sum.impUv.add(x));
      Object.keys((rec.clk && rec.clk.uv) || {}).forEach(x => sum.clkUv.add(x));
    });
    return {
      key, name: FOOTER_BADGES[key],
      total: { impPv: sum.impPv, impUv: sum.impUv.size, clkPv: sum.clkPv, clkUv: sum.clkUv.size }
    };
  });
  const daily = days.map(day => {
    const row = { day };
    Object.keys(FOOTER_BADGES).forEach(key => {
      const rec = footerBadgeStats[day][key] || {};
      row[key] = {
        impPv: (rec.imp && rec.imp.pv) || 0, impUv: Object.keys((rec.imp && rec.imp.uv) || {}).length,
        clkPv: (rec.clk && rec.clk.pv) || 0, clkUv: Object.keys((rec.clk && rec.clk.uv) || {}).length
      };
    });
    return row;
  });
  res.json({ badges, daily });
});

// ---------- 作品在各浏览位置的曝光 / 点击账（2026-12-10 站长；12-10 晚补齐长尾位置）----------
// 回答「每件作品每天在各位置分别被多少人看到、被多少人点开、点了几次」。
// 自然位置由 work-surface-stats.json 独立记录；推广位直接只读汇总 ad-stats.json 里带 workId 的广告，
// 不重复上报、不消耗曝光名额、不扣灯火、不影响推荐排序。
// 结构：{ 'YYYY-MM-DD': { <workId>: { <surface>: { imp:{pv,uv:{key:1}}, clk:{pv,uv:{key:1}} } } } }
// pv = 次数，uv = 人数（登录按账号、未登录按本机访客 ID，与广告账同一把尺子）。
// 搜索结果从原来的「最新/最热」里单拆（2026-12-10）：用户带着关键词来，不该记成普通列表浏览。
// 详情页推荐＝「作者的其他作品 + 相关作品」两处行卡，同属一次详情页导流，不再细拆。
// 作者主页 / 标签页 / 公开合集 / 小程序专栏都是公开可逛的作品位；收藏 / 点赞列表是个人书架，不进这张账。
// 注意：不能用 author 作 key —— 后台行里 author 已经是作者名，会被覆盖；这里固定叫 authorPage。
const WORK_SURFACE_TRACK_KEYS = ['wander', 'latest', 'hot', 'rank', 'discover', 'search', 'detail', 'authorPage', 'tag', 'collection', 'mini'];
const WORK_SURFACE_KEYS = [...WORK_SURFACE_TRACK_KEYS, 'promo'];
const WORK_SURFACE_LABEL = {
  wander: '随便逛逛', latest: '最新', hot: '最热', rank: '榜单',
  discover: '发现页', search: '搜索', detail: '详情页推荐', authorPage: '作者主页',
  tag: '标签页', collection: '作品合集', mini: '小程序专栏', promo: '推广位'
};
let workSurfaceStats = readJSON('work-surface-stats.json', {});
if (!workSurfaceStats || typeof workSurfaceStats !== 'object' || Array.isArray(workSurfaceStats)) workSurfaceStats = {};
let workSurfaceSaveTimer = null;
function scheduleWorkSurfaceSave() {
  if (workSurfaceSaveTimer) return;
  workSurfaceSaveTimer = setTimeout(() => {
    workSurfaceSaveTimer = null;
    try { writeJSONAsync('work-surface-stats.json', workSurfaceStats); }
    catch (e) { /* 统计失败不影响浏览 */ }
  }, 20000);   // 2026-12-24：3s → 20s（同上）
}
// 批量上报：前端 300ms 合并一次，同一次最多收 50 条；单访客每分钟 300 条兜底防刷。
app.post('/api/work-surface/track', (req, res) => {
  const body = req.body || {};
  const viewer = currentUser(req);   // 作者本人看自己的作品不算「别人看到」（2026-12-10）
  const key = adVisitorKey(req);
  const items = Array.isArray(body.items) ? body.items.slice(0, 50) : [];
  if (!items.length || !rateLimit('wsurf:' + key, 300, 60000)) return res.json({ ok: true, counted: 0 });
  const day = dateKey();
  const byDay = workSurfaceStats[day] || (workSurfaceStats[day] = {});
  let counted = 0;
  items.forEach(it => {
    if (!it || typeof it !== 'object') return;
    const id = String(it.id || '');
    const surface = String(it.surface || '');
    const type = it.type === 'clk' ? 'clk' : 'imp';
    if (!WORK_SURFACE_TRACK_KEYS.includes(surface) || !/^[A-Za-z0-9_-]{6,40}$/.test(id)) return;
    // 只认在架作品：乱传的 id 不进账，避免文件被灌垃圾
    const w = works.find(x => x.id === id);
    if (!w) return;
    // 作者本人反复打开自己的作品不该把「曝光/点击」冲高：数据看板是给作者看别人回访的，
    // 和作品浏览账的作者过滤同一立场（2026-12-10 站长）。
    if (viewer && w.userId === viewer.id) return;
    const rec = byDay[id] || (byDay[id] = {});
    const cell = rec[surface] || (rec[surface] = { imp: { pv: 0, uv: {} }, clk: { pv: 0, uv: {} } });
    const bucket = cell[type] || (cell[type] = { pv: 0, uv: {} });
    bucket.pv = (bucket.pv || 0) + 1;
    if (!bucket.uv || typeof bucket.uv !== 'object' || Array.isArray(bucket.uv)) bucket.uv = {};
    // 人数按天去重；上限与广告账一致，防止异常流量把文件撑爆
    if (!bucket.uv[key] && Object.keys(bucket.uv).length < AD_UV_MAX_PER_DAY) bucket.uv[key] = 1;
    counted++;
  });
  if (counted) {
    const days = Object.keys(workSurfaceStats).sort();
    while (days.length > AD_STATS_RETENTION_DAYS) delete workSurfaceStats[days.shift()];
    scheduleWorkSurfaceSave();
  }
  res.json({ ok: true, counted });
});

// 推广位不另记一份前端账：直接按作品归集现有广告曝光/点击，历史数据也能立即显示。
// 广告删除后仍可从兑换单找回 workId，避免旧投放数据突然从作者看板消失。
function promoWorkIdOfAd(adId) {
  const ad = ads.find(a => a.id === adId);
  if (ad && ad.workId) return ad.workId;
  const r = redemptions.find(x => x.adId === adId);
  return r && r.workId ? r.workId : '';
}
function workPromoSum(id, dayList) {
  const out = { impPv: 0, impUv: new Set(), clkPv: 0, clkUv: new Set() };
  const adIds = new Set();
  ads.forEach(a => { if (a.workId === id) adIds.add(a.id); });
  redemptions.forEach(r => { if (r.workId === id && r.adId) adIds.add(r.adId); });
  if (!adIds.size) return out;
  dayList.forEach(day => {
    const bucket = adStats[day];
    if (!bucket) return;
    adIds.forEach(adId => {
      const st = bucket[adId];
      if (!st) return;
      out.impPv += st.pv || 0;
      Object.keys(st.uv || {}).forEach(k => out.impUv.add(k));
      out.clkPv += (st.clk && st.clk.pv) || 0;
      Object.keys((st.clk && st.clk.uv) || {}).forEach(k => out.clkUv.add(k));
    });
  });
  return out;
}
function addWorkSurfaceCell(out, c) {
  if (!c) return;
  out.impPv += (c.imp && c.imp.pv) || 0;
  out.clkPv += (c.clk && c.clk.pv) || 0;
  Object.keys((c.imp && c.imp.uv) || {}).forEach(k => out.impUv.add(k));
  Object.keys((c.clk && c.clk.uv) || {}).forEach(k => out.clkUv.add(k));
}
// 作者本人只读：数据看板「我的作品」里看自己作品在各位置的曝光/点击（2026-12-10）。
// 只下发本人作品，按天给明细；跨天人数按访客键并起来去重，和后台账同一把尺子。
function workSurfaceSum(id, dayList, surface) {
  const out = { impPv: 0, impUv: new Set(), clkPv: 0, clkUv: new Set() };
  if (surface === 'promo') return workPromoSum(id, dayList);
  dayList.forEach(day => {
    const rec = workSurfaceStats[day] && workSurfaceStats[day][id];
    if (!rec) return;
    const cells = surface ? (rec[surface] ? [rec[surface]] : []) : WORK_SURFACE_TRACK_KEYS.map(k => rec[k]).filter(Boolean);
    cells.forEach(c => addWorkSurfaceCell(out, c));
  });
  if (!surface) {
    const promo = workPromoSum(id, dayList);
    out.impPv += promo.impPv; out.clkPv += promo.clkPv;
    promo.impUv.forEach(k => out.impUv.add(k));
    promo.clkUv.forEach(k => out.clkUv.add(k));
  }
  return out;
}
function workSurfacePlain(s) { return { impPv: s.impPv, impUv: s.impUv.size, clkPv: s.clkPv, clkUv: s.clkUv.size }; }
app.get('/api/me/work-surface-stats', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const want = Number(req.query.days);
  const span = [7, 30].includes(want) ? want : 7;
  const days = [];
  const now = new Date();
  for (let i = span - 1; i >= 0; i--) days.push(dateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - i)));
  const mine = works.filter(w => w.userId === user.id && !w.deleted);
  const all = { impPv: 0, impUv: new Set(), clkPv: 0, clkUv: new Set() };
  const rows = mine.map(w => {
    const total = workSurfaceSum(w.id, days, '');
    if (!total.impPv && !total.clkPv) return null;   // 没被看到过的别摆一排 0 占版面
    total.impUv.forEach(k => all.impUv.add(k));
    total.clkUv.forEach(k => all.clkUv.add(k));
    all.impPv += total.impPv;
    all.clkPv += total.clkPv;
    const byDay = {};
    days.forEach(day => {
      const s = workSurfaceSum(w.id, [day], '');
      if (s.impPv || s.clkPv) byDay[day] = workSurfacePlain(s);
    });
    const row = { id: w.id, title: w.title || '', total: workSurfacePlain(total), byDay };
    WORK_SURFACE_KEYS.forEach(s => { row[s] = workSurfacePlain(workSurfaceSum(w.id, days, s)); });
    return row;
  }).filter(Boolean).sort((a, b) => b.total.impPv - a.total.impPv || b.total.clkPv - a.total.clkPv);
  res.json({ days, span, surfaces: WORK_SURFACE_LABEL, rows, totals: workSurfacePlain(all) });
});

// 后台只读：默认看最新有数据的一天；?day=YYYY-MM-DD 指定，?q= 按标题/作者/id 过滤。
// 每个位置分别给 impPv/impUv/clkPv/clkUv，total 是全部位置相加（人数按访客键跨位置去重）。
app.get('/api/admin/work-surface-stats', requireAdmin, (req, res) => {
  const days = Array.from(new Set([...Object.keys(workSurfaceStats), ...Object.keys(adStats)])).sort();
  const day = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.day || '')) ? String(req.query.day) : (days[days.length - 1] || dateKey());
  const q = String(req.query.q || '').trim().toLowerCase();
  const limit = Math.min(1000, Math.max(1, Number(req.query.limit) || 200));
  const sumOf = (cells, id, withPromo = true) => {
    const out = { impPv: 0, impUv: new Set(), clkPv: 0, clkUv: new Set() };
    WORK_SURFACE_TRACK_KEYS.forEach(s => addWorkSurfaceCell(out, cells && cells[s]));
    if (withPromo) {
      const promo = workPromoSum(id, [day]);
      out.impPv += promo.impPv; out.clkPv += promo.clkPv;
      promo.impUv.forEach(k => out.impUv.add(k));
      promo.clkUv.forEach(k => out.clkUv.add(k));
    }
    return out;
  };
  const plain = s => ({ impPv: s.impPv, impUv: s.impUv.size, clkPv: s.clkPv, clkUv: s.clkUv.size });
  const byDay = workSurfaceStats[day] || {};
  const ids = new Set(Object.keys(byDay));
  // 只有推广位曝光、没有自然位置记录的作品，也要出现在这张表里。
  Object.keys(adStats[day] || {}).forEach(adId => {
    const id = promoWorkIdOfAd(adId);
    if (id) ids.add(id);
  });
  const allKeys = new Set();
  const rows = Array.from(ids).map(id => {
    const w = works.find(x => x.id === id);
    const cells = byDay[id] || {};
    const total = sumOf(cells, id);
    total.impUv.forEach(k => allKeys.add(k));
    const row = { id, title: w ? w.title : id, author: w ? (w.authorName || w.author || '') : '', total: plain(total) };
    WORK_SURFACE_TRACK_KEYS.forEach(s => { row[s] = plain(sumOf({ [s]: cells[s] }, '', false)); });
    row.promo = plain(workPromoSum(id, [day]));
    return row;
  }).filter(r => !q || (String(r.title) + ' ' + String(r.author) + ' ' + r.id).toLowerCase().includes(q))
    .sort((a, b) => b.total.impPv - a.total.impPv || b.total.clkPv - a.total.clkPv);
  res.json({
    day, days, surfaces: WORK_SURFACE_LABEL,
    rows: rows.slice(0, limit), totalRows: rows.length,
    totals: { impPv: rows.reduce((n, r) => n + r.total.impPv, 0), impUv: allKeys.size,
      clkPv: rows.reduce((n, r) => n + r.total.clkPv, 0),
      clkUv: rows.reduce((n, r) => n + r.total.clkUv, 0) }
  });
});

// ---------- AdSense 页面 × 广告位的曝光账（2026-12-11）----------
// 为什么自己记：AdSense 报表只能按「广告单元 / 网址」看，给不了「页面 × 站内位置」这张表，
// 更分不清「请求了没填充」「填了但没人看到」。这里按天记三段：
//   req  向 Google 请求了一次这个位（push 那一刻）
//   fill 拿到创意（data-ad-status=filled）
//   imp  真进了视口（面积 ≥50%）且已填充 —— 比 Google 的「展示」严格，用来判断位值不值得留
// 外加页面级 pv；人数 UV 一律服务端按访客键当天去重，前端传来的一律不认。
// 「点击」拿不到：创意在 Google 跨域 iframe 里，父页面收不到事件（盖透明层抓点击违反政策）。
const ADSENSE_UNITS = {
  adsHomeTop: { label: '首页 · 精选下方通栏', size: '728×90', page: '/' },
  adsHomeSquare: { label: '首页 · 广场首格', size: '336×280', page: '/' },
  adsBarPostBar: { label: '酒馆单帖 · 正文底部', size: '728×90', page: '/bar' },
  adsBarSquare: { label: '酒馆 · 右栏方图', size: '300×250', page: '/bar' },
  adsBarHalf: { label: '酒馆 · 右栏半页', size: '300×600', page: '/bar' },
  adsCreatorsBar: { label: '创作者 · 底部通栏', size: '728×90', page: '/creators' },
  adsRankBar: { label: '榜单 · 底部通栏', size: '728×90', page: '/rank' },
  adsStarsBar: { label: '每日之星 · 底部通栏', size: '728×90', page: '/stars' },
  adsMiniBar: { label: '小程序专栏 · 底部通栏', size: '728×90', page: '/mini' },
  adsGuideBar: { label: '上手指南 · 底部通栏', size: '728×90', page: '/guide' },
  adsHowtoBar: { label: '玩法说明 · 底部通栏', size: '728×90', page: '/howto' },
  adsDiscoverBar: { label: '专区页 · 底部通栏', size: '728×90', page: '/discover' },
  adsAffSquare: { label: '推广联盟 · 右栏方图', size: '300×250', page: '/affiliate' },
  adsAffHalf: { label: '推广联盟 · 右栏半页', size: '300×600', page: '/affiliate' },
  adsWorksDataBar: { label: '作品数据 · 底部通栏', size: '728×90', page: '/works-data' },
  adsListBar: { label: '列表/分类页 · 底部通栏', size: '自适应', page: '/list' },
  adsUseTopBar: { label: '按需求找索引 · 顶部通栏', size: '自适应', page: '/use' },
  adsUseMidBar: { label: '按需求找索引 · 中部通栏', size: '自适应', page: '/use' },
  adsUseDetailTop: { label: '需求页 · 作品上方长条', size: '728×90 / 320×100', page: '/use' },
  adsUseDetailMid: { label: '需求页 · 作品中部长条', size: '728×90 / 320×100', page: '/use' },
  adsDataSide: { label: '站点数据 · 右栏方图', size: '300×250', page: '/data' },
  adsDataHalf: { label: '站点数据 · 右栏半页', size: '300×600', page: '/data' },
  adsDataBar: { label: '站点数据 · 底部通栏', size: '自适应', page: '/data' },
  adsFooterBar: { label: '全站页脚通栏', size: '自适应', page: '*' },
  adsStandalone: { label: '独立内容页 · 底部通栏', size: '728×90', page: 'standalone' },
  adsLiteDetail: { label: '极简版 · 详情底部横幅', size: '320×100', page: '/lite' },
  adsLiteHome: { label: '极简版 · 首页底部横幅', size: '自适应', page: '/lite' }
};
const ADSENSE_PAGE_LABEL = {
  '/': '首页', '/rank': '榜单', '/stars': '每日之星', '/discover': '发现页（专区）', '/find': '逛一逛（/find）', '/creators': '创作者',
  '/bar': '造梦酒馆', '/bar/new': '酒馆写长文', '/mini': '小程序专栏',
  '/guide': '上手指南', '/howto': '玩法说明', '/works-data': '作品数据',
  '/list': '列表 / 分类', '/use': '按需求找', '/data': '站点数据', '/w': '作品详情', '/u': '作者主页', '/tags': '标签广场',
  '/tag': '标签页', '/affiliate': '推广联盟', '/wallet': '我的余额', '/me': '我的', '/my-works': '我的作品', '/favs': '我的收藏',
  '/likes': '我的点赞', '/following': '我关注的创作者', '/settings': '设置',
  '/tasks': '任务中心', '/medals': '造梦勋章', '/journals': '星梦期刊',
  '/advertisers': '广告主', '/privacy': '隐私政策', '/terms': '服务条款', '/pricing': '定价', '/mascots': '小住客', '/musicbox': '八音盒',
  '/lite': '极简版'
};
const STANDALONE_PAGES = new Set(['/medals', '/journals', '/advertisers', '/privacy', '/terms', '/pricing', '/mascots', '/musicbox']);
const ADSENSE_MAX_UV_PER_DAY = 20000;   // 单格单日 UV 上限，防止被刷爆文件
let adsenseStats = readJSON('adsense-stats.json', {});
if (!adsenseStats || typeof adsenseStats !== 'object' || Array.isArray(adsenseStats)) adsenseStats = {};
let adsenseSaveTimer = null;
function scheduleAdsenseSave() {
  if (adsenseSaveTimer) return;
  adsenseSaveTimer = setTimeout(() => {
    adsenseSaveTimer = null;
    try { writeJSONAsync('adsense-stats.json', adsenseStats); }
    catch (e) { /* 统计失败不影响浏览 */ }
  }, 3000);
}
// 路径归一：与前端 ad-stats.js 的 normPage 同一套规则（前端先归一遍，这里再兜一次，防止被乱传）
function adSensePageKey(raw) {
  let p = String(raw || '/').split('?')[0].split('#')[0];
  p = p.replace(/^\/(?:en|zh-tw)(?=\/|$)/, '');
  if (!/^\/[A-Za-z0-9._\-\/]{0,48}$/.test(p)) return '';
  const seg = p.split('/').filter(Boolean);
  if (!seg.length) return '/';
  const a = seg[0].toLowerCase();
  if (a === 'w' || a === 'u' || a === 'tag' || a === 'list') return '/' + a;
  if (a === 'bar') return seg[1] === 'new' ? '/bar/new' : '/bar';
  return '/' + a;
}
function adPurgeDays() {
  const days = Object.keys(adsenseStats).sort();
  while (days.length > AD_STATS_RETENTION_DAYS) delete adsenseStats[days.shift()];
}
// 前端批量上报：ad-stats.js 12 条或 1.5 秒合并一次；单访客每分钟 400 条兜底防刷。
app.post('/api/adsense/track', (req, res) => {
  const body = req.body || {};
  const items = Array.isArray(body.items) ? body.items.slice(0, 60) : [];
  if (!items.length) return res.json({ ok: true, counted: 0 });
  const key = adVisitorKey(req);
  // 站长本人和排除名单不进账：报表是给站长看真实用户的，自己刷页面最会污染趋势
  const me = currentUser(req);
  if (me && Array.isArray(siteOwners) && siteOwners.includes(me.username)) return res.json({ ok: true, skipped: 'owner' });
  if (visitExcludeSet().has(key)) return res.json({ ok: true, skipped: 'exclude' });
  if (!rateLimit('adst:' + key, 400, 60000)) return res.json({ ok: true, counted: 0 });
  const day = dateKey();
  const bucket = adsenseStats[day] || (adsenseStats[day] = { pages: {}, units: {} });
  if (!bucket.pages || typeof bucket.pages !== 'object') bucket.pages = {};
  if (!bucket.units || typeof bucket.units !== 'object') bucket.units = {};
  let counted = 0;
  items.forEach(it => {
    if (!it || typeof it !== 'object') return;
    const type = String(it.t || it.type || '');
    if (!['pv', 'req', 'fill', 'imp'].includes(type)) return;
    const page = adSensePageKey(it.p || it.page);
    if (!page) return;
    if (type === 'pv') {
      const cell = bucket.pages[page] || (bucket.pages[page] = { pv: 0, uv: {} });
      cell.pv = (cell.pv || 0) + 1;
      if (!cell.uv || typeof cell.uv !== 'object') cell.uv = {};
      if (!cell.uv[key] && Object.keys(cell.uv).length < ADSENSE_MAX_UV_PER_DAY) cell.uv[key] = 1;
      counted++;
      return;
    }
    const unit = String(it.u || it.unit || '');
    if (!ADSENSE_UNITS[unit]) return;      // 位名写错的不进账，避免文件被灌垃圾
    const byPage = bucket.units[page] || (bucket.units[page] = {});
    const rec = byPage[unit] || (byPage[unit] = { req: { pv: 0, uv: {} }, fill: { pv: 0, uv: {} }, imp: { pv: 0, uv: {} } });
    const target = rec[type] || (rec[type] = { pv: 0, uv: {} });
    target.pv = (target.pv || 0) + 1;
    if (!target.uv || typeof target.uv !== 'object') target.uv = {};
    if (!target.uv[key] && Object.keys(target.uv).length < ADSENSE_MAX_UV_PER_DAY) target.uv[key] = 1;
    counted++;
  });
  if (counted) { adPurgeDays(); scheduleAdsenseSave(); }
  res.json({ ok: true, counted });
});

// 后台只读：页面表 + 页面×位置表。?days=1|7|30|90（默认 7）。
// 次数跨天直接相加；人数按访问键跨天并起来去重（不是每天人数相加），和广告账同一把尺子。
app.get('/api/admin/adsense-stats', requireAdmin, (req, res) => {
  const want = Number(req.query.days);
  const span = [1, 7, 30, 90].includes(want) ? want : 7;
  const days = [];
  const now = new Date();
  for (let i = span - 1; i >= 0; i--) days.push(dateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - i)));
  const blank = () => ({ pv: 0, uv: new Set() });
  const pages = new Map();   // page -> { pv, uv, req, fill, imp }（req/fill/imp 各含 pv/uv）
  const units = new Map();   // `${page}|${unit}` -> 同上
  const byUnit = new Map();  // unit -> 同上（跨页面合计：页脚位在每个页面各记一行，这里并成一行看总量）
  const rowOf = (map, k) => {
    let r = map.get(k);
    if (!r) {
      r = { pv: 0, uv: new Set(), req: blank(), fill: blank(), imp: blank() };
      map.set(k, r);
    }
    return r;
  };
  const addCell = (target, src) => {
    if (!src) return;
    target.pv += Number(src.pv) || 0;
    if (src.uv && typeof src.uv === 'object') Object.keys(src.uv).forEach(k => target.uv.add(k));
  };
  const addRow = (row, cell) => {
    if (!cell) return;
    ['req', 'fill', 'imp'].forEach(t => addCell(row[t], cell[t]));
  };
  days.forEach(day => {
    const d = adsenseStats[day];
    if (!d) return;
    Object.keys(d.pages || {}).forEach(p => addCell(rowOf(pages, p), d.pages[p]));
    Object.keys(d.units || {}).forEach(p => {
      const byPage = d.units[p] || {};
      Object.keys(byPage).forEach(u => {
        const cell = byPage[u];
        addRow(rowOf(pages, p), cell);
        addRow(rowOf(units, p + '|' + u), cell);
        addRow(rowOf(byUnit, u), cell);
      });
    });
  });
  const rate = (a, b) => (b > 0 ? Math.round(a / b * 1000) / 10 : 0);   // 百分数，留一位小数
  const pageRows = Array.from(pages.entries()).map(([page, r]) => ({
    page,
    label: ADSENSE_PAGE_LABEL[page] || page,
    pv: r.pv, uv: r.uv.size,
    req: r.req.pv, reqUv: r.req.uv.size,
    fill: r.fill.pv, fillUv: r.fill.uv.size,
    imp: r.imp.pv, impUv: r.imp.uv.size,
    fillRate: rate(r.fill.pv, r.req.pv),
    impRate: rate(r.imp.pv, r.req.pv),
    impPerUv: r.uv.size ? Math.round(r.imp.pv / r.uv.size * 10) / 10 : 0
  })).sort((a, b) => b.imp - a.imp || b.pv - a.pv);
  const unitRows = Array.from(units.entries()).map(([k, r]) => {
    const [page, unit] = k.split('|');
    const meta = ADSENSE_UNITS[unit] || { label: unit, size: '' };
    return {
      page,
      pageLabel: ADSENSE_PAGE_LABEL[page] || page,
      unit, label: meta.label, size: meta.size,
      req: r.req.pv, reqUv: r.req.uv.size,
      fill: r.fill.pv, fillUv: r.fill.uv.size,
      imp: r.imp.pv, impUv: r.imp.uv.size,
      fillRate: rate(r.fill.pv, r.req.pv),
      impRate: rate(r.imp.pv, r.req.pv),
      // 「每千次请求看到多少」——判断这个位值不值得留，比单纯看曝光数好用
      impPerKReq: r.req.pv ? Math.round(r.imp.pv / r.req.pv * 1000) : 0
    };
  }).sort((a, b) => b.imp - a.imp || b.req - a.req);
  const unitTotals = Array.from(byUnit.entries()).map(([unit, r]) => {
    const meta = ADSENSE_UNITS[unit] || { label: unit, size: '' };
    return {
      unit, label: meta.label, size: meta.size,
      pages: new Set(unitRows.filter(x => x.unit === unit).map(x => x.page)).size,
      req: r.req.pv, fill: r.fill.pv, imp: r.imp.pv,
      reqUv: r.req.uv.size, fillUv: r.fill.uv.size, impUv: r.imp.uv.size,
      fillRate: rate(r.fill.pv, r.req.pv),
      impRate: rate(r.imp.pv, r.req.pv)
    };
  }).sort((a, b) => b.imp - a.imp || b.req - a.req);
  const totals = { pv: 0, uv: new Set(), req: 0, reqUv: new Set(), fill: 0, fillUv: new Set(), imp: 0, impUv: new Set() };
  pages.forEach(r => {
    totals.pv += r.pv;
    r.uv.forEach(k => totals.uv.add(k));
    ['req', 'fill', 'imp'].forEach(t => {
      totals[t] += r[t].pv;
      r[t].uv.forEach(k => totals[t + 'Uv'].add(k));
    });
  });
  res.json({
    span, days,
    from: days[0], to: days[days.length - 1],
    units: ADSENSE_UNITS, pageLabels: ADSENSE_PAGE_LABEL,
    pages: pageRows, unitRows, unitTotals,
    // 只报「它的页面有人看、但这个位一次都没被请求」的异常；页面本身没流量的位不列，否则一屏全是名字
    missingUnits: (() => {
      const seen = new Set(unitRows.map(r => r.unit));
      const active = new Set(pageRows.filter(r => r.pv > 0).map(r => r.page));
      if (!active.size) return [];
      const standaloneHit = [...active].some(p => STANDALONE_PAGES.has(p));
      return Object.keys(ADSENSE_UNITS).filter(u => {
        if (seen.has(u)) return false;
        const meta = ADSENSE_UNITS[u];
        if (meta.page === '*') return true;                    // 全站位（页脚）：只要有页面有人看就该被请求过
        if (meta.page === 'standalone') return standaloneHit;  // 独立内容页的位：只有那些页有流量时才算异常
        return active.has(meta.page);
      }).map(u => ({ unit: u, label: ADSENSE_UNITS[u].label, page: ADSENSE_UNITS[u].page === 'standalone' ? '独立页' : ADSENSE_UNITS[u].page }));
    })(),
    totals: {
      pv: totals.pv, uv: totals.uv.size,
      req: totals.req, reqUv: totals.reqUv.size,
      fill: totals.fill, fillUv: totals.fillUv.size,
      imp: totals.imp, impUv: totals.impUv.size,
      fillRate: rate(totals.fill, totals.req),
      impRate: rate(totals.imp, totals.req),
      impPerUv: totals.uv.size ? Math.round(totals.imp / totals.uv.size * 10) / 10 : 0
    }
  });
});

// ---------- 作品对比工具使用账（2026-12-17）----------
// 站长问「大家常比的」有没有进后台：原先是空态按人气凑的假起手，真实对比行为一笔都没记。
// 从此把对比工具的使用记下来，回答「自己做的对比到底有没有人用」：
//   page   打开 /compare 对比页（含带 ids 深链）
//   modal  发现页勾选后点「开始对比」弹出对比表
//   combo  真正形成了一组 2–3 件对比（记下是哪几件）
//   out    从对比表点进某件作品详情（记下哪件）
// 结构：{ 'YYYY-MM-DD': { ev: { <type>: { pv, uv:{key:1} } }, combos: { 'a|b': n }, out: { <id>: n } } }
// 人数按访客键当天去重（和广告账同一把尺子）；站长本人 / 流量排除名单不进账，自己测的不污染。
// 不碰曝光名额、不扣灯火、不影响任何排序，跟 work-surface-stats 完全分开。
const COMPARE_EV_TYPES = ['page', 'modal', 'combo', 'out'];
const COMPARE_MAX_COMBOS_PER_DAY = 5000;   // 单日不同组合上限，防异常流量把文件撑爆
let compareStats = readJSON('compare-stats.json', {});
if (!compareStats || typeof compareStats !== 'object' || Array.isArray(compareStats)) compareStats = {};
let compareSaveTimer = null;
function scheduleCompareSave() {
  if (compareSaveTimer) return;
  compareSaveTimer = setTimeout(() => {
    compareSaveTimer = null;
    try { writeJSONAsync('compare-stats.json', compareStats); }
    catch (e) { /* 统计失败不影响浏览 */ }
  }, 3000);
}
app.post('/api/compare/track', (req, res) => {
  const body = req.body || {};
  const type = String(body.t || '');
  if (!COMPARE_EV_TYPES.includes(type)) return res.json({ ok: true, counted: 0 });
  const me = currentUser(req);
  if (me && Array.isArray(siteOwners) && siteOwners.includes(me.username)) return res.json({ ok: true, skipped: 'owner' });
  const key = adVisitorKey(req);
  if (visitExcludeSet().has(key)) return res.json({ ok: true, skipped: 'exclude' });
  if (!rateLimit('cmp:' + key, 200, 60000)) return res.json({ ok: true, counted: 0 });
  const rawIds = Array.isArray(body.ids) ? body.ids.map(x => String(x || '')).filter(Boolean) : [];
  // 只认在架作品：乱传的 id 不进账，避免文件被灌垃圾
  const ids = Array.from(new Set(rawIds)).filter(id => works.find(w => w.id === id)).slice(0, 3);
  const day = dateKey();
  let bucket = compareStats[day];
  if (!bucket || typeof bucket !== 'object') bucket = compareStats[day] = {};
  if (!bucket.ev || typeof bucket.ev !== 'object') bucket.ev = {};
  if (!bucket.combos || typeof bucket.combos !== 'object') bucket.combos = {};
  if (!bucket.out || typeof bucket.out !== 'object') bucket.out = {};
  if (type === 'combo') {
    if (ids.length < 2) return res.json({ ok: true, counted: 0 });
    const ck = ids.slice().sort().join('|');
    if (!bucket.combos[ck] && Object.keys(bucket.combos).length >= COMPARE_MAX_COMBOS_PER_DAY) return res.json({ ok: true, counted: 0 });
    bucket.combos[ck] = (Number(bucket.combos[ck]) || 0) + 1;
  } else if (type === 'out') {
    if (!ids.length) return res.json({ ok: true, counted: 0 });
    bucket.out[ids[0]] = (Number(bucket.out[ids[0]]) || 0) + 1;
  }
  const cell = bucket.ev[type] || (bucket.ev[type] = { pv: 0, uv: {} });
  cell.pv = (Number(cell.pv) || 0) + 1;
  if (!cell.uv || typeof cell.uv !== 'object' || Array.isArray(cell.uv)) cell.uv = {};
  if (!cell.uv[key] && Object.keys(cell.uv).length < AD_UV_MAX_PER_DAY) cell.uv[key] = 1;
  const days = Object.keys(compareStats).sort();
  while (days.length > AD_STATS_RETENTION_DAYS) delete compareStats[days.shift()];
  scheduleCompareSave();
  res.json({ ok: true, counted: 1 });
});

// 后台只读：对比工具使用账。?days=1|7|30|90（默认 7）。
// 次数窗口内相加；人数按访客键跨天并起来去重（不是每天人数相加），和广告账同一把尺子。
app.get('/api/admin/compare-stats', requireAdmin, (req, res) => {
  const want = Number(req.query.days);
  const span = [1, 7, 30, 90].includes(want) ? want : 7;
  const days = [];
  const now = new Date();
  for (let i = span - 1; i >= 0; i--) days.push(dateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - i)));
  const blank = () => ({ pv: 0, uv: new Set() });
  const totals = { page: blank(), modal: blank(), combo: blank(), out: blank() };
  const comboMap = new Map();
  const workCombo = new Map();
  const workOut = new Map();
  const byDay = [];
  days.forEach(day => {
    const b = compareStats[day];
    const row = { day };
    COMPARE_EV_TYPES.forEach(t => {
      const c = b && b.ev && b.ev[t];
      row[t + 'Pv'] = Number(c && c.pv) || 0;
      row[t + 'Uv'] = c && c.uv && typeof c.uv === 'object' ? Object.keys(c.uv).length : 0;
      if (c) {
        totals[t].pv += row[t + 'Pv'];
        if (c.uv && typeof c.uv === 'object') Object.keys(c.uv).forEach(k => totals[t].uv.add(k));
      }
    });
    let has = false;
    if (b && b.combos && typeof b.combos === 'object') {
      Object.keys(b.combos).forEach(k => {
        const n = Number(b.combos[k]) || 0;
        if (!n) return;
        has = true;
        comboMap.set(k, (comboMap.get(k) || 0) + n);
        k.split('|').forEach(id => workCombo.set(id, (workCombo.get(id) || 0) + n));
      });
    }
    if (b && b.out && typeof b.out === 'object') {
      Object.keys(b.out).forEach(id => {
        const n = Number(b.out[id]) || 0;
        if (!n) return;
        has = true;
        workOut.set(id, (workOut.get(id) || 0) + n);
      });
    }
    if (has || row.pagePv || row.modalPv) byDay.push(row);
  });
  const wOf = id => works.find(x => x.id === id);
  const workIds = new Set([...workCombo.keys(), ...workOut.keys()]);
  const topWorks = Array.from(workIds).map(id => {
    const w = wOf(id);
    return {
      id,
      title: w ? (w.title || id) : id,
      author: w ? (w.authorName || w.author || '') : '',
      alive: !!w,
      combo: workCombo.get(id) || 0,
      out: workOut.get(id) || 0
    };
  }).sort((a, b) => b.combo - a.combo || b.out - a.out || a.id.localeCompare(b.id)).slice(0, 50);
  const topCombos = Array.from(comboMap.entries()).map(([k, count]) => {
    const ids = k.split('|');
    return { ids, titles: ids.map(id => { const w = wOf(id); return w ? (w.title || id) : id; }), count };
  }).sort((a, b) => b.count - a.count || a.ids.join('|').localeCompare(b.ids.join('|'))).slice(0, 30);
  const tot = t => ({ pv: totals[t].pv, uv: totals[t].uv.size });
  res.json({
    span, from: days[0], to: days[days.length - 1],
    totals: { page: tot('page'), modal: tot('modal'), combo: tot('combo'), out: tot('out') },
    byDay, topWorks, topCombos
  });
});

// ---------- 计费去重桶：跨重启活着（2026-11-14 修） ----------
// 以前借 rateLimit 的桶做「同一访客 24h 只扣 1 次」，但那只存在内存里：
// 每次 deploy / pm2 restart 内存清零，同一访客当天就被扣第二次、第三次——
// 买曝光的人等于在替我们发版买单（11-14 查账发现 9 次计费对 5 个 UV，两单多扣 18 盏）。
// 扣费账必须跨重启，所以单独落盘：data/ad-bill.json = { "<key>": { start, count } }。
// 语义与 rateLimit(key, limit, windowMs) 完全一致，只有一点不同——桶在磁盘上。
// 窗口仍是 24h 滚动（从首次计数起算），不是自然日，跨零点刷也占不到便宜。
const AD_BILL_FILE = 'ad-bill.json';
const AD_BILL_MAX_KEYS = 30000;     // 只防文件无限长；正常一天几百条，24h 后自然淘汰
let adBillMap = new Map();
{
  const raw = readJSON(AD_BILL_FILE, {}) || {};
  const now = Date.now();
  Object.keys(raw).forEach(k => {
    const v = raw[k];
    // 兼容收工版本：手写成纯数字（= 首次计数时间）也能读
    const start = typeof v === 'number' ? v : Number(v && v.start);
    const count = typeof v === 'number' ? 1 : (Number(v && v.count) || 1);
    if (Number.isFinite(start) && start > 0 && now - start <= REDEEM_DAY_MS) adBillMap.set(k, { start, count });
  });
}
let adBillSaveTimer = null;
function adBillPersist() {
  try {
    const now = Date.now();
    const out = {};
    adBillMap.forEach((v, k) => {
      if (now - v.start <= REDEEM_DAY_MS) out[k] = v;   // 过窗口的顺手丢掉，文件不会越滚越大
      else adBillMap.delete(k);
    });
    writeJSON(AD_BILL_FILE, out);
  } catch (e) { console.error('[adBill]', e.message); }
}
function adBillSave() {
  if (adBillSaveTimer) return;
  adBillSaveTimer = setTimeout(() => { adBillSaveTimer = null; adBillPersist(); }, 500);
}
// 与 rateLimit 同签名同语义：窗口内第 1..limit 次返回 true（可以扣），超出返回 false
function adBillLimit(key, limit, windowMs) {
  const now = Date.now();
  const rec = adBillMap.get(key);
  if (!rec || now - rec.start > windowMs) {
    if (adBillMap.size >= AD_BILL_MAX_KEYS) {
      adBillMap.forEach((v, k) => { if (now - v.start > windowMs) adBillMap.delete(k); });
    }
    adBillMap.set(key, { start: now, count: 1 });
    adBillSave();
    return true;
  }
  rec.count += 1;
  adBillSave();
  return rec.count <= limit;
}
// 退出 / 重启前把最后 500ms 里的几次补上（挂进 flushPendingWrites，见文件末尾 installFlushHooks）
function flushAdBill() {
  if (!adBillSaveTimer) return;
  clearTimeout(adBillSaveTimer);
  adBillSaveTimer = null;
  adBillPersist();
}

// ---------- 推广展示频控：每天按访客 / IP 限制同一条推广的曝光次数（2026-11-22 站长定）----------
// 与计费去重（ad-bill.json，决定扣不扣额度）是两码事：这里是「还展不展示给这个人」。
// 规则（按自然日，跨零点归零）：
//   · 用户自己投的推广（source=redeem、非 comp）：同一访客每天最多 3 次
//     （登录按账号、未登录按本机 vid、都没有才按 IP 兜底；下发和曝光都带 vid，共享出口不互相挤占）。
//   · 站长代投（comp）：同一 IP 每天最多 7 次（不认访客 ID，代投口径就是 IP）。
// 到顶就不再给这个人下发这条广告（等于不再展示），次日自动恢复。
// 落盘 ad-viewcap.json = { 'YYYY-MM-DD': { <adId>: { <key>: count } } }，跨重启不丢；只留近 2 天。
const AD_VIEWCAP_FILE = 'ad-viewcap.json';
const AD_VIEWCAP_PAID = 3;            // 用户自己投：每访客 / 每 IP 每天最多 3 次
const AD_VIEWCAP_COMP = 7;            // 站长代投：每 IP 每天最多 7 次
const AD_VIEWCAP_KEEP_DAYS = 2;
let adViewCap = readJSON(AD_VIEWCAP_FILE, {});
if (!adViewCap || typeof adViewCap !== 'object' || Array.isArray(adViewCap)) adViewCap = {};
{
  const today = dateKey();
  Object.keys(adViewCap).forEach(d => {
    if ((Date.parse(today) - Date.parse(d)) / 86400000 >= AD_VIEWCAP_KEEP_DAYS) delete adViewCap[d];
  });
}
let adViewCapSaveTimer = null;
function adViewCapPersist() {
  try {
    const today = dateKey();
    const out = {};
    Object.keys(adViewCap).forEach(d => {
      if ((Date.parse(today) - Date.parse(d)) / 86400000 < AD_VIEWCAP_KEEP_DAYS) out[d] = adViewCap[d];
    });
    writeJSON(AD_VIEWCAP_FILE, out);
  } catch (e) { console.error('[adViewCap]', e.message); }
}
function adViewCapSave() {
  if (adViewCapSaveTimer) return;
  adViewCapSaveTimer = setTimeout(() => { adViewCapSaveTimer = null; adViewCapPersist(); }, 1000);
}
function flushAdViewCap() {
  if (!adViewCapSaveTimer) return;
  clearTimeout(adViewCapSaveTimer);
  adViewCapSaveTimer = null;
  adViewCapPersist();
}
// 计数用的身份 key：代投只认 IP；自投按访客身份（登录账号 / 未登录本机 vid / 都没有才 IP 兜底）。
// 自投不并记 IP 维度——公司/校园共享出口下几十人共用一 IP，并记会互相挤占 3 次额度。
function adViewCapKeys(ad, req) {
  if (adIsComp(ad)) return ['ip:' + clientIp(req)];    // 代投：只看 IP
  return [adVisitorKey(req)];                          // 自投：登录账号 / vid / 兜底 IP，单独算
}
function adViewCapLimit(ad) { return adIsComp(ad) ? AD_VIEWCAP_COMP : AD_VIEWCAP_PAID; }
// 曝光时记一次：给这条广告在访客/IP 各维度 +1。返回是否至少一个维度已到上限。
function bumpAdViewCap(ad, req) {
  const day = dateKey();
  const byAd = adViewCap[day] || (adViewCap[day] = {});
  const bucket = byAd[ad.id] || (byAd[ad.id] = {});
  const limit = adViewCapLimit(ad);
  let reached = false;
  adViewCapKeys(ad, req).forEach(k => {
    bucket[k] = (bucket[k] || 0) + 1;
    if (bucket[k] >= limit) reached = true;
  });
  adViewCapSave();
  return reached;
}
// 下发时判断：这个访客/IP 今天是否已经看满这条广告（任一维度到顶）。
function adViewCapReached(ad, req) {
  const bucket = (adViewCap[dateKey()] || {})[ad.id];
  if (!bucket) return false;
  const limit = adViewCapLimit(ad);
  return adViewCapKeys(ad, req).some(k => (bucket[k] || 0) >= limit);
}
// 一条广告是否纳入频控：只管灯火推广（redeem），运营广告（admin）照旧每页展示。
function adViewCapApplies(ad) { return !!ad && ad.source === 'redeem'; }

// 下发前的最终挑池：先滤掉当前访客今天看满 7 次（代投按 IP）的单，再按优先级挑；
// 某个位剩下的条数不够同屏上限时，把被优先级挤掉、但自己没到频控的单补进来。
// 2026-11-22 修（站长「用完接着补，别留空」）：以前顺序是反的——owner 代投先在优先级里
// 把买家单全挤掉，再被频控滤掉 4 条，造梦者右栏就只剩 2 条、没得补。现在先滤再挑，
// 挑完不够就把落选的补回来；「优先」只决定谁先上场，不该让位置空着。
// 同日追加兜底：这个位「所有单都到顶」时（重度访客一上午就能刷满），从已到顶的单里
// 挑今天看得最少的接着上——频控是为了别烦人，不是为了留空位；空了只会让人以为没人投。
function visibleAdsFor(req) {
  // 随机位（2026-12-02 二次收紧）：每次下发为每条 random-web 单抽一个落点面，只在那一面进池。
  // 一次下发内落点固定（同一张卡不会同时铺在多个面），下次下发（刷新/重拉数据）可能换面。
  // 必须浅拷贝——activeAds() 返回的是 ads 原对象引用，直接挂 randomLanding 会被 scheduleAdSave 落盘。
  // 2026-12-08 站长「那么多随机的，补啊」：/stars 自荐位真实在投 0 单，六面均分经常只落 1 张卡（12-24 起七面）。
  // 先按后台 starsSide 算出缺口，从随机单里抽同数量的落点定到 stars-promo，其余仍从另外五面抽；
  // 每条单本次仍只落一面（不破坏 12-02 的一次只落一面的收紧），右栏就能按配置摆满。
  const disp = readAdDisplay();
  // 定点投放（2026-12-22）：带了目标地区的单只投给匹配访客（默认不选 = 不限地区，照旧全量下发）。
  // 访客地区由前置中间件按出口 IP 算好挂在 req._visitorArea，查不到地区的访客看不到定点单。
  const visitorArea = req && req._visitorArea;
  const all = activeAds()
    .filter(a => !adGeoOf(a) || geoAudienceMatch(adGeoOf(a), visitorArea))
    .map(a => (a && a.slot === 'random-web' ? Object.assign({}, a) : a));
  const eligible = all.filter(a => !adViewCapApplies(a) || !adViewCapReached(a, req));
  const randoms = eligible.filter(a => a.slot === 'random-web');
  const realStars = eligible.filter(a => a.slot === 'stars-promo').length;
  const starsFill = Math.max(0, Math.min(disp.starsSide, randoms.length) - realStars);
  // Fisher-Yates 洗牌：先抽出补位的单，避免同一批随机单每次都固定在补位上。
  for (let i = randoms.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const t = randoms[i]; randoms[i] = randoms[j]; randoms[j] = t;
  }
  const otherSurfaces = RANDOM_WEB_SURFACES.filter(s => s !== 'stars-promo');
  randoms.forEach((a, i) => {
    a.randomLanding = i < starsFill
      ? 'stars-promo'
      : otherSurfaces[Math.floor(Math.random() * otherSurfaces.length)];
  });
  const picked = applyPromoPriority(eligible);
  const pickedIds = new Set(picked.map(a => a.id));
  // 同屏上限：2026-12-01 rank 拆成四个语义位后各管各的条数（条数配置键沿用旧名）；
  // 老 rank 单（LEGACY_RANK_SURFACES 通配）经 adMatchesSlot 计入这四个面的池子，口径与拆分前一致。
  // 别写死——站长把条数调小后，下发池也跟着收，免得前端随机时把该露脸的稀释掉。
  const need = {
    // 2026-12-26 站长定：rank-top（榜单页头通栏）撤掉，不再下发/补位，后台配置也一并移除
    'rank-side': disp.rankSide,
    'bar-side': disp.barSide,
    'cr-side': disp.crSide,
    'topics-side': disp.topicsSide,
    'bar-post': disp.barPostSide,
    // 每日之星右栏自荐位（2026-12-07 合一位）：跟右栏竖排位同款，同屏条数后台可配（starsSide）；
    // 随机位落到这一面的单也计入。注意 need 只管「补足」，SSR 渲染处还要按配置截取
    'stars-promo': disp.starsSide,
    'discover-first': 1,
    'lite-first': 1,      // 极简版·随便看看第一格：一次一条，按设备形态下发前先收一条进池
    'discover-lamp': 1,   // 一盏：发现页第二排每页最多展示一条，多条在投时前端随机挑
    'discover-line': 1,
    // 梦友推荐·点亮一天：首页右栏独立区块同屏最多 5 条，服务端下发 5 条供前端上下排列展示。
    // 2026-12-17 站长定：上限由 6 收到 5（右栏 300px 六条偏挤），与前端 SPOTLIGHT_MAX 同步。
    spotlight: 5,
    detail: disp.detailSide,
    'list-first': 1,
    'home-top': 2,
    'home-bottom': 2,
    'top-banner': 1,   // 站头横幅位一次只挂一条（SSR 直出，这里只为让它进 /api/ads 供「看效果」圈红）
    // 页脚徽章位跟固定徽章并列常驻（2026-12-09 改并列），最多 3 枚——和前端 FB_BADGE_MAX 保持一致，
    // 这里管「至少下发几条够摆」，前端管「最多渲染几条」，两边都压住才不会把页脚撑爆。
    'footer-badge': 3,
    footer: 3
  };
  // 这位访客对某条广告今天已经看的次数（兜底排序用：看得最少的先补上来）
  const seenCount = a => {
    const bucket = (adViewCap[dateKey()] || {})[a.id];
    if (!bucket) return 0;
    return adViewCapKeys(a, req).reduce((n, k) => Math.max(n, bucket[k] || 0), 0);
  };
  const extras = [];
  Object.keys(need).forEach(slot => {
    let have = picked.reduce((n, a) => n + (adMatchesSlot(a, slot) ? 1 : 0), 0);
    if (have >= need[slot]) return;
    // 只补到够展示：补太多会把高优先级的单稀释掉（它们本来靠 prio 抢到上场机会）。
    for (const a of eligible) {
      if (have >= need[slot]) break;
      if (adMatchesSlot(a, slot) && !pickedIds.has(a.id)) {
        pickedIds.add(a.id);
        extras.push(a);
        have++;
      }
    }
    // 全到顶的兜底：没到顶的补完了还缺，就从已到顶的单里按「今天看得最少」接着补，
    // 补到同屏上限为止——位不能空着，哪怕这个访客今天已经把额度看完了。
    if (have < need[slot]) {
      const exhausted = all
        .filter(a => adMatchesSlot(a, slot) && adViewCapApplies(a) && !pickedIds.has(a.id))
        .sort((x, y) => seenCount(x) - seenCount(y));
      for (const a of exhausted) {
        if (have >= need[slot]) break;
        pickedIds.add(a.id);
        extras.push(a);
        have++;
      }
    }
  });
  return picked.concat(extras);
}

// 点击 / 关闭 的 PV/UV：与曝光同一本账（ad-stats.json，同一天同一条广告下加字段），
// 结构：{ 'YYYY-MM-DD': { <adId>: { pv, uv, clk: { pv, uv }, close: { pv, uv } } } }
// 老数据没有 clk / close 字段，读的时候按 0 兜底，不需要迁移。
function trackAdCount(adId, req, field) {
  const day = dateKey();
  const bucket = adStats[day] || (adStats[day] = {});
  const st = bucket[adId] || (bucket[adId] = { pv: 0, uv: {} });
  const rec = st[field] || (st[field] = { pv: 0, uv: {} });
  rec.pv = (rec.pv || 0) + 1;
  if (!rec.uv) rec.uv = {};
  const k = adVisitorKey(req);
  if (!rec.uv[k] && Object.keys(rec.uv).length < AD_UV_MAX_PER_DAY) rec.uv[k] = 1;
  scheduleAdStatsSave();
}

// 按「实际展示位置」记一次曝光（2026-12-09）：与订单/投放人无关，卡出现在哪就记哪。
// 同一访客当天同位置只算 1 个 UV，与 ad-stats 的 adVisitorKey 口径一致；90 天淘汰同样对齐。
function trackSlotExposure(slot, adId, req) {
  if (!SLOT_EXPOSURE_KEYS.includes(slot)) return;
  // 与 trackAdShow 一致：作者本人看自己的推广属于预览，不算位置曝光（不分投放来源，但本人预览排除）。
  const ad = ads.find(a => a.id === adId);
  const aw = ad && ad.workId && works.find(x => x.id === ad.workId);
  const user = currentUser(req);
  if (ad && user && aw && aw.userId && aw.userId === user.id) return;
  const day = dateKey();
  const bucket = adSlotExposure[day] || (adSlotExposure[day] = {});
  const st = bucket[slot] || (bucket[slot] = { pv: 0, uv: {} });
  st.pv = (st.pv || 0) + 1;
  if (!st.uv) st.uv = {};
  const k = adVisitorKey(req);
  if (!st.uv[k] && Object.keys(st.uv).length < AD_UV_MAX_PER_DAY) st.uv[k] = 1;
  const days = Object.keys(adSlotExposure).sort();
  while (days.length > AD_STATS_RETENTION_DAYS) delete adSlotExposure[days.shift()];
  scheduleAdStatsSave();
}

function trackAdShow(adId, req) {
  const ad = ads.find(a => a.id === adId);
  // 作者本人看自己的推广：不计入曝光统计、也不扣展示额度（自己预览不该烧自己买的灯火）
  const aw = ad && ad.workId && works.find(x => x.id === ad.workId);
  const user = currentUser(req);
  if (ad && user && aw && aw.userId && aw.userId === user.id) return;
  // 梦友推荐（按次从余额扣）：先看余额够不够，不够直接下线（这次曝光也不记）；
  // 扣费在记完 PV / 频控通过之后，同访客 24h 1 次、同 IP 20 次与曝光包同口径。
  const rw = ad && ad.source === 'redeem' ? redemptions.find(x => x.id === ad.redemptionId) : null;
  const wallet = !!(rw && rw.walletBilled && ad.slot === 'spotlight');
  if (wallet) {
    const u0 = redeemUnitOf(rw, ad.slot);
    if (shareStatsOf(rw.userId).points < u0) {
      ad.active = false;
      scheduleAdSave();
      finishRedemption(rw.id, 'used_up');
      return;
    }
  }
  // 2026-12-26 站长（曝光人数 > 曝光次数）：计费与统计共用同一道闸门，先把「这次能不能扣额度」判出来——
  // 同访客 24h 只扣 1 次（ad-bill-pv）、同 IP 24h 最多扣 20 次（ad-bill-ip-pv，兜底清缓存换 vid 的脚本）。
  // 以前闸门挡下时照记 PV 也照记新 UV：12-25 一个 AWS IP 换了 129 个 vid 报曝光，只扣到 20 次额度，
  // 却给「N 人看到」注了 129 个人头，人数反超曝光次数。现在新访客被同 IP 上限挡下的只记 PV、不记新 UV；
  // 同一访客 24h 内再看（访客闸门挡下）照旧记 UV（key 早就记过，不影响跨天并集与每日 UV）。
  // billKind：'' = 不走计费（代投 / 老买断 / 纯点击包 / 已无额度）；'wallet' = 按次扣余额；'budget' = 扣曝光额度
  let billKind = '';
  if (wallet) billKind = 'wallet';
  else if (ad && ad.source === 'redeem' && !(ad && ad.redemptionId && isLegacyFlatRedemption(rw)) && (ad.budget || 0) > 0) billKind = 'budget';
  const k = adVisitorKey(req);
  let visitorOk = true, ipOk = true;
  if (billKind) {
    visitorOk = adBillLimit('ad-bill-pv:' + k + ':' + adId, REDEEM_DAY_CAP_VIEWS, REDEEM_DAY_MS);
    if (visitorOk) ipOk = adBillLimit('ad-bill-ip-pv:' + clientIp(req) + ':' + adId, REDEEM_IP_CAP_VIEWS, REDEEM_DAY_MS);
  }
  const ipBlockedNew = !!billKind && visitorOk && !ipOk;   // 新访客撞到同 IP 24h 上限：只记 PV 不记新 UV
  const day = dateKey();
  const bucket = adStats[day] || (adStats[day] = {});
  const st = bucket[adId] || (bucket[adId] = { pv: 0, uv: {} });
  st.pv = (st.pv || 0) + 1;
  if (!st.uv) st.uv = {};
  if (!ipBlockedNew && !st.uv[k] && Object.keys(st.uv).length < AD_UV_MAX_PER_DAY) st.uv[k] = 1;
  const days = Object.keys(adStats).sort();
  while (days.length > AD_STATS_RETENTION_DAYS) delete adStats[days.shift()];
  scheduleAdStatsSave();
  // 展示频控：给这条推广记一次当天曝光（用户投每访客 3 次、代投每 IP 7 次，到顶不再下发）。
  // 只记数、不影响 PV/UV 统计与计费；判定在下发接口 adViewCapReached 里做。
  if (adViewCapApplies(ad)) bumpAdViewCap(ad, req);
  // 不走计费 / 被闸门挡下：超出的曝光照常展示、照记 PV，只是不扣这一单的额度
  if (!billKind || !visitorOk || !ipOk) return;
  // 梦友推荐按次从余额扣：每有效曝光扣 unit 盏，余额扣完立刻下线并扶正队头。
  if (wallet) {
    const unit = redeemUnitOf(rw, ad.slot);
    if (!redeemWalletCharge(rw, unit)) {
      ad.active = false;
      scheduleAdSave();
      finishRedemption(rw.id, 'used_up');
      return;
    }
    rw.spent = (rw.spent || 0) + unit;
    rw.used = (rw.used || 0) + 1;
    rw.price = (rw.price || 0) + unit;
    saveRedemptions();
    if (shareStatsOf(rw.userId).points < unit) {
      ad.active = false;
      scheduleAdSave();
      finishRedemption(rw.id, 'used_up');
    } else {
      scheduleAdSave();
    }
    return;
  }
  // 积分兑换的广告：每次有效曝光扣 1 次展示额度，扣完就下线（订单转 used_up）。
  // 纯点击包广告（views=0）、买断位（梦友推荐·点亮一天）不走计费，上面已按 billKind 分流/return。
  // 计费闸门（同访客 24h 1 次 + 同 IP 24h 20 次，adBillLimit 落盘版跨重启不丢）
  // 已上移到记统计之前统一判，这里只扣曝光额度。
  ad.budget = Math.max(0, (ad.budget || 0) - 1);
  if (ad.budget <= 0) {
    ad.active = false;
    finishRedemption(ad.redemptionId, 'used_up');
  }
  scheduleAdSave();
}

// 单支广告的统计：累计 PV / UV、今日 PV / UV，以及点击 UV（点击次数即 a.clicks，
// 与之同一防刷口径，二者上线后同步增长）和关闭次数 / 关闭人数。
// 注意：点击 UV / 关闭是 2026-11-04 才开始记的，之前的点击只有累计总数、关闭完全没记。
function adStatsOf(adId) {
  const today = dateKey();
  let pv = 0;
  const uv = new Set();
  let todayPv = 0, todayUv = 0;
  let closePv = 0;
  const clickUv = new Set(), closeUv = new Set();
  // 投放周期（first~last）与近 7 天曝光/点击：给「对外投放报表」用的口径，
  // 纯只读聚合，不碰任何落盘数据。近 7 天按「今天往前推 7×24h」算，与外链看板同一算法。
  let first = '', last = '';
  let d7pv = 0, d7clk = 0;
  const NOW7 = Date.now() - 7 * 86400000;
  Object.keys(adStats).forEach(d => {
    const st = adStats[d] && adStats[d][adId];
    if (!st) return;
    if (!first || d < first) first = d;
    if (!last || d > last) last = d;
    const t = Date.parse(d + 'T12:00:00') || 0;
    if (t >= NOW7) { d7pv += st.pv || 0; d7clk += (st.clk && st.clk.pv) || 0; }
    pv += st.pv || 0;
    Object.keys(st.uv || {}).forEach(k => uv.add(k));
    if (st.clk) Object.keys(st.clk.uv || {}).forEach(k => clickUv.add(k));
    if (st.close) {
      closePv += st.close.pv || 0;
      Object.keys(st.close.uv || {}).forEach(k => closeUv.add(k));
    }
    if (d === today) { todayPv = st.pv || 0; todayUv = Object.keys(st.uv || {}).length; }
  });
  return { pv, uv: uv.size, todayPv, todayUv, clickUv: clickUv.size, closePv, closeUv: closeUv.size, first, last, d7pv, d7clk };
}

app.get('/api/ads', (req, res) => {
  res.set('Cache-Control', 'no-cache');
  // gate：各广告位「每人每天最多展示几次」，后台可改，前端按它做频控（0 = 不限制）
  // priority：投放权重（user 优先用户 / owner 优先站长 / tie 平级），池子已按它挑过一遍，
  // 前端照单渲染即可；带回原值只为排查「为什么这条没出来」。
  // 展示频控：把当前访客/IP 今天已看满的推广剔除（用户投 3 次、代投 7 次），不再下发＝不再展示。
  // 2026-12-15 走 packAdsPayload：与首屏直出同一收口，作品快照按 workId 去重（详见该函数注释）。
  res.json(packAdsPayload(req));
});

// 曝光上报：每次展示都记 PV，UV 由访客身份去重。
// 只做一个很宽松的防刷（同一访客同广告 60 秒最多记 3 次），正常浏览完全不受影响。
// 按访客而不是 IP：共享出口下一个 IP 后面有很多人，按 IP 限会让别人的正常浏览漏记。
// 另外兑换广告还有一层「单访客 / 单 IP 每日计费上限」，见 trackAdShow：
// 被上限挡下的照记 PV、不扣额度（2026-12-26 起新访客被同 IP 上限挡下也不再记新 UV，防止刷量 vid 虚增人数）。
app.post('/api/ads/:id/impression', (req, res) => {
  // 2026-12-23：现金点亮条（light: 前缀）是固定时长买断、不按曝光计费，也不在 ads 表里；直接回 ok 不计账
  if (String(req.params.id || '').indexOf('light:') === 0) return res.json({ ok: true, counted: false });
  const a = ads.find(x => x.id === req.params.id);
  if (!a) return res.status(404).json({ error: '广告不存在' });
  if (!rateLimit('ad-pv:' + adVisitorKey(req) + ':' + a.id, 3, 60000)) {
    return res.json({ ok: true, counted: false });
  }
  trackAdShow(a.id, req);
  // 2026-12-09：SSR 自荐卡额外带 slot（目前只认 stars-promo），按实际展示位置另记一份曝光，
  // 与本单的 adId 曝光互不影响——报表「每日之星右栏自荐」行就看这本账，不再因随机位落点显示 0。
  const slot = String((req.query && req.query.slot) || (req.body && req.body.slot) || '');
  if (slot) trackSlotExposure(slot, a.id, req);
  res.json({ ok: true, counted: true });
});

// 点击：同一访客对同一支广告 60 秒内只记一次（同样按访客，共享 IP 不会互相盖掉）。
// 积分兑换的广告，点击额度是兑换时一起买好的：用一次扣一次额度，不额外扣积分；
// 额度用完后广告照常展示，点击只计数（不再计费），避免恶意点击把人积分掏空。
// 另有单访客 / 单 IP 每日计费上限（REDEEM_DAY_CAP_CLICKS / REDEEM_IP_CAP_CLICKS）：超出的点击照记、不扣额度。
app.post('/api/ads/:id/click', (req, res) => {
  if (String(req.params.id || '').indexOf('light:') === 0) return res.json({ ok: true });
  const a = ads.find(x => x.id === req.params.id);
  if (!a) return res.status(404).json({ error: '广告不存在' });
  // 作者本人点自己的推广：不计数、不扣点击额度（自己预览/自点不该烧自己买的灯火）
  const aw = a.workId && works.find(x => x.id === a.workId);
  const me = currentUser(req);
  if (me && aw && aw.userId && aw.userId === me.id) return res.json({ ok: true });
  if (rateLimit('ad-clk:' + adVisitorKey(req) + ':' + a.id, 1, 60000)) {
    a.clicks = (a.clicks || 0) + 1;
    trackAdCount(a.id, req, 'clk');   // 点击 UV：与 a.clicks 同一防刷口径，每次计数时顺手记访客
    scheduleAdSave();
    if (a.source === 'redeem' && a.redemptionId) {
      const r = redemptions.find(x => x.id === a.redemptionId && x.status === 'active');
      // 单访客 / 单 IP 日内扣费上限：超出的点击照常计数，但不再扣这一单的额度
      // （防竞品循环点空别人的点击包；访客口径同曝光，IP 只是兜底）
      // 走落盘版 adBillLimit：重启不能把「今天已经扣过」这件事忘掉，否则作者被重复扣点击额度
      const canBill = adBillLimit('ad-bill-clk:' + adVisitorKey(req) + ':' + a.id, REDEEM_DAY_CAP_CLICKS, REDEEM_DAY_MS)
        && adBillLimit('ad-bill-ip-clk:' + clientIp(req) + ':' + a.id, REDEEM_IP_CAP_CLICKS, REDEEM_DAY_MS);
      if (r && (a.clickLeft || 0) > 0 && canBill) {
        a.clickLeft = (a.clickLeft || 0) - 1;
        r.clickUsed = (r.clickUsed || 0) + 1;
        scheduleAdSave();
        saveRedemptions();
        // 纯点击包广告（没买展示）：点击额度用完就下线结算
        if ((a.clickLeft || 0) <= 0 && (r.views || 0) === 0) {
          a.active = false;
          finishRedemption(a.redemptionId, 'used_up');
          scheduleAdSave();
        }
      }
    }
  }
  res.json({ ok: true });
});

// 关闭上报：访客点了广告右上角的「不想看，关掉」。
// 只记数量（PV）和人数（UV），不影响展示、不影响计费；关闭本身仍记在访客本地（90 天不再出现）。
// 同一访客同广告 60 秒最多记 3 次，正常浏览（一次最多关一条）完全不受影响。
app.post('/api/ads/:id/close', (req, res) => {
  if (String(req.params.id || '').indexOf('light:') === 0) return res.json({ ok: true });
  const a = ads.find(x => x.id === req.params.id);
  if (!a) return res.status(404).json({ error: '广告不存在' });
  if (rateLimit('ad-close:' + adVisitorKey(req) + ':' + a.id, 3, 60000)) {
    trackAdCount(a.id, req, 'close');
  }
  res.json({ ok: true });
});


// ---------- 积分兑换广告位（按展示次数结算） ----------
// 积分账本统一走分享积分：兑换扣分、撤下退分都会进「分享明细」，用户能查得到。
function addPoints(uid, delta, kind, workId) {
  const rec = shareRecOf(uid);
  rec.points = Math.max(0, (rec.points || 0) + delta);
  // 管理员赠送/扣回的灯火单独记一本账，分享达人榜只排名用户挣来的分
  if (kind === 'admin') rec.adminPoints = Math.max(0, (rec.adminPoints || 0) + delta);
  // 外宣里程碑（渠道来访满 100 人一次性 +50）也是「推广挣来的」，进达人榜
  if (kind === 'promo') rec.promoPoints = Math.max(0, (rec.promoPoints || 0) + delta);
  pushShareLog(rec, kind, workId, delta);
  saveShareSoon();
  return rec.points;
}

// ---------- 开源作品奖励 ----------
// 标注开源的原创作品，系统一次性送 50 盏灯火并给上传者发站内消息（灯火可用于推荐）。
// 防刷两条：① 一件作品只送一次（反复开关不再发，靠 w.osBonusAt 记住）；
//          ② 同一个源码仓库只认第一次（换标题重复提交同一个 repo 不再给分）。
const OS_BONUS_POINTS = 50;
function repoKeyOf(url) {
  return String(url || '').trim().toLowerCase()
    .replace(/^https?:\/\//, '').replace(/^www\./, '')
    .replace(/\/+$/, '').replace(/\.git$/, '');
}
function grantOpenSourceBonus(w) {
  if (!w || w.openSource !== true || !w.userId || w.osBonusAt) return 0;
  const user = users.find(u => u.id === w.userId);
  if (!user) return 0;
  const key = repoKeyOf(w.repo);
  if (key && works.some(x => x !== w && x.osBonusAt && repoKeyOf(x.repo) === key)) {
    w.osBonus = 0;
    w.osBonusSkip = 'repo_used';   // 同一仓库已奖励过，记一笔便于后台排查
    return 0;
  }
  w.osBonusAt = new Date().toISOString();
  w.osBonus = OS_BONUS_POINTS;
  delete w.osBonusSkip;
  const points = addPoints(w.userId, OS_BONUS_POINTS, 'os', w.id);
  addNotice(w.userId, {
    kind: 'points',
    title: `开源作品奖励 +${OS_BONUS_POINTS} 盏灯火`,
    text: `「${w.title}」已标注为开源，系统赠送 ${OS_BONUS_POINTS} 盏灯火，可在「推荐」用于换推荐位。源码仓库在 GitHub 的，star 可以按 1:1 换灯火：star 涨了以后在个人菜单 /「我的」页点一下「更新 star 奖励」，系统按还没结算的部分发放（一般当场到账；未验证归属的超过 ${STAR_AUTO_APPLY_MAX} 个、已验证归属的超过 ${STAR_VERIFIED_AUTO_MAX} 个转站长核定）；仓库在 Gitee 等其他托管站的读不到 star，同步后由站长人工核对发放。`,
    points,
    delta: OS_BONUS_POINTS
  });
  return OS_BONUS_POINTS;
}

// ---------- GitHub star 奖励：作者手动同步 ----------
// 站长拍板（2026-11-07）：取消 6 小时定时自动同步，改由作者自己点「同步 GitHub star 奖励」。
// 理由：star 是「作者发版 / 被转发才涨」的事件，后台定时空转既占 GitHub API 限额（未配
//      token 时 60 次/时），又让用户不知道灯火何时到账；手动点一下立刻看到结果更直接。
// 管理员排障用的 /api/admin/starsync 与作者接口共用下面的结算函数，全站只有一套账。
//
// 账本口径（star-sync.json）：rec.awardedStars = 已结算的历史最高 star 数
//   room = 当前 star − awardedStars，天生「只算涨值」：掉星不扣、回升不重发、超历史最高才发。
//   旧实现按「上次同步值 rec.count」算 delta，star 撤回再点能刷出第二遍灯火，这里一并修掉。
//   单日封顶没发完的部分也记为已结算（封顶不累计、次日不补发），与原规则一致。
// 其他规则：
//  - 只认 github.com 仓库；其他托管站接口不统一，一律转站长人工核对
//  - 同一仓库被多件作品引用时只结算最早登记的那件（按 repoKey 去重）
//  - 单仓库单日封顶 STAR_REWARD_DAY_CAP（防买 star / 机器人刷 star）
//  - 拉取失败不改动账本，下次同步再试；仓库 404（改名 / 删库 / 乱填）转人工
//  - 绑定 GitHub 且仓库 owner 与绑定账号一致 = 快速通道，但仍有单次人工线（STAR_VERIFIED_AUTO_MAX）
const STAR_REWARD_RATE = Math.max(0, Number(process.env.STAR_REWARD_RATE) || 1);
const STAR_REWARD_DAY_CAP = Math.max(0, Number(process.env.STAR_REWARD_DAY_CAP) || 2000);
const STAR_AUTO_APPLY_MAX = 100;             // 未验证归属时，可自动发放的 star 上限，超过转站长核定
// 归属已验证的快速通道上限（单次可结算量）。站长拍板（2026-11-08）：验证归属只证明「仓库是你的」，
// 不证明「star 是真的」——买 star 恰恰是买在自己仓库上的，所以大额不能全自动放过去，留一道人工抽查线。
// 正常作者一次涨几百 star 已算爆款；单次超过这个数（含第一次同步就直接上千）转站长看一眼再发。
const STAR_VERIFIED_AUTO_MAX = process.env.STAR_VERIFIED_AUTO_MAX !== undefined
  ? Math.max(0, Number(process.env.STAR_VERIFIED_AUTO_MAX)) : 500;
// 勋章：单仓库 star ≥ 2000 且仓库归属已验证，自动颁发这个标签（不进标签库，避免被改名/删除误伤）
const GH_BADGE_STARS = 2000;
const GH_BADGE_TAG = 'GitHub 优质原创作者';
// 企业认证（2026-11-17）：站长在后台人工核验营业执照后给用户贴的资质标签（不进标签库）。
// 贴标时必须带认证主体（公司全称），存 u.cert = { subject, at }；展示层是作者名旁蓝V胶囊。
// 只有站长能贴 / 摘（资质背书，名单管理员不给这个权限），见 /api/admin/users/tags 里的闸。
const CERT_TAG = '企业认证';
function certOfUser(username) {
  const u = users.find(x => x.username === username);
  return u && u.cert && u.cert.subject ? { subject: String(u.cert.subject), at: u.cert.at || '' } : null;
}
// 悬停提示文案：详情弹窗 / 作者主页的胶囊 title 与 SSR 同款（改这里两边一起生效）
function certTipOf(cert) {
  return cert && cert.subject
    ? `企业认证 · 已核验主体：${cert.subject}${cert.at ? '（' + String(cert.at).slice(0, 10) + ' 核验）' : ''}`
    : '企业认证 · 已核验';
}
// 下面两个冷却可用环境变量调（回归测试设 0 才能连续同步多轮）
// 2026-11-08 站长拍板：同一件作品两次同步间隔从 10 分钟改成 24 小时（一天一次，够作者当天涨的 star 一次结算完，
// 也把 GitHub API 额度留给真正需要的人）
const STAR_SYNC_COOLDOWN = process.env.STAR_SYNC_COOLDOWN_MS !== undefined
  ? Math.max(0, Number(process.env.STAR_SYNC_COOLDOWN_MS)) : 24 * 3600e3;
const STAR_MANUAL_REAPPLY_MS = process.env.STAR_MANUAL_REAPPLY_MS !== undefined
  ? Math.max(0, Number(process.env.STAR_MANUAL_REAPPLY_MS)) : 7 * 86400e3; // 转人工后 7 天内不重复建反馈，免得刷反馈
// 可选：配 GITHUB_TOKEN（只读权限即可）把 API 限额从 60 次/时提到 5000 次/时
const GITHUB_STAR_TOKEN = String(process.env.GITHUB_TOKEN || process.env.GITHUB_STAR_TOKEN || '').trim();

const starSync = (() => {
  const raw = readJSON('star-sync.json', {});
  return raw && typeof raw === 'object' && !Array.isArray(raw)
    ? { repos: raw.repos && typeof raw.repos === 'object' ? raw.repos : {}, lastAt: raw.lastAt || null }
    : { repos: {}, lastAt: null };
})();
function saveStarSync() { writeJSON('star-sync.json', starSync); }

// 从仓库地址里解出 GitHub 的 owner/repo（兼容 www、.git 后缀、结尾斜杠）；非 GitHub 返回 null
function githubRepoOf(url) {
  try {
    const u = new URL(String(url || ''));
    if (u.hostname !== 'github.com' && u.hostname !== 'www.github.com') return null;
    const seg = u.pathname.split('/').filter(Boolean);
    if (seg.length < 2) return null;
    const repo = seg[1].replace(/\.git$/, '');
    if (!seg[0] || !repo) return null;
    return seg[0] + '/' + repo;
  } catch { return null; }
}
function ghStarHeaders() {
  const h = { Accept: 'application/vnd.github+json', 'User-Agent': 'dream-window' };
  if (GITHUB_STAR_TOKEN) h.Authorization = 'Bearer ' + GITHUB_STAR_TOKEN;
  return h;
}
// 读一次公开仓库信息：owner / star 数 / 是否存在。
// 4 秒超时、失败一律返回 unknown，绝不因为 GitHub 抖动卡住投稿或同步。
async function fetchGithubRepo(url) {
  const slug = githubRepoOf(url);
  if (!slug) return null;                    // 非 GitHub：交给人工核对
  const at = new Date().toISOString();
  try {
    const r = await fetch(GH_CONF.apiBase + '/repos/' + slug, {
      headers: ghStarHeaders(), signal: AbortSignal.timeout(4000)
    });
    const d = await r.json().catch(() => ({}));
    if (r.ok && typeof d.stargazers_count === 'number') {
      return {
        owner: String((d.owner && d.owner.login) || String(d.full_name || '').split('/')[0] || ''),
        stars: d.stargazers_count, exists: true, at,
        // 活跃度信号（2026-12-07）：同一请求顺带拿 pushed_at，零额外请求；详情/卡片据此显示「最近更新」。
        pushedAt: typeof d.pushed_at === 'string' ? d.pushed_at : ''
      };
    }
    return { owner: '', stars: null, exists: r.status === 404 ? false : null, at };
  } catch {
    return { owner: '', stars: null, exists: null, at };
  }
}
// 「这个仓库是不是绑定账号自己名下的」：只比公开 owner 字符串。
// 不升 OAuth scope（仍是 read:user）、不存 access_token，绑定纯属可选的快速通道。
function verifiedRepoOwner(user, owner) {
  const login = user && user.github && String(user.github.login || '');
  return !!(login && owner && login.toLowerCase() === String(owner).toLowerCase());
}

// GitHub 优质原创作者勋章：单仓库 star ≥ GH_BADGE_STARS，且仓库归属已验证（绑定的 GitHub 登录名 = 仓库 owner）。
// 站长拍板（2026-11-08）：**改成「达标 + 站长确认」双条件**，不再自动颁发——
// 归属验证只证明仓库是你的，买 star 恰恰买在自己仓库上，一次刷到 2000 就能自领官方认证，勋章会失去含金量。
// 所以这里只做「提报」：自动建一条反馈到后台，站长核对 star 增长是否正常后，在后台「用户 → 标签」
// 里贴 GH_BADGE_TAG 即为颁发（/api/admin/users/tags 会记档）。幂等靠 ghBadgeApplyAt，只提报一次。
function applyGithubBadge(user, work) {
  if (!user || !work) return false;
  if (!verifiedRepoOwner(user, work.repoOwner)) return false;
  const stars = Math.max(Number(work.stars) || 0, Number(work.repoStarsAt) || 0);
  if (stars < GH_BADGE_STARS) return false;
  const rec = shareRecOf(user.id);
  if (rec.ghBadgeAt) return false;              // 已颁发过（含站长手工摘掉），不再提报
  if (rec.ghBadgeApplyAt) return false;         // 已提报，等站长处理
  const now = new Date().toISOString();
  rec.ghBadgeApplyAt = now;
  saveShareNow();
  const text = `勋章待确认（门槛 ${GH_BADGE_STARS} star）：用户 @${user.username}，作品「${work.title}」，`
    + `仓库 ${work.repo}，当前 ${stars} star，归属已验证（绑定 GitHub：${(user.github && user.github.login) || '—'}）。`
    + `请核对 star 增长是否正常（有没有买 star / 刷量痕迹），确认后在后台「用户」里找 @${user.username}，`
    + `点「标签」贴「${GH_BADGE_TAG}」即为颁发并自动给 TA 发站内信；不打算给就摘掉这条反馈，TA 不会重复收到提报。`;
  feedback.push({
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
    token: fbNewToken(),
    type: '合作/其他',
    content: text,
    contact: '',
    username: user.username,
    userId: user.id,
    page: '/api/star/badge',
    ua: 'system',
    status: '待查看',
    createdAt: now,
    lastAt: now,
    thread: [{ from: 'user', fromName: '系统自动提交', text, at: now, read: false }]
  });
  if (feedback.length > 2000) feedback = feedback.slice(-2000);
  saveFeedback();
  addNotice(user.id, {
    kind: 'system',
    title: `勋章待站长确认：${GH_BADGE_TAG}`,
    text: `你的开源作品《${work.title}》在 GitHub 已有 ${stars} star，达到 ${GH_BADGE_STARS} star 的勋章门槛，已提交站长确认。`
      + '站长核对后会给你加上勋章，到账有消息提醒；这条只提报一次，不用重复操作。',
    workId: work.id
  });
  return true;
}
function starRepoRec(key) {
  return starSync.repos[key] || (starSync.repos[key] = {});
}
// 首次提交 / 换链接时记一次仓库快照：验存在、记归属与 star 基线、给存疑链接打「需核定」标记。
// 换链接必须清掉旧的核定状态，避免「审核时挂 A 仓库、领奖时换 B 仓库」。
async function stampRepoOnWork(w, user, opts = {}) {
  const info = await fetchGithubRepo(w.repo);
  if (!info) {                              // 非 GitHub：清掉旧的 GitHub 归属信息，保留人工通道
    delete w.repoOwner; delete w.repoCheckedAt; delete w.repoStarsAt; delete w.repoExists;
    w.starNeedsReview = true;
  } else {
    w.repoOwner = info.owner || w.repoOwner || '';
    w.repoCheckedAt = info.at;
    w.repoExists = info.exists;
    if (typeof info.stars === 'number') w.repoStarsAt = info.stars;
    const verified = verifiedRepoOwner(user, w.repoOwner);
    w.starNeedsReview = info.exists === false
      || (typeof info.stars === 'number' && info.stars > STAR_AUTO_APPLY_MAX && !verified);
  }
  if (opts.changed) {
    delete w.starApply;                     // 换链接要重新核定
    delete w.starSyncAt;
    delete w.starsAt;
    w.stars = null;                         // 旧仓库的 star 缓存不能挂到新仓库上
  }
  // 提交 / 改链接时已经读过一次仓库，顺手判一次勋章，不用等作者手动点「更新 star 奖励」
  if (info) applyGithubBadge(user, w);
}

// 转人工时自动建一条反馈：进后台「我的反馈」，站长按星级和仓库真实性核定
function starApplyFeedback(user, w, text) {
  const now = new Date().toISOString();
  const item = {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
    token: fbNewToken(),
    type: '合作/其他',
    content: text,
    contact: '',
    username: user.username,
    userId: user.id,
    page: '/api/star/sync',
    ua: 'system',
    status: '待查看',
    createdAt: now,
    lastAt: now,
    thread: [{ from: 'user', fromName: '系统自动提交', text, at: now, read: false }]
  };
  feedback.push(item);
  if (feedback.length > 2000) feedback = feedback.slice(-2000);
  saveFeedback();
  // 给作者也留一条站内信：结果的 toast 一闪就没了，等站长核定的这几天得有地方能翻回去看
  addNotice(user.id, {
    kind: 'points',
    title: 'star 奖励已提交站长核定',
    text: `你同步的开源作品 star 奖励已转给站长人工核定（作品「${w.title}」）。核对后灯火会直接发到账户，到账有消息提醒；7 天内不用重复同步，超过 7 天还没动静可以再点一次「更新 star 奖励」。`,
    workId: w.id
  });
  return item;
}

// 统一的 star 结算：user 传 null = 管理员排障，全量跑一遍（不受冷却与限流限制）
async function syncStarsForUser(user, opts = {}) {
  const admin = !!opts.admin;
  const now = new Date().toISOString();
  const today = now.slice(0, 10);
  const pool = works.filter(w => w.openSource === true && w.userId && w.repo
    && w.status !== 'rejected' && w.status !== 'pending'
    && (!user || w.userId === user.id));
  const auto = [], manual = [], skipped = [];
  const seenRepo = new Set();
  let changed = false;

  for (const w of pool.slice().sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')))) {
    const key = repoKeyOf(w.repo);
    // 同一仓库只结算一件：仓库的 star 是仓库的，不是每件引用它的作品各算一遍
    if (key && seenRepo.has(key)) {
      skipped.push({ id: w.id, title: w.title, reason: '同一仓库已由另一件作品结算' }); continue;
    }
    if (key) seenRepo.add(key);

    // 冷却 / 转人工冷却（管理员排障不受限）。冷却时长改动后文案自动跟着走，别写死「10 分钟」
    if (!admin && w.starSyncAt && Date.now() - (Date.parse(w.starSyncAt) || 0) < STAR_SYNC_COOLDOWN) {
      const left = STAR_SYNC_COOLDOWN - (Date.now() - (Date.parse(w.starSyncAt) || 0));
      const leftText = left >= 3600e3
        ? `${Math.max(1, Math.ceil(left / 3600e3))} 小时`
        : `${Math.max(1, Math.ceil(left / 60e3))} 分钟`;
      skipped.push({ id: w.id, title: w.title, reason: `刚同步过，${leftText}后再试` }); continue;
    }
    if (!admin && w.starApply && w.starApply.mode === 'manual'
        && Date.now() - (Date.parse(w.starApply.at) || 0) < STAR_MANUAL_REAPPLY_MS) {
      skipped.push({ id: w.id, title: w.title, reason: '已提交站长核定，等回复即可' }); continue;
    }
    const account = users.find(u => u.id === w.userId);
    if (!account) continue;

    const toManual = (reason, stars, room) => {
      const starText = typeof stars === 'number' ? `${stars} star` : '这次没读到 star';
      const roomText = typeof room === 'number' ? `，可结算 ${room} 个` : '';
      const text = `同步 star 奖励（${reason}）：作品「${w.title}」，仓库 ${w.repo}，当前 ${starText}${roomText}。请站长核对仓库归属与数量后发放，走后台「送灯火」，备注写清仓库名方便对账；同一件作品只发一次。`;
      w.starApply = { at: now, mode: 'manual', stars: stars == null ? null : stars, room: room == null ? null : room, awarded: 0, note: reason };
      w.starSyncAt = now;
      starApplyFeedback(account, w, text);
      manual.push({ id: w.id, title: w.title, stars: stars == null ? null : stars, room: room == null ? null : room, reason });
      changed = true;
    };

    const info = await fetchGithubRepo(w.repo);
    if (!info) { toManual('非 GitHub 仓库，站长人工核对', null, null); continue; }
    if (typeof info.stars !== 'number') {
      toManual(info.exists === false ? '仓库打不开（404），需核对链接' : '这次没读到 star（限流或仓库改名）', null, null);
      continue;
    }

    const rec = starRepoRec(key);
    const settled = typeof rec.awardedStars === 'number' ? rec.awardedStars : 0;
    const room = Math.max(0, info.stars - settled);
    w.stars = info.stars;
    w.starsAt = now;
    w.repoOwner = info.owner || w.repoOwner || '';
    w.repoExists = true;
    w.repoCheckedAt = info.at;
    rec.count = info.stars;
    rec.at = now;
    w.starSyncAt = now;
    changed = true;

    // 归属已验证且 star 过线 → 提报站长确认勋章（内部幂等：已颁发 / 已提报 / 未绑 GitHub / 不达标都直接返回）
    applyGithubBadge(account, w);

    const verified = verifiedRepoOwner(account, w.repoOwner);
    // 两条线：未验证归属 >100 转人工（原规则）；归属已验证放宽到 STAR_VERIFIED_AUTO_MAX，
    // 超过这条线照样转人工抽查一次——归属验证挡的是「拿别人的仓库领奖」，挡不住「自己买 star」。
    const autoMax = verified ? STAR_VERIFIED_AUTO_MAX : STAR_AUTO_APPLY_MAX;
    const needsReview = verified ? false : !!w.starNeedsReview;
    if (room > 0 && (room > autoMax || needsReview)) {
      toManual(room > autoMax
        ? `可结算 ${room} star，超过${verified ? '已验证作者的' : '未验证归属的'} ${autoMax} 上限`
        : '仓库归属待核对', info.stars, room);
      continue;
    }
    delete w.starNeedsReview;               // 实时数据已判过，清掉提交时打的存疑标记
    if (room <= 0) {
      w.starApply = { at: now, mode: 'auto', stars: info.stars, awarded: 0, note: '没有可结算的 star' };
      skipped.push({ id: w.id, title: w.title, reason: '这些 star 已经换成灯火了' });
      continue;
    }

    if (rec.day !== today) { rec.day = today; rec.dayAwarded = 0; }
    const capStars = STAR_REWARD_DAY_CAP > 0
      ? Math.max(0, Math.floor((STAR_REWARD_DAY_CAP - (rec.dayAwarded || 0)) / STAR_REWARD_RATE))
      : room;
    const awarded = Math.min(room, capStars);
    const gained = awarded * STAR_REWARD_RATE;
    // 关键：把整个 room 记为已结算（含单日封顶没发完的部分），掉星回升 / 次日都不补发
    rec.awardedStars = settled + room;
    rec.dayAwarded = (rec.dayAwarded || 0) + gained;
    if (gained > 0) {
      const total = addPoints(w.userId, gained, 'star', w.id);
      addNotice(w.userId, {
        kind: 'points',
        title: `star 奖励 +${gained} 盏灯火`,
        text: `「${w.title}」的源码仓库现有 ${info.stars} star，其中 ${room} 个还没换过灯火，按 1 star = ${STAR_REWARD_RATE} 盏发放 ${gained} 盏，当前余额 ${total} 盏。之后 star 再涨，回个人菜单 /「我的」页点「更新 star 奖励」即可领取。`,
        points: total,
        delta: gained,
        workId: w.id
      });
    }
    w.starApply = { at: now, mode: 'auto', stars: info.stars, awarded: gained };
    if (gained > 0) auto.push({ id: w.id, title: w.title, stars: info.stars, awarded: gained });
    else skipped.push({ id: w.id, title: w.title, reason: '今天这个仓库的奖励额度用完了，明天再同步' });
  }

  if (changed) {
    starSync.lastAt = new Date().toISOString();
    saveWorks();
    saveStarSync();
  }
  return { ok: true, auto, manual, skipped, points: user ? (shareRecOf(user.id).points || 0) : null };
}

// 作者手动同步自己名下所有开源作品
app.post('/api/star/sync', async (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!rateLimit('starsync:' + user.id, 6, 3600e3)) {
    return res.status(429).json({ error: '同步得太频繁了，一小时后再试' });
  }
  res.json(await syncStarsForUser(user));
});
// 兼容旧前端 / 旧链接：指向同一套结算，不再有第二份账本
app.post('/api/star/apply', async (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!rateLimit('starsync:' + user.id, 6, 3600e3)) {
    return res.status(429).json({ error: '同步得太频繁了，一小时后再试' });
  }
  res.json(await syncStarsForUser(user));
});

// 「已同步多少」：作者名下每件开源作品的当前 star / 已结算 / 待结算 / 上次同步时间
app.get('/api/star/status', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const mine = works.filter(w => w.userId === user.id && w.openSource === true && w.repo && w.status !== 'rejected');
  const list = mine.map(w => {
    const rec = starSync.repos[repoKeyOf(w.repo)] || {};
    const stars = typeof w.stars === 'number' ? w.stars : null;
    const settled = typeof rec.awardedStars === 'number' ? rec.awardedStars : 0;
    return {
      id: w.id, title: w.title, repo: w.repo,
      isGithub: !!githubRepoOf(w.repo),
      owner: w.repoOwner || '',
      boundLogin: (user.github && user.github.login) || '',
      verified: verifiedRepoOwner(user, w.repoOwner),
      stars, settled, pending: stars == null ? null : Math.max(0, stars - settled),
      lastSyncAt: w.starSyncAt || w.starsAt || null,
      needsReview: !!w.starNeedsReview,
      repoExists: w.repoExists === undefined ? null : w.repoExists,
      status: w.status || 'approved'
    };
  });
  res.json({ ok: true, works: list, rate: STAR_REWARD_RATE, autoMax: STAR_AUTO_APPLY_MAX, verifiedAutoMax: STAR_VERIFIED_AUTO_MAX, cooldownMs: STAR_SYNC_COOLDOWN, dayCap: STAR_REWARD_DAY_CAP });
});

// ---------- 上传作品奖励 ----------
// 冷启动激励：注册用户上传作品给灯火——首件共 +200，之后每件 +50（每自然日最多 3 件计奖励）。
// 2026-11-07 站长拍板：首件拆两笔，让新用户提交完就有灯火试用「推荐」——
//   · 即时款 +100：提交且作品已过审正式上线时当场到账，够买一次最小档推荐位；
//   · 余款   +100：24 小时观察期无投诉后到账（观察期内下架——管理员下架或作者自主下架——余款作废，即时款不回收）。
//   后续每件 +50（原 +20；签到一轮满勤也才 56 盏，20 一盏太没存在感）仍走原来的 48 小时观察期。
// 防薅：① 匿名投稿不计奖励；② 未上线（待审 / 预告 / 平台上架审核中）不发即时款，等上线再补；
//       ③ 观察期内被下架（管理员 rejected / 作者自主 hidden）→ 余款作废；④ 每天最多 3 件计奖励，防批量灌水。
// 2026-11-07 站长拍板：认领通过 / 管理员指定归属（assign、claim）当场全额到账，不挂观察期。
//   观察期防的是「账号批量灌水 + 上线即被投诉下架」，攻击面在自助投稿；这两条路径都是管理员
//   逐条人工点头（认领还要审证据），信任级别本来就高于自助投稿，再挂一天反而自相矛盾——
//   「确认这是你的作品」和「钱等一天再给」不该同时出现。开源奖励 50 盏早就是秒发的，口径一致。
// 存量补齐单独锁旧数值：改价格不该给历史作品凭空加钱。
const UPLOAD_REWARD_FIRST = 200;
const UPLOAD_REWARD_FIRST_INSTANT = 100;           // 首件即时到账
const UPLOAD_REWARD_FIRST_REST_DELAY = 24 * 3600e3; // 首件余款观察期
const UPLOAD_REWARD_NEXT = 50;                    // 改版后新上传的后续作品
const UPLOAD_REWARD_BACKFILL_NEXT = 20;           // 历史作品存量补齐沿用旧口径
const UPLOAD_REWARD_DAILY_MAX = 3;
const UPLOAD_REWARD_DELAY = 48 * 3600e3;           // 后续作品观察期

// 投稿时记一笔「待发放」的奖励计划（在 works.push 之前调用，避免把自己算进历史作品）
// via：奖励来源 upload=自己投稿 / assign=管理员指定账号 / claim=认领通过（后两种作品已在 works 里，判定首件时要排除自己）
// assign / claim 是人工审核过的归属确认：instant 直接等于全额、观察期置 0，当场发完（readyAt=此刻）。
function planUploadReward(w, user, via) {
  if (!user || !user.id) return null;            // 匿名投稿不发
  // 2026-12-16：同账号同域名的疑似重复件（dupOf，转人工复核中）不预挂投稿奖励，免得拆件重投反复领灯火
  if (w.dupOf) return null;
  const first = !works.some(x => x !== w && x.userId === user.id);
  const amount = first ? UPLOAD_REWARD_FIRST : UPLOAD_REWARD_NEXT;
  const manual = via === 'claim' || via === 'assign';   // 人工确认归属，不走观察期
  const instant = manual ? amount : (first ? UPLOAD_REWARD_FIRST_INSTANT : 0);
  const delay = manual ? 0 : (first ? UPLOAD_REWARD_FIRST_REST_DELAY : UPLOAD_REWARD_DELAY);
  // 定时发布：观察期从实际上架时刻（publishAt）起算，别在作品还没露面时就把倒计时走完
  const upAt = (w.publishAt && Date.parse(w.publishAt) > Date.now()) ? Date.parse(w.publishAt) : Date.now();
  w.uploadReward = {
    first, amount, instant, instantPaid: false,
    via: via || 'upload',
    plannedAt: new Date().toISOString(),
    readyAt: new Date(upAt + delay).toISOString(),
    readyHours: delay / 3600e3
  };
  return w.uploadReward;
}

// 首件即时款：只在「已过审 + 正式上线」时发，发了立刻把标记落盘（防重启重复发）。
// 待审 / 预告 / 平台上架审核中的作品不在这里发——它们本来就投不了推荐位，
// 等真正上线时由 promoteToLive 或本巡检补上。即时款一经发放不回收（和开源奖励同口径），
// 观察期内被下架只作废余款。
function payUploadRewardInstant(w) {
  const rw = w && w.uploadReward;
  if (!rw || !rw.instant || rw.instantPaid || rw.canceled) return 0;
  if (!isVisible(w)) return 0;
  if (!w.userId || !users.some(u => u.id === w.userId)) return 0;
  rw.instantPaid = true;
  rw.instantPaidAt = new Date().toISOString();
  const points = addPoints(w.userId, rw.instant, 'upload', w.id);
  saveShareNow();   // 和 instantPaid 标记一起落盘，避免「标记已写、钱还没写」的重启窗口
  // 人工审核路径（claim / assign）instant 就等于全额：一次发完，没有「余款」可等，文案别再说「剩下的」
  const full = rw.instant >= (rw.amount || 0);
  if (full) {
    const why = rw.via === 'claim' ? '这件作品的归属已确认到你名下' : '管理员已确认这件作品是你做的';
    addNotice(w.userId, {
      kind: 'points',
      title: `作品奖励 +${rw.instant} 盏灯火已到账`,
      text: `「${w.title}」${why}，${rw.amount} 盏灯火当场全额到账（管理员已审核，不用等观察期）。现在就能到「推荐自己的作品」用灯火换个推荐位。当前余额 ${points} 盏。`,
      points,
      delta: rw.instant
    });
  } else {
    addNotice(w.userId, {
      kind: 'points',
      title: `首件上传奖励 +${rw.instant} 盏灯火已到账`,
      text: `「${w.title}」上架成功，首件奖励先给你 ${rw.instant} 盏灯火，现在就能到「推荐自己的作品」用灯火换个推荐位试一次；剩下的 ${rw.amount - rw.instant} 盏将在 ${rw.readyHours} 小时无投诉后到账。当前余额 ${points} 盏。`,
      points,
      delta: rw.instant
    });
  }
  saveWorks();
  return rw.instant;
}

// 到期巡检：观察期已过且仍在上线状态 → 余款到账并通知作者；被下架（管理员 rejected / 作者自主 hidden）/待审 → 余款作废
function payUploadRewards() {
  const now = Date.now();
  const today = dateKey();
  const paidToday = {};
  let changed = false;
  for (const w of works) {
    const rw = w.uploadReward;
    if (!rw || rw.canceled) continue;
    // 兜底补发即时款：待审通过 / 恢复上架 / 预告转上线没走到 promoteToLive 的都在这里接住；
    // 放在 rw.paid 判断之前，避免「余款先发了、即时款反而漏发」。
    if (payUploadRewardInstant(w)) changed = true;
    if (rw.paid) continue;
    // 被下架：余款作废。两种下架都要算——管理员 rejected 和作者自主 hidden（不进任何公开列表，
    // 后台「已下架」视图也按这个口径收）。之前只认 rejected，作者一下架、余款照发，等于明规则说
    // 「下架不发」、暗地里还是发，2026-11-20 修。即时款不回收，口径不变。
    if (w.status === 'rejected' || w.hidden) { rw.canceled = true; changed = true; continue; }
    if (w.status === 'pending') continue;                                            // 站内审核中：先留着，通过后照常发
    if (!w.userId || !users.some(u => u.id === w.userId)) { rw.canceled = true; changed = true; continue; }
    if (isScheduledPending(w)) continue;                              // 定时发布：还没到点就别提前发余款，上线后下一轮补
    if (new Date(rw.readyAt).getTime() > now) continue;                // 观察期未满
    const rest = Math.max(0, (rw.amount || 0) - (rw.instant || 0));
    if (!rest) {
      // 全额都压在 instant 里（认领 / 指派）：必须确认真的发进去了才收尾，
      // 否则作品暂时不可见时会被误标成「已发」，之后再也补不上
      if (rw.instantPaid || !rw.instant) { rw.paid = true; rw.paidAt = new Date().toISOString(); changed = true; }
      continue;
    }
    if (!(w.userId in paidToday)) {
      paidToday[w.userId] = works.filter(x => x.userId === w.userId
        && x.uploadReward && x.uploadReward.paid && dateKey(new Date(x.uploadReward.paidAt)) === today).length;
    }
    if (paidToday[w.userId] >= UPLOAD_REWARD_DAILY_MAX) continue;      // 今天件数满了，下一轮巡检再发
    const points = addPoints(w.userId, rest, 'upload', w.id);
    // 说明这笔奖励的由来：自己投稿 / 管理员指定 / 认领通过——别让用户收到一笔莫名灯火
    // 改版前就记下的旧计划没有 instant / readyHours，仍按「48 小时全额」口径发，文案别写成余款
    const isSplit = !!(rw.first && rw.instant);
    const reason = rw.via === 'assign' ? '管理员已确认这件作品是你做的'
      : rw.via === 'claim' ? '这件作品的归属已确认到你名下'
      : `上线满 ${isSplit ? (rw.readyHours || 24) : UPLOAD_REWARD_DELAY / 3600e3} 小时无投诉`;
    addNotice(w.userId, {
      kind: 'points',
      title: isSplit ? `首件奖励余款 +${rest} 盏灯火` : `上传奖励 +${rest} 盏灯火`,
      text: `作品「${w.title}」${reason}，${isSplit ? '首件奖励剩下的' : '上传奖励'} ${rest} 盏灯火到账，当前余额 ${points} 盏。`,
      points,
      delta: rest
    });
    rw.paid = true;
    rw.paidAt = new Date().toISOString();
    paidToday[w.userId] += 1;
    changed = true;
  }
  if (changed) saveWorks();
  // 邀请好友投稿的 1000 盏：同一趟巡检兜底，接住恢复上架 / 后台改状态这类没走 announceWorkVisible 的路径
  try { payPendingReferralBonuses(); } catch (e) { console.log('[refwork] 巡检结算失败：' + e.message); }
  // 定时作品到点上线：投稿那一刻作品还没 visible，百度推送 / 关注者通知 / 邀请奖励都被 isVisible 挡掉了。
  // 到点后补一次公告；同一作品只补一次（announceAt 落盘防重启重放），重复调用各副作用本身也幂等。
  try { announceDueScheduledWorks(); } catch (e) { console.log('[scheduled] 到点公告失败：' + e.message); }
}

// 定时发布：到点的作品补做「第一次对公众可见」那一套副作用。
// 可见性本身不需要翻转——isScheduledPending 一过点就自动 false，作品当场进列表 / 榜单 / 期刊。
// 这里只负责投稿时因「还没到点」被跳过的百度推送 / 关注者通知 / 邀请奖励。
function announceDueScheduledWorks() {
  const now = Date.now();
  let changed = false;
  for (const w of works) {
    if (!w.publishAt || w.announceAt) continue;             // 非定时作品 / 已公告过
    if (Date.parse(w.publishAt) > now) continue;            // 还没到点
    if (!isVisible(w)) continue;                            // 还没过审 / 被下架 / 还是预告：等真正可见那一刻再补
    w.announceAt = new Date().toISOString();
    changed = true;
    announceWorkVisible(w, 'scheduled-online');
  }
  if (changed) saveWorks();
}

// 存量补齐：把没有奖励记录的历史作品按「最早一件 200、其余 20」一次性补发并通知作者。
// 匿名 / 被下架（rejected）/ 待审（pending）的不补；只在启动时跑，补过的会带 uploadReward 字段不会重复。
function backfillUploadRewards() {
  const seen = new Map();   // uid -> 已补件数
  // 已经拿过奖励（投稿/指定/认领任一路径）的用户，补发一律按「后续件」算，避免重复发首件大奖
  const rewarded = new Set(works.filter(x => x.uploadReward && x.userId).map(x => x.userId));
  let changed = false;
  for (const w of works.slice().sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))) {
    if (w.uploadReward) continue;
    if (!w.userId || !users.some(u => u.id === w.userId)) continue;
    if (w.status !== 'approved') continue;
    if (!seen.has(w.userId)) seen.set(w.userId, 0);
    const idx = seen.get(w.userId);
    const first = idx === 0 && !rewarded.has(w.userId);
    const amount = first ? UPLOAD_REWARD_FIRST : UPLOAD_REWARD_BACKFILL_NEXT;
    const points = addPoints(w.userId, amount, 'upload', w.id);
    addNotice(w.userId, {
      kind: 'points',
      title: `上传奖励补发 +${amount} 盏灯火`,
      text: `平台新上了「上传作品奖励」，你此前上传的「${w.title}」${first ? '按首件大奖' : ''}补发 ${amount} 盏灯火，当前余额 ${points} 盏。`,
      points,
      delta: amount
    });
    w.uploadReward = { first, amount, via: 'backfill', plannedAt: new Date().toISOString(), paid: true, paidAt: new Date().toISOString() };
    seen.set(w.userId, idx + 1);
    changed = true;
  }
  if (changed) { saveWorks(); console.log(`上传奖励存量补齐：${[...seen.values()].reduce((a, b) => a + b, 0)} 件`); }
}

// ---------- 每日到访（已下线，2026-11-10） ----------
// 站长口径（2026-11-08）：人来了就该有回馈，不该因为懒得点签到就一分拿不到。
// 口径更新（2026-11-10）：「打开就发 2 盏」是一笔看不见的手在发钱，用户感知不到存在感，
// 收进形象体系里做成看得见的陪伴：星星罐（在线攒星，见 /api/mascot/beat）。
// ARRIVE_POINTS 归零 = 全站停发（grantArrive 直接不发，前端签到卡与「我的」页文案自动隐藏）；
// 记账结构 rec.arrive 保留不删：历史流水里的 kind='arrive' 明细还要靠 POINTS_KIND_TEXT 展示。
// ---------- 到访奖励常量（停用中，留作随时复开） ----------
// 和签到分工，两者不重叠：
//   到访 = 2 盏，打开站点自动到账，一天一次，零动作；
//   签到 = 2→15 盏递增（满勤 56 盏/周），仍然要主动点。
// 为什么不做成「访问即签到」：签到的递增曲线、断签清零、累计签到榜、
// 「七日不醒 / 三更造梦 / 梦回旧地」这一整套勋章，全都依赖「用户主动做了一个选择」。
// 自动补签会让断签永不发生、连签榜全变成三位数，签到反而失去了存在意义。
// 所以这里只补一笔小额的「到访」，层级固定为 签到 >> 到访。
// 只对登录用户发（没有账号无处记账，访客先登录）；幂等靠 rec.arrive.last 记当天日期。
// kind 用 'arrive'，别用 'visit'——后者已经被「分享链接带来访问」占用了。
// 想临时关掉：把 ARRIVE_POINTS 改成 0，grantArrive 会直接不发，前端也不显示。
const ARRIVE_POINTS = 0;   // 2026-11-10 下线：奖励收进形象体系（星星罐，11-17 起全量）

function arriveView(user) {
  const rec = shareRecOf(user.id);
  const ar = rec.arrive || {};
  const today = dateKey();
  return {
    points: ARRIVE_POINTS,
    done: ar.last === today,     // 今天这一笔到账了没有（前端文案用）
    total: ar.total || 0,        // 累计到访拿到多少盏
    days: ar.days || 0           // 累计到访天数（一天最多算一次）
  };
}

// 真正发放：一天只发一次，返回 true 表示「这一趟真的到账了」，前端据此只弹一次提示。
function grantArrive(user, req) {
  if (!user || !(ARRIVE_POINTS > 0)) return false;
  // 站长代看不替对方领「今天第一次到访」那 2 盏——预览不该改人家的灯火账
  if (req && isViewingAsUser(req)) return false;
  const rec = shareRecOf(user.id);
  const ar = rec.arrive || (rec.arrive = { last: '', total: 0, days: 0 });
  const today = dateKey();
  if (ar.last === today) return false;
  ar.last = today;
  ar.total = (ar.total || 0) + ARRIVE_POINTS;
  ar.days = (ar.days || 0) + 1;
  addPoints(user.id, ARRIVE_POINTS, 'arrive');
  // 当场落盘：一天只有这一次机会，撞上重启丢掉的话，用户会觉得"我明明来了却没给我"。
  // （addPoints 走的是 2 秒 debounce，这里单独补一次同步写。）
  saveShareNow();
  return true;
}

// ---------- 每日签到 ----------
// 连续签到：5,10,20,25,30,5,5（一轮 7 天共 100 盏，第 8 天重新算第 1 天）
// 两个口径，别混：
//   ① 签到 = 免费那一条账，纯手动点一下，不看广告、不花钱，周期固定 7 天（一周一次全勤）。
//   ② 看广告 = 小程序激励视频，另一条账（AD_REWARD_*），每天最多 3 次，与签到周期互不影响。
// 2026-11-11 走了两版：先是 3 天一轮 30/30/40（把 7 天全勤骨架吃掉了，已废），
// 后改 7 天 30 打底（周 260 通胀太猛）；曾定 5,5,10,10,20,20,30（周三/周五那几天偏低）。
// 2026-12-23 站长改档：大家工作日上班更方便签到，把大头挪到前 5 天——
// 第 3 天 20、第 5 天 30（峰值），前 5 天 5/10/20/25/30 共 90 盏，第 6/7 天各 5 盏收尾，
// 一周仍 100 盏，和邀请一个真人同量级。注意按「连签第几天」循环，不绑定自然周几。
// 账本走 share.json，签到记录写进「分享明细」。
const CHECKIN_REWARDS = [5, 10, 20, 25, 30, 5, 5];
const CHECKIN_CYCLE = CHECKIN_REWARDS.length;
const CHECKIN_TOP = Math.max(...CHECKIN_REWARDS);   // 一轮的大奖（第 5 天 30 盏）

// 梦蝶加成（2026-11-25）：领到梦蝶（含 3 天试用）的账号，手动签到与看广告补签都按 1.6 倍发。
// 判定跟星星罐同一套「mascotUsableOf」——服务端只认账号里领没领/试没试，
// 不认前端 localStorage 当前换的是哪个形象（那本账客户端可改，拿来发灯火就是刷分口子）。
// 站长不因管理员身份白拿：展示与实际都走同一本账，要试效果就自己领一个。
//
// 【倍率是站长定的，档位表保持干净】
//   签到档位 5/10/20/25/30 全是 5 的倍数，×1.6 得 8/16/32/40/48 全整数，一周满勤 160 盏；
//   ×1.1 会得 5.5/11/22/33，与站内「单价必须整数盏」的口径冲突，还得单定舍入规则。
//   倍率改动史：×2 → 1.2 → 1.6（11-25，都是站长拍板）。
//   回本：500 盏买断，×1.6 下满勤 100→160 盏/周（每周多 60 盏），约 8 周回本；
//   对比星星罐（在线每 5 分钟 10 盏、一天满 100 盏，约 5 天回本）仍是两个量级的差距，
//   梦蝶的定位是「日常多六成」，不是替代攒灯。
const MASCOT_CHECKIN_BOOST = 1.6;
function checkinBoostOf(user) {
  if (!user) return 1;
  return mascotUsableOf(user.id, false).indexOf('bfly') >= 0 ? MASCOT_CHECKIN_BOOST : 1;
}

// 发放一律取整（1.6 倍在当前档位表上本就落整数，这里只是兜底，
// 免得以后有人把档位改成非 5 的倍数时算出 12.5 这种零头灯火）。
function boostedLamps(base, boost) {
  return Math.round(Number(base || 0) * Number(boost || 1));
}

function cycleDayOf(streak) { return ((Math.max(1, streak) - 1) % CHECKIN_CYCLE) + 1; }

// ---------- 看广告补签（2026-11-18） ----------
// 断签之后，看一支激励视频把断掉的那一天补回来，连签不算断——补的是「连签」，不是白给灯火。
// 三条闸门，一条都不能省（站点早先砍过自动补签，就是因为连签榜会全变三位数）：
//   ① 一支广告只补一天，补缺口最靠前的那天（last+1），补满整个缺口才算续上；
//   ② 最近 7 天滑动窗口最多 3 次（不是每个签到周期 3 次，避免跨周期被卡）；
//   ③ 缺口 ≤ 3 天、且剩余次数 ≥ 缺口 才放行——补不满就别让人白看广告（花了额度连签还是断的）。
// 奖励按「被补那天在连签序列里的第几天」发（与正常签到同一张表），账本 kind='makeup'，
// 与签到分开可审计；ck.total / ck.days 照样加，签到累计榜口径不变。
//
// 2026-11-29 站长要把「过去的大奖那天」也补回来（当时第 7 天 30 盏，现为第 5 天 30 盏，漏了最心疼）：
// 历史空洞的探测窗口 7 → 14 天，但额度窗口仍是 7 天 3 次。两个窗口必须分开——
// 直接把 MAKEUP_WINDOW 改成 14 会让额度变成「14 天 3 次」，比原来更紧，
// 最近补过 3 次的人反而补不了老洞了，跟放宽的本意正好相反。
const MAKEUP_LIMIT = 3;               // 最近 7 天最多补 3 次（额度窗口，不动）
const MAKEUP_WINDOW = 7;              // 额度滑动窗口天数（前端「最近 N 天还能补 X 次」也读它）
const MAKEUP_HISTORY_WINDOW = 14;     // 历史空洞探测窗口：能补多久以前的旧 ✕（2026-11-29 由 7 放宽到 14）
const MAKEUP_MAX_GAP = MAKEUP_LIMIT;  // 能补的最大缺口（断更久就补不回来了）

// 最近 7 天补过几次：只数「补签发生的那天」，被补的是哪天不影响额度
function makeupUsedOf(ck, today) {
  const from = dateKey(new Date(Date.parse(today) - (MAKEUP_WINDOW - 1) * 86400e3));
  return (Array.isArray(ck.fillLog) ? ck.fillLog : [])
    .filter(e => e && e.d && e.d >= from && e.d <= today).length;
}

// 缺口 = 上次签到日到今天之间空着的天数（0 = 连签还挂着，1 = 昨天没签，依此类推）
function makeupGapOf(ck, today) {
  if (!ck || !ck.last) return 0;
  return Math.max(0, Math.round((Date.parse(today) - Date.parse(ck.last)) / 86400e3) - 1);
}

// 重新签到之后留在周历里的旧 ✕：近 14 天窗口里「前后都有已签日」的连续空洞。
// 和上面那种「正在断着的缺口」分开算：那种补法把 last 往前推，链子自然接回来；
// 历史空洞的 last 已经在今天（或昨天），只能往 signedDays 补日子、重算连签，last 绝不能动。
// 窗口左边界外的日子不知道签没签，不猜；末尾开口的缺口（今天还没签）也不算历史空洞。
// 探测窗口用 MAKEUP_HISTORY_WINDOW（14），额度窗口仍是 MAKEUP_WINDOW（7），别混成一个。
function makeupHistoryOf(ck, today) {
  if (!ck || !ck.last) return null;
  const signed = signedDaysSetOf(ck);
  const from = dateKey(new Date(Date.parse(today) - (MAKEUP_HISTORY_WINDOW - 1) * 86400e3));
  const runs = [];
  let run = [];
  for (let i = 0; i < MAKEUP_HISTORY_WINDOW; i++) {
    const d = dateKey(new Date(Date.parse(from) + i * 86400e3));
    if (signed.has(d)) { if (run.length) { runs.push(run); run = []; } }
    else run.push(d);
  }
  for (const days of runs) {
    const before = dateKey(new Date(Date.parse(days[0]) - 86400e3));
    if (signed.has(before)) return days;   // 右边界就是循环里把它收住的那个已签日
  }
  return null;
}

// 被补那天在「原链子」里排第几天：从它前一天往回数连续已签日，按同一张档位表发灯。
function historyChainBefore(ck, day, signed) {
  let n = 0;
  let d = dateKey(new Date(Date.parse(day) - 86400e3));
  while (signed.has(d)) { n++; d = dateKey(new Date(Date.parse(d) - 86400e3)); }
  return n;
}

// 补完（或补了一部分）之后，以 last 结尾的连续天数。
// 补一天没接上就不虚报：只补 11/24、11/25 还缺时，连续仍从 11/26 的 1 天算。
function streakWithSignedDays(ck, added, today) {
  const set = signedDaysSetOf(ck);
  (added || []).forEach(d => set.add(d));
  let n = 0;
  let d = ck.last || today;
  while (set.has(d)) { n++; d = dateKey(new Date(Date.parse(d) - 86400e3)); }
  return n;
}

// 本周签到日历（2026-11-19）：只记日期，不记金额。给签到卡画「日一二三四五六」七格，
// 让人一眼看出这周哪天签了、哪天断。与奖励档位条（本轮第几天→几盏）是两回事：
// 档位条讲「连签越久奖励越高」，周历讲「这一周实际打了几天卡」，别混成一条。
// 存储 ck.signedDays 只留最近 60 天；老账号没这个字段时用 last/streak/fillLog 兜底推断，
// 推断不出的日子标 unknown（前端画成浅灰问号，不冒充「断签」——没数据不能瞎说）。
const SIGNED_DAYS_KEEP = 60;
function markSignedDay(ck, day) {
  if (!day) return;
  if (!Array.isArray(ck.signedDays)) ck.signedDays = [];
  if (!ck.signedDays.includes(day)) ck.signedDays.push(day);
  const keepFrom = dateKey(new Date(Date.parse(day) - (SIGNED_DAYS_KEEP - 1) * 86400e3));
  ck.signedDays = ck.signedDays.filter(d => d && d >= keepFrom).sort();
}
// 已知签到日的集合：新数据直接读 signedDays；老账号从 last 往回铺 streak 天，
// 再把 fillLog 里补过的那天也算上（补签就是让断的那天「算数」）。
function signedDaysSetOf(ck) {
  const set = new Set(Array.isArray(ck && ck.signedDays) ? ck.signedDays : []);
  const today = dateKey();
  const yest = dateKey(new Date(Date.now() - 86400e3));
  if (ck && ck.last) {
    set.add(ck.last);
    // 连签还挂着（今天已签 / 昨天签过）才敢往回铺：断签后 streak 已归零，往回铺就是错的
    if (ck.last === today || ck.last === yest) {
      for (let i = 1; i < Number(ck.streak || 0); i++) {
        set.add(dateKey(new Date(Date.parse(ck.last) - i * 86400e3)));
      }
    }
  }
  (Array.isArray(ck && ck.fillLog) ? ck.fillLog : []).forEach(e => { if (e && e.day) set.add(e.day); });
  return set;
}
// 返回本周（周日为一周之始）七天的状态。date 是 YYYY-MM-DD，dow 是「日一二三四五六」，
// state: signed 已签 / missed 断了 / today 今天没签 / future 还没到 / unknown 没数据。
function weekViewOf(ck, mk) {
  const set = signedDaysSetOf(ck);
  const patchDay = mk && mk.mode === 'history' && mk.can ? mk.nextDay : '';
  const today = dateKey();
  const now = new Date(today + 'T12:00:00');            // 固定中午，避开跨时区/夏令时误判星期
  const sunday = new Date(now.getTime() - now.getDay() * 86400e3);
  const dows = ['日', '一', '二', '三', '四', '五', '六'];
  return Array.from({ length: 7 }, (_, i) => {
    const date = dateKey(new Date(sunday.getTime() + i * 86400e3));
    let state;
    if (date > today) state = 'future';
    else if (set.has(date)) state = 'signed';
    else if (date === today) state = 'today';
    else if (!set.size) state = 'unknown';              // 完全没有历史：不假装知道断没断
    else {
      // 有历史但没签到：只在本周最早签到日之后才敢判「断」，更早的日子没数据，标 unknown
      const earliest = Array.from(set).filter(d => d <= today).sort()[0];
      state = (!earliest || date < earliest) ? 'unknown' : 'missed';
    }
    return { date, dow: dows[i], state, today: date === today, patchable: state === 'missed' && date === patchDay };
  });
}

// ---------- 激励视频送灯火（小程序「我的」页 + 网页签到卡的「看广告领灯火」） ----------
// 网页（尤其 PC）放不了微信激励视频，也不该在网页上造一个「我点过 = 我看完了」的假凭证，
// 所以两端共用同一笔额度、同一个发放入口：网页只负责出码把人送进小程序，真正的发放还在
// /api/me/ad-reward。2026-11-11 当天两次定档：先定「每次固定 30、每天 3 次」（好写成一句
// 「看一次 30，最多 3 次」），站长随后改回递增档 30/30/40——递增让人有恒心把 3 支看完，
// 单日 100 盏刚好和邀请一个真人同量级。改价只动 AD_REWARD_SCHEDULE 这一处。
// 客户端回调（onClose 里 isEnded）本身可以被 hook 伪造，所以不能靠它当凭证，改按三重兜住：
//   ① 单次封顶 40（最后一档）、单日上限 100 盏（30+30+40），和邀请一个真人打平不打过——
//      看三次广告（约 1 分钟）不该盖过拉一个真人，否则没人去邀请
//   ② 每个账号每天最多 3 次（两端共用这一个计数，不存在网页 3 次 + 小程序 3 次）
//   ③ 两次领取至少隔 15 秒（只拦连点脚本：任何一支激励视频都播 15-30 秒，真人根本撞不上）
// 记 share.json 的 adReward 字段，账本走 addPoints(kind='adreward')，和其他来路分开可审计。
const AD_REWARD_SCHEDULE = [30, 30, 40];                    // 递增档：30/30/40，单日 100（改价只动这一处）
const AD_REWARD_TOP = AD_REWARD_SCHEDULE[AD_REWARD_SCHEDULE.length - 1];   // 单次封顶 = 最后一档
const AD_REWARD_DAILY = AD_REWARD_SCHEDULE.length;
const AD_REWARD_TOTAL = AD_REWARD_SCHEDULE.reduce((s, v) => s + v, 0);
// 冷却故意设得比最短的激励视频（15 秒）还短：广告时长本身就是真人间隔，
// 真闸是「每天 3 次」，这里只为挡「onClose 回调被伪造后秒连」的脚本。
const AD_REWARD_GAP_MS = 15000;
// 补签与看广告共用同一套冷却口径（写在 AD_REWARD_GAP_MS 之后，别挪到前面去引未初始化常量）
const MAKEUP_GAP_MS = AD_REWARD_GAP_MS;

function adRewardView(user) {
  const rec = shareRecOf(user.id);
  const ar = rec.adReward || {};
  const today = dateKey();
  const used = ar.day === today ? (ar.count || 0) : 0;
  const gapLeft = ar.at ? Math.max(0, AD_REWARD_GAP_MS - (Date.now() - ar.at)) : 0;
  return {
    once: used >= AD_REWARD_DAILY ? 0 : AD_REWARD_SCHEDULE[used],  // 下一次能拿几盏（字段名避开 points，响应里 points 是余额）
    each: AD_REWARD_SCHEDULE[used] || 0,   // 下一档金额（=once，网页签到卡文案直接用它跟着递增走）
    schedule: AD_REWARD_SCHEDULE,     // 三档明细 30/30/40
    max: AD_REWARD_TOP,               // 单次上限（= 最后一档 40）
    total: AD_REWARD_TOTAL,
    limit: AD_REWARD_DAILY,
    used: used,
    left: Math.max(0, AD_REWARD_DAILY - used),
    gapMs: gapLeft                    // > 0 表示冷却中，按钮可以据此灰一下
  };
}

// ---------- 推广补灯（看广告为「推荐自己的作品」补一档灯火） ----------
// 场景：兑换页下单发现灯火不够 → 服务端在拒单时给今天解锁推广专属补灯（+50 盏/次），
// 创作者扫码进小程序「我的」页，看完激励视频就能领走，回来刷新网页继续下单。
// 与「看广告领灯火」（/api/me/ad-reward，每天 30/30/40）是两笔独立的账：
//   ① 只有今天真的在兑换页差过钱才解锁（直接 curl 领不到，防白薅）
//   ② 每天最多 3 次（2026-11-13 由 1 次放宽：一单常差上百盏，只能补 50 的话人还卡在原地）
//   ③ 两次领取间隔 15 秒（复用同一冷却口径，挡 onClose 伪造秒连）
// 账本 kind='promo_ad'，可审计；上限明确（每天最多 150 盏），损失天花板仍可控。
const PROMO_AD_AMOUNT = 50;
const PROMO_AD_DAILY = 3;

// 当天已经领了几次。老记录只有布尔 pa.claimed（放宽前每天 1 次），按「已领 1 次」折算，
// 不回填、不改历史：这些人当天还剩 2 次，第二天自然走新的计数口径。
function promoAdUsed(pa) {
  if (!pa) return 0;
  return Math.min(PROMO_AD_DAILY, Number(pa.count) || (pa.claimed ? 1 : 0));
}

function promoAdView(user) {
  const rec = shareRecOf(user.id);
  const pa = rec.promoAd || {};
  const today = dateKey();
  const isToday = pa.day === today;
  const used = isToday ? promoAdUsed(pa) : 0;
  const left = Math.max(0, PROMO_AD_DAILY - used);
  const claimed = left === 0 && used > 0;      // 三次都领完才算「今天已领完」
  const unlocked = isToday && !!pa.unlocked;
  return {
    amount: PROMO_AD_AMOUNT,
    limit: PROMO_AD_DAILY,
    used,
    left,
    total: PROMO_AD_AMOUNT * PROMO_AD_DAILY,   // 一天最多能补多少（前端讲「最多 150 盏」用）
    unlocked: unlocked && !claimed,            // 今天解锁过且还有次数 → 卡片亮「看广告补灯」
    claimed,
    waitMs: (isToday && pa.at) ? Math.max(0, AD_REWARD_GAP_MS - (Date.now() - pa.at)) : 0
  };
}

// 补签的展示状态：断几天（或旧空洞几天）、还能补几次、下一支补哪天、补完能拿几盏。
// 全部由服务端算，前端只照着画（网页与小程序共用这一份口径）。
// mode='gap'    正在断的缺口：补 last+1，推进 last 把链子接回来（原口径）；
// mode='history' 重新签到后留下的旧 ✕：往 signedDays 补日子，last 不动，连签重算。
function makeupView(user, boost) {
  const rec = shareRecOf(user.id);
  const ck = rec.checkin || {};
  const today = dateKey();
  const gap = makeupGapOf(ck, today);
  const used = makeupUsedOf(ck, today);
  const left = Math.max(0, MAKEUP_LIMIT - used);
  const history = gap > 0 ? null : makeupHistoryOf(ck, today);
  const days = history || [];
  const mode = gap > 0 ? 'gap' : (days.length ? 'history' : '');
  const count = mode === 'gap' ? gap : days.length;
  const nextDay = mode === 'gap' ? dateKey(new Date(Date.parse(ck.last) + 86400e3)) : (days[0] || '');
  let nextStreak = Number(ck.streak || 0) + 1;
  if (mode === 'history') nextStreak = historyChainBefore(ck, days[0], signedDaysSetOf(ck)) + 1;
  const nextReward = count > 0 ? boostedLamps(CHECKIN_REWARDS[cycleDayOf(nextStreak) - 1], boost) : 0;
  const streakAfter = mode === 'history' ? streakWithSignedDays(ck, days, today) : 0;
  const logs = Array.isArray(ck.fillLog) ? ck.fillLog : [];
  const lastAt = logs.length ? Number(logs[logs.length - 1].at || 0) : 0;
  const waitMs = lastAt ? Math.max(0, MAKEUP_GAP_MS - (Date.now() - lastAt)) : 0;
  // 不可补的两种原因分开报，前端好把话说准（断太久 vs 次数不够）
  let reason = '';
  if (count > MAKEUP_MAX_GAP) reason = 'long';
  else if (count > left) reason = 'quota';
  return {
    mode,                           // gap 正在断 / history 历史空洞 / '' 不用补
    gap: count,                     // 缺口天数（0 = 不用补）；history 下是这段旧空洞的长度
    used, left,                     // 最近 7 天已补 / 还剩几次
    limit: MAKEUP_LIMIT, window: MAKEUP_WINDOW,
    nextDay,                        // 下一支补哪天（YYYY-MM-DD）
    nextReward,                     // 补上那天能拿几盏（与签到同一张奖励表）
    streakAfter,                    // history：整段补完后连续天数（今天已签那天不动）
    days: days.slice(),             // history：整段空洞日期，周历据此标可补的那一格
    can: count > 0 && !reason,      // 现在能不能补
    reason,                         // '' 能补 / long 断太久 / quota 次数不够补满
    waitMs                          // > 0 表示冷却中
  };
}

// 累计签到天数：新记录直接读 ck.days；更早的记录没有这个字段（ck.total 是灯火不是天数），
// 用积分流水里的 checkin 条数兜底，再退到历史最长连签——总比榜上给人显示「0 天」强。
// 2026-11-14 补一刀：days 字段是中途才加的，加字段前的签到没数进去，老账号会显示偏少
// （站长 13 连签只显示 6 天）。maxStreak 是真实发生过的连签，累计天数必然 ≥ 它，
// 取 max 只会修正、不会虚增——不用担心把没签过的天数算进来。
function checkinDaysOf(uid, ck) {
  const c = ck || {};
  const own = Math.max(Number(c.days || 0), Number(c.maxStreak || 0));
  if (own > 0) return own;
  const rec = shareData.users[uid] || {};
  const logs = (Array.isArray(rec.log) ? rec.log : []).filter(e => e && e.kind === 'checkin' && e.t);
  return logs.length || Number(c.maxStreak || 0) || 0;
}

// 签到的展示状态：今天签没签、连续几天、累计几天、下一签能拿几分
function checkinView(user) {
  const rec = shareRecOf(user.id);
  const ck = rec.checkin || { last: '', streak: 0, total: 0 };
  const today = dateKey();
  const yest = dateKey(new Date(Date.now() - 86400e3));
  const done = ck.last === today;
  const alive = done || ck.last === yest;          // 连续还挂着（今天已签或昨天签过）
  const streak = alive ? (ck.streak || 0) : 0;     // 断签就把连续天数归零
  const dayInCycle = done ? cycleDayOf(streak) : cycleDayOf(streak + 1);
  const boost = checkinBoostOf(user);              // 梦蝶加成，档位表本身不改
  const mk = makeupView(user, boost);              // 先算补签，周历才知道哪格可点
  const reward = boostedLamps(CHECKIN_REWARDS[dayInCycle - 1], boost);
  const tomorrow = new Date();
  tomorrow.setHours(24, 0, 0, 0);
  return {
    done, streak, dayInCycle, cycle: CHECKIN_CYCLE,
    days: checkinDaysOf(user.id, ck),              // 累计签到天数（断签不清零，榜上就显示这个）
    todayPoints: reward, bonusPoints: boostedLamps(CHECKIN_TOP, boost), total: ck.total || 0,
    schedule: CHECKIN_REWARDS.map(v => boostedLamps(v, boost)), // 前端进度条按表展示每天的奖励（已含梦蝶加成）
    double: boost > 1,                             // 签到卡/小程序据此标「梦蝶加成」，不自己猜
    boostRate: boost,                              // 实际倍率（1 或 1.2）：前端照着念，别写死 ×2
    nextAt: tomorrow.getTime(),
    adReward: adRewardView(user),                  // 看激励视频额外送灯的当日额度（小程序端用）
    makeup: mk,                                    // 看广告补签：正在断的缺口 / 历史空洞（两端共用）
    week: weekViewOf(ck, mk),                      // 本周签到日历（日~六）：可补的那格会标 patchable
    promoAd: promoAdView(user),                    // 推广补灯：今天在兑换页差过钱就解锁一档（小程序端用）
    arrive: arriveView(user)                       // 今日到访那 2 盏（签到卡片上顺带说明）
  };
}

// 签到累计榜：只按「累计签到拿到的灯火」排，断签不清零，签得越久越高。
// 和灯火达人榜是两个口径：达人榜比「带来多少真实的人」，这里比「来得有多勤」——
// 新人只要肯每天来点一下就能上榜，不至于整张榜只有零星几个人。
function checkinBoard(limit = 8) {
  const rows = Object.keys(shareData.users).map(uid => {
    const u = users.find(x => x.id === uid);
    if (!u) return null;
    const ck = (shareData.users[uid] || {}).checkin || {};
    const total = ck.total || 0;
    if (!(total > 0)) return null;
    // 连续天数只在「今天已签 / 昨天签过」时才算数，断了就归零，避免榜上挂着过期记录
    const alive = (ck.last === dateKey() || ck.last === dateKey(new Date(Date.now() - 86400e3))) ? (ck.streak || 0) : 0;
    return {
      username: u.username,
      uid: uid,   // 作者页链接统一走 /u/<id>
      name: displayNameOf(u.username),
      points: total,
      days: checkinDaysOf(uid, ck),   // 累计签到天数：榜上给人看的是这个，不是连续天数
      streak: alive,
      last: ck.last || ''
    };
  }).filter(Boolean).sort((a, b) => b.points - a.points || b.streak - a.streak || String(b.last).localeCompare(String(a.last)));
  return rows.slice(0, limit).map((row, i) => ({ ...row, rank: i + 1 }));
}
// 我在签到榜上的名次（不在榜内也报真实名次，前端好显示「你目前第 N 名」）
function checkinRankOf(userId) {
  const u = users.find(x => x.id === userId);
  const all = checkinBoard(100000);
  const idx = u ? all.findIndex(r => r.username === u.username) : -1;
  const ck = (shareData.users[userId] || {}).checkin || {};
  return { rank: idx >= 0 ? idx + 1 : 0, totalRanked: all.length, points: ck.total || 0, days: checkinDaysOf(userId, ck) };
}

app.get('/api/me/checkin', (req, res) => {
  const user = currentUser(req);
  if (!user) return res.status(401).json({ error: '请先登录' });
  res.set('Cache-Control', 'no-store');
  res.json({ ...checkinView(user), points: shareStatsOf(user.id).points, checkinBoard: checkinBoard(8), checkinRank: checkinRankOf(user.id) });
});

// 签到核心动作：网页上的「点亮今日」按钮走这一套。
// 2026-11-18：站长要求下掉「在线满 5 分钟自动补签」，这里只剩手动签到一个调用方，
// 连 auto 参数与 ck.autoAt 的痕一起撤了（历史记录里已有的 autoAt 留着不碍事，没人读）。
// 已经签过返回 null（调用方各自决定怎么跟用户说），成功返回 { reward, streak, dayInCycle, points }。
function performCheckin(user) {
  const rec = shareRecOf(user.id);
  const ck = rec.checkin || (rec.checkin = { last: '', streak: 0, total: 0 });
  const today = dateKey();
  const yest = dateKey(new Date(Date.now() - 86400e3));
  if (ck.last === today) return null;

  // 断签 = 上次签到既不是今天（上面已排除）也不是昨天。连续天数从 1 重新数，
  // 换个说法：断签不是「从第 5 盏开始」，是「回到第 1 天、又是 5 盏」——最容易被读错的一条。
  // reset 单独回给前端，让 UI 在签到成功的那一刻把这句话直接说出来，不靠用户去翻规则。
  const broke = !!ck.last && ck.last !== yest;
  const streak = broke ? 1 : (ck.streak || 0) + 1;
  const dayInCycle = cycleDayOf(streak);
  const boost = checkinBoostOf(user);                                     // 梦蝶加成：只乘发放，不改连签档位
  const baseReward = CHECKIN_REWARDS[dayInCycle - 1];
  const reward = boostedLamps(baseReward, boost);
  // 勋章埋点：这三项老数据里没有，从这次签到开始记。
  // 为什么不放到勋章模块里事后从流水推算：share 流水只留 60 条，断签记录会被截断，
  // 而「凌晨签到」「断签 7 天又回来」都是事件，事件发生的那一秒才是唯一可靠的记录时机。
  ck.maxStreak = Math.max(Number(ck.maxStreak || 0), streak);
  ck.days = Number(ck.days || 0) + 1;                        // 累计签到天数（ck.total 是灯火，不是天数）
  if (new Date().getHours() < 5) ck.nightAt = Date.now();    // 「0 点至 5 点」：5 点整不算
  const gapDays = ck.last ? Math.round((Date.parse(today) - Date.parse(ck.last)) / 86400e3) : 0;
  if (gapDays >= 8) {                                        // 昨天签 gap=1；隔了 7 天没签 gap=8
    ck.backGap = gapDays;
    ck.backStreak = 1;
  } else if (Number(ck.backGap || 0)) {
    ck.backStreak = Number(ck.backStreak || 0) + 1;
  }
  ck.last = today;
  ck.streak = streak;
  ck.total = (ck.total || 0) + reward;
  markSignedDay(ck, today);                                  // 本周日历：记下今天确实签了
  const points = addPoints(user.id, reward, 'checkin');
  return { reward, baseReward, double: boost > 1, boostRate: boost, streak, dayInCycle, points, reset: broke };
}

app.post('/api/me/checkin', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!rateLimit('checkin:' + user.id, 10, 60000)) return res.status(429).json({ error: '操作太频繁，稍等一下' });
  const done = performCheckin(user);
  if (!done) return res.status(400).json({ error: '今天已经签过了，明天再来', ...checkinView(user) });
  res.json({
    ok: true, ...done, cycle: CHECKIN_CYCLE, ...checkinView(user),
    checkinBoard: checkinBoard(8), checkinRank: checkinRankOf(user.id)   // 签完立刻回传最新小榜，前端原地重画
  });
});

// 看广告补签：一支视频补一天，只补缺口最靠前的那天。
// gap 模式补正在断的链子（推进 last）；history 模式补重新签到后留下的旧 ✕（last 不动、连签重算）。
// 额度与缺口都在 makeupView 里算好，这里再兜一道（前端按钮可能过期）。
// 成功返回 { reward, streak, dayInCycle, day, points, mode, streakAfter }；不该补时返回 { error }。
function performMakeup(user) {
  const rec = shareRecOf(user.id);
  const ck = rec.checkin;
  const today = dateKey();
  if (!ck || !ck.last) return { error: '还没签过到，没有连签可以补' };
  const boost = checkinBoostOf(user);                            // 梦蝶加成：补签也是签到，跟手动签到同待遇
  const view = makeupView(user, boost);
  if (!view.gap) return { error: '没有可补的缺口，直接签今天就行' };
  if (!view.can) return view.reason === 'long'
    ? { error: `断签超过 ${MAKEUP_MAX_GAP} 天，补不回来了，从今天重新开始` }
    : { error: `最近 ${MAKEUP_WINDOW} 天只剩 ${view.left} 次补签，补不满这段空档` };
  const logs = Array.isArray(ck.fillLog) ? ck.fillLog : [];
  const lastAt = logs.length ? Number(logs[logs.length - 1].at || 0) : 0;
  if (lastAt && Date.now() - lastAt < MAKEUP_GAP_MS) return { error: '刚补过一次，歇两秒再点' };

  const prevLast = ck.last;
  const history = view.mode === 'history' ? view.days : null;
  const day = history ? history[0] : dateKey(new Date(Date.parse(ck.last) + 86400e3));
  let streak, dayInCycle;
  if (history) {
    // 历史空洞：奖励按它在原链子里的位置给（11/23 后面补 11/24 是第 2 天 → 5 盏）
    const before = historyChainBefore(ck, day, signedDaysSetOf(ck));
    streak = before + 1;
    dayInCycle = cycleDayOf(streak);
  } else {
    streak = Number(ck.streak || 0) + 1;
    dayInCycle = cycleDayOf(streak);
  }
  const baseReward = CHECKIN_REWARDS[dayInCycle - 1];
  const reward = boostedLamps(baseReward, boost);                // 补哪天就发那天档位（与签到同一张表）
  // 连续天数始终以 last 结尾算：只补了 11/24 而 11/25 还空着时，不虚报「连续 2 天」
  ck.streak = history ? streakWithSignedDays(ck, [day], today) : streak;
  ck.maxStreak = Math.max(Number(ck.maxStreak || 0), ck.streak);
  ck.days = Number(ck.days || 0) + 1;
  ck.total = (ck.total || 0) + reward;
  // 只有「救正在断的链子」才推进 last；历史空洞要把今日已签原封不动留着
  if (!history) ck.last = day;
  // 只留最近 30 天的补签记录：7 天额度窗口 + 14 天探测窗口都覆盖得到，再往前留着也没人看
  const keepFrom = dateKey(new Date(Date.parse(today) - 30 * 86400e3));
  ck.fillLog = logs.filter(e => e && e.d && e.d >= keepFrom);
  ck.fillLog.push({ d: today, at: Date.now(), day, reward, baseReward, mode: view.mode });
  // 周历：把补签前的 last 和补的这天都记下，老账号没有 signedDays 时也不会掉格
  markSignedDay(ck, prevLast);
  markSignedDay(ck, day);                                    // 补签让断的那天在周历上也算「签了」
  const points = addPoints(user.id, reward, 'makeup');
  saveShareNow();   // 一周最多 3 次的稀缺动作，当次落盘，别等 debounce
  return { reward, baseReward, double: boost > 1, boostRate: boost, streak: ck.streak, dayInCycle, day, points, mode: view.mode, streakAfter: ck.streak };
}

app.post('/api/me/checkin/makeup', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!rateLimit('makeup:' + user.id, 12, 60000)) return res.status(429).json({ error: '操作太频繁，稍等一下' });
  const done = performMakeup(user);
  if (done.error) {
    // 冷却撞上按 429 回，前端好区分「等两秒」和「补不了」
    return res.status(/歇两秒/.test(done.error) ? 429 : 400).json({ error: done.error, ...checkinView(user) });
  }
  res.json({
    ok: true, ...done, cycle: CHECKIN_CYCLE, ...checkinView(user),
    checkinBoard: checkinBoard(8), checkinRank: checkinRankOf(user.id)
  });
});

// 看完一支激励视频，回来领灯火。客户端只说「我看完了」，服务端只认额度：
// 每日 3 次、两次间隔 15 秒、奖励 30/30/40 递增，超过就不再给（也照实回当前额度，前端好显示）。
app.post('/api/me/ad-reward', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!rateLimit('adreward:' + user.id, 12, 60000)) return res.status(429).json({ error: '操作太频繁，稍等一下' });
  const rec = shareRecOf(user.id);
  const ar = rec.adReward || (rec.adReward = { day: '', count: 0, total: 0, at: 0 });
  const today = dateKey();
  if (ar.day !== today) { ar.day = today; ar.count = 0; }   // total 只增不减，跨天不清（后台灯火明细用）
  if ((ar.count || 0) >= AD_REWARD_DAILY) {
    return res.status(400).json({ error: `今天的 ${AD_REWARD_DAILY} 次已经领完了，明天再来`, ...adRewardView(user) });
  }
  if (ar.at && Date.now() - ar.at < AD_REWARD_GAP_MS) {
    // 别说「还没看完」：用户确实是看完才点的，只是点得太快，怪他不如提醒他等两秒
    return res.status(429).json({ error: '刚领过一次，歇两秒再点', ...adRewardView(user) });
  }
  const amount = AD_REWARD_SCHEDULE[ar.count] || AD_REWARD_SCHEDULE[AD_REWARD_DAILY - 1];  // 先按「第几次」取金额，再自增
  ar.count = (ar.count || 0) + 1;
  ar.total = (ar.total || 0) + 1;   // 累计次数，2026-11-14 起才记，之前的历史补不回来
  ar.at = Date.now();
  const points = addPoints(user.id, amount, 'adreward');
  saveShareSoon();
  res.json({ ok: true, reward: amount, points, ...adRewardView(user) });
});

// 推广补灯：看完激励视频回来领 +50 盏（今天在兑换页差过钱才解锁，见 promoAdView）。
// 与 /api/me/ad-reward 分开记：各认各的额度，互不占用次数。
app.post('/api/me/promo-ad-reward', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!rateLimit('promoad:' + user.id, 8, 60000)) return res.status(429).json({ error: '操作太频繁，稍等一下' });
  const rec = shareRecOf(user.id);
  const pa = rec.promoAd || (rec.promoAd = {});
  const today = dateKey();
  if (pa.day !== today) { pa.day = today; pa.unlocked = false; pa.count = 0; pa.claimed = false; pa.at = 0; }
  if (!pa.unlocked) {
    return res.status(400).json({ error: '今天还没有待补的灯：先在推荐页下一次单，差钱后这里才能领', promoAd: promoAdView(user) });
  }
  const used = promoAdUsed(pa);
  if (used >= PROMO_AD_DAILY) {
    return res.status(400).json({ error: `今天的 ${PROMO_AD_DAILY} 次推广补灯已经领完了，明天再来`, promoAd: promoAdView(user) });
  }
  if (pa.at && Date.now() - pa.at < AD_REWARD_GAP_MS) {
    return res.status(429).json({ error: '刚领过一次，歇两秒再点', promoAd: promoAdView(user) });
  }
  pa.count = used + 1;
  pa.claimed = pa.count >= PROMO_AD_DAILY;   // 兼容旧字段：三次领满才置真
  pa.at = Date.now();
  const points = addPoints(user.id, PROMO_AD_AMOUNT, 'promo_ad');
  saveShareSoon();
  addNotice(user.id, {
    kind: 'points',
    title: `推广补灯 +${PROMO_AD_AMOUNT} 盏已到账`,
    text: `你在推荐页下单时灯火不够，看完广告补发了 ${PROMO_AD_AMOUNT} 盏（今天第 ${pa.count}/${PROMO_AD_DAILY} 次），当前余额 ${points} 盏。回到下单页刷新即可继续下单。`,
    points,
    delta: PROMO_AD_AMOUNT
  });
  res.json({ ok: true, reward: PROMO_AD_AMOUNT, points, promoAd: promoAdView(user) });
});

// ---------- 「看广告」行为记录（与灯火无关）----------
// 场景：网页上某个操作要求「先看一支广告」，看完才算这一步做完。
// 这里只记事实：不发灯火、不占「看广告领灯火」那每天 3 次额度、不看余额。
// 口径：
//   ① 按场景分开记，互不占用（发作品、推广、领东西……各是各的）；
//   ② 同一场景当天算一次：重复打点幂等回 already=true，count 不累加；
//   ③ 两次打点至少隔 15 秒（激励视频本身 15-30 秒，真人撞不上；只为挡伪造 onClose 的脚本）；
//   ④ 客户端说的「看完了」本身可伪造（onClose 回调能 hook），所以这张记录只适合当「低价值门槛」：
//      放行一次浏览/一次提交。要发实物或钱，金额天花板必须在业务侧另设，不能靠这张单子。
const AD_SEEN_GAP_MS = 15000;
const AD_SEEN_MAX_SCENES = 12;   // 单账号最多记 12 个场景，防乱传 scene 把 share.json 撑大

function adSeenOf(user) {
  const rec = shareRecOf(user.id);
  return (rec.adSeen && typeof rec.adSeen === 'object') ? rec.adSeen : {};
}

// 给小程序 / 网页看的视图：只回答「这个场景今天完成了没有」+「累计看过几次」
function adSeenView(user) {
  const raw = adSeenOf(user);
  const today = dateKey();
  const out = {};
  Object.keys(raw).forEach((k) => {
    const it = raw[k] || {};
    out[k] = {
      done: it.day === today,
      day: it.day || '',
      count: Number(it.count) || 0,
      at: Number(it.at) || 0
    };
  });
  return out;
}

// 小程序看完广告回来打点：幂等、按场景、当天一次
app.post('/api/ad/seen', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const scene = String((req.body && req.body.scene) || '').trim().toLowerCase();
  if (!AD_SEEN_SCENE_RE.test(scene)) return res.status(400).json({ error: '场景标识不合法' });
  if (!rateLimit('adseen:' + user.id, 12, 60000)) return res.status(429).json({ error: '操作太频繁，稍等一下' });
  const rec = shareRecOf(user.id);
  const all = (rec.adSeen && typeof rec.adSeen === 'object') ? rec.adSeen : (rec.adSeen = {});
  if (!all[scene] && Object.keys(all).length >= AD_SEEN_MAX_SCENES) {
    // 满了丢最久没动过的那条，别把今天刚看过的挤掉
    let oldestKey = '', oldestAt = Infinity;
    Object.keys(all).forEach((k) => {
      const at = Number(all[k] && all[k].at) || 0;
      if (at < oldestAt) { oldestAt = at; oldestKey = k; }
    });
    if (oldestKey) delete all[oldestKey];
  }
  const it = all[scene] || {};
  const today = dateKey();
  // 今天这个场景已经记过：幂等直接放过。放在冷却之前——重复点一下不该被回一句「刚看过」，
  // 而且 already 不动 at、不累加 count，也就没有必要再挡
  if (it.day === today) {
    const v0 = adSeenView(user);
    return res.json({ ok: true, scene, already: true, done: true, ...v0[scene], adSeen: v0 });
  }
  const now = Date.now();
  // 冷却按账号走（不按场景）：不同场景连着刷也要隔 15 秒，挡的是「一口气把 12 个场景全打一遍」
  if (rec.adSeenAt && now - rec.adSeenAt < AD_SEEN_GAP_MS) {
    return res.status(429).json({ error: '刚看过一支，歇十几秒再试', adSeen: adSeenView(user) });
  }
  all[scene] = { day: today, count: (Number(it.count) || 0) + 1, at: now };
  rec.adSeenAt = now;
  saveShareSoon();
  const v = adSeenView(user);
  res.json({ ok: true, scene, already: false, done: true, ...v[scene], adSeen: v });
});

// 网页查「完成没」：未登录也照常回（一律 done:false），前端好直接走「请扫码」分支
app.get('/api/ad/seen', (req, res) => {
  const scene = String(req.query.scene || '').trim().toLowerCase();
  if (scene && !AD_SEEN_SCENE_RE.test(scene)) return res.status(400).json({ error: '场景标识不合法' });
  const user = currentUser(req);
  if (!user) return res.json({ loggedIn: false, scene: scene, done: false, adSeen: {} });
  const view = adSeenView(user);
  if (!scene) return res.json({ loggedIn: true, adSeen: view });
  const it = view[scene] || { done: false, day: '', count: 0, at: 0 };
  res.json({ loggedIn: true, scene: scene, done: it.done, day: it.day, count: it.count, at: it.at, adSeen: view });
});

// ---------- 跨站「扫码看广告才放行」：票据（给别的域名用）----------
// 站内（本站域名）用 scene 就够了：记录绑在自己账号的 cookie 上。换到别的域名，
// 浏览器不肯把 cookie 带过去，那个站也无从知道「这个人看完了没」，所以改成票据：
//   ① 那个站的页面 POST /api/ad/ticket 领一张票（票号随机、30 分钟过期、一票一人）；
//   ② 二维码里塞 tk<票号>，扫开还是同一个 pages/adview，看完广告由小程序把票标记完成；
//   ③ 那个站轮询 GET /api/ad/ticket?id= 拿到 done:true 才放行。
// 只认白名单里的来源域名（data/ad-gate-allow.json，改完下一次请求就生效，不用重启）。
// 边界与 /api/ad/seen 一致：这是「看一次内容 / 提交一次」的门槛，不能拿它换钱换实物。
const AD_GATE_ALLOW_FILE = 'ad-gate-allow.json';
const AD_TICKET_FILE = 'ad-tickets.json';
const AD_TICKET_TTL_MS = 30 * 60e3;   // 够一个人扫码、看完一支广告、走回来
const AD_TICKET_MAX = 500;            // 同时有效的票上限，满了丢最早出的
const AD_TICKET_ID_RE = /^[0-9a-f]{16}$/;
const AD_TICKET_SCENE_PREFIX = 'tk';  // 码里的 scene = 'tk' + 票号，小程序靠这个前缀认票据
const AD_GATE_HOST_RE = /^(\*\.)?[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/;
// 内置这条是本站：仓库里 data/ 不入库、deploy.sh 也不打包 data/，
// 白名单要是只靠 data 文件，一上线就全站 403。以后加站只改 data 文件，不再动代码。
const AD_GATE_BUILTIN = [SITE_HOST_DEFAULT].concat(LEGACY_SITE_HOSTS);

function adGateAllowHosts() {
  const raw = readJSON(AD_GATE_ALLOW_FILE, null);
  const list = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.hosts) ? raw.hosts : []);
  return AD_GATE_BUILTIN.concat(list)
    .map(h => String(h || '').trim().toLowerCase())
    .filter(h => AD_GATE_HOST_RE.test(h));
}

// 来源判定。没有 Origin 的请求（小程序、服务端脚本、curl）不做域名限制：
// 浏览器跨站请求一定带 Origin，而带不了 Origin 的写法（img / 表单）又读不到响应体。
function adGateOrigin(req) {
  const origin = String(req.headers.origin || '').trim();
  if (!origin) return { ok: true, host: '', origin: '' };
  let host = '';
  try { host = new URL(origin).hostname.toLowerCase(); } catch { return { ok: false, host: '', origin }; }
  if (!host) return { ok: false, host: '', origin };
  const self = String(req.headers.host || '').split(':')[0].toLowerCase();
  if (host === self) return { ok: true, host, origin };          // 自己站内不用配白名单
  const ok = adGateAllowHosts().some((h) => (h.slice(0, 2) === '*.'
    ? host === h.slice(2) || host.endsWith(h.slice(1))
    : host === h));
  return { ok, host, origin };
}

function adGateCors(res, o) {
  res.setHeader('Access-Control-Allow-Origin', o.origin || '*');
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Max-Age', '600');
}

function adTicketsLoad() {
  const raw = readJSON(AD_TICKET_FILE, null) || {};
  const all = (raw && typeof raw.tickets === 'object' && raw.tickets) || {};
  const now = Date.now();
  const out = {};
  Object.keys(all).forEach((k) => {
    const it = all[k];
    if (it && AD_TICKET_ID_RE.test(k) && Number(it.expireAt) > now) out[k] = it;
  });
  return out;
}

function adTicketsSave(all) {
  writeJSON(AD_TICKET_FILE, { tickets: all });
}

function adTicketNewId(all) {
  for (let i = 0; i < 6; i++) {
    const id = crypto.randomBytes(8).toString('hex');
    if (!all[id]) return id;
  }
  return '';
}

// 预检：允许的来源才回 CORS 头，不允许的直接 403（浏览器会把请求拦下）
app.options('/api/ad/ticket', (req, res) => {
  const o = adGateOrigin(req);
  if (!o.ok) return res.status(403).end();
  adGateCors(res, o);
  res.status(204).end();
});

// 领票：那个站的页面每次「要放行」时领一张（同一访客复用同一张，聊胜于无）
app.post('/api/ad/ticket', (req, res) => {
  const o = adGateOrigin(req);
  if (!o.ok) return res.status(403).json({ error: '这个域名没有接入（来源不在白名单里）' });
  adGateCors(res, o);
  // 按 IP 限：一张票只是一次出码 + 一次查询，正常访客用不到这么多
  if (!rateLimit('adtkt:' + clientIp(req), 200, 3600e3)) return res.status(429).json({ error: '请求太频繁，稍后再试' });
  const body = req.body || {};
  const scene = String(body.scene || '').trim().toLowerCase();
  if (!AD_SEEN_SCENE_RE.test(scene)) return res.status(400).json({ error: '场景标识不合法（小写字母数字 - _，最多 24 位）' });
  const site = String(body.site || '').replace(/[^A-Za-z0-9._-]/g, '').slice(0, 32);
  const all = adTicketsLoad();
  const id = adTicketNewId(all);
  if (!id) return res.status(503).json({ error: '稍后再试' });
  while (Object.keys(all).length >= AD_TICKET_MAX) {
    let oldestKey = '', oldestAt = Infinity;
    Object.keys(all).forEach((k) => {
      const at = Number(all[k] && all[k].createdAt) || 0;
      if (at < oldestAt) { oldestAt = at; oldestKey = k; }
    });
    if (!oldestKey) break;
    delete all[oldestKey];
  }
  const now = Date.now();
  all[id] = {
    scene, site, host: o.host || '',
    createdAt: now, expireAt: now + AD_TICKET_TTL_MS,
    done: false, doneAt: 0, uid: ''
  };
  adTicketsSave(all);
  res.json({
    id, scene, site,
    qr: '/api/qr/ad?t=' + id + '&raw=1',
    expireAt: all[id].expireAt,
    ttlSec: Math.round(AD_TICKET_TTL_MS / 1000)
  });
});

// 查票：页面轮询 / 用户点「我已经看完了」都走这里；查不到（过期/被清）回 404 让页面重出票
app.get('/api/ad/ticket', (req, res) => {
  const o = adGateOrigin(req);
  if (!o.ok) return res.status(403).json({ error: '来源不在白名单里' });
  adGateCors(res, o);
  res.setHeader('Cache-Control', 'no-store');
  const id = String(req.query.id || '').trim().toLowerCase();
  if (!AD_TICKET_ID_RE.test(id)) return res.status(400).json({ error: '票据号不合法' });
  // 轮询口径放宽：一个页面 2-3 秒轮一次，NAT 后几百人共用一个出口也不能互相拖死
  if (!rateLimit('adtktq:' + clientIp(req), 1200, 60000)) return res.status(429).json({ error: '查得太勤了' });
  const it = adTicketsLoad()[id];
  if (!it) return res.status(404).json({ error: '这张票过期了，重新出一张', expired: true });
  const me = currentUser(req);
  res.json({
    id, scene: it.scene, site: it.site || '',
    done: !!it.done, doneAt: Number(it.doneAt) || 0,
    expireAt: it.expireAt,
    mine: !!(me && it.done && it.uid === me.id)
  });
});

// 核销：只有小程序来调（带自己的登录态）。一票一人，重复核销同一人幂等，别人核销 409
app.post('/api/ad/ticket/claim', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const id = String((req.body && req.body.id) || '').trim().toLowerCase();
  if (!AD_TICKET_ID_RE.test(id)) return res.status(400).json({ error: '票据号不合法' });
  if (!rateLimit('adtktc:' + user.id, 20, 60000)) return res.status(429).json({ error: '操作太频繁，稍等一下' });
  const all = adTicketsLoad();
  const it = all[id];
  if (!it) return res.status(404).json({ error: '这张码过期了，回网页刷新出一张新的', expired: true });
  if (it.done) {
    if (it.uid && it.uid !== user.id) {
      return res.status(409).json({ error: '这张码已经被别人用过了，回网页刷新出一张新的', taken: true });
    }
    return res.json({ ok: true, already: true, scene: it.scene, expireAt: it.expireAt });
  }
  const rec = shareRecOf(user.id);
  const now = Date.now();
  // 与 /api/ad/seen 共用同一个冷却：同一账号刚核销过任何一张，都要等一支广告的时间
  if (rec.adSeenAt && now - rec.adSeenAt < AD_SEEN_GAP_MS) {
    return res.status(429).json({ error: '刚看过一支，歇十几秒再试' });
  }
  it.done = true;
  it.doneAt = now;
  it.uid = user.id;
  rec.adSeenAt = now;
  adTicketsSave(all);
  saveShareSoon();
  res.json({ ok: true, already: false, scene: it.scene, expireAt: it.expireAt });
});

// ---------- PWA 安装奖励 ----------
// 已添加到主屏幕（standalone）的 H5 里打开且处于登录态，一次性送 200 盏灯火。
// 防刷边界：standalone 是浏览器端信号，服务端无法二次核验，所以只认「每个账号一次」——
// 就算有人直接 curl 伪造请求，最多薅到这一次 200，损失上限可控（与签到/看广告同一信任模型）。
// 前端每次在 PWA 里打开都会来调，已领过就静默返回 already，不报错不弹提示。
const PWA_BONUS_POINTS = 200;
app.post('/api/me/pwa-bonus', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!rateLimit('pwab:' + user.id, 5, 60000)) return res.status(429).json({ error: '操作太频繁，稍等一下' });
  const rec = shareRecOf(user.id);
  if (rec.pwaBonusAt) return res.json({ ok: true, already: true, points: shareStatsOf(user.id).points });
  rec.pwaBonusAt = new Date().toISOString();
  const points = addPoints(user.id, PWA_BONUS_POINTS, 'pwa');
  addNotice(user.id, {
    kind: 'points',
    title: `桌面图标打开奖励 +${PWA_BONUS_POINTS} 盏灯火`,
    text: `你把本站装到了桌面，并用图标登录打开，送你 ${PWA_BONUS_POINTS} 盏灯火（一次性奖励），当前余额 ${points} 盏。灯火可在「推荐」用于换推荐位。`,
    points,
    delta: PWA_BONUS_POINTS
  });
  res.json({ ok: true, reward: PWA_BONUS_POINTS, points });
});

// 广告分区消息：推荐位 / 广告位订单的进展只发给投放人自己（kind:'ad'）。
// key 用「阶段 + 订单号」，同一单同一阶段只收一条——巡检每分钟都在跑、重启会重放，
// 没有 key 的话「已上线」能被写成几十条。
function noticeAdPhase(r, phase, extra) {
  if (!r || !r.userId) return null;
  if (r.walletBilled) {
    const w0 = works.find(x => x.id === r.workId) || {};
    const wk = w0.title ? `「${w0.title}」` : '你的作品';
    const unit = redeemUnitOf(r, r.slot);
    const wm = {
      start: { title: '梦友推荐已上线', text: `${wk}已经在「梦友推荐」展示了，按有效曝光从余额扣 ${unit} 盏，最多展示 24 小时。` },
      queue: { title: '梦友推荐已排队', text: `${wk}已排进「梦友推荐」队列（第 ${(extra && extra.pos) || 1} 位），有空位自动开始展示。` },
      resume: { title: '梦友推荐开始展示了', text: `${wk}已在「梦友推荐」开始展示，最多 24 小时，按有效曝光从余额扣 ${unit} 盏。` },
      done: { title: '梦友推荐的灯火扣完了', text: `${wk}在「梦友推荐」的余额已不足 ${unit} 盏，已自动下线（共曝光 ${r.used || 0} 次、扣 ${r.spent || 0} 盏）。补够灯火后可以重新投一次。` }
    };
    const wmsg = wm[phase];
    if (wmsg) return addNotice(r.userId, { kind: 'ad', key: `ad-${phase}-${r.id}`, title: wmsg.title, text: wmsg.text, workId: r.workId });
  }
  const slot = REDEEM_SLOTS.find(s => s.key === r.slot) || AD_SLOTS.find(s => s.key === r.slot) || {};
  const name = slot.name || '推荐位';
  const w = works.find(x => x.id === r.workId) || {};
  const work = w.title ? `「${w.title}」` : '你的作品';
  const days = redemptionDaysOf(r);
  const packs = [
    r.views ? `${r.views} 次曝光` : '',
    r.clicks ? `${r.clicks} 次点击` : ''
  ].filter(Boolean).join(' + ');
  // 现金直购单没有灯火往来：把「共 N 盏灯火」换成实付金额，避免站内信口径打架
  const priceText = r.paid
    ? `已用现金 ¥${((r.cashFen || 0) / 100).toFixed(2)} 直购`
    : `共 ${r.price || 0} 盏灯火`;
  const map = {
    start: {
      title: `${name}已上线`,
      text: `${work}已经在「${name}」展示了，最多挂 ${days} 天，本轮 ${packs || '按次计费'}，${priceText}。`
        + '投放期间在「推荐」里能看到实时曝光 / 点击，随时可以撤下，没用完的按原价退回。'
    },
    queue: {
      title: `${name}已排队`,
      text: `${work}排在「${name}」第 ${(extra && extra.pos) || 1} 位：这个位置一次只挂一条，前面那单结束后自动接上。`
        + '排队期间不消耗曝光、也不占投放天数，随时可以撤单全额退回。'
    },
    resume: {
      title: `${name}开始投放了`,
      text: `${work}排队结束，已经在「${name}」上线，最多挂 ${days} 天。`
    },
    done: {
      title: `${name}的曝光投完了`,
      text: `${work}这轮 ${packs || '曝光'}已经用完，推荐已自动下线。想继续曝光可以在「推荐」里再开一单，`
        + '也能换个位置试试。'
    }
  };
  const m = map[phase];
  if (!m) return null;
  return addNotice(r.userId, {
    kind: 'ad',
    key: `ad-${phase}-${r.id}`,
    title: m.title,
    text: m.text,
    workId: r.workId
  });
}

// 订单收尾：只处理还在进行中的，避免重复结账
function finishRedemption(redemptionId, status) {
  const r = redemptions.find(x => x.id === redemptionId);
  if (!r || r.status !== 'active') return null;
  // 到期没投完：和「撤下」同一口径，剩余额度按原价退回，不再一刀切按「已用满」记
  if (status === 'expired') { refundRedemption(r, 'expired'); promoteQueued(r.slot); return r; }
  const ad = ads.find(a => a.id === r.adId);
  if (status === 'used_up' && !r.walletBilled) {
    r.used = Math.max(0, (r.views || 0) - ((ad && ad.budget) || 0));
    r.clickUsed = Math.max(0, (r.clicks || 0) - ((ad && ad.clickLeft) || 0));
  }
  r.status = status;
  r.endedAt = Date.now();
  saveRedemptions();
  promoteQueued(r.slot);   // 独占位空出来了，队头立刻接上
  // 投完（额度耗尽）主动说一声：用户不在场，等他回来看余额只会觉得灯火莫名少了一截
  if (status === 'used_up') noticeAdPhase(r, 'done');
  return r;
}

// 主动撤下 / 后台下架：没用完的展示次数和点击额度都按原价折算退分，已用掉的不退
function refundRedemption(r, status) {
  // 站长代投（comp）没扣过灯火：撤下 / 到期都没有可退的部分，也不发退款站内信
  // 现金直购单（paid）同理：钱付的是微信虚拟支付，不是灯火——撤下/到期一律不返灯火，
  // 现金退款走 MP 后台「虚拟支付 → 退款管理」人工处理（个人主体没有自动退款回调链路）
  // 买断位（梦友推荐·点亮一天）：买的是 24 小时时段，到期或撤下都不退灯火（口径同 comp/paid）。
  // 这位非独占、不排队（maxQueued:0），下单即亮，不存在「没开始就撤下」的场景，所以没有例外分支。
  if (r.comp || r.paid || r.walletBilled || isLegacyFlatRedemption(r) || isFlatSlot(r.slot)) {
    const wasWallet = !!r.walletBilled;
    r.status = status;
    r.endedAt = Date.now();
    r.refunded = 0;
    saveRedemptions();
    // 梦友推荐按次扣：到 24h 自动下线时要告知已扣多少（钱是逐次扣的，不退不欠）
    if (wasWallet && status === 'expired') {
      const w = works.find(x => x.id === r.workId) || {};
      addNotice(r.userId, {
        kind: 'ad',
        key: 'ad-wallend-' + r.id,
        title: '梦友推荐 24 小时已到，自动下线',
        text: `「${w.title || '你的作品'}」本轮在「梦友推荐」已展示满 24 小时并自动下线。期间按曝光扣费共 ${r.spent || 0} 盏（${r.used || 0} 次曝光，每次 ${redeemUnitOf(r, r.slot)} 盏），已扣的不退。想继续展示可以重新投一次。`,
        workId: r.workId
      });
    }
    return 0;
  }
  const ad = ads.find(a => a.id === r.adId);
  // 用下单时锁住的单价折算，避免中途调价把老订单的退款算歪
  const now = redeemCfg(r.slot);
  const cfg = {
    showViews: r.showViews || now.showViews,
    // 定点投放：下单时锁住的「基础单价 + 每曝光加价」，剩余额度按这个合计单价退回
    showPoints: (typeof r.showPoints === 'number' ? r.showPoints : now.showPoints) + (Number(r.geoSurcharge) || 0),
    clickPoints: typeof r.clickPoints === 'number' ? r.clickPoints : now.clickPoints
  };
  // 排队中还没开投：一次都没曝光过，全额退，不按档位折算
  const neverStarted = r.status === 'queued' || !r.startsAt;
  const used = neverStarted ? 0 : Math.max(0, (r.views || 0) - ((ad && ad.budget) || 0));
  const left = Math.max(0, (r.views || 0) - used);
  const leftClicks = neverStarted ? (r.clicks || 0) : Math.max(0, ad ? (ad.clickLeft || 0) : (r.clicks || 0));
  // 单价锁在下单时（老订单可能是 0.2 / 0.5 盏/次，新订单一律整数盏/次）。
  // 新订单：剩余次数 × 整数单价 = 整数盏，退多少一分不差；
  // 老订单：0.2 / 0.5 盏/次会算出小数，Math.round 兜底取整，消耗 = 实付 - 退款 也仍是整数，
  // 用户看到的「花了多少 / 退多少」永远对得上账。总额不超过实付。
  let back = Math.round(left / cfg.showViews * cfg.showPoints) + leftClicks * cfg.clickPoints;
  back = Math.min(back, r.price || 0);
  r.used = used;
  r.clickUsed = Math.max(0, (r.clicks || 0) - leftClicks);
  r.status = status;
  r.endedAt = Date.now();
  r.refunded = back;
  saveRedemptions();
  if (back > 0) {
    addPoints(r.userId, back, 'refund', r.workId);
    // 到期是「用户不在场」时发生的退款，必须推一条站内信说清退了什么、退了多少
    if (status === 'expired') {
      const w = works.find(x => x.id === r.workId) || {};
      const points = shareStatsOf(r.userId).points;
      addNotice(r.userId, {
        kind: 'points',
        title: `推广到期，退回 ${back} 盏灯火`,
        text: `「${w.title || '你的作品'}」的推荐到了 ${redemptionDaysOf(r)} 天上限，已自动下线。这次推荐共花费 ${r.price || 0} 盏，其中 ${(r.price || 0) - back} 盏对应已曝光 / 已点击的部分，剩下 ${back} 盏已按原价退回，当前余额 ${points} 盏。`,
        points, delta: back
      });
    }
  }
  return back;
}

// ---------- 排队扶正 ----------
function slotActiveRedemption(slot) {
  return redemptions.find(r => r.slot === slot && r.status === 'active') || null;
}
function slotQueue(slot) {
  return redemptions.filter(r => r.slot === slot && r.status === 'queued')
    .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
}
// 2026-12-24 站长：梦友推荐 5 席被站长代投（注册返佣等运营单）占满时，作者来投直接让位，
// 不再让买家排在代投单后面等它到期。只撤 comp 单（无付款、无退款、无通知），到期最早的先撤；
// 买家自己的在投单一律不动。返回本次腾出的席位数。
// 2026-12-29 修：仅由「作者付费单」触发（下单路径或 promoteQueued 队头非 comp），
// 站长自己点亮（comp）排队时不得触发让位，否则前台提示「排队第 1 位」却几秒就顶掉在投的代投单。
function releaseCompSeatsForBuyers(slot) {
  const cfg = redeemCfg(slot);
  if (!cfg || !(cfg.capacity > 1)) return 0;
  const activeAll = redemptions.filter(r => r.slot === slot && r.status === 'active');
  if (activeAll.length < cfg.capacity) return 0;
  const comps = activeAll.filter(r => r.comp === true)
    .sort((a, b) => (a.endsAt || 0) - (b.endsAt || 0));
  const need = activeAll.length - cfg.capacity + 1;   // 腾够 1 席给买家
  let freed = 0;
  for (const r of comps) {
    if (freed >= need) break;
    const ad = ads.find(a => a.id === r.adId);
    if (ad) { ad.active = false; ad.queued = false; ad.endsAt = 0; }
    r.status = 'cancelled';
    r.endedAt = Date.now();
    r.refunded = 0;
    r.skipReason = 'comp-yield-to-buyer';   // 让位给作者单：后台列表能看出不是人工撤的
    freed++;
  }
  if (freed) { saveAds(); saveRedemptions(); }
  return freed;
}
// 独占位（exclusive）：库存 1，同时只允许一单在投，后来的人在队列里等，
// 前一单投完 / 撤下 / 到期后自动接上队头。
// 非独占位：位置上不设库存（2026-11-11 首页格从独占放开为 3 条同投后 exclusive:false），
// 新单下单即上线、不会进队列。但老规则时代排过队的遗留单还在队列里——
// 放开容量后 exclusive 已是 false，若不在这里兜一把，这些单子永远等不到扶正路径（11-12 修复）。
// 排队期间灯火已经扣了但一分不消耗，随时可以撤单全额退回。
function activateRedemption(r) {
  const now = Date.now();
  r.status = 'active';
  r.startsAt = now;
  // 期限从这一刻算（排队等待不占天数），天数用下单时选的那个，别用当前位置的现值。
  // 现金买曝光（noExpire）不设期限：用到次数耗尽为止，扶正排队时也不能给它补一个到期时间。
  r.endsAt = r.noExpire ? 0 : now + redemptionDaysOf(r) * 86400e3;
  const ad = ads.find(a => a.id === r.adId);
  if (ad) {
    ad.active = true;
    ad.queued = false;
    ad.endsAt = r.endsAt;
    scheduleAdSave();
  }
  noticeAdPhase(r, 'resume');   // 排队的人不知道队头什么时候走，扶正这一刻必须说一声
}
function promoteQueued(slot) {
  const cfg = redeemCfg(slot);
  // 多席同显位（梦友推荐：capacity=5）：补满到 capacity 席；队头余额不足就通知并跳过，
  // 不让他占着空位干等，继续看下一位。每次扶正后的 24h 从扶正那一刻算。
  if (cfg.capacity && cfg.capacity > 1) {
    let first = null;
    for (let guard = 0; guard < 50; guard++) {
      const q = slotQueue(slot);
      if (!q.length) break;
      const next = q[0];
      let activeCount = redemptions.filter(r => r.slot === slot && r.status === 'active').length;
      if (activeCount >= cfg.capacity) {
        // 2026-12-24 站长：有作者在排队、席位却被站长代投占着 → 代投先让位，队头直接扶正。
        // 2026-12-29 修：只有队头是作者付费单（非 comp）才让位；站长自己点亮（comp）排队时
        // 照等空位，不能把已在投的代投单顶掉，否则「排队第 1 位」几秒后就被自己顶掉。
        if (next.comp === true) break;
        if (!releaseCompSeatsForBuyers(slot)) break;
        activeCount = redemptions.filter(r => r.slot === slot && r.status === 'active').length;
        if (activeCount >= cfg.capacity) break;
      }
      if (next.walletBilled && !next.comp) {
        const unit = redeemUnitOf(next, slot);
        if (shareStatsOf(next.userId).points < unit) {
          next.status = 'cancelled';
          next.endedAt = Date.now();
          next.refunded = 0;
          next.skipReason = 'insufficient_points';
          saveRedemptions();
          addNotice(next.userId, {
            kind: 'points',
            key: 'ad-wallet-skip-' + next.id,
            title: '梦友推荐：轮到你了，但余额不足已跳过',
            text: `轮到你的作品上「梦友推荐」时，账户灯火不足 ${unit} 盏，这次排队已自动结束（排队期间没有扣费）。补够灯火后可以重新投一次。`,
            workId: next.workId
          });
          continue;
        }
      }
      activateRedemption(next);
      saveRedemptions();
      if (!first) first = next;
    }
    return first;
  }
  if (cfg.exclusive) {
    if (slotActiveRedemption(slot)) return null;
    const next = slotQueue(slot)[0];
    if (!next) return null;
    activateRedemption(next);
    saveRedemptions();
    return next;
  }
  // 非独占位：位置不设库存，队列里只会有老规则时代的遗留单，全部当场扶正
  const legacy = slotQueue(slot);
  if (!legacy.length) return null;
  legacy.forEach(activateRedemption);
  saveRedemptions();
  return legacy[0];
}
function promoteAllQueues() {
  let n = 0;
  REDEEM_SLOTS.forEach(s => { if (promoteQueued(s.key)) n++; });
  return n;
}

// 兜底巡检：到期或额度耗尽的兑换广告统一下线。启动时跑一次，之后每分钟一次。
function expireRedemptions() {
  const now = Date.now();
  let changed = false;
  redemptions.forEach(r => {
    if (r.status !== 'active') return;
    // 梦友推荐按次扣：每分钟看一眼余额，不足 unit 就下线并扶正队头（哪怕还没到 24h）
    if (r.walletBilled && !r.comp && r.slot === 'spotlight') {
      const unit = redeemUnitOf(r, r.slot);
      if (shareStatsOf(r.userId).points < unit) {
        const ad0 = ads.find(a => a.id === r.adId);
        if (ad0 && ad0.active !== false) { ad0.active = false; scheduleAdSave(); }
        finishRedemption(r.id, 'used_up');
        changed = true;
        return;
      }
    }
    if (!r.endsAt || r.endsAt > now) return;
    const ad = ads.find(a => a.id === r.adId);
    if (ad && ad.active !== false) { ad.active = false; scheduleAdSave(); }
    // 到期没投完：剩余额度按原价退回（和「撤下」同口径），用户不在场时发生的退款要发站内信
    finishRedemption(r.id, 'expired');
    changed = true;
  });
  ads.forEach(a => {
    if (a.source !== 'redeem' || a.active === false) return;
    // 站长代投（comp）没有额度概念（budget/clickLeft 恒 0），到期由上面订单那条线按 endsAt 收尾，
    // 这里若照额度口径判断会把刚挂上的代投单立刻当成「投完」下线
    if (a.comp) return;
    const r = redemptions.find(x => x.id === a.redemptionId);
    // 梦友推荐按次扣 / 老买断单：存活看余额和 endsAt，不走展示额度这条线（上面已处理）
    if (r && (r.walletBilled || r.legacyFlat)) return;
    const showBased = !r || (r.views || 0) > 0;   // 兼容老数据：找不到订单按展示包算
    const exhausted = showBased ? (a.budget || 0) <= 0 : (a.clickLeft || 0) <= 0;
    if (exhausted || (a.endsAt && a.endsAt <= now)) {
      a.active = false;
      scheduleAdSave();
      finishRedemption(a.redemptionId, exhausted ? 'used_up' : 'expired');
    }
  });
  if (changed) saveRedemptions();
  promoteAllQueues();   // 独点位的空位能扶正就扶正，别让排队的人白等
}

// 我的投放列表：剩余曝光、已展示、点击都实时算
function myRedemptionList(user) {
  return redemptions.filter(r => r.userId === user.id)
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    .map(r => {
      const ad = ads.find(a => a.id === r.adId);
      const st = ad ? adStatsOf(ad.id) : { pv: 0, uv: 0 };
      const slot = AD_SLOTS.find(s => s.key === r.slot) || {};
      const cfg = redeemCfg(r.slot);
      const w = works.find(x => x.id === r.workId) || {};
      const wallet = r.walletBilled === true;
      const used = wallet ? (r.used || 0) : (r.status === 'active'
        ? Math.max(0, (r.views || 0) - ((ad && ad.budget) || 0))
        : (r.used || 0));
      const clicks = r.clicks || 0;
      const clickLeft = ad ? Math.max(0, ad.clickLeft || 0) : Math.max(0, clicks - (r.clickUsed || 0));
      // 排队中的排第几位：只数同位置的队列，用户据此判断还要等多久
      const queuePos = r.status === 'queued'
        ? slotQueue(r.slot).findIndex(x => x.id === r.id) + 1 : 0;
      return {
        id: r.id, workId: r.workId, workTitle: w.title || '（作品已下线）',
        slot: r.slot, slotName: slot.name || r.slot, exclusive: !!cfg.exclusive,
        extLink: r.extLink === true, link: r.extLink === true ? (r.link || '') : '',
        // 暴露下单时锁住的单价（老数据没有才落到现价）：前端「撤下可退」预估必须和实际退款同一口径
        // 定点投放（2026-12-22）：showPoints 给「基础 + 每曝光加价」的实付单价，另带 geoSurcharge 与 geo 标签
        showViews: r.showViews || cfg.showViews,
        showPoints: (typeof r.showPoints === 'number' ? r.showPoints : cfg.showPoints) + (Number(r.geoSurcharge) || 0),
        geoSurcharge: Number(r.geoSurcharge) || 0,
        geo: r.geo || null,
        clickPoints: typeof r.clickPoints === 'number' ? r.clickPoints : cfg.clickPoints,
        views: wallet ? 0 : (r.views || 0), used, left: wallet ? 0 : Math.max(0, (r.views || 0) - used),
        clicks, clickLeft, clickUsed: Math.max(0, clicks - clickLeft),
        showPrice: r.showPrice || 0, clickPrice: r.clickPrice || 0,
        price: wallet ? (r.spent || 0) : (r.price || 0), status: r.status, refunded: r.refunded || 0,
        walletBilled: wallet, walletUnit: wallet ? redeemUnitOf(r, r.slot) : 0, spent: wallet ? (r.spent || 0) : 0,
        createdAt: r.createdAt, startsAt: r.startsAt || 0, endsAt: r.endsAt || 0,
        // 这单的投放期限（天）：前端「我的投放」据此把「投 N 天 · 最迟 X 下线」写清楚
        days: redemptionDaysOf(r),
        daysPicked: r.daysPicked === true,   // 只有作者自选过天数的单子才显示，老单不显示
        comp: r.comp === true,               // 站长代投单：作者端标「站长代投」，没有灯火往来
        paid: r.paid === true,               // 现金直购单（虚拟支付）：撤下/到期不退灯火，现金退款走 MP 后台
        cashFen: r.cashFen || 0,             // 现金单实付金额（分），前端显示「¥x.xx」用
        queuePos, pv: st.pv || 0, uv: st.uv || 0,
        // 真被点开的次数 / 人数（2026-11-16 加）：曝光包没买点击额度也会被点，
        // 而作者最想知道的就是「有没有人真的点进去」。次数取 a.clicks —— 与后台「累计点击」
        // （overview 里的 clicksAll）同一本账，作者自点不计、同访客 60 秒去重；
        // 人数取 ad-stats 的点击 UV，11-04 起才记，更早的老单可能只有次数没有人数。
        clicksReal: ad ? (ad.clicks || 0) : 0,
        clickPeople: st.clickUv || 0,
        // 被访客主动关掉的人数 / 次数（2026-11-16 加）：与后台「关闭 N 人 / N 次」同一本账，
        // 给作者端「我的投放」当软参考——关掉的多半是同一批人最近看得太频繁看腻了，
        // 前端据此提示，不影响投放。11-04 起才记录，更早的老单这里是 0、前端不显示。
        closePv: st.closePv || 0,
        closeUv: st.closeUv || 0
      };
    });
}

// 各推荐位近 90 天的实测点击率，给前端「怎么选」建议条当参照。
// 2026-11-14 起对外展示统一走「人次 PV」口径（跟后台同本账），所以这里的 ctr 也用 pv 当分母，
// 同时把 bill/pv 的换算比例（scale）一起下发——「怎么选」的打平点原本是按计费曝光推出来的
// （1 灯火买 1 次扣费曝光、30 灯火买 1 次点击 → 3.3%），换成人次尺子必须乘同一个 scale，
// 否则两个数不同尺子，作出的「曝光包 / 点击包」建议就是错的。乘完之后比值不变，四个分支的判断不变。
// 点击明细 2026-11-04 起才有，更早只剩累计数。
// 广告位归槽用 redemptions 的 adId→slot 映射（投放单锁在哪个位就记在哪个位的账上）。
function redeemSlotRealCtr() {
  const adSlot = {};
  redemptions.forEach(r => { if (r && r.adId) adSlot[r.adId] = r.slot; });
  const acc = {};
  const all = { bill: 0, pv: 0, clk: 0 };   // 全站合计：某个位没数据时拿它当换算比例的兜底
  Object.keys(adStats).forEach(d => {
    const day = adStats[d] || {};
    Object.keys(day).forEach(adId => {
      const slot = adSlot[adId];
      if (!slot) return;
      const st = day[adId] || {};
      const a = acc[slot] || (acc[slot] = { bill: 0, pv: 0, clk: 0 });
      const bill = Object.keys(st.uv || {}).length, pv = st.pv || 0, clk = st.clk ? (st.clk.pv || 0) : 0;
      a.bill += bill; a.pv += pv; a.clk += clk;
      all.bill += bill; all.pv += pv; all.clk += clk;
    });
  });
  const allScale = all.pv ? all.bill / all.pv : 0;   // bill/pv：人次尺子换到计费尺子要乘的数
  const out = { __allScale: allScale };
  Object.keys(acc).forEach(k => {
    const a = acc[k];
    out[k] = {
      ctr: a.pv ? Math.round(a.clk / a.pv * 1000) / 10 : 0,       // 人次口径（对外展示用这个）
      ctrBill: a.bill ? Math.round(a.clk / a.bill * 1000) / 10 : 0, // 计费口径，仅供内部对账
      bill: a.bill, pv: a.pv,
      scale: a.pv ? a.bill / a.pv : allScale
    };
  });
  return out;
}

function redeemSlotView(user) {
  const realCtrMap = redeemSlotRealCtr();
  // 近 7 天曝光 / 点击按位汇总（2026-12-14）：一次扫 redemptions + adStats 给所有位算好，
  // 口径与后台「各推广位数据」同一把尺子（slotD7Stats）。前台选位卡片直接读 s.d7pv / s.d7clk，
  // 用户买之前就能看到这一位近 7 天跑了多少曝光和点击。
  const todayKey = dateKey();
  const d7BySlot = {};
  REDEEM_SLOTS.forEach(cfg => {
    const adIds = new Set(redemptions.filter(r => r && r.slot === cfg.key && r.adId).map(r => r.adId));
    d7BySlot[cfg.key] = slotD7Stats(cfg.key, adIds, todayKey);
  });
  // legacy 位（旧 rank / 拆分前的小程序合并槽）不进购买选项：只剩老单渲染/退款/后台管理口径
  // offSale 位（rank-top 已改留给商业广告，不开放个人自投）同样不列出来：
  // 服务端定义/老单照旧认——只在「给前端的可选列表」这一层过滤。
  // 过 effectiveRedeemCfg：后台改过的价格要同时反映在「选位置」面板和下单扣费里，两处不能打架
  return REDEEM_SLOTS.filter(c => !c.legacy && !c.offSale).map(raw => {
    const c = effectiveRedeemCfg(raw);
    const adSlot = AD_SLOTS.find(s => s.key === c.key) || {};
    const active = slotActiveRedemption(c.key);
    const activeAd = active ? ads.find(a => a.id === active.adId) : null;
    const activeWork = active ? works.find(w => w.id === active.workId) : null;
    // 共享位（详情页/榜单顶部）可以多家同时投：给前端「在投条数 + 去重人数」，
    // 买之前心里有数。同一作者可能在不同作品上各投一单，人数按 userId 去重。
    // 2026-12-02 修：原来按 r.slot === c.key 精确匹配，12-01 拆分出的 rank-side/bar-side/cr-side
    // 三个面把老 rank 合并单漏算了——那些单按 adMatchesSlot 明明在四个面照常展示，
    // 投放页胶囊却显示「虚位以待」，既低估竞争热度也跟实际展示不一致。
    // 改成跟展示端同一把尺子 adMatchesSlot：精确 key 命中、老 rank 通配面、随机位本次落点都算。
    // random-web 单在 redemptions 上没有 randomLanding，只有它自己的位会因首条精确匹配命中，
    // 不会被误算进那四个定点面（那四面的随机流量由下面的 randomUsers 单独标）。
    const activeMine = redemptions.filter(r => adMatchesSlot(r, c.key) && r.status === 'active');
    // 2026-12-28 站长：梦友推荐·点亮一天首页右栏默认补 1 条返佣推荐作品（展示总数 = 在投点亮数 + 1，
    // 满 5 席不再补；口径见 app-src/03-cards-ads.js SPOTLIGHT_FILL_SLOTS / mountSpotlight）。
    // 投放页「N 人在投」把这条默认补位一起算上，和访客实际看到几条对齐（例：2 个在投 + 默认 1 条 = 3）。
    const spotFill = c.key === 'spotlight' && activeMine.length < (c.capacity || 5) ? 1 : 0;
    const activeCount = activeMine.length + spotFill;
    // 2026-12-25 站长：无主 / 匿名作品（userId 为空）的站长代投单也得算进「N 人在投 / N 人随机中」。
    // 以前 filter(Boolean) 把空 userId 直接丢掉：合集·右栏 16:24 明明挂着站长代投的「画地为牢」，
    // 投放页胶囊却显示「虚位以待 · 4 人随机中」（activeCount=1 但 activeUsers=0）。
    // 有账号的仍按 userId 去重（一位作者投多件只算 1 人）；没有账号的每条单各算 1 位（用 adId 做匿名键）。
    const actorKey = r => r.userId || ('anon:' + (r.adId || r.id || ''));
    const activeUsers = new Set(activeMine.map(actorKey)).size + spotFill;
    // 随机位（2026-12-02）：统计有多少人的随机单可能落在本面，给这五个面的胶囊标「N 人随机中」。
    // 每次展示只落一个面，但这五个人都可能落到本面，作为潜在竞争者标出来是对的。
    // 只对随机位覆盖的五个面算，别的面恒 0——不是每个位都看得到随机流量。
    const randomUsers = RANDOM_WEB_SURFACES.includes(c.key)
      ? new Set(redemptions.filter(r => r.slot === 'random-web' && r.status === 'active').map(actorKey)).size
      : 0;
    return {
      key: c.key, name: adSlot.name || c.key, where: c.where || adSlot.where || '',
      note: c.note || '', activeCount, activeUsers, randomUsers,
      showViews: c.showViews, showPoints: c.showPoints, clickPoints: c.clickPoints,
      extClickPoints: c.extClickPoints || c.clickPoints * 2,
      showPacks: c.showPacks, clickPacks: c.clickPacks,
      // 梦友推荐（2026-12-21）：按曝光从余额扣，不再有买断位；老字段保留 false/0 防旧前端误判
      flat: !!c.flat, flatPrice: c.flat ? Math.max(1, Math.round(c.flatPrice || 0)) : 0,
      walletBilled: !!c.walletBilled,
      walletUnit: c.walletBilled ? Math.max(1, Math.round(c.showPoints || 3)) : 0,
      capacity: c.capacity || 0,
      queueMax: c.maxQueued || 0,
      // 2026-12-09：包段位（页脚徽章 / 站头横幅）档位绑天数——packDays 与 showPacks 一一对应。
      packDays: Array.isArray(c.packDays) ? c.packDays : [],
      // 多档原价：与 showPacks 对应；老单档位只有原价一个值时兼容成单元素数组。
      originalPacks: Array.isArray(c.originalPacks) ? c.originalPacks : (c.originalPack ? [c.originalPack] : []),
      // 近 7 天曝光 / 点击（2026-12-14）：选位卡片上直接展示，跟后台「各推广位数据」同一口径。
      // 两个包段位走专属账日均（slotD7DailyAvg），avg=true 让前端把标签写成「日均」。
      d7pv: (d7BySlot[c.key] || {}).d7pv || 0,
      d7clk: (d7BySlot[c.key] || {}).d7clk || 0,
      d7avg: !!(d7BySlot[c.key] || {}).avg,
      // 近 90 天实测点击率 + 样本量：前端「怎么选」拿它跟打平点对照；样本太小（bill<200，计费口径）
      // 前端不引用，宁可少给一个参考数，也不用小样本误导人。
      // ctr 是人次口径（跟榜、跟后台一个尺子）；ctrScale = 该位 bill/pv，前端换算打平点用。
      realCtr: (realCtrMap[c.key] || {}).ctr || 0,
      realBill: (realCtrMap[c.key] || {}).bill || 0,
      realPv: (realCtrMap[c.key] || {}).pv || 0,
      ctrScale: (realCtrMap[c.key] || {}).scale || realCtrMap.__allScale || 0,
      // 自定义数量的上限：前端预设档只是快捷键，1..showMax / 1..clickMax 之间任意整数都能下单
      showMax: c.showMax || Math.max(0, ...c.showPacks),
      clickMax: c.clickMax || Math.max(0, ...c.clickPacks),
      // 位置属于哪个端：mini = 微信小程序里的位（手机真机），web = 网页端的位。
      // 推荐面板据此按作品形态给「优先投哪一端」的建议——只是建议，两端都能投，不做任何拦截。
      platform: adSlot.platform === 'mini' ? 'mini' : 'web',
      exclusive: !!c.exclusive, maxActive: c.maxActive,
      // 小程序位还在审核期：面板里照样列出来（价格、位置、预览都能看），但底部按钮点了只提示，不下单
      onSale: c.onSale !== false,
      internalOnly: !!c.internalOnly,
      // 刚发布提醒的新鲜口径（小时）：>0 的位置，作品还没满这个年龄时前端要先劝一句
      freshHours: c.freshHours || 0,
      // 投放期限：2026-12-02 站长定所有位都能选、默认 14 天；12-03 页脚徽章位改成固定 30 天档。
      // 2026-12-09：档位绑天数的位（packDays）也不渲染选择器——天数跟着选的档位走。
      // fixedDays / packDays 的位前端都不渲染选择器，服务端下单也只认锁定天数。
      daysPick: (c.fixedDays || (Array.isArray(c.packDays) && c.packDays.length)) ? false : true,
      defaultDays: c.defaultDays || REDEEM_MAX_DAYS,
      maxDays: c.maxDays || REDEEM_MAX_DAYS,
      fixedPack: !!c.fixedPack,
      fixedDays: !!c.fixedDays,
      viewOnly: !!c.viewOnly,
      // 折扣展示（2026-12-03）：原价记在配置里，现价过后台覆盖后可能变；
      // 服务端算一次标签下发，前端只管贴，避免两处公式打架。现价 >= 原价就不打折。
      originalPack: c.originalPack || 0,
      discountLabel: (() => {
        const now = (c.showPacks || [])[0] || 0, orig = c.originalPack || 0;
        return orig > now && now > 0 ? `${Math.round(now / orig * 100) / 10}折` : '';
      })(),
      // 2026-12-09：折扣角标的前缀标签（「限时」）。只负责拼接文案，不参与计价；
      // 前端 packDiscountOf / 招商页 fbNow 都读它，别在页面里写死「6 折」。
      saleTag: c.saleTag || '',
      // 展示方式：onePerView = 一次只显示一条、浏览期间不切换，每次进页面随机挑一条（两个「首页第一格」）；
      // 没标的就是「多条随机轮展」。前端据此把提示语分开写。
      onePerView: !!c.onePerView,
      // 形态准入（2026-12-21）：极简版·随便看看第一格只收 iOS / Android 作品。投放面板据此
      // 按作品形态过滤可选位（这件作品没有对应形态就不列这个位），与下单校验同源、不各写一份。
      allowedTypes: Array.isArray(c.allowedTypes) ? c.allowedTypes : [],
      deviceTargeted: !!c.deviceTargeted,
      pendingNote: c.onSale === false ? (c.pendingNote || '这个位置还没开放购买') : '',
      pendingLabel: c.onSale === false ? (c.pendingLabel || '内测中') : '',
      // 独占位的实时占用情况：谁在投、什么时候空出来、队里有几个人
      // 多席同显位（梦友推荐 5 席）：满员才算 occupied；空位时间取最早到期的那一席
      // 2026-12-24 站长：站长代投（comp）占的席，作者下单会让位，不算真满——只有作者单占满才排
      occupied: c.capacity > 1
        ? (activeMine.filter(r => r.comp !== true).length >= c.capacity)
        : !!active,
      occupiedBy: activeWork ? activeWork.title : '',
      occupiedMine: !!(active && user && active.userId === user.id),
      freeAt: c.capacity > 1
        ? (activeMine.reduce((t, r) => (r.endsAt && (!t || r.endsAt < t) ? r.endsAt : t), 0) || 0)
        : (active ? (active.endsAt || 0) : 0),
      queueLen: slotQueue(c.key).length,
      // 该位置当前在投的条数（独占位恒为 0/1，与 occupied 一致；共享位可能 >1）
      activeCount
    };
  });
}

function redeemPayload(user) {
  const slots = redeemSlotView(user);
  const detail = redeemCfg('detail');
  return {
    // 兼容老前端：顶层这三个仍是详情页的单价，新前端按 slots[] 里各自的单价算
    showViews: detail.showViews,
    showPoints: detail.showPoints,
    clickPoints: detail.clickPoints,
    showPacks: detail.showPacks,
    clickPacks: detail.clickPacks,
    maxActive: Math.max(...REDEEM_SLOTS.map(s => s.maxActive)),
    maxDays: REDEEM_MAX_DAYS,
    // 推荐位同屏条数（后台可配）：/promote 面板的「2. 选位置」说明文字跟着它现算
    display: readAdDisplay(),
    dayCapViews: REDEEM_DAY_CAP_VIEWS,
    dayCapClicks: REDEEM_DAY_CAP_CLICKS,
    ipCapViews: REDEEM_IP_CAP_VIEWS,
    ipCapClicks: REDEEM_IP_CAP_CLICKS,
    slots,
    // 定点投放（2026-12-22）：可选地区 + 近 30 天访客数 + 每次曝光加价（1 盏）。前端只做展示与选择，
    // 校验与加价以 createRedeemCore 为准，两边不各自算一套价。
    geo: geoAudiencePayload(),
    points: user ? shareStatsOf(user.id).points : 0,
    // 能投的只有自己名下、已过审的作品
    works: user ? works.filter(w => w.userId === user.id && !w.deleted && isVisible(w))
      .map(w => ({ id: w.id, title: w.title, thumb: w.thumb || w.image || '', category: w.category || '', site: workSiteOf(w),
        // 作品形态：推荐面板按它给「优先投网页端还是小程序端」的建议（Android / 小程序 → 手机用户，
        // Web / 桌面 → 电脑用户）。老数据没有 types 时退回单个 type，都没有就不给建议。
        types: Array.isArray(w.types) && w.types.length ? w.types : (w.type ? [w.type] : []),
        // 发布时刻：前端据此算「刚发布多久」，用来决定要不要提醒「它本来就在首页第一屏」
        createdAt: w.createdAt || '',
        // 带形态标签的外链候选：作品填了多个地址（产品主页 / iOS / Android…）时，前端列成可点选的候选
        links: workLinkEntriesOf(w) })) : [],
    mine: user ? myRedemptionList(user) : []
  };
}

app.get('/api/redeem/options', (req, res) => {
  res.set('Cache-Control', 'no-cache');
  promoteAllQueues();   // 打开面板时顺手扶正队头：上一位到期了但没人触发也能接上
  res.json(redeemPayload(currentUser(req)));
});

// 投放效果榜：近 30 天里用灯火投放（source==='redeem'）的作品，按曝光 / 点击 / 点击率各排前 7，
// 挂在 /promote 页给所有人看——谁投了、效果如何摆在明面上，激励更多作者也去推广。
// 口径（2026-11-14 定：对外展示走「人次 PV」，扣费与门槛走「计费曝光」）：
// - 只统计指向站内作品且当前仍公开可见的单（作品下线时榜位点了会 404，没有激励意义）；
//   老订单只要近 7 天还在产生曝光/点击就计入（ad-stats 本身按天记，过期订单自然归零）。
// - 外链单（extLink）不算：榜单比的是「推自己的作品」。
// - 对外露出的「曝光 / 点击率」用 st.pv（人次）当分子分母：跟后台「投放单」页同一个数，
//   站长两边对账不会再看到 2,814 vs 5,308 这种两个值。代价是它含同人当天重复 + 防刷超额后的
//   免费展示，比实际扣掉的额度大 1.5~2.8 倍，所以文案里不能再说「花出去的每一盏都算在这里」。
// - bill（计费曝光 Σ|uv_d|）照样算：它才是「作者花掉多少额度」的口径，样本门槛与「怎么选」的
//   打平点换算都用它；ctrBill 是同一比值的计费版，别跟对外展示的 ctr 混用。
// - 点击用 st.clk.pv（点击计费按访客 60 秒去重，与扣费次数基本同一口径）。
// - 点击率榜样本门槛仍按 bill ≥ promoBoardMinBill（真扣过 30 次额度才够格），
//   否则「1 曝光 1 点击 = 100%」会直接霸榜，榜就废了。
// - 人数（people）= uv key 跨天并集，只做展示：告诉作者这一单实际触达多少个不同的人。
// 2026-12-24 站长：投放效果榜（/promote 页首 + 弹窗）补「最近 30 日本站 PV / UV」——
// 投放曝光只是一个池子，旁边给个全站访问量当分母，作者才知道推荐位在整个站里占多大盘。
// 口径与 /api/site-stats（页脚「访问数据」的网页口径）同一本账：PV 扣单日上限与排除名单，
// UV 跨天按访客身份并集去重；不含小程序渠道（页脚也是网页 / 小程序分渠道报，两个身份空间没法合并去重）。
// 窗口跟榜单对齐：日期 ≥ dateKey(now - days×24h)，含当天；days 上限已被 promoBoardOf 限在 30。
// 小缓存 60s：每次 /promote 打开都要遍历 30 天 uv 键，没必要重复算。
let siteVisitWinCache = null;
function siteVisitWindowOf(days) {
  const day = dateKey();
  const now = Date.now();
  if (siteVisitWinCache && siteVisitWinCache.day === day && siteVisitWinCache.days === days
      && now - siteVisitWinCache.at < 60e3) return siteVisitWinCache.v;
  const fromDay = dateKey(new Date(now - days * 86400e3));
  const ex = visitExcludeSet();
  let pv = 0;
  const uv = new Set();
  Object.keys(visits.days || {}).forEach(d => {
    if (d < fromDay) return;
    const b = visits.days[d];
    if (!b) return;
    pv += (b.pv || 0) - uncountedPvOf(b, ex);
    Object.keys(b.uv || {}).forEach(k => { if (!ex.has(k)) uv.add(k); });
  });
  const v = { days, pv, uv: uv.size };
  siteVisitWinCache = { day, days, at: now, v };
  return v;
}

const PROMO_BOARD_MIN_BILL = 30;   // 点击率榜的样本门槛（计费曝光次数）
// 2026-12-01 站长：三张榜各从 5 名扩到 7 名——5 个名额对投稿作者的激励面太窄；
// 近 30 天账上曝光>0 有 64 件、点击>0 有 51 件、够 CTR 门槛有 50 件，扩到 7 名不掺水。
// 前端 app.js 的空榜标签兜底数必须跟着改，否则没数据时还写着「5」。
const PROMO_BOARD_TOP_N = 7;

function promoBoardOf(daysRaw) {
  // 默认 30 天（2026-11-13 从 7 天放宽）：7 天样本太小，点击率榜 30 次门槛经常凑不满，
  // 榜面长期只有两三行；明细保留 90 天，30 天窗口绰绰有余。上限仍 30，防大跨度聚合变慢。
  const days = Number(daysRaw) > 0 ? Math.min(30, Math.max(1, parseInt(daysRaw, 10))) : 30;
  const fromDay = dateKey(new Date(Date.now() - days * 86400e3));
  const byWork = {};
  redemptions.forEach(r => {
    if (!r || r.extLink) return;
    const wid = r.workId || '';
    if (!wid || byWork[wid] && byWork[wid].done) return;
    const w = works.find(x => x.id === wid);
    if (!w || !isPublished(w) || w.hidden) { if (byWork[wid]) byWork[wid].done = true; return; }
    const rec = byWork[wid] || (byWork[wid] = { done: false, bill: 0, pv: 0, clicks: 0, uv: new Set(), active: false });
    const ad = ads.find(a => a.id === r.adId);
    Object.keys(adStats).forEach(d => {
      if (d < fromDay) return;
      const st = adStats[d] && adStats[d][r.adId];
      if (!st) return;
      const uvKeys = Object.keys(st.uv || {});
      rec.bill += uvKeys.length;                        // 当天实际扣掉的曝光次数（后台排查消耗用）
      rec.pv += st.pv || 0;                             // 人次：同一访客当天看几次计几次，含超额后的免费展示
      uvKeys.forEach(k => rec.uv.add(k));
      rec.clicks += (st.clk && st.clk.pv) || 0;
    });
    if (r.status === 'active' && ad && redeemAdAlive(ad, Date.now())) rec.active = true;
  });
  const rows = Object.keys(byWork).map(wid => {
    const w = works.find(x => x.id === wid) || {};
    const u = users.find(x => x.id === w.userId) || {};
    const rec = byWork[wid];
    return {
      workId: wid, title: w.title || '', thumb: w.thumb || w.image || '',
      author: u.nickname || u.username || '',
      bill: rec.bill, pv: rec.pv, people: rec.uv.size, clicks: rec.clicks,
      // 对外展示的点击率用 pv 当分母（2026-11-14 改回人次口径，跟后台「投放单」页 3.3% 对上）；
      // ctrBill 是计费口径的同一个比值，留给「怎么选」和内部对账，别混用
      ctr: rec.pv ? Math.round(rec.clicks / rec.pv * 1000) / 10 : 0,
      ctrBill: rec.bill ? Math.round(rec.clicks / rec.bill * 1000) / 10 : 0,
      active: rec.active
    };
  });
  const topN = (key, filter) => rows.filter(filter)
    .sort((a, b) => b[key] - a[key] || b.bill - a.bill)
    .slice(0, PROMO_BOARD_TOP_N);
  // 点击率中位数：给「点击率前 7」榜配一个全体参照。榜面只显示最高的 7 件，作者容易
  // 误以为大家都是 10%+；中位数说的是「全部曝光满 minBill 次的作品里，排中间那位是多少」。
  // 分母人口 = 所有 bill ≥ minBill 的作品（含 0 点击的）——CTR 的分母够大就有意义，
  // 0 点击也是真实结果，剔掉会把中位数抬虚高。
  const ctrRows = rows.filter(x => x.bill >= PROMO_BOARD_MIN_BILL).map(x => x.ctr).sort((a, b) => a - b);
  const ctrMedian = ctrRows.length
    ? Math.round((ctrRows.length % 2
        ? ctrRows[(ctrRows.length - 1) / 2]
        : (ctrRows[ctrRows.length / 2 - 1] + ctrRows[ctrRows.length / 2]) / 2) * 10) / 10
    : null;
  // 对外总账（2026-11-14 第二版）：/promote 页头部的一条「数据最有说服力」的总效果——近 N 天推荐位
  // 实际带来了多少曝光 / 点击 / 点击率。曝光改回「人次（st.pv）」当展示口径：跟后台「投放单」页
  // 完全同一本账，站长对账时两边数字一样，不再出现前台 2,814 / 后台 5,308 这种「同一件事两个数」。
  // 与榜单口径的两处不同，都是有意为之：
  // - 含外链单：外链也是真金白银投出来的推荐位流量，总账要比榜单（只比「推自己作品」）更全；
  // - 含站长代投单（comp）：代投同样占推荐位、带来真实曝光，是对推荐位效果的一部分。
  // bill（计费曝光 Σ|uv_d|）仍然算出来并下发：它是「作者实际花掉多少额度」的口径，
  // 榜单的样本门槛、打平点换算都靠它，只是不再当对外展示的分子。
  const tot = { bill: 0, pv: 0, clicks: 0, uv: new Set() };
  redemptions.forEach(r => {
    if (!r || !r.adId) return;
    Object.keys(adStats).forEach(d => {
      if (d < fromDay) return;
      const st = adStats[d] && adStats[d][r.adId];
      if (!st) return;
      const uvKeys = Object.keys(st.uv || {});
      tot.bill += uvKeys.length;
      tot.pv += st.pv || 0;
      uvKeys.forEach(k => tot.uv.add(k));
      tot.clicks += (st.clk && st.clk.pv) || 0;
    });
  });
  return {
    days,
    minBill: PROMO_BOARD_MIN_BILL,
    shows: topN('pv', x => x.pv > 0),
    clicks: topN('clicks', x => x.clicks > 0),
    ctrs: topN('ctr', x => x.bill >= PROMO_BOARD_MIN_BILL && x.clicks > 0),
    ctrMedian,
    ctrMedianN: ctrRows.length,
    // 全站近 N 日访问（网页端口径）：榜头右侧「本站 PV / UV」的参照，见 siteVisitWindowOf
    siteVisits: siteVisitWindowOf(days),
    totals: {
      pv: tot.pv,                    // 对外展示的「次曝光」＝人次
      bill: tot.bill,                // 内部口径：真正扣掉额度的次数（≈ pv × 0.53）
      clicks: tot.clicks,
      ctr: tot.pv ? Math.round(tot.clicks / tot.pv * 1000) / 10 : 0,
      ctrBill: tot.bill ? Math.round(tot.clicks / tot.bill * 1000) / 10 : 0,
      people: tot.uv.size,           // 跨天并集：这段时间推荐位实际触达多少个不同的人
      orders: redemptions.length,    // 全历史累计（不是窗口内），给「多少人已经在投」当参照
      authors: new Set(redemptions.map(r => r.userId).filter(Boolean)).size
    },
    updatedAt: Date.now()
  };
}

// 公开接口：/promote 页未登录也拉（激励正是要给没投过的人看），只出聚合数字，不带敏感字段
app.get('/api/promo/board', (req, res) => {
  res.set('Cache-Control', 'no-cache');
  res.json(promoBoardOf(req.query.days));
});

// 兑换：按位置单价一次付清 → 生成一条广告（内容取自作品）→ 立即上线，或进独占位的队列
// 建单核心（2026-11-14 从本路由原样抽出）：灯火单与现金直购单（虚拟支付发货）共用
// 「校验 → 查空位 → 建广告 → 上线/排队」这一段，差别只在扣不扣灯火：
//   opts.paid = true → 现金单：不查余额、不扣灯火；r.paid / r.cashFen 落盘，退款口径见 refundRedemption。
// 入参 body：{ slot, views, clicks, workId, days, ackFresh, link }；
// 返回 { error, status, ...其他 }：error 存在时调用方按 status（缺省 400）原样回 JSON，否则照常建单成功。
// 并发说明：本函数从头到尾是同步的（没有 await），Node 单线程下「查空位 → 占位」不会被另一个
// 请求插进来，所以两个人同时点购买也不可能都拿到 1 号位，第二个必然进队列。
function createRedeemCore(user, body, opts) {
  const paid = !!(opts && opts.paid);
  let views = parseInt(body.views, 10) > 0 ? parseInt(body.views, 10) : 0;
  let clicks = parseInt(body.clicks, 10) > 0 ? parseInt(body.clicks, 10) : 0;
  const workId = String(body.workId || '');
  // 只收开放售卖的位：legacy（旧 rank）不再接受新单，传它进来落到默认位 detail
  const slot = REDEEM_SALE_KEYS.includes(String(body.slot || '')) ? String(body.slot) : 'detail';
  const cfg = redeemCfg(slot);
  const wallet = !!cfg.walletBilled;
  // 梦友推荐（按曝光从余额扣）：不卖套餐，views/clicks 一律清零，下单不预扣、不校验价格
  if (wallet) { views = 0; clicks = 0; }
  // 固定档位包段位（页脚徽章位 / 站头横幅位）：只卖曝光包，档位是「一档一价」。
  // 2026-12-09 起这两处是「一周 / 一个月」两档，档位即包段——用户传上来的 views 必须在
  // showPacks 里，否则锁回第一档，防止绕过面板买成别的额度。点击档一律清零。
  if (!wallet && cfg.fixedPack) {
    if (cfg.viewOnly && clicks > 0) return { error: `这个位置只支持 ${(cfg.showPacks || []).slice().sort((a, b) => a - b).join(' / ')} 盏的曝光包` };
    const packs = cfg.showPacks || [];
    views = packs.indexOf(views) >= 0 ? views : (packs[0] || views);
    clicks = 0;
  }
  // 小程序位还在审核：面板能看、能预览，但不下单、不扣灯火（避免「花了灯火买到一个还没上线的位置」）
  // offSale 是 2026-12-01 的暂时停售（rank-top）：面板里已经不列它了，但直接调接口也要拦，
  // 否则 REDEEM_SALE_KEYS 还认这个 key，绕开面板照样能下单，跟「暂时不要」的口径矛盾。
  if (cfg.onSale === false || cfg.offSale) {
    return { error: cfg.offSale ? '这个位置只做商业广告投放，不对个人作品开放' : (cfg.pendingNote || '这个位置还没开放购买') };
  }
  // 点击去向：不填 = 默认开作品详情页；填了 = 点卡片跳这个链接（外链，单价 × 2）
  const link = String(body.link || '').trim().slice(0, 300);
  // 小程序位只跳站内详情页：小程序里外链只能复制到剪贴板，付了点击费却带不走流量
  if (cfg.internalOnly && link) {
    return { error: '小程序推荐位只跳站内作品详情页，不支持外链去向' };
  }
  if (wallet && link) return { error: '梦友推荐按曝光扣费，不支持外链去向（固定跳站内作品详情页）' };

  // 定点投放（2026-12-22 站长）：按曝光可指定投放地区（默认不选 = 全部访客；可多选，多个地区取并集），每次曝光多收 1 盏。
  // 只支持按曝光的位：固定位（页脚徽章 / 站头横幅）与点击包都不吃定点；地区 key 必须在白名单里。
  // 兼容旧参数：geo 可为字符串（单选）或字符串数组（多选）；多选不加价，仍只收 1 份 GEO_TARGET_EXTRA。
  const geoRaw = body.geo;
  const geoKeysIn = Array.isArray(geoRaw) ? geoRaw : (geoRaw ? [geoRaw] : []);
  const geoList = [...new Set(geoKeysIn.map(k => String(k || '').trim()).filter(Boolean))];
  if (geoList.length > 30) return { error: '投放地区选得太多了，请精简后再试' };
  const geoItems = [];
  for (const k of geoList) {
    const t = geoAudienceTargetOf(k);   // 2026-12-23：地区白名单随 data/geo-audience.json 实时重载
    if (!t) return { error: '投放地区选项不存在，请刷新页面重新选择' };
    geoItems.push(t);
  }
  const geoTarget = geoItems.length ? {
    type: 'multi',
    keys: geoItems.map(t => t.key),
    label: geoItems.map(t => t.label).join('、'),
    items: geoItems.map(t => ({ key: t.key, type: t.type, label: t.label, prov: t.prov || '', city: t.city || '', country: t.country || '' }))
  } : null;
  if (geoTarget) {
    if (cfg.fixedPack) return { error: '按位置固定的位置不能指定投放地区，定点投放请选按曝光的位置' };
    if (!wallet && !(views > 0)) return { error: '定点投放只支持曝光包（按曝光计费），不能和点击包一起用' };
  }
  const geoExtra = geoTarget ? GEO_TARGET_EXTRA : 0;

  // 二选一：要么买展示包，要么买点击包，不能同时买。
  // 次数不锁死档位：1 到上限（showMax / clickMax）之间任意整数都能下单，前端预设档只是快捷键，
  // 上限防的是手滑多打个 0——投放期最长 14 天，超出流量投不完会自动退，但没必要让人一次押那么多。
  const showMax = cfg.showMax || Math.max(0, ...cfg.showPacks);
  const clickMax = cfg.clickMax || Math.max(0, ...cfg.clickPacks);
  if (!wallet) {
    if (views > 0 && clicks > 0) return { error: '展示包和点击包二选一，不能同时买' };
    if (views > 0) {
      if (views > showMax) return { error: `展示次数一次最多 ${showMax} 次：投完可以再加，到期没用完的部分会自动退回` };
    } else if (clicks > 0) {
      if (clicks > clickMax) return { error: `点击次数一次最多 ${clickMax} 次：投完可以再加` };
    } else {
      return { error: '请先选一个套餐：展示包或点击包' };
    }
  }
  const work = works.find(w => w.id === workId);
  if (!work || work.deleted) return { error: '作品不存在' };
  if (work.userId !== user.id) return { error: '只能推广自己名下的作品' };
  if (!isVisible(work)) return { error: '这件作品还没正式上线，上线后才能投放' };
  // 涉币作品不许买推荐位（2026-11-18）：站里只做信息展示，一买位子就变成「站方推荐」了，
  // 这条不开放给作者自助操作；确实要推的，找站长单独评估。
  if (work.crypto) return { error: '涉虚拟货币内容的作品不参与推荐位投放（只做信息展示，站方不做推荐）' };
  // 形态准入（2026-12-21 站长）：极简版·随便看看第一格只收 iOS / Android 形态的 App 作品——
  // 这个位就是按设备形态推给正在用手机的人下载 App 的，Web / 桌面件进来既推不准也占坑。
  // 服务端硬性拦截，绕开面板直接调接口也挡得住；types 兼容旧的单值 type。
  if (Array.isArray(cfg.allowedTypes) && cfg.allowedTypes.length) {
    const wt = typesOf(work);
    if (!cfg.allowedTypes.some(t => wt.includes(t))) {
      return { error: `「${cfg.name || '这个位置'}」只收 ${cfg.allowedTypes.join(' / ')} 形态的作品，这件作品不符合` };
    }
  }

  // 刚发布就买「首页第一格」：先劝一次，不硬拦。
  // 首页默认按最新排，这件作品本来就占着置顶之后的第一张卡，这时买第一格买到的是角标不是位置。
  // 用 409 + code 让前端弹确认，用户点「仍然要投」会带 ackFresh 再来一次——规则在服务端，
  // 前端只是把它翻译成人话，绕过界面直接调接口也躲不过这句提醒。
  const freshHours = cfg.freshHours || 0;
  if (freshHours && body.ackFresh !== true) {
    const ageHours = (Date.now() - new Date(work.createdAt || 0).getTime()) / 3600e3;
    if (ageHours >= 0 && ageHours < freshHours) {
      return {
        error: `这件作品刚发布 ${Math.max(1, Math.round(ageHours))} 小时，本来就在首页最新列表的第一屏，先确认一下再投`,
        code: 'fresh', freshHours, ageHours: Math.round(ageHours * 10) / 10, status: 409
      };
    }
  }

  // 外链去向校验：只能跳作品自己登记的产品主页/下载链接（投稿时过过目的），格式顺手再查一道
  let extLink = '';
  if (link) {
    if (!/^https?:\/\/[^\s]+$/i.test(link)) {
      return { error: '链接要以 http:// 或 https:// 开头，且中间不能有空格' };
    }
    extLink = workSiteMatch(work, link);
    if (!extLink) {
      return { error: '外链点击只能跳这件作品自己填的产品主页 / 下载链接（可在编辑作品里补一个），不能填别的地址' };
    }
    // 外链必须按点击买：曝光包没有点击额度，点击不计价，等于白送外链跳转（见 REDEEM_SLOTS 上面的计价说明）
    if (views > 0) {
      return { error: '跳产品主页 / 下载链接只能买点击包：曝光包不按点击计费，不能用来带外链流量。想跳外链请选一个点击包' };
    }
  }

  expireRedemptions();   // 先把到期 / 投完的收尾，空位才能算准
  promoteQueued(slot);   // 独占位：先看有没有排队的人该接上

  const mine = redemptions.filter(r => r.userId === user.id);
  // 2026-12-04 修：站长代投（comp）不占作者「同时最多 N 条在投」的名额，跟 31246 行的设计注释对齐。
  // 此前把 comp 单也计入 active，作者自己只投了 3 条就被 5 条上限拦下（站长本人号实测）。
  const myActive = mine.filter(r => r.status === 'active' && !r.comp);
  const myQueuedHere = mine.filter(r => r.status === 'queued' && r.slot === slot);
  const myActiveHere = myActive.filter(r => r.slot === slot);
  if (cfg.capacity && cfg.capacity > 1) {
    if (myActiveHere.length || myQueuedHere.length) {
      // 2026-12-24 站长：自己在「梦友推荐」已有单时可直接替换——带 replaceMine 先把旧单撤下再建新单
      if (body.replaceMine !== true) {
        return { error: '你在「梦友推荐」已有一件作品在展示，先撤下再投下一件', code: 'replace_mine' };
      }
      for (const old of myActiveHere.concat(myQueuedHere)) {
        const adOld = ads.find(a => a.id === old.adId);
        if (adOld) { adOld.active = false; adOld.queued = false; }
        refundRedemption(old, 'cancelled');
      }
      saveAds();
      promoteQueued(slot);   // 腾出的席位先让队里的人接上，再算新单排不排队
    }
  } else if (cfg.exclusive && (myActiveHere.length >= cfg.maxActive || myQueuedHere.length >= cfg.maxQueued)) {
    return { error: '这个位置你已经在投或排队了，等这一单投完再来' };
  }
  // 非独占位沿用老规则：全局最多 maxActive 条在投（2026-11-06 起 2 → 3，2026-11-14 起 5）
  if (!cfg.exclusive && !cfg.capacity && myActive.length >= cfg.maxActive) {
    return { error: `同时最多 ${cfg.maxActive} 条投放，先等其中一条投完或手动撤下` };
  }
  if (mine.some(r => (r.status === 'active' || r.status === 'queued') && r.workId === workId && r.slot === slot)) {
    return { error: '这件作品已经在这个位置投放或排队了' };
  }

  // 2026-12-24 站长：梦友推荐被站长代投（注册返佣等）占满时，作者下单代投直接让位，不排队
  if (cfg.capacity > 1) releaseCompSeatsForBuyers(slot);

  // 多席位（梦友推荐）：5 席满了就排队（队满拒单）；按次后扣位下单不预扣，只校验余额够不够扣 1 次
  const activeInSlot = redemptions.filter(r => r.slot === slot && r.status === 'active').length;
  const occupied = cfg.exclusive ? !!slotActiveRedemption(slot) : !!(cfg.capacity > 1 && activeInSlot >= cfg.capacity);
  if (cfg.capacity > 1 && occupied && slotQueue(slot).length >= (cfg.maxQueued || 0)) {
    return { error: `这个位置已满：展示 ${cfg.capacity} 席 + 排队最多 ${cfg.maxQueued || 0} 人，等有人下线或撤下再来` };
  }
  // 外链订单：点击单价用外链价（下单时锁定，之后调价不影响这单的退款口径）
  const clickUnit = extLink ? (cfg.extClickPoints || cfg.clickPoints * 2) : cfg.clickPoints;
  const showPrice = wallet ? 0 : redeemShowPriceOf(views, slot, geoExtra);
  const clickPrice = clicks * clickUnit;
  const price = showPrice + clickPrice;
  if (!paid) {
    const points = shareStatsOf(user.id).points;
    const needMin = wallet ? Math.max(1, cfg.showPoints || 3) : price;
    if (points < needMin) {
      // 差钱的这一刻解锁今天的推广补灯档：前端弹「去小程序看广告补 50 盏」引导，
      // 小程序里只认这个解锁标记（没真差过钱的人 curl 也领不到）
      const rec = shareRecOf(user.id);
      const pa = rec.promoAd || (rec.promoAd = {});
      const today = dateKey();
      if (pa.day !== today) { pa.day = today; pa.unlocked = false; pa.count = 0; pa.claimed = false; pa.at = 0; }
      pa.unlocked = true;
      saveShareSoon();
      // promoAdLeft 一起带出去：当天 3 次已经用完时前端别再出小程序码让人白扫一趟
      return {
        error: wallet
          ? `灯火不够：梦友推荐每曝光扣 ${needMin} 盏，账户至少要有 ${needMin} 盏才能开始（当前 ${points} 盏）`
          : `灯火不够：需要 ${price} 盏，你还剩 ${points} 盏`,
        need: needMin, balance: points,
        promoAdUnlocked: true, promoAdLeft: promoAdView(user).left
      };
    }
  }

  const now = Date.now();
  // 投放期限（天）：色块包段位（页脚徽章 / 站头横幅）由所选曝光档决定（选 1500 就 7 天、选 6000 就 30 天）；
  // 其它位只有两个「首页第一格」让作者选（1-14 天），其余位固定 14 天兜底。
  // 天数不影响价格——还是按次买，天数只决定这单最多挂多久，到期没投完照旧按原价退余额。
  const days = redeemDaysOf(slot, body.days, views);
  const redemptionId = 'rd' + now.toString(36) + Math.random().toString(36).slice(2, 6);
  const adId = 'ad' + now.toString(36) + Math.random().toString(36).slice(2, 6);
  const img = work.thumb || work.image || '';
  // 付费推广位必须能看出是谁推的（《互联网广告可识别性执法指南》第八条）：
  // 随广告下发作者署名，前端在横幅/卡片/一行文字里都露出来，别让自荐位看起来像站方精选。
  const adAuthorName = displayNameOf(work.author) || '';
  const ad = {
    id: adId,
    slot,
    kind: img ? 'image' : 'text',
    // 2026-12-21 站长：标题只用纯名字，别把拼接的 work.title（名字+简介）整条当标题，会跟 desc 重复
    title: workPureName(work) || work.title,
    authorName: adAuthorName,   // 自荐位作者署名（前台所有形态都要露出）
    // 推荐位小字：优先取「一句话」（titleTag，表单第二步单独存的），没填才退到提示词/介绍正文——
    // prompt 常是一串指令，截 60 字露出来不像人话；一句话才是作者写给人看的卖点（2026-12-01 站长定）
    desc: truncateText(work.titleTag || work.prompt || work.desc || '', 60),
    image: img,
    url: extLink || ('/w/' + encodeURIComponent(work.id)),
    extUrl: !!extLink,        // 推荐 + 外链：点击跳作品登记的产品主页/下载地址
    link: extLink,            // 原样存登记的链接（撤下/退款/后台排查用）
    workId: work.id,
    cta: extLink ? '打开链接 ↗' : '看看这个作品',
    active: !occupied,
    queued: occupied,
    source: 'redeem',       // 后台据此区分「运营投放」与「积分兑换」
    // 定点投放（2026-12-22）：目标地区（空 = 不限地区、全部访客；多选为 { type:'multi', keys, label, items }）；下发时 visibleAdsFor 按访客地区过滤（命中任一即可）
    geo: geoTarget,
    ownerId: user.id,
    redemptionId,
    budget: wallet ? 0 : views,   // 梦友推荐按次后扣，不走预付额度
    clickLeft: clicks,      // 剩余点击额度，被点一次扣 1
    endsAt: occupied ? 0 : now + days * 86400e3,
    sort: adsOfSlot(slot).length,
    clicks: 0,
    createdAt: new Date(now).toISOString()
  };
  ads.push(ad);
  saveAds();
  const redemption = {
    id: redemptionId, adId, userId: user.id, workId: work.id, slot,
    views, clicks, showPrice, clickPrice, price,
    showViews: cfg.showViews, showPoints: cfg.showPoints, clickPoints: clickUnit,  // 锁住下单时的单价（外链单锁的是外链价），以后调价不影响老订单退款
    // 定点投放（2026-12-22）：目标地区 + 每曝光加价（1 盏）单独存，退款/结算按「锁价 + 加价」折算
    geo: ad.geo,
    geoSurcharge: geoExtra,
    extLink: !!extLink, link: extLink,
    // 《互联网广告管理办法》第16条：广告主/发布者真实身份与投放记录留档不少于 3 年。
    // 下单时快照一次，账号注销只把投放状态改成 cancelled，不会删这份记录（后台可查）。
    publisher: {
      userId: user.id, username: user.username || '', nickname: user.nickname || '',
      phoneHash: user.phoneHash || '', phoneVerified: !!user.phoneHash,
      regIp: user.regIp || '', workId: work.id, workTitle: work.title, at: now
    },
    used: 0, clickUsed: 0, status: occupied ? 'queued' : 'active',
    createdAt: now,
    startsAt: occupied ? 0 : now,
    endsAt: occupied ? 0 : ad.endsAt,
    days,   // 下单时锁住的投放期限（天）：排队中被扶正也按这个天数算，不跟着后来的调价/规则走
    // 2026-12-02 起所有位都能选期限，「我的投放」一律显示实际天数；老单没这个字段仍不显示
    daysPicked: true
  };
  if (wallet) {
    redemption.walletBilled = true;
    redemption.spent = 0;
    redemption.showPoints = Math.max(1, Math.round(cfg.showPoints || 3));
  }
  // 现金直购单：灯火价只做参照（价格口径不变），真正的收款在虚拟支付订单里，r.cashFen 记实付分
  if (paid) {
    redemption.paid = true;
    redemption.cashFen = (opts && opts.cashFen) || 0;
    // 现金买曝光不设到期：付的是真钱，14 天后自动下线等于让客户白花钱。
    // 只按次数耗尽结束。仅调用方显式声明 noExpire 才生效——小程序 XPAY 的旧口径不动。
    if (opts && opts.noExpire) {
      redemption.noExpire = true;
      redemption.endsAt = 0;
      ad.endsAt = 0;
    }
  }
  redemptions.push(redemption);
  saveRedemptions();
  if (!paid && !wallet) addPoints(user.id, -price, 'redeem', work.id);

  const queuedPos = occupied ? slotQueue(slot).findIndex(r => r.id === redemptionId) + 1 : 0;
  // 广告分区：下单成功当场给一条凭据（上线 / 排队），省得作者回「推荐」里反复确认有没有生效
  noticeAdPhase(redemption, occupied ? 'queue' : 'start', { pos: queuedPos });
  return { ok: true, redemptionId, ad: publicAd(ad), queued: occupied, queuePos: queuedPos };
}

app.post('/api/redeem', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  // 2026-12-25 幂等回放：同一次下单的 reqId 10 分钟内再来（双击 / 前端报错重试 / 网络重发）
  // 直接回放上次结果，不再扣第二次灯火、不再建第二单（12-22 就出过「已扣款却提示失败」再点重复扣）
  const reqId = req.body && req.body.reqId;
  const replay = idemReplay('redeem:' + user.id, reqId);
  if (replay) return res.json({ ...replay, deduped: true });
  if (!rateLimit('redeem:' + user.id, 6, 60000)) return res.status(429).json({ error: '操作太频繁，稍等一下' });
  const out = createRedeemCore(user, req.body || {}, {});
  if (out.error) return res.status(out.status || 400).json(out);
  const payload = { ...out, ...redeemPayload(user) };
  idemRemember('redeem:' + user.id, reqId, payload);
  res.json(payload);
});

// 撤下：按剩余展示退分（点击已消耗的不退）；排队中的单子一次没曝光过，全额退回
app.post('/api/me/ads/:id/cancel', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const r = redemptions.find(x => x.id === req.params.id && x.userId === user.id);
  if (!r) return res.status(404).json({ error: '找不到这条投放' });
  if (r.status !== 'active' && r.status !== 'queued') return res.status(400).json({ error: '这条投放已经结束了' });
  const ad = ads.find(a => a.id === r.adId);
  if (ad) { ad.active = false; ad.queued = false; scheduleAdSave(); saveAds(); }
  const back = refundRedemption(r, 'cancelled');
  promoteQueued(r.slot);   // 如果撤的是在投的那一单，队头立刻接上
  res.json({ ok: true, refunded: back, ...redeemPayload(user) });
});

// ================= 小程序虚拟支付（个人主体 · 道具直购：现金买推荐位套餐） =================
// 2026-11-14 留口子：个人主体虚拟支付申请审核中（类目含「工具」才开得了，造梦橱窗已含）。
// 开通后 3 步点亮，代码一行不用改：
//   ① MP 后台「虚拟支付 → 基本配置」抄 OfferID / 现网 AppKey / 沙箱 AppKey；
//   ② 写进 data/oauth.json 的 wechatXpay 段 { "offerId": "...", "appKey": "...", "sandboxAppKey": "..." }
//      （或环境变量 XPAY_OFFER_ID / XPAY_APPKEY / XPAY_SANDBOX_APPKEY），重启服务；
//   ③ 「道具管理」按 XPAY_GOODS 的 id / 价格(分) 一一建道具并发布（约 10 分钟生效）。
// 没配齐时 XPAY_ENABLED=false：/api/xpay/goods 返回 enabled:false，前端整个现金区不渲染，线上无感。
// 口径（商品文案必须守住）：卖的是「橱窗展示位投放服务」——给某件已上线作品在指定位置多展示 N 次；
// 不是买流量、不是买灯火、更不是任何可充值/可流通的虚拟币（个人主体虚拟支付明确排除
// 「信息发布平台」类服务，文案往「展示位」上靠，别写「涨粉」「引流」）。
// 费率现状：安卓 1%（限时激励） / iOS 12%（苹果佣金）；个人主体全终端月支付限额 10 万元。
const XPAY_CONF = (() => {
  const fromFile = (() => {
    try { return JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'oauth.json'), 'utf-8')).wechatXpay || {}; }
    catch { return {}; }
  })();
  return {
    offerId: String(process.env.XPAY_OFFER_ID || fromFile.offerId || '').trim(),
    appKey: String(process.env.XPAY_APPKEY || fromFile.appKey || '').trim(),
    sandboxAppKey: String(process.env.XPAY_SANDBOX_APPKEY || fromFile.sandboxAppKey || '').trim(),
    mock: process.env.XPAY_MOCK === '1'        // 本地走通全链路用：不碰微信，确认后直接标记已支付
  };
})();
const XPAY_ENABLED = !!(XPAY_CONF.offerId && XPAY_CONF.appKey) || XPAY_CONF.mock;

// 买曝光包赠灯火（2026-11-16）：合规上卖的是「N 次曝光」，灯火只是附赠品，不是商品——
// 所以付款页永远不会出现「充值买灯火」，账本也不用拆成「送的 / 买的」两本。
// 按实付金额折算（每 1 元赠 X 盏）：内测 1 分钱订单 floor 下来是 0 盏，天然防「1 分钱刷灯火」；
// 正式价一改就自动给出赠品，不用逐档填。站长不想赠就把 XPAY_BONUS_PER_YUAN 设成 0（env 可覆盖）。
const XPAY_BONUS_PER_YUAN = Number(process.env.XPAY_BONUS_PER_YUAN || 10);
function xpayBonusOf(priceFen) {
  if (!(XPAY_BONUS_PER_YUAN > 0)) return 0;
  return Math.floor((Number(priceFen) || 0) * XPAY_BONUS_PER_YUAN / 100);
}

// 开放范围（2026-11-24 站长拍板全量）：所有登录用户都能看到并购买微信灯火包。
// Web 的 /promote 与小程序 promote 页都读同一个 /api/xpay/goods 结果，两端天然一致；
// 别只在前端藏 —— 下单与查单接口也一起拦，否则别人直接调接口就能买。
// 需要临时收回时：设环境变量 XPAY_BETA_USERS=<用户id>（逗号分隔多个），重启即可，不用改代码。
const XPAY_BETA_USERS = new Set(
  String(process.env.XPAY_BETA_USERS || 'all').split(/[^A-Za-z0-9_-]+/).filter(Boolean)
);
const XPAY_BETA_ALL = /^(all|\*|1|on|true|yes)$/i.test(String(process.env.XPAY_BETA_USERS || 'all'));
function xpayAllows(user) {
  return XPAY_BETA_ALL ? !!user : (!!user && XPAY_BETA_USERS.has(String(user.id)));
}

// 套餐表。四档现金曝光包（zc_home_50 等，内测价 1 分钱）2026-11-23 站长拍板**撤掉**：
// 现在没必要出这个包，现金商品只留灯火包四档（2026-12-10 起含 100 元尊享包）；曝光位继续走「灯火兑换」（redeem 通道代码保留，
// 只是没有现金商品了）。历史已发货的曝光订单不受影响，查单/核销逻辑原样在。
// 改价必须同时改 MP 后台「道具管理」里的道具价（单位分），两侧不一致下单报 -15013；
// 后台改完约 10 分钟才生效，别刚改就测。道具只能新增不能删除，id 定好就别动。
// iOS 走苹果 IAP 有最低金额限制（常见 1 元），灯火包 1/6/30/100 元都在限上，iOS 可正常拉起。
const XPAY_GOODS = [
  // 灯火包（2026-11-23）：微信后台道具已按 starter/standard/premium 建好并发布（1/6/30 元），
  // id 和 priceFen 必须与后台道具完全一致，不一致下单报 -15013。kind='lamp' 走直接入账，不建投放单。
  // 2026-11-24 站长改档：1/6/30 元 → 100/1000/10000 盏（统一 100 盏/元）。价格没动，不用改 MP 后台道具价；
  // 但 MP 后台道具名若写死了旧盏数，要同步改名，否则微信支付确认页与本页名称不一致。历史订单按各自 lamps 快照发货，不受影响。
  { id: 'starter',  kind: 'lamp', lamps: 100,   priceFen: 100,  name: '试水包 · 100 灯火',   desc: '1 元 100 盏灯火，先试试看' },
  { id: 'standard', kind: 'lamp', lamps: 1000,  priceFen: 600,  name: '标准包 · 1000 灯火',  desc: '6 元 1000 盏灯火，够投一轮推荐位' },
  { id: 'premium',  kind: 'lamp', lamps: 10000, priceFen: 3000, name: '畅玩包 · 10000 灯火', desc: '30 元 10000 盏灯火，火力全开' },
  // 2026-12-10 站长加第四档「尊享包」补高价位：微信侧需在 MP 后台按同 id/同价建道具才拉得起支付；
  // 支付宝网页支付按金额直传，不读 MP 道具，这一行加完自动生效。
  { id: 'exclusive', kind: 'lamp', lamps: 50000, priceFen: 10000, name: '尊享包 · 50000 灯火', desc: '100 元 50000 盏灯火，尊享顶配' },
  // 点亮作品（2026-12-23）：网页端的「点亮作品」也接进小程序虚拟支付。¥1 1 天 / ¥10 14 天，
  // 与网页支付宝通道（alipay-pay.js LIGHT_PLANS 的 light-1/light-14）同价；id 用下划线是微信道具命名规则，
  // MP 后台「道具管理」已按 light_1 / light_14 建好（价格 1 / 10 元），两边不一致下单报 -15013。
  // 不叠赠灯火、不记返现；受网页端同一个总开关 SUPPORT_PAY_ON 管（关着时 /api/xpay/goods 不下发 lightGoods）。
  { id: 'light_1',  kind: 'light', days: 1,  priceFen: 100,  name: '点亮作品1天',  desc: '作品在首页「梦友推荐」展示 1 天' },
  { id: 'light_14', kind: 'light', days: 14, priceFen: 1000, name: '点亮作品14天', desc: '作品在首页「梦友推荐」展示 14 天' }
];
function xpayGoodOf(id) { return XPAY_GOODS.find(g => g.id === String(id || '')) || null; }

let xpayOrders = readJSON('xpay-orders.json', []);
if (!Array.isArray(xpayOrders)) xpayOrders = [];
// 订单量小、且发货涉及钱：全部同步落盘，不走合并写
function saveXpayOrders() {
  try { writeJSON('xpay-orders.json', xpayOrders); } catch (e) { console.error('[saveXpayOrders]', e.message); }
}

// ---- 签名（AppKey 只在服务端出现，前端代码里严禁出现任何一把） ----
// paySig    = HMAC-SHA256(AppKey,  uri + '&' + body)   前端下单 uri 固定 'requestVirtualPayment'，B 端接口填实际路径
// signature = HMAC-SHA256(session_key, body)           body 必须与真正发出的字符串逐字节一致
function xpayPaySig(uri, postBody, appKey) {
  return crypto.createHmac('sha256', appKey).update(uri + '&' + postBody, 'utf8').digest('hex');
}
function xpayUserSig(postBody, sessionKey) {
  return crypto.createHmac('sha256', sessionKey).update(postBody, 'utf8').digest('hex');
}

// B 端接口要 access_token（stable_token），缓存到过期前 5 分钟
let xpayToken = { v: '', exp: 0 };
async function xpayAccessToken(force) {
  if (!force && xpayToken.v && Date.now() < xpayToken.exp) return xpayToken.v;
  const r = await fetch('https://api.weixin.qq.com/cgi-bin/stable_token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    // force：出码撞 40001 时微信要求真正换新 token，不带 force_update 只会把缓存里那枚失效的再发一遍
    body: JSON.stringify({ grant_type: 'client_credential', appid: WECHAT_CONF.appId, secret: WECHAT_CONF.appSecret, ...(force ? { force_update: true } : {}) }),
    signal: AbortSignal.timeout(12000)
  });
  const d = await r.json().catch(() => ({}));
  if (!d.access_token) throw new Error('拿 access_token 失败（' + (d.errcode || '?') + ' ' + (d.errmsg || '') + '）');
  xpayToken = { v: d.access_token, exp: Date.now() + Math.max(60, (d.expires_in || 7200) - 300) * 1000 };
  return xpayToken.v;
}

// 查单（发货前的核实动作：推送和前端回调都不直接信，钱的事必须自己向微信问一遍）。
// 2026-11-23 按官方文档定稿（developers.weixin.qq.com …/VirtualPayment/api_query_order.html）：
//   ① pay_sig 是 **URL 查询参数**（…&pay_sig=xxx），不是请求头 —— 放头里微信回 268490002「签名字段为空」；
//   ② 请求体是 { openid, env, order_id }（openid 必填，没有 offer_id/out_trade_no）；
//   ③ 返回 order.status 是数字枚举：2 已支付待发货 / 3 发货中 / 4 已发货，其余（1 创建/0 初始化/6 关闭/5,7,8 退款）都当未支付。
async function xpayQueryOrder(order, env) {
  const appKey = env ? (XPAY_CONF.sandboxAppKey || XPAY_CONF.appKey) : XPAY_CONF.appKey;
  const body = JSON.stringify({ openid: String(order.openid || ''), env: env || 0, order_id: String(order.outTradeNo || '') });
  const token = await xpayAccessToken();
  const sig = xpayPaySig('/xpay/query_order', body, appKey);
  const r = await fetch('https://api.weixin.qq.com/xpay/query_order?access_token=' + encodeURIComponent(token) + '&pay_sig=' + encodeURIComponent(sig), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
    signal: AbortSignal.timeout(12000)
  });
  return await r.json().catch(() => ({}));
}

// 在投的微信点亮单（2026-12-23）：给 alipay-pay 的 activeLights()/lightActiveOf() 合并用（20-ssr-pages 注入 extraLights）。
// 口径与网页单一致：delivered + lightEndsAt 未到；作品是否公开由 alipay-pay 那边再判。
function xpayActiveLights() {
  const now = Date.now();
  const out = [];
  for (const o of xpayOrders) {
    if (!o || o.kind !== 'light' || o.status !== 'delivered' || !o.lightEndsAt || o.lightEndsAt <= now) continue;
    out.push({ kind: 'light', status: 'delivered', outTradeNo: o.outTradeNo, workId: o.workId, lightEndsAt: o.lightEndsAt, days: o.days || 1, createdAt: o.createdAt || 0, source: 'xpay' });
  }
  return out;
}

// 发货：把一笔已支付订单落成真实投放。幂等：delivered 直接返回；配额冲突时留在 paid 态等重试，
// lastError 记在单子上（后台排查用），推送 / 前端 confirm 都会再触发。
function xpayDeliverOrder(order) {
  if (order.status === 'delivered') return { ok: true, already: true, status: 'delivered' };
  if (order.status !== 'paid') return { ok: false, error: '订单未支付', status: order.status };
  const user = users.find(u => u.id === order.uid);
  if (!user) { order.lastError = '账号不存在（' + order.uid + '）'; saveXpayOrders(); return { ok: false, error: order.lastError }; }
  // 灯火包：直接入账站内灯火，不建投放单。同幂等靠 status 判断，重试只发一次。
  if (order.kind === 'lamp') {
    const g = xpayGoodOf(order.productId);
    const lamps = Math.max(1, Math.floor(Number(order.lamps) || 0));
    if (!lamps) { order.lastError = '灯火包数量异常'; saveXpayOrders(); return { ok: false, error: order.lastError }; }
    const points = addPoints(order.uid, lamps, 'xpay_lamp');
    order.status = 'delivered';
    order.deliveredAt = Date.now();
    order.points = points;
    delete order.lastError;
    saveXpayOrders();
    addNotice(order.uid, {
      kind: 'points',
      title: '灯火包已到账',
      text: `你在小程序${g ? '买的「' + g.name + '」' : '购买的灯火包'}已到账，${lamps} 盏灯火进了你的余额（可以投推荐位、送礼或解锁作品）。微信支付订单号 ${order.outTradeNo}。`
    });
    // 推广联盟返现：发货成功后记一笔（订单号幂等，现金账不走灯火账本）
    try { affiliateApi.record(order.uid, order.priceFen, order.outTradeNo, 'xpay', (g && g.name) || '灯火包'); } catch (e) { console.error('[affiliate] 记返现失败：' + e.message); }
    return { ok: true, status: 'delivered', points };
  }
  // 点亮作品（2026-12-23）：从付款成功起算 N 天，写 lightEndsAt；首页 activeLights() 经 extraLights 读到它。
  // 不涉及灯火、不发投放单、不记返现（与网页支付宝通道同口径）；退款后 status=refunded，自动从在投列表消失。
  if (order.kind === 'light') {
    const at = Date.now();
    const days = Math.max(1, Math.floor(Number(order.days) || 1));
    order.lightEndsAt = (Number(order.paidAt) || at) + days * 86400e3;
    order.status = 'delivered';
    order.deliveredAt = at;
    delete order.lastError;
    saveXpayOrders();
    try {
      const w = works.find(x => x && x.id === order.workId);
      if (w && w.userId && users.some(u => u.id === w.userId)) {
        const endText = new Date(order.lightEndsAt + 8 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
        addNotice(w.userId, {
          kind: 'system', workId: w.id,
          title: '你的作品被点亮了',
          text: `有人通过微信点亮了《${String(w.title || '').slice(0, 40)}》，作品会在首页「梦友推荐」展示 ${days} 天（至 ${endText}，北京时间）。`
        });
      }
    } catch (e) { console.error('[light notice xpay]', e && e.message); }
    return { ok: true, status: 'delivered', lightEndsAt: order.lightEndsAt };
  }
  // ackFresh:true —— 下单时已经劝过一次「刚发布」，发货这一步不再重复拦
  const out = createRedeemCore(user, { slot: order.slot, views: order.views, clicks: 0, workId: order.workId, days: order.days, ackFresh: true }, { paid: true, cashFen: order.priceFen });
  if (out.error) {
    order.lastError = out.error + (out.status === 409 ? '（fresh）' : '');
    saveXpayOrders();
    return { ok: false, error: out.error, status: order.status };
  }
  order.status = 'delivered';
  order.deliveredAt = Date.now();
  order.redemptionId = out.redemptionId;
  delete order.lastError;
  // 赠品：只发一次（order.bonusPoints 落盘兜底，崩溃重试也不会重复送）
  const bonus = xpayBonusOf(order.priceFen);
  if (bonus > 0 && !order.bonusPoints) {
    order.bonusPoints = bonus;
    addPoints(order.uid, bonus, 'xpay_bonus', order.workId);
  }
  saveXpayOrders();
  addNotice(order.uid, {
    kind: 'points',
    title: '现金订单已生效',
    text: `你在小程序用 ¥${(order.priceFen / 100).toFixed(2)} 直购的推荐位已经上线（${order.views} 次曝光、最长 ${order.days} 天）${bonus > 0 ? '，另外赠送 ' + bonus + ' 盏灯火' : ''}。微信支付订单号 ${order.outTradeNo}，可在「推荐」里看实时曝光。`,
    workId: order.workId
  });
  // 推广联盟返现：现金直购（买曝光位）也算真实消费，按实付 ×30% 记一笔（订单号幂等）
  try { affiliateApi.record(order.uid, order.priceFen, order.outTradeNo, 'xpay', order.name || (order.slot ? '推广位 ' + order.slot : '推广消费')); } catch (e) { console.error('[affiliate] 记返现失败：' + e.message); }
  return { ok: true, redemptionId: out.redemptionId, queued: out.queued, status: 'delivered' };
}

// 未支付订单超过 24 小时就作废（防止用户一直挂着一笔永远不来钱的单子）
function xpayExpirePending() {
  const cut = Date.now() - 86400e3;
  let changed = false;
  xpayOrders.forEach(o => {
    if (o.status === 'pending' && (o.createdAt || 0) < cut) { o.status = 'expired'; changed = true; }
  });
  if (changed) saveXpayOrders();
}

// 套餐 + 开关：前端据此决定渲不渲染现金直购区（enabled:false 时整个入口隐藏）
app.get('/api/xpay/goods', (req, res) => {
  res.set('Cache-Control', 'no-cache');
  xpayExpirePending();
  // 没配钥匙、或账号不在放开范围内，一律 enabled:false：前端整块不渲染，线上无感
  const on = XPAY_ENABLED && xpayAllows(currentUser(req));
  // 点亮作品（2026-12-23）：跟网页端同一个总开关（SUPPORT_PAY_ON），投票期间关着 → lightGoods 恒空 → 小程序入口不显示
  const lightOn = !!(lightPayApi && lightPayApi.supportOn && lightPayApi.supportOn());
  const pubGood = g => ({
    id: g.id, name: g.name, desc: g.desc, priceFen: g.priceFen, slot: g.slot, views: g.views, days: g.days,
    kind: g.kind || 'redeem', lamps: g.lamps || 0,
    // 灯火包买的就是灯火本身，不再叠赠（再赠 = 双重入账）；点亮作品是纯服务也不赠；曝光包维持「卖曝光送灯火」口径
    bonusPoints: (g.kind === 'lamp' || g.kind === 'light') ? 0 : xpayBonusOf(g.priceFen)
  });
  res.json({
    enabled: on,
    mock: XPAY_CONF.mock,
    // goods 维持原口径（灯火包 + 历史曝光套餐）：网页端 xpaySectionHtml / lampPackSectionHtml 与老版小程序都按 kind 过滤它
    goods: on ? XPAY_GOODS.filter(g => g.kind !== 'light').map(pubGood) : [],
    // 点亮作品单独给 lightGoods：小程序详情页读它（老客户端不认识的字段，互不影响）
    lightGoods: (on && lightOn) ? XPAY_GOODS.filter(g => g.kind === 'light').map(pubGood) : []
  });
});

// 下单：服务端拼 signData 并出双签名，前端拿到后原样传给 wx.requestVirtualPayment。
// 前端必须先 wx.login() 拿新 code 再调这里（signature 要用新鲜 session_key，旧 key 报 -15007）。
app.post('/api/xpay/order', async (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!XPAY_ENABLED) return res.status(400).json({ error: '虚拟支付还没开通，先用灯火兑换' });
  if (!xpayAllows(user)) return res.status(403).json({ error: '现金直购暂未开放' });
  if (!rateLimit('xpay:' + user.id, 6, 60000)) return res.status(429).json({ error: '操作太频繁，稍等一下' });
  const body = req.body || {};
  const g = xpayGoodOf(body.productId);
  if (!g) return res.status(400).json({ error: '没有这个套餐' });
  // 灯火包（kind=lamp）：不挑作品、不占投放位，直接买站内灯火，跳过下方全部投放预检
  const isLamp = g.kind === 'lamp';
  // 点亮作品（kind=light，2026-12-23）：任意已上线作品都能买、不排队、时长叠加，走独立分支（同样跳过投放配额预检）
  const isLight = g.kind === 'light';
  let work = null;
  if (isLight) {
    if (!(lightPayApi && lightPayApi.supportOn && lightPayApi.supportOn())) return res.status(403).json({ error: '点亮作品暂时关闭了，过会儿再试试' });
    work = works.find(w => w && w.id === String(body.workId || ''));
    if (!work || work.deleted) return res.status(400).json({ error: '作品不存在' });
    if (!isVisible(work)) return res.status(400).json({ error: '这件作品还没正式上线，上线后才能点亮' });
  } else if (!isLamp) {
    work = works.find(w => w.id === String(body.workId || ''));
    if (!work || work.deleted) return res.status(400).json({ error: '作品不存在' });
    if (work.userId !== user.id) return res.status(400).json({ error: '只能推广自己名下的作品' });
    if (!isVisible(work)) return res.status(400).json({ error: '这件作品还没正式上线，上线后才能投放' });

    // 付款前的配额预检：createRedeemCore 在发货时还会拦一遍，这里先拦掉「付了钱却投不出去」的情况
    // （否则钱进了商户号、投放单建不出来，还得人工退款）
    expireRedemptions();
    const mine = redemptions.filter(r => r.userId === user.id);
    const cfg = redeemCfg(g.slot);
    // 2026-12-04 修：跟上方的灯火下单计数同口径，站长代投（comp）不占名额
    if (mine.filter(r => r.status === 'active' && !r.comp).length >= cfg.maxActive) {
      return res.status(400).json({ error: `同时最多 ${cfg.maxActive} 条投放，先等其中一条投完或撤下再来` });
    }
    if (mine.some(r => (r.status === 'active' || r.status === 'queued') && r.workId === work.id && r.slot === g.slot)) {
      return res.status(400).json({ error: '这件作品已经在这个位置投放或排队了' });
    }
    // 刚发布劝一句：跟灯火单同一规则，前端弹确认后带 ackFresh 重来
    const freshHours = cfg.freshHours || 0;
    if (freshHours && body.ackFresh !== true) {
      const ageHours = (Date.now() - new Date(work.createdAt || 0).getTime()) / 3600e3;
      if (ageHours >= 0 && ageHours < freshHours) {
        return res.status(409).json({
          error: `这件作品刚发布 ${Math.max(1, Math.round(ageHours))} 小时，本来就在首页最新列表的第一屏，先确认一下再投`,
          code: 'fresh', freshHours, ageHours: Math.round(ageHours * 10) / 10
        });
      }
    }
  }

  xpayExpirePending();
  const outTradeNo = 'x' + Date.now().toString(36) + crypto.randomBytes(5).toString('hex');   // 8-32 位、每单唯一、不复用
  const order = { outTradeNo, uid: user.id, productId: g.id, priceFen: g.priceFen, status: 'pending', createdAt: Date.now() };
  if (isLamp) {
    order.kind = 'lamp';
    order.lamps = g.lamps;
  } else if (isLight) {
    order.kind = 'light';
    order.days = g.days;
    order.workId = work.id;
    order.workTitle = String(work.title || '').slice(0, 60);
    order.authorId = work.userId || '';
  } else {
    order.slot = g.slot; order.views = g.views; order.days = g.days; order.workId = work.id;
  }
  xpayOrders.push(order);
  saveXpayOrders();

  // 沙箱只给联调用（env=1 + 沙箱 AppKey）；苹果 IAP 不支持沙箱，iOS 只能现网小额测
  const env = body.sandbox === true && XPAY_CONF.sandboxAppKey ? 1 : 0;

  // 本地/未配置联调：mock 单不碰微信，前端用确认弹窗模拟支付，confirm 时直接标记已支付
  if (XPAY_CONF.mock) {
    return res.json({
      mock: true, outTradeNo, mode: 'short_series_goods',
      signData: JSON.stringify({ offerId: 'mock', buyQuantity: 1, env: 0, currencyType: 'CNY', productId: g.id, goodsPrice: g.priceFen, outTradeNo, attach: user.id }),
      paySig: 'mock', signature: 'mock',
      goods: { id: g.id, name: g.name, priceFen: g.priceFen }
    });
  }

  let session;
  try { session = await wechatResolveSession(String(body.code || '')); }
  catch (e) { return res.status(400).json({ error: (e && e.message) || '微信登录校验失败' }); }
  if (!session.sessionKey) return res.status(400).json({ error: '登录态已过期，请退出小程序重新进入再试' });
  // 查单（query_order）必须要 openid，下单时顺手存到单子上
  order.openid = String(session.openid || '');
  saveXpayOrders();

  const signData = JSON.stringify({
    offerId: XPAY_CONF.offerId,
    buyQuantity: 1,
    env,
    currencyType: 'CNY',
    productId: g.id,
    goodsPrice: g.priceFen,
    outTradeNo,
    attach: user.id
  });
  const appKey = env ? XPAY_CONF.sandboxAppKey : XPAY_CONF.appKey;
  res.json({
    outTradeNo, signData, mode: 'short_series_goods',
    paySig: xpayPaySig('requestVirtualPayment', signData, appKey),
    signature: xpayUserSig(signData, session.sessionKey)
  });
});

// 前端支付成功后调：不信任前端回调，服务端向微信查单核实后才标记已支付并发货；mock 直接标记。
// success 回调会丢（用户支付后微信异常退出），这里可以反复调，幂等。
app.post('/api/xpay/confirm', async (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!xpayAllows(user)) return res.status(403).json({ error: '现金直购暂未开放' });
  const order = xpayOrders.find(o => o.outTradeNo === String((req.body || {}).outTradeNo || '') && o.uid === user.id);
  if (!order) return res.status(404).json({ error: '找不到这笔订单' });
  if (order.status === 'pending' && XPAY_CONF.mock) {
    order.status = 'paid';
    order.paidAt = Date.now();
    saveXpayOrders();
  }
  if (order.status === 'pending') {
    let q;
    try { q = await xpayQueryOrder(order, 0); }
    catch (e) { return res.json({ ok: false, status: order.status, reason: '查单失败，稍后再试', detail: String(e && e.message || e) }); }
    // 官方数字状态枚举：2 已支付待发货 / 3 发货中 / 4 已发货 —— 都算钱已到，5,7,8 是退款态不能发
    const od = q && q.order;
    const st = od ? Number(od.status) : -1;
    const paidFlag = q && q.errcode === 0 && (st === 2 || st === 3 || st === 4);
    if (!paidFlag) {
      return res.json({
        ok: false, status: order.status,
        reason: q && q.errcode ? '微信查单接口报错（' + q.errcode + ' ' + (q.errmsg || '') + '）' : '微信侧还没查到已支付，支付完成后会自动到账',
        detail: q && q.errcode ? { errcode: q.errcode, errmsg: q.errmsg } : { wxStatus: st }
      });
    }
    order.status = 'paid';
    order.paidAt = Number(od.paid_time) > 0 ? Number(od.paid_time) * 1000 : Date.now();
    order.wxOrderId = od.wx_order_id || od.wxpay_order_id || '';
    saveXpayOrders();
  }
  const d = xpayDeliverOrder(order);
  res.json({ ok: d.ok !== false, status: order.status, error: d.error || '', redemptionId: order.redemptionId || '' });
});

// ================= 支付订单 · 后台管理（2026-11-23，站长专属 promote 模块） =================
// 列表 + 两个动作：退款（微信 refund_order，先 query_order 拿 left_fee 以微信侧为准）、
// 补发货（推送丢失 / 查单没赶上的 pending 单，手动核实后走同一条发货链路）。
// 退款口径：已发货的灯火包同步扣回等值灯火（kind=admin 负数，账本可查）；曝光包的投放单
// 不会自动撤下，退款返回里带 note 提醒站长手动处理。
async function xpayRefundCall(order, env, refundOrderId, leftFee) {
  const appKey = env ? (XPAY_CONF.sandboxAppKey || XPAY_CONF.appKey) : XPAY_CONF.appKey;
  const body = JSON.stringify({
    openid: String(order.openid || ''), env: env || 0, order_id: String(order.outTradeNo || ''),
    refund_order_id: refundOrderId, left_fee: leftFee, refund_fee: leftFee,
    biz_meta: 'dm-admin-refund', refund_reason: 5, req_from: 2
  });
  const token = await xpayAccessToken();
  const sig = xpayPaySig('/xpay/refund_order', body, appKey);
  const r = await fetch('https://api.weixin.qq.com/xpay/refund_order?access_token=' + encodeURIComponent(token) + '&pay_sig=' + encodeURIComponent(sig), {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal: AbortSignal.timeout(12000)
  });
  return await r.json().catch(() => ({}));
}
// 单子没存 openid（老单 / 推送单）时的兜底：用买家绑微信的 openid —— 自己给自己买，必然同一 openid
function xpayResolveOpenid(order) {
  if (order.openid) return order.openid;
  const u = users.find(x => x.id === order.uid);
  const oid = u && u.wechat && u.wechat.openid;
  if (oid) { order.openid = oid; return oid; }
  return '';
}
function xpayOrderView(o) {
  const g = xpayGoodOf(o.productId);
  const u = users.find(x => x.id === o.uid);
  return {
    outTradeNo: o.outTradeNo, productId: o.productId,
    name: (g && g.name) || (o.kind === 'lamp' ? ('灯火包 ' + (o.lamps || 0) + ' 盏') : (o.kind === 'light' ? ('点亮作品 ' + (o.days || 1) + ' 天') : (o.name || o.slot || '曝光投放'))),
    kind: o.kind || 'redeem', priceFen: o.priceFen, lamps: o.lamps || 0, views: o.views || 0,
    days: o.days || 0, workTitle: o.workTitle || '', lightEndsAt: o.lightEndsAt || 0,
    uid: o.uid, username: u ? (u.nickname || u.username) : ('（' + o.uid + '）'),
    workId: o.workId || '', status: o.status, wxOrderId: o.wxOrderId || '',
    refundOrderId: o.refundOrderId || '', lastError: o.lastError || '',
    createdAt: o.createdAt || 0, paidAt: o.paidAt || 0, deliveredAt: o.deliveredAt || 0, refundedAt: o.refundedAt || 0
  };
}
app.get('/api/admin/xpay-orders', requireOwner, async (req, res) => {
  xpayExpirePending();
  const list = xpayOrders.slice().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).map(xpayOrderView);
  const sum = { all: list.length, pending: 0, paid: 0, delivered: 0, refunded: 0, incomeFen: 0, refundFen: 0 };
  for (const o of list) {
    sum[o.status] = (sum[o.status] || 0) + 1;
    if (o.status === 'paid' || o.status === 'delivered') sum.incomeFen += o.priceFen;
    if (o.status === 'refunded') sum.refundFen += o.priceFen;
  }
  res.json({ orders: list.slice(0, 200), sum, enabled: XPAY_ENABLED, mock: !!XPAY_CONF.mock });
});
// 补发货：pending 单手动核实（微信侧已支付）后走标准发货。等价于用户点 confirm，但不需要用户在场。
app.post('/api/admin/xpay-orders/deliver', requireOwner, async (req, res) => {
  const order = xpayOrders.find(o => o.outTradeNo === String((req.body || {}).outTradeNo || ''));
  if (!order) return res.status(404).json({ error: '找不到这笔订单' });
  if (order.status === 'delivered') return res.json({ ok: true, status: 'delivered', note: '这单早已发货' });
  if (order.status !== 'pending') return res.status(400).json({ error: '只有待支付（pending）的单能补发货，当前状态 ' + order.status });
  if (XPAY_CONF.mock) {
    // mock 模式没有微信可查：跟用户 confirm 同一口径，pending 直接视为已付，再走标准发货
    order.status = 'paid';
    order.paidAt = Date.now();
    saveXpayOrders();
  } else {
    if (!xpayResolveOpenid(order)) return res.status(400).json({ error: '这笔单没存 openid，用户也没绑微信，微信侧无法核实' });
    let q;
    try { q = await xpayQueryOrder(order, 0); }
    catch (e) { return res.status(502).json({ error: '查单失败：' + (e && e.message || e) }); }
    const od = q && q.order;
    const st = od ? Number(od.status) : -1;
    if (!q || q.errcode !== 0 || ![2, 3, 4].includes(st)) {
      return res.status(400).json({ error: '微信侧不是已支付状态（status=' + st + (q && q.errcode ? ' errcode=' + q.errcode : '') + '），不能发货' });
    }
    order.status = 'paid';
    order.paidAt = Number(od.paid_time) > 0 ? Number(od.paid_time) * 1000 : Date.now();
    order.wxOrderId = od.wx_order_id || od.wxpay_order_id || '';
    saveXpayOrders();
  }
  const d = xpayDeliverOrder(order);
  if (d.ok === false) return res.status(502).json({ error: '核实通过但发货失败：' + (d.error || '') + '（单子留在 paid 态，可重试）', status: order.status });
  res.json({ ok: true, status: order.status });
});
app.post('/api/admin/xpay-orders/refund', requireOwner, async (req, res) => {
  const order = xpayOrders.find(o => o.outTradeNo === String((req.body || {}).outTradeNo || ''));
  if (!order) return res.status(404).json({ error: '找不到这笔订单' });
  if (order.status === 'refunded') return res.status(400).json({ error: '这笔单已经退过款了' });
  const wasDelivered = order.status === 'delivered';
  if (!['paid', 'delivered'].includes(order.status) && !XPAY_CONF.mock) {
    return res.status(400).json({ error: '只有已支付 / 已发货的单能退款，当前状态 ' + order.status + '（pending 说明钱还没付）' });
  }
  if (XPAY_CONF.mock) {
    order.status = 'refunded';
    order.refundOrderId = 'mock-r' + Date.now().toString(36);
    order.refundedAt = Date.now();
    saveXpayOrders();
    try { affiliateApi.voidForOrder(order.outTradeNo); } catch (e) { console.error('[affiliate] 作废返现失败：' + e.message); }
    return res.json({ ok: true, refundOrderId: order.refundOrderId, deductedLamps: 0, note: 'mock 模式：只改了本地状态，没调微信' });
  }
  if (!xpayResolveOpenid(order)) return res.status(400).json({ error: '这笔单没存 openid，用户也没绑微信，微信侧无法定位订单' });
  // 1) 查单：确认微信侧可退 + 拿 left_fee（以微信为准，不信任本地数字）
  let q;
  try { q = await xpayQueryOrder(order, 0); }
  catch (e) { return res.status(502).json({ error: '查单失败：' + (e && e.message || e) }); }
  const od = q && q.order;
  const st = od ? Number(od.status) : -1;
  if (!q || q.errcode !== 0 || ![2, 3, 4].includes(st)) {
    return res.status(400).json({ error: '微信侧不是已支付状态（status=' + st + (q && q.errcode ? ' errcode=' + q.errcode : '') + '），不能退' });
  }
  // 苹果内购（order_type 7）的钱由苹果代收，微信明确不允许开发者发起退款（690000020）——
  // 只能买家自己向 Apple 申请（设置→Apple ID→购买记录→报告问题，或 reportaproblem.apple.com），
  // 苹果批准后微信侧订单状态会自动变成退款态，这里再人工把本地标记成 refunded 并扣回灯火。
  if (Number(od.order_type) === 7) {
    return res.status(400).json({
      error: '这笔是 iOS 苹果内购（App Store）订单，钱由苹果代收，开发者无权退款（微信错误码 690000020）。',
      hint: '让付款人自己在 iPhone 上申请：设置 → Apple ID → 媒体与购买项目 → 账户 → 购买记录 → 找到这笔 → 报告问题 → 请求退款（或电脑登录 reportaproblem.apple.com）。苹果批准退款后告诉我，我这边把订单标成已退款并扣回灯火。'
    });
  }
  const leftFee = Number(od.left_fee);
  if (!leftFee || leftFee <= 0) return res.status(400).json({ error: '微信侧剩余可退金额为 0（可能已退款），不能重复退' });
  // 2) 发起退款（refund_reason 5=其他原因，req_from 2=用户自己发起流程）
  const refundOrderId = 'r' + Date.now().toString(36) + crypto.randomBytes(4).toString('hex');
  let rf = await xpayRefundCall(order, 0, refundOrderId, leftFee);
  if (rf && rf.errcode === 268490002) {
    const body = JSON.stringify({
      openid: String(order.openid || ''), env: 0, order_id: String(order.outTradeNo || ''),
      refund_order_id: refundOrderId, left_fee: leftFee, refund_fee: leftFee,
      biz_meta: 'dm-admin-refund', refund_reason: '5', req_from: '2'
    });
    const token = await xpayAccessToken();
    const sig = xpayPaySig('/xpay/refund_order', body, XPAY_CONF.appKey);
    rf = await fetch('https://api.weixin.qq.com/xpay/refund_order?access_token=' + encodeURIComponent(token) + '&pay_sig=' + encodeURIComponent(sig), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal: AbortSignal.timeout(12000)
    }).then(r => r.json()).catch(() => ({}));
  }
  if (!rf || rf.errcode !== 0) return res.status(502).json({ error: '退款发起失败（' + (rf && rf.errcode) + ' ' + ((rf && rf.errmsg) || '') + '）' });
  // 3) 落账：状态改 refunded；已发货的灯火包扣回灯火
  order.status = 'refunded';
  order.refundOrderId = rf.refund_order_id || refundOrderId;
  order.refundWxOrderId = rf.refund_wx_order_id || '';
  order.refundedAt = Date.now();
  delete order.lastError;
  let deducted = 0;
  if (wasDelivered && order.kind === 'lamp') {
    deducted = Math.max(0, Math.floor(Number(order.lamps) || 0));
    if (deducted) addPoints(order.uid, -deducted, 'admin');
  }
  try { affiliateApi.voidForOrder(order.outTradeNo); } catch (e) { console.error('[affiliate] 作废返现失败：' + e.message); }
  saveXpayOrders();
  addNotice(order.uid, {
    kind: 'points',
    title: '订单已退款',
    text: `你的微信支付订单 ${order.outTradeNo}（¥${(order.priceFen / 100).toFixed(2)}）已由站长退款，钱会原路退回你的微信。${deducted ? `同时扣回了这笔订单发放的 ${deducted} 盏灯火。` : ''}`
  });
  res.json({
    ok: true, refundOrderId: order.refundOrderId, deductedLamps: deducted,
    note: wasDelivered && order.kind !== 'lamp' ? '曝光投放不会自动撤下，请到投放列表手动处理' : ''
  });
});

// ================= 灯火包 · PC 扫码购买中转（2026-11-23） =================
// 微信虚拟支付没有网页下单口（requestVirtualPayment 只在小程序里），网页端「灯火包」区
// 只出一张带参数的小程序码，购买动作回到手机：扫码 → 自动定位到对应包 → 小程序内支付。
//   ① 网页 POST /api/xpay/scanbuy/start {productId} → 一次性 ticket（绑 uid + 商品，5 分钟）
//      → getwxacodeunlimit(scene=ticket, page=pages/lampbuy/index) → base64 码
//   ② 手机扫码进小程序 lampbuy 页（灯火包独立货架页，认领后自动弹对应包的购买确认） → POST /api/xpay/scanbuy/claim {ticket}
//      → 核对扫码账号就是出码账号 → 返回 productId，页面自动选中灯火包拉起支付
//   ③ 网页轮询 GET /api/xpay/scanbuy/poll/:ticket → 出码之后 delivered 的 lamp 单 → ok + lamps
// 复用微信扫码登录（/api/auth/wxscan/*）的同款 ticket + 轮询模式；码与登录码一样是普通小程序码。
const XPAY_SCAN_TTL = 5 * 60e3;
const xpayScanTickets = new Map();   // ticket -> { uid, productId, createdAt, status }
function xpayScanCleanup() {
  const now = Date.now();
  for (const [t, s] of xpayScanTickets) if (now - s.createdAt > XPAY_SCAN_TTL) xpayScanTickets.delete(t);
}
app.post('/api/xpay/scanbuy/start', async (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!XPAY_ENABLED) return res.status(400).json({ error: '虚拟支付还没开通' });
  if (!xpayAllows(user)) return res.status(403).json({ error: '现金直购暂未开放' });
  if (!rateLimit('xscan:' + user.id, 12, 60000)) return res.status(429).json({ error: '操作太频繁，稍等一下' });
  const g = xpayGoodOf((req.body || {}).productId);
  if (!g || g.kind !== 'lamp') return res.status(400).json({ error: '没有这个灯火包' });
  xpayScanCleanup();
  const ticket = crypto.randomBytes(12).toString('hex');
  xpayScanTickets.set(ticket, { uid: user.id, productId: g.id, createdAt: Date.now(), status: 'pending' });
  try {
    // 本地没配微信 / mock 模式：不出真码，给占位图（UI 与轮询流程可测，扫不了）
    if (XPAY_CONF.mock || WECHAT_CONF.mock) {
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="280" height="280" viewBox="0 0 280 280"><rect width="280" height="280" fill="#fff"/><rect x="8" y="8" width="264" height="264" fill="none" stroke="#ef9f27" stroke-width="4" stroke-dasharray="10 6"/><text x="140" y="132" text-anchor="middle" font-family="sans-serif" font-size="14" fill="#854f0b">MOCK 灯火包码</text><text x="140" y="156" text-anchor="middle" font-family="monospace" font-size="11" fill="#999">${g.id}</text></svg>`;
      return res.json({ ticket, qr: 'data:image/svg+xml;utf8,' + encodeURIComponent(svg), expiresIn: XPAY_SCAN_TTL / 1000, mock: true });
    }
    const buf = await wxGetUnlimited({ scene: ticket, page: 'pages/lampbuy/index', check_path: false });
    res.json({ ticket, qr: 'data:image/png;base64,' + buf.toString('base64'), expiresIn: XPAY_SCAN_TTL / 1000 });
  } catch (err) {
    xpayScanTickets.delete(ticket);
    res.status(502).json({ error: err.message || '生成二维码失败，请稍后再试' });
  }
});
// 手机扫码进来认领：把 ticket 换回 productId。扫码账号必须就是出码账号 ——
// 不同账号付了钱灯火会进手机那个号，电脑端还傻等不到账，宁可先拦下说明清楚。
app.post('/api/xpay/scanbuy/claim', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!xpayAllows(user)) return res.status(403).json({ error: '现金直购暂未开放' });
  xpayScanCleanup();
  const ticket = String((req.body || {}).ticket || '').trim();
  const t = xpayScanTickets.get(ticket);
  if (!t) return res.status(404).json({ error: '购买请求不存在或已过期，请在电脑上刷新二维码', expired: true });
  if (t.uid !== user.id) return res.status(403).json({ error: '这个码属于电脑上登录的另一个账号。请先在小程序「我的 → 设置」退出登录，重新登录同一个账号再扫码' });
  const g = xpayGoodOf(t.productId);
  if (!g || g.kind !== 'lamp') return res.status(404).json({ error: '这个灯火包已经下架' });
  t.status = 'claimed';
  res.json({ ok: true, productId: g.id, name: g.name, priceFen: g.priceFen, lamps: g.lamps });
});
// 网页轮询：只认出码之后 delivered 的 lamp 单（出码前买过的不算，避免旧单误报「到账了」）。
// 未登录 / ticket 不属于当前用户一律回 pending：不泄露 ticket 是否存在，轮询也不会炸。
app.get('/api/xpay/scanbuy/poll/:ticket', (req, res) => {
  const user = currentUser(req);
  xpayScanCleanup();
  const key = String(req.params.ticket || '');
  const t = xpayScanTickets.get(key);
  if (!t || !user || t.uid !== user.id) return res.json({ status: 'pending' });
  // 严格时间界：只认出码之后 delivered 的单（出码前刚在小程序买过的不算，同进程时钟无容差必要）
  const delivered = xpayOrders
    .filter(o => o.uid === user.id && o.kind === 'lamp' && o.status === 'delivered' && (o.deliveredAt || 0) > t.createdAt);
  if (delivered.length) {
    const lamps = delivered.reduce((n, o) => n + (Math.max(0, o.lamps) || 0), 0);
    xpayScanTickets.delete(key);
    // points 直接给站内当前余额（最权威），前端拿到就能刷顶部徽章，不用再猜
    return res.json({ status: 'ok', lamps, points: shareStatsOf(user.id).points, productId: t.productId });
  }
  res.json({ status: Date.now() - t.createdAt > XPAY_SCAN_TTL ? 'expired' : 'pending' });
});

// 微信「发货推送」入口（MP 后台消息推送 URL 填这里）：收到推送也不直接信，走同一条查单核实链路。
// 报文可能是加密 JSON/XML，这里只做宽容解析提单号；认不出就照常回 ErrCode 0 防止平台无限重试，
// 漏掉的由前端 confirm 与查单兜底补发。
app.post('/api/xpay/deliver', (req, res) => {
  const b = req.body || {};
  const no = String(b.OutTradeNo || b.out_trade_no || (b.WeChatPayInfo && (b.WeChatPayInfo.OutTradeNo || b.WeChatPayInfo.out_trade_no)) || '').trim();
  if (no) {
    const order = xpayOrders.find(o => o.outTradeNo === no);
    if (order && order.status === 'pending') {
      // 推送意味着钱大概率到了：标记 paid，真正的核实交给 confirm / 查单链路
      order.status = 'paid';
      order.paidAt = Date.now();
      saveXpayOrders();
    }
    if (order) xpayDeliverOrder(order);
  } else {
    console.log('[xpay] 收到无法解析的发货推送，字段：' + Object.keys(b).join(','));
  }
  res.json({ ErrCode: 0, ErrMsg: 'ok' });
});

// 消息推送统一入口的分发：MP 后台只有一个消息推送 URL，xpay_* 事件（发货 / 代币 / 退款推送）
// 和客服消息都从这里进来。识别出 xpay 事件走发货链路，别落进客服会话
// （xpay 推送的 FromUserName 固定是微信官方 openid，落进 kfRecord 会建出假会话）。
function xpayHandlePushEvent(m) {
  const ev = String((m && m.Event) || '');
  const no = String((m && (m.OutTradeNo || m.out_trade_no)) || '').trim();
  if (!no) return logLine('error.log', '[xpay] 推送 ' + (ev || '?') + ' 无单号，字段：' + Object.keys(m || {}).join(','));
  const order = xpayOrders.find(o => o.outTradeNo === no);
  if (!order) return logLine('error.log', '[xpay] 推送 ' + (ev || '?') + ' 找不到订单 ' + no);
  if (/refund/i.test(ev)) return;   // 退款推送不改发货状态，退款口径走人工 / 查单链路
  if (order.status === 'pending') {
    // 推送意味着钱大概率到了：标记 paid，真正的核实交给 confirm / 查单链路
    order.status = 'paid';
    order.paidAt = Date.now();
    saveXpayOrders();
  }
  xpayDeliverOrder(order);
}


// 站内搜索命中哪些字段、各值多少分。
// 之前只匹配「标题 / 作者账号 / 简介 / 分类」，直接导致三类搜不到：
//   · 形态名（搜「小程序」「Web」「iOS」全 0，站里明明有）
//   · 作者昵称（作品存的是账号名，用户改了昵称就搜不到自己）
//   · 链接域名（想找某个网站上的作品，只能整串网址）
// 权重只影响相关度排序：越「像名字」的字段越靠前。
function searchHostOf(u) {
  try { return new URL(String(u || '')).hostname.replace(/^www\./, ''); } catch { return ''; }
}
// 概念扩展词表（2026-12-07「轻量语义搜索」）：零依赖、纯 JS，不引向量库。
// 键 = 用户口语里的概念，值 = 站内作品真正会标的词（要能被 SEARCH_FIELDS 命中）。
// 只在 strict/容错/滑窗全零结果时启用，命中的是「近似相关」，前端会提示「按同类词为你找到」。
// 为什么不做全：只收高频、歧义小的概念；泛词（工具/助手/生成）不收，否则一搜一大片全是噪音。
const SEARCH_EXPAND = {
  '排版': ['公众号', 'markdown', '编辑器', '写作'],
  '公众号': ['排版', 'markdown', '写作', '微信'],
  '记账': ['财务', '账单', '理财', '记账本'],
  '理财': ['记账', '财务', '投资', '基金'],
  '待办': ['todo', '任务', '清单', '效率'],
  '任务管理': ['todo', '待办', '清单', '效率'],
  '笔记': ['知识库', 'markdown', '写作', '文档'],
  '知识库': ['笔记', '文档', 'wiki', 'markdown'],
  '画图': ['绘画', 'AI绘画', '生图', '绘图'],
  '绘画': ['画图', 'AI绘画', '生图', '绘图'],
  '生图': ['绘画', '画图', 'AI绘画', '绘图'],
  '简历': ['求职', '面试', '招聘'],
  '面试': ['求职', '简历', '题库'],
  '刷题': ['题库', '面试', '刷题'],
  '翻译': ['语言', '英语', '词典'],
  'PDF': ['文档', '阅读器', '转换'],
  '相册': ['照片', '图库', '图片管理'],
  '密码': ['加密', '密钥', '安全'],
  '番茄钟': ['专注', '计时', '时间管理'],
  '专注': ['番茄钟', '计时', '时间管理'],
  '小程序': ['微信', '小程序'],
  '网站': ['网页', 'web', '建站'],
  'chatbot': ['对话', '聊天', 'AI'],
  '客服': ['对话', '聊天', '机器人']
};

// 2026-12-08「某软件的替代品」对照：搜 Snipaste 这类具体软件名的人，要的是同类自制工具，
// 不是分类+形态两轴里的某一格。映射只收有明确文本证据的条目（作者介绍里点名对标），
// 不能拿同义词表硬凑——实测「Snipaste→截图」会把跑步游戏、取件码一起捞进来。
// 这张表很小，随进程加载；站长改 data/alternatives.json 后重启生效（与 data 内存缓存口径一致）。
const ALTERNATIVES = readJSON('alternatives.json', []);
const altNamesOf = a => [a.name, ...(Array.isArray(a.aliases) ? a.aliases : [])]
  .map(x => normSearchText(x)).filter(Boolean);
function altMatchOf(q) {
  const nq = normSearchText(q);
  if (!nq) return null;
  return ALTERNATIVES.find(a => altNamesOf(a).some(n => {
    // 英文/数字别名按完整词匹配，别让 "PS" 蒙到 "api"；中文名按包含匹配。
    if (/^[a-z0-9]+$/.test(n)) {
      const word = n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp('(^|[^a-z0-9])' + word + '([^a-z0-9]|$)').test(nq);
    }
    return nq.indexOf(n) >= 0;
  })) || null;
}
function altViewOf(a, allVisible, user) {
  if (!a) return null;
  const byId = new Map(allVisible.map(w => [w.id, w]));
  const works = (Array.isArray(a.works) ? a.works : []).map(x => {
    const w = byId.get(x.id);
    if (!w) return null;
    const p = publicWork(w, user);
    return {
      id: p.id, title: p.title, titleTag: p.titleTag, positioning: p.positioning,
      diff: p.diff, types: p.types, openSource: p.openSource === true,
      paid: p.paid === true, thumb: p.thumb || p.image, why: String(x.why || '')
    };
  }).filter(Boolean);
  if (!works.length) return null;
  return {
    slug: String(a.slug || ''), name: String(a.name || ''), desc: String(a.desc || ''), works,
    // 只有 2 件以上才给独立可收录页：单件页太薄，站点此前被判过「规模化低价值内容」。
    hasPage: works.length >= 2,
    url: '/alt/' + encodeURIComponent(a.slug || '')
  };
}

const SEARCH_FIELDS = [
  [w => w.title, 8],
  // 关键词＝作者自己标的搜索词（也是「搜关键词能搜到作品」的那条路），仅次于标题
  [w => keyWordsOf(w).join(' '), 6],
  [w => [w.author, displayNameOf(w.author), w.authorReal].join(' '), 6],
  // 现役分类名：只认作品当前分类，不再把「旧分类别名」灌进每件作品的搜索文本。
  // 2026-12-21 站长截图：搜「联盟营销」出 210 件，除 2 件真相关全是职场办公作品 ——
  // 别名表里「职场办公」挂着「广告联盟」，整类作品都因此能被「联盟」命中；
  // 同理「记账」命中别名「记账工具」带出整类职场办公、「图片处理」命中 7 个分类的别名。
  // 旧分类名还能靠标题/关键词/标签语里的真实文本命中，比整类兜底准确得多。
  [w => catsOf(w).join(' '), 5],
  [w => typesOf(w).join(' '), 5],
  // 卡片标题后那句标签语：「商汤做的 AI 短剧工具，一键出片」里的「短剧」只在这里出现。
  // 权重压到与分类同级 —— 它是营销语，不能盖过作品名和作者自标关键词。
  [w => w.titleTag || '', 5],
  // 用户真会打的标签词：开源 / 付费 / 预告
  [w => [w.openSource === true ? '开源' : '', w.paid ? '付费 收费' : '', stageOf(w) === 'wip' ? '预告 开发中' : ''].join(' '), 3],
  [w => w.prompt, 2],
  [w => [searchHostOf(w.site), searchHostOf(w.link), w.repo].join(' '), 1]
];
// 打分本身在 search-rank.js（原文 / 全拼 / 声母 / 错字容错 × 匹配质量 × 长度惩罚），
// 这里只保留「哪些字段、各值多少分」这张表——字段是业务，公式是通用件。
// 用 rank() 而不是逐件 score()：容错要按「整批里这个词有没有命中过」来决定，
// 单件打分看不出这件事，所以前台列表和 SEO 的 /?q= 页都走 rank()。
const SEARCH = createSearcher({ fields: SEARCH_FIELDS });

// 搜索结果同分时的极轻兜底：点赞 + 收藏×2 取对数。
// 用对数是为了不让一件爆款压过「更匹配」的作品——它只在相关度完全相等时才起作用。
function heatTieBreak(w) {
  const n = (Number(w.likes) || 0) + (Number(w.favs) || 0) * 2;
  return n > 0 ? Math.log2(1 + n) : 0;
}

