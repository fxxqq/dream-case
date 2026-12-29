let ideaDoneId = '';
let ideaDetailId = '';
let ideaDetailData = null;
let ideaDiscussKind = 'scene';
let similarIdea = null;
const IDEA_DISCUSS_KIND_TEXT = { scene: '补充场景', solution: '推荐方案', progress: '进展更新' };
const IDEA_DISCUSS_PLACEHOLDER = {
  scene: '说说你会在什么情况下用它、现在是怎么凑合解决的…',
  solution: '推荐一个现成工具或类似作品，说清楚好用的地方…',
  progress: '做到哪一步了？还差什么？大概什么时候能挂作品…'
};

// 2026-12-02：闲聊正文上限 1000（与 server.js 的 BAR_POST_TEXT_MAX 同值），
// 但信息流只先展示 240 字——一条长帖把整条时间线撑开，读的人就刷不动了。
// 看全文走 /bar/:id 独立页，那里是全文，不截断。
// 2026-12-18 站长放开长文：跟 server.js 的 BAR_POST_TEXT_MAX 一起改 20000。
const BAR_CHAT_TEXT_MAX = 20000;
const BAR_FEED_TEXT_LIMIT = 240;
const BAR_FEED_LEGACY_TITLE_LIMIT = 40;   // 2026-12-08：老帖没有标题，列表用正文前 40 字代替
function barPostTitle(p) {
  const title = String(p && p.title || '').trim();
  if (title) return title;
  const text = String(p && p.text || '').trim();
  return text.length > BAR_FEED_LEGACY_TITLE_LIMIT ? text.slice(0, BAR_FEED_LEGACY_TITLE_LIMIT) + '…' : text;
}

// 相对时间：列表卡片和抽屉时间线共用，不引入第三方库
function wishWhen(iso) {
  const t = new Date(iso || 0).getTime();
  if (!t || Number.isNaN(t)) return '';
  const d = Math.max(0, Date.now() - t);
  if (d < 60e3) return '刚刚';
  if (d < 3600e3) return Math.floor(d / 60e3) + ' 分钟前';
  if (d < 86400e3) return Math.floor(d / 3600e3) + ' 小时前';
  if (d < 30 * 86400e3) return Math.floor(d / 86400e3) + ' 天前';
  const dt = new Date(t);
  return `${dt.getFullYear()}/${String(dt.getMonth() + 1).padStart(2, '0')}/${String(dt.getDate()).padStart(2, '0')}`;
}

function wishStatusHtml(i) {
  if (i.status === 'done' && i.work) {
    return `<a class="wish-status is-done" href="/w/${encodeURIComponent(i.work.id)}"
      onclick="event.stopPropagation()">✓ 已实现「${escapeHtml(i.work.title)}」</a>`;
  }
  if (i.status === 'claimed' && i.claimer) {
    return `<span class="wish-status is-claimed"><span class="ico">${ic('gear')}</span> @${escapeHtml(i.claimer.name)} 正在做</span>`;
  }
  return `<span class="wish-status is-open"><span class="ico">${ic('flag')}</span> 征集中</span>`;
}

// 大卡片版的想法卡（wishCardHtml）已随合流改版退役：列表走 feedRowHtml 的一行式，
// 想法的完整动作（我也想要 / 我来实现 / 讨论区）都在详情抽屉里。

// ---------- 大家在找（首页 hero 一行）----------
// 2026-12-13 晚：整块（renderHeroHot / loadHeroHot / 常量）搬到 04-home.js（主包）。
// 原来在酒馆分包里，首页首访要等 app-bar.js 下载完（实测 4.07s）才发 /api/search/hot，
// 词条 4.29s 才出现——接口本身只要 82ms，慢的全是分包闸。搬到主包后 init 即拉。
// 这里只留一行指针，别再往酒馆分包里写。

// ---------- 造梦酒馆：近7日热门 / 书架 ----------
// 一次请求画两块（见 /api/bar/board）：热门条、书架一排。
// 失败就整块收起——宁可少一块，也别在页面上留一个空框子。
let barBoardLoaded = false;
async function loadBarBoard(force) {
  const hot = $('barHot'), shelf = $('barShelf');
  if (!hot || !shelf) return;
  if (barBoardLoaded && !force) return;
  barBoardLoaded = true;
  try {
    const r = await fetch('/api/bar/board', { cache: 'no-store' });
    if (!r.ok) throw new Error('board');
    const d = await r.json();
    renderBarHot(d);
    renderBarShelf(d);
  } catch {
    barBoardLoaded = false;   // 失败不缓存，下次进酒馆再试
    hot.hidden = true;
    shelf.hidden = true;
  }
}

// 2026-11-13 起热门只出两类：想法、闲聊（作品有自己的综合榜，不再复述）。
// 且按类型分两组摆（想要的归想要的、闲聊的归闲聊），组内按热度排、序号各自从 1 开始。
// 保留 work/done 的渲染分支只是为了老缓存响应不至于画崩，正常不会再进来。
const BH_KIND = { work: '作品', idea: '找工具', done: '已实现', chat: '闲聊' };
// 2026-11-14 主题化后，想法池在界面上统一叫「找工具」（入口不再叫提想法），分组标题跟着改口径
const BH_GROUP = { idea: '找工具 · 还在征集', chat: '闲聊 · 散座' };

  // 一张热门卡；i 是组内序号（从 0 起）。showKind=true 时带类型角标——
  // 只在「只有一个分组」时用得上，有组标题时角标是重复信息。
  // 闲聊卡角标跟散座分流同步（2026-11-14）：带作品的标「安利」、求工具的标「找工具」，其余照旧
  function barHotCardHtml(it, i, showKind) {  const chatBadge = it.kind !== 'chat' ? '' : (it.topic || (it.work ? '安利' : it.seek ? '找工具' : ''));
  const chatBadgeCls = it.kind !== 'chat' ? '' : (it.work ? ' is-rec' : it.seek ? ' is-seek' : '');
  const chatKindLabel = chatBadge || (BH_KIND[it.kind] || '推荐');
  const badge = showKind ? `<span class="bh-kind is-${it.kind}${chatBadgeCls}">${chatKindLabel}</span>` : '';
  // 没有封面图就不摆图标位（2026-11-14 站长：闲聊那个纯装饰的气泡白占一列）——
  // 只留真缩略图，文字直接从序号后面起排，右栏这点宽度全让给标题
  const thumb = it.thumb
    ? `<span class="bh-thumb"><img src="${escapeHtml(it.thumb)}" alt="" loading="lazy" decoding="async" /></span>`
    : '';
  // 闲聊卡带的关联作品胶囊：点胶囊原地开作品详情弹窗（带来源记录，关掉回酒馆），
  // 点卡片其余部分弹帖子弹窗（全文 + 回应）
  const workChip = it.kind === 'chat' && it.work
    ? `<span class="bh-work" data-bwork="${escapeHtml(it.work.id)}" title="看这条闲聊关联的作品">作品 · ${escapeHtml(it.work.title)}</span>` : '';
  const inner = `<span class="bh-body"><span class="bh-title-row">${badge}<span class="bh-name">${escapeHtml(it.title)}</span></span>` +
    `<small class="bh-meta">${escapeHtml(it.meta || '')}</small>${workChip}</span>`;
  // 三种去向：作品/已实现 → 作品详情；想法 → 同页抽屉；闲聊 → 帖子弹窗
  // （闲聊的 id 不是作品 id，绝不能拼成 /w/ 链接，否则点了是 404）
  // is-first：每组第 1 条序号标红（原来靠 :first-child，现在组标题插在前面就不准了）
  const cls = 'bh-card' + (i === 0 ? ' is-first' : '');
  const no = `<span class="bh-no">${i + 1}</span>`;
  if (it.kind === 'idea') return `<button type="button" class="${cls}" data-bidea="${escapeHtml(it.id)}">${no}${thumb}${inner}</button>`;
  if (it.kind === 'chat') return `<button type="button" class="${cls}" data-bchat="${escapeHtml(it.id)}">${no}${thumb}${inner}</button>`;
  return `<a class="${cls}" href="/w/${encodeURIComponent(it.kind === 'done' ? it.workId : it.id)}">${no}${thumb}${inner}</a>`;
}

function renderBarHot(d) {
  const box = $('barHot');
  if (!box) return;
  const hot = Array.isArray(d && d.hot) ? d.hot : [];
  if (!hot.length) { box.hidden = true; return; }
  box.hidden = false;
  // 已知类型按「闲聊 → 想法」排（2026-11-13 站长定：闲聊放上边，散座是进门就能接话的那层），
  // 未知类型（老缓存）兜在最后
  const groups = ['chat', 'idea']
    .map(k => ({ kind: k, list: hot.filter(x => x.kind === k) }))
    .filter(g => g.list.length);
  const rest = hot.filter(x => x.kind !== 'idea' && x.kind !== 'chat');
  if (rest.length) groups.push({ kind: '', list: rest });
  // 只有一类时不摆组标题（那几天只剩闲聊，多一行标题纯占地方），改回卡上角标
  const showHead = groups.length > 1;
  $('bhList').innerHTML = groups.map(g => {
    const head = showHead && g.kind
      ? `<div class="bh-group">${BH_GROUP[g.kind] || ''}<i>${g.list.length}</i></div>` : '';
    return head + g.list.map((it, i) => barHotCardHtml(it, i, !showHead)).join('');
  }).join('');
}

function renderBarShelf(d) {
  const box = $('barShelf'), list = $('bsList');
  if (!box || !list) return;
  const items = Array.isArray(d && d.shelf) ? d.shelf : [];
  if (!items.length) { box.hidden = true; return; }
  box.hidden = false;
  // 卡片形式与「本周热门」统一（2026-11-12 站长定的）：图标 + 标题行（右侧个数）+ 一行描述。
  // 不再是单行横排——右栏三块（推荐位 / 热门 / 书架）从此是一套卡片语言
  list.innerHTML = items.map(s => `<a class="bs-card" href="${escapeHtml(s.href)}">
    <span class="bs-ico">${ic('folder', 18)}</span>
    <span class="bs-body">
      <span class="bs-title-row"><span class="bs-name">${escapeHtml(s.title)}</span>${s.n ? `<i class="bs-n">${s.n} 个</i>` : ''}</span>
      <small class="bs-sub">${escapeHtml(s.sub || '')}</small>
    </span>
  </a>`).join('');
}

// ---------- 造梦酒馆 · 合流时间线（想法 + 闲聊） ----------
// 展示上合成一条论坛式时间线：一行一条、按时间归并。数据仍分表——
// 想法池的「N 人想要」不能被闲聊稀释，这里只是前端归并渲染。
// 想法行点击开详情抽屉；闲聊行点击原地展开回应/碰杯。
const feedState = {
  // 时间线：想法与闲聊由服务端 /api/bar/feed 合并成一条按时间倒序的流，
  // 前端只按顺序铺；翻页拿下一段直接 append 到尾部，不再整表重绘。
  // rows 统一是 { kind:'idea'|'chat', at, id, idea|post }。
  rows: [], next: '', rendered: 0,
  ideaTotal: 0, chatTotal: 0, loading: false,
  // 还没下发的那部分里有多少条想法：想法池冷的时候它们会被几十句闲聊压到最末页，
  // 「加载更早的」按钮上要能看见「还有 N 条想法」，不然等于没有入口
  leftIdeas: 0, leftChats: 0,
  // 话题：点任一标签就进这个话题（只留闲聊），tag 为空表示看全部。
  // 规则与服务端 barTagsOf 对齐：# + 话题名（1~20 字，不含空格/#/常见标点），
  // 空格、标点或写到句尾即收尾（微博/小红书写法，2026-11-13 定的）；一条最多 3 个。
  tag: '', tagTotal: 0,
  // 2026-12-02 三栏版式：左栏「主题」是列表筛选（不是发帖主题，发帖主题仍存 barTopic）。
  // 空 = 全部；固定五档与发帖主题同口径，切换时服务端按 topic 过滤，别在前端只筛已加载的 20 条。
  kind: ''
};
const BAR_TAG_MAX = 3;
const BAR_TAG_STOP = '\\s#，。！？、；：·「」『』（）【】《》,.;:!?"\'()\\[\\]{}<>';
const BAR_TAG_RE_SRC = '#([^' + BAR_TAG_STOP + ']{1,20})(?=[' + BAR_TAG_STOP + ']|$)';
let barTagsCache = [];   // [{tag, n}]，话题栏与输入框联想共用

function barTagsOf(text) {
  const out = [];
  const s = String(text || '');
  if (s.indexOf('#') < 0) return out;
  const re = new RegExp(BAR_TAG_RE_SRC, 'g');
  let m;
  while ((m = re.exec(s)) && out.length < BAR_TAG_MAX) {
    const t = m[1].trim();
    if (t && !out.some(x => x.toLowerCase() === t.toLowerCase())) out.push(t);
  }
  return out;
}
// 整条只剩标签 = 开个话题（只发一个 #xxx 的帖子）
function barIsTopicStart(text) {
  const s = String(text || '');
  if (!barTagsOf(s).length) return false;
  return !/[\p{L}\p{N}]/u.test(s.replace(new RegExp(BAR_TAG_RE_SRC, 'g'), ''));
}
// 角标分流（2026-11-14 主题化）：发帖时选过主题就直接用选的那个（闲聊/安利/找工具/分享/创作者故事，或自建 ≤5 字），
// 不再靠「有没有关联作品 / 正文里有没有 #找工具」去猜。老帖子没有 topic 字段，仍按原口径兜底：
//   关联了作品 → 「安利」；整条只剩 #标签 → 「话题」；带 #找工具/#求工具/#找资源 → 「找工具」；其余「闲聊」。
// 找工具只认显式标签，不做「有没有人做过」这种句式识别——误伤太多（服务端 barPostSeek 同口径）。
const BAR_SEEK_TAGS = ['找工具', '求工具', '找资源'];
const BAR_TOPIC_META = {
  '闲聊': { key: 'chat', label: '闲聊', cls: 'br-kind-chat', title: '随便聊两句' },
  '安利': { key: 'rec', label: '安利', cls: 'br-kind-rec', title: '安利自己觉得好的东西' },
  '找工具': { key: 'seek', label: '找工具', cls: 'br-kind-seek', title: '在找一个能干活的工具，等创作者来接' },
  '分享': { key: 'share', label: '分享', cls: 'br-kind-share', title: '分享踩过的坑或攒下的经验' },
  '创作者故事': { key: 'story', label: '创作者故事', cls: 'br-kind-story', title: '讲讲自己做作品路上的故事' }
};
const BAR_KIND_FALLBACK = {
  rec: BAR_TOPIC_META['安利'],
  seek: BAR_TOPIC_META['找工具'],
  chat: BAR_TOPIC_META['闲聊'],
  topic: { key: 'topic', label: '话题', cls: 'br-kind-topic', title: '只发了话题标签，等于开个话题等人来接' }
};
function barKindOf(p, topicStart) {
  if (p && p.topic) {
    return BAR_TOPIC_META[p.topic] ||
      { key: 'custom', label: p.topic, cls: 'br-kind-custom', title: '作者自己起的主题' };
  }
  if (p && p.work) return BAR_KIND_FALLBACK.rec;
  if (topicStart) return BAR_KIND_FALLBACK.topic;
  if (p && (p.seek || BAR_SEEK_TAGS.some(s => barTagsOf(p.text).some(t => t.toLowerCase() === s)))) {
    return BAR_KIND_FALLBACK.seek;
  }
  return BAR_KIND_FALLBACK.chat;
}
// 2026-12-26：正文内嵌产品卡 [[work:作品ID]] → 跟详情底部 .cp-work-card 同版式（缩略图 + 名字 + 一句话 + 跳转），
// 位置由正文 token 决定；作品数据由服务端随帖下发（inlineWorks），下架/隐藏的作品传不到，token 直接不画。
function barInlineWorkHtml(w) {
  if (!w || !w.id) return '';
  const [wName, wTag] = detailTitleParts(w);
  const wImg = w.thumb || w.image || '';
  const wThumb = wImg
    ? `<img class="cp-work-thumb" src="${escapeHtml(imgUrl(wImg, 400))}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.style.visibility='hidden'" />`
    : `<span class="cp-work-thumb cp-work-thumb-ph" aria-hidden="true">${ic('globe', 18)}</span>`;
  return `<a class="cp-work-card br-work-inline" href="/w/${encodeURIComponent(w.id)}?full=1" target="_blank" rel="noopener" title="打开《${escapeHtml(wName || w.title || '')}》作品页">${wThumb}<span class="cp-work-main"><b class="cp-work-name">${escapeHtml(wName || w.title || '')}</b>${wTag ? `<span class="cp-work-tag">${escapeHtml(wTag)}</span>` : ''}</span><span class="cp-work-go" aria-hidden="true">${ic('arrowout', 15)}</span></a>`;
}
// 正文 → 带话题标签的 HTML：标签是可点的胶囊，点了看这个话题下的所有闲聊。
// 第 4 个起不再解析，原样当文字，免得有人拿标签刷屏。
function barTextHtml(text, limit = 0, workLinks = null, inlineWorks = null) {
  const raw = String(text || '');
  // 2026-12-02：只给信息流传 limit；帖子独立页不传，保持全文。
  // 先截再解析话题，避免截到半个 #xxx 还生成一个点不动的胶囊。
  const cut = limit > 0 && raw.length > limit;
  const s = cut ? raw.slice(0, limit) : raw;
  const re = new RegExp(BAR_TAG_RE_SRC, 'g');
  let html = '', n = 0;
  // 2026-12-23：正文支持两类「带语义的段落」，先切出来，避免被话题解析误伤：
  //   · http(s) 链接 → 直接可点新开（顺带修掉 URL 里 #/xxx 被当成 #话题 胶囊的问题）
  //   · [[b64:BASE64]] → 显示密文 + 「解密」按钮，点击后前端 base64 解出明文并可复制
  // 2026-12-26：再加两类内嵌元素（与服务端 barPostTextHtml 同口径）：
  //   · [[img:/uploads/x.png|图注]] → 整行大图（点开走现有 data-bar-img 放大），可选图注
  //   · [[work:作品ID]] → 内嵌产品卡（数据取 inlineWorks，没有就吞掉 token）
  const segRe = /(https?:\/\/[^\s<>"'）)】\]]+)|\[\[b64:([A-Za-z0-9+/=]{4,400})\]\]|\[\[img:(\/uploads\/[A-Za-z0-9][A-Za-z0-9._-]*)(?:\|([^\]\n]{1,60}))?\]\]|\[\[work:([A-Za-z0-9_-]{1,40})\]\]/g;
  const plain = str => {
    let h = '', p = 0, t;
    re.lastIndex = 0;
    while ((t = re.exec(str))) {
      if (n >= BAR_TAG_MAX) break;
      n++;
      const tag = t[1].trim();
      h += escapeHtml(str.slice(p, t.index));
      const on = feedState.tag && feedState.tag.toLowerCase() === tag.toLowerCase();
      h += `<button type="button" class="br-tag${on ? ' is-on' : ''}" data-tag="${escapeHtml(tag)}"
        title="${on ? '再看全部闲聊' : '看这个话题下的闲聊'}">#${escapeHtml(tag)}</button>`;
      p = t.index + t[0].length;
    }
    return h + escapeHtml(str.slice(p));
  };
  let last = 0, m;
  while ((m = segRe.exec(s))) {
    html += plain(s.slice(last, m.index));
    if (m[1]) {
      const url = m[1].replace(/[.,;!?，。；！？、]+$/, '');
      const tail = m[1].slice(url.length);
      html += `<a class="br-ext-link" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" style="color:var(--primary);text-decoration:underline;text-underline-offset:2px;overflow-wrap:anywhere">${escapeHtml(url)}</a>${escapeHtml(tail)}`;
    } else if (m[2]) {
      const b64 = m[2];
      html += `<span class="br-b64" data-b64="${b64}" style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.92em;color:var(--muted)">${b64}</span>`
        + `<button type="button" class="br-decrypt" data-b64="${b64}" title="点击解密查看" style="display:inline-block;margin-left:6px;padding:1px 8px;border:1px solid var(--tk88);border-radius:999px;background:var(--tk96);color:var(--primary);font-size:12px;line-height:1.6;cursor:pointer;vertical-align:middle">解密</button>`;
    } else if (m[3]) {
      const cap = m[4] || '';
      html += `<span class="br-fig"><button type="button" class="br-fig-btn" data-bar-img="${escapeHtml(m[3])}" title="点开看大图"><img src="${escapeHtml(m[3])}" alt="${escapeHtml(cap || '文章配图')}" loading="lazy" decoding="async" /></button>${cap ? `<span class="br-fig-cap">${escapeHtml(cap)}</span>` : ''}</span>`;
    } else if (m[5]) {
      const w = inlineWorks && inlineWorks[m[5]];
      if (w) html += barInlineWorkHtml(w);
    }
    last = m.index + m[0].length;
  }
  html += plain(s.slice(last));
  if (cut) html += '…';
  // 2026-12-23：[[b64:...]] 解密按钮（弹窗与 /bar/:id 独立页共用，document 级委托一次绑定）
  if (!window.__zmBarDecryptBound) {
    window.__zmBarDecryptBound = true;
    document.addEventListener('click', e => {
      const btn = e.target.closest && e.target.closest('.br-decrypt');
      if (!btn) return;
      e.preventDefault(); e.stopPropagation();
      if (btn.classList.contains('is-open')) {
        const text = btn.getAttribute('data-copied') || '';
        const done = () => { if (typeof showToast === 'function') showToast('已复制', undefined, 'ok'); };
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done).catch(() => {});
        else { const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); done(); } catch (_) {} ta.remove(); }
        return;
      }
      const b64 = btn.getAttribute('data-b64') || '';
      let text = '';
      try {
        const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
        text = new TextDecoder('utf-8').decode(bytes);
      } catch (_) { /* 非法 base64 */ }
      if (!text) { if (typeof showToast === 'function') showToast('解密失败', undefined, 'err'); return; }
      const code = btn.parentElement && btn.parentElement.querySelector('.br-b64');
      if (code) { code.textContent = text; code.classList.add('is-open'); code.style.color = 'var(--text)'; }
      btn.textContent = '复制';
      btn.setAttribute('data-copied', text);
      btn.classList.add('is-open');
    });
  }
  // 榜单播报帖（2026-12-08）：正文里的《作品名》换成可点链接，映射由服务端随帖子下发。
  // 标题按长度降序替换，短标题是长标题前缀时不会替出残串；只在转义后的文本上做，别碰标签属性。
  // 点击口径跟已有的作品卡一致：新开全图页，不在帖子里原地跳。
  if (Array.isArray(workLinks) && workLinks.length) {
    for (const it of workLinks.slice().sort((a, b) => b.title.length - a.title.length)) {
      const title = String(it.title || '');
      const id = String(it.id || '');
      if (!title || !id) continue;
      const key = '《' + escapeHtml(title) + '》';
      const link = `<a class="br-work-link" href="/w/${encodeURIComponent(id)}?full=1" target="_blank" rel="noopener" title="新开全图页看《${escapeHtml(title)}》">《${escapeHtml(title)}》</a>`;
      html = html.split(key).join(link);
    }
  }
  return html;
}

