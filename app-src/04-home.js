// ---------- 大家在找（首页 hero 一行）----------
// 2026-11-14 从酒馆热搜榜搬来（站长定）：搜索词归搜索区，酒馆只留想法。
// 2026-12-13 晚：从 09-bar.js（酒馆分包）搬进主包。原来首访要等 app-bar.js 下载完
// （实测 4.07s）才发 /api/search/hot，词条 4.29s 才出现；接口本身只要 82ms，慢的全是分包闸。
// 搬到主包后首页 init 即拉，词条基本跟首屏一起到。三处刻意的取舍没变：
//   1) 只取站内搜得到的词——zero 词（搜过但站内没结果）点进去是空结果页，首页不摆；
//   2) 不带人数：人数是服务端给种子词随机抽的，摆在首屏反而露怯；
//   3) 首屏词条数：11-26 站长定 12 条（6 热 + 6 新），2026-12-14 站长要「两行铺满，第二行别只剩一个」，
//      改成 22 条（11 热 + 11 新，桌面一行约 11 枚）。种子词贴「热」、真实搜过的贴「新」——
//      两批词来源不同，角标一眼分清；「新」不足时服务端会从近 30 天真实词里补，角标不撤销。
//   4) 2026-11-15 站长：热的排新的前面（服务端已排，这里再稳定排一次兜底）。
const HERO_HOT_MAX = 22;
// 角标档位：0 热（种子词）、1 新（真实搜过的词）、2 无角标（兜底补位词）
const HOT_BADGE_RANK = { '热': 0, '新': 1, '': 2 };
let heroHotLoaded = false;
// 2026-12-16 回滚折叠：站长看了「更多 +11」后说「更多没必要，既然都更多了，不如直接把最新的展开」，
// 14:00 撤回 12:2x 的 HERO_HOT_FOLD 折叠，22 枚全铺开；删掉 HERO_HOT_FOLD/heroHotExpanded/
// heroHotItems 及「更多」按钮那套就地重渲染，恢复成 12-14 定的两行全出。词照常全量加载。
function renderHeroHot(items) {
  const box = $('heroHotList'), wrap = $('heroHot');
  if (!box || !wrap) return;
  const seen = new Set();
  const words = (Array.isArray(items) ? items : [])
    .filter(it => it && it.w && !it.zero)
    .map(it => ({ w: String(it.w).trim(), badge: it.seed ? '热' : (it.win7 ? '新' : '') }))
    .filter(x => x.w && !seen.has(x.w) && seen.add(x.w))
    // 热 → 新 → 无角标；Array.sort 稳定，同档之内保留服务端抽出来的随机顺序
    .sort((a, b) => HOT_BADGE_RANK[a.badge] - HOT_BADGE_RANK[b.badge])
    .slice(0, HERO_HOT_MAX);
  // 拉空/全被筛掉：整块继续隐身但占着一行（is-waiting），别把下方内容顶上去抖一下
  if (!words.length) { wrap.classList.add('is-waiting'); return; }
  box.innerHTML = words.map(x =>
    `<button type="button" class="hero-hot-word" data-kw="${escapeHtml(x.w)}" title="点一下搜「${escapeHtml(x.w)}」">` +
    (x.badge ? `<i class="hh-badge is-${x.badge === '热' ? 'hot' : 'new'}">${x.badge}</i>` : '') +
    `${escapeHtml(x.w)}</button>`
  ).join('');
  wrap.classList.remove('is-waiting');
}

async function loadHeroHot() {
  if (heroHotLoaded) return;
  heroHotLoaded = true;
  try {
    // 2026-12-14 站长：两行铺满，limit 跟 HERO_HOT_MAX 一起从 12 → 22。
    const r = await fetch('/api/search/hot?limit=22');
    if (!r.ok) throw new Error('hot');
    const d = await r.json();
    renderHeroHot(d.items);
  } catch {
    heroHotLoaded = false;   // 拉失败不缓存，下次进首页再试
    const wrap = $('heroHot');
    if (wrap) wrap.classList.add('is-waiting');   // 隐身但占位，不抖
  }
}

// 2026-12-17：服务端把形态元数据直出进页面壳（window.__DM_TYPE_META__，见 server.js injectTypeMetaBoot），
// 首屏同步套用、零请求；init() 里那句 await loadTypeMeta() 不再白等一个来回，/w/ 详情页的 route() 立刻开跑。
// 拿不到直出数据（异常/老页）时照旧回落 /api/type-meta。
function applyTypeMeta(meta) {
  if (!Array.isArray(meta) || !meta.length) return false;
  TYPES = ['全部', ...meta.map(t => t.name)];
  meta.forEach(t => {
    TYPE_ICONS[t.name] = t.icon || '✨';
    // 后台给形态配了图标 key 就用 SVG（单色、可随 CSS 转白），否则回退 emoji
    if (t.svg) TYPE_SVG[t.name] = t.svg;
  });
  return true;
}

async function loadTypeMeta() {
  if (!applyTypeMeta(window.__DM_TYPE_META__)) {
    try {
      applyTypeMeta(await (await fetch('/api/type-meta')).json());
    } catch { /* 用本地兜底列表 */ }
  }
  renderTypePicker();
  renderFilters();
}

function renderTypePicker() {
  const box = $('typePicker');
  if (!box) return;
  const checked = [...box.querySelectorAll('input[name="types"]:checked')].map(i => i.value);
  const names = TYPES.filter(t => t !== '全部');
  box.innerHTML = names.map((t, i) => {
    // 2026-11-18 起不再默认勾 Web：形态让作者自己选，全空提交时才校验「必选一个」
    const on = checked.length ? checked.indexOf(t) !== -1 : false;
    return `<label class="type-opt"><input type="checkbox" name="types" value="${escapeHtml(t)}"${on ? ' checked' : ''} /><span>${typeIcoHtml(t)} ${escapeHtml(t)}</span></label>`;
  }).join('')
  + `<button type="button" class="type-opt cat-add" id="typeAddBtn" title="创建并选择新形态"><span>＋ 新形态</span></button>`;
  // 「＋ 新形态」：展开起名输入框（不再保留「其他」兜底项，列表里没有的就直接建）
  const addBtn = $('typeAddBtn');
  if (addBtn) addBtn.onclick = e => {
    e.preventDefault();
    const inp = $('newTypeInput');
    if (inp) { inp.style.display = 'block'; inp.focus(); }
  };
}

// 精选区：数据没变就不动 DOM（静默刷新），避免闪烁与滚动位置跳动
let featuredSig = null; // 初始 null：精选为空时 sig='' 也不能命中，必须走到隐藏分支收起骨架
// 详情弹窗图片切换：封面图 + 宣传图合成一个列表，左右箭头循环
let galState = { list: [], offset: 1, idx: 0, arrowTop: null }; // offset：宣传图在 list 中的起始下标

// 2026-12-04：整页详情的大图高度跟图走，原来箭头按容器 50% 定位，切到高矮不同的图时
// 会跟着上下跳。第一次加载时把箭头钉在「首图中心距卡片顶部」这个位置，之后换图不再重算；
// 弹窗态大图区本来就是固定高度，不需要这道锁。
function lockGalleryArrowTop() {
  const media = $('detailMedia'), img = $('detailImg');
  if (!media || !img || galState.arrowTop != null || !img.offsetHeight) return;
  if (!document.body.classList.contains('on-work')) return;
  const pad = parseFloat(getComputedStyle(media).paddingTop) || 0;
  galState.arrowTop = pad + img.offsetHeight / 2;
  media.style.setProperty('--gal-arrow-top', galState.arrowTop + 'px');
}

function setDetailImage(i) {
  const { list, offset } = galState;
  if (!list.length) return;
  galState.idx = (i + list.length) % list.length;
  const img = $('detailImg');
  // 大图兜底：/t/1200/ 空壳时自动退回原图，避免偶发裂图（2026-12-22）
  setDetailImgSrc(img, list[galState.idx]);
  if (img.complete && img.offsetHeight) lockGalleryArrowTop();
  else img.addEventListener('load', lockGalleryArrowTop, { once: true });
  document.querySelectorAll('#detailGallery img').forEach((im, k) =>
    im.classList.toggle('active', offset + k === galState.idx));
  const active = document.querySelector('#detailGallery img.active');
  // 2026-12-04：原来用 scrollIntoView 让缩略图居中，但它会连带滚动整个页面；
  // 切换到更高的图片把缩略图顶出视口时，整张详情卡会突然上跳。只滚画廊自身。
  const gal = $('detailGallery');
  if (active && gal && gal.scrollWidth > gal.clientWidth) {
    const ga = gal.getBoundingClientRect(), aa = active.getBoundingClientRect();
    const left = Math.max(0, gal.scrollLeft + aa.left - ga.left + aa.width / 2 - gal.clientWidth / 2);
    gal.scrollTo({ left, behavior: 'smooth' });
  }
}
// 缩略图条两端箭头：只有在对应方向还能滚时才显示
function updateThumbArrows() {
  const gal = $('detailGallery');
  if (!gal || gal.style.display === 'none') return;
  const max = gal.scrollWidth - gal.clientWidth;
  $('thumbPrev').style.visibility = gal.scrollLeft > 2 ? 'visible' : 'hidden';
  $('thumbNext').style.visibility = max > 2 && gal.scrollLeft < max - 2 ? 'visible' : 'hidden';
}
// H5 手势：大图上左右滑动切换（缩略图条在手机上隐藏了，滑一滑是最顺手的翻图方式）
(function setupDetailSwipe() {
  const img = $('detailImg');
  if (!img) return;
  let sx = 0, sy = 0, tracking = false;
  img.addEventListener('touchstart', e => {
    if (galState.list.length < 2) return;
    const t = e.touches[0];
    sx = t.clientX; sy = t.clientY; tracking = true;
  }, { passive: true });
  img.addEventListener('touchend', e => {
    if (!tracking) return;
    tracking = false;
    const t = e.changedTouches[0];
    const dx = t.clientX - sx, dy = t.clientY - sy;
    // 横向位移够大且明显大于纵向，才算一次翻图，避免和上下滚动冲突
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      detailSwipeAt = Date.now();  // 刚滑完的 touchend 后浏览器还会补一个 click，别当成「点开全屏」
      setDetailImage(galState.idx + (dx < 0 ? 1 : -1));
    }
  }, { passive: true });
})();
// 详情大图全屏查看：点详情弹窗里的大图进入。与详情弹窗画廊共用 galState，
// 全屏里翻图（箭头 / ←→ 键 / 左右滑动）详情那张同步跟着走，关掉后无缝衔接；
// 点空白处或 Esc 关闭，右上角 ✕ 也行
let imgFullEl = null;
let detailSwipeAt = 0;
function openImgFull() {
  if (!galState.list.length || imgFullEl) return;
  const multi = galState.list.length > 1;
  const box = document.createElement('div');
  box.className = 'img-full';
  box.innerHTML = `
    <button class="img-full-close" title="关闭 (Esc)">✕</button>
    <img src="${escapeHtml(imgUrl(galState.list[galState.idx], 1600))}" alt="全屏大图" />
    ${multi ? '<button class="gal-arrow gal-prev" title="上一张 (←)">‹</button><button class="gal-arrow gal-next" title="下一张 (→)">›</button><span class="img-full-count"></span>' : ''}
    <span class="img-full-hint">点空白处或按 Esc 关闭${multi ? ' · 左右滑动翻图' : ''}</span>`;
  box.onclick = closeImgFull;
  box.querySelector('.img-full-close').onclick = e => { e.stopPropagation(); closeImgFull(); };
  // 全屏图要 1600 高清档；线上缩略服务还没这档时（THUMB_SIZES 未发新版）退回 1200 详情档；
  // 1200 也遇到空壳时再退回原图 —— 两级兜底，避免偶发裂图（2026-12-22）
  box.querySelector('img').onerror = function () {
    this.onerror = function () {
      this.onerror = null;
      const fb = galState.list[galState.idx];
      if (fb && fb.indexOf('/uploads/') === 0 && this.src !== new URL(fb, location.href).href) this.src = fb;
    };
    this.src = imgUrl(galState.list[galState.idx], 1200);
  };
  document.body.appendChild(box);
  imgFullEl = box;   // 先挂上再刷内容：imgFullShow 里要查 imgFullEl，顺序反了首帧计数会是空的
  if (multi) {
    box.querySelector('.gal-prev').onclick = e => { e.stopPropagation(); imgFullShow(galState.idx - 1); };
    box.querySelector('.gal-next').onclick = e => { e.stopPropagation(); imgFullShow(galState.idx + 1); };
    imgFullShow(galState.idx); // 把「1 / N」计数刷出来
    // 左右滑动翻图：和详情弹窗大图同款手势、同款阈值
    let sx = 0, sy = 0, tracking = false;
    box.addEventListener('touchstart', e => {
      const t = e.touches[0];
      sx = t.clientX; sy = t.clientY; tracking = true;
    }, { passive: true });
    box.addEventListener('touchend', e => {
      if (!tracking) return;
      tracking = false;
      const t = e.changedTouches[0];
      const dx = t.clientX - sx, dy = t.clientY - sy;
      if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.5)
        imgFullShow(galState.idx + (dx < 0 ? 1 : -1));
    }, { passive: true });
  }
  lockScroll();
  document.addEventListener('keydown', imgFullKey);
}
function imgFullShow(i) {
  if (!imgFullEl || !galState.list.length) return;
  setDetailImage(i);  // 详情弹窗那张一起同步（弹窗在全屏层底下看不见，但关掉后就在这张上）
  const im = imgFullEl.querySelector('img');
  // 每次换图都要重挂两级兜底：1600 没上线退 1200，1200 空壳再退原图（2026-12-22）
  im.onerror = function () {
    this.onerror = function () {
      this.onerror = null;
      const fb = galState.list[galState.idx];
      if (fb && fb.indexOf('/uploads/') === 0 && this.src !== new URL(fb, location.href).href) this.src = fb;
    };
    this.src = imgUrl(galState.list[galState.idx], 1200);
  };
  im.src = imgUrl(galState.list[galState.idx], 1600);
  const cnt = imgFullEl.querySelector('.img-full-count');
  if (cnt) cnt.textContent = (galState.idx + 1) + ' / ' + galState.list.length;
}
function closeImgFull() {
  if (!imgFullEl) return;
  imgFullEl.remove();
  imgFullEl = null;
  unlockScroll();
  document.removeEventListener('keydown', imgFullKey);
}
function imgFullKey(e) {
  if (e.key === 'Escape') closeImgFull();
  else if (e.key === 'ArrowLeft') imgFullShow(galState.idx - 1);
  else if (e.key === 'ArrowRight') imgFullShow(galState.idx + 1);
}
// 精选入选理由：告诉用户「它为什么被选进来」，而不是只丢一堆数据。
// 后端按 分数 = 获赞×2 + 收藏×3 + 评论×3 + 访客×1（超40人按0.4折算） + 跳转×0.1 + 回访加分 逐项算，
// （2026-12-04 起灯火不计分；回访加分 = 回访次数×0.01，第 2 次打开起算、同一人最多 10 次，最多 +0.1；它进总分但不进下面这个理由挑选）
// 哪个乘完权重最大就给哪个徽章（tip/fav/like/cmt/uv）；全零走 new。
// （edit「编辑精选」已停用：后台手选不再进这 20 个名额，这一格留给老缓存兜底）
const FEAT_REASONS = {
  pick: { text: '本周热门', cls: 'is-pick', tip: '综合热度不错的作品之一' },
  edit: { text: '编辑精选', cls: 'is-pick', tip: '编辑手动收录的作品' },
  like: { text: '人气最高', cls: 'is-like', tip: '近 14 天获赞最多的作品之一' },
  fav: { text: '收藏飙升', cls: 'is-fav', tip: '近 14 天被收藏最多的作品之一' },
  cmt: { text: '话题热议', cls: 'is-cmt', tip: '近 14 天被评论最多的作品之一' },
  // tip「灯火最亮」2026-12-04 起服务端不再生成，映射留着兜底老缓存里已生成的角标
  tip: { text: '灯火最亮', cls: 'is-tip', tip: '近 14 天收到灯火支持最多的作品之一' },
  uv: { text: '本周热看', cls: 'is-uv', tip: '近 14 天打开人数最多的作品之一' },
  // 旧缓存里可能还有 fresh；2026-11-30 起不再让用户看到「最近新上」，先按新晋上榜兜底
  fresh: { text: '新晋上榜', cls: 'is-new', tip: '综合热度不错，本周新进入精选' },
  ai: { text: '新晋上榜', cls: 'is-new', tip: 'AI 正在根据作品详情生成标签' },
  new: { text: '新晋上榜', cls: 'is-new', tip: '综合热度不错，本周新进入精选' }
};
// 2026-11-30：四字标签收 4 个字符（汉字优先，AI/3D 缩写算 1 个）；服务端写入前已校验，这里再守一道
const FEAT_AI_RE = /^[A-Za-z0-9\u3400-\u9fff]{4}$/;
function validFeatAiText(v) {
  const s = String(v || '');
  return FEAT_AI_RE.test(s) ? s : '';
}
function featReasonHtml(w) {
  // 单件作品的独立标签优先（2026-11-17 晚：每件作品一个标签，与 server.js 的 ssrFeatReasonHtml 同一套内联样式，接管时不会闪）
  const t = w.featTag && w.featTag.text ? w.featTag : (w.featManual && FEAT_TAG && FEAT_TAG.text ? FEAT_TAG : null);
  if (t) {
    return `<span class="feat-reason" style="color:${t.color};background:${t.bg};border-color:${t.border}" title="站长推荐">${escapeHtml(t.text)}</span>`;
  }
  // 原来「最近新上」那一格：有 AI 四字标签就显示它，没生成好时走数据角标兜底
  const ai = w.featReason === 'ai' ? validFeatAiText(w.featAiTag) : '';
  if (ai) return `<span class="feat-reason is-new" title="AI 根据作品详情生成的四字标签">${escapeHtml(ai)}</span>`;
  const r = FEAT_REASONS[w.featReason] || FEAT_REASONS.new;
  return `<span class="feat-reason ${r.cls}" title="${r.tip}">${r.text}</span>`;
}
// 2026-12-17 站长：首页右栏「本周精选」列表补出后台那颗 AI 打的短标签。
// 独立标签（featTag：每日 AI 重生成 / 站长手打）优先，没设回落 AI 四字标签（featAiTag）；
// 两样都没有就留空——不拿「本周热看 / 人气最高」这类数据角标凑数（站长嫌元词）。
// 只在桌面 ≥1024 的右栏列表显示（style.css 只在那放出 .feat-title-tag），其他版面/手机端不重复露。
function featTitleTagHtml(w) {
  // 2026-12-24 站长：右栏列表标签统一样式——不论标签来自独立标签还是 AI 四字标签，
  // 一律用同一套胶囊配色（FEAT_TAG 默认靛紫），不再让 AI 标签走 .is-new 中性灰、在浅色主题下看着像裸文字。
  const t = w.featTag && w.featTag.text ? w.featTag : null;
  const ai = t ? '' : validFeatAiText(w.featAiTag);
  const text = t ? t.text : ai;
  if (!text) return '';
  const c = FEAT_TAG || { color: '#5b5bd6', bg: '#eeedff', border: '#ddd9ff' };
  const tip = t ? 'AI 生成的短标签' : 'AI 根据作品详情生成的四字标签';
  return `<span class="feat-reason feat-title-tag" style="color:${c.color};background:${c.bg};border-color:${c.border}" title="${tip}">${escapeHtml(text)}</span>`;
}
// AI 四字标签是后台异步生成的：首屏/接口第一次拿到数据时可能还没好。
// 只给那几张卡补一次角标，不重画整排 —— 整排替换会让轮播位置和 hover 都抖一下。
function refreshPendingFeatAi(list) {
  const pending = (list || []).filter(w => w && w.featFresh && !w.featTag && !validFeatAiText(w.featAiTag));
  if (!pending.length) return;
  let tries = 0;
  const tick = async () => {
    tries++;
    try {
      const data = await (await fetch('/api/featured', { cache: 'no-store' })).json();
      const byId = new Map((data.list || []).map(w => [w.id, w]));
      let left = 0;
      for (const w of pending) {
        const text = validFeatAiText(byId.get(w.id) && byId.get(w.id).featAiTag);
        if (!text) { left++; continue; }
        w.featAiTag = text;
        w.featReason = 'ai';
        for (const el of document.querySelectorAll('.featured-card')) {
          if (el.dataset.id === w.id) {
            // .feat-sub 在 DOM 里排在 .featured-body 前面，显式限定在 .feat-sub 里找，别误改标题后的右栏胶囊
            const badge = el.querySelector('.feat-sub .feat-reason');
            if (badge) badge.outerHTML = featReasonHtml(w);
            // 2026-12-17：右栏列表的标题胶囊同步补上（原先只有 .feat-sub 那颗角标）
            const title = el.querySelector('.featured-title');
            const tagHtml = featTitleTagHtml(w);
            if (title && tagHtml) {
              const oldTag = title.querySelector('.feat-title-tag');
              if (oldTag) oldTag.outerHTML = tagHtml;
              else title.insertAdjacentHTML('beforeend', tagHtml);
            }
          }
        }
      }
      if (!left || tries >= 3) return;
    } catch { /* 补角标失败就保持兜底文案，不影响卡片点击 */ }
    setTimeout(tick, 3000);
  };
  setTimeout(tick, 2000);
}
// 精选卡的作者行：首字母头像 + 昵称（和主列表卡片保持一致的「作者在场」）
function featAuthorHtml(w) {
  const name = anamePlain(w);
  return `<span class="feat-author" title="作者 ${escapeHtml(name)}">${avaChip(w)}<span class="fa-name">${escapeHtml(name)}</span></span>`;
}

// 「本周精选」一行 = 分数前 N（后台配置 featuredCfg.top，默认 25；规则气泡的 N 也从服务端取值）＋ 站长增补（占位、剔除末位） − 站长移出（后位递补），总数恒为 N；
// 展示位每天轮换一次、当天固定（2026-11-16 改口径，服务端 featuredDayList 出榜，
// 前端按接口给的顺序原样画）；`.feat-no` 只是展示位序号，不是分数名次——
// 固定名次由日榜 / 新作7日榜承担（2026-12-07 日榜上线后口径分开；2026-12-08 周榜回退）。
// 不设互动门槛、不按作者去重；增补件同样参与洗牌、不排前面，
// 角标按「独立标签 > 增补默认标签 > 自动角标」三级回落（见 featReasonHtml）。
// 卡上的数据是累计口径（打开次数 / 看过人数都是全历史），近 14 天数据只用于选谁进来；
// 精选卡版式：首页「本周精选」和发现页共用（点击开详情由调用方绑定）
// 灰字 2026-12-04d 起优先作者手填的一句话 titleTag，没填才回落服务端按句读切好的 featLine
// （约 42 字、收在标点），再没有才用 160 字 introText；SSR 直出同口径（server.js ssrFeatCard）。
// 2026-11-25 三改：站长说二改把卡削瘦了，恢复「推荐标签 + 作者」行；数据行标签压成「次 / 人」，
// 图标和 hover 提示仍说明口径；
// 240px 窄卡里两三位数加收藏数时，原来的「次打开 / 人看过」会顶到卡片右边框。
function featCardHtml(w, i) {
  return `
      <div class="featured-card" data-id="${w.id}" role="button" tabindex="0">
        <span class="feat-no">${i + 1}</span>
        <img src="${imgUrl(w.thumb, 400)}" srcset="${imgSet(w.thumb)}" sizes="(max-width: 640px) 45vw, 240px" alt="${escapeHtml(w.title)}" loading="lazy" />
        <div class="feat-sub">${featReasonHtml(w)}${featAuthorHtml(w)}</div>
        <div class="featured-body">
          <!-- 2026-12-04d 名字/一句话分两行：第一行 titleName 回落 title，第二行 titleTag 回落 featLine → introText。
               之前第一行是完整 title（名字+一句话挤一起）、第二行是正文首句 featLine，站长说层级不对。
               title 属性（hover 提示）仍给完整标题，不丢信息；SSR 直出同口径（server.js ssrFeatCard）。
               2026-12-17：名字包一层 .feat-name，标题行右侧补 .feat-title-tag（右栏列表显示 AI 短标签，其余版面隐藏）。 -->
          <div class="featured-title" title="${escapeHtml(w.title)}"><span class="feat-name">${escapeHtml(w.titleName || w.title)}</span>${featTitleTagHtml(w)}</div>
          ${(w.titleTag || w.featLine || w.introText) ? `<div class="featured-intro">${escapeHtml(w.titleTag || w.featLine || w.introText)}</div>` : ''}
          <div class="featured-meta" title="累计：详情页被打开 ${w.pvAll || 0} 次，共 ${w.uvAll || 0} 位访客打开过（同一人只算 1 个，作者本人打开不计）"><span class="fm-i" title="累计被打开的次数：同一个人反复打开也会累加"><span class="ico s-ico">${ic('eye')}</span>${w.pvAll || 0} 次</span><span class="fm-i" title="累计有多少人打开过：同一个人只算 1 个，作者本人打开不计"><span class="ico s-ico">${ic('person')}</span>${w.uvAll || 0} 人</span>${(w.favs || 0) > 0 ? `<span class="fm-i fm-fav" title="被收藏次数"><span class="ico s-ico">${ic('star')}</span>${w.favs}</span>` : ''}</div>
        </div>
        <span class="feat-arrow"><span class="ico">${ic('arrowout')}</span></span>
      </div>`;
}

// 精选卡的点击 / 键盘交互：整批渲染和「接管服务端直出的卡」共用这一份
function bindFeatCards(row) {
  row.querySelectorAll('.featured-card').forEach(el => {
    if (el._featBound) return;   // 接管时别重复绑（重复绑会一次点出两次 openWork）
    el._featBound = 1;
    el.addEventListener('click', () => {
      // 在简介上拖选了文字就别当点击处理：否则复制一句文案顺手把详情弹窗打开了
      const sel = window.getSelection ? String(window.getSelection()) : '';
      if (sel && sel.trim()) return;
      openWork(el.dataset.id);
    });
    // 卡片是 div（不是链接），键盘用户 Tab 得到、回车/空格也得打得开
    el.addEventListener('keydown', e => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      openWork(el.dataset.id);
    });
  });
}

// 首屏直出接管（2026-11-15）：HTML 里已经有服务端画好的本周精选卡，数据也从 #dm-boot 带来了。
// 这里只补事件、不重画——重画会多一次 20 张卡的 DOM 替换，首屏最不该抖的就是这一块。
// 校验不过（DOM 与数据对不上 / 不是同一批）就返回 false，走原来的接口渲染，宁慢不乱。
let bootFeatUsed = false;
let bootFeatSkipFetch = false;   // 接管后放过一次刷新请求（见 loadFeatured）
function adoptSsrFeatured() {
  const row = $('featRow');
  const list = BOOT && Array.isArray(BOOT.featured) ? BOOT.featured : null;
  if (!row || !list || !list.length) return false;
  const cards = row.querySelectorAll('.featured-card');
  if (cards.length !== list.length) return false;
  const ids = list.map(w => w.id).join(',');
  if (Array.from(cards, el => el.dataset.id).join(',') !== ids) return false;
  featuredSig = ids;
  $('featuredSection').hidden = false;
  bindFeatCards(row);
  setupFeatInfo();
  setupFeatCarousel();
  setupFeatRail();
  updateFeatNav();
  refreshPendingFeatAi(list);
  bootFeatUsed = true;
  bootFeatSkipFetch = true;
  return true;
}

