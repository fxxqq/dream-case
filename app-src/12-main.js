async function init() {
  const wakeInteractive = () => ensureInteractiveSetups();
  window.addEventListener('pointerdown', wakeInteractive, { capture: true, once: true, passive: true });
  window.addEventListener('keydown', wakeInteractive, { capture: true, once: true });
  window.addEventListener('click', wakeInteractive, { capture: true, once: true });
  // 2026-12-23：上一轮已打开「下拉自动加载」的用户刷新后直接滚也要自动续页；
  // 首页的 scroll 监听挂在 setupHeader（首次交互才唤醒）里，这里替他们提前唤醒。
  if (zmAutoMoreOn() && zmPath() === '/') wakeInteractive();
  // 站头「中 / EN」切换（2026-12-03）：文案由 i18n.js 就地翻译，推荐顺序由各数据入口按语言重排。
  // 这里只负责让已经画好的列表重新走一遍——精选有签名缓存、发现页有会话缓存，不清就得刷新页面才生效。
  window.addEventListener('zmlangchange', () => {
    featuredSig = '';              // 逼 loadFeatured 重画（新顺序的签名和旧的不同）
    bootFeatUsed = false;
    bootFeatSkipFetch = false;
    discCache = {};                // 发现的专栏 + PC 池都重取，海外优先才进得来
    discLoaded = '';
    discPcPool = null;
    discPcPoolReady = false;
    discPcFullLoad = null;
    Object.keys(discShelfCache).forEach(k => { delete discShelfCache[k]; });   // 逛逛页货架：换语言重取（英文模式排序不同）
    if (zmIsFindPath()) {
      if (typeof discPcEnsureData === 'function') discPcEnsureData().then(() => {
        if (typeof discPcRenderList === 'function') discPcRenderList();
      }).catch(() => {});
      if (typeof loadDiscover === 'function') loadDiscover();
    } else {
      if (typeof loadFeatured === 'function') loadFeatured();
      // 首页列表：只在可见时重绘，别在别的页面发无用请求
      if ($('gallery') && $('gallery').offsetParent !== null && typeof loadWorks === 'function') loadWorks(true);
    }
  });
  // SEO 预渲染区块立刻移除（不等任何接口）：它顶在页面上几百像素，等数据回来才塌掉是最大的抖动源
  // 作品详情页 /w/ 除外（完整页面模式要展示它，route 里再处理）；编年史 /chronicle、作品规范 /rules、
  // 安装页 /install、邀请页 /invite、精选专栏 /column 整页靠它渲染，也保留
  // 注意：这里和 route() 里的 isStaticPage 是两份判断，改路由时两处要同步
  // /case/ 作品档案页（2026-12-04）：整页 SSR，给作者截图 / 嵌入用；漏了会被当垃圾删掉只剩空首页
  const keepSeo = zmPath().startsWith('/w/') || zmPath().startsWith('/case/') ||
    zmPath() === '/chronicle' || zmPath() === '/about' || zmPath() === '/rules' || zmPath() === '/install' || zmPath() === '/invite' ||
    zmPath() === '/ads' ||
    zmPath() === '/enterprise' ||   // 企业产品入驻页：同样整页 SSR
    zmPath() === '/app' ||          // App 下载页：整页 SSR，漏了会被当垃圾删掉
    zmPath() === '/open' ||
    zmPath() === '/data' ||          // 站点数据页（2026-12-28）：整页 SSR，漏了会被当垃圾删掉
    zmPath() === '/column' || zmPath().startsWith('/column/') ||
    zmPath() === '/en' || zmPath() === '/en/column' ||   // 英文面整页 SSR（2026-12-03），漏了会被当垃圾删掉
    zmPath() === '/alipay/pay' || zmPath() === '/alipay/return' ||   // 支付宝付款页 / 回跳页：整页 SSR，漏了会被当垃圾删掉
    zmPath() === '/waffo/pay' || zmPath() === '/waffo/return' ||   // Waffo 国际支付付款页 / 回跳页（2026-12-21）
    zmPath().startsWith('/rank/scene/') ||   // 场景作品榜落地页（2026-12-17）：整页 SSR，漏了会被当垃圾删掉只剩空首页
    zmPath() === '/stars';   // 每日之星档案页：整页 SSR，漏了会被当垃圾删掉只剩首页
  if (!keepSeo) removeSeoBlock();
  // 先按上次的登录态快照把右上角画出来（此刻首绘还没发生，视觉上零跳变），
  // 再等 /api/me 校准；顺手把「登录 / 注册」按钮的点击绑成事件委托（预置按钮也要能点）
  restoreMeSnapshot();
  // 2026-12-03：发布按钮归位——游客态没有快照（restoreMeSnapshot 直接 return），且首绘时胶囊/铃铛都还没挂，
  // 光靠「调一次」会在账户区后续两次重写（i18n 挂胶囊、renderAuthBox）后失效。
  // 改成 here 装 observer 盯 #authBox，每次重写都立刻归位到中/EN 右边、铃铛左边；
  // 首次也主动调一次（幂等）。关键：装在 init 同步段、不等首次交互——上次挂 wakeInteractive 才导致「点一下跳」。
  // 2026-12-12 拆包：mountPubIntoAuth 已挪进 bar 分包，包到齐再绑；observer 里走 window 引用，
  // 免得分包还没回来时每次 authBox 重写都抛 ReferenceError（靠 try 吞也照样刷控制台）。
  const pubGuard = function () { if (typeof window.mountPubIntoAuth === 'function') window.mountPubIntoAuth(); };
  ZMLazy.on('bar', 'mountPubIntoAuth');
  {
    const authEl = $('authBox');
    if (authEl && window.MutationObserver && !window.__pubWrapGuard) {
      window.__pubWrapGuard = new MutationObserver(() => { try { pubGuard(); } catch (e) { /* 归位失败不影响页面 */ } });
      window.__pubWrapGuard.observe(authEl, { childList: true });
    }
  }
  $('authBox').addEventListener('click', e => {
    if (e.target.closest('.auth-open')) { e.stopPropagation(); openAuth('login'); }
  });
  captureRef();   // 先处理分享归因：老的 ?ref= 或新 /r/<id> 路径带下来的 cookie，记下分享者并上报
  captureFr();    // 再处理 ?fr=：从 refStore 拿到分享者，渠道归因才带得上作者
  captureClaimToken();   // 匿名投稿进度页带来的 ?claimToken=：投稿人本人才能认领那个作品
  captureCodeClaim();    // 链接带来的 ?c=<暗号>（主链或详情页都行，兼容 ?claim=）：打开→确认→登录/注册后当场认领
  // 2026-12-17 详情页首屏减负（/w/:id 正文直出后）：页脚友链 / 站外灵感 / 站点统计 / 外宣平台清单
  // 都不是首屏内容，先等 load + 空闲再拉，把同域连接先留给详情评论、登录态与广告位。
  const workFirst = zmPath().startsWith('/w/');
  const idleRun = fn => {
    if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(fn, { timeout: 2500 });
    else setTimeout(fn, 1200);
  };
  const runSoon = fn => {
    if (document.readyState === 'complete') idleRun(fn);
    else window.addEventListener('load', () => idleRun(fn), { once: true });
  };
  const loadSiteChrome = () => {
    loadFooterFriends();  // 页脚友情链接（后台可配，空则不展示）
    loadLd246Ai();        // 站外灵感：链滴 AI 精选（未配 Token 时接口返回 enabled:false，函数直接退出）
    loadFooterStats();    // 页脚站点 PV/UV + 提交作品引导
  };
  // 2026-12-23 首屏提速：页脚友链（SSR 已直出）/ 链滴灵感 / 页脚统计都不在首屏，一律等 load + 空闲再拉，
  // 把首屏连接先留给 /api/discover、/api/featured 与卡片缩略图。
  runSoon(loadSiteChrome);
  setupFooterBadgeTracking(); // 三枚固定徽章（含 12-08 补的 Product Hunt）的曝光/点击上报
  // 外宣指南平台清单：分包到了顺手预取，详情页点「外宣包」时不用等；详情页首屏也后置
  // 外宣指南平台清单：/api/platforms 与首屏无关（实测要 0.7s+），等 load + 空闲再预取；详情页点「外宣包」时再兜 ZMLazy.need
  runSoon(() => ZMLazy.on('grow', 'loadPlatforms'));
  // 支持 /?q=关键词 直接进入搜索结果（与站点搜索结构化数据一致）
  const q = (new URLSearchParams(location.search).get('q') || '').trim();
  if (q) {
    state.q = q;
    $('searchInput').value = q;
  }
  // 形态元数据只有几百字节，画卡片就要用，先等它；/api/me 带着收藏/认领/草稿，
  // 不挡首屏——先发起请求，route() 画完页面再等它，登录态相关的初始化随后补上。
  const hadUser = !!state.user;   // restoreMeSnapshot 画出来的快照态，用来判断要不要补刷详情
  const meReady = loadMe();
  await loadTypeMeta();
  // 首屏叠层卡：直接吃服务端直出的 BOOT.heroPool，无需等接口；窄屏时 CSS 已藏掉整块，
  // 这里仍会建 DOM 但不启动定时器（省电）。放在 route() 之前，切首页时卡片已经就位。
  // 2026-12-17：只有首页有这块；其它页（尤其 /w/ 详情直出）BOOT 没池子，以前会白拉
  // /api/hero/pool + /api/featured 再建一份藏着的 DOM。切回首页时 route() 会 restore/兜底补上。
  if (zmPath() === '/') setupHeroShowcase();
  // 先把当前页面画出来：该页自己的数据（榜单/列表/详情）立刻开始拉。
  // 原来这行在 6 个接口串行 await 的最后，/rank 要等 5 个来回才开始请求榜单，
  // 4G 节流下实测白等 2.6 秒，期间屏幕上还是首页——「换页总先加载首页」就是这么来的。
  route();
  setupQuickSearch();   // `/` 从首帧起可用，不必等第一次点击唤醒其它交互
  // 2026-12-04 首页右栏「酒馆最热」：容器是静态 HTML，画好就拉（pageshow 首次触发会再调一次，有并发标志合并）
  // 2026-12-23 首屏提速：右栏六路请求原来和 route() 里首屏列表请求同一刻发出，实测 2.4s 时同屏并发 19 个接口，
  // 把 /api/discover 挤到后面。错开 300ms：先让首屏列表请求出门，右栏容器是静态 HTML、稍后填充无感。
  if (zmPath() === '/') setTimeout(() => { loadHomeStar(); loadSiteStats(); loadHomeLive(); loadHomeHotUses(); loadHomeCollections(); loadHomeDailyTopics(); }, 300);   // 首页右栏与数据条：容器是静态 HTML，画好就拉（并发标志合并）
  // 登录态回来了，补画依赖用户的部分；直进详情页且身份跟快照不一致时按真实登录态刷新一次按钮
  await meReady;
  // 2026-12-02：直接打开 /promote 时 route() 可能跑在 /api/me 之前（没有本机快照），
  // 正文先画成了游客引导页；站头随后凭真实登录态刷新了，正文却没人重画，就出现「已登录还显示先登录」。
  if (zmPath() === '/promote' && !!state.user !== hadUser) ZMLazy.on('grow', 'loadRedeemPanel');
  // 2026-12-10 灯火小铺：直进 /lamp-shop 时 route() 可能跑在 /api/me 之前先画了游客引导，
  // 登录态回来后按真实身份补画商品卡（有本机快照且身份没变时不重复拉接口）。
  if (zmPath() === '/lamp-shop' && !!state.user !== hadUser) ZMLazy.on('grow', 'loadLampShop');
  // 「猜你喜欢」2026-12-12 从首屏撤掉（站长：这个位放猜的卡，点都不想点），
  // 挪到随便逛逛最前面几张，由 /api/discover 服务端直给，前端不再补卡。
  if (zmPath().startsWith('/w/') && !!state.user !== hadUser && !document.querySelector('main > #seoContent')) {
    openWork(decodeURIComponent(zmPath().slice(3)), false, { noTrack: true });
  }
  // 带着认领暗号 / 投稿凭据来的作者：先弹窗确认，再决定登录还是直接提交。
  // 以前已登录就静默提交，链接被转发时对方打开页面就替人把队列占了，所以一律先问一句。
  // 两种入口同屏只弹一个：暗号链接是「当场认领」，优先级高于投稿凭据。
  if (state.pendingCodeClaim) showCodeClaimPrompt();
  else if (state.pendingClaim) showClaimPrompt();
  // 未登录访客：顶部公告条（登录用户不展示，走铃铛）；详情页首屏不急需，等空闲再补
  if (workFirst) runSoon(loadGuestNotices); else loadGuestNotices();
  startNoticePoll();   // 有未读消息就点亮铃铛，之后每 60 秒补一次
  // 开页先拉一次站内消息点亮铃铛；「你有 N 条新消息」的弹窗交给 loadNotices 内部的指纹去重
  // 统一判断——同一批未读 / 被合并翻回未读的老消息不会再一开页就弹（2026-12-17 站长反馈）。
  if (state.user) loadNotices(true);
  claimPwaBonus();  // PWA（添加到主屏幕）里打开且已登录：一次性领 200 盏灯火
  // 剩下的都是「补齐类」元数据：分类、工具清单、广告位，并行拉，回来后再刷新依赖它们的面板
  // 2026-12-17 详情页：分类/工具清单只有首页筛选、榜单、投稿表单会用到，等 load 后空闲再补；
  // 广告位数据详情页那只 .ad-slot-detail 要用，仍立刻拉。
  if (workFirst) {
    await ensureAds();
    runSoon(() => {
      loadCategories();
      Promise.resolve(loadTools()).then(mountToolCards);
    });
  } else {
    await Promise.all([loadCategories(), loadTools(), ensureAds()]);
    // route() 在上一行之前就把首页列表拉完了，那时 state.tools 还是空的（工具卡只挂 0 条），
    // 数据回来列表不会自己重挂 → 首屏永远看不到工具卡。这里补挂一次（mountToolCards 自己会先清旧槽位，重复调安全）。
    mountToolCards();
  }
  // 分类/形态选项补齐后重绘榜单筛选栏（H5 重绘 tab 栏，PC 只补形态下拉的数字）
  if (zmPath() === '/rank') { if (isH5View()) renderRankFilterBarH5(); else renderRankTypePanel(); }
  ZMLazy.on('detail', 'setupEmojiFloatDismiss'); // 闲聊回应框的表情浮层：点外面/滚动时收起（全局只绑一次；函数在 detail 分包）
  fbRefreshDot();  // 反馈悬浮球：有站长回复没看就亮个小红点（异步，不挡首屏）
  setupInstall();
  ZMLazy.on('detail', 'setupWorkPrefetch');  // 作品详情 JSON 预取：load + 空闲后启动，首屏零抢占（函数在 detail 分包）
  afterLoadAuth();  // GitHub 授权回来的提示 + 补上登录前点的「投稿」
  if (new URLSearchParams(location.search).get('feedback') === '1') ensureInteractiveSetups();
  openAuthFromQuery();  // /?login=1 从独立页（勋章页等）跳回来：直接弹登录框
  // 本屏 hero 进场动画播完后记账：之后本标签页刷新不再重播（head 内联脚本读到标记就关动画）
  setTimeout(() => { try { sessionStorage.setItem('dm_hero_played', '1'); } catch { /* 隐私模式就算了 */ } }, 1500);
  // 造梦酒馆是独立页面，进入 /bar 时再初始化（见 route）
  // 本周精选：滚动/窗口变化时同步箭头状态
  $('featRow').addEventListener('scroll', updateFeatNav, { passive: true });
  window.addEventListener('resize', updateFeatNav);
  // route() 已经在上面（登录态就绪后）跑过了，这里不能再调一次：重复调 = 重复拉一遍榜单/列表
}

