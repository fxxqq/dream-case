const ME_SNAPSHOT_KEY = 'dm_me_snapshot';
function saveMeSnapshot() {
  try {
    if (!state.user) { localStorage.removeItem(ME_SNAPSHOT_KEY); return; }
    const u = state.user;
    localStorage.setItem(ME_SNAPSHOT_KEY, JSON.stringify({
      // 2026-12-10：推广链接只认用户 id；快照不带 id，首绘就会拿登录名顶上（站长发现外链泄露 @账号）
      id: u.id || '', username: u.username, nickname: u.nickname || '', avatar: u.avatar || '',
      points: u.points || 0, checkin: u.checkin || {},
      unreadNotices: Number(u.unreadNotices || 0),
      passSet: u.passSet !== false,
      siteWallpaper: u.siteWallpaper || '',
      providers: state.providers || {}
    }));
  } catch { /* 隐私模式存不了就算了，最多闪一下 */ }
}
function restoreMeSnapshot() {
  try {
    const raw = localStorage.getItem(ME_SNAPSHOT_KEY);
    if (!raw) return;
    const s = JSON.parse(raw);
    if (!s || !s.username) return;
    state.user = {
      id: s.id || '', username: s.username, nickname: s.nickname || '', avatar: s.avatar || '',
      points: s.points || 0, checkin: s.checkin || {},
      unreadNotices: Number(s.unreadNotices || 0),
      passSet: s.passSet !== false,
      siteWallpaper: s.siteWallpaper || '',
      noticePrefs: { announce: true, cats: {} }   // 只是视觉占位，loadMe 回来会覆盖成服务端真值
    };
    state.providers = s.providers || {};
    applySiteWallpaper(s.siteWallpaper || '');   // 首绘就铺上，别等 /api/me 回来才闪一下
    renderAuthBox();   // 只为视觉占位：blocked/favs 等仍为空，接口回来后由 loadMe 校准
  } catch { /* 快照坏了就当没有 */ }
}

// 未读数变化时同步回本机快照：否则下次开页首绘拿旧的未读数，铃铛先闪一个过期红点。
function setUnreadNotices(n) {
  const v = Math.max(0, Number(n || 0));
  if (!state.user) return;
  const prev = Number(state.user.unreadNotices || 0);
  state.user.unreadNotices = v;
  if (prev !== v) saveMeSnapshot();
}

// 站头灯火余额（2026-12-30 站长定）：原先是一个裸数字（如 69562），既没有图标也没有单位，
// 和左边「签到 +5」并排时看不出是什么。统一成「灯图标 + 千分位数字 + 单位」，
// 首绘（renderAuthBox）和兑换后刷新（10-grow.js syncPointsBadge）共用这一份。
function lampPtsHtml(pts) {
  const n = Number(pts) || 0;
  return `<span class="ico ck-ico">${ic('lamp')}</span><span class="ck-num">${n.toLocaleString('en-US')}</span><span class="ck-unit">灯火</span>`;
}
function renderAuthBox() {
  const box = $('authBox');
  if (state.user) {
    const n = (state.blocked || []).length + (state.blockedUsers || []).length;
    const ck = state.user.checkin || {};
    const ckDone = !!ck.done;
    const pts = Number(state.user.points || 0);
    const unread = Number(state.user.unreadNotices || 0);
    const claimable = Number(state.user.taskClaimable || 0);   // 任务中心还差多少盏没领（服务端算的）
    // 站头胶囊头像：站内 /uploads/av-*.webp 直接盖在首字圆片上；没传过或图片挂了仍显示首字，不引外链。
    // 2026-12-03 站长定账户区新顺序：中/EN（i18n 挂，锚在铃铛前）→ ＋发布（09-bar.js 搬进来）→ 铃铛 → 签到/灯火 → 头像。
    // 签到/灯火排在铃铛后面（消息挪到签到左边、签到挪到发布右边）——i18n 胶囊固定插在 .notice-entry 前，
    // 所以铃铛必须写在签到前面，胶囊才能落在整组最左。
    box.innerHTML =
      `<button class="link-btn notice-entry${unread ? ' has-new' : ''}" id="noticeBtn" title="${unread ? unread + ' 条未读消息' : '站内消息'}"><span class="nb-ico"><span class="ico">${ic('bell')}</span></span><span class="nb-dot"${unread ? '' : ' style="display:none"'}>${unread > 99 ? '99+' : unread}</span></button>` +
      `<button class="link-btn checkin-entry${ckDone ? ' is-done' : ' is-todo'}" id="checkinBtn"
         title="${ckDone ? `今天已签 · 连续 ${ck.streak || 0} 天 · 点开看进度和签到累计榜` : `每日签到领 ${ck.todayPoints || 5} 盏灯火，越签越多 · 点开签到`}"><span class="ck-label">${ckDone ? `已签` : `签到`}<span class="ck-plus num">+${ck.todayPoints || 5}</span></span><span class="ck-pts num" title="灯火余额，看明细走签到弹窗或头像菜单里的「灯光明细」">${lampPtsHtml(pts)}</span></button>` +
      `<div class="user-menu" id="userMenu">
        <button class="user-chip" id="userMenuBtn" title="个人菜单">${avaHtml(state.user.nickname || state.user.username || '?', state.user.avatar, 'uc-ava', true)} <span class="uc-name">${escapeHtml(state.user.nickname || state.user.username)}</span><svg class="um-caret" xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"></path></svg></button>
        <div class="user-dropdown" id="userDropdown">
          <a class="ud-item" href="/u/${encodeURIComponent(state.user.slug || state.user.id || state.user.username)}" data-nav>${ic('home', 15)} 我的主页</a>
          <!-- 2026-12-02 恢复：11-14 因为「主页有收藏 tab」撤掉了这条，但站长实测收藏帖子后仍在下拉里找入口。
               作品、帖子都收在 /favs 里，下拉补一个直达口，跟主页 tab 不冲突。 -->
          <button class="ud-item" id="favBtn">${ic('fav', 15)} 我的收藏</button>
          <a class="ud-item" href="/tasks" data-nav>${ic('gift', 15)} 任务中心${claimable ? `<span class="ud-pts">+${claimable}</span>` : ''}</a>
          ${state.user.dmBeta ? `<button class="ud-item" id="dmBtn">${ic('chat', 15)} 私信</button>` : ''}
          <div class="ud-sep"></div>
          <button class="ud-item" id="statsBtn">${ic('bars', 15)} 作品数据</button>
          <button class="ud-item" id="pointsBtn">${ic('lamp', 15)} 灯光明细<span class="ud-pts">${pts}</span></button>
          <button class="ud-item" id="promoBtn">${ic('promo', 15)} 推荐自己的作品</button>
          <a class="ud-item" href="/affiliate" data-nav>${ic('gift', 15)} 推广联盟</a>
          <div class="ud-sep"></div>
          <a class="ud-item" href="/settings" data-nav>${ic('gear', 15)} 账号设置</a>
          ${state.user.isAdmin ? `<a class="ud-item" href="/admin" target="_blank" rel="noopener" title="管理后台（新标签页打开）">${ic('shield', 15)} 管理后台</a>` : ''}
          <button class="ud-item ud-logout" id="logoutBtn">${ic('logout', 15)} 退出登录</button>
        </div>
      </div>`;
    // 下拉菜单：点 chip 开合，点外面 / Esc 关闭（document 监听只挂一次）
    const menu = $('userMenu');
    $('userMenuBtn').onclick = e => { e.stopPropagation(); menu.classList.toggle('open'); };
    menu.querySelectorAll('.ud-item').forEach(el => {
      el.addEventListener('click', () => menu.classList.remove('open'));
    });
    if (!document.__userMenuOutside) {
      document.__userMenuOutside = true;
      document.addEventListener('click', e => {
        const m = document.querySelector('.user-menu.open');
        if (m && !m.contains(e.target)) m.classList.remove('open');
      });
      document.addEventListener('keydown', e => {
        if (e.key === 'Escape') { const m = document.querySelector('.user-menu.open'); if (m) m.classList.remove('open'); }
      });
    }
    $('logoutBtn').onclick = doLogout;
    // 收藏 / 点赞入口（2026-12-02）：收藏重新挂回头像下拉——11-14 撤掉时默认「主页 tab 够用」，
    // 但 12-01 帖子收藏上线后站长截图反馈「收藏了找不到入口」，下拉是最顺手的直达位置。
    // 点赞保持撤下状态（/likes 独立页仍在，「我的」tiles 也有），这里只补收藏这一条。
    if ($('favBtn')) $('favBtn').onclick = toggleFavorites;
    $('statsBtn').onclick = () => openStats('data');
    if ($('dmBtn')) $('dmBtn').onclick = () => openInbox();
    // 灯光明细：PC 端原来只能从「我的」页（手机端）或分享成绩里的余额卡绕进去，
    // 顶栏的灯火数字反而点不出底账，这里给一个直达入口
    $('pointsBtn').onclick = () => openStats('points');
    // 推荐直达：点「推荐」直接弹兑换弹窗，不再先进推荐面板绕一层
    $('promoBtn').onclick = () => openRedeem();
    // 外观主题入口 2026-12-15 起移到 /settings 账号设置页（renderSettingsPage），不再在头栏
    // 签到独立成弹窗：签到卡 + 签到累计榜，不再和推荐混在一个弹窗里
    $('checkinBtn').onclick = () => openStats('checkin');
    $('noticeBtn').onclick = openNotices;
    // 昵称 / 密码 / 绑定 / 屏蔽这些设置项已收进独立页面 /settings（renderSettingsPage）。
    // 弹窗里改完都会走 renderAuthBox 刷新头部，这里顺手把开着的设置页行内状态（昵称、绑定、开关）一起刷掉
    const sv = $('settingsView');
    if (sv && sv.style.display === 'block') renderSettingsPage();
  } else {
    // 「登录 / 注册」按钮的点击走 authBox 上的事件委托（init 里绑一次）：
    // index.html 里 authBox 预置了同款按钮，游客刷新时首绘就有按钮，不用等 /api/me 回来才蹦出来
    box.innerHTML = '<button type="button" class="btn-ghost auth-open" id="loginEntry">登录 / 注册</button>';
  }
  // 2026-12-03：账户区每次重绘完立刻把发布按钮归位到中/EN 右边、铃铛左边。
  // 必须在 innerHTML 写入后同步调——首绘快照（restoreMeSnapshot）也走这条路径，
  // 用户第一帧就看到最终位置，不会「加载在最右、点一下跳中间」。节点由 09-bar.js 闭包持有。
  if (typeof mountPubIntoAuth === 'function') mountPubIntoAuth();
}

// 每日签到：领灯火（一轮由服务端 CHECKIN_REWARDS 决定，现在是 7 天 5/10/20/25/30/5/5），
// 断签时服务端会带 reset:true 回来，前端据此把「回到第 1 天」说清楚。成功后原地刷新顶部按钮状态
async function doCheckin(after) {
  if (!state.user) { openAuth('login'); return; }
  if (state.user.checkin && state.user.checkin.done) { showToast('今天已经签过了，明天再来'); return; }
  const btn = $('checkinBtn');
  if (btn) btn.disabled = true;
  try {
    const res = await fetch('/api/me/checkin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      // 服务端说「已签过」时响应里带最新签到状态，顺手纠正顶部按钮（防止页面状态过期）
      if (d && d.done && state.user) {
        state.user.checkin = d;
        if (typeof d.points === 'number') state.user.points = d.points;
        renderAuthBox();
      }
      throw new Error(d.error || '签到失败');
    }
    state.user.checkin = d;
    if (typeof d.points === 'number') state.user.points = d.points;
    renderAuthBox();
    trackAction('signin', { streak: String(d.streak || 1) });
    const nextReward = Array.isArray(d.schedule) ? d.schedule[d.dayInCycle % (d.cycle || 7)] : 0;
    // 梦蝶加成由服务端报 double / boostRate；前端只照着念，不自己按形象猜
    // （当前形象是本机偏好，不参与发灯火）。倍率写死会和服务端对不上，所以一律读后端。
    const perk = d.double ? `（梦蝶 ×${d.boostRate || 1.6}）` : '';
    // 断签这一下必须当场说清楚：用户最容易以为「断签后从第 5 天（20 盏）接着算」，
    // 实际是回到第 1 天、又是起步档。所以 reset 时单独给一句话，不和普通签到共用。
    if (d.reset) {
      showToast(`签到成功 +${d.reward} 盏${perk} · 中间断了一天，从第 1 天重新开始（之前拿到的不倒扣）${nextReward ? `，明天 +${nextReward} 盏` : ''}`, undefined, 'ok');
    } else {
      showToast(d.dayInCycle === d.cycle
        ? `签到成功 +${d.reward} 盏灯火${perk} · 连续 ${d.streak} 天，${d.cycle || 7} 天一轮拿满 ${Array.isArray(d.schedule) ? d.schedule.reduce((a, b) => a + b, 0) : ''} 盏`
        : `签到成功 +${d.reward} 盏灯火${perk} · 连续 ${d.streak} 天${nextReward ? `，明天 +${nextReward} 盏` : ''}`, undefined, 'ok');
    }
    if (typeof after === 'function') after(d);
  } catch (err) {
    if (btn) btn.disabled = false;
    showToast(err.message || '签到失败，请稍后再试', undefined, 'err');
  }
}

// 签到卡片（数据看板顶部那一块）：一键签到 + 一张「本周签到」小表 + 一键签到相关引导。
// 2026-11-19：站长嫌「连签奖励档位条」和「本周日历条」两排格子重复，合成一个表格——
// 表头是日一二三四五六，每格显示当天签没签；每天拿几盏的档位挪到表格标题的小字里，
// 信息不丢，但不再占两行。格子由服务端的 week 决定，前端不写死天数。
function checkinCardHtml(ck) {
  const cycle = ck.cycle || 7;
  const day = ck.dayInCycle || 1;
  const done = !!ck.done;
  const schedule = Array.isArray(ck.schedule) && ck.schedule.length === cycle
    ? ck.schedule
    : Array.from({ length: cycle }, () => ck.todayPoints || 5);   // 旧数据兜底
  // 到访那一笔：不需要动作就自动到账，写在签到上面，避免用户以为「只有签到才有灯火」
  const ar = ck.arrive || {};
  const arriveLine = ar.points
    ? `<div class="ck-arrive${ar.done ? ' is-done' : ''}">${ic('lamp', 14)}<span>每天打开站点自动 +${ar.points} 盏${ar.done ? '，今天已到账' : ''}——不用点，签到再额外领下面的</span></div>`
    : '';
  return `
    <div class="checkin-card${done ? ' is-done' : ''}">
      <div class="ck-head">
        <div class="ck-title"><span class="ico">${ic('checkin')}</span> 每日签到${ck.double ? `<span class="ck-double" title="领到梦蝶：手动签到和看视频补签都按 ×${ck.boostRate || 1.6} 发，连签档位不变">梦蝶 ×${ck.boostRate || 1.6}</span>` : ''}${ck.streak ? `<span class="ck-streak">连续 ${ck.streak} 天</span>` : ''}</div>
        <button type="button" class="checkin-go" id="checkinGo"${done ? ' disabled' : ''}>${done ? '今日已签 ✓' : `签到 +${ck.todayPoints || 5}`}</button>
      </div>
      ${ckWeekHtml(ck, schedule)}
      ${arriveLine}
      <div class="ck-tip">
        <div class="ck-legend"><span><b>✓</b>已签</span><span><b>✕</b>断签</span><span><b>?</b>暂无记录</span></div>
        <p>一轮 ${cycle} 天共 <strong>${schedule.reduce((a, b) => a + b, 0)}</strong> 盏、断签从头记；攒的灯火可换「推荐」曝光位，也可送给喜欢的作品。</p>
      </div>
      ${ckMakeupHtml(ck)}
      ${ckAdHtml(ck)}
    </div>`;
}

// 本周签到小表（日~六）：把原来的「连签奖励档位条」和「本周日历条」合二为一。
// 每格只讲「那天签没签」，每天几盏的档位放表头右侧小字，避免两排格子看起来重复。
// state: signed 已签 / missed 断了 / today 今天还没签 / future 还没到 / unknown 没数据。
function ckWeekHtml(ck, schedule) {
  const week = Array.isArray(ck && ck.week) ? ck.week : [];
  if (!week.length) return '';
  const ckEn = isEnLang();
  const DOW_EN = { '日': 'Sun', '一': 'Mon', '二': 'Tue', '三': 'Wed', '四': 'Thu', '五': 'Fri', '六': 'Sat' };
  const mark = { signed: '✓', missed: '✕', today: ckEn ? 'T' : '今', future: '·', unknown: '?' };
  const tip = ckEn
    ? { signed: 'checked in', missed: 'missed', today: 'today — tap the button above to check in', future: 'upcoming', unknown: 'no record' }
    : { signed: '已签到', missed: '断了', today: '今天，点上方按钮签到', future: '还没到', unknown: '暂无记录' };
  const heads = week.map(c => `<th class="${c.today ? 'is-today' : ''}">${ckEn ? (DOW_EN[c.dow] || c.dow || '') : (c.dow || '')}</th>`).join('');
  const cells = week.map(c => {
    const s = mark[c.state] != null ? c.state : 'unknown';
    const cls = ['ckw-cell', 'is-' + s];
    const date = String(c.date || '').slice(5).replace('-', '/');
    // 历史空洞里最早那天可以直接点着补（服务端只标这一天，补完再标下一天）
    if (c.patchable) cls.push('is-patchable');
    const title = c.patchable ? (ckEn ? `${c.date} · watch a video to make up` : `${c.date} 可看视频补签`) : `${c.date} ${tip[s]}`;
    return `<td class="${cls.join(' ')}"${c.patchable ? ` data-makeup-day="${c.date}" role="button" tabindex="0"` : ''} title="${title}"><span class="ckw-in"><b>${mark[s]}</b><i>${date}</i></span></td>`;
  }).join('');
  const signed = week.filter(c => c.state === 'signed').length;
  const cycle = ck.cycle || 7;
  const dayInCycle = ck.dayInCycle || 1;
  const sched = (Array.isArray(schedule) && schedule.length ? schedule : [5, 10, 20, 25, 30, 5, 5]).join('/');
  return `<div class="ck-week">
      <div class="ck-week-head">
        <span class="ck-week-label">本周签到 <em>已签 ${signed} 天</em></span>
        <span class="ck-week-cycle">本轮第 <b>${dayInCycle}</b>/${cycle} 天<span class="ck-week-sep"></span>每天 ${sched} 盏</span>
      </div>
      <table class="ck-week-tbl"><thead><tr>${heads}</tr></thead><tbody><tr>${cells}</tr></tbody></table>
    </div>`;
}

// 签到卡里的「看广告领灯火」：网页（尤其 PC）播不了微信激励视频，这一块只做一道门——
// 出小程序码把人送进「我的」页那张看视频卡，回来靠 /api/me/checkin 的 adReward.used 自动认账。
// 额度是服务端给的（每天 3 次、30/30/40 递增），这里只负责把「还剩几次」说清楚，不自己算规则。
function ckAdOnce(ck) {
  const ar = (ck && ck.adReward) || {};
  return Number(ar.each || ar.once || (Array.isArray(ar.schedule) ? ar.schedule[0] : 0)) || 30;
}

// 补签窄条（2026-11-18，11-26 扩到历史空洞）：断签才出现，讲清「补几天 / 补哪天 / 补完几盏 / 还剩几次」。
// 两种口径服务端用 mode 分开：gap=救正在断的链子（推进 last）；history=今天已签、补周历里的旧 ✕
// （last 不动，连签按补好的天数重算）。真正补签要进小程序看一支激励视频（网页播不了），回来轮询认账。
// 补不满（断太久 / 次数不够）时不给按钮——别让人白看一支广告，连签还是接不上。
function ckMakeupHtml(ck) {
  const m = (ck && ck.makeup) || {};
  const gap = Number(m.gap) || 0;
  if (!(gap > 0)) return '';
  const md = d => String(d || '').slice(5).replace('-', '/');
  const history = m.mode === 'history';
  if (!m.can) {
    const why = m.reason === 'quota'
      ? `最近 ${Number(m.window) || 7} 天只剩 ${Number(m.left) || 0} 次补签，补不满这段空档`
      : (history
        ? `这段旧缺勤 ${gap} 天，超过 ${Number(m.limit) || 3} 天补不回来了`
        : `断签 ${gap} 天，超过 ${Number(m.limit) || 3} 天就补不回来了`);
    const tail = history ? '，连签先按现有天数算' : '，今天签一下从第 1 天重新算';
    return `<div class="ck-makeup is-off">
        <span class="ck-makeup-ico">${ic('clock', 14)}</span>
        <span class="ck-makeup-txt">${why}${tail}</span>
      </div>`;
  }
  const head = history
    ? `<b>补 ${md(m.nextDay)} 起 ${gap} 天</b> · 先得 <b>+${Number(m.nextReward) || 0} 盏</b>，补完连签 ${Number(m.streakAfter) || 0} 天`
    : `<b>断签 ${gap} 天</b> · 补 ${md(m.nextDay)} <span style="white-space:nowrap">得 <b>+${Number(m.nextReward) || 0} 盏</b></span>，连签接着算`;
  return `
      <div class="ck-makeup">
        <span class="ck-makeup-ico">${ic('clock', 15)}</span>
        <span class="ck-makeup-txt">${head}<span class="ck-makeup-left">最近 7 天还能补 ${Number(m.left) || 0} 次${history ? ' · 周历里那格也能点' : ''}</span></span>
        <button type="button" class="ck-makeup-btn" id="ckMakeupBtn">看视频补签</button>
      </div>`;
}

function bindMakeupBtn(root) {
  const scope = root || document;
  const go = () => { if (!state.user) openAuth('login'); else openCheckinAdQr('makeup'); };
  const b = scope.querySelector('#ckMakeupBtn');
  if (b) b.onclick = go;
  scope.querySelectorAll('.ckw-cell.is-patchable').forEach(cell => { cell.onclick = go; });
}


// 「看视频领灯火」整块可隐藏（2026-11-17）：点「不再显示」记在本机（localStorage），
// 之后只留一行可恢复的小字——入口不能彻底消失，不然想用的人找不回来。
const CK_AD_HIDDEN_KEY = 'dm_ck_ad_hidden';
function ckAdHidden() {
  try { return localStorage.getItem(CK_AD_HIDDEN_KEY) === '1'; } catch { return false; }
}
function setCkAdHidden(v) {
  try {
    if (v) localStorage.setItem(CK_AD_HIDDEN_KEY, '1');
    else localStorage.removeItem(CK_AD_HIDDEN_KEY);
  } catch { /* 隐私模式存不了：本次会话内照样生效，刷新后回原状 */ }
}

function ckAdHtml(ck) {
  const ar = (ck && ck.adReward) || {};
  const once = ckAdOnce(ck);
  const limit = Number(ar.limit || (Array.isArray(ar.schedule) ? ar.schedule.length : 0)) || 3;
  const used = Math.max(0, Number(ar.used) || 0);
  const left = ar.left == null ? limit : Math.max(0, Number(ar.left) || 0);
  const total = Number(ar.total) || once * limit;
  const sched = Array.isArray(ar.schedule) && ar.schedule.length ? ar.schedule : Array.from({ length: limit }, () => once);
  const done = left <= 0;
  if (ckAdHidden()) {
    // 隐藏态：整卡收成一行小字，还套着 .ck-ad 外壳（refreshCkAdBlock 按 .ck-ad 原地重画，外壳不能换名）
    return `
    <div class="ck-ad is-off">
      <div class="ck-ad-off">「看视频领灯火」已隐藏 <button type="button" class="ck-ad-show" id="ckAdShow">显示回来</button></div>
    </div>`;
  }
  // 价目三格：已领的涂黑、下一个描橙边、最后一档上暖黄——和签到 7 天进度条一个思路，进度条本身就是价目表
  const step = (amt, i) => {
    if (!amt) return '';
    const label = i < used ? '已领' : (i === used && !done ? '下一个' : (i === sched.length - 1 ? '最后一档' : '待领'));
    const cls = i < used ? ' is-done' : (i === used && !done ? ' is-next' : (i === sched.length - 1 ? ' is-last' : ''));
    return `<span class="ck-ad-step${cls}"><b>+${amt}</b><i>${label}</i></span>`;
  };
  return `
    <div class="ck-ad${done ? ' is-done' : ''}">
      <div class="ck-ad-head">
        <span class="ck-ad-ico">${ic('fire', 15)}</span>
        <b>看视频领灯火</b>
        <span class="ck-ad-badge">${done ? '已领完' : `还剩 ${left} 次`}</span>
        <button type="button" class="ck-ad-hide" id="ckAdHide" title="这块卡片收起后不再显示，可随时在这里恢复">不再显示</button>
      </div>
      <div class="ck-ad-sub">${done
        ? `每天 ${limit} 次都领完了，明天 0 点刷新`
        : `每天 ${limit} 次，单日最高 ${total} 盏，0 点刷新`}</div>
      <div class="ck-ad-steps">${sched.map(step).join('')}</div>
      <button type="button" class="ck-ad-go" id="ckAdBtn"${done ? ' disabled' : ''}>${done ? '今日已领完' : `看视频 +${once} 盏`}</button>
      <div class="ck-ad-note">看完一整支视频才到账，中途放弃不算 · 扫码进小程序看，回来自动认账</div>
    </div>`;
}

