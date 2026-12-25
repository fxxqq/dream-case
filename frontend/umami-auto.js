/*!
 * 造梦橱窗 · 全站 Umami 功能点击自动埋点（2026-12-23）
 * ------------------------------------------------------------------
 * 目标：回答「大家经常用哪些功能、哪些功能没人用」。
 * 做法：document 捕获阶段统一委托，不改业务代码即可覆盖所有按钮 / 导航 /
 *       筛选 / 卡片 / 链接；事件名按功能语义归一化，不带作品 ID、用户名、
 *       动态随机串，避免事件名爆炸。
 *
 * 事件口径（全部为自定义事件，window.umami.track(name, data)）：
 *   ui_nav_<功能>      顶部导航 / 底栏 / 更多菜单 / 页脚入口
 *   ui_btn_<功能>      按钮、图标操作（赞 / 收藏 / 分享 / 兑换 / 签到…）
 *   ui_tab_<功能>      筛选、排序、周期、Tab 切换
 *   ui_card_<类型>     作品卡 / 帖子卡 / 广告位主体点击
 *   ui_link_<路径>     其它站内链接（路径参数归一为 :id）
 *   ui_outlink_<域名>  站外链接
 *   action_done        业务成功事件（由 trackUmamiAction 显式调用，data.action 区分）
 *   data 固定携带：{ surface: main|lite|admin, route: 页面类型, tag: 细粒度标签 }
 *
 * 注意：刻意不用 data-umami-event 作自定义属性名——Umami 脚本自身会扫描该属性
 *       自动绑定点击，会和这里的委托重复上报。需要手工指定事件名请用 data-utag。
 * 统计失败一律静默，绝不影响页面交互。
 */
