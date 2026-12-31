// 造梦橱窗 - 前端逻辑
'use strict';

// ---------- 统一请求超时（2026-12-28）----------
// 弱网下 fetch 可能长时间挂起，页面就停在「加载中」不动、按钮一直转圈。这里给普通 /api 请求
// 统一加超时：15 秒没等到响应头就中断，按网络错误抛出（文案「网络有点慢，请重试」），
// 调用方原来的 catch 就能兜住；AI 生成与「找找」这类本来就要等半分钟以上的接口放宽到 60 秒。
// 不碰：带 signal 的调用（调用方自己管取消）、FormData/Blob/流式上传、keepalive 埋点、Request 对象、非 /api 地址。
(function () {
  const nativeFetch = window.fetch;
  if (typeof nativeFetch !== 'function' || window.__zmFetchTimeout) return;
  if (typeof AbortController === 'undefined') return;
  window.__zmFetchTimeout = true;
  const DEFAULT_MS = 15000;
  const SLOW_API = /^\/api\/(?:ai\/|find(?:\/|\?|$))/;   // 慢接口：AI 代写与找找
  window.fetch = function (input, init) {
    try {
      if (typeof input !== 'string' || input.indexOf('/api/') !== 0) return nativeFetch.call(this, input, init);
      init = init || {};
      if (init.signal || init.keepalive) return nativeFetch.call(this, input, init);
      const body = init.body;
      if (body != null && typeof body !== 'string') {
        if (typeof FormData !== 'undefined' && body instanceof FormData) return nativeFetch.call(this, input, init);
        if (typeof Blob !== 'undefined' && body instanceof Blob) return nativeFetch.call(this, input, init);
        if (typeof ReadableStream !== 'undefined' && body instanceof ReadableStream) return nativeFetch.call(this, input, init);
      }
      const ms = SLOW_API.test(input) ? 60000 : DEFAULT_MS;
      const ctrl = new AbortController();
      let timedOut = false;
      const timer = setTimeout(function () { timedOut = true; try { ctrl.abort(); } catch (_) {} }, ms);
      const opts = Object.assign({}, init, { signal: ctrl.signal });
      return nativeFetch.call(this, input, opts).then(function (res) {
        clearTimeout(timer);
        return res;
      }, function (err) {
        clearTimeout(timer);
        // 2026-12-28：断网导致的失败记一笔，恢复联网后据此决定要不要自动刷新把数据拉回来
        if (typeof navigator !== 'undefined' && navigator.onLine === false) window.__zmNetFailed = true;
        if (timedOut) throw new Error('网络有点慢，请重试');
        throw err;
      });
    } catch (e) {
      return nativeFetch.call(this, input, init);
    }
  };
})();

// ---------- 断网 / 恢复提示（2026-12-28）----------
// 之前全站没听 online/offline：断网时点什么都只弹一句失败，用户不知道是没网。
// 现在离线时顶部浮一条「当前离线，联网后自动刷新」；恢复联网后分两种：
//   · 这一轮离线期间有接口因断网失败过，且用户没在填写 / 没开弹窗 → 直接刷新把数据拉回来；
//   · 否则（页面数据本来是好的，或用户正打字 / 看着详情弹窗）只提示「网络已恢复 [刷新]」，不打断。
(function () {
  if (window.__zmNetStatus) return;
  window.__zmNetStatus = true;
  var el = null, hideTimer = null, wasOffline = false;
  function busy() {
    try {
      if (typeof zmUserBusy === 'function' && zmUserBusy()) return true;
      var ae = document.activeElement;
      if (ae && (/^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName) || ae.isContentEditable)) return true;
    } catch (e) { /* 判断不了按不忙处理 */ }
    return false;
  }
  function ensure() {
    if (el && el.parentNode) return el;
    if (!document.body) return null;
    el = document.createElement('div');
    el.id = 'netStrip';
    el.className = 'net-strip';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    el.addEventListener('click', function (e) {
      var t = e.target instanceof Element ? e.target.closest('.net-act') : null;
      if (t) location.reload();
    });
    document.body.appendChild(el);
    return el;
  }
  function show(html, cls, ms) {
    var n = ensure();
    if (!n) return;
    clearTimeout(hideTimer);
    n.className = 'net-strip' + (cls ? ' ' + cls : '');
    n.innerHTML = html;
    n.getBoundingClientRect();   // 强制回流，保证从隐藏态滑入的过渡能触发
    n.classList.add('show');
    if (ms) hideTimer = setTimeout(function () { n.classList.remove('show'); }, ms);
  }
  function down() { wasOffline = true; show('当前离线，联网后自动刷新', 'off', 0); }
  window.addEventListener('offline', down);
  window.addEventListener('online', function () {
    if (!wasOffline) {
      // 没见到 offline 事件（例如刚唤醒）：短暂提示后收起
      hideTimer = setTimeout(function () { if (el) el.classList.remove('show'); }, 1200);
      return;
    }
    wasOffline = false;
    if (window.__zmNetFailed && !busy()) {
      window.__zmNetFailed = false;
      show('网络已恢复，正在刷新…', 'ok', 0);
      setTimeout(function () { location.reload(); }, 350);
      return;
    }
    window.__zmNetFailed = false;
    show('网络已恢复<button type="button" class="net-act">刷新</button>', 'ok', 6000);
  });
  function boot() { if (navigator.onLine === false) down(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
})();

// ---------- 惰性分包加载器（2026-12-12）----------
// 背景：/app.js 是 12 个模块拼成的整包（2.0MB 源码 / 351KB gzip），可首页也要把
// 酒馆、投稿、成长三块（约 710KB 源码）一起下载解析，首屏一个都用不上。
// 这三块顶层只有函数/常量声明、没有立即执行语句，后置加载不会打乱初始化顺序；
// 要管的只有「谁先调用」——启动期那几个绑定调用挂到 on() 队列，深链路由用 need() 前置，
// 其余都是用户点了才走，那时候包基本已经预取回来了（见 init 末尾的 warm）。
// 版本号沿用主包 <script src="/app.js?v=..."> 的串：宁可多失效一次，也绝不吃旧包。
const ZMLazy = (function () {
  const done = {}, loading = {}, waiting = {}, bad = {};
  function ver() {
    const s = document.querySelector('script[src*="/app.js"]');
    const m = s && s.src.match(/[?&]v=([\w.-]+)/);
    return m ? m[1] : '1';
  }
  function load(name) {
    if (done[name]) return Promise.resolve();
    if (loading[name]) return loading[name];
    loading[name] = new Promise(function (resolve, reject) {
      const s = document.createElement('script');
      s.src = '/app-' + name + '.js?v=' + ver();
      // async=false：插入顺序就是执行顺序，三个包之间不抢先后，跟拼包时一致
      s.async = false;
      s.onload = function () {
        done[name] = true;
        const q = waiting[name] || [];
        waiting[name] = [];
        for (const fn of q) { try { fn(); } catch (e) { console.error('[ZMLazy] ' + name, e); } }
        resolve();
      };
      s.onerror = function () { loading[name] = null; bad[name] = true; reject(new Error('分包加载失败：' + name)); };
      document.head.appendChild(s);
    });
    return loading[name];
  }
  return {
    has: function (n) { return !!done[n]; },
    failed: function (n) { return !!bad[n]; },
    need: function (n) { return done[n] ? Promise.resolve() : load(n); },
    // on(包名, 窗口函数名)：包就绪后补跑。启动期那些同步绑定调用都改走这里，
    // 不能直接写 setupUploadForm()——那个标识符此刻还不存在，会直接 ReferenceError。
    on: function (n, fnName) {
      const run = function () { const f = window[fnName]; if (typeof f === 'function') f(); };
      if (done[n]) run(); else (waiting[n] = waiting[n] || []).push(run);
    },
    // call(包名, 窗口函数名, ...参数)：包没到就安静跳过，到了才真调。
    // 给 route() 里那些「无条件会走一遍、但只有对应视图才有意义」的同步调用用。
    call: function (n, fnName) {
      if (!done[n]) return false;
      const f = window[fnName];
      if (typeof f !== 'function') return false;
      f.apply(null, Array.prototype.slice.call(arguments, 2));
      return true;
    },
    // init 之后闲时预取：用户滑到酒馆/我的、点投稿时，包基本已经就位。
    // 2026-12-12：不能挂 window load——广告 iframe 会把 load 拖到 20 秒后，等于半分钟没预热。
    // 改成 DOMContentLoaded 后 0.8s 再等空闲（最多 4s），跟首屏图片错开一档又不看别人脸色。
    warm: function (names) {
      const go = function () {
        names.forEach(function (n) { if (!done[n]) load(n).catch(function () { /* 预取失败不影响首屏 */ }); });
      };
      const arm = function () {
        if (window.requestIdleCallback) window.requestIdleCallback(go, { timeout: 4000 });
        else setTimeout(go, 2000);
      };
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', function () { setTimeout(arm, 800); }, { once: true });
      } else setTimeout(arm, 800);
    }
  };
})();

// 2026-12-25：返佣作品的 Web 短链优先于产品主页。详情、投放候选与分享文案共用此口径，
// 避免用户从任何站内入口绕开返佣直连主页。
function isAffiliateUrl(url) {
  try {
    const host = new URL(String(url || '')).hostname.toLowerCase().replace(/\.$/, '');
    return host === 'cgref.cn' || host.endsWith('.cgref.cn');
  } catch { return false; }
}
function affiliateWebLinkOf(w) {
  if (!w) return '';
  const links = w.links && typeof w.links === 'object' ? w.links : {};
  const types = Array.isArray(w.types) && w.types.length ? w.types : (w.type ? [w.type] : []);
  const web = String(links.Web || (types.indexOf('Web') >= 0 ? w.link : '') || '').trim();
  return isAffiliateUrl(web) ? web : '';
}

// ---------- 详情分包（detail）在主包里的门面（2026-12-23）----------
// 背景：07-detail.js 已拆成惰性分包 frontend/app-detail.js（见 build.js 的 SPLIT），首页首屏
// 不再下载/解析详情弹窗那 100KB 源码。分包延后加载，包没到时主包（以及酒馆/投稿/成长分包）
// 里那些随时会调的详情函数必须先有落点，否则直接 ReferenceError。
// 做法：在这里放同名占位函数。JS 允许后加载的脚本用同名 function 声明顶替先前的全局函数绑定
// （const/let 不行，会 SyntaxError），所以分包一到，下面的占位就被真实实现整体替换掉，
// 后续调用直接进真实实现。包没到时的行为：入口类（openWork / 弹窗 / 补画）先按需拉包再调，
// 其余本来无事可做，空转即可（逐条见注释）。
// 共享状态不能两边各声明一份：auHomeReturn 的声明挪到本文件，07-detail 只读写；
// detailScrollMemo 留在分包里，主包读它的那一处（route）先判 ZMLazy.has('detail')。
let auHomeReturn = null;   // { path, id, y, sc }：详情竖排条跳作者主页时的往返滚动备忘（见 07-detail.js）

// 打开作品详情：分包没到先拉包，到了再调真实 openWork（返回值同样是 Promise）。
function openWork(id, push, opts) {
  if (ZMLazy.failed('detail')) return Promise.resolve();
  const args = arguments;
  return ZMLazy.need('detail').then(function () {
    return window.openWork.apply(null, args);
  }, function () { /* 拉包失败：这次点击静默放弃，不留未处理的 Promise 拒绝 */ });
}

// 表情浮层收起：只有详情 / 酒馆评论区会开浮层（实现在 07-detail）；包没到就不可能有浮层，空转。
function closeEmojiFloat() {}

// 详情预取缓存失效：点赞 / 换号后由 03-cards-ads 调（带 typeof 守卫）。包没到时预取还没开始，
// 没有缓存可失效；包到了以后调用直接进真实实现。
function invalidateWorkData(id) {}

// 新卡片纳入详情预取观察：包没到时观察器还没启动；分包一到，startWorkPrefetch 会 observeWorkCards(document)
// 把当时页面上已有的卡一次补挂，不会漏。
function observeWorkCards(container) {}

// 固定链接弹窗（卡片上的 [data-ow-slug] 按钮）：拉包后再弹。
function openWorkSlugModal(w) {
  ZMLazy.need('detail').then(function () { window.openWorkSlugModal(w); }, function () {});
}

// SEO 直出右栏的「AI 一句话点评」补画：拉包后再画（box 还在 DOM 里，晚一步无感）。
function paintAiTakeBox(box, w) {
  ZMLazy.need('detail').then(function () { window.paintAiTakeBox(box, w); }, function () {});
}

// ---------- 成长分包（grow）在主包里的门面（2026-12-29）----------
// 背景：10-grow.js 是惰性分包 frontend/app-grow.js（见 build.js 的 SPLIT），首屏要等 init 末尾
// 的 warm 闲时预热才下载。主包里的头栏菜单（02-auth）、首页/全站推荐委托（03-cards-ads）、
// 「我的」页（05-pages）、作者页（06-author-rank）、更多赚灯火（12-main）都可能先于分包绑定
// 或点击，直接调这些函数就 ReferenceError（12-24~12-28 线上 openStats / openRedeem /
// openGiftCode 三类报错；其中 /me 的 $('meGift').onclick = openGiftCode 在渲染取值时当场抛，
// 会打断 renderMePage 后半段绑定，比点击才炸更严重）。
// 做法同上面的详情分包门面：在主包先放同名占位 function（后加载的分包用同名 function 声明
// 顶替全局绑定），包没到时先按需拉包、到了再调真实实现；拉包失败静默放弃，不再抛错。
function openStats(mode) {
  if (ZMLazy.failed('grow')) return Promise.resolve();
  const args = arguments;
  return ZMLazy.need('grow').then(function () { return window.openStats.apply(null, args); }, function () {});
}
function openRedeem() {
  if (ZMLazy.failed('grow')) return undefined;
  const args = arguments;
  return ZMLazy.need('grow').then(function () { return window.openRedeem.apply(null, args); }, function () {});
}
function openGiftCode() {
  if (ZMLazy.failed('grow')) return undefined;
  const args = arguments;
  return ZMLazy.need('grow').then(function () { return window.openGiftCode.apply(null, args); }, function () {});
}
function openCheckinAdQr(mode) {
  if (ZMLazy.failed('grow')) return undefined;
  const args = arguments;
  return ZMLazy.need('grow').then(function () { return window.openCheckinAdQr.apply(null, args); }, function () {});
}
function openStarSync() {
  if (ZMLazy.failed('grow')) return Promise.resolve();
  const args = arguments;
  return ZMLazy.need('grow').then(function () { return window.openStarSync.apply(null, args); }, function () {});
}
function shareWorkDirect(id) {
  if (ZMLazy.failed('grow')) return Promise.resolve();
  const args = arguments;
  return ZMLazy.need('grow').then(function () { return window.shareWorkDirect.apply(null, args); }, function () {});
}

// Umami 自定义事件埋点（2026-12-18）：服务端账本只管作品位置/广告/外链点击，
// 搜索与注册投稿这类行为转成漏斗得靠 Umami；bot 闸后脚本异步注入，没加载就安静跳过。
function trackUmami(name, data) {
  try {
    // /umami-auto.js 提供带「脚本未就绪缓冲」的统一通道，保证首屏点击不漏
    if (typeof window.__zmUmamiTrack === 'function') window.__zmUmamiTrack(name, data);
    else if (window.umami && typeof window.umami.track === 'function') window.umami.track(name, data || {});
  } catch (e) { /* 统计失败不影响页面 */ }
}

// 业务成功事件（action_done）：由 /umami-auto.js 提供统一实现，脚本未就绪时安静跳过。
// 与全局点击委托的 ui_* 事件互补：ui_* 看「用户点了什么」，action_done 看「真的成了没有」。
function trackAction(action, extra) {
  try {
    if (typeof window.trackUmamiAction === 'function') window.trackUmamiAction(action, extra);
  } catch (e) { /* 统计失败不影响页面 */ }
}