async function loadFeatured() {
  // 英文模式下首屏直出那批卡是中文口径的顺序，不能接管——放它过去就没机会把海外作品提前了。
  // 代价是英文访客多一次 /api/featured 请求（17KB），换来的是首选内容对得上口味。
  if (!isEnLang() && !bootFeatUsed && adoptSsrFeatured()) return;
  // 首屏刚接管完，pageshow / focus 会立刻再触发一次刷新——那份数据就是这次请求现算的，
  // 没必要在同一秒里再拉一遍（17KB）。只放过这一次，之后照旧走接口校正。
  if (bootFeatSkipFetch) { bootFeatSkipFetch = false; return; }
  try {
    const data = await (await fetch('/api/featured', { cache: 'no-store' })).json();
    // 规则气泡里的 N 跟后台配置走：SSR 已按 featuredCfg.top 直出，这里兜住「后台改了个数、
    // 页面还开着」的情况；接口没带 top（老版本线上）就保留原值，别把文案改坏（2026-12-07）。
    const topEl = $('featTopN');
    if (topEl && Number(data.top) >= 4 && Number(data.top) <= 60) topEl.textContent = String(Math.round(data.top));
    // 英文模式：海外作品（有中英切换 / 纯英文站）提到精选前排，其余顺序不动（2026-12-03）
    const list = preferOverseas(Array.isArray(data.list) ? data.list : []);
    // 增补默认标签也进签名：后台换了默认标签文字/颜色时，就算榜单成员没变也要重画一次
    if (data.tag !== undefined) FEAT_TAG = data.tag || null;
    const tagSig = FEAT_TAG ? FEAT_TAG.text + '|' + FEAT_TAG.color : '';
    // 每件作品的独立标签（featTag）同样进签名：只改某一件的标签也要重画
    const sig = list.map(w => w.id + (w.featTag && w.featTag.text ? '~' + w.featTag.text + w.featTag.color : '') + (w.featAiTag ? '~ai' + w.featAiTag : '')).join(',') + '|' + tagSig;
    if (sig === featuredSig) return;
    featuredSig = sig;
    const section = $('featuredSection');
    const row = $('featRow');
    if (!list.length) {
      row.innerHTML = '';
      section.hidden = true;   // 别用 style.display：内联样式会压掉移动端隐藏整个区块的媒体查询
      return;
    }
    section.hidden = false;
    const keepLeft = row.scrollLeft;   // 原地替换内容时保留轮播位置，不把用户拉回第一张
    row.innerHTML = list.map(featCardHtml).join('');
    bindFeatCards(row);
    setupFeatInfo();
    setupFeatCarousel();
    setupFeatRail();
    row.scrollLeft = keepLeft;
    updateFeatNav();
    refreshPendingFeatAi(list);
  } catch {
    // 首次加载失败：骨架卡会一直转下去，首屏看着像卡死。换一行可点的重试，别自动重试刷接口。
    if (!featuredSig) {
      const row = $('featRow');
      if (row && row.querySelector('.feat-sk')) {
        row.innerHTML = '<button type="button" class="feat-retry" id="featRetry">精选没加载出来，点这里再试一次</button>';
        const btn = $('featRetry');
        if (btn) btn.onclick = () => { btn.disabled = true; loadFeatured(); };
      }
    }
  }
}

// 规则说明（ⓘ）：桌面端悬停即弹（CSS），触屏/键盘走点按开关；点空白处或 Esc 关闭
function setupInfoPop(wrapId, btnId) {
  const wrap = $(wrapId), btn = $(btnId);
  if (!wrap || !btn || btn._infoInit) return;
  btn._infoInit = 1;
  // 屏幕边缘回弹：窄屏（H5）下气泡可能伸出右边缘被截断，打开时测一下，超边就平移
  const clampPop = () => {
    const pop = wrap.querySelector('.feat-info-pop');
    if (!pop) return;
    pop.style.left = '';   // 先还原，再按当前布局测
    const r = pop.getBoundingClientRect();
    if (!r.width) return;
    const pad = 8;
    // 用布局视口宽而不是 innerWidth：手机端有页面缩放/滚动条时 innerWidth 会失真
    const vw = document.documentElement.clientWidth || window.innerWidth;
    const overR = r.right - (vw - pad);
    const overL = pad - r.left;
    if (overR > 0) pop.style.left = (parseFloat(getComputedStyle(pop).left) - overR) + 'px';
    else if (overL > 0) pop.style.left = (parseFloat(getComputedStyle(pop).left) + overL) + 'px';
  };
  btn.addEventListener('click', e => {
    e.stopPropagation();
    const open = wrap.classList.toggle('open');
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) clampPop();
  });
  document.addEventListener('click', e => {
    if (!wrap.classList.contains('open') || wrap.contains(e.target)) return;
    wrap.classList.remove('open');
    btn.setAttribute('aria-expanded', 'false');
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || !wrap.classList.contains('open')) return;
    wrap.classList.remove('open');
    btn.setAttribute('aria-expanded', 'false');
  });
}
function setupFeatInfo() {
  setupInfoPop('featInfo', 'featInfoBtn');      // 本周精选规则
  setupInfoPop('countInfo', 'countInfoBtn');    // 全部作品排序说明（等概率随机，见 index.html countInfo 气泡）
  setupInfoPop('titleInfo', 'titleInfoBtn');    // 投稿表单「作品名字」旁的标题写法提示（触屏/键盘走点按，桌面 hover 即弹）
  const rl = $('resetSeenLink');
  if (rl) rl.onclick = wanderResetSeen;         // 气泡里给的「反悔」入口，跟池空状态共用一段逻辑
  const rb = $('listResetSeen');
  if (rb) rb.onclick = wanderResetSeen;         // 2026-12-07 计数行常驻入口：不用先点开气泡再找
}

// 精选轮播：左右箭头 + 拖拽滚动（一行 10 张，窄屏滑动看）
function setupFeatCarousel() {
  const row = $('featRow');
  const prev = $('featPrev'), next = $('featNext');
  const step = () => {
    const card = row.querySelector('.featured-card');
    return card ? (card.offsetWidth + 14) * 2 : 400;
  };
  prev.onclick = () => row.scrollBy({ left: -step(), behavior: 'smooth' });
  next.onclick = () => row.scrollBy({ left: step(), behavior: 'smooth' });
  // 进度条：拖动滑块 / 点轨道空白处直接定位（只绑定一次）
  setupFeatBar(row);
  updateFeatNav();
  // 鼠标按住拖拽滑动（拖动中禁用卡片点击，松手即恢复）；只绑定一次
  if (!row._dragInit) {
    row._dragInit = 1;
    let down = null;
    // 按在简介上时让位给文字拖选：不接管滚动，让浏览器正常选字（简介已放开 user-select）
    row.addEventListener('pointerdown', e => {
      down = { x: e.clientX, l: row.scrollLeft, onIntro: !!(e.target.closest && e.target.closest('.featured-intro')) };
    });
    window.addEventListener('pointermove', e => {
      if (!down || down.onIntro) return;
      const dx = e.clientX - down.x;
      if (Math.abs(dx) > 6) { row.classList.add('dragging'); row.scrollLeft = down.l - dx; }
    });
    window.addEventListener('pointerup', () => { down = null; row.classList.remove('dragging'); });
  }
  // 鼠标滚轮横滑（2026-11-26）：光标停在精选轨道上滚时先横着走，到头/到尾就放行页面继续上下滚，
  // 否则「只想往下滚」的人会被卡在这一行。只接管 deltaY——触控板的 deltaX 由浏览器原生横滑处理，
  // 两边都管会滚两遍。pointer:coarse（触屏）没有滚轮，原生触摸滚动照旧。
  if (!row._wheelInit) {
    row._wheelInit = 1;
    row.addEventListener('wheel', e => {
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY) || !e.deltaY) return;
      const max = row.scrollWidth - row.clientWidth;
      if (max <= 4) return;
      const atLeft = row.scrollLeft <= 0, atRight = row.scrollLeft >= max - 1;
      if ((e.deltaY < 0 && atLeft) || (e.deltaY > 0 && atRight)) return;
      e.preventDefault();
      row.scrollLeft += e.deltaY;
    }, { passive: false });
  }
  // 键盘左右键：焦点在任意一张卡上时按 ←/→ 翻两格，和箭头按钮同一个步长
  if (!row._keyInit) {
    row._keyInit = 1;
    row.addEventListener('keydown', e => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      row.scrollBy({ left: (e.key === 'ArrowRight' ? 1 : -1) * step(), behavior: 'smooth' });
    });
  }
}

/* ============ 右栏分页轮换（2026-12-04 站长定）============
   桌面 ≥1024 竖栏每屏 6 条、底部圆点、自动轮换；窄屏精选仍是通栏横滑，不受影响。
   圆点数 = ceil(总数/6)（25 条 → 5 个点）；末页不满 6 条时窗口上移补齐，每个点都看满 6 条。
   翻页按真实卡片 offsetTop 定位（紧凑卡有无简介高度不同，不按等高硬算）。
   2026-12-04d 站长：点圆点改「左右滑动」切换，不再上下滚动——上下滚时相邻两批
   同时露半截、层次糊在一起；整批水平滑出/滑入，一批走干净下一批才从反方向进来。
   轮换周期复用首屏叠层卡的换卡间隔（后台「本周精选配置」BOOT.heroCycleSec，5~120 秒兜底）。
   hover 暂停、切走标签页 / SPA 切到别的视图跳过这一拍；loadFeatured 重渲染或跨断点
   resize 都会整页重建（idx 归零可接受）。 */
const FEAT_RAIL_PAGE = 6;
let featRailTimer = null;
let featPageIdx = 0;   // 2026-12-21 站长：内容优先右栏「本周精选」当前页码（0 起），翻页 / resize / 重渲染共用
function setupFeatRail() {
  const row = $('featRow'), dotsBox = $('featDots'), section = $('featuredSection');
  if (featRailTimer) { clearInterval(featRailTimer); featRailTimer = null; }
  if (!row || !dotsBox || !section || section.hidden) return;
  const reset = () => { dotsBox.hidden = true; dotsBox.innerHTML = ''; row.style.maxHeight = ''; row.style.overflowY = ''; };
  // 2026-12-16 内容优先：右栏改为固定六条文字精选，不再套用六条分页轮播，避免空跑定时器。
  if (document.querySelector('.hero-content-first')) {
    reset();
    // 2026-12-21 站长：把「换一批」（无边界随机轮转、用户不知道总共几批）改成左右翻页 + 页码。
    // 接口榜单保持原顺序，按每页 6 条真实分页：页数 = ceil(总数/6)，当前页 X/N 直接显示。
    // 序号沿用服务端给的展示位序号（1..N），不重排、不改文案——金银铜/名次口径一律不动。
    // 翻页只切换 nth-child 的显示区间（靠 JS 给卡片加 .feat-pg-hide），不碰 DOM 顺序，
    // 这样 SSR 直出的卡、点击绑定、规则气泡全都稳定，跨断点 resize 也能整页重建。
    const pager = $('featPager'), label = $('featPageLabel');
    const prevBtn = $('featPagePrev'), nextBtn = $('featPageNext');
    if (!pager || !prevBtn || !nextBtn || !label) return;
    const cards = Array.from(row.querySelectorAll('.featured-card'));
    if (!cards.length) return;
    // 告诉 CSS 进入「JS 分页接管」模式：右栏卡片默认全隐，只看带 .feat-pg-on 的当前页 6 张。
    // 窄屏这条 CSS 在 @media(min-width:1024px) 内不生效，通栏横滑照旧，不受影响。
    const side = $('homeFeatSide');
    if (side) side.setAttribute('data-feat-paged', '1');
    const pageCount = Math.max(1, Math.ceil(cards.length / FEAT_RAIL_PAGE));
    if (featPageIdx >= pageCount) featPageIdx = pageCount - 1;
    const paint = () => {
      cards.forEach((card, i) => {
        const inPage = i >= featPageIdx * FEAT_RAIL_PAGE && i < (featPageIdx + 1) * FEAT_RAIL_PAGE;
        card.classList.toggle('feat-pg-on', inPage);
      });
      label.textContent = (featPageIdx + 1) + ' / ' + pageCount;
      prevBtn.disabled = featPageIdx <= 0;
      nextBtn.disabled = featPageIdx >= pageCount - 1;
      pager.hidden = pageCount <= 1;   // 只有一页就别显示「1 / 1」和灰按钮
    };
    // 每次 setupFeatRail 都重新绑定（loadFeatured 重绘后行节点还是老的、按钮节点不变），
    // 但 pageCount 是当次闭包算的，所以用 onclick 覆盖，避免累加监听器。
    prevBtn.onclick = () => {
      if (featPageIdx <= 0) return;
      featPageIdx--; paint();
    };
    nextBtn.onclick = () => {
      if (featPageIdx >= pageCount - 1) return;
      featPageIdx++; paint();
    };
    paint();
    return;
  }
  // 2026-12-04 修：/w/ 等内页是整页模式，#homeView 被 CSS display:none。
  // 这时量到的卡片 rect 全是 0，会把 maxHeight 写成 0px 并建好圆点；
  // 之后 SPA 回首页，loadFeatured 因签名没变直接早退，右栏就只剩一条空壳 + 圆点。
  // 不可见时干脆不测量、不建点，回首页由 route() 再调一次重建。
  if (!section.offsetParent) { reset(); return; }
  // 窄屏 / 精选不足一屏：不裁切、不轮换，通栏横滑照旧
  if (!window.matchMedia('(min-width:1024px)').matches) { reset(); return; }
  const cards = Array.from(row.querySelectorAll('.featured-card'));
  if (cards.length <= FEAT_RAIL_PAGE) { reset(); return; }
  // 2026-12-04d 左右滑动切页：先归零再量偏移，避免 resize 重建时带着旧 scrollTop 算出错的 tops；
  // 顺手取消上一次切页可能还在跑的位移动画（同一批 DOM 复用，残留 forwards 会让卡片透明）。
  row.scrollTop = 0;
  if (row.getAnimations) row.getAnimations({ subtree: true }).forEach(a => a.cancel());
  const rowTop = row.getBoundingClientRect().top;
  const topOf = el => el.getBoundingClientRect().top - rowTop;
  const pageCount = Math.ceil(cards.length / FEAT_RAIL_PAGE);
  // 每页起点索引 = 第 i×6 张；末页起点上移到「倒数第 6 张」，保证每页都是整 6 条。
  // starts 与 tops 分开留着：tops 给 scrollTop 落位，starts 给左右动画取「当前页那 6 张卡」。
  const starts = Array.from({ length: pageCount }, (_, i) =>
    Math.min(i * FEAT_RAIL_PAGE, cards.length - FEAT_RAIL_PAGE));
  const tops = starts.map(s => topOf(cards[s]));
  row.style.overflowY = 'hidden';               // 自动轮换接管翻页，不给手动滚动
  // 每屏高度 = 本页第 6 张卡底边 − 本页第 1 张卡顶边（两页都是整 6 条）。
  // 2026-12-04e 修「底下多露一条」：原来按 topOf(cards[6])（第 7 张上缘、scrollTop=0 基准）
  // 算 maxHeight，但 land() 把 scrollTop 设成 tops[0]（第 1 张上缘，吃掉了 row 的 4px 顶部 padding），
  // 卡片整体上移 4px → 第 7 张卡露 ~4px 边。改成用卡片自身底边量，与 scrollTop 基准无关。
  const pageLast = cards[FEAT_RAIL_PAGE - 1];
  row.style.maxHeight = (topOf(pageLast) + pageLast.getBoundingClientRect().height - tops[0]) + 'px';
  dotsBox.innerHTML = tops.map((_, i) =>
    '<button type="button" class="feat-dot" aria-label="精选第 ' + (i + 1) + ' 页"></button>').join('');
  dotsBox.hidden = false;
  const dots = Array.from(dotsBox.children);
  let idx = 0, curPage = 0, sliding = false;
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  // 左右滑动切页：当前 6 张先水平滑出+淡出 → 瞬间换 scrollTop → 新 6 张从反方向滑入。
  // 只在视觉上做水平位移，DOM 仍是竖排 + scrollTop 裁切，不动 SSR 直出和卡片结构。
  // animate 首参=false 用于初始化/兜底直接落位，不播动画（首屏不能闪）。
  const paint = (animate) => {
    dots.forEach((d, i) => {
      d.classList.toggle('is-active', i === idx);
      d.setAttribute('aria-current', i === idx ? 'true' : 'false');
    });
    const land = () => { row.scrollTop = tops[idx]; curPage = idx; };
    if (!animate || reduce || !row.animate) { land(); return; }
    if (sliding) {   // 动画中又点了点：撤掉在跑的动画，直接落到最新目标页
      if (row.getAnimations) row.getAnimations({ subtree: true }).forEach(a => a.cancel());
      sliding = false; land(); return;
    }
    const dir = idx > curPage ? 1 : -1;   // 1=往后翻（旧页向左出）/ -1=往前翻（旧页向右出）
    const oldCards = cards.slice(starts[curPage], starts[curPage] + FEAT_RAIL_PAGE);
    sliding = true;
    const D = 240, DX = 34;
    const outs = oldCards.map(c => c.animate(
      [{ transform: 'translateX(0)', opacity: 1 }, { transform: 'translateX(' + (-dir * DX) + 'px)', opacity: 0 }],
      { duration: D, easing: 'ease-in', fill: 'forwards' }));
    Promise.all(outs.map(a => a.finished)).then(() => {
      land();                                    // 换页：旧卡已淡出，新卡未起动画，同帧无闪
      outs.forEach(a => a.cancel());             // 撤 forwards，旧卡恢复（已滚出视口，看不见）
      const newCards = cards.slice(starts[idx], starts[idx] + FEAT_RAIL_PAGE);
      const ins = newCards.map(c => c.animate(
        [{ transform: 'translateX(' + (dir * DX) + 'px)', opacity: 0 }, { transform: 'translateX(0)', opacity: 1 }],
        { duration: D, easing: 'ease-out' }));
      Promise.all(ins.map(a => a.finished)).then(() => { sliding = false; }).catch(() => { sliding = false; });
    }).catch(() => { outs.forEach(a => a.cancel()); sliding = false; land(); });
  };
  const arm = () => {
    if (featRailTimer) clearInterval(featRailTimer);
    const ms = Math.min(120000, Math.max(5000, Math.round((Number(BOOT && BOOT.heroCycleSec) || 20) * 1000)));
    featRailTimer = setInterval(() => {
      if (document.hidden || !section.offsetParent) return;   // 切走标签页 / 别的视图：跳过这一拍
      idx = (idx + 1) % pageCount;
      paint(true);
    }, ms);
  };
  dots.forEach((d, i) => d.addEventListener('click', () => { idx = i; paint(true); arm(); }));
  // 鼠标悬停暂停（条目本身可点，自动滚走很烦），移出继续
  row.onmouseenter = () => { if (featRailTimer) { clearInterval(featRailTimer); featRailTimer = null; } };
  row.onmouseleave = arm;
  paint(false);
  arm();
  // 跨断点 resize：整页重建。只挂一次
  if (!row._railResizeInit) {
    row._railResizeInit = 1;
    let t = null;
    window.addEventListener('resize', () => { clearTimeout(t); t = setTimeout(() => setupFeatRail(), 200); });
  }
}
/* ============ 首屏叠层轮播（2026-11-27）============
   数据取自 #dm-boot 里的 BOOT.heroPool（服务端直出的混合池：付费自荐「自荐」+ 注册有佣金
   「企业认证」+ 高光榜前 20「高光榜前20」+ 12-11 追加的四类榜单「七日飙升 / 总榜 / 30日榜 /
   周榜 / 30日飙升」，12-12 起「猜你喜欢」整类撤出，挪到随便逛逛最前面几张）。
   池子按「前 1 后 4」（11-27 站长定，原前 1 后 3）叠放：最前一张显示标题与人数（端正），其余按层级错位 / 缩放 / 微斜
   （12-07 收小为 1.5°/-2°/2°/-1.5°、y 步进 22→14：下层卡底边不再把首屏撑高，右栏避让 margin 同步撤销）；
   换一张的间隔默认 20 秒（站长 2026-11-26 定，原来 4.2 秒太赶），11-27 起可在
   后台「本周精选配置」里改（5~120 秒，随 #dm-boot 下发）；鼠标进卡 / 键盘聚焦 / 切走窗口 /
   整块滚出视口都只是暂停进度，回来接着走（不再从头 0 秒）。手工点指示段则从 0 重新走满。
   点指示段手动翻。付费自荐那几张轮到时走 adTrack 曝光埋点、点击也报一次。
   只在 ≥1024px 显示（窄屏 CSS 藏掉整块）；开了减弱动效就不自动轮播、也不做位移动画。 */
