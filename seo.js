/**
 * SEO 渲染模块
 * - 服务于搜索引擎与社交分享的 HTML 片段生成
 * - 纯函数，不依赖 express，便于单测
 */
'use strict';

// 站内图标库（与前端同一份：SSR 出来的图标和客户端水合后完全一致）
const Icons = require('./frontend/icons.js');
const md = require('./frontend/md.js');   // 简介是 Markdown：展示用 render，摘要/meta/RSS 用 plain
const fs = require('fs');
const path = require('path');
const svgIco = key => `<span class="ico${key === 'megaphone' || key === 'chart' || key === 'palette' ? '' : ' tico'}">${Icons.ICONS[key] || ''}</span>`;

const SITE_NAME = '造梦橱窗';
const SITE_TAGLINE = '让好作品被更多人看见';
const SITE_SLOGAN = SITE_TAGLINE;
// Google Search Console 站点所有权验证（2026-12-26 站长提供）：HTML 标签验证，所有走 seo.head() 的 SSR 页统一输出；
// 极简版 frontend/lite.html 是手写 head，那边另加一份同值 meta（两处必须一致，改值须重新验证）。
const GOOGLE_SITE_VERIFICATION = 'gnB58UwMd9-x59Uas-07FHO03FwtouICtwkqWKiGszU';
// 2026-12-29：国内站长平台 + Bing 的 HTML 标签验证。值由站长在各平台「添加站点 → HTML 标签验证」里拿到后填入，
// 填入 → deploy-patch ship seo.js → 回平台点「验证」。值为空则不输出该 meta（未注册的平台不留空标签污染 head）。
// lite.html 是手写 head，填值后那边同步加一份同值 meta（与上面 Google 的口径一致）。
const SITE_VERIFICATIONS = [
  ['baidu-site-verification', ''],      // 百度搜索资源平台 ziyuan.baidu.com
  ['360-site-verification', ''],        // 360 站长平台 zhanzhang.so.com
  ['sogou_site_verification', ''],      // 搜狗站长平台 zhanzhang.sogou.com
  ['bytedance_site_verification', ''],  // 头条搜索站长平台 webmaster.toutiao.com
  ['msvalidate.01', '']                 // Bing Webmaster Tools bing.com/webmasters
];
// 结构化数据 / RSS 用的事实性描述（标题用标语，描述仍写清收录范围更利于搜索展现）
const SITE_DESC = '收录大家的网站、个人站、小程序、桌面客户端、机器人等作品，支持搜索、分类浏览、作品榜单与免费投稿。';

// 作品表里的时间有两种：老数据是 ISO 字符串，新数据是毫秒时间戳。
// meta / JSON-LD 都要 ISO 8601，直接 esc 数字会写出 content="1793441887831" 这种无效时间。
function isoDate(v) {
  if (v == null || v === '') return '';
  const s = String(v);
  const n = /^\d{10,13}$/.test(s) ? Number(s) : NaN;
  if (Number.isFinite(n)) {
    const d = new Date(n < 1e12 ? n * 1000 : n);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  return s;
}

const TYPE_ICONS = { 'Web': '🌐', 'iOS': '🍎', 'Android': '🤖', 'macOS': '💻', 'Windows': '🪟', 'Linux': '🐧', '小程序': '📱', '浏览器插件': '🧩', '机器人': '🦾', 'API': '🔌' };
// 形态 → 图标 key（HTML 里一律输出 SVG；TYPE_ICONS 只留给纯文本 / canvas 分享卡这类放不进 SVG 的场景）
// 没映射的自定义形态统一回退 other 图标（见 typeTextHtml / typeBadges）
const TYPE_SVG = {
  'Web': 'web', 'iOS': 'ios', 'Android': 'android', 'macOS': 'mac', 'Windows': 'win',
  'Linux': 'linux', '小程序': 'mini', '浏览器插件': 'ext', '机器人': 'robot', 'API': 'api'
};
// 后台可增删形态：启动/变更时用服务端的 [{name, icon}] 覆盖图标映射
function setTypeIcons(map) {
  if (!map || typeof map !== 'object') return;
  Object.assign(TYPE_ICONS, map);
}

// 聚合页筛选胶囊的分类图标：站内固定六大分类各配一个，自定义分类回退 other
const CATEGORY_SVG = {
  '效率工具': 'bolt', '生活助手': 'home', '内容创作': 'palette',
  '学习教育': 'bulb', '娱乐游戏': 'shapes', '开发工具': 'gear'
};

// schema.org 应用分类映射
const APP_CATEGORY = {
  '效率工具': 'BusinessApplication',
  '生活助手': 'LifestyleApplication',
  '内容创作': 'MultimediaApplication',
  '学习教育': 'EducationalApplication',
  '娱乐游戏': 'GameApplication',
  '开发工具': 'DeveloperApplication'
};
const OS_BY_TYPE = {
  'Web': 'Web', 'iOS': 'iOS', 'Android': 'Android', 'macOS': 'macOS', 'Windows': 'Windows', 'Linux': 'Linux',
  '小程序': 'WeChat', '浏览器插件': 'Chrome, Edge', '机器人': 'Web', 'API': 'Web'
};

/** 作品形态：兼容旧的单值 type，返回数组 */
function typesOf(w) {
  if (Array.isArray(w.types) && w.types.length) return w.types;
  return [w.type || 'Web'];
}
function typeText(w, sep = ' · ') {
  return typesOf(w).join(sep);
}
// HTML 版：形态名带 SVG 图标（页面内展示用，不用 emoji）
function typeTextHtml(w, sep = ' · ') {
  const ts = typesOf(w);
  // 2026-12-16 站长：3 个及以上形态不再逐个罗列（胶囊窄，会被截成「macOS · Windows · Lin…」），
  // 直接显示「多形态」一枚；完整形态名仍由调用方 title 与详情页/投稿表单照常展示
  if (ts.length >= 3) return `${svgIco('other')} 多形态`;
  return ts.map(t => `${svgIco(TYPE_SVG[t] || 'other')} ${esc(t)}`).join(sep);
}
function typeBadges(w) {
  return typesOf(w)
    .map(t => `<span class="badge-type">${svgIco(TYPE_SVG[t] || 'other')} ${esc(t)}</span>`)
    .join('');
}
const LINK_LABELS = {
  'Web': '🌐 打开产品主页', 'iOS': '🍎 App Store 下载', 'Android': '🤖 前往下载',
  'macOS': '💻 下载 Mac 版', 'Windows': '🪟 下载 Windows 版', 'Linux': '🐧 下载 Linux 版',
  // 小程序的 link 是介绍页/产品主页，点开是网页，不能标「微信扫码打开」；真入口是详情页的小程序码
  '小程序': '了解详情', '浏览器插件': '🧩 前往安装', '机器人': '🦾 体验机器人', 'API': '🔌 查看文档'
};
function linkLabelOf(w) {
  const t = typesOf(w);
  // 标签里不带 emoji：图标由调用方用 SVG 补（emoji 在按钮里跟字号/字色都不一致）
  for (const k of ['Web', 'iOS', 'Android', 'macOS', 'Windows', 'Linux', '小程序', '浏览器插件', '机器人', 'API']) if (t.indexOf(k) !== -1) return LINK_LABELS[k].replace(/^[^A-Za-z\u4e00-\u9fa5]+/, '');
  return '访问作品';
}
// 纯小程序作品只能微信扫码打开，没有可点的外链；残留的 link 只是一张介绍页
function isMiniOnly(w) {
  const t = typesOf(w);
  return t.length > 0 && t.every(x => x === '小程序');
}

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, m => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[m]));
}

// 截断（meta description / RSS / JSON-LD 共用）：优先按句号等句读收尾，不在半句话上砍断。
// 攒得下完整句子就攒（不超上限为止），一句都放不下（或首句超长）才退回硬截加 …。
function truncate(s, n) {
  const str = String(s || '').replace(/\s+/g, ' ').trim();
  if (str.length <= n) return str;
  const parts = str.split(/(?<=[。！？!?；;…])/).filter(Boolean);
  let out = '';
  for (const p of parts) {
    if ((out + p).length > n) break;
    out += p;
  }
  if (out) return out;
  return str.slice(0, n - 1).replace(/[，,。.、\s]+$/, '') + '…';
}

function baseUrl(req) {
  const raw = process.env.SITE_ORIGIN || process.env.SITE_URL || (req.protocol + '://' + req.get('host'));
  try {
    const url = new URL(raw);
    url.hostname = url.hostname.replace(/^www\./, '');
    return url.origin;
  } catch {
    return raw.replace(/\/+$/, '');
  }
}