// ---------- 历史回退滚动位置自愈（2026-12-21）----------
// 站长报：从首页（滚到某处）进一个短作者页 /u/xxx 再按返回，首页直接落到页底/错位。
// 根因：回首页时列表要重建（清空→骨架→数据到→分批露出→图片撑高），文档高度先塌后涨；
// 浏览器自带的 scroll restoration 在矮文档那一刻就把位置钳掉（或被 scroll anchoring 带偏），
// 等内容长回来也不再纠正。两种「返回」都中招：
//   1) SPA 后退（popstate → route()）：keepList=false 时 loadWorks() 重置列表；
//   2) 整页后退（back_forward，例如没带 data-nav 的入口整页跳走再返回）：Chrome 只按首页
//      SSR 的半截高度恢复一次。
// 做法：滚动停下时 + 任何 pushState 前 + pagehide 时，把当前页面（路径+查询串）的 scrollY
// 记进 sessionStorage；回到首页后自己盯帧把位置摁回离开时的值——等内容高度够了才写，
// 最多等 6 秒，用户一动手（滚轮/触摸/按键/点击）立刻让位。记录端在「程序自己在改滚动」的
// 窗口内静音，免得把 popstate 时被浏览器钳错的中间值写回记录，覆盖掉真正要用的那份。
(function () {
  const SK = 'zmScrollY:';
  const curPath = () => location.pathname + location.search;
  let ignoreUntil = 0;   // 这之前的 scroll 不算「用户滚到的位置」，不覆盖记录
  let restoring = null;  // 正在还原：{ alive }
  let flushTimer = 0, pendPath = '', pendY = 0;

  function saveY(y, path) {
    try {
      const v = Math.round(y);
      if (!isFinite(v) || v < 0) return;
      sessionStorage.setItem(SK + (path || curPath()), String(v));
    } catch (e) { /* 无痕/配额满就不记，绝不连累页面 */ }
  }
  function flushPending() {
    if (flushTimer) { clearTimeout(flushTimer); flushTimer = 0; }
    if (pendPath) { saveY(pendY, pendPath); pendPath = ''; }
  }
  // 记录：scroll 事件当下就锁定路径与位置，别等定时器到点再读 location（中途切了路由会记到别人头上）
  window.addEventListener('scroll', function () {
    if (restoring || Date.now() < ignoreUntil) return;
    const p = curPath();
    if (pendPath && pendPath !== p) flushPending();
    pendPath = p; pendY = window.scrollY || 0;
    if (!flushTimer) flushTimer = setTimeout(flushPending, 160);
  }, { passive: true });
  // 整页离开（含关标签）时 scroll 可能还没节流出去，补一次；bfcache 场景同样适用
  window.addEventListener('pagehide', function () {
    flushPending();
    if (!restoring) saveY(window.scrollY || 0);
  });
  // SPA 跳转前（pushState 调用时 location 还没变）：把「即将成为旧条目」的当前位置落盘，
  // 不依赖节流，点击后立刻跳走也不丢。弹窗锁滚时页面真实位置在 scrollLockY 上（window.scrollY 归 0/旧值）。
  (function wrapPushState() {
    const orig = history.pushState;
    if (typeof orig !== 'function' || orig.__zmScrollWrapped) return;
    const wrapped = function () {
      try {
        flushPending();
        const locked = (typeof scrollLockCount === 'number' && scrollLockCount > 0 && typeof scrollLockY === 'number');
        saveY(locked ? scrollLockY : (window.scrollY || 0), curPath());
      } catch (e) { /* 记不上也不能挡住跳转 */ }
      return orig.apply(this, arguments);
    };
    wrapped.__zmScrollWrapped = true;
    history.pushState = wrapped;
  })();

  // 还原：只在回到首页时出手（首页是列表异步重建的重灾区）；由 11-social 的 popstate 处理器和
  // 下面的整页 back_forward 入口调用。详情→作者主页那条链（auHomeReturn）与详情弹窗退回
  // （keepList + dmDetailFrom）都有自己的还原，调用方/本函数跳过不掺和。
  window.zmRestoreHomeScrollAfterBack = function () {
    if (location.pathname !== '/') return;
    if (auHomeReturn) return;
    let want = 0;
    try { want = parseInt(sessionStorage.getItem(SK + curPath()) || '', 10) || 0; } catch (e) {}
    if (!(want > 0)) return;
    if (restoring) restoring.alive = false;
    const st = { alive: true };
    restoring = st;
    const started = Date.now();
    let landedAt = 0, lastMax = -1, stableAt = Date.now();
    ignoreUntil = Math.max(ignoreUntil, started + 6200);
    function finish(user) {
      if (!st.alive) return;
      st.alive = false;
      if (restoring === st) restoring = null;
      // 用户自己动手：立即恢复记录端；程序收尾：留 300ms 让最后一次 scrollTo 的回声落地别写进记录
      ignoreUntil = user ? 0 : Date.now() + 300;
      window.removeEventListener('wheel', onUser, true);
      window.removeEventListener('touchstart', onUser, true);
      window.removeEventListener('pointerdown', onUser, true);
      window.removeEventListener('keydown', onUser, true);
    }
    function onUser() { finish(true); }
    window.addEventListener('wheel', onUser, { capture: true, passive: true });
    window.addEventListener('touchstart', onUser, { capture: true, passive: true });
    window.addEventListener('pointerdown', onUser, { capture: true, passive: true });
    window.addEventListener('keydown', onUser, true);
    (function tick() {
      if (!st.alive) return;
      if (location.pathname !== '/') return finish(false);   // 期间又切去别的路由，别乱滚
      const max = document.documentElement.scrollHeight - window.innerHeight;
      const now = Date.now();
      if (max !== lastMax) { lastMax = max; stableAt = now; }
      if (max >= want) {
        if (Math.abs((window.scrollY || 0) - want) > 1) window.scrollTo(0, want);
        if (!landedAt) landedAt = now;
        if (now - landedAt > 900) return finish(false);       // 落位后再盯 0.9s，防图片/广告加载再带偏
      } else {
        // 高度还不够（手机首页分批露出：reset 后只露前几行，其余 .dm-deferred 藏着，要滚到近底
        // 才放下一行——见 04-home stagedReveal）：先贴到当前可滚底部把放行链路带起来，
        // 每放一批高度就长一截，长够 want 再落位。桌面通常一帧就够。
        if (max > 0 && Math.abs((window.scrollY || 0) - max) > 1) window.scrollTo(0, max);
        // 手机首页 reset 后只露前 3 行，其余 .dm-deferred 由 04-home 的 stagedReveal 按 scroll 事件
        // 放行；我们已停在底、重复 scrollTo 同值不会再派发 scroll，这里直接催一下（高度长够就落位停手）
        if (typeof stagedRevealTick === 'function') { try { stagedRevealTick(); } catch (e) {} }
        // 列表真的变短（如内容变动/加载失败）：高度 2s 没动就认账，落点停在当前底部，别耗满 6s
        if (now - started > 6000 || (now - stableAt > 2000 && now - started > 1200)) return finish(false);
      }
      requestAnimationFrame(tick);
    })();
  };

  // 整页后退（back_forward）回首页：document 脚本就绪后拉起还原（首页此时 h 还是半截，等 JS 跑完）
  try {
    const ent = performance.getEntriesByType && performance.getEntriesByType('navigation')[0];
    if (ent && ent.type === 'back_forward') setTimeout(function () { window.zmRestoreHomeScrollAfterBack(); }, 0);
  } catch (e) { /* 老浏览器没有 navigation timing：不还原也不影响页面 */ }
})();

// ---------- 英文面：给 API 请求带语言标记（2026-12-14）----------
// 为什么要包装 fetch：前端所有作品接口都是裸 /api/xxx，服务端看不到语言（/en 前缀只在页面路由上，
// fetch 不会带）。不告诉服务端，英文站的列表就会把中文作品一起吐出来。
// 做法：同源 /api/ 请求在英文模式下补一个 x-zm-lang: en 头，服务端 publicWorks 据此只返回
// 已补英文简介的作品、详情接口切英文字段。中文模式一个字节都不加，老访客完全无感。
// 判断语言双保险：地址栏 /en 前缀（爬虫/直开）或 ZMI18n 当前语言（点胶囊无刷新切换）。
// 只包装一次，放在最顶层，覆盖后面所有模块的 fetch。
(function wrapFetchForLang() {
  const orig = window.fetch;
  if (typeof orig !== 'function' || window.__zmFetchLangWrapped) return;
  window.__zmFetchLangWrapped = true;
  window.fetch = function (input, init) {
    try {
      const url = typeof input === 'string' ? input : (input && input.url) || '';
      const isApi = /^\/api\//.test(url);
      const en = (/^\/en(\/|$)/.test(location.pathname)) || !!(window.ZMI18n && window.ZMI18n.isEn && window.ZMI18n.isEn());
      if (isApi && en) {
        init = init || {};
        const h = new Headers(init.headers || {});
        h.set('x-zm-lang', 'en');
        init = Object.assign({}, init, { headers: h });
      }
    } catch { /* 包装失败就按原样发，绝不让语言标记挡住请求 */ }
    return orig.apply(this, arguments.length ? [input, init] : [input]);
  };
})();

// 2026-12-12 拆包：route() 无条件拿它判断「是不是从帖子页退出来的」，
// 而它原来住在 09-bar 分包里 → 首页一切路由都 barPostActive is not defined。
// 它只读一个 body class，没有别的依赖，挪回主包最省事；09 那边删掉同名定义。
function barPostActive() { return document.body.classList.contains('on-bar-post'); }

// ---------- 客户端形态上报 ----------
// 后台要看「最后活跃的端」，但服务端从 UA 只能分出微信内/手机/平板/电脑：
// 装到桌面的 PWA 用的是同一个浏览器 UA，display-mode 只有在页面里才知道。
// 安卓 APP 也一样：Capacitor 套壳加载线上站，WebView 的 UA 跟普通安卓浏览器没区别，
// 只有页面里能摸到原生桥 window.Capacitor，所以两者都靠 cookie 自报。
// 做法：落一个 dm_cli 的 cookie（一年），普通浏览器打开时顺手清掉。
// 用 cookie 而不是请求头，是因为它跟着每一个请求自动走 —— fetch / sendBeacon / XHR / 图片都不用管。
(function () {
  try {
    const cap = window.Capacitor;
    // Capacitor 版本不同桥上的方法名不同：3+ 是 isNativePlatform()/getPlatform()，老版只有 platform
    const isApp = !!(cap && ((typeof cap.isNativePlatform === 'function' && cap.isNativePlatform())
      || (typeof cap.getPlatform === 'function' && cap.getPlatform() !== 'web')
      || (cap.platform && cap.platform !== 'web')));
    const standalone = (window.matchMedia && (window.matchMedia('(display-mode: standalone)').matches
      || window.matchMedia('(display-mode: minimal-ui)').matches)) || window.navigator.standalone === true;
    const has = document.cookie.indexOf('dm_cli=') !== -1;
    // 2026-12-20 安卓 APP 优先于 PWA：先认原生桥，再认桌面图标；值不对就重写，别被旧 pwa 标记占着
    const want = isApp ? 'app' : (standalone ? 'pwa' : '');
    if (want) {
      if (document.cookie.indexOf('dm_cli=' + want) === -1) {
        document.cookie = 'dm_cli=' + want + '; path=/; max-age=31536000; SameSite=Lax';
      }
    }
    // 浏览器里打开 → 之前装的 APP / PWA 标记要清掉，否则卸载后还会一直被算成 APP / PWA
    else if (has) document.cookie = 'dm_cli=; path=/; max-age=0; SameSite=Lax';
    // 2026-12-23 站长：全端手机（微信 / QQ / 手机浏览器 / 安卓 APP / iOS PWA）统一口径——
    // nginx 已不再认一年期 zm_view=pc，手机进 / 一律自动进极简版，点完整网页版只这一次 /?full=1。
    // 这里兜底清掉旧版本残留的 pc cookie；只有手机在首页且不是显式 ?full=1 才当场回极简版，
    // 深链（/w/xxx 等）不打断，桌面端不动。
    if (/(?:^|;\s*)zm_view=pc(?:;|$)/.test(document.cookie)) {
      document.cookie = 'zm_view=lite; path=/; max-age=31536000; SameSite=Lax';
      const _mUa = /Mobile|Android|iPhone|iPod|HarmonyOS|MIUI|Windows Phone|IEMobile|Opera Mini|BlackBerry/i.test(navigator.userAgent || '');
      if (_mUa && (location.pathname === '/' || location.pathname === '/index.html')
        && !/(?:^|[?&])full=1(?:&|$)/.test(location.search)) location.replace('/lite');
    }
  } catch { /* 拿不到就退回按 UA 判断，不影响页面 */ }
})();

// 是否已经在「装到桌面的 PWA / 原生 APP」里运行（2026-12-22）：装到桌面入口据此自隐，
// 别在已经是 APP/PWA 的环境里还引导用户再装一遍。信号与上面 dm_cli 上报同源：
// 优先读 dm_cli=app/pwa（01-core 每页同步落好），再认原生桥 / display-mode 兜底
// ——隐私模式清掉 cookie 时仍能正确判断。
function zmInstalledClient() {
  try {
    const m = document.cookie.match(/(?:^|;\s*)dm_cli=([^;]*)/);
    if (m && (m[1] === 'app' || m[1] === 'pwa')) return true;
  } catch { /* cookie 被禁就走下面的信号 */ }
  try {
    const cap = window.Capacitor;
    if (cap && ((typeof cap.isNativePlatform === 'function' && cap.isNativePlatform())
      || (typeof cap.getPlatform === 'function' && cap.getPlatform() !== 'web')
      || (cap.platform && cap.platform !== 'web'))) return true;
  } catch { /* 拿不到桥就走下面的信号 */ }
  return !!(window.matchMedia && (window.matchMedia('(display-mode: standalone)').matches
    || window.matchMedia('(display-mode: minimal-ui)').matches)) || window.navigator.standalone === true;
}

// 站点图标（统一在 /icons.js 里定义）：取不到就返回空串，不影响页面其他内容
const ic = (name, size) => (window.Icons ? Icons.icon(name, size) : '');

// ---------- 英文面 /en 前缀：逻辑路径与地址栏路径的换算（2026-12-04）----------
// 为什么要这一层：站点 50+ 路由、100+ 处 location.pathname 判断全是按「/w/:id」这种逻辑路径
// 写的。英文面地址栏是 /en/w/:id，如果让每处都自己剥前缀，漏一处就错一个页面。
// 约定：所有「判断当前是什么页」的地方用 zmPath()（永远返回逻辑路径）；
// 只有真正往地址栏写地址时才用 zmUrl()（英文面把逻辑路径补全 /en 前缀）。
// 服务端已在入口剥前缀（server.js 的 isEnPath），两端口径一致。
function zmIsEnPath() { return /^\/en(\/|$)/.test(location.pathname); }
// 2026-12-11 /mobile 移动端入口：服务端给的是和首页同一份 HTML，这里把逻辑路径归一到 '/'，
// 于是 route()、导航高亮、详情/榜单判断全都不用改第二遍。进站后 pushState 写的是正常路径，
// 前缀自然脱落——/mobile 只是入口，不是第二套站（两套路由的维护债站长不背）。
function zmPathOf(p) {
  if (/^\/mobile(\/|$)/.test(p)) p = p.replace(/^\/mobile/, '') || '/';
  return /^\/en(\/|$)/.test(p) ? (p.replace(/^\/en/, '') || '/') : p;
}
function zmPath() { return zmPathOf(location.pathname); }
// 逛逛页（2026-12-24 重设计）：暂用 /find，旧 /discover 暂原样保留（是否 301/下线等站长定新链接后再动）
function zmIsFindPath(p) { p = p == null ? zmPath() : p; return p === '/find' || p === '/discover'; }
function zmUrl(path) {
  if (!zmIsEnPath()) return path;
  // 已经是 /en 开头、或站外/资源地址就原样返回，别重复加前缀
  if (/^\/en(\/|$)/.test(path) || !path.startsWith('/')) return path;
  return '/en' + path;
}
// 作品的对外地址（2026-12-10）：设了固定链接就用 slug，没设还是 /w/<id>。
// 地址栏、复制链接、分享卡统一走这里——各处自己拼 '/w/' + id 的话，作者花钱买的好看链接等于白买。
function workPath(w) { return '/w/' + encodeURIComponent((w && (w.slug || w.id)) || ''); }

// ---------- 作品形态判定（2026-12-13 从 10-grow.js 搬来）----------
// 纯字符串匹配、零依赖，但有两处主包要先用到：我的主页作品卡的「小程序详情页」按钮（03-cards-ads）。
// 10-grow 在分包里，主包先渲染时那个函数还不存在，作者冷启动直开 /u/<id> 会整卡渲染失败
// （2026-12-13 本地自测踩到：ReferenceError: workFormFit is not defined，卡片直接不画）。
const MOBILE_FORM_RE = /小程序|android|安卓|ios|iphone|ipad|^app$|\bapp\b|移动端|手机/i;
const DESKTOP_FORM_RE = /web|网页|网站|macos|windows|linux|桌面|浏览器插件|浏览器扩展|api|机器人|智能体/i;
// 形态 → 客群在哪一端：{ family: 'mini'|'web'|'both', types: [...] }，没形态或不认识返回 null（不出建议）
function workFormFit(w) {
  const types = (w && (Array.isArray(w.types) && w.types.length ? w.types : (w.type ? [w.type] : []))) || [];
  const list = types.map(t => String(t || '').trim()).filter(Boolean);
  if (!list.length) return null;
  const mobile = list.filter(t => MOBILE_FORM_RE.test(t));
  const desktop = list.filter(t => DESKTOP_FORM_RE.test(t));
  if (!mobile.length && !desktop.length) return null;
  const family = mobile.length && desktop.length ? 'both' : (mobile.length ? 'mini' : 'web');
  return { family, types: list };
}

// ---------- 英文模式的海外优先推荐（2026-12-03）----------
// 站长口径：切到英文后，首页精选与发现页优先给海外作品（纯英文站 / 中外文切换站，
// 后台勾的 overseas 标记），让海外访客第一眼看到的是自己用得上的东西。
// 三条硬约束：
//  1) 只调整顺序、不藏着别的作品——「优先」不是「只显示」，中文作品仍在后面照常露出；
//  2) 只在英文模式生效，中文模式原样返回，老访客的排序一点不变；
//  3) 稳定排序：海外作品之间保持服务端给的原顺序（精选当天的洗牌位、发现页的热度位），
//     不二次打乱，否则运营在后台调的精选权重就白费了。
const isEnLang = () => !!(window.ZMI18n && window.ZMI18n.isEn && window.ZMI18n.isEn());
function preferOverseas(list) {
  if (!isEnLang() || !Array.isArray(list) || !list.length) return list;
  const head = [], tail = [];
  for (const w of list) (w && w.overseas === true ? head : tail).push(w);
  return head.concat(tail);
}

// ---------- 全局启动动画第二段（2026-12-01）----------
// 静态 boot-splash 在 index.html 里先把白屏挡住；app.js 到货后这里接手：
// 建一层 app-splash 淡入撤掉静态屏，播约 1.5s 再自毁。SPA 切页不会重播——
// 模块级 splashDone 管本页，sessionStorage 管同标签页的刷新/回退，两层闸都要。
// 品牌图 URL 与 index.html 的 <img class="mark"> 逐字同步，换图只改这两处。
// 2026-12-02：原外链 CDN 鉴权串过期返回 403，改用站长提供的本地图，外链以后也会再过期，本地才稳。
const SPLASH_MARK_URL = '/splash-emblem-dawn.jpg';
let splashDone = false;
(function startAppSplash() {
  if (splashDone) return;
  const boot = document.getElementById('boot-splash');
  // 2026-12-08：直达 /w/:id 时服务端正文已经画好，再盖一层 1.5s 闪屏，撤场时主图宽高比一变就抖。
  // index.html 的内联脚本已把 data-page=work 标成 splash-seen，这里同步跳过动态闪屏。
  if (document.documentElement.getAttribute('data-page') === 'work') {
    splashDone = true;
    if (boot) boot.remove();
    return;
  }
  const seen = (() => { try { return sessionStorage.getItem('dm_splash_done') === '1'; } catch { return false; } })();
  if (seen) {
    splashDone = true;
    if (boot) boot.remove();
    return;
  }
  splashDone = true;
  try { sessionStorage.setItem('dm_splash_done', '1'); } catch { /* 隐私模式下不落盘，本页仍只播一次 */ }

  const el = document.createElement('div');
  el.className = 'app-splash';
  el.style.pointerEvents = 'none';   // 2026-12-17 性能/点击修复：JS 兜底，旧缓存 CSS 下也不拦点击
  el.setAttribute('role', 'status');
  el.setAttribute('aria-label', '造梦橱窗加载中');
  el.innerHTML =
    '<div class="splash-mark-wrap"><img class="app-splash-mark" src="' + SPLASH_MARK_URL + '" alt="" draggable="false" /></div>' +
    '<div class="app-splash-name">造梦橱窗</div>' +
    '<div class="app-splash-bar"><span></span></div>' +
    '<div class="app-splash-tip">正在点亮灯火</div>';
  const img = el.querySelector('.app-splash-mark');
  if (img) img.onerror = () => { img.hidden = true; };  // 外链图挂了就露底下的 CSS 天灯，不显示破图
  document.body.appendChild(el);

  // 动态屏与静态屏视觉一致，动态层已进 DOM 后立刻撤静态层；不再多盖 500ms 过渡。
  if (boot) boot.remove();

  const phases = ['正在点亮灯火', '整理你的橱窗', '唤醒提灯人', '马上就好'];
  const tip = el.querySelector('.app-splash-tip');
  let step = 0;
  const tick = setInterval(() => {
    step += 1;
    if (tip) tip.textContent = phases[step % phases.length];
  }, 480);
  // 减弱动效的用户不折腾 1.5s，但语义态（加载完就撤）照旧。
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  // 2026-12-17 性能/点击修复：原来固定播满 1.5 秒，期间整屏盖着——新会话在 4G 下实测首屏好几秒里
  // 点什么都落在 .app-splash 上、页面毫无反应。现在两层启动屏 pointer-events:none（不拦点击，见
  // index.html / style.css），用户一有交互（点/滚/按键）也立刻退场，不再白等。
  let splashOut = false;
  const dismiss = () => {
    if (splashOut) return;
    splashOut = true;
    clearTimeout(autoTimer);
    ['pointerdown', 'keydown', 'wheel', 'touchmove'].forEach(ev => window.removeEventListener(ev, dismiss, true));
    clearInterval(tick);
    el.classList.add('is-leaving');
    setTimeout(() => el.remove(), reduce ? 0 : 450);
  };
  // 2026-12-23 站长反馈「前面的 loading 有点长」：实测首访冷缓存下启动屏要盖约 3~4 秒
  // （等 app.js 下载执行 + 固定 1.5s + 0.6s 淡出）。固定停留从 1.5s 压到 0.5s、
  // 淡出移除 600→450ms（与 CSS .45s 对齐），总时长省约 1.15s；真实内容等待改由页内点灯动画承接。
  const autoTimer = setTimeout(dismiss, reduce ? 250 : 500);
  ['pointerdown', 'keydown', 'wheel', 'touchmove'].forEach(ev => window.addEventListener(ev, dismiss, { capture: true, passive: true }));
})();