// ---------- 友情链接（页脚，后台「友情链接」配置） ----------
// 行尾固定挂「申请友链」入口（独立弹窗，后台审批）：一条友链都没有时
// 入口本身成了这一行的主角，所以 catch / 空列表也不能把整行藏掉。
// 2026-11-14 改两行制：站名一行（加粗深色）+ 一句话简介一行（12px 淡灰）。
// 以前站名和简介拼在同一个字符串里（"解压小站-解压小游戏在线合集"），条目之间又用「·」，
// 「-」「·」同一灰度同一字重，整行糊成一片，谁是谁分不清 —— 现在分栏靠留白，不靠符号。
// 2026-11-25 加「更多」：服务端判定「收录满 10 天 + 近 30 天来量 0」的友链（more:true），
// 主区只留活跃/新收录的，冷门条目收进折叠区。只折叠、不删除，点「更多 N」随时能翻出来。
// 同日二改：申请友链也挪进同一张网格（当最后一格），桌面一行 6 格，不再单独占右侧一列。
// 友链出站也拼 utm_source=zm94.com（2026-12-01）：/out 网关先给作品外链带上了来源标记，
// 站长要求友链同样带上 —— 装了 GA / 百度统计这类 utm 体系的友链站，能在自家后台认出
// 「这波流量来自造梦橱窗」，跟本站 refs 里的友链来量统计一外一内对上账。
// 在渲染时拼而不是改 /api/friends：申请友链弹窗的「已收录」比对、后台编辑表单都吃同一份数据，
// 接口保持原始 url 最稳，谁要拼谁自己拼。
// 护栏与 server.js 的 outUtmUrl 一致：文件直链 / 带签名参数（X-Amz-*、token、sig）/ apple
// 应用商店域不拼，已带 utm_source 的不覆盖（那是对方自己的渠道归因）。
function friendUtmUrl(url) {
  const raw = String(url || '').trim();
  if (!/^https?:\/\//i.test(raw)) return raw;
  try {
    const u = new URL(raw);
    if (/\.(exe|msi|dmg|pkg|apk|ipa|zip|rar|7z|tar|gz|deb|rpm|appimage|iso)$/i.test(u.pathname)) return raw;
    if (/(?:[?&])(?:x-amz-|token=|sig=|signature=|awsaccesskeyid=)/i.test(u.search)) return raw;
    const h = u.hostname.toLowerCase();
    if (h === 'apps.apple.com' || h === 'itunes.apple.com') return raw;
    if (u.searchParams.has('utm_source')) return raw;
    u.searchParams.set('utm_source', 'zm94.com');
    return u.toString();
  } catch { return raw; }
}
// 页脚三枚固定徽章（新趣集 / Product Hunt / CakeGrowth）的曝光与点击：
// 它们不是灯火投放单，单独打到 /api/footer-badge/track，后台「广告位」页能看数。
// Product Hunt 的徽章 12-07 上线时漏了 data-badge-track，12-08 补齐；埋点从补齐后才开始有数。
function trackFooterBadge(badge, type) {
  if (!badge) return;
  try {
    fetch('/api/footer-badge/track', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ badge, type }),
      keepalive: true
    }).catch(() => {});
  } catch (_) { /* 埋点失败不影响跳转 */ }
}
function setupFooterBadgeTracking() {
  const anchors = Array.from(document.querySelectorAll('[data-badge-track]'));
  if (!anchors.length) return;
  const counted = new Set();
  const imp = badge => {
    if (!badge || counted.has(badge)) return;
    counted.add(badge);
    trackFooterBadge(badge, 'imp');
  };
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver(entries => {
      entries.forEach(e => {
        if (!e.isIntersecting) return;
        imp(e.target.dataset.badgeTrack);
        io.unobserve(e.target);
      });
    }, { threshold: 0.5 });
    anchors.forEach(a => io.observe(a));
  } else {
    anchors.forEach(a => imp(a.dataset.badgeTrack));
  }
  anchors.forEach(a => a.addEventListener('click', () => trackFooterBadge(a.dataset.badgeTrack, 'click'), { passive: true }));
}
async function loadFooterFriends() {
  const box = $('footerFriends');
  if (!box) return;
  // 「＋」而不是「→」：点开的是站内弹窗，不是跳走；也让它在友链名单里一眼看出是个动作
  const applyBtn = '<button type="button" class="footer-link ff-apply" data-friend-apply="1">＋ 申请友链</button>';
  box.style.display = '';
  const itemHtml = f => {
    // desc 可空（老数据 / 站长没填）：没有就只显示站名，别留一行空白
    const desc = String(f.desc || '').trim();
    return '<a class="ff-item" href="' + escapeHtml(friendUtmUrl(f.url)) + '" target="_blank" rel="noopener nofollow">' +
      '<span class="ff-name">' + escapeHtml(f.name) + '</span>' +
      (desc ? '<span class="ff-desc">' + escapeHtml(desc) + '</span>' : '') +
      '</a>';
  };
  try {
    // 2026-12-18 站长：首页底部只展示「热门友链」，其余收进 /friends 独立页，
    // 别把 20 多条全铺在页脚。热门口径与 /friends 页一致，直接吃 board 接口的 group=hot
    // （近 30 天来访 >=3 或后台置顶），人数口径只在服务端算、不外露。
    const list = await (await fetch('/api/friends/board')).json();
    const hot = Array.isArray(list) ? list.filter(f => f.group === 'hot') : [];
    if (!hot.length) {
      box.innerHTML = '<span class="ff-label">热门友链</span><div class="ff-body"><div class="ff-list">' + applyBtn + '</div></div>';
      return;
    }
    // 「更多」改为跳 /friends 的站内链接，不再原地展开一大盒（页脚要的是清爽）。
    const moreLink = '<a class="ff-more" href="/friends" title="查看全部友链，按来访人数分热门 / 最新 / 更多">更多友链</a>';
    box.innerHTML = '<span class="ff-label">热门友链</span>' +
      '<div class="ff-body"><div class="ff-list">' + hot.map(itemHtml).join('') + moreLink + applyBtn + '</div></div>';
  } catch {
    // 列表拉不到就只展示申请入口，无害
    box.innerHTML = '<span class="ff-label">热门友链</span><div class="ff-body"><div class="ff-list">' + applyBtn + '</div></div>';
  }
}
// 「更多」开合走 document 委托：「关于本站」弹窗克隆的整块页脚里那份同样能点。
// 展开状态只在本节点上，不影响另一份（页脚 / 弹窗各自独立）。
document.addEventListener('click', e => {
  const btn = e.target.closest && e.target.closest('[data-friend-more]');
  if (!btn) return;
  const box = btn.closest('.footer-friends');
  const panel = box && box.querySelector('.ff-extra');
  if (!panel) return;
  const open = panel.hasAttribute('hidden');
  if (open) panel.removeAttribute('hidden'); else panel.setAttribute('hidden', '');
  btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  btn.classList.toggle('open', open);
});