// 行渲染统一收 /api/bar/feed 给的 { kind, at, id, idea|post } 包装对象
// 2026-11-17「大气版」：一行一条的论坛行改成宽松的内容卡片——头像 / 昵称 / 时间在顶上，
// 正文独占中段（想法标题 17px、闲聊正文 15px 三行），计数与分享退到底部一条细线下面；
// 12-08 起闲聊卡的碰杯换成访问次数，想法卡的想要/讨论口径不动。
// 数据仍分表、排序与翻页口径都没动，只是 DOM 换皮；事件全走 #wishList 上的委托。
// 追更按钮（2026-11-17）：站长点名撤掉酒馆卡片上的「关注作者」，换成「追更这一帖」。
// 追更 = 这条有回应就站内提醒，跟作者页那颗「关注」（他发新作品提醒你）是两码事，别混用接口。
// 11-17 晚二次调整：追更从卡片右上角挪到底部动作栏，跟碰杯/回应/分享排一排。
function barWatchLabel(watching, count) {
  // 12-01 站长给的 lucide bell-ring：已追更（监听中）用响铃，未追更用哑铃，同尺寸 12px
  return `${ic(watching ? 'bellRing' : 'bell', 12)} <b>${watching ? '已追更' : '追更'}</b>${count ? `<span class="br-watch-num">${Number(count)}</span>` : ''}`;
}
function barWatchBtn(kind, id, watching, count, inModal) {
  const cls = inModal ? 'cc-act br-watch' : 'br-stat br-stat-btn br-watch';
  return `<button type="button" class="${cls}${watching ? ' is-on' : ''}" data-bar-watch="${escapeHtml(kind)}" data-bar-watch-id="${escapeHtml(id)}"
    aria-pressed="${watching ? 'true' : 'false'}" title="${watching ? '已追更：这条有新回应会通知你，再点一下取消' : '追更后，这条有新回应会通知你'}">${barWatchLabel(watching, count)}</button>`;
}
function paintBarWatchBtn(btn, watching, count) {
  if (!btn) return;
  btn.classList.toggle('is-on', !!watching);
  btn.setAttribute('aria-pressed', watching ? 'true' : 'false');
  btn.title = watching ? '已追更：这条有新回应会通知你，再点一下取消' : '追更后，这条有新回应会通知你';
  btn.innerHTML = barWatchLabel(watching, count);
}
// 2026-12-17：独立阅读页左栏那枚追更是竖排大图标按钮（.bp-rail-btn），DOM 结构跟列表/弹窗的
// 横排圆钮不同；toggleBarWatch 的成功回写要单独重绘它，别拿 barWatchLabel 把大图标盖小、丢掉竖排文字。
function paintBarRailWatch(btn, watching, count) {
  if (!btn) return;
  btn.classList.toggle('is-on', !!watching);
  btn.title = watching ? '已追更：这条有新回应会通知你，再点一下取消' : '追更这一帖';
  btn.innerHTML = `<span class="bp-rail-ico">${ic('bell', 18)}</span><span class="bp-rail-t">追更</span>${count ? `<span class="bp-rail-n">${Number(count)}</span>` : ''}`;
}
// 帖子/想法收藏按钮（2026-12-01）：跟追更是两码事——追更等后续回应，收藏是自己留档、进「我的收藏」。
// 图标用 fav（实心星），收藏后 is-on 变亮；数字是「被收藏次数」，0 不显示，和追更同款口径。
function barFavLabel(faved, count) {
  return `${ic(faved ? 'fav' : 'star', 12)} <b>${faved ? '已收藏' : '收藏'}</b>${count ? `<span class="br-watch-num">${Number(count)}</span>` : ''}`;
}
function barFavBtn(kind, id, faved, count, inModal) {
  const cls = inModal ? 'cc-act br-fav' : 'br-stat br-stat-btn br-fav';
  return `<button type="button" class="${cls}${faved ? ' is-on' : ''}" data-bar-fav="${escapeHtml(kind)}" data-bar-fav-id="${escapeHtml(id)}"
    aria-pressed="${faved ? 'true' : 'false'}" title="${faved ? '已收藏，再点一次取消' : '收藏后可在「我的收藏」里找到'}">${barFavLabel(faved, count)}</button>`;
}
function paintBarFavBtn(btn, faved, count) {
  if (!btn) return;
  btn.classList.toggle('is-on', !!faved);
  btn.setAttribute('aria-pressed', faved ? 'true' : 'false');
  btn.title = faved ? '已收藏，再点一次取消' : '收藏后可在「我的收藏」里找到';
  btn.innerHTML = barFavLabel(faved, count);
}
// 访问次数（2026-12-08）：站长把列表卡的碰杯换成「打开过几次」。只读统计，不做成按钮，
// 免得用户以为能点；数字带「次访问」语境，别只丢一个光秃秃的 0。
function barPostViewsOf(item) { return Number(item && item.views) || 0; }
function barViewsHtml(item) {
  const n = barPostViewsOf(item);
  return `<span class="br-stat br-stat-views" role="img" aria-label="已访问 ${n} 次" title="这条帖子被打开过 ${n} 次">${ic('eye', 12)} <b>${n}</b> 次访问</span>`;
}
// 11-17 酒馆 @作者可点：跳作者主页 /u/<id|账号名>（authorRef 由服务端下发，查无此人/匿名就还是纯文字，不给 404 链接）
// 11-30 作品评论/回复的昵称也复用这一枚：同一套「站内有人才能点」口径，别做一个两个样。
// 2026-12-21：brAuthorHtml 已搬回 01-core.js（主包）——评论列表不等酒馆分包，见那边注释。
// 2026-12-02 三栏版式：卡片顶部是「头像 @昵称 · 主题 · 时间」，正文独占中段，
// 作品卡与互动退到底部。数据口径一个没变，只是把 11-17 塞在底行的三样搬到顶上。
// 官方身份帖（榜单播报「造梦小助手」）：作者名后挂一枚「官方」角标，跟普通闲聊区分（2026-12-08）
function brOfficialBadge(official) {
  return official ? ' <span class="cmt-badge author" title="站点官方发布">官方</span>' : '';
}
function brHeadHtml(author, avatar, ref, kind, when, avaCls, official) {
  return `<div class="br-head">
    ${avaHtml(author, avatar, avaCls || 'br-ava', false, ref || author)}
    <span class="br-head-id">
      ${brAuthorHtml(ref, author)}${brOfficialBadge(official)}
      <span class="br-kind ${kind.cls}" title="${escapeHtml(kind.title)}">${escapeHtml(kind.label)}</span>
      <span class="br-when">· ${escapeHtml(wishWhen(when))}</span>
    </span>
  </div>`;
}
// 2026-12-08 站长口径：随帖图片和关联作品只在详情页看，时间线列表保持「标题 + 互动」一行式，
// 别让缩略图/作品卡把卡片撑高。详情弹窗与独立页的 barImagesHtml、cp-work-card 都照旧。
function feedRowHtml(w) {
  if (w.kind === 'idea') {
    const i = w.idea;
    const id = escapeHtml(i.id);
    const kind = BAR_TOPIC_META[i.topic] ||
      { key: 'seek', label: i.topic || '找工具', cls: 'br-kind-seek', title: '想要的东西，等创作者来接' };
    return `<div class="bar-row is-idea${i.status === 'done' ? ' is-done' : ''}" data-type="idea" data-id="${id}" data-at="${escapeHtml(w.at || i.createdAt || '')}">
      <div class="br-card">
        <div class="br-content">
          ${brHeadHtml(i.author, i.authorAvatar, i.authorRef, kind, i.createdAt)}
          <div class="br-line">
            <button type="button" class="br-title" data-open="${id}">${escapeHtml(i.title)}</button>
          </div>
          <div class="br-meta">
            ${wishStatusHtml(i)}
            <span class="br-acts">
              <span class="br-stat" title="想要的人">${ic('thumb', 12)} ${i.wants || 0}</span>
              <span class="br-stat" title="讨论数">${ic('chat', 12)} ${i.discussionCount || 0}</span>
              ${barWatchBtn('idea', id, i.watching, i.watchCount)}
              ${barFavBtn('idea', id, i.faved, i.favCount)}
              ${i.mine ? `<button type="button" class="br-del" data-del="${id}" title="删掉这条">✕</button>` : ''}
            </span>
          </div>
        </div>
      </div>
    </div>`;
  }
  const p = w.post;
  const id = escapeHtml(p.id);
  const topicStart = p.topicStart != null ? !!p.topicStart : barIsTopicStart(p.text);
  const kind = barKindOf(p, topicStart);
  return `<div class="bar-row is-chat${topicStart ? ' is-topic' : ''}" data-type="chat" data-id="${id}" data-at="${escapeHtml(w.at || p.createdAt || '')}">
      <div class="br-card">
        <div class="br-content">
          ${brHeadHtml(p.author, p.authorAvatar, p.authorRef, kind, p.createdAt, '', p.official)}
          <div class="br-line">
            <button type="button" class="br-title" data-open-chat="${id}" title="打开帖子看正文">${escapeHtml(barPostTitle(p))}</button>
          </div>
          <div class="br-meta">
            <span class="br-acts">
              ${barViewsHtml(p)}
              <button type="button" class="br-stat br-stat-btn" data-focus-reply="${id}"
                title="看回应，点这儿打开这条帖子">${ic('chat', 12)} <b>${p.replyCount || 0}</b></button>
              ${barWatchBtn('post', id, p.watching, p.watchCount)}
              ${barFavBtn('post', id, p.faved, p.favCount)}
              <button type="button" class="br-stat br-stat-btn" data-share="${id}"
                title="复制这条帖子的链接，发出去直接打开这条帖子">${ic('link', 12)} 分享</button>
              ${p.mine ? `<button type="button" class="br-del" data-del-chat="${id}" title="删掉这句">✕</button>` : ''}
            </span>
          </div>
        </div>
      </div>
    </div>`;
}

// 时间线已经是排好序的（服务端按时间倒序合并），这里不再二次归并。
function feedRows() { return feedState.rows; }

// append=true 时只把「还没铺过的那几条」接到列表尾部——翻页专用，保住已有 DOM、
// 展开态和滚动位置；整表重绘只在首屏、话题切换、以及单条数据被替换时发生。
function renderFeed(opts = {}) {
  const list = $('wishList');
  if (!list) return;
  const count = $('feedCount');
  const moreBtn = $('wishMore');
  const tagMode = !!feedState.tag;
  if (count) {
    count.textContent = tagMode
      ? `话题 #${feedState.tag}# · ${feedState.tagTotal || feedState.rows.length} 句闲聊`
      : feedState.kind
        ? `${feedState.kind} · ${feedState.chatTotal + feedState.ideaTotal} 条`
        : ((feedState.ideaTotal || feedState.chatTotal)
          ? `${feedState.ideaTotal || 0} 个找工具 · ${feedState.chatTotal || 0} 句闲聊` : '');
  }
  const rows = feedRows();
  if (!rows.length) {
    list.innerHTML = tagMode
      ? `<div class="wish-empty">话题 #${escapeHtml(feedState.tag)}# 下还没有闲聊，下面这一句可以是你说的
          <button type="button" class="wish-empty-back" data-tag="">× 看全部闲聊</button></div>`
      : '<div class="wish-empty">这一档还没有人说话——在右边「开个话头」，说第一句</div>';
    feedState.rendered = 0;
    if (moreBtn) moreBtn.style.display = 'none';
    return;
  }
  // 追加前先核一下 DOM 跟记录对不对得上（别处整块换过 innerHTML 时退回全量重绘，宁可慢一次也不能错位）
  const domRows = list.querySelectorAll('.bar-row').length;
  const start = (opts.append && domRows && domRows === feedState.rendered)
    ? Math.min(feedState.rendered, rows.length) : 0;
  if (start > 0) {
    if (rows.length > start) list.insertAdjacentHTML('beforeend', rows.slice(start).map(feedRowHtml).join(''));
  } else {
    list.innerHTML = rows.map(feedRowHtml).join('');
  }
  feedState.rendered = rows.length;
  // 话题模式下「还有 N 句更早的」：以前只有一次 30 句的硬顶，现在能一直往下翻，
  // 这条提示只剩「翻到底但确实还有」的兜底作用（正常不会出现）
  const oldNote = list.querySelector('.bar-tag-more');
  if (oldNote) oldNote.remove();
  if (tagMode && feedState.tagTotal > rows.length && !feedState.next) {
    list.insertAdjacentHTML('beforeend',
      `<div class="bar-tag-more">这个话题下还有 ${feedState.tagTotal - rows.length} 句更早的闲聊</div>`);
  }
  if (moreBtn) {
    // 一条流一个游标：还有 next 就能翻，翻完按钮自己消失，不再出现「一直点、数字不动」
    const left = Math.max(0, (tagMode ? feedState.tagTotal : (feedState.ideaTotal + feedState.chatTotal)) - rows.length);
    moreBtn.style.display = feedState.next ? '' : 'none';
    if (feedState.next) {
      // 想法被闲聊压到后面时，按钮上直接点明「还有 N 条想法」——
      // 只写「还有 15 条」没人知道里面藏着想法（11-14 站长反馈）
      const li = tagMode ? 0 : (feedState.leftIdeas || 0);
      const lc = tagMode ? left : Math.max(0, left - li);
      moreBtn.textContent = li > 0
        ? `加载更早的（还有 ${li} 条找工具${lc > 0 ? ` · ${lc} 条闲聊` : ''}）→`
        : (left ? `加载更早的（还有 ${left} 条）→` : '加载更早的 →');
    }
  }
}

// 只重画一行（盖楼后的局部刷新）：整表重绘会丢展开态、长列表还要重排一遍。
// 行内事件都是 #wishList 上的委托，换掉节点不会断绑定。
function reRenderFeedRow(id) {
  const row = feedState.rows.find(x => x.id === id);
  const el = document.querySelector(`#wishList .bar-row[data-id="${id}"]`);
  if (!row || !el) { renderFeed(); return; }
  el.outerHTML = feedRowHtml(row);
}

// ---------- 话题栏：点标签看这个话题下的闲聊 ----------
// 一排就够，不做话题页：酒馆是聊天的地方，点一下原地过滤比跳页顺手。
// 话题多了以后前 8 个放不下，加个「搜话题」：展开全部（最多 40 个）边打边滤，
// 回车进第一个匹配的；搜不到就明说「写 #话题名 发一句就开了」。
let topicSearchOpen = false;
let topicSearchQ = '';
const TOPIC_BAR_LIMIT = 8;      // 平时一排最多摆几个
const TOPIC_SEARCH_LIMIT = 40;  // 搜索展开时最多列几个，再多的靠关键字缩小范围