// ---------- 非首屏脚本按需加载 ----------
// 分享卡、短信滑块、投稿二维码体检、PWA 安装二维码只在具体交互里用到，
// 没必要跟着 app.js 在每个页面首屏同步下载。promise 缓存保证同页只插一次 <script>。
// 解析失败也 resolve(false)，调用方各走自己的兜底文案，不制造未捕获 rejection。
const lazyScripts = Object.create(null);
function ensureScript(src, globalName) {
  if (window[globalName]) return Promise.resolve(true);
  if (lazyScripts[src]) return lazyScripts[src];
  lazyScripts[src] = new Promise(resolve => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = () => resolve(!!window[globalName]);
    s.onerror = () => resolve(false);
    document.head.appendChild(s);
  });
  return lazyScripts[src];
}

// 三处「生成分享卡片」入口共用：等脚本真正加载完再开，避免刚改成就点、脚本还没到。
function openShareCard(w) {
  if (!w) return;
  // 2026-11-30：弹窗 DOM 改成 template 按需克隆后，sharecard.js 里用的是原生 getElementById，
  // 它不会像本文件的 $() 那样把模板挂进文档。不先在这里把分享卡片弹窗克隆出来，
  // ShareCard.open 的 showModal(null)/canvas 空引用会静默失败，表现就是「点分享没反应」。
  $('shareModal');
  ensureScript('/sharecard.js', 'ShareCard').then(ok => {
    if (ok && window.ShareCard) window.ShareCard.open(w);
    else showToast('分享卡片没加载出来，请刷新页面重试', undefined, 'err');
  });
}

// 图片地址：本站上传的图走 /t/<宽>/<文件名>（服务端按需转 webp 并缓存），
// 站外图片（广告位、外链封面）原样返回。卡片只给 400 档，详情页才给 1200。
// 注意（2026-11-14 记录，未改）：存量数据的 thumb 存的是本站绝对地址
// （https://本站域名/uploads/x.jpg），indexOf('/uploads/') !== 0 会直接原样返回 ——
// 也就是全站其实一直没走缩图、都在直出原图。要切回缩图得先确认两件事再动：
// ① 线上 /t/ 对 jpg/png/webp 各档都稳；② 数据里把绝对地址归一成 /uploads/…（或这里先剥域名）。
function imgUrl(u, width) {
  // width 只能取服务端支持的档位（server.js THUMB_SIZES：400/800/1200/1600），
  // 传别的档位 /t/ 路由会 404 —— 期刊架用 200/120 裂过一回（2026-11-15）。
  u = String(u || '');
  if (u.indexOf('/uploads/') !== 0) return u;
  return '/t/' + width + '/' + u.slice('/uploads/'.length);
}
// 详情大图兜底（2026-12-22）：/t/1200/ 首次生成偶发 200 但 0 字节空壳，SW cacheFirst 会把空壳缓存住，
// 大图就裂、刷新才好。统一走这里：加载失败自动退回原图 /uploads/…（静态文件不经缩图链路，稳）。
// 只在失败时回退一次，回退图再失败不处理，避免死循环。
function setDetailImgSrc(img, u) {
  if (!img) return;
  u = String(u || '');
  img.onerror = function () {
    this.onerror = null;
    const fallback = u.indexOf('/uploads/') === 0 ? u : '';
    if (fallback && this.src !== new URL(fallback, location.href).href) this.src = fallback;
  };
  img.src = imgUrl(u, 1200);
}
// 响应式候选：手机 45vw / 平板 30vw / 桌面 260px 左右
function imgSet(u) {
  return `${imgUrl(u, 400)} 400w, ${imgUrl(u, 800)} 800w`;
}

// GitHub 优质原创作者勋章：star 达标 + 归属已验证 → 服务端提报，站长在后台「用户 → 标签」里确认后才有
// （见 server.js 的 applyGithubBadge 与 /api/admin/users/tags）。卡片 / 列表空间小，只挂一个金色小奖章；详情页和作者主页用文字胶囊（.author-tag.gh）。
const GH_BADGE_TAG = 'GitHub 优质原创作者';
const GH_MEDAL =
  '<svg viewBox="0 0 20 20" aria-hidden="true">' +
  '<circle cx="10" cy="9" r="6.2" fill="#e2a63c"/>' +
  '<path d="M10 5.2l1.15 2.33 2.57.37-1.86 1.81.44 2.56L10 11.06 7.7 12.27l.44-2.56-1.86-1.81 2.57-.37z" fill="#fff"/>' +
  '<path d="M7.1 14.2l-1.05 3.5 3.95-1.75 3.95 1.75-1.05-3.5" fill="#c8881d"/>' +
  '</svg>';
const hasGhBadge = tags => Array.isArray(tags) && tags.includes(GH_BADGE_TAG);
const ghMedalHtml = tags => (hasGhBadge(tags) ? `<i class="gh-medal" title="${GH_BADGE_TAG}">${GH_MEDAL}</i>` : '');

// 企业认证（2026-11-17）：站长人工核验营业执照后在后台贴的资质标签（CERT_TAG，不进标签库）。
// 服务端存 u.cert = { subject, at }，作品载荷带 authorCert、作者接口带 cert。
// 展示：详情弹窗 / 作者主页用蓝V胶囊（.author-tag.cert，盾形对勾 + 文字）；
// 卡片 / 列表空间小，缩成无字小盾章（.cert-mini）。悬停显示认证主体与时间，点击不出弹层。
const CERT_TAG = '企业认证';
const CERT_SHIELD_PILL =
  '<svg class="cert-shield" viewBox="0 0 16 16" aria-hidden="true">' +
  '<path d="M8 1l2 2h3v3l2 2-2 2v3h-3l-2 2-2-2H3v-3L1 8l2-2V3h3l2-2z" fill="#fff"/>' +
  '<path d="M5.2 8.2l2 2 3.6-4" stroke="#185FA5" stroke-width="1.8" fill="none" stroke-linecap="round" stroke-linejoin="round"/>' +
  '</svg>';
const CERT_SHIELD_MINI =
  '<svg viewBox="0 0 16 16" aria-hidden="true">' +
  '<path d="M8 1l2 2h3v3l2 2-2 2v3h-3l-2 2-2-2H3v-3L1 8l2-2V3h3l2-2z" fill="#185FA5"/>' +
  '<path d="M5.2 8.2l2 2 3.6-4" stroke="#fff" stroke-width="1.8" fill="none" stroke-linecap="round" stroke-linejoin="round"/>' +
  '</svg>';
function certTip(cert) {
  return cert && cert.subject
    ? `企业认证 · 已核验主体：${cert.subject}${cert.at ? '（' + String(cert.at).slice(0, 10) + ' 核验）' : ''}`
    : '企业认证 · 已核验';
}
const certPillHtml = (cert) => `<i class="author-tag cert" title="${escapeHtml(certTip(cert))}">${CERT_SHIELD_PILL}${escapeHtml(CERT_TAG)}</i>`;
const certMiniHtml = (cert) => (cert && cert.subject ? `<i class="cert-mini" title="${escapeHtml(certTip(cert))}">${CERT_SHIELD_MINI}</i>` : '');

// 荣誉标签圆章（2026-11-17）：标签从长胶囊改成小圆章，文字全部收进悬停提示（title + aria-label），
// 章面只留一枚图案。不同类型的认证配不同图案（data-ti 供 CSS 换图标），认不出的回落金星章。
// 按关键词认，不按全等：后台贴的老标签是「github优质原创作者」这种小写写法，全等匹配会漏。
const tagBadgeKind = (t) => /github/i.test(t) ? 'gh'
  : /体验官/.test(t) ? 'thumb'
  : /奖|赛|冠军|榜|第[\d一二三四五六七八九十]+名/.test(t) ? 'cup'
  : /元老|创始/.test(t) ? 'crown'
  : 'star';
const tagBadgeHtml = (t) => {
  const kind = tagBadgeKind(t);
  return `<i class="author-tag${kind === 'gh' ? ' gh' : ''}" data-ti="${kind}" aria-label="${escapeHtml(t)}" title="${escapeHtml(t)}">${escapeHtml(t)}</i>`;
};

let CATEGORIES = ['全部'];
let SCENES = [];   // 13 场景（居家生活/职场办公/求职应聘…）：{ key, name, desc, count }，来自 /api/scene-meta，只含已配置且有作品的
let typeCounts = {}, catCounts = {}, totalWorks = 0; let osCounts = { open: 0, closed: 0 }; // 筛选下拉选项的计数
let TYPES = ['全部', 'Web', 'iOS', 'Android', 'macOS', 'Windows', 'Linux', '小程序', '浏览器插件', '机器人', 'API'];
let renderCatPickerFn = null; // 投稿表单的分类胶囊渲染（loadCategories 后刷新）
const MAX_CATS = 3;           // 应用分类最多可选个数

// ---------- 排序记忆（dm_sort） ----------
// 用户亲手点过「随便逛逛 / 最新 / 最热」，就记在本机，下次打开首页还是这个排序；
// 口径跟卡片/列表（dm_view）、每行 3/4 列（dm_cols）一致：记浏览器，换设备不跟随。
// 只记「亲手点的」——搜索 / 筛选 / 收藏 / 投稿完成后程序自动切到「最新」（wanderBreakoutLatest、
// 投稿成功跳列表）属于一次性跳转，不写这条记忆，否则用户只是搜过一次，习惯就被永久改掉了。
const SORT_KEY = 'dm_sort';
const SORT_VALUES = ['wander', 'latest', 'hot'];
function readSavedSort() {
  try {
    const v = localStorage.getItem(SORT_KEY);
    return SORT_VALUES.includes(v) ? v : 'wander';   // 没记过 / 记的值不认识 → 默认随便逛逛
  } catch { return 'wander'; }                        // 隐私模式读不到 localStorage：回默认
}
function saveSort(v) {
  if (!SORT_VALUES.includes(v)) return;               // 只认这三个值，别的写进来一律忽略
  try { localStorage.setItem(SORT_KEY, v); } catch { /* 隐私模式存不了，本次会话内照样生效 */ }
}
// PC 排序按钮的点亮态跟着 state.sort：index.html 里不写死 active（写死「随便逛逛」的话，
// 记着最新/最热的用户会先看到错的按钮亮一下），首屏由下面的 try 立刻点亮
function syncSortToggle() {
  document.querySelectorAll('#sortToggle .st-btn').forEach(b =>
    b.classList.toggle('active', b.dataset.sort === state.sort));
  // 2026-12-09：排序切换时同步首页「随便逛逛」上方标签条的显隐（标签条实现在 11-social 段）。
  // 首屏这次调用(文件顶部早于 11-social 的 const)会让函数内部异步段延后跑，届时声明已就绪；
  // 用 typeof 守卫 + try 兜底，首屏 DOM 未就绪时静默跳过，绝不影响首屏点亮。
  try { if (typeof syncHomeWtagStrip === 'function') syncHomeWtagStrip(); } catch { /* 忽略 */ }
}

