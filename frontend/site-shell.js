/*
 * 独立页公共站头脚本（2026-11-25）
 * 只做两件事：当前页高亮 + 登录态。图标水合仍由 /icons.js 负责（本页在 head 同步引入）。
 * 登录态走 /api/me/brief——那是专门给站头用的无副作用接口，
 * 不能换回 /api/me：那个会触发到访奖励/旧昵称兜底，纯偏好页上不该有这种动静。
 */
(function () {
  'use strict';
  var box = document.getElementById('authBox');

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function hydrate(root) {
    if (window.Icons) window.Icons.hydrate(root || document);
  }

  // 站头「更多」下拉：独立页不引 app.js，这里自己管开合；菜单项都是普通链接。
  (function () {
    var wrap = document.getElementById('navMore'), btn = document.getElementById('navMoreBtn'), menu = document.getElementById('navMoreMenu');
    if (!wrap || !btn || !menu) return;
    function close(refocus) {
      if (menu.hidden) return;
      menu.hidden = true;
      btn.setAttribute('aria-expanded', 'false');
      wrap.classList.remove('is-open');
      if (refocus) btn.focus();
    }
    btn.onclick = function (e) {
      e.stopPropagation();
      var open = menu.hidden;
      menu.hidden = !open;
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      wrap.classList.toggle('is-open', open);
    };
    menu.addEventListener('click', function (e) { if (e.target.closest('.nav-menu-item')) close(); });
    document.addEventListener('click', function (e) { if (!wrap.contains(e.target)) close(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') close(true); });
  })();

  // 未登录先画上入口，接口慢了也不留一块空白。
  // 2026-12-11 站长定：独立页账户胶囊与首页 renderAuthBox() 用同一套 DOM，别再另做灰色 user 图标版。
  // 头像白名单与首页 safeAvatarUrl(AVA_RE) 逐字一致：只认站内 /uploads/av-*.webp，不引外链。
  function avaHtml(name, avatar) {
    var initial = esc(String(name || '?').slice(0, 1).toUpperCase());
    var av = /^\/uploads\/av-[A-Za-z0-9_-]+\.webp$/.test(avatar || '') ? esc(avatar) : '';
    return '<span class="uc-ava">' + initial
      + (av ? '<img src="' + av + '" alt="" decoding="async" referrerpolicy="no-referrer" onerror="this.remove()">' : '')
      + '</span>';
  }
  var AVATAR_SVG = '<svg class="um-caret" xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"></path></svg>';
  function renderAuth(ok, name, avatar, slug) {
    if (!box) return;
    if (!ok) {
      box.innerHTML = '<a class="sh-login" href="/?login=1">登录 / 注册</a>';
      hydrate(box);
      return;
    }
    // 与首页胶囊同款：真实头像 + 昵称 + 下拉箭头；下拉里放不依赖 app.js 的整页跳转入口。
    // /works-data 是整页（不是 openStats 弹窗），/tasks /settings /affiliate /admin 都是独立页，可直接跳。
    var homeHref = '/u/' + encodeURIComponent(slug || name || 'me');
    box.innerHTML =
      '<div class="user-menu" id="shUserMenu">'
      + '<button type="button" class="user-chip" id="shUserMenuBtn" title="个人菜单">'
      + avaHtml(name, avatar) + ' <span class="uc-name">' + esc(name || '我') + '</span>' + AVATAR_SVG
      + '</button>'
      + '<div class="user-dropdown">'
      + '<a class="ud-item" href="' + homeHref + '">' + icHtml('home', 15) + ' 我的主页</a>'
      + '<a class="ud-item" href="/tasks">' + icHtml('gift', 15) + ' 任务中心</a>'
      + '<a class="ud-item" href="/works-data">' + icHtml('bars', 15) + ' 作品数据</a>'
      + '<a class="ud-item" href="/affiliate">' + icHtml('gift', 15) + ' 推广联盟</a>'
      + '<div class="ud-sep"></div>'
      + '<a class="ud-item" href="/settings">' + icHtml('gear', 15) + ' 账号设置</a>'
      + '<a class="ud-item" href="/admin" target="_blank" rel="noopener">' + icHtml('shield', 15) + ' 管理后台</a>'
      + '<button type="button" class="ud-item ud-logout" id="shLogout">' + icHtml('logout', 15) + ' 退出登录</button>'
      + '</div></div>';
    hydrate(box);
    var menu = document.getElementById('shUserMenu');
    var btn = document.getElementById('shUserMenuBtn');
    if (btn && menu) {
      btn.onclick = function (e) { e.stopPropagation(); menu.classList.toggle('open'); };
      menu.querySelectorAll('.ud-item').forEach(function (el) {
        el.addEventListener('click', function () { menu.classList.remove('open'); });
      });
      var lo = document.getElementById('shLogout');
      if (lo) lo.onclick = async function () {
        try { await fetch('/api/logout', { method: 'POST' }); } catch (e) {}
        location.href = '/';
      };
    }
  }
  // 首页的 ic() 在 app.js 里；独立页没有，这里用 icons.js 的 data-ico 水合出同款 SVG。
  function icHtml(key, size) {
    return '<i class="ico" data-ico="' + key + '" style="width:' + size + 'px;height:' + size + 'px"></i>';
  }
  renderAuth(false, '', '', '');
  fetch('/api/me/brief', { credentials: 'same-origin', headers: { Accept: 'application/json' } })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (d) { renderAuth(!!(d && d.loggedIn), d && d.name, d && d.avatar, d && d.slug); })
    .catch(function () { /* 保持游客态，站头空着也不影响本页功能 */ });

  // 点外面 / Esc 关胶囊下拉（与首页 user-menu 一致，document 监听只挂一次）
  if (!document.__shUserMenuOutside) {
    document.__shUserMenuOutside = true;
    document.addEventListener('click', function (e) {
      var m = document.getElementById('shUserMenu');
      if (m && !m.contains(e.target)) m.classList.remove('open');
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        var m = document.getElementById('shUserMenu');
        if (m) m.classList.remove('open');
      }
    });
  }

  // 当前页高亮：按链接路径认，不按写死的页面名——以后公共模板加/改一项，这里不用动。
  var path = location.pathname.replace(/\/+$/, '') || '/';
  // 只认顶层导航项：下拉里的 /mini、/app 是「更多」的菜单项，不该在那些页亮成当前项
  Array.prototype.forEach.call(document.querySelectorAll('.sh-nav .nav-tabs > .nav-btn[href]'), function (a) {
    var href = '';
    try { href = new URL(a.href, location.href).pathname.replace(/\/+$/, '') || '/'; } catch (e) { return; }
    if (href === path && path !== '/') {
      a.classList.add('active');
      a.setAttribute('aria-current', 'page');
    }
  });
})();
