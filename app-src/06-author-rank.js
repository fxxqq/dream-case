function fmtStatNum(n) {
  n = Number(n) || 0;
  if (n >= 10000) return (n / 10000).toFixed(1).replace(/\.0$/, '') + '万';
  return String(n);
}
// 勋章胶囊：图标取不到单独 SVG（勋章图集只在勋章页），用层级色点 + 名字表达；
// hover 提示获取条件，点击进勋章页看完整规则。t: L1 金 / L2 紫 / L3 金棕（与勋章页 TIERS 同色）
const AUTHOR_BADGE_TIER_COLOR = { L1: '#f59e0b', L2: '#5b5bd6', L3: '#8a6d1f' };
function authorBadgesHtml(badges) {
  if (!Array.isArray(badges) || !badges.length) return '';
  return badges.map(b =>
    `<button type="button" class="author-badge" data-badge="${escapeHtml(b.key)}"
        title="${escapeHtml(b.name)} · ${b.t === 'L3' ? '站长授予' : '已点亮'}"
        style="--badge-c:${AUTHOR_BADGE_TIER_COLOR[b.t] || '#5b5bd6'}"
        onclick="location.href='/medals'">
      <span class="ab-dot" aria-hidden="true"></span>${escapeHtml(b.name)}
    </button>`
  ).join('');
}
// 数据看板的格子（2026-11-16 重排，2026-12-04 起「点亮人数」撤）：作品 / 粉丝 / 获赞 / 被收藏 / 访客。
// 「评论」换成粉丝数（followers）：评论数在「作品数据」面板里本来就有，看板上重复；粉丝数是
// 唯一「人级」的认可，站长要求靠前，所以紧跟作品排第二。三项作品互动按由轻到重连在一起，
// 访客只是流量、不是认可，挪到最后。11-14 一度收成四格，站长说「这个样式挺好的呀」——
// 六格带图标、带竖分隔线才是他要的信息密度，别再砍。
// 标签写「粉丝」不写「关注」（11-17 站长点名）：页面上的「关注」是动作（关注按钮），
// 统计格说的是人（谁在关注我），写「关注 0」容易被读成「我关注了 0 个人」。
// 结构固定，加载态只把数字换成「–」，高度不变（避免数据回来时整块往上跳）
const AUTHOR_STAT_CELLS = [
  { ico: 'edit', label: '作品', key: 'total' },
  { ico: 'person', label: '粉丝', key: 'followers', tip: '有多少人关注了这位作者；关注后他发新作品会在站内消息里提醒你' },
  { ico: 'heart', label: '获赞', key: 'totalLikes' },
  { ico: 'fav', label: '被收藏', key: 'totalFavs' },
  // 「点亮人数」格 2026-12-04 撤（送灯火下线、灯火退出计分）；六格改五格
  { ico: 'eye', label: '访客', key: 'totalUv', tip: '各作品访客合计：同一人看多件会重复计入' }
];
function authorStatGridHtml(d) {
  return AUTHOR_STAT_CELLS.map(c =>
    `<div class="as-cell"${c.tip ? ` title="${c.tip}"` : ''}>
      <span class="as-ico">${ic(c.ico, 15)}</span>
      <b class="as-val">${fmtStatNum(d[c.key])}</b>
      <span class="as-label">${c.label}</span>
    </div>`
  ).join('');
}
// 加载态：同一批格子、同一个图标，数字位先写「–」（不是假数据，是「还不知道」）
function authorStatSkeletonHtml() {
  return AUTHOR_STAT_CELLS.map(c =>
    `<div class="as-cell is-ph">
      <span class="as-ico">${ic(c.ico, 15)}</span>
      <b class="as-val">–</b>
      <span class="as-label">${c.label}</span>
    </div>`
  ).join('');
}

// 作者页骨架屏（2026-11-14）：作品区不再放「点灯」小块，铺与真卡同构的灰卡——
// 16:10 封面块 + 标题/简介两行灰条，尺寸就是真卡片的尺寸（结构固定，不是猜的），
// 数据回来整块替换，高度基本不跳。灰卡数量照首屏 SSR 里的真卡抄：数一数有多少张，
// 骨架高度就≈真内容高度；数不出（SSR 区块已被清掉的直链中间态）退回 6 张。
function authorGallerySkeletonHtml(count) {
  let n = Number(count) || 0;
  if (!n) n = 6;
  n = Math.max(2, Math.min(12, n));
  // 灰条宽度按卡错开一点，别整版一个模子（纯观感，不影响高度）
  const W = [[68, 90], [58, 82], [74, 86], [62, 78], [70, 92], [56, 84]];
  return Array.from({ length: n }, (_, i) => {
    const [t, d] = W[i % W.length];
    return `<div class="card card-sk" aria-hidden="true">
      <div class="card-img-wrap"><div class="sk-img sk-cover"></div></div>
      <div class="card-body">
        <div class="sk-line" style="width:${t}%"></div>
        <div class="sk-line" style="width:${d}%"></div>
        <div class="sk-foot"><span class="sk-line" style="width:34%"></span><span class="sk-line" style="width:24%"></span></div>
      </div>
    </div>`;
  }).join('');
}

// 首屏 SSR 里渲染好的作者信息：@显示名 + 作品卡张数。骨架期直接借来用——
// /u/<账号id> 直链打开时，昵称不用等接口，账号 id 不会再先闪一下。
// SSR 区块随 homeView 一起藏，这里只是趁它还在 DOM 里时读一次，不影响任何显示。
function ssrAuthorHero() {
  const info = document.querySelector('#homeView #seoContent .author-info');
  if (!info) return null;
  const h1 = info.querySelector('h1');
  const name = h1 ? (h1.textContent || '').replace(/^@/, '').trim() : '';
  return { name, cards: document.querySelectorAll('#homeView #seoContent .gallery > .card').length };
}
// 入驻时间与常写分类的 meta 行：一句话交代「这位是谁」
function authorMetaHtml(d) {
  const bits = [];
  if (d.since) {
    const dt = new Date(d.since);
    bits.push(`<span>${dt.getFullYear()} 年 ${dt.getMonth() + 1} 月入驻</span>`);
  }
  if (Array.isArray(d.cats) && d.cats.length) {
    const cats = d.cats.slice(0, 3).map(c => escapeHtml(c.name)).join(' / ');
    bits.push(`<span>常做 ${cats}</span>`);
  }
  if (d.openCount > 0) bits.push(`<span>${d.openCount} 件开源</span>`);
  return bits.length ? bits.map(s => `<span class="am-item">${s}</span>`).join('') : '';
}
// 外部主页链接（GitHub / 知乎 / 掘金 / V2EX / 微博）：档案行下面一排小胶囊。
// 只渲染服务端发下来的白名单结果（url 一定是 https + 固定域名），所以这里不必再校验；
// rel 里带 nofollow：这不是站内推荐，不该给外站分权重。
function authorLinksHtml(links) {
  return (Array.isArray(links) ? links : []).map(l =>
    `<a class="al-link" href="${escapeHtml(l.url)}" target="_blank" rel="nofollow noopener noreferrer"
       title="在 ${escapeHtml(l.label)} 看 TA">${escapeHtml(l.label)}</a>`
  ).join('');
}

// 主页作品被作者收起来时，访客看到的作品区：这不是「一件作品都没有」，是「作者选择不在这页列」——
// 文案要说清这一点，别让人以为这位作者空手（看板上的数字照实还在，两处对不上更奇怪）。
function authorHiddenNoteHtml(shown) {
  return `<div class="empty au-hidden-note" style="grid-column:1/-1">
    <p><b>@${escapeHtml(shown)}</b> 暂时把作品收起来了，这一页只公开档案。</p>
    <p class="au-hidden-sub">想找 TA 的作品，可以在首页、榜单或搜索里搜作者名。</p>
  </div>`;
}

// 这位访客自己把作者的作品全屏蔽了：别写成「还没有作品」，给一个当场取消的入口。
// 屏蔽可能来自作品级「不看」，也可能来自拉黑作者；取消按钮由接口一并清掉两种。
function authorBlockedNoteHtml(shown) {
  return `<div class="empty au-blocked-note" style="grid-column:1/-1">
    <p>你已屏蔽 <b>@${escapeHtml(shown)}</b> 的全部作品，<button type="button" class="link-btn" id="auUnblockAll">点此取消</button></p>
  </div>`;
}

async function unblockAuthorAll(name, btn) {
  if (btn) btn.disabled = true;
  try {
    const r = await fetch('/api/authors/' + encodeURIComponent(name) + '/unblock', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}'
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || '取消失败');
    state.blocked = Array.isArray(d.blocked) ? d.blocked : state.blocked;
    state.blockedUsers = Array.isArray(d.blockedUsers) ? d.blockedUsers : state.blockedUsers;
    if (state.user) {
      state.user.blocked = state.blocked;
      state.user.blockedUsers = state.blockedUsers;
    }
    renderAuthBox();
    showToast('已取消屏蔽，作品回来了', undefined, 'ok');
    loadAuthor(name);   // 重拉一整页：作品和「作品 / 访客」等统计一起恢复
  } catch (e) {
    if (btn) btn.disabled = false;
    showToast(e.message || '取消失败，稍后再试', undefined, 'err');
  }
}

// 本人主页的「已隐藏」提示条：开关收在「编辑主页」的弹层里，怕点完就忘——这里常驻一条，附一个当场恢复的按钮
function paintAuthorHideStrip() {
  const box = $('authorHideStrip');
  if (!box) return;
  if (authorTabState.tab !== 'works' || !state.user || state.user.hideWorks !== true) {
    box.style.display = 'none';
    return;
  }
  box.innerHTML = `
    <div class="afs-head">
      <span class="afs-ico" aria-hidden="true">${ic('eye', 16)}</span>
      <div class="afs-txt">
        <b>作品已对访客隐藏</b>
        <span>别人打开你的主页只看得到上面的档案和数字，看不到作品卡片。作品本身还在首页、榜单、搜索里；你自己登录着看这一页照旧是全的。</span>
      </div>
      <button type="button" class="afs-btn" id="ahsShow">恢复公开</button>
    </div>`;
  box.style.display = '';
  const btn = $('ahsShow');
  if (btn) btn.onclick = () => setHideWorks(false, btn);
}

// 开关本体：先按结果重画（点了就有反应），请求失败再退回原状态，别让眼前的开关和账号里存的说不一致
async function setHideWorks(on, btn) {
  if (!state.user) { openAuth('login'); return; }
  const prev = state.user.hideWorks === true;
  if (prev === on) return;
  if (btn) btn.disabled = true;
  state.user.hideWorks = on;
  paintAuthorHideStrip();
  try {
    const r = await fetch('/api/me/hide-works', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ on })
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || '保存失败');
    state.user.hideWorks = d.hideWorks === true;
    paintAuthorHideStrip();
    showToast(on ? '已隐藏：别人打开你的主页只看得到档案' : '已恢复：访客又能看到你的作品了', 2600, 'ok');
  } catch (e) {
    state.user.hideWorks = prev;
    paintAuthorHideStrip();
    showToast(e.message || '没能保存，稍后再试', 2400, 'err');
  } finally {
    if (btn) btn.disabled = false;
  }
}

// ---------- 作者主页（本人视角）：tab + 功能入口（2026-11-14；2026-12-03 加日志 tab） ----------
// 参考了站长给的排版：统计 + 「编辑主页」→ 一行四个功能图标 → tab。
// 12-03 起日志是公开的独立 tab：访客看「作品 / 日志」，本人看「作品 / 收藏 / 喜欢 / 日志」。
// 收藏、点赞、灯火、推荐记录仍是私事，访客不露入口也不露内容。
// 2026-12-02：收藏 tab 拆成「作品网格 + 帖子行卡」两块，帖子单独缓存一份，切走再回来不重拉
const authorTabState = { tab: 'works', works: [], favs: null, favPosts: null, posts: null, ref: '', likes: null, myTags: null, req: 0, loading: false, owner: false, visitorWorksHtml: null, visitorBlockedAll: false, visitorName: '', listHasMore: { favs: false, likes: false }, listPage: { favs: 1, likes: 1 } };
// 「点亮」是灯火时代的词（12-04 灯火退出计分），点赞就说点赞，别再混一个第三种说法
const AU_TAB_LOAD = { favs: '正在加载收藏…', likes: '正在加载点赞…' };
const AU_LIST_PAGE = 24;   // 2026-12-23：收藏/点赞服务端分页，每页 24 件

// 功能入口（编辑主页 / 四个图标）只有本人有；tab 两方都显示，只是私人的那几个对访客隐藏。
// ---------- 嵌入我的网站（2026-12-08，仅本人，「我的名片」tab 里）----------
// 把作者名片贴到自己产品主页 / GitHub README：SVG 由服务端 /card/:name.svg 直出，
// 外面套一层 <a href="主页?ref=uid">，别人点了走 captureRef → /api/ref/visit → +1 灯火；
// 他注册 +100、累计满 5 人再 +2000、此后每满 5 人 +3000（不封顶）、上架首件作品再 +1000（server.js 原口径）。
// 三种格式同源同图，切格式只换外壳，预览始终指向那张 SVG（所见即所得）。
// 12-08 站长拍板：名片卡不再常驻标签下方，收进末尾「我的名片」tab，显隐统一由 renderAuthorTab 管。
function embedCardUrls(data) {
  const u = data || {};
  const key = u.slug || u.uid || u.name || '';
  const img = location.origin + '/card/' + encodeURIComponent(key) + '.svg';
  const ref = u.uid || '';
  // 2026-12-12：名片上的主页链接改成路径式 /r/<uid>/u/<名>，贴到别人网站上不像带追踪参数的外链
  const home = location.origin + (ref ? '/r/' + encodeURIComponent(ref) : '') + '/u/' + encodeURIComponent(key);
  return { img, home, name: u.displayName || u.name || '' };
}
function embedCodeOf(fmt, u) {
  const alt = u.name ? '@' + u.name + ' · 造梦橱窗' : '造梦橱窗创作者';
  if (fmt === 'md') return '[![' + alt + '](' + u.img + ')](' + u.home + ')';
  if (fmt === 'svg') return u.img;
  return '<a href="' + u.home + '" target="_blank" rel="noopener noreferrer">' +
    '<img src="' + u.img + '" alt="' + escapeHtml(alt) + '" width="460" style="max-width:100%;height:auto"></a>';
}
function paintAuthorEmbed(data, isMe) {
  const box = $('authorEmbedCard');
  if (!box) return;
  if (!isMe) { box.style.display = 'none'; return; }
  const u = embedCardUrls(data);
  const prev = $('authorEmbedPreview'), code = $('authorEmbedCode');
  prev.innerHTML = '<img src="' + u.img + '" alt="名片预览" loading="lazy">';
  let fmt = 'html';
  const draw = () => {
    code.value = embedCodeOf(fmt, u);
    box.querySelectorAll('.ec-tab').forEach(b => b.classList.toggle('is-on', b.dataset.efmt === fmt));
  };
  box.querySelectorAll('.ec-tab').forEach(b => {
    b.onclick = () => { fmt = b.dataset.efmt; draw(); };
  });
  const cp = $('authorEmbedCopy');
  if (cp) cp.onclick = () => {
    const done = () => { cp.textContent = '已复制'; setTimeout(() => { cp.textContent = '复制代码'; }, 1600); };
    code.value = embedCodeOf(fmt, u);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(code.value).then(done, () => { code.select(); document.execCommand('copy'); done(); });
    } else { code.select(); document.execCommand('copy'); done(); }
  };
  draw();
  // 12-08：名片收进「我的名片」tab，填好内容但不在这里放出来，显隐只认当前 tab
  box.style.display = authorTabState.tab === 'embed' ? '' : 'none';
}

function bindAuthorOwnerTools(isMe) {
  const editBtn = $('authorEditBtn'), acts = $('authorActs'), tabs = $('authorTabs');
  if (!editBtn || !acts || !tabs) return;
  authorTabState.owner = !!isMe;
  editBtn.style.display = isMe ? '' : 'none';
  acts.style.display = isMe ? '' : 'none';
  tabs.style.display = '';
  tabs.querySelectorAll('[data-owner-only]').forEach(b => { b.style.display = isMe ? '' : 'none'; });
  editBtn.onclick = isMe ? openAuthorEditSheet : null;
  acts.querySelectorAll('[data-auact]').forEach(btn => {
    btn.onclick = () => {
      const k = btn.dataset.auact;
      if (k === 'promo') goMyPromotions();
      else if (k === 'wallet') openStats('points');
      // 我的关注（2026-11-18）：不在这里重造列表，直接落 /following「我关注的创作者」页
      else if (k === 'follow') navigate('/following');
      // 最近查看（2026-12-12）：直接复用「我的」页那颗瓷砖的弹窗，不重造列表。
      // 记录只在本机 localStorage（readRecentWorks），所以入口文案统一说「这台设备」。
      else if (k === 'recent') openRecentModal();
      else if (k === 'mini') { const m = $('miniModal'); if (m) showModal(m); }
      else openAuthorMoreSheet();
    };
  });
  tabs.querySelectorAll('[data-autab]').forEach(btn => {
    btn.onclick = () => { if (authorTabState.tab !== btn.dataset.autab) setAuthorTab(btn.dataset.autab); };
  });
}

function setAuthorTab(tab) {
  // 骨架期锁住：作品流还没回来，切到收藏/喜欢只会看到空列表，等数据到位再放行
  if (authorTabState.loading) return;
  if ((tab === 'embed' || tab === 'tags') && !authorTabState.owner) return;  // 名片 / 我的标签是本人私事，访客从脚本调也不放行
  authorTabState.tab = tab;
  const bar = $('authorTabs');
  if (bar) bar.querySelectorAll('[data-autab]').forEach(b => b.classList.toggle('is-on', b.dataset.autab === tab));
  renderAuthorTab(tab);
}

// ---------- 「找找」补全提示条（本人主页作品 tab 顶部，2026-11-14） ----------
// 找找（/api/find）拿访客的一句话去撞作品：标题 / 关键词 / 一句话定位 / 作品介绍。
// 介绍和定位发布时全是选填，缺了就只剩标题能撞——这里不拦发布、不打分，
// 只把「哪件差什么」摆出来，点「补全」直达编辑器并聚焦缺的那一栏，保存后就地重算。
function findGapsOf(w) {
  const gaps = [];
  if (!String(w.intro || '').trim()) gaps.push({ key: 'intro', label: '作品介绍' });
  if (!String(w.positioning || '').trim()) gaps.push({ key: 'positioning', label: '一句话定位' });
  return gaps;
}
function paintAuthorFindStrip() {
  const box = $('authorFindStrip');
  if (!box) return;
  if (authorTabState.tab !== 'works' || !state.user) { box.style.display = 'none'; return; }
  const rows = authorTabState.works.map(w => ({ w, gaps: findGapsOf(w) })).filter(x => x.gaps.length);
  if (!rows.length) { box.style.display = 'none'; return; }
  const open = box.dataset.open === '1';
  box.innerHTML = `
    <div class="afs-head" title="点这里，用「找找」按访客的问法翻翻你的作品">
      <span class="afs-ico" aria-hidden="true">${ic('search', 16)}</span>
      <div class="afs-txt">
        <b>让「找找」一句话就能翻出你的作品</b>
        <span>${rows.length} 件作品还差介绍信息——找找靠作品介绍和一句话定位对问题，补全后访客随口一问就能找到它</span>
      </div>
      <button type="button" class="afs-btn" id="afsToggle">${open ? '收起' : '去补全'}</button>
    </div>
    ${open ? `<div class="afs-rows">${rows.map(({ w, gaps }) => `
      <div class="afs-row">
        <span class="afs-work" title="${escapeHtml(w.title)}">${escapeHtml(w.title)}</span>
        <span class="afs-chips">${gaps.map(g => `<i class="afs-chip">缺${g.label}</i>`).join('')}</span>
        <button type="button" class="afs-btn is-mini" data-afs-go="${w.id}" data-afs-focus="${gaps[0].key}">补全</button>
      </div>`).join('')}</div>` : ''}`;
  box.style.display = '';
  // 点提示条头部（图标 + 标题）直接弹出找找聊天框：这条条讲的就是找找，
  // 顺着点一下就能用访客视角试翻，不用先去补全。「去补全 / 收起」按钮照旧走自己的逻辑
  const head = box.querySelector('.afs-head');
  if (head) head.onclick = (e) => {
    if (e.target.closest('.afs-btn')) return;
    if (typeof openFindBot === 'function') openFindBot('');
  };
  const tg = $('afsToggle');
  if (tg) tg.onclick = () => { box.dataset.open = open ? '0' : '1'; paintAuthorFindStrip(); };
  box.querySelectorAll('[data-afs-go]').forEach(btn => {
    btn.onclick = async () => {
      const id = btn.dataset.afsGo;
      if (!id || btn.disabled) return;
      btn.disabled = true;
      try {
        // 和卡片「编辑」同一条链路：拉完整数据再进编辑器，focus 告诉它光标落在哪一栏
        const r = await fetch(`/api/works/${encodeURIComponent(id)}`, { cache: 'no-store' });
        const full = await r.json().catch(() => ({}));
        if (!r.ok || full.error) { showToast(full.error || '作品加载失败，请重试', undefined, 'err'); return; }
        if (editWorkFn) editWorkFn(full, { focus: btn.dataset.afsFocus || 'intro' });
        else showToast('编辑器还没准备好，刷新页面再试', undefined, 'err');
      } catch { showToast('网络异常，请稍后再试', undefined, 'err'); }
      finally { btn.disabled = false; }
    };
  });
}

// ---------- 小程序直达链接补全提示条（2026-12-14） ----------
// 站点小程序支持作者填 miniLink 一步直达自己的小程序；存量小程序作品只有码、没这个链接，
// 别人在小程序里只能长按识别。这条只在本人作品 tab 出现，把待补作品列出来，
// 「补全」走和找找条同一条链路，只是 focus 指向小程序链接栏。
// 为什么只看「小程序形态 + 没 miniLink + 没被灯火锁」：其他形态用不上；
// 灯火未解锁时 publicWork 把 miniLink 抹成空串，会被误判成「没填」，用 lampLocked 排掉。
function paintAuthorMiniLinkStrip() {
  const box = $('authorMiniLinkStrip');
  if (!box) return;
  // 只给本人看：访客没有编辑入口，补不了；切到收藏 / 喜欢 / 日志 / 名片自动收起
  if (authorTabState.tab !== 'works' || !state.user || !authorTabState.owner) {
    box.style.display = 'none'; return;
  }
  const rows = authorTabState.works.filter(w =>
    w && w.owned && !w.lampLocked && typesOf(w).indexOf('小程序') !== -1 &&
    !String(w.miniLink || '').trim());
  if (!rows.length) { box.style.display = 'none'; return; }
  const open = box.dataset.open === '1';
  box.innerHTML = `
    <div class="afs-head">
      <span class="afs-ico" aria-hidden="true">${ic('mini', 16)}</span>
      <div class="afs-txt">
        <b>给你的小程序补一个「一点就开」的链接</b>
        <span>${rows.length} 件小程序作品还没填直达链接——填上后，别人在造梦橱窗点一下就能直接进你的小程序，不用长按识别小程序码。用微信打开你自己的小程序 → 右上角「⋯」→「复制链接」，把 <b>#小程序://</b> 开头那条贴进作品编辑的「小程序链接」即可。要先完成<b>微信认证</b>才有这个菜单，跟手机系统无关（认证后安卓、苹果都能复制；没认证两端都拿不到），拿不到就先留着小程序码扫码。</span>
      </div>
      <button type="button" class="afs-btn" id="amlToggle">${open ? '收起' : '去补全'}</button>
    </div>
    ${open ? `<div class="afs-rows">${rows.map(w => `
      <div class="afs-row">
        <span class="afs-work" title="${escapeHtml(w.title)}">${escapeHtml(w.title)}</span>
        <button type="button" class="afs-btn is-mini" data-aml-go="${w.id}">补全</button>
      </div>`).join('')}</div>` : ''}`;
  box.style.display = '';
  const tg = $('amlToggle');
  if (tg) tg.onclick = () => { box.dataset.open = open ? '0' : '1'; paintAuthorMiniLinkStrip(); };
  box.querySelectorAll('[data-aml-go]').forEach(btn => {
    btn.onclick = async () => {
      const id = btn.dataset.amlGo;
      if (!id || btn.disabled) return;
      btn.disabled = true;
      try {
        // 和找找补全条同一条链路：拉完整数据再进编辑器，focus='miniLink' 把光标送到链接栏
        const r = await fetch(`/api/works/${encodeURIComponent(id)}`, { cache: 'no-store' });
        const full = await r.json().catch(() => ({}));
        if (!r.ok || full.error) { showToast(full.error || '作品加载失败，请重试', undefined, 'err'); return; }
        if (editWorkFn) editWorkFn(full, { focus: 'miniLink' });
        else showToast('编辑器还没准备好，刷新页面再试', undefined, 'err');
      } catch { showToast('网络异常，请稍后再试', undefined, 'err'); }
      finally { btn.disabled = false; }
    };
  });
}

// 作品 / 收藏 / 喜欢共用 #authorGallery；日志单独用 #authorLogsView（含上下两个广告位）；
// 名片单独用 #authorEmbedCard（12-08 收进「我的名片」tab，不抢作品流）。
// 切 tab 只换内容，不换页面、不改地址（分享链接永远指向作品 tab）。
async function renderAuthorTab(tab) {
  const box = $('authorGallery');
  if (!box) return;
  const token = ++authorTabState.req;   // 连点：只认最后一次的结果
  const isLogs = tab === 'logs';
  const isEmbed = tab === 'embed';
  const isPosts = tab === 'posts';
  const isTags = tab === 'tags';
  const logView = $('authorLogsView');
  if (logView) logView.style.display = isLogs ? '' : 'none';
  const embedBox = $('authorEmbedCard');
  if (embedBox) embedBox.style.display = isEmbed ? '' : 'none';
  // 发布的帖子独占一块（2026-12-09）：换到这个 tab 时作品网格收起，只留行卡列表，
  // 免得作品和帖子两堆内容叠在一起；本人和访客看到的都是这一份公开列表。
  const postsWrap = $('authorPostsWrap');
  if (postsWrap) postsWrap.style.display = isPosts ? '' : 'none';
  // 我的标签（2026-12-09，仅本人）：独立面板，和作品网格互斥显隐
  const tagsView = $('authorTagsView');
  if (tagsView) tagsView.style.display = isTags ? '' : 'none';
  box.style.display = (isLogs || isEmbed || isPosts || isTags) ? 'none' : '';
  paintAuthorFindStrip();   // 补全条只在作品 tab 出现，切到收藏 / 喜欢 / 日志 / 名片自动收起
  paintAuthorMiniLinkStrip(); // 小程序链接补全条同理：只在本人作品 tab 出现
  paintAuthorHideStrip();   // 「作品已隐藏」条同理：只在作品 tab 挂着
  // 帖子区块只在本人主页的「收藏」tab 露出，切到作品 / 喜欢立刻收起（2026-12-02）
  const favPostsWrap = $('authorFavPostsWrap');
  if (favPostsWrap) favPostsWrap.style.display = tab === 'favs' ? '' : 'none';
  if (isEmbed) return;   // 名片内容 paintAuthorEmbed 已经填好，切 tab 只管显隐，不重拉数据
  if (isLogs) { paintAuthorLogs(); return; }   // 日志随 /api/authors 一起拉好了，不用再发请求
  if (isPosts) { loadAuthorPosts(token); return; }   // 发布的帖子走单独接口，访客也能看
  if (isTags) { loadAuthorTags(token); return; }     // 我的标签：只认本人，走 /api/me/tag-follows
  box.classList.remove('list-mode', 'noimg-mode');   // 作者页永远是卡片网格，行式/无图类不跟过来
  if (tab === 'favs') loadAuthorFavPosts(token);
  if (tab === 'works') {
    // 访客主页的作品格子里可能挂着「只公开档案 / 把你拉黑了」的说明和「解除屏蔽」按钮，
    // 从日志 tab 切回来照原样还原，不能拿普通空态把它覆盖掉
    if (!authorTabState.owner && authorTabState.visitorWorksHtml) {
      box.innerHTML = authorTabState.visitorWorksHtml;
      bindCards(box);
      if (authorTabState.visitorBlockedAll) {
        const ub = $('auUnblockAll');
        if (ub) ub.onclick = () => unblockAuthorAll(authorTabState.visitorName, ub);
      }
      return;
    }
    // ownerTools：作者本人主页的作品 tab 才挂操作行（编辑/上下架/推荐/小程序详情页）；
    // 卡片里的 w.owned 再兜一层，别人主页的卡片就算走到这里也不会出按钮
    box.innerHTML = authorTabState.works.map(w => cardHtml(w, { ownerTools: true })).join('') ||
      '<div class="empty" style="grid-column:1/-1"><p>这位作者还没有作品</p></div>';
    bindCards(box);
    return;
  }
  const key = tab === 'favs' ? 'favs' : 'likes';
  if (authorTabState[key]) { paintAuthorList(authorTabState[key], tab, authorTabState.listHasMore[key]); return; }
  box.innerHTML = dmLoadHtml(AU_TAB_LOAD[tab] || '正在加载…');
  try {
    authorTabState.listPage[key] = 1;
    const r = await fetchAuthorList(tab, 1);
    if (token !== authorTabState.req) return;
    authorTabState[key] = r.items;
    authorTabState.listHasMore[key] = r.hasMore;
    paintAuthorList(r.items, tab, r.hasMore);
  } catch {
    if (token !== authorTabState.req) return;
    zmListMoreBtn(box, 'auListMore', '加载更多', null, false);
    box.innerHTML = `<div class="empty" style="grid-column:1/-1"><p>${tab === 'favs' ? '收藏' : '点赞'}列表加载失败，稍后再试</p></div>`;
  }
}