// ---------- 筛选条件记忆（dm_filters，由「记住我的选择」开关控制） ----------
// 形态 / 场景 / 分类 / 开源 / 时间：只有用户勾选了筛选行的「记住我的选择」才落盘，
// 没勾就是「这一次看看」，刷新回到全部。开关自身也记本机（dm_filters_remember），
// 勾过下次打开还是勾着；取消勾选会删掉已存的筛选，下次打开就是干净的「全部」。
// 搜索时程序自动复位筛选永远不写这条记忆，跟开关无关。
const FILTERS_KEY = 'dm_filters';
const REMEMBER_KEY = 'dm_filters_remember';
const FILTER_KEYS = ['type', 'scene', 'category', 'openSource', 'range', 'payment'];
function readRemember() {
  try { return localStorage.getItem(REMEMBER_KEY) === '1'; } catch { return false; }  // 默认不勾
}
// 2026-12-22：「下拉自动加载」开关（首页「加载更多」与发现页「再看 N 件」右侧共用）。
// 默认关——11-19 站长定过默认手动续页，保住底部 home-bottom 广告位和页脚曝光；
// 用户主动点开才自动加载，状态记本机，两处按钮实时同步。
const AUTO_MORE_KEY = 'dm_auto_more';
function zmAutoMoreOn() {
  try { return localStorage.getItem(AUTO_MORE_KEY) === '1'; } catch { return false; }
}
// 2026-12-29：「下拉自动加载」常驻悬浮关闭入口。
// 开关原本只在列表底部「加载更多」旁：开启后一滚到底就自动续页，新卡片把按钮行
// 不断往下推，用户越想点关闭越追不上（「一开就关不掉」）。开启时左下角常驻一枚
// 小胶囊，点一下即关；关闭后自动隐去，不遮挡内容，也不占右下角悬浮球的位置。
let zmAutoMoreFloat = null;
function zmSyncAutoMoreFloat() {
  const on = zmAutoMoreOn();
  if (on && !zmAutoMoreFloat) {
    zmAutoMoreFloat = document.createElement('button');
    zmAutoMoreFloat.type = 'button';
    zmAutoMoreFloat.id = 'zmAutoMoreFloat';
    zmAutoMoreFloat.className = 'auto-more-float';
    zmAutoMoreFloat.setAttribute('aria-label', '关闭下拉自动加载');
    zmAutoMoreFloat.title = '点击关闭下拉自动加载';
    // 文本节点单独放「下拉自动加载：开」，命中 i18n.js 既有翻译规则，英文模式同步生效
    zmAutoMoreFloat.innerHTML = '<span class="amf-dot" aria-hidden="true"></span>'
      + '<span class="amf-text">下拉自动加载：开</span>'
      + '<span class="amf-close" aria-hidden="true">×</span>';
    zmAutoMoreFloat.addEventListener('click', () => {
      zmSetAutoMore(false);
      showToast('已关闭下拉自动加载', 2000, 'ok');
    });
    (document.body || document.documentElement).appendChild(zmAutoMoreFloat);
  }
  if (zmAutoMoreFloat) {
    zmAutoMoreFloat.hidden = !on;
    zmAutoMoreFloat.classList.toggle('is-on', on);
    zmAutoMoreFloat.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
}
function zmSetAutoMore(on) {
  const next = !!on;
  try { localStorage.setItem(AUTO_MORE_KEY, next ? '1' : '0'); } catch {}
  // 2026-12-31：由「下拉自动加载：开/关」按钮改为 checkbox 胶囊，与「记住我的选择」口径一致
  document.querySelectorAll('.auto-more-check').forEach(label => {
    const box = label.querySelector('input[type="checkbox"]');
    if (box) box.checked = next;
    label.classList.toggle('is-on', next);
  });
  zmSyncAutoMoreFloat();
  // 2026-12-23：打开开关时通知列表（已在底部就地续页，不用用户再滚一下才动）
  try { document.dispatchEvent(new CustomEvent('zm-auto-more-change', { detail: { on: next } })); } catch {}
}
function zmBindAutoMore(label) {
  if (!label) return;
  const box = label.querySelector('input[type="checkbox"]');
  if (box) {
    box.addEventListener('change', () => {
      const next = !!box.checked;
      zmSetAutoMore(next);
      if (next) showToast('已开启下拉自动加载，左下角可随时关闭', 3200, 'ok');
    });
  }
  zmSetAutoMore(zmAutoMoreOn());
}
function zmNearBottom(px) {
  const d = document.documentElement;
  return (d.scrollHeight - (window.scrollY + (window.innerHeight || 800))) <= (px || 240);
}
function readSavedFilters() {
  const out = {};
  if (!readRemember()) return out;   // 开关没勾：不理旧记忆（用户可能刚取消勾选）
  try {
    const saved = JSON.parse(localStorage.getItem(FILTERS_KEY) || 'null');
    if (saved && typeof saved === 'object') {
      FILTER_KEYS.forEach(k => {
        const v = saved[k];
        // 分类/场景是后台下发的，初始化时还没加载完，没法按选项白名单校验；
        // 这里挡住非字符串和超长脏值，显示时一律走 escapeHtml。
        if (typeof v !== 'string' || !v.length || v.length > 30) return;
        // 静态档位按白名单校验，别让手改的脏值把手机 tab 显示成「undefined」
        if (k === 'type' && !TYPES.includes(v)) return;
        if (k === 'openSource' && !['全部', '开源', '闭源'].includes(v)) return;
        if (k === 'range' && !['全部', '近3天', '近7天', '近30天'].includes(v)) return;
        if (k === 'payment' && !['全部', '免费', '部分免费', '付费'].includes(v)) return;
        out[k] = v;
      });
    }
  } catch { /* 隐私模式 / 老版本脏数据：按没记过处理 */ }
  return out;
}
const SAVED_FILTERS = readSavedFilters();
function saveFilters() {
  if (!state.rememberFilters) return;   // 没勾「记住我的选择」：本次筛选只在当前会话生效
  const cur = {};
  FILTER_KEYS.forEach(k => { cur[k] = state[k]; });
  try { localStorage.setItem(FILTERS_KEY, JSON.stringify(cur)); } catch { /* 存不了不影响本次会话 */ }
  // 筛选只在「最新/最热」下生效，随便逛逛不认筛选；点筛选时已 breakout 到最新，
  // 顺手把这个排序也记下来，否则刷新后 sorting 回到随便逛逛，记住的筛选看着有、列表却不按它走。
  if (state.sort !== 'wander') saveSort(state.sort);
}
// 勾选/取消「记住我的选择」：开关状态自己也要记，否则下次打开又变回未勾、用户以为没记住。
// 取消时把已存的筛选删掉——下次打开是真·没记忆，不是「关着但还留着旧选择」。
function setRememberFilters(on) {
  state.rememberFilters = !!on;
  try {
    if (on) localStorage.setItem(REMEMBER_KEY, '1');
    else { localStorage.removeItem(REMEMBER_KEY); localStorage.removeItem(FILTERS_KEY); }
  } catch { /* 隐私模式存不了，本次会话内照样按开关走 */ }
  syncRememberToggle();
  if (on) saveFilters();   // 勾上时把当前选择一并记下来，不用再点一次筛选
}
function syncRememberToggle() {
  document.querySelectorAll('[data-remember-filters]').forEach(el => {
    if (el.type === 'checkbox') el.checked = state.rememberFilters;
    else el.classList.toggle('active', state.rememberFilters);
  });
  // 常驻说明：把「记住的是什么」直接写出来，别让用户猜。勾上后换成确认态。
  document.querySelectorAll('.remember-hint').forEach(el => {
    el.textContent = state.rememberFilters
      ? '已记住上方筛选 · 下次打开照旧'
      : '下次打开仍保持上方筛选';
  });
}

const state = {
  sort: readSavedSort(),   // 默认随便逛逛：随机推荐（docs/discover-spec-v1.md）；点过最新/最热则按记忆来
  rememberFilters: readRemember(),   // 「记住我的选择」开关，默认关
  type: SAVED_FILTERS.type || '全部',
  category: SAVED_FILTERS.category || '全部',
  scene: SAVED_FILTERS.scene || '全部',      // 场景筛选：全部 / work / study / life / create / relax / family（key 由 /api/scene-meta 下发）
  openSource: SAVED_FILTERS.openSource || '全部', // 是否开源筛选：全部 / 开源 / 闭源（后端 os=open|closed，可见性不受影响）
  range: SAVED_FILTERS.range || '全部',      // 发布时间筛选：全部 / 近3天 / 近7天 / 近30天
  payment: SAVED_FILTERS.payment || '全部',  // 付费情况筛选：全部 / 免费 / 部分免费 / 付费（后端 payment=free|freemium|paid）
  q: '',
  page: 1,
  hasMore: false,
  currentWork: null,
  commentKind: 'comment', // 发言类型：comment 评论 / question 提问
  replyTo: null,          // 正在回复的评论：{ rootId, targetId }
  tools: [],
  user: null,
  providers: {}, // 可用的第三方登录：{ github: true }（服务端没配 GitHub 应用时为 false）
  favs: [], // 当前登录用户收藏的作品 id（服务端存储，按收藏时间倒序）
  blocked: [], // 当前登录用户屏蔽过的作品 id（服务端存储，同步过来用于展示数量）
  blockedUsers: [], // 当前登录用户拉黑的作者用户名（TA 的所有作品都不再展示给我）
  myClaims: [], // 我的作品认领申请 [{ workId, status }]
  pendingClaim: '', // 匿名投稿者点「存到我名下」带来的投稿凭据，登录/注册成功后自动认领
  // 链接带 ?c=<认领暗号>（兼容 ?claim=）：{ code, workId }，作者打开→确认→登录/注册后当场认领。
  // workId 空 = 主链 ?c= 进来（走 /api/claim/by-code 全站找）；有值 = 详情页带锚点（走 /api/works/:id/claim）。
  // 与 pendingClaim 分开存：那是投稿凭据走 /api/claim/by-token，这是暗号（两条入口都能整批认领同作者同暗号的件）。
  pendingCodeClaim: null,
  myFeedback: [], // 我提过的意见反馈（含与站长的往来），来自 /api/me/feedback 与 /api/feedback/mine
  // 展示方式：card 卡片网格 / list 一行一个的紧凑列表 / compact 无图模式（行式去缩略图）
  // （记住用户的选择）
  // 2026-11-07：手机端默认「列表」，与小程序首页一致；PC 仍默认卡片。
  // 用户手动切过的以本机记录为准，改默认值不覆盖老用户的选择。
  view: (() => {
    const saved = localStorage.getItem('dm_view');
    if (saved === 'card' || saved === 'list' || saved === 'compact') return saved;
    return window.matchMedia('(max-width: 640px)').matches ? 'list' : 'card';
  })(),
  // 卡片网格每行几个：3 / 4（2026-12-19 站长：默认 4 列，可切 3 列；窄屏自动回落到响应式列数）
  // 迁移：老用户 localStorage 里存过 4/5/6，4 合法沿用；5/6 已下线，回落到默认 4
  // 2026-12-19 站长：默认由 3 列改为 4 列；没存过 dm_cols 的人（新用户/清过缓存）直接看 4 列，
  // 存过 3 的老用户仍按本机记录走，想跟新默认一致点一下「4 列」即可。
  cols: [3, 4].includes(Number(localStorage.getItem('dm_cols'))) ? Number(localStorage.getItem('dm_cols')) : 4
};

// app.js 在 body 末尾同步加载，这里 DOM 已经齐了：先按记忆的排序点亮排序按钮，
// 不等 route()/setupHeader()（中间还要 await 登录态），否则刷新时「随便逛逛」会先亮一下再跳走。
try { syncSortToggle(); } catch { /* 排序按钮不在本页 DOM 上就算了，不影响首屏 */ }
try { syncRememberToggle(); } catch { /* 首页才有的开关，别的页没有就算了 */ }

// 从作品详情弹窗退回列表页时置为 true：列表 DOM 仍然完整，route() 不要重新拉取，
// 否则已加载的分页会丢失、「展示更多」按钮重新出现，看起来像整页刷新
let skipNextListReload = false;
// 详情回退导航的防重入标记：连点 ✕ 时不能把 history.back() 打两份，否则会多退一页
let detailLeaving = false;

let modalTemplateMap = null;
const $ = id => {
  const live = document.getElementById(id);
  if (live) return live;
  if (!modalTemplateMap) {
    modalTemplateMap = new Map();
    document.querySelectorAll('template[data-modal-root]').forEach(tpl => {
      tpl.content.querySelectorAll('[id]').forEach(el => modalTemplateMap.set(el.id, tpl));
    });
  }
  const tpl = modalTemplateMap.get(id);
  if (!tpl) return null;
  const root = tpl.content.firstElementChild;
  if (!root) return null;
  document.body.appendChild(root);
  if (window.Icons) window.Icons.hydrate(root);
  return document.getElementById(id);
};
const gallery = $('gallery');
// 首屏直出的启动数据（server.js 的 bootJsonOf 写进 #dm-boot）：本周精选 + 广告位。
// 有它就让首屏省掉两个请求、少等一个来回；没有（非首页 / 直出失败 / 老缓存）就照旧走接口。
const BOOT = (() => {
  try {
    const el = document.getElementById('dm-boot');
    return el ? JSON.parse(el.textContent) : null;
  } catch { return null; }
})();
// 精选标签（2026-11-17，晚改「每件作品一个」）：接口里每件作品带 featTag = {text,color,bg,border}，
// 有就画这一件自己的标签；没有的，增补件回落 FEAT_TAG（默认标签，留空字服务端兜「站长精选」），
// 算法件照旧按数据自动出角标（人气最高/收藏飙升…）。首屏随 #dm-boot 直出，之后每次 /api/featured 都带回最新值。
const FEAT_TAG_INIT = (BOOT && BOOT.featuredTag) || null;
let FEAT_TAG = FEAT_TAG_INIT;
// 卡片网格列数：3 / 4 由用户选（存本机），默认 4 列；窄屏由 CSS 回落到响应式列数
// 2026-12-19 站长：原 4/5/6 改成「默认 4 列 + 可切 3 列」（同日默认由 3 列再改为 4 列）。
// 屏幕真放不下就不给那个选项：4 列要视口 ≥1260 才够宽（双栏左栏每张 ≥210px），
// 否则只有 3 列一种可能，开关整块收起。断点必须跟 style.css「桌面列数分档」一一对应，改那边记得同步这边。
const COL_BREAK = [[1260, 4], [1000, 3]];
// 2026-12-04 本周精选放右侧：桌面 ≥1024 首页变双栏后，作品列表在左栏，
// 可用宽 = 视口 - 右栏 300 - 栏间距 24。量尺换成「减去右栏后的视口宽」：
// ≥1260 视口左栏 ≥936px，3/4 列都放得下（开关显示两档）；
// 1024~1259 左栏只够 3 列（4 列每张 <210px 会糊字），只有一种可能、开关收起。
// 列表元素不可见（人在别的页面）时不减，避免误伤。
function homeRailShrink() {
  return !!(gallery && gallery.offsetWidth > 0 && gallery.closest('.home-main-layout')) &&
    window.matchMedia('(min-width:1024px)').matches;
}
function maxGalleryCols() {
  if (homeRailShrink()) return window.innerWidth >= 1260 ? 4 : 3;   // 双栏下至少 3 列
  const vw = window.innerWidth;
  for (const [min, n] of COL_BREAK) if (vw >= min) return n;
  return 0;   // <1000：列数由 CSS auto-fill 自己算，没有可选项
}
// 实际生效的列数 = 用户选的「最多几张」与屏幕上限取小（选 4 记在本机，屏幕变宽会自己回来）
function effGalleryCols() {
  const max = maxGalleryCols();
  return max ? Math.min(state.cols, max) : state.cols;
}
function applyGalleryCols() {
  if (!gallery) return;
  const n = effGalleryCols();
  gallery.classList.toggle('cols-3', n === 3);
  gallery.classList.toggle('cols-4', n === 4);
  _gcolsDirty = true;   // 列数档位变了，栅格实测值作废（见 galleryCols）
}
// 列数开关的显隐/选中态：只留下真能生效的档位，选中态跟实际列数走
// （存了 4 列在窄本子上打开时看到 3 列亮着，而不是一个点了没反应的 4）
function syncColsToggle() {
  const box = document.getElementById('colsToggle');
  if (!box) return;
  // 列数只对卡片网格有意义：列表 / 无图模式下整块收起（2026-11-18 站长）。
  // 12-19 起双栏首页 ≥1260 恢复显示（默认 4 列可切 3 列）；1024~1259 只有 3 列一种，收起。
  if (state.view !== 'card') { box.hidden = true; return; }
  const max = maxGalleryCols();
  const eff = effGalleryCols();
  box.hidden = max < 4;      // 只有 3 列一种可能时整块收起，别占位
  box.querySelectorAll('.ct-btn').forEach(b => {
    const n = Number(b.dataset.cols);
    b.hidden = !max || n > max;
    b.classList.toggle('active', n === eff);
  });
}
// 2026-12-19：列数开关 ≥1260 首帧就露出来了（CSS 恢复双栏可见），不能等首次交互的
// setupHeader 才点亮 active——那样首帧两个都没选中，像坏了。这里在脚本启动期（app.js 在
// body 末尾同步加载，#gallery 已在 DOM）先按默认 4 列上色一次；列表/无图视图由函数自己收起。
try { applyGalleryCols(); syncColsToggle(); } catch { /* 首页才有列数开关，别的页没有就算了 */ }
// 一页加载「10 行」（2026-12-08 站长口径：随便逛逛/最新/最热统一——先只露 3 行，
// 往下滚逐行补到 10 行，露满才亮「加载更多」；点一次又从 3 行开始）。
// 每行几列取当前真实栅格（桌面按用户选的 4/5，窄屏按 CSS 自适应回落），
// 这样露满时正好是整 10 行；列数变化（切 4/5 列、窗口跨断点）必须从第 1 页重新拉，
// 否则分页偏移会重复/漏项。
const ROWS_PER_PAGE = 10;
const ROWS_INITIAL = 3;   // 一批里刚载入就露出来的行数，其余 7 行随滚动逐行放开
// 行式视图（列表 / 无图）共用的两个口径：一行一个作品，页大小、列数都按 1 行算。
// 无图模式 = 列表行去掉缩略图（gallery 挂 noimg-mode，CSS 收图），信息密度更高、首屏更快
const isRowView = () => state.view === 'list' || state.view === 'compact';
// 列表容器统一在这里同步视图类：list-mode 负责行式布局，noimg-mode 只在无图模式挂上
function syncViewClass(g) {
  if (!g) return;
  g.classList.toggle('list-mode', isRowView());
  g.classList.toggle('noimg-mode', state.view === 'compact');
}
// 2026-12-23 P1：galleryCols() 原来每次都读 getComputedStyle(gallery).gridTemplateColumns。
// 这个调用在批次渲染 / 逐行放开 / 广告插格时会被连着调好几次，而那时 DOM 刚改完，每读一次样式就
// 触发一次强制同步布局（Chrome Profiler 里 galleryCols 自耗约 2.8%）。栅格实际列数只跟「容器宽度 /
// 列数档位 / 视图」有关，这里加一把脏标记缓存：只有这些信号变了才重新测一次。
//   - applyGalleryCols（切列数档位）与窗口 resize 显式标脏
//   - ResizeObserver 在容器尺寸变化时标脏（回调本来就在布局之后异步跑，不占热路径）
// 用 var 而不是 let：applyGalleryCols 在模块顶部（第 818 行）就会被调用一次，let 会踩暂时性死区。
var _gcolsDirty = true;
var _gcolsVal = 0;
function galleryCols() {
  if (isRowView()) return 1;                     // 行式模式一行一条，按固定条数更自然
  if (!gallery) return state.cols;
  if (!_gcolsDirty) return _gcolsVal;
  const tpl = (getComputedStyle(gallery).gridTemplateColumns || '').trim();
  const n = tpl ? tpl.split(/\s+/).filter(Boolean).length : 0;
  _gcolsVal = n >= 1 && n <= 6 ? n : state.cols;
  _gcolsDirty = false;
  return _gcolsVal;
}
try {
  if (gallery && window.ResizeObserver) {
    new ResizeObserver(() => { _gcolsDirty = true; }).observe(gallery);
  }
} catch { /* 老浏览器没有 ResizeObserver 就退回每次实测，不影响功能 */ }
function pageSizeOf(page = state.page) {
  // 行式视图一行一条：一批 10 行 = 10 条（原先写死 20，跟着 10 行口径改）
  if (isRowView()) return ROWS_PER_PAGE;
  const base = galleryCols() * ROWS_PER_PAGE;            // 3 列 30 条 / 4 列 40 条（列数由栅格实测）
  // 首格宣传卡也占一格：第 1 页少拉一件，露满时才是整 10 行（否则 base+1 会多出一条尾巴）；
  // 「加载更多」的后续页没有宣传卡，按整页条数拉，保证网格继续对齐
  const promoCell = page === 1 && listPromoAd() ? 1 : 0;
  return Math.max(1, base - promoCell);
}
let detailModal = null;
let toolModal = null;
let uploadModal = null;
let submitChoiceModal = null;
let reportModal = null;
let blockedModal = null;
let blockWorkModal = null;
let statsModal = null;
let nickModal = null;
let slugModal = null;
const toast = $('toast');

const TYPE_ICONS = { 'Web': '🌐', 'iOS': '🍎', 'Android': '🤖', 'macOS': '💻', 'Windows': '🪟', 'Linux': '🐧', '小程序': '📱', '浏览器插件': '🧩', '机器人': '🦾', 'API': '🔌' };
// 形态的 SVG 图标（icons.js）：UI 控件（下拉/角标/表单胶囊）优先用它；
// 没映射的形态回退 emoji；纯文本场景（typeText，会被 escapeHtml）始终用 emoji
const TYPE_SVG = {
  'Web': 'web', 'iOS': 'ios', 'Android': 'android', 'macOS': 'mac', 'Windows': 'win',
  'Linux': 'linux', '小程序': 'mini', '浏览器插件': 'ext', '机器人': 'robot', 'API': 'api'
};
function typeIcoHtml(t) {
  const k = TYPE_SVG[t];
  return `<span class="ico tico">${ic(k || 'other')}</span>`;
}

// ---------- 弹窗滚动锁定 ----------
// 有界面 Chrome 里 body{overflow:hidden} 会把视口滚动条抽走，光给 body 补 padding-right
// 只保住文档流宽度：.site-header 这类 width:100% 的粘性元素仍会缩 15px，右边缘一开弹窗就跳。
// 现在把实测槽位宽挪到 html 的 padding-right，body 用等量负 margin 抵消（见 style.css）：
// 站内内容、站头、fixed 悬浮层和弹窗居中基准从头到尾不变。
let scrollLockCount = 0;
let scrollLockY = 0;
function lockScroll() {
  if (++scrollLockCount > 1) return;
  scrollLockY = window.scrollY;
  // 有滚动条时 innerWidth - clientWidth = 槽位宽（Windows 约 15px）；触屏叠层滚动条为 0。
  const gap = Math.max(0, window.innerWidth - document.documentElement.clientWidth);
  document.documentElement.style.setProperty('--zm-lock-gap', gap + 'px');
  document.documentElement.classList.add('scroll-lock-gap');
  document.body.classList.add('scroll-locked');
}
function unlockScroll() {
  if (!scrollLockCount) return;
  if (--scrollLockCount) return;
  document.body.classList.remove('scroll-locked');
  document.documentElement.classList.remove('scroll-lock-gap');
  document.documentElement.style.removeProperty('--zm-lock-gap');
  window.scrollTo(0, scrollLockY);
}
let interactiveReady = false;
function ensureInteractiveSetups() {
  if (interactiveReady) return;
  interactiveReady = true;
  authModal = $('authModal');
  detailModal = $('detailModal');
  toolModal = $('toolModal');
  uploadModal = $('uploadModal');
  submitChoiceModal = $('submitChoiceModal');
  reportModal = $('reportModal');
  blockedModal = $('blockedModal');
  blockWorkModal = $('blockWorkModal');
  statsModal = $('statsModal');
  nickModal = $('nickModal');
  slugModal = $('slugModal');
  // 2026-12-12 拆包：这几个绑定函数已挪进分包，不能在启动期直接调（此刻标识符还不存在）。
  // 走 ZMLazy.on：包到了立刻补绑，用户点开对应弹窗时 UI 已经是绑好的。
  ZMLazy.on('upload', 'setupDetailActions');
  setupHeader();
  setupNavMore();
  ZMLazy.on('bar', 'setupPublishMenu');
  ZMLazy.on('upload', 'setupUploadForm');
  refreshDraftHint();
  ZMLazy.on('upload', 'setupMdEditor');
  // 2026-12-23 拆包：评论类型 tab / 表情面板的绑定在 detail 分包里（07-detail.js），
  // 同样走 ZMLazy.on——包到了立刻补绑，进详情评论区时 UI 已经绑好。
  ZMLazy.on('detail', 'setupCommentKindTabs');
  ZMLazy.on('detail', 'setupCommentEmoji');
  setupAuthForms();
  setupSubmitChoice();
  setupEmailAuth();
  setupPhoneVerify();
  setupPhoneKeep();
  setupFeedback();
  setupCollections();
  setupCompare();
  ZMLazy.on('grow', 'setupPromoKit');
  ZMLazy.on('upload', 'setupPublishOk');
  setupFriendApply();
}

const modalStack = [];
const modalReturnFocus = new WeakMap();
function modalPanel(el) {
  return el.querySelector('.modal') || el;
}
function modalFocusable(el) {
  return Array.from(el.querySelectorAll('a[href],button:not([disabled]),input:not([disabled]),textarea:not([disabled]),select:not([disabled]),[tabindex]:not([tabindex="-1"])'))
    .filter(node => !node.hidden && node.getClientRects().length);
}
function syncModalInert() {
  const top = modalStack[modalStack.length - 1] || null;
  Array.from(document.body.children).forEach(el => {
    if (/^(SCRIPT|TEMPLATE|LINK)$/.test(el.tagName)) return;
    if (top && el !== top && !el.inert) {
      el.dataset.dmModalInert = '1';
      el.inert = true;
    } else if ((!top || el === top) && el.dataset.dmModalInert) {
      el.inert = false;
      delete el.dataset.dmModalInert;
    }
  });
}
function showModal(el) {
  if (!el) return;
  ensureInteractiveSetups();
  const wasOpen = el.style.display === 'flex';
  el.style.display = 'flex';
  if (wasOpen) return;
  modalReturnFocus.set(el, document.activeElement);
  modalStack.push(el);
  const panel = modalPanel(el);
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  if (!panel.hasAttribute('aria-label') && !panel.hasAttribute('aria-labelledby')) {
    const title = panel.querySelector('h1[id],h2[id],h3[id],[data-modal-title]');
    if (title) {
      if (!title.id) title.id = el.id + 'Title';
      panel.setAttribute('aria-labelledby', title.id);
    } else {
      panel.setAttribute('aria-label', '对话框');
    }
  }
  syncModalInert();
  lockScroll();
  requestAnimationFrame(() => {
    if (modalStack[modalStack.length - 1] !== el) return;
    const first = modalFocusable(panel)[0];
    if (first) first.focus({ preventScroll: true });
  });
}
function hideModal(el) {
  if (!el) return;
  // 作品详情现在是独立整页（body.on-work）而不是遮罩弹窗：统一从 hideModal 这里摘掉
  // 页面标记，route() 切走时用 closeAllViews 关详情才不会把「整页态」带到下一页。
  if (el === detailModal) {
    document.body.classList.remove('on-work');
  }
  const wasHidden = el.style.display === 'none';
  el.style.display = 'none';
  const idx = modalStack.indexOf(el);
  if (idx < 0) { if (!wasHidden) unlockScroll(); return; }
  const wasTop = idx === modalStack.length - 1;
  modalStack.splice(idx, 1);
  unlockScroll();
  syncModalInert();
  if (wasTop) {
    const previous = modalReturnFocus.get(el);
    if (previous && previous.isConnected) previous.focus({ preventScroll: true });
  }
}

// 发布产品独立页（2026-11-30）：/publish 复用 #uploadModal 这一份表单 DOM，
// 只把遮罩摘成整页（body.publish-page-mode 交给 CSS 摆三栏）。不另克隆一份表单，
// 免得两套 ID / 两套事件分叉；编辑作品仍走原来的 showModal 弹窗链路。
// 2026-12-21：企业产品入驻并入普通作品表单与接口——去掉模式 tab，?kind=enterprise 只作为来源标记，
// 提交时由 08-upload.js 打 enterprise=1，服务端存到作品对象（不再走 /api/enterprise/apply 那套独立表单）。
let publishEntered = false; // 当前这次进页是否已初始化普通作品表单（企业模式直进时不跑作品草稿恢复）
let publishPageMode = 'work';
// 发布进度的刷新句柄（12-01）：setupUploadForm 里赋值；进发布页时要先刷一遍，
// 否则「还差 N 项必填」要等用户第一次敲键盘才出现
let refreshPubProgress = () => {};
// 11-30：发布独立页把「极速填写 / AI 投稿」提到表单顶部显眼处，两块 DOM 只在整页/弹窗态之间搬家，
// 不克隆、不重写事件。12-07 步骤换序后，原位锚点改用 #pubQuickToolsHome（第 1 步「作品形态」之后），
// 离开整页时按原顺序插回，仍跟在形态选择后面。
function arrangePublishQuickTools(enter) {
  const quick = $('pubQuickstart');
  const fill = $('aiFillBox');
  const feed = $('aiFeedBox');
  const anchor = $('pubQuickToolsHome');
  if (!quick || !fill || !feed || !anchor) return;
  if (enter) {
    if (fill.parentElement !== quick) quick.appendChild(fill);
    if (feed.parentElement !== quick) quick.appendChild(feed);
  } else {
    if (fill.parentElement === quick) anchor.parentElement.insertBefore(fill, anchor);
    if (feed.parentElement === quick) anchor.parentElement.insertBefore(feed, anchor);
  }
}
function requestedPublishMode() {
  return new URLSearchParams(location.search).get('kind') === 'enterprise' ? 'enterprise' : 'work';
}
// 2026-12-21 站长：去掉「普通作品 / 企业产品入驻」这个 tab——企业入驻并入普通作品表单，
// 只按来源给作品打标记（见 08-upload.js 的 enterprise 字段），不再另起一套表单/接口。
// 保留函数体是为了兼容还在调用它的地方；老的 tab DOM 若被缓存下来就顺手清掉。
function ensurePublishModeTabs(main) {
  const tabs = $('pubModeTabs');
  if (tabs) tabs.remove();
  return null;
}
function setPublishPageMode(mode, syncUrl = true) {
  const next = mode === 'enterprise' ? 'enterprise' : 'work';
  publishPageMode = next;
  const work = $('uploadModal');
  const main = document.querySelector('main.container') || document.body;
  // 2026-12-21：企业入驻不再有独立表单，统一走普通作品表单 + /api/works。
  // 两种模式都显示同一份表单，区别只在提交时带不带 enterprise 标记（见 08-upload.js）。
  document.body.classList.remove('publish-enterprise-mode');
  if (work) {
    if (work.parentElement !== main) main.appendChild(work);
    work.style.display = 'block';
  }
  ensurePublishModeTabs(main);
  arrangePublishQuickTools(true);
  refreshPubProgress();
  if (!publishEntered && typeof startNewSubmission === 'function') {
    publishEntered = true;
    startNewSubmission();
  }
  setTitle('发布产品');
  if (syncUrl) {
    try {
      const u = new URL(location.href);
      // 保留 kind=enterprise 作为「来源标记」，供提交时打 enterprise 字段；地址栏语义仍是发布产品
      if (next === 'enterprise') u.searchParams.set('kind', 'enterprise');
      else u.searchParams.delete('kind');
      history.replaceState(history.state, '', u.pathname + u.search + u.hash);
    } catch { /* 老浏览器不支持 URL 时只切页面，不改地址栏 */ }
  }
}
function showPublishPage() {
  const el = $('uploadModal');
  if (!el) return;
  // 12-07：发布页的交互初始化原本挂在「首次点击/按键」上，直接进 /publish 时
  // 点左栏步骤会先跑一遍 setupUploadForm/setupMdEditor，表单当场长高/变矮，页面看起来猛地一跳。
  // 进整页态前先初始化，让布局在点之前就定下来；弹窗态仍走 showModal 里原有那条路。
  ensureInteractiveSetups();
  // 弹窗模板首次取出来时挂在 body 末尾；整页态必须搬进 main，否则会被排到页脚下面。
  // 退出时搬回 body，编辑作品那条 showModal 链路完全不受影响。
  const main = document.querySelector('main.container') || document.body;
  if (el.parentElement !== main) main.appendChild(el);
  document.body.classList.add('publish-page-mode');
  el.removeAttribute('role');
  el.removeAttribute('aria-modal');
  const t = $('modalTitle');
  if (t) t.textContent = '发布产品';
  setPublishPageMode(requestedPublishMode(), false);
  ZMLazy.call('upload', 'refreshPubVerifyTip');
}
function leavePublishPage() {
  if (!document.body.classList.contains('publish-page-mode')) return;
  arrangePublishQuickTools(false);
  const work = $('uploadModal');
  if (work) { work.style.display = 'none'; document.body.appendChild(work); resetUploadForm(); }
  const tabs = $('pubModeTabs');
  if (tabs) tabs.remove();
  document.body.classList.remove('publish-page-mode', 'publish-enterprise-mode');
  publishEntered = false;
  publishPageMode = 'work';
}
// 新投稿的各条路（草稿恢复、登录后继续）统一从这里进：整页态别再压回弹窗。
function openSubmissionForm() {
  // 12-21：草稿恢复会再次进入这里；整页态只切普通模式，不能按旧 URL 参数把企业模式切回来。
  if (document.body.classList.contains('publish-page-mode')) setPublishPageMode('work', false);
  else showModal(uploadModal);
  // 登录/草稿恢复后重新算一次发布前手机号核验提示（未登录进来时是隐藏的）
  ZMLazy.call('upload', 'refreshPubVerifyTip');
}
function closeSubmissionForm() {
  if (document.body.classList.contains('publish-page-mode')) { resetUploadForm(); return; }
  hideModal(uploadModal);
}

// 作品详情的「独立整页」显示：沿用原来的详情 DOM 和所有事件绑定（评论、解锁、认领…
// 都不用重写），只是不再压进 modalStack、不锁背景滚动、不加遮罩——body.on-work 让
// CSS 把 #detailModal 铺成页面内容区。display 仍用 flex，兼容全站
// `detailModal.style.display === 'flex'` 的判定（去重、返回滚动备忘等）。
function showDetailPage() {
  if (!detailModal) return;
  // 从卡片进来时背景还是首页/榜单：收干净，别在整页详情底下露出半截列表。
  // closeAllViews 会顺手关掉详情自己，所以顺序是「先收 → 再标整页 → 再显示」。
  closeAllViews();
  // 详情 DOM 原本是 body 末尾的模板节点（弹窗形态无所谓位置）；整页形态必须挂进
  // <main>，否则会排在页脚后面，看起来像"页脚下面又粘了一张卡"。
  const mainEl = document.querySelector('main.container') || document.querySelector('main');
  if (mainEl && detailModal.parentElement !== mainEl) mainEl.appendChild(detailModal);
  // 直链 /w/:id 时 SSR 正文先顶着，等详情数据到了再换掉，中间不留白屏。
  const seoEl = document.querySelector('main > #seoContent');
  if (seoEl) {
    // 2026-12-08：两份 DOM 高度差几十像素，直接 display:none 会让整页内容上跳一截。
    // 先按 SSR 高度把 main 撑住，详情更高时自然往下长；离开详情页由 route() 清掉。
    if (mainEl && seoEl.style.display !== 'none') {
      const hold = Math.round(seoEl.getBoundingClientRect().height);
      if (hold > 0) { mainEl.dataset.detailHold = String(hold); mainEl.style.minHeight = hold + 'px'; }
    }
    seoEl.style.display = 'none';
  }
  document.body.classList.add('on-work');
  detailModal.style.display = 'flex';
  hideCollPop();
  // 2026-12-12 拆包：paintDetailBack 在 upload 分包（返回条文案按来源页写）；
  // 包还没到就先忍着，默认文案也不会错——不能直接调，否则点开作品就是 not defined
  ZMLazy.call('upload', 'paintDetailBack');
  // 2026-12-10 站长截图：短简介作品的正文卡下面空出一大片，页脚广告被顶到很下面。
  // 根因是上面那层 hold——SSR 爬虫正文比真详情高（实测 2547 vs 1824），min-height 一直
  // 撑着 main，多出的高度就变成空白。hold 只是为了防「SSR→详情」换稿那一瞬间整页上跳，
  // 真详情渲染出来后它就没意义了：这里把 main 的 min-height 收回到详情实际高度。
  // 图片可能还没加载完、此刻量得偏小也不要紧——min-height 只是下限，图片撑高时自然会长。
  if (mainEl && mainEl.dataset.detailHold) {
    requestAnimationFrame(() => {
      const real = Math.round(detailModal.getBoundingClientRect().height);
      if (real > 0) { mainEl.style.minHeight = real + 'px'; mainEl.dataset.detailHold = String(real); }
    });
  }
}
document.addEventListener('keydown', e => {
  const top = modalStack[modalStack.length - 1];
  if (!top) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    const close = top.querySelector('.close-btn,[data-modal-close]');
    if (close) close.click(); else hideModal(top);
    return;
  }
  if (e.key !== 'Tab') return;
  const items = modalFocusable(modalPanel(top));
  if (!items.length) { e.preventDefault(); modalPanel(top).focus(); return; }
  const first = items[0], last = items[items.length - 1];
  if (e.shiftKey && (document.activeElement === first || !top.contains(document.activeElement))) {
    e.preventDefault(); last.focus();
  } else if (!e.shiftKey && (document.activeElement === last || !top.contains(document.activeElement))) {
    e.preventDefault(); first.focus();
  }
}, true);
// ===== 手机键盘遮挡弹窗输入框的兜底 =====
// iOS 键盘弹出时不压缩布局视口，fixed 遮罩里的弹窗照旧垂直居中，输入框正好被键盘盖住。
// 用 visualViewport 估算键盘高度（innerHeight - 可视高 - 视口顶部偏移），键盘弹出时把
// 可见弹窗临时改为顶对齐、max-height 压进可视区，并把焦点输入框滚到可视范围中央；
// 键盘收起还原。桌面 / 无 visualViewport 的老浏览器自然走不到这条路径。
(function keyboardModalGuard() {
  const vv = window.visualViewport;
  if (!vv) return;
  let raf = 0;
  function apply() {
    raf = 0;
    const kb = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
    const open = kb > 120; // 阈值过滤地址栏伸缩这类小幅变化
    document.querySelectorAll('.modal-mask').forEach((mask) => {
      if (mask.style.display === 'none') return;
      const modal = mask.querySelector('.modal');
      if (!modal) return;
      if (open) {
        mask.style.alignItems = 'flex-start';
        modal.style.maxHeight = (vv.height - 16) + 'px';
      } else if (mask.dataset.kbGuard) {
        // 只清理自己改过的样式，别覆盖业务代码可能设置的值
        mask.style.alignItems = '';
        modal.style.maxHeight = '';
      }
      mask.dataset.kbGuard = open ? '1' : '';
    });
    const ae = document.activeElement;
    if (open && ae && /^(INPUT|TEXTAREA)$/.test(ae.tagName) && ae.closest('.modal-mask')) {
      setTimeout(() => {
        try { ae.scrollIntoView({ block: 'center' }); } catch (_) { ae.scrollIntoView(); }
      }, 60); // 等浏览器按新视口完成布局再滚
    }
  }
  function schedule() { if (!raf) raf = requestAnimationFrame(apply); }
  vv.addEventListener('resize', schedule);
  vv.addEventListener('scroll', schedule);
  // 键盘弹出动画有时不触发 resize（焦点切换但键盘高度不变），聚焦输入框后也补一次
  document.addEventListener('focusin', (e) => {
    if (!e.target || !/^(INPUT|TEXTAREA)$/.test(e.target.tagName)) return;
    if (!e.target.closest('.modal-mask')) return;
    setTimeout(schedule, 280); // 等键盘开始弹出、视口稳定后再评估
  });
})();
// 点遮罩关闭弹窗：必须「按下的位置在遮罩上 + 点击落在遮罩上 + 全程位移不超过 12px」才算数。
// 原来直接挂在 click 上，手机在遮罩上滑动、滚动、拖一下再松手，浏览器都会合成一次 click，窗口就没了
// ——这是站里误触的主要来源。改成记录按下点、在 click 时比对全程位移后，只有真正在原地轻点才关。
// 用 click 收尾（而不是 pointerup）是因为鼠标按下稍有位移时浏览器会发 pointercancel 取消序列，
// 若靠 pointerup 判定会把「手抖的正常点击」也吞掉。
const MASK_CLOSE_SLOP = 12;
function bindMaskClose(el, onClose) {
  if (!el || el.dataset.maskCloseBound) return;
  el.dataset.maskCloseBound = '1';
  // 极老浏览器没有 PointerEvent：退回纯 click（行为等同改造前，至少不会关不掉）
  if (!window.PointerEvent) {
    el.addEventListener('click', e => { if (e.target === el) onClose(e); });
    return;
  }
  let downX = 0, downY = 0, dist = 0, downOnMask = false;
  el.addEventListener('pointerdown', e => {
    // 只认主指针：双指缩放的第二根手指不参与判定；按在弹窗内容里的也不算
    downOnMask = e.isPrimary !== false && e.target === el;
    dist = 0;
    downX = e.clientX;
    downY = e.clientY;
  });
  el.addEventListener('pointermove', e => {
    if (!downOnMask) return;
    // 记最大偏移：来回滑动也算动过，不能因为起止点重合就判成点击
    dist = Math.max(dist, Math.hypot(e.clientX - downX, e.clientY - downY));
  });
  el.addEventListener('click', e => {
    const armed = downOnMask;
    downOnMask = false;                   // 一次按下只消费一次
    if (!armed || e.target !== el) return; // 在弹窗里按下、松手落到遮罩上，算拖拽不算点遮罩
    if (dist > MASK_CLOSE_SLOP) return;    // 滑过了，是误触
    onClose(e);
  });
}
// 移动端形态：宣传图按手机竖屏比例展示与压缩；其余按 PC 宽幅
const MOBILE_TYPES = ['小程序', 'iOS', 'Android'];
const LINK_LABEL = {
  'Web': '🌐 打开产品主页', 'iOS': '🍎 App Store', 'Android': '🤖 Android 版',
  'macOS': '💻 Mac 版', 'Windows': '🪟 Windows 版', 'Linux': '🐧 Linux 版',
  // 小程序形态的链接是介绍页/产品主页，点开的是网页，不能标「微信扫码打开」；
  // 真要进小程序，用详情页下方那张小程序码（11-27 站长反馈：按钮写着扫码打开，点开却是产品主页）
  '小程序': '了解详情', '浏览器插件': '🧩 前往安装', '机器人': '🦾 体验机器人', 'API': '🔌 查看文档'
};
// 收费形式（标注「需要付费」时可选）→ 中文标签
const PAID_MODELS = { freemium: '部分免费', freeuse: '免费能用（有付费功能）', member: '会员专享', onetime: '单篇购买', subscription: '订阅制', buyout: '一次买断', trial: '试用后付费', lamp: '灯火解锁' };
// 灯火解锁不是「付费墙」：作品本身不标价，所以 paid 标记为 false，单独看 paidModel
// （送灯火 donation 2026-11-07 下线：打赏是全站通用能力，不再作为作品标注）
const NON_PAID_MODELS = ['lamp'];
// 各形态的访问方式规则：Web → 链接必填；其他形态链接选填；小程序 → 二维码必填
const TYPE_LINK_FIELD = {
  'Web':   { link: true,  qr: false, label: '网站地址 *',   ph: 'https://你的网站地址' },
  '小程序': { link: false, qr: true },
  'iOS':   { link: false, qr: false, label: '下载链接（选填）', ph: 'https://App Store / 下载页链接' },
  'Android': { link: false, qr: false, label: '下载链接（选填）', ph: 'https://下载页 / 应用商店链接' },
  'macOS': { link: false, qr: false, label: '下载链接（选填）', ph: 'https://下载页 / 安装包链接' },
  'Windows': { link: false, qr: false, label: '下载链接（选填）', ph: 'https://下载页 / 安装包链接' },
  'Linux': { link: false, qr: false, label: '下载链接（选填）', ph: 'https://下载页 / 安装包链接' },
  '浏览器插件': { link: false, qr: false, label: '安装链接（选填）', ph: 'https://Chrome / Edge 商店链接' },
  '机器人': { link: false, qr: false, label: '体验链接（选填）', ph: 'https://机器人对话页链接' },
  'API':   { link: false, qr: false, label: '文档链接（选填）', ph: 'https://API 文档地址' }
};
// 链接必填的形态：只有 Web
const LINK_REQUIRED_TYPES = ['Web'];

