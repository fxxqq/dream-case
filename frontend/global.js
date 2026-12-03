/*
 * 海外版（/global）交互脚本
 * 2026-12-02：
 *  1) 站头沿用唯一源 site-shell.html，这里只把导航文案切成英文并补一个「中文」回程胶囊；
 *  2) 作品、统计、分类全部读现有公开接口，不在本页另造数据、不写任何 mock；
 *  3) 作品是作者原文（多为中文），如实展示，不假装在浏览器里做了机器翻译。
 */
(function () {
  'use strict';

  var NAV_TEXT = {
    '榜单': 'Ranking', '酒馆': 'Tavern', '创作者': 'Creators', '发现': 'Discover',
    '更多': 'More', 'App': 'App', '小程序': 'Mini Program',
    '公众号': 'WeChat Blog', '开发者产品交流村': 'Developer Village'
  };
  var NAV_TIP = {
    '作品热度排行：访客、收藏、评论、灯火加权计分，每周换一届': 'Weekly ranking by visits, saves, comments and community sparks',
    '说出你想要的作品，等创作者认领实现；也能闲聊、安利、分享': 'Ask for a project and let makers pick it up — or just hang out',
    '认识认真造梦的创作者，看他们的作品与访客': 'Meet the makers and browse what they have built',
    '按平台和分类逛作品——iOS、安卓、小程序、游戏、效率工具都在这儿': 'Browse by platform and category: iOS, Android, mini programs, games, tools',
    '登录 / 注册': 'Sign in / Join'
  };
  var CAT_TEXT = {
    '全部': 'All', '效率工具': 'Productivity', '生活助手': 'Daily Life', '内容创作': 'Content Creation',
    '学习教育': 'Education', '娱乐游戏': 'Games & Fun', '开发工具': 'Developer Tools',
    '自媒体工具': 'Creator Tools', '音乐媒体': 'Music', '手工 DIY': 'DIY & Crafts',
    '亲子时光': 'Family & Kids', '刷题网站': 'Exam Prep', '悠闲放松': 'Relaxation',
    '玄学占卜': 'Fortune', '广播播客': 'Podcasts', '众言社区': 'Community',
    '日常办公': 'Office', '导航系统': 'Navigation', '户外运动': 'Outdoors',
    '个人博客': 'Blogs', '创作设计': 'Design', '行业应用': 'Industry',
    '互动游戏': 'Interactive', '生活决策': 'Life Choices', '实体生意': 'Local Business',
    '客户拓展': 'Sales', '办公助手': 'Office Tools', '求职帮手': 'Job Hunting',
    '图片处理': 'Image Tools', '3D效果': '3D', '解压放松': 'Stress Relief',
    '卡牌游戏': 'Card Games', '旅游观光': 'Travel', '知识科普': 'Knowledge',
    '导航网站': 'Directories', '聊天工具': 'Chat', '广告联盟': 'Ad Networks',
    '图像工具': 'Image', '视频创作': 'Video', '创意设计': 'Creative Design',
    '办公效率': 'Workflow', 'AI智能体': 'AI Agents', '文本创作': 'Writing',
    '编程开发': 'Programming', '音频工具': 'Audio', '记账工具': 'Budgeting',
    '短剧生成': 'Short Drama', '设计工具': 'Design Tools', '基金股票': 'Investing',
    '节日工具': 'Holidays', '抽签工具': 'Random Picker'
  };
  var TYPE_TEXT = {
    'Web': 'Web', '小程序': 'Mini Program', 'macOS': 'macOS', 'Windows': 'Windows',
    'cli 命令行工具': 'CLI', 'API': 'API', '浏览器插件': 'Browser Extension',
    'iOS': 'iOS', 'Android': 'Android', 'Linux': 'Linux', '可打印文档': 'Printable'
  };

  var state = { all: [], total: 0, stats: null, cat: '', q: '', sort: 'hot', spot: null };

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function fmt(n) { return Number(n || 0).toLocaleString('en-US'); }
  function catLabel(k) { return CAT_TEXT[k] || k || 'Other'; }
  function typeLabel(t) { return TYPE_TEXT[t] || t || 'Project'; }
  function jget(url) {
    return fetch(url, { credentials: 'same-origin', headers: { Accept: 'application/json' } })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });
  }

  /* ---------- 公共站头：只做文案替换，不改模板本身的 DOM 结构 ---------- */
  function setNodeText(node, text) {
    if (!node) return;
    Array.prototype.forEach.call(node.childNodes, function (n) {
      if (n.nodeType === 3 && n.nodeValue && n.nodeValue.trim()) n.nodeValue = n.nodeValue.replace(n.nodeValue.trim(), text);
    });
  }
  function translateShell() {
    var logo = document.querySelector('.sh-inner .logo');
    if (logo) {
      var txt = logo.querySelector('.logo-text');
      if (txt) txt.textContent = 'DreamCase';
      logo.setAttribute('title', 'DreamCase Global home');
      logo.setAttribute('href', '/global');
      logo.setAttribute('aria-label', 'DreamCase Global home');
    }
    Array.prototype.forEach.call(document.querySelectorAll('.sh-nav .nav-tabs .nav-btn'), function (a) {
      var raw = (a.textContent || '').trim();
      if (NAV_TEXT[raw]) setNodeText(a, NAV_TEXT[raw]);
      var tip = a.getAttribute('data-tip');
      if (tip && NAV_TIP[tip]) a.setAttribute('data-tip', NAV_TIP[tip]);
      var aria = a.getAttribute('aria-label');
      if (aria) {
        Object.keys(NAV_TIP).forEach(function (k) { aria = aria.split(k).join(NAV_TIP[k]); });
        a.setAttribute('aria-label', aria);
      }
    });
    Array.prototype.forEach.call(document.querySelectorAll('.nav-more-menu .nav-menu-item'), function (a) {
      var raw = (a.textContent || '').trim();
      if (NAV_TEXT[raw]) setNodeText(a, NAV_TEXT[raw]);
    });
    translateAuth();
    // site-shell.js 会重画 #authBox，盯住它再翻一次
    var box = $('authBox');
    if (box && window.MutationObserver) {
      new MutationObserver(translateAuth).observe(box, { childList: true, subtree: true });
    }
    // 回程入口挂在 #authBox 外侧：站头脚本重画登录区时不会把它冲掉
    var sh = document.querySelector('.sh-inner'), auth = $('authBox');
    if (sh && auth && !document.querySelector('.gl-lang-pill')) {
      var pill = document.createElement('a');
      pill.className = 'gl-lang-pill';
      pill.href = '/';
      pill.title = 'Back to the Chinese site';
      pill.textContent = '中文';
      sh.insertBefore(pill, auth);
    }
  }
  function translateAuth() {
    Array.prototype.forEach.call(document.querySelectorAll('#authBox .sh-login'), function (a) {
      // 相等就别再写：下面挂了 MutationObserver，反复赋值会把渲染线程拖进死循环
      if (a.textContent !== 'Sign in / Join') a.textContent = 'Sign in / Join';
      a.title = 'Sign in or create an account';
    });
    Array.prototype.forEach.call(document.querySelectorAll('#authBox .sh-user'), function (a) {
      if (a.title !== 'My profile') a.title = 'My profile';
    });
  }

  /* ---------- 首屏聚光：取真实作品，不造名字 ---------- */
  function paintSpotlight(w) {
    state.spot = w;
    if (!w) return;
    var cover = $('glSpotCover');
    var img = w.thumb || w.image;
    cover.innerHTML = img ? '<img src="' + esc(img) + '" alt="" />' : '<span>Project cover</span>';
    $('glSpotTitle').textContent = w.titleName || w.title || 'Untitled project';
    $('glSpotTag').textContent = w.titleTag || w.introText || w.cardDesc || '';
    $('glSpotAuthor').textContent = 'by ' + (w.authorName || 'an independent maker');
    $('glSpotStats').textContent = fmt(w.likes) + ' likes · ' + fmt(w.views) + ' views';
  }

  function paintStats() {
    var d = state.stats || {};
    var vals = [fmt(state.total), fmt(d.creators), fmt(d.totalUv != null ? d.totalUv : d.uv), fmt(d.runDays)];
    var nodes = document.querySelectorAll('#glStats .gl-stat b');
    Array.prototype.forEach.call(nodes, function (b, i) { b.textContent = vals[i]; });
  }

  /* ---------- 分类筛选：展示英文标签，筛选仍用站内原始分类口径 ---------- */
  function buildChips(cats) {
    var counts = {};
    state.all.forEach(function (w) {
      (w.categories && w.categories.length ? w.categories : [w.category]).forEach(function (c) {
        if (c) counts[c] = (counts[c] || 0) + 1;
      });
    });
    var keys = (Array.isArray(cats) ? cats.filter(function (c) { return c && c !== '全部'; }) : Object.keys(counts))
      .filter(function (c) { return counts[c]; })
      .sort(function (a, b) { return counts[b] - counts[a]; })
      .slice(0, 10);
    var html = '<button type="button" class="gl-chip active" data-cat="">All</button>';
    keys.forEach(function (k) {
      html += '<button type="button" class="gl-chip" data-cat="' + esc(k) + '">' + esc(catLabel(k)) + '</button>';
    });
    $('glChips').innerHTML = html;
  }

  function visibleWorks() {
    var q = state.q.trim().toLowerCase();
    var list = state.all.filter(function (w) {
      if (state.cat) {
        var cs = w.categories && w.categories.length ? w.categories : [w.category];
        if (cs.indexOf(state.cat) < 0) return false;
      }
      if (!q) return true;
      var hay = [w.title, w.titleName, w.titleTag, w.introText, w.authorName, (w.types || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
    if (state.sort === 'new') {
      list = list.slice().sort(function (a, b) { return new Date(b.createdAt || 0) - new Date(a.createdAt || 0); });
    }
    return list;
  }

  function cardHtml(w) {
    var title = w.titleName || w.title || 'Untitled project';
    var desc = w.titleTag || w.introText || w.cardDesc || '';
    var img = w.thumb || w.image;
    var tags = (w.types && w.types.length ? w.types : [w.type]).filter(Boolean).slice(0, 2);
    var tagHtml = tags.map(function (t, i) {
      return '<span class="gl-tag' + (i ? ' alt' : '') + '">' + esc(typeLabel(t)) + '</span>';
    }).join('');
    if (w.openSource === true) tagHtml += '<span class="gl-tag alt">Open source</span>';
    return '<article class="gl-card" tabindex="0" role="button" aria-label="Open details for ' + esc(title) + '" data-id="' + esc(w.id) + '">' +
      (img ? '<img class="gl-card-cover" src="' + esc(img) + '" alt="" loading="lazy" />' : '<div class="gl-card-cover"></div>') +
      '<div class="gl-card-body"><div class="gl-card-tags">' + tagHtml + '</div>' +
      '<h3>' + esc(title) + '</h3><p>' + esc(desc) + '</p>' +
      '<div class="gl-card-foot"><span>by ' + esc(w.authorName || 'independent maker') + '</span>' +
      '<span class="gl-metrics">♥ ' + fmt(w.likes) + ' · ◉ ' + fmt(w.views) + '</span></div></div></article>';
  }

  function paintGrid() {
    var list = visibleWorks();
    $('glCount').textContent = 'Showing ' + list.length + ' of ' + fmt(state.total) + ' projects on DreamCase';
    $('glEmpty').hidden = list.length > 0;
    $('glGrid').innerHTML = list.map(cardHtml).join('');
    Array.prototype.forEach.call($('glGrid').querySelectorAll('img'), function (img) {
      img.addEventListener('error', function () { img.style.visibility = 'hidden'; });
    });
  }

  /* ---------- 详情弹窗 ---------- */
  function openModal(w) {
    if (!w) return;
    var img = w.thumb || w.image;
    $('glModalCover').innerHTML = img ? '<img src="' + esc(img) + '" alt="" />' : '';
    var types = (w.types && w.types.length ? w.types : [w.type]).filter(Boolean);
    $('glModalTags').innerHTML = types.map(function (t) {
      return '<span class="gl-tag">' + esc(typeLabel(t)) + '</span>';
    }).join('') + (w.category ? '<span class="gl-tag alt">' + esc(catLabel(w.category)) + '</span>' : '');
    $('glModalTitle').textContent = w.titleName || w.title || 'Untitled project';
    $('glModalAuthor').textContent = 'by ' + (w.authorName || 'an independent maker');
    $('glModalDesc').textContent = w.titleTag || w.introText || w.cardDesc || '';
    $('glModalStats').innerHTML = '<span>♥ ' + fmt(w.likes) + ' likes</span><span>☆ ' + fmt(w.favs) + ' saves</span>' +
      '<span>◉ ' + fmt(w.views) + ' views</span><span>✎ ' + fmt(w.commentCount) + ' comments</span>';
    var detail = $('glModalDetail');
    detail.href = '/w/' + encodeURIComponent(w.id);
    var visit = $('glModalVisit');
    if (w.link) { visit.href = w.link; visit.hidden = false; }
    else { visit.removeAttribute('href'); visit.hidden = true; }
    $('glModal').hidden = false;
    document.body.style.overflow = 'hidden';
  }
  function closeModal() {
    $('glModal').hidden = true;
    document.body.style.overflow = '';
  }

  /* ---------- 启动 ---------- */
  function bind() {
    $('glChips').addEventListener('click', function (e) {
      var btn = e.target.closest('.gl-chip');
      if (!btn) return;
      state.cat = btn.getAttribute('data-cat') || '';
      Array.prototype.forEach.call(this.querySelectorAll('.gl-chip'), function (b) { b.classList.toggle('active', b === btn); });
      paintGrid();
    });
    var timer;
    $('glSearch').addEventListener('input', function (e) {
      clearTimeout(timer);
      var v = e.target.value;
      timer = setTimeout(function () { state.q = v; paintGrid(); }, 160);
    });
    $('glSort').addEventListener('change', function (e) { state.sort = e.target.value; paintGrid(); });
    $('glGrid').addEventListener('click', function (e) {
      var card = e.target.closest('.gl-card[data-id]');
      if (!card) return;
      openModal(findWork(card.getAttribute('data-id')));
    });
    $('glGrid').addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      var card = e.target.closest('.gl-card[data-id]');
      if (!card) return;
      e.preventDefault();
      openModal(findWork(card.getAttribute('data-id')));
    });
    $('glSpotOpen').addEventListener('click', function () { openModal(state.spot); });
    Array.prototype.forEach.call(document.querySelectorAll('[data-gl-close]'), function (el) {
      el.addEventListener('click', closeModal);
    });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !$('glModal').hidden) closeModal(); });
  }
  function findWork(id) {
    for (var i = 0; i < state.all.length; i++) if (state.all[i].id === id) return state.all[i];
    return null;
  }

  function start() {
    translateShell();
    bind();
    Promise.all([jget('/api/site-stats'), jget('/api/works?sort=hot&pageSize=48'), jget('/api/categories')])
      .then(function (d) {
        state.stats = d[0] || {};
        state.all = (d[1] && d[1].items) || [];
        state.total = (d[1] && d[1].total) || state.all.length;
        paintStats();
        buildChips(d[2]);
        paintGrid();
        paintSpotlight(state.all[0]);
      })
      .catch(function (err) {
        console.warn('[global] failed to load public data:', err);
        $('glCount').textContent = 'Community data is temporarily unavailable. Please refresh in a moment.';
        $('glGrid').innerHTML = '';
        paintSpotlight(null);
      });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();