// 收藏 / 点赞列表：走 /api/works 服务端分页（与 /favs、/likes 两个独立页同一套接口）。
// 2026-12-23：原 pageSize=all 全量拉取已去掉；order=fav 让收藏按 user.favs 顺序分页。
async function fetchAuthorList(tab, page) {
  const p = Math.max(1, parseInt(page) || 1);
  const qs = tab === 'favs'
    ? 'fav=1&order=fav&sort=latest'
    : 'liked=1&sort=latest';
  const d = await (await fetch('/api/works?' + qs + '&page=' + p + '&pageSize=' + AU_LIST_PAGE, { cache: 'no-store' })).json();
  const items = Array.isArray(d.items) ? d.items : [];
  return { items, hasMore: !!d.hasMore, total: Number(d.total) || items.length };
}

function paintAuthorList(items, tab, hasMore) {
  const box = $('authorGallery');
  if (!box) return;
  const key = tab === 'favs' ? 'favs' : 'likes';
  const more = !!hasMore;
  if (!items.length) {
    zmListMoreBtn(box, 'auListMore', '加载更多', null, false);
    box.innerHTML = tab === 'favs'
      ? `<div class="empty" style="grid-column:1/-1"><p>还没有收藏的作品——遇到喜欢的点卡片右上角 ★，收藏跟着账号走，换设备也在</p>
          <p class="au-empty-act"><button type="button" class="btn-primary" id="auEmptyGo">去逛逛</button></p></div>`
      : `<div class="empty" style="grid-column:1/-1"><p>还没有点过赞的作品——在作品页点一下 ♡，喜欢过的都会攒在这里</p>
          <p class="au-empty-act"><button type="button" class="btn-primary" id="auEmptyGo">去逛逛</button></p></div>`;
    const go = $('auEmptyGo');
    if (go) go.onclick = () => navigate('/');
    return;
  }
  // 喜欢 tab：角上的收藏星换成点赞心形按钮（这里是唯一的赞入口，取消点赞后就地移出列表）
  box.innerHTML = items.map(w => cardHtml(w, tab === 'likes' ? { likeBtn: true } : {})).join('');
  bindCards(box);
  zmListMoreBtn(box, 'auListMore', '加载更多', async () => {
    if (authorTabState.listBusy || !authorTabState.listHasMore[key]) return;
    authorTabState.listBusy = true;
    const next = authorTabState.listPage[key] + 1;
    try {
      const r = await fetchAuthorList(tab, next);
      const seen = new Set((authorTabState[key] || []).map(w => w.id));
      const fresh = r.items.filter(w => !seen.has(w.id));
      authorTabState[key] = (authorTabState[key] || []).concat(fresh);
      authorTabState.listPage[key] = next;
      authorTabState.listHasMore[key] = r.hasMore;
      if (authorTabState.tab === tab) paintAuthorList(authorTabState[key], tab, r.hasMore);
    } catch { showToast('加载失败，稍后再试', undefined, 'err'); }
    finally { authorTabState.listBusy = false; }
  }, more);
}

// 个人主页「收藏」tab 的帖子半栏（2026-12-02）：作品网格照旧由 paintAuthorList 画，
// 帖子接在下面用 /favs 同款行卡（favPostCard），两处收藏同屏可见——站长截图反馈的
// 「帖子收藏后找不到入口」根因就是过去只有作品那半栏。接口 /api/me/fav-posts 只认本人，
// 访客主页根本看不到 tab，这里不用再做权限判断。
async function loadAuthorFavPosts(token) {
  const list = $('authorFavPostsList');
  if (!list) return;
  if (authorTabState.favPosts) { paintAuthorFavPosts(authorTabState.favPosts); return; }
  list.innerHTML = '<div class="fav-post-loading">正在翻你的收藏…</div>';
  try {
    const d = await (await fetch('/api/me/fav-posts', { cache: 'no-store' })).json();
    if (token !== authorTabState.req) return;   // 连点 tab / 换人：只认最后一次
    const items = Array.isArray(d.items) ? d.items : [];
    authorTabState.favPosts = items;
    paintAuthorFavPosts(items);
  } catch {
    if (token !== authorTabState.req) return;
    list.innerHTML = '<div class="fav-post-loading">帖子收藏加载失败，稍后再试</div>';
  }
}
function paintAuthorFavPosts(items) {
  const list = $('authorFavPostsList');
  if (!list) return;
  list.innerHTML = items.length ? items.map(favPostCard).join('')
    : '<div class="fav-post-loading">还没有收藏的帖子——在造梦酒馆里遇到想留档的闲聊或想法，点一下「收藏」就会出现在这里</div>';
  const cnt = $('authorFavPostsCount');
  if (cnt) cnt.textContent = items.length ? `${items.length} 条` : '';
  bindFavPostsList();
}

// 个人主页「帖子」tab（2026-12-09）：作者公开发过的闲聊 / 想法，本人和访客都能看。
// 接口只回公开内容，按创建时间倒序；行卡复用收藏帖子那套（favMode 关掉，让它反映真实收藏态）。
async function loadAuthorPosts(token) {
  const list = $('authorPostsList');
  if (!list) return;
  if (authorTabState.posts) { paintAuthorPosts(authorTabState.posts); return; }
  list.innerHTML = '<div class="fav-post-loading">正在翻这位作者发过的帖子…</div>';
  const cnt = $('authorPostsCount');
  if (cnt) cnt.textContent = '';
  try {
    const ref = encodeURIComponent(authorTabState.ref || '');
    const d = await (await fetch('/api/authors/' + ref + '/posts', { cache: 'no-store' })).json();
    if (token !== authorTabState.req) return;   // 连点 tab / 换人：只认最后一次
    const items = Array.isArray(d.items) ? d.items : [];
    authorTabState.posts = items;
    paintAuthorPosts(items);
  } catch {
    if (token !== authorTabState.req) return;
    list.innerHTML = '<div class="fav-post-loading">帖子加载失败，稍后再试</div>';
  }
}
function paintAuthorPosts(items) {
  const list = $('authorPostsList');
  if (!list) return;
  list.innerHTML = items.length ? items.map(it => favPostCard(it, { favMode: false })).join('')
    : '<div class="fav-post-loading">这位作者还没有在造梦酒馆发过帖子</div>';
  const cnt = $('authorPostsCount');
  if (cnt) cnt.textContent = items.length ? `${items.length} 条` : '';
  bindFavPostsList();
}

// ---------- 个人主页「我的标签」tab（2026-12-09，仅本人） ----------
// 关注一个标签 = 关注一个题材：标签下上架新作品时提醒关注者（服务端 tagStore 边表）。
// 这里只做「增 / 删 / 静音」三件事，全部复用现成接口，不新增数据结构：
//   GET   /api/me/tag-follows          我关注的（含 muted / allMuted）
//   GET   /api/tags                    全站标签池（给输入联想用）
//   POST  /api/tags/:key/follow        关注（服务端校验标签存在）
//   DELETE/api/tags/:key/follow        取关
//   POST  /api/me/tags/prefs           静音（{tag,muted} 或 {allMuted}）
let atvPool = null;          // 全站标签池缓存：输入联想用，切 tab 不重复拉
let atvPoolLoading = null;   // 并发去重：多处同时要池子只发一次请求

async function ensureAtvPool() {
  if (atvPool) return atvPool;
  if (atvPoolLoading) return atvPoolLoading;
  atvPoolLoading = (async () => {
    try {
      const d = await (await fetch('/api/tags', { cache: 'no-store' })).json();
      atvPool = Array.isArray(d.items) ? d.items : [];
    } catch { atvPool = []; }
    atvPoolLoading = null;
    return atvPool;
  })();
  return atvPoolLoading;
}

async function loadAuthorTags(token) {
  const list = $('atvList');
  if (!list) return;
  const addBtn = $('atvAddBtn'), input = $('atvInput');
  // 事件只绑一次：切来切去别重复挂监听，否则一次点击会触发多次关注
  if (addBtn && !addBtn.dataset.bound) {
    addBtn.dataset.bound = '1';
    addBtn.onclick = atvAddFromInput;
  }
  if (input && !input.dataset.bound) {
    input.dataset.bound = '1';
    input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); atvAddFromInput(); } });
    input.addEventListener('input', atvRenderSuggest);
  }
  if (authorTabState.myTags) { paintAuthorTags(); ensureAtvPool(); return; }   // 本次切 tab 前拉过：直接用，不闪
  list.innerHTML = '<div class="atv-loading">正在加载你关注的标签…</div>';
  try {
    const d = await (await fetch('/api/me/tag-follows', { cache: 'no-store' })).json();
    if (token !== authorTabState.req) return;   // 连点 tab / 换人：只认最后一次
    authorTabState.myTags = { items: Array.isArray(d.items) ? d.items : [], allMuted: !!d.allMuted };
    paintAuthorTags();
  } catch {
    if (token !== authorTabState.req) return;
    list.innerHTML = '<div class="atv-loading">标签列表加载失败，稍后再试</div>';
  }
  ensureAtvPool();   // 后台悄悄备好联想池，不阻塞首屏
}

function atvRowHtml(t, allMuted) {
  const nm = tagEsc(t.name || t.key);
  const off = allMuted || !!t.muted;
  return `<div class="atv-row${off ? ' is-muted' : ''}" data-key="${tagEsc(t.key)}">
    <a class="atv-row-name" href="${tagHref(t.key)}" data-nav>${nm}</a>
    <span class="atv-row-count">${Number(t.count) || 0} 件</span>
    <button type="button" class="atv-mute${off ? ' is-off' : ''}" data-atv-mute="${tagEsc(t.key)}" title="${off ? '点开恢复这个标签的上新提醒' : '点一下关掉这个标签的上新提醒'}">${off ? '提醒已关' : '提醒中'}</button>
    <button type="button" class="atv-del" data-atv-del="${tagEsc(t.key)}" title="取消关注这个标签">取消关注</button>
  </div>`;
}

function paintAuthorTags() {
  const list = $('atvList');
  if (!list) return;
  const st = authorTabState.myTags || { items: [], allMuted: false };
  const items = st.items || [];
  const allMuted = !!st.allMuted;
  if (!items.length) {
    list.innerHTML = '<div class="atv-empty">还没有关注任何标签。在上面的输入框里输入一个标签名，或在<a href="/tags" data-nav>标签广场</a>里逛逛，点「关注」就会出现在这里。</div>';
    return;
  }
  let html = '';
  if (allMuted) {
    html += '<div class="atv-banner">你已在设置里关闭了全部标签提醒，下面单个开关暂不生效。<button type="button" class="atv-banner-btn" id="atvOpenAll">恢复全部提醒</button></div>';
  }
  html += '<div class="atv-rows">' + items.map(t => atvRowHtml(t, allMuted)).join('') + '</div>';
  list.innerHTML = html;
  if (allMuted) {
    const ob = $('atvOpenAll');
    if (ob) ob.onclick = async () => {
      const ok = await postTagPrefs({ allMuted: false });
      if (ok) { await reloadAuthorTags(); showToast('已恢复全部标签提醒'); }
    };
  }
  list.querySelectorAll('[data-atv-mute]').forEach(b => { b.onclick = () => atvToggleMute(b.dataset.atvMute, b); });
  list.querySelectorAll('[data-atv-del]').forEach(b => { b.onclick = () => atvRemove(b.dataset.atvDel, b); });
}

async function reloadAuthorTags() {
  try {
    const d = await (await fetch('/api/me/tag-follows', { cache: 'no-store' })).json();
    authorTabState.myTags = { items: Array.isArray(d.items) ? d.items : [], allMuted: !!d.allMuted };
    paintAuthorTags();
  } catch { showToast('刷新标签列表失败，稍后再试', undefined, 'err'); }
}

function atvRenderSuggest() {
  const input = $('atvInput'), tip = $('atvTip');
  if (!input || !tip) return;
  const q = String(input.value || '').trim().toLowerCase();
  if (!q) { tip.innerHTML = ''; tip.classList.remove('is-suggest'); return; }
  const pool = atvPool || [];
  const mine = authorTabState.myTags && Array.isArray(authorTabState.myTags.items)
    ? new Set(authorTabState.myTags.items.map(t => t.key)) : new Set();
  const hits = pool.filter(t => t.name && String(t.name).toLowerCase().indexOf(q) >= 0 && !mine.has(t.key)).slice(0, 8);
  if (!hits.length) {
    tip.classList.remove('is-suggest');
    tip.innerHTML = pool.length ? '没有匹配的标签，去<a href="/tags" data-nav>标签广场</a>看看' : '';
    return;
  }
  tip.classList.add('is-suggest');
  tip.innerHTML = '<span class="atv-sug-label">你要找的是不是：</span>' +
    hits.map(t => `<button type="button" class="atv-sug" data-atv-sug="${tagEsc(t.key)}">${tagEsc(t.name)}<i>${Number(t.count) || 0}</i></button>`).join('');
  tip.querySelectorAll('[data-atv-sug]').forEach(b => {
    b.onclick = () => { input.value = b.dataset.atvSug; atvAddTag(b.dataset.atvSug); };
  });
}

async function atvAddFromInput() {
  const input = $('atvInput');
  if (!input) return;
  const raw = String(input.value || '').trim();
  if (!raw) { showToast('先输入要关注的标签名'); input.focus(); return; }
  // 先在标签池里按名称精确命中（大小写无关），命中就用它的 key；没命中就把输入当 key 交给服务端校验（会 404 提示）
  let key = raw;
  const pool = atvPool || [];
  const q = raw.toLowerCase();
  const hit = pool.find(t => String(t.name || '').toLowerCase() === q) || pool.find(t => t.key === q);
  if (hit) key = hit.key;
  await atvAddTag(key);
}

async function atvAddTag(key) {
  const addBtn = $('atvAddBtn');
  if (addBtn && addBtn.disabled) return;
  if (addBtn) addBtn.disabled = true;
  try {
    const r = await fetch('/api/tags/' + encodeURIComponent(key) + '/follow', { method: 'POST' });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || '关注失败');
    const input = $('atvInput');
    if (input) input.value = '';
    const tip = $('atvTip'); if (tip) { tip.innerHTML = ''; tip.classList.remove('is-suggest'); }
    const hit = (atvPool || []).find(t => t.key === key);
    await reloadAuthorTags();
    syncTagFollowEverywhere(key, true, d.followers);
    showToast(hit ? '已关注「' + hit.name + '」，上新会提醒你' : '已关注这个标签，上新会提醒你');
  } catch (e) {
    showToast(e.message || '关注失败', undefined, 'err');
  } finally {
    if (addBtn) addBtn.disabled = false;
  }
}

async function atvRemove(key, btn) {
  if (btn.disabled) return;
  btn.disabled = true;
  try {
    const r = await fetch('/api/tags/' + encodeURIComponent(key) + '/follow', { method: 'DELETE' });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || '取关失败');
    await reloadAuthorTags();
    syncTagFollowEverywhere(key, false, d.followers);
    showToast('已取消关注这个标签');
  } catch (e) {
    showToast(e.message || '取关失败', undefined, 'err');
    btn.disabled = false;
  }
}

async function atvToggleMute(key, btn) {
  if (btn.disabled) return;
  const row = btn.closest ? btn.closest('.atv-row') : null;
  const muted = !(row && row.classList.contains('is-muted'));   // 当前是否已静音 → 取反
  btn.disabled = true;
  const ok = await postTagPrefs({ tag: key, muted });
  if (ok) {
    const st = authorTabState.myTags;
    if (st && Array.isArray(st.items)) { const t = st.items.find(x => x.key === key); if (t) t.muted = muted; }
    paintAuthorTags();
    showToast(muted ? '这个标签上新时不再提醒' : '已恢复这个标签的提醒');
  } else {
    btn.disabled = false;
  }
}

// 关注态同步：首页「按标签逛逛」条（window.__wtagData）和标签广场内存态（tagState.all）跟着变，
// 别让同一个标签在两处显示相反。tagState 声明在 11-social.js，这里用 typeof 兜一层，加载顺序变了也不炸。
function syncTagFollowEverywhere(key, on, followers) {
  if (window.__wtagData) {
    const t = window.__wtagData.find(x => x.key === key);
    if (t) t.following = on;
  }
  // 2026-12-11：在标签广场点了关注，首页/发现页那条标签导航里对应 chip 也要立刻摘掉
  // （关注过的标签不再出现在「按标签逛逛」里，见 11-social 的 pickDailyTags）。
  if (on && typeof wtagDropChip === 'function') wtagDropChip(key);
  if (typeof tagState !== 'undefined' && tagState && tagState.all) {
    const t = tagState.all.find(x => x.key === key);
    if (t) { t.following = on; if (typeof followers === 'number') t.followers = followers; }
  }
}

// ---------- 造梦日志（2026-11-27；2026-12-03 体验优化） ----------
// 创作者在自己主页写的轻量博客：几段文字 + 几张插图，挂在档案卡和作品流之间。
// 没写过日志的作者，这块对访客完全隐藏（不占位、不空转）；本人没写过时给一张引导卡。
// 12-03 优化：日期改友好的「今天 / 昨天 / 12月1日」；正文按「空行分段、单回车换行」渲染；
// 长文默认折叠可展开；多篇日志默认只露最近两篇，别让日志把作品流压到很下面。
let authorLogsCache = [];
let authorLogsUid = '';      // 当前主页作者的账号 id：换人 / 保存后刷新都以它对账，防止串台
let authorLogsIsMe = false;
let authorLogsShowAll = false;        // 多篇日志是否展开全部（换作者时重置）
let authorLogsExpanded = new Set();   // 已点开全文的日志 id，重绘后保持展开状态
let logComposerEl = null;
let logConfirmEl = null;

async function loadAuthorLogs(data, isMe) {
  const uid = (data && data.uid) || '';
  // 换到另一位作者：折叠状态不能跟着串过去，否则上一页点开的旧文会在新主页里先展开
  if (uid !== authorLogsUid) {
    authorLogsShowAll = false;
    authorLogsExpanded.clear();
  }
  authorLogsUid = uid;
  authorLogsIsMe = !!isMe;
  // 写作入口卡按站长 12-03 补图挪到主页右栏，本人四个 tab 常驻可见、访客不显示。
  // 事件只绑一次就够（loadAuthorLogs 每次换作者都会进来），别在 paintAuthorLogs 里重复绑。
  const sideCard = $('alogSideCard');
  if (sideCard) {
    sideCard.style.display = isMe ? '' : 'none';
    const sideBtn = sideCard.querySelector('#alogWriteSideBtn');
    if (sideBtn) sideBtn.onclick = () => openLogComposer(null);
  }
  if (!uid) { paintAuthorLogs(); return; }
  try {
    const r = await fetch('/api/authors/' + encodeURIComponent(uid) + '/logs', { cache: 'no-store' });
    const d = await r.json().catch(() => ({}));
    authorLogsCache = Array.isArray(d.items) ? d.items : [];
  } catch { authorLogsCache = []; }
  // 拉数据的间隙用户可能已经点进了另一个作者主页：以全局 uid 为准，串台的结果直接丢掉
  if (authorLogsUid !== uid) return;
  paintAuthorLogs();
}

async function refreshAuthorLogs() {
  const uid = authorLogsUid;
  if (!uid) return;
  try {
    const r = await fetch('/api/authors/' + encodeURIComponent(uid) + '/logs', { cache: 'no-store' });
    const d = await r.json().catch(() => ({}));
    if (authorLogsUid !== uid) return;
    authorLogsCache = Array.isArray(d.items) ? d.items : [];
    paintAuthorLogs();
  } catch { /* 刷新失败就保持眼前这份，不打断作者 */ }
}

// 日志的完整时间（YYYY-MM-DD HH:mm），给 title 悬停提示用
function alogFullTime(iso) {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '';
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// 日志日期（12-03）：原来直接印「2026-12-03」，像后台流水账，也看不出新鲜度。
// 换成「今天 14:48 / 昨天 09:12 / 12月1日」，完整时间放 title 里，指过去还能看到准确值。
function alogTimeHtml(iso) {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '';
  const now = new Date();
  const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  const pad = n => String(n).padStart(2, '0');
  const hm = pad(d.getHours()) + ':' + pad(d.getMinutes());
  const yest = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  let label;
  if (sameDay(d, now)) label = '今天 ' + hm;
  else if (sameDay(d, yest)) label = '昨天 ' + hm;
  else if (d.getFullYear() === now.getFullYear()) label = (d.getMonth() + 1) + '月' + d.getDate() + '日';
  else label = d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日';
  return `<span class="alog-date" title="${alogFullTime(iso)}">${ic('calendar', 13)}<span>${label}</span></span>`;
}

// 正文渲染只认两样：普通段落 + Markdown 图片语法。图只收站内 /uploads/（服务端入库存的也是它），
// 正文里手写的外链 / 越权路径一律不渲染——展示端和服务端的图片白名单口径一致。
// 分段按用户直觉来（12-03）：空一行才是新段落，段落内单个回车只换行。此前按 /\n+/ 切，
// 敲一下回车就多出一个 8px 段间距，两行短句被撑得很散，也和弹窗里「空一行分段」的提示对不上。
function alogBodyHtml(body) {
  const IMG_RE = /^\/uploads\/[A-Za-z0-9][A-Za-z0-9._-]*$/;
  const lines = String(body || '').replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let para = [];
  const flush = () => {
    if (!para.length) return;
    blocks.push({ type: 'p', text: para.join('\n') });
    para = [];
  };
  lines.forEach(raw => {
    const line = raw.trim();
    if (!line) { flush(); return; }
    const m = line.match(/^!\[[^\]]*\]\(([^()\s]+)\)$/);
    if (m && IMG_RE.test(m[1]) && m[1].indexOf('..') === -1) {
      flush();
      const name = m[1].slice('/uploads/'.length);
      blocks.push({
        type: 'img',
        html: `<img class="alog-img" src="/t/800/${escapeHtml(name)}" alt="日志插图" loading="lazy" onerror="this.onerror=null;this.src='${escapeHtml(m[1])}'">`
      });
      return;
    }
    para.push(line);
  });
  flush();
  return blocks.map(b => b.type === 'img' ? b.html
    : '<p>' + escapeHtml(b.text).replace(/\n/g, '<br>') + '</p>').join('');
}