// 签到卡里的看广告按钮：未登录先去登录（灯火记在账号上），登录了才出码。
// 顺带绑「不再显示 / 显示回来」这对开关：切换后按当前签到状态原地重画整块。
function bindCkAdBtn(root) {
  const scope = root || document;
  const b = scope.querySelector('#ckAdBtn');
  if (b) b.onclick = () => { if (!state.user) openAuth('login'); else openCheckinAdQr(); };
  const h = scope.querySelector('#ckAdHide');
  if (h) h.onclick = () => { setCkAdHidden(true); refreshCkAdBlock((state.user && state.user.checkin) || {}); };
  const s = scope.querySelector('#ckAdShow');
  if (s) s.onclick = () => { setCkAdHidden(false); refreshCkAdBlock((state.user && state.user.checkin) || {}); };
}

// 看广告到账后把签到卡里那一块原地重画（弹窗开着时也顺带更新「还剩几次」）
function refreshCkAdBlock(ck) {
  document.querySelectorAll('.checkin-card .ck-ad').forEach(el => {
    const tmp = document.createElement('div');
    tmp.innerHTML = ckAdHtml(ck);
    const node = tmp.firstElementChild;
    el.replaceWith(node);
    bindCkAdBtn(node);
  });
}

// 签到累计榜（推荐面板里的小榜）：按累计签到灯火排，前 5 名，自己不在榜内就补一行真实名次。
// 和「灯火达人榜」分开口径：那张榜比带来多少人，这张比来得有多勤，新人签几次也能露脸。
function checkinBoardHtml(list, rank) {
  const rows = Array.isArray(list) ? list : [];
  const me = (state.user && state.user.username) || '';
  const rk = rank || { rank: 0, points: 0, totalRanked: 0 };
  const top = rows.slice(0, 5);
  const inTop = top.some(r => r.username === me);
  // 整行就是站内链接：当前页跳作者主页（data-nav 惯例），PC 想 new tab 的人 Ctrl+点 / 中键自己来
  const row = (b, mine) => `
        <a class="board-row${mine ? ' is-me' : ''}" href="/u/${encodeURIComponent(b.uid || b.username || me)}" data-nav>
          <span class="board-rank${b.rank <= 3 ? ' top' : ''}">${b.rank}</span>
          <span class="board-name">${escapeHtml(b.name)}${mine ? '<i class="ck-you">你</i>' : ''}</span>
          <span class="board-num">${b.days ? `累计签到 ${b.days} 天` : '—'}</span>
          <b class="board-pts">${b.points}<i>灯火</i></b>
        </a>`;
  const body = top.length
    ? top.map(b => row(b, b.username === me)).join('')
    : '<div class="board-row"><span class="board-name">还没有人签到，今天签一次就是榜一</span></div>';
  // 前 5 里没有我：底下补一行自己的真实名次，别让人只看得见别人
  const mineRow = (!inTop && rk.rank > 0)
    ? '<div class="ck-board-gap">⋯</div>' + row({
        rank: rk.rank,
        name: (state.user && (state.user.nickname || state.user.username)) || '你',
        points: rk.points,
        days: rk.days || (state.user && state.user.checkin && state.user.checkin.days) || 0
      }, true)
    : '';
  const foot = rk.rank > 0
    ? `你目前第 <b>${rk.rank}</b> 名 · 累计 ${rk.points} 盏${rk.totalRanked ? `，共 ${rk.totalRanked} 人上榜` : ''}`
    : '你还没签过到，今天签一次就能上榜（第 1 天 +2 盏）。';
  return `
    <div class="ck-board">
      <div class="stats-works-head">签到累计榜</div>
      <p class="board-note">按<b>累计签到拿到的灯火</b>排名，断签只清连续天数、不清累计——每天点一下，累计就多一点。</p>
      <div class="board-list">${body}${mineRow}</div>
      <p class="ck-board-foot">${foot}</p>
    </div>`;
}

function openAuth(mode = 'login', thenPublish = false) {
  ensureInteractiveSetups();
  pendingPublish = thenPublish;
  switchAuth(mode);
  showModal(authModal);
  setTimeout(() => authModal.querySelector(mode === 'login' ? '#loginForm input' : '#registerForm input').focus(), 50);
}

function switchAuth(mode) {
  $('authTitle').textContent = mode === 'login' ? '登录造梦橱窗' : '注册造梦橱窗';
  $('loginForm').style.display = mode === 'login' ? 'block' : 'none';
  $('registerForm').style.display = mode === 'register' ? 'block' : 'none';
  setLoginErr('');                       // 切换视图清掉上一次的报错
  setRegUserErr('');                     // 用户名逐条提示同样清空，别留着上次的红字
  const upgrade = $('loginUpgrade'); if (upgrade) upgrade.style.display = 'none';
  // 2026-11-30：注册弹窗顶部那句「注册就能投稿 · 昵称先给一个，不满意点「换一个」」去掉——
  // 投稿入口和昵称旁的「换一个」按钮已经把这两件事说清楚了，重复一遍是废话。
  // 整块藏掉而不是只清空文字：.form-hint 自带底色和内边距，空着会留一条蓝带。登录弹窗文案保留。
  const hint = $('authHint');
  if (hint) {
    hint.textContent = mode === 'login' ? '登录后才能投稿 · 作品上显示的是你的昵称，随时能改' : '';
    hint.style.display = mode === 'login' ? '' : 'none';
  }
  // 2026-12-16：昵称不再默认预填——留空即必填，想要随机名就自己点「随机」按钮。
  // 之前进注册页就自动塞一个随机名，用户没定过就带着别人的观感去投稿，站长要求改成手动触发。
  if (mode === 'register') {
    // 强制拉一次短信通道状态：后台开关随时会被打开，缓存里那个 false 会让注册页少两栏
    try { refreshRegSmsRow(true); } catch { /* 状态拿不到就保持现状 */ }
  }
}

// 未登录投稿：先问「注册（免审直发）还是匿名（需审核）」
let submitChoiceResolve = null;
function askSubmitChoice() {
  return new Promise(resolve => {
    // 实名核验开启后，匿名投稿会被服务端拒绝（未核验用户不得对外发布），
    // 所以不再给「匿名」这个选项，直接走注册/登录，避免用户选完才发现发不出去。
    // 现拉状态：后台开关可能刚被打开，页面里缓存的那个 false 会让用户白填一遍再被拒。
    smsStatus(true).then(st => {
      if (st && st.required) { resolve('auth'); return; }
      submitChoiceResolve = resolve;
      showModal(submitChoiceModal);
    }).catch(() => {
      submitChoiceResolve = resolve;
      showModal(submitChoiceModal);
    });
  });
}
function closeSubmitChoice(result) {
  hideModal(submitChoiceModal);
  const r = submitChoiceResolve;
  submitChoiceResolve = null;
  if (r) r(result);
}
function setupSubmitChoice() {
  $('choiceRegister').onclick = () => closeSubmitChoice('auth');
  $('choiceAnon').onclick = () => closeSubmitChoice('anon');
  $('choiceCancel').onclick = () => closeSubmitChoice('cancel');
  // 微信扫码一键投稿：扫码登录会自动建号（无需填注册表单），登录后接着填好的表单发。
  // 和「注册 / 登录，免审直发」分开一条路：这条不重置表单，图片还在，扫完就能点提交。
  const wxChoice = $('choiceWxScan');
  if (wxChoice) wxChoice.onclick = () => {
    closeSubmitChoice('wxscan');
    keepUploadOnAuth = true;
    saveUploadDraft();                 // 兜底：万一中途关掉弹窗，草稿还在
    pendingPublish = true;
    switchAuth('login');
    showModal(authModal);
    startWxScanLogin();
  };
  bindMaskClose(submitChoiceModal, () => closeSubmitChoice('cancel'));
}

// 微信等 OAuth 建的临时号（还没设密码）：登录成功后主动弹一次「账号与密码」引导完善。
// 防骚扰：本机每个账号只主动弹一次（localStorage 记账），关掉不再弹，入口始终在用户菜单里。
function maybeNudgePassSetup() {
  const u = state.user;
  if (!u || u.passSet !== false) return;
  const key = 'dm_pass_nudge_' + (u.username || u.id);   // 统一用 username 作键：afterAuth 响应里没有 id，用 id 会和 loadMe 的键对不上，导致刷新后重复弹
  try {
    if (localStorage.getItem(key)) return;
    localStorage.setItem(key, '1');
  } catch { /* 隐私模式拿不到 localStorage 就不主动弹 */ return; }
  // 等欢迎 toast 先说完话再弹，别两个叠在一起
  setTimeout(() => {
    // 用户正忙着投稿（投稿弹窗开着）就先不打扰，入口始终在用户菜单里
    if (uploadModal && uploadModal.style.display !== 'none') return;
    // 「这些作品是你投的吗」正开着：先让 TA 处理认领，设密码的引导下次登录再弹
    if ($('ipClaimModal') && $('ipClaimModal').style.display === 'flex') return;
    if (state.user && state.user.passSet === false && $('passModal') && $('passModal').style.display !== 'flex') {
      openPassModal();
    }
  }, 2300);
}

// ---------- 每天首次访问自动弹签到框（2026-12-11）----------
// 站长需求：签到弹窗里给个开关，开了以后每天第一次打开站点自动弹签到框；默认关，不弹。
// 偏好记本机 localStorage（跟「看视频领灯火」隐藏开关同路子，不占服务端），隐私模式读不到就当关。
const CK_AUTO_POPUP_KEY = 'dm_ck_auto_popup';
const CK_AUTO_POPUP_DAY_KEY = 'dm_ck_auto_popup_day';   // 记上次真弹的本地日期，同一天不再弹
function ckAutoPopupOn() {
  try { return localStorage.getItem(CK_AUTO_POPUP_KEY) === '1'; } catch { return false; }   // 默认不弹
}
function setCkAutoPopupOn(v) {
  try {
    if (v) localStorage.setItem(CK_AUTO_POPUP_KEY, '1');
    else localStorage.removeItem(CK_AUTO_POPUP_KEY);
  } catch { /* 隐私模式存不了：本次会话内按 checkbox 状态走 */ }
}
function localDayStr() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
// 每天首次进站自动弹签到：没登录 / 开关关 / 今天弹过都不弹。
// 真弹之前先让开其它弹窗（密码引导 2300ms、认领、投稿续填、作品整页），避免叠窗打架。
// 日期只在真弹那一刻写：被别的弹窗挡住就下次访问再试，仍算「当天首次」。
function maybeAutoOpenCheckin() {
  if (!state.user || !ckAutoPopupOn()) return;
  let last = '';
  try { last = localStorage.getItem(CK_AUTO_POPUP_DAY_KEY) || ''; } catch { return; }
  const today = localDayStr();
  if (last === today) return;
  setTimeout(() => {
    if (!state.user || modalStack.length) return;                       // 有别的弹窗开着就不抢
    if (document.body.classList.contains('on-work')) return;           // 正在看作品整页，别打断
    // 2026-12-21：openStats 12-12 拆包后只活在 grow 懒加载分包里（主包没有它），3.2s 时
    // 分包常还没加载完 → ReferenceError 弹窗永远不弹；以前又先写了「今天已弹」标记，
    // 导致删了 day 再刷新也弹不出来。改成先等分包就绪再弹，确认能调才写标记。
    const pop = () => {
      if (!state.user || modalStack.length) return;                     // 等包期间可能开了别的弹窗
      if (document.body.classList.contains('on-work')) return;
      if (typeof openStats !== 'function') return;                      // 分包加载失败：不写标记，下次访问再试
      // 2026-12-21：ensureInteractiveSetups 平时挂在首次 pointerdown 上，自动弹时用户还没点过页面，
      // statsModal 引用还是 null → openStats 里 showModal(statsModal) 空转，弹窗照样出不来，先手动初始化。
      ensureInteractiveSetups();
      if (!statsModal) return;
      try { localStorage.setItem(CK_AUTO_POPUP_DAY_KEY, today); } catch { /* 存不了就本次会话不重复弹 */ }
      openStats('checkin');
    };
    // 2026-12-29：主包已有 openStats 门面占位（01-core），typeof 恒为 function，不能再靠它
    // 判断分包就绪；直接按 ZMLazy.has('grow') 等分包到了再弹，失败则不写当日标记。
    if (typeof ZMLazy !== 'undefined' && !ZMLazy.has('grow')) ZMLazy.need('grow').then(pop).catch(() => {});
    else pop();
  }, 3200);
}

// 「我的」页正开着就重画：移动端登录入口和退出入口都在「我的」页里，
// 登录/退出后不重画的话页面会一直停在旧视图（登录完还显示「登录造梦橱窗」）
async function refreshMeViewIfActive() {
  const meView = $('meView');
  if (!meView || meView.style.display === 'none') return;
  await loadMe();   // 登录：补齐 checkin/points/worksCount（登录响应里没有）；退出：拿回未登录态
  renderMePage();
}

async function afterAuth(data, via) {
  // Umami 转化事件（2026-12-18）：注册/登录是漏斗关键节点，服务端只记账号表、不留行为来源。
  trackUmami(via === 'register' ? 'signup_success' : 'login_success', {
    via: via === 'register' ? 'register' : (data.created ? 'wxscan_new' : 'login')
  });
  state.user = {
    id: data.id || '', username: data.username, nickname: data.nickname || '',
    // 登录响应里可能没有头像（走 afterAuth 的接口不止 /api/me），缺了就当首字母，
    // 下一次 loadMe 会补上真实值
    avatar: data.avatar || '', avatarSrc: data.avatarSrc || '', avatarSrcLabel: data.avatarSrcLabel || '',
    noticePrefs: data.noticePrefs || { announce: true, cats: {} },   // 消息提示偏好（登录/注册响应里带回来）
    // 登录响应（/api/login、微信扫码轮询）必须带 passSet / 别名：这里不走 loadMe，
    // 缺了 passSet 会把没设过密码的 OAuth 临时号误判成已设密码，弹窗里冒出「当前密码」
    passSet: data.passSet !== false,
    alias: data.alias || '',
    aliasNextAt: Number(data.aliasNextAt || 0),
    // 自动建的临时号才允许设/改登录名；网页版正常注册的账号（有账号名 + 密码）不给这个入口
    tempAcct: data.tempAcct === true,
    wechat: data.wechat || null
  };
  state.favs = Array.isArray(data.favs) ? data.favs : [];
  renderAuthBox();
  // 2026-12-02：登录响应现在带头像了，快照同步写一份；否则下次刷新首绘还是旧的首字占位。
  saveMeSnapshot();
  // 2026-12-02：在 /promote 页点「先登录」成功后，正文还是进页时画的游客引导，
  // 站头变了正文没变；这里按新登录态补画投放面板（函数内部自带游客/登录两种态）。
  // 2026-12-12 拆包：这几个重画函数在 grow 分包里，登录态变化时包可能还没到。
  // call() 在包没到时会返回 false 安静跳过——route() 会等包到了再整页重画一次，不会漏。
  if (zmPath() === '/promote') ZMLazy.call('grow', 'loadRedeemPanel');
  if (zmPath() === '/lamp-shop') ZMLazy.call('grow', 'loadLampShop');   // 灯火小铺：登录态变了要重画（游客引导 ↔ 商品卡）
  if (zmPath() === '/affiliate') ZMLazy.call('grow', 'renderAffiliatePage');
  if (zmPath() === '/wallet') ZMLazy.call('grow', 'renderWalletPage');
  // 2026-12-11：标签条候选池按账号取（following / dismissed 都在里面），换了身份必须作废重画；
  // 不作废的话游客态那批「+ 关注」会挂到登录后，刚关注完的标签又在条上出现一次。
  try {
    if (typeof resetWtagCache === 'function') resetWtagCache();
    if (typeof syncHomeWtagStrip === 'function') syncHomeWtagStrip();
    if (typeof mountDiscWtagStrip === 'function') mountDiscWtagStrip();
  } catch { /* 标签条非关键路径，失败不影响登录 */ }
  hideModal(authModal);
  const gnb = $('guestNoticeBar'); if (gnb) gnb.hidden = true;   // 登录后走铃铛，收起游客公告条
  showToast(data.invited
    ? `欢迎，${data.nickname || data.username}！你的邀请人获得了 +${data.invitePoints} 盏灯火`
    : `欢迎，${data.nickname || data.username}！`, undefined, 'ok');
  // 2026-12-22 站长定：注册成功后温和提醒一次绑邮箱（非强制，不拦注册/投稿）。
  // 忘了密码只有「邮箱找回 / 微信验证重设」两条自助路，绑邮箱的号很少（734 个号里 31 个）。
  if (via === 'register') maybeNudgeBindEmail();
  // 2026-12-22 注册即手机实名：微信扫码/一键新建的号（data.created）没有手机号，先引导补齐；
  // 用户关掉也不放行发布——publishGate 仍会硬拦。
  if (via !== 'register' && data.created) {
    smsStatus(true).then(st => {
      if (st && st.required && !st.bound) {
        showBindModal(`按《网络安全法》要求，新注册账号需完成手机号实名核验。验证一次永久有效${Number(st.bonus) > 0 ? `，通过后还有 ${st.bonus} 盏灯火奖励` : ''}。`);
      }
    }).catch(() => {});
  }
  // 登录/注册成功后立刻拉一次站内消息：点亮铃铛 + 按指纹去重弹提示（toastFreshNotices）。
  // 不拉的话要等最长 60 秒的轮询。弹不弹、弹几条统一由指纹判断，不再在这里按未读数无条件弹。
  loadNotices(true);
  // 先把本机旧收藏并入账号，再补上登录前点的那颗星
  await mergeLocalFavs();
  if (pendingFavId) {
    const id = pendingFavId;
    pendingFavId = null;
    if (!isFav(id)) {
      const added = await toggleFav(id);
      if (added) showToast('已加入收藏', undefined, 'ok');
    }
    paintFavButtons(id);
    renderDetailFav(id);
  }
  // 2026-12-28：未登录点关注创作者 / 关注合集 / 追更 / 收藏帖子时记下的意图，登录成功后自动补做
  // （收藏作品走上面 pendingFavId 那条老路，这里只补它没覆盖的动作）
  try { await runPendingAuthIntent(); } catch { /* 补做失败不影响登录 */ }
  // 详情弹窗如果开着，刷新一次：评论区、编辑/删除按钮、认领入口等依赖登录态的内容
  loadMyClaims().then(() => {
    if (detailModal.style.display === 'flex' && state.currentWork) {
      openWork(state.currentWork.id, false);
    }
  });
  if (pendingPublish) {
    pendingPublish = false;
    if (keepUploadOnAuth) {
      keepUploadOnAuth = false;
      // 微信扫码这条路径没离开过页面：表单和图片原样留着，只把署名/预览切到登录态。
      // 走账号密码 / GitHub 的路径还是会 reset + 恢复草稿，保持老行为不动。
      refreshUploadAfterAuth();
    } else {
      resetUploadForm();
      const restored = restoreUploadDraft();
      openSubmissionForm();
      if (restored) showToast('已恢复上次未提交的草稿（图片需重新选择）', undefined, 'ok');
    }
  }
  // 登录/注册成功立刻重画「我的」页（正开着的话），别让人登录完还看着未登录视图
  await refreshMeViewIfActive();
  // 收藏/点赞独立页正开着的话，登录后把列表补上（未登录进来时是空壳）
  if (zmPath() === '/favs') showFavTab(favTab);
  else if (zmPath() === '/likes') loadLikedPage();
  else if (zmPath() === '/following') loadFollowPage();
  // 微信等 OAuth 建的临时号：登录成功后主动弹一次「账号与密码」引导完善
  maybeNudgePassSetup();
  // 登录响应里没有奖励/任务状态（那要算一遍任务板）：补一条轻请求，任务角标和 +200 文案才不会缺席
  refreshTaskState();
  // 从作品链接带着认领暗号来的：点过确认、登录/注册一成功就当场认领（不用再回链接点一次）
  if (state.pendingCodeClaim) await runCodeClaim();
  // 从投稿进度页带着凭据来的：登录/注册一成功就把那件匿名作品认到名下
  if (state.pendingClaim) await runPendingClaim();
  // 游客在发现页分类编辑里选了「注册/登录后同步」：登录一成功就把那份设置写进账号
  if (pendingDiscLayout) { const l = pendingDiscLayout; pendingDiscLayout = null; postDiscLayout(l); showToast('分类设置已同步到账号', undefined, 'ok'); }
  // 匿名投过稿、但当时没账号：按投稿 IP 认出来问一句「这些是你投的吗」，确认即当场归属
  await maybeOfferIpClaim();
  // 2026-12-29 站长定：昵称不占注册表单，注册成功后再弹一次补全（可随机 / 自填 / 跳过）。
  // 放最后并稍延迟：让投稿、认领等已排队的弹窗先开，昵称弹窗落在最上层，不打断它们。
  if (via === 'register' && state.user && !state.user.nickname) {
    setTimeout(() => { try { openNickSetupModal(); } catch { /* 模板没就绪就不弹 */ } }, 300);
  }
}

async function doLogout() {
  await fetch('/api/logout', { method: 'POST' });
  state.user = null;
  state.favs = [];
  state.myClaims = [];
  applySiteWallpaper('');
  renderAuthBox();
  // 2026-12-02：在 /promote 页退出后正文也得退回游客态，别留着上一账号的算价卡和作品列表
  // 2026-12-12 拆包：这几个重画函数在 grow 分包里，登录态变化时包可能还没到。
  // call() 在包没到时会返回 false 安静跳过——route() 会等包到了再整页重画一次，不会漏。
  if (zmPath() === '/promote') ZMLazy.call('grow', 'loadRedeemPanel');
  if (zmPath() === '/lamp-shop') ZMLazy.call('grow', 'loadLampShop');   // 灯火小铺：登录态变了要重画（游客引导 ↔ 商品卡）
  if (zmPath() === '/affiliate') ZMLazy.call('grow', 'renderAffiliatePage');
  if (zmPath() === '/wallet') ZMLazy.call('grow', 'renderWalletPage');
  // 2026-12-11：退出后标签条要退回游客口径（无关注 / 无 × 记录），同上，作废候选池再重画。
  try {
    if (typeof resetWtagCache === 'function') resetWtagCache();
    if (typeof syncHomeWtagStrip === 'function') syncHomeWtagStrip();
    if (typeof mountDiscWtagStrip === 'function') mountDiscWtagStrip();
  } catch { /* 标签条非关键路径，失败不影响退出 */ }
  saveMeSnapshot();   // 退出即清快照，下次刷新首绘直接是「登录 / 注册」
  refreshDraftHint(); // 草稿挂在账号上，退出后角标必须收掉（否则下一个人会看到别人的份数）
  showToast('已退出登录');
  loadGuestNotices();  // 退出后又变回游客：公告条重新挂出来（已关过的不再弹）
  await refreshMeViewIfActive();   // 退出入口在「我的」页里，同步重画回未登录视图
  // 星标依赖登录态，退出后同步刷新当前列表
  if (zmPath() === '/') loadWorks();
  if (zmPath() === '/favs') showFavTab(favTab);
  else if (zmPath() === '/likes') loadLikedPage();
  else if (zmPath() === '/following') { $('followList').innerHTML = ''; $('followEmpty').style.display = 'block'; }
  if (detailModal && detailModal.style.display === 'flex' && state.currentWork) {
    renderDetailFav(state.currentWork.id);
    openWork(state.currentWork.id, false); // 评论区、认领入口等也依赖登录态
  }
}

