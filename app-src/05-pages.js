const SITE_NAME = '造梦橱窗';
const SITE_NAME_EN = 'Dream Showcase';
const DEFAULT_TITLE = `${SITE_NAME} - 独立开发者作品收录榜 · 免费投稿网站/小程序/软件`;
const ZM_BOOT_PATH = location.pathname;
// 英文面 SPA 标题（2026-12-24）：服务端已按页写英文 <title>，首屏路由不再用中文标题覆盖；
// 站内切到这些页时用英文名，别把中文标题写回英文站。
const EN_TITLE_MAP = {
  '推荐': 'Promote', '灯火小铺': 'Lamp Shop', '合集': 'Topics', '发现': 'Discover',
  '逛一逛': 'Explore', '榜单': 'Ranking', '作品数据': 'Works data'
};

function setTitle(t) {
  // 2026-12-07：英文面首页的 <title> 由服务端 seo.head() 写成英文；route() 回首页再调
  // setTitle('') 会盖回中文站名（站长截图指出的标签页中文）。英文面空标题时不覆盖。
  if (typeof zmIsEnPath === 'function' && zmIsEnPath()) {
    if (!t) return;
    // 首屏：服务端标题已是英文就不动（保留完整 SEO 标题）
    if (location.pathname === ZM_BOOT_PATH && !/[\u4e00-\u9fff]/.test(document.title || '')) return;
    const en = EN_TITLE_MAP[t];
    if (en) { document.title = `${en} - ${SITE_NAME_EN}`; return; }
    // 其他未收录的标题：英文面下宁可不改，也别把中文写进 <title>
    if (/[\u4e00-\u9fff]/.test(t)) return;
  }
  document.title = t ? `${t} - ${SITE_NAME}` : DEFAULT_TITLE;
}

// 是否处于「完整页面」形态（/w/:id?full=1，用于分享与搜索引擎收录）
function isFullView() {
  const full = new URLSearchParams(location.search).get('full');
  return full === '1' || full === 'true';
}

// ---------- 完整页（?full=1）右侧动作栏 ----------
// SSR 只出骨架（seo.js 的 railHtml）：登录态、已赞/已收藏、是否自己的作品这些
// 访客相关的状态 SSR 不知道，这里拉一份 /api/works/:id 补——与详情弹窗同接口同口径。
// 动作全部复用既有链路，不另起炉灶：收藏 toggleFav、点赞与卡片扇面同一个接口、
// 送灯火 openWorkTipPanelHook（卡片直送同一套面板）、屏蔽 askBlockWork、
// 举报弹窗 reportForm（提交时读 state.currentWork.id，开弹窗前先补上）。
// 评论：评论 UI 只在详情弹窗里有一份（9678 起那套），这里借道 openWork 打开它，
// 不再复制一份评论渲染——两份源迟早打架。
let seoRailWork = null;
// 右栏作者名片：SSR 完整页 #seoAuthorCard 和整页详情 #detailAuthorCard 共用这一套。
// 数据都来自 /api/works/:id 的返回，不另发请求；未认领 / 匿名作品不出卡，
// 自己作品只出统计不出关注按钮。goHome 让调用方决定跳转方式（SSR 整页跳 / 详情 SPA 跳）。
function paintAuthorCard(card, w, goHome) {
  if (!card) return;
  if (!w.claimed || w.anonymous || !w.authorId) { card.style.display = 'none'; return; }
  // 详情模板是复用的 DOM：上一次匿名作品把卡藏了，这次切到有作者的作品得把内联 none 清掉
  card.style.display = '';
  const name = dname(w);
  const ava = card.querySelector('[data-seo-ava]');
  const nameBtn = card.querySelector('[data-seo-name]');
  const go = goHome || (() => { location.href = '/u/' + encodeURIComponent(w.authorId || w.author); });
  paintAvatar(ava, name, w.authorAvatar);
  ava.title = w.owned ? '查看我的主页' : `访问 @${name} 的主页`;
  ava.onclick = go;
  nameBtn.textContent = name;
  nameBtn.title = ava.title;
  nameBtn.onclick = go;
  const tags = w.authorTags || [];
  card.querySelector('[data-seo-badges]').innerHTML =
    (w.authorCert ? certPillHtml(w.authorCert) : '') +
    tags.filter(t => t !== CERT_TAG).map(t => tagBadgeHtml(t)).join('');
  card.querySelector('[data-seo-stats]').innerHTML = [
    ['作品', w.authorWorks || 0],
    ['获赞', w.authorLikes || 0],
    ['被收藏', w.authorFavs || 0],
    ['粉丝', w.authorFollowers || 0]
  ].map(([label, n]) => `<span class="dac-stat"><b>${fmtStatNum(n)}</b>${label}</span>`).join('');
  const follow = card.querySelector('[data-seo-follow]');
  follow.dataset.followRef = String(w.authorId || '');   // 和标题行那颗按钮对同一个作者，点完一起校准
  const canFollow = !w.owned && !!w.authorId && !(state.user && state.user.id === w.authorId);
  follow.style.display = canFollow ? 'flex' : 'none';
  if (canFollow) {
    paintFollowBtn(follow, w.authorFollowing === true, w.authorFollowers || 0);
    follow.onclick = () => toggleFollow(w.authorId, follow);
  }
  card.classList.add('is-ready');
}
function paintSeoAuthorCard(rail, w) {
  paintAuthorCard(rail.querySelector('#seoAuthorCard'), w);
}
function bindSeoRail() {
  const rail = $('seoRail');
  if (!rail) return;
  const id = rail.dataset.work || '';
  if (!id) return;
  // 文案 span 有专门的类名（sr-txt）：按钮里第一个 span 是图标，querySelector('span') 会误取
  const label = btn => btn.querySelector('.sr-txt');
  const likeBtn = rail.querySelector('[data-seo-like]');
  const favBtn = rail.querySelector('[data-fav]');
  const cmtBtn = rail.querySelector('[data-seo-cmt]');
  const tipBtn = rail.querySelector('[data-seo-tip]');
  const blockBtn = rail.querySelector('[data-seo-block]');
  const repBtn = rail.querySelector('[data-seo-report]');

  // 状态补齐：失败不拦互动（未登录也有匿名本机已赞标记可兜底）
  fetch(`/api/works/${encodeURIComponent(id)}`, { cache: 'no-store' })
    .then(r => r.json())
    .then(w => {
      if (!w || w.error) return;
      seoRailWork = w;
      paintSeoAuthorCard(rail, w);
      // AI 一句话点评（2026-11-26）：完整页 SSR 只有已生成的作品才有内容，没生成过的在这里补一次
      paintAiTakeBox(document.getElementById('seoAiTake'), w);
      if (likeBtn) {
        const liked = state.user ? w.liked === true : localStorage.getItem('liked:' + id) === '1';
        likeBtn.classList.toggle('active', liked);
        if (label(likeBtn)) label(likeBtn).textContent = liked ? '已赞' : '点赞';
      }
      // 自己的作品：与详情弹窗口径一致，不给点赞/收藏/屏蔽（举报留着）
      // 2026-12-04 送灯火已从 SSR 撤掉，tipBtn 取不到节点、下面这段显隐对它是空转；保留便于回滚
      [likeBtn, favBtn, tipBtn, blockBtn].forEach(b => {
        if (b) b.style.display = w.owned ? 'none' : '';
      });
    })
    .catch(() => {});
  if (favBtn) favBtn.classList.toggle('active', isFav(id));
  if (rail.dataset.bound === '1') return;
  rail.dataset.bound = '1';

  // 点赞：与卡片扇面（bindCardNode）同一接口、同一本机已赞标记
  if (likeBtn) likeBtn.addEventListener('click', async () => {
    if (likeBtn.disabled) return;
    const on = !likeBtn.classList.contains('active');
    likeBtn.disabled = true;
    try {
      const res = await fetch(`/api/works/${encodeURIComponent(id)}/like`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ on })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { showToast(data.error || '操作失败', undefined, 'err'); return; }
      if (data.self) { showToast('不能给自己的作品点赞', undefined, 'err'); return; }
      const now = data.liked === true;
      likeBtn.classList.toggle('active', now);
      if (label(likeBtn)) label(likeBtn).textContent = now ? '已赞' : '点赞';
      try {
        if (now) localStorage.setItem('liked:' + id, '1');
        else localStorage.removeItem('liked:' + id);
      } catch { /* 隐私模式写不进就算了 */ }
      showToast(now ? '已点赞' : '已取消点赞', undefined, 'ok');
      trackAction('like', { on: now ? '1' : '0' });
    } catch {
      showToast('网络异常，请稍后再试', undefined, 'err');
    } finally {
      likeBtn.disabled = false;
    }
  });

  // 收藏：toggleFav 里已含未登录弹登录、失败回滚；paintFavButtons 按 data-fav 全站刷
  if (favBtn) favBtn.addEventListener('click', async e => {
    e.stopPropagation();
    const added = await toggleFav(id);
    if (added === null) return;
    paintFavButtons(id);
    showToast(added ? '已加入收藏' : '已取消收藏', undefined, 'ok');
  });

  // 评论：进详情弹窗（评论列表 + 回复只在那一份）
  if (cmtBtn) cmtBtn.addEventListener('click', e => {
    e.stopPropagation();
    openWork(id);
  });

  // 送灯火：与卡片直送同一套面板（setupDetailActions 注入的 hook）
  // 2026-12-04 入口已下掉，SSR 不再出 data-seo-tip；这段保留给回滚，没有节点时不会绑上
  if (tipBtn) tipBtn.addEventListener('click', e => {
    e.stopPropagation();
    if (!state.user) { openAuth('login'); return; }
    if (!openWorkTipPanelHook) { showToast('页面还没准备好，刷新一下再试', undefined, 'err'); return; }
    openWorkTipPanelHook(id);
  });

  // 屏蔽：与卡片「不再看这个作品」同一个确认弹窗
  if (blockBtn) blockBtn.addEventListener('click', e => {
    e.stopPropagation();
    askBlockWork(id, rail.dataset.bwTitle || '', blockBtn);
  });

  // 举报：reportForm 的提交读 state.currentWork.id（详情弹窗那条链路），
  // 完整页没开过弹窗时先补一份最小上下文再开举报弹窗
  if (repBtn) repBtn.addEventListener('click', async e => {
    e.stopPropagation();
    // 与详情弹窗的「投诉」同口径：不设登录门槛（接口按 IP 限频），匿名也能提交
    if (!seoRailWork || seoRailWork.error) {
      try { seoRailWork = await (await fetch(`/api/works/${encodeURIComponent(id)}`, { cache: 'no-store' })).json(); } catch { /* 拿不到就用骨架数据顶 */ }
    }
    state.currentWork = (seoRailWork && !seoRailWork.error) ? seoRailWork : { id, title: rail.dataset.title || '' };
    showModal(reportModal);
  });
}

// 完整页图片轮播：SSR 把封面 + 宣传图全写进 DOM，这里接管成一次看一张
// （左右箭头 / 圆点 / 手机横划）。不自动播放——都是静态截图，自动切反而看不清。
// 脚本没跑起来时 CSS 保持原来的平铺，爬虫也能读全所有 <img>。
function bindSeoGallery() {
  const box = document.querySelector('#seoContent .seo-gallery[data-seo-carousel]');
  if (!box || box.dataset.bound === '1') return;
  const slides = Array.from(box.querySelectorAll('.sg-slide'));
  if (slides.length < 2) return;
  box.dataset.bound = '1';
  const dots = Array.from(box.querySelectorAll('.sg-dot'));
  const count = box.querySelector('.sg-count');
  let idx = 0;
  const show = n => {
    idx = (n + slides.length) % slides.length;
    slides.forEach((s, i) => s.classList.toggle('show', i === idx));
    dots.forEach((d, i) => { d.classList.toggle('on', i === idx); d.setAttribute('aria-current', i === idx ? 'true' : 'false'); });
    if (count) count.textContent = `${idx + 1} / ${slides.length}`;
  };
  const prev = box.querySelector('[data-sg-prev]');
  const next = box.querySelector('[data-sg-next]');
  if (prev) prev.addEventListener('click', () => show(idx - 1));
  if (next) next.addEventListener('click', () => show(idx + 1));
  dots.forEach((d, i) => d.addEventListener('click', () => show(i)));
  // 横划才切图，纵向滚页面不拦
  let tx = 0, ty = 0;
  box.addEventListener('touchstart', e => {
    const t = e.changedTouches && e.changedTouches[0];
    if (t) { tx = t.clientX; ty = t.clientY; }
  }, { passive: true });
  box.addEventListener('touchend', e => {
    const t = e.changedTouches && e.changedTouches[0];
    if (!t) return;
    const dx = t.clientX - tx, dy = t.clientY - ty;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.5) show(idx + (dx < 0 ? 1 : -1));
  }, { passive: true });
  box.classList.add('carousel-on');
  show(0);
}

// 服务端预渲染的内容块：只有「整页 SSR」那种（挂在 <main> 上）才需要清掉。
// 落在 #homeView 内的 SSR 区块是首页常驻的「最新收录」栏目，必须保留——
// 真人与爬虫共用同一份 HTML，切到别的视图时它会随 homeView 一起隐藏。
function removeSeoBlock() {
  // 整页 SSR 的区块挂在主内容区直属；#homeView 内的那份是常驻栏目，不能删
  const el = document.querySelector('main > #seoContent');
  if (el) el.remove();
}

// 整页打开 /u/、/rank、/bar 这类内页时，服务端把该页的 SSR 副本挂在 #homeView 末尾
// （SEO_HOME 占位符）：首屏靠 <html data-page> 藏起来给爬虫读，SPA 切回首页 / 打开详情
// 托底时 homeView 会重新显示，副本就漏在列表下面（「回首页了，主页还挂在页面下边」）。
// 首页自己的索引块 .seo-home 是常驻栏目，保留。style.css 里还有一条 CSS 兜底。
function stripForeignSeoBlocks() {
  document.querySelectorAll('#homeView > #seoContent').forEach(el => {
    if (!el.classList.contains('seo-home')) el.remove();
  });
}

// 首页品类 H1 补回（2026-12-03）：服务端 shell() 为了让内页「一页只有一个 H1」，
// 在渲染带 h1 的内页（作品详情 / 榜单 / 发现等）时会把壳里 hero 的
// <h1>独立开发者作品库</h1> 从 HTML 里物理删掉。真人若从那种内页整页进来，
// DOM 里就没有这个节点；之后 SPA 切回首页只切 display，它不会自己长回来，
// 首页便少了这行大字——站长反馈「切页面时这几个字偶尔丢失」。这里按模板原位补一份，
// 幂等：首屏从首页进来的 HTML 里本来就有，不重复插。英文态由 i18n 的观察者接手翻译。
function ensureHomeH1() {
  const hero = document.querySelector('#homeView .hero');
  if (!hero || hero.querySelector('h1')) return;
  const h = document.createElement('h1');
  h.textContent = '独立开发者作品库';
  // 2026-12-16 老访客首屏收缩：补回 H1 时把「展开介绍 / 收起介绍」两枚按钮一起带上
  // （各由 .returning 的有无决定是否显示），否则被服务端摘过 H1 再切回来的老访客没有出口切换。
  const cl = document.createElement('button');
  cl.type = 'button'; cl.className = 'hero-collapse'; cl.id = 'heroCollapseBtn';
  cl.textContent = '收起介绍'; cl.title = '收起首页完整介绍';
  h.appendChild(cl);
  const ex = document.createElement('button');
  ex.type = 'button'; ex.className = 'hero-expand'; ex.id = 'heroExpandBtn';
  ex.textContent = '展开介绍'; ex.title = '展开首页完整介绍';
  h.appendChild(ex);
  // 2026-12-26 站长反馈「胶囊按钮有时在右、有时在左」：12-23 起 H1 与「独立作品 · 持续更新」胶囊
  // 同包在 .hero-title-row（flex 行 space-between：H1 左、胶囊右）。服务端 shell() 给内页摘 H1 时，
  // 是把 title-row 里的 H1 摘走、只剩胶囊一颗；这里补回若还插到 hero 直接子级，title-row 永远只有
  // 胶囊，被 space-between 顶到行首最左、H1 反而跑到下一行——表现为「胶囊在标题上方左侧」。
  // 有 .hero-title-row 时必须插回行首（H1 左、胶囊右），和首页直出 HTML 的结构一致。
  const titleRow = hero.querySelector('.hero-title-row');
  if (titleRow) {
    titleRow.insertBefore(h, titleRow.firstChild);
    return;
  }
  // 2026-12-16：原插入锚点 .hero-title（副标题口号）已按站长要求删除，改用紧随 H1 之后、常驻的 .hero-brand-m 作锚点，
  // 保证「内页整页进来→切回首页」补回 H1 时仍落在 hero 顶部原位，不会掉到 firstChild 前面压住装饰层。
  const title = hero.querySelector('.hero-brand-m');
  hero.insertBefore(h, title || hero.firstChild);
}

function navigate(path) {
  history.pushState({}, '', zmUrl(path));
  route();
  // 2026-12-02 站长反馈：页脚「也想展示自己的作品」点进 /promote 后仍停在页脚。
  // SPA 只切 display，浏览器不会像整页加载那样自动回顶；route() 里的 restoreScroll()
  // 只服务详情/帖子返回的 keepList，普通跳转是空操作。这里统一在真跳转后回顶，
  // 覆盖所有漏写 scrollTo 的路由；放 route() 之后，keepList 的 rAF 还原和调用方后续的
  // 锚点/来源位置滚动仍能覆盖它。直接调 route() 的同页刷新不走这里，滚动位置不受影响。
  window.scrollTo(0, 0);
}

// 「我的收藏 / 我的点赞」已收编成独立页面 /favs、/likes（2026-11-12），
// 原先从其他页跳首页再滚到列表区的 scrollWorksHeadSoon 不再有使用场景，函数已删。

const SPA_VIEW_IDS = ['homeView', 'rankView', 'wishView', 'barComposeView', 'miniView', 'guideView', 'howtoView', 'authorView', 'listView', 'promoteView', 'lampShopView', 'discoverView', 'findView', 'topicView', 'compareView', 'newView', 'annualView', 'creatorsView', 'meView', 'myWorksView', 'settingsView', 'walletView', 'affiliateView', 'worksDataView', 'tasksView', 'favView', 'likeView', 'followView', 'barPostView', 'tagsView', 'tagView'];
// 关详情弹窗退回时「不藏、不重播进场动画」的视图 id。route() 在 keepList 时写入，
// showView()/closeAllViews() 消费；非退回路由一律是 null，行为与从前完全一致（2026-11-27）
let keptEnterViewId = null;
function motionOff() {
  return document.documentElement.classList.contains('dm-quiet')
    || !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}
// 视图进场动画要「每次切进来都重播」：先摘 class、读一次布局强制生效，再加回去。
// 只动 opacity/translate，不影响列表滚动位置和详情弹窗的返回链路。
function showView(id) {
  const el = $(id);
  if (!el) return;
  el.style.display = 'block';
  // 详情弹窗退回原视图时（keptEnterViewId，由 route() 在 keepList 时写入）：
  // 视图全程没离开过文档，别重播进场动画 —— 一重播整页 opacity:0 + 8px 上浮，
  // 就是用户说的「关弹窗页面抖一下」（2026-11-27）
  if (keptEnterViewId === id) return;
  el.classList.remove('dm-view-enter');
  if (motionOff()) return;
  void el.offsetWidth;
  el.classList.add('dm-view-enter');
}

function closeAllViews(keepId) {
  SPA_VIEW_IDS.forEach(id => {
    if (id === keepId) return;   // 详情退回的原视图不藏：藏了会把滚动位置钳回顶部，还得 rAF 拉回来（2026-11-27）
    const el = $(id);
    if (!el) return;
    el.style.display = 'none';
    el.classList.remove('dm-view-enter');
  });
  // 2026-12-03：站内跳转时把还开着的弹窗全收掉。原先只收 detailModal / statsModal，
  // 分享卡片、送灯火、登录等弹窗若在开着时被 navigate() 切走，会留在 modalStack 里，
  // syncModalInert 于是继续把 main/header/footer 全标 inert——页面看着正常但按钮全点不动，
  // 刷新才恢复。hideModal 最后一个出栈时会顺带清掉 inert 与锁滚，顺序从栈顶收即可。
  // 详情整页不进 modalStack，得单独收；漏了它切回列表后会变成一层固定暗遮罩。
  hideModal(detailModal);
  while (modalStack.length) hideModal(modalStack[modalStack.length - 1]);
  hideCollPop();           // 合集小面板跟着详情一起收
  closeQrZoom();   // 详情被关掉时二维码放大层一起收，别留一张盖住全屏的图
  closeImgFull();  // 全屏看图层同理：详情关了它必须跟着收
}

// 导航高亮：榜单页亮「榜单」，造梦酒馆页亮「造梦酒馆」，外宣指南页亮「外宣指南」，
// 收藏/点赞独立页亮头像下拉里对应的那条，其余按当前排序亮对应按钮
function updateNavActive() {
  const onRank = zmPath() === '/rank';
  const onWish = zmPath() === '/bar' || zmPath().startsWith('/bar/');
  const onGuide = zmPath() === '/guide';
  // 2026-11-27 站长改主意：首页不亮「发现」，只有进 /discover 才亮
  //（11-26 曾按站头参考图让首页也点亮，实际看着像误选中，撤掉）
  // 2026-12-20：顶导新增「主题」（主题墙 + /topic/:slug 专题主页），只亮「主题」不再亮「发现」
  // 2026-12-21：主题墙地址 /find → /topics
  // 2026-12-22：站长订正对外叫法统一为「专题」，顶导 .nav-topics 文案与 /topics、/topic/:slug 一致
  const onTopics = zmPath() === '/topics' || zmPath().startsWith('/topic/');
  const onDiscover = zmIsFindPath();
  const onCreators = zmPath() === '/creators';
  // 2026-12-13 每日之星 / 标签广场放出来到顶导，进这两个页要给新入口点亮（单标签页 /tag/:key 也算标签广场）
  const onStars = zmPath() === '/stars';
  const onTags = zmPath() === '/tags' || zmPath().startsWith('/tag/');
  const onMini = zmPath() === '/mini';
  const onColumn = zmPath() === '/column' || zmPath().startsWith('/column/');
  // 移动端底部 Tab 高亮：橱窗=首页/作品详情/作者页，其余按路径精确匹配。
  // 2026-12-10 站长定：底栏「发现」换成「酒馆」，所以 /bar 与 /bar/* 要亮酒馆那格；
  // /discover 已不在底栏（顶导仍保留入口），不再点亮任何底栏项，免得亮错格子。
  const p = zmPath();
  const tabKey = onWish ? 'bar'
    : p === '/me' || p === '/my-works' || p === '/following' || p.startsWith('/list/') ? 'me'
    : onRank ? 'rank'
    : (p === '/' || p.startsWith('/w/') || p.startsWith('/u/')) ? 'home'
    : (onDiscover || onTopics || onGuide || onMini || onColumn || onCreators) ? ''   // 发现/专题/指南/小程序专栏/精选专栏/造梦者书架不占底栏 Tab，全部不亮
    : 'home';
  document.querySelectorAll('.tab-item').forEach(t =>
    t.classList.toggle('active', t.dataset.tab === tabKey));
  const rankLink = document.querySelector('.nav-btn[href="/rank"]');
  if (rankLink) rankLink.classList.toggle('active', onRank);
  const wishLink = document.querySelector('.nav-btn[href="/bar"]');
  if (wishLink) wishLink.classList.toggle('active', onWish);
  const miniLink = document.querySelector('.nav-btn[href="/mini"]');
  if (miniLink) miniLink.classList.toggle('active', onMini);
  const guideLink = document.querySelector('.nav-btn[href="/guide"]');
  if (guideLink) guideLink.classList.toggle('active', onGuide);
  const discoverLink = document.querySelector('.nav-btn[href="/find"], .nav-btn[href="/discover"]');
  if (discoverLink) discoverLink.classList.toggle('active', onDiscover);
  const topicsLink = document.querySelector('.nav-btn[href="/topics"]');
  if (topicsLink) topicsLink.classList.toggle('active', onTopics);
  const creatorsLink = document.querySelector('.nav-btn[href="/creators"]');
  if (creatorsLink) creatorsLink.classList.toggle('active', onCreators);
  // 2026-12-13 新放出来的两个顶导入口，类名 nav-stars / nav-tags 只在站头出现，按 href 找更稳
  const starsLink = document.querySelector('.nav-btn[href="/stars"]');
  if (starsLink) starsLink.classList.toggle('active', onStars);
  const tagsLink = document.querySelector('.nav-btn[href="/tags"]');
  if (tagsLink) tagsLink.classList.toggle('active', onTags);
  // 2026-12-07 撤顶导「精选」后不再有 /column 的 nav-btn，故去掉高亮绑定；
  // onColumn 变量仍被上面的底 tab 兜底逻辑用着，别连变量一起删。
  // PC 排序按钮的选中态跟着 state.sort（H5 上这个按钮不显示，同步了也看不到）
  document.querySelectorAll('#sortToggle .st-btn').forEach(b =>
    b.classList.toggle('active', !onRank && !onWish && !onGuide && b.dataset.sort === state.sort));
}

