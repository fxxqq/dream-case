function osBadgeHtml(w, cls = '') {
  if (w.openSource === true) return `<span class="os-badge open ${cls}" title="开放源代码"><span class="ico">${ic('lock-open')}</span> 开源</span>`;
  return '';
}

// 付费徽章：默认免费不显示（打赏人人可送，不再有「可送灯火」徽章）；灯火解锁单独说
function paidBadgeHtml(w, cls = '') {
  if (w.paidModel === 'lamp' && w.lampPrice) {
    return `<span class="os-badge paid ${cls}" title="需要用 ${w.lampPrice} 盏灯火解锁，才能看到网页 / 下载 / 小程序入口"><span class="ico">${ic('lock')}</span> ${w.lampPrice} 盏解锁</span>`;
  }
  if (!w.paid) return '';
  const label = PAID_MODELS[w.paidModel] || '付费';
  const tip = PAID_MODELS[w.paidModel] ? `付费作品（${label}）` : '需要付费或含付费版本';
  return `<span class="os-badge paid ${cls}" title="${tip}"><span class="ico">${ic('coin')}</span> ${escapeHtml(label)}</span>`;
}

// 限时体验任务奖励角标（2026-11-24）：作品在当前任务名单里才下发 limitedReward（盏数）。
// 卡片/列表放左下角或标题前（付费价签也在这，但两者互斥），点角标跳任务页；
// 详情弹窗用 detail 版：角标行直接说清「注册账号 · 回传截图」，并带 ?lt=<作品id> 直达对应任务。
function limitedRewardHtml(w, cls = '', detail = false) {
  const pts = Number(w && w.limitedReward) || 0;
  if (!pts) return '';
  const tip = `限时体验任务：注册这个产品、回传注册截图，审核通过送 ${pts} 盏灯火，每人每任务一次`;
  const href = detail ? `/tasks?lt=${encodeURIComponent(w.id)}` : '/tasks';
  const label = detail ? `注册账号 · 回传截图 +${pts}盏` : `体验送 ${pts} 盏`;
  return `<a class="lt-reward ${cls}" href="${href}" data-nav title="${escapeHtml(tip)}"><span class="ico">${ic('lamp')}</span>${label}</a>`;
}

// 作品阶段：live 已上线 / reviewing 等平台上架审核 / wip 还在做（预告）
// 与服务端 stageOf 保持一致；老数据没有这个字段一律当 live
function stageOf(w) {
  return w && ['live', 'reviewing', 'wip'].includes(w.stage) ? w.stage : 'live';
}
function isComing(w) { return stageOf(w) !== 'live'; }
// 阶段徽标：预告是蓝色「开发中 · 65%」，平台上架审核是琥珀色「等上架审核」
function stageBadgeHtml(w, cls = '') {
  const st = stageOf(w);
  if (st === 'live') return '';
  if (st === 'wip') {
    const pct = typeof w.progress === 'number' ? ` · ${w.progress}%` : '';
    return `<span class="stage-badge is-wip ${cls}" title="作者还在做，点进去可以订阅上线提醒"><span class="ico">${ic('construction')}</span> 开发中${pct}</span>`;
  }
  return `<span class="stage-badge is-review ${cls}" title="正在应用商店 / 平台的审核中，通过后才能访问">等上架审核</span>`;
}
// 预告卡的进度条 + 催更数（上线后这几行就不显示了）
function comingMetaHtml(w) {
  if (!isComing(w)) return '';
  const pct = typeof w.progress === 'number' ? w.progress : 0;
  const eta = w.eta ? ` · 预计 ${w.eta.replace(/^\d{4}-/, '').replace('-', '/')} 上线` : '';
  return `
    <div class="coming-bar"><span style="width:${pct}%"></span></div>
    <div class="coming-meta">
      <span><span class="ico">${ic('bell')}</span> ${w.watchCount || 0} 人等着${eta}</span>
    </div>`;
}

// 作者首字母头像：没有上传头像体系，用昵称首字做一个彩色圆点，比纯文字更有「人在场」
// 颜色按账号名稳定 hash：同人永远同色，同名不同人颜色不同（匿名作品按住不着色）
function avaChip(w) {
  const nm = anamePlain(w);
  const ch = (nm || '?').slice(0, 1).toUpperCase();
  const key = w && !w.anonymous ? (w.author || dname(w)) : '';
  const style = key ? ` style="background:${avaColor('u:' + key)}"` : '';
  return `<span class="ava-chip" aria-hidden="true"${style}>${escapeHtml(ch)}</span>`;
}

// 2026-12-16 站长：火苗图形撤掉（看着像 emoji、容易被当各机器不一致），换纯矢量趋势箭头；
// 上/下/平三个箭头都是内联 SVG、currentColor 跟随 is-up/is-down/is-flat 配色，各端渲染一致。
// 图标库本身只有 trenddown 没有上升箭头，内联可只改本文件一个 hunk、不必动 icons.js 多发一个文件。
const TREND_SVG = {
  up: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 7l-8.5 8.5-5-5L2 17"/><path d="M16 7h6v6"/></svg>',
  down: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 17l-8.5-8.5-5 5L2 7"/><path d="M16 17h6v-6"/></svg>',
  flat: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12h16"/><path d="M17 9l3 3-3 3"/></svg>'
};

// 卡片数据行定稿（2026-12-16 站长）：只留「趋势 + 访问人数」两段。
// 喜欢 ♡ / 收藏 ☆ / 评论 💬 全部撤掉——站内这些数普遍 0/1，摆出来劝退。
// 点赞/收藏/评论按钮和详情页计数不受影响（走各自的 [data-*] 锚点，卡片只是不再显示数字）。
// 趋势口径由服务端 weekTrendOf 算好（近 7 天 / 上一个 7 天的访客，按人去重）：
//   本周多于上周 → 上箭头 + 增长人数；本周少于上周 → 下箭头 + 减少人数（照实说不粉饰）；
//   与上周持平   → 平箭头 + 本周人数；本周 0 人 → 不显示趋势（只剩访问人数）。
function trendSegHtml(w) {
  const cur = Number(w.weekUv) || 0;
  const prev = Number(w.weekUvPrev) || 0;
  if (cur > 0) {
    const d = cur - prev;
    // 2026-12-17 站长：趋势胶囊 hover 要用自定义气泡把口径说清（原生 title 要等一秒才冒）。
    // 文案复用原来的 title，去掉 title 避免和气泡双重弹；aria-label 给读屏兜底。
    if (d > 0) return `<span class="stat-seg trend-seg is-up" data-cot-tip="本周 ${cur} 人看过，比上周多 ${d} 人" aria-label="本周 ${cur} 人看过，比上周多 ${d} 人"><span class="ico s-ico">${TREND_SVG.up}</span>+${d}</span>`;
    if (d < 0) return `<span class="stat-seg trend-seg is-down" data-cot-tip="本周 ${cur} 人看过，比上周少 ${-d} 人" aria-label="本周 ${cur} 人看过，比上周少 ${-d} 人"><span class="ico s-ico">${TREND_SVG.down}</span>${-d}</span>`;
    return `<span class="stat-seg trend-seg is-flat" data-cot-tip="本周 ${cur} 人看过，与上周持平" aria-label="本周 ${cur} 人看过，与上周持平"><span class="ico s-ico">${TREND_SVG.flat}</span>${cur}</span>`;
  }
  return '';
}

// 访问人数：累计被打开次数，eye 是矢量图标（之前只在「本周 0 访客」时回落显示，现在有数就显示）
function viewSegHtml(w) {
  const v = Number(w.views) || 0;
  return v > 0 ? `<span class="stat-seg" title="累计被打开 ${v} 次"><span class="ico s-ico">${ic('eye')}</span>${v}</span>` : '';
}

function cardStatsHtml(w) {
  const seg = [];
  // 趋势在前（本周变化更值得先看），访问人数在后；两者都无值时数据行只剩日期。
  const trend = trendSegHtml(w);
  if (trend) seg.push(trend);
  const views = viewSegHtml(w);
  if (views) seg.push(views);
  return seg.join('');
}

// 卡片标题两行：存库 title = 投稿表单「名字 wname（最长 20，汉字算 2）+ 一句话介绍 wtag（≤20字）」
// 两框合一，中间是唯一的分隔符 —— 一个空格（TITLE_SEP）。卡片要把介绍挪到第二行灰字，
// 所以只认这一个空格拆分。
// 2026-11-10 晚（用户拍板）：标点 / 短横线的「猜着拆」全部下掉 —— 「敲敲键 KeyQiao，教孩子…」
// 这类标题到底哪儿该断，站长在后台自己切（名字、一句话介绍两个框），不再由渲染时猜。
// 只保留表单自己的产物「名字 介绍」这一条，否则新投稿的卡片第二行介绍会整条消失。
// 防误拆：名字 ≤10 字且不含空格 / 连字符，介绍 ≤20 字，且介绍必须以中文开头
//   ——「敲敲键 KeyQiao，教孩子免费趣味练打字」「油小猴 AI 侧边栏 - 浏览器智能体」
//   这类第二段是英文/标点开头的，说明不是表单拼出来的，一律不拆；
//   纯英文名字（vibeoffice、knovum）放宽：名字 ≥3 字符才拆，「AI 女装试穿网站」不拆。
// 拆不开的整条当名字，第二行退详情摘要（introText）。
const CJK_RE = /[\u4e00-\u9fff]/;
function splitCardTitle(t) {
  const s = String(t || '').trim();
  const m = s.match(/^([^\s-]{1,10})\s+(.{1,20})$/);
  if (m && CJK_RE.test(m[2][0]) && (CJK_RE.test(m[1]) || m[1].length >= 3)) return [m[1], m[2]];
  return [s, ''];
}
// 英文面当前语言判定（2026-12-14）：地址栏 /en 前缀或 i18n 当前语言。抽出来给作品文案共用。
// 不用直接调 isEnLang()（它在 01-core 稍后定义，且语义是「海外优先」）；这里要的是「展示语言」。
function zmShowEn() {
  return (/^\/en(\/|$)/.test(location.pathname)) || !!(window.ZMI18n && window.ZMI18n.isEn && window.ZMI18n.isEn());
}
// 英文面文案取值：优先英文字段，没填回落中文原字段（服务端已保证英文站只露出 introEn 非空的件，
// 这里是双保险 + 让 titleEn/summaryEn 真正显示出来）。
function zmEnField(w, en, zh) {
  const v = String((w && w[en]) || '').trim();
  return v || String((w && w[zh]) || '').trim();
}

// 卡片两行文案：第一行名字，第二行「一句话介绍优先，没有退详情摘要」（都没有就是空占位行，保对齐）
// 优先用表单存下的拆分（w.titleName / w.titleTag）：站长在后台手切的名字 + 一句话介绍
// 原样生效，不受「介绍必须以中文开头」这类防误拆规则限制（如「日影 / mac活动追踪器-31天免试用」）。
// 老数据没有这两个字段，才回落到 splitCardTitle 猜一次。
// 第二行用 cardDesc（服务端按句读切好的首句，约 22 字）：卡片是单行 nowrap，
// 拿 160 字的 introText 来必然被 CSS 二次切断，出「…才能定位到原文的具体段」这种半句。
// 2026-12-14 英文面：名字换 titleEn、一句话换 summaryEn（服务端已下发并在 enDisplayOf 里算好英文摘要）。
function cardTitleLines(w) {
  if (zmShowEn() && String(w.introEn || '').trim()) {
    return [zmEnField(w, 'titleEn', 'title'), zmEnField(w, 'summaryEn', 'titleTag') || String(w.cardDesc || '').trim()];
  }
  const intro = (w.cardDesc || w.introText || '').replace(/\s+/g, ' ').trim();
  const savedTag = String(w.titleTag || '').trim();
  if (savedTag) return [String(w.titleName || w.title || '').trim(), savedTag];
  const [name, tag] = splitCardTitle(w.title);
  return [name, tag || intro];
}

// 详情弹窗标题拆分：口径同卡片（titleName / titleTag 优先，老数据按空格猜一次），
// 但猜不开时不退 introText——详情下方本来就渲染完整介绍，标题里再来一遍就重复了。
// 拆不开就整条当名字，展示效果和以前完全一样。
function detailTitleParts(w) {
  if (zmShowEn() && String(w.introEn || '').trim()) {
    return [zmEnField(w, 'titleEn', 'title'), zmEnField(w, 'summaryEn', 'titleTag')];
  }
  const savedTag = String(w.titleTag || '').trim();
  if (savedTag) return [String(w.titleName || w.title || '').trim(), savedTag];
  return splitCardTitle(w.title);
}

// ---------- 涉币提示（2026-11-18） ----------
// 区块链资讯 / 数据 / 行情类作品照常展示，但站方不做推荐：卡片挂一枚小标、详情页挂一条说明。
// 「不进榜单 / 不进星梦期刊 / 不能买推荐位」这三条在服务端拦（server.js），前端只管把话说清楚。
const CRYPTO_TIP = '涉虚拟货币内容，仅供信息参考：不构成投资建议，也不代表本站推荐或背书';
function cryptoChipHtml(cls) {
  return `<span class="crypto-chip${cls ? ' ' + cls : ''}" title="${escapeHtml(CRYPTO_TIP)}">涉币 · 信息参考</span>`;
}

// 固定链接按钮的悬停提示（2026-12-13）：要说清「这件作品现在的地址是什么」，
// 否则作者点开之前不知道自己买过没有、现在的门牌号长什么样。买/换完由 07-detail 回填 data-cot-tip。
// 2026-12-13 站长：文案别写成说明书，一句大白话说清是什么就行，价格/301 这些点开弹窗里都有。
function slugBtnTitle(w) {
  return w.slug
    ? `固定链接：现在是 ${location.host}/w/${w.slug}`
    : '固定链接：换个好记的地址';
}

// ---------- 图标按钮的悬停气泡（2026-12-13）----------
// 原生 title 要悬停一秒才冒，作者看一眼就移开了，等于没有；六颗纯图标按钮又必须解释自己是什么。
// 所以文案放 data-cot-tip，冒泡自己画：停留 120ms 就出，移开立刻收。
// 气泡挂在 body 上、position:fixed：卡片自己 overflow 裁切，气泡放卡片里会被切掉半截。
// 定位以按钮为锚：默认在上方居中，贴屏幕边就往里收，上方放不下翻到下方，小箭头始终对准按钮中心。
let cotTipEl = null;
let cotTipTimer = 0;
const COT_TIP_DELAY = 120;

function cotTipNode() {
  if (cotTipEl && document.body.contains(cotTipEl)) return cotTipEl;
  cotTipEl = document.createElement('div');
  cotTipEl.className = 'cot-tip';
  cotTipEl.setAttribute('role', 'tooltip');
  document.body.appendChild(cotTipEl);
  return cotTipEl;
}

function cotTipHide() {
  clearTimeout(cotTipTimer);
  cotTipTimer = 0;
  if (cotTipEl) cotTipEl.classList.remove('is-on');
}

function cotTipShow(btn) {
  const text = btn && btn.dataset ? btn.dataset.cotTip : '';
  if (!text) { cotTipHide(); return; }
  clearTimeout(cotTipTimer);
  const el = cotTipNode();
  el.textContent = text;
  el.classList.remove('is-below');
  // 先量尺寸再摆位置：文案长短不一样，宽度不能猜
  el.style.visibility = 'hidden';
  el.classList.add('is-on');
  const b = btn.getBoundingClientRect();
  const t = el.getBoundingClientRect();
  const pad = 8;
  const left = Math.max(pad, Math.min(b.left + b.width / 2 - t.width / 2, window.innerWidth - t.width - pad));
  const below = b.top - t.height - 8 < pad;
  const top = below ? b.top + b.height + 8 : b.top - t.height - 8;
  el.classList.toggle('is-below', below);
  el.style.left = Math.round(left) + 'px';
  el.style.top = Math.round(top) + 'px';
  el.style.setProperty('--tip-arrow', Math.round(b.left + b.width / 2 - left) + 'px');
  el.style.visibility = '';
}

// 页面滚动 / 换页时气泡留在原地会指错地方，统一收掉
window.addEventListener('scroll', cotTipHide, true);
window.addEventListener('resize', cotTipHide);

// 我的主页卡片下的作者操作行（2026-11-14）：编辑 / 推荐 / 分享 / 固定链接 / 小程序详情页 / 上架·下架。
// 只在作者主页的作品 tab 渲染（ownerTools 且 w.owned 双保险），首页/榜单的同款卡片不受影响。
// 上架·下架是一颗按钮：下架走的是详情弹窗同一条 visibility 接口，数据全保留。
// 2026-12-13 站长：作者页卡片只有 ~180px 宽，六颗带字按钮会折成两三层、看着堆；
// 改成「单行图标」：一行等宽小方格，图标 + 悬停提示（title/aria-label）说明是什么，不再写字。
// 固定链接也从详情页挪到这里：点图标弹原来那个买/换地址的窗口，详情页只留「复制链接」。
function cardOwnerToolsHtml(w) {
  const hid = !!w.hidden;
  // 手机端作品（小程序 / iOS / 安卓）才有「小程序详情页效果」可看：点了直接打开 /mini/:id 体验页；
  // 纯网页 / 桌面形态在浏览器里看不到这个效果，保留出小程序码的老行为
  const fit = workFormFit(w);
  const canPeekMini = !!(fit && fit.family !== 'web');
  // 固定链接的提示要说出「现在是什么地址」，否则作者不知道自己买过没有
  const slugTip = slugBtnTitle(w);
  return `<div class="card-own-tools">
    <button type="button" class="cot-btn is-edit" data-ow-edit data-cot-tip="编辑：改信息、图片和链接" aria-label="编辑作品">${ic('edit', 13)}</button>
    ${w.crypto ? '' : `<button type="button" class="cot-btn is-promo" data-ow-promo data-cot-tip="推荐：花灯火，换到推荐位" aria-label="推荐作品">${ic('promo', 13)}</button>`}
    ${hid ? '' : `<button type="button" class="cot-btn is-share" data-ow-share="${w.id}" data-cot-tip="分享：生成分享图，好友来看你也得灯火" aria-label="生成分享卡片">${ic('sharecard', 13)}</button>`}
    <button type="button" class="cot-btn is-slug" data-ow-slug="${w.id}" data-cot-tip="${escapeHtml(slugTip)}" aria-label="买或换固定链接">${ic('link', 13)}</button>
    <button type="button" class="cot-btn" data-ow-mini="${w.id}" data-ow-title="${escapeHtml(w.title)}"${canPeekMini ? ' data-ow-peek="1"' : ''} data-cot-tip="${canPeekMini ? '看看小程序里的详情页' : '出小程序码，扫码直达'}" aria-label="${canPeekMini ? '查看小程序详情页效果' : '出小程序码'}">${ic('mini', 13)}</button>
    <button type="button" class="cot-btn${hid ? ' is-relist' : ' is-quiet'}" data-ow-toggle="${w.id}" data-ow-hidden="${hid ? 1 : 0}" data-cot-tip="${hid ? '重新上架，回到首页和榜单' : '下架：别人看不到，数据都留着'}" aria-label="${hid ? '重新上架' : '下架作品'}">${ic('eye', 13)}</button>
  </div>`;
}

// 点赞态（与详情弹窗同一口径）：登录用户以服务端下发的 w.liked 为准，
// 匿名访客没有账号，已赞态记在本机 localStorage
function isLikedNow(w) {
  if (state.user) return w.liked === true;
  try { return localStorage.getItem('liked:' + w.id) === '1'; } catch { return false; }
}

// ---------- 卡片操作：右下角两颗并排按钮（2026-12-09 站长定） ----------
// 原来是一颗 ✦ hover 扇出分享/点赞/收藏/屏蔽；站长反馈分享和屏蔽在卡片上用得很少，
// 于是卡片只留点赞、收藏两颗，桌面 hover 整张卡片时在封面右下角并排露出。
// 触屏没有 hover 就常驻，键盘 Tab 进来也露出；分享、屏蔽仍留在详情弹窗和设置里，
// 这里只是撤掉卡片上的入口，不删功能、不改服务端。两颗沿用原 data-* 绑定，交互链路不变。
// 发现页的作品对比：勾选态只放在这里，地址栏用 ?compare= 同步（replaceState，不重跑 route）。
// 最多 3 件——再多人眼就读不过来了；切离发现页自动清空，不让选择跟着用户跑。
const compareIds = new Set();
try {
  const initialCmp = new URLSearchParams(location.search).get('compare');
  if (initialCmp) initialCmp.split(',').slice(0, 3).forEach(id => { if (id) compareIds.add(id); });
} catch { /* 老浏览器 / 隐私模式忽略 */ }
// 2026-12-07：对比改「按需模式」——默认卡片不画勾选框，一屏能多看几件；
// 点工具栏「对比」才亮出勾选态。?compare= 深链直接开：不等首次交互才跑的 setupCompare，
// 否则一进来勾选框是藏着的、像是没生效。注意这里要用 let，退出模式时要置回 false。
let compareMode = !!compareIds.size;
if (compareMode) {
  document.body.classList.add('cmp-mode-on');
  // setupCompare 要等首次交互才跑，这里先把深链的按钮态补上，别让用户看到「对比 0」的假象
  document.querySelectorAll('.cat-compare-exit').forEach(x => { x.style.display = ''; });
  const na = document.getElementById('discCompareNum'), nb = document.getElementById('discMCompareNum');
  if (na) na.textContent = compareIds.size;
  if (nb) nb.textContent = compareIds.size;
  [document.getElementById('discCompareBtn'), document.getElementById('discMCompareBtn')].filter(Boolean).forEach(x => {
    const t = Array.from(x.childNodes).find(n => n.nodeType === 3);
    if (t) t.nodeValue = '开始对比 ';
    x.classList.add('is-comparing', 'has-pick');
  });
}

function cardActionsHtml(w) {
  // 预告中 / 审核中的作品本来就不给赞和收藏；没有可点的动作就别留一个空操作区。
  if (isComing(w)) return '';
  const liked = isLikedNow(w);
  const faved = isFav(w.id);
  // 只给 aria-label，不给 title：每颗自己带 .ca-tip 气泡，原生 tooltip 会跟它打架
  const items = [
    `<button type="button" class="ca-item ca-like${liked ? ' active' : ''}" data-likework="${w.id}" aria-label="${liked ? '取消赞' : '点赞'}"><span class="ca-face">${ic('heart')}</span><span class="ca-tip">${liked ? '取消赞' : '点赞'}</span></button>`,
    `<button type="button" class="ca-item ca-fav${faved ? ' active' : ''}" data-fav="${w.id}" aria-label="${faved ? '已收藏，再点一次取消' : '收藏'}"><span class="ca-face">${ic('fav')}</span><span class="ca-tip">${faved ? '已收藏' : '收藏'}</span></button>`
  ].join('');
  return `<div class="card-actions">${items}</div>`;
}

// 卡片标签行（2026-11-26）：关键词最多取 2 枚排在简介下面，扫一眼就知道品类。
// 关键词本来就是按「标题 / 简介 / 分类」自动生成的（见 keywords.js），常与右侧分类胶囊、
// 卡片标题同名，这里都跳过——同一张卡上把「效率」「open-design」写两遍只是占地方。
// 一枚都没有时整行不出：卡片底边靠 .card-body > :last-child 的 margin-top:auto 顶住，
// 少一行不会让数据行飘起来。
const CARD_KW_MAX = 2;
function cardTagChipsHtml(w) {
  const skip = new Set([
    String(w.category || '').trim().toLowerCase(),
    String(cardTitleLines(w)[0] || '').trim().toLowerCase()
  ]);
  const out = [];
  (Array.isArray(w.keywords) ? w.keywords : []).forEach(k => {
    const kw = String(k || '').trim();
    const low = kw.toLowerCase();
    if (!kw || skip.has(low)) return;
    if (out.some(o => o.toLowerCase() === low)) return;
    if (out.length >= CARD_KW_MAX) return;
    out.push(kw);
  });
  if (!out.length) return '';
  return `<div class="card-kw-row">${out.map(k => `<span class="card-kw">${escapeHtml(k)}</span>`).join('')}</div>`;
}