let heroDeckCtrl = null;   // 只在切回首页时 restore / 投放者 peekWork；不再补「猜你喜欢」卡
// 非首页直达（/?q= 搜索落地页、/w/ 作品页等 SSR 页）服务端不下发 #dm-boot，
// 启动时拿不到池子。这里留一个异步兜底位：切回首页时现补一批，
// 不再把整块永久隐藏（2026-11-27 站长反馈「切路由后这块经常丢失」）。
// 2026-12-12 站长反馈「切页回来日榜第几/周榜第几的角标丢了」：原来兜底拉的是 /api/featured
// （本周精选），它没有 kind/rank 字段，画出来的卡自然一个角标都没有。
// 现在先拉 /api/hero/pool（服务端 heroShowcaseRows，跟 SSR 的 BOOT.heroPool 同一份混合池，
// 带 kind/rank），失败才退回 /api/featured 保证有内容。
let heroPoolFallback = null;
let heroFallbackPending = false;
async function ensureHeroFallback() {
  if (heroFallbackPending || heroPoolFallback || heroDeckCtrl) return;
  heroFallbackPending = true;
  try {
    let rows = [];
    try {
      const r = await fetch('/api/hero/pool', { cache: 'no-store' });
      if (r.ok) {
        const d = await r.json();
        if (Array.isArray(d.list)) rows = d.list.filter(w => w && w.id);
      }
    } catch { /* 落到下面的精选兜底 */ }
    if (rows.length < 2) {
      const r2 = await fetch('/api/featured', { cache: 'no-store' });
      if (r2.ok) {
        const d2 = await r2.json();
        rows = (Array.isArray(d2.list) ? d2.list : []).slice(0, 8);
      }
    }
    if (rows.length >= 2) { heroPoolFallback = rows; setupHeroShowcase(); }
  } catch { /* 接口失败就保持现状，route() 再进首页时会重试 */ }
  finally { heroFallbackPending = false; }
}
function setupHeroShowcase() {
  const deck = $('hsDeck'), wrap = $('heroShowcase'), dotsWrap = $('hsDots');
  if (!deck || !wrap) return;
  // 混合池：服务端现洗好的自荐 / 猜你喜欢 / 企业认证 / 高光榜前20；老缓存或直出失败时退回本周精选前 4。
  const pool = heroPoolFallback && heroPoolFallback.length >= 2
    ? heroPoolFallback
    : (BOOT && Array.isArray(BOOT.heroPool) && BOOT.heroPool.length >= 2)
      ? BOOT.heroPool
      : ((BOOT && Array.isArray(BOOT.featured) ? BOOT.featured : []) || []).slice(0, 4);
  if (heroDeckCtrl) { wrap.hidden = false; heroDeckCtrl.restore(); return; }  // 已初始化过：只恢复，别重复绑事件/定时器
  // 2026-12-11 首屏重设计：原来 5 张叠成一摞、一次只完整露 1 件，黄金位太浪费 → 2×2 网格 4 件同屏。
  // 2026-12-12 站长：2×2 在 300px 宽里每格只剩 136px，16:10 封面被裁成窄条、角标还压住标题；
  // 改成一列竖排（CSS 侧 .hs-deck 单列），批大小同步降为 3 张 —— 一列 3 张底边正好与左列统计条齐平，
  // 4 张会把「本周精选」挤出首屏（实测块高 939px）。服务端 ssrHeroCardHtml 的首帧 slice 必须同为 3。
  const BATCH = 6;   // 2026-12-12 左图右文横排小卡，一批 6 张（站长：一次多展示几件）
  let batchStart = 0;
  if (pool.length < 2) { wrap.hidden = true; ensureHeroFallback(); return; }
  wrap.hidden = false;   // 搜索页进入时曾隐藏过，有数据后必须恢复（含切回首页重入）
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  // 2026-12-11 扩池：新增 day/weekhot/all/month/week 五类榜单角标，12-12 加 monthhot（30日飙升），与服务端 HERO_KIND_LABEL 必须逐字一致
  // 2026-12-14 站长：高光榜角标写清榜内名次（「高光榜第N」），不再用「高光榜前20」这种门槛文案；
  // 名次由服务端 BOOT.heroPool 的 rank 字段给出，与 /api/rank?period=peak&by=hot 同一套排序。
  const KIND_LABEL = {
    self: '自荐', rec: '猜你喜欢', cert: '企业认证', peak: '高光榜',
    day: '日榜', weekhot: '七日飙升', all: '总榜', month: '30日榜', week: '7日榜', monthhot: '30日飙升'
  };
  // 2026-12-11 站长：榜单类角标写出榜内名次（第N），与服务端 heroBadgeText 逐字一致；
  // 2026-12-14 高光榜也进名次榜；自荐 / 猜你喜欢 / 企业认证不是名次榜，保持原文案。
  const RANKED_KINDS = { day: 1, peak: 1, weekhot: 1, all: 1, month: 1, week: 1, monthhot: 1 };
  const badgeText = w => {
    const base = KIND_LABEL[w.kind] || '';
    if (!base) return '';
    const rank = Number(w.rank);
    return RANKED_KINDS[w.kind] && rank > 0 ? `${base}第${rank}` : base;
  };
  // 2026-12-14 站长「第二行改成上架多少天，多少人看过」：与服务端 heroMetaText 逐字一致。
  // 天数同榜单 workAgeText（createdAt=上架时刻，今天上架算 1 天）；人数优先去重的 uvAll，老数据回落 pvAll。
  const metaText = w => {
    const born = Date.parse(w.createdAt || '');
    const days = born ? Math.max(1, Math.floor((Date.now() - born) / 86400000)) : 0;
    const seen = Number(w.uvAll) || Number(w.pvAll) || 0;
    return [days ? `上架 ${days} 天` : '', `${seen} 人看过`].filter(Boolean).join(' · ');
  };

  // 封面底色：按 id 哈希取色（与服务端 ssrHeroTint 同一套），淡色 / 透明底 PNG 不露怯。
  const COVER_TINTS = ['#f6efe3', '#eaf1ec', '#ecebf8', '#fbeef2', '#e9f4f7', '#f2ede6'];
  const tintOf = id => COVER_TINTS[[...String(id)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % COVER_TINTS.length];
  const pageCount = () => Math.max(1, Math.ceil(pool.length / BATCH));

  // 网格卡：结构必须与服务端 ssrHeroCardHtml 首帧逐字一致——没有叠层 is-front / 内联 transform，
  // 4 张长得一样、都能点开。adopt=true 时服务端已直出这一批，原地绑事件不重铺 DOM（首屏不闪）。
  const cardHtml = w => {
    const src = imgUrl(w.thumb, 400);
    // 少数作品没有封面：整段省掉 srcset，交给 CSS 占位底色，别制造 /400w 的 404。
    const attrs = src ? ` src="${src}" srcset="${imgSet(w.thumb)}" sizes="(min-width: 1024px) 96px, 0px" width="800" height="600"` : '';
    const label = badgeText(w);
    const badge = label ? `<span class="hs-kind hs-kind-${escapeHtml(w.kind)}">${label}</span>` : '';
    // 2026-12-14 根治首屏简介：名字（titleName 回落 title）下面一句话（titleTag 回落 desc）。
    // 2026-12-14 站长：角标与名字同一行，不再单独占一行；人数/简介仍各占一行。
    // 与服务端 ssrHeroCardHtml 逐字一致，JS 接管首帧不闪；没有一句话的旧件不渲染那行、不留空洞。
    const tag = String(w.titleTag || w.desc || '').trim();
    return `<div class="hs-card" data-id="${escapeHtml(w.id)}" data-ad="${escapeHtml(w.adId || '')}" data-ext="${escapeHtml(w.url || '')}"`
      + ` role="button" tabindex="0" aria-label="打开作品：${escapeHtml(w.title)}${label ? ' · ' + label : ''}">`
      + '<div class="hs-inner">'
      + `<div class="hs-media" style="background:${tintOf(w.id)}"><img${attrs} alt="${escapeHtml(w.title)}" loading="lazy" /></div>`
      + `<div class="hs-foot"><div class="hs-foot-top">${badge}<span class="hs-title">${escapeHtml(w.titleName || w.title)}</span><span class="hs-views">${escapeHtml(w.metaText || metaText(w))}</span></div>${tag ? `<div class="hs-desc">${escapeHtml(tag)}</div>` : ''}</div>`
      + '</div></div>';
  };

  const renderBatch = (adopt = false) => {
    // 末批不足 4 张时把起点上移，保证同屏 4 格尽量排满（不编造作品，宁可往回借用靠前的）。
    if (batchStart + BATCH > pool.length && pool.length >= BATCH) batchStart = pool.length - BATCH;
    const items = pool.slice(batchStart, batchStart + BATCH);
    if (!adopt) deck.innerHTML = items.map(cardHtml).join('');
    deck.querySelectorAll('.hs-card').forEach(el => {
      el.addEventListener('click', () => fireHeroCard(el));
      el.addEventListener('keydown', e => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault(); fireHeroCard(el);
      });
    });
    // 底部固定 5 段短竖条（2026-12-11 站长：跟改版前一样，可点击）。
    // 段数 = min(5, 批数)，批数 >5 时窗口跟着当前批滑动，不按池子大小无限加点撑成两排。
    buildDots();
  };

  const cards = () => Array.from(deck.querySelectorAll('.hs-card'));
  const spin = $('hsSpin');
  let idx = 0, autoTimer = null, spinTimer = null;
  let dots = [], winStart = 0;   // 底部 5 段短竖条：dots 是 DOM 节点，winStart 是窗口起点（第几批）
  const DOT_MAX = 5;             // 改版前就是 5 段固定，池子大靠滑动窗口，不随批数长
  const activeDot = () => dots[idx - winStart] || null;
  const seenAds = new Set();   // 自荐曝光：同一 adId 本浏览只报一次
  // 换批间隔：后台「本周精选配置」可调，BOOT 带下来的是秒，5~120 秒兜底。
  const CYCLE = Math.min(120000, Math.max(5000, Math.round((Number(BOOT && BOOT.heroCycleSec) || 20) * 1000)));
  wrap.style.setProperty('--hs-cycle', CYCLE + 'ms');
  const SPIN_MS = 500;
  let phase = 'wait', remaining = CYCLE, startedAt = 0;
  const pauses = new Set();   // hover / focus / hidden / offscreen / narrow / click / peek，全清了才继续走

  // 底部 5 段短竖条：批数 ≤5 全画，>5 用滑动窗口（跟 5 张叠层时代同一套习惯）。
  const buildDots = () => {
    if (!dotsWrap) return;
    const want = Math.min(DOT_MAX, pageCount());
    if (dots.length !== want || !dots.every(d => d.isConnected)) {
      dotsWrap.innerHTML = Array.from({ length: want },
        () => '<button type="button" class="hs-dot"><span class="hs-dot-fill"></span></button>').join('');
      dots = Array.from(dotsWrap.querySelectorAll('.hs-dot'));
      dots.forEach((d, i) => d.addEventListener('click', () => {
        // 站长反馈过「点段后进度条不涨」：点段时鼠标必然悬在整块上，hover 暂停会让新段停在 0。
        // 手动点段是「接着往下播」的意思，这里把 hover/focus 两个暂停原因清掉（切窗口等其它暂停照旧）。
        pauses.delete('hover'); pauses.delete('focus');
        gotoBatch(winStart + i, true);
      }));
    }
    dotsWrap.hidden = false;
    syncDots();
  };

  // 窗口跟着当前批走：当前批始终在窗口内，窗口两端都不越界。
  const syncDots = () => {
    if (!dots.length) return;
    const n = pageCount();
    if (idx < winStart) winStart = idx;
    else if (idx > winStart + dots.length - 1) winStart = idx - dots.length + 1;
    winStart = Math.max(0, Math.min(winStart, Math.max(0, n - dots.length)));
    dots.forEach((d, i) => {
      const on = i === idx - winStart;
      d.classList.toggle('is-active', on);
      if (on) d.setAttribute('aria-current', 'true'); else d.removeAttribute('aria-current');
      d.setAttribute('aria-label', `查看第 ${winStart + i + 1} 组作品`);
    });
  };

  // 进度条每次换批都从 0 重跑（强制回流，否则连续两次不重启）；只让当前段动。
  const resetDotAnim = () => {
    dots.forEach(d => d.classList.remove('is-running', 'is-paused'));
    const d = activeDot();
    if (!d) return;
    void d.offsetWidth;
    if (!reduce) {
      d.classList.add('is-running');
      if (pauses.size) d.classList.add('is-paused');
    }
  };

  // 网格不需要逐卡位移：给这一批里可见的自荐卡补一次曝光，再重置进度条。
  const paint = () => {
    cards().forEach(el => {
      const ad = el.dataset.ad;
      if (ad && !seenAds.has(ad)) { seenAds.add(ad); adTrack(ad, 'impression'); }
    });
    syncDots();
    resetDotAnim();
  };

  // 跳到指定批：manual=点进度条（清掉悬停/聚焦暂停，让这一段从 0 走满）；自动轮换走 false。
  const gotoBatch = (i, manual) => {
    const n = pageCount();
    idx = ((i % n) + n) % n;
    batchStart = idx * BATCH;
    renderBatch();
    paint();
    if (manual) { pauses.delete('hover'); pauses.delete('focus'); phase = 'wait'; remaining = CYCLE; armTimer(); }
  };
  const swapBatch = dir => gotoBatch(idx + dir, false);
  const advance = () => swapBatch(1);

  const clearAll = () => {
    if (autoTimer) { clearTimeout(autoTimer); autoTimer = null; }
    if (spinTimer) { clearTimeout(spinTimer); spinTimer = null; }
  };
  const showSpin = () => { if (!spin) return; spin.hidden = false; wrap.classList.add('is-switching'); };
  const hideSpin = () => { if (!spin) return; spin.hidden = true; wrap.classList.remove('is-switching'); };
  const canAuto = () => !reduce && !wrap.hidden && !document.hidden
    && window.innerWidth >= 1024 && pauses.size === 0;
  // 按当前剩余时间重新挂定时器。暂停时不排班；恢复时接着剩余毫秒走，不重头算。
  const armTimer = () => {
    clearAll();
    if (!canAuto()) return;
    startedAt = Date.now();
    if (phase === 'spin') showSpin(); else hideSpin();
    const tick = () => {
      if (phase === 'spin') {
        phase = 'wait'; remaining = CYCLE;
        advance();
        armTimer();
      } else {
        phase = 'spin'; remaining = SPIN_MS;   // 换批前先转 0.5s 加载弧圈
        armTimer();
      }
    };
    const t = setTimeout(tick, remaining);
    if (phase === 'spin') spinTimer = t; else autoTimer = t;
  };
  const pause = reason => {
    if (!reason || pauses.has(reason)) return;
    const first = pauses.size === 0;
    pauses.add(reason);
    if (!first) return;
    if (autoTimer || spinTimer) remaining = Math.max(0, remaining - (Date.now() - startedAt));
    clearAll(); hideSpin();
    const d0 = activeDot(); if (d0) d0.classList.add('is-paused');
  };
  const resume = reason => {
    if (!reason || !pauses.delete(reason) || pauses.size || !canAuto()) return;
    const d0 = activeDot(); if (d0) d0.classList.remove('is-paused');
    armTimer();
  };
  // 2026-12-11 站长反馈「鼠标移开、窗口前台、宽度够，还是超过 20 秒不换」：
  // 暂停原因用 Set 维护，只要有一次事件没对上（鼠标直接移出窗口没触发 mouseleave、
  // 点过卡片后焦点留在卡上、窗口 blur 后没等到 focus），轮播就会永久冻住；
  // 而进度条只是 CSS 停在一半，看起来像“还在走”，很难判断。
  // 这里每秒按当前真实状态复核暂停原因：状态已经不成立就恢复，并把定时器兜底挂回去。
  const focusVisibleInside = () => {
    const ae = document.activeElement;
    return !!(ae && wrap.contains(ae) && ae.matches && ae.matches(':focus-visible'));
  };
  const wrapOnScreen = () => {
    if (wrap.hidden || !wrap.isConnected) return false;
    const r = wrap.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    const vw = window.innerWidth || document.documentElement.clientWidth;
    const vh = window.innerHeight || document.documentElement.clientHeight;
    return r.bottom > 0 && r.right > 0 && r.top < vh && r.left < vw;
  };
  const reconcile = () => {
    if (!canAuto()) {
      // 暂停中不动；只清掉已经不成立的暂停原因，等状态恢复后由 resume 接上剩余时间。
      if (pauses.has('hover') && !(wrap.matches && wrap.matches(':hover'))) resume('hover');
      if (pauses.has('focus') && !focusVisibleInside()) resume('focus');
      if (pauses.has('hidden') && !document.hidden) resume('hidden');
      if (pauses.has('narrow') && window.innerWidth >= 1024) resume('narrow');
      if (pauses.has('offscreen') && wrapOnScreen()) resume('offscreen');
      // 清完最后一颗“假暂停”后不用等下一秒，按剩余时间直接接上。
      if (pauses.size === 0 && !autoTimer && !spinTimer && canAuto()) armTimer();
      return;
    }
    // 定时器到点却没执行（浏览器节流、后台切回、偶发丢回调）：按 deadline 强制补一拍。
    if ((autoTimer || spinTimer) && Date.now() - startedAt > remaining + 1500) {
      clearAll();
      phase = 'wait'; remaining = CYCLE;
      advance();
      armTimer();
      return;
    }
    if (pauses.size === 0 && !autoTimer && !spinTimer) {
      phase = 'wait'; remaining = CYCLE; armTimer();
    }
  };

  // 网格里 4 张卡都能点：全是可点作品，不再只有「最前一张」能点。
  const fireHeroCard = el => {
    pause('click');
    const id = el.dataset.id, ad = el.dataset.ad, ext = el.dataset.ext;
    if (ad) adTrack(ad, 'click');
    // 自荐位买了外链去向的：跳作品自己登记的产品主页/下载页；否则开作品详情
    if (ext) window.open(ext, '_blank', 'noopener,noreferrer');
    else openWork(id);
    resume('click');
  };

  wrap.addEventListener('mouseenter', () => pause('hover'));
  wrap.addEventListener('mouseleave', () => resume('hover'));
  wrap.addEventListener('focusin', e => {
    // 鼠标点卡/点段也会产生 focus，但那种焦点不该让轮播停；只有键盘 Tab 进来的焦点才暂停。
    if (e.target && e.target.matches && e.target.matches(':focus-visible')) pause('focus');
  });
  wrap.addEventListener('focusout', e => { if (!wrap.contains(e.relatedTarget)) resume('focus'); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) pause('hidden'); else resume('hidden'); });
  // 2026-12-11 不再监听 window blur/focus：嵌入预览或切窗口时 blur 可能等不到对应的 focus，
  // 轮播会永久不动。切标签页已由 visibilitychange 负责，滚出视口有 IntersectionObserver，够用了。
  document.addEventListener('pointerdown', e => {
    if (wrap.contains(e.target)) return;
    resume('hover'); resume('focus');
  }, true);
  setInterval(reconcile, 1000);
  window.addEventListener('resize', () => { if (window.innerWidth < 1024) pause('narrow'); else resume('narrow'); });
  // 整块滚出浏览器窗口就停：只认完全离开视口（threshold 0），回来从原进度接着走
  if (window.IntersectionObserver) {
    const io = new IntersectionObserver(entries => {
      if (entries[0].isIntersecting) resume('offscreen'); else pause('offscreen');
    }, { threshold: 0 });
    io.observe(wrap);
  }

  // 首屏直出接管：服务端把第一批 4 张网格卡写进了 #hsDeck，且同一副牌也在 BOOT.heroPool 里。
  // 只有两边 id 逐字对上才接管（防缓存错牌 / 服务端改版但 JS 没跟上时画错作品）；
  // 对不上就照旧重铺，慢一点但不会把旧卡当新卡绑事件。
  let adopted = false;
  const ssrCards = deck.querySelectorAll('.hs-card');
  if (ssrCards.length) {
    const n = Math.min(BATCH, pool.length);
    const want = pool.slice(0, n).map(w => String(w.id)).join(',');
    const got = Array.from(ssrCards, el => el.dataset.id || '').join(',');
    adopted = ssrCards.length === n && got === want;
  }
  renderBatch(adopted);
  paint();
  armTimer();
  let peekResumeTimer = null;
  heroDeckCtrl = {
    // 「我的投放 → 看效果」：把目标作品所在批切到当前并高亮那张卡 20 秒，让投放者亲眼看到自己的作品。
    peekWork(id) {
      if (!id || !pool.length) return false;
      const i = pool.findIndex(w => String(w.id) === String(id));
      if (i < 0) return false;
      gotoBatch(Math.floor(i / BATCH), false);
      const target = cards().find(el => String(el.dataset.id) === String(id));
      if (target) target.classList.add('is-peek');
      pause('peek');
      clearTimeout(peekResumeTimer);
      peekResumeTimer = setTimeout(() => {
        cards().forEach(el => el.classList.remove('is-peek'));
        resume('peek');
      }, 20000);
      return true;
    },
    addRecs(rows) {
      // 2026-12-12 起首屏不再收「猜你喜欢」：站长要求撤掉这个位置。方法先留着空壳，
      // 免得别处（旧分包缓存里的 app-*.js）还调着它时报 is not a function。
      void rows;
    },
    // 路由切回首页时调用：视图 display:none 期间 IntersectionObserver 会记下 offscreen 暂停，
    // 若回调没赶上就把定时器停死。这里清掉暂停原因、重画并重新排班，卡片原地不动。
    restore() {
      if (!wrap.isConnected || !cards().length) return;
      wrap.hidden = false;
      pauses.clear();
      phase = 'wait'; remaining = CYCLE;
      paint();
      armTimer();
      scheduleFeatPull();   // 从别的页切回来重新量接缝（隐藏期间的 rect 都是 0，量不出来）
    }
  };
  bindFeatPull();
  scheduleFeatPull();
}

// ---------- 首屏 2×2 卡片 ↔ 下方「本周精选」的接缝（2026-12-12 站长） ----------
// 站长：四张卡和「本周精选」中间空出一段，不知道为什么。根因是 .hero 两列网格的行高由
// 左列文案（标题/搜索/热词）撑起，右列卡片只有 400px，卡片底下那截空白照样算进 hero 高度，
// 下面右栏就被顶下去 70~80px（再叠上 .home-main-layout 的上间距）。
// 这里按真实位置把右栏整体上提：CSS 变量 --home-feat-pull 记负值，精选标题就紧贴卡片下方
// FEAT_PULL_GAP（与列间距同值）。左栏不动，两列各接各的，不再横着对齐、竖着断开。
// 只在 ≥1024 双栏布局生效；手机/平板把变量清掉，维持原来的单列顺序。
const FEAT_PULL_GAP = 24;   // 跟 .home-main-layout 的 column-gap 同值，改间距时两处一起改
let featPullRaf = 0;
function syncFeatPull() {
  const root = document.documentElement;
  const wrap = $('heroShowcase'), side = $('homeFeatSide');
  if (!root || !wrap || !side) return;
  // 先清掉再量：带着变量量会把自己提上去的位移算进「自然位置」，越量越偏
  root.style.removeProperty('--home-feat-pull');
  if (!window.matchMedia('(min-width: 1024px)').matches || wrap.hidden) return;
  const cardBottom = wrap.getBoundingClientRect().bottom;
  if (cardBottom < 1) return;   // 切到别的路由时视图 display:none，rect 是 0

  // 2026-12-12 晚：首屏卡片列改成绝对定位（不再参与 .hero 行高，左列文案才回得到设计间距），
  // 代价是 hero 高度只按左列算，卡片会溢出压住下方筛选条。这里把差额补进 hero 的
  // padding-bottom（CSS 里 var(--hero-deck-extra)），让卡片底边正好落在 hero 底边上，
  // 下方筛选条和「本周精选」都在卡片底 + 24，三线对齐。
  // 公式只读卡片和左列元素的 rect、不读 hero 自身高度 —— ResizeObserver 再触发时算出的值相同，
  // 不会「改高度 → 再触发 → 再改」地自激。12px 是 hero 原有的底部留白。
  const hero = wrap.closest('.hero');
  if (hero) {
    const bottomOf = (el) => (el && el.getClientRects().length ? el.getBoundingClientRect().bottom : 0);
    const lastBottom = Math.max(bottomOf($('heroHot')), bottomOf($('heroStats')));
    if (lastBottom > 0) {   // 左列还没渲染出来时两个 rect 都是 0，这一帧先不算
      const next = Math.max(0, Math.round(cardBottom - lastBottom) - 12) + 'px';
      if (hero.style.getPropertyValue('--hero-deck-extra') !== next) hero.style.setProperty('--hero-deck-extra', next);
    }
  }

  // 侧栏的自然位置必须在上面改完 hero 高度之后再读：先读再改会拿到「hero 还没被撑高」时的位置，
  // 上提量少算 20px，右栏标题会贴着卡片底（2026-12-12 晚实测 668/688 两种值来回跳就是这个）。
  const sideTop = side.getBoundingClientRect().top;
  if (sideTop < 1) return;
  const pull = Math.round(cardBottom + FEAT_PULL_GAP - sideTop);
  if (pull < -1) root.style.setProperty('--home-feat-pull', pull + 'px');   // 只往上提，卡片比右栏还低时不硬推
}
function scheduleFeatPull() {
  if (featPullRaf) return;
  featPullRaf = requestAnimationFrame(() => { featPullRaf = 0; syncFeatPull(); });
}
function bindFeatPull() {
  if (window.__featPullBound) return;
  window.__featPullBound = true;
  window.addEventListener('resize', scheduleFeatPull);   // 转屏 / 拉窗口：列宽变了要重算
  window.addEventListener('load', scheduleFeatPull);     // 字体、封面撑开左列高度之后再量一次
  // 热词、统计条都是异步填的，会把左列撑高；盯住 .hero 的高度变化。
  // 这里只改下方右栏的 margin，不动 hero 自己，不会自激循环。
  const hero = $('heroShowcase') && $('heroShowcase').closest('.hero');
  if (hero && window.ResizeObserver) new ResizeObserver(scheduleFeatPull).observe(hero);
}

// 未登录访客的「猜你喜欢」补卡 2026-12-12 删除：站长把猜你喜欢整个从首屏撤了
// （首屏一张卡都不该是猜的），改放到随便逛逛最前面几张，由服务端 /api/discover 直接给。

function updateFeatNav() {
  const row = $('featRow');
  if (!row || !row.children.length) return;
  const max = row.scrollWidth - row.clientWidth;
  const noOverflow = max <= 4;
  // 卡片有 scroll-snap，最右端会差十几像素对不齐，容差放大到 24 避免箭头一直亮着
  const TOL = 24;
  $('featPrev').disabled = row.scrollLeft <= TOL;
  $('featNext').disabled = row.scrollLeft >= max - TOL;
  // 右缘渐隐跟 next 箭头同一阈值：还能往右滑才挂，滑到头自动收掉（style.css 七改）
  row.classList.toggle('feat-fade-r', !noOverflow && row.scrollLeft < max - TOL);
  // 不溢出时用 visibility 隐藏箭头：保留占位，切换精选时页面不会跳
  document.querySelector('.featured-nav').style.visibility = noOverflow ? 'hidden' : 'visible';
  updateFeatBar(row);
}

// 精选横滑进度条：滑块长度 = 可视宽 / 内容宽，位置 = 已滚比例
function updateFeatBar(row) {
  const bar = $('featBar'), thumb = $('featThumb');
  if (!bar || !thumb) return;
  const max = row.scrollWidth - row.clientWidth;
  const noOverflow = max <= 4;
  bar.hidden = noOverflow;              // 一屏放得下就没有"往哪滑"的问题，整条藏掉
  if (noOverflow) return;
  const trackW = bar.clientWidth;
  if (!trackW) return;
  const w = Math.max(34, Math.round(trackW * (row.clientWidth / row.scrollWidth)));
  bar._trackW = trackW;
  bar._thumbW = w;
  thumb.style.width = w + 'px';
  thumb.style.left = Math.round((trackW - w) * (row.scrollLeft / max)) + 'px';
}

function setupFeatBar(row) {
  const bar = $('featBar');
  if (!bar || bar._barInit) return;
  bar._barInit = 1;
  let dragging = false;
  // 把指针横坐标换算成滚动位置：让滑块中心跟手
  const seek = clientX => {
    const r = bar.getBoundingClientRect();
    const tw = bar._trackW || r.width, w = bar._thumbW || 34;
    const span = tw - w;
    if (span <= 0) return;
    const x = Math.min(Math.max(clientX - r.left - w / 2, 0), span);
    row.scrollLeft = (x / span) * (row.scrollWidth - row.clientWidth);
  };
  bar.addEventListener('pointerdown', e => {
    e.preventDefault();
    if (bar.setPointerCapture) bar.setPointerCapture(e.pointerId);
    dragging = true;
    bar.classList.add('is-drag');
    row.classList.add('dragging');   // 拖拽期间关掉 scroll-snap，否则每松一下都会被吸回去
    seek(e.clientX);
  });
  bar.addEventListener('pointermove', e => { if (dragging) seek(e.clientX); });
  const end = () => {
    if (!dragging) return;
    dragging = false;
    bar.classList.remove('is-drag');
    row.classList.remove('dragging');
  };
  bar.addEventListener('pointerup', end);
  bar.addEventListener('pointercancel', end);
}

// ---------- 即将上线（预告 / 平台上架审核中）----------
// 2026-11-13 从首页横滑版块挪进酒馆 /bar 右栏：还在做和等平台审核的作者本就不该被
// 首页那条"预备区"劝退，挪到酒馆当右栏卡片（紧跟推荐位下面），主列表只收真正上线的作品。
// 用「上线提醒我」把这份期待留到上线当天（上线时服务端会给所有订阅者发站内消息）。
let upcomingSig = '';

// 右栏行卡：小方图 + 标题行（阶段徽标并进标题，52px 方图盖不下徽标）+ 进度条 + 预计时间 + 提醒按钮
function upcomingCardHtml(w) {
  const st = stageOf(w);
  const pct = typeof w.progress === 'number' ? w.progress : 0;
  const eta = w.eta
    ? `预计 ${w.eta.slice(5).replace('-', '/')} 上线`
    : (st === 'reviewing' ? '等平台审核通过' : '上线时间待定');
  return `
    <div class="up-card is-${st}" data-id="${escapeHtml(w.id)}">
      <div class="up-img">
        <img src="${imgUrl(w.thumb, 400)}" alt="${escapeHtml(w.title)}" loading="lazy" />
      </div>
      <div class="up-body">
        <div class="up-title-row">${stageBadgeHtml(w, 'up-stage')}<span class="up-title">${escapeHtml(w.title)}</span></div>
        ${st === 'wip' ? `<div class="coming-bar"><span style="width:${pct}%"></span></div>` : ''}
        <div class="up-foot">
          <span class="up-eta">${escapeHtml(eta)}</span>
          <button type="button" class="up-watch${w.watched ? ' is-on' : ''}" data-watch="${escapeHtml(w.id)}">${w.watched ? '✓ 已订阅' : `<span class="ico">${ic('bell')}</span> 提醒我`}${w.watchCount ? ` · ${w.watchCount}` : ''}</button>
        </div>
      </div>
    </div>`;
}

// ---------- 首页「随便逛逛」：随机推荐（docs/discover-spec-v1.md） ----------
// 接口 404（后台关了）→ 整段不渲染；state=empty → 空状态三出口；partial → 补齐卡打「重温」。
// 曝光口径：可视区 ≥50% 持续 500ms 才算，同作品 5 分钟只报一次，300ms 合并批量上报。
// 首屏闸门：刷新出来就摆在屏幕里的卡先不记「看过」，用户往下滚了才按同一口径补记——
// 否则 5 列一屏两行 10 张，用户一行没翻就被消耗掉（2026-11-09 线上踩过）。
const WANDER_STATE_KEY = 'wanderRandom';       // sessionStorage：随便翻翻的 nonce/模式，24h 有效
const WANDER_STATE_TTL = 24 * 3600 * 1000;
const WANDER_REFETCH_GAP = 10 * 60 * 1000;     // 防静默刷新反复取卡推进队列：10 分钟内不重拉
let wanderMode = 'pool';
// 随便逛逛的两张卡脸：PC/手机网格是 .card，手机列表模式是 .work-row（推广行是
// .work-row.promo-row，要排除——它走 adTrack 自己的曝光，绝不混进有机口径）。
// 2026-11-10 修：此前所有地方只查 .card，手机列表模式的行卡曝光完全不上报，
// 「加载更多」的追加去重也漏掉行卡，同名作品会重复渲染。
// 灯火自荐位渲染成正常作品卡后，外观/交互都跟真作品一样，但仍带 data-native-promo：
// 有机浏览数 / 发牌去重 / 首屏闸门都不该把它算成一张自然作品（它走 adTrack 自己的口径）。
const WANDER_CARD_SEL = '.card:not(.promo-card):not([data-native-promo]), .work-row:not(.promo-row):not([data-native-promo])';