// ---------- 造梦者书架（/creators）----------
// 公开 /api/creators：服务端按创作者聚合上线作品的去重访客，纯访客降序，剔匿名与站长。
// 站内 SPA view（2026-11-20 从独立页并入），切 tab 不整页刷新；2026-12-07 把「加载更多」改成真·分页。
// 2026-11-20 二改：① 两种排法（总访客 / 单件最佳——单件最佳 = 他访客数最高的那件作品）；
// ② 名字搜索（本地过滤，不请求）；③ 卡片上加关注按钮（复用 toggleFollow，游客点了弹登录）。
// 2026-11-20 三改：加「GitHub Star」榜——只收投稿到本站、开源、star≥50 的作品，作品卡（非作者卡）。
// 2026-12-07：站长要求补全 50 star 以上的项目并分页（原来只有 >100 的 12 件，且只能加载更多）。
// 数据走公开 /api/github-stars（content/github-star-picks.json 人工清单，star 每天自动核对），跟作者榜分池子存。
// 2026-11-22：加「企业认证」tab——走公开 /api/cert-products，含两类：企业主体作者的作品，
// 以及后台勾了「企业认证」的产品（已同步成作品库里的普通作品）。这里只做集中查看：
// 它们平时就跟普通作品一起进榜单、搜索和随便逛逛，认证作者本人也仍在作者榜里（名字后面多一枚蓝V）。
let crList = [], crPage = 1, crMode = 'uv', crQuery = '';
// 2026-12-23：服务端真分页（原一次拉 658 行 272KB，前端 12/页假分页）
let crTotal = 0, crHighlights = { works: 0, uv: 0 }, crLoadedPages = new Set(), crSrvSeq = 0;
const CR_SRV_PAGE = 36;               // 服务端一次 36 条＝3 个前端页，翻到未加载页再按需拉
function crPagerTotal() {
  return (crMode === 'uv' || crMode === 'top') && !crQuery.trim() ? crTotal : crList.length;
}
async function crFetchServerPage(page, q) {
  const seq = ++crSrvSeq;
  const qn = String(q || '').trim();
  const qs = '/api/creators?period=' + encodeURIComponent(crPeriod)
    + (qn ? '&q=' + encodeURIComponent(qn) + '&pageSize=all'
      : '&page=' + page + '&pageSize=' + CR_SRV_PAGE + (crMode === 'top' ? '&by=top' : ''));
  const r = await fetch(qs, { credentials: 'same-origin', headers: { Accept: 'application/json' }, cache: 'no-store' });
  const d = await r.json();
  if (seq !== crSrvSeq) return null;
  const add = Array.isArray(d && d.creators) ? d.creators : [];
  // 搜关键词时服务端已按 q 过滤全量；无关键词时按页增量追加，避免重复拉
  if (qn || page === 1) { crList = []; crLoadedPages.clear(); }
  const seen = new Set(crList.map(x => x.name || x.id));
  for (const x of add) { const k = x.name || x.id; if (!seen.has(k)) { seen.add(k); crList.push(x); } }
  if (!qn) crLoadedPages.add(page);
  crTotal = Number(d && d.total) || crList.length;
  if (!qn) crHighlights = { works: Number(d && d.works) || 0, uv: Number(d && d.uv) || 0 };
  return d;
}
// 2026-12-08 书架时间周期：all / month / week，只作用于「总访客 / 单件最佳」两个榜
let crPeriod = 'all';
let crStarList = [], crStarAt = '';   // GitHub Star 榜作品池 + 快照时间
let crSearchTimer = 0, crSearchSeq = 0; // 搜索防抖 + 请求竞态：旧结果不能盖掉新关键词
let crCertList = [];                  // 企业认证产品池
let crFollowed = new Set();   // 我已关注的作者 uid（登录才有；游客点按钮走 toggleFollow 的登录弹窗）
const CR_PAGE = 12;                   // 每页 12 张卡片（PC 四列三行，手机两列六行）
function crSorted() {
  const list = crList.slice();
  if (crMode === 'top') list.sort((a, b) => (b.topUv || 0) - (a.topUv || 0) || (b.uv || 0) - (a.uv || 0));
  else list.sort((a, b) => (b.uv || 0) - (a.uv || 0));
  const q = crQuery.trim().toLowerCase();
  if (!q) return list;
  // 拼音匹配由服务端字典完成；本地先不滤掉，等远程结果回来再画，避免命中项先被中文 includes 吞掉。
  if (/^[a-z0-9]+$/.test(q)) return list;
  return list.filter(r => String(r.name || '').toLowerCase().includes(q));
}
function crStarSorted() {
  // 2026-12-14 站长要求：GitHub Star 榜里匿名作者的作品先不列出来。
  // 只影响这一处展示：清单里的匿名件仍在作品库/搜索里，服务端接口不动，随时可撤回。
  // author 为空、'匿名' 或带空白都算匿名（跟 crStarCardHtml 的落字号口径一致）。
  const pool = crStarList.filter(w => {
    const a = String((w && w.author) || '').trim();
    return a && a !== '匿名';
  });
  const q = crQuery.trim().toLowerCase();
  if (!q) return pool;                             // 服务端已按 star 降序，过滤后顺序不变
  return pool.filter(w => [w.title, w.author, w.repo].some(v => String(v || '').toLowerCase().includes(q)));
}
function crCertSorted() {
  const q = crQuery.trim().toLowerCase();
  if (!q) return crCertList;                       // 后台录入顺序就是展示顺序
  return crCertList.filter(t => [t.name, t.desc, t.subject, t.author].some(v => String(v || '').toLowerCase().includes(q)));
}
// 企业认证卡：接口现在只返回作品，全部走站内详情（跟首页作品卡同口径）；整卡外链是老数据兜底。
// 卡片上的「企业认证」标是站方核验资质；工具卡底脚按后台勾的 partner 明示「合作」，
// 外链一律 nofollow sponsored。
function crCertCardHtml(t, i) {
  const rank = (i < 3 ? '<span class="cr-rank top">' + (i + 1) + '</span>' : '<span class="cr-rank">' + (i + 1) + '</span>');
  const mark = '<span class="cr-cert-mark">' + ic('shield') + '企业认证</span>';
  // 外部工具卡（老数据 / 接口没上线时的兜底）：首字 logo + 整卡外链
  if (!t.path) {
    const letter = escapeHtml(String(t.name || '?').trim().slice(0, 1).toUpperCase());
    const foot = t.partner ? '合作推广' : '站方核验';
    return '<a class="cr-card cr-cert-card" data-cert-id="' + escapeHtml(t.id || '') + '"' +
      ' href="' + escapeHtml(t.url) + '" target="_blank" rel="noopener nofollow sponsored"' +
      ' title="查看《' + escapeHtml(t.name) + '》产品主页">' +
      '<div class="cr-cert-cover">' + rank + mark + '<span class="cr-cert-logo">' + letter + '</span></div>' +
      '<div class="cr-body">' +
        '<div class="cr-cert-name" title="' + escapeHtml(t.name) + '">' + escapeHtml(t.name) + '</div>' +
        '<div class="cr-cert-desc">' + (t.desc ? escapeHtml(t.desc) : '经过站方核验的企业产品，好用就自己去试试。') + '</div>' +
        '<div class="cr-cert-foot"><span>' + escapeHtml(foot) + '</span><span class="cr-cert-go">去看看 ↗</span></div>' +
      '</div>' +
    '</a>';
  }
  // 企业主体作品：用作品封面，点开站内详情（data-nav 会被全局拦到 openWork，关弹窗回书架）
  const name = escapeHtml(String(t.name || '企业产品'));
  const tip = '企业认证 · 已核验主体：' + escapeHtml(t.subject || '') +
    (t.at ? '（' + escapeHtml(String(t.at).slice(0, 10)) + ' 核验）' : '');
  const cover = t.cover
    ? '<img src="' + escapeHtml(t.cover) + '" alt="" loading="lazy" />'
    : '<span class="cr-cert-logo">' + escapeHtml(String(t.name || '?').trim().slice(0, 1).toUpperCase()) + '</span>';
  return '<a class="cr-card cr-cert-card" href="' + escapeHtml(t.path) + '" data-nav title="查看《' + name + '》">' +
    '<div class="cr-cert-cover">' + rank +
      '<span class="cr-cert-mark" title="' + tip + '">' + ic('shield') + '企业认证</span>' + cover +
    '</div>' +
    '<div class="cr-body">' +
      '<div class="cr-cert-name" title="' + name + '">' + name + '</div>' +
      '<div class="cr-cert-desc">' + (t.desc ? escapeHtml(t.desc) : '经过站方核验的企业产品，点进去看看。') + '</div>' +
      '<div class="cr-cert-foot"><span>' + escapeHtml(t.author || '企业产品') + '</span><span class="cr-cert-go">看看详情 ↗</span></div>' +
    '</div>' +
  '</a>';
}
// 作品卡：整卡是 <a data-nav> 进详情页；star 做封面金色角标，仓库地址做卡脚小字。
// 不在卡里塞第二个 <a>（GitHub 外链）——嵌套链接非法，详情页本来就有外链入口。
function crStarCardHtml(w, i) {
  const inner =
    '<div class="cr-cover">' +
      (w.thumb ? '<img src="' + escapeHtml(w.thumb) + '" alt="" loading="lazy" />' : '<span class="cr-ph">作品封面</span>') +
      (i < 3 ? '<span class="cr-rank top">' + (i + 1) + '</span>' : '<span class="cr-rank">' + (i + 1) + '</span>') +
      '<span class="cr-star-num" title="GitHub star（快照）">★ ' + fmtStatNum(w.star) + '</span>' +
    '</div>' +
    '<div class="cr-body">' +
      '<div class="cr-star-title" title="' + escapeHtml(w.title) + '">' + escapeHtml(w.title) + '</div>' +
      '<div class="cr-star-meta">' +
        '<div class="cr-star-author">' +
          '<span class="cr-star-by">' + (w.author ? escapeHtml(w.author) : '匿名') + '</span>' +
          crFollowBtnHtml(w) +
        '</div>' +
        '<span class="cr-star-repo" title="' + escapeHtml(w.repo) + '">' + escapeHtml(String(w.repo || '').replace(/^https?:\/\/(www\.)?github\.com\//i, '').replace(/\/$/, '')) + '</span>' +
      '</div>' +
    '</div>';
  return '<a class="cr-card cr-star-card" href="' + escapeHtml(w.url || ('/w/' + encodeURIComponent(w.id))) + '" data-nav title="查看《' + escapeHtml(w.title) + '》">' + inner + '</a>';
}
function crFollowBtnHtml(r) {
  // 没入驻（无 uid，纯挂名）或就是自己：不出按钮
  if (!r.uid) return '';
  if (state.user && state.user.id === r.uid) return '';
  const on = crFollowed.has(r.uid);
  return '<button type="button" class="cr-follow' + (on ? ' is-on' : '') + '" data-ref="' + escapeHtml(r.uid) + '" aria-pressed="' + (on ? 'true' : 'false') + '">' +
    ic(on ? 'check' : 'plus') + (on ? '已关注' : '关注') +
    (r.followers ? '<span class="fb-num">' + fmtStatNum(r.followers) + '</span>' : '') +
    '</button>';
}
// 2026-12-16 站长参照腾讯「专家」卡片改了作者卡：书架不再拿作品封面当主视觉，整张卡先认人——
// 顶部是头像 + 名字（认证盾）+ 一行作品/访客数字，中间是作者简介（没写 bio 就用作品数兜一句），
// 再下是方向标签（服务端从作品分类/关键词提炼，旧接口没 tags 时留空），底部才是获赞和关注。
// 整张卡点进作者主页；作品不在卡面抢戏，只剩「单件最佳」排序下带一行代表作名当注脚。
function crAvatarHtml(r) {
  const name = String(r.name || '?').trim();
  if (r.avatar) return '<span class="cr-u-av"><img src="' + escapeHtml(r.avatar) + '" alt="" loading="lazy" /></span>';
  // 没头像（多数作者）：按名字算一个稳定色相，同一个人每次进来颜色一致，比统一灰底更像个人名片
  let h = 0;
  for (let k = 0; k < name.length; k++) h = (h * 31 + name.charCodeAt(k)) % 360;
  return '<span class="cr-u-av is-ph" style="--av-h:' + h + '" aria-hidden="true">' + escapeHtml(name.slice(0, 1).toUpperCase()) + '</span>';
}
function crCardHtml(r, i) {
  const isTop = crMode === 'top';
  const tags = Array.isArray(r.tags) ? r.tags.slice(0, 3) : [];
  // 没写 bio 的作者（绝大多数）：拿方向标签拟一句，别和下面那行数字重复报账
  const bio = String(r.bio || '').trim() ||
    (tags.length
      ? '专注' + tags.slice(0, 2).join('、') + '，已发布 ' + r.works + ' 件作品。'
      : '已发布 ' + r.works + ' 件作品，累计 ' + fmtStatNum(r.uv || 0) + ' 位访客到访。');
  // 2026-12-16：卡面底部列一两件高赞作品（纯文字、可点进作品页）；「单件最佳」排序下把代表作提到最前
  let wk = Array.isArray(r.worksTop) ? r.worksTop.slice(0, 2) : [];
  if (isTop && r.topId) {
    const k = wk.findIndex(x => x.id === r.topId);
    if (k > 0) wk.unshift(wk.splice(k, 1)[0]);
  }
  const worksHtml = wk.length
    ? '<div class="cr-u-works">' + wk.map(x =>
        '<a class="cr-u-work" href="/w/' + encodeURIComponent(x.id) + '" data-nav title="' + escapeHtml(x.title) + '">' +
          '<span class="cr-u-work-t">' + escapeHtml(x.title) + '</span>' +
          (x.likes > 0 ? '<span class="cr-u-work-l">赞 ' + fmtStatNum(x.likes) + '</span>' : '') +
        '</a>').join('') + '</div>'
    : '';
  // 整卡仍点进作者主页：外链改成铺满卡片的透明 <a>（z-index 1），
  // 按钮与作品链接抬到 z-index 2，不能把 <a> 套 <a>（浏览器会拆坏 DOM）
  const hit = r.path
    ? '<a class="cr-u-hit" href="' + escapeHtml(r.path) + '" data-nav aria-label="去 ' + escapeHtml(r.name) + ' 的主页" title="去 ' + escapeHtml(r.name) + ' 的主页"></a>'
    : '';
  const inner =
    hit +
    (i < 3 ? '<span class="cr-rank top">' + (i + 1) + '</span>' : '<span class="cr-rank">' + (i + 1) + '</span>') +
    '<div class="cr-u-hd">' +
      crAvatarHtml(r) +
      '<div class="cr-u-id">' +
        '<div class="cr-u-name-row">' +
          '<span class="cr-u-name">' + escapeHtml(r.name) + '</span>' +
          (r.cert && r.cert.subject
            ? '<span class="cr-cert-v" title="企业认证 · 已核验主体：' + escapeHtml(r.cert.subject) +
              (r.cert.at ? '（' + escapeHtml(String(r.cert.at).slice(0, 10)) + ' 核验）' : '') + '">' + ic('shield') + '</span>'
            : '') +
        '</div>' +
        '<div class="cr-u-sub">作品 <b>' + r.works + '</b><i></i>' +
          (isTop
            ? '单件 <b>' + fmtStatNum(r.topUv || 0) + '</b> 访客'
            : '访客 <b>' + fmtStatNum(r.uv || 0) + '</b>') +
        '</div>' +
      '</div>' +
    '</div>' +
    '<div class="cr-u-bio">' + escapeHtml(bio) + '</div>' +
    '<div class="cr-u-tags">' + tags.map(t => '<span class="cr-u-tag">' + escapeHtml(t) + '</span>').join('') + '</div>' +
    worksHtml +
    '<div class="cr-u-foot">' +
      '<span class="cr-u-foot-stats">获赞 <b>' + fmtStatNum(r.likes || 0) + '</b></span>' +
      crFollowBtnHtml(r) +
    '</div>';
  const cls = 'cr-card cr-ucard' + (isTop ? ' is-top' : '');
  return '<div class="' + cls + '">' + inner + '</div>';
}
function crCurrentList() {
  return crMode === 'cert' ? crCertSorted() : (crMode === 'star' ? crStarSorted() : crSorted());
}
// 2026-12-07 分页：页码保持连续，头尾+当前±1，中间断档用省略号，最多 7 个数字按钮。
function crRenderPager(total) {
  const box = $('crPager');
  if (!box) return;
  const pages = Math.max(1, Math.ceil(total / CR_PAGE));
  if (crPage > pages) crPage = pages;
  if (pages <= 1) { box.hidden = true; box.innerHTML = ''; return; }
  const btn = (n, label) => '<button type="button" data-cr-page="' + n + '"' +
    (n === crPage ? ' class="is-active" aria-current="page"' : '') +
    ' aria-label="第 ' + n + ' 页">' + escapeHtml(label || String(n)) + '</button>';
  const nums = [1, pages, crPage - 1, crPage, crPage + 1]
    .filter(n => n >= 1 && n <= pages)
    .filter((n, i, a) => a.indexOf(n) === i)
    .sort((a, b) => a - b);
  let mid = '', last = 0;
  for (const n of nums) {
    if (last && n - last > 1) mid += '<span class="cr-pager-gap">…</span>';
    mid += btn(n);
    last = n;
  }
  box.innerHTML = '<button type="button" data-cr-page="' + (crPage - 1) + '"' +
    (crPage === 1 ? ' disabled' : '') + '>上一页</button>' + mid +
    '<button type="button" data-cr-page="' + (crPage + 1) + '"' +
    (crPage === pages ? ' disabled' : '') + '>下一页</button>';
  box.hidden = false;
}
// 只重画当前页：翻页时别重置 crPage，也别动搜索词和 tab 选中态。
function crDrawPage() {
  const grid = $('crGrid');
  const list = crCurrentList();
  const pages = Math.max(1, Math.ceil(list.length / CR_PAGE));
  if (crPage > pages) crPage = pages;
  const start = (crPage - 1) * CR_PAGE;
  const next = list.slice(start, start + CR_PAGE);
  grid.innerHTML = next.map((r, k) =>
    crMode === 'cert' ? crCertCardHtml(r, start + k)
      : (crMode === 'star' ? crStarCardHtml(r, start + k) : crCardHtml(r, start + k))).join('');
  if (!list.length) grid.innerHTML = '<div class="cr-empty">' +
    (crQuery.trim()
      ? '没找到相关的' + (crMode === 'star' ? '开源作品' : crMode === 'cert' ? '企业产品' : '创作者')
      : crMode === 'cert'
        ? '还没有企业认证产品。<a href="/publish?kind=enterprise" data-nav>提交你的产品 →</a>'
        : '书架还在整理中，稍后再来看看') + '</div>';
  crRenderPager(crPagerTotal());
  try { if (window.Icons && Icons.hydrate) Icons.hydrate(grid); } catch { /* 图标脚本没加载就裸文字 */ }
}
// 2026-11-22 四改：概览行合并后不再重复报数（总人数在左边概览里），
// 这里只说「当前怎么排 / 搜到了几个」，一行灰字带过。
function crTallyText(n) {
  if (!n) return '';
  const q = crQuery.trim();
  if (crMode === 'cert') return q ? '找到 ' + n + ' 件企业产品' : '已核验企业主体 · 与普通作品同池参与榜单';
  if (crMode === 'star') {
    const snap = crStarAt ? ' · 数据截至 ' + String(crStarAt).slice(0, 10) : '';
    return (q ? '找到 ' + n + ' 件开源作品' : '按 GitHub Star 排序 · 共 ' + n + ' 件') + snap;
  }
  const pTxt = crPeriod === 'week' ? '近 7 天' : crPeriod === 'month' ? '近 30 天' : '';
  const base = '按' + (crMode === 'top' ? '单件作品访客' : '总访客') + '排序 · 共 ' + n + ' 位';
  return q ? '找到 ' + n + ' 位创作者' : (pTxt ? pTxt + ' · ' + base : base);
}
// 切 tab / 改搜索词都从第 1 页重新看起，跟原来的「加载更多」行为一致。
function crRepaint() {
  const list = crCurrentList();
  crPage = 1;
  const total = crPagerTotal();
  $('crTally').textContent = crTallyText(total);
  $('crGrid').classList.toggle('is-cert', crMode === 'cert');
  crDrawPage();
}
function crScrollToGrid() {
  const grid = $('crGrid');
  if (!grid) return;
  const top = grid.getBoundingClientRect().top + window.scrollY - 90;
  window.scrollTo({ top: Math.max(0, top), behavior: motionOff() ? 'auto' : 'smooth' });
}
// 2026-12-08：只换时间周期时重拉创作者榜，star / 企业认证榜不走这里（它们跟时间窗无关）。
// 请求带上 period，服务端按「该窗口内的访客」重新聚合（老作品这周有人看也算进这周的榜）；
// 回来只重画榜单区，不动 tab / 搜索框。
async function crReloadBoard() {
  try {
    await crFetchServerPage(1, crQuery.trim());
    crPage = 1;
    crRenderHighlights();
    crRepaint();
  } catch {
    showToast('榜单加载失败，再试一次', undefined, 'err');
  }
}
// 页头概览：三个数字从当前榜单数据现算，认证企业数从认证产品池按主体去重（
// 不再只数有访客的作者——新录的企业产品今天还没人访问，也得算进去）
// 右栏「刚刚上架」（2026-12-02）：最近 5 件，谁上架了什么。接口跟首页「最新」同口径，
// 但服务端会把置顶件提到前面——这里按 createdAt 再排一次，别让一件老置顶占掉新作名额。
function crNewTime(iso) {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return '';
  const now = new Date(), d = new Date(t);
  const day = x => x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0');
  if (day(d) === day(now)) {
    return '今天 ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }
  const y = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (day(d) === day(y)) return '昨天';
  return String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function crRenderNewWorks(items) {
  const wrap = $('crNewWrap'), list = $('crNewList');
  if (!wrap || !list) return;
  const works = (Array.isArray(items) ? items : []).filter(w => w && w.id)
    .slice().sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0)).slice(0, 5);
  wrap.hidden = !works.length;
  if (!works.length) { list.innerHTML = ''; return; }
  list.innerHTML = works.map(w => {
    const who = anamePlain(w) || '匿名';                        // 匿名作品只说「匿名」
    const name = w.titleName || w.title || '未命名作品';
    const when = crNewTime(w.createdAt);
    return '<a class="cr-new-item" href="/w/' + encodeURIComponent(w.id) + '" data-nav' +
      ' title="' + escapeHtml(who + ' 上架了《' + (w.title || name) + '》') + '">' +
      '<span class="cr-new-cover">' +
        (w.thumb ? '<img src="' + escapeHtml(w.thumb) + '" alt="" loading="lazy" onerror="this.remove()" />' : '') +
        '<i>' + escapeHtml(String(name).slice(0, 1)) + '</i>' +
      '</span>' +
      '<span class="cr-new-text">' +
        '<span class="cr-new-line"><b>' + escapeHtml(who) + '</b> 上架了</span>' +
        '<span class="cr-new-title">' + escapeHtml(name) + '</span>' +
      '</span>' +
      (when ? '<span class="cr-new-when">' + escapeHtml(when) + '</span>' : '') +
    '</a>';
  }).join('');
}
function crRenderHighlights() {
  const box = $('crHighlights');
  if (!box) return;
  // 2026-12-23：全榜数字取服务端汇总，翻页/按需加载不影响概览口径
  const fullBoard = (crMode === 'uv' || crMode === 'top') && !crQuery.trim() && crTotal > 0;
  const works = fullBoard ? crHighlights.works : crList.reduce((n, r) => n + (Number(r.works) || 0), 0);
  const uv = fullBoard ? crHighlights.uv : crList.reduce((n, r) => n + (Number(r.uv) || 0), 0);
  const cert = new Set(crCertList.map(t => t.subject).filter(Boolean)).size;
  const cells = [
    ['位创作者', fullBoard ? crTotal : crList.length],
    ['件作品', works],
    ['总访客', fmtStatNum(uv)]
  ];
  if (cert) cells.push(['家企业认证', cert, '已核验企业主体（按企业认证产品去重）']);
  box.innerHTML = cells.map(([label, value, title]) =>
    '<span class="cr-hl"' + (title ? ' title="' + escapeHtml(title) + '"' : '') + '><b>' + value + '</b>' + label + '</span>').join('');
}
async function loadCreators() {
  const grid = $('crGrid');
  if (!grid) return;
  crList = []; crPage = 1;
  crPeriod = 'all';   // 重进书架回到「全部」，别把上次的周/月窗口带过来
  document.querySelectorAll('[data-cr-period]').forEach(b => {
    const on = b.dataset.crPeriod === 'all';
    b.classList.toggle('is-active', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  grid.innerHTML = '';
  const pager = $('crPager');
  if (pager) { pager.hidden = true; pager.innerHTML = ''; }
  try {
    // 已登录就顺手拉「我关注的」：卡片按钮初始态要靠它画（关注关系只有服务端知道）
    const jobs = [
      crFetchServerPage(1, '').catch(() => null),
      fetch('/api/github-stars', { credentials: 'same-origin', headers: { Accept: 'application/json' } }).catch(() => null),
      fetch('/api/cert-products', { credentials: 'same-origin', headers: { Accept: 'application/json' } }).catch(() => null),
      // 右栏「刚刚上架」：只多拿一小批，前端按 createdAt 取前 5；接口挂了就当没有这块，别拖垮整个书架
      fetch('/api/works?sort=latest&pageSize=12', { credentials: 'same-origin', cache: 'no-store' }).catch(() => null)
    ];
    if (state.user) jobs.push(fetch('/api/me/following', { credentials: 'same-origin', cache: 'no-store' }));
    const [d, starRes, certRes, newRes, foll] = await Promise.all(jobs);
    if (starRes && starRes.ok) {
      const sd = await starRes.json().catch(() => null);
      crStarList = Array.isArray(sd && sd.items) ? sd.items : [];
      crStarAt = (sd && sd.at) || '';
    }
    if (certRes && certRes.ok) {
      const cd = await certRes.json().catch(() => null);
      crCertList = Array.isArray(cd && cd.items) ? cd.items : [];
    } else {
      // 接口万一没上线，用全局工具清单兜底（后台勾了企业认证的条目字段同口径）
      crCertList = (state.tools || []).filter(t => t && t.cert && t.active !== false).map(t => ({
        id: String(t.id || ''), name: String(t.name || ''), desc: String(t.desc || ''),
        detail: String(t.detail || ''), url: String(t.url || ''), partner: !!t.partner
      }));
    }
    if (foll && foll.ok) {
      const fd = await foll.json().catch(() => null);
      crFollowed = new Set(((fd && fd.items) || []).map(it => String(it.id)).filter(Boolean));
    }
    const newData = newRes && newRes.ok ? await newRes.json().catch(() => null) : null;
    crRenderHighlights();
    crRepaint();
    crRenderNewWorks(newData && newData.items);
  } catch (e) {
    grid.innerHTML = '<div class="cr-empty">书架暂时打不开，刷新试试</div>';
  }
}
document.addEventListener('click', async e => {
  // 分页按钮：只重画当前页并把视线带回卡片墙顶部，别动 tab / 搜索词。
  const pageBtn = e.target.closest('[data-cr-page]');
  if (pageBtn && !pageBtn.disabled) {
    const n = Number(pageBtn.dataset.crPage);
    if (Number.isFinite(n) && n >= 1 && n !== crPage) {
      // 服务端分页：翻到还没加载过的批次时，按页序把中间缺的批次连续补齐
      // （保证 crList 连续，直接点末页不会出现「只追加最后一小批、前面断层」）
      const srvPage = Math.ceil(n * CR_PAGE / CR_SRV_PAGE);
      if ((crMode === 'uv' || crMode === 'top') && !crQuery.trim()) {
        for (let p = 1; p <= srvPage; p++) {
          if (crLoadedPages.has(p)) continue;
          try { await crFetchServerPage(p, ''); }
          catch { showToast('榜单加载失败，再试一次', undefined, 'err'); return; }
        }
      }
      crPage = n; crDrawPage(); crScrollToGrid();
    }
    return;
  }
  // 2026-12-08 时间周期：只切周期，不重置搜索词，留在第 1 页看新窗口的榜
  const per = e.target.closest('[data-cr-period]');
  if (per) {
    const p = per.dataset.crPeriod;
    if (p === crPeriod) return;
    crPeriod = p;
    document.querySelectorAll('[data-cr-period]').forEach(b => {
      const on = b.dataset.crPeriod === p;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    crReloadBoard();
    return;
  }
  const pill = e.target.closest('[data-cr-mode]');
  if (pill) {
    if (pill.dataset.crMode === crMode) return;
    crMode = pill.dataset.crMode;
    document.querySelectorAll('[data-cr-mode]').forEach(b => {
      const on = b.dataset.crMode === crMode;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    // 时间周期只对「总访客 / 单件最佳」有意义，Star / 企业认证时收起
    const perWrap = $('crPeriod');
    if (perWrap) perWrap.hidden = !(crMode === 'uv' || crMode === 'top');
    const cs = $('crSearch');
    if (cs) cs.placeholder = crMode === 'star' ? '找一件开源作品…'
      : crMode === 'cert' ? '找一个企业产品…' : '找一位创作者…';
    // 普通创作者榜按当前维度（总访客 / 单件最佳）从服务端重新分页取第一页
    if (crMode === 'uv' || crMode === 'top') {
      crList = []; crLoadedPages.clear(); crTotal = 0;
      try { await crFetchServerPage(1, ''); } catch { /* 失败走空态 */ }
    }
    crRepaint();
    return;
  }
  // 外部工具认证卡：跟首页工具卡一样先弹详情（说清「这不是作品、是外部产品」），
  // 作品卡没有 data-cert-id，直接走全局 data-nav → openWork 进详情，关弹窗回书架。
  // 中键 / Ctrl+点 / 右键复制链接保持原生外链行为。
  const certCard = e.target.closest('.cr-cert-card[data-cert-id]');
  if (certCard) {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const t = crCertList.find(x => String(x.id) === certCard.dataset.certId);
    if (!t) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    openToolDetail(t);
    return;
  }
  // 卡片上的关注：整卡是 <a>，先拦住跳转，再走全站同一套 toggleFollow（游客会弹登录框）。
  // 用 stopImmediatePropagation：SPA 的 data-nav 拦截也在 document 上（且注册在这之后），
  // 普通 stopPropagation 拦不住同一节点的后注册监听器，点了关注还是会被带去作者主页。
  const fbtn = e.target.closest('.cr-follow');
  if (fbtn) {
    e.preventDefault();
    e.stopImmediatePropagation();
    const d = await toggleFollow(fbtn.dataset.ref, fbtn);
    if (!d) return;
    if (d.following) crFollowed.add(String(fbtn.dataset.ref));
    else crFollowed.delete(String(fbtn.dataset.ref));
  }
});
document.addEventListener('input', e => {
  if (e.target.id !== 'crSearch') return;
  crQuery = e.target.value || '';
  crRepaint();
  clearTimeout(crSearchTimer);
  const seq = ++crSearchSeq;
  // 2026-12-12：普通创作者先本地秒搜；站长等特殊账号由服务端按昵称/登录名补查。
  crSearchTimer = setTimeout(async () => {
    try {
      const d = await crFetchServerPage(1, crQuery.trim());
      if (seq !== crSearchSeq || !d) return;
      crPage = 1;
      crRepaint();
    } catch { /* 搜索请求失败时保留本地结果，不清空已输入的关键词 */ }
  }, 200);
});

// ---------- 发现页（移动端 Tab）：精选 + 平台专栏 ----------
// Android/iOS 顺序按手机机型排（UA 判断）；各专栏取热度前 6，空的自动隐藏，不占位
// ---------- 发现页（对齐小程序版式）：顶部胶囊切专栏，栏头 + 说明 + 数据条 + 双列卡片 ----------
// 顺序按用户要求：精选 → iOS → 安卓 → 小程序（2026-11-05）；Web 专区随后加入（2026-11-06）
const DISC_BASE_COLS = [
  { key: '精选', label: '精选', eyebrow: 'WEEKLY FEATURED', title: '本周精选', btn: '查看详情', statUnit: '件精选作品',
    desc: '按近 14 天访客、点赞、收藏的热度挑出来的作品，每天换一批顺序，总有一款合胃口。' },
  { key: 'iOS', label: 'iOS', eyebrow: 'iOS COLUMN', title: 'iOS 专栏', btn: '立即体验', statUnit: '个 iOS 作品',
    desc: 'iPhone 上的精选作品，点「立即体验」直达详情页，里面有对应的下载入口和完整介绍。' },
  { key: 'Android', label: '安卓', eyebrow: 'ANDROID COLUMN', title: '安卓专栏', btn: '立即体验', statUnit: '个安卓作品',
    desc: '安卓手机上的精选作品，点「立即体验」直达详情页，里面有对应的下载入口和完整介绍。' },
  { key: '小程序', label: '小程序', eyebrow: 'MINI PROGRAM COLUMN', title: '小程序专栏', btn: '扫码体验', statUnit: '个小程序', statScan: '个能扫码体验',
    desc: '小程序在浏览器里点不开，所以这里挑出来的作品都备了小程序码——点卡片上的「扫码体验」，长按就能识别，也能一键存到相册。' },
  { key: 'Web', label: 'Web', eyebrow: 'WEB COLUMN', title: 'Web 专区', btn: '立即体验', statUnit: '个 Web 作品',
    desc: '浏览器里打开就能用的网页作品，电脑手机都通吃。点「立即体验」直达详情页，里面有对应的网址入口和完整介绍。' },
  // 游戏专栏起：分类维度专栏（其余都是形态维度）——按「娱乐游戏」等分类聚合，跨平台。
  // 取数走 /api/works?category=…（loadDiscover 里有专属分支，DISC_CAT_COLS 登记在案），
  // 不与平台专栏互斥，一件作品可以同时出现在平台专栏和分类专栏。
  { key: '游戏', label: '游戏', eyebrow: 'GAMES COLUMN', title: '游戏专栏', btn: '立即体验', statUnit: '个游戏作品',
    desc: '能直接开玩的小游戏都在这儿：休闲闯关、双人对战、解谜互动，手机电脑都能玩。点「立即体验」直达详情页，联机对战记得看说明里的玩法。' },
  { key: '效率工具', label: '效率', eyebrow: 'PRODUCTIVITY COLUMN', title: '效率工具专栏', btn: '立即体验', statUnit: '个效率工具',
    desc: '提升效率的小工具都在这儿：记一下、算一算、理一理，电脑手机都能用。点「立即体验」直达详情页，里面有对应的入口和完整介绍。' },
  { key: '学习教育', label: '学习', eyebrow: 'LEARNING COLUMN', title: '学习教育专栏', btn: '立即体验', statUnit: '个学习作品',
    desc: '能学到东西的小作品：背单词、练题、查资料，碎片时间刚好用。点「立即体验」直达详情页，里面有对应的入口和完整介绍。' },
  { key: '开发工具', label: '开发', eyebrow: 'DEV TOOLS COLUMN', title: '开发工具专栏', btn: '立即体验', statUnit: '个开发工具',
    desc: '给开发者的小工具：格式转换、正则调试、接口测试，写代码路上顺手就用上。点「立即体验」直达详情页，里面有对应的入口和完整介绍。' },
  { key: '悠闲放松', label: '放松', eyebrow: 'RELAX COLUMN', title: '悠闲放松专栏', btn: '立即体验', statUnit: '个放松作品',
    desc: '白噪音、呼吸练习、电子宠物、减压小游戏……没有 KPI，纯粹让你歇口气，点开即用。适合工作间隙两分钟或睡前慢慢翻。' }
  // 「AI 应用」暂不上：数据里没有这个分类、作品也没有 tags 字段，筛不出来；等给作品打好标再开。
];
// 「其他形态」专栏（macOS / Windows / Linux / 浏览器插件 / 机器人 / API + 后台自定义形态）：
// 从 /api/type-meta 动态补齐，只补有作品的（count=0 的点进去是空列表，纯属噪音——与 PC 首页筛选同口径）。
// 会话内缓存一次；形态元数据拉不到就维持上面 5 个固定专栏，不新增。
// 分类维度专栏的 key 登记表：这些胶囊按分类取数（跨形态聚合），其余胶囊按形态 type 筛。
// 「游戏」的 key 与分类名不同（分类叫「娱乐游戏」），特判翻译；其余 key 即分类名。
const DISC_CAT_COLS = ['游戏', '效率工具', '学习教育', '开发工具', '悠闲放松'];
let discExtraCols = null;
async function discColsAll() {
  if (discExtraCols) return DISC_BASE_COLS.concat(discExtraCols);
  try {
    const meta = await (await fetch('/api/type-meta', { cache: 'no-store' })).json();
    const fixed = DISC_BASE_COLS.map(c => c.key);
    const DESC = {
      'macOS': 'Mac 上的精选作品，点「立即体验」直达详情页，里面有对应的下载入口和完整介绍。',
      'Windows': 'Windows 上的精选作品，点「立即体验」直达详情页，里面有对应的下载入口和完整介绍。',
      'Linux': 'Linux 上的精选作品，点「立即体验」直达详情页，里面有对应的下载入口和完整介绍。',
      '浏览器插件': '装进浏览器就能用的插件作品，点「立即体验」直达详情页，里面有对应的安装入口和完整介绍。',
      '机器人': '能直接对话聊天的机器人作品，点「立即体验」直达详情页，里面有对应的体验入口和完整介绍。',
      'API': '给开发者调用的 API 服务，点「立即体验」直达详情页，里面有对应的文档入口和完整介绍。'
    };
    discExtraCols = (Array.isArray(meta) ? meta : [])
      .filter(t => t && t.name && fixed.indexOf(t.name) === -1 && (t.count || 0) > 0)
      .map(t => ({
        key: t.name, label: t.name, eyebrow: 'TYPE COLUMN', title: t.name + ' 专栏', btn: '立即体验', statUnit: '个' + t.name + '作品',
        desc: DESC[t.name] || ('「' + t.name + '」形态的作品都在这里，点「立即体验」直达详情页，里面有对应的入口和完整介绍。')
      }));
  } catch { discExtraCols = []; }
  return DISC_BASE_COLS.concat(discExtraCols);
}
let discTab = '';      // 当前选中的胶囊；空 = 未初始化（进页面时按 UA 选默认）
let discTabRestored = false;   // 「记住我的选择」里的专栏只恢复一次，之后以用户手点的为准
let discCache = {};    // key -> { items, total, scan }：会话内缓存，来回切胶囊不重复拉接口
let discLoaded = '';   // 上一次渲染的专栏，前进/后退回到同页不重渲染（滚动位置不丢）
function defaultDiscKey() {
  const ua = navigator.userAgent || '';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'iOS';
  if (/Android/i.test(ua)) return 'Android';
  return '小程序';
}
function discCardHtml(w, col) {
  const scan = !!(w.qrcode || w.qrSrc);
  const [ctName, ctIntro] = cardTitleLines(w);
  return `
    <div class="card disc-card" data-id="${w.id}">
      <a class="card-link" href="/w/${w.id}" aria-label="查看《${escapeHtml(w.title)}》完整页面"></a>
      <div class="card-img-wrap">
        <img class="card-img" src="${imgUrl(w.thumb, 400)}" srcset="${imgSet(w.thumb)}"
             sizes="(max-width: 640px) 45vw, (max-width: 1024px) 30vw, 260px"
             alt="${escapeHtml(w.title)}" width="800" height="600" loading="lazy" />
        ${col.key === '小程序' && scan ? '<span class="disc-scan-badge">可扫码</span>' : ''}
        ${limitedRewardHtml(w, 'card-lt')}
      </div>
      <div class="card-body">
        <div class="card-title">${escapeHtml(ctName)}</div>
        ${ctIntro ? `<div class="disc-intro">${escapeHtml(ctIntro)}</div>` : ''}
        <div class="card-meta disc-meta">
          <span class="card-author"><span class="author-name">@${escapeHtml(anamePlain(w))}</span></span>
          <span class="disc-favs"><span class="ico s-ico">${ic('fav')}</span>${w.favs || 0}</span>
        </div>
        <button type="button" class="disc-btn" data-disc-open="${w.id}" data-disc-qr="${scan ? 1 : 0}">${col.btn}</button>
        <label class="cmp-pick" title="加入对比（最多 3 件）"><input type="checkbox" data-cmp-pick="${w.id}"${compareIds.has(w.id) ? ' checked' : ''} /><span>加入对比</span></label>
      </div>
    </div>`;
}
function renderDiscPanel(col, data) {
  // 英文模式：专栏内把海外作品提到前面（2026-12-03），只调顺序不减数量。
  // 注意用局部 items，不回写 data.items —— 缓存里的原始顺序还要给中文模式用。
  const items = preferOverseas(data.items || []);
  const panel = $('discPanel');
  if (!items.length) {
    panel.innerHTML = '<div class="comment-empty">这个专栏还在等第一批作品，快来提交～</div>';
    return;
  }
  panel.innerHTML = `
    <section class="disc-col">
      <span class="disc-eyebrow">${col.eyebrow}</span>
      <h2 class="disc-title">${escapeHtml(col.title)}</h2>
      <p class="disc-desc">${escapeHtml(col.desc)}</p>
      <div class="disc-stats">
        <div class="disc-stat"><b>${data.total}</b><span>${col.statUnit}</span></div>
        ${col.statScan ? `<div class="disc-stat-sep"></div><div class="disc-stat"><b>${data.scan}</b><span>${col.statScan}</span></div>` : ''}
      </div>
      <div class="disc-grid">${items.map(w => discCardHtml(w, col)).join('')}</div>
    </section>`;
  bindCards(panel);
  panel.querySelectorAll('[data-disc-open]').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      const id = btn.dataset.discOpen;
      if (btn.dataset.discQr !== '1') { openWork(id); return; }
      // 有码：直接弹大码（和详情页「放大」同款），记一次扫码意图
      const w = items.find(x => String(x.id) === String(id));
      if (!w) { openWork(id); return; }
      trackAction(id, 'scan_intent', 'discover');
      openQrZoom(w.qrSrc || w.qrcode, col.key === '小程序' ? '用微信扫一扫打开小程序，长按可保存' : '手机扫码打开作品');
    });
  });
}
async function loadDiscover() {
  const chips = $('discChips');
  // 「记住我的选择」里的专栏：只在首次进页面恢复一次，之后以用户手点的 tab 为准
  if (!discTabRestored) {
    discTabRestored = true;
    if (discPcRemember) {
      const s = readDiscSel();
      if (s && typeof s.mtab === 'string' && s.mtab) discTab = s.mtab;
    }
  }
  if (!discTab) discTab = defaultDiscKey();
  const colsAll = await discColsAll();
  const drawChips = () => {
    chips.innerHTML = colsAll.map(c =>
      `<button type="button" class="disc-chip${c.key === discTab ? ' active' : ''}" data-disc-tab="${escapeHtml(c.key)}" role="tab" aria-selected="${c.key === discTab}">${escapeHtml(c.label)}</button>`).join('');
  };
  drawChips();
  chips.querySelectorAll('[data-disc-tab]').forEach(b => {
    b.onclick = () => {
      if (b.dataset.discTab === discTab) return;
      discTab = b.dataset.discTab;
      // Umami 发现页偏好（2026-12-18）：H5 专栏 tab
      trackUmami('discover_action', { action: 'tab', key: discTab, surface: 'h5' });
      saveDiscSel('m');
      drawChips();
      loadDiscover();
    };
  });
  // 记住的专栏可能已经下线（那类作品全删了、专栏跟着消失）：退回第一个专栏，别让整页空白
  let col = colsAll.find(c => c.key === discTab);
  if (!col) { discTab = (colsAll[0] || {}).key || ''; col = colsAll[0]; }
  if (!col) return;
  if (discLoaded === col.key && discCache[col.key]) return;
  discLoaded = col.key;
  $('discPanel').innerHTML = dmLoadHtml('正在点亮橱窗…');
  try {
    if (!discCache[col.key]) {
      if (col.key === '精选') {
        const d = await (await fetch('/api/featured?disc=1', { cache: 'no-store' })).json();
        const items = Array.isArray(d.list) ? d.list : [];
        discCache[col.key] = { items, total: items.length };
      } else if (DISC_CAT_COLS.indexOf(col.key) !== -1) {
        // 分类专栏按分类取数，跨形态聚合；「游戏」→ 娱乐游戏，其余 key 即分类名
        const cat = col.key === '游戏' ? '娱乐游戏' : col.key;
        const d = await (await fetch(`/api/works?sort=hot&category=${encodeURIComponent(cat)}&page=1&pageSize=100&disc=1`, { cache: 'no-store' })).json();
        const items = Array.isArray(d.items) ? d.items : [];
        discCache[col.key] = { items, total: d.total || items.length };
      } else {
        const d = await (await fetch(`/api/works?sort=hot&type=${encodeURIComponent(col.key)}&page=1&pageSize=100&disc=1`, { cache: 'no-store' })).json();
        const items = Array.isArray(d.items) ? d.items : [];
        discCache[col.key] = { items, total: d.total || items.length, scan: items.filter(w => w.qrcode || w.qrSrc).length };
      }
    }
    renderDiscPanel(col, discCache[col.key]);
  } catch {
    $('discPanel').innerHTML = '<div class="comment-empty">加载失败，稍后再来，或回橱窗逛逛～</div>';
  }
}

// ---------- 发现页 PC 版式（2026-11-18）：左分类侧栏 + 右内容网格 ----------
// 与移动端专栏版式共用 /discover 路由：≥641px 走这版（.disc-pc），≤640px 走上面 loadDiscover 那版。
// 首屏只用服务端直出的 24 件；筛选或主动点“加载全部作品”时才补全池子，
// 分类计数 / 筛选 / 排序 / 快搜都在本地现算，切换筛选不重复请求。
// 卡片直接复用站内 cardHtml + bindCards：点赞/收藏/屏蔽/详情弹窗行为与首页完全同源。
const DISC_PC_CAT_ICO = {
  // 2026-12-11 站长要的分类图标：线上现行 13 类逐个配专属图标 + 配色。
  // 为什么描边款优先：cat-ico 底色是彩色、图标走 currentColor→白，描边款（briefcase/leaf/chat…）
  // 落上去是干净白线；palette/api 这类写死色填充的会跟底色糊在一起，只给存量类保留。
  // 旧的分类名（改版前存量作品仍在用）一律保留映射，删了老作品又变回灰色占位。
  '职场办公': ['briefcase', '#3e8ed0'], '居家生活': ['home', '#d9702a'], '内容创作': ['palette', '#e05a8a'],
  '学习充电': ['gradcap', '#4a7fd6'], '娱乐游戏': ['fire', '#d9582b'], '休闲放松': ['leaf', '#2f8c70'],
  '兴趣社区': ['chat', '#d24b8c'], '旅行户外': ['compass', '#2f9ece'], '求职应聘': ['idbadge', '#2e9e6b'],
  '发现好站': ['star', '#7a5cd6'], '编程开发': ['layers', '#5b5bd6'], '投资理财': ['coin', '#b57c15'],
  '阅读资讯': ['journal', '#6a7fd6'], '运动健康': ['heart', '#2e9e6b'],
  // —— 以下为改版前的存量分类，保留映射，避免老作品图标丢失 ——
  '效率工具': ['bolt', '#5b5bd6'], '生活助手': ['bulb', '#f0a020'],
  '学习教育': ['journal', '#3b82f6'], '开发工具': ['api', '#2f9e7e'],
  '自媒体工具': ['megaphone', '#d24b8c'], '音乐媒体': ['chart', '#8b5cf6'], '手工 DIY': ['shapes', '#e08a2e'],
  '亲子时光': ['heart', '#ef6a6a'], '刷题网站': ['question', '#4f7ad6'], '悠闲放松': ['clock', '#7a9cc6'],
  '玄学占卜': ['sparkle', '#9b6fd4'], '广播播客': ['bar', '#5aa6b8'], '众言社区': ['chat', '#4a9c8f'],
  '个人站': ['home', '#6f7fd6'], '个人博客': ['home', '#6f7fd6'], '日常办公': ['folder', '#5f8fd0'],
  '导航': ['globe', '#2fa39c'], '户外运动': ['fire', '#e0743c'],
  '创作设计': ['palette', '#e05a8a'], '实体生意': ['folder', '#5f8fd0'], '客户拓展': ['chat', '#4a9c8f'],
  '行业应用': ['briefcase', '#3e8ed0'], '互动游戏': ['gamepad', '#7a5cd6'], '生活决策': ['scale', '#d98a2b'],
  '办公助手': ['folder', '#5f8fd0'], '求职帮手': ['idbadge', '#2e9e6b'], '图片处理': ['image', '#b05cd6'],
  '3D效果': ['cube', '#5b5bd6'], '解压放松': ['leaf', '#5aa86b'], '卡牌游戏': ['cards', '#d05a5a'],
  '旅游观光': ['compass', '#2f9ece'], '知识科普': ['gradcap', '#4a7fd6'], '导航网站': ['globe', '#2fa39c']
};
const discPcState = { cat: '', type: '', q: '', sort: 'fair' };
let discPcLoadTip = 0;        // 「加载太久」换文案的定时器（见 renderDiscoverPc）
let discPcSkelTimer = 0;      // 骨架延迟出现的定时器：秒回时不闪，真慢了才摆出来
// ---------- 发现页「记住我的选择」（dm_disc_remember / dm_disc_sel） ----------
// 记的是这一页的三项「逛的口味」：平台胶囊、左侧分类、排序。侧栏搜索词不记——那是一次性的快筛，
// 记下来下次进来就只剩一两条，用户会以为整站没了。
// 与首页那条 dm_filters 完全分家：首页记形态/场景/分类/开源/时间，是给「最新/最热」列表用的；
// 这里记的是发现页自己的筛选，两套互相不覆盖（同一个分类名在两边口径也不同）。
// 默认不记：发现页本来就是逛的地方，上来先给全站。
const DISC_MEM_KEY = 'dm_disc_remember';
const DISC_SEL_KEY = 'dm_disc_sel';
let discPcRemember = readDiscRemember();   // 开关本身也记本机，否则下次进来又变未勾、看着像没记住
let discSelRestored = false;   // 恢复只做一次，别把用户本次会话里手点的选择又盖回旧值
function readDiscRemember() {
  try { return localStorage.getItem(DISC_MEM_KEY) === '1'; } catch { return false; }   // 隐私模式读不到：当没勾
}
function readDiscSel() {
  if (!readDiscRemember()) return null;   // 开关关着就不理旧存档（用户可能刚取消勾选）
  try {
    const s = JSON.parse(localStorage.getItem(DISC_SEL_KEY) || 'null');
    return (s && typeof s === 'object') ? s : null;
  } catch { return null; }
}
// 只更新「谁改了的那一半」：PC 端改筛选只写 cat/type/sort，手机端点专栏只写 mtab。
// 全量覆盖会出这种事：电脑上记住「效率工具 + Windows + 最热」，回头在手机上点了个专栏，
// PC 那三个值被默认值冲成空 —— 两套版式共用一份档案，就必须各写各的格子。
function saveDiscSel(part) {
  if (!discPcRemember) return;
  try {
    const next = readDiscSel() || {};
    if (!part || part === 'pc') {
      next.cat = discPcState.cat; next.type = discPcState.type; next.sort = discPcState.sort;
    }
    if (!part || part === 'm') next.mtab = discTab || '';
    localStorage.setItem(DISC_MEM_KEY, '1');
    localStorage.setItem(DISC_SEL_KEY, JSON.stringify(next));
  } catch { /* 隐私模式存不了，本次会话内照样生效 */ }
}
function clearDiscSel() {
  try { localStorage.removeItem(DISC_MEM_KEY); localStorage.removeItem(DISC_SEL_KEY); } catch {}
}
// 勾选态 / 说明文字的唯一同步口：渲染完侧栏与首屏后调一次，勾选toggle 也调它。
// PC 和手机两条开关共用 discPcRemember，一处改了另一处立刻跟上（同一块 DOM 里只是显示与否）。
function syncDiscRemember() {
  ['discPcRemember', 'discMRemember'].forEach(id => {
    const b = $(id);
    if (b && b.checked !== discPcRemember) b.checked = discPcRemember;
  });
}
// 平台专区（2026-11-18）：侧栏固定一组按平台逛的入口，与顶部平台胶囊共用 discPcState.type，两处联动高亮。
// 专区哨兵（type 不在 TYPES 平台白名单里，走各自的判定函数）：'appstore' 只认官方商店链接，
// 'ios-notstore' 是它的补集——iOS 作品但下载链接不在 apps.apple.com（TestFlight / 蒲公英 / 产品主页直链等）；
// 'oss' 与开源徽章同口径（openSource === true）。
// 'overseas'（2026-12-02 站长要的「海外」专区）：纯英文站 + 网站里能中外文切换的都算海外。
//   口径靠后台逐件核实后勾「海外站标记」，存进作品的 overseas 字段；发现页只认字段，不再写死名单。
// 'game'（游戏专区，按分类「娱乐游戏」聚合）2026-11-19 站长拍板撤掉：游戏找分类入口就够，不占侧栏一行。
//   哨兵里也一并删掉——老存档里 type:'game' 过不了校验会自动落回「全部平台」，不会锁死空页。
const DISC_ZONE_SENTINELS = ['appstore', 'ios-notstore', 'oss', 'overseas'];
const DISC_PC_ZONES = [
  // 2026-12-02 站长要求把「网页」提到平台专区首位：作品里网页形态占比最大（300+ 件），
  // 放第一行能少滚动一次就看到主入口；其余平台顺序保持原样。
  { type: 'Web', label: '网页', ico: 'web', color: '#5b5bd6', title: '网页专区',
    desc: '浏览器打开就能用的网页作品，电脑手机都通吃。' },
  { type: 'appstore', label: 'App Store', ico: 'ios', color: '#2f7cf6', title: 'App Store 专区',
    desc: '已上架 App Store 的 iPhone 应用：只认 apps.apple.com 官方商店链接，点详情页「下载」直达。' },
  { type: 'ios-notstore', label: 'iOS（非商店）', ico: 'ios', color: '#5ac8fa', title: 'iOS 非商店专区',
    desc: '没走 App Store 的 iPhone 作品：TestFlight、蒲公英、产品主页直链都算，点详情页拿安装入口。' },
  { type: '小程序', label: '小程序', ico: 'mini', color: '#07c160', title: '小程序专区',
    desc: '在微信里打开的小程序作品，详情页备好了小程序码，扫码即用。' },
  { type: 'Windows', label: 'Windows', ico: 'win', color: '#0078d4', title: 'Windows 专区',
    desc: 'Windows 电脑上使用的作品，详情页里有对应的下载或安装入口。' },
  { type: 'Android', label: '安卓', ico: 'android', color: '#3ddc84', title: '安卓专区',
    desc: '安卓手机上的精选作品，详情页里有对应的下载入口和完整介绍。' },
  { type: 'macOS', label: 'Mac', ico: 'mac', color: '#6e6e73', title: 'Mac 专区',
    desc: 'Mac 上的精选作品，详情页里有对应的下载入口和完整介绍。' },
  // 2026-11-19 追加非平台维度：开源（标注口径）；原一并加的「游戏」当天撤掉，不占侧栏一行
  { type: 'oss', label: '开源', ico: 'github', color: '#24292f', title: '开源专区',
    desc: '标注了「开源」的作品：源码仓库都落在 GitHub / Gitee 等托管站，喜欢就去点个 star。' },
  // 2026-12-02 追加非平台维度：海外（纯英文站 / 中外文可切换），与「开源」同放在平台专区末尾
  { type: 'overseas', label: '海外', ico: 'globe', color: '#2fa39c', title: '海外专区',
    desc: '纯英文网站，或者网站里支持中文与外文切换的作品，点开就能直接体验。' }
];
// discPcFromZone：平台筛选是否来自侧栏专区（哨兵口径必来自专区）。2026-11-19 起胶囊条不再因它收起，
// 这个标志只留作来源标记；点胶囊（含「全部平台」）或再点一次已选专区都会把它翻回去。
// 只在内存里记，不进 localStorage：恢复存档时只有专区哨兵能确定出自专区，其余按胶囊处理。
let discPcFromZone = false;
// 恢复上次记住的选择：必须等 DISC_PC_ZONES / TYPES 都就位（上面几个 const 的 TDZ），
// 所以不能在 discPcState 定义处直接读档。分类名还要等 /api/categories 回来才能验，交给 applyDiscSavedSel 的调用点。
function applyDiscSavedSel() {
  if (!discPcRemember) return;
  const s = readDiscSel();
  if (!s) return;
  // type：'' 是「全部平台」，专区哨兵走各自口径，其余按平台名白名单（脏值不认，否则整页 0 条）
  if (typeof s.type === 'string' && (s.type === '' || DISC_ZONE_SENTINELS.includes(s.type) || TYPES.includes(s.type))) {
    discPcState.type = s.type;
    discPcFromZone = DISC_ZONE_SENTINELS.includes(s.type);   // 只有专区哨兵能确定出自侧栏，其余恢复后按胶囊口径显示
  }
  // cat 只存着，等分类表回来再判断是否还有这个分类（分类改名/清空后恢复会把页面锁成空列表）
  if (typeof s.cat === 'string' && s.cat.length <= 30) discPcState.cat = s.cat;
  if (['fair', 'new', 'hot', 'like'].includes(s.sort)) discPcState.sort = s.sort;
  const sel = $('discPcSort');
  if (sel) sel.value = discPcState.sort;
}
// 移动端机型默认专区（2026-11-19 站长定）：按 UA 判机型，安卓机默认进安卓专区、iPhone 默认进
// App Store 专区（线上 iOS 作品大多是商店件；非商店的会经由 iOS 非商店专区或详情页兜底）。
// iPad 桌面模式的 UA 也是 Macintosh，靠触点数区分（真 iPad 上报 5，Mac 桌面没有触屏恒为 0）。
function discMobileUaZone() {
  const ua = navigator.userAgent || '';
  if (/Android/i.test(ua)) return 'Android';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'appstore';
  if (/Macintosh/i.test(ua) && (navigator.maxTouchPoints || 0) > 0) return 'appstore';
  return '';
}
// App Store 口径判定：iOS 链接必须落在 apps.apple.com（老数据没有按形态 links 时退回单个 link 字段）
function appleAppStoreOk(url) {
  try {
    const h = new URL(/^https?:\/\//i.test(url) ? url : 'https://' + url).hostname.toLowerCase().replace(/^www\./, '');
    return h === 'apps.apple.com' || h.endsWith('.apps.apple.com');
  } catch { return false; }
}
function isAppStoreWork(w) {
  if (!typesOf(w).includes('iOS')) return false;
  const u = (w.links && w.links['iOS']) || (!w.links && w.link) || '';
  return appleAppStoreOk(u);
}
// App Store 专区的补集：iOS 作品但官方商店判定不通过（含没填 iOS 链接的）
function isNonStoreIosWork(w) {
  return typesOf(w).includes('iOS') && !isAppStoreWork(w);
}
// 开源专区口径：与开源徽章一致——openSource === true（标注开源时源码仓库必填，不需要再查 repo）
function isOpenSourceWork(w) {
  return w.openSource === true;
}
// 海外专区口径：后台作品表单勾了「海外站标记」即算（w.overseas）。
// 不做关键词实时推断——「支持多语言」可能是语音识别/翻译能力而不是站点语言切换，规则会误伤。
function isOverseasWork(w) {
  return !!(w && w.overseas === true);
}
// 专区哨兵各走各的判定；普通专区按平台名包含算
function zoneTypeOk(w, type) {
  if (type === 'appstore') return isAppStoreWork(w);
  if (type === 'ios-notstore') return isNonStoreIosWork(w);
  if (type === 'oss') return isOpenSourceWork(w);
  if (type === 'overseas') return isOverseasWork(w);
  return typesOf(w).includes(type);
}
function discPcZoneCount(type) {
  if (discPcPoolReady) return (discPcPool || []).filter(w => zoneTypeOk(w, type)).length;
  // 完整池还没拉回来：先用首屏直出的计数，省得侧栏一排「—」（2026-11-30）
  if (discPcBootZoneCounts && typeof discPcBootZoneCounts[type] === 'number') {
    return discPcBootZoneCounts[type];
  }
  return null;
}
let discPcBootZoneCounts = null; // 服务端首屏直出的专区计数：完整池没到齐前先显示它，别挂「—」
let discPcBootCatCounts = null;  // 分类计数同理，首屏直出就有
let discPcPool = null;       // 会话内作品池：首屏先接 24 件，筛选或加载更多时再补全
let discPcPoolReady = false; // 完整池是否已到齐；失败时保留首屏内容并允许下次重试
// 2026-12-22：筛选/加载更多改走 /api/discover/query 服务端分页，不再为筛一次拉 4.5MB 全量池。
// 计数仍用首屏直出的 discPcBootZoneCounts / discPcBootCatCounts（本来就是全站准确数）。
let discPcSrvMode = false;   // 当前列表是否来自服务端分页
let discPcSrvItems = [];     // 服务端按页返回的作品
let discPcSrvTotal = 0;      // 当前筛选条件下的总数
let discPcSrvPage = 1;
let discPcSrvHasMore = false;
let discPcSrvSeq = 0;        // 请求序号：快速连点分类/专区时只认最后一次响应
let discPcTotal = 0;         // 服务端已知总数，用来在未拉全时显示「还有更多」
let discPcVisibleLimit = 48; // 实时 DOM 最多先挂 48 张卡，避免再次把全量作品堆进页面
let discPcCats = null;       // 分类名列表（/api/categories，去掉「全部」）
let discPcLoaded = false;    // 侧栏与首屏是否已渲染过（切走再回来不重拉）

function discPcActive() {
  // 2026-11-18 晚：移动端也走新版发现页（≤900 横滑分类条形态本就有，375 直接复用）；
  // 原断点是 matchMedia('(min-width: 641px)')，专栏版式 .disc-m 的代码保留但不切回——
  // 要回滚就把这里改回 matchMedia 判断，并恢复 style.css 里 .disc-pc 的两处 @media 断点。
  return true;
}
// 路由进入 /discover 与断点跨越时调用：给视图挂/摘 PC 标记（CSS 据此显隐两个版式）
function setDiscoverMode() {
  const v = $('discoverView');
  if (!v) return false;
  const pc = discPcActive();
  v.classList.toggle('disc-has-pc', pc);
  return pc;
}
// 断点跨越只在发现页可见时补渲染另一版式；两边各有缓存，来回切不重复拉数
if (window.matchMedia) {
  const discPcMq = window.matchMedia('(min-width: 641px)');
  const onDiscPcMq = () => {
    const v = $('discoverView');
    if (!v || v.style.display === 'none') return;
    if (setDiscoverMode()) { if (!discPcLoaded) renderDiscoverPc(); }
    else if (!discLoaded) loadDiscover();
  };
  if (discPcMq.addEventListener) discPcMq.addEventListener('change', onDiscPcMq);
  else if (discPcMq.addListener) discPcMq.addListener(onDiscPcMq);
}

// ---------- /discover 老发现页 与 /find 新逛页 并存（2026-12-24 站长定）----------
// /discover = 12-24 重设计前的老发现页（左分类侧栏 + 右网格，.disc-pc 不带 fp-walk）；
// /find     = 12-24 重设计的新逛页（今日橱窗 + 门卡 + 货架，.disc-pc.fp-walk）。
// 两页共用同一套数据层与大多数渲染函数，DOM id 也相同；index.html 里 #discoverView 默认放老骨架，
// 新骨架在 <template id="findWalkTpl"> 里。按路由替换 .disc-pc 这一块（同 id 不会同时出现两份），
// 替换后节点是新的 → 重新 bindDiscPcPage() / bindDiscHome() / setupCompare()。
function discFindMode() { return zmPath() === '/find'; }
let discLegacyPcHtml = '';   // 两套骨架各自的最后一次 DOM 快照（含已渲染的卡），切回原样还原，换过节点后不丢内容
let discFindPcHtml = '';
function mountDiscoverShell(mode) {
  const v = $('discoverView');
  if (!v) return false;
  const curPc = v.querySelector('.disc-pc');
  if (!curPc) return false;
  // 以 DOM 实际形态判断当前骨架（首屏 /find 的 SSR 直接就是新骨架，未必带 data-dmode）
  const cur = curPc.classList.contains('fp-walk') ? 'find' : 'legacy';
  if (cur === mode) { v.dataset.dmode = mode; return false; }
  if (cur === 'find') discFindPcHtml = curPc.outerHTML; else discLegacyPcHtml = curPc.outerHTML;
  // 目标形态优先用快照；没有快照（本页直达的另一页，只 SSR 出了一种骨架）就用另一份 <template> 兜底
  let next = mode === 'find' ? discFindPcHtml : discLegacyPcHtml;
  if (!next) {
    const tpl = $(mode === 'find' ? 'findWalkTpl' : 'legacyWalkTpl');
    next = tpl ? tpl.innerHTML.trim() : '';
  }
  if (!next) return false;
  curPc.outerHTML = next;
  // outerHTML 会把 dataset.bound 这类的幂等标记也序列化出来，但事件监听不会跟着回来：
  // 不清掉的话 bindDiscHome / bindCards 会以为「已绑过」直接跳过，新节点就是死的。
  v.querySelectorAll('.disc-pc [data-bound]').forEach(el => { delete el.dataset.bound; });
  v.dataset.dmode = mode;
  discPcLoaded = false;        // 新骨架里的侧栏/网格是空的，逼 renderDiscoverPc() 走完整重画
  // 两页共用同一份筛选状态（discPcState）：新骨架的搜索框/排序是静态默认值，按当前状态回填，别让界面和结果对不上
  { const q = $('discPcSearch'); if (q) q.value = discPcState.q || '';
    const so = $('discPcSort'); if (so) so.value = discPcState.sort || 'fair'; }
  bindDiscPcPage();
  if (mode === 'find') { try { bindDiscHome(); } catch (e) { /* 非致命 */ } }
  try { if (typeof setupCompare === 'function') setupCompare(); } catch (e) { /* 非致命 */ }
  return true;
}

// 侧栏（平台专区 / 分类）在数据回来前放几行占位：
// 2026-11-25 站长嫌整列灰条太丑，改成与真入口同构的「小图标 + 文字 + 计数」行——
// 不写假名字、不假装有序号数字，只站住真实行的高度和节奏。
// 6+5 行的数量不变：矮窗口一屏装得下，真数据回来照旧按实际数量滚动。
function discPcSideLoading(on) {
  $('discPc')?.querySelector('.cat-side')?.classList.toggle('is-loading', !!on);
}
function discPcSkeletonSide() {
  const z = $('discPcZones'), c = $('discPcCats');
  if (discFindMode()) {
    // 2026-12-24 重设计（/find 新逛页）：侧栏没了，骨架改成与「专区门卡 / 分类胶囊」同构的占位
    if (z) z.innerHTML = Array.from({ length: 6 }, () =>
      '<span class="fp-zone-sk" aria-hidden="true"><i class="sk-ico"></i><i class="sk-txt"></i><i class="sk-num"></i></span>').join('');
    if (c) c.innerHTML = Array.from({ length: 8 }, () =>
      '<span class="fp-cat-sk" aria-hidden="true"><i></i></span>').join('');
    return;
  }
  // /discover 老发现页：侧栏「小图标 + 文字 + 计数」占位行（2026-11-25 版式）
  const widths = [68, 82, 56, 74, 62, 78];
  const rows = n => Array.from({ length: n }, (_, i) =>
    '<span class="cat-skel"><i class="sk-ico"></i><i class="sk-txt" style="width:' + widths[i % widths.length] + '%"></i><i class="sk-num"></i></span>'
  ).join('');
  if (z) z.innerHTML = rows(6);
  if (c) c.innerHTML = rows(5);
  discPcSideLoading(true);   // CSS 据此暂时关掉侧栏滚动，别露出半截滚动条
}

// 内容区骨架卡（2026-11-25）：原来居中一块 560×350 的「开橱窗」面板，
// 每次进来都像空了一屏、跟真卡一点不像，站长说难看。改成与真卡同构的 4:3 封面 +
// 标题/简介/meta 灰条，按首屏两排出 8 张；数据回来直接整块替换，列数和高度都不跳。
function discPcSkeletonCards() {
  const one = i => `<div class="card card-sk disc-card-sk" aria-hidden="true">
    <div class="card-img-wrap"><div class="sk-img sk-cover"></div></div>
    <div class="card-body">
      <span class="sk-line" style="width:${[82, 68, 76, 88][i % 4]}%"></span>
      <span class="sk-line sk-line-sm" style="width:${[94, 86, 92, 78][i % 4]}%"></span>
      <span class="sk-line sk-line-meta" style="width:${[58, 64, 52, 60][i % 4]}%"></span>
      <div class="sk-foot"><span class="sk-line" style="width:42%"></span><span class="sk-line" style="width:24%"></span></div>
    </div>
  </div>`;
  return '<div class="disc-sk-note" role="status" aria-live="polite"><i></i>正在把作品摆上橱窗…</div>'
    + Array.from({ length: 8 }, (_, i) => one(i)).join('');
}

// 服务端首屏直出（2026-11-22）：直接访问 /discover 时，server.js 把作品池和分类写进了 #dm-boot
// （见 BOOT.discover），这里优先取它，省掉进来时的两次接口往返——原来那两段等待就是「正在点亮橱窗」
// 一直转圈的原因。直出口径与 /api/works?disc=1、/api/categories 完全一致（含当前访客的用户态）。
// 没有直出数据（SPA 内从别页点进发现页 / 直出失败 / 老缓存）就照旧走接口，行为不变。
const DISC_BOOT = (BOOT && BOOT.discover) || null;
async function discPcEnsureData() {
  const pCats = discPcCats ? Promise.resolve() : (async () => {
    if (DISC_BOOT && Array.isArray(DISC_BOOT.cats)) {
      discPcCats = DISC_BOOT.cats.filter(c => c && c !== '全部');
      return;
    }
    try {
      const d = await (await fetch('/api/categories', { cache: 'no-store' })).json();
      discPcCats = (Array.isArray(d) ? d : []).filter(c => c && c !== '全部');
    } catch { discPcCats = []; }
  })();
  const pPool = discPcPool ? Promise.resolve() : (async () => {
    if (DISC_BOOT && Array.isArray(DISC_BOOT.works)) {
      discPcPool = DISC_BOOT.works;
      discPcTotal = Number(DISC_BOOT.total) || discPcPool.length;
      if (DISC_BOOT.zoneCounts && typeof DISC_BOOT.zoneCounts === 'object') {
        discPcBootZoneCounts = DISC_BOOT.zoneCounts;
      }
      if (DISC_BOOT.catCounts && typeof DISC_BOOT.catCounts === 'object') {
        discPcBootCatCounts = DISC_BOOT.catCounts;
      }
      discPcPoolReady = !DISC_BOOT.hasMore;
      return;
    }
    const d = await (await fetch('/api/works?pageSize=48&disc=1', { cache: 'no-store' })).json();
    discPcPool = Array.isArray(d.items) ? d.items : [];
    discPcTotal = Number(d.total) || discPcPool.length;
    discPcPoolReady = discPcPool.length >= discPcTotal;
    // 2026-12-02：SPA 内从别页切进「发现」没有 SSR 直出，侧栏计数靠这个接口一起下发。
    // 老服务端没这两个字段就维持 null，等用户点筛选补全池子再显示；绝不拉 1.36MB 全量只为几个数字。
    if (d.zoneCounts && typeof d.zoneCounts === 'object') discPcBootZoneCounts = d.zoneCounts;
    if (d.catCounts && typeof d.catCounts === 'object') discPcBootCatCounts = d.catCounts;
  })();
  await Promise.all([pCats, pPool]);
}

// 2026-12-22：按当前筛选条件向服务端分页取数（48 件/页，约 0.3s / 76KB），
// 取代原来「先拉全站 4.5MB 再在浏览器里筛」；顺序/哨兵/排序口径与服务端一致。
// 2026-12-23：旧全量兜底 discPcLoadFull() 已无调用，一并删除。
let discPcAppendBusy = false;   // 仅「追加下一页」防重入；筛选重拉靠 discPcSrvSeq 认最后一次
async function discPcQuery(append = false) {
  if (append && discPcAppendBusy) return;
  if (append) discPcAppendBusy = true;
  const seq = ++discPcSrvSeq;
  const page = append ? discPcSrvPage + 1 : 1;
  const p = new URLSearchParams({ page: String(page), pageSize: '48', sort: discPcState.sort, vid: visitorId() });
  if (discPcState.cat) p.set('cat', discPcState.cat);
  if (discPcState.type) p.set('type', discPcState.type);
  if (discPcState.q) p.set('q', discPcState.q);
  try {
    const d = await (await fetch('/api/discover/query?' + p, { cache: 'no-store' })).json();
    if (seq !== discPcSrvSeq || !document.getElementById('discPcGallery')) return;
    discPcSrvMode = true;
    discPcSrvItems = append ? discPcSrvItems.concat(d.items || []) : (d.items || []);
    discPcSrvTotal = Number(d.total) || discPcSrvItems.length;
    discPcSrvPage = Number(d.page) || page;
    discPcSrvHasMore = !!d.hasMore;
    discPcVisibleLimit = discPcSrvItems.length;   // 服务端已按页给，前端不再二次截断
    discPcRenderList();
  } catch {
    if (seq === discPcSrvSeq) {
      showToast('作品没加载出来，稍后再试', undefined, 'err');
      discPcRenderList();   // 还原「再看 N 件」按钮，别卡在「正在加载…」
    }
  } finally {
    if (append) discPcAppendBusy = false;
  }
}

function discPcRefreshFilter() {
  discPcVisibleLimit = 48;
  if (discFindMode()) discPcSyncHome();   // 先切橱窗/货架显隐，别等查询回来才收（点了筛选像没反应）；/discover 老页没有橱窗货架
  discPcQuery();
}

function discPcRenderZones() {
  const el = $('discPcZones');
  if (!el) return;
  if (!discFindMode()) {
    // /discover 老发现页（2026-12-24 恢复）：侧栏平台专区小行（12px 图标 + 名称 + 件数）
    el.innerHTML = DISC_PC_ZONES.map(z => {
      const count = discPcZoneCount(z.type);
      return '<button type="button" class="cat-item' + (discPcState.type === z.type ? ' active' : '') + '" data-dzone="' + escapeHtml(z.type) + '">' +
        '<span class="cat-ico" style="background:' + z.color + '">' + ic(z.ico, 12) + '</span>' +
        '<span class="nm">' + escapeHtml(z.label) + '</span><span class="cnt">' + (count == null ? '—' : count) + '</span></button>';
    }).join('');
    syncDiscPcScrollHint(el);
    return;
  }
  // 2026-12-24 重设计（/find 新逛页）：平台专区从侧栏小行升级成 3×3 的门卡（标识色图标 + 名字 + 一句说明 + 件数）
  el.innerHTML = DISC_PC_ZONES.map(z => {
    const count = discPcZoneCount(z.type);
    const on = discPcState.type === z.type;
    return '<button type="button" class="cat-item fp-zone' + (on ? ' active' : '') + '" data-dzone="' + escapeHtml(z.type) + '" title="' + escapeHtml(z.desc) + '" aria-pressed="' + on + '">' +
      '<span class="cat-ico" style="background:' + z.color + '">' + ic(z.ico, 21) + '</span>' +
      '<span class="fp-zone-txt"><span class="nm">' + escapeHtml(z.title.replace(/专区$/, '')) + '</span>' +
      '<span class="fp-zone-desc">' + escapeHtml(z.desc.replace(/。$/, '')) + '</span></span>' +
      '<span class="fp-zone-cnt"><b>' + (count == null ? '—' : count) + '</b>件</span>' +
      '<span class="fp-zone-arrow" aria-hidden="true">→</span></button>';
  }).join('');
}

// 横滑条「右边还有货」提示（2026-11-18）：≤900px 两条分类条（平台专区/分类）滚动条被藏掉，
// 光看被裁半截的胶囊分不清「到头了」还是「能往右滑」。两层信号，都按真实溢出/滑动位置挂：
// 1) 右缘（及滑走后的左缘）叠一层渐隐——胶囊被裁半截时直接透出「后面还有」；
// 2) 包裹层上钉一枚小箭头——胶囊刚好齐边结束、渐隐带里没内容时（「生活助手」收边就是这种），
//    箭头是唯一信号。滑到头自动收掉；mask/箭头都只改视觉不挡点击。
function discScrollWrap(el) {
  let wrap = el.parentElement;
  if (wrap && wrap.classList.contains('cat-scroll-wrap')) return wrap;
  wrap = document.createElement('div');
  wrap.className = 'cat-scroll-wrap';
  el.parentNode.insertBefore(wrap, el);
  wrap.appendChild(el);
  wrap.insertAdjacentHTML('beforeend',
    '<i class="cat-scroll-ico cat-scroll-ico-r"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M9.5 5.5l6.5 6.5-6.5 6.5"/></svg></i>' +
    '<i class="cat-scroll-ico cat-scroll-ico-l"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 5.5L8 12l6.5 6.5"/></svg></i>');
  return wrap;
}
function syncDiscPcScrollHint(el) {
  if (!el) return;
  const wrap = discScrollWrap(el);
  const max = el.scrollWidth - el.clientWidth;
  wrap.classList.toggle('cat-fade-r', max > 2 && el.scrollLeft < max - 2);
  wrap.classList.toggle('cat-fade-l', el.scrollLeft > 2);
}
function syncDiscPcScrollHints() {
  syncDiscPcScrollHint($('discPcZones'));
  syncDiscPcScrollHint($('discPcCats'));
}

// ---------- 发现页「分类」自定义（2026-11-18）：增删 / 排序 / 还原 ----------
// 体验口径（照站长给的参考站）：侧栏「分类」标题旁挂「编辑」，进去后每个分类行挂 ↑ ↓ −，
// 收起的分类在下面排成一列挂 +，底部「还原默认」+「完成」，随时来随时改。
// 存档：游客记本机（dm_disc_cat_layout），登录记账号（user.discLayout，/api/me 下发、
// POST /api/me/disc-layout 保存）；账号还没存过就沿用本机那份，第一次点「完成」才写进账号。
// 游客点「完成」先弹窗问要不要注册：注册/登录 → 自动同步进账号；先不 → 就记在这台设备。
// ≤900px 侧栏收成横滑条，↑↓× 按钮塞不下：编辑入口藏掉，编辑态一律用竖栏版式。
const DISC_CAT_KEY = 'dm_disc_cat_layout';
let discCatLayout = { order: [], hidden: [] };   // 生效中的自定义（两列全空 = 全默认）
let discCatEdit = false;                         // 是否处于编辑模式（改的是内存副本，点「完成」才落盘）
let discEditVis = [];                            // 编辑态渲染时的可见顺序快照（↑↓按这个下标换位）
let pendingDiscLayout = null;                    // 游客选了「注册并同步」：攒着，登录成功后自动存进账号
const DISC_EDIT_ICO = {
  up: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 14.5L12 8.5l6 6"/></svg>',
  down: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9.5l6 6 6-6"/></svg>',
  minus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M6 12h12"/></svg>',
  plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M12 6v12M6 12h12"/></svg>'
};
function readLocalDiscLayout() {
  try {
    const s = JSON.parse(localStorage.getItem(DISC_CAT_KEY) || 'null');
    const arr = v => Array.isArray(v) ? v.filter(x => typeof x === 'string' && x.length <= 30) : [];
    return (s && typeof s === 'object') ? { order: arr(s.order), hidden: arr(s.hidden) } : { order: [], hidden: [] };
  } catch { return { order: [], hidden: [] }; }
}
function saveLocalDiscLayout(l) { try { localStorage.setItem(DISC_CAT_KEY, JSON.stringify(l)); } catch { /* 隐私模式存不了：本次会话内照样生效 */ } }
// 生效档案：登录 = 账号的优先；账号还没存过（null）就沿用本机那份，第一次「完成」时才写进账号
function discLayoutForMe() {
  if (state.user && state.user.discLayout) return state.user.discLayout;
  return readLocalDiscLayout();
}
// 全量已知分类的期望顺序：用户排过的按 order，没提到的（后台新加的）按默认顺序接在后面
function discCatSequence() {
  const all = (discPcCats || []).slice();
  const head = discCatLayout.order.filter(c => all.includes(c));
  return head.concat(all.filter(c => !head.includes(c)));
}
async function postDiscLayout(layout) {
  try {
    const r = await fetch('/api/me/disc-layout', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(layout)
    });
    const d = await r.json().catch(() => ({}));
    if (r.ok && state.user) state.user.discLayout = (d.discLayout && typeof d.discLayout === 'object') ? d.discLayout : null;
  } catch { showToast('没保存上，稍后再试', undefined, 'err'); }
  discPcRenderCats();
}
// 游客保存后的注册引导：本地其实已经存好了，弹窗只回答「要不要升级成账号同步」，关掉也不丢改动
function openDiscSyncPrompt(layout) {
  const oldEl = $('discSyncModal');
  if (oldEl) oldEl.remove();
  const el = document.createElement('div');
  el.className = 'modal-mask';
  el.id = 'discSyncModal';
  el.style.display = 'none';
  el.innerHTML =
    '<div class="modal disc-sync-modal">' +
    '<div class="modal-head"><h2>分类设置已记在这台设备</h2><button class="close-btn" id="discSyncClose" aria-label="关闭">✕</button></div>' +
    '<p class="form-hint">登录后这份设置会跟着账号走，换电脑、换手机都一样。要现在注册吗？</p>' +
    '<div class="disc-sync-acts">' +
    '<button type="button" class="btn-primary" id="discSyncGo">注册 / 登录并同步</button>' +
    '<button type="button" class="btn-ghost" id="discSyncSkip">先不，就用本机的</button>' +
    '</div></div>';
  document.body.appendChild(el);
  $('discSyncGo').onclick = () => {
    pendingDiscLayout = layout;   // 攒着，登录成功后 afterAuth 自动存进账号
    hideModal(el); el.remove();
    openAuth('register');
  };
  $('discSyncSkip').onclick = () => { hideModal(el); el.remove(); };
  $('discSyncClose').onclick = () => { hideModal(el); el.remove(); };
  bindMaskClose(el, () => $('discSyncClose').click());
  showModal(el);
}
// 「完成」：编辑态落盘。登录直写账号；游客先记本机，再问一句要不要注册同步
function discCatFinishEdit() {
  const layout = { order: discCatLayout.order.slice(), hidden: discCatLayout.hidden.slice() };
  const custom = layout.order.length || layout.hidden.length;
  discCatEdit = false;
  if (state.user) {
    if (custom) showToast('分类设置已保存到账号', undefined, 'ok');
    else showToast('已还原默认');
    postDiscLayout(layout);   // 全空时服务端会清掉档案，等于还原默认
  } else if (custom) {
    saveLocalDiscLayout(layout);
    discPcRenderCats();
    openDiscSyncPrompt(layout);
  } else {
    saveLocalDiscLayout({ order: [], hidden: [] });
    discPcRenderCats();
    showToast('已还原默认');
  }
}

function discPcRenderCats() {
  const el = $('discPcCats');
  if (!el) return;
  // 断点跨进横条版式（≤900px）时编辑态没法用，就地退出
  if (discCatEdit && window.innerWidth <= 900) discCatEdit = false;
  // 编辑态用的是内存工作副本，这里绝不能拿存档覆盖（一覆盖 ↑↓−+ 的改动就全丢了）；
  // 进编辑时的读档在 #discCatEdit 的入口处做
  if (!discCatEdit) discCatLayout = discLayoutForMe();
  const counts = {};
  if (discPcPoolReady || !discPcBootCatCounts) {
    (discPcPool || []).forEach(w => {
      const arr = (Array.isArray(w.categories) && w.categories.length) ? w.categories : (w.category ? [w.category] : []);
      arr.forEach(c => { counts[c] = (counts[c] || 0) + 1; });
    });
  } else {
    // 完整池还没到齐，但首屏直出已经把分类数算好了，直接用它（2026-11-30）
    Object.assign(counts, discPcBootCatCounts);
  }
  // 「全部作品」永远钉在最上面，不参与增删排序
  const total = discPcPoolReady ? (discPcPool || []).length : (discPcTotal || (discPcPool || []).length);
  let html = '<button type="button" class="cat-item' + (discPcState.cat === '' && !discCatEdit ? ' active' : '') + '" data-dcat="">' +
    '<span class="cat-ico" style="background:#5b5bd6">' + ic('all', 12) + '</span>' +
    '<span class="nm">全部作品</span><span class="cnt">' + total + '</span></button>';
  // 未拉全时先摆出已知分类，计数留到全量到齐；用户排过序的排前面，收起的不再摆出来
  const seq = discCatSequence();
  const vis = seq.filter(c => (discPcPoolReady ? (counts[c] || 0) > 0 : true) && !discCatLayout.hidden.includes(c));
  if (discCatEdit) {
    discEditVis = vis.slice();
    html += vis.map((c, i) => {
      const meta = DISC_PC_CAT_ICO[c] || ['shapes', '#8e8e93'];
      return '<div class="cat-item cat-item-editing' + (discPcState.cat === c ? ' active' : '') + '">' +
        '<span class="cat-ico" style="background:' + meta[1] + '">' + ic(meta[0], 12) + '</span>' +
        '<span class="nm">' + escapeHtml(c) + '</span>' +
        '<span class="cat-edit-acts">' +
        '<button type="button" class="cat-edit-btn-ico" data-cup="' + i + '" title="上移"' + (i === 0 ? ' disabled' : '') + '>' + DISC_EDIT_ICO.up + '</button>' +
        '<button type="button" class="cat-edit-btn-ico" data-cdown="' + i + '" title="下移"' + (i === vis.length - 1 ? ' disabled' : '') + '>' + DISC_EDIT_ICO.down + '</button>' +
        '<button type="button" class="cat-edit-btn-ico cat-edit-x" data-chide="' + escapeHtml(c) + '" title="收起">' + DISC_EDIT_ICO.minus + '</button>' +
        '</span></div>';
    }).join('');
    const hidden = seq.filter(c => discCatLayout.hidden.includes(c) && (!discPcPoolReady || (counts[c] || 0) > 0));
    html += '<div class="cat-edit-add-title">' + (hidden.length ? '已收起的分类，点 + 放回来' : '不常看的分类点 − 收起，随时放回来') + '</div>';
    html += hidden.map(c => {
      const meta = DISC_PC_CAT_ICO[c] || ['shapes', '#8e8e93'];
      return '<div class="cat-item cat-item-adding">' +
        '<span class="cat-ico" style="background:' + meta[1] + '">' + ic(meta[0], 12) + '</span>' +
        '<span class="nm">' + escapeHtml(c) + '</span>' +
        '<span class="cat-edit-acts"><button type="button" class="cat-edit-btn-ico cat-edit-add" data-cshow="' + escapeHtml(c) + '" title="放回来">' + DISC_EDIT_ICO.plus + '</button></span></div>';
    }).join('');
    html += '<div class="cat-edit-foot">' +
      '<button type="button" class="cat-edit-reset" id="discCatReset">还原默认</button>' +
      '<button type="button" class="cat-edit-done" id="discCatDone">完成</button></div>';
  } else {
    html += vis.map(c => {
      const n = counts[c] || 0;
      const meta = DISC_PC_CAT_ICO[c] || ['shapes', '#8e8e93'];
      return '<button type="button" class="cat-item' + (discPcState.cat === c ? ' active' : '') + '" data-dcat="' + escapeHtml(c) + '">' +
        '<span class="cat-ico" style="background:' + meta[1] + '">' + ic(meta[0], 12) + '</span>' +
        '<span class="nm">' + escapeHtml(c) + '</span><span class="cnt">' + ((discPcPoolReady || discPcBootCatCounts) ? n : '—') + '</span></button>';
    }).join('');
  }
  el.innerHTML = html;
  syncDiscPcScrollHint(el);
}

// ---------- 发现页「随便看看」：新老旧作公平轮转 ----------
// 为什么不能只按时间排：小站一次批量上架几十件，全站 268 件里 245 件是本月上的、又集中在几天，
// 「最新收录」等于把同一批码成一长排，上一批作品直接沉到第 N 屏再也见不到；「最多喜欢」更糟——
// 大多数作品还是 0 赞，排出来接近随机，只有早就攒了赞的那几件永远在顶上。
// 做法：按上架时间切成 K 档（按序号切，不按时间窗——时间窗会被批量上架撑爆），
// 每档内用「访客 + 当天」种子洗牌，再逐档轮转取件。这样一件作品能不能进第一屏，
// 只取决于它落在哪一档，跟它上架早晚、攒了多少浏览量都无关：第 1 屏一定会同时出现
// 最新的、中间批次的、以及最老的那几件。
// 种子一天一换：同一天内换筛选/换平台回来顺序不跳（不会「刚看到的那件找不到了」），
// 隔天重新打散，避免某一件作品天天霸占第一格。
const FAIR_TIERS = 5;
let FAIR_SEED = null;
function fairSeed() {
  if (FAIR_SEED) return FAIR_SEED;
  const d = new Date();
  FAIR_SEED = visitorId() + '|' + d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
  return FAIR_SEED;
}
function fairHash(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}
function fairMix(arr) {
  if (arr.length < 4) return arr.slice();
  const byTime = arr.slice().sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  // 档数跟着量走：4 件一档，最多 5 档。200 件以下时每档几十件，轮转出来的首屏新老都有
  const K = Math.max(2, Math.min(FAIR_TIERS, Math.ceil(byTime.length / 4)));
  const tiers = [];
  for (let i = 0; i < K; i++) tiers.push([]);
  byTime.forEach((w, i) => tiers[Math.min(K - 1, Math.floor(i * K / byTime.length))].push(w));
  const seed = fairSeed();
  tiers.forEach(t => t.sort((a, b) => fairHash(seed + a.id) - fairHash(seed + b.id)));
  // 第一格留给池里最新上架的那件：新作刚上架就能在首屏看见，这是「最新收录」原来给它的确定性，
  // 不能因为改成公平轮转就一起收走。第二格起才进入轮转。
  const out = [byTime[0]];
  const lead = tiers[0].indexOf(byTime[0]);
  if (lead >= 0) tiers[0].splice(lead, 1);
  for (let i = 0; out.length < byTime.length; i++) {
    for (let k = 0; k < K; k++) if (tiers[k][i]) out.push(tiers[k][i]);
  }
  return out;
}

function discPcFiltered() {
  const q = discPcState.q.toLowerCase();
  const arr = (discPcPool || []).filter(w => {
    if (discPcState.cat &&
        !(Array.isArray(w.categories) && w.categories.includes(discPcState.cat)) &&
        w.category !== discPcState.cat) return false;
    if (discPcState.type && !zoneTypeOk(w, discPcState.type)) return false;
    if (q) {
      // 侧栏搜索是当前池内的快筛；拼音/容错的全站搜索在顶部搜索框，别把这框吹成那个
      const s = ((w.title || '') + ' ' + (w.titleTag || '') + ' ' + (w.category || '') + ' ' +
        (w.authorName || w.author || '')).toLowerCase();
      if (!s.includes(q)) return false;
    }
    return true;
  });
  if (discPcState.sort === 'fair') return fairMix(arr);   // 「公平混排」刻意打散加权，海外优先不插手
  if (discPcState.sort === 'hot') arr.sort((a, b) => (b.views || 0) - (a.views || 0));
  else if (discPcState.sort === 'like') arr.sort((a, b) => (b.likes || 0) - (a.likes || 0));
  else arr.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  // 英文模式：海外作品先露脸（2026-12-03）。搜索时不插手，用户是在找具体的东西。
  return discPcState.q ? arr : preferOverseas(arr);
}

// 2026-12-24 站长：专区页卡片也贴「打开过」与榜单名次，和首页「随便逛逛」同一套文案与配色。
// 名次由服务端随 BOOT.discover / /api/discover/query 下发（wanderRankMap，公开数据）；
// 「打开过」走 /api/discover/revisited 的 work-visits 按人账（个人化，尊重「连标记一起清」）。
let discRevisitedIds = null;
function discRevisitedLoad() {
  if (discRevisitedIds) return Promise.resolve(discRevisitedIds);
  return fetch('/api/discover/revisited?vid=' + encodeURIComponent(visitorId()), { cache: 'no-store' })
    .then(r => r.json())
    .then(d => {
      const ids = Array.isArray(d && d.ids) ? d.ids : [];
      discRevisitedIds = new Set((discRevisitedIds ? Array.from(discRevisitedIds) : []).concat(ids));
      return discRevisitedIds;
    })
    .catch(() => { discRevisitedIds = discRevisitedIds || new Set(); return discRevisitedIds; });
}
function decorateDiscCard(html, w) {
  const rank = wanderRankOf(w);
  const revisit = !!(w && w.revisit) || !!(discRevisitedIds && discRevisitedIds.has(w && w.id));
  if (!rank && !revisit) return html;
  const below = isComing(w) ? ' is-below' : '';
  const rankHtml = rank ? `<span class="wander-rank rk-${rank.kind}">${rank.text}</span>` : '';
  const badge = revisit ? `<span class="wander-re${below}">打开过</span>` : '';
  return html.replace(/(<div class="card-img-wrap"[^>]*>)/, m => m + rankHtml + badge);
}

function discPcRenderList() {
  const gallery = $('discPcGallery'), empty = $('discPcEmpty');
  if (!gallery) return;
  if (discRevisitedIds === null) {
    discRevisitedLoad().then(() => { if ($('discPcGallery')) discPcRenderList(); });
  }
  const arr = discPcSrvMode ? discPcSrvItems : discPcFiltered();
  const shown = arr.slice(0, discPcVisibleLimit);
  gallery.innerHTML = shown.map(w => decorateDiscCard(cardHtml(w, { compare: true }), w)).join('');
  empty.innerHTML = '这个分类暂时没有作品';
  if (!arr.length && !discPcSrvMode && !discPcPoolReady && (discPcState.cat || discPcState.type || discPcState.q)) {
    empty.textContent = '正在加载更多作品，马上就能按这个条件筛选…';
  } else if (!arr.length && discPcState.q) {
    empty.textContent = '「' + discPcState.q + '」在这个筛选里没命中，可能只是说法不一样';
    const askBtn = document.createElement('button');
    askBtn.type = 'button';
    askBtn.className = 'findbot-inline-btn';
    askBtn.textContent = '让「找找」用一句话帮我找';
    askBtn.onclick = () => { openFindBot(discPcState.q); fbAsk(discPcState.q); };
    empty.appendChild(askBtn);
  }
  empty.style.display = arr.length ? 'none' : 'block';
  const zone = DISC_PC_ZONES.find(z => z.type === discPcState.type) || null;
  const headParts = [zone && zone.title, discPcState.cat].filter(Boolean);
  $('discPcTitle').textContent = headParts.join(' · ') || (discPcState.q ? '搜索「' + discPcState.q + '」' : '全部作品');
  const filtered = !!(discPcState.cat || discPcState.type || discPcState.q);
  // 2026-12-03：首屏只直出 24 件，iPhone 首次进发现页会被 UA 默认落到 App Store 专区，
  // 这 24 件里常常一件都没有，页面就写「共 0 件」——服务端其实已经把各专区准确计数放在
  // BOOT.zoneCounts 里了。池子没到齐时先用那个计数，别拿首屏切片的数量当专区总量。
  const bootZoneCount = discPcState.type ? discPcZoneCount(discPcState.type) : null;
  const n = discPcSrvMode ? discPcSrvTotal
    : (!discPcPoolReady && bootZoneCount != null ? bootZoneCount
      : (!discPcPoolReady && !filtered ? (discPcTotal || arr.length) : arr.length));
  const fairHint = discPcState.sort === 'fair' ? '新作老作轮流露出，每件都有机会被看到' : '';
  $('discPcDesc').textContent =
    zone && discPcState.cat ? '「' + discPcState.cat + '」分类里符合这个平台的共 ' + n + ' 件，点开详情直接体验。'
    : zone ? zone.desc.replace(/。$/, '') + '（共 ' + n + ' 件）'
    : discPcState.cat ? '共 ' + n + ' 件作品 · 造梦橱窗里属于「' + discPcState.cat + '」的精选'
    : (fairHint ? fairHint + '（共 ' + n + ' 件）' : '按用途逛一逛，找到刚好能帮上忙的那一个（共 ' + n + ' 件）');
  const totalEl = $('discPcTotal');
  if (totalEl) totalEl.textContent = (filtered && discPcSrvMode ? discPcTotal : n) || '—';
  const more = $('discPcMore'), moreBtn = $('discPcMoreBtn');
  const hasMore = discPcSrvMode ? discPcSrvHasMore
    : (arr.length > shown.length || (!discPcPoolReady && discPcTotal > (discPcPool || []).length));
  if (more) more.style.display = hasMore ? '' : 'none';
  if (moreBtn) {
    moreBtn.textContent = discPcSrvMode
      ? '再看 ' + Math.min(48, discPcSrvTotal - discPcSrvItems.length) + ' 件'
      : (discPcPoolReady ? '再看 ' + Math.min(48, arr.length - shown.length) + ' 件' : '加载全部作品');
    moreBtn.disabled = false;
  }
  if (discFindMode()) discPcSyncHome();       // /find：默认摆出「今日橱窗 + 专区货架」，筛选中收起只留结果（/discover 老页无此块）
  if (shown.length) { bindCards(gallery); revealCards(gallery); }
  // 点开详情当场贴「打开过」：不重绘整页，跟首页随便逛逛的即时反馈一致
  if (shown.length && !gallery.dataset.dcRevisitBound) {
    gallery.dataset.dcRevisitBound = '1';
    gallery.addEventListener('click', e => {
      if (e.target.closest && e.target.closest('.card-actions, .cmp-pick, .fav-coll-pick')) return;
      const card = e.target.closest && e.target.closest('.card[data-id]');
      const wrap = card && card.querySelector('.card-img-wrap');
      if (!wrap || wrap.querySelector('.wander-re')) return;
      const id = card.dataset.id;
      if (!discRevisitedIds) discRevisitedIds = new Set();
      discRevisitedIds.add(id);
      const below = !wrap.querySelector('.wander-rank') &&
        wrap.querySelector('.card-stage, .card-updated, .pin-badge') ? ' is-below' : '';
      wrap.insertAdjacentHTML('beforeend', `<span class="wander-re${below}">打开过</span>`);
    });
  }
  mountDiscoverPromo();   // 发现页第一格（discover-first）：网格重画后重插，筛选态下函数内部自己跳过
  mountDiscoverLamp();    // 一盏（discover-lamp）：第二排随机一格，必须在自荐卡插好之后再算列/落点
}

// ---------- 逛逛页默认逛法：今日橱窗 + 专区货架（2026-12-24 重设计） ----------
// 只在「没有选平台 / 分类 / 搜索」时出现；所有卡片都来自真实作品（首屏池 + /api/discover/query），
// 没有新接口：主卡从首屏池里按「访客 + 当天」轮换，货架每个专区按最多浏览取 4 件。
let discHeroSeed = 0;           // 「换一批」只在本页会话内累加，刷新回当天默认那件
const discShelfCache = {};      // type → items[]（成功才缓存）
const discShelfLoading = {};    // type → Promise（并发去重）
const DISC_SHELF_ZONES = ['Web', 'appstore', '小程序', 'oss'];
function discPcHomeActive() { return !(discPcState.cat || discPcState.type || discPcState.q); }
function discPcSyncHome() {
  const root = $('discPc');
  if (!root) return;
  const home = discPcHomeActive();
  root.classList.toggle('fp-filtered', !home);
  const clr = $('discFilterClear');
  if (clr) clr.hidden = home;
  if (!home) return;
  discPcRenderHero();
  discPcRenderShelves();
}
function discHeroPick() {
  const arr = (discPcPool || []).filter(w => w && w.id);
  if (!arr.length) return null;
  const withThumb = arr.filter(w => w.thumb);
  const pool = withThumb.length ? withThumb : arr;
  const main = pool[(fairHash(fairSeed() + '|hero') + discHeroSeed) % pool.length];
  const rest = arr.filter(w => w.id !== main.id);
  const picks = [], seenCat = {};
  rest.forEach(w => {
    if (picks.length >= 3 || !w.thumb) return;
    const c = (Array.isArray(w.categories) && w.categories[0]) || w.category || '';
    if (c && seenCat[c]) return;
    if (c) seenCat[c] = 1;
    picks.push(w);
  });
  rest.forEach(w => { if (picks.length < 3 && w.thumb && picks.indexOf(w) === -1) picks.push(w); });
  return { main, picks };
}
function discHeroHtml() {
  const p = discHeroPick();
  if (!p) return '';
  const w = p.main;
  const [nm, tag] = cardTitleLines(w);
  let lead = String(tag || '').trim();
  if (lead.length < 18) {
    const intro = String(w.cardDesc || w.intro || '').replace(/^#+\s*/gm, '').replace(/[>*`|]/g, ' ').replace(/\s+/g, ' ').trim();
    if (intro.length > lead.length) lead = intro;
  }
  lead = lead.length > 96 ? lead.slice(0, 96) + '…' : lead;
  const rawThumb = String(w.thumb || '');
  const fb = rawThumb.indexOf('/uploads/') === 0 ? ' onerror="this.onerror=null;this.src=\'' + escapeHtml(rawThumb) + '\'"' : '';
  const age = cardAgeText(w.createdAt);
  const byline = [w.authorName || w.author || '独立开发者', w.category, age].filter(Boolean).join(' · ');
  const cover = w.thumb
    ? '<img src="' + imgUrl(w.thumb, 800) + '" srcset="' + imgSet(w.thumb) + '" sizes="(max-width: 900px) 100vw, 700px" alt="' + escapeHtml(nm) + '" decoding="async"' + fb + ' />'
    : '';
  const minis = p.picks.map(x => {
    const xnm = cardTitleLines(x)[0] || x.title || '';
    const sub = [x.category || (Array.isArray(x.categories) && x.categories[0]) || '', cardAgeText(x.createdAt)].filter(Boolean).join(' · ');
    const xfb = String(x.thumb || '').indexOf('/uploads/') === 0 ? ' onerror="this.onerror=null;this.src=\'' + escapeHtml(String(x.thumb)) + '\'"' : '';
    return '<a class="fp-mini" href="/w/' + escapeHtml(x.id) + '" data-fp-work="' + escapeHtml(x.id) + '" title="' + escapeHtml(xnm) + '">' +
      (x.thumb ? '<img src="' + imgUrl(x.thumb, 200) + '" alt="" loading="lazy" decoding="async"' + xfb + ' />' : '<span class="fp-mini-ph" aria-hidden="true"></span>') +
      '<span class="fp-mini-txt"><b>' + escapeHtml(xnm) + '</b><i>' + escapeHtml(sub) + '</i></span></a>';
  }).join('');
  return '<div class="fp-hero-main"><a class="fp-hero-card" href="/w/' + escapeHtml(w.id) + '" data-fp-work="' + escapeHtml(w.id) + '">' +
    '<div class="fp-hero-cover">' + cover + '<span class="fp-hero-flag">今日橱窗</span><span class="fp-hero-type">' + typeText(w) + '</span></div>' +
    '<div class="fp-hero-body"><span class="fp-hero-kicker">TODAY’S PICK · 新鲜上架</span>' +
    '<div class="fp-hero-title">' + escapeHtml(nm) + '</div>' +
    (lead ? '<p class="fp-hero-lead">' + escapeHtml(lead) + '</p>' : '') +
    '<div class="fp-hero-foot"><span class="fp-hero-by">' + avaChip(w) + '<span>' + escapeHtml(byline) + '</span></span>' +
    '<span class="fp-hero-cta">进去看看 <i aria-hidden="true">→</i></span></div></div></a></div>' +
    '<aside class="fp-hero-side"><div class="fp-side-head"><b>今天上新</b>' +
    '<button type="button" class="fp-shuffle" id="discHeroNext" title="换一批橱窗作品">换一批 ↻</button></div>' +
    '<div class="fp-side-list">' + minis + '</div>' +
    '<div class="fp-side-foot"><span>没头绪？点右上角「手气不错」</span><a href="/rank" data-nav>看热度榜 →</a></div></aside>';
}
function discPcRenderHero() {
  const el = $('discPcHero');
  if (!el) return;
  const html = discHeroHtml();
  el.innerHTML = html;
  el.style.display = html ? '' : 'none';
}
function discEnsureShelf(type) {
  if (discShelfCache[type]) return Promise.resolve(discShelfCache[type]);
  if (discShelfLoading[type]) return discShelfLoading[type];
  const params = new URLSearchParams({ type, sort: 'hot', page: '1', pageSize: '4', vid: visitorId() });
  const p = fetch('/api/discover/query?' + params.toString(), { cache: 'no-store' })
    .then(r => r.json())
    .then(d => {
      const items = Array.isArray(d.items) ? d.items.filter(w => w && w.id) : [];
      discShelfCache[type] = items;
      delete discShelfLoading[type];
      return items;
    })
    .catch(() => { delete discShelfLoading[type]; return []; });
  discShelfLoading[type] = p;
  return p;
}
function discPcRenderShelves() {
  const host = $('discPcShelves');
  if (!host || !discPcHomeActive()) return;
  const defs = DISC_SHELF_ZONES.map(t => DISC_PC_ZONES.find(z => z.type === t)).filter(Boolean);
  const ready = defs.filter(z => (discShelfCache[z.type] || []).length >= 3);
  host.innerHTML = ready.map(z => {
    const items = discShelfCache[z.type].slice(0, 4);
    return '<section class="fp-shelf" data-shelf-zone="' + escapeHtml(z.type) + '">' +
      '<div class="fp-shelf-head"><div class="fp-shelf-title">' +
      '<span class="fp-shelf-ico" style="background:' + z.color + '">' + ic(z.ico, 17) + '</span>' +
      '<div><h3>' + escapeHtml(z.title) + '</h3><p>' + escapeHtml(z.desc.replace(/。$/, '')) + '</p></div></div>' +
      '<button type="button" class="fp-shelf-more" data-fp-zone="' + escapeHtml(z.type) + '">查看全部 <span aria-hidden="true">→</span></button></div>' +
      '<div class="fp-shelf-cards">' + items.map(w => decorateDiscCard(cardHtml(w), w)).join('') + '</div></section>';
  }).join('');
  host.querySelectorAll('.fp-shelf-cards').forEach(g => bindCards(g));
  // 还没取过的专区：在这里补拉，回来再按固定顺序重画（只画已就绪的，避免空行闪跳）
  let pending = false;
  defs.forEach(z => {
    if (discShelfCache[z.type] || discShelfLoading[z.type]) return;
    pending = true;
    discEnsureShelf(z.type).then(() => {
      if (discPcHomeActive() && $('discPcShelves')) discPcRenderShelves();
    });
  });
  return pending;
}
function bindDiscHome() {
  // 今日橱窗 & 货架都是局部重画，事件委托挂在固定容器上，重画不用重绑
  const hero = $('discPcHero');
  if (hero && !hero.dataset.bound) {
    hero.dataset.bound = '1';
    hero.addEventListener('click', e => {
      if (e.target.closest('#discHeroNext')) { discHeroSeed++; discPcRenderHero(); return; }
      const a = e.target.closest('[data-fp-work]');
      if (!a) return;
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      if (typeof openWork === 'function') openWork(a.dataset.fpWork);
    });
  }
  const shelves = $('discPcShelves');
  if (shelves && !shelves.dataset.bound) {
    shelves.dataset.bound = '1';
    shelves.addEventListener('click', e => {
      const b = e.target.closest('[data-fp-zone]');
      if (!b) return;
      discPcState.type = b.dataset.fpZone;
      discPcState.cat = '';
      discPcState.q = '';
      const s = $('discPcSearch'); if (s) s.value = '';
      trackUmami('discover_action', { action: 'zone', key: discPcState.type, surface: 'pc' });
      saveDiscSel('pc');
      syncDiscPcChips();
      discPcRenderZones();
      discPcRenderCats();
      discPcRefreshFilter();
      discPcScrollMainTop();
    });
  }
  const lucky = $('discPcLucky');
  if (lucky && !lucky.dataset.bound) {
    lucky.dataset.bound = '1';
    lucky.addEventListener('click', () => {
      const arr = (discPcPool || []).filter(w => w && w.id);
      if (!arr.length || typeof openWork !== 'function') return;
      openWork(arr[Math.floor(Math.random() * arr.length)].id);
    });
  }
  const clr = $('discFilterClear');
  if (clr && !clr.dataset.bound) {
    clr.dataset.bound = '1';
    clr.addEventListener('click', () => {
      discPcState.cat = ''; discPcState.type = ''; discPcState.q = '';
      const s = $('discPcSearch'); if (s) s.value = '';
      saveDiscSel('pc');
      syncDiscPcChips();
      discPcRenderZones();
      discPcRenderCats();
      discPcRefreshFilter();
      discPcScrollMainTop();
    });
  }
}

// ---------- 「分类」可编辑的轻提示（2026-11-19） ----------
// 第 2 次进发现页才提示（第 1 次先让人自己逛，第 3 次起不再打扰），只弹这一次。
// 计数落 localStorage（dm_disc_edittip），只有 PC 版式（>900px）才计——编辑入口在横条版式下是藏掉的，
// 手机端计了数也永远对不上提示时机，白占一次名额。气泡挂在「编辑」按钮正下方，点任意处 / 滚动 / 6 秒后自动收。
const DISC_EDIT_TIP_KEY = 'dm_disc_edittip';
function maybeShowDiscEditTip(pc) {
  if (!pc) return;
  let n;
  try {
    n = (Number(localStorage.getItem(DISC_EDIT_TIP_KEY) || 0) || 0) + 1;
    localStorage.setItem(DISC_EDIT_TIP_KEY, String(n));
  } catch { return; }   // 隐私模式存不了就不弹：弹了也没法保证「只一次」
  if (n !== 2) return;
  const btn = $('discCatEdit');
  if (!btn || window.innerWidth <= 900) return;
  btn.classList.add('cat-edit-hint');
  const tip = document.createElement('div');
  tip.className = 'cat-edit-tip';
  tip.textContent = '「分类」支持自定义：点这里排序、收起不常看的分类';
  btn.parentElement.appendChild(tip);
  const dismiss = () => {
    btn.classList.remove('cat-edit-hint');
    if (tip.parentNode) tip.remove();
    document.removeEventListener('click', dismiss, true);
    window.removeEventListener('scroll', dismiss, true);
  };
  setTimeout(dismiss, 6000);
  document.addEventListener('click', dismiss, true);     // 捕获阶段：点「编辑」本身也先收提示
  window.addEventListener('scroll', dismiss, true);
}

function renderDiscoverPc() {
  const gallery = $('discPcGallery');
  if (!gallery) return;
  // 2026-11-25：切走再回来别再闪一次加载态。池子和分类都还在内存里，
  // 原来 route() 每次进 /discover 都无条件重画骨架，明明一瞬间就能出内容，用户却「每次都看到加载」。
  if (discPcLoaded && discPcPool && discPcCats) {
    discPcSideLoading(false);
    syncDiscPcScrollHints();
    syncDiscPcChips();
    syncDiscRemember();
    return;
  }
  $('discPcEmpty').style.display = 'none';
  // 侧栏 + 内容区都换成与真内容同构的骨架（2026-11-25）：不再铺一块大面板占着半屏。
  // 120ms 后才落骨架：本地/缓存秒回的那一次整块不出现；真等网络了才摆出来。
  clearTimeout(discPcSkelTimer);
  discPcSkelTimer = setTimeout(() => {
    if (!$('discPcGallery')) return;
    gallery.innerHTML = discPcSkeletonCards();
    discPcSkeletonSide();
    // 慢网兜底：超过 2.6 秒还没回来，提示语换成一句解释——不然一行小字挂着像卡死了
    clearTimeout(discPcLoadTip);
    discPcLoadTip = setTimeout(() => {
      const note = gallery.querySelector('.disc-sk-note');
      if (note) note.lastChild.textContent = '作品有点多，正在一件件摆上橱窗…';
    }, 2600);
  }, 120);
  discPcEnsureData().then(() => {
    clearTimeout(discPcSkelTimer);
    clearTimeout(discPcLoadTip);
    discPcSideLoading(false);
    if (!document.getElementById('discPcGallery')) return;   // 等待期间已切走
    discPcLoaded = true;
    // 记住的选择只在首次进页面恢复一次；之后切走再回来，discPcState 本身就留着上次手点的值
    if (!discSelRestored) { discSelRestored = true; applyDiscSavedSel(); }
    // 移动端机型默认专区（2026-11-19）：只在本会话首次渲染、且没记住任何选择/没点过专区时生效一次；
    // 之后切走再回来沿用用户手点的状态，别把机型默认盖回去
    if (!discPcState.type) {
      const mz = discMobileUaZone();
      if (mz) { discPcState.type = mz; discPcFromZone = true; }
    }
    // 分类表已经回来了：记住的分类如果改名/清空过，退回「全部作品」，别让页面锁死在一个空列表上
    if (discPcState.cat && !(discPcCats || []).includes(discPcState.cat)) { discPcState.cat = ''; saveDiscSel('pc'); }
    discPcRenderZones();
    discPcRenderCats();
    discPcRenderList();
    // 首次进来就带着筛选（iPhone UA 默认 App Store 专区、或「记住我的选择」）时，
    // 只有首屏 24 件切片可筛；2026-12-22 起改走服务端分页取当前筛选的第 1 页，不再拉全量池。
    // 2026-12-24：/find 新逛页无筛选也补一次 query（橱窗/货架需要完整口径）；/discover 老页维持只在有筛选时补。
    if (!discPcPoolReady && (discFindMode() || discPcState.type || discPcState.cat || discPcState.q)) discPcQuery();
    syncDiscPcScrollHints();   // 首屏渲染完先判一次溢出；字体晚到会改变胶囊宽度，补一次延迟校准
    setTimeout(syncDiscPcScrollHints, 600);
    syncDiscPcChips();     // 恢复出来的平台要亮在胶囊上，别让筛选生效了、高亮还停在「全部平台」
    syncDiscRemember();    // 勾选态 + 说明文字（静态骨架里写的是默认文案）
  }).catch(() => {
    clearTimeout(discPcSkelTimer);
    clearTimeout(discPcLoadTip);
    discPcSideLoading(false);
    gallery.innerHTML = '<div class="comment-empty">加载失败，稍后再来～</div>';
  });
}

// 平台胶囊高亮与 discPcState.type 对齐（专区点了 'appstore' 这种特殊口径时全部胶囊熄灭）；
// 2026-11-19 站长定：选中侧栏专区时也把这排胶囊摆出来（跟分类页一样），不再收起——
// 同一套 type 口径，两处一起看更直观；点胶囊即切换，再点一次已选专区即取消。
function syncDiscPcChips() {
  const chips = $('discPcTypeChips');
  if (!chips) return;
  chips.querySelectorAll('.cat-chip').forEach(x => x.classList.toggle('active', x.dataset.dtype === discPcState.type));
  chips.style.display = '';
}
// 切专区/分类/平台胶囊后把右侧内容区带回顶部（2026-11-19）：
// 侧栏是吸顶的，人滚到列表中段再点 tab，新列表接在原滚动位置上——看起来像「点了没反应」。
// 目标位对齐侧栏的吸顶线（60px 吸顶头部 + 12px 呼吸 = 72px，同 .cat-side 的 top）；
// 本来就在顶部附近就不动，别抢用户的滚动位置。
function discPcScrollMainTop() {
  const head = document.querySelector('#discPc .cat-head');
  if (!head) return;
  const top = head.getBoundingClientRect().top + window.scrollY - 72;
  if (window.scrollY > top + 4) window.scrollTo({ top: Math.max(top, 0), behavior: 'smooth' });
}
// 侧栏/平台胶囊/排序/搜索的控件随骨架替换会换新节点，所以做成可重入：mountDiscoverShell 换完骨架再调一次。
// 窗口级监听（resize / 滚动自动加载）只挂一次，免得每次换页叠加。
let discWinBound = false;
function bindDiscPcPage() {
  const cats = $('discPcCats');
  if (!cats) return;
  // 横滑条渐隐提示跟随滚动与窗口宽度变化（见 syncDiscPcScrollHint）
  ['discPcZones', 'discPcCats'].forEach(id => {
    const el = $(id);
    if (el) el.addEventListener('scroll', () => syncDiscPcScrollHint(el), { passive: true });
  });
  if (!discWinBound) {
    discWinBound = true;
    window.addEventListener('resize', syncDiscPcScrollHints);
    let discAutoMoreTick = 0;
    window.addEventListener('scroll', () => {
      if (!zmAutoMoreOn() || !zmIsFindPath()) return;
      const more = $('discPcMore');
      if (!more || more.style.display === 'none' || discPcAppendBusy) return;
      const now = Date.now();
      if (now - discAutoMoreTick < 700) return;
      if (!zmNearBottom(240)) return;
      discAutoMoreTick = now;
      if ($('discPcMoreBtn')) $('discPcMoreBtn').click();   // 节点随骨架替换会换，别攥着旧引用
    }, { passive: true });
  }
  cats.addEventListener('click', e => {
    const b = e.target.closest('[data-dcat]');
    if (!b) return;
    discPcState.cat = b.dataset.dcat || '';
    // Umami 发现页偏好（2026-12-18）：PC 侧栏分类
    trackUmami('discover_action', { action: 'cat', key: discPcState.cat, surface: 'pc' });
    saveDiscSel('pc');      // 记住开关开着时，每改一次就地落盘（关着时 saveDiscSel 自己 early return）
    discPcRenderCats();
    discPcRefreshFilter();
    discPcScrollMainTop();
  });
  // 分类自定义的编辑动作（↑ ↓ − + / 还原默认 / 完成）：委托同一个容器。
  // 编辑态的行不带 data-dcat，两套监听互不踩脚；↑↓ 换的是全量序列里的位置，
  // 收起/放回只动 hidden，改动先落在内存副本上，点「完成」才落盘。
  cats.addEventListener('click', e => {
    if (!discCatEdit) return;
    const up = e.target.closest('[data-cup]');
    const down = e.target.closest('[data-cdown]');
    const hide = e.target.closest('[data-chide]');
    const show = e.target.closest('[data-cshow]');
    if (up || down) {
      const i = Number((up || down).dataset.cup || (up || down).dataset.cdown || 0);
      const j = up ? i - 1 : i + 1;
      if (j < 0 || j >= discEditVis.length) return;
      const a = discEditVis[i], b = discEditVis[j];
      const seq = discCatSequence();
      const ia = seq.indexOf(a), ib = seq.indexOf(b);
      if (ia === -1 || ib === -1) return;
      seq[ia] = b; seq[ib] = a;
      discCatLayout.order = seq;
      discPcRenderCats();
    } else if (hide) {
      const c = hide.dataset.chide;
      if (c && !discCatLayout.hidden.includes(c)) discCatLayout.hidden.push(c);
      discPcRenderCats();
    } else if (show) {
      const c = show.dataset.cshow;
      discCatLayout.hidden = discCatLayout.hidden.filter(x => x !== c);
      discPcRenderCats();
    } else if (e.target.closest('#discCatReset')) {
      discCatLayout = { order: [], hidden: [] };
      discPcRenderCats();
    } else if (e.target.closest('#discCatDone')) {
      discCatFinishEdit();
    }
  });
  // 编辑入口：竖栏版式（>900px）才亮出来
  const editBtn = $('discCatEdit');
  if (editBtn) editBtn.onclick = () => {
    if (window.innerWidth <= 900) return;
    discCatLayout = discLayoutForMe();   // 进编辑先读一份存档当工作副本（渲染中不再覆盖）
    discCatEdit = true;
    discPcRenderCats();
    const foot = document.querySelector('.cat-edit-foot');
    if (foot && foot.scrollIntoView) foot.scrollIntoView({ block: 'nearest' });
  };
  const zones = $('discPcZones');
  if (zones) zones.addEventListener('click', e => {
    const b = e.target.closest('[data-dzone]');
    if (!b) return;
    // 胶囊条收起后「全部平台」够不着了：再点一次已选中的专区 = 取消，回到全部并让胶囊回来
    discPcState.type = (discPcState.type === b.dataset.dzone) ? '' : b.dataset.dzone;
    discPcFromZone = !!discPcState.type;
    trackUmami('discover_action', { action: 'zone', key: discPcState.type, surface: 'pc' });
    saveDiscSel('pc');
    syncDiscPcChips();
    discPcRenderZones();
    discPcRefreshFilter();
    discPcScrollMainTop();
  });
  const chips = $('discPcTypeChips');
  if (chips) chips.addEventListener('click', e => {
    const b = e.target.closest('[data-dtype]');
    if (!b) return;
    discPcState.type = b.dataset.dtype || '';
    discPcFromZone = false;
    trackUmami('discover_action', { action: 'type', key: discPcState.type, surface: 'pc' });
    saveDiscSel('pc');
    syncDiscPcChips();
    discPcRenderZones();
    discPcRefreshFilter();
    discPcScrollMainTop();
  });
  const sort = $('discPcSort');
  if (sort) sort.addEventListener('change', () => {
    discPcState.sort = sort.value;
    trackUmami('discover_action', { action: 'sort', key: discPcState.sort, surface: 'pc' });
    saveDiscSel('pc');
    discPcRefreshFilter();
  });
  // 记住开关：勾上立刻把当前三项存下来（不用再点一次筛选），取消勾选连存档一起删——
  // 下次打开是真·没记忆，不是「关着但还留着旧选择」。PC 和手机两个勾选框共用一套状态。
  ['discPcRemember', 'discMRemember'].forEach(id => {
    const box = $(id);
    if (!box) return;
    box.addEventListener('change', () => {
      discPcRemember = !!box.checked;
      if (discPcRemember) saveDiscSel(discPcActive() ? 'pc' : 'm'); else clearDiscSel();
      syncDiscRemember();
    });
  });
  syncDiscRemember();   // 首屏同步一次：上次勾过的话，进页面就是勾好的样子
  let discPcSearchTimer = 0;
  const search = $('discPcSearch');
  if (search) search.addEventListener('input', () => {
    clearTimeout(discPcSearchTimer);
    const v = search.value.trim();
    discPcSearchTimer = setTimeout(() => { discPcState.q = v; discPcRefreshFilter(); }, 150);
  });
  const moreBtn = $('discPcMoreBtn');
  if (moreBtn) moreBtn.onclick = async () => {
    if (discPcSrvMode) {
      moreBtn.disabled = true;
      moreBtn.textContent = '正在加载…';
      await discPcQuery(true);
      return;
    }
    if (!discPcPoolReady) {
      // 2026-12-22：首屏「加载全部作品」也改走服务端分页，发现页不再有任何 4.5MB 全量请求
      moreBtn.disabled = true;
      moreBtn.textContent = '正在加载…';
      await discPcQuery();
      return;
    }
    discPcVisibleLimit += 48;
    discPcRenderList();
  };
  // 2026-12-22：「下拉自动加载」开关（与首页共用本机状态，默认关，用户主动开才滚到底自动续页）
  zmBindAutoMore($('discPcAutoBtn'));
  bindDiscHome();   // 今日橱窗 / 货架 / 手气不错 / 清除筛选（都是委托，绑一次够）
}
bindDiscPcPage();   // 首屏默认骨架（index.html 里的老发现页）先绑上

// ---------- 我的页（移动端 Tab）：深色版式——用户卡 + 数据条 + 四宫格 + 签到横幅 + 快捷入口 ----------
// 手机端把右下角三颗浮标收进「我的」页快捷宫格：这里只做入口转发，
// PWA 安装 / 小程序弹窗 / 反馈红点等逻辑仍全部挂在原按钮上，PC 端浮标照常显示。
const ME_FAB_TILES = [
  ['installFab', 'mobile', '装到桌面'],
  ['miniFab', 'mini', '小程序'],
  ['feedbackBtn', 'mail', '反馈'],
];
function meFabTilesHtml() {
  const hasNew = !!document.querySelector('#feedbackBtn.has-new');
  // 2026-12-22：已装到桌面 / 在安卓 APP 里就不再给「装到桌面」宫格入口，免得引导重复安装
  const installed = zmInstalledClient();
  return ME_FAB_TILES.filter(([id]) => !(id === 'installFab' && installed)).map(([id, icon, label]) =>
    `<button type="button" class="me-quick-card me-quick-fab${id === 'feedbackBtn' && hasNew ? ' has-new' : ''}" data-fab="${id}"><span class="me-quick-ico">${ic(icon, 20)}</span>${label}</button>`
  ).join('');
}
function bindMeFabTiles(root) {
  root.querySelectorAll('[data-fab]').forEach(b => {
    b.onclick = () => { const t = $(b.dataset.fab); if (t) t.click(); };
  });
}

// ---------- 账号设置页（/settings） ----------
// 原来塞在头像下拉的二级展开里，设置项以后只会变多，收成独立页面。
// 每行只做「入口」：点行打开各自的弹窗（昵称/密码/绑定/屏蔽），不在页内重复造表单。

// 标签条隐藏后的恢复入口（2026-12-10）：前台点「不再展示」只藏这条导航，
// 恢复必须有个找得回来的地方——登录/游客都给这一行，别把游客锁死在隐藏态。
function wtagSettingRowHtml() {
  const hidden = wtagStripHidden();
  return '<div class="st-row st-row-static">'
    + '<span class="st-ico">' + ic('layers', 18) + '</span>'
    + '<span class="st-main"><b>按标签逛逛</b><i>首页和专区页的标签导航，隐藏后可在这里恢复</i></span>'
    + '<span class="st-val' + (hidden ? '' : ' st-dim') + '">' + (hidden ? '已隐藏' : '展示中') + '</span>'
    + (hidden ? '<button type="button" class="st-mini-btn" id="stTagStripRestore">恢复展示</button>' : '')
    + '</div>';
}
function bindWtagSettingRow() {
  const btn = $('stTagStripRestore');
  if (btn) btn.onclick = () => { restoreWtagStrip(); renderSettingsPage(); };
}

// 外观主题入口行（2026-12-15 站长定）：头栏调色板圆钮换成搜索图标后，主题整块收进设置页。
// 主题只存本机、不用登录，所以游客和登录态都给这一行；点行复用原来的主题弹窗，右侧显示当前配色名。
function themeSettingRowHtml() {
  const t = SITE_THEMES.find(x => x.key === currentSiteTheme()) || SITE_THEMES[0];
  return '<button type="button" class="st-row" id="stTheme">'
    + '<span class="st-ico">' + ic('palette', 18) + '</span>'
    + '<span class="st-main"><b>外观主题</b><i>换一套配色，只在这台设备上生效</i></span>'
    + '<span class="st-val" id="stThemeVal">' + escapeHtml(t.name) + '</span>'
    + '<span class="st-more">›</span>'
    + '</button>';
}
function bindThemeSettingRow() {
  const btn = $('stTheme');
  if (btn) btn.onclick = () => openThemeModal();
}

function renderSettingsPage() {
  const body = $('settingsBody');
  if (!state.user) {
    body.innerHTML = `
      <div class="st-login">
        <p>登录后才能改昵称、密码、消息提示这些</p>
        <button type="button" class="btn-primary" id="settingsLoginBtn">先登录</button>
      </div>
      <div class="st-list st-tag-strip-setting">${themeSettingRowHtml()}</div>`;
    $('settingsLoginBtn').onclick = () => openAuth('login');
    bindThemeSettingRow();
    // 2026-12-16 站长要求全站去掉「按标签逛逛」，隐藏/恢复开关一并撤掉（wtagSettingRowHtml/bindWtagSettingRow 不再调用）
    return;
  }
  const u = state.user;
  const isWxAux = /^wx/i.test(String(u.username || ''));
  const ghOn = !!(state.providers && state.providers.github);
  const gOn = !!(state.providers && state.providers.google);
  const nBlocked = (state.blocked || []).length + (state.blockedUsers || []).length;
  const nMutedCats = noticeMutedCount();
  // 登录名只对「自动建的临时号」和早就设过的号开放；网页版正常注册的账号只改密码
  const canSetAlias = u.passSet === false || u.tempAcct === true || !!u.alias;
  // 任务/奖励状态（服务端 /api/me 下发）：设置页只做提示，能不能领仍由接口说话
  const setupAvail = !!(u.setupBonus && u.setupBonus.available);
  const setupPts = u.setupBonus ? Number(u.setupBonus.points || 0) : 0;
  const taskClaimable = Number(u.taskClaimable || 0);
  body.innerHTML = `
    <a class="st-row" href="/tasks" data-nav>
      <span class="st-ico">${ic('gift', 18)}</span>
      <span class="st-main"><b>任务中心</b><i>绑定账号、完善账号，一次性领灯火</i></span>
      <span class="st-val${taskClaimable ? '' : ' st-dim'}">${taskClaimable ? '可领 +' + taskClaimable + ' 盏' : '已完成'}</span>
      <span class="st-more">›</span>
    </a>
    <button type="button" class="st-row" id="stAva">
      <span class="st-ico">${ic('user', 18)}</span>
      <span class="st-main"><b>头像</b><i>用 GitHub 头像、传一张图，或者就用名字首字</i></span>
      <span class="st-val${u.avatar ? '' : ' st-dim'}">${u.avatar ? escapeHtml(u.avatarSrcLabel || '已设置') : '首字母'}</span>
      <span class="st-more">›</span>
    </button>
    <button type="button" class="st-row" id="stNick">
      <span class="st-ico">${ic('edit', 18)}</span>
      <span class="st-main"><b>${u.nickname ? '改昵称' : '设昵称'}</b><i>昵称是别人看到的名字（作品署名、评论）；@${escapeHtml(u.username || '')} 只用于登录${isWxAux ? '，这是微信建的辅助号，自己注册的是主账号' : ''}</i></span>
      <span class="st-val${u.nickname ? '' : ' st-dim'}">${u.nickname ? escapeHtml(u.nickname) : '未设置'}</span>
      <span class="st-more">›</span>
    </button>
    <button type="button" class="st-row" id="stSlug">
      <span class="st-ico">${ic('link', 18)}</span>
      <span class="st-main"><b>个性地址</b><i>作者页链接换成好念的名字，印在名片、README 上也记得住</i></span>
      <span class="st-val${u.slug ? '' : ' st-dim'}">${u.slug ? '/u/' + escapeHtml(u.slug) : '未设置'}</span>
      <span class="st-more">›</span>
    </button>
    <button type="button" class="st-row" id="stPass">
      <span class="st-ico">${ic('key', 18)}</span>
      <span class="st-main"><b>${canSetAlias ? '账号与密码' : '登录密码'}</b><i>${canSetAlias ? (isWxAux ? '微信辅助号的登录名和密码在这里改；想并回主号，去小程序「我的 → 绑定已有账号」' : '登录名（别名）和密码都在这里改') : '账号名 @' + escapeHtml(u.username || '') + ' 注册时就定了，这里只改密码'}${setupAvail ? ` · 设置好送 ${setupPts} 盏灯火` : ''}</i></span>
      <span class="st-more">›</span>
    </button>
    <button type="button" class="st-row" id="stEmail" style="display:none">
      <span class="st-ico">${ic('mail', 18) || ic('link', 18)}</span>
      <span class="st-main"><b>${u.hasEmail ? '更换邮箱' : '绑定邮箱'}</b><i>绑定后忘记密码可以用邮箱自助找回，邮箱加密保存，不会公开</i></span>
      <span class="st-val${u.hasEmail ? '' : ' st-dim'}">${u.hasEmail ? escapeHtml(u.emailMasked || '已绑定') : '未绑定'}</span>
      <span class="st-more">›</span>
    </button>
    ${u.hasPhone ? `
    <button type="button" class="st-row" id="stPhone">
      <span class="st-ico">${ic('mobile', 18)}</span>
      <span class="st-main"><b>更换手机号</b><i>验证当前登录密码 + 新号码短信验证码，换好后旧号码不能再登录</i></span>
      <span class="st-val">${escapeHtml(u.phoneMasked || '已绑定')}</span>
      <span class="st-more">›</span>
    </button>` : ''}
    <button type="button" class="st-row" id="stPubKey">
      <span class="st-ico">${ic('key', 18)}</span>
      <span class="st-main"><b>AI 发布密钥</b><i>把产品资料交给你的 AI 助手，它按投稿说明书替你一键投稿</i></span>
      <span class="st-more">›</span>
    </button>
    <button type="button" class="st-row" id="stMute">
      <span class="st-ico">${ic('bell', 18)}</span>
      <span class="st-main"><b>消息提示</b><i>按板块关掉弹窗提示：消息照常进铃铛，只是不弹窗打扰</i></span>
      ${nMutedCats ? `<span class="st-val">${nMutedCats} 个板块已屏蔽</span>` : ''}
      <span class="st-more">›</span>
    </button>
    <button type="button" class="st-row" id="stTagNotify">
      <span class="st-ico">${ic('layers', 18)}</span>
      <span class="st-main"><b>标签通知</b><i>关注的标签上架新作品时的提醒：可一次全关，也能按标签单独关</i></span>
      <span class="st-more">›</span>
    </button>
    ${ghOn ? `
    <button type="button" class="st-row" id="stGh">
      <span class="st-ico">${ic('github', 18)}</span>
      <span class="st-main"><b>GitHub 绑定</b><i>绑定后可以一键登录，不用再输密码${u.ghBindBonus && u.ghBindBonus.bindable ? ` · 绑定送 ${u.ghBindBonus.points} 盏` : ''}</i></span>
      <span class="st-val${u.github ? '' : ' st-dim'}">${u.github ? '已绑定' : '未绑定'}</span>
      <span class="st-more">›</span>
    </button>` : ''}
    ${gOn ? `
    <button type="button" class="st-row" id="stG">
      <span class="st-ico">${ic('google', 18)}</span>
      <span class="st-main"><b>Google 绑定</b><i>绑定后可以一键登录，不用再输密码</i></span>
      <span class="st-val${u.google ? '' : ' st-dim'}">${u.google ? '已绑定' : '未绑定'}</span>
      <span class="st-more">›</span>
    </button>` : ''}
    <button type="button" class="st-row" id="stBlocked">
      <span class="st-ico">${ic('block', 18)}</span>
      <span class="st-main"><b>屏蔽管理</b><i>屏蔽的作品和用户都在这里恢复</i></span>
      ${nBlocked ? `<span class="st-val">${nBlocked} 项</span>` : ''}
      <span class="st-more">›</span>
    </button>
    ${themeSettingRowHtml()}
    <button type="button" class="st-row st-logout" id="stLogout">
      <span class="st-ico">${ic('logout', 18)}</span>
      <span class="st-main"><b>退出登录</b><i>退出后本机不再记住账号，作品和灯火都还在</i></span>
      <span class="st-more">›</span>
    </button>`;
  $('stAva').onclick = openAvaModal;
  $('stNick').onclick = openNickModal;
  $('stSlug').onclick = openSlugModal;
  $('stPass').onclick = openPassModal;
  const stEmail = $('stEmail');
  if (stEmail) stEmail.onclick = openEmailBindModal;
  const stPhone = $('stPhone');
  if (stPhone) stPhone.onclick = openPhoneChangeModal;
  // 设置页里的行是动态生成的，渲染完重新拉一次通道状态决定是否显示
  loadEmailStatus();
  $('stPubKey').onclick = openPubKeyModal;
  $('stMute').onclick = openNoticePrefsModal;
  $('stTagNotify').onclick = () => openTagNotifyModal();
  bindThemeSettingRow();
  // 2026-12-16：标签条全站下架，隐藏/恢复开关不再绑定
  const ghRow = $('stGh'); if (ghRow) ghRow.onclick = openGhModal;
  const gRow = $('stG'); if (gRow) gRow.onclick = openGModal;
  $('stBlocked').onclick = () => openBlockedList('works');
  $('stLogout').onclick = doLogout;
}

// 最近查看弹窗（2026-11-30）：浏览痕迹只存本机，作品标题/封面不落库。
// 先按 localStorage 里的 id + 时间戳铺一版骨架，再拉一次全量作品按 id 映射填回去——
// 这样作品改了名 / 换了封面 / 下架了都能跟上，也不会为了十几条记录发十几个请求。
let recentSeq = 0;       // 连点清空 / 反复开关时，作废在途的那次映射
let clearRecentTimer = 0; // 「再点一次确认」的 3 秒回退计时
function openRecentModal() {
  const mask = $('recentModal');
  if (!mask) return;
  const listBox = $('recentList');
  const clearBtn = $('recentClear');
  const seq = ++recentSeq;
  const records = readRecentWorks();
  const paint = items => {
    if (seq !== recentSeq) return;
    if (!records.length) {
      listBox.innerHTML = '<div class="recent-empty"><b>还没看过作品</b><span>打开任意作品后，就会记在这里，方便下次找回来</span><a class="recent-go" href="/discover" data-nav>去专区页逛逛 ›</a></div>';
      clearBtn.style.display = 'none';
      return;
    }
    clearBtn.style.display = '';
    clearBtn.textContent = '清空记录';
    clearBtn.dataset.armed = '';
    if (!items.length) {
      listBox.innerHTML = '<div class="recent-empty"><b>看过的作品暂时都看不到了</b><span>可能都下架了，清掉记录重新逛逛吧</span></div>';
      return;
    }
    listBox.innerHTML = items.map(x => `
      <button type="button" class="recent-row" data-id="${escapeHtml(x.id)}">
        <img class="recent-thumb" src="${imgUrl(x.w.thumb, 400)}" alt="" loading="lazy" />
        <span class="recent-main">
          <span class="recent-title">${escapeHtml(x.w.title)}</span>
          <span class="recent-meta">${formatDate(x.at)}</span>
        </span>
        <i>›</i>
      </button>`).join('');
    listBox.querySelectorAll('.recent-row').forEach(row => {
      row.onclick = () => {
        const id = row.dataset.id;
        hideModal(mask);
        openWork(id);
      };
    });
  };
  if (!records.length) paint([]);
  else {
    listBox.innerHTML = dmLoadHtml('正在找回看过的作品…');
    clearBtn.style.display = '';
    (async () => {
      try {
        // 2026-12-23：只按本地记录的 20 个 id 批量取卡片，不再拉全站 4.6MB
        const ids = records.map(x => x.id).filter(Boolean);
        const d = await (await fetch('/api/works?ids=' + encodeURIComponent(ids.join(',')) + '&brief=1', { cache: 'no-store' })).json();
        const map = new Map((d.items || []).map(w => [w.id, w]));
        const items = records.map(x => ({ ...x, w: map.get(x.id) })).filter(x => x.w);   // 下架的自动消失
        paint(items);
      } catch {
        if (seq !== recentSeq) return;
        listBox.innerHTML = '<div class="recent-empty"><b>加载失败</b><span>稍后再试，记录还在这台设备上</span></div>';
      }
    })();
  }
  showModal(mask);
  bindMaskClose(mask, () => hideModal(mask));
  $('closeRecent').onclick = () => hideModal(mask);
  // 清空：点一次亮「再点一次」，3 秒内再点才真清——不弹 confirm，也不用写一套新弹窗
  clearBtn.onclick = () => {
    if (clearBtn.dataset.armed !== '1') {
      clearBtn.dataset.armed = '1';
      clearBtn.textContent = '再点一次确认';
      clearTimeout(clearRecentTimer);
      clearRecentTimer = setTimeout(() => { if (clearBtn.isConnected) { clearBtn.dataset.armed = ''; clearBtn.textContent = '清空记录'; } }, 3000);
      return;
    }
    clearTimeout(clearRecentTimer);
    clearRecentWorks();
    ++recentSeq;   // 作废可能还在途的映射
    clearBtn.dataset.armed = '';
    clearBtn.textContent = '清空记录';
    listBox.innerHTML = '<div class="recent-empty"><b>已经清空了</b><span>这台设备上的浏览痕迹都删掉了</span></div>';
    showToast('最近查看记录已清空');
  };
}

function renderMePage() {
  const card = $('meUserCard'), menu = $('meMenu');
  if (!state.user) {
    card.innerHTML = `
      <div class="me-hero me-hero-guest">
        <div class="me-hero-user">
          <span class="me-ava2 me-ava2-user">${ic('user')}</span>
          <div class="me-hero-main">
            <b>登录造梦橱窗</b>
            <span>一个账号，签到、收藏、投稿都跟着你走</span>
          </div>
        </div>
        <button type="button" class="me-login-big" id="meLogin">登录 / 注册</button>
      </div>
      <div class="me-perks">
        <button type="button" class="me-perk"><span class="me-perk-ico">${ic('coin', 20)}</span><b>签到领灯火</b><i>每天打卡攒资源</i></button>
        <button type="button" class="me-perk"><span class="me-perk-ico">${ic('fav', 20)}</span><b>收藏云同步</b><i>换设备也不会丢</i></button>
        <button type="button" class="me-perk"><span class="me-perk-ico">${ic('edit', 20)}</span><b>投稿免审核</b><i>登录后发布即上线</i></button>
        <button type="button" class="me-perk"><span class="me-perk-ico">${ic('bars', 20)}</span><b>作品数据板</b><i>访问/下载/扫码</i></button>
      </div>
      <div class="me-tiles">
        <button type="button" class="me-tile" id="meSubmit"><span class="me-tile-ico">${ic('edit', 20)}</span>提交作品<i class="draft-dot" data-draft-dot hidden></i></button>
        <button type="button" class="me-tile" id="meRecent"><span class="me-tile-ico">${ic('clock', 20)}</span>最近查看</button>
        <a class="me-tile" href="/howto" data-nav><span class="me-tile-ico">${ic('mail', 20)}</span>投稿指南</a>
        <a class="me-tile me-tile-guide" href="/guide" data-nav><span class="me-tile-ico">${ic('megaphone', 20)}</span>外宣指南</a>
        <a class="me-tile" href="/bar" data-nav><span class="me-tile-ico">${ic('wish', 20)}</span>造梦酒馆</a>
      </div>
      <div class="me-quick me-quick-guest">${meFabTilesHtml()}</div>`;
    // 手机端头部已移掉，提交入口收进「我的」页（未登录也允许打开投稿表单，匿名需审核）
    $('meSubmit').onclick = () => $('openUpload').click();
    $('meLogin').onclick = () => openAuth('login');
    $('meRecent').onclick = openRecentModal;
    // 浮标收起后，游客版「我的」页也要能点装到桌面 / 小程序 / 反馈
    bindMeFabTiles(card);
    // 权益卡点了也是去登录
    card.querySelectorAll('.me-perk').forEach(p => { p.onclick = () => openAuth('login'); });
    menu.innerHTML = '';
    menu.style.display = 'none';
    return;
  }
  menu.style.display = '';
  menu.innerHTML = '';
  const ck = state.user.checkin || {};
  const ckDone = !!ck.done;
  const mk = ck.makeup || {};           // 断签补签：只有真断了才出现入口
  const pts = Number(state.user.points || 0);
  const unread = Number(state.user.unreadNotices || 0);
  const works = Number(state.user.worksCount || 0);
  const favs = (state.favs || []).length;
  // 关注数（2026-11-15）：由 /api/me 下发，前端不自己数——多端登录时以服务端为准
  const following = Number(state.user.followingCount || 0);
  const taskClaimable = Number(state.user.taskClaimable || 0);   // 任务中心还能领多少盏（服务端算）
  const name = state.user.nickname || state.user.username;
  // 「账号名」小标签只给自动建的临时号：上面那串是系统给的，需要一句话解释。
  // 微信 wx 开头的明说成「微信辅助号」，自己注册的是主账号；不新增弹窗，只改这行现有小字
  const isWxAux = /^wx/i.test(String(state.user.username || ''));
  const showNameTag = !state.user.nickname && (state.user.passSet === false || state.user.tempAcct === true);
  // 手机端不放「我的想法」「我的收藏」两个区块（用户要求去掉；PC 保留），
  // 收藏预览的请求也一并跳过，省一次全量拉取
  const onMobileMe = window.innerWidth <= 640;
  card.innerHTML = `
    <div class="me-hero">
      <div class="me-hero-user">
        <div class="me-hero-main">
          <div class="me-hero-name">
            <b>${escapeHtml(name)}</b>
            ${showNameTag ? `<i class="me-name-tag"${isWxAux ? ' title="微信扫码/小程序自动建的辅助账号；你自己注册的才是主账号"' : ''}>${isWxAux ? '辅助号' : '账号名'}</i>` : ''}
          </div>
          <span${isWxAux ? ' title="微信辅助账号：可在小程序「我的 → 绑定已有账号」并回自己注册的主账号"' : ''}>账号 @${escapeHtml(state.user.username || '')}</span>
        </div>
      </div>
      <div class="me-stats">
        <a class="me-stat" href="/my-works" data-nav><b>${works}</b><span>我的作品 ›</span></a>
        <i class="me-stat-sep"></i>
        <button type="button" class="me-stat" id="meStatFavs"><b>${favs}</b><span>我的收藏</span></button>
        <i class="me-stat-sep"></i>
        <button type="button" class="me-stat" id="meFollowing" title="我关注的创作者：他们发新作会在站内消息里提醒你"><b>${following}</b><span>关注 ›</span></button>
        <i class="me-stat-sep"></i>
        <button type="button" class="me-stat" id="mePoints" title="灯光明细：每笔从哪来、花到哪去"><b>${pts}</b><span>灯火 ›</span></button>
      </div>
    </div>
    <div class="me-tiles">
      <button type="button" class="me-tile" id="meSubmit"><span class="me-tile-ico">${ic('edit', 20)}</span>提交作品<i class="draft-dot" data-draft-dot hidden></i></button>
      <button type="button" class="me-tile" id="meRecent"><span class="me-tile-ico">${ic('clock', 20)}</span>最近查看</button>
      <a class="me-tile" href="/u/${encodeURIComponent(state.user.slug || state.user.id || state.user.username)}" data-nav><span class="me-tile-ico">${ic('home', 20)}</span>我的主页</a>
      <button type="button" class="me-tile" id="meStats"><span class="me-tile-ico">${ic('bars', 20)}</span>作品数据</button>
      <button type="button" class="me-tile" id="meFav"><span class="me-tile-ico">${ic('fav', 20)}</span>我的收藏</button>
    </div>
    <div class="me-ck-slim">
      <span class="me-ck-slim-ico">${ic('lamp', 16)}</span>
      <button type="button" class="me-ck-slim-btn me-checkin${ckDone ? ' is-done' : ''}" id="meCheckin"${ckDone ? ' disabled' : ''}>${ckDone ? '今日已签 ✓' : `签到 +${ck.todayPoints || 5} 灯火`}</button>
      <span class="me-ck-slim-links">
        <button type="button" class="me-ck-slim-link" id="meCkAd">看视频再领 +${ckAdOnce(ck)} 盏 ›</button>
        ${Number(mk.gap) > 0 && mk.can ? `<button type="button" class="me-ck-slim-link" id="meCkMakeup">补签 ${Number(mk.gap)} 天 ›</button>` : ''}
      </span>
    </div>
    ${!state.user.hasPhone ? `
    <button type="button" class="me-task-bar me-keep-bar" id="mePhoneKeep">
      <span class="me-task-ico">${ic('shield', 18)}</span>
      <span class="me-task-txt"><b>${state.user.phoneKept ? '手机号已预留，去核验' : `验证手机号${state.user.phoneBonus ? `，通过送 ${state.user.phoneBonus} 盏` : ''}`}</b><i>${state.user.phoneKept ? '预留的号码验证一次，立刻能发布、灯火同时到账' : '发布作品、发私信、发帖前需核验一次，仅用于身份核验'}</i></span>
      <span class="me-task-go">›</span>
    </button>` : ''}
    <a class="me-task-bar${taskClaimable ? ' has-reward' : ''}" href="/tasks" data-nav>
      <span class="me-task-ico">${ic('gift', 18)}</span>
      <span class="me-task-txt"><b>任务中心</b><i>${taskClaimable ? `绑好账号还能领 ${taskClaimable} 盏灯火` : '账号任务都领完了，看看每天能做的小事'}</i></span>
      <span class="me-task-go">›</span>
    </a>
    <div class="me-quick">
      <button type="button" class="me-quick-card" id="meNotices"><span class="me-quick-ico">${ic('bell', 20)}</span>站内消息${unread ? `<span class="me-badge">${unread > 99 ? '99+' : unread}</span>` : ''}</button>
      <button type="button" class="me-quick-card" id="meStar" title="同步我名下所有开源作品的 GitHub star，按 1:1 换灯火"><span class="me-quick-ico">${ic('github', 20)}</span>更新<br />star 奖励</button>
      <button type="button" class="me-quick-card" id="meGift"><span class="me-quick-ico">${ic('gift', 20)}</span>兑换码<br />领灯火</button>
      <button type="button" class="me-quick-card" id="mePromo" title="用灯火给自己的作品换个推荐位"><span class="me-quick-ico">${ic('promo', 20)}</span>推荐<br />自己的作品</button>
      <!-- 2026-12-07 NEW 角标：可外挂徽章上线，引导老用户进勋章页发现领取区（复用未读数角标样式） -->
      <a class="me-quick-card" href="/medals" title="看看攒了几枚、还差什么"><span class="me-quick-ico">${ic('medal', 20)}</span>我的勋章<span class="me-badge">NEW</span></a>
      <a class="me-quick-card" href="/bar" data-nav><span class="me-quick-ico">${ic('wish', 20)}</span>造梦酒馆</a>
      <a class="me-quick-card" href="/invite"><span class="me-quick-ico">${ic('share', 20)}</span>邀请收录</a>
      <a class="me-quick-card" href="/affiliate" data-nav><span class="me-quick-ico">${ic('gift', 20)}</span>推广联盟</a>
      ${meFabTilesHtml()}
    </div>
    ${onMobileMe ? '' : `
    <div class="me-sec">
      <div class="me-sec-head"><h3>我的想法</h3></div>
      <a class="me-idea-card" href="/bar" data-nav>还没想过表达，去造梦酒馆看看大家在想什么 <i>›</i></a>
    </div>
    <div class="me-sec">
      <div class="me-sec-head"><h3>我的收藏</h3><span class="me-sec-count">${favs} 件</span><button type="button" class="me-sec-link" id="meFavCollections">我的合集 ›</button></div>
      <div class="me-fav-list" id="meFavList"><div class="me-fav-empty">加载中…</div></div>
    </div>`}
    <div class="me-foot">
      <button type="button" class="me-foot-btn" id="meAbout">${ic('globe', 15)} 关于本站</button>
      <a class="me-foot-btn" href="/settings" data-nav>${ic('gear', 15)} 账号设置 ›</a>
    </div>`;
  // 手机端头部已移掉，提交入口收进「我的」页（复用「＋ 提交作品」的完整打开逻辑：草稿恢复等）
  $('meSubmit').onclick = () => $('openUpload').click();
  paintDraftHint();   // 本页是重渲染出来的，角标要用内存里已知的份数同步补上（不额外发请求）
  // 收藏：独立页 /favs（toggleFavorites 里带未登录先登录的引导）
  const goFavs = () => toggleFavorites();
  $('meFav').onclick = goFavs;
  $('meStatFavs').onclick = goFavs;
  $('meRecent').onclick = openRecentModal;
  // 合集收在「我的收藏」页第二栏：这里只留次级入口，不再和收藏平级占一块瓷砖
  const meFavCollections = $('meFavCollections');
  if (meFavCollections) meFavCollections.onclick = () => navigate('/favs?tab=collections');
  // 关注数那颗数字：直接进「我关注的创作者」页（未登录时那一页自己会弹登录）
  const meFollowingBtn = $('meFollowing');
  if (meFollowingBtn) meFollowingBtn.onclick = () => navigate('/following');
  // 预留手机号（2026-11-19）：没核验的人才有这一条，点了开「只收号码」的窗
  const mePhoneKeep = $('mePhoneKeep');
  if (mePhoneKeep) mePhoneKeep.onclick = () => openPhoneKeep();
  $('meStats').onclick = () => openStats('data');
  $('mePoints').onclick = () => openStats('points');
  $('meNotices').onclick = openNotices;
  $('meStar').onclick = () => openStarSync();
  $('meGift').onclick = openGiftCode;
  $('mePromo').onclick = openRedeem;
  // 我的页签到按钮：之前漏绑 onclick，点了没反应；签到成功后原地重渲染本页（按钮变「今日已签」、连签天数更新）
  $('meCheckin').onclick = () => doCheckin(() => renderMePage());
  // 「我的」页也放一条看广告入口：手机 H5 从微信打开时正好在这个页面，扫码/长按识别最顺手
  const meCkAd = $('meCkAd');
  if (meCkAd) meCkAd.onclick = () => openCheckinAdQr();
  const meCkMakeup = $('meCkMakeup');
  if (meCkMakeup) meCkMakeup.onclick = () => openCheckinAdQr('makeup');
  $('meAbout').onclick = openSiteInfo;
  bindMeFabTiles(card);
  // 收藏预览：拉一次收藏作品，铺 3 条缩略卡 + 「查看全部」（手机端不渲染这块，跳过）
  const favListBox = $('meFavList');
  if (favListBox) (async () => {
    if (!favs) {
      favListBox.innerHTML = '<button type="button" class="me-fav-empty" id="meFavGo">还没有收藏的作品——遇到喜欢的点卡片右上角 ★ <i>›</i></button>';
      const go = $('meFavGo'); if (go) go.onclick = goFavs;
      return;
    }
    try {
      // 2026-12-23：预览只要 3 条 + 总数，服务端按收藏顺序分页返回，不再拉全量
      const d = await (await fetch('/api/works?fav=1&order=fav&pageSize=3&sort=latest', { cache: 'no-store' })).json();
      const items = Array.isArray(d.items) ? d.items : [];
      const total = Number(d.total) || items.length;
      if (!items.length) { favListBox.innerHTML = '<div class="me-fav-empty">收藏的作品暂时看不到了</div>'; return; }
      favListBox.innerHTML =
        items.slice(0, 3).map(w => `
          <a class="me-fav-row" href="/w/${w.id}" data-nav>
            <img class="me-fav-thumb" src="${imgUrl(w.thumb, 400)}" alt="" loading="lazy" />
            <span class="me-fav-title">${escapeHtml(w.title)}</span>
            <i>›</i>
          </a>`).join('') +
        (total > 3 ? `<button type="button" class="me-fav-more" id="meFavMore">查看全部 ${total} 件 <i>›</i></button>` : '');
      const more = $('meFavMore'); if (more) more.onclick = goFavs;
    } catch {
      favListBox.innerHTML = '<div class="me-fav-empty">收藏列表加载失败，稍后再试</div>';
    }
  })();
}

// ---------- 我的作品（独立页面 /my-works，2026-12-18）----------
// 站长反馈「我的」页顶部几块太大、签到天数不重要；作品在作者主页是卡片墙太重，
// 这里给一份紧凑列表：小缩略图 + 标题 + 关键数字，点行进详情。数据直接复用作者接口
// /api/authors/:name 的 works（本人视角含自己下架的件），不另起一套接口。
let mwAll = [];        // 本人作品全集（作者接口已按最新排）
let mwShown = 0;       // 当前展开到第几条
const MW_PAGE = 12;
function mwRowHtml(w) {
  const title = (typeof zmShowEn === 'function' && zmShowEn())
    ? (zmEnField(w, 'titleEn', 'titleName') || zmEnField(w, 'titleEn', 'title') || w.title)
    : (w.titleName || w.title || '');
  // 2026-12-25 站长：待审件对作者本人可见，卡片挂「待审核」；待审详情他人 404，
  // 因此待审行不跳 /w/:id，点整行（含「待审核」）弹站长微信二维码。
  const pending = w.reviewStatus === 'pending';
  const meta = [];
  if (w.hidden) meta.push('已下架');
  if (w.category) meta.push(w.category);
  const likes = Number(w.likes || 0), views = Number(w.views || 0);
  if (likes) meta.push(`${likes} 赞`);
  if (views) meta.push(`${views} 次浏览`);
  const metaHtml = (pending ? '<span class="mw-pending">待审核</span>' : '')
    + (meta.length ? (pending ? ' · ' : '') + meta.map(escapeHtml).join(' · ') : (pending ? '' : '查看详情'));
  const inner = `<img class="mw-thumb" src="${imgUrl(w.thumb, 300)}" alt="" loading="lazy" onerror="this.classList.add('no-img')" />
    <span class="mw-main">
      <span class="mw-title">${escapeHtml(title)}</span>
      <span class="mw-meta">${metaHtml}</span>
    </span>
    <i class="mw-go">›</i>`;
  return pending
    ? `<div class="mw-row is-pending" data-review-wx data-id="${escapeHtml(w.id)}" role="button" tabindex="0">${inner}</div>`
    : `<a class="mw-row${w.hidden ? ' is-hidden' : ''}" href="/w/${w.id}" data-nav data-id="${escapeHtml(w.id)}">${inner}</a>`;
}
function paintMyWorks() {
  const list = $('mwList'), more = $('mwMore'), empty = $('mwEmpty'), sub = $('mwSub');
  if (!list) return;
  if (!mwAll.length) {
    list.style.display = 'none';
    if (more) more.style.display = 'none';
    if (sub) sub.textContent = '你已收录的作品，按最新发布排';
    if (empty) empty.style.display = '';
    return;
  }
  if (empty) empty.style.display = 'none';
  list.style.display = '';
  list.innerHTML = mwAll.slice(0, mwShown).map(mwRowHtml).join('');
  if (sub) sub.textContent = `共 ${mwAll.length} 件 · 按最新发布排`;
  if (more) {
    more.style.display = mwShown < mwAll.length ? '' : 'none';
    more.textContent = `展开更多（还有 ${mwAll.length - mwShown} 件）`;
  }
}
async function renderMyWorksPage() {
  const list = $('mwList');
  if (!list) return;
  const submit = $('mwSubmit');
  if (submit) submit.onclick = () => $('openUpload').click();
  const more = $('mwMore');
  if (more) more.onclick = () => { mwShown = Math.min(mwShown + MW_PAGE, mwAll.length); paintMyWorks(); };
  if (!state.user) { openAuth('login'); return; }
  mwAll = []; mwShown = MW_PAGE;
  list.innerHTML = '<div class="mw-loading">正在找回你的作品…</div>';
  const ref = state.user.slug || state.user.id || state.user.username;
  try {
    const d = await (await fetch('/api/authors/' + encodeURIComponent(ref), { cache: 'no-store' })).json();
    mwAll = Array.isArray(d.works) ? d.works : [];
    mwShown = Math.min(MW_PAGE, mwAll.length);
    paintMyWorks();
  } catch {
    list.innerHTML = '<div class="mw-loading">加载失败，稍后再试</div>';
  }
}

// ---------- 分享归因：?ref= 落地 ----------
// 分享链接形如 /w/xxx?ref=用户id。落地时把 ref 记在本机（7 天有效），
// 并向服务端报一次「有效访问」——是否真加分由服务端按 IP 去重后决定，前端说了不算。
const REF_KEY = 'dm_ref';
const REF_TTL = 7 * 24 * 3600e3;
function refStore() {
  try {
    const r = JSON.parse(localStorage.getItem(REF_KEY) || 'null');
    if (!r || !r.ref) return null;
    if (Date.now() - Number(r.at || 0) > REF_TTL) return null;
    return r;
  } catch { return null; }
}
// 2026-12-10：分享身份只认用户 id。@账号只用于登录，绝不拼进外链；取不到就不带 ref。
// 服务端仍兼容老账号名链接，但新生成的链接一律不泄露登录名。
function myRefName() {
  return state.user && state.user.id ? String(state.user.id) : '';
}
// 给链接挂上分享者身份（2026-12-12：改成路径式 /r/<id><原路径>，不再拼 ?ref=）
// 好处：发出去像「某个人的页面」，不像带追踪参数的营销链接，也不会被平台当推广链接剥参。
// 外站链接不加（对方不认这个前缀）；已经是 /r/ 形式的不重复挂；原链接里残留的 ?ref= 先摘掉。
function withRef(url) {
  const me = myRefName();
  if (!me) return url;
  try {
    const u = new URL(url, location.origin);
    if (u.origin !== location.origin) return url;
    if (/^\/r\/[^/]+(\/|$)/.test(u.pathname)) return u.toString();
    u.searchParams.delete('ref');
    // 首页不带尾斜杠：/r/<id>/ 会被站点的尾斜杠规范先 301 一次，白白多一跳
    const p = u.pathname === '/' ? '' : u.pathname;
    return u.origin + '/r/' + encodeURIComponent(me) + p + (u.search || '') + (u.hash || '');
  } catch { return url; }
}
let refReported = '';
function reportRefVisit(ref, workId) {
  const key = ref + '|' + (workId || '');
  if (refReported === key) return;   // 同一次页面生命周期内只报一次
  refReported = key;
  try {
    fetch('/api/ref/visit', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ref, workId: workId || '' }), keepalive: true
    }).catch(() => {});
  } catch { /* 归因失败不影响访问 */ }
}
// 路径式分享 /r/<id> 的落地凭据：服务端 302 时写进 cookie，这里读出来接着走原来那套上报。
// 读完立刻清掉，免得每次刷新都重复带；真正的兜底存储还是 localStorage 里的 dm_ref。
function refFromCookie() {
  try {
    const m = document.cookie.match(/(?:^|;\s*)dm_ref=([^;]*)/);
    if (!m) return '';
    document.cookie = 'dm_ref=; Path=/; Max-Age=0; SameSite=Lax';
    return decodeURIComponent(m[1] || '');
  } catch { return ''; }
}
function captureRef() {
  let url;
  try { url = new URL(location.href); } catch { return; }
  const fromQuery = String(url.searchParams.get('ref') || '').trim();
  // 2026-12-12：新分享链接走 /r/<id> 路径，服务端 302 时把分享者放进 cookie；老 ?ref= 链接照旧认。
  const ref = fromQuery || refFromCookie();
  if (!ref) return;
  const workId = (zmPath().match(/^\/w\/([A-Za-z0-9_-]+)/) || [])[1] || '';
  // 12-09：账号名放开 emoji 后 ref 也得认 emoji，否则带 emoji 名的分享链接归因会丢
  const ok = /^[\w\u4e00-\u9fa5·\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u200D\uFE0F]{2,50}$/u.test(ref);
  if (ok) {
    try {
      localStorage.setItem(REF_KEY, JSON.stringify({ ref, workId, at: Date.now() }));
    } catch { /* 隐私模式写不进就算了 */ }
    reportRefVisit(ref, workId);
  }
  // 地址栏里的 ref 用完就摘掉：不污染统计路径，也不会被二次转发放大
  if (fromQuery) {
    url.searchParams.delete('ref');
    history.replaceState(null, '', url.pathname + (url.search || '') + (url.hash || ''));
  }
}

// ---------- 匿名投稿「存到我名下」：?claimToken=xxx ----------
// 入口在投稿进度页（/s/<token>）。凭据只在地址栏露一次，捕获后立刻摘掉；
// 没登录先弹窗说明，登录/注册成功后再真正调接口认领（见 afterAuth）。
// ---------- 我投过的作品凭据（只存本机） ----------
// 匿名投稿成功后把 /s/<token> 里的令牌记在这台浏览器里，进度页靠它决定要不要显示「存到我名下」。
// 转发出去的链接在别人设备上没有这条记录，就不会出现认领入口。不上报、不参与统计。
// 换设备/换浏览器就看不到，只能联系站长（后台仍能手动绑定归属），这是有意为之的取舍。
const CLAIM_TOKENS_KEY = 'dm_my_claim_tokens';
function saveMyClaimToken(token, title) {
  if (!token) return;
  try {
    const list = JSON.parse(localStorage.getItem(CLAIM_TOKENS_KEY) || '[]');
    const next = [{ token: String(token), title: String(title || ''), at: Date.now() }]
      .concat((Array.isArray(list) ? list : []).filter(x => x && x.token !== token))
      .slice(0, 20);
    localStorage.setItem(CLAIM_TOKENS_KEY, JSON.stringify(next));
  } catch {}
}
function hasMyClaimToken(token) {
  if (!token) return false;
  try {
    const list = JSON.parse(localStorage.getItem(CLAIM_TOKENS_KEY) || '[]');
    return Array.isArray(list) && list.some(x => x && x.token === token);
  } catch { return false; }
}

function captureClaimToken() {
  let url;
  try { url = new URL(location.href); } catch { return; }
  const token = String(url.searchParams.get('claimToken') || '').trim();
  if (!token) return;
  state.pendingClaim = token;
  url.searchParams.delete('claimToken');
  history.replaceState(null, '', url.pathname + (url.search || '') + (url.hash || ''));
}

// ---------- 认领暗号随链接带来：https://zm94.com?c=<暗号> / /w/<id>?c=<暗号> ----------
// 站长把 c=<暗号> 拼在链接上直接发给作者（主链最好记，连作品 id 都不用带）：
// 打开 → 确认 → 登录/注册 → 当场归属，不用先找到作品、不用交证据、不用等审核。
// 参数名用 c（好记：c = 认领暗号）；claim / xx / claimCode 仍认，兼容此前已发出去的老链接。
// 详情页带作品 id 当锚点走 /api/works/:id/claim；主链没锚点走 /api/claim/by-code（服务端全站按暗号找）。
// 两条落账口径同一套（finishCodeClaim / codeClaimTargets）：当场认领、同作者整批、暗号用完即废。
// 与 ?claimToken= 分开：那是投稿凭据走 /api/claim/by-token。
// 暗号在地址栏只露一次，捕获后立刻摘掉（防截图/转发二次泄露）；再存 sessionStorage 兜住刷新和整页 OAuth 跳转。
const CODE_CLAIM_KEY = 'dm_code_claim';
const CODE_CLAIM_PARAMS = ['c', 'claim', 'xx', 'claimCode'];  // c 为正式名（好记），后三个兼容老链接/口述写法
function captureCodeClaim() {
  let url;
  try { url = new URL(location.href); } catch { return; }
  let code = '';
  for (const k of CODE_CLAIM_PARAMS) {
    const v = String(url.searchParams.get(k) || '').trim();
    if (v) { code = v; break; }
  }
  if (code) {
    // 详情页带作品 id 当锚点（同暗号多件时优先认这件）；主链/其它页没有锚点就留空，
    // 交服务端按暗号全站找（/api/claim/by-code），同样按作者名匹配、整批认领。
    let workId = '';
    const m = zmPath().match(/^\/w\/([^/]+)\/?$/);
    if (m) {
      workId = m[1];
      try { workId = decodeURIComponent(workId); } catch {}
    }
    state.pendingCodeClaim = { code: code.slice(0, 40), workId };
    try { sessionStorage.setItem(CODE_CLAIM_KEY, JSON.stringify(state.pendingCodeClaim)); } catch {}
    // 把明文从地址栏摘掉（不管在哪个页面）
    let changed = false;
    for (const k of CODE_CLAIM_PARAMS) if (url.searchParams.has(k)) { url.searchParams.delete(k); changed = true; }
    if (changed) history.replaceState(null, '', url.pathname + (url.search || '') + (url.hash || ''));
  } else {
    // 刷新 / OAuth 整页跳回来：地址栏已无参数，从 sessionStorage 接着
    // workId 可空（主链 ?c= 进来没有锚点作品），旧存档有 workId 也照常认
    try {
      const saved = JSON.parse(sessionStorage.getItem(CODE_CLAIM_KEY) || 'null');
      if (saved && saved.code && typeof saved.workId === 'string') state.pendingCodeClaim = saved;
    } catch {}
  }
}
function clearCodeClaim() {
  state.pendingCodeClaim = null;
  try { sessionStorage.removeItem(CODE_CLAIM_KEY); } catch {}
}

function showCodeClaimPrompt() {
  const el = $('codeClaimModal');
  if (!el || !state.pendingCodeClaim) return;
  const p = state.pendingCodeClaim;
  // 有锚点作品（详情页进来）：显示具体作品名——详情已打开就直接用，否则拉一次公开接口
  // （明文暗号不下发，只拿标题）。主链 ?c= 没有锚点：服务端按暗号找，这里不写死作品名，
  // 整句换成通用说法，免得显示「这件作品」却认领了同作者的好几件。
  const descEl = $('codeClaimDesc');
  const introEl = $('codeClaimIntro');
  const workNameEl = $('codeClaimWorkName');
  if (p.workId && descEl && workNameEl) {
    descEl.style.display = '';
    if (introEl) introEl.style.display = 'none';
    workNameEl.textContent = '这件作品';
    const cur = state.currentWork;
    if (cur && cur.id === p.workId && cur.title) {
      workNameEl.textContent = cur.title;
    } else {
      fetch('/api/works/' + encodeURIComponent(p.workId)).then(r => r.json()).then(d => {
        if (d && d.title && state.pendingCodeClaim && state.pendingCodeClaim.workId === p.workId) workNameEl.textContent = d.title;
      }).catch(() => {});
    }
  } else {
    if (descEl) descEl.style.display = 'none';
    if (introEl) introEl.style.display = '';
  }
  const go = $('codeClaimGo');
  go.textContent = state.user ? '确认认领' : '登录 / 注册后认领';
  go.onclick = () => {
    hideModal(el);
    // 打开链接这一步已经是确认，登录回来不必再问第二遍
    if (state.user) runCodeClaim();
    else openAuth('register');   // 默认注册：站长多半发给还没账号的作者；老用户可在弹窗里切「登录」
  };
  $('codeClaimSkip').onclick = () => { clearCodeClaim(); hideModal(el); };
  $('codeClaimClose').onclick = () => { clearCodeClaim(); hideModal(el); };
  bindMaskClose(el, () => $('codeClaimClose').click());
  showModal(el);
}

// 认领「还没上线」的作品时，让作者自己选上线时间（2026-12-15 站长改口径，取代「认领即上线」）。
// 三条暗号认领路径（?c= 链接、数据看板填暗号、详情页填暗号）都走这里，口径一致。
// 前端只有暗号、拿不到作品是否已上线，所以先问服务端 schedule-preview；未上线才复用投稿那个发布时机窗。
// 返回 { canceled, claimPublishAt }：canceled=用户在时机窗点了取消（放弃本次认领）；
// claimPublishAt=''（立即）/ISO（定时）/undefined（作品已上线或探测失败，沿用服务端默认=立即上线）。
// askPublishTiming 在 upload 分包，主包这边用 ZMLazy.need 兜住加载。
async function pickClaimPublishTiming(code, workId) {
  let pending = false;
  try {
    const res = await fetch('/api/claim/schedule-preview', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, workId: workId || '' })
    });
    if (res.ok) pending = !!(await res.json()).pending;
  } catch { /* 探测失败不挡认领：按老路径立即上线 */ }
  if (!pending) return { canceled: false, claimPublishAt: undefined };
  try { await ZMLazy.need('upload'); } catch { /* 分包加载失败则按立即上线 */ }
  const ask = window.askPublishTiming;
  if (typeof ask !== 'function') return { canceled: false, claimPublishAt: undefined };
  const r = await ask('');   // 不预填后台原排期：让作者重新选，默认「立即发布」
  if (!r) return { canceled: true };
  return { canceled: false, claimPublishAt: r.mode === 'scheduled' ? r.iso : '' };
}

