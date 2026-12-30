// ===== 作品详情数据预取（2026-12-07）=====
// 为什么做：详情是 SPA 弹窗（openWork），点开要等一次 /api/works/:id 往返才渲染；空闲时提前把
// 数据拉回来，点开就是本地命中，弹窗接近「秒开」。
// 为什么安全：该接口只取数据、不计浏览（浏览走 POST /api/track），预取不会虚增作者的 PV；
// 这与文章里「预渲染虚增 PV」的坑正好相反，所以这里只预取 JSON、不预渲染整页。
// 三条硬约束：
//  1. 一次性消费：命中即删。点赞/换号后再打开拿到的永远是实时数据，不会被旧缓存挡住。
//  2. 按登录身份隔离：详情带 liked/owned/myVote 等用户态，匿名与各账号各用各的缓存，防串号。
//  3. 首屏零抢占：load + requestIdleCallback 后才启动观察；进视口停留 150ms 才入队；
//     每 300ms 只放 2 条；单页最多 16 条；省流量 / 2g 直接不预取。
const WORK_CACHE_TTL = 60000;
const WORK_CACHE_MAX = 24;
const WORK_PREFETCH_PAGE_MAX = 16;
const workCache = new Map();        // id -> { data, at, userKey }
const pfInflight = new Set();
const pfQueue = [];
const pfSeen = new Set();
let pfTimer = 0;
let pfIO = null;
let pfStarted = false;