function renderTopicBar() {
  const box = $('barTopics');
  if (!box) return;
  // 2026-12-07 站长要求「话题前面加个全部」：跟主题栏的「全部」对齐，给话题筛选一个常驻的回全量入口。
  // 用 data-tag="" 直接走已有的 setBarTag 清筛选；bt-all 单独打标，别被「搜话题」的输入过滤/回车选中。
  const allChip = '<button type="button" class="bt-chip bt-all' + (feedState.tag ? '' : ' is-on') +
    '" data-tag="" title="看全部闲聊">全部</button>';
  if (feedState.tag) {
    topicSearchOpen = false;
    // 选中话题只做高亮（is-on），其他话题照常摆着、点了直接切换；
    // 选中件不在前 8 时补进来，保证它不被挤没。
    const cur = feedState.tag.toLowerCase();
    let pool = barTagsCache.slice(0, TOPIC_BAR_LIMIT);
    const hit = barTagsCache.find(t => t.tag.toLowerCase() === cur);
    if (hit && !pool.includes(hit)) pool = pool.slice(0, TOPIC_BAR_LIMIT - 1).concat(hit);
    const n = feedState.tagTotal || (hit && hit.n) || 0;
    const chips = pool.map(t => {
      const on = t.tag.toLowerCase() === cur;
      const cnt = on ? (n || t.n) : t.n;
      return `<button type="button" class="bt-chip${on ? ' is-on' : ''}" data-tag="${escapeHtml(t.tag)}"
        title="${on ? '再点一下回到全部闲聊' : '看这个话题下的闲聊'}">#${escapeHtml(t.tag)} <i>${cnt}</i></button>`;
    }).join('');
    box.innerHTML = '<span class="bt-label">话题</span>' + allChip + chips +
      `<button type="button" class="bt-clear" data-tag="">× 看全部闲聊</button>`;
    return;
  }
  const searching = topicSearchOpen;
  const pool = barTagsCache.slice(0, searching ? TOPIC_SEARCH_LIMIT : TOPIC_BAR_LIMIT);
  if (!pool.length && !searching) { box.hidden = true; box.innerHTML = ''; return; }
  box.hidden = false;
  const q = topicSearchQ.trim().toLowerCase();
  const chips = pool.map(t => {
    const hide = searching && q && !t.tag.toLowerCase().includes(q) ? ' is-hidden' : '';
    return `<button type="button" class="bt-chip${hide}" data-tag="${escapeHtml(t.tag)}"
      title="看这个话题下的闲聊">#${escapeHtml(t.tag)} <i>${t.n}</i></button>`;
  }).join('');
  const searchBtn = `<button type="button" class="bt-search-toggle${searching ? ' is-open' : ''}"
    title="${searching ? '收起话题搜索' : '搜已有话题'}">${searching ? '收起' : '搜话题'}</button>`;
  // 搜索态的补充说明：话题太多截断了说一声；打了字但一个都没匹配上说「没有这个话题」
  let note = '';
  if (searching && barTagsCache.length > TOPIC_SEARCH_LIMIT) {
    note = `<span class="bt-search-none">共 ${barTagsCache.length} 个话题，只列了前 ${TOPIC_SEARCH_LIMIT} 个，输入关键字缩小范围</span>`;
  } else if (searching && q) {
    note = '<span class="bt-search-none" data-none hidden></span>';
  }
  box.innerHTML = '<span class="bt-label">话题</span>' + allChip +
    (searching ? `<input type="text" class="bt-search" autocomplete="off" placeholder="搜已有话题，回车进第一个" value="${escapeHtml(topicSearchQ)}">` : '') +
    chips + searchBtn + note +
    '<span class="bt-hint">写 #话题 加空格收尾，就能归到一起</span>';
  if (searching) wireTopicSearch(box);
}

// 搜索框是 renderTopicBar 重画出来的，每次渲染完都得重新接事件；
// 过滤只切 is-hidden 不重画 HTML，不然打一个字焦点就丢了。
function wireTopicSearch(box) {
  const input = box.querySelector('.bt-search');
  if (!input) return;
  const none = box.querySelector('[data-none]');
  const sync = () => {
    const q = input.value.trim().toLowerCase();
    let shown = 0;
    box.querySelectorAll('.bt-chip:not(.bt-all)').forEach(c => {
      const on = !q || c.dataset.tag.toLowerCase().includes(q);
      c.classList.toggle('is-hidden', !on);
      if (on) shown++;
    });
    if (none) {
      const raw = input.value.trim();
      none.hidden = !(q && !shown);
      if (q && !shown) none.textContent = `没有 #${raw.slice(0, 20)} 这个话题，写 #话题名 发一句就开了`;
    }
  };
  input.addEventListener('input', () => { topicSearchQ = input.value; sync(); });
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      const first = box.querySelector('.bt-chip:not(.bt-all):not(.is-hidden)');
      if (first) { topicSearchOpen = false; topicSearchQ = ''; setBarTag(first.dataset.tag); }
    } else if (e.key === 'Escape') {
      topicSearchOpen = false; topicSearchQ = '';
      renderTopicBar();
    }
  });
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
}

async function loadBarTags() {
  try {
    const r = await fetch('/api/bar/tags', { cache: 'no-store' });
    if (!r.ok) throw new Error('tags');
    const d = await r.json();
    barTagsCache = Array.isArray(d.items) ? d.items : [];
  } catch { /* 拉不到就沿用上次的，别把话题栏整块撤掉 */ }
  renderTopicBar();
  updateChatTagHint();
}

// 本月主题征集（2026-12-07，12-08 完善）：运营配置，过期/空配置后端返回 null，这里整块收起。
// 12-08 站长反馈「不知道是干嘛的、也不知道怎么用」：补一句人话讲清这是个每月小活动、
// 分享作品/想法就能被归到一起；标签从「筛选列表」升级成「一键带 #话题 打开发布器」——
// 点一下把话题预填进输入框，接着写就行；想先看别人怎么发，底下留「看看大家怎么发」次要入口。
async function loadMonthlyTheme() {
  const box = $('barMonthlyTheme');
  if (!box) return;
  try {
    const r = await fetch('/api/monthly-theme', { cache: 'no-store' });
    const d = await r.json();
    const t = d && d.theme;
    if (!t || !t.title) { box.hidden = true; return; }
    box.hidden = false;
    const tags = (Array.isArray(t.tags) && t.tags.length) ? t.tags : [];
    box.innerHTML = '<span class="bm-kicker">本月征集 · ' + escapeHtml(t.month) + '</span>'
      + '<b>' + escapeHtml(t.title) + '</b>'
      + (t.subtitle ? '<span class="bm-sub">' + escapeHtml(t.subtitle) + '</span>' : '')
      + '<span class="bm-desc">每个月一个小话题。有相关的作品或想法？点话题直接发一条，就会被归到一起，让更多人看见。</span>'
      + (tags.length
        ? '<span class="bm-tags">' + tags.map(tag => '<button type="button" class="bm-tag" data-theme-compose="' + escapeHtml(tag) + '" title="点一下带着 #' + escapeHtml(tag) + ' 去发一条">#' + escapeHtml(tag) + '<i>去发 →</i></button>').join('') + '</span>'
        : '')
      + (tags.length ? '<button type="button" class="bm-browse" data-theme-browse="' + escapeHtml(tags[0]) + '">看看大家怎么发 →</button>' : '');
    box.querySelectorAll('[data-theme-compose]').forEach(b => b.onclick = () => composeWithThemeTag(b.dataset.themeCompose));
    const browse = box.querySelector('[data-theme-browse]');
    if (browse) browse.onclick = () => setBarTag(browse.dataset.themeBrowse);
  } catch { box.hidden = true; }
}