async function loadMe() {
  try {
    const data = await (await fetch('/api/me')).json();
    state.user = data.username
      ? { id: data.id || '', username: data.username, nickname: data.nickname || '',
          avatar: data.avatar || '', avatarSrc: data.avatarSrc || '', avatarSrcLabel: data.avatarSrcLabel || '',
          checkin: data.checkin || {}, points: data.points || 0,
          adSeen: data.adSeen || {},   // 「看广告」行为记录 { scene: { done, count, at } }：网页据此放行/引导，与灯火无关
          arrive: data.arrive || {},   // 今日到访那 2 盏（given=true 表示这一趟刚发）
          unreadNotices: Number(data.unreadNotices || 0),   // 顶部铃铛未读数
          worksCount: Number(data.worksCount || 0),   // 带上签到状态、积分和作品数，顶部按钮 / 注销弹窗要用
          followingCount: Number(data.followingCount || 0),   // 我关注了几位创作者（「我的」页那颗数字）
          followerCount: Number(data.followerCount || 0),     // 有几个人关注我（作者页 / 以后的消息用）
          passSet: data.passSet !== false,            // false = OAuth 建的号（GitHub / Google）还没设过密码
          isSiteOwner: data.isSiteOwner === true,     // 站长标记：编辑弹窗据此隐藏承诺勾选框
          dmBeta: data.dmBeta === true,               // 私信开关（2026-11-19 起默认全开）：false = 站长收口回内测，前端收起 5 处入口
          isAdmin: data.isAdmin === true,             // 管理员标记（站长或名单管理员）：头像下拉据此显隐「管理后台」入口
          alias: data.alias || '',                    // 登录别名（自己起的好记登录名）
          aliasNextAt: Number(data.aliasNextAt || 0),
          // 微信/OAuth 自动建的临时号：「账号与密码」弹窗里才给登录名栏（正式账号只改密码）
          tempAcct: data.tempAcct === true,
          // 实名核验状态（手机号只下发 true/false + 脱敏号，完整号码不出接口）：
          // 投稿 / 酒馆 / 私信这些发布动作前，false 的在这里弹绑手机窗
          hasPhone: data.hasPhone !== false,
          // 脱敏手机号（2026-12-29）：设置页「更换手机号」行展示当前绑定用
          phoneMasked: data.phoneMasked || '',
          // 预留态（2026-11-19）：填过手机号但还没验证。true 时「我的」页入口改成「已预留」
          phoneKept: data.phoneKept === true,
          // 首次核验通过的灯火额度：服务端下发，后台改数字这里跟着变，别在前端写死 300
          phoneBonus: Number(data.phoneBonus || 0),
          // 个性地址（作者页 /u/<自定义>）：slug 空 = 还在用 /u/账号id；
          // slugEligible 由服务端按「有已上线作品」现算，前端只拿它切提示文案，不当授权用
          slug: data.slug || '',
          slugPath: data.slugPath || '',
          slugNextAt: Number(data.slugNextAt || 0),
          slugEligible: data.slugEligible === true,
          links: Array.isArray(data.links) ? data.links : [],   // 我的链接（GitHub/知乎/…），作者主页档案行下面那排
          bio: data.bio || '',   // 个人介绍：作者主页档案区那段纯文本
          hideWorks: data.hideWorks === true,   // 主页作品隐藏：别人打开 /u/xxx 只看得到档案
          siteWallpaper: data.siteWallpaper || '',   // 整站壁纸：只对自己生效，空串 = 没选
          noticePrefs: data.noticePrefs || { announce: true, cats: {} },   // 消息提示偏好（屏蔽后仍收消息、不弹窗）
          discLayout: (data.discLayout && typeof data.discLayout === 'object')   // 发现页分类自定义（游客记本机、登录记账号）
            ? { order: Array.isArray(data.discLayout.order) ? data.discLayout.order : [],
                hidden: Array.isArray(data.discLayout.hidden) ? data.discLayout.hidden : [] }
            : null,
          wechat: data.wechat || null,
          github: data.github || null,
          // 绑定 GitHub 的一次性奖励状态（服务端 ghBindBonusState）：{ points, claimed, bindable, setup }
          // 白名单拼对象，漏了这一行前端永远读不到，绑定弹窗就只剩一句干巴巴的「绑定 GitHub」
          ghBindBonus: data.ghBindBonus || null,
          // 微信那一笔（服务端 wxBindBonusState）与「完善账号」那一笔：任务页 / 设置页 / 密码弹窗都要用
          wxBindBonus: data.wxBindBonus || null,
          setupBonus: data.setupBonus || null,
          // 任务中心还有多少盏没领：下拉菜单、「我的」页、任务页角标都用它
          taskClaimable: Number(data.taskClaimable || 0),
          google: data.google || null }
      : null;
    state.providers = (data && data.providers) || {};
    state.favs = Array.isArray(data.favs) ? data.favs : [];
    state.blocked = Array.isArray(data.blocked) ? data.blocked : [];
    state.blockedUsers = Array.isArray(data.blockedUsers) ? data.blockedUsers : [];
    applySiteWallpaper(data.siteWallpaper || '');   // /api/me 回来后按账号真值校准
  } catch { state.user = null; state.providers = {}; state.favs = []; state.blocked = []; state.blockedUsers = []; applySiteWallpaper(''); }
  await loadMyClaims();
  if (state.user) await mergeLocalFavs(); // 本机遗留的旧收藏（换设备/重新登录都会补一次）
  applyAuthProviders();
  renderAuthBox();
  saveMeSnapshot();   // 登录态有变（登录/退出/灯火数变动）就更新快照，供下次刷新首绘用
  refreshDraftHint();   // 登录态一变就重新数草稿：刷新后不打开表单也能看见「还有几份」
  // 到访奖励：每天第一次打开站点，服务端在 /api/me 里自动发 2 盏，不用点任何按钮。
  // 只在真的发放那一趟提示（given 由服务端给），否则每次刷新都会弹。
  if (state.user && state.user.arrive && state.user.arrive.given) {
    showToast(`欢迎回来，今天到访 +${state.user.arrive.points || 2} 盏灯火`, 3600, 'ok');
  }
  // 每天首次访问自动弹签到框（开关默认关，开了才弹）；自己会避开其它弹窗和作品整页
  maybeAutoOpenCheckin();
  // 刷新页面 / OAuth 回跳建立的登录态同样要引导：临时号主动弹一次「账号与密码」
  maybeNudgePassSetup();
  // 直接打开 /tasks 时 route() 跑在登录态之前（先画了游客态），接口回来后补画一次
  if (zmPath() === '/tasks') renderTasksPage();
  if (zmPath() === '/affiliate') ZMLazy.call('grow', 'renderAffiliatePage');
  if (zmPath() === '/wallet') ZMLazy.call('grow', 'renderWalletPage');
}

// 第三方登录入口是否显示：服务端配置了 clientId/secret 才亮出来，
// 否则点了也只会报「未配置」，不如藏起来。GitHub / Google 各自独立开关。
function applyAuthProviders() {
  const ghOn = !!(state.providers && state.providers.github);
  const gOn = !!(state.providers && state.providers.google);
  const wxOn = !!(state.providers && state.providers.wechat);
  // 手机端：微信登录保留——码是小程序码，手机上可以「长按保存到相册 → 微信扫一扫从相册识别」
  // （微信内打开还能长按直接识别，一步跳小程序确认）。GitHub 不放：用户群是创作者不是开发者，
  // 手机浏览器跳 GitHub 授权要输密码/两步验证，转化极低。Google 是整页跳转授权，手机上没障碍。
  const onMobile = window.innerWidth <= 640;
  const ghShow = ghOn && !onMobile;
  const wxShow = wxOn;
  const box = $('authOauth');
  if (box) box.style.display = (ghShow || gOn || wxShow) ? '' : 'none';
  const ghBtn = $('ghLoginBtn');
  if (ghBtn) ghBtn.style.display = ghShow ? '' : 'none';
  const gBtn = $('gLoginBtn');
  if (gBtn) gBtn.style.display = gOn ? '' : 'none';
  const wxBtn = $('wxScanBtn');
  if (wxBtn) wxBtn.style.display = wxShow ? '' : 'none';
  // 站内没配微信登录时，投稿选择弹窗里那条「微信扫码投稿」也别亮着（11-27）
  const wxChoiceBtn = $('choiceWxScan');
  if (wxChoiceBtn) wxChoiceBtn.style.display = wxOn ? '' : 'none';
  if ((ghShow || gOn || wxShow) && window.Icons) Icons.hydrate(box);   // 弹窗是隐藏状态时插入的 SVG 占位，这里补渲染
}

// ---------- 站内消息 ----------
// 铃铛里不再是「一锅炖」：顶部按 系统 / 投放 / 灯火 / 消息 / 营销 分栏（营销垫底），各自算未读。
// 2026-11-13：分栏原叫「广告」，和右侧站方群发的「营销」容易混——这一栏装的其实是
// 自己那单推荐位在走流程（上线 / 排队 / 投完 / 被撤），改成「投放」，落点是「我的位子」而不是广告业务。
// 分区口径由服务端下发（notice.cat），这里只留一份兜底表给老接口 / 本地缓存的旧数据用。
let noticeTimer = null;
let noticeItems = [];
let noticeLoadSeq = 0;                 // 已读结算开始时作废在途刷新，避免旧未读回刷
let noticeReadChain = Promise.resolve(); // 连续切栏时串行结算，避免两次请求互相覆盖本地状态
let noticeCat = 'all';                 // 当前分栏
let noticeCounts = {};                 // { [cat]: { n, u } } 条数与未读数

const NOTICE_TABS = [
  { key: 'all',    name: '全部', icon: 'bell',      title: '还没有消息',     empty: '灯火有变动、站长回信或有新活动，都会在这里通知你' },
  { key: 'system', name: '系统', icon: 'bell',      title: '还没有系统通知', empty: '规则调整、上线公告会记在这里' },
  { key: 'ad',     name: '投放', icon: 'promo',     title: '还没有投放记录', empty: '用灯火换过推荐位后，上线 / 排队 / 投完都会通知你' },
  { key: 'points', name: '灯火', icon: 'lamp',      title: '还没有灯火变动', empty: '签到、投稿、分享攒下的灯火都会记在这' },
  { key: 'msg',    name: '消息', icon: 'chat',      title: '还没有人给你留言', empty: '' },
  { key: 'promo',  name: '营销', icon: 'megaphone', title: '还没有营销消息', empty: '站里有活动、上新或优惠时会推到这里' }
];
const NOTICE_CAT_OF_KIND = {
  promo: 'promo', ad: 'ad', points: 'points',
  announce: 'system', system: 'system', tag: 'system',
  'topic-cls': 'system',   // 作品归类告知（作者可自选/改归类，2026-12-22）
  'bar-reply': 'msg', 'dm-user': 'msg', 'follow-new': 'msg', 'tag-new': 'msg', 'topic-new': 'msg'
};
// 「消息」这一栏里其实混着几个场子：作品评论 / 提问、站长私信、意见反馈、酒馆回应。
// 只有酒馆需要单独点明出处——它不是「我的作品有人说话」，点进去也不在作品详情。
// 不给它开第七栏：480px 的弹窗塞 6 个两字标签已经到底了，手机端连图标都让位了；
// 一枚小标签足够，未读照样计入「消息」。
const NOTICE_KIND_TAG = { 'bar-reply': { name: '酒馆', cls: 'bar' }, 'dm-user': { name: '私信', cls: 'msg' }, 'follow-new': { name: '关注', cls: 'follow' }, 'tag-new': { name: '标签', cls: 'tagnew' }, 'topic-new': { name: '合集', cls: 'topicnew' }, 'topic-cls': { name: '归类', cls: 'topiccls' } };
function noticeCatOf(n) {
  return (n && n.cat) || NOTICE_CAT_OF_KIND[(n && n.kind) || ''] || 'msg';
}

// 「你有 N 条新消息」toast 的后半句：PC 走右上角铃铛，手机端头部没有铃铛，入口在「我的」页菜单里
function noticeTipText() {
  return window.innerWidth <= 640 ? '去「我的」页查看' : '点右上角铃铛查看';
}

// 未读数只算「真的想看」的那部分：分栏角标统一用未读数，读完了就地消失，
// 不拿总条数糊在标签上（6 个数字挤在 480px 里反而看不清哪个要处理）。
function noticeCountsOf(items) {
  const cats = {};
  ['all', 'promo', 'system', 'ad', 'points', 'msg'].forEach(c => { cats[c] = { n: 0, u: 0 }; });
  items.forEach(n => {
    const c = noticeCatOf(n);
    cats.all.n++; cats[c].n++;
    if (!n.read) { cats.all.u++; cats[c].u++; }
  });
  return cats;
}

function renderNoticeTabs() {
  const box = $('noticeTabs');
  if (!box) return;
  box.querySelectorAll('.nt-tab').forEach(btn => {
    const c = btn.dataset.cat || 'all';
    const st = noticeCounts[c] || { n: 0, u: 0 };
    const on = c === noticeCat;
    const muted = c !== 'all' && noticeCatMuted(c);
    btn.classList.toggle('is-on', on);
    btn.classList.toggle('is-muted', muted);   // 屏蔽态：标签变灰 + 图标划斜杠，一眼看出这栏不再弹窗
    btn.title = muted ? '本栏提示已屏蔽：消息仍会进列表，只是不再弹窗提醒' : '';
    btn.setAttribute('aria-selected', on ? 'true' : 'false');
    const chip = btn.querySelector('.nt-n');
    if (chip) {
      // 被屏蔽的分栏未读照样显示（用户得知道漏了什么），但换成灰底角标和红点区分开
      chip.textContent = st.u > 99 ? '99+' : String(st.u || '');
      chip.hidden = !st.u;
      chip.classList.toggle('is-muted', muted);
    }
  });
  const readAll = $('noticeReadAll');
  if (readAll) readAll.textContent = noticeCat === 'all' ? '全部标记已读' : '标记本栏已读';
  // 「屏蔽本栏提示」只在具体分栏里出现（「全部」没有单一板块可屏蔽）
  const muteBtn = $('noticeMuteCat');
  if (muteBtn) {
    if (noticeCat === 'all') { muteBtn.hidden = true; }
    else {
      muteBtn.hidden = false;
      muteBtn.textContent = noticeCatMuted(noticeCat) ? '恢复本栏提示' : '屏蔽本栏提示';
      muteBtn.classList.toggle('is-muted', noticeCatMuted(noticeCat));
    }
  }
}

function renderNoticeBadge(n) {
  const btn = $('noticeBtn');
  if (!btn) return;
  const num = Number(n || 0);
  const dot = btn.querySelector('.nb-dot');
  btn.classList.toggle('has-new', num > 0);
  btn.title = num ? `${num} 条未读消息` : '站内消息';
  if (dot) {
    dot.style.display = num > 0 ? '' : 'none';
    dot.textContent = num > 99 ? '99+' : String(num);
  }
}

// 某个板块的提示是否被屏蔽了：屏蔽 ≠ 拒收，消息照常进铃铛列表（标「已屏蔽」），只是不弹窗。
// 服务端 cats 下发的是全量五项；老数据没有 cats 时按旧口径兜底（announce=false → 系统+营销静音）
function noticeCatMuted(cat) {
  const p = (state.user && state.user.noticePrefs) || {};
  if (p.cats && typeof p.cats === 'object' && cat in p.cats) return p.cats[cat] === false;
  if (p.announce === false) return cat === 'system' || cat === 'promo';
  return false;
}
function noticeMutedCount() {
  return ['promo', 'system', 'ad', 'points', 'msg'].filter(noticeCatMuted).length;
}
// 切一个板块的提示开关；返回这次切换后的屏蔽状态（供调用方刷新 UI）
async function toggleNoticeCatMute(cat) {
  if (!state.user) { openAuth('login'); return false; }
  const nextMuted = !noticeCatMuted(cat);    // 这次要变成「屏蔽」还是「恢复正常」
  try {
    const r = await fetch('/api/me/notices/prefs', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cat, muted: nextMuted })
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || '设置失败');
    if (d.noticePrefs) state.user.noticePrefs = d.noticePrefs;
    const name = (NOTICE_TABS.find(t => t.key === cat) || {}).name || '该板块';
    showToast(nextMuted ? `已屏蔽「${name}」提示，消息仍会进铃铛列表` : `已恢复「${name}」提示`);
  } catch (e) { showToast(e.message || '设置失败', undefined, 'err'); return noticeCatMuted(cat); }
  return nextMuted;
}

// 「消息提示」设置弹窗（账号设置页入口）：五个板块逐个开关。
// 每行一句话说清这栏装什么——用户得知道关掉会错过什么再动手，尤其是投放（退款进展）和消息（有人回你）。
const NOTICE_PREF_DESC = {
  system: '规则调整、上线公告',
  ad: '推荐位上线 / 排队 / 投完，退款等关键进展也在这栏',
  points: '签到、投稿、分享的灯火变动',
  msg: '评论、站长回信、酒馆回应——有人跟你说话',
  promo: '站内活动、上新、优惠'
};
function openNoticePrefsModal() {
  if (!state.user) { openAuth('login'); return; }
  const mask = $('noticePrefsMask');
  const list = $('noticePrefList');
  const render = () => {
    // 和铃铛弹窗同一个顺序：系统 / 投放 / 灯火 / 消息 / 营销
    list.innerHTML = ['system', 'ad', 'points', 'msg', 'promo'].map(cat => {
      const t = NOTICE_TABS.find(x => x.key === cat) || {};
      const muted = noticeCatMuted(cat);
      return `
      <button type="button" class="npref-row" data-cat="${cat}" role="switch" aria-checked="${!muted}">
        <span class="npref-ico"><i class="ico" data-ico="${t.icon || 'bell'}" data-ico-size="16"></i></span>
        <span class="npref-main"><b>${t.name}</b><i>${NOTICE_PREF_DESC[cat] || ''}</i></span>
        <span class="npref-state${muted ? ' is-muted' : ''}">${muted ? '已屏蔽' : '提示中'}</span>
        <span class="ud-switch${muted ? '' : ' is-on'}"><i></i></span>
      </button>`;
    }).join('');
    try { if (window.Icons && Icons.hydrate) Icons.hydrate(list); } catch { /* 图标脚本没加载就先裸占位 */ }
    list.querySelectorAll('.npref-row').forEach(btn => {
      btn.onclick = async () => {
        btn.disabled = true;
        await toggleNoticeCatMute(btn.dataset.cat);
        render();
        if (state.user && zmPath() === '/settings') renderSettingsPage();
      };
    });
  };
  render();
  $('closeNoticePrefs').onclick = () => hideModal(mask);
  bindMaskClose(mask, () => hideModal(mask));
  showModal(mask);
}

// 「你有 N 条新消息」的跨刷新去重：按消息指纹 id + createdAt 记在本机。
// 为什么不用未读数/条数：标签上新、关注、作品更新在 24h 内会合并进同一条通知，
// 只把 read 翻回 false，id 和 createdAt 都不变——按数变化会把这种「看过又被翻红」当成新消息，
// 每开一次页面就弹一次（2026-12-17 站长反馈）。指纹不变则不重弹；
// 真正的新通知（新 id）或私信来新一条（id 相同但 createdAt 变新）指纹才变，照常提示。
const NOTICE_TOASTED_KEY = 'dm_notice_toasted';
function noticeFingerprint(n) { return (n.id || '') + '@' + (n.createdAt || ''); }
function noticeToastedSet() {
  try { const a = JSON.parse(localStorage.getItem(NOTICE_TOASTED_KEY) || '[]'); return new Set(Array.isArray(a) ? a : []); }
  catch { return new Set(); }
}
function toastFreshNotices(items, delay) {
  if (!state.user) return;
  const loud = (items || noticeItems).filter(x => !x.read && !x.muted);
  if (!loud.length) return;
  const seen = noticeToastedSet();
  const fresh = loud.filter(x => !seen.has(noticeFingerprint(x)));
  // 凡是当前未读且该提示的都登记，避免下一轮轮询 / 下次开页重复弹。
  loud.forEach(x => seen.add(noticeFingerprint(x)));
  try {
    const arr = Array.from(seen);
    localStorage.setItem(NOTICE_TOASTED_KEY, JSON.stringify(arr.length > 200 ? arr.slice(-200) : arr));
  } catch { /* 隐私模式记不住，最多多弹一次，不影响功能 */ }
  if (fresh.length) {
    setTimeout(() => showToast(`你有 ${fresh.length} 条新消息，${noticeTipText()}`, 5000), delay || 600);
  }
}

async function loadNotices(silent) {
  if (!state.user) { noticeItems = []; return null; }
  const seq = ++noticeLoadSeq;
  try {
    const d = await (await fetch('/api/me/notices')).json();
    if (seq !== noticeLoadSeq) return null; // 已读结算已更新状态，丢掉这次在途的旧结果
    noticeItems = Array.isArray(d.items) ? d.items : [];
    const unread = Number(d.unread || 0);
    // 分栏未读以服务端为准（它算的是全部消息，不受列表截断影响）
    noticeCounts = d.cats || noticeCountsOf(noticeItems);
    renderNoticeTabs();
    setUnreadNotices(unread);   // 同步回本机快照，避免下次开页首绘又闪旧红点
    renderNoticeBadge(unread);
    // 后台轮询 / 开页：只有「没提示过的指纹」才弹，同一批 + 被合并翻红的老消息不再重复弹。
    if (silent) toastFreshNotices(noticeItems);
    return d;
  } catch { return null; }   // 消息拉不到不影响页面
}

function startNoticePoll() {
  if (noticeTimer) return;
  noticeTimer = setInterval(() => { if (state.user) loadNotices(true); }, 60000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && state.user) loadNotices(true);
  });
}

function fmtNoticeTime(iso) {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return '';
  const diff = Date.now() - t;
  if (diff < 60000) return '刚刚';
  if (diff < 3600000) return Math.floor(diff / 60000) + ' 分钟前';
  if (diff < 86400000) return Math.floor(diff / 3600000) + ' 小时前';
  const d = new Date(t);
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
}