let wanderPage = 0;
let wanderRandSize = 0;                      // 随机翻翻全程共用的一屏张数（换 size 会让按页发牌漏项）
let wanderNonce = '';
let wanderBusy = false;
let wanderResetting = false;                 // 「清空已看」请求在途，防连点白烧限流配额（2026-12-23）
let wanderLastAt = 0;
let wanderObserver = null;
let wanderVisible = new Set();                 // 当前落在视口中间 60% 带的卡（2026-12-06）
let wanderDwellTimer = null;                   // 滚动停下 200ms 后才开始累计 dwell
let wanderScrollBound = false;
let wanderFlushTimer = null;
let wanderFoldGate = null;                     // Set<id>：本轮渲染首屏已可见的卡，滚动前不计数
let wanderFoldY = 0;                           // 建闸时的滚动位置：位移超过阈值才算「人真的滚了」
let wanderWantTop = false;                     // 一次性意图：这次重取完把视口带回列表第一屏（清空已看 / 从头再翻）
const wanderPending = new Set();               // 待批量上报的曝光 ids
const wanderSeen5m = new Map();                // id -> ts：同作品 5 分钟内只报一次
// 「还有 N 件没逛过」口径（2026-12-17 再改，站长反馈「清空已看后 826 变 781，跟文案矛盾」）：
// 以前 left = 还没发到手的件数（发卡即扣 delivered），一清空/一刷新就先扣掉一整批 10 行，
// 页面还没看就少几十件。现在展示用 unseen = 可推荐总数 − 真看过的（ids）：
// 刚刷新/刚清空不会少；卡片在屏幕中间停稳 1.5 秒上报看过之后才减一（本地立刻减，见 wanderMarkSeen），
// 刷新后由服务端 unseen 重新校准。left 仍保留原口径，只给「还有没有下一批」按钮用，不上屏。
let wanderTotal = 0;
let wanderLeft = 0;
let wanderUnseen = 0;
const wanderSeenLocal = new Set();             // 本次页面会话已减过计数的 id（防同一张重复减；清空已看时清掉）
function paintWanderCount() {
  if (wanderMode !== 'pool') return;
  const wc = $('workCount');
  if (!wc) return;
  if (wanderUnseen > 0) {
    // 2026-12-23 站长定：只给未逛过的数字上主题色（.wc-left-num），「共 N 件」保持正文色。
    // 用 DOM 节点拼（数字都是服务端算出的整数），不拼 innerHTML。
    wc.textContent = `共 ${wanderTotal} 件 · 还有 `;
    const num = document.createElement('b');
    num.className = 'wc-left-num';
    num.textContent = String(wanderUnseen);
    wc.appendChild(num);
    wc.appendChild(document.createTextNode(' 件没逛过'));
  } else {
    wc.textContent = `共 ${wanderTotal} 件 · 已全部翻完`;
  }
}
const wanderRevisitIds = new Set();            // 真点开过详情的 id：随便逛逛用于「重温」，最新/最热用于「打开过」
let homeRevisitReady = null;                  // 最新/最热共用一次轻量回访名单请求；清空标记后重置
function loadHomeRevisitIds() {
  if (homeRevisitReady) return homeRevisitReady;
  homeRevisitReady = fetch('/api/discover/revisited?vid=' + encodeURIComponent(visitorId()), { cache: 'no-store' })
    .then(r => r.json())
    .then(d => {
      (Array.isArray(d && d.ids) ? d.ids : []).forEach(id => wanderRevisitIds.add(String(id)));
      return wanderRevisitIds;
    })
    .catch(() => wanderRevisitIds);
  return homeRevisitReady;
}
// 最新/最热的「打开过」与随便逛逛同文案、同配色，只多承担一个职责：不参与排序、不去重。
// 放在 DOM 层补，而不是改 cardHtml/listHtml，避免作者页、收藏页等复用卡片的地方被误标。
function paintOpenedBadge(el) {
  if (!el || !el.dataset || !el.dataset.id || el.dataset.nativePromo || el.classList.contains('promo-card') || el.classList.contains('promo-row')) return;
  const id = String(el.dataset.id);
  if (!wanderRevisitIds.has(id)) return;
  if (el.classList.contains('work-row')) {
    const title = el.querySelector('.row-title');
    if (title && !title.querySelector('.row-re')) title.insertAdjacentHTML('afterbegin', '<span class="row-re">打开过</span>');
    return;
  }
  const wrap = el.querySelector('.card-img-wrap');
  if (!wrap || wrap.querySelector('.wander-re')) return;
  // 右上角已有阶段/置顶/更新角标时往下让；阶段与更新同时存在时让到第三行。
  let cls = '';
  if (wrap.querySelector('.card-stage, .card-updated, .pin-badge')) cls = ' is-below';
  if (wrap.querySelector('.card-stage') && wrap.querySelector('.card-updated')) cls = ' is-below-2';
  wrap.insertAdjacentHTML('beforeend', '<span class="wander-re' + cls + '">打开过</span>');
}
function paintOpenedBadges(container) {
  if (!container || !container.querySelectorAll) return;
  container.querySelectorAll('.card[data-id], .work-row[data-id]').forEach(paintOpenedBadge);
}
// 尾部整行对齐的寄存队列（2026-12-11）：坑位卡是「额外插入」的，一批 40 件在 5 列下本来正好 8 行，
// 多插 2 张就会甩出孤零零一行 2 个（站长截图反馈）。做法：本批渲染完（把整行跨两列的 AdSense
// .ad-cell、工具卡、首屏卡全算进去）量一次实际占了多少列，末尾多出的那几件先寄存，
// 下一批开头接着出——页面上永远整行，作品一件不丢，只是往后挪了几格。
let wanderTailCarry = [];

// 用户滚动了 → 放行首屏闸门。2026-12-06 改：不再在这里立刻按几何位置补记——
// 滚一下就把首屏全烧掉和「500ms 全烧」是同一个毛病。解闸后交给统一的曝光观测：
// 滚动停下 200ms + 中心带停留 1.5s 才写 ids，口径和后面的每一屏完全一致。
function releaseWanderFold() {
  wanderFoldGate = null;
}
// 位移阈值 8px：手机上地址栏收起/回弹、惯性残余也会抛 scroll，别让这种抖动提前放闸
window.addEventListener('scroll', () => {
  if (wanderFoldGate && Math.abs(window.scrollY - wanderFoldY) > 8) releaseWanderFold();
}, { passive: true });

// 建首屏闸门：把「此刻真的在屏上」的卡记下来，用户往下滚之前不计数。
// 整屏重取（刷新 / 切回来 / 清空重推后回到第一屏）都走这一份，别再各写一遍。
function armWanderFoldGate() {
  const g = $('gallery');
  if (!g) return;
  wanderFoldGate = new Set();
  wanderFoldY = window.scrollY || 0;
  g.querySelectorAll(WANDER_CARD_SEL).forEach(el => {
    if (!el.dataset.id) return;
    const r = el.getBoundingClientRect();
    if (r.top < window.innerHeight && r.bottom > 0) wanderFoldGate.add(el.dataset.id);
  });
  if (!wanderFoldGate.size) wanderFoldGate = null;
}

// 把视口带回列表第一屏。#worksHead 有 scroll-margin-top:74px，落点正好在吸顶导航下面；
// 用瞬时跳而不是平滑滚动：清空重推时整块内容都换过，慢慢滑上去反而像页面在飘。
function scrollWanderToTop() {
  const head = $('worksHead');
  if (head && head.scrollIntoView) {
    try { head.scrollIntoView({ block: 'start' }); } catch { head.scrollIntoView(); }
  } else {
    window.scrollTo(0, 0);
  }
}

// 进页面先看有没有未过期的「随便翻翻」状态：有就直接继续随机（spec §6.5）
(function wanderRestoreState() {
  try {
    const raw = JSON.parse(sessionStorage.getItem(WANDER_STATE_KEY) || 'null');
    if (raw && raw.mode === 'random' && /^[A-Za-z0-9_-]{1,64}$/.test(String(raw.nonce || '')) &&
        Date.now() - (raw.at || 0) < WANDER_STATE_TTL) {
      wanderMode = 'random';
      wanderNonce = raw.nonce;
    }
  } catch { /* ignore */ }
})();
function wanderSaveState() {
  try {
    sessionStorage.setItem(WANDER_STATE_KEY, JSON.stringify({ mode: wanderMode, nonce: wanderNonce, at: Date.now() }));
  } catch { /* ignore */ }
}
function wanderClearState() {
  try { sessionStorage.removeItem(WANDER_STATE_KEY); } catch { /* ignore */ }
}
function wanderNewNonce() {
  wanderNonce = Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  wanderMode = 'random';
  wanderPage = 0;
  // 「随便翻翻 / 从头再翻」的按钮都在列表底部（空状态、翻到底的 footer）：新一批回来必须
  // 把人带回第一屏，否则新卡渲染在脚下，还得自己拐回去（2026-11-18 用户反馈）
  wanderWantTop = true;
  wanderSaveState();
  // Umami 排序偏好（2026-12-18）：「随便翻翻 / 从头再翻」也算用户亲手选了随便逛逛
  trackUmami('home_sort_click', { sort: 'wander', source: 'wander_again' });
}

// 一屏张数：后端不感知列数（spec §3.3），按列表分页口径算满页条数（4 列 16 / 5 列 20）。
// 但推广卡也占一格：首屏 mountWanderPromo 必插一张，后续批次最多插 WANDER_PROMO_PER_BATCH 张。
// 让格逻辑跟 pageSizeOf() 同一口径 —— 满页 20 件再插 1 张 = 21 张卡，最后一行只剩孤零零一张
//（2026-11-09 二次踩：最新列表靠 pageSizeOf 让格修过同一个坑，随便逛逛这边写死了 pageSizeOf(2) 绕开它）
function wanderPromoReserve(reset) {
  if (reset) return listPromoAd() ? 1 : 0;
  return wanderPromoPool().length ? WANDER_PROMO_PER_BATCH : 0;
}
function wanderSize(reserve = 0) {
  return Math.min(72, Math.max(4, pageSizeOf(2) - reserve));   // 12-08：一批 10 行，上限跟着抬（6 列 60 张）
}

// 空状态出口：切回主列表的排序并滚过去。清掉翻翻状态，别下次进页还停在随机模式
// 这里的「去最新 / 去看最热」也是用户亲手点的 → 一样写进排序记忆
function wanderGoSort(sort) {
  wanderClearState();
  wanderFoldGate = null;   // 切走清闸，残留的放行回调不能误记最新列表的卡
  wanderMode = 'pool'; wanderPage = 0;
  state.sort = sort;
  saveSort(sort);
  syncSortToggle();
  // Umami 排序偏好（2026-12-18）：空态「去最新 / 去看最热」出口
  trackUmami('home_sort_click', { sort: sort, source: 'empty_btn' });
  loadWorks();
  const head = $('worksHead');
  if (head && head.scrollIntoView) head.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// 清空已看名单：两个入口共用——① 池空状态文字链 ② ⓘ 排序气泡里的链接。
// 清完回池模式重取一屏；浏览/访客统计（/api/track）不动，服务端也只清 users[key].ids
// 2026-12-12：清空已看改成两选一 —— 「只重置推荐」还是「连打开过标记一起清」。
// 起因：原来一句 confirm() 一把清，推荐池和卡片上的「打开过」同时没了；可用户确实点开过，
// 站长要求默认保留标记，把「要不要连标记也清」交给用户自己选。
// 2026-12-13：角标文案「看过」→「打开过」——点开详情页才标，跟排序去重的「已看」分开（站长要求别混淆）。
// 弹窗第一次打开时才建（不进 index.html，省一个模板），复用 .modal / .claim-* 那套样式。
function wanderResetSeen() {
  let mask = $('wanderResetMask');
  if (!mask) {
    document.body.insertAdjacentHTML('beforeend', `
      <div class="modal-mask" id="wanderResetMask" style="display:none">
        <div class="modal">
          <div class="modal-head">
            <h2>清空已看</h2>
            <button class="close-btn" id="wanderResetClose" type="button" title="关闭">✕</button>
          </div>
          <div class="claim-body">
            <p>清空后全站作品会重新随机推荐一遍。浏览、访客、榜单统计都不受影响。</p>
            <div class="wander-reset-opts">
              <button type="button" class="wander-reset-opt is-main" id="wanderResetPool">
                只重置推荐
                <small>卡片上的「打开过」标记保留 —— 你确实点开过</small>
              </button>
              <button type="button" class="wander-reset-opt" id="wanderResetAll">
                连「打开过」标记一起清
                <small>当作没打开过，标记全部消失；之后再点开才算又打开过</small>
              </button>
            </div>
            <p class="wander-reset-err" id="wanderResetErr" role="alert" hidden></p>
            <div class="claim-acts">
              <button type="button" class="claim-skip" id="wanderResetCancel">先不清</button>
            </div>
          </div>
        </div>
      </div>`);
    mask = $('wanderResetMask');
    bindMaskClose(mask, () => hideModal(mask));
    $('wanderResetClose').onclick = () => hideModal(mask);
    $('wanderResetCancel').onclick = () => hideModal(mask);
    $('wanderResetPool').onclick = () => doWanderReset(false);
    $('wanderResetAll').onclick = () => doWanderReset(true);
  }
  const err = $('wanderResetErr');
  if (err) { err.textContent = ''; err.hidden = true; }
  showModal(mask);
}

async function doWanderReset(clearMarks) {
  if (wanderResetting) return;               // 在途连点不重复烧限流配额（2026-12-23）
  wanderResetting = true;
  const mask = $('wanderResetMask');
  if (mask) hideModal(mask);
  // 失败时把弹窗留着并就地写明原因：以前只弹 2.4 秒 toast 就关窗，看完点重置很容易以为「没反应」
  const fail = msg => {
    const err = $('wanderResetErr');
    if (err) { err.textContent = msg; err.hidden = false; }
    if (mask) showModal(mask);
    showToast(msg, 4500, 'err');
  };
  try {
    const r = await fetch('/api/discover/reset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ vid: visitorId(), clearMarks: !!clearMarks })
    });
    const d = await r.json().catch(() => null);
    if (!d || !d.ok) {
      // 重置接口限流 20 次/小时/IP（共享出口也会撞），说清次数和原因，别让人以为按钮坏了
      const msg = d && d.code === 'rate' ? '清得太频繁了，1 小时内最多重置 20 次，请稍后再试'
        : ((d && d.error) || '没清成，稍后再试');
      return fail(msg);
    }
    const what = d.cleared ? `已清空 ${d.cleared} 件，重新给你挑` : '已清空，重新给你挑';
    showToast(clearMarks ? what + '（打开过标记也清了）' : what + '（打开过标记保留）', 3600);
    wanderSeenLocal.clear();   // 服务端已看名单也清了，本地减过的记录一起清（2026-12-17）
    if (clearMarks) {
      wanderRevisitIds.clear();
      homeRevisitReady = null;
      document.querySelectorAll('#gallery .wander-re, #gallery .row-re').forEach(n => n.remove());
      // 专区页也有一份按人缓存的回访名单，清标记后让它下次重新拉。
      if (typeof discRevisitedIds !== 'undefined') discRevisitedIds = null;
    }
    wanderClearState();
    wanderMode = 'pool'; wanderPage = 0;
    state.sort = 'wander'; state.q = ''; syncSortToggle();   // 即使从别的排序点进来也能看到重推结果
    // 计数先就地刷新：服务端已确认清空，哪怕随后重取被卡住，用户也立刻看得到生效
    wanderUnseen = wanderTotal; paintWanderCount();
    wanderWantTop = true;   // 入口在列表底部：重取完把视口带回第一屏，别让人自己拐回去
    wanderRefetchAfterReset();
  } catch { fail('网络异常，稍后再试'); }
  finally { wanderResetting = false; }
}

// 2026-12-17 站长反馈：点「只重置推荐」后左侧「还有 N 件没逛过」没变化。
// 重置接口当时其实已经成功（线上账：清空后 239ms 就发了新一批 36 张），但以前这里直接调
// loadWanderIntoGallery(true)，它开头 `if (wanderBusy) return` 会静默丢掉——比如切标签页回来
// 的静默刷新还没回来，服务器清了、页面既不重取也不改计数，看着就像没生效。
// 改法：正在加载就等它收尾再重取（最多等 3 秒兜底）；超时强制解锁，绝不让清空后停在旧列表。
function wanderRefetchAfterReset(tries = 0) {
  if (wanderBusy && tries < 50) { setTimeout(() => wanderRefetchAfterReset(tries + 1), 60); return; }
  if (wanderBusy) wanderBusy = false;
  loadWanderIntoGallery(true);
}

// 池模式翻完的页内出口：没看过的全在屏上了，给一条「从头再翻」（= 清空已看重推，
// 与池空状态的文字链共用 wanderResetSeen），别让人翻到底只能刷新页面。
// 同款样式复用随机翻翻的 .wander-foot；guard 防止并发/重复渲染时插两条。
function mountWanderPoolFoot() {
  const g = $('gallery');
  if (!g || g.querySelector('.wander-foot')) return;
  g.insertAdjacentHTML('beforeend', `
    <div class="wander-foot">
      <button class="btn-primary" id="wanderPoolAgain" type="button">从头再翻</button>
      <span class="wander-foot-hint">这一轮逛完了</span>
    </div>`);
  const btn = $('wanderPoolAgain');
  if (btn) btn.onclick = wanderResetSeen;
}

// 「最新 / 最热 / 搜索」翻到最后一页时给一句明确收尾，别只把「加载更多」悄悄藏掉，
// 让人分不清是到底了还是自动加载没触发。必须在 stagedReveal 完成后挂，免得被当成作品格分批露出。
function mountListEndFoot() {
  const g = $('gallery');
  if (!g || g.querySelector('.list-end-foot')) return;
  const hasWorks = Array.from(g.children).some(el => el.nodeType === 1
    && !el.classList.contains('ad-cell') && !el.classList.contains('wander-foot'));
  if (!hasWorks) return;
  g.insertAdjacentHTML('beforeend', '<div class="wander-foot list-end-foot"><span class="wander-foot-hint">没有更多作品了</span></div>');
}

// 从随便逛逛切回最新（点筛选/搜索/收藏时调用——随便逛逛不认识这些筛选，硬套会货不对板）
// 程序自己切的不写 dm_sort：这是「这次列表需要最新」，不是用户改了排序习惯
function wanderBreakoutLatest() {
  if (state.sort !== 'wander') return;
  state.sort = 'latest';
  syncSortToggle();
}

// 「新」口径：服务端给的 freshSince（这个人上次来逛的时间点，见 server.js wanderFreshSince）。
// 为什么不按固定的「7 天内」：小站一次批量上架几十件，固定窗口会让半屏卡片都挂「新」——
// 2026-11-12 实测 31 张卡里 16 张命中，等于没标。相对「上次来」才是「这里有新作」的本意。
// 只给随便逛逛打标：「最新」排序本来就按时间排，再贴「新」是同义反复。
let WANDER_FRESH_SINCE = 0;
function isWanderNew(w) {
  if (!WANDER_FRESH_SINCE) return false;
  const t = Date.parse((w && w.createdAt) || '');
  return !!t && t >= WANDER_FRESH_SINCE;
}

// 2026-12-17 站长：首页「随便逛逛」卡片补「xx榜第几」。
// 服务端 /api/discover 每张卡只下发一枚（rankKind / rankNo），已经按榜单优先级挑好：
// 高光榜 > 总榜 > 近30日榜 > 30日飙升 > 近7日榜 > 7日飙升 > 日榜（见 server.js wanderRankMap）。
// 文案跟榜单页同口径；颜色沿用首屏 .hs-kind 那套温度分色（每个榜一色，CSS 见 style.css）。
const WANDER_RANK_LABEL = {
  peak: '高光榜', all: '总榜', month: '近30日榜', monthhot: '30日飙升',
  week: '近7日榜', weekhot: '7日飙升', day: '日榜'
};
function wanderRankOf(w) {
  const kind = w && w.rankKind;
  const n = Number(w && w.rankNo);
  const base = WANDER_RANK_LABEL[kind];
  if (!base || !(n > 0)) return null;
  return { kind, text: base + '第' + n };
}

// 随便逛逛的两种卡脸各贴各的角标：
// - 网格卡：角标进图区右上角（左上角是形态胶囊，右下是收藏/分享，都占着）
// - 列表行（手机默认视图）：没有封面图，「新」做成标题前的小 chip
// 「新」优先于「打开过」：一件作品既新又打开过时，先说更用得上信息量的那个。
// revisit 默认取作品上的标记（取卡接口给的），换卡时就地传进 DOM 里读到的值。
function wanderCardHtml(item, opts) {
  // 2026-12-23 首屏提速：opts 由 buildWanderBatchHtml 传进来（首批前 8 张 eager），以前这里写死空对象，
  // 导致随便逛逛首屏卡片全是 lazy、第一张也没有 fetchpriority=high。
  const html = isRowView() ? listHtml(item) : cardHtml(item, opts || {});
  return decorateWanderCard(html, item, isRowView());
}

function decorateWanderCard(html, w, isRow, revisit = !!(w && w.revisit)) {
  const rank = wanderRankOf(w);
  // 2026-12-12：列表行以前只认「新」，打开过的一律没标（手机默认视图根本看不到这个信息）。
  // 「新」仍优先——一件既新又打开过的，先说信息量更大的那个；两者都只占标题前一个 chip 位。
  // 2026-12-17：榜单名次角标排在它们前面（名次是成绩，新/打开过是浏览提示）
  if (isRow) {
    const chips = [];
    if (rank) chips.push(`<span class="row-rank rk-${rank.kind}">${rank.text}</span>`);
    // 2026-12-17 站长：单字「新」含义不清，改写「新上架」；列表行与网格卡口径一致
    if (isWanderNew(w)) chips.push('<span class="row-new">新上架</span>');
    else if (revisit) chips.push('<span class="row-re">打开过</span>');
    if (!chips.length) return html;
    return html.replace('<div class="row-title">', '<div class="row-title">' + chips.join(''));
  }
  const isNew = isWanderNew(w);
  if (!rank && !isNew && !revisit) return html;
  // 右上角可能已经有「开发中 / 等上架审核」徽标：新作品撞上它的概率不低，
  // 撞了就往下让一行（is-below），别两个胶囊叠成一坨。
  // 两个角标都 pointer-events:none（别挡卡片点击），所以不挂 title——hover 不到等于没有
  const below = isComing(w) ? ' is-below' : '';
  // 2026-12-13：文案「看过」→「打开过」，明说这个标是「点进详情页看过」，跟排序的「已看」区分
  // 2026-12-17 站长：单字「新」含义不清，网格角标改写「新上架」（与列表行同口径）
  const badge = (isNew || revisit)
    ? (isNew ? `<span class="wander-new${below}">新上架</span>` : `<span class="wander-re${below}">打开过</span>`)
    : '';
  // 2026-12-17：榜单角标占右上第一枚，新/打开过由 CSS 往下让一行（style.css「随便逛逛榜单名次角标」段）
  const rankHtml = rank ? `<span class="wander-rank rk-${rank.kind}">${rank.text}</span>` : '';
  // 同上：封面容器可能带 --lqip 的 style，按开标签整体匹配，别用死字符串（2026-12-11）
  return html.replace(/(<div class="card-img-wrap"[^>]*>)/, m => m + rankHtml + badge);
}

// 点进详情统计：主列表上只统计随便逛逛批次的点击（最新/最热不算曝光点击）。全局只绑一次
let wanderClickBound = false;
function bindWanderClicks() {
  if (wanderClickBound) return;
  wanderClickBound = true;
  $('gallery').addEventListener('click', e => {
    if (state.sort !== 'wander') return;
    // 与 bindCards 同一套豁免：扇面里任何一颗按钮（收藏/分享/屏蔽/送灯火）都不是「点进详情」
    if (e.target.closest && e.target.closest('.card-actions')) return;
    const el = e.target.closest('.card, .work-row');
    // 自荐位虽长得像作品，但它的点进详情计在广告点击账上（adTrack），不混进有机点击
    if (el && el.dataset.id && !el.dataset.nativePromo) {
      trackExpoClick(el.dataset.id);
      trackWorkSurface(el.dataset.id, 'wander', 'clk');
    }
  }, true);
}

// ---------- 首页广告格（2026-12-10）----------
// 首页那枚方形 AdSense 是 gallery 里的一格（index.html 的 #adsHomeSquare.ad-cell）。
// 它必须「活」过每一次列表重绘：gallery 原来是 innerHTML = ''，连 <ins> 一起铲掉——
// 而 AdSense 一个单元只 push 一次，节点没了就再也填不满（这一格收益直接归零）。
// 所以清空改成「摘掉除它以外的所有子节点」：它一秒都没离开过文档，里面的 iframe
// 也就不会重载，换筛选 / 换排序不会多算一次广告请求。
function clearGalleryForRender(g) {
  if (!g) return;
  Array.prototype.slice.call(g.children).forEach(el => {
    if (!el.classList.contains('ad-cell')) el.remove();
  });
}
// 广告格算 dom 子节点但不是作品：凡是「有没有内容 / 有几格」的判断都得把它排掉，
// 否则搜不到结果时空状态永远不出现、分批露出的首屏行数也会错一格。
function galleryCells(g) {
  return Array.prototype.filter.call(g ? g.children : [], el => !el.classList.contains('ad-cell'));
}

// 首页广告格默认是 gallery 第一个子节点（clearGalleryForRender 保住它、新作品往末尾 append）。
// AdSense 的 <ins> 挪一下就重载、填不满，所以「把广告放到作品后面」不能动它本身——
// 只能把广告前面的前 N 张作品卡按原顺序插到它前面：视觉上广告就落到「自荐 + 第一排作品」之后
//（2026-12-13 晚站长：一进列表第一眼就是一块大广告，很难看）。未填充时 CSS 的 order:99
// 照旧把它压到队尾，这套只在「有创意」时决定它出现在第几排；加载更多是往末尾 append，不会打乱。
function placeAdCellAfter(g, cardsBefore) {
  if (!g || !cardsBefore) return;
  const ad = Array.prototype.find.call(g.children, el => el.classList.contains('ad-cell'));
  if (!ad) return;
  // 广告前面本该有 cardsBefore 张卡（自荐 / 作品 / 工具卡都算一格），按当前顺序整段前移。
  // 手机列表模式 galleryCols()=1，只排 1 张会让广告紧跟自荐卡（第 2 条），还是太靠前——
  // 兜个底：至少「自荐卡 + 2 件作品」在前，广告才现身（2026-12-13 晚）。
  const cards = Array.prototype.filter.call(g.children, el => el !== ad && el.nodeType === 1);
  const n = Math.min(Math.max(3, cardsBefore || 0), cards.length);
  for (let i = 0; i < n; i++) g.insertBefore(cards[i], ad);
}

// ---------- 尾部整行对齐（2026-12-11）----------
// 坑位卡（在投作品）是额外插进网格的：一批 40 件在 5 列下本来正好 8 行，多插 2 张就甩出
// 孤零零一行 2 个（站长截图）。这里在本批渲染完成后量一次实际占用的列数——
// ---------- 尾行统一收尾（2026-12-30 站长口径：有谷歌广告时尾行缺的补全，没有广告就不补）----------
// 首页那枚 AdSense 是 gallery 里跨两列的一格（.ad-cell）：
//   · 没拿到创意（:not(.has-ad)）时 CSS 让它脱离文档流不占位（见 style.css），作品自然排满；
//   · 拿到创意（.has-ad）时占 2 列，同一批的总格数比整行多出 2 格 → 尾行会缺 2 个。
// 现在每批请求多要 adTailExtra()（列数-1）件「余量卡」，渲染后统一收尾：
//   r = (其它占格 + 广告占格 + 作品卡数) % 列数
//   把 DOM 尾部的 r 张普通作品卡先收进 .dm-ad-extra（display:none，不占格），页面永远整行；
//   广告拿到创意（has-ad，多占 2 列）时 r 变小，被收的 2 件自动放出来把尾行补满——
//   没有广告时 r 不变，一件也不多补；下一批渲染时先把上一轮收的放回来再统一收尾，
//   作品一件不丢。最后一批（state.hasMore 为 false）不藏：藏了就没地方再出，宁可尾行不满。
function adTailExtra() {
  return Math.max(1, galleryCols() - 1);
}
let adTailBusy = false;
function syncGridAdTail(g) {
  g = g || $('gallery');
  if (!g || adTailBusy || isRowView()) return;
  const cols = galleryCols();
  if (!cols || cols < 2) return;
  adTailBusy = true;
  try {
    const kids = Array.prototype.slice.call(g.children).filter(el => el.nodeType === 1);
    kids.forEach(el => el.classList.remove('dm-ad-extra'));   // 上一轮收起来的先全部放回，再统一重算
    if (!state.hasMore) return;
    const cards = [];
    let others = 0;
    let adCols = 0;
    kids.forEach(el => {
      if (el.classList.contains('ad-cell')) {
        if (el.classList.contains('has-ad')) adCols = 2;
        return;
      }
      if (el.classList.contains('dm-load') || el.classList.contains('wander-foot')) return;   // 整行占位不算格
      const isWork = el.matches('.card[data-id], .work-row[data-id]')
        && !el.hasAttribute('data-native-promo') && !el.closest('.promo-slot');
      if (isWork) cards.push(el); else others += 1;   // 自荐卡 / 工具卡 / 在投坑位卡各占 1 格
    });
    const rem = (others + adCols + cards.length) % cols;
    if (!rem || rem > cards.length) return;
    for (let i = 0; i < rem; i++) cards[cards.length - 1 - i].classList.add('dm-ad-extra');
  } finally { adTailBusy = false; }
}

// AdSense 是异步填的：拿到/失去创意时 head 里的监听会增删 .ad-cell 上的 .has-ad，
// 盯住这个 class 变化重算一次尾行（广告一来就把被收的余量卡放出来补满尾行）。
let adTailWatch = null;
let adTailWatchRaf = 0;
const adTailWatched = typeof WeakSet === 'function' ? new WeakSet() : null;
function watchAdCellFill(g) {
  if (!g || !window.MutationObserver) return;
  if (!adTailWatch) {
    adTailWatch = new MutationObserver(() => {
      if (adTailWatchRaf) return;
      adTailWatchRaf = requestAnimationFrame(() => { adTailWatchRaf = 0; syncGridAdTail(); });
    });
  }
  Array.prototype.forEach.call(g.querySelectorAll('.ad-cell'), el => {
    if (adTailWatched) { if (adTailWatched.has(el)) return; adTailWatched.add(el); }
    adTailWatch.observe(el, { attributes: true, attributeFilter: ['class'] });
  });
}
// 窗口变宽窄会换列数（4 列 ↔ 3 列等），整行基准随之变化，防抖后再收一次尾
let adTailResizeT = 0;
window.addEventListener('resize', () => {
  clearTimeout(adTailResizeT);
  adTailResizeT = setTimeout(() => syncGridAdTail(), 160);
}, { passive: true });