// 外链预取（2026-12-17）：/out 只是一次 302，但慢网下仍多一次握手；详情页先异步校验真实地址，
// 点击时直接新开目标页，再用 sendBeacon 补记点击。未命中预取时仍走 /out，安全和旧链接都不丢。
const OUT_LINK_TTL = 60000;
const OUT_LINK_MAX = 64;
const outLinkCache = new Map();       // href -> { url, at }
const outLinkInflight = new Map();    // href -> Promise
function outLinkQuery(a) {
  const u = new URL(a.href, location.origin);
  const q = new URLSearchParams();
  q.set('workId', u.pathname.split('/').pop() || '');
  q.set('k', u.searchParams.get('k') || '');
  // 2026-12-18：英文面的产品链接带 lang=en，预取/上报要和实际跳转同一口径，
  // 否则预取到国内地址、点出去却是海外地址。
  if (u.searchParams.get('lang') === 'en') q.set('lang', 'en');
  return q;
}
function outLangParam(w) {
  return (w && w.enLink) || (typeof zmShowEn === 'function' && zmShowEn()) ? '&lang=en' : '';
}
function outLinkHit(a) {
  const key = a.getAttribute('href');
  const hit = outLinkCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > OUT_LINK_TTL) { outLinkCache.delete(key); return null; }
  return hit;
}
async function prefetchOutLink(a) {
  const key = a.getAttribute('href');
  if (!key || outLinkHit(a) || outLinkInflight.has(key)) return;
  const p = (async () => {
    try {
      const res = await fetch('/api/out/resolve?' + outLinkQuery(a).toString(), { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      if (!data || !/^https?:\/\//i.test(String(data.url || ''))) return;
      outLinkCache.set(key, { url: data.url, at: Date.now() });
      while (outLinkCache.size > OUT_LINK_MAX) outLinkCache.delete(outLinkCache.keys().next().value);
    } catch (_) { /* 预取失败静默，点击时回落 /out */ }
  })();
  outLinkInflight.set(key, p);
  try { await p; } finally { outLinkInflight.delete(key); }
}
function reportOutLinkClick(a) {
  const url = '/api/out/click?' + outLinkQuery(a).toString();
  try {
    if (navigator.sendBeacon) {
      const ok = navigator.sendBeacon(url, new Blob(['1'], { type: 'text/plain' }));
      if (ok) return;
    }
  } catch (_) { /* 回落 fetch */ }
  fetch(url, { method: 'POST', keepalive: true, headers: { 'Content-Type': 'text/plain' }, body: '1' }).catch(() => {});
}

function workUserKey() {
  return state.user ? ('u:' + (state.user.id || state.user.username || '')) : 'anon';
}
function invalidateWorkData(id) {
  if (id) workCache.delete(String(id));
  else workCache.clear();
}
function consumeWorkData(id) {
  const key = String(id);
  const hit = workCache.get(key);
  if (!hit) return null;
  workCache.delete(key);   // 一次性消费：先删再判过期，脏数据绝不留
  if (hit.userKey !== workUserKey() || Date.now() - hit.at > WORK_CACHE_TTL) return null;
  return hit.data;
}
async function prefetchWorkData(id) {
  const key = String(id);
  if (pfInflight.has(key) || workCache.has(key)) return;
  pfInflight.add(key);
  const who = workUserKey();
  try {
    const res = await fetch('/api/works/' + key);
    if (!res.ok) return;
    const data = await res.json();
    if (!data || data.error) return;
    if (who !== workUserKey()) return;   // 请求期间换号了：丢掉，防串号
    workCache.set(key, { data, at: Date.now(), userKey: who });
    while (workCache.size > WORK_CACHE_MAX) workCache.delete(workCache.keys().next().value);
  } catch (_) { /* 预取失败静默，不影响正常打开 */ }
  finally { pfInflight.delete(key); }
}
// 2026-12-17：/w/:id 的 SSR 把详情 JSON 直接写进 #dm-work-boot（与 /api/works/:id 同口径，见 server.js）。
// 直开/刷新详情页时先用这份，省掉一次接口往返（慢网下要排在十几个首屏请求后面等 6 连接）；
// 一次性消费：之后换作品、回看同一件再打开仍走 /api/works/:id 拿实时数据。
function consumeWorkBoot(id) {
  const el = document.getElementById('dm-work-boot');
  if (!el || el.dataset.used === '1') return null;
  let boot = null;
  try { boot = JSON.parse(el.textContent || 'null'); } catch { return null; }
  if (!boot || !boot.data) return null;
  const want = String(id);
  if (String(boot.key) !== want && String(boot.data.id) !== want) return null;
  el.dataset.used = '1';
  el.textContent = '';
  return boot.data;
}
async function fetchWorkDetail(id) {
  const hit = consumeWorkData(id);
  if (hit) return hit;
  const bootHit = consumeWorkBoot(id);
  if (bootHit) return bootHit;
  const res = await fetch('/api/works/' + id);
  return await res.json();
}
function enqueuePrefetch(id) {
  if (!id) return;
  const key = String(id);
  if (pfSeen.has(key) || workCache.has(key) || pfInflight.has(key)) return;
  if (pfSeen.size >= WORK_PREFETCH_PAGE_MAX) return;
  pfSeen.add(key);
  pfQueue.push(key);
  if (pfTimer) return;
  pfTimer = setInterval(() => {
    if (document.hidden) return;   // 切后台暂停，别在后台偷跑流量
    pfQueue.splice(0, 2).forEach(prefetchWorkData);
    if (!pfQueue.length) { clearInterval(pfTimer); pfTimer = 0; }
  }, 300);
}
function observeWorkCards(container) {
  if (!pfIO || !container || !container.querySelectorAll) return;
  container.querySelectorAll('.card[data-id], .work-row[data-id], .rk-row[data-id]').forEach(el => {
    if (el.dataset.pfObs === '1') return;
    el.dataset.pfObs = '1';
    pfIO.observe(el);
  });
}
function startWorkPrefetch() {
  if (pfStarted) return;
  pfStarted = true;
  const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  if (conn && (conn.saveData || (conn.effectiveType && conn.effectiveType.indexOf('2g') >= 0))) return;
  if ('IntersectionObserver' in window) {
    pfIO = new IntersectionObserver(entries => {
      entries.forEach(en => {
        if (!en.isIntersecting) return;
        pfIO.unobserve(en.target);
        const el = en.target;
        setTimeout(() => {
          const r = el.getBoundingClientRect();
          if (r.bottom < 0 || r.top > (window.innerHeight || 800)) return;   // 快速划过就别拉了
          enqueuePrefetch(el.dataset.id);
        }, 150);
      });
    }, { rootMargin: '100px 0px', threshold: 0 });
    observeWorkCards(document);
  }
  document.addEventListener('mouseover', e => {
    if (!e.target.closest) return;
    const el = e.target.closest('.card[data-id], .work-row[data-id], .rk-row[data-id], a[href^="/w/"]');
    if (!el) return;
    const raw = el.dataset.id || (el.getAttribute('href') || '').match(/^\/w\/([A-Za-z0-9_-]+)/);
    enqueuePrefetch(Array.isArray(raw) ? raw[1] : raw);
  }, { passive: true });
  document.addEventListener('touchstart', e => {
    if (!e.target.closest) return;
    const el = e.target.closest('.card[data-id], .work-row[data-id], .rk-row[data-id]');
    if (el && el.dataset.id) enqueuePrefetch(el.dataset.id);
  }, { passive: true });
}
function setupWorkPrefetch() {
  const kick = () => {
    if (window.requestIdleCallback) window.requestIdleCallback(startWorkPrefetch, { timeout: 3000 });
    else setTimeout(startWorkPrefetch, 500);
  };
  if (document.readyState === 'complete') kick();
  else window.addEventListener('load', kick, { once: true });
}

async function unlockWorkByLamp(w) {
  if (!state.user) { openAuth('login'); return; }
  const price = Number(w.lampPrice) || 0;
  const bal = Number(state.user.points || 0);
  if (bal < price) {
    showToast(`灯火不够：还差 ${price - bal} 盏。签到、分享作品、上传作品都能攒灯火`, 4000, 'err');
    return;
  }
  if (!confirm(`用 ${price} 盏灯火解锁「${w.title}」？\n\n解锁后网页 / 下载 / 小程序入口全部可见，永久有效；灯火全额转给作者，站方不抽成。`)) return;
  const btn = $('lampUnlockBtn');
  if (btn) { btn.disabled = true; btn.textContent = '解锁中...'; }
  try {
    const r = await fetch('/api/works/' + encodeURIComponent(w.id) + '/unlock', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}'
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) {
      showToast(d.error || '解锁失败，稍后再试', 4000, 'err');
      if (btn) { btn.disabled = false; btn.textContent = `用 ${price} 盏解锁`; }
      return;
    }
    if (typeof d.points === 'number') refreshPointsUI(d.points);
    showToast(d.already ? '你之前已经解锁过这件作品了' : '解锁成功，入口已打开');
    await openWork(w.id, false, { noTrack: true });
  } catch {
    showToast('网络异常，稍后再试', 3000, 'err');
    if (btn) { btn.disabled = false; btn.textContent = `用 ${price} 盏解锁`; }
  }
}

// 双击同一张卡 / 快速连点两张卡时 openWork 会被连发两次：
// ① 两次 fetch 竞态，后完成者覆盖先完成者——弹窗里显示的不是先点的那件（「错号」）；
// ② 两条 /w/xxx 历史被压进栈，关掉一次弹窗 history.back() 又落回另一条记录，
//    route() 里再 openWork 一次，看起来就是「关掉后先弹另一个详情页」，要关两次；
// ③ 这一关一弹之间滚动锁反复加解锁，最后回列表滚动位置就丢成回到顶部。
// 「一眼看懂」：2026-12-03 站长看详情页后拍板，弹窗里整块撤下。
// 原因：它把下面简介拆成「它是什么 / 解决什么 / 适合谁 / 和同类比」又说一遍，
// 像「收竿」那种作品一眼看过去全是废话。定位句仍留在标题下当副标题，不跟着撤。
// 只动展示层：w.positioning / problem / audience / diff 字段、投稿表单、服务端
// seo.js 的 quickLookHtml（给爬虫看那份）全部保留，想恢复只要还原这个函数。
function renderQuickLook(w) {
  const lead = $('detailLead');
  const box = $('detailQuick');
  const pos = String(w.positioning || '').trim();
  // 定位句和「标题里那句简介」占的是同一个位置（都是「一句话说这是什么」）：
  // 标题带了简介就不重复补一行副标题；标题没带才用定位句补位。
  const hasTitleTag = !!String(detailTitleParts(w)[1] || '').trim();
  const leadText = hasTitleTag ? '' : pos;
  if (lead) {
    lead.textContent = leadText;
    lead.style.display = leadText ? '' : 'none';
  }
  if (box) {
    box.innerHTML = '';
    box.style.display = 'none';
  }
}

// ---------- AI 一句话点评（2026-11-26） ----------
// 服务端懒生成并落库（见 server.js 的 /api/works/:id/ai-take）：有缓存直接渲染，
// 没有就先出占位并发起一次请求；作者本人多一颗「不显示」，关掉后只有自己能看见恢复入口。
// 这里只管展示与触发，生成口径、限流、失败冷却都在服务端，前端不另写一份判断。
const aiTakeAsked = new Set();   // 本次会话已发起过生成的 workId（失败也不无限重试，刷新页面才重来）
function aiTakeBoxHtml(w, text) {
  const off = w.aiTakeOff === true;
  const owner = w.owned === true;
  // 作者按钮：正常态给「不显示」，已隐藏给「恢复显示」；访客看不到任何按钮
  const act = off
    ? (owner ? '<button type="button" class="at-hide" data-aitake="show">恢复显示</button>' : '')
    : (owner && text ? '<button type="button" class="at-hide" data-aitake="hide">不显示</button>' : '');
  const body = off
    ? '<p class="at-text at-off">AI 点评已隐藏，只有你自己能看到这行。</p>'
    : (text
      ? `<p class="at-text">${escapeHtml(text)}</p>`
      : '<p class="at-text at-wait">AI 正在读这件作品…</p>');
  return `<div class="at-head"><span class="at-badge"><i class="ico">${ic('sparkle')}</i> AI 点评</span><span class="at-note">机器视角 · 仅供参考</span>${act}</div>${body}`;
}
function paintAiTakeBox(box, w) {
  if (!box || !w) return;
  const text = String((w.aiTake && w.aiTake.text) || '').trim();
  const off = w.aiTakeOff === true;
  const owner = w.owned === true;
  if (off && !owner) { box.style.display = 'none'; box.innerHTML = ''; return; }
  box.dataset.work = w.id;
  box.innerHTML = aiTakeBoxHtml(w, text);
  box.style.display = '';
  // 作者开关：只切显示 / 隐藏，内容不可改（服务端同样只认这一个动作）
  const btn = box.querySelector('[data-aitake]');
  if (btn) btn.onclick = async () => {
    const want = btn.dataset.aitake === 'hide';
    btn.disabled = true;
    try {
      const r = await fetch('/api/works/' + encodeURIComponent(w.id) + '/ai-take/off', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ off: want })
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { showToast(d.error || '设置失败', undefined, 'err'); return; }
      if (d.off) w.aiTakeOff = true; else delete w.aiTakeOff;
      paintAiTakeBox(box, w);
      showToast(d.off ? '已隐藏 AI 点评' : '已恢复显示 AI 点评', undefined, 'ok');
    } catch { showToast('网络异常，请稍后再试', undefined, 'err'); }
  };
  // 没有缓存、作者也没关：发起一次懒生成（同一会话里每件作品只发起一次）
  if (text || off || aiTakeAsked.has(w.id)) return;
  aiTakeAsked.add(w.id);
  fetch('/api/works/' + encodeURIComponent(w.id) + '/ai-take', { method: 'POST' })
    .then(r => r.json())
    .then(d => {
      if (box.dataset.work !== w.id) return;   // 期间切了作品，这次结果作废
      if (d && d.text) { w.aiTake = { text: d.text }; paintAiTakeBox(box, w); return; }
      if (d && d.off) { w.aiTakeOff = true; paintAiTakeBox(box, w); return; }
      box.style.display = 'none';   // 不可用 / 失败：整块收起，别留一个空占位
      box.innerHTML = '';
    })
    .catch(() => { box.style.display = 'none'; });
}
function paintAiTake(w) {
  if (!w || !w.id) return;
  paintAiTakeBox($('detailAiTake'), w);
}

// ---------- 相关合集（2026-12-21 站长：AI 点评下边放一块「相关合集」，每次随机列 3 件作品） ----------
// 数据来自 /api/works/:id/related-topic：服务端按作品归属的专题随机选题，再随机洗牌取 3 件（剔除当前作品）。
// 每次打开 / 换作品都重新请求一次，所以同一件作品每次看到的 3 件也不一样；取不到（专题里没有别件）整块收起。
// 行卡直接复用「相关作品」的 .related-item 样式，点一条就地换到那件作品（同 renderDetailBox 的口径）。
let relatedTopicToken = 0;   // 只让最后一次请求渲染：快速连换作品时，慢回来的旧结果直接丢弃
function relatedTopicHtml(t, list) {
  const thumbHtml = x => {
    const u = x.thumb || x.image;
    return u
      ? `<img class="related-thumb" src="${escapeHtml(imgUrl(u, 400))}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.style.visibility='hidden'" />`
      : '<span class="related-thumb" aria-hidden="true"></span>';
  };
  const nameOf = x => (typeof zmShowEn === 'function' && zmShowEn())
    ? (zmEnField(x, 'titleEn', 'titleName') || zmEnField(x, 'titleEn', 'title') || x.title || '')
    : (x.titleName || x.title || '');
  const descOf = x => (typeof zmShowEn === 'function' && zmShowEn() && String(x.introEn || '').trim())
    ? (zmEnField(x, 'summaryEn', '') || zmEnField(x, 'titleEn', '') || String(x.cardDesc || '').trim())
    : (x.cardDesc || x.introText || '');
  const no = Number(t.no) ? '合集 ' + String(Number(t.no)).padStart(2, '0') : '合集';
  const url = '/topic/' + encodeURIComponent(t.slug);
  return `<div class="drt-head">
      <span class="drt-badge"><i class="ico">${ic('layers')}</i> 相关合集</span>
      <span class="drt-no">${escapeHtml(no)}</span>
    </div>
    <a class="drt-title" href="${url}" data-nav title="进入合集：${escapeHtml(t.title || '')}"><span>${escapeHtml(t.title || '')}</span><span class="drt-arrow" aria-hidden="true">→</span></a>
    <div class="related-list drt-list">${list.map(x => `
      <button type="button" class="related-item" data-rt-work="${escapeHtml(x.id)}">
        ${thumbHtml(x)}
        <span class="related-main">
          <b class="related-name">${escapeHtml(nameOf(x))}</b>
          <span class="related-desc">${escapeHtml(descOf(x))}</span>
        </span>
      </button>`).join('')}</div>
    <a class="drt-more" href="${url}" data-nav>进合集看全部 ${Number(t.count) || list.length} 件 <span aria-hidden="true">›</span></a>`;
}
// ---------- 相关需求（2026-12-29：站内详情弹窗与完整页「按需求找」口径一致） ----------
// 数据直接取详情接口 w.uses（服务端 useLinksForWork 只返回已达 minWorks 的正式需求页），
// 不额外发请求；/use/:slug 是 SSR 独立页，因此这里用普通链接整页跳转，不走 SPA data-nav。
function paintRelatedUses(w) {
  const box = $('detailRelatedUses');
  if (!box) return;
  const uses = w && Array.isArray(w.uses) ? w.uses.filter(x => x && x.name && x.href) : [];
  box.style.display = uses.length ? '' : 'none';
  box.innerHTML = uses.length ? `<div class="dru-head">
      <span class="drt-badge"><i class="ico">${ic('compass')}</i> 相关需求</span>
      <span class="drt-no">${uses.length} 类</span>
    </div>
    <p class="dru-tip">这件作品可以满足这些需求</p>
    <div class="dru-list">${uses.map(x => `
      <a class="dru-chip" href="${escapeHtml(x.href)}" title="查看「${escapeHtml(x.name)}」需求合集${Number(x.count) ? ' · ' + Number(x.count) + ' 件作品' : ''}">
        <span>${escapeHtml(x.name)}</span>${Number(x.count) ? `<em>${Number(x.count)}</em>` : ''}<i aria-hidden="true">›</i>
      </a>`).join('')}</div>
    <a class="drt-more" href="/use">查看全部需求 <span aria-hidden="true">›</span></a>` : '';
}

function paintRelatedTopic(w) {
  const box = $('detailRelatedTopic');
  if (!box) return;
  const token = ++relatedTopicToken;
  box.style.display = 'none';
  box.innerHTML = '';
  if (!w || !w.id) return;
  fetch('/api/works/' + encodeURIComponent(w.id) + '/related-topic', { cache: 'no-store' })
    .then(r => (r.ok ? r.json() : null))
    .then(d => {
      if (token !== relatedTopicToken) return;   // 期间换了作品，这次结果作废
      if (!d || !d.ok || !d.topic || !d.topic.slug || !Array.isArray(d.works) || !d.works.length) return;
      box.innerHTML = relatedTopicHtml(d.topic, d.works.slice(0, 3));
      box.style.display = '';
      box.querySelectorAll('[data-rt-work]').forEach(el => {
        // 滚动位置统一交给 openWork 处理（同相关作品），这里不手动清零
        el.onclick = () => openWork(el.dataset.rtWork);
      });
    })
    .catch(() => {});
}

// ---------- 支持作品：加鸡腿 + 点亮作品（2026-12-23 站长） ----------
// 右栏最下方卡片：给作者加鸡腿（¥1/¥5/¥10/¥20，作者可提现 95%，其余 5% 为通道手续费）
// + 点亮作品（¥1 挂首页「梦友推荐」1 天 / ¥10 挂 14 天）。档位与当前状态由 /api/support/info 下发；
// 点档位 → POST /api/support/create 拿二维码（站内自绘，指向 /alipay/support/:单号 落地页）→ 弹窗扫码，
// 每 2.5 秒 POST /api/support/confirm 主动查单，delivered 即切成功态并刷新卡片（点亮中 / 余额）。
let supportWork = null;    // 当前详情里的作品 { id, title }
let supportInfo = null;    // /api/support/info 最近一次结果
let supportIntl = null;    // /api/waffo/support-info 最近一次结果（国际卡打赏/点亮）
let supportPayMethod = ''; // 'dom' 支付宝 / 'intl' Waffo 国际卡；按语言默认（英文国际卡优先）
let supportToken = 0;      // 防串台：快速切换作品时旧响应作废
let supportPollTimer = 0;
let supportPollSeq = 0;
let supportPayState = null;

// 与灯火小铺同一口径：/en 前缀或点胶囊切到英文后，国际卡排第一并默认选中
const supportIsEn = () => (/^\/en(\/|$)/.test(location.pathname)) || !!(window.ZMI18n && window.ZMI18n.isEn && window.ZMI18n.isEn());

function supportTimeLeft(end) {
  const ms = Math.max(0, Number(end || 0) - Date.now());
  const h = Math.ceil(ms / 3600000);
  if (h <= 0) return '已结束';
  if (h <= 48) return '剩 ' + h + ' 小时';
  return '剩 ' + Math.ceil(h / 24) + ' 天';
}
function paintDetailSupportBox(box, w, info) {
  if (!box) return;
  if (!info) { box.hidden = true; box.innerHTML = ''; return; }
  const en = supportIsEn();
  const intlOn = !!(supportIntl && supportIntl.enabled);
  if (intlOn && supportPayMethod !== 'dom' && supportPayMethod !== 'intl') supportPayMethod = en ? 'intl' : 'dom';
  if (!intlOn) supportPayMethod = 'dom';
  const method = intlOn && supportPayMethod === 'intl' ? 'intl' : 'dom';
  const sym = method === 'intl' ? '$' : '¥';
  const owned = !!(w && w.owned) || !!(info && info.wallet);
  const plans = (info.light && info.light.plans) || [];
  const presets = (info.egg && info.egg.presets) || [];
  const intlPresets = (supportIntl && supportIntl.egg && supportIntl.egg.presets) || [];
  const intlPlans = (supportIntl && supportIntl.light && supportIntl.light.plans) || [];
  const ratePct = Number(info.egg && info.egg.ratePct) || 95;
  const minWdYuan = Math.round((Number(info.egg && info.egg.minWithdrawFen) || 500) / 100);
  const eggOn = !owned && presets.length > 0 && !(info.egg && info.egg.disabled);   // 作者关了打赏就不显示鸡腿块
  if (!plans.length && !eggOn) { box.hidden = true; box.innerHTML = ''; return; }
  const T = en ? {
    eyebrow: 'Like this work?', warm: 'Let the maker know',
    active: 'Lit up on the homepage · ', wallet: 'My balance', walletAvail: 'Available ¥', withdraw: 'Withdraw ›',
    eggTitle: 'Buy the maker a coffee', eggTag: `${ratePct}% goes to the author`,
    eggDesc: 'Found this useful? Send a tip to support the maker.',
    eggFineDom: `${ratePct}% of your tip goes to the author's withdrawable balance (min ¥${minWdYuan} withdrawal); the rest covers payment processing and platform maintenance. Authors can turn tips off anytime.`,
    eggFineIntl: 'Paid in USD by international card (Visa / Mastercard / Apple Pay / Google Pay). 95% of the converted amount goes to the author\'s withdrawable balance; your card issuer may charge a currency-conversion fee.',
    lightTitle: 'Light up this work', lightTag: 'On the homepage',
    lightDesc: 'Feature this work in "Maker Picks" on the homepage so more visitors discover it.',
    lightFineDom: 'Your work stays in the homepage "Maker Picks" section for the selected number of days from payment, then goes offline automatically.',
    lightFineIntl: 'Paid in USD by international card. Your work stays in the homepage "Maker Picks" section for the selected number of days from payment, then goes offline automatically.',
    tabDom: 'Alipay / WeChat · CNY', tabIntl: 'International card · USD', tabLabel: 'Payment method',
    eggGroup: 'Choose a tip amount', lightGroup: 'Choose how long to light up',
  } : {
    eyebrow: '喜欢这件作品？', warm: '让作者知道',
    active: '正在首页「梦友推荐」点亮中 · ', wallet: '我的余额', walletAvail: '可提现 ¥', withdraw: '去提现 ›',
    eggTitle: '给作者加个鸡腿', eggTag: `${ratePct}% 直接到作者账下`,
    eggDesc: '这件作品对你有帮助？给作者加个鸡腿，让 TA 更有动力继续更新。',
    eggFineDom: `打赏的 ${ratePct}% 计入作者可提现余额（满 ¥${minWdYuan} 可提现），其余用于支付通道手续费、平台扣费与服务器维护；作者可在余额页随时关闭打赏。`,
    eggFineIntl: '国际卡按美元扣款，95% 折算后计入作者可提现余额（满 ¥' + minWdYuan + ' 可提现）；发卡行可能另收货币转换费，作者可在余额页随时关闭打赏。',
    lightTitle: '点亮这件作品', lightTag: '挂在首页',
    lightDesc: method === 'intl' ? '用国际卡点亮，作品会出现在首页右栏「梦友推荐」，让更多逛客看到它。' : '扫码点亮，作品会出现在首页右栏「梦友推荐」，让更多逛客看到它。',
    lightFineDom: '点亮期间作品挂在首页「梦友推荐」区，从付款成功起算，到点自动下线。',
    lightFineIntl: '国际卡按美元扣款；点亮期间作品挂在首页「梦友推荐」区，从付款成功起算，到点自动下线。',
    tabDom: '支付宝 / 微信', tabIntl: '国际卡 · USD', tabLabel: '付款方式',
    eggGroup: '选择鸡腿金额', lightGroup: '选择点亮时长',
  };
  const act = info.light && info.light.active;
  const actHtml = act
    ? `<div class="dsp-active"><i class="ico">${ic('sparkle')}</i><span>${T.active}${escapeHtml(supportTimeLeft(act.endsAt))}</span></div>`
    : '';
  const wallet = info.wallet;
  // 2026-12-29：登录用户显示统一余额（充值 + 邀请返佣 + 鸡腿），点亮/买灯火可直接用余额付
  const bal = info.balance;
  const walletFen = bal ? Number(bal.balanceFen || 0) : (wallet ? Number(wallet.availableFen || 0) : 0);
  const walletHtml = (bal || wallet)
    ? `<a class="dsp-wallet" href="/wallet" data-nav title="${en ? 'View balance, recharge and withdrawals' : '查看余额明细、充值与提现'}"><span>${en ? 'Balance' : '我的余额'}</span><b>${en ? 'Available ¥' : '可用 ¥'}${(walletFen / 100).toFixed(2)}</b><em>${en ? 'Details ›' : '明细 ›'}</em></a>`
    : '';
  const tabsHtml = intlOn ? `<div class="lp-tabs dsp-tabs" role="tablist" aria-label="${T.tabLabel}">
    ${en
      ? `<button type="button" class="lp-tab${method === 'intl' ? ' is-on' : ''}" data-dsp-tab="intl" role="tab" aria-selected="${method === 'intl'}">${T.tabIntl}</button><button type="button" class="lp-tab${method === 'dom' ? ' is-on' : ''}" data-dsp-tab="dom" role="tab" aria-selected="${method === 'dom'}">${T.tabDom}</button>`
      : `<button type="button" class="lp-tab${method === 'dom' ? ' is-on' : ''}" data-dsp-tab="dom" role="tab" aria-selected="${method === 'dom'}">${T.tabDom}</button><button type="button" class="lp-tab${method === 'intl' ? ' is-on' : ''}" data-dsp-tab="intl" role="tab" aria-selected="${method === 'intl'}">${T.tabIntl}</button>`}
  </div>` : '';
  const intlPresetOf = (fen) => intlPresets.find(x => x.fen === fen) || null;
  const eggHtml = eggOn ? `
    <div class="dsp-block">
      <div class="dsp-head"><span class="dsp-title"><i class="ico">${ic('fire')}</i> ${T.eggTitle}</span><span class="dsp-tag">${T.eggTag}</span></div>
      <p class="dsp-desc">${T.eggDesc}</p>
      <div class="dsp-eggs" role="group" aria-label="${T.eggGroup}">
        ${presets.map(p => {
          const ip = method === 'intl' ? intlPresetOf(p.fen) : null;
          const amt = ip ? ip.amountText : p.amountText;
          const title = en
            ? `${sym}${amt} · ${ratePct}% to the author`
            : (ip ? `付 $${amt}（约 ¥${(Number(ip.netFen || 0) / 100 / (ratePct / 100)).toFixed(2)}），其中 ¥${escapeHtml(ip.netText)} 直接到作者账下` : `付 ¥${escapeHtml(p.amountText)}，其中 ¥${escapeHtml(p.netText)} 直接到作者账下`);
          return `<button type="button" class="dsp-egg" data-utag="ui_btn_鸡腿${Math.round(Number(p.fen) / 100)}元" data-egg-fen="${p.fen}" title="${escapeHtml(title)}"><b>${sym}${escapeHtml(amt)}</b></button>`;
        }).join('')}
      </div>
      <p class="dsp-fine">${method === 'intl' ? T.eggFineIntl : T.eggFineDom}</p>
    </div>` : '';
  const intlPlanOf = (id) => intlPlans.find(x => x.id === id) || null;
  const lightHtml = plans.length ? `
    <div class="dsp-block">
      <div class="dsp-head"><span class="dsp-title"><i class="ico">${ic('sparkle')}</i> ${T.lightTitle}</span><span class="dsp-tag">${T.lightTag}</span></div>
      <p class="dsp-desc">${T.lightDesc}</p>
      <div class="dsp-plans" role="group" aria-label="${T.lightGroup}">
        ${plans.map((p, i) => {
          const ip = method === 'intl' ? intlPlanOf(p.id) : null;
          const amt = ip ? ip.amountText : p.amountText;
          const name = en ? `${Number(p.days) || 1} day${Number(p.days) > 1 ? 's' : ''}` : p.name;
          const tag = ip ? (p.tag === '更划算' ? (en ? 'Better value' : '更划算') : p.tag) : p.tag;
          return `<button type="button" class="dsp-plan${i ? ' is-pro' : ''}" data-utag="ui_btn_点亮${Number(p.days) || 1}天" data-light-plan="${escapeHtml(p.id)}"><b>${sym}${escapeHtml(amt)}</b><span>${escapeHtml(name)}</span>${tag ? `<em>${escapeHtml(tag)}</em>` : ''}</button>`;
        }).join('')}
      </div>
      <p class="dsp-fine">${method === 'intl' ? T.lightFineIntl : T.lightFineDom}</p>
    </div>` : '';
  box.innerHTML = `<div class="dsp-head-main"><span class="dsp-eyebrow">${T.eyebrow}</span><span class="dsp-warm">${T.warm}</span></div>${tabsHtml}${actHtml}${eggHtml}${lightHtml}${walletHtml}`;
  box.hidden = false;
  box.querySelectorAll('[data-dsp-tab]').forEach(btn => {
    btn.addEventListener('click', () => {
      supportPayMethod = btn.getAttribute('data-dsp-tab');
      paintDetailSupportBox(box, w, info);
    });
  });
  box.querySelectorAll('[data-egg-fen]').forEach(btn => {
    btn.addEventListener('click', () => openSupportPay({ type: 'egg', amountFen: Number(btn.dataset.eggFen), method }));
  });
  box.querySelectorAll('[data-light-plan]').forEach(btn => {
    btn.addEventListener('click', () => openSupportPay({ type: 'light', planId: btn.dataset.lightPlan, method }));
  });
}
function paintDetailSupport(w) {
  const box = $('detailSupport');
  if (!box || !w || !w.id) return;
  const token = ++supportToken;
  supportWork = { id: w.id, title: w.title || '', owned: !!w.owned };
  supportInfo = null;
  supportIntl = null;
  if (supportIsEn()) supportPayMethod = 'intl'; else if (!supportPayMethod) supportPayMethod = 'dom';
  box.hidden = true;
  box.innerHTML = '';
  Promise.all([
    fetch('/api/support/info?workId=' + encodeURIComponent(w.id), { cache: 'no-store' }).then(r => r.json()),
    fetch('/api/waffo/support-info', { cache: 'no-store' }).then(r => r.json()).catch(() => null),
  ]).then(([d, wf]) => {
    if (token !== supportToken) return;
    if (!d || !d.ok || !d.enabled) { box.hidden = true; box.innerHTML = ''; return; }
    supportInfo = d;
    supportIntl = wf;
    paintDetailSupportBox(box, supportWork, d);
  }).catch(() => {});
}
function stopSupportPoll() {
  if (supportPollTimer) { clearInterval(supportPollTimer); supportPollTimer = 0; }
  supportPollSeq++;
}
function supportModalEls() {
  const modal = $('lightPayModal');
  if (!modal) return null;
  const els = {
    modal,
    eyebrow: $('spEyebrow'), title: $('spTitle'), work: $('spWork'),
    pay: $('spPay'), done: $('spDone'),
    amount: $('spAmount'), plan: $('spPlan'), qr: $('spQr'), qrWait: $('spQrWait'),
    openCashier: $('spOpenCashier'), cancel: $('spCancel'), status: $('spStatus'), note: $('spNote'),
    guideTip: modal.querySelector('.sp-guide-tip'), qrAlt: $('spQrAlt'),
    qrAltSummary: modal.querySelector('#spQrAlt summary'), qrTip: modal.querySelector('.sp-qr-tip'),
    doneTitle: $('spDoneTitle'), doneText: $('spDoneText'), doneBtn: $('spDoneBtn'), close: $('spClose')
  };
  if (!modal._spBound) {
    modal._spBound = true;
    const close = () => closeSupportModal();
    els.close.onclick = close;
    els.cancel.onclick = close;
    els.doneBtn.onclick = close;
    modal.addEventListener('click', e => { if (e.target === modal) close(); });
  }
  return els;
}
function closeSupportModal() {
  stopSupportPoll();
  const modal = $('lightPayModal');
  if (modal && modal.style.display !== 'none') hideModal(modal);
  supportPayState = null;
}
// Umami 支持漏斗：点档位（按钮 data-utag=ui_btn_鸡腿N元 / ui_btn_点亮N天）→ support_order → support_paid。
// 不能调全局 trackAction：05-pages.js 里同名三参 trackAction（/api/track 账本）把 01-core 的 Umami 版盖掉了，
// 这里直接走 umami-auto.js 的 window.trackUmamiAction（action_done 事件，data.action 区分）。
function trackSupport(action, kind, amountText, days) {
  try {
    if (typeof window.trackUmamiAction !== 'function') return;
    const extra = { kind: kind === 'light' ? 'light' : 'egg', price: String(amountText || '') };
    if (Number(days) > 0) extra.days = Number(days);
    window.trackUmamiAction(action, extra);
  } catch (e) { /* 统计失败不影响支付 */ }
}
async function openSupportPay(opts) {
  if (!supportWork || !supportWork.id) return;
  const info = supportInfo || {};
  const en = supportIsEn();
  const intlOn = !!(supportIntl && supportIntl.enabled);
  const method = opts.method === 'intl' && intlOn ? 'intl' : 'dom';
  const sym = method === 'intl' ? '$' : '¥';
  const presets = (info.egg && info.egg.presets) || [];
  const plans = (info.light && info.light.plans) || [];
  const intlPresets = (supportIntl && supportIntl.egg && supportIntl.egg.presets) || [];
  const intlPlans = (supportIntl && supportIntl.light && supportIntl.light.plans) || [];
  const ratePct = Number(info.egg && info.egg.ratePct) || 95;
  const minWdYuan = Math.round((Number(info.egg && info.egg.minWithdrawFen) || 500) / 100);
  let amountText = '', planText = '', note = '', title = '', eyebrow = '';
  if (opts.type === 'egg') {
    const p = presets.find(x => x.fen === opts.amountFen);
    if (!p) return;
    const ip = method === 'intl' ? (intlPresets.find(x => x.fen === p.fen) || null) : null;
    amountText = ip ? ip.amountText : p.amountText;
    if (en) {
      planText = `${ratePct}% goes to the author`;
      title = 'Buy the maker a coffee';
      eyebrow = 'Send a tip';
      note = method === 'intl'
        ? `Paid in USD by international card (Visa / Mastercard / Apple Pay / Google Pay). ${ratePct}% of the converted amount goes to the author's withdrawable balance; your card issuer may charge a conversion fee. Non-refundable except for platform errors.`
        : `${ratePct}% of ¥${p.amountText} goes directly to the author's withdrawable balance (min ¥${minWdYuan} withdrawal); the rest covers payment processing and platform maintenance. Credited immediately; non-refundable except for platform errors.`;
    } else {
      planText = ip ? `$${ip.amountText} · 其中 ¥${ip.netText} 直接到作者账下` : ('其中 ¥' + p.netText + ' 直接到作者账下');
      title = '给作者加个鸡腿';
      eyebrow = '请作者吃鸡腿';
      note = method === 'intl'
        ? `$${ip ? ip.amountText : amountText} 通过国际卡支付，${ratePct}% 折算后计入作者可提现余额（满 ¥${minWdYuan} 可提现）；发卡行可能另收货币转换费；付款后立即到账，除平台原因外不退款。`
        : `¥${p.amountText} 中有 ${ratePct}% 直接到作者账下（满 ¥${minWdYuan} 可提现），其余用于支付通道手续费、平台扣费与服务器维护；付款后立即到账，除平台原因外不退款。`;
    }
  } else {
    const p = plans.find(x => x.id === opts.planId);
    if (!p) return;
    const ip = method === 'intl' ? (intlPlans.find(x => x.id === p.id) || null) : null;
    amountText = ip ? ip.amountText : p.amountText;
    if (en) {
      planText = `Featured on the homepage for ${Number(p.days) || 1} day${Number(p.days) > 1 ? 's' : ''}`;
      title = 'Light up this work';
      eyebrow = 'Help more people find it';
      note = method === 'intl'
        ? `Paid in USD by international card. Your work appears in "Maker Picks" on the homepage for ${p.days} day${Number(p.days) > 1 ? 's' : ''} from payment, then goes offline automatically. Non-refundable except for platform errors.`
        : `Your work appears in "Maker Picks" on the homepage for ${p.days} day${Number(p.days) > 1 ? 's' : ''} from payment, then goes offline automatically. Non-refundable except for platform errors.`;
    } else {
      planText = (method === 'intl' ? '国际卡 · ' : '') + p.name + ' · 挂在首页「梦友推荐」';
      title = '点亮这件作品';
      eyebrow = '让更多人看到它';
      note = (method === 'intl' ? '国际卡按美元扣款；' : '') + '付款成功后作品立即出现在首页右栏「梦友推荐」，展示 ' + p.days + ' 天（从付款成功起算），到点自动下线；除平台原因外不退款。';
    }
  }
  const els = supportModalEls();
  if (!els) return;
  // 先开弹窗、再创建订单：慢请求期间也有明确反馈
  els.eyebrow.textContent = eyebrow;
  els.title.textContent = title;
  els.work.textContent = en ? (supportWork.title || 'Work') : ('《' + (supportWork.title || '作品') + '》');
  els.amount.textContent = sym + amountText;
  els.plan.textContent = planText;
  els.note.textContent = note;
  const cashierText = method === 'intl'
    ? (en ? 'Continue to Waffo checkout ›' : '点此打开 Waffo 国际卡收银台 ↗')
    : (en ? 'Open Alipay checkout, then scan the QR code on your phone ↗' : '点此打开支付宝收银台，手机扫收银台二维码直接付款 ↗');
  const scanText = method === 'intl'
    ? (en ? 'Or pay by international card ›' : '改用国际卡支付 ›')
    : (en ? 'Or pay by Alipay / WeChat QR ›' : '改用支付宝 / 微信扫码支付 ›');
  els.status.textContent = en ? 'Creating order…' : '正在创建订单…';
  if (els.guideTip) els.guideTip.textContent = method === 'intl'
    ? (en ? 'Waffo hosted checkout accepts Visa / Mastercard / Apple Pay / Google Pay. Sign in to your site account first; delivery is automatic after payment.'
      : 'Waffo 托管收银台支持 Visa / Mastercard / Apple Pay / Google Pay；需先登录本站账号，付款后权益自动生效。')
    : (en ? 'Opens the official Alipay checkout. Scan its QR code with the Alipay app on your phone; payment never goes through this site.'
      : '打开后是支付宝官方收银台，手机支付宝「扫一扫」扫收银台上的二维码即可付款，不经过本站跳转。');
  if (els.qrAlt) els.qrAlt.style.display = method === 'intl' ? 'none' : '';
  if (els.qrAltSummary) els.qrAltSummary.textContent = en
    ? 'Alternative: site QR code (opens this site first, then redirects to checkout)'
    : '备用：改用站内网址码（扫码会先打开本站，再跳收银台）';
  if (els.qrTip) els.qrTip.textContent = en ? 'Scan with the Alipay app to pay' : '打开支付宝「扫一扫」扫码付款';
  els.qr.removeAttribute('src');
  els.qr.style.visibility = 'hidden';
  els.qrWait.style.display = '';
  els.openCashier.disabled = true;
  els.openCashier.textContent = en ? 'Creating order…' : '正在生成订单…';
  els.openCashier.onclick = null;
  els.pay.style.display = '';
  els.done.style.display = 'none';
  showModal(els.modal);
  stopSupportPoll();
  const seq = ++supportPollSeq;
  const workId = supportWork.id, workTitle = supportWork.title || '';

  // 创建支付宝 / Waffo 订单并进入扫码轮询（原流程，仅用户选择外部支付时走）
  const beginOrder = async () => {
    let d;
    try {
      const r = await fetch(method === 'intl' ? '/api/waffo/support-create' : '/api/support/create', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: opts.type, workId: workId, planId: opts.planId || '', amountFen: opts.amountFen || 0,
          ...(method === 'intl' ? { currency: 'USD' } : {})
        })
      });
      d = await r.json().catch(() => ({}));
      if (!r.ok || !d.ok || (method === 'intl' && !d.checkoutUrl)) {
        els.openCashier.textContent = en ? 'Could not create the order. Please retry.' : '订单生成失败，请关闭后重试';
        els.status.textContent = (d && d.error) || (en ? 'Checkout failed, please retry.' : '下单失败，请稍后重试');
        return;
      }
    } catch (e) {
      els.openCashier.textContent = en ? 'Network error. Please retry.' : '网络异常，请关闭后重试';
      els.status.textContent = en ? 'Network error, please retry.' : '网络异常，请稍后重试';
      return;
    }
    if (seq !== supportPollSeq) return;   // 弹窗已关或已换单
    trackSupport('support_order', opts.type, sym + amountText, opts.type === 'light' ? (d.days || (info.light && (plans.find(p => p.id === opts.planId) || {}).days) || 0) : 0);
    // 国际卡：整页跳转 Waffo 托管收银台（禁止 window.open），付款结果以 Webhook 为准、由回跳页确认
    if (method === 'intl') {
      els.status.textContent = en ? 'Opening Waffo checkout…' : '正在打开 Waffo 收银台…';
      els.openCashier.disabled = false;
      els.openCashier.textContent = cashierText;
      els.openCashier.onclick = () => { location.href = d.checkoutUrl; };
      location.href = d.checkoutUrl;
      return;
    }
    supportPayState = { outTradeNo: d.outTradeNo, type: opts.type, workId: workId, workTitle: workTitle, amountText: amountText, days: d.days || 0 };
    els.qr.src = d.qr || '';
    els.qr.style.visibility = 'visible';
    els.qrWait.style.display = 'none';
    els.openCashier.disabled = false;
    els.openCashier.textContent = cashierText;
    els.status.textContent = en ? 'Waiting for payment… (confirmed automatically)' : '等待支付…（付款后自动确认）';
    // 电脑端兜底：把服务端给的 page.pay 表单写到新标签并自动提交，跳到支付宝收银台
    els.openCashier.onclick = () => {
      if (!d.paymentHtml) { window.open('/alipay/support/' + encodeURIComponent(d.outTradeNo), '_blank', 'noopener'); return; }
      const win = window.open('', '_blank');
      if (!win) { showToast(en ? 'Popup blocked. Allow popups or scan the QR code.' : '浏览器拦截了新标签，请允许弹窗或直接用手机扫码', undefined, 'warn'); return; }
      try { win.document.open(); win.document.write(d.paymentHtml); win.document.close(); }
      catch (err) { win.location.href = '/alipay/support/' + encodeURIComponent(d.outTradeNo); }
    };
    // 轮询主动查单：2.5 秒一次，最多约 8 分钟
    let tries = 0;
    const no = d.outTradeNo;
    supportPollTimer = setInterval(async () => {
      if (seq !== supportPollSeq) return;
      tries++;
      if (tries > 192) { stopSupportPoll(); els.status.textContent = en ? 'Payment not detected. Please retry later.' : '长时间未检测到付款，请重新下单或稍后刷新查看。'; return; }
      try {
        const r = await fetch('/api/support/confirm', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ outTradeNo: no })
        });
        const c = await r.json().catch(() => ({}));
        if (seq !== supportPollSeq) return;
        if (c && c.status === 'delivered') { stopSupportPoll(); onSupportPaid(els, c, opts); }
        else if (c && c.tradeState === 'CLOSED') { stopSupportPoll(); els.status.textContent = en ? 'Order closed. Please start a new one.' : '订单已关闭，请关闭弹窗后重新下单。'; }
      } catch (e) { /* 下一次再试 */ }
    }, 2500);
  };

  // 2026-12-29 统一余额：点亮可直接用余额付（充值 + 返佣 + 鸡腿）。余额够时先给「用余额支付」主按钮，
  // 用户点了才扣款、不创建支付宝单；点「改用扫码支付」才走 beginOrder 原流程。
  const bal = opts.type === 'light' && method === 'dom' && info.balance ? info.balance : null;
  const lightPlan = opts.type === 'light' ? plans.find(p => p.id === opts.planId) : null;
  const planFen = lightPlan ? Math.round(Number(lightPlan.amountText || 0) * 100) : 0;
  const canBalance = !!(bal && planFen > 0 && Number(bal.balanceFen || 0) >= planFen);
  let balBtn = els.pay.querySelector('#spBalancePay');
  if (balBtn) balBtn.remove();
  let balTip = els.pay.querySelector('#spBalanceTip');
  if (balTip) balTip.remove();
  if (canBalance) {
    balBtn = document.createElement('button');
    balBtn.type = 'button';
    balBtn.id = 'spBalancePay';
    balBtn.className = 'btn-primary sp-main sp-bal-pay';
    balBtn.textContent = en
      ? `Pay ¥${amountText} with balance (available ¥${(Number(bal.balanceFen) / 100).toFixed(2)})`
      : `用余额支付 ¥${amountText}（可用余额 ¥${(Number(bal.balanceFen) / 100).toFixed(2)}）`;
    els.openCashier.parentNode.insertBefore(balBtn, els.openCashier);
    balTip = document.createElement('p');
    balTip.id = 'spBalanceTip';
    balTip.className = 'sp-guide-tip';
    balTip.textContent = en
      ? 'Your balance comes from top-ups, referral rebates and tips. Paying with it lights the work instantly — no Alipay redirect.'
      : '余额来自充值、邀请返佣与鸡腿收益；确认后立即点亮，不跳转支付宝。';
    els.openCashier.parentNode.insertBefore(balTip, els.qrAlt || els.openCashier.nextSibling);
    els.qrWait.style.display = 'none';
    if (els.qrAlt) els.qrAlt.style.display = 'none';
    els.openCashier.disabled = false;
    els.openCashier.textContent = scanText;
    els.status.textContent = en ? 'Choose how to pay' : '选一种支付方式';
    els.openCashier.onclick = () => {
      balBtn.disabled = true;
      balTip.textContent = en
        ? 'Opens the official Alipay checkout. Scan its QR code with the Alipay app on your phone.'
        : '打开后是支付宝官方收银台，手机支付宝「扫一扫」扫收银台上的二维码即可付款。';
      if (els.qrAlt) els.qrAlt.style.display = '';
      els.qrWait.style.display = '';
      els.openCashier.disabled = true;
      els.openCashier.textContent = en ? 'Creating order…' : '正在生成订单…';
      els.openCashier.onclick = null;
      els.status.textContent = en ? 'Creating order…' : '正在创建订单…';
      beginOrder();
    };
    balBtn.onclick = async () => {
      const oldTxt = balBtn.textContent;
      balBtn.disabled = true;
      balBtn.textContent = en ? 'Paying with balance…' : '正在用余额支付…';
      try {
        const r = await fetch('/api/support/pay-with-balance', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ workId: workId, planId: opts.planId }),
        });
        const d = await r.json().catch(() => ({}));
        if (seq !== supportPollSeq) return;
        if (!r.ok || !d || !d.ok) {
          showToast((d && d.error) || (en ? 'Balance payment failed, please retry.' : '余额支付失败，请重试'), undefined, 'warn');
          balBtn.disabled = false;
          balBtn.textContent = oldTxt;
          return;
        }
        supportPayState = { outTradeNo: d.outTradeNo, type: opts.type, workId: workId, workTitle: workTitle, amountText: amountText, days: d.days || 0, payMethod: 'balance' };
        trackSupport('support_order', opts.type, sym + amountText, Number(d.days) || (lightPlan && lightPlan.days) || 0);
        onSupportPaid(els, d, opts);
      } catch (e) {
        showToast(en ? 'Network error, please retry.' : '网络异常，请稍后重试');
        balBtn.disabled = false;
        balBtn.textContent = oldTxt;
      }
    };
    return;
  }
  await beginOrder();
}
function onSupportPaid(els, c, opts) {
  els.pay.style.display = 'none';
  els.done.style.display = '';
  const days = c.days || (supportPayState && supportPayState.days) || 1;
  trackSupport('support_paid', opts.type, supportPayState ? supportPayState.amountText : '', opts.type === 'light' ? days : 0);
  if (supportIsEn()) {
    if (opts.type === 'egg') {
      els.doneTitle.textContent = 'Tip sent!';
      els.doneText.textContent = 'Thank you for your support! Your payment went through and the author will see it in their balance.';
    } else {
      els.doneTitle.textContent = 'Work lit up!';
      els.doneText.textContent = 'Your work will appear in "Maker Picks" on the homepage for ' + days + ' days (' + supportTimeLeft(c.lightEndsAt) + '), then go offline automatically.'
        + (c && c.payMethod === 'balance' && c.balance ? ' Paid from balance; remaining ¥' + (Number(c.balance.balanceFen || 0) / 100).toFixed(2) + '.' : '');
    }
  } else if (opts.type === 'egg') {
    els.doneTitle.textContent = '鸡腿已送到';
    els.doneText.textContent = '谢谢你的支持！¥' + (supportPayState ? supportPayState.amountText : '') + ' 已付款成功，作者会在「我的余额」里看到这笔打赏。';
  } else {
    els.doneTitle.textContent = '点亮成功';
    const paidByBal = c && c.payMethod === 'balance' && c.balance;
    const balNote = paidByBal
      ? '已从余额扣 ¥' + (supportPayState ? supportPayState.amountText : '') + '，余额剩 ¥' + (Number(c.balance.balanceFen || 0) / 100).toFixed(2) + '。'
      : '';
    els.doneText.textContent = '作品会在首页右栏「梦友推荐」展示 ' + days + ' 天（' + supportTimeLeft(c.lightEndsAt) + '），到点自动下线。' + balNote;
  }
  if (supportWork && supportWork.id) paintDetailSupport({ id: supportWork.id, title: supportWork.title, owned: supportWork.owned });
  // 2026-12-28 站长反馈：点亮成功后跳首页，首页「梦友推荐」要手动刷新才出现新点亮的作品。
  // 原因是 ADS 只在页面打开时从 BOOT.ads 取一次，SPA 切回首页用的还是旧快照；这里立刻重拉
  // /api/ads 并重绘广告位（与 10-grow.js 灯火兑换成功后 loadAds() 同一口径），回首页即可见。
  try { loadAds(); } catch (e) { /* 广告刷新失败不影响点亮成功提示 */ }
}