// 卡片上的时间（2026-12-12 站长问「多少天前 / 已上架多少天」后定的口径：用相对时间）。
// 为什么不用「上架 386 天」：①它比「1 年前」长 20px，页脚本来就挤；②读者看卡片只想知道
// 「新不新」，在架天数要自己在脑子里换算；③「386 天」这种大数念出来不像人话。
// 榜单行里那句「上架 N 天」不换——那是排行语境（新作加成、日均分都按在站天数算），两处用途不同。
// 精确日期不丢：挂在 title 上，详情页也本来就有「发布于 2026-11-27」。
// 分档：<1 小时按分钟、<1 天按小时、<1 个月按天、<1 年按月、再往上按年。
function cardAgeText(iso) {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return '';
  const diff = Date.now() - t;
  if (diff < 60e3) return '刚刚';
  if (diff < 3600e3) return Math.max(1, Math.round(diff / 60e3)) + ' 分钟前';
  if (diff < 86400e3) return Math.max(1, Math.round(diff / 3600e3)) + ' 小时前';
  const days = Math.max(1, Math.round(diff / 86400e3));
  if (days < 31) return days + ' 天前';
  const months = Math.round(days / 30.44);
  if (months < 12) return months + ' 个月前';
  return Math.max(1, Math.round(days / 365.25)) + ' 年前';
}

function cardHtml(w, opts = {}) {
  const types = typesOf(w);
  const cc = w.commentCount || 0;
  const [ctName, ctIntro] = cardTitleLines(w);
  const ownTools = !!opts.ownerTools && !!w.owned;
  // 2026-12-10 站长反馈：自己的主页页头已经署了名，作品卡再写一遍名字太吵；
  // 只在本人作品格（ownerTools）里收掉名字，头像/勋章/认证胶囊保留，访客主页和首页照旧显示。
  const showCardAuthorName = !ownTools;
  const updAt = recentUpdateAt(w);   // 真有新版本才挂角标（口径见 01-core.js）；发现页复用同一张卡
  const ageText = cardAgeText(w.createdAt);   // 页脚时间（相对口径，见 cardAgeText）；拿不到时间就不占位
  // 时间 span 必须常驻：样式靠 .card-foot > span:last-child 定位，缺了它统计行会被当成「时间」染色
  const ageTitle = ageText ? ` title="上架于 ${escapeHtml(formatDate(w.createdAt))}"` : '';
  // 封面角标配额（2026-11-18 视觉降噪）：一张卡最多两枚——「是什么」（形态或名次）+「一个状态」。
  // 以前置顶/开发中/付费三枚可以同时叠在封面上，大家同时喊，谁也不突出。
  // 优先级按「会不会影响你点进去」排：阶段（开发中/等审核，点进去可能没内容）> 灯火解锁价 > 置顶。
  // 落选的状态不在封面重复，详情弹窗里本来就都有。
  const statusBadge = opts.rank ? ''
    : (stageBadgeHtml(w, 'card-stage')
      || paidBadgeHtml(w, 'img-paid')
      || (w.pinned ? '<span class="pin-badge">置顶</span>' : ''));
  // 模糊占位（LQIP，2026-11-27）：32px 微缩图（几百字节）经 CSS 拉大 + blur 当封面骨架，
  // 主图 onload 后淡出（样式见 style.css「卡片封面模糊占位」）。只对本站上传图做 ——
  // /t/ 只认本站 /uploads 路径，站外封面没有缩图服务，不挂占位层保持原样。
  const lqip = w.thumb && String(w.thumb).indexOf('/uploads/') === 0 ? escapeHtml(imgUrl(w.thumb, 32)) : '';
  // 2026-12-16 站长反馈发布预览封面空白：/t/ 缩图万一 404/坏缓存，就兜底回原图 /uploads/；
  // 预览卡每次输入都会重画 innerHTML，封面再 lazy 可能一直等不到加载时机，改成 eager。
  const rawThumb = String(w.thumb || '');
  const thumbFallback = rawThumb.indexOf('/uploads/') === 0 ? rawThumb : '';
  const imgFallbackOnError = thumbFallback
    ? ` onerror="this.onerror=null;this.removeAttribute('srcset');this.removeAttribute('onerror');this.src='${escapeHtml(thumbFallback)}'"`
    : '';
  const imgLoadMode = opts.preview ? ' loading="eager"'
    : (opts.eager ? ' fetchpriority="high"' : ' loading="lazy"');
  return `
    <div class="card${opts.rank ? ' rank-card' : ''}${ownTools && w.hidden ? ' is-self-hidden' : ''}" data-id="${w.id}">
      ${/* 投稿表单的实时预览用 span 占位：预览里的卡不可点，别让人以为点一下就能打开作品 */''}
      ${opts.preview ? '<span class="card-link" aria-hidden="true"></span>' : `<a class="card-link" href="/w/${w.id}" aria-label="查看《${escapeHtml(w.title)}》完整页面"></a>`}
      <div class="card-img-wrap"${lqip ? ` style="--lqip:url('${lqip}')"` : ''}>
        ${opts.rank ? `<span class="rank-num${opts.rank <= 3 ? ' top3 r' + opts.rank : ''}" aria-label="第 ${opts.rank} 名">${opts.rank}</span>` : ''}
        <img class="card-img" src="${imgUrl(w.thumb, 400)}" srcset="${imgSet(w.thumb)}"
             sizes="(max-width: 640px) 45vw, (max-width: 1024px) 30vw, 260px"
             alt="${escapeHtml(w.title)}" width="800" height="600" decoding="async"${imgLoadMode}${imgFallbackOnError} onload="var p=this.closest('.card-img-wrap');if(p)p.classList.add('img-ld')" />
        <span class="type-badge" title="${escapeHtml(types.join(' / '))}">${typeTextHtml(w)}</span>
        ${statusBadge}
        ${updAt && !opts.preview ? `<span class="card-updated" title="最近更新 ${escapeHtml(formatDate(updAt))}，非实时">有新更新</span>` : ''}
        ${limitedRewardHtml(w, 'card-lt')}
        ${opts.preview ? '' : cardActionsHtml(w)}
      </div>
      <div class="card-body">
        ${ownTools && w.hidden ? '<div class="self-hidden-note" title="你自主下架的作品：只有你自己能看到，点下方「上架」恢复公开">已下架 · 仅自己可见</div>' : ''}
        <div class="card-title">${escapeHtml(ctName)}</div>
        <div class="card-desc">${escapeHtml(ctIntro)}</div>
        ${cardTagChipsHtml(w)}
        <div class="card-meta">
          <span class="card-author">${avaChip(w)}${ghMedalHtml(w.authorTags)}${showCardAuthorName ? `<span class="author-name">${escapeHtml(anamePlain(w))}</span>` : ''}${certMiniHtml(w.authorCert)}</span>
          <span class="card-tags"><span class="card-cat">${escapeHtml(w.category)}</span>${osBadgeHtml(w)}${w.crypto ? cryptoChipHtml() : ''}</span>
        </div>
        ${opts.metricLabel ? `<div class="card-rank-metric"><span class="card-rank-metric-label">${escapeHtml(opts.metricLabel)}</span><b class="card-rank-metric-val">${opts.metricValue}</b></div>` : ''}
        ${comingMetaHtml(w)}
        ${opts.compare ? `<label class="cmp-pick" title="加入对比（最多 3 件）"><input type="checkbox" data-cmp-pick="${w.id}"${compareIds.has(w.id) ? ' checked' : ''} /><span>加入对比</span></label>` : ''}
        <div class="card-meta card-foot">
          <span class="stat-line">${cardStatsHtml(w)}</span>
          <span${ageTitle}>${escapeHtml(ageText)}</span>
        </div>
        ${opts.collPick ? `<button type="button" class="fav-coll-pick" data-coll-pick="${w.id}" title="把这件作品整理进合集">${ic('folder')} 整理进合集</button>` : ''}
        ${ownTools ? cardOwnerToolsHtml(w) : ''}
      </div>
    </div>`;
}

// 列表视图：一行一个作品，紧凑排版（参考 Product Hunt 风格）
function listHtml(w, opts = {}) {
  const cc = w.commentCount || 0;
  const [ctName, ctIntro] = cardTitleLines(w);
  // 2026-12-17：列表行缩略图也补失败兜底——主卡 card-img 早有 onerror 回原图，
  // 列表行却漏了，/t/ 缩图一旦 404/坏缓存就是一块灰白空图（与主卡观感不一致）。
  const rawThumbRow = String(w.thumb || '');
  const rowFallback = rawThumbRow.indexOf('/uploads/') === 0
    ? ` onerror="this.onerror=null;this.removeAttribute('onerror');this.src='${escapeHtml(rawThumbRow)}'"`
    : '';
  return `
    <div class="work-row" data-id="${w.id}">
      <a class="card-link" href="/w/${w.id}" aria-label="查看《${escapeHtml(w.title)}》完整页面"></a>
      <img class="row-thumb" src="${imgUrl(w.thumb, 400)}" alt="${escapeHtml(w.title)}" loading="lazy" decoding="async"${rowFallback} />
      <div class="row-main">
        <div class="row-title">${w.pinned ? '<span class="pin-badge row-pin">置顶</span>' : ''}${limitedRewardHtml(w, 'row-lt')}<span class="row-name">${escapeHtml(ctName)}</span></div>
        ${ctIntro ? `<div class="row-intro">${escapeHtml(ctIntro)}</div>` : ''}
        <div class="row-meta">${escapeHtml(typeText(w))}${w.crypto ? ` · ${cryptoChipHtml('is-inline')}` : ''} · ${ghMedalHtml(w.authorTags)}${escapeHtml(aname(w))}${certMiniHtml(w.authorCert)} · ${escapeHtml(w.category)}${w.openSource === true ? ` · <span class="ico">${ic('lock-open')}</span> 开源` : ''}${w.paidModel === 'lamp' && w.lampPrice ? ` · <span class="ico">${ic('lock')}</span> ${w.lampPrice} 盏解锁` : ''}${w.paid ? ` · <span class="ico">${ic('coin')}</span> ${escapeHtml(PAID_MODELS[w.paidModel] || '付费')}` : ''}</div>
      </div>
      <div class="row-stats">
        ${/* 四段全部常驻 DOM，0 值挂 is-zero（visibility:hidden 占位不显示）——
             行与行之间右列数据才对得齐；此前赞/浏览 0 值直接不渲染，整列会左右漂（2026-11-11） */''}
        <span class="row-stat row-stat-like${(w.likes || 0) > 0 ? '' : ' is-zero'}">${ic('heart')} <b data-like-count="${w.id}">${w.likes || 0}</b></span>
        <span class="row-stat fav-seg${(w.favs || 0) > 0 ? '' : ' is-zero'}" data-fav-seg="${w.id}">${ic('star')} <b class="fav-num" data-fav-count="${w.id}" data-count="${w.favs || 0}" data-prefix="">${w.favs || 0}</b></span>
        <span class="row-stat${(w.views || 0) > 0 ? '' : ' is-zero'}">${ic('eye')} <b>${w.views || 0}</b></span>
        <span class="row-stat cmt-seg${cc ? '' : ' is-zero'}" data-cmt-seg="${w.id}">${ic('chat')} <b class="cmt-num" data-comment-count="${w.id}" data-count="${cc}" data-prefix="">${cc}</b></span>
      </div>
      <button class="row-like ${isLikedNow(w) ? 'active' : ''}" data-likework="${w.id}" aria-label="${isLikedNow(w) ? '取消赞' : '点赞'}" title="${isLikedNow(w) ? '取消赞' : '点赞'}">${ic('heart')}</button>
      <button class="row-fav ${isFav(w.id) ? 'active' : ''}" data-fav="${w.id}" title="收藏">${ic('fav')}</button>
      ${opts.collPick ? `<button class="row-coll-pick" data-coll-pick="${w.id}" title="把这件作品整理进合集" aria-label="整理进合集">${ic('folder')}</button>` : ''}
      ${/* 自己的作品不放「不看这个」，但按钮本体要留着占位（visibility:hidden），
            否则这一行右侧比别人窄、收藏圆钮和别的行对不齐（2026-11-11 站长截图反馈） */''}
      <button class="row-block${w.owned ? ' is-owned' : ''}" data-blockwork="${w.id}" data-bw-title="${escapeHtml(w.title)}" title="不再看这个作品（只对你生效）" aria-label="不再看这个作品"${w.owned ? ' tabindex="-1" aria-hidden="true"' : ''}>${ic('block')}</button>
    </div>`;
}

// 封面统一比例（4:3，cover 裁切，CSS 里定义）：横图、竖版手机截图都裁成同一块画面，
// 列表节奏整齐，也不会再出现「小图 + 大片留白」的观感差异。
// 以前对竖版图做过 contain + 模糊底图的补丁，这里不再需要，已移除。

// ---------- 卡片滚动渐显（样式在 style.css 的 html.rv-on .rv） ----------
// 只在真正能动的环境里启用：没有 IntersectionObserver 或用户要求减少动效时，
// rvSupported 为 false，html 不会加 rv-on，CSS 里的隐藏规则就不会生效，列表照常直接显示。
const rvSupported = typeof IntersectionObserver === 'function'
  && !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
const rvIO = rvSupported ? new IntersectionObserver(entries => {
  entries.forEach(en => {
    if (!en.isIntersecting) return;
    en.target.classList.add('in');
    rvIO.unobserve(en.target);   // 只进场一次，回头再滚不重播
  });
}, { rootMargin: '0px 0px 120px 0px', threshold: 0.01 }) : null;   // 底部放宽 120px：卡片在进入视口之前就解锁，避免屏幕最下沿先露出一块空白
if (rvIO) document.documentElement.classList.add('rv-on');

let rvSeq = 0;   // 同一批卡片错位浮现，最多错开 275ms，别让最后一张等太久
function revealCards(container) {
  if (!rvIO || !container || !container.querySelectorAll) return;
  const vh = window.innerHeight || 800;
  container.querySelectorAll('.card, .rk-row, .work-row, .rank-item').forEach(el => {
    if (el.classList.contains('rv') || el.classList.contains('is-rv-skip')) return;
    const r = el.getBoundingClientRect();
    if (r.top < vh * 0.92) {
      // 已经在首屏里：立刻显示，不参与动画（这些卡很可能就是首屏的 LCP 元素）
      el.classList.add('rv', 'in');
      return;
    }
    el.style.setProperty('--rv-d', (rvSeq++ % 6) * 55 + 'ms');
    el.classList.add('rv');
    rvIO.observe(el);
  });
}

// 单张卡片的交互（点开详情 / 点赞 / 收藏）。
// 整批渲染（bindCards）和「编辑保存后就地换掉一张卡」（patchWorkInList）共用这一份，
// 换卡片时只绑新节点，别再把整批重绑一遍——重复绑会让收藏按钮一次点出两次请求，等于点了又取消
// 2026-12-09：操作区不再有展开态，显隐全交给 CSS（hover / focus-within / 触屏常驻），
// 旧的 ✦ 触发器开关整套撤掉，避免留下一堆永远用不到的 is-open 状态。

function bindCardNode(el) {
  if (!el) return;
  if (el.dataset.bound === '1') return;   // 幂等：同一节点可能被 bindCards 和首屏 mount 各绑一次，重复绑会让点赞点两次
  el.dataset.bound = '1';
  if (el.classList.contains('promo-card') || el.classList.contains('promo-row')) return;   // 老推广卡自己管点击
  // 企业合作工具卡也自己管点击（mountToolCards 里弹工具详情）：它没有 data-id，
  // 被当成作品卡绑上会去请求 /api/works/undefined，白弹一个「作品不存在」的报错
  if (el.classList.contains('tool-card') || el.classList.contains('tool-row')) return;
  el.addEventListener('click', e => {
    if (e.target.dataset.fav || e.target.dataset.shareWork || e.target.closest('[data-likework]')
        || e.target.closest('[data-coll-pick]')) return;   // 收藏页「整理进合集」入口：只弹浮层，不开详情
    // 对比勾选框是独立控件：点它不能顺手打开作品详情
    if (e.target.closest('.cmp-pick')) { e.stopPropagation(); return; }
    // 限时体验奖励角标是去任务中心的真实链接：放行给全局 data-nav，别顺手弹作品详情
    if (e.target.closest('.lt-reward')) return;
    // 操作区里的两颗按钮都归 .card-actions 管，不能再让卡片顺手把详情打开
    if (e.target.closest('.card-actions')) return;
    // 卡片里有一层真实链接（卡片底部 <a class="card-link">）：
    // Ctrl/⌘/Shift 点击交给浏览器在新标签打开完整页面，普通点击仍用弹窗
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    openWork(el.dataset.id);
  });
  // 对比勾选：change 在 checkbox 上触发；标签整行都要吃掉点击，
  // 不能让封面的整卡链接/操作按钮顺手把作品详情弹出来（2026-11-24 站长反馈）
  const cmp = el.querySelector('[data-cmp-pick]');
  if (cmp) {
    const cmpLabel = cmp.closest('.cmp-pick');
    if (cmpLabel) cmpLabel.addEventListener('click', e => e.stopPropagation());
    cmp.addEventListener('click', e => e.stopPropagation());
    cmp.addEventListener('change', () => {
      const id = cmp.dataset.cmpPick;
      if (cmp.checked) {
        if (compareIds.size >= 3) {
          cmp.checked = false;
          showToast('一次最多对比 3 件，先取消一件', undefined, 'err');
          return;
        }
        compareIds.add(id);
      } else {
        compareIds.delete(id);
      }
      paintCompareCount();
      syncCompareUrl();
    });
  }
  // 两颗按钮的显隐不靠 JS：桌面 hover 整卡、键盘 focus-within、触屏常驻，全在 CSS 里。
  el.querySelectorAll('[data-fav]').forEach(btn => {
    btn.addEventListener('click', async e => {
      e.stopPropagation();
      const id = btn.dataset.fav;
      const added = await toggleFav(id);
      if (added === null) return; // 未登录（已弹登录框）或失败（已提示）
      paintFavButtons(id);
      showToast(added ? '已加入收藏' : '已取消收藏', undefined, 'ok');
    });
  });
  el.querySelectorAll('[data-likework]').forEach(btn => {
    btn.addEventListener('click', async e => {
      e.stopPropagation();
      e.preventDefault();
      const id = btn.dataset.likework;
      if (!id || btn.disabled) return;
      const on = !btn.classList.contains('active');
      btn.disabled = true;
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
        btn.classList.toggle('active', now);
        // 列表行右列的点赞数同步（卡片没有行内计数，closest 找不到就自然跳过）；
        // 行内圆钮的 title/aria 也跟着翻转（2026-11-18 行内点赞钮上线）
        if (typeof data.likes === 'number') {
          const row = btn.closest('.work-row');
          const cnt = row && row.querySelector(`[data-like-count="${id}"]`);
          if (cnt) {
            cnt.textContent = data.likes;
            const seg = cnt.closest('.row-stat');
            if (seg) seg.classList.toggle('is-zero', !(data.likes > 0));
          }
        }
        btn.title = now ? '取消赞' : '点赞';
        btn.setAttribute('aria-label', btn.title);
        // 按钮上的气泡文案跟着翻转（按钮不带原生 tooltip，避免双提示）
        const tipEl = btn.querySelector('.ca-tip');
        if (tipEl) tipEl.textContent = now ? '取消赞' : '点赞';
        // 匿名访客把已赞态记在本机；登录用户由服务端按账号记（与详情弹窗同一口径）
        try {
          if (now) localStorage.setItem('liked:' + id, '1');
          else localStorage.removeItem('liked:' + id);
        } catch { /* 隐私模式写不进就算了 */ }
        showToast(now ? '已点赞' : '已取消点赞', undefined, 'ok');
        trackAction('like', { on: now ? '1' : '0' });
        // 赞态变了：清掉这件作品的预取缓存，否则接下来打开详情会显示旧的 liked
        if (typeof invalidateWorkData === 'function') invalidateWorkData(id);
        // 作者主页「喜欢」tab：取消点赞后就地移出列表（喜欢 tab 里的心形按钮是唯一的赞入口）
        if (!now && authorTabState.tab === 'likes') {
          const gallery = $('authorGallery');
          const cardEl = btn.closest('.card');
          if (gallery && cardEl && gallery.contains(cardEl)) {
            cardEl.remove();
            const li = authorTabState.likes ? authorTabState.likes.findIndex(x => String(x.id) === String(id)) : -1;
            if (li >= 0) authorTabState.likes.splice(li, 1);
            if (!gallery.querySelector('.card')) paintAuthorList([], 'likes');   // 清空后回落到空态文案
          }
        }
      } catch {
        showToast('网络异常，请稍后再试', undefined, 'err');
      } finally {
        btn.disabled = false;
      }
    });
  });
  el.querySelectorAll('[data-share-work]').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      e.preventDefault();
      shareWorkDirect(btn.dataset.shareWork);
    });
  });
  el.querySelectorAll('[data-blockwork]').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      e.preventDefault();
      askBlockWork(btn.dataset.blockwork, btn.dataset.bwTitle || '', btn);
    });
  });
  // 送灯火：卡片上直接送（2026-11-15）。面板里的文案（转给作者 / 记在作品上）要 `claimed`
  // 这类只有详情接口才给的字段，所以先按 id 拉一份完整作品，再交给详情那套面板 —— 不打开详情弹窗。
  // 2026-12-04 入口已下掉（扇面不再生成 ca-lamp）：这段绑定留着不删，历史卡片若还带着
  // data-tipwork 仍能点、也方便将来回滚；没有匹配节点时 forEach 天然空转，无副作用。
  el.querySelectorAll('[data-tipwork]').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      e.preventDefault();
      if (!state.user) { openAuth('login'); return; }
      if (!openWorkTipPanelHook) { showToast('页面还没准备好，刷新一下再试', undefined, 'err'); return; }
      openWorkTipPanelHook(btn.dataset.tipwork);
    });
  });
  // ---------- 我的主页卡片操作行（编辑 / 推荐 / 分享 / 固定链接 / 小程序 / 上架·下架） ----------
  // 悬停气泡（2026-12-13）：只给真能 hover 的设备挂；触屏没有悬停，靠 aria-label 和长按。
  // 120ms 就露（见 COT_TIP_DELAY），键盘 Tab 进来也露一颗，移开 / 点下去 / 滚走都收掉。
  // 2026-12-17 站长：趋势胶囊也要 hover 出气泡解释「本周 X 人看过」，一并纳入（.stat-seg）。
  if (!window.matchMedia || window.matchMedia('(hover: hover)').matches) {
    el.querySelectorAll('.cot-btn[data-cot-tip], .stat-seg[data-cot-tip]').forEach(btn => {
      btn.addEventListener('pointerenter', () => {
        clearTimeout(cotTipTimer);
        cotTipTimer = setTimeout(() => cotTipShow(btn), COT_TIP_DELAY);
      });
      btn.addEventListener('pointerleave', cotTipHide);
      btn.addEventListener('pointercancel', cotTipHide);
      btn.addEventListener('click', cotTipHide);
      // 只有键盘 Tab 过来才立刻露（:focus-visible）；鼠标点出来的 focus 会跟 click 抢时序，容易闪一下
      btn.addEventListener('focus', () => {
        let kb = true;
        try { kb = btn.matches(':focus-visible'); } catch { kb = true; }
        if (kb) cotTipShow(btn);
      });
      btn.addEventListener('blur', cotTipHide);
    });
  }
  // 编辑：拉一份完整作品数据再交给编辑器（和详情弹窗「编辑作品」同一套链路）
  el.querySelectorAll('[data-ow-edit]').forEach(btn => {
    btn.addEventListener('click', async e => {
      e.stopPropagation();
      e.preventDefault();
      const id = el.dataset.id;
      if (!id) return;
      try {
        const r = await fetch(`/api/works/${encodeURIComponent(id)}`, { cache: 'no-store' });
        const full = await r.json().catch(() => ({}));
        if (!r.ok || full.error) { showToast(full.error || '作品加载失败，请重试', undefined, 'err'); return; }
        if (full.adminEdit === true && !full.owned) return openAdminEdit(full);
        if (editWorkFn) editWorkFn(full);
        else showToast('编辑器还没准备好，刷新页面再试', undefined, 'err');
      } catch { showToast('网络异常，请稍后再试', undefined, 'err'); }
    });
  });
  // 上架 / 下架：和详情弹窗的 toggleHide 同一条接口；成功后就地换卡（按钮文案随 hidden 翻转）
  el.querySelectorAll('[data-ow-toggle]').forEach(btn => {
    btn.addEventListener('click', async e => {
      e.stopPropagation();
      e.preventDefault();
      const id = btn.dataset.owToggle;
      const hiding = btn.dataset.owHidden !== '1';   // 当前没藏 → 这次要藏；已藏 → 这次要上架
      const cached = authorTabState.works.find(x => String(x.id) === String(id));
      const title = cached ? cached.title : '这件作品';
      if (hiding && !confirm(`确定下架「${title}」吗？下架后别人看不到，只有你自己能看；数据保留，随时可重新上架。`)) return;
      if (btn.disabled) return;
      btn.disabled = true;
      try {
        const res = await fetch(`/api/works/${encodeURIComponent(id)}/visibility`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ hidden: hiding })
        });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) { showToast(d.error || '操作失败', undefined, 'err'); return; }
        showToast(d.hidden ? '已下架 · 现在只有你自己能看到' : '已重新上架，作品恢复公开', undefined, 'ok');
        const hit = authorTabState.works.findIndex(x => String(x.id) === String(id));
        if (hit >= 0) authorTabState.works[hit] = d;   // d 是完整 publicWork，直接顶掉旧数据
        patchWorkInList(d);
      } catch { showToast('网络异常，请稍后再试', undefined, 'err'); }
      finally { btn.disabled = false; }
    });
  });
  // 推荐：与全站各处入口同一条链路（直接进 /promote，未登录也能先看效果榜再登录投放）
  el.querySelectorAll('[data-ow-promo]').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      e.preventDefault();
      openRedeem();
    });
  });
  // 分享：与首页卡片 ✦ / 榜单行的分享同一条链路（shareWorkDirect → 分享卡片弹窗）
  el.querySelectorAll('[data-ow-share]').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      e.preventDefault();
      shareWorkDirect(btn.dataset.owShare);
    });
  });
  // 固定链接（2026-12-13）：从详情页右栏搬过来，弹的是同一个窗口（查重 / 报价 / 候选词都在里面）。
  // 传的是列表缓存的整条 publicWork：买完 submitWorkSlug 会回写 w.slug，再点开的提示才是新地址。
  el.querySelectorAll('[data-ow-slug]').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      e.preventDefault();
      const id = btn.dataset.owSlug;
      const cached = authorTabState.works.find(x => String(x.id) === String(id));
      if (!cached) { showToast('作品数据还没加载好，刷新一下再试', undefined, 'err'); return; }
      openWorkSlugModal(cached);
    });
  });
  // 小程序详情页按钮（2026-11-14 改版）：
  // 手机端作品 → 打开 /mini/:id 手机端体验页（和推荐页「预览小程序效果」同一个出口），
  //   页面还原了小程序详情页的样子，首屏就带着同一个小程序码——看效果和拿码一个页面全办了；
  // 纯网页 / 桌面作品 → 没有效果可看，退回出一张直达小程序详情页（scene=w:<id>）的小程序码，
  //   和分享海报用的是同一个接口，能直接吃缓存。
  el.querySelectorAll('[data-ow-mini]').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      e.preventDefault();
      if (btn.dataset.owPeek === '1') {
        // 2026-12-03 站长：这里只弹窗，不要新开标签页（新页会丢失当前列表位置/登录态上下文）。
        // /mini/:id 是自包含体验页（样式内联、不加载 app.js/style.css），iframe 嵌进来不会污染站内样式。
        openMiniDetailModal(btn.dataset.owMini, btn.dataset.owTitle || '这件作品');
        return;
      }
      (async () => {
        const id = btn.dataset.owMini;
        const title = btn.dataset.owTitle || '这件作品';
        if (btn.disabled) return;
        btn.disabled = true;
        try {
          const r = await fetch('/api/mini/poster', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ workId: id })
          });
          const d = await r.json().catch(() => ({}));
          if (!r.ok || !d.qr) throw new Error(d.error || '码暂时取不到，稍后再试');
          openQrZoom(d.qr, `微信扫一扫，直达小程序里「${title}」的详情页`);
        } catch (err) { showToast(err.message || '网络异常，请稍后再试', undefined, 'err'); }
        finally { btn.disabled = false; }
      })();
    });
  });
}