// ---------- 分批露出（2026-12-08 站长口径）----------
// 一批 10 行，先只露 3 行；往下滚到接近底部就再放一行，10 行全露出来才亮「加载更多」。
// 卡片照常一次性渲染/绑定（推广位、曝光观测、bindCards 都按整批挂好），第 4 行起先加
// .dm-deferred 隐藏：藏起来的卡不进视口、不会记曝光，放开后自然被观测到。
// startIndex = 本批插入前 gallery 已有的子节点数：加载更多时前几批已露的行不动，只藏新批。
let stagedReveal = null;   // { g, cells, cols, shown, onDone }
let stagedFillAt = 0;      // 最近一次「页面已到底、补齐本批」的时间戳（供下拉自动加载衔接）
function stageReveal(g, startIndex, cols, onDone) {
  // 广告格（.ad-cell）不算一格：它横跨两列，混进 cells 会让「每行几格」的露出进度错位，
  // 也万万不能被加 .dm-deferred——藏起来 AdSense 就量不到尺寸了
  const cells = Array.from(g.children).slice(startIndex)
    .filter(el => el.nodeType === 1 && !el.classList.contains('ad-cell') && !el.classList.contains('dm-ad-extra'));
  const first = Math.max(1, cols * ROWS_INITIAL);
  const btn = $('loadMore');
  if (cells.length <= first) {
    stagedReveal = null;
    onDone();
    return;
  }
  // 2026-12-29 CLS 根治：藏卡片之前先量整批的真实总高，给 gallery 设 min-height 预留。
  // 之后逐行放开只是在预留里填空，下方 SEO 索引区 / 加载更多 / 页脚始终停在最终位置，不再被推走
  // （4G 实测单次 CLS 0.93）。隐藏卡照旧 display:none，不进视口、不触发曝光观测，口径不变。
  const fullH = Math.round(g.getBoundingClientRect().height);
  cells.slice(first).forEach(el => el.classList.add('dm-deferred'));
  g.style.alignContent = 'start';   // 预留高度不做等分拉伸，否则每放一行所有行高都会重排
  g.style.minHeight = fullH + 'px';
  stagedReveal = { g, cells, cols, shown: first, onDone, readyAt: Date.now() + 240 };
  if (btn) btn.style.display = 'none';   // 露满 10 行前按钮一直收着
  // 加载更多：新批接在列表尾巴，视口还停在旧批底部。浏览器的滚动锚定会把新卡
  // 留在视口上方——点了按钮像什么都没发生。把视口带回新批第一行（留 90px 给吸顶导航）。
  // head：插入后立即按新 DOM 量位置；240ms 的 readyAt 挡住插入/跳转自己触发的滚动，
  // 免得用户还没滚，锚定回调就把 7 行一口气放完了。
  if (startIndex > 0 && cells[0]) {
    window.scrollTo(0, Math.max(0, cells[0].getBoundingClientRect().top + window.scrollY - 90));
  }
  // 默认就停在 3 行。只有「整页根本滚不动」（短列表 + 高屏）才补几行，
  // 否则人看不到按钮也滚不动，等于卡死。
  requestAnimationFrame(() => {
    if (stagedReveal && document.documentElement.scrollHeight <= (window.innerHeight || 800) + 4) stagedRevealTick(true);
  });
}
// fill：无视「快到底」的距离判断，只用于整页滚不动时把余下行补齐到能滚
function stagedRevealTick(fill = false) {
  const s = stagedReveal;
  if (!s || !s.g.isConnected) return;
  if (!fill && Date.now() < s.readyAt) return;   // 插卡/跳位的滚动不算「用户下拉」
  const rect = s.g.getBoundingClientRect();
  const vh = window.innerHeight || 800;
  // 2026-12-29：gallery 已用 min-height 预留整批高度，rect.bottom 恒在最终位置，
  // 改按「最后一张已露出的卡」底边判断滚动进度，保持原来「往下滚逐行放开」的节奏。
  const lastShown = s.cells[s.shown - 1];
  const shownBottom = lastShown ? lastShown.getBoundingClientRect().bottom : rect.top;
  // 2026-12-23 修：右栏「本周精选」是绝对定位，可能比左栏高 3000px+ 把整页撑高；
  // 列表/无图模式下左栏只露 3 行就滚完了右栏，gallery 早已滚出视口上方，
  // 只按 gallery 底部判断就永远不放行剩余行，「加载更多」和「下拉自动加载」一起卡死。
  // 页面已经滚到底时（用户无处可滚）直接补齐本批，亮出「加载更多」。
  const atPageBottom = (document.documentElement.scrollHeight - (window.scrollY + vh)) <= 420;
  if (atPageBottom) fill = true;
  if (!fill && shownBottom > vh + Math.min(420, vh * 0.5)) return;   // 还早，等用户往下滚
  const next = atPageBottom ? s.cells.slice(s.shown) : s.cells.slice(s.shown, s.shown + s.cols);
  if (!next.length) return;
  next.forEach(el => el.classList.remove('dm-deferred'));
  s.shown += next.length;
  if (s.shown >= s.cells.length) {
    stagedReveal = null;
    // 全部露出后保留预留高度，避免清除样式那一帧再做一次布局（下次 reset/下一批 stageReveal 会重写）
    if (atPageBottom) stagedFillAt = Date.now();
    s.onDone();
  } else if (fill && document.documentElement.scrollHeight <= vh + 4) {
    requestAnimationFrame(() => stagedRevealTick(true));   // 还是滚不动，继续补
  }
}
window.addEventListener('scroll', () => { if (stagedReveal) stagedRevealTick(); }, { passive: true });
window.addEventListener('resize', () => { if (stagedReveal) stagedRevealTick(); }, { passive: true });

async function loadWanderIntoGallery(reset = true, force = true) {
  const g = $('gallery');
  if (!g || wanderBusy) return;
  if (!force && Date.now() - wanderLastAt < WANDER_REFETCH_GAP) return;   // 静默同步节流，别反复推进队列
  // 「清空已看 / 从头再翻」带过来的回顶意图：一次性，本次重取就用掉（滚动在 finally 里做，等 DOM 落定）
  const backTop = reset && wanderWantTop;
  if (reset) wanderWantTop = false;
  wanderBusy = true;
  // 加载态放在最前面（点「随便逛逛 / 随便翻翻」立刻有反馈）：
  // 空状态原地压暗 / 空容器放「点灯」，然后才等广告数据——2026-11-10 修：
  // 原来这两步排在 ensureAds 之后，点了按钮画面一小段什么都不动，接着空状态突然消失、
  // loading 在视线外冒出来，观感就是「这东西居然从下边出来了」
  const seq = reset ? listLoadingStart() : 0;
  // 和 loadWorks 同一理由：先套上 4/5/6 列选择，再量栅格列数，否则首屏按 CSS 自适应的列数算
  //（1080 宽会量到 4 列、真渲染是 5 列），拉回来的条数跟实际列数对不上，尾巴又歪了
  applyGalleryCols();
  if (reset) {
    syncViewClass(g);
    renderListLoader();   // 只在容器全空且空状态没挂着时才放「点灯」；空状态挂着就原地压暗
  }
  // 2026-12-17：以前 await ensureAds() 放在 try 外面——adsReady 这个 Promise 一旦 reject（广告数据
  // 异常 / loadAds 里挂载广告槽抛错），这里就抛出且走不到 finally，wanderBusy 永远卡 true：
  // 之后所有重取（切回来、清空已看后的重取）全部静默失效。挪进 try 并单独兜住，广告拉不到不挡列表。
  try {
    try { await ensureAds(); } catch { /* 广告数据异常不该拖死列表加载（wanderBusy 必须能释放） */ }
    const reserve = wanderPromoReserve(reset);
    // 2026-12-30：多要 adTailExtra() 件余量卡——没广告时尾行多出来的会被 syncGridAdTail 先收着
    // （下批放出不丢），有广告（跨两列）时正好放出来把尾行补满。上限 72 与服务端一致。
    let size = Math.min(72, wanderSize(reserve) + adTailExtra());
    // 随机翻翻是「同 nonce 按 size 切片发牌」，同一轮里换 size 会漏项；整轮锁死首屏那次算出来的张数
    if (wanderMode === 'random') {
      if (reset || !wanderRandSize) wanderRandSize = size;
      else size = wanderRandSize;
    }
    const q = new URLSearchParams({ size: String(size), vid: visitorId() });
    if (wanderMode === 'random') {
      q.set('mode', 'random');
      q.set('seed', wanderNonce);
      q.set('page', String(wanderPage));
    } else if (!reset) {
      // 「加载更多」把屏上已有的 id 一起发过去，让服务端别再把它们发回来。
      // 只靠「已看名单」去重是不够的：追加的卡在视口下方，不会上报曝光，服务端那边
      // 池子毫无变化 → 每批都重新随机抽同一批没看过的，前端去重后只剩两三张新卡，
      // 按钮永远点不完（2026-11-13 手机端复现）。带上 exclude 每批都是整屏新卡。
      // 200 个上限：约 2.4KB，够翻完整站又不会把 URL 撑爆
      const onScreen = Array.from($('gallery').querySelectorAll(WANDER_CARD_SEL), el => el.dataset.id)
        .filter(Boolean).slice(-200);
      if (onScreen.length) q.set('exclude', onScreen.join(','));
    }
    // 2026-12-22 站长「电脑也系统优先」：把访客系统告诉服务端，只在随便逛逛取卡里做概率轻加权（×2），
    // 不是只推 Windows / macOS，也不影响 Web / App / 小程序等形态照常曝光。
    if (!q.has('mobileOS')) {
      let _os = 'pc';
      try {
        const ua0 = navigator.userAgent || '';
        if (/Android/i.test(ua0)) _os = 'android';
        else if (/iPhone|iPad|iPod/i.test(ua0) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) _os = 'ios';
        else {
          const pl = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '';
          if (/Mac/i.test(pl) || /Mac OS X/i.test(ua0)) _os = 'macos';
          else if (/Win/i.test(pl) || /Windows/i.test(ua0)) _os = 'windows';
        }
      } catch (e) {}
      q.set('mobileOS', _os);
    }
    // 2026-12-23 首页首屏直出：服务端已按同一个人（dm_vid cookie）取好第一批卡，写进 #dm-boot.wander
    // （结构与 /api/discover 响应体一字不差，见 server-src 的 homeWanderBoot）。首屏直接拿来用——
    // 不再发这一个请求，配上 #gallery 里的静态卡，首屏卡片不用等网络。只认「整屏重取 + pool 模式 +
    // 同一个人」；用完就丢，之后的刷新 / 清空已看 / 从别页切回首页照旧走接口。
    const bootW = (reset && wanderMode === 'pool' && BOOT && BOOT.wander
      && BOOT.wander.vid === visitorId() && BOOT.wander.ok !== false) ? BOOT.wander : null;
    let data = null;
    if (bootW) {
      BOOT.wander = null;
      data = bootW;
    } else {
      const res = await fetch('/api/discover?' + q.toString(), { cache: 'no-store' });
      if (res.status === 404) {
        // 后台把模块关了：回落到最新，不留死档位（模块都可能关掉，这条兜底不写进排序记忆，
        // 否则下次打开先请求 wander、再 404、再跳最新，白闪一下）
        state.sort = 'latest';
        syncSortToggle();
        return loadWorks();
      }
      data = await res.json().catch(() => null);
    }
    if (!data || data.ok === false) return;
    // 等待网络期间用户切走了（点了最新/最热、搜索、收藏）：这批是过时数据，
    // 别再覆盖人家的新列表。加载态由 finally 统一收掉，这里直接放弃渲染。
    if (state.sort !== 'wander' || state.q || !isPlainListView()) return;
    wanderLastAt = Date.now();
    wanderTotal = data.total || 0;
    wanderLeft = typeof data.left === 'number' ? data.left : 0;
    // 2026-12-17：计数改用服务端 unseen（可推荐总数 − 真看过的），发出去的卡不扣；
    // 老接口没下发 unseen 时退回旧口径，别显示成 0。
    wanderUnseen = typeof data.unseen === 'number' ? data.unseen : wanderLeft;
    // 2026-12-17 站长反馈「选了只重置推荐，左边计数没变化」：以前计数拖到整套渲染最后才写，
    // 中间挂推荐卡 / 工具卡 / 整行对齐任何一步抛错都被外层 catch 吞掉，计数就停在旧值，
    // 而服务端其实早清空了。数据一到先写计数，后面装饰步骤出错也不影响这行数字。
    paintWanderCount();
    // 「新」角标分界线：首屏锁一次，后续批次沿用（服务端半小时内返回同一个值，
    // 所以翻到后面「新」也不会时有时无）；没有这个字段（老接口/模块降级）就一律不标
    if (reset || !WANDER_FRESH_SINCE) {
      const fs = Number(data.freshSince) || 0;
      if (fs > 0) WANDER_FRESH_SINCE = fs;
    }
    (Array.isArray(data.revisit) ? data.revisit : []).forEach(id => wanderRevisitIds.add(id));
    const list = Array.isArray(data.list) ? data.list : [];
    const emptyBox = $('empty');
    // 清理上一轮残留（有内容时要撤掉空状态的按钮/说明，切回普通列表也别留着）
    emptyBox.querySelectorAll('.wander-empty-btns, .wander-empty-sub, .wander-empty-reset').forEach(n => n.remove());
    emptyBox.classList.remove('wander-empty');
    // 优先池空（这个人把全站看完了）→ 空状态给三个出口，不硬凑重复内容（spec §6.4）
    if (wanderMode === 'pool' && data.state === 'empty') {
      const ghBefore = Math.round(g.getBoundingClientRect().height);
      if (reset) clearGalleryForRender(g);   // 留住广告格，别把 <ins> 一起铲掉
      g.classList.remove('list-mode', 'noimg-mode');
      const emptyP = emptyBox.querySelector('p');
      if (emptyP) { emptyP.textContent = '全站的作品你都看过了'; emptyP.className = 'wander-empty-title'; }
      emptyBox.classList.add('wander-empty');
      // 结构：标题 → 一句说明（副标题）→ 三个出口按钮 → 清空已看重置链接，间距交给 CSS 统一控
      emptyBox.insertAdjacentHTML('beforeend', `
        <p class="wander-empty-sub">「随便翻翻」是全站乱序翻页，看过的也会出现</p>
        <div class="wander-empty-btns">
          <button class="btn-primary" id="wanderBtnRandom" type="button">随便翻翻</button>
          <button class="btn-ghost" id="wanderBtnNew" type="button">去最新</button>
          <button class="btn-ghost" id="wanderBtnHot" type="button">去看最热</button>
        </div>
        <p class="wander-empty-reset"><a href="javascript:void(0)" id="wanderResetSeen">清空已看，重新推荐</a></p>`);
      emptyBox.style.display = 'block';
      $('wanderBtnRandom').onclick = () => { wanderNewNonce(); loadWanderIntoGallery(true); };
      $('wanderBtnNew').onclick = () => wanderGoSort('latest');
      $('wanderBtnHot').onclick = () => wanderGoSort('hot');
      $('wanderResetSeen').onclick = wanderResetSeen;
      easeGalleryShrink(ghBefore);   // 列表换成空状态高度塌一大截，缓动放掉别「啪」一下
      $('workCount').textContent = `共 ${data.total} 件`;
      $('loadMore').style.display = 'none';
      return;
    }
    // 随机翻翻翻到底 → 页内提示 + 出口，加载更多收起来
    if (wanderMode === 'random' && !list.length) {
      $('loadMore').style.display = 'none';
      if (!reset) {
        g.insertAdjacentHTML('beforeend', `
          <div class="wander-foot">
            <button class="btn-primary" id="wanderAgain" type="button">从头再翻</button>
            <button class="btn-ghost" id="wanderBack" type="button">回到随便逛逛</button>
            <span class="wander-foot-hint">这一轮翻完了</span>
          </div>`);
        $('wanderAgain').onclick = () => { wanderNewNonce(); loadWanderIntoGallery(true); };
        $('wanderBack').onclick = () => { wanderClearState(); wanderMode = 'pool'; wanderPage = 0; wanderWantTop = true; loadWanderIntoGallery(true); };
      }
      return;
    }
    const ghBefore = Math.round(g.getBoundingClientRect().height);   // 替换前高度，给高度缓动用
    if (reset) { clearGalleryForRender(g); $('empty').style.display = 'none'; }   // 数据到手再替换，加载期间空状态/旧卡原地留着，高度稳定
    // 追加批次去重：正常不会再撞（请求带了 exclude），这里留一道兜底，
    // 防的是「点了加载更多、同时自动触发也发了一次」这种并发双发
    const existing = new Set(Array.from(g.querySelectorAll(WANDER_CARD_SEL), el => el.dataset.id));
    // 上一次「尾部整行对齐」摘下来的几件作品先补回队首（2026-12-11），再拼本批。
    // reset 时直接丢掉：整屏重取会重新拿到它们，留着反而会出现两张一样的卡。
    if (reset) wanderTailCarry = [];
    const head = wanderTailCarry;
    wanderTailCarry = [];
    // 寄存件可能又被服务端发回来（它没上报过曝光，仍在「没看过」池里），
    // 所以拼完还要按 id 去一次重，别在同一批里画两张一样的卡。
    const seenFresh = new Set();
    const incoming = [];
    for (const w of (head.length ? head.concat(list) : list)) {
      const k = String(w && w.id);
      if (!w || seenFresh.has(k)) continue;
      if (!reset && existing.has(w.id)) continue;
      seenFresh.add(k);
      incoming.push(w);
    }
    const fresh = incoming;
    if (!reset && !fresh.length) {
      // 服务端已经把屏上的全排掉了还给不出新卡 = 没看过的都在页面里了。
      // 以前这里静默 return，按钮原地留着 → 用户能一直点、每点一次什么都不动（线上那个 bug）。
      wanderBusy = false;
      state.hasMore = false;
      $('loadMore').style.display = 'none';
      if (wanderMode === 'pool') mountWanderPoolFoot();
      return;
    }
    syncViewClass(g);
    if (reset) { stagedReveal = null; g.style.minHeight = ''; g.style.alignContent = ''; }   // 整屏重取：上一批的露出进度与预留高度作废
    // 2026-12-10：reset 后 clearGalleryForRender 会留住广告格 .ad-cell，children.length 至少为 1；
    // 若照旧传它当 startIndex，stageReveal 里 startIndex>0 会把视口强行滚到列表第一排——
    // 刷新首页 / 切回首页 / 直接输入域名都中招。reset 传 0：新卡从 0 切，广告格由 filter 排除。
    const stageFrom = reset ? 0 : g.children.length;   // 本批插进来之前的格数（加载更多时前面的批不动）
    // 随便逛逛：每 5 行一组坑位（2026-12-11，站长定）——组尾补在投卡（走投放计费）、
    // 组内给注册有佣金/下单有佣金作品挂「合作」角标。坑位对所有批次生效（含首屏），
    // 素材不足由普通作品自然补位；首屏另由 mountWanderPromo 在最前面插首页第一格推荐卡。
    g.insertAdjacentHTML('beforeend', buildWanderBatchHtml(fresh, true));
    bindCards(g);
    wanderObserve(g);
    wireWanderPromos(g);   // 给本批新插的推荐卡接点击/曝光（首屏那张由 mountWanderPromo 接）
    // 首屏闸门：整屏重取（刷新/切回）时，屏幕里已有的卡先不计数；「加载更多」说明
    // 用户在往下翻，立即放行（追加的卡本来就在视口下方，走正常观测）
    if (reset) {
      armWanderFoldGate();
    } else if (wanderFoldGate) {
      releaseWanderFold();
    }
    if (reset) mountWanderPromo();   // 首屏最前面插首页第一格推荐卡（只插一张，其余全是正常作品）
    if (reset) mountToolCards();     // 企业合作工具卡：随便逛逛也插（2026-11-17），随机落在第 3 张以后；看完了不插
    // 2026-12-30 尾行整行收尾旧逻辑（摘卡寄存）退役：改由 syncGridAdTail 统一收尾——
    // 请求多要了 adTailExtra() 余量卡，广告 filled 时放出来补满尾行、没广告时收着下批放出，
    // 作品一件不丢（见 syncGridAdTail 注释）。
    // 广告格落到「首屏自荐卡 + 第一排作品」之后（2026-12-13 晚站长：一进来就是大广告很难看）。
    // 放在 mountWanderPromo（自荐卡插到广告后）/ mountToolCards / 尾部对齐都做完之后，
    // 这样前移的「前一排卡」里含自荐卡，自荐仍是视觉第一张，广告排在它和后面作品之后。
    if (reset) placeAdCellAfter(g, galleryCols());
    $('listTitle').textContent = state.q ? `搜索「${state.q}」` : '全部作品';
    syncSearchClearBtn();   // 清空搜索按钮跟着标题走：只有搜索结果态才露出
    renderSearchDidYouMean(null);   // 随便逛逛不带关键词，别留着上一次搜索的「你是不是想搜」
    // 排序说明 ⓘ 2026-11-11（二次挪）：常驻挂在「全部作品」计数行（HTML 里随 workCount），
    // 不再按池模式显隐——它解释的排序规则在最新/最热下也成立（一键筛选/搜索会切回最新）。
    // hasMore：left 是「还没发过的件数」（服务端发卡即记 delivered）。
    // 屏上的卡都已发过、不再计入 left，所以 left>0 就说明还有没屏发的卡，按钮该继续亮。
    // 旧口径 left > 屏上渲染数 是两套口径打架的产物，刷新后会误报「已全部翻完」。
    if (wanderMode === 'pool') {
      state.hasMore = wanderLeft > 0;
    } else {
      state.hasMore = true;   // 随机翻翻：服务端洗牌按页发牌，翻到头会回空批次给「从头再翻」出口
    }
    // 2026-12-30 尾行统一收尾：有广告时把尾行缺的用余量作品补全，没广告时把尾行多的先收着下批放出
    // （要放在 state.hasMore 定稿之后：最后一批不藏，藏了没地方再出）
    syncGridAdTail(g);
    watchAdCellFill(g);   // 广告格异步拿到/失去创意后再算一次
    // 一批 10 行先露 3 行，滚到 10 行齐了才亮按钮 / 挂到底出口
    stageReveal(g, stageFrom, galleryCols(), () => {
      $('loadMore').style.display = state.hasMore ? 'inline-block' : 'none';
      if (wanderMode === 'pool' && !state.hasMore) mountWanderPoolFoot();
    });
    if (reset) easeGalleryShrink(ghBefore);   // 只露 3 行后列表矮了一截：缩上来变成缓动，不抖
    // 计数文案：pool 模式用 unseen（看过才减，见 paintWanderCount）；翻完的「已全部翻完」
    // 也只在真看过全部之后出现（unseen==0），不再跟着「下一批发完」提前跳出来（2026-12-17）
    if (wanderMode === 'pool') {
      paintWanderCount();
    } else {
      $('workCount').textContent = `随机翻翻 · 第 ${wanderPage + 1} 批`;
    }

  } catch { /* 统计失败不影响页面 */ } finally {
    wanderBusy = false;
    listLoadingEnd(seq);   // 成功失败都收工：撤掉压暗，计数已被真实数字覆盖
    // 默认首屏就是「随便逛逛」：等它落定后空闲预热「最新/最热」，
    // 这样用户点那两个排序时数据已在内存、零等待（内部幂等，只真正预热一次）。
    if (reset) warmWorksSorts();
    // 清空已看 / 从头再翻：入口都在列表底部，新一屏回来必须把视口带回第一屏，
    // 否则人盯着第二屏、还得自己拐回去（2026-11-18 用户反馈）。
    // 落地后重设首屏闸门：刚才那份是按底部位置算的，已经对不上；重设后口径和刷新出来的首屏一致
    //（屏上的卡先不计数，等用户真的往下滚）。
    if (backTop) {
      scrollWanderToTop();
      armWanderFoldGate();
    }
  }
}

// 卡片在视口中间 60% 带内的可见比例（0~1）。上下各 20% 不算——边缘扫过不等于看过。
// 用几何量实测，不依赖 IntersectionObserver 的回调时机。
function wanderCardShown(el) {
  if (!el || !el.isConnected) return 0;
  const r = el.getBoundingClientRect();
  if (r.height <= 0) return 0;
  const vh = window.innerHeight || 1;
  return (Math.min(r.bottom, vh * 0.8) - Math.max(r.top, vh * 0.2)) / r.height;
}