// ---------- 申请友情链接弹窗 ----------
// 入口在页脚友链行（loadFooterFriends 渲染）；「关于本站」弹窗克隆的节点
// 也带 data-friend-apply，所以委托挂 document 级，克隆节点同样能开。
// 上次提交的申请只记在本机 localStorage：还在审核中就把内容填回去，改完再提交＝原地更新
// 那条申请（服务端认人：登录账号 / 同 IP / 联系方式），不重复占位。
// 没有「撤回申请」这回事 —— 用户 2026-11-08 拍板：只给编辑，不给取消审核的入口。
const FRIEND_LAST_KEY = 'dm_friend_last';
function readLastFriendApply() {
  try { return JSON.parse(localStorage.getItem(FRIEND_LAST_KEY) || 'null'); } catch { return null; }
}
function writeLastFriendApply(v) {
  try { v ? localStorage.setItem(FRIEND_LAST_KEY, JSON.stringify(v)) : localStorage.removeItem(FRIEND_LAST_KEY); } catch { /* 隐私模式无视 */ }
}
// 提交记录（不止最后一条）：本机每次提交都留档，最新在前，同一个站只留一条。
// 状态判定靠服务端：/api/friends/mine（审核中，认人口径同改申请）+ 公开 /api/friends（已收录）。
// 队列里查不到、友链里也没有的旧记录标「已结束」（被拒 / 被删都不可见，不给结论只给现状）。
const FRIEND_HIST_KEY = 'dm_friend_history';
// 友链网址归一：同站不同写法（协议 / www / 结尾斜杠）算同一条
function normFriendUrlClient(u) {
  try {
    const x = new URL(String(u));
    return x.hostname.replace(/^www\./, '').toLowerCase() + x.pathname.replace(/\/+$/, '');
  } catch { return String(u || '').trim().toLowerCase(); }
}
function readFriendHistory() {
  try { const a = JSON.parse(localStorage.getItem(FRIEND_HIST_KEY) || '[]'); return Array.isArray(a) ? a : []; } catch { return []; }
}
function addFriendHistory(entry) {
  try {
    const list = readFriendHistory().filter(h => normFriendUrlClient(h.url) !== normFriendUrlClient(entry.url));
    list.unshift(entry);
    localStorage.setItem(FRIEND_HIST_KEY, JSON.stringify(list.slice(0, 20)));
  } catch { /* 隐私模式就算了 */ }
}
function openFriendModal() {
  const mask = $('friendModal');
  if (!mask) return;
  // 联系方式只向未登录的人要：登录用户审批结果直接发站内私信（未登录收不到私信）
  const logged = !!(state.user && state.user.username);
  const box = mask.querySelector('#friendContactBox');
  if (box) box.style.display = logged ? 'none' : '';
  const form = mask.querySelector('#friendForm');
  const hint = mask.querySelector('#friendHint');
  // 填回上次提交的内容：只在表单是空的时候填，别盖掉用户正在打的字
  const last = readLastFriendApply();
  if (last && last.url && form && !form.url.value) {
    form.url.value = last.url;
    form.intro.value = last.intro || '';
    if (!logged && box && last.contact) form.contact.value = last.contact;
  }
  if (hint) {
    hint.textContent = last && last.url
      ? '上次提交过：改完内容再提交＝更新那条申请，不会重复排队'
      : (logged
        ? '提交后由站长人工审批，通过前不会出现在页脚；结果会发站内私信给你'
        : '未登录提交，请留一个联系方式接收审批结果；登录后提交可直接收站内私信');
  }
  showModal(mask);
  renderFriendHistory();   // 异步刷新「查看提交记录」入口：有记录才亮，拉完自行决定显隐
  setTimeout(() => { const i = mask.querySelector('input[name="url"]'); if (i) i.focus(); }, 60);
}
// 「查看提交记录」：服务端审核中的（其他设备提交的也能看到）+ 本机留档的旧提交，
// 拿公开友链表比对出「已收录」。点某一条把网址/简介/联系方式填回表单，接着改再提交＝原地更新。
async function renderFriendHistory() {
  const box = $('friendHistory'), btn = $('friendHistoryBtn');
  if (!box || !btn) return;
  let mine = [], listed = [];
  try {
    const [a, b] = await Promise.all([
      fetch('/api/friends/mine').then(r => r.ok ? r.json() : []).catch(() => []),
      fetch('/api/friends').then(r => r.ok ? r.json() : []).catch(() => [])
    ]);
    if (Array.isArray(a)) mine = a;
    if (Array.isArray(b)) listed = b;
  } catch { /* 拉不到就只靠本机留档 */ }
  const okBy = new Set(listed.map(f => normFriendUrlClient(f.url)));
  const seen = new Set();
  const rows = [];
  // 服务端在队列里的最权威（带站名 / 互链结果），先收；本机留档补上队列里查不到的旧提交
  for (const r of mine) {
    const k = normFriendUrlClient(r.url);
    if (seen.has(k)) continue;
    seen.add(k);
    rows.push({ url: r.url, name: r.name, intro: r.intro || '', at: r.updatedAt || r.createdAt, linkBack: r.linkBack === true, st: 'pending' });
  }
  for (const h of readFriendHistory()) {
    const k = normFriendUrlClient(h.url);
    if (seen.has(k)) continue;
    seen.add(k);
    rows.push({ url: h.url, name: '', intro: h.intro || '', at: h.at, st: okBy.has(k) ? 'listed' : 'done' });
  }
  if (!rows.length) { btn.style.display = 'none'; box.style.display = 'none'; return; }
  btn.style.display = '';
  const ST = {
    pending: ['审核中', '站长还没处理；点这条改内容再提交＝原地更新，不会重复排队'],
    listed:  ['已收录 ✓', '已经出现在页脚友链里了'],
    done:    ['已结束', '不在审核队列里，也没出现在页脚（可能没通过或已被处理）']
  };
  box.innerHTML = rows.map(r => {
    const [txt, tip] = ST[r.st];
    const name = String(r.name || '').trim() || String(r.url || '').replace(/^https?:\/\//, '').replace(/^www\./, '');
    return `<button type="button" class="fr-h-row" data-url="${escapeHtml(r.url)}" title="${escapeHtml(tip)}">` +
      `<span class="fr-h-name">${escapeHtml(name)}</span>` +
      (r.linkBack ? '<span class="fr-h-back" title="检测到你站上挂了造梦橱窗的链接">有回链</span>' : '') +
      `<span class="fr-h-st ${r.st}">${txt}</span>` +
      `<span class="fr-h-time">${escapeHtml(formatDate(r.at))}</span>` +
      '</button>';
  }).join('');
  // 点一条 = 填回表单接着改（只在对应输入框为空时填，别盖掉正在打的字）；收起列表
  box.querySelectorAll('.fr-h-row').forEach(node => {
    node.onclick = () => {
      const mask = $('friendModal'), form = $('friendForm');
      if (!mask || !form) return;
      const url = node.dataset.url || '';
      const rec = rows.find(r => r.url === url);
      const logged = !!(state.user && state.user.username);
      if (form && !form.url.value) form.url.value = url;
      if (rec && form.intro && !form.intro.value) form.intro.value = rec.intro || '';
      const box2 = mask.querySelector('#friendContactBox');
      const hist = readFriendHistory().find(h => normFriendUrlClient(h.url) === normFriendUrlClient(url));
      if (!logged && box2 && box2.style.display !== 'none' && form.contact && !form.contact.value) {
        form.contact.value = (hist && hist.contact) || '';
      }
      box.style.display = 'none';
      btn.textContent = '查看提交记录 ›';
      if (url) { form.url.focus(); }
    };
  });
}

function setupFriendApply() {
  const mask = $('friendModal'), form = $('friendForm');
  if (!mask || !form) return;
  document.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('[data-friend-apply]');
    if (!b) return;
    e.preventDefault();
    openFriendModal();
  });
  $('closeFriendModal').onclick = () => hideModal(mask);
  bindMaskClose(mask, () => hideModal(mask));
  // 「查看提交记录」折叠开关：展开时顺手再刷一次状态（审批可能刚有结果）
  const histBtn = $('friendHistoryBtn'), histBox = $('friendHistory');
  if (histBtn && histBox) {
    histBtn.onclick = () => {
      const open = histBox.style.display === 'none';
      if (open) renderFriendHistory();
      histBox.style.display = open ? '' : 'none';
      histBtn.textContent = open ? '收起提交记录 ⌃' : '查看提交记录 ›';
    };
  }
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const btn = $('friendSubmit');
    const url = form.url.value.trim();
    const intro = form.intro.value.trim();
    // 未登录（联系方式框露着）必须留联系方式，否则审批结果没处发
    const contactBox = mask.querySelector('#friendContactBox');
    const needContact = !!(contactBox && contactBox.style.display !== 'none');
    const contact = needContact ? form.contact.value.trim() : '';
    if (!url) { showToast('填一下网址', undefined, 'err'); return; }
    if (needContact && !contact) { showToast('留个联系方式，好把审批结果发给你', undefined, 'err'); return; }
    btn.disabled = true;
    const old = btn.textContent;
    btn.textContent = '提交中…';
    try {
      // 名称不带上去：服务端自己抓对方 <title> 解析，失败退回域名
      const res = await fetch('/api/friends/apply', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        // 联系方式只在未登录时带（登录用户结果走站内私信）
        body: JSON.stringify(needContact ? { url, intro, contact } : { url, intro })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        // 已经在友链列表里了：本机那条「上次提交」的记录也就没用了，清掉别下次又提示
        if (data.code === 'listed') writeLastFriendApply(null);
        throw new Error(data.error || '提交失败');
      }
      // 记住这次填的内容，下次打开弹窗能接着改（服务端只在同账号 / 同 IP / 同联系方式时认作编辑）
      const prev = readLastFriendApply();
      writeLastFriendApply({ url, intro, contact: contact || (prev && prev.contact) || '' });
      addFriendHistory({ url, intro, contact: contact || (prev && prev.contact) || '', at: new Date().toISOString() });
      form.reset();
      hideModal(mask);
      showToast(data.message || '已提交，等待站长审批');
    } catch (err) {
      showToast(err.message, undefined, 'err');
    } finally {
      btn.disabled = false;
      btn.textContent = old;
    }
  });
}