function renderNoticeList() {
  const box = $('noticeList');
  if (!box) return;
  const tab = NOTICE_TABS.find(t => t.key === noticeCat) || NOTICE_TABS[0];
  const items = noticeCat === 'all' ? noticeItems : noticeItems.filter(n => noticeCatOf(n) === noticeCat);
  // 停在被屏蔽的分栏：列表顶部挂一条提示，让人知道刚才那次屏蔽生效了（消息还在收、只是不弹窗）
  const mutedBanner = (noticeCat !== 'all' && noticeCatMuted(noticeCat))
    ? `<div class="notice-muted-banner"><span>本栏提示已屏蔽——新消息不再弹窗提醒，但仍会进这个列表。</span><button type="button" class="nm-unmute">恢复提示</button></div>`
    : '';
  if (!items.length) {
    // 营销栏空态垫一条示例「站长通知」：光秃秃一个喇叭图标看不出这栏以后会长什么样，
    // 摆一张虚线框的样例卡片让人一眼看懂——它不是真消息（aria-hidden + pointer-events:none，点了没反应），
    // 站长真发过群发后就被真实消息顶掉。
    const demo = noticeCat === 'promo' ? `
    <div class="notice-item notice-demo" aria-hidden="true">
      <div class="notice-top">
        <span class="notice-title"><span class="nc-tag nc-promo">营销</span>站长通知</span>
        <span class="notice-time">示例</span>
      </div>
      <div class="notice-text">站里搞活动、上新工具或发优惠时，站长会在这里发通知——这条是摆样子的，正式通知发出来会出现在这里。</div>
    </div>` : '';
    box.innerHTML = `${mutedBanner}
    <div class="notice-empty">
      <div class="ne-art"><i class="ico" data-ico="${tab.icon || 'bell'}" data-ico-size="24"></i><i class="ico ne-spark" data-ico="sparkle" data-ico-size="12"></i></div>
      <div class="ne-title">${tab.title || '这里还空着'}</div>
      ${tab.empty ? `<div class="ne-text">${tab.empty}</div>` : ''}
    </div>${demo}`;
    bindNoticeMutedBanner(box);
    try { if (window.Icons && Icons.hydrate) Icons.hydrate(box); } catch { /* 图标脚本没加载就先裸占位 */ }
    return;
  }
  box.innerHTML = mutedBanner + items.map(n => {
    const goto = n.workId || n.link || '';
    const dmThread = n.dmThreadId || '';
    // 归类通知（2026-12-22 站长口径）：整条卡片不再跳作品详情——正文讲的是归类结果，整条可点容易误触；
    // 只在标题里把《作品名》做成可点链接，真想看详情点名字进去。
    const isTopicCls = n.kind === 'topic-cls';
    const clickable = !!(goto || dmThread) && !isTopicCls;
    // 可对话的通知：精选 / 管理员回复 / 意见反馈的回复 / 自己发起的私信站长
    const hasThread = n.kind === 'featured' || n.kind === 'reply' || n.kind === 'feedback' || n.kind === 'dm';
    // 「全部」里给每条补一个分区小标签：营销 / 系统 / 灯火混在一起时，得一眼看出这条是谁发的
    // 酒馆回应跨栏都挂自己的标签（在「消息」栏里也要能和作品评论分开）
    const own = NOTICE_KIND_TAG[n.kind];
    const catName = own ? own.name
      : (noticeCat === 'all' && (NOTICE_TABS.find(t => t.key === noticeCatOf(n)) || {}).name);
    const catCls = own ? own.cls : noticeCatOf(n);
    // 归类通知：标题里的《作品名》单独做成可点链接（带 data-notice-id 为了点了顺手标已读）
    let titleHtml = escapeHtml(n.title || '消息');
    if (isTopicCls && n.workId && n.workTitle) {
      const mark = '《' + escapeHtml(n.workTitle) + '》';
      if (titleHtml.indexOf(mark) >= 0) {
        // 用函数替换，避免作品名里带 $ 被 String.replace 当成特殊占位符
        titleHtml = titleHtml.replace(mark, () =>
          `<button type="button" class="notice-work-link" data-openwork="${escapeHtml(n.workId)}" data-noticeid="${escapeHtml(n.id)}" title="查看作品详情">${mark}</button>`);
      }
    }
    return `
    <div class="notice-item${n.read ? '' : ' is-unread'}${Number(n.delta || 0) > 0 ? ' is-plus' : (Number(n.delta || 0) < 0 ? ' is-minus' : '')}${clickable ? ' is-link' : ''}${hasThread ? ' has-thread' : ''}"${!isTopicCls && n.workId ? ` data-goto="${escapeHtml(n.workId)}"` : (!isTopicCls && n.link ? ` data-link="${escapeHtml(n.link)}"` : '')}${n.workId && n.poster ? ` data-poster="${escapeHtml(JSON.stringify(n.poster))}"` : ''}${n.kind ? ` data-kind="${escapeHtml(n.kind)}"` : ''}${dmThread ? ` data-dm="${escapeHtml(dmThread)}"` : ''}>
      <div class="notice-top">
        <span class="notice-title">${catName ? `<span class="nc-tag nc-${catCls}">${catName}</span>` : ''}${titleHtml}${clickable ? ' <span class="notice-go">查看 ›</span>' : ''}</span>
        ${n.muted ? '<span class="notice-mute">已屏蔽</span>' : ''}
        <span class="notice-time">${fmtNoticeTime(n.createdAt)}</span>
      </div>
      <div class="notice-text">${escapeHtml(n.text || '')}</div>
      ${hasThread ? `<button type="button" class="notice-reply-btn" data-reply="${escapeHtml(n.threadId)}">${n.kind === 'dm' ? '查看对话' : '回复'}</button>` : ''}
      ${n.kind === 'tag-new' ? `<div class="notice-tag-acts">
        <button type="button" class="nta-btn" data-tagmute="${escapeHtml(n.tagKey || '')}" title="只设置这个标签的上新提醒，不影响关注">上新提醒设置</button>
        <button type="button" class="nta-btn" data-tagall title="一次设置所有标签的提醒">所有标签通知设置</button>
      </div>` : ''}
      ${n.kind === 'topic-cls' && n.act === 'classify' ? `<div class="notice-tag-acts notice-cls-acts">
        <button type="button" class="nta-btn nta-main" data-topicadjust="${escapeHtml(n.id)}" data-topicwork="${escapeHtml(n.workId || '')}" title="觉得归得不准，从 33 份合集里自己挑，提交后站长审核">调整归类</button>
        <button type="button" class="nta-btn" data-topicok="${escapeHtml(n.id)}" title="归类准确，确认后不再提醒">归得准</button>
      </div>` : ''}
    </div>`;
  }).join('');
  // 私信合成条目：点开就是那段对话（不是作品详情），关消息面板顺手把这一栏结算成已读
  box.querySelectorAll('.notice-item[data-dm]').forEach(el => {
    el.onclick = () => {
      closeNoticePanel();
      openInbox(el.dataset.dm);
    };
  });
  // 带 workId 的消息（评论 / 提问 / 回复通知）点了直接打开对应作品详情
  // 投放类消息（kind:'ad'）例外：落地是 /promote 的「我的投放」效果区——
  // 这条消息说的是他自己那单推荐位上线/排队/投完，去看的应该是曝光/点击账本，不是作品详情
  box.querySelectorAll('.notice-item[data-goto]').forEach(el => {
    el.onclick = () => {
      closeNoticePanel();   // 顺手结掉当前分栏的已读：点了就是看过了
      if (el.dataset.kind === 'ad') { goMyPromotions(); return; }
      // 上榜通知（2026-11-27）：带 poster（榜别/期号/名次）的先开作品详情，落定后自动弹分享卡——
      // 分享卡识别 work.honor 就会画金榜横幅（sharecard.js），作者拿到手的就是一张可保存的上榜海报。
      // openWork 是异步的，落定后要确认 currentWork 还是这一件再弹，防串台。
      if (el.dataset.poster) {
        const wid = el.dataset.goto;
        openWork(wid).then(() => {
          const w = state.currentWork;
          if (!w || w.id !== wid) return;
          let honor = null;
          try { honor = JSON.parse(el.dataset.poster); } catch { honor = null; }
          if (honor) openShareCard(Object.assign({}, w, { honor }));
        });
        return;
      }
      openWork(el.dataset.goto);
    };
  });
  // 带 link 的公告（如编年史）：点了跳站内页面
  // 酒馆回应的 link 形如 /bar?p=帖子id：走站内路由直接弹那一楼，别整页刷新
  // （route('/bar') 自己会接住 ?p= 并在列表就绪后 focusChatPost）
  box.querySelectorAll('.notice-item[data-link]').forEach(el => {
    el.onclick = () => {
      const link = el.dataset.link || '';
      closeNoticePanel();
      const m = /^\/bar\?p=([^&]+)/.exec(link);
      if (!m) { location.href = link; return; }
      const pid = decodeURIComponent(m[1]);
      // 2026-12-12 拆包：酒馆包没到就别死等，直接整页跳过去（route 会等包再进）
      if (zmPath() === '/bar' && ZMLazy.call('bar', 'focusChatPost', pid)) { /* 已就地定位楼层 */ }
      else navigate(link);
    };
  });
  box.querySelectorAll('.notice-reply-btn').forEach(btn => {
    btn.onclick = e => { e.stopPropagation(); openNoticeReply(btn.dataset.reply); };
  });
  // 标签上新通知的两个退订入口：按用户口径「跳到设置页」，由设置页的「标签通知」承载开关
  // 收窄到 data-tagmute/data-tagall，别把「作品归类」通知的同款按钮也绑成跳设置页
  box.querySelectorAll('.notice-tag-acts .nta-btn[data-tagmute], .notice-tag-acts .nta-btn[data-tagall]').forEach(btn => {
    btn.onclick = e => {
      e.stopPropagation();
      closeNoticePanel();
      navigate('/settings?tagNotify=' + (btn.hasAttribute('data-tagall') ? 'all' : encodeURIComponent(btn.dataset.tagmute || '')));
    };
  });
  // 作品归类通知：「归得准」一键确认（标已读、消红点）；「调整归类」打开 33 专题选择弹层
  box.querySelectorAll('.notice-tag-acts .nta-btn[data-topicok]').forEach(btn => {
    btn.onclick = async e => {
      e.stopPropagation();
      btn.disabled = true;
      try {
        await fetch('/api/me/notices/read', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: btn.dataset.topicok }) });
        await loadNotices();
        renderNoticeList();
        showToast('已记录，归类保持不变');
      } catch { btn.disabled = false; showToast('操作失败，请重试', undefined, 'err'); }
    };
  });
  box.querySelectorAll('.notice-tag-acts .nta-btn[data-topicadjust]').forEach(btn => {
    btn.onclick = e => {
      e.stopPropagation();
      openTopicAssign(btn.dataset.topicwork, btn.dataset.topicadjust);
    };
  });
  // 归类通知标题里的《作品名》：只有点名字才跳作品详情（整条卡片不跳，防误触）。
  // 点了顺手把这条标已读，不然看完详情回来红点还在。
  box.querySelectorAll('.notice-work-link').forEach(btn => {
    btn.onclick = e => {
      e.stopPropagation();
      const wid = btn.dataset.openwork;
      const nid = btn.dataset.noticeid || '';
      if (nid) fetch('/api/me/notices/read', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: nid }) }).catch(() => {});
      closeNoticePanel();
      openWork(wid);
    };
  });
  bindNoticeMutedBanner(box);
}

// 「本栏提示已屏蔽」提示条上的恢复按钮：点了直接切回提示中，列表和 tab 立刻跟上
function bindNoticeMutedBanner(box) {
  const btn = box.querySelector('.nm-unmute');
  if (!btn) return;
  btn.onclick = async () => {
    btn.disabled = true;
    await toggleNoticeCatMute(noticeCat);
    await loadNotices();
    renderNoticeTabs();
    renderNoticeList();
  };
}

// ---------- 游客公告条 ----------
// 站内消息只有登录后能看到；未登录的访客走这条公开通道：页面顶部的公告条，谁都能看。
// 关掉的公告按 key 记在本机（localStorage），下架 / 新增由后台「群发通知」页管理。
const GN_DISMISS_KEY = 'dm_guest_notice_dismissed';
function gnDismissedList() {
  try { return JSON.parse(localStorage.getItem(GN_DISMISS_KEY) || '[]'); }
  catch { return []; }
}
function gnMarkDismissed(key) {
  try {
    const list = gnDismissedList().filter(k => k !== key);
    list.unshift(key);
    localStorage.setItem(GN_DISMISS_KEY, JSON.stringify(list.slice(0, 20)));
  } catch { /* 隐私模式记不住，至少本次先关掉 */ }
  const bar = $('guestNoticeBar');
  if (bar) bar.hidden = true;
}
async function loadGuestNotices() {
  const bar = $('guestNoticeBar');
  if (!bar) return;
  if (state.user) { bar.hidden = true; return; }   // 登录用户走铃铛，不重复挂横幅
  let items = [];
  try { items = (await (await fetch('/api/guest-notices')).json()).items || []; }
  catch { return; }                                // 拿不到就不展示，无害
  const dismissed = new Set(gnDismissedList());
  const n = items.find(x => x && !dismissed.has(x.key) && (x.title || x.text));
  if (!n) { bar.hidden = true; return; }
  bar.innerHTML =
    '<span class="gnb-ico"><i class="ico" data-ico="sparkle"></i></span>' +
    '<div class="gnb-main">' +
      (n.title ? '<b>' + escapeHtml(n.title) + '</b>' : '') +
      (n.text ? '<span>' + escapeHtml(n.text) + '</span>' : '') +
    '</div>' +
    (n.link ? '<a class="gnb-link" href="' + escapeHtml(n.link) + '">去看看</a>' : '') +
    '<button type="button" class="gnb-close" aria-label="关闭公告">✕</button>';
  bar.querySelector('.gnb-close').onclick = () => gnMarkDismissed(n.key);
  bar.hidden = false;
  if (window.Icons) Icons.hydrate(bar);
}

// 回复管理员的精选 / 消息通知（双向会话：消息都挂在会话容器通知的 thread 上）
// 作品归类自选弹层（2026-12-22）：作者觉得系统归类不准，从这里自己挑 1-3 个专题。
// 2026-12-22 改审核制：作者提交只是「申请」，进站长后台待审队列，通过才写回作品专题。
// 弹层 DOM 用 JS 现造、不落 index.html/style.css——只挂通用 .modal-mask/.modal/.modal-head，
// 其余走内联样式和主题变量，配色随站点 4 套主题自动切换。
async function openTopicAssign(workId, noticeId) {
  if (!workId) { showToast('作品信息缺失，请从作品详情里编辑', undefined, 'err'); return; }
  let mask = document.getElementById('topicAssignModal');
  if (!mask) {
    mask = document.createElement('div');
    mask.className = 'modal-mask';
    mask.id = 'topicAssignModal';
    mask.style.display = 'none';
    mask.innerHTML =
      '<div class="modal modal-claim" style="max-width:520px">' +
        '<div class="modal-head"><h2>给作品选合集</h2><button class="close-btn" id="topicAssignClose" title="关闭">✕</button></div>' +
        '<div id="topicAssignBody" style="padding:16px 20px"></div>' +
      '</div>';
    document.body.appendChild(mask);
    document.getElementById('topicAssignClose').onclick = () => hideModal(mask);
    bindMaskClose(mask, () => hideModal(mask));
  }
  const body = document.getElementById('topicAssignBody');
  body.innerHTML = '<div style="color:var(--muted-foreground);font-size:13px">正在读取合集…</div>';
  showModal(mask);

  let data = null;
  try {
    const r = await fetch('/api/works/' + encodeURIComponent(workId) + '/topic-assign');
    data = await r.json();
    if (!r.ok || !data.ok) throw new Error(data.error || '读取失败');
  } catch (e) {
    body.innerHTML = '<div style="color:var(--muted-foreground);font-size:13px">' + escapeHtml(e.message || '读取失败') + '</div>';
    return;
  }
  const current = Array.isArray(data.topicSlugs) ? data.topicSlugs.slice() : [];
  const picked = new Set(current);
  const MAX = 3;
  const selStyle = 'border-color:var(--primary);background:var(--primary);color:var(--card)';
  const chipBase = 'display:inline-block;padding:6px 11px;border-radius:16px;border:1px solid var(--border);font-size:13px;cursor:pointer;line-height:1.4;user-select:none';

  const render = () => {
    const count = picked.size;
    const sameAsCurrent = count === current.length && current.every(s => picked.has(s));
    const canSubmit = count > 0 && !sameAsCurrent;
    const search = (body.querySelector('.tpc-search') || {}).value || '';
    const list = (data.topics || []).filter(t => !search || (t.title || '').indexOf(search) >= 0);
    body.innerHTML =
      '<p style="margin:0 0 12px;font-size:13px;line-height:1.6;color:var(--muted-foreground)">' +
        '《' + escapeHtml(data.title || '') + '》当前归在 ' + (current.length ? current.map(s => escapeHtml(((data.topics || []).find(t => t.slug === s) || {}).title || s)).join('、') : '未归类') +
        '。挑一份更贴切的合集吧，最多 ' + MAX + ' 个；提交后由站长审核，通过即更新到合集页。</p>' +
      '<input class="tpc-search" type="search" placeholder="搜索合集" value="' + escapeHtml(search) + '" style="width:100%;box-sizing:border-box;padding:8px 10px;border:1px solid var(--border);border-radius:8px;font-size:13px;margin-bottom:12px">' +
      '<div style="display:flex;flex-wrap:wrap;gap:8px;max-height:280px;overflow:auto">' +
        (list.length ? list.map(t => {
          const on = picked.has(t.slug);
          const now = current.indexOf(t.slug) >= 0;
          return '<span class="tpc-chip" data-slug="' + escapeHtml(t.slug) + '" style="' + chipBase + ';' + (on ? selStyle : '') + '">' +
            escapeHtml(t.title) + (now ? ' · 当前' : '') + '</span>';
        }).join('') : '<span style="color:var(--muted-foreground);font-size:13px">没有匹配的合集</span>') +
      '</div>' +
      '<div style="display:flex;align-items:center;gap:10px;margin-top:16px;padding-top:14px;border-top:1px solid var(--border)">' +
        '<span class="tpc-count" style="font-size:13px;color:var(--muted-foreground)">已选 ' + count + '/' + MAX + '</span>' +
        '<button class="tpc-reset" type="button" style="font-size:13px;background:none;border:none;color:var(--primary);cursor:pointer">还原当前归类</button>' +
        '<button class="tpc-save" type="button" style="margin-left:auto;font-size:13px;padding:8px 18px;border-radius:8px;border:1px solid var(--primary);background:var(--primary);color:var(--card);cursor:pointer' + (canSubmit ? '' : ';opacity:.5;cursor:not-allowed') + '"' + (canSubmit ? '' : ' disabled') + '>' + (sameAsCurrent ? '未改动' : '提交审核') + '</button>' +
      '</div>';
    const sInput = body.querySelector('.tpc-search');
    sInput.oninput = () => { const v = sInput.value; render(); const n = body.querySelector('.tpc-search'); if (n) { n.focus(); n.setSelectionRange(v.length, v.length); } };
    body.querySelectorAll('.tpc-chip').forEach(el => {
      el.onclick = () => {
        const slug = el.dataset.slug;
        if (picked.has(slug)) picked.delete(slug);
        else { if (picked.size >= MAX) { showToast('最多选 ' + MAX + ' 份合集', undefined, 'err'); return; } picked.add(slug); }
        render();
      };
    });
    body.querySelector('.tpc-reset').onclick = () => { picked.clear(); current.forEach(s => picked.add(s)); render(); };
    body.querySelector('.tpc-save').onclick = async () => {
      const btn = body.querySelector('.tpc-save');
      btn.disabled = true;
      try {
        const r = await fetch('/api/works/' + encodeURIComponent(workId) + '/topic-assign', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ slugs: Array.from(picked) })
        });
        const j = await r.json();
        if (!r.ok || !j.ok) throw new Error(j.error || '提交失败');
        hideModal(mask);
        await loadNotices();          // 拉「已提交审核」回执 + 更新未读状态
        renderNoticeList();
        showToast('已提交，等站长审核', 3200, 'ok');
      } catch (e) { btn.disabled = false; showToast(e.message || '提交失败', undefined, 'err'); }
    };
  };
  render();
}

function openNoticeReply(threadId) {
  let container = noticeItems.find(n => n.id === threadId);
  if (!container) container = noticeItems.find(n => n.threadId === threadId && (n.thread || []).length);
  if (!container) { showToast('对话不存在', undefined, 'err'); return; }
  const mask = $('replyModal');
  const threadBox = $('replyThread');
  const input = $('replyText');
  const sendBtn = $('replySend');
  // 副标题：让用户知道这段对话挂在哪条消息 / 哪件作品上
  $('replySub').textContent = container.title || '与管理员的对话';
  const renderThread = () => {
    const msgs = container.thread || [];
    threadBox.innerHTML = msgs.length ? msgs.map(m => `
      <div class="reply-msg reply-${m.from}">
        <span class="reply-from">${m.from === 'admin' ? '管理员' : '我'}</span>
        <p class="reply-text">${escapeHtml(m.text)}</p>
        <span class="reply-time">${fmtNoticeTime(m.at)}</span>
      </div>`).join('') : '<div class="reply-empty">还没有对话，发送第一条吧</div>';
    threadBox.scrollTop = threadBox.scrollHeight;
  };
  renderThread();
  input.value = '';
  sendBtn.onclick = async () => {
    const text = input.value.trim();
    if (!text) return;
    sendBtn.disabled = true;
    try {
      const r = await fetch('/api/me/notices/reply', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ threadId, text }) });
      if (!r.ok) { const e = await r.json().catch(() => ({})); showToast(e.error || '发送失败', undefined, 'err'); }
      else {
        container.thread = container.thread || [];
        container.thread.push({ from: 'user', fromId: (state.user && state.user.id) || '', fromName: (state.user && state.user.username) || '作者', text, at: new Date().toISOString(), read: false });
        input.value = '';
        renderThread();
      }
    } catch { showToast('网络错误', undefined, 'err'); }
    sendBtn.disabled = false;
  };
  input.onkeydown = e => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') sendBtn.onclick(); };
  $('closeReply').onclick = () => hideModal(mask);
  bindMaskClose(mask, () => hideModal(mask));
  showModal(mask);
  setTimeout(() => input.focus(), 50);
}

// 私信站长：复用回复弹窗。第一条消息 POST /api/me/dm 新建会话容器，
// 之后续聊走 /api/me/notices/reply——和精选 / 管理员回复的对话是同一套链路。
function openDmToOwner() {
  const mask = $('replyModal');
  const threadBox = $('replyThread');
  const input = $('replyText');
  const sendBtn = $('replySend');
  $('replySub').textContent = '给站长的留言';
  let threadId = null;         // 发出第一条后才有
  const msgs = [];             // 本地回显，发一条补一条
  const renderThread = () => {
    threadBox.innerHTML = msgs.length ? msgs.map(m => `
      <div class="reply-msg reply-${m.from}">
        <span class="reply-from">${m.from === 'admin' ? '站长' : '我'}</span>
        <p class="reply-text">${escapeHtml(m.text)}</p>
        <span class="reply-time">${fmtNoticeTime(m.at)}</span>
      </div>`).join('') : '<div class="reply-empty">还没有对话，写下第一条吧</div>';
    threadBox.scrollTop = threadBox.scrollHeight;
  };
  renderThread();
  input.value = '';
  sendBtn.onclick = async () => {
    const text = input.value.trim();
    if (!text) return;
    sendBtn.disabled = true;
    try {
      const url = threadId ? '/api/me/notices/reply' : '/api/me/dm';
      const body = threadId ? { threadId, text } : { text };
      const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { showToast(d.error || '发送失败', undefined, 'err'); }
      else {
        if (!threadId) threadId = d.threadId;
        msgs.push({ from: 'user', text, at: new Date().toISOString() });
        input.value = '';
        renderThread();
        loadNotices(true);   // 静默刷新，让会话容器出现在消息列表里
      }
    } catch { showToast('网络错误', undefined, 'err'); }
    sendBtn.disabled = false;
  };
  input.onkeydown = e => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') sendBtn.onclick(); };
  $('closeReply').onclick = () => hideModal(mask);
  bindMaskClose(mask, () => hideModal(mask));
  showModal(mask);
  setTimeout(() => input.focus(), 50);
}

// 标记一个分栏已读（'all' = 全读）。接口确认后再改本地：
// 接口失败不能假装已读，否则下一轮轮询会把红点重新刷回来。
function markNoticeRead(cat) {
  const scope = cat && cat !== 'all' ? cat : 'all';
  const run = async () => {
    ++noticeLoadSeq; // 作废已经开始但还没返回的旧刷新
    try {
      const res = await fetch('/api/me/notices/read', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cat: scope })
      });
      if (!res.ok) throw new Error('read failed');
      const d = await res.json().catch(() => ({}));
      noticeItems = noticeItems.map(n =>
        (scope === 'all' || noticeCatOf(n) === scope) ? { ...n, read: true } : n);
      // 未读数以服务端返回的 changed 为准，不能只数当前加载的 60 条。
      noticeCounts = noticeCountsOf(noticeItems);
      if (noticeCounts.all) {
        noticeCounts.all.u = Math.max(0, (noticeCounts.all.u || 0) - (Number(d.changed) || 0));
        if (scope !== 'all' && noticeCounts[scope]) {
          noticeCounts[scope].u = Math.max(0, (noticeCounts[scope].u || 0) - (Number(d.changed) || 0));
        }
      }
      // 读过的消息把指纹也登记上：之后被合并翻回未读时不再当成新消息弹。
      try {
        const seen = noticeToastedSet();
        noticeItems.forEach(n => { if (scope === 'all' || noticeCatOf(n) === scope) seen.add(noticeFingerprint(n)); });
        const arr = Array.from(seen);
        localStorage.setItem(NOTICE_TOASTED_KEY, JSON.stringify(arr.length > 200 ? arr.slice(-200) : arr));
      } catch { /* 隐私模式记不住不碍事 */ }
      setUnreadNotices(noticeCounts.all.u);
      renderNoticeBadge(noticeCounts.all.u);
      renderNoticeTabs();
      renderNoticeList();
      return true;
    } catch {
      showToast('消息已读状态同步失败，请稍后重试', undefined, 'err');
      return false;
    }
  };
  const task = noticeReadChain.then(run, run);
  noticeReadChain = task.catch(() => {});
  return task;
}