// 纯文字长度（去掉图片语法和空白）：只用来判断要不要折叠，不参与存储
function alogPlainLen(body) {
  return String(body || '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\s+/g, '')
    .length;
}

function alogCardHtml(l) {
  const own = authorLogsIsMe;
  const hasImg = Array.isArray(l.images) && l.images.length > 0;
  // 只有「纯文字且较长」才折叠：图被裁一半比文字长更难受，带图日志一律完整展示
  const long = !hasImg && alogPlainLen(l.body) > 320;
  const expanded = authorLogsExpanded.has(l.id);
  return `<article class="alog-card" data-alog-card="${escapeHtml(l.id)}">
    <div class="alog-card-head">
      ${alogTimeHtml(l.createdAt)}
      ${l.updatedAt && l.updatedAt !== l.createdAt ? `<i class="alog-edited" title="最后修改于 ${alogFullTime(l.updatedAt)}">已编辑</i>` : ''}
      ${own ? `<span class="alog-ops"><button type="button" class="alog-op" data-alog-edit="${escapeHtml(l.id)}" title="编辑这篇日志">${ic('edit', 13)}<span>编辑</span></button><button type="button" class="alog-op" data-alog-del="${escapeHtml(l.id)}" title="删除这篇日志">${ic('trash', 13)}<span>删除</span></button></span>` : ''}
    </div>
    ${l.title ? `<h4 class="alog-card-title">${escapeHtml(l.title)}</h4>` : ''}
    ${long ? `<div class="alog-body-wrap${expanded ? '' : ' is-clamped'}"><div class="alog-body">${alogBodyHtml(l.body)}</div></div>
      <button type="button" class="alog-more" data-alog-more="${escapeHtml(l.id)}" aria-expanded="${expanded ? 'true' : 'false'}">${expanded ? '收起' : '展开全文'}</button>`
    : `<div class="alog-body">${alogBodyHtml(l.body)}</div>`}
  </article>`;
}

function paintAuthorLogs() {
  const box = $('authorLogs');
  if (!box) return;
  // 12-03 单开 tab 后日志不再混在作品流上面：不在日志 tab 就整块收起，
  // 上下两个广告位跟着 #authorLogsView 一起收（隐藏期间不算曝光，IntersectionObserver 天然不触发）
  if (authorTabState.tab !== 'logs') { box.style.display = 'none'; return; }
  const total = authorLogsCache.length;
  const has = total > 0;
  // 12-03 17:08 站长补图拍板：写作入口整卡挪到主页右栏（#alogSideCard），
  // 日志 tab 主内容区不再留第二张卡 / 第二个按钮——同屏两张写作卡被吐槽「俩版块啥意思」。
  // 本人右栏常驻这张卡；访客空日志仍给一句说明，但不放写作按钮。
  // 多篇只露最近两篇：日志 tab 里可以展开全部，但默认不让几十篇长文铺满首屏
  const shown = authorLogsShowAll ? authorLogsCache : authorLogsCache.slice(0, 2);
  box.innerHTML = `
    <div class="alog-head">
      <b class="alog-title">${ic('edit', 15)} 造梦日志${has ? `<span class="alog-count">${total} 篇</span>` : ''}</b>
    </div>
    ${has ? shown.map(alogCardHtml).join('') + (total > 2
      ? `<button type="button" class="alog-all" data-alog-all>${authorLogsShowAll ? '收起，只看最近两篇' : `查看全部 ${total} 篇日志`}</button>`
      : '') : authorLogsIsMe ? '' : `
      <div class="alog-card alog-empty">
        <span class="alog-empty-ico">${ic('edit', 22)}</span>
        <p class="alog-empty-title">这位作者还没写日志</p>
        <p class="alog-empty-sub">等 TA 记下造梦路上的坑和决定，这里就能看到。</p>
      </div>`}`;
  box.style.display = '';
  const all = box.querySelector('[data-alog-all]');
  if (all) all.onclick = () => { authorLogsShowAll = !authorLogsShowAll; paintAuthorLogs(); };
  box.querySelectorAll('[data-alog-edit]').forEach(b => {
    b.onclick = () => { const l = authorLogsCache.find(x => x.id === b.dataset.alogEdit); if (l) openLogComposer(l); };
  });
  box.querySelectorAll('[data-alog-del]').forEach(b => {
    b.onclick = () => { const l = authorLogsCache.find(x => x.id === b.dataset.alogDel); if (l) alogConfirmDelete(l); };
  });
  // 展开/收起只切当前这张卡，不整块重绘——重绘会让页面轻微跳一下
  box.querySelectorAll('[data-alog-more]').forEach(b => {
    b.onclick = () => {
      const id = b.dataset.alogMore;
      const card = b.closest('.alog-card');
      const wrap = card && card.querySelector('.alog-body-wrap');
      if (!wrap) return;
      const opening = wrap.classList.contains('is-clamped');
      wrap.classList.toggle('is-clamped', !opening);
      b.textContent = opening ? '收起' : '展开全文';
      b.setAttribute('aria-expanded', opening ? 'true' : 'false');
      if (opening) authorLogsExpanded.add(id); else authorLogsExpanded.delete(id);
    };
  });
}

// 写作弹窗：标题（可不填）+ 正文 + 插图。插图走 /api/uploads/intro（类型/大小/内容安全闸都在那里），
// 成功后在光标处插一行 ![图](/uploads/x.jpg)，渲染时图就落在那一段的位置。
function alogCountImgs(text) {
  return (String(text || '').match(/!\[[^\]]*\]\(\/uploads\//g) || []).length;
}

function openLogComposer(editLog) {
  if (!state.user) { openAuth('login'); return; }
  if (!logComposerEl) {
    logComposerEl = document.createElement('div');
    logComposerEl.className = 'modal-mask';
    document.body.appendChild(logComposerEl);
    bindMaskClose(logComposerEl, () => hideModal(logComposerEl));
  }
  const isEdit = !!editLog;
  logComposerEl.innerHTML = `
    <div class="modal alog-composer">
      <button type="button" class="close-btn" aria-label="关闭">×</button>
      <h3 class="alog-cp-title">${isEdit ? '编辑日志' : '写造梦日志'}</h3>
      <p class="alog-cp-hint">空一行分段，单个回车只换行 · 「插图」插在光标处，最多 4 张 · 发布后主页访客都能看到，随时可改</p>
      <input class="alog-cp-input" id="alogCpTitle" maxlength="60" placeholder="标题（可不填）" value="${isEdit ? escapeHtml(editLog.title || '') : ''}">
      <textarea class="alog-cp-text" id="alogCpBody" maxlength="8000" placeholder="今天造了什么、遇到什么问题、下一步打算…">${isEdit ? escapeHtml(editLog.body || '') : ''}</textarea>
      <div class="alog-cp-bar">
        <button type="button" class="alog-cp-img" id="alogCpImgBtn">${ic('image', 14)}<span id="alogCpImgTxt">插图</span></button>
        <input type="file" id="alogCpFile" accept="image/jpeg,image/png,image/gif,image/webp" hidden>
        <span class="alog-cp-count" id="alogCpCount"></span>
        <span class="alog-cp-words" id="alogCpWords">0 字</span>
        <button type="button" class="btn-primary" id="alogCpSave">${isEdit ? '保存' : '发布'}</button>
      </div>
    </div>`;
  const ta = logComposerEl.querySelector('#alogCpBody');
  const countEl = logComposerEl.querySelector('#alogCpCount');
  const wordsEl = logComposerEl.querySelector('#alogCpWords');
  const syncCount = () => {
    const n = alogCountImgs(ta.value);
    if (countEl) countEl.textContent = n ? `已插图 ${n}/4` : '';
    if (wordsEl) {
      // 按字符数（不是字节）算，emoji 也只算一个字，和服务端 body.length 的口径接近
      const len = Array.from(ta.value.replace(/\r\n?/g, '\n')).length;
      wordsEl.textContent = len ? `${len} 字` : '0 字';
      wordsEl.classList.toggle('is-near', len >= 7600);
    }
  };
  syncCount();
  if (ta) ta.addEventListener('input', syncCount);
  const fileInput = logComposerEl.querySelector('#alogCpFile');
  const imgBtn = logComposerEl.querySelector('#alogCpImgBtn');
  if (imgBtn && fileInput) {
    imgBtn.onclick = () => {
      const n = alogCountImgs(ta.value);
      if (n >= 4) { showToast('一篇日志最多插 4 张图', 1800, 'err'); return; }
      fileInput.value = '';
      fileInput.click();
    };
    fileInput.onchange = async () => {
      const f = fileInput.files && fileInput.files[0];
      if (!f || !ta || imgBtn.disabled) return;
      imgBtn.disabled = true;
      const imgTxt = logComposerEl.querySelector('#alogCpImgTxt');
      const prev = imgTxt ? imgTxt.textContent : '';
      if (imgTxt) imgTxt.textContent = '上传中…';
      try {
        const fd = new FormData();
        fd.append('file', f);
        const r = await fetch('/api/uploads/intro', { method: 'POST', body: fd });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || !d.url) throw new Error(d.error || '上传失败');
        if (alogCountImgs(ta.value) >= 4) { showToast('一篇日志最多插 4 张图', 1800, 'err'); return; }
        const pos = ta.selectionStart == null ? ta.value.length : ta.selectionStart;
        ta.setRangeText((pos ? '\n' : '') + '![图](' + d.url + ')\n', pos, ta.selectionEnd == null ? pos : ta.selectionEnd, 'end');
        ta.focus();
        syncCount();
      } catch (e) {
        showToast(e.message || '图片上传失败，请重试', 2400, 'err');
      } finally {
        imgBtn.disabled = false;
        if (imgTxt) imgTxt.textContent = prev;
      }
    };
  }
  const saveBtn = logComposerEl.querySelector('#alogCpSave');
  if (saveBtn) {
    saveBtn.onclick = async () => {
      const title = (logComposerEl.querySelector('#alogCpTitle') || {}).value || '';
      const body = ta ? ta.value : '';
      if (!body.trim()) { showToast('先写点什么吧', 1800, 'err'); return; }
      if (saveBtn.disabled) return;
      saveBtn.disabled = true;
      const prev = saveBtn.textContent;
      saveBtn.textContent = '保存中…';
      try {
        const r = await fetch(isEdit ? '/api/creator-logs/' + encodeURIComponent(editLog.id) : '/api/creator-logs', {
          method: isEdit ? 'PUT' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title, body })
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || d.error) throw new Error(d.error || '保存失败，请重试');
        hideModal(logComposerEl);
        showToast(isEdit ? '日志已更新' : '日志已发布', 1600, 'ok');
        refreshAuthorLogs();
      } catch (e) {
        showToast(e.message || '保存失败，请重试', 2400, 'err');
      } finally {
        saveBtn.disabled = false;
        saveBtn.textContent = prev;
      }
    };
  }
  logComposerEl.querySelector('.close-btn').onclick = () => hideModal(logComposerEl);
  showModal(logComposerEl);
}

// 删除确认：自定义弹窗（全站不用 confirm/prompt）
function alogConfirmDelete(log) {
  if (!logConfirmEl) {
    logConfirmEl = document.createElement('div');
    logConfirmEl.className = 'modal-mask';
    document.body.appendChild(logConfirmEl);
    bindMaskClose(logConfirmEl, () => hideModal(logConfirmEl));
  }
  const label = (log.title || String(log.body || '').replace(/\s+/g, ' ').trim().slice(0, 40)) || '这篇日志';
  logConfirmEl.innerHTML = `
    <div class="modal alog-confirm">
      <h3 class="alog-cf-title">删除这篇日志？</h3>
      <p class="alog-cf-sub">「${escapeHtml(label)}」删除后不可恢复。</p>
      <div class="alog-cf-row">
        <button type="button" class="alog-cf-no" id="alogDelNo">先留着</button>
        <button type="button" class="alog-cf-yes" id="alogDelYes">删除</button>
      </div>
    </div>`;
  const no = logConfirmEl.querySelector('#alogDelNo');
  const yes = logConfirmEl.querySelector('#alogDelYes');
  if (no) no.onclick = () => hideModal(logConfirmEl);
  if (yes) {
    yes.onclick = async () => {
      if (yes.disabled) return;
      yes.disabled = true;
      try {
        const r = await fetch('/api/creator-logs/' + encodeURIComponent(log.id), { method: 'DELETE' });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || d.error) throw new Error(d.error || '删除失败');
        hideModal(logConfirmEl);
        authorLogsExpanded.delete(log.id);
        showToast('已删除', 1500, 'ok');
        refreshAuthorLogs();
      } catch (e) {
        showToast(e.message || '删除失败，请重试', 2400, 'err');
      } finally {
        yes.disabled = false;
      }
    };
  }
  showModal(logConfirmEl);
}

// 通用动作弹层：编辑主页 / 全部功能共用一张（都是「一列可点的行」，没必要写两套）
let auSheetEl = null;
function openAuthorActionSheet(title, items) {
  if (!auSheetEl) {
    auSheetEl = document.createElement('div');
    auSheetEl.className = 'modal-mask';
    document.body.appendChild(auSheetEl);
    bindMaskClose(auSheetEl, () => hideModal(auSheetEl));
  }
  auSheetEl.innerHTML = `
    <div class="modal au-sheet">
      <button type="button" class="close-btn" aria-label="关闭">×</button>
      <h3 class="au-sheet-title">${escapeHtml(title)}</h3>
      <div class="au-sheet-list">${items.map((it, i) => `
        <button type="button" class="au-sheet-row" data-aureg="${i}">
          <span class="au-sheet-ico">${ic(it.icon || 'arrowout', 18)}</span>
          <span class="au-sheet-main"><b>${escapeHtml(it.label)}</b>${it.sub ? `<i>${escapeHtml(it.sub)}</i>` : ''}</span>
          ${it.badge ? `<span class="au-sheet-badge">${it.badge}</span>` : ''}
          ${it.sw ? `<span class="au-sw${it.swOn() ? ' on' : ''}" aria-hidden="true"><i></i></span>` : `<span class="au-sheet-more">›</span>`}
        </button>`).join('')}</div>
    </div>`;
  auSheetEl.querySelector('.close-btn').onclick = () => hideModal(auSheetEl);
  auSheetEl.querySelectorAll('[data-aureg]').forEach(btn => {
    btn.onclick = () => {
      const it = items[Number(btn.dataset.aureg)];
      if (!it) return;
      if (it.sw) { toggleAuSheetSwitch(btn, it); return; } // 开关行当场拨，不关弹层
      hideModal(auSheetEl);
      if (typeof it.on === 'function') it.on();
    };
  });
  showModal(auSheetEl);
}

// 弹层里的行内开关：先按结果重画（拨了就有反应），请求失败再弹回原状态，别让眼前的开关和账号里存的说不一致
async function toggleAuSheetSwitch(btn, it) {
  const sw = btn.querySelector('.au-sw');
  const sub = btn.querySelector('.au-sheet-main i');
  const prev = !!it.swOn();
  const next = !prev;
  if (sw) sw.classList.toggle('on', next);
  if (sub && it.swSub) sub.textContent = it.swSub(next);
  btn.disabled = true;
  try {
    await it.onSwitch(next);
  } catch (e) {
    if (sw) sw.classList.toggle('on', prev);
    if (sub && it.swSub) sub.textContent = it.swSub(prev);
    showToast(e.message || '没能保存，稍后再试', 2400, 'err');
  } finally {
    btn.disabled = false;
  }
}

// 「编辑主页」（2026-11-25 改版）：原来头像/昵称/地址/介绍/链接各弹一个窗，现在收成一张表单，
// 一次填完、一个「保存」。只有改动过的字段才会各自请求接口——昵称 7 天、个性地址 30 天的冷却
// 是分开算的，一个字段被拒不该连累其他字段。头像仍是「选了就传」，文件上传没法跟文字一起提交。
let editHomeEl = null;
let ehShowWorks = true;      // 表单里的「主页作品」开关：true = 公开
let ehComposing = false;     // 中文输入法组词中：这时的回车是选字，不是提交
let ehSlugTimer = null;
let ehSlugSeq = 0;
let EH_AVA_BUSY = false;
const EH_BIO_LIMIT = 100;
const EH_LINKS_PH = [
  'https://github.com/你的名字',
  'https://www.zhihu.com/people/你的名字',
  'https://juejin.cn/user/…'
];

function openAuthorEditSheet() {
  if (!state.user) { openAuth('login'); return; }
  const u = state.user;
  const ls = (Array.isArray(u.links) ? u.links : []).map(l => l.url);
  ehShowWorks = u.hideWorks !== true;
  if (!editHomeEl) {
    editHomeEl = document.createElement('div');
    editHomeEl.className = 'modal-mask';
    document.body.appendChild(editHomeEl);
    bindMaskClose(editHomeEl, () => hideModal(editHomeEl));
  }
  editHomeEl.innerHTML = `
    <div class="modal eh-modal">
      <button type="button" class="close-btn" aria-label="关闭">×</button>
      <h3 class="eh-title">编辑主页</h3>
      <p class="eh-hint">这些内容会显示在别人打开的你的作者主页上；改完点底部「保存」。</p>
      <form class="eh-form" id="ehForm" novalidate>
        <div class="eh-ava">
          <span class="author-avatar" id="ehAvaPreview"></span>
          <div class="eh-ava-side">
            <div class="ava-actions eh-ava-btns" id="ehAvaBtns">
              <label class="btn-ghost ava-btn" for="ehAvaFile">上传图片</label>
              <input type="file" id="ehAvaFile" accept="image/*" hidden />
              <button type="button" class="btn-ghost ava-btn" id="ehAvaGh">用 GitHub 头像</button>
              <button type="button" class="btn-ghost ava-btn" id="ehAvaWx">用微信头像</button>
            </div>
            <p class="nick-msg" id="ehAvaMsg"></p>
          </div>
        </div>

        <div class="eh-field">
          <label class="nick-label" for="ehNick">昵称 <span class="eh-opt">2–16 个字，留空显示账号名</span></label>
          <input id="ehNick" class="nick-input" maxlength="16" autocomplete="off"
                 placeholder="例如：做小程序的老张" value="${escapeHtml(u.nickname || '')}" />
          <p class="nick-msg" id="ehNickMsg"></p>
        </div>

        <div class="eh-field">
          <label class="nick-label" for="ehSlug">个性地址</label>
          <div class="slug-field">
            <span class="slug-prefix" aria-hidden="true">/u/</span>
            <input id="ehSlug" class="nick-input slug-input" maxlength="20" autocomplete="off"
                   autocapitalize="off" spellcheck="false" placeholder="你的名字，比如 lin"
                   value="${escapeHtml(u.slug || '')}" />
          </div>
          <p class="nick-msg" id="ehSlugMsg"></p>
        </div>

        <div class="eh-field">
          <label class="nick-label" for="ehBio">个人介绍</label>
          <div class="bio-box">
            <textarea id="ehBio" class="bio-inp" maxlength="${EH_BIO_LIMIT}" rows="3"
              placeholder="请填写职业技能、擅长的事情、兴趣爱好等">${escapeHtml(u.bio || '')}</textarea>
            <span class="bio-count" id="ehBioCount"></span>
          </div>
          <p class="nick-msg" id="ehBioMsg"></p>
        </div>

        <div class="eh-field">
          <label class="nick-label">我的链接 <span class="eh-opt">最多 3 个，只认 GitHub / 知乎 / 掘金 / V2EX / 微博</span></label>
          <div class="links-rows">${[0, 1, 2].map(i => `
            <input class="links-inp eh-link-inp" type="url" inputmode="url" autocomplete="off" spellcheck="false"
              placeholder="${EH_LINKS_PH[i]}" value="${escapeHtml(ls[i] || '')}" />`).join('')}
          </div>
          <p class="nick-msg" id="ehLinksMsg"></p>
        </div>

        <div class="eh-switch">
          <div class="eh-switch-txt">
            <b>主页作品</b>
            <span id="ehWorksSub"></span>
          </div>
          <button type="button" class="au-sw" id="ehWorksSw" role="switch" aria-checked="true"><i></i></button>
        </div>

        <div class="eh-foot">
          <p class="nick-msg eh-form-msg" id="ehMsg"></p>
          <button type="submit" class="btn-primary eh-save" id="ehSave">保存</button>
        </div>
      </form>
    </div>`;
  const el = sel => editHomeEl.querySelector(sel);
  editHomeEl.querySelector('.close-btn').onclick = () => hideModal(editHomeEl);

  // 头像：上传 / GitHub 两个来源都当场生效（不等表单保存）
  ehPaintAva();
  el('#ehAvaFile').onchange = onEhAvaFile;
  el('#ehAvaGh').onclick = () => {
    if (!(state.user && state.user.github)) {
      return ehAvaMsg('这个账号还没绑 GitHub——去「账号设置」绑一下就能用', 'err');
    }
    ehSaveAvatar('/api/me/avatar/github', { method: 'POST' }, '正在从 GitHub 取头像…', '已换成 GitHub 头像');
  };
  // 用微信头像：网页取不到微信头像，出小程序码引导去「我的」里设置（见 openWechatAvatarQr）
  el('#ehAvaWx').onclick = () => { if (!EH_AVA_BUSY) openWechatAvatarQr(); };

  // 个性地址：输入即规范化，并防抖查重
  const slugInp = el('#ehSlug');
  slugInp.oninput = () => {
    slugInp.value = slugInp.value.toLowerCase().replace(/[^a-z0-9-]/g, '');
    ehScheduleSlugCheck();
  };

  // 个人介绍字数
  const bioInp = el('#ehBio');
  const paintBioCount = () => { el('#ehBioCount').textContent = `${bioInp.value.length}/${EH_BIO_LIMIT}`; };
  bioInp.oninput = paintBioCount;
  paintBioCount();

  // 主页作品开关：先只改本地状态，保存时才提交
  el('#ehWorksSw').onclick = () => { ehShowWorks = !ehShowWorks; ehPaintSwitch(); };
  ehPaintSwitch();

  // 组词中的回车不提交（和「修改昵称」同一个坑）
  const form = el('#ehForm');
  form.addEventListener('compositionstart', () => { ehComposing = true; });
  form.addEventListener('compositionend', () => { setTimeout(() => { ehComposing = false; }, 0); });
  form.onsubmit = e => {
    e.preventDefault();
    if (!ehComposing) submitAuthorEditForm();
  };

  // 个性地址当前状态一行话
  if (!u.slugEligible) ehMsg('ehSlugMsg', '发布至少 1 件已上线的作品后就能设置个性地址');
  else if (u.slugNextAt && Date.now() < u.slugNextAt) ehMsg('ehSlugMsg', slugCooldownText(u.slugNextAt));
  else ehMsg('ehSlugMsg', `当前地址：${location.host}/u/${u.slug || u.id}`);

  showModal(editHomeEl);
}

function ehMsg(id, text, kind) {
  const el = editHomeEl && editHomeEl.querySelector('#' + id);
  if (!el) return;
  el.textContent = text || '';
  el.className = (id === 'ehMsg' ? 'nick-msg eh-form-msg' : 'nick-msg') + (kind ? ' ' + kind : '');
}

// 主页作品开关的视觉：只在保存成功或用户拨动时重画
function ehPaintSwitch() {
  const sw = editHomeEl && editHomeEl.querySelector('#ehWorksSw');
  const sub = editHomeEl && editHomeEl.querySelector('#ehWorksSub');
  if (!sw || !sub) return;
  sw.classList.toggle('on', ehShowWorks);
  sw.setAttribute('aria-checked', ehShowWorks ? 'true' : 'false');
  sub.textContent = ehShowWorks ? '公开：访客能看到你的全部作品' : '已对访客隐藏：别人只看得到档案';
}

async function ehPost(url, body) {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || '保存失败，稍后再试');
  return d;
}

// 查重防抖 400ms：seq 丢弃过期响应，打字快时旧结果不能盖掉新结果
function ehScheduleSlugCheck() {
  const inp = editHomeEl && editHomeEl.querySelector('#ehSlug');
  if (!inp) return;
  const u = state.user || {};
  const val = inp.value.trim();
  clearTimeout(ehSlugTimer);
  if (!val) { ehMsg('ehSlugMsg', `未设置，作者页还是 /u/${u.slug || u.id}`); return; }
  if (val === (u.slug || '')) { ehMsg('ehSlugMsg', '这就是你现在的地址'); return; }
  if (val.length < 4) { ehMsg('ehSlugMsg', '至少 4 位', 'err'); return; }
  if (!u.slugEligible) { ehMsg('ehSlugMsg', '发布至少 1 件已上线的作品后就能设置个性地址', 'err'); return; }
  ehMsg('ehSlugMsg', '检查中…');
  const seq = ++ehSlugSeq;
  ehSlugTimer = setTimeout(async () => {
    try {
      const r = await fetch('/api/me/slug/check?slug=' + encodeURIComponent(val), { cache: 'no-store' });
      const d = await r.json().catch(() => ({}));
      if (seq !== ehSlugSeq) return;
      if (d.ok) ehMsg('ehSlugMsg', `${location.host}/u/${d.slug} 可以用`, 'ok');
      else ehMsg('ehSlugMsg', d.error || '这个地址不能用', 'err');
    } catch {
      // 网络抖动不拦人：保存时服务端还会再判一次
      if (seq === ehSlugSeq) ehMsg('ehSlugMsg', '');
    }
  }, 400);
}

async function submitAuthorEditForm() {
  if (!state.user || !editHomeEl) return;
  const el = sel => editHomeEl.querySelector(sel);
  const u = state.user;
  const jobs = [];   // { msg: 该字段的提示容器, run: 实际请求 }

  // 昵称：留空 = 恢复默认（显示账号名），不受冷却限制
  const nick = el('#ehNick').value.trim();
  if (nick !== (u.nickname || '')) {
    if (nick && nick.length < 2) { ehMsg('ehNickMsg', '昵称至少 2 个字', 'err'); return; }
    jobs.push({ msg: 'ehNickMsg', run: async () => {
      const d = await ehPost('/api/me/nickname', { nickname: nick });
      u.nickname = d.nickname || '';
    } });
  }

  // 个性地址：空 = 取消；非空至少 4 位，且要有作品
  const slugVal = el('#ehSlug').value.trim().toLowerCase();
  const oldSlug = u.slug || '';
  if (slugVal !== oldSlug) {
    if (slugVal && slugVal.length < 4) { ehMsg('ehSlugMsg', '个性地址至少 4 位', 'err'); return; }
    if (slugVal && !u.slugEligible) { ehMsg('ehSlugMsg', '发布至少 1 件已上线的作品后就能设置个性地址', 'err'); return; }
    if (u.slugNextAt && Date.now() < u.slugNextAt) { ehMsg('ehSlugMsg', slugCooldownText(u.slugNextAt), 'err'); return; }
    jobs.push({ msg: 'ehSlugMsg', run: async () => {
      const d = await ehPost('/api/me/slug', { slug: slugVal });
      u.slug = d.slug || '';
      u.slugPath = d.path || '';
      u.slugNextAt = d.slugNextAt || 0;
      // 正停在自己的作者页：地址栏换成新门牌号（replaceState，不在历史里留旧地址）
      const ref = zmPath().startsWith('/u/') ? decodeURIComponent(zmPath().slice(3)) : '';
      if (d.path && ref && (ref === u.id || ref === u.username || ref === oldSlug)) {
        history.replaceState({}, '', d.path);
      }
    } });
  }

  // 个人介绍
  const bio = el('#ehBio').value.trim();
  if (bio !== (u.bio || '')) {
    if (bio.length > EH_BIO_LIMIT) { ehMsg('ehBioMsg', `最多 ${EH_BIO_LIMIT} 个字`, 'err'); return; }
    jobs.push({ msg: 'ehBioMsg', run: async () => {
      const d = await ehPost('/api/me/bio', { bio });
      u.bio = d.bio || '';
    } });
  }

  // 我的链接：三个通用槽位，空槽不提交
  const links = Array.from(editHomeEl.querySelectorAll('.eh-link-inp')).map(i => i.value.trim()).filter(Boolean);
  const oldLinks = (Array.isArray(u.links) ? u.links : []).map(l => l.url);
  if (links.join('\n') !== oldLinks.join('\n')) {
    jobs.push({ msg: 'ehLinksMsg', run: async () => {
      const d = await ehPost('/api/me/links', { links });
      u.links = Array.isArray(d.links) ? d.links : [];
    } });
  }

  // 主页作品开关：接口参数要的是 hideWorks，语义和「公开」相反
  if (ehShowWorks !== (u.hideWorks !== true)) {
    jobs.push({ msg: 'ehMsg', run: async () => {
      const d = await ehPost('/api/me/hide-works', { on: !ehShowWorks });
      u.hideWorks = d.hideWorks === true;
    } });
  }

  if (!jobs.length) { ehMsg('ehMsg', '没有改动'); return; }

  const btn = el('#ehSave');
  btn.disabled = true;
  btn.textContent = '保存中…';
  const failed = [];
  for (const job of jobs) {
    try { await job.run(); }
    catch (e) {
      failed.push(job);
      ehMsg(job.msg, e.message || '保存失败，稍后再试', 'err');
      // 开关没存进去就拨回原位，别让眼前的状态和账号里存的说不一致
      if (job.msg === 'ehMsg') { ehShowWorks = u.hideWorks !== true; ehPaintSwitch(); }
    }
  }
  btn.disabled = false;
  btn.textContent = '保存';
  if (failed.length) {
    ehMsg('ehMsg', `有 ${failed.length} 项没保存成功，看看上面的提示`, 'err');
    return;
  }
  hideModal(editHomeEl);
  showToast('主页信息已更新', undefined, 'ok');
  refreshAfterProfileEdit();
}

// 保存后要刷新的地方：顶栏、主页作品隐藏提示条、当前页（作品列表/设置/我的/作者页）
function refreshAfterProfileEdit() {
  renderAuthBox();
  paintAuthorHideStrip();
  if (zmPath() === '/') loadWorks();
  if (zmPath() === '/settings') renderSettingsPage();
  if (zmPath() === '/me') renderMePage();
  if (zmPath().startsWith('/u/')) loadAuthor(decodeURIComponent(zmPath().slice(3)));
}

// ---- 表单里的头像（不关弹窗，所以不复用独立头像弹窗那套 DOM）----
function ehAvaMsg(text, kind) {
  const el = editHomeEl && editHomeEl.querySelector('#ehAvaMsg');
  if (!el) return;
  el.textContent = text || '';
  el.className = 'nick-msg' + (kind ? ' ' + kind : '');
}