function absolute(base, p) {
  if (!p) return base;
  if (/^https?:\/\//i.test(p)) return p;
  return base + (p.startsWith('/') ? '' : '/') + p;
}

// 社交分享图统一走 /og/：/uploads/ 是原图（动辄几百 KB 的 PNG 很常见），
// 微信/QQ/Google 的抓取器经常等不到就降级成没有图。/og/ 输出 1200 宽 JPEG（见 server.js）。
// 作品页自己已经传 /og/，这里兜住首页/榜单/列表页直接传 /uploads/ 的调用方。
function socialImageUrl(p) {
  return typeof p === 'string' ? p.replace(/(\/uploads\/)([^/?#]+)/, '/og/$2') : p;
}

/** 生成 <head> 内的全部 SEO 标签 */
function head(opts) {
  const {
    title, description, keywords, canonical, image, imageAlt,
    imageWidth, imageHeight,
    type = 'website', publishedTime, modifiedTime, noindex = false,
    jsonLd = [], extra = '',
    // 语言版本（2026-12-03 /en 英文站）：
    //   lang = 'en' 时 og:locale 输出 en_US，并互指 zh_CN（社交平台分享卡按语言取摘要）；
    //   alternates = [{ hreflang: 'zh-CN', href: ... }, ...] 输出 <link rel="alternate" hreflang>，
    //   只有真正存在对应翻译的页面才传（作品详情页整体 noindex，不需要 hreflang）。
    lang = 'zh', alternates = []
  } = opts;
  const rawImage = socialImageUrl(image || '/invite-og.jpg');
  const socialImage = /^https?:\/\//i.test(rawImage)
    ? rawImage
    : (canonical ? new URL(rawImage, canonical).href : rawImage);
  const defaultImage = !image;

  // noindex: 'follow' 用于稀疏聚合页：不收录这一页，但页面里的作品链接仍要能被顺着抓到
  const robots = noindex
    ? (noindex === 'follow' ? 'noindex,follow' : 'noindex,nofollow')
    : 'index,follow,max-image-preview:large,max-snippet:-1';

  const tags = [
    `<title>${esc(title)}</title>`,
    `<meta name="description" content="${esc(description)}" />`,
    keywords ? `<meta name="keywords" content="${esc(keywords)}" />` : '',
    `<meta name="robots" content="${robots}" />`,
    `<meta name="theme-color" content="#5b5bd6" />`,
    `<meta name="google-site-verification" content="${GOOGLE_SITE_VERIFICATION}" />`,
    // 其他站长平台验证：只有填了值的才输出（见 SITE_VERIFICATIONS 注释）
    ...SITE_VERIFICATIONS.map(([name, val]) => val ? `<meta name="${name}" content="${esc(val)}" />` : ''),
    canonical ? `<link rel="canonical" href="${esc(canonical)}" />` : '',
    // hreflang 互指（2026-12-03 /en）：中文页报出自己的 zh-CN 地址 + en 对应页 + x-default 落中文，
    // 英文页反向互指——两边都用这同一个 alternates 入口，口径不会两边写岔。
    ...alternates.map(a => {
      let href = a.href;
      /* hreflang 必须是绝对地址（Lighthouse/Google 都按绝对 URL 解析），按 canonical 的来源补全 */
      if (canonical) { try { href = new URL(a.href, canonical).href; } catch (e) {} }
      return `<link rel="alternate" hreflang="${esc(a.hreflang)}" href="${esc(href)}" />`;
    }),
    `<link rel="icon" href="/favicon.svg" type="image/svg+xml" />`,
    `<link rel="apple-touch-icon" href="/icons/apple-touch-icon-180.png" />`,
    `<link rel="manifest" href="/manifest.webmanifest" />`,
    `<meta name="mobile-web-app-capable" content="yes" />`,
    `<meta name="apple-mobile-web-app-capable" content="yes" />`,
    `<meta name="apple-mobile-web-app-status-bar-style" content="default" />`,
    `<meta name="apple-mobile-web-app-title" content="${esc(SITE_NAME)}" />`,
    `<link rel="alternate" type="application/rss+xml" title="${esc(SITE_NAME)} 最新作品" href="/feed.xml" />`,
    `<meta property="og:site_name" content="${esc(SITE_NAME)}" />`,
    lang === 'en'
      ? `<meta property="og:locale" content="en_US" /><meta property="og:locale:alternate" content="zh_CN" />`
      : `<meta property="og:locale" content="zh_CN" />`,
    `<meta property="og:type" content="${type}" />`,
    `<meta property="og:title" content="${esc(title)}" />`,
    `<meta property="og:description" content="${esc(description)}" />`,
    canonical ? `<meta property="og:url" content="${esc(canonical)}" />` : '',
    `<meta property="og:image" content="${esc(socialImage)}" />`,
    `<meta property="og:image:alt" content="${esc(imageAlt || title)}" />`,
    defaultImage ? '<meta property="og:image:width" content="1080" />' : (imageWidth ? `<meta property="og:image:width" content="${esc(imageWidth)}" />` : ''),
    defaultImage ? '<meta property="og:image:height" content="1350" />' : (imageHeight ? `<meta property="og:image:height" content="${esc(imageHeight)}" />` : ''),
    '<meta name="twitter:card" content="summary_large_image" />',
    `<meta name="twitter:title" content="${esc(title)}" />`,
    `<meta name="twitter:description" content="${esc(description)}" />`,
    `<meta name="twitter:image" content="${esc(socialImage)}" />`,
    isoDate(publishedTime) ? `<meta property="article:published_time" content="${esc(isoDate(publishedTime))}" />` : '',
    isoDate(modifiedTime) ? `<meta property="article:modified_time" content="${esc(isoDate(modifiedTime))}" />` : ''
  ].filter(Boolean);

  const ld = jsonLd.filter(Boolean).map(obj =>
    `<script type="application/ld+json">${JSON.stringify(obj)}</script>`
  );

  return tags.concat(ld).join('\n  ') + (extra ? '\n  ' + extra : '');
}

/** 面包屑 HTML */
function breadcrumbHtml(base, trail) {
  const parts = trail.map((t, i) => {
    const isLast = i === trail.length - 1;
    return isLast || !t.href
      ? `<span>${esc(t.name)}</span>`
      : `<a href="${esc(t.href)}">${esc(t.name)}</a>`;
  });
  return `<nav class="breadcrumb" aria-label="面包屑">${parts.join('<i>›</i>')}</nav>`;
}

function breadcrumbLd(base, trail) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: trail.map((t, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: t.name,
      item: t.href ? absolute(base, t.href) : undefined
    }))
  };
}

/** 作品卡片（静态、可被爬虫抓取的链接版） */
/** 开源徽章：闭源是默认状态，不标注（与前台 app.js 口径一致）；未标注返回空串 */
function osBadgeHtml(w) {
  if (w.openSource === true) return `<span class="os-badge open" title="开放源代码">${svgIco('lock-open')} 开源</span>`;
  return '';
}

// 收费形式中文标签：必须与 frontend/app.js 的 PAID_MODELS 完全一致。
// 之前这里所有付费作品一律输出「付费」，导致同一件作品服务端页写「付费」、
// 前端弹窗写「部分免费」——2026-11-16 站长反馈（/w/mfjnrdckvbva）后统一为按 paidModel 出具体形式。
const PAID_MODELS = {
  freemium: '部分免费', freeuse: '免费能用（有付费功能）', member: '会员专享', onetime: '单篇购买',
  subscription: '订阅制', buyout: '一次买断', trial: '试用后付费', lamp: '灯火解锁'
};

// 付费 / 灯火解锁标识：默认免费不输出，只有作者标注了才显示
// 两种口径要分开写清楚：付费=要花钱买；N 盏解锁=要花灯火才能看入口
// （打赏是全站通用能力，不再作为作品标注，所以这里没有「可送灯火」徽章）
function paidBadgeHtml(w) {
  if (w.paidModel === 'lamp' && w.lampPrice) {
    return `<span class="os-badge paid" title="需要用 ${Number(w.lampPrice)} 盏灯火解锁才能看到入口">${svgIco('lock')} ${Number(w.lampPrice)} 盏解锁</span>`;
  }
  if (!w.paid) return '';
  const label = PAID_MODELS[w.paidModel] || '付费';
  const tip = PAID_MODELS[w.paidModel] ? `付费作品（${label}）` : '需要付费或含付费版本';
  return `<span class="os-badge paid" title="${esc(tip)}">${svgIco('coin')} ${esc(label)}</span>`;
}

// 展示名：有昵称用昵称，没有就用账号名（链接/作者页仍按账号）
function nameOf(w) { return w.anonymous ? '匿名' : (w.authorName || w.author); }

// 作者页链接：统一 /u/<账号id>（纯 ASCII，链接里不出现汉字）；
// 无主作品（还没认领、没有 userId）回落到 /u/<账号名>——服务端对名字链接一直兼容。
// 原始作品带 userId；publicWork 视图（详情页 / 相关作品）带 authorId，两个字段都认。
function authorHref(w) {
  const uid = w.userId || w.authorId;
  return uid ? '/u/' + uid : '/u/' + encodeURIComponent(w.author);
}

// 外链域名（去掉 www.）：description 里写「可直达 xxx.com」比写「来站内看截图」有信息量
function domainOf(url) {
  try { return String(new URL(String(url)).hostname || '').replace(/^www\./, ''); } catch { return ''; }
}
// 上线月份
function monthOf(iso) {
  const d = new Date(iso || 0);
  return Number.isNaN(d.getTime()) ? '' : `${d.getFullYear()} 年 ${d.getMonth() + 1} 月`;
}

// 作品摘要（meta description / JSON-LD 共用）：作者写了简介就用简介；
// 没写就用页面上可确认的事实拼一句 —— 每页都有实质差异，不再套「来造梦橱窗查看截图与使用方式」这种空话。
// 只陈述已有数据（形态/分类/宣传图数/外链域名/开源/上线月份/作者），不推测功能。
// 薄内容作品页判定（2026-12-02 建立，2026-12-03 收紧）：正文只剩标题、截图和模板的页留在索引里，
// 会拉低整站内容质量信号 —— AdSense「低价值内容」拒审后复盘，正是这类页占比过高（抽样中位数仅 97 字）。
// 2026-12-03 改口径：不能只看 intro。作品页正文还含「一眼看懂」速览卡（positioning/problem/audience/diff/steps），
// 不少作品宣传语只有二三十字、但结构化字段写得很实，正文达 200+ 字，旧口径会把它们误判成薄页。
// 新口径把这些字段一起计入正文纯文本，阈值放到 80 字：
//   - 全量 489 件实测，综合正文 <80 字的 53 件（10.8%），比旧口径 41 件严格包含、只多拦 12 件真空壳页，0 误放行；
//   - 站长口径是「作品页大体保留收录」，故不激进提到 100+（那会砍掉 ~15%，误伤正常作品）。
// Markdown 标记不算字数；两处调用（详情页 noindex、sitemap 剔除）共用本函数，口径天然一致。
function isThinWork(w, lang) {
  if (!w) return true;
  // 2026-12-16 仅英文站作品（enOnly）没有中文介绍，英文面按英文字段算正文厚度；
  // 不传 lang 时保持中文口径一字不变（sitemap / 中文详情页 / 中文首页）。
  const parts = lang === 'en'
    ? [w.introEn, w.titleEn, w.summaryEn, w.positioning, w.problem, w.audience, w.diff]
    : [w.prompt, w.intro, w.introText, w.positioning, w.problem, w.audience, w.diff];
  if (Array.isArray(w.steps)) parts.push(...w.steps);
  return md.plain(parts.join(' ')).length < 80;
}

function describeWork(w, maxLen = 150) {
  // 「一眼看懂」优先：定位 + 解决什么 + 适合谁，三句拼起来比正文首句更像一份摘要。
  // 这三项都是作者自己填的短句，不涉及编造。
  const quick = [
    w.positioning,
    w.problem ? `解决：${w.problem}` : '',
    w.audience ? `适合：${w.audience}` : ''
  ].filter(Boolean).map(s => String(s).replace(/[。．.！!？?]+$/, '')).join('。');
  if (quick) return truncate(quick + '。', maxLen);
  const own = String(w.introText || md.plain(String(w.intro || '')) || '').replace(/\s+/g, ' ').trim();
  if (own) return truncate(own, maxLen);
  const type = typesOf(w).join('/');
  const mids = [];
  if (type) mids.push(`${w.category ? w.category + '类' : ''}${type}`);
  const shots = Array.isArray(w.images) ? w.images.length : 0;
  if (shots > 0) mids.push(`收录 ${shots} 张宣传图`);
  const dom = domainOf(w.link);
  if (dom) mids.push(`可直达 ${dom}`);
  if (w.openSource === true) mids.push('源码开源');
  const ym = monthOf(w.createdAt);
  if (ym) mids.push(`${ym}上线`);
  let s = `${w.title || '未命名作品'}：${mids.length ? '一个' + mids.join('、') + '。' : ''}`;
  const who = nameOf(w);
  if (who && who !== '匿名') s += `作者 ${who}。`;
  return truncate(s, maxLen);
}

// ===== 每件作品页的长尾词组合（2026-12-28）=====
// 只用作者已填的 keywords / 分类 / 形态拼装，不臆测功能；泛词和形态词不进长尾前缀。
const GENERIC_KW = new Set(['作品', '工具', '网站', '软件', '小程序', 'app', '工具箱', '推荐', '合集', '导航']);
function workLongTailTerms(w, limit = 3) {
  const ts = typesOf(w);
  const raw = Array.isArray(w.keywords) ? w.keywords : [];
  return [...new Set(raw.map(x => String(x || '').trim())
    .filter(x => x.length >= 2 && x.length <= 16 && !GENERIC_KW.has(x.toLowerCase()) && ts.indexOf(x) === -1))]
    .slice(0, limit);
}
// 标题在「作品名 - 分类形态作品 - 站名」骨架里插入 1~2 个真实长尾词；超长则原样回退，绝不堆砌。
function workTitle(w, fallback = '') {
  const orig = fallback || `${w.title} - ${w.category || ''}${typesOf(w).join('/')}作品 - ${SITE_NAME}`;
  const terms = workLongTailTerms(w, 2);
  if (!terms.length) return orig;
  const enhanced = `${w.title} - ${terms.join('、')} - ${w.category || ''}${typesOf(w).join('/')}作品 - ${SITE_NAME}`;
  return enhanced.length <= 62 ? enhanced : orig;
}
// 描述在「定位 / 解决 / 适合谁」后补真实关键词，长度仍受 maxLen 约束。
function workDescription(w, maxLen = 150) {
  const base = describeWork(w, maxLen);
  const terms = workLongTailTerms(w, 3);
  if (!terms.length) return base;
  const tail = `关键词：${terms.join('、')}。`;
  if (base.length + tail.length <= maxLen) return base + tail;
  const room = maxLen - tail.length - 1;
  if (room < 40) return base;
  return truncate(base, room) + tail;
}
// meta keywords 补充「长尾词 + 分类 / 形态 / 工具」组合，覆盖「XX 工具 / XX 小程序」这类搜法。
function workKeywords(w, baseKeywords = '') {
  const terms = workLongTailTerms(w, 5);
  const ts = typesOf(w);
  const combos = [];
  terms.forEach(t => {
    if (w.category) combos.push(`${t}${w.category}`);
    if (ts[0]) combos.push(`${t}${ts[0]}`);
    combos.push(`${t}工具`);
  });
  const base = Array.isArray(baseKeywords)
    ? baseKeywords.filter(Boolean).map(String)
    : (baseKeywords ? String(baseKeywords).split(',').filter(Boolean) : []);
  return [...new Set(base.concat(combos))].slice(0, 24).join(',');
}

function cardHtml(w, suffix = '') {
  return `<a class="card seo-card" href="/w/${esc(w.id)}${suffix}">
  <div class="card-img-wrap">
    <img class="card-img" src="${esc(w.thumb || w.image)}" alt="${esc(w.title)} - ${esc((w.category || '') + typesOf(w).join('/'))}作品封面" width="800" height="600" loading="lazy" decoding="async" />
    <span class="type-badge" title="${esc(typesOf(w).join(' / '))}">${typeTextHtml(w)}</span>
  </div>
  <div class="card-body">
    <div class="card-title">${esc(w.title)}</div>
    <div class="card-meta"><span>@${esc(nameOf(w))}</span><span class="card-tags"><span class="card-cat">${esc(w.category || '')}</span>${osBadgeHtml(w)}${paidBadgeHtml(w)}</span></div>
  </div>
</a>`;
}

// 站内 AdSense 横幅位（2026-12-10 加，2026-12-12 列表页改自适应）：/c /t 聚合列表页与 /w 详情页复用同一组容器。
// adsListBar 按 Google 建议改为 data-ad-format="auto" 自适应单元；adsWorkBar 仍用 728/320 固定尺寸二选一。
// 两类页都引 /style.css，容器 .adsense-unit（含 .adsense-auto-unit）与默认收起规则由 style.css 提供；
// head 的 AdSense 加载器列表页自带、详情页随 SPA 壳带入，这里只出 ins 槽位 + 入队。
const AD_CLIENT = 'ca-pub-5526491839331555';
function adBannerHtml(id, auto = false) {
  if (auto) {
    return `<div class="adsense-unit adsense-auto-unit" id="${id}">
  <ins class="adsbygoogle adsense-auto" style="display:block" data-ad-client="${AD_CLIENT}" data-ad-slot="3262454437" data-ad-format="auto" data-full-width-responsive="true"></ins>
  <script>(adsbygoogle = window.adsbygoogle || []).push({});</script>
</div>`;
  }
  return `<div class="adsense-unit" id="${id}">
  <ins class="adsbygoogle adsense-728" style="width:728px;height:90px" data-ad-client="${AD_CLIENT}" data-ad-slot="3262454437"></ins>
  <ins class="adsbygoogle adsense-320" style="width:320px;height:100px" data-ad-client="${AD_CLIENT}" data-ad-slot="9301249177"></ins>
  <script>(adsbygoogle = window.adsbygoogle || []).push({});(adsbygoogle = window.adsbygoogle || []).push({});</script>
</div>`;
}

/** 作品详情页的服务端渲染正文
 *  opts.full = true 时输出「完整页面」形态：完整展示宣传图，并给出在橱窗内互动/返回的入口。
 *  两种形态共用同一个 canonical（/w/:id），避免被搜索引擎当成重复页面。 */
// 「一眼看懂」速览卡：把作者填的内容结构字段排成一问一答。
// 这段是全页最值得给搜索引擎和 AI 抓取器读的文本——短句、有主语、不依赖上下文，
// 比一整篇「这款作品采用了…」更容易被当成摘要摘走。
// 前端详情弹窗里有一份同样逻辑的实现（frontend/app.js 的 quickLookParts + renderQuickLook），
// 改文案时两边一起改。注意弹窗那边把「它是什么」拆成标题下的副标题了，这里仍完整列四行。
// 2026-12-03：上手步骤从速览卡撤下（点开即用的作品写出来是常识废话），两端展示口径一致；
// w.steps 字段保留不删，isThinWork 的薄页判定仍拿它计正文字数。
// 每件作品页顶部的「答案式定义」（2026-12-28 GEO）：生成式引擎摘取答案时偏好
// 有主语、带实体类型、一两句话就能独立成立的定义段；放在「一眼看懂」里，
// 不新增 class / 不改 style.css（.seo-quick 的 flex order 已固定，不会打乱首屏）。
// 只拼作者已填的真实字段，字段缺失就整段不输出，绝不编造。
function workDefinition(w) {
  const title = String(w.title || '').trim();
  if (!title) return '';
  const who = nameOf(w);
  const types = typesOf(w).join('/');
  const head = `《${title}》是${who && who !== '匿名' ? who + '提交' : '收录'}的一款${w.category ? w.category + '类' : ''}${types}作品`;
  const clean = s => String(s || '').trim().replace(/[。．.！!？?；;]+$/, '');
  const bits = [];
  if (clean(w.positioning)) bits.push(clean(w.positioning));
  if (clean(w.problem)) bits.push(`解决${clean(w.problem)}`);
  if (clean(w.audience)) bits.push(`适合${clean(w.audience)}`);
  if (!bits.length && w.introText) bits.push(truncate(w.introText, 90).replace(/[。．.！!？?；;]+$/, ''));
  if (!bits.length) return '';
  return `${head}：${bits.join('；')}。`;
}

function quickLookHtml(w) {
  const rows = [
    ['它是什么', w.positioning],
    ['解决什么', w.problem],
    ['适合谁', w.audience],
    ['和同类比', w.diff]
  ].filter(([, v]) => String(v || '').trim());
  // 只有零散一句就撑一整张卡显得空：要么有定位句，要么至少两行内容
  const hasRows = rows.length > 0 && (String(w.positioning || '').trim() || rows.length >= 2);
  const def = workDefinition(w);
  if (!hasRows && !def) return '';
  const defHtml = def ? `<p class="seo-def">${esc(def)}</p>` : '';
  if (!hasRows) return `<section class="seo-quick"><h2>一眼看懂</h2>${defHtml}</section>`;
  const dl = `<dl class="seo-quick-dl">
      ${rows.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('\n      ')}
    </dl>`;
  return `<section class="seo-quick">
    <h2>一眼看懂</h2>
    ${defHtml}
    ${dl}
  </section>`;
}

// 详情页图片的 width/height 只用来给浏览器预留宽高比（CSS 仍是 width:auto + max-*）。
// 原先用写死的 800×600，手机长截图加载前后从 4:3 变成细长条，首屏会横向跳一下（CLS）。
// 这里同步读本地文件头拿真实尺寸；只读 uploads/ 下的本地图，外链/坏图回退 800×600。
const _imgDimCache = new Map();
function imgDimOf(src) {
  const key = String(src || '');
  const fallback = { w: 800, h: 600 };
  if (!key.startsWith('/uploads/')) return fallback;
  if (_imgDimCache.has(key)) return _imgDimCache.get(key);
  let dim = fallback;
  try {
    const file = path.join(__dirname, 'uploads', key.slice('/uploads/'.length));
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(131072);
    let n = 0;
    try { n = fs.readSync(fd, buf, 0, buf.length, 0); } finally { fs.closeSync(fd); }
    const b = buf.subarray(0, n);
    if (b.length > 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
      dim = { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
    } else if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
      const sof = [0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf];
      let i = 2;
      while (i + 9 < b.length) {
        if (b[i] !== 0xff) { i++; continue; }
        const marker = b[i + 1];
        if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
        const len = b.readUInt16BE(i + 2);
        if (len < 2) break;
        if (sof.includes(marker)) { dim = { w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) }; break; }
        i += 2 + len;
      }
    }
  } catch (e) { /* 文件不在本机 / 格式不认识：用兜底比例，不影响渲染 */ }
  if (!dim.w || !dim.h || dim.w > 20000 || dim.h > 20000) dim = fallback;
  _imgDimCache.set(key, dim);
  return dim;
}

