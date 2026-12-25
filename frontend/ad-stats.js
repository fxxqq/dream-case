/* 页面与 AdSense 广告位的曝光统计（2026-12-11）
   为什么要单独一个文件：SPA（index.html）和独立内容页（服务端 adUnitHtml 注入的那几页）都要同一套口径，
   写成静态文件两边都 <script src="/ad-stats.js"> 引一份，不各抄一遍、也不会两边慢慢跑偏。

   记什么（都按「天 × 页面 × 广告位」记账，人数由服务端按访客键去重，前端不传 UV）：
     pv   页面浏览：归一后的路径变了就算一次（刷新也算），SPA 内部切页也算
     req  向 Google 请求了一次这个广告位（push 那一刻记，不管后面填没填）
     fill Google 回了创意（data-ad-status=filled）
     imp  广告真的进了视口（面积 ≥50%）且已经填充 —— 比 Google 报表里的「展示」严格，
          用来回答「这个位到底有人看见吗」，看 unfilled/视口外的那部分不算曝光

   为什么没有「点击」：创意在 Google 的跨域 iframe 里，父页面收不到任何点击事件；
   在广告上盖透明层去抓点击属于违反 AdSense 政策。要点击只能用 AdSense 官方报表 / Management API。

   为什么 push 也归这里管：AdsCreative 的 adsbygoogle.push() 是按 ins 在文档里的顺序消费的，
   一次只喂一个。本站 16 个位都在同一个 DOM 里，隐藏视图的 ins 排前面会先把 push 吃掉
   （2026-12-11 实测：/works-data 自己的 2 次 push 全被酒馆/首页的隐藏位抢走，位永远拿不到创意）。
   所以 ins 初始不带 adsbygoogle 类，谁可见才给它加类 + push，见 index.html 的 pushViewAds。 */