async function runCodeClaim() {
  const p = state.pendingCodeClaim;
  if (!p || !state.user) return;
  // 先让作者选上线时间；在时机窗点取消就放弃本次认领，且保留暗号凭据以便下次重试
  const pick = await pickClaimPublishTiming(p.code, p.workId);
  if (pick.canceled) return;
  clearCodeClaim();
  try {
    // 有锚点走详情页接口；主链 ?c= 没锚点走 /api/claim/by-code（服务端全站按暗号找作品）
    const url = p.workId ? '/api/works/' + encodeURIComponent(p.workId) + '/claim' : '/api/claim/by-code';
    const body = { code: p.code };
    if (pick.claimPublishAt !== undefined) body.claimPublishAt = pick.claimPublishAt;
    const res = await fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { showToast(d.error || '认领失败，请核对暗号', 6000, 'err'); return; }
    state.myClaims.push({ workId: p.workId || (d.workId || ''), status: 'approved', createdAt: new Date().toISOString() });
    const titles = Array.isArray(d.titles) && d.titles.length ? d.titles : (d.title ? [d.title] : []);
    const label = titles.length ? `「${titles.join('」「')}」` : '作品';
    const bonus = Number(d.bonusPoints || 0);
    const sched = d.scheduledAt ? '，已按你选的时间定时上线' : '';
    // 登录成功的欢迎语和新消息提示会先后弹，认领结果推到 1.3 秒后说，保证看得到
    setTimeout(() => showToast(`${label}已归到你名下${sched}${bonus ? `，另有 ${bonus} 盏暗号认领奖励到账` : ''}`, 6000, 'ok'), 1300);
    await loadMe();
    loadMyClaims();
    await refreshMeViewIfActive();
    // 主链没锚点，没有可原地刷新的作品详情；用户点「我的作品」即可看到
    if (p.workId && (zmPath() === '/w/' + p.workId || (state.currentWork && state.currentWork.id === p.workId))) {
      openWork(p.workId, false);
    }
  } catch {
    showToast('认领失败，请稍后再试', undefined, 'err');
  }
}