// 曝光观测（2026-12-06 收紧）：中心带 + 滚动停下后 1.5s 才算。
// 原来「可视 50% 持续 500ms」会把一屏 12 张同时烧掉——500ms 只够页面稳下来，不够看一眼。
// 三道闸：① rootMargin 只取中间 60%；② 滚动中清空所有计时、停下 200ms 才重新累计；
// ③ 定时器响时再核一次几何位置，挡住惯性滑动时晚到的回调。
// 走到 wanderMarkSeen 就是「真看到了」，服务端写 ids 并把这条卡从 delivered 里移除。
function wanderClearDwell() {
  for (const el of wanderVisible) {
    if (el._wanderTimer) { clearTimeout(el._wanderTimer); el._wanderTimer = null; }
  }
}
function wanderStartDwell() {
  wanderDwellTimer = null;
  for (const el of wanderVisible) {
    if (el._wanderTimer) continue;
    el._wanderTimer = setTimeout(() => {
      el._wanderTimer = null;
      if (!wanderVisible.has(el)) return;
      if (wanderCardShown(el) < 0.5) return;   // 复核：慢了一拍的回调不算数
      const id = el.dataset && el.dataset.id;
      if (id) wanderMarkSeen(id);
    }, 1500);
  }
}
function wanderScheduleDwell() {
  if (wanderDwellTimer) clearTimeout(wanderDwellTimer);
  wanderDwellTimer = setTimeout(wanderStartDwell, 200);
}
function wanderObserve(grid) {
  wanderClearDwell();
  wanderVisible.clear();
  if (wanderObserver) wanderObserver.disconnect();
  if (!('IntersectionObserver' in window)) return;
  wanderObserver = new IntersectionObserver(entries => {
    for (const en of entries) {
      const el = en.target;
      if (en.isIntersecting && en.intersectionRatio >= 0.5) {
        wanderVisible.add(el);
        wanderScheduleDwell();
      } else {
        wanderVisible.delete(el);
        if (el._wanderTimer) { clearTimeout(el._wanderTimer); el._wanderTimer = null; }
      }
    }
  }, { threshold: [0.5], rootMargin: '-20% 0px -20% 0px' });
  grid.querySelectorAll(WANDER_CARD_SEL).forEach(el => {
    if (el.classList.contains('promo-card') || el.classList.contains('promo-row')) return;   // 推荐卡不算随便逛逛有机曝光
    wanderObserver.observe(el);
  });
  if (!wanderScrollBound) {
    wanderScrollBound = true;
    window.addEventListener('scroll', () => {
      if (!wanderObserver) return;   // 已切回最新/最热：别在非逛逛页空转定时器
      wanderClearDwell();      // 还在滑就不算停留
      wanderScheduleDwell();
    }, { passive: true });
  }
}
function wanderStopObserve() {
  if (wanderObserver) wanderObserver.disconnect();
  wanderObserver = null;
  wanderClearDwell();
  wanderVisible.clear();
  if (wanderDwellTimer) { clearTimeout(wanderDwellTimer); wanderDwellTimer = null; }
}
// ---------- 各自然浏览位置的曝光观测（2026-12-10；当晚补齐长尾位置）----------
// 与逛逛同一把尺子：作品条目露出过半、停留 1.5s 才算一次曝光；同一作品同一位置 5 分钟内
// 由 trackWorkSurface 再挡一层重复。逛逛有自己的首屏闸门 + 发牌去重，不在这里重复观测。
// 监听器挂在容器上，列表 innerHTML 换掉也不失效；每次重绘后重新 observe 子节点即可。
const wsObservers = {};
function wsStopObserve(key) {
  const rec = wsObservers[key];
  if (!rec) return;
  rec.observer.disconnect();
  rec.timers.forEach(t => clearTimeout(t));
  delete wsObservers[key];
}
function wsObserveCards(key, container, selector, surfaceOf) {
  if (!container || typeof IntersectionObserver !== 'function') return;
  wsStopObserve(key);
  const timers = new Map();
  const observer = new IntersectionObserver(entries => {
    for (const en of entries) {
      const el = en.target;
      if (en.isIntersecting && en.intersectionRatio >= 0.5) {
        if (timers.has(el)) continue;
        const t = setTimeout(() => {
          timers.delete(el);
          if (!el.isConnected) return;
          const r = el.getBoundingClientRect();
          if (r.bottom <= 0 || r.top >= (window.innerHeight || 800)) return;
          const surface = typeof surfaceOf === 'function' ? surfaceOf() : surfaceOf;
          if (surface && el.dataset.id) trackWorkSurface(el.dataset.id, surface, 'imp');
        }, 1500);
        timers.set(el, t);
      } else if (timers.has(el)) {
        clearTimeout(timers.get(el));
        timers.delete(el);
      }
    }
  }, { threshold: [0.5], rootMargin: '-20% 0px -20% 0px' });
  container.querySelectorAll(selector).forEach(el => {
    // 推广卡走 adTrack 自己的账，不混进作品的位置曝光
    if (el.dataset.id && !el.dataset.nativePromo && !el.classList.contains('promo-card')
        && !el.classList.contains('promo-row')) observer.observe(el);
  });
  wsObservers[key] = { observer, timers };
}
// 搜索结果从「最新/最热」里单拆：带关键词来的人是「找」，不是顺手刷列表。
const wsListSurface = () => state.q ? 'search' : ((state.sort === 'latest' || state.sort === 'hot') ? state.sort : '');
function wsObserveGallery() {
  wsObserveCards('gallery', $('gallery'), '.card[data-id], .work-row[data-id]', wsListSurface);
}
function wsObserveRank() {
  wsObserveCards('rank', $('rankView'), '.rank-item[data-id], .rk-row[data-id]', 'rank');
}
// 长尾位置只按容器 + 路由认，不在 render 里到处传 surface；个人书架（收藏/点赞）刻意不进表。
const WS_EXTRA_BOXES = {
  discPcGallery: 'discover', authorGallery: 'authorPage', tagGallery: 'tag',
  listGallery: 'collection', miniList: 'mini'
};
function wsSurfaceOfBox(box) {
  if (!box) return '';
  const s = WS_EXTRA_BOXES[box.id];
  if (!s) return '';
  const p = zmPath();
  if (s === 'discover' && !zmIsFindPath(p)) return '';
  if (s === 'authorPage' && !p.startsWith('/u/')) return '';
  if (s === 'tag' && !p.startsWith('/tag/')) return '';
  if (s === 'collection' && !p.startsWith('/list/')) return '';
  if (s === 'mini' && p !== '/mini') return '';
  return s;
}
function wsObserveExtraCards(container) {
  if (!container || !wsSurfaceOfBox(container)) return;
  wsObserveCards('ws-' + container.id, container,
    '.card[data-id], .work-row[data-id], .mini-card[data-id]',
    () => wsSurfaceOfBox(container));
}
// 点击进详情：逛逛那条在 bindWanderClicks 里单独报；下面两个监听分别管首页列表和其余位置。
// 派发阶段用 capture=true 抢在卡片自己的绑定前，只记「点进作品」，不碰按钮/新标签页。
let wsGalleryClickBound = false;
function bindWorkSurfaceClicks() {
  if (wsGalleryClickBound) return;
  const g = $('gallery');
  if (!g) return;
  wsGalleryClickBound = true;
  g.addEventListener('click', e => {
    const s = wsListSurface();
    if (!s) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (e.target.closest && e.target.closest('.card-actions, [data-fav], [data-likework], [data-share-work], [data-blockwork], [data-coll-pick], .cmp-pick, .lt-reward, a:not(.card-link)')) return;
    const el = e.target.closest && e.target.closest('.card[data-id], .work-row[data-id]');
    if (el && el.dataset.id && !el.dataset.nativePromo && !el.classList.contains('promo-card')
        && !el.classList.contains('promo-row')) {
      // 真点进详情就当场贴标，返回列表不用重取；只改本地状态，不动统计口径。
      if (state.sort === 'latest' || state.sort === 'hot') {
        wanderRevisitIds.add(String(el.dataset.id));
        paintOpenedBadge(el);
      }
      trackWorkSurface(el.dataset.id, s, 'clk');
    }
  }, true);
}
let wsExtraClickBound = false;
function bindWorkSurfaceExtraClicks() {
  if (wsExtraClickBound) return;
  wsExtraClickBound = true;
  document.addEventListener('click', e => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const el = e.target.closest && e.target.closest('.card[data-id], .work-row[data-id], .mini-card[data-id], .related-item[data-id]');
    if (!el || !el.dataset.id || el.dataset.nativePromo || el.classList.contains('promo-card')
        || el.classList.contains('promo-row') || el.closest('#gallery') || el.closest('#rankView')) return;
    // 详情推荐是一行一个 button，本身就是要点的入口；其它卡只认「整卡/封面/标题」点击。
    const isRelated = el.classList.contains('related-item');
    const s = isRelated ? 'detail' : wsSurfaceOfBox(el.closest(Object.keys(WS_EXTRA_BOXES).map(id => '#' + id).join(',')));
    if (!s) return;
    if (!isRelated && e.target.closest('button, a:not(.card-link):not(.mini-cover):not(.mini-name), .card-actions, [data-fav], [data-likework], [data-share-work], [data-blockwork], [data-coll-pick], .lt-reward')) return;
    trackWorkSurface(el.dataset.id, s, 'clk');
  }, true);
}
bindWorkSurfaceExtraClicks();

function wanderMarkSeen(id) {
  if (wanderFoldGate && wanderFoldGate.has(id)) return;   // 首屏闸：用户滚动前不记录
  const now = Date.now();
  if (now - (wanderSeen5m.get(id) || 0) < 5 * 60 * 1000) return;   // 防抖：来回滚动不刷计数
  wanderSeen5m.set(id, now);
  // 2026-12-10：逛逛自己的 expo 账照旧（发牌/CTR 用），另记一份按天位置账给站长看
  trackWorkSurface(id, 'wander', 'imp');
  if (wanderSeen5m.size > 300) {   // 内存兜底：只留最近的
    const cut = now - 5 * 60 * 1000;
    for (const [k, t] of wanderSeen5m) if (t < cut) wanderSeen5m.delete(k);
  }
  wanderPending.add(id);
  if (!wanderFlushTimer) wanderFlushTimer = setTimeout(wanderFlushExpo, 300);
  // 2026-12-17：「还有 N 件没逛过」改成本地「看过才减一」——这里只在卡片停稳 1.5 秒
  // 确认看过时才走到，所以和文案口径一致；同一张只减一次（wanderSeenLocal），清空已看时清空。
  if (wanderMode === 'pool' && !wanderSeenLocal.has(id)) {
    wanderSeenLocal.add(id);
    if (wanderUnseen > 0) wanderUnseen--;
    paintWanderCount();
    if (wanderUnseen <= 0 && state.sort === 'wander') {
      state.hasMore = false;
      $('loadMore').style.display = 'none';
      mountWanderPoolFoot();
    }
  }
}
function wanderFlushExpo() {
  wanderFlushTimer = null;
  if (!wanderPending.size) return;
  const ids = [...wanderPending];
  wanderPending.clear();
  try {
    fetch('/api/track', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true,
      body: JSON.stringify({ path: location.pathname + location.search, action: 'expo', ids, vid: visitorId() })
    }).catch(() => {});
  } catch { /* ignore */ }
}
// 详情点击上报：单独字段，不改 n、不消耗曝光名额（方案 A）
function trackExpoClick(id) {
  if (!id) return;
  try {
    fetch('/api/track', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true,
      body: JSON.stringify({ path: location.pathname + location.search, action: 'expoClick', workId: id, vid: visitorId() })
    }).catch(() => {});
  } catch { /* ignore */ }
}

async function loadUpcoming() {
  const sec = $('barUpcoming'), row = $('barUpList');
  if (!sec || !row) return;   // 只在酒馆页有这个容器，别的页面不白拉接口
  try {
    const d = await (await fetch('/api/upcoming?limit=4')).json();
    const items = (d && d.items) || [];
    // 签名一致就不动 DOM：静默刷新时不打断用户点「提醒我」
    const sig = items.map(w => `${w.id}:${w.watchCount}:${w.watched ? 1 : 0}:${w.progress}`).join('|');
    if (sig === upcomingSig) return;
    upcomingSig = sig;
    if (!items.length) { sec.hidden = true; row.innerHTML = ''; return; }
    row.innerHTML = items.map(upcomingCardHtml).join('');
    sec.hidden = false;
    bindUpcoming(row);
  } catch { sec.hidden = true; }
}

function bindUpcoming(row) {
  row.querySelectorAll('.up-card').forEach(el => {
    el.onclick = e => { if (e.target.closest('[data-watch]')) return; openWork(el.dataset.id); };
  });
  row.querySelectorAll('[data-watch]').forEach(btn => {
    btn.onclick = async e => {
      e.stopPropagation();
      if (!state.user) { openAuth('login'); return; }
      const on = !btn.classList.contains('is-on');
      btn.disabled = true;
      try {
        const r = await fetch('/api/works/' + encodeURIComponent(btn.dataset.watch) + '/watch', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on })
        });
        const d = await r.json();
        if (!r.ok) { showToast(d.error || '操作失败', undefined, 'err'); return; }
        btn.classList.toggle('is-on', !!d.watched);
        btn.innerHTML = `${d.watched ? '✓ 已订阅' : `<span class="ico">${ic('bell')}</span> 提醒我`}${d.watchCount ? ` · ${d.watchCount}` : ''}`;
        upcomingSig = '';   // 计数变了，下次刷新重画一次
        showToast(d.watched ? '上线当天会给你发站内消息' : '已取消上线提醒', undefined, 'ok');
      } catch { showToast('操作失败，请稍后重试', undefined, 'err'); }
      finally { btn.disabled = false; }
    };
  });
}

// ---------- 首页右栏「酒馆最热」（2026-12-04 上线，2026-12-23 站长定下掉）----------
// 首页右栏过满，酒馆最热整块撤下；酒馆热度自有 /bar 承接，不再在首页复述。

// ---------- 首页右栏「昨日之星」（2026-12-07）----------
// 昨天 0 点结算的全站每日冠军：/api/day-stars 倒序第一条就是。一天只评一位，
// 卡片带封面和分数，整卡（冠军+亚季军行）都跳 /stars 档案页；「往期」在版块头同一个去处。
// 2026-12-07 站长反馈：原来冠军开作品详情、亚季军各开各的，点着别扭，改成整卡一个链接。
// 手机端保留（跟精选/酒馆最热 ≤640 隐藏不同口径）：一张小卡正好当每天回来看看的钩子。
function homeStarCardHtml(s) {
  // T12:00+08:00 是取「北京那天是周几」的稳招：锚在正午，getUTCDay 不会因为时区偏回前一天
  const wd = '日一二三四五六'[new Date(s.day + 'T12:00:00+08:00').getUTCDay()];
  const cover = s.thumb
    ? `<img class="star-cover" src="${escapeHtml(imgUrl(s.thumb, 400))}" alt="" width="52" height="52" loading="lazy" decoding="async" />`
    : `<span class="star-cover star-cover-blank">${ic('star')}</span>`;
  // 同日亚季军跟冠军一起展示；整卡就是一枚 a，内部全用 span，避免按钮套链接
  const runners = Array.isArray(s.runners) ? s.runners : [];
  const runnersHtml = runners.length
    ? `<span class="star-runners">${runners.map(r =>
        `<span class="star-runner"><b>${r.rank === 2 ? '亚军' : '季军'}</b><span class="st-runner-t">${escapeHtml(r.title)}</span><i>${Number(r.score) || 0} 分</i></span>`
      ).join('')}</span>`
    : '';
  return `<a class="star-card" href="/stars" title="查看每日之星档案">` +
    `<span class="star-main">` +
      cover +
      `<span class="star-body">` +
        `<span class="star-kicker">${escapeHtml(s.day.slice(5))} 周${wd} · ${Number(s.score) || 0} 分</span>` +
        `<b class="star-title">${escapeHtml(s.title)}</b>` +
        `<small class="star-meta">${escapeHtml(s.author || '')}${s.author ? ' · ' : ''}赞${s.likes || 0} 藏${s.favs || 0} 评${s.cmts || 0} 访${s.uv || 0}</small>` +
      `</span>` +
      `<span class="star-badge" title="每日之星">${ic('star')}</span>` +
    `</span>` +
    runnersHtml +
  `</a>`;
}
// 2026-12-12 首屏性能：昨日之星有三处会叫（启动 12-main、右栏静默同步、视图重绘 05-pages），
// 实测首屏一次加载拉了 3 次 /api/day-stars（15KB + 3 个 RTT）。同一份冠军数据 30s 内复用，
// 并发调用共用同一个 Promise，别各开一条请求。
let _homeStarAt = 0, _homeStarData = null, _homeStarInflight = null;
async function loadHomeStar() {
  const sec = $('homeStar'), list = $('homeStarList');
  if (!sec || !list) return;   // 容器只在首页右栏，别的页面不白拉接口
  // 整卡是原生 a[href=/stars]，点击走浏览器默认跳转；跟版块头「往期」同一去处，不用再绑委托
  try {
    if (!_homeStarData || Date.now() - _homeStarAt > 30000) {
      if (!_homeStarInflight) {
        _homeStarInflight = fetch('/api/day-stars', { cache: 'no-store' })
          .then(r => r.json())
          .then(d => { _homeStarData = d; _homeStarAt = Date.now(); return d; })
          .finally(() => { _homeStarInflight = null; });
      }
      await _homeStarInflight;
    }
    const d = _homeStarData;
    const s = (Array.isArray(d && d.days) && d.days[0]) || null;
    // 没有归档冠军（开站头几天 / 全站当日 0 分）就整块收起，不留空框
    if (!s || !s.id) { sec.hidden = true; list.innerHTML = ''; return; }
    sec.hidden = false;
    list.innerHTML = homeStarCardHtml(s);
  } catch { sec.hidden = true; }   // 拉失败收起，宁可少一栏也别留空框
}

// ---------- 今日三题（首页板块，2026-12-20）----------
// 每次进首页自动挑下一组 3 个专题（/api/work-topics/daily：2026-12-20 站长改按曝光次数公平轮转——
// 首页每展示一次就往后取 3 个，一轮内每个专题恰好曝光一次；不按天，周日/工作日流量差太多）。
// 容器是静态 HTML 且默认 hidden，拉不到就整块不露，不影响其它首页模块；5 分钟冷却防来回切页打接口。
let homeDailyAt = 0, homeDailyList = null, homeDailyInflight = null;
function homeDailyCardHtml(t) {
  // 2026-12-31 站长：一排多展示几件（3→6），优先作品 icon（favicon），没 icon 才用首图；坏图直接摘掉不留破框
  const works = (t.works || []).slice(0, 6);
  const thumbs = works.map(w => {
    const src = w.favicon || w.thumb || w.image || '';
    return src ? `<span class="hdd-th"><img src="${escapeHtml(imgUrl(src, 400))}" alt="" loading="lazy" onerror="this.parentNode.remove()" /></span>` : '';
  }).join('');
  const heat = Number(t.heat) || 0;
  const heatTip = `近 30 天 ${Number(t.uv) || 0} 人进过 · ${Number(t.pv) || 0} 次进入（热度 = 人数 + 次数÷4）`;
  return `<a class="hdd-card" href="/topic/${encodeURIComponent(t.slug)}" data-nav title="进合集：${escapeHtml(t.title || '')}">
    <span class="hdd-top">
      <span class="hdd-no">合集 ${String(Number(t.no) || 0).padStart(2, '0')}</span>
      <b class="hdd-title">${escapeHtml(t.title || '')}</b>
      <span class="hdd-heat${heat > 0 ? '' : ' is-zero'}" title="${escapeHtml(heatTip)}">热度 ${heat}</span>
    </span>
    <span class="hdd-sub">${escapeHtml(t.subtitle || t.summary || '')}</span>
    <span class="hdd-foot">
      <span class="hdd-thumbs">${thumbs}</span>
      <span class="hdd-count">${Number(t.count) || 0} 款</span>
    </span>
  </a>`;
}
async function loadHomeDailyTopics(force) {
  const sec = $('homeDaily'), list = $('homeDailyList');
  if (!sec || !list) return;   // 容器只在首页
  try {
    if (force || !homeDailyList || Date.now() - homeDailyAt > 300000) {
      if (!homeDailyInflight) {
        homeDailyInflight = fetch('/api/work-topics/daily', { cache: 'no-store' })
          .then(r => r.json())
          .then(d => { if (d && d.ok && Array.isArray(d.topics)) homeDailyList = d.topics; return d; })
          .finally(() => { homeDailyInflight = null; });
      }
      await homeDailyInflight;
      homeDailyAt = Date.now();
    }
    const topics = homeDailyList || [];
    if (!topics.length) { sec.hidden = true; list.innerHTML = ''; return; }
    list.innerHTML = topics.slice(0, 3).map(homeDailyCardHtml).join('');
    sec.hidden = false;
  } catch (e) { sec.hidden = true; }   // 拉失败收起，宁可少一栏也别留空框
}

// ---------- 站点数据条 / 此刻站里 / 热门合集（2026-12-08）----------
// 参考 AlternativeTo 的三个做法：用「站里有多少东西」建立信任、用「刚刚谁在动」制造活人感、
// 用「别人整理的清单」带动发现。三块都只在首页有容器，别的页面不白拉接口。

// 数字格式：一律千分位（14,138），不再缩成「1.4 万」。
// 2026-12-11 站长：缩万之后四格写法不统一（前三格是原数、最后一格是万），
// 而且「1.4 万」看不出量级细节；千分位四格同一种写法，tabler-nums 下也更好对齐。
function statNum(n) {
  n = Math.round(Number(n) || 0);
  return n.toLocaleString('en-US');
}

// 2026-12-10 修「切换页面回来数据条经常整块消失」：
// 容器是静态 HTML 且默认 hidden，只有拉到接口才敢露；但调用点原先只有 init 里
// 「首屏就落在首页」那一次。从内页刷新/直进内页再点回首页，就没人再拉，hidden 一直是 true。
// 现在补了首页路由与 pageshow/focus 的回调（见 05-pages.js:showHomeView 与 setupSilentSync），
// 这里加并发合并 + 60 秒冷却，免得来回切页把接口打穿（数据条变化本来就慢）。
let homeStatsBusy = false;
let homeStatsAt = 0;
const HOME_STATS_GAP = 60000;
async function loadSiteStats(force) {
  const box = $('heroStats');
  if (!box) return;
  if (homeStatsBusy) return;   // init 首屏与 SPA 切回可能撞一起，合并成一次请求
  if (!force && Date.now() - homeStatsAt < HOME_STATS_GAP) return;
  homeStatsBusy = true;
  homeStatsAt = Date.now();
  try {
    const d = await (await fetch('/api/site-scale', { cache: 'no-store' })).json();
    // 拿不到数就不占冷却：宁可下次切回再试，也别让整条空一整个窗口
    if (!d || !Number(d.works)) { box.hidden = true; homeStatsAt = 0; return; }
    const put = (id, v) => { const el = $(id); if (el) el.textContent = statNum(v); };
    put('hsWorks', d.works);
    put('hsCreators', d.creators);
    // 2026-12-11 站长：点赞/收藏太少（600 件作品才 270 赞 147 藏），改成「位访客 / 次作品浏览」。
    // 2026-12-11 二改：四格统一千分位（访客 8,449 / 浏览 14,138），访客那格不再单独 toLocaleString。
    put('hsVisitors', d.visitors);
    put('hsViews', d.views);
    // 2026-12-13：第五格「次跳转外链」——后端已把 11-12 之前的盲区补记进去，前端只负责显示
    if (Number(d.outClicks) > 0) put('hsOutClicks', d.outClicks);
    // 2026-12-08：排队预告是「未来态」，跟前面四格累计数不是一个意思，单独收在行尾胶囊里。
    // 2026-12-16 站长定稿：口径由 7 天收成 3 天（文案「未来 3 天，还有 N 件作品上架」），改读 queued3d。
    // 0 件或老接口没下发这个字段时整条收起，别显示「0 件排队」这种反而在报空档的文案。
    const queued = Number(d.queued3d) || 0;
    const qBox = $('hsQueue');
    if (qBox) qBox.hidden = queued <= 0;
    if (queued > 0) put('hsQueued', queued);
    // 2026-12-10：排队预告后面挂几枚即将上架的图标（后端已按上架时间排好、只给有 favicon 的）
    // 2026-12-11：先让数据条可见再画图标——fitQueueThumbs 要量行高，藏着的容器量出来是 0。
    box.hidden = false;
    const qp = Array.isArray(d.queuePreview) ? d.queuePreview : [];
    renderQueueThumbs(qp);
    // 2026-12-17 站长：此刻站里下方的「即将上架」图标墙，复用同一份 queuePreview，取前 12 枚铺 6×2。
    renderUpcomingGrid(qp);
  } catch {
    box.hidden = true;
    homeStatsAt = 0;   // 网络抖动也允许下次立刻重试（2026-12-10）
  } finally {
    homeStatsBusy = false;
  }
}

// 2026-12-10 站长要的「即将上架作品 icon」：行尾胶囊右侧露几枚作品 favicon。
// 2026-12-10 二改（站长）：改放 favicon（作品图标），一排小方块更齐整；不再用作品封面截图。
// favicon 是可选字段，后端已过滤掉没有的，前端这里再兜一层。按宽度最多露 16 枚。
// 2026-12-10 三改（站长）：数据条右侧还空得出两枚位置，8→10，继续不挤压文案。
// 2026-12-14 站长：间距别拉那么宽、跟以前一致，改成多露几枚而不是 space-between 铺开；
//   上限 10→16（server.js 同改），实际放几枚仍交给 fitQueueThumbs() 按宽度裁剪，自适应。
// 2026-12-11 站长：图标要跟排队胶囊同一行（原来整块被 flex-wrap 顶到第二行，左下方孤零零一排），
// 放不下就砍尾部几枚而不是换行——所以这里渲染完交给 fitQueueThumbs() 按实际宽度裁剪。
// 图只是预告，不是入口——定时件还没公开，点进去是空详情页，所以不做点击，只给 title 名字。
// 缺图/加载失败就丢掉那一枚，绝不留破图；一枚都没有就整条收起。
const QUEUE_THUMBS_MAX = 16;
let queueThumbItems = [];
let fitQueueRetry = 0;
function renderQueueThumbs(items) {
  const box = $('hsQueueThumbs');
  if (!box) return;
  queueThumbItems = (items || []).filter(it => it && it.favicon).slice(0, QUEUE_THUMBS_MAX);
  if (!queueThumbItems.length) { box.hidden = true; box.innerHTML = ''; return; }
  // favicon 多为方图、尺寸不一，统一裁进小方块；外链图标直出（imgUrl 对外链原样返回）
  box.innerHTML = queueThumbItems.map(it => {
    const name = String(it.name || '新作品');
    return `<span class="hs-qt" title="${escapeHtml(name)} 即将上架">` +
      `<img src="${escapeHtml(imgUrl(it.favicon, 400))}" alt="${escapeHtml(name)}" loading="lazy" decoding="async" onerror="this.parentNode.remove()" />` +
      `</span>`;
  }).join('');
  box.hidden = false;
  fitQueueThumbs();
}

// 2026-12-17 站长要的「即将上架作品图标墙」：此刻站里下方铺两行 favicon。
// 复用 renderQueueThumbs 的 queuePreview（后端已按上架时间排序、同一 favicon 去重、只给有图标的），
// 这里固定取前 12 枚铺 6×2，跟宽度无关。定时件还没公开，图标只做预告、不做点击入口，只给 title 报名字。
// favicon 是可选字段，后端已过滤；加载失败就丢掉那一枚，绝不留破图；一枚都没有整块收起。
const UPCOMING_GRID_MAX = 12;
function renderUpcomingGrid(items) {
  const sec = $('homeUpcoming');
  const box = $('homeUpcomingGrid');
  if (!sec || !box) return;
  const list = (items || []).filter(it => it && it.favicon).slice(0, UPCOMING_GRID_MAX);
  if (!list.length) { sec.hidden = true; box.innerHTML = ''; return; }
  box.innerHTML = list.map(it => {
    const name = String(it.name || '新作品');
    return `<span class="upcoming-cell" title="${escapeHtml(name)} 即将上架">` +
      `<img src="${escapeHtml(imgUrl(it.favicon, 400))}" alt="${escapeHtml(name)}" loading="lazy" decoding="async" onerror="this.parentNode.remove()" />` +
      `</span>`;
  }).join('');
  sec.hidden = false;
}

// 2026-12-11：图标只排在「数据条最后一行」的右侧空位里，绝不自己占一行。
// 做法不猜宽度：先量「整块图标退出布局」时数据条的高度当基准，再把图标露出来逐枚试，
// 只要高度超出基准（= 又换了一行）就砍掉尾部那枚，直到不换行为止。
// 这样不同视口、不同胶囊文案（35 件 / 3 件）都自适应，不用维护断点。
function fitQueueThumbs() {
  const bar = $('heroStats');
  const box = $('hsQueueThumbs');
  if (!bar || !box) return;
  const nodes = Array.from(box.children);
  if (!nodes.length) return;
  // 数据条自己（或所在视图）还没显示时量不出行高，隔一会儿再试几次就够（别无限重排）
  if (!bar.offsetWidth) {
    if (fitQueueRetry < 5) { fitQueueRetry += 1; setTimeout(fitQueueThumbs, 300); }
    return;
  }
  fitQueueRetry = 0;
  nodes.forEach(n => { n.style.display = ''; });
  box.hidden = false;
  box.style.display = 'none';   // display:none 才真正退出布局，visibility:hidden 仍占位
  const base = bar.offsetHeight;
  box.style.display = '';
  let keep = nodes.length;
  while (keep > 0 && bar.offsetHeight > base + 1) {
    keep -= 1;
    nodes[keep].style.display = 'none';
  }
  // 一枚都放不下就整块收起，别留一个空 box 白占那段 gap
  box.hidden = keep === 0;
}

// 视口一变（转屏 / 拉窗口 / 后台回来布局重排），空位也会变，重新裁一次
let queueFitTimer = 0;
function scheduleQueueFit() {
  clearTimeout(queueFitTimer);
  queueFitTimer = setTimeout(() => {
    if (queueThumbItems.length) fitQueueThumbs();
  }, 160);
}
window.addEventListener('resize', scheduleQueueFit);

// 相对时间：活动流里「3 分钟前」比绝对时间戳更有「此刻」的感觉
function liveAgo(at) {
  const s = Math.max(0, Math.round((Date.now() - Number(at || 0)) / 1000));
  if (s < 60) return '刚刚';
  if (s < 3600) return Math.floor(s / 60) + ' 分钟前';
  if (s < 86400) return Math.floor(s / 3600) + ' 小时前';
  return Math.floor(s / 86400) + ' 天前';
}

// guest-visit（2026-12-20）：未登录访客按作品聚合的浏览，用眼睛图标和「外跳访问」的地球区分
const LIVE_ICON = { like: 'heart', new: 'sparkle', fav: 'fav', comment: 'chat', visit: 'globe', 'guest-visit': 'eye', download: 'arrowout', collection: 'shelf', post: 'wish' };