function workArticle(base, w, trail, related = [], opts = {}) {
  const miniOnly = isMiniOnly(w);
  // 小程序没有可点的外链，按钮不能写成「打开小程序」—— 那是网页，会骗人
  // 2026-12-18：下载位误填的产品主页搬去 site 后 link 为空的作品，SSR 主按钮改指 site、算访问（不算下载），
  // 免得页面丢了主入口、或又把产品主页标成「下载 Mac 版」
  const siteOnlyLink = !w.link && String(w.site || '').trim();
  const linkLabel = siteOnlyLink ? '产品主页' : (miniOnly ? '了解详情' : linkLabelOf(w));
  // 按钮图标：按作品形态给（iOS 给苹果标、Web 给浏览器窗口），纯小程序给链接图标
  const linkIco = siteOnlyLink ? 'globe' : (miniOnly ? 'link' : (TYPE_SVG[typesOf(w)[0]] || 'link'));
  const full = !!opts.full;
  const suffix = full ? '?full=1' : '';

  const date = String(w.createdAt || '').slice(0, 10);
  // 关键词胶囊：作者自己标过的搜索词，点一下就是一次站内搜索（/?q=... 是搜索页的入口）。
  // 对爬虫也有用：这些词在正文里是可见文本 + 站内链接，比只塞 meta keywords 实在。
  const kws = Array.isArray(w.keywords) ? w.keywords.filter(Boolean) : [];
  const kwHtml = kws.length ? `<div class="seo-kw">
    <span class="seo-kw-title">关键词</span>
    ${kws.map(k => `<a href="/?q=${esc(encodeURIComponent(k))}">${esc(k)}</a>`).join('')}
  </div>` : '';
  // 2026-12-24 需求长尾页内链：这件作品命中了哪些 /use/<slug>（server.js 按 content/uses.json 算好传入）
  const useLinks = Array.isArray(opts.uses) ? opts.uses.filter(u => u && u.href && u.name) : [];
  const usesInlineHtml = useLinks.length
    ? `<p class="seo-more seo-uses">按需求找：${useLinks.map(u => `<a href="${esc(u.href)}">${esc(u.name)}</a>`).join(' · ')}</p>`
    : '';
  // 关键词重合 + 协同过滤混排（见 server.js relatedWorksOf），标题不再写死「同类」
  const relatedHtml = related.length ? `<section class="seo-related">
    <h2>相关作品</h2>
    <div class="gallery">${related.map(x => cardHtml(x, suffix)).join('')}</div>
  </section>` : '';
  // 作者的其他作品（2026-11-27）：独立一节排在相关作品前面，帮创作者导流。
  // 数据由 server.js /w/:id 传进来（sameAuthorWorksOf）；样式复用 seo-related，版式不另起一套
  const moreByAuthor = Array.isArray(opts.moreByAuthor) ? opts.moreByAuthor.filter(x => x && x.id) : [];
  const authorWorksHtml = moreByAuthor.length ? `<section class="seo-related">
    <h2>作者的其他作品</h2>
    <div class="gallery">${moreByAuthor.map(x => cardHtml(x, suffix)).join('')}</div>
  </section>` : '';

  // 完整页图片（2026-11-16 站长要求）：封面 + 宣传图合成一个轮播，不再一张张往下摞。
  // SSR 照旧把所有 <img> 写进 DOM（爬虫读得到、JS 没起来时 CSS 退回平铺），
  // 只有 JS 接管后才加 .carousel-on 一次只显示一张；非完整页维持原结构。
  const shots = [w.image, ...(Array.isArray(w.images) ? w.images : [])]
    .filter((src, i, arr) => !!String(src || '').trim() && arr.indexOf(src) === i);
  const useCarousel = full && shots.length > 1;
  // 2026-12-02：SSR 主图补 width/height 预留宽高比，减少布局偏移（CLS 审计 P1）。
  // 2026-12-08：原来写死 800×600，长截图加载后从 4:3 变细长条会横向跳；改读真实尺寸。
  // CSS 里 .seo-cover / .seo-gallery img 用 width:auto + max-width/max-height 控制真实显示，
  // 这两个属性只参与加载前的 aspect-ratio 计算，不改视觉。
  const coverDim = imgDimOf(w.image);
  const coverHtml = useCarousel ? '' : `<img class="seo-cover" src="${esc(w.image)}" alt="${esc(w.title)} 作品截图" width="${coverDim.w}" height="${coverDim.h}" />`;
  const gallery = useCarousel ? `<div class="seo-gallery" data-seo-carousel>
      ${shots.map((src, i) => { const d = imgDimOf(src); return `<figure class="sg-slide${i === 0 ? ' show' : ''}"><img src="${esc(src)}" alt="${esc(w.title)} 作品截图 ${i + 1}" width="${d.w}" height="${d.h}" loading="${i === 0 ? 'eager' : 'lazy'}" /></figure>`; }).join('\n      ')}
      <button type="button" class="sg-nav sg-prev" data-sg-prev aria-label="上一张">‹</button>
      <button type="button" class="sg-nav sg-next" data-sg-next aria-label="下一张">›</button>
      <div class="sg-dots">${shots.map((_, i) => `<button type="button" class="sg-dot${i === 0 ? ' on' : ''}" data-sg-dot="${i}" aria-label="第 ${i + 1} 张"></button>`).join('')}</div>
      <span class="sg-count">1 / ${shots.length}</span>
    </div>` : ((w.images || []).length ? `<div class="seo-gallery">
      ${w.images.map((src, i) => { const d = imgDimOf(src); return `<img src="${esc(src)}" alt="${esc(w.title)} 宣传图 ${i + 1}" width="${d.w}" height="${d.h}" loading="lazy" />`; }).join('')}
    </div>` : '');

  // 小程序码：纯小程序作品唯一的真实入口，服务端页也要给出来（点链接是进不了小程序的）
  // qrSrc 是服务端算好的展示码：作者原码优先，没有就是自动短链码（扫码可数）
  const qrImg = w.qrSrc || w.qrcode;
  const qrHtml = qrImg ? `<div class="seo-qr">
    <img src="${esc(qrImg)}" alt="${esc(w.title)} 小程序码" width="168" height="168" />
    <p>${miniOnly ? '用微信扫一扫打开小程序' : (w.qrReal ? '手机扫码打开' : '扫码打开作品')}</p>
  </div>` : '';
  const miniNoEntry = (miniOnly && !w.qrcode && !w.link && !w.lampPrice)
    ? `<p class="seo-mini-empty">${svgIco('mobile')} 作者还没上传小程序码，暂时打不开。</p>` : '';
  // 灯火解锁：服务端页（含爬虫落地页）也不许出现入口，只说明怎么解锁
  const lampHtml = w.lampPrice
    ? `<p class="seo-mini-empty">${svgIco('lock')} 这件作品需要用 ${Number(w.lampPrice)} 盏灯火解锁，登录后在作品页点「用灯火解锁」就能看到下载 / 网页 / 小程序入口。</p>` : '';

  // 服务端页同样要记动作埋点：搜索引擎落地页是重要入口，不能只有橱窗弹窗有数
  const firstType = typesOf(w)[0] || 'Web';
  const DL = { 'iOS': 1, 'Android': 1, 'macOS': 1, 'Windows': 1, 'Linux': 1, '浏览器插件': 1 };
  const actAttr = `data-act="${DL[firstType] ? 'download' : 'visit'}" data-atype="${esc(firstType)}"`;

  // 完整页右侧动作栏（2026-11-16 站长要求）：只出骨架和登录无关的入口（作者主页），
  // 互动状态（已赞/已收藏/是否自己的作品）由前端 bindSeoRail 拉 /api/works/:id 补——
  // SSR 不知道访客是谁，也不能把互动按钮做成死链给爬虫看。
  // 「在橱窗里打开」大按钮按站长要求去掉，评论走动作栏的 💬（打开详情弹窗，评论在那里）。
  const railHtml = full ? `<aside class="seo-rail" id="seoRail" data-work="${esc(w.id)}" data-title="${esc(w.title)}">
      <div class="detail-author-card seo-author-card" id="seoAuthorCard" aria-label="作者名片">
        <div class="dac-top">
          <button type="button" class="dac-ava" data-seo-ava></button>
          <div class="dac-id"><button type="button" class="dac-name" data-seo-name></button></div>
        </div>
        <div class="dac-badges" data-seo-badges></div>
        <div class="dac-stats" data-seo-stats></div>
        <button type="button" class="detail-follow dac-follow" data-seo-follow style="display:none"></button>
      </div>
      <a class="sr-item" href="${authorHref(w)}" rel="author" title="访问作者主页">${svgIco('user')}<span>作者主页</span></a>
      <button type="button" class="sr-item" data-seo-like="${esc(w.id)}" aria-label="点赞">${svgIco('heart')}<span class="sr-txt">点赞</span></button>
      <button type="button" class="sr-item" data-fav="${esc(w.id)}" aria-label="收藏">${svgIco('fav')}<span>收藏</span></button>
      <button type="button" class="sr-item" data-seo-cmt="${esc(w.id)}" aria-label="评论">${svgIco('chat')}<span>评论</span></button>
      <button type="button" class="sr-item sr-danger" data-seo-block="${esc(w.id)}" data-bw-title="${esc(w.title)}" aria-label="不再看这个作品">${svgIco('block')}<span>屏蔽</span></button>
      <button type="button" class="sr-item sr-danger" data-seo-report="${esc(w.id)}" aria-label="举报">${svgIco('flag')}<span>举报</span></button>
    </aside>` : '';
  const articleInner = `
    <h1>${esc(w.title)}</h1>
    <div class="seo-meta">
      ${typeBadges(w)}
      <span class="badge-cat">${esc(w.category || '')}</span>
      ${osBadgeHtml(w)}
      ${paidBadgeHtml(w)}
      ${(w.featured && (!w.featuredUntil || new Date(w.featuredUntil).getTime() > Date.now())) ? `<span class="badge-featured">${svgIco('sparkle')} 精选</span>` : ''}
      ${w.crypto ? '<span class="seo-crypto-chip">涉币 · 信息参考</span>' : ''}
    </div>
    <p class="seo-author">作者：${w.anonymous
      ? '<span rel="author">匿名</span>'
      : `<a href="${authorHref(w)}" rel="author">@${esc(nameOf(w))}</a>`}
      · ${w.likes || 0} 点赞 · ${w.favs || 0} 人收藏 · ${w.commentCount || 0} 评论 · ${w.views || 0} 浏览${date ? ' · ' + esc(date) : ''}</p>
    ${w.crypto ? `<p class="seo-crypto">${svgIco('coin')} <b>涉虚拟货币内容</b>：仅供信息参考，不构成投资建议，也不代表本站推荐或背书。这类作品不进榜单和星梦期刊，也不能买推荐位；是否使用、是否合规请自行判断。</p>` : ''}
    ${coverHtml}
    ${quickLookHtml(w)}
    ${gallery}
    ${qrHtml}
    ${miniNoEntry}
    ${lampHtml}
    <div class="seo-intro md-body">${w.introHtml || (w.intro ? esc(w.intro).replace(/\n/g, '<br>') : '<p>作者暂未填写作品介绍。</p>')}</div>
    <!-- AI 点评只留在前端交互里（2026-12-02）：服务端不再把批量生成的机器文本写进正文。
         抓取器读到的详情页正文是作者提供的原始介绍，不是每条都长得很像的 AI 一句话点评。 -->
    <div class="detail-aitake seo-aitake" id="seoAiTake" style="display:none"></div>
    ${Array.isArray(w.updateLog) && w.updateLog.length ? `<div class="seo-updates">
      <h2>更新记录</h2>
      <ol class="chron-list">${w.updateLog.slice(0, 8).map(x => `<li class="chron-item">
        <span class="chron-dot"></span><div class="chron-main">
        <div class="chron-date">${esc(String(x.at || '').slice(0, 10))}</div>
        <div class="chron-text">${esc(x.text || '')}</div></div></li>`).join('')}</ol>
    </div>` : ''}
    ${kwHtml}
    ${usesInlineHtml}
    <!-- 2026-12-03 B 方案：作品页不再供搜索收录，但保留 follow；这里给真人/爬虫一条明确去原创内容的路。 -->
    <p class="seo-more">想看编辑实际用过的软件清单？<a class="btn-ghost" href="/column">去精选专栏 →</a>&nbsp;&nbsp;<a class="btn-ghost" href="/open">开源好物 →</a></p>
    <div class="seo-actions">
      ${(w.link || siteOnlyLink) ? `<a class="${miniOnly ? 'btn-ghost' : 'btn-primary'}" href="/out/${esc(w.id)}?k=${siteOnlyLink ? 'site' : 'link'}" target="_blank" rel="ugc nofollow noopener" ${siteOnlyLink ? 'data-act="visit" data-atype="产品主页"' : actAttr}>${svgIco(linkIco)} ${linkLabel}</a>` : ''}
      ${w.repo ? `<a class="btn-ghost" href="/out/${esc(w.id)}?k=repo" target="_blank" rel="ugc nofollow noopener">${svgIco('folder')} 源码仓库</a>` : ''}
      ${w.category ? `<a class="btn-ghost" href="/c/${encodeURIComponent(w.category)}">更多${esc(w.category)}作品</a>` : ''}
      <a class="btn-ghost" href="/">返回首页</a>
    </div>`;
  const fullBody = full
    ? `<div class="seo-full-body"><article class="seo-article">${articleInner}</article>${railHtml}</div>`
    : `<article class="seo-article">${articleInner}</article>`;
  // 2026-12-16 GEO：作品详情 FAQ + FAQPage JSON-LD。JSON-LD 内联在 body（Google/百度均支持），
  // 这样只动 seo.js、不碰 server.js 的 head 组装（那边有他人未提交改动），避免合并冲突。
  const faq = workFaq(w);
  const faqHtml = faq.html
    ? `${faq.html}${faq.ld ? `\n  <script type="application/ld+json">${JSON.stringify(faq.ld)}</script>` : ''}`
    : '';
  return `<div id="seoContent" class="seo-wrap${full ? ' seo-full' : ''}" data-full="${full ? '1' : '0'}">
  ${breadcrumbHtml(base, trail)}
  ${fullBody}
  ${faqHtml}
  ${full ? adBannerHtml('adsWorkBar') : ''}
  ${authorWorksHtml}
  ${relatedHtml}
</div>`;
}