function showClaimPrompt() {
  const el = $('claimOwnModal');
  if (!el) return;
  const token = state.pendingClaim;
  const trusted = hasMyClaimToken(token);
  // 不是本机投的稿：挂黄色警示，但不硬拦（换设备的人还得能继续），真正的闸门在后台审核
  const warn = $('claimOwnWarn');
  if (warn) warn.style.display = trusted ? 'none' : '';
  // 顺手把作品名亮出来：同时开着几个进度页时不至于点错
  const workEl = $('claimOwnWork');
  if (workEl) {
    workEl.style.display = 'none';
    workEl.textContent = '';
    if (token) {
      fetch('/api/claim/preview?token=' + encodeURIComponent(token))
        .then(r => r.json())
        .then(d => {
          if (!d || !d.title) return;
          workEl.innerHTML = '<b>' + escapeHtml(d.title) + '</b>' + (d.claimed ? ' · 已经有归属了' : '');
          workEl.style.display = '';
        })
        .catch(() => {});
    }
  }
  const go = $('claimOwnGo');
  go.textContent = state.user ? '确认提交认领' : '登录 / 注册后提交';
  go.onclick = () => {
    hideModal(el);
    // 已登录也要先经过这个弹窗确认，不再打开链接就静默提交
    if (state.user) runPendingClaim();
    else openAuth('login');
  };
  $('claimOwnSkip').onclick = () => { state.pendingClaim = ''; hideModal(el); };
  $('claimOwnClose').onclick = () => { state.pendingClaim = ''; hideModal(el); };
  bindMaskClose(el, () => $('claimOwnClose').click());
  showModal(el);
}