// 页脚站点统计：今日/累计 PV·UV（公开接口，无明细；提交引导头部已有，页脚不再重复）
async function loadFooterStats() {
  const el = $('footerStats');
  if (!el) return;
  try {
    const s = await (await fetch('/api/site-stats')).json();
    const fmt = n => (n || 0).toLocaleString('en-US');   // 千分位：3994 → 3,994，大数字更好读
    // 编年史入口挂在「已运营 N 天」上：语义天然贴合（天数→这一路怎么长起来的），也比埋在「参与」链接堆里好找
    el.innerHTML =
      `<a class="fs-item fs-link" href="/chronicle" title="造梦橱窗大事记：这一路是怎么长起来的">` +
        (s.runDays
          ? `已运营 <b>${s.runDays}</b> 天${s.launchDate ? `（${s.launchDate} 起）` : ''}<span class="fs-chron">· 造梦编年史 ↗</span>`
          : `造梦编年史 ↗`) +
      `</a>` +
      // 竖线把两块数据隔开：编年史 | 访问数据。双端累计并入「访问数据」组，不另起一块，
      // 免得和右边分渠道的「累计 X 人」并列让人分不清；ⓘ 仍挂在 .fs-label 后面
      `<span class="fs-sep" aria-hidden="true"></span>` +
      `<span class="fs-item"><span class="fs-tag fs-label">${ic('bars', 12)}访问数据</span>双端累计 <b>${fmt(s.totalUv)}</b> 人<span class="fs-dot">·</span><span class="fs-tag">网页</span>今日 <b>${fmt(s.pvToday)}</b> 次 / <b>${fmt(s.uvToday)}</b> 人<span class="fs-dot">·</span>累计 <b>${fmt(s.pv)}</b> 次 / <b>${fmt(s.uv)}</b> 人</span>` +
      `<span class="fs-sep" aria-hidden="true"></span>` +
      // 2026-12-28 站长公开「站点数据」页（/data）：页脚访问数据旁直接挂入口，让人能点进去看近 30 天每天的 PV/UV/新增创作者
      `<a class="fs-item fs-link" href="/data" title="最近 30 天每天的访问次数、访客人数与新增创作者">近 30 天数据 →</a>` +
      `<span class="fs-sep" aria-hidden="true"></span>` +
      // 小程序渠道单独一组（接口里 mini* 与上面网页口径分开算）；「小程序」三个字点了开小程序弹窗
      `<span class="fs-item"><span class="fs-tag fs-mini" title="点开看看本站小程序">小程序</span>今日 <b>${fmt(s.miniPvToday)}</b> 次 / <b>${fmt(s.miniUvToday)}</b> 人<span class="fs-dot">·</span>累计 <b>${fmt(s.miniPv)}</b> 次 / <b>${fmt(s.miniUv)}</b> 人</span>`;
    // 「小程序」三个字 → 打开小程序码弹窗（与页脚「小程序版体验更佳」同一个 #miniModal）
    el.querySelectorAll('.fs-mini').forEach(node => {
      node.onclick = () => { const m = $('miniModal'); if (m) showModal(m); };
    });
    // ⓘ 圆圈感叹号挂在「访问数据」组标签后面（2026-11-10 晚用户拍板：从组末尾挪到标签后，
    //   先亮「这是访问数据 + 点这里看口径」，再进具体数字）。说明面板（.fs-pop）是 hover 浮层：绝对定位在 ⓘ 正上方，
    //   不占文档流、不推页脚内容（2026-11-10 用户明确要求回到 hover 提示形态，不要占流展开块）。
    //   开合逻辑走 document 委托（bindFsInfoToggle），「关于本站」弹窗克隆出来的节点也能响应。
    const fsInfoHtml = ` <span class="fs-info" tabindex="0" role="button" aria-expanded="false" aria-label="统计规则与防刷说明">${ic('info', 14)}</span>`;
    // 面板文案（2026-12-01 站长反馈「太长了」）：原来 5 组 12 行，浮层在页脚上方铺成一大片，
    // 读者看到数字只会想问「次和人有啥区别」，其余都是细则。压成 4 组 8 行：
    //   「怎么认人」并进「怎么算的」（同一件事的两面）；防刷里的排除名单提上来跟爬虫并一句；
    //   原始数那两行由「网页：今日…」改成「网页 今天…·累计…」省掉重复的顿号与括号。
    // 事实一条没删：认人三条口径、50 次上限、分渠道不合并、双端去重、换浏览器/设备算新人、原始数四对数字都还在。
    const fsPopHtml =
      `<span class="fs-pop" role="note">` +
        `<b>怎么算的</b>` +
        `<span>「次」= 访问次数，反复打开累加；「人」= 访客数，同一个人一天只算 1 个。</span>` +
        // 认人规则：说清「人」怎么去重，读者才知道数字为什么比想象的低/高。
        // 与后端一致：登录按账号 u:<id>；网页未登录按 dm_vid（localStorage，12-01 起不再按 IP）；小程序按本机 deviceId。
        // 2026-12-08 修正旧文案：换网络不算新访客，清掉站点数据或换浏览器才算；原文会让读者以为切 4G 就换人。
        `<span>认人：登录按账号；网页未登录按浏览器标识（换网络不变，清缓存或换浏览器算新访客）；小程序按本机设备。</span>` +
        // 「回头率」不公开晒（2026-11-19 站长拍板撤掉）：口径是「活跃用户里注册早于当天的占比」，
        // 新注册少时天然偏高，读者会误读成「N% 的人回头又来看站」，解释成本大于展示价值
        `<b>防刷</b>` +
        `<span>爬虫、脚本、站长排除名单都不算；同一访客一天最多计 50 次访问。</span>` +
        `<span>网页与小程序分渠道统计，互不合并。</span>` +
        // 双端累计的过滤规则：用大白话讲，别再堆 u:/d:/ip: 这种内部字段
        // 2026-12-08 同上：「换 IP 算新访客」也是 12-01 前的口径，网页换 IP 不再换人。
        `<b>双端累计</b>` +
        `<span>网页 + 小程序合并去重，一个人只算 1 个，从开站算到今天；未登录时网页换浏览器/清缓存、小程序换设备才算新访客。</span>` +
        // 不去重的原始数（2026-11-18 用户要求补上）：上面主行的「次」做过单日上限 + 排除名单扣减，
        // 这里给出没扣过的原始计数，网页/小程序都带上，读者能对出「扣掉了多少」。
        (s.pvRaw != null
          ? `<b>原始数（不去重、不扣名单）</b>` +
            `<span>网页 今天 ${fmt(s.pvTodayRaw)} 次 / ${fmt(s.uvTodayRaw)} 人 · 累计 ${fmt(s.pvRaw)} 次 / ${fmt(s.uvRaw)} 人</span>` +
            `<span>小程序 今天 ${fmt(s.miniPvTodayRaw)} 次 / ${fmt(s.miniUvTodayRaw)} 人 · 累计 ${fmt(s.miniPvRaw)} 次 / ${fmt(s.miniUvRaw)} 人</span>`
          : '') +
      `</span>`;
    // 挂在「访问数据」组标签（.fs-label）后面：紧跟组名、在「网页」角标之前。
    //   注意别用 querySelector('.fs-item')——第一个 .fs-item 是「已运营 N 天」那条编年史 <a>，
    //   ⓘ 掉进去会变成链接触发跳转；用 .fs-label 反查它所在的 span 才是「访问数据」组。
    const label = el.querySelector('.fs-label');
    if (label && !label.parentElement.querySelector('.fs-info')) {
      label.insertAdjacentHTML('afterend', fsInfoHtml);
      // 浮层挂在 .footer-meta 里、数据行之后（定位锚点是 .footer-meta，见 style.css）
      el.insertAdjacentHTML('afterend', fsPopHtml);
    }
    // 2026-12-23 站长定：右栏「站点数据」卡片下掉，站点数据入口收回页脚数据行（就在页面底部）——
    // 这里不再挂 body.has-ops-card，桌面端页脚那行数据与 ⓘ 自动恢复显示，口径仍走同一份 /api/site-stats。
    el.style.display = '';
  } catch {
    // 统计拉不到也不能把编年史入口一起弄丢（它现在只挂在这一行上）
    el.innerHTML = `<a class="fs-item fs-link" href="/chronicle">造梦编年史 ↗</a>`;
    el.style.display = '';
  }
}

// ⓘ 说明浮层的开合：鼠标 hover 弹出（2026-11-10 用户要求回到 hover 提示的形态），
//   触屏点按、键盘 Enter/Space 同效，点页面其他地方或焦点移开就收起。
//   浮层是绝对定位的（.fs-pop），不占文档流 —— 早期「占流展开」会推动页脚、指针下的元素换来换去而闪跳，
//   现在没有这个问题，hover 才敢用。
//   全走 document 委托：「关于本站」弹窗克隆出来的节点也能响应，不用重复绑定。
(function bindFsInfoToggle() {
  if (window.__fsInfoBound) return;
  window.__fsInfoBound = true;
  // 只有真 hover 设备（鼠标/触控板）走 hover；触屏靠点击，否则 tap 的 mouseover + click 会互相抵消
  const canHover = !!(window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine)').matches);
  let closeTimer = 0;
  const popOf = info => {
    // 2026-12-14：ⓘ 现在有两处宿主——页脚 .footer-meta 与首页右栏 .home-ops-card（见 loadFooterStats）
    const host = info.closest('.footer-meta, .home-ops-card');
    return host ? host.querySelector('.fs-pop') : null;
  };
  // 浮层默认贴左，这里按 ⓘ 的实际位置把卡片摆到图标正上方，小三角用 --fs-caret-x 指回图标，
  // 不至于「弹出来一大块不知道在说谁」。2026-12-14：水平改为按视口夹取（右栏卡贴着屏幕右缘，
  // 按宿主宽度夹会把 336px 浮层顶出屏幕），垂直按图标真实 top 算（宿主可能是整张卡，高度不同）。
  const placePop = (info, pop) => {
    const host = pop.parentElement;      // 定位宿主：.footer-meta 或 .home-ops-card（position: relative）
    if (!host) return;
    const hr = host.getBoundingClientRect(), ir = info.getBoundingClientRect();
    const w = pop.offsetWidth || 336, h = pop.offsetHeight || 0;
    const centerAbs = ir.left + ir.width / 2;
    const leftAbs = Math.max(8, Math.min(centerAbs - w / 2, window.innerWidth - w - 8));
    pop.style.left = (leftAbs - hr.left) + 'px';
    pop.style.top = (ir.top - hr.top - h - 9) + 'px';
    pop.style.bottom = 'auto';
    pop.style.setProperty('--fs-caret-x', Math.min(Math.max(centerAbs - leftAbs, 14), w - 14) + 'px');
  };
  const setOpen = (info, open) => {
    // 弹窗里（.site-info-body）面板恒展开，状态不随 hover 变，免得图标一冷一热
    if (info.closest('.site-info-body')) return;
    const pop = popOf(info);
    info.classList.toggle('open', open);
    info.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (pop) pop.classList.toggle('open', open);
    if (open && pop) placePop(info, pop);   // 先 display 再量宽，否则 offsetWidth 是 0
  };
  const openNow = info => { clearTimeout(closeTimer); if (!info.classList.contains('open')) setOpen(info, true); };
  const closeSoon = () => {
    clearTimeout(closeTimer);
    closeTimer = setTimeout(() => document.querySelectorAll('.fs-info.open').forEach(n => setOpen(n, false)), 160);
  };
  if (canHover) {
    // 指针移进 ⓘ 就开；移到别处 160ms 后收起（缓冲一下，扫过图标不会一路闪）。
    // 浮层自己 pointer-events:none，指针挪到它上面等于离开 ⓘ —— 这样它盖住上方友链/推荐位时
    // 也不会把用户的点击吃掉（工具提示只负责读）
    document.addEventListener('mouseover', e => {
      const t = e.target;
      if (!t.closest) return;
      const info = t.closest('.fs-info');
      if (info) { openNow(info); return; }
      if (document.querySelector('.fs-info.open')) closeSoon();
    });
  }
  document.addEventListener('click', e => {
    const info = e.target.closest && e.target.closest('.fs-info');
    if (info) {
      // 键盘触发的 click（detail=0）与触屏点按走开合；有 hover 时鼠标点击别跟 hover 抢
      if (!canHover || e.detail === 0) setOpen(info, !info.classList.contains('open'));
      return;
    }
    document.querySelectorAll('.fs-info.open').forEach(n => setOpen(n, false));
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const info = e.target.closest && e.target.closest('.fs-info');
    if (info) { e.preventDefault(); setOpen(info, !info.classList.contains('open')); }
  });
  // 键盘 Tab 走后别把浮层留在屏幕上
  document.addEventListener('focusout', e => {
    if (e.target.closest && e.target.closest('.fs-info')) closeSoon();
  });
})();

// 「关于本站」弹窗：把页脚 .footer-inner 的活节点整块克隆进来（运营统计/站点描述/
// 链接组/友链/备案号），页脚以后增删内容这里自动同步，不用维护两份。
// 意见建议/合作洽谈/安装到桌面等都是 document 级委托监听，克隆节点事件直接生效。
// 移动端页脚本体只留一行备案号，其余内容都从这里看（入口在「我的」页）。
function openSiteInfo() {
  const mask = $('siteInfoModal'), body = $('siteInfoBody');
  const src = document.querySelector('.site-footer .footer-inner');
  if (!mask || !src) return;
  body.innerHTML = '';
  const clone = src.cloneNode(true);
  clone.classList.remove('container');   // 弹窗自带宽度约束，去掉 container 的居中留白
  clone.classList.add('si-inner');
  // 点进来的每一下都有去处（链接/反馈弹窗/安装弹窗），本弹窗顺手收掉，别叠两层。
  // 这个监听先于 document 委托触发，收掉后再开新弹窗，滚动锁计数不会失衡
  clone.addEventListener('click', e => {
    // 「更多」是就地展开，不是跳走：点它别把「关于本站」弹窗一起收掉
    const hit = e.target.closest('a, button');
    if (hit && !hit.hasAttribute('data-friend-more')) hideModal(mask);
  });
  body.appendChild(clone);
  // 统计口径面板在弹窗里恒展开（CSS 把 .site-info-body .fs-pop 改成静态块）：
  // 移动端页脚不显示数据行，这里就是唯一能读到口径的地方。ⓘ 一并置成 open，图标颜色与状态对得上
  const clonePop = clone.querySelector('.fs-pop');
  if (clonePop) clonePop.classList.add('open');
  const cloneInfo = clone.querySelector('.fs-info');
  if (cloneInfo) { cloneInfo.classList.add('open'); cloneInfo.setAttribute('aria-expanded', 'true'); }
  $('closeSiteInfo').onclick = () => hideModal(mask);
  bindMaskClose(mask, () => hideModal(mask));
  showModal(mask);
}

// ---------- PWA：注册 Service Worker 与自动更新 ----------
// localhost 与 https 下才可用；admin 页面用的是独立 admin.html，不会执行到这里
let __swReg = null;        // SW registration
let __swReloaded = false;  // 本轮已自动刷新过，防止反复刷新

// 2026-12-28：发版换 SW 前先看用户在不在忙——输入框有焦点（正在打字）或开着任意弹窗/浮层。
// 忙的时候不抢刷新（一刷正在填的内容就没了），改用底部提示条让用户自己挑时机点更新。
function zmUserBusy() {
  try {
    const ae = document.activeElement;
    if (ae && (/^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName) || ae.isContentEditable)) return true;
    if (typeof modalStack !== 'undefined' && modalStack.length) return true;
  } catch { /* 判断不了就按不忙走，跟老行为一致 */ }
  return false;
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  if (location.protocol !== 'https:' && !/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) return;
  window.addEventListener('load', async () => {
    try {
      __swReg = await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
    } catch (err) { return; } // 注册失败（隐私模式、存储被禁）不影响正常浏览

    // 新 SW 接管后自动刷新一次页面，让正在看的页面立刻换上新代码。
    // 首次安装时页面原本没有 controller，跳过刷新避免装完就刷。
    let hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController && !__swReloaded) {
        __swReloaded = true;
        // 正在打字/开着弹窗：不抢刷新，提示用户自己点「立即更新」；其余情况照旧自动刷成新版
        if (zmUserBusy()) showToast('新版本已就绪', 60000, undefined, { label: '立即更新', onClick: () => location.reload() });
        else location.reload();
      }
      hadController = true;
    });

    // 桌面 PWA 冷启动少、浏览器自动检查不及时：打开页面和每次回到前台都主动查一次
    const check = () => { if (__swReg) __swReg.update().catch(() => {}); };
    check();
    document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
  });
}
registerServiceWorker();