// 作者卡片「查看小程序详情页效果」弹窗（2026-12-03）：
// 原来 window.open 新开标签页，站长要求只弹窗——新页会丢掉当前列表滚动位置和上下文。
// /mini/:id 自包含（mw- 前缀样式、不加载 app.js/style.css），同源 iframe 嵌进来样式不串；
// CSP frame-ancestors 'self' 允许同源自嵌。iframe 懒加载：只在弹窗打开时给 src，关闭即卸掉，不留后台统计请求。
let miniDetailModal = null;
function openMiniDetailModal(id, title) {
  if (!miniDetailModal) {
    miniDetailModal = document.createElement('div');
    miniDetailModal.className = 'modal-mask';
    miniDetailModal.style.display = 'none';
    miniDetailModal.innerHTML = `
      <div class="modal modal-mini-detail">
        <div class="modal-head">
          <h2>小程序详情页效果</h2>
          <button type="button" class="close-btn" title="关闭">✕</button>
        </div>
        <iframe class="mdi-frame" title="小程序详情页效果预览" loading="lazy"></iframe>
        <p class="mdi-tip">这是微信里打开的样子 · 用微信扫首屏的码就能进</p>
      </div>`;
    document.body.appendChild(miniDetailModal);
    miniDetailModal.querySelector('.close-btn').onclick = () => closeMiniDetailModal();
    bindMaskClose(miniDetailModal, () => closeMiniDetailModal());
  }
  const frame = miniDetailModal.querySelector('.mdi-frame');
  const tip = miniDetailModal.querySelector('.mdi-tip');
  tip.textContent = `「${title}」在微信里打开的样子 · 用微信扫首屏的码就能进`;
  frame.src = '/mini/' + encodeURIComponent(id);
  showModal(miniDetailModal);
}
function closeMiniDetailModal() {
  if (!miniDetailModal) return;
  hideModal(miniDetailModal);
  const frame = miniDetailModal.querySelector('.mdi-frame');
  if (frame) frame.src = 'about:blank';   // 卸掉 iframe 停掉页面内统计/请求，下次打开重新加载
}

function bindCards(container) {
  container.querySelectorAll('.card, .work-row, .rk-row').forEach(bindCardNode);
  // 卡片渲染完再挂渐显：新插进来的卡在视口下方才会被标记，首屏卡直接显示
  revealCards(container);
  // 新渲染的卡片纳入详情预取观察（预取模块未启动/不支持时内部直接 return）
  if (typeof observeWorkCards === 'function') observeWorkCards(container);
  // 2026-12-10：作者主页 / 标签页 / 发现页 / 公开合集重绘后重新挂位置曝光观测，
  // 实现在 04-home.js（函数声明全脚本提升），这里只按容器 id 做无侵入挂载。
  if (typeof wsObserveExtraCards === 'function') wsObserveExtraCards(container);
}

// ---------- 不再看这个作品（永久屏蔽，只影响我自己的列表） ----------
// 个人屏蔽 = user.blocked 里的一个作品 id，没有过期时间、不会自动恢复，
// 只能在「我的主页 / 账号设置 → 屏蔽管理」里手动恢复。
// 别把它和 server.js 的「屏蔽降权计票」混为一谈：那是另一套票数（每张票 30 天内有效），
// 只影响首页「最新」的展示位置，既不是「30 天后自动恢复」，也不改变个人屏蔽是否生效。
// 这里只做一件事——把它从我的列表里摘掉，随时可恢复。
let pendingBlock = null;   // { id, title, btn }
function askBlockWork(id, title, btn) {
  if (!state.user) { openAuth('login'); return; }
  pendingBlock = { id, title, btn };
  $('blockWorkTitle').innerHTML = `<span class="ico">${ic('block')}</span>《${escapeHtml(title || '这个作品')}》`;
  $('closeBlockWork').onclick = cancelBlockWork;
  $('blockWorkCancel').onclick = cancelBlockWork;
  bindMaskClose(blockWorkModal, cancelBlockWork);
  $('blockWorkConfirm').onclick = doBlockWork;
  showModal(blockWorkModal);
}

function cancelBlockWork() {
  pendingBlock = null;
  hideModal(blockWorkModal);
}

async function doBlockWork() {
  const p = pendingBlock;
  if (!p) return;
  const btn = $('blockWorkConfirm');
  btn.disabled = true;
  try {
    const res = await fetch(`/api/works/${encodeURIComponent(p.id)}/block`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on: true })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || '操作失败');
    state.blocked = Array.isArray(data.blocked) ? data.blocked : state.blocked;
    pendingBlock = null;
    hideModal(blockWorkModal);
    renderAuthBox();
    removeWorkFromList(p.id);
    showToast('已隐藏，之后不再出现在你的列表里', undefined, 'ok', {
      label: '撤销',
      onClick: () => undoBlockWork(p.id)
    });
  } catch (err) {
    showToast(err.message || '操作失败，请稍后重试', undefined, 'err');
  } finally {
    btn.disabled = false;
  }
}

// 就地把卡片/列表行摘掉，不整页重载——否则已加载的分页和滚动位置都会丢
function removeWorkFromList(id) {
  let removed = 0;
  document.querySelectorAll(`.card[data-id="${id}"], .work-row[data-id="${id}"]`).forEach(el => {
    el.remove();
    removed++;
  });
  if (!removed) return;
  const cnt = $('workCount');
  const cur = parseInt((cnt.textContent.match(/\d+/) || [0])[0], 10) || 0;
  if (cur > 0) cnt.textContent = `共 ${cur - removed} 件`;
  const empty = $('empty');
  // 广告格（.ad-cell）常驻 gallery，不是作品；不排除它的话屏蔽掉最后一件也不会显示空状态
  if (empty && !galleryCells(gallery).length) empty.style.display = 'block';
}

// 编辑保存后只换掉列表里的那卡，不重拉整页——否则首页会被清空重画、滚动位置钳回顶部，
// 站长在首页中间改一件作品，关掉弹窗就被甩回页首，看着像页面重载了一次。
// 只认首页 #gallery 和作者主页 #authorGallery（卡片 / 列表行都是 cardHtml、listHtml 渲的）；
// 榜单行（.rk-row）按名次和热度分渲染，就地换会丢掉名次和分数，留给下次自然刷新。
// 返回换到了几张，0 表示当前页面没有这张卡。
function patchWorkInList(w) {
  if (!w || !w.id) return 0;
  const id = CSS.escape(String(w.id));
  let hit = 0;
  ['#gallery', '#authorGallery'].forEach(sel => {
    const box = document.querySelector(sel);
    if (!box) return;
    box.querySelectorAll(`.card[data-id="${id}"], .work-row[data-id="${id}"]`).forEach(el => {
      const isRow = el.classList.contains('work-row');
      // 「打开过」角标是渲染时才挂的（作品数据里没有），换卡时原地读出来再贴回去
      const preserveOpened = !!el.querySelector('.wander-re, .row-re');
      const inHomeList = !!el.closest('#gallery');
      const wasRevisit = state.sort === 'wander' && preserveOpened;
      // 2026-12-17：榜单名次角标同理，是 /api/discover 才算出来的字段，编辑返回的 w 没带，旧卡那枚原样搬过来
      const oldRank = el.querySelector('.wander-rank, .row-rank');
      // 作者主页的作品卡带操作行：编辑保存 / 上下架后就地换卡时，操作行要跟回去（首页 #gallery 不带）
      const ownerTools = !isRow && !!w.owned && !!el.closest('#authorGallery');
      const raw = isRow ? listHtml(w) : cardHtml(w, ownerTools ? { ownerTools: true } : {});
      const tpl = document.createElement('div');
      tpl.innerHTML = decorateWanderCard(raw, w, isRow, wasRevisit);
      if (oldRank && !tpl.querySelector('.wander-rank, .row-rank')) {
        const anchor = tpl.querySelector(isRow ? '.row-title' : '.card-img-wrap');
        if (anchor) anchor.insertBefore(oldRank.cloneNode(true), anchor.firstChild);
      }
      const fresh = tpl.firstElementChild;
      if (!fresh) return;
      el.replaceWith(fresh);
      if (preserveOpened && inHomeList && (state.sort === 'latest' || state.sort === 'hot')) paintOpenedBadge(fresh);
      bindCardNode(fresh);   // 只绑新节点：整批重绑会让收藏按钮一次点出两次请求
      hit++;
    });
    if (hit) revealCards(box);   // revealCards 只标记还没挂过 .rv 的节点，对老卡无副作用
  });
  return hit;
}

async function undoBlockWork(id) {
  try {
    const res = await fetch(`/api/works/${encodeURIComponent(id)}/block`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on: false })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || '恢复失败');
    state.blocked = Array.isArray(data.blocked) ? data.blocked : state.blocked;
    renderAuthBox();
    showToast('已恢复显示', undefined, 'ok');
    // 撤销要把刚摘掉的卡片放回来，重新拉一遍当前列表最省事
    if (zmPath().startsWith('/w/')) route();
    else loadWorks(true);
  } catch (err) {
    showToast(err.message || '恢复失败，去「屏蔽管理」里试试', undefined, 'err');
  }
}

// 列表顶部那条「已隐藏 N 件」已去掉：列表保持干净，入口统一放「我的主页 → 屏蔽管理」

// ---------- 数据加载 ----------
// 场景表：服务端已经把「哪些场景有作品、各多少件」算好了（判定规则在 server.js 的 sceneKeysOf），
// 前端只负责展示和传参，不在本地再抄一份归类规则——两边各写一套迟早会对不上。
async function loadScenes() {
  try {
    const list = await (await fetch('/api/scene-meta', { cache: 'no-store' })).json();
    SCENES = Array.isArray(list) ? list : [];
  } catch { SCENES = []; }
  // 选中的场景没了（后台改了配置/作品下线）：退回全部，别让下拉里挂着一个筛不出东西的空项
  if (state.scene !== '全部' && !SCENES.some(s => s.key === state.scene)) state.scene = '全部';
}
function sceneNameOf(key) {
  const s = SCENES.find(x => x.key === key);
  return s ? s.name : '全部场景';
}

async function loadCategories() {
  try {
    const res = await fetch('/api/categories');
    CATEGORIES = await res.json();
  } catch {
    CATEGORIES = ['全部', '效率工具', '生活助手', '内容创作', '学习教育', '娱乐游戏', '开发工具'];
  }
  if (!CATEGORIES.includes(state.category)) state.category = '全部';
  // 榜单的分类筛选跟分类表对齐：URL 带来的旧分类/已删除的分类不保留，免得下拉里挂着一个空选项
  if (rankState.cat !== '全部' && !CATEGORIES.includes(rankState.cat)) rankState.cat = '全部';
  if (renderCatPickerFn) renderCatPickerFn(); // 表单里的分类胶囊同步刷新
  // 统计各形态/分类的作品数，筛选下拉选项后面带数字
  // 2026-12-23 首屏提速：计数接口不再 await（实测要 0.5~1s，且和首屏列表请求撞在同一刻）。
  // 先按现有数字把筛选条画出来，计数回来后再 renderFilters() 补一次数字即可。
  loadFilterCounts();
  await loadScenes();   // 场景选项与计数（失败就是空数组：筛选条少一项，其余照常）
  renderFilters();
  if (zmPath() === '/rank' && !isH5View()) {   // 榜单下拉的数字与图标/选项补齐
    renderRankTypePanel();
    renderRankCatPanel();
  }
  renderCategorySelect();
}

// 筛选条计数（形态/分类/开源/总数）。独立出来是为了让它不挡 loadCategories 的主流程，见上面。
async function loadFilterCounts() {
  try {
    // 服务端直接数好（2026-11-15）：原来这里拉 /api/works?pageSize=all 自己数，
    // 全站 150 件约 85KB，跟首屏卡片抢带宽、还排在 app.js 启动之后——首屏白等 0.4 秒。
    // 现在一个 200 字节的包，口径与 /api/works 同一个 publicWorks（数字照样对得上）。
    const d = await (await fetch('/api/filter-counts')).json();
    typeCounts = d.types || {};
    catCounts = d.cats || {};
    osCounts = d.os && typeof d.os === 'object' ? d.os : { open: 0, closed: 0 };
    totalWorks = Number(d.total) || 0;
    renderFilters();
    if (zmPath() === '/rank' && !isH5View()) {
      renderRankTypePanel();
      renderRankCatPanel();
    }
    renderCategorySelect();
  } catch { /* 统计失败不影响筛选 */ }
}

async function loadTools() {
  try { state.tools = await (await fetch('/api/tools')).json(); } catch { state.tools = []; }
}

// ---------- 广告位 ----------
// 页面上有 5 个固定的空位（data-ad-slot），内容全部来自后台「广告位」。
// 同一位置挂多支广告时：详情页 / 榜单页顶部每次随机挑一条展示（各家机会均等），
// 其余位置轮流播放或并列显示；一个都没有就保持隐藏，不留白。
const AD_ROTATE_MS = 7000;
// 页脚「广告位招租」占位卡：只在广告位没卖满时补位。2026-11-12 站长口径改成「对外招商别摆在正常用户眼前」，
// 这条卡默认关（关掉后没卖满就是普通留白，页脚广告位照样渲染真实投放的广告）。
// 要恢复就把这里改成 true——两处调用点都读这个开关，不用改别处代码。
const AD_RENT_CARD = false;
let ADS = [];
const adSeen = new Set();   // 本次浏览已上报过曝光的广告 id
let adObserver = null;

// 访客可以关掉不想看的广告：只记在本地，不影响后台统计。
// 按「内容指纹」记而不是只记 id——后台改了这条广告的文案/图片，就算新内容，会重新出现。
const AD_CLOSED_KEY = 'dm_ads_closed';
const AD_CLOSED_TTL = 90 * 24 * 3600e3;   // 90 天后自动过期，免得永久看不见
let adClosedMem = null;                   // localStorage 不可用时的兜底

// ---- 招商位的曝光频控（2026-11-09）----
// 只作用于「内容看完之后」的两个位次：首页作品列表底部、全站页脚上方。
// 首页顶部 / 首页第一格 / 详情 / 榜单 这四个位是作者用灯火买的曝光，
// 绝对不能在这里限流——少给一次曝光就是少交付一次，属于违约。所以那些槽位一律不受这个闸门影响。
// 规则：游客第 3 次到访（按天算，同一天刷新不算新到访）才第一次看到；每人每天最多 1 次。
// 页脚 footer 位不同：站长口径「反正在页脚」，对所有人（含游客）都展示，只做一个防刷上限——
// 默认一天 5 次，超过当天不再出；具体数字以后台「广告位」页的设置为准（data/ad-gate.json）。
// 设成 0 = 不限制，等于每次都出。
const AD_GATE_SLOTS = ['home-bottom', 'footer'];
const AD_GATE_KEY = 'dm_adgate';
const AD_GATE_GUEST_DAYS = 3;   // 游客累计到访满 3 天
let AD_GATE_DAILY = { 'home-bottom': 1, footer: 5 };   // 每天最多展示次数，按槽位分开记；会被 /api/ads 的 gate 覆盖
// 2026-12-01 投放位重设计：rank 大槽拆成四个语义位后的各面同屏条数
// （后台「广告位」页可配，/api/ads 的 display 下发，2026-11-16 起）：
// 2026-12-26 站长定：rankTop（星梦榜页头通栏）撤掉，后台配置与榜单页头渲染一并下线。
// rankSide = 星梦榜右栏竖排 / barSide = 酒馆右栏竖排 /
// crSide = 造梦者书架右栏竖排 / topicsSide = 合集页右栏竖排（12-24 新位）/ barPostSide = 酒馆帖子页右栏竖排（12-01 新位）；拿不到就用这组默认值
let AD_DISPLAY = { rankSide: 3, barSide: 2, crSide: 3, topicsSide: 2, detailSide: 3, barPostSide: 2 };
// 老 rank 合并单通配的面（与 server.js 的 LEGACY_RANK_SURFACES 同一口径）：
// 老单数据不迁移，渲染到这三个面时任一面都把它纳入自己的池子，价值口径与拆分前一致。
const LEGACY_RANK_SURFACES = ['rank-side', 'bar-side', 'cr-side'];
// 随机位（2026-12-02）覆盖的五个网页端面，与 server.js 的 RANDOM_WEB_SURFACES 同口径。
// 站长同日二次收紧：一次展示只落五个面中的一个，不是五面同时铺。落点由服务端每次下发抽好，
// 随广告带 randomLanding 字段过来；前端只认它，同一份数据里这张卡只进一个槽位池子。
// 2026-12-07 随机面从五个扩到六个：并入每日之星右栏自荐位（stars-promo，SSR 页自己消费落点）
// 2026-12-24 再扩到七个：新开的合集页右栏 topics-side（2 盏档）同样进随机落点池
const RANDOM_WEB_SURFACES = ['detail', 'rank-side', 'bar-side', 'cr-side', 'topics-side', 'bar-post', 'stars-promo'];
// 一条广告是否属于某个展示面：精确 key 命中，或老 rank 命中通配面，或随机位命中本次落点。
function adMatchesSlot(a, slot) {
  if (!a) return false;
  if (a.slot === slot) return true;
  if (a.slot === 'rank' && LEGACY_RANK_SURFACES.indexOf(slot) !== -1) return true;
  if (a.slot === 'random-web') {
    // 新服务端带 randomLanding：只认落点面。老服务端（未发新版）没这个字段，
    // 退回五面通配以免线上旧数据把随机位整块抹掉；新版上线后这段兜底自然走不到。
    if (!a.randomLanding) return RANDOM_WEB_SURFACES.indexOf(slot) !== -1;
    return a.randomLanding === slot;
  }
  return false;
}
// 多人随机轮展的「竖排」位（沿用旧 rank 渲染分支）：含拆分后的三个右栏面 + 新位 bar-post + 合集右栏 topics-side。
// 2026-12-26 站长定：rank-top 页头通栏已撤，不再进轮展池。
const AD_RAIL_SLOTS = ['rank-side', 'bar-side', 'cr-side', 'topics-side', 'bar-post'];
// 右栏竖排位的条数配置键（/api/ads display 下发）
const AD_RAIL_DISPLAY_KEY = { 'rank-side': 'rankSide', 'bar-side': 'barSide', 'cr-side': 'crSide', 'topics-side': 'topicsSide', 'bar-post': 'barPostSide' };
// 投放者本机自验证（myAdPreview）适用的位：随机轮展位 + 一行位（12-01 起不再只限旧 rank）
const AD_PREVIEW_SLOTS = AD_RAIL_SLOTS.concat(['discover-line']);
const AD_GATE_GUEST_ONLY = ['home-bottom'];              // 只有这些位对游客设「到访满 3 天」门槛

function adGatePass(slot) {
  if (!AD_GATE_SLOTS.includes(slot)) return true;
  try {
    const today = new Date().toISOString().slice(0, 10);
    const s = JSON.parse(localStorage.getItem(AD_GATE_KEY) || '{}');
    const days = s.days || (s.days = {});
    const shown = s.shown || (s.shown = {});
    days[today] = 1;
    // 只留最近 60 天的到访记录，别让这个键无限长
    Object.keys(days).forEach(k => {
      if (k !== today && (new Date(today) - new Date(k)) > 60 * 864e5) delete days[k];
    });
    localStorage.setItem(AD_GATE_KEY, JSON.stringify(s));
    if ((s.closedUntil || 0) > Date.now()) return false;              // 用户明确不想看广告
    // 计数按「槽位+日期」分开存，页脚刷 5 次不会把首页底部的额度吃掉
    const key = slot + ':' + today;
    const cap = AD_GATE_DAILY[slot];
    // 后台把它设成 0 = 不限制，每次都出
    if (typeof cap === 'number' && cap > 0 && (shown[key] || 0) >= cap) return false;
    if (AD_GATE_GUEST_ONLY.includes(slot) && !state.user &&
        Object.keys(days).length < AD_GATE_GUEST_DAYS) return false;   // 游客头两次只给内容
    shown[key] = (shown[key] || 0) + 1;
    localStorage.setItem(AD_GATE_KEY, JSON.stringify(s));
    return true;
  } catch (e) {
    return true;   // localStorage 存不了（隐私模式）就照常展示，别把位置变成永久空
  }
}