async function runPendingClaim() {
  const token = state.pendingClaim;
  if (!token) return;
  state.pendingClaim = '';
  const el = $('claimOwnModal');
  try {
    const res = await fetch('/api/claim/by-token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token })
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { showToast(d.error || '认领失败', 6000, 'err'); return; }
    if (d.already) { showToast('这件作品已经在你的名下了', undefined, 'ok'); return; }
    if (d.pending) {
      loadMyClaims();
      if (el) hideModal(el);
      // 登录成功后「你有 N 条新消息」的 toast 会在 600~800ms 后自己弹一次，
      // 直接弹会被它顶掉——晚 1.3 秒再报认领结果，保证用户看得到。
      setTimeout(() => showToast(`「${d.title}」的认领已提交，管理员确认后就会归到你名下`, 6000, 'ok'), 1300);
      return;
    }
  } catch {
    showToast('认领失败，请稍后再试', undefined, 'err');
  } finally {
    if (el) hideModal(el);
  }
}

// ---------- 注册后按 IP 认领：这个网络匿名投过的作品是你的吗 ----------
// 匿名投稿时服务端记了投稿 IP 指纹（work.submitIp）。用户用同一个网络注册/登录后，
// 把「这个 IP 投的、还没有归属的作品」列出来问一句；勾选确认就当场归属，
// 不走人工审核（服务端会按 IP 再核一遍，并把这次认领记进后台认领列表 channel='ip'）。
// 每个账号只问一次：认了或点「都不是我的」都会记账（user.ipClaimAnsweredAt）。
let ipClaimChecking = false;

function anyMaskOpen() {
  return Array.from(document.querySelectorAll('.modal-mask')).some(el => el.style.display === 'flex');
}

async function maybeOfferIpClaim() {
  if (!state.user || ipClaimChecking) return;
  ipClaimChecking = true;
  try {
    const res = await fetch('/api/claim/ip-candidates');
    if (!res.ok) return;
    const d = await res.json();
    const items = (d && Array.isArray(d.items)) ? d.items : [];
    if (!items.length) return;
    // 先让「欢迎回来」的 toast 说完话；这期间用户自己开了弹窗（投稿 / 详情 / 凭据认领）就不插队，
    // 也不记账——下次登录还会再问一次，不会漏掉。
    setTimeout(() => {
      if (anyMaskOpen()) return;
      showIpClaimPrompt(items);
    }, 1300);
  } catch { /* 拉不到就当没有，不打扰 */ }
  finally { ipClaimChecking = false; }
}

function showIpClaimPrompt(items) {
  const modal = $('ipClaimModal');
  const listEl = $('ipClaimList');
  if (!modal || !listEl) return;
  listEl.innerHTML = items.map(w => `
    <label class="ip-claim-item">
      <input type="checkbox" value="${escapeHtml(w.id)}" checked />
      ${w.thumb ? `<img src="${escapeHtml(w.thumb)}" alt="" loading="lazy" />` : '<span class="ip-claim-noimg"></span>'}
      <span class="ip-claim-main">
        <b>${escapeHtml(w.title || '未命名作品')}</b>
        <em>${w.createdAt ? '投稿于 ' + escapeHtml(String(w.createdAt).slice(0, 10)) : ''}${w.stage === 'wip' ? ' · 预告卡' : ''}</em>
      </span>
    </label>`).join('');
  const go = $('ipClaimGo');
  go.disabled = false;
  go.textContent = '确认认领';
  go.onclick = () => submitIpClaim();
  const no = async () => {
    hideModal(modal);
    try { await fetch('/api/claim/ip-dismiss', { method: 'POST' }); } catch { /* 记账失败下次再问，无妨 */ }
  };
  $('ipClaimNo').onclick = no;
  $('ipClaimClose').onclick = no;
  bindMaskClose(modal, no);
  showModal(modal);
}

async function submitIpClaim() {
  const modal = $('ipClaimModal');
  const ids = Array.from(document.querySelectorAll('#ipClaimList input[type=checkbox]:checked')).map(x => x.value);
  if (!ids.length) { showToast('先勾上确实是你投的作品', undefined, 'err'); return; }
  const go = $('ipClaimGo');
  go.disabled = true; go.textContent = '认领中...';
  try {
    const res = await fetch('/api/claim/ip-claim', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids })
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(d.error || '认领失败');
    hideModal(modal);
    const claimed = Array.isArray(d.claimed) ? d.claimed : [];
    const titles = claimed.map(c => `「${c.title}」`).join('、');
    const reward = claimed.reduce((s, c) => s + Number(c.uploadInstant || 0) + Number(c.osBonus || 0) + Number(c.settledTips || 0), 0);
    // 登录后「你有 N 条新消息」的 toast 会晚一步弹，认领结果推到 1.3 秒后说，别被顶掉
    setTimeout(() => showToast(`${titles}已归到你名下${reward > 0 ? `，${reward} 盏灯火已到账` : ''}，可以到「我的作品」里管理了`, 6000, 'ok'), 1300);
    await loadMe();
    loadMyClaims();
    await refreshMeViewIfActive();
    if (zmPath() === '/') loadWorks();
  } catch (err) {
    go.disabled = false; go.textContent = '确认认领';
    showToast(err.message, undefined, 'err');
  }
}