// 源码仓库白名单：开源标注是站方的门面，仓库地址必须落在真实的代码托管站上（与 server.js 的
// REPO_HOSTS 保持一致；服务端才是最终关口，这里只负责点提交前立刻告诉用户）
const REPO_HOSTS = [
  'github.com', 'gitlab.com', 'bitbucket.org', 'sourceforge.net', 'codeberg.org', 'git.sr.ht', 'huggingface.co',
  'gitee.com', 'gitcode.com', 'atomgit.com', 'codeup.aliyun.com', 'coding.net', 'gitlink.org.cn'
];
const REPO_HINT_OK = '只收国内外开源代码托管站的仓库页面：GitHub、Gitee、GitLab、Bitbucket、GitCode、AtomGit、Codeberg、SourceForge、CODING、阿里云效等。';
const REPO_HINT_BAD = '这个站点不在名单里：请填 GitHub / Gitee / GitLab / Bitbucket / GitCode / AtomGit 等开源代码托管站的仓库页；自建 GitLab 请联系站长人工核验。';
const REPO_HINT_LEGACY = '这是原来填的仓库地址（不在开源托管站名单内）。不改就保持原样；要改请换成 GitHub、Gitee 等开源代码托管站的仓库页。';
// 允许子域名（gist.github.com / codeup.aliyun.com），"github.com.xx.com" 这种冒充的不算
function repoHostOk(v) {
  const s = String(v || '').trim();
  if (!s) return true;                     // 空值交给「必填」校验，不在这里报错
  let host = '';
  try {
    host = new URL(/^https?:\/\//i.test(s) ? s : 'https://' + s).hostname.toLowerCase().replace(/^www\./, '');
  } catch { return false; }
  return REPO_HOSTS.some(base => host === base || host.endsWith('.' + base));
}
// 老数据原样保存放行：否则改个标题都过不了校验
function repoValueOk(v) {
  const s = String(v || '').trim();
  return !s || s === repoBaseline || repoHostOk(s);
}

// 作品形态可多选：types 数组为主，兼容旧的单值 type
function typesOf(w) {
  if (Array.isArray(w.types) && w.types.length) return w.types;
  return [w.type || 'Web'];
}
function typeText(w) {
  return typesOf(w).map(t => escapeHtml(t)).join(' · ');
}
// 同 typeText，但已映射 SVG 的形态内联成图标（卡片封面上的深色胶囊用，放不进纯文本上下文）
function typeTextHtml(w) {
  const ts = typesOf(w);
  // 2026-12-16 站长：3 个及以上形态不再逐个罗列（胶囊窄，会被截成「macOS · Windows · Lin…」），
  // 直接显示「多形态」一枚；完整形态名仍由调用方 title 与详情页/投稿表单照常展示
  if (ts.length >= 3) return `<span class="ico tico">${ic('other')}</span> 多形态`;
  return ts.map(t => {
    const k = TYPE_SVG[t];
    return `<span class="ico tico">${ic(k || 'other')}</span> ${escapeHtml(t)}`;
  }).join(' · ');
}
function linkLabelOf(types) {
  // 按固定优先级取，不按形态勾选顺序：小程序常被填在 Web 前头，但它那条 link 是介绍页/产品主页，
  // 点开是网页。让 Web 等真实网页形态先出「打开网站」，和 SSR 页（seo.js）口径一致；
  // 只有小程序形态时才落「了解详情」，真要进小程序用下面的小程序码。
  for (const t of ['Web', 'iOS', 'Android', 'macOS', 'Windows', 'Linux', '小程序', '浏览器插件', '机器人', 'API']) {
    if (types.indexOf(t) !== -1 && LINK_LABEL[t]) return LINK_LABEL[t].replace(/^[^A-Za-z\u4e00-\u9fa5]+/, '');
  }
  return '访问作品';
}
// 按钮去重用的链接指纹（2026-11-17）：投稿里产品主页常写 https://x.com、Web 链接写 https://x.com/，
// 字符串不等但其实是同一个地址，会并排冒出「产品主页」+「打开网站」两颗按钮。
// 只抹平末尾斜杠 / 协议主机大小写 / 默认端口；query、hash 保留，免得把不同下载页误判成同一个。
function canonLinkKey(u) {
  const s = String(u || '').trim();
  if (!s) return '';
  try {
    const x = new URL(/^https?:\/\//i.test(s) ? s : 'https://' + s);
    return x.protocol + '//' + x.host.toLowerCase() + x.pathname.replace(/\/+$/, '') + x.search + x.hash;
  } catch { return s.replace(/\/+$/, ''); }
}
// 官方下载地址识别（2026-11-18 口径收紧）：只有下载链接落在官方应用商店（App Store / Google Play
// 这类商店白名单）才缀「官方」小标签。作者产品主页同域、网盘、蒲公英 / fir 等私人分发链接一律不标。
const OFFICIAL_STORE_HOSTS = [
  'apps.apple.com',              // App Store（iOS / macOS 应用共用）
  'testflight.apple.com',        // TestFlight 内测
  'play.google.com',             // Google Play
  'apps.microsoft.com', 'store.microsoft.com',   // Microsoft Store
  'chromewebstore.google.com', 'microsoftedge.microsoft.com', 'addons.mozilla.org', // 浏览器扩展官方商店
  'appgallery.huawei.com', 'appgallery.cloud.huawei.com', 'app.mi.com', // 华为 / 小米应用商店
  'sj.qq.com', 'myapp.com'       // 应用宝
];
function officialStoreOk(url) {
  const hostOf = s => {
    try { return new URL(/^https?:\/\//i.test(s) ? s : 'https://' + s).hostname.toLowerCase().replace(/^www\./, ''); }
    catch { return ''; }
  };
  const host = hostOf(url);
  if (!host) return false;
  return OFFICIAL_STORE_HOSTS.some(base => host === base || host.endsWith('.' + base));
}
// 每个形态对应的访问按钮图标（按钮里用 SVG，不用 emoji）
const LINK_ICON = {
  'Web': 'web', 'iOS': 'ios', 'Android': 'android', 'macOS': 'mac', 'Windows': 'win',
  'Linux': 'linux', '小程序': 'mini', '浏览器插件': 'ext', '机器人': 'robot', 'API': 'api'
};
// ---------- 按形态的多个链接（多平台应用：iOS/Android/macOS… 各填各的） ----------
function linkConfOf(t) {
  return TYPE_LINK_FIELD[t] || { label: '作品链接（选填）', ph: 'https://...' };
}
// 读取表单里所有按形态的链接输入框 → { 类型: 地址 }
function collectLinkValues(root) {
  const out = {};
  (root || document.getElementById('uploadForm')).querySelectorAll('input[data-ltype]').forEach(i => {
    const v = i.value.trim();
    if (v) out[i.dataset.ltype] = v;
  });
  return out;
}
// 草稿/编辑回填时先暂存，applyTypeFields 渲染链接输入框时消费
let pendingLinkValues = null;
function renderLinkInputs(types, values) {
  const box = $('linkInputs');
  if (!box) return;
  const prev = values || pendingLinkValues || collectLinkValues();
  pendingLinkValues = null;
  const nonMini = types.filter(t => t !== '小程序');
  if (!nonMini.length) { box.innerHTML = ''; return; }
  if (nonMini.length === 1) {
    const t = nonMini[0], c = linkConfOf(t);
    $('linkLabel').textContent = c.label;
    box.innerHTML = `<input type="text" name="link" data-ltype="${escapeHtml(t)}" maxlength="500" autocomplete="off"
      placeholder="${escapeHtml(c.ph)}" value="${escapeHtml(prev[t] || '')}" />`;
  } else {
    $('linkLabel').textContent = '各平台链接（选填，哪个平台有就填哪个）';
    box.innerHTML = nonMini.map(t => {
      const c = linkConfOf(t);
      return `<div class="lpt-row">
        <span class="lpt-name">${typeIcoHtml(t)} ${escapeHtml(t)}</span>
        <input type="text" name="link_${escapeHtml(t)}" data-ltype="${escapeHtml(t)}" maxlength="500" autocomplete="off"
          placeholder="${escapeHtml(c.ph.replace(' *', ''))}" value="${escapeHtml(prev[t] || '')}" />
      </div>`;
    }).join('');
  }
  // 只有 Web 的地址必填（表单 novalidate，配合提交时的中文校验提示）
  const web = box.querySelector('input[data-ltype="Web"]');
  if (web) web.required = true;
}
// 多形态合并规则：含小程序 → 需要二维码；含网站 → 链接必填；其他形态链接选填
function ruleOfTypes(types) {
  const qr = types.indexOf('小程序') !== -1;
  const link = types.indexOf('Web') !== -1;
  // 除纯小程序外都展示链接框（后台新增的自定义形态同样支持填链接）
  const other = types.filter(t => t !== '小程序');
  const hasLinkField = other.length > 0;
  const t = other.find(x => TYPE_LINK_FIELD[x]) || other[0];
  const base = (t && TYPE_LINK_FIELD[t]) || { link: false, qr: false, label: '作品链接（选填）', ph: 'https://...' };
  return { link, qr, hasLinkField, label: base.label, ph: base.ph };
}
function isMobileTypes(types) { return types.some(t => MOBILE_TYPES.indexOf(t) !== -1); }

// ---------- 基础工具 ----------
// 从接口回包里取一句能给用户看的错误文案。2026-12-03：
// 编辑提交曾弹「[object Object]」——回包的 error 偶尔是对象，直接塞进 new Error()
// 会被转成「[object Object]」。统一在这里挑字符串字段，别再让对象漏进提示。
function errText(e, fallback) {
  if (typeof e === 'string' && e) return e;
  if (e && typeof e === 'object') {
    for (const k of ['message', 'error', 'msg']) {
      if (typeof e[k] === 'string' && e[k]) return e[k];
    }
  }
  return fallback || '操作失败，请稍后再试';
}
// action（可选）：{ label, onClick } —— 在 toast 右侧挂一个按钮，用于「撤销」这类可回退操作。
// 挂了按钮的 toast 停留时间拉长到 6 秒，否则手还没移到按钮上提示就没了。
// 轻触感反馈（2026-12-28）：点亮 / 收藏 / 点赞这类「操作已生效」的成功提示统一震 8ms，
// 仅 Android 等支持 Vibrate API 的设备有效，iOS / 桌面静默降级，不弹权限也不报错。
function haptic(ms) {
  try { if (navigator.vibrate) navigator.vibrate(ms || 8); } catch (e) { /* 不支持就算了 */ }
}

function showToast(msg, ms, type, action) {   // type: 'ok' 绿勾 | 'err' 红叹号 | 不传 = 纯文字
  if (type === 'ok') haptic(8);
  // 2026-12-03：编辑作品提交失败的截图里弹的是「[object Object]」——
  // 某条链路把接口回包 / Error 对象直接当文案传进来了。统一在这里兜底：
  // 只接受字符串，对象读它的 message / error 字段，再不行给一句通用文案，
  // 别让 [object Object] 这种开发态字样漏到用户眼前。
  if (msg && typeof msg === 'object') msg = msg.message || msg.error || '操作没成功，请稍后再试';
  if (typeof msg !== 'string') msg = String(msg == null ? '' : msg);
  toast.innerHTML = '';
  if (type === 'ok' || type === 'err') {
    const ic = document.createElement('span');
    ic.className = 'toast-ic ' + type;
    ic.textContent = type === 'ok' ? '✓' : '!';
    toast.appendChild(ic);
  }
  const span = document.createElement('span');
  span.textContent = msg;
  toast.appendChild(span);
  if (action && action.label) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'toast-act';
    btn.textContent = action.label;
    btn.onclick = e => {
      e.stopPropagation();
      toast.classList.remove('show');
      try { action.onClick(); } catch { /* 撤销失败由调用方自己提示 */ }
    };
    toast.appendChild(btn);
  }
  toast.classList.add('show');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => toast.classList.remove('show'), ms || (action ? 6000 : 2400));
}
// 展示名：作品带 authorName（服务端按账号查昵称），评论带 displayName；
// 账号（author/username）只用于链接和身份判定，界面上尽量不直接露出来
const dname = w => (w && (w.authorName || w.author)) || '';
// 2026-12-09 站内作品统一展示署名：不再因历史 anonymous 标记把作者行改成「匿名」。
const aname = w => '@' + (dname(w) || '站内作者');
// 带「头像圆点」一起出现时的作者名：@ 前缀省掉，避免「创 @创客77」这种重复感
const anamePlain = w => dname(w) || '站内作者';
const cname = c => (c && (c.displayName || c.username)) || '';
// 2026-12-21：brAuthorHtml 原来在 09-bar.js（酒馆分包）里，主包评论列表调它时分包还没预取完，
// 实名评论直接 ReferenceError → 整列表「评论加载失败」。搬回主包，分包和主包共用这一份。
function brAuthorHtml(ref, name) {
  const n = escapeHtml(name || '');
  return ref
    ? `<a class="br-name" href="/u/${encodeURIComponent(ref)}" data-nav title="看 ${n} 的主页">@${n}</a>`
    : `<span class="br-name">@${n}</span>`;
}

// ---------- 兜底头像着色 ----------
// 没有真实头像时按稳定 key 生成固定底色：同人永远同色，不同人颜色不同。
// key 优先用账号名（唯一且不随改名变化），显示名只在没有账号信息时兜底；
// 匿名楼层不走这里，保持灰底。
function avaColor(key) {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return `hsl(${h % 360}, 62%, 48%)`;
}
// ---------- 头像节点 ----------
// 只认站内 /uploads/av-*：第三方链接一律不渲染（防盗链、追踪像素、挂马图都挡在外面）。
// 服务端已经存成 256 见方的 webp，前端不用再挑尺寸。
const AVA_RE = /^\/uploads\/av-[A-Za-z0-9_-]+\.webp$/;
function safeAvatarUrl(u) { return typeof u === 'string' && AVA_RE.test(u) ? u : ''; }

// 字母块打底，有图就盖一层 <img>，图挂了由 onerror 自己摘掉 —— 底下的字母和底色自然露出来。
// 不用 JS 记「这张图加载失败过」：URL 会变（换头像/删图），记状态反而会记错。
function avaHtml(name, avatar, cls, noColor, colorKey) {
  const text = escapeHtml((name || '?').slice(0, 1).toUpperCase());
  const key = colorKey || name;
  const bg = noColor ? '' : (key ? `background:${avaColor('u:' + key)};color:#fff` : '');
  const url = safeAvatarUrl(avatar);
  const img = url
    ? `<img src="${escapeHtml(url)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.remove()">`
    : '';
  return `<span class="${cls}"${bg ? ` style="${bg}"` : ''}>${text}${img}</span>`;
}

// 已经渲染好的头像容器（作者页 / 我的页那种固定节点）走这里重刷内容
function paintAvatar(el, name, avatar) {
  if (!el) return;
  el.style.background = name ? avaColor('u:' + name) : '';
  el.style.color = '#fff';
  el.innerHTML = escapeHtml((name || '?').slice(0, 1).toUpperCase())
    + (safeAvatarUrl(avatar)
      ? `<img src="${escapeHtml(safeAvatarUrl(avatar))}" alt="" decoding="async" referrerpolicy="no-referrer" onerror="this.remove()">`
      : '');
}

function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, m => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[m]));
}
function formatDate(iso) {
  const d = new Date(iso);
  const diff = Date.now() - d.getTime();
  if (diff < 3600e3) return Math.max(1, Math.round(diff / 60000)) + ' 分钟前';
  if (diff < 86400e3) return Math.round(diff / 3600e3) + ' 小时前';
  if (diff < 7 * 86400e3) return Math.round(diff / 86400e3) + ' 天前';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// 「有新更新」标记（2026-12-08；2026-12-16 改：角标只展示近 1 个月内的更新）。
// 只认真正的新版本信号——开源件 GitHub 有新推送，或作者写下的更新记录；后台批量改字段
// 带来的 updatedAt 后移不算，否则近半数老作品都会挂上角标，标记就失去意义。
// 时间差沿用详情页口径：晚于发布 1 天以上才算。
// 时效（2026-12-16 站长要求「默认只展示 1 个月」）：距今天超过 30 天就不再挂角标，
// 否则三个月前发的版本也顶着「有新更新」，一眼望去全是角标反而没有信息量；
// 只影响角标，老更新记录照旧留在详情页「更新记录」里。
// lastActivity 来自服务端（pushed_at 优先，回落 updatedAt），与 updatedAt 不同即为仓库推送。
var UPDATED_BADGE_WINDOW_MS = 30 * 86400000;   // 角标时效窗口：近 30 天（1 个月）
function recentUpdateAt(w) {
  // 老数据里 updatedAt 可能是毫秒数字，Date.parse 不吃数字，先自己接住
  const asTime = v => typeof v === 'number' ? v : Date.parse(v || '');
  const c = asTime(w.createdAt);
  if (!Number.isFinite(c)) return 0;
  const now = Date.now();
  // 候选时刻必须同时满足：晚于发布 1 天以上（发布当天的补充不算更新）+ 距今天不超过 1 个月
  const fresh = t => Number.isFinite(t) && t - c > 86400000 && now - t <= UPDATED_BADGE_WINDOW_MS;
  // 信号一：开源件 GitHub 新推送。lastActivity 与 updatedAt 不同才说明是仓库 pushed_at；
  // 相同说明只是普通编辑 / 后台改字段回落的 updatedAt，不算。
  const la = asTime(w.lastActivity);
  let latest = (!!w.repo && w.lastActivity !== w.updatedAt && fresh(la)) ? la : 0;
  // 信号二：作者写下的更新记录，按最新一条的时间算时效——不看 updatedAt，否则后台批量改
  // 字段把 updatedAt 推到今天，几个月前的老更新又会冒出来。作者再改一版时服务端会
  // unshift 新记录 { at: 此刻 }，新记录回到 1 个月窗口内，角标自然重新出现（2026-12-16）。
  if (Array.isArray(w.updateLog)) {
    for (const e of w.updateLog) {
      const t = asTime(e && e.at);
      if (fresh(t) && t > latest) latest = t;
    }
  }
  return latest;
}

// ---------- 收藏（需登录，存服务端 user.favs，跨设备同步） ----------
// 页面上所有展示收藏数的地方都带 data-fav-count=作品id，改一处即可全局同步
function paintFavCount(id, n) {
  const val = Math.max(0, parseInt(n, 10) || 0);
  document.querySelectorAll(`[data-fav-count="${CSS.escape(String(id))}"]`).forEach(el => {
    el.dataset.count = val;
    el.textContent = (el.dataset.prefix || '') + val;
  });
  // 计数归零时把整段藏起来（零值不展示的口径，见 cardStatsHtml）
  document.querySelectorAll(`[data-fav-seg="${CSS.escape(String(id))}"]`).forEach(el =>
    el.classList.toggle('is-zero', val === 0));
  if (state.currentWork && state.currentWork.id === id) state.currentWork.favs = val;
}
// 评论数同步（卡片/列表/详情共用，发评论或删评论后调用）
function paintCommentCount(id, n) {
  const val = Math.max(0, parseInt(n, 10) || 0);
  document.querySelectorAll(`[data-comment-count="${CSS.escape(String(id))}"]`).forEach(el => {
    el.dataset.count = val;
    el.textContent = (el.dataset.prefix || '') + val;
  });
  document.querySelectorAll(`[data-cmt-seg="${CSS.escape(String(id))}"]`).forEach(el =>
    el.classList.toggle('is-zero', val === 0));
  if (state.currentWork && state.currentWork.id === id) state.currentWork.commentCount = val;
}
function bumpFavCount(id, delta) {
  const el = document.querySelector(`[data-fav-count="${CSS.escape(String(id))}"]`);
  let base = 0;
  if (el) base = parseInt(el.dataset.count, 10) || 0;
  else if (state.currentWork && state.currentWork.id === id) base = state.currentWork.favs || 0;
  else return;
  paintFavCount(id, base + delta);
}
// 未登录时点收藏，记住是哪个作品，登录成功后自动补上
let pendingFavId = null;

// ---------- 登录后待办意图（2026-12-28）----------
// 未登录点关注创作者 / 关注合集 / 追更 / 收藏帖子时只弹登录，用户登录完往往忘了刚才想干嘛。
// 这里把「刚才那一下」记进 sessionStorage（10 分钟内有效，只留最后一个动作），
// afterAuth 登录成功后由 runPendingAuthIntent() 自动补做。只补「开」方向的动作（关注/追更/收藏），
// 不碰取关——未登录态不可能已完成过这些动作，补做不会做反。
const AUTH_INTENT_KEY = 'zm_auth_intent';
const AUTH_INTENT_TTL = 10 * 60 * 1000;
let pendingAuthIntent = null;
function rememberAuthIntent(intent) {
  if (!intent || !intent.type) return;
  const it = Object.assign({ t: Date.now() }, intent);
  pendingAuthIntent = it;
  try { sessionStorage.setItem(AUTH_INTENT_KEY, JSON.stringify(it)); } catch { /* 隐私模式写不进就只留内存 */ }
}
function takeAuthIntent() {
  let it = pendingAuthIntent;
  pendingAuthIntent = null;
  try {
    if (!it) {
      const raw = sessionStorage.getItem(AUTH_INTENT_KEY);
      if (raw) it = JSON.parse(raw);
    }
    sessionStorage.removeItem(AUTH_INTENT_KEY);
  } catch { /* 忽略 */ }
  if (!it || !it.type) return null;
  if (!it.t || Date.now() - it.t > AUTH_INTENT_TTL) return null;   // 过期的不补做，免得隔很久登录突然关注了谁
  return it;
}
async function runPendingAuthIntent() {
  const it = takeAuthIntent();
  if (!it) return false;
  try {
    if (it.type === 'follow' && typeof toggleFollow === 'function') {
      const d = await toggleFollow(it.ref, null, it.label);
      return !!(d && d.following);
    }
    if (it.type === 'topicFollow' && typeof toggleTopicFollow === 'function') {
      const d = await toggleTopicFollow(it.slug, null);
      return !!(d && d.following);
    }
    if (it.type === 'barWatch' && typeof toggleBarWatch === 'function') {
      await toggleBarWatch(it.kind, it.id, null);
      return true;
    }
    if (it.type === 'barFav' && typeof toggleBarFav === 'function') {
      await toggleBarFav(it.kind, it.id, null);
      return true;
    }
  } catch { /* 补做失败不打断登录流程 */ }
  return false;
}

function isFav(id) { return (state.favs || []).includes(id); }

// 返回 true=已收藏 / false=已取消 / null=未执行（未登录或失败）
async function toggleFav(id) {
  if (!state.user) {
    pendingFavId = id;
    openAuth('login');
    showToast('登录后自动帮你收藏，收藏会跟着账号走');
    return null;
  }
  const added = !isFav(id);
  // 本机先生效，服务端返回真实总数后再校准
  if (added) state.favs.unshift(id);
  else state.favs = state.favs.filter(x => x !== id);
  bumpFavCount(id, added ? 1 : -1);
  try {
    const res = await fetch('/api/works/' + encodeURIComponent(id) + '/fav', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ on: added })
    });
    const d = await res.json();
    if (!res.ok) throw new Error(d.error || '收藏失败');
    if (typeof d.favs === 'number') paintFavCount(id, d.favs);
    // 在收藏页（/favs）里取消收藏：卡片当场摘掉，别让已取消的还挂在「我的收藏」里
    if (!added && zmPath() === '/favs') {
      document.querySelectorAll(`.card[data-id="${id}"], .work-row[data-id="${id}"]`).forEach(el => el.remove());
      const fg = $('favGallery'), fe = $('favEmpty');
      if (fg && !fg.children.length && fe) fe.style.display = 'block';
    }
    trackAction('fav', { on: added ? '1' : '0' });
    return added;
  } catch (err) {
    // 失败回滚，避免界面和服务端不一致
    if (added) state.favs = state.favs.filter(x => x !== id);
    else state.favs.unshift(id);
    bumpFavCount(id, added ? -1 : 1);
    showToast(err.message || '操作失败，请稍后再试', undefined, 'err');
    return null;
  }
}