(function () {
  'use strict';
  if (window.__zmUmamiAuto) return;
  window.__zmUmamiAuto = true;

  var PATH = location.pathname || '/';
  var SURFACE = /^\/lite(?:\/|$)/.test(PATH) ? 'lite'
    : /^\/admin(?:\/|$)/.test(PATH) ? 'admin' : 'main';

  // Umami 是 bot 闸后异步注入的，首屏前几秒访客可能已经点了按钮。
  // 未就绪时暂存最多 40 条、最多等 6 秒，脚本到位后补发；bot 被跳过时自动放弃，不常驻定时器。
  var pending = [], flushT = 0, startedAt = Date.now();
  function flushPending() {
    if (!window.umami || typeof window.umami.track !== 'function') return;
    var q = pending; pending = [];
    for (var i = 0; i < q.length; i++) {
      try { window.umami.track(q[i][0], q[i][1]); } catch (e) {}
    }
  }
  function armFlush() {
    if (flushT) return;
    flushT = setInterval(function () {
      if (window.umami && typeof window.umami.track === 'function') {
        clearInterval(flushT); flushT = 0; flushPending();
      } else if (Date.now() - startedAt > 6000) {
        clearInterval(flushT); flushT = 0; pending = [];
      }
    }, 300);
  }
  function track(name, data) {
    try {
      if (window.umami && typeof window.umami.track === 'function') {
        window.umami.track(name, data || {});
      } else if (Date.now() - startedAt < 6000 && pending.length < 40) {
        pending.push([name, data || {}]);
        armFlush();
      }
    } catch (e) { /* 统计失败不影响页面 */ }
  }
  window.__zmUmamiTrack = track;
  window.trackUmami = track;

  // 业务成功事件统一入口：点赞/收藏/签到/送灯火/兑换/发帖/评论等成功回调里调用。
  // 只记「成功完成」这一事实，不记作品 ID / 金额 / 个人资料，便于在 Umami 看功能漏斗。
  window.trackUmamiAction = function (action, extra) {
    try {
      var d = { action: String(action || 'other').slice(0, 32), surface: SURFACE, route: routeOf() };
      if (extra && typeof extra === 'object') {
        Object.keys(extra).slice(0, 6).forEach(function (k) {
          if (typeof extra[k] === 'string' || typeof extra[k] === 'number' || typeof extra[k] === 'boolean') {
            d[k] = extra[k];
          }
        });
      }
      track('action_done', d);
    } catch (e) {}
  };

  function routeOf() {
    if (SURFACE === 'lite') {
      var m = (location.hash || '#/').match(/^#\/([^/?#]*)/);
      return 'lite:' + (m && m[1] ? m[1].replace(/[^a-z0-9_-]/gi, '').slice(0, 24) : 'home');
    }
    if (PATH === '/' || PATH === '/index.html') return 'home';
    var seg = PATH.split('/').filter(Boolean)[0] || 'home';
    return seg.replace(/[^a-z0-9_-]/gi, '').slice(0, 24) || 'home';
  }

  // 语义归一化：去括号说明、标点、emoji、数字和长随机 ID，保留中文/英文功能词
  function clean(s) {
    s = String(s == null ? '' : s).trim();
    if (!s) return '';
    s = s.replace(/[（(][^）)]*[）)]/g, '');
    // 只留中文、字母、数字、下划线：emoji、箭头、标点一并清掉，保证事件名稳定
    s = s.replace(/[^\w\u4e00-\u9fa5]/g, ' ');
    // 只清「含数字的 8+ 位串」和「长十六进制串」，避免误伤 advertisers / chronicle 这类英文功能词
    s = s.replace(/(?=[a-z0-9_-]*\d)[a-z0-9_-]{8,}/gi, ' ');
    s = s.replace(/\b[a-f0-9]{10,}\b/gi, ' ');
    s = s.replace(/\d+/g, ' ');
    return s.replace(/\s+/g, '').slice(0, 18);
  }

  // 类名 / id / data 值 → 中文功能名的稳定映射
  var ALIAS = {
    'ca-like': '点赞', 'ca-fav': '收藏', 'detaillike': '点赞', 'detailfav': '收藏',
    'dlike': '点赞', 'dfav': '收藏', 'topLogin': '登录', 'navMoreBtn': '更多',
    'like': '点赞', 'unlike': '取消赞', 'fav': '收藏', 'unfav': '取消收藏', 'star': '收藏',
    'share': '分享', 'copy': '复制', 'copylink': '复制链接', 'search': '搜索',
    'signin': '签到', 'checkin': '签到', 'lamp': '灯火', 'tip': '送灯火',
    'redeem': '兑换', 'invite': '邀请', 'publish': '发布', 'submit': '提交',
    'login': '登录', 'logout': '退出', 'register': '注册', 'close': '关闭',
    'back': '返回', 'more': '更多', 'comment': '评论', 'reply': '回复',
    'post': '发帖', 'dm': '私信', 'follow': '关注', 'unfollow': '取关',
    'compare': '对比', 'filter': '筛选', 'sort': '排序', 'theme': '外观主题',
    'lang': '语言', 'layout': '布局', 'cols': '列数', 'download': '下载',
    'install': '安装', 'report': '举报', 'block': '屏蔽', 'mute': '免打扰',
    'top': '回顶部', 'refresh': '刷新', 'affiliate': '推广联盟', 'survey': '体验问卷',
    'guide': '使用指南', 'rules': '规则', 'about': '关于', 'friends': '友情链接',
    'tags': '标签广场', 'topics': '专题', 'rank': '榜单', 'bar': '酒馆',
    'creators': '创作者', 'discover': '发现', 'stars': '每日之星', 'favs': '我的收藏',
    'mine': '我的', 'chronicle': '编年史', 'redeemCode': '兑换码', 'gift': '兑换码',
    'gear': '设置', 'settings': '设置', 'edit': '编辑', 'delete': '删除',
    'cancel': '取消', 'ok': '确定', 'confirm': '确认', 'save': '保存',
    'prev': '上一页', 'next': '下一页', 'loadmore': '加载更多', 'upload': '上传',
    'wander': '随便看看', 'random': '换一批', 'help': '帮助', 'feedback': '反馈'
  };
  var ENUM_ALIAS = {
    hot: '最热', new: '最新', latest: '最新', random: '随便看看', wander: '随便看看',
    all: '全部', web: '网页', mini: '小程序', ios: 'iOS', android: '安卓',
    windows: 'Windows', macos: 'Mac', linux: 'Linux', plugin: '浏览器插件',
    bot: '机器人', api: 'API', comment: '评论', moment: '动态', likefav: '赞藏',
    collections: '合集', following: '关注', followers: '粉丝', posts: '帖子',
    works: '作品', favs: '收藏', week: '周榜', month: '月榜', year: '年榜',
    day: '日榜', total: '总榜', '7d': '近7日', '30d': '近30日', pc: '电脑端',
    mobile: '手机端', up: '升档', down: '降档', reset: '重置', big: '大图', small: '小图',
    home: '首页', discover: '发现', mine: '我的', me: '我的', feed: '随便看看',
    lite: '极简版', topic: '专题', detail: '作品详情', sharecard: '分享卡',
    moments: '动态', comment: '评论', like: '点赞', fav: '收藏', miniprogram: '小程序'
  };
  function alias(s) {
    var k = String(s || '').trim();
    return ALIAS[k] || ALIAS[k.toLowerCase()] || ENUM_ALIAS[k.toLowerCase()] || '';
  }
  function aliasClass(el) {
    var list = el.classList;
    if (!list) return '';
    for (var i = 0; i < list.length; i++) {
      var a = alias(list[i]);
      if (a) return a;
    }
    return '';
  }

  // 语义 class：跳过布局/状态类，取有业务含义的一段
  var CLASS_SKIP = /^(ico|em|ca-face|ca-tip|badge|num|count|dot|line|sep|avatar|thumb|img|cover|wrap|inner|box|flex|row|col|sp|gap|hide|hidden|is-|has-|active|on$|off$|disabled|loading|skeleton|placeholder|cur|current|btn$|button$|link$|item$|card$|nav-|m-|p-|d-|g-|h-|f-|s-|t-|b-|c-|r-|w-|u-|z-)/i;
  function classLabel(el) {
    var list = el.classList;
    if (!list) return '';
    for (var i = 0; i < list.length; i++) {
      var c = list[i];
      if (CLASS_SKIP.test(c)) continue;
      var a = alias(c);
      if (a) return a;
      var cleanC = clean(c.replace(/[-_]/g, ''));
      if (cleanC && cleanC.length >= 2) return cleanC;
    }
    return '';
  }

  var SEMANTIC_ATTRS = [
    'data-act', 'data-dmact', 'data-auact', 'data-pact', 'data-bp-fav',
    'data-share', 'data-go', 'data-kind', 'data-tab', 'data-sort', 'data-period',
    'data-type', 'data-view', 'data-range', 'data-fbtab', 'data-rmode',
    'data-rd-fs', 'data-aimode', 'data-label', 'data-cat', 'data-topic', 'data-tag'
  ];
  function attrLabel(el) {
    for (var i = 0; i < SEMANTIC_ATTRS.length; i++) {
      var v = el.getAttribute(SEMANTIC_ATTRS[i]);
      if (!v || v === 'true' || v === 'false') continue;
      var a = alias(v);
      if (a) return a;
      var c = clean(v);
      if (c) return c;
    }
    return '';
  }

  function textOf(el) {
    // innerText 在隐藏元素上为空，取 textContent 兜底
    var t = (el.innerText || el.textContent || '').trim();
    return clean(t);
  }

  function visibleText(el) {
    var t = textOf(el);
    if (t.length > 18) t = t.slice(0, 18);
    return t;
  }

  function pathNorm(href) {
    try {
      var u = new URL(href, location.href);
      if (u.origin !== location.origin) return '';
      var p = u.pathname.replace(/\.html?$/, '');
      p = p.replace(/\/(w|u|t|tag|topic|author|authors|p|bar|d)\/[^/]+/g, '/$1/:id');
      p = p.replace(/\/\d+/g, '/:n');
      return (p + (u.search ? '?' + u.search.slice(0, 28) : '')).slice(0, 64);
    } catch (e) { return ''; }
  }

  function inSelector(el, sel) {
    try { return !!el.closest(sel); } catch (e) { return false; }
  }

  var NAV_SEL = '.nav-tabs, .tabbar, .nav-more-menu, .site-footer, .sh-nav, .mobile-tab, .foot-nav, .foot-links';
  var CARD_SEL = '.card, .work-row, .lite-card, .feed-card, .fp-item, .br-post, .fav-post, .ad-card, .ad-slot';
  var TAB_ATTR = '[data-sort], [data-period], [data-tab], [data-cat], [data-type], [data-view], [data-fbtab], [data-range]';
  var IGNORE_SEL = 'input, textarea, select, option, label, [data-umami-ignore], .zm-no-track, .adsbygoogle, ins';

  var lastAt = 0, lastEl = null;
  document.addEventListener('click', function (e) {
    try {
      if (e.button != null && e.button !== 0) return;
      if (window.getSelection && String(window.getSelection()).length > 0) return;
      var t = (typeof Element !== 'undefined' && e.target instanceof Element)
        ? e.target : (e.target && e.target.parentElement);
      if (!t || !t.closest || !t.getClientRects().length) return;

      // 找最近的可交互元素（含按钮 / 链接 / 带语义属性的元素）
      var el = t.closest('a, button, [role="button"], [data-utag], [data-act], [data-dmact], [data-auact], [data-pact], [data-go], [data-sort], [data-tab], [data-period], [data-likework], [data-fav], [data-share]');
      if (!el) {
        // 卡片主体点击（作品卡 / 帖子卡 / 广告位）
        var card = t.closest(CARD_SEL);
        if (!card) return;
        if (inSelector(card, IGNORE_SEL)) return;
        var now = Date.now();
        if (card === lastEl && now - lastAt < 350) return;
        lastEl = card; lastAt = now;
        var ctype = inSelector(card, '.ad-card, .ad-slot') ? '广告位'
          : inSelector(card, '.br-post, .fp-item, .fav-post') ? '帖子卡' : '作品卡';
        track('ui_card_' + ctype, { surface: SURFACE, route: routeOf(), tag: ctype });
        return;
      }
      if (inSelector(el, IGNORE_SEL)) return;
      if (el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true') return;
      if (!el.getClientRects().length) return;

      var now = Date.now();
      if (el === lastEl && now - lastAt < 350) return;
      lastEl = el; lastAt = now;

      // 手工指定的事件名（data-utag）：不重复加前缀，直接使用
      var custom = el.getAttribute('data-utag');
      if (custom) {
        track(String(custom).replace(/[^\w\u4e00-\u9fa5-]/g, '').slice(0, 48) || 'ui_btn_其他',
          { surface: SURFACE, route: routeOf() });
        return;
      }

      var href = el.getAttribute('href') || '';
      // 注意：data-nav 只是 SPA 路由拦截标记，普通作品/帖子链接也带，
      // 不能据此当主导航，否则会把作品标题塞进事件名导致基数爆炸。
      var isNav = inSelector(el, NAV_SEL);
      var label = '';
      var tag = '';
      var kind = 'btn';

      // 1) 外链
      if (href && /^https?:\/\//i.test(href)) {
        var host = '';
        try { host = new URL(href, location.href).hostname.replace(/^www\./, ''); } catch (err) {}
        kind = 'outlink';
        label = clean(host) || '外链';
        tag = host;
      } else if (href) {
        // 2) 站内链接：主导航用可读文案，其余用归一化路径
        var np = pathNorm(href);
        if (isNav) {
          label = visibleText(el) || attrLabel(el) || classLabel(el) || clean(np.split('?')[0].split('/').pop()) || '入口';
          kind = 'nav';
        } else {
          label = clean(np.replace(/[^a-z0-9_-]/gi, '_').replace(/_+/g, '_').replace(/^_/, '')) || '其他';
          kind = 'link';
        }
        tag = np;
      } else {
        // 3) 按钮 / 交互控件
        var aria = el.getAttribute('aria-label') || el.getAttribute('title') || el.getAttribute('data-tip');
        // 语义 class 命中别名时优先（如 ca-fav / ca-like）：按钮状态切换时文案会变
        // 「收藏 / 已收藏 / 取消收藏」，用 class 归类可保证始终落在同一个功能事件上。
        label = aliasClass(el) || attrLabel(el) || visibleText(el) || alias(aria)
          || clean(aria) || classLabel(el) || alias(el.id) || clean(el.id) || '其他';
        tag = label;
        if (inSelector(el, TAB_ATTR) || el.hasAttribute('data-sort') || el.hasAttribute('data-period') || el.hasAttribute('data-tab')) {
          kind = 'tab';
        }
      }
      // 同页顶导和底栏可能都叫「首页」，用 isNav 统一归到 ui_nav_*
      if (isNav && kind !== 'outlink') kind = 'nav';
      var eventName = 'ui_' + kind + '_' + label.replace(/[_\s]/g, '');
      track(eventName, { surface: SURFACE, route: routeOf(), tag: String(tag || label).slice(0, 64) });
    } catch (e) { /* 埋点绝不抛错 */ }
  }, true);
})();