// 屏宽跨越 640px 断点（用户转屏、拉窗口）时切一套 UI：筛选栏形态、榜单列表都要重画
let __h5View = window.matchMedia('(max-width: 640px)').matches;
window.addEventListener('resize', () => {
  const now = window.matchMedia('(max-width: 640px)').matches;
  if (now === __h5View) return;
  __h5View = now;
  renderFilters();
  syncSearchBoxPlacement();   // 桌面（列表标题行）↔ 手机覆盖层：搜索框跟着断点回各自容器
  if (zmPath() === '/rank') loadRankView();
});

// ---------- 任务中心（/tasks，2026-11-16） ----------
// 状态全由 /api/tasks 现算（谁能领、领没领、额度多少），前端只负责画和跳转：
// 以后调额度 / 加任务只改 server.js 的 taskBoardOf，不会出现「页面写 +200、实际只发 100」。
let tasksBoard = null;   // 最近一次 /api/tasks 结果：接口挂了也能拿它铺一版，总比空白页强
const TASK_ACT_TEXT = { pass: '去设置', gh: '去绑定', g: '去绑定', wx: '怎么绑', bar: '去发帖', invite: '去邀请', phone: '去预留', email: '去绑定' };
const TASK_MORE = [
  { key: 'checkin', icon: 'checkin', name: '每日签到', sub: '连续签到攒得更多，断一天从头算' },
  { key: 'ad', icon: 'lamp', name: '小程序看广告', sub: '看一条激励视频，灯火直接进账' },
  { key: 'invite', icon: 'share', name: '邀请朋友来收录', sub: '好友注册两边都有灯火，累计满 5 人 +2000、此后每满 5 人再 +3000 不封顶；他上架首件作品，你再拿 1000' },
  { key: 'star', icon: 'github', name: '更新 star 奖励', sub: '名下开源作品的 GitHub star 按 1:1 换灯火' },
  { key: 'upload', icon: 'edit', name: '投稿作品', sub: '过审上线就有灯火，还能上首屏' }
];

// ---------- 限时任务：体验产品 → 回传注册截图 ----------
// 名单不写死在前端：服务端按作品库的 commissionType 现算（CPA / CPA+CPS 是后台筛选口径，前台不展示）。
let limitedTaskCurrent = null;
const LT_SHOT_TIP = '点这里选图，或 Ctrl+V 粘贴截图（≤8MB）';
// 粘贴进来的 blob 没有文件名，塞进 file input 前补一个，服务端仍按图片头验真
function setLtShotFile(f, fromPaste) {
  const input = $('ltShot');
  if (!input) return;
  if (fromPaste && f) {
    const dt = new DataTransfer();
    dt.items.add(f);
    input.files = dt.files;
  } else if (!f) {
    input.value = '';
  }
  const label = $('ltShotName');
  if (label) label.textContent = f
    ? `${fromPaste ? '已粘贴：' : ''}${f.name || '截图'} · ${Math.ceil(f.size / 1024)} KB`
    : LT_SHOT_TIP;
}
function limitedTaskRowHtml(it, d) {
  const state = it.state || 'todo';
  const pill = it.points ? `<span class="task-pill">+${it.points} 盏</span>` : '';
  let right;
  if (state === 'todo' || state === 'rejected') {
    right = `<button type="button" class="task-btn" data-limited-task="${escapeHtml(it.id)}">${state === 'rejected' ? '重新提交' : '去体验'}</button>`;
  } else if (state === 'pending') {
    right = '<span class="task-done is-wait">审核中</span>';
  } else if (state === 'done') {
    right = `<span class="task-done">${ic('check')}已到账</span>`;
  } else {
    right = `<span class="task-done is-muted">${state === 'dayfull' ? '今天已满' : '已结束'}</span>`;
  }
  const note = state === 'rejected' && it.note
    ? `<p class="lt-reject-note">${escapeHtml(it.note)}</p>` : '';
  return `
    <li class="task-item${state === 'done' ? ' is-done' : ''}">
      <div class="task-row">
        <span class="task-ico" data-kind="lamp">${ic('lamp')}</span>
        <div class="task-main">
          <div class="task-title"><b>${escapeHtml(it.name || '')}</b>${(state === 'todo' || state === 'rejected') ? pill : ''}</div>
          <p>${escapeHtml(it.desc || '注册体验后回传截图，审核通过送灯火和一只吉祥物')}</p>
          ${note}
        </div>
        ${right}
      </div>
    </li>`;
}
function limitedTaskSectionHtml(d) {
  const lim = d.limited || {};
  const items = Array.isArray(lim.items) ? lim.items : [];
  const used = Number(lim.usedToday || 0);
  const cap = Number(lim.dailyLimit || 2);
  return `
    <div class="task-sec task-sec-limited">
      <div class="task-sec-head"><h3>限时任务</h3><span>体验产品 · 今日 ${used}/${cap}</span></div>
      <ul class="task-list">${items.length
        ? items.map(it => limitedTaskRowHtml(it, lim)).join('')
        : '<li class="task-empty">当前没有可以体验的产品。</li>'}</ul>
      <p class="lt-sec-foot">${escapeHtml(lim.desc || '体验任意 CPA 产品注册并回传截图，AI 初审通过后发放灯火和一只吉祥物，拿不准的转人工')}${lim.endsAt ? ` · 截止 ${escapeHtml(lim.endsAt)}` : ''}</p>
    </div>`;
}
function limitedTaskGuestHtml() {
  return `
    <div class="task-sec task-sec-limited">
      <div class="task-sec-head"><h3>限时任务</h3><span>体验产品 · 登录后查看</span></div>
      <ul class="task-list">
        <li class="task-item"><div class="task-row">
          <span class="task-ico" data-kind="lamp">${ic('lamp')}</span>
          <div class="task-main"><div class="task-title"><b>体验产品，注册回传截图</b><span class="task-pill">+2000 盏</span></div>
          <p>去产品页注册账号，回传注册截图，AI 初审通过灯火和一只吉祥物直接到账，拿不准的转人工。登录后就能参加。</p></div>
          <button type="button" class="task-btn" data-task-login>登录后领取</button>
        </div></li>
      </ul>
      <p class="lt-sec-foot">每个账号每个任务只能领一次，每天最多 2 个；截图需人工审核。</p>
    </div>`;
}

// 游客版：只讲「有什么、值多少」，数字按任务的理论上限写（账号 500 + 首帖 50），不假装是用户自己的状态
function tasksGuestHtml() {
  const row = (icon, name, pts, desc) => `
    <li class="task-item">
      <div class="task-row">
        <span class="task-ico" data-kind="${icon}">${ic(icon)}</span>
        <div class="task-main">
          <div class="task-title"><b>${name}</b><span class="task-pill">+${pts} 盏</span></div>
          <p>${desc}</p>
        </div>
        <button type="button" class="task-btn ghost" data-task-login>登录后领取</button>
      </div>
    </li>`;
  return `
    <div class="task-hero">
      <div class="task-hero-txt">
        <span class="task-kicker">任务中心</span>
        <b class="task-hero-title">登录后开始做任务，账号任务最多 <em>850</em> 盏灯火等你领</b>
        <p>把 GitHub、微信绑到账号上、把账号设置好，或者去酒馆发第一条帖子，都能一次性领灯火。按法规要求要做的实名核验也在这里：发布作品、发私信、发帖前都要验证一次手机号，验过永久有效。邀请朋友来投稿还有一份更大的奖励，愿意带人就带，不带也不影响用。</p>
        <div class="task-guest-actions"><button type="button" class="task-btn" data-task-login>登录 / 注册</button></div>
      </div>
      <span class="task-hero-lamp">${ic('lamp')}</span>
    </div>
    <div class="task-sec">
      <div class="task-sec-head"><h3>账号任务</h3><span>登录后按你的账号状态显示</span></div>
      <ul class="task-list">
        ${row('key', '完善账号', 200, '系统帮你建的号（GitHub / 微信登录自动创建），设好登录名和密码就送')}
        ${row('github', '绑定 GitHub', 200, '一键登录；作品填了仓库的，星标奖励能自动同步')}
        ${row('wechat', '绑定微信', 300, '小程序免密登录，手机上看作品、签到都少一步')}
        ${row('chat', '发第一条帖子', 50, '去造梦酒馆说一句话，灯火立刻到账')}
        ${row('shield', '验证手机号（法规要求）', 300, '发布作品、发私信、发帖前需核验身份：验证一次永久有效，通过即到账。号码加密保存，不对外展示')}
      </ul>
    </div>
    ${limitedTaskGuestHtml()}
    <div class="task-sec">
      <div class="task-sec-head"><h3>邀请朋友</h3><span>每位朋友 +1000 盏，可累计</span></div>
      <ul class="task-list">
        ${row('share', '邀请朋友来投稿', 1000, '朋友从你的邀请链接注册并上架第一件作品，你得 1000 盏，他自己也有投稿奖励；同一位朋友只算一次')}
      </ul>
    </div>
    <p class="task-foot">账号奖励都是一次性的：同一个账号、同一个 GitHub / 微信号只发一次，解绑再绑不会重复发。酒馆发帖 / 回应的日常奖励每天限量（每天前 2 帖各 10 盏、回应前 5 条各 2 盏），被隐藏或删除的内容会按记录收回。灯火可以在「推荐」里换曝光位。</p>`;
}

function taskItemHtml(it) {
  const todo = it.state === 'todo';
  // go = 可以一直做的事（邀请朋友投稿）：永远显示「去邀请」，没有「已完成」这一态
  const go = it.state === 'go';
  const pill = it.points ? `<span class="task-pill">+${it.points} 盏</span>` : '';
  // doneText 服务端可以按任务给专属文案（如首帖的「已发过」），没给就走通用三态
  const doneText = it.doneText
    || (it.state === 'bound' ? '已绑定' : (it.state === 'legacy' ? '已设置' : '已完成'));
  const right = (todo || go)
    ? `<button type="button" class="task-btn${it.action === 'wx' ? ' ghost' : ''}" data-task-act="${it.action}">${TASK_ACT_TEXT[it.action] || '去完成'}</button>`
    : `<span class="task-done${it.state === 'bound' || it.state === 'legacy' ? ' is-muted' : ''}">${it.state === 'done' ? ic('check') : ''}${doneText}</span>`;
  return `
    <li class="task-item${it.state === 'done' ? ' is-done' : ''}">
      <div class="task-row">
        <span class="task-ico" data-kind="${it.key}">${ic(it.icon || 'key')}</span>
        <div class="task-main">
          <div class="task-title"><b>${escapeHtml(it.name || '')}</b>${(todo || go) ? pill : ''}</div>
          <p>${escapeHtml(it.desc || '')}</p>
        </div>
        ${right}
      </div>
      ${it.key === 'wechat' && todo ? `
      <div class="task-steps" data-wx-steps hidden>
        <div class="task-steps-inner">
          <b>在微信里把账号绑过来</b>
          <ol>
            <li>微信扫下面的小程序码（也可以在微信里搜「造梦橱窗」小程序）</li>
            <li>进小程序的「我的」→ 找到「绑定已有账号」</li>
            <li>输入本站账号名和密码，确认后 ${it.points || 0} 盏当场到账</li>
          </ol>
          <div class="task-qr-box">
            <span class="task-qr-loading" data-wx-qr-loading><i class="list-spin"></i>小程序码生成中…</span>
            <img class="task-qr" data-wx-qr alt="造梦橱窗小程序码" hidden />
          </div>
          <p class="task-qr-tip">小程序码加载中…</p>
        </div>
      </div>` : ''}
    </li>`;
}