function ehPaintAva() {
  const u = state.user || {};
  const pv = editHomeEl && editHomeEl.querySelector('#ehAvaPreview');
  paintAvatar(pv, u.nickname || u.username || '', u.avatar);
  const gh = editHomeEl && editHomeEl.querySelector('#ehAvaGh');
  if (gh) {
    gh.style.display = (state.providers && state.providers.github) ? '' : 'none';
    gh.textContent = u.avatarSrc === 'github' ? '重新取一次 GitHub 头像' : '用 GitHub 头像';
  }
  // 「用微信头像」：站上配了微信登录（有小程序）才露出来
  const wx = editHomeEl && editHomeEl.querySelector('#ehAvaWx');
  if (wx) wx.style.display = (state.providers && state.providers.wechat) ? '' : 'none';
}

function onEhAvaFile(e) {
  const f = e.target.files && e.target.files[0];
  e.target.value = '';   // 清掉 value：同一个文件改完再选一次也要能触发 change
  if (!f || EH_AVA_BUSY) return;
  if (!/^image\//.test(f.type || '')) return ehAvaMsg('只能选图片文件', 'err');
  if (f.size > 8 * 1024 * 1024) return ehAvaMsg('图片不能超过 8MB，先压一下再传', 'err');
  const fd = new FormData();
  fd.append('avatar', f);
  ehSaveAvatar('/api/me/avatar', { method: 'POST', body: fd }, '上传中…', '头像已更新');
}

async function ehSaveAvatar(url, init, pendingText, doneText) {
  if (EH_AVA_BUSY) return;
  EH_AVA_BUSY = true;
  const pv = editHomeEl && editHomeEl.querySelector('#ehAvaPreview');
  const btns = editHomeEl && editHomeEl.querySelector('#ehAvaBtns');
  if (pv) pv.classList.add('is-busy');
  if (btns) btns.classList.add('is-busy');
  ehAvaMsg(pendingText, 'busy');
  try {
    const r = await fetch(url, init);
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { ehAvaMsg(d.error || '保存失败，稍后再试', 'err'); return; }
    state.user.avatar = d.avatar || '';
    state.user.avatarSrc = d.avatarSrc || '';
    state.user.avatarSrcLabel = d.avatarSrcLabel || '';
    ehPaintAva();
    afterAvatarChange();
    ehAvaMsg(doneText || '头像已更新', 'ok');
  } catch {
    ehAvaMsg('网络异常，稍后再试', 'err');
  } finally {
    EH_AVA_BUSY = false;
    if (pv) pv.classList.remove('is-busy');
    if (btns) btns.classList.remove('is-busy');
  }
}

// ---- 主页背景皮肤（2026-11-14）----
// 三十一种背景，分「星空」「别样」「质感」「壁纸」四组：key 是服务端白名单里的那个，name 只给人看，
// group 决定弹层里的分组小标题。壁纸组前六套是纯 CSS 景，后五套是站长提供的实景图片（style.css 里 .hs-*）。
// 存在账号上（user.heroSkin），访客进作者主页看到的是同一种；没挑过 = 默认流星。
const HERO_SKINS = [
  { key: 'meteor', name: '流星', group: '星空' },
  { key: 'dots', name: '星点', group: '星空' },
  { key: 'galaxy', name: '银河', group: '星空' },
  { key: 'aurora', name: '极光', group: '星空' },
  { key: 'trail', name: '星轨', group: '星空' },
  { key: 'deep', name: '深空', group: '星空' },
  { key: 'dawn', name: '晨光', group: '别样' },
  { key: 'rain', name: '雨幕', group: '别样' },
  { key: 'neon', name: '霓虹', group: '别样' },
  { key: 'ocean', name: '海面', group: '别样' },
  { key: 'paper', name: '纸韵', group: '别样' },
  { key: 'dune', name: '沙丘', group: '别样' },
  { key: 'mist', name: '雾山', group: '质感' },
  { key: 'candy', name: '糖纸', group: '质感' },
  { key: 'film', name: '胶片', group: '质感' },
  { key: 'snow', name: '雪原', group: '质感' },
  { key: 'sakura', name: '樱花', group: '质感' },
  { key: 'window', name: '雨窗', group: '质感' },
  { key: 'vinyl', name: '唱片', group: '质感' },
  { key: 'grid', name: '稿纸', group: '质感' },
  { key: 'lake', name: '暮湖', group: '壁纸' },
  { key: 'cloud', name: '云海', group: '壁纸' },
  { key: 'forest', name: '林间', group: '壁纸' },
  { key: 'peak', name: '雪山', group: '壁纸' },
  { key: 'ink', name: '水墨', group: '壁纸' },
  { key: 'moon', name: '月夜', group: '壁纸' },
  { key: 'catnap', name: '猫眠', group: '壁纸' },
  { key: 'meadow', name: '绿野', group: '壁纸' },
  { key: 'pasture', name: '牧场', group: '壁纸' },
  { key: 'snowpalace', name: '雪宫', group: '壁纸' },
  { key: 'vortex', name: '漩涡', group: '壁纸' }
];
const HERO_SKIN_DEFAULT = 'meteor';
let authorSkin = HERO_SKIN_DEFAULT;

// 整站壁纸（2026-11-28）：登录用户自己挑，账号级保存；和「落笔成画 → 设为壁纸」的透明墨层共用一个槽位。
// 图片就是皮肤壁纸组那 5 张，直接复用 /wallpapers/<key>.png，不另存一份。
const SITE_WALLPAPERS = [
  { key: 'catnap', name: '猫眠' }, { key: 'meadow', name: '绿野' },
  { key: 'pasture', name: '牧场' }, { key: 'snowpalace', name: '雪宫' },
  { key: 'vortex', name: '漩涡' }
];
let SITE_WALL_KEY = '';
// 2026-12-11 站长定：壁纸图还没做，整站壁纸先整体下架（头部入口已撤）。
// 保留函数与 /api/me/site-wallpaper 接口不动，以后重设计壁纸时把这个开关打开就能回到原样；
// 现在关掉是为了让账号里存过壁纸的老用户也别再在首屏解码一张背景图。
const SITE_WALLPAPER_ENABLED = false;
let paintWpActive = false;      // 落笔成画那张透明墨层是否铺着
let clearPaintWpFn = null;      // setupInstall 里注册，供整站壁纸互斥调用
let siteWallModalEl = null;

// 换皮肤只动一个类名：.band-skin 提供定位/裁切，.hs-* 提供背景和动效（见 style.css）
// 2026-12-08 站长要求「主页背景图可以清空」：空串是合法值 —— 不挂 hs-*，只留 .author-hero-band
// 自己的紫渐变底（文字仍是 --hero-ink 白字，和流星版一样看得清）。没传值 / 脏值才退回默认流星。
function paintBandSkin(key) {
  const want = key == null ? HERO_SKIN_DEFAULT : String(key);
  const k = want === '' || HERO_SKINS.some(s => s.key === want) ? want : HERO_SKIN_DEFAULT;
  authorSkin = k;
  const band = $('authorBand');
  if (!band) return;
  band.className = 'author-hero-band band-skin' + (k ? ' hs-' + k : '');
  // 新皮肤淡入一下，别在眼前硬切；同一张皮肤重设时也只播这一次
  if (!motionOff()) {
    band.classList.remove('is-swapping');
    void band.offsetWidth;
    band.classList.add('is-swapping');
    clearTimeout(band._skinSwapTimer);
    band._skinSwapTimer = setTimeout(() => band.classList.remove('is-swapping'), 460);
  }
}

// ---- 整站壁纸：账号级，铺在所有页面内容底下 ----
function siteWallNameOf(key) {
  const w = SITE_WALLPAPERS.find(x => x.key === key);
  return w ? w.name : '';
}
function siteWallpaperLayer() {
  let el = $('siteWallpaper');
  if (!el) {
    // SSR 页壳同样带这层；万一老缓存里没有，临时补一个，别让壁纸只在新模板生效
    el = document.createElement('div');
    el.id = 'siteWallpaper';
    document.body.insertBefore(el, document.body.firstChild);
  }
  return el;
}
function syncWallpaperChrome() {
  const unwall = $('paintUnwall');
  if (unwall) unwall.hidden = !(SITE_WALL_KEY || paintWpActive);
  const entry = $('siteWallEntry'), txt = $('siteWallEntryText');
  if (entry) entry.classList.toggle('is-on', !!SITE_WALL_KEY);
  if (txt) txt.textContent = SITE_WALL_KEY ? '壁纸：' + siteWallNameOf(SITE_WALL_KEY) : '换壁纸';
}
function applySiteWallpaper(key) {
  const k = SITE_WALLPAPER_ENABLED && SITE_WALLPAPERS.some(w => w.key === key) ? key : '';
  // 一个槽位只留一张：选了实景图就把落笔成画的墨层卸掉（它只在 localStorage 里）
  if (k && paintWpActive && clearPaintWpFn) clearPaintWpFn();
  SITE_WALL_KEY = k;
  const layer = siteWallpaperLayer();
  if (k) {
    layer.style.backgroundImage = `url("/wallpapers/${k}.png")`;
    layer.hidden = false;
    document.body.classList.add('site-wallpaper');
  } else {
    layer.hidden = true; layer.style.backgroundImage = '';
    document.body.classList.remove('site-wallpaper');
  }
  syncWallpaperChrome();
  syncSiteWallPick();
}
function syncSiteWallPick() {
  if (!siteWallModalEl) return;
  siteWallModalEl.querySelectorAll('[data-wall]').forEach(b => {
    const k = b.dataset.wall, on = k === SITE_WALL_KEY;
    b.classList.toggle('is-on', on);
    const nm = b.querySelector('.skin-name');
    if (nm) nm.textContent = (on ? '✓ ' : '') + (k ? siteWallNameOf(k) : '无壁纸');
  });
}
function openSiteWallpaperModal() {
  if (!state.user) { openAuth('login'); return; }
  if (!siteWallModalEl) {
    siteWallModalEl = document.createElement('div');
    siteWallModalEl.className = 'modal-mask';
    document.body.appendChild(siteWallModalEl);
    bindMaskClose(siteWallModalEl, () => hideModal(siteWallModalEl));
  }
  siteWallModalEl.innerHTML = `
    <div class="modal skin-modal">
      <button type="button" class="close-btn" aria-label="关闭">×</button>
      <h3 class="links-title">整站壁纸</h3>
      <p class="skin-modal-hint">挑一张铺在所有页面背后，只对你自己生效，换设备也跟着走；和「落笔成画」设的壁纸互斥。</p>
      <div class="skin-group">
        <div class="skin-group-t">图片壁纸</div>
        <div class="skin-grid">
          <button type="button" class="skin-item" data-wall=""><span class="skin-thumb wp-none">无</span><span class="skin-name">无壁纸</span></button>
          ${SITE_WALLPAPERS.map(s => `
            <button type="button" class="skin-item" data-wall="${s.key}">
              <span class="skin-thumb hs-${s.key}"></span><span class="skin-name">${s.name}</span>
            </button>`).join('')}
        </div>
      </div>
    </div>`;
  siteWallModalEl.querySelector('.close-btn').onclick = () => hideModal(siteWallModalEl);
  siteWallModalEl.querySelectorAll('[data-wall]').forEach(btn => {
    btn.onclick = () => saveSiteWallpaper(btn.dataset.wall);
  });
  syncSiteWallPick();
  showModal(siteWallModalEl);
}
async function saveSiteWallpaper(key) {
  if (!state.user) { openAuth('login'); return false; }
  const prev = SITE_WALL_KEY;
  applySiteWallpaper(key);   // 先眼前生效，保存失败再退回去
  syncSiteWallPick();
  try {
    const r = await fetch('/api/me/site-wallpaper', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ wallpaper: key })
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || '保存失败');
    if (state.user) state.user.siteWallpaper = d.wallpaper || '';
    saveMeSnapshot();
    showToast(key ? '换好了，整站都是这张' : '壁纸取消了，换回原来的底', 1800, 'ok');
    return true;
  } catch (e) {
    applySiteWallpaper(prev); syncSiteWallPick();
    showToast(e.message || '没能保存，稍后再试', 2400, 'err');
    return false;
  }
}

let skinModalEl = null;
function skinNameOf(key) {
  if (key === '') return '无背景';   // 2026-12-08：清空这一项也是候选，名字给弹层勾选态用
  const s = HERO_SKINS.find(x => x.key === key);
  return s ? s.name : HERO_SKIN_DEFAULT;
}
// 弹层不关：换完还想再比一眼是常态，关掉再点进来就烦了
function syncSkinPick() {
  if (!skinModalEl) return;
  skinModalEl.querySelectorAll('[data-skin]').forEach(b => {
    const on = b.dataset.skin === authorSkin;
    b.classList.toggle('is-on', on);
    const nm = b.querySelector('.skin-name');
    if (nm) nm.textContent = (on ? '✓ ' : '') + skinNameOf(b.dataset.skin);
  });
}

function openSkinModal() {
  if (!state.user) { openAuth('login'); return; }
  if (!skinModalEl) {
    skinModalEl = document.createElement('div');
    skinModalEl.className = 'modal-mask';
    document.body.appendChild(skinModalEl);
    bindMaskClose(skinModalEl, () => hideModal(skinModalEl));
  }
  skinModalEl.innerHTML = `
    <div class="modal skin-modal">
      <button type="button" class="close-btn" aria-label="关闭">×</button>
      <h3 class="links-title">换背景</h3>
      <p class="skin-modal-hint">你挑的这一条会跟着主页走——访客看到的也是它。随时能换回来；不想要背景就选「无背景」，只留站点的紫渐变。</p>
      <div class="skin-group">
        <div class="skin-group-t">不铺背景</div>
        <div class="skin-grid">
          <button type="button" class="skin-item" data-skin=""><span class="skin-thumb sk-none">无</span><span class="skin-name">无背景</span></button>
        </div>
      </div>
      ${[...new Set(HERO_SKINS.map(s => s.group))].map(g => `
        <div class="skin-group">
          <div class="skin-group-t">${g}</div>
          <div class="skin-grid">${HERO_SKINS.filter(s => s.group === g).map(s => `
            <button type="button" class="skin-item" data-skin="${s.key}">
              <span class="skin-thumb hs-${s.key}"><i class="bs-m bs-m1"></i><i class="bs-m bs-m2"></i></span>
              <span class="skin-name">${s.name}</span>
            </button>`).join('')}</div>
        </div>`).join('')}
    </div>`;
  skinModalEl.querySelector('.close-btn').onclick = () => hideModal(skinModalEl);
  skinModalEl.querySelectorAll('[data-skin]').forEach(btn => {
    btn.onclick = () => saveBandSkin(btn.dataset.skin);
  });
  syncSkinPick();
  showModal(skinModalEl);
}

async function saveBandSkin(key) {
  const prev = authorSkin;
  paintBandSkin(key);
  syncSkinPick();
  try {
    const r = await fetch('/api/me/hero-skin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ skin: key })
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || '保存失败');
    showToast(key ? '换好了，访客现在看到的就是这一条' : '背景清空了，只留站点的紫渐变', 1800, 'ok');
  } catch (e) {
    paintBandSkin(prev);   // 没存上就退回去，别让眼前的和账号里的对不上
    syncSkinPick();
    showToast(e.message || '没能保存，稍后再试', 2400, 'err');
  }
}

// ---- 外观主题（2026-11-24）----
// 这是「我看站的方式」：存浏览器本地，不进账号；作者主页那套 heroSkin 是「别人看到的我」，两码事。
// 换色只动 <html data-theme>：style.css 末尾的 html[data-theme] 块接管整站色板，默认（无属性）就是原来的紫。
const SITE_THEMES = [
  { key: '', name: '星梦紫', note: '默认', sw: ['#5b5bd6', '#eeeefc'] },
  { key: 'ink', name: '墨蓝', note: '沉静一些', sw: ['#5b8ad6', '#eaf1fc'] },
  { key: 'amber', name: '暖橙', note: '温暖一些', sw: ['#9f654b', '#faf3ee'] },
  { key: 'jade', name: '青绿', note: '清爽一些', sw: ['#3f7a6d', '#eef5f2'] },
  // 夜色（2026-12-14）：真·深色主题，深底浅字，护眼。区别于「熄灯」那层压暗滤镜。
  { key: 'dark', name: '夜色', note: '护眼', sw: ['#8577e8', '#1e1b2b'] },
  // 圣诞（2026-12-16）：2026-12-24 站长反馈后下线，不再提供入口与自动窗口（样式保留未删，方便日后复用）。
  // 元旦（2026-12-16 设计）：12/30–1/3 可手动开启，12/31–1/3 自动开启（启新金）。
  { key: 'yuandan', name: '元旦', note: '1/3 前限时', sw: ['#9b680f', '#fdfaf2'] },
  // 新春（2026-12-16 设计）：2/1–2/20 可手动开启，2/4–2/20 自动开启（朱砂红 × 鎏金）。
  { key: 'chunjie', name: '新春', note: '2/20 前限时', sw: ['#ca2a1e', '#fff9f0'] }
];
const SITE_THEME_KEY = 'dm_theme';
function currentSiteTheme() {
  return document.documentElement.getAttribute('data-theme') || '';
}
function applySiteTheme(key, quiet) {
  const now = new Date();
  // 元旦/新春（2026-12-16）：只在各自可手动窗口内认选（本地日期，口径同 index.html head 脚本）：
  // 元旦 12/30–1/3（跨年：md>=1230 或 md<=103）；新春 2/1–2/20。窗口外选了也不生效，回落默认紫。
  const _fMd = (now.getMonth() + 1) * 100 + now.getDate();
  if (key === 'yuandan' && !(_fMd >= 1230 || _fMd <= 103)) key = '';
  if (key === 'chunjie' && !(_fMd >= 201 && _fMd <= 220)) key = '';
  const k = SITE_THEMES.some(t => t.key === key) ? key : '';
  if (k) document.documentElement.setAttribute('data-theme', k);
  else document.documentElement.removeAttribute('data-theme');
  // 夜色（2026-12-14）：splash 启动屏的深底判定走 .splash-dark 类，
  // 主题弹层切色只写 data-theme，这里同步补一下，免得夜色下再出现 splash 时先闪一道白。
  if (k === 'dark') document.documentElement.classList.add('splash-dark');
  else document.documentElement.classList.remove('splash-dark');
  try { k ? localStorage.setItem(SITE_THEME_KEY, k) : localStorage.removeItem(SITE_THEME_KEY); } catch (e) {}
  syncThemePick();
  // 设置页那行的当前配色名跟着刷新（主题入口 2026-12-15 移到 /settings）
  const stThemeVal = document.getElementById('stThemeVal');
  if (stThemeVal) stThemeVal.textContent = (SITE_THEMES.find(t => t.key === k) || SITE_THEMES[0]).name;
  // Umami 外观偏好（2026-12-18）：quiet 为启动恢复主题，只记用户亲手点选
  if (!quiet) trackUmami('view_change', { kind: 'theme', value: k || 'default' });
  if (!quiet) showToast('已换成「' + (SITE_THEMES.find(t => t.key === k) || SITE_THEMES[0]).name + '」', 1600, 'ok');
}
let themeModalEl = null;
function syncThemePick() {
  if (!themeModalEl) return;
  themeModalEl.querySelectorAll('[data-theme-pick]').forEach(b => {
    const on = (b.dataset.themePick || '') === currentSiteTheme();
    b.classList.toggle('is-on', on);
    const nm = b.querySelector('.th-name');
    if (nm) nm.textContent = (on ? '✓ ' : '') + b.dataset.themeName;
  });
}
function openThemeModal() {
  if (!themeModalEl) {
    themeModalEl = document.createElement('div');
    themeModalEl.className = 'modal-mask';
    document.body.appendChild(themeModalEl);
    bindMaskClose(themeModalEl, () => hideModal(themeModalEl));
  }
  themeModalEl.innerHTML = `
    <div class="modal theme-modal">
      <button type="button" class="close-btn" aria-label="关闭">×</button>
      <h3 class="links-title">外观主题</h3>
      <p class="skin-modal-hint">只在这台设备上生效，不影响别人看到的作者主页。随时能换回来。</p>
      <div class="theme-grid">
        ${SITE_THEMES.map(t => `
          <button type="button" class="theme-item" data-theme-pick="${t.key}" data-theme-name="${t.name}">
            <span class="theme-swatch" style="--sw-a:${t.sw[0]};--sw-b:${t.sw[1]}"><i></i><i></i><i></i></span>
            <span class="th-name">${t.name}</span>
            <span class="th-note">${t.note}</span>
          </button>`).join('')}
      </div>
    </div>`;
  themeModalEl.querySelector('.close-btn').onclick = () => hideModal(themeModalEl);
  themeModalEl.querySelectorAll('[data-theme-pick]').forEach(b => {
    b.onclick = () => applySiteTheme(b.dataset.themePick);
  });
  syncThemePick();
  showModal(themeModalEl);
}
// 页脚那颗用 data 属性：openSiteInfo() 会克隆 .footer-inner，clone 不复制 onclick，
// 跟站内其它按钮一样走 document 委托，弹窗里克隆的那份也点得开。
document.addEventListener('click', e => {
  const b = e.target.closest && e.target.closest('[data-theme-open]');
  if (b) openThemeModal();
});

// 「全部功能」：主页上放不下的入口都收在这里（不新造功能，全是已有入口的集合）
function openAuthorMoreSheet() {
  const unread = Number((state.user && state.user.unreadNotices) || 0);
  const nb = (state.blocked || []).length, ub = (state.blockedUsers || []).length;
  const rows = [
    { icon: 'bell', label: '站内消息', sub: unread ? `${unread} 条未读` : '审核、评论、灯火通知都在这', badge: unread ? (unread > 99 ? '99+' : String(unread)) : '', on: openNotices },
    { icon: 'chat', label: '私信', sub: '和作者一对一聊，不用留联系方式', on: () => openInbox() },
    { icon: 'gift', label: '兑换码领灯火', sub: '有兑换码就填在这里', on: openGiftCode },
    { icon: 'medal', label: '我的勋章', sub: '看看攒了几枚、还差什么', on: () => { location.href = '/medals'; } },
    { icon: 'share', label: '邀请收录', sub: '拉朋友来投稿，双方都有灯火', on: () => { location.href = '/invite'; } },
    { icon: 'gift', label: '推广联盟', sub: '看邀请成员、消费贡献和返现', on: () => navigate('/affiliate') },
    { icon: 'chat', label: '造梦酒馆', sub: '闲聊、安利、找工具', on: () => navigate('/bar') },
    { icon: 'block', label: '屏蔽管理', sub: (nb || ub) ? `已隐藏 ${nb} 件作品${ub ? ` · 拉黑 ${ub} 位作者` : ''}` : '还没有屏蔽任何作品', on: () => openBlockedList(nb ? 'works' : (ub ? 'users' : 'works')) },
    { icon: 'palette', label: '外观主题', sub: '只在这台设备上生效，不影响作者主页', on: () => openThemeModal() },
    { icon: 'gear', label: '账号设置', sub: '密码、绑定、消息提醒', on: () => navigate('/settings') },
    { icon: 'logout', label: '退出登录', sub: '本机登录状态会清掉', on: doLogout }
  ];
  // 收口回内测时（dmBeta=false）把这一行摘掉，别让人点出一句「已关闭」
  openAuthorActionSheet('全部功能', (state.user && state.user.dmBeta) ? rows : rows.filter(x => x.label !== '私信'));
}

// 「我的推荐」= 站长口中的「我的订单」：不在主页重造一份记录，直接落到 /promote 的「我的投放」区块
let promoFocusMine = false;
function goMyPromotions() {
  if (!state.user) { openAuth('login'); return; }
  promoFocusMine = true;
  navigate('/promote');
}

// ---------- 右栏占位决策（2026-11-15 修横跳） ----------
// 占位要「占对方向」：先占了右栏、接口回来发现没内容（失败 / 访客看无勋章作者）再收掉，
// 左栏就从两栏宽跳回整页宽——站长看到的「右边加载不出来的时候页面还在跳」就是这一下。
// 反过来，没占位结果真有勋章墙，扩栏也是跳。所以：
// ① 本人的主页恒占位——「作品数据」卡是纯静态 HTML，不依赖这条接口，一定有内容；
// ② 别人的主页按上次成功加载的结果决定（sessionStorage 记忆，刷新 / 换页都稳定）；
// ③ 首次访问按「没有」处理：真有勋章时只会在第一次多一次扩栏，之后记忆生效不再跳。
const RAIL_MEMO_KEY = 'dm_au_rail';
// 2026-12-15：右栏里除了「作品数据 / 勋章墙」两张卡，还挂着 log-top / log-bottom 两个广告位。
// 原口径 railNow = isMe || hasBadges，无勋章又没绑账号的作者（如团队署名）整列被收，
// 广告跟着一起看不见（站长截图反馈阿里云 / 腾讯云广告缺失）。广告池仍按 renderAdSlot 同一套口径过滤。
function authorSideAdPool() {
  if (typeof ADS === 'undefined' || !Array.isArray(ADS) || !ADS.length) return [];
  const closed = adClosedMap();
  const clicked = adClickedMap();
  return ADS.filter(a => {
    if (a.slot !== 'log-top' && a.slot !== 'log-bottom') return false;
    if (isAdClosed(a, closed) || isAdClickDone(a, clicked)) return false;
    const wid = a.workId || String(a.url || '').split('/w/')[1] || '';
    return !wid || !(state.blocked || []).includes(wid);
  });
}
function authorSideHasAd() { return authorSideAdPool().length > 0; }
// 当前作者页上下文：接口回来 / 广告到位 / 关掉广告时都要按同一份状态重算右栏显隐
let authorRailCtx = null;
function applyAuthorRail() {
  if (!authorRailCtx) return;
  const on = authorRailCtx.isMe || authorRailCtx.hasBadges || authorSideHasAd();
  authorRailRemember(authorRailCtx.name, on);
  if (on) authorRailShow(false); else authorRailHide();
}
// 广告数据刷新或单条关闭后由 03-cards-ads.js 调：只在作者页上重算，别的视图不用动
function syncAuthorRailAds() {
  if (!authorRailCtx) return;
  if (typeof zmPath === 'function' && !zmPath().startsWith('/u/')) return;
  applyAuthorRail();
}
function authorRailWillShow(isMine, name) {
  if (isMine) return true;
  // 这一页有右栏广告要展示时同样先占位，避免数据 / 广告回来再扩栏
  if (authorSideHasAd()) return true;
  try {
    const m = JSON.parse(sessionStorage.getItem(RAIL_MEMO_KEY) || '{}');
    return m[name] === true;
  } catch { return false; }
}
function authorRailRemember(name, on) {
  try {
    const m = JSON.parse(sessionStorage.getItem(RAIL_MEMO_KEY) || '{}');
    if (m[name] === on) return;
    m[name] = on;
    sessionStorage.setItem(RAIL_MEMO_KEY, JSON.stringify(m));
  } catch { /* 隐私模式写不进就算了 */ }
}
// 右栏显隐的统一入口：占位条、右栏、has-side 三处必须同步动，散着写容易漏
function authorRailShow(withSkel) {
  if ($('authorSideSkel')) $('authorSideSkel').style.display = withSkel ? '' : 'none';
  $('authorSide').style.display = '';
  $('authorBody').classList.add('has-side');
}
function authorRailHide() {
  if ($('authorSideSkel')) $('authorSideSkel').style.display = 'none';
  $('authorSide').style.display = 'none';
  $('authorBody').classList.remove('has-side');
}