// 一键参与本月话题（2026-12-08）：把 #话题 预填进发布器并聚焦展开，省得用户记 # 语法。
// 已有正文就往后追加、不覆盖；已经带过这个话题就不重复塞。固定在「闲聊」模式——
// 话题是正文里的 #，跟左栏「找工具」那种发帖主题分档是两码事，别切错输入框。
function composeWithThemeTag(tag) {
  const t = String(tag || '').trim().replace(/[#\s]/g, '').slice(0, 20);
  if (!t) return;
  setBarCompose('chat');
  const ta = $('chatInput');
  if (!ta) return;
  const cur = ta.value || '';
  if (!barTagsOf(cur).some(x => x.toLowerCase() === t.toLowerCase())) {
    ta.value = (cur.trim() ? cur.replace(/\s+$/, '') + ' ' : '') + '#' + t + ' ';
  }
  updateChatCount();
  updateChatTagHint();
  focusBarComposer();
}

// 进/出话题：点标签进、再点同一个（或点「看全部」）回全部。
// 切完要让筛选结果进视野：2026-12-02 三栏前左栏不在顶上，滚回话题栏即可；
// 三栏后左栏变 sticky（话题标签一直可见），而它的文档流位置反而在列表下方——
// 再滚 #barTopics 会把页面往下推（实测 0→348px），列表顶反而被顶出屏幕。
// 所以宽屏（左栏 sticky）改滚列表顶，窄屏左栏仍在文档流顶部、维持滚话题栏。
function setBarTag(tag) {
  const t = String(tag || '').trim().slice(0, 20);
  const same = t && feedState.tag && t.toLowerCase() === feedState.tag.toLowerCase();
  const next = (same || !t) ? '' : t;
  if (next === feedState.tag) return;
  feedState.tag = next;
  feedState.rows = [];
  feedState.next = '';
  feedState.rendered = 0;
  feedState.tagTotal = 0;
  renderTopicBar();
  loadFeed(true);
  const wide = window.matchMedia && window.matchMedia('(min-width: 901px)').matches;
  const anchor = (wide && $('wishList')) ? $('wishList') : ($('barTopics') || $('wishList'));
  if (anchor) anchor.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// 2026-12-02 左栏主题筛选：跟「发帖主题」是两件事——这里只筛列表，不动发布器里选的那一档。
// 跟话题过滤可以叠加（话题只出闲聊，主题再收一层）；切换后回第一页，游标/计数一起清零。
function setBarFeedTheme(theme) {
  const t = String(theme || '').trim().slice(0, 8);
  if (t === feedState.kind) return;
  feedState.kind = t;
  feedState.rows = [];
  feedState.next = '';
  feedState.rendered = 0;
  feedState.ideaTotal = 0;
  feedState.chatTotal = 0;
  document.querySelectorAll('#barThemes .bn-theme').forEach(b => {
    const on = b.dataset.theme === t;
    b.classList.toggle('is-on', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  loadFeed(true);
  // 2026-12-02 站长反馈：切主题 tab 只换了列表，视口还停在原来那条帖子那儿，
  // 看到的是新筛选结果的中间。换筛选等于换了一页，得回页面顶部从头看。
  // （话题切换另有自己的锚点逻辑：宽屏滚列表顶、窄屏滚话题栏，两处口径不同别混用）
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

let feedSeq = 0;   // 请求序号：话题切换/发布后重拉时，晚到的旧响应不许覆盖新结果

async function loadFeed(reset) {
  const list = $('wishList');
  if (!list) return;
  if (!reset && feedState.loading) return;   // 连点「加载更早的」不重复发请求
  const tagMode = !!feedState.tag;
  const q = new URLSearchParams();
  // 一页 20 条：首屏够看，翻页也够快；话题模式给 30（只出闲聊）
  q.set('limit', tagMode ? '30' : '20');
  if (tagMode) q.set('tag', feedState.tag);
  // 12-02 左栏主题：交给服务端筛全量，不能只筛已加载的那一页
  if (feedState.kind) q.set('topic', feedState.kind);
  if (!reset && feedState.next) q.set('before', feedState.next);
  const seq = ++feedSeq;
  feedState.loading = true;
  try {
    const r = await fetch('/api/bar/feed?' + q.toString(), { cache: 'no-store' });
    if (seq !== feedSeq) return;
    const d = r.ok ? await r.json() : {};
    const items = Array.isArray(d.items) ? d.items : [];
    if (reset) {
      feedState.rows = items;
      feedState.rendered = 0;
    } else {
      // 游标翻页本身不重不漏；刚好有新帖落在边界上时按 id 兜一道去重
      const seen = new Set(feedState.rows.map(x => x.id));
      items.forEach(x => { if (!seen.has(x.id)) { seen.add(x.id); feedState.rows.push(x); } });
    }
    feedState.next = d.next || '';
    if (d.total) {
      feedState.ideaTotal = d.total.ideas || 0;
      feedState.chatTotal = d.total.chats || 0;
    }
    if (d.left) {
      feedState.leftIdeas = d.left.ideas || 0;
      feedState.leftChats = d.left.chats || 0;
    } else if (!d.next) {
      feedState.leftIdeas = 0; feedState.leftChats = 0;
    }
    feedState.tagTotal = tagMode ? feedState.chatTotal : 0;
    // 统计与「愿望成真」只在第一页返回；翻页时别拿空值把它们清掉
    if (d.stats) renderWishStats(d.stats);
    if (d.doneList) renderWishDone(d.doneList);
    renderFeed({ append: !reset });
  } catch {
    if (reset) list.innerHTML = '<div class="wish-empty">加载失败，稍后再试</div>';
  } finally {
    if (seq === feedSeq) feedState.loading = false;
  }
}

function updateChatCount() {
  const ta = $('chatInput'), box = $('chatCount');
  if (!ta || !box) return;
  box.textContent = `${ta.value.length}/${BAR_CHAT_TEXT_MAX}`;
}

// 写的时候就把话题说出来：正文里的 #话题 一下就能看出会被归到哪儿，
// 已存在的话题显示已有几句（点进去就能接话），新话题明说「发出去就有了」。
// 写错姿势（话题名夹空格/标点、太长）也要当场教，
// 不然提示直接消失，用户对着一个 # 不知道下一步干嘛。
function updateChatTagHint() {
  const ta = $('chatInput'), box = $('chatTagHint');
  if (!ta || !box) return;
  const tags = barTagsOf(ta.value);
  if (!tags.length) {
    const v = ta.value;
    const hashN = (v.match(/#/g) || []).length;
    let teach = '';
    if (hashN >= 1) {
      if (/#\s*$/.test(v)) {
        // # 刚打完还没写名字：差的就是话题名
        teach = '<span class="cth-lead">在 # 后面写话题名，写完空格收尾</span>' +
          '<span class="cth-chip" title="照这样写就会归到一个话题下">比如 #AI绘画 </span>';
      } else {
        // # 后面夹了空格/标点，名字没连上
        teach = '<span class="cth-lead">这样还不算话题</span>' +
          '<span class="cth-chip" title="话题名 1~20 个字，中间不能有空格和标点">话题名 1~20 字、不能有空格，如 #AI绘画</span>';
      }
    }
    if (teach) { box.hidden = false; box.innerHTML = teach; }
    else { box.hidden = true; box.innerHTML = ''; }
    return;
  }
  const alone = barIsTopicStart(ta.value);
  box.hidden = false;
  // 角标现在由上面的主题决定，正文里的 #找工具 只算话题，不再承诺「角标变找工具」
  box.innerHTML = `<span class="cth-lead">${alone ? '只发话题，等于开个话题等人来接' : '会归到'}</span>` +
    tags.map(t => {
      const hit = barTagsCache.find(x => x.tag.toLowerCase() === t.toLowerCase());
      return `<span class="cth-chip${hit ? ' is-exist' : ''}"
        title="${hit ? `这个话题已经有 ${hit.n} 句闲聊` : '新话题，发出去就有了'}">#${escapeHtml(t)}<i>${hit ? '已有 ' + hit.n + ' 句' : '新话题'}</i></span>`;
    }).join('');
}

// 「＋ 话题」：不逼人背语法——插一个 # 把光标放后面；选中了字就直接裹上并空格收尾
function insertChatTag() {
  const ta = $('chatInput');
  if (!ta) return;
  const s = ta.selectionStart == null ? ta.value.length : ta.selectionStart;
  const e = ta.selectionEnd == null ? s : ta.selectionEnd;
  const picked = ta.value.slice(s, e).trim().replace(/[#\s]/g, '').slice(0, 20);
  const ins = picked ? `#${picked} ` : '#';
  ta.value = ta.value.slice(0, s) + ins + ta.value.slice(e);
  const caret = s + ins.length;
  ta.focus();
  try { ta.setSelectionRange(caret, caret); } catch { /* 老浏览器不支持就算了 */ }
  updateChatCount();
  updateChatTagHint();
}

// 散座的推广位已搬去右栏「本周热门」上方（2026-11-12），DOM 里就在 bar-rail 里安家，
// renderAdSlot 直接渲染、不再往话题流里搬——散座楼层保持纯聊天，一处推荐不重复计曝光。

// 酒馆图文帖：附件缩略图、上传占位、发布后的正文图片，都走这一组。
function barMediaRender() {
  const box = $('cmpMediaList');
  if (!box) return;
  box.innerHTML = barAttachments.map((a, i) => a.loading
    ? `<span class="cmp-media-loading">传图中</span>`
    : `<span class="cmp-media-item"><img src="${escapeHtml(imgUrl(a.url, 400))}" alt="待发图片 ${i + 1}" /><button type="button" class="cmp-media-del" data-media-del="${i}" title="移除这张">✕</button></span>`
  ).join('');
  if (cmpSyncOpenFn) cmpSyncOpenFn();
}
function barMediaClear() { barAttachments = []; barMediaRender(); }
async function barMediaUpload(files) {
  const list = Array.from(files || []);
  if (!list.length) return;
  if (!state.user) { showToast('登录后才能在酒馆发图', undefined, 'err'); openAuth('login'); return; }
  for (const f of list) {
    if (barAttachments.length >= BAR_MEDIA_MAX) { showToast(`一条最多带 ${BAR_MEDIA_MAX} 张图`, undefined, 'err'); break; }
    if (!/^image\/(jpeg|png|gif|webp)$/i.test(f.type)) { showToast('只支持 jpg / png / gif / webp 图片', undefined, 'err'); continue; }
    if (f.size > 8 * 1024 * 1024) { showToast('单张图片不能超过 8MB', undefined, 'err'); continue; }
    barAttachments.push({ url: '', loading: true });
    barMediaRender();
    try {
      const fd = new FormData();
      fd.append('file', f);
      const r = await fetch('/api/uploads/intro', { method: 'POST', body: fd, credentials: 'same-origin' });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.url) throw new Error(d.error || '图片没传上去');
      const i = barAttachments.findIndex(x => x.loading && !x.url);
      if (i >= 0) barAttachments[i] = { url: d.url };
      else barAttachments.push({ url: d.url });
    } catch (e) {
      const i = barAttachments.findIndex(x => x.loading && !x.url);
      if (i >= 0) barAttachments.splice(i, 1);
      showToast(e.message || '图片没传上去，再试一次', undefined, 'err');
    }
    barMediaRender();
  }
}
// 时间线 / 详情里的图片：缩略图走 /t/400，点开看原图
function barImagesHtml(images, cls) {
  const list = Array.isArray(images) ? images.slice(0, BAR_MEDIA_MAX).filter(Boolean) : [];
  if (!list.length) return '';
  return `<div class="${cls}">` + list.map(u => `<button type="button" data-bar-img="${escapeHtml(u)}" title="点开看大图"><img src="${escapeHtml(imgUrl(u, 400))}" alt="随帖图片" loading="lazy" decoding="async" /></button>`).join('') + '</div>';
}

async function submitChat() {
  const ta = $('chatInput');
  if (!ta) return;
  const titleEl = $('chatTitle');
  const title = titleEl ? titleEl.value.replace(/\s+/g, ' ').trim() : '';
  const text = ta.value.trim();
  if (!title) return showToast('先给这条闲聊起个标题', undefined, 'err');
  if (text.length < 2) return showToast('正文至少写两个字', undefined, 'err');
  if (barAttachments.some(x => x.loading)) return showToast('图片还在传，等一下再发', undefined, 'err');
  if (!state.user) { openAuth('login'); return; }
  // 实名核验：2026-12-12 起每次发帖前都要完成核验。绑定成功后重入 submitChat()，正文和话题都还在输入框里
  {
    const ok = await ensurePhoneVerified(() => submitChat(), '发闲聊');
    if (!ok) return;
  }
  const btn = $('chatSend');
  btn.disabled = true;
  try {
    const workRefEl = $('chatWorkRef');
    const workRef = workRefEl ? workRefEl.value.trim() : '';
    const r = await fetch('/api/bar/posts', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, text, workRef, topic: barTopic, images: barAttachments.filter(x => x.url).map(x => x.url) })
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || '没发出去，再试一次');
    // 命中导流词的帖子走转人工（2026-11-19）：发出去了但先隐藏，通过后才展示——
    // 别让 toast 念「发好了」再让人满页找不到自己的帖子
    if (d.pendingReview) {
      ta.value = '';
      if (titleEl) titleEl.value = '';
      barMediaClear();
      chatRefReset(true);
      updateChatCount();
      updateChatTagHint();
      showToast('发上来了，不过这条提到了代理 / 中转类内容，等管理员确认后才会展示', undefined, 'err');
      loadFeed(true);
      loadBarTags();
      // 2026-12-02：从独立写作页发的，发完回酒馆看列表（route() 会把发布卡搬回右栏）
      if (zmPath() === '/bar/new') navigate('/bar');
      return;
    }
    // 正在看某个话题时发了句别的：别让人「发完就找不着」——回到全部，同时把新话题说出来。
    // 主题也混在 tags 里下发（服务端 barPostTagList），toast 里不重复念一遍主题
    const posted = (Array.isArray(d.tags) ? d.tags : barTagsOf(d.text || ''))
      .filter(t => t.toLowerCase() !== String(d.topic || barTopic).toLowerCase());
    const inTopic = feedState.tag && posted.some(t => t.toLowerCase() === feedState.tag.toLowerCase());
    if (feedState.tag && !inTopic) { feedState.tag = ''; feedState.tagTotal = 0; renderTopicBar(); }
    // 服务端这单真发了灯火才念（首帖 +50 / 日常 +10；没到门槛是 0，不念空话）
    const bonusTip = d.bonus > 0 ? `，+${d.bonus} 盏灯火到账` : '';
    showToast((d.work
      ? `发好了，主题「${d.topic || barTopic}」· 已关联作品「${d.work.title}」`
        : (posted.length
          ? `发好了，主题「${d.topic || barTopic}」，归到话题 ${posted.map(t => '#' + t).join(' ')}`
          : `发好了，主题「${d.topic || barTopic}」`)) + bonusTip, undefined, 'ok');
    trackAction('bar_post');
    ta.value = '';
    if (titleEl) titleEl.value = '';
    updateChatCount();
    updateChatTagHint();
    barMediaClear();
    if (cmpSyncOpenFn) cmpSyncOpenFn();
    loadFeed(true);
    loadBarTags();   // 话题栏的句数跟着改，新话题也立刻出现在上面
    // 2026-12-02：独立写作页发完自动回酒馆，跟 V2EX 发完回列表一样，别停在一张空表单上
    if (zmPath() === '/bar/new') navigate('/bar');
  } catch (e) { showToast(e.message, undefined, 'err'); }
  finally { btn.disabled = false; }
}

async function chatLike(id) {
  if (!state.user) { openAuth('login'); return; }
  try {
    const r = await fetch(`/api/bar/posts/${encodeURIComponent(id)}/like`, { method: 'POST' });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || '操作失败');
    const p = feedState.rows.find(x => x.kind === 'chat' && x.id === id);
    if (p && p.post) { p.post.likes = d.likes; p.post.liked = d.liked; }
    // 行首计数徽标和弹窗里的碰杯钮都是 [data-like]，一起对齐（数都包在 <b> 里）
    document.querySelectorAll(`.bar-row[data-id="${id}"] [data-like], #chatModalBody [data-like], #barPostView [data-like]`).forEach(btn => {
      btn.classList.toggle('is-on', !!d.liked);
      const b = btn.querySelector('b, .bp-rail-n');
      if (b) b.textContent = d.likes;
    });
    if (barPostActive() && chatModalData && chatModalData.id === id) {
      chatModalData.likes = d.likes; chatModalData.liked = d.liked;
      if (barPostRouteData) { barPostRouteData.likes = d.likes; barPostRouteData.liked = d.liked; }
    }
  } catch (e) { showToast(e.message, undefined, 'err'); }
}

// 追更 / 取消追更（11-17）：服务端回的是 publicIdea/publicBarPost，状态与人数只认它，
// 前端不在两个 tab 里各自加减；行卡片和弹窗里的同款按钮一起对齐。
async function toggleBarWatch(kind, id, btn) {
  if (!state.user) { rememberAuthIntent({ type: 'barWatch', kind: kind, id: id }); openAuth('login'); showToast('登录后自动帮你追更'); return; }
  // 登录后自动补做时没有按钮可传（btn=null）：状态以服务端回包为准刷所有同款按钮，btn 只负责忙碌锁
  if (btn && btn.dataset.busy === '1') return;
  if (btn) btn.dataset.busy = '1';
  const url = kind === 'idea'
    ? `/api/ideas/${encodeURIComponent(id)}/watch`
    : `/api/bar/posts/${encodeURIComponent(id)}/watch`;
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || '操作失败');
    const rowKind = kind === 'idea' ? 'idea' : 'chat';
    const row = feedState.rows.find(x => x.id === id && x.kind === rowKind);
    const item = row && (rowKind === 'idea' ? row.idea : row.post);
    if (item) { item.watching = d.watching; item.watchCount = d.watchCount; }
    if (kind === 'post' && chatModalId === id && chatModalData) {
      chatModalData.watching = d.watching; chatModalData.watchCount = d.watchCount;
    }
    document.querySelectorAll(`.bar-row[data-id="${id}"] [data-bar-watch], #chatModalBody [data-bar-watch], #barPostView [data-bar-watch]:not(.bp-rail-btn)`)
      .forEach(b => paintBarWatchBtn(b, d.watching, d.watchCount));
    document.querySelectorAll('#barPostView .bp-rail-btn[data-bp-watch]')
      .forEach(b => paintBarRailWatch(b, d.watching, d.watchCount));
    if (barPostActive() && barPostRouteData && barPostRouteData.id === id) {
      barPostRouteData.watching = d.watching;
      barPostRouteData.watchCount = d.watchCount;
      if (kind === 'post' && chatModalData) { chatModalData.watching = d.watching; chatModalData.watchCount = d.watchCount; }
    }
    showToast(d.watching ? '已追更，有新回应会通知你' : '已取消追更');
  } catch (e) {
    showToast(e.message || '网络不稳，稍后再试', undefined, 'err');
  } finally { if (btn) btn.dataset.busy = '0'; }
}

// 收藏 / 取消收藏帖子、想法（2026-12-01）：跟追更同款——状态与人数只认服务端回的 public*，
// 前台不各自加减；列表卡、弹窗、独立页三处的同款按钮一起 paint 对齐。
// 未登录先弹登录（收藏跟账号走，登录后才能进「我的收藏」找回）。
async function toggleBarFav(kind, id, btn) {
  if (!state.user) { rememberAuthIntent({ type: 'barFav', kind: kind, id: id }); openAuth('login'); showToast('登录后自动帮你收藏，收藏会跟着账号走'); return; }
  // 登录后自动补做时没有按钮可传（btn=null）：只认服务端回包刷所有同款按钮，btn 只负责忙碌锁
  if (btn && btn.dataset.busy === '1') return;
  if (btn) btn.dataset.busy = '1';
  const url = kind === 'idea'
    ? `/api/ideas/${encodeURIComponent(id)}/fav`
    : `/api/bar/posts/${encodeURIComponent(id)}/fav`;
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || '操作失败');
    const rowKind = kind === 'idea' ? 'idea' : 'chat';
    const row = feedState.rows.find(x => x.id === id && x.kind === rowKind);
    const item = row && (rowKind === 'idea' ? row.idea : row.post);
    if (item) { item.faved = d.faved; item.favCount = d.favCount; }
    if (kind === 'post' && chatModalId === id && chatModalData) {
      chatModalData.faved = d.faved; chatModalData.favCount = d.favCount;
    }
    document.querySelectorAll(`.bar-row[data-id="${id}"] [data-bar-fav], #chatModalBody [data-bar-fav], #barPostView [data-bar-fav], #authorPostsList .fav-post[data-id="${CSS.escape(String(id))}"] [data-bar-fav]`)
      .forEach(b => paintBarFavBtn(b, d.faved, d.favCount));
    // 「发布的帖子」tab 是公开列表，收藏态原地更新即可（不摘卡片），缓存也同步免得切回来变旧
    if (Array.isArray(authorTabState.posts)) {
      authorTabState.posts.forEach(x => {
        if (String(x && x.item && x.item.id) === String(id)) { x.item.faved = d.faved; x.item.favCount = d.favCount; }
      });
    }
    if (barPostActive() && barPostRouteData && barPostRouteData.id === id) {
      barPostRouteData.faved = d.faved;
      barPostRouteData.favCount = d.favCount;
      if (kind === 'post' && chatModalData) { chatModalData.faved = d.faved; chatModalData.favCount = d.favCount; }
      // 阅读页左栏是竖排图标按钮，结构跟列表卡不同，直接按最新状态重绘整条 rail 才不走样
      paintBarPostRail(barPostRouteData, barPostRouteKind);
    }
    // 主页帖子栏是按需缓存的，新收藏后标脏，下次切回去重新拉一份（12-02）
    if (d.faved && authorTabState.favPosts) authorTabState.favPosts = null;
    // 2026-12-02：收藏后给一颗能点的「去看看」——过去只有一句提示文字，站长截图反馈找不到入口
    showToast(d.faved ? '已收藏，可在「我的收藏」里找到' : '已取消收藏', undefined, undefined,
      d.faved ? { label: '去看看 ›', onClick: () => navigate('/favs?tab=posts') } : undefined);
    trackAction('post_fav', { on: d.faved ? '1' : '0' });
    // 取消收藏：两个收藏列表里的卡片都当场摘掉，别让取消的还挂着
    if (!d.faved) {
      if (favTab === 'posts') {
        document.querySelectorAll(`#favPanePosts .fav-post[data-id="${CSS.escape(String(id))}"]`).forEach(el => el.remove());
        paintFavPostsEmpty();
      }
      if (authorTabState.favPosts) {
        authorTabState.favPosts = authorTabState.favPosts.filter(x => String(x && x.item && x.item.id) !== String(id));
        document.querySelectorAll(`#authorFavPostsList .fav-post[data-id="${CSS.escape(String(id))}"]`).forEach(el => el.remove());
        const ac = $('authorFavPostsCount');
        if (ac) ac.textContent = authorTabState.favPosts.length ? `${authorTabState.favPosts.length} 条` : '';
      }
    }
  } catch (e) {
    showToast(e.message || '网络不稳，稍后再试', undefined, 'err');
  } finally { if (btn) btn.dataset.busy = '0'; }
}

// 发送锁（2026-11-20）：按住回车 / 疯狂连点会把一句「谢谢」变成二十条并发请求
// （pmwnjdmtlwyiw 实际发生，服务端全收）。模块级布尔锁 + disabled 提前到核验 await
// 之前，把整个异步流程包进 try/finally，任何出口都会解锁。
let chatReplySending = false;
async function sendChatReply(id, input, btn) {
  if (chatReplySending) return;
  const text = input.value.trim();
  if (!text) return;
  if (!state.user) { openAuth('login'); return; }
  chatReplySending = true;
  if (btn) btn.disabled = true;
  try {
    // 实名核验：回应也算一次发布，第二次起要验。绑定成功后重入，重入时 status.bound 已为 true 直接发送
    const ok = await ensurePhoneVerified(() => sendChatReply(id, input, btn), '发回应');
    if (!ok) return;
    const r = await fetch(`/api/bar/posts/${encodeURIComponent(id)}/reply`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text })
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || '回应没发出去');
    const row = feedState.rows.find(x => x.kind === 'chat' && x.id === id);
    if (row) row.post = d;
    // 回应奖励单价小（2 盏）不弹站内信，这里口头报一下到账；0 盏（额度用完/回自己）不念
    if (d.bonus > 0) showToast(`回应发出去了，+${d.bonus} 盏灯火到账`, undefined, 'ok');
    trackAction('bar_reply');
    reRenderFeedRow(id);
    // 弹窗开着的就是这条：刷新回应区，聚焦回输入框接着聊
    if (chatModalId === id) {
      chatModalData = d;
      renderChatPost();
      const inp = $('cpInput');
      if (inp) inp.focus();
    }
  } catch (e) { showToast(e.message, undefined, 'err'); }
  finally { chatReplySending = false; if (btn) btn.disabled = false; }
}

async function deleteChat(id) {
  if (!confirm('删掉自己说的这句？')) return;
  try {
    const r = await fetch(`/api/bar/posts/${encodeURIComponent(id)}`, { method: 'DELETE' });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || '删除失败');
    feedState.rows = feedState.rows.filter(x => x.id !== id);
    feedState.chatTotal = Math.max(0, feedState.chatTotal - 1);
    if (chatModalId === id) {   // 删的是详情页/弹窗里这条：退回列表再重画
      if (barPostActive()) backFromBarPost(); else closeChatPost();
    }
    renderFeed();
    loadBarTags();   // 删掉的那句可能是某个话题里唯一一条，话题栏得跟着退场
  } catch (e) { showToast(e.message, undefined, 'err'); }
}

// 编辑自己说的这句（2026-11-17）：正文换输入框就地改，保存走 PUT /api/bar/posts/:id。
// 只在弹窗里做——列表卡片本来就是两行截断的摘要，改完靠重画列表自然跟上。
function editChat(id) {
  if (chatModalId !== id) return;
  chatEditing = true;
  renderChatPost();
  const ta = $('cpEditInput');
  if (ta) {
    // 原文里有 #标签 也照样能改；focus 放末尾，别让光标跳回开头
    ta.focus();
    try { ta.setSelectionRange(ta.value.length, ta.value.length); } catch { /* 老环境无所谓 */ }
  }
}

function cancelChatEdit() {
  chatEditing = false;
  renderChatPost();
}