function tasksPageHtml(d) {
  const pv = d.providers || {};
  // 站点没开通的登录方式不列出来：点了也只会报「未配置」
  const all = (Array.isArray(d.items) ? d.items : []).filter(it =>
    it.key === 'setup' || it.key === 'firstpost' || it.key === 'refwork' || it.key === 'phone' || it.key === 'email'
    || (it.key === 'github' && pv.github) || (it.key === 'wechat' && pv.wechat) || (it.key === 'google' && pv.google));
  const items = all.filter(it => it.key !== 'refwork');   // 一次性的账号任务
  const refItems = all.filter(it => it.key === 'refwork'); // 可以一直做的邀请任务，单独一段
  const claimable = Number(d.claimable || 0);
  const pts = Number(d.points || 0);
  const hero = claimable ? `
    <div class="task-hero">
      <div class="task-hero-txt">
        <span class="task-kicker">任务中心</span>
        <b class="task-hero-title">绑好账号，还有 <em>${claimable}</em> 盏灯火可以领</b>
        <p>一次性到账，不用审核。灯火能换推荐位，让作品多一次被看见的机会。</p>
      </div>
      <span class="task-hero-lamp">${ic('lamp')}</span>
    </div>` : `
    <div class="task-hero is-done">
      <div class="task-hero-txt">
        <span class="task-kicker">任务中心</span>
        <b class="task-hero-title">账号任务都领完了</b>
        <p>当前余额 ${pts} 盏。下面几件每天都能做，签到、看广告都能接着攒。</p>
      </div>
      <span class="task-hero-lamp">${ic('check')}</span>
    </div>`;
  const ck = d.checkin || {};
  const more = TASK_MORE.map(m => {
    const val = m.key === 'checkin' ? (ck.done ? '今天已签' : `+${ck.todayPoints || 5}`) : '';
    return `
    <li>
      <button type="button" class="task-more-row" data-more="${m.key}">
        <span class="task-more-ico">${ic(m.icon)}</span>
        <span class="task-more-main"><b>${m.name}</b><span>${m.sub}</span></span>
        ${val ? `<span class="task-more-val">${val}</span>` : ''}
        <span class="task-more-go">›</span>
      </button>
    </li>`;
  }).join('');
  return hero + `
    <div class="task-sec">
      <div class="task-sec-head"><h3>账号任务</h3><span>完成即到账</span></div>
      <ul class="task-list">${items.map(taskItemHtml).join('')}</ul>
    </div>
    ${limitedTaskSectionHtml(d)}
    ${refItems.length ? `
    <div class="task-sec">
      <div class="task-sec-head"><h3>邀请朋友</h3><span>每位朋友 +1000 盏，可累计</span></div>
      <ul class="task-list">${refItems.map(taskItemHtml).join('')}</ul>
    </div>` : ''}
    <div class="task-sec">
      <div class="task-sec-head"><h3>更多赚灯火</h3><span>每天都能做</span></div>
      <ul class="task-more">${more}</ul>
    </div>
    <p class="task-foot">账号奖励都是一次性的：同一个账号、同一个 GitHub / 微信号只发一次，解绑再绑不会重复发。邀请朋友投稿的 1000 盏按人头算，同一位朋友只发一次（作品得真的上线，草稿和待审不算）。酒馆发帖 / 回应的日常奖励每天限量，被隐藏或删除的内容会按记录收回。余额与明细见 <a href="/settings" data-nav>账号设置</a> 里的灯光明细。</p>`;
}

// 微信那条「怎么绑」：就地展开三步 + 小程序码，不弹新窗口（手机上多一层弹窗更容易丢）
async function loadTasksWxQr(panel) {
  if (!panel || panel.dataset.qrLoaded) return;
  panel.dataset.qrLoaded = '1';
  const img = panel.querySelector('[data-wx-qr]');
  const loading = panel.querySelector('[data-wx-qr-loading]');
  const tip = panel.querySelector('.task-qr-tip');
  // 生成小程序码要几秒、图片本体还要再下载一会儿：先亮占位转圈，img.onload 再收，
  // 不然展开后是一块 148px 的白底空格，像坏了
  const setLoading = on => {
    if (loading) loading.style.display = on ? 'flex' : 'none';
    if (img) img.hidden = on;
  };
  setLoading(true);
  try {
    const r = await fetch('/api/mini/self-qr');
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.qr) throw new Error(d.error || 'load failed');
    img.onload = () => setLoading(false);
    img.src = d.qr;
    if (tip) tip.textContent = '扫码进小程序绑定后，回这一页刷新就能看到到账';
  } catch (e) {
    setLoading(false);
    if (img) img.style.display = 'none';
    if (tip) tip.textContent = '小程序码暂时取不到：在微信里搜「造梦橱窗」小程序，进「我的」绑定已有账号即可';
  }
}

function openLimitedTask(id) {
  if (!state.user) { openAuth('login'); return; }
  const lim = (tasksBoard && tasksBoard.limited) || {};
  const it = (lim.items || []).find(x => x.id === id);
  if (!it) return;
  if (it.state === 'pending' || it.state === 'done') return;
  if (it.state === 'dayfull' || it.state === 'closed') {
    showToast(it.state === 'dayfull' ? `每天最多做 ${lim.dailyLimit || 2} 个，明天再来` : '这批限时任务已经结束', undefined, 'err');
    return;
  }
  limitedTaskCurrent = it;
  const m = $('limitedTaskModal');
  if (!m) return;
  $('ltTitle').textContent = it.name || '限时任务';
  $('ltDesc').textContent = `通过页面里的链接去注册账号，回传注册截图；AI 初审通过后 +${it.points || lim.points || 2000} 盏灯火和一只吉祥物，拿不准的转人工。`;
  const link = $('ltLink');
  link.href = it.link || '#';
  link.hidden = !it.link;
  $('ltProof').textContent = it.proof || lim.desc || '';
  setLtShotFile(null);
  $('ltNote').value = '';
  $('ltHint').textContent = `今天已提交 ${lim.usedToday || 0}/${lim.dailyLimit || 2} 个 · 每个账号每个任务只发一次 · 截图只给审核人看`;
  $('ltSubmit').disabled = false;
  $('ltSubmit').textContent = '提交审核';
  bindLimitedTaskModal();
  showModal(m);
}
// 详情弹窗「注册账号 · 回传截图」深链（2026-11-24）：/tasks?lt=<作品id> 拿到任务板后
// 直接开对应作品的任务弹窗，不用用户在长列表里找。游客先落在游客版，登录成功后
// refreshTaskState() 会重画任务页并在这里接上；参数开过一次就从地址栏摘掉，防刷新再弹。
function openLimitedDeepLink(d) {
  if (zmPath() !== '/tasks' || !state.user) return;
  const id = new URLSearchParams(location.search).get('lt');
  if (!id) return;
  history.replaceState(history.state, '', zmUrl('/tasks'));
  const lim = (d && d.limited) || {};
  const it = (lim.items || []).find(x => String(x.id) === String(id));
  if (!it) {
    showToast('这件作品暂时不在限时任务里，可以在任务中心看看别的', undefined, 'err');
    return;
  }
  if (it.state === 'pending' || it.state === 'done') {
    showToast('这件作品已经提交过了，去任务中心看进度');
    return;
  }
  openLimitedTask(String(id));
}

function bindLimitedTaskModal() {
  const m = $('limitedTaskModal');
  if (!m || m.dataset.bound) return;
  m.dataset.bound = '1';
  m.querySelectorAll('[data-lt-close]').forEach(b => { b.onclick = () => hideModal(m); });
  m.onclick = e => { if (e.target === m) hideModal(m); };
  const file = $('ltShot');
  if (file) file.onchange = () => setLtShotFile(file.files && file.files[0]);
  // Ctrl+V 贴截图：弹窗开着时图片贴在哪都收；纯文本留给「补充说明」输入框
  if (!m.dataset.pasteBound) {
    m.dataset.pasteBound = '1';
    document.addEventListener('paste', e => {
      if (m.style.display === 'none') return;
      const cd = e.clipboardData;
      if (!cd) return;
      const items = Array.from(cd.items || []);
      let blob = items.find(i => i.kind === 'file' && /^image\/(png|jpe?g|webp|gif)$/i.test(i.type || ''));
      blob = blob && blob.getAsFile();
      if (!blob) blob = Array.from(cd.files || []).find(f => /^image\/(png|jpe?g|webp|gif)$/i.test(f.type || ''));
      if (!blob) return;
      e.preventDefault();
      if (blob.size > 8 * 1024 * 1024) { showToast('截图不能超过 8MB', undefined, 'err'); return; }
      const ext = /jpe?g/i.test(blob.type) ? 'jpg' : /webp/i.test(blob.type) ? 'webp' : /gif/i.test(blob.type) ? 'gif' : 'png';
      const shot = blob.name ? blob : new File([blob], `粘贴截图-${Date.now()}.${ext}`, { type: blob.type || 'image/png' });
      setLtShotFile(shot, true);
      showToast('截图已粘贴，可以直接提交');
    });
  }
  const submit = $('ltSubmit');
  if (submit) submit.onclick = submitLimitedTask;
}
// 从 /mascots 的某只形象卡片跳过来时 URL 带 ?mascot=<id>，审核通过就发这一只。
// 服务端还会校验一遍，非法/已领的会自动改挑一只，所以前端这里只管原样带上。
function limitedTaskMascot() {
  try { return String(new URLSearchParams(location.search).get('mascot') || '').slice(0, 40); }
  catch (e) { return ''; }
}
async function submitLimitedTask() {
  const it = limitedTaskCurrent;
  const file = $('ltShot') && $('ltShot').files && $('ltShot').files[0];
  if (!it || !file) { showToast('先选一张注册截图', undefined, 'err'); return; }
  if (file.size > 8 * 1024 * 1024) { showToast('截图不能超过 8MB', undefined, 'err'); return; }
  const btn = $('ltSubmit');
  btn.disabled = true; btn.textContent = '上传中…';
  try {
    const fd = new FormData();
    fd.append('file', file);
    const ur = await fetch('/api/uploads/intro', { method: 'POST', body: fd });
    const ud = await ur.json().catch(() => ({}));
    if (!ur.ok || !ud.url) throw new Error(ud.error || '截图上传失败');
    btn.textContent = '提交中…';
    const r = await fetch('/api/tasks/limited/submit', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ itemId: it.id, shot: ud.url, note: ($('ltNote') || {}).value || '', mascot: limitedTaskMascot() })
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || '提交失败');
    hideModal($('limitedTaskModal'));
    tasksBoard = d.view ? { ...(tasksBoard || {}), limited: d.view } : null;
    renderTasksPage();
    showToast(d.autoApproved ? '截图通过，灯火和一只吉祥物已到账' : '截图已收到，审核通过后灯火和一只吉祥物一起到账');
  } catch (e) {
    showToast(e.message || '提交失败，请重试', undefined, 'err');
    btn.disabled = false; btn.textContent = '提交审核';
  }
}

function bindTasksPage(box) {
  box.querySelectorAll('[data-task-act]').forEach(btn => {
    btn.onclick = () => {
      const act = btn.dataset.taskAct;
      if (act === 'pass') return openPassModal();
      if (act === 'gh') return openGhModal();
      if (act === 'g') return openGModal();
      if (act === 'bar') return navigate('/bar');
      if (act === 'invite') return navigate('/invite');
      // 实名核验：通道没开就只收号码（openPhoneKeep 自己会判断该弹哪一个窗）
      if (act === 'phone') return openPhoneKeep();
      // 绑定邮箱（2026-12-02）：复用账号设置那一套弹窗，不另做表单
      if (act === 'email') return openEmailBindModal();
      if (act === 'wx') {
        const item = btn.closest('.task-item');
        const panel = item && item.querySelector('[data-wx-steps]');
        if (!panel) return;
        panel.hidden = !panel.hidden;
        btn.textContent = panel.hidden ? '怎么绑' : '收起';
        if (!panel.hidden) loadTasksWxQr(panel);
        return;
      }
    };
  });
  // 限时任务：打开截图弹窗（名单由服务端从作品库现算）
  box.querySelectorAll('[data-limited-task]').forEach(btn => {
    btn.onclick = () => openLimitedTask(btn.dataset.limitedTask);
  });
  bindLimitedTaskModal();
  // 「更多赚灯火」：都复用已有的入口，不另做一套流程
  box.querySelectorAll('[data-more]').forEach(btn => {
    btn.onclick = () => {
      const k = btn.dataset.more;
      if (k === 'checkin') return openStats('checkin');
      if (k === 'ad') return openCheckinAdQr();
      if (k === 'invite') return navigate('/invite');
      if (k === 'star') return openStarSync();
      if (k === 'upload') return $('openUpload').click();
    };
  });
}