function adFingerprint(a) {
  const s = [a.title, a.desc, a.url, a.image, a.cta].join('|');
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

function adClosedMap() {
  let raw = null;
  try { raw = JSON.parse(localStorage.getItem(AD_CLOSED_KEY) || '{}'); }
  catch (e) { raw = adClosedMem; }
  if (!raw || typeof raw !== 'object') raw = {};
  const now = Date.now();
  Object.keys(raw).forEach(k => {
    if (!raw[k] || now - (raw[k].ts || 0) > AD_CLOSED_TTL) delete raw[k];
  });
  return raw;
}

function saveAdClosed(map) {
  try { localStorage.setItem(AD_CLOSED_KEY, JSON.stringify(map)); }
  catch (e) { adClosedMem = map; }   // 隐私模式等写入失败，退回内存
}

function isAdClosed(a, map) {
  const rec = map[a.id];
  return !!rec && rec.fp === adFingerprint(a);
}

// ---------- 点击包频控：点过一次的作品推荐，本机不再推（2026-11-11） ----------
// 只对「纯点击包」的灯火兑换位生效（服务端 publicAd 标了 clickBased）：
// 点开过作品的人不需要再看这条广告，额度自动留给没看过的新访客。
// 曝光包不受影响——看一眼就走不该终结一条广告的投放；曝光侧的频控已上移服务端（每访客每天 3 次 / 代投每 IP 7 次）。
// 记录在本机 localStorage（与「不想看」同一套机制），不按服务端 IP 累计——
// 公司/校园共享出口 IP 会把一群人误伤成一「个人」。180 天滚动过期，
// 后台改了广告内容（指纹变了）也重新给机会。
const AD_CLICKED_KEY = 'dm_ads_clicked';
const AD_CLICKED_TTL = 180 * 24 * 3600e3;
let adClickedMem = null;                  // localStorage 不可用时的兜底
function adClickedMap() {
  let raw = null;
  try { raw = JSON.parse(localStorage.getItem(AD_CLICKED_KEY) || '{}'); }
  catch (e) { raw = adClickedMem; }
  if (!raw || typeof raw !== 'object') raw = {};
  const now = Date.now();
  Object.keys(raw).forEach(k => {
    if (!raw[k] || now - (raw[k].ts || 0) > AD_CLICKED_TTL) delete raw[k];
  });
  return raw;
}
function saveAdClicked(map) {
  try { localStorage.setItem(AD_CLICKED_KEY, JSON.stringify(map)); }
  catch (e) { adClickedMem = map; }
}
function isAdClickDone(a, map) {
  const rec = map[a.id];
  return !!rec && rec.fp === adFingerprint(a);
}
// 点击时记录：只记 clickBased 的兑换位
function markAdClicked(a) {
  if (!a || !a.clickBased) return;
  const map = adClickedMap();
  map[a.id] = { fp: adFingerprint(a), ts: Date.now() };
  saveAdClicked(map);
}

function closeAd(id) {
  const a = ADS.find(x => x.id === id);
  if (!a) return;
  const map = adClosedMap();
  map[id] = { fp: adFingerprint(a), ts: Date.now() };
  saveAdClosed(map);
  // 关了什么告诉服务端一声：后台统计「多少人不想看这条」（本地照旧记 90 天不再出现）
  adTrack(id, 'close');
  // 榜单页同一槽位有两个容器（页头通栏 + 宽屏右栏），关广告要两处都重渲染（各容器的 _adOpts 自己恢复）。
  // 2026-12-01 rank 拆分后：老 rank 单在四个面通配，关掉它要把四个面都重渲染；新位各渲染各的。
  document.querySelectorAll(`[data-ad-slot="${a.slot}"]`).forEach(el => renderAdSlot(el, a.slot));
  if (a.slot === 'rank') {
    LEGACY_RANK_SURFACES.forEach(k => {
      document.querySelectorAll(`[data-ad-slot="${k}"]`).forEach(el => renderAdSlot(el, k));
    });
  }
  // 首页第一格不是 .ad-slot 容器，是插进作品列表的一张原生卡：单独重挂。
  // 顺手按新的 pageSize 把作品补满这一格（listPromoAd 从此会返回 null，多拉一件作品）。
  if (a.slot === 'list-first') {
    // 关掉这条后还有剩余：原地重挂，从剩下的里随机挑一条补上；彻底空了才按新的 pageSize 重拉作品补满这一格
    if (state.page === 1 && isPlainListView() && !listPromoAds().length) loadWorks(true);
    else { mountListPromo(); mountToolCards(); }
  }
  // 发现页第一格同口径：插进发现页网格的原生卡，关掉后原地重挂（没有就拔掉，网格自然补齐）
  if (a.slot === 'discover-first') mountDiscoverPromo();
  // 一盏位：叉掉后从剩下的里再随机挑一条，仍然落在第二排（位置可能换一格）
  if (a.slot === 'discover-lamp') mountDiscoverLamp();
  // 2026-12-15：作者主页右栏两条广告（log-top / log-bottom）被关掉后，右栏可能该跟着收起或缩内容
  if (a.slot === 'log-top' || a.slot === 'log-bottom') {
    if (typeof syncAuthorRailAds === 'function') syncAuthorRailAds();
  }
  showToast('已关闭这条广告，之后不再显示');
}

// ---------- 展示频控已上移到服务端（2026-11-22 站长定） ----------
// 旧的「本机 7 天看 3 次就不再显示」(localStorage dm_promo_views) 已废除。
// 新规则由服务端按自然日 + 访客身份权威计数并在下发时剔除：
//   · 用户自己投的推广：同一访客每天最多 3 次（登录按账号 / 未登录按 vid / 兜底 IP）；
//   · 站长代投：同一 IP 每天最多 7 次。
// 前端只负责渲染下发的列表，不再自己记「看过几次」，也不再做隐藏拦截。

let adsReady = null;   // 广告数据的首拉 Promise：loadWorks 第 1 页要等它，pageSize 才能把推荐卡那格算进去
function ensureAds() {
  if (!adsReady) adsReady = loadAds();
  return adsReady;
}

// 直出的广告数据只用一次：之后（refresh / 跨标签页）照旧走 /api/ads 校正
let bootAdsUsed = false;
function applyAdsData(data) {
  ADS = Array.isArray(data && data.ads) ? data.ads : [];
  // 2026-12-15 作品快照去重还原：服务端把同一作品的多份 work 快照抽成 works 字典，
  // 广告条目只留 workId。这里按 workId 还原回 a.work，渲染/埋点逻辑一律不变。
  // 兼容老缓存：没有 works 字典时 a.work 本来就还在，跳过即可。
  if (data && data.works && typeof data.works === 'object') {
    for (const a of ADS) {
      if (!a.work && a.workId && data.works[a.workId]) a.work = data.works[a.workId];
    }
  }
  // 频控次数由后台配置（后台「广告位」页可改），拿不到就用默认值
  if (data && data.gate && typeof data.gate === 'object') {
    Object.keys(AD_GATE_DAILY).forEach(k => {
      const v = Number(data.gate[k]);
      if (Number.isFinite(v) && v >= 0) AD_GATE_DAILY[k] = v;
    });
  }
  if (data && data.display && typeof data.display === 'object') {
    Object.keys(AD_DISPLAY).forEach(k => {
      const v = Math.round(Number(data.display[k]));
      if (v >= 1) AD_DISPLAY[k] = v;
    });
  }
}
async function loadAds() {
  // 首页直出了广告数据（见 index.html 的 #dm-boot）：首屏不用等这一趟——
  // 第 1 页取多少张取决于「第一格有没有推荐卡」，等接口回来才发取卡请求＝白等一个 RTT
  if (!bootAdsUsed && BOOT && BOOT.ads && Array.isArray(BOOT.ads.ads)) {
    bootAdsUsed = true;
    applyAdsData(BOOT.ads);
  } else {
    try {
      // 带上本机访客 ID：服务端据此做「每访客每天 3 次 / 代投每 IP 7 次」的展示频控，
      // 不带的话未登录访客只能按出口 IP 算，共享网络下几个人会互相挤占额度。
      applyAdsData(await (await fetch('/api/ads?vid=' + encodeURIComponent(visitorId()))).json());
    } catch { ADS = []; }
  }
  renderAllAdSlots();
  mountSpotlight();   // 梦友推荐·点亮一天：首页右栏区块，数据回来后从广告池筛 spotlight 渲染紧凑作品条
  mountListPromo();   // 第一格宣传卡跟着广告数据一起刷新
  mountDiscoverPromo();   // 发现页第一格同理（人在发现页刷新广告数据时重插）
  mountDiscoverLamp();    // 一盏同理：广告数据晚于网格首绘时必须补挂，否则直接进 /discover 看不到
  mountToolCards();   // 工具卡同理：广告数据回来时列表可能已重挂过一次
  scheduleAdspotSpotlight();   // 投放效果「查看效果」落地：数据到齐后再圈出该位在投的广告
}

// ---------- 投放效果「查看效果」：落地页按 ?adspot=<slot> 圈出该位在投的广告 ----------
// 从 /promote 效果榜底部点进来，新标签页带 slot 参数；这里把这一位当前真正展示的广告卡
// 描红并滚动定位，让投放者一眼看到自己的作品落在哪儿。幂等：重绘后重跑不会叠标记。
// 延时补跑几次是因为 route() 早于 ensureAds()：详情/榜单的槽位可能先渲染空、广告回来才填。
let adspotSpotlightTimers = [];
let adspotToastDone = false;   // 延时补跑几次，但提示只弹一次
// 看效果落地页：站头横幅空位时的演示横幅（2026-12-21 站长）
// 只在带 ?adspot=top-banner 且这个位真的空着（页面没有 #zmTopBanner）时显示，
// 让投放者预览「投放后作品卡片长什么样」。正常访客不带参数，永远看不到。
// 纯展示：不挂 data-ad、不触发任何计费埋点、不写 localStorage 关闭态。
function injectAdspotDemoBanner() {
  if (document.getElementById('zmTopBanner') || document.getElementById('zmTopBannerDemo')) return;
  var header = document.querySelector('header.site-header');
  if (!header || header.parentNode !== document.body) return;   // 首页才有这个站头，别的页不硬塞
  var css = [
    '#zmTopBannerDemo{position:relative;z-index:11;background:linear-gradient(100deg,color-mix(in srgb,var(--primary) 9%,var(--card,#fff)),color-mix(in srgb,var(--primary) 20%,var(--card,#fff)) 50%,color-mix(in srgb,var(--primary) 9%,var(--card,#fff)));border-bottom:1px solid color-mix(in srgb,var(--primary) 24%,var(--border,#e6e6f0));animation:zm-tb-in .38s ease both}',
    '#zmTopBannerDemo .zm-tb-inner{display:flex;align-items:center;gap:12px;max-width:1400px;margin:0 auto;min-height:44px;padding:6px 20px}',
    '#zmTopBannerDemo .zm-tb-cover{flex:0 0 auto;width:32px;height:32px;border-radius:8px;background:linear-gradient(135deg,#5b5bd6,#8b5bd6);color:#fff;font-size:11px;font-weight:700;display:flex;align-items:center;justify-content:center}',
    '#zmTopBannerDemo .zm-tb-badge{flex:0 0 auto;background:#e11d48;color:#fff;font-size:12px;font-weight:700;line-height:1;padding:6px 10px;border-radius:999px;white-space:nowrap}',
    '#zmTopBannerDemo .zm-tb-main{flex:1 1 auto;min-width:0;display:flex;align-items:center;gap:10px;flex-wrap:wrap}',
    '#zmTopBannerDemo .zm-tb-title{flex:0 0 auto;font-size:14px;color:var(--text,#2a2a35)}',
    '#zmTopBannerDemo .zm-tb-text{flex:1 1 240px;min-width:0;font-size:13px;color:var(--muted,#6b6b7b)}',
    '#zmTopBannerDemo .zm-tb-cta{flex:0 0 auto;display:inline-flex;align-items:center;gap:5px;background:var(--primary,#5b5bd6);color:#fff;text-decoration:none;font-size:13px;font-weight:600;line-height:1;padding:8px 14px;border-radius:999px;white-space:nowrap}',
    '#zmTopBannerDemo .zm-tb-cta:hover{opacity:.86}',
    '@keyframes zm-tb-in{from{opacity:0;transform:translateY(-8px)}to{opacity:1;transform:none}}',
    '@media(max-width:720px){#zmTopBannerDemo .zm-tb-inner{padding:6px 14px;gap:8px}#zmTopBannerDemo .zm-tb-text{display:none}}'
  ].join('');
  var style = document.createElement('style');
  style.id = 'zmTbDemoStyle';
  style.textContent = css;
  document.head.appendChild(style);
  var bar = document.createElement('div');
  bar.id = 'zmTopBannerDemo';
  bar.className = 'zm-tb';
  bar.setAttribute('role', 'region');
  bar.setAttribute('aria-label', '站头横幅演示');
  bar.innerHTML = '<div class="zm-tb-inner">' +
    '<span class="zm-tb-cover" aria-hidden="true">示例</span>' +
    '<span class="zm-tb-badge">演示 · 作者自荐</span>' +
    '<div class="zm-tb-main"><strong class="zm-tb-title">示例作品标题</strong>' +
    '<span class="zm-tb-text">这是演示效果：投放后你的作品卡片会出现在这里，全站每页可见。</span></div>' +
    '<a class="zm-tb-cta" href="/promote">去看看<span aria-hidden="true">→</span></a>' +
    '</div>';
  header.parentNode.insertBefore(bar, header);
}
function scheduleAdspotSpotlight() {
  if (!new URLSearchParams(location.search).get('adspot')) return;
  adspotSpotlightTimers.forEach(clearTimeout);
  adspotSpotlightTimers = [120, 600, 1500].map(ms => setTimeout(() => applyAdspotSpotlight(), ms));
  applyAdspotSpotlight();
}
function applyAdspotSpotlight() {
  const slot = (new URLSearchParams(location.search).get('adspot') || '').trim();
  if (!slot) return;
  // 先清掉上一次的圈（重绘后 DOM 换新节点，旧标记随节点没了；同一节点重跑要去旧标）
  // 角标挂在 .ad-card-wrap 上（.ad-card 自带 overflow:hidden，挂在卡里会被裁掉）
  document.querySelectorAll('.adspot-hl').forEach(el => el.classList.remove('adspot-hl'));
  document.querySelectorAll('.adspot-flag').forEach(el => el.remove());
  const hits = [];
  document.querySelectorAll('[data-ad]').forEach(el => {
    const a = ADS.find(x => x.id === el.dataset.ad);
    if (!a || !adMatchesSlot(a, slot)) return;
    if (el.offsetParent === null) return;   // 隐藏视图里的节点不算，别圈到别的页去
    hits.push(el);
  });
  if (!hits.length) {
    // 2026-12-09 站头横幅位：SSR 直出的通栏，空池时显示的是站内公告、也没有可圈的容器；
    // 直接给一句提示并滚到页顶，别让点击「看效果」的人以为点坏了。
    if (slot === 'top-banner') {
      try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (_) { window.scrollTo(0, 0); }
      // 空位时给一条演示横幅，让投放者看到这个位投放后的样子（2026-12-21 站长）
      injectAdspotDemoBanner();
      if (!adspotToastDone) { adspotToastDone = true; showToast('站头横幅位当前没有在投的作品，上方是效果演示'); }
      return;
    }
    // 2026-12-21 站长：梦友推荐放开后「看效果」也走这里。它没有 data-ad-slot 容器（区块是 #spotlightSection，
    // 里面补位条不带 data-ad），空投时退到圈整块梦友推荐区，免得点下去没任何反应。
    if (slot === 'spotlight') {
      const sec = document.getElementById('spotlightSection');
      if (sec && sec.offsetParent !== null) {
        sec.classList.add('adspot-hl', 'is-empty');
        const tip = document.createElement('span');
        tip.className = 'adspot-flag';
        tip.textContent = '这一位当前没有在投的作品，下面是补位展示';
        sec.appendChild(tip);
        try { sec.scrollIntoView({ block: 'center' }); } catch (_) {}
        if (!adspotToastDone) { adspotToastDone = true; showToast('梦友推荐位当前没有在投的作品，红框是这一位所在位置'); }
      }
      return;
    }
    // 这一位当前没在投（或未下发）：退而圈住槽位容器本身，并在里面说明，别让人以为点坏了。
    // 2026-12-03 页脚徽章位空池时容器 display:none（renderAdSlot 刻意隐藏，免得页脚摆「此位待售」），
    // 投放前来看效果的恰恰是这种空位——这里临时显形再圈，直接改 style 不改广告逻辑，带 ?adspot= 的落地页才走。
    const box = document.querySelector(`[data-ad-slot="${slot}"]`);
    // 其它位保持原口径：隐藏视图里的节点不圈（别圈到别的页去）；页脚徽章空位特意放行
    if (box && (box.offsetParent !== null || slot === 'footer-badge')) {
      if (slot === 'footer-badge' && box.offsetParent === null) {
        // 清掉上次渲染留下的广告卡 DOM（有广告时才会填，空池时只是隐藏没删），
        // 否则临时显形会把一条已经不在投的旧广告露出来
        box.innerHTML = '';
        box.style.display = 'flex';
      }
      box.classList.add('adspot-hl', 'is-empty');
      const tip = document.createElement('span');
      tip.className = 'adspot-flag';
      tip.textContent = '这一位当前没有在投的作品';
      box.appendChild(tip);
      try { box.scrollIntoView({ block: 'center' }); } catch (_) {}
    }
    return;
  }
  hits.forEach(el => {
    el.classList.add('adspot-hl');
    const flag = document.createElement('span');
    flag.className = 'adspot-flag';
    flag.textContent = '你投的位子在这里';
    // 卡片本体 overflow:hidden（标题省略号要裁），角标挂外层 wrap 才露得出来
    const host = el.closest('.ad-card-wrap') || el.parentElement || el;
    host.appendChild(flag);
  });
  try { hits[0].scrollIntoView({ block: 'center' }); } catch (_) { hits[0].scrollIntoView(); }
  if (!adspotToastDone) {
    adspotToastDone = true;
    showToast(hits.length > 1 ? `红框里是这一位正在投的 ${hits.length} 件作品` : '红框里就是这一位正在投的作品');
  }
}

function adHtml(a, opts) {
  // 两种形式：图文（图片铺底的大横幅）｜纯文字（浅色卡片，不发图片请求）。
  // 推荐位（灯火兑换的自荐位）不再单独做一套白底小条：站内推荐和外链推荐并排时
  // 一浅一深像两个东西（2026-11-10 用户拍板统一）。现在两者都走横幅，
  // 只有徽标颜色（推荐=暖色 / 广告=白）和 CTA 文案（看看这个作品 / 打开链接）不同。
  const isText = a.kind === 'text';
  const hasImg = !isText && a.image;
  // compact = 半宽并排时用（标题一行、描述铺满第二行），见 style.css 的 .ad-compact
  const compact = !!(opts && opts.compact);
  // 2026-12-26 站长：侧栏「梦友自荐作品」提点击率——每条带作品首图 + icon 徽记，
  // 没图就补首字/星标兜底，不出现空框；只在 promoCard 模式渲染，其它投放位完全不受影响。
  const promoCard = !!(opts && opts.promoCard);
  // 2026-12-21 站长：跳转链接可以不填（节日祝福 / 站内公告这类纯展示卡）——
  // 没链接就渲染成 <div>：不出按钮、不跳转、不记点击，曝光照常走 data-ad 埋点。
  const noLink = !String(a.url || '').trim();
  // 页脚徽章位（2026-12-03 站长）：改成左侧方形作品图标，不再用铺底淡纹。
  // 图标仍落在 .ad-card 这个 <a> 里，点击照常走原来的曝光/点击计费链路。
  const footerIcon = !!(opts && opts.footerIcon);
  // 2026-12-26 事故修复：promoCard 模式不再输出铺底大图 .ad-bg，也不加 has-img 类。
  // 自荐卡已用 48px 首图（.ad-thumb）表达封面，.ad-bg（/t/1200/ 原比例大图）+ has-img 的
  // 白渐变遮罩 ::after 原本靠 style.css 里 :has(> .ad-join) 的隐藏规则兜着；那条规则一旦没命中
  // （旧 CSS 缓存 / 规则被覆盖），大图就按原比例把整张卡片撑爆。这里从源头不渲染，永绝后患。
  const img = hasImg && !footerIcon && !promoCard
    ? `<img class="ad-bg" src="${escapeHtml(imgUrl(a.image, 1200))}" alt="" loading="lazy" />`
    : '';
  const iconHtml = footerIcon
    ? (hasImg
      ? `<img class="ad-icon" src="${escapeHtml(imgUrl(a.image, 400))}" alt="" loading="lazy" />`
      : `<span class="ad-icon ad-icon-empty">${escapeHtml((String(a.title || '').trim().slice(0, 1) || '作'))}</span>`)
    : '';
  const promoThumbHtml = promoCard ? (() => {
    const cover = a.image || (a.work && (a.work.thumb || a.work.image)) || '';
    const initial = escapeHtml(String(a.title || '').trim().slice(0, 1) || '作');
    const raw = cover.indexOf('/uploads/') === 0 ? cover : '';
    const err = raw ? ` onerror="this.onerror=null;this.removeAttribute('onerror');this.src='${escapeHtml(raw)}'"` : ' onerror="this.remove()"';
    // width/height 写死 48：CSS 在（width:100%/height:100%）时以 CSS 为准（窄屏 40px 也照旧），
    // 万一 CSS 缺失/被缓存成旧版，图片也只按 48px 渲染，不会还原成原图尺寸撑爆卡片。
    return `<span class="ad-thumb${cover ? '' : ' is-fallback'}" aria-hidden="true">${cover
      ? `<img src="${escapeHtml(imgUrl(cover, 400))}" alt="" width="48" height="48" decoding="async"${err} />`
      : ''}<span class="ad-thumb-char">${initial}</span><span class="ad-thumb-ico"><svg viewBox="0 0 16 16" focusable="false"><path d="M8 1.4l1.85 4.75L14.6 8l-4.75 1.85L8 14.6l-1.85-4.75L1.4 8l4.75-1.85z"/></svg></span></span>`;
  })() : '';
  // 2026-12-26 站长反馈：自荐卡简介只该是作品的一句话介绍（titleTag，20 字内）。
  // 旧单的 ad.desc 是下单时兜底截的 prompt 长文（可达 60 字带「…」），不是一句话；
  // 随广告下发的作品快照带 titleTag，自荐单优先用它覆盖展示文案（作者改一句话也实时同步），没有才退回 ad.desc。
  const promoDesc = (promoCard && a.work && String(a.work.titleTag || '').trim()) || a.desc || '';
  // 2026-12-26 站长二次反馈：梦友自荐作品行去掉「看看这个作品 →」按钮——整行（首图/标题/简介）都可点跳转，
  // 按钮多余且挤占简介宽度；简介本来只有二十来字，放开到完整展示不截断，行内留白同步放大。
  // 站内作品的推荐位（url = /w/xxx）不新开标签：点了原地弹详情、关掉回到原页面。
  // 原来一律 target=_blank 整页打开 /w/xxx，新标签里没有任何 history 来源，
  // 点 ✕ 只能走兜底回首页（2026-11-14 用户报「榜单页点上面那条推荐，关了跳首页」）。
  // href 保留 /w/xxx 给没 JS 的兜底，data-ad-work 交给下方全局捕获点击处理。
  const adWorkId = !a.extUrl && /^\/w\//.test(String(a.url || ''))
    ? (a.workId || decodeURIComponent(String(a.url).slice(3))) : '';
  const newTab = !adWorkId;
  // 自荐位必须露出作者署名（《互联网广告可识别性执法指南》第八条）：运营广告没有作者，留空不渲染。
  const adAuthor = a.source === 'redeem' ? (a.authorName || (a.work && a.work.authorName) || '') : '';
  // 2026-12-04 站长：页脚徽章位里的产品投放，角标写成「作者自荐」——比单写「自荐」更清楚，
  // 也和旁边 CakeGrowth 的「推广合作」眉标成套。其他位保持原「自荐 / 广告」口径不动。
  // 2026-12-10 站长：运营广告角标改后台可配（字段 badge），留空仍显示「广告」；
  // 自荐位（source=redeem）不看 badge，法规口径「自荐/作者自荐」不能动。
  const badgeText = a.source === 'redeem' ? (footerIcon ? '作者自荐' : '自荐') : (a.badge || '广告');
  // 有链接才是 <a>（target/rel 只给真跳转的卡）；无链接用 <div> 承载同样的外观
  const tag = noLink ? 'div' : 'a';
  const linkAttrs = noLink
    ? ''
    : ` href="${escapeHtml(a.url)}"${newTab ? ' target="_blank"' : ''} rel="noopener nofollow sponsored"`;
  return `<div class="ad-card-wrap">
    <${tag} class="ad-card${hasImg && !promoCard ? ' has-img' : ''}${isText ? ' ad-text-card' : ''}${compact ? ' ad-compact' : ''}${noLink ? ' ad-nolink' : ''}"${linkAttrs} data-ad="${escapeHtml(a.id)}"${adWorkId ? ` data-ad-work="${escapeHtml(adWorkId)}"` : ''}>
      ${img}
      <span class="ad-body">
        ${promoThumbHtml}${iconHtml}
        <span class="ad-badge${a.source === 'redeem' ? ' is-redeem' : ''}">${badgeText}</span>
        ${a.title ? `<b class="ad-title">${escapeHtml(a.title)}</b>` : ''}
        ${adAuthor ? `<span class="ad-author">作者 ${escapeHtml(adAuthor)}</span>` : ''}
        ${promoDesc ? `<span class="ad-desc">${escapeHtml(promoDesc)}</span>` : ''}
        ${noLink || promoCard ? '' : `<span class="ad-cta">${escapeHtml(String(a.cta || '了解更多').replace(/\s*[→↗]\s*$/, ''))} →</span>`}
      </span>
    </${tag}>
    <button class="ad-close" type="button" data-ad-close="${escapeHtml(a.id)}"
      aria-label="关闭这条广告" title="不想看，关掉">
      <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2 2l8 8M10 2l-8 8" /></svg>
    </button>
    ${adTipHtml(promoCard ? Object.assign({}, a, { desc: promoDesc }) : a)}
  </div>`;
}

// 悬停完整文案：标题/描述经常被省略号截断（页脚细行、榜单多列并排最狠），
// 每张卡都带一个完整内容的浮层；是否真的截断由 markTruncAds 实测溢出后打标记，
// 没截断的浮层永远不出现，不会把看得见的字再念一遍。
function adTipHtml(a) {
  const bits = [];
  if (a.title) bits.push(`<b>${escapeHtml(a.title)}</b>`);
  if (a.desc) bits.push(`<span>${escapeHtml(a.desc)}</span>`);
  return bits.length ? `<span class="ad-tip" aria-hidden="true">${bits.join('')}</span>` : '';
}

function markTruncAds(scope) {
  (scope || document).querySelectorAll('.ad-card-wrap').forEach(wrap => {
    const card = wrap.querySelector('.ad-card');
    if (!card) return;
    const clipped = Array.from(card.querySelectorAll('.ad-title, .ad-desc'))
      .some(t => t.scrollWidth > t.clientWidth + 1);
    if (!clipped) { delete wrap.dataset.trunc; delete wrap.dataset.edge; return; }
    wrap.dataset.trunc = '1';
    // 贴近视口右缘的卡（多列并排时常见）：浮层改从右缘对齐，避免探出屏幕
    const r = wrap.getBoundingClientRect();
    wrap.dataset.edge = (r.right + 500 > window.innerWidth) ? 'right' : 'left';
  });
}

// 页脚「广告位招租」卡：不是付费广告，是站方自留的库存位——不参与曝光/点击计费、没有关闭按钮。
// 点开直达招商页 /ads（四个位置的实样、档期、周价和首周试投价都写在那页），留资走那页的按钮。
// 2026-11-12 起默认不展示（AD_RENT_CARD=false）：页脚是全站每页都露出的位置，看见它的正常访客远多于广告主，
// 站长不想把「本站接广告」这件事摆到日常访客眼前。函数保留，恢复只需把开关打开。
// 文案刻意极短：这张卡和别的文字广告并排时只占 1/3 宽（约 380px），
// desc 那格到手只剩几十像素，写长了全被省略号吃掉，不如把话交给 CTA。
// 卡片自己不复述价格：价格唯一源是服务端 ADV_SLOTS，页脚多说一个数字就会和刊例打架。
function adRentHtml() {
  return `<div class="ad-card-wrap ad-rent-wrap">
    <a class="ad-card ad-text-card ad-rent" href="/ads"
      title="页脚这块位置还空着：按周起投，四个位置的实样、档期和周价都在「投放合作」页">
      <span class="ad-body">
        <span class="ad-badge is-rent">招租</span>
        <b class="ad-title">页脚这块位置还空着</b>
        <span class="ad-desc">按周起投</span>
        <span class="ad-cta">看价格 →</span>
      </span>
    </a>
  </div>`;
}

// 推荐位旁的「我也想推荐」小入口：看到别人的作品挂在这里，谁都可能想排队。
// 统一走 openRedeem()（直接跳独立页 /promote，未登录也能先看效果）；不做计费埋点，
// 这行小字不是广告，是给作者的邀请函。
function promoJoinHtml() {
  return `<div class="ad-join"><a href="/promote" data-join-promote
    title="用灯火给自己的作品换个推荐位">✦ 我也想推荐自己的作品 ›</a></div>`;
}

// 2026-12-24 站长：侧栏 2 盏档自荐位整张统一成「梦友自荐」卡片——卡头写一次「梦友自荐」，
// 行内不再每条前面都打「自荐」角标（整卡都是梦友自荐位，卡头替代逐行角标做广告可识别）。
// 只给套了侧栏卡片壳的位（详情/榜单/酒馆/创作者右栏的产品位）出卡头；
// 行内角标由 style.css 同批规则隐藏
// .ad-badge.is-redeem，运营广告的「广告」角标不受影响。
// 2026-12-26 站长：卡头改名「梦友自荐作品」，并重新设计整卡（浅色眉栏 + 星标 + 推荐位小签、
// 行内菱形作品标、胶囊按钮悬停态、卡脚入口按钮化）；/stars 的 SSR 页内样式同口径同步。
const AD_CARD_HEAD_SLOTS = /^(detail|rank-side|bar-side|cr-side|topics-side|bar-post)$/;
function adStackHeadHtml() {
  return `<div class="ad-stack-head"><span class="ad-stack-mark" aria-hidden="true"><svg viewBox="0 0 16 16" focusable="false"><path d="M8 1.4l1.85 4.75L14.6 8l-4.75 1.85L8 14.6l-1.85-4.75L1.4 8l4.75-1.85z"/></svg></span><span class="ad-stack-eyebrow">梦友自荐作品</span><span class="ad-stack-note">推荐位</span></div>`;
}

// 推荐位空着（一条可展示的内容都没有）时的「虚位以待」示例条：
// 明确标「示例」、虚线框，不冒充真推荐；点开同样跳 /promote。
// 和页脚「招租」卡同一思路——位置空着，读者和想投的人都不知道这里能投，
// 不如自己给自己招商；文案里用《你的作品》占位，看的都是「换成我的」的想象空间。
function promoDemoHtml() {
  return `<div class="ad-card-wrap ad-vacant-wrap">
    <a class="ad-card ad-text-card ad-vacant" href="/promote" data-join-promote
      title="用灯火给自己的作品换个推荐位">
      <span class="ad-body">
        <span class="ad-badge is-vacant">示例</span>
        <b class="ad-title">这条推荐位还空着</b>
        <span class="ad-desc">上线一件作品，用灯火就能把《你的作品》挂到这里</span>
        <span class="ad-cta">我也想推荐自己的作品 →</span>
      </span>
    </a>
  </div>`;
}

// 曝光埋点：真正滚到视野里（露出一半）并且是当前轮播到的那条，才计一次曝光；
// 同一次浏览里同一支广告只报一次（服务端按访客去重算 UV，每次上报算 1 个 PV）。
function adInView(el) {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < (window.innerHeight || 0);
}

function maybeReportAd(el) {
  if (!el || el.dataset.adSeen === '1') return;
  const slide = el.closest ? el.closest('.ad-slide') : null;
  if (slide && !slide.classList.contains('show')) return; // 轮播里还没轮到它，先不算
  if (!adInView(el)) return;
  el.dataset.adSeen = '1';
  const id = el.dataset.ad;
  if (!id || adSeen.has(id)) return;
  adSeen.add(id);
  adTrack(id, 'impression');
}

function observeAds(root) {
  if (!('IntersectionObserver' in window)) return;
  if (!adObserver) {
    adObserver = new IntersectionObserver(entries => {
      entries.forEach(en => { if (en.isIntersecting) maybeReportAd(en.target); });
    }, { threshold: 0.5 });
  }
  // 灯火自荐位渲染成正常作品卡后也带 data-ad（data-native-promo），一并纳入曝光埋点；
  // 2026-12-21：无链接公告卡是 <div class="ad-card">，同样按 data-ad 纳入曝光（点击委托只认 a.ad-card）
  root.querySelectorAll('.ad-card[data-ad], .promo-card[data-ad], .card[data-native-promo], .work-row[data-native-promo], .spotlight-item[data-native-promo]').forEach(el => adObserver.observe(el));
}

// 推荐小条的缩略图兜底处理器已随白底小条样式一起下线（2026-11-10 统一走图文横幅，
// 横幅的图挂掉由 .ad-bg 自身的深色底兜着，不会露出破图布局）

function sendBeaconSafe(url) {
  try {
    if (navigator.sendBeacon) { navigator.sendBeacon(url); return; }
    fetch(url, { method: 'POST', keepalive: true }).catch(() => {});
  } catch { /* 埋点失败不影响浏览 */ }
}

// 访客标识：广告计费认的「人」。
// 按 IP 认人的老口径在共享出口（公司 / 校园 / 运营商 CGNAT）下会把几千人并成一个人，
// 一天只扣 1 次曝光额度，投放者买的次数永远消耗不完；改成本机 ID 后一人一账。
// 同一个浏览器换网络也还是同一个访客（不会因为切 4G 重复扣投放者的灯火）。
const VID_KEY = 'dm_vid';
let vidMem = '';
// cookie 里那份 dm_vid：2026-12-23 起服务端首页直出「随便逛逛」靠它认人（server-src 的 homeWanderBoot），
// 直出的那一批才跟这个人自己取的是同一副牌。这里只读来对账，读不到返回空串。
function vidCookie() {
  try {
    const m = document.cookie.match(/(?:^|;\s*)dm_vid=([A-Za-z0-9_-]{8,40})/);
    return m ? m[1] : '';
  } catch (e) { return ''; }
}
function visitorId() {
  if (vidMem) return vidMem;
  try {
    let v = localStorage.getItem(VID_KEY) || '';
    const cv = vidCookie();
    if (!/^[A-Za-z0-9_-]{8,40}$/.test(v)) {
      if (cv) { v = cv; localStorage.setItem(VID_KEY, v); }   // 本机存储被清了但 cookie 还在：沿用同一个身份
      else {
        v = Date.now().toString(36) + Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 10);
        localStorage.setItem(VID_KEY, v);
      }
    }
    // 把本机标识镜像进 cookie（一年）：老用户 localStorage 里已有老值就沿用老值写入，不换身份；
    // 两边已一致时不再重复写。
    if (cv !== v) {
      try { document.cookie = VID_KEY + '=' + v + '; path=/; max-age=31536000; SameSite=Lax'; } catch (e2) {}
    }
    vidMem = v;
  } catch (e) {
    // 隐私模式等写不进存储：退化成内存 ID，本次浏览内仍按一个人算
    vidMem = 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  }
  return vidMem;
}