// ---------- 小住客解读（2026-11-27，详情弹窗评论区顶部） ----------
// 服务端现算（见 server.js /api/works/:id/insight）：读公开评论区 + 实时数据，
// 用小住客口吻聊几句。点击才生成（不自动打模型，省调用也省访客等待）；
// 同一会话里同一件作品的结果记在 insightMemo，换作品回来直接出缓存文案，不再花一次调用。
const insightMemo = new Map();   // workId -> text（本次会话）
let insightWorkId = '';          // 当前详情弹窗里的作品，给事件委托取上下文用
function insightBubbleHtml(text) {
  return `<div class="insight-bubble"><div class="insight-bubble-head"><span class="insight-avatar">${ic('sparkle')}</span><b>小住客</b><span class="insight-note">看了评论区和数据 · 随口一聊</span></div><p class="insight-text">${escapeHtml(String(text)).replace(/\n/g, '<br>')}</p></div>`;
}
// 打开详情时重置入口：有会话缓存直接出气泡，没有就亮出按钮
function paintInsight(w) {
  if (!w || !w.id) return;
  insightWorkId = w.id;
  const box = $('detailInsight');
  const ask = $('insightAsk');
  if (!box || !ask) return;   // 旧缓存 HTML 里可能没有这块骨架，缺失就整个跳过
  box.style.display = 'none';
  box.innerHTML = '';
  const memo = insightMemo.get(w.id);
  if (memo) {
    box.innerHTML = insightBubbleHtml(memo);
    box.style.display = '';
    ask.style.display = 'none';
    return;
  }
  ask.style.display = '';
  ask.disabled = false;
  ask.innerHTML = '<span class="insight-avatar">' + ic('sparkle') + '</span><span>让小住客聊聊这件作品</span>';
}
async function askInsight() {
  const wid = insightWorkId;
  const box = $('detailInsight');
  const ask = $('insightAsk');
  if (!wid || !box || !ask) return;
  if (insightMemo.has(wid)) { paintInsight({ id: wid }); return; }   // 保险：有缓存直接出
  ask.disabled = true;
  ask.innerHTML = '<span class="insight-avatar">' + ic('sparkle') + '</span><span>小住客正在翻评论区…</span>';
  try {
    const r = await fetch('/api/works/' + encodeURIComponent(wid) + '/insight', { method: 'POST' });
    const d = await r.json().catch(() => ({}));
    if (insightWorkId !== wid) return;   // 期间换了作品，这次结果作废
    if (r.ok && d && d.text) {
      insightMemo.set(wid, d.text);
      box.innerHTML = insightBubbleHtml(d.text);
      box.style.display = '';
      ask.style.display = 'none';
      return;
    }
    // 不可用 / 限流 / 没聊出来：按钮上原地说一句，几秒后恢复——不弹 toast 打断看评论的人
    ask.disabled = false;
    ask.innerHTML = '<span class="insight-avatar">' + ic('sparkle') + '</span><span>' + escapeHtml((d && d.error) || '小住客这会儿不在，稍后再试') + '</span>';
    setTimeout(() => {
      if (insightWorkId === wid && !insightMemo.has(wid)) {
        ask.disabled = false;
        ask.innerHTML = '<span class="insight-avatar">' + ic('sparkle') + '</span><span>让小住客聊聊这件作品</span>';
      }
    }, 4000);
  } catch {
    if (insightWorkId !== wid) return;
    ask.disabled = false;
    ask.innerHTML = '<span class="insight-avatar">' + ic('sparkle') + '</span><span>网络不太好，稍后再试</span>';
    setTimeout(() => {
      if (insightWorkId === wid && !insightMemo.has(wid)) {
        ask.disabled = false;
        ask.innerHTML = '<span class="insight-avatar">' + ic('sparkle') + '</span><span>让小住客聊聊这件作品</span>';
      }
    }, 4000);
  }
}
// 小住客入口委托：按钮是静态骨架、详情弹窗常驻，直接挂 document 最稳——
// 不进 setupHeader，避免初始化顺序把入口吞掉（同「找找入口委托」的教训）
document.addEventListener('click', e => {
  if (e.target && e.target.closest && e.target.closest('#insightAsk')) askInsight();
});

// 相关作品 / 作者的其他作品共用的行卡渲染器（2026-11-27 作者模块加进来时抽的）：
// 两个模块版式完全一致（缩略图 + 名字 + 一行简介的单行卡），只有标题和来源字段不同，别再复制一份。
// 点一条直接换到那件作品的详情：push 让浏览器后退回到上一件，而不是一下关掉弹窗；
// 换完把 .detail-info 滚回顶部，否则会停在上一件的评论区位置。
function renderDetailBox(box, headText, list) {
  if (!box) return;
  list = (Array.isArray(list) ? list : []).filter(x => x && x.id);
  if (!list.length) {
    box.style.display = 'none'; box.innerHTML = '';
    if (typeof wsStopObserve === 'function') wsStopObserve('ws-' + box.id);
    return;
  }
  box.style.display = 'block';
  // 缩略图走 400 档（服务端 THUMB_SIZES 只有 400/800/1200/1600，160 会直接 404 → 破图）；
  // no-referrer：作品封面可能是 B 站 / 微信图床的外链，带本站 Referer 会被防盗链拒成 403；
  // 加载失败只藏图标、保留占位方块，别让文字行跟着上下窜。
  const thumbHtml = x => {
    const u = x.thumb || x.image;
    return u
      ? `<img class="related-thumb" src="${escapeHtml(imgUrl(u, 400))}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.style.visibility='hidden'" />`
      : '<span class="related-thumb" aria-hidden="true"></span>';
  };
  box.innerHTML = `<div class="related-head">${escapeHtml(headText)}</div>
    <div class="related-list">${list.map(x => `
      <button type="button" class="related-item" data-related="${escapeHtml(x.id)}" data-id="${escapeHtml(x.id)}">
        ${thumbHtml(x)}
        <span class="related-main">
          <b class="related-name">${escapeHtml((typeof zmShowEn === 'function' && zmShowEn()) ? zmEnField(x, 'titleEn', 'titleName') || zmEnField(x, 'titleEn', 'title') : (x.titleName || x.title || ''))}</b>
          <span class="related-desc">${escapeHtml((typeof zmShowEn === 'function' && zmShowEn() && String(x.introEn || '').trim()) ? (zmEnField(x, 'summaryEn', '') || zmEnField(x, 'titleEn', '') || String(x.cardDesc || '').trim()) : (x.cardDesc || x.introText || ''))}</span>
        </span>
      </button>`).join('')}</div>`;
  // 相关作品 + 作者的其他作品都算详情页推荐位，和自然列表同口径记曝光（2026-12-10）。
  if (typeof wsObserveCards === 'function') wsObserveCards('ws-' + box.id, box, '.related-item[data-id]', 'detail');
  box.querySelectorAll('[data-related]').forEach(el => {
    // 滚动位置统一交给 openWork 处理：换作品回顶、回到看过的还原旧位置，这里别再手动清零
    el.onclick = () => openWork(el.dataset.related);
  });
}

// 作者的其他作品（2026-11-27）：数据在 /api/works/:id 的 moreByAuthor（服务端 sameAuthorWorksOf）。
// 排在相关作品前面，帮创作者导流；相关位不再兜底同作者件，两个模块不会重复出同一件。
function renderDetailAuthorWorks(w) {
  renderDetailBox($('detailAuthorWorks'), '作者的其他作品', w.moreByAuthor);
}

// 相关作品：站内导流（关键词重合 + 协同过滤混排，算法在服务端 relatedWorksOf）。
function renderDetailRelated(w) {
  renderDetailBox($('detailRelated'), '相关作品', w.related);
}

// 详情弹窗内换作品的滚动位置备忘（2026-11-17 用户反馈）：
// 弹窗里从推荐位/相关作品点开另一件时，新作品从头看；按后退回到看过的那件时，
// 还原上次离开时的滚动位置。弹窗整个关掉（回到列表页）就清空，下次新开一律从头。
const detailScrollMemo = new Map();

// 详情竖排条「进作者主页」的往返滚动备忘（2026-11-19 用户反馈）：
// 跳过去时作者页必须落在头部（别把弹窗底下列表的滚动位置带过去）；
// 浏览器后退回 /w/xxx 时，把背景列表和详情弹窗内的滚动位置都还原到跳走前的样子。
// openWork 重开弹窗是异步的（拉完数据才 showModal），所以弹窗内滚动等渲染出来再还原。
// 2026-12-23 拆包：auHomeReturn 的声明（let）挪到主包 01-core.js——01-core 的返回滚动自愈和
// 11-social 的 popstate 都在主包读它，声明留在分包里会在包没到时抛 ReferenceError；
// 这里只读写、不重复声明（跨脚本同一声明会 SyntaxError）。

// 用 seq 令牌只让最后一次请求渲染；同一件还在请求中时的重复点击用 openWorkPending 拦。
// 2026-12-17 点击修复：原来按 800ms 时间窗拦双击（openWorkLastClick/OPEN_WORK_DBLCICK_MS）——
// 但详情关掉后 0.8 秒内再点同一张卡也会被当成双击吞掉（表现＝点了没反应），
// 改成只拦「同一件正在请求中」：请求一落地（成功/失败）就放行；已开着的详情仍由 display==='flex' 守。
let openWorkSeq = 0;
let openWorkPending = null;   // { id, seq } 同一件作品的在途请求