// 一行放不下「谁做了什么 + 作品全名 + 时间」，所以拆两行：动作带时间在上，标题在下。
// 标题按类型包书名号，超长交给 CSS 省略，不再让书名号被截掉半截。
function homeLiveItemHtml(it) {
  const act = escapeHtml(it.act || '');
  const raw = String(it.title || '');
  const title = it.kind === 'post' ? raw : '《' + raw + '》';
  return `<a class="live-item" href="${escapeHtml(it.path || '/')}" data-nav title="${escapeHtml(act + (raw ? '：' + raw : ''))}">` +
    `<i class="live-ico" data-ico="${LIVE_ICON[it.kind] || 'sparkle'}" data-ico-size="14"></i>` +
    `<span class="live-body">` +
      `<span class="live-meta"><span class="live-act">${act}</span><span class="live-time">${escapeHtml(liveAgo(it.at))}</span></span>` +
      (title ? `<span class="live-title">${escapeHtml(title)}</span>` : '') +
    `</span>` +
  `</a>`;
}

let homeLiveTimer = 0;
async function loadHomeLive(silent) {
  const sec = $('homeLive'), list = $('homeLiveList');
  if (!sec || !list) return;
  // 手机端右栏整块被 CSS 隐藏（≤640），别白拉接口。
  // 这里不能用 getComputedStyle 判断：桌面首屏 sec 带 hidden 属性，取到的也是 display:none，
  // 那就永远不加载了（2026-12-08 记）。2026-12-24 站长把此刻站里挪回右栏，这条跳过同步恢复。
  if (window.matchMedia && window.matchMedia('(max-width: 640px)').matches) return;
  try {
    const d = await (await fetch('/api/activity', { cache: 'no-store' })).json();
    const items = (Array.isArray(d && d.items) ? d.items : []).slice(0, 7);
    if (!items.length) { sec.hidden = true; list.innerHTML = ''; return; }
    sec.hidden = false;
    list.innerHTML = items.map(homeLiveItemHtml).join('');
    try { if (window.Icons && Icons.hydrate) Icons.hydrate(list); } catch { /* 图标没加载就裸文字 */ }
  } catch { if (!silent) sec.hidden = true; }
  // 只在首页停留时每 60 秒刷一次；切走 / 后台标签页不请求，定时器别的页面不空转
  if (!silent && !homeLiveTimer) {
    homeLiveTimer = setInterval(() => {
      if (zmPath() !== '/' || document.hidden) return;
      loadHomeLive(true);
    }, 60000);
  }
}

// 2026-12-29 站长：右栏「近 7 日热门需求」——后端按近 7 天需求页进入 + 归属作品访问热度排前 25 类，
// 前端每页 5 个、最多翻 5 页（只翻本地数组，切页不重复拉接口）；接口挂了或空榜整块收起不占位。
const HOT_USE_PAGE_SIZE = 5, HOT_USE_MAX_PAGES = 5;
let hotUseItems = [], hotUsePage = 1;
function hotUseRowHtml(u, idx) {
  const name = String(u.name || '未命名需求');
  const heat = Number(u.heat) || 0, count = Number(u.count) || 0;
  const meta = heat > 0 ? '热度 ' + heat.toFixed(1) : (count + ' 件');
  return `<a class="hot-use-item" href="/use/${encodeURIComponent(u.slug)}"` +
    ` title="${escapeHtml(name + ' · ' + meta)}">` +
    `<span class="hu-rank">${idx + 1}</span>` +
    `<span class="hu-name">${escapeHtml(name)}</span>` +
    `<span class="hu-meta">${escapeHtml(meta)}</span>` +
    `<span class="hu-go" aria-hidden="true">›</span>` +
  `</a>`;
}
function renderHotUsesPage() {
  const list = $('homeHotUsesList'), label = $('hotUsePageLabel');
  const sec = $('homeHotUses');
  if (!list || !sec) return;
  const pages = Math.min(HOT_USE_MAX_PAGES, Math.max(1, Math.ceil(hotUseItems.length / HOT_USE_PAGE_SIZE)));
  if (hotUsePage > pages) hotUsePage = pages;
  const start = (hotUsePage - 1) * HOT_USE_PAGE_SIZE;
  list.innerHTML = hotUseItems.slice(start, start + HOT_USE_PAGE_SIZE)
    .map((u, i) => hotUseRowHtml(u, start + i)).join('');
  sec.querySelectorAll('[data-hot-use-page]').forEach(b => {
    b.disabled = b.dataset.hotUsePage === 'prev' ? hotUsePage <= 1 : hotUsePage >= pages;
  });
  if (label) label.textContent = hotUsePage + ' / ' + pages;
}
async function loadHomeHotUses() {
  const sec = $('homeHotUses');
  if (!sec) return;
  // 手机端右栏整块隐藏，别白拉接口（同 loadHomeLive）
  if (window.matchMedia && window.matchMedia('(max-width: 640px)').matches) return;
  try {
    const d = await (await fetch('/api/use/hot', { cache: 'no-store' })).json();
    hotUseItems = Array.isArray(d && d.items) ? d.items.filter(u => u && u.slug && u.name) : [];
    if (!hotUseItems.length) { sec.hidden = true; return; }
    const pages = Math.min(HOT_USE_MAX_PAGES, Math.ceil(hotUseItems.length / HOT_USE_PAGE_SIZE));
    if (hotUsePage > pages) hotUsePage = 1;
    sec.hidden = false;
    renderHotUsesPage();
  } catch { sec.hidden = true; }
}
document.addEventListener('click', e => {
  const btn = e.target.closest('[data-hot-use-page]');
  if (!btn || btn.disabled) return;
  const pages = Math.min(HOT_USE_MAX_PAGES, Math.max(1, Math.ceil(hotUseItems.length / HOT_USE_PAGE_SIZE)));
  const next = hotUsePage + (btn.dataset.hotUsePage === 'prev' ? -1 : 1);
  if (next < 1 || next > pages) return;
  hotUsePage = next;
  renderHotUsesPage();
});

function homeCollCardHtml(c) {
  // 档位只能取 400/800/1200/1600（server.js THUMB_SIZES）；这里只显示 30px 也走 400，
  // 传 200 会让 /t/ 直接 404，图片被 onerror 摘掉、封面位就空了（2026-12-08 实测踩过）。
  const covers = (Array.isArray(c.covers) ? c.covers : []).filter(Boolean).slice(0, 3);
  const stack = covers.length
    ? `<span class="coll-covers">${covers.map(u => `<img src="${escapeHtml(imgUrl(u, 400))}" alt="" loading="lazy" onerror="this.remove()" />`).join('')}</span>`
    : '<span class="coll-covers"><i class="coll-blank"></i></span>';
  return `<a class="coll-card" href="/list/${encodeURIComponent(c.id)}" data-nav title="打开合集《${escapeHtml(c.title || '')}》">` +
    stack +
    `<span class="coll-body">` +
      `<b class="coll-title">${escapeHtml(c.title || '未命名合集')}</b>` +
      `<small class="coll-meta">${escapeHtml(c.author || '')} · ${Number(c.count) || 0} 件</small>` +
    `</span>` +
  `</a>`;
}

async function loadHomeCollections() {
  const sec = $('homeColl'), list = $('homeCollList');
  if (!sec || !list) return;
  try {
    const d = await (await fetch('/api/collections/popular', { cache: 'no-store' })).json();
    const items = Array.isArray(d && d.items) ? d.items.slice(0, 4) : [];
    if (!items.length) { sec.hidden = true; list.innerHTML = ''; return; }
    sec.hidden = false;
    list.innerHTML = items.map(homeCollCardHtml).join('');
  } catch { sec.hidden = true; }
}

// 后台改了精选/置顶/审核/删除 → 前台静默同步（不整页重载、不打断浏览）
// 同浏览器多标签：BroadcastChannel + localStorage 双通道即时通知；其他设备：切回标签页/聚焦时拉一次
(function setupSilentSync() {
  let firstPageshow = true;
  const refresh = () => {
    // 只刷新精选区（数据没变连 DOM 都不动）＋详情弹窗里的精选标签，
    // 不重载页面、不打断浏览，滚动位置和轮播位置都保留。
    // 榜单/酒馆/作者页上没有精选区，别白拉接口（pageshow 在首次加载时也会触发一次）
    // 2026-12-17：详情页 /w/ 也排除——详情正文自带 featured 标记、画廊是藏着的；
    // 以前 pageshow/聚焦会白拉 /api/featured，还连带 loadWanderIntoGallery 拉一整屏逛逛列表。
    if (zmPath() === '/bar') { loadUpcoming(); return; }   // 酒馆右栏「即将上线」跟着后台静默同步
    if (zmPath() !== '/') return;
    loadFeatured();
    // 2026-12-10：数据条一并补拉——它只在 init 拉过一次，切回标签页/聚焦时若首屏那次失败就永远空着
    loadHomeStar(); loadSiteStats(); loadHomeLive(); loadHomeHotUses(); loadHomeCollections();   // 首页右栏跟着后台静默同步
    if (state.sort === 'wander') loadWanderIntoGallery(true, false);   // 节流版：聚焦时不会反复取卡推进队列
  };
  if ('BroadcastChannel' in window) {
    try {
      const bc = new BroadcastChannel('dm-sync');
      bc.onmessage = e => { if (e.data === 'works-changed') refresh(); };
    } catch { /* ignore */ }
  }
  window.addEventListener('storage', e => { if (e.key === 'dm_works_changed') refresh(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  window.addEventListener('focus', refresh);
  window.addEventListener('pageshow', e => {
    // 首次 pageshow 紧跟 init，init 已拉过同一批首页数据；旧逻辑又重拉精选/活动/合集，
    // 既多花 50KB，也在首屏列表渲染时抢连接与主线程。bfcache 恢复仍必须刷新。
    if (firstPageshow && !e.persisted) { firstPageshow = false; return; }
    firstPageshow = false;
    refresh();
  });
})();

// ---------- 列表刷新中的加载态（2026-11-10）----------
// 点「随便逛逛 / 最新 / 最热」、切筛选、换视图都会走到这里，做两件事：
//   ① 计数位立刻转小圈 + 「加载中…」：点了就有反馈，不再干等；
//   ② 旧卡片原地留着、整块压暗（.is-loading）：不清空容器＝高度一点不变，
//      数据到了再整体替换，页面不会先塌一下再长回来（那就是「抖动」的来源）。
// 首屏容器本来就空，压暗没意义，交给 renderListLoader 放「点灯」动画（不再铺骨架卡）。
// seq 是防串台令牌：慢的旧请求回来时，不许把后发起那次加载的加载态收掉。
let listLoadSeq = 0;
const LIST_DIM_DELAY = 140;   // 本地/缓存秒回的那几次别压暗闪一下，只有真等网络才压
function listLoadingStart() {
  const seq = ++listLoadSeq;
  const g = $('gallery');
  if (g) g.setAttribute('aria-busy', 'true');   // 无障碍：读屏器知道列表正在更新
  const em = $('empty');
  // 有真卡片才压暗；空容器（只有「点灯」动画）压暗没意义，反而把动画也一起压灰了。
  // 空状态还挂着的（池空出口 / 无结果）也原地压暗：点了按钮画面不动，数据到了再换——
  // 2026-11-10 修：原来空状态被瞬间藏掉、loading 插到视线外，看起来像「从下面冒出来」
  const gDim = !!(g && galleryCells(g).length && !g.querySelector('.dm-load'));
  const emDim = !!(g && em && em.style.display !== 'none');
  if (gDim || emDim) {
    clearTimeout(g._dimTimer);
    g._dimTimer = setTimeout(() => {
      if (seq !== listLoadSeq) return;   // 期间又有新加载接手就别压了
      if (gDim) g.classList.add('is-loading');
      if (emDim) em.classList.add('is-loading');
    }, LIST_DIM_DELAY);   // 本地/缓存秒回的那几次别压暗闪一下，只有真等网络才压
  }
  const wc = $('workCount');
  if (wc) wc.innerHTML = '<i class="list-spin" aria-hidden="true"></i>加载中…';
  return seq;
}
function listLoadingEnd(seq) {
  if (seq != null && seq !== listLoadSeq) return;   // 已被更新的那次加载接手，别抢着收
  const g = $('gallery');
  if (g) { clearTimeout(g._dimTimer); g.classList.remove('is-loading'); g.removeAttribute('aria-busy'); }
  const em = $('empty');
  if (em) em.classList.remove('is-loading');
}

// 高度缓动（FLIP 思路）：整批替换列表时，新内容比旧内容矮的话页面会「啪」一下缩上来，
// 底部内容瞬间跳一截——这就是「点随便逛逛页面抖动一下」的另一半来源（空池/短列表最明显）。
// 做法：换完内容量一下新旧高度，把 min-height 从旧高度缓动到新高度再撤掉，
// 页面下方的内容就是滑上去的，不是跳上去的。变高不用动（往下长不挡视线，也不抖）。
function easeGalleryShrink(before) {
  const g = $('gallery');
  if (!g || !g.animate) return;
  g._shrinkAnim?.cancel();   // 上一次缓动还没放完又换内容：先撤，别拿旧高度压新列表
  const after = Math.round(g.getBoundingClientRect().height);
  if (after >= before - 4) return;
  const anim = g.animate(
    [{ minHeight: before + 'px' }, { minHeight: after + 'px' }],
    { duration: 260, easing: 'ease', fill: 'both' }
  );
  anim.onfinish = () => anim.cancel();   // 撤掉后自然高度就是 after，不会回跳
  g._shrinkAnim = anim;
}

// 「点灯」占位块（文案可定制）：首页列表和作者主页共用同一枚动画，别各画一套 loading。
// 容器里独占一整行（.dm-load 有 grid-column:1/-1），内容回来往下长，页面不会先塌再撑开。
function dmLoadHtml(text, sub) {
  return `<div class="dm-load" role="status" aria-live="polite">
    <div class="dm-load-lantern" aria-hidden="true"></div>
    <p class="dm-load-txt">${text}</p>
    ${sub ? `<p class="dm-load-sub">${sub}</p>` : ''}
  </div>`;
}

// 容器还是空的（首屏、或清空后的重载）时，放一枚「点灯」小动画占位。
// 不再铺一屏假骨架卡：假卡尺寸是猜的，数据回来还得整块换掉，短列表时反而更容易跳；
// 点灯只占一小块高度，内容回来是往下长，页面不会先塌一下再撑开。
// 已经有真卡片时不动——那种情况交给 .is-loading 压暗，旧内容原地留着，高度一点不变。
function renderListLoader() {
  const g = $('gallery');
  if (!g || galleryCells(g).length) return;   // 有内容（含 index.html 里预置的那枚动画）就不动；广告格不算内容
  const em = $('empty');
  if (em && em.style.display !== 'none') return;   // 空状态挂着就让它原地压暗等结果，别再往别处插一枚点灯
  em.style.display = 'none';
  g.insertAdjacentHTML('beforeend', dmLoadHtml('正在点亮橱窗…'));
}

// 2026-12-08 搜「Snipaste」这类具体软件名时，列表头下方插一块社区自制工具对照。
// 服务端只在命中映射表时下发 data.alt；普通搜索这块始终隐藏，不动原列表排序与分类/形态筛选。
function renderAltCompare(alt) {
  let box = $('altCompare');
  if (!alt || !Array.isArray(alt.works) || !alt.works.length) {
    if (box) box.hidden = true;
    return;
  }
  if (!box) {
    box = document.createElement('div');
    box.id = 'altCompare';
    box.className = 'alt-compare';
    const gallery = $('gallery');
    if (gallery && gallery.parentNode) gallery.parentNode.insertBefore(box, gallery);
  }
  const note = '这些是社区自制工具，不是官方替代品；产品名只用来说明用途，与商标方无关。';
  box.innerHTML = `
    <div class="alt-head">
      <div>
        <h2>搜「${escapeHtml(alt.name)}」：社区自制的同类工具</h2>
        <p>${escapeHtml(alt.desc || '')} · ${escapeHtml(note)}</p>
      </div>
      ${alt.hasPage ? `<a class="btn-ghost" href="${escapeHtml(alt.url)}">查看完整对照 →</a>` : ''}
    </div>
    <div class="alt-list">${alt.works.map(w => `
      <a class="alt-item" href="/w/${encodeURIComponent(w.id)}" data-id="${escapeHtml(w.id)}">
        <img class="alt-thumb" src="${escapeHtml(w.thumb || '')}" alt="" loading="lazy" decoding="async" />
        <span class="alt-body">
          <b class="alt-title">${escapeHtml(w.title)}</b>
          <span class="alt-why">${escapeHtml(w.why || w.positioning || w.titleTag)}</span>
          <span class="alt-tags">${escapeHtml((w.types || []).join(' · '))}${w.openSource ? ' · 开源' : ''}${w.paid ? ' · 含付费' : ''}</span>
        </span>
      </a>`).join('')}</div>`;
  box.hidden = false;
  // 跟普通卡片同款：点开走详情弹窗，Ctrl/⌘ 点击仍由浏览器开完整页
  box.querySelectorAll('.alt-item').forEach(el => { if (typeof bindCardNode === 'function') bindCardNode(el); });
}

// ---------- 作品列表内存缓存 + 空闲预热（2026-12-15）----------
// 起因：站长反馈切「最热」等 5 秒以上。实测 /api/works?sort=hot 本身 P50 仅 0.34s、服务端排序 4ms，
// 慢在首屏 25+ 并发请求拥塞时切换请求被排队。这里做两层：① 列表结果按查询参数内存缓存（短 TTL）；
// ② 首屏稳定后在浏览器空闲时预热「最新/最热」第 1 页。点排序命中缓存＝零网络等待、直接渲染。
// 只缓存/预热「全量 + 第 1 页」这类读多写少的组合；带筛选、搜索、翻页也能缓存，靠 TTL 兜新鲜度。
const WORKS_CACHE_TTL = 60 * 1000;          // 60 秒：兼顾「切来切去秒开」与「新作品/点赞数别太旧」
const worksCache = new Map();               // key -> { at, data }
let worksWarmDone = false;                  // 首屏只预热一次，避免每次 loadWorks 都排队预热

// 仅取影响「列表内容」的参数做 key。vid 只用于服务端记行为流水，不改列表，故意排除——
// 否则同一筛选换设备/重开都算新 key，缓存永远命中不了。
function worksCacheKey(params) {
  return ['sort', 'type', 'category', 'page', 'pageSize', 'q', 'scene', 'os', 'range', 'payment']
    .map(k => k + '=' + (params.get(k) || '')).join('&');
}
function worksCacheGet(key) {
  const hit = worksCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > WORKS_CACHE_TTL) { worksCache.delete(key); return null; }
  return hit.data;
}
function worksCacheSet(key, data) {
  // 只留最近 24 组，防长期浏览把内存撑大（首页来回切根本用不到更多）
  if (worksCache.size >= 24) worksCache.delete(worksCache.keys().next().value);
  worksCache.set(key, { at: Date.now(), data });
}

// 空闲预热：首屏列表稳定后，把「最新 / 最热」当前筛选下的第 1 页悄悄取回来缓存。
// 用 requestIdleCallback（无则退 setTimeout），绝不阻塞首屏；命中已有缓存就跳过。
// 注意：预热请求照常带 vid（服务端行为流水口径不变），只是不进缓存 key。
function warmWorksSorts() {
  if (worksWarmDone || typeof fetch !== 'function') return;
  worksWarmDone = true;
  let warmStarted = false;
  const run = () => {
    if (warmStarted) return;
    warmStarted = true;
    const base = new URLSearchParams({
      sort: 'hot', type: state.type, category: state.category,
      page: '1', pageSize: String(Math.min(72, pageSizeOf() + adTailExtra())), brief: '1'
    });
    if (state.q) base.set('q', state.q);
    if (state.scene !== '全部') base.set('scene', state.scene);
    if (state.openSource === '开源') base.set('os', 'open');
    else if (state.openSource === '闭源') base.set('os', 'closed');
    const rangeParam = RANGE_PARAM[state.range];
    if (rangeParam) base.set('range', rangeParam);
    const paymentParam = PAYMENT_PARAM[state.payment];
    if (paymentParam) base.set('payment', paymentParam);
    base.set('vid', visitorId());
    for (const sort of ['hot', 'latest']) {
      const p = new URLSearchParams(base);
      p.set('sort', sort);
      const key = worksCacheKey(p);
      if (worksCacheGet(key)) continue;         // 已经缓存过（比如用户已经点过）就不重复取
      fetch('/api/works?' + p).then(r => r.json()).then(d => {
        if (d && Array.isArray(d.items)) worksCacheSet(key, d);
      }).catch(() => { /* 预热失败无感，用户点开时走正常请求 */ });
    }
  };
  // 2026-12-23：首屏刚渲染完立刻空闲预热，仍会与图片解码/布局争主线程和连接。
  // 至少等 1.5s 让首屏稳定；用户提前点排序时照常走实时请求，不依赖预热。
  setTimeout(() => {
    if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 1200 });
    else run();
  }, 1500);
}

async function loadWorks(reset = true) {
  applyGalleryCols();   // 先套上列数选择，下面量栅格列数才准（首屏在样式生效前也会走这里）
  // 2026-12-09：随便逛逛上方标签条的显隐跟着列表一起同步（搜索/筛选/换排序都会走这里，
  // wander 走 loadWander、其余走 /api/works；标签条只在 wander+纯列表露出，见 syncHomeWtagStrip）
  try { if (typeof syncHomeWtagStrip === 'function') syncHomeWtagStrip(); } catch { /* 忽略 */ }
  // 换排序/搜索的瞬间先撤掉上一批卡的曝光观测：请求回来前旧卡还在屏上，
  // 不撤的话旧卡会被按新 tab 的名字记一次（2026-12-10）
  wsStopObserve('gallery');
  // 随便逛逛：主列表直连取卡（筛选/搜索的入口都会先 wanderBreakoutLatest 切回最新，这里兜一层底）
  if (state.sort === 'wander' && isPlainListView() && !state.q) {
    return loadWanderIntoGallery(reset);
  }
  wanderStopObserve();   // 切回最新/最热就别再观测曝光了（连计时器一起清）
  wanderFoldGate = null;
  // 2026-12-28 站长：最新/最热也显示「打开过」。名单请求与作品列表并行，命中缓存后零等待。
  const showOpened = state.sort === 'latest' || state.sort === 'hot';
  const openedReady = showOpened ? loadHomeRevisitIds() : Promise.resolve();
  // 第 1 页要给推荐卡留格：广告数据必须先到手，pageSize 才能算准。
  // 之前 route() 比 loadAds() 先跑，listPromoAd() 读到的是空 ADS，
  // 有推荐时第 1 页仍按满页拉，推荐卡插进来就多出一条尾巴（16+1=17）。
  let loadSeq = 0;
  // 加载态先行（点排序/筛选立刻有反馈）：压暗 + 计数位转圈 + 空容器放「点灯」/空状态原地压暗，
  // 然后才等广告数据——2026-11-10 修：原来顺序反着，点了按钮先没动静，loading 再从下面钻出来
  if (reset) { loadSeq = listLoadingStart(); state.page = 1; renderListLoader(); }
  // 第 1 页要给推荐卡留格：广告数据必须先到手，pageSize 才能算准。
  // 之前 route() 比 loadAds() 先跑，listPromoAd() 读到的是空 ADS，
  // 有推荐时第 1 页仍按满页拉，推荐卡插进来就多出一条尾巴（16+1=17）。
  if (reset && isPlainListView() && !adsReady) await ensureAds();
  const params = new URLSearchParams({
    sort: state.sort, type: state.type, category: state.category,
    page: state.page, pageSize: Math.min(72, pageSizeOf() + adTailExtra())
  });
  if (state.q) params.set('q', state.q);
  if (state.scene !== '全部') params.set('scene', state.scene);
  if (state.openSource === '开源') params.set('os', 'open');
  else if (state.openSource === '闭源') params.set('os', 'closed');
  const rangeParam = RANGE_PARAM[state.range];
  if (rangeParam) params.set('range', rangeParam);
  const paymentParam = PAYMENT_PARAM[state.payment];
  if (paymentParam) params.set('payment', paymentParam);
  // 带上本机标识：未登录时后端靠它把「这次搜索」记到具体一个人头上（行为流水），
  // 登录用户后端优先按账号认人，这个参数会被忽略。不影响列表内容，也不参与服务端缓存。
  params.set('vid', visitorId());

  try {
    // 收藏/点赞已收编成独立页面 /favs、/likes（2026-11-12），首页列表只管筛选与搜索
    // 内存缓存：重置加载（点排序/筛选/搜索）先查缓存，命中直接渲染、零网络等待；
    // 翻页（reset=false）不读缓存，保证「加载更多」拿到的永远是最新的下一页。
    const cKey = worksCacheKey(params);
    let data = reset ? worksCacheGet(cKey) : null;
    if (data) {
      // 缓存命中：这次加载态刚开就收，别让「加载中…」闪一下（数据本就在本地）
      if (reset) listLoadingEnd(loadSeq);
    } else {
      data = await (await fetch('/api/works?' + params)).json();
      if (reset) worksCacheSet(cKey, data);   // 回填，下次切回来命中
    }
    if (reset) renderAltCompare(state.q ? data.alt : null);
    await openedReady;   // 只等按人回访名单，不影响 /api/works 的缓存与排序
    // 英文模式海外优先（2026-12-03）：同一屏内把海外作品提到前面，其余相对顺序不动。
    // 用户明确搜了关键词时不动——那是「找某个具体东西」，不是「逛」，顶序会答非所问。
    // 最新/最热仍生效：那是屏内排序口径，海外优先只是同一口径下的二次分组。
    const items = state.q ? data.items : preferOverseas(data.items);

    // 首屏前 8 张卡片是 LCP 主要候选：给 fetchpriority=high 且不 lazy，其余卡片继续懒加载
    // （2026-12-23：原来只给第 1 张，实测 LCP 常落到第二/三行的卡图上；首屏可见 3 行=9~12 张）
    const html = items.map((w, i) => isRowView()
      ? listHtml(w)
      : cardHtml(w, { eager: reset && i < 8 })).join('');
    syncViewClass(gallery);
    const ghBefore = Math.round(gallery.getBoundingClientRect().height);
    if (reset) { clearGalleryForRender(gallery); stagedReveal = null; gallery.style.minHeight = ''; gallery.style.alignContent = ''; } // 数据到手再替换，旧内容保留期间页面高度稳定（广告格留住）
    // 2026-12-10：reset 后广告格 .ad-cell 仍在，children.length>=1；照旧当 startIndex 会让
    // stageReveal 误判成「加载更多」并滚到列表第一排（刷新/切回首页/直接输域名都会跳）。
    // reset 传 0，广告格由 stageReveal 里的 filter 排除；加载更多仍按已有的格数切片。
    const stageFrom = reset ? 0 : gallery.children.length;   // 加载更多时前面几批不动，只藏这一批
    gallery.insertAdjacentHTML('beforeend', html);
    if (showOpened) paintOpenedBadges(gallery);
    bindCards(gallery);
    wsObserveGallery();        // 最新/最热：露出过半 + 停留 1.5s 记一次曝光
    bindWorkSurfaceClicks();   // 最新/最热：点进详情记一次点击

    const emptyBox = $('empty');
    emptyBox.classList.remove('wander-empty');
    emptyBox.querySelectorAll('.wander-empty-btns, .wander-empty-sub, .wander-empty-reset, .findbot-inline-btn, .search-fb-inline').forEach(n => n.remove());
    const emptyP = emptyBox.querySelector('p');
    // 搜索 0 结果：字面命中的死胡同，这里接一句「让找找用一句话找」——
    // 用户往往只是说法和作者的用词不一样（搜「录音」而作品写的是「语音转文字」）
    const noHitSearch = !!state.q && !galleryCells(gallery).length;
    // Umami 搜索事件（2026-12-18）：自有账本不记搜索词，关键词/结果数/零结果/近似命中/纠错提示
    // 一次带全，才能看出大家想找什么、哪些词搜不到；只在搜索态首屏加载(reset)上报，翻页不重复记。
    if (reset && state.q) trackUmami('search_submit', {
      keyword: String(state.q).slice(0, 60),
      total: Number(data.total) || 0,
      zero: noHitSearch ? 1 : 0,
      expanded: data.expanded ? 1 : 0,
      suggest: data.suggest && data.suggest.text ? 1 : 0
    });
    if (emptyP) {
      emptyP.className = '';
      emptyP.textContent = noHitSearch ? '字面对不上，可能只是说法不一样' : '没有找到作品，换个关键词或分类试试？';
    }
    if (noHitSearch) {
      const askBtn = document.createElement('button');
      askBtn.type = 'button';
      askBtn.className = 'findbot-inline-btn';
      askBtn.textContent = '让「找找」用一句话帮我找';
      askBtn.onclick = () => { openFindBot(state.q); fbAsk(state.q); };
      emptyBox.appendChild(askBtn);
      // 2026-12-12 站长：搜零结果时除了「换句话找找」，还得有地方直接说「我要的东西网站没有/搜不准」，
      // 否则用户只能关页走人，站长也收不到缺内容的信号（跟列表头、下拉里的入口同一个工厂）。
      emptyBox.appendChild(searchFbBtn(state.q, 'search-fb-inline', '搜不到？告诉站长'));
    }
    emptyBox.style.display = galleryCells(gallery).length ? 'none' : 'block';
    $('workCount').textContent = `共 ${data.total} 件`;
    // 场景和分类会叠加（场景=求职应聘 + 分类=求职应聘），标题把两层都说清楚，别让人以为筛选没生效
    const catLabel = state.category === '全部' ? '全部作品' : state.category;
    $('listTitle').textContent = state.q
      ? `搜索「${state.q}」${data.expanded ? ' · 按同类词为你找到' : ''}`
      : (state.scene === '全部' ? catLabel : `${sceneNameOf(state.scene)} · ${catLabel}`);
    // expanded：原文零命中、是概念词近似找到的（2026-12-07 轻量语义搜索），标题直说，别让人以为搜错了。
    syncSearchClearBtn();   // 清空搜索按钮跟着标题走：只有搜索结果态才露出
    // 2026-12-15 站长：搜索结果列表末尾收一行醒目的「搜不准？反馈」（有结果也在）。
    // 翻页(reset=false)时这里也走，靠 syncGalleryTailFb 幂等 + 预填词刷新，按钮始终在列表末尾。
    syncGalleryTailFb();
    // 「你是不是想搜」的落点：搜 jz 也能出结果，但用户心里想的是「记账」；打错字（记帐）同理。
    // 服务端只在「全靠拼音/同音白字才命中」时给 suggest（搜 ai 命中 AI 写作助手不会提示），
    // 点一下就是换成那个词重搜 —— 比让人从一堆结果里猜哪个是想要的省事。
    renderSearchDidYouMean(data.suggest);
    state.hasMore = !!data.hasMore;
    if (reset) mountListPromo();   // 只在第一页插第一格宣传，加载更多不重复插
    if (reset) mountToolCards();   // 未认证的工具推广卡（认证产品已按普通作品入池）
    // 广告格落在「自荐 + 第一排作品」之后（2026-12-13 晚站长：别第一眼就是广告）。必须排在
    // mountListPromo/mountToolCards 之后、stageReveal 之前：这样前移的才是最终这一排的卡，
    // 分批露出也按移动后的顺序算「前 3 行」。
    if (reset) placeAdCellAfter(gallery, galleryCols());
    // 2026-12-30 尾行统一收尾：有广告时把尾行缺的用余量作品补全，没广告时把尾行多的先收着下批放出
    syncGridAdTail(gallery);
    watchAdCellFill(gallery);   // 广告格异步拿到/失去创意后再算一次
    // 一批 10 行先露 3 行，滚到 10 行齐了才亮「加载更多」
    stageReveal(gallery, stageFrom, galleryCols(), () => {
      $('loadMore').style.display = state.hasMore ? 'inline-block' : 'none';
      if (!state.hasMore) mountListEndFoot();
    });
    if (reset) easeGalleryShrink(ghBefore);   // 只露 3 行后列表矮了一截：缩上来变成缓动（与随便逛逛同口径）
  } catch {
    // 只剩「点灯」动画说明是首次加载就失败：清掉占位、给出空态，别让灯一直亮着转
    // （广告格不算内容，否则这里会以为「有东西」而不清占位）
    if (!galleryCells(gallery).some(el => !el.classList.contains('dm-load'))) clearGalleryForRender(gallery);
    $('empty').style.display = galleryCells(gallery).length ? 'none' : 'block';
    if (!$('workCount').textContent.trim() || $('workCount').textContent === '加载中…') $('workCount').textContent = '';
    showToast('加载失败，请检查网络或服务状态', undefined, 'err', { label: '重试', onClick: () => loadWorks(reset) });
  } finally {
    if (reset) listLoadingEnd(loadSeq);   // 成功失败都收工，别让列表一直压着暗
    // 首屏这页已经落定，空闲时预热「最新/最热」——用户下一步最可能点这两个排序。
    // 内部有 worksWarmDone 幂等闸，多路径调用只会真正预热一次。
    if (reset) warmWorksSorts();
  }
}