// ---------- 作品在各自然浏览位置的曝光 / 点击埋点（2026-12-10；推广位复用广告账）----------
// 只记「哪件作品在哪个位置被看到、被点开」，与 expo.json（逛逛发牌）和广告投放账完全分开。
// 曝光由调用方在作品条目露出过半并停留够时间后触发，同一作品同一位置 5 分钟内只报一次，
// 防止来回滚动把次数刷高；点击每次点进详情报一次。300ms 批量合并，离页时 keepalive 补发。
// 搜索从「最新/最热」里单拆；详情推荐、发现页、作者主页、标签页、合集页、小程序专栏一并补齐。
// 顺序跟服务端 WORK_SURFACE_LABEL 保持一致，后台表格直接按服务端下发的顺序排。
const WS_SURFACES = ['wander', 'latest', 'hot', 'rank', 'discover', 'search', 'detail', 'authorPage', 'tag', 'collection', 'mini'];
const wsQueue = [];
const wsSeen = new Map();
let wsTimer = null;
function wsFlush() {
  if (wsTimer) { clearTimeout(wsTimer); wsTimer = null; }
  if (!wsQueue.length) return;
  const items = wsQueue.splice(0, 50);
  if (wsQueue.length && !wsTimer) wsTimer = setTimeout(wsFlush, 300);
  try {
    fetch('/api/work-surface/track', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true,
      body: JSON.stringify({ items, vid: visitorId() })
    }).catch(() => {});
  } catch { /* 埋点失败不影响浏览 */ }
}
function trackWorkSurface(id, surface, type) {
  if (!id || !WS_SURFACES.includes(surface)) return;
  const kind = type === 'clk' ? 'clk' : 'imp';
  if (kind === 'imp') {
    // 首屏闸门由各列表自己管（逛逛沿用 wanderFoldGate），这里只挡重复滚动
    const key = surface + ':' + id;
    const now = Date.now();
    if (now - (wsSeen.get(key) || 0) < 5 * 60 * 1000) return;
    wsSeen.set(key, now);
    if (wsSeen.size > 500) {
      for (const [k, t] of wsSeen) if (now - t > 5 * 60 * 1000) wsSeen.delete(k);
    }
  }
  wsQueue.push({ id, surface, type: kind });
  if (wsQueue.length >= 50) wsFlush();
  else if (!wsTimer) wsTimer = setTimeout(wsFlush, 300);
}
window.addEventListener('pagehide', () => { if (wsQueue.length) wsFlush(); });

// 广告埋点统一带上访客 ID（服务端按它去重计费；没带的走老的 IP 口径兜底）
function adTrack(id, action) {
  // 点击包频控：点过「纯点击包」兑换位的本机记录一笔，之后这条不再推给这台浏览器
  if (action === 'click') markAdClicked(ADS.find(x => x.id === id));
  sendBeaconSafe('/api/ads/' + encodeURIComponent(id) + '/' + action
    + '?vid=' + encodeURIComponent(visitorId()));
}

// ---------- 投放者本机自验证 ----------
// 榜单页顶部是随机展示，投放者刷新时不一定撞见自己那条，就没法确认投放是否生效。
// 兑换成功后，只在他自己的浏览器里把刚投的那条临时钉住（10 分钟），刷新榜单页即可验证；
// 其他访客看到的仍是随机结果，曝光分配与后端扣费限流都不变。
const MY_AD_PREVIEW_KEY = 'myAdPreview';
const MY_AD_PREVIEW_MS = 10 * 60 * 1000;
function setMyAdPreview(ad, slot) {
  if (!ad || !ad.id || AD_PREVIEW_SLOTS.indexOf(slot) === -1) return;
  try {
    sessionStorage.setItem(MY_AD_PREVIEW_KEY, JSON.stringify({
      id: ad.id, slot, until: Date.now() + MY_AD_PREVIEW_MS
    }));
  } catch { /* 隐私模式下 sessionStorage 不可用，忽略即可 */ }
}
function myAdPreview(slot, list) {
  if (AD_PREVIEW_SLOTS.indexOf(slot) === -1) return null;
  try {
    const raw = sessionStorage.getItem(MY_AD_PREVIEW_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw);
    if (!p || p.slot !== slot || !(p.until > Date.now())) return null;
    // 自己关掉 / 已下线 / 额度用完的推荐不在 list 里，自然退回随机
    return list.find(a => a.id === p.id) || null;
  } catch { return null; }
}