// ---------- 定时发布提示（2026-12-08）----------
// 未到点的定时作品只有作者本人能打开详情（服务端 /api/works/:id 放行 isOwner），提示条也只给作者本人。
// 操作走编辑接口 PUT /api/works/:id 的 publishAt 字段：空串＝取消定时立即上线，非空＝改到新时刻；
// 服务端与投稿表单共用 normalizePublishAt 校验、createdAt 同步对齐，这里不新开接口、不复制一套校验。
// 改期弹窗直接复用 setupUploadForm 注入的 window.askPublishTiming（预选定时 + 回填原时刻）。
function fmtSchedTipTime(iso) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '指定时间';
  const d = new Date(t);
  const p = n => String(n).padStart(2, '0');
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日 ${p(d.getHours())}:${p(d.getMinutes())}`;   // 与投稿弹窗 fmtSchedTime 同款文案
}

let schedTipBusy = false;
async function setWorkPublishAt(w, iso) {
  if (schedTipBusy || !w || !w.id) return;
  schedTipBusy = true;
  const changeBtn = $('schedChangeBtn');
  const nowBtn = $('schedNowBtn');
  if (changeBtn) changeBtn.disabled = true;
  if (nowBtn) nowBtn.disabled = true;
  try {
    const fd = new FormData();
    fd.set('publishAt', iso);   // 只带这一个字段，编辑接口对没传的内容字段一律保持原样
    const res = await fetch('/api/works/' + encodeURIComponent(w.id), { method: 'PUT', body: fd });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { showToast(data.error || '操作失败，稍后再试', undefined, 'err'); return; }
    invalidateWorkData(w.id);   // 预取缓存里还是旧状态，重开详情前先清掉
    if (typeof patchWorkInList === 'function') patchWorkInList(data);   // 就地换掉背景列表那张卡；不在列表里时返回 0，无副作用
    showToast(iso ? `已改到 ${fmtSchedTipTime(iso)} 自动上线` : '已立即发布，作品现在对所有人可见', 4000, 'ok');
    await openWork(w.id, false, { noTrack: true });   // 不计 PV、不记最近查看，只把详情刷成最新状态
  } catch (_) {
    showToast('网络异常，稍后再试', undefined, 'err');
  } finally {
    schedTipBusy = false;
    if (changeBtn) changeBtn.disabled = false;
    if (nowBtn) nowBtn.disabled = false;
  }
}

function openSchedNowConfirm(w) {
  const m = $('schedNowModal');
  if (!m) { showToast('弹窗没加载好，刷新页面再试', undefined, 'err'); return; }
  const old = $('schedNowOldTime');
  if (old) old.textContent = fmtSchedTipTime(w.publishAt);
  $('schedNowCancel').onclick = () => hideModal(m);
  $('schedNowClose').onclick = () => hideModal(m);
  $('schedNowGo').onclick = () => { hideModal(m); setWorkPublishAt(w, ''); };
  bindMaskClose(m, () => hideModal(m));   // 内部有 dataset 防重，重复打开不会叠事件
  showModal(m);
}

// 链接体检提醒（2026-12-17）：最新巡检把作品外链判成 404/410 时，只在详情页右栏提示作者本人。
// 数据来自 /api/works/:id 的 w.linkHealth（服务端仅对作者下发），公开面不显示；
// 作者改了链接或巡检转正常（下次报告不再有这条）自动消失，不需要手动关。
function paintLinkHealthTip(w) {
  const tip = $('detailLinkHealth');
  if (!tip) return;
  const lh = (w && w.owned && w.linkHealth && Array.isArray(w.linkHealth.items)) ? w.linkHealth : null;
  const btn = $('linkHealthEdit');
  const txt = $('detailLinkHealthText');
  if (!lh || !lh.items.length) {
    tip.style.display = 'none';
    if (btn) btn.onclick = null;
    return;
  }
  const d = new Date(lh.at || '');
  const day = isNaN(d.getTime()) ? '' : `${d.getMonth() + 1}-${String(d.getDate()).padStart(2, '0')}`;
  const urls = lh.items.slice(0, 3).map(it => {
    const s = String(it.url || '').replace(/^https?:\/\//i, '');
    const short = s.length > 46 ? s.slice(0, 44) + '…' : s;
    return `<b title="${escapeHtml(it.url || '')}">${escapeHtml(short)}</b>`;
  }).join('、');
  const more = lh.items.length > 3 ? ` 等 ${lh.items.length} 条` : '';
  if (txt) {
    txt.innerHTML = `${day ? day + ' ' : ''}巡检时这个地址打不开（HTTP 404）：${urls}${more}。`
      + '换过地址的话点下面改一下；只是机房临时抽风可以忽略。';
  }
  if (btn) btn.onclick = () => {
    const eb = $('editWork');
    if (eb) eb.click();
    else showToast('刷新页面后再试', undefined, 'err');
  };
  tip.style.display = '';
}

function paintSchedTip(w) {
  const tip = $('detailSchedTip');
  if (!tip) return;
  const pending = !!(w.owned && w.scheduledPending && w.publishAt);
  tip.style.display = pending ? '' : 'none';
  const changeBtn = $('schedChangeBtn');
  const nowBtn = $('schedNowBtn');
  if (!pending) {
    if (changeBtn) changeBtn.onclick = null;
    if (nowBtn) nowBtn.onclick = null;
    return;
  }
  const when = $('detailSchedTime');
  if (when) when.textContent = fmtSchedTipTime(w.publishAt);
  if (changeBtn) changeBtn.onclick = async () => {
    const ask = window.askPublishTiming;
    if (typeof ask !== 'function') { showToast('发布时机弹窗没加载好，刷新页面再试', undefined, 'err'); return; }
    const r = await ask(w.publishAt);   // 预选「定时发布」并回填原来的日子，可改期、也可在弹窗里改回立即
    if (!r) return;                      // 取消＝什么都不做，保持原计划
    if (r.mode === 'now') await setWorkPublishAt(w, '');
    else if (r.iso && r.iso !== w.publishAt) await setWorkPublishAt(w, r.iso);
    else showToast('时间没变，还是按原计划发布');
  };
  if (nowBtn) nowBtn.onclick = () => openSchedNowConfirm(w);
}

// 整页详情的面包屑（11-28）：按钮和卡片之间单独一行「橱窗 › 分类 › 作品名」。
// 只展示位置，不抢返回按钮的活；点「橱窗」显式回首页。
// 2026-12-12：从 08-upload 挪回主包。拆包后它在 upload 分包里，而 openWork 是裸调用，
// 冷开 /w/ 直链/分享链接时分包没到就 ReferenceError，被 openWork 的 catch 吞成「作品加载失败」。
function paintDetailCrumb(w) {
  const el = $('detailCrumb');
  if (!el) return;
  if (!document.body.classList.contains('on-work')) { el.style.display = 'none'; return; }
  const cat = String((w && w.category) || '').trim();
  const title = String((detailTitleParts(w)[0]) || (w && w.title) || '').trim();
  el.innerHTML = '<button type="button" class="crumb-home">橱窗</button>' +
    (cat ? `<span class="crumb-sep">›</span><span>${escapeHtml(cat)}</span>` : '') +
    `<span class="crumb-sep">›</span><span class="crumb-cur" title="${escapeHtml(title)}">${escapeHtml(title)}</span>`;
  const home = el.querySelector('.crumb-home');
  if (home) home.onclick = goCrumbHome;
  el.style.display = '';
}
// 面包屑「橱窗」回首页：走 route 的 keepList 还原路径，把首页滚动位置带回去。
// dmDetailFrom 在详情链路里会被每一跳覆盖，所以首页 y 另存 dmHomeScroll；没有就回顶部。
function goCrumbHome() {
  let y = 0;
  let prev = null;
  try {
    prev = sessionStorage.getItem('dmDetailFrom');
    const from = JSON.parse(prev || 'null');
    if (from && from.path === '/' && typeof from.y === 'number') y = from.y;
    const home = JSON.parse(sessionStorage.getItem('dmHomeScroll') || 'null');
    if (home && typeof home.y === 'number') y = home.y;
    sessionStorage.setItem('dmDetailFrom', JSON.stringify({ path: '/', search: '', y, at: Date.now() }));
  } catch { /* 隐私模式写不进就按顶部处理 */ }
  skipNextListReload = true;
  history.pushState({}, '', zmUrl('/'));
  route();
  // route 只读一次 dmDetailFrom 算 keepScrollY，算完就恢复原值，别把详情来源改坏。
  try {
    if (prev !== null) sessionStorage.setItem('dmDetailFrom', prev);
    else sessionStorage.removeItem('dmDetailFrom');
  } catch { /* 同上 */ }
}

// 详情数据行（点赞/收藏/评论在左栏，不在这里）：2026-12-17 从 openWork 提成独立函数。
// 为什么提出：站长要求点完「打开网站」马上能看到跳出数——点击后重拉一次详情、就地重画这一行即可，
// 不用重开弹窗（重开弹窗会闪、会跳滚动位置）。tl / linkEntries 可由调用方传入（openWork 本来就算过一份），
// 不传就现算，保证行里的入口项和页面上真正渲染出来的按钮一一对应。
// 历史战绩（2026-12-29）：作品在总榜 / 近30日榜 / 近7日榜 / 日榜 / 高光榜拿过的最高荣誉，每条带达成日期。
// 服务端只下发达标档位（总榜前 10、近30日榜前 5、近7日榜前 3、日榜冠军、高光榜前 10），没达标 w.honors 为 null → 整块不渲染。
function detailHonorsHtml(w) {
  const h = w && w.honors;
  if (!h || typeof h !== 'object') return '';
  const shortDay = d => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(d || ''));
    if (!m) return '';
    const y = Number(m[1]), nowY = new Date().getFullYear();
    return (y === nowY ? '' : y + '年') + Number(m[2]) + '月' + Number(m[3]) + '日';
  };
  const chip = (cls, main, day, tip) =>
    `<span class="dh-chip ${cls}" title="${escapeHtml(tip)}"><b>${escapeHtml(main)}</b>${day ? `<i>${escapeHtml(shortDay(day))}</i>` : ''}</span>`;
  const chips = [];
  // 日榜冠军排最前：金币色最显眼；多次夺冠写 ×N，悬停看全部日期
  const cd = Array.isArray(h.championDays) ? h.championDays.filter(Boolean) : [];
  if (cd.length) {
    const all = cd.map(shortDay).join('、');
    chips.push(chip('is-champ', cd.length > 1 ? `日榜冠军 ×${cd.length}` : '日榜冠军', cd[cd.length - 1],
      `${all} 日榜结算第一（昨日之星）` + (cd.length > 1 ? `，共 ${cd.length} 天` : '')));
  }
  if (h.all) chips.push(chip('is-all', `总榜第 ${h.all.rank} 名`, h.all.day, `${shortDay(h.all.day)} 总榜（全部作品综合排名）最高第 ${h.all.rank} 名，进入前 10`));
  if (h.month) chips.push(chip('is-month', `近30日榜第 ${h.month.rank} 名`, h.month.day, `${shortDay(h.month.day)} 月榜（近30日榜）最高第 ${h.month.rank} 名，进入前 5`));
  if (h.week) chips.push(chip('is-week', `近7日榜第 ${h.week.rank} 名`, h.week.day, `${shortDay(h.week.day)} 周榜（近7日榜）最高第 ${h.week.rank} 名，进入前 3`));
  if (h.peak) chips.push(chip('is-peak', `高光榜第 ${h.peak.rank} 名`, h.peak.day, `${shortDay(h.peak.day)} 高光榜（历史最佳 7 天窗口）最高第 ${h.peak.rank} 名，进入前 10`));
  if (!chips.length) return '';
  return `<span class="dh-head" title="这件作品在站内榜单拿过的历史最好名次，按达成日期记录"><span class="dh-ico">${ic('medal')}</span>历史战绩</span><span class="dh-list">${chips.join('')}</span>`;
}
function paintDetailHonors(w) {
  const box = $('detailHonors');
  if (!box) return;
  const html = detailHonorsHtml(w);
  box.innerHTML = html;
  box.style.display = html ? '' : 'none';
}

function detailStatsHtml(w, tlArg, linkEntriesArg) {
  const num = v => Number(v) || 0;
  const statSeg = (label, value, title, icon = '', suffix = '次') => {
    const n = num(value);
    if (n <= 0) return '';
    return `<span class="detail-stat-seg" title="${escapeHtml(title)}">${icon ? `<span class="ico s-ico">${ic(icon)}</span>` : ''}${label} <b>${n.toLocaleString('zh-CN')}</b> ${suffix}</span>`;
  };
  // 2026-12-14 站长：入口跳转项要像「看过X人 / 浏览Y次」一样显示「多少人打开、打开了多少次」。
  const statSegUV = (label, uv, count, title) => {
    const u = num(uv), n = num(count);
    if (n <= 0) return '';
    return `<span class="detail-stat-seg" title="${escapeHtml(title)}">${label} <b>${u.toLocaleString('zh-CN')}</b> 人 <b>${n.toLocaleString('zh-CN')}</b> 次</span>`;
  };
  const viewUv = num(w.viewsUv);
  const viewCount = num(w.views);
  const stats = [];
  // 2026-12-16 站长：看过/浏览并成一句「X 人浏览了 Y 次」——原来两段都挂眼睛图标、并排读着像重复。
  // 只有一项时退回单项文案，缺数据不摆 0；title 保留原口径，悬停仍看得到定义。
  if (viewUv > 0 && viewCount > 0) {
    const t = '累计 ' + viewUv + ' 位不同访客打开过（同一人只算 1 个），共浏览 ' + viewCount + ' 次（含同一人反复打开）';
    stats.push(`<span class="detail-stat-seg" title="${escapeHtml(t)}"><b>${viewUv.toLocaleString('zh-CN')}</b> 人浏览了 <b>${viewCount.toLocaleString('zh-CN')}</b> 次</span>`);
  } else if (viewCount > 0) {
    stats.push(statSeg('浏览', viewCount, '累计详情页被打开次数，含同一人反复打开', 'eye'));
  } else if (viewUv > 0) {
    stats.push(statSeg('看过', viewUv, '累计打开过这件作品的不同访客数（同一人只算 1 个）', 'eye', '人'));
  }
  // 入口跳转数固定排在这里（浏览量之后、下载之前），具体几项要等下面按钮列表算完才知道，先留插入位。
  const entryAt = stats.length;
  const acts = w.actionStats || {};
  stats.push(statSeg('下载', acts.download, '点击下载 / 应用商店入口的次数，不代表安装成功'));
  // 2026-12-15 站长：详情页不再展示「扫码打开」「查看小程序码」两格——
  // 前者与「打开网站」入口跳转高度重叠（都是去访问作品），后者只是点开看/存码的意图；
  // 两类数字挤在一起只会让访客困惑，对 Web 作品尤其别扭。上报不动，作者数据页仍要用。
  stats.push(statSeg('分享带来访问', w.shareVisits, '作者分享这件作品后带来的有效访问次数'));
  // 活跃度：开源件有 pushed_at、或作者更新过，且明显晚于发布日期时才显示。
  const activity = w.lastActivity || '';
  const activeLater = activity && Date.parse(activity) - Date.parse(w.createdAt || 0) > 86400000;
  if (w.createdAt) stats.push(`<span class="detail-stat-seg">发布于 ${formatDate(w.createdAt)}</span>`);
  if (activeLater) stats.push(`<span class="detail-stat-seg detail-active" title="最近一次代码推送或作者更新，非实时">最近更新 ${formatDate(activity)}</span>`);

  // 每颗按钮的真实跳出数（2026-12-12 站长口径）：只列页面上真的渲染出来的入口，一颗按钮一个数。
  // 数字来自 /out 网关按 k 记账，只算真跳出去的（点开新窗口又立刻关掉、被拦的不进这个数）；
  // 下载类入口不在这里列——它们已经汇总进上面的「下载」，同时列会让同一批点击出现两次。
  // 链接锁死 / 灯火未解锁时按钮根本没渲染，历史数也不摆出来，免得又出现「看不到按钮却有个数」。
  const tl = tlArg || typesOf(w);
  let linkEntries = linkEntriesArg;
  if (!linkEntries) {
    const miniOnly = tl.length > 0 && tl.every(t => t === '小程序');
    linkEntries = tl.map(t => ({ t, k: t, url: (w.links && w.links[t]) || '' })).filter(e => e.url);
    if (!linkEntries.length && w.link) linkEntries.push({ t: null, k: 'link', url: w.link, miniIntro: miniOnly });
    // 2026-12-25：与编辑页口径对齐。纯 Web 作品只认「网站地址」；返佣作品也不能露出直连主页，
    // 否则会出现两个都叫「产品主页」的入口，并让用户绕开返佣。
    const webOnly = tl.length === 1 && tl[0] === 'Web';
    const siteUrl = (webOnly || affiliateWebLinkOf(w)) ? '' : String(w.site || '').trim();
    const siteKey = canonLinkKey(siteUrl);
    if (siteKey && !linkEntries.some(e => canonLinkKey(e.url) === siteKey)) linkEntries.unshift({ t: null, k: 'site', url: siteUrl, site: true });
    // 2026-12-23 站长：产品主页永远排第一。未单独填 site、只填了 Web 链接的作品，
    // 以及 site 与 Web 链接重复的作品，也要把对应入口提到下载按钮前面。
    const homeIdx = linkEntries.findIndex(e => e.site || e.t === 'Web' || (siteKey && canonLinkKey(e.url) === siteKey));
    if (homeIdx > 0) linkEntries.unshift(linkEntries.splice(homeIdx, 1)[0]);
  }
  const outKinds = w.outClicksByKind || {};
  const outUvByKind = w.outClickUvByKind || {};
  const entrySegs = [];
  if (!w.linkLocked && !w.lampLocked) {
    const seenKind = new Set();
    linkEntries.forEach(e => {
      if (actionOfType(e.t, e.site) === 'download') return;
      const k = e.k || 'link';
      if (seenKind.has(k)) return;
      seenKind.add(k);
      const n = num(outKinds[k]);
      if (n <= 0) return;
      const label = e.site ? '跳转产品主页'
        : e.t ? String(LINK_LABEL[e.t] || '访问作品').replace(/^[^A-Za-z\u4e00-\u9fa5]+/, '')
        : linkLabelOf(tl);
      // 2026-12-26 站长：补全次数——「其中 Z 人打开了产品主页 N 次」（人数仍按访客去重，次数为累计跳出，
      // 即便次数与人数相等也照常摆出，与「X 人浏览了 Y 次」同口径）；App Store / Android 等其他形态入口维持原样。按最终 label 判断，Web 作品（截图那种）也能命中。
      // 2026-12-17 站长：网站入口按钮文案「打开网站」改成「打开产品主页」（口径同 seo.js），统计行判断跟着改
      if (label === '打开产品主页' || label === '跳转产品主页') {
        const u = num(outUvByKind[k]);
        // 2026-12-17 站长：按钮叫「打开产品主页」，统计行也跟着说「打开了产品主页」；跳转产品主页入口仍说「去了产品主页」
        const tail = label === '打开产品主页' ? '打开了产品主页' : '去了产品主页';
        if (u > 0) entrySegs.push(`<span class="detail-stat-seg" title="${escapeHtml('其中 ' + u + ' 人从网站入口真实跳转出去（同一人只算 1 人） / 累计跳出 ' + n + ' 次')}">其中 <b>${u.toLocaleString('zh-CN')}</b> 人${tail} <b>${n.toLocaleString('zh-CN')}</b> 次</span>`);
      } else {
        // 2026-12-14 站长：其他入口项显示「多少人打开 / 打开了多少次」，与「看过 / 浏览」同口径。
        entrySegs.push(statSegUV(label, outUvByKind[k], n, '多少人从这颗按钮真实跳转出去（同一人只算 1 人） / 累计跳出次数'));
      }
    });
  }
  if (entrySegs.length) stats.splice(entryAt, 0, ...entrySegs);
  return stats.join('');
}

// 2026-12-17 实时跳出数：点完外链后 /out 网关立刻写 outlink-clicks.log，服务端写入回调里会让聚合缓存失效；
// 这里约 0.8s（够网关落盘 + 302）和 2.4s（兜底慢网络）各重拉一次详情，只把统计相关字段盖回 state.currentWork
// 并重画 #detailStats 这一行——不重开弹窗、不重发浏览上报（GET 详情本身不计 PV）。
// 作品已被关掉/换成别的时直接丢弃，避免旧数据写到新页面上。
let detailStatsRefreshTimers = [];
function refreshDetailStatsOnce(id) {
  fetch('/api/works/' + encodeURIComponent(id), { cache: 'no-store' })
    .then(r => (r.ok ? r.json() : null))
    .then(fresh => {
      if (!fresh || fresh.error) return;
      const cur = state.currentWork;
      if (!cur || cur.id !== id) return;
      cur.views = fresh.views;
      cur.viewsUv = fresh.viewsUv;
      cur.actionStats = fresh.actionStats;
      cur.shareVisits = fresh.shareVisits;
      cur.outClicksByKind = fresh.outClicksByKind || {};
      cur.outClickUvByKind = fresh.outClickUvByKind || {};
      const box = $('detailStats');
      if (box) box.innerHTML = detailStatsHtml(cur);
    })
    .catch(() => {});
}
function scheduleDetailStatsRefresh(id) {
  detailStatsRefreshTimers.forEach(clearTimeout);
  detailStatsRefreshTimers = [
    setTimeout(() => refreshDetailStatsOnce(id), 800),
    setTimeout(() => refreshDetailStatsOnce(id), 2400)
  ];
}

// 站长视角卡「点亮一天」按钮（2026-12-23）：只对站长看别人的作品（adminEdit && !owned）显示。
// 状态来自详情接口的 adminSpotlight（null = 未点亮；{ status, comp, endsAt, queuePos }）。
// 点击逻辑在 08-upload.js：点亮走 POST /api/works/:id/spotlight，已点亮 / 排队中再点一下撤下；
// 成功后就地更新 state.currentWork.adminSpotlight 再调本函数重画，不整页重开。
function paintDetailSpotBtn(w) {
  const btn = $('detailSpotBtn');
  if (!btn) return;
  const siteEdit = !!(w && w.adminEdit === true && !w.owned);
  btn.style.display = siteEdit ? '' : 'none';
  if (!siteEdit) return;
  const st = w.adminSpotlight || null;
  btn.dataset.busy = btn.dataset.busy === '1' ? '1' : '';
  const busy = btn.dataset.busy === '1';
  btn.classList.toggle('is-on', !!(st && st.comp));
  btn.disabled = busy || !!(st && !st.comp);
  if (!st) {
    btn.innerHTML = `<i class="ico b-ico">${ic('lamp')}</i> 点亮一天`;
    btn.title = '免费把这件作品挂到首页「梦友推荐」24 小时（站长代投，不用作者的灯火）';
  } else if (st.comp) {
    if (st.status === 'queued') {
      btn.innerHTML = `<i class="ico b-ico">${ic('clock')}</i> 排队中 · 第 ${st.queuePos || 1} 位 · 点击撤回`;
      btn.title = '五席已满，正在排队；点一下撤回（不涉及灯火）';
    } else {
      const hrs = Math.max(1, Math.ceil(((st.endsAt || 0) - Date.now()) / 3600e3));
      btn.innerHTML = `<i class="ico b-ico">${ic('lamp')}</i> 已点亮 · 剩 ${hrs} 小时 · 点击撤下`;
      btn.title = '正在首页「梦友推荐」展示 24 小时；点一下提前撤下（不涉及灯火）';
    }
  } else {
    const hrs = Math.max(1, Math.ceil(((st.endsAt || 0) - Date.now()) / 3600e3));
    btn.innerHTML = `<i class="ico b-ico">${ic('lamp')}</i> 作者投放中 · 剩 ${hrs} 小时`;
    btn.title = '这件作品正由作者自己投放「梦友推荐」，撤下请到后台「产品推荐」';
  }
}
// 站长视角「站长代投 · 选位置/城市」（2026-12-29）：与「点亮一天」同为站长专属，
// 点开弹窗自选推荐位 + 城市 / 省份 / 海外定点投放，交互绑定在 08-upload.js。
function paintDetailCompBtn(w) {
  const btn = $('detailCompBtn');
  if (!btn) return;
  btn.style.display = (w && w.adminEdit === true && !w.owned) ? '' : 'none';
}

// 站长视角「曝光 / 点开」数据条（2026-12-30）：卡内标题下方一行四格——曝光次数 / 曝光人数 / 点开次数 / 点开人数，
// 数据来自详情接口的 adminExpo（只对站长看别人的作品下发）。位置账 2026-12-10 才开始记、只留 90 天，
// 起算日由服务端随数据给出，这里原样标出，别让人把数字当成「上线以来」。
// 节点按需注入到标题与按钮之间（不动 index.html），切回自己的作品时整条隐藏。
function paintDetailExpoRow(w) {
  const bar = $('ownerBar');
  if (!bar) return;
  const siteEdit = !!(w && w.adminEdit === true && !w.owned);
  const d = w && w.adminExpo;
  if (!siteEdit || !d) {
    const old = $('ownerBarStats');
    if (old) old.style.display = 'none';
    return;
  }
  let row = $('ownerBarStats');
  if (!row) {
    row = document.createElement('div');
    row.id = 'ownerBarStats';
    row.className = 'owner-bar-stats';
    bar.insertBefore(row, bar.querySelector('.owner-bar-acts'));
  }
  const fmt = v => (Number(v) || 0).toLocaleString('zh-CN');
  const cell = (k, v) => `<span class="obs-cell"><b>${fmt(v)}</b><i>${k}</i></span>`;
  const since = String(d.since || '').slice(5).replace('-', '/');
  row.innerHTML =
    `<span class="obs-cells">${cell('曝光次数', d.impPv)}${cell('曝光人数', d.impUv)}${cell('点开次数', d.clkPv)}${cell('点开人数', d.clkUv)}</span>` +
    `<span class="obs-note">自 ${since || '—'} 起记 · 不含作者本人</span>`;
  row.title = d.wanderUv > 0
    ? `「随便逛逛」信息流累计被 ${fmt(d.wanderUv)} 人看到（更早的一本账，按人去重）`
    : '';
  row.style.display = '';
}

async function openWork(id, push = true, opts = {}) {
  if (!id) return;   // 没有 id（比如被误绑的工具卡）就别去请求 /api/works/undefined 报「作品不存在」
  ensureInteractiveSetups();
  if (push) {
    // 弹窗已经开着同一件作品：再点不重开（不然又压一条历史，关一次又弹回来）
    if (state.currentWork && state.currentWork.id === id && detailModal.style.display === 'flex') return;
    if (openWorkPending && openWorkPending.id === id && openWorkPending.seq === openWorkSeq) return;   // 同一件还在请求中（双击/连点）
  }
  // 去重拦掉的调用不能走到这里自增 seq，否则在途的那次会被误判作废、弹窗一次都开不出来
  const seq = ++openWorkSeq;
  if (push) openWorkPending = { id: id, seq: seq };
  // 进入前先记下「原来开的是哪件 + 弹窗是否开着 + 是否在详情链路上」：渲染完据此决定
  // 回顶还是还原旧位置。后退回 /w/xxx 时 route() 已先把弹窗关了，得看 history.state.dm；
  // 必须在下面 pushState 之前取，否则从列表新开也会被误判成详情链路内导航。
  const prevId = state.currentWork ? state.currentWork.id : '';
  const modalWasOpen = detailModal.style.display === 'flex';
  const cameFromDetailChain = modalWasOpen || !!(history.state && history.state.dm === 'work');
  try {
    // 预取命中直接用（取走即删），未命中才发请求；PV 由下面 trackWorkView 负责，与取数解耦
    const w = await fetchWorkDetail(id);
    if (w.error) { showToast(w.error, undefined, 'err'); return; }
    // 期间用户又点了别的作品（或按了后退触发 route 重开）：这次结果作废，不渲染不压栈不计 PV
    if (seq !== openWorkSeq) return;
    state.currentWork = w;
    // 最近查看：只要真打开了就记，不管是不是作者自己（这是给自己看的痕迹，不是 PV）。
    // opts.noTrack 是解锁后原地重渲染——同一次访问不该刷时间戳，跳过。
    // /w/xxx 直链也走这里，所以本机浏览痕迹不会漏掉直接分享进来的作品。
    // 记作品 id 而不是传进来的 key：slug 是地址不是身份，换了 slug 不该多出一条浏览痕迹
    if (!opts.noTrack) pushRecentWork(w.id);
    // 作品维度 PV：以弹窗方式打开时单独上报一次；/w/xxx 直链已由 trackPageView 计入，不重复
    // 作者自己打开自己的作品不计数（后端同样会拦一道），否则预览几次就把自己的数据刷高了
    // opts.noTrack：解锁后原地重渲染，这种「同一个人同一次访问」不该再计一次
    if (!opts.noTrack && !w.owned && (push || zmPath() !== workPath(w))) trackWorkView(w.id);
    if (push) {
      // 记下打开详情前的来源页（pushState.from + sessionStorage 各存一份）：
      // 真机内核可能在详情开着时把页面重载掉、history.state 随之丢失，
      // 关详情时靠这份备份才能回到原来的列表页，而不是兜底回首页
      // y：来源页的滚动位置。整页详情自己滚 window，退回时用这份 y 还原列表，
      // 否则会把详情里的滚动位置带到列表上（返回后列表跳回顶部/半截）。
      const from = { path: location.pathname, search: location.search, y: window.scrollY, at: Date.now() };
      // 地址栏用固定链接（设了 slug 就是 /w/<slug>），别让买了好看地址的作品在栏里还是乱码
      history.pushState({ dm: 'work', from }, '', zmUrl(workPath(w)));
      try { sessionStorage.setItem('dmDetailFrom', JSON.stringify(from)); } catch { /* 隐私模式写不进就算了 */ }
      // 另存一份首页滚动位置：详情里点面包屑「橱窗」回首页时，即使中间串了好几件作品，
      // 也能还原最初离开首页时看到的位置（dmDetailFrom 会被详情链路上每一跳覆盖）。
      if (from.path === '/') {
        try { sessionStorage.setItem('dmHomeScroll', JSON.stringify({ y: from.y, at: Date.now() })); } catch { /* 同上 */ }
      }
      // on-work 只在详情内容渲染完成后由 showDetailPage 加上，取数期间背景保持原样，
      // 不会先塌陷再跳一下；整页形态也不锁背景滚动（页面自己滚）。
    }
    setTitle(w.title);

    // 大图兜底：/t/1200/ 空壳时自动退回原图，避免偶发裂图（2026-12-22）
    setDetailImgSrc($('detailImg'), w.image);
    // 标题：名字保持原大小，「一句话简介」拆出来小一号浅灰（.detail-intro，2026-11-10 用户反馈）；
    // 开源作品在标题后面直接跟一颗可点的「源码」小徽标
    const [dtName, dtTag] = detailTitleParts(w);
    $('detailTitle').innerHTML = escapeHtml(dtName) +
      (dtTag ? ` <span class="detail-intro">${escapeHtml(dtTag)}</span>` : '') +
      (w.repo ? ` <a class="badge-repo badge-repo-inline" href="/out/${encodeURIComponent(w.id)}?k=repo" target="_blank" rel="ugc nofollow noopener" title="打开源码仓库"><span class="ico">${ic('folder')}</span> 源码</a>` : '') +
      (typeof w.stars === 'number' ? `<span class="badge-star" title="GitHub 仓库的 star 数（作者 ${w.starsAt ? String(w.starsAt).slice(0, 10) : '最近'} 同步时的数值，非实时；star 涨了由作者点「更新 star 奖励」领取）"><span class="ico">${ic('star')}</span> ${w.stars}</span>` : '');
    // 有新更新（2026-12-08）：卡片同一口径的角标，放在标题下的徽章行；
    // 数据行原有的「· 最近更新 日期」保留，两边一个说状态、一个给确切时间。
    const detailUpdAt = recentUpdateAt(w);
    $('detailCategory').innerHTML =
      typesOf(w).map(t => `<span class="badge-type">${typeIcoHtml(t)} ${escapeHtml(t)}</span>`).join('') +
      `<span class="badge-cat">${escapeHtml(w.category)}</span>` +
      osBadgeHtml(w) +
      paidBadgeHtml(w) +
      // 适用场景（2026-12-07）：结构化标签，跟分类/形态同一行；最多 3 枚，多了这行挤。
      // 2026-12-22：13 场景按分类归属、场景名即分类名，场景徽章常和上面的分类徽章同名，
      // 同一行冒出两个一模一样的「职场办公」。这里滤掉与分类同名的场景，只留真正补充信息的。
      (Array.isArray(w.sceneNames) ? w.sceneNames.filter(n => n !== w.category).map(n => `<span class="badge-cat" title="适用场景">${escapeHtml(n)}</span>`).join('') : '') +
      (w.featured ? `<span class="badge-featured"><span class="ico">${ic('sparkle')}</span> 精选</span>` : '') +
      (detailUpdAt ? `<span class="badge-updated" title="最近更新 ${escapeHtml(formatDate(detailUpdAt))}，非实时">有新更新</span>` : '') +
      // 限时任务直达口（2026-11-24）：卡片角标只写「体验送 N 盏」，详情里说全动作，
      // 点它去 /tasks?lt=<id> 自动开这件作品的注册截图弹窗，链路不用自己翻任务列表
      limitedRewardHtml(w, 'detail-lt', true);
    // 勋章默认只露一枚，其余折成「+N」（2026-11-13）：三枚金胶囊并排会把作者名挤成配角。
    // 完整名单放 title，悬停可看；不另做展开交互——这行里已经有太多可点目标了。
    const aTags = w.authorTags || [];
    const tagHtml = (t) => t === CERT_TAG
      ? ` ${certPillHtml(w.authorCert)}`
      : ` ${tagBadgeHtml(t)}`;
    $('detailAuthor').innerHTML = `${escapeHtml(aname(w))}` +
      (aTags.length ? tagHtml(aTags[0]) : '') +
      (aTags.length > 1 ? `<i class="author-tag-more" title="全部勋章：${escapeHtml(aTags.join('、'))}">+${aTags.length - 1}</i>` : '');

    // 右栏作者名片（2026-11-28）：和完整页 #seoAuthorCard 共用渲染函数，点头像/昵称走 SPA 进主页。
    // 作者统计随详情接口下发，不另发请求；headrow 那行仍留作者名做上下文。

    // 阶段横幅：预告 / 等平台上架审核的作品，先把「为什么现在点不了」讲清楚；
    // 作者自主下架的作品（仅作者本人能打开）给一条专属提示
    const wStage = stageOf(w);
    const stageBanner = $('detailStage');
    if (w.hidden) {
      stageBanner.style.display = 'block';
      stageBanner.className = 'detail-stage is-hidden';
      // 站长看别人被下架的作品：前台没有「重新上架」按钮（作者专属），别指一个点不到的地方
      stageBanner.innerHTML = (w.adminEdit === true && !w.owned)
        ? '<b>已下架 · 站长视图</b>：这件作品已从首页、列表、榜单和搜索撤下，普通访客打不开这个页面。数据都保留着，点下方「站长编辑」可以改内容；要重新上架请到后台作品管理操作。'
        : '<b>已下架 · 仅自己可见</b>：作品已从首页、列表、榜单和搜索撤下，别人打不开这个页面。浏览、点赞、灯火等数据都保留着，点下方「重新上架」即可恢复公开。';
    } else if (wStage !== 'live') {
      stageBanner.style.display = 'block';
      stageBanner.className = 'detail-stage is-' + wStage;
      if (wStage === 'wip') {
        const pct = typeof w.progress === 'number' ? w.progress : 0;
        const log = (w.progressLog || [])[0];
        stageBanner.innerHTML = `<span class="ico">${ic('construction')}</span> <b>作者还在做</b> · 完成度 ${pct}% · ${w.eta ? `预计 <b>${escapeHtml(w.eta)}</b> 上线` : '上线时间待定'}
          ${log ? `<div style="margin-top:6px;opacity:.85">最近更新：${escapeHtml(log.text)}</div>` : ''}
          <div class="ds-bar"><span style="width:${pct}%"></span></div>`;
      } else {
        stageBanner.innerHTML = '<b>正在应用商店 / 平台审核中</b>，链接现在打不开。点「上线提醒我」，通过后会收到站内通知。';
      }
    } else {
      stageBanner.style.display = 'none';
      stageBanner.className = 'detail-stage';
      stageBanner.innerHTML = '';
    }
    // 涉币提示：与阶段横幅分开一条，两者可以同时出现（「开发中 + 涉币」都成立）
    const cryptoNote = $('detailCrypto');
    if (cryptoNote) {
      cryptoNote.style.display = w.crypto ? 'block' : 'none';
      cryptoNote.innerHTML = w.crypto
        ? `<span class="ico">${ic('coin')}</span> <b>涉虚拟货币内容</b> · 仅供信息参考，不构成投资建议，也不代表本站推荐或背书。这类作品不进榜单和星梦期刊，也不能买推荐位；是否使用、是否合规请自行判断。`
        : '';
    }
    // 安全提示（2026-12-07 站长定放在外链下方；2026-12-26 降级为外链脚注）：
    // 免责口径不能丢（外链与付费交易不在本站内），但普通作品不再做成灰蓝警示卡——
    // 去掉底框和图标，缩成一行浅灰小字贴在外链卡下；付费作品才保留轻底色 + 警告图标。
    const safetyNote = $('detailSafety');
    if (safetyNote) {
      const hasOut = !!(w.link || w.site || w.repo || (w.links && Object.keys(w.links).length) || w.qrSrc);
      const isPaid = !!(w.paid || w.paidModel === 'lamp');
      safetyNote.style.display = (hasOut || isPaid) ? 'block' : 'none';
      safetyNote.classList.toggle('is-paid', isPaid);
      safetyNote.innerHTML = (hasOut || isPaid)
        ? `${isPaid ? `<span class="ico">${ic('warn')}</span> 含付费 / 解锁内容，` : ''}外链与交易在本站之外，本站仅作展示、不担保安全或可用性，请自行核对作者说明与隐私要求。`
        : '';
    }
    // 数据行只放按钮里没有的数字：点赞 / 收藏 / 评论已在左侧操作条，不重复摆。
    // 2026-12-17：数据行的拼装挪到顶层 detailStatsHtml()（openWork 里的同名代码块已删），
    // 按钮渲染完后用同一口径再画一次，点完外链重拉详情也复用它。
    // 简介支持 Markdown：接口已把源码渲染成白名单 HTML（introHtml）；
    // 老数据/缓存里没有 introHtml 时退回纯文本，按换行显示
    renderQuickLook(w);   // 「一眼看懂」在简介之前：短句速览比长介绍更适合先看
    const dp = $('detailPrompt');
    dp.classList.add('md-body');
    dp.innerHTML = w.introHtml || (w.intro ? escapeHtml(w.intro).replace(/\n/g, '<br>') : '');
    paintAiTake(w);   // AI 一句话点评：简介之后的「外部视角」，没有缓存会自己发起一次懒生成
    paintRelatedTopic(w);   // 右栏相关合集：排在 AI 点评下边，每次随机 3 件（2026-12-21）
    paintRelatedUses(w);   // 右栏相关需求：紧跟相关合集，数据随详情接口一起下发（2026-12-29）
    // 2026-12-23：右栏最下方「加鸡腿 + 点亮作品」卡片。是否显示由服务端开关决定
    // （alipay-pay.js 的 SUPPORT_PAY_ON）：关闭时接口返回 enabled:false，这里会自己隐藏，不用改前端。
    paintDetailSupport(w);
    // 更新记录：作者写下的那句话才叫更新，普通编辑不在这里留痕
    const du = $('detailUpdates');
    if (du) {
      const logs = Array.isArray(w.updateLog) ? w.updateLog : [];
      du.style.display = logs.length ? 'block' : 'none';
      du.innerHTML = logs.length
        ? `<div class="du-head">更新记录 <span>${logs.length} 次</span></div>
           <ol class="chron-list du-list">${logs.slice(0, 6).map(x => `
             <li class="chron-item"><span class="chron-dot"></span>
               <div class="chron-main"><div class="chron-date">${formatDate(x.at)}</div>
                 <div class="chron-text">${escapeHtml(x.text || '')}</div></div></li>`).join('')}</ol>`
        : '';
    }
    paintDetailLikes(w.likes);
    // 收藏数挂到「收藏」按钮上（数据行不再重复展示）：带 data-fav-count，
    // 点收藏后 paintFavCount 能就地改数字；data-fav-seg 让它跟着 0/非 0 自动显隐
    const dfn = $('detailFavNum');
    if (dfn) {
      dfn.dataset.favCount = w.id;
      dfn.dataset.favSeg = w.id;
      dfn.dataset.count = w.favs || 0;
      dfn.dataset.prefix = '';
      dfn.textContent = w.favs || 0;
      dfn.classList.toggle('is-zero', !(w.favs > 0));
    }
    // 操作栏「评论 N」上的数字：挂 data-comment-count，发/删评论时 paintCommentCount 会一起更新；
    // data-cmt-seg 让 0 条时不显示数字（零值不展示，和卡片口径一致）
    const dcn = $('detailCmtNum');
    dcn.dataset.commentCount = w.id;
    dcn.dataset.cmtSeg = w.id;
    dcn.dataset.count = w.commentCount || 0;
    dcn.textContent = w.commentCount || 0;
    dcn.classList.toggle('is-zero', !(w.commentCount > 0));

    // 访问/下载按钮：每个填了链接的形态各一个（多平台应用 iOS/Android/macOS… 分开展示）
    // 旧数据没有按形态的 links 时，退回单个按钮沿用原文案
    const tl = typesOf(w);
    // 纯小程序作品没有可点的外链，唯一入口是小程序码。老数据残留的 link 只能标「了解详情」，
    // 不能标「打开小程序」—— 点开的是网页，不是小程序
    const miniOnly = tl.length > 0 && tl.every(t => t === '小程序');
    const linkEntries = tl
      .map(t => ({ t, k: t, url: (w.links && w.links[t]) || '' }))
      .filter(e => e.url);
    if (!linkEntries.length && w.link) linkEntries.push({ t: null, k: 'link', url: w.link, miniIntro: miniOnly });
    // 产品主页按钮：填了产品主页且没有和某个平台链接重复时，放在最前面。
    // 末尾斜杠这种写法差异不算两个链接（canonLinkKey），重复时只留形态按钮（打开网站）
    // 2026-12-25：与编辑页口径对齐。纯 Web 作品只认「网站地址」；返佣作品也不能露出直连主页，
    // 否则会出现两个都叫「产品主页」的入口，并让用户绕开返佣。
    const webOnly = tl.length === 1 && tl[0] === 'Web';
    const siteUrl = (webOnly || affiliateWebLinkOf(w)) ? '' : String(w.site || '').trim();
    const siteKey = canonLinkKey(siteUrl);
    if (siteKey && !linkEntries.some(e => canonLinkKey(e.url) === siteKey)) linkEntries.unshift({ t: null, k: 'site', url: siteUrl, site: true });
    // 与统计行同一口径：Web / 产品主页优先，下载入口随后。
    const homeIdx = linkEntries.findIndex(e => e.site || e.t === 'Web' || (siteKey && canonLinkKey(e.url) === siteKey));
    if (homeIdx > 0) linkEntries.unshift(linkEntries.splice(homeIdx, 1)[0]);
    // 每个按钮带动作标记：点了算「访问」还是「下载」，按形态自动判（iOS/Android/桌面端=下载，其余=访问）
    // 埋点后不影响跳转——target=_blank + keepalive，新标签打开时上报也能发出去
    // href 走 /out 出口网关：真实地址在服务端按作品数据现查，这里不暴露直链（nofollow/黑名单/点击留痕都在网关做）
    // 外链卡片副标题（2026-12-08）：点开前先说清去哪儿，比光一颗按钮更有用。
    // 按形态给一句，取不到回落通用文案；它只是提示，真实跳转仍走 /out 网关。
    const OUT_SUB = {
      'site': '打开产品主页 / 项目主页', 'Web': '在浏览器里打开',
      'iOS': '前往 App Store 下载', 'Android': '下载 Android 版',
      'macOS': '下载 Mac 版', 'Windows': '下载 Windows 版', 'Linux': '下载 Linux 版',
      '小程序': '在手机上查看详情', '浏览器插件': '前往插件商店安装',
      '机器人': '打开机器人页面', 'API': '查看接口文档'
    };
    // rel 统一 ugc nofollow noopener（2026-12-08 站长拍板的合规口径）：作品外链是用户投稿内容，
    // 标 ugc = 明确告诉搜索引擎这是 UGC，不参与权重投票；nofollow 兜底老引擎；noopener 安全。
    // href 仍是 /out 网关——真实地址、黑名单、点击留痕都在服务端，卡片只是展示层。
    let linksHtml = linkEntries.map(e => {
      const act = actionOfType(e.t, e.site);
      const atype = e.site ? '产品主页' : (e.t || '作品链接');
      // 官方下载标注：只认官方应用商店；产品主页按钮本身就是官方入口不用重复标；小程序「了解详情」兜底也不是下载地址
      const official = !e.site && !e.miniIntro && officialStoreOk(e.url);
      const officialTag = official ? '<span class="official-flag" title="来自官方应用商店">官方</span>' : '';
      const name = e.site ? '产品主页' : e.miniIntro ? '了解详情' : e.t ? escapeHtml((LINK_LABEL[e.t] || '访问作品').replace(/^[^A-Za-z\u4e00-\u9fa5]+/, '')) : escapeHtml(linkLabelOf(tl));
      const sub = e.site ? OUT_SUB.site : (e.t ? (OUT_SUB[e.t] || '访问作品链接') : (e.miniIntro ? OUT_SUB['小程序'] : '访问作品链接'));
      return `<a class="btn-link out-link-card" target="_blank" rel="ugc nofollow noopener" href="/out/${encodeURIComponent(w.id)}?k=${encodeURIComponent(e.k || '')}${e.k === 'repo' ? '' : outLangParam(w)}" data-act="${act}" data-atype="${escapeHtml(atype)}" title="站外链接：${escapeHtml(atype)} · 在新窗口打开">
        <span class="olc-ico" aria-hidden="true">${ic(e.site ? 'globe' : (e.t && LINK_ICON[e.t]) || 'link')}</span>
        <span class="olc-main"><span class="olc-name">${name}${officialTag}</span><span class="olc-sub">${escapeHtml(sub)}</span></span>
        <span class="olc-arrow" aria-hidden="true">↗</span>
      </a>`;
    }).join('');
    // 纯小程序、既没码也没介绍页：说明现状，别让详情页空着让人不知道点哪
    if (miniOnly && !w.qrcode && !linkEntries.length && !w.lampLocked) {
      linksHtml = '<span class="link-locked"><span class="ico">' + ic('mobile') + '</span> 作者还没上传小程序码，暂时打不开</span>';
    }
    // 灯火解锁：服务端已经把链接和码都收走了，这里补一张解锁卡——
    // 光秃秃不显示按钮会让人以为作品坏了，得说清「要花几盏、解锁后有什么」。
    if (w.lampLocked) {
      const price = Number(w.lampPrice) || 0;
      const bal = state.user ? Number(state.user.points || 0) : null;
      linksHtml = `<div class="lamp-lock">
        <span class="ico lamp-lock-ico">${ic('lock')}</span>
        <div class="lamp-lock-main">
          <b>用 ${price} 盏灯火解锁</b>
          <span>解锁后显示网页链接、下载链接和小程序码，一次解锁永久有效${w.lampUnlocks ? ` · 已有 ${w.lampUnlocks} 人解锁` : ''}</span>
        </div>
        <button type="button" class="btn-primary btn-sm lamp-unlock-btn" id="lampUnlockBtn">${bal === null ? '登录后解锁' : (bal < price ? `还差 ${price - bal} 盏` : `用 ${price} 盏解锁`)}</button>
      </div>`;
    }
    // 平台上架审核中：链接已经存在但打不开，这里锁死不给点
    $('detailLinks').innerHTML = w.linkLocked
      ? '<span class="link-locked">平台上架审核中，暂时不能打开</span>'
      : linksHtml;

    $('detailStats').innerHTML = detailStatsHtml(w, tl, linkEntries);
    paintDetailHonors(w);   // 历史战绩（2026-12-29）：达标档位才出，没有就收起来
    // 每次渲染都走一遍：作者自己的作品才可能显示；换到别人的作品时自动收起（2026-12-17）
    paintLinkHealthTip(w);

    // 平台入口太多（>3 个按钮）时收起来：只露前 3 个，其余折进「更多平台」，
    // 避免一排实心按钮把详情页头部挤成按钮墙
    const dlinks = $('detailLinks');
    // 锁定卡是整块横幅：入口容器被 .detail-links 的 flex-shrink:0 定死不许收缩，长文案会把它撑出弹窗；
    // 锁定态单独放开收缩并切成块级，卡片按弹窗内容宽排、文案自动换行
    if (w.lampLocked) {
      dlinks.style.display = 'block';
      dlinks.style.flexShrink = '1';
      dlinks.style.minWidth = '0';
    }
    // 点击埋点绑在真实跳转上；命中预取就直接开目标页，未命中仍让锚点走 /out 兜底。
    dlinks.querySelectorAll('.btn-link[data-act]').forEach(a => {
      const idle = window.requestIdleCallback || (fn => setTimeout(fn, 200));
      idle(() => prefetchOutLink(a));
      a.addEventListener('pointerenter', () => prefetchOutLink(a), { passive: true });
      a.addEventListener('focus', () => prefetchOutLink(a), { passive: true });
      a.addEventListener('click', e => {
        trackAction(w.id, a.dataset.act, a.dataset.atype);
        // 2026-12-17 站长要实时：点完外链 /out 立刻记账，隔一下重拉详情把「其中 N 人去了产品主页」就地刷新
        scheduleDetailStatsRefresh(w.id);
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        const hit = outLinkHit(a);
        if (!hit) return;
        e.preventDefault();
        reportOutLinkClick(a);
        window.open(hit.url, '_blank', 'noopener');
      });
    });
    // 解锁按钮：未登录先去登录；余额不足只提示怎么攒；够就直接扣（二次确认写清「全额转给作者」）
    const lampBtn = dlinks.querySelector('#lampUnlockBtn');
    if (lampBtn) lampBtn.addEventListener('click', () => unlockWorkByLamp(w));
    const linkBtns = Array.from(dlinks.querySelectorAll('.btn-link'));
    if (linkBtns.length > 3) {
      const extra = linkBtns.slice(3);
      extra.forEach(b => { b.style.display = 'none'; });
      const more = document.createElement('button');
      more.type = 'button';
      more.className = 'btn-link btn-more-links';
      more.textContent = `更多平台（${extra.length}）▾`;
      more.onclick = () => {
        const open = more.classList.toggle('is-open');
        extra.forEach(b => { b.style.display = open ? '' : 'none'; });
        more.textContent = open ? '收起平台 ▴' : `更多平台（${extra.length}）▾`;
      };
      dlinks.appendChild(more);
    }

    // 上线提醒：预告 / 审核中的作品才有。作者看到的是「我上线了」，访客是订阅提醒
    const wBtn = $('detailWatch');
    if (wStage !== 'live') {
      wBtn.style.display = 'inline-flex';
      if (w.owned) {
        wBtn.className = 'btn-like btn-watch';
        wBtn.textContent = '我上线了（通知催更的人）';
        wBtn.onclick = async () => {
          wBtn.disabled = true;
          try {
            const r = await fetch('/api/works/' + encodeURIComponent(w.id) + '/stage', {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ stage: 'live', note: '作者确认已上线' })
            });
            const d = await r.json();
            if (!r.ok) { showToast(d.error || '还不能上线，先在「编辑」里补上作品链接', undefined, 'err'); return; }
            upcomingSig = '';
            showToast('已上线，催更的人已收到通知', undefined, 'ok');
            openWork(w.id, false);   // 重开详情，横幅和按钮切回上线态
          } catch { showToast('操作失败，请稍后重试', undefined, 'err'); }
          finally { wBtn.disabled = false; }
        };
      } else {
        wBtn.className = 'btn-like btn-watch' + (w.watched ? ' is-on' : '');
        wBtn.innerHTML = `${w.watched ? '✓ 已订阅上线提醒' : `<span class="ico">${ic('bell')}</span> 上线提醒我`}${w.watchCount > 0 ? ` · ${w.watchCount}` : ''}`;
        wBtn.onclick = async () => {
          if (!state.user) { openAuth('login'); return; }
          const on = !wBtn.classList.contains('is-on');
          wBtn.disabled = true;
          try {
            const r = await fetch('/api/works/' + encodeURIComponent(w.id) + '/watch', {
              method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on })
            });
            const d = await r.json();
            if (!r.ok) { showToast(d.error || '操作失败', undefined, 'err'); return; }
            wBtn.classList.toggle('is-on', !!d.watched);
            wBtn.innerHTML = `${d.watched ? '✓ 已订阅上线提醒' : `<span class="ico">${ic('bell')}</span> 上线提醒我`}${d.watchCount > 0 ? ` · ${d.watchCount}` : ''}`;
            w.watched = d.watched;
            w.watchCount = d.watchCount;
            upcomingSig = '';   // 酒馆右栏那块的计数下次刷新跟着变
            showToast(d.watched ? '上线当天会给你发站内消息' : '已取消上线提醒', undefined, 'ok');
          } catch { showToast('操作失败，请稍后重试', undefined, 'err'); }
          finally { wBtn.disabled = false; }
        };
      }
    } else {
      wBtn.style.display = 'none';
      wBtn.onclick = null;
    }

    // （源码入口已上移到标题标签行 badge-repo，按钮行不再重复放）

    // 兑换码按钮：作品挂了码就显示领取入口；作者/管理员显示管理入口
    renderCodeButtons(w);

    // 外宣包：把作品信息拼成各平台的投稿文案，只给作者本人看。
    // 文案是第一人称（"我做了 X"）、链接里的 ref 归作品作者，别人拿去发等于冒充作者投稿，
    // 带回来的注册还会记在复制者头上。想帮作者传播走「分享卡片」（ref=分享者，扫码给分享者 +5 盏）。
    const pkBtn = $('promoKitBtn');
    if (pkBtn) {
      pkBtn.style.display = w.owned ? '' : 'none';
      pkBtn.onclick = w.owned ? () => openPromoKit(w) : null;
    }
    // 作品档案页（2026-12-04 加，2026-12-09 改口径）：档案页本质是作者的自述展示 + 嵌入代码工具，
    // 浏览者点进去看到的数据详情页本身就有，嵌入代码也没处贴——对来逛的人纯噪音（站长 12-09 拍板）。
    // 改为与「外宣包」同口径：仅作者本人可见；页面本身不删，作者仍可从自己主页/外宣直达。
    // 新标签页打开：档案页是整页 SSR，当前详情弹窗留着别关，方便对照。
    const caseBtn = $('casePageBtn');
    if (caseBtn) {
      caseBtn.style.display = w.owned ? '' : 'none';
      caseBtn.onclick = w.owned ? () => window.open('/case/' + encodeURIComponent(w.id), '_blank', 'noopener') : null;
    }

    const qrBox = $('detailQrBox');
    const qrZoomBtn = $('qrZoom');
    const qrSaveBtn = $('qrSave');
    const qrTabs = $('qrTabs');
    // 两种码：作者上传的小程序码（扫码在微信里，只能记「意图」），
    // 以及系统自动生成的短链码（扫码先落到 /go/xxx，服务端能记到真实次数）
    const qrSrc = w.qrSrc || w.qrcode || '';
    const qrReal = !!w.qrReal;
    // 自动码：每个入口形态一张（产品主页 / iOS / Android…），扫码分别计数，作者能看到「哪个平台真被扫了」
    const qrList = (qrReal && Array.isArray(w.qrTargets) ? w.qrTargets : []).filter(t => t && t.src);
    if (qrSrc) {
      // 标签和提示文案按入口定制：直接套按钮文案会拼出「前往 打开网站」这种怪句子
      const QR_LABEL = {
        'site': '产品主页', 'Web': '网页版', 'iOS': 'App Store', 'Android': 'Android 版',
        'macOS': 'Mac 版', 'Windows': 'Windows 版', 'Linux': 'Linux 版',
        '浏览器插件': '浏览器插件', '机器人': '机器人', 'API': 'API 文档'
      };
      const shortLabel = t => QR_LABEL[t] || String((LINK_LABEL[t] || t).replace(/^[^A-Za-z\u4e00-\u9fa5]+/, ''));
      const tipOf = t => t === 'site' ? '手机扫码打开产品主页'
        : t === 'Web' ? '手机扫码在手机上打开'
        : t === 'API' ? '手机扫码查看文档'
        : `手机扫码前往 ${shortLabel(t)}`;
      // 有下载链接（App Store / 安卓 / 桌面安装包）时，默认就停在那张码上：
      // 想装 App 的人远多于想看产品主页的人，停在「产品主页」等于让他多点一次
      const DL_TYPES = ['iOS', 'Android', 'macOS', 'Windows', 'Linux'];
      const dlIdx = qrList.findIndex(t => DL_TYPES.includes(t.t));
      const defIdx = (qrList.length > 1 && dlIdx > 0) ? dlIdx : 0;
      let curSrc = qrSrc, curTip = qrReal ? '手机扫码打开' : (miniOnly ? '用微信扫一扫打开小程序' : '扫码打开作品');
      if (qrList.length > 1 && qrList[defIdx]) {
        curSrc = qrList[defIdx].src;
        curTip = tipOf(qrList[defIdx].t);
      }
      // 码图加载失败（作者删了图 / 生成异常）就整块收起，别留一个破图框在页面上
      $('detailQr').onerror = () => { qrBox.style.display = 'none'; };
      $('detailQr').src = curSrc;
      prefetchSaveBlob(curSrc);   // 提前取字节，iOS 上点「保存二维码」才能立刻弹分享面板
      $('detailQrTip').textContent = curTip;
      qrBox.style.display = 'block';
      qrBox.classList.toggle('is-auto', qrReal);
      // 二维码直接展开（2026-11-13 晚站长要求去掉折叠行）：折叠状态下访客常常找不到码，
      // 「换到手机打开」虽低频，但找不到就等于没有。手机端的系统自动码仍由
      // style.css 的 .detail-qr.is-auto 窄屏规则隐藏，不会占手机屏幕。
      qrBox.classList.add('is-open');
      const qrEntry = miniOnly ? '小程序' : '二维码';
      // 自动码的真实扫码在 /go/ 里记，这里点放大/保存不再重复计数；只有小程序原码才记意图
      const noteScan = () => { if (!qrReal) trackAction(w.id, 'scan_intent', qrEntry); };
      qrZoomBtn.onclick = () => { noteScan(); openQrZoom(curSrc, curTip); };
      qrSaveBtn.onclick = () => { noteScan(); saveQrImage(curSrc, w.id); };
      // 多个入口才需要切换：一个入口直接显示，别给用户多一步
      if (qrList.length > 1) {
        qrTabs.innerHTML = qrList.map((t, i) =>
          `<button type="button" class="qr-tab${i === defIdx ? ' is-on' : ''}" data-i="${i}">${escapeHtml(shortLabel(t.t))}</button>`
        ).join('');
        qrTabs.style.display = 'flex';
        qrTabs.onclick = e => {
          const b = e.target.closest('.qr-tab');
          if (!b) return;
          const t = qrList[Number(b.dataset.i)];
          if (!t) return;
          curSrc = t.src; curTip = tipOf(t.t);
          $('detailQr').src = curSrc;
      prefetchSaveBlob(curSrc);   // 提前取字节，iOS 上点「保存二维码」才能立刻弹分享面板
          $('detailQrTip').textContent = curTip;
          [...qrTabs.children].forEach(el => el.classList.toggle('is-on', el === b));
        };
      } else {
        qrTabs.innerHTML = '';
        qrTabs.style.display = 'none';
        qrTabs.onclick = null;
      }
    } else {
      qrBox.style.display = 'none';
      qrBox.classList.remove('is-auto');
      qrTabs.innerHTML = '';
      qrTabs.style.display = 'none';
      $('detailQr').onerror = null;
      qrZoomBtn.onclick = null;
      qrSaveBtn.onclick = null;
    }

    // 宣传图画廊：左右箭头循环切换大图，缩略图点击直达；缩略图比例跟随作品形态
    const gal = $('detailGallery');
    const isMobile = isMobileTypes(typesOf(w));
    detailModal.querySelector('.modal').classList.toggle('is-mobile', isMobile);
    gal.classList.toggle('is-mobile', isMobile);
    const imgs = w.images || [];
    // 缩略图条把封面也放进第一位：list = [封面, ...宣传图]，缩略图与 list 一一对应（offset=0）
    galState.list = (w.image ? [w.image] : []).concat(imgs);
    galState.offset = 0;
    galState.idx = 0;
    // 2026-12-04：每换一件作品都重定箭头高度，别沿用上一件的首图中心
    galState.arrowTop = null;
    $('detailMedia').style.removeProperty('--gal-arrow-top');
    const hasArrow = galState.list.length > 1;
    $('galPrev').style.display = hasArrow ? 'flex' : 'none';
    $('galNext').style.display = hasArrow ? 'flex' : 'none';
    if (imgs.length) {
      gal.innerHTML = galState.list.map((src, i) =>
        `<img src="${escapeHtml(src)}" data-src="${escapeHtml(src)}" alt="${escapeHtml(w.title)} ${i === 0 && w.image ? '封面' : '宣传图' + i}" loading="lazy" />`).join('');
      gal.style.display = 'flex';
      gal.querySelectorAll('img').forEach((im, k) => {
        im.onclick = () => setDetailImage(galState.offset + k);
      });
      setDetailImage(galState.idx); // 打开时同步一次缩略图高亮（封面在第一位）
      $('thumbStrip').style.display = 'block';
      requestAnimationFrame(updateThumbArrows);
    } else {
      gal.style.display = 'none';
      $('thumbStrip').style.display = 'none';
    }

    // 同级工具推荐位
    const tools = state.tools.length ? state.tools : [];
    if (tools.length) {
      $('detailTools').style.display = 'block';
      $('detailToolList').innerHTML = tools.slice(0, 3).map(t =>
        `<a class="tool-item" href="${escapeHtml(t.url)}" target="_blank" rel="nofollow sponsored noopener">
           <b>${escapeHtml(t.name)}</b><span>${escapeHtml(t.desc || '')}</span>
         </a>`).join('');
    } else $('detailTools').style.display = 'none';

    // 右栏作者名片：走和完整页同一份渲染，点头像/昵称进作者主页（记来源，自己的作品也能进）
    paintAuthorCard($('detailAuthorCard'), w, () => {
      const sc = document.querySelector('.detail-info');
      auHomeReturn = { path: location.pathname + location.search, id: w.id, y: window.scrollY, sc: sc ? sc.scrollTop : 0 };
      hideModal(detailModal);
      navigate('/u/' + encodeURIComponent(w.authorId || w.author));
      window.scrollTo(0, 0);
    });

    // 作者的其他作品（2026-11-27）：先渲染（排在相关作品前面），数据来自 /api/works/:id 的 moreByAuthor
    renderDetailAuthorWorks(w);
    // 站内相关作品（关键词重合 + 协同过滤混排）：放在工具推荐位前面渲染，
    // 数据来自 /api/works/:id 的 related，和 SSR 详情页共用同一份算法
    renderDetailRelated(w);

    // 已赞态以服务端为准（换设备也记得你赞过哪件）；匿名没有账号，只能看本地标记
    paintLikeBtn(w, state.user ? w.liked === true : localStorage.getItem('liked:' + w.id) === '1');
    renderDetailFav(w.id);
    // 自己的作品不显示点赞/收藏按钮（统计数字还在数据区，只是不给自己提供操作入口）
    $('detailLike').style.display = w.owned ? 'none' : '';
    $('detailFav').style.display = w.owned ? 'none' : '';

    // 2026-12-03：门口三选一轻反馈已撤（改成评论区「抢先说一句」快捷模板），这段显隐/高亮随之删除。

    // 2026-12-04 送灯火入口全站下掉（站长嫌互动入口太多；线上真实外部使用几乎为零）。
    // 按钮 DOM 和面板逻辑全部保留、只做常驻隐藏：接口和历史打赏数据照旧，回滚只需改这一行 display。
    const tipBtn = $('detailTip');
    tipBtn.style.display = 'none';
    tipBtn.classList.remove('is-off');
    tipBtn.title = w.claimed
      ? '用灯火支持作者，灯火会直接转到作者账上'
      : '为这件作品点亮一盏灯火，灯火会记在作品上（作者还没绑定账号）';
    tipBtn.innerHTML = `<i class="ico b-ico">${ic('lamp')}</i> <span class="tip-word">送灯火</span>`;
    resetTipPanel(w);
    // 作者名点击回归「进作者主页」（2026-11-13 改回）：送灯火入口收进作者主页，
    // 悬浮提示同步这个行为（自己的作品点名字进我的主页）
    const authorBtn = $('detailAuthor');
    authorBtn.title = w.owned ? '查看我的主页' : `访问 @${dname(w)} 的主页`;
    // 进作者主页（2026-11-19，由「私信作者」改）：竖排这列保持纯互动/导览，
    // 私信入口本来就在作者页上（authorDmBtn），这颗和点作者名去同一个地方；
    // 匿名/没绑账号的作者没有主页可去，按钮不出现（别让人点了落空）
    const auHomeBtn = $('detailAuHome');
    if (auHomeBtn) {
      const canAuHome = !w.owned && !!(w.authorId || w.author);
      auHomeBtn.style.display = canAuHome ? '' : 'none';
      auHomeBtn.title = w.owned ? '' : `访问 @${dname(w)} 的主页`;
      if (canAuHome) auHomeBtn.onclick = () => {
        // 记下跳走时的位置：背景页 scrollY + 弹窗内 scrollTop，后退时原样还原
        const sc = document.querySelector('.detail-info');
        auHomeReturn = { path: location.pathname + location.search, id: w.id, y: window.scrollY, sc: sc ? sc.scrollTop : 0 };
        hideModal(detailModal);
        navigate('/u/' + encodeURIComponent(w.authorId || w.author));
        window.scrollTo(0, 0);   // 作者主页从头看：跳过去就落在头部，别停在列表原来的高度
      };
    }

    // 关注作者（2026-11-18，站长要求）：弹窗里唯一的关注入口贴在 headrow 作者名后面——
    // 名字旁边才是「这个人的主页」这一层语境，翻到下面的名片卡再找按钮太远。
    // 名片卡底部那颗全宽大按钮与之同屏只隔一行，两颗会互相分散注意力，已在上面收起。
    const followEl = $('detailFollow');
    if (followEl) {
      followEl.dataset.followRef = String(w.authorId || '');
      const canFollow = !w.owned && !!w.authorId && !(state.user && state.user.id === w.authorId);
      followEl.style.display = canFollow ? 'inline-flex' : 'none';
      if (canFollow) {
        paintFollowBtn(followEl, w.authorFollowing === true, w.authorFollowers || 0);
        // 游客也出按钮：toggleFollow 对未登录会自己弹登录框（与作者页同一套行为）
        followEl.onclick = () => toggleFollow(w.authorId, followEl);
      }
    }
    // 2026-12-09：作品维度「联系作者」。按钮只在作者已绑账号且私信内测开放时出现，
    // 打开后把 workId 一并带上，聊天头部和会话列表都能看见这段对话由哪件作品开始。
    const dmEl = $('detailDm');
    if (dmEl) {
      const canDm = !w.owned && !!w.authorId && !!(state.user && state.user.dmBeta);
      dmEl.style.display = canDm ? 'inline-flex' : 'none';
      dmEl.onclick = canDm ? () => openDmWith(w.authorId, aname(w), w.id) : null;
    }

    // 自己的作品：数据区下方显示高亮管理条（编辑 / 下架 / 删除）；别人的作品：登录后可屏蔽，有账号的作者可拉黑
    // 站长账号看别人的作品：同样出这条（浅琥珀色），给「编辑这件作品 + 删除」（2026-12-15 站长要求把删除放到卡上）。
    // 下架仍留后台（可逆、要完整上下文）；删除虽有二次确认，服务端也按 isSiteOwner 再验一次并单独留审计。
    const canManage = !!w.owned;
    const siteEdit = w.adminEdit === true && !canManage;
    const ownerBar = $('ownerBar');
    ownerBar.style.display = (canManage || siteEdit) ? 'flex' : 'none';
    ownerBar.classList.toggle('is-admin', siteEdit);
    const barText = $('ownerBarText');
    if (barText) barText.textContent = siteEdit ? '站长视角' : '这是你的作品';
    // 站长视角补一行说明：说清「是在改别人的作品、改动立刻生效」。
    // 2026-12-15 站长要把删除放到这张卡上，文案同步改成「下架走后台、删除点右边」，
    // 别再写「删除请回后台」自相矛盾。只在 siteEdit 显示，改 JS 不动 index.html。
    const barSub = $('ownerBarSub');
    if (barSub) {
      barSub.textContent = '改动保存即生效，下架请回后台，删除不可恢复、请谨慎';
      barSub.style.display = siteEdit ? '' : 'none';
    }
    // 自己的开源作品才给「更新 star」：详情页本来就有 star 徽章，入口放管理条里最顺手
    const dStarBtn = $('detailStarSync');
    if (dStarBtn) dStarBtn.style.display = (canManage && w.openSource === true) ? '' : 'none';
    // 「推荐」入口只给作者本人：站长视角条不放（投放是作者自己的灯火，站内角色不代操作）。
    // 涉币作品连作者本人也不给：服务端 createRedeemCore 同样会拒，这里先把入口收掉，别让人点进去才发现。
    const promoEntry = $('ownerPromoBtn');
    if (promoEntry) promoEntry.style.display = (canManage && !w.crypto) ? '' : 'none';
    const hideBtn = $('toggleHide');
    hideBtn.innerHTML = `<i class="ico b-ico">${ic('eye')}</i> ${w.hidden ? '重新上架' : '下架'}`;
    // 站长模式把这些作者专属动作收起来；切回自己的作品时要还原（openWork 会被反复调用）
    $('editWork').innerHTML = `<i class="ico b-ico">${ic('edit')}</i> ${siteEdit ? '编辑这件作品' : '编辑作品'}`;
    hideBtn.style.display = siteEdit ? 'none' : '';
    // 删除按钮 2026-12-15 起站长视角也露出来（原来只给作者）：服务端 DELETE 同步放行 isSiteOwner，
    // 走同一颗按钮、同一套 confirm 二次确认和审计，下架依旧只留后台。
    $('delWork').style.display = '';
    // 站长视角「点亮一天」（2026-12-23）：按详情接口的 adminSpotlight 画按钮状态，点击绑定在 08-upload
    paintDetailSpotBtn(w);
    // 站长视角「站长代投 · 选位置/城市」（2026-12-29）：同上只对站长看别人的作品显示
    paintDetailCompBtn(w);
    // 站长视角「曝光 / 点开」数据条（2026-12-30）：同上只对站长看别人的作品显示
    paintDetailExpoRow(w);
    // 站长视角「复制认领链接」（2026-12-24）：只给未归属 + 认领开放的作品，已认领/关闭认领不显示
    const claimLinkBtn = $('detailClaimLinkBtn');
    if (claimLinkBtn) claimLinkBtn.style.display = (siteEdit && !w.claimed && w.claimable) ? '' : 'none';
    // 站长编辑入口回到顶部管理条里（站长视角条的右侧）：浅琥珀「站长编辑」，和作者自己的「编辑作品」同一颗按钮、同一套编辑器
    $('editWork').style.display = '';
    const ownerSep = ownerBar.querySelector('.owner-bar-sep');
    if (ownerSep) ownerSep.style.display = siteEdit ? 'none' : '';
    paintSchedTip(w);   // 定时发布提示：右栏顶部，仅作者本人 + 未到点的定时作品
    // 复制链接（2026-12-10 加，2026-12-13 站长把收费卡挪去「我的主页」后只剩这一颗）
    paintWorkSlug(w);
    $('blockWork').style.display = (!canManage && !siteEdit && state.user) ? 'inline-block' : 'none';
    // 竖排胶囊列的「屏蔽」（2026-11-19）：亮出条件和底部那颗完全一致（别人的作品 + 已登录），
    // 旧缓存 HTML 里可能没有这颗按钮，缺失就跳过，别让 TypeError 把 openWork 后面的渲染带崩
    const detailBlockBtn = $('detailBlock');
    if (detailBlockBtn) detailBlockBtn.style.display = (!canManage && !siteEdit && state.user) ? '' : 'none';
    // 竖排胶囊列的「投诉」（2026-11-19 站长提）：和底部「投诉」同口径——登录与否都给（匿名也能投诉，
    // 接口按 IP 限频），但管理员/站长和作者本人不用投诉自己的作品
    const detailReportBtn = $('detailReport');
    if (detailReportBtn) detailReportBtn.style.display = (!canManage && !siteEdit && !w.owned) ? '' : 'none';
    const blockedAuthor = state.user && (state.blockedUsers || []).includes(w.author);
    $('blockAuthor').style.display = (!canManage && !siteEdit && state.user && w.claimed && w.author && w.author !== '匿名')
      ? 'inline-block' : 'none';
    $('blockAuthor').innerHTML = `<span class="ico b-ico">${ic('block')}</span> ${blockedAuthor ? '已拉黑作者 · 恢复' : '拉黑作者'}`;

    // 推荐位：自己的作品不给自己展示（换了作品重开详情要重算一次）
    renderAdSlot(document.querySelector('.ad-slot-detail'), 'detail');

    // 认领入口：只有管理员开放了认领的作品才显示（自己的作品不显示）
    const entry = $('claimEntry');
    const mine = myClaimOf(w.id);
    if (canManage || w.owned || (!w.claimable && !w.claimAuthMine)) {
      entry.style.display = 'none';
    } else if (w.claimAuthMine) {
      // 站长预先授权过的作者：一键认领，不用交证据
      entry.style.display = 'inline-block';
      entry.className = 'claim-entry is-auth';
      entry.disabled = false;
      entry.innerHTML = `<span class="ico">${ic('claim')}</span> 站长已授权你认领这件作品 · 一键认领 →`;
    } else if (mine && mine.status === 'pending') {
      entry.style.display = 'inline-block';
      entry.className = 'claim-entry is-pending';
      entry.textContent = '认领申请审核中';
      entry.disabled = true;
    } else {
      entry.style.display = 'inline-block';
      entry.className = 'claim-entry';
      entry.disabled = false;
      entry.innerHTML = state.user ? `<span class="ico">${ic('claim')}</span> 这是我做的，认领作品 →` : `<span class="ico">${ic('claim')}</span> 这是你的作品？登录后认领 →`;
    }

    paintInsight(w);   // 小住客解读：重置评论区顶部的入口（有会话缓存直接出气泡）
    loadComments(w.id);

    showDetailPage();
    paintDetailCrumb(w);   // 面包屑用本件作品的分类和标题，跟返回按钮、卡片分开
    // 阅读增强（2026-12-09）：左栏注入字号/目录/沉浸工具条。正文此时已填充完整，
    // 目录能扫到真实小标题；异步的 AI 点评/评论不参与目录，不影响。
    rdEnhance('#detailRail', '#detailModal .detail-info', 'work');
    // 滚动位置：详情内换作品 → 记下上一件滚到哪、回到看过的作品就还原；其余一律从头。
    // 整页形态滚的是 window（弹窗形态滚 .detail-info），两种都记在同一个备忘里。
    // prevId === id（登录态刷新/解锁后原地重开）不动滚动，别把用户正在看的位置掐回顶上。
    const scroller = document.querySelector('.detail-info');
    const inPage = document.body.classList.contains('on-work');
    const getScroll = () => inPage ? window.scrollY : (scroller ? scroller.scrollTop : 0);
    const setScroll = y => { if (inPage) window.scrollTo(0, y); else if (scroller) scroller.scrollTop = y; };
    if (scroller || inPage) {
      if (cameFromDetailChain && prevId && prevId !== id) {
        detailScrollMemo.set(prevId, getScroll());
        const saved = detailScrollMemo.get(id);
        setScroll(typeof saved === 'number' ? saved : 0);
      } else if (!cameFromDetailChain) {
        setScroll(0);   // 从列表/直链新开（哪怕正好是上一件）：一律从头看
      }
      // 原地刷新（cameFromDetailChain 且 prevId === id：登录态刷新/解锁后重开），不动滚动
    }
  } catch { showToast('作品加载失败', undefined, 'err', { label: '重试', onClick: () => openWork(id, push) }); } finally {
    if (openWorkPending && openWorkPending.seq === seq) openWorkPending = null;   // 在途标记落地即清（成功/失败都清，下次点击立即生效）
  }
}

// ---------- 评论与提问 ----------
const COMMENT_EMPTY = '<div class="comment-empty">还没有人说话，来问第一个问题吧～</div>';

function commentBadges(c) {
  const out = [];
  if (c.isAuthor) out.push('<span class="cmt-badge author">作者</span>');
  if (c.kind === 'question') {
    // Bug / 建议本质也是提问（走提问的排序与回复闭环），只是标签不同
    const qLabel = c.qtype === 'bug' ? 'Bug' : c.qtype === 'sug' ? '建议' : '提问';
    out.push(`<span class="cmt-badge q${c.qtype ? ' ' + c.qtype : ''}">${c.answered ? '已回复' : qLabel}</span>`);
  }
  if (c.anon) out.push('<span class="cmt-badge anon">匿名</span>');
  // 仅作者可见（私密反馈）：能出现在列表里的人本来就都是被允许看的
  if (c.priv) out.push('<span class="cmt-badge priv">仅作者可见</span>');
  return out.join('');
}

// 2026-11-30：评论昵称跟酒馆 @作者用同一套跳转口径——服务端查到站内有这个账号才给链接，
// 匿名或同名但没账号的仍是纯文字，不给点进去 404 的假入口。brAuthorHtml 在函数声明提升后可用。
// 2026-12-21 站长：私密评论（仅作者可见）别人也要在列表里看到占位，别只剩一个评论数。
// 服务端对无权查看的人只下发 masked 外壳（无昵称/头像/正文/时间），这里只画锁 + 徽标 + 提示。
function commentMaskedHtml(c, isReply) {
  return `
    <div class="${isReply ? 'comment-reply-item' : 'comment-item'} is-masked" data-id="${escapeHtml(c.id)}">
      <span class="comment-avatar${isReply ? ' sm' : ''} comment-avatar-mask" aria-hidden="true">${ic('lock')}</span>
      <div class="comment-body">
        <div class="comment-meta">
          <b>私密评论</b><span class="cmt-badge priv">仅作者可见</span>
        </div>
        <div class="comment-text comment-mask-text">这条评论仅作品作者和发言者本人可见</div>
      </div>
    </div>`;
}

function commentItemHtml(c, replies) {
  if (c.masked) {
    return `
    <div class="comment-item is-masked" data-id="${escapeHtml(c.id)}">
      <span class="comment-avatar comment-avatar-mask" aria-hidden="true">${ic('lock')}</span>
      <div class="comment-body">
        <div class="comment-meta"><b>私密评论</b><span class="cmt-badge priv">仅作者可见</span></div>
        <div class="comment-text comment-mask-text">这条评论仅作品作者和发言者本人可见</div>
        ${(replies || []).length ? `<div class="comment-replies">${replies.map(r => commentReplyHtml(r, c.id)).join('')}</div>` : ''}
      </div>
    </div>`;
  }
  return `
    <div class="comment-item${c.kind === 'question' ? ' is-question' : ''}" data-id="${escapeHtml(c.id)}">
      ${avaHtml(cname(c), c.anon ? '' : c.avatar, 'comment-avatar' + (c.anon ? ' anon' : ''), !!c.anon, c.username)}
      <div class="comment-body">
        <div class="comment-meta">
          <b>${brAuthorHtml(c.authorRef, cname(c))}</b>${commentBadges(c)}
          <span>${formatDate(c.createdAt)}</span>
          <span class="comment-acts">
            <button type="button" class="comment-reply" data-reply="${escapeHtml(c.id)}" data-rid="${escapeHtml(c.id)}">回复</button>
            ${c.owned ? '<button type="button" class="comment-del">删除</button>' : ''}
          </span>
        </div>
        <div class="comment-text">${escapeHtml(c.text)}</div>
        ${(replies || []).length ? `<div class="comment-replies">${replies.map(r => commentReplyHtml(r, c.id)).join('')}</div>` : ''}
      </div>
    </div>`;
}

function commentReplyHtml(r, rootId) {
  if (r.masked) return commentMaskedHtml(r, true);
  return `
    <div class="comment-reply-item" data-id="${escapeHtml(r.id)}">
      ${avaHtml(cname(r), r.anon ? '' : r.avatar, 'comment-avatar sm' + (r.anon ? ' anon' : ''), !!r.anon, r.username)}
      <div class="comment-body">
        <div class="comment-meta">
          <b>${brAuthorHtml(r.authorRef, cname(r))}</b>${commentBadges(r)}
          ${r.replyToName ? `<span class="reply-to">回复 @${escapeHtml(r.replyToName)}</span>` : ''}
          <span>${formatDate(r.createdAt)}</span>
          <span class="comment-acts">
            <button type="button" class="comment-reply" data-reply="${escapeHtml(rootId)}" data-rid="${escapeHtml(r.id)}">回复</button>
            ${r.owned ? '<button type="button" class="comment-del">删除</button>' : ''}
          </span>
        </div>
        <div class="comment-text">${escapeHtml(r.text)}</div>
      </div>
    </div>`;
}

function renderCommentList(listEl, countEl, list) {
  countEl.textContent = list.length ? `(${list.length})` : '';
  if (!list.length) { listEl.innerHTML = COMMENT_EMPTY; return; }
  const tops = list.filter(c => !c.parentId);
  const byParent = new Map();
  list.filter(c => c.parentId).forEach(c => {
    if (!byParent.has(c.parentId)) byParent.set(c.parentId, []);
    byParent.get(c.parentId).push(c);
  });
  listEl.innerHTML = tops.map(c => commentItemHtml(c, byParent.get(c.id) || [])).join('');
}

// 切换「评论 / 提问 / Bug / 建议」；2026-12-03 起和「抢先说一句」并成同一组胶囊
const COMMENT_PLACEHOLDER = {
  comment: '说点什么，或提出你的问题…',
  question: '把问题写清楚，作者更容易回答…',
  bug: '遇到什么问题？写清操作步骤、预期和实际结果，作者改得更快…',
  sug: '说说你的想法：哪里可以更好、你期望的样子…'
};

// 快捷句高亮只留一枚；切纯类型 / 进回复 / 换作品都要清，否则会残留上次选的句干
function clearQuickActive() {
  document.querySelectorAll('#commentKind .cmt-quick-btn').forEach(b => b.classList.remove('active'));
}

function syncCommentKindUI() {
  document.querySelectorAll('#commentKind .ck-btn').forEach(b =>
    b.classList.toggle('active', b.dataset.kind === state.commentKind));
  // 「仅作者可见」（2026-12-03）：站长要求任何时候都展示。
  // 匿名勾选在 change 事件里提示登录后生效；回复态禁用，跟原楼层的可见范围走。
  const privWrap = $('commentPrivWrap');
  const privCb = $('commentPriv');
  if (privWrap && privCb) {
    const inReply = !!state.replyTo;
    privCb.disabled = inReply;
    privWrap.classList.toggle('is-disabled', inReply);
    privWrap.title = inReply ? '回复的可见范围跟随原楼层' : '只有作品作者和你自己能看到这条';
    if (inReply) privCb.checked = false;
  }
  const input = $('commentInput');
  if (!input) return;
  if (state.replyTo) return; // 回复模式下 placeholder 由 startReply 控制
  input.placeholder = COMMENT_PLACEHOLDER[state.commentKind] || COMMENT_PLACEHOLDER.comment;
}

// 进入 / 退出「回复某条评论」
function startReply(rootId, targetId) {
  const listEl = $('commentList');
  const el = listEl.querySelector(`[data-id="${CSS.escape(String(targetId))}"] b`);
  const name = el ? el.textContent.replace(/^@/, '') : '这条评论';
  state.replyTo = { rootId, targetId };
  state.commentKind = 'comment'; // 回复只能是评论
  clearQuickActive();
  syncCommentKindUI();
  $('commentReplyTip').style.display = 'flex';
  $('commentReplyName').textContent = '@' + name;
  const input = $('commentInput');
  input.placeholder = `回复 @${name}…`;
  input.focus();
}

function cancelReply() {
  state.replyTo = null;
  const tip = $('commentReplyTip');
  if (tip) tip.style.display = 'none';
  clearQuickActive();
  syncCommentKindUI();
}

// 「评论 / 提问 / 快捷句」切换：事件委托绑在 document 上，独立于 setupDetailActions——
// 即使详情弹窗其他按钮的绑定因 HTML/JS 版本错位抛错，这里也不受牵连（曾因此点提问没反应）
function setupCommentKindTabs() {
  try {
    document.addEventListener('click', e => {
      if (!e.target.closest) return;
      // 2026-12-03：快捷句合并进来后，点一下同时选类型 + 填句干；只填不发表。
      const quick = e.target.closest('#commentKind .cmt-quick-btn');
      if (quick) {
        if (state.replyTo) cancelReply();
        state.commentKind = quick.dataset.kind || 'comment';
        clearQuickActive();
        quick.classList.add('active');
        syncCommentKindUI();
        const qin = $('commentInput');
        if (!qin) return;
        const seed = quick.dataset.ph || '';
        if (seed) {
          const cur = (qin.value || '').trim();
          qin.value = cur ? (cur + '\n' + seed) : seed;
        }
        qin.focus();
        try { qin.setSelectionRange(qin.value.length, qin.value.length); } catch {}
        return;
      }
      const btn = e.target.closest('#commentKind .ck-btn');
      if (!btn) return;
      if (state.replyTo) cancelReply();
      clearQuickActive();
      state.commentKind = btn.dataset.kind;
      syncCommentKindUI();
      const inp = $('commentInput');
      if (inp) inp.focus();
    });
    // 游客态「仅作者可见」现在也常驻；勾选必须给明确反馈，不能静默无效
    document.addEventListener('change', e => {
      const cb = e.target;
      if (!cb || cb.id !== 'commentPriv' || !cb.checked || state.user) return;
      showToast('登录后才能设置「仅作者可见」', undefined, 'err');
      cb.checked = false;
    });
  } catch (err) { console.warn('评论类型切换绑定失败', err); }
}

// 评论/回应表情面板（2026-11-19 扩充）：学 QQ 文档那套「分类 tab + 网格」布局，
// 但仍是纯 Unicode emoji 字符——选中后以纯文本插进输入框光标处，
// 评论的后端和渲染（escapeHtml）零改动，网页/小程序看到的是同一批系统 emoji。
// 不做图片表情/上传。
const EMOJI_GROUPS = [
  { name: '常用', list: ['😄','😆','😊','😂','🤔','😅','😍','😭','🙄','😴','👍','👏','🙏','💪','🤝','✌️','🎉','🔥','❤️','💔','✅','❓','🍉','🚀'] },
  { name: '笑脸', list: ['😀','😃','😄','😁','😆','😅','🤣','😂','🙂','🙃','😉','😊','😇','🥰','😍','🤩','😘','😗','😚','😋','😛','😜','🤪','😝','🤗','🤭','🤫','🤔','😐','😏','😒','🙄','😬','😌','😔','😪','😴','😷','🥵','🥶','🤯','🥳','😎','🤓','🥺','😢','😭','😤','😡','🤬','😱','🥱','🥴','🤠'] },
  { name: '手势', list: ['👍','👎','👌','🤌','✌️','🤞','🤟','🤘','🤙','👈','👉','👆','👇','☝️','✋','🤚','🖖','👋','🤝','🙏','💪','👐','👏','🙌','🤲','✍️'] },
  { name: '爱心', list: ['❤️','🧡','💛','💚','💙','💜','🖤','🤍','🤎','💔','❣️','💕','💞','💓','💗','💖','💘','💝','💟','✨','🌟','💫','💥','💯'] },
  { name: '吃喝', list: ['🍉','🍇','🍓','🍒','🍑','🥭','🍍','🥝','🍅','🥑','🌽','🌶️','🍗','🍔','🍟','🍕','🌮','🍰','🎂','🍩','🍪','🍫','🍬','🍭','☕','🍵','🧋','🍺'] },
  { name: '动物', list: ['🐱','🐶','🐭','🐹','🐰','🦊','🐻','🐼','🐨','🐯','🦁','🐮','🐷','🐸','🐵','🐔','🐧','🐦','🦆','🦉','🦋','🐢','🐟','🐙'] },
  { name: '杂项', list: ['🎉','🎊','🎁','🎈','⚽','🏀','🎮','🎲','🚀','✈️','🚗','🏠','🌈','☀️','🌙','⭐','❄️','⚡','💡','📚','✏️','💰','🎯','🏆'] },
];
const COMMENT_EMOJIS = EMOJI_GROUPS[0].list; // 旧引用兜底，别处别再用

// 面板骨架：tab 行 + 网格。评论框的固定面板和 body 浮层共用，全站长得一样。
function renderEmojiGrid(pop, gi) {
  const grid = pop.querySelector('.emoji-grid');
  if (!grid) return;
  grid.innerHTML = EMOJI_GROUPS[gi].list.map(e =>
    `<button type="button" data-emoji="${e}" title="${e}">${e}</button>`).join('');
  grid.scrollTop = 0;
}

function buildEmojiPanel(pop) {
  pop.innerHTML = `<div class="emoji-tabs">${EMOJI_GROUPS.map((g, i) =>
    `<button type="button" data-gi="${i}"${i === 0 ? ' class="on"' : ''}>${g.name}</button>`).join('')}</div>`
    + `<div class="emoji-grid"></div>`;
  renderEmojiGrid(pop, 0);
  pop.addEventListener('click', e => {
    const t = e.target.closest && e.target.closest('.emoji-tabs button');
    if (!t) return;
    e.stopPropagation();
    const gi = +t.dataset.gi;
    pop.querySelectorAll('.emoji-tabs button').forEach(b => b.classList.toggle('on', b === t));
    renderEmojiGrid(pop, gi);
  });
}

// 纯文本表情插进单行输入框的光标处（评论框和闲聊回应框共用）：不动后端、不动渲染，就是个字符
function insertAtCaret(input, text, maxLen) {
  if (!input) return;
  const s = input.selectionStart ?? input.value.length;
  const end = input.selectionEnd ?? s;
  input.value = input.value.slice(0, s) + text + input.value.slice(end);
  if (maxLen && input.value.length > maxLen) input.value = input.value.slice(0, maxLen); // 跟 maxlength 对齐
  const caret = Math.min(s + text.length, input.value.length);
  input.focus();
  try { input.setSelectionRange(caret, caret); } catch { /* 老环境不支持就算了 */ }
}

// 表情浮层（2026-11-14）：闲聊弹窗的 body 是可滚动容器，内嵌的 absolute 面板会被裁掉或撑出滚动条，
// 所以这里挂到 body 上做 fixed 浮层——按按钮位置往上弹，上面放不下就朝下。全站只留一个。
let emojiFloatEl = null;

function closeEmojiFloat() {
  if (!emojiFloatEl) return;
  emojiFloatEl.remove();
  emojiFloatEl = null;
}

function openEmojiFloat(anchor, onPick) {
  closeEmojiFloat();
  const pop = document.createElement('div');
  pop.className = 'emoji-pop emoji-float';
  buildEmojiPanel(pop);
  document.body.appendChild(pop);
  emojiFloatEl = pop;
  pop._anchor = anchor;
  // 一行 8 个、约 290px 宽：默认面板右边缘对齐按钮（跟 PC 习惯一致），
  // 手机上右对齐会顶出屏幕，就改成以按钮为中心再按视口夹一下
  const a = anchor.getBoundingClientRect();
  const w = pop.offsetWidth, h = pop.offsetHeight;
  const maxLeft = Math.max(8, innerWidth - w - 8);
  let left = a.right - w;
  if (left < 8) left = a.left + a.width / 2 - w / 2;
  pop.style.left = Math.min(Math.max(8, left), maxLeft) + 'px';
  let top = a.top - h - 6;
  if (top < 8) top = Math.min(a.bottom + 6, Math.max(8, innerHeight - h - 8));
  pop.style.top = top + 'px';
  pop.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('button[data-emoji]');
    if (!b) return;
    e.stopPropagation();
    onPick(b.dataset.emoji);
    closeEmojiFloat();
  });
}

// 点浮层外面、页面/容器滚动、窗口缩放都收起：fixed 浮层不跟着滚，留着会飘到别的地方。
// 例外：在面板自己的网格里滚动（挑表情翻页）不能把面板收了。
function setupEmojiFloatDismiss() {
  document.addEventListener('click', e => {
    if (!emojiFloatEl) return;
    if (emojiFloatEl.contains(e.target)) return;
    if (emojiFloatEl._anchor && emojiFloatEl._anchor.contains(e.target)) return;
    closeEmojiFloat();
  });
  window.addEventListener('scroll', e => {
    if (!emojiFloatEl) return;
    if (emojiFloatEl.contains(e.target)) return;
    closeEmojiFloat();
  }, true);
  window.addEventListener('resize', () => { if (emojiFloatEl) closeEmojiFloat(); });
}

function setupCommentEmoji() {
  const btn = $('commentEmojiBtn');
  const pop = $('emojiPop');
  if (!btn || !pop) return;
  buildEmojiPanel(pop);
  btn.addEventListener('click', e => {
    e.stopPropagation(); // 别触发下面的「点别处收起」
    pop.style.display = pop.style.display === 'none' ? '' : 'none';
  });
  pop.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('button[data-emoji]');
    if (!b) return;
    insertAtCaret($('commentInput'), b.dataset.emoji, 500);
    pop.style.display = 'none';
  });
  // 点面板外面收起
  document.addEventListener('click', e => {
    if (pop.style.display === 'none') return;
    if (!pop.contains(e.target) && !btn.contains(e.target)) pop.style.display = 'none';
  });
}

async function loadComments(workId) {
  const listEl = $('commentList');
  const countEl = $('commentCount');
  const input = $('commentInput');
  const nick = $('commentNickname');
  input.value = '';
  cancelReply();
  state.commentKind = 'comment'; // 每次打开作品都回到「评论」：上一个作品里选的「提问」不带入（曾因此评论模式下提问tab高亮）
  if (state.user) {
    nick.style.display = 'none';
    $('commentHint').textContent = `以 @${state.user.nickname || state.user.username} 的身份发言`;
  } else {
    nick.style.display = '';
    nick.value = localStorage.getItem('cmtNick') || '';
    // 匿名也能发言，但作者回复你时收不到提醒 —— 先说清楚，别让人以为石沉大海
    $('commentHint').textContent = '无需登录，填个昵称就能发言；登录后作者回复你会收到提醒';
  }
  syncCommentKindUI();
  try {
    const list = await fetch(`/api/works/${workId}/comments`).then(r => r.json());
    renderCommentList(listEl, countEl, Array.isArray(list) ? list : []);
  } catch {
    listEl.innerHTML = '<div class="comment-empty">评论加载失败，<button type="button" data-cmt-retry="1" style="border:0;background:none;padding:0;color:var(--primary);font:inherit;cursor:pointer;text-decoration:underline">点此重试</button></div>';
    countEl.textContent = '';
    const rb = listEl.querySelector('[data-cmt-retry]');
    if (rb) rb.onclick = () => loadComments(workId);
  }
}

// ---------- 作品的固定链接 /w/<slug>（2026-12-10）----------
// 两件事：左栏「复制链接」人人可用（复制干净地址，不带 ?ref= 分享码）；
// 右栏那张卡只给作者本人 / 站长（花灯火买、改）。地址一律走 workPath()，
// 别在这里自己拼 '/w/' + id —— 那样作者花钱买的好看链接永远发不出去。
let workSlugTimer = null;
let workSlugSeq = 0;
let workSlugSuggestSeq = 0;   // 候选词请求也防串：换作品/反复开关弹窗时，旧响应不能盖新列表

function setWorkSlugMsg(text, kind) {
  const el = $('workSlugMsg');
  if (!el) return;
  el.textContent = text || '';
  el.className = 'nick-msg' + (kind ? ' ' + kind : '');
}

// 复制地址：优先剪贴板；老内核 / 非 https 下没有权限，就把地址摆出来让人手抄，别静默失败
async function copyWorkAbsUrl(w, okMsg) {
  const url = location.origin + workPath(w);
  try {
    if (!(navigator.clipboard && navigator.clipboard.writeText)) throw new Error('no clipboard');
    await navigator.clipboard.writeText(url);
    showToast(okMsg || '链接已复制，可以发出去了', undefined, 'ok');
    trackAction('share');
    return true;
  } catch {
    showToast(url, 6000);
    return false;
  }
}

// 左栏复制按钮：openWork 每次渲染都调一次，复制的是 currentWork 的干净地址
// 2026-12-13 站长：右栏那张「买固定链接」的卡从详情页下掉，入口搬到「我的主页」作品卡操作行；
// 详情页只留左栏「复制链接」，别人的作品页不出现任何收费/管理入口。
function paintWorkSlug(w) {
  const fixBtn = $('copyFixLink');
  if (fixBtn) fixBtn.onclick = () => copyWorkAbsUrl(w);
  // 2026-12-17 作品对比入口：href 跟着当前作品走，点进去就是 /compare?ids=<当前作品 id>，
  // 在对比页再搜一件即可并排看；data-nav 由全局点击拦截接管（SPA 跳转，不整页刷新）
  const cmpBtn = $('detailCompare');
  if (cmpBtn) cmpBtn.setAttribute('href', '/compare?ids=' + encodeURIComponent(w.id));
}

function openWorkSlugModal(w) {
  const box = $('workSlugModal');
  if (!box) return;
  const inp = $('workSlugInput');
  const has = !!w.slug;
  inp.value = w.slug || '';
  // 短位一口价、7 位起仍分首设/换（2026-12-10 站长定价）；弹窗实时价以 check 回包为准，这里只给开场提示
  $('workSlugTip').textContent = has
    ? `现在是 ${location.host}/w/${w.slug}。按长度计价：3–4 位 10000、5 位 5000、6 位 1000、7 位起换一次 500 盏，老地址永久 301 到新地址。`
    : `现在是 ${location.host}/w/${w.id}。按长度计价：3–4 位 10000、5 位 5000、6 位 1000、7 位起 200 盏。起个能看懂的词，比如作品名、产品名，别用没意义的字母。`;
  $('workSlugSubmit').textContent = has ? '换掉' : '买下';
  setWorkSlugMsg('');
  $('workSlugClose').onclick = () => hideModal(box);
  bindMaskClose(box, () => hideModal(box));
  $('workSlugCancel').onclick = () => hideModal(box);
  $('workSlugSubmit').onclick = () => submitWorkSlug(w);
  inp.oninput = () => {
    // 输入阶段就规范掉：大写折小写、非法字符直接吞掉（粘贴一整个网址时最明显）。
    // 只在真的变了的时候回写：每敲一个字都重设 value 会把光标顶到末尾，
    // 中段改字 / 全选改字就变成往后追加（2026-12-10 端到端自测踩到）。
    const raw = inp.value;
    // 只收小写字母和数字：横杠、大写、符号一律吞掉，跟服务端口径一致（2026-12-10）
    const cleaned = raw.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (cleaned !== raw) {
      const pos = inp.selectionStart == null ? cleaned.length : inp.selectionStart;
      const keep = raw.slice(0, pos).toLowerCase().replace(/[^a-z0-9]/g, '').length;
      inp.value = cleaned;
      try { inp.setSelectionRange(keep, keep); } catch { /* 老内核没有 setSelectionRange 就算了 */ }
    }
    scheduleWorkSlugCheck(w);
  };
  inp.onkeydown = e => { if (e.key === 'Enter') submitWorkSlug(w); };
  showModal(box);
  setTimeout(() => { inp.focus(); inp.select(); }, 60);
  scheduleWorkSlugCheck(w);   // 顺手查一次：把「当前这个能不能用 / 多少钱」先说出来
  loadWorkSlugSuggestions(w); // 候选词是锦上添花，失败不挡手动输入
}

// 后端按作品标题/简介造几个没被占用的词；这里只渲染成可点的小卡片，判定仍以服务端为准
async function loadWorkSlugSuggestions(w) {
  const box = $('workSlugSuggest');
  const list = $('workSlugSuggestList');
  if (!box || !list) return;   // 老缓存 HTML 没有这块就安静跳过
  const seq = ++workSlugSuggestSeq;
  box.style.display = 'none';
  list.innerHTML = '';
  try {
    const r = await fetch(`/api/works/${encodeURIComponent(w.id)}/slug/suggest`, { cache: 'no-store' });
    const d = await r.json().catch(() => ({}));
    if (seq !== workSlugSuggestSeq) return;
    const items = Array.isArray(d.items) ? d.items : [];
    if (!items.length) return;
    list.innerHTML = items.map(it =>
      `<button type="button" class="slug-suggest-chip" data-slug="${escapeHtml(it.slug || '')}">${escapeHtml(it.slug || '')}</button>`
    ).join('');
    list.querySelectorAll('.slug-suggest-chip').forEach(btn => {
      btn.onclick = () => {
        $('workSlugInput').value = btn.dataset.slug;
        scheduleWorkSlugCheck(w);
      };
    });
    box.style.display = '';
  } catch { /* 建议失败就别打扰用户，手填照旧 */ }
}

// 查重防抖 400ms；seq 丢掉过期响应——打字快时后发的先回，旧结果不能盖新结果
function scheduleWorkSlugCheck(w) {
  const inp = $('workSlugInput');
  const val = (inp.value || '').trim();
  clearTimeout(workSlugTimer);
  const btn = $('workSlugSubmit');
  // 空输入示例站名 zaomeng，别拿无意义的拼音当样例（2026-12-10 站长要求）
  if (!val) { setWorkSlugMsg('起个语义化的词，比如 zaomeng'); return; }
  if (val === (w.slug || '')) { setWorkSlugMsg('这就是现在的地址'); return; }
  // 3 位起（2026-12-10 短位开卖）：前端先拦一遍，真判定仍在服务端
  if (val.length < 3) { setWorkSlugMsg('至少 3 位', 'err'); return; }
  setWorkSlugMsg('检查中…');
  const seq = ++workSlugSeq;
  workSlugTimer = setTimeout(async () => {
    try {
      const r = await fetch(`/api/works/${encodeURIComponent(w.id)}/slug/check?slug=${encodeURIComponent(val)}`, { cache: 'no-store' });
      const d = await r.json().catch(() => ({}));
      if (seq !== workSlugSeq) return;
      if (d.ok) {
        setWorkSlugMsg(`${location.host}${d.path} 可以用`, 'ok');
        if (btn) btn.textContent = d.price > 0 ? `花 ${d.price} 盏保存` : '免费保存';
      } else {
        setWorkSlugMsg(d.error || '这个地址不能用', 'err');
      }
    } catch {
      // 网络抖动不拦人：保存时服务端还会再判一次
      if (seq === workSlugSeq) setWorkSlugMsg('');
    }
  }, 400);
}

async function submitWorkSlug(w) {
  const inp = $('workSlugInput');
  const val = (inp.value || '').trim().toLowerCase();
  if (!val) return setWorkSlugMsg('请输入想要的固定链接', 'err');
  if (val === (w.slug || '')) return setWorkSlugMsg('这就是现在的地址', 'err');
  const btn = $('workSlugSubmit');
  if (btn) btn.disabled = true;
  setWorkSlugMsg('保存中…');
  try {
    const r = await fetch(`/api/works/${encodeURIComponent(w.id)}/slug`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slug: val })
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { setWorkSlugMsg(d.error || '保存失败，稍后再试', 'err'); return; }
    // 本地立刻生效：地址栏、卡片、复制按钮一起换，不用等一次刷新
    w.slug = d.slug || '';
    if (state.currentWork && state.currentWork.id === w.id) state.currentWork.slug = w.slug;
    if (state.user && d.points != null) state.user.points = d.points;
    hideModal($('workSlugModal'));
    // 换地址是「同一页换门牌号」：用 replaceState，别在历史里留一条「按返回回到旧地址」的坑。
    // 2026-12-13：入口搬到「我的主页」后，只有真的站在作品详情页（body.on-work）才换地址栏，
    // 否则会把作者从主页的 /author/xxx 拽到 /w/<slug>，页面内容却是主页。
    if (document.body.classList.contains('on-work')) {
      history.replaceState(history.state, '', zmUrl(workPath(w)));
    }
    paintWorkSlug(w);
    // 从「我的主页」打开的情况：卡片按钮的气泡文案里写着旧地址，就地把 data-cot-tip 换成新的，
    // 不用等整页重绘（卡片持有的是列表缓存里同一个对象，下次重绘也带新地址）。
    const slugBtn = document.querySelector(`#authorGallery .card[data-id="${w.id}"] [data-ow-slug]`);
    if (slugBtn && typeof slugBtnTitle === 'function') slugBtn.dataset.cotTip = slugBtnTitle(w);
    showToast(`固定链接已生效：${location.host}${workPath(w)}`, 6000, 'ok');
  } catch {
    setWorkSlugMsg('网络异常，稍后再试', 'err');
  } finally {
    if (btn) btn.disabled = false;
  }
}

// ---------- 发布 / 编辑 ----------