// 关窗兜底再结算一次；正常情况下打开消息时已经标好已读。
function closeNoticePanel() {
  const mask = $('noticeMask');
  if (!mask || mask.style.display === 'none') return;
  markNoticeRead(noticeCat);   // 不 await：先关窗，标记在后台走完
  hideModal(mask);
}

async function openNotices() {
  if (!state.user) { openAuth('login'); return; }
  const mask = $('noticeMask');
  $('closeNotice').onclick = closeNoticePanel;
  if ($('noticeDm')) $('noticeDm').onclick = () => openDmToOwner();
  // 私信入口：和「给站长留言」并排，但打开的是用户之间的会话列表（不是站内消息）。
  // 2026-11-19 起对所有人开放（dmBeta 由服务端下发，收口回内测时自动收起）。
  if ($('noticeInbox')) {
    const beta = !!(state.user && state.user.dmBeta);
    $('noticeInbox').style.display = beta ? '' : 'none';
    $('noticeInbox').onclick = () => { closeNoticePanel(); openInbox(); };
  }
  // 2026-12-16：点进哪栏就结算哪栏，避免列表已看但角标一直亮着；切栏同样即时结算。
  const tabs = $('noticeTabs');
  if (tabs) {
    tabs.querySelectorAll('.nt-tab').forEach(btn => {
      btn.onclick = async () => {
        const next = btn.dataset.cat || 'all';
        if (next === noticeCat) return;
        noticeCat = next;
        renderNoticeTabs();
        renderNoticeList();
        await markNoticeRead(next);
      };
    });
  }
  $('noticeReadAll').onclick = () => markNoticeRead(noticeCat);
  // 屏蔽 / 恢复当前分栏的弹窗提示（消息本身照常收）；切完静默刷新，列表里的「已屏蔽」标记立刻跟上
  const muteBtn = $('noticeMuteCat');
  if (muteBtn) muteBtn.onclick = async () => {
    if (noticeCat === 'all') return;
    await toggleNoticeCatMute(noticeCat);
    await loadNotices();
    renderNoticeTabs();
    renderNoticeList();
  };
  bindMaskClose(mask, closeNoticePanel);
  showModal(mask);
  renderNoticeTabs();
  renderNoticeList();
  const d = await loadNotices();
  renderNoticeTabs();
  renderNoticeList();
  if (d) await markNoticeRead(noticeCat); // 列表已经展示，服务端确认后红点立即消失
}

// ---------- 用户私信（一对一） ----------
// 一个弹窗两栏：左边会话列表、右边聊天；手机端用 .modal-dm.is-chat 单栏切换。
// 未读数不在这里另算——服务端把「有未读的会话」合成进站内消息（kind=dm-user），
// 铃铛角标和「消息」栏共用一套口径；这里只负责把对话读干净，读完顺手刷一次铃铛。
let dmThreadsCache = [];
let dmCurrent = null;        // { threadId, peer, messages, canSend, muted, blockedByMe, blockedMe, closed, reason }
let dmPollTimer = null;
// 举报：dmReportMsgId 有值 = 针对那一条消息（气泡长按/右键），空 = 针对整段对话（「更多」菜单）
let dmReportMsgId = '';
let dmReportReason = '';
const DM_REPORT_REASONS = ['骚扰辱骂', '违法违规', '诈骗欺诈', '垃圾广告', '涉嫌侵权', '内容不当', '其他'];

function dmPeerName(peer) { return (peer && (peer.name || peer.username)) || '对方'; }

function dmRenderList() {
  const box = $('dmList');
  if (!box) return;
  if (!dmThreadsCache.length) {
    box.innerHTML = `
      <div class="notice-empty dm-empty">
        <div class="ne-art"><i class="ico" data-ico="chat" data-ico-size="24"></i><i class="ico ne-spark" data-ico="sparkle" data-ico-size="12"></i></div>
        <div class="ne-title">还没有私信</div>
        <div class="ne-text">在作者主页或作品页点「私信」，就能和作者一对一聊</div>
      </div>`;
    try { if (window.Icons && Icons.hydrate) Icons.hydrate(box); } catch { /* 图标没加载就先裸占位 */ }
    return;
  }
  box.innerHTML = dmThreadsCache.map(t => {
    const p = t.peer || {};
    const on = dmCurrent && dmCurrent.threadId === t.id;
    return `<button type="button" class="dm-item${on ? ' is-on' : ''}${t.unread ? ' has-unread' : ''}" data-dmthread="${escapeHtml(t.id)}">
      ${avaHtml(p.name || p.username, p.avatar, 'dm-ava', false, p.id || p.username)}
      <span class="dm-item-main">
        <span class="dm-item-top"><b>${escapeHtml(dmPeerName(p))}</b><i>${fmtNoticeTime(t.lastAt)}</i></span>
        ${t.workContext && t.workContext.title ? `<span class="dm-item-work">关于《${escapeHtml(t.workContext.title)}》</span>` : ''}
        <span class="dm-item-sub">${escapeHtml(t.lastText || '')}</span>
      </span>
      ${t.unread ? `<span class="dm-badge">${t.unread > 99 ? '99+' : t.unread}</span>` : ''}
    </button>`;
  }).join('');
  box.querySelectorAll('[data-dmthread]').forEach(el => {
    el.onclick = () => openDmThread(el.dataset.dmthread);
  });
}

// 手机端：进对话时藏列表；桌面端两栏并排，class 只是给窄屏用
function dmSetPane(chat) {
  const modal = $('dmModal');
  if (modal) modal.classList.toggle('is-chat', !!chat);
}

function dmRenderChat(scrollToEnd) {
  const box = $('dmThread');
  const input = $('dmText');
  const sendBtn = $('dmSend');
  const tip = $('dmComposeTip');
  if (!box) return;
  if (!dmCurrent) {
    box.innerHTML = '<div class="dm-thread-empty"><i class="ico" data-ico="chat" data-ico-size="26"></i><p>选一段对话开始聊</p></div>';
    try { if (window.Icons && Icons.hydrate) Icons.hydrate(box); } catch { /* 同上 */ }
    $('dmPeerName').textContent = '私信';
    $('dmPeerSub').textContent = '';
    $('dmPeerAvatar').textContent = '·';
    $('dmPeerAvatar').style.background = '#eef0f8';
    $('dmPeerAvatar').style.color = '#8a8f99';
    input.disabled = true; sendBtn.disabled = true;
    if (tip) { tip.hidden = true; }
    return;
  }
  const peer = dmCurrent.peer || {};
  paintAvatar($('dmPeerAvatar'), dmPeerName(peer), peer.avatar);
  $('dmPeerName').textContent = dmPeerName(peer);
  const dmStatus = dmCurrent.blockedByMe ? '已屏蔽对方'
    : (dmCurrent.blockedMe ? '对方已屏蔽你'
      : (dmCurrent.closed ? '对话已关闭' : (dmCurrent.muted ? '消息免打扰' : '')));
  const dmWork = dmCurrent.workContext && dmCurrent.workContext.title ? `关于《${dmCurrent.workContext.title}》` : '';
  $('dmPeerSub').textContent = [dmWork, dmStatus].filter(Boolean).join(' · ');
  const msgs = Array.isArray(dmCurrent.messages) ? dmCurrent.messages : [];
  // 2026-12-15：已读回执。服务端下发对方的已读水位；我方消息时间 ≤ 水位才标「已读」。
  // 水位缺失（对方从没打开过这段对话）就不标，别把「没回执」显示成已读。
  const peerReadTs = Date.parse(dmCurrent.peerReadAt || '') || 0;
  box.innerHTML = msgs.length ? msgs.map(m => {
    const read = !!m.mine && peerReadTs > 0 && (Date.parse(m.at) || 0) <= peerReadTs;
    return `
    <div class="dm-msg${m.mine ? ' is-mine' : ''}" data-mid="${escapeHtml(m.id || '')}">
      <div class="dm-bubble">${escapeHtml(m.text)}</div>
      <span class="dm-time">${fmtNoticeTime(m.at)}${read ? '<span class="dm-read">已读</span>' : ''}</span>
    </div>`;
  }).join('')
    : `<div class="dm-thread-empty"><p>还没有聊过，写下第一条吧${dmCurrent.canSend === false && dmCurrent.reason ? `<br><i>${escapeHtml(dmCurrent.reason)}</i>` : ''}</p></div>`;
  const can = dmCurrent.canSend !== false;
  input.disabled = !can;
  sendBtn.disabled = !can;
  if (tip) {
    tip.hidden = false;
    tip.textContent = can ? 'Enter 发送，Shift + Enter 换行'
      : (dmCurrent.closed ? '这段私信已被关闭，只能查看历史记录' : (dmCurrent.reason || '暂时不能给对方发私信'));
    tip.classList.toggle('is-warn', !can);
  }
  // 更多菜单的文字随当前状态变：已经屏蔽过的人不该再显示「屏蔽此人」
  const menu = $('dmMenu');
  if (menu) {
    const muteBtn = menu.querySelector('[data-dmact="mute"]');
    const blockBtn = menu.querySelector('[data-dmact="block"]');
    if (muteBtn) muteBtn.textContent = dmCurrent.muted ? '取消消息免打扰' : '消息免打扰';
    if (blockBtn) blockBtn.textContent = dmCurrent.blockedByMe ? '取消屏蔽' : '屏蔽此人';
  }
  if (scrollToEnd) box.scrollTop = box.scrollHeight;
}

async function loadDmThreads(silent) {
  try {
    const d = await (await fetch('/api/dm/threads', { cache: 'no-store' })).json();
    dmThreadsCache = Array.isArray(d.threads) ? d.threads : [];
    dmRenderList();
    dmRenderPolicy(d.policy);
    // 保留期由服务端下发（DM_RETAIN_DAYS），前端不写死数字
    const rt = $('dmRetainTip');
    if (rt && d.retainDays) rt.textContent = `对话记录保留 ${d.retainDays} 天，到期自动清除`;
    return d;
  } catch {
    if (!silent) showToast('私信列表没加载出来', undefined, 'err');
    return null;
  }
}

function dmRenderPolicy(policy) {
  const btn = $('dmPolicyBtn');
  if (!btn) return;
  const known = policy === 'known';
  btn.setAttribute('aria-checked', known ? 'true' : 'false');
  btn.classList.toggle('is-on', known);
  // 开关的滑动视觉认的是内层 .ud-switch.is-on（按钮上的 is-on 只管文字变色），
  // 只加在按钮上就会「接口存下了、看着没反应」
  const sw = btn.querySelector('.ud-switch');
  if (sw) sw.classList.toggle('is-on', known);
}

async function toggleDmPolicy() {
  const btn = $('dmPolicyBtn');
  if (!btn) return;
  const next = btn.getAttribute('aria-checked') !== 'true';
  btn.disabled = true;
  try {
    const r = await fetch('/api/dm/policy', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ policy: next ? 'known' : 'all' })
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || '设置失败');
    dmRenderPolicy(d.policy);
    showToast(next ? '已改为「只接收聊过的人」的私信' : '所有人都能给你发私信了');
  } catch (e) { showToast(e.message || '设置失败', undefined, 'err'); }
  finally { btn.disabled = false; }
}

// 弹窗骨架：只挂事件 + 打开遮罩，不拉数据（openInbox / openDmWith 各自决定先拉什么）
function openDmModal() {
  const mask = $('dmMask');
  if (!mask) return;
  // 「只接收聊过的人」开关：放开后对所有人有意义（回话不设门槛，新会话靠它挡陌生人）
  const foot = document.querySelector('.dm-list-foot');
  if (foot) foot.style.display = (state.user && state.user.dmBeta) ? '' : 'none';
  $('closeDm').onclick = closeInbox;
  $('dmBack').onclick = () => { dmCurrent = null; dmSetPane(false); dmRenderChat(false); dmRenderList(); };
  $('dmSend').onclick = sendDm;
  $('dmPolicyBtn').onclick = toggleDmPolicy;
  const more = $('dmMore');
  if (more) more.onclick = e => {
    e.stopPropagation();
    const menu = $('dmMenu');
    if (menu) menu.style.display = menu.style.display === 'none' ? '' : 'none';
  };
  // 点空白处收起「更多」菜单：只绑一次，和用户菜单同一套做法
  if (!document.__dmMenuOutside) {
    document.__dmMenuOutside = true;
    document.addEventListener('click', e => {
      const menu = $('dmMenu');
      if (menu && menu.style.display !== 'none' && !menu.contains(e.target) && e.target !== $('dmMore')) menu.style.display = 'none';
    });
  }
  const menu = $('dmMenu');
  if (menu) {
    menu.querySelectorAll('[data-dmact]').forEach(btn => {
      btn.onclick = () => dmMenuAction(btn.dataset.dmact);
    });
  }
  // 举报弹窗：常驻元素，只绑一次（每次开私信都重绑会把事件叠起来）
  const rBtn = $('dmReportBtn');
  if (rBtn && !rBtn.dataset.dmWired) {
    rBtn.dataset.dmWired = '1';
    rBtn.onclick = submitDmReport;
    const rClose = $('closeDmReport');
    if (rClose) rClose.onclick = () => hideModal($('dmReportModal'));
    const rMask = $('dmReportModal');
    if (rMask) bindMaskClose(rMask, () => hideModal(rMask));
  }
  // 消息级举报：手机长按 / 桌面右键收到的气泡。会话级入口在「更多」菜单里，两条路都留着
  const thread = $('dmThread');
  if (thread && !thread.dataset.dmReportWired) {
    thread.dataset.dmReportWired = '1';
    let timer = null, startX = 0, startY = 0;
    const cancel = () => { if (timer) { clearTimeout(timer); timer = null; } };
    thread.addEventListener('pointerdown', e => {
      const row = e.target.closest('.dm-msg:not(.is-mine)');
      if (!row || !row.dataset.mid) return;
      startX = e.clientX; startY = e.clientY;
      cancel();
      timer = setTimeout(() => {
        timer = null;
        try { if (navigator.vibrate) navigator.vibrate(12); } catch { /* 忽略 */ }
        openDmReport(row.dataset.mid || '');
      }, 550);
    }, { passive: true });
    thread.addEventListener('pointermove', e => {
      // 手指在滚列表时轻微抖动不算长按
      if (timer && (Math.abs(e.clientX - startX) > 8 || Math.abs(e.clientY - startY) > 8)) cancel();
    }, { passive: true });
    ['pointerup', 'pointercancel'].forEach(ev => thread.addEventListener(ev, cancel, { passive: true }));
    thread.addEventListener('contextmenu', e => {
      const row = e.target.closest('.dm-msg:not(.is-mine)');
      if (!row) return;
      e.preventDefault();
      openDmReport(row.dataset.mid || '');
    });
  }
  const input = $('dmText');
  if (input && !input.dataset.dmWired) {
    input.dataset.dmWired = '1';
    input.addEventListener('keydown', e => {
      if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;   // 中文输入法选词时不要误发
      e.preventDefault();
      sendDm();
    });
  }
  bindMaskClose(mask, closeInbox);
  showModal(mask);
}

function closeInbox() {
  stopDmPoll();
  dmCurrent = null;
  const mask = $('dmMask');
  if (mask) hideModal(mask);
  const menu = $('dmMenu');
  if (menu) menu.style.display = 'none';
  // 关窗顺手对齐一次铃铛：私信合成条目应该已经随已读消失了
  if (state.user) loadNotices(true);
}

async function openInbox(threadId) {
  if (!state.user) { openAuth('login'); return; }
  // 收口回内测时（dmBeta=false）列表不给开。带 threadId 的放行——那是从铃铛里的私信条目点进来的，
  // 说明有人主动找过他，服务端也认这条会话。
  if (!threadId && !state.user.dmBeta) { showToast('私信暂时关闭了，过阵子再来'); return; }
  openDmModal();
  dmSetPane(!!threadId);
  if (!threadId) dmRenderChat(false);
  await loadDmThreads();
  if (threadId) await openDmThread(threadId);
  startDmPoll();
}

async function openDmThread(id) {
  if (!state.user) { openAuth('login'); return; }
  dmSetPane(true);
  try {
    const r = await fetch('/api/dm/threads/' + encodeURIComponent(id), { cache: 'no-store' });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || '会话打不开');
    dmCurrent = { ...d, threadId: id };
    dmRenderChat(true);
    dmRenderList();
    // 打开即已读：把水位推到当前时间，未读角标 / 铃铛一起收掉
    await fetch('/api/dm/threads/' + encodeURIComponent(id) + '/read', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}'
    }).catch(() => {});
    const t = dmThreadsCache.find(x => x.id === id);
    if (t) t.unread = 0;
    dmRenderList();
    loadNotices(true);
  } catch (e) {
    showToast(e.message || '会话打不开', undefined, 'err');
  }
}

// 从作者主页 / 作品页进来：ref 可以是用户 id、账号名或个性地址；workId 用来保留作品语境
async function openDmWith(ref, name, workId) {
  if (!state.user) { openAuth('login'); return; }
  if (!state.user.dmBeta) { showToast('私信暂时关闭了，过阵子再来'); return; }
  if (!ref) { showToast('这位作者还没有绑定账号，收不到私信', undefined, 'err'); return; }
  openDmModal();
  dmSetPane(true);
  dmCurrent = null;
  $('dmPeerName').textContent = name || '私信';
  $('dmThread').innerHTML = '<div class="dm-loading">正在打开…</div>';
  try {
    const r = await fetch('/api/dm/with/' + encodeURIComponent(ref) + (workId ? '?workId=' + encodeURIComponent(workId) : ''), { cache: 'no-store' });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || '打不开私信');
    dmCurrent = { ...d, threadId: d.threadId || null };
    dmRenderChat(true);
    if (d.threadId) {
      await fetch('/api/dm/threads/' + encodeURIComponent(d.threadId) + '/read', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}'
      }).catch(() => {});
      loadNotices(true);
    }
    await loadDmThreads(true);
    dmRenderList();
    setTimeout(() => { const el = $('dmText'); if (el && !el.disabled) el.focus(); }, 80);
  } catch (e) {
    showToast(e.message || '打不开私信', undefined, 'err');
    dmSetPane(false);
    dmRenderChat(false);
  }
  startDmPoll();
}

async function sendDm() {
  if (!dmCurrent || !state.user) return;
  const input = $('dmText');
  const btn = $('dmSend');
  const text = (input.value || '').trim();
  if (!text) return;
  if (text.length > 500) { showToast('最多 500 字', undefined, 'err'); return; }
  // 实名核验：私信属于即时通讯，2026-12-12 起第一次发也要先核验（验一次永久有效）。
  // 绑定成功后重入 sendDm()，文本还在输入框里；重入时 status.bound 已为 true，直接走到真正的发送
  {
    const ok = await ensurePhoneVerified(() => sendDm(), '发私信');
    if (!ok) return;
  }
  btn.disabled = true;
  btn.textContent = '发送中…';
  try {
    const payload = dmCurrent.threadId
      ? { threadId: dmCurrent.threadId, text }
      : { to: dmCurrent.peer && dmCurrent.peer.id, text,
          workId: dmCurrent.workContext && dmCurrent.workContext.id ? dmCurrent.workContext.id : '' };
    const r = await fetch('/api/dm/send', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || '发送失败');
    dmCurrent.threadId = d.threadId;
    dmCurrent.messages = (dmCurrent.messages || []).concat(d.message);
    if (d.peer) dmCurrent.peer = d.peer;
    if (d.workContext) dmCurrent.workContext = d.workContext;
    input.value = '';
    dmRenderChat(true);
    await loadDmThreads(true);
    dmRenderList();
  } catch (e) {
    showToast(e.message || '发送失败', undefined, 'err');
  } finally {
    btn.textContent = '发送';
    btn.disabled = !dmCurrent || dmCurrent.canSend === false;
  }
}

function stopDmPoll() {
  if (dmPollTimer) { clearInterval(dmPollTimer); dmPollTimer = null; }
}
function startDmPoll() {
  stopDmPoll();
  // 私信要「像聊天」：弹窗开着时 6 秒对一次；关掉就停，不在后台空转
  dmPollTimer = setInterval(dmPollOnce, 6000);
}
async function dmPollOnce() {
  const mask = $('dmMask');
  if (!state.user || !mask || mask.style.display === 'none') { stopDmPoll(); return; }
  if (document.hidden) return;
  if (!dmCurrent || !dmCurrent.threadId) { await loadDmThreads(true); return; }
  try {
    const r = await fetch('/api/dm/threads/' + encodeURIComponent(dmCurrent.threadId), { cache: 'no-store' });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d) return;
    const before = (dmCurrent.messages || []).length;
    const beforeRead = dmCurrent.peerReadAt || null;   // 2026-12-15：回执变了也要重绘，否则对方读过我消息后标记不会出现
    dmCurrent = { ...d, threadId: dmCurrent.threadId };
    // 只有条数变了才滚到底重绘：否则每 6 秒把正在读的对话拽回底部
    if ((d.messages || []).length !== before) {
      dmRenderChat(true);
      await fetch('/api/dm/threads/' + encodeURIComponent(dmCurrent.threadId) + '/read', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}'
      }).catch(() => {});
      await loadDmThreads(true);
      loadNotices(true);
    } else if ((d.peerReadAt || null) !== beforeRead) {
      const scroller = $('dmThread');
      const top = scroller ? scroller.scrollTop : 0;
      dmRenderChat(false);
      if (scroller) scroller.scrollTop = top;            // 只换已读标记，别把阅读位置顶走
    }
  } catch { /* 轮询失败下一轮再来，不打扰用户 */ }
}

// 举报弹窗：messageId 有值 = 只举报那一条（气泡长按/右键），空 = 整段对话
function openDmReport(messageId) {
  if (!dmCurrent || !dmCurrent.threadId) return;
  const modal = $('dmReportModal');
  if (!modal) return;
  dmReportMsgId = String(messageId || '');
  dmReportReason = '';
  $('dmReportTo').textContent = dmReportMsgId
    ? `对象：${dmPeerName(dmCurrent.peer)} · 针对选中的那条消息`
    : `对象：${dmPeerName(dmCurrent.peer)} · 针对整段对话`;
  const box = $('dmReportReasons');
  box.innerHTML = DM_REPORT_REASONS.map(r =>
    `<button type="button" class="dm-reason" data-reason="${escapeHtml(r)}">${escapeHtml(r)}</button>`).join('');
  box.querySelectorAll('[data-reason]').forEach(b => {
    b.onclick = () => {
      dmReportReason = b.dataset.reason;
      box.querySelectorAll('.dm-reason').forEach(x => x.classList.toggle('is-on', x === b));
    };
  });
  $('dmReportDesc').value = '';
  $('dmReportBlock').checked = true;
  const btn = $('dmReportBtn');
  btn.disabled = false;
  btn.textContent = '提交举报';
  const menu = $('dmMenu');
  if (menu) menu.style.display = 'none';
  showModal(modal);
}

async function submitDmReport() {
  if (!dmCurrent || !dmCurrent.threadId) return;
  if (!dmReportReason) { showToast('先选一个举报原因', undefined, 'err'); return; }
  const btn = $('dmReportBtn');
  btn.disabled = true;
  btn.textContent = '提交中…';
  try {
    const r = await fetch('/api/dm/threads/' + encodeURIComponent(dmCurrent.threadId) + '/report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        reason: dmReportReason,
        description: $('dmReportDesc').value.trim(),
        messageId: dmReportMsgId,
        alsoBlock: !!$('dmReportBlock').checked
      })
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || '举报提交失败');
    if (Array.isArray(d.blockedUsers)) {
      state.blockedUsers = d.blockedUsers;
      if (state.user) state.user.blockedUsers = d.blockedUsers;
    }
    if (d.blocked) {
      dmCurrent.blockedByMe = true;
      dmCurrent.canSend = false;
      dmCurrent.reason = '你已屏蔽对方，私信已关闭';
      dmRenderChat(false);
      dmRenderList();
    }
    hideModal($('dmReportModal'));
    showToast(d.message || '举报已提交', undefined, 'ok');
  } catch (e) {
    showToast(e.message || '举报提交失败', undefined, 'err');
  } finally {
    btn.disabled = false;
    btn.textContent = '提交举报';
  }
}