// 投放单升降权（2026-11-18，后台「用户推广」逐单调）：升权 ≈ 3 倍概率被挑中，降权 ≈ 1/3。
// 列表顺序服务端已按权重排好（升权在前，页脚/轮播/首页横幅这些顺序位直接受益）；
// 随机挑的位（首页第一格 / 详情位 / 榜单位）走下面的加权概率。
// 2026-12-07 站长口径：Windows / macOS 访客优先看到同形态作品，但「优先 ≠ 独占」——
// Web / 小程序 / App 等其它形态仍在池子里照常参与，命中候选不够时自然由其它单补位。
// 只在网页端加权：小程序 / App 读同一份 /api/ads 但各自用自己的挑法，这里不碰它们。
const AD_OS_MATCH_BOOST = 3;
const AD_OS_MATCH_WEIGHT_CAP = 6;   // 避免「升权 × 命中」叠成 9 倍，把其它形态挤到几乎没机会
const VISITOR_DESKTOP_OS = (() => {
  try {
    const hint = String((navigator.userAgentData && navigator.userAgentData.platform) || navigator.userAgent || '');
    if (/windows|win32/i.test(hint)) return 'Windows';
    const ua = String(navigator.userAgent || '');
    if (/\bmacos\b|macintosh|mac\s+os\s+x/i.test(hint) && !/(iphone|ipad|ipod)/i.test(ua)) return 'macOS';
  } catch (_) { /* 拿不到 UA 就当普通访客，概率口径不变 */ }
  return '';
})();
function adOsNames(a) {
  const list = (a && Array.isArray(a.types) && a.types)
    || (a && a.work && Array.isArray(a.work.types) && a.work.types)
    || [];
  return list.map(x => String(x || '').trim().toLowerCase().replace(/\s+/g, ' '));
}
function adMatchesVisitorOs(a) {
  if (!VISITOR_DESKTOP_OS || !a) return false;
  return adOsNames(a).some(t => VISITOR_DESKTOP_OS === 'Windows'
    ? (t === 'windows' || t === 'win')
    : (t === 'macos' || t === 'mac os' || t === 'mac'));
}
function adBoostWeight(a) {
  const base = a && a.boost === 'up' ? 3 : a && a.boost === 'down' ? 1 / 3 : 1;
  if (!adMatchesVisitorOs(a)) return base;
  // 命中设备形态只升权、不剔除其它单；与后台升权叠加时封顶，保证非 Win/Mac 作品仍有曝光。
  return Math.min(base * AD_OS_MATCH_BOOST, AD_OS_MATCH_WEIGHT_CAP);
}
function weightedPick(list) {
  if (!list || !list.length) return null;
  if (list.length === 1) return list[0];
  let sum = 0;
  const ws = list.map(a => { const w = adBoostWeight(a); sum += w; return w; });
  let r = Math.random() * sum;
  for (let i = 0; i < list.length; i++) { r -= ws[i]; if (r <= 0) return list[i]; }
  return list[list.length - 1];
}
// 加权不放回抽样：从 rest 里按权重挑一条并移除，返回它（详情位 / 榜单位的并排挑选用）
function weightedSplice(rest) {
  const a = weightedPick(rest);
  rest.splice(rest.indexOf(a), 1);
  return a;
}
// 发现页顶部一行文字（discover-line，2026-12-01）：与小程序 ad-card 的 line 形态同口径——
// 角标 + 一行标题 + 去向箭头，不占高度、不插图片。站内单点开作品详情，外链单新标签打开。
function adLineHtml(a) {
  const internal = !a.extUrl && (!!a.workId || /^\/w\//.test(String(a.url || '')));
  const id = a.workId || String(a.url || '').split('/w/')[1] || '';
  // 2026-12-21 站长：跳转链接可留空——无链接的公告条不渲染成链接，也不显示右侧去向箭头
  const noLink = !String(a.url || '').trim();
  const flag = a.source === 'redeem' ? '自荐' : (a.badge || '广告');
  const tag = (internal || noLink) ? 'div' : 'a';
  const href = (internal || noLink) ? '' : ` href="${escapeHtml(a.url)}" target="_blank" rel="noopener nofollow sponsored"`;
  return `<${tag} class="ad-line${(internal || noLink) ? '' : ' promo-ext'}${noLink ? ' ad-nolink' : ''}"${href}
      ${internal ? `data-id="${escapeHtml(id)}"` : ''} data-ad="${escapeHtml(a.id)}">
      ${internal ? `<a class="card-link" href="/w/${escapeHtml(id)}" aria-label="查看《${escapeHtml(a.title)}》"></a>` : ''}
      <span class="ad-line-flag${a.source === 'redeem' ? '' : ' is-ad'}">${flag}</span>
      <span class="ad-line-title">${escapeHtml(a.title)}</span>
      ${noLink ? '' : `<span class="ad-line-go">${a.extUrl ? '打开链接 ↗' : '看看 →'}</span>`}
    </${tag}>`;
}

// 2026-12-23 站长：全站右栏自荐位「等右边其它内容滚完再吸顶」。
// 12-14 的吸顶规则（style.css 自荐位整块吸顶段）把自荐槽钉在右栏顶部，
// 一滚动就浮住，盖住右栏下面的 AI 点评 / 相关专题 / 点亮作品 / 期刊架等内容。
// 这里只把带自荐角标(.ad-badge.is-redeem)的槽排到所在右栏末尾：右栏其它卡片先正常滚过去，
// 自荐槽滚到站头下方才吸顶固定，不再遮挡任何内容。只动 DOM 顺序，不改布局、计费与埋点。
// 每日之星 /stars 是自荐卡本就排在 .st-side 末尾的 SSR 页，无需处理。
function parkRedeemSlotLast(el) {
  if (!el || !el.parentElement) return;
  if (!el.querySelector('.ad-badge.is-redeem')) return;
  const rail = el.closest('.rank-side, #wishView .bar-rail, .cr-side, .tpw-side, .bp-aside, .detail-aside');
  if (!rail || rail !== el.parentElement) return;
  // 2026-12-28 站长定榜单右栏顺序「梦友自荐 → 谷歌广告 → 群」：
  // 自荐槽仍要挪出吸顶位置，但只挪到 #adsRankSide 之前，不能 append 到整栏末尾
  // （否则会掉到谷歌广告和交流群下面，变成「群 → 谷歌广告 → 梦友自荐」）。
  if (rail.classList.contains('rank-side')) {
    const anchor = rail.querySelector('#adsRankSide');
    if (anchor) {
      if (el.compareDocumentPosition(anchor) & Node.DOCUMENT_POSITION_FOLLOWING) return; // 已在广告位之前
      rail.insertBefore(el, anchor);
      return;
    }
  }
  if (rail.lastElementChild !== el) rail.appendChild(el);
}

function renderAdSlot(el, slot, opts = {}) {
  if (!el) return;
  // 2026-12-26 站长定：榜单页头通栏 rank-top 已下线（旧 HTML 缓存/直接调用也不再出卡）
  if (slot === 'rank-top') { el.innerHTML = ''; el.style.display = 'none'; return; }
  // AdSense 固定广告单元（frontend/index.html 里的 .adsense-unit，2026-11-27）也要排除：
  // ins 天然带 data-ad-slot（Google 的属性名），会被 renderAllAdSlots 的全局扫描误捞进来，
  // 走到下面按 ADS 过滤必然是空池子 → 位置被清空/隐藏，广告就没了。
  // 排除标记挂在父容器上，<ins> 自己没有这个类；连同 adsbygoogle / 任意后代一起挡掉，
  // 不然 renderAllAdSlots 会把 Google 的槽位当自家空位清空（2026-11-28）。
  if ((el.classList && (el.classList.contains('adsense-unit') || el.classList.contains('adsbygoogle'))) || (el.closest && el.closest('.adsense-unit'))) return;
  // 这个槽位的渲染参数要记在节点上：关广告（renderAdSlot 只带 slot 重渲染）和
  // renderAllAdSlots 整页刷都不传 opts，不记下来散座栏的单张上限就丢了。
  // HTML 里也可以直接写 data-ad-maxcols / data-ad-stack（榜单右栏竖排 3 条用的就是这个），首次渲染记进 _adOpts
  if (opts.maxCols == null && el.dataset && el.dataset.adMaxcols) opts.maxCols = Number(el.dataset.adMaxcols) || undefined;
  if (opts.stack == null && el.dataset && el.dataset.adStack) opts.stack = true;
  if (opts.maxCols != null || opts.stack) el._adOpts = { maxCols: opts.maxCols, stack: opts.stack };
  else if (el._adOpts) opts = el._adOpts;
  // 2026-12-01 投放位重设计：条数直接按槽位 key 取，不再靠 data-ad-rail 容器身份猜。
  // 右栏竖排位（rank-side / bar-side / cr-side / bar-post / topics-side）：后台配几条就竖排几条，一律竖排。
  if (AD_RAIL_DISPLAY_KEY[slot]) {
    const conf = Math.round(Number(AD_DISPLAY[AD_RAIL_DISPLAY_KEY[slot]]));
    if (conf >= 1) {
      opts.maxCols = conf;
      opts.stack = true;
      el._adOpts = { maxCols: opts.maxCols, stack: true };
    }
  }
  clearInterval(el._adTimer);           // 重新渲染前先停掉旧的轮播
  el._adTimer = null;
  // 详情位特殊：点开的是自己的作品时不展示（给自己推自己的广告很怪）
  if (slot === 'detail' && state.currentWork && state.currentWork.owned) {
    el.innerHTML = '';
    el.style.display = 'none';
    return;
  }
  const closed = adClosedMap();
  const clicked = adClickedMap();
  // 点击包频控：本机点过的「纯点击包」兑换位不再出现在任何槽位（曝光包/运营广告不受影响）
  // adMatchesSlot：老 rank 单在拆分后的四个面通配，各面都把它纳入自己的池子
  let list = ADS.filter(a => adMatchesSlot(a, slot) && !isAdClosed(a, closed) && !isAdClickDone(a, clicked));
  // 和首页第一格同口径：用户永久屏蔽过的作品，不该在榜单位 / 详情位的推荐里再露面。
  // 只认站内作品卡（带 workId 或 /w/ 链接）；纯外链广告没有对应作品，不受影响。
  list = list.filter(a => {
    const wid = a.workId || String(a.url || '').split('/w/')[1] || '';
    return !wid || !(state.blocked || []).includes(wid);
  });
  // 详情位：正在浏览的作品不给自己打广告（推荐恰好推广的就是当前作品时排除）
  if (slot === 'detail' && state.currentWork && state.currentWork.id) {
    // 2026-12-10：作品可能有固定链接，后台配的推广单两种写法都认，别把当前作品推给自己
    const curUrls = ['/w/' + encodeURIComponent(state.currentWork.id), workPath(state.currentWork)];
    list = list.filter(a => !curUrls.includes(String(a.url || '')));
  }
  // 2026-11-22 站长「后台配几条就摆几条」：本机 × 过（不想看）/ 点击包点过的记录会把池子
  // 削到配置条数以下（重度访客一天就能把一个位子的单全藏一遍），右栏就少一条、像坏了。
  // 服务端有「全封顶也补满」的同款兜底，这里是前端最后一道：不够摆时从本机藏掉的单里
  // 按下发顺序补回来，位置永远摆满配置条数。唯一不补的是被永久屏蔽的作品——那是弹窗
  // 承诺过的「不会再出现在你面前」，频控可以破例，屏蔽不能。
  // 详情页自荐位的条数也走后台配置（detailSide，默认 3）
  const detailWant = Math.max(1, Math.round(Number(AD_DISPLAY.detailSide)) || 3);
  const isRail = AD_RAIL_SLOTS.indexOf(slot) !== -1;
  const wantFull = slot === 'detail' ? detailWant
    : (isRail && opts.maxCols) ? opts.maxCols : 0;
  if (wantFull > 0 && list.length < wantFull) {
    const hidIds = new Set(list.map(a => a.id));
    const hiddenPool = (ADS || []).filter(a => adMatchesSlot(a, slot)
      && (isAdClosed(a, closed) || isAdClickDone(a, clicked)));
    for (const a of hiddenPool) {
      if (list.length >= wantFull) break;
      const wid = a.workId || String(a.url || '').split('/w/')[1] || '';
      if (!hidIds.has(a.id) && !(wid && (state.blocked || []).includes(wid))) {
        list.push(a);
        hidIds.add(a.id);
      }
    }
  }
  if (!list.length) {
    // 页脚：以前没卖出广告也会补一张「招租」卡自己给自己招商，现在默认不补（AD_RENT_CARD=false）。
    // 页脚是全站每页都露出的位置，正常访客看得比广告主多，不该天天看见「这块位置还空着，看价格」。
    if (AD_RENT_CARD && slot === 'footer' && adGatePass(slot)) {
      el.style.display = 'block';
      el.innerHTML = `<div class="ad-stack">${adRentHtml()}</div>`;
      return;
    }
    // 轮展位 / 详情位空位：放一条「虚位以待」示例条（自己给自己招商），
    // 别直接消失——想投的人看不到这里能投，想被看到的人不知道有这扇门。
    if (isRail || slot === 'detail') {
      el.style.display = 'block';
      el.innerHTML = promoDemoHtml();
      return;
    }
    el.innerHTML = '';
    el.style.display = 'none';
    return;
  }
  // 招商位频控：没过闸就当这个位置不存在（不留白、不占位）
  if (!adGatePass(slot)) {
    el.innerHTML = '';
    el.style.display = 'none';
    return;
  }
  el.style.display = 'block';
  // 产品推广位只出产品单（灯火兑换：用户自投 + 站长代投），运营广告彻底不进来
  // （2026-11-22 站长定：产品位和 header/footer 商业位两套规则各走各的，互不兜底）。
  // 服务端下发时已按位子分好侧，这里不再回落；没单就显示「虚位以待」招自己。
  if (slot === 'detail' || isRail) {
    // 详情位 / 轮展位（榜单页头、四个右栏、酒馆帖子右栏）：每次渲染随机挑，各家曝光机会均等
    // （站长单独设过升/降权的单按权重加权，见 weightedPick；顺序展示的位则由服务端排好序，升权先露脸）。
    // 刻意不走等时轮播——轮播里第一条立刻展示先吃满曝光，排后面的可能一次都轮不到，
    // 同样灯火买到的额度消耗速度会差一大截。
    // 例外：刚兑换成功的作者，本机 10 分钟内优先看到自己那条（setMyAdPreview），
    // 用来验证投放是否生效；其他访客仍走随机，不受影响。
    const mine = myAdPreview(slot, list);
    let core = '';
    if (slot === 'detail') {
      // 详情位一次展示几条由后台「广告位 → detailSide」配置（默认 3，2026-11-29）。
      // 每条各自独立曝光/关闭；不足配置条数就有几条摆几条。
      // 推广位挪进右栏（仅 300px），data-ad-stack=1 时竖排——并排会把标题挤成两三个字。
      const pickN = () => {
        const pick = mine ? [mine] : [];
        const rest = list.filter(a => !mine || a.id !== mine.id).slice();
        while (pick.length < detailWant && rest.length) {
          pick.push(weightedSplice(rest));
        }
        return pick;
      };
      // 2026-12-23 站长：详情右栏 2 盏自荐统一成「一张卡片」。哪怕只挑到 1 条也套 .ad-stack，
      // 否则单条退回通栏宽卡，和三条时不是一套外观（壳样式见 style.css 侧边栏 2 盏段）。
      // 2026-12-26 站长：三种分支都开 promoCard（首图 + icon 徽记），别漏掉窄屏单条。
      if (opts.stack) {
        core = `<div class="ad-stack">${pickN().map(a => adHtml(a, { compact: true, promoCard: true })).join('')}</div>`;
      } else if (list.length > 1 && window.innerWidth > 900) {
        core = `<div class="ad-row2">${pickN().map(a => adHtml(a, { compact: true, promoCard: true })).join('')}</div>`;
      } else {
        core = adHtml(mine || weightedPick(list), { promoCard: true });
      }
    } else if (isRail && (opts.stack || (list.length > 1 && window.innerWidth > 900))) {
      // 轮展位（2026-12-26 起 = rank-side/bar-side/cr-side/topics-side/bar-post 右栏；
      // 老 rank 单经 adMatchesSlot 进池）。条数策略沿用 2026-11-12 站长拍板口径：
      // 右栏（stack）竖排最多 N 条（后台可配），页头通栏已撤。
      // 并排/竖排的每条都真实可见 → 一次浏览给 N 家各扣一次额度，同屏条数就是消耗倍率。
      // 竖排：窄容器里并排会把标题挤碎，改走 .ad-stack，每条仍各自独立曝光/关闭；
      // 页头主容器宽，照旧并排。
      const maxCols = Math.min(opts.maxCols || (window.innerWidth >= 1180 ? 4 : 3), 6);
      const want = Math.min(maxCols, list.length);
      const pick = mine ? [mine] : [];
      const rest = list.filter(a => !mine || a.id !== mine.id).slice();
      while (pick.length < want && rest.length) {
      pick.push(weightedSplice(rest));
      }
      // 2026-12-26 站长：侧栏 2 盏自荐位（无论单条/多条）都开 promoCard，渲染作品首图 + icon 徽记提点击率。
      const promoCard = AD_CARD_HEAD_SLOTS.test(slot);
      if (opts.maxCols === 2 || opts.stack) {
        // 竖排容器（榜单/酒馆/创作者/帖子右栏）：.ad-stack 走统一卡片壳（style.css 块级竖排 + 行间分隔线）。
        // 2026-12-23 站长：这五个侧边栏 2 盏自荐位统一成一张卡；只剩 1 条也套 .ad-stack（单条不再退回通栏宽卡）。
        core = `<div class="ad-stack">${pick.map(a => adHtml(a, { compact: true, promoCard })).join('')}</div>`;
      } else if (pick.length > 1) {
        const cols = pick.length > 3 ? ' cols-4' : pick.length > 2 ? ' cols-3' : '';
        core = `<div class="ad-row2${cols}">${pick.map(a => adHtml(a, { compact: true, promoCard })).join('')}</div>`;
      } else {
        core = adHtml(pick[0], { compact: true, promoCard });   // 单条不套 .ad-row2（那是两列 grid，一张卡会缩在半宽里）
      }
    } else {
      core = adHtml(mine || weightedPick(list));
    }
    // 条组下方带一行「我也想推荐自己的作品」小入口：看到别人上榜 → 自己也想排队，
    // 一路直达 /promote（未登录也能进、先看效果）。这行不是广告，不参与计费与关闭。
    // 2026-12-24：侧栏卡片位整卡头顶先出一行「梦友自荐」卡头（行内自荐角标同步收起）。
    el.innerHTML = (AD_CARD_HEAD_SLOTS.test(slot) ? adStackHeadHtml() : '') + core + promoJoinHtml();
  } else if (slot === 'discover-line') {
    // 发现页顶部一行文字（2026-12-01 新位，对齐小程序星梦榜/发现页两个一行文字位的形态）：
    // 一行 = 角标 + 标题 + 去向，多位投放随机一条；空池不占位（发现页顶部要干净）。
    const mine = myAdPreview(slot, list);
    const a = mine || weightedPick(list);
    el.innerHTML = a ? adLineHtml(a) : '';
    if (!a) el.style.display = 'none';
    const node = el.firstElementChild;
    if (node && node.dataset && node.dataset.id) {
      node.addEventListener('click', e => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;   // 交给浏览器开新标签
        e.preventDefault();
        adTrack(node.dataset.ad, 'click');
        openWork(node.dataset.id);
      });
    } else if (node && node.dataset && node.dataset.ad && node.tagName === 'A') {
      // 2026-12-21：只给真链接（<a>）记点击；无链接公告条是 <div>，点了不跳转也不计点击
      node.addEventListener('click', () => adTrack(node.dataset.ad, 'click'));
    }
  } else if (slot === 'footer-badge') {
    // 页脚友链区徽章位（2026-12-01）：和新趣集 / CakeGrowth 等固定徽章同排的小卡。
    // 2026-12-09 站长纠正：这里是「固定并列展示」，不是轮展——页脚那几枚本身就是常驻的，
    // 作者徽章随机只出一条会显得一闪就没。改成几位作者就并几枚。
    // 2026-12-09 站长：页脚固定徽章只有 3 枚（新趣集 / Product Hunt / CakeGrowth），
    // 广告位摆 5 枚会盖过主人，也把页脚撑到第三行；收紧到 3 枚，第二行刚好对齐三枚。
    // 注意 maxActive 不是这个上限——那是「同一用户全站同时在投」的闸，别拿它当库存。
    // 复用 adHtml（曝光/点击/关闭/署名全套都在里面），每枚各自独立计曝光，不另写一套。
    // 2026-12-16 站长：这块换了几轮 CSS 都没稳住（容器包卡、display:contents 都试过），重写渲染——
    // 不再把卡片塞进 .ad-slot 里再让 CSS 拆盒子，而是把每张卡直接插成 .footer-featured 的一等子元素
    // （紧跟占位 div 之后）：DOM 顺序即视觉顺序，跟着 CakeGrowth / 想展示 / 查看投放 / Product Hunt / 新趣集
    // 一起在同一个 flex 行里从左到右排，放不下自然折行。.ad-slot 自己留空壳 display:none 不占位。
    const FB_BADGE_MAX = 3;
    const preview = myAdPreview(slot, list);
    // 刚投完的那条排最前，作者一眼能看到自己；其余保持服务端给的权重顺序
    const shown = (preview ? [preview].concat(list.filter(a => a.id !== preview.id)) : list).slice(0, FB_BADGE_MAX);
    const row = el.closest('.footer-featured');
    // 重绘幂等：先把上一轮插进这一行的自荐卡清掉
    if (row) row.querySelectorAll('.fb-badge-wrap').forEach(w => w.remove());
    el.innerHTML = '';
    el.style.display = 'none';
    if (!shown.length) return;
    const wraps = shown.map(a => {
      const w = document.createElement('div');
      w.className = 'fb-badge-wrap';
      w.innerHTML = adHtml(a, { compact: true, footerIcon: true });
      return w;
    });
    if (row) {
      // 逐张紧跟占位之后插入，保持 shown 的顺序（anchor 依次后移）
      let anchor = el;
      wraps.forEach(w => { anchor.after(w); anchor = w; });
      markTruncAds(row);
      observeAds(row);
    } else {
      // 兜底：万一找不到行容器，退回旧样子塞回占位里，别把卡丢了
      el.style.display = 'flex';
      wraps.forEach(w => el.appendChild(w));
      markTruncAds(el);
      observeAds(el);
    }
  } else if (slot === 'footer' && list.every(a => a.kind === 'text')) {
    // 页脚：纯文字广告一行并排，最多 3 格；没卖满时不再补「招租」占位（见 AD_RENT_CARD 口径），
    // 有几条就排几条，没卖出去的那格空着就空着——真实投放的广告照常展示。
    const picked = list.slice(0, 3);
    const cards = picked.map(a => adHtml(a));
    if (AD_RENT_CARD && picked.length < 3) cards.push(adRentHtml());
    el.innerHTML = `<div class="ad-stack">${cards.join('')}</div>`;
  } else if ((slot === 'home-top' || slot === 'home-bottom') && list.length > 1) {
    // 首页横幅位：多条不轮播，一行并排两条（更多自动换行续排），都真实可见、各自计曝光
    el.innerHTML = `<div class="ad-row2">${list.map(a => adHtml(a)).join('')}</div>`;
  } else if (list.length === 1) {
    el.innerHTML = adHtml(list[0]);
  } else if (list.every(a => a.kind === 'text')) {
    // 全是纯文字（脚注式细行）时并列展示：两条同时可见，各自独立曝光/关闭
    el.innerHTML = `<div class="ad-stack">${list.map(a => adHtml(a)).join('')}</div>`;
  } else {
    el.innerHTML =
      `<div class="ad-carousel">${list.map((a, i) =>
        `<div class="ad-slide${i === 0 ? ' show' : ''}">${adHtml(a)}</div>`).join('')}</div>` +
      `<div class="ad-dots">${list.map((_, i) =>
        `<span class="ad-dot${i === 0 ? ' active' : ''}"></span>`).join('')}</div>`;
    const slides = el.querySelectorAll('.ad-slide');
    const dots = el.querySelectorAll('.ad-dot');
    let idx = 0;
    el._adTimer = setInterval(() => {
      slides[idx].classList.remove('show');
      dots[idx].classList.remove('active');
      idx = (idx + 1) % slides.length;
      slides[idx].classList.add('show');
      dots[idx].classList.add('active');
      maybeReportAd(slides[idx].querySelector('a.ad-card')); // 轮到的这条才算曝光
    }, AD_ROTATE_MS);
  }
  markTruncAds(el);   // 实测哪些广告的文字被截断，打上 hover 浮层的标记
  observeAds(el);
  parkRedeemSlotLast(el);
}

function renderAllAdSlots() {
  // 招商页本身就是来卖广告位的：页脚通栏在这里不渲染。
  // 否则一边报价卖位置、一边在底部挂「这块位置还空着」的招租卡，自己拆自己台。
  const onSalesPage = zmPath() === '/ads';
  document.querySelectorAll('[data-ad-slot]').forEach(el => {
    if (onSalesPage && el.dataset.adSlot === 'footer') return;
    renderAdSlot(el, el.dataset.adSlot);
  });
  // 2026-12-15：广告数据到位 / 刷新后，作者主页右栏的显隐跟着重算（右栏广告在 #authorSide 里）
  if (typeof syncAuthorRailAds === 'function') syncAuthorRailAds();
  // 2026-12-22：重渲染后补一下 home-top 的位置（节点归属可能被重建，幂等）
  syncHomeTopAdSlot();
}

// ---------- 首页 home-top 活动条：PC 放到作品列表头上方（2026-12-22 站长定 A） ----------
// 背景：同日首屏瘦身 V1 把 hero 里的 .ad-slot-hero（home-top 广告位）在 PC 隐藏了；
// 站长要求 PC 仍能看到这条（圣诞活动等）。定稿位置：作品列表头 #worksHead 正下方、#gallery 上方，
// 一条通栏细条（样式见 style.css 末尾 2026-12-22 配套段）。
// 只搬同一个 DOM 节点（广告数据 / slot / 曝光与关闭埋点都不变，节点上的监听器跟着走）：
//   ≥1024（PC）：搬到 #worksHead 后；<1024（手机）：放回 hero 原位置（.hero-stats 前），手机端保持原样。
// 跨断点由 matchMedia 监听补搬，不用刷新。
const HOME_TOP_PC_MQ = window.matchMedia ? window.matchMedia('(min-width: 1024px)') : null;
function syncHomeTopAdSlot() {
  const home = document.getElementById('homeView');
  if (!home) return;
  const el = home.querySelector('.ad-slot-hero');
  if (!el) return;
  const pc = HOME_TOP_PC_MQ ? HOME_TOP_PC_MQ.matches : (window.innerWidth >= 1024);
  if (pc) {
    const head = document.getElementById('worksHead');
    if (head && head.nextElementSibling !== el) head.insertAdjacentElement('afterend', el);
  } else if (el.parentElement && el.parentElement.classList.contains('home-main-col')) {
    // 从 PC 新位置回到 hero 原处：index.html 原顺序在 .hero-stats 前面
    const hero = home.querySelector('.hero');
    if (hero) hero.insertBefore(el, hero.querySelector('.hero-stats') || null);
  }
}
(function bindHomeTopAdSlot() {
  const run = () => syncHomeTopAdSlot();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run);
  else run();
  if (HOME_TOP_PC_MQ) {
    if (HOME_TOP_PC_MQ.addEventListener) HOME_TOP_PC_MQ.addEventListener('change', run);
    else if (HOME_TOP_PC_MQ.addListener) HOME_TOP_PC_MQ.addListener(run);
  }
})();

// ---------- 首页第一格：推荐卡（独占位，用原生卡片而不是横幅） ----------
// 这是积分兑换买来的位置，卡片样式跟普通作品卡一致，只多一个「宣传」角标，
// 点进去还是作品详情页，不做站外跳转——观感上不像广告，也不会把首页撑坏。
function isPlainListView() {
  return !state.q &&
    state.category === '全部' && state.type === '全部' && state.openSource === '全部' &&
    state.scene === '全部';
}

