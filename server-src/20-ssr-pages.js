// ================= 页面渲染（SEO 友好的服务端渲染外壳） =================
const INDEX_TPL = path.join(__dirname, 'frontend', 'index.html');
let tplCache = { stamp: '', html: '', checkedAt: 0 };

// ---------- 全站公共站头（2026-11-25）----------
// 唯一数据源是 frontend/site-shell.html：首页只取其中的导航链接注入 .nav-tabs，
// 独立页（medals / mascots / musicbox / appeal）整段 header 由服务端替换掉手写的轻量版。
// 以后加导航项 / 改文案 / 改提示气泡，只改那一个文件，首页和独立页一起变。
const SITE_SHELL_TPL = path.join(__dirname, 'frontend', 'site-shell.html');
// 「更多」下拉里的可选占位项（小程序/公众号/App/开发者群）。
// 2026-12-19 站长定：全站「更多」菜单统一，只留 友情链接 / 标签广场 / 体验问卷 3 项；
// 这四项不管首页(spa)还是独立页(plain)都不再输出——之前只撤了首页、独立页还留着链接，
// 导致 /friends 等页面比首页多出 4 项，被站长抓到。各入口自有去处：小程序=首屏「小程序版更顺手」与页脚、
// App=页脚「客户端」组、公众号=页脚「订阅」组；开发者群弹窗及后台配置已于 2026-12-30 彻底下线。
// 占位符与 pickShellItem 留着，以后要加回只改这里一处。
const SHELL_MINI_ITEM = { spa: '', plain: '' };
const SHELL_GZH_ITEM = { spa: '', plain: '' };
const SHELL_APP_ITEM = { spa: '', plain: '' };
// 独立开发者产品交流村（微信群，2026-11-27 加的弹窗；2026-12-19 从「更多」菜单撤下，弹窗与后台群码配置保留）
const SHELL_GROUP_ITEM = { spa: '', plain: '' };
let siteShellCache = { stamp: 0, tpl: '' };
function readSiteShell() {
  let st = 0;
  try { st = fs.statSync(SITE_SHELL_TPL).mtimeMs; } catch { return ''; }
  if (siteShellCache.stamp !== st) {
    siteShellCache = { stamp: st, tpl: fs.readFileSync(SITE_SHELL_TPL, 'utf-8') };
  }
  return siteShellCache.tpl;
}
// 占位取值：spa/plain 显式给了空字符串就按空处理，不能用 || 兜底（'' 是 falsy，会把独立页链接漏到首页菜单）
function pickShellItem(map, kind) {
  return Object.prototype.hasOwnProperty.call(map, kind) ? map[kind] : (map.plain || '');
}
// 导航链接（纯 <a>/<button>，不含 .nav-tabs 外壳）：注入 index.html 已有的 .nav-tabs
function siteNavHtml(kind) {
  const tpl = readSiteShell();
  const begin = '<!--NAV_START-->', end = '<!--NAV_END-->';
  const a = tpl.indexOf(begin), b = tpl.indexOf(end);
  if (a < 0 || b < 0 || b < a) return '';
  return tpl.slice(a + begin.length, b).trim()
    .replace('<!--MINI_ITEM-->', pickShellItem(SHELL_MINI_ITEM, kind))
    .replace('<!--APP_ITEM-->', pickShellItem(SHELL_APP_ITEM, kind))
    .replace('<!--GZH_ITEM-->', pickShellItem(SHELL_GZH_ITEM, kind))
    .replace('<!--GROUP_ITEM-->', pickShellItem(SHELL_GROUP_ITEM, kind))
    // 撤下的项（首页的 App / 公众号）替换成空串，会把占位那一行留成空白行；压掉，免得菜单里出现空节点
    .replace(/(?:\r?\n[ \t]*){2,}/g, '\n');
}
// 整段站头：独立页用；先把导航段换成对应形态，再摘掉模板自己的注释
function siteHeaderHtml(kind) {
  const tpl = readSiteShell();
  const begin = '<!--NAV_START-->', end = '<!--NAV_END-->';
  const a = tpl.indexOf(begin), b = tpl.indexOf(end);
  if (a < 0 || b < 0 || b < a) return '';
  // 从真正的 <header> 标签开始、到 </header> 结束（2026-12-18）：模板在站头之后又加了页脚唯一源，
  // 若 slice 到末尾会把页脚一起带进来，独立页就会出现两个 footer。这里必须切在 </header>。
  const hStart = tpl.indexOf('<header class="site-header">'), hEnd = tpl.indexOf('</header>', hStart);
  if (hStart < 0 || hEnd < 0) return '';
  let out = tpl.slice(hStart, hEnd + '</header>'.length)
    .replace(tpl.slice(a, b + end.length), siteNavHtml(kind));
  return out.trim();
}
// 整段页脚（2026-12-18）：独立页用；唯一源是 site-shell.html 的 FOOTER_START/END。
// 只服务独立页——首页 index.html 不调 injectSiteShell，保持它那份带友链墙/徽章/主题按钮的完整页脚。
// 模板里 6 组文案已按首页对齐、交互按钮已降级成整页链接，这里原样取出即可，无 spa/plain 形态差异。
function siteFooterHtml() {
  const tpl = readSiteShell();
  const begin = '<!--FOOTER_START-->', end = '<!--FOOTER_END-->';
  const a = tpl.indexOf(begin), b = tpl.indexOf(end);
  if (a < 0 || b < 0 || b < a) return '';
  return tpl.slice(a + begin.length, b).trim();
}
// ---------- 百度统计已下线（2026-12-23 站长令）----------
// 原因：站内流量/行为/性能/报错统一以自建 Umami 为唯一口径，百度统计的 PV/UV 与之重复且口径不一
// （排除名单只管站内、百度按自己规则去重）。百度搜索资源平台的收录与推送不依赖 hm.js
// （推送走 tools/baidu-push.js 的 BAIDU_PUSH_TOKEN），去掉不影响收录。
// 原 BAIDU_HM_ID / BAIDU_HM_MARK / BAIDU_HM_TAG / injectBaiduHm() 及各页调用点已删除；
// 如需恢复，见备份 `_tmp/bak-baidu-rm-20261223/20-ssr-pages.js`。

// ---------- A7s 统计已下线（2026-12-23 站长令）----------
// a7s.ai 是境外脚本，国内实测 4~9s 慢/挂起，且服务端 AI 爬虫上报也依赖它的密钥。
// 站长 20:37 决定整体下掉：原 A7S_TAG / injectA7s 注入函数及各页调用点一并删除；
// 如需恢复，见备份 `_tmp/bak-a7s-slim-20261223/20-ssr-pages.js`。

// 独立页统一加工：换站头 + 引公共 CSS + 引公共脚本（登录态 / 高亮）
function injectSiteShell(html, kind) {
  if (!html) return html;
  const header = siteHeaderHtml(kind || 'plain');
  if (header) {
    // 新页面留 <!--SITE_HEADER--> 占位；老页面还没改的，直接把手写 <header> 整段换掉
    if (html.indexOf('<!--SITE_HEADER-->') >= 0) html = html.replace('<!--SITE_HEADER-->', header);
    else html = html.replace(/<header class="site-header">[\s\S]*?<\/header>/, header);
  }
  // 页脚（2026-12-18）：同站头口径，唯一源 site-shell.html。老页面手写的 <footer class="site-footer">
  // 整段换掉；新页面可留 <!--SITE_FOOTER--> 占位。privacy 这类没有页脚的页面正则不匹配，原样不动。
  const footer = siteFooterHtml();
  if (footer) {
    if (html.indexOf('<!--SITE_FOOTER-->') >= 0) html = html.replace('<!--SITE_FOOTER-->', footer);
    else html = html.replace(/<footer class="site-footer">[\s\S]*?<\/footer>/, footer);
  }
  // 同时引主站 style.css 的整页 SSR（/use、/c、/t 等）：公共站头 CSS 放在 style.css 前面，
  // 让 style.css 的 .site-header / .header-inner 等口径优先，只补 site-shell.css 独有的 .sh-* 样式。
  const shellCss = '<link rel="stylesheet" href="/site-shell.css" />';
  if (html.indexOf(shellCss) < 0) {
    if (html.indexOf('href="/style.css"') >= 0) {
      html = html.replace(/(<link rel="stylesheet" href="\/style\.css")/, shellCss + '\n  $1');
    } else {
      html = html.replace('</head>', shellCss + '\n</head>');
    }
  }
  // 中英文切换（2026-12-03）：所有独立页共用同一套文案词典与「中 / EN」胶囊。
  // 版本号按文件 mtime 走，改 i18n.js 后浏览器自动换 URL，不用用户手动清缓存。
  // /global 页会自己跳过初始化（它本来就是全英文页，有自己的回程入口）。
  html = html.replace('</body>', '<script src="/site-shell.js"></script>\n<script defer src="/i18n.js?v=' + assetVer('i18n.js') + '"></script>\n<script defer src="/umami-auto.js"></script>\n</body>');
  // 全站置顶横幅（2026-12-07）：独立页也挂同一条，位置在站头之上，和 SPA 页口径一致。
  return injectTopBanner(html);
}

// 静态资源版本号：HTML 里引用的本地 css/js 统一带 ?v=<文件mtime>，
// 文件一更新 URL 即变化 → 命中 1 年强缓存（immutable），省掉每次访问的 4~5 次 304 往返
const assetVerCache = {};
function assetVer(name) {
  try {
    const st = fs.statSync(path.join(__dirname, 'frontend', name));
    assetVerCache[name] = Math.floor(st.mtimeMs);
  } catch { assetVerCache[name] = assetVerCache[name] || Date.now(); }
  return String(assetVerCache[name]);
}
function withAssetVer(html) {
  return html.replace(/(src|href)="\/([A-Za-z0-9_\-./]+\.(?:css|js))"/g, (m, attr, name) => {
    try { fs.accessSync(path.join(__dirname, 'frontend', name)); } catch { return m; }  // 外链/不存在的文件不动
    return `${attr}="/${name}?v=${assetVer(name)}"`;
  });
}

// 模板 + 静态资源的时间戳签名：任一份 css/js 改动都会让它变化
// （只用来判断「要不要重新注入版本号」，本身不做缓存决策）
function tplStamp() {
  let max = 0;
  try { max = fs.statSync(INDEX_TPL).mtimeMs; } catch { return ''; }
  // 公共站头模板改了也要让首页缓存失效（它自己的 CSS/JS 已由下面的目录扫描覆盖）
  try { const m = fs.statSync(SITE_SHELL_TPL).mtimeMs; if (m > max) max = m; } catch { /* 没这个文件就跳过 */ }
  const dir = path.join(__dirname, 'frontend');
  try {
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith('.css') && !f.endsWith('.js')) continue;
      try {
        const m = fs.statSync(path.join(dir, f)).mtimeMs;
        if (m > max) max = m;
      } catch { /* 单个文件读不到就跳过 */ }
    }
  } catch { /* 目录读不到就用模板时间戳 */ }
  return String(Math.floor(max));
}

const CRITICAL_CSS = path.join(__dirname, 'frontend', 'critical.css');
let criticalCache = { mtime: 0, css: '' };

// 可选优化：若 frontend/critical.css 存在（tools/build-critical.js 生成），就内联进 HTML 的
// <!--CRITICAL_CSS--> 占位处。目前该文件未启用——实测关键 CSS + 异步 style.css 虽然把
// FCP 提前了 2.6s，但 SSR 索引块被 JS 渲染替换时会多一次大位移（CLS 0.07→0.36），得不偿失。
// 保留这套机制是为了以后若重构掉那次位移，启用时只需跑一遍生成脚本。
function criticalCssTag() {
  try {
    const st = fs.statSync(CRITICAL_CSS);
    if (st.mtimeMs !== criticalCache.mtime) {
      criticalCache = { mtime: st.mtimeMs, css: fs.readFileSync(CRITICAL_CSS, 'utf-8') };
    }
  } catch { return ''; }   // 没有生成过就跳过，退化成原来的阻塞加载
  if (!criticalCache.css) return '';
  return `<style id="critical-css">\n${criticalCache.css}\n</style>`;
}

// ---------- 全站置顶横幅：服务端直出（2026-12-07）----------
// 独立于站头、在最顶端，登录/游客都可见。样式与关闭逻辑都内联在这段 HTML 里，
// 所以首页（app.js）和独立页（不引 app.js）都能用同一份，不用两边各写一套。
// 关过的横幅由紧随其后的同步脚本按 key 隐藏——脚本在首帧绘制前执行，不会闪一下。
function topBannerHtml() {
  // 2026-12-09：站头横幅位开放投放——有在投的作品卡就先展示它（带「作者自荐」眉标），
  // 没有投放时回落到后台「置顶横幅」公告。两者共用同一条，一次只挂一条。
  const promo = activeAds().filter(a => adMatchesSlot(a, 'top-banner'));
  // 多人同投：进页面随机挑一条（与 onePerView 同口径），刷新可能换人。
  const ad = promo.length ? promo[Math.floor(Math.random() * promo.length)] : null;
  const banner = (!ad && Array.isArray(topBanners))
    ? topBanners.find(x => x && x.active !== false && (x.title || x.badge || x.text))
    : null;
  if (!ad && !banner) return '';
  function e(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  }
  // 统一成一套字段：作品卡走「作者自荐」，公告走后台配的徽章/文案。
  const adId = ad ? String(ad.id) : '';
  const key = e(ad ? ('ad-' + ad.id) : (banner.key || ''));
  const cover = ad && ad.image
    ? '<img class="zm-tb-cover" src="' + e(ad.image) + '" alt="" loading="lazy" />'
    : '';
  // 2026-12-21：运营广告（source=admin）的眉标/默认按钮走后台配的 badge / 「了解更多」，
  // 只有灯火自荐位才固定露「作者自荐」「看看这个作品」。
  const badgeTxt = ad
    ? (ad.source === 'redeem' ? '作者自荐' : (ad.badge || '广告'))
    : (banner.badge || '');
  const badge = badgeTxt ? '<span class="zm-tb-badge">' + e(badgeTxt) + '</span>' : '';
  const titleTxt = ad ? (ad.title || '') : (banner.title || '');
  const title = titleTxt ? '<strong class="zm-tb-title">' + e(titleTxt) + '</strong>' : '';
  const textTxt = ad ? (ad.desc || '') : (banner.text || '');
  const text = textTxt ? '<span class="zm-tb-text">' + e(textTxt) + '</span>' : '';
  const link = ad ? (ad.url || '') : (banner.link || '');
  const ctaTxt = ad ? (ad.cta || (ad.source === 'redeem' ? '看看这个作品' : '了解更多')) : (banner.cta || '去看看');
  // link 为空（2026-12-21 起跳转链接可选）时整个按钮不渲染：纯公告只展示文字，不给人「点了没反应」的假按钮
  const cta = link
    ? '<a class="zm-tb-cta" href="' + e(link) + '"' + (ad && ad.extUrl ? ' target="_blank" rel="noopener nofollow sponsored"' : '') + '>' + e(ctaTxt) + '<span aria-hidden="true">→</span></a>'
    : '';
  const css = [
    // 2026-12-07：原来底色近乎白色，和下面站头糊成一片；改用随主题的主色淡底，拉开一层层次
    // 2026-12-07：加关闭确认气泡后，横幅层级要高于吸顶站头（站头 z-index:10），否则气泡被盖住
    '.zm-tb{position:relative;z-index:11;background:linear-gradient(100deg,color-mix(in srgb,var(--primary) 9%,var(--card,#fff)),color-mix(in srgb,var(--primary) 20%,var(--card,#fff)) 50%,color-mix(in srgb,var(--primary) 9%,var(--card,#fff)));border-bottom:1px solid color-mix(in srgb,var(--primary) 24%,var(--border,#e6e6f0));animation:zm-tb-in .38s ease both}',
    '.zm-tb-inner{display:flex;align-items:center;gap:12px;max-width:1400px;margin:0 auto;min-height:44px;padding:6px 20px}',
    // 2026-12-09：站头位卖作品卡后，左侧多一枚小封面（方形圆角），跟公告的徽章同高度。
    '.zm-tb-cover{flex:0 0 auto;width:32px;height:32px;border-radius:8px;object-fit:cover;display:block}',
    '.zm-tb-badge{flex:0 0 auto;background:var(--primary,#5b5bd6);color:#fff;font-size:12px;font-weight:700;line-height:1;padding:6px 10px;border-radius:999px;white-space:nowrap}',
    '.zm-tb-main{flex:1 1 auto;min-width:0;display:flex;align-items:center;gap:10px;flex-wrap:wrap}',
    '.zm-tb-title{flex:0 0 auto;font-size:14px;color:var(--text,#2a2a35)}',
    '.zm-tb-text{flex:1 1 240px;min-width:0;font-size:13px;color:var(--muted,#6b6b7b)}',
    '.zm-tb-cta{flex:0 0 auto;display:inline-flex;align-items:center;gap:5px;background:var(--primary,#5b5bd6);color:#fff;text-decoration:none;font-size:13px;font-weight:600;line-height:1;padding:8px 14px;border-radius:999px;white-space:nowrap}',
    '.zm-tb-cta:hover{background:var(--primary-dark,#4b4bc4)}',
    '.zm-tb-cta span{font-size:14px;line-height:1}',
    '.zm-tb-close{flex:0 0 auto;width:28px;height:28px;display:inline-flex;align-items:center;justify-content:center;border:none;background:none;color:var(--muted,#6b6b7b);font-size:15px;line-height:1;cursor:pointer;border-radius:999px}',
    '.zm-tb-close:hover{background:rgba(0,0,0,.06);color:var(--text,#2a2a35)}',
    // 2026-12-07：关闭前确认气泡——自定义弹窗不用原生 confirm，两个按钮并排；文案说明 30 天内不再展示
    '.zm-tb-pop{display:none;position:absolute;right:20px;top:calc(100% + 6px);z-index:12;max-width:min(340px,calc(100vw - 28px));padding:14px 16px;background:var(--card,#fff);border:1px solid var(--border,#e6e6f0);border-radius:12px;box-shadow:0 8px 28px rgba(20,20,40,.16);font-size:13px;line-height:1.6;color:var(--text,#2a2a35)}',
    '.zm-tb-pop.is-open{display:block}',
    '.zm-tb-pop p{margin:0 0 12px;font-size:13px;line-height:1.6}',
    '.zm-tb-pop-acts{display:flex;gap:8px;justify-content:flex-end}',
    '.zm-tb-pop-btn{font:inherit;font-size:12px;line-height:1;padding:8px 14px;border-radius:999px;border:1px solid var(--border,#e6e6f0);background:var(--card,#fff);color:var(--text,#2a2a35);cursor:pointer;white-space:nowrap}',
    '.zm-tb-pop-btn.zm-tb-pop-ok{background:var(--primary,#5b5bd6);border-color:var(--primary,#5b5bd6);color:#fff}',
    '.zm-tb-pop-btn:hover{opacity:.86}',
    '.zm-tb-cta:focus-visible,.zm-tb-close:focus-visible,.zm-tb-pop-btn:focus-visible{outline:2px solid var(--primary,#5b5bd6);outline-offset:2px}',
    '@keyframes zm-tb-in{from{opacity:0;transform:translateY(-8px)}to{opacity:1;transform:none}}',
    '@media(max-width:720px){.zm-tb-inner{padding:6px 14px;gap:8px}.zm-tb-text{display:none}.zm-tb-badge{font-size:11px;padding:5px 8px}.zm-tb-title{font-size:13px}.zm-tb-cta{font-size:12px;padding:7px 11px}.zm-tb-pop{right:14px;top:calc(100% + 4px);padding:12px 14px}}',
    '@media(prefers-reduced-motion:reduce){.zm-tb{animation:none}}'
  ].join('');
  // 2026-12-07：关闭改 30 天有效期（新 key 存到期时间戳）；老的永久关闭记录继续认，不让老用户重新看到
  // 2026-12-08：后台开关 hideAfterClick 打开时，点过 CTA 也算「已读」——按 key 记在本机，
  // 之后不再挂这条；开关关掉就只认手动关闭，老记录留在本机不生效也不清空（重新打开立刻恢复）。
  const js = '(function(){var el=document.getElementById("zmTopBanner");if(!el)return;' +
    'var k="' + key + '",ADID="' + adId + '",LS="zm_tb_dismissed",LS30="zm_tb_dismissed_until",LSK="zm_tb_clicked",' +
    'HAC=' + (banner && banner.hideAfterClick ? 'true' : 'false') + ',D=30*24*3600*1000;' +
    'function arr(){try{return JSON.parse(localStorage.getItem(LS)||"[]")}catch(e){return[]}}' +
    'function until(){try{return JSON.parse(localStorage.getItem(LS30)||"{}")}catch(e){return{}}}' +
    'function clicked(){try{return JSON.parse(localStorage.getItem(LSK)||"{}")[k]===1}catch(e){return false}}' +
    'function hidden(){var u=until()[k];return arr().indexOf(k)>=0||(u&&+u>Date.now())}' +
    // 2026-12-09：站头位是作品卡时走广告计费接口（曝光扣灯火、点击计入订单）；公告仍走原打点。
    'function track(t){try{if(ADID){' +
    'fetch("/api/ads/"+encodeURIComponent(ADID)+"/"+t,{method:"POST",keepalive:true,headers:{"Content-Type":"application/json"},body:JSON.stringify({slot:"top-banner"})});' +
    '}else{var d=JSON.stringify({key:k,type:(t==="impression"?"view":t)});' +
    'if(navigator.sendBeacon)navigator.sendBeacon("/api/top-banner/track",new Blob([d],{type:"application/json"}));' +
    'else fetch("/api/top-banner/track",{method:"POST",keepalive:true,headers:{"Content-Type":"application/json"},body:d});}}catch(e){}}' +
    'function dismiss(){try{var u=until();u[k]=Date.now()+D;localStorage.setItem(LS30,JSON.stringify(u))}catch(e){}' +
    'el.style.display="none"}' +
    'function markClicked(){try{var m=JSON.parse(localStorage.getItem(LSK)||"{}");m[k]=1;localStorage.setItem(LSK,JSON.stringify(m))}catch(e){}}' +
    'if(hidden()||(HAC&&clicked())){el.style.display="none";return}' +
    'track("impression");' +
    'var c=el.querySelector(".zm-tb-cta");if(c)c.addEventListener("click",function(){if(HAC){markClicked();el.style.display="none";}track("click")});' +
    'var b=el.querySelector(".zm-tb-close"),pop=el.querySelector(".zm-tb-pop");' +
    'function shut(){if(pop)pop.classList.remove("is-open");if(b)b.setAttribute("aria-expanded","false")}' +
    'if(b&&pop){b.setAttribute("aria-expanded","false");b.onclick=function(e){e.stopPropagation();' +
    'var open=!pop.classList.contains("is-open");pop.classList.toggle("is-open",open);' +
    'b.setAttribute("aria-expanded",open?"true":"false")};' +
    'var no=pop.querySelector("[data-tb-no]"),yes=pop.querySelector("[data-tb-yes]");' +
    'if(no)no.onclick=shut;if(yes)yes.onclick=dismiss;' +
    'document.addEventListener("click",function(e){if(pop.classList.contains("is-open")&&!pop.contains(e.target)&&e.target!==b)shut()});' +
    'document.addEventListener("keydown",function(e){if(e.key==="Escape"&&pop.classList.contains("is-open"))shut()})} ' +
    'else if(b)b.onclick=dismiss;})();';
  return '<style>' + css + '</style>' +
    // 只挂 data-ad（供「看效果」圈红用），不挂 data-ad-slot——否则前端 renderAllAdSlots 会来接管重绘这条 SSR 横幅。
    '<div id="zmTopBanner" class="zm-tb" role="region" aria-label="站内公告"' +
      (adId ? ' data-ad="' + e(adId) + '"' : '') + '>' +
      '<div class="zm-tb-inner">' + cover + badge +
        '<div class="zm-tb-main">' + title + text + '</div>' + cta +
        '<button type="button" class="zm-tb-close" aria-label="关闭这条公告" aria-haspopup="dialog" aria-expanded="false">✕</button>' +
      '</div>' +
      '<div class="zm-tb-pop" role="dialog" aria-label="关闭公告确认">' +
        '<p>关闭后 30 天内不再展示这条公告。</p>' +
        '<div class="zm-tb-pop-acts">' +
          '<button type="button" class="zm-tb-pop-btn" data-tb-no>取消</button>' +
          '<button type="button" class="zm-tb-pop-btn zm-tb-pop-ok" data-tb-yes>确认关闭</button>' +
        '</div>' +
      '</div>' +
    '</div>' +
    '<script>' + js + '<\/script>';
}
function injectTopBanner(html) {
  if (!html || html.indexOf('id="zmTopBanner"') >= 0) return html;   // 幂等：已注入就不重复
  const bar = topBannerHtml();
  if (!bar) return html;
  if (html.indexOf('<header class="site-header">') >= 0) {
    return html.replace('<header class="site-header">', bar + '\n<header class="site-header">');
  }
  if (html.indexOf('<body') >= 0) return html.replace(/(<body[^>]*>)/, '$1\n' + bar);
  return html;
}

function template() {
  // 版本号注入（一次全文正则 + 每个资源一次 accessSync）以前每个请求都跑一遍 ——
  // 132K 字符串 × 每个访客，纯属白烧 CPU。现在缓存注入后的 HTML，
  // 并最多每 1 秒才检查一次文件时间戳：热路径零系统调用，改完文件刷新依然立刻生效。
  const now = Date.now();
  if (tplCache.html && now - (tplCache.checkedAt || 0) < 1000) return tplCache.html;
  // 环境切换的状态也算进签名：切到生产后必须重新注入，否则徽标还显示上一档
  const stamp = tplStamp() + '|' + devEnv.stamp();
  if (!tplCache.html || stamp !== tplCache.stamp) {
    try {
      tplCache = {
        stamp,
        html: devEnv.injectInto(withAssetVer(fs.readFileSync(INDEX_TPL, 'utf-8'))
          .replace('<!--CRITICAL_CSS-->', criticalCssTag())
          // 导航链接来自公共站头模板：首页和独立页从此共用一份（小程序项是弹码按钮版本）
          .replace('<!--SITE_NAV-->', siteNavHtml('spa'))
          // 中英文切换（2026-12-03）：SPA 壳与所有内页共用同一套词典/胶囊。
          // 2026-12-23 首屏瘦身：由同步脚本改 defer（原 39KB gz 同步脚本阻塞 HTML 解析与 DOMContentLoaded），
          // 插在 app.js 的 defer 前面，执行顺序仍是 i18n（先挂好 window.ZMI18n）→ app.js；
          // i18n.js 内部改成等 DOMContentLoaded 再 start，启动时机与原来同步版一致。
          .replace(/(<script defer src="\/app\.js(?:\?v=[^"]*)?"><\/script>)/, '<script defer src="/i18n.js?v=' + assetVer('i18n.js') + '"></script>\n$1')),
        checkedAt: now
      };
    } catch { /* 读取失败时继续用旧缓存 */ }
  } else {
    tplCache.checkedAt = now;
  }
  return tplCache.html;
}

// 2026-12-24：/discover 恢复改版前老发现页、/find 留新逛页（两套并存）：index.html 的 #discoverView 默认放老骨架
// （<!--DISC_LEGACY_START/END-->），新骨架在 <template id="findWalkTpl">。直出 /find 时在这里互换——新骨架进 DOM、
// 老骨架挪进 <template id="legacyWalkTpl">，与前端 mountDiscoverShell() 同一口径（前端按 .disc-pc 是否带 fp-walk 认）。
function swapDiscoverShellForFind(html) {
  const lm = html.match(/<!--DISC_LEGACY_START-->([\s\S]*?)<!--DISC_LEGACY_END-->/);
  const fm = html.match(/<template id="findWalkTpl">([\s\S]*?)<\/template>/);
  if (!lm || !fm) return html;
  const legacy = lm[1].trim();
  const find = fm[1].trim();
  return html
    .replace(lm[0], () => find)
    .replace(fm[0], () => '<template id="legacyWalkTpl">' + legacy + '</template>');
}

// 首屏直出：把服务端画好的精选卡塞进 #featRow、摘掉兜底骨架，再把启动数据写进 #dm-boot。
// boot 为空（不是首页 / 没有作品 / 渲染出错）时两个占位符都替换成空串，
// 骨架原样留着，app.js 照旧走 /api/featured 那一套 —— 直出失败只是慢一点，不会白屏。
function applyHomeBoot(html, boot) {
  if (boot && boot.findMode) html = swapDiscoverShellForFind(html);
  const feat = (boot && boot.featHtml) || '';
  if (feat) html = html.replace(/<!--FEAT_SK_START-->[\s\S]*?<!--FEAT_SK_END-->/, '');
  html = html.replace('<!--SSR_FEATURED-->', () => feat);
  // 2026-12-23：首页主列表首屏静态卡（随便逛逛第一批，见 homeWanderBoot）。整块替换掉占位里的
  // 「正在点亮橱窗」占位；没有直出数据时不动，两枚标记注释在 sendHtml 的 stripHtmlComments 里被剥掉，
  // 里面的占位原样留着，前端照旧走取卡接口。
  if (boot && boot.galleryHtml) {
    html = html.replace(/<!--SSR_GALLERY_START-->[\s\S]*?<!--SSR_GALLERY_END-->/, () => boot.galleryHtml);
  }
  html = html.replace('<!--SSR_HERO-->', () => (boot && boot.heroHtml) || '');
  html = html.replace('<!--SSR_BOOT-->', () =>
    boot && boot.json ? '<script id="dm-boot" type="application/json">' + boot.json + '</script>' : '');
  if (boot && boot.discoverHtml) {
    html = html.replace('<!--SSR_DISCOVER-->', () => boot.discoverHtml);
    html = html.replace('<section id="discoverView" style="display:none">', '<section id="discoverView" class="disc-has-pc">');
  }
  return html;
}

// ---------- 页脚友链服务端直出（2026-12-17）----------
// 原来 #footerFriends 是个空壳，靠前端 loadFooterFriends 拉 /api/friends 再 innerHTML，
// 原始 HTML 里没有任何友链链接；对方站的互检爬虫（不跑 JS）抓不到，masuit.net 申请友链时
// 就回「未检测到本站链接」。这里在 shell() 输出时把同一份列表直接画进容器：爬虫和搜索引擎
// 能看到真实 <a>，JS 加载后 loadFooterFriends 仍照旧覆盖 innerHTML，交互不变。
// 出站 utm 规则与前端 friendUtmUrl 保持一致，免得水合前后 href 变样。
function footerFriendUtmUrl(url) {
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
function footerFriendsHtml() {
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const applyBtn = '<button type="button" class="footer-link ff-apply" data-friend-apply="1">＋ 申请友链</button>';
  const item = f => {
    const desc = String(f.desc || '').trim();
    return '<a class="ff-item" href="' + esc(footerFriendUtmUrl(f.url)) + '" target="_blank" rel="noopener nofollow">' +
      '<span class="ff-name">' + esc(f.name) + '</span>' +
      (desc ? '<span class="ff-desc">' + esc(desc) + '</span>' : '') +
      '</a>';
  };
  if (!friends.length) {
    return '<span class="ff-label">热门友链</span><div class="ff-body"><div class="ff-list"><span class="ff-empty">虚位以待</span>' + applyBtn + '</div></div>';
  }
  // 2026-12-18 站长：首页底部只展示热门友链，其余的收进 /friends 独立页。
  // 热门口径与 /friends 榜单一致（近 30 天来访 >= FRIEND_HOT_UV 或后台置顶），
  // 但这里只做显示分组，不吐人数。非热门不能从 DOM 删掉——对方站的互检爬虫
  // 不跑 JS，靠抓首页 HTML 里的 <a> 判断造梦橱窗有没有链回它，删了就会被判「未检测到」。
  // 所以把它们塞进 hidden 的 ff-extra 保留链接，视觉上仍只有热门一条横排。
  const { uv30 } = friendRefStats();
  const hotOf = f => {
    const k = friendRefKey(f.url);
    return (k ? (uv30[k] || 0) : 0) >= FRIEND_HOT_UV || !!f.pinned;
  };
  const hot = friends.filter(hotOf);
  const rest = friends.filter(f => !hotOf(f));
  const hotList = (hot.length ? hot : friends).map(item).join('');
  const moreLink = '<a class="ff-more" href="/friends" title="查看全部友链，按来访人数分热门 / 最新 / 更多">更多友链</a>';
  // 爬虫可见的兜底：热门已经在主区，这里只补非热门；即便一条热门都没有也别让互检落空。
  const extraBox = rest.length
    ? '<div class="ff-extra" hidden><div class="ff-list">' + rest.map(item).join('') + '</div></div>'
    : '';
  return '<span class="ff-label">热门友链</span>' +
    '<div class="ff-body"><div class="ff-list">' + hotList + moreLink + applyBtn + '</div>' + extraBox + '</div>';
}
function injectFooterFriends(html) {
  if (!html || html.indexOf('id="footerFriends"') < 0) return html;
  if (html.indexOf('data-ssr-friends="1"') >= 0) return html;   // 幂等：已直出过不重复塞
  return html.replace(/<div class="footer-friends" id="footerFriends"[^>]*><\/div>/,
    () => '<div class="footer-friends" id="footerFriends" data-ssr-friends="1">' + footerFriendsHtml() + '</div>');
}

function shell(seoHead, bodyBlock, homeBlock = '', boot = null) {
  const html = template();
  // SEO_HOME 在 #homeView 内部：SPA 切到别的视图时随 homeView 一起隐藏，不会闪现在首屏顶部
  if (!html) return `<!DOCTYPE html><html lang="zh-CN"><head>${seoHead}</head><body>${bodyBlock || homeBlock || ''}</body></html>`;
  // 必须用函数做 replacement：正文/详情 boot JSON 来自作品数据，若含 $` / $' / $& / $$，
  // 字符串形式的 String.replace 会按 JS 替换模式展开成整段模板或匹配文本，撕裂 <script> 并让裸 JSON 漏到页面上。
  let out = html
    .replace('<!--SEO_HEAD-->', () => seoHead)
    .replace('<!--SEO_BODY-->', () => bodyBlock || '')
    .replace('<!--SEO_HOME-->', () => homeBlock || '');
  // 2026-12-07：精选规则气泡原本写死「前 25」，后台「本周精选配置」其实能把 top 改成 4~60，
  // 文案会跟着失真。模板留 <!--FEAT_TOP-->25 兜底，这里按真实配置整段替换（注释 + 25 一起换掉）。
  out = out.replace('<!--FEAT_TOP-->25', String(featuredCfg.top));
  out = applyHomeBoot(out, boot);
  // 内页正文（bodyBlock 或 homeBlock）自带 <h1> 时，摘掉壳里 hero 的品类 H1，保证一页只有一个 H1。
  // 2026-12-02：H1 定稿「独立开发者作品库」（品牌由页眉 logo 与 title 承担；
  // 「收录与发现」拗口且与口号语义重叠，弃用），原口号已是 p.hero-title；
  // 所以这里不再做「口号 h1 → p」的降级替换，直接删掉品类 h1 即可；
  // 内页视觉与改前一致（仍是一行口号）。
  // 首页的 SEO 区块没有自己的 h1，品类 H1 + 口号副标题都保留，不在此列。
  if (/<h1[\s>]/.test((bodyBlock || '') + (homeBlock || '')) || (boot && boot.discoverHtml)) {
    // 2026-12-18：12-16 给品类 H1 加了收起/展开按钮后，旧的精确字符串 replace 匹配不上，
    // 内页正文本该删掉的品类 H1 一直残留（/rank 等页抓到 5 个 H1，GEO 体检报 4 个）。
    // 改正则兼容「带按钮 / 不带按钮」两种形态，保证一页只有一个 H1。
    out = out.replace(/<h1>独立开发者作品库(?:<button\b[^>]*>[^<]*<\/button>)*<\/h1>/, '');
  }
  if (!(boot && boot.discoverHtml)) {
    out = out.replace(
      '<h1 id="discPcTitle">全部作品</h1>',
      '<p class="disc-pc-title" id="discPcTitle">全部作品</p>');
  }
  // 2026-12-18：对比/上新/年度盘点是同一张 SPA 壳里的隐藏 section，标题写死成 <h1>，
  // 爬虫统计整份 HTML 时全算上（首页 4 个 H1 的来源）。它们是内页视图标题，
  // 降级为 h2；样式全挂在 class（.cmpg-title/.newpg-title/.anpg-title）上，视觉不变。
  out = out.replace('<h1 class="cmpg-title">作品对比</h1>', '<h2 class="cmpg-title">作品对比</h2>');
  out = out.replace('<h1 class="newpg-title">最近上架的新作品</h1>', '<h2 class="newpg-title">最近上架的新作品</h2>');
  out = out.replace('<h1 class="anpg-title" id="anYearTitle">年度盘点</h1>', '<h2 class="anpg-title" id="anYearTitle">年度盘点</h2>');
  // 全站置顶横幅（2026-12-07）：放在 shell 的返回处而非模板缓存里——改数据不用等缓存过期。
  // 位置在站头之上、body 最顶端，独立于导航；登录/游客都可见，关闭状态走访客本机 localStorage。
  out = injectTopBanner(out);
  out = injectFooterFriends(out);
  out = injectTypeMetaBoot(out);
  return out;
}

// 2026-12-17：形态元数据随页面壳直出（几百字节），前端 init 同步读，不再 await /api/type-meta 才画首屏。
// 放在 shell() 输出后而不是模板缓存里：后台改形态/图标即时生效，不用等缓存过期。
function injectTypeMetaBoot(html) {
  if (!html || html.indexOf('__DM_TYPE_META__') >= 0) return html;
  let meta;
  try { meta = typeMetaPayload(); } catch (e) { return html; }
  if (!Array.isArray(meta) || !meta.length) return html;
  const json = JSON.stringify(meta).replace(/</g, '\\u003c');
  return html.replace('</head>', () => '<script>window.__DM_TYPE_META__=' + json + ';</script>\n</head>');
}

// 不再按 User-Agent 输出两套 HTML：真人与爬虫拿到同一份页面。
// 原来「只给爬虫注入 SEO 区块」会让真人首屏拿不到任何作品链接，也让
// ChatGPT-User / Perplexity-User 这类 UA（不含 bot 字样）读到空壳。
// 现在 SSR 区块注入 #homeView 内的 <!--SEO_HOME-->：真人能看到、爬虫能读到，
// SPA 切视图时随 homeView 一起隐藏，因此不会重现早年「先画一大块再塌掉」的抖动。

// 输出层剥掉模板里的说明性注释（2026-11-25）：首页源码 56KB 注释，占传输 12.5%，
// 对访客零价值。只删 HTML 注释；<script>/<style> 原文整块保留——JS 里可能出现
// '<!--' 这类字符串，逐个正则切会撕开脚本。实测 13 个脚本块过滤前后字节级一致。
function stripHtmlComments(html) {
  return String(html).replace(
    /(<script\b[^>]*>[\s\S]*?<\/script>|<style\b[^>]*>[\s\S]*?<\/style>|<!--[\s\S]*?-->)/gi,
    m => (m.slice(0, 4).toLowerCase() === '<!--' ? '' : m)
  );
}
// 英文面输出改写（2026-12-04）：入口剥了 /en 前缀，下游路由照常渲染中文 DOM，
// 这里在送出去之前统一换语言声明、SEO 标签和站内链接。集中一处做，50+ 路由不用各改一遍。
// 口径：只翻站点外壳与链接，作者内容（作品标题/简介/帖子）原样——与 12-03 i18n 词典一致。
// 不加 /en 前缀的路径：API、图片/CDN、跳转统计、后台、feed/地图、支付回调、静态资源。
// 这些是「文件/接口」不是「页面」，加了前缀服务端没有对应页会 404。
const EN_SKIP_PREFIX = /^\/(api|uploads|t|og|icons|go|out|qr|admin)(?:\/|$)|^\/(feed|sitemap|robots|manifest|favicon|fonts|alipay)(?:$|[\/.?])|^\/(skill(?:-guide)?\.md|mascots\.css|style\.css|app(?:\.min)?\.js|i18n\.js)(?:$|\?)/;
function enPath(href) {
  if (!href || href.charAt(0) !== '/' || href.indexOf('//') === 0) return href;   // 外链/协议相对/锚点
  if (!href.startsWith('/en/') && href !== '/en') return '/en' + href;
  return href;
}
function enHtmlRewrite(html, req) {
  if (!req || !req.isEnPath) return html;
  let out = html;
  // 1) 语言声明：爬虫在浏览器执行 JS 之前就能看到 lang=en，i18n.js 也不再覆盖回中文
  out = out.replace('<html lang="zh-CN">', '<html lang="en" data-ssr-lang="en">');
  // 2) canonical / og:url：从中文地址换成对应的英文地址（保留 query）
  const base = seo.baseUrl(req);
  const fixAbsUrl = raw => {
    try {
      const u = new URL(raw, base);
      if (u.origin !== base) return raw;                 // 站外地址别动
      u.pathname = enPath(u.pathname);
      return u.href;
    } catch { return raw; }
  };
  out = out.replace(/(<link rel="canonical" href=")([^"]+)("\s*\/>)/g,
    (m, a, href, b) => a + escapeHtmlAttr(fixAbsUrl(href)) + b);
  out = out.replace(/(<meta property="og:url" content=")([^"]+)("\s*\/>)/g,
    (m, a, href, b) => a + escapeHtmlAttr(fixAbsUrl(href)) + b);
  // 3) og:locale：中文页默认 zh_CN，英文面要报 en_US + 反向互指
  out = out.replace('<meta property="og:locale" content="zh_CN" />',
    '<meta property="og:locale" content="en_US" /><meta property="og:locale:alternate" content="zh_CN" />');
  // 4) hreflang：中文地址与英文地址互指；已有手写互指的两页不走这里，不会重复
  if (!/rel="alternate" hreflang=/.test(out)) {
    const cm = out.match(/<link rel="canonical" href="([^"]+)"\s*\/>/);
    if (cm) {
      try {
        const cu = new URL(cm[1], base);
        const zh = cu.href;
        cu.pathname = enPath(cu.pathname);
        const en = cu.href;
        const tags = [
          `<link rel="alternate" hreflang="zh-CN" href="${escapeHtmlAttr(zh)}" />`,
          `<link rel="alternate" hreflang="en" href="${escapeHtmlAttr(en)}" />`,
          `<link rel="alternate" hreflang="x-default" href="${escapeHtmlAttr(zh)}" />`
        ].join('\n    ');
        out = out.replace(cm[0], cm[0] + '\n    ' + tags);
      } catch { /* 解析失败就别加互指，别把整页搞坏 */ }
    }
  }
  // 5) 站内链接加 /en 前缀：站头/页脚/卡片/SSR 正文里的 href 全覆盖，
  //    资源、API、跳转接口按 EN_SKIP_PREFIX 放行，免得 /api 被写成 /en/api。
  out = out.replace(/(\shref=")(\/[^"]*)(")/g, (m, a, href, c) => a + (EN_SKIP_PREFIX.test(href) ? href : enPath(href)) + c);
  // 5b) /out 网关不进 /en 前缀，语言得显式带上：英文页点出去的链接要落到海外地址。
  //     only append once; 中文页完全不走这里。
  out = out.replace(/(\shref=")(\/out\/[^"]*)(")/g, (m, a, href, c) => {
    if (/[?&]lang=en(?:&|$)/.test(href)) return m;
    return a + href + (href.indexOf('?') >= 0 ? '&lang=en' : '?lang=en') + c;
  });
  // 6) 首屏别闪中文首页：和 /en 专用页同一处理，route() 会按视图显示对应内容
  out = out.replace('<section id="homeView">', '<section id="homeView" style="display:none">');
  return out;
}
function escapeHtmlAttr(s) {
  return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
// 中文页补 hreflang 指向英文版（2026-12-04）：只对有稳定英文版的几个公开页加，
// 与 sitemap 里的 alternates 一一对应。已有手写互指（如 /column）的页面跳过。
const ZH_EN_PAGES = ['/open', '/enterprise', '/about', '/privacy', '/terms', '/pricing', '/app', '/rules'];
function zhHtmlAlternates(html, req) {
  if (!req || req.isEnPath) return html;            // 英文页走 enHtmlRewrite，别重复
  if (/rel="alternate" hreflang=/.test(html)) return html;
  let zhPath;
  try { zhPath = new URL(req.originalUrl || req.url, seo.baseUrl(req)).pathname.replace(/\/+$/, '') || '/'; }
  catch { return html; }
  if (!ZH_EN_PAGES.includes(zhPath)) return html;
  const base = seo.baseUrl(req);
  const tags = seo.langAlternates(zhPath, '/en' + zhPath)
    .map(a => `<link rel="alternate" hreflang="${a.hreflang}" href="${escapeHtmlAttr(base + a.href)}" />`)
    .join('\n    ');
  const cm = html.match(/<link rel="canonical" href="([^"]+)"\s*\/>/);
  return cm ? html.replace(cm[0], cm[0] + '\n    ' + tags) : html;
}
function sendHtml(res, html, status = 200, cacheControl) {
  res.status(status)
    .set('Content-Type', 'text/html; charset=utf-8')
    // 发现页首屏直出带当前访客的点赞/收藏/灯火/拉黑口径（见 /discover 的 boot），
    // 这类 HTML 不能被代理/CDN 缓存后发给别人，故这一页单独用 private。
    .set('Cache-Control', cacheControl || 'public, max-age=0, must-revalidate')
    // 兜底：所有走 sendHtml 的页面（含自包含 raw HTML 的投稿进度页 / 404）都过同一套后处理。
    .send(stripHtmlComments(zhHtmlAlternates(enHtmlRewrite(html, res.req), res.req)));
}

// 开源好物（/open）：站外 GitHub 项目的外链页。整页服务端渲染，内容在 content/open-source.json，
// star / 许可证由模块自己每天刷一次缓存。放在 sendHtml 之后注册，依赖 shell / requireAdmin 都已就位。
const openSource = require('./open-source');
// currentUser / addPoints / addNotice 给「开源收录奖励」用（2026-11-18）：
// 自荐本人仓库被收进 /open 清单时按 star×5 发灯火，账与作品库的 star 同步互不影响
openSource.register(app, { seo, shell, sendHtml, requireAdmin, rateLimit, clientIp, currentUser, addPoints, addNotice });

// 公开可见作品：过审且已上线的全部展示（开源与否只是徽章和筛选维度，不决定可见性）。
// 注意：不要再用 openSource 卡可见性——v43 之后投稿默认闭源，这条规则曾把 59 个过审作品
// 压到只剩 8 个对外可见（首页/精选/榜单/SEO 全线缩水），2026-11-04 紧急修复。
// 管理员（带后台口令）额外能看过审前的预告等非 live 作品。
// 站内列表排除名单（2026-12-16 腾讯网址安全复检仍判「发布了违反国家相关法律规定的内容」后的整改）：
// 只把名单里的作品从榜单/分类/搜索/首页推荐/精选/标签/发现/期刊/sitemap/推送等「站内推送出口」剔除，
// 不对作品本身做任何操作（不改 status/hidden、不下架）——详情页直链 /w/<id>、/out 外链、点赞收藏评论照常。
// 名单文件 data/list-exclude.json：{ items: { 作品id: { cat, reason, at } } }；2 秒缓存，改文件即生效、不用重启。
// （listExcludeCache 变量本身声明在文件上方 rankSnapshots 处，启动阶段就会读它）
function listExcluded(id) {
  if (!id) return false;
  const now = Date.now();
  if (now - listExcludeCache.at > 2000) {
    const raw = readJSON('list-exclude.json', {}) || {};
    const items = (raw && raw.items) || {};
    listExcludeCache = { at: now, set: new Set(Object.keys(items)) };
  }
  return listExcludeCache.set.has(String(id));
}
function visibleWorks() { return works.filter(w => isVisible(w) && !listExcluded(w.id)); }
// 带请求上下文的版本：所有人给全部可见作品（同时套用拉黑过滤）
function publicWorks(req) {
  const user = currentUser(req);
  const list = works.filter(w => isVisible(w) && !listExcluded(w.id));
  const filtered = filterBlocked(list, user);
  // 2026-12-14 站长拍板：英文面只展示「已补英文简介」的作品。
  // 为什么要放在这个统一出口：几乎所有列表/搜索/榜单/发现/首屏 BOOT 都走 publicWorks，
  // 一处过滤全站生效，中文面(req 无标记)口径一字不变。
  // 语言从哪来：/en 前缀请求在入口中间件(7900 行附近)剥前缀时打上 req.isEnPath；
  // 前端英文面的 fetch 包装给同源 /api/ 请求带 x-zm-lang: en 头（页面地址没走 /en 时也能认）。
  // 判定口径＝introEn 非空——已补英文简介才算英文作品，跟数据补全进度天然同步。
  const en = isEnReq(req);
  return en ? filtered.filter(isEnWork) : filtered;
}
// 2026-12-14 英文面展示字段覆盖：英文模式下把标题/简介/卡片摘要换成作者录入的英文字段。
// 为什么要独立一层：publicWork 下游太多（列表卡/相关作品/详情/JSON-LD），逐个改漏一处就中英混排；
// 这里在序列化边界统一换算，没英文字段的作品回落中文原字段（兜底，正常已被上面的 filter 挡掉）。
// 注意：只碰展示文案，author/category/type/链接/统计一律不动；返回新对象，不改 works 原始数据。
function enDisplayOf(p) {
  if (!p || !String(p.introEn || '').trim()) return p;
  const en = Object.assign({}, p);
  en.title = String(p.titleEn || '').trim() || p.title;
  en.titleName = String(p.titleEn || '').trim() || p.titleName || p.title;
  en.titleTag = String(p.summaryEn || '').trim() || p.titleTag;
  const plain = md.plain(p.introEn);
  en.intro = p.introEn;
  en.introText = introDigest(plain, 160);
  en.cardDesc = cardDigest(plain, 22);
  en.featLine = featLineDigest(plain);
  // 2026-12-18 站长口径：填了海外链接的作品，英文面只展示海外链接，国内链接一个都不露；
  // 中文面不受影响（这里根本不会执行）。删掉 links 是为了避免详情出现多颗指向国内地址的形态按钮。
  const overseas = safeEnLink(String(p.linkOverseas || ''));
  if (overseas) {
    en.link = overseas;
    delete en.links;
    en.enLink = true;   // 前端/out 链接据此补 lang=en，网关才能解析到海外地址
  }
  // 英文截图同理：只在英文面顶替封面，中文面仍用原图。
  const cover = safeEnImage(String(p.imageEn || ''));
  if (cover) { en.image = cover; en.thumb = cover; }
  return en;
}
// 请求是否英文面：入口中间件打的 isEnPath，或前端/脚本显式带的 x-zm-lang 头
function isEnReq(req) {
  return !!(req && (req.isEnPath || (req.headers && req.headers['x-zm-lang'] === 'en')));
}
function byNewest(list) {
  return list.slice().sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}
function authorEntries() {
  const map = new Map();
  // 账号名 → id / 个性地址 一次建好索引：sitemap 里的作者页链接优先用 /u/<个性地址>（别在循环里 users.find）
  const uidByName = new Map(users.map(u => [u.username, u.id]));
  const slugByName = new Map(users.filter(u => slugOf(u)).map(u => [u.username, slugOf(u)]));
  // 主页作品隐藏的作者不进 sitemap：那一页只剩头像和数字，收录它没有意义（页面本身也已 noindex）
  const hiddenUids = new Set(users.filter(u => u.hideWorks === true).map(u => u.id));
  visibleWorks().forEach(w => {
    if (w.anonymous === true) return;   // 匿名作品不进作者页 / sitemap
    const wuid = uidByName.get(w.author);
    if (wuid && hiddenUids.has(wuid)) return;
    const cur = map.get(w.author);
    if (!cur || new Date(w.createdAt) > new Date(cur.lastmod)) {
      map.set(w.author, { name: w.author, uid: uidByName.get(w.author) || '', slug: slugByName.get(w.author) || '', lastmod: w.createdAt });
    }
  });
  return [...map.values()];
}

// ---------- 个性地址 /u/<自定义>（2026-11-13 站长拍板） ----------
// 问题：作者页链接是 /u/umvus5ha0mzex，印在名片、海报、README 上记不住也念不出来。
// 口径：
//   · 只有「至少 1 件已上线、非匿名的作品」的账号能设（作者页本身得有东西，才值得给个地址）；
//   · 4–20 位，小写字母 / 数字 / 短横线，起止必须是字母或数字，不能纯数字（跟账号 id、作品号混淆）；
//   · 与全站账号名互斥（否则 /u/xxx 到底是谁，只能靠解析顺序猜，说不清）；
//   · 30 天冷却；改名后旧地址继续 301 到新地址 90 天，之后自然失效——已发出去的链接不能立刻断；
//   · 作品后来全下架也不收回地址（只是不能再新设），「有作品才能设」管入口不管出口。
const SLUG_MIN_LEN = 4;
const SLUG_MAX_LEN = 20;
const SLUG_RE = new RegExp('^[a-z0-9][a-z0-9-]{' + (SLUG_MIN_LEN - 2) + ',' + (SLUG_MAX_LEN - 2) + '}[a-z0-9]$');
const SLUG_COOLDOWN_MS = 30 * 864e5;
const SLUG_RETIRE_MS = 90 * 864e5;
// 顶层路由名 / 站方自称：地址直接出现在 URL 里，冒充成本比昵称更高，一并挡掉。
// 路由本身在 /u/ 命名空间内不会真冲突，这里是防「/u/admin 看着像后台」这类误导。
const SLUG_RESERVED = new Set([
  'admin', 'administrator', 'api', 'u', 'w', 'me', 'user', 'users', 'author', 'authors', 'root', 'www',
  'sys', 'system', 'login', 'logout', 'register', 'signup', 'signin', 'auth', 'account', 'setting',
  'settings', 'profile', 'static', 'assets', 'uploads', 'data', 'files', 'img', 'images', 'css', 'js',
  'favicon', 'robots', 'sitemap', 'feed', 'rss', 'help', 'support', 'service', 'kefu', 'about', 'contact',
  'rules', 'privacy', 'terms', 'howto', 'guide', 'open', 'ads', 'ad', 'bar', 'rank', 'discover', 'find', 'topics', 'favs',
  'likes', 'promote', 'invite', 'column', 'feedback', 'notice', 'notices', 'chronicle', 'medals', 'mascots', 'musicbox', 'paint',
  'mini', 'enterprise', 'official', 'team', 'staff', 'mod', 'moderator', 'null', 'undefined', 'true',
  'false', 'nan', 'test', 'demo', 'example', 'zaomeng', 'dreamcase', 'dream-case'
]);

function slugOf(u) { return (u && u.slug) || ''; }
// 作者页可选地址：设了个性地址走个性地址，没设就还是 /u/<账号id>
function authorPathOf(u) { return u ? '/u/' + (u.slug || u.id) : ''; }
function slugNextAt(user) {
  const last = user && Number(user.slugChangedAt || 0);
  if (!last) return 0;                      // 从没设过 / 从没改过：第一次免费
  const next = last + SLUG_COOLDOWN_MS;
  return next > Date.now() ? next : 0;
}
// 「有作品」的口径与作者页渲染口径一致：已上线 + 非匿名（匿名作品不进作者页，给了地址也是空页）
function slugEligible(user) {
  if (!user) return false;
  return works.some(w => w.userId === user.id && !w.deleted && isVisible(w) && w.anonymous !== true);
}
// 退役地址保护期内不给别人抢：否则「你改名前那条已经发出去的链接」会被别人接管
function slugRetiredHit(slug, self) {
  return users.find(u => (!self || u.id !== self.id) && Array.isArray(u.slugHistory) &&
    u.slugHistory.some(h => h.slug === slug && Number(h.until || 0) > Date.now())) || null;
}
function slugParse(input, self) {
  // 一律折成小写：/u/Lin 和 /u/lin 各算一个人是灾难，输入里的大写直接降下来（前端也同步转小写）
  const slug = String(input || '').trim().toLowerCase();
  if (!slug) return { error: '请输入个性地址' };
  if (slug.length < SLUG_MIN_LEN) return { error: `至少 ${SLUG_MIN_LEN} 位` };
  if (slug.length > SLUG_MAX_LEN) return { error: `最多 ${SLUG_MAX_LEN} 位` };
  if (/^\d+$/.test(slug)) return { error: '不能全是数字，混一个字母吧' };
  if (!SLUG_RE.test(slug)) return { error: '只能用 a-z、0-9 和短横线，且不能以短横线开头或结尾' };
  if (SLUG_RESERVED.has(slug)) return { error: '这个地址站方留着自己用，换一个吧' };
  if (hitSensitive(slug)) return { error: '这个地址含敏感词，换一个吧' };
  const imp = nameImpersonation(slug);
  if (imp) {
    return { error: imp.replace(/^这个名字/, '这个地址').replace(/^名字里/, '地址里') };
  }
  if (users.some(u => slugOf(u) === slug && (!self || u.id !== self.id))) {
    return { error: '这个地址已经有人用了，换一个吧', code: 'slug_taken' };
  }
  // 与别人的账号 id 也不能撞：/u/ 解析顺序是 id → 个性地址 → 账号名，id 排在前面。
  // 账号 id 形如 'u' + base36(时间) + 随机 4 位（13 位），恰好落在合法地址区间内——
  // 撞上了这串地址永远指向 id 主人，设地址的人白设，还会被 301 带去别人的页
  if (users.some(u => String(u.id || '').toLowerCase() === slug && (!self || u.id !== self.id))) {
    return { error: '这个地址和别人的账号 ID 撞了，换一个吧', code: 'slug_taken' };
  }
  // 与账号名互斥（不分大小写）：账号本身也是 /u/ 的可用地址，两边撞了就成了两个入口指向的同一串字符
  if (users.some(u => String(u.username || '').toLowerCase() === slug && (!self || u.id !== self.id))) {
    return { error: '这个地址和别人的登录账号重了，换一个吧', code: 'slug_taken' };
  }
  if (slugRetiredHit(slug, self)) {
    return { error: '这个地址刚被别人用过（改名后保留 90 天），换一个吧', code: 'slug_taken' };
  }
  return { slug };
}
// 旧地址进历史：只留 90 天跳转，数组限长（反复改也不会把 users.json 撑爆）
function retireSlug(user, keep) {
  const old = slugOf(user);
  if (!old || old === keep) return;
  const hist = Array.isArray(user.slugHistory) ? user.slugHistory : (user.slugHistory = []);
  const until = Date.now() + SLUG_RETIRE_MS;
  const hit = hist.find(h => h.slug === old);
  if (hit) hit.until = until;
  else hist.push({ slug: old, until, at: new Date().toISOString() });
  if (hist.length > 10) hist.splice(0, hist.length - 10);
}

// /u/ 地址解析：ref 依次认 账号 id → 个性地址 → 账号名（老链接）——无主作品 / 未注册的老作者页靠最后一步兜住。
// 顺序讲究：id 是 15 位随机串、个性地址与账号名互斥，三者不会真撞车，这里只是把最常用的排前面。
function userByRef(ref) {
  const s = String(ref || '');
  const low = s.toLowerCase();   // 地址一律小写；手打 /u/LIN 也认，靠上面那条 301 收回正轨
  return users.find(u => u.id === s) ||
    users.find(u => slugOf(u) && slugOf(u) === low) ||
    users.find(u => u.username === s);
}

// ---------- 作品固定链接 /w/<slug>（2026-12-10 站长拍板） ----------
// 为什么做：作者想把这件作品印在名片、README、海报上，/w/hskdmew8b8ue 念不出来也记不住。
// 口径：
//   · 只收 a-z 0-9，2–24 位，不能纯数字（和作品 id 混淆）；
//     中文一律不收——一个汉字编码后 9 个字符，微信/邮件里显示成一串 %E6%94%B6，反而更难发；
//   · 花灯火买（站长 2026-12-10 定价，1 元 = 100 盏）：越短越贵——
//     3–4 位 10000、5 位 5000、6 位 1000、7 位起首设 200 / 换一次 500；站长设置不扣；
//   · 一件作品一个地址，改了旧的**永久**锁在这件作品名下只做 301——回收给别人等于把老链接的流量送人；
//   · slug 是「正主」：设了它，canonical 指 /w/<slug>，老 /w/<id> 301 过去；没设就还是 id。
//   · 作品页收录按内容厚度分层（2026-12-14 起，达标页可索引）：短位/slug 这套改动不碰收录判定，
//     只是给同一件作品多个可读、可传播的地址；canonical 与 noindex 仍由 /w/:id 统一算。
const WORK_SLUG_MIN = 2;
const WORK_SLUG_MAX = 24;
// 全小写字母或数字，不收短横线：地址要靠念和记，横杠只会多一层歧义（2026-12-10 站长定的）
const WORK_SLUG_RE = /^[a-z0-9]+$/;
// 对外开放的门槛：3 位起（2026-12-10 站长开卖短位；2 位继续留着）
const WORK_SLUG_PUBLIC_MIN = 3;
const WORK_SLUG_PRICE_FIRST = 200;
const WORK_SLUG_PRICE_CHANGE = 500;
// 短位按长度一口价、不分首设/改（2026-12-10 站长定价）：3–4 位 10000 / 5 位 5000 / 6 位 1000。
// 想单独抬某个词的价，把 WORK_SLUG_PREMIUM[word] 设成数字即可覆盖档位价（见 workSlugPriceOf）。
const WORK_SLUG_SHORT_PRICES = { 3: 10000, 4: 10000, 5: 5000, 6: 1000 };
const WORK_SLUG_HISTORY_MAX = 30;   // 一件作品改 30 次还嫌不够，那就不该再给 301 了
// 高价值通用词（2026-12-10 站长拍板）：表里 null＝站方先留着、不开放；改成正整数即按该价出售。
// 注意：这里不是「抢注」，没有对应的作品和 301，纯粹是留出定价空间。
// 短位（3–6 位）在 2026-12-10 已按长度统一开卖，价格由 WORK_SLUG_SHORT_PRICES 决定，
// 所以表里那批短词（ai/go/top/job…）也走档位价、不再被 null 挡；只有 7 位以上的 null 词仍不开放。
// 想单独给某个词抬价（含短词），把它改成数字即可，例如 WORK_SLUG_PREMIUM.dashboard = 2000;
const WORK_SLUG_RESERVE_WORDS = (
  // 站名 / 品牌
  'zaomeng zaomengchuchuang dream dreams dreamcase ' +
  // 求职 / 招聘
  'jianli resume cv job jobs career careers hiring recruiter interview jobhunt jobseek ' +
  'zhaopin zhaogongzuo resumebuilder coverletter ' +
  // 通用入口 / 目录
  'home homepage top best hot free pro start go welcome explore featured popular ' +
  'recommend recommended discover landing directory listing listings category categories ' +
  // 工具 / 开发 / AI
  'tool tools ai agent agents bot bots code dev builder creator toolbox toolkit widgets ' +
  'dashboard console platform framework library template templates compiler debugger ' +
  'converter generator calculator translator analytics analysis insights metrics monitor ' +
  'tracker scheduler planner reminder assistant chatbot copilot automation workflow ' +
  'classifier detector gongjuku kaifazhe bianjiqi chengxu shujuku ' +
  // 内容 / 社区
  'blog note notes wiki news book books article articles blogger journal writing ' +
  'community forum forums network networks social chatroom message messenger podcast ' +
  'gallery portfolio product products projects profile service support ' +
  'tushuguan xinwenwang shejiao ' +
  // 教育 / 学习
  'learning education teacher student courses classroom training tutorial tutorials ' +
  'academy xuesheng jiaoshi xuexiji ' +
  // 商业 / 金融
  'business company startup commerce marketplace shopping storefront checkout pricing ' +
  'subscription finance banking payment investor trading invoices chuangye gongsiwang ' +
  // 生活 / 健康
  'healthcare medical fitness workout running recipes cooking kitchen tourist journey ' +
  'flights weather calendar yisheng ' +
  // 创作 / 多媒体
  'picture artwork drawing painter streaming photographer meishijia website wangzhan ' +
  'yingyong workshop incubator ' +
  // 平台 / 设备 / 形态泛词（2026-12-10 站长要求「这类词该抢注」）：
  // windows、桌面/桌面版、手机版、客户端这类词谁都能往自己作品上套，放出去等于把品类入口白送人；
  // 先 null 留着占坑，后面想卖把对应项改成正整数即按该价出售（站长说的抢注＝这种预留，不落作品、不做 301）。
  // 只列 7 位以上：3–6 位已统一按长度开卖（见 WORK_SLUG_SHORT_PRICES），写 null 也挡不住，摆着骗自己。
  'windows android desktop browser firefox database smartphone webpage miniprogram appstore playstore terminal emulator simulator handheld chromeos ' +
  'zhuomian zhuomianban pingban shoujiban wangyeban kehuduan xiaochengxu yidongduan ruanjian yingjian chajian kuozhan ' +
  'jisuanji diannao diannaoban bijiben caozuoxitong pingtai wangluo software hardware application extension launcher '
).trim().split(/\s+/);
const WORK_SLUG_PREMIUM = Object.fromEntries(WORK_SLUG_RESERVE_WORDS.map(s => [s, null]));
// 不在表里返回 undefined（普通词），表里才算 null（暂不开放）/ 数字（售价）。
// 别把「不在表里」也写成 null，否则所有普通词都会被当成留用词挡掉。
const premiumPriceOf = slug => Object.prototype.hasOwnProperty.call(WORK_SLUG_PREMIUM, slug)
  ? WORK_SLUG_PREMIUM[slug] : undefined;

// 唯一算价入口（2026-12-10）：短位按长度一口价（不分首设/改）；7 位以上看专属价，
// 没有专属价就首设 200 / 换一次 500。POST 和 check 两处都调它，别再各写一份口径。
function workSlugPriceOf(slug, first) {
  const tier = WORK_SLUG_SHORT_PRICES[String(slug || '').length];
  if (tier != null) return tier;                       // 3–6 位：10000 / 5000 / 1000
  const premium = premiumPriceOf(slug);
  return premium != null ? premium : (first ? WORK_SLUG_PRICE_FIRST : WORK_SLUG_PRICE_CHANGE);
}

function workSlugOf(w) { return (w && w.slug) || ''; }
// 对外唯一地址：设了 slug 用 slug，没设还是 id（站内链接、canonical、分享卡共用这一个口径）
function workPathOf(w) { return w ? '/w/' + encodeURIComponent(w.slug || w.id) : ''; }

// 作品被删时给它买过的地址立块碑：不再对外跳转，也不再允许别人买走（见 workSlugParse）
function tombWorkSlug(w) {
  if (!w || !w.slug) return;
  workSlugTomb[w.slug] = { workId: w.id, title: String(w.title || ''), at: new Date().toISOString() };
  saveWorkSlugTomb();
}

// 老 slug 永久留在这件作品名下：只做 301，永不回到「可被抢注」的池子
function retireWorkSlug(w, keep) {
  const old = workSlugOf(w);
  if (!old || old === keep) return;
  const hist = Array.isArray(w.slugHistory) ? w.slugHistory : (w.slugHistory = []);
  if (!hist.some(h => h.slug === old)) hist.push({ slug: old, at: new Date().toISOString() });
  if (hist.length > WORK_SLUG_HISTORY_MAX) hist.splice(0, hist.length - WORK_SLUG_HISTORY_MAX);
}

// 校验：先折小写（/w/ShouGan 与 /w/shougan 必须同一件，否则地址能一人两个），再逐条挡
function workSlugParse(input, self) {
  const slug = String(input || '').trim().toLowerCase();
  if (!slug) return { error: '请输入想要的固定链接' };
  if (slug.length < WORK_SLUG_MIN) return { error: `至少 ${WORK_SLUG_MIN} 位` };
  if (slug.length > WORK_SLUG_MAX) return { error: `最多 ${WORK_SLUG_MAX} 位` };
  if (/^\d+$/.test(slug)) return { error: '不能全是数字，混一个字母吧' };
  if (!WORK_SLUG_RE.test(slug)) return { error: '只能用小写字母和数字，别加横杠或符号' };
  if (slug.length < WORK_SLUG_PUBLIC_MIN) {
    return { error: `少于 ${WORK_SLUG_PUBLIC_MIN} 位的地址站方先留着`, code: 'slug_short_reserved' };
  }
  // 站方保留词复用 /u/ 那份清单：/w/admin 这种地址看着像后台入口，冒充成本比昵称高
  if (SLUG_RESERVED.has(slug)) return { error: '这个地址站方留着自己用，换一个吧' };
  // 通用词 null=暂不开放。短位（3–6）2026-12-10 已统一按长度开卖，不再被 null 挡；
  // 只有 7 位以上的 null 词继续留着，改成数字即自动放行、按该价出售。
  if (premiumPriceOf(slug) === null && WORK_SLUG_SHORT_PRICES[slug.length] == null) {
    return { error: '这个词站方先留着，暂时不能设', code: 'slug_premium' };
  }
  // 已删除作品的地址立过碑：不能再卖，否则老名片会悄悄指到另一件作品上
  if (workSlugTomb[slug]) return { error: '这个地址属于一件已删除的作品，永久保留，换一个吧', code: 'slug_taken' };
  if (hitSensitive(slug)) return { error: '这个地址含敏感词，换一个吧' };
  const imp = nameImpersonation(slug);
  if (imp) return { error: imp.replace(/^这个名字/, '这个地址').replace(/^名字里/, '地址里') };
  const others = works.filter(x => x !== self);
  if (others.some(x => workSlugOf(x) === slug)) {
    return { error: '这个地址已经被别的作品用了，换一个吧', code: 'slug_taken' };
  }
  // 旧地址也占位（永久）：别人（甚至自己换下来的那件）都不能再接这块地
  if (others.some(x => Array.isArray(x.slugHistory) && x.slugHistory.some(h => h.slug === slug))) {
    return { error: '这个地址是另一件作品的老链接，永久留给它 301 用，换一个吧', code: 'slug_taken' };
  }
  // 与作品 id 撞：/w/ 解析顺序是 id → slug，撞上了这个地址永远指向 id 主人
  if (works.some(x => String(x.id || '').toLowerCase() === slug)) {
    return { error: '这个地址和作品 ID 撞了，换一个吧', code: 'slug_taken' };
  }
  return { slug };
}

// /w/ 命中 slug：现役 slug → 老 slug（永久 301）→ 空
function workBySlug(key) {
  const low = String(key || '').trim().toLowerCase();
  if (!low) return null;
  const live = works.find(x => workSlugOf(x) === low);
  if (live) return { work: live, retired: false };
  const retired = works.find(x => Array.isArray(x.slugHistory) && x.slugHistory.some(h => h.slug === low));
  return retired ? { work: retired, retired: true } : null;
}

// ---------- 百度搜索资源平台 · 主动推送（普通收录） ----------
// 口径（2026-11-07 落地）：只在作品「第一次对公众可见」的时刻把它的详情页推给百度——
//   投稿即过审、管理员审核通过、恢复上架、预告卡点「我上线了」、作者自己重新上架、后台代建作品。
//   · 同一条 URL 24 小时内只推一次：普通收录按天给配额，重复推不加分，还可能挤掉别的额度；
//   · token 没配（env BAIDU_PUSH_TOKEN 或 data/baidu-push-token.txt）就整体静默跳过；
//   · 推送是「发出去就不管」的后台动作：不 await、不抛错、不挡任何响应，失败只写一行日志；
//   · 推送只代表「告诉百度这里有个新链接」，收不收录、多久收录由百度决定，别对外承诺时效。
// 2026-12-16：线上用 https 请求 data.zz.baidu.com 报证书域名不匹配，百度官方示例也是 http，改用 http
const BAIDU_PUSH_ENDPOINT = String(process.env.BAIDU_PUSH_ENDPOINT || 'http://data.zz.baidu.com/urls').trim();
const BAIDU_PUSH_TOKEN = (() => {
  const env = String(process.env.BAIDU_PUSH_TOKEN || '').trim();
  if (env) return env;
  // 部署脚本会排除 data/，把 token 放进 data/ 里就不用每次发版重新配
  try { return fs.readFileSync(fileOf('baidu-push-token.txt'), 'utf-8').trim(); } catch { return ''; }
})();
const BAIDU_PUSH_SITE = String(
  process.env.BAIDU_PUSH_SITE || process.env.SITE_ORIGIN || process.env.SITE_URL || SITE_ORIGIN_DEFAULT
).trim().replace(/\/+$/, '');
// 2026-12-16：普通收录接口的 site 参数只认纯域名（zm94.com），带协议头会报 400 site init fail；
// 拼接作品链接仍然要用带协议的 BAIDU_PUSH_SITE，所以这里单独拆一个 host。
const BAIDU_PUSH_SITE_HOST = BAIDU_PUSH_SITE.replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
const BAIDU_PUSH_COOLDOWN = 24 * 3600 * 1000;
const BAIDU_PUSH_MAX_PER_CALL = 100;       // 单次最多 100 条：宁可多跑几次，也别一口气吃掉一天配额
// 2026-12-16：存量作品分天补推。百度普通收录配额只有 10 条/天（备案核验通过前），
// 2144 件存量一次性推不完，改成进程内每天定时推一小批；默认 8 条，留 2 条给新作品自动推送。
// 0 = 关闭；可用环境变量 BAIDU_PUSH_DAILY / BAIDU_PUSH_HOUR 覆盖。
const BAIDU_PUSH_DAILY = Math.max(0, Math.floor(Number(process.env.BAIDU_PUSH_DAILY || 8)) || 0);
const BAIDU_PUSH_HOUR = Math.min(23, Math.max(0, Math.floor(Number(process.env.BAIDU_PUSH_HOUR || 9)) || 0));
let baiduPushLog = readJSON('baidu-push.json', {});

function baiduPushState() {
  if (!baiduPushLog || typeof baiduPushLog !== 'object') baiduPushLog = {};
  if (!baiduPushLog.urls || typeof baiduPushLog.urls !== 'object') baiduPushLog.urls = {};
  if (!baiduPushLog.stats || typeof baiduPushLog.stats !== 'object') baiduPushLog.stats = {};
  return baiduPushLog;
}
function saveBaiduPushState() {
  const st = baiduPushState();
  const now = Date.now();
  // 只留最近 30 天的记录，文件不会越长越大
  Object.keys(st.urls).forEach(u => {
    const t = new Date(st.urls[u]).getTime();
    if (!t || now - t > 30 * 86400000) delete st.urls[u];
  });
  try { writeJSON('baidu-push.json', st); } catch (e) { console.warn('[baidu-push] 落盘失败：' + e.message); }
}
function baiduPushWorkUrl(w) { return `${BAIDU_PUSH_SITE}/w/${encodeURIComponent(w.id)}`; }

// 推一批 URL。返回 { ok, pushed, remain?, error? }，永不 reject。
function baiduPushUrls(urls, { reason = '', force = false } = {}) {
  if (!BAIDU_PUSH_TOKEN) return Promise.resolve({ ok: false, skipped: 'no-token' });
  const st = baiduPushState();
  const now = Date.now();
  const list = [...new Set((urls || []).map(u => String(u || '').trim()).filter(Boolean))]
    .filter(u => /^https?:\/\//i.test(u))
    .filter(u => force || !st.urls[u] || now - new Date(st.urls[u]).getTime() > BAIDU_PUSH_COOLDOWN)
    .slice(0, BAIDU_PUSH_MAX_PER_CALL);
  if (!list.length) return Promise.resolve({ ok: true, pushed: 0, skipped: 'cooldown' });

  const payload = list.join('\n');
  const target = `${BAIDU_PUSH_ENDPOINT}?site=${encodeURIComponent(BAIDU_PUSH_SITE_HOST)}&token=${encodeURIComponent(BAIDU_PUSH_TOKEN)}`;
  return new Promise(resolve => {
    let settled = false;
    const finish = out => { if (!settled) { settled = true; resolve(out); } };
    let req;
    try {
      // 线上是 https，回归测试要能指向本机 http mock，所以按协议挑库
      const lib = /^http:/i.test(target) ? require('http') : require('https');
      req = lib.request(target, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain', 'Content-Length': Buffer.byteLength(payload) },
        timeout: 8000
      }, res => {
        let raw = '';
        res.setEncoding('utf-8');
        res.on('data', c => { raw += c; if (raw.length > 8000) req.destroy(); });
        res.on('end', () => {
          let json = null;
          try { json = JSON.parse(raw); } catch { /* 百度偶尔回非 JSON */ }
          const good = res.statusCode === 200 && json && json.error === undefined;
          const at = new Date().toISOString();
          if (good) {
            list.forEach(u => { st.urls[u] = at; });
            st.stats.count = (st.stats.count || 0) + list.length;
            st.stats.last = { at, reason, success: list.length, remain: json.remain, quota: json.remain === 0 };
            saveBaiduPushState();
            finish({ ok: true, pushed: list.length, remain: json.remain, urls: list });
          } else {
            const err = (json && (json.message || ('error ' + json.error))) || ('HTTP ' + res.statusCode);
            st.stats.last = { at, reason, error: String(err).slice(0, 200) };
            st.stats.failed = (st.stats.failed || 0) + 1;
            saveBaiduPushState();
            console.warn('[baidu-push] 推送被拒：' + err);
            finish({ ok: false, error: String(err), status: res.statusCode });
          }
        });
      });
      req.on('timeout', () => req.destroy(new Error('超时')));
      req.on('error', e => {
        const at = new Date().toISOString();
        st.stats.last = { at, reason, error: e.message };
        st.stats.failed = (st.stats.failed || 0) + 1;
        saveBaiduPushState();
        console.warn('[baidu-push] 推送失败：' + e.message);
        finish({ ok: false, error: e.message });
      });
      req.write(payload);
      req.end();
    } catch (e) {
      finish({ ok: false, error: e.message });
    }
  });
}

// 作品变成「公众可见」时调用；不可见 / 没配 token 直接返回，调用方不用判断。
function baiduPushWork(w, reason) {
  if (!BAIDU_PUSH_TOKEN || !w || !isVisible(w)) return;
  const url = baiduPushWorkUrl(w);
  baiduPushUrls([url], { reason }).then(r => {
    if (r && r.ok && r.pushed) console.log(`[baidu-push] ${reason} ${url} 剩 ${r.remain === undefined ? '?' : r.remain}`);
  }).catch(() => { /* 主动推送失败不影响业务 */ });
}

// 全站要推的 URL：固定栏目页 + 全部可见作品详情页
function baiduPushAllUrls({ includePages = true } = {}) {
  const urls = [];
  if (includePages) {
    ['/', '/rank', '/bar', '/mini', '/guide', '/howto', '/discover', '/find', '/invite', '/chronicle', '/install']
      .forEach(p => urls.push(BAIDU_PUSH_SITE + p));
  }
  byNewest(visibleWorks()).forEach(w => urls.push(baiduPushWorkUrl(w)));
  return urls;
}

// 后台：看推送状态 / 手动推（默认推全站，force 忽略 24 小时冷却）
app.get('/api/admin/baidu-push', requireAdmin, (req, res) => {
  const st = baiduPushState();
  res.json({
    configured: !!BAIDU_PUSH_TOKEN,
    site: BAIDU_PUSH_SITE,
    endpoint: BAIDU_PUSH_ENDPOINT,
    cooldownHours: BAIDU_PUSH_COOLDOWN / 3600000,
    tokenSource: process.env.BAIDU_PUSH_TOKEN ? 'env' : (BAIDU_PUSH_TOKEN ? 'data/baidu-push-token.txt' : ''),
    pushedTotal: st.stats.count || 0,
    failed: st.stats.failed || 0,
    last: st.stats.last || null,
    tracked: Object.keys(st.urls).length,
    pendingHint: visibleWorks().length,
    dailyLimit: BAIDU_PUSH_DAILY,
    dailyHour: BAIDU_PUSH_HOUR,
    daily: st.daily || null,
    backlogDone: Object.keys(st.backlog || {}).length
  });
});
app.post('/api/admin/baidu-push', requireAdmin, async (req, res) => {
  const body = req.body || {};
  const force = !!body.force;
  const urls = Array.isArray(body.urls) && body.urls.length ? body.urls : baiduPushAllUrls({ includePages: body.all !== false });
  const out = await baiduPushUrls(urls, { reason: 'admin-manual', force });
  res.json({ ...out, candidate: urls.length });
});

// 2026-12-16：每日补推存量作品（进程内定时，不依赖外部 cron；进度落 data/baidu-push.json，重启不丢）。
function baiduPushDayKey(d = new Date()) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

async function baiduPushDailyTick() {
  if (!BAIDU_PUSH_TOKEN || !BAIDU_PUSH_DAILY) return;
  const now = new Date();
  if (now.getHours() < BAIDU_PUSH_HOUR) return;
  const st = baiduPushState();
  const day = baiduPushDayKey(now);
  if (st.daily && st.daily.day === day) return;     // 今天已经处理过，重启也不重复跑
  if (!st.backlog || typeof st.backlog !== 'object') st.backlog = {};
  // 还没补推过的可见作品，按最新优先
  const cand = byNewest(visibleWorks()).filter(w => {
    if (st.backlog[w.id]) return false;
    if (st.urls[baiduPushWorkUrl(w)]) return false; // 24 小时内刚推过，别浪费配额
    return true;
  });
  // 先记下今天已尝试：即使配额被新作品占满也不在 10 分钟轮询里反复打接口
  st.daily = { day, at: now.toISOString(), pushed: 0, note: '' };
  if (!cand.length) { st.daily.note = 'backlog-empty'; saveBaiduPushState(); return; }
  // 先探 1 条拿接口回传的 remain，再按实际剩余配额推，避免整批被拒
  const probe = await baiduPushUrls([baiduPushWorkUrl(cand[0])], { reason: 'backlog-probe', force: true });
  if (!probe.ok) {
    st.daily.note = String(probe.error || probe.skipped || 'probe-failed').slice(0, 120);
    saveBaiduPushState();
    return;
  }
  st.backlog[cand[0].id] = day;
  let pushed = 1;
  let remain = Number.isFinite(probe.remain) ? probe.remain : 0;
  const restN = Math.min(BAIDU_PUSH_DAILY - 1, remain, cand.length - 1);
  if (restN > 0) {
    const rest = cand.slice(1, 1 + restN).map(baiduPushWorkUrl);
    const r2 = await baiduPushUrls(rest, { reason: 'backlog-daily', force: true });
    if (r2.ok) {
      cand.slice(1, 1 + r2.pushed).forEach(w => { st.backlog[w.id] = day; });
      pushed += r2.pushed;
      if (Number.isFinite(r2.remain)) remain = r2.remain;
    } else {
      st.daily.note = String(r2.error || '').slice(0, 120);
    }
  }
  st.daily.pushed = pushed;
  st.daily.remain = remain;
  saveBaiduPushState();
  console.log(`[baidu-push] 每日补推 ${day} 推了 ${pushed} 条，剩配额 ${remain}，待补 ${cand.length - pushed}`);
}

if (BAIDU_PUSH_TOKEN && BAIDU_PUSH_DAILY > 0) {
  console.log(`[baidu-push] 每日补推已启用：每天 ${BAIDU_PUSH_HOUR} 点起最多补推 ${BAIDU_PUSH_DAILY} 条`);
  setTimeout(() => { baiduPushDailyTick().catch(() => {}); }, 30 * 1000);
  setInterval(() => { baiduPushDailyTick().catch(() => {}); }, 10 * 60 * 1000);
}

function notFoundBlock(base) {
  return `<div id="seoContent" class="seo-wrap">
  <div class="page-head"><h1>页面不存在</h1><p>你访问的作品可能已下架、未通过审核，或者链接有误。</p></div>
  <p class="seo-more"><a class="btn-primary" href="/">返回首页浏览全部作品</a></p>
  <div class="seo-links"><div class="seo-links-group"><span class="seo-links-title">你可能想看</span>
    ${byNewest(visibleWorks()).slice(0, 6).map(w => `<a href="/w/${seo.esc(w.id)}">${seo.esc(w.title)}</a>`).join('')}
  </div></div>
</div>`;
}

// 首页
// 首页渲染。2026-12-11 抽出函数体，给 /mobile 复用同一份 HTML——
// 铁律：PC 的 / 一个字都不能变（站长要求「做移动端不影响 PC」），所以这里只多一个开关，
// 不碰任何既有分支；mobile 只改 head 的 robots/canonical，内容与 / 完全一致。
function renderHomePage(req, res, opts) {
  const isMobileRoute = !!(opts && opts.mobile);
  const base = seo.baseUrl(req);
  const q = String(req.query.q || '').trim();
  // 2026-12-14 英文面（/en/ 带斜杠、/en/mobile 等会落到这条首页路由）：池子只留英文作品；
  // 首页 SEO 索引 / 搜索落地页直接读 w.title（不走 publicWork），这里先换成英文标题。
  const pool = byNewest(enList(visibleWorks())).map(w => {
    if (!isEnNow()) return w;
    const t = String(w.titleEn || '').trim();
    return t ? Object.assign({}, w, { title: t }) : w;
  });
  // 和 /api/works 用同一套命中规则：SEO 页 /?q= 搜出来的结果必须和站内搜索一致
  // （包括拼音和错字容错 —— 这里如果只走严格匹配，「记帐」的落地页会比站内少一截）
  const list = q
    ? SEARCH.rank(pool, q).rows
      .sort((a, b) => b.s - a.s || new Date(b.w.createdAt) - new Date(a.w.createdAt))
      .map(r => r.w)
    : pool;

  const description = truncateText(
    `造梦橱窗收录社区提交的网站、小程序、桌面客户端、机器人等作品，涵盖${orderedCategories().slice(0, 5).join('、')}等分类，` +
    `支持搜索、分类浏览、作品榜单与免费投稿。`, 150);

  let headHtml = seo.head({
    title: q
      ? `搜索「${q}」的结果 - ${seo.SITE_NAME}`
      // 平台形态交给 keywords/description，标题只留「收录榜 + 免费投稿」两个记忆点（避免堆词）
      : `${seo.SITE_NAME} - 独立开发者作品收录榜 · 免费投稿`,
    description,
    keywords: [
      '作品集', '作品展示', '工具导航', '网站推荐', '小程序', 'iOS', 'Android', 'macOS', 'Windows',
      '作品投稿', ...orderedCategories().slice(0, 4)
    ].join(','),
    canonical: base + '/',
    // 2026-12-20 站长：首页分享卡缩略图别再用最新那件作品的截图（微信里看着像随手截的图），
    // 换成固定的品牌分享图 /share-cover.jpg（1200×720，5:3 贴近微信卡片缩略图比例，不会被换稿带着变）
    image: seo.absolute(base, '/share-cover.jpg'),
    imageAlt: '造梦橱窗 - 独立开发者的好作品，每天逛逛',
    imageWidth: 1200,
    imageHeight: 720,
    type: 'website',
    noindex: !!q || isMobileRoute,
    // hreflang 互指（2026-12-03 /en）：英文面是 /en。搜索结果页 /?q= 本身 noindex，
    // 带着语言互指反而是噪音，所以只在正常首页输出。
    alternates: q ? [] : seo.langAlternates('/', '/en'),
    jsonLd: seo.websiteLd(base)
  });

  // 首屏 preload：本周精选条是首屏第一块图片内容，但它的图要等 /api/featured 回来、
  // 前端把卡片画出来才开始拉。这里把精选前 4 张的 400 宽缩略图直接塞进 <head>，
  // HTML 一到就开拉，跟 API 请求并行，首屏图片能提前半个 RTT 露出来。
  // 只在非搜索页做：/?q= 是搜索落地页，没有精选条。
  if (!q) {
    // 前 4 张必须跟首屏直出的前 4 张卡同序：同样走 featuredDayList（当日洗牌口径）
    const preImgs = featuredDayList(weekAgg(FEATURED_DAYS), null).slice(0, 4)
      .map(r => {
        const u = String(r.w.thumb || r.w.image || '');
        return u.indexOf('/uploads/') === 0
          ? `<link rel="preload" as="image" href="${seo.esc(seo.absolute(base, '/t/400/' + u.slice('/uploads/'.length)))}" />`
          : '';
      })
      .filter(Boolean).join('');
    if (preImgs) headHtml += preImgs;   // seoHead 整体落在模板 <head> 内的 <!--SEO_HEAD--> 占位符上，追加即可
  }

  const block = seo.homeBlock(base, {
    works: withAuthorNames(list.slice(0, 24)),
    categories: orderedCategories(),
    types: WORK_TYPES,
    // 编辑原创内容入口始终排在首页索引第一行（12-03 定的版式，12-14 作品页分层恢复后保留）：
    // 作品页能收录了，但原创专栏依旧是首页想让爬虫先看到的门面，两件事不冲突。
    columns: columnsData().topics
  });

  // 首屏直出（2026-11-15）：本周精选卡写进 #featRow、广告位数据一起塞进 #dm-boot。
  // 只在真正的首页做（/?q= 是搜索落地页，没有精选条，也没必要带走一整份广告数据）。
  // 精选排名按 15s 缓存（featuredRankAll），20 件作品走一遍 publicWork 约几毫秒，
  // 对首页 TTFB 基本无感；换来的是首屏第一块内容不用等 JS。
  let boot = null;
  if (!q) {
    try {
      // 按当前访客算（有登录态 cookie 时用他本人的口径）：他屏蔽过的作品不该在直出里冒出来
      const rows = featuredBootRows(currentUser(req));
      // 2026-12-23：首页主列表首屏直出（随便逛逛第一批：静态卡 + 同一份 /api/discover 响应体）。
      // 认得出访客（dm_vid cookie）且是匿名中文请求才做；其它情况返回 null，前端照旧取卡。
      const wanderBoot = isMobileRoute ? null : homeWanderBoot(req);
      if (rows.length || wanderBoot) {
        // heroPool 只洗一次：SSR 画的 5 张卡和 #dm-boot 里的池子必须是同一副牌，
        // app.js 才能凭 id 对上原地接管（洗两次会错牌，接管失败就退回重画，首屏又空一下）。
        const heroRows = heroShowcaseRows(req);
        boot = {
          featHtml: rows.map(ssrFeatCard).join(''),
          heroHtml: heroRows.length >= 2 ? heroRows.slice(0, 6).map(ssrHeroCardHtml).join('') : '',
          galleryHtml: (wanderBoot && wanderBoot.galleryHtml) || '',
          // heroPool：首屏 2×2 轮播的混合池（自荐 / 猜你喜欢 / 企业认证 / 优秀作品 + 12-11 追加的四类榜单），每次请求重洗
          json: bootJsonOf({ featured: rows, spotlightFill: spotlightFillRows(req), heroPool: heroRows, featuredTag: featuredTagCss(), heroCycleSec: featuredCfg.heroCycleSec, ads: bootAdPayload(req), wander: (wanderBoot && wanderBoot.wander) || null })
        };
        // 首屏静态卡的前 4 张封面跟 HTML 一起来：写进 <head> 预加载，与 #gallery 里前四张同序
        if (wanderBoot) {
          const preImgs = wanderBoot.wander.list.slice(0, 4).map(w => String(w.thumb || ''))
            .filter(u => u.indexOf('/uploads/') === 0)
            .map(u => `<link rel="preload" as="image" href="${seo.esc(seo.absolute(base, '/t/400/' + u.slice('/uploads/'.length)))}" />`).join('');
          if (preImgs) headHtml += preImgs;
        }
      }
    } catch (e) {
      console.warn('[home-boot] 首屏直出失败，回落骨架 + 前端取数:', e.message);
      boot = null;
    }
  }
  // 首页 HTML 带当前访客口径的精选/广告（currentUser(req)），只能进浏览器私有缓存，不能给共享代理。
  // 2026-12-16 站长：反复出现「改了但刷新还是旧页面」——原来的 max-age=60 会让刷新在 60 秒内直接
  // 命中旧 HTML，看不出改动。改成 no-cache：每次都用 ETag 重新校验（没变就 304，很轻），不再有陈旧窗口。
  // Vary: Cookie 防止同一浏览器登录态切换后命中上一个人的缓存。
  res.setHeader('Vary', 'Cookie');
  // 2026-12-23 P1 首页首屏提速：匿名（完全无 Cookie）首页整页 HTML 进程内微缓存 15s。
  // 为什么：首页每次渲染都要跑 shell() 多次全串替换 + 90KB boot JSON 拼装，线上本机实测 80~110ms；
  //   微缓存命中后直接吐字符串（~1ms），且模板/静态资源 mtime 变化（tplStamp）会立刻失效，不会发出旧页。
  // 边界：只缓存 `/` 的非搜索、非手机路由、无 Cookie、非英文路径请求 —— 带 Cookie（登录/偏好）的请求照旧
  //   实时渲染，首页 boot 里的广告频控/精选口径按访客算的部分因此会在这 15s 内对匿名访客共享
  //   （匿名本就没有账号维度，影响仅为 heroPool 洗牌结果相同、广告展示频控按缓存窗口而非逐人）。
  const homeCacheable = !isMobileRoute && !q && !req.headers.cookie && !req.isEnPath;
  if (homeCacheable) {
    const now = Date.now();
    // tplStamp() 是「模板 + frontend 下所有 css/js 的最大 mtime」，每次存缓存时记下；任意资源更新即失效
    if (homeHtmlCache.html && homeHtmlCache.stamp === tplStamp() && now - homeHtmlCache.at < HOME_HTML_CACHE_MS) {
      res.status(200).set('Content-Type', 'text/html; charset=utf-8')
        .set('Cache-Control', 'private, no-cache, must-revalidate')
        .send(homeHtmlCache.html);
      return;
    }
    // 与 sendHtml 完全同一套后处理（stripHtmlComments → zhHtmlAlternates → enHtmlRewrite）
    const finalHtml = stripHtmlComments(zhHtmlAlternates(enHtmlRewrite(shell(headHtml, '', block, boot), req), req));
    homeHtmlCache = { at: now, stamp: tplStamp(), html: finalHtml };
    res.status(200).set('Content-Type', 'text/html; charset=utf-8')
      .set('Cache-Control', 'private, no-cache, must-revalidate')
      .send(finalHtml);
    return;
  }
  sendHtml(res, shell(headHtml, '', block, boot), 200, 'private, no-cache, must-revalidate');
}

// 匿名首页 HTML 微缓存（见 renderHomePage 末尾）。存最近一份最终字节 + 时间 + 模板签名。
const HOME_HTML_CACHE_MS = 15000;
let homeHtmlCache = { at: 0, stamp: '', html: '' };

app.get('/', (req, res) => renderHomePage(req, res));
// 移动端入口（2026-12-11）：与首页同一份 HTML，只是 URL 好记、方便在微信里发。
// noindex + canonical 指回 /，避免搜索引擎把它当成 / 的重复内容。
app.get('/mobile', (req, res) => renderHomePage(req, res, { mobile: true }));

app.get('/index.html', (req, res) => res.redirect(301, '/'));

// 作品详情页（可被搜索引擎收录的独立页面）
// 匿名投稿查询凭证：没有账号的人凭提交后拿到的链接回来看审核进度（页面自包含，不加载前端 App）
// 注意：早年印出去的二维码编的是 /s/<短码>，先按短码兜一层（老码不过期），查不到再走进度查询
app.get('/s/:token', (req, res) => {
  const token = String(req.params.token || '').trim();
  const shortCode = token.replace(/[^a-z0-9]/gi, '').slice(0, 16);
  if (shortCode && token === shortCode && scanShortHit(shortCode)) return scanLanding(req, res, shortCode);
  const w = works.find(x => x.lookupToken && x.lookupToken === token);
  const label = w ? statusLabelOf(w) : null;
  if (!w) {
    // 兜底页保持自包含（不加载前端 App）：图标尺寸、暗色适配都在这几十行内联样式里自己解决
    return sendHtml(res, `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>查询链接已失效 · 造梦橱窗</title>
<style>
  .ico svg{width:34px;height:34px;display:block}
  @keyframes dm404In{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:none}}
  @media (prefers-color-scheme: dark){
    body{background:#17161a !important;color:#e8e6e1 !important}
    .dm-card{background:#211f26 !important;box-shadow:0 8px 30px rgba(0,0,0,.4) !important}
    .dm-sub{color:#9a97a3 !important}
    .dm-tip{background:rgba(255,255,255,.06) !important;color:#b6b3bd !important}
    .dm-ico{background:rgba(255,255,255,.08) !important;color:#e8e6e1 !important}
    .dm-ghost{background:transparent !important;color:#e8e6e1 !important;border-color:#4a4752 !important}
  }
</style></head>
<body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#f6f5f2;font-family:system-ui,-apple-system,'PingFang SC',sans-serif;color:#222">
<div class="dm-card" style="max-width:420px;margin:20px;padding:36px 30px 28px;text-align:center;background:#fff;border-radius:16px;box-shadow:0 8px 30px rgba(0,0,0,.06);animation:dm404In .35s ease-out">
  <div class="dm-ico" style="width:72px;height:72px;margin:0 auto 16px;display:flex;align-items:center;justify-content:center;border-radius:50%;background:#f6f5f2;color:#111">${seo.svgIco('search')}</div>
  <h1 style="font-size:17px;font-weight:600;margin:0 0 8px">这个查询链接已失效</h1>
  <p class="dm-sub" style="font-size:13px;line-height:1.8;color:#666;margin:0 0 18px">通常是这两种情况：<br>链接复制得不完整（少一个字符就查不到）；<br>或者这条投稿记录已被删除。</p>
  <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap;margin-bottom:16px">
    <a href="/" style="flex:1;min-width:130px;box-sizing:border-box;padding:11px 16px;border-radius:10px;background:#111;color:#fff;text-decoration:none;font-size:13px">回到首页逛逛</a>
    <a href="/?feedback=1" class="dm-ghost" style="flex:1;min-width:130px;box-sizing:border-box;padding:11px 16px;border-radius:10px;background:#fff;color:#111;border:1px solid #ddd;text-decoration:none;font-size:13px">找站长问问</a>
  </div>
  <p class="dm-tip" style="font-size:12px;line-height:1.7;color:#888;background:#f6f5f2;border-radius:10px;padding:10px 14px;margin:0;text-align:left">小提示：想再查进度，从投稿成功那一步的消息里把链接完整复制过来再打开，手动输入很容易漏字符；想重新投稿的话，回首页点「投稿」就行。</p>
</div></body></html>`, 404);
  }
  // 时间字段有的是 ISO 字符串、有的是毫秒数（老数据），统一格式化，别把 1793797272112 直接印给作者看
  const fmtWhen = v => {
    if (v === null || v === undefined || v === '') return '';
    const d = new Date(typeof v === 'number' ? v : String(v));
    return isNaN(d) ? String(v) : d.toISOString().slice(0, 16).replace('T', ' ');
  };
  const rows = [
    ['当前状态', label.text],
    ['提交时间', fmtWhen(w.createdAt)],
    ['最近更新', fmtWhen(w.updatedAt || w.createdAt)],
    w.eta ? ['预计上线', w.eta] : null,
    typeof w.progress === 'number' ? ['完成度', w.progress + '%'] : null
  ].filter(Boolean);
  const linkOk = stageOf(w) === 'live' && (w.status || 'approved') === 'approved';
  sendHtml(res, `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>投稿进度 · ${seo.esc(w.title)}</title></head>
<body style="margin:0;background:#f6f5f2;font-family:system-ui,-apple-system,'PingFang SC',sans-serif;color:#222">
<div style="max-width:560px;margin:0 auto;padding:28px 18px 48px">
  <p style="font-size:12px;color:#888;margin:0 0 14px">造梦橱窗 · 投稿进度查询</p>
  <div style="background:#fff;border-radius:14px;padding:18px;display:flex;gap:14px;align-items:flex-start">
    ${w.image ? `<img src="${seo.esc(w.thumb || w.image)}" alt="" style="width:84px;height:84px;object-fit:cover;border-radius:10px;flex:none" />` : ''}
    <div style="min-width:0">
      <h1 style="font-size:16px;font-weight:500;margin:0 0 8px;line-height:1.4">${seo.esc(w.title)}</h1>
      <span style="display:inline-block;padding:3px 9px;border-radius:999px;font-size:12px;background:${label.bg};color:${label.fg}">${label.text}</span>
      ${w.offlineReason ? `<p style="font-size:13px;color:#a32d2d;line-height:1.6;margin:10px 0 0">下架原因：${seo.esc(w.offlineReason)}</p>` : ''}
    </div>
  </div>
  <div style="background:#fff;border-radius:14px;margin-top:12px;padding:6px 18px">
    ${rows.map(([k, v]) => `<div style="display:flex;justify-content:space-between;gap:12px;padding:11px 0;border-bottom:1px solid #efeee9;font-size:13px">
      <span style="color:#888">${k}</span><b style="font-weight:500;text-align:right">${seo.esc(String(v))}</b></div>`).join('')}
  </div>
  <p style="font-size:12px;color:#888;line-height:1.8;margin:14px 0 0">
    收藏这个链接就能随时回来看进度，不用注册账号。
    <button type="button" id="copyStatusLink" style="margin-left:2px;padding:2px 9px;border-radius:999px;border:1px solid #dcdae3;background:#fff;color:#555;font-size:12px;font-family:inherit;cursor:pointer">复制链接</button><br />
    ${label.tip}
  </p>
  ${!w.userId ? `<div id="claimBox" data-token="${seo.esc(token)}" style="display:none;background:#fff;border:1px solid #e3dcf7;border-radius:14px;margin-top:14px;padding:16px 18px">
    <b style="display:block;font-size:14px;font-weight:500;margin-bottom:6px">这件作品还没有归属</b>
    <p style="font-size:13px;color:#666;line-height:1.7;margin:0 0 12px">这是你投稿时拿到的链接，带着只有投稿人能看到的凭据。登录后提交，管理员确认一下就会归到你名下：署名、数据看板、编辑与推广权限都归你，上传奖励全额到账（首件 200 盏，之后每件 50 盏），不用等观察期。</p>
    <a href="/?claimToken=${seo.esc(token)}" style="display:inline-block;padding:10px 16px;border-radius:8px;background:#5b46d9;color:#fff;text-decoration:none;font-size:13px">存到我名下 →</a>
    <p style="font-size:12px;color:#999;line-height:1.6;margin:10px 0 0">这个入口只对投过稿的那台设备显示。换了手机/浏览器就看不到，需要认领可以在页面底部「意见建议」里说明。</p>
  </div>` : ''}
  <div style="margin-top:18px;display:flex;gap:10px;flex-wrap:wrap">
    ${linkOk ? `<a href="/w/${seo.esc(w.id)}" style="padding:10px 16px;border-radius:8px;background:#111;color:#fff;text-decoration:none;font-size:13px">作品已上线，去看看</a>` : ''}
    <a href="/" style="padding:10px 16px;border-radius:8px;border:1px solid #ddd;color:#222;text-decoration:none;font-size:13px">回到首页</a>
  </div>
</div>
<script>
(function () {
  // 认领入口只对本机投过稿的人显示：投稿成功时前端把这个 token 记进了 localStorage，
  // 转发出去的链接在别人手机上是看不到「存到我名下」的，避免随手点走别人的作品。
  try {
    var box = document.getElementById('claimBox');
    if (box) {
      var tok = box.getAttribute('data-token');
      var list = JSON.parse(localStorage.getItem('dm_my_claim_tokens') || '[]');
      if (Array.isArray(list) && list.some(function (x) { return x && x.token === tok; })) {
        box.style.display = '';
      }
    }
  } catch (e) {}
  // 复制链接：随手能存一份，别让匿名作者关掉页面就找不回来
  var btn = document.getElementById('copyStatusLink');
  if (!btn) return;
  function done() {
    btn.textContent = '已复制';
    setTimeout(function () { btn.textContent = '复制链接'; }, 1800);
  }
  function fallback() {
    var t = document.createElement('textarea');
    t.value = location.href;
    t.style.position = 'fixed'; t.style.opacity = '0';
    document.body.appendChild(t); t.select();
    try { document.execCommand('copy'); done(); } catch (e) {}
    document.body.removeChild(t);
  }
  btn.addEventListener('click', function () {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(location.href).then(done, fallback);
    } else fallback();
  });
})();
</script>
</body></html>`);
});

// 2026-12-12：换正式地址的 301/302 要把原 query 原样带过去。
// 为什么：已经发出去的老分享链接是 /w/<id>?ref=<uid>、/u/<账号名>?ref=<uid> 这种形态，
// 作者设了 slug / 改了账号名之后这些地址会 301 到 canonical，若只给干净路径，
// ?ref= 就断在门外——前端 captureRef 读不到、注册归因和分享灯火全丢。
// 带过去的风险为零：前端用完立刻 replaceState 摘掉，统计路径也不含它。
function carryQuery(req, path) {
  const i = (req.originalUrl || '').indexOf('?');
  return i >= 0 ? path + String(req.originalUrl).slice(i) : path;
}

app.get('/w/:id', (req, res) => {
  const base = seo.baseUrl(req);
  const key = String(req.params.id || '');
  let raw = works.find(x => x.id === key);

  // 固定链接（2026-12-10）：slug 与作品 id 平级直达；老 slug（换下来的）301 到现用地址。
  // slug 先于「合并件 302」判断：作者自己买的地址不该被别的跳转规则抢走。
  if (!raw) {
    const hit = workBySlug(key);
    if (hit) {
      if (hit.retired || workSlugOf(hit.work) !== key) return res.redirect(301, carryQuery(req, workPathOf(hit.work)));
      raw = hit.work;
    }
  }

  // 合并后留下的老链接 / 老二维码：302 到保留件（顺链最多追 5 层，防止环）
  if (!raw) {
    let rid = req.params.id, hops = 0;
    while (workRedirects[rid] && hops++ < 5) rid = workRedirects[rid];
    if (rid !== req.params.id) return res.redirect(302, carryQuery(req, '/w/' + encodeURIComponent(rid)));
  }

  // 易混字符兜底：老作品 id 是 base36，可能带 0/o/1/l/i，口述或截图抄写容易看串。
  // 精确命中失败时把双方归一化（大小写折叠、0→o、1/i→l）再比一次；
  // 恰好命中一件才认，多条命中说明有歧义，不猜，维持 404。
  if (!raw) {
    const want = normWorkId(req.params.id);
    const hits = want ? works.filter(x => normWorkId(x.id) === want) : [];
    if (hits.length === 1) raw = hits[0];
  }

  // 管理员（后台登录后的 cookie，或脚本带 x-admin-key）可以打开已下架 / 待审作品的详情，
  // 方便后台核对内容后再决定是否恢复上架；其他人一律按不存在处理
  if (!raw || (!isPublished(raw) && !isAdmin(req))) {
    // 生产接口模式：本地数据里根本没这件作品（线上刚发的），页面别报假 404，直接转给线上
    if (!raw && devEnv.fallbackPage(req, res)) return;
    const headHtml = seo.head({
      title: `页面不存在 - ${seo.SITE_NAME}`,
      description: '该作品可能已下架或未通过审核。',
      canonical: base + '/',
      noindex: true
    });
    return sendHtml(res, shell(headHtml, notFoundBlock(base)), 404);
  }

  // 作者自主下架的作品：作者本人（含管理员）能打开，其他人一律按不存在处理（404 + noindex）
  // 2026-12-15 定时件放行：定时未到点的作品详情页改成可以直接打开（认领邮件里的详情页认领链接要能
  // 让作者看到自己的作品），但它仍不进列表/榜单/sitemap（那些走 isVisible，本就不收定时件），
  // 且下方 noindex 会把它挡在搜索引擎外——"站内不展示、直链可打开、不被收录"三个口径互不冲突。
  {
    const viewer = currentUser(req);
    const isOwner = !!(viewer && raw.userId && viewer.id === raw.userId);
    // 2026-12-16 enOnly：仅英文站展示的作品，中文页面直链当不存在（/en/w/:id 才放行）
    if (raw.enOnly && !isEnReq(req) && !isAdmin(req) && !isSiteOwner(viewer)) {
      const headHtml = seo.head({
        title: `页面不存在 - ${seo.SITE_NAME}`,
        description: '该作品可能已下架或未通过审核。',
        canonical: base + '/',
        noindex: true
      });
      return sendHtml(res, shell(headHtml, notFoundBlock(base)), 404);
    }
    if (raw.hidden && !isAdmin(req) && !isOwner && !isSiteOwner(viewer)) {
      const headHtml = seo.head({
        title: `页面不存在 - ${seo.SITE_NAME}`,
        description: '该作品可能已下架或未通过审核。',
        canonical: base + '/',
        noindex: true
      });
      return sendHtml(res, shell(headHtml, notFoundBlock(base)), 404);
    }
  }

  // 设了固定链接的作品：老 id 地址一律 301 到正式地址（一条作品只留一个对外地址，
  // 名片/二维码/分享卡不会分叉）。放在「存在 + 上下架」判断之后：未上架的作品不能靠一次跳转
  // 暴露自己存在，也不能被搜索引擎从一个 301 追到不该看的页面。
  if (raw.slug && key !== raw.slug) return res.redirect(301, carryQuery(req, workPathOf(raw)));

  // 预告 / 平台上架审核中的作品也能打开完整页，但不给外链、不进搜索引擎收录
  const isLiveStage = stageOf(raw) === 'live';
  // 2026-12-14 英文面：SSR 首屏标题/正文/meta/相关卡也切英文字段（爬虫与直开访客都会看到）。
  // 中文面 enDisplayOf 原样返回；只有 introEn 非空才覆盖。
  const enW = isEnReq(req) && String(raw.introEn || '').trim();
  const w = enW
    ? enDisplayOf(publicWork(isLiveStage ? raw : { ...raw, link: '', links: {}, qrcode: '' }))
    : publicWork(isLiveStage ? raw : { ...raw, link: '', links: {}, qrcode: '' });
  w.introHtml = md.render(enW ? raw.introEn : (raw.prompt || ''));   // SEO 详情页把简介按 Markdown 渲染（白名单标签）
  // AI 一句话点评（2026-11-26 上线，2026-12-02 改口径）：不再写进服务端 SSR 正文，
  // 抓取器读到的详情页正文是作者原始介绍；真人打开时由前端 bindSeoRail 从详情接口补齐。
  // 字段仍留着供前端判断（未生成时前端会请求生成，作者关掉的不显示）。
  const pageUrl = base + workPathOf(w);   // 2026-12-10：canonical 跟固定链接走，设了 slug 就是 /w/<slug>
  // meta description：有简介用简介，没有就用 seo.describeWork 按真实数据拼（见 seo.js）
  const description = seo.describeWork(w, 150);
  const trail = [
    { name: '首页', href: '/' },
    { name: w.category, href: '/c/' + encodeURIComponent(w.category) },
    { name: w.title }
  ];
  // 相关作品：增强内链，帮助爬虫发现更多页面。
  // 与前端详情弹窗共用 relatedWorksOf（关键词重合 + 协同过滤混排），保证两边推荐一致。
  const related = relatedWorksOf(w, null, 6);
  // 作者的其他作品（2026-11-27）：SSR 页独立一节，排在相关作品前面（与前端弹窗同序）。
  // 爬虫顺着作者件爬能多带走一串同源内链，对创作者页权重也有帮助。
  const moreByAuthor = sameAuthorWorksOf(w, null, 6);

  // og:image 走社交缩略图 /og/（2026-11-25）：微信/QQ 抓原图动辄百 KB 容易超时降级，
  // /og/ 出 JPEG（不用 WebP，抓取器兼容性最稳），1200 宽比卡片图清楚、体积仍远小于原图。
  // 站内 /uploads/ 才转，站外图原样给，空图兜底站点 logo。
  const ogSrc = String(w.thumb || w.image || '');
  const ogImg = ogSrc.indexOf('/uploads/') === 0
    ? seo.absolute(base, '/og/' + ogSrc.slice('/uploads/'.length))
    : (ogSrc ? seo.absolute(base, ogSrc) : seo.absolute(base, '/logo.svg'));
  // 2026-12-24 需求长尾页内链：这件作品命中了哪些 /use/<slug>（只挂已上线作品，待审/定时的页面不给外链）。
  // 2026-12-28 提前到 head 之前算：SoftwareApplication 的 keywords 也要带上这些长尾需求名。
  const workUses = isLiveStage ? useLinksForWork(raw) : [];
  const headHtml = seo.head({
    // 2026-12-14 英文面：详情页 <title>/description/imageAlt 也要英文，不能只换正文
    // （原来标题后缀「分类作品 - 造梦橱窗」和中文简介会让英文页 SEO 卡片中英混排）
    // 2026-12-28 中文面：标题/描述/关键词融入作者已填的真实长尾词（见 seo.workTitle / workDescription / workKeywords）
    title: enW ? `${w.title} - ${seo.SITE_NAME_EN}` : seo.workTitle(w),
    description: enW ? truncateText(md.plain(raw.introEn), 150) : seo.workDescription(raw, 150),
    keywords: enW
      ? [w.title, w.author].concat(typesOf(w), w.keywords || []).filter(Boolean).join(',')
      : seo.workKeywords(w, [w.title, w.author, w.category].concat(typesOf(w), w.keywords || [], ['作品', '工具']).filter(Boolean).join(',')),
    canonical: pageUrl,
    image: ogImg,
    imageAlt: enW ? `${w.title} screenshot` : `${w.title} 作品截图`,
    type: 'article',
    publishedTime: w.createdAt,
    modifiedTime: w.updatedAt || w.createdAt,
    // 2026-12-14 站长拍板「分层恢复」：广告已过审并稳定投放，作品页按内容厚度分层收录。
    // 12-03 的整体降索引是为了过 AdSense「规模化低价值内容」审核的一次性手段；如今约束解除，
    // 恢复正文达标的作品页进索引（与首页/英文首页 24 内链、sitemap 同一 isThinWork 口径），
    // 真正的内容空壳（综合正文 <80 字）继续 noindex,follow——既补回搜索曝光，又不重蹈薄页覆辙。
    // 非 live 阶段（待审/定时未到/作者下架）一律 noindex，跟恢复前一致，不受分层影响。
    // 2026-12-15：定时未到点的作品详情页现在可直开（认领链接要用），但仍 noindex 不收录，
    // 保持"站内不展示"口径；到点后 isScheduledPending 转 false，自动进索引，无需再改代码。
    // follow 一直保留：爬虫仍顺着详情页走作者与分类链接，站内可见性完全不变。
    noindex: (!isLiveStage || isScheduledPending(raw)) ? true : (seo.isThinWork(raw, isEnReq(req) ? 'en' : '') ? 'follow' : false),
    jsonLd: [
      seo.workLd(base, withAuthorName(w), pageUrl, { uses: workUses }),
      seo.breadcrumbLd(base, trail)
    ]
  });

  // ?full=1 → 完整页面形态（用于分享与搜索引擎收录，前端不再自动弹窗）
  const fullPage = req.query.full === '1' || req.query.full === 'true';

  // 灯火解锁：服务端页同样不给入口——锁着的作品抹掉链接与小程序码，只留「N 盏解锁」的说明。
  // （爬虫和未登录访客都走这条 HTML，不能只在客户端藏）
  const lampPrice = w.paidModel === 'lamp' ? normLampPrice(w.lampPrice) : 0;
  const ssrWork = { ...withAuthorName(w), lampPrice };
  if (lampPrice) {
    ssrWork.link = '';
    ssrWork.qrcode = '';
    ssrWork.qrSrc = '';
    ssrWork.qrReal = false;
  } else {
    ssrWork.qrSrc = workQrOf(w).src;
    ssrWork.qrReal = workQrOf(w).real;
  }

  // 2026-12-17：详情 JSON 直出（与 /api/works/:id 同口径）—— 前端路由到 /w/:id 时直接消费这份数据渲染正式详情，
  // 不必再发一次详情接口；失败时不注入，前端照旧走 /api/works/:id，不影响页面。
  let detailBootScript = '';
  try {
    const boot = { key: key, data: workDetailPayload(raw, req, currentUser(req)) };
    detailBootScript = '<script id="dm-work-boot" type="application/json">' + JSON.stringify(boot).replace(/</g, '\\u003c') + '</script>';
  } catch (e) { console.warn('[work-boot] 详情直出失败，回落前端取数:', e.message); }
  sendHtml(res, shell(headHtml, seo.workArticle(base, ssrWork, trail, withAuthorNames(related), { full: fullPage, moreByAuthor: withAuthorNames(moreByAuthor), uses: workUses }) + detailBootScript));
});

// 作品档案页（/case/:id，2026-12-04）：给作者「展示 + 证明 + 分发」用的公开证明页。
// 为什么另开一页而不是塞进 /w/:id 详情：详情页是 SPA 弹窗、带一整屏站内导航，截图和贴到
// 产品主页/GitHub 都太重；档案页只有作品本身的可公开数据 + 一段可复制的嵌入代码，自包含、好截图。
// 数据全部现算自既有来源（works.json / 互动账本 / 期刊定稿档案），不新造指标、不落新文件。
// 收录口径：档案页恒 noindex,follow + canonical 指回详情页——它是同一件作品的「证明视图」，
// 不是第二个可索引页面。2026-12-14 详情页分层恢复收录后仍保持这样：避免每件作品多一页重复内容
// 冲淡索引质量（这也是 12-03 踩过 AdSense「规模化低价值内容」后定下的老规矩，没有因恢复而改）。
// 嵌入方式不用 iframe：站点 CSP frame-ancestors 只放 self + Google，第三方套不了；
// 改给一段自包含 HTML（内联样式 + 回链），作者贴到任意网站/GitHub README 都能显示。
app.get('/case/:id', (req, res) => {
  const base = seo.baseUrl(req);
  const raw = works.find(x => x.id === req.params.id);
  const deny = () => {
    const headHtml = seo.head({
      title: `页面不存在 - ${seo.SITE_NAME}`,
      description: '该作品可能已下架或未通过审核。',
      canonical: base + '/', noindex: true
    });
    return sendHtml(res, shell(headHtml, notFoundBlock(base)), 404);
  };
  if (!raw || !isPublished(raw)) return deny();
  const viewer = currentUser(req);
  const isOwner = !!(viewer && raw.userId && viewer.id === raw.userId);
  if ((!isVisible(raw) || raw.hidden) && !isAdmin(req) && !isOwner) return deny();

  const w = publicWork(raw, viewer);
  // 去重访客跟详情接口 viewsUv 同源（workPvUv 按账号/本机/设备去重），别另算一套。
  const uv = workPvUv(raw.id, 36500).uv;
  // 星梦期刊上榜：定稿档案 data/journals.json 的 list 逐条带 rank，统计上榜次数与最好名次。
  // 不用「精选次数」——featured 只存当前状态、没有历史存档，硬算就是编指标。
  let journalTimes = 0, journalBest = 0;
  for (const t of ['week', 'month']) {
    for (const key of Object.keys(journals[t] || {})) {
      const iss = journals[t][key];
      for (const it of (Array.isArray(iss.list) ? iss.list : [])) {
        if (it.id !== raw.id) continue;
        journalTimes++;
        const r = Number(it.rank) || 0;
        if (r > 0 && (!journalBest || r < journalBest)) journalBest = r;
      }
    }
  }

  const caseUrl = base + '/case/' + encodeURIComponent(raw.id);
  const detailUrl = base + workPathOf(raw);   // 档案页 canonical 跟固定链接走
  // 嵌入卡里的封面必须绝对地址：相对 /uploads/... 贴到别人站上会指向对方域名。站外图原样。
  const thumbSrc = String(w.thumb || w.image || '');
  const absThumb = thumbSrc.indexOf('/uploads/') === 0
    ? seo.absolute(base, thumbSrc)
    : (thumbSrc ? thumbSrc : seo.absolute(base, '/logo.svg'));
  const embedName = w.titleName || w.title;
  const embedTag = w.titleTag || '';
  // 眉标只说「我的作品 / 造梦橱窗」——作者自述型，不暗示被本站收录或背书（12-04 徽章口径）。
  const embedHtml = `<a href="${caseUrl}" style="display:inline-flex;align-items:center;gap:10px;padding:10px 14px;border:1px solid #e5e8ec;border-radius:10px;background:#fff;text-decoration:none;font:14px/1.5 -apple-system,BlinkMacSystemFont,'PingFang SC',sans-serif;color:#1f2329;box-shadow:0 1px 3px rgba(0,0,0,.05)">
  <img src="${absThumb}" alt="" width="40" height="40" style="width:40px;height:40px;border-radius:8px;object-fit:cover;display:block;flex:none">
  <span style="display:flex;flex-direction:column;gap:2px;min-width:0">
    <span style="font-size:11px;color:#8a9099">我的作品 · 造梦橱窗</span>
    <span style="font-weight:600;color:#1f2329">${seo.esc(embedName + (embedTag ? ' ' + embedTag : ''))}</span>
  </span>
</a>`;
  // GitHub README 会剥掉内联 style（github/markup 的 sanitizer），那份 HTML 贴过去样式全丢；
  // 另给一份纯 Markdown：封面图 + 文字链接，GitHub / 掘金 / 语雀都能正常显示。
  // 方括号和换行先去掉，避免标题里的 ] 把 Markdown 链接截断。
  const mdText = s => String(s || '').replace(/[\[\]]/g, '').replace(/\s+/g, ' ').trim();
  const embedTitle = mdText(embedName + (embedTag ? ' ' + embedTag : ''));
  const embedMd = `[![${embedTitle}](${absThumb})](${caseUrl})\n\n**我的作品 · 造梦橱窗** — [${embedTitle}](${caseUrl})\n\n点卡片看公开数据、作品详情和外链。`;

  const headHtml = seo.head({
    title: `${w.title} · 作品档案 - ${seo.SITE_NAME}`,
    description: truncateText(`${w.title} 的公开作品档案：${w.introText || '独立开发者作品'}。被 ${uv} 人看过，获赞 ${w.likes}，收藏 ${w.favs}。`, 150),
    canonical: detailUrl,
    type: 'website',
    noindex: 'follow'
  });

  // 页内样式只服务这一页，不进 style.css——那一线只能走 --hunks 补丁，整文件覆盖会冲掉线上压缩版。
  const block = `<div id="seoContent" class="seo-wrap case-page">
  <style>
  .case-page .case-head{display:flex;gap:16px;align-items:flex-start;padding:30px 0 18px}
  .case-page .case-cover{width:76px;height:76px;flex:none;border-radius:12px;object-fit:cover;background:#f2f3f5}
  .case-page .case-tt{font-size:22px;font-weight:700;margin:0 0 6px;line-height:1.4}
  .case-page .case-by{font-size:13px;color:var(--muted)}
  .case-page .case-intro{font-size:14px;line-height:1.85;color:var(--text);margin:0 0 18px;max-width:720px;white-space:pre-wrap}
  .case-page .case-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:0 0 22px}
  .case-page .case-cell{background:#fff;border:1px solid var(--border);border-radius:10px;padding:14px 16px}
  .case-page .case-n{display:block;font-size:22px;font-weight:700;color:var(--primary);line-height:1.3}
  .case-page .case-l{display:block;font-size:12px;color:var(--muted);margin-top:4px}
  .case-page .case-note{font-size:13px;color:var(--muted);line-height:1.8;margin:0 0 22px;padding:10px 14px;background:#fafbfc;border-radius:8px}
  .case-page .case-embed{background:#fff;border:1px solid var(--border);border-radius:12px;padding:18px 20px;margin-bottom:22px}
  .case-page .case-embed h2{font-size:16px;margin:0 0 8px}
  .case-page .case-embed p{font-size:13px;color:var(--muted);line-height:1.75;margin:0 0 12px}
  /* 嵌入卡预览（2026-12-08 站长：光甩一段代码没人知道贴出去长啥样、给谁用） */
  .case-page .case-preview{position:relative;background:#fafbfc;border:1px dashed var(--border);border-radius:12px;padding:36px 18px 18px;margin:0 0 16px}
  .case-page .case-preview-tag{position:absolute;top:11px;left:16px;font-size:12px;color:var(--muted)}
  .case-page .case-preview a{pointer-events:none}
  .case-page .case-facts{margin:0 0 18px;padding-left:20px;font-size:13px;line-height:1.9;color:var(--muted)}
  .case-page .case-facts b{color:var(--text);font-weight:600}
  .case-page .case-code-block{margin-bottom:16px}
  .case-page .case-code-head{display:flex;gap:10px;align-items:baseline;flex-wrap:wrap;margin-bottom:7px}
  .case-page .case-code-head b{font-size:13px}
  .case-page .case-code-head span{font-size:12px;color:var(--muted)}
  .case-page .case-code{width:100%;box-sizing:border-box;min-height:110px;font:12px/1.6 ui-monospace,Consolas,monospace;border:1px solid var(--border);border-radius:8px;padding:12px;background:#fafbfc;color:var(--text);resize:vertical}
  .case-page .case-code-block > button{margin-top:8px;font-size:13px;padding:8px 16px;border-radius:8px;border:1px solid var(--primary);background:var(--primary);color:#fff;cursor:pointer;line-height:1.5}
  .case-page .case-btns{display:flex;gap:10px;flex-wrap:wrap;margin-top:12px}
  .case-page .case-btns a,.case-page .case-btns button{font-size:13px;padding:8px 16px;border-radius:8px;border:1px solid var(--primary);background:var(--primary);color:#fff;cursor:pointer;text-decoration:none;line-height:1.5}
  .case-page .case-btns a.ghost,.case-page .case-btns button.ghost{background:#fff;color:var(--primary)}
  @media(max-width:640px){.case-page .case-grid{grid-template-columns:repeat(2,1fr)}.case-page .case-head{gap:12px}.case-page .case-cover{width:60px;height:60px}}
  </style>
  ${seo.breadcrumbHtml(base, [{ name: '首页', href: '/' }, { name: w.title, href: '/w/' + raw.id }, { name: '作品档案' }])}
  <div class="case-head">
    <img class="case-cover" src="${seo.esc(absThumb)}" alt="" loading="eager">
    <div>
      <h1 class="case-tt">${seo.esc(w.title)}</h1>
      <div class="case-by">作者 ${seo.esc(w.authorName || w.author || '')} · ${seo.esc(String(w.createdAt || '').slice(0, 10))} 上架</div>
    </div>
  </div>
  <p class="case-intro">${seo.esc(w.introText || '')}</p>
  <div class="case-grid">
    <div class="case-cell"><span class="case-n">${uv}</span><span class="case-l">看过的人</span></div>
    <div class="case-cell"><span class="case-n">${w.likes || 0}</span><span class="case-l">获赞</span></div>
    <div class="case-cell"><span class="case-n">${w.favs || 0}</span><span class="case-l">收藏</span></div>
    <div class="case-cell"><span class="case-n">${w.commentCount || 0}</span><span class="case-l">评论</span></div>
  </div>
  <p class="case-note">${journalTimes
    ? `星梦期刊上榜 ${journalTimes} 次${journalBest ? `，最好第 ${journalBest} 名` : ''}。上榜按定稿档案记，截稿后再过 7 天定稿，不再回改。`
    : '还没上过星梦期刊。上榜按近 7 天增量评，截稿后再过 7 天定稿。'}</p>
  <div class="case-embed">
    <h2>把这张卡片放到你的网站</h2>
    <p>这是给<b>作品作者本人</b>用的自述展示位：贴在你的产品主页、博客、GitHub README 或文档里，让访客看到「这是我做的作品」，点一下就回到这个档案页看公开数据、打开作品详情。卡片由你自述，造梦橱窗不为作品背书，也不替你写推荐语。</p>
    <div class="case-preview">
      <span class="case-preview-tag">贴出去后长这样（真实预览，点不动）</span>
      ${embedHtml}
    </div>
    <ul class="case-facts">
      <li><b>别人看到什么</b>：左边作品封面，右边「我的作品 · 造梦橱窗」+ 作品名；点卡片回到这个档案页，能看到 ${uv} 次浏览、${w.likes || 0} 获赞、${w.favs || 0} 收藏等公开数据，再点「查看作品详情」打开作品。</li>
      <li><b>贴在哪</b>：自己的网站 / 博客 / 文档用「HTML 版」，带样式；GitHub README / 掘金 / 语雀会过滤内联样式，请用「Markdown 版」，显示封面图 + 文字链接。</li>
      <li><b>要不要维护</b>：代码是生成时写死的，不会自己更新；作品改名或换封面后，回来重新复制一次即可。档案页里的数据是现算的，不用改代码。</li>
    </ul>
    <div class="case-code-block">
      <div class="case-code-head"><b>HTML 版</b><span>个人网站 / 博客 / 支持 HTML 的文档</span></div>
      <textarea class="case-code" id="caseCode" readonly spellcheck="false">${seo.esc(embedHtml)}</textarea>
      <button type="button" data-copy="caseCode">复制 HTML 版</button>
    </div>
    <div class="case-code-block">
      <div class="case-code-head"><b>Markdown 版</b><span>GitHub README / 掘金 / 语雀（内联样式会被过滤）</span></div>
      <textarea class="case-code" id="caseMdCode" readonly spellcheck="false">${seo.esc(embedMd)}</textarea>
      <button type="button" data-copy="caseMdCode">复制 Markdown 版</button>
    </div>
    <div class="case-btns">
      <a class="ghost" href="/guide">看外宣指南：11 个可发新品的地方</a>
      <a class="ghost" href="/w/${encodeURIComponent(raw.id)}">查看作品详情</a>
    </div>
  </div>
  <p class="seo-more"><a class="btn-ghost" href="/">← 返回首页</a></p>
  <script>
  (function(){
    // 两块代码各有复制按钮（2026-12-08）：换封面/改名后回本页重新复制，别让用户复制错那份。
    document.querySelectorAll('.case-code-block button[data-copy]').forEach(function(b){
      var t=document.getElementById(b.getAttribute('data-copy')), label=b.textContent;
      if(!t)return;
      b.onclick=function(){
        var done=function(){b.textContent='已复制';setTimeout(function(){b.textContent=label;},1800);};
        if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(t.value).then(done,function(){t.select();document.execCommand('copy');done();});}
        else{t.select();document.execCommand('copy');done();}
      };
    });
  })();
  </script>
</div>`;
  sendHtml(res, shell(headHtml, block));
});

// ---------- 每日之星档案页（/stars，2026-12-07）----------
// 「昨日之星」是每天 0 点结算的全站冠军：媒体要引用、作者要炫耀，就得有一页档案可翻。
// 整页 SSR、不加载 app.js：落地快，内容跟着归档走；最近一天做头图位，其余按月分组倒序排。
// 只读已归档的日子（dayStarRowsOf），今天还没结算的实时领先不在这里出现——那是日榜的事。
app.get('/stars', (req, res) => {
  const base = seo.baseUrl(req);
  const wkOf = day => '日一二三四五六'[new Date(day + 'T12:00:00+08:00').getUTCDay()];
  const rows = Object.keys(rankSnapshots.days).sort().reverse()
    .map(day => {
      const arc = dayStarRowsOf(day);
      if (!arc || !arc.championId || !(arc.championScore > 0)) return null;
      const raw = works.find(x => x.id === arc.championId);
      // 下架/隐藏/涉币的不外显，跟 /api/day-stars 同口径，别让档案页挂一张点进去 404 的卡
      if (!raw || !isVisible(raw) || raw.crypto) return null;
      const w = publicWork(raw, null);
      // 2026-12-22：list 存真实日榜名次，冠军指标按 championId 回查，别误取冷却中的真实第一名
      const top = dayStarEligibleList(arc, day).find(x => x.id === arc.championId) || {};
      const runners = dayStarRunnersOf(arc, day);   // 与首页卡片同一套亚季军口径
      return {
        // 2026-12-11 站长：档案页头图/往期封面同样先认 favicon，缺图标才用作品图
        day, id: w.id, title: w.title || '', thumb: w.favicon || w.thumb || w.image || '',
        author: w.authorName || w.author || '',
        score: Math.round(arc.championScore || 0), total: arc.total || 0,
        likes: top.likes || 0, favs: top.favs || 0, cmts: top.cmts || 0, uv: top.uv || 0,
        runners
      };
    }).filter(Boolean);

  // 战绩标注（2026-12-07 站长）：按天序累计每件作品的夺冠次数与进前三次数。
  // 冠军本身也占一个「前三」名额——第一次夺冠同时就是「首次进前三」；
  // 亚/季军各自累计。rows 是新→旧，这里倒回旧→新扫一遍，把次数写回每条记录。
  const champTimes = {}, podiumTimes = {}, rankTimes = {};
  for (const r of rows.slice().reverse()) {
    champTimes[r.id] = (champTimes[r.id] || 0) + 1;
    r.champNo = champTimes[r.id];
    podiumTimes[r.id] = (podiumTimes[r.id] || 0) + 1;
    for (const rn of (r.runners || [])) {
      podiumTimes[rn.id] = (podiumTimes[rn.id] || 0) + 1;
      rn.podiumNo = podiumTimes[rn.id];
      const rk = rn.id + '-' + rn.rank;      // 按具体名次分别累计：第几次拿亚军/季军
      rankTimes[rk] = (rankTimes[rk] || 0) + 1;
      rn.rankNo = rankTimes[rk];
    }
  }
  const nthText = (n, unit) => n === 1 ? `首次${unit}` : `第 ${n} 次${unit}`;

  const thumbOf = (u, cls, alt) => u
    ? `<img class="${cls}" src="${seo.esc(ssrImgUrl(u, 400))}" alt="${seo.esc(alt || '')}" loading="lazy" />`
    : `<span class="${cls} ${cls}-blank"><span class="ico">${Icons.icon('star')}</span></span>`;

  const runnersHtml = list => (list && list.length)
    ? `<div class="st-runners"><span class="st-runners-label">同场登台</span>${list.map(r => `<a href="/w/${encodeURIComponent(r.id)}" title="打开《${seo.esc(r.title)}》"><b class="st-rn-medal ${r.rank === 2 ? 'is-r2' : 'is-r3'}">${r.rank === 2 ? '亚' : '季'}</b>《${seo.esc(r.title)}》 ${r.score} 分${r.rankNo ? `<i class="st-rn-award">${nthText(r.rankNo, r.rank === 2 ? '获亚军' : '获季军')}</i>` : ''}</a>`).join('')}</div>`
    : '';

  // 上半屏右栏（2026-12-07 站长拍板恢复）：只给「每日之星」头图区做左右布局，
  // 日历仍在下面占满整行——之前撤右栏就是为了让日历格子放得下作品名/作者/分数。
  // 卡片读后台 stars-side 位的运营广告（当前是阿里云 / 腾讯云），不写死文案；
  // 下方读灯火兑换的 stars-promo 自荐卡（2026-12-07 晚由三固定位合成一位）：
  // 跟榜单/酒馆右栏同款——在投的卡竖排摆出，同屏条数后台可配（「推荐位同屏条数」starsSide，
  // 默认 3）；含「随机位」落到这一面的单，落点每次进页重新抽。need 只补不足，这里要按配置截取。
  // 整页 SSR 不走 renderAdSlot，曝光/点击埋点由页内的那段内联脚本直接打 /api/ads
  // ——两类卡都带 data-st-ad，共用同一套 PV/UV、计费与频控口径；空位不渲染、不占位。
  const sideAds = activeAds().filter(a => adMatchesSlot(a, 'stars-side'));
  // 2026-12-10 站长「站内广告样式要统一，包括每日之星页」：商业广告卡从纯文字 st-ad-card
  // 升级成和 /affiliate 右栏同一套 .promo-tile（渐变头图+品牌名+独立文字区），图文分区不互压。
  // 头图按落地域名认品牌：阿里云蓝紫、腾讯云青蓝，其它广告主用中性站点主色兜底，不写死文案。
  const promoBrand = url => {
    const u = String(url || '');
    if (/aliyun\.com/i.test(u)) return { cls: 'promo-tile-cover-ali', name: '阿里云' };
    if (/qcloud\.com|cloud\.tencent\.com|tencent/i.test(u)) return { cls: 'promo-tile-cover-tc', name: '腾讯云' };
    return { cls: 'promo-tile-cover-gen', name: '推广合作' };
  };
  const promoCoverSvg = `
              <svg viewBox="0 0 300 108" preserveAspectRatio="xMidYMid slice" focusable="false">
                <circle cx="238" cy="26" r="66" fill="rgba(255,255,255,.10)" />
                <circle cx="238" cy="26" r="44" fill="rgba(255,255,255,.08)" />
                <path d="M196 74c0-11 9-19 20-18 4-12 22-14 29-4 11-3 21 5 20 16 0 9-8 16-18 16h-33c-10 0-18-4-18-10Z" fill="rgba(255,255,255,.90)" />
                <path d="M40 92h220" stroke="rgba(255,255,255,.22)" stroke-width="1" />
              </svg>`;
  const starsSideN = readAdDisplay().starsSide;
  const visibleForStars = visibleAdsFor(req);
  // 2026-12-14 站长「滚动时用户自己投的产品定住」：自荐卡是 SSR 直出、不经过 .ad-slot，
  // 单独包一层 .st-promo-sticky 才能跟榜单/酒馆一样整组吸顶；没有自荐单时不留空壳。
  // 2026-12-15 修：这两行原写在 sideCol 模板字符串内，// 被当文本原样输出到页面右栏，移到代码区。
  const promoAds = visibleForStars.filter(a => adMatchesSlot(a, 'stars-promo')).slice(0, starsSideN);
  const sideCol = (sideAds.length || promoAds.length) ? `
  <aside class="st-side" aria-label="推广">
    ${sideAds.map(a => {
      const internal = !a.extUrl && /^\/w\//.test(String(a.url || ''));
      // 2026-12-10：统一成 .promo-tile（跟 /affiliate 右栏同款）。data-st-ad 照留，埋点仍按它上报；
      // 「广告」角标 + ↗ 移到头图右上，标题/简介/CTA 落在文字区，图与文各占一块不叠字。
      // 2026-12-12 站长：「广告」别单独占一行，做成左上角小角标；右上角加 ✕（关 90 天不再出现）。
      // ✕ 用 span[role=button] 而不是 <button>：它嵌在整卡 <a> 里，<a> 内容模型不允许交互元素。
      const brand = promoBrand(a.url);
      // 2026-12-21：跳转链接可不填——空链接渲染成不可点击的 <div>，不挂 href、不出「打开链接」按钮
      const noLink = !String(a.url || '').trim();
      const tag = noLink ? 'div' : 'a';
      const linkAttrs = noLink ? '' : ` href="${seo.esc(a.url)}"${internal ? '' : ' target="_blank"'} rel="noopener nofollow sponsored"`;
      return `
    <${tag} class="promo-tile${noLink ? ' is-nolink' : ''}"${linkAttrs} data-st-ad="${seo.esc(a.id)}" data-st-fp="${adFingerprint(a)}" title="${seo.esc(a.title)}">
      <span class="promo-tile-flag">广告</span>
      <span class="promo-tile-cover ${brand.cls}" aria-hidden="true">${promoCoverSvg}
        <span class="promo-tile-brand">${seo.esc(brand.name)}</span>
        ${noLink ? '' : '<span class="promo-tile-go">↗</span>'}
      </span>
      <span class="promo-tile-body">
        <b class="promo-tile-title">${seo.esc(a.title)}</b>
        ${a.desc ? `<span class="promo-tile-desc">${seo.esc(a.desc)}</span>` : ''}
        ${noLink ? '' : `<span class="promo-tile-cta">${internal ? '看看这个作品' : '打开链接'} <i aria-hidden="true">↗</i></span>`}
      </span>
      <span class="promo-tile-x" role="button" tabindex="0" aria-label="关闭这条广告，90 天内不再显示"
        data-st-close="${seo.esc(a.id)}"><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2 2l8 8M10 2l-8 8" /></svg></span>
    </${tag}>`;
    }).join('')}
    ${promoAds.length ? `<div class="st-promo-sticky">
    <div class="st-promo-head"><span class="st-promo-mark" aria-hidden="true"><svg viewBox="0 0 16 16" focusable="false"><path d="M8 1.4l1.85 4.75L14.6 8l-4.75 1.85L8 14.6l-1.85-4.75L1.4 8l4.75-1.85z"/></svg></span><span class="st-promo-eyebrow">梦友自荐作品</span><span class="st-promo-note">推荐位</span></div>${promoAds.map(a => {
      const internal = !a.extUrl && /^\/w\//.test(String(a.url || ''));
      // 2026-12-08 站长：自荐卡跟榜单/酒馆右栏同一版式——「自荐 + 标题 + 按钮」同排、简介独占第二行。
      // 竖排大卡（角标一行、标题一行、署名一行、简介一行、CTA 一行）一屏只放得下一两张，
      // 右栏反而比榜单高一大截；收成紧凑两行后同屏条数与观感和榜单一致。
      // 作者署名不进窄卡（榜单右栏本来就隐藏它），改挂 title 属性，悬停仍能看到。
      // 悬停完整文案也走 title：标题/简介在 300px 右栏里大概率被省略号截断。
      // 2026-12-26 站长：自荐卡简介只该是作品的一句话介绍（titleTag，20 字内）；旧单 ad.desc 存的是
      // 下单时兜底截的 prompt 长文，这里按 workId 直接读作品当前的一句话（英文面用 summaryEn，同 636 行口径），
      // 作者改一句话也能同步；作品找不到才退回 ad.desc。
      const promoWork = (a.workId && (a.source === 'redeem' || a.source === 'light')) ? works.find(x => x.id === a.workId) : null;
      const promoTag = promoWork
        ? String((isEnNow() ? (promoWork.summaryEn || promoWork.titleTag) : promoWork.titleTag) || '').trim()
        : '';
      const promoDesc = promoTag || a.desc || '';
      const tip = [a.title, a.authorName ? '作者 ' + a.authorName : '', promoDesc].filter(Boolean).join(' · ');
      // 2026-12-23 站长：所有侧边栏 2 盏档自荐位统一成「一张卡片」（跟详情右栏同款）。
      // /stars 是 SSR 直出，页内样式照 style.css 末尾 12-23 统一卡片块：外层 .st-promo-sticky 当卡片壳
      // （白卡 + 14px 圆角 + 浅影 + 4/12/8 内边距），行间细分隔线，卡脚虚线 + 居中「✦ 我也想推荐自己的作品 ›」。
      // ✕ 跟商业卡同款 span[role=button]（嵌在 <a> 里不能放 <button>）：[data-st-close] 由下面捕获脚本统一处理；
      // data-st-fp 与前端 adFingerprint 同算法，关闭记录写进同一份 dm_ads_closed，榜单/首页关过的这里也认。
      // 2026-12-26 站长：提点击率——自荐卡带作品首图 + icon 徽记，无图用首字兜底（与前端 promoCard 同款）。
      const cover = a.image || (a.work && (a.work.thumb || a.work.image)) || '';
      const initial = seo.esc(String(a.title || '作').trim().slice(0, 1) || '作');
      const rawCover = cover.indexOf('/uploads/') === 0 ? cover : '';
      const coverErr = rawCover
        ? ` onerror="this.onerror=null;this.removeAttribute('onerror');this.src='${seo.esc(rawCover)}'"`
        : ' onerror="this.remove()"';
      const thumbHtml = `<span class="st-ad-thumb${cover ? '' : ' is-fallback'}" aria-hidden="true">${cover
        ? `<img src="${seo.esc(ssrImgUrl(cover, 400))}" alt="" decoding="async"${coverErr} />`
        : ''}<span class="st-ad-thumb-char">${initial}</span><span class="st-ad-thumb-ico"><svg viewBox="0 0 16 16" focusable="false"><path d="M8 1.4l1.85 4.75L14.6 8l-4.75 1.85L8 14.6l-1.85-4.75L1.4 8l4.75-1.85z"/></svg></span></span>`;
      return `
    <a class="st-ad-card st-promo-card" href="${seo.esc(a.url)}"${internal ? '' : ' target="_blank"'}
      rel="noopener nofollow sponsored" data-st-ad="${seo.esc(a.id)}" data-st-slot="${seo.esc(a.slot)}" data-st-fp="${adFingerprint(a)}" title="${seo.esc(tip)}">
      ${thumbHtml}
      <b class="st-ad-title">${seo.esc(a.title)}</b>
      ${promoDesc ? `<span class="st-ad-desc">${seo.esc(promoDesc)}</span>` : ''}
      <span class="st-ad-x" role="button" tabindex="0" aria-label="关闭这条推荐，90 天内不再显示"
        data-st-close="${seo.esc(a.id)}"><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2 2l8 8M10 2l-8 8" /></svg></span>
    </a>`;
    }).join('')}
    <div class="st-promo-join"><a href="/promote" title="用灯火给自己的作品换个推荐位">✦ 我也想推荐自己的作品 ›</a></div></div>` : ''}
  </aside>` : '';

  const hero = rows[0] || null;
  // 首卡（2026-12-11 站长「设计的好看一点」）：做成一张冠军海报——暖金渐变底 + 顶部日期条 +
  // 左侧带「冠军」飘带的封面 + 右侧巨型分数/奖杯徽章 + 底部数据条；亚季军仍各自成链、不嵌套。
  // 内容全用已有 hero 字段，SEO 也不受影响（标题/描述在服务端另写）。
  // 2026-12-14 站长指出：分数取 hero.day 当天的归档 championScore，不是今天未结算的实时分，标签写「当日得分」。
  const heroHtml = hero ? `
  <div class="st-hero" id="st-hero">
    <div class="st-hero-top">
      <span class="st-hero-day">${seo.esc(hero.day.slice(5))}（周${wkOf(hero.day)}）</span>
      <span class="st-hero-daytitle">昨日之星 · STAR OF THE DAY</span>
    </div>
    <a class="st-hero-link" href="/w/${encodeURIComponent(hero.id)}" title="打开《${seo.esc(hero.title)}》">
    <span class="st-hero-media">
      ${thumbOf(hero.thumb, 'st-hero-cover', hero.title)}
      <span class="st-hero-crown"><span class="ico">${Icons.icon('star')}</span></span>
    </span>
    <span class="st-hero-body">
      <span class="st-award st-award-hero${hero.champNo > 1 ? ' again' : ''}">${nthText(hero.champNo, '夺冠')}</span>
      <span class="st-hero-title">${seo.esc(hero.title)}</span>
      <span class="st-hero-by">${seo.esc(hero.author || '匿名作者')}</span>
      <span class="st-hero-metrics">
        <span class="st-hero-metric"><b>${hero.likes}</b><i>获赞</i></span>
        <span class="st-hero-metric"><b>${hero.favs}</b><i>收藏</i></span>
        <span class="st-hero-metric"><b>${hero.cmts}</b><i>评论</i></span>
        <span class="st-hero-metric"><b>${hero.uv}</b><i>访客</i></span>
      </span>
    </span>
    <span class="st-hero-score"><span class="st-hero-score-n"><b>${hero.score}</b></span><i>当日得分</i></span>
    </a>
    <div class="st-hero-foot">${runnersHtml(hero.runners)}<span class="st-hero-foot-note">当日 ${hero.total} 件作品同场竞技</span></div>
  </div>` : `
  <div class="st-empty">第一颗每日之星还在路上：全站作品今天都在攒数据，明天 0 点结算出第一位「昨日之星」。先去<a href="/rank?period=day">看看今天的日榜 ›</a></div>`;

  // 日历主体：整页就一个日历，格子内冠军/亚军/季军各自成行。
  // 2026-12-07 站长反馈「点不中亚军季军」：原来整个格子是一个指向冠军的 <a>，
  // 亚季军只是文字，点上去也只开冠军。改成外层 div、三行各自独立 <a>，
  // 冠军链接撑满剩余空白，仍保留「点格子空白处开冠军」的手感，且无嵌套链接。
  // 月份前后翻：所有月份一起 SSR 出来（爬虫看得到全部），内联 JS 只切显隐，默认停在最新月。
  const dayMap = {};
  for (const r of rows) dayMap[r.day] = r;

  const monthKeys = [];
  for (const r of rows) {
    const m = r.day.slice(0, 7);
    if (!monthKeys.includes(m)) monthKeys.push(m);
  }
  // 补一行：从最新月到最早月，中间没冠军的月份也造一个空月，翻月才连续
  if (monthKeys.length) {
    const all = [];
    let [y, m] = monthKeys[monthKeys.length - 1].split('-').map(Number);
    const [ey, em] = monthKeys[0].split('-').map(Number);
    while (y < ey || (y === ey && m <= em)) {
      all.push(String(y) + '-' + String(m).padStart(2, '0'));
      m++; if (m > 12) { m = 1; y++; }
    }
    monthKeys.length = 0;
    monthKeys.push(...all);   // 旧→新，默认停最后一格（最新月）；prev 翻更旧、next 翻更新
  }

  const calHtml = mk => {
    const y = Number(mk.slice(0, 4)), m = Number(mk.slice(5, 7));
    const firstWd = new Date(mk + '-01T12:00:00+08:00').getUTCDay();
    const dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
    let cells = ['日', '一', '二', '三', '四', '五', '六'].map(w => `<span class="st-cal-w">${w}</span>`).join('');
    for (let i = 0; i < firstWd; i++) cells += '<span class="st-cal-d blank"></span>';
    for (let d = 1; d <= dim; d++) {
      const day = mk + '-' + String(d).padStart(2, '0');
      const r = dayMap[day];
      if (r) {
        const rn = r.runners || [];
        const r2 = rn.find(x => x.rank === 2), r3 = rn.find(x => x.rank === 3);
        const rankLine = (x, cls, unit) => x
          ? `<a class="st-cd-rank ${cls}" href="/w/${encodeURIComponent(x.id)}" title="打开《${seo.esc(x.title)}》 · ${seo.esc(day)} ${cls === 'r2' ? '亚军' : '季军'}">${cls === 'r2' ? '亚' : '季'} ${seo.esc(x.title)} · ${x.score} 分${x.rankNo ? ` · ${nthText(x.rankNo, unit)}` : ''}</a>`
          : '';
        // 2026-12-07 站长要求：首次夺冠暖橙金、第 N 次夺冠改紫，颜色一眼分开
        cells += `<div class="st-cal-d on${r.champNo > 1 ? ' again' : ''}">
        <a class="st-cd-main" href="/w/${encodeURIComponent(r.id)}" title="${seo.esc(day)} ${nthText(r.champNo, '夺冠')} · ${r.score} 分｜当天 ${r.total} 件作品同场竞技">
          <span class="st-cd-top"><b>${d}</b><em>${nthText(r.champNo, '夺冠')}</em></span>
          <span class="st-cd-title">${seo.esc(r.title)}</span>
          <span class="st-cd-rank champ">冠 ${r.score} 分${r.champNo ? ` · ${nthText(r.champNo, '夺冠')}` : ''}</span>
        </a>
        ${rankLine(r2, 'r2', '获亚军')}
        ${rankLine(r3, 'r3', '获季军')}
      </div>`;
      } else {
        cells += `<span class="st-cal-d"><span class="st-cd-top"><b>${d}</b></span></span>`;
      }
    }
    return `<div class="st-cal" data-month="${mk}">${cells}</div>`;
  };
  const monthLabel = mk => `${mk.slice(0, 4)} 年 ${Number(mk.slice(5, 7))} 月`;
  const calMonthsHtml = monthKeys.map((mk, i) => `
  <div class="st-cal-month" data-i="${i}"${i === monthKeys.length - 1 ? '' : ' hidden'}>
    <div class="st-cal-cap">${monthLabel(mk)}<span>${rows.filter(r => r.day.slice(0, 7) === mk).length} 位冠军</span></div>
    ${calHtml(mk)}
  </div>`).join('');

  // 登台榜（2026-12-07 站长）：日历下面把「夺冠/亚军/季军最多」拆成三栏条形榜。
  // 直接复用上面逐日累计出来的 champTimes / rankTimes，不另算一套口径；
  // 作品在 rows 和 dayStarRunnersOf 里已按「下架/隐藏/涉币不进档案」过滤过，这里不再追加闸。
  const workById = new Map(works.map(w => [w.id, w]));
  const workMeta = {};
  for (const r of rows) {
    if (r.id && !workMeta[r.id]) workMeta[r.id] = { title: r.title, author: r.author };
    for (const rn of (r.runners || [])) {
      if (rn.id && !workMeta[rn.id]) workMeta[rn.id] = { title: rn.title, author: '' };
    }
  }
  const metaOf = id => {
    const raw = workById.get(id) || {};
    const m = workMeta[id] || {};
    return { title: m.title || raw.title || id, author: raw.authorName || raw.author || m.author || '' };
  };
  // countMap：冠军按 id 直接存次数；亚/季军按「id-rank」存，拆回 id 时别把 id 里的连字符吃掉。
  // rank<=1 时键就是裸 id（rank=0 给「总登台」复用 podiumTimes：进前三含夺冠的总次数）。
  const collectRank = (rank, countMap) => {
    const list = [];
    for (const key of Object.keys(countMap)) {
      let id = key;
      if (rank > 1) {
        if (!key.endsWith('-' + rank)) continue;
        id = key.slice(0, -(String(rank).length + 1));
      }
      const count = countMap[key];
      if (!(count > 0) || !id) continue;
      const meta = metaOf(id);
      list.push({ id, title: meta.title, author: meta.author, count });
    }
    list.sort((a, b) => b.count - a.count || a.title.localeCompare(b.title, 'zh-CN'));
    return list.slice(0, 8);   // 单项榜最多 8 条，再多就挤成字节奏
  };
  // 第四栏「总」（2026-12-07 站长）：进前三总次数＝冠军+亚军+季军合并，口径即 podiumTimes。
  const boards = [
    { rank: 1, label: '冠军王', cls: 'champ', note: '夺冠', list: collectRank(1, champTimes) },
    { rank: 2, label: '亚军王', cls: 'r2', note: '获亚军', list: collectRank(2, rankTimes) },
    { rank: 3, label: '季军王', cls: 'r3', note: '获季军', list: collectRank(3, rankTimes) },
    { rank: 0, label: '总登台', cls: 'sum', note: '进前三', list: collectRank(0, podiumTimes) }
  ];
  const medalChar = b => b.rank === 1 ? '冠' : b.rank === 2 ? '亚' : b.rank === 3 ? '季' : '总';
  const boardHtml = boards.some(b => b.list.length) ? `
  <h3 class="st-mh st-board-h">登台最多的作品</h3>
  <p class="st-sub st-board-sub">按日历逐日累计，冠军、亚军、季军各排各的；「总登台」按进前三（含夺冠）总次数合并排序。条形长度＝该名次次数／本组最高，点作品名直接看详情。</p>
  <div class="st-boards">
    ${boards.map(b => {
      const max = b.list.length ? b.list[0].count : 1;
      return `<section class="st-board ${b.cls}" aria-label="${b.label}">
        <h4 class="st-board-head"><span class="st-board-medal">${medalChar(b)}</span>${b.label}<span class="st-board-total">${b.list.length} 件上榜</span></h4>
        <ol class="st-board-list">
          ${b.list.map((x, i) => `<li class="st-board-row">
            <a class="st-board-name" href="/w/${encodeURIComponent(x.id)}" title="打开《${seo.esc(x.title)}》${x.author ? ' · ' + seo.esc(x.author) : ''} · ${b.note} ${x.count} 次">
              <i class="st-board-no">${i + 1}</i>
              <span class="st-board-t">${seo.esc(x.title)}</span>
              <b class="st-board-c">${x.count} 次</b>
            </a>
            <span class="st-board-bar" role="img" aria-label="${b.note} ${x.count} 次"><i style="width:${Math.max(6, Math.round(x.count / max * 100))}%"></i></span>
          </li>`).join('')}
        </ol>
      </section>`;
    }).join('')}
  </div>` : '';

  // 列表视图（2026-12-11 站长「按日历 按列表看」）：与日历共用 rows，按天从新到旧排成一条时间线。
  // 两套都 SSR 输出，内联 JS 只切显隐并把偏好写进 localStorage（同编年史 zm-chron-view 口径）。
  const listInlineRunners = list => (list && list.length)
    ? `<span class="st-lr-runners">${list.map(r => `<a href="/w/${encodeURIComponent(r.id)}"><b class="${r.rank === 2 ? 'is-r2' : 'is-r3'}">${r.rank === 2 ? '亚' : '季'}</b> ${seo.esc(r.title)} ${r.score} 分</a>`).join('')}</span>`
    : '';
  const listRowsHtml = rows.map(r => `
    <li class="st-list-item">
      <div class="st-list-day"><b>${seo.esc(r.day.slice(5))}</b><span>周${wkOf(r.day)}</span></div>
      <a class="st-list-cover" href="/w/${encodeURIComponent(r.id)}" title="打开《${seo.esc(r.title)}》">${thumbOf(r.thumb, 'st-lc-img', r.title)}</a>
      <div class="st-list-main">
        <div class="st-list-line1">
          <a class="st-list-title" href="/w/${encodeURIComponent(r.id)}" title="打开《${seo.esc(r.title)}》">${seo.esc(r.title)}</a>
          <span class="st-award${r.champNo > 1 ? ' again' : ''}">${nthText(r.champNo, '夺冠')}</span>
        </div>
        <div class="st-list-line2"><span class="st-list-author">${seo.esc(r.author || '匿名作者')}</span><span class="st-list-score"><b>${r.score}</b> 分</span><span class="st-list-meta">获赞 ${r.likes} · 收藏 ${r.favs} · 评论 ${r.cmts} · 访客 ${r.uv} · 当日 ${r.total} 件同场</span></div>
        ${listInlineRunners(r.runners)}
      </div>
    </li>`).join('');

  const headHtml = seo.head({
    title: hero
      ? `每日之星档案 · ${hero.day.slice(5)} 冠军「${hero.title}」 - ${seo.SITE_NAME}`
      : `每日之星档案 - ${seo.SITE_NAME}`,
    description: hero
      ? `${seo.SITE_NAME}每天从全站作品中评出一位「昨日之星」：${hero.day.slice(5)} 的冠军是《${hero.title}》（${hero.score} 分，访客 ${hero.uv}）。这里存着开站以来每一位冠军的完整档案。`
      : `${seo.SITE_NAME}每天从全站作品中按当日新增数据评出一位「昨日之星」，这里存着历届冠军的完整档案。`,
    canonical: base + '/stars',
    type: 'website'
  });

  // 页内样式只服务这一页，不进 style.css（那一线上要走 --hunks 补丁）。
  const block = `<div id="seoContent" class="seo-wrap st-page">
  <style>
  /* 2026-12-07 站长：页面左右边缘对齐 site-header。外层 .container 已经是 1260/20，
     这里再加内边距就会比 header 两边各缩 20px，所以横向 padding 归零；
     日历格子因此比原来多出约 140px，标题能多显一截。 */
  .st-page{max-width:1260px;margin:0 auto;padding:0 0 48px}
  /* 上半屏左右布局：左=标题+说明+冠军卡+口径说明，右=stars-side 运营广告；
     两列之间用 gap 留呼吸位，日历不进这个网格，仍然通栏。 */
  .st-page .st-top{display:grid;grid-template-columns:minmax(0,1fr) 300px;gap:20px;align-items:start}
  /* 右栏广告全被关掉时 aside 会被内联脚本收起，这里跟着把第二列并掉，别留一条空列 */
  .st-page .st-top.st-noside{grid-template-columns:minmax(0,1fr)}
  .st-page .st-top-main{min-width:0}
  /* 卡间距跟榜单右栏同节奏（那边 .ad-stack 是 6px）：自荐卡收成两行后 12px 会显得两张卡离得远 */
  .st-page .st-side{display:flex;flex-direction:column;gap:8px}
  .st-page .st-ad-card{display:flex;flex-direction:column;gap:6px;padding:15px 16px 14px;border:1px solid var(--border);border-radius:12px;background:var(--card);color:var(--text);text-decoration:none;box-shadow:0 1px 3px rgba(0,0,0,.04);transition:border-color .15s,transform .15s}
  .st-page .st-ad-card:hover{border-color:#f59e0b;transform:translateY(-1px)}
  .st-page .st-ad-card:focus-visible{outline:2px solid var(--primary);outline-offset:2px}
  .st-page .st-ad-top{display:flex;align-items:center;justify-content:space-between}
  .st-page .st-ad-flag{font-size:11px;line-height:1.5;color:#6b7280;background:#f3f4f6;border-radius:4px;padding:1px 6px}
  /* 灯火自荐卡和上面的商业广告一眼分得开：暖色「自荐」角标，跟右栏位同口径 */
  .st-page .st-ad-flag.is-redeem{color:#b45309;background:#fef3c7}
  .st-page .st-ad-go{font-size:14px;color:#9ca3af}
  .st-page .st-ad-title{font-size:14px;font-weight:700;line-height:1.5}
  .st-page .st-ad-author{font-size:11.5px;line-height:1.5;color:var(--muted)}
  .st-page .st-ad-desc{font-size:12px;line-height:1.6;color:var(--muted)}
  .st-page .st-ad-cta{margin-top:2px;font-size:12px;font-weight:600;color:#b45309}
  /* 2026-12-08 站长：自荐卡跟榜单/酒馆右栏统一成紧凑两行栅格。
     2026-12-23 站长：所有侧边栏 2 盏档自荐位统一成「一张卡片」（跟详情右栏同款，本页是 SSR 用页内样式画）：
     整个 .st-promo-sticky 当卡片壳（白卡 + 发丝边 + 14px 圆角 + 浅影 + 4/12/8 内边距），
     行自身去边框/圆角/浮起改透明，行与行之间用细分隔线；行 = 标题 + 紫色胶囊按钮，
     简介独占第二行；右上角 ✕（.st-ad-x）绝对定位在 30px 右留白里不占栅格；卡脚虚线 + 居中入口。
     2026-12-24 站长：整卡头顶加一行「梦友自荐」卡头，行内不再逐条打「自荐」角标（卡头替代逐行角标），
     栅格随之去掉 flag 列（style.css 同名卡片块同步）。数值逐项对应 style.css 末尾「2026-12-23 所有侧边栏 2 盏档统一卡片」块，两处改要一起改。 */
  /* 2026-12-26 站长：改名「梦友自荐作品」并整卡重设计——浅色眉栏 + 星标 + 推荐位小签、
     作品首图（无图补首字）+ icon 徽记、卡脚入口按钮化；逐项对应 style.css 末尾「2026-12-26」块，两处改要一起改。
     2026-12-26 二次反馈：行内去掉「看看这个作品」按钮（首图/标题/简介都点得过去），
     简介完整展示不截断（原本只有二十来字），行内上下留白放大、× 外移让出呼吸感。 */
  .st-page .st-promo-sticky{background:var(--card);border:1px solid var(--border);border-radius:16px;box-shadow:0 4px 18px rgba(var(--tk58-rgb),.06),0 1px 2px rgba(31,35,48,.03);padding:0 14px 14px}
  .st-page .st-promo-head{display:flex;align-items:center;gap:7px;margin:0 -14px;padding:12px 16px 11px;background:linear-gradient(100deg,var(--tk98),var(--tk96));border-bottom:1px solid var(--border);border-radius:15px 15px 0 0}
  .st-page .st-promo-mark{flex:none;width:18px;height:18px;border-radius:6px;display:inline-flex;align-items:center;justify-content:center;background:linear-gradient(135deg,var(--tk58),var(--tk68));color:#fff;box-shadow:0 2px 6px rgba(var(--tk58-rgb),.24)}
  .st-page .st-promo-mark svg{width:12px;height:12px;fill:currentColor}
  html[data-theme="dark"] .st-page .st-promo-mark{color:var(--tk98)}
  .st-page .st-promo-eyebrow{font-size:13px;font-weight:700;line-height:1.4;letter-spacing:.01em;color:var(--text)}
  .st-page .st-promo-note{margin-left:auto;font-size:10.5px;font-weight:600;line-height:1.4;padding:2px 7px;border-radius:999px;background:var(--tk92);color:var(--tk52);white-space:nowrap}
  html[data-theme="dark"] .st-page .st-promo-note{color:var(--tk78)}
  .st-page .st-promo-card{position:relative;display:grid;grid-template-columns:48px minmax(0,1fr);grid-template-areas:"thumb title" "thumb desc";align-items:center;column-gap:12px;row-gap:3px;padding:11px 30px 11px 10px;background:transparent;border:0;border-radius:10px;box-shadow:none;color:var(--text);text-decoration:none;transition:background .18s ease}
  .st-page .st-promo-card:hover{border-color:transparent;transform:none;background:rgba(var(--tk58-rgb),.05)}
  .st-page .st-promo-card:focus-visible{outline:2px solid var(--primary);outline-offset:-2px;border-color:transparent;transform:none}
  .st-page .st-promo-card + .st-promo-card{border-top:0;margin-top:4px;padding-top:11px}
  .st-page .st-promo-card + .st-promo-card::before{content:"";position:absolute;top:0;left:8px;right:8px;height:1px;background:var(--border);pointer-events:none}
  .st-page .st-ad-thumb{grid-area:thumb;position:relative;width:48px;height:48px;border-radius:11px;overflow:hidden;background:linear-gradient(135deg,var(--tk92),var(--tk96));border:1px solid var(--border);display:flex;align-items:center;justify-content:center}
  .st-page .st-ad-thumb img{width:100%;height:100%;object-fit:cover;display:block;transition:transform .28s ease}
  .st-page .st-promo-card:hover .st-ad-thumb img{transform:scale(1.06)}
  .st-page .st-ad-thumb-char{position:absolute;inset:0;display:none;align-items:center;justify-content:center;font-size:17px;font-weight:700;color:var(--tk52)}
  html[data-theme="dark"] .st-page .st-ad-thumb-char{color:var(--tk78)}
  .st-page .st-ad-thumb.is-fallback .st-ad-thumb-char{display:flex}
  .st-page .st-ad-thumb-ico{position:absolute;right:0;bottom:0;width:18px;height:18px;border-radius:6px 0 10px 0;display:flex;align-items:center;justify-content:center;background:linear-gradient(135deg,var(--tk58),var(--tk68));color:#fff;box-shadow:0 1px 4px rgba(var(--tk58-rgb),.3)}
  html[data-theme="dark"] .st-page .st-ad-thumb-ico{color:var(--tk98)}
  .st-page .st-ad-thumb-ico svg{width:11px;height:11px;fill:currentColor}
  .st-page .st-promo-card .st-ad-title{grid-area:title;max-width:100%;font-size:13px;font-weight:700;line-height:1.4;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;align-self:end}
  .st-page .st-promo-card:hover .st-ad-title{color:var(--tk52)}
  html[data-theme="dark"] .st-page .st-promo-card:hover .st-ad-title{color:var(--tk78)}
  .st-page .st-promo-card .st-ad-desc{grid-area:desc;font-size:11.5px;line-height:1.5;color:var(--muted);opacity:.92;white-space:normal;overflow:visible;text-overflow:clip;overflow-wrap:anywhere;align-self:start}
  /* 行内右上角 ✕：轻量化，hover/聚焦才实体化，绝对定位不参与栅格 */
  .st-page .st-promo-card .st-ad-x{position:absolute;top:8px;right:6px;width:22px;height:22px;border-radius:50%;display:flex;align-items:center;justify-content:center;background:transparent;color:var(--ink-400);opacity:.6;cursor:pointer;transition:opacity .18s ease,background .18s ease,color .18s ease;-webkit-tap-highlight-color:transparent}
  .st-page .st-promo-card .st-ad-x:hover,.st-page .st-promo-card .st-ad-x:focus-visible{opacity:1;background:rgba(var(--tk58-rgb),.12);color:var(--tk52)}
  html[data-theme="dark"] .st-page .st-promo-card .st-ad-x:hover,html[data-theme="dark"] .st-page .st-promo-card .st-ad-x:focus-visible{color:var(--tk78)}
  .st-page .st-promo-card .st-ad-x svg{width:11px;height:11px;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round}
  /* 卡脚：虚线描边按钮化入口，跟详情右栏 .ad-join 同款 */
  .st-page .st-promo-join{margin-top:8px;text-align:center;line-height:1.6}
  .st-page .st-promo-join a{display:block;padding:8px 10px;border:1px dashed var(--tk90);border-radius:10px;background:var(--tk98);font-size:12px;font-weight:600;color:var(--tk52);text-decoration:none;transition:background .18s ease,border-color .18s ease,color .18s ease}
  .st-page .st-promo-join a:hover,.st-page .st-promo-join a:focus-visible{background:var(--tk96);border-color:var(--tk68);color:var(--tk48)}
  html[data-theme="dark"] .st-page .st-promo-join a{color:var(--tk78)}
  html[data-theme="dark"] .st-page .st-promo-join a:hover,html[data-theme="dark"] .st-page .st-promo-join a:focus-visible{background:var(--tk96);border-color:var(--tk62);color:var(--tk70)}
  /* 投放页「看效果」的圈红提示会 append 进卡里：栅格只定义了 badge/title/cta/desc 四格，
     不显式跨列就会落进隐式行、把卡片撑高 */
  .st-page .st-promo-card .st-ad-spot-flag{grid-column:1/-1;justify-self:start;margin-top:4px}
  /* 投放页「看效果」落到 /stars?adspot=... 时圈出对应自荐位，空位也给个说明 */
  .st-page .st-ad-card.is-adspot-hl{outline:3px solid #ef4444;outline-offset:2px}
  /* 12-23 起自荐行收进卡片壳里：圈红改在行内缩（offset -2），别被壳的边框/圆角裁掉半截 */
  .st-page .st-promo-card.is-adspot-hl{outline:2px solid #ef4444;outline-offset:-2px;border-radius:8px}
  .st-page .st-ad-spot-flag{display:inline-block;font-size:11px;font-weight:600;color:#b91c1c;background:#fff;border:1px solid #ef4444;border-radius:999px;padding:2px 8px}
  .st-page .st-h1{font-size:24px;font-weight:700;margin:26px 0 6px}
  .st-page .st-sub{font-size:13.5px;color:var(--muted);line-height:1.8;margin:0 0 20px}
  .st-page .st-kicker{display:inline-block;font-size:12px;font-weight:600;color:#b45309;background:#fef3c7;border-radius:999px;padding:2px 10px;margin-bottom:8px}
  /* 首卡冠军海报（2026-12-11 站长「设计的好看一点」）：暖金渐变底 + 顶部日期条 + 封面飘带 + 巨型分数 + 底部数据条。
     整卡仍是一张可点的 .st-hero-link，亚季军/登台榜链接各自独立不嵌套。 */
  .st-page .st-hero{position:relative;overflow:hidden;display:block;background:linear-gradient(135deg,#fffaf0 0%,#fff 46%,#fff8ea 100%);border:1px solid #f6dfb0;border-radius:16px;color:var(--text);box-shadow:0 4px 16px rgba(245,158,11,.08);transition:box-shadow .15s,border-color .15s}
  .st-page .st-hero::before{content:"";position:absolute;top:-70px;right:-30px;width:220px;height:220px;border-radius:50%;background:radial-gradient(circle,#fde68a55 0%,transparent 70%);pointer-events:none}
  .st-page .st-hero:hover{border-color:#f59e0b;box-shadow:0 8px 24px rgba(245,158,11,.16)}
  .st-page .st-hero-top{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:11px 20px;background:linear-gradient(90deg,#fef3c7,#fdf6e3);border-bottom:1px solid #f6e3b8}
  .st-page .st-hero-day{font-size:12.5px;font-weight:700;color:#92400e;background:#fff;border:1px solid #f6dfb0;border-radius:999px;padding:2px 11px;font-variant-numeric:tabular-nums}
  .st-page .st-hero-daytitle{font-size:11px;font-weight:600;letter-spacing:.06em;color:#b45309}
  .st-page .st-hero-link{position:relative;display:flex;gap:18px;align-items:center;padding:18px 20px 14px;text-decoration:none;color:var(--text)}
  .st-page .st-hero-media{position:relative;flex:none}
  .st-page .st-hero-cover{display:block;width:104px;height:104px;border-radius:14px;object-fit:cover;background:#f2f3f5;box-shadow:0 4px 14px rgba(120,80,10,.16);border:2px solid #fff}
  .st-page .st-hero-cover-blank,.st-page .st-thumb-blank{display:flex;align-items:center;justify-content:center;color:#d97706;background:linear-gradient(135deg,#fef3c7,#fde68a)}
  .st-page .st-hero-cover-blank .ico,.st-page .st-thumb-blank .ico{width:38px;height:38px}
  .st-page .st-hero-crown{position:absolute;top:-8px;left:-8px;width:32px;height:32px;border-radius:50%;display:flex;align-items:center;justify-content:center;color:#fff;background:linear-gradient(135deg,#fbbf24,#d97706);border:2px solid #fff;box-shadow:0 2px 8px rgba(217,119,6,.4)}
  .st-page .st-hero-crown .ico{width:18px;height:18px}
  .st-page .st-hero-body{display:flex;flex-direction:column;gap:5px;min-width:0;flex:1}
  .st-page .st-award{display:inline-block;font-size:11.5px;font-weight:600;color:#b45309;background:#fef3c7;border-radius:999px;padding:1px 8px;white-space:nowrap;align-self:flex-start}
  .st-page .st-hero-title{font-size:21px;font-weight:800;line-height:1.32;color:var(--text)}
  .st-page .st-hero-by{font-size:12.5px;color:var(--muted)}
  .st-page .st-hero-metrics{display:flex;gap:18px;margin-top:3px}
  .st-page .st-hero-metric{display:flex;flex-direction:column;line-height:1.25}
  .st-page .st-hero-metric b{font-size:16px;font-weight:700;color:#b45309;font-variant-numeric:tabular-nums}
  .st-page .st-hero-metric i{font-style:normal;font-size:10.5px;color:var(--muted)}
  .st-page .st-hero-score{flex:none;display:flex;flex-direction:column;align-items:center;gap:2px;margin-left:auto;padding-left:16px}
  .st-page .st-hero-score-n{display:flex;align-items:baseline;justify-content:center;min-width:92px;padding:8px 16px;border-radius:14px;background:linear-gradient(135deg,#f59e0b,#d97706);color:#fff;box-shadow:0 4px 12px rgba(217,119,6,.3)}
  .st-page .st-hero-score-n b{font-size:34px;font-weight:800;line-height:1;font-variant-numeric:tabular-nums;text-shadow:0 1px 2px rgba(120,60,0,.25)}
  .st-page .st-hero-score>i{font-style:normal;font-size:11px;font-weight:600;color:#b45309}
  .st-page .st-hero-foot{display:flex;align-items:center;gap:14px;flex-wrap:wrap;padding:10px 20px 14px;border-top:1px dashed #f2e2c0;margin:0 20px}
  .st-page .st-runners{display:flex;flex-wrap:wrap;gap:5px 14px;font-size:12px;color:var(--muted);flex:1}
  .st-page .st-runners-label{font-size:10.5px;font-weight:600;color:#b45309;background:#fef3c7;border-radius:999px;padding:1px 8px;white-space:nowrap}
  .st-page .st-runners a{display:inline-block;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-decoration:none;color:var(--text)}
  .st-page .st-runners a:hover{text-decoration:underline}
  .st-page .st-rn-medal{display:inline-flex;align-items:center;justify-content:center;width:17px;height:17px;border-radius:5px;font-size:10px;color:#fff;margin-right:4px;background:#94a3b8}
  .st-page .st-rn-medal.is-r2{background:#a8b4c4}
  .st-page .st-rn-medal.is-r3{background:#c2703d}
  .st-page .st-rn-award{font-style:normal;font-size:10.5px;font-weight:600;color:#b45309;background:#fef3c7;border-radius:999px;padding:1px 7px;margin-left:6px;white-space:nowrap}
  .st-page .st-hero-foot-note{font-size:11px;color:#b9a98a;white-space:nowrap}
  .st-page .st-empty{background:#fffbeb;border:1px solid #fde68a;border-radius:12px;padding:18px 20px;font-size:14px;line-height:1.8;color:#92400e}
  .st-page .st-note{font-size:12.5px;color:var(--muted);line-height:1.8;margin:16px 0 26px;padding:10px 14px;background:#fafbfc;border-radius:8px}
  .st-page .st-note a{color:var(--primary);text-decoration:none;white-space:nowrap}
  .st-page .st-note a:hover{text-decoration:underline}
  /* 查看方式切换（2026-12-11 站长「按日历 按列表看」）：日历 / 列表两套胶囊，沿用编年史 .chr-view-sw 口径 */
  .st-page .st-mh{font-size:15px;font-weight:600;margin:0;padding:18px 0 0;color:var(--text)}
  .st-page .st-view-sw{display:inline-flex;gap:2px;padding:3px;background:var(--tk94);border-radius:999px;margin:14px 0 2px}
  .st-page .st-view-sw button{height:30px;padding:0 14px;border:0;border-radius:999px;background:transparent;color:var(--muted);font-size:13px;cursor:pointer;display:inline-flex;align-items:center;gap:6px;line-height:1;transition:background .15s,color .15s,box-shadow .15s}
  .st-page .st-view-sw button:hover{color:var(--primary)}
  .st-page .st-view-sw button.active{background:#fff;color:var(--primary);font-weight:600;box-shadow:0 1px 4px rgba(60,60,120,.14)}
  .st-page .st-view-sw button:focus-visible{outline:2px solid var(--primary);outline-offset:2px}
  .st-page .st-view-sw button .ico{display:inline-flex;align-items:center}
  .st-page .st-view-sw button .ico svg{width:15px;height:15px}
  .st-page .st-cal-view[hidden],.st-page .st-list-view[hidden]{display:none}
  /* 列表视图：每天一条时间线，封面+名次+分数+亚季军；两套都 SSR，JS 只切显隐 */
  .st-page .st-list{max-width:900px;list-style:none;margin:14px 0 0;padding:0}
  .st-page .st-list-item{display:flex;gap:14px;align-items:flex-start;padding:13px 15px;margin-bottom:9px;background:#fff;border:1px solid var(--border);border-radius:12px;box-shadow:0 1px 3px rgba(0,0,0,.03);transition:border-color .15s}
  .st-page .st-list-item:hover{border-color:#f6dfb0}
  .st-page .st-list-day{flex:none;display:flex;flex-direction:column;align-items:center;justify-content:center;width:52px;padding:6px 0;background:linear-gradient(135deg,#fef3c7,#fde68a);border-radius:10px;color:#92400e}
  .st-page .st-list-day b{font-size:14px;font-weight:800;font-variant-numeric:tabular-nums;line-height:1.1}
  .st-page .st-list-day span{font-size:10px;opacity:.78;margin-top:2px}
  .st-page .st-list-cover{flex:none;display:block;width:56px;height:56px;border-radius:9px;overflow:hidden;background:#fafbfc;border:1px solid var(--border)}
  .st-page .st-lc-img{width:100%;height:100%;object-fit:cover;display:block}
  .st-page .st-thumb-blank{display:flex;align-items:center;justify-content:center;color:#d97706;background:linear-gradient(135deg,#fef3c7,#fde68a)}
  .st-page .st-thumb-blank .ico{width:22px;height:22px}
  .st-page .st-list-main{flex:1;min-width:0}
  .st-page .st-list-line1{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
  .st-page .st-list-title{font-size:15px;font-weight:700;color:var(--text);text-decoration:none;line-height:1.4;word-break:break-word}
  .st-page .st-list-title:hover{text-decoration:underline}
  .st-page .st-list-line2{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:4px;font-size:11.5px;color:var(--muted)}
  .st-page .st-list-author{font-weight:600;color:var(--text)}
  .st-page .st-list-score b{font-size:14px;color:#d97706;font-variant-numeric:tabular-nums}
  .st-page .st-list-meta{color:#a7aab2;font-size:11px}
  .st-page .st-lr-runners{display:flex;flex-wrap:wrap;gap:4px 12px;margin-top:6px;font-size:11px;color:var(--muted)}
  .st-page .st-lr-runners a{color:var(--text);text-decoration:none}
  .st-page .st-lr-runners a:hover{text-decoration:underline}
  .st-page .st-lr-runners b{display:inline-flex;align-items:center;justify-content:center;width:15px;height:15px;border-radius:4px;font-size:9px;color:#fff;margin-right:3px;background:#a8b4c4}
  .st-page .st-lr-runners b.is-r3{background:#c2703d}
  @media(max-width:640px){.st-page .st-list-item{gap:10px;padding:11px}.st-page .st-list-day{width:44px}.st-page .st-list-cover{width:48px;height:48px}.st-page .st-list-title{font-size:14px}.st-page .st-list-meta{width:100%;font-size:10.5px}.st-page .st-view-sw{margin:12px 0 2px}.st-page .st-view-sw button{padding:0 11px;font-size:12px}}
  .st-page .st-cal-nav{display:flex;align-items:center;gap:10px;margin:26px 0 12px}
  .st-page .st-cal-nav button{font-size:13px;padding:5px 12px;border:1px solid var(--border);border-radius:8px;background:#fff;color:var(--text);cursor:pointer;line-height:1.5}
  .st-page .st-cal-nav button:disabled{opacity:.4;cursor:default}
  /* 2026-12-11 站长：日历加全屏按钮，只把日历本体铺满屏，别把头图/广告一起放大。
     优先走浏览器原生全屏；iframe / 旧内核里请求失败就落到固定层的等效全屏。 */
  .st-page .st-cal-full{margin-left:auto;display:inline-flex;align-items:center;gap:6px}
  .st-page .st-cal-full svg{width:15px;height:15px;flex:0 0 auto}
  .st-page .st-cal-nav button:focus-visible{outline:2px solid var(--primary);outline-offset:2px}
  .st-page .st-cal-view.st-cal-fake-fs{position:fixed;inset:0;z-index:9999}
  /* 2026-12-15 站长反馈全屏日历一屏放不下：原来格子写死 min-height:175px、字号还放大，
     5 行月份加起来超过屏高反而要滚。改为容器占满视口 + 网格行按剩余高度 1fr 平分，
     格子 min-height:0 让行能收缩；字号回落到常规档，短屏/6 周月份也能整月同屏。 */
  .st-page .st-cal-view:fullscreen,.st-page .st-cal-view.st-cal-fake-fs{box-sizing:border-box;background:#fff;padding:12px clamp(12px,3vw,40px) 16px;overflow:hidden;height:100vh;height:100dvh;display:flex;flex-direction:column}
  .st-page .st-cal-view:fullscreen .st-cal-nav,.st-page .st-cal-view.st-cal-fake-fs .st-cal-nav{position:sticky;top:0;z-index:2;flex:0 0 auto;background:#fff;margin:0 0 8px;padding:6px 0 8px;border-bottom:1px solid var(--border)}
  .st-page .st-cal-view:fullscreen .st-cal-month:not([hidden]),.st-page .st-cal-view.st-cal-fake-fs .st-cal-month:not([hidden]){flex:1 1 auto;min-height:0;display:flex;flex-direction:column}
  .st-page .st-cal-view:fullscreen .st-cal-cap,.st-page .st-cal-view.st-cal-fake-fs .st-cal-cap{flex:0 0 auto;font-size:16px;margin-bottom:8px}
  .st-page .st-cal-view:fullscreen .st-cal,.st-page .st-cal-view.st-cal-fake-fs .st-cal{flex:1 1 auto;min-height:0;gap:6px;grid-template-rows:auto;grid-auto-rows:minmax(0,1fr)}
  .st-page .st-cal-view:fullscreen .st-cal-w,.st-page .st-cal-view.st-cal-fake-fs .st-cal-w{font-size:11.5px;padding:0 0 2px}
  .st-page .st-cal-view:fullscreen .st-cal-d,.st-page .st-cal-view.st-cal-fake-fs .st-cal-d{min-height:0;padding:6px 8px;gap:3px;font-size:11.5px}
  .st-page .st-cal-view:fullscreen .st-cd-top,.st-page .st-cal-view.st-cal-fake-fs .st-cd-top{font-size:11px}
  .st-page .st-cal-view:fullscreen .st-cd-top em,.st-page .st-cal-view.st-cal-fake-fs .st-cd-top em{font-size:10px}
  .st-page .st-cal-view:fullscreen .st-cd-title,.st-page .st-cal-view.st-cal-fake-fs .st-cd-title{font-size:12.5px;-webkit-line-clamp:2}
  .st-page .st-cal-view:fullscreen .st-cd-rank,.st-page .st-cal-view.st-cal-fake-fs .st-cd-rank{font-size:10.5px}
  @media(max-width:640px){.st-page .st-cal-view:fullscreen,.st-page .st-cal-view.st-cal-fake-fs{padding:8px 8px 10px}.st-page .st-cal-view:fullscreen .st-cal,.st-page .st-cal-view.st-cal-fake-fs .st-cal{gap:3px}.st-page .st-cal-view:fullscreen .st-cal-d,.st-page .st-cal-view.st-cal-fake-fs .st-cal-d{padding:4px 3px;gap:2px}.st-page .st-cal-view:fullscreen .st-cd-title,.st-page .st-cal-view.st-cal-fake-fs .st-cd-title{font-size:10.5px}.st-page .st-cal-view:fullscreen .st-cd-rank,.st-page .st-cal-view.st-cal-fake-fs .st-cd-rank{font-size:9px}}
  /* 窄屏四个按钮（上一月/月份/下一月/全屏）收一收，别把月份挤成两行 */
  @media(max-width:640px){.st-page .st-cal-nav{gap:6px}.st-page .st-cal-nav button{padding:5px 8px;font-size:12px}.st-page .st-cal-nav #stCalLabel{min-width:72px!important;font-size:12px!important}}
  .st-page .st-cal-month{width:100%}
  .st-page .st-cal-cap{font-size:15px;font-weight:600;margin:0 0 10px;padding-left:10px;border-left:3px solid #f59e0b;display:flex;align-items:baseline;gap:10px}
  .st-page .st-cal-cap span{font-size:11.5px;font-weight:400;color:var(--muted)}
  .st-page .st-cal{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:6px}
  .st-page .st-cal-w{font-size:11.5px;color:#9ca3af;text-align:center;padding:2px 0 4px}
  .st-page .st-cal-d{display:flex;flex-direction:column;gap:3px;min-height:128px;border-radius:9px;border:0.5px solid #eef0f2;padding:6px 7px;font-size:11.5px;color:#c3c7cf;background:#fafbfc;overflow:hidden}
  .st-page .st-cd-top{display:flex;align-items:center;justify-content:space-between;gap:4px;font-size:11px;font-variant-numeric:tabular-nums}
  .st-page .st-cd-top b{font-weight:600;color:#9ca3af}
  .st-page .st-cd-top em{font-style:normal;font-size:10px;line-height:1.4;color:#b45309;background:#fde68a;border-radius:999px;padding:0 5px;white-space:nowrap}
  /* 2026-12-07 站长要求：首次夺冠暖橙金，第 N 次夺冠改紫；文案本身写清次数，颜色只做辅助区分 */
  .st-page .st-cal-d.again .st-cd-top em{color:#6d28d9;background:#ede9fe}
  .st-page .st-cal-d.again .st-cd-rank.champ{color:#6d28d9}
  .st-page .st-award.again{color:#6d28d9;background:#ede9fe}
  /* 日历格子宽了以后让作品名最多占两行，长标题不必一刀切省略号；超出两行仍收进省略号 */
  .st-page .st-cd-title{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;font-size:12px;font-weight:600;line-height:1.35;color:var(--text);overflow:hidden;word-break:break-word}
  /* 冠军链接撑满卡片剩余高度：点空白处仍开冠军；亚季军单独成链，互不嵌套 */
  .st-page .st-cd-main{display:flex;flex-direction:column;gap:3px;flex:1;min-height:0;text-decoration:none;color:inherit}
  .st-page .st-cd-rank{display:block;font-size:10.5px;line-height:1.35;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-variant-numeric:tabular-nums;text-decoration:none}
  .st-page .st-cd-rank.champ{color:#b45309;font-weight:600}
  .st-page .st-cd-rank.r2:hover,.st-page .st-cd-rank.r3:hover{color:#92400e;text-decoration:underline}
  .st-page .st-cd-main:focus-visible,.st-page .st-cd-rank:focus-visible{outline:2px solid #f59e0b;outline-offset:1px;border-radius:4px}
  .st-page .st-cal-d.on{background:#fffbeb;border-color:#fde68a;text-decoration:none;transition:border-color .15s,background .15s}
  .st-page .st-cal-d.on:hover{border-color:#f59e0b;background:#fef3c7}
  .st-page .st-cal-d.blank{background:transparent;border-color:transparent}
  /* 窄屏收成一列：右栏广告挪到头图下方，日历照旧通栏，不给格子挤压 */
  @media(max-width:900px){.st-page .st-top{grid-template-columns:1fr}.st-page .st-side{flex-direction:row;flex-wrap:wrap}.st-page .st-ad-card{flex:1 1 240px}.st-page .st-promo-sticky{flex:1 1 240px;min-width:0}}
  @media(max-width:640px){.st-page .st-side{flex-direction:column}.st-page .st-ad-card{flex:0 0 auto}.st-page .st-ad-card:not(.st-promo-card){padding:14px 16px}.st-page .st-promo-card .st-ad-x{top:5px;right:2px;width:30px;height:30px;opacity:.86}.st-page .st-promo-card .st-ad-x svg{width:12px;height:12px}.st-page .st-cal{gap:3px}.st-page .st-cal-d{min-height:92px;padding:4px 4px;gap:2px}.st-page .st-cd-title{font-size:10.5px}.st-page .st-cd-rank{font-size:9.5px}.st-page .st-cd-top em{font-size:9px}.st-page .st-hero-top{padding:9px 14px}.st-page .st-hero-link{gap:12px;padding:14px 14px 10px}.st-page .st-hero-cover{width:76px;height:76px}.st-page .st-hero-title{font-size:17px}.st-page .st-hero-crown{width:26px;height:26px;top:-6px;left:-6px}.st-page .st-hero-crown .ico{width:14px;height:14px}.st-page .st-hero-metrics{gap:12px}.st-page .st-hero-metric b{font-size:14px}.st-page .st-hero-score{padding-left:8px}.st-page .st-hero-score-n{min-width:70px;padding:7px 10px;border-radius:11px}.st-page .st-hero-score-n b{font-size:26px}.st-page .st-hero-foot{margin:0 14px;padding:9px 0 12px}.st-page .st-runners a{white-space:normal;overflow:visible;text-overflow:clip}.st-page .st-hero-foot-note{width:100%}}
  /* 窄屏首卡重排：分数挪到标题行右侧、封面缩到 64px，四宫格数据压一行，别把冠军卡挤成竖条 */
  @media(max-width:480px){.st-page .st-hero-link{flex-wrap:wrap;gap:12px}.st-page .st-hero-media{width:64px}.st-page .st-hero-cover{width:64px;height:64px}.st-page .st-hero-body{flex-basis:calc(100% - 90px)}.st-page .st-hero-score{flex-direction:row;align-items:center;gap:8px;margin-left:0;padding-left:0;width:100%}.st-page .st-hero-score-n{min-width:0;padding:5px 12px}.st-page .st-hero-score>i{font-size:10.5px}.st-page .st-hero-metrics{gap:14px;margin-top:4px}}
  /* 登台榜：三栏纯 CSS 条形榜，文字照常 SSR，爬虫与无 JS 环境都能读 */
  /* 2026-12-07 站长反馈标题紧贴日历：只加顶部留白，卡片仍与日历同宽不错位 */
  .st-page .st-board-h{margin:0;padding:28px 0 0;font-size:14px;font-weight:600;color:var(--text)}
  .st-page .st-board-sub{margin:6px 0 0}
  .st-page .st-boards{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:16px;margin:14px 0 6px}
  .st-page .st-board{min-width:0;padding:16px 18px;border:1px solid var(--border);border-radius:12px;background:#fff}
  .st-page .st-board-head{display:flex;align-items:center;gap:8px;margin:0 0 12px;font-size:15px;font-weight:700;color:var(--text)}
  .st-page .st-board-medal{width:22px;height:22px;flex:0 0 22px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;font-size:11px;color:#fff;background:#f59e0b}
  .st-page .st-board.r2 .st-board-medal{background:#94a3b8}
  .st-page .st-board.r3 .st-board-medal{background:#c2703d}
  /* 第四栏「总登台」：进前三总次数，紫色调与前三个名次色一眼分开 */
  .st-page .st-board.sum .st-board-medal{background:#7c5cd6}
  .st-page .st-board.sum .st-board-bar i{background:#7c5cd6}
  .st-page .st-board-total{margin-left:auto;font-size:11px;font-weight:400;color:var(--muted)}
  .st-page .st-board-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:10px}
  .st-page .st-board-name{display:flex;align-items:center;gap:8px;min-width:0;text-decoration:none;color:var(--text);font-size:12.5px;line-height:1.4}
  .st-page .st-board-name:hover{text-decoration:underline}
  .st-page .st-board-name:focus-visible{outline:2px solid #f59e0b;outline-offset:2px;border-radius:4px}
  .st-page .st-board-no{flex:0 0 18px;font-style:normal;font-size:11px;color:var(--muted);font-variant-numeric:tabular-nums}
  .st-page .st-board-t{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .st-page .st-board-c{flex:0 0 auto;font-size:11.5px;color:var(--muted);font-weight:600;font-variant-numeric:tabular-nums}
  .st-page .st-board-bar{display:block;height:6px;margin:4px 0 0 26px;border-radius:99px;background:#f1f5f9;overflow:hidden}
  .st-page .st-board-bar i{display:block;height:100%;border-radius:inherit;background:#f59e0b}
  .st-page .st-board.r2 .st-board-bar i{background:#94a3b8}
  .st-page .st-board.r3 .st-board-bar i{background:#c2703d}
  @media(max-width:1100px){.st-page .st-boards{grid-template-columns:repeat(2,minmax(0,1fr))}}
  @media(max-width:900px){.st-page .st-boards{grid-template-columns:1fr}}
  </style>
  ${seo.breadcrumbHtml(base, [{ name: '首页', href: '/' }, { name: '每日之星' }])}
  <div class="st-top">
    <div class="st-top-main">
      <h1 class="st-h1">每日之星</h1>
      <p class="st-sub">每天，全站所有作品按<b>当天的新增数据</b>同场竞技（获赞 ×2 ＋ 收藏 ×3 ＋ 评论 ×3 ＋ 跳转人数 ×0.1 ＋ 访客 ×1（超 40 人部分按 0.4 折算）＋ 回访加分，灯火不计分），0 点结算出一位冠军——这就是「昨日之星」。下面是开站以来的完整日历：每格直接写当天的冠、亚、季军和各自拿到该名次的次数，点对应名次看各自作品。</p>
      ${heroHtml}
      <p class="st-note">计分只算当天新增：同一件作品可以在不同日子多次夺冠（角标 ×N 就是第几次）；2026-12-21 起同一件作品连续夺冠 3 天后休赛 7 个自然日、第 8 天恢复冠军资格（只约束「昨日之星」冠军评选，日榜照真实分数排名、不剔除作品；防霸榜，口径同榜单规则）；访客按人头去重、作者本人和站内测试访问不计；后来下架或隐藏的作品不再出现在档案里。想看今天的实时战况，去<a href="/rank?period=day">榜单页的日榜 ›</a></p>
    </div>
    ${sideCol}
  </div>
  <div class="st-view-sw" role="tablist" aria-label="每日之星查看方式">
    <button type="button" id="stTabCal" class="active" role="tab" aria-selected="true" aria-controls="stCalView">${seo.svgIco('calendar')} 日历查看</button>
    <button type="button" id="stTabList" role="tab" aria-selected="false" aria-controls="stListView">${seo.svgIco('viewlist')} 列表查看</button>
  </div>
  <div class="st-cal-view" id="stCalView" role="tabpanel" aria-labelledby="stTabCal">
    <h3 class="st-mh">历届冠军日历</h3>
    <div class="st-cal-nav">
      <button type="button" id="stCalPrev" aria-label="上一个月">‹ 上一月</button>
      <span id="stCalLabel" style="font-size:13px;color:var(--muted);min-width:96px;text-align:center"></span>
      <button type="button" id="stCalNext" aria-label="下一个月" disabled>下一月 ›</button>
      <button type="button" id="stCalFull" class="st-cal-full" aria-pressed="false" title="把日历铺满整个屏幕"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3H3v5M16 3h5v5M21 16v5h-5M3 16v5h5"/></svg><span id="stCalFullTxt">全屏</span></button>
    </div>
    ${calMonthsHtml || '<p class="st-sub">还没有往期冠军。</p>'}
  </div>
  <div class="st-list-view" id="stListView" role="tabpanel" aria-labelledby="stTabList" hidden>
    <h3 class="st-mh">历届冠军时间线</h3>
    <ol class="st-list">${listRowsHtml || '<li class="st-sub">还没有往期冠军。</li>'}</ol>
  </div>
  ${boardHtml}
  <!-- 谷歌广告位（2026-12-29）：每日之星档案页底部通栏，视图可见且快进视口时由页尾 pushViewAds 排队 -->
  <div class="adsense-unit view-ad" id="adsStarsBar">
    <ins class="adsense-728" style="width:728px;height:90px" data-ad-client="ca-pub-5526491839331555" data-ad-slot="3262454437"></ins>
    <ins class="adsense-320" style="width:320px;height:100px" data-ad-client="ca-pub-5526491839331555" data-ad-slot="9301249177"></ins>
  </div>
  <p class="seo-more"><a class="btn-ghost" href="/">← 返回首页</a></p>
  <script>
  (function(){
    // 查看方式切换（2026-12-11 站长「按日历 按列表记录到本机」）：
    // 日历/列表两套都 SSR 输出，这里只切显隐；偏好写 localStorage（zm-stars-view），下次进页沿用。
    var tabCal = document.getElementById('stTabCal');
    var tabList = document.getElementById('stTabList');
    var calView = document.getElementById('stCalView');
    var listView = document.getElementById('stListView');
    if (!tabCal || !tabList || !calView || !listView) return;
    function setView(which){
      var isCal = which !== 'list';
      calView.hidden = !isCal;
      listView.hidden = isCal;
      tabCal.classList.toggle('active', isCal);
      tabList.classList.toggle('active', !isCal);
      tabCal.setAttribute('aria-selected', isCal ? 'true' : 'false');
      tabList.setAttribute('aria-selected', isCal ? 'false' : 'true');
    }
    var KEY = 'zm-stars-view';
    var saved = '';
    try { saved = localStorage.getItem(KEY) || ''; } catch (e) {}
    if (saved === 'list' || saved === 'cal') setView(saved);
    tabCal.onclick = function(){ setView('cal'); try { localStorage.setItem(KEY, 'cal'); } catch (e) {} };
    tabList.onclick = function(){ setView('list'); try { localStorage.setItem(KEY, 'list'); } catch (e) {} };
  })();
  </script>
  <script>
  (function(){
    var panels = document.querySelectorAll('.st-cal-month');
    if (!panels.length) return;
    var label = document.getElementById('stCalLabel');
    var prev = document.getElementById('stCalPrev');
    var next = document.getElementById('stCalNext');
    var n = panels.length;
    var i = n - 1;   // 默认最新月（数组按旧→新排）
    function show(k){
      i = Math.max(0, Math.min(n - 1, k));
      for (var j = 0; j < n; j++) panels[j].hidden = (j !== i);
      var cap = panels[i].querySelector('.st-cal-cap');
      label.textContent = cap ? cap.firstChild.textContent.trim() : '';
      prev.disabled = i === 0;
      next.disabled = i === n - 1;
    }
    if (prev) prev.onclick = function(){ show(i - 1); };
    if (next) next.onclick = function(){ show(i + 1); };
    show(i);

    // 2026-12-11 站长：全屏按钮。只放大日历本体（#stCalView），翻月/退出都留在屏内；
    // iframe 里浏览器不给原生全屏时退回固定层，按钮仍然可用，不会点了没反应。
    var calPanel = document.getElementById('stCalView');
    var fsBtn = document.getElementById('stCalFull');
    var fsTxt = document.getElementById('stCalFullTxt');
    var fakeFs = false;
    var oldOverflow = '';
    if (calPanel && fsBtn) {
      function fsOn(){ return fakeFs || document.fullscreenElement === calPanel || document.webkitFullscreenElement === calPanel; }
      function syncFs(){
        var on = fsOn();
        fsBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
        fsBtn.title = on ? '退出全屏（Esc）' : '把日历铺满整个屏幕';
        if (fsTxt) fsTxt.textContent = on ? '退出全屏' : '全屏';
      }
      function stopFake(){
        fakeFs = false;
        calPanel.classList.remove('st-cal-fake-fs');
        document.body.style.overflow = oldOverflow;
        syncFs();
      }
      function startFake(){
        if (fakeFs) return;
        oldOverflow = document.body.style.overflow;
        fakeFs = true;
        calPanel.classList.add('st-cal-fake-fs');
        document.body.style.overflow = 'hidden';
        syncFs();
      }
      fsBtn.onclick = function(){
        if (fsOn()) {
          if (fakeFs) { stopFake(); return; }
          var ex = document.exitFullscreen || document.webkitExitFullscreen;
          if (ex) { try { ex.call(document); } catch (e) { stopFake(); } }
          return;
        }
        var en = calPanel.requestFullscreen || calPanel.webkitRequestFullscreen;
        if (en) {
          try {
            var p = en.call(calPanel);
            if (p && p.catch) p.catch(function(){ startFake(); });
            return;
          } catch (e) {}
        }
        startFake();
      };
      document.addEventListener('fullscreenchange', syncFs);
      document.addEventListener('webkitfullscreenchange', syncFs);
      document.addEventListener('keydown', function(e){ if (fakeFs && e.key === 'Escape') stopFake(); });
      syncFs();
    }
  })();
  </script>
  <script>
  // 右栏商业广告的「不想看」（2026-12-12 站长）：右上角 ✕，关了本机 90 天不再出现。
  // 这页是 SSR，拿不到 app.js 里的 adClosedMap，就地按同一 key/指纹规则处理：
  // 商业卡带 data-st-fp（服务端 adFingerprint 算的，和前端同算法），
  // 所以在榜单/首页关掉同一条广告，这里也会一起消失；关了这边，别处也不再推。
  // 必须排在下面那段埋点脚本前面：先摘掉已关闭的卡，免得又给它记一次曝光。
  (function(){
    var KEY = 'dm_ads_closed', TTL = 90 * 24 * 3600e3;
    var side = document.querySelector('.st-side');
    if (!side) return;
    var map = {};
    try { map = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (e) { map = {}; }
    var now = Date.now();
    Object.keys(map).forEach(function(k){ if (!map[k] || now - (map[k].ts || 0) > TTL) delete map[k]; });
    function save(){ try { localStorage.setItem(KEY, JSON.stringify(map)); } catch (e) {} }
    function beacon(url){
      try {
        if (navigator.sendBeacon) navigator.sendBeacon(url);
        else fetch(url, { method: 'POST', keepalive: true }).catch(function(){});
      } catch (e) {}
    }
    function visitorQ(){
      var v = '';
      try { v = localStorage.getItem('dm_vid') || ''; } catch (e) {}
      return v ? '?vid=' + encodeURIComponent(v) : '';
    }
    function hideCard(card){
      // 2026-12-23：自荐卡收进 .st-promo-sticky 卡片壳后，摘掉最后一行时连壳（含卡脚「我也想推荐」）一起收走，
      // 不然右栏会留一张只有卡脚的空白卡片；壳摘完再看右栏还有没有商业卡。
      var shell = card.closest ? card.closest('.st-promo-sticky') : null;
      if (card.parentNode) card.parentNode.removeChild(card);
      if (shell && !shell.querySelector('.st-promo-card') && shell.parentNode) shell.parentNode.removeChild(shell);
      // 右栏只剩空壳就收起，让日历占满整行（跟其他广告位「空位不占位」同一口径）
      if (!side.querySelector('.promo-tile, .st-promo-card')) {
        side.style.display = 'none';
        if (side.parentNode && side.parentNode.classList.contains('st-top')) side.parentNode.classList.add('st-noside');
      }
    }
    // 进来先按本机关闭记录摘卡（同步执行，浏览时不会先闪一下再消失）
    // 商业卡 .promo-tile 和自荐卡 .st-promo-card 都带 data-st-fp（同算法指纹），一起按本机关闭记录摘
    side.querySelectorAll('.promo-tile[data-st-fp], .st-promo-card[data-st-fp]').forEach(function(card){
      var rec = map[card.getAttribute('data-st-ad')];
      if (rec && rec.fp === card.getAttribute('data-st-fp')) hideCard(card);
    });
    // 捕获阶段拦 ✕：卡片本身是 <a>，晚一步就整页跳走了
    side.addEventListener('click', function(e){
      var x = e.target.closest && e.target.closest('[data-st-close]');
      if (!x) return;
      e.preventDefault(); e.stopPropagation();
      var card = x.closest('.promo-tile, .st-promo-card');
      if (!card) return;
      var id = card.getAttribute('data-st-ad');
      map[id] = { fp: card.getAttribute('data-st-fp'), ts: Date.now() };
      save();
      // 和前端 closeAd 一样告诉服务端一声，后台能看「多少人不想看这条」
      beacon('/api/ads/' + encodeURIComponent(id) + '/close' + visitorQ());
      hideCard(card);
    }, true);
    // ✕ 是 span[role=button]，键盘也要能关
    side.addEventListener('keydown', function(e){
      if (e.key !== 'Enter' && e.key !== ' ') return;
      var x = e.target.closest && e.target.closest('[data-st-close]');
      if (x) { e.preventDefault(); x.click(); }
    });
  })();
  </script>
  <script>
  // 右栏广告埋点（2026-12-07）：这页是 SSR 整页，没有 renderAdSlot 帮你上报，
  // 直接按前端同一口径打曝光/点击；dm_vid 与 app.js 的访客 ID 共用，不重复认人。
  (function(){
    var v = '';
    try { v = localStorage.getItem('dm_vid') || ''; } catch (e) {}
    var q = v ? '?vid=' + encodeURIComponent(v) : '';
    function beacon(url){
      try {
        if (navigator.sendBeacon) navigator.sendBeacon(url);
        else fetch(url, { method: 'POST', keepalive: true }).catch(function(){});
      } catch (e) {}
    }
    document.querySelectorAll('.st-side [data-st-ad]').forEach(function(card){
      var base = '/api/ads/' + encodeURIComponent(card.getAttribute('data-st-ad'));
      // 2026-12-09：右栏自荐卡（st-promo-card）曝光带 slot=stars-promo，服务端按「实际展示位置」
      // 另记一份——随机位落过来的卡也算这个位置，不分站长代投/作者投放。上方商业卡保持原样。
      var slotQ = card.classList.contains('st-promo-card') ? (q ? '&' : '?') + 'slot=stars-promo' : '';
      beacon(base + '/impression' + q + slotQ);
      // 没链接的纯公告卡（div）点了不跳转，也不该记点击——只给真跳转的 <a> 挂点击埋点
      if (card.tagName === 'A') card.addEventListener('click', function(){ beacon(base + '/click' + q); });
    });
  })();
  </script>
  <script>
  // 投放页「看效果」（2026-12-07）：/stars 是 SSR 页，app.js 那套圈红不认这里的卡，
  // 按 data-st-slot 自己圈；只允许自荐位 key（stars-promo），别让 URL 参数往页面里插内容。
  (function(){
    var slot = new URLSearchParams(location.search).get('adspot') || '';
    if (slot !== 'stars-promo') return;
    var card = document.querySelector('.st-promo-card[data-st-slot="' + slot + '"]');
    var side = document.querySelector('.st-side');
    var tip = document.createElement('span');
    tip.className = 'st-ad-spot-flag';
    if (card) {
      card.classList.add('is-adspot-hl');
      tip.textContent = '你投的位子在这里';
      card.appendChild(tip);
      try { card.scrollIntoView({ block: 'center' }); } catch (e) {}
    } else if (side) {
      // 2026-12-07 修误导：随机位的单也会落到这一面，位上有卡 ≠ 有你的在投单，两种话术分开
      tip.textContent = side.querySelector('.st-promo-card')
        ? '还没有你的在投单，现在摆的是「随机位」轮进来的卡'
        : '这一位当前没有在投的作品';
      side.appendChild(tip);
      try { side.scrollIntoView({ block: 'center' }); } catch (e) {}
    }
  })();
  </script>
</div>`;
  sendHtml(res, shell(headHtml, block));
});

// 小程序体验页（/mini/:id）：给推广位 / 广告位当落地页用
// 为什么另开一页而不是把推广指向 /w/:id：小程序在浏览器里点不开，唯一的真实入口是小程序码；
// 详情页是「首页 + 弹窗」的 SPA 结构，站外点进来先看到导航和列表，码还藏在弹窗里要滚才见。
// 这一页把码放首屏、只讲「是什么 / 长什么样 / 怎么扫」，页面自包含（不加载 app.js / style.css），
// 落地快、不会因为某个接口慢就白屏。渲染细节见 mini-showcase.js。
// 收录口径：noindex + canonical 指回 /w/:id —— 同一件作品的另一个视图，不跟详情页抢索引。
app.get('/mini/:id', (req, res) => {
  const base = seo.baseUrl(req);
  const raw = works.find(x => x.id === req.params.id);
  const deny = () => {
    const headHtml = seo.head({
      title: `页面不存在 - ${seo.SITE_NAME}`,
      description: '该作品可能已下架或未通过审核。',
      canonical: base + '/',
      noindex: true
    });
    return sendHtml(res, shell(headHtml, notFoundBlock(base)), 404);
  };
  if (!raw || !isPublished(raw)) return deny();
  // 可见性跟 /w/:id 同一套：作者本人和管理员能预览未上线的，其他人按不存在处理
  const viewer = currentUser(req);
  const isOwner = !!(viewer && raw.userId && viewer.id === raw.userId);
  if (!isVisible(raw) && !isAdmin(req) && !isOwner) return deny();
  // 手机端作品（小程序 / iOS / 安卓）都有「扫码进小程序看这件作品」的意义：
  // App 作品进小程序详情页后能复制下载链接到手机浏览器安装。纯网页 / 桌面形态没有手机入口，
  // 这一页对它没意义，直接回详情页（避免出现「扫码」文案配桌面作品）
  const wTypes = typesOf(raw);
  const isMobileWork = wTypes.includes('小程序') || wTypes.includes('iOS') || wTypes.includes('Android');
  if (!isMobileWork) return res.redirect(302, '/w/' + encodeURIComponent(raw.id));

  const w = publicWork(raw, viewer);
  const pageUrl = base + workPathOf(w);   // 2026-12-10：canonical 跟固定链接走，设了 slug 就是 /w/<slug>
  const inWeChat = /MicroMessenger/i.test(String(req.headers['user-agent'] || ''));
  const isMiniWork = wTypes.includes('小程序');
  const headHtml = seo.head({
    title: isMiniWork ? `${w.title} - 扫码体验小程序 - ${seo.SITE_NAME}` : `${w.title} - 手机端体验页 - ${seo.SITE_NAME}`,
    description: seo.describeWork(w, 150),
    keywords: [w.title, w.authorName || w.author, w.category, isMiniWork ? '小程序' : 'App', '扫码体验'].filter(Boolean).join(','),
    canonical: pageUrl,
    image: seo.absolute(base, w.image),
    imageAlt: `${w.title} ${isMiniWork ? '小程序' : '应用'}截图`,
    type: 'article',
    noindex: true
  });
  sendHtml(res, miniShowcase.render({
    seoHead: headHtml,
    w,
    inWeChat,
    detailHref: workPathOf(w)
  }));
});

// 公开作品合集 /list/:id：真人与爬虫同一份 SSR，SPA 接管后换成独立视图。
// 私密合集对别人按 404 处理，不在 head 里暴露标题；空合集 noindex/follow，别给搜索留薄页。
app.get('/list/:id', (req, res) => {
  const base = seo.baseUrl(req);
  const c = collectionById(req.params.id);
  const viewer = currentUser(req);
  const deny = () => sendHtml(res, shell(seo.head({
    title: `合集不存在 - ${seo.SITE_NAME}`,
    description: '这份合集可能已被删除，或者没有公开。',
    canonical: base + '/', noindex: true
  }), notFoundBlock(base)), 404);
  if (!collectionCanSee(c, viewer)) return deny();
  const out = collectionOut(c, viewer, true);
  const items = out.works || [];
  const pageUrl = base + '/list/' + encodeURIComponent(c.id);
  const headHtml = seo.head({
    title: `${out.title} - 作品合集 - ${seo.SITE_NAME}`,
    description: truncateText(`${out.author} 整理的「${out.title}」：${out.desc || `收录 ${items.length} 件作品`}`, 150),
    keywords: [out.title, out.author, '作品合集'].join(','),
    canonical: pageUrl,
    type: 'website',
    noindex: items.length < 2 ? 'follow' : false,
    jsonLd: [{
      '@context': 'https://schema.org', '@type': 'CollectionPage',
      url: pageUrl, name: out.title, description: out.desc || '',
      mainEntity: { '@type': 'ItemList', numberOfItems: items.length,
        itemListElement: items.slice(0, 30).map((w, i) => ({
          '@type': 'ListItem', position: i + 1, url: base + '/w/' + encodeURIComponent(w.id), name: w.title
        })) }
    }, seo.breadcrumbLd(base, [{ name: '首页', href: '/' }, { name: '作品合集' }, { name: out.title }])]
  });
  const block = `<div id="seoContent" class="seo-wrap">
    ${seo.breadcrumbHtml(base, [{ name: '首页', href: '/' }, { name: '作品合集' }, { name: out.title }])}
    <h1>${seo.esc(out.title)}</h1>
    <p class="seo-author">由 ${seo.esc(out.author)} 整理 · ${items.length} 件作品${out.desc ? ' · ' + seo.esc(out.desc) : ''}</p>
    <section class="gallery">${items.map(w => seo.cardHtml(w)).join('')}</section>
  </div>`;
  sendHtml(res, shell(headHtml, '', block));
});

// 作者主页。地址优先用作者自设的个性地址 /u/<slug>，没设还是 /u/<账号id>（纯 ASCII，对外分享不出现汉字）；
// 老的 /u/<账号名> 链接（收藏、已发出去的分享）301 到现地址，SEO 权重不丢；
// 改名前用过的旧地址在 90 天保护期内也 301 到现地址——已经印出去的名片不能立刻变成 404；
// 没有账号的无主作品作者页（/u/名字）照旧按名字渲染，只是没有跳转。
// ---------- 作者名片 SVG（/card/:name.svg，2026-12-08）----------
// 给「嵌入自己的网站」用的名片图：作者贴到自己产品主页/GitHub README，别人点了带 ?ref= 回主页，
// 走现成的分享归因（captureRef → /api/ref/visit → +1 灯火），不新开印钞口子。
// 为什么是 SVG 直出而不是外链头像：GitHub README 会屏蔽 SVG 内的外链 <image>，头像改用首字母色块，
// 任何平台都能显示；点跳转靠外层 HTML/MD 的 <a> 包一层（ SVG 内的 <a> 被 GitHub 剥离）。
// 数字现算自既有来源，跟 /api/authors 同口径；缓存 1 小时——数据会更新，别 immutable。
app.get('/card/:name.svg', (req, res) => {
  const base = seo.baseUrl(req);
  const refUser = userByRef(String(req.params.name || '').slice(0, 60));
  if (!refUser) return res.status(404).type('text/plain').send('作者不存在');
  const name = refUser.username;
  const shown = displayNameOf(name) || name;
  const uid = refUser.id;
  const acctWorks = worksOfAuthorName(name).filter(w => isVisible(w) && w.anonymous !== true);
  const total = acctWorks.length;
  const likes = acctWorks.reduce((s, w) => s + (w.likes || 0), 0);
  const uv = acctWorks.reduce((s, w) => s + (workPvUv(w.id, 36500).uv || 0), 0);
  const bio = String(bioOf(refUser) || '').replace(/\s+/g, ' ').trim();
  const bioCut = bio.length > 22 ? bio.slice(0, 22) + '…' : bio;
  const homeUrl = base + '/r/' + encodeURIComponent(uid) + authorPathOf(refUser);   // 2026-12-12：路径式分享，不再拼 ?ref=
  const first = (shown.slice(0, 1) || 'A').toUpperCase();
  const e = seo.esc;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="460" height="128" viewBox="0 0 460 128" role="img" aria-label="${e(shown)} 的造梦橱窗主页">
  <rect width="460" height="128" rx="14" fill="#ffffff" stroke="#e5e8ec" stroke-width="1"/>
  <a href="${e(homeUrl)}" xlink:href="${e(homeUrl)}" target="_blank" rel="noopener">
    <circle cx="48" cy="42" r="23" fill="#6b5bd2"/>
    <text x="48" y="50" text-anchor="middle" font-family="Arial,PingFang SC,sans-serif" font-size="21" font-weight="700" fill="#ffffff">${e(first)}</text>
    <text x="84" y="34" font-family="PingFang SC,Microsoft YaHei,sans-serif" font-size="12" fill="#8a9099">造梦橱窗 · 创作者</text>
    <text x="84" y="57" font-family="PingFang SC,Microsoft YaHei,sans-serif" font-size="18" font-weight="700" fill="#1f2329">${e(shown.length > 13 ? shown.slice(0, 13) + '…' : shown)}</text>
    ${bioCut ? `<text x="84" y="77" font-family="PingFang SC,Microsoft YaHei,sans-serif" font-size="12" fill="#8a9099">${e(bioCut)}</text>` : ''}
    <line x1="20" y1="92" x2="440" y2="92" stroke="#eef0f3" stroke-width="1"/>
    <text x="20" y="113" font-family="PingFang SC,Microsoft YaHei,sans-serif" font-size="12" fill="#1f2329">${total} 件作品 · ${likes} 获赞 · ${uv} 访客</text>
    <text x="440" y="113" text-anchor="end" font-family="PingFang SC,Microsoft YaHei,sans-serif" font-size="12" fill="#6b5bd2">访问主页 →</text>
  </a>
</svg>`;
  res.set('Content-Type', 'image/svg+xml; charset=utf-8');
  res.set('Cache-Control', 'public, max-age=3600');
  res.send(svg);
});

// ---------- 推广邀请卡 SVG（/invite-card/:ref.svg，2026-12-10 站长定）----------
// 口径（12-10 二次改版）：不做「注册领奖励 / 立即加入」那种拉新横幅——一眼像传销，没人肯贴到自己站上。
// 做成一块可自定义的「作品集铭牌」：衬线标题 + 发丝分隔线 + 内描边 + 极淡同色光晕，留白优先。
// 文案 / 尺寸 / 配色 / 对齐全部走 query 参数，作者可以整块改成自己的口吻：
//   title / eyebrow / sub / by / domain / theme / accent / w / h / r / align / mark / preset
// 点击仍是 base+'/?ref=<uid>'，复用 captureRef → /api/ref/visit 现成归因，不新开奖励口子。
// 坑：GitHub README 会剥掉 SVG 内的 <a>，前端 MD/HTML 一律用外层 <a> 包图；图内也留 <a>（自己站内联可直接点）。
// 配色 2026-12-10 重挑：key/bg/fg/accent 必须和前端 AFF_KIT_THEMES 一一对应，否则预览和出图两回事。
// bg2 渐变第二色、dim 辅助字、line 分隔线按底色配，保证深浅两套主题都读得清。
const INVITE_THEMES = {
  paper:  { bg: '#fdfbf5', bg2: '#f2ebdd', fg: '#201d19', dim: '#756d5e', line: '#dfd5c1', accent: '#c85a3c' },
  ink:    { bg: '#0f1a2d', bg2: '#1b2b46', fg: '#edf3ff', dim: '#9aaec8', line: '#2c3e5c', accent: '#5fa8f0' },
  clay:   { bg: '#2b1f19', bg2: '#433126', fg: '#fbf0e6', dim: '#c0a288', line: '#5c4434', accent: '#efa468' },
  forest: { bg: '#14241f', bg2: '#1f3a31', fg: '#ecf7f1', dim: '#8eb5a3', line: '#345448', accent: '#7fd3a8' },
  nebula: { bg: '#1e1a39', bg2: '#302953', fg: '#f2eeff', dim: '#a9a1cf', line: '#463c73', accent: '#b7a2ff' },
  mono:   { bg: '#ffffff', bg2: '#f4f4f4', fg: '#111111', dim: '#767676', line: '#e0e0e0', accent: '#111111' },
};
const INVITE_PRESETS = { banner: [640, 200], square: [400, 400], wide: [880, 240], quote: [520, 300], badge: [320, 96] };

// SVG 不会自动换行，只能在服务端断。CJK 按 1em、其余按 0.56em 估宽。
const INVITE_CJK = /[\u2e80-\u9fff\u3000-\u303f\uff00-\uffef]/;
// 行首禁则：这些字符不能出现在行首，遇到就往回挪一格
const INVITE_NO_HEAD = '，。、；：！？）」』】》〉…—·%';
function inviteCardMeasure(s, fs) {
  let w = 0;
  // 每个字再加 0.35：标题带 letter-spacing=0.3，漏掉会让长句宽度低估、右边溢出
  for (const ch of String(s)) w += (INVITE_CJK.test(ch) ? fs : fs * 0.56) + 0.35;
  return w;
}
function inviteCardWrap(text, maxWidth, fs) {
  const s = String(text || '');
  const lines = [];
  let cur = '';
  let curW = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    const cw = (INVITE_CJK.test(ch) ? fs : fs * 0.56) + 0.35;
    if (curW + cw > maxWidth && cur) {
      const sp = cur.lastIndexOf(' ');
      if (sp > 0 && /[A-Za-z0-9]/.test(ch)) {          // 英文单词不劈开：退到最近的空格
        lines.push(cur.slice(0, sp));
        cur = cur.slice(sp + 1) + ch;
      } else if (INVITE_NO_HEAD.includes(s[i]) && cur.length > 1) {
        // 行首禁则：标点不落行首，把它带在上一行末尾
        lines.push(cur + ch);
        cur = '';
      } else {
        lines.push(cur);
        cur = ch;
      }
      curW = inviteCardMeasure(cur, fs);
    } else {
      cur += ch;
      curW += cw;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

// 逐行贪心到边缘才断，长句常被压出「末行两三个字」的孤尾（方卡里最明显，像没排过版）。
// 行数不变的前提下二分出最窄可行宽度重断，让各行长度接近——这才是排版的观感。2026-12-10
function inviteCardBalance(text, maxWidth, fs, maxLines) {
  const base = inviteCardWrap(text, maxWidth, fs);
  if (base.length < 2) return base;
  const widest = Math.max.apply(null, base.map((l) => inviteCardMeasure(l, fs)));
  const lastW = inviteCardMeasure(base[base.length - 1], fs);
  // 末行不算太短就不动：长短行本来就是正常节奏，一律拉平反而死板
  if (lastW >= widest * 0.56) return base;
  let lo = Math.max(fs * 2.4, maxWidth * 0.42);   // 下限防止挤成一条竖线
  let hi = maxWidth;
  let best = null;
  for (let i = 0; i < 12 && hi - lo > 1; i++) {
    const mid = (lo + hi) / 2;
    const rows = inviteCardWrap(text, mid, fs);
    if (rows.length <= base.length && (!maxLines || rows.length <= maxLines)) { best = rows; hi = mid; }
    else lo = mid;
  }
  return best || base;
}

app.get('/invite-card/:ref.svg', (req, res) => {
  const e = seo.esc;
  const q = req.query || {};
  const base = seo.baseUrl(req);

  // ref 认不出也照出图，只是链接不带归因（别让人贴出去一张裂图）
  const ref = String(req.params.ref || '').slice(0, 60);
  const refUser = userByRef(ref);
  const uid = refUser ? refUser.id : ref;
  // 2026-12-12：海报二维码印路径式邀请链接（/r/<id>），落地由服务端 302 到首页并种 cookie
  const target = base + '/r/' + encodeURIComponent(uid);

  // 尺寸：预设 + 自定义。0 / 负数会让 SVG 直接崩，全部钳死。
  const preset = INVITE_PRESETS[q.preset] || null;
  const int = (v, lo, hi, dft) => {
    const n = Math.round(Number(v));
    return Number.isFinite(n) && n > 0 ? Math.max(lo, Math.min(hi, n)) : dft;
  };
  const w = int(q.w, 240, 1200, preset ? preset[0] : 640);
  const h = int(q.h, 88, 900, preset ? preset[1] : 200);
  // 圆角 0 是合法值（直角卡），int() 有 n>0 的判断会把它当无效，这里单独算
  const rRaw = Math.round(Number(q.r));
  const radius = String(q.r || '').length && Number.isFinite(rRaw)
    ? Math.max(0, Math.min(60, rRaw))
    : Math.min(22, Math.round(Math.min(w, h) * 0.08));

  // 配色：主题打底，accent 可单独覆盖（只认 6 位 hex，防注入）
  const themeName = INVITE_THEMES[q.theme] ? q.theme : 'paper';
  const theme = Object.assign({}, INVITE_THEMES[themeName]);   // 拷贝：下面允许被自定义色改写，别污染主题表
  const hex6 = (s) => {
    const m = /^#?([0-9a-fA-F]{6})$/.exec(String(s == null ? '' : s).trim());
    return m ? '#' + m[1].toUpperCase() : '';
  };
  const mixHex = (a, b, t) => '#' + [1, 3, 5].map((i) => {
    const va = parseInt(a.substr(i, 2), 16), vb = parseInt(b.substr(i, 2), 16);
    return Math.round(va + (vb - va) * t).toString(16).padStart(2, '0');
  }).join('').toUpperCase();
  const hexLum = (h) => {
    const c = [1, 3, 5].map((i) => parseInt(h.substr(i, 2), 16) / 255)
      .map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  // 底色自定义：字色没给就按底色亮度自动取深/浅，再把分隔线、辅助字按比例混出来。
  // 这样任意底色都不会画成「浅底浅字」这种废卡，也不用让用户自己配一整套色。2026-12-10
  const customBg = hex6(q.bg);
  const customFg = hex6(q.fg);
  if (customBg || customFg) {
    if (customBg) theme.bg = customBg;
    theme.fg = customFg || (hexLum(theme.bg) > 0.42 ? '#1C1A1D' : '#F6F3ED');
    theme.bg2 = mixHex(theme.bg, theme.fg, 0.07);
    theme.line = mixHex(theme.bg, theme.fg, 0.17);
    theme.dim = mixHex(theme.bg, theme.fg, 0.46);
  }
  const accent = hex6(q.accent) || theme.accent;

  // 文案：空字符串回落到默认，避免贴出去一张空卡
  const cut = (v, n) => String(v == null ? '' : v).replace(/[\r\n\t]+/g, ' ').trim().slice(0, n);
  const eyebrow = cut(q.eyebrow, 28) || '造梦橱窗';
  const title = cut(q.title, 60)
    || (q.preset === 'badge' ? (cut(q.eyebrow, 28) || '造梦橱窗') : '把独立开发者的好作品，收在一扇橱窗里');
  const sub = cut(q.sub, 56) || '网站 · 小程序 · App · 智能体';
  const by = cut(q.by, 20);
  const domain = cut(q.domain, 40) || String(base).replace(/^https?:\/\//, '').replace(/\/+$/, '');
  const showMark = String(q.mark || '1') !== '0';
  const centered = q.align === 'center';
  const fontKey = q.font === 'sans' ? 'sans' : 'serif';

  // id 必须按参数唯一：同一页内联两张卡时 id 撞了，后画的会吃前一张的渐变
  const key = ('k' + [ref, themeName, accent, w, h, radius, theme.bg, theme.fg].join('|'))
    .split('').reduce((a, c) => ((a * 33 + c.charCodeAt(0)) | 0), 7);
  const uid2 = 'ic' + Math.abs(key).toString(36);

  const serif = "Songti SC,Source Han Serif SC,Noto Serif SC,SimSun,Georgia,serif";
  const sans = "PingFang SC,Hiragino Sans GB,Microsoft YaHei,-apple-system,system-ui,sans-serif";
  const serifBold = "PingFang SC,Hiragino Sans GB,Microsoft YaHei,-apple-system,system-ui,sans-serif";
  const titleFont = fontKey === 'sans' ? serifBold : serif;
  const titleWeight = fontKey === 'sans' ? ' font-weight="600"' : '';
  const minSide = Math.min(w, h);
  const pad = Math.max(16, Math.round(minSide * 0.115));
  const vertical = h / w >= 0.72;                       // 竖卡 / 横卡两套排法
  const markSize = Math.max(18, Math.min(Math.round(minSide * 0.115), 34));
  const eyebrowFs = Math.max(9.5, Math.min(minSide * 0.05, 13));
  const footFs = Math.max(9.5, Math.min(minSide * 0.055, 12));

  const shell = (inner, extraDefs) => `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${e(title)}">
  <defs>
    <linearGradient id="${uid2}g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${theme.bg}"/><stop offset="1" stop-color="${theme.bg2}"/></linearGradient>
    <clipPath id="${uid2}c"><rect width="${w}" height="${h}" rx="${radius}"/></clipPath>${extraDefs || ''}
  </defs>
  <rect width="${w}" height="${h}" rx="${radius}" fill="url(#${uid2}g)"/>
  <g clip-path="url(#${uid2}c)">
    <circle cx="${Math.round(w * 0.9)}" cy="${Math.round(h * 0.06)}" r="${Math.round(Math.max(w, h) * 0.42)}" fill="${accent}" opacity="0.05"/>
    <circle cx="${Math.round(w * 0.04)}" cy="${Math.round(h * 1.08)}" r="${Math.round(Math.max(w, h) * 0.3)}" fill="${accent}" opacity="0.032"/>
  </g>
  <rect x="0.5" y="0.5" width="${w - 1}" height="${h - 1}" rx="${Math.max(0, radius - 0.5)}" fill="none" stroke="${theme.line}" stroke-width="1"/>
  <a href="${e(target)}" xlink:href="${e(target)}" target="_blank" rel="noopener">${inner}</a>
</svg>`;

  // ---- 矮卡（h < 132，徽章尺寸）：没有纵深可排，走单行紧凑版。
  // 这种尺寸再塞眉标 + 副标题 + 分隔线只会挤成一团，所以只留「标记 + 标题 + 域名」一行。
  if (h < 132) {
    const cPad = Math.max(12, Math.round(h * 0.17));
    const cMark = Math.max(16, Math.min(Math.round(h * 0.36), 30));
    const cFoot = Math.max(9, Math.min(Math.round(h * 0.115), 11));
    const markGap = Math.round(cMark * 0.42);
    const textX = showMark ? cPad + cMark + markGap : cPad;
    const cy = Math.round(h / 2);
    const dW = Math.round(inviteCardMeasure(domain, cFoot) + 6);
    const fullW = w - textX - cPad;                 // 右侧啥都不放时，标题能用的宽度
    // 标题从大往小试：先试「留出域名」，不行就「独占整行」，再不行才截断
    const fitTitle = (avail) => {
      let size = Math.max(11, Math.min(Math.round(h * 0.24), 20));
      while (size > 10 && inviteCardMeasure(title, size) > avail) size -= 1;
      return { size, fits: inviteCardMeasure(title, size) <= avail };
    };
    let withDom = fitTitle(fullW - dW - 10);
    let noDom = fitTitle(fullW - 8);
    let oneLine = title;
    let cFs;
    let keepDomain = false;
    if (withDom.fits) { cFs = withDom.size; keepDomain = true; }         // 标题放得下，域名也留
    else if (noDom.fits) { cFs = noDom.size; keepDomain = false; }        // 挤掉域名换完整标题
    else {                                                               // 都放不下：用角标代标题
      cFs = noDom.size;
      const short = (eyebrow || '').trim();
      if (short && inviteCardMeasure(short, cFs) <= fullW) { oneLine = short; keepDomain = false; }
      else {
        cFs = Math.max(11, cFs);
        while (oneLine.length > 2 && inviteCardMeasure(oneLine + '…', cFs) > fullW) oneLine = oneLine.slice(0, -1);
        oneLine += '…';
        keepDomain = false;
      }
    }
    const mk = (cMark / 24).toFixed(3);
    const inner = `
    ${showMark ? `<g transform="translate(${cPad} ${Math.round((h - cMark) / 2)}) scale(${mk})">
      <rect x="0.9" y="0.9" width="22.2" height="22.2" rx="6.5" fill="none" stroke="${accent}" stroke-width="1.4" opacity="0.85"/>
      <rect x="5.6" y="5.6" width="6.2" height="6.2" rx="1.7" fill="${accent}"/>
      <rect x="13.3" y="5.6" width="5.1" height="6.2" rx="1.6" fill="none" stroke="${accent}" stroke-width="1.2" opacity="0.6"/>
      <path d="M5.6 18.4 H18.4" stroke="${accent}" stroke-width="1.4" stroke-linecap="round" opacity="0.45"/>
    </g>` : ''}
    <text x="${textX}" y="${cy + Math.round(cFs * 0.35)}" font-family="${titleFont}"${titleWeight} font-size="${cFs}" fill="${theme.fg}" letter-spacing="0.3">${e(oneLine)}</text>
    ${keepDomain ? `<text x="${w - cPad}" y="${cy + Math.round(cFoot * 0.35)}" text-anchor="end" font-family="${sans}" font-size="${cFoot.toFixed(1)}" fill="${theme.dim}" letter-spacing="0.4">${e(domain)}</text>` : ''}`;
    res.set('Content-Type', 'image/svg+xml; charset=utf-8');
    res.set('Cache-Control', 'public, max-age=3600');
    return res.send(shell(inner, ''));
  }

  // ---- 先定外框（顶/底/分隔线），再算正文块能占多高 ----
  const fs0 = Math.max(15, Math.min(Math.round(vertical ? w * 0.082 : h * 0.145), 40));
  const footBase = h - pad;
  const footFsAdj = footFs;
  // 居中版若同时有署名，脚注要叠两行，分隔线得往上让位
  const footStack = centered && by ? 1 : 0;
  // 宽横幅把域名挪到右上后，底部其实没有脚注了；这时分隔线贴着卡片下沿走，
  // 当成一条「底线」，否则线下面会空出一整条。有脚注时才按脚注高度往上让。
  const domainToTop = !centered && (w / h) >= 2.6;
  const hasFoot = !!by || !domainToTop;
  const dividerY = hasFoot
    ? footBase - Math.round(footFsAdj * (footStack ? 4 : 2.3))
    : h - Math.max(Math.round(pad * 0.62), 12);
  const markY = pad;
  const eyeBase = centered
    ? Math.round(markY + markSize + eyebrowFs * 1.5)
    : Math.round(markY + markSize * 0.5 + eyebrowFs * 0.36);
  const topLimit = eyeBase + Math.round(vertical ? 26 : Math.max(18, fs0 * 0.8));
  const availH = Math.max(48, dividerY - topLimit - 12);   // 正文块可用高度（离分隔线留 12）

  // 标题字号：先按尺寸推初值，再同时受「行数」和「可用高度」两道约束，逐级缩到放得下
  const boxW = w - pad * 2 - (centered ? Math.round(pad * 0.5) : 0);
  const maxLines = vertical ? 4 : 2;
  let fs = fs0;
  let lines = [];
  let lineH = 0, subFs = 0, subLH = 0, subLines = [], subGap = 0, blockH = 0;
  let guard = 0;
  while (fs > 12 && guard++ < 60) {
    // 只有窄卡（方卡/竖卡）才有「末行两三个字」的孤尾问题；宽卡里短末行是正常节奏，
    // 硬去均衡反而会把「好作品」拆成「好作/品」，比孤尾更难看。2026-12-10
    lines = (w / h <= 1.25)
      ? inviteCardBalance(title, boxW, fs, maxLines)
      : inviteCardWrap(title, boxW, fs);
    const capped = lines.length > maxLines;
    if (capped) lines = lines.slice(0, maxLines);
    lineH = Math.round(fs * 1.36);
    subFs = Math.max(10, Math.min(Math.round(fs * 0.44), 16));
    subLH = Math.round(subFs * 1.5);
    subLines = sub ? inviteCardWrap(sub, boxW, subFs).slice(0, 2) : [];
    // 副标题与标题的间距按正文字号算，不按副标题字号——否则大标题下会贴脸
    subGap = Math.round(fs * 0.86 + subFs * 0.5);
    blockH = (lines.length - 1) * lineH + fs +
      (subLines.length ? subGap + subLH * subLines.length : 0);
    if (!capped && blockH <= availH) break;
    fs -= 1;
  }

  // 左对齐版把正文块压向底部（上方留大片空白）：这是画册/杂志的版式语言，
  // 空白看起来是有意留的；垂直居中反而让下方那片空得没道理。居中版保持对称。
  const blockTop = topLimit + Math.max(0, Math.round((availH - blockH) * (centered ? 0.5 : 0.68)));
  const firstBase = Math.round(blockTop + fs * 0.84);
  const titleX = centered ? Math.round(w / 2) : pad;
  const anchor = centered ? 'middle' : 'start';

  // 标记：橱窗意象——外框 + 两格展位 + 台面
  const markSvg = showMark ? `<g transform="translate(${centered ? Math.round((w - markSize) / 2) : pad} ${markY}) scale(${(markSize / 24).toFixed(3)})">
    <rect x="0.9" y="0.9" width="22.2" height="22.2" rx="6.5" fill="none" stroke="${accent}" stroke-width="1.4" opacity="0.85"/>
    <rect x="5.6" y="5.6" width="6.2" height="6.2" rx="1.7" fill="${accent}"/>
    <rect x="13.3" y="5.6" width="5.1" height="6.2" rx="1.6" fill="none" stroke="${accent}" stroke-width="1.2" opacity="0.6"/>
    <path d="M5.6 18.4 H18.4" stroke="${accent}" stroke-width="1.4" stroke-linecap="round" opacity="0.45"/>
  </g>` : '';

  const eyeX = centered
    ? Math.round(w / 2)
    : (showMark ? pad + markSize + Math.round(eyebrowFs * 0.9) : pad);
  const eyebrowSvg = `<text x="${eyeX}" y="${eyeBase}" text-anchor="${anchor}" font-family="${sans}" font-size="${eyebrowFs.toFixed(1)}" fill="${accent}" opacity="0.92" letter-spacing="${(eyebrowFs * 0.16).toFixed(2)}">${e(eyebrow)}</text>`;

  const titleSvg = lines.map((ln, i) =>
    `<text x="${titleX}" y="${Math.round(firstBase + i * lineH)}" text-anchor="${anchor}" font-family="${titleFont}"${titleWeight} font-size="${fs}" fill="${theme.fg}" letter-spacing="0.3">${e(ln)}</text>`
  ).join('');

  const subTop = Math.round(firstBase + (lines.length - 1) * lineH + subGap);
  const subSvg = subLines.map((ln, i) =>
    `<text x="${titleX}" y="${subTop + i * subLH}" text-anchor="${anchor}" font-family="${sans}" font-size="${subFs}" fill="${theme.dim}">${e(ln)}</text>`
  ).join('');

  // 分隔线：整条发丝线 + 左端一小截 accent 短杠。这样改强调色在卡面上真能看出来，
  // 不然 accent 只出现在角标里，调色跟没调一样。
  const dividerSvg = centered
    ? `<path d="M${Math.round(w / 2 - 24)} ${dividerY} H${Math.round(w / 2 + 24)}" stroke="${theme.line}" stroke-width="1"/>
    <path d="M${Math.round(w / 2 - 24)} ${dividerY} H${Math.round(w / 2 - 8)}" stroke="${accent}" stroke-width="2" stroke-linecap="round"/>`
    : `<path d="M${pad} ${dividerY} H${w - pad}" stroke="${theme.line}" stroke-width="1"/>
    <path d="M${pad} ${dividerY} H${pad + Math.round(Math.max(22, Math.min(w * 0.09, 60)))}" stroke="${accent}" stroke-width="2" stroke-linecap="round"/>`;

  // 撤掉过右竖线（方卡里像多余边线）；右侧留白靠内描边和角部光晕收住即可

  // 宽横幅（比例 ≥ 2.6）把域名挪到右上角、与眉标同一行：右上那片空白被占住，
  // 底部只剩署名，整张卡看起来是有意的版式留白，而不是右边没写完。
  // 居中版脚注叠两行（署名在上、域名在下），左右版并排一行
  const bySvg = by
    ? `<text x="${centered ? Math.round(w / 2) : pad}" y="${Math.round(centered ? footBase - footFsAdj * 1.9 : footBase - 1)}" text-anchor="${anchor}" font-family="${sans}" font-size="${footFsAdj.toFixed(1)}" fill="${theme.dim}">${e(by)}</text>` : '';
  const domainSvg = `<text x="${centered ? Math.round(w / 2) : w - pad}" y="${Math.round(domainToTop ? eyeBase : footBase - 1)}" text-anchor="${centered ? 'middle' : 'end'}" font-family="${sans}" font-size="${footFsAdj.toFixed(1)}" fill="${theme.dim}" letter-spacing="0.6">${e(domain)}</text>`;

  const svg = shell(`
    ${markSvg}
    ${eyebrowSvg}
    ${titleSvg}
    ${subSvg}
    ${dividerSvg}
    ${bySvg}
    ${domainSvg}
  `, '');

  res.set('Content-Type', 'image/svg+xml; charset=utf-8');
  res.set('Cache-Control', 'public, max-age=3600');
  res.send(svg);
});

app.get('/u/:name', (req, res) => {
  const base = seo.baseUrl(req);
  const ref = String(req.params.name || '').slice(0, 50);
  const refUser = userByRef(ref);
  if (!refUser) {
    // 退役地址：90 天内仍然认，跳到现在的地址（否则改名就等于把所有分享链接作废）
    const retired = users.find(u => Array.isArray(u.slugHistory) &&
      u.slugHistory.some(h => h.slug === ref && Number(h.until || 0) > Date.now()));
    if (retired) return res.redirect(301, carryQuery(req, authorPathOf(retired)));
  }
  if (refUser) {
    // 一个作者只留一个正式地址：id / 老账号名 / 大小写变体统统 301 到 canonical
    const canon = authorPathOf(refUser);
    if (ref !== canon.slice(3)) return res.redirect(301, carryQuery(req, canon));
  }
  const name = refUser ? refUser.username : ref;
  const ids = new Set(worksOfAuthorName(name).map(w => w.id));
  // 2026-12-14 英文面：作者主页 SSR 预渲染也只出英文作品（SPA 接管时接口同口径）
  const list = byNewest(enList(visibleWorks().filter(w => ids.has(w.id) && w.anonymous !== true)));
  const totalLikes = list.reduce((s, w) => s + (w.likes || 0), 0);
  // 档案数字与 /api/authors 同口径：访客（各作品 uv 合计）、常写分类、入驻时间。
  // 11-16 看板把「评论」换成「关注」（粉丝数用下面的 followerN），评论数不再在这里累计——
  // 它只在「作品数据」面板里用，别让首屏为了一个不显示的数字去扫一遍评论表。
  // totalTippers（点亮人数）2026-12-04 随送灯火下线从看板撤掉，不再为首屏累计。
  const totalUv = list.reduce((s, w) => s + (workPvUv(w.id, 36500).uv || 0), 0);
  const totalFavs = list.reduce((s, w) => s + (w.favs || 0), 0);
  const catCount = {};
  list.forEach(w => catsOf(w).forEach(c => { catCount[c] = (catCount[c] || 0) + 1; }));
  const catList = Object.entries(catCount).sort((a, b) => b[1] - a[1]).slice(0, 3)
    .map(([c]) => ({ name: c }));
  const times = list.map(w => w.createdAt && Date.parse(w.createdAt)).filter(Boolean);
  const since = times.length ? Math.min(...times) : null;
  const pageUrl = refUser ? base + authorPathOf(refUser) : base + '/u/' + encodeURIComponent(name);
  const shown = displayNameOf(name);   // 页面显示昵称，URL / 作者匹配仍用账号名
  // 星梦期刊前三荣誉（定稿期）：首屏 SSR 也贴，和 SPA 接口同一口径（refUser 没认出的无主作品作者不算）
  const journalRanks = authorJournalRanks(refUser && refUser.id);
  const journalRankLabel = x => `${x.type === 'week' ? '周' : '月'}榜第${x.no}期第${x.rank}名`;
  const journalRankHtml = journalRanks.length
    ? journalRanks.map(x => `<span class="jrn-rank-tag" title="星梦期刊 ${seo.esc(journalRankLabel(x))}">${seo.esc(journalRankLabel(x))}</span>`).join('')
    : '';
  // 档案行下面的外链（无主作品没有账号，自然也没有链接）
  const profileLinks = refUser ? profileLinksOf(refUser) : [];
  // 个人介绍：作者自己填的纯文本，没填就是空串（无主作品没有账号，自然没有介绍）
  const profileBio = refUser ? bioOf(refUser) : '';
  // 粉丝数（2026-11-15）：SSR 这一份只作展示与结构化数据，关注按钮在 SPA 里（需要登录态）
  const followerN = refUser ? followerCount(refUser.id) : 0;
  // 主页作品隐藏（2026-11-14）：作者把主页上的作品区收起来了，作品本身照旧在首页 / 榜单 / 搜索里。
  // SSR 这一份是给爬虫和首屏用的——到这里的都不是本人，所以直接按「只公开档案」渲染；
  // 这样的一页几乎没有正文，整页 noindex，别让搜索结果里出现一页只有头像和数字的档案。
  const profileHidden = !!(refUser && refUser.hideWorks === true);

  if (!list.length && !profileHidden) {
    const headHtml = seo.head({
      title: `作者不存在 - ${seo.SITE_NAME}`,
      description: '该创作者还没有提交作品。',
      canonical: base + '/',
      noindex: true
    });
    return sendHtml(res, shell(headHtml, notFoundBlock(base)), 404);
  }

  const headHtml = profileHidden ? seo.head({
    title: `${shown} 的主页 - ${seo.SITE_NAME}`,
    description: truncateText(`${shown}的主页：作品暂时收起来了，这一页只公开档案。`, 150),
    keywords: [shown, '创作者主页'].join(','),
    canonical: pageUrl,
    type: 'profile',
    noindex: true,
    jsonLd: [{
      '@context': 'https://schema.org',
      '@type': 'ProfilePage',
      url: pageUrl,
      name: `${shown} 的主页`,
      isPartOf: { '@type': 'WebSite', name: seo.SITE_NAME, url: base + '/' },
      mainEntity: { '@type': 'Person', name: shown, url: pageUrl }
    }, seo.breadcrumbLd(base, [{ name: '首页', href: '/' }, { name: shown }])]
  }) : seo.head({
    title: `${shown} 的作品（${list.length} 件） - ${seo.SITE_NAME}`,
    description: truncateText(
      `${shown}在造梦橱窗提交了 ${list.length} 件作品，` +
      `累计获赞 ${totalLikes} 次、${totalUv} 位访客看过。`, 150),
    keywords: [shown, `${shown}的作品`, '创作者', '作品集'].join(','),
    canonical: pageUrl,
    image: list[0] ? seo.absolute(base, list[0].image) : '',
    type: 'profile',
    noindex: list.length < 2 ? 'follow' : false, // 只有 1 件作品的作者页是薄内容，不单独收录
    jsonLd: [{
      '@context': 'https://schema.org',
      '@type': 'ProfilePage',
      url: pageUrl,
      name: `${shown} 的作品`,
      isPartOf: { '@type': 'WebSite', name: seo.SITE_NAME, url: base + '/' },
      mainEntity: {
        '@type': 'Person',
        name: shown,
        description: `${shown} 在 ${seo.SITE_NAME} 的创作者主页`,
        url: pageUrl,
        interactionStatistic: [
          // 获赞 + 关注者（2026-11-15）：两个计数器，搜索引擎读懂「这个人有人看」
          { '@type': 'InteractionCounter', interactionType: { '@type': 'LikeAction' }, userInteractionCount: totalLikes },
          { '@type': 'InteractionCounter', interactionType: { '@type': 'FollowAction' }, userInteractionCount: followerN }
        ]
      }
    }, seo.breadcrumbLd(base, [{ name: '首页', href: '/' }, { name: shown }])]
  });

  // 皮肤类名直出：清空（空串）时不能拼出 hs- 这种空类，只留 .author-hero-band 的紫渐变底（2026-12-08）
  const ssrHeroSkin = heroSkinOf(refUser);
  const block = `<div id="seoContent" class="seo-wrap">
  ${seo.breadcrumbHtml(base, [{ name: '首页', href: '/' }, { name: shown }])}
  <div class="author-hero">
    <div class="author-hero-band band-skin${ssrHeroSkin ? ' hs-' + ssrHeroSkin : ''}" aria-hidden="true"><i class="bs-m bs-m1"></i><i class="bs-m bs-m2"></i></div>
    <div class="author-hero-main">
      <div class="author-avatar">${seo.esc(shown.slice(0, 1).toUpperCase())}</div>
      <div class="author-info">
        <h1>@${seo.esc(shown)}</h1>
        <div class="author-badges">
          ${(() => { const c = certOfUser(name);
            // 圆章图案按关键词认（和 frontend/app.js 的 tagBadgeKind 同一套）：
            // github → 章鱼猫、体验官 → 拇指、奖/赛/榜/名次 → 奖牌、元老 → 皇冠、其余 → 金星
            const badgeKind = t => /github/i.test(t) ? 'gh'
              : /体验官/.test(t) ? 'thumb'
              : /奖|赛|冠军|榜|第[\d一二三四五六七八九十]+名/.test(t) ? 'cup'
              : /元老|创始/.test(t) ? 'crown'
              : 'star';
            return userTagsOf(name).map(t => t === CERT_TAG
            ? `<span class="author-tag cert" title="${seo.esc(certTipOf(c))}"><svg class="cert-shield" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1l2 2h3v3l2 2-2 2v3h-3l-2 2-2-2H3v-3L1 8l2-2V3h3l2-2z" fill="#fff"/><path d="M5.2 8.2l2 2 3.6-4" stroke="#185FA5" stroke-width="1.8" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>${seo.esc(t)}</span>`
            : `<span class="author-tag${badgeKind(t) === 'gh' ? ' gh' : ''}" data-ti="${badgeKind(t)}" aria-label="${seo.esc(t)}" title="${seo.esc(t)}">${seo.esc(t)}</span>`).join(''); })()}
          ${journalRankHtml}
        </div>
        <p class="author-meta">
          ${since ? `<span class="am-item">${new Date(since).getFullYear()} 年 ${new Date(since).getMonth() + 1} 月入驻</span>` : ''}
          ${catList.length ? `<span class="am-item">常做 ${seo.esc(catList.map(c => c.name).join(' / '))}</span>` : ''}
          ${followerN ? `<span class="am-item">${followerN} 人关注</span>` : ''}
        </p>
        ${profileBio ? `<p class="author-bio">${seo.esc(profileBio)}</p>` : ''}
        ${profileLinks.length ? `<p class="author-links">${profileLinks.map(l =>
          `<a class="al-link" href="${seo.esc(l.url)}" target="_blank" rel="nofollow noopener noreferrer">${seo.esc(l.label)}</a>`
        ).join('')}</p>` : ''}
      </div>
    </div>
    <!-- 五格顺序与 SPA 的 AUTHOR_STAT_CELLS 一致（11-16 重排；「点亮人数」格 2026-12-04 随送灯火下线撤）：作品 / 粉丝 / 获赞 / 被收藏 / 访客。
         评论换成粉丝数（followers），排第二；访客只是流量，挪到最后。
         第二格标签写「粉丝」不写「关注」（11-17 站长点名）：「关注」在这个页面是动作（关注按钮），
         统计格说的是人，写「关注 0」容易被读成「我关注了 0 个人」。两处标签必须同字，别只改一边 -->
    <div class="author-stat-grid">
      <div class="as-cell"><span class="as-ico">${Icons.icon('edit', 15)}</span><b class="as-val">${list.length}</b><span class="as-label">作品</span></div>
      <div class="as-cell" title="有多少人关注了这位作者；关注后他发新作品会在站内消息里提醒你"><span class="as-ico">${Icons.icon('person', 15)}</span><b class="as-val">${followerN}</b><span class="as-label">粉丝</span></div>
      <div class="as-cell"><span class="as-ico">${Icons.icon('heart', 15)}</span><b class="as-val">${totalLikes}</b><span class="as-label">获赞</span></div>
      <div class="as-cell"><span class="as-ico">${Icons.icon('fav', 15)}</span><b class="as-val">${totalFavs}</b><span class="as-label">被收藏</span></div>
      <div class="as-cell" title="各作品访客合计：同一人看多件会重复计入"><span class="as-ico">${Icons.icon('eye', 15)}</span><b class="as-val">${totalUv}</b><span class="as-label">访客</span></div>
    </div>
  </div>
  <div class="gallery">${profileHidden
    ? `<div class="empty"><p>这位作者暂时把作品收起来了，这一页只公开档案——想找 TA 的作品，可以在首页、榜单里搜作者名。</p></div>`
    : (withAuthorNames(list).map(w => seo.cardHtml(w)).join('') || '<div class="empty"><p>该作者还没有公开作品</p></div>')}</div>
  <div class="author-join">
    <div class="aj-copy">
      <b>也想拥有一页这样的创作者主页？</b>
      <p>在造梦橱窗免费投稿：注册并完成一次手机号核验后提交即可上线；作品自动拥有创作者主页，勋章、灯火、星梦榜为你的创作做见证。</p>
    </div>
    <div class="aj-actions"><a class="aj-link" href="/howto">查看投稿指南 →</a></div>
  </div>
</div>`;
  sendHtml(res, shell(headHtml, '', block)); // 同构：真人与爬虫共用一份 SSR，区块落在 #homeView 内，切视图时自动隐藏
});

// 发现页首屏直出：只把前 24 件作品 + 分类写进 #dm-boot，其余由前端按需补齐。
// 省掉进来时的 /api/works?pageSize=all&disc=1 与 /api/categories 两次往返（原来这两趟回来前
// 一直挂着「正在点亮橱窗」的点灯动画）。口径必须和那两个接口逐字一致：
//   · 作品池 = publicWorks(req)（已按当前访客过滤拉黑）→ 摘 discHide → 默认排序 + 屏蔽降权
//   · 每条走 publicWork(w, user)，带 liked/faved/lampLocked/owned 等当前访客态
//   · 分类 = /api/categories 同源的 orderedCategories()
// 因为带用户态，这份 HTML 只能 private（见 sendHtml 第四参），且 SW 不能缓存（见 sw.js）。
// 发现页侧栏专区计数（2026-11-30）：首屏只直出 24 件，完整作品池要等玩家点筛选/加载才补齐，
// 原来侧栏数字要等池子到齐才显示「—」。这里按同一份已过滤列表直接数好，随 #dm-boot 下发，
// 口径与前端 zoneTypeOk 一致：apps.apple.com 官方商店 / 非商店 iOS / 开源 / 平台名包含。
// 海外专区（2026-12-02）：后台作品表单勾「海外站标记」后存 w.overseas，这里只数字段，不做关键词推断。
function discZoneCountsOf(list) {
  const appleHost = u => {
    try {
      const h = new URL(/^https?:\/\//i.test(String(u || '')) ? u : 'https://' + u)
        .hostname.toLowerCase().replace(/^www\./, '');
      return h === 'apps.apple.com' || h.endsWith('.apps.apple.com');
    } catch { return false; }
  };
  const counts = {
    appstore: 0, 'ios-notstore': 0, oss: 0, overseas: 0,
    '小程序': 0, Windows: 0, Android: 0, macOS: 0, Web: 0
  };
  for (const w of list) {
    const ts = typesOf(w);
    const iosLink = (w.links && w.links['iOS']) || (!w.links && w.link) || '';
    if (ts.includes('iOS') && appleHost(iosLink)) counts.appstore++;
    else if (ts.includes('iOS')) counts['ios-notstore']++;
    if (w.openSource === true) counts.oss++;
    if (w.overseas === true) counts.overseas++;
    ['小程序', 'Windows', 'Android', 'macOS', 'Web'].forEach(t => {
      if (ts.includes(t)) counts[t]++;
    });
  }
  return counts;
}

// 分类计数同理：侧栏「分类」原先也要等全量池才显示数字，首屏直接按同一份列表数好。
function discCatCountsOf(list) {
  const counts = {};
  for (const w of list) {
    const arr = catsOf(w);
    (arr.length ? arr : (w.category ? [w.category] : [])).forEach(c => {
      counts[c] = (counts[c] || 0) + 1;
    });
  }
  return counts;
}

// 2026-12-24 站长：专区页（/discover、/find）卡片也要贴「打开过」与榜单名次，
// 与首页「随便逛逛」同口径：名次走 wanderRankMap（公开数据，可随首屏一起缓存），
// 「打开过」走 work-visits 按人账（个人化，只由 no-store 接口下发，绝不混进可缓存的首屏）。
function discPersonKey(req, user) {
  const devId = /^[A-Za-z0-9_-]{6,64}$/.test(String(req.query.deviceId || '')) ? String(req.query.deviceId) : '';
  const vid = /^[A-Za-z0-9_-]{8,40}$/.test(String(req.query.vid || '')) ? String(req.query.vid) : '';
  return (user && user.id) ? 'u:' + user.id : (devId ? 'd:' + devId : (vid ? 'v:' + vid : ''));
}
function discAttachRank(p, w) {
  const rb = wanderRankMap().get(w.id);
  if (rb) { p.rankKind = rb.kind; p.rankNo = rb.n; }
  return p;
}

function discoverBoot(req) {
  const user = currentUser(req);
  let list = publicWorks(req);
  list = list.filter(w => w.discHide !== true);
  // 与 /api/works 无 sort 参数时的默认分支一致：最后更新时间降序 + 置顶优先
  list.sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt)
    || new Date(b.createdAt) - new Date(a.createdAt));
  list.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0));
  list = applyBlockShift(list, blockShiftMap(list.map(w => w.id)));
  const works = list.slice(0, 24);
  return {
    data: {
      works: works.map(w => discAttachRank(publicWork(w, user), w)),
      cats: orderedCategories(),
      total: list.length,
      zoneCounts: discZoneCountsOf(list),
      catCounts: discCatCountsOf(list),
      hasMore: list.length > works.length,
      personalized: !!user
    },
    html: works.map(w => seo.cardHtml(publicWork(w, user))).join('')
  };
}

// 发现页按需筛选/分页接口（2026-12-22）：起因是用户反馈「筛选时接口加载太慢」——
// 原来前端点一次分类/专区/搜索就拉 /api/works?pageSize=all&disc=1（4.5MB JSON、gzip 1.2MB、2.3~2.6s，
// 弱网/并发更久），只为在浏览器里本地筛 48 件。这里把筛选与排序搬到服务端，按页返回 48 件（~76KB、0.3s）。
// 口径必须与 05-pages.js 原 discPcFiltered / fairMix / preferOverseas / zoneTypeOk 逐项一致：
//   · 基础列表 = 原前端拉的 /api/works?pageSize=all&disc=1 同一份（publicWorks → discHide →
//     createdAt 降序 + 置顶优先 + 屏蔽降权；注意不是 /discover 首屏直出的 updatedAt 顺序）
//   · cat = catsOf(w) 或 category 命中；type 哨兵 appstore / ios-notstore / oss / overseas 走各自判定
//   · q = 原侧栏快筛口径（title/titleTag/category/authorName 子串，不区分大小写；英文模式补 titleEn）
//   · sort = fair（访客+当天的档位轮转）/ hot（views）/ like（likes）/ latest（createdAt）
//   · 海外优先只在英文模式且 q 为空时生效；计数仍由首屏直出的 zoneCounts/catCounts 负责，这里不下发
function discAppleHost(u) {
  try {
    const h = new URL(/^https?:\/\//i.test(String(u || '')) ? u : 'https://' + u)
      .hostname.toLowerCase().replace(/^www\./, '');
    return h === 'apps.apple.com' || h.endsWith('.apps.apple.com');
  } catch { return false; }
}
function discFairHash(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}
function discFairMix(arr, seed) {
  if (arr.length < 4) return arr.slice();
  const byTime = arr.slice().sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  const K = Math.max(2, Math.min(5, Math.ceil(byTime.length / 4)));
  const tiers = [];
  for (let i = 0; i < K; i++) tiers.push([]);
  byTime.forEach((w, i) => tiers[Math.min(K - 1, Math.floor(i * K / byTime.length))].push(w));
  tiers.forEach(t => t.sort((a, b) => discFairHash(seed + a.id) - discFairHash(seed + b.id)));
  const out = [byTime[0]];
  const lead = tiers[0].indexOf(byTime[0]);
  if (lead >= 0) tiers[0].splice(lead, 1);
  for (let i = 0; out.length < byTime.length; i++) {
    for (let k = 0; k < K; k++) if (tiers[k][i]) out.push(tiers[k][i]);
  }
  return out;
}
app.get('/api/discover/query', (req, res) => {
  const user = currentUser(req);
  let list = publicWorks(req);
  list = list.filter(w => w.discHide !== true);
  list.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  list.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0));
  list = applyBlockShift(list, blockShiftMap(list.map(w => w.id)));

  const cat = String(req.query.cat || '').trim();
  const type = String(req.query.type || '').trim();
  const q = String(req.query.q || '').trim().toLowerCase();
  const sort = String(req.query.sort || 'fair');
  const page = Math.max(1, parseInt(req.query.page) || 1);
  const pageSize = Math.min(96, Math.max(1, parseInt(req.query.pageSize) || 48));

  if (cat) list = list.filter(w => catsOf(w).includes(cat) || w.category === cat);
  if (type) {
    if (type === 'appstore') list = list.filter(w => typesOf(w).includes('iOS') && discAppleHost((w.links && w.links['iOS']) || (!w.links && w.link) || ''));
    else if (type === 'ios-notstore') list = list.filter(w => typesOf(w).includes('iOS') && !discAppleHost((w.links && w.links['iOS']) || (!w.links && w.link) || ''));
    else if (type === 'oss') list = list.filter(w => w.openSource === true);
    else if (type === 'overseas') list = list.filter(w => w.overseas === true);
    else list = list.filter(w => typesOf(w).includes(type));
  }
  if (q) {
    const en = isEnNow();
    list = list.filter(w => ((w.title || '') + ' ' + (w.titleTag || '') + ' ' + (w.category || '') + ' ' +
      (w.authorName || w.author || '') + (en ? ' ' + (w.titleEn || '') : '')).toLowerCase().includes(q));
  }

  if (sort === 'fair') {
    const d = new Date();
    const seed = String(req.query.vid || '') + '|' + d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
    list = discFairMix(list, seed);
  } else if (sort === 'hot') list.sort((a, b) => (b.views || 0) - (a.views || 0));
  else if (sort === 'like') list.sort((a, b) => (b.likes || 0) - (a.likes || 0));
  else list.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

  if (!q && isEnNow()) {
    const head = [], tail = [];
    for (const w of list) (w.overseas === true ? head : tail).push(w);
    list = head.concat(tail);
  }
  const total = list.length;
  const items = list.slice((page - 1) * pageSize, page * pageSize).map(w => discAttachRank(publicWork(w, user), w));
  res.json({ items, total, page, pageSize, hasMore: page * pageSize < total });
});

// 专区页「打开过」标记：只回这个人真点开过的作品 id（wanderSawWork 与首页随便逛逛同源，
// 尊重「连标记一起清」的 mkClearAt），响应极小且 private no-store，不污染首屏共享缓存。
app.get('/api/discover/revisited', (req, res) => {
  const user = currentUser(req);
  const key = discPersonKey(req, user);
  const ids = key ? Object.keys(workVisits).filter(id => wanderSawWork(key, id)) : [];
  res.setHeader('Cache-Control', 'private, no-store');
  res.json({ ids });
});

// 专题墙（/topics，2026-12-21 从 /find 改名；12-22 对外用词统一为「专题」）：SPA 自己渲染，服务端只出壳；暂不收录（noindex）
// 专题主页（/topic/:slug，2026-12-20）：专题墙点进来的落地页，SPA 自己渲染，服务端只出壳（不参与收录）。
app.get('/topic/:slug', (req, res) => {
  const base = seo.baseUrl(req);
  const headHtml = seo.head({
    title: `合集 - ${seo.SITE_NAME}`,
    description: '按合集逛造梦橱窗收录的独立开发作品，可按最热 / 最新排序。',
    canonical: base + '/topics',
    noindex: true
  });
  sendHtml(res, shell(headHtml, ''));
});

app.get('/topics', (req, res) => {
  const base = seo.baseUrl(req);
  const headHtml = seo.head({
    title: `合集 - ${seo.SITE_NAME}`,
    description: '按合集逛作品：每份合集是一批挑过的独立开发作品，合集按热度排序，点进去看完整清单。',
    canonical: base + '/topics',
    noindex: true
  });
  sendHtml(res, shell(headHtml, ''));
});

// 两个页面并存（2026-12-24 站长定）：
//   /discover = 恢复 12-24 改版前的老发现页（左分类侧栏 + 右网格），标题/描述/canonical 沿用老页；
//   /find     = 12-24 重设计的新逛页（今日橱窗 + 门卡 + 货架），canonical 指自己。
// 各自不重定向、不互相 canonical；SPA 自己渲染，服务端出壳 + 首屏直出（boot.discoverHtml）。
// 旧 /find 在 12-21～12-23 曾 301 到 /topics（旧「发现刊」），12-24 起这个地址归逛逛页用。
function findPage(req, res) {
  const base = seo.baseUrl(req);
  const isFind = req.path !== '/discover';
  const headHtml = seo.head(isFind ? {
    title: `逛一逛 - 按平台和分类逛独立开发作品 - ${seo.SITE_NAME}`,
    description: '按平台和用途逛造梦橱窗收录的独立开发作品：网页、App Store、小程序、开源、海外……也能按分类随便翻；今日橱窗、专区货架和手气不错，顺手点开就能体验。',
    canonical: base + '/find'
  } : {
    title: `发现 - 按平台浏览作品：小程序、Android、iOS、Web - ${seo.SITE_NAME}`,
    description: '按平台浏览造梦橱窗收录的独立开发作品：微信小程序、Android、iOS、Web 网页应用、桌面客户端与机器人各一个专栏。查看作者说明、截图与体验入口，也欢迎免费投稿。',
    canonical: base + '/discover'
  });
  let boot = null;
  let personalized = false;
  try {
    const payload = discoverBoot(req);
    personalized = payload.data.personalized;
    boot = {
      json: bootJsonOf({ discover: payload.data }),
      discoverHtml: payload.html,
      findMode: isFind
    };
  } catch (e) {
    console.warn('[discover-boot] 首屏直出失败，回落前端取数:', e.message);
    boot = null;
  }
  res.setHeader('Vary', 'Cookie');
  const cache = personalized
    ? 'private, no-store'
    : 'public, max-age=0, s-maxage=60, stale-while-revalidate=300';
  sendHtml(res, shell(headHtml, '', '', boot), 200, cache);
}
app.get('/find', findPage);
app.get('/discover', findPage);

// 我的（移动端 Tab）：个人中心聚合页，登录态相关，不收录
app.get('/me', (req, res) => {
  const base = seo.baseUrl(req);
  const headHtml = seo.head({
    title: `我的 - ${seo.SITE_NAME}`,
    description: '我的收藏、我的作品、每日签到与账号设置。',
    canonical: base + '/me',
    noindex: true
  });
  sendHtml(res, shell(headHtml, ''));
});

// 任务中心（/tasks）：引导绑定 / 完善账号，账号类任务状态与灯火额度都由 /api/tasks 现算。
// 登录态内容（未登录会弹登录），和 /me、/favs 一样只发 SEO 头 + 空壳，不收录。
app.get('/tasks', (req, res) => {
  const base = seo.baseUrl(req);
  const headHtml = seo.head({
    title: `任务中心 - ${seo.SITE_NAME}`,
    description: '绑定 GitHub、微信或完善账号，一次性领灯火。',
    canonical: base + '/tasks',
    noindex: true
  });
  sendHtml(res, shell(headHtml, ''));
});

// 发布产品（独立路由 /publish，2026-11-30）：站内所有「提交作品」入口都进这里，
// 表单复用 #uploadModal 那一份 DOM，只是由 app.js 摘掉遮罩按整页摆；登录态相关，不收录。
app.get('/publish', (req, res) => {
  const base = seo.baseUrl(req);
  const headHtml = seo.head({
    title: `发布产品 - ${seo.SITE_NAME}`,
    description: '把你的网站、小程序或应用发布到造梦橱窗：上传封面、写清一句话介绍，提交后即可被更多人发现。',
    canonical: base + '/publish',
    noindex: true
  });
  sendHtml(res, shell(headHtml, ''));
});

// 我的作品（独立页面 /my-works）：登录态内容，SPA 拉作者接口渲染紧凑列表，不收录
app.get('/my-works', (req, res) => {
  const base = seo.baseUrl(req);
  const headHtml = seo.head({
    title: `我的作品 - ${seo.SITE_NAME}`,
    description: '查看你已收录的作品，按最新发布排列。',
    canonical: base + '/my-works',
    noindex: true
  });
  sendHtml(res, shell(headHtml, ''));
});

// 我的收藏（独立页面 /favs）：登录态内容，SPA 自己渲染列表，不收录
app.get('/favs', (req, res) => {
  const base = seo.baseUrl(req);
  const headHtml = seo.head({
    title: `我的收藏 - ${seo.SITE_NAME}`,
    description: '查看你收藏的作品：收藏跟着账号走，换设备也不会丢。',
    canonical: base + '/favs',
    noindex: true
  });
  sendHtml(res, shell(headHtml, ''));
});

// 我的点赞（独立页面 /likes）：登录态内容，SPA 自己渲染列表，不收录
app.get('/likes', (req, res) => {
  const base = seo.baseUrl(req);
  const headHtml = seo.head({
    title: `我的点赞 - ${seo.SITE_NAME}`,
    description: '查看你点赞过的作品：点赞存在账号里，换设备也在。',
    canonical: base + '/likes',
    noindex: true
  });
  sendHtml(res, shell(headHtml, ''));
});

// 我关注的创作者（独立页面 /following）：登录态内容，SPA 自己渲染列表，不收录。
// 和 /favs、/likes 一样只发一个 SEO 头 + 空壳：列表数据要登录才有，爬虫看不到东西。
app.get('/following', (req, res) => {
  const base = seo.baseUrl(req);
  const headHtml = seo.head({
    title: `我关注的创作者 - ${seo.SITE_NAME}`,
    description: '你关注的创作者：他们发新作品时站内消息会提醒你。',
    canonical: base + '/following',
    noindex: true
  });
  sendHtml(res, shell(headHtml, ''));
});

// 标签广场 /tags：全站标签聚合页，可索引（作品链接多，是给访客顺着逛的入口）
app.get('/tags', (req, res) => {
  const base = seo.baseUrl(req);
  const all = tagAggregate();
  const stats = all.slice(0, 120);
  const headHtml = seo.head({
    title: `标签广场 - 按题材发现作品 - ${seo.SITE_NAME}`,
    description: `按标签逛作品：${stats.slice(0, 8).map(t => t.name).join('、')} 等题材。关注喜欢的标签，上新时站内消息提醒你。`,
    canonical: base + '/tags',
    keywords: ['标签', '题材'].concat(stats.slice(0, 12).map(t => t.name)).join(',')
  });
  const block = `<div id="seoContent" class="seo-wrap">
  <div class="page-head"><h1>标签广场</h1><p>按题材发现作品；关注喜欢的标签，上新时站内消息提醒你</p></div>
  <div class="taglist-seo">${stats.map(t => `<a href="/tag/${encodeURIComponent(t.key)}">${escapeHtmlAttr(t.name)} <span>${t.count}</span></a>`).join('')}</div>
</div>`;
  sendHtml(res, shell(headHtml, block));
});
// 单个标签独立页 /tag/:key：可索引（列表页，作品链接顺着抓）；作品太少的薄页不收录。
app.get('/tag/:key', (req, res) => {
  const base = seo.baseUrl(req);
  // 2026-12-10：按归一后的 key 查（/tag/ai 与 /tag/人工智能 是同一个页面），
  // 作品列表用 worksUnderTag，和 /api/tags/:key/works 口径一致。
  // 仍然直接按关键词算、不依赖广场聚合结果：待审 / 被广场挡掉的标签虽然不在广场展示，
  // 但作品页和搜索里这个词还在，顺着老链接进来的人不能看到空页（2026-12-09）。
  const key = tagKeyOf(req.params.key);
  const all = tagAggregate();
  const hit = all.find(t => t.key === key);
  const list = worksUnderTag(publicWorks(req), key);
  list.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  const name = hit ? hit.name : ((tagPending[key] && tagPending[key].name) || (tagMeta.renames[key]) || key);
  const headHtml = seo.head({
    title: `${name} 作品 - 标签广场 - ${seo.SITE_NAME}`,
    description: `标签「${name}」下的作品，共 ${list.length} 件：${list.slice(0, 6).map(w => w.title).join('、')}。`,
    canonical: base + '/tag/' + encodeURIComponent(key),
    noindex: list.length < 2 ? 'follow' : false
  });
  const block = `<div id="seoContent" class="seo-wrap">
  <div class="page-head"><h1>标签：${escapeHtmlAttr(name)}</h1><p>共 ${list.length} 件作品，关注后上新会站内提醒你</p></div>
  <div class="taglist-seo">${list.slice(0, 60).map(w => `<a href="/w/${encodeURIComponent(w.id)}">${escapeHtmlAttr(w.title)}</a>`).join('')}</div>
</div>`;
  sendHtml(res, shell(headHtml, block));
});

// 榜单页
app.get('/rank', (req, res) => {
  const base = seo.baseUrl(req);
  const by = Object.prototype.hasOwnProperty.call(RANK_BY, req.query.by) ? req.query.by : 'hot';
  const BY_TEXT = { hot: '综合热度', likes: '点赞', favs: '收藏', pv: '访问次数', uv: '访问人数' };
  const list = enList(visibleWorks()).slice()
    .sort((a, b) => RANK_BY[by](a, b))
    .slice(0, 20);
  const tabCls = k => (k === by ? 'rank-tab active' : 'rank-tab');
  const tabHref = k => (k === 'hot' ? '/rank' : '/rank?by=' + k);

  const headHtml = seo.head({
    title: `作品榜单 - 热门网站、小程序与 App 排行 - ${seo.SITE_NAME}`,
    description: truncateText(
      `作品集热门榜单：按综合热度、点赞、收藏、访问量等维度排序，实时更新最受欢迎的网站、小程序、桌面客户端与机器人作品；排名由真实访客的浏览和互动决定，不卖排名、不收上榜费。`, 150),
    keywords: '作品榜单,热门工具,排行榜,小程序排行,网站排行,点赞榜,收藏榜,PV榜,UV榜',
    canonical: base + '/rank',
    image: list[0] ? seo.absolute(base, list[0].image) : '',
    jsonLd: [
      seo.breadcrumbLd(base, [{ name: '首页', href: '/' }, { name: '作品榜单' }]),
      {
        '@context': 'https://schema.org',
        '@type': 'ItemList',
        name: `作品榜单（${BY_TEXT[by]}）`,
        url: base + '/rank',
        itemListOrder: 'https://schema.org/ItemListOrderDescending',
        numberOfItems: list.length,
        itemListElement: list.map((w, i) => ({
          '@type': 'ListItem',
          position: i + 1,
          url: base + '/w/' + w.id,
          name: w.title
        }))
      }
    ]
  });

  const block = `<div id="seoContent" class="seo-wrap">
  ${seo.breadcrumbHtml(base, [{ name: '首页', href: '/' }, { name: '作品榜单' }])}
  <div class="page-head">
    <h1><span class="ico">${Icons.ICONS.rank}</span> 作品榜单</h1>
    <p>当前按${BY_TEXT[by]}排序，展示最受欢迎的作品</p>
  </div>
  <div class="rank-tabs">
    <a class="${tabCls('hot')}" href="${tabHref('hot')}">综合</a>
    <a class="${tabCls('likes')}" href="${tabHref('likes')}">按点赞</a>
    <a class="${tabCls('favs')}" href="${tabHref('favs')}">按收藏</a>
    <a class="${tabCls('pv')}" href="${tabHref('pv')}">按访问次数</a>
    <a class="${tabCls('uv')}" href="${tabHref('uv')}">按访问人数</a>
  </div>
  <ol class="seo-rank">
    ${list.map((w, i) => {
      const cc = countComments(w.id); // 有讨论才露出来：评论为 0 的作品保持原来的干净行
      // 灯火数 2026-12-04 起不再露出（送灯火下线，综合分也不再计灯火）
      return `<li>
      <span class="rank-no">${i + 1}</span>
      <a href="/w/${seo.esc(w.id)}"><img src="${seo.esc(w.thumb || w.image)}" alt="${seo.esc(w.title)}" loading="lazy" /></a>
      <div class="rank-main">
        <a class="rank-title" href="/w/${seo.esc(w.id)}">${seo.esc(w.title)}</a>
        <div class="rank-meta">${typesOf(w).map(t => `${seo.svgIco(seo.TYPE_SVG[t] || 'other')} ${seo.esc(t)}`).join(' · ')} · @${seo.esc(w.author)} · ${seo.esc(w.category || '')}</div>
      </div>
      <div class="rank-score">${seo.svgIco('heart')} ${w.likes || 0} · ${seo.svgIco('star')} ${w.favs || 0}<br><span>${seo.svgIco('eye')} ${w.views || 0}</span>${cc ? `<br><span>${seo.svgIco('chat')} ${cc}</span>` : ''}</div>
    </li>`;
    }).join('') || '<li class="empty"><p>暂无上榜作品</p></li>'}
  </ol>
  <p class="seo-more"><a class="btn-ghost" href="/">← 返回首页</a></p>
</div>`;
  sendHtml(res, shell(headHtml, '', block)); // 同构：真人与爬虫共用一份 SSR，区块落在 #homeView 内，切视图时自动隐藏
});

// ---------- 2026-12-17 新增落地页：榜单细分、作品对比、上新、年度盘点 ----------
// 榜单类型落地页（/rank/<slug>）：把原先只能靠下拉筛选的形态维度拆成可收藏、可被收录的独立地址。
// 与前端 app-src/05-pages.js 的 RANK_TYPE_SLUG_TO_TYPE 一一对应，改一处必须同步另一处。
const RANK_TYPE_LANDINGS = {
  web: { type: 'Web', label: '网页作品' },
  mini: { type: '小程序', label: '小程序' },
  ios: { type: 'iOS', label: 'iOS 应用' },
  android: { type: 'Android', label: '安卓应用' },
  macos: { type: 'macOS', label: 'Mac 应用' },
  windows: { type: 'Windows', label: 'Windows 软件' },
  linux: { type: 'Linux', label: 'Linux 软件' },
  plugin: { type: '浏览器插件', label: '浏览器插件' },
  bot: { type: '机器人', label: '机器人' },
  api: { type: 'API', label: 'API 工具' }
};
// 榜单 SSR 排行行的统一拼法：与 /rank 的 ol.seo-rank 同款结构，省得多写一套样式
function rankSeoRowsHtml(list) {
  return list.map((w, i) => `<li>
      <span class="rank-no">${i + 1}</span>
      <a href="/w/${seo.esc(w.id)}"><img src="${seo.esc(w.thumb || w.image)}" alt="${seo.esc(w.title)}" loading="lazy" /></a>
      <div class="rank-main">
        <a class="rank-title" href="/w/${seo.esc(w.id)}">${seo.esc(w.title)}</a>
        <div class="rank-meta">${typesOf(w).map(t => `${seo.svgIco(seo.TYPE_SVG[t] || 'other')} ${seo.esc(t)}`).join(' · ')} · @${seo.esc(w.author)}${w.category ? ' · ' + seo.esc(w.category) : ''}</div>
      </div>
      <div class="rank-score">${seo.svgIco('heart')} ${w.likes || 0} · ${seo.svgIco('star')} ${w.favs || 0}<br><span>${seo.svgIco('eye')} ${w.views || 0}</span></div>
    </li>`).join('');
}
// 场景作品榜（/rank/scene/:key）：全站 13 个统一场景各出一页，纯 SSR 静态页（同 /tag/:key 口径），
// SPA 只藏首页、露出 #seoContent，不额外渲染视图（见 05-pages.js isRankScenePage）。
app.get('/rank/scene/:key', (req, res) => {
  const base = seo.baseUrl(req);
  const scenes = loadScenes();
  const key = String(req.params.key || '').trim();
  const sc = scenes.find(s => s.key === key);
  if (!sc) return res.status(404).send('场景不存在');
  const list = publicWorks(req)
    .filter(w => !w.crypto && effectiveSceneKeysOf(w, scenes).includes(key))
    .sort((a, b) => score(b) - score(a) || new Date(b.createdAt || 0) - new Date(a.createdAt || 0))
    .slice(0, 40);
  const crumb = [{ name: '首页', href: '/' }, { name: '作品榜单', href: '/rank' }, { name: sc.name + '作品榜' }];
  const headHtml = seo.head({
    title: `${sc.name}作品榜 - 场景热门作品排行 - ${seo.SITE_NAME}`,
    description: truncateText(`「${sc.name}」场景下的作品榜单，共 ${list.length} 件：${list.slice(0, 6).map(w => w.title).join('、')}。${sc.desc || ''}按综合热度排序，实时更新。`, 150),
    canonical: base + '/rank/scene/' + encodeURIComponent(key),
    jsonLd: [seo.breadcrumbLd(base, crumb)]
  });
  const block = `<div id="seoContent" class="seo-wrap">
  ${seo.breadcrumbHtml(base, crumb)}
  <div class="page-head">
    <h1>${escapeHtmlAttr(sc.name)} 作品榜</h1>
    <p>${escapeHtmlAttr(sc.desc || '按场景逛作品')} · 共 ${list.length} 件，按综合热度排序</p>
  </div>
  <ol class="seo-rank">
    ${rankSeoRowsHtml(list) || '<li class="empty"><p>这个场景暂时还没有作品</p></li>'}
  </ol>
  <p class="seo-more"><a class="btn-ghost" href="/rank">去看完整榜单 →</a> <a class="btn-ghost" href="/">← 返回首页</a></p>
</div>`;
  sendHtml(res, shell(headHtml, block));
});
// 榜单类型落地页（/rank/web 等）：SSR 给爬虫一份该类型的综合热度排行；SPA 接管后进 rankView 并预选类型
app.get('/rank/:seg', (req, res) => {
  const seg = String(req.params.seg || '').toLowerCase();
  const hit = RANK_TYPE_LANDINGS[seg];
  if (!hit) return res.status(404).send('榜单不存在');
  const base = seo.baseUrl(req);
  const type = hit.type;
  const all = publicWorks(req).filter(w => !w.crypto && typesOf(w).includes(type));
  const total = all.length;
  const list = all.slice().sort((a, b) => score(b) - score(a) || new Date(b.createdAt || 0) - new Date(a.createdAt || 0)).slice(0, 20);
  const crumb = [{ name: '首页', href: '/' }, { name: '作品榜单', href: '/rank' }, { name: hit.label + '榜单' }];
  const headHtml = seo.head({
    title: `${hit.label}榜单 - 热门${type}作品排行 - ${seo.SITE_NAME}`,
    description: truncateText(`造梦橱窗收录的${hit.label}榜单，共 ${total} 件：${list.slice(0, 6).map(w => w.title).join('、')}。按点赞、收藏、评论与访问综合热度实时排序，不卖排名。`, 150),
    keywords: `${hit.label},${type}榜单,${type}作品排行,独立开发者,造梦橱窗`,
    canonical: base + '/rank/' + seg,
    jsonLd: [
      seo.breadcrumbLd(base, crumb),
      {
        '@context': 'https://schema.org',
        '@type': 'ItemList',
        name: `${hit.label}榜单`,
        url: base + '/rank/' + seg,
        itemListOrder: 'https://schema.org/ItemListOrderDescending',
        numberOfItems: list.length,
        itemListElement: list.map((w, i) => ({ '@type': 'ListItem', position: i + 1, url: base + '/w/' + w.id, name: w.title }))
      }
    ]
  });
  const block = `<div id="seoContent" class="seo-wrap">
  ${seo.breadcrumbHtml(base, crumb)}
  <div class="page-head">
    <h1>${escapeHtmlAttr(hit.label)}榜单</h1>
    <p>共 ${total} 件${escapeHtmlAttr(hit.label)}，按综合热度排序；排名由真实访客的浏览和互动决定</p>
  </div>
  <ol class="seo-rank">
    ${rankSeoRowsHtml(list) || '<li class="empty"><p>这个类型暂时还没有作品</p></li>'}
  </ol>
  <p class="seo-more"><a class="btn-ghost" href="/rank">看全部作品榜单 →</a> <a class="btn-ghost" href="/">← 返回首页</a></p>
</div>`;
  sendHtml(res, shell(headHtml, '', block));
});
// 作品对比页（/compare）：工具页，内容跟着 ?ids= 变且空参数没有稳定内容，noindex 避免空页被收录
app.get('/compare', (req, res) => {
  const base = seo.baseUrl(req);
  const headHtml = seo.head({
    title: `作品对比 - 并排比较独立开发者作品 - ${seo.SITE_NAME}`,
    description: '把 2–3 件作品放在一起对比：形态、分类、收费、开源、适用场景、关键词与热度，一行一行摊开看，选起来更快。',
    canonical: base + '/compare',
    noindex: true
  });
  sendHtml(res, shell(headHtml, ''));
});
// 上新页（/new）：按 createdAt 倒序的新作品落地页，可收录；SSR 给一份最近列表，SPA 接管后按今天/7天/30天分组
app.get('/new', (req, res) => {
  const base = seo.baseUrl(req);
  const list = publicWorks(req).slice().sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  const recent = list.slice(0, 30);
  const crumb = [{ name: '首页', href: '/' }, { name: '今日上新' }];
  const headHtml = seo.head({
    title: `今日上新 - 最近收录的独立开发者作品 - ${seo.SITE_NAME}`,
    description: truncateText(`造梦橱窗最近上架的新作品：${recent.slice(0, 6).map(w => w.title).join('、')} 等，按上架时间倒序，每天更新。`, 150),
    keywords: '今日上新,最新收录,独立开发者作品,新产品,新上架',
    canonical: base + '/new',
    jsonLd: [seo.breadcrumbLd(base, crumb)]
  });
  const block = `<div id="seoContent" class="seo-wrap">
  ${seo.breadcrumbHtml(base, crumb)}
  <div class="page-head">
    <h1>今日上新</h1>
    <p>按上架时间倒序，最近收录的 ${recent.length} 件新作品</p>
  </div>
  <ol class="seo-rank">
    ${rankSeoRowsHtml(recent) || '<li class="empty"><p>最近还没有新作品上架</p></li>'}
  </ol>
  <p class="seo-more"><a class="btn-ghost" href="/">← 返回首页</a></p>
</div>`;
  sendHtml(res, shell(headHtml, '', block));
});
// 年度盘点页（/annual）：当年收录规模与人气回顾；SSR 给一份摘要 + TOP 20，SPA 接管后出完整图表
app.get('/annual', (req, res) => {
  const base = seo.baseUrl(req);
  const year = new Date().getFullYear();
  const list = publicWorks(req).filter(w => {
    const t = new Date(w.createdAt || 0);
    return !isNaN(t.getTime()) && t.getFullYear() === year;
  });
  const top = list.slice().sort((a, b) => score(b) - score(a) || new Date(b.createdAt || 0) - new Date(a.createdAt || 0)).slice(0, 20);
  const crumb = [{ name: '首页', href: '/' }, { name: `${year} 年度盘点` }];
  const headHtml = seo.head({
    title: `${year} 年度盘点 - 独立开发者作品年度回顾 - ${seo.SITE_NAME}`,
    description: truncateText(`${year} 年造梦橱窗年度盘点：共收录 ${list.length} 件独立开发者作品，回顾年度人气作品与类型、月份分布。`, 150),
    keywords: `${year}年度盘点,年度榜单,独立开发者,年度回顾,造梦橱窗`,
    canonical: base + '/annual',
    jsonLd: [seo.breadcrumbLd(base, crumb)]
  });
  const block = `<div id="seoContent" class="seo-wrap">
  ${seo.breadcrumbHtml(base, crumb)}
  <div class="page-head">
    <h1>${year} 年度盘点</h1>
    <p>这一年，独立创作者们在这里留下了 ${list.length} 件作品；下面是年度人气作品 TOP 20</p>
  </div>
  <ol class="seo-rank">
    ${rankSeoRowsHtml(top) || '<li class="empty"><p>这一年还没有收录作品</p></li>'}
  </ol>
  <p class="seo-more"><a class="btn-ghost" href="/">← 返回首页</a></p>
</div>`;
  sendHtml(res, shell(headHtml, '', block));
});

// 造梦酒馆：说出想要的作品，社区创作者来认领实现（服务端渲染，利于收录）
// 旧路由 /wish → 301 永久跳转 /bar，保留已收录 URL 与外链
app.get('/wish', (req, res) => res.redirect(301, '/bar'));
app.get('/bar', (req, res) => {
  const base = seo.baseUrl(req);
  const list = ideas.filter(i => !i.hidden).slice().sort((a, b) => {
    const d = (b.wants || 0) - (a.wants || 0);
    return d !== 0 ? d : new Date(b.createdAt) - new Date(a.createdAt);
  });
  const top = list.slice(0, 30);
  const doneCount = list.filter(i => i.status === 'done' || i.workId).length;
  const claimedCount = list.filter(i => i.status === 'claimed').length;
  // 热搜词只给爬虫做内链：带 zero（搜了没结果）的词过去是空页；种子词的「人数」是展示热度、
  // 站内也不一定有内容，同样不进 SEO 区块——这块只放真被搜过、且搜得到东西的词
  const hotSeo = hotSearches(10).items.filter(i => !i.zero && !i.seed).slice(0, 8);
  // 2026-12-03：写够 200 字且有人接话的长帖，给爬虫留一条顺着 /bar 走进详情的路。
  // 和 sitemap 共用 seoBarLongPosts()：地图里有的，聚合页必须有入口，不能只靠外链偶然发现。
  const longPosts = seoBarLongPosts().slice(0, 30);
  const desc = truncateText(
    `造梦酒馆：坐下随便聊两句——今天发现的好东西、踩到的坑、想问的问题都行；也可以说一句你想要但还没人做的工具，` +
    `社区里的创作者来接单实现。目前共有 ${list.length} 个想法，` +
    `其中 ${doneCount} 个已被实现、${claimedCount} 个正在做。最受期待的有 ${top.slice(0, 3).map(i => i.title).join('、')} 等。`, 150);

  const headHtml = seo.head({
    title: `造梦酒馆 - 随便聊两句，也说说你想要的作品 - ${seo.SITE_NAME}`,
    description: desc,
    keywords: '造梦酒馆,闲聊,独立开发者社区,许愿墙,想要的功能,求工具,需求征集,作品定制,社区共创',
    canonical: base + '/bar',
    type: 'website',
    jsonLd: [
      seo.breadcrumbLd(base, [{ name: '首页', href: '/' }, { name: '造梦酒馆' }]),
      {
        '@context': 'https://schema.org',
        '@type': 'ItemList',
        name: '造梦酒馆 · 大家想要的作品',
        url: base + '/bar',
        itemListOrder: 'https://schema.org/ItemListOrderDescending',
        numberOfItems: top.length,
        itemListElement: top.map((i, idx) => ({
          '@type': 'ListItem',
          position: idx + 1,
          name: i.title
        }))
      }
    ]
  });

  const block = `<div id="seoContent" class="seo-wrap">
  ${seo.breadcrumbHtml(base, [{ name: '首页', href: '/' }, { name: '造梦酒馆' }])}
  <div class="page-head">
    <h1><span class="ico">${Icons.ICONS.wish}</span> 造梦酒馆</h1>
    <p>坐下随便聊两句，或者说说你想要的作品——社区里的高手会来接；被认领、被实现的想法会挂上作品链接</p>
  </div>
  <p class="seo-wish-stat">共 ${list.length} 个想法 · 已被实现 ${doneCount} 个 · 正在做 ${claimedCount} 个 · 按「想要的人最多」排序</p>
  ${hotSeo.length ? `<p class="seo-wish-stat">大家最近在搜：${hotSeo.map(h => `<a href="/?q=${encodeURIComponent(h.w)}">${seo.esc(h.w)}</a>`).join(' · ')}</p>` : ''}
  <ol class="seo-rank seo-wish">
    ${top.map((i, idx) => `<li>
      <span class="rank-no">${idx + 1}</span>
      <div class="rank-main">
        <div class="rank-title">${seo.esc(i.title)}</div>
        <div class="rank-meta">
          ${seo.svgIco('fire')} ${i.wants || 0} 人想要 · @${seo.esc(i.author || '匿名')}
          ${i.category ? ' · ' + seo.esc(i.category) : ''}
          ${i.workId ? ` · ${seo.svgIco('check-circle')} 已实现` : (i.status === 'claimed' ? ` · ${seo.svgIco('claim')} 已被认领` : '')}
        </div>
      </div>
      ${i.workId ? `<a class="rank-score" href="/w/${seo.esc(i.workId)}">看作品 →</a>` : ''}
    </li>`).join('') || '<li class="empty"><p>还没有人开口，来做第一个吧</p></li>'}
  </ol>
  ${longPosts.length ? `<h2 style="font-size:18px;font-weight:600;margin:22px 0 12px">聊得深的长帖</h2>
  <ol class="seo-rank seo-wish">
    ${longPosts.map((p, idx) => {
      const text = truncateText(String(p.title || p.text || ''), 60);
      const likeN = barPostLikes(p).length;
      const replyN = barPostReplies(p).filter(r => !r.hidden).length;
      return `<li>
        <span class="rank-no">${idx + 1}</span>
        <div class="rank-main">
          <div class="rank-title"><a href="/bar/${encodeURIComponent(p.id)}">${seo.esc(text)}</a></div>
          <div class="rank-meta">@${seo.esc(displayNameOf(p.author || '匿名'))} · ${replyN} 条回应 · ${likeN} 次碰杯${p.createdAt ? ' · ' + seo.esc(String(p.createdAt).slice(0, 10)) : ''}</div>
        </div>
      </li>`;
    }).join('')}
  </ol>` : ''}
  <p class="seo-more"><a class="btn-ghost" href="/">← 返回首页</a></p>
</div>`;
  sendHtml(res, shell(headHtml, '', block)); // 同构：真人与爬虫共用一份 SSR，区块落在 #homeView 内，切视图时自动隐藏
});

// 酒馆独立写作页（2026-12-02）：侧栏小框只管随手发短句，长文进这里的大编辑区。
// 必须注册在 /bar/:id 之前，否则 "new" 会被当成帖子 id 走进 404。
// 写作页不接收录：noindex + canonical 回 /bar，内容本身发出来后落在 /bar/:id 上。
app.get('/bar/new', (req, res) => {
  const base = seo.baseUrl(req);
  const headHtml = seo.head({
    title: `写点什么 - 造梦酒馆 - ${seo.SITE_NAME}`,
    description: '在造梦酒馆写点什么：说说你的产品、故事、今天遇到的趣事，或者想安利的好东西。',
    canonical: base + '/bar',
    noindex: true
  });
  sendHtml(res, shell(headHtml, ''));
});

// 酒馆帖子独立页（2026-11-30）：闲聊与想法共用 /bar/:id。
// 服务端只出 SEO 骨架，真人进来由 SPA 拉 /api/bar/item/:id 渲染三栏阅读页；
// 顺序必须在 /bar 与 /bar/new 之后（Express 先到先得），否则它们不会命中自己的页面。
app.get('/bar/:id', (req, res) => {
  const base = seo.baseUrl(req);
  const id = String(req.params.id || '').trim();
  const user = currentUser(req);
  const p = barPostById(id);
  const idea = ideaById(id);
  const isIdea = !!(idea && !idea.hidden);
  const isChat = !!(p && !p.hidden);
  if (!isIdea && !isChat) {
    if (devEnv.fallbackPage(req, res)) return;
    const headHtml = seo.head({
      title: `页面不存在 - ${seo.SITE_NAME}`,
      description: '这条帖子可能已被删除或隐藏。',
      canonical: base + '/bar',
      noindex: true
    });
    return sendHtml(res, shell(headHtml, notFoundBlock(base)), 404);
  }
  const item = isIdea ? publicIdea(idea, req, user) : publicBarPost(p, req, user);
  const text = isIdea ? (item.detail || '') : (item.text || '');
  // 2026-12-26：正文里的内嵌 token（[[img:..]] / [[work:..]] / [[b64:..]]）不进标题与 meta 描述
  const plainText = String(text).replace(/\[\[(?:img|work|b64):[^\]]*\]\]/g, ' ').replace(/\s+/g, ' ').trim();
  const title = isIdea ? (item.title || '一条想法') : (item.title || truncateText(plainText, 40) || '一条闲聊');
  const desc = truncateText(plainText || title, 150);
  const crumbs = [{ name: '首页', href: '/' }, { name: '造梦酒馆', href: '/bar' }, { name: title }];
  const headHtml = seo.head({
    title: `${title} - 造梦酒馆 - ${seo.SITE_NAME}`,
    description: desc,
    keywords: '造梦酒馆,独立开发者,闲聊,想法',
    canonical: base + '/bar/' + encodeURIComponent(id),
    type: 'article',
    jsonLd: [
      seo.breadcrumbLd(base, crumbs),
      {
        '@context': 'https://schema.org',
        '@type': 'Article',
        headline: title,
        description: desc,
        url: base + '/bar/' + encodeURIComponent(id),
        author: { '@type': 'Person', name: item.author || '匿名' },
        datePublished: item.createdAt || ''
      }
    ]
  });
  const block = `<div id="seoContent" class="seo-wrap">
  ${seo.breadcrumbHtml(base, crumbs)}
  <div class="page-head">
    <h1>${seo.esc(title)}</h1>
    <p>@${seo.esc(item.author || '匿名')}${item.createdAt ? ' · ' + seo.esc(item.createdAt) : ''}</p>
  </div>
  <div class="seo-post-text">${barPostTextHtml(text, item.workLinks, item.inlineWorks)}</div>
  <p class="seo-more"><a class="btn-ghost" href="/bar">← 返回造梦酒馆</a></p>
</div>`;
  sendHtml(res, shell(headHtml, '', block));
});

// 小程序专栏：专收「小程序」形态的作品（服务端渲染，利于收录；前端另有 SPA 视图）
// 这一页的存在理由：小程序在浏览器里点不开，专栏把「扫码直达」讲清楚，并推作者补小程序码
app.get('/mini', (req, res) => {
  const base = seo.baseUrl(req);
  const list = publicWorks(req)
    .filter(w => typesOf(w).includes('小程序'))
    .sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || (b.qrcode ? 1 : 0) - (a.qrcode ? 1 : 0) || score(b) - score(a));
  const withQr = list.filter(w => w.qrcode).length;
  const desc = truncateText(
    `小程序专栏：收录 ${list.length} 个创作者自己做的小程序` +
    (list.length ? `，包括 ${list.slice(0, 3).map(w => w.title).join('、')} 等` : '') +
    `，其中 ${withQr} 个附有可扫码的小程序码。小程序在浏览器里打不开，可用微信扫码前往体验；登录与收费要求以作者说明为准。`, 150);

  const headHtml = seo.head({
    title: `小程序专栏 - 扫码就能用的独立微信小程序，随点随用 - ${seo.SITE_NAME}`,
    description: desc,
    keywords: '小程序专栏,微信小程序,小程序推荐,小程序码,扫码体验,独立开发者,小程序收录',
    canonical: base + '/mini',
    type: 'website',
    jsonLd: [
      seo.breadcrumbLd(base, [{ name: '首页', href: '/' }, { name: '小程序专栏' }]),
      {
        '@context': 'https://schema.org',
        '@type': 'CollectionPage',
        name: '小程序专栏',
        description: desc,
        url: base + '/mini',
        isPartOf: { '@type': 'WebSite', name: seo.SITE_NAME, url: base + '/' },
        mainEntity: {
          '@type': 'ItemList',
          numberOfItems: list.length,
          itemListElement: list.map((w, i) => ({
            '@type': 'ListItem',
            position: i + 1,
            url: seo.absolute(base, '/w/' + w.id),
            name: w.title
          }))
        }
      }
    ]
  });

  const block = `<div id="seoContent" class="seo-wrap">
  ${seo.breadcrumbHtml(base, [{ name: '首页', href: '/' }, { name: '小程序专栏' }])}
  <div class="page-head">
    <h1><span class="ico">${Icons.ICONS.mini}</span> 小程序专栏</h1>
    <p>小程序在浏览器里点不开——附有小程序码的作品可用微信扫码前往体验，无需另装 App</p>
  </div>
  <p class="seo-wish-stat">共 ${list.length} 个小程序 · ${withQr} 个能扫码直开 · 持续收录中</p>
  <div class="gallery">${list.map(w => seo.cardHtml(w)).join('') || '<div class="empty"><p>专栏里还没有小程序，第一个把作品放上来吧</p></div>'}</div>
  <p class="seo-more"><a class="btn-ghost" href="/">← 返回首页</a></p>
</div>`;
  sendHtml(res, shell(headHtml, '', block));
});

// 外宣指南：适合独立开发者发新品的地方（服务端渲染，利于收录；前端另有 SPA 视图）
// 推荐（独立页面）：登录后用灯火给作品换推荐位。noindex：纯功能页，搜索引擎不用收录
app.get('/promote', (req, res) => {
  const base = seo.baseUrl(req);
  // 2026-12-22 /en/promote：英文面 head 也给英文（原来只改 canonical，标签页/分享标题还是中文）
  const isEn = !!req.isEnPath;
  const headHtml = seo.head({
    title: isEn
      ? `Promote your work - featured spots with lanterns - ${seo.SITE_NAME_EN}`
      : `作品推荐位 - 用灯火兑换的自荐位，榜单页与酒馆一次展示 - ${seo.SITE_NAME}`,
    description: isEn
      ? 'Trade lanterns for a featured spot on Dream Showcase: first slot on the homepage, top of the ranking page, Mini Program spots and more. Pay per view or click, and unused lanterns are refunded at the original price.'
      : '在造梦橱窗用灯火给自己的作品换个推荐位：首页第一格、榜单页顶部、小程序推荐位等，按「被看到 / 被点开」计费，没投完的随时按原价退回。',
    canonical: base + '/promote',
    noindex: true,
    type: 'website'
  });
  sendHtml(res, shell(headHtml, ''));
});

// 灯火小铺（独立页面 /lamp-shop）：2026-12-10 从 /promote 拆出，只买灯火。
// SPA 容器与 /promote 同款（前端 route() 进 lampShopView 后拉商品数据渲染），noindex。
app.get('/lamp-shop', (req, res) => {
  const base = seo.baseUrl(req);
  const headHtml = seo.head({
    title: `灯火小铺 - 买灯火，投推荐位、送作品、解锁付费内容 - ${seo.SITE_NAME}`,
    description: '在造梦橱窗买灯火：站内通用，投推荐位、送作品、解锁付费内容都能用，微信扫码或支付宝付款后灯火立刻到账。',
    canonical: base + '/lamp-shop',
    noindex: true,
    type: 'website'
  });
  sendHtml(res, shell(headHtml, ''));
});

// 账号设置（独立页面）：纯功能页，搜索引擎不用收录
app.get('/settings', (req, res) => {
  const base = seo.baseUrl(req);
  const headHtml = seo.head({
    title: `账号设置 - ${seo.SITE_NAME}`,
    description: '昵称、登录名与密码、系统消息提示、第三方账号绑定与屏蔽管理，集中在一个页面。',
    canonical: base + '/settings',
    noindex: true,
    type: 'website'
  });
  sendHtml(res, shell(headHtml, ''));
});

// 推广联盟：邀请成员、消费贡献和现金返现都是登录后的私人数据，不收录。
app.get('/affiliate', (req, res) => {
  const base = seo.baseUrl(req);
  const headHtml = seo.head({
    title: `推广联盟 - ${seo.SITE_NAME}`,
    description: '查看你邀请的成员、他们的消费贡献，以及自己的现金返现和提现进度。',
    canonical: base + '/affiliate',
    noindex: true,
    type: 'website'
  });
  sendHtml(res, shell(headHtml, ''));
});

// 我的余额（2026-12-23）：鸡腿打赏收益、平台服务费、提现申请与到账进度，登录后的私人数据，不收录。
app.get('/wallet', (req, res) => {
  // 2026-12-23：鸡腿打赏还没对外开放（先发站内信问作者 + 投票），余额页一起先关着；
  // 放开时把 alipay-pay.js 的 SUPPORT_PAY_ON 改成 true 即可，这里跟着自动放开。
  if (lightPayApi && !lightPayApi.supportOn()) return res.redirect(302, '/');
  const base = seo.baseUrl(req);
  const headHtml = seo.head({
    title: `我的余额 - ${seo.SITE_NAME}`,
    description: '查看作品收到的鸡腿打赏、可提现余额，申请提现到支付宝并跟踪打款进度。',
    canonical: base + '/wallet',
    noindex: true,
    type: 'website'
  });
  sendHtml(res, shell(headHtml, ''));
});

// 作品数据（独立页面 /works-data，2026-12-10）：作品浏览、访客来源、各位置曝光与点开，
// 都是登录用户本人的私人数据，不收录。原先是个弹窗，内容越堆越多装不下，改成整页。
app.get('/works-data', (req, res) => {
  const base = seo.baseUrl(req);
  const headHtml = seo.head({
    title: `作品数据 - ${seo.SITE_NAME}`,
    description: '你的作品被浏览、点赞、收藏、访问、下载、扫描的汇总，按作品与按天拆开，含浏览趋势、访客来源与各位置曝光。',
    canonical: base + '/works-data',
    noindex: true,
    type: 'website'
  });
  sendHtml(res, shell(headHtml, ''));
});

app.get('/guide', (req, res) => {
  const base = seo.baseUrl(req);
  const headHtml = seo.head({
    title: `外宣指南 - ${PLATFORMS.length} 个适合独立开发者发新品的地方 - ${seo.SITE_NAME}`,
    description: truncateText(
      `做一次，到 ${PLATFORMS.length} 个地方露脸：${PLATFORMS.map(p => p.name).join('、')}——每个平台适合投什么、投稿入口、避坑要点，外加可一键复制的投稿文案模板。`, 150),
    keywords: '外宣指南,产品推广,独立开发者,发新品,Product Hunt,V2EX,少数派,小众软件,酷安,即刻,HelloGitHub,科技爱好者周刊,中国独立开发者项目列表,推广渠道',
    canonical: base + '/guide',
    type: 'website',
    jsonLd: [
      seo.breadcrumbLd(base, [{ name: '首页', href: '/' }, { name: '外宣指南' }]),
      {
        '@context': 'https://schema.org',
        '@type': 'ItemList',
        name: '适合独立开发者发新品的平台',
        url: base + '/guide',
        numberOfItems: PLATFORMS.length,
        itemListElement: PLATFORMS.map((p, i) => ({
          '@type': 'ListItem',
          position: i + 1,
          name: p.name,
          url: p.url
        }))
      }
    ]
  });

  const block = `<div id="seoContent" class="seo-wrap">
  ${seo.breadcrumbHtml(base, [{ name: '首页', href: '/' }, { name: '外宣指南' }])}
  <div class="page-head">
    <h1>${seo.svgIco('megaphone')} 外宣指南</h1>
    <p>做一次，到 ${PLATFORMS.length} 个地方露脸——附投稿入口和避坑要点</p>
  </div>
  <ol class="seo-rank seo-guide">
    ${PLATFORMS.map((p, i) => `<li>
      <span class="rank-no">${i + 1}</span>
      <div class="rank-main">
        <div class="rank-title">${p.icon ? `<img class="rank-ico" src="${seo.esc(p.icon)}" alt="" loading="lazy">` : seo.svgIco('globe')} ${seo.esc(p.name)}</div>
        <div class="rank-meta">${seo.esc(p.region)} · 适合：${seo.esc(p.fits)}</div>
        <p class="seo-guide-tip">${seo.esc(p.tip)}</p>
      </div>
      <a class="rank-score" href="${seo.esc(p.url)}" target="_blank" rel="noopener nofollow">去投稿 →</a>
    </li>`).join('')}
  </ol>
  <p class="seo-guide-note">${seo.esc(EXTRA)}</p>
  <p class="seo-guide-note">在任意作品详情页点「${seo.svgIco('megaphone')}外宣包」，就能拿到按上面每个平台定制好的投稿文案，复制即可。</p>
  <p class="seo-more"><a class="btn-ghost" href="/">← 返回首页</a></p>
</div>`;
  sendHtml(res, shell(headHtml, '', block));
});

// ---------- 投放合作（Media Kit）：给外部广告主看的招商页，服务端渲染 ----------
// 所有统计数字实时算自 visits / works / workVisits，页面里不手写一个数——
// 数据随站点增长自动更新，招商材料永远不会过期。
// 口径与页脚一致：网页 + 小程序分开计 PV、UV 跨端去重并套用站长排除名单。
// ---------- 投放合作（/ads）：面向站外广告主的现金刊例 ----------
// 2026-11-11 渐进拆分第一步：本段原样搬进 ads-page.js（依赖注入，行为零变化），
// 这里只留一行注册。价格源 ADV_SLOTS / ADV_TRIAL 也随之搬走（全站唯一引用点就在那一页）。
require('./ads-page').register({
  app, seo, shell, sendHtml, truncateText,
  visits, workVisits, redemptions,
  visitExcludeSet, visitStats, visibleWorks, authorEntries, uncountedPvOf,
  redeemCfg,   // 投放价格后台可配（2026-12-01）：/ads 自助位灯火价跟 REDEEM_SLOTS 同一份配置
});

// ---------- 后台通用图片上传（2026-12-21：/brand/:slug 品牌橱窗页删除，上传口从 brand-page.js 迁来） ----------
// 后台图片上传（/api/admin/image-upload）走这里：只收图、压缩、返回 /uploads/xxx，不再带任何品牌页逻辑。
app.post('/api/admin/image-upload', requireAdmin, (req, res) => {
  upload(req, res, async err => {
    if (err) return res.status(400).json({ error: '上传失败：' + err.message });
    await compressUploads(req);
    const f = (req.files && (req.files.image || req.files.images) || [])[0];
    if (!f) return res.status(400).json({ error: '没有收到图片' });
    res.json({ url: '/uploads/' + f.filename });
  });
});

// ---------- 企业产品入驻（/enterprise）：不谈钱的入驻邀请页 ----------
// 和 /ads 两条独立的路：那页卖广告位（收费、标「广告」、有刊例），
// 这页请企业入驻（不收费、标「企业合作」、只看产品）。纯内容页，无接口、无数据文件。
require('./enterprise-page').register({
  app, seo, shell, sendHtml, visibleWorks, authorEntries,
});

// ---------- 支付宝 AI 网页应用收款（/alipay/*）：独立模块，不改微信 xpay ----------
// 配置优先级：ALIPAY_* 环境变量 > .alipay-prod.json（生产，含私钥，gitignore）> .alipay-sandbox.json（沙箱）；商品与价格复用 XPAY_GOODS 唯一价源。
// 推广联盟现金返现（2026-12-10 站长定）：一级、实付×30%、冷静期30天、满¥5提现（12-29 由 ¥30 下调）、人工审核。
// 现金账与灯火账分家，不走 addPoints。xpay 发货/退款在上方钩子处调 affiliateApi。
const affiliateApi = require('./affiliate').register({
  app, readJSON, writeJSON, currentUser, requireUser, requireOwner,
  rateLimit, addNotice, users, inviterOf, displayNameOf,
  // 2026-12-14 站长「两榜名字对齐」：邀请达人榜直接用这个函数取名字
  boardDisplayNameOf,
  maskEmailView, avatarUrlOf,
  // 2026-12-11 站长定：邀请达人榜要和分享榜一样同时列访问与注册。
  // 2026-12-29 口径对齐：改读 boardVisits（有效分享访问 + 带 ref 扫码 + 外宣落地 + 注册兜底），
  // 只记展示不发灯火；历史值由 fixInviteBoardVisits 启动巡检折算补齐。
  shareVisitsOf: (uid) => (shareData.users[uid] || {}).boardVisits || 0,
  // 成员卡片墙的作品缩略（2026-12-10）：只取公开可见作品的前 4 件轻量字段，
  // 封面/标题/赞，绝不把整件作品下发。删除/下架/未到点的定时件都不进卡片。
  miniWorksOf: (uid) => {
    if (!uid) return [];
    return works.filter(w => w && w.userId === uid && !w.deleted && !w.hidden && isVisible(w) && !listExcluded(w.id))
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
      .slice(0, 4)
      .map(w => ({ id: w.id, title: w.title || '', thumb: w.thumb || w.image || '', likes: w.likes || 0 }));
  },
});
lightPayApi = require('./alipay-pay').register({
  app, seo, shell, sendHtml,
  readJSON, writeJSON, currentUser, requireUser, requireOwner, isAdmin,
  rateLimit, clientIp, addPoints, addNotice, users, XPAY_GOODS,
  onAffiliateRecord: (order) => affiliateApi.record(order.uid, order.priceFen, order.outTradeNo, 'alipay', order.subject),
  onAffiliateVoid: (order) => affiliateApi.voidForOrder(order.outTradeNo),
  // 2026-12-29：统一「我的余额」——余额支付时按 充值→返佣→鸡腿 顺序扣，返佣由 affiliate.js 标 spent
  affiliateApi,
  // 2026-12-23 支持作品（点亮 / 鸡腿）：查作品、公开判定、展示名（后台接口权限在 11-admin-gate-api 静态登记）
  getWork: (id) => works.find(w => w && w.id === id) || null,
  isWorkPublic: (w) => !!w && (w.status || 'approved') === 'approved' && !w.hidden,
  displayNameOf,
  saveUsers,   // 作者开关「接收鸡腿打赏」要写 users.tipOptOut
  // 2026-12-23：小程序虚拟支付的点亮单（xpay-orders kind=light）也算在投，首页梦友推荐 / 详情已点亮状态与支付宝单同口径
  extraLights: () => (typeof xpayActiveLights === 'function' ? xpayActiveLights() : []),
});
// 作品打赏（鸡腿）作者投票（2026-12-23）：/api/egg-vote + 站长看票 /api/admin/egg-vote，
// 数据落 data/egg-vote.json；页面走下面的 /egg-vote 独立静态页。
require('./egg-vote').register({ app, readJSON, writeJSON, currentUser, requireOwner, clientIp, rateLimit, users, works });
// Waffo Pancake 国际收款（2026-12-21）：独立通道，与微信 xpay、支付宝 alipay-pay 并存互不影响。
require('./waffo-pay').register({
  app, seo, shell, sendHtml,
  readJSON, writeJSON, currentUser, requireUser, requireOwner, isAdmin,
  rateLimit, clientIp, addPoints, addNotice, users, XPAY_GOODS,
  onAffiliateRecord: (order) => affiliateApi.record(order.uid, order.priceFen, order.outTradeNo, 'waffo', order.subject),
  onAffiliateVoid: (order) => affiliateApi.voidForOrder(order.outTradeNo),
  // 2026-12-25：打赏（加鸡腿）与点亮作品也走 Waffo 国际卡，复用支付宝侧的档位与作者余额/点亮口径
  supportConfig: lightPayApi.supportConfig,
  registerSupportOrdersSource: lightPayApi.registerSupportOrdersSource,
});

// 里程碑（自动从数据算）：第 N 位用户入驻、第 N 件作品上架、第一件用户作品、第一笔打赏…
// 激励事迹（后台贴标签 / 送灯火时自动记录）：谁、因为什么、获得什么荣誉——
// 送了多少灯火保密：chronicle.json 里的 points 只存档，渲染和接口一律不输出，对外统一叫「神秘灯火」。
// 站长定的口径（2026-11-06）：人数里程碑只记 100 / 500 / 1000 三档，免成流水账
const CHRON_USER_STEPS = [100, 500, 1000];
// 各档位文案（润色过，缺档用兜底句）
const CHRON_USER_WORDS = {
  100: '来了——第 100 位造梦者，橱窗第一次凑满百人',
  500: '来了——第 500 位造梦者，小馆子越坐越满',
  1000: '来了——第 1000 位造梦者，千人同橱，各自做梦'
};
const CHRON_WORK_STEPS = [1, 10, 50, 100, 200, 500, 1000, 2000]; // 20 件档 2026-11-12 站长去掉：与 10 件离得太近
// 单日注册里程碑（2026-11-12 站长定档）：日注册人数第一次冲过 50 / 100 / 500 / 1000 / 2000 的那一天，
// 记成纪念日。口径与人数里程碑一致（站方 / 测试号剔除），按东八区划天；数据没到的档自动不出现。
const CHRON_DAILY_REG_STEPS = [50, 100, 500, 1000, 2000];
const CHRON_DAILY_REG_WORDS = {
  50: '单日注册第一次冲上 50 人——一天之内涌进 50 位新造梦者',
  100: '单日注册破百——一天之内来了 100 位新造梦者',
  500: '单日注册破五百——橱窗一天迎来 500 位新面孔',
  1000: '单日注册破千——一天 1000 位新造梦者，千人同日入梦',
  2000: '单日注册破两千——一天 2000 位新造梦者同日做梦'
};
// 单日访问里程碑（2026-11-13 站长改档：200 起改成 100 起，并加 300 档）：
// 单日访问人数（UV 口径：网页端 + 小程序端合并去重、剔除站长排除名单）第一次冲过
// 100 / 300 / 500 / 1000 / 10000 的那一天，记成纪念日。
// 坑：visits.days 只滚动保留最近 90 天（VISIT_RETENTION_DAYS），不固化的话老档位
// 的「那一天」滚出窗口后条目会从编年史里凭空消失——首次达成日落盘 data/chron-uv-marks.json，
// 已固化的档不再依赖窗口数据（窗口里找不到那天的明细，就不再补「当天实到 N 人」）。
const CHRON_DAILY_UV_STEPS = [100, 300, 500, 1000, 10000];
const CHRON_DAILY_UV_WORDS = {
  100: '单日访问首次突破 100 人——橱窗开始被更多人看见',
  300: '单日访问突破 300 人——一天之内，三百多位逛客走进橱窗',
  500: '单日访问突破 500 人——一天之内，几百位逛客走进橱窗',
  1000: '单日访问突破 1000 人——一天之内，上千人来看大家的作品',
  10000: '单日访问突破 10000 人——一天之内，上万人同逛一扇橱窗'
};
// 2026-12-01 补回漏提交的常量：11-30 加了累计访客里程碑渲染，却没把档位/文案表带上，
// 线上 /chronicle 直接 ReferenceError 500。档位按当时注释写死；文案暂无审定版本，
// 留空让渲染处走「累计不同访客突破 N 人」兜底，不替站长编站点口吻。
const CHRON_TOTAL_UV_STEPS = [1000, 5000, 10000, 50000, 100000];
const CHRON_TOTAL_UV_WORDS = {};
// 灯火台阶（2026-11-07 站长要求；2026-12-29 站长要求去掉 1000 盏这一档）：
// 第一件累计被点亮 100 / 10000 / 50000 盏灯火的作品。
// 与 buildChronicleItems 里的 CHRON_TIP_STEPS（全站第 N 盏落在哪件作品）不是一回事：
// 这里按**同一件作品**的打赏累计算，跨过台阶那一刻记一笔。数据没到就自动不出现，不留空占位。
// 台阶不是作品灯火的上限：这三档是点名必记的，之后再按 10 倍自动往上延伸（10 万 / 100 万 / …），
// 万一真出了一件特别优秀、被点了几百万盏的作品，编年史也不会在 5 万这里断掉。
const CHRON_LAMP_BASE_STEPS = [100, 10000, 50000];
const CHRON_LAMP_WORK_WORDS = {
  100: '第一件凑满百盏灯的作品',
  10000: '第一件点亮万盏灯的作品',
  50000: '第一件被点亮五万盏灯的作品'
};
// 数据长到哪一档就生成到哪一档；20 档只是脏数据保护（防金额被写坏时生成无限条目），不是作品上限
function chronLampSteps(maxTotal) {
  const steps = CHRON_LAMP_BASE_STEPS.slice();
  let n = 100000;
  while (n <= maxTotal && steps.length < 20) { steps.push(n); n *= 10; }
  return steps;
}

// 编年史统计口径：站长的账号、后台测试账号、早期灌的示例账号都不算「创作者」，
// 否则「第一位注册用户」会落到测试号头上（线上真实第一位是 richardxxx0x）。
// 站长账号名写死在下面，改名的话同步改这里。
const CHRON_EXCLUDE_USERS = new Set(['思绪到处飞', '张三', '李四', '王五', '匿名']);   // 匿名账号不参与编年史（11-12 站长口径）
const CHRON_TEST_NAME_RE = /^(admin\d*|.*test.*|shot\d+|hide_test.*|blocktest.*|rmtest.*|drafttest.*)$/i;
function chronExcluded(name) {
  if (!name) return true;
  return CHRON_EXCLUDE_USERS.has(name) || CHRON_TEST_NAME_RE.test(String(name));
}
// 站长确认：橱窗第一件「上架」作品是 richardxxx0x 的 RadioHub（比它早的提交后来才上线/属站方）
const CHRON_FIRST_WORK_ID = 'mvvwyv66cze5';
// 补记的历史事件（编年史上线前的故事，数据里没有时间戳可推，只能人工登记）
// 产品大事的日期来自 git 提交记录（ai-works-site 仓库），改动可在此直接改
const CHRON_MANUAL_EVENTS = [
  {
    // 推广联盟上线（2026-12-10，独立页 /affiliate + 现金返现 affiliate.js 同日上线）。
    // 文案只讲「怎么赚、怎么提」，细则以页面为准；30% / ¥5（12-29 起，原 ¥30）是当前口径。
    at: '2026-12-10T12:00:00+08:00', ico: 'promo',
    text: '「推广联盟」上线——把你的专属邀请链接或海报发给朋友，他通过你注册并充值消费，你就拿到实付 30% 的现金返现：只算一级、不往上递归，返的是真金白银，和灯火账完全分开；累计满 ¥5 就能申请提现，30 天冷静期后由站长人工审核打款。入口在「我的」页，<a href="/affiliate">看看我的推广联盟</a>'
  },
  {
    // ICP 备案通过日（站长可在此改日期/文案；实际通过时间以阿里云备案控制台为准，日期按 git 里备案号首次出现前推的合理估计）
    at: '2026-10-28T10:00:00+08:00', ico: 'check-circle',
    text: '造梦橱窗通过 ICP 备案（沪ICP备2026057999号-4）——领到了自己的「身份证」，并在 <a href="https://www.aliyun.com/minisite/goods?userCode=tw6ffyfu" target="_blank" rel="nofollow sponsored noopener noreferrer">阿里云 <span aria-hidden="true">↗</span></a> 安家'
  },
  {
    at: '2026-11-05T10:00:00+08:00', ico: 'gift',
    text: '@猫猫鱼 的第一条建议被采纳——站长送上神秘灯火，并授予「造梦体验官」荣誉徽章'
  },
  {
    at: '2026-11-01T22:46:00+08:00', ico: 'lamp',
    text: '灯火亮起来了——签到、分享、上传作品、开源贡献都能攒下灯火，也能送给自己喜欢的创作者'
  },
  {
    at: '2026-11-01T23:13:00+08:00', ico: 'rank',
    text: '星梦榜开榜——作品按热度、获赞、收藏、访客数排座次，好东西从此有了被看见的路'
  },
  {
    at: '2026-11-02T19:14:00+08:00', ico: 'wish',
    text: '「造梦酒馆」开张——许愿墙挂上新招牌，从此有了自己的名字'
  },
  {
    // 小程序上架日（站长可在此改日期/文案）。「扫码即达」是可点文字：点了开小程序码弹窗
    // （#miniModal 在 shell 里，编年史页也有；绑定在 app.js setupInstall 的 .chron-mini-open）
    at: '2026-11-06T10:00:00+08:00', ico: 'mini',
    text: '「造梦橱窗」小程序正式上架，<button type="button" class="chron-mini-open" title="点开看本站小程序码，微信扫码直达">扫码即达</button>；随小程序一起上线 3 个站内小程序推荐位，作品推荐从此能投给更精准的用户：他们可以在小程序里一键复制 App Store / 安卓下载链接，也可以直接扫码走进你的小程序——利好小程序、App 开发者。这意味着，您的作品不必再只等首页那一次曝光：投上推荐位，它就会出现在会下载、会使用、会留下来的人面前'
  },
  {
    // 桌面 PWA 上线日（站长可在此改日期/文案）
    at: '2026-11-06T12:00:00+08:00', ico: 'web',
    text: '造梦橱窗桌面 PWA 上线——像装本地应用一样把橱窗装进电脑：独立窗口、常驻任务栏，双击图标即达'
  },
  {
    // 「找找」上线日（站长可在此改日期/文案）。
    // 只写「能干什么」和「不编」这条底线，不写模型名、不写额度——那些是运维口径，访客不关心。
    at: '2026-11-14T18:00:00+08:00', ico: 'search',
    text: '「找找」上线——搜索框只认字面，说不出名字的东西就搜不到。现在在搜索框边上说一句话就行：「想把录音转成文字」「能帮我对账的小工具」，找找把这句话翻成检索条件，去站里的作品里真翻一遍；翻到几件说几件，只有沾边的会明说沾边，一件都没有就直说没有，不编。它只负责「听懂」，作品一律从站里现成的捞'
  },
  {
    // 2026-12-07 昨日之星上线：每天 0 点结算的全站冠军，档案页留在 /stars。
    // 文案只说「比什么、怎么记」，分数公式和灯火不计分这些细则交给档案页，别在编年史里堆规则。
    at: '2026-12-07T12:00:00+08:00', ico: 'star',
    text: '「昨日之星」登场——从此每天都有一次自己的赛程：全站作品只比当天新得的赞、藏、评论和来访，不比谁积攒得久，0 点结算出那一位冠军。昨天谁最亮、拿了多少分，都留在<a href="/stars">每日之星档案</a>里，点开就能翻'
  }
];

function chronDate(at) {
  const d = new Date(at);
  if (isNaN(d)) return '';
  return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日`;
}
function buildChronicleItems() {
  const items = [];
  // —— 用户里程碑（先剔掉站方与测试账号，再重新编号） ——
  const us = users
    .filter(u => u.createdAt && !chronExcluded(u.username))
    .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  us.forEach((u, i) => {
    const n = i + 1;
    if (!CHRON_USER_STEPS.includes(n)) return;
    items.push({
      at: u.createdAt, ico: 'user',
      text: n === 1
        ? `@${seo.esc(displayNameOf(u.username) || u.username)} 是第一位走进橱窗的造梦者——那天站里还没有别人`
        : `@${seo.esc(displayNameOf(u.username) || u.username)} ${CHRON_USER_WORDS[n] || `来了，造梦者凑到 ${n} 位`}`
    });
  });
  // —— 单日注册里程碑：哪一天「当日新注册」第一次冲过 50 / 100 / 500 / 1000 / 2000 人，就把那天记成纪念日 ——
  // us 已剔掉站方与测试账号、按注册时间排好序；createdAt 是 UTC 时间，按东八区（+08:00）划天。
  const regByDay = new Map();
  us.forEach(u => {
    const ms = new Date(u.createdAt).getTime();
    if (!Number.isFinite(ms)) return;
    const day = new Date(ms + 8 * 3600000).toISOString().slice(0, 10);
    regByDay.set(day, (regByDay.get(day) || 0) + 1);
  });
  CHRON_DAILY_REG_STEPS.forEach(n => {
    const hit = [...regByDay.entries()]
      .filter(([, c]) => c >= n)
      .sort((a, b) => a[0].localeCompare(b[0]))[0];   // 最早冲过这一档的那天
    if (!hit) return;   // 还没到这一档：编年史不写空条目
    const [day, count] = hit;
    items.push({
      at: day + 'T12:00:00+08:00', ico: 'user',
      text: (CHRON_DAILY_REG_WORDS[n] || `单日注册突破 ${n} 人`) + (count > n ? `——当天实到 ${count} 位` : '')
    });
  });

  // —— 单日访问里程碑：哪一天「当日 UV（网页 + 小程序合并去重、剔排除名单）」第一次冲过
  // 200 / 500 / 1000 / 10000，就把那天记成纪念日。uv 的 key 空间两端本来就统一
  // （u:登录 / d:小程序设备 / ip:网页访客），放进同一个 Set 天然跨端去重。
  // 首次达成日固化进 data/chron-uv-marks.json：visits.days 只有 90 天窗口，
  // 不固化的话过几个月「单日 200」那条就会因为原始数据滚出窗口而从编年史里消失。
  let uvMarks = readJSON('chron-uv-marks.json', {});
  if (!uvMarks || typeof uvMarks !== 'object' || Array.isArray(uvMarks)) uvMarks = {};   // 文件写坏兜底：当空表重新积累
  const uvMarksDirty = { v: false };
  const uvByDay = new Map();   // day -> 当日去重访客数
  const uvEx = visitExcludeSet();
  Object.entries(visits.days || {}).forEach(([day, d]) => {
    if (!d || !day) return;
    const set = new Set();
    Object.keys(d.uv || {}).forEach(k => { if (!uvEx.has(k)) set.add(k); });
    Object.keys((d.mini && d.mini.uv) || {}).forEach(k => { if (!uvEx.has(k)) set.add(k); });
    uvByDay.set(day, set.size);
  });
  CHRON_DAILY_UV_STEPS.forEach(n => {
    let hitDay = uvMarks['uv' + n];
    if (!hitDay) {
      const hit = [...uvByDay.entries()]
        .filter(([, c]) => c >= n)
        .sort((a, b) => a[0].localeCompare(b[0]))[0];   // 最早冲过这一档的那天
      if (!hit) return;   // 还没到这一档：编年史不写空条目
      hitDay = hit[0];
      uvMarks['uv' + n] = hitDay;   // 固化：90 天窗口滚过去之后条目也不丢
      uvMarksDirty.v = true;
    }
    // 固化后那天可能已滚出窗口：有明细就带出当天真实人数。
    // 明细里查不到（早期还没开始记 visits.days，或被站长手工挪过日期）时，
    // 允许在 data/chron-uv-marks.json 里用 "uv100Count": 229 这样的键手工补一个人数
    // —— 站长 2026-11-13 把「首次突破 100」挪到 10-02，2026-11-14 更正为 11-02
    // （11-02 在 visits 窗口内有明细，当天人数直接取明细，手工补数键用不上）。
    const detailCount = uvByDay.get(hitDay);
    const manualCount = Number(uvMarks['uv' + n + 'Count']);
    const count = Number.isFinite(detailCount) ? detailCount
      : (Number.isFinite(manualCount) ? manualCount : undefined);
    items.push({
      // 23:59 排到当天最后一条（编年史按时间排序）：突破人数是「全天攒出来的成绩」，
      // 排在当天具体事件（开站 / 上架等）之后更顺；日期显示不受影响（同一天）
      at: hitDay + 'T23:59:00+08:00', ico: 'eye',
      text: (CHRON_DAILY_UV_WORDS[n] || `单日访问突破 ${n} 人`) + (Number.isFinite(count) ? `，当天实到 ${count} 人` : '')
    });
  });
  // —— 累计不同访客里程碑：全量身份账按「首次来访日」累加，第一次越过
  // 1000 / 5000 / 10000 / 50000 / 100000 的那一天各记一笔 ——
  // 口径（写在这里免得以后被当成单日 UV）：网页 + 小程序合并去重（u:/d:/ip: 同一 key 空间），
  // 剔除 data/visit-exclude.json 名单，爬虫在埋点入口已拦；单日 50 次 PV 上限不影响人数；
  // 数据来自 visits.allUv 全量账，不受 days 90 天窗口滚动影响。
  const totalUvByDay = new Map();
  Object.entries(visits.allUv || {}).forEach(([vid, firstDay]) => {
    if (uvEx.has(vid)) return;
    const day = String(firstDay || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return;
    totalUvByDay.set(day, (totalUvByDay.get(day) || 0) + 1);
  });
  const totalUvCum = [];
  let totalRun = 0;
  [...totalUvByDay.entries()].sort((a, b) => a[0].localeCompare(b[0]))
    .forEach(([day, c]) => { totalRun += c; totalUvCum.push([day, totalRun]); });
  CHRON_TOTAL_UV_STEPS.forEach(n => {
    let hitDay = uvMarks['totalUv' + n];
    if (!hitDay) {
      const hit = totalUvCum.find(([, c]) => c >= n);
      if (!hit) return;   // 还没到这一档：不写空条目
      hitDay = hit[0];
      uvMarks['totalUv' + n] = hitDay;   // 固化首次达成日
      uvMarksDirty.v = true;
    }
    items.push({
      // 23:59:30 排在单日 UV 条（23:59:00）之后；同一天两条都达成时顺序稳定
      at: hitDay + 'T23:59:30+08:00', ico: 'eye',
      text: (CHRON_TOTAL_UV_WORDS[n] || `累计不同访客突破 ${n} 人`) +
        '（网页 + 小程序合并去重，已剔爬虫与排除名单）'
    });
  });
  if (uvMarksDirty.v) { try { writeJSON('chron-uv-marks.json', uvMarks); } catch (e) { /* 写失败下轮再试，不影响页面 */ } }

  // —— 作品（同样剔掉站方与测试账号的作品） ——
  const ws = visibleWorks()
    .filter(w => w.createdAt && !chronExcluded(w.author))
    .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  const firstWork = ws.find(w => w.id === CHRON_FIRST_WORK_ID) || ws.find(w => /^radiohub$/i.test(w.title || '')) || ws[0];
  if (firstWork) {
    const who = firstWork.author ? `（@${seo.esc(displayNameOf(firstWork.author) || firstWork.author)}）` : '';
    items.push({
      at: firstWork.createdAt, ico: 'sparkle',
      text: `《${seo.esc(firstWork.title)}》上架——橱窗迎来的第一件作品${who}`
    });
  }
  ws.filter(w => !firstWork || w.id !== firstWork.id).forEach((w, i) => {
    const n = i + 2; // 第一件已被上面单独记录
    if (!CHRON_WORK_STEPS.includes(n)) return;
    items.push({
      at: w.createdAt, ico: 'viewcard',
      text: `《${seo.esc(w.title)}》上架，橱窗里的作品攒到 ${n} 件`
    });
  });
  // —— 第一笔打赏 ——
  const firstTip = tips.slice().sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0))[0];
  if (firstTip) {
    const tw = works.find(x => x.id === firstTip.workId);
    // 打赏人名暂时不对公开（2026-11-07 站长要求）：站长署名保留，普通用户一律「有人」
    const giver = chronExcluded(firstTip.fromDisplay) ? '站长' : '有人';
    items.push({
      at: new Date(firstTip.createdAt).toISOString(), ico: 'heart',
      text: `${giver}送出了第一盏社区灯火${tw ? `——《${seo.esc(tw.title)}》第一次收到别人的心意` : ''}`
    });
  }
  // —— 补记的历史事件 ——
  CHRON_MANUAL_EVENTS.forEach(ev => items.push({ at: ev.at, ico: ev.ico || 'sparkle', text: ev.text }));
  // —— 激励事迹（徽章 / 神秘灯火）：2026-11-06 起站长决定不再上公开编年史 ——
  // chronicle.json 照常记档、后台照常发放，只是公开页不再渲染这段流水；
  // 想恢复的话，从 git 历史把「激励事迹」渲染块找回来即可。

  // —— 站点生日与纪念日 ——
  // 开站日 = 最早一位真实造梦者 / 第一件作品里更早的那个（站方与测试账号已剔除）
  const birthCands = [us[0] && us[0].createdAt, ws[0] && ws[0].createdAt].filter(Boolean).sort();
  const siteBirth = birthCands[0];
  if (siteBirth) {
    const birthMs = new Date(siteBirth).getTime();
    if (!isNaN(birthMs)) {
      items.push({
        at: siteBirth, ico: 'sparkle',
        text: '造梦橱窗开站——从这一天起，开始收录大家亲手做的作品'
      });
      const ageDays = Math.floor((Date.now() - birthMs) / 86400000);
      for (let d = 100; d <= ageDays; d += 100) {
        items.push({
          at: new Date(birthMs + d * 86400000).toISOString(), ico: 'calendar',
          text: `造梦橱窗满 ${d} 天`
        });
      }
      const ageYears = Math.floor(ageDays / 365);
      for (let y = 1; y <= ageYears; y++) {
        items.push({
          at: new Date(birthMs + y * 365 * 86400000).toISOString(), ico: 'calendar',
          text: `造梦橱窗 ${y} 周岁——已有 ${us.length} 位造梦者、${ws.length} 件作品`
        });
      }
    }
  }

  // —— 送灯火（打赏）笔数里程碑：只记破百以内的关键节点，之后再送不记，免成流水账 ——
  const CHRON_TIP_STEPS = [10, 50, 100];
  const tipsSorted = tips.filter(t => t && t.createdAt).sort((a, b) => a.createdAt - b.createdAt);
  CHRON_TIP_STEPS.forEach(n => {
    const t = tipsSorted[n - 1];
    if (!t) return;
    const tw = works.find(x => x.id === t.workId);
    items.push({
      at: new Date(t.createdAt).toISOString(), ico: 'heart',
      text: `《${seo.esc((tw && tw.title) || '一件作品')}》收到第 ${n} 盏来自社区的灯火`
    });
  });

  // —— 第一件「累计被点亮 N 盏灯火」的作品（单件作品口径，台阶不封顶） ——
  // 按打赏时间逐笔累加每件作品的盏数，谁最早跨过这一档就记谁、日期取跨过那一刻。
  // 站方与测试号作品不参与抢「第一件」（与其他作品里程碑同口径）；匿名作品保留，
  // 因为打赏是真实转移，匿名作品拿到百盏灯同样该被记下来。
  const lampWById = new Map(works.map(w => [w.id, w]));
  // createdAt 历史上有毫秒数字也有 ISO 字符串，两种都认，不能让老记录被静默漏算
  const lampMs = t => { const ms = new Date(t.createdAt).getTime(); return Number.isFinite(ms) && ms > 0 ? ms : 0; };
  const lampTips = tips
    .filter(t => t && t.workId && lampMs(t) && Number(t.amount) > 0)
    .slice()
    .sort((a, b) => lampMs(a) - lampMs(b) || String(a.id || '').localeCompare(String(b.id || '')));
  // 先看站内单件作品最高累计到多少，再据此生成台阶：5 万之后自动按 10 倍延伸，不封顶
  const lampTotals = new Map();
  for (const t of lampTips) {
    const w = lampWById.get(t.workId);
    if (!w || !w.createdAt || (w.author && chronExcluded(w.author))) continue;
    lampTotals.set(t.workId, (lampTotals.get(t.workId) || 0) + Number(t.amount));
  }
  let lampMax = 0;
  for (const v of lampTotals.values()) if (v > lampMax) lampMax = v;
  const lampSteps = chronLampSteps(lampMax);
  const lampAcc = new Map();   // workId -> 累计盏数
  const lampHits = new Map();  // 台阶 -> 最早跨过的 { at, w }
  for (const t of lampTips) {
    const w = lampWById.get(t.workId);
    if (!w || !w.createdAt || (w.author && chronExcluded(w.author))) continue;
    const prev = lampAcc.get(t.workId) || 0;
    const next = prev + Number(t.amount);
    lampAcc.set(t.workId, next);
    lampSteps.forEach(n => {
      if (!lampHits.has(n) && prev < n && next >= n) {
        lampHits.set(n, { at: new Date(lampMs(t)).toISOString(), w });
      }
    });
  }
  lampSteps.forEach(n => {
    const hit = lampHits.get(n);
    if (!hit) return;   // 还没到这一档：编年史不写空条目
    const who = hit.w.author ? `（@${seo.esc(displayNameOf(hit.w.author) || hit.w.author)}）` : '';
    const word = CHRON_LAMP_WORK_WORDS[n] || `第一件点亮 ${n / 10000} 万盏灯的作品`;
    items.push({
      at: hit.at, ico: 'lamp',
      text: `《${seo.esc(hit.w.title)}》累计被点亮 ${n.toLocaleString('zh-CN')} 盏灯火——${word}${who}`
    });
  });

  // —— 第一件「被 100 个人看过」的作品（UV 口径：去重后的真人访客） ——
  // 点详情页开过不算里程碑日期依据，这里按 workVisits 的 UV 累计到 100 那天记
  function chronCrossDayOf(rec, dayAcc, goal) {
    // dayAcc(day, dayRec, acc) 把当天数据累进 acc，返回是否达到目标
    const dayKeys = Object.keys((rec && rec.days) || {}).sort();
    let day = '', acc = dayAcc.init();
    for (const k of dayKeys) {
      dayAcc.step(acc, rec.days[k]);
      if (dayAcc.hit(acc, goal)) { day = k; break; }
    }
    if (!day) day = dayKeys[0] || '';   // 90 天窗口截断找不到具体哪天：退回最早有记录的那天
    return day;
  }
  const seen100 = Object.entries(workVisits)
    .map(([id, rec]) => {
      if (Object.keys((rec && rec.uv) || {}).length < 100) return null;
      const w = works.find(x => x.id === id);
      if (!w || !w.createdAt || chronExcluded(w.author)) return null;
      const day = chronCrossDayOf(rec, {
        init: () => new Set(),
        step: (acc, d) => Object.keys((d && d.uv) || {}).forEach(k => acc.add(k)),
        hit: (acc, g) => acc.size >= g
      }, 100);
      if (!day) return null;
      return { at: day, w };
    })
    .filter(Boolean)
    .sort((a, b) => String(a.at).localeCompare(String(b.at)))[0];
  if (seen100) {
    const who = seen100.w.author ? `（@${seo.esc(displayNameOf(seen100.w.author) || seen100.w.author)}）` : '';
    items.push({
      at: seen100.at + 'T12:00:00+08:00', ico: 'eye',
      text: `《${seo.esc(seen100.w.title)}》被 100 个人看过——第一件破百人围观的作品${who}`
    });
  }

  // —— 第一件「链接被点开 100 次」的作品（visit 口径：真点了访问/试用链接，点详情页不算） ——
  const clicked100 = Object.entries(workActions)
    .map(([id, rec]) => {
      if ((rec && rec.visit || 0) < 100) return null;
      const w = works.find(x => x.id === id);
      if (!w || !w.createdAt || chronExcluded(w.author)) return null;
      const day = chronCrossDayOf(rec, {
        init: () => 0,
        step: (acc, d) => acc + (Number(d && d.visit) || 0),
        hit: (acc, g) => acc >= g
      }, 100);
      if (!day) return null;
      return { at: day, w };
    })
    .filter(Boolean)
    .sort((a, b) => String(a.at).localeCompare(String(b.at)))[0];
  if (clicked100) {
    const who = clicked100.w.author ? `（@${seo.esc(displayNameOf(clicked100.w.author) || clicked100.w.author)}）` : '';
    items.push({
      at: clicked100.at + 'T12:00:00+08:00', ico: 'link',
      text: `《${seo.esc(clicked100.w.title)}》的链接被点开 100 次——第一件「真的有人去用」的作品${who}`
    });
  }

  // —— 首位累计签到满一个月（30 天）的造梦者 ——
  // 坑（2026-11-09 修）：ck.total 是累计签到拿到的**灯火**不是天数——一轮 7 天就能拿 56 盏，
  // 拿它当天数，签满 6 天（41 盏）就会被宣布「坚持一个月」，编年史出现不可能的记录。
  // 天数口径与勋章模块（badgeFacts.ckDays）一致：ck.days 优先，老数据没这个字段时
  // 用积分流水里的 checkin 条目数兜底（上限 60 条，够到 30 天门槛）。
  const ckFull = Object.entries((shareData && shareData.users) || {})
    .map(([uid, rec]) => {
      const ck = (rec && rec.checkin) || {};
      const logs = (Array.isArray(rec && rec.log) ? rec.log : []).filter(e => e && e.kind === 'checkin' && e.t);
      return { uid, ck, days: Math.max(Number(ck.days || 0), logs.length, ck.last ? 1 : 0) };
    })
    .filter(x => x.days >= 30 && x.ck.last)
    .sort((a, b) => String(a.ck.last).localeCompare(String(b.ck.last)))[0];
  if (ckFull) {
    const cu = users.find(u => u.id === ckFull.uid);
    if (cu && !chronExcluded(cu.username)) {
      items.push({
        at: ckFull.ck.last + 'T12:00:00+08:00', ico: 'checkin',
        text: `@${seo.esc(displayNameOf(cu.username) || cu.username)} 累计签到满 30 天——第一位把「每天都来」坚持成一个月的造梦者`
      });
    }
  }

  // —— 首位上架 10 件作品的造梦者 ——
  const byAuthorCnt = new Map();
  ws.forEach(w => {
    if (!w.author || w.anonymous === true || chronExcluded(w.author)) return;   // 匿名发布/匿名账号不算（11-12 站长口径）
    if (!byAuthorCnt.has(w.author)) byAuthorCnt.set(w.author, []);
    byAuthorCnt.get(w.author).push(w);
  });
  const tenAuthor = [...byAuthorCnt.entries()]
    .filter(([, list]) => list.length >= 10)
    .map(([a, list]) => ({ a, tenth: list[9] }))   // ws 已按时间排序，第 10 件即 list[9]
    .sort((x, y) => String(x.tenth.createdAt).localeCompare(String(y.tenth.createdAt)))[0];
  if (tenAuthor) {
    items.push({
      at: tenAuthor.tenth.createdAt, ico: 'viewcard',
      text: `@${seo.esc(displayNameOf(tenAuthor.a) || tenAuthor.a)} 上架了第 10 件作品《${seo.esc(tenAuthor.tenth.title)}》——第一位集齐十件的造梦者`
    });
  }

  // —— 第一次作者下场回复用户留言 ——
  const wByIdMap = new Map(works.map(w => [w.id, w]));
  const firstReply = comments
    .filter(c => c && c.parentId && c.createdAt)
    .map(c => ({ c, w: wByIdMap.get(c.workId) }))
    .filter(x => x.w && !chronExcluded(x.w.author) && commentIsAuthor(x.c, x.w))
    .sort((a, b) => a.c.createdAt - b.c.createdAt)[0];
  if (firstReply) {
    items.push({
      at: new Date(firstReply.c.createdAt).toISOString(), ico: 'chat',
      text: `@${seo.esc(displayNameOf(firstReply.w.author) || firstReply.w.author)} 在《${seo.esc(firstReply.w.title)}》评论区回复了用户的留言——第一次有作者下场答疑`
    });
  }

  // 按真实时间排序：不能拿字符串比——'2026-11-05T10:00+08:00' 会被排到 '2026-11-05T07:47Z' 后面，时间线直接乱掉
  return items.sort((a, b) => new Date(a.at) - new Date(b.at));
}
// ---------- 精选专栏（/column、/column/:slug） ----------
// 站方编辑内容，和首页彻底解耦：独立路由 + 独立 SSR 整页，首页结构一个字节都不动。
// 内容放 content/columns.json 而不是 data/：data/ 在部署包里被排除（运行时数据不进仓库），
// 编辑内容必须跟代码一起发布。读文件按 mtime 缓存，改完刷新即生效，不用重启进程。
const COLUMNS_FILE = path.join(__dirname, 'content', 'columns.json');
let columnsCache = { mtime: 0, data: null };
function columnsData() {
  try {
    const st = fs.statSync(COLUMNS_FILE);
    if (!columnsCache.data || st.mtimeMs !== columnsCache.mtime) {
      const raw = JSON.parse(fs.readFileSync(COLUMNS_FILE, 'utf-8'));
      const topics = (Array.isArray(raw.topics) ? raw.topics : [])
        .filter(t => t && t.slug && t.title && Array.isArray(t.items));
      columnsCache = {
        mtime: st.mtimeMs,
        data: { updatedAt: raw.updatedAt || '', intro: raw.intro || '', topics }
      };
    }
  } catch (e) {
    // 文件缺失或 JSON 写坏：给空专栏，页面自己出空态，不能连累整站启动
  }
  return columnsCache.data || { updatedAt: '', intro: '', topics: [] };
}

// 本月主题征集（2026-12-07）：运营配置的轻量栏目，跟酒馆现有的「发帖分档 / 话题」是两个维度。
// 只在本月内、且配了 title 才返回，过期自动收起（不用人工下线）；按 mtime 缓存，改完刷新即生效。
const MONTHLY_THEME_FILE = path.join(__dirname, 'content', 'monthly-theme.json');
let monthlyThemeCache = { mtime: 0, data: null };
function monthlyThemeData() {
  try {
    const st = fs.statSync(MONTHLY_THEME_FILE);
    if (!monthlyThemeCache.data || st.mtimeMs !== monthlyThemeCache.mtime) {
      const raw = JSON.parse(fs.readFileSync(MONTHLY_THEME_FILE, 'utf8'));
      const nowMonth = new Date().toISOString().slice(0, 7);
      // 取用优先级：顶部 month+title（临时覆盖当月）> schedule["YYYY-MM"]（某年特供）> schedule["MM"]（每年循环）。
      // 预填一整年、按月份号循环，就是为了站长不用每月惦记——全空才不显示。
      let picked = null;
      const pick = (m) => {
        if (!m || !String(m.title || '').trim()) return null;
        return {
          month: nowMonth,
          title: String(m.title).slice(0, 40),
          subtitle: String(m.subtitle || '').slice(0, 80),
          tags: (Array.isArray(m.tags) ? m.tags : []).map(t => String(t || '').trim().slice(0, 20)).filter(Boolean).slice(0, 6)
        };
      };
      if (String(raw.month || '') === nowMonth) picked = pick(raw);
      if (!picked) {
        const sched = (raw.schedule && typeof raw.schedule === 'object' && !Array.isArray(raw.schedule)) ? raw.schedule : {};
        picked = pick(sched[nowMonth]) || pick(sched[nowMonth.slice(5)]);
      }
      monthlyThemeCache = { mtime: st.mtimeMs, data: picked };
    }
  } catch { monthlyThemeCache = { mtime: 0, data: null }; }
  return monthlyThemeCache.data;
}
app.get('/api/monthly-theme', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ theme: monthlyThemeData() });
});

// 分级只做三档，颜色语义固定：首选=绿、值得一试=蓝、特定场景=琥珀
const COLUMN_TIER = { '首选': 'first', '值得一试': 'try', '特定场景': 'scene' };
const COLUMN_CSS = `
.col-wrap { max-width: 980px; }
.col-hero { padding: 8px 0 2px; }
.col-kicker { display: inline-block; font-size: 12.5px; letter-spacing: .06em; color: var(--primary); background: #efeffb; border: 1px solid #dedcfb; border-radius: 999px; padding: 3px 10px; }
.col-hero h1 { font-size: 30px; line-height: 1.32; margin: 12px 0 6px; }
.col-hero .col-sub { font-size: 15px; font-weight: 500; color: var(--text); margin: 0 0 10px; line-height: 1.7; }
.col-hero .col-sum { font-size: 14px; color: var(--muted); line-height: 1.85; max-width: 720px; }
.col-hero-meta { display: flex; flex-wrap: wrap; gap: 6px 16px; margin-top: 12px; font-size: 12.5px; color: var(--muted); }
.col-hero-meta b { color: var(--text); font-weight: 600; }
.col-hero-tip { margin-top: 10px; font-size: 13px; color: var(--muted); }
.col-hero-tip a { color: var(--primary); text-decoration: none; }
.col-hero-tip a:hover { text-decoration: underline; }
.col-tno { font-size: 12px; font-weight: 700; letter-spacing: .1em; color: var(--primary); }
.col-toc { display: flex; flex-wrap: wrap; gap: 8px; margin: 20px 0 4px; }
.col-toc a { font-size: 12.5px; color: var(--muted); text-decoration: none; border: 1px solid var(--border); border-radius: 999px; padding: 4px 10px; background: var(--card); }
.col-toc a:hover { color: var(--primary); border-color: #c9c6f5; }
.col-list { list-style: none; margin: 12px 0 0; padding: 0; display: grid; gap: 14px; }
.col-item { display: grid; grid-template-columns: 44px 1fr; gap: 14px; background: var(--card); border: 1px solid var(--border); border-radius: 16px; padding: 18px 18px 16px; scroll-margin-top: 84px; }
.col-rank { width: 34px; height: 34px; border-radius: 10px; background: #efeffb; color: var(--primary); font-weight: 700; font-size: 14px; display: flex; align-items: center; justify-content: center; }
.col-head { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 10px; }
.col-head h2 { font-size: 18px; line-height: 1.4; }
.col-tier { font-size: 11.5px; font-weight: 600; border-radius: 6px; padding: 2px 7px; white-space: nowrap; }
.col-tier.first { background: #eaf7ef; color: #1f7a45; border: 1px solid #cdeddb; }
.col-tier.try { background: #eef1ff; color: #4149c8; border: 1px solid #d8ddff; }
.col-tier.scene { background: #fff6e8; color: #8a5a12; border: 1px solid #f2e0bd; }
.col-vendor { font-size: 12.5px; color: var(--muted); }
.col-verdict { margin: 8px 0 10px; font-size: 14.5px; line-height: 1.8; color: var(--text); }
.col-plats { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 12px; }
.col-plats span { font-size: 11.5px; color: var(--muted); background: var(--bg); border: 1px solid var(--border); border-radius: 6px; padding: 2px 7px; }
.col-pg { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.col-good, .col-bad { border-radius: 10px; padding: 10px 12px; font-size: 13px; line-height: 1.75; }
.col-good { background: #f4fbf6; border: 1px solid #e0f0e6; }
.col-bad { background: #fdf6f4; border: 1px solid #f2e2dc; }
.col-good b, .col-bad b { display: block; font-size: 12px; letter-spacing: .04em; margin-bottom: 4px; }
.col-good b { color: #1f7a45; }
.col-bad b { color: #a8482e; }
.col-good ul, .col-bad ul { margin: 0; padding-left: 16px; color: #4b5063; }
.col-good li, .col-bad li { margin: 2px 0; }
.col-foot { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; margin-top: 12px; padding-top: 12px; border-top: 1px dashed var(--border); font-size: 12.5px; color: var(--muted); }
.col-foot b { color: var(--text); font-weight: 600; }
.col-ext { margin-left: auto; font-size: 12.5px; font-weight: 600; color: var(--primary); text-decoration: none; border: 1px solid #d8ddff; background: #f4f5ff; border-radius: 8px; padding: 5px 10px; white-space: nowrap; }
.col-ext:hover { background: #ecedff; }
.col-siblings { margin-top: 22px; padding: 16px 18px; background: var(--card); border: 1px solid var(--border); border-radius: 14px; }
.col-siblings h3 { font-size: 14px; margin-bottom: 10px; }
.col-siblings .col-toc { margin: 0; }
.col-note { margin-top: 16px; font-size: 12.5px; line-height: 1.8; color: var(--muted); }
.col-note a { color: var(--primary); }
.col-empty { padding: 60px 0; text-align: center; color: var(--muted); }
/* 总览页的类目分区：一进来就要看见软件名，不能只给类目卡 */
.col-sec { margin: 28px 0 4px; }
.col-sec-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 10px 14px; flex-wrap: wrap; padding-bottom: 10px; margin-bottom: 14px; border-bottom: 1px solid var(--border); }
.col-sec-head h2 { font-size: 20px; line-height: 1.4; display: inline; }
.col-sec-head h2 a { color: inherit; text-decoration: none; }
.col-sec-head h2 a:hover { color: var(--primary); }
.col-sec-sub { font-size: 13px; color: var(--muted); margin-top: 5px; }
.col-sec-more { font-size: 12.5px; font-weight: 600; color: var(--primary); text-decoration: none; white-space: nowrap; }
.col-briefs { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.col-brief { display: block; background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 13px 14px; text-decoration: none; color: inherit; transition: border-color .16s, box-shadow .16s; }
.col-brief:hover { border-color: #c9c6f5; box-shadow: 0 6px 18px rgba(91, 91, 214, .08); }
.col-brief-top { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-bottom: 5px; }
.col-brief h3 { font-size: 15.5px; line-height: 1.4; }
.col-brief p { font-size: 12.8px; color: var(--muted); line-height: 1.72; margin: 0; }
.col-brief-meta { display: flex; flex-wrap: wrap; gap: 4px 10px; margin-top: 9px; font-size: 11.5px; color: #9aa0b3; }
@media (max-width: 640px) {
  .col-hero h1 { font-size: 24px; }
  .col-item { grid-template-columns: 1fr; gap: 10px; padding: 16px; }
  .col-rank { width: 28px; height: 28px; font-size: 13px; }
  .col-pg { grid-template-columns: 1fr; }
  .col-briefs { grid-template-columns: 1fr; }
  .col-ext { margin-left: 0; }
}
`;
const colDate = iso => {
  const s = String(iso || '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s.replace(/-/g, '.') : '';
};
const colPlats = it => (Array.isArray(it.platforms) ? it.platforms : [])
  .map(p => `<span>${seo.esc(p)}</span>`).join('');

// 专栏总览：类目卡片
app.get('/column', (req, res) => {
  const base = seo.baseUrl(req);
  const data = columnsData();
  const topics = data.topics;
  const total = topics.reduce((n, t) => n + t.items.length, 0);
  const headHtml = seo.head({
    title: `精选专栏 - 编辑实际用过的软件清单，按类目更新 - ${seo.SITE_NAME}`,
    description: truncateText(
      `精选专栏：编辑按类目挑的软件清单，覆盖效率办公、笔记知识库、设计创作、开发工具、AI 工具与团队协作，每个类目只留用得住的几个，排在前面的更推荐。`, 150),
    keywords: '软件推荐,软件精选,效率软件,办公软件,设计工具,开发工具,AI工具,团队协作,知识库,选型',
    canonical: base + '/column',
    type: 'website',
    // hreflang 互指（2026-12-03 /en）：英文专栏索引是 /en/column
    alternates: seo.langAlternates('/column', '/en/column'),
    jsonLd: [
      seo.breadcrumbLd(base, [{ name: '首页', href: '/' }, { name: '精选专栏' }]),
      {
        '@context': 'https://schema.org', '@type': 'CollectionPage',
        name: '精选专栏', url: base + '/column',
        description: '站方编辑按类目挑选的软件清单',
        hasPart: topics.map(t => ({
          '@type': 'WebPage', name: t.title, url: `${base}/column/${t.slug}`
        }))
      }
    ]
  });
  const block = `<div id="seoContent" class="seo-wrap col-wrap">
  <style>${COLUMN_CSS}</style>
  ${seo.breadcrumbHtml(base, [{ name: '首页', href: '/' }, { name: '精选专栏' }])}
  <div class="col-hero">
    <span class="col-kicker">编辑精选</span>
    <h1>${seo.svgIco('sparkle')} 精选专栏</h1>
    <p class="col-sub">按类目挑软件，一个类目只留用得住的几个。</p>
    <p class="col-sum">${seo.esc(data.intro)}</p>
    <div class="col-hero-meta">
      <span><b>${topics.length}</b> 个类目</span>
      <span><b>${total}</b> 款软件</span>
      ${data.updatedAt ? `<span>整体更新于 ${seo.esc(colDate(data.updatedAt))}</span>` : ''}
    </div>
    <p class="col-hero-tip">你也有好用的想推荐？<a href="/?feedback=1">提交给我们</a>，合适的会收进对应类目。</p>
  </div>
  ${topics.length ? `<nav class="col-toc" aria-label="类目导航">
    ${topics.map(t => `<a href="#${seo.esc(t.slug)}">${seo.esc(t.no || '')} ${seo.esc(t.title)}</a>`).join('')}
  </nav>
  ${topics.map(t => `<section class="col-sec" id="${seo.esc(t.slug)}">
    <div class="col-sec-head">
      <div>
        <span class="col-tno">${seo.esc(t.no || '')}</span>
        <h2><a href="/column/${seo.esc(t.slug)}">${seo.esc(t.title)}</a></h2>
        <p class="col-sec-sub">${seo.esc(t.subtitle || '')}</p>
      </div>
      <a class="col-sec-more" href="/column/${seo.esc(t.slug)}">${t.items.length} 款 · 完整评价 →</a>
    </div>
    <div class="col-briefs">
      ${t.items.map((it, i) => {
        const tier = COLUMN_TIER[it.tier] || 'try';
        return `<a class="col-brief" href="/column/${seo.esc(t.slug)}#s-${i + 1}">
        <div class="col-brief-top">
          <h3>${seo.esc(it.name)}</h3>
          <span class="col-tier ${tier}">${seo.esc(it.tier || '值得一试')}</span>
        </div>
        <p>${seo.esc(it.verdict || '')}</p>
        <div class="col-brief-meta">
          ${it.vendor ? `<span>${seo.esc(it.vendor)}</span>` : ''}
          ${it.platforms && it.platforms.length ? `<span>${seo.esc(it.platforms.slice(0, 3).join(' / '))}</span>` : ''}
        </div>
      </a>`;
      }).join('')}
    </div>
  </section>`).join('')}` : '<p class="col-empty">专栏内容还在整理中。</p>'}
  <p class="col-note">名单顺序就是推荐顺序，排在前面的更推荐。站内带「广告」角标的是单独的投放位，跟这份名单无关。<br />
  发现信息过期或写错了？<a href="/?feedback=1">告诉我们</a>，核实后会更新对应类目的日期。</p>
  <p class="seo-more"><a class="btn-ghost" href="/">← 返回首页</a></p>
</div>`;
  sendHtml(res, shell(headHtml, block));
});

// 专栏详情：一个类目一页
app.get('/column/:slug', (req, res) => {
  const base = seo.baseUrl(req);
  const data = columnsData();
  const topic = data.topics.find(t => t.slug === req.params.slug);
  if (!topic) {
    const headHtml = seo.head({
      title: `专栏不存在 - ${seo.SITE_NAME}`,
      description: '这个专栏还没有发布。',
      canonical: base + '/column',
      noindex: true
    });
    return sendHtml(res, shell(headHtml, notFoundBlock(base)), 404);
  }
  const items = topic.items.filter(it => it && it.name);
  const pageUrl = base + '/column/' + encodeURIComponent(topic.slug);
  const others = data.topics.filter(t => t.slug !== topic.slug);
  const headHtml = seo.head({
    title: `${topic.title}精选软件清单 - 编辑实际用过的评价与建议 - ${seo.SITE_NAME}`,
    description: truncateText(
      `${topic.summary || topic.subtitle || ''}本类目精选 ${items.length} 款：${items.map(i => i.name).join('、')}。`, 150),
    keywords: [topic.title, `${topic.title}软件`, '软件推荐', '软件选型', ...(topic.tags || [])].join(','),
    canonical: pageUrl,
    type: 'article',
    publishedTime: topic.updatedAt || data.updatedAt || '',
    modifiedTime: topic.updatedAt || data.updatedAt || '',
    jsonLd: [
      seo.breadcrumbLd(base, [{ name: '首页', href: '/' }, { name: '精选专栏', href: '/column' }, { name: topic.title }]),
      {
        '@context': 'https://schema.org', '@type': 'ItemList',
        name: `${topic.title}精选软件`,
        url: pageUrl,
        numberOfItems: items.length,
        itemListOrder: 'https://schema.org/ItemListOrderAscending',
        // 只挂能核实的事实（名称/厂商/平台），不编造用户评分——虚假 aggregateRating 会被搜索引擎判罚
        itemListElement: items.map((it, i) => ({
          '@type': 'ListItem',
          position: i + 1,
          item: {
            '@type': 'SoftwareApplication',
            name: it.name,
            applicationCategory: 'BusinessApplication',
            operatingSystem: (it.platforms || []).join(', '),
            publisher: { '@type': 'Organization', name: it.vendor || it.name }
          }
        }))
      }
    ]
  });
  const block = `<div id="seoContent" class="seo-wrap col-wrap">
  <style>${COLUMN_CSS}</style>
  ${seo.breadcrumbHtml(base, [{ name: '首页', href: '/' }, { name: '精选专栏', href: '/column' }, { name: topic.title }])}
  <div class="col-hero">
    <span class="col-kicker">精选 · ${seo.esc(topic.no || '')}</span>
    <h1>${seo.esc(topic.title)}</h1>
    <p class="col-sub">${seo.esc(topic.subtitle || '')}</p>
    <p class="col-sum">${seo.esc(topic.summary || '')}</p>
    <div class="col-hero-meta">
      <span><b>${items.length}</b> 款</span>
      ${topic.updatedAt ? `<span>更新于 ${seo.esc(colDate(topic.updatedAt))}</span>` : ''}
      <span>顺序即推荐顺序</span>
    </div>
  </div>
  <nav class="col-toc" aria-label="本页目录">
    ${items.map((it, i) => `<a href="#s-${i + 1}">${i + 1}. ${seo.esc(it.name)}</a>`).join('')}
  </nav>
  <ol class="col-list">
    ${items.map((it, i) => {
      const tier = COLUMN_TIER[it.tier] || 'try';
      const good = (it.good || []).map(x => `<li>${seo.esc(x)}</li>`).join('');
      const bad = (it.bad || []).map(x => `<li>${seo.esc(x)}</li>`).join('');
      return `<li class="col-item" id="s-${i + 1}">
      <div class="col-rank">${i + 1}</div>
      <div>
        <div class="col-head">
          <h2>${seo.esc(it.name)}</h2>
          <span class="col-tier ${tier}">${seo.esc(it.tier || '值得一试')}</span>
          ${it.vendor ? `<span class="col-vendor">${seo.esc(it.vendor)}</span>` : ''}
        </div>
        <p class="col-verdict">${seo.esc(it.verdict || '')}</p>
        ${it.platforms && it.platforms.length ? `<div class="col-plats">${colPlats(it)}</div>` : ''}
        ${good || bad ? `<div class="col-pg">
          ${good ? `<div class="col-good"><b>好在</b><ul>${good}</ul></div>` : ''}
          ${bad ? `<div class="col-bad"><b>注意</b><ul>${bad}</ul></div>` : ''}
        </div>` : ''}
        <div class="col-foot">
          ${it.for ? `<span><b>适合</b> ${seo.esc(it.for)}</span>` : ''}
          ${it.pricing ? `<span><b>价格</b> ${seo.esc(it.pricing)}</span>` : ''}
          ${it.url ? `<a class="col-ext" href="${seo.esc(it.url)}" target="_blank" rel="noopener nofollow">产品主页 ↗</a>` : ''}
        </div>
      </div>
    </li>`;
    }).join('') || '<li class="col-empty">这个类目还在整理中。</li>'}
  </ol>
  ${others.length ? `<div class="col-siblings">
    <h3>其他专栏</h3>
    <nav class="col-toc">${others.map(t => `<a href="/column/${seo.esc(t.slug)}">${seo.esc(t.title)}</a>`).join('')}</nav>
  </div>` : ''}
  <p class="col-note">信息更新于 ${seo.esc(colDate(topic.updatedAt) || colDate(data.updatedAt) || '—')}，价格与功能以各产品主页为准。<br />
  这里只写编辑自己的使用判断；写错了或版本已变，<a href="/?feedback=1">告诉我们</a>。</p>
  <p class="seo-more"><a class="btn-ghost" href="/column">← 全部专栏</a></p>
</div>`;
  sendHtml(res, shell(headHtml, block));
});

app.get('/chronicle', (req, res) => {
  const base = seo.baseUrl(req);
  const items = buildChronicleItems();
  const headHtml = seo.head({
    title: `造梦编年史 - 造梦橱窗上线以来的大事记与更新回顾 - ${seo.SITE_NAME}`,
    description: '造梦橱窗编年史：记下站点的每一个「第一次」和每一级台阶——第一件上架作品、第一位开源作者、第 100 位造梦者、累计访问人数破千/破万、小程序上架、桌面 PWA 上线，这些属于站点自己的日子都在这条时间线上。',
    keywords: '造梦编年史,大事记,站点历史,荣誉徽章,灯火,造梦橱窗,GitHub原创作者',
    canonical: base + '/chronicle',
    type: 'website',
    jsonLd: [
      seo.breadcrumbLd(base, [{ name: '首页', href: '/' }, { name: '造梦编年史' }]),
      {
        '@context': 'https://schema.org', '@type': 'ItemList',
        name: '造梦橱窗编年史', url: base + '/chronicle',
        numberOfItems: items.length
      }
    ]
  });
  // 日历化（2026-12-07 站长）：与 /stars 同一套「所有月份 SSR + 内联 JS 只切显隐」做法。
  // 事件按东八区落到具体某一天；同一天多条全列、正文不截断（编年史的段落本来就是完整句子）。
  // 月份补齐中间空档，翻月才连续；数组旧→新，默认停最早月（编年史从头看起，2026-12-07 站长改）。
  const dayMap = {};
  for (const it of items) {
    const ms = new Date(it.at).getTime();
    if (!Number.isFinite(ms)) continue;
    const day = new Date(ms + 8 * 3600000).toISOString().slice(0, 10);
    (dayMap[day] || (dayMap[day] = [])).push(it);
  }
  const monthKeys = Object.keys(dayMap).map(d => d.slice(0, 7)).sort();
  if (monthKeys.length) {
    const all = [];
    let [y, m] = monthKeys[0].split('-').map(Number);
    const [ey, em] = monthKeys[monthKeys.length - 1].split('-').map(Number);
    while (y < ey || (y === ey && m <= em)) {
      all.push(String(y) + '-' + String(m).padStart(2, '0'));
      m++; if (m > 12) { m = 1; y++; }
    }
    monthKeys.length = 0;
    monthKeys.push(...all);
  }
  const monthLabel = mk => `${mk.slice(0, 4)} 年 ${Number(mk.slice(5, 7))} 月`;
  const calHtml = mk => {
    const y = Number(mk.slice(0, 4)), m = Number(mk.slice(5, 7));
    const firstWd = new Date(mk + '-01T12:00:00+08:00').getUTCDay();
    const dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
    let cells = ['日', '一', '二', '三', '四', '五', '六'].map(w => `<span class="chr-cal-w">${w}</span>`).join('');
    for (let i = 0; i < firstWd; i++) cells += '<span class="chr-cal-d blank"></span>';
    for (let d = 1; d <= dim; d++) {
      const day = mk + '-' + String(d).padStart(2, '0');
      const evs = dayMap[day];
      if (evs && evs.length) {
        cells += `<div class="chr-cal-d on">
          <span class="chr-cd-top"><b>${d}</b><em>${evs.length} 件大事</em></span>
          ${evs.map(it => `<div class="chr-cd-ev"><span class="chr-ev-ico">${seo.svgIco(it.ico)}</span><span class="chr-ev-text">${it.text}</span></div>`).join('')}
        </div>`;
      } else {
        cells += `<span class="chr-cal-d"><span class="chr-cd-top"><b>${d}</b></span></span>`;
      }
    }
    return `<div class="chr-cal" data-month="${mk}">${cells}</div>`;
  };
  const calMonthsHtml = monthKeys.map((mk, i) => {
    const days = Object.keys(dayMap).filter(d => d.slice(0, 7) === mk).sort();
    const cnt = days.reduce((n, d) => n + dayMap[d].length, 0);
    // 手机端专用：格子只有约 50px 宽，中文长句会逐字竖排。日历格子在那儿收成「日期 + 图标」概览，
    // 完整句子放到日历下方的当月列表里读；PC 端这张列表隐藏，仍是格子里直接读全文。
    const listHtml = days.map(day => `
      <div class="chr-ml-day" id="chr-ev-${day}">
        <b>${Number(day.slice(5, 7))} 月 ${Number(day.slice(8, 10))} 日<span>${dayMap[day].length} 件大事</span></b>
        ${dayMap[day].map(it => `<div class="chr-cd-ev"><span class="chr-ev-ico">${seo.svgIco(it.ico)}</span><span class="chr-ev-text">${it.text}</span></div>`).join('')}
      </div>`).join('');
    return `
  <div class="chr-cal-month" data-i="${i}"${i === 0 ? '' : ' hidden'}>
    <div class="chr-cal-cap">${monthLabel(mk)}<span>${cnt} 件大事</span></div>
    ${calHtml(mk)}
    <div class="chr-month-list">${listHtml}</div>
  </div>`;
  }).join('');
  // 列表视图（2026-12-08 站长）：把同一批事件按时间从旧到新排成一条时间线，从上到下读。
  // 与日历共用 items 数据、共用全局 .chron-list 样式，只是换一种查看方式；两套都 SSR 输出，JS 只切显隐。
  const timelineHtml = items.map(it => `<li class="chron-item">
      <span class="chron-dot">${seo.svgIco(it.ico)}</span>
      <div class="chron-main">
        <div class="chron-date">${seo.esc(chronDate(it.at))}</div>
        <div class="chron-text">${it.text}</div>
      </div>
    </li>`).join('') || '<li class="empty"><p>编年史还在写第一行……</p></li>';

  const block = `<div id="seoContent" class="seo-wrap chron-page">
  <style>
  /* 与 /stars 日历同一套宽度/配色口径：横向 padding 归零，边缘对齐 site-header */
  .chron-page{max-width:1260px;margin:0 auto;padding:0 0 48px}
  .chron-page .chr-mh{font-size:15px;font-weight:600;margin:0;padding:18px 0 0;color:var(--text)}
  .chron-page .chr-cal-nav{display:flex;align-items:center;gap:10px;margin:14px 0 12px;flex-wrap:wrap}
  .chron-page .chr-cal-nav button{font-size:13px;padding:5px 12px;border:1px solid var(--border);border-radius:8px;background:#fff;color:var(--text);cursor:pointer;line-height:1.5}
  .chron-page .chr-cal-nav button:disabled{opacity:.4;cursor:default}
  .chron-page .chr-cal-nav button:focus-visible{outline:2px solid var(--primary);outline-offset:2px}
  .chron-page .chr-cal-month{width:100%}
  .chron-page .chr-cal-cap{font-size:15px;font-weight:600;margin:0 0 10px;padding-left:10px;border-left:3px solid #f59e0b;display:flex;align-items:baseline;gap:10px}
  .chron-page .chr-cal-cap span{font-size:11.5px;font-weight:400;color:var(--muted)}
  .chron-page .chr-cal{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:6px}
  .chron-page .chr-cal-w{font-size:11.5px;color:#9ca3af;text-align:center;padding:2px 0 4px}
  /* 不设 overflow:hidden：编年史是完整句子，长文必须能撑开格子读完 */
  .chron-page .chr-cal-d{display:flex;flex-direction:column;gap:6px;min-height:120px;border-radius:9px;border:0.5px solid #eef0f2;padding:6px 7px;font-size:12px;color:#c3c7cf;background:#fafbfc}
  .chron-page .chr-cd-top{display:flex;align-items:center;justify-content:space-between;gap:4px;font-size:11px;font-variant-numeric:tabular-nums}
  .chron-page .chr-cd-top b{font-weight:600;color:#9ca3af}
  .chron-page .chr-cd-top em{font-style:normal;font-size:10px;line-height:1.4;color:#b45309;background:#fde68a;border-radius:999px;padding:0 5px;white-space:nowrap}
  .chron-page .chr-cal-d.on{background:#fffbeb;border-color:#fde68a}
  .chron-page .chr-cal-d.blank{background:transparent;border-color:transparent}
  .chron-page .chr-cd-ev{display:flex;gap:5px;align-items:flex-start;color:var(--text);line-height:1.5}
  .chron-page .chr-ev-ico{width:18px;height:18px;flex:0 0 18px;border-radius:5px;background:#fef3c7;color:#b45309;display:flex;align-items:center;justify-content:center;margin-top:1px}
  .chron-page .chr-ev-ico svg{width:12px;height:12px}
  .chron-page .chr-ev-text{min-width:0;overflow-wrap:anywhere;font-size:12px}
  .chron-page .chr-ev-text a{color:var(--primary);text-decoration:none}
  .chron-page .chr-ev-text a:hover{text-decoration:underline}
  /* 当月完整列表：PC 隐藏（格子里已经能读全文），窄屏才显示 */
  .chron-page .chr-month-list{display:none}
  @media(max-width:640px){
    .chron-page .chr-cal{gap:3px}
    .chron-page .chr-cal-d{min-height:64px;padding:4px 4px;gap:3px}
    .chron-page .chr-cd-top em{font-size:9px}
    /* 格子里的长句隐藏，只留图标做「哪天有大事」的概览；全文走下方列表 */
    .chron-page .chr-cal-d.on .chr-ev-text{display:none}
    .chron-page .chr-cal-d.on .chr-cd-ev{display:inline-flex;gap:2px}
    .chron-page .chr-ev-ico{width:14px;height:14px;flex-basis:14px;border-radius:4px}
    .chron-page .chr-ev-ico svg{width:9px;height:9px}
    .chron-page .chr-cal-nav button{font-size:12px;padding:4px 9px}
    .chron-page .chr-month-list{display:block;margin-top:16px}
    .chron-page .chr-ml-day{background:#fffbeb;border:1px solid #fde68a;border-radius:10px;padding:10px 12px;margin-bottom:8px;display:flex;flex-direction:column;gap:7px}
    .chron-page .chr-ml-day>b{font-size:12.5px;color:#b45309;display:flex;align-items:baseline;gap:8px}
    .chron-page .chr-ml-day>b span{font-size:10.5px;font-weight:400;color:var(--muted)}
    .chron-page .chr-ml-day .chr-ev-text{font-size:12px;line-height:1.7}
  }
  /* 查看方式切换（2026-12-08）：日历 / 列表 两套胶囊，沿用站内 .view-toggle 的圆角配色口径 */
  .chron-page .chr-view-sw{display:inline-flex;gap:2px;padding:3px;background:var(--tk94);border-radius:999px;margin:16px 0 2px}
  .chron-page .chr-view-sw button{height:30px;padding:0 14px;border:0;border-radius:999px;background:transparent;color:var(--muted);font-size:13px;cursor:pointer;display:inline-flex;align-items:center;gap:6px;line-height:1;transition:background .15s,color .15s,box-shadow .15s}
  .chron-page .chr-view-sw button:hover{color:var(--primary)}
  .chron-page .chr-view-sw button.active{background:#fff;color:var(--primary);font-weight:600;box-shadow:0 1px 4px rgba(60,60,120,.14)}
  .chron-page .chr-view-sw button:focus-visible{outline:2px solid var(--primary);outline-offset:2px}
  .chron-page .chr-view-sw button .ico{display:inline-flex;align-items:center}
  .chron-page .chr-view-sw button .ico svg{width:15px;height:15px}
  /* 列表视图：给时间线一个舒服的阅读宽度，别被日历的 1260px 拉散 */
  .chron-page .chr-timeline{max-width:820px}
  .chron-page .chr-timeline[hidden]{display:none}
  .chron-page .chr-cal-view[hidden]{display:none}
  </style>
  ${seo.breadcrumbHtml(base, [{ name: '首页', href: '/' }, { name: '造梦编年史' }])}
  <div class="page-head">
    <h1>${seo.svgIco('sparkle')} 造梦编年史</h1>
    <p>记录造梦橱窗的每一个「第一次」和每一级台阶：第一件作品、第一位开源作者、第 100 位造梦者、小程序上架……属于全站的日子都记在这儿。默认按「列表查看」从上到下顺着时间读，也可以切到「日历查看」按月份翻。</p>
  </div>
  <div class="chr-view-sw" role="tablist" aria-label="编年史查看方式">
    <button type="button" id="chrTabCal" role="tab" aria-selected="false" aria-controls="chrCalView">${seo.svgIco('calendar')} 日历查看</button>
    <button type="button" id="chrTabList" class="active" role="tab" aria-selected="true" aria-controls="chrTimeline">${seo.svgIco('viewlist')} 列表查看</button>
  </div>
  <div class="chr-cal-view" id="chrCalView" role="tabpanel" aria-labelledby="chrTabCal" hidden>
    <h3 class="chr-mh">大事记日历</h3>
    <div class="chr-cal-nav">
      <button type="button" id="chrCalPrev" aria-label="上一个月" disabled>‹ 上一月</button>
      <span id="chrCalLabel" style="font-size:13px;color:var(--muted);min-width:96px;text-align:center"></span>
      <button type="button" id="chrCalNext" aria-label="下一个月">下一月 ›</button>
    </div>
    ${calMonthsHtml || '<p class="chr-empty">编年史还在写第一行……</p>'}
  </div>
  <div class="chr-timeline" id="chrTimeline" role="tabpanel" aria-labelledby="chrTabList">
    <h3 class="chr-mh">大事记时间线</h3>
    <ol class="chron-list">${timelineHtml}</ol>
  </div>
  <p class="chron-note">${seo.svgIco('chat')} 你也有想法？<a href="/?feedback=1">随时提给我们</a>——下一个被记进编年史的日子，也许就是你的作品带来的。</p>
  <p class="seo-more"><a class="btn-ghost" href="/">← 返回首页</a></p>
  <script>
  (function(){
    // 查看方式切换（2026-12-08）：日历 / 列表；两套都已 SSR 输出，这里只切显隐 + 记本机偏好
    var tabCal = document.getElementById('chrTabCal');
    var tabList = document.getElementById('chrTabList');
    var calView = document.getElementById('chrCalView');
    var timeline = document.getElementById('chrTimeline');
    function setView(which){
      // 2026-12-12 站长：默认「列表查看」，日历改成手动切
      var isList = which !== 'cal';
      calView.hidden = isList;
      timeline.hidden = !isList;
      tabCal.classList.toggle('active', !isList);
      tabList.classList.toggle('active', isList);
      tabCal.setAttribute('aria-selected', isList ? 'false' : 'true');
      tabList.setAttribute('aria-selected', isList ? 'true' : 'false');
    }
    var KEY = 'zm-chron-view';
    var saved = '';
    try { saved = localStorage.getItem(KEY) || ''; } catch(e){}
    // 本机手动切过日历才回到日历，否则一律列表（SSR 默认也是列表）
    setView(saved === 'cal' ? 'cal' : 'list');
    if (tabCal) tabCal.onclick = function(){ setView('cal'); try { localStorage.setItem(KEY, 'cal'); } catch(e){} };
    if (tabList) tabList.onclick = function(){ setView('list'); try { localStorage.setItem(KEY, 'list'); } catch(e){} };

    var panels = document.querySelectorAll('.chr-cal-month');
    if (!panels.length) return;
    var label = document.getElementById('chrCalLabel');
    var prev = document.getElementById('chrCalPrev');
    var next = document.getElementById('chrCalNext');
    var n = panels.length;
    var i = 0;   // 默认最早月：编年史从第一天看起（数组按旧→新排，2026-12-07 站长改）
    function show(k){
      i = Math.max(0, Math.min(n - 1, k));
      for (var j = 0; j < n; j++) panels[j].hidden = (j !== i);
      var cap = panels[i].querySelector('.chr-cal-cap');
      label.textContent = cap ? cap.firstChild.textContent.trim() : '';
      prev.disabled = i === 0;
      next.disabled = i === n - 1;
    }
    if (prev) prev.onclick = function(){ show(i - 1); };
    if (next) next.onclick = function(){ show(i + 1); };
    show(i);
  })();
  </script>
</div>`;
  sendHtml(res, shell(headHtml, block)); // 全量渲染：低流量页，真人也能直接看，利于收录
});

// 安装到桌面（PWA）+ 小程序码：全站通告的落地页（2026-11-06 新增）
// 站长要求：通知别每次都往编年史引流，单独给一个「装到桌面」的页，底部带小程序码
app.get('/install', (req, res) => {
  const base = seo.baseUrl(req);
  const headHtml = seo.head({
    title: `安装到桌面 - 把造梦橱窗像 App 一样装进手机和电脑（PWA 教程） - ${seo.SITE_NAME}`,
    description: '把造梦橱窗装到手机桌面：iPhone 在 Safari 里点底部「···」→「共享」→「添加到主屏幕」，安卓用 Chrome/Edge「添加到主屏幕」，以后点图标直接进来。用桌面图标登录打开还送 200 盏灯火；页面顶部有小程序码，扫码直达「造梦橱窗」小程序。',
    keywords: '造梦橱窗,安装到桌面,添加到主屏幕,PWA,桌面应用,小程序码,造梦橱窗小程序',
    canonical: base + '/install',
    type: 'website',
    jsonLd: [seo.breadcrumbLd(base, [{ name: '首页', href: '/' }, { name: '安装到桌面' }])]
  });
  const block = `<div id="seoContent" class="seo-wrap install-wrap">
  <style>
    .install-wrap { max-width: 880px; }
    .install-wrap .page-head p { line-height: 1.8; }
    .ins-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 14px; margin: 18px 0 14px; }
    .ins-card { background: #fff; border: 1px solid #e8e8f0; border-radius: 14px; padding: 16px 18px 18px; }
    .ins-ico { width: 36px; height: 36px; border-radius: 10px; background: #f3f0ff; color: #6b4ce6; display: flex; align-items: center; justify-content: center; }
    .ins-ico svg { width: 20px; height: 20px; }
    .ins-card h3 { margin: 10px 0 6px; font-size: 16px; }
    .ins-card p { margin: 0; font-size: 13.5px; line-height: 1.75; color: #5b5f72; }
    .ins-step { display: block; margin-top: 6px; }
    .ins-step b { color: #2b2e3f; }
    .ins-hint { margin-top: 8px !important; font-size: 12.5px !important; color: #8a8fa3 !important; line-height: 1.6; }
    .ins-hint b { color: #5b5f72; }
    .ins-native-row { margin: 4px 0 14px; display: flex; gap: 12px; align-items: center; flex-wrap: wrap; }
    .ins-native-hint { font-size: 13px; color: #8a8fa3; }
    .ins-tip { font-size: 13px; color: #6b5a2a; background: #fff8e6; border: 1px solid #f0e3b8; border-radius: 12px; padding: 10px 14px; margin: 0 0 16px; line-height: 1.7; }
    .ins-done { display: none; font-size: 13px; color: #2f7d4f; background: #eef8f1; border: 1px solid #cdead6; border-radius: 12px; padding: 10px 14px; margin: 0 0 16px; }
    .ins-mini { display: flex; gap: 18px; align-items: center; background: #fff; border: 1px solid #e8e8f0; border-radius: 14px; padding: 16px 18px; margin-top: 6px; }
    .ins-mini-qr { flex: none; width: 150px; height: 150px; border-radius: 10px; background: #f5f5fa; }
    .ins-mini h3 { margin: 0 0 6px; font-size: 16px; }
    .ins-mini p { margin: 0; font-size: 13.5px; line-height: 1.75; color: #5b5f72; }
    .ins-mini-good { margin: 8px 0 0 !important; font-size: 13px !important; line-height: 1.7 !important; color: #1f6340 !important; background: #eef8f1; border: 1px solid #cdead6; border-radius: 8px; padding: 8px 10px; }
    /* iOS 三步示意图（2026-11-27）：真实流程是底部「···」→ 弹框「共享」→「添加到主屏幕」，
       旧文案写的「底部中间的分享按钮」在现在的 iOS Safari 里找不到，用户照着做会卡住。 */
    .ins-card-ios { grid-column: 1 / -1; }
    .ins-ios-lead { margin: 0; font-size: 13.5px; line-height: 1.75; color: #5b5f72; }
    .ins-ios-step { margin-top: 16px; }
    .ins-ios-cap { margin: 0 0 10px; font-size: 14.5px; line-height: 1.6; color: #2b2e3f; }
    .ins-blue { color: #1667d9; font-weight: 700; }
    .ins-mock { background: #f5f5f8; border: 1px solid #ececf3; border-radius: 14px; padding: 16px 14px; display: flex; justify-content: center; }
    /* 示意一：Safari 底部地址栏，右侧「···」是要按的那个 */
    .ins-addr { width: 100%; max-width: 460px; display: flex; align-items: center; gap: 10px; }
    .ins-addr-back, .ins-addr-more { flex: none; width: 46px; height: 46px; border-radius: 50%; background: #fff; border: 1px solid #e2e2ea; display: flex; align-items: center; justify-content: center; color: #1667d9; }
    .ins-addr-more { border: 2px solid #1667d9; font-size: 19px; font-weight: 700; letter-spacing: 2px; padding-bottom: 8px; }
    .ins-addr-pill { flex: 1; height: 46px; border-radius: 23px; background: #fff; border: 1px solid #e2e2ea; display: flex; align-items: center; justify-content: center; gap: 8px; font-size: 14.5px; color: #333; }
    /* 示意二 / 三：弹框菜单，蓝框是要点的那个 */
    .ins-pop { width: 100%; max-width: 460px; background: #fff; border-radius: 16px; padding: 10px; box-shadow: 0 10px 26px rgba(30, 30, 60, .14); display: flex; flex-direction: column; gap: 4px; }
    .ins-pop-item { display: flex; align-items: center; gap: 14px; font-size: 15.5px; color: #222; padding: 13px 14px; border-radius: 12px; border: 2px solid transparent; }
    .ins-pop-item.is-hot { border-color: #1667d9; color: #111; font-weight: 600; }
    .ins-pop-item .ins-pi-ico { flex: none; width: 22px; height: 22px; display: flex; align-items: center; justify-content: center; color: #333; }
    .ins-pop-item .ins-pi-ico svg { width: 20px; height: 20px; }
    @media (max-width: 560px) { .ins-mini { flex-direction: column; align-items: flex-start; } }
  </style>
  ${seo.breadcrumbHtml(base, [{ name: '首页', href: '/' }, { name: '安装到桌面' }])}
  <div class="page-head">
    <h1>${seo.svgIco('mobile')} 把造梦橱窗装到桌面</h1>
    <p>装好之后是独立窗口、点图标直达，不用再从浏览器收藏里翻。<br />
    用装好的图标打开并登录，还能领 <b>200 盏灯火</b>奖励（一次性）。</p>
  </div>
  <div class="ins-mini">
    <img id="insMiniQr" class="ins-mini-qr" alt="造梦橱窗小程序码" />
    <div>
      <h3>${seo.svgIco('mini')} 微信扫一扫，直接进小程序</h3>
      <p>「造梦橱窗」小程序已上架，扫码即达；随小程序一起上线 3 个站内小程序推荐位，作品推荐能投给更精准的用户：他们可以在小程序里一键复制 App Store / 安卓下载链接，也可以直接扫码走进你的小程序，当场玩一遍。</p>
      <p class="ins-mini-good"><b>利好小程序、App 开发者</b>：作品在微信里被刷到，用户扫一下就直接进你的产品，不用再让他们去应用商店里搜名字——推荐位买的就是这一步的距离。</p>
    </div>
  </div>
  <div class="ins-grid">
    <div class="ins-card ins-card-ios">
      <div class="ins-ico">${seo.svgIco('ios')}</div>
      <h3>iPhone / iPad</h3>
      <p class="ins-ios-lead">用 <b>Safari</b> 打开本站（微信里请先点右上角「···」→「在浏览器中打开」），然后照着下面三步装：</p>
      <div class="ins-ios-step">
        <p class="ins-ios-cap"><span class="ins-blue">第一步</span>：点击底部地址栏右侧的「···」按钮</p>
        <div class="ins-mock">
          <div class="ins-addr">
            <span class="ins-addr-back" aria-hidden="true"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg></span>
            <span class="ins-addr-pill"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="4" y="4" width="16" height="16" rx="3"/><line x1="4" y1="9" x2="20" y2="9"/></svg>zm94.com</span>
            <span class="ins-addr-more" aria-hidden="true">···</span>
          </div>
        </div>
      </div>
      <div class="ins-ios-step">
        <p class="ins-ios-cap"><span class="ins-blue">第二步</span>：在弹出的菜单里点「共享」</p>
        <div class="ins-mock">
          <div class="ins-pop">
            <div class="ins-pop-item is-hot"><span class="ins-pi-ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 15V4"/><path d="M8 7l4-4 4 4"/><path d="M5 12v7a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-7"/></svg></span>共享</div>
            <div class="ins-pop-item"><span class="ins-pi-ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 4h12v17l-6-4-6 4z"/></svg></span>添加到「书签」</div>
            <div class="ins-pop-item"><span class="ins-pi-ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 6c-2-1.5-4.5-2-8-2v14c3.5 0 6 .5 8 2 2-1.5 4.5-2 8-2V4c-3.5 0-6 .5-8 2z"/><line x1="12" y1="6" x2="12" y2="20"/></svg></span>将书签添加至…</div>
          </div>
        </div>
      </div>
      <div class="ins-ios-step">
        <p class="ins-ios-cap"><span class="ins-blue">第三步</span>：在弹框里继续点「<b>添加到主屏幕</b>」→ 确认</p>
        <div class="ins-mock">
          <div class="ins-pop">
            <div class="ins-pop-item"><span class="ins-pi-ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 10l2 2 4-4"/><path d="M8 16h8"/></svg></span>添加到快速备忘录</div>
            <div class="ins-pop-item"><span class="ins-pi-ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="4" width="16" height="16" rx="3"/><line x1="8" y1="9" x2="16" y2="9"/><line x1="8" y1="13" x2="12" y2="13"/><circle cx="14.5" cy="14.5" r="3"/><line x1="16.8" y1="16.8" x2="19" y2="19"/></svg></span>在页面上查找</div>
            <div class="ins-pop-item is-hot"><span class="ins-pi-ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="4" width="16" height="16" rx="4"/><line x1="12" y1="8.5" x2="12" y2="15.5"/><line x1="8.5" y1="12" x2="15.5" y2="12"/></svg></span>添加到主屏幕</div>
          </div>
        </div>
      </div>
      <p class="ins-step ins-hint">桌面出现「造梦橱窗」图标后点开，就是全屏 App 的样子；装好后登录还能领 200 盏灯火。</p>
    </div>
    <div class="ins-card">
      <div class="ins-ico">${seo.svgIco('android')}</div>
      <h3>安卓手机</h3>
      <p><span class="ins-step">1. 用 <b>Chrome / Edge</b> 打开本站</span>
      <span class="ins-step">2. 点右上角「⋮」菜单</span>
      <span class="ins-step">3. 选「<b>添加到主屏幕</b>」或「安装应用」</span>
      <span class="ins-step ins-hint">添加后没看到图标？去浏览器设置里开启「<b>桌面快捷方式</b>」权限</span></p>
    </div>
  </div>
  <div class="ins-native-row">
    <button type="button" class="btn-primary" id="insNative" style="display:none">${seo.svgIco('bolt')} 一键安装（本设备支持）</button>
    <span class="ins-native-hint">按钮没亮？按上面的手动步骤来就行。</span>
  </div>
  <p class="ins-done">✓ 已经装好了——桌面上的图标直接点开就行，不用再装一次。</p>
  <p class="ins-tip">在微信里看到这条消息？先点右上角「···」→「在浏览器中打开」，再按上面的步骤装。装好后的桌面图标独立打开，不在微信里。</p>
  <p class="seo-more"><a class="btn-ghost" href="/">← 返回首页</a>&nbsp;&nbsp;<a class="btn-ghost" href="/app">下载造梦橱窗 App →</a>&nbsp;&nbsp;<a class="btn-ghost" href="/chronicle">看看站点的大事记 →</a></p>
  <script>
  (function () {
    var btn = document.getElementById('insNative');
    if (window.matchMedia('(display-mode: standalone)').matches || navigator.standalone) {
      document.querySelectorAll('.ins-done').forEach(function (el) { el.style.display = 'block'; });
      if (btn) btn.style.display = 'none';
    }
    window.addEventListener('beforeinstallprompt', function (e) {
      e.preventDefault();
      window.__insPrompt = e;
      if (btn) btn.style.display = '';
    });
    if (btn) btn.addEventListener('click', function () {
      var p = window.__insPrompt;
      if (!p) return;
      p.prompt();
      if (p.userChoice && p.userChoice.then) p.userChoice.then(function () { btn.style.display = 'none'; window.__insPrompt = null; });
    });
    var img = document.getElementById('insMiniQr');
    if (img) fetch('/api/mini/self-qr').then(function (r) { return r.json(); }).then(function (d) {
      if (d && d.qr) img.src = d.qr;
    }).catch(function () {});
  })();
  </script>
</div>`;
  sendHtml(res, shell(headHtml, block));
});

// 造梦橱窗 App 介绍页（2026-11-22）：安卓 APK 下载 + iOS 安装说明。
// 与 /install 同一路数：自包含 SSR 页，样式内联，真人和爬虫都能直接读到。
app.get('/app', (req, res) => {
  const base = seo.baseUrl(req);
  const headHtml = seo.head({
    title: `造梦橱窗 App - 把好作品装进口袋 - ${seo.SITE_NAME}`,
    description: '造梦橱窗 App：安卓可下载 APK，iPhone 可用 Safari 添加到主屏幕。随时刷本周精选、榜单与最新作品，搜作品、看详情、点赞收藏送灯火，走到哪儿都能发现认真做出来的独立作品。',
    keywords: '造梦橱窗App,造梦橱窗安卓版,造梦橱窗iOS,APK下载,添加到主屏幕,独立作品榜单',
    canonical: base + '/app',
    type: 'website',
    jsonLd: [
      seo.breadcrumbLd(base, [{ name: '首页', href: '/' }, { name: 'App 下载' }]),
      {
        '@context': 'https://schema.org',
        '@type': 'SoftwareApplication',
        name: '造梦橱窗',
        applicationCategory: 'BrowserApplication',
        operatingSystem: 'Android, iOS',
        description: '把造梦橱窗的精选、榜单和作品搜索装进手机，随时发现认真做出来的独立作品。',
        url: base + '/app',
        downloadUrl: base + '/downloads/zaomeng-window.apk'
      }
    ]
  });

  const block = `<div id="seoContent" class="seo-wrap app-wrap">
  <style>
    .app-wrap { max-width: 980px; }
    .app-wrap .page-head p { line-height: 1.8; }
    .app-topline { display: inline-flex; align-items: center; gap: 8px; background: #f3f0ff; color: #6b4ce6; border-radius: 999px; padding: 6px 14px; font-size: 13px; font-weight: 600; margin-bottom: 4px; }
    .app-hero { display: grid; grid-template-columns: minmax(0, 1.1fr) 300px; gap: 28px; align-items: center; background: #fff; border: 1px solid #e8e8f0; border-radius: 18px; padding: 26px 28px; margin: 16px 0 18px; }
    .app-hero h2 { margin: 10px 0 10px; font-size: 25px; line-height: 1.35; }
    .app-hero .app-lead { margin: 0 0 16px; font-size: 14.5px; line-height: 1.85; color: #5b5f72; }
    .app-actions { display: flex; gap: 12px; flex-wrap: wrap; align-items: center; }
    .app-actions .btn-primary, .app-actions .btn-ghost { text-decoration: none; }
    .app-note { margin: 12px 0 0 !important; font-size: 12.5px !important; color: #8a8fa3 !important; line-height: 1.7; }
    .app-phone { justify-self: center; width: 244px; background: #23243a; border: 8px solid #23243a; border-radius: 30px; box-shadow: 0 14px 36px rgba(40,40,80,.18); overflow: hidden; }
    .app-phone-bar { height: 22px; background: #23243a; position: relative; }
    .app-phone-bar:after { content: ''; position: absolute; left: 50%; top: 7px; transform: translateX(-50%); width: 56px; height: 7px; border-radius: 999px; background: #11121d; }
    .app-phone img { display: block; width: 100%; height: 396px; object-fit: cover; object-position: top; background: #fff; border-radius: 0 0 22px 22px; }
    .app-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 14px; margin: 0 0 18px; }
    .app-card { background: #fff; border: 1px solid #e8e8f0; border-radius: 14px; padding: 16px 18px; }
    .app-card-ico { width: 36px; height: 36px; border-radius: 10px; background: #f3f0ff; color: #6b4ce6; display: flex; align-items: center; justify-content: center; }
    .app-card h3 { margin: 10px 0 6px; font-size: 16px; }
    .app-card p { margin: 0; font-size: 13.5px; line-height: 1.75; color: #5b5f72; }
    .app-steps { background: #fff; border: 1px solid #e8e8f0; border-radius: 16px; padding: 18px 22px; margin-bottom: 16px; }
    .app-steps h2 { font-size: 19px; margin: 0 0 12px; }
    .app-step-row { display: grid; grid-template-columns: 1fr 1fr; gap: 18px; }
    .app-step-col h4 { margin: 0 0 8px; font-size: 15px; color: #2b2e3f; }
    .app-step-col ol { margin: 0; padding-left: 20px; font-size: 13.5px; line-height: 1.9; color: #5b5f72; }
    .app-tip { font-size: 13px; color: #6b5a2a; background: #fff8e6; border: 1px solid #f0e3b8; border-radius: 12px; padding: 10px 14px; line-height: 1.7; margin: 0 0 16px; }
    @media (max-width: 760px) {
      .app-hero { grid-template-columns: 1fr; padding: 20px; }
      .app-phone { width: 216px; }
      .app-phone img { height: 348px; }
      .app-step-row { grid-template-columns: 1fr; }
    }
  </style>
  ${seo.breadcrumbHtml(base, [{ name: '首页', href: '/' }, { name: 'App 下载' }])}
  <div class="page-head">
    <span class="app-topline">${seo.svgIco('mobile')} 安卓 APK 已开放下载 · iOS 可添加到主屏幕</span>
    <h1>${seo.svgIco('sparkle')} 造梦橱窗 App</h1>
    <p>把本周精选、榜单和最新作品装进口袋。等车、排队、睡前的几分钟，也能随手翻到别人认真做出来的东西。</p>
  </div>

  <div class="app-hero">
    <div class="app-copy">
      <h2>好作品不该只躺在收藏夹里</h2>
      <p class="app-lead">App 和网站是同一套账号与数据：搜作品、看详情、点赞收藏、送灯火、投稿和收站内消息，打开就能接着用。作品每天更新，榜单每天重排，打开一次就有一点新东西。</p>
      <div class="app-actions">
        <a class="btn-primary" href="/downloads/zaomeng-window.apk" download="造梦橱窗.apk">${seo.svgIco('android')} 下载安卓 APK</a>
        <a class="btn-ghost" href="/install">${seo.svgIco('ios')} iPhone 安装说明</a>
      </div>
      <p class="app-note">安卓包为测试版，安装时需在系统设置里允许「安装未知来源应用」。iPhone 暂未上架 App Store，可用 Safari「添加到主屏幕」，体验与 App 基本一致。</p>
    </div>
    <div class="app-phone" aria-hidden="true">
      <div class="app-phone-bar"></div>
      <img src="/app-home.png" alt="" />
    </div>
  </div>

  <div class="app-grid">
    <div class="app-card"><div class="app-card-ico">${seo.svgIco('compass')}</div><h3>随手就能逛</h3><p>本周精选、最新上架、最热榜单都在手边。按场景和分类筛，几秒钟找到对味的作品。</p></div>
    <div class="app-card"><div class="app-card-ico">${seo.svgIco('search')}</div><h3>搜作品和作者</h3><p>记得名字就直接搜，记不清就用关键词和分类慢慢翻；每件作品都能看简介、标签和打开入口。</p></div>
    <div class="app-card"><div class="app-card-ico">${seo.svgIco('lamp')}</div><h3>灯火与互动</h3><p>点赞、收藏、送灯火、签到攒灯火，和网页端完全同步。喜欢的作品，顺手让它被更多人看见。</p></div>
    <div class="app-card"><div class="app-card-ico">${seo.svgIco('edit')}</div><h3>也能随时投稿</h3><p>灵感来了就填一条：名称、封面、一句话简介，注册用户提交后立即上线，不用回到电脑前。</p></div>
  </div>

  <div class="app-steps">
    <h2>${seo.svgIco('bolt')} 怎么装</h2>
    <div class="app-step-row">
      <div class="app-step-col">
        <h4>${seo.svgIco('android')} 安卓手机</h4>
        <ol>
          <li>点上面的「下载安卓 APK」，下载完成后点开文件。</li>
          <li>系统提示时选「允许安装未知来源应用」。</li>
          <li>装好打开，用网站上的同一账号登录即可。</li>
        </ol>
      </div>
      <div class="app-step-col">
        <h4>${seo.svgIco('ios')} iPhone / iPad</h4>
        <ol>
          <li>用 Safari 打开本站（微信里请先「在浏览器中打开」）。</li>
          <li>点底部地址栏右侧的「···」，弹框里点「共享」，再点「添加到主屏幕」→ 确认。</li>
          <li>桌面出现图标后点开，就是全屏 App 的样子。</li>
        </ol>
      </div>
    </div>
  </div>

  <p class="app-tip">App 只是网站的一个入口，作品和数据都来自线上站点，所以首次打开需要联网。内容、账号和灯火与网页版互通，不用重复注册。</p>
  <p class="seo-more"><a class="btn-ghost" href="/">← 回首页逛逛</a>&nbsp;&nbsp;<a class="btn-ghost" href="/howto">怎么提交作品 →</a></p>
</div>`;
  sendHtml(res, shell(headHtml, block));
});

app.get('/about', (req, res) => {
  const base = seo.baseUrl(req);
  const list = visibleWorks();
  const paidCount = list.filter(w => !!w.paid).length;
  const openSourceCount = list.filter(w => w.openSource === true).length;
  // 2026-12-14 起收录按内容厚度分层（见 /w/:id 与 sitemap），但 About 这段只报公开展示数：
  // 收录哪些件是会被内容更新改写的动态口径，写死数字会过期，故用下面那段文字说明规则。
  const authorCount = new Set(list.filter(w => w.anonymous !== true && w.author).map(w => w.author)).size;
  const headHtml = seo.head({
    title: `关于造梦橱窗 - 收录规则、榜单口径与内容维护 - ${seo.SITE_NAME}`,
    description: '了解造梦橱窗是什么、作品如何上架、开源与收费标注从哪里来，以及榜单、推荐位和内容更正分别遵循什么口径。',
    canonical: base + '/about',
    modifiedTime: '2026-11-27',
    jsonLd: [
      seo.breadcrumbLd(base, [{ name: '首页', href: '/' }, { name: '关于本站' }]),
      {
        '@context': 'https://schema.org',
        '@type': 'AboutPage',
        name: '关于造梦橱窗',
        description: '造梦橱窗的站点定位、收录方式、信息口径与内容维护说明。',
        url: base + '/about',
        isPartOf: { '@type': 'WebSite', name: seo.SITE_NAME, url: base + '/' }
      }
    ]
  });
  const block = `<div id="seoContent" class="seo-wrap">
  ${seo.breadcrumbHtml(base, [{ name: '首页', href: '/' }, { name: '关于本站' }])}
  <div class="page-head">
    <h1>${seo.svgIco('sparkles')} 关于造梦橱窗</h1>
    <p>让好作品被更多人看见，也把“为什么这样展示”说清楚</p>
  </div>
  <div class="rules-doc">
    <section class="rules-sec">
      <h2>我们在做什么</h2>
      <p>造梦橱窗是一个面向独立开发者和创作者的公开作品橱窗，收录网站、小程序、App、桌面客户端、浏览器扩展、机器人与 API 等形态的作品。每件公开作品都有独立详情页，集中展示作者提供的截图、简介、分类、开源与收费标注，以及可用的体验入口。</p>
      <p class="rules-note">截至本页生成时，站内公开展示 ${list.length} 件作品，来自 ${authorCount} 位已署名作者；其中 ${openSourceCount} 件标注开源，${paidCount} 件标注含付费版本。这些数字来自当前公开作品数据，不是全网统计。</p>
      <p class="rules-note">2026-12-14 起搜索收录按内容厚度分层：正文有实质内容（综合介绍超过 80 字）的作品详情页开放收录并进入站点地图；只有几句话的空壳页仍标注 <code>noindex,follow</code>，站内照常可见、链接照常可顺着走。<a href="/column">编辑精选专栏</a>、<a href="/open">开源好物</a>等原创内容始终可索引。此前作品页曾整体降索引，是为通过广告平台对「规模化低价值内容」的审核；广告过审后恢复分层收录，既让好作品被搜索到，也继续挡住空壳页。</p>
    </section>
    <section class="rules-sec">
      <h2>作品如何上架</h2>
      <ul class="rules-list">
        <li>接受作者本人创作或已获得作者授权的作品，具体材料与禁止内容见<a href="/rules">作品规范</a>。</li>
        <li><b>注册并完成手机号核验后提交即可上线</b>；被 AI 内容审核拦下的作品会转人工复核，通过后才公开展示。因此，不能把站内每件作品都理解为“经过统一人工审核”。</li>
        <li>上架不等于站方担保作品安全、可用或长期维护。使用第三方作品前，请核对作者说明、权限与隐私要求。</li>
      </ul>
    </section>
    <section class="rules-sec">
      <h2>页面里的信息从哪里来</h2>
      <ul class="rules-list">
        <li>作品名称、简介、截图、形态、分类、产品主页、源码地址、小程序码与收费说明，主要由作者提交或后续编辑维护。</li>
        <li>“开源”表示作者标注开放源代码并提供仓库地址；“含付费版本”表示作者标注存在付费内容。两者可以同时成立，未标注不等于已经由站方核实为免费或闭源。</li>
        <li>分类数量、形态数量与“最近收录”时间由公开作品记录计算。作品下架、隐藏或调整分类后，聚合页数字会随之变化。</li>
      </ul>
    </section>
    <section class="rules-sec">
      <h2>榜单、精选与推荐位的区别</h2>
      <ul class="rules-list">
        <li>榜单按站内公开的互动与访问数据排序，具体入口会标明当前榜单口径。</li>
        <li>“软件精选”是站方编辑内容；“推荐”是作者用灯火兑换的自荐展示，带有“自荐”标识，不等于站方认证或精选。</li>
        <li>企业广告与品牌合作内容带有相应标识，和作品自然排序分开。是否收费、如何收费，以作品作者自己的详情说明为准。</li>
      </ul>
    </section>
    <section class="rules-sec">
      <h2>内容更正与联系</h2>
      <p>发现失效链接、错误分类、侵权内容或信息不实，可以在对应作品页提交投诉，也可以通过<a href="/?feedback=1">意见建议</a>联系我们。有效侵权通知会先下架再核实；作者对处理结果有异议时，可按<a href="/rules">作品规范</a>的申诉流程提交材料。</p>
      <p>如果你也是创作者，可以从<a href="/howto">投稿指南</a>开始，或查看<a href="/guide">外宣指南</a>学习上线后的公开渠道。</p>
    </section>
  </div>
</div>`;
  sendHtml(res, shell(headHtml, block));
});

// 投稿指南：从提交作品到被看见的完整流程（服务端渲染，利于收录；前端另有 SPA 视图）
app.get('/howto', (req, res) => {
  const base = seo.baseUrl(req);
  const headHtml = seo.head({
    title: `投稿指南 - 手把手教你免费提交网站、小程序等作品并获得曝光 - ${seo.SITE_NAME}`,
    description: truncateText(
      '造梦橱窗投稿指南：注册免审直接上线、封面图与宣传图怎么准备、形态与分类怎么填、开源标注送 50 盏灯火，以及上线后用分享卡片、外宣包、推荐和榜单让作品被更多人看见的完整流程。', 150),
    keywords: '投稿指南,提交作品,上传作品,灯火,作品推荐,开源奖励,造梦橱窗',
    canonical: base + '/howto',
    type: 'website',
    jsonLd: [
      seo.breadcrumbLd(base, [{ name: '首页', href: '/' }, { name: '投稿指南' }]),
      {
        '@context': 'https://schema.org',
        '@type': 'HowTo',
        name: '如何在造梦橱窗提交作品',
        description: '从注册、准备材料、填表、开源标注到上线推广的完整投稿流程。',
        step: [
          '先注册，再投稿（注册用户免审核，提交后立即上线）',
          '准备好材料：作品名称、封面图、作品地址、一句话简介',
          '填写表单：作品形态可多选、应用分类最多 3 个、宣传图最多 9 张',
          '两个加分标注：开源送 50 盏灯火；如实标注是否收费',
          '提交之后：注册并完成手机号核验后即可上线',
          '上线后推广：分享卡片、外宣包、推荐、签到攒灯火、冲榜单'
        ].map((text, i) => ({ '@type': 'HowToStep', position: i + 1, name: text }))
      }
    ]
  });

  const block = `<div id="seoContent" class="seo-wrap">
  ${seo.breadcrumbHtml(base, [{ name: '首页', href: '/' }, { name: '投稿指南' }])}
  <div class="page-head">
    <h1>${seo.svgIco('mail')} 投稿指南</h1>
    <p>从提交作品到被更多人看见，全流程一次讲清</p>
  </div>
  <ol class="seo-rank seo-guide">
    <li><span class="rank-no">1</span><div class="rank-main"><div class="rank-title">先注册，再投稿（推荐）</div><p class="seo-guide-tip">注册并完成一次手机号核验后即可投稿，免人工审核、提交后立即上线。注册后账号名即作者名，作品挂到个人主页，还能使用灯火与推广功能。</p></div></li>
    <li><span class="rank-no">2</span><div class="rank-main"><div class="rank-title">准备好材料</div><p class="seo-guide-tip">作品名称、封面图（JPG / PNG / WebP，支持 Ctrl+V 粘贴截图）、作品地址（Web 形态必填）、一句话简介——简介决定别人点不点进来，但别靠「免费」这类词撑场，写清它能替人做什么更有效。</p></div></li>
    <li><span class="rank-no">3</span><div class="rank-main"><div class="rank-title">填表：形态、分类、宣传图</div><p class="seo-guide-tip">作品形态可多选；应用分类最多 3 个、第一个是主分类；产品主页选填；宣传图最多 9 张，展示在详情页。介绍下面有块「让它被搜到、被 AI 引用」（选填）：用五个短句说清它是什么 / 解决什么 / 适合谁 / 上手几步 / 和同类比，详情页会多一张「一眼看懂」速览卡，搜索摘要和 AI 回答优先摘这一段。</p></div></li>
    <li><span class="rank-no">4</span><div class="rank-main"><div class="rank-title">两个加分标注</div><p class="seo-guide-tip">标注开源并填源码地址，系统送 50 盏灯火（一件作品一次）；仓库在 GitHub 的，star 涨了以后在个人菜单 /「我的」页点「更新 star 奖励」，按 1:1 换灯火（掉星不扣、回升不重发）；未绑定 GitHub 的 100 star 以内当场到账、超过 100 由站长核定，绑定 GitHub 且仓库在自己名下的单次放宽到 500 star、再多也要站长看一眼；Gitee 等其他托管站读不到 star，由站长人工核对；收费情况如实标注，避免用户预期错位。</p></div></li>
    <li><span class="rank-no">5</span><div class="rank-main"><div class="rank-title">提交之后</div><p class="seo-guide-tip">注册并完成手机号核验后提交即上线；被 AI 内容审核拦下的会转人工复核。被下架的作品会收到站内消息说明原因，修改后重新提交、审核通过即恢复。</p></div></li>
    <li><span class="rank-no">6</span><div class="rank-main"><div class="rank-title">上线后，这样让更多人看见</div><p class="seo-guide-tip">分享卡片一键生成带二维码的分享图；外宣包按 9 个平台生成现成投稿文案；推荐用灯火换个推荐位（曝光包按位置 1-4 灯火/次、点击包按 30-120 灯火/次，以投放面板实时价为准，撤下按剩余退回）；上传作品首件 +200（上线即到 100 盏、余款 24 小时到账）、之后每件 +50（48 小时到账）、每日签到 5→10→20→25→30→5→5 七天一轮（前 5 天拿大头、第 5 天最多 30 盏，全勤共 100 盏，断签从头算）、微信小程序看激励视频每次 +30 盏（每天 3 次，与签到互不影响）、好友访问 +1、好友注册 +100、开源 +50、开源作品的 GitHub star 同步后按 1:1 换灯火；每周榜单与「本周精选」会收录数据好的作品。</p></div></li>
  </ol>
  <p class="seo-more"><a class="btn-ghost" href="/">← 返回首页提交作品</a></p>
</div>`;
  sendHtml(res, shell(headHtml, '', block));
});
// 作品规范：投稿前要看的硬规则（服务端渲染，真人 + 爬虫都能看；表单和详情页都链到这里）
// ---------- 谷歌广告 AdSense 覆盖独立静态页（2026-12-10 站长要求「所有能加的页面都加上」）----------
// 口径：只覆盖内容型独立页 + 工具页底部；后台 / 网络错误页 / 申诉表单 / 纯画板不放（无内容或政策禁区）。
// global.html 自带一套 AdSense，不在此列（避免重复注入）；deals.html 是推广合作页，不加。
const ADS_CLIENT = 'ca-pub-5526491839331555';
const ADS_STANDALONE = new Set(['medals.html', 'journals.html', 'advertisers.html', 'privacy.html', 'terms.html', 'pricing.html', 'mascots.html', 'musicbox.html', 'survey.html', 'friends.html', 'egg-vote.html', 'moyu.html']);
// 独立页不引 style.css，广告位样式与加载器由下面注入；各页 body 里放 <!--ADSENSE--> 占位，
// sendStandalone 统一换成同一组横幅单元（729×90 桌面 / 320×100 窄屏，和首页同一批 slot）。
function adsUnitHtml() {
  // 2026-12-11：给位一个 id 并挂埋点（页面级 PV / 请求 / 填充 / 可见曝光）。
  // ins 不带 adsbygoogle 类、由下面 push 前现加——理由与 index.html 的 pushViewAds 一样：
  // 这个类会让 AdSense 的 push 队列按 DOM 顺序消费，隐藏位会把额度吃光。
  return `<div class="z-ad" data-dm-ads-unit id="adsStandalone">
  <ins class="z-ad-728" data-ad-client="${ADS_CLIENT}" data-ad-slot="3262454437"></ins>
  <ins class="z-ad-320" data-ad-client="${ADS_CLIENT}" data-ad-slot="9301249177"></ins>
  <script>(function(){var b=document.getElementById('adsStandalone');if(!b)return;var ins=b.querySelectorAll('ins[data-ad-slot]');for(var i=0;i<ins.length;i++){ins[i].classList.add('adsbygoogle');(window.adsbygoogle=window.adsbygoogle||[]).push({});}if(window.ZMAdStats)window.ZMAdStats.req('adsStandalone');})();</script>
</div>`;
}
function injectStandaloneAds(html) {
  if (!html) return html;
  if (html.indexOf('data-dm-ads-loader') === -1) {
    // 样式：独立页自带一份最小响应式，别指望 style.css（这些页没引）
    const style = `<style>
.z-ad{max-width:728px;margin:30px auto 8px;text-align:center}
.z-ad ins.adsbygoogle{display:inline-block;margin:0 auto}
.z-ad .z-ad-728{display:none;width:728px;height:90px}
.z-ad .z-ad-320{display:inline-block;width:320px;height:100px}
@media(min-width:768px){.z-ad .z-ad-728{display:inline-block}.z-ad .z-ad-320{display:none}}
</style>`;
    // 加载器：与 index.html 同一套延迟策略（首次交互 / 3 秒兜底），不压首屏
    // 2026-12-11：另引 /ad-stats.js（与 SPA 同一份埋点，页面 PV / 请求 / 填充 / 可见曝光）；
    // 放 head 且不 defer，是为了 body 里的 push 现场就能 window.ZMAdStats.req（晚了这一次就记不上）
    const loader = `<script src="/ad-stats.js"></script>
<script data-dm-ads-loader>
(function(){var loaded=false;function loadAds(){if(loaded)return;loaded=true;var s=document.createElement('script');s.async=true;s.src='https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${ADS_CLIENT}';s.crossOrigin='anonymous';document.head.appendChild(s);}['scroll','click','keydown','touchstart','wheel'].forEach(function(e){window.addEventListener(e,loadAds,{once:true,passive:true});});if(window.requestIdleCallback){window.requestIdleCallback(loadAds,{timeout:3000});}else{setTimeout(loadAds,3000);}})();
</script>`;
    html = html.replace('</head>', style + '\n' + loader + '\n</head>');
  }
  if (html.indexOf('<!--ADSENSE-->') !== -1) html = html.split('<!--ADSENSE-->').join(adsUnitHtml());
  return html;
}

// 独立静态页统一出页（2026-11-25）：读 HTML → 换公共站头 → 引公共 CSS/JS → 环境注入。
// 站头从此只有 frontend/site-shell.html 一份；再加独立页就一行 sendStandalone(res, 'x.html')。
// admin 参数只为需要站长标识的页面保留（mascots / musicbox / appeal）。
function sendStandalone(res, file, admin) {
  let html;
  try { html = fs.readFileSync(path.join(__dirname, 'frontend', file), 'utf-8'); }
  catch { return res.status(500).send('页面暂时打不开，回 <a href="/">首页</a> 试试'); }
  if (admin !== undefined) html = html.split('__ADMIN__').join(admin ? '1' : '0');
  // 2026-12-04：独立页也纳入 /en 全站前缀——剥前缀后路由照常命中，这里补语言声明、
  // canonical 与站内链接前缀，跟 SPA 页口径一致（privacy/medals 等英文态也能对上）。
  let out = devEnv.injectInto(injectSiteShell(html, 'plain'));
  // 2026-12-10：白名单内容页补 AdSense（占位 + 加载器 + 横幅位）
  if (ADS_STANDALONE.has(file)) out = injectStandaloneAds(out);
  out = enHtmlRewrite(out, res.req);
  return res.type('html').send(stripHtmlComments(out));
}

// 极简移动版（2026-12-18）：独立自包含单文件，不引主站 site-shell / style.css / app.js，
// 只复用现有公开接口（/api/works、/api/me/brief、/api/me/checkin、/api/login、/api/register），
// 不改任何现有页面与路由。广告由页面自己在详情页底部按需加载（见 lite.html）。
// 刻意不进 SPA / sitemap，页面自带 noindex；走 devEnv 注入以兼容本地代理调试。
app.get('/lite', (req, res) => {
  let html;
  try { html = fs.readFileSync(path.join(__dirname, 'frontend', 'lite.html'), 'utf-8'); }
  catch { return res.status(500).send('页面暂时打不开，回 <a href="/">首页</a> 试试'); }
  return res.type('html').send(devEnv.injectInto(html));
});

// 勋章页：独立静态页（不参与 SPA、不做 SSR、不进 sitemap）。
// 内容全是登录用户的私人数据，爬虫收录了也没意义，页面自己带 noindex。
app.get('/medals', (req, res) => {
  res.set('Cache-Control', 'no-cache');
  return sendStandalone(res, 'medals.html');
});

// 隐私政策页（2026-12-02）：账号、本地存储、自建统计、AdSense 与外链的口径集中说明。
// 独立静态页，站头走 site-shell.html 唯一源；可索引、进 sitemap——这是给访客和审核方看的信任说明。
app.get('/privacy', (req, res) => sendStandalone(res, 'privacy.html'));

// 服务条款页（2026-12-25）：账号、投稿、内容规范、知识产权、灯火与付费、免责与争议解决。
// Waffo 国际收款 KYB 审核要求全站页脚同时有独立完整的《隐私政策》与《服务条款》；与 /privacy 同为独立静态页。
app.get('/terms', (req, res) => sendStandalone(res, 'terms.html'));

// 定价页（2026-12-25）：灯火包/点亮作品/加鸡腿的价格、计费周期、包含权益与退款口径集中公示。
// Waffo 国际收款 KYB 复审要求网站有独立完整的定价页（如 /pricing），用户在付款前能直观了解实际费用。
app.get('/pricing', (req, res) => sendStandalone(res, 'pricing.html'));

// 星梦期刊往期页（2026-12-02）：榜单右栏只摆本期 + 3 期，这里看全部往期。
// 数据复用 /api/journals（最多 12 期往期）与 /api/journal（单期前 20 名），
// 不另开接口、不进 SPA 路由；站头仍走 site-shell.html 唯一源。
app.get('/journals', (req, res) => sendStandalone(res, 'journals.html'));

// 友情链接榜（2026-12-17）：友链越收越多，页脚网格放不下，单开 /friends 独立页按来访人数排名展示。
// 数据走公开的 /api/friends/board（服务端按人数排好、只吐 hot 布尔不吐人数），申请弹窗复用 /api/friends/apply。
// 站头走 site-shell.html 唯一源；独立页不进 SPA 路由 / sitemap，页面自带 noindex。
app.get('/friends', (req, res) => sendStandalone(res, 'friends.html'));

// 功能体验问卷（2026-12-11）：独立页 + 匿名提交，不挂登录闸。
// 回答按行追加，避免问卷量上来后重写整份 JSON；IP 只进内存限流桶，不落回答文件。
// 2026-12-29：已登录的人提交会带 uid（见 POST /api/survey），未登录仍是纯匿名。
app.get('/survey', (req, res) => {
  res.set('Cache-Control', 'no-cache');
  return sendStandalone(res, 'survey.html');
});

// 摸鱼产品清单（2026-12-29）：年底特别整理的独立静态页，从站内作品库精选 50 个浏览器即开的放松小站，
// 按场景与节奏筛选；站头/页脚走 site-shell.html 唯一源，AdSense 走 ADS_STANDALONE，可索引。
app.get('/moyu', (req, res) => sendStandalone(res, 'moyu.html'));

// 鸡腿打赏作者投票（2026-12-23）：独立页 + 登录 + 名下有作品才能投（接口见 egg-vote.js）。
// 站内信（/api/admin/broadcast，scope=with-works）里带的链接就是 /egg-vote；noindex，不进 sitemap。
app.get('/egg-vote', (req, res) => {
  res.set('Cache-Control', 'no-cache');
  return sendStandalone(res, 'egg-vote.html');
});

const SURVEY_FILE = fileOf('survey-responses.jsonl');
const SURVEY_SELECT_FIELDS = [
  '身份',
  '功能评价：找作品（搜索、分类、标签、排行榜）', '功能评价：看作品（详情介绍、图片、产品主页跳转）',
  '功能评价：互动（点赞、收藏、评论、关注）', '功能评价：投稿与作品管理', '功能评价：作品数据与作者看板',
  '功能评价：推广与广告投放', '功能评价：灯火、签到与奖励体系', '功能评价：社区交流、帖子与私信',
  '功能评价：期刊、活动与徽章成就', '功能评价：小程序体验', '整体评价：页面美观度', '整体评价：操作流畅度',
  '整体评价：加载速度', '整体评价：手机端体验', '整体评价：内容质量', '整体评价：作品数量与多样性', '整体评价：功能易懂程度'
];
// 2026-12-11：主要使用目的改为多选；兼容线上已提交的旧单选项。
const SURVEY_MULTI_FIELDS = ['主要使用目的', '遇到的问题', '优先改进方向', '愿意常来的功能'];
const SURVEY_TEXT_FIELDS = ['重点优化功能', '未提到的功能', '最满意的地方', '最想吐槽的地方', '一个建议', '其他想法', '推荐原因'];

function cleanSurveyPayload(body) {
  const src = body && typeof body === 'object' ? body : {};
  const out = {};
  SURVEY_SELECT_FIELDS.forEach(name => {
    const value = String(src[name] == null ? '' : src[name]).trim().slice(0, 120);
    if (value) out[name] = value;
  });
  SURVEY_MULTI_FIELDS.forEach(name => {
    const raw = src[name];
    if (raw === undefined || raw === null || raw === '') return;
    const list = Array.isArray(raw) ? raw : [raw];
    const values = list.map(value => String(value == null ? '' : value).trim().slice(0, 120)).filter(Boolean).slice(0, 30);
    if (values.length) out[name] = values;
  });
  SURVEY_TEXT_FIELDS.forEach(name => {
    const value = String(src[name] == null ? '' : src[name]).trim().slice(0, 1500);
    if (value) out[name] = value;
  });
  if (src['推荐分数'] !== undefined && src['推荐分数'] !== '') {
    const score = Number(src['推荐分数']);
    if (!Number.isInteger(score) || score < 0 || score > 10) throw new Error('推荐分数必须是 0–10 的整数');
    out['推荐分数'] = score;
  }
  return out;
}

app.post('/api/survey', (req, res) => {
  if (!rateLimit('survey:' + clientIp(req), 5, 3600000)) {
    return res.status(429).json({ error: '提交过于频繁，请稍后再试' });
  }
  let answers;
  try { answers = cleanSurveyPayload(req.body); }
  catch (err) { return res.status(400).json({ error: err.message || '问卷内容格式有误' }); }
  if (Array.isArray(answers['优先改进方向']) && answers['优先改进方向'].length > 3) {
    return res.status(400).json({ error: '优先改进方向最多选择 3 项' });
  }
  if (Array.isArray(answers['愿意常来的功能']) && answers['愿意常来的功能'].length > 3) {
    return res.status(400).json({ error: '愿意常来的功能最多选择 3 项' });
  }
  const editToken = crypto.randomBytes(24).toString('hex');
  // 2026-12-29：提交时若已登录，记下账号 id（未登录不记 uid，保持匿名）；只用于站长回看时认人，前台不回显。
  const surveyUser = currentUser(req);
  const row = {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
    submittedAt: new Date().toISOString(),
    ...(surveyUser ? { uid: surveyUser.id } : {}),
    editTokenHash: crypto.createHash('sha256').update(editToken).digest('hex'),
    answers
  };
  try { fs.appendFileSync(SURVEY_FILE, JSON.stringify(row) + '\n', 'utf8'); }
  catch (err) {
    console.error('[survey] 写入失败:', err.message);
    return res.status(500).json({ error: '提交失败，请稍后重试' });
  }
  return res.status(201).json({ ok: true, id: row.id, editToken, answers: row.answers });
});

// 匿名修改（2026-12-11）：只认提交时发给本人的修改凭证，凭证仅存哈希，避免库泄露后可改他人回答。
app.put('/api/survey/:id', (req, res) => {
  if (!rateLimit('survey-edit:' + clientIp(req), 20, 3600000)) {
    return res.status(429).json({ error: '操作过于频繁，请稍后再试' });
  }
  const id = String(req.params.id || '');
  const token = String(req.body && req.body.editToken || '');
  if (!id || !token) return res.status(400).json({ error: '缺少修改凭证，请重新提交问卷' });
  let answers;
  try { answers = cleanSurveyPayload(req.body); }
  catch (err) { return res.status(400).json({ error: err.message || '问卷内容格式有误' }); }
  if (Array.isArray(answers['优先改进方向']) && answers['优先改进方向'].length > 3) {
    return res.status(400).json({ error: '优先改进方向最多选择 3 项' });
  }
  if (Array.isArray(answers['愿意常来的功能']) && answers['愿意常来的功能'].length > 3) {
    return res.status(400).json({ error: '愿意常来的功能最多选择 3 项' });
  }
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const tempFile = SURVEY_FILE + '.' + process.pid + '.tmp';
  try {
    const lines = fs.readFileSync(SURVEY_FILE, 'utf8').split('\n').filter(Boolean);
    let found = false;
    const output = lines.map(line => {
      let row;
      try { row = JSON.parse(line); } catch { return line; }
      if (!row || row.id !== id) return line;
      const savedHash = row.editTokenHash || (row.editToken ? crypto.createHash('sha256').update(row.editToken).digest('hex') : '');
      if (!savedHash || savedHash !== tokenHash) return line;
      found = true;
      return JSON.stringify({ ...row, editTokenHash: savedHash, editToken: undefined, updatedAt: new Date().toISOString(), answers });
    }).join('\n') + '\n';
    if (!found) return res.status(404).json({ error: '未找到这份回答，或修改凭证已失效' });
    fs.writeFileSync(tempFile, output, 'utf8');
    fs.renameSync(tempFile, SURVEY_FILE);
  } catch (err) {
    console.error('[survey] 修改失败:', err.message);
    try { fs.unlinkSync(tempFile); } catch {}
    return res.status(500).json({ error: '修改失败，请稍后重试' });
  }
  return res.json({ ok: true, id, editToken: token, answers });
});

// 站长查问卷：只读最近 N 条，避免问卷多了把整份文件塞进响应。
app.get('/api/admin/survey', requireAdmin, (req, res) => {
  let limit = parseInt(req.query.limit, 10);
  if (!Number.isFinite(limit)) limit = 200;
  limit = Math.max(1, Math.min(500, limit));
  let rows = [];
  try {
    const lines = fs.readFileSync(SURVEY_FILE, 'utf8').trim().split('\n').filter(Boolean);
    rows = lines.slice(-limit).reverse().map(line => { try { return JSON.parse(line); } catch { return null; } }).filter(Boolean);
  } catch (err) {
    if (err.code !== 'ENOENT') console.error('[survey] 读取失败:', err.message);
  }
  // 2026-12-29：带 uid 的答卷在后台补一份账号信息（老答卷没有 uid，原样返回）。
  rows = rows.map(row => {
    if (!row || !row.uid) return row;
    const u = users.find(x => x && x.id === row.uid);
    return { ...row, account: u ? { id: u.id, username: u.username || '', nickname: u.nickname || '', displayName: displayNameOf(u.username) } : null };
  });
  res.set('Cache-Control', 'no-store');
  return res.json({ ok: true, total: rows.length, rows });
});

// 投放过的产品名录（2026-12-03）：投放页名录与页脚徽章行的「查看已投放过的产品」都指这里。
// 内容写在页面里的静态展示名录（企业 / 个人两组），不另开接口、不进 SPA / sitemap，页面带 noindex。
app.get('/advertisers', (req, res) => sendStandalone(res, 'advertisers.html'));

// 开发者优惠专区（2026-12-10）：推广合作/返利链接集中页，只放带真实返佣参数的 3 条合作。
// 独立静态页，站头走 site-shell 唯一源；不进 SPA / sitemap，页面自带 noindex。
app.get('/deals', (req, res) => sendStandalone(res, 'deals.html'));

// 收益看板（2026-12-10）：站长私人页，一键直达 PartnerShare / CakeGrowth 后台。
// 收益数字手动记（两平台无流量主收益 API，不自动抓）；noindex、不进 sitemap、不放公开导航。

// 海外版（2026-12-02）：英文独立页，走同一份公共站头（global.js 里切成英文文案），
// 数据全读现有公开接口，不在服务端另起一套数据。不进 SPA / sitemap，页面自带 noindex。
app.get('/global', (req, res) => sendStandalone(res, 'global.html'));

// 换形象页：同样是独立静态页（不参与 SPA、不进 sitemap，页面自带 noindex）。
// 形象数据在 mascots.js，动效在 mascots.css，选的存 localStorage['dm_mascot']。
// 站长标识逐个请求注入（页面很小、本来就 no-cache）：beta 形象只给后台登录过的人选。
app.get('/mascots', (req, res) => {
  res.set('Cache-Control', 'no-cache');
  return sendStandalone(res, 'mascots.html', isAdmin(req));
});

// 八音盒作曲页（2026-11-19）：跟 /mascots 同一路数——独立静态页、不接 SPA、不进 sitemap，页面自带 noindex。
// 发声全在 frontend/musicbox.js（曲库 + 种子生成器 + 本页新用的 playSong/preview），
// 曲子不落库不传文件：只存浏览器 localStorage，分享靠一串「曲谱码」。
app.get('/musicbox', (req, res) => {
  res.set('Cache-Control', 'no-cache');
  return sendStandalone(res, 'musicbox.html', isAdmin(req));
});

// 落笔成画（2026-11-23）：跟 /mascots /musicbox 同一路数——独立静态页、不接 SPA、不进 sitemap，页面自带 noindex。
// 键入文字现场挥毫的水墨画生成器，纯前端 Canvas（frontend/paint.html + fonts/ 马善政楷体），
// 服务端只伺服静态文件，零计算。原作 https://github.com/ns2250225/ink （MIT），页面头部保留出处注释。
app.get('/paint', (req, res) => {
  res.set('Cache-Control', 'no-cache');
  let html = '';
  try {
    html = fs.readFileSync(path.join(__dirname, 'frontend', 'paint.html'), 'utf-8');
  } catch {
    return res.status(500).send('页面暂时打不开，回 <a href="/">首页</a> 试试');
  }
  res.type('html').send(devEnv.injectInto(html.split('__ADMIN__').join(isAdmin(req) ? '1' : '0')));
});

// 账号申诉页（2026-11-20）：跟 /mascots /musicbox 同一路数——独立静态页、不接 SPA、不进 sitemap，页面自带 noindex。
// 对处理结果不服（作品下架 / 账号处理）在这里提交，站长在后台「审核处理 → 账号申诉」人工判。
// IP / UA 只是提交时的参考快照，判定靠站内私密操作记忆 + 人工，不自动解封。
app.get('/appeal', (req, res) => {
  res.set('Cache-Control', 'no-cache');
  return sendStandalone(res, 'appeal.html', isAdmin(req));
});

// 造梦者书架（2026-11-20）：独立静态页，跟 /mascots /musicbox 同一路数——不接 SPA、不进 sitemap，
// 数据来自公开的 GET /api/creators（服务端按创作者聚合访客，剔除匿名/站长）。
// 造梦者书架：并入主站 SPA（2026-11-20）。原先独立 creators.html，点它/从它切走都是整页跳转，
// 站头在「完整版 ↔ 简化版」之间换，切 tab 时顶部会跳一下。现在和 /rank、/bar 一样返回同一份
// index.html，由 app.js route() 显示 #creatorsView——站头常驻不动，切 tab 零抖动。
app.get('/creators', (req, res) => {
  const base = seo.baseUrl(req);
  const headHtml = seo.head({
    title: `造梦者书架 - 认识认真造梦的创作者 - ${seo.SITE_NAME}`,
    description: '造梦橱窗的创作者书架：认识那些认真造梦的人，看他们的作品、访客与获赞，按访客数排序。',
    canonical: base + '/creators',
    noindex: true
  });
  // 首屏直接点亮书架 view、藏掉首页，别先闪一帧 hero 再切（站头本就常驻，这里连内容区也不抖）
  const html = shell(headHtml, '', '')
    .replace('<section id="homeView">', '<section id="homeView" style="display:none">')
    .replace('<section id="creatorsView" style="display:none">', '<section id="creatorsView">');
  sendHtml(res, html);
});

/* ---------- 形象领取（2026-11-17）----------
   口径：12 个形象全部开放，但「开放」＝可领，不是免费。默认只有一个免费的「机器人」，
   想换成别的形象，得先看一支激励视频（小程序里播，网页放不了），看完这个形象就记到账号上，
   以后换任何设备登录都还在。
   广告不新造通道：复用跨站票据那套（/api/ad/ticket）——网页出一张票二维码，扫码进小程序
   pages/adview 看完，小程序把票核销成 done，网页拿票号来这儿换形象。
   为什么不认「谁看的」：小程序里核销的是小程序那个账号，网页这里登录的可能不是同一个
   （很多人小程序是自动建号）。票一票一用、30 分钟过期，只当「这支广告确实看过」的凭据，
   认票不认人；真正挡住白拿的是「必须有票且票已 done」。
   名单要和 frontend/mascots.js 的键顺序一致：多一个少一个都只是前端多一格/少一格，
   但领取时 id 不在名单里会被拒，所以加形象要两边一起改。 */
const MASCOT_FREE_ID = 'robot';
const MASCOT_IDS = ['lamp', 'jar', 'box', 'bfly', 'moon', 'door', 'quill', 'boat', 'cloud', 'letter', 'cat', 'robot'];
// 2026-11-29 站长改口径：灯火买断下掉，吉祥物改成「看广告」或「做完体验产品任务」两条路领。
// 旧账本里的 mascot_buy 记录仍按原样显示（kind 映射不动），只是不再产生新的扣款。

function mascotOwnedOf(uid, admin) {
  if (admin) return MASCOT_IDS.slice();      // 站长本来就是来看效果的，全开
  const rec = shareData.users[uid] || {};
  const list = Array.isArray(rec.mascots) ? rec.mascots : [];
  return list.filter(id => MASCOT_IDS.indexOf(id) >= 0 && id !== MASCOT_FREE_ID);
}

/* ---------- 形象 3 天试用（2026-11-18）----------
   口径（站长拍板）：11 个付费形象各自给 3 天免费试用，第一次把它换上桌的那刻开始算（精确 72 小时），
   一人一形象只给一次；到期退回默认的机器人，想一直留着看广告或花 500 灯火买断。
   记录挂在 share.json 的 rec.mascotTrial = { 形象id: 到期时间戳 }，**过期条目永远留着**——
   它就是「这个形象已经试过一次」的凭据，删掉等于放开第二轮白用。
   游客没有账号，试用只能记在本机（前端 dm_mascot_trial）；登录后按本机的开始时间补录一次，
   接着剩下的钟点走（所以不能拿 since 把「三天前」报成「刚点」）。 */
const MASCOT_TRIAL_MS = 3 * 24 * 3600 * 1000;

function mascotTrialOf(uid) {
  const rec = (uid && shareData.users[uid]) || {};
  const m = rec.mascotTrial;
  return (m && typeof m === 'object') ? m : {};
}
// 「现在能用的形象」＝ 领到手的 + 还在试用期里的。星星罐攒灯火这种绑在能力上的判定走这个：
// 试用就是让人真用一遍（站长口径），所以试用期跟正式领取一个待遇。
function mascotUsableOf(uid, admin) {
  if (admin) return MASCOT_IDS.slice();
  const list = mascotOwnedOf(uid, admin);
  const trials = mascotTrialOf(uid);
  const now = Date.now();
  MASCOT_IDS.forEach(id => {
    if (id === MASCOT_FREE_ID || list.indexOf(id) >= 0) return;
    if ((Number(trials[id]) || 0) > now) list.push(id);
  });
  return list;
}

// 每个形象有多少人领过（2026-11-18，/mascots 页卡片上展示「N 人已领取」）：
// 直接数 share.json 里 mascots 字段含这个 id 的账号，人数少、实时算不心疼。
// 机器人是免费默认形象不走领取，它的计数恒为 0，前端不给它画这一行。
function mascotClaimCounts() {
  const counts = {};
  MASCOT_IDS.forEach(id => { counts[id] = 0; });
  Object.keys(shareData.users || {}).forEach(uid => {
    const rec = shareData.users[uid] || {};
    const list = Array.isArray(rec.mascots) ? rec.mascots : [];
    list.forEach(id => { if (counts[id] !== undefined) counts[id]++; });
  });
  return counts;
}

// 每个形象有多少人试用过（2026-11-23，/mascots 页卡片上加「N 人尝试过」）：
// 数 share.json 里 mascotTrial 记过这个形象的账号——过期条目永远留着（见上），
// 所以试用中 + 已到期的都算进来，一人一形象只算一次。机器人免费不走试用，恒为 0；
// 游客的试用记在本机，登录补录后才进这个数，属正常口径。
function mascotTryCounts() {
  const counts = {};
  MASCOT_IDS.forEach(id => { counts[id] = 0; });
  Object.keys(shareData.users || {}).forEach(uid => {
    const rec = shareData.users[uid] || {};
    const m = rec.mascotTrial;
    if (!m || typeof m !== 'object') return;
    Object.keys(m).forEach(id => {
      if (counts[id] !== undefined && (Number(m[id]) || 0) > 0) counts[id]++;
    });
  });
  return counts;
}

// 首页小助手 / /mascots 页共用：我是谁 + 我领了哪几个。
// 首页只在本地存着非默认形象时才问一次，别的时候不请求。
app.get('/api/mascots/state', (req, res) => {
  res.set('Cache-Control', 'no-store');
  const u = currentUser(req);
  const admin = isAdmin(req);
  res.json({
    admin,
    loggedIn: !!u,
    name: u ? (u.nickname || displayNameOf(u.username)) : '',
    free: MASCOT_FREE_ID,
    owned: u ? mascotOwnedOf(u.id, admin) : (admin ? MASCOT_IDS.slice() : []),
    // 试用：{ 形象id: 到期时间戳 }。游客没有账号，服务端这份是空对象，前端用本机记录顶上。
    trials: u ? mascotTrialOf(u.id) : {},
    trialMs: MASCOT_TRIAL_MS,
    counts: mascotClaimCounts(),
    tryCounts: mascotTryCounts()
  });
});

// 开试用（2026-11-18）：首次把某个付费形象换上桌时叫一次，一人一形象只给一次。
// 幂等：还在试用期里再叫，把原到期时间还回去（前端刷新页面/换设备不会重算）。
// since 只给「游客已经在本机试了两天，登录后补录」这一条路用：夹在 [现在-72h, 现在] 之间。
app.post('/api/mascots/trial', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const id = String((req.body && req.body.id) || '').trim().toLowerCase();
  if (MASCOT_IDS.indexOf(id) < 0) return res.status(400).json({ error: '没有这个形象' });
  if (!rateLimit('mtrial:' + user.id, 30, 60e3)) return res.status(429).json({ error: '点得有点快，歇一下' });
  const now = Date.now();
  if (id === MASCOT_FREE_ID) {
    return res.json({ ok: true, free: true, id, expiresAt: 0, trials: mascotTrialOf(user.id) });
  }
  if (mascotOwnedOf(user.id, false).indexOf(id) >= 0) {
    return res.json({ ok: true, owned: true, id, expiresAt: 0, trials: mascotTrialOf(user.id) });
  }
  const rec = shareRecOf(user.id);
  const map = (rec.mascotTrial && typeof rec.mascotTrial === 'object')
    ? rec.mascotTrial : (rec.mascotTrial = {});
  const had = Number(map[id]) || 0;
  if (had > now) {
    return res.json({ ok: true, again: true, id, expiresAt: had, trials: map });   // 还在试用期：幂等
  }
  if (had) {
    return res.status(409).json({
      error: '这个形象的 3 天试用已经用完了，看广告或做完限时体验任务就能一直留着',
      trialUsed: true, id, expiresAt: had, trials: map
    });
  }
  let start = Number(req.body && req.body.since) || now;
  start = Math.min(start, now);
  start = Math.max(start, now - MASCOT_TRIAL_MS);
  map[id] = start + MASCOT_TRIAL_MS;
  saveShareSoon();
  res.json({ ok: true, id, expiresAt: map[id], trials: map });
});

// 领取：票换成形象。要登录（形象挂在账号上），要有票，票得是「已看完」的。
app.post('/api/mascots/claim', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const id = String((req.body && req.body.id) || '').trim().toLowerCase();
  if (MASCOT_IDS.indexOf(id) < 0) return res.status(400).json({ error: '没有这个形象' });
  if (id === MASCOT_FREE_ID) return res.json({ ok: true, already: true, id, owned: mascotOwnedOf(user.id, false) });
  if (!rateLimit('mclaim:' + user.id, 30, 60e3)) return res.status(429).json({ error: '点得有点快，歇一下' });
  const owned = mascotOwnedOf(user.id, false);
  if (owned.indexOf(id) >= 0) return res.json({ ok: true, already: true, id, owned });   // 幂等：已经有了就不再要票

  const tid = String((req.body && req.body.ticket) || '').trim().toLowerCase();
  if (!AD_TICKET_ID_RE.test(tid)) return res.status(400).json({ error: '票号不对，回页面刷新重出一张' });
  const all = adTicketsLoad();
  const it = all[tid];
  if (!it) return res.status(404).json({ error: '这张码过期了，重新出一张再扫', expired: true });
  if (!it.done) return res.status(403).json({ error: '这支广告还没看完，看完会自动领取' });
  if (it.mascotId) {
    return res.status(409).json({ error: '这张码已经领过一个形象了，再领要看下一支', used: true, mascotId: it.mascotId });
  }
  it.mascotId = id;
  it.mascotUid = user.id;
  it.mascotAt = Date.now();
  adTicketsSave(all);
  const rec = shareRecOf(user.id);
  rec.mascots = owned.concat(id);
  saveShareSoon();
  res.json({ ok: true, id, owned: rec.mascots.slice() });
});

// 限时任务奖励：一份截图审核通过 → 灯火照发，再送一只小住客（2026-11-29 站长口径：一个产品只送一只）。
// 优先发提交时挑中的那只（rec.mascot，从 /mascots 卡片进来时带上）；没挑或已经有了就按顺序
// 选一只还没拥有的。全领过了只发灯火，不重复发。只在审核通过那一瞬间调一次，
// AI 初审通过和人工点通过都走这里，别在两处各写一份发放逻辑。
function grantLimitedTaskReward(rec) {
  const total = addPoints(rec.uid, rec.points, 'limitedtask', rec.id);
  const rec2 = shareRecOf(rec.uid);
  const owned = Array.isArray(rec2.mascots) ? rec2.mascots.slice() : [];
  let picked = '';
  const want = String((rec && rec.mascot) || '').trim().toLowerCase();
  if (MASCOT_IDS.indexOf(want) >= 0 && want !== MASCOT_FREE_ID && owned.indexOf(want) < 0) picked = want;
  if (!picked) picked = MASCOT_IDS.find(id => id !== MASCOT_FREE_ID && owned.indexOf(id) < 0) || '';
  if (picked) { rec2.mascots = owned.concat(picked); saveShareSoon(); }
  addNotice(rec.uid, {
    kind: 'points', link: '/tasks', points: rec.points, delta: rec.points,
    title: `「${rec.itemName || '限时任务'}」奖励 +${rec.points} 盏灯火`,
    text: `注册截图审核通过，${rec.points} 盏灯火已到账${picked ? '，另外送了你一只小住客' : '，小住客你已经全领过了'}，当前余额 ${total} 盏。这个任务不能再领第二次。`
  });
  return { points: total, mascot: picked };
}

app.get('/rules', (req, res) => {
  const base = seo.baseUrl(req);
  const headHtml = seo.head({
    title: `作品规范 - 能传什么、二维码怎么放、违规怎么处理 - ${seo.SITE_NAME}`,
    description: truncateText(
      '造梦橱窗作品上传规范：可以上传本人创作或已获授权的作品；只放微信小程序码、产品主页和仓库链接，禁放个人微信、公众号、收款码与外链下载码；截图不得截取付费内容；代理 IP、翻墙类工具一律不收；违规按四级处理，原作者可申请移除。', 150),
    keywords: '作品规范,投稿规范,上传规则,二维码规范,侵权处理,造梦橱窗',
    canonical: base + '/rules',
    type: 'website',
    jsonLd: [
      seo.breadcrumbLd(base, [{ name: '首页', href: '/' }, { name: '作品规范' }]),
      {
        '@context': 'https://schema.org',
        '@type': 'WebPage',
        name: '作品规范',
        description: '造梦橱窗的作品上传规范、二维码与链接要求、侵权处理与申诉流程。',
        url: base + '/rules'
      }
    ]
  });

  const block = `<div id="seoContent" class="seo-wrap">
  ${seo.breadcrumbHtml(base, [{ name: '首页', href: '/' }, { name: '作品规范' }])}
  <div class="page-head">
    <h1>${seo.svgIco('rules')} 作品规范</h1>
    <p>这里展示的是作者自己做的东西。上传前对照自查，看不懂的地方<a href="/?feedback=1">直接问我们</a>，别猜</p>
  </div>
  <div class="rules-doc">

    <section class="rules-sec">
      <h2>一、可以上传什么</h2>
      <ul class="rules-list">
        <li>你本人创作的作品：网站、小程序、App、插件、工具、设计、文档等。</li>
        <li>作品的使用入口：链接、截图、二维码都可以一起提交。</li>
        <li><b>代发他人作品</b>：必须已获得作者授权，并在简介里写明原作者；未授权的代发不予上架。</li>
        <li><b>想推荐别人的作品</b>：把投稿页发给作者本人；站内已有的条目，原作者可以用「认领」归到自己名下。橱窗不设代收录通道。</li>
      </ul>
    </section>

    <section class="rules-sec">
      <h2>二、截图和图片</h2>
      <ul class="rules-list">
        <li>只截<b>公开可看</b>的内容。截取付费、会员专享、需要登录才看得到的界面，视为侵权。</li>
        <li>截图是为了说明作品用途，<b>不替代作品本身</b>：一件作品 1-2 张讲清就够，宣传图最多 9 张，别把整站页面全搬过来。</li>
        <li>图片里不要出现个人微信、群二维码、收款码、外部网址。</li>
        <li>截图中的第三方素材（插画、字体、人物肖像）也需你有使用权；出问题由投稿者负责。</li>
      </ul>
    </section>

    <section class="rules-sec">
      <h2>三、二维码和链接（最容易踩的一条）</h2>
      <p class="rules-sub">可以放</p>
      <ul class="rules-list is-ok">
        <li>微信小程序码（小程序二维码、太阳码）。</li>
        <li>你自己的产品主页、GitHub / Gitee 等开源仓库、应用商店页面链接。</li>
      </ul>
      <p class="rules-sub">不能放（发现即下架）</p>
      <ul class="rules-list is-no">
        <li>个人微信、微信群二维码，以及「扫码加我」类引导。</li>
        <li>公众号二维码、引导关注公众号。</li>
        <li>站外 App 下载码、带网址的二维码、邀请码、返利码。</li>
        <li>收款码、支付码、付费进群 / 付费领取类二维码。</li>
        <li>扫码领福利、抽奖、返利等带诱导的入口。</li>
      </ul>
      <p class="rules-note">橱窗只做展示：不提供跳转到第三方小程序的按钮，也不代作者导流。二维码是作品的一部分，能不能用、怎么用由作者负责。</p>
    </section>

    <section class="rules-sec">
      <h2>四、内容底线</h2>
      <ul class="rules-list">
        <li>不得上传违法违规、色情低俗、赌博诈骗、暴力血腥内容。</li>
        <li><b>不收「换网络环境」类工具——这是一条硬红线。</b>代理 IP、住宅 / 机房代理、VPN、科学上网（翻墙）、指纹浏览器、多账号防关联这类服务一律不收，不管它包装成「数据采集」「跨境电商」「广告验证」还是「多店铺运营」：在境内没有电信业务资质就对外提供这类服务，属违法经营，我们不替它做分发。这条不做自动拒稿——「代理服务器」「代理记账」这些正常写法也会命中相关词，所以投稿里出现这类词会<b>转人工确认</b>，人看过用途就放行。</li>
        <li><b>涉虚拟货币的内容单独一档：收，但不推荐。</b>区块链资讯、链上数据、行情 / 计算类工具可以提交，站里会挂「涉币 · 信息参考」提示；这类作品<b>不进榜单、不进星梦期刊，也不能用灯火买推荐位</b>。站方只做信息展示，不背书、不担保，也不构成投资建议。涉及虚拟货币交易、兑换、撮合、代币发行或交易所开户导流的，仍然不收。</li>
        <li>不得侵犯他人著作权、商标权、肖像权；盗用他人作品直接删除。</li>
        <li>不得发布虚假信息，或夸大效果误导他人；不得冒用「官方」「认证」「合作」名义。</li>
        <li>不得把橱窗当纯广告位（同一账号批量刷同质化内容会被限流）。</li>
        <li><b>标题和一句话介绍，先写清「它是什么」。</b>别把「免费」「永久免费」「限时 0 元」「神器」这类词堆在最前面当钩子——最值钱的位置留给作品本身：真免费，介绍里说一句就够，读者想知道的是它能替他干什么。一个简单的自查：这句话换到别人的作品上还成立，那它就是空话。酒香不怕巷子深，东西打磨好了，比什么形容词都管用。这类写法不扣分、不下架：审核时请你改一版再上线，已经上线的提醒后改过来就行。</li>
      </ul>
    </section>

    <section class="rules-sec">
      <h2>五、违规怎么处理</h2>
      <ol class="rules-list is-step">
        <li><b>入口不合规、文案有诱导</b>：作品先下架并通知修改，改好可重新提交，不影响账号。</li>
        <li><b>涉嫌侵权或盗用</b>：作品下架删除，保留提交记录，多次发生限制投稿。</li>
        <li><b>违法违规、诈骗、收款码、外链导流、代理 IP / 翻墙类服务</b>：直接下架并封禁账号，已发的灯火等权益一并作废。</li>
        <li><b>涉嫌犯罪</b>：保存证据并配合有关部门调查。</li>
      </ol>
      <p class="rules-note">处理结果通过站内消息告知。封禁账号的作品不再公开展示，数据保留用于必要时的核查。</p>
    </section>

    <section class="rules-sec">
      <h2>六、举报、认领与移除</h2>
      <ul class="rules-list">
        <li>任何作品页底部都能<b>投诉</b>，选原因即可提交，不必登录。</li>
        <li><b>你是原作者</b>：投诉时选「我是原作者，希望移除」，附上能证明身份的材料（作品后台截图、发布记录等），我们优先处理，一般 1-2 个工作日。</li>
        <li>收到有效通知即先下架，不等核实完毕——下架不等于认定侵权，核实后该恢复的会恢复。</li>
        <li>作者对处理结果有异议，可通过站内消息附材料申诉，复核后恢复或维持。</li>
      </ul>
    </section>

    <section class="rules-sec">
      <h2>七、责任说明</h2>
      <ul class="rules-list">
        <li>勾选同意并提交，即表示你对该内容负责，并已取得必要授权。</li>
        <li>平台不对作品可用性、安全性做担保；出现的纠纷由作者与使用者自行解决。</li>
        <li>平台仅在展示所必需的范围内使用你提交的内容，不另作他用。</li>
      </ul>
    </section>

    <section class="rules-sec">
      <h2>八、灯火换的推荐位，怎么算钱</h2>
      <p class="rules-note">用灯火换一个推荐位，换的是「被真人看见」的次数，不是「页面被打开」的次数。把算法摊开写清楚，你才知道灯火花在哪儿。</p>
      <ul class="rules-list">
        <li><b>看见才算，没看见不收。</b>作品卡要真的滚进屏幕、露出一半以上，才记一次。这一步由浏览器自带的 IntersectionObserver（可见性检测）判定：挂在页面底部没滑到、轮播里还没轮到它，都不计数、也不扣灯火。</li>
        <li><b>同一个人不重复收。</b>同一次浏览里同一张卡只记一次；同一个人一天最多扣 1 次曝光、3 次点击，之后再看见、再点开，作品照常展示，但不再扣灯火。刷新、反复看，也刷不出额外消耗。</li>
        <li><b>自己看自己不收。</b>你打开自己的作品页不消耗灯火；正在看的这件作品，也不会在详情页里给自己推自己。</li>
        <li><b>只在推荐卡上算。</b>只有带「推荐」角标的那张卡被看到、被点开才扣灯火。作品在「最新」「最热」「随便逛逛」里被正常浏览、点开、点赞收藏，都不扣灯火；投放也不会改变这几处的排序——不会让作品插队，也不会给它加分，那几处只按作品自己收到的赞、收藏、评论和真实访问排。</li>
        <li><b>按位置各算各的。</b>一件作品可以同时投几个位置，每个位置单独计：同一个人先在首页第一格看到、点进详情又看到，就是两笔，各扣各自那一单——两块位置确实都露了面。反过来，同一笔投放哪怕在几个展示面（榜单页和酒馆、随便逛逛）都露了面，同一个人一天仍只扣 1 次。</li>
        <li><b>同时最多 5 条在投。</b>网页和小程序共用这个名额；同一件作品在同一个位置只能挂一条，位置本身不设库存，多人同投时每次随机展示一条、各家机会均等。有单子投完、到期或撤下，名额立刻空出来。</li>
        <li><b>花了多少，自己能查。</b>「我的投放」里每一单都写着已消耗多少盏、撤下还能退多少盏；投出去点「看效果」，能亲眼看到自己的作品卡挂在哪个位置，不用猜。</li>
        <li><b>没用完能退。</b>额度用完自动下线；没投完随时可以撤下，剩下的按原价退回灯火，一分不差。</li>
      </ul>
      <p class="rules-note">一句话：<b>只有真人真的看见了，才花你一盏灯火。</b>看不见的不算、重复看的不算、自己看的不算。</p>
      <p class="rules-note"><b>推荐位是作者自荐，不是站方背书或精选。</b>卡片上会显示作者署名，方便你判断信息来源；发现违规内容，可在作品页底部投诉。</p>
    </section>

    <section class="rules-sec">
      <h2>九、灯火怎么攒、怎么用</h2>
      <p class="rules-note">灯火是站内使用的积分：签到、看广告、投稿、分享等都能攒，攒下的灯火可以用来换推荐位，也可以送给喜欢的作品。</p>
      <ul class="rules-list">
        <li><b>免费途径都能攒。</b>每天签到、看激励视频广告、邀请好友注册、投稿过审、点亮开源项目，都会按规则赠送灯火。</li>
        <li><b>断签能补，但有上限。</b>忘了签、连签断了，可以在小程序看一支激励视频补回一天（补哪天就发那天档位的灯火），补满缺口后今天再签到就接着原来的连签走。缺口最多 3 天，最近 7 天最多补 3 次，一支广告只补一天。</li>
        <li><b>花在哪儿自己定。</b>灯火可以换推荐位曝光，让更多人看见作品；也可以送给喜欢的作者，为作品点一盏灯。</li>
        <li><b>赠送规则会调整。</b>如果运营成本变了，我们可能调整各途径赠送的数量和周期，调整后会在这里说明。</li>
        <li><b>和付费广告是两条账。</b>顶部广告位是企业投放，明码标价、带「广告」角标；它和灯火分开记账。</li>
      </ul>
    </section>

    <section class="rules-sec">
      <h2>十、企业认证产品与工具推荐</h2>
      <p class="rules-note">站里两类企业条目，2026-11-22 起口径分开：<b>核验过主体的企业认证产品，按普通作品同池参与</b>；没认证的外部工具推荐仍是推广位，单独标出来。</p>
      <ul class="rules-list">
        <li><b>企业认证产品跟普通作品一样。</b>站长核验营业执照后，产品以企业主体名进入作品库：作者名后面挂企业认证小盾章，有详情页，也能被点赞、收藏、评论。<b>榜单、星梦期刊、随便逛逛、搜索和分类页都按普通作品的同一套规则排</b>，算进作品总数；在造梦者书架的「企业认证」tab 里也能集中看到，但那只是方便查看，不是另一个流量池。</li>
        <li><b>认证作者的已上线作品同样如此。</b>作者本人贴了企业认证的，他发布的作品既在作者榜和作品流里正常参与排行、随便看看，也会出现在书架的企业认证 tab——认证只是多一枚主体背书徽章，不把作品从普通池子里拿走。</li>
        <li><b>带返佣的会标明「合作」。</b>如果这条产品链接是我们参与推广、能拿到返佣的，会写清「合作」，让你在点之前就知道；不写的就是没有返佣的普通推荐。</li>
        <li><b>没认证的工具卡仍是推广位。</b>角标写「工具」、底脚是「去试试 ↗」的卡片，点开先弹说明再外跳产品主页。它们不进榜单、不进星梦期刊、不进编年史，也不算进作品总数，没有点赞收藏评论——这条口径没变。</li>
        <li><b>想推荐工具或产品。</b>你在做作品时用过特别顺手的工具，可以在作品页底部「意见建议」里告诉我们；企业产品走 /enterprise 入驻并核验主体，值得的我们会加进去。</li>
      </ul>
      <p class="rules-note">一句话：<b>认证产品同池排行，普通工具卡看得见区别。</b></p>
    </section>

    <p class="rules-foot">规范会随平台规则调整，重要变更在站内通知。最近更新：2026-12-23。</p>
    <p class="seo-more"><a class="btn-ghost" href="/publish">继续发布产品 →</a> <a class="btn-ghost" href="/">← 返回首页</a> <a class="btn-ghost" href="/howto">投稿指南 →</a></p>
  </div>
</div>`;
  sendHtml(res, shell(headHtml, block)); // 全量渲染：规范页是长期入口，真人也要能直接打开
});

// ---------- 分类/形态聚合页的编辑导语（SEO，2026-11-11） ----------
// 一页一段人话，讲清这个分类适合谁、东西长什么样、怎么挑着用——替代原来只有
// 一行 subtitle 的薄页面。全部是通用描述，不含会过时的数字；数字仍由 facts 区展示。
// 新增分类没写导语时走 composeListIntro() 兜底，用真实统计拼一段，不与 description 撞模板。
const CATEGORY_INTROS = {
  '效率工具': '这一类都围绕「把活干快」：待办清单、笔记知识库、截图贴图、格式转换、批量重命名、剪贴板管理……挑的时候建议先想清楚自己要解决的那个具体动作，再看卡片上的「开源」和「Web 即用」标注——能在浏览器里直接打开的优先试，满意了再考虑装客户端。本页默认按上架时间排序，点开卡片能看到截图、介绍和真实访客的反馈，顺手可以收藏进自己的清单慢慢比。',
  '生活助手': '记账、打卡、菜谱、天气、日程提醒……这一类作品都为了把日常生活里的小麻烦一个个消掉。它们大多轻量、免费、打开即用，不用注册也能先玩起来。挑的时候留意卡片标注的可用平台：手机上用得多就优先看带小程序版的，电脑前用得多就挑 Web 或桌面客户端。点开卡片有截图和作者说明，适合先收藏两三件轮着用一周，留下最顺手的那个。',
  '内容创作': '写作、做图、剪视频、配字幕、排版发布——这一类工具服务的都是「要把东西做出来发出去」的人。里面既有独立的编辑器，也有配合公众号、小红书、B 站使用的小工具。建议按你常用的创作环节来找：灵感收集、正文撰写、封面制作、发布排版，每个环节挑一件就够用。开源作品可以直接看源码，想自己改主题、接自己图床的会省不少事。',
  '学习教育': '背单词、刷题、做卡片、看教程进度……这一类作品更适合「要长期坚持」的学习场景，所以挑选的关键不是功能多，而是用起来 friction 够不够小：打开快、记得住进度、手机上也能用。卡片里标注了小程序版的可以扫码直接进，通勤路上就能用起来。先想清楚你要坚持的是什么（单词、刷题、复习计划），再从列表里挑一件用满一周，比囤一堆工具有用得多。',
  '娱乐游戏': '能直接在浏览器或微信里打开的小游戏和小玩意：休闲闯关、双人对战、解谜、抽签互动……这一类的共同点是零安装、点开就玩，适合摸鱼十分钟或者和朋友来一局。双人对战类的记得看说明里的联机方式，有的扫码就能和好友开一局。觉得好玩的话，给作者点个赞或者留条反馈，独立开发者很吃这套。',
  '开发工具': 'JSON 格式化、正则调试、接口 Mock、色值转换、正则速查……这一类是写给写代码的人的，特点是「小而准」：每件只解决一个高频动作，多数带 Web 版，收藏到浏览器书签栏随开随用。开源作品占比较高，想改造成团队内部工具的可以直接拿源码。挑的时候留意卡片上的「开源附源码」和「浏览器即用」两个标注，基本能覆盖你的两种使用姿势。',
  '自媒体工具': '写公众号、发小红书、剪短视频、做封面图……这一类工具专门服务内容运营的各个环节：标题起名、封面制作、数据看板、评论区管理。挑的时候按你最花时间的那个环节找，不要一次装一整套。带 Web 版的可以先免费用起来，觉得离不开再支持作者。点开卡片能看到实际效果截图，比看功能列表直观得多。',
  '音乐媒体': '在线电台、白噪音、播客客户端、乐谱工具……这一类适合想「边做别的边听点什么」的人。白噪音和电台类的多数支持浏览器直接打开，配合学习或工作场景刚好；播客类的留意有没有订阅功能，能不能记住播放进度。卡片上有试听入口的先点进去听两分钟，再决定收不收藏。',
  '手工 DIY': '折纸图解、编织图谱、手工教程、材料清单管理……这一类作品面向喜欢动手做实物的人。多数是图文教程或者辅助设计的小工具（比如纸模型展开图、串珠配色器）。挑的时候留意教程是否分步骤、有没有材料清单，做的时候照着一步步来成功率更高。如果你自己也在写教程，欢迎投稿分享出来。',
  '亲子时光': '给家长和孩子一起用的东西：识字卡、涂色模板、亲子游戏、成长记录……这一类的共同点是大人孩子能一起上手，不需要孩子自己操作复杂界面。挑的时候注意适龄标注和是否需要打印，部分作品支持直接导出图片去打印店。睡前十分钟、周末下午茶，都是这些小玩意的好场景。',
  '刷题网站': '面向算法面试、考证刷题的在线题库：按标签分类、记录错题、模拟考试。挑选时重点看三件事：题库是否持续更新、有没有你目标方向的专项标签、是否支持记住做题进度。多数支持浏览器直接打开，注册成本很低，建议先用浏览器版试刷一周再决定要不要深入。配合本站「学习教育」分类的时间管理工具效果更好。',
  '悠闲放松': '白噪音、呼吸练习、电子宠物、减压小游戏……这一类没有 KPI，纯粹为了让你歇口气。全部免安装，点开即用，适合工作间隙两分钟或者睡前放松。挑的时候不用纠结功能对比，看着顺眼就点进去试，不喜欢就换下一件。这一类里藏着不少独立开发者的小情趣，值得慢慢翻。',
  '玄学占卜': '塔罗、运势、抽签、解梦……这一类是娱乐向的电子小占卜，图个乐子和仪式感，请理性看待结果，重要决策还是靠你自己。多数支持浏览器直接打开，抽完还能分享给朋友一起玩。界面和文案的用心程度差别挺大，点开卡片看截图，挑个你喜欢的画风。',
  '广播播客': '中文播客客户端、电台聚合、音频剪辑……这一类适合播客听众和想自己做节目的人。听众侧重点看订阅管理和播放进度同步；创作者侧可以找录音、降噪、剪辑的小工具。多数带 Web 版，先试再收藏。通勤和做家务是最典型的使用场景，手机端配合小程序版更顺手。',
  '众言社区': '留言墙、许愿板、匿名树洞……这一类作品的共同点是「大家都能写一句」，适合活动暖场、团队破冰或者个人主页的访客留言板。多数开源，想给自己项目加个留言板的可以直接部署源码。作为访客，点进去写两句支持作者也是很好的玩法。',
  '个人站': '别人做出来的个人主页、作品集、博客和数字花园。逛这一类的乐趣是看看别人怎么介绍自己、怎么组织自己的内容，顺便偷师排版和栏目设计。不少作者把自己的建站过程写在站里，想搭自己主页的话，先逛几个再动手，能少走很多弯路。部分作品开源，模板可以直接抄作业。',
  '日常办公': '会议纪要、周报生成、PDF 处理、Excel 小工具……这一类瞄准的是每天都要重复的办公动作。挑选思路和效率工具类似，但更看重「稳定不折腾」：优先选浏览器直开、不需要上传敏感文件的，涉及公司数据的谨慎使用在线版。点开卡片看演示截图，确认流程和你的一致再收藏。',
  '导航': '程序员导航、设计师导航、学习资源导航……这一类是「站中站」，把某个领域的常用网站按板块整理好。挑选时看两点：收录是否还在更新（死链多的直接跳过）、板块划分是否符合你的使用习惯。建议只收藏一两枚最合你口味的，别囤一排导航站。',
  '户外运动': '骑行路线、徒步记录、装备清单、天气窗口查询……这一类服务跑步、骑行、徒步、露营爱好者。多数需要配合手机使用，标注了小程序版的扫码就能进，户外场景下不用专门装 App。出发前记得确认作品的定位权限要求，只把定位交给信得过的作者。'
};
const TYPE_INTROS = {
  'Web': '这一页收的都是打开浏览器就能用的作品：不用下载、不用注册（大部分），网址点开就是全部功能。桌面和手机都能访问，适合先白嫖再决定要不要收藏。缺点是依赖网络，离线场景还是得找客户端版。',
  'iOS': '这一页收的是有苹果端的作品，多数同时提供网页版作为轻量替代。App Store 上架的会标注跳转方式，TestFlight 内测的记得看作者说明。iPhone 用户可以配合「小程序」筛选，很多作品两种入口都有。',
  'Android': '这一页收的是支持安卓端的作品：有的是 APK 直装，有的上架了应用商店，也有的用小程序替代了原生 App。安装前留意卡片说明里的来源渠道，尽量从作者指定的渠道下载。手机用户也可以先逛「小程序」页，即点即用不用安装。',
  'macOS': '这一页收的是 Mac 上好用的作品：菜单栏工具、原生应用、brew 可装的命令行小玩意。Mac 软件普遍收费比例高一些，卡片上有「开源」标注的可以先自己编译白嫖。配合「浏览器插件」和「cli 命令行」两个页面能凑齐一套工作流。',
  'Windows': '这一页收的是 Windows 桌面端的作品：效率小工具、桌面客户端、绿色免安装版。下载时留意位数和运行库要求，标注「开源」的可以自己构建。没有合适桌面版的，不妨先看看同作品的 Web 版能不能顶上。',
  'Linux': '这一页收的是 Linux 用户能用上的作品：自托管服务、命令行工具、开源桌面应用。多数开源且提供部署文档，适合有服务器或者爱折腾终端的用户。配合「API」和「cli 命令行」页面食用更佳。',
  '小程序': '这一页收的都是微信小程序，扫码或者点卡片里的码就能直接用，不用下载安装。适合把高频小工具放进微信里随用随开：查个东西、记一笔、跟朋友开一局。注意小程序的体验入口在本站卡片右侧的「小程序码」，长按识别即可。',
  '浏览器插件': '这一页收的是 Chrome / Edge 扩展：划词翻译、截图贴边、标签页管理、购物比价……装完就长在浏览器里，是提升 browsing 体验最直接的品类。安装时从卡片说明给的官方渠道进，留意权限申请是否克制。配合「Web」页一起逛，基本能武装好你的浏览器。',
  '机器人': '这一页收的是聊天机器人和自动化 bot：微信机器人、QQ bot、Telegram bot。这类作品需要按作者说明接入，使用门槛略高，但自动化收益也大。挑之前确认你用的聊天平台对得上，再看维护频率——bot 类作品弃坑率高，选最近还在更新的。',
  'API': '这一页收的是提供开放接口的作品和服务：天气查询、翻译、短链生成。适合开发者直接接进自己的项目里，卡片上标注了文档地址和是否需要密钥。调用前看清楚限流政策，开源的可以自己部署一份避开配额。',
  'cli 命令行': '这一页收的是终端党的最爱：一行命令解决一个问题的 cli 工具。多数开源、支持 brew / npm / cargo 安装，卡片上有安装命令示例。适合把高频操作（格式转换、文件处理、git 辅助）固化成肌肉记忆，配合 shell alias 效率翻倍。'
};
function composeListIntro(kind, name, pool) {
  const isCat = kind === 'c';
  const submissionRule = '注册并完成手机号核验后提交即可上线。';
  if (!pool.length) {
    return isCat
      ? `「${name}」分类现在还没有已上架的作品。欢迎你来投稿补上第一件。${submissionRule}`
      : `还没有支持「${name}」形态的作品上架。如果你的作品支持这个形态，欢迎投稿。${submissionRule}`;
  }
  const openSource = pool.filter(w => w.openSource === true).length;
  const webCount = pool.filter(w => typesOf(w).includes('Web')).length;
  const bits = [isCat ? `「${name}」分类现有 ${pool.length} 件已上架作品` : `现有 ${pool.length} 件支持「${name}」形态的已上架作品`];
  if (openSource) bits.push(`其中 ${openSource} 件标注开源并附源码地址`);
  if (webCount) bits.push(`${webCount} 件提供浏览器版`);
  return bits.join('，') + '。' + submissionRule + '收费、登录与可用性以各作品详情页的作者说明为准。';
}

function listPageRoute(kind) {
  return (req, res) => {
    const base = seo.baseUrl(req);
    const name = String(req.params.name || '');
    const valid = kind === 'c' ? categories.includes(name) : ALL_TYPES_LEGACY.includes(name);
    // 2026-12-14 英文面：分类/形态列表页 SSR 池子只留英文作品（SPA 走 /api/works 同口径）
    const pool = byNewest(enList(visibleWorks()).filter(w =>
      kind === 'c' ? catsOf(w).includes(name) : typesOf(w).includes(name)));

    if (!valid) {
      const headHtml = seo.head({
        title: `分类不存在 - ${seo.SITE_NAME}`,
        description: '该分类不存在。',
        canonical: base + '/',
        noindex: true
      });
      return sendHtml(res, shell(headHtml, notFoundBlock(base)), 404);
    }
    // ?rss=1：直接在分类页地址后加参数拿 feed，不用记 /feed/c/... 这种路径
    if (String(req.query.rss || '') === '1') {
      const pageLink = base + '/' + kind + '/' + encodeURIComponent(name);
      const label = kind === 'c' ? `${name}类作品` : `${name}形态作品`;
      return res.type('application/rss+xml').set('Cache-Control', 'public, max-age=1800').send(
        seo.rssXml(base, withAuthorNames(pool.slice(0, 30)), {
          title: `${label} · ${seo.SITE_NAME}`,
          link: pageLink,
          description: `${label}，最近收录的 ${Math.min(30, pool.length)} 件作品。完整列表：${pageLink}`
        }));
    }

    const page = Math.max(1, parseInt(req.query.page) || 1);
    const pageSize = 24;
    const items = pool.slice((page - 1) * pageSize, page * pageSize);
    const hasMore = page * pageSize < pool.length;
    const pathBase = '/' + kind + '/' + encodeURIComponent(name);
    const canonical = base + pathBase + (page > 1 ? `?page=${page}` : '');

    const h1 = kind === 'c' ? `${name}类作品` : `${name}形态的作品`;
    const label = kind === 'c' ? `「${name}」分类` : `「${name}」形态`;
    // 少于 3 件的聚合页不参与收录，但保留 follow，让里面的作品链接还能被顺藤摸到
    const thin = pool.length < 3 || !items.length; // 空分页也算薄内容，不收录
    const facts = {
      count: pool.length,
      openSource: pool.filter(w => w.openSource === true).length,
      paid: pool.filter(w => !!w.paid).length,
      webCount: pool.filter(w => typesOf(w).includes('Web')).length,
      miniCount: pool.filter(w => typesOf(w).includes('小程序')).length,
      latestTitle: pool[0] ? pool[0].title : '',
      latestDate: String(pool[0] ? pool[0].createdAt : '').slice(0, 10)
    };
    const pageSuffix = page > 1 ? ` · 第 ${page} 页` : '';
    const title = kind === 'c'
      ? `${name}作品推荐 · ${pool.length} 件独立开发合集${pageSuffix} - ${seo.SITE_NAME}`
      : `${name}作品合集 · ${pool.length} 件独立开发作品${pageSuffix} - ${seo.SITE_NAME}`;
    const topTitles = pool.slice(0, 3).map(w => w.title).join('、');
    const paidNote = facts.paid ? `${facts.paid} 件标注含付费版本，` : '';
    const desc = truncateText(
      `收录 ${pool.length} 件${name}${kind === 'c' ? '类' : '形态'}作品，` +
      `${facts.openSource} 件标注开源，${paidNote}${facts.webCount} 件提供浏览器版。` +
      `包含 ${topTitles} 等。注册并完成手机号核验后投稿即上线；收费与可用性以作者说明为准。`, 160);

    const prevHref = page > 1 ? pathBase + (page - 1 > 1 ? `?page=${page - 1}` : '') : '';
    const nextHref = hasMore ? `${pathBase}?page=${page + 1}` : '';
    // 2026-12-24 需求长尾页内链：本分类下至少命中 2 件的需求页才挂出来（与 /use/:slug 同一份匹配结果）
    const useLinks = kind === 'c' ? usePages().map(u => {
      const hit = u.works.filter(w => catsOf(w).includes(name)).length;
      return hit >= 2 ? { name: u.name, href: '/use/' + encodeURIComponent(u.slug) } : null;
    }).filter(Boolean).slice(0, 8) : [];

    sendHtml(res, injectSiteShell(seo.listPage(base, {
      title,
      description: desc,
      h1,
      activeName: name,
      kind,
      subtitle: `共 ${pool.length} 件${kind === 'c' ? '同分类' : '同形态'}作品，点击卡片查看详情与体验地址`,
      // 编辑导语：优先用人工写的分段，没写到的分类/形态用真实统计兜底
      intro: (kind === 'c' ? CATEGORY_INTROS[name] : TYPE_INTROS[name]) || composeListIntro(kind, name, pool),
      noindex: thin ? 'follow' : false,
      facts: thin ? null : facts,
      items: withAuthorNames(items),
      trail: [{ name: '首页', href: '/' }, { name: h1 }],
      page,
      hasMore,
      prevHref,
      nextHref,
      canonical,
      categories: kind === 'c' ? orderedCategories() : WORK_TYPES,
      types: WORK_TYPES,
      // 筛选胶囊上的数量徽标：各形态/分类下的可见作品数（与卡片列表同一口径）
      image: items[0] ? seo.absolute(base, items[0].image) : '',
      imageAlt: items[0] ? `${items[0].title} 作品截图` : `${name}作品合集`,
      extra: `<link rel="alternate" type="application/rss+xml" title="${seo.esc(label)} RSS" href="/feed/${kind}/${encodeURIComponent(name)}.xml" />`,
      counts: (() => {
        const vis = enList(visibleWorks());
        const m = {};
        (kind === 'c' ? orderedCategories() : WORK_TYPES).forEach(n => {
          m[n] = vis.filter(w => kind === 'c' ? catsOf(w).includes(n) : typesOf(w).includes(n)).length;
        });
        return m;
      })(),
      useLinks
    }), 'plain'));
  };
}

app.get('/c/:name', listPageRoute('c'));
app.get('/t/:name', listPageRoute('t'));

// ---------- 需求长尾页（2026-12-24）----------
// 需求词来自站内真实搜索词（视频转pdf / 记账 / 简历 / 错题本 …）与体检报告建议，配置在 content/uses.json。
// 匹配只扫 标题 + titleName + keywords + 分类（小写包含），命中任一 kws 且不含 ex 才算；不扫正文，免得泛词把无关作品拖进来。
// 口径：命中可见作品 >= minWorks 才可索引、进 sitemap、进 /use 索引页；不足的仍可打开但 noindex,follow；
// 配置里没有的 slug 一律 404（同 /c/:name 不存在）。改文案/加需求只改 json，按 mtime 热读，不用重启。
const USES_FILE = path.join(__dirname, 'content', 'uses.json');
let usesCache = { mtime: -1, enabled: false, min: 3, list: [] };
function loadUses() {
  let mtime = 0;
  try { mtime = fs.statSync(USES_FILE).mtimeMs; } catch { return usesCache; }
  if (mtime === usesCache.mtime) return usesCache;
  try {
    const raw = JSON.parse(fs.readFileSync(USES_FILE, 'utf8'));
    const list = (Array.isArray(raw) ? raw : (raw.uses || []))
      .filter(u => u && u.slug && u.name && Array.isArray(u.kws) && u.kws.length)
      .map(u => ({
        slug: String(u.slug), name: String(u.name),
        kws: u.kws.map(k => String(k).toLowerCase()),
        ex: (u.ex || []).map(k => String(k).toLowerCase()),
        intro: String(u.intro || '')
      }));
    usesCache = { mtime, enabled: !(raw && raw.enabled === false), min: Math.max(1, Number(raw && raw.minWorks) || 3), list };
  } catch (e) { console.warn('[uses] content/uses.json 解析失败，沿用上次配置:', e.message); }
  return usesCache;
}

// ---------- 搜索下拉：专题 / 需求的模糊匹配（2026-12-29 站长）----------
// 搜「markdown」时，除了作品和 AI 找找，也把命中的「需求 · Markdown」「专题 · 笔记与知识库」
// 一并列进下拉结果，点一下直接去 /use/<slug> 或 /topic/<slug>。
// 打分复用 /api/works 同一套 search-rank.js（原文 / 拼音 / 声母 / 错字 / 长词切片），
// 只是字段换成专题的标题/标签/副标题与需求的名称/kws；不混进 /api/works 的「共 N 件」。
const NAV_SEARCH_TOPIC = createSearcher({
  fields: [
    [x => x.title, 12],
    [x => (x.tags || []).join(' '), 10],
    [x => x.subtitle || '', 5],
    [x => x.slug || '', 3]
  ]
});
const NAV_SEARCH_USE = createSearcher({
  fields: [
    [x => x.name, 12],
    [x => (x.kws || []).join(' '), 10],
    [x => x.slug || '', 3]
  ]
});
let navIndexCache = { stamp: '', topics: [], uses: [] };
function navSearchCandidates() {
  const tf = topicsData();
  const uc = loadUses();
  const stamp = String(tf.updatedAt || '') + '|' + uc.mtime;
  if (navIndexCache.stamp === stamp) return navIndexCache;
  const topics = (tf.topics || []).map(t => ({
    kind: 'topic', slug: t.slug, title: t.title, subtitle: t.subtitle || '',
    tags: t.tags || [], count: (t.workIds || []).length,
    href: '/topic/' + encodeURIComponent(t.slug), updatedAt: stamp
  }));
  const uses = (uc.list || []).map(u => ({
    kind: 'use', slug: u.slug, name: u.name, title: u.name,
    kws: u.kws || [], href: '/use/' + encodeURIComponent(u.slug), updatedAt: stamp
  }));
  navIndexCache = { stamp, topics, uses };
  return navIndexCache;
}
app.get('/api/search/nav', (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 120);
  res.setHeader('Cache-Control', 'no-store');
  if (!q) return res.json({ q: '', topics: [], uses: [] });
  const idx = navSearchCandidates();
  const cfg = loadUses();
  // 得分低于 3.5 的多是拼音/声母撞出来的泛命中（如 jizhang→相册、pdf→表单），不进下拉
  const MIN_NAV_SCORE = 3.5;
  const pick = (searcher, list) => searcher.rank(list, q).rows
    .filter(r => r.s >= MIN_NAV_SCORE)
    .sort((a, b) => b.s - a.s || (b.w.count || 0) - (a.w.count || 0))
    .slice(0, 3)
    .map(r => r.w);
  const topics = pick(NAV_SEARCH_TOPIC, idx.topics)
    .map(t => ({ slug: t.slug, title: t.title, subtitle: t.subtitle, count: t.count, href: t.href }));
  const uses = cfg.enabled ? pick(NAV_SEARCH_USE, idx.uses)
    .map(u => ({ slug: u.slug, name: u.name, href: u.href })) : [];
  res.json({ q, topics, uses });
});

function useHayOf(w) {
  return [w.title, w.titleName, (Array.isArray(w.keywords) ? w.keywords.join(' ') : ''), w.category].join(' ').toLowerCase();
}
function useMatch(use, hay, w) {
  // 2026-12-29 全量逐件复核：写过 useSlugs 的作品以显式归属为准，不再叠加字面命中，
  // 避免「标题里顺带出现 PDF/笔记」这类泛词把作品拖进不相干的需求页；
  // 尚未分配的新投稿继续走 kws/ex 关键词兜底。
  if (w && Array.isArray(w.useSlugs)) return w.useSlugs.includes(use.slug);
  if (use.ex.some(k => hay.includes(k))) return false;
  return use.kws.some(k => hay.includes(k));
}
function useWorksOf(use, list) {
  return (list || visibleWorks()).filter(w => useMatch(use, useHayOf(w), w));
}
// 排序：赞*5 + 收藏*6 + log10(浏览) 的粗热度，同分按上架时间新的在前
function useHeat(w) {
  return (Number(w.likes) || 0) * 5 + (Number(w.favs) || 0) * 6 + Math.log10((Number(w.views) || 0) + 10) * 2;
}
function sortUseWorks(list) {
  return list.slice().sort((a, b) => (useHeat(b) - useHeat(a)) || (String(b.createdAt || '') > String(a.createdAt || '') ? 1 : -1));
}
// 所有达到 minWorks 的需求页（可索引）：给索引页、sitemap、分类页内链共用
function usePages(list) {
  const cfg = loadUses();
  if (!cfg.enabled || !cfg.list.length) return [];
  const pool = list || visibleWorks();
  const out = [];
  cfg.list.forEach(u => {
    const hit = useWorksOf(u, pool);
    if (hit.length >= cfg.min) out.push({ slug: u.slug, name: u.name, intro: u.intro, works: sortUseWorks(hit) });
  });
  return out;
}
// 一件作品命中的需求页（详情页内链），只给已经够件的需求页
function useLinksForWork(w) {
  const cfg = loadUses();
  if (!cfg.enabled || !cfg.list.length) return [];
  const hay = useHayOf(w);
  const pool = visibleWorks();
  return cfg.list.filter(u => useMatch(u, hay, w)).map(u => {
    const hit = useWorksOf(u, pool);
    return hit.length >= cfg.min ? { slug: u.slug, name: u.name, href: '/use/' + encodeURIComponent(u.slug), count: hit.length } : null;
  }).filter(Boolean);
}

// ---------- 需求热度（2026-12-29；12-29 晚纳入归属作品访问）----------
// 账本 data/use-stats.json：
//   { v:1, uses: { [slug]: { pv: { 'YYYY-MM-DD': 进入次数 }, uv: { 访客键: 最近一次进入日期 } } } }
// 进入 /use/:slug 且过真人闸（正常浏览器 UA、非爬虫）记一次；同访客同一需求每分钟最多 30 次。
// 口径：主动进需求页是强意图，权重 1；归属作品的近 30 天详情访问是弱信号，按 USE_WORK_VISIT_WEIGHT 折算。
// 两条都按「近 30 天去人数 + 次数 ÷ 4」计分，作品侧跨该需求下所有作品按访客键去重；明细留 45 天。
// 热度 = round(需求页(UV + PV÷4) + 作品侧(去重UV + PV÷4) × 0.02)
const USE_HEAT_DAYS = 30, USE_HOT_DAYS = 7, USE_STATS_KEEP = 45, USE_HEAT_PV_DIV = 4, USE_WORK_VISIT_WEIGHT = 0.02;
// 首页右栏「近 7 日热门需求」：每页 5 个、最多 5 页（25 条）
const USE_HOT_PAGE_SIZE = 5, USE_HOT_PAGES = 5;
let useStats = readJSON('use-stats.json', {});
if (!useStats || typeof useStats !== 'object') useStats = {};
if (!useStats.uses || typeof useStats.uses !== 'object') useStats.uses = {};
function useDayKey(offsetDays) {
  return dateKey(new Date(Date.now() - (offsetDays || 0) * 86400000));
}
function pruneUseStats() {
  const before = useDayKey(USE_STATS_KEEP);
  for (const slug in useStats.uses) {
    const rec = useStats.uses[slug];
    if (!rec) continue;
    for (const d in (rec.pv || {})) if (d < before) delete rec.pv[d];
    for (const k in (rec.uv || {})) if (String(rec.uv[k] || '') < before) delete rec.uv[k];
  }
}
// 作品侧按需求聚合：复用 work-visits 的按天明细（已过作者过滤 / UA / IP 频次上限），不新增埋点。
// 按「当天 + work-visits.json mtime + uses.json mtime」缓存，避免每次 /use 请求全量扫 2.4MB 账本。
// 30 天（/use 排序）与 7 天（首页热门需求）各留一份缓存，互不失效
let useWorkAggCache = { d30: { key: '', data: {} }, d7: { key: '', data: {} } };
function useWorkVisitStats(days) {
  const win = Number(days) === USE_HOT_DAYS ? USE_HOT_DAYS : USE_HEAT_DAYS;
  const slot = win === USE_HOT_DAYS ? 'd7' : 'd30';
  const cache = useWorkAggCache[slot];
  let mtime = 0;
  try { mtime = fs.statSync(path.join(DATA_DIR, 'work-visits.json')).mtimeMs; } catch (e) { /* 账本尚未生成 */ }
  const key = useDayKey(0) + ':' + mtime + ':' + usesCache.mtime;
  if (cache.key === key) return cache.data;
  const cfg = loadUses();
  const since = useDayKey(win - 1);
  const byId = new Map(works.map(w => [w.id, w]));
  const out = {};
  for (const id in workVisits) {
    const rec = workVisits[id];
    const w = byId.get(id);
    if (!rec || !rec.days || !w) continue;
    const hay = useHayOf(w);
    const slugs = cfg.list.filter(u => useMatch(u, hay, w)).map(u => u.slug);
    if (!slugs.length) continue;
    for (const d in rec.days) {
      if (d < since) continue;
      const day = rec.days[d];
      const pv = Number(day && day.pv) || 0;
      const uvMap = (day && day.uv) || {};
      for (const slug of slugs) {
        const agg = out[slug] || (out[slug] = { pv: 0, uv: new Set() });
        agg.pv += pv;
        for (const k in uvMap) agg.uv.add(k);
      }
    }
  }
  cache.key = key;
  cache.data = out;
  return out;
}
function useHeatOf(slug, days, exact) {
  const win = Number(days) === USE_HOT_DAYS ? USE_HOT_DAYS : USE_HEAT_DAYS;
  const rec = useStats.uses[slug];
  const since = useDayKey(win - 1);
  let pv = 0, uv = 0;
  const uvKeys = new Set();
  const pvMap = (rec && rec.pv) || {}, uvMap = (rec && rec.uv) || {};
  for (const d in pvMap) if (d >= since) pv += Number(pvMap[d]) || 0;
  for (const k in uvMap) if (String(uvMap[k] || '') >= since) { uv += 1; uvKeys.add(k); }
  const w = useWorkVisitStats(win)[slug];
  const workPv = w ? w.pv : 0;
  const workUv = w ? w.uv.size : 0;
  if (w) for (const k of w.uv) uvKeys.add(k);
  const direct = uv + pv / USE_HEAT_PV_DIV;
  const indirect = (workUv + workPv / USE_HEAT_PV_DIV) * USE_WORK_VISIT_WEIGHT;
  // 2026-12-29 站长：近 7 日热门榜热度精确到小数点后 1 位（exact=true）；/use 30 天热度仍取整不变
  const heat = exact ? Math.round((direct + indirect) * 10) / 10 : Math.round(direct + indirect);
  return { uv: uvKeys.size, pv: pv + workPv, heat };
}
function recordUseHit(req, slug) {
  if (!slug) return;
  const uaOk = /Mozilla|Chrome|Safari|Firefox|Edg|MicroMessenger/i.test(String(req.headers['user-agent'] || ''));
  if (!uaOk || deviceOf(req, false) === 'bot') return;
  const key = adVisitorKey(req);
  if (!rateLimit('use-hit:' + key + ':' + slug, 30, 60000)) return;
  const day = dateKey();
  const rec = useStats.uses[slug] || (useStats.uses[slug] = { pv: {}, uv: {} });
  if (!rec.pv || typeof rec.pv !== 'object') rec.pv = {};
  if (!rec.uv || typeof rec.uv !== 'object') rec.uv = {};
  rec.pv[day] = (Number(rec.pv[day]) || 0) + 1;
  rec.uv[key] = day;
  pruneUseStats();
  try { writeJSONAsync('use-stats.json', useStats); } catch (e) { /* 统计失败不影响浏览 */ }
}

// 首页右栏「近 7 日热门需求」（2026-12-29 站长）：跟 /use 索引同源，只排正式需求页（命中作品数达标）；
// 窗口取近 7 天（需求页进入 + 归属作品访问，权重同上），取热度前 25 类给前端按每页 5 个翻 5 页。
app.get('/api/use/hot', (req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=60');
  const cfg = loadUses();
  if (!cfg.enabled) return res.json({ days: USE_HOT_DAYS, pageSize: USE_HOT_PAGE_SIZE, pages: 0, total: 0, items: [] });
  const list = usePages().map(p => {
    const h = useHeatOf(p.slug, USE_HOT_DAYS, true);
    return { slug: p.slug, name: p.name, count: p.works.length, heat: h.heat, uv: h.uv };
  }).filter(x => x.heat > 0)
    .sort((a, b) => (b.heat - a.heat) || (b.count - a.count) || String(a.name).localeCompare(String(b.name), 'zh'));
  const items = list.slice(0, USE_HOT_PAGE_SIZE * USE_HOT_PAGES);
  res.json({
    days: USE_HOT_DAYS,
    pageSize: USE_HOT_PAGE_SIZE,
    pages: Math.min(USE_HOT_PAGES, Math.ceil(items.length / USE_HOT_PAGE_SIZE)),
    total: list.length,
    items
  });
});

// 小程序「按需求找」两个 JSON 接口（2026-12-30）：与 /use 索引页、/use/:slug 同源同口径。
// GET /api/uses         需求列表：只列达到 minWorks 的正式需求页（同 usePages），按 seo.USE_GROUPS 分组回给端上，
//                       另给 hot（近 30 天热度前 8）做「热门需求」条；每个需求带 slug/name/count/intro/heat。
// GET /api/uses/:slug   某个需求下的作品：publicWork 卡片（与 /api/tags/:key/works 同一形状，小程序端 decorate 直接可用），
//                       按 sortUseWorks 排序分页；进入记一次热度（recordUseHit，同网页 /use/:slug，小程序 UA 带 MicroMessenger 能过真人闸）。
app.get('/api/uses', (req, res) => {
  const cfg = loadUses();
  if (!cfg.enabled) return res.json({ ok: true, enabled: false, total: 0, groups: [], items: [], hot: [] });
  const pages = usePages();
  const items = pages.map(p => {
    const h = useHeatOf(p.slug);
    const g = seo.useGroupOf(p.slug);
    return { slug: p.slug, name: p.name, count: p.works.length, intro: p.intro, heat: h.heat,
      group: { key: g.key, name: g.name } };
  });
  // 分组顺序照网页 /use 索引：配置里的组在前，配置外的 slug 落「其他需求」放最后；空组不下发
  const groups = seo.USE_GROUPS
    .concat([{ key: 'more', name: '其他需求', slugs: [] }])
    .map(g => ({ key: g.key, name: g.name, items: items.filter(u => u.group.key === g.key) }))
    .filter(g => g.items.length);
  const hot = items.slice().sort((a, b) => (b.heat - a.heat) || (b.count - a.count)).slice(0, 8);
  res.setHeader('Cache-Control', 'public, max-age=60');
  res.json({ ok: true, enabled: true, total: items.length, groups, items, hot });
});
app.get('/api/uses/:slug', (req, res) => {
  const cfg = loadUses();
  const slug = String(req.params.slug || '');
  const use = cfg.enabled ? cfg.list.find(u => u.slug === slug) : null;
  if (!use) return res.status(404).json({ ok: false, error: '这个需求页不存在' });
  recordUseHit(req, slug);
  const page = Math.max(1, parseInt(req.query.page) || 1);
  const size = Math.min(48, Math.max(1, parseInt(req.query.pageSize) || 20));
  const user = currentUser(req);
  // 与 /api/tags/:key/works 同样走 publicWorks(req)：屏蔽 / 下架 / 英文面口径全站统一；
  // 排序同网页需求页（赞 ×5 + 收藏 ×6 + log 浏览）
  const all = sortUseWorks(useWorksOf(use, publicWorks(req)));
  const items = all.slice((page - 1) * size, page * size).map(w => publicWork(w, user));
  const g = seo.useGroupOf(slug);
  res.json({
    ok: true, slug, name: use.name, intro: use.intro, count: all.length,
    items, page, pageSize: size, hasMore: page * size < all.length,
    heat: useHeatOf(slug).heat, group: { key: g.key, name: g.name }
  });
});

app.get('/use', (req, res) => {
  const base = seo.baseUrl(req);
  const pages = usePages().map(p => {
    const h = useHeatOf(p.slug);
    return { slug: p.slug, name: p.name, count: p.works.length, intro: p.intro, heat: h.heat };
  });
  // 2026-12-29 改版：独立样式 use.css 按文件 mtime 带版本号，改版即刷新浏览器缓存
  let html = seo.usesIndex(base, {
    uses: pages,
    noindex: pages.length ? false : 'follow',
    totalWorks: visibleWorks().length
  });
  html = html.replace('href="/use.css"', 'href="/use.css?v=' + assetVer('use.css') + '"');
  sendHtml(res, injectSiteShell(html, 'plain'));
});

app.get('/use/:slug', (req, res) => {
  const base = seo.baseUrl(req);
  const cfg = loadUses();
  const slug = String(req.params.slug || '');
  const use = cfg.enabled ? cfg.list.find(u => u.slug === slug) : null;
  if (!use) {
    const headHtml = seo.head({
      title: `需求页不存在 - ${seo.SITE_NAME}`,
      description: '这个需求页不存在。',
      canonical: base + '/use',
      noindex: true
    });
    return sendHtml(res, shell(headHtml, notFoundBlock(base)), 404);
  }
  recordUseHit(req, slug);
  const h = useHeatOf(slug);
  const hit = sortUseWorks(useWorksOf(use));
  const others = usePages().filter(p => p.slug !== slug).map(p => ({ slug: p.slug, name: p.name }));
  // 2026-12-31 站长：需求长尾页作品卡也贴「xx榜第N」与「打开过」，与首页「随便逛逛」/专区页同口径。
  // 名次走 wanderRankMap（公开数据，随首屏一起缓存）；「打开过」是个人的，由 seo.usePage 页尾脚本
  // 拉 /api/discover/revisited（private no-store）贴标，绝不混进可缓存的 SSR HTML。
  let html = seo.usePage(base, {
    slug,
    name: use.name,
    intro: use.intro,
    works: withAuthorNames(hit).map(w => discAttachRank(w, w)),
    others,
    categories: orderedCategories(),
    types: WORK_TYPES,
    heat: h.heat,
    uv: h.uv,
    noindex: hit.length < cfg.min ? 'follow' : false
  });
  html = html.replace('href="/use.css"', 'href="/use.css?v=' + assetVer('use.css') + '"');
  sendHtml(res, injectSiteShell(html, 'plain'));
});

// 2026-12-08 替代品对照页：只有 2 件以上自制工具的条目才给独立页，避免薄内容页进索引。
app.get('/alt/:slug', (req, res) => {
  const base = seo.baseUrl(req);
  const slug = String(req.params.slug || '');
  const entry = ALTERNATIVES.find(x => x.slug === slug);
  // 2026-12-14 英文面：替代品对照页只拿英文作品做对照
  const vis = enList(visibleWorks());
  const view = altViewOf(entry, vis, currentUser(req));
  if (!view || !view.hasPage) {
    const headHtml = seo.head({
      title: `对照页不存在 - ${seo.SITE_NAME}`,
      description: '该替代品对照页不存在。',
      canonical: base + '/',
      noindex: true
    });
    return sendHtml(res, shell(headHtml, notFoundBlock(base)), 404);
  }
  const byId = new Map(vis.map(w => [w.id, w]));
  const cardWorks = view.works.map(x => byId.get(x.id)).filter(Boolean);
  const lastmod = cardWorks.reduce((mx, w) => String(w.createdAt || '') > mx ? String(w.createdAt) : mx, '');
  const page = seo.altPage(base, {
    name: view.name,
    desc: view.desc,
    items: withAuthorNames(cardWorks),
    notes: view.works,
    canonical: base + view.url,
    trail: [{ name: '首页', href: '/' }, { name: `${view.name} 的社区自制替代品` }],
    lastmod
  });
  sendHtml(res, shell(page.head, page.body));
});

// sitemap / robots / rss
// 邀请收录页：把投稿入口做成一张可转发的落地页，页面内直接生成分享海报。
// 页面 HTML / CSS 放在 invite-page.js（自包含），这里只喂真实统计与后台配置的形态清单，
// 保证「已收录 N 件」「N 位创作者」和形态标签不会和站内其它页面对不上。
// shareBase：海报/复制链接固定印的正式站点根地址。故意不取 req 的 host——
// 本地预览时海报若印 localhost，转发出去对方打不开；站点上线换域名时改 SITE_URL 即可。
const INVITE_SHARE_BASE = (process.env.SITE_ORIGIN || process.env.SITE_URL || SITE_ORIGIN_DEFAULT).replace(/\/+$/, '');
const invitePage = require('./invite-page.js');
app.get('/invite', (req, res) => {
  const list = visibleWorks();
  const authorSet = new Set();
  list.forEach(w => { if (w.anonymous !== true && w.author) authorSet.add(w.author); });
  const page = invitePage.render({
    seo,
    base: seo.baseUrl(req),
    shareBase: INVITE_SHARE_BASE,
    count: list.length,
    authors: authorSet.size,
    types: WORK_TYPES
  });
  sendHtml(res, shell(seo.head(page.head), page.block));
});

// 公开「站点数据」页（2026-12-28）：最近 30 天逐日 PV / UV / 新增创作者。
// 数据与页脚 /api/site-stats 同一份（publicSiteStats），页面模块自包含在 data-page.js。
const dataPage = require('./data-page.js');
app.get('/data', (req, res) => {
  const page = dataPage.render({
    seo,
    base: seo.baseUrl(req),
    stats: publicSiteStats()
  });
  sendHtml(res, shell(seo.head(page.head), page.block));
});

// ===== /en 英文面（2026-12-03）：/en 子目录 + 服务端英文渲染 =====
// 口径（站长拍板）：只翻站点外壳，作者内容原样中文；正文注入 SPA 壳的 <!--SEO_BODY-->，
// 站头/页脚/统计/广告全复用，i18n.js 照常注入。与中文页的 hreflang 互指见 seo.langAlternates。
function sendEnPage(res, headHtml, bodyBlock) {
  // 2026-12-04：这两页也走 enHtmlRewrite 的站内链接改写（站头/页脚 href 加 /en），
  // 让 /en 页点榜单/精选进英文版；标记后 rewrite 里的 canonical/hreflang/og 都自带幂等，
  // 不会把手写好的英文 SEO 标签改坏。
  if (res.req) res.req.isEnPath = true;
  let out = shell(headHtml, bodyBlock);
  // SPA 壳的 <html lang> 是中文站的声明；英文页在服务端直接改成 en（data-ssr-lang
  // 告诉 i18n.js 别按 localStorage 偏好覆盖回 zh-CN），别等 i18n.js 在浏览器里补
  out = out.replace('<html lang="zh-CN">', '<html lang="en" data-ssr-lang="en">');
  // 英文页的正文顶在 <main> 顶部，中文首页视图（homeView）在它下面整段藏掉——
  // route() 跑起来后 isStaticPage 分支也会藏一次（幂等），这里提前藏是防首屏闪中文首页
  out = out.replace('<section id="homeView">', '<section id="homeView" style="display:none">');
  sendHtml(res, out);
}

app.get('/en', (req, res) => {
  // 2026-12-16 取数前先标英文面：isVisible 的 enOnly 判定认 isEnNow()，等 sendEnPage 再打就晚了
  req.isEnPath = true;
  const base = seo.baseUrl(req);
  // 英文首页的「Latest works」只列有实质内容的作品（薄页口径按英文正文算，与 sitemap 一致），
  // 标题优先用作者提供的英文（titleEn），没有回落中文原名。
  // 2026-12-14 站长口径：英文面只列已补英文简介的作品（这里在 sendEnPage 打标记之前取数，显式过滤）。
  const works = byNewest(visibleWorks()).filter(w => isEnWork(w) && !seo.isThinWork(w, 'en')).slice(0, 24);
  const headHtml = seo.head({
    title: `${seo.SITE_NAME_EN} - ${seo.SITE_TAGLINE_EN}`,
    description: seo.SITE_DESC_EN,
    keywords: 'indie apps, indie websites, open source, mini programs, developer showcase, submit your app',
    canonical: base + '/en',
    type: 'website',
    lang: 'en',
    alternates: seo.langAlternates('/', '/en'),
    jsonLd: [{
      '@context': 'https://schema.org', '@type': 'WebSite',
      name: seo.SITE_NAME_EN, url: base + '/en',
      description: seo.SITE_DESC_EN, inLanguage: 'en'
    }]
  });
  sendEnPage(res, headHtml, seo.enHomeBody(base, {
    works: withAuthorNames(works),
    categories: orderedCategories(),
    types: WORK_TYPES,
    columns: columnsData().topics
  }));
});

app.get('/en/column', (req, res) => {
  const base = seo.baseUrl(req);
  const data = columnsData();
  const topics = data.topics;
  const headHtml = seo.head({
    title: `Editor's column - curated software picks - ${seo.SITE_NAME_EN}`,
    description: 'Curated software lists by category — efficiency, note-taking, design, development and AI tools, picked and re-checked by the editors. Full reviews in Chinese.',
    keywords: 'software picks, curated software, productivity tools, developer tools, AI tools',
    canonical: base + '/en/column',
    type: 'website',
    lang: 'en',
    alternates: seo.langAlternates('/column', '/en/column'),
    jsonLd: [
      seo.breadcrumbLd(base, [{ name: 'Home', href: '/en' }, { name: "Editor's column" }]),
      {
        '@context': 'https://schema.org', '@type': 'CollectionPage',
        name: "Editor's column", url: base + '/en/column',
        description: 'Curated software lists by category (articles in Chinese)',
        inLanguage: 'en',
        hasPart: topics.map(t => ({
          '@type': 'WebPage',
          name: seo.enTopicTitle(t),
          url: `${base}/column/${t.slug}`
        }))
      }
    ]
  });
  sendEnPage(res, headHtml, seo.enColumnBody(base, {
    topics,
    updatedAt: data.updatedAt
  }));
});

app.get('/sitemap.xml', (req, res) => {
  const base = seo.baseUrl(req);
  const all = byNewest(visibleWorks());
  const MIN_LIST_ITEMS = 3;  // 少于 3 件的分类/形态页已 noindex，别再往 sitemap 里塞
  const countOf = predicate => all.reduce((n, w) => n + (predicate(w) ? 1 : 0), 0);
  const lastmodOf = predicate => { const hit = all.find(predicate); return hit ? hit.createdAt : ''; };
  const catPred = c => w => catsOf(w).includes(c);
  const typePred = t => w => typesOf(w).includes(t);
  const categories = orderedCategories().filter(c => countOf(catPred(c)) >= MIN_LIST_ITEMS);
  const types = WORK_TYPES.filter(t => countOf(typePred(t)) >= MIN_LIST_ITEMS);
  const categoryLastmod = {}, typeLastmod = {};
  categories.forEach(c => { categoryLastmod[c] = lastmodOf(catPred(c)); });
  types.forEach(t => { typeLastmod[t] = lastmodOf(typePred(t)); });
  const authors = authorEntries().filter(a => countOf(w => w.author === a.name && w.anonymous !== true) >= 2);
  // 精选专栏：总览 + 每个类目一页（站方编辑内容，独立于作品库）
  const col = columnsData();
  const extraUrls = [
    // 2026-12-24 需求长尾页：/use 索引 + 每个 ≥ minWorks 的需求页；与 /use/:slug 的出页口径同一份 usePages()
    // （薄页/noindex 的条目不会出现在这里）。lastmod 取该需求下最新一件作品的上架时间。
    ...(() => {
      const up = usePages(all);
      if (!up.length) return [];
      const lastOf = u => u.works.reduce((mx, w) => String(w.createdAt || '') > mx ? String(w.createdAt) : mx, '');
      return [
        { loc: '/use', lastmod: up.reduce((mx, u) => { const l = lastOf(u); return l > mx ? l : mx; }, ''), priority: '0.7', changefreq: 'weekly' },
        ...up.map(u => ({ loc: '/use/' + encodeURIComponent(u.slug), lastmod: lastOf(u), priority: '0.7', changefreq: 'weekly' }))
      ];
    })(),
    // 投放合作页：2026-12-02 SEO 审计补收。页面本身可索引（没 noindex），此前漏在 sitemap 外。
    { loc: '/ads', lastmod: '2026-12-01', priority: '0.6', changefreq: 'monthly' },
    // 公开「站点数据」页（/data，2026-12-28）：逐日更新，lastmod 取当天。
    { loc: '/data', lastmod: dateKey(), priority: '0.6', changefreq: 'daily' },
    // 2026-12-08 替代品对照：只有 ≥2 件自制工具的条目给可索引页（单件页太薄，不进地图）。
    // 这里数「当前可见」的作品，与 /alt/:slug 的 hasPage 同一口径；数 JSON 条数会让作品
    // 下架/隐藏后地图里留一条必然 404 的链接。
    ...ALTERNATIVES.map(a => {
      const ws = (Array.isArray(a.works) ? a.works : [])
        .map(x => all.find(y => y.id === x.id)).filter(Boolean);
      return ws.length >= 2 ? {
        loc: '/alt/' + encodeURIComponent(a.slug),
        lastmod: ws.reduce((mx, w) => String(w.createdAt || '') > mx ? String(w.createdAt) : mx, ''),
        priority: '0.7', changefreq: 'weekly'
      } : null;
    }).filter(Boolean),
    // 原创编辑内容保持站点主体地位，优先级 0.9 / 0.8（12-03 抬的，12-14 作品页分层恢复后不降回）——
    // 作品页恢复收录不该稀释专栏，两者都进索引、各走各的优先级。
    { loc: '/column', lastmod: col.updatedAt, priority: '0.9', changefreq: 'weekly',
      alternates: seo.langAlternates('/column', '/en/column') },
    // 英文专栏索引：/en 英文面的第二页，与中文 /column 互指（seo.sitemapXml 输出 xhtml:link）
    { loc: '/en/column', lastmod: col.updatedAt, priority: '0.7', changefreq: 'weekly' },
    // 开源好物：站外收录页，随内容文件更新
    { loc: '/open', lastmod: openSource.list().updatedAt, priority: '0.8', changefreq: 'weekly',
      alternates: seo.langAlternates('/open', '/en/open') },
    // 企业产品入驻：公开的入驻说明页（不是价目表，可以进索引，让公司自己搜得到）
    { loc: '/enterprise', lastmod: '2026-11-12', priority: '0.6', changefreq: 'monthly',
      alternates: seo.langAlternates('/enterprise', '/en/enterprise') },
    { loc: '/about', lastmod: '2026-11-27', priority: '0.6', changefreq: 'monthly',
      alternates: seo.langAlternates('/about', '/en/about') },
    // 隐私政策：账号 / 统计 / 广告 / 外链的数据边界，公开可索引（2026-12-02 补）
    { loc: '/privacy', lastmod: '2026-12-02', priority: '0.5', changefreq: 'yearly',
      alternates: seo.langAlternates('/privacy', '/en/privacy') },
    // 服务条款（2026-12-25）：与隐私政策配套的协议文本，Waffo KYB 审核要求页脚可见可点
    { loc: '/terms', lastmod: '2026-12-25', priority: '0.5', changefreq: 'yearly',
      alternates: seo.langAlternates('/terms', '/en/terms') },
    // 定价页（2026-12-25）：公开价目表，Waffo KYB 复审要求独立定价页
    { loc: '/pricing', lastmod: '2026-12-25', priority: '0.7', changefreq: 'monthly',
      alternates: seo.langAlternates('/pricing', '/en/pricing') },
    // 造梦橱窗 App 介绍页：安卓 APK 与 iOS 安装说明
    { loc: '/app', lastmod: '2026-11-22', priority: '0.6', changefreq: 'monthly',
      alternates: seo.langAlternates('/app', '/en/app') },
    // 每日之星档案（2026-12-07）：每天 0 点结算的全站冠军，媒体可引用的可展示资产，随归档每天更新
    { loc: '/stars', lastmod: bjDay(), priority: '0.7', changefreq: 'daily' },
    // 2026-12-04 全站 /en 前缀：几个稳定公开页的英文版也进地图，与中文版互指。
    // 只挑内容稳定的页；作品页没有对应英文正文，仍不往 /en 下塞英文作品页，避免海量重复条目。
    { loc: '/en/open', lastmod: openSource.list().updatedAt, priority: '0.6', changefreq: 'weekly' },
    { loc: '/en/enterprise', lastmod: '2026-11-12', priority: '0.5', changefreq: 'monthly' },
    { loc: '/en/about', lastmod: '2026-11-27', priority: '0.5', changefreq: 'monthly' },
    { loc: '/en/privacy', lastmod: '2026-12-02', priority: '0.4', changefreq: 'yearly' },
    { loc: '/en/terms', lastmod: '2026-12-25', priority: '0.4', changefreq: 'yearly' },
    { loc: '/en/pricing', lastmod: '2026-12-25', priority: '0.6', changefreq: 'monthly' },
    { loc: '/en/app', lastmod: '2026-11-22', priority: '0.5', changefreq: 'monthly' },
    { loc: '/en/rules', lastmod: '2026-11-22', priority: '0.5', changefreq: 'monthly',
      alternates: seo.langAlternates('/rules', '/en/rules') },
    ...col.topics.map(t => ({
      loc: '/column/' + t.slug, lastmod: t.updatedAt || col.updatedAt, priority: '0.8', changefreq: 'monthly'
    })),
    // 公开合集：至少 2 件可见作品才收（和页面 noindex/follow 的口径一致）
    ...collections.filter(c => c.isPublic === true).map(c => ({
      loc: '/list/' + encodeURIComponent(c.id),
      lastmod: c.updatedAt || c.createdAt || '',
      priority: '0.6', changefreq: 'weekly',
      count: Array.isArray(c.workIds) ? c.workIds.filter(id => {
        const w = works.find(x => x.id === id);
        return w && isVisible(w);
      }).length : 0
    })).filter(x => x.count >= 2).map(({ count, ...x }) => x),
    // 酒馆长帖（2026-12-03）：门槛与 /bar 页内链共用 seoBarLongPosts()，
    // 正文≥200 字且有人回应/碰杯才给地图条目；薄帖留在站内，不喂给搜索引擎。
    ...seoBarLongPosts().map(p => ({
      loc: '/bar/' + encodeURIComponent(p.id),
      lastmod: p.editedAt || p.createdAt || '',
      priority: '0.5',
      changefreq: 'monthly'
    }))
  ];
  res.type('application/xml').set('Cache-Control', 'public, max-age=3600').send(
    seo.sitemapXml(base, {
      // 2026-12-14 分层恢复：正文达标的作品页重新进 sitemap，与 /w/:id 的 noindex 分层、
      // 首页/英文首页 24 内链共用 seo.isThinWork 一个口径，别两处判定打架。
      // 薄页（综合正文 <80 字）仍不进地图，避免「规模化低价值内容」再次被判。
      works: all.filter(w => !seo.isThinWork(w)),
      categories,
      types,
      authors,
      siteUpdated: all[0] ? all[0].createdAt : '',
      categoryLastmod,
      typeLastmod,
      extraUrls
    })
  );
});

app.get('/robots.txt', (req, res) => {
  res.type('text/plain').set('Cache-Control', 'public, max-age=86400')
    .send(seo.robotsTxt(seo.baseUrl(req)));
});

app.get('/feed.xml', (req, res) => {
  res.type('application/rss+xml').set('Cache-Control', 'public, max-age=1800')
    .send(seo.rssXml(seo.baseUrl(req), withAuthorNames(byNewest(visibleWorks()).slice(0, 30))));
});

// 分类 / 形态订阅：和 /c/:name、/t/:name 同一份池子与排序，只取最新 30 件。
// 仍按项目习惯现算 + HTTP 缓存；几百件作品的 filter/sort 可以忽略，不值得为它再做一层失效。
function categoryFeed(kind, req, res) {
  const base = seo.baseUrl(req);
  const name = String(req.params.name || '');
  const valid = kind === 'c' ? categories.includes(name) : ALL_TYPES_LEGACY.includes(name);
  if (!valid) return res.status(404).type('text/plain; charset=utf-8').send('没有这个分类');
  const pool = byNewest(visibleWorks().filter(w =>
    kind === 'c' ? catsOf(w).includes(name) : typesOf(w).includes(name))).slice(0, 30);
  const pageLink = base + '/' + kind + '/' + encodeURIComponent(name);
  const label = kind === 'c' ? `${name}类作品` : `${name}形态作品`;
  res.type('application/rss+xml').set('Cache-Control', 'public, max-age=1800').send(seo.rssXml(base,
    withAuthorNames(pool), {
      title: `${label} · ${seo.SITE_NAME}`,
      link: pageLink,
      description: `${label}，最近收录的 ${pool.length} 件作品。完整列表：${pageLink}`
    }));
}
app.get('/feed/c/:name.xml', (req, res) => categoryFeed('c', req, res));
app.get('/feed/t/:name.xml', (req, res) => categoryFeed('t', req, res));

// llms.txt：给 AI 抓取器一份明确的站点说明与公开入口清单（可选约定，不影响搜索引擎收录）
app.get('/llms.txt', (req, res) => {
  const base = seo.baseUrl(req);
  const clean = s => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  const all = visibleWorks();
  const newest = byNewest(all).slice(0, 12);
  const uses = usePages(all);
  const authors = new Set(all.filter(w => !w.anonymous && w.author).map(w => w.author));
  const lines = [
    `# ${seo.SITE_NAME}`,
    '',
    `> ${seo.SITE_TAGLINE}。${seo.SITE_DESC}`,
    '',
    `站点事实（可由站内公开数据核验）：${seo.SITE_NAME}（zm94.com，沪ICP备2026057999号-4）是一个独立开发者作品收录站，当前公开可见 ${all.length} 件作品，来自 ${authors.size} 位创作者，覆盖 ${orderedCategories().length} 个分类与 ${WORK_TYPES.length} 种形态。`,
    '收录范围：网站、小程序、App、智能体、桌面应用、浏览器扩展等由社区提交的作品；每件作品有独立详情页，含简介、截图、形态分类、作者、关键词、收费与开源标注及体验入口。',
    '投稿口径：注册并完成手机号核验后提交即可上线；匿名投稿需人工审核。站内浏览作品详情免费，第三方产品本身是否收费以作者页面为准。',
    '',
    '## 主要入口',
    `- 首页：${base}/`,
    `- 按需求找工具（长尾场景合集）：${base}/use`,
    `- 作品榜单：${base}/rank`,
    `- 最新发现：${base}/discover`,
    `- 小程序专栏：${base}/mini`,
    `- 精选专栏（站方编辑挑的软件）：${base}/column`,
    `- 开源好物：${base}/open`,
    `- 替代品对照：${base}/alt/snipaste`,
    `- English：${base}/en`,
    `- 投稿指南：${base}/howto`,
    `- 作品规范：${base}/rules`,
    `- 站点地图：${base}/sitemap.xml`,
    `- RSS：${base}/feed.xml`,
    `- 公开作品 JSON API：${base}/api/works?pageSize=30（免登录，含简介、关键词、分类与体验入口）`,
    '',
    '## 按需求找（长尾词落地页）',
    ...uses.map(u => { const t = clean(u.name); return `- [${/工具$/.test(t) ? t + '推荐' : t + '工具推荐'}](${base}/use/${encodeURIComponent(u.slug)}) - ${u.works.length} 件相关作品`; }),
    '',
    '## 精选专栏类目',
    ...columnsData().topics.map(t => `- [${clean(t.title)}](${base}/column/${encodeURIComponent(t.slug)})`),
    '',
    '## 最近收录',
    ...newest.map(w => `- [${clean(w.title)}](${base}${workPathOf(w)}) - ${clean(w.category)} / ${clean(typesOf(w).join('、'))}${Array.isArray(w.keywords) && w.keywords.length ? ' / 关键词：' + clean(w.keywords.slice(0, 5).join('、')) : ''}`),
    '',
    '引用说明：引用站内作品信息时请注明来源「造梦橱窗 zm94.com」与对应作品详情页链接；收费、开源与可用性以各作品详情页的作者说明为准。这里只列公开可访问的链接；投稿、登录、灯火与推荐位等站内交互不在其列。'
  ];
  res.type('text/plain; charset=utf-8').set('Cache-Control', 'public, max-age=3600').send(lines.join('\n'));
});

app.get('/admin', (req, res) => {
  res.set('X-Robots-Tag', 'noindex, nofollow');
  res.set('Cache-Control', 'no-store');
  let html;
  try { html = fs.readFileSync(path.join(__dirname, 'frontend', 'admin.html'), 'utf-8'); }
  catch { return res.status(500).send('admin.html 缺失'); }
  res.set('Content-Type', 'text/html; charset=utf-8');
  res.send(devEnv.injectInto(withAssetVer(html)));
});

// 兜底 404
app.use((req, res) => {
  if (req.path.startsWith('/api/')) return res.status(404).json({ error: '接口不存在' });
  const base = seo.baseUrl(req);
  const headHtml = seo.head({
    title: `页面不存在 - ${seo.SITE_NAME}`,
    description: '你访问的页面不存在。',
    canonical: base + '/',
    noindex: true
  });
  sendHtml(res, shell(headHtml, notFoundBlock(base)), 404);
});

// 全局错误兜底：任何路由抛错都留痕 + 返回友好提示，绝不把堆栈吐给用户
app.use((err, req, res, next) => {
  // 4xx（body 过大、JSON 格式错）是客户端问题，别当故障报警；5xx 才是要盯的
  const status = Number(err && (err.status || err.statusCode)) || 500;
  // 5xx 记全栈（要排查），4xx 只记一行（多半是爬虫/脚本发的畸形请求，别把日志刷满）
  logLine('error.log', `${status} ${req.method} ${req.originalUrl} -> ${status >= 500 ? errText(err) : ((err && err.message) || String(err))}`);
  if (status >= 500) console.error('[route error]', req.method, req.originalUrl, err);
  if (res.headersSent) return next(err);
  const msg = status >= 500 ? '服务器开小差了，请稍后再试' : '请求有误，请检查后重试';
  if (req.path.startsWith('/api/')) return res.status(status).json({ error: msg });
  res.status(status).type('text/plain; charset=utf-8').send(msg);
});

function truncateText(s, n) {
  const str = String(s || '').replace(/\s+/g, ' ').trim();
  return str.length <= n ? str : str.slice(0, n - 1).replace(/[，,。.、\s]+$/, '') + '…';
}

// 分享去重明细定期瘦身（只留最近 120 天），并顺手把内存里的积分落盘
pruneShare();
setInterval(() => {
  try { pruneShare(); writeJSON('share.json', shareData); } catch (e) { /* 忽略 */ }
}, 2 * 3600e3).unref();

// 积分兑换广告巡检：曝光额度投完 / 到 14 天兜底线 → 自动下线
try { expireRedemptions(); } catch (e) { /* 忽略 */ }
setInterval(() => { try { expireRedemptions(); } catch (e) { /* 忽略 */ } }, 60e3).unref();

// 上传作品奖励：启动时先补齐存量（一次性），之后 5 分钟一轮到期巡检发放
try { backfillUploadRewards(); } catch (e) { console.warn('上传奖励存量补齐失败', e); }
try { payUploadRewards(); } catch (e) { /* 忽略 */ }
setInterval(() => { try { payUploadRewards(); } catch (e) { /* 忽略 */ } }, 5 * 60e3).unref();
// 邀请注册里程碑（满 5 人 +2000 / 满 10 人 +3000）：启动巡检给历史达标用户补发，此后注册实时结算
try { payPendingInviteMilestones(); } catch (e) { console.warn('邀请注册里程碑巡检失败', e); }
// 邀请达人榜「邀请访问」口径对齐（boardVisits）：一次性折算历史展示值、补齐「0 访问 1 邀请」，只写展示字段不动灯火
try { fixInviteBoardVisits(); } catch (e) { console.warn('邀请达人榜访问数口径修复失败', e); }

// 期刊定稿巡检：期刊本来是「有人翻开才定稿」的，但前三名的灯火不能等读者来触发——
// 每小时扫一遍已经过了定稿日、还没落档的期，主动定稿并把奖励发出去（发出后名次也冻结）。
// 已落档的期在这里几乎是空跑：journalCut 一次 key 查询就返回。
function settleJournals() {
  const scoreMs = JOURNAL_SCORE_DAYS * 86400000;
  for (const type of ['week', 'month']) {
    const firstStart = journalFirstStart(type);
    for (let off = 1; off <= 260; off++) {
      const span = journalSpanOf(type, off);
      if (!span) break;
      if (span.start.getTime() < firstStart.getTime()) break;
      if (span.end.getTime() + scoreMs > Date.now()) continue;   // 还在攒分中，不到定稿日
      try { journalCut(type, span); } catch (e) {
        console.warn('[journal] 定稿失败', type, dateKey(span.start), e && e.message);
      }
    }
  }
}
setTimeout(() => { try { settleJournals(); } catch (e) { /* 忽略 */ } }, 90e3).unref?.();
setInterval(() => { try { settleJournals(); } catch (e) { /* 忽略 */ } }, 3600e3).unref();

// ---------- 「即将上线」巡检 ----------
// 1) 平台上架审核中的作品：每 6 小时探一次链接，能打开就提醒作者「可以点我上线了」。
//    只提醒一次（probeNotifiedAt），避免作者被同一件事反复打扰。
const PROBE_INTERVAL = 6 * 3600e3;
let probing = false;
async function probeReviewing() {
  if (probing) return;   // 上一轮还没跑完（网络慢），跳过这一轮
  probing = true;
  try {
    const list = works.filter(w => stageOf(w) === 'reviewing' && w.link && !w.probeNotifiedAt && isPublished(w));
    for (const w of list) {
      let ok = false;
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 8000);
        const r = await fetch(w.link, { method: 'HEAD', redirect: 'follow', signal: ctrl.signal, headers: { 'User-Agent': 'Mozilla/5.0 (compatible; DreamWindowProbe/1.0)' } });
        clearTimeout(timer);
        ok = r.status > 0 && r.status < 400;
      } catch { ok = false; }
      w.probeCheckedAt = new Date().toISOString();
      if (ok) {
        w.probeNotifiedAt = new Date().toISOString();
        if (w.userId) {
          addNotice(w.userId, {
            kind: 'system',
            title: '你的作品好像已经上线了',
            text: `「${w.title}」的地址现在能打开了。确认没问题就去作品页点「我上线了」，它会从「即将上线」进入正式列表，而且会给催更的人发通知。`,
            workId: w.id
          });
        }
      }
    }
    saveWorks();
  } finally { probing = false; }
}

// 2) 开发中的预告：30 天没动静提醒作者，37 天仍没更新就藏起来（不删，作者更新即恢复）。
//    这是防「挂个预告占位再也不管」的唯一手段。
const WIP_WARN_DAYS = 30;
const WIP_HIDE_DAYS = 37;
function sweepWip() {
  let changed = false;
  const now = Date.now();
  for (const w of works) {
    if (stageOf(w) !== 'wip' || w.status === 'rejected') continue;
    const last = new Date(w.updatedAt || w.createdAt || 0).getTime();
    const days = (now - last) / 86400000;
    if (days >= WIP_HIDE_DAYS && !w.stale) {
      w.stale = true;                     // 从「即将上线」列表隐藏，详情页仍可访问
      changed = true;
      if (w.userId) addNotice(w.userId, {
        kind: 'system',
        title: '预告已被暂时收起',
        text: `「${w.title}」超过 ${WIP_HIDE_DAYS} 天没有更新进度，已经暂时从「即将上线」里收起。更新一次进度或点「我上线了」就会恢复。`,
        workId: w.id
      });
    } else if (days >= WIP_WARN_DAYS && !w.staleWarnedAt && !w.stale) {
      w.staleWarnedAt = new Date().toISOString();
      changed = true;
      if (w.userId) addNotice(w.userId, {
        kind: 'system',
        title: '预告卡很久没更新了',
        text: `「${w.title}」已经 ${Math.round(days)} 天没更新进度。如果还在做，去更新一下完成度；已经做好了就点「我上线了」。再 ${WIP_HIDE_DAYS - Math.round(days)} 天没动静会被暂时收起。`,
        workId: w.id
      });
    }
  }
  if (changed) saveWorks();
}

setTimeout(() => { try { probeReviewing(); } catch (e) { /* 忽略 */ } }, 90e3).unref();
setInterval(() => { try { probeReviewing(); } catch (e) { /* 忽略 */ } }, PROBE_INTERVAL).unref();
try { sweepWip(); } catch (e) { /* 忽略 */ }
setInterval(() => { try { sweepWip(); } catch (e) { /* 忽略 */ } }, 6 * 3600e3).unref();
// 私信正文到期清理（保留期见 DM_RETAIN_DAYS）。启动时已经清过一次，这里每 6 小时兜一次
setInterval(() => { try { pruneDms(); } catch (e) { /* 忽略 */ } }, 6 * 3600e3).unref();

app.listen(PORT, '0.0.0.0', () => {
  // 所有带缓冲的写盘变量到这里都已初始化，注册退出钩子才安全（见文件顶部 flushPendingWrites）
  installFlushHooks();
  console.log(`造梦橱窗已启动: http://localhost:${PORT}  (审核模式: ${REVIEW_MODE ? '开' : '关'})`);
  // 老数据补关键词：keywords 字段还不存在的作品，按标题 / 简介 / 分类自动配一份写回 works.json。
  // 上线即生效，不用手工跑迁移脚本；作者手动删空（keywords: []）的作品不会被反复填回来。
  try {
    let n = 0;
    works.forEach(w => {
      if (!Array.isArray(w.keywords)) { w.keywords = autoKeywords({ title: w.title, prompt: w.prompt, categories: catsOf(w), types: typesOf(w) }); n++; }
    });
    if (n) { saveWorks(); console.log(`[keywords] 为 ${n} 件老作品补了搜索关键词`); }
  } catch (e) { console.warn('[keywords] 老数据补关键词失败:', e.message); }
  // 专题自动分类补跑：存量作品没打 topicSlugs 的，启动后延迟排队用智谱补一遍（已分过的跳过）。
  // 延迟 15 秒避开启动高峰；队列并发 2，跑完自然停，不占常驻资源。
  setTimeout(() => {
    try { const n = scheduleAllTopicCls(); if (n) console.log(`[topicCls] 启动补跑：${n} 件待分类`); }
    catch (e) { console.warn('[topicCls] 启动补跑失败:', e.message); }
  }, 15000);
  // 草稿过期清理：30 天没动过的草稿连同图片一起删（启动跑一次，量小不必上定时器）
  try { pruneDrafts(); } catch (e) { console.warn('[drafts] 过期清理失败:', e.message); }
  // 编年史公告：老用户一次性补推（key 去重，重启不重复打扰）
  try { broadcastChronicleOnce(); } catch (e) { console.warn('[notices] 编年史公告推送失败:', e.message); }
  try { broadcastLaunchAnnounceOnce(); } catch (e) { console.warn('[notices] 上线通告推送失败:', e.message); }
  // 「找找」补全通告：只发给有作品的作者，逐人落到自己的主页（flag 关闭时静默跳过）
  try { broadcastFindFillOnce(); } catch (e) { console.warn('[notices] 「找找」补全通告推送失败:', e.message); }
  // 小程序直达链接补全通告：只发给有小程序作品但没填链接的作者（flag 关闭时静默跳过）
  try { broadcastMiniLinkFillOnce(); } catch (e) { console.warn('[notices] 小程序链接补全通告推送失败:', e.message); }
  // 编年史公告：补发到游客公告条（未登录访客也看得到，key 去重）
  try { seedChronicleGuestOnce(); } catch (e) { console.warn('[notices] 编年史游客公告补发失败:', e.message); }
  try { seedLaunchGuestOnce(); } catch (e) { console.warn('[notices] 上线通告游客补发失败:', e.message); }
});