async function dmMenuAction(act) {
  const menu = $('dmMenu');
  if (menu) menu.style.display = 'none';
  if (!dmCurrent || !dmCurrent.threadId) return;
  const id = dmCurrent.threadId;
  const peer = dmCurrent.peer || {};
  if (act === 'report') { openDmReport(''); return; }
  if (act === 'mute') {
    const next = !dmCurrent.muted;
    try {
      const r = await fetch('/api/dm/threads/' + encodeURIComponent(id) + '/mute', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ muted: next })
      });
      if (!r.ok) throw new Error('设置失败');
      dmCurrent.muted = next;
      const t = dmThreadsCache.find(x => x.id === id);
      if (t) t.muted = next;
      dmRenderChat(false);
      showToast(next ? '这段对话已免打扰' : '已恢复提示');
    } catch (e) { showToast(e.message || '设置失败', undefined, 'err'); }
    return;
  }
  if (act === 'clear') {
    if (!confirm('清空这段对话？只清你这边，对方那边的记录还在。')) return;
    try {
      await fetch('/api/dm/threads/' + encodeURIComponent(id) + '/clear', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      dmCurrent = null;
      dmSetPane(false);
      dmRenderChat(false);
      await loadDmThreads(true);
      loadNotices(true);
      showToast('已清空这段对话');
    } catch { showToast('清空失败', undefined, 'err'); }
    return;
  }
  if (act === 'block') {
    if (!peer.username) return;
    const unblock = !!dmCurrent.blockedByMe;
    if (!unblock && !confirm(`屏蔽 @${peer.username}？屏蔽后对方的作品不再出现在你的列表里，也不能再互发私信。`)) return;
    try {
      const r = await fetch('/api/users/' + encodeURIComponent(peer.username) + '/block', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on: !unblock })
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || '操作失败');
      if (state.user) state.user.blockedUsers = d.blockedUsers || [];
      state.blockedUsers = d.blockedUsers || [];
      dmCurrent.blockedByMe = !unblock;
      dmCurrent.canSend = unblock;
      if (!unblock) dmCurrent.reason = '你已屏蔽对方，私信已关闭';
      dmRenderChat(false);
      dmRenderList();
      showToast(unblock ? '已取消屏蔽' : '已屏蔽，私信通道已关闭');
    } catch (e) { showToast(e.message || '操作失败', undefined, 'err'); }
  }
}

// 我的认领申请（用于详情里显示「审核中 / 已认领」状态）
async function loadMyClaims() {
  if (!state.user) { state.myClaims = []; return; }
  try { state.myClaims = await (await fetch('/api/me/claims')).json(); }
  catch { state.myClaims = []; }
}
function myClaimOf(workId) {
  const list = Array.isArray(state.myClaims) ? state.myClaims : [];
  return list.find(c => c.workId === workId && c.status === 'pending')
      || list.find(c => c.workId === workId && c.status === 'approved') || null;
}

// 登录报错内联显示：贴着登录按钮，不用 toast 飘在别处
function setLoginErr(msg) {
  const el = $('loginErr');
  if (!el) return;
  if (msg) { el.textContent = msg; el.hidden = false; } else { el.hidden = true; }
}

// ---------- 注册用户名逐条校验（2026-12-29） ----------
// 站长定：常驻那一段「可用中文、字母…不能用 admin…」把注册表单撑得太高，
// 改成不常驻、不符合哪一条只提示哪一条。规则逐条对齐服务端
// /api/register（NAME_RE + nameShapeError + nameImpersonation + contactAccountKind），
// 只做「提前提示 + 减少无效请求」，最终判定仍以服务端为准（敏感词、查重等留在服务端返回时就地显示）。
const REG_RESERVED_NAMES = ['admin', 'administrator', '管理员', '匿名', 'root', 'system', '官方', 'official'];
const REG_RESERVED_ROOTS_EN = ['admin', 'administrator', 'moderator', 'webmaster', 'sysadmin', 'superuser', 'official', 'support', 'noreply'];
const REG_RESERVED_WORDS_EN = ['root', 'system', 'staff', 'team', 'help', 'security', 'mod', 'mods', 'service'];
const REG_RESERVED_ROOTS_ZH = ['管理', '管理員', '官方', '客服', '站长', '站長', '小编', '小編', '审核', '審核',
  '版主', '系统', '系統', '公告', '通知', '站务', '站務', '版务', '版務', '小助手', '小住客'];
const REG_RESERVED_BRANDS = ['造梦酒馆', '造梦酒館', '酒馆官方', '酒館官方', 'zaomeng', 'dreamsaloon'];
const REG_AD_NAME_WORDS = ['加v', '加微', '加我', '代做', '接单', '刷单', '包过', '招代理', '免费领', '私聊'];
const REG_NAME_RE = /^[\w\u4e00-\u9fa5·\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u200D\uFE0F]{2,50}$/u;
const REG_EMOJI_ALL_RE = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}]/gu;
const REG_NON_EMOJI_RE = /[^\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u200D\uFE0F]/u;

function regFingerprint(name) {
  let s = String(name || '');
  try { s = s.normalize('NFKC'); } catch (e) { /* 老浏览器不支持就跳过 */ }
  return s.toLowerCase()
    .replace(/[\u200b-\u200f\u202a-\u202e\ufeff]/g, '')
    .replace(/[_\-·・.“”"'`、]/g, '')
    .replace(/[1l|!íìîï]/g, 'i')
    .replace(/0/g, 'o')
    .replace(/rn/g, 'm')
    .replace(/vv/g, 'w');
}

function regUsernameError(raw) {
  const name = String(raw || '').trim();
  if (name.length < 2 || name.length > 50) return '用户名需 2-50 位';
  // 手机号 / 邮箱可直接当账号名：跳过字符与冒充校验（服务端 contactAccountKind 同口径）
  const phoneDigits = name.replace(/[\s\-()]/g, '').replace(/^\+?86/, '');
  if (/^1[3-9]\d{9}$/.test(phoneDigits) || /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(name)) return '';
  // 1) 字符集合
  if (!REG_NAME_RE.test(name)) return '用户名只能用中文、字母、数字、下划线或 emoji';
  // 2) 形状 / emoji
  const emojis = name.match(REG_EMOJI_ALL_RE) || [];
  if (emojis.length) {
    if (!REG_NON_EMOJI_RE.test(name)) return '账号名不能全是 emoji';
    if (emojis.length > 3) return '账号名最多 3 个 emoji';
  }
  if (/^[^A-Za-z0-9\u4e00-\u9fa5]+$/.test(name)) return '账号名不能全是符号';
  if (/^[\d_]+$/.test(name)) return '账号名不能只有数字和下划线';
  if (/(.)\1{3,}/.test(name)) return '账号名不要用连续重复的字符';
  // 3) 冒充站方 / 品牌 / 导流
  const low = name.toLowerCase();
  if (REG_RESERVED_NAMES.includes(low)) return '这个名字不可用，换一个吧';
  const fp = regFingerprint(name);
  const roots = REG_RESERVED_ROOTS_EN.concat(REG_RESERVED_ROOTS_ZH, REG_RESERVED_BRANDS);
  if (roots.some(w => fp.includes(regFingerprint(w)))) return '这个名字容易被误认为站方，换一个吧';
  let spaced = low;
  try { spaced = spaced.normalize('NFKC'); } catch (e) { /* 忽略 */ }
  spaced = spaced.replace(/[_\-·・.\s]+/g, ' ');
  if (REG_RESERVED_WORDS_EN.some(w => new RegExp('(^|[^a-z])' + w + '([^a-z]|$)').test(spaced))) {
    return '这个名字容易被误认为站方，换一个吧';
  }
  if (REG_AD_NAME_WORDS.some(w => fp.includes(regFingerprint(w)))) return '名字里不要留联系方式或推广语';
  if (/(https?:|www[._-]|\.(com|cn|net|org|top|xyz|cc)\b)/i.test(name)) return '名字里不要带网址';
  if (/(^|[^a-z])(wx|vx|wechat|weixin|qq)([^a-z]|$)/i.test(spaced)) return '名字里不要留联系方式';
  return '';
}

function setRegUserErr(msg) {
  const el = $('regUserErr');
  if (!el) return;
  el.textContent = msg || '';
  el.hidden = !msg;
}

// ---------- 注册后补全昵称弹窗（2026-12-29） ----------
// 昵称从注册表单挪到这里：注册成功后再弹一次，可点「随机」、自填或跳过；
// 保存走既有 /api/me/nickname，沿用服务端昵称校验 + AI 初审，新号不受 7 天冷却限制。
function setNickSetupErr(msg) {
  const el = $('nickSetupErr');
  if (!el) return;
  el.textContent = msg || '';
  el.hidden = !msg;
}
function openNickSetupModal() {
  const box = $('nickSetupModal');
  if (!box || !state.user || state.user.nickname) return;
  setupNickSetup();
  const inp = $('nickSetupInput');
  if (inp) { inp.value = ''; inp.dataset.auto = ''; }
  setNickSetupErr('');
  showModal(box);
  setTimeout(() => { const i = $('nickSetupInput'); if (i) i.focus(); }, 60);
}
function closeNickSetupModal() {
  const box = $('nickSetupModal');
  if (box) hideModal(box);
}
function setupNickSetup() {
  const box = $('nickSetupModal');
  if (!box || box.dataset.wired) return;
  box.dataset.wired = '1';
  const inp = $('nickSetupInput'), dice = $('nickSetupDice'), form = $('nickSetupForm');
  if (inp) inp.addEventListener('input', () => {
    inp.dataset.auto = '';
    setNickSetupErr('');
  });
  if (dice) dice.onclick = () => {
    const n = randomNick();
    if (!n) return;
    inp.value = n;
    inp.dataset.auto = '1';
    setNickSetupErr('');
    dice.classList.remove('is-roll');
    void dice.offsetWidth;
    dice.classList.add('is-roll');
  };
  $('nickSetupClose').onclick = closeNickSetupModal;
  $('nickSetupSkip').onclick = closeNickSetupModal;
  bindMaskClose(box, closeNickSetupModal);
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const raw = (inp && inp.value || '').trim();
    if (!raw) { setNickSetupErr('填一个昵称，或点「随机」生成，也可以先跳过'); if (inp) inp.focus(); return; }
    const btn = $('nickSetupSave');
    btn.disabled = true; btn.textContent = '保存中…';
    setNickSetupErr('');
    try {
      const r = await fetch('/api/me/nickname', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nickname: raw })
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || d.error) throw new Error(d.error || '保存失败，稍后再试');
      if (state.user) state.user.nickname = d.nickname || '';
      renderAuthBox();
      saveMeSnapshot();
      closeNickSetupModal();
      showToast(d.nickname ? `昵称已设好：「${d.nickname}」` : '已恢复用账号名展示', undefined, 'ok');
    } catch (err) {
      setNickSetupErr(err.message || '保存失败，稍后再试');
    } finally {
      btn.disabled = false; btn.textContent = '保存昵称';
    }
  });
}

// 2026-12-22 站长定：注册即手机实名后「验证码注册」与普通注册完全重复，合并为单一「注册」入口（自选用户名）。
// 原 codereg 表单/逻辑已删（备份 02-auth.js.bak-mergeauth-20261222-2020）；后台 /api/register/code 接口暂留兼容，无前端入口。
function setupAuthForms() {
  $('closeAuth').onclick = () => { stopWxScanPoll(); wxScanBackToForms(); hideModal(authModal); pendingPublish = false; keepUploadOnAuth = false; };
  // 密码可见切换：登录、注册两个框共用一套逻辑（点一下显示，再点隐藏）
  const wirePwEye = (eyeId, inputId) => {
    const eye = $(eyeId), input = $(inputId);
    if (!eye || !input) return;
    eye.onclick = () => {
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      eye.classList.toggle('is-on', show);
      input.focus();
    };
  };
  wirePwEye('loginPassEye', 'loginPass');
  wirePwEye('regPassEye', 'regPass');
  // 用户名：输入中只在已有明确违规时就地提示对应那一条（长度不足 2 位先不报，避免边打边红）；
  // 失焦 / 提交再做完整校验，合规时完全不占位，注册表单不增高。
  const regUser = $('registerForm') && $('registerForm').querySelector('input[name="username"]');
  if (regUser) {
    regUser.addEventListener('input', () => {
      const v = regUser.value.trim();
      setRegUserErr(v.length < 2 ? '' : regUsernameError(v));
    });
    regUser.addEventListener('blur', () => setRegUserErr(regUsernameError(regUser.value)));
  }
  // 登录/注册弹窗不绑遮罩点击关闭：填了一半的账号密码不该被一次误触清掉，只留右上 ✕ 关闭
  $('toRegister').onclick = e => { e.preventDefault(); switchAuth('register'); };
  $('toLogin').onclick = e => { e.preventDefault(); switchAuth('login'); };
  // 昵称已挪到注册成功后的补全弹窗（openNickSetupModal），注册表单不再有 #regNick / #regNickDice
  const ghBtn = $('ghLoginBtn');
  if (ghBtn) ghBtn.onclick = startGithubLogin;
  const gBtn = $('gLoginBtn');
  if (gBtn) gBtn.onclick = startGoogleLogin;
  const wxBtn = $('wxScanBtn');
  if (wxBtn) wxBtn.onclick = startWxScanLogin;
  const wxBack = $('wxScanBack');
  if (wxBack) wxBack.onclick = () => { stopWxScanPoll(); wxScanBackToForms(); };
  const wxRefresh = $('wxScanRefreshBtn');
  if (wxRefresh) wxRefresh.onclick = (e) => { e.preventDefault(); startWxScanLogin(); };

  $('loginForm').addEventListener('submit', async e => {
    e.preventDefault();
    const box = $('loginUpgrade');
    if (box) box.style.display = 'none'; // 重新提交时先收起上次的转注册提示
    setLoginErr('');
    const btn = $('loginBtn2');
    btn.disabled = true; btn.textContent = '登录中...';
    try {
      const fd = new FormData(e.target);
      const payload = Object.fromEntries(fd);
      payload.remember = !!fd.get('remember');
      const res = await fetch('/api/login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok) {
        // 用户名不存在：给出「用这个名字和刚输的密码直接注册」的确认入口（不静默创建，防手滑打错名字多出账号）
        if (data.notFound) { showLoginUpgrade(String(fd.get('username') || ''), String(fd.get('password') || ''), payload.remember); return; }
        throw new Error(data.error || '登录失败');
      }
      afterAuth(data);
    } catch (err) { setLoginErr(err.message); }
    finally { btn.disabled = false; btn.textContent = '登录'; }
  });

// 登录时用户名不存在 → 引导到完整注册表单（2026-12-22：注册即手机实名，
// 不再「一键注册」绕过手机号验证；把刚输入的账号密码带过去，用户只补手机号验证码即可）
function showLoginUpgrade(username, password, remember) {
  const box = $('loginUpgrade');
  if (!box || !username) { showToast('该用户名还没有注册', undefined, 'err'); return; }
  $('loginUpgradeText').innerHTML =
    `用户名「<b>${escapeHtml(username)}</b>」还没注册。点下面按钮去注册，填好手机号和验证码就完成（账号密码已经帮你带过去）。`;
  $('upgradeRegBtn').onclick = () => {
    switchAuth('register');
    const u = $('registerForm') && $('registerForm').querySelector('input[name="username"]');
    const p = $('regPass');
    if (u) u.value = username;
    if (p) p.value = password || '';
    const row = $('regSmsRow');
    const ph = $('regPhone');
    if (row && row.style.display !== 'none' && ph) { try { ph.focus(); } catch { /* 忽略 */ } }
    showToast('注册需完成手机号验证，填好验证码再提交', 4000, 'ok');
  };
  $('upgradeCancel').onclick = () => { box.style.display = 'none'; };
  box.style.display = '';
}

  $('registerForm').addEventListener('submit', async e => {
    e.preventDefault();
    const regUser = $('registerForm').querySelector('input[name="username"]');
    const userErr = regUsernameError(regUser ? regUser.value : '');
    if (userErr) {
      setRegUserErr(userErr);
      if (regUser) regUser.focus();
      return;
    }
    setRegUserErr('');
    const btn = $('registerBtn');
    btn.disabled = true; btn.textContent = '注册中...';
    try {
      const fd = new FormData(e.target);
      const payload = Object.fromEntries(fd);
      payload.remember = !!fd.get('remember');
      // 2026-12-22 注册即手机实名：通道强制期间手机号 + 验证码必填；未开通道时区块隐藏，按老流程去掉这两个字段
      const smsOn = $('regSmsRow') && $('regSmsRow').style.display !== 'none';
      if (smsOn) {
        if (!/^1[3-9]\d{9}$/.test(String(payload.phone || '').trim())) throw new Error('请填写正确的 11 位手机号');
        if (!/^\d{4,8}$/.test(String(payload.code || '').trim())) throw new Error('请填写短信验证码');
        payload.phone = String(payload.phone).trim();
        payload.code = String(payload.code).trim();
      } else { delete payload.phone; delete payload.code; }
      // 带上来路分享者：注册后由服务端判断是否给邀请人加分（同 IP 有严格上限）
      payload.ref = (refStore() || {}).ref || '';
      // 2026-12-29：昵称不再随注册提交，注册成功后由 openNickSetupModal 单独补全
      const res = await fetch('/api/register', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok) throw new Error(String(data.error || '注册失败'));
      smsForgetSent(payload.phone);    // 注册成功 = 这个码已经消费掉，别再提示还能用
      afterAuth(data, 'register');
      if (data.phoneVerified && Number(data.bonus) > 0) showToast(`注册完成，实名奖励 +${data.bonus} 盏灯火已到账`, 4000, 'ok');
    } catch (err) {
      // 服务端才握有的规则（敏感词 / 撞号 / 撞个性地址 / 撞账号 ID）：就地贴在用户名框下，同样只提示这一条
      const msg = err.message || '注册失败';
      const isUserErr = regUser && /用户名|账号名|名字|个性地址|账号 ID/.test(msg);
      if (isUserErr) { setRegUserErr(msg); regUser.focus(); }
      else showToast(msg, undefined, 'err');
    }
    finally { btn.disabled = false; btn.textContent = '注册并登录'; }
  });
}

// ---------- 邮箱绑定 / 邮箱找回密码（前端侧） ----------
// 服务端是 email-auth.js + server.js 的 /api/email/*。
// 通道没开通时整个入口自动隐藏（status.enabled=false），不显示点了没反应的按钮。
let emailChannelOn = false;
async function loadEmailStatus() {
  try {
    const r = await fetch('/api/email/status');
    const d = await r.json();
    emailChannelOn = !!(d && d.enabled);
    // 登录弹窗「忘记密码？」入口：只有通道开了才亮（否则用户点进去发不出码）
    const wrap = $('forgotPwWrap');
    if (wrap) wrap.style.display = emailChannelOn ? '' : 'none';
    // 设置页行：开了通道才显示
    const row = $('stEmail');
    if (row) row.style.display = emailChannelOn ? '' : 'none';
  } catch { emailChannelOn = false; }
}
function emailErr(id, msg) {
  const el = $(id);
  if (!el) return;
  el.textContent = msg || '';
  el.hidden = !msg;
}
function validEmail(v) { return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(v || '').trim()); }

// 发码按钮共用逻辑：60 秒倒计时，失败不进入倒计时
function wireEmailSend(btnId, inputId, sceneLabel) {
  const btn = $(btnId);
  if (!btn || btn.dataset.wired) return;
  btn.dataset.wired = '1';
  btn.onclick = async () => {
    const input = $(inputId);
    const email = (input && input.value || '').trim();
    if (!validEmail(email)) { showToast('先填一个正确的邮箱地址', undefined, 'err'); return; }
    const old = btn.textContent;
    btn.disabled = true;
    btn.textContent = '发送中…';
    try {
      const r = await fetch('/api/email/send', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, scene: sceneLabel }),
      });
      const d = await r.json();
      if (!r.ok || !d.ok) throw new Error((d && d.error) || '验证码发送失败');
      if (d.mode === 'local') showToast('验证码已打到服务器控制台（本地降级模式）', undefined, 'ok');
      else showToast('验证码已发送，请查收邮件（含垃圾箱）', undefined, 'ok');
      let left = Number(d.ttl) || 60;
      btn.textContent = left + 's 后重发';
      const timer = setInterval(() => {
        left -= 1;
        if (left <= 0) { clearInterval(timer); btn.disabled = false; btn.textContent = '重新获取'; }
        else btn.textContent = left + 's 后重发';
      }, 1000);
      return;
    } catch (e) {
      showToast(e.message || '验证码发送失败', undefined, 'err');
    } finally {
      if (btn.disabled && btn.textContent === '发送中…') { btn.disabled = false; btn.textContent = old; }
    }
  };
}

// 任务中心（2026-12-02）和账号设置共用同一个开窗入口：清空表单、按当前绑定状态改提示
// 都收在这里，两处各写一遍迟早会漏掉旧验证码残留。
function openEmailBindModal() {
  const u = state.user || {};
  $('bindEmail').value = '';
  $('bindEmailCode').value = '';
  emailErr('bindEmailErr', '');
  const hint = $('emailBindHint');
  if (hint) hint.textContent = u.hasEmail
    ? `当前绑定：${u.emailMasked || '已绑定'}。换成新邮箱后，旧邮箱将不能再用来找回密码。`
    : '绑定后可以用邮箱找回密码。邮箱加密保存，不会出现在主页和作品里。';
  showModal($('emailBindModal'));
  setTimeout(() => { try { $('bindEmail').focus(); } catch { /* 已关闭 */ } }, 80);
}

// 2026-12-22 站长定：注册成功后的一条温和提示「绑个邮箱，忘了密码能自己找回」。
// 非强制：只发一条带「去绑定」按钮的 toast，不弹窗拦路；等欢迎/实名奖励 toast 收掉再出，
// 别互相盖掉。邮箱通道没开（收不到码）或已经绑了邮箱都不提。
function maybeNudgeBindEmail() {
  if (!state.user || state.user.hasEmail) return;
  const fire = () => {
    if (!emailChannelOn || !state.user || state.user.hasEmail) return;
    const t0 = Date.now();
    const tick = () => {
      if (!state.user || state.user.hasEmail) return;
      const t = document.getElementById('toast');
      const busy = t && t.classList.contains('show');
      if (busy && Date.now() - t0 < 7000) { setTimeout(tick, 400); return; }
      showToast('绑个邮箱，忘了密码能自己找回', 8000, undefined, {
        label: '去绑定',
        onClick: () => { try { openEmailBindModal(); } catch { /* 弹窗没就绪就算了 */ } },
      });
    };
    setTimeout(tick, 2600);
  };
  if (emailChannelOn) fire(); else loadEmailStatus().then(fire).catch(() => {});
}