// 详情页点赞按钮态：图标红底 + 文案「点赞 / 已赞」一起变。
// 点赞从 2026-11-08 起可取消，所以必须让用户看得出当前是已赞状态，否则第二下点了像没反应。
function paintLikeBtn(w, liked) {
  const btn = $('detailLike');
  if (!btn) return;
  btn.classList.toggle('liked', !!liked);
  const lb = $('detailLikeLabel');
  if (lb) lb.textContent = liked ? '已赞' : '点赞';
  btn.title = liked ? '再点一次取消点赞' : '给这件作品点个赞';
  btn.setAttribute('aria-label', liked ? '取消点赞' : '点赞');
  if (w) w.liked = !!liked;
}

// 详情「点赞」按钮上的数字：0 不显示（零值不展示的口径与卡片一致），
// 按钮宽度靠 min-width 稳住，数字出现/消失不会挤动旁边
function paintDetailLikes(n) {
  const el = $('detailLikes');
  if (!el) return;
  const v = Math.max(0, parseInt(n, 10) || 0);
  el.textContent = v;
  el.classList.toggle('is-zero', v === 0);
}

// 同步某个作品在页面上的所有 ★ 按钮状态
function paintFavButtons(id) {
  document.querySelectorAll(`[data-fav="${CSS.escape(String(id))}"]`).forEach(btn =>
    btn.classList.toggle('active', isFav(id)));
}
// 全量刷新已渲染的 ★（合并本机收藏、退出登录后用）
function repaintAllFavStars() {
  document.querySelectorAll('[data-fav]').forEach(btn =>
    btn.classList.toggle('active', isFav(btn.dataset.fav)));
}