async function saveChatEdit(id) {
  const ta = $('cpEditInput');
  if (!ta) return;
  const titleEl = $('cpEditTitle');
  const title = titleEl ? titleEl.value.replace(/\s+/g, ' ').trim() : '';
  const text = ta.value.replace(/\s+/g, ' ').trim();
  if (!title) return showToast('标题不能为空', undefined, 'err');
  if (text.length < 2) return showToast('正文至少写两个字', undefined, 'err');
  const editBox = chatActiveBox();
  const btn = editBox && editBox.querySelector('[data-edit-save]');
  try {
    if (btn) btn.disabled = true;
    const r = await fetch(`/api/bar/posts/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, text })
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || '保存失败');
    chatEditing = false;
    const row = feedState.rows.find(x => x.kind === 'chat' && x.id === id);
    if (row) row.post = d;
    if (chatModalId === id) chatModalData = d;
    renderChatPost();
    renderFeed();
    loadBarTags();   // 正文里的 #话题 可能被改没 / 改出新话题，标签栏跟着走
    showToast('已保存', undefined, 'ok');
  } catch (e) {
    showToast(e.message, undefined, 'err');
    if (btn) btn.disabled = false;
  }
}

// ---------- 统一发布入口：一颗加号，四条出路（2026-11-12） ----------
// 头部（PC / 平板）和手机底部 Tab 中间是同一个按钮、同一份 #pubMenu，打开/收起只维护一处状态。
// 四条路都不新开业务：提交作品 = 原来的投稿弹窗；提想法 / 随便聊 = 酒馆那个发布框的两种模式；
// 企业产品入驻 = /publish?kind=enterprise（与普通作品共用发布页）。这里只做入口收口。
// 企业这条按「产品 / 合作」说：菜单上不出现刊例、广告位字样，纯广告招商仍只在页脚「投放合作」和 /ads。
let pubMenuOpen = false;

function setPubMenu(open) {
  const menu = $('pubMenu');
  if (!menu) return;
  const mask = $('pubMask');
  pubMenuOpen = !!open;
  menu.hidden = !pubMenuOpen;
  if (mask) mask.hidden = !pubMenuOpen;
  [$('pubBtn'), $('tabPub')].forEach(b => {
    if (!b) return;
    b.classList.toggle('is-open', pubMenuOpen);
    b.setAttribute('aria-expanded', pubMenuOpen ? 'true' : 'false');
  });
}

// 去酒馆写点什么：已经在酒馆就地切模式（不重载列表、不丢滚动位置），否则跳过去带一个 compose 参数，
// 由 route 里的 /bar 分支落地后切模式 + 聚焦（见 route）。
function goCompose(mode) {
  const m = mode === 'chat' ? 'chat' : 'want';
  if (zmPath() === '/bar') {
    setBarCompose(m);
    focusBarComposer();
  } else {
    navigate('/bar?compose=' + m);
  }
}

// 滚到发布框并把光标放进对应输入框：从菜单点进来的人下一步就是打字，
// 别让他自己再找一次框（手机上发布框排在「热门 / 书架」后面，往往在一屏之外）。
// 必须等第一屏列表回来再滚：数据没到时发布框还挂在页顶，量出来的位置是错的（实测会滚到 0）。
function focusBarComposer() {
  setTimeout(() => {
    const wrap = document.querySelector('.cmp-wrap');
    if (!wrap) return;
    const input = barTopic === '找工具' ? $('wishInput') : $('chatInput');
    try { wrap.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch { wrap.scrollIntoView(); }
    // 移动端软键盘弹出会抢焦点，等滚动坐稳再 focus；preventScroll 免得把刚滚好的位置又甩走
    if (input) setTimeout(() => { try { input.focus({ preventScroll: true }); } catch { input.focus(); } }, 320);
  }, 380);
}

function setupPublishMenu() {
  const menu = $('pubMenu');
  if (!menu) return;
  const toggle = () => setPubMenu(!pubMenuOpen);
  [$('pubBtn'), $('tabPub')].forEach(b => {
    if (b) b.addEventListener('click', e => { e.stopPropagation(); toggle(); });
  });
  if ($('pubMask')) $('pubMask').addEventListener('click', () => setPubMenu(false));
  // 菜单项点完就收起：投稿那条走它自己原来的 onclick（本监听在冒泡阶段，不拦它）
  menu.addEventListener('click', e => {
    const item = e.target.closest('.pub-item');
    if (!item) return;
    setPubMenu(false);
    const mode = item.dataset.pub;
    // 找工具（2026-11-19 站长定）：不再直接跳酒馆发布框，先弹「找找」——
    // 说一句话撞一下真实作品；撞不中再给「去酒馆许个愿」的出口（fbWishAct），
    // 原来一键直达想法池的路径没丢，只是挪到了找找的兜底里。
    if (mode === 'want') { e.preventDefault(); openFindBot(); }
    if (mode === 'chat') { e.preventDefault(); goCompose(mode); }
    // 推荐自己的作品：和头像菜单里的 promoBtn 同一条链路（openRedeem：直接进 /promote，未登录也能先看效果）
    if (mode === 'promo') { e.preventDefault(); openRedeem(); }
  });
  // 点空白 / 按 Esc 收起。用 closest 判断，点菜单内部不误关
  document.addEventListener('click', e => {
    if (!pubMenuOpen) return;
    if (e.target.closest('#pubMenu') || e.target.closest('#pubBtn') || e.target.closest('#tabPub')) return;
    setPubMenu(false);
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && pubMenuOpen) setPubMenu(false); });
  // 视口一变（手机横竖屏、PC 缩放）菜单的定位前提就变了，直接收起最省事
  window.addEventListener('resize', () => { if (pubMenuOpen) setPubMenu(false); });
}

// 发布按钮归位到账户区（2026-12-03 站长定：中/EN 胶囊右边、铃铛左边）。
// 上次翻车教训：归位挂在「首次交互才唤醒」的 ensureInteractiveSetups() 上，
// 于是加载时按钮在最右、点一下突然跳中间——站长称「躲猫猫」。这次改成账户区每次重绘都立刻归位：
// renderAuthBox() 末尾直接调 mountPubIntoAuth()（首绘快照 restoreMeSnapshot 也走它），
// 用户在第一帧看到的就是最终位置，不存在「跳一下」。
// 两块容身之处：
//   PC/平板 —— #authBox 内，胶囊右边（胶囊由独立 i18n.js 挂，锚点已同步改成插发布按钮前）；
//   ≤640px —— .header-inner 里 authBox 之后原位（此时账户区 display:none，手机菜单住在 #pubWrap 里，不能跟着藏）。
// 节点必须闭包持有：renderAuthBox() 整块 innerHTML 重写会把 #pubWrap 冲出 DOM，$('pubWrap') 再也查不到。
let pubWrapEl = null;
function mountPubIntoAuth() {
  const wrap = pubWrapEl || $('pubWrap');
  if (wrap) pubWrapEl = wrap;          // 记住节点，重绘后靠它归位
  const auth = $('authBox');
  if (!wrap || !auth) return;
  if (window.matchMedia('(max-width: 640px)').matches) {
    const header = auth.parentNode;   // .header-inner
    if (wrap.parentNode === header && wrap.previousElementSibling === auth) return;
    if (header) header.insertBefore(wrap, auth.nextSibling);
    return;
  }
  // 目标顺序：中/EN 胶囊 → 发布 → 铃铛 → 签到/灯火 → 头像（02-auth.js 的注释同口径）
  const pill = $('zmLangSwitch');
  const bell = auth.querySelector('.notice-entry, #noticeBtn');
  if (!bell && !pill) {
    // 2026-12-09 修初始化竞态：游客态账户区只有「登录 / 注册」，没有铃铛和语言胶囊。
    // 原先这里直接 return，若 pubWrap 刚被 renderAuthBox 的 innerHTML 冲出文档，就会永久
    // 脱离 DOM——随后 setupUploadForm 的 $('openUpload') 为 null，整条详情初始化中断。
    // 游客态也把发布按钮插回账户区首位；等登录态重绘，下面会再按正式顺序归位。
    if (wrap.parentNode !== auth) auth.insertBefore(wrap, auth.firstChild);
    return;
  }
  const anchorAfterPill = (pill && pill.parentNode === auth) ? pill.nextSibling : null;
  const ref = anchorAfterPill || bell;
  if (wrap.parentNode === auth && (anchorAfterPill ? wrap.previousElementSibling === pill : wrap.nextElementSibling === bell)) return;
  auth.insertBefore(wrap, ref);
}

// 统一发布器（2026-11-14 主题化）：一个输入窗口 + 一行主题，不再有「提想法 / 随便聊」两个模式。
// 选「找工具」走想法池（能认领、有「N 人想要」），其余主题走散座，主题随帖子落库（post.topic）。
// 数据仍然分表：想法池的「N 人想要」不能被闲聊稀释，只是入口收成一个框 + 一个主题。
const BAR_TOPICS = ['闲聊', '安利', '找工具', '分享', '创作者故事'];
const BAR_TOPIC_DEFAULT = '闲聊';
const BAR_TOPIC_MAX = 5;   // 自建主题上限（2026-11-27 站长：4 放不下「创作者故事」这类词，放宽到 5），跟服务端 normalizeBarTopic 同口径
let barTopic = BAR_TOPIC_DEFAULT;
// 发布器展开/收起回调由 setupBarComposer 注册（11-17 收缩版），切主题时也要跟着判一次
let cmpSyncOpenFn = null;
// 图文帖附件：图片先经 /api/uploads/intro 换成站内地址，发布成功才随正文一起落库。
// 主题切来切去附件不丢——发布器本来就是同一个，只在真正发出去后清空。
let barAttachments = [];
const BAR_MEDIA_MAX = 4;

// 自建主题只收字和数字：空格、#、标点一律剔掉（用户打了「找 工具」也算同一个）
function barTopicClean(v) {
  return String(v || '').replace(/[#\s]/g, '').replace(/[^\p{L}\p{N}]/gu, '').slice(0, BAR_TOPIC_MAX);
}

function setBarTopic(topic, opts = {}) {
  const t = barTopicClean(topic);
  barTopic = t || BAR_TOPIC_DEFAULT;
  const isWant = barTopic === '找工具';
  const want = document.querySelector('.cmp-want'), chat = document.querySelector('.cmp-chat');
  if (!want || !chat) return;
  want.hidden = !isWant;
  chat.hidden = isWant;
  // 固定五档 + 自建那一枚：自建主题就挂在 #cmpTopicCustom 上，不动态增删节点
  const custom = $('cmpTopicCustom');
  const isCustom = !BAR_TOPICS.includes(barTopic);
  if (custom) {
    custom.hidden = !isCustom;
    custom.dataset.topic = isCustom ? barTopic : '';
    custom.textContent = isCustom ? barTopic : '';
  }
  document.querySelectorAll('#cmpTopics .cmp-topic').forEach(b => {
    const on = !b.hidden && !!b.dataset.topic && b.dataset.topic === barTopic;
    b.classList.toggle('is-on', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  const note = $('cmpNote');
  if (note) {
    note.textContent = isWant
      ? '找工具会被创作者看到，可以点「我来实现」'
      : '写 #话题 能归到一起 · 自己的帖子随时能删';
  }
  if (!opts.silent) { try { localStorage.setItem('dm_bar_topic', barTopic); } catch { /* 隐私模式 */ } }
  if (cmpSyncOpenFn) cmpSyncOpenFn();
}

// 自建主题的输入态：＋自建 就地展开成 5 字输入框，回车确认、Esc 取消、失焦有内容就确认
function openTopicInput() {
  const input = $('cmpTopicInput'), add = $('cmpTopicAdd');
  if (!input || !add) return;
  input.value = BAR_TOPICS.includes(barTopic) ? '' : barTopic;
  input.hidden = false;
  add.hidden = true;
  add.setAttribute('aria-expanded', 'true');
  try { input.focus({ preventScroll: true }); } catch { input.focus(); }
}
function closeTopicInput() {
  const input = $('cmpTopicInput'), add = $('cmpTopicAdd');
  if (input) { input.hidden = true; input.value = ''; }
  if (add) { add.hidden = false; add.setAttribute('aria-expanded', 'false'); }
}
function commitTopicInput() {
  const input = $('cmpTopicInput');
  const t = barTopicClean(input ? input.value : '');
  if (!t) { closeTopicInput(); return; }
  setBarTopic(t);
  closeTopicInput();
}

// 旧名兼容：?compose=want|chat 与发布菜单的 data-pub 还按老词传，内部映射成主题
function setBarCompose(mode) {
  setBarTopic(mode === 'chat' ? '闲聊' : '找工具');
}

// 「随便聊」输入框的绑定（列表交互都在 wishList 的容器代理里，见 setupWish）
// 关联作品联想：打字查 /api/works?q=，点词条回填 /w/ 链接——服务端解析 workRef
// 链接优先、按名字是精确匹配的兜底，联想选中走链接最稳，不怕重名。
let refSuggestSeq = 0;
let refSuggestTimer = 0;
function refSuggestClose() {
  const p = $('refSuggest');
  if (p) { p.hidden = true; p.innerHTML = ''; }
}
function refSuggestQuery(q) {
  const panel = $('refSuggest');
  if (!panel) return;
  const seq = ++refSuggestSeq;
  fetch('/api/works?q=' + encodeURIComponent(q) + '&pageSize=6', { cache: 'no-store' })
    .then(r => r.json())
    .then(d => {
      if (seq !== refSuggestSeq) return;   // 过期请求：字可能已经改了，别拿旧结果盖新的
      const items = Array.isArray(d.items) ? d.items : [];
      if (!items.length) {
        panel.innerHTML = '<div class="rs-none">没找到叫这个的作品，可以直接粘贴作品页链接</div>';
        panel.hidden = false;
        return;
      }
      panel.innerHTML = items.map(w => {
        const an = (w.anonymous ? '匿名' : (w.authorName || w.author || ''));
        return `<button type="button" class="rs-item" data-wid="${encodeURIComponent(w.id)}"
          data-wtitle="${escapeHtml(w.title || '')}"
          title="选这件关联到帖子上"><b>${escapeHtml(w.title || '')}</b>${an ? `<i>${escapeHtml(an)}</i>` : ''}</button>`;
      }).join('');
      panel.hidden = false;
    })
    .catch(() => { if (seq === refSuggestSeq) refSuggestClose(); });
}

// 关联作品的选中态：输入框收起，换成一行「🔗《作品名》✕」——裸的 /w/xxx 链接留着没人看得懂。
// chatWorkRef 输入框仍是唯一事实源（提交照旧读它），chip 只是外皮。
function chatRefShowChip(title) {
  const ref = $('chatWorkRef'), chip = $('chatRefChip'), name = $('chatRefChipName'), btn = $('chatRefBtn');
  if (!ref || !chip || !name) return;
  name.textContent = title ? `《${title}》` : ref.value;
  chip.hidden = false;
  ref.hidden = true;
  if (btn) btn.hidden = true;
  refSuggestClose();
}
function chatRefReset(collapse) {
  const ref = $('chatWorkRef'), chip = $('chatRefChip'), btn = $('chatRefBtn');
  if (!ref) return;
  ref.value = '';
  ref.hidden = !!collapse;
  if (chip) chip.hidden = true;
  if (btn) btn.hidden = false;
  refSuggestClose();
}
// 2026-12-02：把唯一一份发布卡在右栏与 /bar/new 之间搬家。
// 不复制 DOM 是为了保住 setupBarComposer 绑过的事件、正在写的草稿、已选的主题和附件；
// route() 每次切页都调一次，离开写作页时它自己回右栏 dock。
function syncBarComposeCard(onNewPage) {
  const card = $('cmpCard'), dock = $('cmpCardDock'), slot = $('cmpCardSlot');
  const hint = $('cmpRailHint');
  if (!card || !dock || !slot) return;
  const host = onNewPage ? slot : dock;
  if (card.parentNode !== host) host.appendChild(card);
  if (hint) hint.hidden = !onNewPage;
}

function setupBarComposer() {
  $('chatSend').onclick = () => submitChat();
  $('chatInput').addEventListener('input', updateChatCount);
  $('chatInput').addEventListener('input', updateChatTagHint);
  $('chatInput').addEventListener('keydown', e => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) submitChat();
  });
  // 11-17 发布器收缩版：平时一小条，点进正文（或已有内容/挂着关联作品/展开了关联输入）才展开成大框。
  // blur 延 200ms 再判——关联输入框的 blur 自己 180ms 后才收，得排在它后面看最终状态
  const cmpWrap = $('chatInput').closest('.cmp-wrap');
  function cmpSyncOpen() {
    if (!cmpWrap) return;
    const chat = $('chatInput'), title = $('chatTitle'), ref = $('chatWorkRef'), chip = $('chatRefChip');
    const wish = $('wishInput'), detail = $('wishDetail');
    const hasMedia = barAttachments.length > 0;
    // 「找工具」时闲聊表单是隐藏的，但想法输入 / 附件仍要把发布器撑开
    const chatActive = !!chat.offsetParent && (document.activeElement === chat || document.activeElement === title
      || (ref && (document.activeElement === ref || (!ref.hidden && ref.value)))
      || !!chat.value.trim()
      || !!(chip && !chip.hidden));
    const wishActive = !!wish && !!wish.offsetParent && (document.activeElement === wish || document.activeElement === detail
      || !!wish.value.trim() || !!(detail && detail.value.trim()));
    const on = chatActive || wishActive || hasMedia;
    cmpWrap.classList.toggle('cmp-open', on);
    const media = $('cmpMedia');
    if (media) media.hidden = !hasMedia && !on;
  }
  $('chatInput').addEventListener('focus', cmpSyncOpen);
  $('chatInput').addEventListener('blur', () => setTimeout(cmpSyncOpen, 200));
  $('chatInput').addEventListener('input', cmpSyncOpen);
  const titleInput = $('chatTitle');
  if (titleInput) {
    titleInput.addEventListener('focus', cmpSyncOpen);
    titleInput.addEventListener('blur', () => setTimeout(cmpSyncOpen, 200));
    titleInput.addEventListener('input', cmpSyncOpen);
  }
  const cmpRef = $('chatWorkRef');
  if (cmpRef) {
    cmpRef.addEventListener('focus', cmpSyncOpen);
    cmpRef.addEventListener('blur', () => setTimeout(cmpSyncOpen, 200));
    cmpRef.addEventListener('input', cmpSyncOpen);
  }
  cmpSyncOpen();
  cmpSyncOpenFn = cmpSyncOpen;
  // 图文帖：选图 / 粘贴截图都走同一条上传链，✕ 摘掉某张；切主题时附件不丢
  const mediaBtn = $('cmpMediaAdd'), mediaInput = $('cmpMediaInput'), mediaList = $('cmpMediaList');
  if (mediaBtn && mediaInput) {
    mediaBtn.onclick = () => {
      if (!state.user) { showToast('登录后才能在酒馆发图', undefined, 'err'); openAuth('login'); return; }
      mediaInput.click();
    };
    mediaInput.onchange = () => { barMediaUpload(mediaInput.files); mediaInput.value = ''; };
  }
  if (mediaList) {
    mediaList.onclick = e => {
      const b = e.target.closest('[data-media-del]');
      if (!b) return;
      e.stopPropagation();
      const i = parseInt(b.dataset.mediaDel, 10);
      if (i >= 0 && i < barAttachments.length) barAttachments.splice(i, 1);
      barMediaRender();
    };
  }
  // 只在酒馆几个输入框里粘图才接管，别抢投稿表单的粘贴传图
  document.addEventListener('paste', e => {
    const a = document.activeElement;
    if (!a || !['chatInput', 'wishInput', 'wishDetail'].includes(a.id)) return;
    const items = Array.from((e.clipboardData && e.clipboardData.items) || []);
    const files = items.filter(x => x.kind === 'file').map(x => x.getAsFile()).filter(Boolean);
    if (!files.length) return;
    e.preventDefault();
    barMediaUpload(files);
  });
  barMediaRender();
  // 「＋ 话题」：不要求用户先学会语法，插一对 # 光标放中间；选中文字就直接裹上
  if ($('chatTagBtn')) $('chatTagBtn').onclick = insertChatTag;
  // 关联作品：平时收起（foot 上一个「🔗 关联作品」小按钮），点了才展开输入。
  // 打字 280ms 防抖联想；粘了 /w/ 链接就拉作品名，把输入框换成「🔗《作品名》✕」chip。
  const refInput = $('chatWorkRef');
  let refLinkTimer = 0, refLinkId = '';
  if (refInput) {
    refInput.addEventListener('input', () => {
      const q = refInput.value.trim();
      clearTimeout(refSuggestTimer);
      clearTimeout(refLinkTimer);
      const m = q.match(/\/w\/([A-Za-z0-9_-]+)/);
      if (!q) { refSuggestSeq++; refSuggestClose(); return; }
      if (m) {
        // 完整链接已经写明白，不弹联想菜单；静默拉一次作品名换 chip 显示。
        // 同一个 id 只拉一次，拉不到（下架/链接残缺）就留着原样，提交时服务端会给明确报错
        refSuggestSeq++; refSuggestClose();
        if (m[1] !== refLinkId) {
          refLinkTimer = setTimeout(() => {
            fetch('/api/works/' + encodeURIComponent(m[1]) + '?nopv=1', { cache: 'no-store' })
              .then(r => r.json())
              .then(w => { if (!w.error && w.id === m[1]) { refLinkId = m[1]; chatRefShowChip(w.title); } })
              .catch(() => { /* 拉不到就留着链接原样 */ });
          }, 350);
        }
        return;
      }
      refLinkId = '';
      refSuggestTimer = setTimeout(() => refSuggestQuery(q), 280);
    });
    refInput.addEventListener('blur', () => setTimeout(() => {
      refSuggestClose();
      // 展开着却一个字没写就走神了：收回去，别让选填框一直杵在正文下面
      if (refInput && !refInput.value && !refInput.hidden) {
        refInput.hidden = true;
        if ($('chatRefBtn')) $('chatRefBtn').hidden = false;
      }
    }, 180));
    refInput.addEventListener('keydown', e => {
      if (e.key === 'Escape') { refSuggestSeq++; refSuggestClose(); }
    });
  }
  // 「🔗 关联作品」：展开输入框（空着失焦会自己收回去，见 blur）
  const refBtn = $('chatRefBtn');
  if (refBtn) refBtn.onclick = () => {
    if (!refInput) return;
    refInput.hidden = false;
    try { refInput.focus({ preventScroll: true }); } catch { refInput.focus(); }
  };
  // chip 上的 ✕：清空关联、收回输入框回到收起态
  const chipDel = $('chatRefChipDel');
  if (chipDel) chipDel.onclick = () => { chatRefReset(true); cmpSyncOpen(); };
  // 联想面板用 mousedown 选词：先 preventDefault 留住输入框焦点，blur 不触发，选中不闪
  const rsPanel = $('refSuggest');
  if (rsPanel) rsPanel.addEventListener('mousedown', e => {
    const b = e.target.closest('.rs-item');
    if (!b) return;
    e.preventDefault();
    const ref = $('chatWorkRef');
    if (ref) ref.value = '/w/' + b.dataset.wid;
    chatRefShowChip(b.dataset.wtitle || '');
  });
}

// 楼层深链定位：从「本周热门」闲聊卡或 /bar?p=帖子id 进来时用（2026-11-13 起改为弹窗）。
// 帖子不在时间线里（首屏装不下的老帖子）就向接口点名要这一条、插回时间线，
// 然后直接弹帖子弹窗——深链不能只对前 15 条有效；已删/隐藏的帖子安静失败，不为死链折腾页面。
async function focusChatPost(id) {
  if (!id) return;
  if (!feedState.rows.some(x => x.kind === 'chat' && x.id === id)) {
    try {
      const r = await fetch('/api/bar/posts?id=' + encodeURIComponent(id), { cache: 'no-store' });
      const d = await r.json();
      if (r.ok && Array.isArray(d.items) && d.items[0] && !feedState.rows.some(x => x.id === id)) {
        const post = d.items[0];
        // 深链要的那楼可能比已加载的都老：按时间插回它该在的位置（服务端这条流的排序口径：时间倒序 + id 倒序）
        feedState.rows.push({ kind: 'chat', at: post.createdAt, id: post.id, post });
        feedState.rows.sort((a, b) => (new Date(b.at || 0) - new Date(a.at || 0)) ||
          (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
        renderFeed();
      }
    } catch { /* 拉不到就当没有 */ }
  }
  openChatPost(id);
}

// ---------- 闲聊帖子弹窗（2026-11-13）：正文从「一行截断」的列表里解放出来 ----------
// 列表只留一行摘要（两行截断），全文、全部回应、回应输入框都在弹窗里；分享链接仍指向 ?p=。
let chatModalId = '';
let chatModalData = null;
// 编辑态（2026-11-17）：只在弹窗里改自己的正文，进编辑态把 <p class="cp-text"> 换成输入框
let chatEditing = false;

function chatPostById(id) {
  const hit = feedState.rows.find(x => x.kind === 'chat' && x.id === id);
  return hit && hit.post ? hit.post : null;
}

// 11-17：回应改成作品评论同款楼层——头像 + @昵称 + 作者角标 + 时间 + 回复，正文另起一行。
// 酒馆回应是平铺的（没有楼中楼接口），「回复」= 把 @昵称 填进输入框，能接上话但不假装嵌套楼层。
function chatRepliesHtml(p) {
  const list = (p && p.replies) || [];
  // 计数用服务端的 replyCount（真实总条数）：replies 数组被服务端截到最后 20 条，
  // 用数组长度会把「回应 (37)」显示成「回应 (20)」（2026-11-20 修）
  const total = (p && typeof p.replyCount === 'number') ? p.replyCount : list.length;
  const head = `<div class="comments-head cp-replies-head">回应 <span>${total ? `(${total})` : ''}</span></div>`;
  if (!list.length) return head + '<div class="comment-empty">还没有回应——下面那句可以是你的</div>';
  return head + list.map(r => `<div class="comment-item" data-id="${escapeHtml(r.id)}">
      ${avaHtml(r.author, r.avatar, 'comment-avatar', false, r.username || r.author)}
      <div class="comment-body">
        <div class="comment-meta">
          <b>${brAuthorHtml(r.username, r.author)}</b>${r.isAuthor ? '<span class="cmt-badge author">作者</span>' : ''}
          <span>${formatDate(r.at)}</span>
          <span class="comment-acts">
            <button type="button" class="comment-reply" data-mention="${escapeHtml(r.author)}">回复</button>
          </span>
        </div>
        <div class="comment-text">${escapeHtml(r.text)}</div>
      </div>
    </div>`).join('');
}

// ---------- 造梦酒馆 · 帖子独立阅读页（2026-11-30）----------
// 想法和闲聊不再弹窗：统一走 /bar/:id，服务端出 SEO 骨架，前端拉 /api/bar/item/:id。
// 三栏布局照截图的阅读页来：左侧竖排互动、中间正文、右侧作者卡。
let barPostRouteId = '';
let barPostRouteKind = '';
let barPostRouteData = null;

// 2026-12-12：barPostActive 已挪到 01-core（route() 无条件要用，分包里会 not defined）
function chatActiveBox() { return barPostActive() ? $('bpBody') : $('chatModalBody'); }

function bpTitle(kind, item) {
  const s = kind === 'idea' ? (item.title || '一条想法') : barPostTitle(item);
  return s.length > 28 ? s.slice(0, 28) + '…' : (s || '一条闲聊');
}

// 想法和闲聊分两张表，id 不同源。两个单条接口线上早就有，dev 只读模式把 /api/* 转给线上时也能用；
// 串行试一遍即可，不依赖这次新增的合流接口（那个只在非转发环境里生效）。
async function fetchBarPostItem(id) {
  const enc = encodeURIComponent(id);
  try {
    const ir = await fetch('/api/ideas/' + enc, { cache: 'no-store' });
    if (ir.ok) return { kind: 'idea', item: await ir.json() };
  } catch { /* 换下一个接口 */ }
  const cr = await fetch('/api/bar/posts?id=' + enc, { cache: 'no-store' });
  if (cr.ok) {
    const d = await cr.json();
    if (Array.isArray(d.items) && d.items.length) return { kind: 'chat', item: d.items[0] };
  }
  throw new Error('帖子不存在或已下架');
}

// 只有真正点开详情才计一次访问（2026-12-08）；列表/收藏/后台读取都不调这里。
// 服务端 3s 合并落盘，这里失败就安静跳过，不让一个统计请求挡住帖子正文。
async function bumpBarPostViews(id, item) {
  try {
    const r = await fetch('/api/bar/posts/' + encodeURIComponent(id) + '/view', {
      method: 'POST', credentials: 'same-origin'
    });
    if (!r.ok) return;
    const d = await r.json();
    const n = Number(d.views);
    if (!Number.isFinite(n)) return;
    item.views = n;
    const row = feedState.rows.find(x => x.kind === 'chat' && x.id === id);
    if (row && row.post) row.post.views = n;
    const stat = document.querySelector(`.bar-row[data-type="chat"][data-id="${CSS.escape(String(id))}"] .br-stat-views`);
    if (stat) stat.outerHTML = barViewsHtml({ views: n });
  } catch { /* 统计失败不影响阅读 */ }
}

async function openBarPostRoute(id, push = false) {
  const body = $('bpBody');
  if (!body) return;
  // 2026-12-17 站长反馈从首页「酒馆最热」卡片切进来点「追更」没反应：这一支直调
  // openBarPostRoute、绕过 route()，setupWish() 没跑过 → bpRail / bpBody 的点击委托
  // 根本没绑上（刷新走 route() 的 isBarPost 分支才绑）。setupWish 自带 _init 幂等，
  // 挪进入口，任何路径进来都先把委托绑齐。
  setupWish();
  if (push) {
    sessionStorage.setItem('dmBarPostFrom', JSON.stringify({
      path: location.pathname, search: location.search, y: window.scrollY
    }));
    history.pushState({}, '', zmUrl('/bar/' + encodeURIComponent(id)));
    // 12-10 站长截图「从首页酒馆最热点帖子卡在正在打开帖子…」：这一支是首页右栏
    // 直接调 openBarPostRoute(id,true)、绕过 route() 的，on-bar-post 一直没加上，
    // barPostActive() 为假 → renderChatPost() 把正文画进隐藏的 chatModalBody，
    // 可见的 bpBody 永远停在 loading。这里补上 class，让正文画回独立页容器。
    document.body.classList.add('on-bar-post');
  }
  skipNextListReload = true;   // 退回 /bar 时列表原样留着，别重新拉一遍
  // 从酒馆列表点进来时浏览器还停在原来的滚动位置，帖子会被顶到屏幕中间甚至页脚。
  // 只有「真正进入一篇帖子」才回顶部；同帖刷新（点赞/想要后重绘）保持原位置。
  const samePost = barPostActive() && barPostRouteId === id;
  showView('barPostView');
  if (!samePost) window.scrollTo(0, 0);
  body.innerHTML = '<div class="bp-loading">正在打开帖子…</div>';
  if ($('bpRail')) $('bpRail').innerHTML = '';
  if ($('bpAside')) $('bpAside').innerHTML = '';
  try {
    const d = await fetchBarPostItem(id);
    // 12-08：详情先记一次访问再画左栏，用户当场就能看到新的次数；失败也不影响正文
    if (d.kind === 'chat') await bumpBarPostViews(id, d.item);
    barPostRouteId = id;
    barPostRouteKind = d.kind;
    barPostRouteData = d.item;
    if (d.kind === 'idea') {
      body.classList.remove('is-split');   // 想法详情还是整张卡，别带上闲聊的分卡标记
      ideaDetailId = id;
      ideaDetailData = d.item;
      body.innerHTML = ideaDetailHtml(d.item);
      syncIdeaKind();
      loadIdeaDiscussions();
    } else {
      body.classList.add('is-split');      // 12-01 站长截图：回应区跟正文分家，各画各的卡
      chatModalId = id;
      chatModalData = d.item;
      chatEditing = false;
      renderChatPost();
    }
    paintBarPostRail(d.item, d.kind);
    paintBarPostAside(d.item, d.kind);
    if ($('bpCrumb')) $('bpCrumb').textContent = d.kind === 'idea' ? '想法详情' : '闲聊详情';
    setTitle(bpTitle(d.kind, d.item) + ' - 造梦酒馆');
  } catch (err) {
    body.innerHTML = '<div class="bp-empty">' + escapeHtml(err.message || '加载失败') + '</div>';
  }
}

function paintBarPostRail(item, kind) {
  const box = $('bpRail');
  if (!box) return;
  const id = escapeHtml(item.id);
  const isIdea = kind === 'idea';
  const liked = isIdea ? item.wanted : item.liked;
  const count = isIdea ? (item.wants || 0) : barPostViewsOf(item);
  // 2026-12-08：闲聊左栏的碰杯换成访问次数（只读）；想法仍是「想要」按钮，两套口径别混。
  // 2026-12-01 站长截图「回应按钮只剩文字」：ic('comment') 在 icons.js 里没有这个 key，
  // icon() 未命中返回空串，图标位就瘪了；改用散座评论同款的 chat（19251 行同款）。
  // 同日站长给了 lucide message-square，点名把「回应」这一格换成这支方形气泡；
  // 只换左栏这一颗，列表「看回应」和站内评论计数仍用 chat，避免顺手改了口径外的图标。
  box.innerHTML = `
    ${isIdea
      ? `<button type="button" class="bp-rail-btn${liked ? ' is-on' : ''}" data-bp-want="${id}" title="想要的人越多，越容易被做出来">
      <span class="bp-rail-ico">${ic('thumb', 18)}</span>
      <span class="bp-rail-n">${count}</span><span class="bp-rail-t">想要</span>
    </button>`
      : `<div class="bp-rail-btn bp-rail-static" role="img" aria-label="已访问 ${count} 次" title="这条帖子被打开过 ${count} 次">
      <span class="bp-rail-ico">${ic('eye', 18)}</span>
      <span class="bp-rail-n">${count}</span><span class="bp-rail-t">访问</span>
    </div>`}
    <button type="button" class="bp-rail-btn" data-bp-focus title="跳到回应区">
      <span class="bp-rail-ico">${ic('reply', 18)}</span><span class="bp-rail-t">回应</span>
    </button>
    <button type="button" class="bp-rail-btn" data-bp-watch title="追更这一帖">
      <span class="bp-rail-ico">${ic('bell', 18)}</span><span class="bp-rail-t">追更</span>
    </button>
    <button type="button" class="bp-rail-btn${item.faved ? ' is-on' : ''}" data-bp-fav="${isIdea ? 'idea' : 'post'}" data-bp-fav-id="${id}" title="${item.faved ? '已收藏，再点一次取消' : '收藏这条帖子，之后在「我的收藏」里找'}">
      <span class="bp-rail-ico">${ic(item.faved ? 'fav' : 'star', 18)}</span><span class="bp-rail-t">${item.faved ? '已收藏' : '收藏'}</span>
    </button>
    <button type="button" class="bp-rail-btn" data-bp-share title="复制这条帖子的链接">
      <span class="bp-rail-ico">${ic('link', 18)}</span><span class="bp-rail-t">分享</span>
    </button>
    <button type="button" class="bp-rail-btn" data-bp-report title="举报">
      <span class="bp-rail-ico">${ic('flag', 18)}</span><span class="bp-rail-t">举报</span>
    </button>`;
  const watchBtn = box.querySelector('[data-bp-watch]');
  if (watchBtn) {
    watchBtn.dataset.barWatch = isIdea ? 'idea' : 'post';
    watchBtn.dataset.barWatchId = item.id;
    watchBtn.classList.toggle('is-on', !!item.watching);
    if (item.watchCount) {
      const n = document.createElement('span');
      n.className = 'bp-rail-n';
      n.textContent = item.watchCount;
      watchBtn.appendChild(n);
    }
  }
  // 阅读增强（2026-12-09）：字号/目录/沉浸工具条。放在 rail 每次重建的末尾，
  // 首绘和收藏后重绘（上方 1032 行）都会走到；rdEnhance 幂等，先删旧 tool 再注入。
  // 正文此时已画完，目录扫得到小标题。
  rdEnhance('#bpRail', '#bpBody', 'bar');
}

function paintBarPostAside(item, kind) {
  const box = $('bpAside');
  if (!box) return;
  const author = item.author || '匿名';
  const avatar = item.authorAvatar || '';
  const ref = item.authorRef || '';
  const followRef = item.authorId || ref;
  const canFollow = !!followRef && !item.mine;
  const href = ref ? '/u/' + encodeURIComponent(ref) : '';
  const when = item.createdAt ? wishWhen(item.createdAt) : '';
  box.innerHTML = `
    <div class="bp-card bp-author-card">
      <h3>关于作者</h3>
      <div class="bp-author-row">
        ${href ? `<a class="bp-author-ava" href="${href}">` : '<span class="bp-author-ava">'}
          ${avatar ? `<img src="${escapeHtml(avatar)}" alt="">` : escapeHtml(author).slice(0, 1)}
        ${href ? '</a>' : '</span>'}
        <div class="bp-author-meta">
          ${href ? `<a href="${href}">${brAuthorHtml(ref, author)}</a>` : `<b>${escapeHtml(author)}</b>`}
          <span>${when ? escapeHtml(when) + '发布' : '造梦酒馆'}</span>
        </div>
      </div>
      <p class="bp-author-bio">在造梦酒馆分享想法与作品。点作者名看看 TA 还做过什么。</p>
      <div class="bp-author-acts">${canFollow ? '<button type="button" class="bp-author-follow" data-bp-follow title="关注后，楼主发新作品会在站内消息里提醒你"><i class="ico" data-ico="plus"></i> 关注楼主</button>' : ''}${barWatchBtn(kind === 'idea' ? 'idea' : 'post', item.id, item.watching, item.watchCount, false)}</div>
    </div>
    <div class="bp-card bp-tip-card">
      <h3>关于这条帖子</h3>
      <p>${kind === 'idea' ? '这是一个想要实现的想法。觉得有用就点「想要」，创作者会看到；有现成方案欢迎在下面补一句。' : '这是造梦酒馆里的一句闲聊。有同感就碰个杯，想接着聊就在下面回应。'}</p>
    </div>
    <!-- 投放位（2026-12-01 新位 bar-post）：酒馆帖子右栏自荐位，竖排最多 barPostSide 条。
         容器跟着右栏每次重绘重建，渲染在下方 paintBarPostAside 末尾显式调 renderAdSlot -->
    <div class="ad-slot" data-ad-slot="bar-post" data-ad-stack="1"></div>`;
  const adSlotEl = box.querySelector('[data-ad-slot="bar-post"]');
  if (adSlotEl) renderAdSlot(adSlotEl, 'bar-post');
  const followBtn = box.querySelector('[data-bp-follow]');
  if (followBtn) {
    paintFollowBtn(followBtn, item.authorFollowing === true, item.authorFollowers || 0, '关注楼主');
    followBtn.onclick = () => toggleFollow(followRef, followBtn, '关注楼主');
  }
}

async function bpReportPost(id, kind) {
  const reason = prompt('举报理由（可留空）：');
  if (reason === null) return;
  try {
    const url = kind === 'idea' ? `/api/ideas/${encodeURIComponent(id)}/report` : `/api/bar/posts/${encodeURIComponent(id)}/report`;
    const r = await fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: String(reason).slice(0, 200) })
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || '举报没发出去');
    showToast('已提交，管理员会复核', undefined, 'ok');
  } catch (e) { showToast(e.message || '举报没发出去', undefined, 'err'); }
}

function leaveBarPost() {
  closeEmojiFloat();
  hideModal($('chatModal'));
  hideModal($('ideaDetailModal'));
  $('bpBody').innerHTML = '';
  $('bpBody').classList.remove('is-split');   // 分卡标记跟着清掉，别带给下一个视图
  $('bpRail').innerHTML = '';
  $('bpAside').innerHTML = '';
  barPostRouteId = '';
  barPostRouteKind = '';
  barPostRouteData = null;
  chatModalId = ''; chatModalData = null; chatEditing = false;
  ideaDetailId = ''; ideaDetailData = null;
  document.body.classList.remove('on-bar-post');
  skipNextListReload = true;
}

function renderChatPost() {
  const p = chatModalData;
  const box = chatActiveBox();
  if (!p || !box) return;
  closeEmojiFloat();   // 面板挂在 body 上、绑的是上一份按钮，重画前先收掉
  const id = escapeHtml(p.id);
  const topicStart = p.topicStart != null ? !!p.topicStart : barIsTopicStart(p.text);
  const kind = barKindOf(p, topicStart);
  // 2026-12-01 站长截图：独立阅读页里回应区要跟楼主正文分离开——正文一张卡、
  // 回应（楼层 + 输入框）另起一张卡。弹窗老样式不动，仍是一整块。
  const onBpRoute = barPostActive();
  const headHtml = `
        <div class="cp-head">
          ${avaHtml(p.author, p.authorAvatar, 'br-ava cp-ava', false, p.authorRef || p.author)}
          <span class="cp-byline"><b>${brAuthorHtml(p.authorRef, p.author)}</b>${brOfficialBadge(p.official)}<span class="br-when">${escapeHtml(wishWhen(p.createdAt))}${p.editedAt ? ' · 已编辑' : ''}</span></span>
          <span class="br-kind ${kind.cls}" title="${escapeHtml(kind.title)}">${escapeHtml(kind.label)}</span>
        </div>`;
  const editTextHtml = chatEditing ? `
        <div class="cp-edit">
          <input id="cpEditTitle" class="cp-edit-title" type="text" maxlength="60" value="${escapeHtml(barPostTitle(p))}" placeholder="标题" aria-label="帖子标题" />
          <textarea id="cpEditInput" maxlength="${BAR_CHAT_TEXT_MAX}" rows="5">${escapeHtml(p.text)}</textarea>
          <div class="cp-edit-acts">
            <button type="button" class="cc-send" data-edit-save="${id}">保存</button>
            <button type="button" class="cc-act" data-edit-cancel="${id}">取消</button>
          </div>
        </div>` : `${p.title ? `<h1 class="cp-post-title">${escapeHtml(p.title)}</h1>` : ''}<p class="cp-text">${barTextHtml(p.text, 0, p.workLinks, p.inlineWorks)}</p>`;
  let workHtml = '';
  // 2026-12-26：正文里已经用 [[work:ID]] 在同一件作品的位置内嵌了卡片，底部就不再重复画一张
  if (p.work && !String(p.text || '').includes('[[work:' + p.work.id + ']]')) {
    // 2026-12-01 站长要求闲聊详情里的作品入口「带上图片、更直观」：
    // 从一行纯文字标签改成带封面的小卡片（缩略图 + 名字 + 一句话 + 跳转箭头）。
    // 文案沿用 detailTitleParts 的口径（后台手切的 titleName/titleTag 优先），
    // 点击仍按 2026-11-14 的口径新开全图页，不在原地跳。
    const [wName, wTag] = detailTitleParts(p.work);
    const wImg = p.work.thumb || p.work.image || '';
    const wThumb = wImg
      ? `<img class="cp-work-thumb" src="${escapeHtml(imgUrl(wImg, 400))}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.style.visibility='hidden'" />`
      : `<span class="cp-work-thumb cp-work-thumb-ph" aria-hidden="true">${ic('globe', 18)}</span>`;
    workHtml = `<a class="cp-work-card" href="/w/${encodeURIComponent(p.work.id)}?full=1" target="_blank" rel="noopener" title="新开页面看这部作品的完整大图（2026-11-14 站长要求：点产品别在原地跳，新开全图页）">
          ${wThumb}
          <span class="cp-work-main"><b class="cp-work-name">${escapeHtml(wName || p.work.title || '')}</b>${wTag ? `<span class="cp-work-tag">${escapeHtml(wTag)}</span>` : ''}</span>
          <span class="cp-work-go" aria-hidden="true">${ic('arrowout', 15)}</span>
        </a>`;
  }
  const actsHtml = `
        <div class="cp-acts">
          <span class="cc-act cc-act-static" role="img" aria-label="已访问 ${barPostViewsOf(p)} 次" title="这条帖子被打开过 ${barPostViewsOf(p)} 次">${ic('eye', 14)} 访问 <b>${barPostViewsOf(p)}</b></span>
          ${barWatchBtn('post', id, p.watching, p.watchCount, true)}
          <button type="button" class="cc-act" data-share="${id}"
            title="复制这条帖子的链接，发出去直接打开这条帖子">${ic('link', 14)} 分享</button>
          ${p.mine ? `<button type="button" class="cc-act" data-edit-chat="${id}" title="改一改自己说的这句">编辑</button>` : ''}
          ${p.mine ? `<button type="button" class="cc-act cc-del" data-del-chat="${id}" title="删掉自己说的这句">删除</button>` : ''}
        </div>`;
  // 2026-12-01 站长截图：独立阅读页正文下的碰杯/追更/分享跟左栏那排完全重复，去掉。
  // 编辑/删除不能跟着删——列表上自己的帖子只有 ✕ 删除、没有编辑入口，所以
  // 只有自己的帖子才在正文下留这两个按钮；别人的帖子正文下就是干净的。
  const bpActsHtml = p.mine ? `
        <div class="cp-acts">
          <button type="button" class="cc-act" data-edit-chat="${id}" title="改一改自己说的这句">编辑</button>
          <button type="button" class="cc-act cc-del" data-del-chat="${id}" title="删掉自己说的这句">删除</button>
        </div>` : '';
  // 2026-12-01 站长：独立阅读页（/bar/:id）的输入框照着参考图重做——多行大文本框 +
  // 左下「剩余 N 字」+ 右下「发布」，不再是「一行 input + 回应按钮」。弹窗路径保持老结构，
  // 所以这里按 onBpRoute 分两套模板；字数上限仍跟服务端 BAR_POST_REPLY_MAX=140 对齐，
  // 参考图的「300 字」是想法讨论区口径，不能混进来。
  const replyFormHtml = onBpRoute ? `
        <div class="cc-form cp-form bp-reply-form">
          <textarea id="cpInput" rows="3" maxlength="140" autocomplete="off" placeholder="${state.user ? '说点什么...' : '登录后参与讨论……'}"></textarea>
          <div class="bp-reply-foot">
            <span class="bp-reply-meta">
              <button type="button" class="cc-emoji" id="cpEmojiBtn" title="插入表情" aria-label="插入表情">😊</button>
              <span class="bp-reply-count" id="cpReplyCount">剩余 140 字</span>
            </span>
            <button type="button" class="cc-send" data-send="${id}">发布</button>
          </div>
        </div>` : `
        <div class="cc-form cp-form">
          <input id="cpInput" maxlength="140" autocomplete="off" placeholder="${state.user ? '说两句……' : '登录后参与讨论……'}" />
          <button type="button" class="cc-emoji" id="cpEmojiBtn" title="插入表情" aria-label="插入表情">😊</button>
          <button type="button" class="cc-send" data-send="${id}">回应</button>
        </div>`;
  const repliesHtml = `
        <div class="cp-replies" id="cpReplies">${chatRepliesHtml(p)}</div>
        ${replyFormHtml}`;
  if (onBpRoute) {
    box.innerHTML = `
      <div class="bp-post-main"><div class="cp-main">
        ${headHtml}
        ${editTextHtml}
        ${barImagesHtml(p.images, 'cp-imgs')}
        ${workHtml}
        ${bpActsHtml}
      </div></div>
      <div class="bp-replies-card"><div class="cp-main">
        ${repliesHtml}
      </div></div>`;
  } else {
    box.innerHTML = `
      <div class="cp-main">
        ${headHtml}
        ${editTextHtml}
        ${barImagesHtml(p.images, 'cp-imgs')}
        ${workHtml}
        ${actsHtml}
        ${repliesHtml}
      </div>`;
  }
  const inp = $('cpInput');
  const countEl = $('cpReplyCount');
  // 2026-12-01 多行框计数：随输入实时刷「剩余 N 字」，跟 maxlength=140 / 服务端上限同一口径。
  // 表情插入（insertAtCaret）不走 input 事件，插完要手动同步一次。
  const syncReplyCount = () => {
    if (countEl && inp) countEl.textContent = `剩余 ${Math.max(0, 140 - inp.value.length)} 字`;
  };
  if (inp) {
    if (countEl) inp.addEventListener('input', syncReplyCount);
    inp.addEventListener('keydown', e => {
      // 独立页是多行 textarea：Enter 用来换行，Ctrl/Cmd+Enter 才发，跟参考图的发布按钮并存。
      // 弹窗仍是单行 input：Enter 直接发，老习惯不动。
      if (countEl && e.key === 'Enter' && !e.ctrlKey && !e.metaKey) return;
      if (e.key === 'Enter') {
        // 按住回车会连发 keydown(repeat)，一次回应变二十条（2026-11-20 修），repeat 直接丢
        if (e.repeat) return;
        e.preventDefault();
        const send = box.querySelector('.cc-send');
        if (send) sendChatReply(id, inp, send);
      }
    });
    syncReplyCount();
  }
  // 表情键（2026-11-14）：跟评论框同一排字，选中插到光标处；面板是 body 上的浮层（见 openEmojiFloat）
  const emojiBtn = $('cpEmojiBtn');
  if (emojiBtn && inp) {
    // 按下别抢输入框焦点：手机上焦点一跑，键盘就收了
    emojiBtn.addEventListener('mousedown', e => e.preventDefault());
    emojiBtn.addEventListener('click', e => {
      e.stopPropagation();
      if (emojiFloatEl && emojiFloatEl._anchor === emojiBtn) { closeEmojiFloat(); return; }
      openEmojiFloat(emojiBtn, em => { insertAtCaret(inp, em, 140); syncReplyCount(); });
    });
  }
}

function openChatPost(id) {
  if (!chatPostById(id)) return;
  sessionStorage.setItem('dmBarPostFrom', JSON.stringify({
    path: location.pathname, search: location.search, y: window.scrollY
  }));
  navigate('/bar/' + encodeURIComponent(id));
}

function closeChatPost() {
  if (barPostActive()) { backFromBarPost(); return; }
  closeEmojiFloat();
  hideModal($('chatModal'));
  chatModalId = '';
  chatModalData = null;
  chatEditing = false;
  syncChatDeepLink('');
}

// 独立页返回：优先回到点进来的那条路径并还原滚动位置，直链进来就回酒馆列表。
function backFromBarPost() {
  let from = null;
  try { from = JSON.parse(sessionStorage.getItem('dmBarPostFrom') || 'null'); } catch { /* 读不到就用默认 */ }
  leaveBarPost();
  sessionStorage.removeItem('dmBarPostFrom');
  if (from && from.path && from.path !== location.pathname) {
    history.pushState({}, '', from.path + (from.search || ''));
    route();
    if (from.y) requestAnimationFrame(() => window.scrollTo(0, from.y));
    return;
  }
  navigate('/bar');
}

// 帖子深链的地址栏同步：展开哪楼就把 ?p= 指到哪楼，收起就摘掉。replaceState 不产生历史记录
function syncChatDeepLink(id) {
  try {
    const u = new URL(location.href);
    if (id) u.searchParams.set('p', id); else u.searchParams.delete('p');
    history.replaceState(null, '', u.pathname + (u.searchParams.toString() ? '?' + u.searchParams : ''));
  } catch { /* 老环境不支持就算了 */ }
}

// 复制一条链接；clipboard 不可用（http/老浏览器）时退回 execCommand 老法子
async function copyTextLink(url, okMsg, failMsg) {
  try {
    await navigator.clipboard.writeText(url);
    return showToast(okMsg, undefined, 'ok');
  } catch { /* 走兜底 */ }
  const ta = document.createElement('textarea');
  ta.value = url;
  ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { /* 真不行 */ }
  ta.remove();
  showToast(ok ? okMsg : failMsg, undefined, ok ? 'ok' : 'err');
}
// 列表卡 / 弹窗里的分享：目标是那条帖子本身，地址栏还停在列表页，得自己拼
async function copyChatLink(id) {
  return copyTextLink(
    location.origin + '/bar/' + encodeURIComponent(id),
    '链接已复制，发出去就能打开这条帖子',
    '复制没成功，可以直接从地址栏复制'
  );
}
// 详情页左竖栏的分享：复制当前地址栏链接（线上 /u/… 与本地 /bar/… 都认），
// 别再拼 /bar/:id——站长 11-30 指出线上复制出来不是当前那条的地址。
async function copyBarPostPageLink() {
  return copyTextLink(
    location.href,
    '链接已复制，可以分享给朋友了',
    '复制没成功，可以直接从地址栏复制'
  );
}

// 页头数字：这里能把想法做成作品，先把结果摆出来，比一句口号有说服力
// 2026-11-12 站长要求先去掉这行数字：index.html 里的 #barStats 容器已撤，
// 这里靠 `!box` 自然短路（不再渲染）。要恢复就把 index.html 那行 div 取消注释，函数不用动。
function renderWishStats(s) {
  const box = $('barStats');
  if (!box || !s) return;
  box.hidden = !s.total;
  if (!s.total) return;
  box.innerHTML = `
    <span class="bs-total"><b>${s.total}</b> 个找工具</span>
    <span class="bs-done"><b>${s.done}</b> 个已实现</span>
    <span class="bs-claimed"><b>${s.claimed}</b> 个正在做</span>
    <span class="bs-open"><b>${s.open}</b> 个征集中</span>
    <span class="bs-week">本周新增 <b>${s.weekNew}</b></span>`;
}

// 愿望成真：已经被做成作品的想法，每条都挂作品链接
function renderWishDone(list) {
  const box = $('wishDoneBox');
  if (!box) return;
  const items = Array.isArray(list) ? list : [];
  box.hidden = !items.length;
  if (!items.length) return;
  box.innerHTML = `<div class="wd-head"><h3>愿望成真</h3><span>这些想法真的被做出来了，点开就能用</span></div>
    <div class="wd-list">${items.map(d => `<a class="wd-item" href="/w/${encodeURIComponent(d.work.id)}">
      <span class="wd-check">✓</span>
      <span class="wd-title">${escapeHtml(d.title)}</span>
      <span class="wd-work">${escapeHtml(d.work.title)} →</span>
    </a>`).join('')}</div>`;
}

function openWishExtra(force) {
  const ta = $('wishDetail');
  const btn = $('wishExtraToggle');
  if (!ta || !btn) return;
  const show = force === true || ta.hidden;
  ta.hidden = !show;
  btn.setAttribute('aria-expanded', show ? 'true' : 'false');
  btn.textContent = show ? '− 收起补充说明' : '＋ 补充使用场景（选填，让创作者更懂你）';
  if (show) ta.focus();
}

// loadIdeas 已退役：想法列表改走 loadFeed（与闲聊合流归并渲染），动作后的刷新也统一调 loadFeed(true)

async function toggleWishWant(id, btn) {
  try {
    const r = await fetch(`/api/ideas/${encodeURIComponent(id)}/want`, { method: 'POST' });
    const d = await r.json();
    if (!r.ok) return showToast(d.error || '操作失败', undefined, 'err');
    const b = btn.querySelector('b');
    if (b) b.textContent = d.wants;
    btn.classList.toggle('is-on', !!d.wanted);
    if (d.wanted && !state.user) showToast('已记下你想要，登录后这个支持会算在你账号上');
  } catch { showToast('网络不太好，再试一次', undefined, 'err'); }
}

async function claimWish(id) {
  if (!state.user) { openAuth('login'); return; }
  try {
    const r = await fetch(`/api/ideas/${encodeURIComponent(id)}/claim`, { method: 'POST' });
    const d = await r.json();
    if (!r.ok) return showToast(d.error || '认领失败', undefined, 'err');
    showToast('认领成功！做完记得回来点「我来标记已实现」', undefined, 'ok');
    loadFeed(true);
  } catch { showToast('网络不太好，再试一次', undefined, 'err'); }
}

async function deleteWish(id) {
  if (!confirm('删掉这条？')) return;
  try {
    const r = await fetch(`/api/ideas/${encodeURIComponent(id)}`, { method: 'DELETE' });
    const d = await r.json();
    if (!r.ok) return showToast(d.error || '删除失败', undefined, 'err');
    loadFeed(true);
  } catch { showToast('网络不太好，再试一次', undefined, 'err'); }
}

function openWishDone(id) {
  ideaDoneId = id;
  // 示例地址跟着当前域名走，换域名不用再改这里
  try { $('ideaDoneInput').placeholder = location.origin + '/w/xxxx'; } catch { /* 忽略 */ }
  $('ideaDoneInput').value = '';
  $('ideaDoneMsg').textContent = '';
  showModal($('ideaDoneModal'));
  setTimeout(() => { try { $('ideaDoneInput').focus(); } catch { /* 忽略 */ } }, 80);
}

async function saveWishDone() {
  const btn = $('ideaDoneSave');
  btn.disabled = true;
  try {
    const r = await fetch(`/api/ideas/${encodeURIComponent(ideaDoneId)}/done`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workId: $('ideaDoneInput').value.trim() })
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || '保存失败');
    hideModal($('ideaDoneModal'));
    showToast(d.status === 'done' ? '已标记实现，谢谢你把想法做出来' : '已退回「征集中」', undefined, 'ok');
    loadFeed(true);
  } catch (err) {
    $('ideaDoneMsg').textContent = err.message;
  } finally { btn.disabled = false; }
}

async function submitWish(opts = {}) {
  const input = $('wishInput');
  const title = input.value.trim();
  const detail = $('wishDetail') ? $('wishDetail').value.trim() : '';
  if (title.length < 4) return showToast('至少写 4 个字，说清楚要什么', undefined, 'err');
  if (barAttachments.some(x => x.loading)) return showToast('图片还在传，等一下再发', undefined, 'err');
  if (!state.user) { openAuth('login'); return; }
  // 实名核验：想法也算一次发布，第二次起要先验；成功后重入，标题/图片都还在
  if (!(await ensurePhoneVerified(() => submitWish(opts), '发想法'))) return;
  const btn = $('wishSubmit');
  btn.disabled = true;
  try {
    const r = await fetch('/api/ideas', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title, detail, ackSimilar: !!opts.ackSimilar,
        images: barAttachments.filter(x => x.url).map(x => x.url)
      })
    });
    const d = await r.json();
    // 服务端拦下相似想法：先给「去顶一下」的岔路，用户明确选「仍然发布」才带 ack 重发
    if (r.status === 409 && d.code === 'similar') {
      similarIdea = d.idea;
      const tip = $('wishSimilarTip');
      if (tip) tip.textContent = `「${d.idea.title}」已经有 ${d.idea.wants || 0} 人想要了。去顶一下，比再发一条更容易被做出来。`;
      showModal($('wishSimilarModal'));
      return;
    }
    if (!r.ok) throw new Error(d.error || '发布失败');
    input.value = '';
    if ($('wishDetail')) $('wishDetail').value = '';
    barMediaClear();
    showToast('已发布，等创作者点「我来实现」', undefined, 'ok');
    trackAction('bar_wish');
    loadFeed(true);
    loadBarBoard(true);   // 近7日口径跟着变（新想法 +1），别让它停在旧数字
  } catch (err) { showToast(err.message, undefined, 'err'); }
  finally { btn.disabled = false; }
}

async function wantSimilarIdea() {
  const i = similarIdea;
  hideModal($('wishSimilarModal'));
  if (!i) return;
  if (i.wanted) {
    showToast('你之前已经点过想要啦，再等等看有没有人来接', undefined, 'ok');
    openIdeaDetail(i.id);
    return;
  }
  try {
    const r = await fetch(`/api/ideas/${encodeURIComponent(i.id)}/want`, { method: 'POST' });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || '操作失败');
    showToast('已经帮你顶了一下，这下更容易被创作者看到', undefined, 'ok');
    loadFeed(true);
    openIdeaDetail(i.id);
  } catch (err) { showToast(err.message, undefined, 'err'); }
}

function setupWish() {
  const sec = $('wishView');
  if (!sec || sec._init) return;
  sec._init = 1;
  // 主题 chip（绑一次）：四档 + 「＋ 自建」；上次选过哪个就还停在哪
  $('cmpTopics').addEventListener('click', e => {
    if (e.target.closest('#cmpTopicAdd')) { openTopicInput(); return; }
    const b = e.target.closest('.cmp-topic[data-topic]');
    if (b && b.dataset.topic) { closeTopicInput(); setBarTopic(b.dataset.topic); }
  });
  const topicInput = $('cmpTopicInput');
  if (topicInput) {
    topicInput.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); commitTopicInput(); }
      if (e.key === 'Escape') closeTopicInput();
    });
    // 失焦：写了字就当确认（点别处不是在反悔），空着就收回虚线按钮
    topicInput.addEventListener('blur', () => {
      if (topicInput.value.trim()) commitTopicInput(); else closeTopicInput();
    });
  }
  let savedTopic = '';
  try { savedTopic = localStorage.getItem('dm_bar_topic') || ''; } catch { /* 隐私模式 */ }
  // 老键兜底：升级前存的是 'want' / 'chat'（默认 want），别让人回来发现选择被重置
  if (!savedTopic) {
    try {
      const old = localStorage.getItem('dm_bar_compose');
      if (old) savedTopic = old === 'chat' ? '闲聊' : '找工具';
    } catch { /* 隐私模式 */ }
  }
  setBarTopic(savedTopic || BAR_TOPIC_DEFAULT);
  setupBarComposer();
  $('wishSubmit').onclick = () => submitWish();
  $('wishInput').addEventListener('keydown', e => { if (e.key === 'Enter') submitWish(); });
  $('wishDetail').addEventListener('keydown', e => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) submitWish();
  });
  $('wishExtraToggle').onclick = () => openWishExtra();

  // 热搜榜 2026-11-14 搬去首页 hero（见 renderHeroHot）：酒馆这边不再拉榜、也不再挂切换/展开的绑定
  // 左栏主题：整块绑一次，切的时候只重拉列表，发布器里选的主题不受影响
  if ($('barThemes')) {
    $('barThemes').addEventListener('click', e => {
      const b = e.target.closest('.bn-theme[data-theme]');
      if (b) setBarFeedTheme(b.dataset.theme);
    });
  }
  // 话题栏：点标签原地过滤散座；「× 看全部闲聊」回全量
  loadBarTags();
  loadMonthlyTheme();   // 本月主题征集（2026-12-07），空配置自动收起
  if ($('barTopics')) {
    $('barTopics').addEventListener('click', e => {
      const t = e.target.closest('.bt-search-toggle');
      if (t) { topicSearchOpen = !topicSearchOpen; if (!topicSearchOpen) topicSearchQ = ''; renderTopicBar(); return; }
      const b = e.target.closest('button[data-tag]');
      if (b) setBarTag(b.dataset.tag);
    });
  }
  // 本周热门里的想法卡片：打开同页抽屉，不跳走；闲聊卡片：直接弹帖子弹窗（全文 + 回应）。
  // 闲聊卡上的关联作品胶囊优先：点它去作品详情，不触发帖子弹窗
  $('bhList').addEventListener('click', e => {
    const wk = e.target.closest('.bh-work');
    if (wk) { openWork(wk.dataset.bwork); return; }
    const idea = e.target.closest('button[data-bidea]');
    if (idea) return openIdeaDetail(idea.dataset.bidea);
    const chat = e.target.closest('button[data-bchat]');
    if (chat) openChatPost(chat.dataset.bchat);
  });
  // 合流时间线的容器代理（一次绑定，重渲染不丢）：
  // 想法行 → 详情抽屉；闲聊行 → 弹帖子弹窗（全文 + 碰杯 + 回应都在弹窗里）；动作按钮按 data-* 分发
  $('wishList').addEventListener('click', e => {
    const btn = e.target.closest('button');
    if (btn) {
      // 话题标签优先：它是行内的小胶囊，不能连带着把帖子弹窗叫起来
      if (btn.hasAttribute('data-tag')) return setBarTag(btn.dataset.tag);
      if (btn.hasAttribute('data-bar-watch')) return toggleBarWatch(btn.dataset.barWatch, btn.dataset.barWatchId, btn);
      // 2026-12-02 长帖折叠后的「看全文」：走跟点整行一样的独立帖子页，别在列表里硬展开
      if (btn.dataset.openChat) return openChatPost(btn.dataset.openChat);
      if (btn.dataset.open) openIdeaDetail(btn.dataset.open);
      else if (btn.dataset.share) return copyChatLink(btn.dataset.share);
      else if (btn.dataset.like) return chatLike(btn.dataset.like);
      else if (btn.dataset.focusReply) return openChatPost(btn.dataset.focusReply);
      else if (btn.dataset.delChat) return deleteChat(btn.dataset.delChat);
      else if (btn.dataset.del) deleteWish(btn.dataset.del);
      return;
    }
    if (e.target.closest('a')) return;   // 「已实现」是作品链接，交给浏览器
    const row = e.target.closest('.bar-row');
    if (!row) return;
    if (row.dataset.type === 'idea') {
      openIdeaDetail(row.dataset.id);
      return;
    }
    // 闲聊行：点一下弹帖子弹窗——正文两行截断，全文和回应去弹窗看
    openChatPost(row.dataset.id);
  });
  $('wishMore').onclick = () => {
    $('wishMore').style.display = 'none';
    loadFeed(false);
  };
  // 闲聊帖子弹窗：关闭走关窗（顺手摘掉 ?p= 深链）；内部动作按 data-* 分发，
  // 话题标签点了先关窗再切话题，别让人被罩在弹窗底下看列表
  $('closeChatModal').onclick = closeChatPost;
  bindMaskClose($('chatModal'), closeChatPost);
  const bindChatPostActions = el => {
    if (!el || el._bpBound) return;
    el._bpBound = 1;
    el.addEventListener('click', e => {
      const btn = e.target.closest('button');
      if (!btn) return;
      if (btn.hasAttribute('data-tag')) { closeChatPost(); return setBarTag(btn.dataset.tag); }
      if (btn.hasAttribute('data-bar-watch')) return toggleBarWatch(btn.dataset.barWatch, btn.dataset.barWatchId, btn);
      if (btn.hasAttribute('data-bar-fav')) return toggleBarFav(btn.dataset.barFav, btn.dataset.barFavId, btn);
      if (btn.dataset.like) return chatLike(btn.dataset.like);
      if (btn.dataset.share) return copyChatLink(btn.dataset.share);
      if (btn.dataset.editChat) return editChat(btn.dataset.editChat);
      if (btn.dataset.editSave) return saveChatEdit(btn.dataset.editSave);
      if (btn.hasAttribute('data-edit-cancel')) return cancelChatEdit();
      if (btn.dataset.delChat) return deleteChat(btn.dataset.delChat);
      // 回应楼层的「回复」：平铺结构做不了楼中楼，把 @昵称 填进输入框就能接话
      if (btn.dataset.mention) {
        const inp = $('cpInput');
        if (inp) insertAtCaret(inp, '@' + btn.dataset.mention + ' ', 140);
        return;
      }
      if (btn.dataset.send) {
        const inp = $('cpInput');
        return sendChatReply(btn.dataset.send, inp, btn);
      }
    });
  };
  bindChatPostActions($('chatModalBody'));
  bindChatPostActions($('bpBody'));
  // 独立页左侧竖栏：入口不同，处理函数跟正文里的按钮共用
  const bpRail = $('bpRail');
  if (bpRail) bpRail.addEventListener('click', async e => {
    const btn = e.target.closest('button');
    if (!btn) return;
    if (btn.hasAttribute('data-bp-focus')) {
      const inp = $('cpInput') || $('idDiscussText');
      if (inp) { inp.focus(); inp.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
      return;
    }
    if (btn.hasAttribute('data-bp-watch')) return toggleBarWatch(btn.dataset.barWatch, btn.dataset.barWatchId, btn);
    if (btn.hasAttribute('data-bp-fav')) return toggleBarFav(btn.dataset.bpFav || barPostRouteKind, btn.dataset.bpFavId || barPostRouteId, btn);
    if (btn.hasAttribute('data-bp-share')) return copyBarPostPageLink();
    if (btn.hasAttribute('data-bp-report')) return bpReportPost(barPostRouteId, barPostRouteKind);
    if (btn.hasAttribute('data-bp-want')) {
      await toggleWishWant(btn.dataset.bpWant, btn);
      if (barPostRouteId) openBarPostRoute(barPostRouteId, false);
      return;
    }
    if (btn.dataset.like) { await chatLike(btn.dataset.like); return; }
  });
  if ($('bpBack')) $('bpBack').onclick = backFromBarPost;
  $('closeIdeaDone').onclick = () => hideModal($('ideaDoneModal'));
  $('ideaDoneCancel').onclick = () => hideModal($('ideaDoneModal'));
  $('ideaDoneSave').onclick = saveWishDone;
  bindMaskClose($('ideaDoneModal'), () => hideModal($('ideaDoneModal')));

  // 相似想法二次确认
  $('closeWishSimilar').onclick = () => hideModal($('wishSimilarModal'));
  $('wishSimilarGo').onclick = wantSimilarIdea;
  $('wishSimilarKeep').onclick = () => {
    hideModal($('wishSimilarModal'));
    submitWish({ ackSimilar: true });
  };
  bindMaskClose($('wishSimilarModal'), () => hideModal($('wishSimilarModal')));

  // 想法详情抽屉
  $('closeIdeaDetail').onclick = closeIdeaDetail;
  bindMaskClose($('ideaDetailModal'), closeIdeaDetail);
  setupIdeaDetail();
}

// ---------- 造梦酒馆：想法详情抽屉 ----------
// 抽屉而不是新页面：想法只有一两句话，弹窗尺寸刚好；不动 /bar 的 SSR，移动端也不跳页。
// 里面只放三种结构化发言，不做自由评论区——需求池要有信息量，不要「+1 蹲一个」。
function ideaTimelineHtml(i) {
  const nodes = [
    { on: true, title: '提出想法', desc: `@${i.author} · ${wishWhen(i.createdAt)}` },
    { on: (i.wants || 0) > 0, title: `${i.wants || 0} 人点了「我也想要」`, desc: '想要的人越多，越容易被创作者看到' }
  ];
  if (i.status === 'done' && i.work) {
    nodes.push({ on: true, title: '已经做出来了', desc: wishWhen(i.updatedAt) });
    nodes.push({ on: true, cls: 'is-done', title: `作品「${i.work.title}」`, desc: '' });
  } else if (i.status === 'claimed' && i.claimer) {
    nodes.push({ on: true, cls: 'is-now', title: `@${i.claimer.name} 认领了，正在做`, desc: wishWhen(i.updatedAt) });
    nodes.push({ on: false, title: '等待作品挂上来', desc: '做完会在这里放作品链接' });
  } else {
    nodes.push({ on: false, title: '还在征集想要的人', desc: '你也可以点「我来实现」' });
  }
  return `<ol class="id-timeline">${nodes.map(n => `<li class="${n.on ? 'is-on' : ''} ${n.cls || ''}">
    <span class="id-tl-dot"></span>
    <div><b>${escapeHtml(n.title)}</b>${n.desc ? `<small>${escapeHtml(n.desc)}</small>` : ''}</div>
  </li>`).join('')}</ol>`;
}

function ideaDetailHtml(i) {
  const acts = [];
  const id = escapeHtml(i.id);
  acts.push(`<button type="button" class="wish-want${i.wanted ? ' is-on' : ''}" data-dwant="${id}"
    title="想要的人越多，越容易被做出来"><span class="ico">${ic('thumb')}</span> 我也想要 <b>${i.wants || 0}</b></button>`);
  if (i.status !== 'done') {
    if (i.claimer && i.claimer.mine) {
      acts.push(`<button type="button" class="wish-claim is-mine" data-ddone="${id}">我来标记已实现</button>`);
    } else if (!i.claimer && !i.mine) {
      acts.push(`<button type="button" class="wish-claim" data-dclaim="${id}">我来实现</button>`);
    }
  }
  return `<div class="id-hero">
    <div class="id-top">${i.category ? `<span class="wish-cat">${escapeHtml(i.category)}</span>` : ''}${wishStatusHtml(i)}</div>
    <h3 class="id-title">${escapeHtml(i.title)}</h3>
    ${i.detail
      ? `<p class="id-detail">${escapeHtml(i.detail)}</p>`
      : '<p class="id-detail is-empty">提出者还没补充使用场景，你可以在下面补一句</p>'}
    ${barImagesHtml(i.images, 'id-imgs')}
    <div class="id-meta">@${escapeHtml(i.author)} · ${escapeHtml(wishWhen(i.createdAt))} · ${i.discussionCount || 0} 条讨论</div>
    <div class="id-acts">${acts.join('')}</div>
  </div>
  <section class="id-sec">
    <h4>进展</h4>
    ${ideaTimelineHtml(i)}
  </section>
  <section class="id-sec">
    <h4>一起把这个想法说清楚 <span id="idDiscussCount"></span></h4>
    <p class="id-sec-note">这里只收三种有用的话：补场景、荐方案、报进展。想说「我也想要」，点上面的按钮。</p>
    <div class="id-discuss-list" id="idDiscussList"><div class="id-loading">正在加载讨论…</div></div>
    <div class="id-form">
      <div class="id-kinds" id="idKinds">
        <button type="button" class="id-kind is-on" data-kind="scene">补一句场景</button>
        <button type="button" class="id-kind" data-kind="solution">推荐现成方案</button>
        <button type="button" class="id-kind" data-kind="progress">更新进展</button>
      </div>
      <textarea id="idDiscussText" maxlength="300" rows="3" placeholder="${escapeHtml(IDEA_DISCUSS_PLACEHOLDER.scene)}"></textarea>
      <div class="id-form-foot">
        <span class="id-form-msg" id="idDiscussMsg"></span>
        <button type="button" class="btn-primary" id="idDiscussSubmit">发布</button>
      </div>
    </div>
  </section>`;
}

function openIdeaDetail(id) {
  sessionStorage.setItem('dmBarPostFrom', JSON.stringify({
    path: location.pathname, search: location.search, y: window.scrollY
  }));
  navigate('/bar/' + encodeURIComponent(id));
}

function closeIdeaDetail() {
  if (barPostActive()) { backFromBarPost(); return; }
  hideModal($('ideaDetailModal'));
  ideaDetailId = '';
  ideaDetailData = null;
}

function syncIdeaKind() {
  document.querySelectorAll('#idKinds .id-kind').forEach(b => {
    b.classList.toggle('is-on', b.dataset.kind === ideaDiscussKind);
  });
  const ta = $('idDiscussText');
  if (ta) ta.placeholder = IDEA_DISCUSS_PLACEHOLDER[ideaDiscussKind] || '';
  // 进展更新只有认领者 / 提出者能发，服务端也会再拦一道
  const canProgress = !!(ideaDetailData &&
    (ideaDetailData.mine || (ideaDetailData.claimer && ideaDetailData.claimer.mine)));
  const pb = document.querySelector('#idKinds .id-kind[data-kind="progress"]');
  if (pb) {
    pb.disabled = !canProgress;
    pb.title = canProgress ? '' : '只有认领者或提出者能更新进展';
  }
}

async function loadIdeaDiscussions() {
  const box = $('idDiscussList');
  if (!box || !ideaDetailId) return;
  const id = ideaDetailId;
  box.innerHTML = '<div class="id-loading">正在加载讨论…</div>';
  try {
    const r = await fetch(`/api/ideas/${encodeURIComponent(id)}/discussions`);
    const d = await r.json();
    if (ideaDetailId !== id) return;
    const items = Array.isArray(d.items) ? d.items : [];
    const c = $('idDiscussCount');
    if (c) c.textContent = items.length ? `${items.length} 条` : '';
    if (!items.length) {
      box.innerHTML = '<div class="id-empty">还没有人补充。你的一句使用场景，可能就是创作者动手的理由。</div>';
      return;
    }
    // 11-17：讨论也换成作品评论同款楼层——头像 + @昵称 + 身份角标 + 时间，正文另起一行；
    // 原来「· 提出者 / 认领者」是纯文字，现在用 .cmt-badge，跟作品评论的「作者」角标一个语言。
    box.innerHTML = items.map(x => `<div class="id-item">
      ${avaHtml(x.author, x.avatar, 'comment-avatar', false, x.username || x.author)}
      <div class="id-body">
        <div class="id-item-top">
          <span class="id-kind-tag k-${x.kind}">${IDEA_DISCUSS_KIND_TEXT[x.kind] || '补充场景'}</span>
          <b>@${escapeHtml(x.author)}</b>
          ${x.isAuthor ? '<span class="cmt-badge author">提出者</span>' : (x.isClaimer ? '<span class="cmt-badge claimer">认领者</span>' : '')}
          <span>${formatDate(x.createdAt)}</span>
          ${x.mine
            ? `<button type="button" class="id-item-del" data-ddel="${escapeHtml(x.id)}" title="删除">✕</button>`
            : `<button type="button" class="id-item-report" data-dreport="${escapeHtml(x.id)}">举报</button>`}
        </div>
        <p class="id-item-text">${escapeHtml(x.text)}</p>
      </div>
    </div>`).join('');
  } catch {
    box.innerHTML = '<div class="id-empty">讨论加载失败，稍后再试</div>';
  }
}

async function submitIdeaDiscussion() {
  const ta = $('idDiscussText');
  const msg = $('idDiscussMsg');
  if (!ta || !ideaDetailId) return;
  const text = ta.value.trim();
  if (text.length < 4) { if (msg) msg.textContent = '至少写 4 个字，说清楚一点'; return; }
  if (!state.user) { openAuth('login'); return; }
  // 2026-12-22 备案合规：酒馆讨论已挂实名闸门（服务端 publishGate），前置核验后重入，
  // 与发想法/发闲聊/发回应同一口径；核验成功后输入框内容还在（本函数从 input 重读）。
  if (!(await ensurePhoneVerified(() => submitIdeaDiscussion(), '发讨论'))) return;
  const btn = $('idDiscussSubmit');
  btn.disabled = true;
  if (msg) msg.textContent = '';
  try {
    const r = await fetch(`/api/ideas/${encodeURIComponent(ideaDetailId)}/discussions`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: ideaDiscussKind, text })
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || '发布失败');
    ta.value = '';
    loadIdeaDiscussions();
    loadFeed(true);   // 卡片上的讨论数也要跟着变
    showToast('已发布，谢谢帮这个想法说得更清楚', undefined, 'ok');
    trackAction('bar_idea_discussion');
  } catch (err) { if (msg) msg.textContent = err.message; }
  finally { btn.disabled = false; }
}

async function deleteIdeaDiscussion(did) {
  if (!confirm('删除这条发言？')) return;
  try {
    const r = await fetch(`/api/ideas/${encodeURIComponent(ideaDetailId)}/discussions/${encodeURIComponent(did)}`, { method: 'DELETE' });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || '删除失败');
    loadIdeaDiscussions();
    loadFeed(true);
  } catch (err) { showToast(err.message, undefined, 'err'); }
}

function openIdeaReportMenu(btn, did) {
  // 11-17：楼层改成「头像 + .id-body」两栏，举报菜单要挂在正文栏里，挂 .id-item 会被 flex 挤到头像旁边
  const item = btn.closest('.id-body') || btn.closest('.id-item');
  if (!item) return;
  const old = item.querySelector('.id-report-menu');
  if (old) { old.remove(); return; }
  document.querySelectorAll('.id-report-menu').forEach(m => m.remove());
  const box = document.createElement('div');
  box.className = 'id-report-menu';
  box.innerHTML = '<span>举报原因：</span>' + ['违法违规', '涉嫌侵权', '内容不当', '垃圾广告', '其他']
    .map(r => `<button type="button" data-reason="${r}">${r}</button>`).join('');
  item.appendChild(box);
  box.addEventListener('click', async e => {
    const b = e.target.closest('button[data-reason]');
    if (!b) return;
    try {
      const r = await fetch(`/api/ideas/${encodeURIComponent(ideaDetailId)}/discussions/${encodeURIComponent(did)}/report`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: b.dataset.reason })
      });
      const d = await r.json();
      showToast(d.message || d.error || '已提交', undefined, r.ok ? 'ok' : 'err');
      if (r.ok) box.remove();
    } catch { showToast('网络不太好，再试一次', undefined, 'err'); }
  });
}

function setupIdeaDetail() {
  const body = $('bpBody') || $('ideaDetailBody');
  if (!body || body._init) return;
  body._init = 1;
  body.addEventListener('click', async e => {
    const kindBtn = e.target.closest('.id-kind');
    if (kindBtn && !kindBtn.disabled) {
      ideaDiscussKind = kindBtn.dataset.kind;
      syncIdeaKind();
      return;
    }
    if (e.target.closest('#idDiscussSubmit')) { submitIdeaDiscussion(); return; }
    const want = e.target.closest('[data-dwant]');
    if (want) {
      await toggleWishWant(want.dataset.dwant, want);
      if (barPostActive() && ideaDetailId) openBarPostRoute(ideaDetailId, false);
      else if (ideaDetailId) openIdeaDetail(ideaDetailId);
      return;
    }
    const claim = e.target.closest('[data-dclaim]');
    if (claim) {
      await claimWish(claim.dataset.dclaim);
      if (barPostActive() && ideaDetailId) openBarPostRoute(ideaDetailId, false);
      else if (ideaDetailId) openIdeaDetail(ideaDetailId);
      return;
    }
    const done = e.target.closest('[data-ddone]');
    if (done) { openWishDone(done.dataset.ddone); return; }
    const del = e.target.closest('[data-ddel]');
    if (del) { await deleteIdeaDiscussion(del.dataset.ddel); return; }
    const rep = e.target.closest('[data-dreport]');
    if (rep) { openIdeaReportMenu(rep, rep.dataset.dreport); return; }
  });
}

// ---------- 小程序专栏 ----------
// 为什么单独一页：小程序在浏览器里点不开，普通列表点进去只能看到一张截图。
// 这一页的核心动作是「扫码」，所以有作者原码的作品优先，没码的明说缺什么，别让人以为是坏链。