async function renderTasksPage() {
  const box = $('tasksBody');
  if (!box) return;
  if (!state.user) {
    box.innerHTML = tasksGuestHtml();
    box.querySelectorAll('[data-task-login]').forEach(b => { b.onclick = () => openAuth('login'); });
    return;
  }
  if (!tasksBoard) box.innerHTML = '<div class="task-loading">正在整理你的任务…</div>';
  try {
    const r = await fetch('/api/tasks', { cache: 'no-store' });
    if (!r.ok) throw new Error('status ' + r.status);
    const d = await r.json();
    tasksBoard = d;
    if (zmPath() !== '/tasks') return;   // 拉的过程中已经切走了，别往隐藏页里画
    box.innerHTML = tasksPageHtml(d);
    bindTasksPage(box);
    // 全局任务状态一起对齐：下拉菜单角标、设置页提示、密码弹窗文案都读这几个字段
    state.user.taskClaimable = Number(d.claimable || 0);
    state.user.setupBonus = d.setupBonus || state.user.setupBonus;
    if (d.ghBindBonus) state.user.ghBindBonus = d.ghBindBonus;
    if (d.wxBindBonus) state.user.wxBindBonus = d.wxBindBonus;
    if (d.points != null) state.user.points = d.points;
    renderAuthBox();
    openLimitedDeepLink(d);
  } catch (e) {
    if (tasksBoard) { box.innerHTML = tasksPageHtml(tasksBoard); bindTasksPage(box); }
    else box.innerHTML = '<div class="task-loading">任务加载失败，刷新页面再试一次</div>';
  }
}

// 登录接口的响应里没有任务状态（要现算一遍任务板），登录成功后补一条轻请求，
// 让下拉菜单角标 / 设置页的「+200」提示当场就正确，不用等下次刷新。
function refreshTaskState() {
  if (!state.user) return;
  fetch('/api/tasks', { cache: 'no-store' }).then(r => r.ok ? r.json() : null).then(d => {
    if (!d || !state.user) return;
    tasksBoard = d;
    state.user.taskClaimable = Number(d.claimable || 0);
    state.user.setupBonus = d.setupBonus || state.user.setupBonus;
    if (d.ghBindBonus) state.user.ghBindBonus = d.ghBindBonus;
    if (d.wxBindBonus) state.user.wxBindBonus = d.wxBindBonus;
    renderAuthBox();
    if (zmPath() === '/tasks') renderTasksPage();
  }).catch(() => {});
}

// ---------- 用户自建合集 ----------
// 一份合集 = 一串作品 id + 公开的标题/简介。增删都低频，前端只缓存本人那一份列表，
// 加入/移出成功就把缓存顺手改掉，不用每次从服务端重拉。
let collMine = null;
let collPickWork = '';
let collEditId = '';

async function myCollections(force = false) {
  if (!force && collMine) return collMine;
  const r = await fetch('/api/collections', { cache: 'no-store' });
  if (!r.ok) throw new Error('status ' + r.status);
  const d = await r.json();
  collMine = Array.isArray(d.items) ? d.items : [];
  return collMine;
}

function collRowHtml(c, pick) {
  const count = Number(c.count || 0);
  if (pick) {
    return `<div class="cm-row">
      <div class="cm-row-main"><b>${escapeHtml(c.title)}</b><span>${c.isPublic ? '公开' : '私密'} · ${count} 件</span></div>
      <button type="button" class="cm-act" data-cp-toggle="${escapeHtml(c.id)}" data-on="${c.works && c.works.some(w => w.id === collPickWork) ? '1' : ''}">${c.works && c.works.some(w => w.id === collPickWork) ? '已加入 ✓' : '加入'}</button>
    </div>`;
  }
  return `<div class="cm-row">
    <div class="cm-row-main">
      <b>${escapeHtml(c.title)}</b>
      <span>${c.isPublic ? '公开' : '私密'} · ${count} 件${c.desc ? ' · ' + escapeHtml(c.desc.slice(0, 40)) : ''}</span>
    </div>
    <div class="cm-row-acts">
      <a class="cm-act" href="/list/${encodeURIComponent(c.id)}" data-nav>查看</a>
      <button type="button" class="cm-act" data-cm-edit="${escapeHtml(c.id)}">改名</button>
      <button type="button" class="cm-act cm-act-danger" data-cm-del="${escapeHtml(c.id)}">删除</button>
    </div>
  </div>`;
}

function paintCollManage() {
  const box = $('cmList');
  if (!box || !collMine) return;
  box.innerHTML = collMine.length
    ? collMine.map(c => collRowHtml(c, false)).join('')
    : '<p class="cm-empty">还没有合集。上面起个名字，就能把相关的作品攒在一起了。</p>';
  const btn = $('cmCreate');
  if (btn) btn.textContent = collEditId ? '保存修改' : '新建合集';
}

function openCollectionManage() {
  if (!state.user) { showToast('登录后才能建合集', undefined, 'err'); openAuth('login'); return; }
  navigate('/favs?tab=collections');
}

// 浮层贴着详情竖排条那颗文件夹按钮定位；窗口缩放/内容高度变化时重算一次即可，
// 这种小面板不值得挂 ResizeObserver。窄屏由 CSS 改成底部卡片，忽略这里的坐标。
function positionCollPop() {
  const pop = $('collPop'), anchor = collPopAnchor;
  if (!pop || !anchor) return;
  const r = anchor.getBoundingClientRect();
  const w = pop.offsetWidth || 320, h = pop.offsetHeight || 320;
  let left = r.right + 10;
  if (left + w > window.innerWidth - 8) left = r.left - w - 10;
  left = Math.max(8, Math.min(left, window.innerWidth - w - 8));
  let top = Math.max(8, Math.min(r.top - 8, window.innerHeight - h - 8));
  pop.style.left = Math.round(left) + 'px';
  pop.style.top = Math.round(top) + 'px';
}
function hideCollPop() {
  const pop = $('collPop');
  if (pop) pop.style.display = 'none';
  collPopAnchor = null;
}
let collPopAnchor = null;

async function loadCollPickList() {
  const box = $('cpList');
  if (!box) return;
  box.innerHTML = '<p class="cm-empty">正在读你的合集…</p>';
  try {
    collMine = await myCollections(true);
    // 加入态要看每件合集的完整作品列表；并发防抖没必要，最多 20 份
    const full = await Promise.all(collMine.map(async c => {
      try {
        const r = await fetch('/api/collections/' + encodeURIComponent(c.id), { cache: 'no-store' });
        return r.ok ? await r.json() : c;
      } catch { return c; }
    }));
    collMine = full;
    box.innerHTML = full.length
      ? full.map(c => collRowHtml(c, true)).join('')
      : '<p class="cm-empty">还没有合集。上面起个名字，新建时自动把这件作品放进去。</p>';
  } catch {
    box.innerHTML = '<p class="cm-empty">加载失败，刷新再试</p>';
  }
}

function openCollectionPick(workId, anchor) {
  const pop = $('collPop');
  if (!pop) return;
  collPickWork = String(workId || '');
  collPopAnchor = anchor || null;
  if ($('cpNewTitle')) $('cpNewTitle').value = '';
  pop.style.display = 'block';
  positionCollPop();
  loadCollPickList();
}
$('cpClose') && ($('cpClose').onclick = hideCollPop);
// 点浮层外面（含详情弹窗遮罩）就收起；按钮自身这一下交给它自己的 onclick 处理
document.addEventListener('click', e => {
  const pop = $('collPop');
  if (!pop || pop.style.display === 'none') return;
  if (e.target.closest('#collPop') || e.target.closest('[data-coll-pick]')) return;
  hideCollPop();
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') hideCollPop(); });
window.addEventListener('resize', positionCollPop, { passive: true });

function setupCollections() {
  const create = $('cmCreate');
  if (create) create.onclick = async () => {
    const title = ($('cmTitle').value || '').trim();
    if (!title) { showToast('给合集起个名字', undefined, 'err'); return; }
    const body = JSON.stringify({
      title, desc: ($('cmDesc').value || '').trim(), isPublic: !!$('cmPublic').checked
    });
    create.disabled = true;
    try {
      const r = await fetch(collEditId ? '/api/collections/' + encodeURIComponent(collEditId) : '/api/collections', {
        method: collEditId ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || '保存失败');
      showToast(collEditId ? '合集已更新' : '合集已建好', undefined, 'ok');
      collEditId = '';
      $('cmTitle').value = ''; $('cmDesc').value = ''; $('cmPublic').checked = true;
      collMine = await myCollections(true);
      paintCollManage();
    } catch (e) { showToast(e.message || '保存失败', undefined, 'err'); }
    create.disabled = false;
  };
  // 动态行统一委托：改完列表 DOM 也不用重绑
  const list = $('cmList');
  if (list) list.addEventListener('click', async e => {
    const edit = e.target.closest('[data-cm-edit]');
    if (edit) {
      const c = (collMine || []).find(x => x.id === edit.dataset.cmEdit);
      if (!c) return;
      collEditId = c.id;
      $('cmTitle').value = c.title || '';
      $('cmDesc').value = c.desc || '';
      $('cmPublic').checked = !!c.isPublic;
      $('cmTitle').focus();
      paintCollManage();
      return;
    }
    const del = e.target.closest('[data-cm-del]');
    if (del) {
      const c = (collMine || []).find(x => x.id === del.dataset.cmDel);
      if (!c || !confirm(`删除合集「${c.title}」？合集里的作品不会删。`)) return;
      try {
        const r = await fetch('/api/collections/' + encodeURIComponent(c.id), { method: 'DELETE' });
        if (!r.ok) throw new Error('删除失败');
        collMine = await myCollections(true);
        paintCollManage();
        showToast('合集已删除', undefined, 'ok');
      } catch (er) { showToast(er.message, undefined, 'err'); }
    }
  });
  const pick = $('cpList');
  if (pick) pick.addEventListener('click', async e => {
    const btn = e.target.closest('[data-cp-toggle]');
    if (!btn || btn.disabled) return;
    const id = btn.dataset.cpToggle;
    const on = btn.dataset.on !== '1';
    btn.disabled = true;
    try {
      const r = await fetch('/api/collections/' + encodeURIComponent(id) + '/works', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workId: collPickWork, on })
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || '操作失败');
      btn.dataset.on = on ? '1' : '';
      btn.textContent = on ? '已加入 ✓' : '加入';
      const i = (collMine || []).findIndex(x => x.id === id);
      if (i !== -1) collMine[i] = d;
      showToast(on ? '已加入合集' : '已从合集移出', undefined, 'ok');
    } catch (er) { showToast(er.message || '操作失败', undefined, 'err'); }
    btn.disabled = false;
  });
  // 就地新建：建好立刻把当前作品放进去，省掉「先去我的页建、再回来找」这一圈
  const newBtn = $('cpNewBtn');
  if (newBtn) newBtn.onclick = async () => {
    const title = ($('cpNewTitle').value || '').trim();
    if (!title) { showToast('给合集起个名字', undefined, 'err'); return; }
    newBtn.disabled = true;
    let newId = '';
    try {
      const cr = await fetch('/api/collections', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, desc: '', isPublic: !!$('cpNewPublic').checked })
      });
      const cd = await cr.json();
      if (!cr.ok) throw new Error(cd.error || '新建失败');
      newId = cd.id;
      const wr = await fetch('/api/collections/' + encodeURIComponent(cd.id) + '/works', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workId: collPickWork, on: true })
      });
      if (!wr.ok) {
        const wd = await wr.json().catch(() => ({}));
        throw new Error(wd.error || '放入失败');
      }
      $('cpNewTitle').value = '';
      await loadCollPickList();
      showToast('已建好并放进合集', undefined, 'ok');
    } catch (er) {
      // 合集已经建好、只是放入这步失败：别让人再点一次新建出两份同名合集
      showToast(newId ? '合集已建好，但放入失败，请在列表里再点一次' : (er.message || '操作失败'), undefined, 'err');
      if (newId) loadCollPickList();
    }
    newBtn.disabled = false;
  };
  const manage = $('cpManage');
  if (manage) manage.onclick = () => { hideCollPop(); navigate('/favs?tab=collections'); };
  const tabs = $('favTabs');
  if (tabs) tabs.addEventListener('click', e => {
    const b = e.target.closest('[data-fav-tab]');
    if (b) showFavTab(b.dataset.favTab);
  });
  bindFavPostsList();   // 收藏的帖子栏：打开进阅读页、取消收藏当场摘卡片
  // /favs 里每件收藏作品上的「整理进合集」：原地出同一个浮层，新建/加入都走老接口。
  // 委托在 gallery 上，切视图重渲染也不用重绑；卡片本身的 click 已在 bindCardNode 里让路。
  const favGallery = $('favGallery');
  if (favGallery) favGallery.addEventListener('click', e => {
    const b = e.target.closest('[data-coll-pick]');
    if (!b) return;
    e.stopPropagation();
    if (!state.user) { showToast('登录后才能把作品加进合集', undefined, 'err'); openAuth('login'); return; }
    openCollectionPick(b.dataset.collPick, b);
  });
}