// ---------- 外宣渠道归因：?fr=平台key 落地 ----------
// 外宣包生成的文案里，本站链接会同时带 ?fr=<平台> 和 ?ref=<作者>。
// 访问本身不发灯火（复制粘贴式传播容易被自己刷），上报只做两件事：
//   1) 记渠道来源（后台看板 + 作者自己的「外宣带来多少人」）；
//   2) 把这台机器的来路记下，之后从这里注册会给邀请人渠道加成。
const FR_KEY = 'dm_fr';
const FR_TTL = 7 * 24 * 3600e3;
function frStore() {
  try {
    const r = JSON.parse(localStorage.getItem(FR_KEY) || 'null');
    if (!r || !r.fr) return null;
    if (Date.now() - Number(r.at || 0) > FR_TTL) return null;
    return r;
  } catch { return null; }
}
let frReported = '';
function reportFrVisit(fr, workId, ref) {
  const key = fr + '|' + (workId || '') + '|' + (ref || '');
  if (frReported === key) return;
  frReported = key;
  try {
    fetch('/api/fr/visit', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fr, workId: workId || '', ref: ref || '' }), keepalive: true
    }).catch(() => {});
  } catch { /* 统计失败不影响访问 */ }
}
function captureFr() {
  let url;
  try { url = new URL(location.href); } catch { return; }
  const fr = String(url.searchParams.get('fr') || '').trim().toLowerCase();
  if (!/^[a-z0-9_-]{2,24}$/.test(fr)) return;
  const workId = (zmPath().match(/^\/w\/([A-Za-z0-9_-]+)/) || [])[1] || '';
  // 本次落地地址里就带 ref 时优先用它（captureFr 跑在 captureRef 前面，refStore 这时还是空的）
  const ref = String(url.searchParams.get('ref') || '').trim() || ((refStore() || {}).ref || '');
  try { localStorage.setItem(FR_KEY, JSON.stringify({ fr, workId, at: Date.now() })); }
  catch { /* 隐私模式写不进就算了 */ }
  reportFrVisit(fr, workId, ref);
  // 摘掉 fr，保持地址栏干净（不参与路径统计，也不会被二次转发带上）
  url.searchParams.delete('fr');
  history.replaceState(null, '', url.pathname + (url.search || '') + (url.hash || ''));
}
// 给本站链接挂渠道标记（外站链接不加：对方不认这个参数，只会显得像营销链接）
function withFr(url, fr) {
  if (!url || !fr) return url;
  try {
    const u = new URL(url, location.origin);
    if (u.origin !== location.origin) return url;
    u.searchParams.set('fr', fr);
    return u.toString();
  } catch { return url; }
}
// 外宣文案里的本站链接要同时挂两个参数：fr 是渠道（统计用），ref 是作品作者（外宣来的注册算在作者头上）。
// 只挂 fr 的话，作者把文案发出去带回来的注册没法归属，等于白发。
// ref 由调用方传作品作者（w.author），不默认取当前登录者——按钮已经只给作者看，
// 但归因不能靠「谁在看这条链接」来定，否则一旦露出给访客就会把作者的注册算到别人头上。
// 2026-12-12：ref 改走路径前缀 /r/<id>，渠道标记 fr 仍留在 query（它只给自己后台看，不需要伪装）。
function promoUrl(url, fr, ref) {
  if (!url || !fr) return url;
  try {
    const u = new URL(url, location.origin);
    if (u.origin !== location.origin) return url;
    u.searchParams.delete('ref');
    u.searchParams.set('fr', fr);
    const who = ref || myRefName();
    if (!who) return u.toString();
    if (/^\/r\/[^/]+(\/|$)/.test(u.pathname)) return u.toString();
    const p = u.pathname === '/' ? '' : u.pathname;
    return u.origin + '/r/' + encodeURIComponent(who) + p + (u.search || '') + (u.hash || '');
  } catch { return url; }
}

// ---------- 访问统计：页面浏览上报（PV；UV 由后端按账号/IP 去重） ----------
let lastTrack = { path: '', at: 0 };
let lastWorkTrack = { id: '', at: 0 };
// 来源页 + 落地页只在「本次打开的第一屏」报一次：document.referrer 在整个 SPA 生命周期里
// 都是落地那一刻的值，站内跳转再报的话，首页/详情页会被全部算成来路和落地页。
let entryPending = true;
// 2026-12-23：真人交互信号（只服务「机器人防误伤试运行」白名单，不进任何现有计数/计费/队列）。
// 首屏后第一次 pointerdown/touchstart/keydown/wheel/scroll 报一次 action:'engage'，
// 服务端把它当作「有真实手势的访客」，之后就不再被怀疑是挂机机器（最坏也只是 dry-run 里少标）。
let engageBound = false;
function armEngageBeacon() {
  if (engageBound) return;
  engageBound = true;
  const fire = () => {
    ['pointerdown', 'touchstart', 'keydown', 'wheel', 'scroll'].forEach(ev => window.removeEventListener(ev, fire, true));
    try {
      fetch('/api/track', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true,
        body: JSON.stringify({ path: location.pathname + location.search, action: 'engage', vid: visitorId() })
      }).catch(() => {});
    } catch (e) { /* 统计失败不影响页面 */ }
  };
  ['pointerdown', 'touchstart', 'keydown', 'wheel', 'scroll'].forEach(ev =>
    window.addEventListener(ev, fire, { capture: true, passive: true }));
}
function trackPageView() {
  armEngageBeacon();
  const p = location.pathname + location.search;
  const now = Date.now();
  if (p === lastTrack.path && now - lastTrack.at < 1500) return; // 同路径 1.5s 内不重复计
  lastTrack = { path: p, at: now };
  const body = { path: p, vid: visitorId() };
  if (entryPending) {
    entryPending = false;
    body.entry = true;
    body.ref = document.referrer || '';
  }
  try {
    fetch('/api/track', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body), keepalive: true
    }).catch(() => {});
  } catch { /* 统计失败不影响页面 */ }
}

// 只计作品维度的浏览（在首页/榜单等以弹窗方式打开作品时用，不重复计站点 PV）
function trackWorkView(id) {
  if (!id) return;
  const now = Date.now();
  if (id === lastWorkTrack.id && now - lastWorkTrack.at < 2000) return;
  lastWorkTrack = { id, at: now };
  try {
    fetch('/api/track', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: location.pathname + location.search, workId: id, site: false, vid: visitorId() }), keepalive: true
    }).catch(() => {});
  } catch { /* 统计失败不影响页面 */ }
}

// 动作埋点：真的点了「访问/下载」，或真的要「看/存小程序码」。
// 和浏览量分开记——浏览量是「看到了」，这里才是「去用了」，两者不能混成一个数。
// 下载类形态单独算 download，其余算 visit；小程序记 scan（网页侧只能拿到扫码意图）
const DOWNLOAD_TYPES = { 'iOS': 1, 'Android': 1, 'macOS': 1, 'Windows': 1, 'Linux': 1, '浏览器插件': 1 };
function actionOfType(t, site) {
  if (site) return 'visit';
  return DOWNLOAD_TYPES[t] ? 'download' : 'visit';
}
let lastActionAt = {};
function trackAction(id, action, type) {
  if (!id || !action) return;
  // 同一个人 800ms 内连点同一个按钮只算一次（手抖双击不该记两次）
  const key = id + '|' + action + '|' + (type || '');
  const now = Date.now();
  if (lastActionAt[key] && now - lastActionAt[key] < 800) return;
  lastActionAt[key] = now;
  if (Object.keys(lastActionAt).length > 200) lastActionAt = { [key]: now };
  try {
    fetch('/api/track', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: location.pathname + location.search, workId: id, action, type: type || '' }), keepalive: true
    }).catch(() => {});
  } catch { /* 统计失败不影响跳转 */ }
}

// 小程序码「放大 / 保存」：扫码本身仍然零摩擦（码一直露着），
// 这两个入口只是给「想拿近点扫 / 想存下来发人」的人用，同时让我们能记到一次扫码意图
let qrZoomEl = null;
function openQrZoom(src, tip) {
  closeQrZoom();
  const box = document.createElement('div');
  box.className = 'qr-zoom';
  box.innerHTML = `<div class="qr-zoom-card">
      <img src="${escapeHtml(src)}" alt="二维码大图" />
      <p>${escapeHtml(tip || '扫码打开作品')}</p>
      <span class="qr-zoom-hint">点任意处关闭 · 手机可长按图片保存</span>
    </div>`;
  box.onclick = closeQrZoom;
  document.body.appendChild(box);
  qrZoomEl = box;
  lockScroll();
  document.addEventListener('keydown', qrZoomEsc);
}
function closeQrZoom() {
  if (!qrZoomEl) return;
  qrZoomEl.remove();
  qrZoomEl = null;
  unlockScroll();
  document.removeEventListener('keydown', qrZoomEsc);
}
function qrZoomEsc(e) { if (e.key === 'Escape') closeQrZoom(); }
// 上传表单的图片放大：封面 / 二维码 / 宣传图缩略图点开看大图。
// 复用二维码放大层的遮罩、Esc 关闭和滚动锁定，套 save-full 变体按长边自适应（竖版手机截图不会被压成正方形）
function openImgZoom(src, tip) {
  if (!src) return;
  closeQrZoom();
  const box = document.createElement('div');
  box.className = 'qr-zoom save-full';
  box.innerHTML = `<div class="qr-zoom-card">
      <img src="${escapeHtml(src)}" alt="图片大图" />
      ${tip ? `<p>${escapeHtml(tip)}</p>` : ''}
      <span class="qr-zoom-hint">点任意处关闭 · 手机可长按图片保存</span>
    </div>`;
  box.onclick = closeQrZoom;
  document.body.appendChild(box);
  qrZoomEl = box;
  lockScroll();
  document.addEventListener('keydown', qrZoomEsc);
}
// ---------- 保存图片（统一入口） ----------
// iOS 没有任何「写入相册」的 API：<a download> 只会落到「文件」App，装成 PWA 后
// 甚至会把 App 顶成一个没有返回按钮的裸图视图。能进相册的只有两个口子——
//   ① navigator.share 唤起系统面板，用户点「存储图像」
//   ② 全屏大图长按，「存储到照片」
// 所以 iOS 走这两条，桌面和安卓保持原来的 <a download>，行为一点没变。
function isIOSDevice() {
  const ua = navigator.userAgent || '';
  // iPadOS 13+ 的 UA 伪装成 MacIntel，只能靠触点数认出来
  return /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}
// 手机上优先走系统分享面板：iOS 是唯一的相册入口，安卓也能一步「保存到相册」，
// 比丢进下载目录再翻文件管理器顺手。桌面保持下载——桌面弹分享面板反而多余。
function preferShareSheet() {
  return isIOSDevice() || /Android/i.test(navigator.userAgent || '');
}

// 图片在弹窗一打开就先预取成 Blob：iOS 的 share 必须紧贴点击手势触发，
// 等按下按钮再去 fetch 一张几百 KB 的码图，手势可能已过期，面板就不弹了。
const saveBlobCache = new Map();
function prefetchSaveBlob(src) {
  if (!src || !preferShareSheet() || saveBlobCache.has(src)) return;
  srcToBlob(src).then(b => { if (b) saveBlobCache.set(src, b); }).catch(() => {});
}

function dataUrlToBlob(url) {
  const i = url.indexOf(',');
  if (i < 0) return null;
  const head = url.slice(0, i), body = url.slice(i + 1);
  const mime = (head.match(/data:([^;]+)/) || [])[1] || 'image/png';
  if (!/;base64/i.test(head)) return new Blob([decodeURIComponent(body)], { type: mime });
  const bin = atob(body);
  const buf = new Uint8Array(bin.length);
  for (let k = 0; k < bin.length; k++) buf[k] = bin.charCodeAt(k);
  return new Blob([buf], { type: mime });
}

async function srcToBlob(src) {
  if (!src) return null;
  if (src instanceof Blob) return src;
  if (/^data:/i.test(src)) return dataUrlToBlob(src);
  const res = await fetch(src, { credentials: 'same-origin' });
  if (!res.ok) throw new Error('fetch ' + res.status);
  return res.blob();
}

// iOS 的兜底：把图摊成全屏，长按「存储到照片」。复用二维码放大层的底色和关闭方式
let saveOverlayEl = null;
function showSaveOverlay(blob, hint) {
  closeSaveOverlay();
  const url = URL.createObjectURL(blob);
  const box = document.createElement('div');
  box.className = 'qr-zoom save-full';
  box.innerHTML = `<div class="qr-zoom-card">
      <img src="${url}" alt="长按保存这张图片" />
      <p>${escapeHtml(hint || '图片已放大')}</p>
      <span class="qr-zoom-hint">长按图片 →「存储到照片」即可存进相册 · 点空白处关闭</span>
    </div>`;
  box.onclick = closeSaveOverlay;
  document.body.appendChild(box);
  saveOverlayEl = { box, url };
  lockScroll();
  document.addEventListener('keydown', saveOverlayEsc);
}
function saveOverlayEsc(e) { if (e.key === 'Escape') closeSaveOverlay(); }
function closeSaveOverlay() {
  if (!saveOverlayEl) return;
  const { box, url } = saveOverlayEl;
  saveOverlayEl = null;
  box.remove();
  unlockScroll();
  document.removeEventListener('keydown', saveOverlayEsc);
  // 长按菜单可能还开着，图源先别回收，否则「存储到照片」会存出个空图
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

// 普通下载：桌面 / 安卓，以及 iOS 拿不到字节时的最后兜底
function downloadDirect(src, name, opts = {}) {
  const isUrl = typeof src === 'string';
  const a = document.createElement('a');
  a.href = isUrl ? src : URL.createObjectURL(src);
  a.download = name;
  a.rel = 'noopener';
  // 跨域图带 download 会被忽略（变成导航），干脆开新标签让用户自己长按存
  try {
    if (new URL(a.href, location.href).origin !== location.origin) a.target = '_blank';
  } catch { /* data:/blob: 不用管 */ }
  document.body.appendChild(a);
  a.click();
  a.remove();
  if (!isUrl) setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  if (opts.toastOk) showToast(opts.toastOk, undefined, 'ok');
}

/**
 * 保存一张图。
 * @param {Blob|string} input Blob / data URL / 图片地址
 * @param {{name?:string, iosHint?:string, toastOk?:string, fallback?:(blob:Blob)=>void}} opts
 *        fallback：iOS 上无法唤起分享面板时用什么代替长按大图（分享卡片用自己的覆盖层）
 */
async function saveImage(input, opts = {}) {
  const name = opts.name || 'image.png';
  let blob = input instanceof Blob ? input : saveBlobCache.get(input);
  if (!blob) {
    try { blob = await srcToBlob(input); } catch { blob = null; }
  }
  if (blob && typeof input === 'string') saveBlobCache.set(input, blob);
  if (!blob) { downloadDirect(input, name, opts); return; }

  if (preferShareSheet()) {
    try {
      const file = new File([blob], name, { type: blob.type || 'image/png' });
      if (navigator.canShare && navigator.share && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: name });
        return;   // 面板里点「存储图像」就进相册了，不用再额外提示
      }
    } catch (e) {
      // 用户自己按了取消就别硬塞大图；其余失败（手势过期、系统拒了）走长按兜底
      if (e && e.name === 'AbortError') return;
    }
    if (typeof opts.fallback === 'function') opts.fallback(blob);
    else showSaveOverlay(blob, opts.iosHint);
    return;
  }

  downloadDirect(blob, name, opts);
}

// 保存二维码：iOS 上没有相册写入权限，交给 saveImage 走分享面板 / 长按存储
function saveQrImage(src, id) {
  saveImage(src, {
    name: 'aiworks-qr-' + String(id || 'work') + '.png',
    iosHint: '二维码已放大',
    toastOk: '二维码已保存，可以直接发给朋友'
  });
}

// 2026-11-23 站长拍板：搜索框搬回首屏 hero，跟「搜索 / 找找AI」两个按钮组成一条。
// 桌面端首页落进 hero 的 #heroSearchSlot（老 #listSearchSlot 已撤）；其他页面桌面端
// 头部不显示搜索（要搜回首页），手机端不变：搜索框必须待在头部给覆盖层用
// （.header-inner.search-open 才显示），所以搬回头部。
// 全站仍只有一个 #searchInput，搬的是同一个节点，建议/历史/防抖绑定不用维护两份。
function syncSearchBoxPlacement(path) {
  const form = document.querySelector('.search-box');
  const header = document.querySelector('.header-inner');
  const slot = $('heroSearchSlot');
  if (!form || !header || !slot) return;
  // 2026-12-16 站长明确：首页只保留下方作品区搜索，站头不再挂搜索，给导航和账户留空间。
  const isHome = (path || location.pathname) === '/';
  const target = isHome ? slot : header;
  if (form.parentElement === target) return;
  const input = $('searchInput');
  const wasFocused = !!input && document.activeElement === input;
  let start = null, end = null;
  if (wasFocused) { try { start = input.selectionStart; end = input.selectionEnd; } catch (e) {} }
  if (isHome) slot.appendChild(form);
  else {
    // 非首页仍插在导航前，保持原站头顺序。
    const nav = header.querySelector('.main-nav');
    if (nav) header.insertBefore(form, nav); else header.appendChild(form);
  }
  // 从别的页搜着词跳回首页时节点会搬家导致失焦；且搬进 homeView 时它可能还是
  // display:none，得等这一轮路由把视图显示出来再补 focus（直接 focus 会静默失败）
  if (wasFocused && input) requestAnimationFrame(() => {
    input.focus();
    if (start !== null) { try { input.setSelectionRange(start, end); } catch (e) {} }
  });
}