// 首页第一格一次只显示一条（2026-11-11 站长拍板：不做自动轮播切换）：
// 每次挂载随机挑一条（各家机会均等，与详情/榜单位同口径；设过升/降权的单按权重加权），
// 浏览期间静止不动；
// 访客叉掉当前条后 closeAd 重跑 mountListPromo，从剩下的里再随机挑一条补上。
// 返回过滤后的全部在投推荐（作者自荐 redeem / 后台 admin）：
// 过滤掉访客叉过的、被永久屏蔽作品的。随便逛逛也走这里（它是普通列表视图）。
// 展示频控（每访客每天 3 次 / 代投每 IP 7 次）已改由服务端按 vid/IP 权威判定并在下发时剔除，
// 前端不再做「7 天看 3 次本机」那套旧过滤——否则两套规则叠加、与「每天」口径冲突。
// 2026-11-19 修：这里以前是「服务端排好序后 slice(0,5) 再抽」——在投超过 5 条时，排在后面的单子
// 梦友推荐·点亮一天（2026-12-17）：首页右栏「梦友推荐」区域，展示被灯火点亮的 24h 作品。
// 数据在服务端按 slot=spotlight 下发（visibleAdsFor 的 need 表给到 5 条），这里筛掉访客已关闭 /
// 已屏蔽的作品，最多取 5 件。2026-12-17 站长定上限 5 条（原 6 条右栏偏挤，与服务端 need 表同步）：
// 从主栏（作品数据条与列表之间）挪到首页右栏，右栏只有 300px，原来套大卡 cardHtml 三张并排塞不下，
// 改成紧凑作品条（左封面 + 右标题/简介/作者·浏览）；
// 仍保留「今日点亮 · 剩 X 小时」角标——买断位必须能看出是付费推广且有时效（《互联网广告可识别性执法指南》）。
// 没有 in 广告单元：付费条曝光/点击走 adTrack 埋点，和首格自荐卡同一套。
// 2026-12-19 站长：付费点亮优先；不足时从后端「注册就有返佣」的产品
// （CPA / CPA+CPS，commissionType='CPA'/'mixed'）里补位——补位条就是普通作品条（不挂角标、
// 不带 data-ad / data-native-promo），绝不冒充付费位或吃广告埋点。
// 2026-12-26 站长：不再固定补齐 5 条。只补 1 条返佣作品，即展示总数 = 在投点亮数 + 1，
// 上限仍为 5 席；满 5 席（及以上）时不补位。例：2 个在投 → 展示 3 条（2 付费 + 1 补位）。
const SPOTLIGHT_MAX = 5;
const SPOTLIGHT_FILL_SLOTS = 1;
function spotlightAds() {
  const closed = adClosedMap();
  const blocked = state.blocked || [];
  const pool = (ADS || [])
    .filter(x => x.slot === 'spotlight' && (x.source === 'redeem' || x.source === 'admin' || x.source === 'light'))
    .filter(a => !isAdClosed(a, closed))
    .filter(a => {
      const wid = a.workId || String(a.url || '').split('/w/')[1] || '';
      return !wid || !blocked.includes(wid);
    });
  // 2026-12-23 站长：支付宝「点亮作品」（source=light）全部上、不排队也不被 5 席截掉；
  // 其余付费条（灯火兑换 / 运营投放）照旧最多补满 5 席，顺序上点亮条排前面。
  const lights = pool.filter(a => a.source === 'light');
  const others = pool.filter(a => a.source !== 'light').slice(0, Math.max(0, SPOTLIGHT_MAX - lights.length));
  return lights.concat(others);
}
function spotlightLeftText(a) {
  const end = Number(a.flatEndsAt || 0);
  if (!end) return '今日点亮';
  const ms = end - Date.now();
  if (ms <= 0) return '今日点亮';
  const h = Math.ceil(ms / 3600000);
  // 14 天档显示「剩 X 天」；48 小时以内仍显示小时（1 天档保持「剩 24 小时」口径）
  if (h > 48) return `今日点亮 · 剩 ${Math.ceil(h / 24)} 天`;
  return `今日点亮 · 剩 ${h} 小时`;
}
// 补位条（注册返佣产品）按自然日 24 小时轮换：优先用服务端下发的 fillEndsAt（北京时间次日 0 点），
// 兜底按同一口径本地算（北京时间 00:00 = UTC 16:00）。
// 2026-12-21 站长：访客不需要知道后台补位/返佣机制，角标统一写「今日点亮 · 剩 X 小时」，
// 和付费条文案一致；补位条依旧不挂 data-ad / 广告埋点，只是文案对齐，不改变投放口径。
function spotlightFillEndsAt(w) {
  const e = Number(w && w.fillEndsAt || 0);
  if (e) return e;
  const now = new Date();
  const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 16, 0, 0);
  return next > now.getTime() ? next : next + 86400000;
}
function spotlightFillLeftText(w) {
  const end = spotlightFillEndsAt(w);
  const h = Math.ceil((end - Date.now()) / 3600000);
  return h > 0 ? `今日点亮 · 剩 ${h} 小时` : '今日点亮';
}
// 补位池：只认后端「注册就有返佣」的作品（commissionType=CPA / mixed，口径同限时任务与后台筛选项）。
// 优先用首屏直出时后端带上的池子（BOOT.spotlightFill，含真实 views）；非首页直达（BOOT 没带）
// 再兜底拉一次 /api/works?sort=hot 并同样按佣金模式过滤。
let spotlightFillExtra = null;
let spotlightFillFetching = false;
function spotlightFillWorks(used, need) {
  if (need <= 0) return [];
  const blocked = state.blocked || [];
  const bootPool = (BOOT && Array.isArray(BOOT.spotlightFill)) ? BOOT.spotlightFill : [];
  const extraPool = Array.isArray(spotlightFillExtra) ? spotlightFillExtra : [];
  const seen = new Set(used || []);
  const out = [];
  for (const w of bootPool.concat(extraPool)) {
    if (!w || !w.id || seen.has(w.id) || blocked.includes(w.id)) continue;
    if (w.commissionType !== 'CPA' && w.commissionType !== 'mixed') continue;
    seen.add(w.id);
    out.push(w);
    if (out.length >= need) break;
  }
  return out;
}
function ensureSpotlightFillPool() {
  if (spotlightFillFetching || Array.isArray(spotlightFillExtra)) return;
  spotlightFillFetching = true;
  fetch('/api/works?sort=hot&pageSize=24')
    .then(r => r.json())
    .then(j => { spotlightFillExtra = (j && Array.isArray(j.items)) ? j.items : []; })
    .catch(() => { spotlightFillExtra = []; })
    .finally(() => { spotlightFillFetching = false; mountSpotlight(); });
}
function spotlightRow(w, flag, adId) {
  // 作品快照用 cardTitleLines 取「名字 / 一句话」和主列表同口径；没有快照的异常单跳过。
  if (!w || !w.id) return '';
  const [ctName, ctIntro] = cardTitleLines(w);
  // 封面走 /t/ 缩图；万一缩图 404/坏缓存按 cardHtml 同口径回退原图，避免右栏出现裂图
  const rawThumb = String(w.thumb || '');
  const thumbFallback = rawThumb.indexOf('/uploads/') === 0 ? rawThumb : '';
  const imgFallback = thumbFallback
    ? ` onerror="this.onerror=null;this.removeAttribute('onerror');this.src='${escapeHtml(thumbFallback)}'"`
    : '';
  const author = escapeHtml(anamePlain(w) || '');
  // views 走真实累计打开数；老数据只有 pvAll 时兜底取它（别让补位条全显示 0）
  const views = Number(w.views != null ? w.views : (w.pvAll || 0)) || 0;
  const paid = !!adId;
  // 付费条才挂 data-ad + data-native-promo：点击走全局委托、曝光由 observeAds 记；角标也只有付费条有。
  return `<div class="spotlight-cell"${paid ? ' data-paid="1"' : ''}>
    <div class="spotlight-item" role="button" tabindex="0" data-id="${escapeHtml(w.id)}"${paid ? ` data-ad="${escapeHtml(adId)}" data-native-promo="1"` : ''}>
      <span class="spotlight-thumb">
        <img src="${imgUrl(w.thumb, 400)}" alt="${escapeHtml(w.title || '')}" loading="lazy" width="216" height="144"${imgFallback} />
        ${flag ? `<span class="spotlight-flag">${escapeHtml(flag)}</span>` : ''}
      </span>
      <span class="spotlight-body">
        <span class="spotlight-name">${escapeHtml(ctName || w.title || '')}</span>
        ${ctIntro && ctIntro !== ctName ? `<span class="spotlight-desc">${escapeHtml(ctIntro)}</span>` : ''}
        <span class="spotlight-meta">
          ${author ? `<span class="sp-author" title="作者：${author}">${author}</span>` : ''}
          <span class="sp-stat" title="累计被打开 ${views} 次"><span class="ico s-ico">${ic('eye')}</span>${views}</span>
        </span>
      </span>
    </div>
  </div>`;
}
function mountSpotlight() {
  const sec = $('spotlightSection');
  const grid = $('spotlightGrid');
  if (!sec || !grid) return;
  const ads = spotlightAds();
  const paidRows = ads.filter(a => a.work && a.work.id).map(a => spotlightRow(a.work, spotlightLeftText(a), a.id)).filter(Boolean);
  const used = new Set(ads.map(a => a.work && a.work.id).filter(Boolean));
  // 2026-12-26 站长：补位只补 1 条，满 5 席不补位（展示数 = 在投点亮数 + 1，最多 5 条）。
  const need = paidRows.length >= SPOTLIGHT_MAX ? 0 : Math.min(SPOTLIGHT_FILL_SLOTS, SPOTLIGHT_MAX - paidRows.length);
  const fills = spotlightFillWorks(used, need);
  const fillRows = fills.map(w => spotlightRow(w, spotlightFillLeftText(w), ''));
  const rows = paidRows.concat(fillRows);
  if (!rows.length) { sec.hidden = true; grid.innerHTML = ''; return; }
  grid.innerHTML = rows.join('');
  sec.hidden = false;
  // 2026-12-21 站长：付费条与补位条角标统一「今日点亮 · 剩 X 小时」，不向访客暴露返佣补位机制；
  // 2026-12-28 站长：副标题话术统一为「只展示梦友点亮的作品」——去掉「优先展示」的歧义，
  // 不再按是否有补位条切换措辞，与「点亮我的作品」入口口径一致。
  const sub = sec.querySelector('.spotlight-sub');
  if (sub) sub.textContent = '只展示梦友点亮的作品';
  // 池子还不够（非首页直达 BOOT 没带补位数据）→ 兜底拉一次后端作品列表，回来重画。
  if (fills.length < need) ensureSpotlightFillPool();
  // 整条点击 / 回车开详情（与本周精选卡同口径）；付费条曝光按 50% 可见记一次。
  grid.querySelectorAll('.spotlight-item').forEach(node => {
    node.addEventListener('click', () => openWork(node.dataset.id));
    node.addEventListener('keydown', e => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      openWork(node.dataset.id);
    });
  });
  grid.querySelectorAll('.spotlight-cell[data-paid]').forEach(cell => observeAds(cell));
}

// 永远进不了候选池：状态是「在投」、天数照走，却一次都露不了脸，跟卡片上写的「各家机会均等」自相矛盾。
// 「一次只显 1 条」本来就不需要候选上限，所以改成全池加权抽——与小程序端 pickForSlotMulti 的
// 「先打乱再取」等价：N 条在投 = 每条 1/N。改这里别再加数字截断：截掉的是有资格上场的人，
// 不是展示条数。位置能投几条由服务端的 maxActive 管（那是单个投放者的名额，不是位置库存）。
function listPromoAds() {
  if (!isPlainListView()) return [];
  const closed = adClosedMap();
  const clicked = adClickedMap();
  const blocked = state.blocked || [];
  return (ADS || [])
    .filter(x => x.slot === 'list-first' && (x.source === 'redeem' || x.source === 'admin'))
    .filter(a => !isAdClosed(a, closed))
    .filter(a => !isAdClickDone(a, clicked))     // 点击包：本机点过一次就不再推
    .filter(a => {
      // 永久屏蔽：屏蔽过的作品就算正在买首页第一格，也不该换个「推荐」角标又冒出来。
      // 弹窗承诺的是「不会再出现在你的首页」，投放位不能变成绕过后门。
      const wid = a.workId || String(a.url || '').split('/w/')[1] || '';
      return !wid || !blocked.includes(wid);
    });
}
// 兼容旧调用点（pageSize / 随便逛逛首屏等只需要「有没有」一个布尔）：随机返回一条，没有则 null。
function listPromoAd() {
  const ads = listPromoAds();
  return ads.length ? weightedPick(ads) : null;
}

// opts（2026-12-03 一盏位）：noFlag = 不显示「自荐」角标、noJoin = 不显示「我也想推荐自己的作品」。
// 一盏是独立投放位（站长明确不要展示自荐标识），但仍是正常作品卡形态，保留关闭叉和全部作品交互。
function promoCardHtml(a, opts) {
  const o = opts || {};
  // 自荐位作者署名：作品卡形态由 cardHtml/listHtml 自带，这里只兜没有 work 快照的老单/外链单。
  const promoAuthor = a.authorName || (a.work && a.work.authorName) || '';
  // 「不想看」叉号：第一格以前没有关闭入口，访客只能一直看同一张卡。
  // 走和横幅广告同一套本地记录（90 天）+ 关闭上报，后台能看见多少人不想看。
  // o.noClose：逛逛坑位（2026-12-11 站长口径）不挂叉——那一格的定位是「安静混在作品里」，
  // 叉号等于举牌说这是广告；卡上仍有右下角「不看这个」圆钮，访客要屏蔽照旧能屏蔽。
  const xBtn = o.noClose ? '' : `<button class="promo-x" type="button" data-ad-close="${escapeHtml(a.id)}"
      aria-label="不想看，关掉这条推荐" title="不想看，关掉">
      <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2 2l8 8M10 2l-8 8" /></svg>
    </button>`;
  // 灯火自荐位在作品网格里「当成正常作品」（站长 2026-11-17 口径）：
  // 服务端随广告下发了作品快照 work 时，直接用作品卡模板渲染，交互跟旁边作品一致——
  // 没有「打开链接」。只在外层挂 data-ad 供曝光/点击埋点用
  //（后台照常扣投放额度，灯火的消耗口径不变），不加 promo-card 类，
  // 于是 bindCardNode 会照常绑定点赞/收藏/分享/点开详情。
  // 2026-11-17 伪装时连右上角 × 一起去掉了，站长 11-20 发现关闭按钮没了要求找回：
  // 网格视图把 × 挂回封面右上角（和「自荐」角标同层），点击走全局 [data-ad-close]
  // 捕获委托，不会顺带弹出作品详情。列表行视图不加——行右侧本来就有
  // 点赞/收藏/「不看这个」一排圆钮，再塞一个 × 会挤在一起。
  // 角标 +「我也想推荐」入口 2026-11-18 恢复：角标让第一格不被当成最新作品；
  // 入口是原来推广卡就有的转化引导，伪装时不该一起删掉。
  // 没有 work 的情况（运营广告 / 外链单 / 老缓存没带快照）走下面原推广卡分支，保持旧行为。
  if (a.work && a.work.id) {
    // 2026-12-23：自荐卡常是首屏第一张（视觉首格），o.eager 时给它 fetchpriority=high、不懒加载
    let html = isRowView() ? listHtml(a.work) : cardHtml(a.work, o.eager ? { eager: true } : {});
    // 11-18 恢复角标：自荐位虽伪装成正常作品（可赞可藏可点详情），但要一眼看出它是推荐位，
    // 否则第一格会被误当成「最新第一条」。后台投单（source=admin）标「广告」，别混写。
    // 2026-12-10 运营广告角标走后台可配 badge，留空回落「广告」；自荐仍固定「自荐」。
    const flag = a.source === 'redeem' ? '自荐' : (a.badge || '广告');
    if (!o.noFlag) {
      if (isRowView()) {
        html = html.replace('<div class="row-title">',
          `<div class="row-title"><span class="promo-row-flag">${flag}</span>`);
      } else {
        // 2026-12-01 修：11-27 加的 LQIP 给封面容器挂了可选 style（--lqip），
        // 原先的精确字符串替换从此失配，自荐角标与 × 一起消失（站长截图反馈）。
        // 改成匹配开标签本身、原样拼回属性，LQIP 有无都能插。
        html = html.replace(/(<div class="card-img-wrap"[^>]*>)/,
          m => `${m}<span class="promo-flag${a.source === 'redeem' ? '' : ' is-ad'}">${flag}</span>${xBtn}`);
      }
    } else if (!isRowView()) {
      // 一盏位：不露「自荐」字样，但关闭叉照留（不想看这条时仍可关掉）
      html = html.replace(/(<div class="card-img-wrap"[^>]*>)/, m => `${m}${xBtn}`);
    }
    // 「我也想推荐自己的作品」：11-17 伪装成正常作品时连这句一起删了，11-18 补回。
    // 只给灯火自荐位（redeem）加，后台广告单不引导；点击走全站 [data-join-promote] 捕获委托。
    // 网格视图独立成行放卡片底脚最后——跟统计行挤一行会被省略号截断（2026-11-18 站长截图反馈）。
    if (a.source === 'redeem' && !o.noJoin) {
      const join = `<span class="promo-tip promo-join" data-join-promote title="用灯火给自己的作品换个推荐位">我也想推荐自己的作品 →</span>`;
      if (isRowView()) {
        html = html.replace('<div class="row-meta">', `<div class="row-meta">${join} · `);
      } else {
        // 挂在 card-body 末尾（末尾两个 </div> 是 card-body 和 .card 的闭合），正则失配兜底插到统计行前面
        const line = `<div class="promo-join-line">${join}</div>`;
        const next = html.replace(/(\s*<\/div>\s*<\/div>\s*)$/, `\n        ${line}$1`);
        html = next === html
          ? html.replace('<div class="card-meta card-foot">', `${line}<div class="card-meta card-foot">`)
          : next;
      }
    }
    // 给根节点补上 data-ad（埋点）+ 标记（点击委托认它），只在根节点第一个标签上补一次。
    // cardHtml/listHtml 模板开头有换行缩进，别用 ^ 锚点；根节点是唯一的
    // <div class="card" …> / <div class="work-row" …>（其余是 card-img/card-body 等），
    // 匹配到 class 的收尾引号后原样拼回，别把引号吃掉（否则整个标签属性错位）。
    return html.replace(/<div class="(?:card|work-row)"/, m =>
      m + ` data-ad="${escapeHtml(a.id)}" data-native-promo="1"`);
  }
  // 推荐（积分兑换）：默认点开作品详情弹窗；外链单（extUrl）整卡当链接、新标签打开
  const internal = !a.extUrl && (!!a.workId || /^\/w\//.test(String(a.url || '')));
  const id = a.workId || String(a.url || '').split('/w/')[1] || '';
  // 列表/无图视图：跟作品行同一套排版（一行缩略图 + 标题 + 一句话），
  // 不再塞网格大卡——不然一张手机截图竖图会把列表撑出老高
  if (isRowView()) {
    const open = internal
      ? `<div class="work-row promo-row" data-id="${escapeHtml(id)}" data-ad="${escapeHtml(a.id)}">`
      : `<a class="work-row promo-row promo-ext" href="${escapeHtml(a.url)}" target="_blank" rel="noopener nofollow sponsored" data-ad="${escapeHtml(a.id)}">`;
    return `${open}
      ${internal ? `<a class="card-link" href="/w/${escapeHtml(id)}" aria-label="查看《${escapeHtml(a.title)}》"></a>` : ''}
      ${a.image ? `<img class="row-thumb" src="${escapeHtml(imgUrl(a.image, 400))}" alt="${escapeHtml(a.title)}" loading="lazy" />` : `<span class="row-thumb row-thumb-empty"><span class="ico">${ic('megaphone')}</span></span>`}
      <div class="row-main">
        <div class="row-title">${o.noFlag ? '' : '<span class="promo-row-flag">自荐</span>'}<span class="row-name">${escapeHtml(a.title)}</span></div>
        ${a.desc ? `<div class="row-intro">${escapeHtml(a.desc)}</div>` : ''}
        <div class="row-meta">${promoAuthor ? `<span class="promo-author">作者 ${escapeHtml(promoAuthor)}</span> · ` : ''}${o.noJoin ? '' : (a.source === 'redeem' ? `<span class="promo-join" data-join-promote title="用灯火给自己的作品换个推荐位">我也想推荐自己的作品</span> · ` : '广告 · ')}${a.extUrl ? '打开链接 ↗' : '看看 →'}</div>
      </div>
      ${xBtn}
    </${internal ? 'div' : 'a'}>`;
  }
  // 推荐（积分兑换）：点开作品详情弹窗；运营广告：可能是外链，整卡当链接
  const open = internal
    ? `<div class="card promo-card" data-id="${escapeHtml(id)}" data-ad="${escapeHtml(a.id)}">`
    : `<a class="card promo-card promo-ext" href="${escapeHtml(a.url)}" target="_blank" rel="noopener nofollow sponsored" data-ad="${escapeHtml(a.id)}">`;
  return `${open}
      ${internal ? `<a class="card-link" href="/w/${escapeHtml(id)}" aria-label="查看《${escapeHtml(a.title)}》"></a>` : ''}
      <div class="card-img-wrap">
        ${a.image ? `<img class="card-img" src="${escapeHtml(imgUrl(a.image, 400))}" srcset="${imgSet(a.image)}" sizes="(max-width: 640px) 45vw, (max-width: 1024px) 30vw, 260px" alt="${escapeHtml(a.title)}" width="800" height="600" loading="lazy" />` : `<div class="promo-noimg"><span class="ico">${ic('megaphone')}</span></div>`}
        ${o.noFlag ? '' : '<span class="promo-flag">自荐</span>'}
      </div>
      <div class="card-body">
        <div class="card-title">${escapeHtml(a.title)}</div>
        ${a.desc ? `<div class="promo-desc">${escapeHtml(a.desc)}</div>` : ''}
        <div class="card-meta promo-foot">
          ${promoAuthor ? `<span class="promo-author">作者 ${escapeHtml(promoAuthor)}</span>` : ''}
          ${o.noJoin ? '' : (a.source === 'redeem'
            ? `<span class="promo-tip promo-join" data-join-promote title="用灯火给自己的作品换个推荐位">我也想推荐自己的作品</span>`
            : `<span class="promo-tip">${escapeHtml(a.badge || '广告')}</span>`)}
          <span class="promo-go">${a.extUrl ? '打开链接 ↗' : '看看 →'}</span>
        </div>
      </div>
      ${xBtn}
    </${internal ? 'div' : 'a'}>`;   // 站内卡是 <div>，外链卡才是 <a>，别一律用 </a> 收尾
}

// ---------- 发现页第一格（discover-first，2026-12-01 新位）：与首页第一格同口径 ----------
// 原生作品卡插在发现页 PC 网格第一张；只在「无筛选的默认逛法」下出现（有分类/平台/搜索时
// 用户带着明确目的来，信息流顶部让位给检索结果）。一条只显一条，关掉后从剩下的里再随机补。
function discoverPromoAds() {
  if (typeof discPcState === 'undefined') return [];
  if (discPcState.cat || discPcState.type || discPcState.q) return [];
  const closed = adClosedMap();
  const clicked = adClickedMap();
  const blocked = state.blocked || [];
  return (ADS || [])
    .filter(x => x.slot === 'discover-first' && (x.source === 'redeem' || x.source === 'admin'))
    .filter(a => !isAdClosed(a, closed))
    .filter(a => !isAdClickDone(a, clicked))
    .filter(a => {
      const wid = a.workId || String(a.url || '').split('/w/')[1] || '';
      return !wid || !blocked.includes(wid);
    });
}
function mountDiscoverPromo() {
  const g = $('discPcGallery');
  if (!g) return;
  const old = g.querySelector('.promo-slot');
  if (old) old.remove();
  const pool = discoverPromoAds();
  if (!pool.length) return;
  const ad = weightedPick(pool);
  const wrap = document.createElement('div');
  wrap.className = 'promo-slot';
  wrap.innerHTML = promoCardHtml(ad);
  wirePromoClick(wrap.firstElementChild);
  g.insertBefore(wrap, g.firstChild);
  observeAds(wrap);
}

// ---------- 发现页第二排「一盏」（2026-12-03 站长定，全量开放） ----------
// 与第一格自荐位是两条独立投放线：自荐卡照占第一排，一盏按网格实际列数随机落在第二排某一格。
// 列数取运行时 computed style（PC 4/3 列，窄屏 2 列），不写死；第一格有没有自荐卡都不影响
// 「第二排 = children[cols ~ 2cols-1]」这个区间——自荐卡本身占掉了第一排的一格。
// 可见范围与自荐位一致：只在无筛选的默认逛法里出现；多条在投时进页面随机挑一条，浏览期间不切换。
function discoverLampAds() {
  if (typeof discPcState === 'undefined') return [];
  if (discPcState.cat || discPcState.type || discPcState.q) return [];
  const closed = adClosedMap();
  const clicked = adClickedMap();
  const blocked = state.blocked || [];
  return (ADS || [])
    .filter(x => x.slot === 'discover-lamp' && (x.source === 'redeem' || x.source === 'admin'))
    .filter(a => !isAdClosed(a, closed))
    .filter(a => !isAdClickDone(a, clicked))
    .filter(a => {
      const wid = a.workId || String(a.url || '').split('/w/')[1] || '';
      return !wid || !blocked.includes(wid);
    });
}
function mountDiscoverLamp() {
  const g = $('discPcGallery');
  if (!g) return;
  const old = g.querySelector('[data-discover-lamp]');
  if (old) old.remove();
  const pool = discoverLampAds();
  if (!pool.length) return;
  const cols = Math.max(1, (getComputedStyle(g).gridTemplateColumns || '').split(/\s+/).filter(Boolean).length);
  if (g.children.length < cols) return;   // 不足一排就不硬插到第一排去
  const ad = weightedPick(pool);
  const wrap = document.createElement('div');
  wrap.className = 'lamp-slot';
  wrap.setAttribute('data-discover-lamp', '');
  // 站长明确：这位的卡片不显示「自荐」标识；其余按正常作品卡交互（点赞/收藏/详情）。
  wrap.innerHTML = promoCardHtml(ad, { noFlag: true, noJoin: true });
  const node = wrap.firstElementChild;
  if (!node) return;
  wirePromoClick(node);
  const anchor = g.children[cols + Math.floor(Math.random() * cols)];
  if (anchor) g.insertBefore(wrap, anchor);
  else g.appendChild(wrap);
  observeAds(wrap);   // 进视野才报曝光，后台按 1 盏/次扣展示额度
}

// ---------- 企业合作工具卡（2026-11-17）----------
// 作品流里出现的「工具」卡：和作品卡同一套骨架，但角标、底色、底脚文案都不一样，
// 一眼能看出它不是某位作者做的作品；点击直接外跳（新标签），不套作品详情弹窗。
// 数据来自 /api/tools 里带 feed:true、且没勾「企业认证」的条目：它是推广位，不是作品，
// 不进榜单、不进期刊计分、不进编年史、不参与「共 N 件」（只指未认证工具；认证产品已入作品池）。
// 2026-11-22 起勾了企业认证的条目已在服务端同步成普通作品（进榜单 / 随便逛逛 / 可点赞收藏评论），
// 这里必须跳过，否则同一个产品会在首页出现两张卡：一张作品卡、一张工具推广卡。
// 2026-11-18 加「不再提示此工具」：弹窗里点了就记 localStorage，这条工具不再进流。
const TOOL_HIDE_KEY = 'toolFeedHidden';
function toolFeedHiddenSet() {
  try {
    const arr = JSON.parse(localStorage.getItem(TOOL_HIDE_KEY) || '[]');
    return Array.isArray(arr) ? new Set(arr.map(String)) : new Set();
  } catch (e) { return new Set(); }
}
function hideToolFeed(id) {
  if (!id) return;
  let arr = [];
  try { arr = JSON.parse(localStorage.getItem(TOOL_HIDE_KEY) || '[]'); } catch (e) { arr = []; }
  if (!Array.isArray(arr)) arr = [];
  const s = String(id);
  if (!arr.includes(s)) arr.push(s);
  try { localStorage.setItem(TOOL_HIDE_KEY, JSON.stringify(arr)); } catch (e) {}
}
function toolFeedItems() {
  if (!isPlainListView()) return [];
  const hidden = toolFeedHiddenSet();
  return (state.tools || []).filter(t => t && t.feed && !t.cert && t.active !== false && !hidden.has(String(t.id || '')));
}
function toolFootText(t) {
  return [t.cert ? '企业认证' : '', t.partner ? '合作' : ''].filter(Boolean).join(' · ') || '工具推荐';
}
function toolCardHtml(t) {
  const letter = escapeHtml(String(t.name || '?').trim().slice(0, 1).toUpperCase());
  const flag = t.cert ? '工具 · 企业认证' : '工具';
  if (isRowView()) {
    return `<a class="work-row tool-row" data-tool-id="${escapeHtml(t.id || '')}" href="${escapeHtml(t.url)}" target="_blank" rel="noopener nofollow sponsored">
      <span class="row-thumb tool-thumb">${letter}</span>
      <div class="row-main">
        <div class="row-title"><span class="tool-row-flag">${flag}</span><span class="row-name">${escapeHtml(t.name)}</span></div>
        ${t.desc ? `<div class="row-intro">${escapeHtml(t.desc)}</div>` : ''}
        <div class="row-meta">${escapeHtml(toolFootText(t))} · 外部链接</div>
      </div>
      <span class="tool-go">去看看 →</span>
    </a>`;
  }
  return `<a class="card tool-card" data-tool-id="${escapeHtml(t.id || '')}" href="${escapeHtml(t.url)}" target="_blank" rel="noopener nofollow sponsored">
      <div class="card-img-wrap">
        <div class="tool-head"><span class="tool-logo">${letter}</span></div>
        <span class="tool-flag">${flag}</span>
      </div>
      <div class="card-body">
        <div class="card-title">${escapeHtml(t.name)}</div>
        ${t.desc ? `<div class="tool-desc">${escapeHtml(t.desc)}</div>` : ''}
        <div class="card-meta tool-foot">
          <span class="tool-tip">${escapeHtml(toolFootText(t))}</span>
          <span class="tool-go">去看看 →</span>
        </div>
      </div>
    </a>`;
}

// ---------- 工具详情弹窗（2026-11-17）----------
// 作品流的工具卡点开先弹这个，而不是「嗖」一下把人甩到外站——用户以为是作品点进来，
// 直接外跳会懵。弹窗里说清「这是什么 + 企业合作产品不是作品」，再由底部的按钮明确外跳。
// 卡片本身仍是 <a href>：中键、Ctrl+点、右键复制链接照旧能用。
let TD_CUR = null;
function openToolDetail(t) {
  if (!t || !toolModal) return;
  TD_CUR = t;
  const letter = String(t.name || '?').trim().slice(0, 1).toUpperCase();
  $('tdLogo').textContent = letter;
  $('tdFlag').textContent = t.cert ? '工具 · 企业认证' : '工具';
  $('tdName').textContent = t.name || '';
  $('tdDesc').textContent = t.desc || '';
  const paras = String(t.detail || '').split(/\n+/).map(s => s.trim()).filter(Boolean);
  $('tdBody').innerHTML = paras.length
    ? paras.map(p => `<p>${escapeHtml(p)}</p>`).join('')
    : `<p>${escapeHtml(t.desc || '')}</p>`;
  const go = $('tdGo');
  go.href = t.url || '#';
  go.textContent = `去 ${t.name || '产品主页'} 看看 ↗`;
  showModal(toolModal);
}
function closeToolDetail() {
  if (!toolModal) return;
  hideModal(toolModal);
  TD_CUR = null;
}
// 插在「第三个以后」的随机一格（第 4..N 张卡后面，每次重挂重新随机）：不固定在第 5 格，
// 免得用户摸出规律把它当固定广告位。多条候选时随机挑一条，各家机会均等。
// 屏上作品不足 4 张（含「全站的作品你都看过了」空状态）时不插：孤零零一张工具卡
// 挂在空列表/尾巴上，看着像凑数（2026-11-18 站长拍板）。
// 2026-11-17 站长拍板：三种排序（随便逛逛/最新/最热）都插。原来只给最新/最热插，
// 而「随便逛逛」才是默认排序，等于合作位几乎拿不到曝光。跟首屏推荐卡不冲突——那张在第 1 格。
const TOOL_FEED_AFTER = 3;   // 最早插在第 3 张卡（0 起）后面 = 视觉第 4 格
function mountToolCards() {
  if (!gallery) return;
  gallery.querySelectorAll('.tool-slot').forEach(n => n.remove());
  const items = toolFeedItems();
  if (!items.length) return;
  const cards = gallery.querySelectorAll('.card, .work-row');
  if (cards.length <= TOOL_FEED_AFTER) return;   // 看完了/作品太少：不插
  const t = items[Math.floor(Math.random() * items.length)];
  const wrap = document.createElement('div');
  wrap.className = 'tool-slot';   // 不能复用 .promo-slot：mountListPromo 会 querySelector('.promo-slot') 把它一起删掉
  wrap.innerHTML = toolCardHtml(t);
  // 左键单击先弹「工具详情」，中键/Ctrl+点/右键另存链接还是浏览器原生行为
  wrap.addEventListener('click', (e) => {
    const a = e.target.closest('a.tool-card, a.tool-row');
    if (!a) return;
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    openToolDetail(t);
  });
  const idx = TOOL_FEED_AFTER + Math.floor(Math.random() * (cards.length - TOOL_FEED_AFTER));
  const anchor = cards[idx];
  if (anchor && anchor.nextSibling) gallery.insertBefore(wrap, anchor.nextSibling);
  else gallery.appendChild(wrap);
}

// 插到第一格（第一件是置顶作品时排它后面，别抢运营手动置顶的位）
// 一次只显 1 条：多条在投时随机挑一条（各家机会均等），浏览期间静止不切换；
// 访客叉掉当前条后 closeAd 重跑这里，从剩下的里再随机挑一条补上。
function mountListPromo() {
  if (!gallery) return;
  if (state.sort === 'wander') return;   // 随便逛逛自己插首屏推荐卡（mountWanderPromo），别走这里重复插
  // 2026-12-08 修：首屏广告是随 #dm-boot 直出的，loadAds() 可能早于 /api/works 回来；
  // 这时 gallery 里只有「正在点亮橱窗」占位，插卡就会出现「点灯动画 + 一张自荐卡」的
  // 半加载画面（站长截图）。数据到齐后 loadWorks() 会再调一次这里统一补挂，位置不变。
  if (gallery.querySelector('.dm-load')) return;
  const old = gallery.querySelector('.promo-slot');
  if (old) old.remove();
  const ad = listPromoAd();
  if (!ad) return;
  const wrap = document.createElement('div');
  wrap.className = 'promo-slot';
  wrap.innerHTML = promoCardHtml(ad, { eager: true });   // 首屏第一张（自荐卡）：高优先级加载封面
  wirePromoClick(wrap.firstElementChild);
  const first = gallery.querySelector('.card, .work-row');
  // 2026-12-13 站长：原来顺序是「自荐 → 广告 → 作品」，看完一张作品模样的自荐卡紧接着一块
  // 谷歌广告，观感很跳。改成自荐排到广告后面：「广告 → 自荐 → 作品」，广告单独打头，
  // 自荐跟后面的作品连成一片。广告 <ins> 一秒都不能挪（挪了就重载、填不满），只把新建的 wrap 插到它后面。
  // 置顶作品优先的老规矩不动：真有置顶时仍排在它后面（那一位站长手动顶的，比自荐位硬）。
  const adCell = gallery.firstElementChild && gallery.firstElementChild.classList.contains('ad-cell')
    ? gallery.firstElementChild : null;
  if (first && first.querySelector('.pin-badge') && first.nextSibling) gallery.insertBefore(wrap, first.nextSibling);
  else if (adCell) gallery.insertBefore(wrap, adCell.nextSibling);   // nextSibling 为 null 时等同 appendChild，空列表也对
  else if (first) gallery.insertBefore(wrap, first);
  else gallery.appendChild(wrap);
  observeAds(wrap);   // 真正曝光埋点：卡滚进视野才算一次，同一次浏览只报一次
}

// 首格推荐卡点击：站内卡点开作品详情；运营外链卡本身是 <a>，只记点击。
function wirePromoClick(node) {
  if (!node) return;
  // 正常作品卡形态的自荐位：点击/详情交给 bindCardNode，点击埋点走 document 全局委托
  //（见 data-native-promo 那段），这里不重复挂，否则一次点击弹两遍详情。
  if (node.dataset.nativePromo === '1') {
    bindCardNode(node);   // 首屏这张挂载时可能晚于 loadWorks 的 bindCards，这里补绑（bindCardNode 幂等）
    return;
  }
  if (node.classList.contains('promo-ext')) {
    node.addEventListener('click', () => adTrack(node.dataset.ad, 'click'));
  } else {
    node.addEventListener('click', e => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;   // 交给浏览器开新标签
      e.preventDefault();
      adTrack(node.dataset.ad, 'click');
      if (node.dataset.id) openWork(node.dataset.id);
    });
  }
}

