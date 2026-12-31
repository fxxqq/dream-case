let miniLoadedAt = 0;

// 英文面判断（2026-12-24）：收货页/推荐页等由 JS 直接出双语文案时用；与 01-core / i18n 同一口径。
function growEnUi() {
  return /^\/en(\/|$)/.test(location.pathname) || !!(window.ZMI18n && window.ZMI18n.isEn && window.ZMI18n.isEn());
}

function miniCardHtml(w) {
  const qr = w.qrcode || '';
  const title = escapeHtml(w.title);
  const href = `/w/${encodeURIComponent(w.id)}`;
  return `<article class="mini-card" data-id="${escapeHtml(w.id)}">
    <a class="mini-cover" href="${href}" aria-label="看《${title}》详情">
      ${w.thumb ? `<img src="${escapeHtml(w.thumb)}" alt="" loading="lazy" />` : ''}
    </a>
    <div class="mini-body">
      <a class="mini-name" href="${href}">${title}</a>
      <p class="mini-desc">${escapeHtml(w.introText || '')}</p>
      ${qr ? '' : '<div class="mini-miss">作者还没补小程序码，暂时只能看详情</div>'}
      <div class="mini-row">
        <span class="mini-author">@${escapeHtml(w.authorName || w.author || '')}</span>
        ${qr
          ? `<button type="button" class="mini-qr-btn" data-qr="${escapeHtml(qr)}" data-qr-work="${escapeHtml(w.id)}" data-qr-title="${title}">扫码体验</button>`
          : `<a class="mini-qr-btn is-off" href="${href}">看详情</a>`}
      </div>
    </div>
  </article>`;
}

async function loadMiniColumn() {
  const box = $('miniList');
  if (!box) return;
  // 一分钟内重复进入不重新拉（专栏内容变动很慢）
  if (miniLoadedAt && Date.now() - miniLoadedAt < 60000 && box.dataset.ready) return;
  box.innerHTML = '<div class="mini-loading">正在加载小程序…</div>';
  try {
    const r = await fetch(`/api/works?type=${encodeURIComponent('小程序')}&pageSize=48&sort=hot`);
    const data = await r.json();
    const items = (data.items || []).slice();
    // 置顶优先，其次是有作者小程序码的（能扫码才是这一页的价值），同档保持接口给的热度序
    items.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || (b.qrcode ? 1 : 0) - (a.qrcode ? 1 : 0));
    const withQr = items.filter((i) => i.qrcode).length;
    const missing = items.length - withQr;
    if ($('miniStats')) {
      $('miniStats').innerHTML = [
        `<span class="mini-stat"><b>${items.length}</b> 个小程序</span>`,
        `<span class="mini-stat"><b>${withQr}</b> 个能扫码直开</span>`,
        '<span class="mini-stat">持续收录中</span>',
      ].join('');
    }
    if ($('miniBarNote')) {
      $('miniBarNote').textContent = !items.length ? '' : (missing ? `${missing} 个还没补码` : '都能直接扫码打开');
    }
    if (!items.length) {
      box.innerHTML = '<div class="mini-empty">专栏里还没有小程序——第一个把作品放上来吧</div>';
      if (typeof wsStopObserve === 'function') wsStopObserve('ws-miniList');
      box.dataset.ready = '1';
      miniLoadedAt = Date.now();
      return;
    }
    box.innerHTML = items.map(miniCardHtml).join('');
    // 小程序专栏的卡片不走 bindCards，位置曝光得在这里单独挂（2026-12-10）。
    if (typeof wsObserveExtraCards === 'function') wsObserveExtraCards(box);
    box.querySelectorAll('.mini-qr-btn[data-qr]').forEach((btn) => {
      btn.onclick = () => {
        openQrZoom(btn.dataset.qr, '微信扫一扫，打开「' + btn.dataset.qrTitle + '」');
        trackAction(btn.dataset.qrWork, 'scan_intent', 'mini');
      };
    });
    box.dataset.ready = '1';
    miniLoadedAt = Date.now();
  } catch {
    box.innerHTML = '<div class="mini-empty">加载失败，稍后再试</div>';
  }
}

// 本站小程序自己的码：专栏里第一个真能扫的，先证明这条路走得通
async function loadMiniSelfQr() {
  const box = $('miniSelfQr');
  if (!box || box.dataset.loading) return;
  box.dataset.loading = '1';
  try {
    const r = await fetch('/api/mini/self-qr');
    const d = await r.json();
    if (!r.ok || !d.qr) throw new Error(d.error || 'no qr');
    box.innerHTML = `<img src="${d.qr}" alt="造梦橱窗小程序码" />`;
    const img = box.querySelector('img');
    if (img) img.onclick = () => openQrZoom(d.qr, '微信扫一扫，打开造梦橱窗小程序');
  } catch {
    box.innerHTML = '<span class="mini-qr-loading">码暂时取不到</span>';
    box.dataset.loading = '';
  }
}

function setupMiniColumn() {
  const sec = $('miniView');
  if (!sec || sec._init) return;
  sec._init = 1;
  const submit = $('miniSubmit');
  if (submit) submit.onclick = () => $('openUpload').click();
  loadMiniSelfQr();
}

// ---------- 外宣指南 + 外宣包 ----------
// 平台清单来自服务端 /api/platforms（promo-guide.js 单一数据源），这里只负责渲染和按平台拼投稿文案。
let guideData = null;

// 平台清单只拉一次，指南页和外宣包共用
async function loadPlatforms() {
  if (guideData) return guideData;
  try { guideData = await (await fetch('/api/platforms')).json(); }
  catch { guideData = null; }
  return guideData;
}

async function loadGuide() {
  const list = $('guideList');
  const data = await loadPlatforms();
  if (!data) { list.innerHTML = '<div class="empty">平台清单加载失败，刷新再试</div>'; return; }
  const ps = data.platforms || [];
  list.innerHTML = ps.map((p, i) => `
    <article class="guide-card">
      <div class="guide-card-head">
        <span class="guide-no">${i + 1}</span>
        <div class="guide-title-wrap">
          <h3>${platIco(p)} ${escapeHtml(p.name)}</h3>
          <span class="guide-region">${escapeHtml(p.region || '')}</span>
        </div>
        <a class="guide-go" href="${escapeHtml(p.url)}" target="_blank" rel="nofollow noopener">去投稿 <span class="ico b-ico">${ic('arrowout')}</span></a>
      </div>
      <p class="guide-fits"><b>适合形态：</b>${p.openSourceOnly ? '开源项目（需填源码仓库）' : (p.types && p.types.length ? escapeHtml(p.types.join(' / ')) : '不限形态')}</p>
      <p class="guide-fits"><b>适合投：</b>${escapeHtml(p.fits || '')}</p>
      <p class="guide-tip">${escapeHtml(p.tip || '')}</p>
      <div class="guide-tags">${(p.tags || []).map(t => `<span>${escapeHtml(t)}</span>`).join('')}</div>
    </article>`).join('');
  $('guideNote').textContent = guideData.extra || '';
}

// 作品简介转成可读的段落：保留原断句。
// 以前用 .replace(/\s+/g,' ') 把换行压成空格，会把「…在播放器中跟随观看⏎导入视频」粘成一句，
// 投稿出去就是一段没有标点的长句，V2EX / HN 上很吃亏。
function sentencesOf(s) {
  return String(s || '')
    .replace(/\r/g, '')
    .split(/\n+/)
    .map(x => x.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean)
    .map(x => (/[。！？!?；;…”』】]$/.test(x) ? x : x + '。'))
    .join('');
}

// 作品 → 投稿文案
function promoBase(w) {
  const types = (w.types && w.types.length ? w.types : [w.type]).filter(Boolean).join(' / ') || '作品';
  const one = sentencesOf(w.introText || (window.MiniMd ? MiniMd.plain(w.intro || '') : (w.intro || '')));
  const page = location.origin + '/w/' + w.id;
  const links = w.links || {};
  const firstLink = affiliateWebLinkOf(w) || links.Web || w.site || Object.values(links).filter(Boolean)[0] || w.link || page;
  return {
    name: w.title,
    types,
    one: one || '（详情页里还没有简介，建议先补一句）',
    short: (one.split('。')[0] || w.title).slice(0, 40) || w.title,
    cat: w.category || '',
    page,
    link: firstLink,
    sameLink: firstLink === page,   // 没有独立产品主页时两者会重合，文案里就不重复贴同一个地址
    repo: w.repo || ''
  };
}

// 每个平台一种排版；key 与 promo-guide.js 保持一致，缺 key 时用通用模板兜底
const PROMO_TPL = {
  producthunt: b => `【Product Hunt 投放素材】

Tagline（60 字符内，英文最好）
${b.name} – ${b.short}

一句话介绍
${b.name} 是一个${b.cat}类的${b.types}。${b.one}

First comment（发布后自己回第一条，别浪费）
Hi hunters! I built ${b.name} because …
· 解决什么问题：
· 和同类比不一样在哪：
· 价格 / 是否免费：

链接：${b.link}
详情页（截图可直接从这里取）：${b.page}

封面建议 1270×760，再附 3 张真实截图或 1 段 GIF。`,

  hn: b => `【Hacker News · Show HN】

Title（固定格式，一句话说清它是什么）
Show HN: ${b.name} – <one-line English pitch>

正文（英文短句即可，别用营销词）
${b.one}

What it does: <两三句，具体到能做什么>
How it's built: <技术栈一句话，HN 很吃这个>
Link: ${b.link}${b.repo ? `\nSource: ${b.repo}` : ''}

提醒：被质疑时在评论区老实回答技术细节，比帖子本身更能拉分。`,

  v2ex: b => `【V2EX · 分享创造】

节点：分享创造
标题：${b.name} —— ${b.short}

正文：
（第一段写痛点，别用「大家好我做了个 X」开头 —— V2EX 对自我推广很敏感，开场就推销容易被踩）
一直想解决的事：（写一个你自己真实遇到的具体场景，越具体越好，比如「每周要整理 3 小时录音」）

所以我做了 ${b.name}，一个${b.cat}类的${b.types}。

${b.one}

现在能做什么（说人话，别只罗列功能名）：
· 
· 

地址：${b.link}
${b.repo ? `源码：${b.repo}\n` : ''}${b.sameLink ? '' : `站内详情：${b.page}\n`}欢迎拍砖，问题我在评论区回。`,

  juejin: b => `【掘金 · Vibe Work 文章大纲】

标题建议：${b.name}：<一句话说清做了个什么>（${b.types}）

开头：
${b.one}

正文结构：
一、为什么做：写一句你遇到的具体问题
二、怎么做的：技术栈 + 关键实现思路（掘金吃干货，这段越具体越容易被推荐）
三、踩过的坑：列 1~3 个真实坑和解法
四、现在能干什么：配 2~3 张截图或 GIF

结尾：
在线体验：${b.link}
${b.repo ? `源码开源：${b.repo}\n` : ''}${b.sameLink ? '' : `详细介绍：${b.page}\n`}评论区有人问就认真答，互动决定推荐量。`,

  sspai: b => `【少数派投稿大纲】

标题建议：${b.name}：<一句话说出它帮你省掉了什么麻烦>

一、我原来被这件事怎么折磨（真实场景）
二、它现在能做什么（配 3~5 张真实使用截图）
三、我平时怎么用它（写一个具体场景，比如周一早上整理素材）
四、不适合谁（诚实写边界，编辑很看重这个）

开头段落可以直接用：
${b.one}

素材：${b.page}（截图、GIF 都在详情页里）`,

  appinn: b => `【小众软件自荐】

主题：自荐一个小工具：${b.name}（${b.types}）

你好，我是 ${b.name} 的作者。

一句话：${b.one}

· 平台：${b.types}
· 价格：<免费 / 付费，写清楚>
· 地址：${b.link}
· 截图：<附 2~3 张>

简短就好，别写成长篇软文。`,

  coolapk: b => `【酷安发布素材】

应用名：${b.name}
一句话简介（30 字内）：${b.short}

详细介绍：
${b.one}

· 主要功能：
· 权限说明：<为什么需要这些权限，酷安用户很在意>
· 隐私政策：<链接>

首次版本更新说明：
1. 首个版本上线

下载 / 地址：${b.link}`,

  jike: b => `【即刻文案】

${b.name}，${b.short}

${b.one}

做了 X 天，踩到的坑：
· 
· 

链接放评论区，主楼先讲故事。

#独立开发 #产品 #${b.cat}`,

  hellogithub: b => `【HelloGitHub 自荐 issue】

标题：[自荐] ${b.name} - ${b.short}

正文：
· 项目地址：${b.repo || b.link}
· 一句话介绍：${b.one}
· 适用人群：
· 亮点（3 条）：
  1. 
  2. 
· 是否有中文文档：是 / 否
· 截图：<附 1~2 张>

README 记得补一句话简介 + 截图 + 快速上手命令，这是被收录的硬门槛。`,

  'indie-list': b => `【中国独立开发者项目列表 · 自荐 issue / PR】

标题（可选）：<你的名字> - [GitHub](<主页链接>)

正文（按仓库 CONTRIBUTING 格式）：
#### <你的名字> - [GitHub](<主页链接>)
* :white_check_mark: [${b.name}](${b.link})：${b.short}，<再补一句独特之处或具体数字>

展开版（可一并贴进正文）：
· 项目名称：${b.name}
· 一句话介绍：${b.one}
· 项目地址：${b.link}
${b.repo ? `· 源码：${b.repo}\n` : ''}${b.sameLink ? '' : `· 站内详情：${b.page}\n`}· 状态：:white_check_mark: 已上线（未上线改 :clock8:）

提醒：主版面只收打开即用的网站或 App，不收开发者工具和论坛；链接必须能打开。`,

  'ruanyf-weekly': b => `【科技爱好者周刊 · 投稿 issue】

标题：【软件自荐】${b.name}：${b.short}

正文（别只贴链接）：
· 项目地址：${b.link}
${b.repo ? `· 源码：${b.repo}\n` : ''}${b.sameLink ? '' : `· 站内详情：${b.page}\n`}· 一句话介绍：${b.one}

核心特点（1~3 条，写清和同类比不一样在哪）：
1. 
2. 

截图 / Demo：<附 1~3 张真实截图，开源项目补仓库和协议>

提醒：周刊每周五发布，编辑会筛选；链接尽量国内可直连，纯广告腔容易被略过。`
};

const PROMO_GENERIC = b => `【通用投稿文案】

标题：${b.name} —— ${b.short}

${b.one}

· 形态：${b.types}
· 分类：${b.cat}
· 地址：${b.link}
${b.repo ? `· 源码：${b.repo}\n` : ''}· 详情：${b.page}`;

let pkState = { work: null, key: '', touched: false };

// 平台与作品是否匹配：types 缺省 = 不限形态；openSourceOnly = 只对开源（填了仓库）有意义
function platformFits(p, w) {
  if (!p) return true;
  if (p.openSourceOnly) return Boolean(w.repo || w.openSource === true);
  if (!p.types || !p.types.length) return true;
  return typesOf(w).some(t => p.types.indexOf(t) !== -1);
}

function openPromoKit(w) {
  if (!w) return;
  pkState.work = w;
  pkState.touched = false;
  const ps = (guideData && guideData.platforms) || [];
  pkState.key = (ps.find(p => platformFits(p, w)) || ps[0] || {}).key || 'generic';
  showModal($('promoKitModal'));
  renderPromoKit();
  // 平台清单还没拉到：弹窗先出来，拉完再补上标签和对应模板（用户没手动选过才自动切到第一个合适的）
  if (!guideData) loadPlatforms().then(() => {
    const list = (guideData && guideData.platforms) || [];
    if (!pkState.touched && list.length) pkState.key = (list.find(p => platformFits(p, w)) || list[0]).key;
    renderPromoKit();
  });
}

// 平台图标：优先用站点本地的 favicon 图，没有就退回 emoji
function platIco(p, cls) {
  return p.icon
    ? `<img class="${cls || 'pk-ico'}" src="${escapeHtml(p.icon)}" alt="" loading="lazy">`
    : `<span class="pk-emoji"><span class="ico">${ic('globe')}</span></span>`;
}

// 站长建议：按作品形态给一条投放优先级（外宣包弹窗顶部，告诉作者先去哪、后去哪）
// 注意别叫回 promoAdviceOf：下方投放建议块有个同名函数返回 HTML 字符串，函数声明提升会覆盖这里，
// Outer 弹窗拿到的就不是数组、advice.map 直接抛错（2026-11-21 发现并改名）。
function promoAdviceTips(w) {
  const types = typesOf(w);
  const has = t => types.indexOf(t) !== -1;
  const tips = [];
  if (has('Web')) tips.push('Web 作品先投 V2EX「分享创造」听真实反馈，备好英文素材后再冲 Product Hunt 抢海外第一波');
  if (has('小程序')) tips.push('小程序扫码即用，优先发即刻和掘金——读者手边就是微信，看到就能试');
  if (w.repo || w.openSource === true) tips.push('开源项目记得跑一遍 HelloGitHub 和 Hacker News——这两处吃 star 和技术讨论，长尾流量最久');
  if (has('iOS') || has('macOS')) tips.push('苹果端投少数派和 Product Hunt——少数派吃体验长文，过稿后有长期搜索流量');
  if (has('Android')) tips.push('安卓版记得投酷安——用户年轻爱尝鲜，真机截图和更新日志写细一点');
  if (has('Windows') || has('Linux')) tips.push('桌面端先自荐小众软件——一封邮件讲清「解决什么、支持哪些平台、是否免费」');
  if (!tips.length) tips.push('先去掘金发一篇「我做了个 XX」讲讲实现思路，拿反馈打磨文案，再去其他平台');
  return tips.slice(0, 3);
}

function renderPromoKit() {
  const w = pkState.work;
  if (!w) return;
  const ps = (guideData && guideData.platforms) || [];
  // 适合的平台排前面，不适合的置灰排后面（不隐藏，供参考；悬停有说明）
  const tabHtml = (p, dim) =>
    `<button type="button" class="pk-tab${p.key === pkState.key ? ' active' : ''}${dim ? ' dim' : ''}" data-key="${escapeHtml(p.key)}"${dim ? ` title="按作品形态看，这个平台不太适合投：${escapeHtml(p.fits || '')}。仍可选用，仅供参考。"` : ''}>
       <span>${platIco(p)}</span>${escapeHtml(p.name.split(' · ')[0])}${dim ? '<i class="pk-dim-mark">?</i>' : ''}
     </button>`;
  const ok = ps.filter(p => platformFits(p, w));
  const notOk = ps.filter(p => !platformFits(p, w));
  $('pkTabs').innerHTML = ok.map(p => tabHtml(p, false)).join('') + notOk.map(p => tabHtml(p, true)).join('');
  const p = ps.find(x => x.key === pkState.key);
  const base = promoBase(w);
  // 文案里的本站链接带 ?fr=<平台>&ref=<作者id>：只认 authorId，@登录名不能进外链；无主作品就不带 ref
  const authorRef = w.authorId || '';
  const b = { ...base, page: promoUrl(base.page, pkState.key, authorRef), link: promoUrl(base.link, pkState.key, authorRef) };
  const tpl = PROMO_TPL[pkState.key];
  $('pkCopy').textContent = (tpl || PROMO_GENERIC)(b);
  const fitted = platformFits(p, w);
  $('pkMeta').innerHTML = p
    ? (fitted
        ? `${escapeHtml(p.region || '')} · 适合投：${escapeHtml((p.fits || '').slice(0, 60))}`
        : `<span class="pk-warn"><span class="ico">${ic('warn')}</span> 按作品形态（${escapeHtml(typesOf(w).join(' / '))}）看，${escapeHtml(p.name)} 可能不是好的投放渠道，仅供参考</span>`)
    : '通用模板';
  const advEl = $('pkAdvice');
  const advice = promoAdviceTips(w);
  if (advice.length) {
    advEl.style.display = '';
    advEl.innerHTML = `<span class="pk-advice-title"><span class="ico">${ic('sparkle')}</span> 站长建议先投这些</span><ul>${advice.map(t => `<li>${escapeHtml(t)}</li>`).join('')}</ul>`;
  } else { advEl.style.display = 'none'; advEl.innerHTML = ''; }
  const go = $('pkGo');
  if (p) { go.href = p.url; go.style.display = ''; go.innerHTML = `去 ${escapeHtml(p.name.split(' · ')[0])} 投稿 <span class="ico b-ico">${ic('arrowout')}</span>`; }
  else { go.style.display = 'none'; }
}

async function copyPromoText() {
  const text = $('pkCopy').textContent || '';
  try {
    await navigator.clipboard.writeText(text);
    showToast('文案已复制，去对应平台粘贴即可', undefined, 'ok');
  } catch {
    // 老浏览器 / 非 https 的兜底
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); showToast('文案已复制', undefined, 'ok'); }
    catch { showToast('复制失败，手动选中复制一下', undefined, 'err'); }
    ta.remove();
  }
}

let pkBound = false;
function setupPromoKit() {
  if (pkBound) return;
  pkBound = true;
  $('closePromoKit').onclick = () => hideModal($('promoKitModal'));
  bindMaskClose($('promoKitModal'), () => hideModal($('promoKitModal')));
  $('pkCopyBtn').onclick = copyPromoText;
  $('pkTabs').addEventListener('click', e => {
    const b = e.target.closest('.pk-tab');
    if (!b) return;
    pkState.key = b.dataset.key;
    pkState.touched = true;
    renderPromoKit();
  });
}
// 规则：用分享积分买「被看到」的次数，每真实曝光一次扣 1 次，投完自动下线；
// 内容只能取自自己名下、已过审的作品，不能自定义文案或挂站外链接。
const REDEEM_STATUS = {
  active: { text: '投放中', cls: 'on' },
  queued: { text: '排队中', cls: 'queue' },
  used_up: { text: '曝光已投完', cls: 'done' },
  expired: { text: '已到期', cls: 'done' },
  cancelled: { text: '已撤下', cls: 'done' },
  removed: { text: '已下架', cls: 'done' }
};
// mode 是第 3 步「选套餐」的结果，也是整个面板唯一的计费模式开关：
//   view  = 曝光包（按被看到扣，点击不计费、去向固定站内详情页）
//   click = 点击包（按被点开扣，去向可在第 4 步选站内 / 外链）
// 后面所有互斥都由「步骤顺序 + normalizeRedeemSel() 单点归一化」保证，事件处理只改自己那一个字段。
// 2026-12-07 站长：投放位置不默认选中——初始空着，必须手动点一张位置卡才定位置；
// 归一化不再自动替用户挑第一个在售位，未选时界面给「先选位置」提示、下单按钮置灰。
// 2026-12-22 站长：顶层分「按曝光」（按效果计费，可选投放城市 · 定点每次曝光多 1 盏）与「按位置固定」（固定位 + 固定档期）。
// plan = exposure | fixed；geo = 定点地区 key（空串 = 不限地区，全部访客），只在「按曝光 · 曝光包」下生效。
let redeemSel = { workId: '', mode: 'view', views: 0, clicks: 0, slot: '', ext: false, link: '', days: 0, plan: 'exposure', geo: [] };
let redeemData = null;
// 2026-12-25 幂等号：同一笔下单（作品+位置+数量+期限+外链+地区+替换 都没变）失败重试沿用同一个 reqId，
// 服务端按 reqId 回放上次结果——修 12-22 那类「服务端已扣灯火，前端却报失败，用户再点又扣一次」
let redeemReqId = '';
let redeemReqFp = '';
// 现金直购：/api/xpay/goods 的结果，放开范围内账号拿到 enabled:true
let xpayData = null;
// 支付宝网页支付：/api/alipay/goods 的结果，只用来决定灯火包区要不要露入口（服务端未配好时整块不出现）
let alipayData = null;
// Waffo 国际收款（2026-12-21）：/api/waffo/goods 的结果，同一个用途（未开通/未配产品时不出入口）
let waffoData = null;
// 投放效果榜数据：loadRedeemPanel 并行拉好存这里，renderRedeem 每次重绘都带上（选择操作会整版重绘）
let promoBoardData = null;
// 2026-12-02 站长要求「详细设置」整块折叠去掉；当天又把页底「别人的投放成绩 / 常见问题」
// 折叠区也撤了（两个入口都挪到页首弹窗），所以不再需要这份展开状态。
// 2026-12-02 站长：第 4 步「回第 3 步选点击包」只带路、不替用户切换——计费一换合计就变，
// 静默切换用户未必察觉。这个标记让算价卡把「按点击」高亮并说明变价，由用户自己点确认。
let redeemModeGuide = false;

// 2026-12-22 站长：「按点击」（点击包）下掉——投放方式只留「按曝光（曝光包）」与「按位置固定（固定档期）」两路。
// 这里恒返回 view：老的 click 分支（档位、外链去向、按点击计费文案）保留在代码里但不会再进入，历史订单/服务端口径不动。
function redeemMode() { return 'view'; }
// 投放方式（2026-12-22）：exposure = 按曝光/按效果计费（默认）；fixed = 按位置固定（页脚徽章位 / 站头通栏）。
function redeemPlan() { return redeemSel.plan === 'fixed' ? 'fixed' : 'exposure'; }
// 定点投放的可选地区（服务端 /api/redeem/options 的 geo 字段）：默认不选 = 全部访客。
// 2026-12-22 站长改多选：redeemSel.geo 存 key 数组（并集，命中任一地区即投放）；旧的单字符串也兼容成一项。
function redeemGeoData() {
  const g = redeemData && redeemData.geo;
  if (g && Array.isArray(g.groups)) return g;
  return { extraPerView: 1, totalVisitors: 0, updatedAt: '', days: 30, groups: [] };
}
function geoItemOf(key) {
  if (!key) return null;
  const groups = redeemGeoData().groups || [];
  for (const g of groups) {
    const hit = (g.items || []).find(it => it && it.key === key);
    if (hit) return Object.assign({ group: g.name, type: g.type }, hit);
  }
  return null;
}
function geoKeys() {
  if (Array.isArray(redeemSel.geo)) return redeemSel.geo.slice();
  return redeemSel.geo ? [redeemSel.geo] : [];
}
function curGeoItems() { return geoKeys().map(geoItemOf).filter(Boolean); }
function curGeoLabel() { return curGeoItems().map(it => it.label).join('、'); }
function curGeoItem() { return curGeoItems()[0] || null; }
// 定点加价：只在「按曝光 · 曝光包」且选了地区时生效；选几个地区都只收 1 份（服务端 createRedeemCore 同一口径，多选不叠加）。
function geoExtraNow() {
  if (redeemPlan() !== 'exposure' || redeemMode() !== 'view') return 0;
  if (!curGeoItems().length) return 0;
  return Math.max(1, Math.round(Number(redeemGeoData().extraPerView) || 1));
}
function geoNum(n) { return (Number(n) || 0).toLocaleString('zh-CN'); }

// 当前选中作品在推荐面板里的信息（works[].site = 投稿时登记的产品主页/下载链接）
function curRedeemWork() {
  const works = (redeemData && Array.isArray(redeemData.works)) ? redeemData.works : [];
  return works.find(w => w.id === redeemSel.workId) || null;
}

// 当前作品可跳的外链候选（带形态标签）：产品主页在最前，其后各形态各自的下载/安装链接。
// 服务端 redeemPayload 的 works[].links 就是这份清单（workLinkEntriesOf），老缓存没有时退回单个 site
function curRedeemLinks() {
  const w = curRedeemWork();
  if (!w) return [];
  const fallback = affiliateWebLinkOf(w) || (w.links && w.links.Web) || w.site;
  const list = Array.isArray(w.links) && w.links.length ? w.links : (fallback ? [{ t: '', url: fallback }] : []);
  return list.filter(e => e && e.url);
}

// 外链候选 pill 上显示的短地址：只取域名（去掉 www.），完整地址在下面的 rt-link 里原样展示
function linkHostOf(u) {
  try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return String(u || '').slice(0, 40); }
}

// 点击单价：去向选「产品主页/下载链接」用外链价（站内 ×2），否则站内价。
// 只有点击包才存在点击单价；曝光包归一化后 clicks=0，这里也不会把外链价带进合计。
function effClickUnit() {
  const cfg = curSlotCfg();
  const ext = redeemMode() === 'click' && redeemSel.ext;
  return ext ? (cfg.extClickPoints || (cfg.clickPoints || 2) * 2) : (cfg.clickPoints || 2);
}

// 当前选中的位置配置（单价 / 档位 / 是否独占，都跟着位置走）
function curSlotCfg() {
  const slots = (redeemData && redeemData.slots) || [];
  const base = slots.find(s => s.key === redeemSel.slot) || slots[0] || {
    // 2026-12-02：与 server.js 的 detail 位默认价同步（2 盏/次曝光、点击 60 / 外链 120）。
    // 这里是接口还没回来时的兜底，不同步会让首屏短暂显示旧价、位置胶囊落到错误的档位行。
    key: 'detail', showViews: 1, showPoints: 2, clickPoints: 60, extClickPoints: 120,
    showPacks: [50, 100, 200], clickPacks: [10, 20, 50], exclusive: false
  };
  // 定点投放（2026-12-22）：按曝光 + 选了地区 → 每曝光单价 +1 盏（多选也仅 +1，不叠加）。这里返回新对象（不改 payload），
  // 合计 / 档位价 / 底栏 / 右栏摘要都读 curSlotCfg()，改这一处全页自动跟着变价。
  const geoOn = curGeoItems().length && redeemPlan() === 'exposure' && (redeemMode() === 'view' || base.viewOnly || base.walletBilled);
  const extra = geoOn ? Math.max(1, Math.round(Number(redeemGeoData().extraPerView) || 1)) : 0;
  if (!extra) return base;
  const out = Object.assign({}, base);
  out.showPoints = (Number(base.showPoints) || 1) + extra;
  if (base.walletBilled) out.walletUnit = (Number(base.walletUnit) || Number(base.showPoints) || 3) + extra;
  out.geoExtra = extra;   // 仅前端展示用：标记当前价里含的定点加价
  return out;
}

function redeemDate(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const p = n => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

// 作品发布多久了（小时）：拿不到发布时间返回 null，宁可不出提醒，也不拿坏数据误伤正常下单
function workAgeHours(w) {
  const t = w && w.createdAt ? new Date(w.createdAt).getTime() : 0;
  if (!t || isNaN(t)) return null;
  return Math.max(0, (Date.now() - t) / 3600e3);
}
// 「刚发布就买首页第一格」的提醒：首页默认按最新排，这件作品本来就占着置顶之后的第一张卡，
// 这时买第一格多出来的主要是「推荐」角标，不是位置。多少小时内算刚发布由服务端 slots[].freshHours 给，
// 前端不写死数字——以后要调松紧只改 server.js 一处。
function freshWarnOf(cfg, w) {
  const fh = (cfg && cfg.freshHours) || 0;
  const age = workAgeHours(w);
  if (!fh || age === null || age >= fh) return null;
  return { freshHours: fh, ageHours: age, leftHours: Math.max(1, Math.ceil(fh - age)) };
}

// ---------- 按作品形态给「投放途径」建议 ----------
// 一个位置投的是「哪个端的人」：网页端的位给电脑/手机浏览器访客，小程序端的位给微信里的真机用户。
// 手机上的产品（Android / iOS / 小程序）投到小程序端，点开就是能用的东西；投到网页端，
// 一半以上的访客在电脑前，点进来装不上也没有小程序码可扫，同样的灯火买到的人更少。
// 反过来 Web / 桌面产品投网页端更顺——两端都只是「建议」，不锁死：面板里所有位置照常可点、可买。
// 2026-12-13：MOBILE_FORM_RE / DESKTOP_FORM_RE / workFormFit 搬到 01-core.js——
// 我的主页作品卡的「小程序详情页」按钮要在主包里判形态，而本文件在分包里，
// 主包先渲染时函数还不存在，作者冷启动直开 /u/<id> 会整卡渲染失败。
// 位置分组的标题（顺着「端」讲，而不是「网页页 / 小程序」这种产品内部叫法）
const SLOT_GROUPS = {
  web: { title: '网页端位置', hint: '电脑浏览器打开的人（手机浏览器也算网页）' },
  mini: { title: '手机端位置 · 小程序', hint: '访客都在手机上：小程序作品扫一扫直达，App 作品复制下载链接到手机浏览器就能装' }
};
function platOfSlot(s) { return s && s.platform === 'mini' ? 'mini' : 'web'; }
// 建议条：把「为什么这一端更值」讲清楚，同时明说另一端也能投
function promoAdviceOf(w) {
  const fit = workFormFit(w);
  if (!fit) return '';
  const label = escapeHtml(fit.types.join(' / '));
  const en = growEnUi();
  if (fit.family === 'mini') {
    if (en) {
      return `<b>${label}</b> is a mobile product: its audience is almost entirely on phones. <b>Mobile (Mini Program) placements are the better bet</b> — visitors land straight on the work detail page: Mini Programs open with a scan, and Apps can be installed by copying the download link into a mobile browser.
      Web placements are available too, but desktop visitors are the majority there, so mobile products often get clicks from people who cannot use them.`;
    }
    return `<b>${label}</b> 是手机上用的产品：看的人基本都在手机里。<b>建议优先投手机端（小程序）的位置</b>——访客点开就是作品详情页：小程序扫一扫直达，App 复制下载链接到手机浏览器就能装。
      网页端的位置也能投，只是那里电脑访客更多，手机产品投过去，点进来的人多半用不上。`;
  }
  if (fit.family === 'web') {
    if (en) {
      return `<b>${label}</b> is mostly used on desktop: <b>web placements are the better bet</b> — that is where it truly belongs.
      Mobile placements are available too, but Mini Program visitors mostly browse casually and tend to bounce off desktop products after a glance.`;
    }
    return `<b>${label}</b> 主要在电脑上用：<b>建议优先投网页端的位置</b>，那里是它真正的使用场景。
      手机端的位置也能投，只是小程序里的访客多数是随手刷，落到桌面产品上容易看一眼就走。`;
  }
  if (en) {
    return `<b>${label}</b> works on both phones and desktops: <b>either side works</b> — pick Mini Program placements to reach mobile users directly, or web placements to cover desktop visitors.`;
  }
  return `<b>${label}</b> 手机、电脑都能用：<b>两端都可以投</b>——想让手机用户直接打开就先投小程序端，想覆盖电脑访客就投网页端。`;
}

// 单价文案：现在口径是「1 盏 = 1 次曝光」（showViews=1），直接写「X 盏/次」；
// 老配置「每 N 次 X 盏」也能照常显示，不用改一行渲染代码。
function unitPriceText(sp, sv) {
  const n = sv || 1;
  return n === 1 ? `${sp} 盏/次` : `${sp} 盏 / ${n} 次`;
}

// 包段位折扣角标（2026-12-03）：服务端把原价记在 originalPack / originalPacks、把现价放在 showPacks，
// 这里只做展示，不参与计价。后台改档价后折扣自动重算，页面不会留着过期的「6折」；
// 现价涨回原价或更高就不显示——别把涨价说成打折。
// 2026-12-09：包段位改多档（一周/一个月），按档位索引 idx 取该档的原价；不传默认第一档。
function packDiscountOf(s, idx = 0) {
  if (!s || !s.fixedPack) return null;
  const now = Number((s.showPacks || [])[idx]) || 0;
  const origArr = Array.isArray(s.originalPacks) ? s.originalPacks : [];
  const orig = Number(origArr[idx]) || (idx === 0 ? Number(s.originalPack) || 0 : 0);
  if (!now || !orig || now >= orig) return null;
  const base = s.discountLabel || `${Math.round(now / orig * 100) / 10}折`;
  // 2026-12-09 站长：折扣要标成「限时」。前缀由服务端 saleTag 下发（只拼文案、不参与计价），
  // 站点没配 saleTag 的位仍显示光秃秃的「6 折」。
  const label = (s.saleTag || '') + base;
  return { now, orig, label };
}
// 档位对应天数（包段位）：packDays 与 showPacks 一一对应；没有就回落 defaultDays。
function packDayOf(s, idx = 0) {
  const arr = Array.isArray(s && s.packDays) ? s.packDays : [];
  return Number(arr[idx]) || (s && s.defaultDays) || 30;
}
// 包段位档位一句话：「1500 盏 = 1500 次曝光，7 天有效」。
// 2026-12-24 站长：原来写「1500 盏 / 7 天」被读成「7 天租金 1500 盏」；
// 必须把「买的是曝光次数、天数只是有效期上限」写在同一句里。
function packTierText(s, v, i) {
  const views = Math.round(v / ((s && s.showViews) || 1) * ((s && s.showPoints) || 1));
  return `${v} 盏 = ${views} 次曝光，${packDayOf(s, i)} 天有效`;
}
function packTiersText(s) {
  const packs = (s && s.showPacks) || [];
  return packs.map((v, i) => packTierText(s, v, i)).join(' · ');
}
function discBadgeHtml(disc) {
  return disc ? `<span class="zm-disc">${escapeHtml(disc.label)}</span>` : '';
}

// 内测位白名单兜底：老服务/缓存接口可能还没下发 onSale:false，这里也得拦住不让人选。
// 服务端定义才是源头，这里只列「已明确关掉个人投放」的 key，避免误伤正常位。
// 2026-12-03 页脚徽章位已开放 6000 盏 / 30 天（6 折），从白名单移除；以后再有关闭的位只在这里加。
const PENDING_SLOT_KEYS = new Set([]);
const slotIsPending = s => !!s && (s.onSale === false || PENDING_SLOT_KEYS.has(s.key));

// 2026-12-03 站长：投放页加「投放过的商家」列表，先放 CakeGrowth，后面有其他商家往这里续。
// 这是展示用的名录（不是按灯火订单实时算——CakeGrowth 那枚是页脚固定合作徽章），不要冒充实时投放数据。
// 2026-12-14 站长：这份名录要和独立页 /advertisers 的企业组同步；之前 12-11 加进名录页的 Seko、码上飞
//   没同步过来，导致两处数量/文案对不上。以后新增企业投放者，两处一起加；字段（名称/简介/配图/落地链接）
//   逐字照抄 advertisers.html 企业 panel，cgref.cn 返佣短链的参数原样保留，别改成裸域。
// 2026-12-26 站长：有 icon 优先展示 icon——icon 用对应作品的 favicon（首页 icon 墙同一个文件），
//   logo 退居兜底：icon 没配 / 加载失败时 onerror 换回原来的 logo / 封面截图（cover:true 时按封面裁）。
const PROMO_MERCHANTS = [
  {
    name: 'CakeGrowth',
    icon: '/uploads/1798160364724-fjppeu.png',   // 作品 cgmwopzkj7fc61 的 favicon
    logo: '/cakegrowth.png',
    desc: '连接 AI 产品与流量主：选产品推广拿佣金，小站流量也能变现。',
    url: 'https://cakegrowth.cn/?partner=A8D0C5ED88F6'
  },
  {
    name: 'Seko',
    icon: '/uploads/1798160367953-15p5mv.png',   // 作品 k4kpdwkjnfcp 的 favicon
    logo: '/uploads/1795490197617-e4m3io.jpg',
    desc: '商汤做的 AI 短剧工具，从剧本到成片一条龙；接了 Seedance 2.0，真人效果拉满、无需排队，新用户还送免费算力。',
    url: 'https://seko.cgref.cn/s/ogewjpwnp2',
    sponsored: true, cover: true
  },
  {
    name: '码上飞',
    icon: '/uploads/1798160367995-ysgqk4.png',   // 作品 rnxnazmtnzab 的 favicon
    logo: '/uploads/1795291332866-w9u7gs.jpg',
    desc: '一句话生成小程序、APP 和网站的 AI 应用开发智能体，不用写代码；一键发布到多平台，还带独立后台，方便后续运营管理。',
    url: 'https://codeflying.cgref.cn/s/41ev1jdev8',
    sponsored: true, cover: true
  }
];
function promoMerchantImgHtml(m) {
  const fb = escapeHtml(m.logo || '');
  if (!m.icon) return `<img src="${fb}" alt="" loading="lazy"${m.cover ? ' style="object-fit:cover"' : ''} />`;
  // 优先方形 icon（.pm-ico 28×28）；加载失败换回 logo / 截图（class 清掉后走 .promo-merchant img 老样式）
  const fbCss = m.cover ? ";this.style.objectFit='cover'" : '';
  return `<img class="pm-ico" src="${escapeHtml(m.icon)}" alt="" loading="lazy" onerror="this.onerror=null;this.className='';this.src='${fb}'${fbCss}" />`;
}
function promoMerchantsHtml() {
  if (!PROMO_MERCHANTS.length) return '';
  return `<div class="redeem-sec promo-merchants">
    <div class="redeem-sec-head">投放过的商家<span>和这些产品一起出现过</span></div>
    <div class="promo-merchant-list">${PROMO_MERCHANTS.map(m => `
      <a class="promo-merchant" href="${escapeHtml(m.url)}" target="_blank" rel="noopener noreferrer${m.sponsored ? ' sponsored' : ''}">
        ${promoMerchantImgHtml(m)}
        <span class="pm-text"><b>${escapeHtml(m.name)}</b><small>${escapeHtml(m.desc)}</small></span>
        <span class="pm-go" aria-hidden="true">›</span>
      </a>`).join('')}</div>
    <!-- 2026-12-03 站长：名录只摆几个代表，完整名录走独立页；页脚徽章行也挂了同一个入口。 -->
    <a class="pm-more" href="/advertisers">查看已投放过的产品 ›</a>
  </div>`;
}

// 唯一的归一化入口：把「步骤顺序」翻译成状态约束，事件处理只改自己那一个字段、不再各自兜底。
//   1 作品 / 2 位置先合法化 → 3 计费模式决定显示哪组档位 → 4 去向只在点击包下能选外链。
function normalizeRedeemSel() {
  const slots = (redeemData && Array.isArray(redeemData.slots)) ? redeemData.slots : [];
  const works = (redeemData && Array.isArray(redeemData.works)) ? redeemData.works : [];
  // 内测位（onSale:false）只展示不开放选择。2026-12-07 站长：位置不默认选中——
  // 空着就保持空着（界面提示手动选）；历史选中值落在买不了的位上时清空让人重选，不再自动挑第一个。
  // 2026-12-21：有 allowedTypes 的位（极简版·随便看看第一格）只收对应形态作品——
  // 当前选中作品形态不符时不算「买得了」，选中值也清掉（与下单校验同源、不各写一份）。
  const selW0 = works.find(w => w.id === redeemSel.workId);
  const selT0 = selW0 ? (Array.isArray(selW0.types) && selW0.types.length ? selW0.types : (selW0.type ? [selW0.type] : [])) : [];
  const typeOk = s => !(Array.isArray(s.allowedTypes) && s.allowedTypes.length) || s.allowedTypes.some(t => selT0.includes(t));
  // 2026-12-22 投放方式分组：按曝光 = 按效果计费的位；按位置固定 = fixedPack 位（页脚徽章 / 站头通栏）。
  const plan = redeemPlan();
  const buyable = slots.filter(s => !slotIsPending(s) && typeOk(s) && (plan === 'fixed' ? !!s.fixedPack : !s.fixedPack));
  if (redeemSel.slot && !buyable.some(s => s.key === redeemSel.slot)) redeemSel.slot = '';
  if (!works.some(w => w.id === redeemSel.workId)) redeemSel.workId = works.length ? works[0].id : '';
  let cfg = curSlotCfg();
  const showPacks = cfg.showPacks || [];
  const clickPacks = (cfg.clickPacks || []).filter(v => v > 0);
  const links = curRedeemLinks();
  // 固定档位位（页脚徽章位 / 站头通栏）：只卖曝光包，用户/旧状态选了点击也拉回来；按位置固定一律是曝光包。
  if (plan === 'fixed' || cfg.viewOnly || cfg.walletBilled) redeemSel.mode = 'view';
  const mode = redeemMode();
  redeemSel.mode = mode;
  // 定点投放只在「按曝光 · 曝光包」下成立（可多选）：切到按位置固定 / 点击包就清空；失效 key 丢掉，回到默认「不限地区」。
  if (plan !== 'exposure' || mode !== 'view') redeemSel.geo = [];
  else redeemSel.geo = [...new Set(geoKeys().filter(k => geoItemOf(k)))];
  cfg = curSlotCfg();   // 模式与地区定下来后再取一次：单价把定点 +1 盏算进去
  if (mode === 'view') {
    // 曝光包：点击不计费，去向固定站内详情页，外链一律关掉
    redeemSel.ext = false;
    redeemSel.link = '';
    redeemSel.clicks = 0;
    // 次数不锁档位：1..showMax 之间任意整数都行（预设档只是快捷键）；越界 / 非法回落到第一个预设档
    // 2026-12-09：包段位（页脚徽章 / 站头横幅）改成多档后，只接受 showPacks 里的档位（一档一价），
    // 传了别的值锁回第一档；其它位仍是 1..showMax 任意整数。
    const showMax = cfg.showMax || Math.max(0, ...showPacks);
    const v = Math.round(Number(redeemSel.views));
    redeemSel.views = cfg.fixedPack
      ? (showPacks.indexOf(v) >= 0 ? v : (showPacks[0] || 0))
      : (Number.isFinite(v) && v >= 1 && v <= showMax ? v : (showPacks[0] || 0));
  } else {
    redeemSel.views = 0;
    const clickMax = cfg.clickMax || Math.max(0, ...clickPacks);
    const c = Math.round(Number(redeemSel.clicks));
    redeemSel.clicks = Number.isFinite(c) && c >= 1 && c <= clickMax ? c : (clickPacks[0] || 0);
    // 外链要「点击包 + 非小程序位 + 作品登记了地址」三样齐了才成立
    if (redeemSel.ext && (cfg.internalOnly || !links.length)) redeemSel.ext = false;
    if (!redeemSel.ext) redeemSel.link = '';
    else if (!links.some(e => e.url === redeemSel.link)) redeemSel.link = links[0].url;
  }
  // 投放期限：2026-12-02 站长定所有位都能选、默认 14 天；12-03 页脚徽章位改固定 30 天。
  // 2026-12-09：档位绑天数的位（packDays）天数跟着所选的档位走——选 1500 就 7 天、选 6000 就 30 天。
  // 天数不改价格，只决定这单最多挂多久；没传 / 传坏都回落到该位默认天数，不跟上一个位置的旧天数串台。
  const maxDays = cfg.maxDays || 14;
  const defaultDays = cfg.defaultDays || 14;
  const d = Math.round(Number(redeemSel.days));
  // 买断位（梦友推荐·点亮一天）：固定 1 档（views=1 占位，价格走 flatPrice）、固定 1 天，
  // 不让用户选档位/天数——后端按 fixedDays 只认 1 天，按 flatPrice 计固定价。
  if (cfg.walletBilled) { redeemSel.mode = 'view'; redeemSel.views = 1; redeemSel.clicks = 0; redeemSel.days = 1; return cfg; }
  if (cfg.flat) { redeemSel.mode = 'view'; redeemSel.views = 1; redeemSel.clicks = 0; redeemSel.days = Math.min(maxDays, defaultDays || 1); return cfg; }
  const packDays = Array.isArray(cfg.packDays) ? cfg.packDays : [];
  if (packDays.length) {
    const i = (showPacks || []).indexOf(Number(redeemSel.views));
    redeemSel.days = Math.min(maxDays, packDays[i >= 0 ? i : 0] || defaultDays);
  } else {
    redeemSel.days = cfg.fixedDays ? Math.min(maxDays, defaultDays)
      : (Number.isFinite(d) && d > 0 ? Math.min(maxDays, Math.max(1, d)) : Math.min(maxDays, defaultDays));
  }
  return cfg;
}

// 总价 = 第 3 步选中的那个档位的价格（按第 2 步位置的单价算，曝光 / 点击二选一）
function redeemTotal() {
  if (!redeemData) return { price: 0, views: 0, clicks: 0, showPrice: 0, clickPrice: 0 };
  const cfg = curSlotCfg();
  const mode = redeemMode();
  const views = mode === 'view' ? (redeemSel.views || (cfg.showPacks || [])[0] || 0) : 0;
  const clicks = mode === 'click' ? (redeemSel.clicks || (cfg.clickPacks || []).filter(v => v > 0)[0] || 0) : 0;
  const sv = cfg.showViews || 1, sp = cfg.showPoints || 1;
  // 买断位（梦友推荐·点亮一天）：固定价，与曝光次数无关，和后端 redeemShowPriceOf 同一口径。
  const showPrice = cfg.walletBilled ? 0 : cfg.flat ? (Number(cfg.flatPrice) || 0) : Math.round(views / sv * sp);
  const clickPrice = clicks * effClickUnit();
  return { price: showPrice + clickPrice, views, clicks, showPrice, clickPrice };
}

// 撤下能退回多少：与服务端 refundRedemption 同一口径（剩余次数 × 下单时锁住的单价，
// 新订单单价是整盏/次，退多少一分不差；老订单 0.2 / 0.5 盏/次靠 Math.round 兜底取整）。
// 排队中没开投的单子全额退。单价用的是下单时锁住的价格，后来调价不影响已付的订单。
function redeemRefundOf(r) {
  if (!r) return 0;
  const sv = r.showViews || 1, sp = r.showPoints || 1, cp = r.clickPoints || 2;
  const left = Math.max(0, r.left || 0);
  const leftClicks = Math.max(0, r.clickLeft || 0);
  const back = Math.round(left / sv * sp) + leftClicks * cp;
  return Math.min(back, r.price || 0);
}

// 右侧算价卡「预计花费 / 投放后余额 / 开始投放」单独成函数，方便局部刷新：
// 改档位、改天数、改数量都只重刷这一块（三处调用，别写成内联模板漏掉）。
// 2026-12-01 站长拿别站的投放页来对照，要求收紧成一张卡：原「合计 + 底部按钮」改算价卡，
// 文案照参考图说人话——不说「扣多少」说「花多少」，把「投放后还剩多少」摆在明面上。
function redeemFootHtml() {
  const d = redeemData;
  const cfg = curSlotCfg();
  const works = (d && Array.isArray(d.works)) ? d.works : [];
  const mine = (d && Array.isArray(d.mine)) ? d.mine : [];
  // 2026-12-07 站长：位置不默认选中——未选时合计按 0 算、按钮置灰，别拿第一个位的价格冒充当前选择。
  const noSlot = !redeemSel.slot;
  const { price, views, clicks } = noSlot ? { price: 0, views: 0, clicks: 0 } : redeemTotal();
  const bal = (d && d.points) || 0;
  const wallet = !noSlot && !!cfg.walletBilled;
  const wUnit = Number(cfg.walletUnit || cfg.showPoints || 3) || 3;
  const enough = wallet ? bal >= wUnit : bal >= price;
  const noWork = !works.length;
  const myQueuedHere = mine.some(r => r.slot === cfg.key && r.status === 'queued');
  const myActiveHere = mine.some(r => r.slot === cfg.key && r.status === 'active');
  const blocked = !noSlot && (cfg.exclusive || cfg.capacity > 1) && (myQueuedHere || myActiveHere);
  // 2026-12-24：梦友推荐（多席）里已有自己的单 → 可直接替换（旧单撤下，新单顶上）
  const canReplace = blocked && !noSlot && cfg.capacity > 1;
  const occupied = !noSlot && (!!cfg.exclusive || cfg.capacity > 1) && !!cfg.occupied && !cfg.occupiedMine;
  // 审核期的位置：按钮照常可点（点了给一句人话），但不置灰、不下单
  const soon = !noSlot && slotIsPending(cfg);
  const left = Math.max(0, bal - price);
  // 计费说明跟着模式走：参考图那句「每 100 次有效曝光 6 灯火」用当前位的锁价现算，别写死数字
  // 2026-12-09：包段位按「当前选中的那一档」报折扣与天数；多档时不再写死第一档。
  const footIdx = Math.max(0, (cfg.showPacks || []).indexOf(views));
  const footDisc = packDiscountOf(cfg, footIdx);
  const footDays = packDayOf(cfg, footIdx);
  const feeNote = noSlot
    ? '还没选投放位置：在上面「投放位置」里点一张卡，这里才会显示这一位的计费口径和花费明细。'
    : (wallet
    ? `按有效曝光从余额扣：每次 ${wUnit} 盏（同一访客 24 小时内只计一次），最多展示 24 小时，余额不足 ${wUnit} 盏自动下线。`
    : cfg.flat
    ? `点亮一天：花 ${cfg.flatPrice || 0} 盏把作品点亮 24 小时，出现在首页「梦友推荐」区域 · 期间被看多少次都不再扣费 · 到期自动下架、灯火不退（买的是时间不是次数）· 每人同时最多点亮 1 件。`
    : cfg.fixedPack
    ? `${footDisc ? `${footDisc.label}优惠：原价 ${footDisc.orig} 盏，现在 ${views} 盏 = ${Math.round(views / (cfg.showViews || 1) * (cfg.showPoints || 1))} 次曝光、${footDays} 天有效；` : ''}一档一价：${footDays} 天内最多 ${Math.round(views / (cfg.showViews || 1) * (cfg.showPoints || 1))} 次有效曝光，按次扣费；同一访客 24 小时内不重复计算，到期没投完按原价退回。`
    : (redeemMode() === 'view'
      ? `按曝光计费：每 ${cfg.showViews || 1} 次有效曝光 ${cfg.showPoints || 1} 灯火，同一访客 24 小时内不重复计算。`
      : `按点击计费：${redeemSel.ext && !cfg.internalOnly ? '外链' : '站内'} ${effClickUnit()} 盏/次，只有真被点开才扣。`));
  // 定点投放（2026-12-22）：把「只投给谁、为什么单价高了 +1」在计费口径里当面说清，别让人对不上账（可多选，不加价）
  const geoFootNote = cfg.geoExtra
    ? `<b>已选定点地区「${escapeHtml(curGeoLabel())}」：只投给所选地区访客，每次曝光含 +${cfg.geoExtra} 盏（多选不叠加）。</b>`
    : '';
  const feeNoteFull = `${feeNote}${geoFootNote}`;
  return `
      <div class="calc-est">${wallet ? '计费方式' : '预计花费'}</div>
      <div class="calc-price">${wallet ? `<b>${wUnit}</b><span>盏 / 次曝光</span>` : `<b>${price}</b><span>灯火</span>`}</div>
      <div class="calc-balance${enough ? '' : ' is-low'}">${wallet ? `当前余额 <b>${bal}</b> 灯火 · 每次有效曝光扣 ${wUnit} 盏` : `投放后余额 <b>${left}</b> 灯火${enough ? '' : ` · 还差 ${price - bal} 盏`}`}</div>
      <p class="calc-fee">${feeNoteFull}</p>
      <button type="button" class="btn-primary calc-go${soon ? ' is-soon' : ''}" id="redeemGo"${noSlot || noWork || (!soon && (!enough || (blocked && !canReplace))) ? ' disabled' : ''}>
        ${noSlot ? '先选投放位置'
          : soon ? `${cfg.pendingLabel || '内测中'} · 暂未开放`
          : noWork ? '先提交作品'
          : blocked ? (canReplace ? '替换为这件' : (wallet ? '你已有作品在展示 / 排队' : '该位置你已在投 / 排队'))
          : !enough ? (wallet ? `余额不足 ${wUnit} 盏` : `还差 ${price - bal} 灯火`)
          : occupied ? (wallet ? '开始点亮' : `排队预约 · 花 ${price} 灯火`) : (wallet ? '开始点亮' : '开始投放')}
      </button>
      <div class="calc-go-sub">${noSlot ? '选好位置后这里显示次数与天数'
        : wallet ? '按曝光扣费 · 最多展示 24 小时'
        : cfg.flat ? '点亮一天 · 期间不限曝光 · 到期自动下架'
        : `${clicks > 0 ? `${clicks} 次点击 · ${redeemSel.ext ? '外链' : '站内'}` : `${views} 次曝光`} · 投 ${redeemSel.days} 天${cfg.geoExtra ? ` · 定点 ${escapeHtml(curGeoLabel())}` : ''}`}</div>`;
}

// 现金直购：微信虚拟支付只能在小程序内拉起，网页这端只展示同一批套餐与价格，
// 不放假的「付款」按钮；点「看小程序码」打开站内那张码，扫码进小程序「推荐」页付款。
function xpaySectionHtml() {
  const d = xpayData;
  // 灯火包（kind=lamp）单独走「灯火包」区（lampPackSectionHtml），这里只留曝光/投放套餐
  // d 可能是 null（/api/xpay/goods 拉失败时前端会把 xpayData 置空），取 goods 前先兜一层
  const packs = ((d && d.goods) || []).filter(g => g.kind !== 'lamp').map(g => `
    <div class="xp-pack">
      <span class="xp-name">${escapeHtml(g.name)}</span>
      <span class="xp-price">¥${((g.priceFen || 0) / 100).toFixed(2)}${(g.bonusPoints || 0) > 0 ? `<i class="xp-bonus">送 ${g.bonusPoints} 盏</i>` : ''}</span>
    </div>`).join('');
  if (!packs) return '';
  return `
    <div class="redeem-sec xp-sec">
      <div class="redeem-sec-head">现金直购 <span>与小程序同一批套餐 · 支付在小程序里完成</span></div>
      <div class="xp-packs">${packs}</div>
      <p class="xp-tip">微信的虚拟支付只能在小程序内拉起，网页这边不收钱。用微信扫小程序码，进「我的 → 推荐」就能看到同样的四档，选一件自己的作品付款后立刻开始展示。</p>
      <p class="xp-tip lp-legal">灯火与曝光套餐均为站内虚拟道具，不可提现、不可转让；除平台原因外不退款。推广返现的现金收益是另一笔账，满 ¥5 可走独立提现流程，与灯火无关。</p>
      <button type="button" class="btn-primary xp-go" id="xpayGoMini">看小程序码 ›</button>
    </div>`;
}

// 灯火包（2026-11-23）：小程序道具直购站内灯火。微信虚拟支付没有网页下单口，
// 网页这端只做展示 + 出一张带参数的小程序码，付款在手机里完成、这边轮询到账。
// 2026-12-10 改版：PC 首屏也要像小程序一样说清「为什么买、每盏多少钱、省多少」，
// 单价/省幅全部按服务端 lamps + priceFen 现算，徽标只按真实最低单价给，不写死档位。
// 2026-12-29：灯火小铺可用「我的余额」（充值 + 邀请返佣 + 鸡腿）直接买灯火包
let lampBalance = null;
function lampPackSectionHtml() {
  const lamps = ((xpayData && xpayData.goods) || []).filter(g => g && g.kind === 'lamp')
    .slice().sort((a, b) => (Number(a.priceFen) || 0) - (Number(b.priceFen) || 0));
  if (!lamps.length) return '';
  const balFen = lampBalance ? (Number(lampBalance.balanceFen) || 0) : 0;
  // 2026-12-24 英文面（站长定）：灯火小铺整块按语言出文案；英文时国际卡 tab 排第一并默认选中。
  const enUi = /^\/en(\/|$)/.test(location.pathname) || !!(window.ZMI18n && window.ZMI18n.isEn && window.ZMI18n.isEn());
  // 英文包名与 Waffo 付款页（waffo-pay.js EN_PACK）保持同一套叫法
  const EN_PACK_NAME = { starter: 'Trial Pack', standard: 'Standard Pack', premium: 'Pro Pack', exclusive: 'Ultimate Pack' };
  const EN_PACK_DESC = {
    starter: '100 lanterns for ¥1 — try it out first',
    standard: '1,000 lanterns for ¥6 — enough for a full promotion run',
    premium: '10,000 lanterns for ¥30 — go full power',
    exclusive: '50,000 lanterns for ¥100 — the top-tier stock-up'
  };
  // 「标准包 · 1000 灯火」里后半截不许从中间断：断成「1000 灯 / 火」很难看，
  // 数字连同「灯火」两个字绑在一块，整体换行只发生在「·」后面。
  const nameHtml = (n) => {
    const s = escapeHtml(String(n || ''));
    const m = s.match(enUi ? /^(.*?)(\d[\d,]*\s*lanterns)$/ : /^(.*?)(\d[\d,]*\s*灯火)$/);
    return m ? `${m[1]}<b class="lp-num">${m[2]}</b>` : s;
  };
  // 服务端 desc 已带「X 元 N 盏灯火」，卡片再重复一遍很啰嗦；只剥这个前缀，别动文案。
  const tidy = (d) => String(d || '').replace(/^\s*\d+(?:\.\d+)?\s*元\s*[\d,]+\s*盏灯火\s*[，,]?\s*/, '') || String(d || '');
  const comma = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const units = lamps.map(g => (Number(g.lamps) > 0 ? (Number(g.priceFen) || 0) / Number(g.lamps) : 0));
  const baseUnit = units.length ? units[0] : 0;
  const minUnit = Math.min.apply(null, units.filter(n => n > 0).concat([Infinity]));
  const badgeById = enUi
    ? { starter: 'Try it', standard: 'Just right', premium: 'Stock up', exclusive: 'Best value' }
    : { starter: '先试试', standard: '刚好够', premium: '多囤点', exclusive: '一次备足' };
  const aliOn = !!(alipayData && alipayData.enabled);
  const wfOn = !!(waffoData && waffoData.enabled);
  // 国际卡档位价（USD）：waffoData 按 ?currency=USD 拉，与 Waffo 收银台实际扣款一致
  const wfMap = {};
  ((waffoData && waffoData.goods) || []).forEach(g => { if (g && g.id) wfMap[g.id] = g; });
  const usdOf = (g) => {
    const w = wfMap[g.id];
    const t = w ? String(w.amountText || '') : '';
    return /^\d+(\.\d{1,2})?$/.test(t) ? t : '';
  };
  const usdUnits = lamps.map(g => {
    const t = usdOf(g);
    return (t && Number(g.lamps) > 0) ? (Number(t) / Number(g.lamps)) : 0;
  });
  const usdBase = usdUnits.length ? usdUnits[0] : 0;
  const cards = lamps.map((g, i) => {
    const pid = encodeURIComponent(g.id);
    const unit = units[i];
    const unitYuan = unit / 100;
    const savePct = (baseUnit > 0 && unit > 0 && i > 0) ? Math.round((1 - unit / baseUnit) * 100) : 0;
    const badge = (minUnit !== Infinity && unit > 0 && unit === minUnit && lamps.length > 1) ? (enUi ? 'Best unit price' : '单盏最低') : (badgeById[g.id] || '');
    // 国际卡（2026-12-24）：卡片下方开 tab 切付款方式，国际卡单独一档、按美元标价
    const usd = usdOf(g);
    const uUnit = usdUnits[i];
    const uSave = (usdBase > 0 && uUnit > 0 && i > 0) ? Math.round((1 - uUnit / usdBase) * 100) : 0;
    const domPrice = `¥${((Number(g.priceFen) || 0) / 100).toFixed(2)}`;
    const intlPrice = usd ? `$${usd}` : domPrice;
    const unitSfx = enUi ? '/lantern' : '/盏';
    const intlUnit = usd ? `$${uUnit > 0 ? uUnit.toFixed(4) : '0.0000'}${unitSfx}` : `¥${unitYuan > 0 ? unitYuan.toFixed(3) : '0.000'}${unitSfx}`;
    const intlSave = usd ? uSave : savePct;
    const wfHref = wfOn ? zmUrl('/waffo/pay?product=' + pid + (usd ? '&currency=USD' : '')) : '';
    const packTitle = enUi ? `${EN_PACK_NAME[g.id] || g.name} · ${comma(Number(g.lamps) || 0)} lanterns` : g.name;
    const packDesc = enUi ? (EN_PACK_DESC[g.id] || tidy(g.desc)) : tidy(g.desc);
    const lampsWord = enUi ? 'lanterns' : '盏灯火';
    const saveWord = p => (enUi ? `Save ${p}% vs first pack` : `比首档省 ${p}%`);
    return `
    <div class="lp-card">
      <div class="lp-card-top">
        <img class="lp-icon" src="/lamp-packs/${pid}.png" alt="" loading="lazy" />
        <div class="lp-card-id">
          <span class="lp-name">${nameHtml(packTitle)}</span>
          ${badge ? `<span class="lp-badge">${badge}</span>` : ''}
        </div>
        <span class="lp-price lp-only-dom">${domPrice}</span>
        ${wfOn ? `<span class="lp-price lp-only-intl">${intlPrice}</span>` : ''}
      </div>
      <div class="lp-meta lp-only-dom">
        <span class="lp-lamps">${comma(Number(g.lamps) || 0)} ${lampsWord}</span>
        <span class="lp-unit">¥${unitYuan > 0 ? unitYuan.toFixed(3) : '0.000'}${unitSfx}</span>
        ${savePct > 0 ? `<span class="lp-save">${saveWord(savePct)}</span>` : ''}
      </div>
      ${wfOn ? `<div class="lp-meta lp-only-intl">
        <span class="lp-lamps">${comma(Number(g.lamps) || 0)} ${lampsWord}</span>
        <span class="lp-unit">${intlUnit}</span>
        ${intlSave > 0 ? `<span class="lp-save">${saveWord(intlSave)}</span>` : ''}
      </div>` : ''}
      <p class="lp-desc">${escapeHtml(packDesc)}</p>
      <div class="lp-acts lp-only-dom">
        <button type="button" class="btn-primary lp-buy" data-product="${pid}">${enUi ? 'WeChat QR ›' : '微信扫码 ›'}</button>
        ${aliOn ? `<a class="lp-ali" href="/alipay/pay?product=${pid}" target="_blank" rel="noopener noreferrer">${enUi ? 'Pay with Alipay ›' : '支付宝付款 ›'}</a>` : ''}
      </div>
      ${wfOn ? `<div class="lp-acts lp-only-intl"><a class="lp-wf" href="${wfHref}" target="_blank" rel="noopener noreferrer">${enUi ? 'Pay by card ›' : '国际卡付款 ›'}</a></div>` : ''}
      ${lampBalance ? `<div class="lp-acts lp-bal-row">
        <button type="button" class="lp-bal-pay${balFen >= (Number(g.priceFen) || 0) ? '' : ' is-short'}" data-bal-product="${pid}"${balFen >= (Number(g.priceFen) || 0) ? '' : ' disabled'}>${balFen >= (Number(g.priceFen) || 0)
          ? (enUi ? `Pay ¥${((Number(g.priceFen) || 0) / 100).toFixed(2)} with balance (¥${(balFen / 100).toFixed(2)} available)` : `用余额付款 ¥${((Number(g.priceFen) || 0) / 100).toFixed(2)}（余额 ¥${(balFen / 100).toFixed(2)}）`)
          : (enUi ? `Balance ¥${(balFen / 100).toFixed(2)} — not enough, top up first` : `余额 ¥${(balFen / 100).toFixed(2)}，不足可先充值`)}</button>
      </div>` : ''}
    </div>`;
  }).join('');
  const cashBal = lampBalance
    ? (enUi ? ` · <a href="/wallet" data-nav>My balance ¥${((Number(lampBalance.balanceFen) || 0) / 100).toFixed(2)}</a>` : ` · <a href="/wallet" data-nav>我的余额 ¥${((Number(lampBalance.balanceFen) || 0) / 100).toFixed(2)}</a>`)
    : '';
  const bal = (state.user && (Number(state.user.points) > 0 || lampBalance))
    ? (enUi
      ? `<span class="lp-bal">Balance <b>${comma(Number(state.user.points) || 0)}</b> lanterns · <a href="/tasks" target="_blank" rel="noopener noreferrer">How to earn lanterns ›</a>${cashBal}</span>`
      : `<span class="lp-bal">当前 <b>${comma(Number(state.user.points) || 0)}</b> 盏 · <a href="/tasks" target="_blank" rel="noopener noreferrer">灯火怎么来 ›</a>${cashBal}</span>`)
    : '';
  const domTip = enUi
    ? (aliOn
      ? 'WeChat Pay: scan the QR code on your phone. Alipay opens a new window straight to that pack\'s checkout. Both charge the same price for the same lanterns, and this page updates automatically once payment completes.'
      : 'WeChat virtual payments can only be started on a phone: tapping "WeChat QR" shows a Mini Program QR code; scanning it with WeChat picks this pack automatically. Lanterns go straight to your site balance — keep this page open and you will be notified when they arrive.')
    : (aliOn
      ? '微信支付请在手机上扫码付款；支付宝付款会新开窗口直接打开这个档位的收银台。两边都是同一个价、同一批灯火，付款后这页会自动提示到账。'
      : '微信的虚拟支付只能在手机里拉起：点「微信扫码」出一张带参数的小程序码，微信扫码后自动选中这个包付款，灯火直接进你的站内账户——电脑这页别关，到账自动提示。');
  // 2026-12-24 站长：付款方式切换挪到最上面（横幅上方）；英文面国际卡排第一并默认选中，中文面微信/支付宝在前
  const tabDom = `<button type="button" class="lp-tab${enUi ? '' : ' is-on'}" data-lp-tab="dom" role="tab" aria-selected="${enUi ? 'false' : 'true'}">${enUi ? 'WeChat / Alipay' : '微信 / 支付宝'}</button>`;
  const tabIntl = `<button type="button" class="lp-tab${enUi ? ' is-on' : ''}" data-lp-tab="intl" role="tab" aria-selected="${enUi ? 'true' : 'false'}">${enUi ? 'International card · USD' : '国际卡 · USD'}</button>`;
  const tabsHtml = wfOn ? `<div class="lp-tabs" role="tablist" aria-label="${enUi ? 'Payment method' : '付款方式'}">${enUi ? tabIntl + tabDom : tabDom + tabIntl}</div>` : '';
  return `
    <div class="redeem-sec lp-sec${enUi && wfOn ? ' lp-mode-intl' : ''}" id="lampPackSection">
      ${tabsHtml}
      <div class="lp-hero">
        <div class="lp-hero-copy">
          <span class="lp-kicker">${enUi ? 'Lamp Shop · Site-wide' : '灯火小铺 · 站内通用'}</span>
          <h3>${enUi ? 'Light up works you love' : '点亮喜欢的作品'}</h3>
          <p>${enUi ? 'Promote works, tip makers and unlock paid content — lanterns arrive instantly after payment.' : '投推荐位、送作品、解锁付费内容都能用；付款后灯火立刻到账。'}</p>
        </div>
        ${bal}
      </div>
      <div class="lp-head-row"><span class="lp-head-t">${enUi ? 'Choose a lantern pack' : '挑一包灯火'}</span><span class="lp-head-s">${enUi ? 'More lanterns, better value' : '越往后，每盏越划算'}</span></div>
      <div class="lp-cards">${cards}</div>
      <p class="lp-tip lp-only-dom">${domTip}</p>
      ${wfOn ? `<p class="lp-tip lp-only-intl">${enUi ? 'International cards are processed by Waffo\'s hosted checkout (Visa / Mastercard / Apple Pay / Google Pay) and priced in USD. "Pay by card" opens a new window straight to that pack\'s checkout; lanterns are credited automatically after payment — the same lanterns as the CNY packs.' : '国际卡走 Waffo 托管收银台（Visa / Mastercard / Apple Pay / Google Pay），按美元（USD）计价；点「国际卡付款」会新开窗口直接打开这个档位的收银台，付款后灯火自动到账，与人民币档位是同一批灯火。'}</p>` : ''}
      <p class="lp-tip lp-legal">${enUi ? 'Lanterns are virtual in-site items: no cash-out, no transfer, non-refundable except for platform errors. Cash rebates from referrals are a separate balance, withdrawable once you reach ¥5, and unrelated to lanterns.' : '灯火为站内虚拟道具，不可提现、不可转让；除平台原因外不退款。推广返现的现金收益是另一笔账，满 ¥5 可走独立提现流程，与灯火无关。'}</p>
      <p class="lp-tip lp-price-link"><a href="${zmUrl('/pricing')}" style="color:var(--primary);font-weight:600;text-decoration:none">${enUi ? 'See full pricing, billing cycle and included benefits ›' : '完整定价、计费周期与包含权益说明 ›'}</a></p>
    </div>`;
}

// 灯火包付款方式 tab：国内（微信 / 支付宝）↔ 国际卡（Waffo，USD 价与标价同步切）。
// 只在 wfOn 时出现；默认态由渲染时给的 is-on / lp-mode-intl 决定（中文国内、英文国际卡）。
function bindLampTabs(root) {
  if (!root || !root.querySelector) return;
  const sec = (root.matches && root.matches('.lp-sec')) ? root : root.querySelector('.lp-sec');
  if (!sec) return;
  const tabs = Array.prototype.slice.call(sec.querySelectorAll('.lp-tab'));
  tabs.forEach(t => {
    t.onclick = () => {
      const intl = t.getAttribute('data-lp-tab') === 'intl';
      sec.classList.toggle('lp-mode-intl', intl);
      tabs.forEach(x => {
        const on = x === t;
        x.classList.toggle('is-on', on);
        x.setAttribute('aria-selected', on ? 'true' : 'false');
      });
    };
  });
}

// 灯火包扫码弹层：样式借现成的 .qr-zoom，状态行自己管理。轮询模式与微信扫码登录一致。
let lampScanTimer = null;
let lampBuyEl = null;
function stopLampScanPoll() {
  if (lampScanTimer) { clearInterval(lampScanTimer); lampScanTimer = null; }
}
function closeLampBuy() {
  stopLampScanPoll();
  if (!lampBuyEl) return;
  lampBuyEl.remove(); lampBuyEl = null;
  unlockScroll();
  document.removeEventListener('keydown', lampBuyEsc);
}
function lampBuyEsc(e) { if (e.key === 'Escape') closeLampBuy(); }
async function openLampScanBuy(productId) {
  closeLampBuy();
  // 骨架卡上写清楚是哪一档，别让人对着一个没有来由的转圈猜
  const goods = (xpayData && Array.isArray(xpayData.goods)) ? xpayData.goods : [];
  const hit = goods.find(g => g.id === decodeURIComponent(productId || ''));
  const label = hit ? hit.name : '这个灯火包';
  const box = document.createElement('div');
  box.className = 'qr-zoom lampbuy';
  box.innerHTML = `<div class="qr-zoom-card lampbuy-card">
      <button type="button" class="lpbuy-close" title="关闭" aria-label="关闭">✕</button>
      <div class="lpbuy-qrwrap">
        <div class="lpbuy-skel">
          <span class="spin"></span>
          <span class="lpbuy-skel-title">正在生成小程序码</span>
          <span class="lpbuy-skel-sub">首次生成约 2 秒，马上就好</span>
        </div>
        <img class="lpbuy-qr" alt="灯火包小程序码" />
        <button type="button" class="lpbuy-retry" hidden>重新生成</button>
      </div>
      <p class="lpbuy-status">正在为「${escapeHtml(label)}」准备付款码…</p>
      <span class="qr-zoom-hint">微信扫码 → 手机上付款 · 这页别关，到账自动提示 · 码 5 分钟内有效</span>
    </div>`;
  box.onclick = (e) => { if (e.target === box) closeLampBuy(); };
  document.body.appendChild(box);
  lampBuyEl = box;
  lockScroll();
  document.addEventListener('keydown', lampBuyEsc);
  box.querySelector('.lpbuy-close').onclick = closeLampBuy;
  const retry = box.querySelector('.lpbuy-retry');
  retry.onclick = () => openLampScanBuy(productId);
  const img = box.querySelector('.lpbuy-qr');
  const qrwrap = box.querySelector('.lpbuy-qrwrap');
  const status = box.querySelector('.lpbuy-status');
  // 慢网络也给句话，别让「正在生成」一直挂在那一秒的文案上
  const slowTimer = setTimeout(() => {
    if (!qrwrap.classList.contains('is-ready') && !qrwrap.classList.contains('is-err'))
      status.textContent = '网络有点慢，付款码还在生成，稍等一下…';
  }, 6000);
  let ticket = '';
  try {
    const r = await fetch('/api/xpay/scanbuy/start', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ productId })
    });
    const d = await r.json();
    if (!r.ok || !d.qr) throw new Error(d.error || '生成二维码失败');
    ticket = d.ticket;
    img.onload = () => {
      clearTimeout(slowTimer);
      qrwrap.classList.add('is-ready');
      status.textContent = '微信扫一扫 · 手机付款后这里自动到账';
    };
    img.onerror = () => {
      clearTimeout(slowTimer);
      qrwrap.classList.add('is-err');
      status.textContent = '二维码加载失败，点下面的按钮重试';
      retry.hidden = false;
    };
    img.src = d.qr;
  } catch (e) {
    clearTimeout(slowTimer);
    qrwrap.classList.add('is-err');
    status.textContent = e.message || '生成二维码失败，请稍后再试';
    retry.hidden = false;
    return;
  }
  const t0 = Date.now();
  lampScanTimer = setInterval(async () => {
    try {
      const r = await fetch('/api/xpay/scanbuy/poll/' + encodeURIComponent(ticket), { cache: 'no-store' });
      const s = await r.json();
      if (s.status === 'ok') {
        closeLampBuy();
        showToast(`灯火包已到账：+${s.lamps} 盏灯火`);
        if (typeof s.points === 'number') refreshPointsUI(s.points);
        if (redeemData && typeof s.points === 'number') redeemData.points = s.points;
        // 2026-12-10：在独立的灯火小铺页到账后就地重绘余额；投放页仍刷 redeemBody（余额/待兑换区）。
        if (zmPath() === '/lamp-shop') renderLampShopBody();
        else loadRedeemPanel();
        return;
      }
      if (s.status === 'expired' || Date.now() - t0 > 320000) {
        stopLampScanPoll();
        status.textContent = '二维码已过期，重新点「扫码买」再试';
        return;
      }
    } catch { /* 单次轮询失败不终止，下一轮继续 */ }
  }, 2500);
}

// 灯火小铺独立页（/lamp-shop，2026-12-10 从 /promote 拆出）：只买灯火，复用上面同一套
// 扫码/支付宝/到账逻辑。商品接口（xpay/alipay 的 goods）对游客返回空，所以游客态给登录引导；
// 登录后才拉商品、渲染 lampPackSectionHtml 那张卡。renderLampShopBody 也供到账后就地刷新。
async function loadLampShop() {
  const body = $('lampShopBody');
  if (!body) return;
  if (!state.user) {
    const enUi = /^\/en(\/|$)/.test(location.pathname) || !!(window.ZMI18n && window.ZMI18n.isEn && window.ZMI18n.isEn());
    body.innerHTML = `
      <div class="redeem-hero" style="display:block">
        ${enUi
          ? '<p class="rh-tip" style="min-width:0">Lanterns are site-wide tokens: use them to <b>promote works, tip makers and unlock paid content</b>. They arrive instantly after WeChat Pay or Alipay payment.<br />Sign in to see the lantern packs on sale.</p>'
          : '<p class="rh-tip" style="min-width:0">灯火是站内通用道具：<b>投推荐位、送作品、解锁付费内容</b>都能用，微信扫码或支付宝付款后立刻到账。<br />登录后就能看到在售的灯火包。</p>'}
        <div class="rh-links" style="text-align:left"><button type="button" class="btn-primary" id="lampShopLoginBtn">${enUi ? 'Sign in' : '先登录'}</button></div>
      </div>`;
    const lb = $('lampShopLoginBtn');
    if (lb) lb.onclick = () => openAuth('login');
    return;
  }
  body.innerHTML = '<div class="stats-loading">加载中…</div>';
  const xpayP = fetch('/api/xpay/goods', { cache: 'no-store' })
    .then(r => r.json()).then(d => { xpayData = d; return d; })
    .catch(() => { xpayData = null; return null; });
  const aliP = fetch('/api/alipay/goods', { cache: 'no-store' })
    .then(r => r.json()).catch(() => null);
  const wfP = fetch('/api/waffo/goods?currency=USD', { cache: 'no-store' })
    .then(r => r.json()).catch(() => null);
  // 2026-12-29：统一余额（充值 + 返佣 + 鸡腿），灯火小铺可选用余额直接买灯火包
  const wbP = fetch('/api/me/wallet', { cache: 'no-store' })
    .then(r => r.json()).catch(() => null);
  const [, ali, wf, wb] = await Promise.all([xpayP, aliP, wfP, wbP]);
  alipayData = ali;
  waffoData = wf;
  lampBalance = wb && wb.ok ? (wb.balance || null) : null;
  renderLampShopBody();
}

// 用现有 xpayData/alipayData 画灯火小铺正文；到账后 refreshPointsUI 已更新余额，重绘即生效。
function renderLampShopBody() {
  const body = $('lampShopBody');
  if (!body || !state.user) return;
  const section = lampPackSectionHtml();
  if (!section) {
    const enUi = /^\/en(\/|$)/.test(location.pathname) || !!(window.ZMI18n && window.ZMI18n.isEn && window.ZMI18n.isEn());
    body.innerHTML = `<div class="stats-loading">${enUi ? 'Lantern packs are not on sale yet — please check back soon' : '灯火包暂时没开放，稍后再来看看'}</div>`;
    return;
  }
  body.innerHTML = section;
  bindLampTabs(body);
  // 只绑真正带 data-product 的扫码按钮：投放页那个「去购买灯火」入口也是 lp-buy 外观，
  // 但它是跳 /lamp-shop 的链接，不能当扫码按钮劫持（2026-12-10 灯火页拆出）。
  body.querySelectorAll('.lp-buy[data-product]').forEach(btn => {
    btn.onclick = () => openLampScanBuy(btn.dataset.product);
  });
  // 2026-12-29：用「我的余额」直接买灯火包（余额够才可点）
  body.querySelectorAll('.lp-bal-pay[data-bal-product]').forEach(btn => {
    btn.onclick = () => buyLampWithBalance(btn.dataset.balProduct, btn);
  });
}

// 用余额买灯火包：POST /api/me/wallet/buy-lamps → 原子扣余额（充值→返佣→鸡腿）+ 加灯火
async function buyLampWithBalance(productId, btn) {
  if (!state.user) { openAuth('login'); return; }
  const enUi = /^\/en(\/|$)/.test(location.pathname) || !!(window.ZMI18n && window.ZMI18n.isEn && window.ZMI18n.isEn());
  const label = btn ? btn.textContent : '';
  if (btn) { btn.disabled = true; btn.textContent = enUi ? 'Paying with balance…' : '正在用余额支付…'; }
  try {
    const r = await fetch('/api/me/wallet/buy-lamps', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ productId: decodeURIComponent(productId || '') }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d || !d.ok) {
      showToast((d && d.error) || (enUi ? 'Balance payment failed, please retry.' : '余额支付失败，请重试'), undefined, 'warn');
      if (btn) { btn.disabled = false; btn.textContent = label; }
      return;
    }
    if (d.balance) lampBalance = d.balance;
    if (typeof d.points === 'number') {
      refreshPointsUI(d.points);
      if (redeemData) redeemData.points = d.points;
    }
    showToast(enUi
      ? `Paid with balance: +${d.lamps} lanterns · balance ¥${(Number(d.balance && d.balance.balanceFen || 0) / 100).toFixed(2)}`
      : `余额支付成功：+${d.lamps} 盏灯火 · 余额剩 ¥${(Number(d.balance && d.balance.balanceFen || 0) / 100).toFixed(2)}`);
    if (zmPath() === '/lamp-shop') loadLampShop();
    else renderLampShopBody();
  } catch (e) {
    showToast(enUi ? 'Network error, please retry.' : '网络异常，请稍后重试');
    if (btn) { btn.disabled = false; btn.textContent = label; }
  }
}

// 推荐面板入口：各处按钮统一跳独立页面 /promote。
// 未登录也直接进：/promote 未登录态自带「登录后才能投放 + 先登录」引导和投放效果榜，
// 让游客先看得到推荐效果再决定要不要登录；弹窗拦在前面反而把效果榜挡住了。
function openRedeem() {
  navigate('/promote');
}

// 位置差价说明按配置实时取，别在文案里写死数字（调价后文案不会说谎）。
// 2026-12-01 rank 拆分后售卖位变多：直接取全价位里最高/最低两档对比讲「位置差价」，不再点名某个位。
// 2026-12-02 抽成共用函数：算价卡与 FAQ「为什么值」一问都要讲这句，避免两处口径分叉。
function redeemPriceNote(slots) {
  const priceOf = s => s && Number.isFinite(Number(s.showPoints)) ? Number(s.showPoints) : 0;
  const saleSlots = (Array.isArray(slots) ? slots : []).filter(s => priceOf(s) > 0);
  const priceHi = saleSlots.reduce((m, s) => !m || priceOf(s) > priceOf(m) ? s : m, null);
  const priceLo = saleSlots.reduce((m, s) => !m || priceOf(s) < priceOf(m) ? s : m, null);
  return (priceHi && priceLo && priceHi !== priceLo && priceOf(priceHi) !== priceOf(priceLo))
    ? `位置价格不同：${priceHi.name} ${priceOf(priceHi)} 盏/次曝光，${priceLo.name} ${priceOf(priceLo)} 盏/次曝光——位置越靠前、同屏同时可见的条数越多，曝光越值钱，贵的那部分换的就是位置。`
    : '';
}

// 页首问答（2026-11-30 起）：未登录的 /promote 也要先看到「值不值、怎么拿灯火、怎么扣」，
// 再决定要不要登录。此前这段只写在 renderRedeem() 登录态里，游客页留了一块空白。
// 2026-12-02 站长把原来页面下方那张「为什么值」折叠卡整块并进来做第四问，同时删掉跳转句；
// guest 参数保留但不再控制内容（调用处不动），游客态也能看到完整口径。
function redeemFaqHtml(guest = false) {
  const ckSched = (state.user && state.user.checkin && Array.isArray(state.user.checkin.schedule) && state.user.checkin.schedule.length)
    ? state.user.checkin.schedule : [5, 10, 20, 25, 30, 5, 5];
  const ckDays = ckSched.length;
  const ckSum = ckSched.reduce((a, b) => a + b, 0);
  // 「为什么值」第四问里两处动态口径：最多在投条数走服务端配置、位置差价按当前价位现算。
  // 游客页 redeemData 可能还没拉到，给个保守兜底，别让文案出现 undefined。
  const maxActive = (redeemData && Number(redeemData.maxActive)) || 5;
  const faqPriceNote = redeemPriceNote(redeemData && redeemData.slots);
  return `
    <div class="redeem-faq">
      <!-- 2026-11-16 站长定调：讲「为什么有推荐位」立意（鼓励还在往前推的作者）放第一问，规则类问题排后面。
           2026-12-07 站长：弹窗打开时第一问默认展开（details open），省一次点击，其余仍收起。 -->
      <details class="rfq-item" open>
        <summary>为什么开发这个推荐功能？</summary>
        <div class="rfq-a">
          <p>为了让还在认真往前走的产品被看见。投放的位置<b>最长挂 14 天就会自动下架</b>，谁也不能买断一个坑——榜上永远是最近还在往前推的作品，新东西永远有位置。</p>
          <p>愿意把作品放上全站人流量最大的位置，本身就说明这位作者<b>认可自己的产品、还想继续把它打磨得更好</b>。这个位置，就是给这样的人留的。</p>
          <p>投完发现点击率不太理想？先别急着加量：那多半说明作品页还有能改的地方——回头<b>打磨打磨体验</b>，或者想想<b>有没有更好的新点子</b>。灯火一直在你账上，改好了随时带着更好的作品再来。</p>
        </div>
      </details>
      <details class="rfq-item">
        <summary>怎么获得灯火？</summary>
        <div class="rfq-a">
          <p>最省事的是<b>每天签到</b>：网页右上角「签到」、小程序「我的」页的签到卡，点一下就行，${ckDays} 天一共 <b>${ckSum} 盏</b>。断一天就从第 1 天重新开始，已经拿到的不倒扣。</p>
          <p>最快的一招是<b>把作品分享给朋友</b>：好友通过你的分享链接访问 <b>+1 盏</b>、<b>扫码打开 +5 盏</b>（每人每天只计一次）、注册 <b>+100 盏</b>。</p>
          <div class="rh-share-row"><span>一条分享链接就够：</span><button type="button" class="rh-share-btn" id="shareMyWork"><span class="ico">${ic('share')}</span> 去分享作品</button></div>
          <p>投稿过审也有奖励（首件最多 +200 盏、之后每件 +50 盏），老账号绑定微信一次性 +300 盏。</p>
          <div class="rh-share-row"><span>拿到活动兑换码：</span><button type="button" class="rh-share-btn" id="faqGiftCode"><span class="ico">${ic('ticket')}</span> 去兑换灯火</button></div>
        </div>
      </details>
      <details class="rfq-item">
        <summary>怎么扣灯火、能不能退？</summary>
        <div class="rfq-a">
          <p><b>曝光包</b>按「被看到」扣，用完自动下线；点开的人只计数、不另收费。没投完的随时能撤，剩下的按原价退回。位置都在真实访客每天经过的地方，先投一小档试试水，看数据再加量。</p>
          <p>一件作品可以同时投几个位置，<b>每个位置单独计</b>：同一个人先在首页看到、点进详情又看到，就是两笔，各扣各自那一单——两块位置确实都露了面，不是同一笔重复收。同一笔投放哪怕在几个展示面都出现，同一个人一天也仍只扣一次。</p>
        </div>
      </details>
      <!-- 2026-12-02 站长：原页面下方那张「为什么值」折叠卡整块并进问答，账号首次看就完整，
           不用再点「看完整说明」跳转。六条口径 + 一句话总结原样搬过来。 -->
      <details class="rfq-item rfq-value">
        <summary>为什么值？只有真人真的看见了，才花你一盏灯火。</summary>
        <div class="rfq-a">
          <ul class="rv-list">
            <li><b>看见才算，没看见不收。</b>作品卡要真的滚进屏幕、露出一半以上，才记一次。这一步由浏览器自带的 IntersectionObserver（可见性检测）盯着：挂在页面底部没滑到、轮播里还没轮到它，都不计数、也不扣灯火。</li>
            <li><b>同一个人不重复收。</b>同一个访客一天只计一次（登录按账号、未登录按 IP），反复刷新、来回翻都不重复扣；超过当天上限后作品照常展示，但不再扣灯火，换来的次数只会被更多不同的人消耗。</li>
            <li><b>自己看自己不收。</b>你打开自己的作品不消耗灯火，正在看的这件作品也不会在详情页里给自己推自己。</li>
            <li><b>没用完能退。</b>额度用完自动下线；没投完随时可以撤下，剩下的按原价退回灯火，一分不差。投放期限到期还没投完，也会自动下线并退回。</li>
            <li><b>只在推荐卡上算。</b>只有带「推荐」角标的那张卡被看到、被点开才扣灯火。作品在「最新」「最热」「随便逛逛」里被正常浏览、点开、点赞收藏，都不扣你的灯火；投放也不会改变这几处的排序——不会让作品插队、也不会给它加分，那几处只按作品自己收到的赞、收藏、评论和真实访问排。</li>
            <li><b>按位置各算各的。</b>一件作品同时投首页第一格和详情页，是两个位置：同一个人先在首页看到一次、点进详情又看到一次，就是两笔，各扣各自那一单。反过来，同一笔投放还可能在榜单页和酒馆、或在「随便逛逛」里多露一次面，同一个人一天仍只扣 1 次——露得多不会重复收。</li>
          </ul>
          <p>一次买好、按次扣减，投放期间不再额外扣灯火；额度用完只计数、不再计费。每人同时最多 ${maxActive} 条在投（网页和小程序共用这个名额），同一件作品在同一个位置只能挂一条；花了多少、退多少都会列出来。${faqPriceNote}</p>
          <p><b>一句话：灯火只花在「被真人看见」上，不为没人看的位置买单。</b></p>
        </div>
      </details>
    </div>`;
}

// /promote 页面的内容加载：拉兑换位、作品、我的投放，再整版渲染。
// 投放效果榜并行拉：登没登录都展示——激励正是要给还没投过的人看
async function loadRedeemPanel() {
  const body = $('redeemBody');
  if (!body) return;
  const boardP = fetch('/api/promo/board?days=30', { cache: 'no-store' })
    .then(r => r.json())
    .then(b => { promoBoardData = b; return b; })
    .catch(() => { promoBoardData = null; return null; });
  if (!state.user) {
    const board = await boardP;
    body.classList.remove('has-sticky-preview');   // 游客页没有预览轨，别继承上一屏的常驻两栏
    body.innerHTML = `
      <div class="redeem-topline">
        <span class="rt-bal">先看真实成绩，再决定要不要投</span>
        <button type="button" class="rh-link" id="promoBoardLink">查看投放效果 →</button>
      </div>
      <div class="redeem-hero" style="display:block">
        <p class="rh-tip" style="min-width:0">登录后才能投放：选一件自己的作品，用灯火换首页第一格、榜单、专区页这些位置上的曝光。<br />还没灯火？<b>注册送 100 盏</b>，签到、分享和开源作品的 star 也能攒。</p>
        <div class="rh-links" style="text-align:left"><button type="button" class="btn-primary" id="promoteLoginBtn">先登录</button></div>
      </div>` + redeemFaqHtml(true) + promoBoardHtml(board) + promoMerchantsHtml();
    const lb = $('promoteLoginBtn');
    if (lb) lb.onclick = () => openAuth('login');
    // 游客也能点问答里的两个按钮：都先弹登录，别让他对着「先提交一件作品」的提示发懵
    const smb = $('shareMyWork');
    if (smb) smb.onclick = () => openAuth('login');
    const fgc = $('faqGiftCode');
    if (fgc) fgc.onclick = () => openGiftCode();   // openGiftCode 内部已有未登录转登录
    // 2026-12-02 站长改：别让游客为了看效果滚到底，弹窗里就是同一份榜单
    const pbl = $('promoBoardLink');
    if (pbl) pbl.onclick = openPromoBoardModal;
    bindPromoBoard(body, 'login');
    return;
  }
  body.classList.remove('has-sticky-preview');
  body.innerHTML = '<div class="stats-loading">加载中…</div>';
  try {
    // 榜单和面板一起等齐再渲染：renderRedeem 重绘频繁，榜单数据没到手就画会漏掉，等下次重绘才能补上
    // 现金直购与兑换选项并行拉；拉不到 / 没开通就当不存在，绝不拖慢灯火主流程
    const xpayP = fetch('/api/xpay/goods', { cache: 'no-store' })
      .then(r => r.json())
      .then(d => { xpayData = d; return d; })
      .catch(() => { xpayData = null; return null; });
    // 支付宝入口：服务端没配好会回 enabled:false，灯火包区就不露这一颗按钮
    const aliP = fetch('/api/alipay/goods', { cache: 'no-store' })
      .then(r => r.json())
      .catch(() => null);
    // Waffo 国际收款入口：同一个开关逻辑（2026-12-21）
    const wfP = fetch('/api/waffo/goods?currency=USD', { cache: 'no-store' })
      .then(r => r.json())
      .catch(() => null);
    const [res, , , ali, wf] = await Promise.all([fetch('/api/redeem/options', { cache: 'no-store' }), boardP, xpayP, aliP, wfP]);
    alipayData = ali;
    waffoData = wf;
    redeemData = await res.json();
  } catch {
    body.classList.remove('has-sticky-preview');
    body.innerHTML = '<div class="stats-loading">加载失败，请稍后重试</div>';
    return;
  }
  renderRedeem();
}

// 投放效果榜（/promote 页首）：近 30 天用灯火投放的作品，曝光 / 点击 / 点击率各排前 7。
// 2026-12-01 站长：5 名太少扩到 7 名；服务端 PROMO_BOARD_TOP_N 同步改，空榜兜底标签也别漏。
// 数据来自 /api/promo/board（后台 redeem-overview 同一本账）；三张榜都没数据就不渲染，不占地方。
// 2026-11-13：加了「点击率」榜——前两张榜比的都是量（谁买得多），只有点击率这栏小预算也能上，
// 衡量的是封面标题吸不吸引人。三栏并排会把每行压到读不出作者名（手机更糟），所以改成 tab 切着看。
// 数字口径（2026-11-14 改）：曝光与点击率都走「人次 PV」，跟后台「投放单」页同一本账——
// 两边各显示一个同名指标却差一倍，是站长最容易当成 bug 报上来的事。扣费口径（计费曝光）
// 只在样本门槛和「怎么选」的换算里用，不对外露。详见服务端 promoBoardOf。
// 投放效果榜底部「查看效果」（2026-12-03 站长）：按位置列出真实展示页入口。
// 每个位新开标签页带 ?adspot=<key> 落地，目标页按 key 把该位在投的广告卡圈红、滚动定位；
// 小程序位网页上看不到，改成在下方直接加载直达码（复用 loadPeekQr / MINI_PEEK_TIPS）。
// 只列灯火自助投放的在售位（REDEEM_SLOTS 口径）；商业广告位不走这里。
const ADSPOT_WEB_SLOTS = [
  { key: 'spotlight', name: '梦友推荐 · 点亮一天', path: '/' },
  { key: 'list-first', name: '首页 · 第一格', path: '/' },
  { key: 'hero', name: '首屏叠层卡', path: '/' },
  { key: 'rank-side', name: '榜单 · 右栏', path: '/rank' },
  { key: 'bar-side', name: '酒馆 · 右栏', path: '/bar' },
  { key: 'cr-side', name: '造梦者书架 · 右栏', path: '/creators' },
  { key: 'topics-side', name: '合集 · 右栏', path: '/topics' },   // 2026-12-24 新位，2 盏档
  { key: 'bar-post', name: '酒馆帖子 · 右栏', path: '' },        // 具体帖子，点开时取一条
  { key: 'discover-first', name: '专区页 · 第一格', path: '/discover' },
  // 2026-12-21 极简版「随便看看」第一格：极简版页面不认 adspot 圈框，开 /lite 自己看第一格自荐卡（openAdspotPreview 特判）
  { key: 'lite-first', name: '极简版 · 随便看看第一格', path: '/lite' },
  { key: 'discover-lamp', name: '一盏 · 专区第二排', path: '/discover' },
  { key: 'detail', name: '作品详情页 · 右栏', path: '' },       // 具体作品，点开时挑一件
  { key: 'random-web', name: '随机落点 · 七个网页端面', path: '/rank' },
  // 2026-12-07 每日之星右栏自荐位（当晚由三固定位合成一位、并加入随机位轮换面）：
  // SSR 页自己按 ?adspot= 圈卡，不走 app.js 那套
  { key: 'stars-promo', name: '每日之星 · 右栏自荐', path: '/stars' },
  // 2026-12-03 页脚徽章位开放投放后补进预览表：全站每页都有这个槽位，随便开一页就能圈
  { key: 'footer-badge', name: '页脚 · 徽章位', path: '/' },
  // 2026-12-09 站头横幅位：SSR 直出在每页最顶端，开首页就能圈到（没人投时提示显示的是站内公告）
  { key: 'top-banner', name: '站头横幅', path: '/' }
];
const ADSPOT_MINI_SLOTS = [
  { key: 'mini-home-first', name: '小程序 · 首页第一格' },
  { key: 'mini-bar', name: '小程序 · 酒馆' },
  { key: 'mini-detail', name: '小程序 · 详情页' },
  { key: 'mini-rank-line', name: '小程序 · 榜单一行' },
  { key: 'mini-feat-line', name: '小程序 · 发现一行' }
];
function adspotListHtml() {
  const web = ADSPOT_WEB_SLOTS.map(s => `
    <button type="button" class="pbs-chip" data-adspot="${escapeHtml(s.key)}" title="新开页面，红框圈出这一位正在投的广告">
      <b>${escapeHtml(s.name)}</b><span>查看效果 ↗</span>
    </button>`).join('');
  const mini = ADSPOT_MINI_SLOTS.map(s => `
    <div class="pbs-mini-item">
      <b>${escapeHtml(s.name)}</b>
      <div class="mpk-block pbs-mini-qr" data-slotqr="${s.key}">
        <div class="mpk-qr">
          <span class="mpk-skel"><span class="spin"></span><span>正在生成小程序码…</span></span>
          <img alt="小程序码" />
        </div>
        <p class="mpk-cap"></p>
      </div>
    </div>`).join('');
  return `
    <div class="pb-spots">
      <div class="pbs-head"><b>看看你的广告出现在哪</b><small>点一下新开页面，红框圈出这一位正在投的广告；小程序位在下面扫码看</small></div>
      <div class="pbs-grid">${web}</div>
      <div class="pbs-mini"><div class="pbs-mini-t">小程序位 · 扫码看真实位置</div><div class="pbs-mini-grid">${mini}</div></div>
    </div>`;
}

// 落地页地址：多数位有固定页面；帖子/详情位要先取一条真实实体，否则页面里没有这个广告槽。
async function openAdspotPreview(slot) {
  let path = '';
  if (slot === 'lite-first') {
    // 极简版页面没有 adspot 圈框逻辑，直接开极简版首页让作者自己看第一格自荐卡（2026-12-21）
    // 2026-12-22：电脑访问 /lite 会被 nginx 302 回主站，带 ?pc=0 才放行（预览/验收都要在电脑上看）；lite 页只认 hash，query 不影响路由
    window.open('/lite?pc=0', '_blank', 'noopener');
    return;
  }
  if (slot === 'bar-post') {
    try {
      const d = await (await fetch('/api/bar/posts?limit=1', { cache: 'no-store' })).json();
      const id = d.items && d.items[0] && d.items[0].id;
      if (id) path = '/bar/' + encodeURIComponent(id);
    } catch { /* 取不到帖子就别开一个空槽页 */ }
    if (!path) { showToast('暂时取不到帖子，稍后再试', undefined, 'err'); return; }
  } else if (slot === 'detail') {
    // 挑一件「不是详情位在投广告自己的作品」——同一件作品不给自己的广告打广告（见 renderAdSlot）
    const promoted = new Set((ADS || []).filter(a => adMatchesSlot(a, 'detail')).map(a => a.workId));
    const feat = (BOOT && BOOT.featured) || [];
    const pick = feat.find(w => w.id && !promoted.has(w.id));
    if (pick) path = '/w/' + encodeURIComponent(pick.id);
    else {
      const a = (ADS || []).find(x => adMatchesSlot(x, 'detail') && x.workId);
      if (a) path = '/w/' + encodeURIComponent(a.workId);
    }
    if (!path) { showToast('暂时取不到作品，稍后再试', undefined, 'err'); return; }
  } else {
    const s = ADSPOT_WEB_SLOTS.find(x => x.key === slot);
    path = s ? s.path : '';
  }
  if (!path) { showToast('这个位子暂时没有预览页面', undefined, 'err'); return; }
  window.open(path + (path.indexOf('?') >= 0 ? '&' : '?') + 'adspot=' + encodeURIComponent(slot), '_blank', 'noopener');
}

function promoBoardHtml(b, boardId = 'promoBoard') {
  if (!b) return '';
  const lists = { shows: b.shows, clicks: b.clicks, ctrs: b.ctrs };
  const countOf = k => (Array.isArray(lists[k]) ? lists[k].length : 0);
  // 总账条（2026-11-14）：近 N 天全部投放的曝光 / 点击 / 点击率——后台同款数据摆到明面上，
  // 数字本身就是最有说服力的推广文案。pv 为 0 说明窗口内一次投放都没跑，不渲染免得摆零。
  const t = b.totals && b.totals.pv > 0 ? b.totals : null;
  if (!countOf('shows') && !countOf('clicks') && !countOf('ctrs') && !t) return '';
  const days = b.days || 7;
  const minBill = b.minBill || 30;
  const fmt = n => (n || 0).toLocaleString('en-US');
  // 全站近 N 日 PV / UV（服务端 siteVisitWindowOf，网页端口径）：榜头参照；老接口没这字段就不显示
  const site = b.siteVisits && b.siteVisits.pv > 0 ? b.siteVisits : null;
  // 总账条：曝光 / 点击 / 点击率 / 触达人数各一格，手机上两行换行排。
  // 点击率的分母就是同一行的曝光数，口径跟「怎么选」的打平点一致（都换算到人次尺子）。
  const totalsHtml = t ? `
      <div class="pb-totals">
        <span class="pb-tot"><i>${fmt(t.pv)}</i><small>次曝光</small></span>
        <span class="pb-tot"><i>${fmt(t.clicks)}</i><small>次点击</small></span>
        ${t.ctr ? `<span class="pb-tot"><i>${t.ctr}%</i><small>点击率</small></span>` : ''}
        ${t.people ? `<span class="pb-tot"><i>${fmt(t.people)}</i><small>位访客</small></span>` : ''}
        <small class="pb-tot-note">近 ${days} 天所有投放加起来的成绩。如果点击率一直上不去，不妨回头想想：这个方向是不是真的适合大众，产品本身还能怎么改。</small>
      </div>` : '';
  // 点击率只在样本够（bill ≥ minBill）时才挂在行上展示——点击榜按点击数排，会把「8 曝光 8 点击 = 100%」
  // 这种小样本行带进来（2026-11-13 knovum 实例），不设门槛的话「怎么选」的打平点对照就被假百分比污染
  const ctrShown = x => x.ctr && x.bill >= minBill ? `点击率 ${x.ctr}%` : '';
  // 曝光榜只写「点击率 6.8%」看不出分子，把点击次数一起带上，读者能自己对上 32 / 472
  const ctrWithHits = x => x.ctr && x.bill >= minBill ? `${fmt(x.clicks)} 次点击（${x.ctr}%）` : '';
  // 三张榜的数字、单位、副标题各不相同，收在一张表里，免得三处各写一遍
  const SPEC = {
    shows: {
      label: '曝光最多', unit: '次曝光',
      num: x => fmt(x.pv),
      meta: x => [x.author, x.people ? `${x.people} 人看到` : '', ctrWithHits(x)].filter(Boolean).join(' · '),
      note: '1 次曝光 = 作品被一位访客看到一次，同一个人一天看几次就计几次；旁边的人数是背后不同的访客，一个人看好几次也只算 1 个。'
    },
    clicks: {
      label: '点击最多', unit: '次点击',
      num: x => fmt(x.clicks),
      // 带上曝光数：点击率才有分母可对，不然「点击率 6.8%」是 6.8% of what
      meta: x => [x.author, `${fmt(x.pv)} 次曝光`, ctrShown(x)].filter(Boolean).join(' · '),
      note: '1 次点击 = 有人真的点开了作品，同一个人的连续点击只算 1 次；点击率 = 点击 ÷ 曝光。'
    },
    ctrs: {
      label: '点击率最高', unit: '点击率',
      num: x => `${x.ctr}%`,
      meta: x => [x.author, `${x.clicks} 次点击 / ${x.pv} 次曝光`].filter(Boolean).join(' · '),
      // 榜面只显示最高的 7 件，容易让人觉得「点击率都 10%+」；补一句全体中位数当参照，
      // 数据来自服务端 ctrMedian（全部曝光满 minBill 的作品，含 0 点击的），样本不够就不写
      note: `曝光满 ${minBill} 次的作品才入榜，样本太小的百分比不算数`
        + (b.ctrMedian != null && b.ctrMedianN >= 2 ? `；全部 ${b.ctrMedianN} 件已投作品里，正中间那件是 ${b.ctrMedian}%（一半比它高）` : '')
    }
  };
  const rows = key => {
    const list = lists[key] || [], sp = SPEC[key];
    if (!list.length) {
      return `<div class="pb-empty">${key === 'ctrs'
        ? `还没有曝光满 ${minBill} 次的作品，够数就上榜`
        : `近 ${days} 天还没有数据，空位等你来占`}</div>`;
    }
    return list.map((x, i) => `
        <div class="pb-row${i < 3 ? ' is-podium' : ''}" data-goto-w="${escapeHtml(x.workId || '')}" title="点开看这件作品">
          ${i < 3
            ? `<span class="pb-medal pb-medal-${['gold', 'silver', 'bronze'][i]}" title="第 ${i + 1} 名"><span class="ico">${ic('medal')}</span></span>`
            : `<span class="pb-rank">${i + 1}</span>`}
          ${x.thumb ? `<img class="pb-thumb" src="${escapeHtml(x.thumb)}" alt="" loading="lazy" />` : '<span class="pb-thumb is-noimg">无图</span>'}
          <span class="pb-info">
            <b class="pb-title">${escapeHtml(x.title || '未命名作品')}${x.active ? '<i class="pb-live">在投</i>' : ''}</b>
            <small class="pb-meta">${escapeHtml(sp.meta(x))}</small>
          </span>
          <span class="pb-num"><i>${sp.num(x)}</i><small>${sp.unit}</small></span>
        </div>`).join('');
  };
  const KEYS = ['shows', 'clicks', 'ctrs'];
  // 2026-12-01：标签上的名额跟服务端一致改成 7；空榜时也显示 7，别再露出旧数字。
  const tabs = KEYS.map((k, i) => `<button type="button" class="pb-tab${i === 0 ? ' is-on' : ''}" role="tab" aria-selected="${i === 0}" data-pbtab="${k}">${SPEC[k].label} ${countOf(k) || 7}</button>`).join('');
  const panes = KEYS.map((k, i) => `
        <div class="pb-col pb-pane${i === 0 ? ' is-on' : ''}" role="tabpanel" data-pbpane="${k}">
          ${SPEC[k].note ? `<div class="pb-note">${SPEC[k].note}</div>` : ''}${rows(k)}
        </div>`).join('');
  return `
    <div class="promo-board" id="${boardId}">
      <div class="pb-head">
        <span class="pb-head-t"><span class="ico">${ic('rank')}</span> 投放效果榜 · 近 ${days} 天</span>
        <!-- 2026-12-17 站长：原「只算别人看的」太含糊，容易让人以为算的是作品在全站的自然浏览；
             写成「近 N 天 + 别人 + 在推广位」三要素，读者一眼知道分母只来自广告位曝光 -->
        <small>真实数据，只算近 ${days} 天别人在推广位看到的</small>
        <!-- 2026-12-24 站长：榜头补「最近 30 日本站 PV / UV」当全站参照——投放曝光只算推广位，
             旁边给个站内总访问量，才看得出推荐位在全站流量里占多大盘。与页脚「访问数据」同口径（网页端）。 -->
        ${site ? (growEnUi()
          ? `<small class="pb-site" title="Site-wide web visits in the last ${days} days: PV ${fmt(site.pv)} / UV ${fmt(site.uv)} (same definition as footer stats, unique visitors; Mini Program excluded)">Site · last ${days} days PV <b>${fmt(site.pv)}</b> · UV <b>${fmt(site.uv)}</b></small>`
          : `<small class="pb-site" title="全站近 ${days} 天网页端访问：PV ${fmt(site.pv)} 次 / UV ${fmt(site.uv)} 人（与页脚访问数据同口径，按访客去重；不含小程序）">本站近 ${days} 天 PV <b>${fmt(site.pv)}</b> · UV <b>${fmt(site.uv)}</b></small>`) : ''}
        <!-- 2026-11-16 站长要求：这块像上面两条一样加个 QA。标题行只留一句短的，
             口径说明全部折进 summary，展开才看——榜头别摆一大段灰字 -->
        <details class="pb-qa">
          <summary>这个榜怎么算的？</summary>
          <div class="pb-qa-a">
            <p>近 ${days} 天里用灯火投过位的作品，按投放带来的真实效果排成三张榜：<b>曝光最多</b>、<b>点击最多</b>、<b>点击率最高</b>。三张切着看，每张榜下面写着这一榜的口径。</p>
            <p>数字<b>只算近 ${days} 天别人在推广位上的曝光与点击</b>——作者本人预览、自点不算，机器爬虫不算，作品在站内自然流量（首页、榜单、搜索等）里的浏览也不计入；<b>访客按人去重</b>，一个人看多少次都只算 1 个访客。点击率 = 点击 ÷ 曝光，<b>曝光满 ${minBill} 次才参与排名</b>，样本太小的百分比不算数。</p>
          </div>
        </details>
      </div>
      ${totalsHtml}
      <div class="pb-tabs" role="tablist" aria-label="投放效果榜分类">${tabs}</div>
      <div class="pb-panes">${panes}</div>
      <div class="pb-foot">每一条都是花灯火投出来的。<a href="javascript:void(0)" data-board-join>我也要投 →</a></div>
      ${adspotListHtml()}
    </div>`;
}

// 榜单行点开作品详情；tab 切换三张榜；底部「我也要投」：未登录弹登录，已登录回到算价卡
// 2026-12-02 弹窗里也要用这套绑定，选择器从 id 改成 class，免得两处榜单同 id 串台。
function bindPromoBoard(scope, joinMode) {
  scope.querySelectorAll('.promo-board [data-goto-w]').forEach(el => {
    el.onclick = () => { if (el.dataset.gotoW) openWork(el.dataset.gotoW); };
  });
  // tab 只在当前这块榜里切，别用全局选择器——/promote 页登录态变化时会整块重渲染，旧节点可能还挂着
  const tabs = scope.querySelectorAll('.promo-board .pb-tab');
  const panes = scope.querySelectorAll('.promo-board .pb-pane');
  tabs.forEach(t => {
    t.onclick = () => {
      tabs.forEach(o => {
        const on = o === t;
        o.classList.toggle('is-on', on);
        o.setAttribute('aria-selected', on ? 'true' : 'false');
      });
      panes.forEach(p => p.classList.toggle('is-on', p.dataset.pbpane === t.dataset.pbtab));
    };
  });
  // 榜底部「查看效果」：网页位新开页面带 adspot 参数；小程序位顺手把预览码加载出来
  scope.querySelectorAll('.promo-board [data-adspot]').forEach(el => {
    el.onclick = () => openAdspotPreview(el.dataset.adspot);
  });
  scope.querySelectorAll('.promo-board .pbs-mini-qr').forEach(block => {
    loadPeekQr(block, block.dataset.slotqr, '', false);
  });
  const join = scope.querySelector('.promo-board [data-board-join]');
  if (join) join.onclick = () => {
    if (joinMode === 'login') { openAuth('login'); return; }
    if (joinMode === 'top') {
      // 弹窗里的「我也要投」：收掉弹窗回到算价卡，别把人丢在折叠区里
      hideModal(promoBoardModal);
      const card = document.querySelector('.calc-card');
      if (card) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    const sec = document.querySelector('#redeemBody .redeem-sec');
    if (sec) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
}

// 2026-12-02 站长：顶部「查看投放效果」和算价卡旁的按钮都改成弹窗，别为了看成绩滚到页底。
// 榜单内容与页内那份同源（loadRedeemPanel 拉好的 promoBoardData），tab / 口径 / 点作品行为复用
// bindPromoBoard，不另写一套；弹窗懒建一次，反复开关不会堆 DOM。
let promoBoardModal = null;
function openPromoBoardModal() {
  if (!promoBoardModal) {
    promoBoardModal = document.createElement('div');
    promoBoardModal.id = 'promoBoardModal';
    promoBoardModal.className = 'modal-mask';
    promoBoardModal.style.display = 'none';
    promoBoardModal.innerHTML = `
      <div class="modal modal-promo-board">
        <div class="modal-head">
          <h2 id="promoBoardModalTitle">近期投放效果</h2>
          <button type="button" class="close-btn" title="关闭">✕</button>
        </div>
        <div class="mpb-body"></div>
      </div>`;
    document.body.appendChild(promoBoardModal);
    promoBoardModal.querySelector('.close-btn').onclick = () => hideModal(promoBoardModal);
    bindMaskClose(promoBoardModal, () => hideModal(promoBoardModal));
  }
  const box = promoBoardModal.querySelector('.mpb-body');
  box.innerHTML = promoBoardHtml(promoBoardData, 'promoBoardModalBoard')
    || '<div class="pb-empty">近 30 天还没有投放数据，等你来占第一个位置</div>';
  // 2026-12-24 站长：弹窗里「本站近 30 天 PV / UV」别悬在副标题行最右，挪到标题「近期投放效果」后面
  // （字体沿用 .pb-site 小灰数字加粗；页内 /promote 那份没有弹窗大标题，仍留在榜头右侧）
  const head = promoBoardModal.querySelector('.modal-head');
  const oldSite = head.querySelector('.pb-site');
  if (oldSite) oldSite.remove();
  const siteEl = box.querySelector('.pb-site');
  if (siteEl) head.appendChild(siteEl);
  showModal(promoBoardModal);
  bindPromoBoard(box, state.user ? 'top' : 'login');
}

// 2026-12-02 站长：FAQ 从页底折叠区挪到页首入口。内容仍是同一份 redeemFaqHtml()，
// 每次打开现画一次（签到档位等文案跟着当前账号走），三个动作也跟页内同一套函数。
let promoFaqModal = null;
function openPromoFaqModal() {
  if (!promoFaqModal) {
    promoFaqModal = document.createElement('div');
    promoFaqModal.id = 'promoFaqModal';
    promoFaqModal.className = 'modal-mask';
    promoFaqModal.style.display = 'none';
    promoFaqModal.innerHTML = `
      <div class="modal modal-promo-faq">
        <div class="modal-head">
          <h2>常见问题</h2>
          <button type="button" class="close-btn" title="关闭">✕</button>
        </div>
        <div class="pmf-body"></div>
      </div>`;
    document.body.appendChild(promoFaqModal);
    promoFaqModal.querySelector('.close-btn').onclick = () => hideModal(promoFaqModal);
    bindMaskClose(promoFaqModal, () => hideModal(promoFaqModal));
  }
  const box = promoFaqModal.querySelector('.pmf-body');
  box.innerHTML = redeemFaqHtml();
  const smb = box.querySelector('#shareMyWork');
  if (smb) smb.onclick = openSharePick;
  const fgc = box.querySelector('#faqGiftCode');
  if (fgc) fgc.onclick = () => openGiftCode();
  showModal(promoFaqModal);
}

// 2026-12-02 站长：主页「我的投放」只铺前 5 条，多出来的点「更多」进弹窗翻页。
// 卡片渲染器放在模块级：弹窗与页内必须长得一模一样，改一处就同时生效。
const MINE_PAGE_SIZE = 5;
let mineItemRenderer = () => '';
let promoMineModal = null;
let promoMinePage = 1;
function openPromoMineModal(page = 1) {
  const all = (redeemData && Array.isArray(redeemData.mine)) ? redeemData.mine : [];
  const pages = Math.max(1, Math.ceil(all.length / MINE_PAGE_SIZE));
  promoMinePage = Math.max(1, Math.min(page, pages));
  if (!promoMineModal) {
    promoMineModal = document.createElement('div');
    promoMineModal.id = 'promoMineModal';
    promoMineModal.className = 'modal-mask';
    promoMineModal.style.display = 'none';
    promoMineModal.innerHTML = `
      <div class="modal modal-promo-mine">
        <div class="modal-head">
          <h2>${growEnUi() ? 'My campaigns (total <span class="pm-total">0</span>)' : '我的投放（共 <span class="pm-total">0</span> 条）'}</h2>
          <button type="button" class="close-btn" title="关闭">✕</button>
        </div>
        <div class="pmm-body"></div>
      </div>`;
    document.body.appendChild(promoMineModal);
    promoMineModal.querySelector('.close-btn').onclick = () => hideModal(promoMineModal);
    bindMaskClose(promoMineModal, () => hideModal(promoMineModal));
  }
  promoMineModal.querySelector('.pm-total').textContent = all.length;
  const box = promoMineModal.querySelector('.pmm-body');
  const start = (promoMinePage - 1) * MINE_PAGE_SIZE;
  const pager = pages > 1 ? `
    <div class="pm-pager">
      <button type="button" data-pm-page="${promoMinePage - 1}"${promoMinePage === 1 ? ' disabled' : ''}>上一页</button>
      ${Array.from({ length: pages }, (_, i) => `<button type="button" class="${i + 1 === promoMinePage ? 'is-on' : ''}" data-pm-page="${i + 1}">${i + 1}</button>`).join('')}
      <button type="button" data-pm-page="${promoMinePage + 1}"${promoMinePage === pages ? ' disabled' : ''}>下一页</button>
      <span>第 ${promoMinePage} / ${pages} 页</span>
    </div>` : '';
  box.innerHTML = `<div class="redeem-list">${all.slice(start, start + MINE_PAGE_SIZE).map(mineItemRenderer).join('')}</div>${pager}`;
  box.querySelectorAll('[data-rcancel]').forEach(el => {
    el.onclick = () => cancelRedeem(el.dataset.rcancel, () => {
      const left = ((redeemData && redeemData.mine) || []).length;
      openPromoMineModal(Math.min(promoMinePage, Math.max(1, Math.ceil(left / MINE_PAGE_SIZE))));
    });
  });
  box.querySelectorAll('[data-rpeek]').forEach(el => {
    el.onclick = () => { hideModal(promoMineModal); peekRedeem(el.dataset.rpeek, el.dataset.rwork); };
  });
  box.querySelectorAll('[data-pm-page]').forEach(el => {
    el.onclick = () => {
      const p = parseInt(el.dataset.pmPage, 10);
      if (p >= 1 && p <= pages && p !== promoMinePage) openPromoMineModal(p);
    };
  });
  showModal(promoMineModal);
}

function renderRedeem() {
  const body = $('redeemBody');
  const d = redeemData;
  if (!body || !d) return;
  const allSlots = Array.isArray(d.slots) ? d.slots : [];
  const works = Array.isArray(d.works) ? d.works : [];
  const mine = Array.isArray(d.mine) ? d.mine : [];
  // 2026-12-21：形态准入位（极简版·随便看看第一格，只收 iOS / Android）——当前选中作品形态不符就不摆出来，
  // 跟下单校验同源（redeemSlotView 下发 allowedTypes，服务端 createRedeemCore 硬拦）
  const selWForSlots = works.find(w => w.id === redeemSel.workId);
  const selTypesForSlots = selWForSlots ? (Array.isArray(selWForSlots.types) && selWForSlots.types.length ? selWForSlots.types : (selWForSlots.type ? [selWForSlots.type] : [])) : [];
  // 一次归一化：作品 → 位置 → 套餐模式 → 去向。所有互斥关系都在这里收口
  const cfg = normalizeRedeemSel();
  const mode = redeemMode();
  const plan = redeemPlan();
  // 2026-12-22 投放方式：按曝光只列非固定位，按位置固定只列 fixedPack 位（归一化后 redeemSel.plan 已定）
  const slots = allSlots.filter(s => (plan === 'fixed' ? !!s.fixedPack : !s.fixedPack)
    && (!(Array.isArray(s.allowedTypes) && s.allowedTypes.length) || s.allowedTypes.some(t => selTypesForSlots.includes(t))));
  // 定点投放（2026-12-22）：当前选中地区（可多选，并集）+ 每曝光加价（仅按曝光 · 曝光包可用；多选不叠加）
  const geoData = redeemGeoData();
  const geoItemsSel = plan === 'exposure' && mode === 'view' ? curGeoItems() : [];
  const geoLabel = geoItemsSel.map(it => it.label).join('、');
  const hasGeo = geoItemsSel.length > 0;
  const geoExtra = cfg.geoExtra || 0;   // 已含在 curSlotCfg().showPoints 里；原始单价 = showPoints - geoExtra
  // 2026-12-07 站长：位置不默认选中。未选时（slot 为空）第 3/4 步与右栏合计都换成「先选位置」提示，
  // 下单按钮置灰——避免拿第一个位的价格冒充当前选择，误导用户。
  const noSlot = !redeemSel.slot;
  const selWork = works.find(w => w.id === redeemSel.workId) || null;
  const selLinks = curRedeemLinks();
  const noWork = !works.length;
  const cp = cfg.clickPoints || 2;
  const extCp = cfg.extClickPoints || cp * 2;
  const unitDisc = packDiscountOf(cfg);
  // 包段位是多档（一周/一个月），这里只报「按次扣费」的单价，具体哪档天数在下面档位按钮上选。
  const showUnit = cfg.fixedPack
    ? `${cfg.showPoints || 1} 盏 / 次曝光`
    : unitPriceText(cfg.showPoints, cfg.showViews);
  // 预览示意图里填上真实选中的作品：用户买之前就能看到自己的广告长什么样
  // 独占位已经有人在投：这一单只能排队。买之前把「要等谁、等多久」摆在明面上
  const occupied = (!!cfg.exclusive || cfg.capacity > 1) && !!cfg.occupied && !cfg.occupiedMine;
  const myQueuedHere = mine.some(r => r.slot === cfg.key && r.status === 'queued');
  const myActiveHere = mine.some(r => r.slot === cfg.key && r.status === 'active');
  const blocked = (!!cfg.exclusive || cfg.capacity > 1) && (myQueuedHere || myActiveHere);

  const worksHtml = noWork
    ? `<div class="redeem-empty">你还没有上线中的作品。推荐位只能推自己的作品——先提交一件，通过后就能投放。</div>`
    : `<div class="redeem-works">${works.map(w => `
        <button type="button" class="redeem-work${w.id === redeemSel.workId ? ' is-on' : ''}" data-rwork="${escapeHtml(w.id)}">
          ${w.thumb ? `<img src="${escapeHtml(w.thumb)}" alt="" loading="lazy" />` : '<span class="rw-noimg">无图</span>'}
          <span class="rw-title">${escapeHtml(w.title)}</span>
          ${w.id === redeemSel.workId ? '<span class="rw-check">✓</span>' : ''}
        </button>`).join('')}</div>`;

  // 位置卡：可点切换。独占位把占用情况和队列人数写在卡里，用户不必自己猜。
  // 按「投给哪一端的人」分组：作品是手机形态（Android / iOS / 小程序）时，把手机端的位排到前面并标一句
  // 「建议优先」；两端的位置都照常渲染、照常可买——只给建议，不锁死任何位置。
  const formFit = workFormFit(selWork);
  const prefPlat = formFit && formFit.family !== 'both' ? formFit.family : '';
  const groupOrder = prefPlat === 'mini' ? ['mini', 'web'] : ['web', 'mini'];
  // 独占位空着时的提示语：不同位说法不一样。老文案写死「上首页第一格」，
  // 站头横幅（2026-12-09 改独占）沿用会指错地方，所以按位给一句。
  const EXCL_FREE_HINT = {
    'top-banner': '现在空着，买到就挂在站头最顶端（全站每页都能看到）'
  };
  const slotCardHtml = s => {
    const on = s.key === redeemSel.slot;
    const busy = !!s.exclusive && !!s.occupied && !s.occupiedMine;
    const soon = slotIsPending(s);   // 小程序位：审核期先展示，买不了
    // 刚发布的作品买「首页第一格」：位置本来就被自己的新作品占着，先在卡里说清楚（下单前还会再确认一次）
    const fresh = freshWarnOf(s, selWork);
    const disc = packDiscountOf(s);
    // 小程序位保留原来的扫码入口；网页位卡片上的「看效果 ↗」2026-12-03 站长又让去掉，
    // 所以卡片标题这里不再挂那枚按钮（算价卡里的同名入口先留着）。都不误触选位。
    const peekHtml = s.platform === 'mini'
      ? `<span class="rs-peek" data-slotqr="${escapeHtml(s.key)}" role="button" title="小程序里的页面网页上看不到：点开出一张码，扫码直达这个页面，亲眼看看你的广告长什么样、在哪儿">查看投放效果 ›</span>`
      : '';
    return `<button type="button" class="redeem-slot${on ? ' is-on' : ''}${soon ? ' is-soon' : ''}${disc ? ' has-disc' : ''}" data-rslot="${escapeHtml(s.key)}">
        <span class="rs-main"><b>${escapeHtml(s.name)}${s.exclusive ? '<i class="rs-exclusive">独占</i>' : ''}${soon ? '<i class="rs-soon">内测中</i>' : ''}${peekHtml}</b>
          <small>${escapeHtml(s.where || '')}</small>
          ${s.note ? `<small class="rs-note">${escapeHtml(s.note)}</small>` : ''}
          ${!s.exclusive && s.activeCount > 0 ? `<small class="rs-busy">在投 ${s.activeCount} 条 · ${s.onePerView ? '每次进页面随机展示一条，浏览期间不换' : '上后大家一起随机轮展'}</small>` : ''}
          ${!s.exclusive && !(s.activeCount > 0) ? '<small class="rs-free">现在还没有人在投，你上就是第一条</small>' : ''}
          ${fresh ? `<small class="rs-fresh"><span class="ico">${ic('warn')}</span> 这件刚发布 ${Math.max(1, Math.round(fresh.ageHours))} 小时，本来就排在第一屏，投这里买到的主要是角标</small>` : ''}
          ${busy ? `<small class="rs-busy">当前在投：${escapeHtml(s.occupiedBy || '其他作品')}${s.freeAt ? ` · 最迟 ${redeemDate(s.freeAt)} 空出` : ''}${s.queueLen ? ` · 已排 ${s.queueLen} 位` : ''}</small>`
            : (s.exclusive && !soon ? `<small class="rs-free">${EXCL_FREE_HINT[s.key] || '现在空着，买到就能上首页第一格'}</small>` : '')}
        </span>
        <span class="rs-price">${s.fixedPack
          ? `<small>${(s.packDays || []).length ? '一周 / 一个月两档' : `${s.defaultDays || 30} 天包段`}</small>${(s.showPacks || []).map((v, i) => `${v}<i>盏</i> = ${Math.round(v / (s.showViews || 1) * (s.showPoints || 1))} 次曝光 · ${packDayOf(s, i)} 天`).join(' · ')}${discBadgeHtml(disc)}${disc ? `<span class="zm-was">原价 ${disc.orig} 盏起</span>` : ''}`
          : `<small>曝光单价</small>${s.showPoints}<i>盏 / ${(s.showViews || 1) === 1 ? '次曝光' : `${s.showViews} 次曝光`}</i>`}</span>
      </button>`;
  };
  const slotsHtml = `<div class="redeem-slots">${groupOrder.map(k => {
    const list = slots.filter(s => platOfSlot(s) === k);
    if (!list.length) return '';
    const meta = SLOT_GROUPS[k];
    const rec = prefPlat === k;
    // 小程序分组：给一个「预览效果」的出口——打开当前选中作品的手机端体验页（/mini/:id），
    // 里面有直达小程序详情页的小程序码，投之前就能亲眼看到访客扫了码会落到哪儿。
    // /mini/:id 收小程序和 iOS / 安卓作品（App 作品进详情页复制下载链接到手机浏览器安装），
    // 纯网页 / 桌面形态会跳回详情页，所以只有选中的是手机端作品时才出这个按钮
    const selTypes = (() => {
      if (!selWork) return [];
      return (Array.isArray(selWork.types) && selWork.types.length ? selWork.types : (selWork.type ? [selWork.type] : []))
        .map(t => String(t || '').trim());
    })();
    const isMiniWork = selTypes.includes('小程序');
    const isMobileWork = isMiniWork || selTypes.includes('iOS') || selTypes.includes('Android');
    const peek = k === 'mini' && isMobileWork
      ? `<a class="rs-peek-mini" href="/mini/${escapeHtml(selWork.id)}" target="_blank" rel="noopener" title="${isMiniWork
          ? `打开「${escapeHtml(selWork.title)}」的手机端体验页：里面有小程序码，扫码就能进小程序，亲眼看看作品详情页长什么样`
          : `打开「${escapeHtml(selWork.title)}」的手机端体验页：扫码进小程序详情页，里面有下载链接，复制到手机浏览器就能安装`}">预览${isMiniWork ? '小程序' : '手机端'}效果 →</a>`
      : '';
    return `<div class="rs-group${rec ? ' is-rec' : ''}">
        <div class="rs-group-head">
          <span class="ico">${ic(k === 'mini' ? 'mobile' : 'web')}</span><b>${meta.title}</b>
          ${rec ? '<i class="rs-rec">建议优先</i>' : (prefPlat ? '<em>也可以投</em>' : '')}
          ${peek}
          <small>${meta.hint}</small>
        </div>
        ${list.map(slotCardHtml).join('')}
      </div>`;
  }).join('')}</div>`;
  // 建议条：作品有形态就按形态把「优先投哪一端」讲明白（两端都能投，下面说得清楚）
  const adviceHtml = formFit
    ? `<div class="rs-advice"><span class="ico">${ic('sparkle')}</span><p>${promoAdviceOf(selWork)}</p></div>`
    : '';

  // ---------- 第 3 步：先定计费方式，再定档位；同一时刻只出现一组档位 ----------
  const modeHtml = `<div class="redeem-modes">
      <button type="button" class="redeem-mode${mode === 'view' ? ' is-on' : ''}" data-rmode="view">
        <b>曝光包</b><small>按「被看到」扣 · ${showUnit}</small>
      </button>
      <button type="button" class="redeem-mode${mode === 'click' ? ' is-on' : ''}" data-rmode="click">
        <b>点击包</b><small>按「被点开」扣 · 站内 ${cp} 盏/次</small>
      </button>
    </div>`;
  // 自定义数量：预设档只是快捷键，1..上限之间任意整数都能填（上限由服务端 slots[].showMax/clickMax 给）
  const showMax = cfg.showMax || Math.max(0, ...(cfg.showPacks || []));
  const clickMax = cfg.clickMax || Math.max(0, ...(cfg.clickPacks || []).filter(v => v > 0));
  const isCustomView = mode === 'view' && !(cfg.showPacks || []).includes(redeemSel.views);
  const isCustomClick = mode === 'click' && !(cfg.clickPacks || []).filter(v => v > 0).includes(redeemSel.clicks);
  const packsHtml = mode === 'view'
    ? `<div class="redeem-packs">${(cfg.showPacks || []).map((v, i) => {
        const pd = packDayOf(cfg, i);
        const disc = packDiscountOf(cfg, i);
        return `
        <button type="button" class="redeem-pack${v === redeemSel.views ? ' is-on' : ''}" data-rviews="${v}" data-rpackdays="${cfg.packDays && cfg.packDays.length ? pd : ''}">
          <b>${cfg.fixedPack ? `${v} 盏 = ${Math.round(v / (cfg.showViews || 1) * (cfg.showPoints || 1))} 次曝光 ${discBadgeHtml(disc)}` : `${v} 次曝光`}</b><small>${cfg.fixedPack ? `${pd} 天内有效` : `${Math.round(v / (cfg.showViews || 1) * (cfg.showPoints || 1))} 灯火`}${disc ? ` · 原价 ${disc.orig} 盏` : ''}</small>
        </button>`;
      }).join('')}
        ${cfg.fixedPack ? '' : `<label class="redeem-pack rp-custom${isCustomView ? ' is-on' : ''}" title="自己填次数：1-${showMax} 之间任意整数都行">
          <b><input type="number" class="rp-input" data-rqty="views" inputmode="numeric" min="1" max="${showMax}" value="${isCustomView && redeemSel.views ? redeemSel.views : ''}" placeholder="自定义" /></b>
          <small>1-${showMax} 次${isCustomView && redeemSel.views ? ` · ${Math.round(redeemSel.views / (cfg.showViews || 1) * (cfg.showPoints || 1))} 灯火` : ''}</small>
        </label>`}</div>`
    : `<div class="redeem-packs">${(cfg.clickPacks || []).filter(v => v > 0).map(v => `
        <button type="button" class="redeem-pack${v === redeemSel.clicks ? ' is-on' : ''}" data-rclicks="${v}">
          <b>${v} 次点击</b><small>${v * effClickUnit()} 灯火</small>
        </button>`).join('')}
        <label class="redeem-pack rp-custom${isCustomClick ? ' is-on' : ''}" title="自己填次数：1-${clickMax} 之间任意整数都行">
          <b><input type="number" class="rp-input" data-rqty="clicks" inputmode="numeric" min="1" max="${clickMax}" value="${isCustomClick && redeemSel.clicks ? redeemSel.clicks : ''}" placeholder="自定义" /></b>
          <small>1-${clickMax} 次${isCustomClick && redeemSel.clicks ? ` · ${redeemSel.clicks * effClickUnit()} 灯火` : ''}</small>
        </label></div>`;
  // 2026-12-22 站长：「按点击」下掉后，原「怎么选：曝光包 / 点击包哪个划算」的整块对比撤掉（已没有点击包可选）。
  const modeNote = noSlot
    ? '先在上面选好投放位置，这里再讲这一单的计费口径。'
    : (cfg.fixedPack
    ? `包段位：<b>${packTiersText(cfg)}</b> 两档可选，被看到一次扣一次；点开的人只计数、<b>不另收费</b>，去向固定为作品详情页。`
    : (mode === 'view'
    ? '曝光包：被看到一次扣一次，点开的人只计数、<b>不另收费</b>；去向固定为作品详情页。'
    : `点击包：只有被点开才扣。去向在下一步选${cfg.internalOnly ? '，这个位置只跳站内详情页' : `：站内 ${cp} 盏/次，跳产品主页 / 下载 ${extCp} 盏/次`}。`));

  // ---------- 2026-12-01 投放页收紧：作品下拉 + 位置胶囊 + 数量 + 计费 pill ----------
  // 站长拿别站一张「算一算要花多少灯火」的卡来对照，要求把原来纵向 4 步收进一张卡：
  // 左栏选作品/位置/数量/计费，右栏实时算花费和余额，一键下单。原来的 4 步细节
  // （快捷档、天数、去向、防刷、效果榜、FAQ、我的投放）没删，全挪到卡片下方的折叠区。
  // 位置胶囊继续用 data-rslot，老绑定一行不用改。
  // 2026-12-01 站长要求按灯火档位分行：1 盏 / 2 盏 / 3 盏各占一行，一眼比出贵在哪。
  // 同一行内基本保持服务端原顺序，选哪个都不插队；2026-12-02 站长圈图要求「发现·第一格」
  // 排在第三位、「作品详情页」排在第四位，只调投放页胶囊的显示顺序，服务端位表与下单口径都不动。
  // rank-top（星梦榜页头通栏）已留给商业广告，个人投放位里不再出现，也从热门列表移除。
  const HOT_SLOTS = { web: ['list-first', 'discover-first', 'rank-side'], mini: ['mini-home-first', 'mini-bar'] };
  // 2026-12-02 站长圈图：档内显示位次（1 起算），只改投放页胶囊顺序，不动服务端位表与价格。
  // 3 盏档：发现·第一格 → 第三位（两个首页位之后）；2 盏档：作品详情页 → 第四位。
  // 同日追加随机位：放在 2 盏档最前面（第 1 位），后面五个定点位依次排开，方便对比。
  // 没列到的位按服务端原顺序占位；目标位大于剩余位数量时自然落到行末。
  // detail 目标位次从 4 顺延到 5：前面插入随机位后，仍让它紧跟创作者右栏（原来的相对顺序）。
  const SLOT_ROW_POS = { 'random-web': 1, 'discover-first': 3, 'detail': 5 };
  // 固定包段位（页脚徽章位）按整包灯火分档，别混进「1 盏/次曝光」那一行。
  const slotPrice = s => s.flat ? (Number(s.flatPrice) || 0)
    : s.fixedPack ? ((s.showPacks || [])[0] || 0)
    : (Number(mode === 'view' ? s.showPoints : (s.clickPoints || s.extClickPoints || 0)) || 0);
  // 近 7 天曝光 / 点击的千分位（2026-12-14）：数字走 tabular-nums 对齐，口径由服务端 d7BySlot 给。
  const d7nf = n => (Number(n) || 0).toLocaleString('zh-CN');
  const pillOf = s => {
    const on = s.key === redeemSel.slot;
    const hot = (HOT_SLOTS[platOfSlot(s)] || []).includes(s.key);
    const busy = !!s.exclusive && !!s.occupied && !s.occupiedMine;
    const soon = slotIsPending(s);
    const actors = Number.isFinite(s.activeUsers) ? s.activeUsers : (s.activeCount || 0);
    // 2026-12-02 随机位：这些面上还跑着别人的「随机单」，标出来免得买家以为只有定点投的人。
    // 2026-12-07 起随机面从五个扩到六个（并入每日之星右栏自荐位）。
    const randomUsers = Number.isFinite(s.randomUsers) ? s.randomUsers : 0;
    const disc = packDiscountOf(s);
    // 单价跟着计费方式走：切到点击包就报点击价，别让人以为还是 3 盏/次曝光
    const priceText = s.walletBilled
      ? `${s.walletUnit || s.showPoints || 3} 盏 / 次曝光（按次扣）`
      : s.flat
      ? `${s.flatPrice || 0} 盏 / 点亮一天`
      : s.fixedPack
      ? `${packTiersText(s)}${discBadgeHtml(disc)}${disc ? `<span class="zm-was">原价 ${disc.orig} 盏起</span>` : ''}`
      : (mode === 'view'
        ? `${s.showPoints} 盏 / ${(s.showViews || 1) === 1 ? '次曝光' : `${s.showViews} 次`}`
        : `${s.clickPoints || s.extClickPoints || 0} 盏 / 次点击`);
    const qr = s.platform === 'mini' && selWork
      ? `<span class="calc-qr" data-slotqr="${escapeHtml(s.key)}" role="button" tabindex="0" title="扫码直达这个小程序页面，亲眼看看你的广告长什么样">${ic('eye', 13)}预览</span>` : '';
    // 2026-12-03 网页位「看效果 ↗」：跟左栏位置卡同款入口，投放前就能开真实页面看落点。
    // 2026-12-21 站长：梦友推荐放开，spotlight 和其它网页位一样挂 data-adspot 看真实位置
    // （首页右栏梦友推荐区，付费条圈红；当前无人投时圈出整块区域并说明）。
    const peek = s.platform !== 'mini'
      ? `<span class="calc-qr" data-adspot="${escapeHtml(s.key)}" role="button" tabindex="0" title="新开页面，红框圈出这一位在哪儿露出；当前没人投就圈出空槽说明">看效果 ↗</span>`
      : '';
    // 2026-12-15 站长：包段位原来的「日均」容易被读成整个位的总量。页脚徽章位是 3 枚并排、
    // 数字是其中 1 枚的日均；站头横幅一天只挂 1 条，走的是有记录以来的日均。两处悬停说明分开写，
    // 别再统一说成「近 7 天」（横幅账没有 7 天窗口）。
    const d7Tip = s.d7avg
      ? (s.key === 'footer-badge'
        ? '页脚 3 枚徽章并排展示；这里是其中 1 枚近 7 天的日均曝光与点击人次。'
        : '站头横幅一天只挂 1 条；这里只统计横幅实际挂载期间的日均曝光与点击，空置天数不计入。')
      : '这个位置最近 7 天的曝光与点击人次，口径与后台「各推广位数据」一致';
    const d7Label = s.d7avg ? '每个位置每天' : '近7天';
    return `<button type="button" class="calc-pill${on ? ' is-on' : ''}${soon ? ' is-soon' : ''}" data-rslot="${escapeHtml(s.key)}"${soon ? ' disabled aria-disabled="true"' : ''}${busy || soon ? ` title="${soon ? (s.pendingNote || '内测中，暂未开放') : '现在有人在投'}"` : ''}>
        <span class="cp-top">
          <b>${escapeHtml(s.name)}</b>${hot ? '<i class="calc-hot">热门</i>' : ''}${qr}${peek}
          ${on ? '<i class="cp-check" aria-hidden="true">✓</i>' : ''}
        </span>
        <small class="cp-price">${soon ? (s.pendingLabel || '内测中') : priceText}</small>
        <small class="calc-pill-actors${actors ? ' is-live' : ''}">${actors ? `${actors} 人在投` : '虚位以待'}${randomUsers ? ` · ${randomUsers} 人随机中` : ''}</small>
        <small class="calc-pill-d7" title="${d7Tip}">${d7Label} <b>${d7nf(s.d7pv)}</b> 曝光 · <b>${d7nf(s.d7clk)}</b> 点击</small>
        ${s.key === 'random-web' ? '<small class="calc-pill-random">七个 2 盏位随机落一个</small>' : ''}
        ${s.deviceTargeted ? `<small class="calc-pill-target" title="按访客设备精准投放：安卓手机访客看到 Android 作品，iPhone / iPad 访客看到 iOS 作品，小程序两端都展示；电脑访问两端 + 小程序都可能展示">安卓 / iOS 按设备精准投放</small>` : ''}
      </button>`;
  };
  const pillsHtml = groupOrder.map(k => {
    const list = slots.filter(s => platOfSlot(s) === k);
    if (!list.length) return '';
    const tiers = Array.from(new Set(list.map(slotPrice))).sort((a, b) => a - b);
    const tierRows = tiers.map(price => {
      // 按目标位次把点名的位插回去：先排未点名的位（保持服务端原顺序），
      // 再按位次从小到大插入，先插的不会把后面目标位次挤乱。
      const inTier = list.filter(s => slotPrice(s) === price);
      const tierDisc = packDiscountOf(inTier[0]);
      const row = inTier.filter(s => !(s.key in SLOT_ROW_POS));
      Object.keys(SLOT_ROW_POS)
        .filter(k => inTier.some(s => s.key === k))
        .sort((a, b) => SLOT_ROW_POS[a] - SLOT_ROW_POS[b])
        .forEach(k => row.splice(Math.min(SLOT_ROW_POS[k] - 1, row.length), 0, inTier.find(s => s.key === k)));
      return `<div class="calc-pill-tier">
        <span class="calc-pill-tier-label">${price} 盏<br /><small>${(inTier[0] && inTier[0].fixedPack) ? `= ${Math.round(price / (inTier[0].showViews || 1) * (inTier[0].showPoints || 1))} 次曝光<br />· ${packDayOf(inTier[0], 0)} 天起` : (mode === 'view' ? '次曝光' : '次点击')}</small>${discBadgeHtml(tierDisc)}${tierDisc ? `<span class="zm-was">原价 ${tierDisc.orig}</span>` : ''}</span>
        <div class="calc-pills">${row.map(pillOf).join('')}</div>
      </div>`;
    }).join('');
    return `<div class="calc-pill-group">
        <div class="calc-pill-head"><span class="ico">${ic(k === 'mini' ? 'mobile' : 'web')}</span>${SLOT_GROUPS[k].title}</div>
        ${tierRows}
      </div>`;
  }).join('');
  // 作品少的时候回到原来的卡片选择（封面 + 标题，一眼认出是哪件）；
  // 超过 6 件改用 select，否则一整屏全是作品卡，下面的位置和档位都被挤走。
  const WORK_CARD_MAX = 6;
  const workSelectHtml = works.length <= WORK_CARD_MAX
    ? worksHtml
    : `<div class="calc-select-wrap"><select class="calc-select" data-rwork-select>${works.map(w => `<option value="${escapeHtml(w.id)}"${w.id === redeemSel.workId ? ' selected' : ''}>${escapeHtml(w.title)}</option>`).join('')}</select></div>`;
  // 2026-12-01 站长圈掉「目标曝光数」那一格：下面「快捷档位」已有 50/100/200 + 自定义，
  // 两处填同一个数容易打架，留一处就够。data-rqty 的绑定保留着，别处（快捷档位）还在用同一套回写。
  const modeTotal = redeemTotal();
  const modeSum = mode === 'view'
    ? `${modeTotal.views} 次曝光 · ${modeTotal.showPrice} 灯火`
    : `${modeTotal.clicks} 次点击 · ${modeTotal.clickPrice} 灯火${redeemSel.ext ? '（外链）' : ''}`;
  // 2026-12-02 站长圈图：把「快捷档位」从下面的详细设置挪到计费方式这一行（原来只显示一句
  // 「10 次点击 · 500 灯火」摘要）——档位按钮本身就有选中态和灯火数，摘要冗余；选方式+选档位
  // 并排一眼看完，不用上下找。按钮仍走 data-rviews/data-rclicks 老绑定，挪位置不影响交互。
  // 2026-12-22 站长：「按点击」下掉，原来这行「按曝光 / 按点击」两粒切换按钮整行撤掉（见 calcModeHtml），
  // 曝光档位直接摆出来选，不再让人先选一次方式。
  // 2026-12-07 站长：位置不默认选中——没选位置时计费档位不出真实价格（每个位单价不同），
  // 换成一句提示，点选位置后整版重绘才出现这一位的档位。
  const calcModeHtml = noSlot
    ? '<div class="calc-field"><label>计费方式与档位 <small>先选位置，再选方式和档位</small></label><div class="redeem-empty">先在上面「投放位置」里点一张卡，这里才会出现这一位的计费方式与档位。</div></div>'
    : cfg.walletBilled
    ? `<div class="calc-field" id="calcModeField"><label>按曝光扣费 <small>从账户余额按次扣</small></label><div class="calc-mode-row"><div class="redeem-empty">每次有效曝光 <b>${cfg.walletUnit || cfg.showPoints || 3} 盏</b>，最多展示 24 小时；余额不足自动下线。</div></div></div>`
    : cfg.flat
    ? `<div class="calc-field" id="calcModeField"><label>点亮一天 <small>固定价，无需选档</small></label><div class="calc-mode-row"><div class="redeem-empty">花 <b>${cfg.flatPrice || 0} 盏</b> 把作品点亮 24 小时，出现在首页「梦友推荐」区域；期间被看多少次都不再扣费。</div></div></div>`
    : `<div class="calc-field" id="calcModeField"><label>曝光包档位 <small>点选档位；花费实时算</small></label><div class="calc-mode-row">
      ${packsHtml}
    </div></div>`;
  const calcWarnHtml = noSlot ? '' : ((occupied ? (cfg.capacity > 1 ? `<div class="redeem-warn">
        现在满员，下单后自动排队，有空位马上开始。
      </div>` : `<div class="redeem-warn">
        ${escapeHtml(cfg.occupiedBy || '别人的作品')} 正占着这个位置${cfg.freeAt ? `，最迟 ${redeemDate(cfg.freeAt)} 空出` : ''}${cfg.queueLen ? `，队里已有 ${cfg.queueLen} 位` : ''}。
        现在下单就是<b>排队预约</b>：灯火先扣但不消耗，轮到你才自动开始；等待期随时可取消，<b>全额退回</b>。
      </div>`) : '')
    + (blocked ? (cfg.capacity > 1
      ? `<div class="redeem-warn">你在「梦友推荐」已有一件作品${myQueuedHere ? '在排队' : '在展示'}；想换就点下面「替换为这件」。</div>`
      : '<div class="redeem-warn">这个位置已有你的单子在投或排队，等它结束再来。</div>') : ''));
  // 投放期限：2026-12-02 起所有位都能选 1..maxDays 天，默认 14 天。
  // 天数不改价格——仍按次买，天数只决定这单最多挂多久；到期没投完的照样按原价退余额，
  // 所以选短了不亏灯火，只是把位置更早让给后面的人。
  // 2026-11-16 站长改版：全量 1..14 的按钮排两行太占地方，改成 1/3/5/7 四个预设档
  // + 一个「自定义」输入格（1..maxDays 任意整数），一行 5 个正好。交互对齐套餐那排的
  // rp-custom：输入实时改天数、只刷合计与提示行，不整版重绘（重绘会丢焦点）。
  // 2026-12-02 站长圈图：外层 .redeem-sec-head 已写「投放期限」，这里再写一遍会连出
  // 两行同名标题；本行只留口径说明，预设按钮和自定义输入都不动。
  const maxPickDays = cfg.maxDays || 14;
  // 固定期限位（页脚徽章位 30 天）：不给选择器，只把锁定档摆出来；服务端也只认这个天数。
  // 2026-12-07 站长：位置不默认选中——没选位置时期限区先给提示，不摆第一个位的天数档。
  const daysHtml = noSlot
    ? '<div class="redeem-days"><p class="rd-tip">先在上面选好投放位置，再选这单最多挂几天。</p></div>'
    : (cfg.walletBilled
    ? `<div class="redeem-days">
      <div class="rd-head"><small>点亮时长</small></div>
      <div class="rd-picks"><span class="redeem-day is-on"><b>最多 24 小时</b></span></div>
      <p class="rd-tip">展示最多 <b>24 小时</b>，到点自动下线。</p>
    </div>`
    : cfg.flat
    ? `<div class="redeem-days">
      <div class="rd-head"><small>点亮时长</small></div>
      <div class="rd-picks"><span class="redeem-day is-on"><b>24 小时</b></span></div>
      <p class="rd-tip">点亮后展示 <b>24 小时</b>，期间被看多少次都不再扣费；<b>到期自动下架，灯火不退</b>（买的是时间不是次数）。每人同时最多点亮 1 件。</p>
    </div>`
    : cfg.fixedDays
    ? `<div class="redeem-days">
      <div class="rd-head"><small>这单最多挂几天 · 从开始投放那天算起${occupied ? '，排队等待不算' : ''}</small></div>
      <div class="rd-picks">${(cfg.packDays && cfg.packDays.length)
        ? cfg.packDays.map((pd, i) => {
            const dv = (cfg.showPacks || [])[i] || 0;
            const disc = packDiscountOf(cfg, i);
            return `<button type="button" class="redeem-day${pd === (redeemSel.days || maxPickDays) ? ' is-on' : ''}" data-rdays="${pd}" data-rdayviews="${dv}"><b>${pd} 天</b><small>${dv ? `${dv} 盏${disc ? ` · ${disc.label}` : ''}` : ''}</small></button>`;
          }).join('')
        : `<span class="redeem-day is-on"><b>${redeemSel.days || maxPickDays} 天</b></span>`}</div>
      <p class="rd-tip">${(cfg.packDays && cfg.packDays.length)
        ? `选天数 = 选套餐：<b>${redeemSel.days} 天 · ${redeemSel.views || (cfg.showPacks || [])[0] || 0} 盏</b>，随时可以撤下，没用完的按原价退回；到期自动下线，剩下的灯火一起退回。`
        : `固定 ${maxPickDays} 天，随时可以撤下，没用完的按原价退回；<b>${maxPickDays} 天</b>后自动下线，剩下的灯火一起退回。`}</p>
    </div>`
    : (() => {
      // 预设档补上 14 天（新的默认值）：原来 14 只能手填，现在一进来就有一格可直接点。
      const dayPresets = [1, 3, 5, 7, 14].filter(n => n <= maxPickDays);
      const daysCustomOn = !dayPresets.includes(redeemSel.days);
      return `
    <div class="redeem-days">
      <div class="rd-head"><small>这单最多挂几天 · 从开始投放那天算起${occupied ? '，排队等待不算' : ''}</small></div>
      <div class="rd-picks">${dayPresets.map(n => `
        <button type="button" class="redeem-day${n === redeemSel.days ? ' is-on' : ''}" data-rdays="${n}">
          <b>${n} 天</b>
        </button>`).join('')}
        <label class="redeem-day rd-custom${daysCustomOn ? ' is-on' : ''}" title="自己填天数：1-${maxPickDays} 之间任意整数都行">
          <b><input type="number" class="rd-input" inputmode="numeric" min="1" max="${maxPickDays}" value="${daysCustomOn && redeemSel.days ? redeemSel.days : ''}" placeholder="自定义" /></b>
          <small>${daysCustomOn && redeemSel.days ? `${redeemSel.days} 天` : `1-${maxPickDays} 天`}</small>
        </label>
      </div>
      <p class="rd-tip">${occupied
        ? `你选的是<b>${redeemSel.days} 天</b>：现在先排队，<b>从轮到你那天</b>才开始算天数，等待期不占。`
        : `按次算钱不变，随时可以撤下，没用完的按原价退回；<b>${redeemSel.days} 天</b>后自动下线，剩下的灯火一起退回。`}</p>
    </div>`;
    })());

  // 2026-12-22 20:55 站长：按点击已下掉，曝光包去向固定站内作品详情页，「广告去向」选择区整块去掉（不再需要用户理解/选择）。

  mineItemRenderer = r => {
    const st = REDEEM_STATUS[r.status] || { text: r.status, cls: 'done' };
    const comp = r.comp === true;   // 站长代投：不计费，没有额度进度
    const wallet = r.walletBilled === true;   // 梦友推荐按次从余额扣：下单不预扣，没有退款
    const wUnit = r.walletUnit || r.showPoints || 3;
    const clickOnly = !comp && !wallet && (r.views || 0) === 0 && (r.clicks || 0) > 0;   // 纯点击包：没有曝光额度
    const queued = r.status === 'queued';
    // 真被点开的次数（2026-11-16 加）：曝光包没买点击额度，但广告确实会被人点，作者要看的就是这个。
    // 次数与后台「累计点击」同一本账；人数 11-04 起才记，老单可能只有次数。
    // 2026-11-18 站长提：投放中的单子哪怕一次没被点、也没人关，也把「0」写出来——
    // 2026-11-21 站长再提：已结束的单子（撤下 / 到期）也一样，0 照实写出来，
    // 不然「别人点没点，投放者心里没数」。只对明细期（11-04 起）创建的单子生效：
    // 更早的老单没有这份数据，硬写 0 反而是假数据，仍只在 >0 时显示。排队中的还没上线，不写 0。
    const detailSince = new Date('2026-11-03T16:00:00Z').getTime();   // 北京时间 2026-11-04 00:00
    const liveAd = !comp && r.status === 'active';
    const showZero = !comp && (liveAd || (r.status !== 'queued' && (r.createdAt || 0) >= detailSince));
    const realClk = comp ? 0 : (r.clicksReal || 0);
    const realClkNote = !comp && (realClk > 0 || showZero)
      ? ` · 被点开 ${realClk} 次${realClk > 0 && r.clickPeople ? `（${r.clickPeople} 人）` : ''}` : '';
    // 2026-12-01 站长提：「看到 N 人」改成「N 人看到」——跟投放效果榜（22114 行）同一口径说法，
    // 读起来是「多少人来过」而不是「这个人看到了啥」。一人反复刷只算一次。
    const seenNote = !comp && ((r.uv || 0) > 0 || showZero) ? ` · ${r.uv || 0} 人看到` : '';
    // 被访客主动关掉的人数 / 次数（2026-11-16 加）：与后台「关闭 N 人 / N 次」同一本账，
    // 11-04 起才记录，更早的单子没有这份数据就不显示。关掉的人偏多时给一条软提示——
    // 多半是同一批访客最近看到这条推荐太频繁、看腻了：只提建议，不影响正常投放。
    const closePv = comp ? 0 : (r.closePv || 0);
    const closeUv = comp ? 0 : (r.closeUv || 0);
    const closeNote = !comp && (closePv > 0 || showZero)
      ? ` · 关闭 ${closeUv} 人 / ${closePv} 次` : '';
    const closeRate = (r.uv || 0) > 0 ? closeUv / r.uv : 0;
    // 触发条件（2026-11-16 站长定）：关闭 ≥3 人且占看到的人 ≥10%——门槛压低一点，
    // 单量小时也能早点提醒到「可能投得太频繁」；没有「挡投放」的副作用，宁早勿晚。
    const closeHint = (!comp && closeUv >= 3 && closeRate >= 0.1)
      ? `<div class="ri-close-hint" title="「关闭」是访客点推荐卡右上角的 × 主动关掉的（2026-11-04 起记录）；关掉后 90 天内不再给这个人看">已有 <b>${closeUv} 位</b>访客主动关掉了这张推荐卡，约占看到的人的 <b>${Math.round(closeRate * 100)}%</b>。如果最近投得比较频繁，同一批人可能看腻了：不妨让作品歇几天再投，或换个封面 / 一句话试试。不影响正常投放，仅供参考。</div>`
      : '';
    // 排队中：进度条一律 0，foot 写清排第几位、前一位什么时候空出来
    const pct = comp ? 0 : (queued ? 0 : (clickOnly
      ? Math.min(100, Math.round((r.clickUsed || 0) / r.clicks * 100))
      : (r.views ? Math.min(100, Math.round(r.used / r.views * 100)) : 0)));
    const progress = comp
      ? (queued ? `排队第 ${r.queuePos || 1} 位 · 站长代投，轮到后开始计时`
        : `站长代投 · 不消耗灯火`)
      : (queued
      ? (wallet ? `排队第 ${r.queuePos || 1} 位 · 轮到后开始展示（排队期间不扣灯火）` : `排队第 ${r.queuePos || 1} 位 · 前面这一单投完自动开始（灯火已扣，不消耗）`)
      : (wallet
        ? `已曝光 ${r.used || 0} 次 · 已扣 ${r.spent || 0} 盏（每次 ${wUnit} 盏）${seenNote}${r.clicks ? ` · 点击 ${r.clicks} 次` : realClkNote}`
      : (clickOnly
        ? `已点击 ${r.clickUsed || 0}/${r.clicks} 次${(r.clickPeople || 0) > 0 || showZero ? `（${r.clickPeople || 0} 人）` : ''}${seenNote}`
        : `已曝光 ${r.used}/${r.views} 次${seenNote}${r.clicks ? ` · 点击 ${r.clickUsed}/${r.clicks} 次` : realClkNote}`)));
    // 投放中：把「已消耗多少 / 撤下能退多少」直接写出来，花了和退的永远对得上账
    const canBack = (comp || wallet) ? 0 : (r.status === 'active' ? redeemRefundOf(r) : (queued ? (r.price || 0) : 0));
    const spent = comp ? 0 : (wallet ? (r.spent || 0) : Math.max(0, (r.price || 0) - canBack));
    // 2026-11-30 站长提：每张投放卡都要写明「什么时候开始投放的」。
    // 用 startsAt（真正开投的时刻，排队扶正时会重算）而不是 createdAt（下单时刻）——
    // 独占位排队的人可能等几天才轮到，写下单时间会误导；老单没有这个字段就不显示，不拿下单时间冒充。
    // 排队中的单子还没开投，startsAt=0，自然不显示。
    const startNote = r.startsAt ? `${redeemDate(r.startsAt)} 开始投放` : '';
    // 2026-12-01 站长提：每张卡还要写清「什么时候结束」。服务端开投时会把 endsAt 算好
    // （排队扶正时会重算），但老单可能缺这个字段：拿 startsAt + 投放天数补一个「预计」值，
    // 宁可估也不让人猜；已经结束的单子按状态写——到期的 endsAt 就是真实结束时刻，
    // 投完/撤下的没有精确结束时间记录，不硬编一个假时刻，状态角标已经说明结果。
    const estEnd = !r.endsAt && r.startsAt && r.days ? r.startsAt + r.days * 86400e3 : 0;
    const endNote = r.status === 'active'
      ? (r.paid ? ''
        : (r.endsAt
          ? `${wallet ? '最多 24 小时 · ' : (r.daysPicked ? `投 ${r.days} 天 · ` : '')}最迟 ${redeemDate(r.endsAt)} 下线`
          : (estEnd ? `预计 ${redeemDate(estEnd)} 结束` : '')))
      : (r.status === 'expired' && r.endsAt ? `${redeemDate(r.endsAt)} 到期结束` : '');
    // 2026-12-01 站长提：已结束的单子把「消耗了多少盏灯火」也写出来——
    // 之前只在有退款时才显示，全额投完的单子反而看不到自己花了多少。灯火账 = price - refunded，
    // 与后台同一本账；现金单没有灯火往来，只写一句说明。
    const doneSpent = wallet ? (r.spent || 0) : Math.max(0, (r.price || 0) - (r.refunded || 0));
    const spentNote = r.paid ? '现金购买 · 不涉及灯火'
      : wallet ? `已曝光 ${r.used || 0} 次 · 共扣 ${doneSpent} 盏（按次结算，不退款）`
      : `已消耗 ${doneSpent} 盏${(r.refunded || 0) > 0 ? ` · 已退回 ${r.refunded} 盏灯火` : ''}`;
    // 「上帝视角」统计行（2026-12-01）：点击率、日均曝光、按当前速度预计投完时间——
    // 都只报算得出来的事实，不编数。点击率 = 真被点开次数 ÷ 展示人次（与后台 ctr 同一口径）；
    // 日均从真正开投那一刻起算（排队等待不算天数）。明细期（11-04 起）之前的单子没这份数据，不显示。
    const statParts = [];
    if (!comp && !queued && (r.pv || 0) > 0 && (r.createdAt || 0) >= detailSince) {
      statParts.push(`展示 <b>${r.pv}</b> 人次`);
      if ((r.clicksReal || 0) > 0) statParts.push(`点击率 <b>${Math.max(0.1, Math.round(r.clicksReal / r.pv * 1000) / 10)}%</b>`);
      if (r.status === 'active' && r.startsAt && !clickOnly) {
        const liveDays = Math.max(1, Math.round((Date.now() - r.startsAt) / 86400e3));
        const daily = Math.round((r.used || 0) / liveDays);
        const leftN = Math.max(0, (r.views || 0) - (r.used || 0));
        if (daily > 0) {
          statParts.push(`日均曝光 <b>${daily}</b> 次`);
          if (leftN > 0) statParts.push(`按这个速度约 <b>${Math.max(1, Math.ceil(leftN / daily))}</b> 天后投完`);
        }
      }
    }
    const statsHtml = statParts.length ? `<div class="ri-stats">${statParts.join(' · ')}</div>` : '';
    const foot = comp
      ? (r.status === 'active'
        ? [startNote, endNote, '站长代投（不消耗灯火）'].filter(Boolean).join(' · ')
        : [startNote, endNote, '站长代投 · 不涉及灯火'].filter(Boolean).join(' · '))
      : (r.status === 'active'
      ? (wallet
        ? [startNote, endNote, `已曝光 ${r.used || 0} 次 · 已扣 ${spent} 盏`, '余额不足自动下线 · 撤下不退'].filter(Boolean).join(' · ')
        : [startNote,
          r.paid ? '现金购买(旧) · 用到次数耗尽为止，不设到期' : endNote,
          r.paid ? `已曝光 ${r.used || 0}/${r.views || 0} 次` : `已消耗 ${spent} 盏`,
          r.paid ? '' : (canBack > 0 ? `撤下可退 ${canBack} 盏` : '额度已用完')]
          .filter(Boolean).join(' · '))
      : queued ? (wallet ? `随时可撤，不扣灯火 · 轮到后最多展示 24 小时` : r.paid ? '排队中 · 随时可取消，排在前面那单结束后开始，用到次数耗尽为止' : `随时可撤，全额退回 ${canBack} 盏${r.daysPicked ? ` · 轮到后投 ${r.days} 天` : ''}`)
        : [startNote, endNote, spentNote].filter(Boolean).join(' · '));
    // 2026-12-02 站长截图要求：标题行直接标出「投在哪个位置」，不用去第二行小字里找。
    // 第二行 ri-meta 的位置名是跟进度连着读的（"首屏叠层卡 · 不消耗灯火"），保留不动。
    const slotTagHtml = `<i class="ri-slot" title="投放在：${escapeHtml(r.slotName)}">${escapeHtml(r.slotName)}</i>`;
    // 定点投放（2026-12-22）：我的投放卡片上标明这一单只投给哪个地区、每次曝光含 +1 盏
    const geoTagHtml = r.geo && r.geo.label
      ? `<i class="ri-ext ri-geo" title="定点投放：只投给${escapeHtml(r.geo.label)}访客${r.geoSurcharge ? `，每次曝光含 +${Number(r.geoSurcharge) || 0} 盏` : ''}">定点 · ${escapeHtml(r.geo.label)}</i>` : '';
    return `<div class="redeem-item${queued ? ' is-queued' : ''}">
        <div class="ri-top">
          <span class="ri-title">${escapeHtml(r.workTitle)}${slotTagHtml}${geoTagHtml}${comp ? '<i class="ri-ext" title="站长代投：不消耗灯火，到期自动下线">站长代投</i>' : ''}${r.extLink ? `<i class="ri-ext" title="${escapeHtml(r.link || '')}">外链 ↗</i>` : ''}</span>
          <span class="ri-status is-${st.cls}">${st.text}</span>
        </div>
        <div class="ri-meta">${escapeHtml(r.slotName)}${r.geo && r.geo.label ? ` · 仅投给${escapeHtml(r.geo.label)}访客` : ''} · ${progress}${closeNote}</div>
        <div class="ri-bar"><span style="width:${pct}%"></span></div>
        ${statsHtml}
        ${closeHint}
        <div class="ri-foot">
          <span>${foot}</span>
          <span class="ri-foot-btns">
            ${r.status === 'active' ? `<button type="button" class="ri-peek" data-rpeek="${escapeHtml(r.slot)}" data-rwork="${escapeHtml(r.workId || '')}" title="亲眼看看你的广告现在长什么样、在哪儿"><span class="ico">${ic('eye')}</span> 看效果</button>` : ''}
            ${(r.status === 'active' || queued) ? `<button type="button" class="ri-cancel" data-rcancel="${escapeHtml(r.id)}">${queued ? '取消排队' : '撤下'}</button>` : ''}
          </span>
        </div>
      </div>`;
  };
  // 2026-12-02 站长：主页「我的投放」最多铺 5 条，多出来的点「更多」进弹窗翻页。
  // 卡片用同一个渲染器，避免两处版式/口径不一致。
  const mineHtml = mine.length
    ? `<div class="redeem-list">${mine.slice(0, MINE_PAGE_SIZE).map(mineItemRenderer).join('')}</div>`
      + (mine.length > MINE_PAGE_SIZE
        ? `<button type="button" class="redeem-more" id="promoMineMore">更多（共 ${mine.length} 条）→</button>` : '')
    : '<div class="redeem-empty">还没有投放记录。换一次推荐位，作品就会出现在你选的位置上。</div>';

  // ---------- 2026-12-01 投放页重设计：左栏实时预览画布 + 右侧步骤条 ----------
  // 预览示意图按 key 走映射（下面 redeemPreviewHtml 的 if/else 链 + PREVIEW_NOTE 表）：
  // 新投放位必须同时在示意图分支和说明文案表里登记，没登记的 key 落兜底（详情弹窗示意图），不会空白。
  const rpWorkTitle = selWork ? escapeHtml(selWork.title) : '';
  const rpDisp = ((redeemData || {}).display) || {};
  const redeemPreviewHtml = () => {
    // 2026-12-30 站长纠偏：极简版「随便看看」第一格真实卡片是横条小卡（左 60×60 缩略图 +
    // 下沿主题色「自荐」小标 + 右侧标题/分类形态作者浏览），不是 PC 首页第一格的大封面卡。
    // 照 lite.html .card.promo-first 单独画，别再跟 list-first 共用示意图。
    if (cfg.key === 'lite-first') {
      return `<div class="rp-phone rp-lite-phone">
        <div class="rp-phone-screen">
          <div class="rp-lite-head"><b>造梦橱窗</b><i></i></div>
          <div class="rp-lite-count"><i></i><i></i></div>
          <div class="rp-lite-card">
            <div class="rp-lite-thumb">${selWork && selWork.thumb ? `<img src="${escapeHtml(selWork.thumb)}" alt="" />` : ''}<span>自荐</span></div>
            <div class="rp-lite-info">
              <div class="rp-lite-title${selWork ? ' rp-real' : ' rp-ph'}">${selWork ? rpWorkTitle : '你的作品标题'}</div>
              <div class="rp-lite-meta"><i></i><i></i><i></i></div>
            </div>
          </div>
          <div class="rp-lite-card is-ghost">
            <div class="rp-lite-thumb"></div>
            <div class="rp-lite-info"><div class="rp-lite-title"></div><div class="rp-lite-meta"><i></i><i></i></div></div>
          </div>
        </div>
        <div class="rp-ad">你的作品卡（极简版随便看看第一格 · 按访客系统推）</div>
      </div>`;
    }
    // 信息流第一格（首页 / 发现页：原生大封面作品卡）
    if (cfg.key === 'list-first' || cfg.key === 'discover-first') {
      return `<div class="rp-card">
        <div class="rp-cover">${selWork && selWork.thumb ? `<img class="rp-cover-img" src="${escapeHtml(selWork.thumb)}" alt="" />` : ''}<span class="rp-flag">自荐</span></div>
        <div class="rp-cbody">
          <div class="rp-ctitle${selWork ? ' rp-real' : ''}">${rpWorkTitle}</div>
          <div class="rp-cmeta"><i></i><i></i></div>
          <div class="rp-cfoot"><span>我也想推荐自己的作品</span><b>看看 →</b></div>
        </div>
        <div class="rp-ad"><span class="ico">${ic('promo')}</span> 你的作品卡（第一格）</div>
      </div>`;
    }
    // 一盏（2026-12-03）：发现页网格第二排随机一格，与第一格自荐位分开画。
    // 示意图里那张卡不带「自荐」角标——站长明确要求这位不展示自荐标识。
    if (cfg.key === 'discover-lamp') {
      const cell = hit => hit
        ? `<span class="rp-lamp-hit">${selWork && selWork.thumb ? `<img src="${escapeHtml(selWork.thumb)}" alt="" />` : ''}${rpWorkTitle || '你的作品'}</span>`
        : '<i></i>';
      return `<div class="rp-disc">
        <div class="rp-disc-bar"><i></i><i></i><i></i></div>
        <div class="rp-disc-grid">
          ${cell(false)}${cell(false)}${cell(false)}${cell(false)}
          ${cell(false)}${cell(true)}${cell(false)}${cell(false)}
        </div>
        <div class="rp-ad"><span class="ico">${ic('promo')}</span> 你的作品卡（第二排随机一格）</div>
      </div>`;
    }
    // 小程序·首页第一格 / 造梦酒馆：手机壳里的作品流，第一格是原生作品卡
    if (cfg.key === 'mini-home-first' || cfg.key === 'mini-bar') {
      return `<div class="rp-phone">
        <div class="rp-phone-screen">
          <div class="rp-mbar"></div>
          <div class="rp-mcard">
            <div class="rp-mcover">${selWork && selWork.thumb ? `<img src="${escapeHtml(selWork.thumb)}" alt="" />` : ''}<span class="rp-flag">自荐</span></div>
            <div class="rp-mcbody">
              <div class="rp-mctitle${selWork ? ' rp-real' : ' rp-ph'}">${selWork ? rpWorkTitle : '你的作品标题'}</div>
              <div class="rp-mcfoot"><span>我也想推荐自己的作品</span><b>看看 →</b></div>
            </div>
          </div>
          <div class="rp-mcard is-ghost"><div class="rp-mcover"></div><div class="rp-mcbody"><div class="rp-mctitle"></div></div></div>
        </div>
      </div>`;
    }
    // 小程序·一行文字：手机壳里一条文字推荐 + 下面的普通内容
    // 2026-12-01 榜单/发现拆成两位后共用这张示意图，说明文案各写各的（见 PREVIEW_NOTE）
    if (cfg.key === 'mini-rank-line' || cfg.key === 'mini-feat-line' || cfg.key === 'mini-detail') {
      return `<div class="rp-phone">
        <div class="rp-phone-screen">
          <div class="rp-mbar"></div>
          <div class="rp-mline">
            <span class="rp-mline-mark">自荐</span>
            <span class="rp-mline-title${selWork ? ' rp-real' : ' rp-ph'}">${selWork ? rpWorkTitle : '你的作品标题'}</span>
            <span class="rp-mline-go">›</span>
          </div>
          <div class="rp-mlist"><i></i><i></i><i></i><i></i></div>
        </div>
      </div>`;
    }
    // 随机位（2026-12-02，同日二次收紧）：每次展示若干面里随机落一个，画一张宫格总览——
    // 每格是小页面骨架 + 一张自荐卡，表示「可能落在这些面之一」，不冒充某个确定页面。
    // 文案（PREVIEW_NOTE）点明同一时刻只出现一个面、刷新可能换。
    // 2026-12-07 面从五个扩到六个（新增每日之星右栏自荐）；2026-12-24 再扩到七个（新增合集右栏）。
    if (cfg.key === 'random-web') {
      const faces = [
        { n: '榜单', kind: 'rail' }, { n: '酒馆', kind: 'rail' },
        { n: '创作者', kind: 'rail' }, { n: '合集', kind: 'rail' }, { n: '作品详情', kind: 'detail' }, { n: '酒馆帖子', kind: 'rail' },
        { n: '每日之星', kind: 'rail' }
      ];
      const faceCard = f => `<div class="rp-rnd-face">
          <div class="rp-rnd-head">${f.n}</div>
          <div class="rp-rnd-body">
            <span class="rp-rnd-lines"><i></i><i></i><i></i></span>
            <span class="rp-rnd-ad">${selWork && selWork.thumb ? `<img src="${escapeHtml(selWork.thumb)}" alt="" />` : ''}${rpWorkTitle || '你的作品'}</span>
          </div>
        </div>`;
      return `<div class="rp-random"><div class="rp-random-title">一次投放 · 七个位置随机落一个</div><div class="rp-random-grid">${faces.map(faceCard).join('')}</div></div>`;
    }
    // 发现页·顶部一行（网页端）：筛选条下方一整行可点的文字推荐
    if (cfg.key === 'discover-line') {
      return `<div class="rp-dline">
        <div class="rp-dline-chips"><i></i><i></i><i></i><i></i></div>
        <div class="rp-mline rp-mline-wide">
          <span class="rp-mline-mark">自荐</span>
          <span class="rp-mline-title${selWork ? ' rp-real' : ' rp-ph'}">${selWork ? rpWorkTitle : '你的作品标题'}</span>
          <span class="rp-mline-go">看看 →</span>
        </div>
        <div class="rp-mlist rp-mlist-cards"><i></i><i></i><i></i></div>
      </div>`;
    }
    // 星梦榜·页头通栏：横幅夹在页头和榜单列表之间，不占名次
    if (cfg.key === 'rank-top') {
      return `<div class="rp-modal">
        <div class="rp-head"><i></i><i></i></div>
        <div class="rp-body">
          <div class="rp-ad"><span class="ico">${ic('promo')}</span> 你的作品推荐横幅</div>
          <div class="rp-rankrow"><b>1</b><i></i><span></span></div>
          <div class="rp-rankrow"><b>2</b><i></i><span></span></div>
          <div class="rp-rankrow"><b>3</b><i></i><span></span></div>
        </div>
      </div>`;
    }
    // 四个右栏竖排位（星梦榜 / 酒馆 / 书架 / 酒馆帖子）：窄页骨架 + 右栏里的推荐卡
    // 2026-12-02 站长指出这张示意图的深色横条占位跟真实前台右栏对不上，照
    // style.css 的 .ad-card.ad-compact 重画：白底发丝边、暖色「自荐」角标 + 标题 +
    // 紫色 CTA 同排，简介独占第二行；条数跟后台同屏上限走，买家照图就能认出卡片长相。
    // 右栏是纯文字浅色卡（不发图片请求），所以这里也不画封面底纹，跟详情页那张大卡区分。
    if (cfg.key === 'rank-side' || cfg.key === 'bar-side' || cfg.key === 'cr-side' || cfg.key === 'topics-side' || cfg.key === 'bar-post') {
      const sideN = Math.max(1, Math.round(Number(
        cfg.key === 'rank-side' ? rpDisp.rankSide
        : cfg.key === 'bar-side' ? rpDisp.barSide
        : cfg.key === 'cr-side' ? rpDisp.crSide
        : cfg.key === 'topics-side' ? rpDisp.topicsSide
        : rpDisp.barPostSide
      )) || (cfg.key === 'bar-side' || cfg.key === 'topics-side' || cfg.key === 'bar-post' ? 2 : 3));
      const railAd = () => `<div class="rp-rail-ad">
          <span class="rp-rail-ad-row">
            <span class="rp-rail-ad-badge">自荐</span>
            <b class="rp-rail-ad-title${selWork ? '' : ' rp-ph'}">${selWork ? rpWorkTitle : '你的作品标题'}</b>
            <span class="rp-rail-ad-cta">看看 →</span>
          </span>
          <span class="rp-rail-ad-desc">${selWork ? escapeHtml(String(selWork.desc || '').slice(0, 18)) || '一句话说清你的作品' : '一句话说清你的作品'}</span>
        </div>`;
      const railCards = Array.from({ length: sideN }, railAd).join('');
      return `<div class="rp-rail">
        <div class="rp-rail-page">
          <div class="rp-rail-main">
            <div class="rp-head"><i></i></div>
            <div class="rp-rankrow"><b>1</b><i></i><span></span></div>
            <div class="rp-rankrow"><b>2</b><i></i><span></span></div>
            <div class="rp-rankrow"><b>3</b><i></i><span></span></div>
          </div>
          <div class="rp-rail-side">
            ${railCards}
            <i class="rp-rail-fill"></i>
          </div>
        </div>
      </div>`;
    }
    // 每日之星右栏自荐位（2026-12-07，当晚由三固定位合成一位）：右栏上面两张是商业广告、
    // 下面竖排自荐卡（跟榜单右栏同款，在投的一起摆出、同屏条数后台 starsSide 可配），
    // 示意图画两张广告 + 配置条数张自荐、第一张自荐是买家的并高亮；卡片形态沿用 .rp-rail-ad。
    if (cfg.key === 'stars-promo') {
      const starsN = Math.max(1, Math.round(Number(rpDisp.starsSide)) || 3);
      const sideCard = (mine, hit) => `<div class="rp-rail-ad${hit ? ' is-hit' : ''}">
          <span class="rp-rail-ad-row">
            <span class="rp-rail-ad-badge">${mine ? '自荐' : '广告'}</span>
            <b class="rp-rail-ad-title${mine ? (selWork ? '' : ' rp-ph') : ' rp-ph'}">${mine ? (selWork ? rpWorkTitle : '你的作品标题') : '合作方推广'}</b>
            <span class="rp-rail-ad-cta">↗</span>
          </span>
          <span class="rp-rail-ad-desc">${mine && selWork ? escapeHtml(String(selWork.desc || '').slice(0, 18)) || '一句话说清你的作品' : (mine ? '一句话说清你的作品' : '合作方广告位')}</span>
        </div>`;
      return `<div class="rp-rail">
        <div class="rp-rail-page">
          <div class="rp-rail-main">
            <div class="rp-head"><i></i></div>
            <div class="rp-rankrow"><b>★</b><i></i><span></span></div>
            <div class="rp-rankrow"><b>冠</b><i></i><span></span></div>
            <div class="rp-rankrow"><b>亚</b><i></i><span></span></div>
          </div>
          <div class="rp-rail-side">
            ${sideCard(false)}${sideCard(false)}
            ${Array.from({ length: starsN }, (_, i) => sideCard(true, i === 0)).join('')}
            <i class="rp-rail-fill"></i>
          </div>
        </div>
      </div>`;
    }
    // 首屏叠层卡（2026-11-26 新位）：跟首页首屏右列那叠卡对上——
    // 11-27 站长定「4 不吉利」：前 1 后 4 共 5 层错位叠放（露卡片右缘一条窄白边），
    // 最前一张是作品卡：封面 + 来源角标 + 标题 +「N 人在看」，后四层只有封面（没标题行）。
    // 底下是 5 段进度条（20 秒换一张）；翻页箭头站长已撤下，图里不再画。
    if (cfg.key === 'hero') {
      return `<div class="rp-hero">
        <div class="rp-hero-deck">
          <div class="rp-hero-card is-l4"><span class="rp-hero-cover"></span></div>
          <div class="rp-hero-card is-l3"><span class="rp-hero-cover"></span></div>
          <div class="rp-hero-card is-l2"><span class="rp-hero-cover"></span></div>
          <div class="rp-hero-card is-l1"><span class="rp-hero-cover"></span></div>
          <div class="rp-hero-card is-front">
            <span class="rp-hero-cover">${selWork && selWork.thumb ? `<img src="${escapeHtml(selWork.thumb)}" alt="" />` : ''}<span class="rp-hero-flag">自荐</span></span>
            <span class="rp-hero-foot"><b class="rp-hero-title${selWork ? '' : ' rp-ph'}">${selWork ? rpWorkTitle : '你的作品标题'}</b><span class="rp-hero-views">… 人在看</span></span>
          </div>
        </div>
        <div class="rp-hero-bar">
          <span class="rp-hero-dots"><i></i><i></i><i></i><i></i><i></i></span>
        </div>
      </div>`;
    }
    // 作品详情弹窗预览（2026-12-02 重画）：站长对照真实详情页指出示意图「位置没对齐、卡片没图」，
    // 照着真实右栏顺序画：外链 → 二维码 → 作者名片 → 自荐位；自荐卡也用真实 .ad-card 的白底、
    // 右侧封面淡底纹、暖色「自荐」徽标 + 标题 + 作者 + CTA，不再是深色占位条。
    // 买家照这张图就能认出自己的卡会出现在哪、长什么样，不用猜。
    if (cfg.key === 'detail') {
      const n = Math.max(1, Math.round(Number(rpDisp.detailSide)) || 3);
      const cover = selWork ? (selWork.thumb || selWork.image || '') : '';
      // 封面走 CSS 背景（encodeURI 防引号/括号打断 url()），没图时用渐变占位——
      // 不用 <img>，避免封面地址失效时示意图里出现一排破图图标。
      // 注意：style 属性本身用双引号包裹，里面的 url() 必须用单引号，否则属性会被提前截断。
      const coverStyle = cover
        ? `background-image:url('${encodeURI(cover).replace(/'/g, '%27').replace(/\)/g, '%29')}')` : '';
      const adCard = () => `<div class="rp-detail-ad">
          <span class="rp-detail-ad-bg is-empty"></span>
          ${coverStyle ? `<span class="rp-detail-ad-bg" style="${coverStyle}"></span>` : ''}
          <span class="rp-detail-ad-body">
            <span class="rp-detail-ad-badge">自荐</span>
            <b class="rp-detail-ad-title">${selWork ? rpWorkTitle : '你的作品标题'}</b>
            <span class="rp-detail-ad-author">作者 ${selWork ? '你' : '你的昵称'}</span>
            <span class="rp-detail-ad-cta">看看这个作品 →</span>
          </span>
        </div>`;
      const rail = Array.from({ length: n }, adCard).join('');
      return `<div class="rp-detail">
        <div class="rp-detail-page">
          <div class="rp-detail-main">
            <div class="rp-head"><i></i><i></i></div>
            <div class="rp-detail-gal"><span></span><i></i><i></i></div>
            <div class="rp-detail-title"></div>
            <div class="rp-detail-lead"></div>
            <div class="rp-detail-blocks"><i></i><i></i><i></i></div>
            <div class="rp-cmt"><i></i><i></i></div>
          </div>
          <div class="rp-detail-aside">
            <div class="rp-detail-link">去用作品 ↗</div>
            <div class="rp-detail-qr"><i></i></div>
            <div class="rp-detail-author">
              <span class="rp-detail-ava"></span><span class="rp-detail-auid"><i></i><i></i></span>
              <span class="rp-detail-stats"><i></i><i></i><i></i></span>
            </div>
            ${rail}
          </div>
        </div>
      </div>`;
    }
    // 站头横幅·全站通栏（2026-12-09）：页面最顶端一条通栏，和后台「置顶横幅」共用同一条。
    // 有人投就画成作品卡（左侧封面 + 「作者自荐」眉标 + 标题 + 按钮），下面接站头和内容骨架。
    if (cfg.key === 'top-banner') {
      const thumb = selWork && selWork.thumb
        ? `<img src="${escapeHtml(selWork.thumb)}" alt="" style="width:26px;height:26px;border-radius:6px;object-fit:cover;flex:0 0 auto" />`
        : '<span style="width:26px;height:26px;border-radius:6px;background:var(--border,#e6e6f0);flex:0 0 auto"></span>';
      return `<div class="rp-tbpage">
        <div class="rp-tbbar" style="display:flex;align-items:center;gap:8px;padding:8px 10px;border-radius:10px;background:linear-gradient(100deg,color-mix(in srgb,var(--primary) 10%,#fff),color-mix(in srgb,var(--primary) 22%,#fff));border:1px solid color-mix(in srgb,var(--primary) 24%,#eee);margin-bottom:8px">
          ${thumb}
          <span style="flex:0 0 auto;background:var(--primary,#5b5bd6);color:#fff;font-size:10px;font-weight:700;padding:3px 7px;border-radius:999px">作者自荐</span>
          <span class="${selWork ? 'rp-real' : 'rp-ph'}" style="flex:1 1 auto;min-width:0;font-size:12px;font-weight:600;color:var(--text,#2a2a35);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${rpWorkTitle || '你的作品标题'}</span>
          <span style="flex:0 0 auto;background:var(--primary,#5b5bd6);color:#fff;font-size:10px;font-weight:600;padding:4px 9px;border-radius:999px;white-space:nowrap">看看 →</span>
        </div>
        <div class="rp-head"><i></i><i></i></div>
        <div class="rp-body">
          <div class="rp-top"><span class="rp-thumb"></span><span class="rp-lines"><i></i><i></i></span></div>
          <div class="rp-btns"><i></i><i></i><i></i></div>
        </div>
        <div class="rp-ad"><span class="ico">${ic('promo')}</span> 你的作品出现在页面最顶端</div>
      </div>`;
    }
    // 页脚友链区徽章位（2026-12-01；12-03 示意图跟着实物改成左侧方形图标；
    // 12-04 三块统一成「左侧方图 + 右侧眉标/品牌」：新集＝友链徽章原文 Featured on，
    // CakeGrowth＝返利广告位「推广合作」，中间产品投放＝「作者自荐」）：
    // 友链徽章那一行的示意，底下两枚固定徽章 + 中间自己的自荐卡。
    // 放在兜底之前，别让它掉进详情弹窗那张图（踩过的坑）。
    if (cfg.key === 'footer-badge') {
      const rpFbIcon = selWork && selWork.thumb
        ? `<img class="rp-ad-img" src="${escapeHtml(selWork.thumb)}" alt="" />`
        : `<span class="rp-ad-img rp-ad-img-empty">${escapeHtml(rpWorkTitle.slice(0, 1) || '作')}</span>`;
      return `<div class="rp-footbadge">
        <div class="rp-fb-links"><i></i><i></i><i></i><i></i><i></i></div>
        <div class="rp-fb-row">
          <div class="rp-fb-fixed"><span class="rp-fb-mark">Featured on</span><b>新趣集</b></div>
          <div class="rp-ad rp-ad-thumb">${rpFbIcon}<span class="rp-ad-txt"><span class="rp-fb-mark">作者自荐</span><b>${selWork ? rpWorkTitle : '你的作品'}</b></span></div>
          <div class="rp-fb-fixed is-cf"><span class="rp-fb-mark">推广合作</span><b>CakeGrowth</b></div>
        </div>
      </div>`;
    }
    // 兜底：新位忘登记时给一张通用骨架，不空白也不冒充任何已有位置——检查时一眼能发现。
    return `<div class="rp-modal">
      <div class="rp-head"><i></i><i></i></div>
      <div class="rp-body">
        <div class="rp-top"><span class="rp-thumb"></span><span class="rp-lines"><i></i><i></i></span></div>
        <div class="rp-btns"><i></i><i></i><i></i></div>
        <div class="rp-ad">${selWork && selWork.thumb ? `<img class="rp-ad-img" src="${escapeHtml(selWork.thumb)}" alt="" />` : ''}<span class="rp-ad-txt"><span class="ico">${ic('promo')}</span> 你的作品广告${selWork ? ` · ${rpWorkTitle}` : ''}</span></div>
        <div class="rp-cmt"><i></i><i></i></div>
      </div>
    </div>`;
  };
  // 示意图下方的说明文案：key → 文案（<br /> 手动断行是锦上添花，自然换行也读得通）。
  // 右栏位的「最多 N 条」按后台实时配置写，别让买家看到的数字和前台对不上。
  const PREVIEW_NOTE = {
    'spotlight': '↑ 你的作品会出现在首页右栏（作品列表右侧）的<b>「梦友推荐」区域</b>，<br />与在投点亮作品同屏展示，另补 1 条推荐作品（最多 5 席），带「今日点亮 · 剩 X 小时」角标 · 最多 24 小时，按曝光从余额扣 3 盏',
    'random-web': '↑ 你的作品卡每次展示时，在<b>榜单右栏 / 酒馆右栏 / 创作者右栏 / 合集右栏 / 作品详情页 / 酒馆帖子右栏 / 每日之星右栏</b>这七个位置里随机落一个，<br />同一时刻只在一个面出现、刷新后可能换位置；只扣一份灯火，机会均等',
    'detail': `↑ 作品卡出现在<b>详情弹窗右栏</b>，和作者名片同列，<br />PC 宽屏最多 ${rpDisp.detailSide || 3} 条竖排轮展；它只出现在<b>别人的</b>作品详情页，<br />投出去后用「我的投放 → 看效果」亲眼确认`,
    'list-first': '↑ 你的作品会以一张原生卡片出现在<br />首页作品列表的第一个位置',
    'discover-first': '↑ 你的作品会以一张原生卡片出现在<br />专区页作品网格的第一个位置',
    // 2026-12-21 极简版「随便看看」第一格：只收 iOS / Android / 小程序，按访客设备形态精准推（小程序两端通用）
    'lite-first': '↑ 你的作品会以一张原生卡片出现在<b>极简版首页「随便看看」第一张卡</b>，<br />只收 <b>iOS / Android / 小程序</b> 形态的作品，<b>安卓 / iOS 按设备精准投放</b>：iPhone / iPad 访客只看到 iOS 作品、安卓访客只看到安卓作品，小程序两端都展示（可保存图片扫码）；<br />每次进页面随机展示 1 条、浏览期间不切换，4 盏 / 次曝光，多人同投也只抢这一格',
    // 2026-12-04 站长：这位一次只随机展示 1 件作品（不像右栏能同屏多条），买前就把「曝光积累慢」讲清楚，免得作者误以为投了就一直露出
    'discover-lamp': '↑ 你的作品会以一张原生卡片出现在<b>专区页第二排的某一格</b>，<br />每次进页面<b>只随机展示 1 件作品</b>，多人同投也只挑 1 条、浏览期间不切换；<br />同屏不会并排出现多条，<b>曝光积累会比较慢</b>，想快一点可以选右栏位；<br />第一格有自荐卡时照样露出，卡片不显示「自荐」标识',
    'mini-home-first': '↑ 你的作品会以一张原生卡片出现在<br />小程序首页作品流的第一个位置（独占）',
    'mini-bar': '↑ 作品卡出现在小程序酒馆顶部，<br />一次展示一条，多位投放时每次随机一条',
    'mini-rank-line': '↑ 一行文字出现在小程序榜单分段栏下方，<br />多位投放时每次随机展示一条（只投这一处）',
    'mini-feat-line': '↑ 一行文字出现在小程序发现页顶部、平台/分类筛选下方，<br />多位投放时每次随机展示一条（只投这一处）',
    'mini-detail': '↑ 一行文字出现在小程序作品详情页，<br />评论区上方；点开作品的人才看得到，曝光少但都是真在挑作品的人',
    'discover-line': '↑ 一行文字出现在专区页顶部：移动端在专栏条下方、<br />PC 在筛选工具栏下方，两处都展示，多位投放每次随机一条',
    // 2026-12-26 站长定：榜单位已撤，文案留作历史单口径，不引用已下线的 rankTop 配置
    'rank-top': '↑ 榜单页头通栏已于 2026-12-26 下线，老单由榜单/酒馆/创作者右栏承接',
    'rank-side': `↑ 竖排卡在榜单页右栏，<br />PC 宽屏最多 ${rpDisp.rankSide || 3} 条同屏，各家机会均等`,
    'bar-side': `↑ 竖排卡在酒馆页右栏、近7日热门上方，<br />PC 宽屏最多 ${rpDisp.barSide || 2} 条同屏`,
    'cr-side': `↑ 竖排卡在创作者页右栏，<br />PC 宽屏最多 ${rpDisp.crSide || 3} 条同屏`,
    'topics-side': `↑ 竖排卡在合集页右栏、换个方式逛下方，<br />PC 宽屏最多 ${rpDisp.topicsSide || 2} 条同屏；它也是「随机位」的落点面之一`,
    'bar-post': `↑ 竖排卡在酒馆帖子详情页右栏，<br />读帖子的人兴趣最集中；PC 宽屏最多 ${rpDisp.barPostSide || 2} 条同屏`,
    // 2026-12-07 由三固定位合成一位、并加入随机位轮换面：展示规则跟榜单右栏同款（在投的一起竖排，同屏条数后台可配）
    'stars-promo': `↑ 你的作品卡出现在<b>每日之星档案页 /stars 右栏</b>，紧挨运营广告下方竖排展示，<br />在投的卡一起摆出，PC 宽屏最多 ${rpDisp.starsSide || 3} 条同屏；<br />它也是「随机位」的落点面之一，看每日冠军日历的人会顺手看到`,
    'hero': '↑ 作品卡出现在<b>首页首屏右列</b>那叠轮播里，<br />和高光榜前20作品、企业认证作品一起等概率轮展，<br />20 秒换一张，手机上这一块不显示',
    'footer-badge': '↑ 你的作品卡出现在<b>页脚友链区</b>，带「作者自荐」眉标，和新趣集 / CakeGrowth 徽章并排，<br />全站每个页面拉到底都能看到；多位投放每次随机展示一条',
    // 2026-12-09 站头横幅位：和后台公告共用同一条，有人投就显示作品卡，没投放时显示站内公告。
    'top-banner': '↑ 你的作品出现在<b>页面最顶端那条全站通栏</b>（登录/游客都可见），带「作者自荐」眉标，<br />和站内公告共用同一条；顶部只有一条，多人同投每次进页面随机展示一条，<br />没人投时这里显示站内公告'
  };
  const previewNoteHtml = PREVIEW_NOTE[cfg.key]
    || '↑ 广告展示在这里：上面这张图高亮的位置就是它的落点，<br />投出去后用「我的投放 → 看效果」亲眼确认';

  // 侧栏合计卡：跟着选中位置/模式/档位实时变，买之前最后一眼对账
  const sumWallet = !noSlot && !!cfg.walletBilled;
  const sumUnit = Number(cfg.walletUnit || cfg.showPoints || 3) || 3;
  const curTotal = noSlot ? 0 : sumWallet ? 0 : cfg.flat ? (Number(cfg.flatPrice) || 0) : (mode === 'view'
    ? Math.round((redeemSel.views || 0) / (cfg.showViews || 1) * (cfg.showPoints || 1))
    : (redeemSel.clicks || 0) * effClickUnit());
  const balNow = Number(d.points || 0);
  const summaryHtml = `<div class="redeem-sum">
      <div class="rsum-head"><span class="ico">${ic('promo')}</span>本次投放</div>
      <div class="rsum-row"><span>作品</span><b>${selWork ? escapeHtml(selWork.title) : '<i>先去第 1 步选作品</i>'}</b></div>
      <div class="rsum-row"><span>方式</span><b>${plan === 'fixed' ? '按位置固定 · 固定档期' : '按曝光 · 按效果计费'}</b></div>
      <div class="rsum-row"><span>位置</span><b>${noSlot ? '<i>还没选 · 点上面的位置卡</i>' : escapeHtml(cfg.name || '')}</b></div>
      <div class="rsum-row"><span>计费</span><b>${noSlot ? '<i>先选位置</i>' : sumWallet ? `按曝光从余额扣 · ${sumUnit} 盏/次${geoExtra ? `（含定点 +${geoExtra}）` : ''}` : cfg.flat ? '买断制 · 固定价' : (mode === 'view' ? `${plan === 'fixed' ? '固定档位' : '曝光包'} · ${showUnit}${geoExtra ? `（含定点 +${geoExtra}）` : ''}` : `点击包 · 站内 ${cp} 盏/次${redeemSel.ext && !cfg.internalOnly ? `（外链 ${extCp} 盏/次）` : ''}`)}</b></div>
      ${plan === 'exposure' && (geoData.groups || []).length ? `<div class="rsum-row"><span>投放给谁</span><b>${mode === 'view' ? (hasGeo ? `<span class="rsum-geo">定点 · ${escapeHtml(geoLabel)}</span>${geoItemsSel.length > 1 ? `（${geoItemsSel.length} 个地区）` : ''}${noSlot ? '' : ' · 每次曝光 +' + geoExtra + ' 盏'}` : '全部访客（默认不限定）') : '<i>点击包不支持定点投放</i>'}</b></div>` : ''}
      <div class="rsum-row"><span>套餐</span><b>${noSlot ? '<i>—</i>' : sumWallet ? '最多 24 小时' : cfg.flat ? '点亮一天 · 24 小时' : (mode === 'view' ? `${redeemSel.views || 0} 次曝光` : `${redeemSel.clicks || 0} 次点击`) + ` · 投 ${redeemSel.days || 14} 天`}</b></div>
      <div class="rsum-row rsum-total"><span>合计</span><b>${sumWallet ? `每次曝光 ${sumUnit} 盏（从余额扣）` : `${curTotal} 盏灯火`}</b></div>
      <div class="rsum-bal${sumWallet ? (balNow < sumUnit ? ' is-low' : '') : (curTotal > balNow ? ' is-low' : '')}">${sumWallet ? `可用灯火 ${balNow} 盏${balNow < sumUnit ? ` · 至少需 ${sumUnit} 盏才能开始` : ' · 够开始，按次扣'}` : `可用灯火 ${balNow} 盏${curTotal > balNow ? ` · 还差 ${curTotal - balNow} 盏（第 3 步下面能补灯火）` : ' · 够用'}`}</div>
    </div>`;

  // ---------- 投放方式（2026-12-22 站长）：按曝光 / 按位置固定 先分两条路，别让位置和计费方式混在一起猜 ----------
  const planSwitchHtml = `<div class="calc-plans" role="tablist" aria-label="投放方式">
      <button type="button" class="calc-plan${plan === 'exposure' ? ' is-on' : ''}" data-rplan="exposure" role="tab" aria-selected="${plan === 'exposure'}">
        <span class="cpn-ico">${ic('funnel')}</span>
        <span class="cpn-tx"><b>按曝光<em>${growEnUi() ? 'Recommended' : '推荐'}</em></b><small>按被看到扣费（点开不另收费），位置多；可挑城市定点投放（每次曝光 +${Math.max(1, Math.round(Number(geoData.extraPerView) || 1))} 盏）</small></span>
        ${plan === 'exposure' ? '<i class="cpn-check">✓</i>' : ''}
      </button>
      <button type="button" class="calc-plan${plan === 'fixed' ? ' is-on' : ''}" data-rplan="fixed" role="tab" aria-selected="${plan === 'fixed'}">
        <span class="cpn-ico">${ic('pin')}</span>
        <span class="cpn-tx"><b>按位置固定<em>固定档期</em></b><small>固定位置 + 固定档期，一档一价；页脚徽章位 / 站头通栏这类常驻、独占位</small></span>
        ${plan === 'fixed' ? '<i class="cpn-check">✓</i>' : ''}
      </button>
    </div>`;

  // ---------- 定点投放：投给谁看（2026-12-22 站长）----------
  // 按曝光 · 曝光包才可选：默认「不限地区」；中国大陆汇总 / 6 个热门城市 / 6 个热门省份 / 海外（海外及港澳台汇总 + 5 个国家）多选（并集，再点取消），
  // 每档直接标「近 30 天访问次数」（2026-12-23 站长：这是访问次数不是去重人数，别写「访客」）；
  // 选了任意地区后每次曝光多收 1 盏（多选不叠加；价格由 curSlotCfg 统一 +1，这里只展示口径）。
  const geoExtraBase = Math.max(1, Math.round(Number(geoData.extraPerView) || 1));
  // 服务端没给 geo（本地 dev 把 /api 代理到未发布的线上时会这样）：整块不渲染，
  // 别让用户看到「近30天 0 次访问 / 数据截至 空」这种像坏了的画面。
  const geoGroups = Array.isArray(geoData.groups) ? geoData.groups : [];
  const hasGeoData = geoGroups.length > 0;
  const geoPicked = geoItemsSel.map(it => it.key);
  const geoChipHtml = (key, label, visitors, icon) => {
    // 多选：「不限地区」在没选任何地区时点亮；地区卡片按是否在已选列表里点亮
    const on = key ? geoPicked.includes(key) : geoPicked.length === 0;
    return `<button type="button" class="geo-chip${on ? ' is-on' : ''}${key ? '' : ' geo-chip-all'}" data-rgeo="${escapeHtml(key)}" aria-pressed="${on}">
        <span class="gch-top">${icon ? `<span class="ico">${icon}</span>` : ''}<b>${escapeHtml(label)}</b>${on ? '<i class="gch-on">✓</i>' : ''}</span>
        <small>近30天 <b>${geoNum(visitors)}</b> 次访问</small>
      </button>`;
  };
  const geoGroupsHtml = geoGroups.map(g => `<div class="geo-group geo-group-${escapeHtml(g.type || '')}">
        <div class="geo-group-name">${escapeHtml(g.name || '')}</div>
        <div class="geo-group-chips">${(g.items || []).map(it => geoChipHtml(it.key, it.label, it.visitors, g.type === 'overseas' && it.key === 'overseas' ? ic('globe', 13) : '')).join('')}</div>
      </div>`).join('');
  const calcGeoHtml = plan !== 'exposure' || !hasGeoData ? '' : (mode !== 'view'
    ? `<div class="calc-field calc-geo is-off" id="calcGeoField">
        <label>投放给谁看 <small>点击包不走定点</small></label>
        <div class="redeem-empty">定点投放只支持「曝光包（按曝光）」。想指定城市 / 省份 / 海外，先在计费方式里点回「曝光包」。</div>
      </div>`
    : `<div class="calc-field calc-geo" id="calcGeoField">
        <label>投放给谁看 <small>${hasGeo ? `已选 ${geoItemsSel.length} 个地区：${escapeHtml(geoLabel)} · 每次曝光 +${geoExtraBase} 盏` : `可多选 · 默认不选 = 全部访客 · 定点每次曝光多 ${geoExtraBase} 盏`}</small></label>
        <div class="geo-all-row">${geoChipHtml('', '不限地区', geoData.totalVisitors || 0, ic('globe', 13))}</div>
        <div class="geo-groups">${geoGroupsHtml}</div>
        <p class="geo-note">${hasGeo
          ? `已选 <b>${geoItemsSel.length}</b> 个地区：<b>${escapeHtml(geoLabel)}</b>，只投给其中任一地区的访客（按访问 IP 归属地识别，查不到地区的访客不会看到）· 每次曝光多收 <b>+${geoExtraBase} 盏</b>（多选不叠加）${noSlot ? '' : `（这一位 ${cfg.showPoints - geoExtra} + ${geoExtra} = <b>${cfg.showPoints} 盏/次</b>）`}`
          : `不选就是全站所有访客，原价不变。下面的城市 / 省份 / 海外卡片可多选（再点一次取消），选了以后每次曝光多收 <b>+${geoExtraBase} 盏</b>，只投给所选地区的访客；选多个地区也还是加 ${geoExtraBase} 盏，不叠加。`}</p>
        <p class="geo-source">近 30 天访问次数：按访问 IP 归属地统计的访问次数（同一访客多次访问重复计，非去重人数；数据截至 ${escapeHtml(geoData.updatedAt || '')}（每 10 分钟自动更新），全站 ${geoNum(geoData.totalVisitors || 0)} 次访问中可识别归属地的部分），仅作选地区参考。「中国大陆」不含港澳台，港澳台计入「海外及港澳台」。</p>
      </div>`);

  body.innerHTML = `
    <div class="redeem-topline">
      <span class="rt-bal">可用灯火 <b>${d.points || 0}</b> 盏</span>
      <span class="rt-links">
        <button type="button" class="rh-link" id="promoBoardLink">查看投放效果 →</button>
        <button type="button" class="rh-link" id="promoFaqLink">常见问题 →</button>
        <button type="button" class="rh-link" id="promoStatsLink">看分享成绩与达人榜 →</button>
      </span>
    </div>
    <!-- 2026-12-02 16:35 站长要求这行免责说明别压在算价卡上面：挪进下面「详细设置」
         的快捷档位段，跟投放口径说明排一起，默认折叠、不占首屏。文字一个没改——
         「非站方背书」和违规投诉入口都得留在页面上。 -->
    <!-- 2026-12-01 站长对照别站投放页：4 步纵向铺开收到一张「算一算要花多少灯火」卡。
         左栏作品/位置/计费 + 右栏实时算价；数量统一在下方「快捷档位」选（原来的目标曝光数
         跟它重复，站长 12-01 圈掉）。下面的细节全进折叠区，档位、期限、去向、防刷口径、
         FAQ、效果榜一个没少；这张卡和详细设置拼成一块，中间不留空白带。 -->
    <div class="calc-card">
      <div class="calc-main">
        <h2 class="calc-title"><span class="ico">${ic('promo')}</span>算一算要花多少灯火</h2>
        ${planSwitchHtml}
        <div class="calc-field">
          <label>投放作品</label>
          ${workSelectHtml}
        </div>
        <!-- 2026-12-10 站长：位置在前、计费档位在后——先定投哪儿，再定怎么计费/选哪档，
             符合阅读习惯；界面里所有「先在上面投放位置点一张卡」的提示也是按这个顺序写的。 -->
        <div class="calc-field">
          <label>投放位置 <small>${noSlot ? '还没选 · 在下面点一张卡（不默认选中）' : `当前：${escapeHtml(cfg.name || '')}`}</small></label>
          ${pillsHtml}
          ${adviceHtml}
        </div>
        ${calcModeHtml}
        ${calcGeoHtml}
        ${calcWarnHtml}
        <!-- 2026-12-10：灯火包挪到独立页 /lamp-shop，投放页只留入口，别把买灯火和算价挤在一屏 -->
        ${(() => {
          // 2026-12-14 站长圈图说旧卡「没有买的欲望」：只喊「灯火不够」既不讲差多少，
          // 也不讲一包多少钱。这里把本次差额和服务端真实档位价摆到眼前，价格一律从
          // 已加载的 xpayData 现算（改价不用改前端）；灯小铺页的 .lp-hero 保持原样。
          const goods = ((xpayData && xpayData.goods) || []).filter(g => g && g.kind === 'lamp')
            .slice().sort((a, b) => (Number(a.lamps) || 0) - (Number(b.lamps) || 0)).slice(0, 3);
          const offers = goods.map(g => ({
            yuan: (Number(g.priceFen) || 0) / 100,
            lamps: Number(g.lamps) || 0
          })).filter(o => o.yuan > 0 && o.lamps > 0);
          const bestUnit = offers.length ? Math.min.apply(null, offers.map(o => o.yuan / o.lamps)) : 0;
          const offerHtml = offers.map(o => {
            const best = Math.abs(o.yuan / o.lamps - bestUnit) < 1e-9;
            const price = o.yuan.toFixed(o.yuan % 1 ? 2 : 0);
            return `<span class="lps-offer${best ? ' best' : ''}"><b>¥${price}</b><span>${o.lamps.toLocaleString('zh-CN')} 盏灯火</span>${best ? '<span class="lps-best">单盏最低</span>' : ''}</span>`;
          }).join('');
          const fromHtml = offers.length ? `<span class="lps-from">¥${offers[0].yuan.toFixed(offers[0].yuan % 1 ? 2 : 0)} 起 · ${offers[0].lamps.toLocaleString('zh-CN')} 盏灯火</span>` : '';
          const gap = noSlot ? 0 : Math.max(0, curTotal - balNow);
          const title = gap > 0
            ? `再补 <em>${gap.toLocaleString('zh-CN')}</em> 盏，就能投出去`
            : '给作品多添一把火，让对的人看见';
          return `
        <div class="redeem-sec lp-sec lp-entry">
          <div class="lps-card">
            <div class="lps-main">
              <span class="lps-kicker"><span class="ico">${ic('lamp')}</span>灯火小铺 · 站内通用</span>
              <h3 class="lps-title">${title}</h3>
              <p class="lps-sub">投推荐位、送作品、解锁付费内容都能用；微信扫码或支付宝付款，灯火立刻到账。</p>
              ${offerHtml ? `<div class="lps-offers">${offerHtml}</div>` : ''}
            </div>
            <div class="lps-side">
              ${fromHtml}
              <a class="btn-primary lp-buy lps-btn" href="/lamp-shop" target="_blank" rel="noopener">去挑一包灯火 ›</a>
              <span class="lps-note">付款秒到 · 灯火全站通用</span>
            </div>
          </div>
        </div>`;
        })()}
      </div>
      <aside class="calc-aside">
        <div class="redeem-foot">${redeemFootHtml()}</div>
      </aside>
    </div>
    <!-- 2026-12-02 站长要求预览示意图「跟着屏幕滚动，让人一直看到效果」：
         示意图从算价卡右栏提出来单独成轨，CSS 里 sticky 常驻；窄屏回到算价卡下方原位。 -->
    <aside class="promo-sticky-rail">
      <div class="calc-preview-box">
        <div class="redeem-preview" aria-hidden="true">
          ${redeemPreviewHtml()}
          <div class="rp-note">${previewNoteHtml}</div>
        </div>
      </div>
    </aside>
    <!-- 2026-12-02 站长要求「详细设置」整块折叠去掉：档位/期限/去向/计费口径直接展开，
         别再让人多点一下。保留 .calc-detail-fold 的 Card 外观，只是换成普通 div。 -->
    <div class="calc-detail-fold redeem-detail-open">
      <div class="redeem-grid">
        <div class="redeem-steps">
          <div class="redeem-sec">
            <!-- 2026-12-02：快捷档位已挪到上面「计费方式与档位」一行，这里只留期限和口径说明 -->
            <div class="redeem-sec-head">投放期限<span>${cfg.walletBilled ? '最多 24 小时 · 按次从余额扣费' : cfg.fixedDays ? ((cfg.packDays && cfg.packDays.length) ? `天数跟着档位：${(cfg.showPacks || []).map((v, i) => `${Math.round(v / (cfg.showViews || 1) * (cfg.showPoints || 1))} 次曝光档 ${packDayOf(cfg, i)} 天`).join(' / ')}` : `固定 ${cfg.maxDays || 30} 天 · ${(cfg.showPacks || [])[0] || 0} 盏一档${unitDisc ? ` · ${unitDisc.label}（原价 ${unitDisc.orig} 盏）` : ''}`) : `默认 14 天 · 单价 ${showUnit}`}</span></div>
            ${daysHtml}
            <p class="rmode-note">${modeNote}</p>
            <p class="rmode-note redeem-disclaimer"><b>灯火推广位为作者自荐，非站方背书。</b>卡片会显示作者署名，方便你辨认信息来源；发现违规内容可在作品页底部投诉。</p>
          </div>
        </div>
        <aside class="redeem-side">
          <div class="redeem-cap-tip">
            <b>防刷保护</b>
            <span>同一个人（登录按账号，没登录按 IP），一天最多消耗你 <i>${d.dayCapViews || 1} 次曝光</i>、<i>${d.dayCapClicks || 3} 次点击</i>；超出后作品照常展示、点击照常记录，但<b>不再扣你的灯火</b>。你买的次数只会被更多不同的人消耗。另外你自己点自己的作品，也一样不消耗灯火。</span>
          </div>
          ${summaryHtml}
        </aside>
      </div>
    </div>
    ${xpaySectionHtml()}
    <!-- 2026-12-02 站长：原「为什么值」折叠卡整块挪进页首「常见问题」弹窗做第四问，这里不再单独占一块。
         页底「别人的投放成绩 · 常见问题」折叠区也撤了，两个入口都挪到页首弹窗：
         效果榜走「查看投放效果」，问答走「常见问题」，算价卡下面直接接「我的投放」。 -->
    <div class="redeem-sec" id="promoMine">
      <div class="redeem-sec-head">我的投放</div>
      ${mineHtml}
    </div>
    ${promoMerchantsHtml()}`;
  // 标记容器：只有登录态这张带预览轨的版式才切两栏常驻，别把游客页也挤窄。
  body.classList.add('has-sticky-preview');

  // 算价卡挪到 body 上做底部固定栏：#promoteView 的进场动画（transform）会给
  // fixed 子元素造出包含块，留在视图里就会按整页高度定位、根本不贴在视口底部。
  // 每次 renderRedeem 都会重建这张卡，所以先收掉上一条再挪新的，按钮 id 不变、下面的绑定照旧。
  const oldFootBar = document.body.querySelector(':scope > .promo-fixed-bar');
  if (oldFootBar) oldFootBar.remove();
  const footBar = document.querySelector('#promoteView .calc-aside .redeem-foot');
  if (footBar) {
    footBar.classList.add('promo-fixed-bar');
    document.body.appendChild(footBar);
  }

  bindPromoBoard(body, 'scroll');
  const xg = $('xpayGoMini');
  if (xg) xg.onclick = () => { const m = $('miniModal'); if (m) showModal(m); };
  // 灯火包：每张卡独立出码（scene 带包 id，扫码后小程序自动选中这个包）
  bindLampTabs(body);
  // 只绑真正带 data-product 的扫码按钮：投放页那个「去购买灯火」入口也是 lp-buy 外观，
  // 但它是跳 /lamp-shop 的链接，不能当扫码按钮劫持（2026-12-10 灯火页拆出）。
  body.querySelectorAll('.lp-buy[data-product]').forEach(btn => {
    btn.onclick = () => openLampScanBuy(btn.dataset.product);
  });
  body.querySelectorAll('[data-rwork]').forEach(el => {
    el.onclick = () => {
      redeemSel.workId = el.dataset.rwork;
      // 换作品后链接候选可能变了，统一交给 normalizeRedeemSel() 兜底
      renderRedeem();
    };
  });
  // 算价卡的作品下拉：换作品后链接候选可能变了，同样交给 normalizeRedeemSel() 兜底
  const workSel = body.querySelector('[data-rwork-select]');
  if (workSel) workSel.onchange = () => {
    redeemSel.workId = workSel.value;
    renderRedeem();
  };
  // 第 4 步「回到计费方式」：只滚回算价卡并高亮「按点击」，不替用户切换——
  // 计费一换合计跟着变，静默切换用户未必察觉（2026-12-02 站长要求）。
  body.querySelectorAll('[data-rgoto="mode"]').forEach(el => {
    el.onclick = () => {
      redeemModeGuide = true;
      renderRedeem();
      const field = document.getElementById('calcModeField');
      const pill = field && field.querySelector('[data-rmode="click"]');
      if (field) field.scrollIntoView({ behavior: 'smooth', block: 'center' });
      if (pill) pill.focus({ preventScroll: true });   // 键盘焦点也落过去，别让人不知道切到哪了
    };
  });
  // 投放方式：按曝光（按效果计费 · 可选定点地区）/ 按位置固定（固定位 + 固定档期）。
  // 切方式时清掉位置与档位：两类位不重叠，留着上一个方式的位会被归一化清空、反而看不出为什么合计归零。
  body.querySelectorAll('[data-rplan]').forEach(el => {
    el.onclick = () => {
      const p = el.dataset.rplan === 'fixed' ? 'fixed' : 'exposure';
      if (p === redeemPlan()) return;
      redeemSel.plan = p;
      redeemSel.slot = ''; redeemSel.views = 0; redeemSel.clicks = 0; redeemSel.days = 0;
      if (p === 'fixed') redeemSel.geo = [];
      redeemModeGuide = false;
      renderRedeem();
      showToast(p === 'fixed' ? '已切到「按位置固定」：只列固定档期位，一档一价' : '已切到「按曝光」：只卖曝光包，可选投放城市定点');
    };
  });
  // 定点投放地区：多选（并集），再点一次取消；点「不限地区」清空（默认）。每次改选整版重绘，右栏摘要/档位价/合计立刻带上 +1 盏。
  body.querySelectorAll('[data-rgeo]').forEach(el => {
    el.onclick = () => {
      const k = el.dataset.rgeo || '';
      if (redeemMode() !== 'view') { showToast('定点投放只支持「曝光包（按曝光）」，先在计费方式里点回「按曝光」', undefined, 'err'); return; }
      let keys = geoKeys().filter(x => geoItemOf(x));
      if (!k) { if (!keys.length) return; keys = []; }
      else if (keys.includes(k)) keys = keys.filter(x => x !== k);
      else keys.push(k);
      redeemSel.geo = keys;
      renderRedeem();
    };
  });
  // 计费方式开关：用户自己点才算切换；从上面的带路入口过来的，切完明说花费从多少变成多少
  body.querySelectorAll('[data-rmode]').forEach(el => {
    el.onclick = () => {
      const m = el.dataset.rmode === 'click' ? 'click' : 'view';
      if (m === redeemMode()) {
        if (redeemModeGuide) { redeemModeGuide = false; renderRedeem(); }
        return;
      }
      const before = redeemTotal().price;
      const guided = redeemModeGuide;
      redeemModeGuide = false;
      redeemSel.mode = m;
      redeemSel.views = 0; redeemSel.clicks = 0;   // 让归一化挑该模式下的默认档位
      renderRedeem();
      if (guided) showToast(`已切到${m === 'click' ? '点击包' : '曝光包'}：合计从 ${before} 盏变成 ${redeemTotal().price} 盏`);
    };
  });
  // 2026-12-22 20:55 「广告去向」区已去掉，原 data-rtarget / data-rlink 绑定一并撤掉。
  body.querySelectorAll('[data-rslot]').forEach(el => {
    el.onclick = () => {
      if (el.disabled || el.dataset.rslot === redeemSel.slot) return;
      redeemSel.slot = el.dataset.rslot;
      // 计费模式保留，只把档位清空换该位置的默认档；小程序位不支持外链由归一化统一处理
      redeemSel.views = 0; redeemSel.clicks = 0;
      redeemSel.days = 0;   // 期限回到该位置的默认（自选位给满额），别把上一位的天数带过来
      renderRedeem();
    };
  });
  body.querySelectorAll('[data-rviews]').forEach(el => {
    el.onclick = () => {
      redeemSel.mode = 'view';
      redeemSel.views = parseInt(el.dataset.rviews, 10) || 0;
      // 包段位：档位即天数，点哪档就把期限同步成那档的天数（零/空表示普通位，走了也不会变）。
      const pd = parseInt(el.dataset.rpackdays, 10) || 0;
      if (pd > 0) redeemSel.days = pd;
      redeemSel.clicks = 0;
      renderRedeem();
    };
  });
  body.querySelectorAll('[data-rclicks]').forEach(el => {
    el.onclick = () => {
      redeemSel.mode = 'click';
      redeemSel.clicks = parseInt(el.dataset.rclicks, 10) || 0;
      redeemSel.views = 0;
      renderRedeem();
    };
  });
  // 自定义次数输入框（预设档旁边的「自定义」）：输入实时改档位、只刷新合计不整版重绘（整版重绘会丢焦点）；
  // 失焦时把数字钳回 1..上限，清空了就把框里恢复成当前档位，别让人以为没填上。
  body.querySelectorAll('.rp-input').forEach(el => {
    const kind = el.dataset.rqty === 'clicks' ? 'clicks' : 'views';
    const max = parseInt(el.max, 10) || 0;
    const packEl = el.closest('.redeem-pack');
    const priceEl = packEl ? packEl.querySelector('small') : null;
    const syncCustom = () => {
      const v = Math.round(parseFloat(el.value));
      const valid = Number.isFinite(v) && v >= 1 && v <= max;
      const attr = kind === 'views' ? 'rviews' : 'rclicks';
      let onPreset = false;
      body.querySelectorAll(kind === 'views' ? '[data-rviews]' : '[data-rclicks]').forEach(b => {
        const hit = valid && parseInt(b.dataset[attr], 10) === v;
        b.classList.toggle('is-on', hit);
        if (hit) onPreset = true;
      });
      if (packEl) packEl.classList.toggle('is-on', valid && !onPreset);
      if (priceEl && valid) priceEl.textContent = kind === 'views'
        ? `1-${max} 次 · ${Math.round(v / (curSlotCfg().showViews || 1) * (curSlotCfg().showPoints || 1))} 灯火`
        : `1-${max} 次 · ${v * effClickUnit()} 灯火`;
      // 合计和购买按钮在 .redeem-foot 里，单独重绘 + 重绑（同 renderRedeem 尾部的绑法）
      const foot = body.querySelector('.redeem-foot');
      if (foot) {
        foot.innerHTML = redeemFootHtml();
        const go = $('redeemGo');
        if (go) go.onclick = () => submitRedeem(go);
      }
    };
    el.addEventListener('input', () => {
      const v = Math.round(parseFloat(el.value));
      if (!Number.isFinite(v) || v < 1) return;   // 删到一半的半截状态别误清档位
      const clamped = Math.min(max, v);
      if (kind === 'views') { redeemSel.mode = 'view'; redeemSel.views = clamped; redeemSel.clicks = 0; }
      else { redeemSel.mode = 'click'; redeemSel.clicks = clamped; redeemSel.views = 0; }
      syncCustom();
    });
    el.addEventListener('change', () => {
      const v = Math.round(parseFloat(el.value));
      if (!Number.isFinite(v) || v < 1) { el.value = kind === 'views' ? (redeemSel.views || '') : (redeemSel.clicks || ''); syncCustom(); return; }
      el.value = Math.max(1, Math.min(max, v));
      syncCustom();
    });
  });
  // 投放期限（只有两个首页第一格有这排按钮）：预设档整版重绘没问题；「自定义」输入格
  // 和上面自定义次数同一套交互——输入实时改天数、只刷提示行与合计，不整版重绘（重绘会丢焦点）；
  // 失焦时把数字钳回 1..上限，清空了就把框里恢复成当前天数，别让人以为没填上。
  body.querySelectorAll('.rd-input').forEach(el => {
    const max = parseInt(el.max, 10) || 14;
    const wrap = el.closest('.redeem-day');
    const smallEl = wrap ? wrap.querySelector('small') : null;
    const syncDays = () => {
      const v = Math.round(parseFloat(el.value));
      const valid = Number.isFinite(v) && v >= 1 && v <= max;
      let onPreset = false;
      body.querySelectorAll('[data-rdays]').forEach(b => {
        const hit = valid && parseInt(b.dataset.rdays, 10) === v;
        b.classList.toggle('is-on', hit);
        if (hit) onPreset = true;
      });
      if (wrap) wrap.classList.toggle('is-on', valid && !onPreset);
      if (smallEl && valid) smallEl.textContent = `${v} 天`;
      if (valid) {
        redeemSel.days = v;
        const tip = body.querySelector('.rd-tip');
        if (tip) {
          const c = curSlotCfg();
          const occ = !!c.exclusive && !!c.occupied && !c.occupiedMine;
          tip.innerHTML = occ
            ? `你选的是<b>${v} 天</b>：现在先排队，<b>从轮到你那天</b>才开始算天数，等待期不占。`
            : `按次算钱不变，随时可以撤下，没用完的按原价退回；<b>${v} 天</b>后自动下线，剩下的灯火一起退回。`;
        }
        const foot = body.querySelector('.redeem-foot');
        if (foot) {
          foot.innerHTML = redeemFootHtml();
          const go = $('redeemGo');
          if (go) go.onclick = () => submitRedeem(go);
        }
      }
    };
    el.addEventListener('input', () => {
      const v = Math.round(parseFloat(el.value));
      if (!Number.isFinite(v) || v < 1) return;   // 删到一半的半截状态别误改天数
      syncDays();
    });
    el.addEventListener('change', () => {
      const v = Math.round(parseFloat(el.value));
      if (!Number.isFinite(v) || v < 1) { el.value = redeemSel.days || ''; syncDays(); return; }
      el.value = Math.max(1, Math.min(max, v));
      syncDays();
    });
  });
  body.querySelectorAll('[data-rdays]').forEach(el => {
    el.onclick = () => {
      redeemSel.days = parseInt(el.dataset.rdays, 10) || 0;
      // 固定包段位（页脚徽章/站头横幅）：下面这天数的按钮 = 选套餐，同步切档位和价格，
      // 不然「投放期限」点了 30 天、上面档位和合计还停在 7 天，两处对不上（2026-12-09 站长要「下面直接选 7/30 天」）。
      const dv = parseInt(el.dataset.rdayviews, 10) || 0;
      if (dv > 0) { redeemSel.mode = 'view'; redeemSel.views = dv; redeemSel.clicks = 0; }
      renderRedeem();
    };
  });
  body.querySelectorAll('[data-rcancel]').forEach(el => {
    el.onclick = () => cancelRedeem(el.dataset.rcancel);
  });
  body.querySelectorAll('[data-rpeek]').forEach(el => {
    el.onclick = () => peekRedeem(el.dataset.rpeek, el.dataset.rwork);
  });
  // 位置卡标题旁的「查看投放效果」：出一张直达该小程序页面的码（stopPropagation 别误选这个位）
  body.querySelectorAll('[data-slotqr]').forEach(el => {
    el.onclick = e => {
      e.preventDefault();
      e.stopPropagation();
      openMiniPeekQr(el.dataset.slotqr);
    };
  });
  // 2026-12-03 网页位「看效果 ↗」：位置卡上那枚按站长要求撤掉了，算价卡里的先留着。
  // 效果榜那排 data-adspot 绑定限定在 .promo-board 内，算价卡不在这个范围，单独绑；
  // stopPropagation 别让点「看效果」变成选中这个位置。
  body.querySelectorAll('.calc-pill [data-adspot]').forEach(el => {
    el.onclick = e => {
      e.preventDefault();
      e.stopPropagation();
      openAdspotPreview(el.dataset.adspot);
    };
  });
  const smb = $('shareMyWork');
  if (smb) smb.onclick = openSharePick;
  const fgc = $('faqGiftCode');
  if (fgc) fgc.onclick = () => openGiftCode();
  const psl = $('promoStatsLink');
  if (psl) psl.onclick = () => openStats('promo');
  // 2026-12-02 顶部链接直接弹窗：效果榜 / 常见问题都不再展开页底折叠区
  const pbl = $('promoBoardLink');
  if (pbl) pbl.onclick = openPromoBoardModal;
  const pfl = $('promoFaqLink');
  if (pfl) pfl.onclick = openPromoFaqModal;
  const mm = $('promoMineMore');
  if (mm) mm.onclick = () => openPromoMineModal(1);
  const go = $('redeemGo');
  if (go) go.onclick = () => submitRedeem(go);
  // 从「我的主页 → 我的推荐」跳过来的：直接滚到「我的投放」记录区，
  // 别让人自己在一整页选作品/选位置里找账本（只滚一次，后续重绘不再抢滚动位置）
  if (promoFocusMine) {
    promoFocusMine = false;
    const mineEl = $('promoMine');
    if (mineEl) setTimeout(() => mineEl.scrollIntoView({ block: 'start', behavior: 'smooth' }), 80);
  }
}

// ---------- 「看效果」：投出去了，带用户亲眼确认广告真的在跑 ----------
// 详情位的广告只出现在别人的作品详情页（打开自己的作品时不展示，多条广告每次随机抽一条），
// 用户自己刷半天可能碰不到，所以这里直接随机打开一件别人的作品让他看；
// 榜单位/首页第一格位置固定，直接带过去看。
async function peekRedeem(slot, workId) {
  // 2026-12-01 rank 拆分后：榜单位置按新 key 带路（rank-top 页头通栏 / rank-side 右栏都在星梦榜页），
  // 老 rank 单也落这里——它通配的四个面里星梦榜最直观
  if (slot === 'rank' || slot === 'rank-top' || slot === 'rank-side') {
    navigate('/rank');
    showToast('你的推荐就在榜单页（PC 宽屏在右栏竖排，窄屏在页头下方）');
    return;
  }
  if (slot === 'random-web') {
    // 随机位每次展示只落一个面：带去榜单页（七面之一），说清「多刷几次、七个面都可能碰到」。
    // 别像定点位那样假装"就在这儿"，也别让用户在几个页面间来回找。
    navigate('/rank');
    showToast('你投的是随机位：每次展示在榜单右栏 / 酒馆右栏 / 创作者右栏 / 合集右栏 / 作品详情页 / 酒馆帖子右栏 / 每日之星右栏里随机落一个，多刷新几次就可能碰到（PC 宽屏才分栏）');
    return;
  }
  if (slot === 'bar-side' || slot === 'cr-side' || slot === 'topics-side' || slot === 'bar-post') {
    // 各右栏位各自带路：酒馆右栏 → /bar；书架右栏 → /creators；合集右栏 → /topics；帖子右栏 → 回到帖子页（历史栈）
    if (slot === 'bar-side') navigate('/bar');
    else if (slot === 'cr-side') navigate('/creators');
    else if (slot === 'topics-side') navigate('/topics');
    else history.back();
    showToast('你的推荐卡在页面右栏竖排展示（电脑宽屏才分栏）');
    return;
  }
  if (slot === 'discover-first' || slot === 'discover-line') {
    navigate('/discover');
    showToast(slot === 'discover-first'
      ? '你的作品卡就在专区页作品网格的第一个位置'
      : '你的一行推荐就在专区页顶部（移动端在专栏条下方，PC 在筛选栏下方）');
    return;
  }
  if (slot === 'hero') {
    // 首屏叠层卡：带去首页首屏，把投放者自己的卡翻到最前面，别再误落进「详情位」兜底分支
    if (zmPath() !== '/') navigate('/');
    setTimeout(() => window.scrollTo({ top: 0, behavior: 'smooth' }), 60);
    if (window.innerWidth < 1024) {
      showToast('首屏叠层卡只在电脑宽屏显示；用电脑打开首页，首屏右列那叠卡里带「自荐」角标的就是你的');
      return;
    }
    // 从 SSR 子页切回首页时 heroDeckCtrl 可能是异步兜底才建好，等它就绪再翻卡
    const focus = () => {
      if (heroDeckCtrl && workId && heroDeckCtrl.peekWork(workId)) {
        showToast('你的作品卡已翻到首屏最前面（带「自荐」角标），暂停 20 秒给你看');
      } else {
        showToast('你的作品卡在首页首屏右列那叠轮播里，轮到带「自荐」角标的就是；20 秒换一张');
      }
    };
    if (heroDeckCtrl) focus();
    else {
      let waited = 0;
      const t = setInterval(() => {
        waited += 200;
        if (heroDeckCtrl || waited >= 3000) { clearInterval(t); focus(); }
      }, 200);
    }
    return;
  }
  if (slot === 'list-first' || slot === 'mini-home-first') {
    if (zmPath() !== '/') navigate('/');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    showToast(slot === 'list-first' ? '你的作品卡就在首页列表第一格' : '你的作品卡在小程序首页作品流第一格（网页上看不到，要在微信里打开小程序）');
    return;
  }
  if (slot === 'mini-rank-line' || slot === 'mini-feat-line' || slot === 'mini-line-combined') {
    const where = slot === 'mini-rank-line' ? '榜单分段栏下方'
      : slot === 'mini-feat-line' ? '发现页顶部' : '榜单和专区页两处';
    showToast(`这个位展示在微信小程序里（网页上看不到）；上线后打开小程序，${where}能看到你那一行`);
    return;
  }
  if (slot === 'footer-badge') {
    // 页脚位全站每页都有：回首页直接拉到底，那排徽章旁边带「作者自荐」眉标的就是自己的
    if (zmPath() !== '/') navigate('/');
    setTimeout(() => {
      const f = document.querySelector('.site-footer');
      if (f) f.scrollIntoView({ block: 'end', behavior: 'smooth' });
      else window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
    }, 80);
    showToast('你的作品卡在页面最底部友链区，和新趣集 / CakeGrowth 徽章并排（带「作者自荐」眉标）');
    return;
  }
  // 详情位：随机开一件别人的热门作品
  try {
    // 2026-12-23：演示只需要随机开一件别人的热门作品，取热门第一页 24 件即可，不再拉全站全量
    const items = (await (await fetch('/api/works?sort=hot&pageSize=24&brief=1')).json()).items || [];
    const others = items.filter(w => !w.owned);
    if (!others.length) { showToast('暂时没有其他作品可以看，稍后再试'); return; }
    showToast('详情页广告每次随机展示，多打开几个别人的作品就能刷到你的');
    openWork(others[Math.floor(Math.random() * others.length)].id);
  } catch {
    showToast('加载失败，请稍后再试', undefined, 'err');
  }
}

// ---------- 「查看投放效果」：小程序位专用 ----------
// 小程序里的页面在网页上看不到（这里不是 /mini/:id 那种能直接打开的体验页），
// 就按位出一张直达对应页面的码：首页 / 酒馆 / 详情 / 星梦榜 / 发现，扫码亲眼确认。
// 弹窗懒建一次复用；码由 /api/mini/peek-qr 出，服务端按位缓存，同一位只真正调微信一次。
const MINI_PEEK_TIPS = {
  'mini-home-first': '扫开直达小程序首页：你的作品卡就在作品流第一格',
  'mini-bar': '扫开直达小程序造梦酒馆：你的卡位在页头下方、热搜板上方',
  'mini-detail': '扫开直达小程序一件作品详情页：你的一行文字在评论区上方',
  'mini-rank-line': '扫开直达小程序星梦榜：你的一行文字在分段栏下方',
  'mini-feat-line': '扫开直达小程序发现页：你的一行文字在平台/分类筛选下方',
  'mini-line-combined': '旧合并位：上下两张码分别直达星梦榜和发现页，历史投放仍两处展示',
  'promo-ad': '扫开直达小程序「我的」页：点亮「推广补灯」卡，看完广告 +50 盏立即到账（每天最多 3 次）',
  'ck-ad': '扫开直达小程序「我的」页：点签到卡里的「看视频领灯火」，看完立即到账'
};
const MINI_PEEK_TIPS_EN = {
  'mini-home-first': 'Scan to open the Mini Program home: your work card is in the first slot of the feed',
  'mini-bar': 'Scan to open the Tavern in the Mini Program: your slot is below the header and above the hot board',
  'mini-detail': 'Scan to open a work detail page in the Mini Program: your text line sits above the comments',
  'mini-rank-line': 'Scan to open the Mini Program ranking: your text line sits below the segment tabs',
  'mini-feat-line': 'Scan to open the Mini Program Discover page: your text line sits below the platform/category filters',
  'mini-line-combined': 'Legacy combined slot: the two codes open the ranking and Discover pages; existing campaigns still show in both',
  'promo-ad': 'Scan to open the "Me" page in the Mini Program: tap the Promote top-up card and watch an ad for +50 lanterns instantly (up to 3 times a day)',
  'ck-ad': 'Scan to open the "Me" page in the Mini Program: tap "Watch videos for lanterns" on the check-in card and collect instantly after watching'
};
let miniPeekModal = null;

// 一张码的加载过程：先摆骨架（转圈 + 一句话），图真加载完了再亮出来。
// 微信生码第一次要一两秒，对着一个白框干等会让人以为点坏了。
// raw=1 让服务端直接吐图片，浏览器能缓存，同一个位第二次打开是瞬开。
function loadPeekQr(block, key, head, again, uid) {
  const enUi = growEnUi();
  const img = block.querySelector('img');
  const cap = block.querySelector('.mpk-cap');
  const skelText = block.querySelector('.mpk-skel span:last-child');
  block.classList.remove('is-ready', 'is-err');
  skelText.textContent = enUi ? (again ? 'Regenerating…' : 'Generating Mini Program code…') : (again ? '重新生成中…' : '正在生成小程序码…');
  cap.classList.remove('mpk-retry');
  cap.onclick = null;
  cap.textContent = head + (enUi ? 'Mini Program code is being generated…' : '小程序码生成中…');
  img.onload = () => {
    block.classList.add('is-ready');
    cap.textContent = head + (enUi ? (MINI_PEEK_TIPS_EN[key] || 'Scan with WeChat to open the page') : (MINI_PEEK_TIPS[key] || '微信扫码直达对应页面'));
  };
  img.onerror = () => {
    block.classList.add('is-err');
    skelText.textContent = enUi ? 'Could not load this time' : '这次没出来';
    cap.textContent = enUi ? 'Generation failed, tap to retry' : '生成失败，点这里重试';
    cap.classList.add('mpk-retry');
    cap.onclick = () => loadPeekQr(block, key, head, true, uid);
  };
  // uid 是缓存钉子：ck-ad 的码按账号出（scene=ad:<uid>），换个账号登录后 URL 不变的话
  // 浏览器会把上一个账号的码缓存回来（raw 图片缓存一周），带上 uid 让缓存各归各
  img.src = '/api/mini/peek-qr?slot=' + encodeURIComponent(key)
    + (uid ? '&u=' + encodeURIComponent(uid) : '')
    + '&raw=1' + (again ? '&r=' + Date.now() : '');
}

function openMiniPeekQr(slot) {
  if (!miniPeekModal) {
    miniPeekModal = document.createElement('div');
    miniPeekModal.className = 'modal-mask';
    miniPeekModal.style.display = 'none';
    miniPeekModal.innerHTML = `
      <div class="modal modal-mini-peek">
        <div class="modal-head">
          <h2>查看投放效果</h2>
          <button type="button" class="close-btn" title="关闭">✕</button>
        </div>
        <div class="mpk-body">
          <div class="mpk-blocks"></div>
          <p class="mpk-tip">微信扫一扫（在微信里打开本页则长按识别），直达小程序对应页面，亲眼看看你的广告出现在哪。</p>
        </div>
      </div>`;
    document.body.appendChild(miniPeekModal);
    miniPeekModal.querySelector('.close-btn').onclick = () => hideModal(miniPeekModal);
    bindMaskClose(miniPeekModal, () => hideModal(miniPeekModal));
  }
  const blocksBox = miniPeekModal.querySelector('.mpk-blocks');
  const slots = redeemData && Array.isArray(redeemData.slots) ? redeemData.slots : [];
  const s = slots.find(x => x.key === slot);
  // 拆分后每位各出一张码；只有拆分前买的合并单还需要两张码（榜单 + 发现）
  const targets = slot === 'mini-line-combined'
    ? [{ key: 'mini-rank-line', label: '榜单页' }, { key: 'mini-feat-line', label: '发现页' }]
    : [{ key: slot, label: '' }];
  blocksBox.innerHTML = targets.map(() => `
    <div class="mpk-block">
      <div class="mpk-qr">
        <span class="mpk-skel"><span class="spin"></span><span>正在生成小程序码…</span></span>
        <img alt="小程序码" />
      </div>
      <p class="mpk-cap"></p>
    </div>`).join('');
  const blocks = Array.from(blocksBox.querySelectorAll('.mpk-block'));
  showModal(miniPeekModal);
  const enP = growEnUi();
  const trSlotName = x => (enP && window.ZMI18n && window.ZMI18n.t) ? window.ZMI18n.t(x) : x;
  targets.forEach((t, i) => {
    const label = enP ? (t.key === 'mini-rank-line' ? 'Ranking page' : t.key === 'mini-feat-line' ? 'Discover page' : t.label) : t.label;
    const head = (s ? trSlotName(s.name) + ' · ' : '') + (label ? label + (enP ? ': ' : '：') : '');
    loadPeekQr(blocks[i], t.key, head, false);
  });
}

// ---------- 推广补灯引导：兑换页灯火不够时弹出 ----------
// 下单差钱被服务端拒（带 promoAdUnlocked），这次差钱解锁了今天的推广补灯（单次 +50、每天最多 3 次）。
// 弹窗出一张直达小程序「我的」页的码（scene=pad，页内自动亮推广补灯卡），
// 微信内长按识别、PC 微信扫码，领完回来刷新本页就能继续下单——和登录码同一套路径，不开新链路。
// 次数与上限都归服务端（promoAd.left / total），这里只负责把「最多能补到多少」讲清楚。
let promoTopupModal = null;

function openPromoTopup(need, balance, left) {
  const needTxt = Number(need) > 0 ? `这一单要 ${need} 盏，你还有 ${balance != null ? balance : '?'} 盏` : '这一单的灯火还不够';
  const gap = (Number(need) > 0 && balance != null) ? Math.max(0, Number(need) - Number(balance)) : 0;
  if (!promoTopupModal) {
    promoTopupModal = document.createElement('div');
    promoTopupModal.className = 'modal-mask';
    promoTopupModal.style.display = 'none';
    promoTopupModal.innerHTML = `
      <div class="modal modal-mini-peek">
        <div class="modal-head">
          <h2 class="ptop-head">灯火不够？看广告每次补 50 盏</h2>
          <button type="button" class="close-btn" title="关闭">✕</button>
        </div>
        <div class="mpk-body">
          <p class="ptop-need"></p>
          <div class="mpk-block">
            <div class="mpk-qr">
              <span class="mpk-skel"><span class="spin"></span><span>正在生成小程序码…</span></span>
              <img alt="小程序码" />
            </div>
            <p class="mpk-cap"></p>
          </div>
          <p class="mpk-tip"></p>
          <!-- 大额投放（周包/月包几千盏）看广告补不满：给一条「用钱充灯火」的路，
               直接复用本页已有的灯火包区（微信扫码 + 支付宝网页），不新建支付链路（2026-12-01） -->
          <div class="ptop-buy">
            <button type="button" class="btn-primary" id="ptopBuyLamps">用钱充灯火 ›</button>
            <span>1 元 = 100 盏 · 微信 / 支付宝都可以</span>
          </div>
          <p class="ptop-back">领完回来刷新本页，余额就是新数字，可以接着下单。<br />签到、分享作品、上传作品也都能攒灯火。</p>
        </div>
      </div>`;
    document.body.appendChild(promoTopupModal);
    promoTopupModal.querySelector('.close-btn').onclick = () => hideModal(promoTopupModal);
    bindMaskClose(promoTopupModal, () => hideModal(promoTopupModal));
    // 冲灯火：关掉弹窗、跳到独立的灯火小铺页（2026-12-10 从投放页拆出）。
    // 充值到账后灯火页就地刷新余额，回到投放页余额也是新的（共用 state.user.points）。
    promoTopupModal.querySelector('#ptopBuyLamps').onclick = () => {
      hideModal(promoTopupModal);
      navigate('/lamp-shop');
    };
  }
  const block = promoTopupModal.querySelector('.mpk-block');
  const tip = promoTopupModal.querySelector('.mpk-tip');
  const back = promoTopupModal.querySelector('.ptop-back');
  promoTopupModal.querySelector('.ptop-head').textContent = gap > 150 ? '灯火不够？看广告 + 用钱充' : '灯火不够？看广告每次补 50 盏';

  // left 只有服务端真给过才用；没给（老接口 / 未登录）就按「有次数」处理，不要凭空说人领完了
  if (left === 0) {
    // 当天 3 次已经用完了：出码没用，改成直说还能怎么攒，别让人白扫一趟
    block.style.display = 'none';
    tip.textContent = '今天的 3 次推广补灯已经用完了（每天最多补 150 盏），明天在兑换页再差一次钱就能重新解锁。';
    back.innerHTML = '这一单可以先改小一点：少买几档曝光 / 点击，或换个便宜点的位置。<br />签到、分享作品、上传作品也都能攒灯火。';
    promoTopupModal.querySelector('.ptop-need').textContent = needTxt + '——广告这条今天到头了：';
    showModal(promoTopupModal);
    return;
  }

  block.style.display = '';
  tip.textContent = '微信扫一扫（在微信里打开本页则长按识别）→ 直达小程序「我的」页 → 点亮「推广补灯」卡，看完广告 +50 盏立即到账。'
    + '每天最多 3 次、最多补 150 盏，只有下单差钱那天才能领。';
  back.innerHTML = '领完回来刷新本页，余额就是新数字，可以接着下单。<br />签到、分享作品、上传作品也都能攒灯火。';
  // 缺口超过 150（3 次的上限）时直说补不满：别让人一支一支看完三支才发现还差
  const capTxt = gap > 150 ? `差 ${gap} 盏，广告最多补 150 盏，剩下的还得靠签到 / 分享 / 投稿攒。` : '用广告灯补缺口：';
  promoTopupModal.querySelector('.ptop-need').textContent = needTxt + '——' + capTxt;
  showModal(promoTopupModal);
  loadPeekQr(block, 'promo-ad', '', false);
}

// ---------- 签到卡「看广告领灯火」：出码 → 小程序里看 → 回来自动认账 ----------
// 为什么不在网页上放一个「我看完了」的按钮：激励视频只有微信里能播，网页侧的「完成」回调纯属自证，
// 谁都能伪造。所以这里只出码，认账只看服务端额度——adReward.used 真的多了一格才算看过。
// 弹窗开着时每 4 秒拉一次 /api/me/checkin（只读内存里的 share.json，很轻），
// 扫完回来看网页自己就变了，不用教用户「按 F5」。
// 和推广补灯是两笔账：那边是下单差钱才解锁的补灯（单次 +50、最多 3 次），这边是每天都有的 3 次 30/30/40。
let ckAdModal = null;
let ckAdTimer = null;
let ckAdSeen = 0;
let ckAdMiss = 0;   // 连着几轮没看到 used 变大；攒够约 90 秒弹一次排查提示（账号不对最常见）

function stopCkAdPoll() {
  if (ckAdTimer) { clearInterval(ckAdTimer); ckAdTimer = null; }
}

function closeCkAdModal() {
  stopCkAdPoll();
  if (ckAdModal) hideModal(ckAdModal);
}

// 弹窗里那行状态：领灯火看额度，补签看断签情况——同一个弹窗两用，mode 决定口径
function paintCkAdState(ck, mode) {
  const el = ckAdModal && ckAdModal.querySelector('.ckad-state');
  if (!el) return;
  if (mode === 'makeup') {
    const m = (ck && ck.makeup) || {};
    const gap = Number(m.gap) || 0;
    if (!(gap > 0)) {
      el.textContent = m.mode === 'history'
        ? '旧缺勤都补上了，连签已经按补完的天数重算。'
        : '连签已经续上了，回网页直接签今天这一天就行。';
      return;
    }
    if (m.mode === 'history') {
      el.textContent = `旧缺勤 ${gap} 天 · 最近 ${Number(m.window) || 7} 天还能补 ${Number(m.left) || 0} 次`
        + (m.can ? `（先看最早那天 +${Number(m.nextReward) || 0} 盏，补完连签 ${Number(m.streakAfter) || 0} 天）` : '（额度不够补满）');
      return;
    }
    el.textContent = `断签 ${gap} 天 · 最近 ${Number(m.window) || 7} 天还能补 ${Number(m.left) || 0} 次`
      + (m.can ? `（补一天 +${Number(m.nextReward) || 0} 盏，补满就连上）` : '');
    return;
  }
  const a = (ck && ck.adReward) || {};
  const left = a.left == null ? null : Number(a.left);
  const sched = Array.isArray(a.schedule) ? a.schedule : [];
  const stepTxt = sched.some(v => v !== sched[0]) ? `，按 ${sched.join('/')} 递增` : '，每次 30 盏';
  el.textContent = left == null
    ? `每天 3 次${stepTxt.slice(1)}`
    : (left > 0
      ? `今天还剩 ${left} 次（已领 ${Number(a.used) || 0} 次）${stepTxt}，单日最多 ${Number(a.total) || 100} 盏`
      : '今天的 3 次已经领完，明天 0 点刷新');
}

function openCheckinAdQr(mode) {
  if (!state.user) { openAuth('login'); return; }
  const mk = mode === 'makeup';
  const ck = state.user.checkin || {};
  if (mk) {
    // 断签才补；补不满（断太久 / 次数不够）直接拦下，别让人扫了码才发现补不了
    const m = ck.makeup || {};
    if (!(Number(m.gap) > 0)) { showToast('连签没断，不用补签'); return; }
    if (!m.can) {
      showToast(m.reason === 'quota'
        ? `最近 ${Number(m.window) || 7} 天的补签次数不够补满这段空档`
        : (m.mode === 'history'
          ? `这段旧缺勤超过 ${Number(m.limit) || 3} 天，补不回来了`
          : `断签超过 ${Number(m.limit) || 3} 天，补不回来了`));
      return;
    }
  } else {
    const ar = ck.adReward || {};
    if (ar.left != null && Number(ar.left) <= 0) { showToast('今天的 3 次看完了，明天 0 点刷新'); return; }
  }
  if (!ckAdModal) {
    ckAdModal = document.createElement('div');
    ckAdModal.className = 'modal-mask';
    ckAdModal.style.display = 'none';
    ckAdModal.innerHTML = `
      <div class="modal modal-mini-peek">
        <div class="modal-head">
          <h2>看支广告领灯火</h2>
          <button type="button" class="close-btn" title="关闭">✕</button>
        </div>
        <div class="mpk-body">
          <p class="ckad-lead">激励视频只能在微信里播，这一步借小程序走一趟：扫码直达「我的」页，点那张「看视频领灯火」，看完立刻到账。</p>
          <div class="mpk-block">
            <div class="mpk-qr">
              <span class="mpk-skel"><span class="spin"></span><span>正在生成小程序码…</span></span>
              <img alt="小程序码" />
            </div>
            <p class="mpk-cap"></p>
          </div>
          <p class="mpk-tip">微信扫一扫（在微信里打开本页则长按识别）。看完不用截图、也不用回来点按钮——这个窗口开着就会自己认账，余额和「还剩几次」一起变。</p>
          <p class="ckad-acct">注意用<b>绑定过本站账号</b>的微信扫：如果这个微信绑的是别的账号（或现场建了新号），灯火会记到那边，这里不会到账。</p>
          <p class="ckad-state"></p>
          <p class="ckad-late" style="display:none">等了一会儿还没到账？八成是扫码的微信绑的不是当前账号——去「账号设置 → 绑定微信」把当前微信绑上，再回来重新出一张码。</p>
        </div>
      </div>`;
    document.body.appendChild(ckAdModal);
    ckAdModal.querySelector('.close-btn').onclick = closeCkAdModal;
    bindMaskClose(ckAdModal, closeCkAdModal);
  }
  // 同一个弹窗两用：领灯火 / 补签。标题与说明按模式切，码是同一张（都落「我的」页签到卡）
  ckAdModal.dataset.mode = mk ? 'makeup' : 'ad';
  ckAdModal.querySelector('.modal-head h2').textContent = mk ? '看支视频补签' : '看支广告领灯火';
  const mkMode = (ck.makeup || {}).mode;
  ckAdModal.querySelector('.ckad-lead').textContent = mk
    ? (mkMode === 'history'
      ? '补旧缺勤也得借小程序走一趟（网页播不了激励视频）：扫码直达「我的」页，点签到下面那条「看视频补签」，看完自动补上——今天已签不会变，连签按补好的天数重算。'
      : '补签也得借小程序走一趟（网页播不了激励视频）：扫码直达「我的」页，点签到下面那条「看视频补签」，看完自动补上——补的是连签，断的那天照样算数。')
    : '激励视频只能在微信里播，这一步借小程序走一趟：扫码直达「我的」页，点那张「看视频领灯火」，看完立刻到账。';
  ckAdModal.querySelector('.mpk-tip').textContent = mk
    ? '微信扫一扫（在微信里打开本页则长按识别）。看完不用回来点按钮——这个窗口开着就会自己认账，补签进度和灯火一起变。'
    : '微信扫一扫（在微信里打开本页则长按识别）。看完不用截图、也不用回来点按钮——这个窗口开着就会自己认账，余额和「还剩几次」一起变。';
  paintCkAdState(ck, ckAdModal.dataset.mode);
  showModal(ckAdModal);
  loadPeekQr(ckAdModal.querySelector('.mpk-block'), 'ck-ad', '', false, (state.user && state.user.id) || '');
  ckAdModal.querySelector('.ckad-late').style.display = 'none';   // 新开一张码，上一轮的「没到账」排查提示收起来
  // 起点是「现在已用几次」，只认变大（跨天 / 多设备都安全）：补签数次数，领灯火数档位
  ckAdSeen = Number(mk ? (ck.makeup || {}).used : (ck.adReward || {}).used) || 0;
  ckAdMiss = 0;
  stopCkAdPoll();
  ckAdTimer = setInterval(ckAdPoll, 4000);
}

function ckAdPoll() {
  if (!state.user || !ckAdModal || ckAdModal.style.display === 'none') { stopCkAdPoll(); return; }
  const mk = ckAdModal.dataset.mode === 'makeup';
  fetch('/api/me/checkin', { headers: { 'Cache-Control': 'no-cache' } })
    .then(r => r.json())
    .then(d => {
      if (!d) return;
      // 认账只看服务端真实变大的那个计数：领灯火看 adReward.used，补签看 makeup.used
      const cur = Number(mk ? (d.makeup || {}).used : (d.adReward || {}).used) || 0;
      if (cur <= ckAdSeen) {
        paintCkAdState(d, mk ? 'makeup' : 'ad');   // 顺带把冷启动时拿到旧额度的状态纠正过来
        // 一直没到账：多半是扫码的微信绑的不是当前账号，灯火记到那边去了
        if (++ckAdMiss === 24) {
          const late = ckAdModal.querySelector('.ckad-late');
          if (late) late.style.display = '';
        }
        return;
      }
      ckAdMiss = 0;
      const late = ckAdModal.querySelector('.ckad-late');
      if (late) late.style.display = 'none';
      const prevTotal = Number((state.user.checkin || {}).total) || 0;
      let gained = 0;
      if (mk) {
        // 补签发的是「被补那天档位」的灯火，累计签到灯火的差值就是这一笔
        gained = Math.max(0, (Number(d.total) || 0) - prevTotal);
      } else {
        // 递增档（30/30/40）下「次数 × 单价」不再成立：按档位把这一段实实在在加出来
        const sched = Array.isArray(d.adReward && d.adReward.schedule) ? d.adReward.schedule : [30, 30, 40];
        gained = sched.slice(ckAdSeen, cur).reduce((s, v) => s + (Number(v) || 0), 0);
      }
      ckAdSeen = cur;
      state.user.checkin = Object.assign({}, state.user.checkin, d);
      if (typeof d.points === 'number') state.user.points = d.points;
      renderAuthBox();          // 顶部灯火数当场变
      // 整卡重画（ad 块与补签条都在卡里，一次重画到底，别再有第二处替换同一块 DOM）
      repaintCheckinArea(d, d.checkinBoard, d.checkinRank);
      paintCkAdState(d, mk ? 'makeup' : 'ad');
      if (mk) {
        const m = d.makeup || {};
        // 「我的」页那张签到卡是另一套结构，开着就整页重画（和签到后同一套做法）
        const meView = $('meView');
        if (meView && meView.style.display !== 'none') renderMePage();
        const mh = m.mode === 'history';
        showToast(Number(m.gap) > 0
          ? `补签成功 +${gained} 盏 · ${mh ? `还差 ${Number(m.gap)} 天连签才续上` : `还差 ${Number(m.gap)} 天续上，再补 ${Number(m.gap)} 次`}`
          : `补签成功 +${gained} 盏 · ${mh ? `连签已重算到 ${Number(d.streak) || 0} 天` : '连签续上了，记得签今天这一天'}`, undefined, 'ok');
        if (!m.can) stopCkAdPoll();
      } else {
        const ar = d.adReward || {};
        showToast(`+${gained} 盏灯火到账 · 今天还能看 ${Number(ar.left) || 0} 次`, undefined, 'ok');
        if (!Number(ar.left)) stopCkAdPoll();
      }
    })
    .catch(() => { /* 网络抖一下不打断，下一轮再试 */ });
}

// 把签到卡 / 签到小榜按最新状态原地重画（签到成功、补签到账共用）。
// 只影响 .checkin-card 与 .ck-board（统计弹窗里那两块），「我的」页那张卡是另一套结构。
function repaintCheckinArea(d, board, rank, points) {
  const ck = d || {};
  document.querySelectorAll('.checkin-card').forEach(card => {
    const tmp = document.createElement('div');
    tmp.innerHTML = checkinCardHtml(ck);
    const node = tmp.firstElementChild;
    card.replaceWith(node);
    bindCkAdBtn(node);
    bindMakeupBtn(node);
    const b = node.querySelector('#checkinGo');
    if (b) b.onclick = () => doCheckin(r => repaintCheckinArea(r, r.checkinBoard, r.checkinRank, r.points));
  });
  if (Array.isArray(board)) {
    document.querySelectorAll('.ck-board').forEach(bd => {
      const tmp = document.createElement('div');
      tmp.innerHTML = checkinBoardHtml(board, rank);
      bd.replaceWith(tmp.firstElementChild);
    });
  }
  const pc = $('pointsCard');
  if (pc && typeof points === 'number') pc.querySelector('b').textContent = points;
}

// ---------- 从推荐弹窗引导分享：选作品 → 出分享卡片 ----------
// 分享卡片需要作品完整信息（图/简介/作者），列表里只有 id/标题/缩略图，选中后按 id 拉详情
async function shareWorkDirect(id) {
  try {
    const w = await (await fetch('/api/works/' + encodeURIComponent(id) + '?nopv=1')).json();
    if (w.error) { showToast(w.error, undefined, 'err'); return; }
    openShareCard(w);
  } catch {
    showToast('分享卡片生成失败，请重试', undefined, 'err');
  }
}

function openSharePick() {
  const works = redeemData && Array.isArray(redeemData.works) ? redeemData.works : [];
  if (!works.length) { showToast('先提交一件作品，上线后就能分享啦'); return; }
  if (works.length === 1) { shareWorkDirect(works[0].id); return; }
  const modal = $('sharePickModal');
  const body = $('sharePickBody');
  body.innerHTML = works.map(w => `
    <button type="button" class="spp-item" data-spid="${escapeHtml(w.id)}">
      ${w.thumb ? `<img src="${escapeHtml(w.thumb)}" alt="" loading="lazy" />` : '<span class="rw-noimg">无图</span>'}
      <span class="spp-name">${escapeHtml(w.title)}</span>
      <span class="spp-go">生成分享图 ›</span>
    </button>`).join('');
  body.querySelectorAll('[data-spid]').forEach(el => {
    el.onclick = () => { hideModal(modal); shareWorkDirect(el.dataset.spid); };
  });
  $('closeSharePick').onclick = () => hideModal(modal);
  bindMaskClose(modal, () => hideModal(modal));
  showModal(modal);
}

// 「刚发布就买首页第一格」的确认弹窗：首页默认按最新排，这件作品本来就占着置顶之后的第一张卡，
// 这个位置放的正是同一块屏——买它多出来的主要是「推荐」角标，不是位置。
// 不硬拦：灯火是作者自己的，所以留一个「仍然要投」的出口，点它带 ackFresh 重新下单。
let freshPending = null;
function openFreshWarn(info, btn) {
  const m = $('freshModal');
  if (!m) return;
  const ageH = Math.max(1, Math.round((info && info.ageHours) || 0));
  const leftH = Math.max(1, Math.ceil(((info && info.freshHours) || 0) - ((info && info.ageHours) || 0)));
  const isMini = redeemSel.slot === 'mini-home-first';
  const where = isMini ? '小程序首页作品流' : '首页最新列表';
  const slotName = isMini ? '小程序·首页第一格' : '首页第一格';
  const txt = $('freshWarnText');
  if (txt) {
    txt.innerHTML = `
      <p>这件作品刚发布 <b>${ageH} 小时</b>，现在本来就排在${where}的第一屏（置顶作品之后的第一张就是它）。</p>
      <p>「${slotName}」放的正好是同一个位置：花灯火买它，多出来的主要是一张「推荐」角标，位置并没有多。</p>
      <div class="fresh-tip">更划算的做法：先把灯火花在<b>详情页</b>或<b>榜单页顶部</b>——那是新作品自己到不了的地方；等 <b>${leftH} 小时</b>后再回来买第一格，那时它已经被后来的作品顶下去，买的才是真位置。</div>`;
  }
  freshPending = { btn, info };
  $('closeFresh').onclick = () => hideModal(m);
  bindMaskClose(m, () => hideModal(m));
  // 先投详情页：只切位置、不替用户下单，套餐和价钱都留在面板上让他自己确认
  $('freshGoOther').onclick = () => {
    hideModal(m);
    freshPending = null;
    redeemSel.slot = 'detail';
    redeemSel.ext = false;
    redeemSel.link = '';
    renderRedeem();
    showToast('已切到「作品详情页」：新作品自己到不了那儿，这盏灯火花得不重复', undefined, 'ok');
  };
  $('freshGoAnyway').onclick = () => {
    hideModal(m);
    const p = freshPending;
    freshPending = null;
    if (!p || !p.btn || !p.btn.isConnected) return;
    submitRedeem(p.btn, { ackFresh: true });   // 用户自己决定要买：带 ackFresh 放行
  };
  showModal(m);
}

async function submitRedeem(btn, opts) {
  // 2026-12-07 站长：位置不默认选中——没选位置时先拦下（按钮已置灰，这里兜住绕过界面的调用）
  if (!redeemSel.slot) { showToast('先在上面点一张位置卡，选好投放位置再投', undefined, 'err'); return; }
  // 小程序位还在审核：位置能看、能预览，但点了只提示，绝不扣灯火、不生成订单
  const curCfg = curSlotCfg();
  if (slotIsPending(curCfg)) {
    showToast(curCfg.pendingNote || '内测中，暂未开放');
    return;
  }
  normalizeRedeemSel();   // 下单前再归一一次：绕过界面改状态也拿不到「曝光包 + 外链」这种组合
  if (!redeemSel.workId) { showToast('先选一件作品', undefined, 'err'); return; }
  const w = curRedeemWork();
  // 外链去向：传面板上选中的那个登记地址（服务端会再核一遍，不是登记地址直接拒单）
  const link = redeemSel.ext ? (redeemSel.link || affiliateWebLinkOf(w) || (w && w.links && w.links.Web) || (w && w.site) || '') : '';
  if (redeemSel.ext && !link) { showToast('这件作品还没填产品主页 / 下载链接，换回「作品详情页」或先去补链接', undefined, 'err'); return; }
  // 外链必须按点击买：曝光包没有点击额度，服务端会拒单，这里先拦一道给出人话
  const { views: buyViews, clicks: buyClicks } = redeemTotal();
  if (link && buyViews > 0) { showToast('跳产品主页 / 下载链接只能买点击包：曝光包不按点击计费，带不了外链流量', undefined, 'err'); return; }
  if (link && !buyClicks) { showToast('跳产品主页 / 下载链接要先选一个点击包', undefined, 'err'); return; }
  // 2026-12-24：梦友推荐里已有自己的单 → 这次下单直接替换（确认一次；旧单撤下，已扣的灯火不退）
  let replaceMine = false;
  if (curCfg.capacity > 1 && ((redeemData && redeemData.mine) || []).some(r => r.slot === curCfg.key && (r.status === 'active' || r.status === 'queued'))) {
    if (!confirm('你在「梦友推荐」已有一件作品展示中。\n\n替换会立即撤下它（已扣的灯火不退），换成这件？')) return;
    replaceMine = true;
  }
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = '兑换中…';
  // 定点投放（2026-12-22）：只在「按曝光 · 曝光包」下传已选地区 key 数组（空数组 = 不限地区；多选取并集、不加价；服务端按 key 校验并锁 +1 盏/次曝光）
  const geoPick = (redeemPlan() === 'exposure' && redeemMode() === 'view') ? geoKeys().filter(k => geoItemOf(k)) : [];
  const geoPickLabel = geoPick.map(k => (geoItemOf(k) || {}).label || '').filter(Boolean).join('、');
  const reqFp = [redeemSel.workId, redeemSel.views, redeemSel.clicks, redeemSel.slot, link, redeemSel.days, geoPick.join(','), replaceMine ? 1 : 0].join('|');
  if (!redeemReqId || redeemReqFp !== reqFp) {
    redeemReqId = 'rd-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    redeemReqFp = reqFp;
  }
  try {
    const res = await fetch('/api/redeem', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workId: redeemSel.workId, views: redeemSel.views, clicks: redeemSel.clicks, slot: redeemSel.slot, link,
        reqId: redeemReqId,
        // 定点投放地区 key 数组：空 = 全部访客（原价）；选了城市/省份/海外 → 服务端每次曝光多收 1 盏并锁进订单（多选不叠加）
        geo: geoPick,
        // 投放期限（只有两个首页第一格认这个参数）：1-14 天，不改价格；其它位服务端按兜底天数算
        days: redeemSel.days,
        // 用户在「这件作品现在就在第一屏」的弹窗里点了「仍然要投」：带上 ackFresh 才放行
        ackFresh: !!(opts && opts.ackFresh) || undefined,
        // 梦友推荐里已有自己的单：确认过后带 replaceMine，服务端把旧单撤下、新单顶上
        replaceMine: replaceMine || undefined
      })
    });
    const d = await res.json();
    // 刚发布的作品买首页第一格：服务端回 409，弹一次确认（规则在服务端，前端只负责讲人话）
    if (res.status === 409 && d.code === 'fresh') {
      openFreshWarn(d, btn);
      return;
    }
    if (!res.ok) {
      // 灯火不够：这次差钱给今天解锁了推广补灯档（服务端标记），弹引导而非干巴巴的 toast——
      // 扫码进小程序看支广告 +50 盏回来就能继续下单；当天 3 次已用完时 left=0，改讲「补不上了」
      if (d.promoAdUnlocked) { openPromoTopup(d.need, d.balance, d.promoAdLeft); }
      else { showToast(d.error || '兑换失败，请稍后重试', undefined, 'err'); }
      return;
    }
    redeemData = d;
    redeemReqId = ''; redeemReqFp = '';   // 本单已成功落定：下一单换新幂等号
    redeemModeGuide = false;   // 带上来的引导提示别留到下一单
    redeemSel.plan = 'exposure';   // 下一单回到默认方式（按曝光），别把上单的「按位置固定」带过来
    redeemSel.geo = [];   // 定点地区也回到默认「不限地区」，要投城市重新选
    redeemSel.mode = 'view';   // 下一单回到第 3 步的默认值，别把上单的点击包 / 外链带过来
    redeemSel.views = (curSlotCfg().showPacks || [])[0] || 0;
    redeemSel.clicks = 0;
    redeemSel.ext = false;
    redeemSel.link = '';
    redeemSel.days = 0;   // 期限也回到默认满额，别把上单选的天数带过去
    renderRedeem();
    // 2026-12-22 修：这里原来写的是自由变量 slot（submitRedeem 作用域里没有它，只有 openAdspotPreview(slot) 有），
    // 下单成功后必抛 ReferenceError → 落进 catch 报「兑换失败，请检查网络后重试」，可服务端其实已经扣灯火上单了。
    // 要判的是本单买的位置：redeemSel.slot（上面 reset 没有清它，仍是刚买下的那个位）。
    if (redeemSel.slot === 'lite-first') {
      // 极简版只在手机上有「随便看看」第一格，电脑上打开极简版也有（按 Safari/Chrome 都算随便看看），仍直接开 /lite
      // 2026-12-22：电脑访问 /lite 会被 nginx 302 回主站，带 ?pc=0 才放行（广告主在电脑上验收要看得到）
      window.open('/lite?pc=0', '_blank', 'noopener');
      showToast('已新开极简版首页，第一格的「自荐」卡片就是这一位（iPhone 访客看 iOS 作品、安卓访客看安卓作品）');
      return;
    }
    // 榜单页顶部是随机展示：给刚投放的作者在本机钉住自己那条，刷新即可验证生效；
    // 排队中的单子还没上线，不设置（等轮到他自动开始投放后再说）
    if (!d.queued && d.ad && d.ad.id) setMyAdPreview(d.ad, redeemSel.slot);
    // 2026-12-24 站长：下单成功必须让人一眼看到，提示停久一点（4.5 秒），别一眨眼就没了
    const doneBase = d.queued
      ? `已排上队（第 ${d.queuePos || 1} 位），轮到你就自动开始投放`
      : (redeemSel.slot === 'list-first' ? '兑换成功，你的作品已经挂到首页第一格了'
        : redeemSel.slot === 'discover-first' ? '兑换成功，你的作品已经挂到专区页第一格了'
        : redeemSel.slot === 'lite-first' ? '兑换成功，你的作品已经挂到极简版「随便看看」第一格了'
        : redeemSel.slot === 'spotlight' ? '已上线！你的作品正在「梦友推荐」展示'
        // 其余位置（含小程序四个位）用位置名拼，别让小程序位也说成「详情页推荐位」
        : `兑换成功，已投到「${((redeemData.slots || []).find(x => x.key === redeemSel.slot) || {}).name || '推荐位'}」了`);
    // 定点投放：明确告诉作者这单只投给哪些地区的访客（每次曝光多 1 盏已在算价时展示过）
    showToast(geoPick.length && !d.queued ? `${doneBase}（仅投给${geoPickLabel}访客）` : doneBase, 4500, 'ok');
    trackAction('redeem_slot', { slot: String(redeemSel.slot || '').slice(0, 24) });
    loadAds();   // 立刻刷新页面上的广告位
  } catch {
    showToast('兑换失败，请检查网络后重试', undefined, 'err');
  } finally {
    if (btn.isConnected) { btn.disabled = false; btn.textContent = label; }
  }
}

// 2026-12-02：多传一个 onDone，给「我的投放」弹窗里撤单后原地刷新用（页内调用不传）
async function cancelRedeem(id, onDone) {
  const r = ((redeemData && redeemData.mine) || []).find(x => x.id === id);
  const back = redeemRefundOf(r);
  const queued = r && r.status === 'queued';
  const spent = r ? Math.max(0, (r.price || 0) - back) : 0;
  const usedTxt = r && !r.comp && (r.views || 0) === 0 && (r.clicks || 0) > 0
    ? `已点击 ${r.clickUsed || 0} 次`
    : `已曝光 ${r ? r.used || 0 : 0} 次${r && r.clicks ? ` · 已点击 ${r.clickUsed || 0} 次` : (r && r.clicksReal ? ` · 被点开 ${r.clicksReal} 次` : '')}`;
  // 站长代投单没有灯火往来；现金单次数已核销，确认话术各自单独一套
  let msg;
  if (r && r.comp) {
    msg = queued ? '取消排队？\n\n这是站长代投的推荐，不涉及灯火，取消后轮到别人。'
      : '撤下这条推荐？\n\n这是站长代投的推荐（不消耗灯火），撤下后前台立即不再展示。';
  } else if (r && r.paid) {
    msg = queued ? '取消排队？\n\n这一单已经付过钱、次数暂未扣除，取消后会释放位置，但已付的曝光次数不会退回。'
      : `撤下这条推荐？\n\n${usedTxt}。这是现金买的曝光，已核销的次数不会退回、也没有退款入口；撤下后前台立即不再展示。确定不再投了吗？`;
  } else {
    msg = queued ? `取消排队？\n\n这一单还没开始投放，${back} 盏灯火会全额退回，立即到账。`
      : `撤下这条推荐？\n\n这一单花了 ${r ? r.price || 0 : 0} 盏，${usedTxt}，对应消耗 ${spent} 盏；剩下没用的部分退回 ${back} 盏灯火，立即到账。`;
  }
  if (!confirm(msg)) return;
  try {
    const res = await fetch('/api/me/ads/' + encodeURIComponent(id) + '/cancel', { method: 'POST' });
    const d = await res.json();
    if (!res.ok) { showToast(d.error || '撤下失败', undefined, 'err'); return; }
    redeemData = d;
    renderRedeem();
    showToast(d.refunded ? `已撤下，退回 ${d.refunded} 盏灯火` : '已撤下', undefined, 'ok');
    loadAds();
    if (typeof onDone === 'function') onDone();
  } catch {
    showToast('撤下失败，请检查网络后重试', undefined, 'err');
  }
}

// ---------- 活动兑换码：输入码领灯火 ----------
// 头部的灯火徽章、下拉菜单里的余额、推荐面板的余额卡，三处显示的都是同一个数，一起刷
function syncPointsBadge(points) {
  const chip = document.querySelector('.checkin-entry .ck-pts');
  if (chip) chip.innerHTML = lampPtsHtml(points);
  const udPts = document.querySelector('#pointsBtn .ud-pts');
  if (udPts) udPts.textContent = points;
  const pc = $('pointsCard');
  if (pc && pc.querySelector('b')) pc.querySelector('b').textContent = points;
}

// 兑换成功后就地刷新头部灯火徽章、推荐面板的余额卡，并提示到账金额
function refreshPointsUI(points) {
  if (state.user) state.user.points = points;
  syncPointsBadge(points);
}

function openGiftCode() {
  if (!state.user) { openAuth('login'); return; }
  const m = $('giftModal');
  if (!m) return;
  const msg = $('giftMsg');
  msg.style.display = 'none';
  msg.className = 'gift-msg';
  $('giftCodeInput').value = '';
  $('closeGift').onclick = () => hideModal(m);
  bindMaskClose(m, () => hideModal(m));
  $('giftCodeBtn').onclick = submitGiftCode;
  $('giftCodeInput').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); submitGiftCode(); } };
  showModal(m);
  setTimeout(() => $('giftCodeInput').focus(), 60);
}

async function submitGiftCode() {
  const input = $('giftCodeInput');
  const btn = $('giftCodeBtn');
  const msg = $('giftMsg');
  const code = input.value.trim();
  if (!code) {
    msg.style.display = 'block';
    msg.className = 'gift-msg bad';
    msg.textContent = '先填兑换码再点兑换';
    return;
  }
  btn.disabled = true;
  const old = btn.textContent;
  btn.textContent = '兑换中…';
  try {
    const r = await fetch('/api/gift/redeem', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ code })
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || '兑换失败，稍后再试');
    msg.style.display = 'block';
    msg.className = 'gift-msg ok';
    msg.innerHTML = `兑换成功，<b>+${d.reward}</b> 盏灯火已到账 · 当前余额 <b>${d.points}</b> 盏`;
    input.value = '';
    refreshPointsUI(d.points);
    showToast(`兑换成功 +${d.reward} 盏灯火`, undefined, 'ok');
    trackAction('redeem_code');
  } catch (err) {
    msg.style.display = 'block';
    msg.className = 'gift-msg bad';
    msg.textContent = err.message || '兑换失败，稍后再试';
  } finally {
    btn.disabled = false;
    btn.textContent = old;
  }
}

// ---------- 作者数据看板 ----------
// 只看自己的作品（发布 + 认领后归属自己的）：累计数据 + 可选范围的浏览趋势
// days 一起带上：行内小趋势图悬停/点按要显示「哪一天、多少次」，没有日期就只报数值
function statsSparkline(values, days, w = 88, h = 24) {
  if (!values.length) return '';
  const max = Math.max(...values, 1);
  const step = values.length > 1 ? w / (values.length - 1) : w;
  const pts = values.map((v, i) =>
    `${(i * step).toFixed(1)},${(h - (v / max) * (h - 3) - 1.5).toFixed(1)}`).join(' ');
  const dayLabels = (days || []).map(k => k.slice(5).replace('-', '/')).join(',');
  return `<span class="sw-spark-wrap" data-vals="${values.join(',')}"${dayLabels ? ` data-days="${dayLabels}"` : ''}>
    <svg class="sw-spark" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true">
      <polyline points="${pts}" fill="none" stroke="currentColor" stroke-width="1.6"
        stroke-linejoin="round" stroke-linecap="round" /></svg></span>`;
}

// 行内小趋势图的数值提示：和顶部大图同款交互——桌面悬停、手机点一下，
// 点它本身不再触发整行跳作品详情（点行其他空白处仍然跳）
function bindRowSpark(body) {
  body.querySelectorAll('.sw-spark-wrap').forEach(wrap => {
    const svg = wrap.querySelector('svg');
    const vals = (wrap.dataset.vals || '').split(',').map(Number);
    const dayLabels = (wrap.dataset.days || '').split(',');
    const n = vals.length;
    if (!svg || !n) return;
    const tip = document.createElement('div');
    tip.className = 'sw-spark-tip';
    wrap.appendChild(tip);
    let pinTimer = 0;

    const show = idx => {
      const v = vals[idx] || 0;
      const label = dayLabels[idx] || '';
      tip.innerHTML = `<b>${v}</b> 次浏览${label ? `<i>${escapeHtml(label)}</i>` : ''}`;
      // 对齐到折线上的第 idx 个点（statsSparkline 的坐标算法：w=88, h=24）
      // 贴弹窗右缘时往里收：按整个内容区钳制，别让日期被弹窗边裁掉
      const wRect = wrap.getBoundingClientRect();
      const host = wrap.closest('#statsBody');
      const hRect = host ? host.getBoundingClientRect() : wRect;
      const offX = wRect.left - hRect.left;
      const x = n > 1 ? (idx / (n - 1)) * wRect.width : wRect.width / 2;
      const half = tip.offsetWidth / 2 + 2;
      const absX = Math.min(Math.max(offX + x, half), Math.max(half, hRect.width - half));
      tip.style.left = (absX - offX) + 'px';
      tip.style.top = -26 + 'px';
      tip.classList.add('is-on');
      // 高亮当前点：画个小圆点钉在折线上
      let dot = svg.querySelector('.sw-spark-dot');
      if (!dot) {
        dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        dot.setAttribute('class', 'sw-spark-dot');
        dot.setAttribute('r', '2.6');
        svg.appendChild(dot);
      }
      const max = Math.max(...vals, 1);
      const vb = svg.viewBox.baseVal;
      const step = n > 1 ? vb.width / (n - 1) : vb.width;
      dot.setAttribute('cx', (idx * step).toFixed(1));
      dot.setAttribute('cy', (vb.height - (v / max) * (vb.height - 3) - 1.5).toFixed(1));
    };
    const hide = () => {
      tip.classList.remove('is-on');
      const dot = svg.querySelector('.sw-spark-dot');
      if (dot) dot.remove();
    };

    svg.addEventListener('mousemove', e => {
      const r = svg.getBoundingClientRect();
      const ratio = r.width ? (e.clientX - r.left) / r.width : 0;
      show(Math.min(n - 1, Math.max(0, Math.round(ratio * (n - 1)))));
    });
    svg.addEventListener('mouseleave', () => { clearTimeout(pinTimer); hide(); });
    // 手机上没法悬停：点一下出数并停 2.6 秒；拦住冒泡，别把整行点进作品详情
    svg.addEventListener('click', e => {
      e.stopPropagation();
      e.preventDefault();
      const r = svg.getBoundingClientRect();
      const ratio = r.width ? (e.clientX - r.left) / r.width : 0;
      show(Math.min(n - 1, Math.max(0, Math.round(ratio * (n - 1)))));
      clearTimeout(pinTimer);
      pinTimer = setTimeout(hide, 2600);
    });
  });
}

// 顶部趋势折线图：0 日直接贴着底走，不再立一排矮柱子；点数多的时候也不挤成一坨。
// 折线用固定 viewBox + preserveAspectRatio=none 拉伸，文字另用 HTML 画，窄屏上也看得清。
const STATS_LINE_W = 700;
const STATS_LINE_H = 104;
function statsLineY(v, max) {
  return STATS_LINE_H - 8 - (v / max) * (STATS_LINE_H - 16);
}
function statsLineHtml(days, values) {
  const n = values.length;
  const max = Math.max(...values, 1);
  const pts = values.map((v, i) => `${(n > 1 ? i / (n - 1) * STATS_LINE_W : STATS_LINE_W / 2).toFixed(1)},${statsLineY(v, max).toFixed(1)}`);
  const linePts = pts.join(' ');
  const areaPath = `M0,${STATS_LINE_H} L${linePts.replace(/ /g, ' L')} L${STATS_LINE_W},${STATS_LINE_H} Z`;
  const dots = n <= 31 ? pts.map(p => {
    const [cx, cy] = p.split(',');
    return `<circle cx="${cx}" cy="${cy}" r="2.2" class="stats-line-dot" />`;
  }).join('') : '';
  // 7 天全标；30 / 180 天只挑 6 个锚点，首尾一定在
  const labelCount = n <= 7 ? n : 6;
  const idxs = [...new Set(Array.from({ length: labelCount }, (_, i) =>
    Math.round(i * (n - 1) / (labelCount - 1))))].sort((a, b) => a - b);
  const labels = idxs.map(i => {
    const edge = i === 0 ? ' is-first' : i === n - 1 ? ' is-last' : '';
    return `<span class="stats-line-label${edge}" style="left:${(n > 1 ? i / (n - 1) * 100 : 50).toFixed(2)}%">${days[i].slice(5).replace('-', '/')}</span>`;
  }).join('');
  return `<div class="stats-line" data-vals="${values.join(',')}" data-days="${days.join(',')}">
    <svg viewBox="0 0 ${STATS_LINE_W} ${STATS_LINE_H}" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id="statsLineFill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#8b8bf0" stop-opacity=".20" />
          <stop offset="100%" stop-color="#8b8bf0" stop-opacity="0" />
        </linearGradient>
      </defs>
      <path class="stats-line-area" d="${areaPath}" fill="url(#statsLineFill)" />
      <polyline class="stats-line-path" points="${linePts}" fill="none" vector-effect="non-scaling-stroke" />
      <g class="stats-line-dots">${dots}</g>
      <line class="stats-line-guide" x1="0" y1="0" x2="0" y2="${STATS_LINE_H}" vector-effect="non-scaling-stroke" />
      <circle class="stats-line-cursor" cx="0" cy="0" r="4" />
    </svg>
    <div class="stats-line-hit" tabindex="0" role="img" aria-label="浏览趋势折线图，左右方向键可查看每日数值"></div>
    <div class="stats-line-x">${labels}</div>
  </div>`;
}

// 数值提示：桌面悬停、手机点按，键盘左右键也能走；和行内小趋势图同一套口径。
function bindStatsLine(body) {
  const chart = body.querySelector('.stats-chart');
  const line = body.querySelector('.stats-line');
  const svg = line && line.querySelector('svg');
  const hit = line && line.querySelector('.stats-line-hit');
  if (!chart || !svg || !hit) return;
  const vals = (line.dataset.vals || '').split(',').map(Number);
  const dayLabels = (line.dataset.days || '').split(',');
  const n = vals.length;
  if (!n) return;
  const max = Math.max(...vals, 1);
  const tip = document.createElement('div');
  tip.className = 'stats-line-tip';
  chart.appendChild(tip);
  const guide = svg.querySelector('.stats-line-guide');
  const cursor = svg.querySelector('.stats-line-cursor');
  let pinTimer = 0;
  let current = -1;

  const hide = () => {
    tip.classList.remove('is-on');
    guide.style.opacity = 0;
    cursor.style.opacity = 0;
    current = -1;
  };
  const show = idx => {
    idx = Math.min(n - 1, Math.max(0, idx));
    current = idx;
    const v = vals[idx] || 0;
    tip.innerHTML = `<b>${v}</b> 次浏览<i>${dayLabels[idx] || ''}</i>`;
    const x = n > 1 ? idx / (n - 1) * STATS_LINE_W : STATS_LINE_W / 2;
    const y = statsLineY(v, max);
    guide.setAttribute('x1', x); guide.setAttribute('x2', x);
    cursor.setAttribute('cx', x); cursor.setAttribute('cy', y);
    guide.style.opacity = 1;
    cursor.style.opacity = 1;
    // SVG 被横向拉伸过，投影到实际像素再定位气泡；贴边时往里收，别被弹窗裁掉。
    const sRect = svg.getBoundingClientRect();
    const cRect = chart.getBoundingClientRect();
    const absX = (x / STATS_LINE_W) * sRect.width + (sRect.left - cRect.left);
    const absY = (y / STATS_LINE_H) * sRect.height + (sRect.top - cRect.top);
    const half = tip.offsetWidth / 2 + 2;
    tip.style.left = Math.min(Math.max(absX, half), Math.max(half, cRect.width - half)) + 'px';
    tip.style.top = Math.max(0, absY - tip.offsetHeight - 10) + 'px';
    tip.classList.add('is-on');
  };
  const fromClientX = clientX => {
    const r = svg.getBoundingClientRect();
    const ratio = r.width ? (clientX - r.left) / r.width : 0;
    show(Math.round(Math.min(1, Math.max(0, ratio)) * (n - 1)));
  };
  hit.addEventListener('mouseenter', e => { clearTimeout(pinTimer); fromClientX(e.clientX); });
  hit.addEventListener('mousemove', e => { clearTimeout(pinTimer); fromClientX(e.clientX); });
  hit.addEventListener('mouseleave', () => { clearTimeout(pinTimer); hide(); });
  hit.addEventListener('blur', hide);
  // 手机上没悬停：点一下出数，2.6 秒后自己收；别碰纵向滚动。
  hit.addEventListener('touchstart', e => {
    clearTimeout(pinTimer);
    fromClientX(e.touches[0].clientX);
    pinTimer = setTimeout(hide, 2600);
  }, { passive: true });
  hit.addEventListener('touchmove', e => {
    clearTimeout(pinTimer);
    fromClientX(e.touches[0].clientX);
    pinTimer = setTimeout(hide, 2600);
  }, { passive: true });
  hit.addEventListener('click', e => {
    clearTimeout(pinTimer);
    fromClientX(e.clientX);
    pinTimer = setTimeout(hide, 2600);
  });
  hit.addEventListener('keydown', e => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    clearTimeout(pinTimer);
    show(current < 0 ? n - 1 : current + (e.key === 'ArrowRight' ? 1 : -1));
  });
}

// 灯光明细：余额 + 逐笔流水。和「作品数据」无关，没作品也能看，所以单独拉接口。
// 同一「天 + 来源 + 作品」的流水合并成一行——分享访问是一次 +1，一天几十次不合并会把 60 条流水刷满，
// 反而看不出哪笔是打赏、哪笔是买推荐位（那才是用户想找的）。
function pointsLogHtml(d) {
  const pts = Number(d.points || 0);
  const log = Array.isArray(d.log) ? d.log : [];
  const head = `
    <div class="pt-head">
      <div class="pt-bal"><b>${pts}</b><span>当前可用灯火</span></div>
      <button type="button" class="pt-go" id="ptGoRedeem">用灯火换推荐位 <i>›</i></button>
    </div>`;
  if (!log.length) {
    return head + `<div class="stats-empty">
        <div class="stats-empty-icon"><span class="ico">${ic('lamp')}</span></div>
        <p>还没有灯火流水。</p>
        <p class="stats-empty-sub">每日签到、分享作品、邀请好友注册、上传作品都能攒灯火；攒到的每一笔都会记在这里。</p>
      </div>
      <p class="stats-tip">这里只记「已经到账」的灯火，到账即有站内消息提醒。</p>`;
  }
  const dayKeyOf = t => {
    const d0 = new Date(t);
    const m = String(d0.getMonth() + 1).padStart(2, '0');
    const dd = String(d0.getDate()).padStart(2, '0');
    return `${d0.getFullYear()}-${m}-${dd}`;
  };
  const todayK = dayKeyOf(Date.now());
  const yestK = dayKeyOf(Date.now() - 864e5);
  // 先按「天 + 来源 + 作品」聚合，保持流水本身的时间倒序
  const groups = new Map();
  log.forEach(e => {
    const t = Number(e.t) || 0;
    const key = `${dayKeyOf(t)}|${e.kind}|${e.work ? e.work.id : ''}`;
    let g = groups.get(key);
    if (!g) {
      g = { day: dayKeyOf(t), kind: e.kind, work: e.work, text: e.text, n: 0, sum: 0, lastT: t };
      groups.set(key, g);
    }
    g.n += 1;
    g.sum += Number(e.points) || 0;
    if (t > g.lastT) g.lastT = t;
  });
  const rows = [...groups.values()];
  const dayLabel = k => k === todayK ? '今天' : k === yestK ? '昨天' : `${Number(k.slice(5, 7))} 月 ${Number(k.slice(8, 10))} 日`;
  const hm = t => { const d0 = new Date(t); return `${String(d0.getHours()).padStart(2, '0')}:${String(d0.getMinutes()).padStart(2, '0')}`; };
  const bodyRows = rows.map(g => {
    const amt = g.sum;
    const cls = amt >= 0 ? 'is-in' : 'is-out';
    const sign = amt > 0 ? '+' : '';
    const work = g.work
      ? `<a class="pt-work" href="/w/${encodeURIComponent(g.work.id)}" data-nav title="${escapeHtml(g.work.title)}">${escapeHtml(g.work.title)}</a>`
      : '';
    const times = g.n > 1 ? ` ×${g.n} 笔` : '';
    return `<div class="pt-row">
        <div class="pt-main">
          <span class="pt-text">${escapeHtml(g.text)}${times}</span>
          ${work ? `<span class="pt-sub">${work}</span>` : ''}
        </div>
        <div class="pt-right"><span class="pt-time">${hm(g.lastT)}</span><b class="pt-amt ${cls}">${sign}${amt}</b></div>
      </div>`;
  });
  let out = head;
  let lastDay = '';
  bodyRows.forEach((row, i) => {
    const day = rows[i].day;
    if (day !== lastDay) { out += `<div class="pt-day">${dayLabel(day)}</div>`; lastDay = day; }
    out += row;
  });
  // 合计只统计「看得见的这些笔」，说清楚口径，别让用户拿它跟余额对账
  const inSum = rows.reduce((a, g) => a + (g.sum > 0 ? g.sum : 0), 0);
  const outSum = rows.reduce((a, g) => a + (g.sum < 0 ? -g.sum : 0), 0);
  out += `<p class="stats-tip pt-tip">
      这里是最近 <b>${d.max || 60}</b> 笔流水（更早的不再保留）：进账 <b class="pt-in">${inSum}</b> 盏、花掉 <b class="pt-out">${outSum}</b> 盏——只是这段区间的合计，不等于余额。
      <br />灯火到账即生效，不用领取、也不会过期；每笔到账都有站内消息，这里是可以随时翻回去的底账。
    </p>`;
  return out;
}

// 更新 star 奖励：「我的」页 / 作品详情两处直达（2026-11-12 下拉瘦身，个人菜单入口已收编进「我的」页）。
// 原来只能「推荐弹窗 → 看分享成绩与达人榜 → 开源奖励卡」绕三层，全站路径文案还写成
// 旧文案把两个并列弹窗写成了父子路径，作者在站内完全找不到同步入口。
// 现在有自己的 mode='star' 弹窗（标题就是「GitHub star 奖励」），不再借「分享成绩与达人榜」的壳——
// 点「更新 star」却看到一堆分享数据、达人榜，用户会以为点错了入口。
async function openStarSync() {
  if (!state.user) { openAuth('login'); return; }
  const dm = $('detailModal');
  if (dm) hideModal(dm);                        // 从作品详情点进来时先关详情，别两个弹窗叠着
  await openStats('star');                      // 打开即自动同步一次，逻辑在 mode='star' 分支里
}

// 用暗号直接认领：数据看板空状态点「认领」进来的入口。作者手里只有站长发的暗号，
// 不用先在站内翻到那件作品——填对暗号服务端自己找作品，当场归属，不用等审核。
function openClaimByCode() {
  if (!state.user) { openAuth('login'); return; }
  const form = $('claimByCodeForm');
  const modal = $('claimByCodeModal');
  if (!form || !modal) return;
  form.reset();
  showModal(modal);
  setTimeout(() => { const el = form.querySelector('input[name="code"]'); if (el) el.focus(); }, 60);
}

// 顶部浏览趋势的默认范围；切档后记住，下次打开数据板还停在这一档
let statsChartDays = 7;
// 五个浏览位置（逛逛/最新/最热/榜单/推广位）的默认范围，和趋势图分开记：作者可能想趋势看半年、位置看 7 天
let statsSurfaceDays = 7;

async function openStats(mode) {
  mode = ['data', 'promo', 'checkin', 'points', 'star'].includes(mode) ? mode : 'data';   // data = 作品数据 / promo = 分享成绩与达人榜 / checkin = 每日签到 / points = 灯光明细 / star = GitHub star 奖励
  // 2026-12-10：作品数据改成独立整页 /works-data（内容越堆越多，弹窗装不下）。
  // 所有 openStats('data') 一律跳整页；promo/checkin/points/star 仍留在弹窗。
  if (mode === 'data') { navigate('/works-data'); return; }
  if (!state.user) { openAuth('login'); return; }
  const EN = growEnUi();
  const body = $('statsBody');
  $('statsTitle').textContent = mode === 'promo' ? (EN ? 'Sharing stats & leaderboard' : '分享成绩与达人榜')
    : mode === 'checkin' ? (EN ? 'Daily check-in' : '每日签到')
    : mode === 'points' ? (EN ? 'Lantern ledger' : '灯光明细')
    : mode === 'star' ? 'GitHub star rewards'
    : '作品数据';
  body.innerHTML = '<div class="stats-loading">加载中…</div>';
  $('closeStats').onclick = () => hideModal(statsModal);
  // 标题栏兑换码入口只跟签到模式走：其它模式（作品数据/明细/star）不摆这个按钮
  const shg = $('statsHeadGift');
  if (shg) { shg.style.display = mode === 'checkin' ? 'inline-flex' : 'none'; shg.onclick = () => openGiftCode(); }
  bindMaskClose(statsModal, () => hideModal(statsModal));
  showModal(statsModal);

  // 灯光明细有自己的接口：不必等 /api/me/stats 那一大坨（作品、榜单、签到全在里面）
  if (mode === 'points') {
    let pd;
    try {
      pd = await (await fetch('/api/me/points-log', { cache: 'no-store' })).json();
    } catch {
      body.innerHTML = '<div class="stats-loading">加载失败，请稍后重试</div>';
      return;
    }
    if (!Array.isArray(pd.log)) {
      body.innerHTML = '<div class="stats-loading">加载失败，请稍后重试</div>';
      return;
    }
    body.innerHTML = pointsLogHtml(pd) + (EN ? `
      <button type="button" class="pt-star-hint" id="ptGoStar" title="GitHub stars on open-source works can be turned into lanterns: when stars grow, tap Update star rewards to claim them">
        <span class="ico">${ic('lock-open')}</span>
        <span><b>Open source and hosted on GitHub? Stars can buy lanterns</b>: when stars grow, tap "Update star rewards" on the Me page and they credit 1:1; lost stars are not deducted and recovered ones are not paid again. Above 100 stars goes to the site owner unless GitHub is linked and the repo is yours (then up to 500, and beyond that also reviewed once).</span>
        <i>›</i>
      </button>
      <div class="stats-actions">
        <button type="button" class="stats-redeem" id="ptGoRedeem2">Trade lanterns for a spotlight</button>
        <button type="button" class="stats-gift-cta" id="ptGoGift"><span class="ico">${ic('ticket')}</span><span>Have a gift code? Claim lanterns here</span><i>›</i></button>
      </div>` : `
      <button type="button" class="pt-star-hint" id="ptGoStar" title="开源作品的 GitHub star 能换灯火：star 涨了由作者点「更新 star 奖励」领取">
        <span class="ico">${ic('lock-open')}</span>
        <span><b>作品标注开源、源码在 GitHub？star 能换灯火</b>：star 涨了以后在「我的」页点「更新 star 奖励」，按 1:1 到账；掉星不扣、回升不重发，没绑 GitHub 的超过 100 star 转站长核定（绑了又是自己仓库的放宽到 500，再多也要核一次）。</span>
        <i>›</i>
      </button>
      <div class="stats-actions">
        <button type="button" class="stats-redeem" id="ptGoRedeem2">用灯火换推荐位</button>
        <button type="button" class="stats-gift-cta" id="ptGoGift"><span class="ico">${ic('ticket')}</span><span>有兑换码？点这里领灯火</span><i>›</i></button>
      </div>`);
    const go = () => { hideModal(statsModal); openRedeem(); };
    const g1 = $('ptGoRedeem'); if (g1) g1.onclick = go;
    const g2 = $('ptGoRedeem2'); if (g2) g2.onclick = go;
    const g3 = $('ptGoGift'); if (g3) g3.onclick = () => openGiftCode();
    const g4 = $('ptGoStar'); if (g4) g4.onclick = () => openStats('promo');
    return;
  }

  let data, surf;
  try {
    // 位置账跟作品数据一起拉：接口很轻，缺了也不该拖慢/打断整个数据板（2026-12-10）
    [data, surf] = await Promise.all([
      fetch(`/api/me/stats?days=${statsChartDays}`, { cache: 'no-store' }).then(r => r.json()),
      fetch(`/api/me/work-surface-stats?days=${statsSurfaceDays}`, { cache: 'no-store' }).then(r => r.json()).catch(() => ({}))
    ]);
  } catch {
    body.innerHTML = '<div class="stats-loading">加载失败，请稍后重试</div>';
    return;
  }
  if (!Array.isArray(data.works)) {
    body.innerHTML = '<div class="stats-loading">加载失败，请稍后重试</div>';
    return;
  }
  const { totals, days, trend, works } = data;
  const share = data.share || { points: 0, visits: 0, regs: 0, rank: 0 };
  if (state.user && typeof share.points === 'number') {
    state.user.points = share.points;   // 同步头部灯火徽章 + 菜单余额
    syncPointsBadge(share.points);
  }
  const board = Array.isArray(data.board) ? data.board : [];
  const shareCards = `
      <div class="stat-card is-share"><b>${share.visits || 0}</b><span>分享带来访问</span></div>
      <div class="stat-card is-share"><b>${share.scans || 0}</b><span>扫码带来的人</span></div>
      <div class="stat-card is-share"><b>${share.regs || 0}</b><span>邀请注册</span></div>
      <div class="stat-card is-share"><b>${share.promoVisits || 0}</b><span>外宣带来来访</span></div>
      <div class="stat-card is-share" id="pointsCard"><b>${share.points || 0}</b><span>灯火余额${share.rank ? ` · 分享第 ${share.rank} 名` : ''}</span></div>`;
  // 外宣渠道看板：访问本身不发灯火（复制粘贴太容易被自己刷），但要让作者看到哪个平台真的带来了人
  const promoBy = share.promoBy || {};
  const promoTotal = share.promoVisits || 0;
  const promoNeed = share.promoMilestoneAt || 100;
  const plats = (guideData && guideData.platforms) || [];
  const promoCh = Object.keys(promoBy)
    .sort((a, b) => promoBy[b] - promoBy[a]).slice(0, 4)
    .map(k => {
      const p = plats.find(x => x.key === k);
      return escapeHtml(p ? String(p.name).split(' · ')[0] : k) + ' ' + promoBy[k];
    })
    .join(' · ');
  const promoLine = EN
    ? `<p class="stats-tip"><span class="ico">${ic('megaphone')}</span> Outreach pack brought <b>${promoTotal}</b> visitors${promoCh ? ` (${promoCh})` : ''}`
      + `${share.promoRegs ? `, of whom ${share.promoRegs} signed up` : ''}.`
      + `${share.promoMilestone ? 'Your outreach milestone reward has been credited.' : `Reach ${promoNeed} visitors in total to claim a one-time milestone reward; signups from outreach links earn the referrer an extra +${share.promoRegBonus || 50} lanterns.`}</p>`
    : `<p class="stats-tip"><span class="ico">${ic('megaphone')}</span> 外宣包带来 <b>${promoTotal}</b> 人来访${promoCh ? `（${promoCh}）` : ''}`
      + `${share.promoRegs ? `，其中注册 ${share.promoRegs} 人` : ''}。`
      + `${share.promoMilestone ? '外宣里程碑奖励已到账' : `累计满 ${promoNeed} 人可领一次性里程碑奖励；外宣来的注册，邀请人额外 +${share.promoRegBonus || 50} 盏。`}</p>`;
  // 邀请注册里程碑进度：满 5 人 +2000，此后每满 5 人（10/15/20/25…）再 +3000，不封顶（与 server.js 口径一致）
  const invMileDone = share.invMile || {};
  const invRegs = share.regs || 0;
  const invStep = share.invMileStep || 5;
  const invFirstPts = share.invMileFirstPoints || 2000;
  const invStepPts = share.invMileStepPoints || 3000;
  const invTiersPaid = Object.keys(invMileDone).length;
  const invMilePaidPts = invTiersPaid > 0 ? invFirstPts + (invTiersPaid - 1) * invStepPts : 0;
  const invNextAt = (Math.floor(Math.max(0, invRegs) / invStep) + 1) * invStep;
  const invNextPts = invNextAt === invStep ? invFirstPts : invStepPts;
  const invMileText = EN
    ? (invTiersPaid > 0
      ? `claimed ${invTiersPaid} ${invTiersPaid === 1 ? 'tier' : 'tiers'} for <b>+${invMilePaidPts}</b> lanterns; next tier at <b>${invNextAt} invitees</b> for another +${invNextPts} lanterns${invRegs > 0 ? ` (${invNextAt - invRegs} to go)` : ''}`
      : `<b>${invStep} invitees</b> earns a one-time +<b>${invFirstPts}</b> lanterns${invRegs > 0 ? `, ${invStep - invRegs} to go` : ''}, then every ${invStep} more adds +${invStepPts}`)
    : (invTiersPaid > 0
      ? `已拿 ${invTiersPaid} 档共 <b>+${invMilePaidPts}</b> 盏，下一档满 <b>${invNextAt} 人</b>再 +${invNextPts} 盏${invRegs > 0 ? `（还差 ${invNextAt - invRegs} 人）` : ''}`
      : `满 <b>${invStep} 人</b>一次性 +<b>${invFirstPts}</b> 盏${invRegs > 0 ? `，还差 ${invStep - invRegs} 人` : ''}，此后每满 5 人再 +${invStepPts}`);
  const invMileLine = EN
    ? `<p class="stats-tip"><span class="ico">${ic('share')}</span> Invite milestone: ${invMileText}. Counted by cumulative valid invite signups; each tier is paid once for life, with no cap.</p>`
    : `<p class="stats-tip"><span class="ico">${ic('share')}</span> 邀请里程碑：${invMileText}。按累计有效邀请注册算，每档终身各一次，不封顶。</p>`;
  // 签到卡：7 天进度 + 一键签到（签到后原地刷新卡片和积分数字）
  const ckCard = checkinCardHtml(data.checkin || state.user.checkin || {});
  const ckBoard = checkinBoardHtml(data.checkinBoard, data.checkinRank);
  const bindCheckin = () => {
    bindCkAdBtn();     // 卡片里的「看广告领灯火」按钮（和签到按钮各管各的）
    bindMakeupBtn();   // 断签时那条「看视频补签」（同样只在断签时才存在）
    const b = $('checkinGo');
    if (!b) return;
    // 签到成功后整卡 + 小榜一起重画，与补签到账走同一条路（repaintCheckinArea）
    b.onclick = () => doCheckin(d => repaintCheckinArea(d, d.checkinBoard, d.checkinRank, d.points));
  };
  const boardHtml = board.length ? `
    <div class="stats-works-head">灯火达人榜</div>
    <p class="board-note">只统计<b>推广挣来的</b>灯火（分享访问 / 扫码 / 邀请注册 / 外宣里程碑）——系统赠送、签到、兑换码都不算，这里比的是带来多少真实的人。</p>
    <div class="board-list">
      ${board.map(b => `
        <a class="board-row${b.username === state.user.username ? ' is-me' : ''}" href="/u/${encodeURIComponent(b.uid || b.username)}" data-nav>
          <span class="board-rank${b.rank <= 3 ? ' top' : ''}">${b.rank}</span>
          <span class="board-name">${escapeHtml(b.name)}</span>
          <span class="board-num">${b.visits} 访问 · ${b.regs} 邀请</span>
          <b class="board-pts">${b.points}<i>灯火</i></b>
        </a>`).join('')}
    </div>` : '';
  // 小程序转发引导：网页里分享要复制链接 / 生成卡片 / 让别人扫码，微信里却能直接把小程序卡片转给好友，
  // 好友点开同样按「分享访问 +1 盏」入账（小程序详见 pages/detail 的 onShareAppMessage，带 ref=自己的用户 id）。
  // 放达人榜下面：刚看完「谁靠推广挣了灯火」，正好告诉他还有这条更省事的路。
  const miniShareCard = `
    <button type="button" class="mini-share-card" id="miniShareCard" title="看造梦橱窗小程序码">
      <span class="msc-ico ico">${ic('wechat')}</span>
      <span class="msc-main">
        <b>微信里转发小程序，一样计灯火</b>
        <span>在小程序里打开作品 → 点底部「分享给朋友」→ 发给好友或群（也能发朋友圈）。好友点开就算一次分享访问 <b>+1 盏</b>，和网页链接同一个账。</span>
        <i class="msc-fine">小程序里先登录自己的账号，转发才记得上是你带来的</i>
      </span>
      <span class="msc-go">看小程序码 ›</span>
    </button>`;
  // 今天的额度进度：进了递减区也要说清楚「还在计」，别让作者以为分享白做了
  const st = share.today || {};
  // 访问不设每日上限；扫码按人数去重后计分，只报今天的实数
  const todayBits = [];
  if ((st.visits || 0) > 0) todayBits.push(EN ? `<b>${st.visits}</b> visits` : `<b>${st.visits}</b> 次访问`);
  if ((st.scans || 0) > 0) todayBits.push(EN ? `<b>${st.scans}</b> QR scans` : `<b>${st.scans}</b> 个扫码的人`);
  const todayLine = todayBits.length
    ? (EN
      ? `Counted today: ${todayBits.join(' · ')} · <b>${st.points || 0}</b> lanterns${(st.regs || 0) > 0 ? ` (${st.regs} signups today)` : ''}`
      : `今日已计入 ${todayBits.join(' · ')} · <b>${st.points || 0}</b> 盏灯火${(st.regs || 0) > 0 ? `（今天已带 ${st.regs} 个注册）` : ''}`)
    : '';
  const shareTip = EN ? `Share rewards: +1 lantern when a friend visits through your link, <b>+5 lanterns for a QR scan</b> (once per person per work per day, at most 10 times per device per day), +100 lanterns when a friend signs up, and <b>no daily cap on visit rewards</b> — every person you bring counts.
      Invite signups also have milestone prizes: reaching <b>5 invitees</b> in total earns a one-time +<b>2000</b> lanterns, then every 5 more (10 / 15 / 20 / 25…) adds +<b>3000</b> lanterns, <b>with no cap</b> (each tier is paid once for life and credited with a site message).
      Only "the same person is not counted twice" is enforced: one IP counts at most 3 times per sharer per day and 30 times site-wide per day, and toward at most 2 invite signups; for signed-in users the same work counts only once for life. Changing browsers or clearing cache will not game it, and no real new reader is ever missed.
      ${todayLine ? `<br /><span class="share-today">${todayLine}</span>` : ''}<br />
      Visits brought by outreach packs (V2EX / HN etc.) do not earn lanterns individually, but they accumulate by "how many people came": 100 in total earns a one-time +50 lanterns;
      signups from outreach links earn the referrer an extra +50 lanterns.` : `分享奖励：好友通过你的链接访问 +1 盏灯火，<b>扫码打开 +5 盏</b>（同一人同一作品每天只计一次，同一设备每天最多计 10 次），好友注册 +100 盏灯火，<b>访问奖励不设每日上限</b>——带来多少人就记多少盏。
      邀请注册还有里程碑大奖：累计满 <b>5 人</b>一次性 +<b>2000</b> 盏，此后每满 5 人（10 / 15 / 20 / 25…）再 +<b>3000</b> 盏，<b>不封顶</b>（每档终身各一次，到账会发站内消息）。
      只做「同一个人不重复计」：同一 IP 对同一分享者每天最多计 3 次、同一 IP 全站每天最多 30 次、同一 IP 最多计入 2 个邀请注册；登录用户同一作品终身只计一次。换浏览器、清缓存刷不动，但真实的新读者一个都不会漏。
      ${todayLine ? `<br /><span class="share-today">${todayLine}</span>` : ''}<br />
      外宣包（V2EX / HN 等）发出去带来的访问不单独计灯火，但会按「来了多少人」累计：满 100 人一次性 +50 盏；
      外宣链接带来的注册，邀请人额外 +50 盏。`;

  // 开源作品奖励：标注开源自动 +50（一件一次）；GitHub star 由作者自己点「同步」结算。
  // 站长拍板（2026-11-07）：取消 6 小时定时自动同步，改手动；同步入口与「已同步多少」都在这张卡里。
  // withApply=false 用在没有作品的地方（空状态）：连仓库都还没有，就别先给他「同步」的按钮
  const STAR_APPLY_AUTO_MAX = 100;   // 与 server.js 的 STAR_AUTO_APPLY_MAX 保持一致
  const STAR_APPLY_VERIFIED_MAX = 500;   // 与 server.js 的 STAR_VERIFIED_AUTO_MAX 保持一致（归属已验证的单次人工线）

  const starAgo = (iso) => {
    if (!iso) return EN ? 'Never synced' : '还没同步过';
    const d = Date.now() - (Date.parse(iso) || 0);
    if (!Number.isFinite(d) || d < 60e3) return EN ? 'Just now' : '刚刚';
    if (d < 3600e3) return Math.floor(d / 60e3) + (EN ? ' min ago' : ' 分钟前');
    if (d < 86400e3) return Math.floor(d / 3600e3) + (EN ? ' h ago' : ' 小时前');
    return Math.floor(d / 86400e3) + (EN ? ' d ago' : ' 天前');
  };

  // 「已同步多少」：每件开源作品列出当前 star / 已结算 / 待结算 / 上次同步时间
  const loadStarStatus = async () => {
    const box = $('starStatusBox');
    if (!box) return;
    try {
      const r = await fetch('/api/star/status', { cache: 'no-store' });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.ok) { box.innerHTML = `<span class="ob-status-empty">${EN ? 'Sign in to see sync status' : '登录后可查看同步状态'}</span>`; return; }
      const list = d.works || [];
      if (!list.length) {
        box.innerHTML = `<span class="ob-status-empty">${EN ? 'No open-source works under your account yet — submit one with its repo URL to sync stars' : '名下还没有开源作品，提交一件并填好源码地址就能同步 star'}</span>`;
        return;
      }
      const withStars = list.filter(w => typeof w.stars === 'number');
      const totalStars = withStars.reduce((n, w) => n + w.stars, 0);
      const totalSettled = withStars.reduce((n, w) => n + w.settled, 0);
      const totalPending = withStars.reduce((n, w) => n + w.pending, 0);
      const rows = list.map(w => {
        const bits = [];
        if (typeof w.stars === 'number') bits.push(EN ? `Current ${w.stars} stars` : `当前 ${w.stars} star`);
        else bits.push(EN ? 'Not synced' : '还没同步');
        bits.push(EN ? `${w.settled} settled` : `已结算 ${w.settled}`);
        if (typeof w.pending === 'number' && w.pending > 0) bits.push(EN ? `${w.pending} pending` : `待结算 ${w.pending}`);
        if (w.verified) bits.push(EN ? `Ownership verified · up to ${STAR_APPLY_VERIFIED_MAX} per sync without manual review` : `归属已验证 · 单次 ${STAR_APPLY_VERIFIED_MAX} 以内免人工`);
        else if (!w.isGithub) bits.push(EN ? 'Other hosting site · manual review by the site owner' : '其他托管站 · 站长人工核对');
        else if (w.repoExists === false) bits.push(EN ? 'Repo link does not open' : '仓库链接打不开');
        else if (w.needsReview) bits.push(EN ? 'Awaiting site owner review' : '待站长核定');
        return `<div class="ob-status-row"><b>${escapeHtml(w.title)}</b><span>${bits.join(' · ')}</span><i>${starAgo(w.lastSyncAt)}</i></div>`;
      }).join('');
      const sumHead = withStars.length
        ? `<b>${EN ? `Synced ${totalSettled} / ${totalStars} stars` : `已同步 ${totalSettled} / ${totalStars} 个 star`}</b><span>${totalPending > 0 ? (EN ? `${totalPending} pending settlement` : `还有 ${totalPending} 个待结算`) : (EN ? 'All settled' : '全部已结算')}</span>`
        : `<b>${EN ? 'No star sync yet' : '还没同步过 star'}</b><span>${EN ? 'Tap the button below to sync once and see how much has been settled' : '点下面按钮同步一次，就能看到已结算多少'}</span>`;
      box.innerHTML = `
        <div class="ob-status-sum">${sumHead}</div>
        <div class="ob-status-rows">${rows}</div>`;
    } catch {
      box.innerHTML = `<span class="ob-status-empty">${EN ? 'Failed to load sync status, please try again later' : '同步状态加载失败，稍后再试'}</span>`;
    }
  };

  const syncStarReward = async (btn) => {
    const old = btn.innerHTML;
    const res = $('starSyncResult');            // 只在 mode='star' 弹窗顶部有：本次结算结果就地显示，不用只靠 4 秒 toast
    btn.disabled = true;
    btn.textContent = EN ? 'Syncing stars…' : '正在同步 star…';
    try {
      const r = await fetch('/api/star/sync', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}'
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        if (res) { res.className = 'star-res is-err'; res.textContent = d.error || (EN ? 'Sync failed, please try again later' : '同步失败，稍后再试'); }
        showToast(d.error || (EN ? 'Sync failed, please try again later' : '同步失败，稍后再试'), undefined, 'err');
        return;
      }
      const got = (d.auto || []).reduce((s, x) => s + (x.awarded || 0), 0);
      const wait = d.manual || [];
      const bits = [];
      if (got > 0) bits.push(EN ? `${got} lanterns credited` : `已到账 ${got} 盏灯火`);
      if (wait.length) bits.push(EN ? `${wait.length} works above ${STAR_APPLY_AUTO_MAX} stars or with pending ownership checks were sent to the site owner for review` : `${wait.length} 件超过 ${STAR_APPLY_AUTO_MAX} star 或归属待核对，已提交站长核定`);
      if (!bits.length) bits.push((d.skipped && d.skipped[0] && d.skipped[0].reason) || (EN ? 'No new stars to settle' : '没有新的 star 可结算'));
      showToast(bits.join(EN ? ', ' : '，'), 4200, got > 0 ? 'ok' : undefined);
      if (res) {
        res.className = 'star-res' + (got > 0 ? '' : ' is-muted');
        res.innerHTML = got > 0
          ? (EN
            ? `Credited this sync <b>+${got}</b> lanterns${d.points ? ` · current balance <b>${d.points}</b> lanterns` : ''}${wait.length ? `<br />Plus ${wait.length} works sent to the site owner for review` : ''}`
            : `本次到账 <b>+${got}</b> 盏灯火${d.points ? ` · 当前余额 <b>${d.points}</b> 盏` : ''}${wait.length ? `<br />另有 ${wait.length} 件已提交站长核定` : ''}`)
          : bits.join(EN ? ', ' : '，');
      }
      if (got > 0) {
        const pc = $('pointsCard');
        if (pc && d.points) pc.querySelector('b').textContent = d.points;
        if (d.points && typeof state.user === 'object') { state.user.points = d.points; syncPointsBadge(d.points); }
      }
      await loadStarStatus();   // 同步完立刻刷新「已同步多少」
    } catch {
      if (res) { res.className = 'star-res is-err'; res.textContent = EN ? 'Network is slow, please try again later' : '网络不给力，稍后再试'; }
      showToast(EN ? 'Network is slow, please try again later' : '网络不给力，稍后再试', undefined, 'err');
    } finally {
      btn.innerHTML = old;
      btn.disabled = false;
    }
  };

  const osBonusCard = (opts = {}) => `
    <div class="os-bonus">
      <div class="ob-head"><span class="ico">${ic('lock-open')}</span> 开源作品奖励</div>
      ${opts.compact ? `<p>star 涨了点下面的按钮同步（<b>同一件作品每天一次</b>），<b>按还没结算的部分 1:1 发灯火</b>；掉星不扣、回升不重发，同一仓库每天最多 2000 盏。超过 ${STAR_APPLY_AUTO_MAX} star（绑定 GitHub 且仓库在自己名下放宽到 ${STAR_APPLY_VERIFIED_MAX}）转站长核定。</p>` : `
      <p><b>标注「开源」自动送 50 盏</b>：一件作品一次，同一个源码仓库只认第一次。灯火能直接拿去「推荐」换个推荐位。</p>
      <p><b>GitHub star 自己同步、自己领。</b>star 涨了以后点下面的「同步 GitHub star 奖励」，系统按还没结算的部分 1:1 发灯火；<b>掉星不扣、回升不重发</b>，<b>同一件作品每天只能同步一次</b>（点入口时自动同步，当天再涨的 star 第二天再领），同一仓库每天最多 2000 盏。没绑 GitHub 的 ${STAR_APPLY_AUTO_MAX} star 以内当场到账、超过 ${STAR_APPLY_AUTO_MAX} 由站长核定；绑定 GitHub 且仓库在自己名下的单次放宽到 ${STAR_APPLY_VERIFIED_MAX} star，再多也转站长抽查一次——归属验证证明仓库是你的，但 star 真假还得看一眼。</p>
      <p><b>其他托管站走人工。</b>Gitee、GitLab、AtomGit 等平台读不到 star，同步后由站长人工核对发放。仓库链接打不开、或提交时归属存疑的，也会转人工核对。</p>`}
      <div class="ob-status" id="starStatusBox"><span class="ob-status-empty">读取同步状态…</span></div>
      ${opts.withApply === false ? '' : `<button type="button" class="ob-btn" id="starSyncBtn"><span class="ico">${ic('coin')}</span> 同步 GitHub star 奖励</button>`}
    </div>`;
  const osBonusHtml = osBonusCard();

  // GitHub star 奖励（「我的」页「更新 star 奖励」直达）：只讲 star 结算，不掺分享成绩和达人榜。
  // 打开即自动同步一次，结果写在顶部结果条里，明细在下面逐件列出。
  if (mode === 'star') {
    body.innerHTML = `
      <div class="star-res" id="starSyncResult">正在同步 star…</div>
      ${osBonusCard({ compact: true })}
      <div class="stats-actions">
        <button type="button" class="stats-gift-link" id="starGoPromo"><span class="ico">${ic('bars', 15)}</span> 分享成绩与达人榜</button>
        <button type="button" class="stats-gift-link" id="starGoRedeem"><span class="ico">${ic('coin')}</span> 用灯火换推荐位 →</button>
      </div>`;
    $('starGoPromo').onclick = () => openStats('promo');
    $('starGoRedeem').onclick = () => { hideModal(statsModal); openRedeem(); };
    loadStarStatus();
    const sb = $('starSyncBtn');
    if (sb) syncStarReward(sb);            // 用户点的就是「更新 star」，进来直接跑，不用再点第二次
    return;
  }

  // 每日签到弹窗（头部「签到」按钮直达）：签到卡 + 签到累计榜，攒灯火的入口都收在这里
  if (mode === 'checkin') {
    body.innerHTML = `
      ${ckCard}
      <label class="ck-auto-row" title="开启后每天第一次打开造梦橱窗，会自动弹出签到卡；领灯火仍需点卡里的签到按钮；默认不弹">
        <input type="checkbox" id="ckAutoPopup"${ckAutoPopupOn() ? ' checked' : ''}>
        <span class="ck-auto-txt"><b>每天首次访问自动弹出签到框</b><i>开启后，每天第一次打开本站会自动弹出这张签到卡，不用再去点顶部「签到」入口；领灯火仍需点卡里的「签到 +N」；默认不弹。</i></span>
      </label>
      <button type="button" class="stats-gift-cta" id="checkinGiftCode"><span class="ico">${ic('ticket')}</span><span>有兑换码？点这里领灯火</span><i>›</i></button>
      <button type="button" class="stats-gift-link" id="goPoints"><span class="ico">${ic('lamp', 15)}</span> 现在共 ${Number(state.user.points || 0)} 盏灯火 · 点这里看明细（每笔从哪来、花到哪去）</button>
      ${ckBoard}
      <div class="stats-actions">
        <button type="button" class="stats-redeem" id="goRedeem">攒够了？给自己的作品换个推荐位</button>
        <button type="button" class="stats-gift-link" id="goPromoStats"><span class="ico">${ic('bars', 15)}</span> 看分享成绩与达人榜</button>
      </div>`;
    $('goRedeem').onclick = () => { hideModal(statsModal); openRedeem(); };
    $('goPromoStats').onclick = () => openStats('promo');
    $('goPoints').onclick = () => openStats('points');
    $('checkinGiftCode').onclick = () => openGiftCode();
    const autoPop = $('ckAutoPopup');
    if (autoPop) autoPop.onchange = () => {
      setCkAutoPopupOn(autoPop.checked);
      showToast(autoPop.checked ? '已开启：每天首次访问会自动弹出签到框' : '已关闭：不再自动弹出签到框', undefined, 'ok');
    };
    bindCheckin();
    return;
  }

  // 分享成绩与达人榜（从「推荐」弹窗进来）：积分 + 分享成绩 + 灯火达人榜（和作品数据无关，没有作品也能看）
  if (mode === 'promo') {
    body.innerHTML = `
      <div class="stats-summary">${shareCards}</div>
      ${osBonusHtml}
      <div class="stats-actions">
        <button type="button" class="stats-redeem" id="goRedeem">用灯火换推荐位</button>
        <button type="button" class="stats-gift-cta" id="goGiftCode"><span class="ico">${ic('ticket')}</span><span>有兑换码？点这里领灯火</span><i>›</i></button>
      </div>
      ${boardHtml}
      ${miniShareCard}
      ${invMileLine}
      ${promoLine}
      <p class="stats-tip">${shareTip}</p>`;
    $('goRedeem').onclick = () => { hideModal(statsModal); openRedeem(); };
    $('goGiftCode').onclick = () => openGiftCode();
    // 卡片本身是个入口：换到小程序码弹窗（站点里唯一那张造梦橱窗小程序码），
    // 两步弹窗不能同时开，所以先关这张再开那张，和「用灯火换推荐位」同一套做法
    const msc = $('miniShareCard');
    if (msc) {
      msc.onclick = () => {
        const m = $('miniModal');
        if (!m) return;
        hideModal(statsModal);
        showModal(m);
      };
    }
    // 手动同步 GitHub star：小额后端直接到账，大额自动转站长核定，同步后刷新卡片状态
    const starBtn = $('starSyncBtn');
    if (starBtn) starBtn.onclick = () => syncStarReward(starBtn);
    loadStarStatus();
    // 灯火余额卡本身也是个入口：想知道「这 200 盏是哪来的」，点它就翻底账
    const ptCard = $('pointsCard');
    if (ptCard) {
      ptCard.classList.add('is-click');
      ptCard.title = '看灯光明细：每笔从哪来、花到哪去';
      ptCard.onclick = () => openStats('points');
    }
    return;
  }

  // 作品数据：只放作品相关的浏览/点赞/收藏/评论
  if (!works.length) {
    body.innerHTML = `
      <div class="stats-empty">
        <div class="stats-empty-icon"><span class="ico">${ic('chart')}</span></div>
        <p>你还没有归属自己的作品。</p>
        <p class="stats-empty-sub">提交新作品，或对已收录的作品发起<button type="button" class="stats-claim-link" id="statsGoClaim">「认领」</button>，通过后这里就会显示它的浏览、点赞与收藏数据。</p>
        <button class="btn-primary" id="statsGoSubmit">＋ 去提交作品</button>
      </div>
      <div class="stats-empty-reward">${osBonusCard({ withApply: false })}</div>`;
    $('statsGoSubmit').onclick = () => { hideModal(statsModal); $('openUpload').click(); };
    $('statsGoClaim').onclick = () => { hideModal(statsModal); openClaimByCode(); };
    loadStarStatus();
    return;
  }

  const RANGES = [[7, '近 7 天'], [30, '近 1 个月'], [180, '近半年']];
  const rangeTabs = RANGES.map(([d, label]) =>
    `<button type="button" class="stats-range-btn${d === statsChartDays ? ' is-on' : ''}" data-days="${d}"${d === statsChartDays ? ' aria-current="true"' : ''}>${label}</button>`
  ).join('');

  // 体验维度：浏览是「多少人看到」，访问/下载/扫码是「多少人真的去用了」。
  // 扫码是真实扫码（扫码先落到 /go/ 短链，服务器亲眼数到）；小程序码只能记「点开看/存」的意图
  const actionLine = w => {
    const a = w.actions || {};
    const parts = [];
    if (a.visit) parts.push(`访问 ${a.visit}`);
    if (a.download) parts.push(`下载 ${a.download}`);
    if (a.scan) parts.push(`扫码人数 ${a.scan}`);
    if (a.scan_intent) parts.push(`小程序码查看 ${a.scan_intent}`);
    return parts.length ? ' · ' + parts.join(' · ') : '';
  };

  // 入口构成：把 byType 拆给作者看——「产品主页 访问 3 · App Store 扫码 2」比光一个总数有用。
  // 键是「动作:形态」（scan:iOS / visit:产品主页），每个入口标清是点开的、下载的还是扫进来的；
  // 旧数据没有动作前缀，按混合口径原样展示
  const typeLine = w => {
    const bt = (w.actions && w.actions.byType) || {};
    const VERB = { visit: '访问', download: '下载', scan: '扫码人数', scan_intent: '查看' };
    const entries = Object.keys(bt).map(k => {
      const i = k.indexOf(':');
      return i < 0 ? { act: '', t: k, n: bt[k] } : { act: k.slice(0, i), t: k.slice(i + 1), n: bt[k] };
    });
    if (!entries.length) return '';
    entries.sort((a, b) => b.n - a.n);
    const parts = entries.map(e => { const tn = e.t === '官网' ? '产品主页' : e.t; return `${escapeHtml(tn)}${e.act ? ' ' + (VERB[e.act] || e.act) : ''} ${e.n}`; });
    return `<div class="sw-types">入口构成：${parts.join(' · ')}</div>`;
  };

  // 真实跳出（/out 网关口径）：真的跳到了对方网站的次数，和上面的访问/下载按钮点击（含没跳出去的）两本账。
  // 网关 2026-11-12 才上线，更早没有数；total 为 0 就整行不画，老作品别顶个 0 吓人
  const OUT_KIND_LABEL = { repo: '源码仓库', site: '产品主页', link: '作品链接' };
  const outLine = w => {
    const o = w.out || { total: 0, d7: 0, kinds: [] };
    if (!o.total) return '';
    const parts = o.kinds.map(x => `${escapeHtml(OUT_KIND_LABEL[x.k] || x.k)} ${x.n}`);
    return `<div class="sw-types sw-out" title="点「访问/下载」后真的跳出到对方网站的次数（服务端网关 2026-11-12 起记录）；上面的访问/下载是按钮点击次数，含点了没跳出去的">真实跳转 ${o.total}${o.d7 ? `（近 7 天 ${o.d7}）` : ''}：${parts.join(' · ')}</div>`;
  };

  const rows = works.map(w => {
    // 状态标签：站内审核（审核中/已下架）与作者进度（开发中/等上架审核）合起来给一句人话
    const chip = w.status === 'rejected' ? '<span class="sw-badge is-bad">已下架</span>'
      : w.hidden ? '<span class="sw-badge is-hidden" title="你自主下架的：别人看不到，数据保留，可在作品详情里重新上架">已下架 · 仅自己可见</span>'
      : w.status === 'pending' ? '<span class="sw-badge">审核中</span>'
      : w.stage === 'wip' ? `<span class="sw-badge is-wip">开发中${typeof w.progress === 'number' ? ' ' + w.progress + '%' : ''}</span>`
      : w.stage === 'reviewing' ? '<span class="sw-badge is-review">等上架审核</span>'
      : '';
    const reason = w.reason ? `<div class="sw-reason">下架原因：${escapeHtml(w.reason)}</div>` : '';
    return `
    <div class="stats-work" data-id="${escapeHtml(w.id)}">
      <img src="${escapeHtml(w.thumb)}" alt="" loading="lazy" />
      <div class="sw-main">
        <div class="sw-title">${escapeHtml(w.title)}${chip}</div>
        ${reason}
        <div class="sw-meta">浏览 ${w.views} · 访客 ${w.uv} · <span class="ico">${ic('heart')}</span> ${w.likes} · <span class="ico">${ic('star')}</span> ${w.favs} · <span class="ico">${ic('chat')}</span> ${w.comments}${
          actionLine(w)} · <span class="ico">${ic('link')}</span> 分享 ${w.shareVisits || 0}${w.watch ? ` · <span class="ico">${ic('bell')}</span> ${w.watch} 人催更` : ''}</div>
        ${typeLine(w)}
        ${outLine(w)}
        <div class="sw-star" data-star-id="${escapeHtml(w.id)}" hidden></div>
      </div>
      <div class="sw-right">
        ${statsSparkline(w.trend, days)}
        ${(Number(w.pv7) || 0) > 0 ? `<span class="sw-7d">7 天 ${Number(w.pv7)}</span>` : ''}
        <div class="sw-btns">
          ${(w.status !== 'rejected' && (w.stage === 'wip' || w.stage === 'reviewing'))
            ? `<button type="button" class="sw-share sw-go" data-go="${escapeHtml(w.id)}" title="确认已经上线：转到正式列表，并通知所有催更的人">我上线了</button>`
            : ''}
          <button type="button" class="sw-share sw-edit" data-edit="${escapeHtml(w.id)}" title="改标题、简介、链接、宣传图，改完立即生效">编辑</button>
          <button type="button" class="sw-share" data-share="${escapeHtml(w.id)}" title="生成带二维码的分享卡片图片">分享</button>
        </div>
      </div>
    </div>`;
  }).join('');

  // 顶部汇总：压成一行文字（放不下自动换行），不再占两排大卡——这排是「看一眼」的信息，不值得抢版面
  // 动作指标（访问/下载/扫码）保留绿色、意图下限灰色，和明细行 sw-meta 的口径一致；
  // 不用「·」分隔：换行时点号会孤零零落在行首，靠间距分组就够了
  const sumItem = (label, val, cls = '') =>
    `<span class="ss-item${cls ? ' ' + cls : ''}">${label} <b>${val}</b></span>`;
  const summaryLine = [
    sumItem('作品', totals.works),
    sumItem('累计浏览', totals.views),
    sumItem('点开访问', totals.visit, 'is-act'),
    sumItem('下载', totals.download, 'is-act'),
    sumItem('扫码人数', totals.scan, 'is-act'),
    ...(totals.scanIntent ? [sumItem('小程序码查看', totals.scanIntent, 'is-act is-intent')] : []),
    ...(totals.out ? [sumItem('真实跳转', totals.out, 'is-act')] : []),
    sumItem('近 7 天', totals.pv7),
    sumItem('点赞', totals.likes),
    sumItem('收藏', totals.favs),
    sumItem('评论', totals.comments)
  ].join('');

  // 近 7 天成绩单（账单卡）：近 7 天有新曝光才出卡——0 新增不出，免得「没人看」反过来打击续传动力。
  // 窗口是「今天往前推 6 天 ~ 今天」的滚动 7 天，不是自然周（周一起算），所以文案统一写「近 7 天」，别写「本周」。
  // 数字全部来自 /api/me/stats 的真实统计（pv7/uv7/rank7），不带任何报价或付费字样。
  const weekTop = works.filter(w => w.pv7 > 0).sort((a, b) => b.pv7 - a.pv7);
  let weekBill = '';
  if (weekTop.length) {
    const pv7sum = weekTop.reduce((s, w) => s + w.pv7, 0);
    const top = weekTop[0];
    const r7 = top.rank7 || null;
    // 超越比例：相对全站全部作品算（含近 7 天没曝光的），这样「超过 80%」才站得住
    // 封顶 99%：第 1、2 名四舍五入会变成「超过 100% 的作品」，读着像 bug（2026-12-10）
    const beat = r7 && r7.total > 1 ? Math.min(99, Math.round(((r7.total - r7.rank) / r7.total) * 100)) : 0;
    const range = `${days[days.length - 7].slice(5).replace('-', '/')} – ${days[days.length - 1].slice(5).replace('-', '/')}`;
    weekBill = `
    <div class="week-bill">
      <div class="wb-head"><span class="wb-title">近 7 天成绩单</span><span class="wb-range">${range}</span></div>
      <p class="wb-line">最近 7 天你的作品被看了 <b>${pv7sum}</b> 次${weekTop.length > 1 ? `（最热门的是下面这件）` : ''}。</p>
      <p class="wb-top">最受欢迎的是<a href="/w/${escapeHtml(top.id)}" data-nav>《${escapeHtml(top.title)}》</a>：近 7 天 <b>${top.pv7}</b> 次曝光 · <b>${top.uv7}</b> 位访客${r7 ? ` · 全站第 <b>${r7.rank}</b> / ${r7.total} 名${beat ? `，超过 <b>${beat}%</b> 的作品` : ''}` : ''}。</p>
    </div>`;
  }

  // 近 7 天浏览来源 + 点开/跳出转化：数据由 /api/me/stats 同一趟带下来，不新增请求。
  // 来源只按作者自己的作品算，桶名和后台一致；固定近 7 天，不跟趋势图的窗口切换，
  // 免得作者切到「近半年」时把这块也当成半年的数看。2026-12-07
  const sourceBlock = (() => {
    const src = Array.isArray(data.sources) ? data.sources : [];
    const views = Number(data.sourceViews) || 0;
    const uv7 = Number(totals.uv7) || 0;
    const act7 = Number(totals.actVisit7) || 0;
    const out7 = Number(totals.out7) || 0;
    if (!views && !uv7) return '';   // 近 7 天没有任何可统计的浏览就整块不画
    const bars = src.slice(0, 8).map(s => `
      <div class="src-row">
        <span class="src-label">${escapeHtml(s.label)}</span>
        <span class="src-bar"><i style="width:${Math.max(2, Math.min(100, Number(s.pct) || 0))}%"></i></span>
        <span class="src-num">${Number(s.n) || 0} · ${Number(s.pct) || 0}%</span>
      </div>`).join('');
    const pct = n => uv7 ? (n / uv7 * 100).toFixed(1) : '0.0';
    return `
    <div class="stats-sources">
      <div class="ss-head"><span>近 7 天 · 访客从哪来</span><span class="ss-hint">只算你自己的作品 · 按点开详情时所在页面归类</span></div>
      ${bars || '<div class="ss-empty">近 7 天还没有可归类的浏览记录</div>'}
      ${uv7 ? `<div class="ss-conv">
        近 7 天 <b>${uv7}</b> 位访客，点「打开网站 / 下载」<b>${act7}</b> 次（<b>${pct(act7)}%</b>）；
        其中经服务端确认真的跳出 <b>${out7}</b> 次（<b>${pct(out7)}%</b>）。
      </div>` : ''}
      <p class="ss-note">「访问 / 下载」统计按钮点击次数，「跳转外链」统计经服务端确认的实际跳出次数；两者都不是去重人数。外链推广带来的来访另见「分享 / 外宣」那一栏。</p>
    </div>`;
  })();

  // 各浏览位置的曝光 / 点击（2026-12-10）：只给作者本人看，按作品、按天拆。
  // 没有别人的浏览就整块不画，别让新作者一进来看到一排 0；作者自己打开自己的作品不计入。
  const surfaceBlock = (() => {
    const srows = Array.isArray(surf && surf.rows) ? surf.rows : [];
    if (!srows.length) return '';
    // 位置表由服务端下发，前端不再写死列；老后端缺字段时退回最初五列。
    const fallbackLabels = { wander: '随便逛逛', latest: '最新', hot: '最热', rank: '榜单', promo: '推广位' };
    const serverKeys = Object.keys((surf && surf.surfaces) || {});
    const keys = serverKeys.length ? serverKeys : Object.keys(fallbackLabels);
    const labels = Object.assign(fallbackLabels, (surf && surf.surfaces) || {});
    const days = Array.isArray(surf && surf.days) ? surf.days : [];
    const num = n => Number(n) || 0;
    const cell = s => `<span class="src-num" style="flex:1;text-align:left;white-space:normal">曝光 ${num(s && s.impPv)} 次 / ${num(s && s.impUv)} 人 · 点开 ${num(s && s.clkPv)} 次 / ${num(s && s.clkUv)} 人</span>`;
    const rng = [7, 30].map(d => `<button type="button" class="stats-range-btn${d === statsSurfaceDays ? ' is-on' : ''}" data-ws-days="${d}">${d === 7 ? '近 7 天' : '近 30 天'}</button>`).join('');
    return `
    <div class="stats-sources ws-surface">
      <div class="ss-head"><span>各位置 · 谁在看你的作品</span><span class="ss-hint">只算别人 · 按天记</span></div>
      <div class="stats-range" role="group" aria-label="位置统计时间范围">${rng}</div>
      ${srows.map(r => `
        <div class="stats-work ws-work" data-id="${escapeHtml(r.id)}">
          <div class="sw-main">
            <div class="sw-title">${escapeHtml(r.title)}<span class="sw-types">近 ${statsSurfaceDays} 天曝光 ${num(r.total.impPv)} 次 · 点开 ${num(r.total.clkPv)} 次</span></div>
            ${keys.map(k => `<div class="src-row" style="font-size:13px"><span class="src-label">${escapeHtml(labels[k])}</span>${cell(r[k])}</div>`).join('')}
            <details class="sw-types" style="margin-top:6px"><summary style="cursor:pointer">按天明细</summary>
              ${days.map(d => `<div class="src-row" style="font-size:12.5px"><span class="src-label">${escapeHtml(String(d).slice(5).replace('-', '/'))}</span>${cell((r.byDay || {})[d])}</div>`).join('')}
            </details>
          </div>
        </div>`).join('')}
      <p class="ss-note">「次数 / 人数」：人数按登录账号或未登录浏览器当天去重，跨天不重复算同一个人；同作品同位置同访客 5 分钟内只记 1 次曝光。点击只认点进作品详情，收藏/分享等按钮不算。搜索结果单列，详情页推荐合并「相关作品 + 作者的其他作品」，收藏 / 点赞这类个人书架不计。推广位汇总你的作品在推荐位、自荐位等广告位的曝光与点击，沿用广告账历史；作者本人预览不计入。</p>
    </div>`;
  })();

  body.innerHTML = `
    <div class="stats-summary is-line">${summaryLine}</div>
    ${weekBill}
    <div class="stats-star-bar" id="dataStarBar" hidden>
      <span>开源作品的 GitHub star 按 1:1 换灯火，点一下同步你名下所有开源作品</span>
      <button type="button" class="sw-share" id="dataStarSync">更新 star 奖励</button>
    </div>
    <div class="stats-chart" title="每天一条真实数据，没数据的日子按 0 画">
      <div class="stats-chart-head">
        <div class="stats-chart-title">
          <span>浏览趋势</span>
          <span class="stats-chart-hint">${
            window.matchMedia && window.matchMedia('(hover: none), (pointer: coarse)').matches ? '点折线看每日数值' : '悬停折线看每日数值'}</span>
        </div>
        <div class="stats-range" role="group" aria-label="浏览趋势时间范围">${rangeTabs}</div>
      </div>
      ${statsLineHtml(days, trend)}
    </div>
    ${sourceBlock}
    ${surfaceBlock}
    <div class="stats-works-head">作品明细</div>
    <div class="stats-works">${rows}</div>
    <p class="stats-tip">
      数据统计包含弹窗与独立页面两种浏览方式；「访客」按登录账号 / IP 去重。<br />
      签到和分享成绩在顶部「签到」按钮与「推荐」弹窗里。
    </p>
    <p class="stats-tip stats-act-tip">
      <b>浏览</b>是「多少人看到」，<b>点开访问 / 下载 / 扫码人数</b>是「多少人真的去用了」——都按真实动作计数，自己点自己的不算。<br />
      <b>扫码人数</b>：详情页的二维码是站内短链码，扫码会先经过我们服务器再跳转；同一台设备 / 同一网络对同一作品一天只算 1 个人，所以这是「多少人扫过」，不是「扫了多少次」（早期数据按次数统计，之后按人数）。<br />
      <b>小程序码查看</b>：小程序码由作者上传，扫码发生在微信里、网页看不到，只能统计「点了放大 / 保存二维码」的人，是真实扫码数的<b>下限</b>，别和访问数直接对比。
    </p>
    <p class="stats-tip stats-promo-tip">
      作品想被更多人看到？<a href="/guide" class="stats-promo-link">看外宣指南 →</a>
      11 个适合发新品的地方，每个都配好了现成文案；也可以打开作品详情页点「外宣包」一键生成。
    </p>`;

  bindStatsLine(body);
  bindRowSpark(body);
  body.querySelectorAll('.stats-range-btn').forEach(btn => {
    btn.onclick = () => {
      if (btn.dataset.wsDays) return;   // 位置统计那组按钮另绑，别跟着趋势图换档
      const d = Number(btn.dataset.days);
      if (d === statsChartDays) return;
      statsChartDays = d;
      const top = body.scrollTop;
      openStats('data').then(() => { body.scrollTop = top; });
    };
  });
  body.querySelectorAll('[data-ws-days]').forEach(btn => {
    btn.onclick = () => {
      const d = Number(btn.dataset.wsDays);
      if (d === statsSurfaceDays) return;
      statsSurfaceDays = d;
      const top = body.scrollTop;
      openStats('data').then(() => { body.scrollTop = top; });
    };
  });

  // 作品明细：每行开源作品显示自己的 star 账；「更新 star 奖励」只放一个。
  // 后端 /api/star/sync 是按人全量结算（一次跑完名下所有开源作品），逐行放按钮会让人
  // 误以为只同步那一件，而且逐件点很快撞上「一小时 6 次」限流，所以按钮收在顶部一处。
  (async () => {
    let list = [];
    try {
      const r = await fetch('/api/star/status', { cache: 'no-store' });
      const d = await r.json().catch(() => ({}));
      if (r.ok && d.ok && Array.isArray(d.works)) list = d.works;
    } catch { return; }
    const bar = $('dataStarBar');
    if (bar && list.length) bar.hidden = false;      // 没有开源作品就不占版面
    const btn = $('dataStarSync');
    if (btn) btn.onclick = () => openStarSync();
    const slots = [...body.querySelectorAll('.sw-star')];
    for (const s of list) {
      const el = slots.find(x => x.dataset.starId === String(s.id));
      if (!el) continue;
      const bits = [];
      bits.push(typeof s.stars === 'number' ? `★ ${s.stars} star` : '还没同步过 star');
      bits.push(`已结算 ${s.settled}`);
      if (typeof s.pending === 'number' && s.pending > 0) bits.push(`待结算 ${s.pending}`);
      if (!s.isGithub) bits.push('其他托管站 · 人工核对');
      else if (s.repoExists === false) bits.push('仓库链接打不开');
      else if (s.needsReview) bits.push('待站长核定');
      el.textContent = bits.join(' · ');
      el.hidden = false;
    }
  })();

  body.querySelectorAll('.sw-share[data-share]').forEach(btn => {
    btn.onclick = async e => {
      e.stopPropagation();
      const id = btn.dataset.share;
      // 和详情弹窗的「分享卡片」一样：拉取作品完整信息后现场生成分享图片
      try {
        btn.disabled = true;
        const w = await (await fetch('/api/works/' + encodeURIComponent(id) + '?nopv=1')).json();
        if (w.error) { showToast(w.error, undefined, 'err'); return; }
        openShareCard(w);
      } catch {
        showToast('分享卡片生成失败，请重试', undefined, 'err');
      } finally {
        btn.disabled = false;
      }
    };
  });
  // 作品明细里的「编辑」：直接打开投稿表单并回填（不用先回列表页翻详情）
  // 走 /api/me/works/:id —— 待审 / 已下架的作品在公开详情接口是 404，作者本人也得能改
  body.querySelectorAll('.sw-edit').forEach(btn => {
    btn.onclick = async e => {
      e.stopPropagation();
      const id = btn.dataset.edit;
      if (!editWorkFn) { showToast('编辑器还没准备好，刷新页面再试'); return; }
      btn.disabled = true;
      try {
        const w = await (await fetch('/api/me/works/' + encodeURIComponent(id))).json();
        if (w.error) { showToast(w.error, undefined, 'err'); return; }
        hideModal(statsModal);
        editWorkFn(w);
      } catch {
        showToast('打开编辑器失败，请重试', undefined, 'err');
      } finally {
        btn.disabled = false;
      }
    };
  });
  body.querySelectorAll('.sw-go').forEach(btn => {
    btn.onclick = async e => {
      e.stopPropagation();
      btn.disabled = true;
      try {
        const r = await fetch('/api/works/' + encodeURIComponent(btn.dataset.go) + '/stage', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ stage: 'live', note: '作者确认已上线' })
        });
        const d = await r.json();
        if (!r.ok) { showToast(d.error || '还不能上线，先补上作品链接', undefined, 'err'); return; }
        showToast('已上线，催更的人已收到通知', undefined, 'ok');
        upcomingSig = '';
        openStats('data');   // 重刷「作品数据」，状态标签跟着变
      } catch { showToast('操作失败，请稍后重试', undefined, 'err'); }
      finally { btn.disabled = false; }
    };
  });
  body.querySelectorAll('.stats-work').forEach(row => {
    row.onclick = (e) => {
      // 2026-12-11：「按天明细」是可展开的 details，点它不该冒泡跳详情页
      if (e.target.closest('details')) return;
      hideModal(statsModal);
      openWork(row.dataset.id);
    };
  });
}

// ---------- 作品数据整页（/works-data，2026-12-10）----------
// 从原「作品数据」弹窗的 data 分支整体迁来：内容越堆越多，弹窗展示不全，改成整页。
// 范围/位置切换、上线后都在本函数里自刷（不再碰 statsModal）；编辑/分享/star 同步仍复用
// 站内弹窗，叠在本页上。未登录给登录引导。注意：本函数不依赖 osBonusCard/loadStarStatus
// （那是弹窗「我的」页的激励卡，空状态这里不摆）。
let worksDataSeq = 0;          // 并发保护：切范围时旧请求晚回来，别覆盖新一次的渲染

// 按作品查（2026-12-10 站长：加个能搜索的 select，看单件作品的数据）。
// 做法是「一次拉全量、切作品零请求」：/api/me/stats 已经把每件作品的每日 trend 都下发了，
// 选中某件只是换个切片，不需要再问服务端。缓存键 =「趋势天数|位置天数」，
// 切回看过的窗口也不再请求，所以整页只在首次进入/换新窗口时有一次加载态。
const worksDataCache = new Map();   // key: `${statsChartDays}|${statsSurfaceDays}`
const WD_CACHE_MS = 3 * 60000;      // 页面内切换一律走缓存：进这一页时 wdSyncSelFromUrl 会清空、编辑/上线后也清，
                                    // 这里只是兜底——同一页停很久再切，也别突然闪一次「加载中」
let worksDataSel = '';              // 当前选中作品 id；'' = 全部作品（汇总口径）
const wdSourceCache = new Map();    // 单件作品的来源统计（本来只按全站聚合，选中时才单独拉，见 /api/me/stats/work/:id）
let wdStarCache = null;             // /api/star/status 同一份，切作品别重复请求

// 从 URL 的 ?work= 取值：分享/刷新后仍停在同一件作品上；顺手清缓存，保证「从别处进来」拿到的是新数据。
function wdSyncSelFromUrl() {
  let id = '';
  try { id = new URLSearchParams(location.search).get('work') || ''; } catch { id = ''; }
  worksDataSel = id;
  worksDataCache.clear();
  wdStarCache = null;
}

// 选中一件作品（'' = 回到全部）：改地址栏 + 用缓存重绘，滚动位置保持原地。
function wdSelectWork(id) {
  worksDataSel = id ? String(id) : '';
  try {
    const u = new URL(location.href);
    if (worksDataSel) u.searchParams.set('work', worksDataSel); else u.searchParams.delete('work');
    // replaceState 而不是 pushState：连点几件作品不该在浏览器历史里堆一串，返回键仍然是「退出这一页」
    history.replaceState(history.state, '', u.pathname + u.search + u.hash);
  } catch { /* 老浏览器不支持 URL 构造就只改内存状态，筛选照常能用 */ }
  const topY = window.scrollY;
  renderWorksDataPage().then(() => window.scrollTo(0, topY));
}

// ---- 作品筛选下拉（自绘，不用原生 select）----
// 原生 select 给不了三件东西：作品缩略图、模糊搜索、每件近 7 天浏览。所以按钮 + 悬浮面板自绘，
// 键盘（↑↓ / Enter / Esc）与点击外面关闭都支持，样式全走站内变量，换主题不用另写。
function wdPickHl(text, kw) {
  const t = String(text == null ? '' : text);
  if (!kw) return escapeHtml(t);
  const i = t.toLowerCase().indexOf(kw);
  if (i < 0) return escapeHtml(t);
  // 分段转义再插 <mark>：整串先转义会把 mark 标签也转掉，直接拼又有 XSS 面
  return escapeHtml(t.slice(0, i)) + '<mark>' + escapeHtml(t.slice(i, i + kw.length)) + '</mark>' + escapeHtml(t.slice(i + kw.length));
}
function wdPickerHtml(works, selId) {
  const sel = selId ? works.find(w => String(w.id) === String(selId)) : null;
  return `
  <div class="wd-picker" id="wdPicker">
    <button type="button" class="wd-picker-btn${sel ? ' is-on' : ''}" id="wdPickBtn"
            aria-haspopup="listbox" aria-expanded="false" aria-controls="wdPickPop"
            title="${sel ? '当前只看这一件，点开可以换' : '按作品查看单件数据'}">
      <span class="ico">${ic('search', 15)}</span>
      <span class="wd-pick-text">${sel ? escapeHtml(sel.title) : `全部作品 · ${works.length} 件`}</span>
      <span class="ico wd-pick-caret">${ic('caret', 14)}</span>
    </button>
    ${sel ? `<button type="button" class="wd-pick-reset" id="wdPickReset">看全部</button>` : ''}
    <span class="wd-picker-hint">${sel ? '整页数据已切到这一件' : '选中一件后，整页只算这一件'}</span>
    <div class="wd-picker-pop" id="wdPickPop" hidden>
      <div class="wd-pick-search">
        <span class="ico">${ic('search', 15)}</span>
        <input type="text" id="wdPickInput" placeholder="搜作品名 / 分类…" autocomplete="off" spellcheck="false"
               role="combobox" aria-expanded="false" aria-autocomplete="list"
               aria-label="搜索作品" aria-controls="wdPickList" />
        <button type="button" class="wd-pick-clear" id="wdPickClear" hidden aria-label="清空搜索">${ic('x-circle', 15)}</button>
      </div>
      <div class="wd-pick-list" id="wdPickList" role="listbox" aria-label="作品列表"></div>
      <div class="wd-pick-foot"><span>↑↓ 选 · Enter 确认 · Esc 关</span><span>共 ${works.length} 件</span></div>
    </div>
  </div>`;
}
function wdPickOptionHtml(w, kw, on) {
  return `
  <button type="button" class="wd-opt${on ? ' is-on' : ''}" role="option" aria-selected="${on ? 'true' : 'false'}" data-id="${escapeHtml(w.id)}">
    ${w.thumb ? `<img src="${escapeHtml(w.thumb)}" alt="" loading="lazy" />` : `<span class="wd-opt-ph">${ic('image', 16)}</span>`}
    <span class="wd-opt-main">
      <b>${wdPickHl(w.title, kw)}</b>
      <i>浏览 ${Number(w.views) || 0} · 7 天 ${Number(w.pv7) || 0}${w.status === 'pending' ? ' · 审核中' : (w.hidden || w.status === 'rejected') ? ' · 已下架' : ''}</i>
    </span>
    <span class="ico wd-opt-check">${ic('check-circle', 15)}</span>
  </button>`;
}
function bindWdPicker(body, works) {
  const wrap = body.querySelector('#wdPicker');
  const btn = body.querySelector('#wdPickBtn');
  const pop = body.querySelector('#wdPickPop');
  const input = body.querySelector('#wdPickInput');
  const list = body.querySelector('#wdPickList');
  const clr = body.querySelector('#wdPickClear');
  if (!wrap || !btn || !pop || !input || !list) return;
  let active = 0;
  const opts = () => [...list.querySelectorAll('.wd-opt')];

  const paintActive = () => {
    const all = opts();
    all.forEach((el, i) => el.classList.toggle('is-active', i === active));
    const el = all[active];
    if (!el) return;
    if (!el.id) el.id = 'wdOpt-' + active;
    // 读屏跟着键盘走：把活动项 id 报给输入框（combobox 的标准做法），不报的话只能听到列表
    input.setAttribute('aria-activedescendant', el.id);
    el.scrollIntoView({ block: 'nearest' });
  };
  const renderList = (kw) => {
    const q = String(kw || '').trim().toLowerCase();
    let items = works;
    if (q) {
      items = works.filter(w => String(w.title).toLowerCase().includes(q) || String(w.category || '').toLowerCase().includes(q));
      // 命中位置越靠前越优先（搜「电池」先把「电池医生」顶上来），同分按近 7 天浏览多的在前
      items = items.slice().sort((a, b) => {
        const ia = String(a.title).toLowerCase().indexOf(q);
        const ib = String(b.title).toLowerCase().indexOf(q);
        return (ia - ib) || ((b.pv7 || 0) - (a.pv7 || 0));
      });
    }
    const html = [];
    if (!q) {
      const onAll = !worksDataSel;
      html.push(`<button type="button" class="wd-opt wd-opt-all${onAll ? ' is-on' : ''}" role="option" aria-selected="${onAll}" data-id="">
        <span class="wd-opt-ph is-all">${ic('bars', 16)}</span>
        <span class="wd-opt-main"><b>全部作品</b><i>${works.length} 件的汇总</i></span>
        <span class="ico wd-opt-check">${ic('check-circle', 15)}</span>
      </button>`);
    }
    items.forEach(w => html.push(wdPickOptionHtml(w, q, String(w.id) === worksDataSel)));
    list.innerHTML = html.length ? html.join('') : '<div class="wd-pick-empty">没有匹配的作品，换个词试试</div>';
    // 每次重绘固定一套 id：aria-activedescendant 指向它，读屏才跟得上 ↑↓ 的移动
    opts().forEach((el, i) => { el.id = 'wdOpt-' + i; });
    // 打开时把高亮落在当前选中项上（没有就第一项），键盘一进来就能直接 ↑↓
    const all = opts();
    active = Math.max(0, all.findIndex(el => el.classList.contains('is-on')));
    paintActive();
  };
  const choose = (id) => { closePop(); wdSelectWork(id); };
  const closePop = () => { pop.hidden = true; btn.setAttribute('aria-expanded', 'false'); input.setAttribute('aria-expanded', 'false'); };
  const openPop = () => {
    if (!pop.hidden) return;
    pop.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
    input.setAttribute('aria-expanded', 'true');
    input.value = '';
    if (clr) clr.hidden = true;
    renderList('');
    // 焦点异步给输入框：Safari 在 click 里直接 focus 会被吞掉
    setTimeout(() => { try { input.focus({ preventScroll: true }); } catch { input.focus(); } }, 0);
  };

  btn.onclick = () => { pop.hidden ? openPop() : closePop(); };
  // 键盘用户按 ↓ 直接展开（WAI combobox 的常规操作），不用先 Enter 再 ↓
  btn.onkeydown = (e) => {
    if (e.key === 'ArrowDown' && pop.hidden) { e.preventDefault(); openPop(); }
  };
  const reset = body.querySelector('#wdPickReset');
  if (reset) reset.onclick = () => wdSelectWork('');

  input.oninput = () => {
    if (clr) clr.hidden = !input.value;
    renderList(input.value);
  };
  if (clr) clr.onclick = () => { input.value = ''; clr.hidden = true; renderList(''); input.focus(); };
  input.onkeydown = (e) => {
    const all = opts();
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!all.length) return;
      active = (active + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length;
      paintActive();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const el = all[active];
      if (el) choose(el.dataset.id);
    } else if (e.key === 'Tab') {
      closePop();   // 键盘把焦点带去别处就把面板收起，别留个幽灵浮层
    }
  };
  // Esc 挂在整块上而不是只挂输入框：面板刚打开、焦点还给输入框之前按 Esc 也该关
  wrap.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !pop.hidden) { e.preventDefault(); closePop(); btn.focus(); }
  });
  // 点选项：用事件委托，列表重绘多少次都只挂一个监听
  list.onclick = (e) => {
    const el = e.target.closest('.wd-opt');
    if (el) choose(el.dataset.id);
  };
  // 鼠标划过时同步高亮，键鼠切换不会打架
  list.onmouseover = (e) => {
    const el = e.target.closest('.wd-opt');
    if (!el) return;
    const i = opts().indexOf(el);
    if (i >= 0 && i !== active) { active = i; paintActive(); }
  };
  // 点面板外面关掉：监听挂在 document，必须自我解绑——这一页每次重绘都会重建下拉，
  // 不判断节点是否还在文档里就会一次渲染留一个死监听。
  const onDocDown = (e) => {
    if (!wrap.isConnected) { document.removeEventListener('pointerdown', onDocDown, true); return; }
    if (!wrap.contains(e.target)) closePop();
  };
  document.addEventListener('pointerdown', onDocDown, true);
}

// ---- 来源那块的公共骨架：全部作品与单件作品共用同一套行/换算文案 ----
function wdSrcRowsHtml(list) {
  return (list || []).slice(0, 8).map(s => `
      <div class="src-row">
        <span class="src-label">${escapeHtml(s.label)}</span>
        <span class="src-bar"><i style="width:${Math.max(2, Math.min(100, Number(s.pct) || 0))}%"></i></span>
        <span class="src-num">${Number(s.n) || 0} · ${Number(s.pct) || 0}%</span>
      </div>`).join('');
}
function wdSrcConvHtml(uv7, act7, out7) {
  if (!uv7) return '';
  const pct = n => (n / uv7 * 100).toFixed(1);
  return `<div class="ss-conv">
        近 7 天共有 <b>${uv7}</b> 位访客；点击「访问 / 下载」<b>${act7}</b> 次（<b>${pct(act7)}%</b>），
        经服务端确认跳转外链 <b>${out7}</b> 次（<b>${pct(out7)}%</b>）。
      </div>`;
}
// 搜索词带来浏览的行：词 + 点开次数 + 人数，条长按最多的一件归一。
// works 是这个词带来的本人作品，悬停 title 里列出来，避免把列表撑长（2026-12-14）。
function wdSearchWordRowsHtml(list) {
  const rows = (list || []).slice(0, 10);
  if (!rows.length) return '<div class="ss-empty">近 7 天还没有搜索词带来浏览</div>';
  // 绝对刻度：条长按点击次数本身画（1 次一小条），不按「最多那件」归一——
  // 搜索词往往很分散（一堆词各带来 1 次），归一会让每条都满格，看着像都很火，误导（2026-12-14）。
  const barW = n => Math.max(4, Math.min(100, Math.round(Math.sqrt(Number(n) || 0) * 22)));
  return rows.map(r => {
    const works = (r.works || []).map(x => x.title).join('、');
    // 找找整句带「找找」角标，和字面搜索词分开（2026-12-16）：整句很长，label 固定宽放不下，
    // 用 title 悬停看全句、可见处截断；角标用主题色小胶囊，不新增 CSS 规则。
    const isFind = r.via === 'find';
    const badge = isFind
      ? '<span style="display:inline-block;margin-right:4px;padding:0 5px;border-radius:999px;background:rgba(133,119,232,.16);color:var(--primary);font-size:10px;font-weight:600;">找找</span>'
      : '';
    const tip = escapeHtml((isFind ? '找找：' : '搜索：') + r.q + (works ? ' · 带来：' + works : ''));
    const shown = String(r.q).length > 11 ? String(r.q).slice(0, 10) + '…' : r.q;
    return `<div class="src-row" title="${tip}">
        <span class="src-label">${badge}${escapeHtml(shown)}</span>
        <span class="src-bar"><i style="width:${barW(r.clicks)}%"></i></span>
        <span class="src-num">${Number(r.clicks) || 0} 次 · ${Number(r.people) || 0} 人</span>
      </div>`;
  }).join('');
}
// 单件作品的来源块：entry 为 null 是「还在拉」，entry.failed 是「没拉到」——
// 三种状态都占着版面，切换作品时后面的卡片不会跟着跳一下。
function wdSoloSrcHtml(w, entry) {
  const head = '<div class="ss-head"><span>近 7 天 · 访客从哪来</span><span class="ss-hint">只算这一件 · 按点开详情时所在页面归类</span></div>';
  if (entry && entry.failed) return `${head}<div class="ss-empty">这件作品的来源统计没拉到，切个作品再切回来试试</div>`;
  if (!entry) return `${head}<div class="ss-empty is-loading">正在算这一件的来源…</div>`;
  const views = Number(entry.views) || 0;
  const uv7 = Number(entry.uv7) || 0;
  if (!views && !uv7) return `${head}<div class="ss-empty">这件作品近 7 天还没有可归类的浏览记录</div>`;
  return `${head}
      ${wdSrcRowsHtml(entry.sources) || '<div class="ss-empty">近 7 天还没有可归类的浏览记录</div>'}
      ${wdSrcConvHtml(uv7, Number(entry.actVisit7) || 0, Number(entry.out7) || 0)}
      <p class="ss-note">「访问 / 下载」统计按钮点击次数，「跳转外链」统计经服务端确认的实际跳出次数；两者都不是去重人数。外链推广带来的来访另见「分享 / 外宣」那一栏。</p>`;
}

// 单件作品的来源统计（懒加载）：只换 #wdSoloSrc 那一块，不惊动整页。
// 拉失败也记进缓存（failed），切回来不必重试同一个错。
async function loadWdSoloSources(w) {
  const id = String(w.id);
  let entry;
  try {
    const r = await fetch('/api/me/stats/work/' + encodeURIComponent(id), { cache: 'no-store' });
    const d = await r.json().catch(() => ({}));
    entry = (r.ok && !d.error) ? d : { failed: true };
  } catch {
    entry = { failed: true };
  }
  wdSourceCache.set(id, entry);
  if (wdSourceCache.size > 40) wdSourceCache.delete(wdSourceCache.keys().next().value);
  // 期间用户可能已经切到别的作品、整页也重绘过：节点还在、选中的还是这一件才写回
  if (worksDataSel !== id) return;
  const slot = $('wdSoloSrc');
  if (slot) slot.innerHTML = wdSoloSrcHtml(w, entry);
  // 同一次请求带下来的搜索词块一起填（2026-12-14）
  const swSlot = $('wdSoloSearchWords');
  if (swSlot) swSlot.innerHTML = wdSoloSearchWordHtml(w, entry);
}

// 单件作品的搜索词块：和来源块共用一次拉取的 entry（里面多了 searchWords / searchWordClicks）。
function wdSoloSearchWordHtml(w, entry) {
  const head = '<div class="ss-head"><span>近 7 天 · 搜索词带来浏览</span><span class="ss-hint">只算这一件 · 搜到后点开的人</span></div>';
  if (entry && entry.failed) return `${head}<div class="ss-empty">这件作品的搜索词统计没拉到，切个作品再切回来试试</div>`;
  if (!entry) return `${head}<div class="ss-empty is-loading">正在算这一件的搜索词…</div>`;
  const list = entry.searchWords || [];
  if (!list.length) return `${head}<div class="ss-empty">这件作品近 7 天还没有搜索词带来的浏览</div>`;
  const total = Number(entry.searchWordClicks) || 0;
  return `${head.replace('只算这一件 · 搜到后点开的人', `共 ${total} 次 · 只算这一件 · 搜到后点开的人`)}${wdSearchWordRowsHtml(list)}
      <p class="ss-note">访客搜了某个词、或用「找找」说了一整句话，在 30 分钟内从结果点开了这件作品，就算带来一次浏览（找找的整句话带「找找」角标）；同一人在窗口内只按一个访客计。这是近似归因，可能混入「本来就想点、恰好之前搜过」的情况。</p>`;
}

async function renderWorksDataPage() {
  const body = $('worksDataBody');
  if (!body) return;
  if (!state.user) {
    body.innerHTML = `<div class="stats-empty">
      <div class="stats-empty-icon"><span class="ico">${ic('chart')}</span></div>
      <p>登录后查看你的作品数据。</p>
      <p class="stats-empty-sub">浏览、点赞、收藏、访客来源、各位置上的曝光与点开，都汇总在这里。</p>
      <button class="btn-primary" id="wdLoginBtn">登录 / 注册</button>
    </div>`;
    const lb = $('wdLoginBtn'); if (lb) lb.onclick = () => openAuth('login');
    return;
  }
  const seq = ++worksDataSeq;
  const cacheKey = `${statsChartDays}|${statsSurfaceDays}`;
  const hit = worksDataCache.get(cacheKey);
  const fresh = hit && Date.now() - hit.at < WD_CACHE_MS;
  let data, surf;
  if (fresh) {
    // 命中缓存：换作品、切回看过的窗口都不再请求，也不闪「加载中」——按作品查的顺滑感全在这一步
    data = hit.data; surf = hit.surf;
  } else {
    body.innerHTML = '<div class="stats-loading">加载中…</div>';
    try {
      // 位置账跟作品数据一起拉：接口很轻，缺了也不该拖慢/打断整页（2026-12-10）
      [data, surf] = await Promise.all([
        fetch(`/api/me/stats?days=${statsChartDays}`, { cache: 'no-store' }).then(r => r.json()),
        fetch(`/api/me/work-surface-stats?days=${statsSurfaceDays}`, { cache: 'no-store' }).then(r => r.json()).catch(() => ({}))
      ]);
    } catch {
      if (seq === worksDataSeq) body.innerHTML = '<div class="stats-loading">加载失败，请稍后重试</div>';
      return;
    }
    if (seq !== worksDataSeq) return;
    worksDataCache.set(cacheKey, { at: Date.now(), data, surf });
    if (worksDataCache.size > 6) worksDataCache.delete(worksDataCache.keys().next().value);   // 只留最近 6 个窗口组合
  }
  if (!data || !Array.isArray(data.works)) {
    body.innerHTML = '<div class="stats-loading">加载失败，请稍后重试</div>';
    return;
  }
  const { totals, days, works } = data;
  const share = data.share || { points: 0 };
  if (typeof share.points === 'number') {
    state.user.points = share.points;   // 同步头部灯火徽章 + 菜单余额
    syncPointsBadge(share.points);
  }

  // 没有任何归属作品：给发布 / 认领引导
  if (!works.length) {
    body.innerHTML = `
      <div class="stats-empty">
        <div class="stats-empty-icon"><span class="ico">${ic('chart')}</span></div>
        <p>你还没有归属自己的作品。</p>
        <p class="stats-empty-sub">提交新作品，或对已收录的作品发起<button type="button" class="stats-claim-link" id="wdGoClaim">「认领」</button>，通过后这里就会显示它的浏览、点赞与收藏数据。</p>
        <button class="btn-primary" id="wdGoSubmit">＋ 去提交作品</button>
      </div>`;
    $('wdGoSubmit').onclick = () => { $('openUpload').click(); };
    $('wdGoClaim').onclick = () => openClaimByCode();
    return;
  }

  // 选中的作品必须还在列表里（作品被删、换了账号、参数乱写都干净回落到「全部作品」），
  // 然后整页的每个数字都换口径：trend / totals / 成绩单 / 来源 / 位置 / 明细。
  const selWork = worksDataSel ? (works.find(w => String(w.id) === String(worksDataSel)) || null) : null;
  worksDataSel = selWork ? String(selWork.id) : '';
  const scopeWorks = selWork ? [selWork] : works;
  const trend = selWork ? (selWork.trend || []) : (data.trend || []);
  // 单件口径全部从这一件的字段推，不去动 totals（totals 是「全部作品」的口径，混用就会出现
  // 「选中一件却显示 6 件的累计浏览」这种一眼假）
  const scopeTotals = selWork ? {
    works: 1,
    views: selWork.views || 0,
    likes: selWork.likes || 0,
    favs: selWork.favs || 0,
    comments: selWork.comments || 0,
    shareVisits: selWork.shareVisits || 0,
    visit: (selWork.actions || {}).visit || 0,
    download: (selWork.actions || {}).download || 0,
    scan: (selWork.actions || {}).scan || 0,
    scanIntent: (selWork.actions || {}).scan_intent || 0,
    out: (selWork.out || {}).total || 0,
    out7: (selWork.out || {}).d7 || 0,
    actVisit7: (selWork.actions7 || {}).visit || 0,
    pv7: selWork.pv7 || 0,
    uv7: selWork.uv7 || 0
  } : totals;

  const RANGES = [[7, '近 7 天'], [30, '近 1 个月'], [180, '近半年']];
  const rangeTabs = RANGES.map(([d, label]) =>
    `<button type="button" class="stats-range-btn${d === statsChartDays ? ' is-on' : ''}" data-days="${d}"${d === statsChartDays ? ' aria-current="true"' : ''}>${label}</button>`
  ).join('');

  // 体验维度只露出有数据的动作：0 值不占位置，避免作品行看起来像没统计。
  // 这些是动作次数，不是去重人数；产品主页跳转只认 out.kinds 里的 site，仓库/作品链接仍留在下方明细。
  const siteOutCount = w => ((w.out && w.out.kinds) || []).reduce((n, x) => n + (x.k === 'site' ? (Number(x.n) || 0) : 0), 0);
  const metric = (label, value, suffix = '', icon = '') => {
    const n = Number(value) || 0;
    if (n <= 0) return '';
    return `<span class="sw-metric">${icon ? `<span class="ico">${ic(icon)}</span> ` : ''}${label ? label + ' ' : ''}<b>${n}</b>${suffix}</span>`;
  };
  const actionLine = w => {
    const a = w.actions || {};
    return [
      metric('访问', a.visit, ' 次'),
      metric('下载', a.download, ' 次'),
      metric('跳转产品主页', siteOutCount(w), ' 次'),
      metric('扫码打开', a.scan, ' 次'),
      metric('查看小程序码', a.scan_intent, ' 次')
    ].join('');
  };

  // 入口构成：把 byType 拆给作者看——「产品主页 访问 3 · App Store 扫码打开 2」比光一个总数有用。
  const typeLine = w => {
    const bt = (w.actions && w.actions.byType) || {};
    const VERB = { visit: '访问', download: '下载', scan: '扫码打开', scan_intent: '查看' };
    const entries = Object.keys(bt).map(k => {
      const i = k.indexOf(':');
      return i < 0 ? { act: '', t: k, n: bt[k] } : { act: k.slice(0, i), t: k.slice(i + 1), n: bt[k] };
    });
    if (!entries.length) return '';
    entries.sort((a, b) => b.n - a.n);
    const parts = entries.map(e => { const tn = e.t === '官网' ? '产品主页' : e.t; return `${escapeHtml(tn)}${e.act ? ' ' + (VERB[e.act] || e.act) : ''} ${e.n}`; });
    return `<div class="sw-types">入口构成：${parts.join(' · ')}</div>`;
  };

  // 真实跳出（/out 网关口径）：经服务端确认跳到产品主页、下载页或源码仓库的次数，与按钮点击分账。
  const OUT_KIND_LABEL = { repo: '源码仓库', site: '产品主页', link: '作品链接' };
  const outLine = w => {
    const o = w.out || { total: 0, d7: 0, kinds: [] };
    if (!o.total) return '';
    const parts = o.kinds.map(x => `${escapeHtml(OUT_KIND_LABEL[x.k] || x.k)} ${x.n}`);
    return `<div class="sw-types sw-out" title="经服务端确认跳出到产品主页、下载页或源码仓库的次数；上面的访问/下载只是按钮点击，含点了没跳出去的">跳转外链 ${o.total}${o.d7 ? `（近 7 天 ${o.d7}）` : ''}：${parts.join(' · ')}</div>`;
  };

  const rows = scopeWorks.map(w => {
    const chip = w.status === 'rejected' ? '<span class="sw-badge is-bad">已下架</span>'
      : w.hidden ? '<span class="sw-badge is-hidden" title="你自主下架的：别人看不到，数据保留，可在作品详情里重新上架">已下架 · 仅自己可见</span>'
      : w.status === 'pending' ? '<span class="sw-badge">审核中</span>'
      : w.stage === 'wip' ? `<span class="sw-badge is-wip">开发中${typeof w.progress === 'number' ? ' ' + w.progress + '%' : ''}</span>`
      : w.stage === 'reviewing' ? '<span class="sw-badge is-review">等上架审核</span>'
      : '';
    const reason = w.reason ? `<div class="sw-reason">下架原因：${escapeHtml(w.reason)}</div>` : '';
    return `
    <div class="stats-work" data-id="${escapeHtml(w.id)}">
      <img src="${escapeHtml(w.thumb)}" alt="" loading="lazy" />
      <div class="sw-main">
        <div class="sw-title">${escapeHtml(w.title)}${chip}</div>
        ${reason}
        <div class="sw-meta">${metric('看过', w.uv, ' 人')}${metric('浏览', w.views, ' 次')}${actionLine(w)}${metric('', w.likes, '', 'heart')}${metric('', w.favs, '', 'star')}${metric('', w.comments, '', 'chat')}${metric('分享', w.shareVisits, '', 'link')}${metric('', w.watch, ' 人催更', 'bell')}</div>
        ${typeLine(w)}
        ${outLine(w)}
        <div class="sw-star" data-star-id="${escapeHtml(w.id)}" hidden></div>
      </div>
      <div class="sw-right">
        ${statsSparkline(w.trend, days)}
        ${(Number(w.pv7) || 0) > 0 ? `<span class="sw-7d">7 天 ${Number(w.pv7)}</span>` : ''}
        <div class="sw-btns">
          ${(w.status !== 'rejected' && (w.stage === 'wip' || w.stage === 'reviewing'))
            ? `<button type="button" class="sw-share sw-go" data-go="${escapeHtml(w.id)}" title="确认已经上线：转到正式列表，并通知所有催更的人">我上线了</button>`
            : ''}
          <button type="button" class="sw-share sw-edit" data-edit="${escapeHtml(w.id)}" title="改标题、简介、链接、宣传图，改完立即生效">编辑</button>
          <button type="button" class="sw-share" data-share="${escapeHtml(w.id)}" title="生成带二维码的分享卡片图片">分享</button>
        </div>
      </div>
    </div>`;
  }).join('');

  // 顶部汇总：压成一行文字；0 值直接不排入，动作指标保留绿色、意图下限灰色。
  const sumItem = (label, val, cls = '') => {
    const n = Number(val) || 0;
    if (n <= 0) return '';
    return `<span class="ss-item${cls ? ' ' + cls : ''}">${label} <b>${n}</b></span>`;
  };
  const summaryLine = [
    // 单件模式拿「只看这一件」顶掉「作品 1」：一眼看出整页换了口径，而不是以为数据掉了
    selWork
      ? `<span class="ss-item is-solo"><span class="ico">${ic('funnel', 13)}</span> 只看这一件</span>`
      : sumItem('作品', scopeTotals.works),
    sumItem('浏览次数', scopeTotals.views),
    sumItem('访问次数', scopeTotals.visit, 'is-act'),
    sumItem('下载次数', scopeTotals.download, 'is-act'),
    sumItem('扫码打开', scopeTotals.scan, 'is-act'),
    ...(scopeTotals.scanIntent ? [sumItem('查看小程序码', scopeTotals.scanIntent, 'is-act is-intent')] : []),
    sumItem('跳转产品主页', scopeWorks.reduce((n, w) => n + siteOutCount(w), 0), 'is-act'),
    sumItem('近 7 天', scopeTotals.pv7),
    sumItem('点赞', scopeTotals.likes),
    sumItem('收藏', scopeTotals.favs),
    sumItem('评论', scopeTotals.comments)
  ].join('');

  // 近 7 天成绩单：全部作品照旧「有曝光才出卡」（0 新增不出，免得「没人看」打击续传动力）；
  // 单件模式改成讲这一件，没曝光也出卡——不然选了一件只看到满屏 0，会以为页面坏了。
  const billRange = `${days[days.length - 7].slice(5).replace('-', '/')} – ${days[days.length - 1].slice(5).replace('-', '/')}`;
  let weekBill = '';
  if (selWork) {
    const r7 = selWork.rank7 || null;
    // 封顶 99%：第 1、2 名四舍五入会变成「超过 100% 的作品」，读着像 bug（2026-12-10）
    const beat = r7 && r7.total > 1 ? Math.min(99, Math.round(((r7.total - r7.rank) / r7.total) * 100)) : 0;
    weekBill = `
    <div class="week-bill">
      <div class="wb-head"><span class="wb-title">近 7 天成绩单</span><span class="wb-range">${billRange}</span></div>
      ${selWork.pv7 > 0
        ? `<p class="wb-line">这件作品最近 7 天被看了 <b>${selWork.pv7}</b> 次，<b>${selWork.uv7}</b> 位访客。</p>
      <p class="wb-top">${r7 ? `全站第 <b>${r7.rank}</b> / ${r7.total} 名${beat ? `，超过 <b>${beat}%</b> 的作品` : ''}；` : ''}累计浏览 <b>${selWork.views}</b> 次 · 点赞 <b>${selWork.likes}</b> · 收藏 <b>${selWork.favs}</b>。</p>`
        : `<p class="wb-line">这件作品近 7 天没有新的浏览。</p>
      <p class="wb-top">累计浏览 <b>${selWork.views}</b> 次 · 点赞 <b>${selWork.likes}</b> · 收藏 <b>${selWork.favs}</b>；想再来一波，试试<a href="/guide" class="stats-promo-link">外宣指南</a>里的 11 个地方。</p>`}
    </div>`;
  } else {
    const weekTop = works.filter(w => w.pv7 > 0).sort((a, b) => b.pv7 - a.pv7);
    if (weekTop.length) {
      const pv7sum = weekTop.reduce((s, w) => s + w.pv7, 0);
      const top = weekTop[0];
      const r7 = top.rank7 || null;
      // 封顶 99%：第 1、2 名四舍五入会变成「超过 100% 的作品」，读着像 bug（2026-12-10）
      const beat = r7 && r7.total > 1 ? Math.min(99, Math.round(((r7.total - r7.rank) / r7.total) * 100)) : 0;
      weekBill = `
    <div class="week-bill">
      <div class="wb-head"><span class="wb-title">近 7 天成绩单</span><span class="wb-range">${billRange}</span></div>
      <p class="wb-line">最近 7 天你的作品被看了 <b>${pv7sum}</b> 次${weekTop.length > 1 ? `（最热门的是下面这件）` : ''}。</p>
      <p class="wb-top">最受欢迎的是<a href="/w/${escapeHtml(top.id)}" data-nav>《${escapeHtml(top.title)}》</a>：近 7 天 <b>${top.pv7}</b> 次曝光 · <b>${top.uv7}</b> 位访客${r7 ? ` · 全站第 <b>${r7.rank}</b> / ${r7.total} 名${beat ? `，超过 <b>${beat}%</b> 的作品` : ''}` : ''}。</p>
    </div>`;
    }
  }

  // 近 7 天浏览来源：固定近 7 天，不跟趋势图窗口切换。
  // 全部作品直接用主接口下发的聚合结果；单件作品的来源是全站口径、不能混着给，
  // 选中时单独拉一次 /api/me/stats/work/:id（先画已有数字，到了再换，不留空白坑）。
  const sourceBlock = selWork
    ? `<div class="stats-sources" id="wdSoloSrc">${wdSoloSrcHtml(selWork, wdSourceCache.get(String(selWork.id)) || null)}</div>`
    : (() => {
      const uv7 = Number(scopeTotals.uv7) || 0;
      if (!(Number(data.sourceViews) || 0) && !uv7) return '';
      return `
    <div class="stats-sources">
      <div class="ss-head"><span>近 7 天 · 访客从哪来</span><span class="ss-hint">只算你自己的作品 · 按点开详情时所在页面归类</span></div>
      ${wdSrcRowsHtml(data.sources) || '<div class="ss-empty">近 7 天还没有可归类的浏览记录</div>'}
      ${wdSrcConvHtml(uv7, Number(scopeTotals.actVisit7) || 0, Number(scopeTotals.out7) || 0)}
      <p class="ss-note">「访问 / 下载」统计按钮点击次数，「跳转外链」统计经服务端确认的实际跳出次数；两者都不是去重人数。外链推广带来的来访另见「分享 / 外宣」那一栏。</p>
    </div>`;
    })();

  // 近 7 天搜索词带来浏览：别人搜了什么词、随后点开了作者的作品（2026-12-14）。
  // 全部作品直接用主接口的聚合；单件用独立 slot，跟来源块同一次请求一起填，不留空白坑。
  const searchWordBlock = selWork
    ? `<div class="stats-sources" id="wdSoloSearchWords">${wdSoloSearchWordHtml(selWork, wdSourceCache.get(String(selWork.id)) || null)}</div>`
    : (() => {
      const list = Array.isArray(data.searchWords) ? data.searchWords : [];
      if (!list.length && !(Number(data.searchWordClicks) || 0)) return '';
      return `
    <div class="stats-sources">
      <div class="ss-head"><span>近 7 天 · 搜索词带来浏览</span><span class="ss-hint">共 ${Number(data.searchWordClicks) || 0} 次 · 别人搜到后点开 · 同人 30 分钟内近似归因</span></div>
      ${wdSearchWordRowsHtml(list)}
      <p class="ss-note">访客搜了某个词、或用「找找」说了一整句话，在 30 分钟内从结果点开了你的作品，就算带来一次浏览（找找的整句话带「找找」角标，悬停看全文和带来哪几件）；条数是点开次数，后面是去重人数。从首页 / 榜单点开的不算；这是近似归因，可能混入「本来就想点、恰好之前搜过」的情况。</p>
    </div>`;
    })();

  // 各浏览位置的曝光 / 点击：只给作者本人看，按作品、按天拆，没有别人的浏览就整块不画。
  const surfaceBlock = (() => {
    // 单件模式只看这一件的位置账：位置数据本来就按作品下发，纯前端筛，不用另开接口
    const srows = (Array.isArray(surf && surf.rows) ? surf.rows : [])
      .filter(r => !selWork || String(r.id) === String(selWork.id));
    if (!srows.length) {
      // 全部作品没记录就整块不画；单件模式要留一句说明，不然会被当成页面坏了
      if (!selWork) return '';
      return `
    <div class="stats-sources ws-surface">
      <div class="ss-head"><span>各位置 · 谁在看你的作品</span><span class="ss-hint">只算别人 · 按天记</span></div>
      <div class="ss-empty">这件作品近 ${statsSurfaceDays} 天在所有浏览位置上都没有曝光记录。</div>
    </div>`;
    }
    // 位置表由服务端下发，前端不再写死列；老后端缺字段时退回最初五列。
    const fallbackLabels = { wander: '随便逛逛', latest: '最新', hot: '最热', rank: '榜单', promo: '推广位' };
    const serverKeys = Object.keys((surf && surf.surfaces) || {});
    const keys = serverKeys.length ? serverKeys : Object.keys(fallbackLabels);
    const labels = Object.assign(fallbackLabels, (surf && surf.surfaces) || {});
    const days = Array.isArray(surf && surf.days) ? surf.days : [];
    const num = n => Number(n) || 0;
    const cell = s => `<span class="src-num" style="flex:1;text-align:left;white-space:normal">曝光 ${num(s && s.impPv)} 次 / ${num(s && s.impUv)} 人 · 点开 ${num(s && s.clkPv)} 次 / ${num(s && s.clkUv)} 人</span>`;
    const rng = [7, 30].map(d => `<button type="button" class="stats-range-btn${d === statsSurfaceDays ? ' is-on' : ''}" data-ws-days="${d}">${d === 7 ? '近 7 天' : '近 30 天'}</button>`).join('');
    return `
    <div class="stats-sources ws-surface">
      <div class="ss-head"><span>各位置 · 谁在看你的作品</span><span class="ss-hint">只算别人 · 按天记</span></div>
      <div class="stats-range" role="group" aria-label="位置统计时间范围">${rng}</div>
      ${srows.map(r => `
        <div class="stats-work ws-work" data-id="${escapeHtml(r.id)}">
          <div class="sw-main">
            <div class="sw-title">${escapeHtml(r.title)}<span class="sw-types">近 ${statsSurfaceDays} 天曝光 ${num(r.total.impPv)} 次 · 点开 ${num(r.total.clkPv)} 次</span></div>
            ${keys.map(k => `<div class="src-row" style="font-size:13px"><span class="src-label">${escapeHtml(labels[k])}</span>${cell(r[k])}</div>`).join('')}
            <details class="sw-types" style="margin-top:6px"><summary style="cursor:pointer">按天明细</summary>
              ${days.map(d => `<div class="src-row" style="font-size:12.5px"><span class="src-label">${escapeHtml(String(d).slice(5).replace('-', '/'))}</span>${cell((r.byDay || {})[d])}</div>`).join('')}
            </details>
          </div>
        </div>`).join('')}
      <p class="ss-note">「次数 / 人数」：人数按登录账号或未登录浏览器当天去重，跨天不重复算同一个人；同作品同位置同访客 5 分钟内只记 1 次曝光。点击只认点进作品详情，收藏/分享等按钮不算。搜索结果单列，详情页推荐合并「相关作品 + 作者的其他作品」，收藏 / 点赞这类个人书架不计。推广位汇总你的作品在推荐位、自荐位等广告位的曝光与点击，沿用广告账历史；作者本人预览不计入。</p>
    </div>`;
  })();

  body.innerHTML = `
    ${works.length > 1 ? wdPickerHtml(works, worksDataSel) : ''}
    <div class="stats-summary is-line">${summaryLine}</div>
    <p class="wd-metric-note">看过人数按访客去重；访问、下载、产品主页跳转是动作次数，同一个人的多次操作会累计。</p>
    ${weekBill}
    <div class="stats-star-bar" id="dataStarBar" hidden>
      <span>开源作品的 GitHub star 按 1:1 换灯火，点一下同步你名下所有开源作品</span>
      <button type="button" class="sw-share" id="dataStarSync">更新 star 奖励</button>
    </div>
    <div class="stats-chart" title="每天一条真实数据，没数据的日子按 0 画">
      <div class="stats-chart-head">
        <div class="stats-chart-title">
          <span>浏览趋势</span>
          <span class="stats-chart-hint">${
            window.matchMedia && window.matchMedia('(hover: none), (pointer: coarse)').matches ? '点折线看每日数值' : '悬停折线看每日数值'}</span>
        </div>
        <div class="stats-range" role="group" aria-label="浏览趋势时间范围">${rangeTabs}</div>
      </div>
      ${statsLineHtml(days, trend)}
    </div>
    ${sourceBlock}
    ${searchWordBlock}
    ${surfaceBlock}
    <div class="stats-works-head">${selWork ? '作品明细 · 只看这一件' : '作品明细'}${selWork ? ' <button type="button" class="wd-clear-sel" id="wdClearSel">看全部作品 →</button>' : ''}</div>
    <div class="stats-works">${rows}</div>
    <p class="stats-tip">
      数据统计包含弹窗与独立页面两种浏览方式；「访客」按登录账号 / IP 去重。<br />
      签到和分享成绩在顶部「签到」按钮与「推荐」弹窗里。
    </p>
    <p class="stats-tip stats-act-tip">
      <b>浏览</b>是「多少人看到」，<b>点开访问 / 下载 / 扫码人数</b>是「多少人真的去用了」——都按真实动作计数，自己点自己的不算。<br />
      <b>扫码人数</b>：详情页的二维码是站内短链码，扫码会先经过我们服务器再跳转；同一台设备 / 同一网络对同一作品一天只算 1 个人，所以这是「多少人扫过」，不是「扫了多少次」（早期数据按次数统计，之后按人数）。<br />
      <b>小程序码查看</b>：小程序码由作者上传，扫码发生在微信里、网页看不到，只能统计「点了放大 / 保存二维码」的人，是真实扫码数的<b>下限</b>，别和访问数直接对比。
    </p>
    <p class="stats-tip stats-promo-tip">
      作品想被更多人看到？<a href="/guide" class="stats-promo-link">看外宣指南 →</a>
      11 个适合发新品的地方，每个都配好了现成文案；也可以打开作品详情页点「外宣包」一键生成。
    </p>`;

  bindStatsLine(body);
  bindRowSpark(body);

  // 按作品查：下拉只在有 2 件以上时存在；「看全部作品」是另一条回到汇总的捷径。
  if (works.length > 1) bindWdPicker(body, works);
  const wdClear = body.querySelector('#wdClearSel');
  if (wdClear) wdClear.onclick = () => wdSelectWork('');
  // 单件作品的来源要单独算（全站聚合口径不能拿来当这一件的）：没有缓存就去拉，回来只换那一块，
  // 不重绘整页——所以切作品是零请求、拉来源也不会让整页闪一下。
  if (selWork && !wdSourceCache.has(String(selWork.id))) loadWdSoloSources(selWork);
  // 切范围/位置：整页自刷（不再 openStats('data')），滚动位置用 window（整页是 window 滚动）
  body.querySelectorAll('.stats-range-btn').forEach(btn => {
    btn.onclick = () => {
      if (btn.dataset.wsDays) return;   // 位置统计那组按钮另绑，别跟着趋势图换档
      const d = Number(btn.dataset.days);
      if (d === statsChartDays) return;
      statsChartDays = d;
      const topY = window.scrollY;
      renderWorksDataPage().then(() => window.scrollTo(0, topY));
    };
  });
  body.querySelectorAll('[data-ws-days]').forEach(btn => {
    btn.onclick = () => {
      const d = Number(btn.dataset.wsDays);
      if (d === statsSurfaceDays) return;
      statsSurfaceDays = d;
      const topY = window.scrollY;
      renderWorksDataPage().then(() => window.scrollTo(0, topY));
    };
  });

  // 作品明细：每行开源作品显示 star 账；「更新 star 奖励」只放一个（整页 body 内查找）
  (async () => {
    // star 账整页只拉一次：按作品查时每次切换都重拉这一份纯浪费（wdSyncSelFromUrl 进页面时才清空）
    let list = wdStarCache;
    if (!list) {
      list = [];
      try {
        const r = await fetch('/api/star/status', { cache: 'no-store' });
        const d = await r.json().catch(() => ({}));
        if (r.ok && d.ok && Array.isArray(d.works)) list = d.works;
      } catch { return; }
      wdStarCache = list;
    }
    const bar = body.querySelector('#dataStarBar');
    if (bar && list.length) bar.hidden = false;      // 没有开源作品就不占版面
    const btn = body.querySelector('#dataStarSync');
    if (btn) btn.onclick = () => openStarSync();
    const slots = [...body.querySelectorAll('.sw-star')];
    for (const s of list) {
      const el = slots.find(x => x.dataset.starId === String(s.id));
      if (!el) continue;
      const bits = [];
      bits.push(typeof s.stars === 'number' ? `★ ${s.stars} star` : '还没同步过 star');
      bits.push(`已结算 ${s.settled}`);
      if (typeof s.pending === 'number' && s.pending > 0) bits.push(`待结算 ${s.pending}`);
      if (!s.isGithub) bits.push('其他托管站 · 人工核对');
      else if (s.repoExists === false) bits.push('仓库链接打不开');
      else if (s.needsReview) bits.push('待站长核定');
      el.textContent = bits.join(' · ');
      el.hidden = false;
    }
  })();

  body.querySelectorAll('.sw-share[data-share]').forEach(btn => {
    btn.onclick = async e => {
      e.stopPropagation();
      const id = btn.dataset.share;
      try {
        btn.disabled = true;
        const w = await (await fetch('/api/works/' + encodeURIComponent(id) + '?nopv=1')).json();
        if (w.error) { showToast(w.error, undefined, 'err'); return; }
        openShareCard(w);
      } catch {
        showToast('分享卡片生成失败，请重试', undefined, 'err');
      } finally {
        btn.disabled = false;
      }
    };
  });
  // 作品明细里的「编辑」：直接打开投稿表单并回填，叠在整页上（不再关弹窗）
  body.querySelectorAll('.sw-edit').forEach(btn => {
    btn.onclick = async e => {
      e.stopPropagation();
      const id = btn.dataset.edit;
      if (!editWorkFn) { showToast('编辑器还没准备好，刷新页面再试'); return; }
      btn.disabled = true;
      try {
        const w = await (await fetch('/api/me/works/' + encodeURIComponent(id))).json();
        if (w.error) { showToast(w.error, undefined, 'err'); return; }
        editWorkFn(w);
      } catch {
        showToast('打开编辑器失败，请重试', undefined, 'err');
      } finally {
        btn.disabled = false;
      }
    };
  });
  body.querySelectorAll('.sw-go').forEach(btn => {
    btn.onclick = async e => {
      e.stopPropagation();
      btn.disabled = true;
      try {
        const r = await fetch('/api/works/' + encodeURIComponent(btn.dataset.go) + '/stage', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ stage: 'live', note: '作者确认已上线' })
        });
        const d = await r.json();
        if (!r.ok) { showToast(d.error || '还不能上线，先补上作品链接', undefined, 'err'); return; }
        showToast('已上线，催更的人已收到通知', undefined, 'ok');
        upcomingSig = '';
        worksDataCache.clear();   // 状态变了：别拿 20 秒内的旧缓存糊弄
        renderWorksDataPage();   // 重刷整页，状态标签跟着变
      } catch { showToast('操作失败，请稍后重试', undefined, 'err'); }
      finally { btn.disabled = false; }
    };
  });
  body.querySelectorAll('.stats-work').forEach(row => {
    row.onclick = (e) => {
      // 2026-12-11：「按天明细」是可展开的 details，点它（含内部行）不该冒泡跳详情页
      if (e.target.closest('details')) return;
      openWork(row.dataset.id);
    };
  });
}

// ---------- 推广联盟独立页（/affiliate，2026-12-10）----------
// 邀请成员看关系与贡献，返现明细看现金账：一级返佣、实付×30%、冷静期30天、满¥5提现、人工审核。
// 页面骨架在 index.html，这里只拉 /api/me/affiliate 并渲染，不再使用弹窗。
let affTab = 'members';
let affMemberUid = '';
let affData = null;
// 2026-12-10：推广外链只带用户 id，不带登录名。快照里没 id 时宁可不渲染，别把 @账号漏出去。
function affRef() { return String((state.user && state.user.id) || ''); }
// 兼容旧调用：推广联盟现在是独立页面，不再弹窗。
function openAffiliateModal() { navigate('/affiliate'); }
function renderAffiliatePage() {
  // 2026-12-17：从作者主页返回时保留上次选中的 tab，不再每次进页都重置为邀请成员。
  affMemberUid = '';
  return loadAffiliatePanel();
}
async function loadAffiliatePanel() {
  const body = $('affiliateBody');
  if (!body) return;
  // 2026-12-21 站长：邀请达人榜从左栏 tab 挪到右栏顶部常驻，推广卡顺排其下。
  // 榜单是公开接口，登录/未登录都要渲染；单独一条 Promise，榜单失败不影响主面板，主面板失败也不拖累榜单。
  const boardP = fetch('/api/affiliate/leaderboard', { cache: 'no-store' })
    .then(r => r.json()).then(j => (j && j.ok) ? j.data : null).catch(() => null);
  boardP.then(b => { if (b) renderAffRailBoard(b); });
  if (!state.user) {
    // 2026-12-10 站长「这个页面未登录也能访问」：页面照旧开放（好让游客先看懂这是什么、右栏返佣卡也能曝光），
    // 但原来只有一个礼盒+一句话的登录框，白占一大片，看不出值不值得参与。改成引导落地页：
    // 讲清怎么玩、能拿多少、什么规则，底部才放登录/注册。数字全部取 affiliate.js 里站长定的真实口径
    // （30% 返现 / 注册后 365 天内 / 冷静期 30 天 / 满 ¥5 提现 / 只做一级），改规则时这里要跟着改。
    body.innerHTML = affIntroHtml();
    const btn = body.querySelector('#affLoginBtn');
    if (btn) btn.onclick = () => openAuth('login');
    return;
  }
  body.innerHTML = '<div class="aff-empty">正在加载推广联盟…</div>';
  let d;
  try {
    d = await fetch('/api/me/affiliate', { cache: 'no-store' }).then(r => r.json()).catch(() => null);
  } catch (e) { body.innerHTML = '<div class="aff-empty">加载失败，请刷新重试</div>'; return; }
  if (!d || !d.ok) { body.innerHTML = '<div class="aff-empty">' + escapeHtml((d && d.error) || '加载失败') + '</div>'; return; }
  affData = d.data || {};
  affData.leaderboard = await boardP;
  renderAffiliatePanel(body, affData);
}

// 未登录访客看到的引导落地页（2026-12-10）。只讲规则、不承诺做不到的事：
// 30% 返现基数是他实付金额（退款则对应返现作废）、只认直接邀请、注册后 365 天内的充值算数、
// 冷静期 30 天、满 ¥5 可提现到支付宝（人工审核）。价与规则变了改这里，别在别处另写一套。
function affIntroHtml() {
  // 2026-12-11 站长要求：推广联盟页要把邀请注册的灯火奖励讲清楚，尤其是「满 5 人 +2000、
  // 此后每满 5 人 +3000」的里程碑（真实口径见 server.js payInviteMilestones，不封顶、每档终身各一次）。
  // 之前这页只写了 30% 现金返现，游客看不出邀请本身还有一档档灯火阶梯，补上这块避免漏讲。
  return `
  <div class="aff-intro">
    <div class="aff-intro-hero">
      <span class="aff-intro-kicker">现金返现 · 30%</span>
      <h3 class="aff-intro-title">带朋友来造梦，他在站里花的钱，你拿三成</h3>
      <p class="aff-intro-sub">造梦橱窗靠作品推广收的那点钱活着，也都是独立开发者自己掏的。你把对的人带进来，他买灯火消费的 30% 直接分给你——现金，不是站内积分。直接充值到「我的余额」不返佣，用余额买灯火才按消费计。</p>
      <div class="aff-intro-actions">
        <button type="button" class="btn-primary" id="affLoginBtn">登录 / 注册，生成我的邀请链接</button>
      </div>
      <p class="aff-intro-note">登录后邀请链接和专属推广素材会自动生成，不用自己拼。</p>
    </div>

    <ol class="aff-intro-steps">
      <li>
        <b>1</b>
        <strong>复制你的邀请链接</strong>
        <span>登录进来自动生成，链接带你的用户 ID，发到哪儿都认你。</span>
      </li>
      <li>
        <b>2</b>
        <strong>朋友点链接注册</strong>
        <span>注册那一刻就绑在你名下，只认直接邀请，不做多级分销。</span>
      </li>
      <li>
        <b>3</b>
        <strong>他买灯火，你拿 30%</strong>
        <span>按实付金额算，冷静期 30 天后进可提现余额。直接充值进余额不算，用余额买灯火才计。</span>
      </li>
    </ol>

    <div class="aff-intro-calc">
      <span class="aff-intro-calc-label">算一下 · 现金返现</span>
      <div class="aff-intro-calc-row"><span>朋友买灯火 ¥100</span><i aria-hidden="true">→</i><b>你 +¥30</b></div>
      <div class="aff-intro-calc-row"><span>朋友买灯火 ¥300</span><i aria-hidden="true">→</i><b>你 +¥90</b></div>
      <div class="aff-intro-calc-row"><span>朋友买灯火 ¥1000</span><i aria-hidden="true">→</i><b>你 +¥300</b></div>
    </div>

    <div class="aff-intro-calc aff-intro-lamp">
      <span class="aff-intro-calc-label">邀请注册 · 灯火阶梯（与现金分开算）</span>
      <div class="aff-intro-calc-row"><span>好友注册</span><i aria-hidden="true">→</i><b>+100 盏</b></div>
      <div class="aff-intro-calc-row"><span>好友上架首件作品</span><i aria-hidden="true">→</i><b>+1000 盏</b></div>
      <div class="aff-intro-calc-row"><span>累计邀请满 5 人</span><i aria-hidden="true">→</i><b>+2000 盏</b></div>
      <div class="aff-intro-calc-row"><span>此后每满 5 人（10 / 15 / 20 / 25…）</span><i aria-hidden="true">→</i><b>+3000 盏</b></div>
    </div>

    <ul class="aff-intro-rules">
      <li><b>返现 30%</b>，基数是他实际支付的金额（买灯火包，含用余额买灯火；直接充值进余额不返佣），订单退款了这笔返现跟着作废。</li>
      <li>他注册后 <b>365 天</b>内的消费都算，超过就不算了。</li>
      <li>支付成功先记「冷静期中」，<b>满 30 天</b>未退款才进可提现。</li>
      <li>累计<b>满 ¥5</b> 可申请提现，填支付宝账号和真实姓名，站长核对后人工转账。</li>
      <li>灯火另算：邀请注册 <b>+100 盏</b>、好友上架首件作品 <b>+1000 盏</b>；累计邀请<b>满 5 人一次性 +2000 盏</b>，此后<b>每满 5 人（10 / 15 / 20 / 25…）再 +3000 盏，不封顶</b>，每档终身各一次，到账有站内通知。</li>
    </ul>
  </div>`;
}

function affYuan(fen) { return '¥' + ((Number(fen) || 0) / 100).toFixed(2); }
function affDate(v, withTime) {
  const t = Date.parse(v || '');
  if (!t) return '—';
  const d = new Date(t);
  const day = d.toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' });
  return withTime ? day + ' ' + d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false }) : day;
}
function affAvatar(m) {
  const name = String(m.displayName || m.username || '友').trim();
  return m.avatar
    ? `<img class="aff-avatar" src="${escapeHtml(m.avatar)}" alt="" loading="lazy" />`
    : `<span class="aff-avatar">${escapeHtml(Array.from(name)[0] || '友')}</span>`;
}
function affRecordRows(records) {
  if (!(records || []).length) return '<div class="aff-empty">还没有返现记录。好友完成充值后，这里会显示每一笔返现和状态。</div>';
  return (records || []).map(r => {
    const st = { pending: '冷静期中', available: '可提现', requested: '审核中', paid: '已打款', rejected: '已驳回', void: '已作废', spent: '已使用' }[r.status] || r.status;
    const when = r.status === 'pending' && r.availableAt ? ' · ' + affDate(r.availableAt) + ' 可提' : '';
    return `<div class="aff-record">
      <span>${escapeHtml(r.payerName || '好友')} 充值<small>${affYuan(r.paidFen)} · ${affDate(r.createdAt)} · ${escapeHtml(r.productName || '站内消费')}</small></span>
      <span class="aff-record-right"><b>+${affYuan(r.rebateFen)}</b><small>${st}${when}</small></span>
    </div>`;
  }).join('');
}
// 邀请成员列表（2026-12-11 站长定）：卡片墙一屏放不了几人，改表格式行，昵称/作品/消费/返现一眼扫完。
// 点整行进该成员明细；主页入口放在详情页里。移动端沿用 aff-member-row 的 data-label 折行样式。
function affMemberRows(members) {
  if (!members.length) return '<div class="aff-empty">还没有邀请成员。把专属链接发给朋友，对方注册后会自动出现在这里。</div>';
  const head = `<div class="aff-tr aff-th"><span>成员 / 注册时间</span><span>作品</span><span>累计消费</span><span>我的返现</span><span></span></div>`;
  return head + members.map(m => {
    const works = Array.isArray(m.works) ? m.works : [];
    // 服务端只下发前 4 件缩略，别写成「共 N 件」误导；列第一件标题就够了。
    const workText = works.length
      ? `《${escapeHtml(works[0].title || '未命名作品')}》${works.length > 1 ? ' 等' : ''}`
      : '还没发布作品';
    return `<button type="button" class="aff-tr aff-member-row" data-member="${escapeHtml(m.uid)}" title="查看 ${escapeHtml(m.displayName || m.username)} 的消费与返现明细">
      <span class="aff-person">
        ${affAvatar(m)}
        <span class="aff-person-main">
          <span class="aff-person-name">${escapeHtml(m.displayName || m.username)}</span>
          <span class="aff-person-sub">@${escapeHtml(m.username)} · ${affDate(m.registeredAt)} 加入</span>
        </span>
      </span>
      <span class="aff-cell" data-label="作品">${workText}</span>
      <span class="aff-cell" data-label="累计消费">${affYuan(m.paidFen)}</span>
      <span class="aff-cell aff-money" data-label="我的返现">+${affYuan(m.rebateFen)}</span>
      <span class="aff-cell aff-row-detail" data-label="明细">明细 ›</span>
    </button>`;
  }).join('');
}
// 推广素材（2026-12-10 二次改版，站长否掉第一版「拉新横幅」口径）：
// 卡面不出现任何「注册领灯火 / 立即加入」这类话术——一眼像传销，没人肯贴到自己站上。
// 这里做成一块可编辑的「作品集铭牌」：版式 / 主题 / 强调色 / 尺寸 / 文案 / 对齐全部可改，
// 参数直接进 /invite-card/:ref.svg 的 query，改一格预览立刻跟着变，代码片段同步刷新。
const AFF_KIT_PRESETS = [
  { key: 'banner', label: '横幅', w: 640, h: 200 },
  { key: 'wide', label: '宽幅', w: 880, h: 240 },
  { key: 'square', label: '方卡', w: 400, h: 400 },
  { key: 'quote', label: '语录卡', w: 520, h: 300 },
  { key: 'badge', label: '徽章', w: 320, h: 96 },
];
// 配色（2026-12-10 重挑）：保留老 key 不破坏已存 localStorage；每组底/字/强调色都在服务端 INVITE_THEMES 有同一份，
// dot/ring 给色板圆点用，bg/fg/accent 直接进 SVG，前端改色必须两边一起改，否则预览和生成图对不上。
const AFF_KIT_THEMES = [
  { key: 'paper', label: '云纸', dot: '#f6f1e7', ring: '#e2d9c6', accent: '#c85a3c', bg: '#fdfbf5', fg: '#201d19' },
  { key: 'ink', label: '深海', dot: '#17233a', ring: '#2c3e5c', accent: '#5fa8f0', bg: '#0f1a2d', fg: '#edf3ff' },
  { key: 'clay', label: '可可', dot: '#3a2a21', ring: '#5c4434', accent: '#efa468', bg: '#2b1f19', fg: '#fbf0e6' },
  { key: 'forest', label: '苔绿', dot: '#1b3029', ring: '#345448', accent: '#7fd3a8', bg: '#14241f', fg: '#ecf7f1' },
  { key: 'nebula', label: '星云', dot: '#2b2450', ring: '#463c74', accent: '#b7a2ff', bg: '#1e1a39', fg: '#f2eeff' },
  { key: 'mono', label: '纯白', dot: '#ffffff', ring: '#e0e0e0', accent: '#111111', bg: '#ffffff', fg: '#111111' },
];
let affKitFormat = 'html';
// 用户改过的卡面参数。存 localStorage，刷新/换标签页回来还在，不用每次重调。
let affKitCfg = null;
// 默认字体（2026-12-10 站长定）：黑体。衬线仍可手动选，只是不再当初始值。
function affKitDefaultCfg() {
  return { preset: 'banner', w: 0, h: 0, theme: 'paper', accent: '', bg: '', fg: '', align: 'left', r: '', font: 'sans', title: '', eyebrow: '', sub: '', by: '' };
}
function affKitGetCfg() {
  if (affKitCfg) return affKitCfg;
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem('zm-aff-kit') || 'null'); } catch (e) { saved = null; }
  affKitCfg = Object.assign(affKitDefaultCfg(), saved && typeof saved === 'object' ? saved : {});
  return affKitCfg;
}
function affKitSaveCfg() {
  try { localStorage.setItem('zm-aff-kit', JSON.stringify(affKitCfg)); } catch (e) { /* 隐私模式下写不进去，忽略 */ }
}
// 卡片图地址：只有真正改过的参数才进 query，保持 URL 干净、预览图也能吃到浏览器缓存。
function affKitUrl(cfg, bust) {
  const ref = affRef();
  if (!ref) return '';
  const p = new URLSearchParams();
  if (cfg.preset) p.set('preset', cfg.preset);
  if (Number(cfg.w) > 0) p.set('w', Math.round(Number(cfg.w)));
  if (Number(cfg.h) > 0) p.set('h', Math.round(Number(cfg.h)));
  if (cfg.theme) p.set('theme', cfg.theme);
  if (cfg.accent) p.set('accent', String(cfg.accent).replace('#', ''));
  if (cfg.bg) p.set('bg', String(cfg.bg).replace('#', ''));
  if (cfg.fg) p.set('fg', String(cfg.fg).replace('#', ''));
  if (cfg.align === 'center') p.set('align', 'center');
  if (cfg.font === 'sans') p.set('font', 'sans');
  if (String(cfg.r).length) p.set('r', Math.round(Number(cfg.r)) || 0);
  if (cfg.title) p.set('title', cfg.title);
  if (cfg.eyebrow) p.set('eyebrow', cfg.eyebrow);
  if (cfg.sub) p.set('sub', cfg.sub);
  if (cfg.by) p.set('by', cfg.by);
  if (bust) p.set('_p', String(Date.now()));
  return (location.origin || '') + '/invite-card/' + encodeURIComponent(ref) + '.svg?' + p.toString();
}
// 12-10 补：浏览器原生取色器只有 RGB，没有 hex 输入框；用户想直接粘 #AAAAAA。
// 这里把 hex 当第三个输入口：只收 3/6 位，统一补 # 转大写（服务端也只认 6 位 hex），
// 别的原样打回，避免把奇怪字符串带进 SVG 参数。
function affKitNormalHex(raw) {
  const s = String(raw == null ? '' : raw).trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(s)) return '#' + s.split('').map(c => c + c).join('').toUpperCase();
  if (/^[0-9a-fA-F]{6}$/.test(s)) return '#' + s.toUpperCase();
  return '';
}
// 片段：HTML/MD 走外链图（GitHub README 会剥 SVG 内 <a>，所以必须外层 <a> 包图）；
// SVG 给的是可内联源码，渲染后由 affKitLoadSvg 异步填真实内容。
function affKitSnippet(style, format, imgUrl, link) {
  const alt = (affKitGetCfg().title || '').trim() || '造梦橱窗 · 独立开发者的作品橱窗';
  if (format === 'md') return `[![${alt}](${imgUrl})](${link})`;
  if (format === 'svg') return '正在载入 SVG 源码…';
  return `<a href="${link}" target="_blank" rel="noopener"><img src="${imgUrl}" alt="${alt}" style="max-width:100%;height:auto" /></a>`;
}
function affKitLoadSvg(body, imgUrl) {
  if (affKitFormat !== 'svg') return;
  const ta = body.querySelector('#affKitCode');
  if (!ta) return;
  fetch(imgUrl, { cache: 'no-store' }).then(r => r.text()).then(txt => {
    if (ta.isConnected && affKitFormat === 'svg') ta.value = txt;
  }).catch(() => { if (ta.isConnected) ta.value = '加载失败，请切到 HTML / Markdown 重新复制。'; });
}
function affKitHtml() {
  const ref = affRef();
  if (!ref) return '<div class="aff-empty">正在准备你的专属链接…</div>';
  const cfg = affKitGetCfg();
  const imgUrl = affKitUrl(cfg);
  const link = (location.origin || '') + '/r/' + encodeURIComponent(ref);   // 2026-12-12：路径式分享链接
  const formats = [{ key: 'html', label: 'HTML' }, { key: 'md', label: 'Markdown' }, { key: 'svg', label: 'SVG 源码' }];
  const snippet = affKitSnippet(cfg.preset, affKitFormat, imgUrl, link);
  const val = (v) => escapeHtml(v || '');
  const th = AFF_KIT_THEMES.find(t => t.key === cfg.theme) || AFF_KIT_THEMES[0];
  // 色卡和 hex 框用同一份初值，免得一个显示主题色、一个显示空值
  const accentVal = affKitNormalHex(cfg.accent) || affKitNormalHex(th.accent) || '#C85A3C';
  const bgVal = affKitNormalHex(cfg.bg) || affKitNormalHex(th.bg) || '#FFFFFF';
  const fgVal = affKitNormalHex(cfg.fg) || affKitNormalHex(th.fg) || '#111111';
  return `<div class="aff-kit">
    <div class="aff-kit-head"><div><h4>作品铭牌 · 贴到你的网站或 README</h4><p>一张可以完全改成你自己口吻的卡片。版式、配色、文案都能调，改完直接复制代码。</p></div></div>
    <div class="aff-kit-main">
      <div class="aff-kit-preview-col">
        <div class="aff-kit-preview" id="affKitPreviewWrap"><img id="affKitPreview" src="${escapeHtml(imgUrl)}" alt="作品铭牌预览" /></div>
        <div class="aff-kit-styles">${AFF_KIT_PRESETS.map(s => `<button type="button" class="aff-kit-style${cfg.preset === s.key ? ' is-on' : ''}" data-kit-preset="${s.key}">${s.label}</button>`).join('')}</div>
        <div class="aff-kit-body">
          <div class="aff-kit-formats">${formats.map(f => `<button type="button" class="aff-kit-fmt${affKitFormat === f.key ? ' is-on' : ''}" data-kit-fmt="${f.key}">${f.label}</button>`).join('')}<span class="aff-kit-spacer"></span><button type="button" class="aff-kit-dl" id="affKitDownload">下载 SVG</button><button type="button" class="btn-primary" id="affKitCopy">复制代码</button></div>
          <textarea id="affKitCode" readonly rows="3" spellcheck="false">${escapeHtml(snippet)}</textarea>
        </div>
      </div>
      <div class="aff-kit-edit">
        <div class="aff-kit-field"><span class="aff-kit-label">配色</span>
          <div class="aff-kit-themes">${AFF_KIT_THEMES.map(t => `<button type="button" class="aff-kit-theme${cfg.theme === t.key ? ' is-on' : ''}" data-kit-theme="${t.key}" title="${t.label}" aria-label="${t.label}" style="--dot:${t.dot};--ring:${t.ring}"></button>`).join('')}
            <label class="aff-kit-accent" title="自定义强调色">强调色<input type="color" id="affKitAccent" value="${escapeHtml(cfg.accent || th.accent || '#c85a3c')}" /><input type="text" class="aff-kit-hex" id="affKitAccentHex" value="${escapeHtml(accentVal)}" maxlength="7" spellcheck="false" placeholder="#RRGGBB" title="可直接粘贴 #RRGGBB" /></label>
          </div>
          <div class="aff-kit-colors">
            <label class="aff-kit-accent" title="自定义底色"><span>底色</span><input type="color" id="affKitBg" value="${escapeHtml(cfg.bg || th.bg)}" /><input type="text" class="aff-kit-hex" id="affKitBgHex" value="${escapeHtml(bgVal)}" maxlength="7" spellcheck="false" placeholder="#RRGGBB" title="可直接粘贴 #RRGGBB" /></label>
            <label class="aff-kit-accent" title="自定义文字色"><span>文字</span><input type="color" id="affKitFg" value="${escapeHtml(cfg.fg || th.fg)}" /><input type="text" class="aff-kit-hex" id="affKitFgHex" value="${escapeHtml(fgVal)}" maxlength="7" spellcheck="false" placeholder="#RRGGBB" title="可直接粘贴 #RRGGBB" /></label>
            <button type="button" class="aff-kit-follow${cfg.bg || cfg.fg ? '' : ' is-on'}" id="affKitFollow">跟随主题</button>
          </div>
        </div>
        <div class="aff-kit-field aff-kit-field-row">
          <label>宽<input type="number" id="affKitW" min="240" max="1200" step="10" placeholder="auto" value="${cfg.w || ''}" /></label>
          <label>高<input type="number" id="affKitH" min="88" max="900" step="10" placeholder="auto" value="${cfg.h || ''}" /></label>
          <label>圆角<input type="number" id="affKitR" min="0" max="60" step="1" placeholder="auto" value="${cfg.r === '' ? '' : cfg.r}" /></label>
        </div>
        <div class="aff-kit-field"><span class="aff-kit-label">对齐 / 字体</span>
          <div class="aff-kit-alings"><button type="button" class="aff-kit-align${cfg.align !== 'center' ? ' is-on' : ''}" data-kit-align="left">左对齐</button><button type="button" class="aff-kit-align${cfg.align === 'center' ? ' is-on' : ''}" data-kit-align="center">居中</button></div>
          <div class="aff-kit-alings" style="margin-top:6px"><button type="button" class="aff-kit-align${cfg.font !== 'sans' ? ' is-on' : ''}" data-kit-font="serif">衬线</button><button type="button" class="aff-kit-align${cfg.font === 'sans' ? ' is-on' : ''}" data-kit-font="sans">黑体</button></div>
        </div>
        <label class="aff-kit-field"><span class="aff-kit-label">小字 · 角标</span><input type="text" id="affKitEyebrow" maxlength="28" placeholder="造梦橱窗" value="${val(cfg.eyebrow)}" /></label>
        <label class="aff-kit-field"><span class="aff-kit-label">主文案</span><input type="text" id="affKitTitle" maxlength="60" placeholder="把独立开发者的好作品，收在一扇橱窗里" value="${val(cfg.title)}" /></label>
        <label class="aff-kit-field"><span class="aff-kit-label">副文案</span><input type="text" id="affKitSub" maxlength="56" placeholder="网站 · 小程序 · App · 智能体" value="${val(cfg.sub)}" /></label>
        <label class="aff-kit-field"><span class="aff-kit-label">署名（可留空）</span><input type="text" id="affKitBy" maxlength="20" placeholder="留空则不显示" value="${val(cfg.by)}" /></label>
        <button type="button" class="aff-kit-reset" id="affKitReset">恢复默认</button>
      </div>
    </div>
    <p class="aff-kit-tip">HTML / Markdown 贴个人网站、GitHub README、论坛签名都行；SVG 给的是可内联源码（图内已带跳转链接）。卡面不改也没关系，默认就是成品。</p>
  </div>`;
}

// 2026-12-21 站长：邀请达人榜挪到右栏顶部常驻（推广卡顺排其下）。右栏容器在 index.html 静态写死，
// 榜单公开、未登录也渲染；这里只负责把 affBoardHtml 的结果塞进右栏，样式见 style.css 的 .aff-rail-board。
function renderAffRailBoard(board) {
  const rail = $('affRailBoard');
  if (rail) rail.innerHTML = affBoardHtml(board);
}

// 全站邀请达人榜（2026-12-10，12-11 补访问列）：只露昵称/头像/访问与邀请人数，不露账号名和金额；没昵称就用 uid 尾号兜底。
// 自己在榜上就高亮，不在榜上补一行真实名次，别让人只看得见别人。
function affBoardHtml(board) {
  const list = (board && board.list) || [];
  const mine = board && board.mine;
  const meUid = (state.user && state.user.id) || '';
  const isMe = r => !!meUid && String(r.uid) === String(meUid);
  const medal = r => r.rank === 1 ? '🥇' : r.rank === 2 ? '🥈' : r.rank === 3 ? '🥉' : String(r.rank);
  const row = r => {
    const name = String(r.displayName || '').trim() || ('用户' + String(r.uid || '').slice(-4));
    const av = r.avatar
      ? `<img class="aff-board-av" src="${escapeHtml(r.avatar)}" alt="" loading="lazy" />`
      : `<span class="aff-board-av">${escapeHtml(Array.from(name)[0] || '友')}</span>`;
    return `<a class="aff-board-row${r.rank <= 3 ? ' is-top' : ''}${isMe(r) ? ' is-me' : ''}" href="/u/${encodeURIComponent(r.uid)}" data-nav>
      <span class="aff-board-rank">${medal(r)}</span>
      ${av}
      <span class="aff-board-name">${escapeHtml(name)}${isMe(r) ? '<i class="aff-board-me">我</i>' : ''}</span>
      <span class="aff-board-num is-visit"><b>${Number(r.visitCount) || 0}</b><small>邀请访问</small></span>
      <span class="aff-board-num"><b>${Number(r.invitedCount) || 0}</b><small>邀请注册</small></span>
      <span class="aff-board-earn">${Number(r.contributorCount) || 0} 人产生收益</span>
    </a>`;
  };
  const bodyHtml = list.length ? list.map(row).join('') : '<div class="aff-empty">榜单还在攒人气，你邀请第一位朋友注册就能上榜。</div>';
  const inTop = list.some(isMe);
  const mineHtml = (mine && !inTop && (Number(mine.invitedCount) > 0 || mine.rank > 0))
    ? '<div class="aff-board-gap">⋯</div>' + row({ ...mine, isMe: true })
    : '';
  const foot = mine && (Number(mine.invitedCount) > 0)
    ? `你带来 <b>${Number(mine.visitCount) || 0}</b> 次访问、邀请了 <b>${Number(mine.invitedCount)}</b> 位朋友注册，当前排第 <b>${mine.rank}</b> 名${board && board.total ? ` · 共 ${board.total} 人上榜` : ''}。`
    : '还没邀请到朋友？把下面的专属链接发出去，对方注册你就上榜。';
  return `<div class="aff-section-head"><div><h3>邀请达人榜</h3><p>全站按成功邀请的注册人数排名，同数比带来的收益人数 · 每行同列访问与注册 · 只露昵称，不露金额</p></div></div>
    <div class="aff-board">${bodyHtml}${mineHtml}</div>
    <p class="aff-note">${foot}</p>`;
}
function renderAffiliatePanel(body, v) {
  if (!affRef()) { body.innerHTML = '<div class="aff-empty">登录信息同步中，稍后再看专属链接…</div>'; return; }
  const yuan = affYuan;
  const rate = Math.round((v.rate || 0.3) * 100);
  const summary = v.memberSummary || {};
  const canWithdraw = (v.availableFen || 0) >= (v.minWithdrawFen || 500);
  const tile = (label, value, money) => `<div class="aff-stat${money ? ' is-money' : ''}"><b>${value}</b><span>${label}</span></div>`;
  const inviteLink = affRef() ? (location.origin || '') + '/r/' + encodeURIComponent(affRef()) : '';   // 2026-12-12：路径式邀请链接
  let content = '';
  if (affTab === 'records') {
    content = `<div class="aff-section-head"><div><h3>返现明细</h3><p>只统计注册后 ${v.windowDays || 365} 天内的有效充值，退款订单自动作废</p></div>${canWithdraw ? `<button type="button" class="btn-primary" id="affWithdrawBtn">申请提现 ${yuan(v.availableFen)}</button>` : ''}</div>
      <div class="aff-table"><div class="aff-tr aff-th"><span>成员 / 消费</span><span>订单</span><span>返现</span><span>状态</span></div><div style="padding:0 16px">${affRecordRows(v.records)}</div></div>
      <p class="aff-note">返现按实付 ${rate}% 计算，冷静期 ${v.cooldownDays || 30} 天；累计满 ¥${((v.minWithdrawFen || 500) / 100).toFixed(0)} 可申请人工审核打款。作废订单不计入累计收益。</p>`;
  } else if (affMemberUid) {
    const m = (v.members || []).find(x => x.uid === affMemberUid);
    if (!m) { affMemberUid = ''; return renderAffiliatePanel(body, v); }
    const records = (v.records || []).filter(r => r.payerUid === m.uid);
    content = `<div class="aff-detail-head"><button type="button" class="aff-back" id="affMemberBack">← 返回成员</button><div class="aff-detail-person">${affAvatar(m)}<div><h3>${escapeHtml(m.displayName || m.username)}</h3><p>@${escapeHtml(m.username)} · ${affDate(m.registeredAt, true)} 注册</p></div></div></div>
      <div class="aff-detail-stats">${tile('累计消费', yuan(m.paidFen), true)}${tile('我的累计返现', yuan(m.rebateFen), true)}${tile('有效订单', m.orderCount + ' 笔')}</div>
      <div class="aff-section-head"><div><h3>这位成员产生的返现</h3><p>联系方式仅展示脱敏信息</p></div><a class="aff-back" href="/u/${encodeURIComponent(m.uid)}" data-nav>看作者主页 ›</a></div>
      <div class="aff-table"><div style="padding:0 16px">${affRecordRows(records)}</div></div>`;
  } else {
    content = `<div class="aff-section-head"><div><h3>邀请成员</h3><p>每行是一位朋友的作品与收益，点这行看消费与返现明细</p></div><label class="aff-search">${ic('search', 15)}<input id="affMemberSearch" type="search" placeholder="搜索昵称、账号或邮箱" autocomplete="off" /></label></div>
      <div id="affMemberList" class="aff-table aff-member-list">${affMemberRows(v.members || [])}</div>
      <p class="aff-note">成员邮箱只显示脱敏信息。累计消费与返现不含已退款作废订单。作品卡来自 TA 公开上架的作品。</p>`;
  }
  body.innerHTML = `<div class="aff-panel">
    <div class="aff-hero"><div class="aff-eyebrow">AFFILIATE PROGRAM</div><h3>把你的流量，变成持续收益</h3><p>邀请朋友注册，你可得 <b>100 盏灯火</b>；好友上架首件作品，再得 <b>1000 盏灯火</b>。邀请还有里程碑大奖：累计<b>满 5 人一次性 +2000 盏</b>，此后<b>每满 5 人（10 / 15 / 20 / 25…）再 +3000 盏，不封顶</b>，每档终身各一次。之后他在站内充值消费，你还能拿 <b>${rate}% 现金返现</b>，灯火与现金分开记账。</p>
      <div class="aff-link-row"><input id="affInviteLink" type="text" readonly value="${escapeHtml(inviteLink)}" aria-label="专属邀请链接" /><button type="button" id="affInviteCopy" class="btn-primary">复制链接</button></div>
      ${affKitHtml()}
    </div>
    <div class="aff-summary">${tile('已邀请成员', summary.invitedCount || 0)}${tile('产生收益人数', summary.contributorCount || 0)}${tile('成员累计消费', yuan(summary.paidFen), true)}${tile('我的累计返现', yuan(summary.rebateFen), true)}</div>
    <div class="aff-tabs"><button type="button" class="aff-tab${affTab === 'members' ? ' is-on' : ''}" data-aff-tab="members">邀请成员</button><button type="button" class="aff-tab${affTab === 'records' ? ' is-on' : ''}" data-aff-tab="records">返现明细</button></div>
    ${content}
  </div>`;
  body.querySelectorAll('[data-aff-tab]').forEach(btn => { btn.onclick = () => { affTab = btn.dataset.affTab; affMemberUid = ''; renderAffiliatePanel(body, v); }; });
  const copy = body.querySelector('#affInviteCopy');
  if (copy) copy.onclick = () => {
    const inp = body.querySelector('#affInviteLink');
    const done = () => { copy.textContent = '已复制'; setTimeout(() => { copy.textContent = '复制链接'; }, 1600); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(inp.value).then(done, () => { inp.select(); document.execCommand('copy'); done(); });
    else { inp.select(); document.execCommand('copy'); done(); }
  };
  // 推广素材（2026-12-10 二次改版）：编辑器只就地更新预览图 + 代码片段，不整页重绘，
  // 否则每敲一个字输入框就失焦，根本没法改文案。
  bindAffKit(body, v);
  const back = body.querySelector('#affMemberBack');
  if (back) back.onclick = () => { affMemberUid = ''; renderAffiliatePanel(body, v); };
  const search = body.querySelector('#affMemberSearch');
  if (search) search.oninput = () => {
    const q = search.value.trim().toLowerCase();
    const list = (v.members || []).filter(m => !q || [m.displayName, m.username, m.emailMasked].some(x => String(x || '').toLowerCase().includes(q)));
    body.querySelector('#affMemberList').innerHTML = affMemberRows(list);
    bindAffMemberRows(body, v);
  };
  bindAffMemberRows(body, v);
  const wd = body.querySelector('#affWithdrawBtn');
  if (wd) wd.onclick = openAffWithdrawForm;
}
// 素材编辑器事件绑定（2026-12-10）：所有改动就地刷新预览 + 代码片段，不整页重绘。
// 输入框用 input 事件 + 180ms 防抖：连续敲字不会每键都请求一次后端出图。
function affKitRefresh(body) {
  const cfg = affKitGetCfg();
  const imgUrl = affKitUrl(cfg);
  const link = (location.origin || '') + '/r/' + encodeURIComponent(affRef());   // 2026-12-12：路径式分享链接
  const img = body.querySelector('#affKitPreview');
  if (img) img.src = imgUrl;
  // 版式按钮的选中态跟着 preset 走（自定义尺寸时谁都点不亮）
  body.querySelectorAll('[data-kit-preset]').forEach(b => b.classList.toggle('is-on', b.dataset.kitPreset === cfg.preset));
  body.querySelectorAll('[data-kit-theme]').forEach(b => b.classList.toggle('is-on', b.dataset.kitTheme === cfg.theme));
  body.querySelectorAll('[data-kit-align]').forEach(b => b.classList.toggle('is-on', (b.dataset.kitAlign === 'center') === (cfg.align === 'center')));
  body.querySelectorAll('[data-kit-font]').forEach(b => b.classList.toggle('is-on', (b.dataset.kitFont === 'sans') === (cfg.font === 'sans')));
  const ta = body.querySelector('#affKitCode');
  if (!ta) return;
  if (affKitFormat === 'svg') { ta.value = '正在载入 SVG 源码…'; affKitLoadSvg(body, imgUrl); }
  else ta.value = affKitSnippet(cfg.preset, affKitFormat, imgUrl, link);
}
function bindAffKit(body, v) {
  const cfg = affKitGetCfg();
  const save = () => { affKitSaveCfg(); affKitRefresh(body); };
  let timer = 0;
  const debounced = () => { clearTimeout(timer); timer = setTimeout(save, 180); };
  // 12-10：色卡和 hex 框共用一份值。原生取色器改完色，文本框也要跟着变。
  const syncHex = (colorSel, hexSel, key) => {
    const sw = body.querySelector(colorSel);
    const hx = body.querySelector(hexSel);
    if (!sw || !hx) return;
    const th = AFF_KIT_THEMES.find(t => t.key === cfg.theme) || AFF_KIT_THEMES[0];
    hx.value = affKitNormalHex(sw.value) || affKitNormalHex(th[key]) || '#000000';
  };

  // 版式：切过去同时把自定义宽高清掉（否则显示的是旧尺寸，版式按钮等于没生效）
  body.querySelectorAll('[data-kit-preset]').forEach(btn => {
    btn.onclick = () => {
      cfg.preset = btn.dataset.kitPreset;
      cfg.w = 0; cfg.h = 0;
      const wi = body.querySelector('#affKitW');
      const hi = body.querySelector('#affKitH');
      if (wi) wi.value = '';
      if (hi) hi.value = '';
      save();
    };
  });
  body.querySelectorAll('[data-kit-theme]').forEach(btn => {
    btn.onclick = () => {
      cfg.theme = btn.dataset.kitTheme;
      cfg.accent = '';
      cfg.bg = ''; cfg.fg = '';   // 换主题＝换整套配色，自定义底色/字色要一起清掉，不然换了没反应
      const th = AFF_KIT_THEMES.find(t => t.key === cfg.theme) || {};
      const acc = body.querySelector('#affKitAccent');
      if (acc && th.accent) acc.value = th.accent;   // 不跟着换，色卡会停在上一个主题的颜色上
      const bgIn = body.querySelector('#affKitBg');
      const fgIn = body.querySelector('#affKitFg');
      if (bgIn && th.bg) bgIn.value = th.bg;
      if (fgIn && th.fg) fgIn.value = th.fg;
      syncHex('#affKitAccent', '#affKitAccentHex', 'accent');
      syncHex('#affKitBg', '#affKitBgHex', 'bg');
      syncHex('#affKitFg', '#affKitFgHex', 'fg');
      const fl = body.querySelector('#affKitFollow');
      if (fl) fl.classList.add('is-on');
      save();
    };
  });
  body.querySelectorAll('[data-kit-align]').forEach(btn => {
    btn.onclick = () => { cfg.align = btn.dataset.kitAlign === 'center' ? 'center' : 'left'; save(); };
  });
  body.querySelectorAll('[data-kit-font]').forEach(btn => {
    btn.onclick = () => { cfg.font = btn.dataset.kitFont === 'sans' ? 'sans' : 'serif'; save(); };
  });
  const bindText = (sel, key) => {
    const el = body.querySelector(sel);
    if (!el) return;
    el.oninput = () => { cfg[key] = el.value; debounced(); };
    el.onchange = () => { cfg[key] = el.value; save(); };
  };
  bindText('#affKitTitle', 'title');
  bindText('#affKitEyebrow', 'eyebrow');
  bindText('#affKitSub', 'sub');
  bindText('#affKitBy', 'by');
  const bindNum = (sel, key, lo, hi) => {
    const el = body.querySelector(sel);
    if (!el) return;
    el.oninput = () => {
      const raw = String(el.value).trim();
      if (!raw) { cfg[key] = key === 'r' ? '' : 0; debounced(); return; }
      const n = Math.round(Number(raw));
      if (!Number.isFinite(n)) return;
      cfg[key] = Math.max(lo, Math.min(hi, n));
      debounced();
    };
    el.onchange = () => { el.value = cfg[key] === 0 || cfg[key] === '' ? '' : cfg[key]; save(); };
  };
  bindNum('#affKitW', 'w', 240, 1200);
  bindNum('#affKitH', 'h', 88, 900);
  bindNum('#affKitR', 'r', 0, 60);
  const acc = body.querySelector('#affKitAccent');
  if (acc) {
    acc.oninput = () => { cfg.accent = acc.value; syncHex('#affKitAccent', '#affKitAccentHex', 'accent'); debounced(); };
    acc.onchange = () => { cfg.accent = acc.value; syncHex('#affKitAccent', '#affKitAccentHex', 'accent'); save(); };
  }
  // 底色/字色：取了色就算自定义（脱离主题），点「跟随主题」再清回主题色
  const bindColor = (sel, key) => {
    const el = body.querySelector(sel);
    if (!el) return;
    const hexSel = sel + 'Hex';
    const on = () => {
      cfg[key] = el.value;
      syncHex(sel, hexSel, key);
      const fl = body.querySelector('#affKitFollow');
      if (fl) fl.classList.remove('is-on');
      debounced();
    };
    el.oninput = on;
    el.onchange = () => { on(); clearTimeout(timer); save(); };
  };
  bindColor('#affKitBg', 'bg');
  bindColor('#affKitFg', 'fg');
  // hex 文本框：凑够合法 3/6 位就即时刷预览，失焦时规范化；清空＝回到主题色。
  const bindHex = (sel, colorSel, key, isThemeColor) => {
    const el = body.querySelector(sel);
    if (!el) return;
    const sw = body.querySelector(colorSel);
    const apply = (v) => {
      cfg[key] = v;
      if (v) {
        if (sw) sw.value = v;
        el.value = v;
      } else {
        // 清空 hex＝回到主题色：色卡不能留成黑色，文本框回填主题色
        const th = AFF_KIT_THEMES.find(t => t.key === cfg.theme) || AFF_KIT_THEMES[0];
        const tv = affKitNormalHex(th[key]) || '#000000';
        if (sw) sw.value = tv;
        el.value = tv;
      }
      if (isThemeColor) {
        const fl = body.querySelector('#affKitFollow');
        if (fl) fl.classList.toggle('is-on', !v);
      }
      clearTimeout(timer); save();
    };
    el.oninput = () => {
      const v = affKitNormalHex(el.value);
      if (!v) return;   // 还没输完就别打断，也别把半截值写进 URL
      cfg[key] = v;
      if (sw) sw.value = v;
      if (isThemeColor) {
        const fl = body.querySelector('#affKitFollow');
        if (fl) fl.classList.remove('is-on');
      }
      debounced();
    };
    el.onchange = () => {
      const raw = String(el.value).trim();
      const v = affKitNormalHex(raw);
      if (v) apply(v);
      else if (!raw) apply('');
      else syncHex(colorSel, sel, key);   // 非法输入打回当前色，不写进配置
    };
  };
  bindHex('#affKitAccentHex', '#affKitAccent', 'accent', false);
  bindHex('#affKitBgHex', '#affKitBg', 'bg', true);
  bindHex('#affKitFgHex', '#affKitFg', 'fg', true);
  const follow = body.querySelector('#affKitFollow');
  if (follow) follow.onclick = () => {
    cfg.bg = ''; cfg.fg = '';
    const th = AFF_KIT_THEMES.find(t => t.key === cfg.theme) || AFF_KIT_THEMES[0];
    const bgIn = body.querySelector('#affKitBg');
    const fgIn = body.querySelector('#affKitFg');
    if (bgIn) bgIn.value = th.bg;
    if (fgIn) fgIn.value = th.fg;
    syncHex('#affKitBg', '#affKitBgHex', 'bg');
    syncHex('#affKitFg', '#affKitFgHex', 'fg');
    follow.classList.add('is-on');
    save();
  };
  const reset = body.querySelector('#affKitReset');
  if (reset) reset.onclick = () => {
    affKitCfg = affKitDefaultCfg();
    affKitSaveCfg();
    renderAffiliatePanel(body, v);   // 重置要连输入框一起清空，这里必须整块重绘
  };
  body.querySelectorAll('[data-kit-fmt]').forEach(btn => {
    btn.onclick = () => {
      affKitFormat = btn.dataset.kitFmt;
      body.querySelectorAll('[data-kit-fmt]').forEach(b => b.classList.toggle('is-on', b.dataset.kitFmt === affKitFormat));
      affKitRefresh(body);
    };
  });
  const kitCopy = body.querySelector('#affKitCopy');
  if (kitCopy) kitCopy.onclick = () => {
    const ta = body.querySelector('#affKitCode');
    const done = () => { kitCopy.textContent = '已复制'; setTimeout(() => { kitCopy.textContent = '复制代码'; }, 1600); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(ta.value).then(done, () => { ta.select(); document.execCommand('copy'); done(); });
    else { ta.select(); document.execCommand('copy'); done(); }
  };
  // 下载 SVG：直接拉当前参数那张图存本地，省得用户自己拼 URL。
  const dl = body.querySelector('#affKitDownload');
  if (dl) dl.onclick = () => {
    const url = affKitUrl(affKitGetCfg());
    if (!url) { showToast('登录信息同步中，请稍后再试', undefined, 'err'); return; }
    const a = document.createElement('a');
    a.href = url;
    a.download = 'zm94-card.svg';
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    showToast('已开始下载 SVG');
  };
  // 首屏：SVG 格式要异步取源码（HTML/MD 已在 affKitHtml 里同步生成）
  if (affKitFormat === 'svg') affKitLoadSvg(body, affKitUrl(cfg));
}

function bindAffMemberRows(body, v) {
  // 2026-12-11：卡片改列表，整行就是明细入口；行内不再有嵌套链接/按钮，不用做点击排除。
  body.querySelectorAll('.aff-member-row[data-member]').forEach(row => {
    row.onclick = () => {
      affMemberUid = row.dataset.member;
      renderAffiliatePanel(body, v);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    };
  });
}
function openAffWithdrawForm() {
  const body = $('affiliateBody');
  if (!body || !affData) return;
  body.innerHTML = `<div class="aff-panel">
    <div class="aff-detail-head"><button type="button" class="aff-back" id="affWdBack">← 返回返现明细</button><div><h3 style="margin:0;font-size:18px">申请提现</h3><p class="aff-note" style="margin-top:4px">可提现余额 ${affYuan(affData.availableFen)}</p></div></div>
    <div class="aff-hero"><h3>提现到支付宝</h3><p>请填写本人实名的支付宝账号，站长核对无误后手动转账。填错到账会失败。提交后可在「返现明细」查看审核状态。</p></div>
    <label for="affAcct" style="display:block;font-size:13px;font-weight:600;margin:18px 0 7px">支付宝账号（手机号 / 邮箱）</label>
    <input id="affAcct" type="text" maxlength="120" placeholder="输入你的支付宝账号" style="width:100%;box-sizing:border-box;padding:11px 12px;border:1px solid var(--border);border-radius:10px;background:var(--card);color:var(--text);font-size:14px" />
    <label for="affName" style="display:block;font-size:13px;font-weight:600;margin:16px 0 7px">真实姓名（须与支付宝实名一致）</label>
    <input id="affName" type="text" maxlength="40" placeholder="输入真实姓名" style="width:100%;box-sizing:border-box;padding:11px 12px;border:1px solid var(--border);border-radius:10px;background:var(--card);color:var(--text);font-size:14px" />
    <div class="aff-withdraw-actions"><button type="button" id="affWdCancel" class="btn-primary" style="background:var(--tk96);color:var(--text)">再想想</button><button type="button" id="affWdSubmit" class="btn-primary">提交申请</button></div>
  </div>`;
  const back = () => { affTab = 'records'; loadAffiliatePanel(); };
  body.querySelector('#affWdBack').onclick = back;
  body.querySelector('#affWdCancel').onclick = back;
  body.querySelector('#affWdSubmit').onclick = async () => {
    const alipayAccount = body.querySelector('#affAcct').value.trim();
    const realName = body.querySelector('#affName').value.trim();
    if (!alipayAccount || !realName) { showToast('请填支付宝账号和真实姓名'); return; }
    const btn = body.querySelector('#affWdSubmit');
    btn.disabled = true; btn.textContent = '提交中…';
    try {
      const r = await fetch('/api/me/affiliate/withdraw', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ alipayAccount, realName }),
      });
      const d = await r.json();
      if (!r.ok || !d.ok) { showToast(d.error || '提交失败'); btn.disabled = false; btn.textContent = '提交申请'; return; }
      showToast('提现申请已提交，等待审核');
      affTab = 'records';
      loadAffiliatePanel();
    } catch (e) {
      showToast('提交失败，请重试'); btn.disabled = false; btn.textContent = '提交申请';
    }
  };
}

// ---------- 我的余额 /wallet（2026-12-23） ----------
// 读者在作品详情页「加鸡腿」的打赏进入作者余额：打赏的 95% 计入可提现余额，另外 5% 为通道手续费
// 支付通道手续费、平台扣费与服务器维护（口径在 alipay-pay.js：EGG_AUTHOR_RATE / EGG_MIN_WITHDRAW_FEN）。
// 提现走「申请 → 站长人工核对实名并支付宝转账 → 后台标记已打款」，与推广联盟返现同一套范式。
let walletData = null;
function wgIntYuan(fen) {
  const v = (Number(fen) || 0) / 100;
  return '¥' + (Math.abs(v - Math.round(v)) < 0.005 ? String(Math.round(v)) : v.toFixed(2));
}
function wgDate(ts, withTime) {
  const n = Number(ts) || 0;
  if (!n) return '—';
  const d = new Date(n);
  const day = d.toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' });
  return withTime ? day + ' ' + d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false }) : day;
}
function walletIntroHtml() {
  return `
  <div class="aff-intro">
    <div class="aff-intro-hero">
      <span class="aff-intro-kicker">我的余额 · 充值 + 邀请返佣 + 鸡腿收益</span>
      <h3 class="aff-intro-title">充值、返佣、鸡腿收益，一个余额搞定</h3>
      <p class="aff-intro-sub">充值、邀请好友消费的返佣、读者请的鸡腿（到手 95%）都计入「我的余额」。点亮作品、购买灯火包可直接用余额付款，余额满 ¥5 也可申请提现到支付宝（充值本身不参与邀请返现）。</p>
      <div class="aff-intro-actions">
        <button type="button" class="btn-primary" id="wgLoginBtn">登录后查看我的余额</button>
      </div>
      <p class="aff-intro-note">余额、收益明细、提现进度都在同一页，登录即可查看。</p>
    </div>
    <ol class="aff-intro-steps">
      <li><b>1</b><strong>读者给作品加鸡腿</strong><span>在任意作品详情页右栏选 ¥1 / ¥5 / ¥10 / ¥20，支付宝付款后立即到账。</span></li>
      <li><b>2</b><strong>95% 计入可提现余额</strong><span>打赏 ¥10，你有 ¥9.50 可提现；另 ¥0.50 为通道手续费与平台维护。</span></li>
      <li><b>3</b><strong>满 ¥5 申请提现</strong><span>填本人实名的支付宝账号，站长核对后手动转账，到账状态在「提现记录」里能看到。</span></li>
    </ol>
    <div class="aff-intro-calc">
      <span class="aff-intro-calc-label">算一下 · 作者到手</span>
      <div class="aff-intro-calc-row"><span>读者打赏 ¥1</span><i aria-hidden="true">→</i><b>你 +¥0.95</b></div>
      <div class="aff-intro-calc-row"><span>读者打赏 ¥5</span><i aria-hidden="true">→</i><b>你 +¥4.75</b></div>
      <div class="aff-intro-calc-row"><span>读者打赏 ¥10</span><i aria-hidden="true">→</i><b>你 +¥9.50</b></div>
    </div>
    <ul class="aff-intro-rules">
      <li><b>谁在请客</b>：任何在作品页点「给作者加个鸡腿」的读者都可以，本站用户或游客都行，付款成功即刻到账，除平台原因外不退款。</li>
      <li><b>为什么是 95%</b>：每笔打赏都有支付通道手续费，平台留 5% 作为通道手续费与平台维护，剩下 95% 全部计入作者余额。</li>
      <li><b>可以关掉</b>：不想被打赏的话，登录后在余额页把「接收读者加鸡腿打赏」关掉，作品页就不再显示鸡腿按钮；已经收到的余额和提现不受影响。</li>
      <li><b>提现门槛</b>：可提现余额（充值余额 + 邀请返佣 + 鸡腿收益）满 ¥5 可申请；同一时间只能有一笔审核中的申请，被驳回的金额会自动回到可提现余额。</li>
      <li><b>多久到账</b>：站长人工核对实名后转账，一般 1–3 个工作日；请务必填写与支付宝实名一致的姓名，填错会打款失败。</li>
    </ul>
  </div>`;
}
function renderWalletPage() {
  const body = $('walletBody');
  if (!body) return;
  if (!state.user) {
    walletData = null;
    body.innerHTML = walletIntroHtml();
    const b = body.querySelector('#wgLoginBtn');
    if (b) b.onclick = () => openAuth('login');
    return;
  }
  loadWalletPanel();
}
async function loadWalletPanel() {
  const body = $('walletBody');
  if (!body) return;
  body.innerHTML = '<div class="aff-empty">正在加载我的余额…</div>';
  let d;
  try {
    d = await fetch('/api/me/wallet', { cache: 'no-store' }).then(r => r.json()).catch(() => null);
  } catch (e) { body.innerHTML = '<div class="aff-empty">加载失败，请刷新重试</div>'; return; }
  if (!d || !d.ok) { body.innerHTML = '<div class="aff-empty">' + escapeHtml((d && d.error) || '加载失败，请刷新重试') + '</div>'; return; }
  walletData = d;
  renderWalletPanel(body, d);
}
function renderWalletPanel(body, v) {
  const s = v.summary || {};
  const bal = v.balance || {};
  const yuan = affYuan;
  const ratePct = Number(s.ratePct) || 95;
  const minFen = Number(s.minWithdrawFen) || 500;
  const totalBal = Number(bal.balanceFen) || 0;
  const rechargeBal = Number(bal.rechargeFen) || 0;
  const rebateBal = Number(bal.rebateFen) || 0;
  const rebatePending = Number(bal.rebatePendingFen) || 0;
  const tipBal = Number(bal.tipFen) || 0;
  const available = Number(bal.withdrawableFen != null ? bal.withdrawableFen : bal.balanceFen) || 0;   // 可提现 = 充值 + 返佣 + 鸡腿
  const pending = Number(s.pendingFen) || 0;
  const hasPending = (v.withdrawals || []).some(x => x.status === 'pending');
  const canWithdraw = available >= minFen && !hasPending;
  const acceptTips = s.acceptTips !== false;
  const tile = (label, value, money, sub) => `<div class="aff-stat${money ? ' is-money' : ''}"><b>${value}</b><span>${label}</span>${sub ? `<em class="wg-stat-sub">${sub}</em>` : ''}</div>`;
  let actionHtml = '';
  if (hasPending) {
    actionHtml = `<button type="button" class="btn-primary" disabled>提现审核中 ${yuan(pending)}</button>`;
  } else if (canWithdraw) {
    actionHtml = `<button type="button" class="btn-primary" id="wgWithdrawBtn">申请提现 ${yuan(available)}</button>`;
  } else {
    actionHtml = `<span class="wg-wd-hint">可提现余额满 ${wgIntYuan(minFen)} 可提现，还差 ${wgIntYuan(Math.max(0, minFen - available))}</span>`;
  }
  const bucketLabel = { recharge: '充值余额', rebate: '邀请返佣', tip: '鸡腿收益' };
  const ledgerRows = (v.ledger || []).length
    ? (v.ledger || []).map(e => {
      const isIn = e.kind === 'recharge_in' || e.kind === 'withdraw_back';
      const isWd = e.kind === 'withdraw' || e.kind === 'withdraw_back';
      const title = e.kind === 'recharge_in' ? '充值到账' : (e.note || (isWd ? '余额提现' : '余额消费'));
      const sub = escapeHtml(bucketLabel[e.bucket] || '充值余额') + (e.kind === 'recharge_in' ? '' : (isWd ? (e.kind === 'withdraw_back' ? ' 退回' : ' 提现') : ' 支付'));
      const sideSub = e.kind === 'recharge_in' ? '充入余额' : (e.kind === 'withdraw_back' ? '提现退回' : (e.kind === 'withdraw' ? '提现扣减' : '余额扣款'));
      return `
      <div class="wg-row">
        <span class="wg-row-main">
          <span class="wg-row-title">${escapeHtml(title)}</span>
          <small>${wgDate(e.at, true)} · ${sub}</small>
        </span>
        <span class="wg-row-side"><b>${isIn ? '+' : '-'}${yuan(e.fen)}</b><small>${sideSub}</small></span>
      </div>`;
    }).join('')
    : '<div class="aff-empty">还没有余额流水。充值、点亮作品、买灯火用余额抵扣后，这里会逐笔显示。</div>';
  const tipRows = (v.tips || []).length
    ? (v.tips || []).map(t => `
      <div class="wg-row">
        <span class="wg-row-main">
          <a class="wg-row-title" href="/w/${encodeURIComponent(t.workId)}" data-nav>${escapeHtml(t.workTitle || '作品')}</a>
          <small>${escapeHtml(t.from || '一位读者')} 请的鸡腿 · ${wgDate(t.at, true)}</small>
        </span>
        <span class="wg-row-side"><b>+${yuan(t.netFen)}</b><small>打赏 ${yuan(t.grossFen)} · 平台 ${yuan(t.feeFen)}</small></span>
      </div>`).join('')
    : '<div class="aff-empty">还没有收到鸡腿。读者在作品详情页给你加鸡腿后，这里会逐笔显示。</div>';
  const wdStatus = { pending: '审核中', paid: '已打款', rejected: '已驳回' };
  const wdParts = p => (p && (p.rechargeFen || p.rebateFen || p.tipFen))
    ? `充值 ${yuan(p.rechargeFen)} · 返佣 ${yuan(p.rebateFen)} · 鸡腿 ${yuan(p.tipFen)}` : '';
  const wdRows = (v.withdrawals || []).length
    ? (v.withdrawals || []).map(x => `
      <div class="wg-row">
        <span class="wg-row-main">
          <span class="wg-row-title">提现 ${yuan(x.amountFen)} <em class="wg-st wg-st-${escapeHtml(x.status)}">${wdStatus[x.status] || x.status}</em></span>
          <small>${wgDate(x.createdAt, true)} 申请${wdParts(x.parts) ? ' · ' + wdParts(x.parts) : ''}${x.paidAt ? ' · ' + wgDate(x.paidAt, true) + ' 已打款' : ''}${x.note ? ' · ' + escapeHtml(x.note) : ''}</small>
        </span>
        <span class="wg-row-side"><small>${escapeHtml(x.alipayAccount || '')}</small></span>
      </div>`).join('')
    : '<div class="aff-empty">还没有提现记录。可提现余额满 ¥5 就可以申请。</div>';
  body.innerHTML = `<div class="aff-panel wg-panel">
    <div class="aff-hero">
      <div class="aff-eyebrow">MY BALANCE</div>
      <h3>我的余额：充值、返佣、鸡腿都在这一本账</h3>
      <p>充值、邀请返佣与读者请的鸡腿（到手 ${ratePct}%）都计入「我的余额」，<b>都能消费也能提现</b>。点亮作品、购买灯火包可直接用余额付款，付款时先扣充值余额、再扣邀请返佣、最后扣鸡腿收益；余额满 ${wgIntYuan(minFen)} 可申请提现到支付宝。充值本身不参与邀请返现。</p>
    </div>
    <div class="aff-summary wg-summary">
      ${tile('可用余额', yuan(totalBal), true, '充值 ' + yuan(rechargeBal) + ' + 返佣 ' + yuan(rebateBal) + ' + 鸡腿 ' + yuan(tipBal))}
      ${tile('充值余额', yuan(rechargeBal), true, '可消费可提现 · 充值不返佣')}
      ${tile('邀请返佣', yuan(rebateBal), false, '可消费可提现' + (rebatePending > 0 ? ' · 冷静期 ' + yuan(rebatePending) : ''))}
      ${tile('鸡腿收益', yuan(tipBal), false, '累计到手 ' + yuan(s.totalNetFen) + ' · 共 ' + (s.tipCount || 0) + ' 笔')}
    </div>
    <div class="wg-hero-acts">
      <button type="button" class="btn-primary" id="wgRechargeBtn">充值到余额</button>
      <a class="wg-hlink" href="/lamp-shop" data-nav>去灯火小铺用余额买灯火 ›</a>
      <a class="wg-hlink" href="/affiliate" data-nav>邀请返佣与提现 ›</a>
    </div>
    <div class="wg-breakdown">
      <div class="wg-bd-main"><span>余额付款顺序</span><b>充值 → 返佣 → 鸡腿</b></div>
      <div class="wg-bd-parts"><span>充值不参与邀请返现（用余额买灯火才按消费计返现）；返佣满 30 天冷静期后到账、可消费可提现；鸡腿到手 ${ratePct}%，其余 ${100 - ratePct}% 为通道手续费与平台维护</span></div>
    </div>
    <div class="wg-switch-row">
      <div class="wg-sw-main"><b>接收读者「加鸡腿」打赏</b><small>关掉后，作品页不再显示鸡腿按钮；已经收到的余额和提现不受影响，随时可以再打开。</small></div>
      <button type="button" class="wg-switch${acceptTips ? ' is-on' : ''}" id="wgTipsToggle" role="switch" aria-checked="${acceptTips ? 'true' : 'false'}" aria-label="接收读者鸡腿打赏"><i></i></button>
    </div>
    <div class="aff-section-head wg-head-action">
      <div><h3>收益与提现</h3><p>余额流水、鸡腿明细与提现进度都在这；提现会一次提走充值余额、返佣与鸡腿收益</p></div>
      ${actionHtml}
    </div>
    <div class="aff-tabs wg-tabs">
      <button type="button" class="aff-tab is-on" data-wg-tab="ledger">余额流水</button>
      <button type="button" class="aff-tab" data-wg-tab="tips">鸡腿明细</button>
      <button type="button" class="aff-tab" data-wg-tab="withdrawals">提现记录</button>
    </div>
    <div class="wg-table" id="wgLedger">${ledgerRows}</div>
    <div class="wg-table" id="wgTips" hidden>${tipRows}</div>
    <div class="wg-table" id="wgWithdrawals" hidden>${wdRows}</div>
    <p class="aff-note">余额可用于点亮作品与购买灯火包，也可满 ${wgIntYuan(minFen)} 申请提现到支付宝：提现一次提走充值余额、邀请返佣与鸡腿收益（驳回会原路退回余额）。充值不参与邀请返现，用余额买灯火才按消费计返现；返佣满 30 天冷静期后计入可提现余额，也可在推广联盟页单独申请提现；同一时间只能有一笔审核中的提现。${hasPending ? '你有一笔提现正在审核中，审核完成后才能再次申请。' : ''}</p>
  </div>`;
  // tab 切换只切显隐，避免重绘把滚动位置带跑
  body.querySelectorAll('[data-wg-tab]').forEach(btn => {
    btn.onclick = () => {
      const tab = btn.dataset.wgTab;
      body.querySelectorAll('[data-wg-tab]').forEach(b => b.classList.toggle('is-on', b === btn));
      const map = { ledger: '#wgLedger', tips: '#wgTips', withdrawals: '#wgWithdrawals' };
      Object.keys(map).forEach(k => {
        const el = body.querySelector(map[k]);
        if (el) el.hidden = k !== tab;
      });
    };
  });
  const wd = body.querySelector('#wgWithdrawBtn');
  if (wd) wd.onclick = openWalletWithdrawForm;
  const rc = body.querySelector('#wgRechargeBtn');
  if (rc) rc.onclick = openWalletRechargeForm;
  // 作者开关：关掉 / 重新打开「接收读者鸡腿打赏」
  const sw = body.querySelector('#wgTipsToggle');
  if (sw) sw.onclick = async () => {
    sw.disabled = true;
    try {
      const r = await fetch('/api/me/wallet/tips', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accept: !acceptTips }),
      });
      const d = await r.json().catch(() => null);
      if (!r.ok || !d || !d.ok) { showToast((d && d.error) || '操作失败，请重试'); sw.disabled = false; return; }
      showToast(!acceptTips ? '已关闭：作品页不再显示鸡腿按钮' : '已重新接收打赏');
      walletData = d;
      renderWalletPanel(body, d);
    } catch (e) { showToast('操作失败，请重试'); sw.disabled = false; }
  };
}

// 充值到「我的余额」：支付宝网页支付（复用 alipay-pay 的 recharge 单与 /api/support/confirm 查单）
function openWalletRechargeForm() {
  const body = $('walletBody');
  if (!body || !walletData) return;
  const presets = (walletData.balance && walletData.balance.rechargePresetsFen) || [100, 600, 3000, 10000];
  const yuan = affYuan;
  body.innerHTML = `<div class="aff-panel wg-panel">
    <div class="aff-detail-head"><button type="button" class="aff-back" id="wgRcBack">← 返回我的余额</button><div><h3 style="margin:0;font-size:18px">充值到我的余额</h3><p class="aff-note" style="margin-top:4px">支付宝付款，到账后可消费也可提现（充值不返佣）</p></div></div>
    <div class="aff-hero"><h3>充值进「我的余额」</h3><p>支付宝付款后立即到账，余额可直接用来点亮作品或购买灯火包，也可满 ¥5 申请提现到支付宝。充值本身不参与邀请返现——邀请人不会因为好友充值拿返佣，只有用余额买灯火消费时才按消费计返现。</p></div>
    <div class="wg-rc-grid">${presets.map(fen => `<button type="button" class="wg-rc-opt" data-rc-fen="${fen}"><b>${wgIntYuan(fen)}</b><span>充入余额</span></button>`).join('')}</div>
    <div class="wg-rc-pay" id="wgRcPay" hidden>
      <div class="wg-rc-pay-head"><b id="wgRcAmt"></b><button type="button" class="btn-primary" id="wgRcOpen">打开支付宝收银台 ↗</button></div>
      <div class="wg-rc-qr"><img id="wgRcQr" alt="支付宝充值二维码" width="200" height="200" /></div>
      <p class="wg-rc-status" id="wgRcStatus" role="status">请用支付宝扫码或点上面的按钮付款</p>
    </div>
    <p class="aff-note">付款后自动到账，本页会自动提示；若关掉页面，稍后回到「我的余额」刷新也能看到余额。</p>
  </div>`;
  body.querySelector('#wgRcBack').onclick = () => loadWalletPanel();
  const payBox = body.querySelector('#wgRcPay');
  const amtEl = body.querySelector('#wgRcAmt');
  const qrEl = body.querySelector('#wgRcQr');
  const statusEl = body.querySelector('#wgRcStatus');
  const openBtn = body.querySelector('#wgRcOpen');
  const opts = Array.prototype.slice.call(body.querySelectorAll('.wg-rc-opt'));
  let pollTimer = 0;
  const stopPoll = () => { if (pollTimer) { clearInterval(pollTimer); pollTimer = 0; } };
  opts.forEach(opt => {
    opt.onclick = async () => {
      const fen = Number(opt.dataset.rcFen) || 0;
      if (!fen) return;
      stopPoll();
      opts.forEach(b => { b.disabled = true; });
      payBox.hidden = false;
      statusEl.textContent = '正在创建充值订单…';
      let d;
      try {
        const r = await fetch('/api/me/wallet/recharge', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ amountFen: fen }),
        });
        d = await r.json().catch(() => ({}));
        if (!r.ok || !d || !d.ok) {
          showToast((d && d.error) || '下单失败，请重试');
          statusEl.textContent = (d && d.error) || '下单失败，请重试';
          payBox.hidden = true;
          opts.forEach(b => { b.disabled = false; });
          return;
        }
      } catch (e) {
        showToast('网络异常，请稍后重试');
        payBox.hidden = true;
        opts.forEach(b => { b.disabled = false; });
        return;
      }
      amtEl.textContent = `充值 ${yuan(fen)}`;
      qrEl.src = d.qr || '';
      statusEl.textContent = '等待支付…（付款后自动到账）';
      openBtn.onclick = () => {
        if (!d.paymentHtml) { window.open('/alipay/recharge/' + encodeURIComponent(d.outTradeNo), '_blank', 'noopener'); return; }
        const win = window.open('', '_blank');
        if (!win) { showToast('浏览器拦截了新标签，请允许弹窗或直接扫码', undefined, 'warn'); return; }
        try { win.document.open(); win.document.write(d.paymentHtml); win.document.close(); }
        catch (err) { win.location.href = '/alipay/recharge/' + encodeURIComponent(d.outTradeNo); }
      };
      let tries = 0;
      pollTimer = setInterval(async () => {
        const wb = $('walletBody');
        if (!wb || !wb.contains(payBox)) { stopPoll(); return; }
        tries++;
        if (tries > 192) { stopPoll(); statusEl.textContent = '长时间未检测到付款，请重新选择档位或稍后刷新查看。'; return; }
        try {
          const cr = await fetch('/api/support/confirm', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ outTradeNo: d.outTradeNo }),
          });
          const c = await cr.json().catch(() => ({}));
          if (c && c.status === 'delivered') {
            stopPoll();
            showToast(`充值到账：+${yuan(fen)}`);
            loadWalletPanel();
          } else if (c && c.tradeState === 'CLOSED') {
            stopPoll();
            statusEl.textContent = '订单已关闭，请重新选择档位。';
            opts.forEach(b => { b.disabled = false; });
          }
        } catch (e) { /* 下一次再试 */ }
      }, 2500);
    };
  });
}
function openWalletWithdrawForm() {
  const body = $('walletBody');
  if (!body || !walletData) return;
  const s = walletData.summary || {};
  const bal = walletData.balance || {};
  const amountFen = Number(s.availableFen) || 0;
  const pRecharge = Number(bal.rechargeFen) || 0;
  const pRebate = Number(bal.rebateFen) || 0;
  const pTip = Number(bal.tipFen) || 0;
  body.innerHTML = `<div class="aff-panel wg-panel">
    <div class="aff-detail-head"><button type="button" class="aff-back" id="wgWdBack">← 返回我的余额</button><div><h3 style="margin:0;font-size:18px">申请提现</h3><p class="aff-note" style="margin-top:4px">本次可提现 ${affYuan(amountFen)}（充值 ${affYuan(pRecharge)} + 返佣 ${affYuan(pRebate)} + 鸡腿 ${affYuan(pTip)}）</p></div></div>
    <div class="aff-hero"><h3>提现到支付宝</h3><p>请填写本人实名的支付宝账号，站长核对无误后手动转账。填错到账会失败。提交后可在「提现记录」查看审核状态；审核期间不能再申请第二笔。</p></div>
    <label class="wg-label" for="wgAcct">支付宝账号（手机号 / 邮箱）</label>
    <input id="wgAcct" class="wg-input" type="text" maxlength="120" placeholder="输入你的支付宝账号" autocomplete="off" />
    <label class="wg-label" for="wgName">真实姓名（须与支付宝实名一致）</label>
    <input id="wgName" class="wg-input" type="text" maxlength="40" placeholder="输入真实姓名" autocomplete="off" />
    <p class="aff-note">提交金额为当前可提现余额 ${affYuan(amountFen)}，一次提走充值余额、邀请返佣与鸡腿收益；鸡腿收益已是扣除平台 ${100 - (Number(s.ratePct) || 95)}% 后的金额，提现时不再扣费。</p>
    <div class="aff-withdraw-actions"><button type="button" id="wgWdCancel" class="btn-primary wg-btn-ghost">再想想</button><button type="button" id="wgWdSubmit" class="btn-primary">提交申请</button></div>
  </div>`;
  const back = () => loadWalletPanel();
  body.querySelector('#wgWdBack').onclick = back;
  body.querySelector('#wgWdCancel').onclick = back;
  body.querySelector('#wgWdSubmit').onclick = async () => {
    const alipayAccount = body.querySelector('#wgAcct').value.trim();
    const realName = body.querySelector('#wgName').value.trim();
    if (!alipayAccount || !realName) { showToast('请填写支付宝账号和真实姓名'); return; }
    const btn = body.querySelector('#wgWdSubmit');
    btn.disabled = true; btn.textContent = '提交中…';
    try {
      const r = await fetch('/api/me/wallet/withdraw', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ alipayAccount, realName }),
      });
      const d = await r.json();
      if (!r.ok || !d.ok) { showToast((d && d.error) || '提交失败'); btn.disabled = false; btn.textContent = '提交申请'; return; }
      showToast('提现申请已提交，等待审核');
      loadWalletPanel();
    } catch (e) {
      showToast('提交失败，请重试'); btn.disabled = false; btn.textContent = '提交申请';
    }
  };
}