// ---------- 筛选栏（与微信小程序橱窗同款） ----------
// 一行文字 tab，点哪个就在栏下方展开共享的胶囊面板：点选项即生效并收起、再点同一个 tab 收起、
// 点面板外任意位置收起（照搬小程序 pages/index 的交互，桌面/手机同一套）。
// 发布时间筛选：中文标签 ↔ 接口参数（服务端按 createdAt 卡时间）
const RANGE_OPTS = ['全部', '近3天', '近7天', '近30天'];
const RANGE_PARAM = { '近3天': '3d', '近7天': '7d', '近30天': '30d' };
// 面板/按钮上的文案跟小程序一致：「全部」在时间维度读作「全部时间」
const RANGE_LABEL = { '全部': '全部时间', '近3天': '近 3 天', '近7天': '近 7 天', '近30天': '近 30 天' };
// 付费情况筛选：中文档位 ↔ 接口参数（口径与服务端 /api/works 一致，三档互斥）
// 免费 = 未标付费（灯火解锁也算，作品本身不标价）；部分免费 = 免费能用但有付费功能（freemium/freeuse）；付费 = 真要付钱（排除前两类）
const PAYMENT_OPTS = ['全部', '免费', '部分免费', '付费'];
const PAYMENT_PARAM = { '免费': 'free', '部分免费': 'freemium', '付费': 'paid' };
// 排序文案：tab 上短（随便逛逛/最新/最热），面板里跟小程序一致（随便逛逛/最新发布/最多点赞）
const SORT_OPTS = [
  { value: 'wander', label: '随便逛逛' },
  { value: 'latest', label: '最新发布' },
  { value: 'hot', label: '最多点赞' }
];

function closeFilterBars() {
  document.querySelectorAll('.fbar-wrap.open').forEach(w => {
    w.classList.remove('open');
    const p = w.querySelector('.fbar-panel');
    if (p) p.hidden = true;
  });
}

// 通用筛选栏（首页和榜单共用）：
//   wrap   —— .fbar-wrap 容器（.fbar 与 .fbar-panel 由这里整块重绘）
//   conf   —— [{ kind, text(), active(), current(), options(), apply(v) }]
//   onPick —— 任一选项变更后回调（首页重载作品列表 / 榜单重载榜单列表）
// 每次调用都换新 DOM，事件不会重复绑定。
function mountFilterBar(wrap, conf, onPick) {
  if (!wrap) return;
  let openKind = null;
  // 复用 index.html 里已有的 .fbar / .fbar-panel 节点（不要整块重绘容器，否则节点 id 会被冲掉）
  let bar = wrap.querySelector('.fbar');
  let panel = wrap.querySelector('.fbar-panel');
  if (!bar) { bar = document.createElement('div'); bar.className = 'fbar'; wrap.appendChild(bar); }
  if (!panel) {
    panel = document.createElement('div');
    panel.className = 'fbar-panel';
    panel.hidden = true;
    panel.innerHTML = '<div class="fbar-chips"></div>';
    wrap.appendChild(panel);
  }
  let chips = panel.querySelector('.fbar-chips');
  if (!chips) { chips = document.createElement('div'); chips.className = 'fbar-chips'; panel.appendChild(chips); }
  // 2026-11-18 视觉降噪：手机端「记住筛选条件」不再在筛选栏下面单独占一行，
  // 收进面板底部（展开筛选才看到）。搬的是原节点而不是新建一个 checkbox——
  // setupHeader 的 onchange 绑定和 syncRememberToggle 都认这个节点，搬完照旧生效。
  let foot = panel.querySelector('.fbar-foot');
  if (!foot) { foot = document.createElement('div'); foot.className = 'fbar-foot'; panel.appendChild(foot); }
  const rmLabel = document.querySelector('.remember-filters-h5 .remember-filters-main');
  const rmHint = document.querySelector('.remember-filters-h5 .remember-hint');
  if (rmLabel && rmLabel.parentElement !== foot) foot.appendChild(rmLabel);
  if (rmHint && rmHint.parentElement !== foot) foot.appendChild(rmHint);
  // 重绘即收起：换筛选条件后列表已经变了，面板不该继续挂在那儿
  panel.hidden = true;
  wrap.classList.remove('open');
  const paintBar = () => {
    bar.innerHTML = conf.map(c => `
      <button type="button" class="fbar-item${c.active() ? ' is-on' : ''}${openKind === c.kind ? ' is-open' : ''}" data-kind="${c.kind}">
        <span class="fbar-text">${escapeHtml(c.text())}</span><span class="fbar-caret">▾</span>
      </button>`).join('');
  };
  const close = () => {
    openKind = null;
    wrap.classList.remove('open');
    panel.hidden = true;
    paintBar();
  };
  const open = kind => {
    const c = conf.find(x => x.kind === kind);
    if (!c) return;
    openKind = kind;
    const cur = String(c.current());
    chips.innerHTML = c.options().map(o => `
      <button type="button" class="fbar-chip${String(o.value) === cur ? ' is-on' : ''}" data-v="${escapeHtml(String(o.value))}">${escapeHtml(o.label)}</button>`).join('');
    panel.hidden = false;
    wrap.classList.add('open');
    paintBar();
  };
  // 用 onclick 赋值而不是 addEventListener：这个函数每次筛选都会重跑，
  // 节点是复用的，addEventListener 会越绑越多，点一下等于点好几下
  bar.onclick = e => {
    const item = e.target.closest('.fbar-item');
    if (!item) return;
    e.stopPropagation();
    const kind = item.dataset.kind;
    // 以面板的真实显隐为准（点外部收起走的是 DOM 层的 closeFilterBars，不会重置 openKind）：
    // 面板没开 → 直接开；开着且点的是同一个 tab → 收起；开着但点的是别的 tab → 直接切换
    if (!panel.hidden && openKind === kind) close();
    else { openKind = null; open(kind); }
  };
  chips.onclick = e => {
    const chip = e.target.closest('.fbar-chip');
    if (!chip) return;
    e.stopPropagation();
    const c = conf.find(x => x.kind === openKind);
    const v = chip.dataset.v;
    close();
    if (!c || String(c.current()) === v) return;   // 点已选项＝没变化，不重载列表
    // Umami 筛选偏好（2026-12-18）：排序另走 home_sort_click，避免同一动作双记
    if (c.kind !== 'sort') trackUmami('filter_change', { kind: c.kind, value: v, surface: 'h5' });
    c.apply(v);
    onPick();
  };
  // 面板内部点击不冒泡到 document，否则点一下面板就收起
  panel.onclick = e => e.stopPropagation();
  paintBar();
}

// 分端开关：≤640px 视为 H5 移动端（与 style.css 断点一致）。
// H5 用小程序橱窗同款 tab 栏，PC 保持原来的四个下拉胶囊，两边互不影响。
function isH5View() { return window.matchMedia('(max-width: 640px)').matches; }

// ---------- PC 端筛选：形态 / 分类 / 开源 / 时间 四个下拉胶囊（原有实现，PC 观感不变） ----------
// 筛选区：形态 / 分类 / 开源 / 时间 四个下拉胶囊（参考「分类 ▾」式紧凑布局）
function closeAllDD() {
  document.querySelectorAll('.dd-filter.open').forEach(x => x.classList.remove('open'));
}
function renderFiltersPC() {
  const row = $('filterRow');
  if (!row) return;
  // 形态下拉按大家习惯的顺序（后台配置顺序，与投稿表单勾选一致），不按数量排序
  // 只列出有作品的形态：0 件的形态点进去是空列表，纯属噪音；
  // 已选中的形态即使为 0 也保留，否则刷新后下拉里会「找不到自己选的那项」
  // 计数还没拉回来时（totalWorks=0）先全量展示，避免下拉闪成只剩「全部」
  const typeOpts = totalWorks > 0
    ? TYPES.filter(t => t === '全部' || (typeCounts[t] || 0) > 0 || t === state.type)
    : TYPES;
  // 分类下拉同样只列有作品的项：新建的分类在作品有作品上线前不进筛选条，避免一次性名字把下拉塞满
  const catOpts = totalWorks > 0
    ? CATEGORIES.filter(c => c === '全部' || (catCounts[c] || 0) > 0 || c === state.category)
    : CATEGORIES;
  // 筛选条顺序（2026-11-15 站长定）：排序 → 形态 → 场景 → 分类 → 开源 → 时间。
  // 场景原先排第一，站长认为场景归类不准（由分类/关键词自动命中，容易错），
  // 不适合占最显眼的第一位，挪到形态后面；形态是创作者自己填的，更可信。
  // 没有配置或一条作品都没归进场景时整项不渲染，不留一个只有「全部场景」的空下拉。
  const sceneOpts = ['全部'].concat(SCENES.map(s => s.name));
  const conf = [
    {
      kind: 'type', icon: 'layers', label: '形态',
      value: state.type === '全部' ? '全部形态' : `${TYPE_ICONS[state.type] || ''} ${state.type}`,
      active: state.type !== '全部',
      opts: typeOpts
    },
    ...(SCENES.length ? [{
      kind: 'scene', icon: 'sparkles', label: '场景',
      value: state.scene === '全部' ? '全部场景' : sceneNameOf(state.scene),
      active: state.scene !== '全部',
      opts: sceneOpts
    }] : []),
    {
      kind: 'category', icon: 'sliders', label: '分类',
      value: state.category, active: state.category !== '全部',
      opts: catOpts
    }
  ];
  // 2026-11-18 视觉降噪：开源 / 时间两项低频筛选收进「更多筛选」。
  // 一行从「3 个排序钮 + 5 个下拉 + 1 个记住框」降到「3 + 3 + 1」，扫一眼先看到常用的。
  // 面板里直接摊两组胶囊（不做二级下拉）：点一下就是一次筛选，跟原来一样即时生效；
  // 有生效项时按钮右侧显示「N 项」，不至于筛了却看不出来。
  const moreCount = (state.openSource !== '全部' ? 1 : 0) + (state.range !== '全部' ? 1 : 0) + (state.payment !== '全部' ? 1 : 0);
  const moreHtml = `
    <div class="dd-filter dd-more" data-kind="more">
      <button type="button" class="dd-btn${moreCount ? ' has-value' : ''}">
        <span class="dd-ico"><span class="ico">${ic('funnel')}</span></span><span class="dd-label">更多筛选</span><b class="dd-value">${moreCount ? moreCount + ' 项' : ''}</b><span class="dd-caret"><span class="ico">${ic('caret')}</span></span>
      </button>
      <div class="dd-panel dd-more-panel">
        <div class="dd-more-group">
          <span class="dd-more-title">开源</span>
          <div class="dd-more-chips">
            ${['全部', '开源', '闭源'].map(v => `<button type="button" class="dd-more-chip${state.openSource === v ? ' is-on' : ''}" data-more="os" data-v="${v}">${v}</button>`).join('')}
          </div>
        </div>
        <div class="dd-more-group">
          <span class="dd-more-title">时间</span>
          <div class="dd-more-chips">
            ${RANGE_OPTS.map(v => `<button type="button" class="dd-more-chip${state.range === v ? ' is-on' : ''}" data-more="range" data-v="${escapeHtml(v)}">${escapeHtml(RANGE_LABEL[v] || v)}</button>`).join('')}
          </div>
        </div>
        <div class="dd-more-group">
          <span class="dd-more-title">付费情况</span>
          <div class="dd-more-chips">
            ${PAYMENT_OPTS.map(v => `<button type="button" class="dd-more-chip${state.payment === v ? ' is-on' : ''}" data-more="payment" data-v="${escapeHtml(v)}">${escapeHtml(v)}</button>`).join('')}
          </div>
        </div>
      </div>
    </div>`;
  row.innerHTML = conf.map(c => {
    const cur = c.kind === 'type' ? state.type
      : c.kind === 'range' ? state.range
      : c.kind === 'os' ? state.openSource
      : c.kind === 'scene' ? (state.scene === '全部' ? '全部' : sceneNameOf(state.scene))
      : state.category;
    // 选中值带 SVG 图标时走 valueHtml（含 HTML），其余仍是纯文本 value
    const valHtml = c.kind === 'type' && state.type !== '全部' && TYPE_SVG[state.type]
      ? `${typeIcoHtml(state.type)} ${escapeHtml(state.type)}` : null;
    return `
    <div class="dd-filter" data-kind="${c.kind}">
      <button type="button" class="dd-btn${c.active ? ' has-value' : ''}">
        <span class="dd-ico"><span class="ico">${ic(c.icon)}</span></span><span class="dd-label">${c.label}</span>
        <b class="dd-value">${valHtml || escapeHtml(c.value)}</b><span class="dd-caret"><span class="ico">${ic('caret')}</span></span>
      </button>
      <div class="dd-panel">
        ${c.opts.map(o => {
          let n;
          if (c.kind === 'range') n = null;   // 时间档没有可用的现成计数，不显示数字
          // 计数还没回来时先不写 0：面板里一排「全部 0」像站点没作品，其实是接口没到。
          else if (o === '全部') n = totalWorks > 0 ? totalWorks : null;
          else if (c.kind === 'type') n = typeCounts[o] || 0;
          else if (c.kind === 'os') n = o === '开源' ? (osCounts.open || 0) : (osCounts.closed || 0);
          else if (c.kind === 'scene') n = (SCENES.find(s => s.name === o) || {}).count || 0;
          else n = catCounts[o] || 0;
          const icon = c.kind === 'type' && o !== '全部' ? typeIcoHtml(o) + ' ' : '';
          return `
          <button type="button" class="dd-opt${o === cur ? ' active' : ''}" data-v="${escapeHtml(o)}">
            <span class="dd-opt-label">${icon}${escapeHtml(o)}</span>
            ${n == null ? '' : `<span class="dd-count">${n}</span>`}
          </button>`;
        }).join('')}
      </div>
    </div>`;
  }).join('') + moreHtml;

  row.querySelectorAll('.dd-filter').forEach(dd => {
    const kind = dd.dataset.kind;
    dd.querySelector('.dd-btn').addEventListener('click', e => {
      e.stopPropagation();
      const wasOpen = dd.classList.contains('open');
      closeAllDD();
      if (!wasOpen) dd.classList.add('open');
    });
    dd.querySelectorAll('.dd-opt').forEach(opt => {
      opt.addEventListener('click', () => {
        if (kind === 'type') state.type = opt.dataset.v;
        else if (kind === 'range') state.range = opt.dataset.v;
        else if (kind === 'os') state.openSource = opt.dataset.v;
        else if (kind === 'scene') {
          // 下拉里显示的是场景名，传参要的是 key：按名字反查，查不到就回全部
          const hit = SCENES.find(s => s.name === opt.dataset.v);
          state.scene = hit ? hit.key : '全部';
        }
        else { state.category = opt.dataset.v; }
        // Umami 筛选偏好（2026-12-18）：PC 下拉的形态/场景/分类
        trackUmami('filter_change', { kind: kind, value: opt.dataset.v, surface: 'pc' });
        // 随便逛逛不认筛选：以前电脑上只有场景会切回最新，形态/分类/开源/时间点了像没生效。
        // 各项统一切回最新（与手机端一致），再落筛选记忆，刷新后筛选才真能按记忆生效。
        wanderBreakoutLatest();
        saveFilters();
        closeAllDD();
        renderFilters();
        loadWorks();
      });
    });
    // 「更多筛选」面板里的胶囊：开源 / 时间 / 付费情况三支笔，走同一套落库与重载流程
    dd.querySelectorAll('.dd-more-chip').forEach(chip => {
      chip.addEventListener('click', e => {
        e.stopPropagation();
        if (chip.dataset.more === 'os') state.openSource = chip.dataset.v;
        else if (chip.dataset.more === 'payment') state.payment = chip.dataset.v;
        else state.range = chip.dataset.v;
        // Umami 筛选偏好（2026-12-18）：更多筛选里的开源/时间/付费
        trackUmami('filter_change', { kind: chip.dataset.more, value: chip.dataset.v, surface: 'pc_more' });
        wanderBreakoutLatest();
        saveFilters();
        closeAllDD();
        renderFilters();
        loadWorks();
      });
    });
  });
}

// ---------- H5 移动端筛选：小程序橱窗同款 tab 栏 ----------
function renderFiltersH5() {
  const wrap = $('filterWrap');
  if (!wrap) return;
  // 形态按大家习惯的顺序（后台配置顺序，与投稿表单勾选一致），不按数量排序
  // 只列出有作品的形态：0 件的形态点进去是空列表，纯属噪音；
  // 已选中的形态即使为 0 也保留，否则刷新后下拉里会「找不到自己选的那项」
  // 计数还没拉回来时（totalWorks=0）先全量展示，避免下拉闪成只剩「全部」
  const typeOpts = totalWorks > 0
    ? TYPES.filter(t => t === '全部' || (typeCounts[t] || 0) > 0 || t === state.type)
    : TYPES;
  // 分类同样只列有作品的项：新建的分类在作品上线前不进筛选条，避免一次性名字把下拉塞满
  const catOpts = totalWorks > 0
    ? CATEGORIES.filter(c => c === '全部' || (catCounts[c] || 0) > 0 || c === state.category)
    : CATEGORIES;
  const asOpts = list => list.map(v => ({ value: v, label: v }));
  const conf = [
    // 手机 tab 顺序（2026-11-15 站长定）：形态 → 场景 → 分类 → 开源 → 时间 → 排序，
    // 与 PC 筛选条同一口径：场景是自动归类的、可能不准，排在形态之后。
    {
      kind: 'type', current: () => state.type, active: () => state.type !== '全部',
      text: () => state.type === '全部' ? '形态' : state.type,
      // 五个筛选 tab 的 apply 都落一次 dm_filters（只记亲手点的；搜索自动复位不写）
      options: () => asOpts(typeOpts), apply: v => { state.type = v; wanderBreakoutLatest(); saveFilters(); }
    },
    // （没有配置/没作品时整项不渲染，别留一个只有「全部场景」的空面板）
    ...(SCENES.length ? [{
      kind: 'scene', current: () => state.scene, active: () => state.scene !== '全部',
      // 手机上这一格只有 ~54px：选中后改成显示场景名（「求职应聘」四个字）必被截成「求职…」，
      // 所以这里固定写「场景」，靠紫色高亮表示已生效；当前是哪个场景看下面的列表标题（「求职应聘 · 全部作品」）。
      text: () => '场景',
      options: () => [{ value: '全部', label: '全部场景' }]
        .concat(SCENES.map(s => ({ value: s.key, label: s.name }))),
      apply: v => { state.scene = v; wanderBreakoutLatest(); saveFilters(); }
    }] : []),
    {
      kind: 'category', current: () => state.category, active: () => state.category !== '全部',
      text: () => state.category === '全部' ? '分类' : state.category,
      options: () => asOpts(catOpts),
      apply: v => { state.category = v; wanderBreakoutLatest(); saveFilters(); }
    },
    {
      kind: 'os', current: () => state.openSource, active: () => state.openSource !== '全部',
      text: () => state.openSource === '全部' ? '开源' : state.openSource,
      options: () => asOpts(['全部', '开源', '闭源']), apply: v => { state.openSource = v; wanderBreakoutLatest(); saveFilters(); }
    },
    {
      kind: 'range', current: () => state.range, active: () => state.range !== '全部',
      text: () => state.range === '全部' ? '时间' : RANGE_LABEL[state.range],
      options: () => RANGE_OPTS.map(v => ({ value: v, label: RANGE_LABEL[v] })),
      apply: v => { state.range = v; wanderBreakoutLatest(); saveFilters(); }
    },
    {
      kind: 'payment', current: () => state.payment, active: () => state.payment !== '全部',
      text: () => state.payment === '全部' ? '付费' : state.payment,
      options: () => asOpts(PAYMENT_OPTS),
      apply: v => { state.payment = v; wanderBreakoutLatest(); saveFilters(); }
    },
    {
      kind: 'sort', current: () => state.sort, active: () => false,
      text: () => state.sort === 'hot' ? '最热' : state.sort === 'wander' ? '随便逛逛' : '最新',
      options: () => SORT_OPTS,
      // H5 的排序 tab 也是「用户亲手点的」：同样记在本机，跟 PC 的按钮共用同一条记忆
      apply: v => {
        state.sort = v; saveSort(v);
        // Umami 排序偏好（2026-12-18）：H5 筛选栏里的排序 tab
        trackUmami('home_sort_click', { sort: v, source: 'h5_tab' });
      }
    }
  ];
  mountFilterBar(wrap, conf, () => { renderFilters(); loadWorks(); });
}
// 已选筛选标签（2026-11-26）：把六支筛选笔摊成浅紫胶囊，点 × 单删、末位一键清空。
// 只做展示与复位，真正请求仍走原来的 wanderBreakoutLatest + saveFilters + loadWorks。
function renderSelectedChips() {
  const box = $('selectedFilters');
  if (!box) return;
  const items = [];
  if (state.type !== '全部') items.push({ k: 'type', v: state.type, t: `形态：${state.type}` });
  if (state.scene !== '全部') {
    const n = sceneNameOf(state.scene);
    items.push({ k: 'scene', v: n, t: `场景：${n}` });
  }
  if (state.category !== '全部') items.push({ k: 'category', v: state.category, t: `分类：${state.category}` });
  if (state.openSource !== '全部') items.push({ k: 'openSource', v: state.openSource, t: `开源：${state.openSource}` });
  if (state.range !== '全部') {
    const n = RANGE_LABEL[state.range] || state.range;
    items.push({ k: 'range', v: n, t: `时间：${n}` });
  }
  if (state.payment !== '全部') items.push({ k: 'payment', v: state.payment, t: `付费：${state.payment}` });
  if (!items.length) { box.hidden = true; box.innerHTML = ''; return; }
  box.hidden = false;
  box.innerHTML = '<span class="sf-label">已选 ' + items.length + ' 项</span>'
    + items.map(i => `<button type="button" class="sf-chip" data-k="${i.k}" title="${escapeHtml(i.t)}，点击移除">${escapeHtml(i.v)}<span class="sf-x" aria-hidden="true">×</span></button>`).join('')
    + '<button type="button" class="sf-clear">清空全部筛选</button>';
  box.onclick = e => {
    const chip = e.target.closest('.sf-chip');
    const clear = e.target.closest('.sf-clear');
    if (chip) {
      if (!(chip.dataset.k in state)) return;
      state[chip.dataset.k] = '全部';
    } else if (clear) {
      ['type', 'scene', 'category', 'openSource', 'range', 'payment'].forEach(k => { state[k] = '全部'; });
    } else return;
    wanderBreakoutLatest();
    saveFilters();
    renderFilters();
    loadWorks();
  };
}

// 分端入口：H5 走 tab 栏，PC 走下拉胶囊（共用同一个 state，切屏宽后状态一致）
function renderFilters() {
  if (isH5View()) renderFiltersH5(); else renderFiltersPC();
  renderSelectedChips();
}
// 点面板外任意位置收起筛选面板
document.addEventListener('click', closeFilterBars);

function renderCategorySelect() {
  if (renderCatPickerFn) renderCatPickerFn(); // 分类已改为表单内胶囊多选，这里只负责同步刷新
}

// ---------- 路由 ----------