// 随便逛逛首屏：复用首页第一格那张推荐卡，插到网格最前面（只插一张）。
// 它只是展示位——wanderObserve 跳过 .promo-card、曝光走 adTrack，绝不污染 n；
// 拔掉 data-id 让随便逛逛的曝光观测/去重/点进详情统计都不把它当作品。
function mountWanderPromo() {
  const g = $('gallery');
  if (!g) return;
  if (g.querySelector('.promo-slot')) return;   // 已插，不重复（首格推荐卡统一用 .promo-slot 包裹）
  const a = listPromoAd();
  if (!a) return;
  const wrap = document.createElement('div');
  wrap.className = 'promo-slot';
  wrap.innerHTML = promoCardHtml(a, { eager: true });   // 首屏第一张：高优先级加载封面
  const node = wrap.firstElementChild;
  if (!node) return;
  wireWanderPromo(node, a);   // 去 data-id、接点击/曝光、记一次看过
  // 2026-12-13 站长：跟普通列表同一口径，自荐卡插到首页广告格（.ad-cell）后面；
  // 广告没拿到创意时 CSS 的 order:99 会把它压到队尾，这张卡照样是视觉第一张，首排不留空洞。
  const adCell = g.firstElementChild && g.firstElementChild.classList.contains('ad-cell')
    ? g.firstElementChild : null;
  g.insertBefore(wrap, adCell ? adCell.nextSibling : g.firstChild);
}

// 随便逛逛：首屏之外的批次里随机插几张「作者灯火自荐位」卡（= 推荐，绝非后台广告）。
// 只插 source==='redeem'（作者用灯火换的曝光），绝不插 source==='admin' 后台广告；
// 优先推给「没看过的人」：排除本地已关闭的，其余按本机看过次数最少优先；
// 展示频控（每访客每天 3 次 / 代投每 IP 7 次）由服务端按 vid/IP 判定并在下发时剔除，前端不再做硬拦截。
// 同一次浏览不重复插同一张；带小「推荐」角标、走 adTrack 曝光、wanderObserve 跳过 —— 绝不污染 n。
const WANDER_PROMO_PER_BATCH = 1;            // 每批(约一屏)最多插几张，保持稀疏，别太多
let wanderInsertedPromoIds = new Set();      // 本页会话已插过的推荐卡 id，避免重复
// 同一件作品可能同时投了多个位（首屏 list-first + 榜单 rank + 详情 detail），
// 只按广告条目去重会让它在一次浏览里出现两三次，同一张脸硬塞给同一个人。
// 再按作品收一道：一个作品在一次浏览里最多露一次（首屏已插过的，后面批次全排掉）。
const wanderInsertedPromoWorkIds = new Set();
function promoWorkKey(a) {
  return a.workId || String(a.url || '').split('/w/')[1] || '';
}

function wanderPromoPool() {
  const closed = adClosedMap();
  const clicked = adClickedMap();
  const blocked = state.blocked || [];
  const pool = (ADS || []).filter(a =>
    a.source === 'redeem' &&                          // 只投作者自荐位（灯火兑换），不是后台广告
    a.slot !== 'list-first' &&                        // 首屏那张已经在最前面了，别重复
    !wanderInsertedPromoIds.has(a.id) &&              // 本次浏览插过这条了（下面还有按作品的兜底，这里先收一道）
    !String(a.slot || '').startsWith('mini-') &&      // 小程序专属槽位不进网页随便逛逛
    !(a.workId && blocked.includes(a.workId)) &&      // 用户屏蔽过的作品不插
    !isAdClosed(a, closed) &&                         // 本地关过的不再出现
    !isAdClickDone(a, clicked) &&                     // 点击包：本机点过一次就不再推
    !(promoWorkKey(a) && wanderInsertedPromoWorkIds.has(promoWorkKey(a)))  // 同一作品本次浏览只插一次
  );
  return pool;
}

// ---------- 随便逛逛「坑位」（2026-12-11，站长定）----------
// 规则：每 5 行（PC 6 列≈30 张、手机 2 列≈10 张，按当前网格列数折算）算一组坑位槽：
//   · 最多 3 张「在投作品」卡：额外插入，走 promoCardHtml + adTrack 曝光计费（作者花钱投的，
//     这里露出按曝光扣它的投放额度，不白送）；同一作品本批已有就不重复插，避免一张脸出现两次。
//   · 坑位卡不挂任何标（2026-12-11 站长口径「悄咪咪」）：没有「自荐」角标、没有右上角叉、
//     没有「我也想推荐」入口，原来那枚「合作」小标也撤了——卡面必须跟旁边普通作品一模一样。
//     CPA/CPS 的差别只留在服务端取卡加权（CPA×3 / 在投×2 / CPS×1），页面上一个字都不露。
//   · 素材不足不硬凑（当前全站在投很少）：缺的坑位直接由普通作品补位，绝不为了凑数重复推同一条。
const WANDER_PIT_PROMO_MAX = 3;     // 每组最多几张在投卡
const WANDER_PIT_ROWS = 5;          // 每几行算一组坑位

// 逛逛坑位里的在投卡（2026-12-11 站长口径「悄咪咪」）
// 逛逛坑位里的在投卡（2026-12-11 站长口径「悄咪咪」）：不挂「自荐」角标、不挂右上角叉、
// 不挂「我也想推荐自己的作品」入口——坑位要长得跟旁边作品一模一样，别一眼看出是买的曝光。
// 曝光/点击照旧记在投放单上（data-ad + data-native-promo 不动），钱照扣，只是不举牌。
// 首屏第一格（mountWanderPromo）保持原样：那是站长 11-18 明确要标的推荐位，不在这次口径里。
function wanderPitPromoHtml(a) {
  return promoCardHtml(a, { noFlag: true, noJoin: true, noClose: true });
}

// 组装本批 HTML：按「每组 gap 件作品」分块处理——
//   ① 坑位卡不挂标（见上，2026-12-11 站长口径）；
//   ② 组内均匀分散插入最多 WANDER_PIT_PROMO_MAX 张在投卡（额外追加，走 adTrack 计费）。
// 分散而非堆在组尾：堆一起会像一串广告带，实测观感差、也违背「每隔5行挑几个位置」的本意。
function buildWanderBatchHtml(works, allowPromos) {
  const isRow = isRowView();
  // 2026-12-23 首屏提速：随便逛逛首批只露 3 行（4 列 12 张 / 3 列 9 张），但以前整批 39 张全按 lazy 发，
  // 第一张也没有 fetchpriority=high（loadWorks 分支有、wander 分支漏了）。前 8 张按 eager 发，首屏图优先拉。
  const items = works.map((w, i) => wanderCardHtml(w, i < 8 ? { eager: true } : {}));
  if (!items.length) return '';
  // 「每隔 5 行」按 PC 网格 6 列×5 行≈30 张折算；手机列表一行一张，同样按 30 张分组，
  // 否则在投卡密度会爆到 60%，与「稀疏露出」的本意相反。
  const cols = isRow ? 6 : Math.max(1, galleryCols());
  const gap = Math.max(WANDER_PIT_ROWS, cols * WANDER_PIT_ROWS);   // 一组坑位覆盖的作品张数（约30）

  // 在投素材队列：本批没出现、本页会话没插过的自荐位，按作品 key 去重
  const batchIds = new Set(works.map(w => w.id));
  const promoQueue = [];
  if (allowPromos && typeof wanderPromoPool === 'function') {
    const seen = new Set();
    for (const a of wanderPromoPool()) {
      if (a.workId && batchIds.has(a.workId)) continue;
      const key = promoWorkKey(a) || a.id;
      if (!key || seen.has(key) || wanderInsertedPromoWorkIds.has(key)) continue;
      seen.add(key);
      promoQueue.push(a);
      if (promoQueue.length >= 12) break;   // 够两组用即可，别一次备太多
    }
  }

  const out = [];
  let pqi = 0;
  for (let gStart = 0; gStart < items.length; gStart += gap) {
    const gEnd = Math.min(items.length, gStart + gap);
    // ① 不再给任何作品挂角标：站长 2026-12-11 口径「悄咪咪」——连原来的「合作」小标也一起去掉，
    // 坑位里只多几张在投卡，卡面跟旁边普通作品一模一样。
    // ② 本组要插几张在投卡 + 分散到组内哪些作品之后
    const wantPromo = Math.min(WANDER_PIT_PROMO_MAX, promoQueue.length - pqi);
    const groupLen = gEnd - gStart;
    // 计算插入点（相对组内偏移，升序）：均匀铺开，避免都挨在一起
    const insertAfter = [];
    if (wantPromo > 0 && groupLen > 0) {
      for (let k = 1; k <= wantPromo; k++) {
        insertAfter.push(Math.floor((groupLen * k) / (wantPromo + 1)));   // 组内第 n 件作品之后
      }
    }
    let ii = 0;
    for (let j = gStart; j < gEnd; j++) {
      out.push(items[j]);
      const rel = j - gStart + 1;   // 已铺到组内第几件（1-based）
      while (ii < insertAfter.length && rel === insertAfter[ii] && pqi < promoQueue.length) {
        out.push(wanderPitPromoHtml(promoQueue[pqi]));
        pqi++;
        ii++;
      }
    }
    // 组尾把没插完的补上（组太短、插入点落在末尾之外时兜底，别丢卡）
    while (ii < insertAfter.length && pqi < promoQueue.length) {
      out.push(wanderPitPromoHtml(promoQueue[pqi]));
      pqi++;
      ii++;
    }
  }
  return out.join('');
}

function wireWanderPromo(node, a) {
  const id = a.workId || String(a.url || '').split('/w/')[1] || '';
  node.dataset.wired = '1';
  // 正常作品卡形态的自荐位：保留 data-id，让它跟真作品一样被点赞/收藏/点开详情；
  // 点击埋点走 document 全局委托（data-native-promo），这里不挂 click、不拔 data-id。
  if (node.dataset.nativePromo === '1') {
    bindCardNode(node);   // 首屏 mountWanderPromo 晚于 bindCards，这里补绑（bindCardNode 幂等）
  } else {
    node.removeAttribute('data-id');           // 老推广卡不是作品，别被 wander 曝光/去重/点进详情误当作品
    if (node.classList.contains('promo-ext')) {
      node.addEventListener('click', () => adTrack(node.dataset.ad, 'click'));   // 外链卡：整卡即链接
    } else {
      node.addEventListener('click', e => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;   // 交给浏览器开新标签
        e.preventDefault();
        adTrack(node.dataset.ad, 'click');
        if (id) openWork(id);                  // 站内作品：点开详情
      });
    }
  }
  if (adObserver) adObserver.observe(node);
  else observeAds(document);
  wanderInsertedPromoIds.add(a.id);
  if (id) wanderInsertedPromoWorkIds.add(id);   // 记作品，同一作品换了投放位也不再插第二次
}

function wireWanderPromos(g) {
  g.querySelectorAll('.promo-card, .promo-row, [data-native-promo]').forEach(node => {
    if (node.dataset.wired === '1') return;
    const a = (ADS || []).find(x => x.id === node.dataset.ad);
    if (a) wireWanderPromo(node, a);
  });
}

// 点击埋点：用事件委托，广告是新渲染出来的也能记到。
// 必须走捕获阶段：首页第一格的整张卡自己挂了 click（点开作品详情），
// 叉号要在事件到达卡片之前拦下并 stopPropagation，否则会「关掉广告的同时弹出作品详情」。
document.addEventListener('click', e => {
  // 关闭按钮（不在 a 里，不会被算成点击广告）
  const x = e.target.closest && e.target.closest('[data-ad-close]');
  if (x) {
    e.preventDefault();
    e.stopPropagation();
    closeAd(x.dataset.adClose);
    return;
  }
  // 灯火自荐位的「正常作品卡」形态：只记点击埋点，不拦事件、不开详情——
  // 这张卡已经被 bindCardNode 当普通作品绑好了（点开详情 / 点赞 / 收藏 / 分享都走它）。
  // 操作区里的按钮（点赞/收藏）不算「点进广告」，排除掉免得刷点击额。
  const native = e.target.closest && e.target.closest('[data-native-promo]');
  if (native && native.dataset.ad && !e.target.closest('.card-actions')) {
    adTrack(native.dataset.ad, 'click');
  }
  const a = e.target.closest && e.target.closest('a.ad-card');
  if (!a || !a.dataset.ad) return;
  adTrack(a.dataset.ad, 'click');
  // 站内作品的推荐位：原地弹详情（压一条历史），关掉就回到当前这页——
  // 别整页跳 /w/xxx，那样关详情时没有来源可回，只能兜底回首页。
  if (a.dataset.adWork) {
    e.preventDefault();
    openWork(a.dataset.adWork);
  }
}, true);

// 推荐位的「我也想推荐自己的作品」入口 + 空位「虚位以待」示例条：
// 全站委托一次，统一走 openRedeem()（直接跳独立页 /promote，未登录也能先看效果）。
// 必须走捕获阶段（同下方叉号）：推荐卡整卡挂了 click 点开作品详情，
// 冒泡阶段的话事件先到卡片节点弹了作品详情，这里再 stopPropagation 已经晚了。
document.addEventListener('click', e => {
  const j = e.target.closest && e.target.closest('[data-join-promote]');
  if (!j) return;
  e.preventDefault();
  e.stopPropagation();
  openRedeem();
}, true);

// 2026-12-17 站长：内测中入口（如首页梦友推荐的「点亮我的作品」）点击只轻提示，不跳转、不弹窗。
// 走捕获阶段，避免父级卡片/导航委托抢先处理；文案取 data-beta-toast，缺省「功能内测中」。
document.addEventListener('click', e => {
  const t = e.target.closest && e.target.closest('[data-beta-toast]');
  if (!t) return;
  e.preventDefault();
  e.stopPropagation();
  showToast(t.getAttribute('data-beta-toast') || '功能内测中');
}, true);

// 服务端渲染的作品页（搜索引擎落地页）上的按钮：单独委托一次，
// 否则从搜索进来的人点了「访问/下载」全落在统计之外——那批人恰恰是最真实的用户
document.addEventListener('click', e => {
  const a = e.target.closest && e.target.closest('#seoContent a[data-act]');
  if (!a) return;
  const m = zmPath().match(/^\/w\/([A-Za-z0-9_-]+)/);
  if (m) trackAction(m[1], a.dataset.act, a.dataset.atype);
}, true);

// 后台改了广告 → 前台静默换掉（不用手动刷新）
(function watchAdChanges() {
  const refresh = () => loadAds();
  if ('BroadcastChannel' in window) {
    try {
      const bc = new BroadcastChannel('dm-sync');
      bc.onmessage = e => { if (e.data === 'ads-changed') refresh(); };
    } catch { /* ignore */ }
  }
  window.addEventListener('storage', e => { if (e.key === 'dm_ads_changed') refresh(); });
})();


// 形态由后台管理：从接口拿名称 + 图标，动态渲染投稿 chips 与筛选下拉