// 把本机旧版（收藏不需要登录那会儿）的收藏并入当前账号，只补不删
async function mergeLocalFavs() {
  let local = [];
  try { local = JSON.parse(localStorage.getItem('favWorks') || '[]'); } catch { local = []; }
  if (!Array.isArray(local) || !local.length) return;
  try {
    const res = await fetch('/api/favs/merge', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: local })
    });
    const d = await res.json();
    if (!res.ok) return; // 失败就留着旧数据，下次登录再补
    if (Array.isArray(d.favs)) state.favs = d.favs;
    localStorage.removeItem('favWorks');
    repaintAllFavStars();
    if (d.added) showToast(`已把本机 ${d.added} 个收藏同步到账号`, undefined, 'ok');
  } catch {}
}
function renderDetailFav(id) {
  const el = document.getElementById('detailFav');
  if (!el) return;
  const faved = isFav(id);
  el.classList.toggle('faved', faved);
  el.title = faved ? '已收藏，再点一次取消' : '收藏后可在「我的收藏」里找到';
  // 2026-11-13：按钮只剩「图标 + 数字」，文字收进 .sr-label（读屏 + 悬停提示）。
  // 数字节点必须原地改字，不能重绘 innerHTML——paintFavCount 靠 data-fav-count 定位它。
  const lb = el.querySelector('.sr-label');
  if (lb) { lb.textContent = faved ? '已收藏' : '收藏'; return; }
  el.innerHTML = `<span class="ico b-ico">${ic('fav')}</span> ${faved ? '已收藏' : '收藏'}`;
}

// ---------- 登录 / 注册 ----------
// 注册昵称生成：空着最差——不填的人会顶着随手拼的账号名上墙（账号名还可能像手机号）。
// 给一个带站点调性的名字。2026-12-16 起不再默认预填：输入框留空必填，用户点「随机」才生成（可反复点）。
// 词库与 server.js 的老用户补名保持一致（同一套名字，新老用户风格统一）。
//
// 2026-11-14 扩充：原来只有「做小程序的老张」这一个句式（45×65≈2900 种）。人一多，墙上
// 一眼望去全是「XX 的老X」/「XX 的阿X」，像同一批脚本注册的号，跟「造梦」两个字也不搭。
// 现在改成八套句式按权重摇，各有各的长相：
//   A 做小程序的清和     20%  主味，最像人自己写的简介（老词库原样留在这一套里）
//   B 凌晨三点的小林     12%  时间 / 场景，名字自带画面
//   C 需求翻译官老周     12%  职业绰号，同行黑话，最好记
//   D 在改第九版的老王   10%  一句近况，自带故事
//   E 夜里发光的猫       20%  造梦橱窗的意象，让墙上不只有「人 + 职业」
//   F 第七个做插件的      8%  编号梗，凑组合也不重样
//   G 国服第一调参侠     12%  自称头衔，段子味（省服/小区/工位/家里，一档档往下掉）
//   H 分号研究所所长      6%  江湖名号，三截拼，比 G 更冷一点
// 组合数约 1.9 万（原来 2900）。前 11 个动作 / 前 14 个称呼必须留在原位、不改顺序——
// 已经发出去的老名字都长这样，改了风格就断了。
// 名字长度上限 16 字（server 的 NICK_RE），每套模板拼出来都在 6-13 字，留了余量。
const NICK_ACTS = [
  // —— 原始词库（保留）——
  '做小程序', '做网站', '做 AI 应用', '做插件', '做游戏', '写代码', '做工具', '折腾 AI', '独立开发', '做产品', '做设计',
  // —— 端上 / 模型 / 数据 / 内容 / 增长 ——
  '做 App', '写前端', '写后端', '做自动化', '做机器人', '训练模型', '调模型', '玩提示词', '做副业', '做开源',
  '做笔记', '做效率工具', '做浏览器插件', '做小工具', '做数据看板', '做落地页', '做知识库', '做 Agent', '做工作流', '写脚本',
  '做爬虫', '做 SaaS', '做公众号', '做视频', '做内容', '做自媒体', '做增长', '做界面', '画原型', '做导航站',
  '做书签', '做翻译工具', '做问答机器人', '做语音应用',
  // —— 小东西 / 生活向：这块是「造梦橱窗」的主场，别只写技术名词 ——
  '做小游戏', '做记账本', '做倒数日', '做习惯打卡', '做电子书', '做播客', '做菜谱', '做像素画',
  '做壁纸站', '做配色工具', '做表单', '做简历', '做闹钟', '做便签', '做旅行手账', '做课程表',
  '做自习室', '做截图工具', '做词云', '做日程表', '做电子宠物', '做桌面挂件', '做图标', '做动效',
  '剪视频', '做数据清洗', '做订阅提醒', '做小夜灯'
];
const NICK_WHO = [
  // —— 原始词库（保留）——
  '老张', '小李', '小王', '老陈', '阿May', '小周', '阿灿', '小满', '阿吉', '大鹏', '阿星', '小鹿', '老白', '阿飞',
  // —— 老X / 小X / 阿X / 大X 四组 ——
  '老刘', '老李', '老王', '老赵', '老孙', '老徐', '老黄', '老吴', '老郑', '老马', '老范', '老许',
  '小陈', '小林', '小杨', '小黄', '小徐', '小郭', '小何', '小高', '小罗', '小郑', '小梁', '小宋', '小唐', '小冯', '小苏', '小丁',
  '阿杰', '阿伟', '阿涛', '阿锋', '阿亮', '阿龙', '阿明', '阿华', '阿坤', '阿诚', '阿哲', '阿宁', '阿原', '阿泽', '阿木', '阿海', '阿德', '阿俊', '阿峰',
  '大熊', '大伟', '大康', '大川',
  // —— 再补一轮常见姓，摊薄「老张/小李」的密度 ——
  '老杨', '老何', '老罗', '老唐', '老宋', '老冯', '老蒋', '老谢', '老韩', '老曹', '老彭', '老程',
  '小魏', '小蒋', '小薛', '小潘', '小顾', '小钟', '小夏', '小常', '小温', '小严',
  '阿元', '阿楠', '阿鑫', '阿骏', '阿朗', '阿墨', '阿岚', '阿树',
  '大志', '大勇', '大磊', '大山',
  // —— 正名式的两个字名字：不是「老/小/阿」，读起来更像一个人 ——
  '清和', '子昂', '亦舟', '南风', '木木', '小野', '知夏', '半夏', '望舒', '拾一', '一鸣', '青禾',
  // —— 昵称式的名字：站里很多作者本来就用这种 id ——
  '橘子', '年糕', '薄荷', '青柠', '栗子', '柚子', '豆浆', '芝麻', '布丁', '芋圆', '麦芽', '馒头'
];
// B：时间 / 场景（自带「的」，后面直接接称呼）
const NICK_SCENES = [
  '凌晨三点的', '下班路上的', '周日下午的', '周一早上的', '通宵之后的', '等编译的', '跑测试的', '加完班的',
  '深夜十二点的', '周末不休息的', '在改 bug 的', '被需求追着跑的', '看着进度条发呆的', '洗完澡才想到功能的',
  '孩子睡了以后的', '通勤四十分钟的', '午休做副业的', '在地铁上画原型的', '一边带娃一边写代码的', '开着两个编辑器的'
];
// C：职业绰号（不带姓，后面直接接称呼）
const NICK_TITLES = [
  '前端焊工', '接口接线员', '需求翻译官', '像素修补匠', '配色纠结者', '排版强迫症', '命名困难户', '按钮调色师',
  '正则玩家', '日志侦探', '加载动画师', '空状态设计师', '报错观察员', '原型画手', '滚动条美学家', '弹窗守门人',
  '表格魔法师', '动效手艺人', '像素搬运工', '需求拆解员', '小屏适配员', '暗色模式信徒', '字体纠结者', '间距校准员'
];
// D：一句近况（自带「的」）
const NICK_STAGES = [
  '需求又改了的', '在改第九版的', '刚把 bug 修好的', '上线前夜的', '刚跑通第一版的', '正在删代码的',
  '准备重构的', '代码刚写完的', '刚被评审的', '第一版就上线的', '把 demo 存下来的', '又加了个功能的',
  '正在补注释的', '刚回滚完的', '还在调间距的', '刚把需求翻译完的', '刚下掉一个功能的', '正在想名字的',
  '在收尾的', '上线第二天又改的'
];
// E：造梦橱窗的意象（整名，不再拼称呼）
const NICK_IMAGES = [
  '夜里发光的猫', '会走路的台灯', '住在云端的鲸', '橱窗里的月亮', '修星星的人', '收集回声的人',
  '折纸飞机的人', '会自己充电的猫', '怕黑的萤火虫', '睡在键盘上的猫', '抽屉里的星星', '替月亮值班的人',
  '会写日记的闹钟', '住在玻璃罐里的海', '只在下雨出现的猫', '会飞的小台灯', '云上的守夜人', '深夜的缝补匠',
  '给月亮打补丁的人', '把梦折起来的人', '会说话的纸飞机', '窗台上的小行星', '把星星放回去的人',
  '夜市里的灯匠', '会走路的抽屉', '住在网页里的猫', '替人许愿的猫', '住在橱窗里的灯', '凌晨的摆渡人', '收灯的人'
];
// F：编号梗（「第七个做插件的」）
const NICK_NUMS = ['二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十七', '二十三', '四十二', '八十八'];
// G：自称头衔（「国服第一调参侠」「小区第一像素警察」）——段子味，但一读就知道在自嘲。
// 段位从「国服」一档档掉到「家里」，越掉越好笑，别只留国服那一个。
const NICK_RANKS = [
  '国服第一', '省服第一', '市服第一', '区服第一', '小区第一', '楼道第一', '工位第一', '家里第一', '全家第一',
  '楼下第一', '楼栋第一', '办公室第一'
];
const NICK_RANK_TITLES = [
  '调参侠', '复制粘贴大师', '删代码选手', '改需求选手', '像素警察', '分号守护者', '报错收藏家',
  '快捷键大师', '原型速写师', '空状态大师', '起名困难选手', '空格敏感者', '深夜提交选手',
  '自动化狂人', '加载动画专家', '间距测量员', '手搓轮子大师', '脚手架收藏家', '注释补写员',
  '样式调试员', '代码考古员', '视觉走查员', '配色辩论冠军', '两像素校准师', '发版选手', '回滚选手'
];
// H：江湖名号（「分号研究所所长」「报错收容所看门人」）——三截拼，比 G 更冷一点。
// 注意别用「管理员」：那两个字被 nameImpersonation 当冒充站方拦掉（RESERVED_ROOTS_ZH）。
const NICK_ORGS = ['研究所', '俱乐部', '收容所', '同好会', '互助会', '档案馆', '观察站'];
const NICK_ORG_THINGS = ['分号', '报错', '空状态', '暗色模式', '加载动画', '像素', '快捷键', '需求变更', '重构', '起名', '间距', '进度条', '按钮', '字体', '图标', '文案'];
const NICK_ORG_ROLES = ['所长', '会员', '会长', '常驻', '看门人', '荣誉会员', '名誉所长'];

const nickPick = arr => arr[(Math.random() * arr.length) | 0];
// 权重加起来 100：摇一个 0-100 的数，落到哪套用哪套
const NICK_MAKERS = [
  { w: 20, f: () => { const act = nickPick(NICK_ACTS); return act + (/[\w]$/.test(act) ? ' 的' : '的') + nickPick(NICK_WHO); } },
  { w: 12, f: () => nickPick(NICK_SCENES) + nickPick(NICK_WHO) },
  { w: 12, f: () => nickPick(NICK_TITLES) + nickPick(NICK_WHO) },
  { w: 10, f: () => nickPick(NICK_STAGES) + nickPick(NICK_WHO) },
  { w: 20, f: () => nickPick(NICK_IMAGES) },
  { w: 8, f: () => { const act = nickPick(NICK_ACTS); return '第' + nickPick(NICK_NUMS) + '个' + act + (/[\w]$/.test(act) ? ' 的' : '的'); } },
  { w: 12, f: () => nickPick(NICK_RANKS) + nickPick(NICK_RANK_TITLES) },
  { w: 6, f: () => nickPick(NICK_ORG_THINGS) + nickPick(NICK_ORGS) + nickPick(NICK_ORG_ROLES) }
];
function nickByTemplate() {
  let r = Math.random() * 100;
  for (const m of NICK_MAKERS) { r -= m.w; if (r < 0) return m.f(); }
  return NICK_MAKERS[0].f();
}
let lastNick = '';
function randomNick() {
  // 起手把 n 设成上一次的值：保证至少进一次循环（否则第二次调用会原地返回空串）
  let n = lastNick;
  for (let i = 0; i < 24; i++) {
    const cand = nickByTemplate();
    // 太长（理论上不会）就重摇，别塞一个注册时会被 NICK_RE 打回来的名字
    if (cand !== lastNick && cand.length <= 16) { n = cand; break; }
  }
  lastNick = n;
  return n;
}
// force=false：只在输入框空着、或上次是自动填的时候换（别冲掉用户自己写的名字）
function fillRegNick(force) {
  const inp = $('regNick');
  if (!inp) return;
  if (!force && (inp.value.trim() && inp.dataset.auto !== '1')) return;
  const n = randomNick();
  if (!n) return;   // 兜底：摇不出名字就别把用户已经有的名字清掉
  inp.value = n;
  inp.dataset.auto = '1';
}