function setupEmailAuth() {
  // 1) 绑定邮箱弹窗
  const bindForm = $('emailBindForm');
  if (bindForm) {
    wireEmailSend('bindEmailSend', 'bindEmail', 'bind');
    const close = () => hideModal($('emailBindModal'));
    if ($('emailBindClose')) $('emailBindClose').onclick = close;
    if ($('emailBindCancel')) $('emailBindCancel').onclick = close;
    bindMaskClose($('emailBindModal'), close);
    bindForm.addEventListener('submit', async e => {
      e.preventDefault();
      emailErr('bindEmailErr', '');
      const email = ($('bindEmail').value || '').trim();
      const code = ($('bindEmailCode').value || '').trim();
      if (!validEmail(email)) { emailErr('bindEmailErr', '邮箱格式不正确'); return; }
      if (!/^\d{6}$/.test(code)) { emailErr('bindEmailErr', '请填写 6 位数字验证码'); return; }
      const btn = $('bindEmailSave'), old = btn.textContent;
      btn.disabled = true; btn.textContent = '绑定中…';
      try {
        const r = await fetch('/api/me/email', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, code }),
        });
        const d = await r.json();
        if (!r.ok || !d.ok) throw new Error((d && d.error) || '绑定失败');
        if (state.user) { state.user.hasEmail = true; state.user.emailMasked = d.masked || ''; }
        hideModal($('emailBindModal'));
        showToast('邮箱绑定成功，现在可以用它找回密码了', undefined, 'ok');
        renderSettingsPage();
        // 从任务中心弹的窗，绑完就地刷新那一行（服务端 /api/tasks 才是状态源）
        if (zmPath() === '/tasks') renderTasksPage();
      } catch (err) { emailErr('bindEmailErr', err.message || '绑定失败'); }
      finally { btn.disabled = false; btn.textContent = old; }
    });
  }

  // 2) 找回密码弹窗
  const recoverForm = $('emailRecoverForm');
  if (recoverForm) {
    wireEmailSend('recoverSend', 'recoverEmail', 'recover');
    const close = () => hideModal($('emailRecoverModal'));
    if ($('emailRecoverClose')) $('emailRecoverClose').onclick = close;
    if ($('emailRecoverBack')) $('emailRecoverBack').onclick = () => {
      close();
      setTimeout(() => openAuth('login'), 60);
    };
    bindMaskClose($('emailRecoverModal'), close);
    recoverForm.addEventListener('submit', async e => {
      e.preventDefault();
      emailErr('recoverErr', '');
      const email = ($('recoverEmail').value || '').trim();
      const code = ($('recoverCode').value || '').trim();
      const pass = $('recoverNewPass').value;
      if (!validEmail(email)) { emailErr('recoverErr', '邮箱格式不正确'); return; }
      if (!/^\d{6}$/.test(code)) { emailErr('recoverErr', '请填写 6 位数字验证码'); return; }
      if (pass.length < 6) { emailErr('recoverErr', '新密码至少 6 位'); return; }
      const btn = $('recoverSave'), old = btn.textContent;
      btn.disabled = true; btn.textContent = '重置中…';
      try {
        const r = await fetch('/api/email/recover', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, code, newPassword: pass }),
        });
        const d = await r.json();
        if (!r.ok || !d.ok) throw new Error((d && d.error) || '重置失败');
        hideModal($('emailRecoverModal'));
        showToast('密码已重置，请用新密码登录', undefined, 'ok');
        setTimeout(() => openAuth('login'), 60);
      } catch (err) { emailErr('recoverErr', err.message || '重置失败'); }
      finally { btn.disabled = false; btn.textContent = old; }
    });
  }

  // 3) 登录弹窗里的「忘记密码？」入口
  const forgot = $('forgotPwEmail');
  if (forgot) forgot.onclick = e => {
    e.preventDefault();
    hideModal($('authModal'));
    setTimeout(() => showModal($('emailRecoverModal')), 60);
  };

  // 4) 新密码右侧小眼睛
  const eye = $('recoverNewPassEye');
  if (eye) eye.onclick = () => {
    const inp = $('recoverNewPass');
    inp.type = inp.type === 'password' ? 'text' : 'password';
  };

  // 5) 通道状态异步拉取（不阻塞首屏）
  loadEmailStatus();
}

// ---------- 手机实名核验（前端侧） ----------
// 服务端是 sms-auth.js + server.js 的 /api/sms/*。口径（2026-12-12 改）：
//   注册：不收手机号，也不发码——不把人挡在注册门口。
//   发布：作品 / 酒馆帖 / 回应 / 想法 / 私信，任何一次都在提交前 ensurePhoneVerified()
//         弹窗核验，验过永久有效；浏览、点赞、收藏一律不拦。
//         原来的「第一次发布先放行」已取消（站长要尽量把号码收进来）。
//   是否需要拦由服务端 /api/sms/status.needPhone 现算（前端不自己数作品/帖子），
//   通道没开通时恒为 false。代码可以比配置先上线，行为不能跑在配置前面。
let smsStatusCache = null;
async function smsStatus(force) {
  if (!smsStatusCache || force) {
    try { smsStatusCache = await (await fetch('/api/sms/status', { cache: 'no-store' })).json(); }
    catch { smsStatusCache = { required: false, enabled: false, bound: false, needPhone: false, needPhoneOnPublish: false }; }
  }
  return smsStatusCache;
}

// 发码记录只记「什么时候发的、多久有效、发了几次」，不存验证码本身。
// 默认 2 小时有效（2026-12-02 起，受阿里云 SendSmsVerifyCode 的 ValidTime 上限约束），
// 允许重发一次，第二次之后再点就不让发了
// （重发会作废旧码 + 多花一条短信）。记录放 sessionStorage，关弹窗 / 刷新页面都还在；
// 核验收功后清掉，免得拿一个用完的码继续算次数。
const SMS_SENT_KEY = 'dm:smsSent:';
function smsSentKey(phone) { return SMS_SENT_KEY + String(phone || '').replace(/\D/g, ''); }
function smsGetSent(phone) {
  try {
    const raw = sessionStorage.getItem(smsSentKey(phone));
    if (!raw) return null;
    const rec = JSON.parse(raw);
    const at = Number(rec && rec.at), ttl = Number(rec && rec.ttl);
    if (!at || !ttl) return null;
    if (Date.now() - at >= ttl * 1000) { sessionStorage.removeItem(smsSentKey(phone)); return null; }
    return { at, ttl, n: Math.max(1, Number(rec && rec.n) || 1) };
  } catch { return null; }
}
function smsRememberSent(phone, ttl) {
  const prev = smsGetSent(phone);
  const n = (prev ? prev.n : 0) + 1;
  try { sessionStorage.setItem(smsSentKey(phone), JSON.stringify({ at: Date.now(), ttl: Number(ttl) || 7200, n })); }
  catch { /* 隐私模式下写不了，顶多少一次提醒，不影响发码 */ }
}
function smsForgetSent(phone) {
  try { sessionStorage.removeItem(smsSentKey(phone)); } catch { /* 同上 */ }
}
function smsTtlText(sec) {
  const min = Math.max(1, Math.round(Number(sec || 7200) / 60));
  return min >= 60 ? `${Math.round(min / 6) / 10} 小时` : `${min} 分钟`;
}

// 发码按钮的 60 秒重发间隔（服务端还有同号 5 条/天、IP 10 条/天，这只是最表层的体验）。
// 跟验证码「多久过期」是两回事：有效期由服务端 validTime 定，按钮只管别让人连点。
// 弹窗中途关掉计时继续走没关系：按钮是同一个，重新打开接着倒，倒完才能再点。
function smsCountdown(btn) {
  let n = 60;
  btn.disabled = true;
  btn.textContent = `${n}s 后重发`;
  const t = setInterval(() => {
    n -= 1;
    if (n <= 0) { clearInterval(t); btn.disabled = false; btn.textContent = '获取验证码'; return; }
    btn.textContent = `${n}s 后重发`;
  }, 1000);
}

// 投递回执轮询（2026-12-02）：发码接口 OK 只代表提交成功，空号/停机/欠费是运营商回执阶段才判失败。
// 不查回执的话前端提示「已发送」、用户却永远收不到码——这里拿 outId 定时问一次投递结果，
// 失败就把「停机/空号/暂停」等真实原因显示给用户，让他换号别干等。
// 生命周期刻意收敛：最多问 12 次 × 3 秒 = 36 秒，拿到终态即停；回执晚于 36 秒到达就无法即时提示了，
// 这是体验与「别让定时器一直挂着」的折中——验证码有效期 2 小时，不可能轮询那么久。
// 弹窗关掉后 DOM 还在（只是隐藏），轮询照跑不报错；提示走全局 toast，不依赖弹窗是否可见。
function smsWatchDelivery(outId) {
  if (!outId) return;
  let left = 12;
  const poll = async () => {
    try {
      const d = await (await fetch('/api/sms/delivery?out=' + encodeURIComponent(outId), { cache: 'no-store' })).json();
      if (d.status === 'failed') {
        const why = d.errMsg ? `：${String(d.errMsg).replace(/[<>]/g, '')}` : '';
        showToast(`短信投递失败${why}，请确认号码能否正常接收短信或更换号码`, 8000, 'err');
        return;   // 终态：停
      }
      if (d.status === 'delivered' || d.status === 'unknown') return;   // 送达 / 记录已过期：停
    } catch { /* 查询失败不提示用户：这只是一条短信的投递状态，不值得为它打断流程 */ }
    if (--left > 0) setTimeout(poll, 3000);
  };
  setTimeout(poll, 2500);   // 首次晚一点：回执几乎不会在 2.5 秒内到，别白发一次请求
}

async function smsSendCode(phone, btn, retried) {
  const p = String(phone || '').trim();
  if (!/^1[3-9]\d{9}$/.test(p)) { showToast('请先填写正确的手机号', undefined, 'err'); return false; }

  // 有效期内能重发一次，第二次之后才拦：服务端同样按次数闸，这里先挡一层别白过滑块。
  const prev = smsGetSent(p);
  const resending = !!(prev && prev.n >= 1);
  if (prev && prev.n >= 2) {
    const leftSec = Math.max(1, Math.ceil((prev.ttl * 1000 - (Date.now() - prev.at)) / 1000));
    showToast(`已经重发过一次，${smsTtlText(leftSec)}内不能再次获取，请用刚收到的验证码`, 5000, 'ok');
    return false;
  }

  // 人机验证在发码之前：拿不到票就不发请求。
  // 服务端同样硬校验（没票直接 403 NEED_CAPTCHA），这里挡在前面只是不让用户
  // 点了「获取验证码」才吃到一堆错误——先让他看懂要做什么。
  const st = await smsStatus();
  let ticket = '';
  if (st && st.captcha) {
    const captchaReady = await ensureScript('/captcha.js', 'ZmCaptcha');
    if (!captchaReady || !window.ZmCaptcha) { showToast('验证组件没加载出来，请刷新页面重试', undefined, 'err'); return false; }
    ticket = await window.ZmCaptcha.open();
    if (!ticket) return false;      // 用户关掉了验证：安静退出，别弹错误提示
  }

  btn.disabled = true;
  try {
    const r = await fetch('/api/sms/send', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: p, ticket })
    });
    const d = await r.json().catch(() => ({}));
    // 403 + NEED_CAPTCHA：多半是「后台刚把强制核验打开，前端缓存还是旧的」。
    // 清缓存重来一次，让这次走滑块；重试过就不再循环，直接把错误抛给用户。
    if (r.status === 403 && d.code === 'NEED_CAPTCHA' && !retried) {
      smsStatusCache = null;
      btn.disabled = false;
      return smsSendCode(phone, btn, true);
    }
    if (!r.ok) { showToast(d.error || '验证码发送失败，稍后再试', undefined, 'err'); btn.disabled = false; return false; }
    smsCountdown(btn);
    smsRememberSent(p, d.ttl);
    // 有效期跟服务端走，别在前端写死「5 分钟」——后台改了 duration 后文案会跟着变
    const ttlText = smsTtlText(d.ttl);
    showToast(resending
      ? `已重发（这是最后一次，${ttlText}内不能再获取），注意查收短信`
      : `验证码已发送，${ttlText}内有效，注意查收短信`, resending ? 6000 : 4000, 'ok');
    // 后台盯着投递回执：空号/停机会在几秒后回执失败，届时再弹一条明确提示（见 smsWatchDelivery）
    smsWatchDelivery(d.outId);
    return true;
  } catch { btn.disabled = false; showToast('网络异常，稍后再试', undefined, 'err'); return false; }
}

// 2026-12-22 公安备案整改：注册即手机实名（通道强制期间展开「手机号 + 验证码」两栏并置 required）。
// 与 /api/register、publishGate 共用 smsRequired 口径：通道没开时收起并禁用，不挡注册。
async function refreshRegSmsRow(force) {
  const row = $('regSmsRow');
  if (!row) return;
  let on = false;
  try { const st = await smsStatus(force); on = !!(st && st.required); } catch { on = false; }
  row.style.display = on ? '' : 'none';
  row.querySelectorAll('input').forEach(i => { i.disabled = !on; i.required = on; if (!on) i.value = ''; });
}

// 发布前的统一闸口。after = 核验**成功后**才要继续的那件事（绑定成功的回调里会调它，
// 见 setupPhoneVerify 的 phoneForm submit）；无需核验时直接 return true，让调用方继续。
// **千万别在这里顺手 after()**：现在投稿的 after 是 formEl.requestSubmit()，私信 / 酒馆的
// after 也是重入自己——无需核验时再调一次就是无限递归，服务端每小时 5 次的投稿限频一拦，
// 用户就会看到「一次提交多了 5 件作品」（2026-11-20 修）。
// 判定用 /api/sms/status.needPhone：2026-12-12 起服务端对所有发布/发消息动作都要求核验，
// 不再「第一次放行」；已核验不拦、通道没开不拦。前端不自己算，避免两端口径打架。
// 打开核验窗（发码那条路）。文案由调用方给：拦截场景要说明「哪个动作前需要」，
// 主动去核验的场景要说「验证通过能领多少」，同一句话套两种场景会都不合适。
function showBindModal(hintText, opts) {
  const hint = $('phoneModalHint');
  if (hint && hintText) hint.textContent = hintText;
  // 2026-12-23：被「发布/发帖前未核验」拦下来的场景，弹窗顶部加一条醒目提示，
  // 让人一眼看懂为什么突然弹出核验窗、验完会自动继续（主动去核验/注册时不显示）。
  const gateTip = $('phoneGateAlert');
  if (gateTip) {
    const msg = opts && opts.alert ? String(opts.alert) : '';
    gateTip.hidden = !msg;
    if (msg) gateTip.textContent = msg;
  }
  showModal($('phoneModal'));
  setTimeout(() => { try { $('bindPhone').focus(); } catch { /* 弹窗已被关掉 */ } }, 80);
}
let phoneBindAfter = null;
// 发布页前置核验入口（2026-12-23）：主动先验证，不挂「验完自动提交」回调，验完继续填表
function openPhoneVerifyStandalone() {
  phoneBindAfter = null;
  showBindModal('按《网络安全法》等法规要求，发布作品前需核验真实身份：仅用于身份核验、加密保存，验证一次永久有效，通过后还有灯火奖励。验完继续填表即可。');
}

// 更换手机号（2026-12-29）：设置页「更换手机号」行的弹窗。
// 流程：验证当前登录密码（防止会话被偷就悄悄把号换走）+ 新手机号收 SMS 验证码 → POST /api/me/phone/change。
// 旧手机号收不到也没关系——丢旧号的人正是这条路的受众，所以身份靠密码验，不靠旧号验证码。
// OAuth/微信自动建号还没设密码的（passSet=false）先去「账号与密码」设密码，这里直接拦住不发码。
function openPhoneChangeModal() {
  const u = state.user || {};
  const modal = $('phoneChangeModal');
  if (!modal) return;
  const noPass = u.passSet === false;
  $('chgPhonePass').value = '';
  $('chgPhoneNew').value = '';
  $('chgPhoneCode').value = '';
  const errEl = $('chgPhoneErr');
  errEl.hidden = true; errEl.textContent = '';
  const hint = $('phoneChangeHint');
  if (hint) hint.textContent = noPass
    ? '你的账号还没有设置登录密码。请先到「账号与密码」里设置一个登录密码，再回来换绑手机号。'
    : `当前绑定：${u.phoneMasked || '已绑定'}。换绑需要验证当前登录密码，并给新手机号发一条短信验证码；换好后旧号码不能再用来登录。`;
  const pass = $('chgPhonePass');
  if (pass) pass.disabled = noPass;
  const btn = $('chgPhoneBtn');
  if (btn) { btn.disabled = noPass; btn.textContent = '确认换绑'; }
  showModal(modal);
  if (!noPass) setTimeout(() => { try { $('chgPhonePass').focus(); } catch { /* 弹窗已被关掉 */ } }, 80);
}
// 海外投稿确认弹窗（2026-12-17 站长定）：非大陆出口 IP 的未核验账号可以跳过手机号核验直接投稿，
// 但不能静默放行——必须先在这个弹窗里点一次确认；确认后本次提交继续往下走，服务端会把这类作品
// 并入 needReview 送智谱 AI 初审（见 /api/works 的 gateOverseas）。每次都弹（投稿是低频动作，
// 跟「每次提交都重新勾投稿承诺」同一口径）；关掉/取消 = 放弃这次提交，留在表单继续改。
let overseasConfirmResolve = null;
function closeOverseasConfirm(ok) {
  const m = $('overseasConfirmModal');
  if (m) hideModal(m);
  const r = overseasConfirmResolve;
  overseasConfirmResolve = null;
  if (r) r(!!ok);
}
function askOverseasConfirm() {
  return new Promise(resolve => {
    const m = $('overseasConfirmModal');
    if (!m) { resolve(false); return; }   // 弹窗模板缺失（旧缓存页面）：宁可拦住，也不静默放行
    if (!m.dataset.ocBound) {
      m.dataset.ocBound = '1';
      $('overseasConfirmOk').onclick = () => closeOverseasConfirm(true);
      $('overseasConfirmCancel').onclick = () => closeOverseasConfirm(false);
      // ESC 会点 .close-btn（见 01-core 的全局键盘处理），拴同一个「取消」出口才能把 Promise 结掉
      const x = $('overseasConfirmClose');
      if (x) x.onclick = () => closeOverseasConfirm(false);
      bindMaskClose(m, () => closeOverseasConfirm(false));
    }
    overseasConfirmResolve = resolve;
    showModal(m);
  });
}
async function ensurePhoneVerified(after, sceneName, opts) {
  if (!state.user) return true;                        // 未登录不在这里管，调用方自己引导登录
  const st = await smsStatus(true);                    // 每次现拉：后台开关、是否已核验都可能刚变
  const need = st.needPhone !== undefined ? st.needPhone : st.needPhoneOnPublish; // 兼容旧响应
  if (!need || st.bound) return true;                  // 已核验 / 通道没开：原流程继续
  // 海外放宽只管「投稿」这一路（调用方传 opts.works）：服务端现算 worksNeedPhone=false 且 overseas=true，
  // 说明这次走海外放行，改弹确认窗；私信 / 酒馆 / 想法不传 opts，照旧弹手机核验窗。
  if (opts && opts.works && st.overseas && st.worksNeedPhone === false) {
    return askOverseasConfirm();
  }
  phoneBindAfter = after || null;                      // 只有真正弹窗时存下「核验成功后要做的事」
  showBindModal(`按《网络安全法》等法规要求，发布作品、发私信、发帖前需核验真实身份。${sceneName ? `这次${sceneName}` : '继续'}之前请验证一次手机号：仅用于身份核验、加密保存，验证一次永久有效，通过后还有灯火奖励。`, { alert: '未完成手机号核验，暂时不能继续；验证通过后会自动接着刚才的操作。' });
  return false;
}

function setupPhoneVerify() {
  refreshRegSmsRow();

  // 注册表单：发码按钮
  const regSend = $('regSendCode');
  if (regSend) regSend.onclick = () => smsSendCode($('regPhone') && $('regPhone').value, regSend);

  // 绑手机弹窗：发码 / 关闭 / 取消
  const bindSend = $('bindSendCode');
  if (bindSend) bindSend.onclick = () => smsSendCode($('bindPhone') && $('bindPhone').value, bindSend);
  const closePhone = () => {
    hideModal($('phoneModal'));
    phoneBindAfter = null;   // 关掉就是放弃这一次发布动作，不自动继续
  };
  if ($('closePhoneModal')) $('closePhoneModal').onclick = closePhone;
  if ($('phoneModalCancel')) $('phoneModalCancel').onclick = closePhone;
  bindMaskClose($('phoneModal'), closePhone);

  const pform = $('phoneForm');
  if (pform) pform.addEventListener('submit', async e => {
    e.preventDefault();
    const errEl = $('bindErr');
    errEl.hidden = true;
    const phone = ($('bindPhone').value || '').trim();
    const code = ($('bindCode').value || '').trim();
    if (!/^1[3-9]\d{9}$/.test(phone)) { showToast('请填写正确的手机号', undefined, 'err'); return; }
    if (!/^\d{4,8}$/.test(code)) { showToast('请填写短信验证码', undefined, 'err'); return; }
    const btn = $('bindBtn');
    btn.disabled = true; btn.textContent = '核验中…';
    try {
      const r = await fetch('/api/me/phone', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone, code })
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || '核验失败，请稍后再试');
      smsForgetSent(phone);                          // 码已经用掉了，别再拿它提示「还能用」
      if (state.user) state.user.hasPhone = true;   // 内存立刻置位：后续发布动作不再弹窗
      smsStatus(true);
      hideModal($('phoneModal'));
      ZMLazy.call('upload', 'refreshPubVerifyTip');   // 发布页前置核验条收起，别再提示已核验的人
      // 首次核验会带一笔灯火回来（服务端 awardPhoneBonus）；老账号已经领过就是 0
      const earned = Number(d.bonus || 0);
      showToast(earned ? `实名核验完成，+${earned} 盏灯火已到账` : '实名核验完成', undefined, 'ok');
      const after = phoneBindAfter; phoneBindAfter = null;
      if (after) after();
    } catch (err2) {
      errEl.textContent = err2.message;
      errEl.hidden = false;
    } finally { btn.disabled = false; btn.textContent = '核验并继续'; }
  });

  // 更换手机号弹窗（2026-12-29）：设置页「更换手机号」入口；发码复用 smsSendCode（滑块/倒计时/投递回执都同一套）
  const chgSend = $('chgPhoneSend');
  if (chgSend) chgSend.onclick = () => smsSendCode($('chgPhoneNew') && $('chgPhoneNew').value, chgSend);
  const closeChg = () => hideModal($('phoneChangeModal'));
  if ($('phoneChangeClose')) $('phoneChangeClose').onclick = closeChg;
  if ($('phoneChangeCancel')) $('phoneChangeCancel').onclick = closeChg;
  bindMaskClose($('phoneChangeModal'), closeChg);
  const cform = $('phoneChangeForm');
  if (cform) cform.addEventListener('submit', async e => {
    e.preventDefault();
    const errEl = $('chgPhoneErr');
    errEl.hidden = true;
    const fail = msg => { errEl.textContent = msg; errEl.hidden = false; };
    const btn = $('chgPhoneBtn');
    const password = $('chgPhonePass').value || '';
    const phone = ($('chgPhoneNew').value || '').trim();
    const code = ($('chgPhoneCode').value || '').trim();
    if ((state.user || {}).passSet === false) { fail('请先到「账号与密码」里设置登录密码，再来换绑手机号'); return; }
    if (!password) { fail('请填写当前登录密码'); return; }
    if (!/^1[3-9]\d{9}$/.test(phone)) { fail('请填写正确的新手机号'); return; }
    if (!/^\d{4,8}$/.test(code)) { fail('请填写新手机号收到的短信验证码'); return; }
    btn.disabled = true; btn.textContent = '换绑中…';
    try {
      const r = await fetch('/api/me/phone/change', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password, phone, code })
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.ok) throw new Error(d.error || '换绑失败，请稍后再试');
      smsForgetSent(phone);                          // 码已经用掉了，别再拿它提示「还能用」
      if (state.user) { state.user.hasPhone = true; state.user.phoneMasked = d.masked || ''; }
      hideModal($('phoneChangeModal'));
      showToast(d.kicked ? `手机号已换绑为 ${d.masked || '新号码'}，其他设备已退出登录` : `手机号已换绑为 ${d.masked || '新号码'}`, undefined, 'ok');
      renderSettingsPage();
    } catch (err2) { fail(err2.message || '换绑失败，请稍后再试'); }
    finally { btn.disabled = false; btn.textContent = '确认换绑'; }
  });
}

// ---------- 预留手机号（2026-11-19） ----------
// 短信通道不是常开的（开通即计费，等提交安全评估前才点亮）。这段时间先收号码：
// 只落库、不发码、不发灯火，等通道开了再统一验证，验证通过才发奖。
// 和上面那个核验窗刻意分开——这边没有「获取验证码」，混在一起会让人以为已经实名了。
async function openPhoneKeep() {
  if (!state.user) { openAuth('login'); return; }
  if (state.user.hasPhone) { showToast('你已经完成手机号核验了，不用再预留', undefined, 'ok'); return; }
  const st = await smsStatus(true);
  const bonus = Number(st.bonus || (state.user && state.user.phoneBonus) || 0);
  // 通道已经被拨开了：别再走「不验证的预留」，直接进核验窗——那才是真正能拿到灯火的那条路
  if (st.required) {
    showBindModal(`手机号核验通道已经开放：按法规要求，发布作品、发私信、发帖前需要验证一次手机号${bonus ? `，通过后 ${bonus} 盏灯火立刻到账` : ''}。号码加密保存，只用于身份核验与账号找回。`);
    return;
  }
  const errEl = $('keepErr');
  if (errEl) errEl.hidden = true;
  const hint = $('phoneKeepHint');
  if (hint) {
    hint.innerHTML = (st.kept
      ? `你已经预留过 <b>${escapeHtml(st.keepMasked || '一个号码')}</b>，可以改成新号码。<br />`
      : '')
      + `按《网络安全法》要求，发布内容需核验真实身份：发布作品、发私信、发帖前都要验证一次手机号。现在只登记号码，<b>不发短信、不产生费用</b>，也还不算实名；通道开放后你会收到一条验证短信，验证通过后${bonus ? ` <b>${bonus} 盏灯火</b>立刻到账` : '即可正常发布'}。号码加密保存，只用于身份核验与账号找回，不对外展示、不发营销短信。`;
  }
  const inp = $('keepPhone');
  if (inp) inp.value = '';
  showModal($('phoneKeepModal'));
  setTimeout(() => { try { if (inp) inp.focus(); } catch { /* 弹窗已关 */ } }, 80);
}