function workLd(base, w, pageUrl, extra = {}) {
  const ts = typesOf(w);
  const osList = [...new Set(ts.map(t => OS_BY_TYPE[t]).filter(Boolean))];
  // 长尾词进结构化数据：作者关键词 + 分类 + 形态 + 命中的 /use 需求名，
  // 让生成式引擎在匹配「XX 工具 / XX 推荐」这类长尾问句时能直接命中这件作品。
  const kws = [...new Set([
    ...(Array.isArray(w.keywords) ? w.keywords : []),
    w.category,
    ...ts,
    ...(Array.isArray(extra.uses) ? extra.uses.map(u => u.name) : [])
  ].filter(x => x && String(x).trim()).map(x => String(x).trim()))].slice(0, 24);
  return {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: w.title,
    description: describeWork(w, 300),
    url: pageUrl,
    keywords: kws.join(', '),
    image: absolute(base, socialImageUrl(w.image)),
    // 截图数组：Google 可在软件富结果里直接展示。原图走 /og/ 的 1200px JPEG，别让抓取器拉 MB 级 PNG。
    ...(() => {
      const shots = [w.image, w.thumb, ...(Array.isArray(w.images) ? w.images : [])]
        .filter(u => typeof u === 'string' && u && (u.indexOf('/uploads/') === 0 || /^https?:\/\//i.test(u)))
        .map(u => (/^https?:\/\//i.test(u) ? u : absolute(base, socialImageUrl(u))))
        .filter((u, i, all) => all.indexOf(u) === i)
        .slice(0, 4);
      return shots.length ? { screenshot: shots } : {};
    })(),
    // 收费信息：本站浏览作品详情免费（第三方产品本身的收费以作者页为准），
    // 明确给个 0 元 Offer，Google 才有依据在软件卡片上展示「免费」。
    offers: {
      '@type': 'Offer',
      price: '0',
      priceCurrency: 'CNY',
      availability: 'https://schema.org/InStock',
      url: pageUrl,
      description: '在造梦橱窗免费浏览作品详情；第三方服务收费以作者页面为准'
    },
    applicationCategory: APP_CATEGORY[w.category] || 'UtilitiesApplication',
    // 多形态作品别只报第一种系统（此前只取 typesOf(w)[0]，Web+小程序只报 Web）
    operatingSystem: osList.join(', ') || 'Web',
    isAccessibleForFree: !w.paid,
    publisher: { '@type': 'Organization', name: SITE_NAME, url: base + '/' },
    inLanguage: 'zh-CN',
    datePublished: isoDate(w.createdAt) || undefined,
    dateModified: isoDate(w.updatedAt || w.createdAt) || undefined,
    author: w.anonymous
      ? { '@type': 'Person', name: '匿名' }
      : { '@type': 'Person', name: nameOf(w), url: absolute(base, authorHref(w)) },
    interactionStatistic: [
      {
        '@type': 'InteractionCounter',
        interactionType: { '@type': 'LikeAction' },
        userInteractionCount: w.likes || 0
      },
      {
        '@type': 'InteractionCounter',
        interactionType: { '@type': 'ViewAction' },
        userInteractionCount: w.views || 0
      }
    ],
    isPartOf: { '@type': 'WebSite', name: SITE_NAME, url: base + '/' },
    // 内容结构字段进结构化数据：featureList（上手步骤）和 audience（适合谁）都是
    // SoftwareApplication 的合法属性，AI 摘录时能直接拿到「给谁用 / 怎么开始」
    ...(Array.isArray(w.steps) && w.steps.length ? { featureList: w.steps.slice(0, 5) } : {}),
    ...(w.audience ? { audience: { '@type': 'Audience', audienceType: w.audience } } : {})
  };
}

/** 作品详情页 FAQ（2026-12-16 GEO 体检补强）：生成式引擎最爱直接引用成对问答，
 *  而 500+ 个 /w/ 详情页此前一个 FAQPage 都没有（全站只有 /c/ /t/ 聚合页有）。
 *  红线：答案全部取自作者已填的真实字段（定位/问题/受众/上手步骤/收费形态），
 *  字段缺失就跳过该问，绝不编造；至少留 2 问才输出，避免空壳 schema 刷分。 */
function workFaq(w) {
  const title = String(w.title || '这件作品');
  const qa = [];
  const clean = s => String(s || '').trim().replace(/[。．.！!？?；;]+$/, '');
  // 有没有真实正文素材：describeWork 的末尾兜底会拼出「1970 年上线」这类噪声，
  // 薄作品不该拿兜底文案去生成问答（那等于编造），故先判断有没有作者填的真实字段。
  const ownIntro = String(w.introText || (typeof w.intro === 'string' ? w.intro : '') || '').trim();
  const hasRealIntro = !!(w.positioning || w.problem || w.audience || ownIntro);
  // 问 1「是什么」：定位 + 解决什么 + 适合谁 + 作者填的简介，全是真实短句；只在有真实素材时出。
  if (hasRealIntro) {
    const parts = [];
    if (clean(w.positioning)) parts.push(clean(w.positioning));
    if (clean(w.problem)) parts.push(`解决${clean(w.problem)}`);
    if (clean(w.audience)) parts.push(`适合${clean(w.audience)}`);
    if (!parts.length && ownIntro) parts.push(ownIntro.replace(/\s+/g, ' ').slice(0, 120));
    qa.push({ q: `${title}是什么？`, a: parts.join('；') + '。' });
  }
  // 2026-12-28 GEO/长尾补强：每件作品按真实字段展开常见长尾问法，
  // 让「XX 解决什么问题 / 适合谁 / 有什么特点 / 开源吗 / 手机能用吗」都有可引用的成对问答。
  // 红线不变：字段缺失就跳过该问，绝不编造；最多 8 问，避免模板堆砌。
  if (clean(w.problem)) qa.push({ q: `${title}解决什么问题？`, a: `${clean(w.problem)}。` });
  if (clean(w.audience)) {
    qa.push({ q: `${title}适合谁用？`, a: `这件作品适合${clean(w.audience)}。${w.category ? '它属于' + w.category + '类作品。' : ''}` });
  }
  if (clean(w.diff)) qa.push({ q: `${title}和同类工具比有什么特点？`, a: `作者标注的差异是：${clean(w.diff)}。` });
  // 怎么上手：作者填的步骤，逐条都来自字段
  const steps = Array.isArray(w.steps) ? w.steps.filter(s => s && String(s).trim()) : [];
  if (steps.length) {
    qa.push({ q: `${title}怎么开始用？`, a: `上手步骤：${steps.slice(0, 5).map((s, i) => `${i + 1}. ${String(s).trim()}`).join('；')}。` });
  }
  // 收费与入口：收费形态与打开方式都读真实字段，不臆测价格
  const paidModelText = PAID_MODELS[w.paidModel];
  const paidDesc = w.paidModel === 'lamp' ? '这件作品需要用灯火解锁后查看入口'
    : (w.paid && paidModelText ? `作者标注为${paidModelText}，具体收费以作品详情页的作者说明为准`
    : '造梦橱窗的详情页可免费浏览，作品本身是否收费以作者页面为准');
  const entryBits = [paidDesc];
  if (w.link || w.site) entryBits.push('作品页提供产品主页直达链接');
  if (w.repo) entryBits.push('附源码仓库地址');
  if (w.qrcode || w.qrSrc) entryBits.push('可用微信扫码打开');
  qa.push({ q: `${title}免费吗，在哪打开？`, a: entryBits.join('；') + '。' });
  // 开源 / 源码
  if (w.openSource === true && w.repo) {
    qa.push({ q: `${title}开源吗，有源码吗？`, a: '作者标注为开源，并提供了源码仓库地址，可从作品详情页的「源码仓库」进入。' });
  }
  // 平台 / 手机可用性：只陈述形态标签本身能确认的事实
  const ts = typesOf(w);
  const platformBits = [];
  if (ts.includes('小程序')) platformBits.push('支持微信小程序，扫码即可打开');
  if (ts.includes('iOS') || ts.includes('Android')) platformBits.push('提供手机端');
  if (ts.includes('Web')) platformBits.push('提供浏览器网页版，手机浏览器也能打开');
  if (platformBits.length && (ts.length > 1 || ts.includes('小程序') || ts.includes('iOS') || ts.includes('Android'))) {
    qa.push({ q: `${title}支持哪些平台，手机能用吗？`, a: `形态标注为${ts.join('、')}：${platformBits.join('；')}。具体下载与打开方式以作品详情页为准。` });
  }
  if (qa.length < 2) return { html: '', ld: null };
  const ld = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: qa.map(x => ({
      '@type': 'Question',
      name: x.q,
      acceptedAnswer: { '@type': 'Answer', text: x.a.replace(/<[^>]+>/g, '') }
    }))
  };
  // 内联样式：全站 .seo-faq 没有配套 CSS（分类页也只靠浏览器默认样式），
  // 这里直接写行内样式，既不碰 style.css（发版只需 seo.js），也保证区块排版整齐。
  const html = `<section class="seo-faq seo-work-faq" style="margin:26px 0;padding:20px 22px;border:1px solid var(--line,#e5e7eb);border-radius:14px;background:rgba(127,127,127,.05)">
  <h2 style="margin:0 0 14px;font-size:1.15em">关于${esc(title)}，你可能想问</h2>
  <dl style="margin:0">${qa.map(x => `<dt style="font-weight:600;margin:12px 0 4px">${esc(x.q)}</dt><dd style="margin:0;opacity:.88;line-height:1.7">${esc(x.a)}</dd>`).join('')}</dl>
</section>`;
  return { html, ld };
}

/** 首页底部的站点索引：真人与爬虫同一份 HTML，JS 关闭也能顺着链接逛。
 *  刻意只输出纯文字、不输出封面卡——首屏主列表已经是一组完整作品流，
 *  这里再来 8 张大卡等于「首页下面又抄了一遍首页」，观感累赘还会拉长页面。
 *  24 个 /w/ 内链、全部分类 / 形态聚合页入口照旧留在 HTML 里，爬虫拿到的信息不打折；
 *  链接不折叠、不 display:none，百度 / Google 都能正常抓取。
 *  2026-12-03 起「编辑精选」排在索引第一行，让爬虫进首页先看到 /column 与 /open 原创页；
 *  2026-12-14 作品页按内容厚度分层恢复收录后仍保留这个顺序——原创门面不该被作品链接挤掉。 */
function homeBlock(base, { works, categories, types, columns = [] }) {
  const row = (label, links, cls = '') =>
    `<div class="seo-index-row ${cls}"><span class="seo-index-label">${label}</span>` +
    `<span class="seo-index-links">${links.join('')}</span></div>`;
  return `<div id="seoContent" class="seo-wrap seo-home seo-index">
  <nav class="seo-index-nav" aria-label="站点索引">
    ${row('编辑精选', [
      '<a href="/column">软件精选</a>',
      ...columns.slice(0, 7).map(t => `<a href="/column/${encodeURIComponent(t.slug)}">${esc(t.title)}</a>`),
      '<a href="/open">开源好物</a>'
    ], 'seo-index-picks')}
    ${row('按分类浏览', categories.map(c => `<a href="/c/${encodeURIComponent(c)}">${esc(c)}</a>`))}
    ${row('按形态浏览', types.map(t => `<a href="/t/${encodeURIComponent(t)}">${esc(t)}</a>`))}
    ${row('最新收录', works.map(w => `<a href="/w/${esc(w.id)}">${esc(w.title)}</a>`), 'seo-index-works')}
  </nav>
</div>`;
}

/** 聚合页答案块：数字全部取自站内真实统计，给 AI 搜索一段可引用的事实，不写空泛套话 */
function collectionFaq({ kind, name, facts }) {
  const label = kind === 'c' ? `「${name}」分类` : `「${name}」形态`;
  const qa = [
    {
      q: `${label}里收录了哪些作品？`,
      a: `这里共收录 ${facts.count} 件${label}作品，最新一件是《${esc(facts.latestTitle)}》（${facts.latestDate} 收录）。` +
         `其中 ${facts.webCount} 件是 Web 作品，可以直接在浏览器打开；${facts.miniCount} 件是微信小程序，需要扫码使用。`
    },
    {
      q: `${label}的作品免费吗，有开源的吗？`,
      a: `${facts.openSource} 件标注了开源并附源码地址，${facts.paid} 件标注含付费版本，` +
         `其余 ${Math.max(0, facts.count - facts.openSource - facts.paid)} 件未标注收费信息。是否收费以各作品详情页的说明为准。`
    },
    {
      q: `怎样把自己的作品收进${label}？`,
      a: `在首页点「提交作品」，填写名称、封面、简介并选择形态与分类即可；注册用户提交后立即上线，匿名投稿需要人工审核。` +
         `<a href="/howto">投稿指南</a>和<a href="/rules">作品规范</a>写明了材料与审核要求。`
    }
  ];
  return {
    html: `<section class="seo-faq">
  <h2>关于${esc(label)}，你可能想问</h2>
  <dl>${qa.map(x => `<dt>${esc(x.q)}</dt><dd>${x.a}</dd>`).join('')}</dl>
</section>`,
    ld: {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: qa.map(x => ({
        '@type': 'Question',
        name: x.q,
        acceptedAnswer: { '@type': 'Answer', text: x.a.replace(/<[^>]+>/g, '') }
      }))
    }
  };
}

/** 独立列表页（/c/:cat、/t/:type），完全服务端渲染 */
function listPage(base, { title, description, h1, activeName, kind = 'c', subtitle, intro = '', items, trail, page, hasMore, prevHref, nextHref, canonical, categories, types, noindex = false, facts = null, counts = null, image = '', imageAlt = '', extra = '', useLinks = [] }) {
  const chipHref = c => '/' + kind + '/' + encodeURIComponent(c);
  // 筛选胶囊的图标：形态页用 TYPE_SVG，分类页用 CATEGORY_SVG，都没有就回退 other
  const chipIco = c => svgIco(kind === 't' ? (TYPE_SVG[c] || 'other') : (CATEGORY_SVG[c] || 'other'));
  // 当前页 H1 前的大图标块：同一个映射
  const headIcoKey = kind === 't' ? (TYPE_SVG[activeName] || 'other') : (CATEGORY_SVG[activeName] || 'other');
  const faq = facts ? collectionFaq({ kind, name: activeName, facts }) : null;
  const headHtml = head({
    title,
    description,
    keywords: [h1, '作品集合', '工具导航', '网站推荐', '小程序收录'].join(','),
    canonical,
    image,
    imageAlt,
    type: 'website',
    noindex,
    extra,
    jsonLd: [
      breadcrumbLd(base, trail),
      faq && faq.ld,
      {
        '@context': 'https://schema.org',
        '@type': 'CollectionPage',
        name: title,
        description,
        url: canonical,
        isPartOf: { '@type': 'WebSite', name: SITE_NAME, url: base + '/' },
        mainEntity: {
          '@type': 'ItemList',
          numberOfItems: items.length,
          itemListElement: items.map((w, i) => ({
            '@type': 'ListItem',
            position: (page - 1) * 24 + i + 1,
            url: absolute(base, '/w/' + w.id),
            name: w.title
          }))
        }
      }
    ]
  });

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  ${headHtml}
  <link rel="stylesheet" href="/style.css" />
  <!-- 谷歌广告 AdSense（2026-11-27 接入，2026-12-02 改按访问批次加载）：跟 index.html 同一套策略——
       新用户首屏正常加载，隔 5 分钟以上的回访才延迟到交互/3 秒兜底，ins 槽位与 push 队列不受影响。 -->
  <script>
    (function () {
      var loaded = false;
      function loadAds() {
        if (loaded) return; loaded = true;
        var s = document.createElement('script');
        s.async = true;
        s.src = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-5526491839331555';
        s.crossOrigin = 'anonymous';
        document.head.appendChild(s);
      }
      var KEY = 'zm_ad_first', WINDOW = 5 * 60 * 1000, first = 0, now = Date.now();
      try { first = parseInt(localStorage.getItem(KEY), 10) || 0; } catch (e) {}
      var returning = first > 0 && (now - first) >= WINDOW;
      if (returning) {
        ['scroll', 'click', 'keydown', 'touchstart', 'wheel'].forEach(function (e) {
          window.addEventListener(e, loadAds, { once: true, passive: true });
        });
        setTimeout(loadAds, 3000);
      } else {
        if (!first) { try { localStorage.setItem(KEY, String(now)); } catch (e) {} }
        loadAds();
      }
    })();
  </script>
</head>
<body>
  <header class="site-header">
    <div class="container header-inner">
      <a class="logo" href="/">✦ ${SITE_NAME}</a>
      <nav class="main-nav">
        <a class="nav-btn" href="/">首页</a>
        <a class="nav-btn" href="/rank">榜单</a>
        <a class="btn-primary" href="/">＋ 提交作品</a>
      </nav>
    </div>
  </header>
  <main class="container">
    <div class="page-head list-page-head">
      ${breadcrumbHtml(base, trail)}
      <h1 class="list-h1"><span class="ph-ico" aria-hidden="true">${svgIco(headIcoKey)}</span>${esc(h1)}</h1>
      <p>${esc(subtitle)}</p>
      ${intro ? `<p class="page-intro">${esc(intro)}</p>` : ''}
    </div>
    <div class="type-bar">
      ${categories.map(c => `<a class="chip${c === activeName ? ' active' : ''}" href="${chipHref(c)}">${chipIco(c)}<span class="chip-name">${esc(c)}</span>${counts && Number(counts[c]) >= 0 ? `<span class="chip-count">${counts[c]}</span>` : ''}</a>`).join('')}
    </div>
    <div class="gallery">${items.map(w => cardHtml(w)).join('') || '<div class="empty"><p>该分类下暂无作品</p></div>'}</div>
    ${faq ? faq.html : ''}
    ${useLinks && useLinks.length ? `<div class="seo-footer-links seo-use-links"><span>按需求找：</span>${useLinks.map(u => `<a href="${esc(u.href)}">${esc(u.name)}</a>`).join('')}</div>` : ''}
    <nav class="seo-pager">
      ${prevHref ? `<a class="btn-ghost" href="${esc(prevHref)}">← 上一页</a>` : ''}
      ${nextHref ? `<a class="btn-ghost" href="${esc(nextHref)}">下一页 →</a>` : ''}
    </nav>
    <div class="seo-footer-links">
      <span>按形态浏览：</span>
      ${types.map(t => `<a href="/t/${encodeURIComponent(t)}">${svgIco(TYPE_SVG[t] || 'other')} ${esc(t)}</a>`).join('')}
    </div>
    ${adBannerHtml('adsListBar', true)}
  </main>
  <footer class="site-footer">
    <div class="container footer-inner">
      <div class="footer-meta">
        <span>${SITE_NAME} · 收录大家的网站、个人站、小程序、桌面客户端、机器人等作品</span>
      </div>
      <!-- 与 SPA 页脚同一口径：开源 + 服务商鸣谢合并一行；阿里云 rel 保留 nofollow sponsored -->
      <div class="footer-oss">
        <svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"/></svg>
        <span>本站开源在 <a href="https://github.com/fxxqq/dream-case" target="_blank" rel="noopener noreferrer">GitHub</a>，欢迎 Star / PR · 服务器部署在 <a href="https://www.aliyun.com/minisite/goods?userCode=tw6ffyfu" target="_blank" rel="nofollow sponsored noopener noreferrer">阿里云 <span aria-hidden="true">↗</span></a></span>
      </div>
      <a href="/sitemap.xml" class="footer-link">站点地图</a>
      <a href="/use" class="footer-link">按需求找</a>
      <a href="/about" class="footer-link">关于本站</a>
      <a href="/privacy" class="footer-link">隐私政策</a>
      <a href="/terms" class="footer-link">服务条款</a>
      <a href="/pricing" class="footer-link">定价</a>
      <a href="/feed/${kind}/${encodeURIComponent(activeName)}.xml" class="footer-link">订阅这页的 RSS</a>
      <a href="/?feedback=1" class="footer-link">意见反馈</a>
    </div>
    <div class="container footer-base">
      <span class="fb-text">© 2026 ${SITE_NAME}</span>
      <a class="footer-icp" href="https://beian.miit.gov.cn/" target="_blank" rel="nofollow noopener noreferrer">沪ICP备2026057999号-4</a>
    </div>
  </footer>
</body>
</html>`;
}

function sitemapXml(base, { works, categories, types, authors, siteUpdated, categoryLastmod = {}, typeLastmod = {}, extraUrls = [] }) {
  const urls = [];
  const add = (loc, lastmod, priority, changefreq, image, alternates) => {
    const lines = [
      '  <url>',
      `    <loc>${esc(absolute(base, loc))}</loc>`,
      // hreflang 互指（2026-12-03 /en）：Google 官方推荐的写法是在 sitemap 里用
      // xhtml:link 标注语言对应关系，比 <head> 里的 link 更容易被完整读取。
      ...(alternates || []).map(a =>
        `    <xhtml:link rel="alternate" hreflang="${esc(a.hreflang)}" href="${esc(absolute(base, a.href))}" />`),
      lastmod ? `    <lastmod>${esc(String(lastmod).slice(0, 10))}</lastmod>` : '',
      `    <changefreq>${changefreq || 'weekly'}</changefreq>`,
      `    <priority>${priority}</priority>`,
      image ? `    <image:image><image:loc>${esc(absolute(base, image))}</image:loc></image:image>` : '',
      '  </url>'
    ].filter(Boolean);
    urls.push(lines.join('\n'));
  };

  // lastmod 必须是内容真的变过的日子：固定页跟着最新作品走，聚合页跟着各自分类的最新作品走。
  // 早先全部写「今天」会让搜索引擎忽略这个字段（它们会自己识别出不真实并退回抓取时间）。
  const updated = siteUpdated || (works[0] && works[0].createdAt) || new Date().toISOString();
  // 英文面（2026-12-03 /en）目前只有两页：英文首页 + 英文专栏索引，与中文页一互指。
  // /column ↔ /en/column 的互指由 server.js 的 extraUrls 传入（lastmod 跟着 content/columns.json 走）；
  // 以后加新的 /en 页面时，这里和 server.js 要一起补（两处口径写死对应关系）。
  const EN_HOME_ALTS = [{ hreflang: 'zh-CN', href: '/' }, { hreflang: 'en', href: '/en' }, { hreflang: 'x-default', href: '/' }];
  add('/', updated, '1.0', 'daily', '', EN_HOME_ALTS);
  add('/en', updated, '0.8', 'daily', '', EN_HOME_ALTS);
  add('/rank', updated, '0.8', 'daily');
  add('/discover', updated, '0.8', 'daily');
  add('/howto', updated, '0.7', 'monthly');
  add('/guide', updated, '0.6', 'monthly');
  add('/rules', updated, '0.6', 'monthly');
  add('/mini', updated, '0.8', 'weekly'); // 小程序专栏
  add('/bar', updated, '0.7', 'daily');
  add('/chronicle', updated, '0.5', 'weekly'); // 造梦编年史（站点大事记）
  add('/install', updated, '0.5', 'monthly');  // 安装到桌面（PWA + 小程序码落地页）
  add('/invite', updated, '0.7', 'weekly');    // 邀请收录页（可生成分享海报）
  // 站方编辑页（如精选专栏）：由调用方传入，seo.js 不反向依赖业务数据
  extraUrls.forEach(u => { if (u && u.loc) add(u.loc, u.lastmod || '', u.priority || '0.6', u.changefreq || 'monthly', u.image, u.alternates); });
  categories.forEach(c => add('/c/' + encodeURIComponent(c), categoryLastmod[c] || updated, '0.7', 'weekly'));
  types.forEach(t => add('/t/' + encodeURIComponent(t), typeLastmod[t] || updated, '0.6', 'weekly'));
  // 图片同样走 /og/ 的 1200px JPEG：sitemap 里给抓取器一条轻量地址，别让它拉原图
  works.forEach(w => add('/w/' + w.id, w.createdAt, '0.9', 'monthly', socialImageUrl(w.image)));
  // 作者页地址优先用个性地址（作者自设的 /u/<slug>），没设退回账号 id
  authors.forEach(a => add(a.slug ? '/u/' + a.slug : (a.uid ? '/u/' + a.uid : '/u/' + encodeURIComponent(a.name)), a.lastmod, '0.5', 'weekly'));

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"
        xmlns:xhtml="http://www.w3.org/1999/xhtml">
${urls.join('\n')}
</urlset>`;
}

function robotsTxt(base) {
  // 2026-12-28 GEO：显式放行主流生成式引擎／AI 搜索抓取器（原本 * 已 Allow，
  // 列出便于各平台识别站点允许引用，并给出 /llms.txt 机器可读入口）。
  // 不拦任何爬虫，Disallow 口径与 * 完全一致。
  const aiAllow = ['GPTBot', 'OAI-SearchBot', 'ClaudeBot', 'PerplexityBot', 'Google-Extended', 'Bytespider']
    .map(ua => `User-agent: ${ua}\nAllow: /\nDisallow: /admin\nDisallow: /api/\n`).join('\n');
  return `User-agent: *
Allow: /
Disallow: /admin
Disallow: /api/

User-agent: Baiduspider
Allow: /
Disallow: /admin
Disallow: /api/

User-agent: Googlebot
Allow: /
Disallow: /admin
Disallow: /api/

${aiAllow}
# 面向 AI 抓取器的站点说明与公开入口：${base}/llms.txt
Sitemap: ${base}/sitemap.xml
`;
}

function rssXml(base, works, opts = {}) {
  const channelTitle = opts.title || `${SITE_NAME} - ${SITE_TAGLINE}`;
  const channelLink = opts.link || (base + '/');
  const channelDesc = opts.description || SITE_DESC;
  const builtAt = opts.buildAt || new Date().toUTCString();
  const items = works.map(w => `    <item>
      <title>${esc(w.title)}</title>
      <link>${esc(absolute(base, '/w/' + w.id))}</link>
      <guid isPermaLink="true">${esc(absolute(base, '/w/' + w.id))}</guid>
      <description>${esc(truncate(md.plain(w.intro || w.title), 200))}</description>
      <category>${esc(w.category || '')}</category>
      <author>${esc(nameOf(w))}</author>
      <pubDate>${new Date(w.createdAt).toUTCString()}</pubDate>
    </item>`).join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>${esc(channelTitle)}</title>
    <link>${esc(channelLink)}</link>
    <description>${esc(channelDesc)}</description>
    <language>zh-CN</language>
    <lastBuildDate>${esc(builtAt)}</lastBuildDate>
${items}
  </channel>
</rss>`;
}

// ===== 英文面（2026-12-03 /en 英文 SEO 子目录）=====
// 口径（站长 12-03 拍板）：/en/ 子目录 + 服务端英文渲染 + hreflang 互指；
// 只翻「站点外壳」——导航/栏目标题/说明文字用英文，作者内容（作品标题/简介/专栏正文）
// 原样展示中文；作者投稿时可自愿提供英文标题/摘要/介绍（titleEn/summaryEn/introEn），
// 有英文就显示英文，没有回落中文。英文站名先按「造梦橱窗」直译处理，站长可随时改这行。
const SITE_NAME_EN = 'Dream Showcase';
const SITE_TAGLINE_EN = 'Discover indie-made apps, websites & games';
const SITE_DESC_EN = 'A curated gallery of indie-made websites, apps, mini programs, desktop apps, bots and more. Free to submit, free to browse, ranked by the community.';

// hreflang 互指统一入口：中文页和英文页都传 (zhPath, enPath) 这一对，口径只有一份不会写岔。
// x-default 落中文页（站点的默认语言是中文）。
function langAlternates(zhPath, enPath) {
  return [
    { hreflang: 'zh-CN', href: zhPath },
    { hreflang: 'en', href: enPath },
    { hreflang: 'x-default', href: zhPath }
  ];
}

// 作品展示名：作者填了英文标题就用英文（对英文搜索词才有效），没填回落中文原名
function enTitleOf(w) {
  const t = w && String(w.titleEn || '').trim();
  return t || (w && w.title) || '';
}

// 专栏类目的英文标题（后台在 content/columns.json 里配 titleEn，没配回落中文）
function enTopicTitle(t) {
  const s = t && String(t.titleEn || '').trim();
  return s || (t && t.title) || '';
}

// /en 英文首页正文（经 shell() 注入 SPA 壳的 <!--SEO_BODY-->，站头/页脚复用全站壳）。
// 版式复用中文首页 SEO 索引区（seo-index）的行结构：真人与爬虫同一份 HTML，JS 关了也能逛。
function enHomeBody(base, { works, categories, types, columns = [] }) {
  const row = (label, links, cls = '') =>
    `<div class="seo-index-row ${cls}"><span class="seo-index-label">${label}</span>` +
    `<span class="seo-index-links">${links.join('')}</span></div>`;
  const picks = [
    '<a href="/column">Software picks</a>',
    ...columns.slice(0, 7).map(t => `<a href="/column/${encodeURIComponent(t.slug)}">${esc(enTopicTitle(t))}</a>`),
    '<a href="/open">Open-source gems</a>'
  ];
  const latest = (works || []).slice(0, 24)
    .map(w => `<a href="/w/${esc(w.id)}">${esc(enTitleOf(w))}</a>`);
  return `<div id="seoContent" class="seo-wrap seo-home seo-index" lang="en">
  <section class="en-hero">
    <h1>${esc(SITE_TAGLINE_EN)}</h1>
    <p class="en-hero-sub">${esc(SITE_DESC_EN)}</p>
    <p class="en-hero-cta"><a class="btn-primary" href="/publish">Submit your work</a><a class="btn-ghost" href="/column">Editor's picks</a><a class="btn-ghost" href="/rank">Rankings</a></p>
    <p class="en-hero-note">Every work listed here has an English title and description — open one to read its full English page.</p>
  </section>
  <nav class="seo-index-nav" aria-label="Site index">
    ${row("Editor's picks", picks, 'seo-index-picks')}
    ${row('Browse by category', categories.map(c => `<a href="/c/${encodeURIComponent(c)}">${esc(c)}</a>`))}
    ${row('Browse by type', types.map(t => `<a href="/t/${encodeURIComponent(t)}">${esc(t)}</a>`))}
    ${latest.length ? row('Latest works', latest, 'seo-index-works') : ''}
  </nav>
</div>`;
}

// /en/column 英文专栏索引正文：类目名有英文配置（titleEn）就显示英文，正文链回中文原文章。
// 刻意不复刻中文页 col-* 的整页版式——英文页当前的信息量撑不起那个结构，行索引更干净。
function enColumnBody(base, { topics = [], updatedAt = '' }) {
  const row = (label, links, cls = '') =>
    `<div class="seo-index-row ${cls}"><span class="seo-index-label">${label}</span>` +
    `<span class="seo-index-links">${links.join('')}</span></div>`;
  const total = topics.reduce((n, t) => n + (Array.isArray(t.items) ? t.items.length : 0), 0);
  const topicLinks = topics.map(t =>
    `<a href="/column/${encodeURIComponent(t.slug)}">${esc(enTopicTitle(t))}</a>`);
  return `<div id="seoContent" class="seo-wrap seo-index" lang="en">
  ${breadcrumbHtml(base, [{ name: 'Home', href: '/' }, { name: "Editor's column" }])}
  <section class="en-hero">
    <h1>Software picks, tested by the editors</h1>
    <p class="en-hero-sub">Curated software lists, one category at a time — only the tools our editors keep using make the cut.</p>
    <p class="en-hero-note">${topics.length} categories · ${total} tools${updatedAt ? ' · updated ' + esc(String(updatedAt).slice(0, 10)) : ''}. Full reviews are written in Chinese; category names are shown in English where available.</p>
  </section>
  <nav class="seo-index-nav" aria-label="Site index">
    ${topicLinks.length ? row('Categories', topicLinks) : ''}
    ${row('Also on this site', ['<a href="/open">Open-source gems</a>', '<a href="/en">Latest works</a>'])}
  </nav>
</div>`;
}

function websiteLd(base) {
  return [
    {
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      name: SITE_NAME,
      alternateName: '大家作品集',
      url: base + '/',
      description: SITE_DESC,
      inLanguage: 'zh-CN',
      potentialAction: {
        '@type': 'SearchAction',
        target: { '@type': 'EntryPoint', urlTemplate: base + '/?q={search_term_string}' },
        'query-input': 'required name=search_term_string'
      }
    },
    {
      '@context': 'https://schema.org',
      '@type': 'Organization',
      name: SITE_NAME,
      // 站点早期叫「大家作品集」，把别名写进实体，避免 AI 搜索把它当成另一个站点
      alternateName: '大家作品集',
      url: base + '/',
      logo: base + '/favicon.svg',
      description: SITE_DESC,
      inLanguage: 'zh-CN'
      // sameAs 需要真实可核实的官方账号/主页才写，没有就不编
    }
  ];
}

/** 「某软件的替代品」对照页（/alt/:slug），独立可索引，不跟 /?q= 的 noindex 口径走。 */
function altPage(base, { name, desc, items, notes, canonical, trail, lastmod = '' }) {
  const title = `${name} 的社区自制替代品有哪些 - ${SITE_NAME}`;
  const description = truncate(
    `${name} 的 ${items.length} 件社区自制同类工具：${items.slice(0, 3).map(w => w.title).join('、')}。` +
    '逐件说明相似点与差异，点开可看作者原文与体验入口。', 150);
  const trailHtml = breadcrumbHtml(base, trail);
  const headHtml = head({
    title,
    description,
    keywords: [`${name}替代品`, `${name} 平替`, '社区自制工具', '独立开发作品'].join(','),
    canonical,
    modifiedTime: lastmod,
    image: items[0] ? items[0].image : '',
    imageAlt: `${name} 的社区自制替代品`,
    jsonLd: [
      breadcrumbLd(base, trail),
      {
        '@context': 'https://schema.org',
        '@type': 'CollectionPage',
        name: title,
        description,
        url: canonical,
        isPartOf: { '@type': 'WebSite', name: SITE_NAME, url: base + '/' },
        mainEntity: {
          '@type': 'ItemList',
          numberOfItems: items.length,
          itemListElement: items.map((w, i) => ({
            '@type': 'ListItem', position: i + 1, url: absolute(base, '/w/' + w.id), name: w.title
          }))
        }
      }
    ]
  });
  const body = `<div id="seoContent" class="seo-wrap">
  ${trailHtml}
  <div class="page-head">
    <h1>${svgIco('sparkles')} ${esc(name)} 的社区自制替代品</h1>
    <p>${esc(desc || `在造梦橱窗里找和 ${name} 同类、由社区成员自己做出来的工具。`)}</p>
    <p class="page-intro">下面 ${items.length} 件都是站内真实收录的自制作品，逐件写明和 ${esc(name)} 的相似点与差异；它们不是官方产品，也不代表与商标方有任何关联。</p>
  </div>
  <div class="gallery">${items.map(w => cardHtml(w)).join('')}</div>
  <div class="rules-doc">
    <section class="rules-sec">
      <h2>逐件对照</h2>
      <ul class="rules-list">${notes.map(n => `<li><a href="/w/${esc(n.id)}"><b>${esc(n.title)}</b></a>：${esc(n.why)}</li>`).join('')}</ul>
    </section>
    <section class="rules-sec">
      <h2>这份清单怎么来的</h2>
      <p>只收作者在作品介绍里明确写到、或有清晰功能对应关系的条目；功能覆盖程度各有不同，是否算「替代」请以作者说明和自己的使用习惯为准。收费、开源与可用性也都以各作品详情页为准。</p>
      <p class="seo-more"><a class="btn-ghost" href="/?q=${encodeURIComponent(name)}">在站内搜「${esc(name)}」</a>&nbsp;&nbsp;<a class="btn-ghost" href="/">回首页逛逛</a>&nbsp;&nbsp;<a class="btn-ghost" href="/howto">提交我的作品</a></p>
    </section>
  </div>
</div>`;
  return { head: headHtml, body };
}

// ---------- 需求长尾页（2026-12-24）----------
// /use 索引 + /use/:slug 需求聚合页（例：记账工具推荐、PDF 工具推荐）。需求配置在 content/uses.json，
// 匹配与排序由 server.js 算好后把作品列表传进来；这里只负责渲染。
// 版式与分类聚合页（listPage）同一套 class（.page-head / .gallery / .seo-faq / .seo-footer-links），
// 不新增 CSS、不改 style.css。两页都是整页 SSR（不进 SPA 壳），详情页里的链接是普通整页跳转。
function docShell(headHtml, mainHtml) {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  ${headHtml}
  <link rel="stylesheet" href="/style.css" />
  <script defer src="/ad-stats.js"></script>
  <script>
    // 2026-12-29：SSR 页与 SPA 同口径——style.css 把 .adsense-unit:not(.has-ad) 收成 0 高，
    // 拿到创意（data-ad-status=filled）才加 .has-ad 展开；缺这段监听时 /use 等 SSR 页的广告
    // 填充了也看不见。放 head、赶在 async 的 adsbygoogle.js 之前挂，避免错过首次状态变更。
    (function () {
      function syncAdSlot(ins) {
        var st = ins.getAttribute && ins.getAttribute('data-ad-status');
        if (st === 'unfilled') {
          ins.classList.add('is-unfilled');
          var unit0 = ins.closest ? ins.closest('.adsense-unit') : ins.parentNode;
          if (unit0) unit0.classList.remove('has-ad');
        } else if (st === 'filled') {
          ins.classList.remove('is-unfilled');
          var unit = ins.closest ? ins.closest('.adsense-unit') : ins.parentNode;
          if (unit) unit.classList.add('has-ad');
        }
      }
      if (window.MutationObserver) {
        new MutationObserver(function (changes) {
          for (var i = 0; i < changes.length; i++) {
            if (changes[i].attributeName === 'data-ad-status') syncAdSlot(changes[i].target);
          }
        }).observe(document.documentElement, { attributes: true, subtree: true, attributeFilter: ['data-ad-status'] });
      }
      document.addEventListener('DOMContentLoaded', function () {
        var ins = document.querySelectorAll('ins[data-ad-slot]');
        for (var i = 0; i < ins.length; i++) syncAdSlot(ins[i]);
      });
    })();
    (function () {
      var s = document.createElement('script');
      s.async = true;
      s.src = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-5526491839331555';
      s.crossOrigin = 'anonymous';
      document.head.appendChild(s);
    })();
  </script>
</head>
<body>
  <header class="site-header">
    <div class="container header-inner">
      <a class="logo" href="/">✦ ${SITE_NAME}</a>
      <nav class="main-nav">
        <a class="nav-btn" href="/">首页</a>
        <a class="nav-btn" href="/use">按需求找</a>
        <a class="nav-btn" href="/rank">榜单</a>
        <a class="btn-primary" href="/">＋ 提交作品</a>
      </nav>
    </div>
  </header>
  <main class="container">
${mainHtml}
  </main>
  <footer class="site-footer">
    <div class="container footer-inner">
      <div class="footer-meta">
        <span>${SITE_NAME} · 收录大家的网站、个人站、小程序、桌面客户端、机器人等作品</span>
      </div>
      <a href="/sitemap.xml" class="footer-link">站点地图</a>
      <a href="/use" class="footer-link">按需求找</a>
      <a href="/about" class="footer-link">关于本站</a>
      <a href="/privacy" class="footer-link">隐私政策</a>
      <a href="/terms" class="footer-link">服务条款</a>
      <a href="/pricing" class="footer-link">定价</a>
      <a href="/?feedback=1" class="footer-link">意见反馈</a>
    </div>
    <div class="container footer-base">
      <span class="fb-text">© 2026 ${SITE_NAME}</span>
      <a class="footer-icp" href="https://beian.miit.gov.cn/" target="_blank" rel="nofollow noopener noreferrer">沪ICP备2026057999号-4</a>
    </div>
  </footer>
</body>
</html>`;
}

/** 需求词根：类名本身以「工具」结尾（编程与代码工具等）不再重复加「工具」 */
const useToolWordOf = name => /工具$/.test(name) ? name : (/[A-Za-z0-9]$/.test(name) ? `${name} 工具` : `${name}工具`);

// 2026-12-31：需求长尾页榜单角标文案与首页「随便逛逛」/专区页 WANDER_RANK_LABEL 同一套口径
const USE_WANDER_RANK_LABEL = {
  peak: '高光榜', all: '总榜', month: '近30日榜', monthhot: '30日飙升',
  week: '近7日榜', weekhot: '7日飙升', day: '日榜'
};

/** 需求聚合页（/use/:slug）：可索引；薄页由调用方传 noindex='follow' */
function usePage(base, { slug, name, intro, works, others = [], categories = [], types = [], heat = 0, uv = 0, noindex = false }) {
  const n = works.length;
  const canonical = base + '/use/' + encodeURIComponent(slug);
  const tool = useToolWordOf(name);
  const h1 = `${tool}推荐`;
  const trail = [{ name: '首页', href: '/' }, { name: '按需求找', href: '/use' }, { name: h1 }];
  const paid = works.filter(w => !!w.paid).length;
  const open = works.filter(w => w.openSource === true).length;
  const web = works.filter(w => typesOf(w).includes('Web')).length;
  const mini = works.filter(w => typesOf(w).includes('小程序')).length;
  const title = `${h1} · ${n} 件可用的独立开发作品 - ${SITE_NAME}`;
  const description = truncate(
    `找${tool}？这里收了 ${n} 件独立开发的相关作品：${works.slice(0, 3).map(w => w.title).join('、')} 等，` +
    `${open ? open + ' 件开源，' : ''}卡片标了适用平台，点开就能看截图与入口。`, 150);
  const qa = [
    {
      q: `${tool}免费吗？`,
      a: (paid
        ? `这 ${n} 件里有 ${paid} 件标注提供付费版本或增值内容，其余 ${n - paid} 件未标注付费`
        : `这 ${n} 件都没有标注付费`) +
        (open ? `；其中 ${open} 件开源，可看源码或自部署` : '') + '。具体收费以各作品详情页的作者说明为准。'
    },
    {
      q: `手机上能用${tool}吗？`,
      a: (mini ? `其中 ${mini} 件是小程序，微信扫码就能用；` : '') +
        `${web} 件提供网页版，手机浏览器也能打开；其余按作品详情页标注的平台下载安装。`
    },
    {
      q: `这些${name}作品怎么挑？`,
      a: '先看卡片上的形态、开源与付费标注，再点开详情页看截图和「一眼看懂」速览；拿不准就收藏两三件各用几天，留下最顺手的。'
    }
  ];
  const headHtml = head({
    title,
    description,
    keywords: [h1, tool, `${name}软件`, '独立开发', '工具推荐'].join(','),
    canonical,
    image: works[0] ? works[0].image : '',
    imageAlt: works[0] ? `${works[0].title} 作品截图` : `${tool}推荐`,
    type: 'website',
    noindex,
    jsonLd: [
      breadcrumbLd(base, trail),
      {
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        mainEntity: qa.map(x => ({ '@type': 'Question', name: x.q, acceptedAnswer: { '@type': 'Answer', text: x.a } }))
      },
      {
        '@context': 'https://schema.org',
        '@type': 'CollectionPage',
        name: title,
        description,
        url: canonical,
        isPartOf: { '@type': 'WebSite', name: SITE_NAME, url: base + '/' },
        mainEntity: {
          '@type': 'ItemList',
          numberOfItems: n,
          itemListElement: works.map((w, i) => ({
            '@type': 'ListItem', position: i + 1, url: absolute(base, '/w/' + w.id), name: w.title
          }))
        }
      }
    ]
  });
  // 2026-12-29：需求长尾页补长条 Google 广告位（PC 728×90 / 移动 320×100，沿用已批 slot）。
  // 作品多（≥6 件）时把作品网格拆成两段、中间插一条，避免塞进 grid 破坏列排布；
  // 短页只在 hero 下与底部各一条，控制广告密度（AdSense 不欢迎短内容堆广告）。
  // 2026-12-31 站长：作品卡补「xx榜第N」公开角标（服务端由 wanderRankMap 附 rankKind/rankNo），
  // 颜色与让行沿用 style.css 的 .wander-rank 系列（和首页/专区页同一套）。
  const cards = works.map(w => {
    const html = cardHtml(w);
    const label = USE_WANDER_RANK_LABEL[w && w.rankKind];
    const no = Number(w && w.rankNo);
    if (!label || !(no > 0)) return html;
    return html.replace(/(<div class="card-img-wrap"[^>]*>)/,
      m => m + '<span class="wander-rank rk-' + esc(w.rankKind) + '">' + esc(label + '第' + no) + '</span>');
  });
  const mid = n >= 6 ? Math.ceil(n / 2) : 0;
  const galleryHtml = mid
    ? `<div class="gallery">${cards.slice(0, mid).join('')}</div>
    ${adBannerHtml('adsUseDetailMid')}
    <div class="gallery">${cards.slice(mid).join('')}</div>`
    : `<div class="gallery">${cards.join('') || '<div class="empty"><p>这个需求暂时没有匹配的作品</p></div>'}</div>`;
  const mainHtml = `  <div class="use-page use-detail" id="useDetail">
  <section class="use-hero use-hero-detail">
    <div class="use-hero-main">
      <nav class="breadcrumb use-crumb" aria-label="面包屑">${breadcrumbHtml(base, trail).replace(/^<nav[^>]*>|<\/nav>$/g, '')}</nav>
      <span class="use-eyebrow">${svgIco('sparkles')} 按需求找 · ${esc(name)}</span>
      <h1 class="use-h1"><span class="ph-ico" aria-hidden="true">${svgIco(USE_ICONS[slug] || useGroupOf(slug).ico)}</span>${esc(h1)}</h1>
      <p class="use-sub">共 ${n} 件与「${esc(name)}」相关的独立开发作品，按站内点赞、收藏与浏览热度排序；点开卡片看截图、介绍与体验入口。</p>
      ${intro ? `<p class="use-detail-intro">${esc(intro)}</p>` : ''}
    </div>
    <aside class="use-side use-detail-side">
      <div class="use-detail-facts">
        <div class="use-fact"><b class="num">${n}</b><span>收录作品</span></div>
        <div class="use-fact"><b class="num">${open}</b><span>开源可自部署</span></div>
        <div class="use-fact"><b class="num">${web}</b><span>网页直接用</span></div>
        <div class="use-fact"><b class="num">${mini}</b><span>小程序可用</span></div>
      </div>
      <p class="use-detail-heat${heat ? '' : ' is-zero'}" title="近 30 天需求热度：需求页进入权重 1，相关作品访问按 0.02 折算（人数 + 次数 ÷ 4）；人数为进过需求页或浏览过相关作品的去重访客">${svgIco('flame')} ${heat ? `近 30 天需求热度 <b class="num">${Number(heat)}</b>${uv ? ` · ${Number(uv)} 人浏览过` : ''}` : '需求热度记录中，每有一次访问都会累计'}</p>
      ${paid ? `<p class="use-detail-paid">其中 ${paid} 件标注提供付费版本或增值内容，具体以作品详情页说明为准。</p>` : ''}
      <a class="use-side-cta" href="/use">← 返回全部需求</a>
    </aside>
  </section>

  ${adBannerHtml('adsUseDetailTop')}
  <section class="use-detail-works">
    <div class="use-sec-head"><h2>${svgIco('cards')} ${esc(name)}代表作品</h2><span class="use-sec-note">共 ${n} 件 · 按点赞、收藏与浏览热度排序</span></div>
    ${galleryHtml}
  </section>

  <section class="use-faq">
    <div class="use-sec-head"><h2>${svgIco('bulb')} 关于${esc(tool)}，你可能想问</h2></div>
    <dl>${qa.map(x => `<dt>${esc(x.q)}</dt><dd>${esc(x.a)}</dd>`).join('')}</dl>
  </section>
  ${(others.length || categories.length || types.length) ? `<section class="use-rel">
    ${others.length ? `<div class="use-rel-block"><h3>换个需求找</h3><div class="use-rel-chips">${others.map(u => `<a class="use-rel-chip" href="/use/${esc(encodeURIComponent(u.slug))}">${esc(u.name)}</a>`).join('')}</div></div>` : ''}
    ${categories.length ? `<div class="use-rel-block"><h3>按分类浏览</h3><div class="use-rel-chips">${categories.map(c => `<a class="use-rel-chip" href="/c/${encodeURIComponent(c)}">${esc(c)}</a>`).join('')}</div></div>` : ''}
    ${types.length ? `<div class="use-rel-block"><h3>按形态浏览</h3><div class="use-rel-chips">${types.map(t => `<a class="use-rel-chip" href="/t/${encodeURIComponent(t)}">${svgIco(TYPE_SVG[t] || 'other')} ${esc(t)}</a>`).join('')}</div></div>` : ''}
  </section>` : ''}
  ${adBannerHtml('adsListBar', true)}
  </div>`;
  // 2026-12-31：「打开过」属个人化数据，不进可缓存 SSR；页尾按访客拉 /api/discover/revisited
  // （与首页/专区页同源、尊重「连标记一起清」），dm_vid 认人口径与主站 visitorId() 一致。
  const revisitScript = `<script>
(function () {
  var KEY = 'dm_vid', mem = '', ids = null;
  function vid() {
    if (mem) return mem;
    try {
      var v = localStorage.getItem(KEY) || '';
      var m = document.cookie.match(/(?:^|;\\s*)dm_vid=([A-Za-z0-9_-]{8,40})/);
      var cv = m ? m[1] : '';
      if (!/^[A-Za-z0-9_-]{8,40}$/.test(v)) {
        if (cv) { v = cv; localStorage.setItem(KEY, v); }
        else { v = Date.now().toString(36) + Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 10); localStorage.setItem(KEY, v); }
      }
      if (cv !== v) { try { document.cookie = KEY + '=' + v + '; path=/; max-age=31536000; SameSite=Lax'; } catch (e2) {} }
      mem = v;
    } catch (e) { mem = 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10); }
    return mem;
  }
  function mark() {
    if (!ids) return;
    var cards = document.querySelectorAll('#useDetail a.card.seo-card[href^="/w/"]');
    for (var i = 0; i < cards.length; i++) {
      var a = cards[i], id = a.getAttribute('href').slice(3).split('?')[0];
      if (!ids.has(id)) continue;
      var wrap = a.querySelector('.card-img-wrap');
      if (!wrap || wrap.querySelector('.wander-re')) continue;
      var tag = document.createElement('span');
      tag.className = 'wander-re';
      tag.textContent = '打开过';
      wrap.appendChild(tag);
    }
  }
  function load() {
    fetch('/api/discover/revisited?vid=' + encodeURIComponent(vid()), { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (d) { ids = new Set((d && d.ids) || []); mark(); })
      .catch(function () { ids = ids || new Set(); });
  }
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest && e.target.closest('#useDetail a.card.seo-card[href^="/w/"]');
    if (!a) return;
    var id = a.getAttribute('href').slice(3).split('?')[0];
    if (id) { if (!ids) ids = new Set(); ids.add(id); }
  }, true);
  window.addEventListener('pageshow', function (e) { if (e.persisted) { ids = null; load(); } });
  load();
})();
</script>`;
  return docShell(headHtml, mainHtml)
    .replace('</head>', '  <link rel="stylesheet" href="/use.css" />\n</head>')
    .replace('</body>', '  ' + revisitScript + '\n</body>');
}

// 需求分组与卡片图标（2026-12-29 /use 改版）：配置之外的 slug 自动落「其他需求」，不丢入口
// 2026-12-29 全量需求复核后扩到 92 类，分组覆盖全部 slug（配置外仍落「其他需求」）
const USE_GROUPS = [
  { key: 'office', name: '办公与文档', ico: 'briefcase', slugs: ['pdf','jianli','ppt','geshizhuanhuan','markdown','huiyi','biji','shuqian','jianzhieban','daiban','rili','qrcode','wendang','biaodan','shuju','shujuku','youjian'] },
  { key: 'create', name: '创作与影音', ico: 'palette', slugs: ['xiaohongshu','xiezuo','peiyin','jianji','zimu','qushuiyin','yasuo','jietu','biaoqingbao','touxiang','boke','siweidaotu','ocr','ai-shengtu','ai-shengshipin','ai-duihua','tishici','yinyue','xiutu','sheji','zhaopian','dongtu','luping','shipin-zhuanma','yingshi','zhibo','paiban'] },
  { key: 'dev',    name: '开发与建站', ico: 'code', slugs: ['biancheng','bushu','jiankong','zidonghua','jianzhan','ceshi','mima','liulanqi','sousuo','yuancheng','wenjian'] },
  { key: 'growth', name: '运营与商业', ico: 'chart', slugs: ['shemei','dianshang','kefu','licai','qiuzhi','zixun','shequ'] },
  { key: 'life',   name: '生活与效率', ico: 'home', slugs: ['jizhang','caipu','xiguan','fanqie','riji','yuyin','yuyinshuru','baiyinxing','jiankang','lvxing','qinzi','chongwu','zhuangxiu','jiaoyou','xingzuo','shijian','zhuomian','qita'] },
  { key: 'learn',  name: '学习与阅读', ico: 'gradcap', slugs: ['cuotiben','mianshi','dingyue','xuexi','yuedu','fanyi'] },
  { key: 'play',   name: '游戏与休闲', ico: 'gamepad', slugs: ['qi','xiangsu','youxi-yizhi','youxi-xiuxian','youxi-cehui','youxi-gongju'] }
];
const USE_ICONS = {
  jizhang: 'coin', jianli: 'idbadge', pdf: 'folder', xiaohongshu: 'palette',
  cuotiben: 'gradcap', caipu: 'leaf', xiezuo: 'edit', qi: 'gamepad', xiangsu: 'gamepad',
  yuyin: 'bulb', yuyinshuru: 'bulb', peiyin: 'megaphone', qushuiyin: 'image',
  baiyinxing: 'week', xiguan: 'checkin', huiyi: 'journal', touxiang: 'image',
  siweidaotu: 'shapes', qrcode: 'link', jianji: 'image', zimu: 'cards',
  ppt: 'chart', markdown: 'edit', biji: 'journal', dingyue: 'mail',
  zidonghua: 'workflow'
};
const useGroupOf = slug => USE_GROUPS.find(g => g.slugs.includes(slug)) || { key: 'more', name: '其他需求', ico: 'layers', slugs: [] };
const useTitleOf = name => `${useToolWordOf(name)}推荐`;
const useExcerpt = s => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > 62 ? t.slice(0, 62) + '…' : t;
};

/** 需求索引页（/use）：一页列出全部可索引的需求页，给它们站内入口 */
function usesIndex(base, { uses = [], noindex = false, totalWorks = 0 }) {
  const n = uses.length;
  const canonical = base + '/use';
  const title = `按需求找作品 · ${n} 类需求的作品合集 - ${SITE_NAME}`;
  const description = truncate(
    `按具体要做的事找工具：${uses.slice(0, 6).map(u => u.name).join('、')} 等 ${n} 类需求，` +
    '每类都从站内作品里挑出相关的独立开发作品，标注开源、平台与收费，点开就能用。', 150);
  const trail = [{ name: '首页', href: '/' }, { name: '按需求找' }];
  const headHtml = head({
    title,
    description,
    keywords: ['按需求找工具', '工具推荐'].concat(uses.slice(0, 10).map(u => useToolWordOf(u.name))).join(','),
    canonical,
    noindex,
    jsonLd: [
      breadcrumbLd(base, trail),
      {
        '@context': 'https://schema.org',
        '@type': 'CollectionPage',
        name: title,
        description,
        url: canonical,
        isPartOf: { '@type': 'WebSite', name: SITE_NAME, url: base + '/' },
        mainEntity: {
          '@type': 'ItemList',
          numberOfItems: n,
          itemListElement: uses.map((u, i) => ({
            '@type': 'ListItem', position: i + 1, url: absolute(base, '/use/' + encodeURIComponent(u.slug)), name: useTitleOf(u.name)
          }))
        }
      }
    ]
  });
  const hrefOf = u => '/use/' + encodeURIComponent(u.slug);
  const searchOf = u => esc((u.name + ' ' + useTitleOf(u.name) + ' ' + (u.intro || '')).toLowerCase());
  const hasHeat = uses.some(u => (u.heat || 0) > 0);
  const featured = uses.slice().sort((a, b) => (b.heat || 0) - (a.heat || 0) || b.count - a.count).slice(0, 8);
  const grouped = USE_GROUPS.concat([{ key: 'more', name: '其他需求', ico: 'layers', slugs: [] }]).map(g => ({
    ...g,
    items: uses.filter(u => useGroupOf(u.slug).key === g.key)
  })).filter(g => g.items.length);

  const mainHtml = `  <div class="use-page" id="usePage">
  <section class="use-hero">
    <div class="use-hero-main">
      <nav class="breadcrumb use-crumb" aria-label="面包屑">${breadcrumbHtml(base, trail).replace(/^<nav[^>]*>|<\/nav>$/g, '')}</nav>
      <span class="use-eyebrow">${svgIco('sparkles')} 按具体要做的事找工具</span>
      <h1 class="use-h1"><span class="ph-ico" aria-hidden="true">${svgIco('compass')}</span>按需求找作品</h1>
      <p class="use-sub">${n ? `不用记作品名字，说说你想办成什么事：${n} 类需求，每类都从站内真实收录的独立开发作品里挑出来，标清件数、平台与收费，点开就能用。` : '需求清单正在整理中，稍后再来看看。'}</p>
      ${n ? `<label class="use-search">
        <span class="use-search-ico" aria-hidden="true">${svgIco('search')}</span>
        <input id="useFilter" type="search" autocomplete="off" placeholder="筛一筛需求：记账、PDF、简历、视频剪辑…" aria-label="筛选需求" />
        <span class="use-search-count" id="useMatchCount">${n} 类需求</span>
      </label>` : ''}
    </div>
    <aside class="use-side">
      <div class="use-side-stat"><span><b class="num">${n}</b> 类需求</span><i aria-hidden="true"></i><span><b class="num">${Number(totalWorks) || 0}</b> 件收录作品</span></div>
      <p>每类按标题、关键词与分类匹配站内已上架作品，按点赞、收藏与浏览热度排序；先挑一类，再看里面的代表工具与挑选建议。</p>
      <a class="use-side-cta" href="/bar">没找到想要的？去酒馆说出你的需求 →</a>
    </aside>
  </section>
  ${n ? `
  ${adBannerHtml('adsUseTopBar', true)}
  <section class="use-featured" id="useFeatured">
    <div class="use-sec-head"><h2>${svgIco('flame')} 热门需求</h2><span class="use-sec-note">${hasHeat ? '按近 30 天需求热度排序' : '按收录作品数排序 · 需求热度记录中'}</span></div>
    <div class="use-card-grid">
      ${featured.map(u => `<a class="use-card" href="${hrefOf(u)}" data-use-search="${searchOf(u)}">
        <div class="use-card-top">
          <span class="use-card-ico" aria-hidden="true">${svgIco(USE_ICONS[u.slug] || useGroupOf(u.slug).ico)}</span>
          <span class="use-card-meta"><span class="use-card-count num">${u.count} 件</span>${u.heat ? `<span class="use-card-heat" title="近 30 天需求热度">${svgIco('flame')}${u.heat}</span>` : ''}</span>
        </div>
        <h3 class="use-card-name">${esc(u.name)}</h3>
        <p class="use-card-desc">${esc(useExcerpt(u.intro))}</p>
        <span class="use-card-foot">看看 ${esc(useTitleOf(u.name))} →</span>
      </a>`).join('')}
    </div>
  </section>

  <section class="use-groups" id="useGroups">
    <div class="use-sec-head"><h2>${svgIco('layers')} 全部需求</h2><span class="use-sec-note">按场景分组 · 共 ${n} 类</span></div>
    <nav class="use-group-nav" aria-label="按场景跳转">
      ${grouped.map(g => `<a href="#grp-${g.key}">${svgIco(g.ico)} ${esc(g.name)} <span class="use-sec-note">${g.items.length}</span></a>`).join('')}
    </nav>
    ${grouped.map(g => `<div class="use-group" id="grp-${g.key}">
      <div class="use-group-head"><h3><span class="ico" aria-hidden="true">${svgIco(g.ico)}</span>${esc(g.name)}</h3><small class="use-group-count num">${g.items.length} 类</small></div>
      <div class="use-chip-grid">
        ${g.items.map(u => `<a class="use-chip" href="${hrefOf(u)}" data-use-search="${searchOf(u)}"><span class="use-chip-name">${esc(u.name)}</span><span class="use-chip-count num">${u.count}</span>${u.heat ? `<span class="use-chip-heat" title="近 30 天需求热度">${svgIco('flame')}${u.heat}</span>` : ''}</a>`).join('')}
      </div>
    </div>`).join('')}
  </section>

  ${adBannerHtml('adsUseMidBar', true)}
  <section class="use-catalog" id="useCatalog">
    <div class="use-sec-head"><h2>${svgIco('cards')} 需求清单</h2><span class="use-sec-note">每类挑什么、怎么选，一句话说明</span></div>
    <div class="use-catalog-grid">
      ${uses.map(u => `<article class="use-catalog-item" data-use-search="${searchOf(u)}">
        <a class="use-catalog-title" href="${hrefOf(u)}">${esc(useTitleOf(u.name))}<span class="use-catalog-count num">${u.count} 件</span>${u.heat ? `<span class="use-catalog-heat" title="近 30 天需求热度">${svgIco('flame')} 热度 ${u.heat}</span>` : ''}<span class="use-catalog-arrow" aria-hidden="true">→</span></a>
        <p class="use-catalog-desc">${esc(u.intro)}</p>
      </article>`).join('')}
    </div>
  </section>
  <div class="use-empty" id="useEmpty" role="status">没有匹配的需求，换个词试试，或去 <a href="/">首页搜索</a> 看看。</div>
  <script>
    (function () {
      var inp = document.getElementById('useFilter');
      if (!inp) return;
      var page = document.getElementById('usePage');
      var cnt = document.getElementById('useMatchCount');
      var feat = document.getElementById('useFeatured');
      var empty = document.getElementById('useEmpty');
      var groups = [].slice.call(document.querySelectorAll('.use-group'));
      var chips = [].slice.call(document.querySelectorAll('.use-chip'));
      var cards = [].slice.call(document.querySelectorAll('.use-card'));
      var cats = [].slice.call(document.querySelectorAll('.use-catalog-item'));
      var total = ${n};
      function norm(s) { return String(s || '').toLowerCase(); }
      inp.addEventListener('input', function () {
        var q = norm(inp.value.trim());
        page.classList.toggle('is-filtered', !!q);
        var hits = 0;
        chips.forEach(function (el) {
          var ok = !q || norm(el.getAttribute('data-use-search')).indexOf(q) >= 0;
          el.hidden = !ok;
          if (ok) hits++;
        });
        cards.forEach(function (el) { el.hidden = !!q; });
        cats.forEach(function (el) {
          el.hidden = !!q && norm(el.getAttribute('data-use-search')).indexOf(q) < 0;
        });
        groups.forEach(function (g) {
          var vis = g.querySelectorAll('.use-chip:not([hidden])').length;
          g.hidden = !vis;
          var c = g.querySelector('.use-group-count');
          if (c) c.textContent = (q ? vis : g.querySelectorAll('.use-chip').length) + ' 类';
        });
        if (feat) feat.hidden = !!q;
        if (empty) empty.hidden = hits > 0;
        if (cnt) cnt.textContent = q ? (hits + ' 类匹配') : (total + ' 类需求');
      });
    })();
  </script>` : ''}
  ${adBannerHtml('adsListBar', true)}
  </div>`;
  return docShell(headHtml, mainHtml).replace('</head>', '  <link rel="stylesheet" href="/use.css" />\n</head>');
}

module.exports = {
  SITE_NAME, SITE_TAGLINE, SITE_SLOGAN, SITE_DESC, TYPE_ICONS, TYPE_SVG, APP_CATEGORY, OS_BY_TYPE, setTypeIcons,
  SITE_NAME_EN, SITE_TAGLINE_EN, SITE_DESC_EN,
  svgIco, esc, truncate, baseUrl, absolute, head,
  describeWork, isThinWork, nameOf, domainOf,
  workDefinition, workLongTailTerms, workTitle, workDescription, workKeywords,
  breadcrumbHtml, breadcrumbLd, cardHtml,
  workArticle, workLd, workFaq, homeBlock, listPage, altPage, usePage, usesIndex,
  // 2026-12-30：小程序 /api/uses 按 /use 索引同一份分组回给端上
  useGroupOf, USE_GROUPS,
  langAlternates, enTitleOf, enTopicTitle, enHomeBody, enColumnBody,
  sitemapXml, robotsTxt, rssXml, websiteLd
};