async function loadAuthor(name) {
  // URL 现在传的是账号 id 或作者自设的个性地址（老链接是账号名）：三种都认，认出「这是不是我自己的主页」
  const isMine = !!(state.user && (state.user.id === name || state.user.username === name || state.user.slug === name));
  authorRailCtx = null;   // 换人先清掉上一位的右栏上下文，避免广告回调误用旧作者状态
  authorTabState.ref = name;   // 「帖子」tab 拉 /api/authors/:ref/posts 时复用这把钥匙（id / 个性地址 / 老账号名都认）
  // 先渲染再拉数据：自己的页面直接显示昵称；别人的页面借首屏 SSR 里渲染好的 @昵称，
  // /u/<账号id> 直链打开时账号 id 不会再先闪一下才换成昵称
  const ssr = ssrAuthorHero();
  const first = (isMine && state.user.nickname) || (ssr && ssr.name) || name;
  $('authorName').textContent = '@' + first;
  $('authorAvatar').textContent = first.slice(0, 1).toUpperCase();
  $('authorAvatar').style.background = avaColor('u:' + name);
  $('authorAvatar').style.color = '#fff';
  setTitle(`@${name} 的作品`);
  // 骨架屏（2026-11-14）：/u/ 是整页换数据——名字和头像先出来，作品、看板要等接口。
  // ① 先把上一位作者留下的内容清干净（不清会闪一下别人作品、别人的工具行）；
  // ② 作品区铺与真卡同构的骨架卡（数量照 SSR 抄，高度不跳）；看板铺同结构「–」占位撑住高度；
  // ③ meta 行放一根灰条占位，别让入驻时间/常写分类回来时档案卡再长高 10px。
  const agEl = $('authorGallery');
  agEl.classList.remove('list-mode', 'noimg-mode');
  agEl.innerHTML = authorGallerySkeletonHtml(ssr && ssr.cards);
  authorTabState.loading = true;   // 骨架期锁住 tab 切换：作品流还没就位，切过去只能看到空列表
  $('authorStatGrid').innerHTML = authorStatSkeletonHtml();
  $('authorMeta').innerHTML = '<span class="sk-line sk-au-meta" aria-hidden="true"></span>';
  // 个人介绍：换人先收干净，别闪上一位作者的介绍
  const bioEl = $('authorBio');
  if (bioEl) { bioEl.hidden = true; bioEl.textContent = ''; }
  $('authorBadges').innerHTML = '';
  $('authorStats').hidden = true;
  $('authorJoin').style.display = 'none';
  if ($('authorEmbedCard')) $('authorEmbedCard').style.display = 'none';  // 换人先收起名片，别闪上一位的
  $('authorTools').style.display = 'none';
  $('authorTools').innerHTML = '';
  $('authorNickBtn').style.display = 'none';
  // 星空带也先复位：换到别人的主页，上一位作者挑的皮肤不能留在上面
  paintBandSkin(HERO_SKIN_DEFAULT);
  if ($('authorBandSkinBtn')) $('authorBandSkinBtn').style.display = 'none';
  $('authorDangerRow').style.display = 'none';
  // 「编辑主页」/ 功能图标行 / 三个 tab 都是本人专属，但内容全是静态的，不用等接口——
  // 骨架期就亮出来（isMine 在路由时已知，登录态 init 里已 loadMe 完），数据回来不再多一次长高；
  // 换到别人的主页先全部收起来（文案也别留着上一位的）。tab 在骨架期点了不换（setAuthorTab 有锁）
  bindAuthorOwnerTools(isMine);
  const tabBar = $('authorTabs');
  if (tabBar) tabBar.querySelectorAll('[data-autab]').forEach(b => b.classList.toggle('is-on', b.dataset.autab === 'works'));
  authorTabState.tab = 'works';
  authorTabState.works = [];
  authorTabState.favs = null;
  authorTabState.favPosts = null;
  authorTabState.posts = null;
  authorTabState.likes = null;
  authorTabState.myTags = null;
  authorTabState.visitorWorksHtml = null;
  authorTabState.visitorBlockedAll = false;
  authorTabState.visitorName = '';
  authorTabState.req++;
  // 换人 / 换页先把帖子区块收干净，别闪上一位的收藏
  const favPostsWrap = $('authorFavPostsWrap');
  if (favPostsWrap) favPostsWrap.style.display = 'none';
  const postsWrap = $('authorPostsWrap');
  if (postsWrap) postsWrap.style.display = 'none';
  // 右栏（作品数据卡 / 勋章墙）要等接口回来才知道有没有。
  // 2026-11-14 修：加载态不能先把右栏摘掉——那样档案卡会按整页宽画一遍，数据回来再收窄成左栏，
  // 整页横向抖一下（站长在 /u/ 主页上看到「勋章没渲染、左边占满」正是这 300 多毫秒）。
  // 现在加载态就把右栏那一列占住：灰条占位在，has-side 在，回填时只换内容不动列宽。
  // 右栏（作品数据卡 / 勋章墙）按上面的决策占位：占位与最终状态一致，中途不塌栏
  $('creatorCard').style.display = 'none';
  $('authorMedalsCard').style.display = 'none';
  const railOn = authorRailWillShow(isMine, name);
  if (railOn) authorRailShow(true); else authorRailHide();
  // 「找找」补全条也一样：只在自己主页的作品 tab 出现，换人 / 换页先收干净
  {
    const fs = $('authorFindStrip');
    if (fs) { fs.style.display = 'none'; fs.dataset.open = '0'; }
  }
  // 「作品已隐藏」提示条同理：换到别人的主页，上一位作者的隐藏状态不能留在这一页
  {
    const hs = $('authorHideStrip');
    if (hs) hs.style.display = 'none';
  }
  // 小程序直达链接补全条同理：换人先收干净，别把上一位（自己）的「补链接」条闪在别人主页骨架期。
  // 2026-12-17：这条和找找条一样带 dataset.open，一并复位，免得下次回自己主页继承上回的展开态
  {
    const ml = $('authorMiniLinkStrip');
    if (ml) { ml.style.display = 'none'; ml.dataset.open = '0'; }
  }
  // 造梦日志同样换人先收干净：上一位作者的日志不能闪在别人的主页上；
  // 新主页一律从作品 tab 起，日志视图（含广告位）连同旧内容一起收起来
  {
    const lg = $('authorLogs');
    const lv = $('authorLogsView');
    if (lg) { lg.style.display = 'none'; lg.innerHTML = ''; }
    if (lv) lv.style.display = 'none';
    const gal = $('authorGallery');
    if (gal) gal.style.display = '';
    authorLogsCache = [];
    authorLogsUid = '';
  }
  try {
    const r = await fetch('/api/authors/' + encodeURIComponent(name), { cache: 'no-store' });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error('authors http ' + r.status); e.status = r.status; throw e; }
    // 地址栏矫正（2026-11-13）：站内 data-nav 跳进来的还是 /u/<账号id> 或老地址，服务端 301 够不着
    //（那只管整页加载）。接口认出作者后，把地址栏 replaceState 成 canonical（个性地址优先），不刷新页面。
    if (data.slug && name !== data.slug && zmPath().startsWith('/u/')) {
      history.replaceState({}, '', zmUrl('/u/' + encodeURIComponent(data.slug)) + location.search);
    }
    // 有昵称就显示昵称（地址栏是 /u/id，链接不会失效）
    const shown = data.displayName || name;
    // 星梦期刊前三荣誉（定稿期）：名字后逐期列出「周榜第N期第X名」，多期折成 +N，完整名单 hover 看。
    // 进行中的期不贴（服务端只给 phase=closed），名次定了才是真荣誉，不会隔天就错。
    const jr = Array.isArray(data.journalRanks) ? data.journalRanks : [];
    const jrLabel = x => `${x.type === 'week' ? '周' : '月'}榜第${x.no}期第${x.rank}名`;
    const jrTip = jr.map(jrLabel).join('、');
    const jrHtml = jr.length
      ? jr.slice(0, 4).map(x => `<i class="jrn-rank-tag" title="星梦期刊 ${escapeHtml(jrLabel(x))}">${escapeHtml(jrLabel(x))}</i>`).join('') +
        (jr.length > 4 ? `<i class="author-tag-more" title="星梦期刊前三：${escapeHtml(jrTip)}">+${jr.length - 4}</i>` : '')
      : '';
    // 荣誉标签（含自动颁发的 GitHub 勋章）：名字旁挂小圆章，文字悬停看
    $('authorName').innerHTML = '@' + escapeHtml(shown) +
      (Array.isArray(data.tags) ? data.tags.map(t => t === CERT_TAG
        ? certPillHtml(data.cert)
        : tagBadgeHtml(t)).join('') : '') +
      jrHtml;
    // 头像：有图就盖上去，图挂了自动露出底下的首字母（不再留一块空白）
    paintAvatar($('authorAvatar'), shown, data.avatar);
    setTitle(`@${shown} 的作品`);
    // 自己的主页：名字旁显示「修改昵称」入口，页面底部放「注销账号」（低调、防误触）
    // 服务端回了 uid（id / 名字两种链接都认），双保险按它判
    const isMe = isMine || !!(state.user && data.uid && state.user.id === data.uid);
    // 造梦日志：与档案数据并行拉，不阻塞作品首屏
    loadAuthorLogs(data, isMe);
    // 背景：作者挑的那一条（没挑过时服务端也给默认值），本人多一个「换背景」的入口
    paintBandSkin(data.skin);
    const skinBtn = $('authorBandSkinBtn');
    if (skinBtn) {
      skinBtn.style.display = isMe ? 'inline-flex' : 'none';
      if (isMe) skinBtn.onclick = openSkinModal;
    }
    // 2026-11-14：本人主页的「修改昵称 / 个性地址」两个胶囊撤掉——都收进右上角「编辑主页」那个弹层了。
    // 留着会和「编辑主页」重复，手机端三个入口还会挤成两行（名字行 flex-wrap）
    const nickBtn = $('authorNickBtn');
    nickBtn.style.display = 'none';
    if (isMe) nickBtn.onclick = openNickModal;
    const slugBtn = $('authorSlugBtn');
    if (slugBtn) {
      slugBtn.style.display = 'none';
      if (isMe) {
        const cur = state.user.slug;
        slugBtn.innerHTML = `<span class="ico">${ic('link')}</span> ${escapeHtml(cur ? '/u/' + cur : '个性地址')}`;
        slugBtn.onclick = openSlugModal;
      }
    }
    const dangerRow = $('authorDangerRow');
    dangerRow.style.display = isMe ? 'block' : 'none';
    if (isMe) $('authorDelBtn').onclick = openDelAcc;
    // 数据看板替换旧的一句话统计（句子版元素保留兜底，接口没给新字段时退回旧文案）
    const grid = $('authorStatGrid');
    if (grid && data.totalUv !== undefined) {
      grid.innerHTML = authorStatGridHtml(data);
      $('authorStats').hidden = true;
    } else {
      $('authorStats').hidden = false;
      $('authorStats').innerHTML = `作品 ${data.total} · 累计获赞 ${data.totalLikes} · 被收藏 ${data.totalFavs || 0}`;
    }
    $('authorMeta').innerHTML = authorMetaHtml(data);
    // 嵌入我的网站：仅本人可见。每张作者页数据不同（slug/nick），换人必须重算链接
    paintAuthorEmbed(data, isMe);
    // 个人介绍：作者自己填的纯文本，填了才显示（textContent 天然不解析 HTML）
    if (bioEl) {
      bioEl.textContent = data.bio || '';
      bioEl.hidden = !data.bio;
    }
    // 外部主页：访客和本人都看得到（关注不了作者，至少给个能追过去的地方）；没填就整行收起来
    const linksEl = $('authorLinks');
    if (linksEl) {
      const ls = Array.isArray(data.links) ? data.links : [];
      linksEl.innerHTML = authorLinksHtml(ls);
      linksEl.hidden = !ls.length;
    }
    $('authorBadges').innerHTML = authorBadgesHtml(data.badges);
    // 右栏（2026-11-13）：勋章墙从档案卡挪到右边，「作品数据」入口卡的下面。
    // 作品数据卡仅本人可见；勋章墙人人可见（点亮过才显示）。
    // 2026-12-15：右栏还挂着 log-top / log-bottom 广告位，有可展示的广告时也得把右栏撑起来。
    const hasBadges = Array.isArray(data.badges) && data.badges.length > 0;
    authorRailCtx = { name, isMe, hasBadges };
    $('creatorCard').style.display = isMe ? '' : 'none';
    $('authorMedalsCard').style.display = hasBadges ? '' : 'none';
    // 占位判断（railOn）与实际一致时这里零布局变化；首次访问别人的页多一次扩栏，之后有记忆不再跳
    applyAuthorRail();
    // 别人的主页 + 作者绑定了账号：给「送灯火」直送入口（2026-11-13）。
    // 2026-12-04 送灯火全站下掉：canTip 恒 false、按钮常驻隐藏，onclick 与面板逻辑保留便于回滚。
    const tipBtn = $('authorTipBtn');
    if (tipBtn) {
      const canTip = false && !isMe && !!data.uid;
      tipBtn.style.display = canTip ? 'inline-flex' : 'none';
      if (canTip) tipBtn.onclick = () => {
        if (!state.user) { openAuth('login'); return; }
        if (typeof openAuthorTipPanelHook === 'function') openAuthorTipPanelHook(data.uid, shown);
      };
    }
    // 关注（2026-11-15）：别人的主页 + 作者绑了账号才显示。粉丝数挂在按钮上，
    // 所以「12 人关注」这类社会证明不用再占一行——没粉丝时按钮只写「关注」，不写 0。
    const followBtn = $('authorFollowBtn');
    if (followBtn) {
      const canFollow = !isMe && !!data.uid && !(state.user && state.user.id === data.uid);
      followBtn.style.display = canFollow ? 'inline-flex' : 'none';
      if (canFollow) {
        paintFollowBtn(followBtn, data.following, data.followers);
        followBtn.onclick = () => toggleFollow(data.slug || data.uid || name, followBtn);
      }
    }
    // 别人的主页 + 作者绑定了账号：给「私信」入口（站内一对一，不暴露任何外部联系方式）
    // 2026-11-19 起对所有人显示；资格不够也能进，输入框旁给「差哪一步」（服务端 reason）
    const dmEntry = $('authorDmBtn');
    if (dmEntry) {
      const canDm = !isMe && !!data.uid && !!(state.user && state.user.dmBeta);
      dmEntry.style.display = canDm ? 'inline-flex' : 'none';
      if (canDm) dmEntry.onclick = () => openDmWith(data.uid, shown);
    }
    // 自己的主页（2026-11-14 改版）：「编辑主页」+ 一行四个功能入口 + 作品/收藏/喜欢三个 tab。
    // 旧的「我的点赞 / 屏蔽管理」胶囊行撤掉——点赞变成 tab，屏蔽管理收进「全部功能」，主页更干净
    const toolsEl = $('authorTools');
    toolsEl.style.display = 'none';
    toolsEl.innerHTML = '';
    bindAuthorOwnerTools(isMe);
    // 作品数据入口卡（右栏，仅本人的卡）：一键打开「作品数据」面板（浏览/点赞/收藏/评论 + 近 7 天趋势）。
    // 右栏整体显隐与勋章墙一起在上方统一处理，这里只绑事件
    $('ccEnterBtn').onclick = () => openStats('data');
    // 本人的作品数据卡：先给一句「近 7 天被谁看了多少次」当回访理由（2026-12-10）。
    // 接口失败或没别人看过就保留原文案，不摆一排 0 打击人。
    if (isMe) {
      const ccDesc = document.querySelector('#creatorCard .cc-title span');
      if (ccDesc) {
        fetch('/api/me/work-surface-stats?days=7', { cache: 'no-store' })
          .then(r => r.ok ? r.json() : null)
          .then(d => {
            const t = d && d.totals;
            if (!t || !t.impPv) return;
            ccDesc.textContent = `近 7 天被看到 ${t.impPv} 次 · 点开 ${t.clkPv} 次，点进来看看`;
          }).catch(() => {});
      }
    }
    // 作品流：三个 tab 共用 #authorGallery，数据先备好（收藏/点赞按需拉，切过去才请求）
    authorTabState.works = Array.isArray(data.works) ? data.works : [];
    authorTabState.favs = null;
    authorTabState.favPosts = null;
    authorTabState.posts = null;
    authorTabState.likes = null;
    authorTabState.myTags = null;     // 换人 / 重进作者页：标签关注缓存作废，切到「我的标签」重拉
    authorTabState.loading = false;   // 数据到位，解开 tab 锁，骨架卡由下面的 setAuthorTab / 直绘替换
    if (isMe) {
      // 自己把主页作品收起来了：作品 tab 顶上挂一条「已隐藏」，一键恢复（开关本身在「编辑主页」里）
      paintAuthorHideStrip();
      setAuthorTab('works');
    } else {
      // 访客：作者选择了只公开档案 —— 服务端已经把 works 收成空数组，这里换成一句说明而不是「还没作品」
      const gallery = $('authorGallery');
      gallery.innerHTML = data.hideWorks
        ? authorHiddenNoteHtml(shown)
        : data.blockedAll
          ? authorBlockedNoteHtml(shown)
          : (authorTabState.works.map(w => cardHtml(w)).join('') ||
             '<div class="empty" style="grid-column:1/-1"><p>这位作者还没有作品</p></div>');
      if (data.blockedAll) {
        const ub = $('auUnblockAll');
        if (ub) ub.onclick = () => unblockAuthorAll(name, ub);
      }
      bindCards(gallery);
      // 从日志 tab 切回作品时按这份原样还原：访客看到的可能是「只公开档案 / 已屏蔽」说明而不是作品卡
      authorTabState.visitorWorksHtml = gallery.innerHTML;
      authorTabState.visitorBlockedAll = !!data.blockedAll;
      authorTabState.visitorName = name;
    }
    // 入驻引导：只给「还没入驻的访客」看（本人和已登录作者都不需要被推销）
    const joinEl = $('authorJoin');
    if (joinEl) {
      joinEl.style.display = isMe || state.user ? 'none' : '';
      if (!isMe && !state.user) {
        // 与右上角「＋ 提交作品」同一条打开链路（含草稿恢复），注册引导在弹窗里完成
        $('authorJoinBtn').onclick = () => $('openUpload').click();
      }
    }
  } catch (e) {
    // 失败也要把加载态收干净：占位的「–」留着会让人以为这位作者数据全是空的
    authorTabState.loading = false;
    $('authorStatGrid').innerHTML = '';
    // 404 才是「作者不存在」；网络类失败给一个当场重试的口子，别让人刷新整页
    const missing = e && e.status === 404;
    $('authorGallery').innerHTML = missing
      ? '<div class="empty" style="grid-column:1/-1"><p>作者不存在</p></div>'
      : '<div class="empty" style="grid-column:1/-1"><p>主页暂时没加载出来，<button type="button" class="link-btn" id="auRetryBtn">点这里重试</button></p></div>';
    const retryBtn = $('auRetryBtn');
    if (retryBtn) retryBtn.onclick = () => loadAuthor(name);
    // 右栏（2026-11-15）：失败不再无脑塌栏——塌了左栏就从两栏跳回整页宽，整页横跳一下。
    // 占了位的守住：本人的「作品数据」卡是纯静态的，直接亮出来顶住右栏；
    // 别人的（上次见过勋章墙）用一行灰字占住位置；只为右栏广告占的位就只留广告，别摆假勋章墙。
    if (isMine) {
      $('creatorCard').style.display = '';
      $('authorMedalsCard').style.display = 'none';
      authorRailShow(false);
    } else if (authorSideHasAd()) {
      $('creatorCard').style.display = 'none';
      $('authorMedalsCard').style.display = 'none';
      authorRailShow(false);
    } else if (railOn) {
      $('creatorCard').style.display = 'none';
      $('authorMedalsCard').style.display = '';
      $('authorBadges').innerHTML = '<div class="me-fav-empty">勋章墙没能加载出来</div>';
      authorRailShow(false);
    } else {
      authorRailHide();
    }
  }
}

// ---------- 榜单 ----------
// H5 榜单页：真正的「榜」——按周期（7日榜/30日榜/总榜）+ 维度（综合/点赞/收藏/灯火/访客）排名，
// 数据走专用接口 /api/rank（与 PC 排行榜同一套后端），形态作次级筛选。
// 不再是首页换皮：首页是「浏览」（形态/分类/时间/最新），榜单是「排名」（周期+维度）。
// 默认近30日榜（2026-12-12 站长定）：高光榜换成默认后被证明不公平——它是「历史最佳 7 天」永久留档，
// 前 20 里 12 件的高光窗口已过去 14 天以上，一件作品靠一次爆发能永远占位，也不受现在的点赞/点击影响。
// 近30日榜池子是近 30 天上架的 512 件（占全站 60%），按日均分排、点击计分，是同场竞技里最平衡的一张。
// 高光榜仍在选项里（排最后），但只当荣誉墙，不再当榜单门面。URL ?period= 照旧可指定。
// 2026-11-08 起「本周热榜」下线（与新作7日榜高度重叠），后端代码保留、旧链接仍可用。
const rankH5 = { type: '全部', period: 'month', by: 'hot' };
let rankPage = 1;
let rankHasMore = false;
// 周期：日榜=全站作品当日新增数据 / 7日榜=近 7 天上架 / 30日榜=近 30 天 / 总榜=全部 / 高光=历史最佳 7 天
// 这里说「日」不说「周/月」：滚动窗口按天数算，星梦期刊才按自然周 / 自然月归档，两个概念别混。
// 2026-12-07 补日榜（Product of the Day：每天 0 点结算、次日归档出「昨日之星」）。
// 2026-12-08 站长拍板回退：period=week 恢复「新作7日榜」原口径，撤掉「本周日冠军周榜」入口，日榜保留。
// 2026-12-08 再加「7日飙升榜」（weekhot）：全站作品按近 7 天新增数据排名（不限上架日），
// 复用后端现成的 weekhot 口径（赞×2+藏×3+评×3+访客×1+跳转×0.1+回访加分），11-08 曾下线，这次作为独立榜位恢复入口。
// 2026-12-12：胶囊顺序跟着默认周期走——近30日榜排第一（默认），高光退到末位（荣誉墙）。
// 同日再加「30日飙升榜」（monthhot）：飙升从单窗口扩成 7 天 / 30 天两档——7 天看本周谁在动，
// 30 天样本大 4 倍、噪声小，给老作品一个「这个月还在被点、被赞」也上得了榜的位置。
// 胶囊只有两个字的位置，全称「近7日榜 / 近30日榜」放不下，这里用「近7日 / 近30日」，规则文案里写全称。
// 七个格子 375 宽放不下（每格不到 50px），.rk-seg 改成「够宽就平分、不够宽横滑」。
const RANK_PERIODS = [
  { value: 'month', label: '近30日' },
  { value: 'week', label: '近7日' },
  { value: 'weekhot', label: '7日飙升' },
  { value: 'monthhot', label: '30日飙升' },
  { value: 'day', label: '日榜' },
  { value: 'all', label: '总榜' },
  { value: 'peak', label: '高光' }
];
// 排序维度：与 PC 排行榜的 by 一一对应（hot/likes/favs/uv）。
// 「灯火」维度 2026-12-04 随送灯火下线撤掉；老链接 ?by=tips 在 loadRank 里有白名单兜底回落 hot。
// 胶囊文案**不带「榜」字**（2026-11-13 站长要求）：四个两字词在 375 宽的手机上一行放得下；
// 带「榜」字时多出字宽，最后一个「访客」被挤出屏幕、整行要横滑，行高也被撑起来。
// hint 是选这个维度后显示在胶囊下方的计分说明（与小程序榜单页同款文案）
const RANK_BYS = [
  { value: 'hot', label: '综合', hint: '获赞×2 ＋ 收藏×3 ＋ 评论×3 ＋ 访客×1（超 40 人部分按 0.4 折算） ＋ 跳转人数×0.1（日榜 / 7日飙升 / 30日飙升 / 近7日榜 / 近30日榜 / 总榜计入，按人去重、多形态合并） ＋ 回访加分（回访次数×0.01，第 2 次打开起算，同一人最多计 10 次、最多再 +0.1；2026-12-04 起灯火不计分）' },
  { value: 'likes', label: '点赞', hint: '按点赞数排序，同一人重复点赞只算一次' },
  { value: 'favs', label: '收藏', hint: '按收藏数排序，收藏需要登录账号' },
  { value: 'uv', label: '访客', hint: '按访客人数排序，一个人只算一位；网页 / 小程序 / App 同一套认人规则' }
];
// 当前行右侧的分数文案（与小程序榜单页同口径）：综合=热度，其余=人数口径；高光榜=高光分
function rankMetricText(by, w) {
  if (by === 'likes') return (w.likes || 0) + ' 人点赞';
  if (by === 'favs') return (w.favs || 0) + ' 人收藏';
  if (by === 'uv') return (w.uv || 0) + ' 人访问';
  if (rankH5.period === 'peak') return '高光 ' + (w.hotScore || 0);
  if (rankH5.period === 'day') return '今日 ' + (w.hotScore || 0);
  // 两个飙升窗口统一写「飙升」：胶囊上已经写着 7日 / 30日，行尾再带天数会把数字挤出屏幕
  // （375 实测第 4 行「30日飙升 64」的 64 被裁）——窗口由上面选中的那一格表达。
  if (rankH5.period === 'weekhot' || rankH5.period === 'monthhot') return '飙升 ' + (w.hotScore || 0);
  if (rankH5.period === 'week') return '日均 ' + (w.hotScore || 0);
  if (rankH5.period === 'month') return '日均 ' + (w.hotScore || 0);
  return '热度 ' + (w.hotScore || 0);
}

// 2026-12-07 榜单页顶部动态条整条撤掉：昨日之星/今日领先/近 7 天数字首页已有，
// 榜单页再铺一遍既重复又把筛选栏上方挤成一坨；/api/today 仍留给首页和其他端用。