(function () {
  var ENDPOINT = '/api/adsense/track';
  var queue = [];         // [[page, unit, type], ...]
  var flushTimer = null;
  var page = '';          // 当前归一页
  var lastPath = '';      // 上一次归一路径，用来判断「算不算新的一次浏览」
  var impDone = {};       // 本次浏览内已经计过曝光的位（切页清空）
  var fillDone = {};      // 本次页面生命周期内已经计过填充的位（切页不清：同一次访问里同一个位只填一次）
  var io = null;

  // 路径归一：详情/作者/标签/列表这些带 id 的页归到父级，否则「每个作品一个页面」会把报表撕成几百行。
  function normPage(p) {
    p = String(p || '/');
    p = p.replace(/^\/(?:en|zh-tw)(?=\/|$)/, '');       // /en/xxx 与中文页同一行（英文版只是语言，不是另一个页面）
    var seg = p.split('/').filter(Boolean);
    if (!seg.length) return '/';
    var a = seg[0].toLowerCase();
    if (a === 'w' || a === 'u' || a === 'tag' || a === 'list') return '/' + a;
    if (a === 'bar') return seg[1] === 'new' ? '/bar/new' : '/bar';
    return '/' + a;
  }

  function flush() {
    if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
    if (!queue.length) return;
    var items = queue.splice(0, 60);
    var body = JSON.stringify({ items: items.map(function (x) { return { p: x[0], u: x[1], t: x[2] }; }) });
    try {
      if (navigator.sendBeacon) {
        navigator.sendBeacon(ENDPOINT, new Blob([body], { type: 'application/json' }));
      } else {
        fetch(ENDPOINT, { method: 'POST', headers: { 'content-type': 'application/json' }, body: body, keepalive: true }).catch(function () {});
      }
    } catch (e) { /* 统计失败不能影响浏览 */ }
  }

  function send(type, unit) {
    if (!page) page = normPage(location.pathname);
    queue.push([page, unit || '', type]);
    if (queue.length >= 12) flush();
    else if (!flushTimer) flushTimer = setTimeout(flush, 1500);
  }

  function boxes() {
    return [].slice.call(document.querySelectorAll('.adsense-unit, [data-dm-ads-unit]'));
  }
  function filledIns(box) {
    var ins = box.querySelectorAll ? box.querySelectorAll('ins[data-ad-slot], ins.z-ad-728, ins.z-ad-320') : [];
    for (var i = 0; i < ins.length; i++) {
      if (ins[i].getAttribute('data-ad-status') === 'filled') return ins[i];
    }
    return null;
  }
  function inView(box) {
    var r = box.getBoundingClientRect();
    if (!r.height || !r.width) return false;                       // 没填充时容器是 height:0，直接排除
    var vh = window.innerHeight || document.documentElement.clientHeight;
    var vw = window.innerWidth || document.documentElement.clientWidth;
    var top = Math.max(r.top, 0), bottom = Math.min(r.bottom, vh);
    var left = Math.max(r.left, 0), right = Math.min(r.right, vw);
    if (bottom <= top || right <= left) return false;
    return (bottom - top) * (right - left) >= r.width * r.height * 0.5;   // ≥50% 面积在视口里
  }
  // 曝光：填充 + 进视口，同一次浏览同一个位只记 1 次（滚动过去再回来不重复记）
  function checkImp(box) {
    var id = box.id;
    if (!id || impDone[id]) return;
    if (!filledIns(box) || !inView(box)) return;
    impDone[id] = 1;
    send('imp', id);
  }
  function scanAll() {
    boxes().forEach(function (b) {
      if (filledIns(b)) {
        if (b.id && !fillDone[b.id]) { fillDone[b.id] = 1; send('fill', b.id); }
        checkImp(b);
      }
    });
  }

  // 一次「新的页面浏览」：路径变了才记 pv，并把本次浏览的曝光去重表清空（同一页刷新/切走再回来算新的一次）
  function onNav() {
    var p = normPage(location.pathname);
    if (p === lastPath) return;
    lastPath = p; page = p; impDone = {};
    send('pv', '');
    // 视图切换是异步的（app.js 先 showView 再 render），给两拍再扫一遍：进页面时就已填充的位也能记上
    setTimeout(scanAll, 60);
    setTimeout(scanAll, 700);
  }

  function boot() {
    // SPA 的路由不走 hashchange：app.js 用 history.pushState/replaceState。包一层，原样返回结果。
    ['pushState', 'replaceState'].forEach(function (k) {
      var orig = history[k];
      if (typeof orig !== 'function') return;
      history[k] = function () {
        var r = orig.apply(this, arguments);
        try { onNav(); } catch (e) {}
        return r;
      };
    });
    window.addEventListener('popstate', function () { setTimeout(onNav, 0); });
    window.addEventListener('hashchange', function () { setTimeout(onNav, 0); });
    onNav();

    // 填充状态是异步来的（脚本还要等首次交互才加载）：MutationObserver 盯着 data-ad-status
    if (window.MutationObserver) {
      new MutationObserver(function (changes) {
        for (var i = 0; i < changes.length; i++) {
          var t = changes[i].target;
          if (changes[i].attributeName !== 'data-ad-status') continue;
          var box = t.closest ? t.closest('.adsense-unit, [data-dm-ads-unit]') : null;
          if (!box) continue;
          if (t.getAttribute('data-ad-status') === 'filled') {
            if (box.id && !fillDone[box.id]) { fillDone[box.id] = 1; send('fill', box.id); }
          }
          checkImp(box);
        }
      }).observe(document.documentElement, { attributes: true, subtree: true, attributeFilter: ['data-ad-status'] });
    }
    // 曝光靠视口：广告填进来会把容器从 height:0 撑开，IO 会在那时回调
    var seen = typeof WeakSet === 'function' ? new WeakSet() : null;
    if (window.IntersectionObserver) {
      io = new IntersectionObserver(function (entries) {
        entries.forEach(function (en) { if (en.isIntersecting) checkImp(en.target); });
      }, { threshold: [0, 0.5, 0.9] });
      var attach = function () {
        boxes().forEach(function (b) {
          if (seen && seen.has(b)) return;
          if (seen) seen.add(b);
          io.observe(b);
        });
      };
      attach();
      setTimeout(attach, 1200);      // 视图是懒挂载的，晚一点再补挂一轮
      setTimeout(attach, 4000);
    }
    // 兜底：滚动 / 切回标签页时补扫一次，IO 偶发漏报也能补上
    window.addEventListener('scroll', throttled(scanAll, 500), { passive: true });
    document.addEventListener('visibilitychange', function () { if (!document.hidden) scanAll(); });
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', function () { if (document.hidden) flush(); });
  }

  function throttled(fn, ms) {
    var t = 0;
    return function () {
      var now = Date.now();
      if (now - t < ms) return;
      t = now;
      fn();
    };
  }

  window.ZMAdStats = {
    // pushViewAds 每次真的往队列里塞了一条就调一次：req 记的是「请求了几次」，不是「填了几次」
    req: function (unit) { if (unit) send('req', unit); },
    fill: function (unit) { if (unit && !fillDone[unit]) { fillDone[unit] = 1; send('fill', unit); } },
    imp: function (unit) { if (unit && !impDone[unit]) { impDone[unit] = 1; send('imp', unit); } },
    page: function () { return page || normPage(location.pathname); },
    normPage: normPage,
    flush: flush
  };

  // 2026-12-23 首屏提速：原来 DOMContentLoaded 就 boot→onNav 60ms 后 scanAll 上报，和首屏列表接口 / 卡片图抢连接
  // （实测 1.2s 的 /api/adsense/track 就在首屏期）。晚到 load 之后 1.5s 再起步；统计口径不变，
  // scanAll 会补扫已填充/已进视口的位，fill/imp 不会漏记。
  var bootDelay = function () { setTimeout(boot, 1500); };
  if (document.readyState === 'complete') bootDelay();
  else window.addEventListener('load', bootDelay, { once: true });
})();