function setupPhoneKeep() {
  const form = $('phoneKeepForm');
  if (!form) return;
  const close = () => hideModal($('phoneKeepModal'));
  if ($('closePhoneKeep')) $('closePhoneKeep').onclick = close;
  if ($('phoneKeepCancel')) $('phoneKeepCancel').onclick = close;
  bindMaskClose($('phoneKeepModal'), close);
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const errEl = $('keepErr');
    if (errEl) errEl.hidden = true;
    const phone = ($('keepPhone').value || '').trim();
    if (!/^1[3-9]\d{9}$/.test(phone)) { showToast('请填写正确的手机号', undefined, 'err'); return; }
    const btn = $('keepBtn');
    btn.disabled = true; btn.textContent = '保存中…';
    try {
      const r = await fetch('/api/me/phone-keep', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone })
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || '保存失败，请稍后再试');
      if (state.user) {
        state.user.phoneKept = true;
        if (d.verified) state.user.hasPhone = true;   // 已经核验过的号直接当成功
      }
      smsStatusCache = null;                          // 作废缓存，下一个入口读到的是新状态
      close();
      if (zmPath() === '/me') renderMePage();
      if (zmPath() === '/tasks') renderTasksPage();
      showToast(d.bonus ? `号码已预留，核验开放后验证通过可得 ${d.bonus} 盏灯火` : '号码已预留', undefined, 'ok');
    } catch (err2) {
      if (errEl) { errEl.textContent = err2.message; errEl.hidden = false; }
    } finally { btn.disabled = false; btn.textContent = '预留手机号'; }
  });
}

// ---------- GitHub / Google 登录与绑定 ----------
// 回调错误码 → 人话（服务端 /api/auth/*/callback 重定向时带在 ?auth_error= 上）
const AUTH_ERRORS = {
  github_disabled: '站点还没有配置 GitHub 登录',
  google_disabled: '站点还没有配置 Google 登录',
  denied: '你取消了授权',
  state_invalid: '授权链接已过期，重新点一次登录就好',
  bind_need_login: '请先登录，再绑定',
  github_already_bound: '这个账号已经绑定过 GitHub 了',
  google_already_bound: '这个账号已经绑定过 Google 了',
  github_taken: '这个 GitHub 已经绑在别的账号上了',
  google_taken: '这个 Google 已经绑在别的账号上了',
  oauth_error: '授权失败，稍后再试',
  too_frequent: '操作太频繁，稍等一下再试'
};

// 整页跳到后端 /start，由后端 302 到 GitHub；授权完由 /callback 写会话再跳回来
function startGithubLogin() {
  // 本来就是点了「投稿」才来登录的：跨页面跳转会丢掉这个意图，先记在本机
  if (pendingPublish) {
    try { localStorage.setItem('dm_pending_publish', '1'); } catch { /* 隐私模式无视 */ }
  }
  const next = location.pathname + location.search;
  location.href = '/api/auth/github/start?mode=login&next=' + encodeURIComponent(next);
}

// Google 同款：整页跳后端 /start，后端 302 到 Google 授权页
function startGoogleLogin() {
  if (pendingPublish) {
    try { localStorage.setItem('dm_pending_publish', '1'); } catch { /* 隐私模式无视 */ }
  }
  const next = location.pathname + location.search;
  location.href = '/api/auth/google/start?mode=login&next=' + encodeURIComponent(next);
}

// ---------- 微信扫码登录 ----------
// 不离开页面：弹窗里显示小程序码，手机确认后轮询自动登录（后端 /api/auth/wxscan/*）
let wxScanTimer = null;
function stopWxScanPoll() {
  if (wxScanTimer) { clearInterval(wxScanTimer); wxScanTimer = null; }
}
// 从二维码视图回到表单视图（关弹窗 / 点返回时都会调，幂等）
function wxScanBackToForms() {
  stopWxScanPoll();
  const panel = $('wxScanPanel');
  if (panel) panel.style.display = 'none';
  const oauth = $('authOauth');
  // 回到表单：第三方区块按当前端和已配置的 provider 重新决定显不显示（别在手机端亮出空的分隔线）
  if (oauth) applyAuthProviders();
  // 表单显示状态交给 switchAuth：按当前标题恢复（登录/注册保持原样）
  const mode = ($('authTitle') && $('authTitle').textContent.indexOf('注册') === 0) ? 'register' : 'login';
  const lf = $('loginForm'), rf = $('registerForm');
  if (lf) lf.style.display = mode === 'login' ? 'block' : 'none';
  if (rf) rf.style.display = mode === 'login' ? 'none' : 'block';
  const st = $('wxScanStatus');
  if (st) st.classList.remove('is-waiting');
}
async function startWxScanLogin() {
  stopWxScanPoll();
  const img = $('wxScanImg'), status = $('wxScanStatus'), refresh = $('wxScanRefresh');
  const panel = $('wxScanPanel'), oauth = $('authOauth');
  const loading = $('wxScanLoading'), loadingText = $('wxScanLoadingText');
  if (!panel || !img || !status) return;
  // 登录码就是小程序码：PC 是「手机扫码」，手机端扫不了自己的屏幕，改用两条路——
  //  ① 微信内打开：长按二维码 → 识别图中二维码，直接跳小程序确认（最顺）
  //  ② 普通浏览器：长按/按钮把码存到相册 → 微信扫一扫 → 相册选这张图
  const onMobile = window.innerWidth <= 640;
  const inWx = /MicroMessenger/i.test(navigator.userAgent);
  const tip = panel.querySelector('.wxscan-tip');
  const saveBtn = $('wxScanSave');
  if (tip) {
    tip.textContent = onMobile
      ? (inWx ? '长按上方二维码 → 识别图中二维码，确认后这里自动登录' : '长按二维码保存到手机相册 → 微信扫一扫 → 从相册选这张图')
      : '微信扫一扫 · 手机上确认后电脑自动登录';
  }
  if (saveBtn) saveBtn.style.display = (onMobile && !inWx) ? '' : 'none';
  $('loginForm').style.display = 'none';
  $('registerForm').style.display = 'none';
  if (oauth) oauth.style.display = 'none';
  panel.style.display = 'block';
  img.style.display = 'none';
  img.removeAttribute('src');
  refresh.style.display = 'none';
  // 点按钮就立刻亮占位：生成小程序码要几秒，晚一步弹窗会先空出一块，像点了没反应
  if (loading) loading.style.display = 'flex';
  if (loadingText) loadingText.textContent = '正在生成登录码…';
  status.style.display = '';
  status.classList.remove('is-waiting');
  status.textContent = '请稍候…';   // 占位卡已经说清在做什么，这行只兜个底，别重复念一遍
  // 保存到相册：iOS 上 <a download> 只会掉进「文件」App，相册里翻不到这张图，
  // 微信扫一扫的「相册」也就选不到——所以统一交给 saveImage 走系统分享面板
  if (saveBtn && !saveBtn._bound) {
    saveBtn._bound = 1;
    saveBtn.onclick = () => {
      const src = img && img.src;
      if (!src) return;
      saveImage(src, {
        name: '造梦橱窗登录码.png',
        iosHint: '登录二维码',
        toastOk: '已保存 · 打开微信扫一扫，点右上角相册选这张图'
      });
    };
  }
  try {
    const res = await fetch('/api/auth/wxscan/start', { method: 'POST' });
    const d = await res.json();
    if (!res.ok) throw new Error(d.error || '生成二维码失败');
    // 二维码图片本身要加载几秒：占位转圈一直留着，img onload 再换图，避免一块白底傻等
    img.style.display = 'none';
    if (loading) loading.style.display = 'flex';
    if (loadingText) loadingText.textContent = '二维码加载中…';
    status.style.display = '';
    img.onload = () => {
      if (loading) loading.style.display = 'none';
      img.style.display = '';
      prefetchSaveBlob(img.src);   // 真点了「保存」，share 才来得及在点击手势里弹面板
      status.style.display = '';
      status.classList.add('is-waiting');   // 出码后转成「等待中」：小转圈说明这边一直在轮询
      status.textContent = onMobile
        ? '在微信里打开确认页点确认，这里会自动登录（3 分钟内有效）'
        : '等待扫码中…（二维码 3 分钟内有效）';
    };
    img.onerror = () => {
      // 加载失败（少见）：不傻等，直接给刷新入口
      if (loading) loading.style.display = 'none';
      status.classList.remove('is-waiting');
      status.style.display = 'none';
      refresh.style.display = '';
    };
    img.src = d.qr;
    const ticket = d.ticket;
    const t0 = Date.now();
    wxScanTimer = setInterval(async () => {
      try {
        const r = await fetch('/api/auth/wxscan/poll/' + encodeURIComponent(ticket), { cache: 'no-store' });
        const s = await r.json();
        if (s.status === 'ok') {
          stopWxScanPoll();
          wxScanBackToForms();
          afterAuth(s);   // 结构与 /api/login 响应一致（username/nickname/displayName）
          // 这个微信没绑过账号时后端会直接建辅助号登录（不再让用户在手机上二选一），
          // 得说一句，不然用户会纳闷"我什么时候注册的"；自己注册的主号能在小程序里并回来
          if (s.created) {
            showToast(`已用这个微信建好辅助账号（${s.nickname || s.username}）。你自己注册的那个才是主账号，到小程序「我的 → 绑定已有账号」能把作品和收藏并回去，灯火留两边多的那份，另补 300 盏绑定奖励`, 8000);
          }
          return;
        }
        if (s.status === 'expired') {
          stopWxScanPoll();
          status.classList.remove('is-waiting');
          status.style.display = 'none';
          refresh.style.display = '';
          return;
        }
      } catch { /* 单次轮询失败不终止，下一轮继续 */ }
      if (Date.now() - t0 > 210000) {   // 兜底：超过 ticket 寿命还没结果就当作过期
        stopWxScanPoll();
        status.classList.remove('is-waiting');
        status.style.display = 'none';
        refresh.style.display = '';
      }
    }, 2000);
  } catch (err) {
    showToast(err.message, undefined, 'err');
    wxScanBackToForms();
  }
}

// OAuth 回来后的收尾：提示结果、清掉地址栏参数、补上跳转前没做完的事
function afterLoadAuth() {
  const p = new URLSearchParams(location.search);
  const err = p.get('auth_error');
  const okGh = p.get('github');
  const okG = p.get('google');
  const ghBonus = Number(p.get('ghbonus')) || 0;   // 绑定 GitHub 当场到账的那笔（服务端只在真发了才带）
  if (err || okGh || okG) {
    p.delete('auth_error');
    p.delete('github');
    p.delete('google');
    p.delete('ghbonus');
    const qs = p.toString();
    history.replaceState(null, '', location.pathname + (qs ? '?' + qs : '') + location.hash);
    if (err) {
      showToast(AUTH_ERRORS[err] || '第三方登录失败，请重试', undefined, 'err');
    } else {
      // github / google 两个参数只会来一个；文案按渠道分别写
      const via = okGh ? 'github' : 'google';
      const viaName = okGh ? 'GitHub' : 'Google';
      const prof = via === 'github' ? state.user && state.user.github : state.user && state.user.google;
      if (!state.user) showToast(`${viaName} 登录状态已失效，请重新登录`, undefined, 'err');
      else if ((okGh || okG) === 'bound') showToast(ghBonus
        ? `${viaName} 已绑定，${ghBonus} 盏灯火已到账`
        : `${viaName} 已绑定：${(prof && (prof.login || prof.email || prof.name)) || ''}`,
        undefined, ghBonus ? 'ok' : undefined);
      else if ((okGh || okG) === 'new') {
        showToast(state.user.nickname
          ? `已用 ${viaName} 建号，作品上署名「${state.user.nickname}」，设好账号再领 200 盏灯火`
          : `已用 ${viaName} 建号 @${state.user.username}，去「账号与密码」设好登录名和密码，还能领 200 盏灯火`);
        // 2026-12-22 注册即手机实名：第三方新建的号同样要补手机号核验（发布闸门会拦，这里主动引导）
        smsStatus(true).then(st => {
          if (st && st.required && state.user && state.user.hasPhone === false) {
            showBindModal(`按《网络安全法》要求，新注册账号需完成手机号实名核验。验证一次永久有效${Number(st.bonus) > 0 ? `，通过后还有 ${st.bonus} 盏灯火奖励` : ''}。`);
          }
        }).catch(() => {});
      }
      else showToast(`欢迎回来，${state.user.nickname || state.user.username}`, undefined, 'ok');
    }
  }
  // 第三方登录是整页跳转，登录前点的「投稿」在这里接上
  try {
    if (state.user && localStorage.getItem('dm_pending_publish') === '1') {
      localStorage.removeItem('dm_pending_publish');
      ensureInteractiveSetups();
      resetUploadForm();
      openSubmissionForm();
    }
  } catch { /* 忽略 */ }
}

/* 独立页（/medals 等不接 SPA 的页面）把「登录 / 注册」写成 /?login=1 跳回来：
   落到首页后这里把登录框直接弹出来，不用再让人找一遍头部按钮。参数顺手清掉，
   免得刷新/后退又弹一次。 */
function openAuthFromQuery() {
  let p;
  try { p = new URLSearchParams(location.search); } catch { return; }
  if (p.get('login') !== '1' || state.user) return;
  p.delete('login');
  const qs = p.toString();
  history.replaceState(null, '', location.pathname + (qs ? '?' + qs : '') + location.hash);
  openAuth('login');
}

// 账号奖励说明（2026-11-16）：额度由服务端下发（ghBindBonus / setupBonus），
// 前端不写死数字——以后调额度只改 server.js 里的常量一处。
// 三种情况说三句话：还能绑 → 说绑了给多少；已经绑了但用的是自动建号 → 说把账号设置好也给；领过 → 说明不重复发。
// compact=true 只回「 · +200 盏」这一小截，给按钮用。
function ghBonusTip(compact) {
  const b = state.user && state.user.ghBindBonus;
  const sb = state.user && state.user.setupBonus;
  if (!b || !b.points) return '';
  if (compact) return b.bindable ? ` · +${b.points} 盏` : '';
  if (b.bindable) return `绑定成功后一次性送 <b>${b.points} 盏灯火</b>——每个账号只发一次，解绑后再绑也不会重复发。`;
  if (b.claimed) return `这个账号的账号奖励已经领过了（+${b.points} 盏），解绑后再绑不会重复发。`;
  if (sb && sb.available) return `这个账号是第三方登录时自动建的：把登录名和密码设好，同样一次性送 <b>${sb.points} 盏灯火</b>（每个账号只发一次）。`;
  return '';
}

function openGhModal() {
  if (!state.user) { openAuth('login'); return; }
  const mask = $('ghModal');
  const body = $('ghBody');
  const gh = state.user.github;
  const enabled = !!(state.providers && state.providers.github);
  const boundAt = gh && gh.connectedAt ? new Date(gh.connectedAt) : null;
  const dateText = boundAt && !isNaN(boundAt) ? `${boundAt.getFullYear()}-${String(boundAt.getMonth() + 1).padStart(2, '0')}-${String(boundAt.getDate()).padStart(2, '0')} 绑定` : '';

  if (!enabled) {
    body.innerHTML = `<p class="nick-tip">这个站点还没有配置 GitHub 应用，暂时用不了 GitHub 登录。<br />需要设置 <code>GITHUB_CLIENT_ID</code> / <code>GITHUB_CLIENT_SECRET</code> 后重启服务（见 DEPLOY.md）。</p>`;
  } else if (gh) {
    // 已绑 + 还没领过 = 这个号本来就是 GitHub 建的：奖励走「完善账号」那条路，给个直达按钮，
    // 别只留一句「关闭」让用户自己去找设置页
    const setupAvail = !!(state.user.setupBonus && state.user.setupBonus.available);
    body.innerHTML = `
      <div class="gh-card">
        <img class="gh-avatar" src="${escapeHtml(gh.avatar)}" alt="" referrerpolicy="no-referrer" onerror="this.style.display='none'" />
        <div class="gh-meta">
          <a class="gh-login" href="${escapeHtml(gh.url)}" target="_blank" rel="nofollow noopener">@${escapeHtml(gh.login)}</a>
          <span class="gh-sub">${dateText || '已绑定'}</span>
        </div>
      </div>
      <p class="nick-tip">绑定后可以直接用 GitHub 一键登录这个账号；作品、灯火、收藏都不会变。</p>
      <p class="nick-tip">${ghBonusTip()}</p>
      <p class="nick-msg" id="ghMsg"></p>
      <div class="nick-actions">
        <button type="button" class="btn-ghost" id="ghUnbind">解绑 GitHub</button>
        ${setupAvail
          ? `<button type="button" class="btn-primary" id="ghSetupPass">设置账号，领 ${state.user.setupBonus.points} 盏</button>`
          : `<button type="button" class="btn-primary" id="ghClose2">关闭</button>`}
      </div>`;
    const ghSetupPass = $('ghSetupPass');
    if (ghSetupPass) ghSetupPass.onclick = () => { hideModal(mask); openPassModal(); };
    else $('ghClose2').onclick = () => hideModal(mask);
    const un = $('ghUnbind');
    un.onclick = async () => {
      const msg = $('ghMsg');
      // GitHub 建的号还没设密码：解绑就彻底进不来了，后端也会拦，这里提前说清楚
      if (state.user.passSet === false) {
        if (msg) { msg.className = 'nick-msg err'; msg.textContent = '请先设置登录密码再解绑，否则解绑后就没法登录了'; }
        return;
      }
      if (!confirm(`确定解绑 @${gh.login} 吗？解绑后就不能再用 GitHub 登录这个账号了。`)) return;
      un.disabled = true;
      try {
        const r = await fetch('/api/me/github/unbind', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) {
          if (msg) { msg.className = 'nick-msg err'; msg.textContent = d.error || '解绑失败'; }
          return;
        }
        state.user.github = null;
        renderAuthBox();
        showToast('已解绑 GitHub', undefined, 'ok');
        openGhModal();   // 重渲染成「未绑定」态
      } catch {
        if (msg) { msg.className = 'nick-msg err'; msg.textContent = '网络异常，稍后再试'; }
      } finally { un.disabled = false; }
    };
  } else {
    body.innerHTML = `
      <p class="nick-tip">把 GitHub 绑到当前账号 <b>@${escapeHtml(state.user.username)}</b> 上，以后就能用 GitHub 一键登录，不用记这个站点的密码。</p>
      <p class="nick-tip">只会读取你的 GitHub 公开资料（用户名、头像），不会碰仓库和邮箱。</p>
      <p class="nick-tip">${ghBonusTip()}</p>
      <div class="nick-actions">
        <button type="button" class="btn-ghost" id="ghCancel">取消</button>
        <button type="button" class="btn-primary btn-github-inline" id="ghBind"><span class="ico" data-ico="github"></span> 绑定 GitHub${ghBonusTip(true)}</button>
      </div>`;
    $('ghCancel').onclick = () => hideModal(mask);
    $('ghBind').onclick = () => {
      const next = location.pathname + location.search;
      location.href = '/api/auth/github/start?mode=bind&next=' + encodeURIComponent(next);
    };
    if (window.Icons) Icons.hydrate(body);
  }

  $('closeGh').onclick = () => hideModal(mask);
  bindMaskClose(mask, () => hideModal(mask));
  showModal(mask);
}

// Google 绑定弹窗（与 GitHub 版同构）：已绑定展示资料 + 解绑；未绑定给一个绑定按钮
function openGModal() {
  if (!state.user) { openAuth('login'); return; }
  const mask = $('gModal');
  const body = $('gBody');
  const g = state.user.google;
  const enabled = !!(state.providers && state.providers.google);
  const boundAt = g && g.connectedAt ? new Date(g.connectedAt) : null;
  const dateText = boundAt && !isNaN(boundAt) ? `${boundAt.getFullYear()}-${String(boundAt.getMonth() + 1).padStart(2, '0')}-${String(boundAt.getDate()).padStart(2, '0')} 绑定` : '';
  const showName = g && (g.emailVerified ? g.email : (g.email || g.name || ''));

  if (!enabled) {
    body.innerHTML = `<p class="nick-tip">这个站点还没有配置 Google 应用，暂时用不了 Google 登录。<br />需要设置 <code>GOOGLE_CLIENT_ID</code> / <code>GOOGLE_CLIENT_SECRET</code> 后重启服务（见 DEPLOY.md）。</p>`;
  } else if (g) {
    body.innerHTML = `
      <div class="gh-card">
        <img class="gh-avatar" src="${escapeHtml(g.picture)}" alt="" referrerpolicy="no-referrer" onerror="this.style.display='none'" />
        <div class="gh-meta">
          <span class="gh-login">${escapeHtml(showName || g.name || '已绑定')}</span>
          <span class="gh-sub">${dateText || '已绑定'}</span>
        </div>
      </div>
      <p class="nick-tip">绑定后可以直接用 Google 一键登录这个账号；作品、灯火、收藏都不会变。</p>
      <p class="nick-msg" id="gMsg"></p>
      <div class="nick-actions">
        <button type="button" class="btn-ghost" id="gUnbind">解绑 Google</button>
        <button type="button" class="btn-primary" id="gClose2">关闭</button>
      </div>`;
    $('gClose2').onclick = () => hideModal(mask);
    const un = $('gUnbind');
    un.onclick = async () => {
      const msg = $('gMsg');
      // Google 建的号还没设密码：解绑就彻底进不来了，后端也会拦，这里提前说清楚
      if (state.user.passSet === false) {
        if (msg) { msg.className = 'nick-msg err'; msg.textContent = '请先设置登录密码再解绑，否则解绑后就没法登录了'; }
        return;
      }
      if (!confirm(`确定解绑 ${showName || 'Google 账号'} 吗？解绑后就不能再用 Google 登录这个账号了。`)) return;
      un.disabled = true;
      try {
        const r = await fetch('/api/me/google/unbind', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) {
          if (msg) { msg.className = 'nick-msg err'; msg.textContent = d.error || '解绑失败'; }
          return;
        }
        state.user.google = null;
        renderAuthBox();
        showToast('已解绑 Google', undefined, 'ok');
        openGModal();   // 重渲染成「未绑定」态
      } catch {
        if (msg) { msg.className = 'nick-msg err'; msg.textContent = '网络异常，稍后再试'; }
      } finally { un.disabled = false; }
    };
  } else {
    body.innerHTML = `
      <p class="nick-tip">把 Google 账号绑到当前账号 <b>@${escapeHtml(state.user.username)}</b> 上，以后就能用 Google 一键登录，不用记这个站点的密码。</p>
      <p class="nick-tip">只会读取你的 Google 公开资料（昵称、头像、邮箱），不会碰网盘、通讯录等任何其他数据。</p>
      <div class="nick-actions">
        <button type="button" class="btn-ghost" id="gCancel">取消</button>
        <button type="button" class="btn-primary btn-google-inline" id="gBind"><span class="ico" data-ico="google"></span> 绑定 Google</button>
      </div>`;
    $('gCancel').onclick = () => hideModal(mask);
    $('gBind').onclick = () => {
      const next = location.pathname + location.search;
      location.href = '/api/auth/google/start?mode=bind&next=' + encodeURIComponent(next);
    };
    if (window.Icons) Icons.hydrate(body);
  }

  $('closeG').onclick = () => hideModal(mask);
  bindMaskClose(mask, () => hideModal(mask));
  showModal(mask);
}

// ---------- 卡片渲染 ----------
// 开源徽章：闭源是默认状态，不标注——没信息量，纯视觉噪音