// 榜单筛选栏（参考小程序榜单页）：周期分段器 + 维度胶囊行 + 计分说明。
// 形态筛选不再放到 H5 榜单页（小程序同款没有；/api/rank 的 type 参数仍支持，URL 带参可分享）
function renderRankFilterBarH5() {
  // 周期分段器（7日榜/30日榜/总榜）：胶囊容器里三段平分，选中项白底浮起
  const periodRow = $('rankPeriodRow');
  if (periodRow) {
    periodRow.innerHTML = RANK_PERIODS.map(p =>
      `<button type="button" class="rk-seg-item${rankH5.period === p.value ? ' on' : ''}" data-period="${p.value}">${p.label}</button>`
    ).join('');
    periodRow.onclick = e => {
      const b = e.target.closest('.rk-seg-item');
      if (!b || rankH5.period === b.dataset.period) return;
      rankH5.period = b.dataset.period;
      // Umami 榜单偏好（2026-12-18）：H5 周期分段器
      trackUmami('rank_period_click', {
        action: 'period', period: rankH5.period, by: rankH5.by, surface: 'h5'
      });
      renderRankFilterBarH5();
      loadRankListH5(true);
    };
    // 七个周期在 375 宽放不下（每格 44px，「30日飙升」要 5 个字），.rk-seg 允许横滑。
    // 重绘会重置 scrollLeft，这里把选中项滚回可视区中间，免得点完「高光」自己跳回开头看不到选中态。
    // 同时在「还能往哪边滑」时给那一侧加渐隐（.can-scroll / .can-scroll-left），
    // 否则第七格「高光」被裁掉一半、看不出还有内容。
    const syncSeg = () => {
      const canScroll = periodRow.scrollWidth > periodRow.clientWidth + 1;
      const maxLeft = periodRow.scrollWidth - periodRow.clientWidth;
      periodRow.classList.toggle('can-scroll', canScroll && periodRow.scrollLeft < maxLeft - 2);
      periodRow.classList.toggle('can-scroll-left', canScroll && periodRow.scrollLeft > 2);
    };
    periodRow.onscroll = syncSeg;
    requestAnimationFrame(() => {
      const on = periodRow.querySelector('.rk-seg-item.on');
      if (on) {
        const target = on.offsetLeft - (periodRow.clientWidth - on.offsetWidth) / 2;
        periodRow.scrollLeft = Math.max(0, Math.min(target, periodRow.scrollWidth - periodRow.clientWidth));
      }
      syncSeg();
    });
  }
  // 维度胶囊行（综合/点赞/收藏/灯火/访客），下方一行计分说明跟着选中维度变
  const byRow = $('rankByRow');
  if (byRow) {
    byRow.innerHTML = RANK_BYS.map(b =>
      `<button type="button" class="rk-dim${rankH5.by === b.value ? ' on' : ''}" data-by="${b.value}">${b.label}</button>`
    ).join('');
    byRow.onclick = e => {
      const b = e.target.closest('.rk-dim');
      if (!b || rankH5.by === b.dataset.by) return;
      rankH5.by = b.dataset.by;
      // Umami 榜单偏好（2026-12-18）：H5 维度胶囊
      trackUmami('rank_period_click', {
        action: 'by', period: rankH5.period, by: rankH5.by, surface: 'h5'
      });
      renderRankFilterBarH5();
      loadRankListH5(true);
    };
    // 维度胶囊较多时右边缘渐隐提示可横滑（不溢出则不显示，末项完整）
    requestAnimationFrame(() => {
      byRow.classList.toggle('can-scroll', byRow.scrollWidth > byRow.clientWidth + 1);
    });
  }
  const hintLine = $('rankHintLine');
  if (hintLine) {
    // 计分说明跟着「排序 + 周期」走（与 PC 图例同文案）
    // 2026-12-07 末尾追加徽章引导：上榜的人从这里知道可以去领专属徽章（固定文案，无注入面）
    hintLine.innerHTML = byLegend(rankH5.by, rankH5.period)
      + '　<a href="/medals#embedBand" style="color:var(--primary,#5b5bd6);white-space:nowrap">领专属徽章 →</a>';
  }
}

// 进入榜单/切换筛选：回到第 1 页重新拉
async function loadRankH5() {
  renderRankFilterBarH5();
  await loadRankListH5(true);
}

// 排名列表行（参考小程序榜单页）：名次 + 封面 + 标题/作者/标签 + 右侧分数与时间
// 高光区间文本：起始日期一律带年份（2026-10-31~11-06），跨年时结束日期也带年份
function peakRangeTxt(from, to) {
  const f = String(from || '');
  const t = String(to || '');
  if (!f) return t;
  if (!t) return f;
  return f + '~' + (f.slice(0, 4) === t.slice(0, 4) ? t.slice(5) : t);
}

function rankRowHtml(w, i) {
  const top = i < 3 ? ' top' + (i + 1) : '';   // 前三名金银铜
  // 三行结构（2026-11-12 用户反馈）：第一行名字，第二行一句话简介（小一号浅灰，和名字区分开），
  // 第三行作者 · 形态 + 分类胶囊。拆分口径与首页卡片一致（cardTitleLines）。
  const [rkName, rkIntro] = cardTitleLines(w);
  const cover = w.thumb
    ? `<img class="rk-cover" src="${imgUrl(w.thumb, 400)}" srcset="${imgSet(w.thumb)}" sizes="(max-width: 640px) 30vw, 96px" alt="${escapeHtml(w.title)}" loading="lazy" />`
    : `<div class="rk-cover rk-cover-empty">${escapeHtml((w.title || '?').slice(0, 1))}</div>`;
  const isNew = w.isNew ? '<span class="rk-new">NEW</span>' : '';
  // 上架天数缀在名字后面：小字浅色弱化，今天刚上架的交给 NEW 角标
  const age = workAgeText(w) ? `<span class="rank-age">${workAgeText(w)}</span>` : '';
  // 高光榜：首次进榜 7 天内的作品标「新上榜」，右侧副行换成高光区间（哪几天、用了几天）
  const entry = w.isNewEntry && rankH5.period === 'peak' ? '<span class="rk-new">新上榜</span>' : '';
  // 高光窗口还在最近刷新的作品标「冲榜中」；已有「新上榜」角标的不重复挂
  const live = w.peakLive && rankH5.period === 'peak' && !w.isNewEntry ? '<span class="rk-new rk-live" title="高光窗口最近还在刷新，分数持续更新中">冲榜中</span>' : '';
  // 总榜新作加成：服务端只给系数 >1 的作品带 newBoost，前端挂角标提醒「排序占了便宜，分数没涨」
  const boost = w.newBoost ? '<span class="rk-new" title="上架 14 天内的新作加成：首 7 天 ×1.3、8–14 天 ×1.15，只影响总榜排序，不改变分数">新作加成</span>' : '';
  // 日榜中具备昨日之星冠军资格的实时第一名 = 今日领先（2026-12-22 起不再强绑真实第一名）；
  // 2026-12-09 站长反馈角标统一排在标题后，标题左边缘不再被挤动
  const star = w.isStar && rankH5.period === 'day' ? '<span class="rk-star-tag">今日领先</span>' : '';
  const feat = w.featured ? '<span class="rk-tag">精选</span>' : '';
  // 高光榜副行：区间 + 天数分两行（窄屏 10px 下「高光 2026-10-28~11-03 · 7 天」会把标题挤没）
  const sub = rankH5.period === 'peak' && w.peakFrom
    ? `<span class="rk-date">${peakRangeTxt(w.peakFrom, w.peakTo)}</span><span class="rk-days">${w.peakDays} 天</span>`
    : formatDate(w.createdAt);
  return `
    <div class="rk-row" data-id="${w.id}">
      <span class="rk-num${top}">${i + 1}</span>
      ${cover}
      <div class="rk-main">
        <div class="rk-title-line">${entry}${live}<span class="rk-title">${escapeHtml(rkName)}</span>${age}${star}${isNew}${boost}</div>
        ${rkIntro ? `<div class="rk-intro">${escapeHtml(rkIntro)}</div>` : ''}
        <div class="rk-meta-line"><span class="rk-sub">${escapeHtml(w.authorName || '匿名')} · ${escapeHtml(w.type || '')}</span><span class="rk-tags"><span class="rk-tag">${escapeHtml(w.category)}</span>${feat}</span></div>
        ${rankH5.period === 'all' && w.outClicks ? `<div class="rk-clicks-line"><span class="rk-tag rk-tag-clicks" title="详情页里点「跳转产品主页 / 源码 / 下载」这类按钮、真的跳出本站去看了，累计 ${w.outClicks} 次：点一次记一次，同一个人点十次就是十次，同一件作品挂了两个链接各算一次。这一项只做展示，不进总榜综合分——小程序不允许跳到站外，小程序作品天生拿不到这一项，算进总分等于给网页作品白送分">↗ 跳转 ${w.outClicks} 次</span></div>` : ''}
      </div>
      <div class="rk-metric">
        <span class="rk-metric-text">${rankMetricText(rankH5.by, w)}</span>
        ${rankH5.period === 'all' && rankH5.by === 'hot' && w.avgScore != null
          ? `<span class="rk-avg" title="日均 = 累计分 ÷ 在站天数（不足 7 天按 7 天算），只做参考，不参与总榜排序">日均 ${w.avgScore}</span>`
          : ''}
        <span class="rk-metric-sub">${sub}</span>
      </div>
    </div>`;
}

// ---------- 切榜过渡（2026-12-12）----------
// 站长反馈：切榜有时要好几秒，旧榜一动不动，然后整块突然换成另一张榜，还以为点漏了或者崩了。
// H5（#rankListH5）和 PC（#rankList）共用一套：
//   1) 切榜瞬间给列表打上 .is-swapping（CSS 里压暗 + 降饱和，但 2026-12-16 起不再 pointer-events:none：
//      高光榜冷缓存能等 3.5 秒，锁死点击会让站长以为详情页点不动了）；
//   2) 列表上方插一行「正在切换到 xx…」+ 转圈（.rk-busy，是列表的兄弟节点，
//      不在被 innerHTML 整体替换的容器里，换榜时不会被一起刷掉）；
//   3) 新数据渲染完撤掉压暗、整块淡入 280ms，视觉上「换」这个动作才有着落。
// 只有真正换了周期/维度才说「正在切换」；同一个选择重新进页面说「正在刷新」；
// 一条都没渲染过就说「加载中」，别让首屏误以为是从别处切过来的。
let rankH5ShownSig = '';   // 上一次渲染成功的「周期|维度|形态」签名
let rankPcShownSig = '';
const rankBusyTimer = {};   // listId -> 延迟露面定时器（快切时要在结束前掐掉）
// 榜单结果缓存（2026-12-14）：切一次榜服务端要全站过滤+排序+序列化几十行，
// 切回刚看过的那一榜却是完全相同的数据，没必要再等一趟。按查询签名缓存 30 秒，
// 链路里服务端自身还有 20 秒缓存，名次最多滞后半分钟，换来的却是「切回去秒开」。
// 这里只缓存榜单行展示数据（服务端 brief=1 已剥掉个人态），登录用户也不会串号。
const RANK_CLIENT_TTL = 30000;
const rankH5Cache = {};   // '周期|维度|形态|条数' -> { at, data }
const rankPcCache = {};   // '周期|维度|条数|形态|分类' -> { at, data }
function rankBusyBar(listId) {
  let bar = document.getElementById(listId + 'Busy');
  if (bar) return bar;
  const list = $(listId);
  if (!list || !list.parentNode) return null;
  bar = document.createElement('div');
  bar.id = listId + 'Busy';
  bar.className = 'rk-busy';
  bar.hidden = true;
  // role=status + aria-live：读屏用户也听得到「正在切换」，不用盯着屏幕猜
  bar.setAttribute('role', 'status');
  bar.setAttribute('aria-live', 'polite');
  bar.innerHTML = '<i class="rk-spin" aria-hidden="true"></i><span></span>';
  list.parentNode.insertBefore(bar, list);
  return bar;
}
function rankSwapStart(listId, label) {
  const list = $(listId);
  if (!list) return;
  // 必须先摘掉 .rk-fade：它的 animation-fill-mode:both 会一直压着 opacity=1，
  // 不摘的话第二次起「压暗」根本不生效（自测里 opacity 一直是 1 就是栽在这）。
  list.classList.remove('rk-fade');
  list.classList.add('rank-swap', 'is-swapping');
  const bar = rankBusyBar(listId);
  if (!bar) return;
  const span = bar.querySelector('span');
  if (span) span.textContent = label;
  // 忙碌条延迟 220ms 才露面：榜单几十毫秒就回来时只做「压暗 + 淡入」，
  // 不插行、不把下面内容顶下去又弹回来；真的慢（站长遇到的几秒）才出现转圈。
  clearTimeout(rankBusyTimer[listId]);
  rankBusyTimer[listId] = setTimeout(() => { bar.hidden = false; }, 220);
}
function rankSwapEnd(listId) {
  clearTimeout(rankBusyTimer[listId]);
  const list = $(listId);
  if (list) {
    list.classList.remove('is-swapping');
    // 先摘类再读一次布局，动画才会重播：否则连续切榜只有第一次有淡入
    list.classList.remove('rk-fade');
    void list.offsetWidth;
    list.classList.add('rk-fade');
  }
  const bar = document.getElementById(listId + 'Busy');
  if (bar) bar.hidden = true;
}
// 失败：撤掉压暗和忙碌条，旧榜原样留着（总比一片空好看），错误提示照旧交给 toast
function rankSwapFail(listId) {
  clearTimeout(rankBusyTimer[listId]);
  const list = $(listId);
  if (list) list.classList.remove('is-swapping');
  const bar = document.getElementById(listId + 'Busy');
  if (bar) bar.hidden = true;
}

// 榜单列表：走专用排名接口 /api/rank（与 PC 排行榜同一套后端），按周期+维度排序
// 2026-12-12 切榜竞态：按钮挨着点，两个请求同时在飞，旧响应后到会盖掉新榜（标签写着飙升、内容是 7 日榜）。
// 用自增序号只认最后一次请求的响应，晚回来的旧响应直接丢弃。
let rankH5ReqSeq = 0;
async function loadRankListH5(reset) {
  const box = $('rankListH5');
  if (!box) return;
  const seq = ++rankH5ReqSeq;
  // 切榜过渡：签名跟上次渲染成功的比，区分「切到另一个榜」和「同一个选择重新进页面」
  const h5Sig = `${rankH5.period}|${rankH5.by}|${rankH5.type}`;
  let h5Label = '榜单加载中…';
  if (box.children.length) {
    if (h5Sig === rankH5ShownSig) h5Label = '正在刷新榜单…';
    else {
      const p = (RANK_PERIODS.find(x => x.value === rankH5.period) || {}).label || '';
      const b = (RANK_BYS.find(x => x.value === rankH5.by) || {}).label || '';
      h5Label = `正在切换到「${p} · ${b}」…`;
    }
  }
  rankSwapStart('rankListH5', h5Label);
  const tParam = rankH5.type !== '全部' ? `&type=${encodeURIComponent(rankH5.type)}` : '';
  const cacheKey = `${h5Sig}|100`;
  const hit = rankH5Cache[cacheKey];
  try {
    let list;
    if (hit && Date.now() - hit.at < RANK_CLIENT_TTL) {
      list = hit.data;   // 同一张榜 30 秒内切回来，直接复用，不再发请求
    } else {
      // /api/rank 不支持翻页（一次性返回 limit 条），榜单取前 100 直接渲染，无「加载更多」
      // brief=1：服务端只下发榜单行要用的字段，体积从 ~3.6KB/行砍到 ~1KB/行
      const url = `/api/rank?period=${rankH5.period}&by=${rankH5.by}&limit=100&brief=1${tParam}`;
      list = await (await fetch(url)).json();
      rankH5Cache[cacheKey] = { at: Date.now(), data: list };
    }
    if (seq !== rankH5ReqSeq) return;   // 期间又切了榜，这次的结果已经过期
    box.innerHTML = '';
    if (!Array.isArray(list) || !list.length) {
      box.innerHTML = '<div class="empty" style="grid-column:1/-1"><p>'
        + (rankH5.period === 'peak'
          ? '高光榜还在攒数据：作品最亮的 7 天里访客满 10 人、有真实互动（赞/藏/评/灯火）才会留档，先看看别的榜？'
          : rankH5.period === 'day'
            ? '今天还没有作品有当日新增数据，明天的日榜见；可以先看近7日榜或近30日榜'
            : rankH5.period === 'weekhot'
              ? '近 7 天还没有作品有新增数据，过两天再来看看飙升榜；也可以先看近30日榜'
              : rankH5.period === 'monthhot'
                ? '近 30 天还没有作品有新增数据，先看近30日榜或总榜'
              : '这个榜单还没有作品，换个周期或筛选试试？')
        + '</p></div>';
    } else {
      box.innerHTML = list.map((w, i) => rankRowHtml(w, i)).join('');
      bindCards(box);
      wsObserveRank();
      bindRankSurfaceClicks();
    }
    rankH5ShownSig = h5Sig;
    rankSwapEnd('rankListH5');   // 撤压暗 + 新榜淡入
    const more = $('rankMoreH5');
    if (more) more.style.display = 'none';
  } catch {
    if (seq !== rankH5ReqSeq) return;
    rankSwapFail('rankListH5');   // 失败保留旧榜，别把人晾在一片压暗的空列表上
    showToast('榜单加载失败', undefined, 'err');
  }
}

// ---------- 榜单（PC）----------
// PC 保持原来的综合分排行榜：周期 / 排序维度 / 形态 / 分类 四个下拉 + 排行榜行。
// H5 移动端走上面那套小程序橱窗同款筛选栏（loadRankH5），两套互不影响，共用「今日动态」。
// 默认周期与 H5 对齐为近30日榜（2026-12-12 站长定）；URL ?period= 仍可覆盖。
// 2026-12-23 站长定：撤掉「数量」下拉，默认先出 30 条，滚到底按 offset 下拉自动续页（每批 30 条）。
const RANK_PC_PAGE = 30;
const RANK_PC_MAX_OFFSET = 500;   // 与 /api/rank 的 offset 上限一致，到顶就不再请求
const rankState = { period: 'month', by: 'hot', type: '全部', cat: '全部' };

// ---------- PC 榜单筛选记忆（2026-12-10）----------
// 这排四项（周期/排序/形态/分类）与首页筛选行口径不同，记忆也分家存，互不覆盖。
// 只有勾了「记住」才落盘；取消勾选就删掉存档，下次打开是真·默认。
// 分享链接里的 ?period= / ?by= / ?category= 等优先于本机存档——否则站长发出去的带参链接
// 会被访客自己的旧选择盖掉；存档只填 URL 没指定的那几项。
const RANK_MEM_KEY = 'dm_rank_remember';
const RANK_SEL_KEY = 'dm_rank_sel';
let rankRememberOn = (() => { try { return localStorage.getItem(RANK_MEM_KEY) === '1'; } catch { return false; } })();
let rankRestored = false;   // 只在本页首次进榜单时恢复，别把用户本次会话手点的选择又盖回旧值
function readRankSaved() {
  if (!rankRememberOn) return null;
  try {
    const s = JSON.parse(localStorage.getItem(RANK_SEL_KEY) || 'null');
    return s && typeof s === 'object' ? s : null;
  } catch { return null; }
}
function restoreRankSaved() {
  if (rankRestored || isH5View()) return;   // H5 是另一套胶囊筛选，不吃这份存档
  rankRestored = true;
  const s = readRankSaved();
  if (!s) return;
  const q = new URLSearchParams(location.search);
  if (!q.has('period') && Object.prototype.hasOwnProperty.call(PERIOD_SHORT, s.period)) rankState.period = s.period;
  if (!q.has('by') && RANK_BYS.some(b => b.value === s.by)) rankState.by = s.by;
  // 旧存档里的 limit 字段忽略：数量下拉 12-23 撤掉，统一按 30 条起批 + 下拉续页
  // 形态/分类是后台下发的候选，跟首页 readSavedFilters 一样只挡脏值；显示时统一走 escapeHtml
  if (!q.has('type') && typeof s.type === 'string' && s.type.length && s.type.length <= 30 && TYPES.includes(s.type)) rankState.type = s.type;
  if (!q.has('category') && typeof s.cat === 'string' && s.cat.length && s.cat.length <= 30) rankState.cat = s.cat;
}
function saveRankSel() {
  if (!rankRememberOn) return;
  try {
    localStorage.setItem(RANK_MEM_KEY, '1');
    localStorage.setItem(RANK_SEL_KEY, JSON.stringify({
      period: rankState.period, by: rankState.by,
      type: rankState.type, cat: rankState.cat
    }));
  } catch { /* 隐私模式存不了，本次会话内照样按当前选择生效 */ }
}
function setRankRemember(on) {
  rankRememberOn = !!on;
  try {
    if (rankRememberOn) localStorage.setItem(RANK_MEM_KEY, '1');
    else { localStorage.removeItem(RANK_MEM_KEY); localStorage.removeItem(RANK_SEL_KEY); }
  } catch { /* 隐私模式同上 */ }
  syncRankRemember();
  if (rankRememberOn) saveRankSel();   // 勾上就把当前这套一起记下，不用再点一次筛选
}
function syncRankRemember() {
  const el = $('rankRemember');
  if (el && el.checked !== rankRememberOn) el.checked = rankRememberOn;
}

// PC 排序下拉按钮上显示的是「排序：xxx」，不再带「按」字，避免「排序 按访问次数」读着别扭
// tips 映射 2026-12-04 撤（打赏人数维度随送灯火下线一并下掉）；BY_SCORE_LABEL 同理
const BY_SHORT = { hot: '综合', likes: '点赞', favs: '收藏', pv: '访问次数', uv: '访问人数' };
// 榜单行右侧（窄屏）只显示当前维度的一个大数字，label 跟着排序走
const BY_SCORE_LABEL = { hot: '热度', likes: '获赞', favs: '收藏', pv: '访问', uv: '访客' };
// 图例一句话说明跟着排序走：选什么排序，下面就解释什么
const BY_LEGEND = {
  hot: '综合分 = 获赞×2 + 收藏×3 + 评论×3 + 访客人数×1 + 跳转人数×0.1 + 回访加分（回访次数×0.01，同一人最多再 +0.1）',
  likes: '按累计获赞数排序：作品上架以来收到的点赞，同一身份只计 1 次',
  favs: '按累计被收藏数排序：作品上架以来被收藏的次数',
  pv: '按访问次数排序：所选周期内详情页被打开的次数，同一个人反复打开也会累加；访问次数只做展示，计分用的是访客人数',
  uv: '按访客人数排序：所选周期内有多少人打开过详情页，一个人只算 1 个；综合分里的访客分就是它 ×1，反复回来看还会攒一点回访加分（回访次数×0.01，第 2 次打开起算，同一人最多计 10 次、最多再 +0.1 分）（网页 / 小程序 / App 同一套认人规则）'
};
// weekhot 2026-12-08 恢复为正式入口「7日飙升榜」（全站按近 7 天新增排名），
// SHORT/HINT/byLegend 三处口径跟着一起改，别再留「本周热榜」的旧叫法。
const PERIOD_SHORT = { day: '日榜', weekhot: '7日飙升榜', monthhot: '30日飙升榜', week: '近7日榜', month: '近30日榜', all: '总榜', peak: '高光榜' };
const PERIOD_HINT = {
  day: '日榜 · 全站作品按当日新增数据真实排名，不限上架日、不因冠军休赛剔除作品；连续夺冠 3 天后休赛 7 个自然日只影响「昨日之星」冠军资格，第 8 天恢复资格，次日 0 点结算出「昨日之星」',
  weekhot: '7日飙升榜 · 全站作品按近 7 天新增数据排名（含跳转），不限上架日，老作品也能上榜',
  monthhot: '30日飙升榜 · 全站作品按近 30 天新增数据排名（含跳转），不限上架日；样本比 7 日大 4 倍，噪声更小',
  week: '近7日榜 · 只收近 7 天上架的作品，按日均分排，不足 3 天按 3 天算',
  month: '近30日榜 · 只收近 30 天上架的作品，按日均分排，不足 7 天按 7 天算',
  all: '总榜 · 全部作品（上架 14 天内的新作有排序加成）',
  peak: '高光榜 · 每件作品最亮的 7 天，高光时刻永久留档'
};
// 图例一句话说明跟着「排序 + 周期」走（weekhot 分支仅剩旧链接会用到）
function byLegend(by, period) {
  if (period === 'day') {
    if (by === 'hot') return '每日之星分 = 当天获赞×2 + 收藏×3 + 评论×3 + 跳转人数×0.1 + 当天访客×1（超 40 人部分按 0.4 折算）+ 回访加分；全站公开作品按当日新增分真实排名（不限上架日，休赛作品照常占位），连续夺冠 3 天后休赛 7 个自然日、第 8 天起恢复资格只约束「昨日之星」冠军评选，次日 0 点结算出「昨日之星」';
    if (by === 'likes') return '日榜按当天新增获赞排序（点赞时间戳自 2026-11-07 起记录，之前的赞不计）';
    if (by === 'favs') return '日榜按当天新增收藏排序';
    if (by === 'pv' || by === 'uv') return '日榜按当天的访问次数 / 访客人数排序，访客按人去重';
  }
  // 飙升榜两个窗口共用一套文案，只换天数（2026-12-12）：数字写错最容易糊弄人，
  // 所以天数从变量拼，不复制一段「近 7 天」的旧句子改字。
  if (period === 'weekhot' || period === 'monthhot') {
    const ncn = period === 'monthhot' ? '30' : '7';
    if (by === 'hot') return `飙升分 = 近 ${ncn} 天获赞×2 + 收藏×3 + 评论×3 + 跳转人数×0.1 + 访客×1（超 40 人部分按 0.4 折算）+ 回访加分；跳转按人去重，同一件作品有多个形态链接时也只算 1 次；全站作品按近 ${ncn} 天新增数据排名，不限上架日`;
    if (by === 'likes') return `按近 ${ncn} 天新增获赞排序（点赞时间戳自 2026-11-07 起记录，之前的赞不参与）`;
    if (by === 'favs') return `按近 ${ncn} 天新增被收藏数排序`;
    if (by === 'pv' || by === 'uv') return `按近 ${ncn} 天的访问次数 / 访客人数排序，访客按人去重`;
  }
  if (period === 'week') {
    if (by === 'hot') return '近7日榜 = 首周日均分：综合分 ÷ 在站天数（不足 3 天按 3 天算），只收近 7 天上架的作品。综合分 = 获赞×2 + 收藏×3 + 评论×3 + 跳转人数×0.1 + 访客×1（超 40 人部分按 0.4 折算）';
    if (by === 'likes') return '按作品上架以来的获赞数排序（本榜只收近 7 天上架的作品）';
    if (by === 'favs') return '按作品上架以来的被收藏数排序（本榜只收近 7 天上架的作品）';
    if (by === 'pv' || by === 'uv') return '按作品上架以来的访问次数 / 访客人数排序，访客按人去重';
  }
  if (period === 'month') {
    if (by === 'hot') return '近30日榜 = 日均分：综合分 ÷ 在站天数（不足 7 天按 7 天算），只收近 30 天上架的作品。综合分 = 获赞×2 + 收藏×3 + 评论×3 + 跳转人数×0.1 + 访客×1（超 40 人部分按 0.4 折算）';
    if (by === 'likes') return '按作品上架以来的获赞数排序（本榜只收近 30 天上架的作品）';
    if (by === 'favs') return '按作品上架以来的被收藏数排序（本榜只收近 30 天上架的作品）';
    if (by === 'pv' || by === 'uv') return '按作品上架以来的访问次数 / 访客人数排序，访客按人去重';
  }
  if (period === 'peak') {
    if (by === 'hot') return '高光分 = 窗口获赞×2 + 收藏×3 + 评论×3 + 窗口访客×1（超 40 人部分按 0.4 折算）+ 回访加分（回访次数×0.01，同一人最多再 +0.1），取上架以来最亮的连续 7 天';
    if (by === 'likes') return '按最佳窗口内的获赞数排序（不足 7 天按实际天数算）';
    if (by === 'favs') return '按最佳窗口内的被收藏数排序';
    if (by === 'pv') return '按最佳窗口内的访问次数排序';
    if (by === 'uv') return '按最佳窗口内的独立访客数排序，同一人只算 1 个';
  }
  if (period === 'all') {
    if (by === 'hot') return '综合分 = 获赞×2 + 收藏×3 + 评论×3 + 访客人数×1（超 40 人部分按 0.4 折算）+ 跳转人数×0.1（按人去重）+ 回访加分（回访次数×0.01，同一人最多再 +0.1）。总榜排序对上架 14 天内的新作有加成：首 7 天 ×1.3、8–14 天 ×1.15，只影响排序，行上显示的仍是真实综合分；行尾「日均」= 综合分 ÷ 在站天数（不足 7 天按 7 天算），只做参考，不参与排序；行尾「跳转」= 有人点详情页那颗「跳转产品主页 / 源码 / 下载」按钮、真的跳出去看了多少次（点一次记一次，同一人点十次也算十次），只做展示——综合分里计的是按人去重后的跳转人数×0.1，权重故意放轻：小程序不能跳到站外、天生拿不到这一项';
    return BY_LEGEND[by] || BY_LEGEND.hot;
  }
  return BY_LEGEND[by] || BY_LEGEND.hot;
}