let routeStarted = false;
// 无障碍（2026-12-28）：SPA 换页后焦点还留在被点的导航链接上，读屏器不会播报新页。
// 落定后把焦点静默移到 <main tabindex="-1">；若新页输入框或弹窗已接管焦点则不抢。
function focusMainOnRoute() {
  setTimeout(function () {
    const mainEl = document.getElementById('mainContent');
    if (!mainEl) return;
    if (typeof modalStack !== 'undefined' && modalStack.length) return;
    const ae = document.activeElement;
    if (ae && ae !== document.body && (/^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName) || ae.isContentEditable)) return;
    try { mainEl.focus({ preventScroll: true }); } catch (e) { mainEl.focus(); }
  }, 0);
}
function route() {
  const initial = !routeStarted;
  routeStarted = true;
  routeImpl();
  if (!initial) focusMainOnRoute();
}
function routeImpl() {
  // 2026-12-12 拆包：酒馆 / 投稿 / 成长三块的代码在分包里，没到位就进视图会满屏 undefined。
  // route() 是幂等的（每次都从「藏干净所有视图」重来），所以最省事的做法是：先把分包拉齐，
  // 到了再重跑一次 route。首页正常访问走不到这里——那时候分包已经在 warm 里预取回来了。
  const _needBundle = (function (p) {
    if (p === '/bar' || p === '/bar/new' || /^\/bar\/[^/]+$/.test(p)) return 'bar';
    if (p === '/publish') return 'upload';
    // 2026-12-23：/mini 的 setupMiniColumn / loadMiniColumn 在 grow 分包里，深链直达时
    // 分包还没到，原来裸调会 ReferenceError、列表永远空白（/en/mini 两条报错即此）。
    if (p === '/lamp-shop' || p === '/promote' || p === '/affiliate' || p === '/wallet' || p === '/works-data' || p === '/mini') return 'grow';
    return '';
  })(zmPath());
  if (_needBundle && !ZMLazy.has(_needBundle) && !ZMLazy.failed(_needBundle)) {
    ZMLazy.need(_needBundle).catch(function () { /* 失败标记已在 ZMLazy 里记下，下一轮直接放行 */ })
      .then(function () { route(); });
    return;
  }
  const path = zmPath();
  // 2026-12-14：首页专用 body 标记（到路由末尾真正显示 homeView 时才加回）。
  //   原先「站点数据」卡上线后 body.has-ops-card 把所有桌面页面的页脚统计行都藏了——
  //   内页没有这张卡，页脚数据 + 口径 ⓘ 不该跟着消失；CSS 改成只在 .on-home 时收起。
  document.body.classList.remove('on-home');
  // /promote 的算价卡被挂到 body 上做底部固定栏（避开视图进场动画形成的 fixed 包含块），
  // 离开这一页要收掉，别让它飘在别的页面底部。
  if (path !== '/promote') {
    const staleBar = document.body.querySelector(':scope > .promo-fixed-bar');
    if (staleBar) staleBar.remove();
  }
  // 百度统计已下线（2026-12-23）：原 hm.js 只记首屏加载，这里补报 SPA 路由 PV 的 _hmt.push 一并移除；
  // 站内路由 PV 由 Umami 脚本自行拦截 history 记录，无需手写补报。
  syncSearchBoxPlacement(path);
  detailLeaving = false; // back() 已落地，防重入标记解除
  // 从详情弹窗退回：列表视图原样保留，不重新拉数据（分页、滚动位置、「展示更多」都不动）
  // 从酒馆帖子页跳去榜单/发现等别的页面不是「退回列表」，不能把帖子视图留在底下。
  // 只有回到 /bar 列表才允许保留原列表 DOM 与滚动位置。
  const wasBarPost = barPostActive();
  // 2026-12-23 站长反馈：首页右栏「酒馆最热」点进帖子、按浏览器返回后，首页只剩「下拉自动加载 +
  // 站点索引」那一截（列表像被清空）。根因：退回的是首页而不是 /bar，keepList 判假 → 首页走
  // loadWorks 重拉，列表被重置成第一批（其余行 dm-deferred 藏起）、文档矮一大截，浏览器把滚动
  // 位置钳到新的底部，就正好停在页尾那一截。点进帖子前记了来源 dmBarPostFrom：来源就是首页且
  // 查询串一致，说明这是「退回首页」，与退回 /bar 一样保留列表 DOM + 滚动位置；从帖子页点导航
  // 去别处（来源不是首页）仍照旧重新加载。
  let barPostBackHome = false;
  if (wasBarPost && skipNextListReload && path === '/') {
    try {
      const bf = JSON.parse(sessionStorage.getItem('dmBarPostFrom') || 'null');
      if (bf && bf.path === '/' && (bf.search || '') === location.search) barPostBackHome = true;
    } catch { /* 读不到按普通跳转 */ }
  }
  const keepList = skipNextListReload && (!wasBarPost || path === '/bar' || barPostBackHome);
  skipNextListReload = false;
  // 关详情弹窗退回（keepList）：目标视图此刻就显示在弹窗底下。记下它的 id：
  // closeAllViews 别藏它（藏了滚动位置被钳回顶部）、showView 别重播进场动画（整页会闪）。
  // 没匹配上（比如 /w/ 直链打开）就保持原行为，照旧藏+重播（2026-11-27）
  keptEnterViewId = null;
  if (keepList) {
    for (const id of SPA_VIEW_IDS) {
      // 帖子独立页是覆盖在列表之上的整页视图，退回 /bar 时要收掉它、露出列表，
      // 不能当成「弹窗底下那张列表」留下，否则榜单/酒馆会同时挂着帖子。
      if (id === 'barPostView') continue;
      const el = $(id);
      if (el && el.style.display === 'block') { keptEnterViewId = id; break; }
    }
  }
  // 视图隐藏再显示会把滚动位置钳回顶部，这里记下来还原。整页详情退回时 window.scrollY
  // 是详情自己的位置，得用打开详情前记下的来源页 y（history.state 被 pop 掉了，读 sessionStorage）。
  let keepScrollY = keepList ? window.scrollY : 0;
  if (keepList && !path.startsWith('/w/')) {
    try {
      const f = JSON.parse(sessionStorage.getItem('dmDetailFrom') || 'null');
      if (f && typeof f.y === 'number' && f.path === path) keepScrollY = f.y;
      // 2026-12-23：从酒馆帖子退回来源页（首页 / 酒馆列表）时，此刻 window.scrollY 还是帖子页的
      // 位置（进帖时已 scrollTo(0,0)），用点进帖子前记下的来源 y，别让 restoreScroll 先把页面拽回顶部
      if (wasBarPost) {
        const bf = JSON.parse(sessionStorage.getItem('dmBarPostFrom') || 'null');
        if (bf && typeof bf.y === 'number' && bf.path === path && (bf.search || '') === location.search) keepScrollY = bf.y;
      }
    } catch { /* 读不到就用当前位置 */ }
  }
  const restoreScroll = () => { if (keepList) requestAnimationFrame(() => window.scrollTo(0, keepScrollY)); };
  // 先把视图藏干净、删掉 SSR 区块，最后才摘 data-page 标记（顺序不能反）：
  // 旧顺序是先摘标记再收拾视图，中途任何一步抛错，页面就会永远停在
  // 「首页内容 + 底部挂着 /rank 的 SEO 作品榜单区块」的半路状态（用户真的撞见过）
  closeAllViews(keptEnterViewId);
  // 2026-12-02：唯一一份发布卡跟着路由在右栏 / 写作页之间搬家（leave 时自动回 dock）
  // 2026-12-12 拆包：/bar/new 已在上面前置拉齐 bar 包；其余路由进这里只是把发布卡收回 dock，
  // 包没到就没有卡可收，跳过即可（分包到齐后由 ZMLazy.on 里的绑定接管）
  ZMLazy.call('bar', 'syncBarComposeCard', path === '/bar/new');
  // 发布产品独立页：切到别的路由就把整页态收干净，别把表单留在下一页底下（11-30）
  if (path !== '/publish') leavePublishPage();
  // 对比只属于发现页：切走后连模式带选择一起作废，别让别处点「对比」弹出上一页挑的作品。
  // 走 setCompareMode 而不是手动 clear：保证 body 的 cmp-mode-on 也一起摘掉，勾选框不会残留在别的页。
  if (!zmIsFindPath(path) && (compareIds.size || compareMode)) setCompareMode(false);
  const isWorkPage = path.startsWith('/w/');
  // 2026-12-02：/bar/new 是独立写作页，不是 id 为 new 的帖子，别让它走帖子页那条路
  const isBarPost = /^\/bar\/[^/]+$/.test(path) && path !== '/bar/new';
  // 2026-12-23 拆包：detailScrollMemo 跟着详情模块（detail 分包）走，包没到时备忘本来就是空的，跳过即可
  if (!isWorkPage && ZMLazy.has('detail')) detailScrollMemo.clear();   // 详情链路退出（关弹窗回列表）：滚动位置备忘作废，下次新开从头
  // 服务端渲染整页的静态页：/chronicle（编年史）、/rules（作品规范）、/install（安装到桌面）、/invite（邀请收录）、/column（精选专栏）——SPA 只负责藏首页、给标题
  const isChronicle = path === '/chronicle';
  const isColumn = path === '/column' || path.startsWith('/column/');
  // 英文面（2026-12-03 /en）：整页 SSR，与 /column 同一套「保留 SEO 区块、藏首页」的逻辑；
  // 标题已由服务端按英文写好，下面 setTitle 分支要跳过，别被中文标题盖掉
  const isEnPage = path === '/en' || path === '/en/column';
  // 作品档案页（2026-12-04）：整页 SSR，服务端已按作品写好标题与内容，SPA 只藏首页、不覆盖标题
  const isCasePage = path.startsWith('/case/');
  // 每日之星档案页（2026-12-07）：整页 SSR，服务端已按当日冠军写好标题，SPA 只藏首页、不覆盖标题
  const isStarsPage = path === '/stars';
  // 场景作品榜落地页（2026-12-17）：/rank/scene/<场景key>，整页 SSR（与 /tag/:key 同款）；
  // title/正文由服务端写好，SPA 只藏首页、露出 #seoContent，不覆盖标题
  const isRankScenePage = path.startsWith('/rank/scene/');
  const isStaticPage = isChronicle || isColumn || isEnPage || path === '/about' || path === '/rules' || path === '/install' || path === '/invite' || path === '/ads' || path === '/enterprise' || path === '/open' || path === '/app' || path === '/data'
    || path === '/alipay/pay' || path === '/alipay/return' || path === '/waffo/pay' || path === '/waffo/return' || isCasePage || isStarsPage || isRankScenePage;   // 支付宝 / Waffo 网页支付：付款页与同步回跳结果页，整页 SSR，别被 SPA 当垃圾删掉
  document.body.classList.toggle('on-work', isWorkPage);
  // 2026-12-08：离开 /w/:id 时撤掉 showDetailPage 为防止 SSR→详情换稿跳动撑起的 minHeight。
  if (!isWorkPage) {
    const mainEl0 = document.querySelector('main.container') || document.querySelector('main');
    if (mainEl0 && mainEl0.style.minHeight) mainEl0.style.minHeight = '';
    if (mainEl0 && mainEl0.dataset.detailHold) delete mainEl0.dataset.detailHold;
  }
  document.body.classList.toggle('on-bar-post', isBarPost);
  if (wasBarPost && !isBarPost) {
    barPostRouteId = ''; barPostRouteKind = ''; barPostRouteData = null;
    chatModalId = ''; chatModalData = null; chatEditing = false;
    ideaDetailId = ''; ideaDetailData = null;
    closeEmojiFloat();
  }
  if (!isWorkPage && !isStaticPage) removeSeoBlock();
  document.documentElement.removeAttribute('data-page');
  try { trackPageView(); } catch (e) { /* 统计挂了不能连累切页 */ }

  if (isStaticPage) {
    const seoEl = document.querySelector('main > #seoContent');
    if (seoEl) {
      seoEl.style.display = '';
      $('homeView').style.display = 'none';
      // 英文面（/en、/en/column）的 title 也是服务端按英文生成的，同样跳过；
      // /case/ 档案页标题带作品名、/stars 标题带当日冠军，都是服务端写好的，别覆盖成通用静态页标题
      if (!isEnPage && !isCasePage && !isStarsPage && !isRankScenePage) setTitle(isChronicle ? '造梦编年史'
        : isColumn ? '精选专栏'
        : (path === '/install' ? '安装到桌面'
        : path === '/ads' ? '投放合作'
        : path === '/enterprise' ? '企业产品入驻'
        : path === '/open' ? '开源好物'
        : path === '/data' ? '站点数据'
        : path === '/app' ? '造梦橱窗 App'
        : path === '/about' ? '关于造梦橱窗'
        : path === '/alipay/pay' ? '灯火包 · 支付宝支付'
        : path === '/waffo/pay' ? '灯火包 · Waffo 支付'
        : path === '/alipay/return' || path === '/waffo/return' ? '支付结果确认'
        : (path === '/invite' ? '邀请你来收录作品' : '作品规范')));
      updateNavActive();
      return;
    }
    // SPA 内部跳到静态页（页面里没注入服务端内容）：整页加载一次，别把首页当兜底。
    // sessionStorage 做一次防抖，避免「没有内容 → 重载 → 还是没有内容」的死循环。
    const guard = 'seoReload:' + path;
    if (sessionStorage.getItem(guard)) { sessionStorage.removeItem(guard); return; }
    sessionStorage.setItem(guard, '1');
    location.assign(zmUrl(path));
    return;
  }

  if (isWorkPage) {
    // 作品详情统一走独立整页：服务端正文只留给爬虫 / 无 JS 兜底，真人进来由详情接口
    // 渲染同一套 DOM（评论、灯火解锁、认领、管理动作都在里面），不再叠遮罩弹窗。
    // 直接链 /w/:id、浏览器前进后退、详情内换作品，都落在这里，只有 push 与否的差别。
    // SSR 正文什么时候撤由 showDetailPage 决定：接口慢就先让爬虫版正文顶着，别白屏。
    // 2026-12-08：这里先把 main 撑到 SSR 正文的高度，详情 DOM 换进来时不会整页上跳。
    {
      const mainEl0 = document.querySelector('main.container') || document.querySelector('main');
      const seoEl0 = document.querySelector('main > #seoContent');
      if (mainEl0 && seoEl0 && !mainEl0.dataset.detailHold) {
        const hold = Math.round(seoEl0.getBoundingClientRect().height);
        if (hold > 0) { mainEl0.dataset.detailHold = String(hold); mainEl0.style.minHeight = hold + 'px'; }
      }
    }
    stripForeignSeoBlocks();
    updateNavActive();
    openWork(decodeURIComponent(path.slice(3)), false);
    return;
  }
  // 酒馆帖子独立页：老的 /bar?p=xxx 分享链接搬到 /bar/xxx，地址栏不再带查询串。
  if (path === '/bar') {
    const oldP = new URLSearchParams(location.search).get('p');
    if (oldP) {
      history.replaceState({}, '', zmUrl('/bar/' + encodeURIComponent(oldP)));
      return route();
    }
  }
  // 2026-12-02 酒馆独立写作页：右侧小框的「去新页写长文」进这里。
  // 表单还是那一份 DOM（syncBarComposeCard 已搬进来），setupWish 只绑一次；
  // 发布成功后 submitChat 会 navigate('/bar') 回来，届时卡自动搬回右栏。
  if (path === '/bar/new') {
    showView('barComposeView');
    setTitle('写点什么 · 造梦酒馆');
    setupWish();
    if (cmpSyncOpenFn) cmpSyncOpenFn();   // 大编辑区一进来就是展开态
    updateNavActive();
    window.scrollTo(0, 0);
    return;
  }
  if (isBarPost) {
    stripForeignSeoBlocks();
    updateNavActive();
    // 12-03 站长反馈独立帖子里点追更没反应：左栏那排按钮的事件委托绑在 setupWish() 里，
    // 而直链 /bar/:id 走这条分支时从来没调过它（列表页 /bar 和写作页 /bar/new 都调了）。
    // 补在打开帖子之前，想法详情的评论绑定（setupIdeaDetail）也跟着一起到位。
    setupWish();
    openBarPostRoute(decodeURIComponent(path.slice(5)), false);
    return;
  }
  if (path.startsWith('/u/')) {
    showView('authorView');
    if (!keepList) loadAuthor(decodeURIComponent(path.slice(3)));
    updateNavActive();
    restoreScroll();
    return;
  }
  if (path === '/publish') {
    // 发布产品：普通作品与企业产品入驻共用这一页；首次进入相应模式时由 showPublishPage 初始化。
    // 站内返回再进来也会重跑；在同页再点入口只滚回顶部，别把填到一半的内容清掉。
    showPublishPage();
    setTitle('发布产品');
    updateNavActive();
    window.scrollTo(0, 0);
    return;
  }
  // 标签广场 /tags 与单标签页 /tag/:key（2026-12-09）：SPA 视图，服务端另有 SSR 区块给爬虫
  if (path === '/tags' || path.startsWith('/tag/')) {
    if (path === '/tags') {
      showView('tagsView');
      setTitle('标签广场');
      loadTagsPage();
    } else {
      showView('tagView');
      loadTagDetailPage(decodeURIComponent(path.slice(5)));
    }
    updateNavActive();
    restoreScroll();
    return;
  }
  if (path === '/creators') {
    showView('creatorsView');
    setTitle('造梦者书架');
    if (!keepList) loadCreators();
    updateNavActive();
    restoreScroll();
    return;
  }
  if (path === '/rank' || (path.startsWith('/rank/') && !isRankScenePage && RANK_TYPE_SLUG_TO_TYPE[path.slice(6)])) {
    showView('rankView');
    // 2026-12-17 榜单类型落地页：/rank/web、/rank/mini… 这些 URL 自带「按某类型看榜」的口径，
    // 进页直接套用该形态并清掉分类，避免本机记住的别的分类把落地页筛成空榜
    const segType = path.startsWith('/rank/') ? RANK_TYPE_SLUG_TO_TYPE[path.slice(6)] : '';
    setTitle(segType ? segType + ' 作品榜单' : (isH5View() ? '榜单' : '星梦榜'));
    // 支持 /rank?period=week&by=likes&type=Web&category=效率工具 这类可分享、可被收录的筛选链接（H5 / PC 共用 period·by·type）
    const rqs = new URLSearchParams(location.search);
    const rt = segType || rqs.get('type'); if (rt) { rankH5.type = rt; rankState.type = rt; }
    if (segType) rankState.cat = '全部';
    const rc = rqs.get('category'); if (rc) rankState.cat = rc;
    const rp = rqs.get('period'); if (['day', 'weekhot', 'week', 'month', 'all', 'peak'].includes(rp)) { rankH5.period = rp; rankState.period = rp; }
    const rb = rqs.get('by'); if (['hot', 'likes', 'favs', 'uv'].includes(rb)) { rankH5.by = rb; rankState.by = rb; }
    if (!keepList) {
      loadRankView(); // 不重置筛选，保留用户上次选的那一套
    } else {
      // 详情开着时页面可能被重载过（微信下拉刷新 / 内核回收重开），列表 DOM 已随重载清空——空了就重拉
      const curList = isH5View() ? $('rankListH5') : $('rankList');
      if (!curList || !curList.children.length) loadRankView();
    }
    // 榜单页投放位（2026-12-26 撤掉页头通栏 rank-top 后）：只留 PC 宽屏右栏 rank-side 一个容器。
    // 投放者本机的自验证优先级在 renderAdSlot 内处理，这里不额外判断
    document.querySelectorAll('#rankView [data-ad-slot="rank-side"]').forEach(el => renderAdSlot(el, 'rank-side'));
    // 右栏期刊架：keepList（返回上一层/详情关掉）时也刷一次，1 分钟内走缓存不会重复请求；H5 没有右栏不请求
    if (!isH5View()) loadJournalRack();
    updateNavActive();
    restoreScroll();
    return;
  }
  if (path === '/bar') {
    showView('wishView');
    setTitle('造梦酒馆');
    setupWish();
    // 楼层深链（/bar?p=帖子id）：先记下再动地址栏——下面 ?compose 的清理会把参数抹掉
    const pParam = (new URLSearchParams(location.search).get('p') || '').trim();
    // ?compose=want|chat：从头部 / 底部那颗加号点进来的，落地就停在对应的输入框。
    // 参数用完即摘（replaceState），刷新或后退回来不再重复抢焦点、也不再改用户自己选过的心情。
    // 深链的 ?p= 要保留（摘完参数原样放回）
    const cmpParam = new URLSearchParams(location.search).get('compose');
    if (cmpParam === 'want' || cmpParam === 'chat') {
      setBarCompose(cmpParam);
      focusBarComposer();
      history.replaceState({}, '', zmUrl('/bar' + (pParam ? '?p=' + encodeURIComponent(pParam) : '')));
    }
    // ?want=…：找找没翻到东西时把他的原话带过来，落地就填进想法框——他改两个字就能发，
    // 不用到了酒馆再从头想一遍怎么写。同样用完即摘，别让刷新/后退重复灌一次。
    const wantParam = (new URLSearchParams(location.search).get('want') || '').trim().slice(0, 80);
    if (wantParam) {
      setBarCompose('want');
      const wi = $('wishInput');
      if (wi) wi.value = wantParam;
      focusBarComposer();
      history.replaceState({}, '', zmUrl('/bar' + (pParam ? '?p=' + encodeURIComponent(pParam) : '')));
      showToast('已经放进想法框，改两个字就能发', 2600);
    }
    // 话题过滤只活在这一次停留里：从别处重新进酒馆就回全部闲聊，
    // 免得上次看某个话题、过两天回来发现列表还是被filter住的（keepList 走的是返回，保留过滤）
    if (!keepList && feedState.tag) { feedState.tag = ''; feedState.tagTotal = 0; renderTopicBar(); }
    // 主题筛选同样只活在这一次停留里：重新进酒馆回「全部」，别让人过几天回来只看到一档
    if (!keepList && feedState.kind) {
      feedState.kind = '';
      document.querySelectorAll('#barThemes .bn-theme').forEach(b => {
        const on = !b.dataset.theme;
        b.classList.toggle('is-on', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }
    // 想法与闲聊合流：一次请求两路数据、前端归并渲染（不再按 tab 懒加载）。
    // keepList（详情返回/回跳）时保留现有列表与滚动位置，列表空了才重拉
    const feedReady = (!keepList || !$('wishList').children.length)
      ? loadFeed(true) : Promise.resolve();
    // 深链定位：列表就绪后再滚过去展开；首屏没有的那条由 focusChatPost 向接口点名要
    if (pParam) feedReady.then(() => focusChatPost(pParam));
    loadBarBoard();   // 近7日热门 / 书架：普通访客进门先有得看（一次请求）
    loadUpcoming();   // 右栏「即将上线」：还在做 / 等平台上架审核（2026-11-13 从首页挪来）
    // 酒馆右栏投放位 bar-side（2026-12-01 从旧 rank 合并位拆出）：每次进入重抽（各家机会均等）；
    // 摆在右栏「近7日热门」上方，窄栏竖排（.ad-stack 在窄容器里天然退成单列，标题不挤）。
    renderAdSlot($('wishView').querySelector('[data-ad-slot="bar-side"]'), 'bar-side');
    updateNavActive();
    restoreScroll();
    return;
  }
  if (path === '/mini') {
    showView('miniView');
    setTitle('小程序专栏');
    setupMiniColumn();
    if (!keepList) loadMiniColumn();
    updateNavActive();
    restoreScroll();
    return;
  }
  if (path === '/guide') {
    showView('guideView');
    setTitle('外宣指南');
    updateNavActive();
    restoreScroll();
    // 平台清单的渲染函数在 grow 懒加载分包里（2026-12-12 拆包）。深链第一次进本页时
    // 分包还没下载完，裸调 loadGuide 会 ReferenceError、中间清单永久空白；等分包就绪再渲染。
    // 站内导航过来时分包通常已就绪，need() 会立即 resolve，不额外等待。（2026-12-15）
    ZMLazy.need('grow').then(function () {
      if (typeof loadGuide === 'function') loadGuide();
    }).catch(function () {
      var el = $('guideList');
      if (el) el.innerHTML = '<div class="empty">平台清单加载失败，刷新再试</div>';
    });
    return;
  }
  if (path === '/howto') {
    showView('howtoView');
    setTitle('投稿指南');
    updateNavActive();
    restoreScroll();
    return;
  }
  if (path === '/promote') {
    showView('promoteView');
    setTitle('推荐');
    loadRedeemPanel();
    updateNavActive();
    restoreScroll();
    return;
  }
  // 灯火小铺（2026-12-10 从 /promote 拆出）：独立路由，复用投放页那套支付逻辑，只渲染灯火包。
  if (path === '/lamp-shop') {
    showView('lampShopView');
    setTitle('灯火小铺');
    loadLampShop();
    updateNavActive();
    restoreScroll();
    return;
  }
  // 专题墙（/topics，2026-12-21 从 /find 改名）：SPA 路由用新地址；旧 /find 由服务端 301 过来
  if (path === '/topics') {
    showView('findView');
    setTitle('合集');
    renderFindPage();
    // 合集页右栏投放位 topics-side（2026-12-24 新位，2 盏档）：每次进入重抽，各家机会均等
    renderAdSlot($('findView').querySelector('[data-ad-slot="topics-side"]'), 'topics-side');
    updateNavActive();
    restoreScroll();
    return;
  }
  // 专题主页（/topic/:slug）：发现页专题墙点进来的落地页，列该专题全部作品。
  if (path.startsWith('/topic/')) {
    const slug = decodeURIComponent(path.slice('/topic/'.length));
    showView('topicView');
    setTitle('合集');
    renderTopicPage(slug);
    updateNavActive();
    restoreScroll();
    return;
  }
  // 作品对比页（/compare，2026-12-17）：?ids=a,b,c 深链直接恢复一组对比
  if (path === '/compare') {
    showView('compareView');
    setTitle('作品对比');
    renderComparePage();
    updateNavActive();
    restoreScroll();
    return;
  }
  // 上新页（/new，2026-12-17）：今日 / 近 7 天 / 近 30 天上架的新作品
  if (path === '/new') {
    showView('newView');
    setTitle('今日上新');
    renderNewPage();
    updateNavActive();
    restoreScroll();
    return;
  }
  // 年度盘点页（/annual，2026-12-17）：当年收录规模与人气回顾
  if (path === '/annual') {
    showView('annualView');
    setTitle('年度盘点');
    renderAnnualPage();
    updateNavActive();
    restoreScroll();
    return;
  }
  if (zmIsFindPath(path)) {
    showView('discoverView');
    const findMode = discFindMode();
    setTitle(findMode ? '逛一逛' : '发现');
    // 2026-12-24 站长定：/discover 恢复改版前的老发现页、/find 留新逛页，两套骨架按路由互换（见 mountDiscoverShell）
    mountDiscoverShell(findMode ? 'find' : 'legacy');
    // 双版式（2026-11-18）：PC(≥641px) 走左分类侧栏 + 内容网格，移动端走专栏版式；
    // 断点跨越由 matchMedia 监听补渲染，两边各有缓存不重复拉数
    const pc = setDiscoverMode();
    if (pc) { if (!discPcLoaded || !keepList) renderDiscoverPc(); }
    else if (!keepList) loadDiscover();
    // 2026-12-09：发现页上方也挂一条「按标签逛逛」两行标签条（PC/移动共用宿主，见 11-social）
    try { if (typeof mountDiscWtagStrip === 'function') mountDiscWtagStrip(); } catch { /* 忽略 */ }
    maybeShowDiscEditTip(pc);   // 第 2 次进发现页提示「分类」可编辑（见函数头注释）
    updateNavActive();
    restoreScroll();
    return;
  }
  if (path === '/tasks') {
    showView('tasksView');
    setTitle('任务中心');
    renderTasksPage();
    updateNavActive();
    return;
  }
  if (path === '/me') {
    showView('meView');
    setTitle('我的');
    renderMePage();
    updateNavActive();
    return;
  }
  // 公开合集 /list/<id>：服务端同址有 SSR（给爬虫和首屏），这里接管成 SPA 视图
  if (path.startsWith('/list/')) {
    showView('listView');
    setTitle('作品合集');
    loadCollectionPage(path.slice(6));
    updateNavActive();
    return;
  }
  if (path === '/settings') {
    showView('settingsView');
    setTitle('账号设置');
    renderSettingsPage();
    // 站内消息里「上新提醒设置 / 所有标签通知设置」跳来时，直接展开标签通知设置
    try {
      const tn = new URLSearchParams(location.search).get('tagNotify');
      if (tn !== null) {
        history.replaceState({}, '', zmUrl('/settings'));
        openTagNotifyModal(tn);
      }
    } catch (e) { /* 深链参数坏了就停在设置页，不影响其它入口 */ }
    updateNavActive();
    restoreScroll();
    return;
  }
  if (path === '/affiliate') {
    showView('affiliateView');
    setTitle('推广联盟');
    renderAffiliatePage();
    updateNavActive();
    restoreScroll();
    return;
  }
  // 我的余额（独立页面 /wallet，2026-12-23）：鸡腿打赏收益与提现申请，渲染在 10-grow.js（grow 分包）。
  if (path === '/wallet') {
    showView('walletView');
    setTitle('我的余额');
    renderWalletPage();
    updateNavActive();
    restoreScroll();
    return;
  }
  // 作品数据（独立页面 /works-data，2026-12-10）：原先是弹窗，内容越堆越多柜不下，
  // 改成整页。数据与渲染在 renderWorksDataPage()（10-grow.js），编辑器/分享卡走站内弹窗。
  // 未登录进来由 renderWorksDataPage 里弹登录并给「去登录」，不在这拦。
  if (path === '/works-data') {
    showView('worksDataView');
    setTitle('作品数据');
    // ?work=<id> 决定进这一页时看单件还是全部；顺手清数据缓存，保证从别处进来拿到的是新数据
    wdSyncSelFromUrl();
    renderWorksDataPage();
    updateNavActive();
    restoreScroll();
    return;
  }
  // 我的作品（独立页面 /my-works）：从「我的」页作品数字进来的紧凑列表。登录态内容，
  // 未登录弹登录；列表由 renderMyWorksPage() 拉作者接口渲染，不收录。
  if (path === '/my-works') {
    showView('myWorksView');
    setTitle('我的作品');
    if (!state.user) openAuth('login');
    renderMyWorksPage();
    updateNavActive();
    return;
  }
  // 我的收藏 / 我的点赞：独立页面（2026-11-12 从首页「只看收藏/点赞」过滤态收编成专属路由，
  // 首页不再承载收藏与点赞操作）。都是登录态内容，未登录直接空列表 + 弹登录。
  if (path === '/favs' || path === '/likes' || path === '/following') {
    const isFav = path === '/favs';
    const isFollow = path === '/following';
    showView(isFav ? 'favView' : (isFollow ? 'followView' : 'likeView'));
    setTitle(isFav ? '我的收藏' : (isFollow ? '我关注的创作者' : '我的点赞'));
    if (!state.user) {
      openAuth('login');
      showToast(isFav ? '登录后可查看你的收藏' : (isFollow ? '登录后可查看你关注的创作者' : '登录后可查看你点赞的作品'));
    }
    if (isFav) {
      const t = new URLSearchParams(location.search).get('tab');
      showFavTab(t === 'collections' ? 'collections' : (t === 'posts' ? 'posts' : 'works'));
    }
    else if (isFollow) loadFollowPage(); else loadLikedPage();
    updateNavActive();
    return;
  }
  stripForeignSeoBlocks();   // 从 /u/ 等整页 SSR 页切回首页：清掉挂在列表下方的上一页副本
  ensureHomeH1();            // 从带 h1 的内页切回来时把被服务端摘掉的品类 H1 补回
  document.body.classList.add('on-home');   // 2026-12-14：配合 CSS 只在首页用右栏卡替代页脚统计行（见 route() 顶部）
  // 2026-12-24：搜索态以地址栏 ?q= 为唯一事实来源（applySearch 已同步写入）。
  // 点 Logo / 底部「橱窗」回首页、浏览器后退、分享 ?q= 链接进来都会走这里：
  // 有词就恢复搜索态，没词就清掉内存旧词，避免「URL 是 /、列表却停在上一次搜索」。
  const urlQ = (new URLSearchParams(location.search).get('q') || '').trim();
  if (urlQ !== state.q) {
    state.q = urlQ;
    const inp = $('searchInput');
    if (inp && inp.value.trim() !== urlQ) inp.value = urlQ;
    if (typeof syncSearchClearBtn === 'function') syncSearchClearBtn();
    if (typeof renderSearchDidYouMean === 'function') renderSearchDidYouMean(null);
  }
  showView('homeView');
  setTitle(state.q ? `搜索「${state.q}」` : '');
  // 首屏叠层卡：初始化只在启动时跑一次。从搜索页 / 作品页等 SSR 页进来的那份 HTML
  // 没有 #dm-boot，当时整块被隐藏过；切回首页时在这里恢复或异步兜底拉一批（2026-11-27）
  if (heroDeckCtrl) heroDeckCtrl.restore();
  else ensureHeroFallback();
  // 「大家在找」只在首页露面（只拉一次，之后 heroHotLoaded 短路）
  // 2026-12-13 晚：loadHeroHot 已从酒馆分包搬回主包（04-home.js），首访 init 即拉，
  // 不再等 app-bar.js 下载（原来 4.07s 才发请求）。这里直接调，别再用 ZMLazy.on 排队。
  loadHeroHot();
  if (!keepList || !document.querySelector('#gallery .card, #gallery .work-row')) {
    // 详情开着时页面若被重载过，#gallery 里只剩骨架屏——这时不能沿用 keepList，得重拉
    loadFeatured();
    loadWorks();
  }
  // 2026-12-04 修：从 /w/ 等整页模式回首页时重建右栏精选分页。
  // 内页里 #homeView 是 display:none，setupFeatRail 量不到卡片高度；
  // 这里视图已可见，重量为 6 条/屏的高度并重建圆点，避免右栏只剩一条空壳。
  if (typeof setupFeatRail === 'function') setupFeatRail();
  // 2026-12-07 修：右栏「昨日之星」只在首次 init 拉过，SPA 切走再切回没人重画，卡片停留在旧数据/空壳。
  // 这里视图已可见，跟精选分页一起补拉（函数自带并发标志/签名防抖）。2026-12-23 酒馆最热下掉，不再补拉。
  if (typeof loadHomeStar === 'function') loadHomeStar();
  if (typeof loadHomeDailyTopics === 'function') loadHomeDailyTopics();   // 首页「今日三题」：从内页切回首页也要补画
  // 2026-12-10：站点数据条同理由这里补拉。它原来只在 init「首屏就是首页」时拉一次，
  // 从内页刷新/直进内页再点回首页就没人拉，heroStats 的 hidden 一直摘不掉，整条空白。
  if (typeof loadSiteStats === 'function') loadSiteStats();
  updateNavActive();
  restoreScroll();
}

// ---------- 作者主页（创作者档案页） ----------
// 万级数字缩写：灯火了、访客量上千后别让数字块挤爆（10 → 1万+）

// ---------- 发现刊（/find，2026-12-17 重做）----------
// 站长嫌前两版发现页（/discover 筛选目录、旧 /find 随机卡片墙）都像「数据库列表」：
// 视觉平淡、没有编辑感、控件堆一屏。这一版把发现页做成「每天一期的橱窗小刊」：
//   刊头（第 N 期 + 日期 + 换一期）→ 今日橱窗（1 件大图 + 看点）→ 今日主题（1 个生活场景 4 件）
//   → 刚摆上来的（近 7 天上架 4 条）→ 场景索引（纯文字链接）。全页只有三个操作：换一期 / 手气不错 / 点场景。
// 选材按「日期」做种子：同一天全站看到同一期（不是每次刷新都变），「换一期」= 种子偏移 +1，重挑一遍。
// ---------- 发现页专题墙（/find，2026-12-20 重做）----------
// 一行一个专题，露 4 件作品，点进 /topic/:slug。数据 /api/work-topics 只回已上线作品。
// 早先那套「发现刊」（期号/换一期/场景轮值/今日橱窗）整块下掉——刷新换主题像暗箱操作，
// 站长改主意：发现页就突出专题，头部不再随机。
const fpState = { data: null, loading: null, slug: '', sort: 'hot', topic: null, page: 1, hasMore: false, moreBusy: false };
const FT_PAGE = 36;   // 2026-12-23：专题详情服务端分页，每页 36 件

function fpImg(u, width) {
  return typeof imgUrl === 'function' ? imgUrl(u, width) : String(u || '');
}
function fpTypeName(w) {
  if (typeof typesOf === 'function') { try { return typesOf(w).join(' / '); } catch (e) { /* 回落 */ } }
  return String(w.type || '');
}
// 专题墙里的一件作品：小横卡，封面 + 名字 + 一句话 + 作者
function fpWorkCard(w) {
  let p = [w.title || '', ''];
  if (typeof cardTitleLines === 'function') { try { p = cardTitleLines(w); } catch (e) { /* 回落 */ } }
  const name = String(p[0] || w.title || '').trim();
  const desc = String(p[1] || '').trim();
  const href = '/w/' + encodeURIComponent(w.id);
  return `<a class="fp-w" href="${href}" data-fpid="${escapeHtml(w.id)}">
    <span class="fp-w-img"><img src="${escapeHtml(fpImg(w.thumb || w.image, 400))}" alt="${escapeHtml(name)}" loading="lazy" /></span>
    <span class="fp-w-body">
      <span class="fp-w-name">${escapeHtml(name)}</span>
      ${desc ? `<span class="fp-w-desc">${escapeHtml(desc)}</span>` : ''}
      <span class="fp-w-meta">${escapeHtml(anamePlain(w))}${fpTypeName(w) ? ' · ' + escapeHtml(fpTypeName(w)) : ''}</span>
    </span>
  </a>`;
}

function fpRenderTopic(t) {
  const tags = (t.tags || []).slice(0, 5).map(x => `<span class="fp-tag">#${escapeHtml(x)}</span>`).join('');
  const works = (t.works || []).map(fpWorkCard).join('');
  // 2026-12-20：标热度（近 30 天进入人数 + 次数÷4）；提醒文案写清口径，别让人以为是一次性点击量
  const heat = Number(t.heat) || 0;
  const heatTip = `近 30 天 ${Number(t.uv) || 0} 人进过 · ${Number(t.pv) || 0} 次进入（热度 = 人数 + 次数÷4）`;
  return `<article class="fp-topic">
    <div class="fp-info">
      <div class="fp-no">${String(t.no || 0).padStart(2, '0')}</div>
      <div class="fp-info-body">
        <h2 class="fp-tt">${escapeHtml(t.title)}<span class="fp-count">${Number(t.count) || 0} 款</span><span class="fp-heat${heat <= 0 ? ' is-zero' : ''}" title="${escapeHtml(heatTip)}">热度 ${heat}</span></h2>
        ${t.subtitle ? `<p class="fp-sub">${escapeHtml(t.subtitle)}</p>` : ''}
        ${t.summary ? `<p class="fp-sum">${escapeHtml(t.summary)}</p>` : ''}
        ${tags ? `<div class="fp-tags">${tags}</div>` : ''}
      </div>
      <!-- 2026-12-21：操作区从文字流末尾挪到卡片右侧独立一列（窄屏回落成正文下方一行），
           进专题改实心主按钮——站长反馈原文字链太不显著、两个操作要顺手够到 -->
      <div class="fp-act">
        <a class="fp-go" href="/topic/${encodeURIComponent(t.slug)}">进合集 · 看完整清单 <span aria-hidden="true">→</span></a>
        ${tfolBtnHtml(t.slug, !!t.following, t.followers)}
      </div>
    </div>
    <div class="fp-wgrid">${works || '<div class="fp-empty">这份合集暂时还没有作品</div>'}</div>
  </article>`;
}

function fpRender() {
  const root = $('fpList');
  if (!root || !fpState.data) return;
  const topics = fpState.data.topics || [];
  root.innerHTML = topics.length ? topics.map(fpRenderTopic).join('')
    : '<div class="fp-empty">合集还没准备好，稍后再来看看</div>';
}

function fpEnsureData() {
  if (fpState.data) return Promise.resolve(true);
  if (fpState.loading) return fpState.loading;
  fpState.loading = (async () => {
    try {
      const d = await (await fetch('/api/work-topics', { cache: 'no-store' })).json();
      if (!d || !Array.isArray(d.topics) || !d.topics.length) return false;
      fpState.data = d;
      return true;
    } catch (e) { return false; }
    finally { fpState.loading = null; }
  })();
  return fpState.loading;
}

async function renderFindPage() {
  const root = $('fpRoot');
  if (!root) return;
  if (fpState.data) { fpRender(); return; }
  const list = $('fpList');
  if (list && !list.children.length) list.innerHTML = '<div class="fp-loading">正在整理合集…</div>';
  const ok = await fpEnsureData();
  if (zmPath() !== '/topics') return;
  if (!ok) {
    if (list) list.innerHTML = '<div class="fp-empty">合集没打开，刷新再试一次</div>';
    return;
  }
  fpRender();
}

// ---------- 专题主页（/topic/:slug）----------
// 2026-12-22 站长：所有专题页支持「最热 / 最新」排序，默认最热；排序写进 URL ?sort= 便于分享与刷新。
function ftSortOf() {
  try {
    return new URLSearchParams(location.search).get('sort') === 'new' ? 'new' : 'hot';
  } catch (e) { return 'hot'; }
}
// 2026-12-23：专题详情服务端分页（36 件/页），append=true 时追加下一页到已加载列表
async function ftEnsureData(slug, sort, append = false) {
  const s = sort === 'new' ? 'new' : 'hot';
  if (!append && fpState.slug === slug && fpState.sort === s && fpState.topic) return fpState.topic;
  const page = append ? (fpState.page || 1) + 1 : 1;
  try {
    const r = await fetch('/api/work-topics/' + encodeURIComponent(slug) + '?sort=' + s + '&page=' + page + '&pageSize=' + FT_PAGE, { cache: 'no-store' });
    const d = r.ok ? await r.json() : null;
    if (!d || !d.ok) return append ? fpState.topic : null;
    if (append && fpState.topic && fpState.slug === slug && fpState.sort === s) {
      const seen = new Set(fpState.topic.works.map(w => w.id));
      fpState.topic.works = fpState.topic.works.concat(d.topic.works.filter(w => !seen.has(w.id)));
    } else {
      fpState.topic = d.topic;
      fpState.slug = slug; fpState.sort = s; fpState.others = d.others || [];
    }
    fpState.page = page;
    fpState.hasMore = !!d.topic.hasMore;
    return fpState.topic;
  } catch { return append ? fpState.topic : null; }
}
function ftSortBarHtml(sort) {
  const isNew = sort === 'new';
  return `<div class="ft-sort" role="group" aria-label="合集作品排序">
    <div class="sort-toggle">
      <button type="button" class="st-btn${isNew ? '' : ' active'}" data-topic-sort="hot" aria-pressed="${isNew ? 'false' : 'true'}"><i class="ico" data-ico="flame"></i><span>最热</span></button>
      <button type="button" class="st-btn${isNew ? ' active' : ''}" data-topic-sort="new" aria-pressed="${isNew ? 'true' : 'false'}"><i class="ico" data-ico="latest"></i><span>最新</span></button>
    </div>
    <span class="ft-sort-tip">${isNew ? '按上架时间从新到旧' : '按点赞、收藏、讨论与访问综合排'}</span>
  </div>`;
}
function ftPaintWorks(t) {
  const grid = $('ftGrid');
  if (!grid) return;
  const works = (t && t.works) || [];
  grid.innerHTML = works.length ? works.map(w => cardHtml(w, {})).join('')
    : '<div class="fp-empty">这份合集暂时还没有作品</div>';
  zmListMoreBtn(grid, 'ftMoreBtn', '加载更多', async () => {
    if (fpState.moreBusy || !fpState.hasMore) return;
    fpState.moreBusy = true;
    const btn = $('ftMoreBtn'); if (btn) btn.textContent = '正在加载…';
    const slug = fpState.slug;
    try {
      const cur = await ftEnsureData(slug, fpState.sort, true);
      fpState.moreBusy = false;
      if (cur && zmPath() === '/topic/' + slug) ftPaintWorks(cur);
    } catch {
      fpState.moreBusy = false;
      if (btn) btn.textContent = '加载更多';
    }
  }, !!fpState.hasMore);
}
// 切排序只更新排序条 + 作品网格，不重跑 ftTrackHit（同一次进专题只算一次进入）。
async function ftSwitchSort(sort) {
  const s = sort === 'new' ? 'new' : 'hot';
  const slug = zmPath().startsWith('/topic/') ? decodeURIComponent(zmPath().slice('/topic/'.length)) : '';
  if (!slug || (fpState.sort === s && fpState.topic && fpState.slug === slug)) return;
  try {
    const u = new URL(location.href);
    if (s === 'hot') u.searchParams.delete('sort'); else u.searchParams.set('sort', s);
    history.replaceState(history.state, '', u.pathname + u.search + u.hash);
  } catch (e) { /* 不支持 URL 时只切界面 */ }
  const bar = document.querySelector('.ft-sort');
  if (bar) bar.outerHTML = ftSortBarHtml(s);
  const head = $('ftHead');
  if (head) { try { if (window.Icons && Icons.hydrate) Icons.hydrate(head); } catch (e) { /* 图标脚本没加载就裸文字 */ } }
  const grid = $('ftGrid');
  if (grid) grid.innerHTML = '<div class="fp-loading">正在按' + (s === 'new' ? '最新' : '最热') + '整理作品…</div>';
  zmListMoreBtn(grid, 'ftMoreBtn', '加载更多', null, false);
  const t = await ftEnsureData(slug, s);
  if (zmPath() !== '/topic/' + slug || fpState.sort !== s) return;
  if (!t) {
    if (grid) grid.innerHTML = '<div class="fp-empty">切换排序失败，刷新再试一次</div>';
    return;
  }
  ftPaintWorks(t);
}

// 进专题打点（2026-12-20）：每落到一次 /topic/:slug 记 1 次（人数由服务端按访客键去重）。
// 放 renderTopicPage 入口：从首页「今日三题」/ 专题墙 / 其它专题 / 直接打开都算；失败不影响浏览。
function ftTrackHit(slug) {
  if (!slug) return;
  try {
    fetch('/api/work-topics/hit', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true,
      body: JSON.stringify({ slug, vid: (typeof visitorId === 'function' ? visitorId() : '') })
    }).catch(() => {});
  } catch (e) { /* 打点失败不影响浏览 */ }
}

async function renderTopicPage(slug) {
  const grid = $('ftGrid');
  const head = $('ftHead');
  const others = $('ftOthers');
  if (!grid || !head) return;
  ftTrackHit(slug);
  const sort = ftSortOf();
  head.innerHTML = '<div class="fp-loading">正在打开合集…</div>';
  zmListMoreBtn(grid, 'ftMoreBtn', '加载更多', null, false);
  if (others) others.innerHTML = '';
  const t = await ftEnsureData(slug, sort);
  if (zmPath() !== '/topic/' + slug) return;
  if (!t) {
    head.innerHTML = '<a class="ft-back" href="/topics" data-nav>← 回到合集</a><div class="fp-empty">这份合集不存在或还没有上线作品</div>';
    grid.innerHTML = '';
    return;
  }
  const tags = (t.tags || []).slice(0, 6).map(x => `<span class="fp-tag">#${escapeHtml(x)}</span>`).join('');
  const heatTip = `近 30 天 ${Number(t.uv) || 0} 人进过 · ${Number(t.pv) || 0} 次进入（热度 = 人数 + 次数÷4）`;
  head.innerHTML = `
    <a class="ft-back" href="/topics" data-nav>← 回到合集</a>
    <span class="fp-en">TOPIC · 合集 ${String(t.no || 0).padStart(2, '0')}</span>
    <h1 class="ft-title">${escapeHtml(t.title)}</h1>
    ${t.subtitle ? `<p class="ft-sub">${escapeHtml(t.subtitle)}</p>` : ''}
    ${t.summary ? `<p class="ft-sum">${escapeHtml(t.summary)}</p>` : ''}
    ${tags ? `<div class="fp-tags">${tags}</div>` : ''}
    <div class="ft-count">这份合集共 ${Number(t.count) || 0} 件<span class="fp-heat" title="${escapeHtml(heatTip)}">热度 ${Number(t.heat) || 0}</span>${tfolBtnHtml(t.slug, !!t.following, t.followers)}</div>
    ${ftSortBarHtml(sort)}`;
  try { if (window.Icons && Icons.hydrate) Icons.hydrate(head); } catch (e) { /* 图标脚本没加载就裸文字 */ }
  ftPaintWorks(t);
  if (others && (fpState.others || []).length) {
    others.innerHTML = '<div class="ft-others-h">换个合集逛</div><div class="ft-others-list">'
      + fpState.others.map(x => `<a href="/topic/${encodeURIComponent(x.slug)}" data-nav><span>${String(x.no || 0).padStart(2, '0')}</span>${escapeHtml(x.title)}<em class="ft-oheat">热度 ${Number(x.heat) || 0}</em></a>`).join('')
      + '</div>';
  }
}

// ---------- 专题关注（2026-12-20）----------
// 按钮出现在三处：/find 专题墙、/topic/:slug 头部、/following「我关注的专题」。
// 关注一个专题 = 订阅它：作品刚上线后被归进这个专题，站内消息发一条提醒（服务端做 24h 合并）。
// 状态与人数以服务端回传的 following/followers 为准；换状态后同步本地缓存，并把同 slug 的按钮全部重绘，
// 免得「专题墙点了关注、专题页里还是关注」两处各说各话。
function tfolBtnHtml(slug, following, followers) {
  const n = Number(followers) || 0;
  const tip = following ? '已关注：这份合集有新作品会站内消息提醒你，再点一下取消' : '关注后，这份合集有新作品时会站内消息提醒你';
  return `<button type="button" class="tfol-btn${following ? ' is-on' : ''}" data-topicfollow="${escapeHtml(slug)}" aria-pressed="${following ? 'true' : 'false'}" title="${tip}"><i class="ico" data-ico="${following ? 'check' : 'plus'}"></i>${following ? '已关注' : '关注'}<span class="tfol-n">${n} 人</span></button>`;
}
function tfolPaint(btn, following, followers) {
  if (!btn) return;
  btn.classList.toggle('is-on', !!following);
  btn.setAttribute('aria-pressed', following ? 'true' : 'false');
  btn.title = following ? '已关注：这份合集有新作品会站内消息提醒你，再点一下取消' : '关注后，这份合集有新作品时会站内消息提醒你';
  btn.innerHTML = `<i class="ico" data-ico="${following ? 'check' : 'plus'}"></i>${following ? '已关注' : '关注'}<span class="tfol-n">${Number(followers) || 0} 人</span>`;
  try { if (window.Icons && Icons.hydrate) Icons.hydrate(btn); } catch (e) { /* 图标脚本没加载就裸文字 */ }
}
function tfolSyncLocal(slug, following, followers) {
  if (fpState.data && Array.isArray(fpState.data.topics)) {
    fpState.data.topics.forEach(x => { if (x && x.slug === slug) { x.following = following; x.followers = followers; } });
  }
  if (fpState.topic && fpState.topic.slug === slug) { fpState.topic.following = following; fpState.topic.followers = followers; }
}
async function toggleTopicFollow(slug, btn) {
  if (!state.user) {
    rememberAuthIntent({ type: 'topicFollow', slug: slug });
    openAuth('login');
    showToast('登录后自动帮你关注这份合集');
    return null;
  }
  if (!slug || (btn && btn.dataset.busy === '1')) return null;
  const on = btn ? btn.classList.contains('is-on') : !!(fpState.topic && fpState.topic.slug === slug && fpState.topic.following);
  if (btn) btn.dataset.busy = '1';
  try {
    const r = await fetch('/api/work-topics/' + encodeURIComponent(slug) + '/follow', {
      method: on ? 'DELETE' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}'
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { showToast(d.error || '操作失败，稍后再试'); return null; }
    tfolSyncLocal(slug, !!d.following, Number(d.followers) || 0);
    document.querySelectorAll('[data-topicfollow]').forEach(b => {
      if (b.dataset.topicfollow === slug) tfolPaint(b, !!d.following, d.followers);
    });
    // /following 页「我关注的专题」：取关后把这一行当场摘掉（列表空了就收起整块）
    if (!d.following && btn && btn.hasAttribute('data-tfol-row')) {
      const row = btn.closest('.ftl-row');
      if (row) row.remove();
      const box = $('followTopicsList'), wrap = $('followTopicsWrap');
      if (box && !box.children.length && wrap) wrap.style.display = 'none';
    }
    showToast(d.following ? '已关注这份合集，有新作品会提醒你' : '已取消关注这份合集');
    return d;
  } catch (e) {
    showToast('网络不稳，稍后再试');
    return null;
  } finally {
    if (btn) delete btn.dataset.busy;
  }
}
(function bindTopicFollow() {
  document.addEventListener('click', e => {
    const t = e.target instanceof Element ? e.target.closest('[data-topicfollow]') : null;
    if (!t) return;
    e.preventDefault();
    toggleTopicFollow(t.dataset.topicfollow, t);
  });
})();

// 专题页「最热 / 最新」排序按钮（2026-12-22）：document 委托，排序条重绘后仍生效。
(function bindTopicSort() {
  document.addEventListener('click', e => {
    const b = e.target instanceof Element ? e.target.closest('[data-topic-sort]') : null;
    if (!b || b.dataset.busy === '1') return;
    e.preventDefault();
    b.dataset.busy = '1';
    ftSwitchSort(b.dataset.topicSort).finally(() => { delete b.dataset.busy; });
  });
})();

(function bindFindTopic() {
  const root = $('fpRoot');
  if (root) {
    root.addEventListener('click', e => {
      const t = e.target instanceof Element ? e.target : null;
      if (!t) return;
      const holder = t.closest('[data-fpid]');
      if (!holder) return;
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      openWork(holder.dataset.fpid);
    });
  }
})();

// ---------- 2026-12-17 新增三页共用：全量公开作品池 ----------
// 对比页（搜作品加入）、上新页（按上架时间倒序）、年度盘点页（统计）都用同一份 /api/works 全量池；
// 共用缓存避免在三个页之间来回切时重复拉几 MB 数据；失败不缓存，下次进页还能重试。
// 2026-12-23：加 brief=1 瘦身（去掉详情正文/英文全文/截图数组等重字段），全量响应体积约减半。
const ZM_PUB_POOL = { data: null, loading: null };
function zmFetchPublicPool() {
  if (ZM_PUB_POOL.data) return Promise.resolve(ZM_PUB_POOL.data);
  if (ZM_PUB_POOL.loading) return ZM_PUB_POOL.loading;
  ZM_PUB_POOL.loading = fetch('/api/works?pageSize=all&brief=1', { cache: 'no-store' })
    .then(r => r.json())
    .then(d => {
      const items = Array.isArray(d.items) ? d.items : [];
      // 上新页/年度页只认真实上架时间：接口的置顶优先排序在这里不保留，统一按 createdAt 倒序
      items.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
      ZM_PUB_POOL.data = items;
      return items;
    })
    .catch(() => { ZM_PUB_POOL.loading = null; return []; });
  return ZM_PUB_POOL.loading;
}

// ---------- 榜单类型落地页映射（/rank/<slug> ↔ 形态名，与 server.js 的 RANK_TYPE_LANDINGS 保持一致） ----------
const RANK_TYPE_SLUG_TO_TYPE = {
  web: 'Web', mini: '小程序', ios: 'iOS', android: 'Android', macos: 'macOS',
  windows: 'Windows', linux: 'Linux', plugin: '浏览器插件', bot: '机器人', api: 'API'
};

// ---------- 作品对比页（/compare?ids=a,b,c，2026-12-17） ----------
// 和发现页的对比弹窗是两套入口：这里是可以直接分享的独立页，2-3 件作品并排摊开对比；
// ids 同步在地址栏（replaceState，不触发 route 重绘），选中的作品按池子里的 id 查。
const cmpgState = { ids: [], pool: null, lastCombo: '' };
function cmpgParseIds() {
  const raw = (new URLSearchParams(location.search).get('ids') || '').trim();
  return raw ? raw.split(',').map(s => s.trim()).filter(Boolean).slice(0, 3) : [];
}
function cmpgSyncUrl() {
  try {
    const u = new URL(location.href);
    if (cmpgState.ids.length) u.searchParams.set('ids', cmpgState.ids.join(','));
    else u.searchParams.delete('ids');
    history.replaceState(history.state, '', u.pathname + (u.search || '') + (u.hash || ''));
  } catch (e) { /* 不支持 URL 的老浏览器就算了 */ }
}
function cmpgValueHtml(w, key) {
  const v = (() => {
    switch (key) {
      case 'type': return typesOf(w).join(' / ') || '—';
      case 'cat': return (Array.isArray(w.categories) && w.categories.length ? w.categories.join(' / ') : (w.category || '—'));
      case 'paid': return w.paid ? (PAID_MODELS[w.paidModel] || w.paidModel || '付费') : '免费';
      case 'lamp': return w.lampPrice > 0 ? w.lampPrice + ' 盏' : '无';
      case 'os': return w.openSource === true ? (w.repo ? '是 · 有仓库' : '是') : (w.openSource === false ? '否' : '未标注');
      case 'scene': return (Array.isArray(w.sceneNames) && w.sceneNames.length) ? w.sceneNames.join(' / ') : '—';
      case 'kw': return (Array.isArray(w.keywords) && w.keywords.length) ? w.keywords.slice(0, 5).join(' / ') : '—';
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
const CMPG_ROWS = [
  ['形态', 'type'], ['分类', 'cat'], ['收费', 'paid'], ['灯火解锁', 'lamp'],
  ['开源', 'os'], ['适用场景', 'scene'], ['关键词', 'kw'],
  ['最近更新', 'updated'], ['浏览', 'views'], ['点赞', 'likes'], ['收藏', 'favs'], ['阶段', 'stage']
];
function cmpgRenderChosen() {
  const box = $('cmpgChosen');
  if (!box) return;
  const pool = cmpgState.pool || [];
  const items = cmpgState.ids.map(id => pool.find(w => w.id === id)).filter(Boolean);
  box.innerHTML = items.map(w => '<span class="cmpg-chip"><img src="' + escapeHtml(imgUrl(w.thumb || w.image, 400)) + '" alt="" loading="lazy" />'
    + '<span class="cmpg-chip-name">' + escapeHtml(w.title) + '</span>'
    + '<button type="button" class="cmpg-chip-x" data-cmpg-rm="' + escapeHtml(w.id) + '" aria-label="移除 ' + escapeHtml(w.title) + '">✕</button></span>').join('')
    + (items.length ? '' : '<span class="cmpg-chosen-empty">还没有选作品，从下面搜一件开始</span>');
}
function cmpgRenderBody() {
  const body = $('cmpgBody');
  if (!body) return;
  const pool = cmpgState.pool || [];
  const list = cmpgState.ids.map(id => pool.find(w => w.id === id)).filter(Boolean);
  // 2026-12-17 对比工具使用账：真正并排凑出 ≥2 件才算一组对比；同一组合只记一次，换组合再记
  if (list.length >= 2) {
    const ids = list.map(w => w.id);
    const ck = ids.slice().sort().join('|');
    if (ck !== cmpgState.lastCombo) { cmpgState.lastCombo = ck; trackCompare('combo', ids); }
  }
  if (!list.length) {
    // 空态：给几件按人气排序的作品当起手，点一下就能加入对比
    const hot = pool.slice().sort((a, b) => ((b.likes || 0) * 5 + (b.favs || 0) * 8 + (b.views || 0) * 0.2) - ((a.likes || 0) * 5 + (a.favs || 0) * 8 + (a.views || 0) * 0.2)).slice(0, 6);
    body.innerHTML = '<div class="cmpg-empty"><p class="cmpg-empty-t">先挑一件想看的作品，再加一两件对照着看</p>'
      + '<p class="cmpg-empty-s">也可以从作品详情页点「对比」直接带上它进来</p>'
      + (hot.length ? '<div class="cmpg-quick"><span class="cmpg-quick-label">大家常比的：</span>'
        + hot.map(w => '<button type="button" class="cmpg-quick-btn" data-cmpg-add="' + escapeHtml(w.id) + '">＋ ' + escapeHtml(w.title) + '</button>').join('') + '</div>' : '')
      + '</div>';
    return;
  }
  const headCols = list.map(w => '<th><a class="cmpg-th-title" href="' + escapeHtml(workPath(w)) + '" data-nav data-cmpg-out="' + escapeHtml(w.id) + '">' + escapeHtml(w.title) + '</a><span class="cmpg-th-author">@' + escapeHtml(w.authorName || anamePlain(w)) + '</span></th>').join('');
  const rows = CMPG_ROWS.map(([label, key]) => '<tr><th>' + label + '</th>' + list.map(w => '<td>' + cmpgValueHtml(w, key) + '</td>').join('') + '</tr>').join('');
  const hint = list.length < 2
    ? '再加 ' + (2 - list.length) + ' 件就能并排对比（最多 3 件）'
    : '已选 ' + list.length + ' / 3 件 · 顶部搜索框可继续加，点上方 ✕ 可移除';
  body.innerHTML = '<p class="cmpg-hint">' + hint + '</p><div class="cmpg-scroll"><table class="cmpg-table"><thead><tr><th class="cmpg-th-label">对比项</th>' + headCols + '</tr></thead><tbody>' + rows + '</tbody></table></div>';
}
function cmpgRenderSugs(q) {
  const box = $('cmpgSugs');
  if (!box) return;
  const kw = String(q || '').trim().toLowerCase();
  if (!kw) { box.hidden = true; box.innerHTML = ''; return; }
  const pool = cmpgState.pool || [];
  const hits = pool.filter(w => !cmpgState.ids.includes(w.id) && (
    String(w.title || '').toLowerCase().includes(kw) ||
    String(w.authorName || w.author || '').toLowerCase().includes(kw) ||
    (Array.isArray(w.keywords) && w.keywords.some(k => String(k).toLowerCase().includes(kw))) ||
    String(w.category || '').toLowerCase().includes(kw) ||
    (Array.isArray(w.categories) && w.categories.some(c => String(c).toLowerCase().includes(kw)))
  )).slice(0, 8);
  if (!hits.length) { box.hidden = false; box.innerHTML = '<div class="cmpg-sug cmpg-sug-none">没找到，换个词试试（比如「记账」「简历」）</div>'; return; }
  box.hidden = false;
  box.innerHTML = hits.map(w => '<button type="button" class="cmpg-sug" data-cmpg-add="' + escapeHtml(w.id) + '">'
    + '<img src="' + escapeHtml(imgUrl(w.thumb || w.image, 400)) + '" alt="" loading="lazy" />'
    + '<span class="cmpg-sug-t">' + escapeHtml(w.title) + '</span>'
    + '<span class="cmpg-sug-a">@' + escapeHtml(w.authorName || anamePlain(w)) + '</span></button>').join('');
}
function cmpgAdd(id) {
  if (!id || cmpgState.ids.includes(id)) return;
  if (cmpgState.ids.length >= 3) { showToast('最多对比 3 件作品', undefined, 'info'); return; }
  cmpgState.ids.push(id);
  cmpgSyncUrl();
  cmpgRenderChosen();
  cmpgRenderBody();
  const inp = $('cmpgSearch'); if (inp) inp.value = '';
  cmpgRenderSugs('');
}
function cmpgRemove(id) {
  cmpgState.ids = cmpgState.ids.filter(x => x !== id);
  cmpgSyncUrl();
  cmpgRenderChosen();
  cmpgRenderBody();
}
async function renderComparePage() {
  const body = $('cmpgBody');
  if (!body) return;
  cmpgState.ids = cmpgParseIds();
  if (!cmpgState.pool && !body.children.length) body.innerHTML = '<div class="cmpg-empty"><p class="cmpg-empty-t">正在准备作品池…</p></div>';
  const pool = await zmFetchPublicPool();
  if (zmPath() !== '/compare') return;
  cmpgState.pool = pool;
  // 深链里可能混着已下架的 id：清掉无效的，地址栏跟着同步
  const valid = new Set(pool.map(w => w.id));
  cmpgState.ids = cmpgState.ids.filter(id => valid.has(id));
  cmpgSyncUrl();
  cmpgRenderChosen();
  cmpgRenderBody();
  trackCompare('page');   // 2026-12-17 对比工具使用账：/compare 页被打开一次（含带 ids 深链）
  const inp = $('cmpgSearch');
  cmpgRenderSugs(inp ? inp.value : '');
}
(function bindCompare() {
  const inp = $('cmpgSearch');
  if (inp) {
    let t = null;
    inp.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => cmpgRenderSugs(inp.value), 120); });
    inp.addEventListener('focus', () => { if (inp.value.trim()) cmpgRenderSugs(inp.value); });
  }
  const bodyEl = $('cmpgBody'), sugs = $('cmpgSugs'), chosen = $('cmpgChosen');
  const onAdd = e => {
    const b = e.target instanceof Element ? e.target.closest('[data-cmpg-add]') : null;
    if (!b) return;
    e.preventDefault();
    cmpgAdd(b.getAttribute('data-cmpg-add'));
  };
  if (bodyEl) bodyEl.addEventListener('click', onAdd);
  // 2026-12-17 对比工具使用账：在对比表里点作品标题去详情算一次「点进作品」
  if (bodyEl) bodyEl.addEventListener('click', e => {
    const a = e.target instanceof Element ? e.target.closest('[data-cmpg-out]') : null;
    if (a) trackCompare('out', [a.getAttribute('data-cmpg-out')]);
  });
  if (sugs) sugs.addEventListener('click', onAdd);
  if (chosen) chosen.addEventListener('click', e => {
    const b = e.target instanceof Element ? e.target.closest('[data-cmpg-rm]') : null;
    if (b) cmpgRemove(b.getAttribute('data-cmpg-rm'));
  });
  // 点空白处收起搜索建议（输入框重新聚焦时再展开）
  document.addEventListener('click', e => {
    if (!sugs || sugs.hidden) return;
    const t = e.target;
    if (t === inp || (t instanceof Element && (t.closest('.cmpg-search-wrap') || t.closest('#cmpgBody')))) return;
    sugs.hidden = true;
  });
})();

// ---------- 上新页（/new，2026-12-17） ----------
// 今日 / 近 7 天 / 近 30 天上架的新作品，按天上分组；只认 createdAt（与首页「最新」口径一致）。
const newpgState = { range: 1, pool: null };
function newpgDayKey(ts) {
  const d = new Date(ts);
  if (isNaN(d.getTime())) return '';
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function newpgDayLabel(key) {
  if (!key) return '更早';
  const today = newpgDayKey(Date.now());
  const yKey = newpgDayKey(Date.now() - 86400000);
  const p = key.split('-');
  const base = Number(p[1]) + ' 月 ' + Number(p[2]) + ' 日';
  if (key === today) return base + ' · 今天';
  if (key === yKey) return base + ' · 昨天';
  const wd = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][new Date(key + 'T12:00:00').getDay()];
  return base + ' · ' + wd;
}
function newpgRender() {
  const box = $('newBody');
  if (!box) return;
  const pool = newpgState.pool || [];
  let list;
  if (newpgState.range === 1) {
    // 「今天」按自然日 0 点起算；近 7 / 30 天按滚动 24 小时窗口
    const d0 = new Date(); d0.setHours(0, 0, 0, 0);
    list = pool.filter(w => new Date(w.createdAt || 0).getTime() >= d0.getTime());
  } else {
    const since = Date.now() - newpgState.range * 86400000;
    list = pool.filter(w => new Date(w.createdAt || 0).getTime() >= since);
  }
  list.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  if (!list.length) {
    const msg = newpgState.range === 1 ? '今天还没有新作品上架，看看近 7 天有什么新的'
      : (newpgState.range === 7 ? '近 7 天还没有新作品上架' : '近 30 天还没有新作品上架');
    box.innerHTML = '<div class="newpg-empty"><p>' + msg + '</p></div>';
    return;
  }
  const groups = [], map = {};
  list.forEach(w => {
    const k = newpgDayKey(w.createdAt);
    if (!map[k]) { map[k] = []; groups.push(k); }
    map[k].push(w);
  });
  box.innerHTML = '<p class="newpg-count">共 <b>' + list.length + '</b> 件新作品</p>'
    + groups.map(k => '<section class="newpg-day"><h2 class="newpg-day-h"><span>' + newpgDayLabel(k) + '</span><i>' + map[k].length + ' 件</i></h2>'
      + '<div class="gallery newpg-grid">' + map[k].map(w => cardHtml(w)).join('') + '</div></section>').join('');
  try { if (typeof bindCards === 'function') bindCards(box); } catch (e) { /* 绑定失败不影响内容展示 */ }
}
async function renderNewPage() {
  const box = $('newBody');
  if (!box) return;
  if (!newpgState.pool && !box.children.length) box.innerHTML = '<div class="newpg-empty"><p>正在读取上新列表…</p></div>';
  const pool = await zmFetchPublicPool();
  if (zmPath() !== '/new') return;
  newpgState.pool = pool;
  newpgRender();
}
(function bindNew() {
  const tabs = $('newTabs');
  if (!tabs) return;
  tabs.addEventListener('click', e => {
    const b = e.target instanceof Element ? e.target.closest('.newpg-tab[data-range]') : null;
    if (!b) return;
    const r = Number(b.getAttribute('data-range')) || 1;
    if (r === newpgState.range) return;
    newpgState.range = r;
    tabs.querySelectorAll('.newpg-tab').forEach(x => {
      const on = x === b;
      x.classList.toggle('active', on);
      x.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    if (newpgState.pool) newpgRender(); else renderNewPage();
  });
})();

// ---------- 年度盘点页（/annual，2026-12-17） ----------
// 年份取当前年（当年创建的作品参与统计），来年自动变成新一年；所有数字都从全量公开作品池现算。
const anpgState = { pool: null };
function anpgFmt(n) {
  n = Number(n) || 0;
  return n >= 10000 ? (Math.round(n / 1000) / 10) + ' 万' : String(n);
}
function anpgScore(w) { return (w.likes || 0) * 5 + (w.favs || 0) * 8 + (w.views || 0) * 0.2; }
function renderAnnualData() {
  const pool = anpgState.pool || [];
  const year = new Date().getFullYear();
  const yTitle = $('anYearTitle');
  if (yTitle) yTitle.textContent = year + ' 年度盘点';
  const list = pool.filter(w => {
    const t = new Date(w.createdAt || 0);
    return !isNaN(t.getTime()) && t.getFullYear() === year;
  });
  const authors = new Set(list.map(w => String(w.authorName || w.author || '').trim()).filter(Boolean));
  const sum = k => list.reduce((s, w) => s + (Number(w[k]) || 0), 0);
  const typeSet = new Set();
  list.forEach(w => typesOf(w).forEach(t => typeSet.add(t)));
  const sub = $('anSub');
  if (sub) sub.innerHTML = '这一年，独立创作者们在这里留下了 <b>' + list.length + '</b> 件作品。';
  const stats = [
    ['收录作品', anpgFmt(list.length) + ' 件'],
    ['参与作者', anpgFmt(authors.size) + ' 位'],
    ['累计浏览', anpgFmt(sum('views'))],
    ['累计获赞', anpgFmt(sum('likes'))],
    ['累计收藏', anpgFmt(sum('favs'))],
    ['覆盖形态', typeSet.size + ' 类']
  ];
  const st = $('anStats');
  if (st) st.innerHTML = stats.map(([k, v]) => '<div class="anpg-stat"><b>' + v + '</b><span>' + k + '</span></div>').join('');

  // 人气 TOP 20（估算分只用于回顾排序）
  const top = list.slice().sort((a, b) => anpgScore(b) - anpgScore(a) || new Date(b.createdAt) - new Date(a.createdAt)).slice(0, 20);
  const topBox = $('anTop');
  if (topBox) topBox.innerHTML = top.length ? top.map((w, i) => {
    const no = i + 1;
    return '<a class="anpg-row' + (no <= 3 ? ' is-top' : '') + '" href="' + escapeHtml(workPath(w)) + '" data-nav>'
      + '<span class="anpg-no">' + no + '</span>'
      + '<img class="anpg-thumb" src="' + escapeHtml(imgUrl(w.thumb || w.image, 400)) + '" alt="" loading="lazy" />'
      + '<span class="anpg-row-main"><b>' + escapeHtml(w.title) + '</b><small>@' + escapeHtml(w.authorName || anamePlain(w)) + ' · ' + escapeHtml(typesOf(w).join(' / ')) + '</small></span>'
      + '<span class="anpg-row-nums"><i>赞 ' + (w.likes || 0) + '</i><i>藏 ' + (w.favs || 0) + '</i><i>览 ' + (w.views || 0) + '</i></span></a>';
  }).join('') : '<div class="anpg-empty">这一年还没有收录作品</div>';

  // 形态分布（一件作品可多形态，各算一次）
  const tCount = {};
  list.forEach(w => typesOf(w).forEach(t => { tCount[t] = (tCount[t] || 0) + 1; }));
  const tRows = Object.keys(tCount).sort((a, b) => tCount[b] - tCount[a]);
  const tMax = tRows.length ? tCount[tRows[0]] : 1;
  const tBox = $('anTypes');
  if (tBox) tBox.innerHTML = tRows.map(t => '<div class="anpg-bar"><span class="anpg-bar-l">' + escapeHtml(t) + '</span><span class="anpg-bar-track"><i style="width:' + Math.max(4, Math.round(tCount[t] / tMax * 100)) + '%"></i></span><span class="anpg-bar-n">' + tCount[t] + '</span></div>').join('') || '<div class="anpg-empty">暂无数据</div>';

  // 月份上新：12 根柱，0 的月份只画一条底线，不画假高度
  const mCount = new Array(12).fill(0);
  list.forEach(w => { const m = new Date(w.createdAt).getMonth(); if (m >= 0 && m < 12) mCount[m]++; });
  const mMax = Math.max(1, ...mCount);
  const mBox = $('anMonths');
  if (mBox) mBox.innerHTML = mCount.map((c, i) => '<div class="anpg-mcol" title="' + (i + 1) + ' 月新增 ' + c + ' 件"><i class="anpg-mbar' + (c ? '' : ' is-zero') + '" style="height:' + (c ? Math.max(8, Math.round(c / mMax * 100)) : 2) + '%"></i><span class="anpg-mnum">' + (c || '') + '</span><span class="anpg-mlc">' + (i + 1) + '月</span></div>').join('');

  // 热门分类 Top 10
  const cCount = {};
  list.forEach(w => {
    const cs = Array.isArray(w.categories) && w.categories.length ? w.categories : (w.category ? [w.category] : []);
    cs.forEach(c => { if (c) cCount[c] = (cCount[c] || 0) + 1; });
  });
  const cRows = Object.keys(cCount).sort((a, b) => cCount[b] - cCount[a]).slice(0, 10);
  const cBox = $('anCats');
  if (cBox) cBox.innerHTML = cRows.map(c => '<span class="anpg-chip">' + escapeHtml(c) + '<i>' + cCount[c] + '</i></span>').join('') || '<div class="anpg-empty">暂无数据</div>';
}
async function renderAnnualPage() {
  const box = $('anStats');
  if (!box) return;
  if (!anpgState.pool && !box.children.length) box.innerHTML = '<div class="anpg-empty">正在翻这一年的作品…</div>';
  const pool = await zmFetchPublicPool();
  if (zmPath() !== '/annual') return;
  anpgState.pool = pool;
  renderAnnualData();
}