// /favs 的两栏：作品是「我存了什么」，合集是「我怎么整理」。合集挂在这一页里，不再另起一层入口。
let favTab = 'works';
function showFavTab(tab, load = true) {
  hideCollPop();   // 切栏就收起贴着作品卡的合集浮层，别让它飘到另一栏上
  favTab = (tab === 'collections' || tab === 'posts') ? tab : 'works';
  const pw = $('favPaneWorks'), pc = $('favPaneCollections'), pp = $('favPanePosts');
  if (pw) pw.style.display = favTab === 'works' ? 'block' : 'none';
  if (pc) pc.style.display = favTab === 'collections' ? 'block' : 'none';
  if (pp) pp.style.display = favTab === 'posts' ? 'block' : 'none';
  document.querySelectorAll('#favTabs .fav-tab').forEach(b => b.classList.toggle('is-on', b.dataset.favTab === favTab));
  // 地址栏跟着分栏走：刷新/分享链接时停在用户正在看的那栏，而不是跳回默认栏
  try {
    const u = new URL(location.href);
    if (favTab === 'collections') u.searchParams.set('tab', 'collections');
    else if (favTab === 'posts') u.searchParams.set('tab', 'posts');
    else u.searchParams.delete('tab');
    history.replaceState(history.state, '', u.pathname + u.search + u.hash);
  } catch { /* 老浏览器不支持 URL/history，界面切换照旧可用 */ }
  if (!load) return;
  if (favTab === 'collections') {
    if (!state.user) return;
    const box = $('cmList');
    if (box) box.innerHTML = '<p class="cm-empty">正在读你的合集…</p>';
    myCollections(true).then(() => paintCollManage()).catch(() => {
      if (box) box.innerHTML = '<p class="cm-empty">合集列表加载失败，刷新再试</p>';
    });
  } else if (favTab === 'posts') {
    loadFavPosts();
  } else loadFavPage();
}

async function loadCollectionPage(id) {
  const title = $('listTitle'), meta = $('listMeta'), gallery = $('listGallery'), empty = $('listEmpty');
  if (!gallery) return;
  gallery.innerHTML = '<div class="loading-tip">正在整理这份合集…</div>';
  if (empty) empty.style.display = 'none';
  try {
    const r = await fetch('/api/collections/' + encodeURIComponent(id), { cache: 'no-store' });
    if (!r.ok) throw new Error('这份合集不存在，或者没有公开');
    const c = await r.json();
    if (title) title.textContent = c.title || '作品合集';
    if (meta) meta.textContent = `${c.author || '匿名'} 整理 · ${(c.works || []).length} 件作品${c.desc ? ' · ' + c.desc : ''}`;
    setTitle(c.title || '作品合集');
    gallery.innerHTML = (c.works || []).map(w => cardHtml(w)).join('');
    bindCards(gallery);
    if (!c.works || !c.works.length) {
      gallery.innerHTML = '';
      if (empty) empty.style.display = 'block';
    }
  } catch (e) {
    gallery.innerHTML = '';
    if (title) title.textContent = '合集不存在';
    if (meta) meta.textContent = e.message || '';
    if (empty) { empty.style.display = 'block'; empty.querySelector('p').textContent = e.message || '这份合集没有公开'; }
  }
}

// ---------- 发现页作品对比 ----------
// 2026-12-07：对比改「按需模式」。默认卡片不画勾选框（一屏多看几件），点工具栏
// 「对比」才切到勾选态；这样常用浏览不被低频的对比功能占地方。
function paintCompareCount() {
  const a = $('discCompareNum'), b = $('discMCompareNum');
  if (a) a.textContent = compareIds.size;
  if (b) b.textContent = compareIds.size;
  const btns = [$('discCompareBtn'), $('discMCompareBtn')].filter(Boolean);
  btns.forEach(x => {
    x.classList.toggle('has-pick', compareIds.size > 0);
    x.classList.toggle('is-comparing', compareMode);
    // 按钮里第一个文本节点：模式外「对比」，模式内「开始对比」（数字由 span 单独刷）
    const t = Array.from(x.childNodes).find(n => n.nodeType === 3);
    if (t) t.nodeValue = compareMode ? '开始对比 ' : '对比 ';
    x.title = compareMode
      ? (compareIds.size >= 2 ? `开始对比选中的 ${compareIds.size} 件` : '再勾一件即可开始对比（至少 2 件）')
      : '进入对比模式：最多勾选 3 件作品并排看';
  });
  document.querySelectorAll('.cat-compare-exit').forEach(x => {
    x.style.display = compareMode ? '' : 'none';
  });
}
function setCompareMode(on) {
  compareMode = !!on;
  document.body.classList.toggle('cmp-mode-on', compareMode);
  if (!compareMode) {
    // 退出即清空：下次进来是干净的勾选态，不带着上一次的遗留选择
    compareIds.clear();
    document.querySelectorAll('[data-cmp-pick]').forEach(x => { x.checked = false; });
    syncCompareUrl();
    const cmpMask = $('compareModal');
    if (cmpMask && cmpMask.style.display !== 'none') hideModal(cmpMask);
  }
  paintCompareCount();
}
function syncCompareUrl() {
  try {
    const u = new URL(location.href);
    if (compareIds.size) u.searchParams.set('compare', Array.from(compareIds).join(','));
    else u.searchParams.delete('compare');
    // 只改地址栏，不调 route()：否则发现页会整表重绘，刚勾的复选框全丢
    history.replaceState(history.state, '', u.pathname + (u.search ? u.search : '') + u.hash);
  } catch { /* 不支持 URL 的老浏览器就算了 */ }
}
function compareValueHtml(w, key) {
  const v = (() => {
    switch (key) {
      case 'type': return typesOf(w).join(' / ') || '—';
      case 'cat': return w.category || '—';
      case 'paid': return w.paid ? (PAID_MODELS[w.paidModel] || w.paidModel || '付费') : '免费';
      case 'lamp': return w.lampPrice > 0 ? `${w.lampPrice} 盏` : '无';
      case 'os': return w.openSource === true ? (w.repo ? '是 · 有仓库' : '是')
        : (w.openSource === false ? '否' : '未标注');
      case 'updated': return formatDate(w.updatedAt || w.createdAt);
      case 'views': return String(w.views || 0);
      case 'likes': return String(w.likes || 0);
      case 'favs': return String(w.favs || 0);
      case 'stage': return stageOf(w);
      default: return '—';
    }
  })();
  return escapeHtml(String(v));
}
async function openCompare() {
  const mask = $('compareModal'), body = $('compareBody');
  if (!mask || !body) return;
  if (compareIds.size < 2) { showToast('先勾至少 2 件作品', undefined, 'err'); return; }
  showModal(mask);
  body.innerHTML = '<div class="cm-empty">正在读这几件作品的资料…</div>';
  try {
    const list = (await Promise.all(Array.from(compareIds).map(id =>
      fetch('/api/works/' + encodeURIComponent(id), { cache: 'no-store' })
        .then(r => r.ok ? r.json() : null).catch(() => null)))).filter(Boolean);
    if (list.length < 2) throw new Error('有作品已经下架了，重新选一下');
    // 2026-12-17 对比工具使用账：弹窗对比成功弹出记一次，并把这一组作品记进对比组合
    trackCompare('modal');
    trackCompare('combo', list.map(w => w.id));
    const rows = [
      ['形态', 'type'], ['分类', 'cat'], ['收费', 'paid'], ['灯火解锁', 'lamp'],
      ['开源', 'os'], ['最近更新', 'updated'], ['浏览', 'views'], ['点赞', 'likes'],
      ['收藏', 'favs'], ['阶段', 'stage']
    ];
    body.innerHTML = `<div class="cmp-scroll"><table class="cmp-table">
      <thead><tr><th>对比项</th>${list.map(w => `<th><a href="/w/${encodeURIComponent(w.id)}" data-nav data-cmpg-out="${escapeHtml(w.id)}">${escapeHtml(w.title)}</a><span>@${escapeHtml(anamePlain(w))}</span></th>`).join('')}</tr></thead>
      <tbody>${rows.map(([label, key]) => `<tr><th>${label}</th>${list.map(w => `<td>${compareValueHtml(w, key)}</td>`).join('')}</tr>`).join('')}</tbody>
    </table></div>`;
  } catch (e) { body.innerHTML = `<p class="cm-empty">${escapeHtml(e.message || '读取失败')}</p>`; }
}
function setupCompare() {
  // 对比按钮：模式外点击进入模式，模式内打开对比弹窗
  [$('discCompareBtn'), $('discMCompareBtn')].filter(Boolean).forEach(b => {
    b.onclick = () => { if (!compareMode) setCompareMode(true); else openCompare(); };
  });
  // 退出按钮、弹窗里的「清空选择」都回到浏览态
  document.querySelectorAll('.cat-compare-exit').forEach(b => { b.onclick = () => setCompareMode(false); });
  // 2026-12-17 对比工具使用账：弹窗对比表里点作品标题去详情算一次「点进作品」
  const cmpBody = $('compareBody');
  if (cmpBody) cmpBody.addEventListener('click', e => {
    const a = e.target instanceof Element ? e.target.closest('[data-cmpg-out]') : null;
    if (a) trackCompare('out', [a.getAttribute('data-cmpg-out')]);
  });
  paintCompareCount();
  // 带 ?compare= 进来的（收藏的对比链接）直接落到对比模式，勾选框才看得见
  if (compareIds.size) setCompareMode(true);
  const close = $('closeCompare');
  if (close) close.onclick = () => hideModal($('compareModal'));
  if (typeof bindMaskClose === 'function') bindMaskClose($('compareModal'), () => hideModal($('compareModal')));
  const clear = $('compareClear');
  if (clear) clear.onclick = () => {
    compareIds.clear();
    document.querySelectorAll('[data-cmp-pick]').forEach(x => { x.checked = false; });
    paintCompareCount(); syncCompareUrl(); hideModal($('compareModal'));
  };
}

init();
// 2026-12-12 拆包：首屏画完、页面 load 后再闲时预取分包（见 ZMLazy.warm）。
// 放在 init 之后而不是之前，是为了让首屏那波请求和解析先占满管道。
// 2026-12-23：详情弹窗也拆成 detail 分包；它排在最前——点任意一张卡都要用到，
// 体积最小（约 20KB gz），先到先得；酒馆/投稿/成长三块仍按原节奏跟在后面。
// 2026-12-23 二轮瘦身：酒馆/投稿/成长三个分包合计 ~110KB gz，DOMContentLoaded+0.8s 就开拉会和
// 首屏图片/样式抢带宽（4G 下拖慢 LCP）。改成「首次交互（滚动/按键/点击）或 6 秒后」才预热：
// 正常用户滚一下或停留几秒后包就位，不点也不至于一直等；detail 仍按原节奏先预取。
ZMLazy.warm(['detail']);
(function preloadRestPacks() {
  var done = false;
  function go() {
    if (done) return; done = true;
    ZMLazy.warm(['bar', 'upload', 'grow']);
  }
  ['pointerdown', 'keydown', 'touchstart', 'wheel'].forEach(function (e) {
    window.addEventListener(e, go, { once: true, passive: true });
  });
  setTimeout(go, 6000);
})();