// 榜单「形态」下拉：与首页形态下拉同一套数据（TYPES / typeCounts），
// 只列有作品的形态，已选中的即使为 0 也保留，避免下拉里找不到自己选的那项。
// 条数口径跟「周期」走：7日榜显示的是近 7 天上架的作品数，不是全站总量
// （数据来自 /api/rank/counts，按周期缓存；没回来前先退回全站数，回来后重绘补上）。
const rankCountsCache = {};   // period -> { total, counts }
// 2026-12-22：同一条数的并发请求合成一趟（预取/切榜同时触发时不重复发）
const rankCountsInflight = {};
async function loadRankTypeCounts() {
  const p = rankState.period;
  if (rankCountsCache[p]) return;
  try {
    if (!rankCountsInflight[p]) {
      rankCountsInflight[p] = fetch('/api/rank/counts?period=' + p)
        .then(r => r.json())
        .then(d => { rankCountsCache[p] = d; })
        .finally(() => { delete rankCountsInflight[p]; });
    }
    await rankCountsInflight[p];
    if (!rankCountsCache[p]) return;
    renderRankTypePanel();   // 条数按周期修正后重绘一次（勾选态不变）
    renderRankCatPanel();    // 分类下拉同一次返回里带 cats，一起补数字
  } catch { /* 拉不到就沿用全站数，不影响筛选 */ }
}
function renderRankTypePanel() {
  const panel = $('rankTypePanel');
  if (!panel) return;
  const pc = rankCountsCache[rankState.period];
  // 候选形态：周期计数（pc）回来后按它过滤，0 条的形态不再展示
  // （避免7日榜里出现「Linux 0」这种选项）；计数没回来时退回全站口径。
  // 已选中的形态即使 0 也保留，避免下拉里找不到自己选的那项。
  const cntOf = t => pc ? (pc.counts[t] || 0) : (typeCounts[t] || 0);
  const opts = (totalWorks > 0 || pc)
    ? TYPES.filter(t => t === '全部' || cntOf(t) > 0 || t === rankState.type)
    : TYPES;
  panel.innerHTML = opts.map(t => {
    const n = t === '全部'
      ? (pc ? pc.total : totalWorks)
      : cntOf(t);
    const icon = t !== '全部' ? typeIcoHtml(t) + ' ' : '';
    return `
    <button type="button" class="dd-opt${t === rankState.type ? ' active' : ''}" data-type="${escapeHtml(t)}">
      <span class="dd-opt-label">${icon}${escapeHtml(t === '全部' ? '全部形态' : t)}</span>
      <span class="dd-count">${n}</span>
    </button>`;
  }).join('');
  const val = $('rankTypeValue');
  if (val) {
    val.innerHTML = rankState.type === '全部'
      ? '全部形态'
      : `${typeIcoHtml(rankState.type)} ${escapeHtml(rankState.type)}`;
  }
  const btn = $('rankTypeBtn');
  if (btn) btn.classList.toggle('has-value', rankState.type !== '全部');
}

// 榜单「分类」下拉：选项来自 /api/categories（与首页分类下拉同一份），
// 数字口径跟「形态」一样按当前周期走（/api/rank/counts 的 cats 字段）；
// 作品可同时属于 1-3 个分类，命中任意一个即算（与 /api/rank?category= 的服务端口径一致）。
// 只列本周期有作品的分类：0 条的选项点进去是空榜，纯属噪音；已选中的即使为 0 也保留。
function renderRankCatPanel() {
  const panel = $('rankCatPanel');
  if (!panel) return;
  const pc = rankCountsCache[rankState.period];
  const periodCats = pc && pc.cats;
  const cntOf = c => periodCats ? (periodCats[c] || 0) : (catCounts[c] || 0);
  const opts = (totalWorks > 0 || periodCats)
    ? CATEGORIES.filter(c => c === '全部' || cntOf(c) > 0 || c === rankState.cat)
    : CATEGORIES;
  panel.innerHTML = opts.map(c => {
    const n = c === '全部' ? (pc ? pc.total : totalWorks) : cntOf(c);
    return `
    <button type="button" class="dd-opt${c === rankState.cat ? ' active' : ''}" data-cat="${escapeHtml(c)}">
      <span class="dd-opt-label">${escapeHtml(c === '全部' ? '全部分类' : c)}</span>
      <span class="dd-count">${n}</span>
    </button>`;
  }).join('');
  const val = $('rankCatValue');
  if (val) val.textContent = rankState.cat === '全部' ? '全部分类' : rankState.cat;
  const btn = $('rankCatBtn');
  if (btn) btn.classList.toggle('has-value', rankState.cat !== '全部');
}

// 上架天数：从 createdAt 起算，满 24h 记 1 天；当天上架的记 1。
// 今天刚上架的不显示——行里已有「今日上新 / NEW」角标，再缀一句「上架 1 天」纯噪音
function workAgeText(w) {
  if (w.isNew) return '';
  const t = new Date(w.createdAt).getTime();
  if (!t || isNaN(t)) return '';
  const days = Math.max(1, Math.floor((Date.now() - t) / 86400000));
  return `上架 ${days} 天`;
}

// 排行榜行里的分类文案：一件作品可属 1-3 个分类，全写出来。
// 只写主分类会有个坑——按「效率工具」筛选后，主分类是「开发工具」的作品也上榜，
// 行里却看不到「效率工具」，看着像筛错了
function rankCatsText(w) {
  const arr = Array.isArray(w.categories) && w.categories.length ? w.categories : (w.category ? [w.category] : []);
  return arr.join(' / ');
}
// 榜单形态文案（2026-11-17）：一件作品最多 6 个形态，全铺在 meta 行会把作者/分类挤出去。
// 1–2 个照常列全；3 个及以上收成「首个 等 N 种」，完整清单挂 title 悬停看，既省地方又留信息。
function rankTypeMeta(w) {
  const ts = typesOf(w);
  if (ts.length <= 2) return escapeHtml(ts.join(' · '));
  const full = ts.map(t => escapeHtml(t)).join(' · ');
  return `<span class="rk-types" title="${full}">${escapeHtml(ts[0])} 等 ${ts.length} 种</span>`;
}

// 2026-12-22 切榜提速（站长反馈切榜要等）：原来每次切周期都要现发一趟 /api/rank，
// 等服务端排序往返 + 重绘，体感就是「正在切换到…」要停两三百毫秒（高光榜冷聚合更久）。
// 做法：PC 端鼠标移到「周期 / 排序」下拉按钮（或打开下拉）时，就按当前其它筛选条件预取其它选项，
// 最多 3 个并发；点下去命中 30 秒缓存，或直接在等同一趟在飞请求。下拉条数改到榜单渲染完再拉，
// 不再和榜单请求抢同一个事件循环。缓存 TTL / 服务端口径都不动，名次新鲜度跟原来一致。
const rankPcInflight = {};
function rankPcApiUrl(period, by, offset, type, cat) {
  const tParam = type && type !== '全部' ? `&type=${encodeURIComponent(type)}` : '';
  const cParam = cat && cat !== '全部' ? `&category=${encodeURIComponent(cat)}` : '';
  // brief=1：榜单行之外的字段（二维码、英文介绍、九宫格图等）一张榜都用不上；
  // offset 游标分页：每批固定 RANK_PC_PAGE 条，服务端按 offset+1 给真实名次
  return `/api/rank?period=${period}&by=${by}&limit=${RANK_PC_PAGE}&offset=${offset}&brief=1${tParam}${cParam}`;
}
function fetchRankPc(period, by, offset, type, cat) {
  const key = `${period}|${by}|${type}|${cat}|${offset}`;
  const hit = rankPcCache[key];
  if (hit && Date.now() - hit.at < RANK_CLIENT_TTL) return Promise.resolve(hit.data);
  if (rankPcInflight[key]) return rankPcInflight[key];
  const p = fetch(rankPcApiUrl(period, by, offset, type, cat))
    .then(r => r.json())
    .then(data => { rankPcCache[key] = { at: Date.now(), data }; return data; })
    .finally(() => { delete rankPcInflight[key]; });
  rankPcInflight[key] = p;
  return p;
}
const rankPrefetchQueue = [];
let rankPrefetchRunning = 0;
const RANK_PREFETCH_MAX = 3;   // 并发上限：预取别把站内其它请求挤住
function pumpRankPrefetch() {
  while (rankPrefetchRunning < RANK_PREFETCH_MAX && rankPrefetchQueue.length) {
    const t = rankPrefetchQueue.shift();
    const hit = rankPcCache[t.key];
    if ((hit && Date.now() - hit.at < RANK_CLIENT_TTL) || rankPcInflight[t.key]) continue;
    rankPrefetchRunning++;
    fetchRankPc(t.period, t.by, t.offset, t.type, t.cat)
      .catch(() => { /* 预取失败不打扰用户，真点下去 loadRank 会照常重试 */ })
      .finally(() => { rankPrefetchRunning--; pumpRankPrefetch(); });
  }
}
function prefetchRankPc(period, by, offset, type, cat) {
  const key = `${period}|${by}|${type}|${cat}|${offset}`;
  const hit = rankPcCache[key];
  if (hit && Date.now() - hit.at < RANK_CLIENT_TTL) return;
  if (rankPcInflight[key] || rankPrefetchQueue.some(t => t.key === key)) return;
  rankPrefetchQueue.push({ key, period, by, offset, type, cat });
  pumpRankPrefetch();
}
// 周期下拉：按当前排序/形态/分类预取其它周期的首批 30 条，下拉里排前面的先取
function prefetchRankPeriodsAround() {
  if (isH5View()) return;
  const { period, by, type, cat } = rankState;
  ['month', 'week', 'weekhot', 'monthhot', 'day', 'all', 'peak']
    .filter(p => p !== period)
    .forEach(p => prefetchRankPc(p, by, 0, type, cat));
}
// 排序下拉：预取当前周期的其它排序维度的首批 30 条
function prefetchRankBysAround() {
  if (isH5View()) return;
  const { period, by, type, cat } = rankState;
  RANK_BYS.map(b => b.value).filter(v => v !== by)
    .forEach(v => prefetchRankPc(period, v, 0, type, cat));
}
// 2026-12-22 切榜提速（补）：下拉胶囊上的悬停监听是 setupHeader 里挂的，而 setupHeader 平时要等用户
// 第一次 pointerdown（见 ensureInteractiveSetups）才跑——刚进榜页第一次把鼠标移到「周期 / 排序」上时
// 还没人接事件，预取落空。这里加载期就在 document 上以捕获阶段委托 pointerover 兜住这段空窗；
// rankPcShownSig 非空（首屏榜已渲染）才预取，免得和首屏榜单请求抢带宽。预取函数自带缓存/在飞去重，重复触发无副作用。
document.addEventListener('pointerover', e => {
  try {
    if (isH5View() || !rankPcShownSig) return;
    const t = e.target && e.target.closest ? e.target.closest('#rankPeriodBtn,#rankPeriodDD,#rankByBtn,#rankByDD') : null;
    if (!t) return;
    if (t.id === 'rankPeriodBtn' || t.id === 'rankPeriodDD') prefetchRankPeriodsAround();
    else prefetchRankBysAround();
  } catch { /* 预取失败不影响正常点选 */ }
}, { passive: true, capture: true });

// 2026-12-12 切榜竞态（同 H5）：PC 靠自增序号只认最后一次请求的响应。
let rankReqSeq = 0;
// ---------- PC 榜单下拉加载（2026-12-23）----------
// 默认只出 30 条；滚到底（IntersectionObserver，提前 240px）或点「加载更多」按 offset 续下一批 30 条。
// 服务端 /api/rank 支持 offset 且按 offset+1 给真实名次，缓存键带 offset，切榜时以 sig + seq 双重防串台。
let rankPcSig = '';
let rankPcOffset = 0;          // 已加载条数，也是下一页的 offset
let rankPcHasMore = false;
let rankPcLoadingMore = false;
let rankPcMoreIO = null;
let rankPcMoreBtnBound = false;

function rankPcAvgClause(period) {
  return period === 'week'
    ? '；本榜显示的是「日均」＝上面这个分数 ÷ 在站天数（不足 3 天按 3 天算）'
    : period === 'month'
      ? '；本榜显示的是「日均」＝上面这个分数 ÷ 在站天数（不足 7 天按 7 天算）'
      : period === 'all'
        ? '；总榜按累计分排序，行尾「日均」＝累计分 ÷ 在站天数（不足 7 天按 7 天算），只做参考、不参与排序'
        : '';
}
function rankPcScoreLabel(cur, period) {
  return cur === 'hot'
    ? ({ peak: '高光', day: '今日', weekhot: '飙升', monthhot: '飙升', week: '日均', month: '日均' }[period] || '热度')
    : (BY_SCORE_LABEL[cur] || '热度');
}
function rankPcScoreOf(w, cur) {
  return cur === 'hot' ? (w.hotScore || 0)
    : cur === 'likes' ? (w.likes || 0)
    : cur === 'favs' ? (w.favs || 0)
    : cur === 'pv' ? (w.pv || 0) : (w.uv || 0);
}
// 是否还有下一批：未满一页就是到顶；无筛选时再用 /api/rank/counts 的 total 提前收尾，省一次空请求
function rankPcComputeHasMore(rows, loaded) {
  if (rows.length < RANK_PC_PAGE || loaded > RANK_PC_MAX_OFFSET) return false;
  const pc = rankCountsCache[rankState.period];
  const unfiltered = rankState.type === '全部' && rankState.cat === '全部';
  const total = unfiltered && pc && Number(pc.total) > 0 ? Number(pc.total) : 0;
  return !total || loaded < total;
}
function paintRankPcMore(loading) {
  const wrap = $('rankMoreWrap'), btn = $('rankMoreBtn'), tip = $('rankMoreTip');
  if (!wrap) return;
  if (!rankPcHasMore && rankPcOffset <= RANK_PC_PAGE) { wrap.hidden = true; return; }
  wrap.hidden = false;
  if (btn) {
    btn.style.display = rankPcHasMore ? '' : 'none';
    btn.disabled = !!loading;
    btn.textContent = loading ? '加载中…' : '加载更多';
  }
  if (tip) tip.textContent = rankPcHasMore
    ? (loading ? `正在加载下 ${RANK_PC_PAGE} 条…` : `已显示 ${rankPcOffset} 条，继续下拉自动加载`)
    : `已显示全部 ${rankPcOffset} 条 · 没有更多了`;
}
function ensureRankPcMoreObserver() {
  const wrap = $('rankMoreWrap');
  if (!wrap) return;
  if (!rankPcMoreBtnBound) {
    rankPcMoreBtnBound = true;
    const btn = $('rankMoreBtn');
    if (btn) btn.addEventListener('click', () => loadRankPcMore());
  }
  if (rankPcMoreIO || typeof IntersectionObserver !== 'function') return;
  rankPcMoreIO = new IntersectionObserver(entries => {
    if (!entries.some(e => e.isIntersecting)) return;
    if (isH5View() || !rankPcHasMore || rankPcLoadingMore) return;
    loadRankPcMore();
  }, { rootMargin: '240px 0px' });
  rankPcMoreIO.observe(wrap);
}
// PC 榜单行模板：首屏与续页共用一份，避免两处模板走偏
function rankPcRowHtml(w, cur, clickInScore, avgClause, scoreLabel, scoreOf) {
  // 与 H5 榜单行同口径：第一行名字（后缀上架天数，小字浅色），第二行一句话简介（小一号浅灰），第三行 meta 不动
  const [rkName, rkIntro] = cardTitleLines(w);
  const ageTxt = workAgeText(w);
  // 2026-12-09：今日领先与今日上新统一缀在标题后，所有行的标题左边缘对齐
  const starTag = w.isStar && rankState.period === 'day' ? '<span class="rk-star-tag is-tail">今日领先</span>' : '';
  // 2026-12-14 站长：榜单指标顺序改成「访客 → 浏览 → 跳转」，符合大众先看人、再看次数、最后看外跳的习惯。
  // 跳转（2026-12-13 站长定，行尾改汉字）：两套数用单位分开，不混着说。
  //   总榜 → 「N 次」＝累计跳出次数，点一次记一次，纯展示不进分（原因见 title：小程序跳不出去，算分不公平）；
  //   计分榜 → 「N 人」＝同一人一个窗口只算 1 个、多形态合并，综合分里那一项就是 N×0.1，行上的数能对得上分数。
  const clkSpan = rankState.period === 'all'
    ? (w.outClicks ? `<span class="rank-outclicks" title="详情页里点「跳转产品主页 / 源码 / 下载」这类按钮、真的跳出本站去看了，累计 ${w.outClicks} 次：点一次记一次，同一个人点十次就是十次，同一件作品挂了两个链接各算一次。累计次数只做展示；综合分里计的是按人去重后的跳转人数×0.1（故意放轻：小程序不允许跳到站外、小程序作品天生拿不到这一项）。">↗ 跳转 ${w.outClicks} 次</span>` : '')
    : (w.outClickUv ? `<span class="rank-outclicks" title="本周期有 ${w.outClickUv} 个人点开过这件作品的「跳转产品主页 / 源码 / 下载」按钮、真的跳出本站去看了：一个人只算 1 个，同一件作品的多个形态链接合并算 1 个。综合分里这一项就是 ${w.outClickUv}×0.1 = ${Math.round(w.outClickUv * 0.1 * 10) / 10} 分${rankState.period === 'week' || rankState.period === 'month' ? '（本榜显示的是它除以在站天数之后的日均）' : ''}">↗ 跳转 ${w.outClickUv} 人</span>` : '');
  // 综合分那一格的标签跟着周期走（2026-12-13 改汉字后才需要）：近7日 / 近30日行上是「日均」，日榜是「今日」，飙升榜是「飙升」，高光是「高光」，总榜才是「综合」。
  const hotLabel = ({ all: '综合', day: '今日', weekhot: '飙升', monthhot: '飙升', week: '日均', month: '日均', peak: '高光' })[rankState.period] || '综合';
  return `
      <div class="rank-item" data-id="${w.id}">
        <div class="rank-no rank-no-${w.rank <= 3 ? w.rank : 'n'}">${w.rank}</div>
        <img src="${imgUrl(w.thumb, 400)}" alt="" loading="lazy" />
        <div class="rank-main">
          <div class="rank-title">${w.isNewEntry && rankState.period === 'peak' ? '<span class="rank-fresh" title="首次进入高光榜前 20，7 天内显示">新上榜</span>' : ''}${w.peakLive && rankState.period === 'peak' && !w.isNewEntry ? '<span class="rank-live" title="高光窗口最近还在刷新，分数持续更新中">冲榜中</span>' : ''}${escapeHtml(rkName)}${ageTxt ? `<span class="rank-age">${ageTxt}</span>` : ''}${starTag}${w.isNew ? '<span class="rank-fresh is-tail is-new" title="今天刚上架的作品">今日上新</span>' : ''}${w.newBoost ? '<span class="rank-fresh is-tail" title="上架 14 天内的新作加成：首 7 天 ×1.3、8–14 天 ×1.15，只影响总榜排序，不改变这里显示的分数">新作加成中</span>' : ''}${w.recentUpdate ? '<span class="rank-fresh is-tail recent-update" title="作者最近 7 天更新过：总榜综合排序有轻微加权，这里显示的仍是真实分数">刚更新</span>' : ''}</div>
          ${rkIntro ? `<div class="rank-intro">${escapeHtml(rkIntro)}</div>` : ''}
          <div class="rank-meta">${rankTypeMeta(w)} · ${escapeHtml(aname(w))} · ${escapeHtml(rankCatsText(w))}${rankState.period === 'peak' && w.peakFrom ? ` · <span title="这件作品最亮的 7 天">高光 ${peakRangeTxt(w.peakFrom, w.peakTo)} · ${w.peakDays} 天</span>` : ''}${rankState.period === 'all' && cur === 'hot' && w.avgScore != null ? ` · <span class="rank-avg" title="日均 = 累计分 ÷ 在站天数（不足 7 天按 7 天算）；总榜仍按累计分排序，这一项只做参考">日均 ${w.avgScore}</span>` : ''}</div>
        </div>
        <div class="rank-score">
          ${cur === 'hot' ? `<span class="on rank-hot" title="综合分 = 获赞×2 + 收藏×3 + 评论×3${clickInScore ? ' + 跳转人数×0.1（按人去重，多形态合并到作品）' : ''} + 访客人数×1（超 40 人部分按 0.4 折算）${avgClause}，另有回访加分（回访次数×0.01，第 2 次打开起算，同一人最多计 10 次、最多再 +0.1 分）；访客按人去重——登录按账号、小程序按设备、网页和 App 按本机标识，一个人只算 1 个，反复刷新不加分（超 40 人的部分按 0.4 折算）；同一身份只能赞一次，匿名评论不计分">${hotLabel} ${w.hotScore || 0}</span>` : ''}
          <span class="${cur === 'likes' ? 'on' : ''}" title="获赞数：被点赞的次数，同一身份对同一件作品只计 1 次，作者给自己点赞不计">赞 ${w.likes || 0}</span>
          <span class="${cur === 'favs' ? 'on' : ''}" title="被收藏数：收藏需要登录账号">藏 ${w.favs || 0}</span>
          ${w.commentCount ? `<span title="评论与提问数：只数登录用户发的评论，匿名评论和作者自评不计">评 ${w.commentCount}</span>` : ''}
          <span class="${cur === 'uv' ? 'on' : ''}" title="访客人数：本周期有多少人打开过这件作品的详情页，同一个人只算 1 个（综合分里的访客就是它 ×1）">访客 ${w.uv || 0} 人</span>
          <span class="${cur === 'pv' ? 'on' : ''}" title="浏览次数：本周期详情页被打开的次数，同一个人反复打开也会累加（只做展示，不进综合分）">浏览 ${w.pv || 0} 次</span>
          ${clkSpan}
        </div>
        <div class="rank-score-m" title="${escapeHtml(byLegend(cur, rankState.period))}"><span>${scoreLabel}</span><b>${scoreOf(w)}</b></div>
        <button class="rank-share" data-share-work="${w.id}" title="分享：生成带二维码的分享图，发朋友圈/小红书都行">${ic('sharecard')}<span>分享</span></button>
      </div>`;
}
async function loadRankPcMore() {
  if (rankPcLoadingMore || !rankPcHasMore || isH5View()) return;
  const sig = `${rankState.period}|${rankState.by}|${rankState.type}|${rankState.cat}`;
  if (sig !== rankPcSig) return;
  const offset = rankPcOffset;
  const seq = rankReqSeq;
  rankPcLoadingMore = true;
  paintRankPcMore(true);
  try {
    const list = await fetchRankPc(rankState.period, rankState.by, offset, rankState.type, rankState.cat);
    if (seq !== rankReqSeq || sig !== rankPcSig) return;
    const box = $('rankList');
    if (!box) return;
    const rows = Array.isArray(list) ? list : [];
    const before = box.querySelectorAll('.rank-item');
    const oldCount = before.length;
    const seen = new Set(Array.from(before).map(el => el.dataset.id));
    const fresh = rows.filter(w => !seen.has(w.id));
    if (fresh.length) {
      const cur = rankState.by;
      const clickInScore = rankState.period !== 'peak';
      const avgClause = rankPcAvgClause(rankState.period);
      const scoreLabel = rankPcScoreLabel(cur, rankState.period);
      const scoreOf = w => rankPcScoreOf(w, cur);
      box.insertAdjacentHTML('beforeend', fresh.map(w => rankPcRowHtml(w, cur, clickInScore, avgClause, scoreLabel, scoreOf)).join(''));
      const added = Array.from(box.querySelectorAll('.rank-item')).slice(oldCount);
      revealCards(box);
      // 只给新行补曝光观察与点击，不重跑 wsObserveRank（免得已曝光行重复计一次）
      if (typeof wsObservers !== 'undefined' && wsObservers.rank && wsObservers.rank.observer) {
        added.forEach(el => wsObservers.rank.observer.observe(el));
      }
      added.forEach(el => {
        el.addEventListener('click', () => openWork(el.dataset.id));
        el.querySelectorAll('[data-share-work]').forEach(btn =>
          btn.addEventListener('click', e => {
            e.stopPropagation();
            e.preventDefault();
            shareWorkDirect(btn.dataset.shareWork);
          }));
      });
    }
    rankPcOffset = offset + rows.length;
    rankPcHasMore = rankPcComputeHasMore(rows, rankPcOffset);
    paintRankPcMore(false);
  } catch {
    if (seq !== rankReqSeq || sig !== rankPcSig) return;
    showToast('加载失败，稍后再试', undefined, 'err');
    paintRankPcMore(false);
  } finally {
    rankPcLoadingMore = false;
  }
}