let authModal = null;
let pendingPublish = false;
// 微信扫码投稿：扫码不跳出页面，表单还开着，登录后别 reset 掉已经填的内容/图片（11-27）
let keepUploadOnAuth = false;
let editId = null; // 编辑模式下的作品 id
// 编辑时的原仓库地址：老数据的仓库可能不在白名单里，没改动就放行，别让人改个标题都保存不了
let repoBaseline = '';
let editWorkFn = null; // setupUploadForm 内部注入
// 「一眼看懂」折叠块的对外句柄：setupUploadForm 里注入实现，编辑器之外（重置/回填）也能用。
// 用空实现兜底，保证在任何调用顺序下都不会因为「还没初始化」而炸掉。
const qlUI = { setOpen: () => {}, paint: () => {} };
// 「一句话定位」的 AI 写一句：同样在 setupUploadForm 里注入。编辑器外面（补全条带进来时）
// 要能重置提示、也能直接触发一次生成，所以留一份句柄，别让逻辑只活在按钮的 onclick 里。
const posUI = { reset: () => {}, gen: async () => {} };
// 站长账号编辑任意作品：详情里「灯火解锁」作品的 link / 二维码是空的，直接拿它回填会把它们存丢。
// 点入口时单独要一份未锁定的编辑数据（?edit=1 只对站长账号生效），再交给同一套编辑器。
async function openAdminEdit(w) {
  if (!w) return;
  if (!editWorkFn) { showToast('编辑器还没准备好，刷新页面再试', undefined, 'err'); return; }
  try {
    const r = await fetch(`/api/works/${encodeURIComponent(w.id)}?edit=1`, { cache: 'no-store' });
    const full = await r.json().catch(() => ({}));
    if (!r.ok || full.error) { showToast(full.error || '作品加载失败，请重试', undefined, 'err'); return; }
    full.adminEdit = true;   // 服务端已带；这里再兜一层，防止中间层改写了标记
    editWorkFn(full);
  } catch {
    showToast('网络异常，请稍后再试', undefined, 'err');
  }
}
let resetUploadForm = () => {}; // setupUploadForm 内部注入（afterAuth 等外部也会调用）
let restoreUploadDraft = () => false; // 恢复本地草稿（闭包内注入）
let clearUploadDraft = () => {}; // 清除草稿（提交成功后调用）
let saveUploadDraft = () => {};  // 扫码投稿前先落一份草稿，setupUploadForm 内部注入
let startNewSubmission = () => {}; // 新投稿入口（草稿恢复等整条链路），setupUploadForm 内部注入；/publish 直达也走它
let refreshUploadAfterAuth = () => {}; // 扫码登录后只刷新投稿表单的登录态相关 UI，不清空内容
let refreshDraftHint = () => {}; // 重新数一遍草稿份数（setupUploadForm 内部注入）

// ---------- 草稿角标：告诉用户「草稿箱里还有几份没提交」----------
// 之前草稿完全隐形（只有点「＋ 提交作品」才自动续填），用户根本不知道入口在哪。
// 角标挂在头部「＋ 提交作品」和手机「我的」页的「提交作品」格子上，达到 DRAFT_DOT_MIN 才显示。
// 只显示数字、不放「草稿」二字：头部按钮在 641–700px 会被 font-size:0 压成单个「＋」，
// 带文字的角标会跟着消失；绝对定位的小圆点在所有断点都不动布局。
// 只有 1 份时不挂角标：点进去本来就是续填它，没有「挑哪份」的问题，常驻一个「1」纯属催人
// （作者反馈：看着像永远清不掉的待办）。2 份以上才有得选，才值得提醒；表单顶部草稿条仍会说明在续填哪份。
const DRAFT_DOT_MIN = 2;
let draftHint = 0;   // 已知的草稿份数（缓存在内存里，「我的」页重渲染时用它同步回填）
function paintDraftHint() {
  document.querySelectorAll('[data-draft-dot]').forEach(el => {
    if (draftHint >= DRAFT_DOT_MIN) {
      el.textContent = draftHint > 9 ? '9+' : String(draftHint);
      el.hidden = false;
      el.title = `还有 ${draftHint} 份草稿待续填`;
    } else {
      el.hidden = true;
      el.textContent = '';
      el.removeAttribute('title');
    }
  });
}
let applyTypeFieldsFn = () => {}; // setupUploadForm 内部注入：按形态切换链接/二维码字段
let updateRepoFieldFn = () => {}; // setupUploadForm 内部注入：开源时显示/必填源码仓库
let resetTipPanel = () => {}; // setupDetailActions 内部注入：换作品时重置打赏面板（openWork 调用）
let openAuthorTipPanelHook = null; // setupDetailActions 内部注入：作者页直送灯火面板（loadAuthor 调用；null = 还没初始化完）
let openWorkTipPanelHook = null;   // setupDetailActions 内部注入：卡片上直接给作品送灯火（不打开详情弹窗）

// ---------- 登录态快照：消除刷新时右上角登录区「从空到满」的闪动 ----------
// loadMe 要等 /api/me 一个来回，期间 #authBox 是空的，刷新时「签到 / 灯火 / 铃铛 / 头像」
// 会突然蹦出来，整个头部跟着晃一下。把上次登录态的轻量快照存 localStorage，init() 一开始
// 就按快照先画一版（首绘之前，视觉上无跳变），等 /api/me 回来再用真实数据重画校准。
// 会话过期 / 换号时快照画错一下下就被真实接口纠正，代价可接受。
// （快照实现 saveMeSnapshot / restoreMeSnapshot 在 02-auth.js 开头，这里只留说明注释。）

// ===== 阅读增强层（2026-12-09）：字号 / 目录 / 沉浸 =====
// 取社区长文阅读页的长处：给「作品详情整页」和「酒馆帖子页」加一条左栏阅读工具条——
// A-/A/A+ 字号、文章目录（点选跳转 + 滚动高亮）、沉浸阅读（收起两侧只看正文），
// 再配合正文限宽 + 行距放宽 + 小标题竖线。纯增量：只在两个整页阅读视图里注入 DOM，
// 不改 index.html 模板、不动 SSR、不碰右栏广告位和任何既有按钮的 id/事件。
// 字号与沉浸偏好存 localStorage，两个页面统一，刷新后保留。
const RD_FS = [0.9, 1, 1.12, 1.25];          // 四档字号倍率，第 1 档＝原尺寸
const RD_FS_KEY = 'zm_rd_fs';
const RD_IMM_KEY = 'zm_rd_immersive';
let rdFsIdx = 1;
try { const n = parseInt(localStorage.getItem(RD_FS_KEY), 10); if (n >= 0 && n < RD_FS.length) rdFsIdx = n; } catch (_) {}
function rdApplyFs() { document.documentElement.style.setProperty('--rd-scale', String(RD_FS[rdFsIdx])); }
function rdSetFs(next) {
  rdFsIdx = Math.max(0, Math.min(RD_FS.length - 1, next));
  rdApplyFs();
  try { localStorage.setItem(RD_FS_KEY, String(rdFsIdx)); } catch (_) {}
  rdSyncToolState();
}
rdApplyFs();

let rdImmersive = false;
try { rdImmersive = localStorage.getItem(RD_IMM_KEY) === '1'; } catch (_) {}
// 沉浸态下左栏工具条会被收起，顶部保留同款字号控制与退出键（全站单例，懒创建）。
// 12-09 站长反馈：退出入口应跟字号在一起，不必再让读者去右下角找。
function rdEnsureImmersiveTools() {
  if (document.querySelector('.rd-immersive-tools')) return;
  const tools = document.createElement('div');
  tools.className = 'rd-immersive-tools';
  tools.setAttribute('role', 'group');
  tools.setAttribute('aria-label', '沉浸阅读工具');
  tools.innerHTML =
    '<div class="rd-font" role="group" aria-label="正文字号">' +
      '<button type="button" data-rd-fs="down" title="缩小字号">A-</button>' +
      '<button type="button" data-rd-fs="reset" title="恢复标准字号"><b data-rd-fs-label>标准</b></button>' +
      '<button type="button" data-rd-fs="up" title="放大字号">A+</button>' +
    '</div>' +
    '<button type="button" class="rd-immersive-exit" title="退出沉浸阅读，恢复两侧栏"><span aria-hidden="true">↙</span>退出沉浸</button>';
  tools.addEventListener('click', e => {
    if (e.target.closest('.rd-immersive-exit')) { rdToggleImmersive(); return; }
    const f = e.target.closest('[data-rd-fs]');
    if (f && f.getAttribute('data-rd-fs')) rdSetFs(f.getAttribute('data-rd-fs') === 'reset' ? 1 : rdFsIdx + (f.getAttribute('data-rd-fs') === 'up' ? 1 : -1));
  });
  document.body.appendChild(tools);
}
function rdApplyImmersive() {
  document.body.classList.toggle('rd-immersive', !!rdImmersive);
  if (rdImmersive) rdEnsureImmersiveTools();
  rdSyncToolState();
}
function rdToggleImmersive() {
  rdImmersive = !rdImmersive;
  rdApplyImmersive();
  try { localStorage.setItem(RD_IMM_KEY, rdImmersive ? '1' : '0'); } catch (_) {}
  // 退出沉浸时正文宽高恢复，重排目录浮层锚点（若开着）先关掉，免得飘在错位置
  rdCloseToc();
}

let rdTocPanel = null;
function rdCloseToc() { if (rdTocPanel) { rdTocPanel.remove(); rdTocPanel = null; } }
function rdSyncToolState() {
  document.querySelectorAll('.rd-tools, .rd-immersive-tools').forEach(box => {
    const label = box.querySelector('[data-rd-fs-label]');
    if (label) label.textContent = ['小', '标准', '大', '最大'][rdFsIdx];
    const im = box.querySelector('[data-rd-immersive]');
    if (im) { im.classList.toggle('is-on', !!rdImmersive); im.setAttribute('aria-pressed', rdImmersive ? 'true' : 'false'); }
  });
}
// 收集可跳转章节：优先正文里真实标题，不足两个时用关键区块兜底（标题文字更贴近内容）
function rdSections(container, kind) {
  const out = [];
  const add = (el, label) => {
    if (!el || out.some(s => s.el === el)) return;
    const st = getComputedStyle(el);
    if (st.display === 'none' || st.visibility === 'hidden' || !el.offsetParent) return;
    const text = (label || el.textContent || '').trim().replace(/\s+/g, ' ');
    if (!text || text.length > 40) return;
    if (!el.id) el.id = 'rdsec-' + out.length + '-' + Math.random().toString(36).slice(2, 6);
    out.push({ el, text });
  };
  container.querySelectorAll('h2,h3,h4,.cp-replies-head').forEach(h => {
    if (h.closest('.dc-identity')) return;   // 作品名不当章节
    add(h);
  });
  // 2026-12-09 站长定：只有详情和评论的短页面不显示目录。评论、一眼看懂都不算
  // 文章章节；只有简介与更新记录/作者其他作品/同类作品等至少两个真实内容区块同时
  // 出现时才兜底。酒馆闲聊同样不硬凑，想法帖有真实章节自然会出现目录。
  if (out.length < 2 && kind === 'work') {
    const intro = container.querySelector('#detailPrompt');
    // 短简介即使底下有推荐/评论，也仍然是一篇短文；正文不足 280 字不做区块兜底，
    // 但正文自带两个以上小标题时走上面的真实标题，不受这个长度限制。
    if (intro && intro.textContent.trim().length >= 280) {
      const blocks = [['#detailPrompt', '作品简介'], ['#detailUpdates', '更新记录'], ['#detailAuthorWorks', '作者其他作品'], ['#detailRelated', '同类作品']];
      blocks.forEach(([sel, label]) => add(container.querySelector(sel), label));
    }
  }
  return out;
}
function rdOpenToc(btn, sections) {
  const wasOpen = !!rdTocPanel && rdTocPanel.dataset.owner === btn.dataset.rdOwner;
  rdCloseToc();
  if (wasOpen) return;
  if (!sections.length) { showToast('这篇还没有可跳转的章节', undefined); return; }
  const panel = document.createElement('div');
  panel.className = 'rd-toc-panel';
  panel.dataset.owner = btn.dataset.rdOwner || '';
  panel.innerHTML = '<div class="rd-toc-head">文章目录</div>' + sections.map(s =>
    `<button type="button" class="rd-toc-item" data-rd-goto="${s.el.id}" title="跳到：${escapeHtml(s.text)}">${escapeHtml(s.text)}</button>`).join('');
  document.body.appendChild(panel);
  rdTocPanel = panel;
  const r = btn.getBoundingClientRect();
  const h = panel.offsetHeight;
  panel.style.top = Math.max(12, Math.min(r.top, window.innerHeight - h - 16)) + 'px';
  const left = r.right + 14;
  panel.style.left = (left + 250 > window.innerWidth ? Math.max(12, r.left - 254) : left) + 'px';
  panel.addEventListener('click', e => {
    const it = e.target.closest('[data-rd-goto]');
    if (!it) return;
    const target = document.getElementById(it.getAttribute('data-rd-goto'));
    if (target) window.scrollTo({ top: target.getBoundingClientRect().top + window.scrollY - 76, behavior: 'smooth' });
    rdCloseToc();
  });
  panel.querySelectorAll('[data-rd-goto]').forEach(b => b.classList.toggle('is-active', b.getAttribute('data-rd-goto') === sections[0].el.id));
}
let rdSpyTimer = null, rdSpyOff = null;
function rdWatchSections(sections) {
  if (rdSpyOff) { rdSpyOff(); rdSpyOff = null; }
  if (!sections.length) return;
  const tick = () => {
    rdSpyTimer = null;
    if (!rdTocPanel) return;
    let active = sections[0];
    for (const s of sections) { if (s.el.getBoundingClientRect().top <= 120) active = s; else break; }
    rdTocPanel.querySelectorAll('[data-rd-goto]').forEach(b => b.classList.toggle('is-active', b.getAttribute('data-rd-goto') === active.el.id));
  };
  const onScroll = () => { if (!rdSpyTimer) rdSpyTimer = setTimeout(tick, 80); };
  window.addEventListener('scroll', onScroll, { passive: true });
  const off = setInterval(() => { if (!rdTocPanel) { clearInterval(off); window.removeEventListener('scroll', onScroll); if (rdSpyOff === off) rdSpyOff = null; } }, 1000);
  rdSpyOff = () => { clearInterval(off); window.removeEventListener('scroll', onScroll); };
}
function rdEnhance(railSel, bodySel, kind) {
  const rail = document.querySelector(railSel);
  const body = document.querySelector(bodySel);
  if (!rail || !body) return;
  const old = rail.querySelector('.rd-tools'); if (old) old.remove();
  const tools = document.createElement('div');
  tools.className = 'rd-tools';
  tools.innerHTML =
    '<div class="rd-font" role="group" aria-label="正文字号">' +
      '<button type="button" data-rd-fs="down" title="缩小字号">A-</button>' +
      '<button type="button" data-rd-fs="reset" title="恢复标准字号"><b data-rd-fs-label>标准</b></button>' +
      '<button type="button" data-rd-fs="up" title="放大字号">A+</button>' +
    '</div>' +
    '<button type="button" class="rd-tool-btn" data-rd-immersive title="沉浸阅读：收起两侧，只看正文"><span class="rd-ico">⛶</span><span class="rd-t">沉浸</span></button>' +
    '<button type="button" class="rd-tool-btn" data-rd-toc title="文章目录"><span class="rd-ico">☰</span><span class="rd-t">目录</span></button>';
  tools.querySelector('[data-rd-toc]').dataset.rdOwner = kind;
  // 2026-12-09 复原：工具条原先插在 rail.firstChild，把左栏第一格「访问」挤到第三格。
  // 站长要求「之前啥样现在就啥样」——访问/点赞回第一格，工具条挪到按钮末尾，功能不撤。
  rail.appendChild(tools);
  const sections = rdSections(body, kind);
  if (sections.length < 2) { const t = tools.querySelector('[data-rd-toc]'); if (t) t.style.display = 'none'; }
  rdSyncToolState();
  rdApplyImmersive();
  tools.addEventListener('click', e => {
    const f = e.target.closest('[data-rd-fs]');
    if (f && f.getAttribute('data-rd-fs')) { rdSetFs(f.getAttribute('data-rd-fs') === 'reset' ? 1 : rdFsIdx + (f.getAttribute('data-rd-fs') === 'up' ? 1 : -1)); return; }
    if (e.target.closest('[data-rd-immersive]')) { rdToggleImmersive(); return; }
    const tb = e.target.closest('[data-rd-toc]');
    if (tb) { rdOpenToc(tb, sections); rdWatchSections(sections); return; }
  });
}
document.addEventListener('click', e => {
  if (rdTocPanel && !e.target.closest('.rd-toc-panel') && !e.target.closest('[data-rd-toc]')) rdCloseToc();
});

// ---------- 作品对比工具使用埋点（2026-12-17）----------
// 站长想知道「自己做的对比工具到底有没有人用」：/compare 页打开（page）、发现页弹窗对比（modal）、
// 形成一组 2–3 件对比（combo，带作品 id）、从对比表点进作品（out，带 id）。
// 只报事实、失败静默；服务端按访客键去重人数，站长本人与流量排除名单不进账（同广告账）。
function trackCompare(t, ids) {
  try {
    const body = JSON.stringify({ t: t, ids: Array.isArray(ids) ? ids.slice(0, 3) : [] });
    if (navigator.sendBeacon) navigator.sendBeacon('/api/compare/track', new Blob([body], { type: 'application/json' }));
    else fetch('/api/compare/track', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: body }).catch(() => {});
  } catch (e) { /* 埋点失败不影响浏览 */ }
}

// ---------- 2026-12-23：列表分页「加载更多」按钮（服务端分页统一入口）----------
// 复用站点 .btn-ghost 样式，插在列表容器后面；visible=false 时隐藏，不占位。
function zmListMoreBtn(gallery, id, label, onClick, visible) {
  if (!gallery) return null;
  let btn = document.getElementById(id);
  if (!btn || btn.parentNode !== gallery.parentNode) {
    btn = document.createElement('button');
    btn.type = 'button';
    btn.id = id;
    btn.className = 'btn-ghost';
    btn.style.margin = '18px auto 0';
    gallery.insertAdjacentElement('afterend', btn);
  }
  btn.textContent = label || '加载更多';
  btn.onclick = onClick;
  btn.style.display = visible ? '' : 'none';
  return btn;
}