async function loadRank(period, by, type, cat) {
  if (period) rankState.period = period;
  if (by) rankState.by = by;
  if (type) rankState.type = type;
  if (cat) rankState.cat = cat;
  // 排序维度白名单兜底：2026-12-04 起灯火维度撤了，老分享链接 /rank?by=tips 打开时回落综合，别让下拉显示 undefined
  if (!RANK_BYS.some(b => b.value === rankState.by)) rankState.by = 'hot';
  // 周期 / 排序下拉胶囊：同步面板勾选态与按钮上的当前值
  document.querySelectorAll('#rankPeriodPanel .dd-opt').forEach(b =>
    b.classList.toggle('active', b.dataset.period === rankState.period));
  const periodVal = $('rankPeriodValue');
  if (periodVal) periodVal.textContent = PERIOD_SHORT[rankState.period] || rankState.period;
  document.querySelectorAll('#rankByPanel .dd-opt').forEach(b =>
    b.classList.toggle('active', b.dataset.by === rankState.by));
  const byVal = $('rankByValue');
  if (byVal) byVal.textContent = BY_SHORT[rankState.by] || rankState.by;
  const legendText = $('rankLegendText');
  if (legendText) legendText.textContent = byLegend(rankState.by, rankState.period);
  renderRankTypePanel();   // 形态下拉的勾选态与按钮当前值跟着变
  renderRankCatPanel();    // 分类下拉同理
  // 2026-12-22：条数（/api/rank/counts）改到榜单渲染完成后再拉（见下方成功分支）——
  // 之前和 /api/rank 同时发出，高光榜冷聚合时条数请求先占住服务端事件循环，把榜单本身堵慢几百毫秒。
  const pcSig = `${rankState.period}|${rankState.by}|${rankState.type}|${rankState.cat}`;
  const pcBox = $('rankList');
  let pcLabel = '榜单加载中…';
  if (pcBox && pcBox.children.length) {
    if (pcSig === rankPcShownSig) pcLabel = '正在刷新榜单…';
    else pcLabel = `正在切换到「${PERIOD_SHORT[rankState.period] || rankState.period} · ${BY_SHORT[rankState.by] || rankState.by}」…`;
  }
  rankSwapStart('rankList', pcLabel);
  // 换榜先收起上一张榜的续页区，防止请求期间继续响应下拉
  rankPcSig = pcSig;
  rankPcOffset = 0;
  rankPcHasMore = false;
  rankPcLoadingMore = false;
  paintRankPcMore(false);
  const seq = ++rankReqSeq;
  try {
    // 缓存 / 在飞去重 / 预取结果都收在 fetchRankPc 里：悬停预取已发出的请求，这里直接等同一趟，不重复发
    const list = await fetchRankPc(rankState.period, rankState.by, 0, rankState.type, rankState.cat);
    if (seq !== rankReqSeq) return;   // 期间又切了榜，这次的结果已经过期
    const rows = Array.isArray(list) ? list : [];
    const cur = rankState.by;
    // 综合分 tooltip（2026-12-17 新权重）：日榜 / 飙升榜 / 近7日 / 近30日 / 总榜的分数里都含
    // 跳转人数×0.1；只有高光榜是逐窗口回放，拿不到按人去重的跳转，不含这一项。
    // 近7日 / 近30日两榜还要说清「日均」的分母下限，不然用户看到小分数会以为算错。
    const clickInScore = rankState.period !== 'peak';
    const avgClause = rankPcAvgClause(rankState.period);
    // 窄屏行尾的大分数：只展示当前排序维度的那一个值（宽屏隐藏，改显示整排指标）
    const scoreOf = w => rankPcScoreOf(w, cur);
    const scoreLabel = rankPcScoreLabel(cur, rankState.period);
    $('rankList').innerHTML = rows.length ? rows.map(w => rankPcRowHtml(w, cur, clickInScore, avgClause, scoreLabel, scoreOf)).join('')
      : `<div class="empty"><p>${rankState.cat !== '全部'
        ? `「${escapeHtml(rankState.cat)}」这个周期内还没有作品上榜，换个分类、周期或形态看看`
        : rankState.period === 'peak'
          ? '高光榜还在攒数据：作品最亮的 7 天里访客满 10 人、有真实互动才会留档'
          : rankState.period === 'day'
            ? '今天还没有作品有当日新增数据，明天的日榜见'
            : rankState.period === 'weekhot'
              ? '近 7 天还没有作品有新增数据，过两天再来看看飙升榜'
              : rankState.period === 'monthhot'
                ? '近 30 天还没有作品有新增数据，先看近30日榜或总榜'
                : '暂无上榜作品'}</p></div>`;
    // PC 榜单不是走 bindCards 的（每行自己接点击），渐显要在这里单独挂一次
    rankPcShownSig = pcSig;
    rankPcOffset = rows.length;
    rankPcHasMore = rankPcComputeHasMore(rows, rankPcOffset);
    paintRankPcMore(false);
    ensureRankPcMoreObserver();
    rankSwapEnd('rankList');      // 撤压暗 + 新榜淡入（在 revealCards 之前，行进场动画照常）
    loadRankTypeCounts();         // 2026-12-22：榜单先换完，再补形态/分类下拉条数（有缓存，切回来不请求）
    revealCards($('rankList'));
    wsObserveRank();              // 榜单：露出过半 + 停留 1.5s 记一次曝光
    bindRankSurfaceClicks();      // 榜单：点进详情记一次点击
    $('rankList').querySelectorAll('.rank-item').forEach(el =>
      el.addEventListener('click', () => openWork(el.dataset.id)));
    $('rankList').querySelectorAll('[data-share-work]').forEach(btn =>
      btn.addEventListener('click', e => {
        e.stopPropagation();
        e.preventDefault();
        shareWorkDirect(btn.dataset.shareWork);
      }));
  } catch {
    if (seq !== rankReqSeq) return;
    rankSwapFail('rankList');     // 失败保留旧榜
    showToast('榜单加载失败', undefined, 'err');
  }
}

// 榜单点击进详情（2026-12-10）：PC/H5 两副榜单共用一个委托监听，挂在 #rankView 上，
// 换榜/重绘都不会重复绑。分享等按钮不算「点进作品」。
let wsRankClickBound = false;
function bindRankSurfaceClicks() {
  if (wsRankClickBound) return;
  const view = $('rankView');
  if (!view) return;
  wsRankClickBound = true;
  view.addEventListener('click', e => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (e.target.closest && e.target.closest('button, a, [data-share-work]')) return;
    const el = e.target.closest && e.target.closest('.rank-item[data-id], .rk-row[data-id]');
    if (el && el.dataset.id) trackWorkSurface(el.dataset.id, 'rank', 'clk');
  }, true);
}

// 分端入口：H5 走橱窗式列表，PC 走综合分排行榜
function loadRankView() {
  if (isH5View()) return loadRankH5();
  restoreRankSaved();  // 2026-12-10：先套用记住的筛选，再发榜请求，别先按默认值闪一下
  loadJournalRack();   // 右栏期刊架（PC 两栏才有位置，H5 不请求）
  return loadRank();
}

// ---------- 星梦期刊：榜单右栏的「期刊架」 ----------
// 周榜期刊每周一出、月榜期刊每月 1 日出，按期把榜单装订成存档（口径见 server.js「星梦期刊」一段）。
// 右栏只放「本期 + 最近 3 期」（2026-12-02 站长定：合计最多 4 期），点任意一期在弹窗里翻整本；
// 更多往期跳独立页 /journals，别把右栏拉成长列表。
// 月榜第一期是建站那个自然月，没满月时显示筹备卡（进度条 + 当前领跑），不装假数据。
const journalState = { type: 'week', data: {}, fetchedAt: {}, loading: {} };

// 11.09–11.15；跨年才写年份
function jrnRange(from, to) {
  const f = String(from || '').split('-'), t = String(to || '').split('-');
  if (f.length < 3 || t.length < 3) return '';
  const a = f[1] + '.' + f[2], b = t[1] + '.' + t[2];
  return f[0] === t[0] ? a + '–' + b : f[0] + '.' + a + '–' + t[0] + '.' + b;
}
// 2026-11-30 → 11 月 30 日
function jrnCN(dateStr) {
  const p = String(dateStr || '').split('-');
  return p.length === 3 ? Number(p[1]) + ' 月 ' + Number(p[2]) + ' 日' : String(dateStr || '');
}
// 状态文案：进行中的一期写「还剩几天截稿」；出刊后攒分中的一期写「攒分中」
function jrnLeftText(live) {
  if (!live) return '';
  if (live.phase === 'closing') return '攒分中';
  if (live.status !== 'live' || !live.daysLeft) return '已截稿';
  return live.daysLeft > 1 ? '还剩 ' + live.daysLeft + ' 天截稿' : '今晚截稿';
}
// 「攒分中」胶囊的悬停提示（2026-11-16）：名次是暂定的，上架不满 7 天的作品分数还在涨，
// 不解释一句读者会以为榜单算错了。日期取 finalAt，没有就不报日子。
function jrnGrowTip(it) {
  const when = it.finalAt ? '终榜 ' + jrnCN(it.finalAt) + ' 0 点落定' : '攒满 7 天后落定';
  return '名次暂定：上架不足 7 天的作品，分数依旧能涨。' + when;
}

async function loadJournalRack(force) {
  const rack = $('journalRack');
  if (!rack) return;
  const type = journalState.type;
  if (!force && journalState.data[type] && Date.now() - (journalState.fetchedAt[type] || 0) < 60000) {
    renderJournalRack();
    return;
  }
  if (journalState.loading[type]) return;
  journalState.loading[type] = true;
  try {
    // limit=3 是往期条数；加上本期正好 4。服务端 JOURNAL_LIST_MAX=12，右栏不要一次拉满（2026-12-02）
    const d = await (await fetch('/api/journals?type=' + type + '&limit=3')).json();
    journalState.data[type] = d;
    journalState.fetchedAt[type] = Date.now();
    renderJournalRack();
  } catch { /* 期刊是右栏的内容，拉不到就整块留着不显示，不影响榜单本身 */ }
  finally { journalState.loading[type] = false; }
}

// 本期（进行中）：一张能直接点开的封面卡
function jrnLiveHtml(d) {
  const live = d.live || {};
  if (!live.no) return '';
  const ch = live.champion;
  const isMonth = d.type === 'month';
  const row = ch
    ? `<span class="jrn-live-row">
         <img src="${imgUrl(ch.thumb, 400)}" alt="" loading="lazy" />
         <span class="jrn-live-txt"><b>${escapeHtml(ch.title)}${ch.owner ? '（站长让位）' : ''}</b><em>${ch.anonymous ? '匿名' : '@' + escapeHtml(ch.author)} · ${ch.score} 分</em></span>
       </span>`
    : '<span class="jrn-live-empty">这一期还没有作品上榜，先到先得</span>';
  return `<button type="button" class="jrn-live" data-jno="${live.no}">
      <span class="jrn-live-head"><span class="jrn-live-tag">${isMonth ? '本月' : '本周'} · 第 ${live.no} 期</span><i class="jrn-live-left">${jrnLeftText(live)}</i></span>
      ${row}
      <span class="jrn-live-foot">${live.count || 0} 件在册 · 翻开本期 ›</span>
    </button>`;
}

// 往期：一条一期，像期刊架上的书脊
function jrnPastHtml(d) {
  // 服务端已按 limit 返回，这里再切一次：缓存里若还留着旧口径的 6 期，也不会撑破右栏
  const issues = (d.issues || []).slice(0, 3);
  if (!issues.length) return '';
  return `<div class="jrn-past">
      <div class="jrn-past-head">往期</div>
      ${issues.map(it => {
        const ch = it.champion;
        return `<button type="button" class="jrn-item" data-jno="${it.no}">
          ${ch && ch.thumb ? `<img src="${imgUrl(ch.thumb, 400)}" alt="" loading="lazy" />` : '<span class="jrn-item-noimg">休刊</span>'}
          <span class="jrn-item-main">
            <b>第 ${it.no} 期<i>${jrnRange(it.from, it.to)}${it.phase === 'closing' ? ' · 攒分中' : ''}</i></b>
            <em>${ch ? escapeHtml(ch.title) + (ch.owner ? '（站长让位）' : '') : '这一期没有新作品上架'}</em>
          </span>
          ${ch ? `<span class="jrn-item-score">${ch.score}</span>` : ''}
        </button>`;
      }).join('')}
    </div>`;
}

// 月榜首期筹备中：建站月按整月算，先把「还剩多久、现在谁领跑」摊开
function jrnPendingHtml(d) {
  const live = d.live || {};
  const prog = live.progress || { passed: 0, total: 30 };
  const pct = Math.min(100, Math.round((prog.passed / Math.max(1, prog.total)) * 100));
  const ch = live.champion;
  return `<div class="jrn-pending">
      <span class="jrn-pending-tag">首期筹备中</span>
      <p class="jrn-pending-line">建站月按整月算，<b>${jrnCN(live.to)}</b>截稿，<b>${jrnCN(d.firstPublishAt)}</b>出刊</p>
      <div class="jrn-bar"><i style="width:${pct}%"></i></div>
      <p class="jrn-pending-meta">已走过 ${prog.passed}/${prog.total} 天 · 在册 ${live.works || 0} 件作品</p>
      ${ch ? `<button type="button" class="jrn-lead" data-jno="${live.no}">当前领跑《${escapeHtml(ch.title)}${ch.owner ? '（站长让位）' : ''}》 ${ch.score} 分 ›</button>` : ''}
    </div>`;
}

function renderJournalRack() {
  const box = $('journalBody');
  const rack = $('journalRack');
  if (!box || !rack) return;
  const type = journalState.type;
  document.querySelectorAll('#journalTabs .jrn-tab').forEach(b => b.classList.toggle('on', b.dataset.jtype === type));
  const d = journalState.data[type];
  if (!d) {
    box.innerHTML = '<div class="jrn-empty">期刊正在装订…</div>';
    rack.hidden = false;
    return;
  }
  const isMonth = type === 'month';
  const hasIssues = (d.issues || []).length > 0;
  let html = (isMonth && !hasIssues) ? jrnPendingHtml(d) : (jrnLiveHtml(d) + jrnPastHtml(d));
  if (!html) html = '<div class="jrn-empty">期刊还在等第一批作品</div>';
  // 「更多」跳独立期刊页看全部往期（2026-12-02 站长要求）；带 type 是为了过去那侧也落在同一榜
  // 2026-12-25：从脚注小胶囊提权为满宽主色按钮，文案写清去向，提升 /journals 入口可见度
  html += `<div class="jrn-foot"><button type="button" class="jrn-help" data-jhelp="1">期刊怎么出 ›</button><span>${isMonth ? '每月 1 日' : '每周一'}出刊</span></div>`;
  html += `<a class="jrn-more" href="/journals?type=${type}">查看全部${isMonth ? '月榜' : '周榜'}期刊 ›</a>`;
  // 邮箱订阅（2026-12-02）：周刊 + 月刊一起订，一个框一次填完。
  // 表单状态存 journalSubState，重绘时回填，别让切换周/月把用户打到一半的输入冲掉。
  html += journalSubHtml();
  box.innerHTML = html;
  journalSubFill();
  rack.hidden = false;
}

// ---------- 期刊邮件订阅框（2026-12-02，12-04 加刊种选择） ----------
// 榜单右栏 + /journals 独立页共用一份样式口径；周刊 / 月刊 / 两个一起，用户自选。
// 12-04 站长定：默认就是两个一起，刊种按钮按默认项打头，别把人往单订上带。
// 新邮箱走双重确认；已确认的邮箱改刊种服务端直接生效、不再发信——提示必须分开写，
// 12-04 站长反馈的「已经订过还显示确认邮件已发出、又收不到」就是以前一律套同一句话的锅。
const journalSubState = { email: '', freq: 'both', busy: false, status: '' };
let journalSubTipTimer = 0;
function journalSubHtml() {
  const s = journalSubState;
  const value = escapeHtml(s.email);
  const tips = {
    sent: '确认邮件已发出，去邮箱点一下链接就订好了',
    already: '这个邮箱已经订阅过了，刊种没变，不用再点邮件',
    updated: '已按你选的刊种更新，不用再点邮件',
    pending: '确认邮件还在等你点，去邮箱找一下（24 小时内有效）',
  };
  const tip = s.status && tips[s.status]
    ? `<i class="jrn-sub-tip is-ok">${tips[s.status]}</i>`
    : '<i class="jrn-sub-tip">每周一寄周榜 · 每月 1 日寄月榜，随时可退订</i>';
  const freqs = [['both', '周刊+月刊'], ['week', '周刊'], ['month', '月刊']]
    .map(([v, t]) => `<label class="jrn-sub-freq-item"><input type="radio" name="jsubFreq" value="${v}" ${s.freq === v ? 'checked' : ''} /><span>${t}</span></label>`).join('');
  return `<div class="jrn-subscribe">
    <div class="jrn-sub-head"><b>订阅星梦期刊</b><span>自选刊种</span></div>
    ${tip}
    <div class="jrn-sub-freq" role="radiogroup" aria-label="订阅刊种">${freqs}</div>
    <form class="jrn-sub-form" data-jsub-form>
      <input type="email" name="email" placeholder="输入你的邮箱" aria-label="订阅邮箱"
        value="${value}" maxlength="120" required autocomplete="email" />
      <button type="submit" data-jsub-btn ${s.busy ? 'disabled' : ''}>${s.busy ? '提交中…' : '订阅'}</button>
    </form>
  </div>`;
}
// 重绘后回填输入焦点与光标位置；切换周/月不会把打到一半的邮箱吞掉
function journalSubFill() {
  const box = $('journalBody');
  const input = box && box.querySelector('[data-jsub-form] input');
  if (!input || !journalSubState.focus) return;
  input.focus();
  try { input.setSelectionRange(journalSubState.caret, journalSubState.caret); } catch { /* 老浏览器忽略 */ }
  journalSubState.focus = false;
}
async function journalSubSubmit(form) {
  const s = journalSubState;
  if (s.busy) return;
  const input = form.querySelector('input');
  const email = String(input.value || '').trim();
  if (!email) { toast('先填个邮箱'); input.focus(); return; }
  // 本地降级开发时，服务端会回一个可直接点的确认链接；线上没有这个字段
  s.email = email;
  s.focus = true;
  try { s.caret = input.selectionStart; } catch { s.caret = email.length; }
  s.busy = true;
  renderJournalRack();
  try {
    const res = await fetch('/api/journal-sub', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, freq: s.freq }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { toast(d.error || '订阅失败，稍后再试'); return; }
    if (d.devUrl) {
      // 没配邮件通道的本地环境：直接给个入口把整条确认链路走通
      s.status = 'sent';
      toast('本地降级：确认链接已放到控制台');
      try { window.open(d.devUrl, '_blank', 'noopener'); } catch { /* 弹窗被拦就算了 */ }
    } else if (d.updated) {
      s.status = 'updated';
      toast('已按你选的刊种更新');
    } else if (d.already) {
      s.status = 'already';
      toast('这个邮箱已经订阅过了，刊种没变');
    } else if (d.pending) {
      s.status = 'pending';
      toast('确认邮件还在等你点，去邮箱找一下');
    } else {
      s.status = 'sent';
      toast('确认邮件已发出，去邮箱点一下');
    }
    renderJournalRack();
    // 5 秒后把提示收回，避免占着右栏；重复提交要重置计时，别让上一条把新提示冲掉
    clearTimeout(journalSubTipTimer);
    journalSubTipTimer = setTimeout(() => { s.status = ''; renderJournalRack(); }, 5000);
  } catch {
    toast('网络不太稳，稍后再试');
  } finally {
    s.busy = false;
    renderJournalRack();
  }
}

// 翻整本：杂志式的一页（刊头 / 封面 / 数据 / 本期前二十）
function journalSheetHtml(it) {
  const isMonth = it.type === 'month';
  const live = it.status === 'live';
  const closing = it.phase === 'closing';   // 出刊后攒分中：名次暂定，最晚上架的作品还没攒满 7 天
  const st = it.stats || {};
  const ch = it.champion;
  const list = (it.list || []).slice(0, 20);
  // 前三名灯火：金额由服务端随期次下发（JOURNAL_PRIZE），前端不另抄一份价目；
  // 按名次照标（2026-11-17 站长拍板）：奖额挂的是名次规则，不标反而让人疑惑
  // 「第 1 名怎么没加 200」。站长作品 / 无账号那几笔实际不发灯火，只影响到账，不影响这里的标注。
  const prizeConf = Array.isArray(it.prize) ? it.prize : [];
  const prizeOf = {};
  (it.prizes || []).forEach(p => { if (p && p.points) prizeOf[p.rank] = p.points; });
  const bits = [];
  if (it.works) bits.push(it.works + ' 件新作品上架');
  if (st.likes) bits.push(st.likes + ' 个赞');
  if (st.favs) bits.push(st.favs + ' 次收藏');
  if (st.cmts) bits.push(st.cmts + ' 条评论');
  // 2026-12-17：灯火已退出计分，期刊这格换成详情页打开次数，避免让人误以为灯火还是热度指标。
  if (st.detailPv) bits.push(st.detailPv + ' 次打开');
  if (st.visitors) bits.push(st.visitors + ' 位朋友来过');
  const lede = bits.length
    ? '这一期有 ' + bits.join('、') + '。' + (ch ? '《' + escapeHtml(ch.title) + '》以 ' + ch.score + ' 分拿下榜首。' : '')
    : '这一期还没有作品上架，位置先空着，等下一期。';
  const cover = ch
    ? `<div class="jrn-cover">
         <img src="${imgUrl(ch.thumb, 800)}" alt="" />
         <span class="jrn-cover-shade"></span>
         <div class="jrn-cover-text">
           <span class="jrn-cover-label">本期榜首</span>
           <h3>${escapeHtml(ch.title)}${ch.owner ? '（站长让位）' : ''}</h3>
           <p>${ch.anonymous ? '匿名' : '@' + escapeHtml(ch.author)} · ${ch.score} 分${closing ? '（暂定）' : ''}</p>
         </div>
       </div>`
    : `<div class="jrn-cover is-empty"><div class="jrn-cover-text"><span class="jrn-cover-label">本期</span><h3>这一期没有新作品上架</h3><p>期刊照常出刊，位置先空着</p></div></div>`;
  const rows = list.map(e => {
    // 攒分中的一期：上架还不满 7 天的作品分数还会涨，行内标出来，读者心里有数
    const grow = closing && Date.now() < (Date.parse(e.createdAt) || 0) + 7 * 86400000;
    return `
      <li class="jrn-row" data-jwork="${e.id}">
        <span class="jrn-row-no${e.rank <= 3 ? ' is-top' : ''}">${e.rank}</span>
        <img src="${imgUrl(e.thumb, 400)}" alt="" loading="lazy" />
        <span class="jrn-row-main"><b><span class="jrn-row-ttl">${escapeHtml(e.title)}</span>${e.owner ? '<span class="jrn-own">（站长让位）</span>' : ''}</b><em>${e.anonymous ? '匿名' : '@' + escapeHtml(e.author)}</em></span>
        <span class="jrn-row-score"><b>${e.score}</b><i>${e.likes} 赞 · ${e.favs} 藏 · ${e.uv} 访客${grow ? ' · 攒分中' : ''}</i>${prizeOf[e.rank] ? `<em class="jrn-prize">+${prizeOf[e.rank]} 灯火</em>` : ''}</span>
      </li>`;
  }).join('');
  return `<div class="jrn-issue">
      <div class="jrn-issue-top">
        <span class="jrn-issue-kind">星梦期刊 · ${isMonth ? '月榜' : '周榜'}</span>
        <span class="jrn-issue-badge${live ? ' is-live' : ''}"${closing ? ` data-tip="${jrnGrowTip(it)}"` : ''}>${live ? (closing ? '攒分中' : '本期进行中') : '已出刊'}</span>
      </div>
      <div class="jrn-issue-no">第 ${it.no} 期</div>
      <div class="jrn-issue-date">${jrnRange(it.from, it.to)}${live
        ? ' · ' + (closing ? '终榜 ' + jrnCN(it.finalAt) + ' 0 点落定' : jrnLeftText(it))
        : ' · ' + jrnCN(it.publishAt) + '出刊'}</div>
      ${cover}
      <p class="jrn-lede">${lede}</p>
      <div class="jrn-figures">
        <div><b>${it.works || 0}</b><span>件新作</span></div>
        <div><b>${st.likes || 0}</b><span>获赞</span></div>
        <div><b>${st.favs || 0}</b><span>收藏</span></div>
        <div><b>${st.detailPv || 0}</b><span>次打开</span></div>
        <div><b>${st.visitors || 0}</b><span>位访客</span></div>
      </div>
      ${list.length ? `<ol class="jrn-board">${rows}</ol>` : '<p class="jrn-empty">这一期没有上榜作品</p>'}
      <div class="jrn-sheet-foot">
        <span>${it.next ? '下一期：第 ' + it.next.no + ' 期 · ' + jrnRange(it.next.from, it.next.to) : '下一期正在收稿'}</span>
        <button type="button" class="btn-ghost" data-jrank="${isMonth ? 'month' : 'week'}">去看${isMonth ? '月榜' : '周榜'} ›</button>
      </div>
      <p class="jrn-note">计分与榜单同一套：获赞×2 + 收藏×3 + 评论×3 + 访客×1（超 40 人部分按 0.4 折算）+ 回访加分（回访次数×0.01，第 2 次打开起算，同一人最多计 10 次、最多再 +0.1 分；2026-12-04 起灯火不计分，此前出刊的期次按当时口径存档、不回改）。每件作品只计<b>上架后头 7 天</b>的增量——周日上架的窗口会跨过截稿点往后面借几天，同样攒满 7 天，谁也不吃亏。出刊时的名次是暂定的，攒满 7 天落定；定稿后不再改写名次。${prizeConf.length ? `前三名有灯火：冠军 ${prizeConf[0]} 盏、亚军 ${prizeConf[1]} 盏、季军 ${prizeConf[2]} 盏，<b>定稿当天发放</b>（暂定榜期间名次还会变，先不发）。` : ''}${list.some(e => e.owner) ? '标注「站长让位」的是站长本人的作品：照常参展、分数照实计，但不占前三，把前三的位置和灯火留给其他创作者。' : ''}</p>
    </div>`;
}

async function openJournal(no, type) {
  const modal = $('journalModal');
  const sheet = $('journalSheet');
  if (!modal || !sheet) return;
  const t = type || journalState.type;
  const head = $('journalHeadTitle');
  if (head) head.innerHTML = ic('journal') + ' 星梦期刊 · ' + (t === 'month' ? '月榜' : '周榜') + ' 第 ' + no + ' 期';
  sheet.innerHTML = '<div class="jrn-empty">正在翻开这一期…</div>';
  showModal(modal);
  try {
    const it = await (await fetch('/api/journal?type=' + t + '&no=' + no)).json();
    if (!it || it.error) throw new Error('404');
    sheet.innerHTML = journalSheetHtml(it);
    sheet.scrollTop = 0;
  } catch {
    sheet.innerHTML = '<div class="jrn-empty">这一期还没出刊，或者已经找不到了</div>';
  }
}

// 榜单规则弹窗：从期刊架「期刊怎么出」进来时默认展开「星梦期刊是什么」，
// 从榜单图例的「榜单规则」进来维持原样（默认展开「各维度怎么算」）。
function openRankRules(focus) {
  const modal = $('rankRulesModal');
  if (!modal) return;
  const target = focus === 'journal'
    ? modal.querySelector('#rrJournalQa')
    : modal.querySelector('#rrDimensionsQa');
  modal.querySelectorAll('.rr-qa').forEach(dd => { dd.open = false; });
  if (target) target.open = true;
  const body = modal.querySelector('.rank-rules-body');
  if (body) body.scrollTop = target ? Math.max(0, target.offsetTop - body.offsetTop - 8) : 0;
  showModal(modal);
}

// 期刊架的交互：切换周榜/月榜、点期号翻整本、封面行跳到作品、底部「去看榜单」
function bindJournalRack() {
  const rack = $('journalRack');
  const modal = $('journalModal');
  if (!rack || !modal) return;
  const tabs = $('journalTabs');
  if (tabs) tabs.addEventListener('click', e => {
    const b = e.target.closest('.jrn-tab');
    if (!b || journalState.type === b.dataset.jtype) return;
    journalState.type = b.dataset.jtype;
    renderJournalRack();
    loadJournalRack();
  });
  const body = $('journalBody');
  if (body) body.addEventListener('click', e => {
    const help = e.target.closest('[data-jhelp]');
    if (help) { openRankRules('journal'); return; }
    const b = e.target.closest('[data-jno]');
    if (b) openJournal(Number(b.dataset.jno));
  });
  if (body) {
    // 订阅框受 renderJournalRack 重绘影响，事件挂在容器上走委托；只绑一次
    body.addEventListener('submit', e => {
      const form = e.target.closest && e.target.closest('[data-jsub-form]');
      if (!form) return;
      e.preventDefault();
      journalSubSubmit(form);
    });
    body.addEventListener('input', e => {
      if (e.target && e.target.name === 'email') journalSubState.email = e.target.value;
    });
    // 刊种单选只记状态，不重绘——重绘会打断邮箱输入和焦点
    body.addEventListener('change', e => {
      if (e.target && e.target.name === 'jsubFreq') journalSubState.freq = e.target.value;
    });
  }
  const sheet = $('journalSheet');
  if (sheet) sheet.addEventListener('click', e => {
    const row = e.target.closest('[data-jwork]');
    if (row) { hideModal(modal); openWork(row.dataset.jwork); return; }
    const go = e.target.closest('[data-jrank]');
    if (go) {
      hideModal(modal);
      loadRank(go.dataset.jrank, null, '全部', '全部');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  });
  const close = $('closeJournal');
  if (close) close.onclick = () => hideModal(modal);
  bindMaskClose(modal, () => hideModal(modal));
}

// ---------- 作品详情 ----------
// 用灯火解锁作品（送灯火才能体验）：扣自己的灯火，全额转给作者，然后重新拉一次详情把入口换出来。
// 重新渲染走 openWork 但 noTrack——解锁不是一次新访问，不能把作者的 PV 刷高。