let blockedTab = 'works'; // 当前停在哪个标签：works 作品 / users 作者

async function openBlockedList(tab) {
  if (!state.user) { openAuth('login'); return; }
  blockedTab = tab || blockedTab;
  const box = $('blockedList');
  const ubox = $('blockedUserList');
  $('blockedTabWorks').classList.toggle('is-on', blockedTab === 'works');
  $('blockedTabUsers').classList.toggle('is-on', blockedTab === 'users');
  $('blockedTabWorks').onclick = () => openBlockedList('works');
  $('blockedTabUsers').onclick = () => openBlockedList('users');
  box.style.display = blockedTab === 'works' ? '' : 'none';
  ubox.style.display = blockedTab === 'users' ? '' : 'none';
  $('closeBlocked').onclick = () => hideModal(blockedModal);
  bindMaskClose(blockedModal, () => hideModal(blockedModal));
  showModal(blockedModal);
  if (blockedTab === 'works') loadBlockedWorks(box); else loadBlockedUsers(ubox);
}

async function loadBlockedWorks(box) {
  box.innerHTML = '<div class="blocked-empty">加载中…</div>';
  try {
    const list = await (await fetch('/api/blocked')).json();
    if (!Array.isArray(list)) { box.innerHTML = '<div class="blocked-empty">加载失败，请稍后重试</div>'; return; }
    if (!list.length) { box.innerHTML = '<div class="blocked-empty">还没有屏蔽任何作品</div>'; return; }
    box.innerHTML = list.map(w => `
      <div class="blocked-item" data-id="${escapeHtml(w.id)}">
        <img src="${escapeHtml(w.thumb)}" alt="${escapeHtml(w.title)}" loading="lazy" />
        <div class="blocked-main">
          <div class="blocked-title">${escapeHtml(w.title)}</div>
          <div class="blocked-meta">${escapeHtml(typeText(w))} · ${escapeHtml(aname(w))}</div>
        </div>
        <button type="button" class="btn-ghost blocked-undo" data-id="${escapeHtml(w.id)}">恢复显示</button>
      </div>`).join('');
    box.querySelectorAll('.blocked-undo').forEach(btn => {
      btn.onclick = () => unblockWork(btn.dataset.id, btn);
    });
  } catch {
    box.innerHTML = '<div class="blocked-empty">加载失败，请稍后重试</div>';
  }
}

async function loadBlockedUsers(box) {
  box.innerHTML = '<div class="blocked-empty">加载中…</div>';
  try {
    const list = await (await fetch('/api/blocked-users')).json();
    if (!Array.isArray(list)) { box.innerHTML = '<div class="blocked-empty">加载失败，请稍后重试</div>'; return; }
    if (!list.length) { box.innerHTML = '<div class="blocked-empty">还没有拉黑任何作者</div>'; return; }
    box.innerHTML = list.map(u => `
      <div class="blocked-item" data-name="${escapeHtml(u.username)}">
        <span class="blocked-avatar">${ic('user', 22)}</span>
        <div class="blocked-main">
          <div class="blocked-title">@${escapeHtml(u.nickname)}</div>
          <div class="blocked-meta">现有 ${u.works} 件作品对你隐藏（含以后新发的）</div>
        </div>
        <button type="button" class="btn-ghost blocked-undo" data-name="${escapeHtml(u.username)}">取消拉黑</button>
      </div>`).join('');
    box.querySelectorAll('.blocked-undo').forEach(btn => {
      btn.onclick = () => unblockUser(btn.dataset.name, btn);
    });
  } catch {
    box.innerHTML = '<div class="blocked-empty">加载失败，请稍后重试</div>';
  }
}

async function unblockUser(name, btn) {
  btn.disabled = true;
  btn.textContent = '恢复中…';
  try {
    const res = await fetch(`/api/users/${encodeURIComponent(name)}/block`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on: false })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || '操作失败');
    state.blockedUsers = Array.isArray(data.blockedUsers) ? data.blockedUsers : state.blockedUsers;
    renderAuthBox();
    const item = btn.closest('.blocked-item');
    if (item) item.remove();
    const box = $('blockedUserList');
    if (box && !box.querySelector('.blocked-item')) box.innerHTML = '<div class="blocked-empty">还没有拉黑任何作者</div>';
    showToast(`已取消拉黑 @${name}，TA 的作品恢复显示`, undefined, 'ok');
    if (!zmPath().startsWith('/w/')) route();
  } catch (err) {
    btn.disabled = false;
    btn.textContent = '取消拉黑';
    showToast(err.message, undefined, 'err');
  }
}

async function unblockWork(id, btn) {
  btn.disabled = true;
  btn.textContent = '恢复中…';
  try {
    const res = await fetch(`/api/works/${id}/block`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on: false })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || '操作失败');
    state.blocked = Array.isArray(data.blocked) ? data.blocked : state.blocked;
    renderAuthBox();
    const item = btn.closest('.blocked-item');
    if (item) item.remove();
    const box = $('blockedList');
    if (box && !box.querySelector('.blocked-item')) box.innerHTML = '<div class="blocked-empty">还没有屏蔽任何作品</div>';
    showToast('已恢复显示', undefined, 'ok');
    if (!zmPath().startsWith('/w/')) route();
  } catch (err) {
    btn.disabled = false;
    btn.textContent = '恢复显示';
    showToast(err.message, undefined, 'err');
  }
}

// ---------- 顶部交互 ----------
// 我的收藏：独立页面 /favs（2026-11-12 从首页「只看收藏」过滤态收编成专属路由）。
// 收藏跟着账号走，未登录先登录。
// ---------- 关注创作者（2026-11-15） ----------
// 一颗按钮在三个地方出现：作者页 / 作品详情作者行 / 「我关注的」列表。
// 口径：按钮只表达「我和这位作者的关系」，粉丝数一律用服务端回传的 followers 校准——
// 前端自己加减，两个标签页同时操作就会算错，而且只有服务端知道这期间有没有别人关注/取关。
function paintFollowBtn(btn, following, followers, label) {
  if (!btn) return;
  const n = Number(followers) || 0;
  const off = escapeHtml(label || '关注');
  const on = label ? '已' + off : '已关注';
  btn.classList.toggle('is-on', !!following);
  btn.setAttribute('aria-pressed', following ? 'true' : 'false');
  btn.title = following ? '已关注：他发新作品会在站内消息里提醒你，再点一下取消' : '关注后，他发新作品会在站内消息里提醒你';
  btn.innerHTML = following
    ? `<i class="ico" data-ico="check"></i> ${on}${n ? `<span class="fb-num">${fmtStatNum(n)}</span>` : ''}`
    : `<i class="ico" data-ico="plus"></i> ${off}${n ? `<span class="fb-num">${fmtStatNum(n)}</span>` : ''}`;
  try { if (window.Icons && Icons.hydrate) Icons.hydrate(btn); } catch { /* 图标脚本没加载就裸文字 */ }
}
// 关注 / 取关：动作由按钮当前状态决定，界面以服务端返回的 following/followers 为准
async function toggleFollow(ref, btn, label) {
  if (!state.user) {
    rememberAuthIntent({ type: 'follow', ref: ref, label: label || '' });
    openAuth('login');
    showToast('登录后自动帮你关注这位创作者');
    return null;
  }
  if (btn && btn.dataset.busy === '1') return null;
  const on = btn ? btn.classList.contains('is-on') : false;
  if (btn) btn.dataset.busy = '1';
  try {
    const r = await fetch('/api/authors/' + encodeURIComponent(ref) + '/follow', {
      method: on ? 'DELETE' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}'
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) {
      showToast(d.error || '操作失败，稍后再试');
      return null;
    }
    paintFollowBtn(btn, d.following, d.followers, label);
    // 2026-12-01：作品详情标题行和右栏作者名片各有一颗关注按钮，之前只刷被点的那颗，
    // 于是出现「右边已关注、左边还是关注」。按 data-follow-ref 把同作者的详情按钮一起校准；
    // 只认 .detail-follow，作者页/书架上的同名按钮不走这条，免得误刷成另一套样式。
    if (btn && btn.dataset.followRef) {
      document.querySelectorAll('.detail-follow[data-follow-ref]').forEach(other => {
        if (other !== btn && other.dataset.followRef === btn.dataset.followRef) {
          paintFollowBtn(other, d.following, d.followers);
        }
      });
    }
    // 个人中心那颗数字跟着动；只在真的变了的时候动（重复关注同一个人的 changed 是 false）
    if (d.changed && state.user && typeof state.user.followingCount === 'number') {
      state.user.followingCount = Math.max(0, state.user.followingCount + (d.following ? 1 : -1));
    }
    showToast(d.following ? '已关注，他发新作品会通知你' : '已取消关注');
    return d;
  } catch (e) {
    showToast('网络不稳，稍后再试');
    return null;
  } finally {
    if (btn) delete btn.dataset.busy;
  }
}

// /following 页：一行一位作者（头像 / 名字 / 粉丝数 / 最近一件作品 / 已关注按钮）。
// 按「最近更新」排——没有动态流算法，就用排序表达「谁还在更新」，比随机排列有用得多。
async function loadFollowPage() {
  const box = $('followList'), empty = $('followEmpty');
  if (!box || !empty) return;
  const tWrap = $('followTopicsWrap'), tBox = $('followTopicsList');
  if (!state.user) {
    box.innerHTML = '';
    empty.style.display = 'block';
    if (tWrap) tWrap.style.display = 'none';
    if (tBox) tBox.innerHTML = '';
    return;
  }
  box.innerHTML = dmLoadHtml('正在整理你关注的人…');
  empty.style.display = 'none';
  loadFollowTopics(tWrap, tBox);   // 不 await：专题区独立拉，失败/慢都不挡作者列表
  try {
    const d = await (await fetch('/api/me/following', { cache: 'no-store' })).json();
    const items = Array.isArray(d.items) ? d.items : [];
    if (!items.length) {
      box.innerHTML = '';
      empty.style.display = 'block';
      return;
    }
    box.innerHTML = items.map(it => `
      <div class="fl-row">
        ${avaHtml(it.displayName, it.avatar, 'fl-ava', false, it.name)}
        <a class="fl-main" href="${escapeHtml(it.path)}" data-nav>
          <span class="fl-name">@${escapeHtml(it.displayName)}${it.followers ? `<span class="fl-fans">${fmtStatNum(it.followers)} 人关注</span>` : ''}</span>
          <span class="fl-latest">${it.latest
            ? `最近：《${escapeHtml(it.latest.title)}》· ${fmtNoticeTime(it.latest.createdAt)}`
            : '还没有公开作品'}</span>
        </a>
        <button type="button" class="fl-follow is-on" data-ref="${escapeHtml(it.name)}">已关注</button>
      </div>`).join('');
    box.querySelectorAll('.fl-follow').forEach(b => {
      b.onclick = async () => {
        const r = await toggleFollow(b.dataset.ref, b);
        if (!r) return;
        if (!r.following) {
          const row = b.closest('.fl-row');
          if (row) row.remove();
          if (!box.children.length) empty.style.display = 'block';
        } else {
          b.textContent = '已关注';
        }
      };
    });
  } catch (e) {
    box.innerHTML = '';
    empty.style.display = 'block';
    showToast('没拉到你关注的列表，稍后再试');
  }
}

// 我关注的专题（2026-12-20）：/following 页顶部区块，一行一个专题（编号 / 标题 / 人数热度 / 已关注）。
// 关注按钮走 05-pages 里统一的 [data-topicfollow] 委托（data-tfol-row 标出这一行取关后要摘掉）。
async function loadFollowTopics(wrap, box) {
  if (!wrap || !box) return;
  try {
    const d = await (await fetch('/api/me/topic-follows', { cache: 'no-store' })).json();
    const items = Array.isArray(d.items) ? d.items : [];
    if (!items.length) { box.innerHTML = ''; wrap.style.display = 'none'; return; }
    box.innerHTML = items.map(it => `
      <div class="ftl-row">
        <a class="ftl-main" href="/topic/${encodeURIComponent(it.slug)}" data-nav>
          <span class="ftl-no">${String(Number(it.no) || 0).padStart(2, '0')}</span>
          <span class="ftl-tt">${escapeHtml(it.title)}${it.subtitle ? `<em class="ftl-sub">${escapeHtml(it.subtitle)}</em>` : ''}</span>
          <span class="ftl-ms">${Number(it.followers) || 0} 人关注 · 热度 ${Number(it.heat) || 0}</span>
        </a>
        <button type="button" class="tfol-btn is-on" data-topicfollow="${escapeHtml(it.slug)}" data-tfol-row="1" aria-pressed="true" title="再点一下取消关注这份合集"><i class="ico" data-ico="check"></i>已关注</button>
      </div>`).join('');
    wrap.style.display = '';
    try { if (window.Icons && Icons.hydrate) Icons.hydrate(box); } catch (e) { /* 图标没加载就裸文字 */ }
  } catch (e) { wrap.style.display = 'none'; }
}


// ---------- 标签广场 / 标签关注（2026-12-09） ----------
// 作品上的关键词即标签。关注标签 = 关注一个题材，和「关注作者」平行。
// 汇总页 /tags（可搜、只看关注），独立页 /tag/:key 看该标签下的作品。
const tagState = { all: null, q: '', onlyMine: false, shown: 60, key: '', works: [], workPage: 1, workHasMore: false, detailCount: 0 };

const tagEsc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const tagHref = k => '/tag/' + encodeURIComponent(k);
// 2026-12-09：标签卡片/详情页固定显示关注人数，0 人也写出来，别只剩作品数让人猜。
// 数字一律用服务端回传校准，点击关注后本地也立刻跟着改。
const tagCountText = (count, followers) => `${Number(count) || 0} 件作品 · ${fmtStatNum(Number(followers) || 0)} 人关注`;

async function loadTagsPage() {
  const grid = $('tagsGrid'), empty = $('tagsEmpty'), hint = $('tgHint'), more = $('tagsMore');
  if (!grid) return;
  if (!state.user) { hint.innerHTML = '登录后可关注标签，上新时站内消息提醒你 · <a href="#" id="tgLogin">去登录</a>'; }
  else hint.textContent = '';
  const loginLink = $('tgLogin'); if (loginLink) loginLink.onclick = e => { e.preventDefault(); openAuth('login'); };
  try {
    if (!tagState.all) {
      grid.innerHTML = dmLoadHtml('正在整理全站标签…');
      const d = await (await fetch('/api/tags', { cache: 'no-store' })).json();
      tagState.all = Array.isArray(d.items) ? d.items : [];
    }
    paintTagsGrid();
  } catch (e) {
    grid.innerHTML = ''; empty.style.display = 'block';
    showToast('标签加载失败，稍后再试', undefined, 'err');
  }
  if (more && !more.dataset.bound) {
    more.dataset.bound = '1';
    more.onclick = () => { tagState.shown += 60; paintTagsGrid(); };
  }
  const search = $('tagSearch'), only = $('tagOnlyFollowed'), entry = $('tagNotifyEntry');
  if (search && !search.dataset.bound) {
    search.dataset.bound = '1';
    search.oninput = () => { tagState.q = search.value.trim().toLowerCase(); tagState.shown = 60; paintTagsGrid(); };
  }
  if (only && !only.dataset.bound) {
    only.dataset.bound = '1';
    only.checked = tagState.onlyMine;
    only.onchange = () => { tagState.onlyMine = only.checked; tagState.shown = 60; paintTagsGrid(); };
  }
  if (entry && !entry.dataset.bound) { entry.dataset.bound = '1'; entry.onclick = () => openTagNotifyModal(); }
  const create = $('tagCreateEntry');
  if (create && !create.dataset.bound) { create.dataset.bound = '1'; create.onclick = () => openTagCreateModal(); }
}

// 新建标签（2026-12-10）：申请词走服务端 AI 审核，结果（含理由）都留后台台账。
// 未登录先请登录——不是拦着不让提，而是台账要记申请人，也方便站长回头找人核实。
function openTagCreateModal() {
  if (!state.user) { openAuth('login'); return; }
  const mask = $('tagCreateMask');
  if (!mask) return;
  const input = $('tagCreateName'), reason = $('tagCreateReason'), tip = $('tagCreateTip'), btn = $('tagCreateSubmit');
  if (input) input.value = '';
  if (reason) reason.value = '';
  if (tip) { tip.textContent = 'AI 通过后标签会立刻出现在广场；没通过也会记进后台，站长能看到你的申请。'; tip.className = 'tc-tip'; }
  const close = () => hideModal(mask);
  $('closeTagCreate').onclick = close;
  $('tagCreateCancel').onclick = close;
  bindMaskClose(mask, close);
  btn.onclick = async () => {
    const name = String(input.value || '').replace(/\s+/g, ' ').trim();
    if (name.length < 2 || name.length > 12) {
      if (tip) { tip.textContent = '标签名请填 2-12 个字，太短或太长都不好当题材入口。'; tip.className = 'tc-tip is-err'; }
      input.focus(); return;
    }
    btn.disabled = true; btn.textContent = 'AI 审核中…';
    if (tip) { tip.textContent = '正在让 AI 看这个词适不适合做全站标签，一般几秒钟…'; tip.className = 'tc-tip'; }
    try {
      const r = await fetch('/api/tags/create', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, reason: String(reason.value || '').trim() })
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || '提交失败，稍后再试');
      if (d.status === 'approved') {
        // 新标签暂时 0 件作品，按热度排在广场最尾；把搜索框收成这个词，让人立刻看见自己建的那个。
        tagState.all = null; tagState.q = String(d.name || name).toLowerCase(); tagState.shown = 60;
        const s = $('tagSearch'); if (s) s.value = d.name || name;
        close(); loadTagsPage();
        showToast(`「${d.name || name}」已建好，AI 审核通过`, 3200);
      } else {
        const extra = d.reviewReason ? `AI 理由：${d.reviewReason}。` : '';
        if (tip) {
          tip.textContent = d.status === 'rejected'
            ? `这个词这次没通过。${extra}申请已记进后台，站长能看到。`
            : `${extra}已记进后台，AI 暂时没给出结论，站长确认后再上线。`;
          tip.className = 'tc-tip is-err';
        }
        showToast('申请已记入后台，等站长确认', 3000);
      }
    } catch (err) {
      if (tip) { tip.textContent = err.message || '提交失败，稍后再试'; tip.className = 'tc-tip is-err'; }
    } finally { btn.disabled = false; btn.textContent = '提交审核'; }
  };
  showModal(mask);
  if (input) input.focus();
}

function paintTagsGrid() {
  const grid = $('tagsGrid'), empty = $('tagsEmpty'), more = $('tagsMore');
  if (!grid || !tagState.all) return;
  let rows = tagState.all.slice();
  if (tagState.onlyMine) rows = rows.filter(t => t.following);
  if (tagState.q) rows = rows.filter(t => t.name.toLowerCase().includes(tagState.q) || t.key.includes(tagState.q));
  const total = rows.length;
  const shown = rows.slice(0, tagState.shown);
  grid.innerHTML = shown.map(t => `
    <div class="tg-card" data-key="${tagEsc(t.key)}">
      <a class="tg-name" href="${tagHref(t.key)}" data-nav>${tagEsc(t.name)}</a>
      <span class="tg-count">${tagCountText(t.count, t.followers)}</span>
      <button type="button" class="tg-follow${t.following ? ' is-on' : ''}" data-tagfollow="${tagEsc(t.key)}">${t.following ? '已关注' : '+ 关注'}</button>
    </div>`).join('');
  grid.querySelectorAll('[data-tagfollow]').forEach(btn => {
    btn.onclick = () => toggleTagFollow(btn.dataset.tagfollow, btn);
  });
  empty.style.display = total ? 'none' : 'block';
  if (more) more.style.display = shown.length < total ? '' : 'none';
}

async function toggleTagFollow(key, btn) {
  if (!state.user) { openAuth('login'); return; }
  if (btn.disabled) return;
  const on = btn.classList.contains('is-on');
  btn.disabled = true;
  try {
    const r = await fetch('/api/tags/' + encodeURIComponent(key) + '/follow', { method: on ? 'DELETE' : 'POST' });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || '操作失败');
    const nowOn = !on;
    btn.classList.toggle('is-on', nowOn);
    btn.textContent = nowOn ? '已关注' : '+ 关注';
    // 同步汇总页内存态，避免「只看我关注的」过滤与按钮打架
    if (tagState.all) {
      const t = tagState.all.find(x => x.key === key);
      if (t) {
        t.following = nowOn; t.followers = Number(d.followers || 0);
        const card = btn.closest ? btn.closest('.tg-card') : null;
        const countEl = card && card.querySelector('.tg-count');
        if (countEl) countEl.textContent = tagCountText(t.count, t.followers);
      }
    }
    if (tagState.key === key) syncTagDetailFollow(nowOn, d.followers);
    showToast(nowOn ? '已关注这个标签，上新会提醒你' : '已取消关注这个标签');
    if (nowOn && $('tagNotifyList')) { /* 设置弹窗下次打开会重新拉 */ }
  } catch (err) { showToast(err.message || '操作失败', undefined, 'err'); }
  finally { btn.disabled = false; }
}

function syncTagDetailFollow(nowOn, followers) {
  const b = $('tagDetailFollow');
  if (b) { b.textContent = nowOn ? '已关注这个标签' : '关注这个标签'; b.classList.toggle('is-on', !!nowOn); }
  const sub = $('tagViewSub');
  const m = $('tagDetailMute');
  if (m) m.style.display = nowOn ? '' : 'none';
  if (sub && typeof followers === 'number') {
    sub.dataset.followers = String(followers);
    sub.textContent = tagCountText(tagState.detailCount, followers) + ' · 关注后上新会提醒你';
  }
}

async function loadTagDetailPage(key) {
  const g = $('tagGallery'), empty = $('tagEmpty'), more = $('tagWorksMore');
  if (!g) return;
  tagState.key = key;
  tagState.works = []; tagState.workPage = 1; tagState.workHasMore = false;
  const nameEl = $('tagViewName'), sub = $('tagViewSub');
  if (nameEl) nameEl.textContent = key;
  if (sub) sub.textContent = '正在加载标签作品…';
  g.innerHTML = dmLoadHtml('正在加载标签作品…');
  empty.style.display = 'none';
  if (more) more.style.display = 'none';
  try {
    const d = await (await fetch('/api/tags/' + encodeURIComponent(key) + '/works?page=1', { cache: 'no-store' })).json();
    if (d.error) throw new Error(d.error);
    tagState.works = Array.isArray(d.items) ? d.items : [];
    tagState.workPage = 1; tagState.workHasMore = !!d.hasMore;
    if (nameEl && d.name) nameEl.textContent = d.name;
    tagState.detailCount = Number(d.count) || 0;
    if (sub) sub.textContent = tagCountText(tagState.detailCount, d.followers) + ' · 关注后上新会提醒你';
    setTitle((d.name || key) + ' · 标签广场');
    paintTagWorks();
  } catch (e) {
    g.innerHTML = ''; empty.style.display = 'block';
    showToast('标签加载失败，稍后再试', undefined, 'err');
  }
  if (more && !more.dataset.bound) {
    more.dataset.bound = '1';
    more.onclick = async () => {
      if (!tagState.workHasMore || more.disabled) return;
      more.disabled = true;
      try {
        const d = await (await fetch('/api/tags/' + encodeURIComponent(tagState.key) + '/works?page=' + (tagState.workPage + 1), { cache: 'no-store' })).json();
        tagState.works = tagState.works.concat(d.items || []);
        tagState.workPage += 1; tagState.workHasMore = !!d.hasMore;
        paintTagWorks();
      } catch (e) { showToast('加载失败，稍后再试', undefined, 'err'); }
      finally { more.disabled = false; }
    };
  }
  const fb = $('tagDetailFollow');
  if (fb && !fb.dataset.bound) {
    fb.dataset.bound = '1';
    fb.onclick = () => toggleTagFollow(tagState.key, fb);
  }
  const mb = $('tagDetailMute');
  if (mb && !mb.dataset.bound) {
    mb.dataset.bound = '1';
    mb.onclick = () => openTagNotifyModal(tagState.key);
  }
}

function paintTagWorks() {
  const g = $('tagGallery'), empty = $('tagEmpty'), more = $('tagWorksMore');
  if (!g) return;
  g.innerHTML = tagState.works.map(w => isRowView() ? listHtml(w) : cardHtml(w)).join('');
  syncViewClass(g);
  bindCards(g);
  empty.style.display = tagState.works.length ? 'none' : 'block';
  if (more) more.style.display = tagState.workHasMore ? '' : 'none';
}

// 标签通知设置弹窗：{ allMuted, items:[{key,name,count,muted}] }
// focus='all' 高亮「关闭所有」那行；focus=<tagKey> 高亮对应标签行，供通知卡深链定位。
async function openTagNotifyModal(focus) {
  if (!state.user) { openAuth('login'); return; }
  const mask = $('tagNotifyMask');
  if (!mask) return;
  renderTagNotifyPanel(focus);
  $('closeTagNotify').onclick = () => hideModal(mask);
  bindMaskClose(mask, () => hideModal(mask));
  showModal(mask);
}

async function renderTagNotifyPanel(focus) {
  const list = $('tagNotifyList'), empty = $('tagNotifyEmpty');
  const allBtn = $('tagNotifyAll'), allState = $('tagNotifyAllState'), allSwitch = $('tagNotifyAllSwitch');
  if (!list) return;
  try {
    const d = await (await fetch('/api/me/tag-follows', { cache: 'no-store' })).json();
    const allMuted = !!d.allMuted;
    allState.textContent = allMuted ? '已关闭' : '提示中';
    allState.classList.toggle('is-muted', allMuted);
    allSwitch.classList.toggle('is-on', !allMuted);
    allBtn.setAttribute('aria-checked', allMuted ? 'false' : 'true');
    allBtn.classList.toggle('is-focus', focus === 'all');
    const items = Array.isArray(d.items) ? d.items : [];
    empty.style.display = items.length ? 'none' : 'block';
    list.innerHTML = items.map(t => `
      <button type="button" class="npref-row tn-row${t.muted ? ' is-muted' : ''}${focus && focus === t.key ? ' is-focus' : ''}" data-tag="${tagEsc(t.key)}" role="switch" aria-checked="${t.muted ? 'false' : 'true'}">
        <span class="npref-ico"><i class="ico" data-ico="layers" data-ico-size="16"></i></span>
        <span class="npref-main"><b>${tagEsc(t.name)}</b><i>${t.count} 件作品 · ${t.muted ? '不再提示此标签' : '提示中'}</i></span>
        <span class="npref-state${t.muted ? ' is-muted' : ''}">${t.muted ? '不再提示' : '提示中'}</span>
        <span class="ud-switch${t.muted ? '' : ' is-on'}"><i></i></span>
      </button>`).join('');
    try { if (window.Icons && Icons.hydrate) Icons.hydrate(list); } catch (e) { /* ignore */ }
    allBtn.onclick = async () => {
      const next = !allMuted;
      const ok = await postTagPrefs({ allMuted: next });
      if (ok) { showToast(next ? '已关闭所有标签通知' : '已恢复标签通知'); renderTagNotifyPanel(); }
    };
    list.querySelectorAll('.tn-row').forEach(btn => {
      btn.onclick = async () => {
        const key = btn.dataset.tag;
        const row = btn.closest('.tn-row');
        const muted = !row.classList.contains('is-muted');
        const ok = await postTagPrefs({ tag: key, muted });
        if (ok) { showToast(muted ? '这个标签上新时不再提醒' : '已恢复这个标签的提醒'); renderTagNotifyPanel(key); }
      };
    });
    if (focus && focus !== 'all') {
      const row = list.querySelector('.tn-row.is-focus');
      if (row) row.scrollIntoView({ block: 'nearest' });
    }
  } catch (e) {
    list.innerHTML = ''; empty.style.display = 'block';
    showToast('标签通知设置加载失败，稍后再试', undefined, 'err');
  }
}

async function postTagPrefs(body) {
  try {
    const r = await fetch('/api/me/tags/prefs', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { showToast(d.error || '设置失败', undefined, 'err'); return false; }
    return true;
  } catch (e) { showToast('网络异常，设置失败', undefined, 'err'); return false; }
}

function toggleFavorites() {
  if (!state.user) {
    openAuth('login');
    showToast('登录后可查看你的收藏');
    return;
  }
  // 2026-12-02：从酒馆进收藏直接落「帖子」栏——站长就是在帖子页收藏后找不到入口的；
  // 其他地方（我的页 tiles、首页）维持默认作品栏，别把老习惯全改掉。
  const fromBar = zmPath() === '/bar' || /^\/bar\//.test(zmPath());
  const tab = fromBar ? 'posts' : 'works';
  if (zmPath() !== '/favs') navigate('/favs' + (fromBar ? '?tab=posts' : ''));
  else showFavTab(tab);
}

// 我的点赞：独立页面 /likes（与 /favs 同一批改造）。
// 点赞跟身份走（like-dedup），登录后跨设备同步；游客的赞只存本地，服务端不认识
function toggleLiked() {
  if (!state.user) {
    openAuth('login');
    showToast('登录后可查看你点赞的作品');
    return;
  }
  if (zmPath() !== '/likes') navigate('/likes');
  else loadLikedPage();
}

// /favs 页列表：服务端 fav=1 + order=fav 按收藏时间倒序分页（与 state.favs 顺序同源）。
// 卡片/列表行复用首页的 cardHtml / listHtml，收藏星、分享、屏蔽等交互由 bindCards 统一接管。
// 2026-12-23：原 pageSize=all 全量拉取改为 24 件/页 + 「加载更多」。
const SOCIAL_LIST_PAGE = 24;
const favPageState = { page: 1, hasMore: false, busy: false };
function paintFavList(items, hasMore) {
  const g = $('favGallery'), em = $('favEmpty');
  if (!g) return;
  g.innerHTML = items.map(w => isRowView()
    ? listHtml(w, { collPick: true }) : cardHtml(w, { collPick: true })).join('');
  syncViewClass(g);
  bindCards(g);
  em.style.display = items.length ? 'none' : 'block';
  zmListMoreBtn(g, 'favListMore', '加载更多', async () => {
    if (favPageState.busy || !favPageState.hasMore) return;
    favPageState.busy = true;
    const next = favPageState.page + 1;
    try {
      const d = await (await fetch('/api/works?fav=1&order=fav&sort=latest&page=' + next + '&pageSize=' + SOCIAL_LIST_PAGE, { cache: 'no-store' })).json();
      const add = Array.isArray(d.items) ? d.items : [];
      const seen = new Set(items.map(w => w.id));
      const more = items.concat(add.filter(w => !seen.has(w.id)));
      favPageState.page = next;
      favPageState.hasMore = !!d.hasMore;
      paintFavList(more, favPageState.hasMore);
    } catch { showToast('加载失败，请检查网络或服务状态', undefined, 'err'); }
    finally { favPageState.busy = false; }
  }, !!hasMore);
}
async function loadFavPage() {
  const g = $('favGallery'), em = $('favEmpty');
  if (!g) return;
  g.innerHTML = dmLoadHtml('正在点亮橱窗…');
  g.classList.remove('list-mode', 'noimg-mode');
  em.style.display = 'none';
  zmListMoreBtn(g, 'favListMore', '加载更多', null, false);
  try {
    let items = [], hasMore = false;
    if (state.user) {
      const d = await (await fetch('/api/works?fav=1&order=fav&sort=latest&page=1&pageSize=' + SOCIAL_LIST_PAGE, { cache: 'no-store' })).json();
      items = Array.isArray(d.items) ? d.items : [];
      hasMore = !!d.hasMore;
    }
    favPageState.page = 1;
    favPageState.hasMore = hasMore;
    paintFavList(items, hasMore);
    // 合集浮层的「已加入」态要读完整作品列表；只这张页用，别在初始化时全局拉
    if (state.user) myCollections(true).catch(() => {});
  } catch {
    g.innerHTML = '';
    em.style.display = 'block';
    zmListMoreBtn(g, 'favListMore', '加载更多', null, false);
    showToast('加载失败，请检查网络或服务状态', undefined, 'err');
  }
}

// 我的收藏·帖子栏（2026-12-01）：拉 /api/me/fav-posts，把收藏的闲聊 / 想法铺成紧凑卡片。
// 跟作品栏不同——帖子没有封面网格，用一列行卡更像酒馆里的阅读感；点卡片进 /bar/:id 阅读页。
// 卡片右侧一颗 ★ 直接取消收藏（复用 toggleBarFav，取消后本页当场摘掉）。
function favPostCard(it, opts) {
  const kind = it.kind === 'idea' ? 'idea' : 'post';
  const item = it.item || {};
  const id = escapeHtml(item.id);
  const who = escapeHtml(item.author || '匿名');
  const avatar = item.authorAvatar || '';
  const ref = item.authorRef || item.author || '';
  const when = item.createdAt ? wishWhen(item.createdAt) : '';
  const badge = kind === 'idea' ? '<span class="fav-post-tag">想法</span>' : '<span class="fav-post-tag is-chat">闲聊</span>';
  // 想法有标题；闲聊正文截断一行
  const title = kind === 'idea' ? escapeHtml(item.title || '') : escapeHtml((item.text || '').slice(0, 80));
  // 收藏列表里这颗星恒为「已收藏」（能点掉）；作者主页「帖子」tab 要反映真实收藏态，
  // 所以用 barFavBtn 按 item.faved 画，未收藏也能顺手收藏（2026-12-09）。
  const favBtn = (opts && opts.favMode === false)
    ? barFavBtn(kind, id, !!item.faved, item.favCount)
    : `<button type="button" class="br-stat br-stat-btn br-fav is-on" data-bar-fav="${kind}" data-bar-fav-id="${id}"
        aria-pressed="true" title="已收藏，再点一次取消">${barFavLabel(true, item.favCount)}</button>`;
  return `<div class="fav-post" data-id="${id}" data-kind="${kind}">
    <div class="fav-post-head">
      ${avaHtml(item.author, avatar, 'fav-post-ava', false, ref)}
      <span class="fav-post-who">${who}</span>
      <span class="fav-post-when">${escapeHtml(when)}</span>
      ${badge}
    </div>
    <button type="button" class="fav-post-title" data-open-post="${id}">${title || '（无正文）'}</button>
    <div class="fav-post-foot">
      ${favBtn}
      <button type="button" class="br-stat br-stat-btn" data-open-post="${id}">打开 ›</button>
    </div>
  </div>`;
}
function paintFavPostsEmpty() {
  const list = $('favPostsList'), em = $('favPostsEmpty');
  if (!em) return;
  const count = list ? list.querySelectorAll('.fav-post').length : 0;
  em.style.display = count ? 'none' : 'block';
}
async function loadFavPosts() {
  const list = $('favPostsList'), em = $('favPostsEmpty');
  if (!list) return;
  list.innerHTML = '<div class="fav-post-loading">正在翻你的收藏…</div>';
  if (em) em.style.display = 'none';
  if (!state.user) {
    list.innerHTML = '';
    if (em) em.style.display = 'block';
    return;
  }
  try {
    const d = await (await fetch('/api/me/fav-posts', { cache: 'no-store' })).json();
    const items = Array.isArray(d.items) ? d.items : [];
    list.innerHTML = items.map(favPostCard).join('');
    paintFavPostsEmpty();
  } catch {
    list.innerHTML = '';
    if (em) em.style.display = 'block';
    showToast('加载失败，请检查网络或服务状态', undefined, 'err');
  }
}
// 收藏帖子栏的点击：打开 → 进阅读页；取消收藏 → toggleBarFav（内部会摘卡片）。
// 2026-12-02：同一套行卡现在出现在 /favs 和个人主页收藏 tab 两处，两个容器都绑；
// 12-09「发布的帖子」tab 也复用（#authorPostsList），情况同上。
// 都是静态节点，绑一次即可（_favPostBound 防重），列表重绘不影响委托。
function bindFavPostsList() {
  document.querySelectorAll('#favPostsList, #authorFavPostsList, #authorPostsList').forEach(list => {
    if (list._favPostBound) return;
    list._favPostBound = 1;
    list.addEventListener('click', e => {
      const btn = e.target.closest('button');
      if (!btn) return;
      if (btn.dataset.barFav) { toggleBarFav(btn.dataset.barFav, btn.dataset.barFavId, btn); return; }
      // 2026-12-10 站长反馈：个人主页「帖子」点「打开」跳回主页。route() 不接路径参数，
      // 老写法只重跑当前 /u/... 路由、地址栏没变；统一用 navigate 改地址再进帖子页。
      if (btn.dataset.openPost) { navigate('/bar/' + encodeURIComponent(btn.dataset.openPost)); return; }
    });
  });
}

// /likes 页列表：服务端 liked=1 过滤 + 点赞时间倒序（like-dedup 按账号去重，like-log 供排序）
// 2026-12-23：原 pageSize=all 全量拉取改为 24 件/页 + 「加载更多」
const likePageState = { page: 1, hasMore: false, busy: false };
function paintLikeList(items, hasMore) {
  const g = $('likeGallery'), em = $('likeEmpty');
  if (!g) return;
  g.innerHTML = items.map(w => isRowView() ? listHtml(w) : cardHtml(w)).join('');
  syncViewClass(g);
  bindCards(g);
  em.style.display = items.length ? 'none' : 'block';
  zmListMoreBtn(g, 'likeListMore', '加载更多', async () => {
    if (likePageState.busy || !likePageState.hasMore) return;
    likePageState.busy = true;
    const next = likePageState.page + 1;
    try {
      const d = await (await fetch('/api/works?liked=1&page=' + next + '&pageSize=' + SOCIAL_LIST_PAGE, { cache: 'no-store' })).json();
      const add = Array.isArray(d.items) ? d.items : [];
      const seen = new Set(items.map(w => w.id));
      const more = items.concat(add.filter(w => !seen.has(w.id)));
      likePageState.page = next;
      likePageState.hasMore = !!d.hasMore;
      paintLikeList(more, likePageState.hasMore);
    } catch { showToast('加载失败，请检查网络或服务状态', undefined, 'err'); }
    finally { likePageState.busy = false; }
  }, !!hasMore);
}
async function loadLikedPage() {
  const g = $('likeGallery'), em = $('likeEmpty');
  if (!g) return;
  g.innerHTML = dmLoadHtml('正在点亮橱窗…');
  g.classList.remove('list-mode', 'noimg-mode');
  em.style.display = 'none';
  zmListMoreBtn(g, 'likeListMore', '加载更多', null, false);
  try {
    let items = [], hasMore = false;
    if (state.user) {
      const data = await (await fetch('/api/works?liked=1&page=1&pageSize=' + SOCIAL_LIST_PAGE, { cache: 'no-store' })).json();
      items = data.items || [];
      hasMore = !!data.hasMore;
    }
    likePageState.page = 1;
    likePageState.hasMore = hasMore;
    paintLikeList(items, hasMore);
  } catch {
    g.innerHTML = '';
    em.style.display = 'block';
    zmListMoreBtn(g, 'likeListMore', '加载更多', null, false);
    showToast('加载失败，请检查网络或服务状态', undefined, 'err');
  }
}

/* ---------- 最近查看过的作品：只存本机，不跟账号走 ----------
   （2026-11-30）站长要「最近查看过的作品」。跟收藏的区别是：收藏是主动挑的、跟账号跨设备；
   最近查看是浏览痕迹，谁用这台设备谁看得到，换设备就没有——所以刻意不碰服务端接口。
   只存 id + 时间戳，作品详情展示时现拉；作品下架后映射不到，自然从列表里消失。 */
const RECENT_WORKS_KEY = 'dm_recent_works';
const RECENT_WORKS_MAX = 20;
function readRecentWorks() {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT_WORKS_KEY) || '[]');
    return Array.isArray(list)
      ? list.filter(x => x && typeof x.id === 'string').slice(0, RECENT_WORKS_MAX)
      : [];
  } catch { return []; }
}
function pushRecentWork(id) {
  if (!id) return;
  const now = Date.now();
  const list = readRecentWorks().filter(x => x.id !== id);   // 重复打开只把这条挪到最前
  list.unshift({ id: String(id), at: now });
  try { localStorage.setItem(RECENT_WORKS_KEY, JSON.stringify(list.slice(0, RECENT_WORKS_MAX))); } catch { /* 隐私模式存不了，不影响浏览 */ }
}
function clearRecentWorks() {
  try { localStorage.removeItem(RECENT_WORKS_KEY); } catch { /* 隐私模式无视 */ }
}

/* ---------- 搜索下拉：最近搜索 / 在搜这些 ---------- */
const SEARCH_HIST_KEY = 'dm_search_hist';
const SEARCH_HIST_MAX = 8;

function readSearchHistory() {
  try {
    const list = JSON.parse(localStorage.getItem(SEARCH_HIST_KEY) || '[]');
    return Array.isArray(list)
      ? list.filter(w => typeof w === 'string' && w.trim()).slice(0, SEARCH_HIST_MAX)
      : [];
  } catch { return []; }
}

function writeSearchHistory(list) {
  try { localStorage.setItem(SEARCH_HIST_KEY, JSON.stringify(list.slice(0, SEARCH_HIST_MAX))); } catch { /* 隐私模式下存不了，不影响搜索 */ }
}

function pushSearchHistory(word) {
  const w = String(word || '').trim();
  if (!w) return;
  const list = readSearchHistory().filter(x => x !== w);
  list.unshift(w);
  writeSearchHistory(list);
}

// 热词用站点真实分类（按作品数排序），不是拍脑袋编的词，点进去一定有内容
function hotSearchWords() {
  const cats = CATEGORIES.filter(c => c && c !== '全部');
  const ranked = cats.slice().sort((a, b) => (catCounts[b] || 0) - (catCounts[a] || 0));
  // 2026-11-25 收敛：下拉里 7 个紫色胶囊太满，减到 5 个中性词条
  const out = ranked.filter(c => (catCounts[c] || 0) > 0).slice(0, 5);
  const base = out.length ? out : (cats.length ? cats.slice(0, 5) : ['效率工具', '内容创作', '开发工具']);
  // 2026-11-29 站长：补一个真实有结果的搜索词，站内有 5 件相关作品
  return base.includes('短剧生成') ? base : [...base, '短剧生成'];
}

/* ---------- 搜索下拉「在搜这些」的热词（2026-12-17 站长）----------
   站长：「以前搜索框下不是有很多新词 热词」——指的是原首页「大家在找」那排 /api/search/hot 词条
   （「热」= 种子词、「新」= 近 7 天真实被搜过的词）。12-16 内容优先改版把首页 .hero-hot 藏掉后，
   下拉只剩 5 个分类名 + 短剧生成，站长要的「热词 + 最近搜索」就少了热词本体。
   这里沿用同一接口、同一口径（滤掉 zero 词，热 → 新 稳定排序，最多 22 条），失败/空结果时
   退回 hotSearchWords() 的分类兜底，保证下拉永远不是空的。 */
const SG_HOT_LIMIT = 22;
const SG_HOT_RANK = { '热': 0, '新': 1, '': 2 };
let sgHotWords = null;        // null=未拿到（走分类兜底）；拿到后是 [{ w, badge }]
let sgHotFetching = false;
let sgHotFailedAt = 0;
let sgHotWaiters = [];        // 在途期间的待重画回调：落地后统一触发，不丢掉打开瞬间那次

function normalizeSgHotWords(items) {
  const seen = new Set();
  return (Array.isArray(items) ? items : [])
    .filter(it => it && it.w && !it.zero)
    .map(it => ({ w: String(it.w).trim(), badge: it.seed ? '热' : (it.win7 ? '新' : '') }))
    .filter(x => x.w && !seen.has(x.w) && seen.add(x.w))
    .sort((a, b) => SG_HOT_RANK[a.badge] - SG_HOT_RANK[b.badge])
    .slice(0, SG_HOT_LIMIT);
}

// done：词条到货时回调（下拉正开着就重画一次）；已有数据/在途都会登记回调，落地后统一触发
function loadSgHotWords(done) {
  if (typeof done === 'function') {
    if (sgHotWords) { done(); return; }
    sgHotWaiters.push(done);
  }
  if (sgHotWords || sgHotFetching) return;
  if (sgHotFailedAt && Date.now() - sgHotFailedAt < 15000) { sgHotWaiters = []; return; }   // 失败后 15s 内不反复打
  sgHotFetching = true;
  fetch('/api/search/hot?limit=' + SG_HOT_LIMIT)
    .then(r => { if (!r.ok) throw new Error('hot'); return r.json(); })
    .then(d => {
      const words = normalizeSgHotWords(d && d.items);
      if (words.length) sgHotWords = words;   // 空结果不缓存：保留分类兜底，下次打开再试
    })
    .catch(() => { sgHotFailedAt = Date.now(); })
    .finally(() => {
      sgHotFetching = false;
      const waiters = sgHotWaiters; sgHotWaiters = [];
      if (sgHotWords) waiters.forEach(fn => { try { fn(); } catch (e) {} });
    });
}

// 搜索 = 一次全局查询：顺手把场景/形态/分类/开源/时间筛选复位。
// 不复位的话，上次筛着「学习教育」再搜「小程序」会得到 0 条——看着像搜不到，其实是被筛选挡住了。
function resetListFilters() {
  state.scene = '全部';
  state.category = '全部';
  state.type = '全部';
  state.openSource = '全部';
  state.range = '全部';
  state.payment = '全部';
  renderFilters();
}

// 地址栏 ?q= 与搜索态同步（replaceState，不往历史里堆记录；保留 full / lang 等其它参数）。
// 2026-12-24：搜索态不再只活在内存 state.q 里——刷新、后退、分享链接、点 Logo 回首页
// 都以地址栏为准，避免「URL 是 /、列表却停在搜索结果」的割裂感。
function syncUrlQ(q) {
  try {
    const u = new URL(location.href);
    if (q) u.searchParams.set('q', q);
    else u.searchParams.delete('q');
    history.replaceState(history.state, '', u.pathname + u.search + u.hash);
  } catch { /* 地址栏不可写（file:// 等）时不影响内存态 */ }
}

function applySearch(word) {
  const q = String(word || '').trim();
  state.q = q;
  syncSearchClearBtn();   // 搜出结果就给「退出搜索，看全部作品 ×」留出口
  // 搜索词同步回头部输入框：从酒馆热搜榜等外部入口发起的搜索不走输入框，
  // 不补这一下的话结果页搜着「多少度」、点开搜索层框里却是空的（手机端尤其明显）
  const searchInp = $('searchInput');
  if (searchInp && searchInp.value.trim() !== q) searchInp.value = q;
  if (q) { resetListFilters(); wanderBreakoutLatest(); }   // 搜索结果按最新排，随便逛逛不认识关键词
  if (zmPath() === '/') {
    syncUrlQ(q);
    loadWorks();
  } else {
    // 从内页发起搜索时把 ?q= 一起带去首页，route() 会按它对齐 state.q
    navigate('/' + (q ? '?q=' + encodeURIComponent(q) : ''));
  }
}

// 2026-12-12 站长：搜了一次「没结果」，页面上找不到能说「搜不准」的地方——
// 收藏夹式入口原来只在列表标题旁，而站长（和多数人）其实是在搜索框里打字看下拉的，
// 下拉零命中时那儿一个字都没有。抽成共用工厂，列表头 / 下拉 / 空状态三处都挂同一颗按钮，
// 类型固定「功能建议」、搜索词预填进内容，走 data-fb 全局委托（openFeedback），不新建数据表。
function searchFbBtn(q, extraCls, label) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'list-dym' + (extraCls ? ' ' + extraCls : '');   // list-dym 是主题色虚线链样式，不新增皮肤
  b.dataset.fb = '功能建议';  // FB_TYPES 之一，服务端原样收
  b.dataset.fbTitle = '搜索结果反馈';
  b.dataset.fbTabText = '写反馈';
  b.textContent = label || '搜不准？反馈';
  b.dataset.fbHint = '没找到想要的作品、或结果不相关？说说你想搜什么、想找哪件，站长据此补录或优化搜索。';
  b.dataset.fbContent = searchFbContent(q);
  return b;
}

// 2026-12-12：正文开头加「【搜不准】」标记——弹窗标题服务端不存，后台「意见反馈」里只看得到
// 类型=功能建议 + 正文；不带标记的话站长得逐条读才知道哪条是搜索反馈（也方便后台直接搜这个标记）。
function searchFbContent(q) {
  return `【搜不准】搜索词：${q}\n\n想找的作品 / 不准的地方：`;
}

// 2026-12-15 站长：搜索结果列表「最后一行」的醒目反馈入口。之前这颗只藏在标题旁 / 零命中空态 /
// 找找动作行里，有结果时列表末尾光秃秃，用户根本看不到——「做到别的地方就不明显，别人不一定会反馈」。
// 复用 searchFbBtn 的 data-fb 全局委托和预填词，只把外观换成描边按钮，比标题旁的虚线链显眼。
// extraCls 留给下拉的 sg-r-fb（互斥识别用），首页列表那颗不传。
function searchTailFb(q, extraCls) {
  const b = searchFbBtn(q, 'search-tail-fb' + (extraCls ? ' ' + extraCls : ''), '搜索结果不准？反馈');
  b.classList.remove('list-dym');
  b.classList.add('btn-ghost');
  b.style.padding = '7px 16px';
  b.style.fontSize = '12.5px';
  return b;
}

// 2026-12-15 站长：首页搜索结果正文之后收一行醒目的「搜索结果不准？反馈」。
// 原来这颗只在列表标题旁（虚线链，很小）+ 零命中空态里——有结果时列表末尾什么都没有，
// 用户反馈「做到别的地方就不明显，别人不一定会反馈」。放 #gallery 之后而不是里面：
// gallery 里有广告格 / 自荐卡 / 工具卡，还会分批 dm-deferred，塞进去会被 galleryCells
// 计数、被 stageReveal 藏起来；搁外面就是列表末尾干净的一行。
function syncGalleryTailFb() {
  const gallery = $('gallery');
  if (!gallery) return;
  let fb = $('galleryTailFb');
  if (!fb) {
    fb = searchTailFb('');
    fb.id = 'galleryTailFb';
    gallery.insertAdjacentElement('afterend', fb);
  }
  const hasResults = !!state.q && galleryCells(gallery).length > 0;
  // 有结果才露；block + auto margin 居中独占一行。用 display 不用 hidden 属性——
  // 按钮样式可能盖掉 [hidden]，display:none 才稳。
  fb.style.display = hasResults ? 'block' : 'none';
  fb.style.margin = '10px auto 4px';
  if (hasResults) {
    fb.dataset.fbContent = searchFbContent(state.q);
    // 标题旁那颗虚线链跟这颗功能重复：有这颗在就收起它，免得同屏两颗像 bug。
    const head = $('listSearchFeedback');
    if (head) head.hidden = true;
  }
}

// 列表标题旁的「清空搜索」只在有搜索词时露出；标题在 loadWorks 里改写，那里也各调一次
function syncSearchClearBtn() {
  const btn = $('listClearSearch');
  if (btn) btn.hidden = !state.q;
  // 2026-12-15：非搜索态（清空搜索 / 切回逛逛等只走这里的分支）收起列表末尾那颗反馈按钮，
  // 别让搜索态留下的按钮残留在「全部作品」列表下面。搜索态的重显由 loadWorks 里的
  // syncGalleryTailFb() 负责（在本次调用之后执行，不会被这里盖掉）。
  const tail = $('galleryTailFb');
  if (tail && !state.q) tail.style.display = 'none';
  // 2026-12-11 站长：搜索结果旁加「结果不准？反馈」轻入口，复用意见反馈弹窗（见 setupFeedback）。
  let fbBtn = $('listSearchFeedback');
  if (btn && !fbBtn) {
    fbBtn = searchFbBtn(state.q || '', '', '结果不准？反馈');
    fbBtn.id = 'listSearchFeedback';
    btn.insertAdjacentElement('afterend', fbBtn);
  }
  if (fbBtn) {
    // 2026-12-12：零命中时空状态里已经有一颗「搜不到？告诉站长」，标题旁就不再重复露——
    // 同一屏两颗同样功能的链看起来像 bug。空状态跟着 #empty 的显隐走（loadWorks 里管）。
    const em = $('empty');
    const zeroHit = !!state.q && !!em && em.style.display !== 'none';   // loadWorks 里按「一格都没有」设的
    fbBtn.hidden = !state.q || zeroHit;
    // 搜索词每次同步都要刷新预填内容，不然点开还是上一轮的词
    if (state.q) {
      fbBtn.dataset.fbContent = searchFbContent(state.q);
    }
  }
  // 2026-12-07：计数行的「清空已看」只在随便逛逛下露出——最新/最热点了不会重取，
  // 露出来反而像坏按钮；跟气泡里、池空状态共用 wanderResetSeen，这里只管显隐。
  const reset = $('listResetSeen');
  if (reset) reset.hidden = state.sort !== 'wander';
}

// 只复位搜索态，不重拉列表：给「清空搜索」和「SPA 点 Logo / 底部橱窗回首页」共用，
// 避免回首页时先清一次再被 navigate()+route() 重拉一次（两趟请求）。
function resetSearchState() {
  const input = $('searchInput');
  state.q = '';
  if (input) input.value = '';
  syncUrlQ('');   // ?q= 不清的话一刷新又回到搜索结果
  syncSearchClearBtn();
  setTitle('');
  renderSearchDidYouMean(null);
}

// 2026-11-30 站长反馈：搜索结果页没法清空；下拉里「最近搜索·清空」又只清历史词条，
// 下方列表还停在「搜索「女装试穿网站」共 1 件」。两个出口统一走这里——
// 内存词、输入框、地址栏 ?q=、下方列表一起复位，少一处都会「看着清了其实没清」。
function clearCurrentSearch(opts = {}) {
  const input = $('searchInput');
  const hadUrlQ = new URLSearchParams(location.search).has('q');
  if (!state.q && !(input && input.value.trim()) && !hadUrlQ) return;
  resetSearchState();
  if (zmPath() === '/') loadWorks();   // 排序/筛选留着用户当前的选择，只撤掉关键词
  if (opts.toast) showToast('已清空搜索，列表恢复全部作品');
}

// 「你是不是想搜「记账」」：服务端在「靠拼音才命中」或「靠同音白字才命中」时给的提示。
// 有就显示在列表标题旁边，没有就藏起来（换分类、翻页、清空搜索时都会走到这里）。
function renderSearchDidYouMean(sg) {
  const btn = $('searchDidYouMean');
  if (!btn) return;
  const text = sg && sg.text ? String(sg.text) : '';
  if (!text || text === state.q) {
    btn.hidden = true;
    btn.dataset.kw = '';
    btn.textContent = '';
    return;
  }
  btn.hidden = false;
  btn.dataset.kw = text;
  btn.textContent = `你是不是想搜「${text}」`;
}

// 2026-11-30 站长：热词/历史词条点一下只把词填进搜索框、把结果列进下拉，
// 不再走 applySearch 换下方列表——中间隔着「本周精选」，列表悄悄换了用户根本看不见。
// 跟同一天的「搜索」按钮/回车口径保持一致（见 heroSearchGo 委托）。
// 真要系统浏览下方带筛选栏的完整列表，走下拉底部的「查看全部结果」（明确切视图）。
function showKeywordInSuggest(kw) {
  const input = $('searchInput');
  const q = String(kw || '').trim();
  if (!input || !q) return;
  input.value = q;
  pushSearchHistory(q);
  // 手机端输入框收在放大镜覆盖层里，不开覆盖层则下拉跟着一起藏在页面外。
  // 2026-12-04 修：这标记只属于手机覆盖层；桌面搜索框本来就在 hero 常驻，挂上后
  // 捕获阶段的「点覆盖层外收起」会把全页点击都 stopPropagation 掉（卡片靠更早的
  // 捕获委托才侥幸能用），热词一点就整个页面点不动。
  const inner = document.querySelector('.header-inner');
  if (inner && window.matchMedia('(max-width: 640px)').matches) inner.classList.add('search-open');
  if (typeof input._sgOpen === 'function') input._sgOpen(true);
  else { const panel = $('searchSuggest'); if (panel) panel.hidden = false; }
  input.focus();
}

// 首页「大家在找」：词条是异步插进来的，绑在容器上（代理一次就够）
function setupHeroHot() {
  const box = $('heroHotList');
  if (!box) return;
  box.addEventListener('click', e => {
    const b = e.target.closest('button[data-kw]');
    if (!b) return;
    e.stopPropagation();  // 别让「点面板外关闭」把刚打开的下拉又收掉
    showKeywordInSuggest(b.dataset.kw);
  });
}

/* ---------- `/` 快捷搜索（2026-12-11）----------
   不另做一套搜索：把全站唯一的 #searchInput / 建议面板临时搬进顶部弹层，
   所以历史、防抖、即时结果和「找找」都沿用原有逻辑。关闭时放回原位置，
   桌面首页仍回 hero、其他页面仍回头部；手机端也走这个弹层，不再依赖头部覆盖层。 */
let quickSearchLayer = null;
let quickSearchOpen = false;
let quickSearchReturnFocus = null;
let quickSearchHome = null;
let quickSearchNext = null;

function openQuickSearch() {
  const input = $('searchInput');
  const form = input && input.closest('.search-box');
  if (!input || !form || quickSearchOpen || (typeof modalStack !== 'undefined' && modalStack.length)) return;
  ensureInteractiveSetups();
  if (!quickSearchLayer) setupQuickSearch();
  if (!quickSearchLayer || quickSearchOpen) return;
  quickSearchOpen = true;
  quickSearchReturnFocus = document.activeElement;
  quickSearchHome = form.parentElement;
  quickSearchNext = form.nextSibling;
  const inner = document.querySelector('.header-inner');
  if (inner) inner.classList.remove('search-open');
  quickSearchLayer.querySelector('.quick-search-slot').appendChild(form);
  form.classList.add('quick-search-active');
  quickSearchLayer.hidden = false;
  document.body.classList.add('quick-search-open');
  lockScroll();
  requestAnimationFrame(() => {
    if (!quickSearchOpen) return;
    input.focus({ preventScroll: true });
    input.select();
    if (typeof input._sgOpen === 'function') input._sgOpen(true);
  });
}

// AI 找工具快捷键 `（2026-12-23 站长加）：与 `/` 搜作品成对的全站单键。
// 找找弹层已有 open 幂等闸，这里补两条让位：正在翻找/问答时不打断，其他弹窗（modalStack）开着时不叠层。
function openFindBotByShortcut() {
  if (findBotState.open) return;
  if (typeof modalStack !== 'undefined' && modalStack.length) return;
  ensureInteractiveSetups();   // 首次按键可能还没唤醒 setupHeader（找找弹层的关闭/发送绑定在那边）
  openFindBot('');
}

function closeQuickSearch(restoreFocus = true) {
  if (!quickSearchOpen) return;
  const input = $('searchInput');
  const form = input && input.closest('.search-box');
  if (input && typeof input._sgOpen === 'function') input._sgOpen(false);
  quickSearchOpen = false;
  if (quickSearchLayer) quickSearchLayer.hidden = true;
  document.body.classList.remove('quick-search-open');
  if (form) {
    form.classList.remove('quick-search-active');
    if (quickSearchHome && quickSearchHome.isConnected) {
      if (quickSearchNext && quickSearchNext.parentNode === quickSearchHome) quickSearchHome.insertBefore(form, quickSearchNext);
      else quickSearchHome.appendChild(form);
    }
  }
  quickSearchHome = quickSearchNext = null;
  unlockScroll();
  if (restoreFocus && quickSearchReturnFocus && quickSearchReturnFocus.isConnected) {
    try { quickSearchReturnFocus.focus({ preventScroll: true }); } catch (e) { /* 触发器已消失就不强求 */ }
  }
  quickSearchReturnFocus = null;
}

function setupQuickSearch() {
  if (quickSearchLayer) return;
  const layer = document.createElement('div');
  layer.className = 'quick-search';
  layer.hidden = true;
  layer.innerHTML = '<div class="quick-search-mask" aria-hidden="true"></div>'
    + '<div class="quick-search-panel" role="dialog" aria-modal="true" aria-label="快捷搜索">'
    + '<div class="quick-search-slot"></div>'
    + '<div class="quick-search-foot"><span>输入关键词，立即查找作品</span><span><kbd>Esc</kbd> 关闭</span></div></div>';
  document.body.appendChild(layer);
  quickSearchLayer = layer;
  layer.addEventListener('click', e => {
    if (e.target.classList.contains('quick-search-mask')) closeQuickSearch();
  });
  // 选作品 / 查看全部 / 转「找找」都会离开当前视图，先还原搜索框，避免它留在弹层里。
  layer.addEventListener('click', e => {
    if (e.target.closest('a.sg-result, #sgViewAllBtn, #sgAsk, #sgFindMore, #sgFindWish')) closeQuickSearch(false);
  }, true);
  document.addEventListener('keydown', e => {
    if (!quickSearchOpen) {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target;
      // 输入框、编辑器、下拉框里按的是正常文字，不抢。
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      // 2026-12-23 站长：AI 找工具也加单键快捷键 `（与 / 搜作品成对）。
      // 认物理键 Backquote：中文输入法在中文标点态把 ` 拦成间隔号 / Process 时 e.key 不一定是 `，
      // 有的输入法这时还会带 isComposing——所以 ` 的判断放在 isComposing 拦截之前，只认物理键就照常唤起；
      // Shift+` 的 ~ 不算。弹层/其它弹窗开着时 openFindBotByShortcut 自己让位。
      if (!e.shiftKey && (e.key === '`' || e.code === 'Backquote')) {
        e.preventDefault();
        openFindBotByShortcut();
        return;
      }
      // 组合输入中（且不是上面的物理 ` 键）不抢键盘：/ 只认非组合态的纯按键。
      if (e.isComposing || e.key === 'Process') return;
      if (e.key === '/') {
        e.preventDefault();
        openQuickSearch();
        return;
      }
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeQuickSearch();
      return;
    }
    if (e.key === 'Tab') {
      const items = Array.from(layer.querySelectorAll('a[href],button:not([disabled]),input:not([disabled]),[tabindex]:not([tabindex="-1"])'))
        .filter(el => !el.hidden && el.getClientRects().length);
      if (!items.length) return;
      const first = items[0], last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  }, true);
  // 浏览器前进/后退时先收起，route() 才好把搜索框搬回目标页面。
  window.addEventListener('popstate', () => closeQuickSearch(false), true);
}

function setupSearchSuggest() {
  const input = $('searchInput');
  const panel = $('searchSuggest');
  if (!input || !panel) return;

  // 2026-11-25 站长拍板：输入框搬回 hero 后够长，完整提示常驻默认，不再聚焦才换文案。
  // HTML 里 placeholder 已写全，这里不再改它；下拉建议仍只在聚焦时展开。

  const resultsBlock = $('sgResultsBlock');
  const resultsBox = $('sgResults');
  const resultCount = $('sgResultCount');
  const viewAllBlock = $('sgViewAllBlock');
  const histBlock = $('sgHistBlock');
  const hotBlock = $('sgHotBlock');
  // 下拉里的「找找」分区（2026-12-08）：独立 DOM、独立请求、独立计数。
  const findBlock = $('sgFindBlock');
  const findList = $('sgFindList');
  const findNote = $('sgFindNote');
  const findCount = $('sgFindCount');
  const findActs = $('sgFindActs');
  const findWishBtn = $('sgFindWish');
  // 2026-12-14 站长：截图里搜「zm94」命中 1 件，找找区说「翻到的都已经在上面了」，
  // 但这一排只有「继续问找找 / 去许愿」，想说「搜不准」的人没处点（反馈入口原来只在字面零命中时才露）。
  // 复用列表标题旁那颗工厂（同一套预填文案 + 全局 data-fb 委托弹窗，不新建数据表），
  // 样式换成「去许愿」同款灰胶囊，跟这一排对齐。
  const findFbBtn = findActs ? searchFbBtn('', '', '搜不准？反馈') : null;
  if (findFbBtn && findActs) {
    findFbBtn.classList.remove('list-dym');
    findFbBtn.classList.add('sg-find-wish', 'sg-find-fb');
    findActs.appendChild(findFbBtn);
  }
  // 2026-12-16 站长：找找作品并进上面的「找到这些」列表后，这块独立标题不再显示，
  // findBlock 退为列表下方的「来源说明 + 动作」条。标题设了 display:flex，
  // 光加 hidden 盖不住，得用 inline display:none（不动线上那张巨大的 style.css）。
  const findHeadEl = findBlock && findBlock.querySelector('.sg-find-head');
  if (findHeadEl) findHeadEl.style.display = 'none';
  // 这颗按钮页面初始化时就建好，搜索词是后来才有的：每次找找区露出都刷新预填词，
  // 并跟字面零命中那颗 .sg-r-fb 互斥——同一屏两颗同样功能的链看起来像 bug。
  const syncFindFb = () => {
    if (!findFbBtn) return;
    // 2026-12-15：末尾那颗 sg-r-fb 改为「有结果也在」，所以这里不能再靠它判断隐藏——
    // 末尾常驻后，找找动作行那颗始终冗余，干脆常隐；反馈统一走列表最后一行。
    findFbBtn.hidden = true;
    findFbBtn.dataset.fbContent = searchFbContent(input.value.trim() || findKey);
  };
  // 2026-12-15 站长：下拉结果列表末尾的「搜索结果不准？反馈」，有命中也在、翻页后仍在最后一行。
  // sg-r-fb 类名沿用（面板 click 委托已认它做「收起下拉」），预填词每次刷新。
  const syncSgTailFb = (q) => {
    if (!resultsBlock) return;
    let fb = resultsBlock.querySelector('.sg-r-fb');
    if (!fb) {
      fb = searchTailFb(q, 'sg-r-fb');
      // 2026-12-15：必须挂在滚动区 #sgResults 外面、紧接其后——里面 max-height:330px
      // 会把它藏到要滚动才见，等于又「做到别的地方」。挂父块里就是固定可见的列表末尾。
      if (resultsBox && resultsBox.nextElementSibling) resultsBox.nextElementSibling.before(fb);
      else resultsBlock.appendChild(fb);
    }
    fb.dataset.fbContent = searchFbContent(q || '');
  };
  const askBlock = document.querySelector('.sg-ask');   // AI 块露出时把「说一句话」那行让出来，别重复引导
  let sugTimer = null, sugSeq = 0;
  // 找找这套自己一套序列：字面结果翻页/切词不影响它，补拉也不算新一轮。
  let findSeq = 0, findAbort = null, findDebounce = null, findPollTimer = null;
  let findKey = '', findVisible = false, findLast = null;
  // 2026-11-27：下拉里先给 8 条，滚到底再翻下一页（同一个 /api/works，排序口径不变）。
  // 切词 / 清空 / 关面板都让旧请求作废，避免慢响应把上一批结果塞回来。
  const SG_PAGE_SIZE = 8;
  let sgQuery = '', sgPage = 0, sgTotal = 0, sgMore = false, sgLoading = false, sgSeen = new Set();
  const resetSg = q => {
    sgQuery = q || ''; sgPage = 0; sgTotal = 0; sgMore = false; sgLoading = false; sgSeen = new Set();
  };
  const sgFoot = () => {
    let el = resultsBox && resultsBox.querySelector('.sg-r-foot');
    if (!el && resultsBox) {
      el = document.createElement('div');
      el.className = 'sg-r-foot';
      resultsBox.appendChild(el);
    }
    return el;
  };
  const clearSgFoot = () => {
    const el = resultsBox && resultsBox.querySelector('.sg-r-foot');
    if (el) el.remove();
  };

  // ---------- 专题 / 需求模糊匹配（2026-12-29）----------
  // 与 /api/works 并行的一趟轻量请求；结果缓存按词，切词/清空时用 navSeq 作废旧响应。
  // 行插在列表最前面，切词/翻页重画后按 navItems 重新挂回去，不进 sgSeen / sgTotal。
  let navSeq = 0, navItems = [], navQuery = '';
  const navCache = new Map();
  const syncSgResultCount = () => {
    if (!resultCount) return;
    const navN = navItems.length;
    const extra = navN ? ` · ${navN} 个专题/需求` : '';
    resultCount.textContent = sgTotal ? `共 ${sgTotal} 件${extra}` : (navN ? `${navN} 个专题/需求` : '');
  };
  const paintNav = () => {
    if (!resultsBox) return;
    resultsBox.querySelectorAll('.sg-nav-row').forEach(el => el.remove());
    if (!navItems.length) { syncSgResultCount(); return; }
    const frag = document.createDocumentFragment();
    navItems.forEach(it => frag.appendChild(navRow(it)));
    resultsBox.insertBefore(frag, resultsBox.firstChild);
    syncSgResultCount();
  };
  const resetNav = () => {
    navSeq++; navItems = []; navQuery = '';
    paintNav();
  };
  const fetchNav = async (q, seq) => {
    if (!resultsBox || !q || seq !== sugSeq) return;
    if (navCache.has(q)) {
      if (seq === sugSeq) { navItems = navCache.get(q); navQuery = q; paintNav(); }
      return;
    }
    try {
      const r = await fetch('/api/search/nav?q=' + encodeURIComponent(q), { cache: 'no-store' });
      if (!r.ok || seq !== sugSeq || panel.hidden) return;
      const d = await r.json();
      if (seq !== sugSeq || panel.hidden) return;
      const items = [
        ...((d && d.topics) || []).map(x => ({ ...x, kind: 'topic' })),
        ...((d && d.uses) || []).map(x => ({ ...x, kind: 'use' }))
      ];
      if (navCache.size > 60) navCache.delete(navCache.keys().next().value);
      navCache.set(q, items);
      navItems = items; navQuery = q;
      paintNav();
    } catch { /* 专题/需求挂了不影响作品结果 */ }
  };

  const chip = (word, hot, badge) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.kw = word;
    b.className = hot ? 'sg-hot' : '';
    if (badge) {
      // 热/新角标沿用原首页「大家在找」的配色（热红 / 新绿，底用 10%~14% 透明）；
      // 不用 .hh-badge：那条全局样式被主题化改成 17px 白字圆点，要 .hero-hot 里才上色，搬进下拉会看不清
      const i = document.createElement('i');
      i.style.cssText = 'display:inline-block;font-style:normal;font-size:9px;font-weight:600;line-height:1;'
        + 'padding:2px 3px;border-radius:4px;margin-right:4px;transform:translateY(-1px);';
      i.style.color = badge === '热' ? '#d8434f' : '#0d9463';
      i.style.background = badge === '热' ? 'rgba(216,67,79,.12)' : 'rgba(13,148,99,.14)';
      i.textContent = badge;
      b.appendChild(i);
      b.appendChild(document.createTextNode(word));
    } else {
      b.textContent = word;
    }
    return b;
  };

  // 2026-12-26 站长：热词不随机（服务端按搜索顺序给：热在前、新在后），并把「热门 / 最新」
  // 拆成两段各最多 2 行。胶囊宽随字数变，写死条数在不同屏宽下对不齐，所以渲染完按实际行高裁：
  // 超过第二行顶边的全隐藏（从第一个越界起后面都在更下面，一并收掉）。
  const clampTwoRows = box => {
    if (!box) return;
    const kids = Array.from(box.children);
    kids.forEach(k => { k.style.display = ''; });
    if (kids.length < 2) return;
    const firstTop = kids[0].offsetTop;
    const rowH = kids[0].offsetHeight;
    if (!rowH) return;   // 面板还不可见时量不到高度，先不裁，下次打开重画再量
    const cutFrom = firstTop + rowH * 2 + 8;   // 第三行顶边；gap 与 .sg-chips 的 8px 对齐
    let cut = false;
    kids.forEach(k => {
      if (cut || k.offsetTop >= cutFrom - 1) { cut = true; k.style.display = 'none'; }
    });
  };
  const paintHotGroup = (box, list, withBadge) => {
    if (!box) return;
    box.textContent = '';
    list.forEach(x => box.appendChild(typeof x === 'string' ? chip(x, true) : chip(x.w, true, withBadge ? x.badge : '')));
  };
  // 「在搜这些」：真实热词到货就分「热门（热）/ 最新（新）」两段摆；没到/拉失败先拿分类兜底，绝不空着
  const paintHot = () => {
    const hotBox = $('sgHot'), newBox = $('sgHotNewList');
    const hotSub = $('sgHotHot'), newSub = $('sgHotNew');
    if (!hotBox) return;
    if (sgHotWords && sgHotWords.length) {
      const hots = sgHotWords.filter(x => x.badge === '热');
      const news = sgHotWords.filter(x => x.badge !== '热');
      paintHotGroup(hotBox, hots, true);
      paintHotGroup(newBox, news, true);
      if (hotSub) hotSub.hidden = !hots.length;
      if (newSub) newSub.hidden = !news.length;
    } else {
      // 兜底分类词只进「热门」段；「最新」没数据就整段收起，不摆空标题
      paintHotGroup(hotBox, hotSearchWords(), false);
      paintHotGroup(newBox, [], true);
      if (hotSub) hotSub.hidden = false;
      if (newSub) newSub.hidden = true;
    }
    clampTwoRows(hotBox);
    clampTwoRows(newBox);
  };

  // 空框默认态：最近搜索 + 在搜这些（热词），不占位置给结果
  const render = () => {
    sugSeq++; resetSg('');   // 清空后，还没回来的旧搜索结果不能再冒出来
    cancelFind(); hideFind(); // 空框回到「最近搜索 / 在搜这些」，找找区也一并收干净
    const hist = readSearchHistory();
    if (histBlock) histBlock.hidden = !hist.length;
    if (hotBlock) hotBlock.hidden = false;
    if (resultsBlock) resultsBlock.hidden = true;
    if (resultsBox) resultsBox.textContent = '';
    if (resultCount) resultCount.textContent = '';
    resetNav();   // 空框不带专题/需求行
    if (viewAllBlock) viewAllBlock.hidden = true;
    const histBox = $('sgHist');
    if (histBox) {
      histBox.textContent = '';
      hist.forEach(w => histBox.appendChild(chip(w, false)));
    }
    paintHot();
    // 热词还没到：这次打开顺手拉，回来后如果用户还停在空框默认态就重画（打字/有结果时不打扰）
    if (!sgHotWords) loadSgHotWords(() => { if (!panel.hidden && !input.value.trim()) paintHot(); });
  };

  // 边打边搜：命中作品一行一件列在输入框下，点一下进详情。
  // 2026-11-26 站长：下方隔着「本周精选」，搜索结果根本看不见——不再靠下面那张列表。
  // 2026-12-16 站长：字面结果与「找找」结果并进同一张列表，每行带来源角标，
  // 别再分两个区块。src='find' 是 AI 找的（紫「AI找找」），否则是字面搜索（灰「搜索」）。
  // 两类行共用 .sg-result 外观，点击委托按 a.sg-result 统一处理，不写第二套。
  const resultRow = (w, src) => {
    const isAI = src === 'find';
    const a = document.createElement('a');
    a.className = 'sg-result' + (isAI ? ' sg-ai-row' : '');   // sg-ai-row 只做重画锚点，不带特殊外观
    a.href = '/w/' + encodeURIComponent(w.id);
    const name = w.titleName || w.title || '';
    const sub = [w.authorName || '', (w.categories && w.categories[0]) || ''].filter(Boolean).join(' · ');
    const thumb = w.thumb
      ? `<img class="sg-r-thumb" src="${escapeHtml(imgUrl(w.thumb, 400))}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.remove()" />`
      : `<span class="sg-r-thumb sg-r-thumb-empty">${escapeHtml((name || '·').slice(0, 1))}</span>`;
    // 角标颜色走主题变量（--tk96/--muted），深浅色都跟得住；AI 那颗复用现成的 .sg-find-badge。
    // 2026-12-29 站长：字面作品行标「作品搜索」，跟「AI找找 / 专题 / 需求」四类来源一眼分清。
    const badge = isAI
      ? '<span class="sg-find-badge">AI找找</span>'
      : '<span class="sg-src-badge" style="flex:none;padding:1px 6px;border-radius:999px;background:var(--tk96);color:var(--muted);font-size:10px;font-weight:600;letter-spacing:.02em;">作品搜索</span>';
    a.innerHTML = `${thumb}<span class="sg-r-body"><span class="sg-r-title">${escapeHtml(name)}</span>${sub ? `<span class="sg-r-sub">${escapeHtml(sub)}</span>` : ''}</span>${badge}<span class="sg-r-arrow" aria-hidden="true">›</span>`;
    return a;
  };

  // 2026-12-29 站长：模糊命中的专题 / 需求也进同一张下拉结果，各带来源角标，
  // 点一下直达 /topic/:slug（SPA）或 /use/:slug（独立 SSR 页）。不占「共 N 件作品」计数。
  const navRow = item => {
    const isTopic = item.kind === 'topic';
    const a = document.createElement('a');
    a.className = 'sg-result sg-nav-row';
    a.href = item.href;
    a.dataset.sgNav = isTopic ? 'topic' : 'use';
    const glyph = isTopic ? '专' : '需';
    const sub = isTopic
      ? (item.subtitle || '') + (item.count ? ` · ${item.count} 件` : '')
      : '按需求找作品';
    const badgeCls = 'sg-src-badge';
    const badgeStyle = 'flex:none;padding:1px 6px;border-radius:999px;background:var(--tk96);color:var(--primary);font-size:10px;font-weight:600;letter-spacing:.02em;';
    a.innerHTML = `<span class="sg-r-thumb sg-r-thumb-empty" style="color:var(--primary);font-weight:700;">${glyph}</span>`
      + `<span class="sg-r-body"><span class="sg-r-title">${escapeHtml(isTopic ? item.title : item.name)}</span>`
      + `${sub ? `<span class="sg-r-sub">${escapeHtml(sub)}</span>` : ''}</span>`
      + `<span class="${badgeCls}" style="${badgeStyle}">${isTopic ? '专题' : '需求'}</span>`
      + '<span class="sg-r-arrow" aria-hidden="true">›</span>';
    return a;
  };

  // ---------- 下拉里的「找找」（2026-12-08） ----------
  // 独立一块、独立请求、独立计数：字面走 /api/works?q=（AND + total/hasMore 分页），
  // 这块走 /api/find/suggest（整句翻成检索条件，OR 覆盖度，最多 5 件）。
  // 不并进「共 N 件」、不进「查看全部结果」——那按钮切到的是 /api/works 的完整列表，
  // 混进去点开就会凭空少几件。
  const FIND_SG_SHOW = 3;                 // 下拉里最多摆 3 件，剩下的留给「继续问找找」
  const FIND_SG_DEBOUNCE = 620;          // 比字面搜索的 240ms 长一截：等用户把话说完再翻
  const FIND_SG_POLL = [1500, 2600];     // 模型在后台暖缓存，隔一会儿自己补拉，不干等
  // 「意图句」判定：中文整句一般 6 字起步；带空格/标点多半是短语；口水词开头是典型问法。
  // 短关键词（「记账」）不自动发，等字面结果弱了再补，避免每敲一个字打一次接口。
  const isIntentLike = q => q.length >= 6 || /\s|[,，。？?！!、]/.test(q)
    || /(我想|想要|帮我|帮忙|能不能|可以|有没有|怎么|如何|做个|做一个|找一个|找一|用来|适合|推荐|制作|生成|转成|整理|需要|求个)/.test(q);

  const setFindNote = (text, cls) => {
    if (!findNote) return;
    findNote.className = 'sg-find-note' + (cls ? ' ' + cls : '');
    findNote.textContent = text || '';
  };
  // 骨架三行跟真实结果同高，加载时面板不忽高忽低（内容全是静态标签，不拼用户输入）
  const findSkeleton = () => Array.from({ length: FIND_SG_SHOW }, () =>
    '<div class="sg-find-sk"><span class="sg-find-sk-thumb"></span>'
    + '<span class="sg-find-sk-lines"><i></i><i></i></span></div>').join('');

  const cancelFind = () => {
    findSeq++;                                   // 作废旧请求：慢响应不许把上一句的结果塞回来
    if (findAbort) { try { findAbort.abort(); } catch (e) {} findAbort = null; }
    clearTimeout(findDebounce); clearTimeout(findPollTimer);
    findDebounce = findPollTimer = null;
  };
  // 2026-12-16 站长：找找结果并进 #sgResults 后，AI 行以 .sg-ai-row 为锚，
  // 切词/清空/报错时要把它们一并摘掉，别残留到下一轮冒充新结果。
  const clearAiRows = () => {
    if (resultsBox) resultsBox.querySelectorAll('.sg-ai-row').forEach(el => el.remove());
  };
  const hideFind = () => {
    findVisible = false; findLast = null; findKey = '';
    if (findBlock) findBlock.hidden = true;
    clearAiRows();
    if (findList) findList.textContent = '';
    if (findCount) findCount.textContent = '';
    setFindNote('');
    if (findActs) findActs.hidden = true;
    if (askBlock) askBlock.hidden = false;       // 这块收起时把原来的「说一句话」入口还回去
  };

  // 找找结果行：2026-12-16 起跟字面结果同用 resultRow(w, 'find')，只换来源角标，
  // 仍带 .sg-result / .sg-ai-row —— 点击委托按 a.sg-result 统一处理跳转/记历史，别写第二套。

  // 用 findLast 按当前 sgSeen 重画一遍。字面结果续页回来 sgSeen 会变，
  // 所以找找请求成功和字面首页回来都会调它，去重口径永远跟眼前这张列表一致。
  // 2026-12-16 站长：AI 结果不再单独占一块，去重后直接追加到 #sgResults 末尾，
  // 每行带「AI找找」角标，跟字面「搜索」行排在同一张列表里。
  const paintFind = () => {
    if (!findLast || !findVisible) return;
    const d = findLast;
    const all = (d && d.items) || [];
    const fresh = all.filter(w => w && w.id && !sgSeen.has(w.id)).slice(0, FIND_SG_SHOW);
    if (findList) findList.textContent = '';   // 结果回来了，清掉说明区里的加载骨架
    clearAiRows();   // 先摘掉上一批 AI 行，下面按最新去重结果重画，避免翻页/切词残留
    if (resultsBox) {
      // 插在「已经到底了 / 翻一翻」那行之前，AI 行永远是列表里的作品行，不跟页脚混在一起
      const foot = resultsBox.querySelector('.sg-r-foot');
      fresh.forEach(w => {
        const row = resultRow(w, 'find');
        if (foot) resultsBox.insertBefore(row, foot);
        else resultsBox.appendChild(row);
      });
    }
    if (findCount) findCount.textContent = fresh.length ? `${fresh.length} 件` : '';
    // 独立的「找找」标题块不再展示作品，只保留一句来源说明 + 动作出口，挂在列表下方
    if (findBlock) findBlock.hidden = false;
    if (findActs) findActs.hidden = false;
    syncFindFb();   // 动作行露出了：刷新反馈按钮的预填词，并跟字面零命中那颗互斥
    if (!fresh.length) {
      // 已经在上面了 → 别再给「去许愿」这种空手出口；真一件没有才给。
      if (findWishBtn) findWishBtn.hidden = !!all.length;
      setFindNote(all.length ? '找找翻到的都已经在上面列表里了' : '这句也没翻到正面对得上的', all.length ? '' : 'is-blunt');
      return;
    }
    if (findWishBtn) findWishBtn.hidden = false;
    // 数字用眼前真正摆出来的件数，不用服务端那句 reply 里的总数（那边最多 5 件，下拉只摆 3 件）
    const n = fresh.length;
    const note = d.solid
      ? (d.kwLabel ? `其中 ${n} 件由「找找」按「${d.kwLabel}」翻到 · 见上方「AI找找」角标` : `其中 ${n} 件由「找找」翻到 · 见上方「AI找找」角标`)
      : `另有 ${n} 件只是沾边 · 见上方「AI找找」角标`;
    setFindNote(note, d.solid ? '' : 'is-blunt');
  };

  const findError = (q, seq) => {
    if (seq !== findSeq) return;
    findLast = null;
    clearAiRows();   // 2026-12-16：报错时把上一批 AI 行也摘掉，别让旧结果挂在重试提示上
    if (findList) findList.textContent = '';
    if (findCount) findCount.textContent = '';
    setFindNote('');
    if (findActs) findActs.hidden = false;
    if (findWishBtn) findWishBtn.hidden = false;
    syncFindFb();   // 报错态也保留反馈出口（这颗按钮本就是给「找不准」的人用的）
    if (findNote) {
      findNote.classList.add('is-error');
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'sg-find-retry';
      b.dataset.sgFindRetry = '1';
      b.textContent = '没翻出来，点这里重试';
      findNote.appendChild(b);
    }
  };

  const fetchFind = async (q, seq, attempt) => {
    if (!findBlock || !q || seq !== findSeq) return;
    if (findAbort) { try { findAbort.abort(); } catch (e) {} }
    const ctrl = new AbortController();
    findAbort = ctrl;
    try {
      const r = await fetch('/api/find/suggest', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ q }), signal: ctrl.signal, cache: 'no-store'
      });
      if (seq !== findSeq) return;
      const d = await r.json();
      if (seq !== findSeq) return;
      if (!r.ok) { findError(q, seq); return; }
      if (d.pending && attempt < FIND_SG_POLL.length) {
        // 服务端在后台问模型、暖条件缓存：不干等 3.5s，隔一会儿自己补拉一次。
        setFindNote('找找还在翻这句话…', 'is-loading');
        if (findList) findList.innerHTML = findSkeleton();
        findPollTimer = setTimeout(() => fetchFind(q, seq, attempt + 1), FIND_SG_POLL[attempt]);
        return;
      }
      findLast = d;
      paintFind();
    } catch (e) {
      if (seq !== findSeq || (e && e.name === 'AbortError')) return;
      findError(q, seq);
    } finally {
      if (findAbort === ctrl) findAbort = null;
    }
  };

  const startFind = q => {
    if (!findBlock || !q || q.length < 2) return;
    cancelFind();
    const seq = ++findSeq;
    findKey = q;
    findVisible = true;
    findLast = null;
    findBlock.hidden = false;
    if (askBlock) askBlock.hidden = true;   // 结果已经带出来了，别再重复引导「说一句话」
    setFindNote('找找在翻这句话…', 'is-loading');
    if (findList) findList.innerHTML = findSkeleton();
    if (findCount) findCount.textContent = '';
    if (findActs) findActs.hidden = true;
    if (findWishBtn) findWishBtn.hidden = false;
    fetchFind(q, seq, 0);
  };

  // 拉一页：append=false 是新词（清空旧结果重画），append=true 是触底续页。
  // 与首页列表同一个接口、同一套搜索排序，别在这里另写一套打分。
  const requestPage = async (q, page, append, seq) => {
    if (!resultsBox || seq !== sugSeq || panel.hidden) return;
    sgLoading = true;
    let foot = sgFoot();
    if (foot) {
      foot.className = 'sg-r-foot sg-r-loading';
      foot.textContent = append ? '接着翻…' : '翻一翻…';
      if (append) resultsBox.scrollTop = resultsBox.scrollHeight; // 让加载提示露出来
    }
    try {
      const r = await fetch('/api/works?q=' + encodeURIComponent(q) + '&page=' + page + '&pageSize=' + SG_PAGE_SIZE, { cache: 'no-store' });
      const d = await r.json();
      if (seq !== sugSeq || panel.hidden) return;
      const items = (d && d.items) || [];
      sgTotal = (d && d.total) || 0;
      // 有命中才给「查看全部结果」：0 件时这按钮点了也是空列表，白占一行
      if (viewAllBlock) viewAllBlock.hidden = sgTotal <= 0;
      // 把件数写进按钮，明确「下拉只是预览、这颗是切到完整结果页」（英文由 i18n 正则翻）
      const viewAllLabel = $('sgViewAllLabel');
      if (viewAllLabel && sgTotal > 0) viewAllLabel.textContent = `查看全部 ${sgTotal} 件`;
      sgPage = page;
      sgMore = !!(d && d.hasMore) && items.length > 0;
      syncSgResultCount();
      // 短关键词本来不发找找；字面结果弱（0 件 / 概念词近似 / 只有一两件）时补一次。
      // 截图里「我想制作ppt」正是「共 2 件但都不对」这一档 —— 原有兜底全挂在零命中上，
      // 这种「假命中」反而最该让找找接手。findKey 防同一句重复发。
      // 2026-12-25：d.loose（长词切片兜底，如「互动短剧作品库」→ 只剩「短剧」片段命中）也算字面弱，
      // 让「找找」补一遍；否则片段兜底出十几件时找找完全不触发。
      if (!append && (sgTotal <= 2 || d.expanded || d.loose) && findKey !== q) startFind(q);
      clearSgFoot();
      if (!append) {
        resultsBox.textContent = '';
        sgSeen = new Set();
        if (!items.length) {
          const em = document.createElement('div');
          em.className = 'sg-r-empty';
          em.textContent = navItems.length ? '字面没对上，看看上面的专题 / 需求，或让「找找」帮你翻'
            : findVisible ? '字面没对上，看看下面找找翻到的'
              : '没找到，换个词试试，或让「找找」帮你翻';
          resultsBox.appendChild(em);
          paintNav();    // 零命中时把命中的专题 / 需求挂回列表顶部
          // 2026-12-15：零命中也在末尾留「搜不准」出口（有命中时同样有，见下方 syncSgTailFb）。
          syncSgTailFb(q);
          paintFind();   // sgSeen 刚清空，按新集合重画，别沿用上一批的去重结果
          return;
        }
      }
      let added = 0;
      items.forEach(w => {
        if (!w || !w.id || sgSeen.has(w.id)) return;
        sgSeen.add(w.id);
        resultsBox.appendChild(resultRow(w));
        added++;
      });
      // 2026-12-16：AI 行已并进本列表，首页/翻页后都要按最新 sgSeen 重画去重，
      // 并把 AI 行挪到新追加的字面行之后（paintFind 里插在页脚前）。
      paintFind();
      paintNav();
      if (!sgMore) {
        foot = sgFoot();
        if (foot) foot.textContent = sgTotal ? `已经到底了 · 共 ${sgTotal} 件` : '已经到底了';
        if (append) resultsBox.scrollTop = resultsBox.scrollHeight; // 让「到底了」也露出来
      } else if (resultsBox.scrollHeight <= resultsBox.clientHeight + 24) {
        // 面板还装得下就先补一页，否则用户看不到「滚到底」这个触发点
        await requestPage(q, page + 1, true, seq);
        return;
      }
      // 2026-12-15 站长：有命中结果也在列表最后一行收一颗「搜索结果不准？反馈」
      //（放在 foot 之后，保证真的是最后一行；翻页由递归层末尾再移一次）。
      syncSgTailFb(q);
    } catch {
      if (seq !== sugSeq || panel.hidden) return;
      clearSgFoot();
      if (!append) paintNav();
      foot = sgFoot();
      if (foot) {
        foot.className = 'sg-r-foot sg-r-error';
        foot.textContent = '';
        const retry = document.createElement('button');
        retry.type = 'button';
        retry.className = 'sg-r-retry';
        retry.dataset.sgRetry = String(page);
        retry.textContent = append ? '没加载出来，点这里接着翻' : '网络不太顺，点这里重试';
        foot.appendChild(retry);
      }
      // 报错态也留反馈出口：这颗本就是给「找不准」的人用的，别因为网络失败就没处说。
      syncSgTailFb(q);
    } finally {
      if (seq === sugSeq) sgLoading = false;
    }
  };

  // 触底翻页：监听结果列表自己的滚动条，不接管页面滚动
  if (resultsBox) {
    resultsBox.addEventListener('scroll', () => {
      if (!sgMore || sgLoading || panel.hidden) return;
      const remain = resultsBox.scrollHeight - resultsBox.scrollTop - resultsBox.clientHeight;
      if (remain <= 32) requestPage(sgQuery, sgPage + 1, true, sugSeq);
    }, { passive: true });
  }

  const fetchResults = q => {
    const seq = ++sugSeq;
    resetSg(q);
    if (!resultsBox) return;
    resultsBox.textContent = '';
    if (resultCount) resultCount.textContent = '';
    resetNav();   // 换词先收掉上一轮的专题/需求行，免得短暂挂在新词下面
    requestPage(q, 1, false, seq);
    fetchNav(q, seq);
  };

  const showResults = (q, immediate) => {
    clearTimeout(sugTimer);
    if (!resultsBlock) return;
    resultsBlock.hidden = false;
    if (viewAllBlock) viewAllBlock.hidden = true;   // 换词了，等新结果回来再决定要不要露出来
    if (histBlock) histBlock.hidden = true;
    if (hotBlock) hotBlock.hidden = true;
    if (immediate) fetchResults(q);
    else sugTimer = setTimeout(() => fetchResults(q), 240);
    // 找找：只有整句/意图句才自动翻。短关键词字面本来就准，OR 覆盖度反而给一堆泛结果，
    // 真需要时由 requestPage 在「字面结果弱（0 件 / expanded / ≤2 件）」时补一次。
    // 回车/点搜索/聚焦这些明确动作立刻翻，打字等 620ms 把话说完。
    if (q && q.length >= 2 && isIntentLike(q)) {
      if (immediate) startFind(q);
      else {
        // 防抖那 620ms 里先把上一句的结果收起来，别让旧结果挂在新词下面
        cancelFind();
        findLast = null; findVisible = false;
        if (findBlock) findBlock.hidden = true;
        findDebounce = setTimeout(() => startFind(q), FIND_SG_DEBOUNCE);
      }
    } else {
      cancelFind();
      hideFind();
    }
  };

  // immediate：聚焦时立刻出结果；打字时走 240ms 防抖，别一个字母一趟请求
  const open = immediate => {
    panel.hidden = false;
    const q = input.value.trim();
    if (q) showResults(q, !!immediate);
    else { clearTimeout(sugTimer); render(); }
  };
  const close = () => {
    panel.hidden = true;
    clearTimeout(sugTimer);
    cancelFind();   // 面板收了就把在途请求和补拉定时器停掉，别在后台偷偷打接口
    sgMore = false;   // 关掉后旧列表的 scroll 事件不再触发续页
  };

  // 手机端头部一行版：搜索框藏进放大镜，点开整条头部变成搜索覆盖层（页面内容不动），取消/再点收起
  // 这里不能从 input 往上找：桌面首页搜索框会被 syncSearchBoxPlacement 搬进 hero，
  // 而覆盖层的 search-open 始终挂在头部容器上，直接取头部容器才不会随搬家失效。
  const inner = document.querySelector('.header-inner');
  const mBtn = $('mSearchBtn');
  // 输入框里有词时覆盖层不自动收：手机端一旦收起，当前搜的词就被藏进放大镜，
  // 结果页看着搜着东西、输入框却是空的。所以点外面 / 回车 / 点词条 / Esc 都不收，
  // 收起的出口只留「取消」按钮（force）和清空文字（没词了点外面自然能收）。
  const collapseMobile = force => { if (inner && (force || !input.value.trim())) inner.classList.remove('search-open'); };
  if (inner && mBtn) {
    mBtn.addEventListener('click', () => {
      const show = !inner.classList.contains('search-open');
      inner.classList.toggle('search-open', show);
      if (show) input.focus();
      else { input.blur(); close(); }
    });
    // 手机端首页的常驻搜索胶囊：点了打开头部搜索覆盖层（跟放大镜同一个入口）
    const heroBtn = $('heroSearchBtn');
    if (heroBtn) heroBtn.addEventListener('click', () => {
      inner.classList.add('search-open');
      input.focus();
    });
    const cancel = $('searchCancel');
    if (cancel) cancel.addEventListener('click', () => {
      collapseMobile(true);  // 「取消」是带词时的唯一手动收起出口，强制收
      input.blur();
      close();
    });
    // 搜索覆盖层开着时，点它以外的地方收掉下拉、键盘，但不把这一下点透传给底下的卡片/按钮；
    // 输入框里有词时覆盖层保持展开（collapseMobile 里管），只有「取消」能带词收起
    const box = panel.closest('.search-box');
    document.addEventListener('click', e => {
      // 12-04 双保险：search-open 是手机覆盖层的开关，桌面（>640px）即使残留这个类
      // 也不该吞点击，否则从手机宽度切到桌面时同样会出现「整页点不动」。
      if (!inner.classList.contains('search-open') || !window.matchMedia('(max-width: 640px)').matches) return;
      if (box.contains(e.target) || mBtn.contains(e.target)) return;
      e.stopPropagation();
      collapseMobile();
      input.blur();
      close();
    }, true);
    // Esc 也能退出搜索覆盖层（顺便照顾平板横屏）；有词时不收，出口只留「取消」
    input.addEventListener('keydown', e => {
      if (e.key === 'Escape') { collapseMobile(); input.blur(); close(); }
    });
  }

  // 2026-11-28 站长：点「搜索」按钮只出下拉、不跳完整结果页（下面隔着「本周精选」看不见结果）。
  // 2026-11-30 站长再确认：回车也一样只出下拉，下边列表/筛选栏一律不动——中间隔着每日精选，
  // 下面变了用户根本不知道搜过。把 open 挂到输入框上给全局点击委托调用，避免那边重写一份下拉状态。
  input._sgOpen = open;
  // 2026-12-16 站长要求：点搜索图标也直接展开建议，不用再点一次输入框。
  const searchIcon = input.closest('.search-box')?.querySelector('.search-icon');
  if (searchIcon) searchIcon.addEventListener('click', e => { e.stopPropagation(); input.focus(); open(true); });
  input.addEventListener('focus', () => open(true));
  // 有词就边打边把结果列在框下；清空了回到「最近搜索 / 在搜这些」
  input.addEventListener('input', () => open(false));
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault();          // 别让浏览器顺手提交 form 或把页面滚走
      const q = input.value.trim();
      if (q) pushSearchHistory(q);
      open(true);                  // 2026-11-30：回车只把结果立刻列进下拉；不 close / 不 blur / 不收覆盖层，
                                   // 否则搜索反馈又跑到下方列表去了（手机端收覆盖层还会把下拉一起藏掉）
    }
  });

  // 2026-12-10 站长反馈：右键结果行会让输入框失焦，blur 里 150ms 后下拉就被收起，
  // 右键菜单虽然弹出来了，等点「在新标签页打开」时链接已经从页面上消失。
  // 右键按下时拦掉默认聚焦，输入框不失焦，菜单项才有稳定的链接目标。
  // 2026-12-12 站长反馈「点下拉里的作品完全没反应」，实测是同一个洞漏在左键上：
  // 左键按住超过 150ms（手慢一点、犹豫一下就会）时，blur 的定时器先把面板 close() 成
  // display:none，松手时那一行已经不在页面上，浏览器就不派发 click 了——点三次全打空。
  // 手快的人碰巧能点进去，所以这个 bug 一直没被抓到。左键同样拦掉默认聚焦即可根治：
  // 输入框不失焦，blur 不触发，行一直留在原地。选中热词/查看全部/找找出口一并覆盖。
  panel.addEventListener('mousedown', e => {
    if (e.target.closest('a.sg-result, button')) e.preventDefault();
  });

  panel.addEventListener('click', e => {
    // 2026-12-12：下拉里的「搜不准？反馈」。这里只收面板/覆盖层，不 preventDefault——
    // 真正的弹窗由 document 上的 [data-fb] 委托打开；两者顺序反了会「点了没反应」。
    // 2026-12-14：找找动作行那颗反馈按钮（.sg-find-fb）走同一条路，否则点了面板不收、像卡住。
    if (e.target.closest('.sg-r-fb, .sg-find-fb')) {
      close();
      collapseMobile(true);
      return;
    }
    const retry = e.target.closest('button[data-sg-retry]');
    if (retry) {
      e.preventDefault();
      const page = Math.max(1, parseInt(retry.dataset.sgRetry, 10) || 1);
      if (!sgLoading) requestPage(sgQuery, page, page > 1, sugSeq);
      return;
    }
    // 找找区底部两颗出口（2026-12-08）：继续追问走完整弹窗，没翻到就带原话去酒馆许愿。
    // 都先收下拉再跳，别让面板挂在下一个视图上面。
    if (e.target.closest('#sgFindMore')) {
      e.preventDefault();
      const q = input.value.trim();
      close(); collapseMobile(true);
      openFindBot(q);
      if (q.length >= 2) fbAsk(q);
      return;
    }
    if (e.target.closest('#sgFindWish')) {
      e.preventDefault();
      const q = input.value.trim();
      close(); collapseMobile(true);
      navigate('/bar?want=' + encodeURIComponent(q));
      return;
    }
    if (e.target.closest('button[data-sg-find-retry]')) {
      e.preventDefault();
      startFind(input.value.trim());
      return;
    }
    const result = e.target.closest('a.sg-result');
    if (result) {
      // 2026-12-10：Ctrl/Cmd/Shift/Alt + 点击本来就交给浏览器开新标签/窗口，
      // 原先一律 preventDefault 走 SPA，会把新标签吞成当前页跳转（实测还会双开）。
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
        pushSearchHistory(input.value);
        return;
      }
      e.preventDefault();
      const href = result.getAttribute('href');
      pushSearchHistory(input.value);
      close();
      collapseMobile();
      // /use/:slug 是独立 SSR 页（SPA 路由没接管，navigate 会掉回首页），走整页跳转；
      // /topic/:slug 和 /w/:id 照旧 SPA 切视图。
      if (href && href.startsWith('/use/')) location.href = href;
      else if (href) navigate(href);
      return;
    }
    const btn = e.target.closest('button[data-kw]');
    if (!btn) return;
    // 2026-11-30：下拉里的热词/历史词也只换个词重列结果，面板保持开着；
    // 原先 close + applySearch 会换掉下方列表，等于把用户刚点开的下拉关掉了。
    e.preventDefault();
    showKeywordInSuggest(btn.dataset.kw);
  });

  // 2026-11-30 站长：这里只清历史词条时，下方列表还停在搜索结果，看着像没清干净。
  // 顺手把当前搜索词一起撤掉（clearCurrentSearch 自己会判重，没在搜索时只清历史）。
  const clearBtn = $('sgClearHist');
  if (clearBtn) clearBtn.onclick = () => {
    writeSearchHistory([]);
    render();
    clearCurrentSearch({ toast: true });
  };

  // 列表标题旁的出口：结果页直接点一下回到全部作品，不用再滚回 hero 改输入框
  const listClearBtn = $('listClearSearch');
  if (listClearBtn) listClearBtn.addEventListener('click', () => clearCurrentSearch());
  syncSearchClearBtn();   // 带 ?q= 直进时首屏就要露出，别等列表接口回来

  // 2026-11-30：明确「我要看完整列表」时才走 applySearch。只收下拉不够——
  // 下方隔着「本周精选」，不滚过去用户又会以为点了没反应（这正是今天的反馈）。
  const viewAllBtn = $('sgViewAllBtn');
  if (viewAllBtn) viewAllBtn.addEventListener('click', () => {
    const q = input.value.trim();
    if (!q) return;
    pushSearchHistory(q);
    close();
    collapseMobile(true);   // 换了视图，手机端覆盖层也收掉
    applySearch(q);
    // 从别的路由过来时首页还在渲染，等 #worksHead 出现再滚，最多等几轮
    let tries = 0;
    const goList = () => {
      if ($('worksHead')) scrollWanderToTop();
      else if (++tries < 10) setTimeout(goList, 80);
    };
    setTimeout(goList, 60);
  });

  // 「你是不是想搜」的点击：换成提示里的中文词重搜（等价于用户自己改输入框再回车）
  const dym = $('searchDidYouMean');
  if (dym) dym.addEventListener('click', () => {
    const kw = dym.dataset.kw || '';
    if (kw) applySearch(kw);
  });

  // 点面板外关闭；失焦留 150ms，否则点击词条会先被 blur 抢走
  // （手机端收起搜索覆盖层由上面捕获阶段的处理器负责：覆盖层开着时它会 stopPropagation，
  //   根本走不到这里，所以这里不用管覆盖层）
  // 2026-11-30：「搜索」按钮在下面那条委托里负责开面板，这里不能同一次点击又关掉——
  // 之前点一下面板闪一下就没了，用户只能再按回车，下方列表就被完整搜索换掉了。
  document.addEventListener('click', e => {
    if (!panel.hidden && !panel.contains(e.target) && e.target !== input && !e.target.closest('#heroSearchGo')) close();
  });
  input.addEventListener('blur', () => {
    // 离开输入框视为一次搜索完成：把当前关键词记进历史（点结果、点空白都算）
    if (input.value.trim()) pushSearchHistory(input.value);
    setTimeout(() => { if (document.activeElement !== input) close(); }, 150);
  });
  window.addEventListener('hashchange', close);
  // 2026-12-17：热词预热——首页初始化就拉一次，首次点开搜索框时 22 枚 热/新 词基本已在手，
  // 不用先闪一下分类兜底再换（接口失败时 render 里还会按 15s 冷却重试）；
  // 非首页（/w/ 详情直出时 ensureInteractiveSetups 会跑到这里）等空闲再预热，别跟详情评论抢连接，
  // 用户真点开搜索框时 render 里也会即时补拉。
  if (zmPath() === '/') loadSgHotWords();
  else if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(() => loadSgHotWords(), { timeout: 3000 });
  else setTimeout(loadSgHotWords, 1500);
}

// ---------- 找找：用一句话找作品 ----------
// 搜索框只认字面命中（搜「录音」找不到「语音转文字」），这一层把整句描述交给 /api/find：
// 服务端把话翻成检索条件，再从真实作品里本地检索。前端不参与筛选——两处各写一套打分，
// 早晚会跟搜索框不一致。
const FIND_FALLBACK_CHIPS = ['效率工具', '小程序', '开源'];
// 首屏示例（2026-11-20）：跟小程序 pages/find 的 SAMPLES 保持同一组三句。
// 都是具体场景——「找工具」这种抽象话跟上面的搜索框没区别，看不出这是「说人话找作品」。
const FIND_SAMPLES = ['想把录音转成文字', '整理电脑里的重复文件', '手机上记账'];
// 2026-11-22 站长要求：上面三句下面再加一组企业产品场景；当晚又补了「办公效率」「ai生成短剧」。
// 11-25 这组也同步到了小程序 pages/find 的 PRODUCT_SAMPLES，改词两边一起改。
// 走的是同一个 /api/find，不另开入口；分别落 AI 办公、AI 短剧、学术写作，
// 都是站里真有的关键词，点了就能翻出东西，不是摆着好看的例句。
const FIND_PRODUCT_SAMPLES = ['AI办公提效', '办公效率', 'AI短剧制作', 'ai生成短剧', '论文降AI率'];
const findBotState = { open: false, busy: false };

function fbLog() { return $('fbLog'); }

function fbScrollEnd() {
  const el = fbLog();
  if (el) el.scrollTop = el.scrollHeight;
}

function fbMsg(cls, text) {
  const box = fbLog();
  if (!box) return null;
  const div = document.createElement('div');
  div.className = 'fb-msg ' + cls;
  div.textContent = text;
  box.appendChild(div);
  fbScrollEnd();
  return div;
}

// 空手进来先给几组能直接点的话（前三句小程序同款，后面是企业产品场景）。点一下就等于替他问一次，不是装饰性
// placeholder——不写清这个，新访客会把弹窗当成另一个关键词搜索框。
function fbIntro() {
  const box = fbLog();
  if (!box) return;
  const card = document.createElement('div');
  card.className = 'fb-intro';
  const title = document.createElement('div');
  title.className = 'fb-intro-t';
  title.textContent = '试试这样说';
  card.appendChild(title);
  [FIND_SAMPLES, FIND_PRODUCT_SAMPLES].forEach(group => {
    const chips = document.createElement('div');
    chips.className = 'fb-chips fb-intro-chips';
    group.forEach(w => {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.fbKw = w;
      b.textContent = w;
      chips.appendChild(b);
    });
    card.appendChild(chips);
  });
  const note = document.createElement('div');
  note.className = 'fb-intro-note';
  // 2026-12-16：把技术流程说成用户能感知的好处，同时明确结果来自站内真实作品。
  note.textContent = 'AI 会理解你的需求，再从站内真实作品里逐一筛选。';
  card.appendChild(note);
  box.appendChild(card);
  fbScrollEnd();
}

function openFindBot(prefill) {
  const box = $('findBot');
  if (!box || findBotState.open) return;
  findBotState.open = true;
  box.hidden = false;
  lockScroll();
  // 手机端：从头部搜索覆盖层进来，先把覆盖层收掉，别两层叠在一起
  const inner = document.querySelector('.header-inner');
  if (inner && inner.classList.contains('search-open')) inner.classList.remove('search-open');
  const panel = $('searchSuggest');
  if (panel) panel.hidden = true;
  if (!fbLog().children.length) fbIntro();
  const inp = $('fbInput');
  if (inp) { inp.value = prefill || ''; setTimeout(() => inp.focus(), 30); }
}

function closeFindBot() {
  const box = $('findBot');
  if (!box || !findBotState.open) return;
  findBotState.open = false;
  box.hidden = true;
  unlockScroll();
}

function fbChips(words) {
  const box = fbLog();
  if (!box || !words || !words.length) return;
  const row = document.createElement('div');
  row.className = 'fb-chips';
  words.forEach(w => {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.fbKw = w;
    b.textContent = w;
    row.appendChild(b);
  });
  box.appendChild(row);
  fbScrollEnd();
}

function fbRenderItems(items, askQ) {
  const box = fbLog();
  if (!box) return;
  // 找找结果点开要能被作者看板的「搜索词带来浏览」归因：详情 view 的来源靠点开前 URL 里的
  // ?q= 判定（behaviorSource）。这里把这次问的整句话挂到链接上，点开时 trackWorkView 上报的
  // path 就带 q=，与 logFind 补记的 a=search(q=整句,f=find) 串起来（2026-12-16）。
  // 只影响这条详情页 URL 的 query，不改展示、不影响 openWork 的 id 解析（它只取 pathname）。
  const qp = askQ ? '?q=' + encodeURIComponent(askQ) : '';
  const wrap = document.createElement('div');
  wrap.className = 'fb-items';
  // 2026-11-14 晚 站长改口径：图片带上也行。缩略图 46px 挂回左侧；挂不出来的（没图/加载失败）
  // 用首字占位补齐，保证每行同高、也不会剩破图图标（img onerror 直接移除，露出底色块）。
  wrap.innerHTML = items.map(it => {
    // title 是「名字 + 一句话」拼起来的老字段，两行都放它就会出现同一句话写两遍
    const name = it.titleName || it.title || '';
    const desc = it.titleTag || it.cardDesc || '';
    const meta = (it.categories && it.categories[0]) || (it.types && it.types[0]) || '';
    const thumb = it.thumb
      ? `<img class="fb-it-thumb" src="${escapeHtml(imgUrl(it.thumb, 400))}" alt="${escapeHtml(name)}" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.remove()" />`
      : `<span class="fb-it-thumb fb-it-thumb-empty">${escapeHtml((name || '·').slice(0, 1))}</span>`;
    return `<a class="fb-item" href="/w/${encodeURIComponent(it.id)}${qp}">
      ${thumb}
      <span class="fb-it-body">
        <span class="fb-it-t">${escapeHtml(name)}</span>
        ${desc ? `<span class="fb-it-d">${escapeHtml(desc)}</span>` : ''}
      </span>
      <span class="fb-it-meta">${escapeHtml(meta)}</span>
    </a>`;
  }).join('');
  box.appendChild(wrap);
  fbScrollEnd();
}

// 没真对上时给一条出口：把这句话原话带进酒馆的想法框（/bar?want=…）。
// 不许它自己编一件作品出来，那就别让人白问一趟——到了酒馆他改两个字就能发出去等认领。
function fbWishAct(q) {
  const box = fbLog();
  if (!box) return;
  const row = document.createElement('div');
  row.className = 'fb-acts';
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'fb-wish-btn';
  b.dataset.fbWish = q;   // dataset 直接赋字符串，不经过 HTML 解析，原话里有引号也不会破
  b.innerHTML = ic('wish', 15) + '<span>去酒馆许个愿，等作者认领</span>';
  row.appendChild(b);
  box.appendChild(row);
  fbScrollEnd();
}

async function fbAsk(text) {
  const q = String(text || '').trim().slice(0, 100);
  if (!q || findBotState.busy) return;
  // 2026-11-22 站长改口：示例卡片常驻，真问起来也别把上面的例子删掉；新消息追加在它后面。
  const inp = $('fbInput');
  const btn = $('fbSend');
  if (inp) inp.value = '';
  fbMsg('me', q);
  findBotState.busy = true;
  if (btn) btn.disabled = true;
  const thinking = fbMsg('tip', '翻一翻…');
  try {
    const r = await fetch('/api/find', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // 带本机 vid：服务端 logFind 靠它认人，把这句提问记进行为流水做「搜索→点开」归因（2026-12-16）
      body: JSON.stringify({ q, vid: visitorId() })
    });
    const d = await r.json();
    if (thinking) thinking.remove();
    if (!r.ok) { fbMsg('bot', d.error || '找找这会儿不在，先用上面的搜索框试试'); return; }
    // Umami 找找提问（2026-12-18）：服务端行为流水只记 vid 与后续点击，没有提问词和命中数
    trackUmami('findbot_ask', {
      q: q.slice(0, 60),
      hits: Array.isArray(d.items) ? d.items.length : 0,
      empty: d.empty ? 1 : 0,
      solid: d.solid ? 1 : 0
    });
    fbMsg('bot', d.reply || '');
    if (d.items && d.items.length) fbRenderItems(d.items, d.q);
    const chips = d.chips && d.chips.length ? d.chips : (d.empty ? FIND_FALLBACK_CHIPS : []);
    fbChips(chips);
    if (!d.solid) fbWishAct(q);
  } catch {
    if (thinking) thinking.remove();
    fbMsg('bot', '网络不太顺，再说一次试试');
  } finally {
    findBotState.busy = false;
    if (btn) btn.disabled = false;
    if (findBotState.open && inp) inp.focus();
  }
}

function setupFindBot() {
  const box = $('findBot');
  if (!box) return;
  box.querySelectorAll('[data-fb-close]').forEach(el => el.addEventListener('click', closeFindBot));
  const form = $('fbForm');
  if (form) form.addEventListener('submit', e => {
    e.preventDefault();
    fbAsk($('fbInput').value);
  });
  const log = fbLog();
  if (log) log.addEventListener('click', e => {
    const chip = e.target.closest('[data-fb-kw]');
    if (chip) { fbAsk(chip.dataset.fbKw); return; }
    const wish = e.target.closest('[data-fb-wish]');
    if (wish) {
      const w = wish.dataset.fbWish || '';
      closeFindBot();
      navigate('/bar?want=' + encodeURIComponent(w));
      return;
    }
    const item = e.target.closest('a.fb-item');
    if (!item) return;
    e.preventDefault();
    const href = item.getAttribute('href');
    closeFindBot();
    if (href) navigate(href);
  });
  // 入口（搜索下拉底部 #sgAsk / 首页 hero #heroFindBtn）不在这里绑：
  // 已改成脚本加载时就挂上的 document 事件委托（见下方「找找入口委托」）。
  // 原因：曾有环境里下拉能展开、点「找找」却没反应——setupHeader 是一条直线，
  // 中途任何一段抛错，排在后面的绑定全部连坐失灵。入口改委托后，前面报错也连坐不到它。
  document.addEventListener('keydown', e => {
    if (!findBotState.open || e.key !== 'Escape') return;
    e.stopPropagation();
    closeFindBot();
  }, true);
}

// 找找入口委托（2026-11-15）：脚本加载到这就挂上，不等 setupHeader / 路由。
// openFindBot 有 open 幂等闸、fbAsk 有 busy 闸，就算别处也绑过一份也不会重复开/重复问。
document.addEventListener('click', e => {
  // hero 搜索组合条里的「搜索」按钮（2026-11-28 站长改）：只展开下拉建议、不跳完整结果页。
  // 输入本来就是防抖自动搜，这颗按钮给习惯点一下的人一个明确动作——把结果列在框下就行，
  // 下方隔着「本周精选」，跳到完整结果页反而看不见刚搜的东西。
  // 2026-11-30：回车、点热词/历史词都只开下拉（见 keydown / showKeywordInSuggest）；
  // 只有点下拉里的「查看全部结果」才 applySearch 并滚到下方列表。
  if (e.target.closest('#heroSearchGo')) {
    const inp = $('searchInput');
    const v = inp ? inp.value.trim() : '';
    if (v) pushSearchHistory(v);
    if (inp) {
      if (typeof inp._sgOpen === 'function') inp._sgOpen(true);   // 有词立刻出结果，无词出历史/热搜
      else { const sug = $('searchSuggest'); if (sug) sug.hidden = false; }
      inp.focus();   // 保持聚焦，别让手机端覆盖层/下拉被收起
    }
    return;
  }
  // 2026-12-17 站长定：右栏「搜工具」按钮 → 复用 `/` 快捷搜索弹层（同一个 #searchInput），不另做一套搜索。
  if (e.target.closest('[data-home-quick]')) {
    if (typeof closeFindBot === 'function' && findBotState && findBotState.open) closeFindBot();
    openQuickSearch();
    return;
  }
  if (e.target.closest('#sgAsk') || e.target.closest('#heroFindGo') || e.target.closest('[data-home-find]')) {
    // 2026-12-16 站长定：搜索框内 AI 按钮也要先收起快捷搜索层，避免两个搜索界面叠在一起。
    if (e.target.closest('.search-ai-btn')) closeQuickSearch(false);
    const seed = ($('searchInput') && $('searchInput').value.trim()) || '';
    openFindBot(seed);
    if (seed.length >= 2) fbAsk(seed);
    return;
  }
  if (e.target.closest('#heroFindBtn')) openFindBot('');
});

// 老访客首屏收缩（2026-12-16 站长）：点 H1 旁的「展开介绍」恢复完整首屏，并记住不再收
// （localStorage.dm_hero_full=1，index.html 头部内联脚本认它）。委托挂在 document 上，
// 05-pages.js 的 ensureHomeH1 重建 H1 时补出来的按钮也照样能点。
document.addEventListener('click', e => {
  if (!e.target.closest('#heroExpandBtn')) return;
  try { localStorage.setItem('dm_hero_full', '1'); } catch (err) { /* 隐私模式存不了，本次会话内照样展开 */ }
  document.documentElement.classList.remove('returning');
});

// 收起介绍（与上面展开对称）：点 H1 旁的「收起介绍」重新收起首屏，并清掉 dm_hero_full，
// 下次访问按老访客口径保持收起（index.html 内联脚本见 dm_seen + dm_hero_full 判定）。
document.addEventListener('click', e => {
  if (!e.target.closest('#heroCollapseBtn')) return;
  try { localStorage.removeItem('dm_hero_full'); } catch (err) { /* 隐私模式存不了，本次会话内照样收起 */ }
  document.documentElement.classList.add('returning');
});

// 酒馆图文帖的缩略图：捕获阶段截住，点图只放大，不要连带打开帖子详情
document.addEventListener('click', e => {
  const z = e.target.closest('[data-bar-img]');
  if (!z) return;
  e.preventDefault();
  e.stopPropagation();
  openImgZoom(z.getAttribute('data-bar-img') || '');
}, true);

function setupHeader() {
  // 首页 hero 的三个动作词：提交作品开投稿弹窗（跟右上角「＋ 提交作品」同一个入口）；
  // 投递灵感是 /bar、星梦榜是 /rank，都是带 data-nav 的普通链接不用绑；
  // 点亮灯火未登录先拉登录，已登录提示去作品卡片送灯火（别跳榜，主行动是送灯火）
  const heroSubmit = $('heroSubmitLink');
  if (heroSubmit) heroSubmit.onclick = () => $('openUpload').click();
  const heroLight = $('heroLightLink');
  if (heroLight) heroLight.onclick = () => {
    if (state.user) showToast('去作品卡片送出一盏灯火，为喜欢的创作者加油吧');
    else openAuth('login');
  };

  // 头部各段初始化互相独立：一段报错只废它自己，不连坐后面的绑定
  // （找找入口已另行委托，见上方「找找入口委托」，这里挂的只是弹层内部的关闭/发送等）
  // 2026-11-26：输入即搜改在下拉里出结果（setupSearchSuggest 边打边拉 /api/works?q=），
  // 下方「本周精选 + 列表」不再跟着每个字重排——隔着精选根本看不见刚搜的东西。
  // 回车 / 点「搜索」按钮都只展开下拉，下方列表不跟着换（2026-11-30 站长确认）。
  [setupSearchSuggest, setupHeroHot, setupFindBot].forEach(fn => {
    try { fn(); } catch (err) { console.error('[setupHeader] ' + fn.name, err); }
  });

  // PC：最新 / 最热 排序切换（H5 由筛选栏的「最新」tab 承担，这个按钮在 H5 上不显示）
  // 点一下就把排序记在本机：下次打开首页还是这个排序，不用每次重新点
  document.querySelectorAll('#sortToggle .st-btn').forEach(btn => {
    btn.onclick = () => {
      state.sort = btn.dataset.sort;
      saveSort(state.sort);
      syncSortToggle();
      // Umami 排序偏好（2026-12-18）：PC 首页「随便逛逛 / 最新 / 最热」按钮
      trackUmami('home_sort_click', { sort: state.sort, source: 'pc_toggle' });
      if (zmPath() !== '/') navigate('/'); else loadWorks();
    };
  });

  // 「记住我的选择」开关：PC 筛选行右端 + H5 筛选栏下方两处共用同一状态。
  // 用 onclick 赋值，setupHeader 重跑也不会重复绑。
  document.querySelectorAll('[data-remember-filters]').forEach(el => {
    el.onchange = () => setRememberFilters(el.checked);
  });
  syncRememberToggle();

  // 「收藏 / 喜欢」入口（2026-11-14）：头像下拉的两颗已撤，现在走「我的」tiles 和作者主页的
  // 「收藏 / 喜欢」tab（独立页 /favs、/likes 保留，入口函数见 toggleFavorites / toggleLiked）

  // 造梦酒馆：回首页并平滑滚到造梦酒馆区块，短暂高亮提示位置
  // 展示方式切换：卡片网格 / 一行一个的列表（选择存 localStorage）
  document.querySelectorAll('#viewToggle .vt-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.view === state.view);
    btn.onclick = () => {
      if (state.view === btn.dataset.view) return;
      state.view = btn.dataset.view;
      localStorage.setItem('dm_view', state.view);
      // Umami 展示偏好（2026-12-18）：卡片/列表视图与每行 4/5/6 列
      trackUmami('view_change', { kind: 'layout', value: state.view });
      document.querySelectorAll('#viewToggle .vt-btn').forEach(b =>
        b.classList.toggle('active', b === btn));
      syncColsToggle();   // 列数开关只在卡片视图出现（2026-11-18 站长）
      loadWorks();
    };
  });

  // 每行显示 3 / 4 个（2026-12-19 改档；选择存 localStorage；列数变了页大小也变，要按新页大小从头拉，
  // 否则已加载的分页偏移会重复或漏项）
  applyGalleryCols();
  syncColsToggle();
  document.querySelectorAll('#colsToggle .ct-btn').forEach(btn => {
    btn.onclick = () => {
      const n = Number(btn.dataset.cols);
      if (n === state.cols) return;
      state.cols = n;
      localStorage.setItem('dm_cols', String(n));
      trackUmami('view_change', { kind: 'cols', value: n });
      applyGalleryCols();
      syncColsToggle();
      if (zmPath() === '/') loadWorks();
    };
  });

  // 窗口跨断点时实际列数会变（桌面 4/5 列 ↔ 平板 3 列 ↔ 手机 2 列），页大小跟着变，
  // 同样需要重载首页；只比较列数，滚动时地址栏伸缩引起的 resize 不会误触发。
  // 跨 1500 / 1260 断点还要重挂装列数类、重排开关（6 列可能变得可选 / 不可选），
  // 所以先同步列数类（网格模板跟着变），再量真实列数。容器宽度自 2026-11-16 起固定，
  // 不再随列数变，量到的列数只跟视口和模板有关。
  let lastCols = galleryCols(), resizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      applyGalleryCols();
      syncColsToggle();
      const now = galleryCols();
      if (now === lastCols) return;
      lastCols = now;
      if (zmPath() === '/') loadWorks();
    }, 250);
  });

  // 随便逛逛模式：加载更多 = 再取一批（pool 换新面孔 / random 翻下一页），不走 /api/works 分页
  bindWanderClicks();
  // 「加载下一页」入口（2026-11-19 起只由用户亲手点击触发）。
  // autoMoreBusy 防重入：连点两下时第二下直接落空，别把同一页拉两遍。
  // 随便逛逛另有 wanderBusy 闸（翻到底的收尾逻辑在它内部），这里再套一层不冲突。
  let autoMoreBusy = false;
  const loadNextPage = async () => {
    if (autoMoreBusy || !state.hasMore) return;
    autoMoreBusy = true;
    try {
      if (state.sort === 'wander' && !state.q) {
        if (wanderMode === 'random') wanderPage += 1;   // 随机翻翻按页发牌，别忘了推进页码
        await loadWanderIntoGallery(false, true);
      } else { state.page += 1; await loadWorks(false); }
    } finally { autoMoreBusy = false; }
  };
  $('loadMore').onclick = loadNextPage;
  // 2026-11-19 站长决定：默认不再「滚到底自动续页」。
  // 原来这里挂了个 IntersectionObserver（提前 500px 触发），滑到按钮附近就自动拉下一页，
  // 列表于是无限往下长 —— 首页默认排序还是「随便逛逛」，服务端按页洗牌发牌、翻到头会续新批次，
  // 等于永远没有尽头：列表末尾那条 home-bottom 广告位和整条页脚（友链 / 编年史 / RSS / 小程序入口）
  // 谁也看不到。改成「一页到底 + 用户亲手点『加载更多』」。
  // 2026-12-22：按站长新要求，右侧加「下拉自动加载」开关（默认关，opt-in）：
  // 用户主动开才恢复自动续页，默认行为与底部广告/页脚曝光不受影响；分段露出 stagedReveal 期间不抢跑。
  const homeAutoBtn = $('homeAutoMoreBtn');
  zmBindAutoMore(homeAutoBtn);
  const syncHomeAutoBtn = () => {
    // 2026-12-23 修：只由「还有没有下一批」决定显隐。分批露出期间 loadMore 会临时收起，
    // 不能连坐把开关藏掉，否则切到列表/无图模式后开关直接消失，看着像坏了。
    // 数据还没回来（列表空）时先亮着，别在首屏预唤醒时先藏了它。
    if (!homeAutoBtn) return;
    const g = $('gallery');
    const hasList = !!g && !!g.querySelector('.card, .work-row');
    homeAutoBtn.style.display = (state.hasMore || !hasList) ? '' : 'none';
  };
  syncHomeAutoBtn();
  if (window.MutationObserver && $('loadMore')) {
    new MutationObserver(syncHomeAutoBtn).observe($('loadMore'), { attributes: true, attributeFilter: ['style'] });
  }
  let homeAutoMoreTick = 0;
  let homeAutoMoreTimer = 0;
  let homeAutoMoreRetryUntil = 0;
  const scheduleHomeAutoMoreCheck = (delay = 0) => {
    clearTimeout(homeAutoMoreTimer);
    homeAutoMoreTimer = setTimeout(checkHomeAutoMore, delay);
  };
  // 不能只监听 scroll：滚到底时若正好有一次后台推荐刷新在飞，loadWanderIntoGallery
  // 会被 wanderBusy 闸挡掉；刷新结束后浏览器未必再派发 scroll，开关就会「偶尔失效」。
  // 因此被占用时短暂补查，请求结束后再按当前真实位置判断一次（仍须在底部才续页）。
  function checkHomeAutoMore() {
    if (!zmAutoMoreOn() || zmPath() !== '/') return;
    if (autoMoreBusy || !state.hasMore) return;
    if (state.sort === 'wander' && !state.q && typeof wanderBusy !== 'undefined' && wanderBusy) {
      homeAutoMoreRetryUntil = Date.now() + 15000;
      scheduleHomeAutoMoreCheck(120);
      return;
    }
    const lm = $('loadMore');
    if (!lm) return;
    if (stagedReveal && lm.style.display === 'none' && zmNearBottom(420)) {
      try { stagedRevealTick(true); } catch { return; }
    }
    if (lm.style.display === 'none') return;
    const now = Date.now();
    if (now - homeAutoMoreTick < 700 || !zmNearBottom(240)) return;
    homeAutoMoreTick = now;
    homeAutoMoreRetryUntil = now + 15000;
    loadNextPage();
  }
  window.addEventListener('scroll', () => {
    if (zmAutoMoreOn() && zmPath() === '/') checkHomeAutoMore();
  }, { passive: true });
  window.addEventListener('resize', () => {
    if (zmAutoMoreOn() && zmPath() === '/') scheduleHomeAutoMoreCheck();
  }, { passive: true });
  window.addEventListener('pageshow', () => {
    if (zmAutoMoreOn() && zmPath() === '/') scheduleHomeAutoMoreCheck(300);
  });

  // 2026-12-23：在底部点开「下拉自动加载」开关时立即续页（用户已经滚到底，不必再滚一下才生效）
  document.addEventListener('zm-auto-more-change', e => {
    if (!e.detail || !e.detail.on || zmPath() !== '/') return;
    scheduleHomeAutoMoreCheck();
  });

  // 榜单四个下拉（形态/周期/排序/分类）共用一套开合逻辑；数量下拉 2026-12-23 撤掉，改下拉续页
  [['rankTypeBtn', 'rankTypeDD', 'rankTypePanel', 'type'],
   ['rankPeriodBtn', 'rankPeriodDD', 'rankPeriodPanel', 'period'],
   ['rankByBtn', 'rankByDD', 'rankByPanel', 'by'],
   ['rankCatBtn', 'rankCatDD', 'rankCatPanel', 'cat']].forEach(([btnId, ddId, panelId, attr]) => {
    // 2026-12-22 切榜提速：鼠标移到「周期 / 排序」胶囊、按下或打开下拉时，按当前其它条件预取其它选项，
    // 点下去直接命中缓存 / 等在飞请求（实现见 06-author-rank.js 的 prefetchRankPeriodsAround / prefetchRankBysAround）。
    const prefetchOpts = attr === 'period' || attr === 'by';
    const kick = () => {
      if (!prefetchOpts) return;
      try {
        if (attr === 'period') prefetchRankPeriodsAround(); else prefetchRankBysAround();
      } catch { /* 预取失败不影响正常点选 */ }
    };
    $(btnId).addEventListener('click', e => {
      e.stopPropagation();
      const dd = $(ddId);
      const wasOpen = dd.classList.contains('open');
      closeAllDD();
      if (!wasOpen) {
        dd.classList.add('open');
        kick();   // 悬停没触发（键盘/触屏）时，打开面板兜底预取
      }
    });
    if (prefetchOpts) {
      [btnId, ddId].forEach(id => {
        const el = $(id);
        if (!el) return;
        el.addEventListener('pointerenter', kick);
        el.addEventListener('pointerover', kick);   // 冒泡兜底：鼠标划过子节点也能触发（pointerenter 偶有不触发）
        el.addEventListener('pointerdown', kick);
      });
    }
    $(panelId).addEventListener('click', e => {
      const t = e.target.closest('.dd-opt');
      if (!t || !t.dataset[attr]) return;
      closeAllDD();
      loadRank(t.dataset.period || null, t.dataset.by || null,
        t.dataset.type || null, t.dataset.cat || null);
      // Umami 榜单偏好（2026-12-18）：loadRank 开头同步更新 rankState，这里带上最终口径
      if (attr === 'period' || attr === 'by') {
        trackUmami('rank_period_click', {
          action: attr, period: rankState.period, by: rankState.by, surface: 'pc'
        });
      }
      saveRankSel();   // 2026-12-10：只记用户亲手点的这四项，期刊跳转等程序改榜不写存档
    });
  });

  // 2026-12-10 榜单「记住」开关：勾选时连当前四项一起存，取消时清空存档；
  // 同步态只在这里挂一次（onchange 赋值，setupHeader 重跑也不会叠事件）
  const rankRememberEl = $('rankRemember');
  if (rankRememberEl) {
    syncRankRemember();
    rankRememberEl.onchange = () => setRankRemember(rankRememberEl.checked);
  }

  // PC 榜单：形态 / 周期 / 排序 / 分类 四个下拉（移动端由 tab 栏承担，这套不显示）
  // 榜单规则弹窗：图例行里的按钮进出
  const rankRulesModal = $('rankRulesModal');
  $('rankRulesBtn').onclick = () => openRankRules();
  // 领徽章入口（2026-12-07）：榜单页图例行直达勋章页可外挂徽章区（带锚点），
  // 上榜的人最容易在这里看到——原来只能从「我的勋章」进，入口太深没人知道
  $('rankBadgeBtn').onclick = () => { location.href = '/medals#embedBand'; };
  $('closeRankRules').onclick = () => hideModal(rankRulesModal);
  bindMaskClose(rankRulesModal, () => hideModal(rankRulesModal));

  // 右栏期刊架（星梦期刊）：切周榜/月榜、翻往期、期刊弹窗开关都在这里一次性绑好
  bindJournalRack();

  // H5 榜单「加载更多」：只追加下一页，筛选条件不变
  const rankMoreH5 = $('rankMoreH5');
  if (rankMoreH5) rankMoreH5.onclick = () => { rankPage += 1; loadRankListH5(false); };

  // 酒馆里的作品链接统一走站内详情弹窗：openWork 会记下来源页（/bar），
  // 关详情 history.back() 回酒馆、列表和滚动位置都还在。之前这些是整页跳转 /w/xxx，
  // 详情页关掉没有来源记录，只会兜底回首页（2026-11-13 站长反馈「点错就回首页了」）。
  // 只拦普通左键：Ctrl/Cmd/Shift/Alt+点 和中键保持浏览器默认，想 new tab 的人自己来
  document.addEventListener('click', e => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target.closest('a.br-work, a.bh-card, a.wish-status.is-done');
    if (!a) return;
    const m = (a.getAttribute('href') || '').match(/^\/w\/([A-Za-z0-9_-]+)$/);
    if (!m) return;
    e.preventDefault();
    openWork(decodeURIComponent(m[1]));
  });

  // SPA 链接拦截（只拦普通左键：Ctrl/Cmd/Shift/Alt+点 和中键保持浏览器默认，让人自己决定要不要 new tab）
  document.addEventListener('click', e => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target.closest('a[data-nav]');
    if (a && a.origin === location.origin) {
      e.preventDefault();
      // 指向作品详情的站内链接统一走 openWork(push=true)：它会把来源页写进 history.state.from，
      // 关详情 ✕ 时 leaveDetailNav 才能 history.back() 回来源页。若任由 navigate()+route() 走
      // push=false 那条路，既没有 state.dm:'work'、也没记来源，关详情只能兜底回首页——
      // 造梦者书架「GitHub Star」榜点详情、点 ✕ 跳首页就是这么中招的（2026-11-20 站长反馈）。
      // 首页卡片、酒馆作品链早已直接调 openWork；这里补齐其余所有 data-nav 的 /w/ 链接。
      // 英文面链接带 /en 前缀（/en/w/:id），先用 zmPathOf 剥掉再判作品详情，
      // 否则英文页点作品会绕开 openWork、关详情回不到来源页（2026-12-04 /en）。
      const m = zmPathOf(a.pathname || '').match(/^\/w\/([A-Za-z0-9_-]+)\/?$/);
      if (m) { openWork(decodeURIComponent(m[1])); return; }
      // 2026-12-24：点站头 Logo / 手机底部「橱窗」回首页 = 干净首页，顺手撤掉搜索态。
      // 根因是 applySearch 只改内存 state.q、不写地址栏 ?q=，而 Logo 带 data-nav 走 SPA
      // navigate('/') → route() 只按 URL 读 ?q，不会清内存词，于是列表一直停在「搜索「XX」」。
      // 只在目标就是首页、且目标链接没带 ?q= 时复位，别误伤从别的页发起的 ?q= 深链。
      if (zmPathOf(a.pathname || '') === '/' && !(new URLSearchParams(a.search || '').has('q'))) {
        if (typeof resetSearchState === 'function') resetSearchState();
      }
      // 详情里的限时任务入口带 ?lt=<作品id>：路由得把 query 一起带过去，
      // 否则 navigate 只 push pathname，任务中心收不到深链参数（2026-11-24）
      navigate(a.pathname + (a.search || ''));
    }
  });

  // 浏览器后退键关闭详情：此时弹窗还开着、地址还是 /w/xxx，同样保留列表不重载
  window.addEventListener('popstate', () => {
    // 2026-12-21：详情弹窗开着退回列表（keepList）已有 dmDetailFrom 还原位置，先记下别跟下面的自愈打架
    const keepForDetail = !!(detailModal && detailModal.style.display === 'flex' && !zmPath().startsWith('/w/'));
    if (keepForDetail) skipNextListReload = true;
    route();
    // 2026-12-21 站长报「首页→短作者页→返回，首页落到底部」：普通回退到首页时首页列表会重建
    // （骨架/分批露出），浏览器自带的滚动恢复会被矮文档钳错；这里用离开前记下的位置盯帧还原。
    // 2026-12-23：不再因为「这一退保留着列表（skipNextListReload）」就跳过——从首页酒馆最热点进帖子
    // 再退回首页也走保留列表（keepList），浏览器原生恢复万一被钳短，还得靠这里摁回离开时的位置；
    // 目标不是首页时它自己会直接返回，不掺和其它页。
    if (!keepForDetail && typeof zmRestoreHomeScrollAfterBack === 'function') zmRestoreHomeScrollAfterBack();
  });

  // 从详情竖排条跳的作者主页后退回来：还原背景页 + 弹窗内的滚动位置（2026-11-19 用户反馈）。
  // 只有真的落回跳走时那条 /w/ 地址才消费备忘；在作者页上又逛去别处再退回来的，不算。
  window.addEventListener('popstate', () => {
    if (!auHomeReturn) return;
    const m = auHomeReturn;
    if (location.pathname + location.search !== m.path) return;
    auHomeReturn = null;
    // openWork 重开弹窗是异步的（拉完数据才 showModal），图片加载还会顶一顶布局，
    // 所以还原不是一锤子买卖：盯几十帧，把背景页和弹窗内的滚动位置都摁在跳走时的值上。
    let tries = 0;
    const tick = () => {
      if (location.pathname + location.search !== m.path) return;   // 等待期间又切走了，别乱设
      if (scrollLockCount) { if (scrollLockY !== m.y) scrollLockY = m.y; }
      else if (Math.abs(window.scrollY - m.y) > 1) window.scrollTo(0, m.y);
      const sc = document.querySelector('.detail-info');
      if (detailModal && detailModal.style.display === 'flex' && sc && state.currentWork && state.currentWork.id === m.id) {
        if (Math.abs(sc.scrollTop - m.sc) > 1) sc.scrollTop = m.sc;
        if (++tries < 30) requestAnimationFrame(tick);   // 弹窗已开：再盯半秒，防重渲染把位置洗掉
      } else if (++tries < 360) requestAnimationFrame(tick);   // 弹窗还没重开：最多等 6 秒
    };
    requestAnimationFrame(tick);
  });
}

// ---------- 修改昵称 ----------
// 只改「显示成什么」，登录账号不变：作品归属、收藏、作者主页、作者徽章都不受影响
function setNickMsg(text, kind) {
  const el = $('nickMsg');
  if (!el) return;
  el.textContent = text || '';
  el.className = 'nick-msg' + (kind ? ' ' + kind : '');
}

function openNickModal() {
  if (!state.user) { openAuth('login'); return; }
  const inp = $('nickInput');
  inp.value = state.user.nickname || '';
  $('nickAccount').textContent = '@' + state.user.username;
  setNickMsg('');
  $('closeNick').onclick = () => hideModal(nickModal);
  bindMaskClose(nickModal, () => hideModal(nickModal));
  $('nickSave').onclick = () => submitNick(false);
  $('nickReset').onclick = () => submitNick(true);
  // 中文输入法组词时敲回车是「选字/上屏」，不是提交。isComposing / keyCode 229 表示还在组词，
  // 直接放行——否则敲个 "co" 按回车选字，昵称就被存成半个拼音了。组词结束后的回车才保存。
  inp.onkeydown = e => {
    if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return;
    submitNick(false);
  };
  showModal(nickModal);
  setTimeout(() => { inp.focus(); inp.select(); }, 60);
}

async function submitNick(reset) {
  const inp = $('nickInput');
  const val = reset ? '' : inp.value.trim();
  if (!reset) {
    if (val.length < 2) return setNickMsg('昵称至少 2 个字', 'err');
    if (val === state.user.username) return submitNick(true);   // 填回账号名 = 恢复默认
    if (val === state.user.nickname) return setNickMsg('这就是你现在的昵称');
  }
  const btn = $('nickSave');
  btn.disabled = true;
  setNickMsg('保存中…');
  try {
    const r = await fetch('/api/me/nickname', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nickname: val })
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) { setNickMsg(data.error || '保存失败，稍后再试', 'err'); return; }
    state.user.nickname = data.nickname || '';
    renderAuthBox();
    hideModal(nickModal);
    showToast(data.nickname ? `昵称已改成「${data.nickname}」` : '已恢复默认，显示账号名', undefined, 'ok');
    // 自己的作品署名跟着换，重新拉一次当前列表
    if (zmPath() === '/') loadWorks();
    // 在自己主页改的：作者页标题同步刷新
    if (zmPath().startsWith('/u/')) loadAuthor(decodeURIComponent(zmPath().slice(3)));
  } catch {
    setNickMsg('网络异常，稍后再试', 'err');
  } finally {
    btn.disabled = false;
  }
}

// ---------- 个性地址（作者页 /u/<自定义>） ----------
// 校验规则只有一份，在服务端（slugParse）：长度/字符集/保留词/敏感词/与账号名互斥/退役地址保护期。
// 前端只做三件事——输入折小写、边打字边查重、保存后把地址栏与 state 同步。
// 「有作品才能设」前端只负责提示文案（state.user.slugEligible 来自 /api/me），
// 真正的闸门在服务端：作品可能刚好在这一刻下架，不能拿缓存里的布尔值当授权。
function setSlugMsg(text, kind) {
  const el = $('slugMsg');
  if (!el) return;
  el.textContent = text || '';
  el.className = 'nick-msg' + (kind ? ' ' + kind : '');
}

function slugCooldownText(nextAt) {
  const days = Math.ceil((Number(nextAt) - Date.now()) / 864e5);
  return days > 0 ? `个性地址 30 天只能改一次，还有 ${days} 天可以再改` : '';
}

let slugCheckTimer = null;
let slugCheckSeq = 0;

function openSlugModal() {
  if (!state.user) { openAuth('login'); return; }
  const inp = $('slugInput');
  const cur = state.user.slug || '';
  inp.value = cur;
  // 没设过就没有「取消」可言；设过就把它放出来（取消 = 回到 /u/账号id，旧地址仍跳转 90 天）
  $('slugClear').style.display = cur ? '' : 'none';
  const cd = slugCooldownText(state.user.slugNextAt);
  if (state.user.slugEligible) {
    setSlugMsg(cd || `当前地址：${location.host}/u/${cur || state.user.id}`);
  } else {
    setSlugMsg('发布至少 1 件已上线的作品后就能设置个性地址', 'err');
  }
  $('closeSlug').onclick = () => hideModal(slugModal);
  bindMaskClose(slugModal, () => hideModal(slugModal));
  $('slugSave').onclick = () => submitSlug(false);
  $('slugClear').onclick = () => submitSlug(true);
  inp.oninput = () => {
    // 输入阶段就规范掉：大写折小写、非法字符直接吞掉（粘贴一段网址时尤其明显）
    inp.value = inp.value.toLowerCase().replace(/[^a-z0-9-]/g, '');
    scheduleSlugCheck();
  };
  inp.onkeydown = e => { if (e.key === 'Enter') submitSlug(false); };
  showModal(slugModal);
  setTimeout(() => { inp.focus(); inp.select(); }, 60);
}

// 查重防抖 400ms：每次按键都打接口既费流量又会让提示乱跳；
// seq 用来丢弃过期响应——打字快时后发的请求先回，旧结果不能盖掉新结果。
function scheduleSlugCheck() {
  const inp = $('slugInput');
  const val = inp.value.trim();
  clearTimeout(slugCheckTimer);
  if (!val) { setSlugMsg(`未设置，作者页还是 /u/${state.user.slug || state.user.id}`); return; }
  if (val === (state.user.slug || '')) { setSlugMsg('这就是你现在的地址'); return; }
  if (val.length < 4) { setSlugMsg('至少 4 位', 'err'); return; }
  if (!state.user.slugEligible) { setSlugMsg('发布至少 1 件已上线的作品后就能设置个性地址', 'err'); return; }
  setSlugMsg('检查中…');
  const seq = ++slugCheckSeq;
  slugCheckTimer = setTimeout(async () => {
    try {
      const r = await fetch('/api/me/slug/check?slug=' + encodeURIComponent(val), { cache: 'no-store' });
      const d = await r.json().catch(() => ({}));
      if (seq !== slugCheckSeq) return;
      if (d.ok) setSlugMsg(`${location.host}/u/${d.slug} 可以用`, 'ok');
      else setSlugMsg(d.error || '这个地址不能用', 'err');
    } catch {
      // 网络抖动不拦人：保存时服务端还会再判一次，这里静默让用户自己点保存
      if (seq === slugCheckSeq) setSlugMsg('');
    }
  }, 400);
}

async function submitSlug(clear) {
  const inp = $('slugInput');
  const oldSlug = state.user.slug || '';
  const val = clear ? '' : inp.value.trim().toLowerCase();
  if (clear) {
    if (!oldSlug) return hideModal(slugModal);
  } else {
    if (val.length < 4) return setSlugMsg('至少 4 位', 'err');
    if (val === oldSlug) return setSlugMsg('这就是你现在的地址');
  }
  // 当前是不是停在自己的作者页（改完地址要跟着换，不然刷新一下又回旧链接）
  const ref = zmPath().startsWith('/u/') ? decodeURIComponent(zmPath().slice(3)) : '';
  const onMyPage = !!ref && (ref === state.user.id || ref === oldSlug || ref === state.user.username);
  const btn = $('slugSave');
  btn.disabled = true;
  setSlugMsg('保存中…');
  try {
    const r = await fetch('/api/me/slug', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slug: val })
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { setSlugMsg(d.error || '保存失败，稍后再试', 'err'); return; }
    state.user.slug = d.slug || '';
    state.user.slugPath = d.path || '';
    state.user.slugNextAt = d.slugNextAt || 0;
    hideModal(slugModal);
    showToast(d.slug ? `个性地址已设为 /u/${d.slug}` : '已取消个性地址，回到 /u/' + state.user.id, undefined, 'ok');
    if (onMyPage && d.path) {
      // 用 replaceState 而不是 navigate：改地址是「同一页换了门牌号」，
      // 不该在浏览器历史里留一条「按返回键回到旧地址」的坑
      history.replaceState({}, '', d.path);
      route();
    } else if (zmPath() === '/settings') {
      renderSettingsPage();
    }
  } catch {
    setSlugMsg('网络异常，稍后再试', 'err');
  } finally {
    btn.disabled = false;
  }
}


// ---------- AI 发布密钥 ----------
// 一把只管投稿的钥匙：登录后查询接口会把完整密钥回给本人，这里和投稿表单都能直接带出，
// 不用再翻生成那一刻的备份；泄露了就换一把（旧的立刻作废）。按钮语义随状态变：没钥匙时是「生成」，有钥匙时是「换一把」。
function setPubKeyMsg(text, kind) {
  const el = $('pubkeyMsg');
  if (!el) return;
  el.textContent = text || '';
  el.className = 'nick-msg' + (kind ? ' ' + kind : '');
}
let PUBKEY_CURRENT = '';   // 仅弹窗内存着本次会话刚生成/刚复制的完整密钥，刷新即失
async function openPubKeyModal() {
  if (!state.user) { openAuth('login'); return; }
  PUBKEY_CURRENT = '';
  $('pubkeyInput').value = '';
  $('pubkeyInput').placeholder = '尚未生成密钥';
  $('pubkeyCopy').style.display = 'none';
  $('pubkeyRevoke').style.display = 'none';
  $('pubkeyGen').textContent = '生成密钥';
  $('closePubKey').onclick = () => hideModal(pubkeyModal);
  bindMaskClose(pubkeyModal, () => hideModal(pubkeyModal));
  $('pubkeyGen').onclick = savePubKey;
  $('pubkeyRevoke').onclick = revokePubKey;
  $('pubkeyCopy').onclick = copyPubKey;
  showModal(pubkeyModal);
  setPubKeyMsg('查询中…');
  try {
    const r = await fetch('/api/me/publish-key', { cache: 'no-store' });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { setPubKeyMsg(d.error || '查询失败，稍后再试', 'err'); return; }
    if (d.enabled) {
      PUBKEY_CURRENT = /^pk[0-9a-f]{48}$/i.test(d.key || '') ? d.key : '';
      $('pubkeyInput').value = PUBKEY_CURRENT || d.masked || '';
      $('pubkeyInput').placeholder = '';
      $('pubkeyCopy').style.display = PUBKEY_CURRENT ? '' : 'none';
      $('pubkeyRevoke').style.display = '';
      $('pubkeyGen').textContent = '换一把新钥匙';
      setPubKeyMsg(PUBKEY_CURRENT
        ? '已带出你现有的密钥（' + (d.masked || 'pk…') + '），直接复制就能用；泄露了就换一把，旧的立刻作废。'
        : '已有密钥在生效（上面是打码版）。没取到完整密钥就换一把新的，旧的立刻作废。');
    } else {
      setPubKeyMsg('还没有密钥。生成后点「复制」交给你的 AI 助手，以后登录了随时能在这里或投稿表单带出。');
    }
  } catch { setPubKeyMsg('网络异常，稍后再试', 'err'); }
}
async function savePubKey() {
  const btn = $('pubkeyGen');
  btn.disabled = true;
  setPubKeyMsg('生成中…');
  try {
    const r = await fetch('/api/me/publish-key', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}'
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { setPubKeyMsg(d.error || '生成失败，稍后再试', 'err'); return; }
    PUBKEY_CURRENT = d.key || '';
    $('pubkeyInput').value = PUBKEY_CURRENT;
    $('pubkeyCopy').style.display = '';
    $('pubkeyRevoke').style.display = '';
    $('pubkeyGen').textContent = '换一把新钥匙';
    setPubKeyMsg('已生成！点「复制」交给 AI 助手；以后登录了在这里或投稿表单都会自动带出。', 'ok');
  } catch { setPubKeyMsg('网络异常，稍后再试', 'err'); }
  finally { btn.disabled = false; }
}
function copyPubKey() {
  const val = PUBKEY_CURRENT || $('pubkeyInput').value;
  if (!val || val.indexOf('…') !== -1) return;   // 打码版不给复制，防止误交一把没用的钥匙给 AI
  navigator.clipboard && navigator.clipboard.writeText(val).then(
    () => showToast('已复制，粘贴给你的 AI 助手，并配上 zm94.com/skill.md 这份投稿说明书', undefined, 'ok'),
    () => setPubKeyMsg('复制失败，请手动全选输入框复制', 'err')
  );
}
async function revokePubKey() {
  if (!confirm('确定吊销？用这把密钥配置过的 AI 助手会立刻投不了稿，吊销后可以随时再生成新的。')) return;
  try {
    const r = await fetch('/api/me/publish-key', { method: 'DELETE' });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { setPubKeyMsg(d.error || '吊销失败，稍后再试', 'err'); return; }
    PUBKEY_CURRENT = '';
    $('pubkeyInput').value = '';
    $('pubkeyInput').placeholder = '尚未生成密钥';
    $('pubkeyCopy').style.display = 'none';
    $('pubkeyRevoke').style.display = 'none';
    $('pubkeyGen').textContent = '生成密钥';
    setPubKeyMsg('已吊销，之前的密钥即刻失效。');
  } catch { setPubKeyMsg('网络异常，稍后再试', 'err'); }
}


// ---------- 头像 ----------
// 三个来源都落到服务端（/uploads/av-*.webp）：上传拿文件、GitHub 由服务端回源下载、
// 微信只能在小程序里用 chooseAvatar 选（网页端没有这个能力，所以这里只给「上传」这条通用路，
// 用户想用微信头像就把那张图存下来传进来，效果一样）。
let AVA_BUSY = false;

function setAvaMsg(text, kind) {
  const el = $('avaMsg');
  if (!el) return;
  el.textContent = text || '';
  el.className = 'nick-msg' + (kind ? ' ' + kind : '');
}

function paintAvaPreview() {
  const u = state.user || {};
  paintAvatar($('avaPreview'), u.nickname || u.username || '', u.avatar);
  const ghBtn = $('avaGh');
  if (ghBtn) {
    // 没配 GitHub 登录的站直接藏掉；配了但没绑定就留着可点——点了给一句「先去绑定」，
    // 比一个点不动的灰按钮好懂（禁用态连 title 都弹不出来）
    ghBtn.style.display = (state.providers && state.providers.github) ? '' : 'none';
    ghBtn.disabled = false;
    ghBtn.textContent = u.avatarSrc === 'github' ? '重新取一次 GitHub 头像' : '用 GitHub 头像';
  }
  // 「用微信头像」：只有站上配了微信登录（有小程序）才露出来，点了出小程序码引导去「我的」设置
  const wxBtn = $('avaWx');
  if (wxBtn) wxBtn.style.display = (state.providers && state.providers.wechat) ? '' : 'none';
}

// 「用微信头像」统一入口（网页端取不到微信头像，靠小程序码中转）
// 后台 /api/mini/avatar-qr 出直达「我的」页的小程序码；扫开在小程序里点「用微信头像」设好，回网页刷新。
async function openWechatAvatarQr() {
  try {
    const r = await fetch('/api/mini/avatar-qr');
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.qr) { showToast(d.error || '小程序码暂时取不到，稍后再试', 2600, 'err'); return; }
    openQrZoom(d.qr, '微信扫一扫 → 打开「造梦橱窗」小程序 → 在「我的」里点「用微信头像」，设好后回网页刷新');
  } catch {
    showToast('网络异常，稍后再试', 2400, 'err');
  }
}

function openAvaModal() {
  if (!state.user) { openAuth('login'); return; }
  setAvaMsg('');
  paintAvaPreview();
  const mask = $('avaModal');
  $('closeAva').onclick = () => hideModal(mask);
  bindMaskClose(mask, () => hideModal(mask));
  $('avaGh').onclick = useGithubAvatar;
  $('avaWx').onclick = openWechatAvatarQr;
  $('avaFile').onchange = onAvaFile;
  showModal(mask);
}

async function onAvaFile(e) {
  const f = e.target.files && e.target.files[0];
  e.target.value = '';   // 清掉 value：同一个文件改完再选一次也要能触发 change
  if (!f || AVA_BUSY) return;
  if (!/^image\//.test(f.type || '')) return setAvaMsg('只能选图片文件', 'err');
  if (f.size > 8 * 1024 * 1024) return setAvaMsg('图片不能超过 8MB，先压一下再传', 'err');
  const fd = new FormData();
  fd.append('avatar', f);
  await saveAvatar('/api/me/avatar', { method: 'POST', body: fd }, '上传中…', '头像已更新');
}

function useGithubAvatar() {
  if (AVA_BUSY) return;
  if (!(state.user && state.user.github)) {
    return setAvaMsg('这个账号还没绑 GitHub——关掉这里，在「GitHub 绑定」那一行绑一下就能用', 'err');
  }
  saveAvatar('/api/me/avatar/github', { method: 'POST' }, '正在从 GitHub 取头像…', '已换成 GitHub 头像');
}

// 头像保存：处理中锁住入口（连点没意义），成功后**直接关弹窗 + toast**。
// 之前在弹窗里留一行小字「头像已更新」，站长看完的原话是「我其实并不知道我这个时候保存成功了没」——
// 预览图本来就是他刚选的那张，光靠图变不出确认感；关掉弹窗才是最无歧义的完成信号。
async function saveAvatar(url, init, pendingText, doneText) {
  AVA_BUSY = true;
  const actions = document.querySelector('.ava-actions');
  const pv = $('avaPreview');
  if (actions) actions.classList.add('is-busy');
  if (pv) pv.classList.add('is-busy');
  setAvaMsg(pendingText, 'busy');
  try {
    const r = await fetch(url, init);
    const data = await r.json().catch(() => ({}));
    // 失败就留在弹窗里：错误贴着按钮显示，人还站在原地能立刻改
    if (!r.ok) { setAvaMsg(data.error || '保存失败，稍后再试', 'err'); return; }
    state.user.avatar = data.avatar || '';
    state.user.avatarSrc = data.avatarSrc || '';
    state.user.avatarSrcLabel = data.avatarSrcLabel || '';
    paintAvaPreview();
    afterAvatarChange();
    const mask = $('avaModal');
    if (mask) hideModal(mask);
    showToast(doneText || '头像已更新', 2200, 'ok');
  } catch {
    setAvaMsg('网络异常，稍后再试', 'err');
  } finally {
    AVA_BUSY = false;
    if (actions) actions.classList.remove('is-busy');
    if (pv) pv.classList.remove('is-busy');
  }
}

// 头像变了要刷的地方：站头胶囊、设置页那一行、我的页大图、自己的作者页
function afterAvatarChange() {
  renderAuthBox();   // 站头头像同步换掉，别等下次刷新
  saveMeSnapshot();  // 快照也跟上，下次刷新首绘直接就是新头像
  if (zmPath() === '/settings') renderSettingsPage();
  if (zmPath() === '/me') renderMePage();
  if (zmPath().startsWith('/u/')) {
    const who = decodeURIComponent(zmPath().slice(3));
    if (state.user && (state.user.id === who || state.user.username === who)) {
      paintAvatar($('authorAvatar'), state.user.nickname || state.user.username, state.user.avatar);
    } else {
      loadAuthor(who);
    }
  }
}

// ---------- 修改密码 ----------
// 微信验证重设模式：绑了微信的号忘了密码，切到这个模式免旧密码直接设新的
// （服务端要求当前会话是微信登录签发且 10 分钟内，见 /api/me/password）
let PASS_WX_RESET = false;
// 这次打开弹窗时有没有「登录名」栏：网页版正常注册的账号不给这一栏（只改密码），
// 提交时的提示文案和结果 toast 都按它分叉
let PASS_CAN_ALIAS = true;

function setPassMsg(text, kind) {
  const el = $('passMsg');
  if (!el) return;
  el.textContent = text || '';
  el.className = 'nick-msg' + (kind ? ' ' + kind : '');
}

function openPassModal() {
  if (!state.user) { openAuth('login'); return; }
  const noPass = state.user.passSet === false;   // OAuth 建的号：没有密码可填，直接设一个新的
  const src = state.user.wechat ? '微信' : (state.user.google ? 'Google' : 'GitHub');
  const isWxAux = /^wx/i.test(String(state.user.username || ''));
  // 登录名（别名）只给「自动建的临时号」和早就设过登录名的号：
  // 网页版正常注册的账号，账号名在注册时就定了，这里再让 TA「起一个登录名」等于重复设一次账号
  // （2026-11-14 站长确认，小程序同一口径）
  const canAlias = noPass || state.user.tempAcct === true || !!state.user.alias;
  PASS_CAN_ALIAS = canAlias;
  ['passCurrent', 'passNew', 'passNew2'].forEach(id => { $(id).value = ''; });
  PASS_WX_RESET = false;
  $('passCurrentLabel').style.display = noPass ? 'none' : '';
  $('passCurrent').style.display = noPass ? 'none' : '';
  // 绑了微信且已设过密码：提供「忘了密码 → 微信验证重设」入口（没设过密码的号本来就不需要旧密码）
  const canWxReset = !!(state.user.wechat && state.user.wechat.openid) && !noPass;
  $('passWxReset').style.display = canWxReset ? '' : 'none';
  $('aliasInput').style.display = canAlias ? '' : 'none';
  $('aliasTip').style.display = canAlias ? '' : 'none';
  document.querySelector('label[for="aliasInput"]').style.display = canAlias ? '' : 'none';
  $('aliasInput').value = canAlias ? (state.user.alias || '') : '';
  $('aliasInput').disabled = !!state.user.alias && state.user.aliasNextAt > Date.now();
  $('aliasTip').textContent = state.user.alias
    ? `当前登录名：${state.user.alias}。登录时「登录名 + 密码」和「系统账号名 + 密码」都能进。`
    : '登录时「登录名 + 密码」和「系统账号名 + 密码」都能进。设一次就行，之后 30 天才能改。';
  $('passModal').querySelector('.modal-head h2').textContent = canAlias ? '账号与密码' : '修改密码';
  $('passNewLabel').textContent = canAlias ? '新密码（不想改密码就留空）' : '新密码';
  $('passSave').textContent = '保存';
  // 这次设置能不能领「完善账号」那一笔（额度与是否领过都由服务端算好下发）
  // 能领就给一句（不限于 noPass：临时号先设了密码、还没起登录名时也算没设置完，照样能领）
  const setupPts = (state.user.setupBonus && state.user.setupBonus.available)
    ? Number(state.user.setupBonus.points || 0) : 0;
  $('passTip').textContent = !canAlias
    ? `登录时用「账号名 + 密码」进，账号名注册时就定了，不用另外起登录名。改完密码后其他设备会自动退出登录，当前这台设备不受影响。` + (setupPts ? ` 设置完成一次性送 ${setupPts} 盏灯火，当场到账。` : '')
    : (noPass
      ? (isWxAux
        ? `你这个是微信登录时自动建的辅助账号，设个登录名和密码，换设备也能用「登录名 + 密码」进；想并回自己注册的主号，去小程序「我的 → 绑定已有账号」。` + (setupPts ? ` 设置完成一次性送 ${setupPts} 盏灯火，当场到账。` : '')
        : `你这个账号是${src}登录时自动创建的，设一个登录名和密码，换设备也能用「登录名 + 密码」进。` + (setupPts ? ` 设置完成一次性送 ${setupPts} 盏灯火，当场到账。` : ''))
      : '不想改密码就把密码两栏留空；改了密码后，其他设备会自动退出登录，当前这台设备不受影响。' + (setupPts ? ` 设置完成一次性送 ${setupPts} 盏灯火，当场到账。` : ''));
  setPassMsg('');
  $('closePass').onclick = () => hideModal($('passModal'));
  $('passCancel').onclick = () => hideModal($('passModal'));
  bindMaskClose($('passModal'), () => hideModal($('passModal')));
  // 忘了密码 → 切到微信验证重设：收起旧密码和登录名，只留新密码两栏
  $('passWxResetBtn').onclick = () => {
    PASS_WX_RESET = true;
    $('passCurrentLabel').style.display = 'none';
    $('passCurrent').style.display = 'none';
    $('passWxReset').style.display = 'none';
    $('aliasInput').style.display = 'none';
    $('aliasTip').style.display = 'none';
    document.querySelector('label[for="aliasInput"]').style.display = 'none';
    $('passTip').textContent = '正在用微信验证重设密码：刚用微信登录过（10 分钟内）就可以不输旧密码直接设新的。如果提示验证过期，退出后重新用微信扫码登录再回来即可。';
    setPassMsg('');
    $('passNew').focus();
  };
  $('passSave').onclick = submitPass;
  $('passNew2').onkeydown = e => { if (e.key === 'Enter') submitPass(); };
  showModal($('passModal'));
  setTimeout(() => $(noPass && !state.user.alias ? 'aliasInput' : (noPass ? 'passNew' : 'passCurrent')).focus(), 60);
}

async function submitPass() {
  const noPass = state.user && state.user.passSet === false;
  const wxReset = PASS_WX_RESET;   // 微信验证重设：不输旧密码、不改登录名
  const cur = $('passCurrent').value;
  const p1 = $('passNew').value;
  const p2 = $('passNew2').value;
  const alias = $('aliasInput').value.trim();
  const aliasChanged = !wxReset && alias && (!state.user.alias || alias.toLowerCase() !== String(state.user.alias).toLowerCase());
  if (aliasChanged && !NAME_OK(alias)) return setPassMsg('登录名需 2-50 位，可为中文、字母、数字、下划线、emoji（最多 3 个、不能全是 emoji）', 'err');
  // 密码选填：两栏都空 = 只保存登录名；填了就按改密码校验
  const wantPass = !!(p1 || p2);
  if (!aliasChanged && !wantPass) {
    return setPassMsg(wxReset ? '输入两遍新密码'
      : (PASS_CAN_ALIAS ? '没有要改的内容，填一下登录名或新密码吧' : '请输入新密码'), 'err');
  }
  if (wxReset) {
    // 微信重设：身份由服务端按会话核验（微信登录签发且 10 分钟内），这里只校验新密码本身
    if (!wantPass) return setPassMsg('输入两遍新密码', 'err');
    if (p1.length < 6) return setPassMsg('新密码至少 6 位', 'err');
    if (p1.length > 64) return setPassMsg('新密码最多 64 位', 'err');
    if (p1 !== p2) return setPassMsg('两次输入的新密码不一样', 'err');
  } else if (wantPass || !noPass) {
    if (!noPass && !cur) return setPassMsg('请先输入当前密码', 'err');
    if (p1.length < 6) return setPassMsg('新密码至少 6 位', 'err');
    if (p1.length > 64) return setPassMsg('新密码最多 64 位', 'err');
    if (p1 !== p2) return setPassMsg('两次输入的新密码不一样', 'err');
    if (!noPass && p1 === cur) return setPassMsg('新密码不能和当前密码一样', 'err');
  }
  const btn = $('passSave');
  btn.disabled = true;
  setPassMsg('提交中…');
  let kicked = 0;
  let bonusPts = 0;   // 这一趟「完善账号」当场发了多少（服务端只在真发了才带 bonus）
  try {
    if (aliasChanged) {
      const ra = await fetch('/api/me/alias', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ alias, currentPassword: cur })
      });
      const da = await ra.json().catch(() => ({}));
      if (!ra.ok) { setPassMsg(da.error || '登录名保存失败，稍后再试', 'err'); return; }
      state.user.alias = da.alias || alias;
      state.user.aliasNextAt = da.aliasNextAt || 0;
      if (da.bonus && da.bonus.reward) bonusPts += Number(da.bonus.reward) || 0;
    }
    if (wantPass || !noPass) {
      const r = await fetch('/api/me/password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(wxReset ? { wechatReset: true, newPassword: p1 } : { currentPassword: cur, newPassword: p1 })
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) { setPassMsg(data.error || '修改失败，稍后再试', 'err'); return; }
      if (state.user) state.user.passSet = true;
      kicked = data.kicked || 0;
      if (data.bonus && data.bonus.reward) bonusPts += Number(data.bonus.reward) || 0;
    }
    hideModal($('passModal'));
    if (bonusPts) {
      // 有奖励时这句压过其它提示：到账是用户最在意的那件事。本地状态先按已领处理，角标不会还挂着 +200
      showToast(`账号已设置，${bonusPts} 盏灯火已到账`, undefined, 'ok');
      if (state.user) {
        if (state.user.setupBonus) { state.user.setupBonus.claimed = true; state.user.setupBonus.available = false; }
        state.user.taskClaimable = 0;
      }
      loadMe();   // 余额、任务状态一起校准（别让「我的」页和任务页还显示旧数）
    } else {
      showToast(wxReset
        ? '密码已重设，以后可用「登录名 + 密码」或账号名 + 密码登录'
        : (aliasChanged && wantPass
        ? '登录名和密码已保存，以后可用「登录名 + 密码」登录'
        : (aliasChanged ? '登录名已保存，以后可用「登录名 + 密码」登录' : (noPass
          ? '密码已设置，以后也能用账号名 + 密码登录'
          : (kicked ? `密码已修改，${kicked} 台其他设备已退出登录` : '密码已修改')))), undefined, 'ok');
    }
  } catch {
    setPassMsg('网络异常，稍后再试', 'err');
  } finally {
    btn.disabled = false;
  }
}
// 登录名的形状校验（与服务端 NAME_RE / nameEmojiError 一致；进页面时才用，失败服务端还会兜一道）
// 12-09 站长：放开 emoji，最多 3 个、不能全是（ZWJ / 变体符 / 国旗半码不单独计数）
const NAME_EMOJI_ALL_RE = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}]/gu;
const NAME_NON_EMOJI_RE = /[^\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u200D\uFE0F]/u;
function NAME_OK(s) {
  const str = String(s || '');
  if (!/^[\w\u4e00-\u9fa5·\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u200D\uFE0F]{2,50}$/u.test(str)) return false;
  const emojis = str.match(NAME_EMOJI_ALL_RE) || [];
  if (emojis.length > 3) return false;
  if (emojis.length && !NAME_NON_EMOJI_RE.test(str)) return false;
  return true;
}

// ---------- 注销账号 ----------
// 双确认（账号名 + 密码）；作品可选「保留（解除归属）」或「一并删除」，成功后本机立即变游客态
let confirmedWipeWorks = false;   // 勾了「连同作品一起删除」时，需要再点一次才真正提交

function setDelAccMsg(text, kind) {
  const el = $('delAccMsg');
  if (!el) return;
  el.textContent = text || '';
  el.className = 'nick-msg' + (kind ? ' ' + kind : '');
}

function openDelAcc() {
  if (!state.user) { openAuth('login'); return; }
  const u = state.user;
  const noPass = u.passSet === false;   // GitHub 建号还没设密码：这一栏不显示，服务端也只校验账号名
  $('delAccName').textContent = u.username;
  $('delAccNameHint').textContent = u.username;
  $('delAccPts').textContent = Number(u.points || 0);
  $('delAccWorks').textContent = Number(u.worksCount || 0);
  $('delAccNameInput').value = '';
  $('delAccPass').value = '';
  $('delAccPass').style.display = noPass ? 'none' : '';
  $('delAccPassLabel').style.display = noPass ? 'none' : '';
  const first = document.querySelector('#delWorkChoice input[name="delWorks"][value="keep"]');
  if (first) first.checked = true;
  confirmedWipeWorks = false;
  setDelAccMsg('');
  $('delAccSubmit').disabled = false;
  document.querySelectorAll('#delWorkChoice input[name="delWorks"]').forEach(r => {
    r.onchange = () => { confirmedWipeWorks = false; setDelAccMsg(''); };
  });
  $('closeDelAcc').onclick = () => hideModal($('delAccModal'));
  $('delAccCancel').onclick = () => hideModal($('delAccModal'));
  bindMaskClose($('delAccModal'), () => hideModal($('delAccModal')));
  $('delAccSubmit').onclick = submitDelAcc;
  $('delAccNameInput').onkeydown = e => { if (e.key === 'Enter') { if (noPass) submitDelAcc(); else $('delAccPass').focus(); } };
  $('delAccPass').onkeydown = e => { if (e.key === 'Enter') submitDelAcc(); };
  showModal($('delAccModal'));
  setTimeout(() => $('delAccNameInput').focus(), 60);
}

async function submitDelAcc() {
  if (!state.user) return;
  const name = $('delAccNameInput').value.trim();
  const pass = $('delAccPass').value;
  if (!name) return setDelAccMsg('请先输入账号名确认', 'err');
  // 账号名或登录别名都行（alias 用户多半不知道自己的 wx_xxx 系统账号名）
  const nameOk = name === state.user.username
    || (state.user.alias && name.toLowerCase() === state.user.alias.toLowerCase());
  if (!nameOk) {
    return setDelAccMsg('账号名不一致，请完整输入「' + (state.user.alias || state.user.username) + '」', 'err');
  }
  if (state.user.passSet !== false && !pass) return setDelAccMsg('请输入登录密码', 'err');
  const checked = document.querySelector('#delWorkChoice input[name="delWorks"]:checked');
  const wipe = (checked && checked.value) === 'wipe';
  if (wipe && !confirmedWipeWorks) {
    // 删除作品这一步再加一道确认，避免手滑把作品全删了
    confirmedWipeWorks = true;
    setDelAccMsg('再点一次「永久注销」确认：作品和图片会一起删除，无法找回', 'err');
    return;
  }
  const btn = $('delAccSubmit');
  btn.disabled = true;
  setDelAccMsg('正在注销…');
  try {
    const r = await fetch('/api/me/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirmName: name, password: pass, deleteWorks: wipe })
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { setDelAccMsg(d.error || '注销失败，稍后再试', 'err'); return; }
    hideModal($('delAccModal'));
    confirmedWipeWorks = false;
    state.user = null;
    state.favs = [];
    state.blocked = [];
    state.blockedUsers = [];
    state.myClaims = [];
    applySiteWallpaper('');
    renderAuthBox();
    if (detailModal && detailModal.style.display === 'flex') hideModal(detailModal);
    showToast(wipe && d.worksDeleted ? `账号已注销，${d.worksDeleted} 件作品已删除` : '账号已注销，感谢你来过', undefined, 'ok');
    if (zmPath() === '/') loadWorks();
  } catch {
    setDelAccMsg('网络异常，稍后再试', 'err');
  } finally {
    btn.disabled = false;
  }
}


function renderCodeButtons(w) {
  const rb = $('detailRedeem'), mb = $('detailCodes');
  if (!rb || !mb) return;
  if (w.codesTotal > 0) {
    rb.style.display = 'inline-block';
    rb.textContent = w.codesLeft > 0 ? `兑换码（剩 ${w.codesLeft}）` : '查看我领的码';
  } else {
    rb.style.display = 'none';
  }
  // 管理入口在作者管理条里：显示时撤掉 inline display，交给 .owner-btn 的 inline-flex；隐藏时仍必须 none
  mb.style.display = w.owned ? '' : 'none';
}

// ---------- 意见反馈（用户 ↔ 站长，双向对话） ----------
// 一条反馈就是一个会话：提交后站长能在这里回复，你也能接着说。
// 登录用户按账号查；游客把 {id, token} 留在本机，换不了设备但回得来。
const FB_STORE = 'dm_my_feedback';
function fbStore() {
  try { return JSON.parse(localStorage.getItem(FB_STORE) || '[]'); } catch { return []; }
}
function fbStoreAdd(rec) {
  try {
    const list = fbStore().filter(x => x.id !== rec.id);
    list.unshift(rec);
    localStorage.setItem(FB_STORE, JSON.stringify(list.slice(0, 20)));
  } catch { /* 隐私模式记不住，本次照样能用 */ }
}
function fbTokenOf(id) {
  const it = fbStore().find(x => x.id === id);
  return it ? it.token : '';
}

// 拉我的反馈：本机凭证 + 登录账号，两边合并（peek=true 只数未读，不标已读）
async function fbLoadMine(peek) {
  const local = fbStore();
  let items = [];
  let fetched = false;
  if (local.length) {
    try {
      const r = await fetch('/api/feedback/mine', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: local.map(x => ({ id: x.id, token: x.token })), peek: !!peek })
      });
      if (r.ok) { items = (await r.json()).items || []; fetched = true; }
    } catch { /* 拿不到就只显示账号里的 */ }
  }
  if (state.user) {
    try {
      const d = await (await fetch('/api/me/feedback' + (peek ? '?peek=1' : ''))).json();
      const seen = new Set(items.map(x => x.id));
      (d.items || []).forEach(x => { if (!seen.has(x.id)) items.push(x); });
    } catch { /* 忽略 */ }
  }
  items.sort((a, b) => new Date(b.lastAt || b.createdAt) - new Date(a.lastAt || a.createdAt));
  // 本机凭证跟着服务端走：反馈被后台删了就把这条凭证一起清掉（只在真拉到结果时做）
  if (fetched && !peek) {
    const alive = new Set(items.map(x => x.id));
    const keep = local.filter(x => alive.has(x.id));
    if (keep.length !== local.length) { try { localStorage.setItem(FB_STORE, JSON.stringify(keep)); } catch { /* 忽略 */ } }
  }
  state.myFeedback = items;
  return items;
}

// 反馈悬浮球上的小红点：有站长回复没看就亮着（登录用户 / 本机留过反馈的游客）
async function fbRefreshDot() {
  const btn = $('feedbackBtn');
  if (!btn) return;
  // 手机端浮标已收进「我的」页宫格，红点要同步到那一格上，不然站长回复没人看见
  const syncDot = (on) => {
    btn.classList.toggle('has-new', on);
    document.querySelectorAll('.me-quick-fab[data-fab="feedbackBtn"]').forEach(t => t.classList.toggle('has-new', on));
  };
  if (!state.user && !fbStore().length) { syncDot(false); return; }
  let unread = 0;
  try {
    unread = (await fbLoadMine(true)).reduce((s, x) => s + (Number(x.unread) || 0), 0);
  } catch { return; }
  syncDot(unread > 0);
  btn.title = unread ? `有 ${unread} 条反馈回复，点开看看` : '意见反馈，帮助我们把网站做得更好';
}

function setupFeedback() {
  const modal = $('feedbackModal');
  const form = $('feedbackForm');
  if (!modal || !form) return;
  const tabForm = modal.querySelector('[data-fbtab="form"]');
  const tabMine = modal.querySelector('[data-fbtab="mine"]');
  let curId = '';   // 当前展开的反馈会话

  function hintText(preset) {
    if (preset && preset.hint) return escapeHtml(preset.hint);
    const who = state.user
      ? `当前身份：<b>@${escapeHtml(state.user.nickname || state.user.username)}</b>，站长回复会推到右上角消息里`
      : '匿名也能提；之后在「我的反馈」里能看回复、接着聊';
    return `用着不顺手、想要什么功能、发现 bug，都可以说一句。${who}`;
  }

  function setView(view) {
    tabForm.classList.toggle('is-on', view === 'form');
    tabMine.classList.toggle('is-on', view === 'mine');
    $('fbViewForm').hidden = view !== 'form';
    $('fbViewMine').hidden = view !== 'mine';
    if (view === 'mine') renderList();
  }

  function openFeedback(preset) {
    // 标题跟着入口走：招商页点「订这个位置」不该弹「意见反馈」，那样像在让人提 bug
    const t = $('fbTitle');
    if (t) t.textContent = (preset && preset.title) || '意见反馈';
    // 招商入口下「写反馈」不对味，换成「填写需求」；书架提交入口走 tabText，其余保持原样
    const tabForm1 = modal.querySelector('[data-fbtab="form"]');
    if (tabForm1) tabForm1.textContent = (preset && preset.tabText) || ((preset && preset.title) ? '填写需求' : '写反馈');
    $('feedbackHint').innerHTML = hintText(preset);
    if (preset && preset.type) {
      const sel = form.querySelector('select[name="type"]');
      // 预选类型：合作洽谈等入口带过来，找不到对应 option 就落到「合作/其他」（友链申请已独立成弹窗，不再走反馈）
      const has = Array.from(sel.options).some(o => o.value === preset.type);
      sel.value = has ? preset.type : '合作/其他';
    }
    // 2026-12-11 站长：搜索结果「不准反馈」入口把搜索词带进来，用户补两句就能提交。
    // 每次打开都按 preset 重填，没带 preset.content 就清空，免得上一入口的内容串场。
    if (form.content) form.content.value = (preset && preset.content) || '';
    setView('form');
    showModal(modal);
    setTimeout(() => form.content.focus(), 60);
  }
  function closeFeedback() { hideModal(modal); }

  function renderList() {
    const box = $('fbList');
    $('fbDetail').hidden = true;
    box.hidden = false;
    const items = state.myFeedback || [];
    $('fbMineDot').hidden = !items.some(x => Number(x.unread) > 0);
    if (!items.length) {
      box.innerHTML = '<div class="notice-empty">还没有提交过反馈。有什么不顺手的地方，说一句就好。</div>';
      return;
    }
    box.innerHTML = items.map(f => {
      const last = (f.thread && f.thread.length) ? f.thread[f.thread.length - 1] : null;
      const lastLine = last && last.from === 'admin' ? '站长：' + last.text : (last ? '我：' + last.text : '');
      return `
      <button type="button" class="fb-row" data-fb-open="${escapeHtml(f.id)}">
        <span class="fb-row-top">
          <b>${escapeHtml(f.type || '反馈')}</b>
          <span>${fmtNoticeTime(f.lastAt || f.createdAt)}</span>
          ${f.status === '已处理' ? '<span class="fb-done">已回复</span>' : ''}
          ${Number(f.unread) > 0 ? `<span class="fb-new">${Number(f.unread)}</span>` : ''}
        </span>
        <span class="fb-row-text">${escapeHtml(f.content || '')}</span>
        ${lastLine ? `<span class="fb-row-last">${escapeHtml(lastLine.length > 60 ? lastLine.slice(0, 60) + '…' : lastLine)}</span>` : ''}
      </button>`;
    }).join('');
    box.querySelectorAll('[data-fb-open]').forEach(el => {
      el.onclick = () => openThread(el.dataset.fbOpen);
    });
  }

  function renderThread(f) {
    const box = $('fbThread');
    const msgs = (f && f.thread) || [];
    box.innerHTML = msgs.length ? msgs.map(m => `
      <div class="reply-msg reply-${m.from === 'admin' ? 'admin' : 'user'}">
        <span class="reply-from">${m.from === 'admin' ? '站长' : '我'}</span>
        <p class="reply-text">${escapeHtml(m.text)}</p>
        <span class="reply-time">${fmtNoticeTime(m.at)}</span>
      </div>`).join('') : '<div class="reply-empty">还没有往来消息</div>';
    box.scrollTop = box.scrollHeight;
  }

  function openThread(id) {
    const f = (state.myFeedback || []).find(x => x.id === id);
    if (!f) return;
    curId = id;
    f.unread = 0;                       // 点开就算看过
    $('fbMineDot').hidden = true;
    $('fbList').hidden = true;
    $('fbDetail').hidden = false;
    $('fbDetailHead').textContent =
      `${f.type || '反馈'} · 提交于 ${new Date(f.createdAt).toLocaleString('zh-CN')}` +
      (f.status === '已处理' ? ' · 站长已回复' : ' · 等待查看');
    renderThread(f);
    $('fbReplyText').value = '';
    setTimeout(() => $('fbReplyText').focus(), 60);
  }

  tabForm.onclick = () => setView('form');
  tabMine.onclick = async () => {
    setView('mine');
    $('fbList').innerHTML = '<div class="notice-empty">加载中…</div>';
    await fbLoadMine(false);          // 打开就算看过：未读标记清掉
    renderList();
    $('fbMineDot').hidden = true;     // 列表里的「N 条新」还留着提示，标签上的红点可以灭了
    fbRefreshDot();
  };
  $('fbBack').onclick = () => { curId = ''; renderList(); };

  $('feedbackBtn').onclick = () => openFeedback();
  $('closeFeedback').onclick = closeFeedback;
  bindMaskClose(modal, closeFeedback);

  // 会话里继续回复
  $('fbReplySend').onclick = async () => {
    const ta = $('fbReplyText');
    const text = ta.value.trim();
    if (!text || !curId) return;
    const btn = $('fbReplySend');
    btn.disabled = true;
    try {
      const r = await fetch('/api/feedback/' + encodeURIComponent(curId) + '/reply', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, token: fbTokenOf(curId) })
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || '发送失败');
      const f = (state.myFeedback || []).find(x => x.id === curId);
      if (f) {
        f.thread = d.thread || f.thread;
        f.lastAt = new Date().toISOString();
        f.status = '待查看';
        f.unread = 0;
      }
      ta.value = '';
      renderThread(f || { thread: d.thread });
      showToast('已发送，站长看到会回你', undefined, 'ok');
    } catch (e) { showToast(e.message, undefined, 'err'); }
    btn.disabled = false;
  };
  $('fbReplyText').onkeydown = e => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') $('fbReplySend').onclick();
  };

  // 滚动时收起右下角悬浮球（装到桌面 / 小程序 / 反馈）：它们固定压在右下角，滚动中会盖住卡片右下角的分享/收藏按钮。
  // 三颗现在同属 .fab-stack，整组一起淡出；没有容器的旧页面退回逐颗隐藏。
  // 停止滚动 1.2 秒后再浮出；弹窗锁滚动期间不会触发 window scroll，悬浮球保持可见。
  // 滚动导航（回顶部 / 去底部两颗小圆钮）跟它们共用这套「滚动中淡出」。
  let fabHideTimer = null;
  let navHideTimer = null;
  const scrollNav = $('scrollNav');
  const updateScrollNav = () => {
    if (!scrollNav) return;
    const doc = document.documentElement;
    const max = doc.scrollHeight - window.innerHeight;
    const y = window.scrollY || doc.scrollTop || 0;
    const far = Math.max(window.innerHeight * 1.2, 700);
    const long = max > far * 1.4;   // 页面不够长就不给按钮，点了也没意义
    scrollNav.classList.toggle('show-top', long && y > far);
    scrollNav.classList.toggle('show-bottom', long && max - y > far);
  };
  window.addEventListener('scroll', () => {
    const stack = $('fabStack');
    const fabs = stack ? [stack] : document.querySelectorAll('.feedback-fab, .mini-fab, .install-fab');
    if (fabs.length) {
      fabs.forEach(f => f.classList.add('fab-hidden'));
      clearTimeout(fabHideTimer);
      fabHideTimer = setTimeout(() => fabs.forEach(f => f.classList.remove('fab-hidden')), 1200);
    }
    if (scrollNav) {
      scrollNav.classList.add('fab-hidden');
      clearTimeout(navHideTimer);
      navHideTimer = setTimeout(() => { scrollNav.classList.remove('fab-hidden'); updateScrollNav(); }, 1200);
    }
  }, { passive: true });
  window.addEventListener('resize', updateScrollNav, { passive: true });
  if (scrollNav) {
    updateScrollNav();
    $('scrollTopBtn').onclick = () => window.scrollTo({ top: 0, behavior: 'smooth' });
    $('scrollBottomBtn').onclick = () => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'smooth' });
  }

  // 页脚等处的 /?feedback=1 链接：原地开弹窗，不整页跳转（跳转会把滚动位置丢回顶部）
  document.addEventListener('click', e => {
    const a = e.target.closest && e.target.closest('a[href*="feedback=1"]');
    if (!a) return;
    e.preventDefault();
    history.replaceState(null, '', zmUrl('/?feedback=1'));
    openFeedback();
  });

  // 页脚「合作洽谈」等按钮：打开反馈弹窗并预选类型、替换提示语（「申请友链」独立成弹窗，见 setupFriendApply）
  document.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('[data-fb]');
    if (!b) return;
    e.preventDefault();
    openFeedback({ type: b.dataset.fb, hint: b.dataset.fbHint || '', title: b.dataset.fbTitle || '', tabText: b.dataset.fbTabText || '', content: b.dataset.fbContent || '' });
  });

  // 商务投放入口（/ads 页各「留资」按钮，2026-12-25）：先弹站长微信二维码，客户扫码加好友直接聊；
  // 弹窗里「不方便扫码」那颗带 data-fb，走上面的反馈委托填表，留在同一栈里可关回二维码。
  const adwxModal = $('adwxModal');
  if (adwxModal) {
    const closeAdwx = () => hideModal(adwxModal);
    $('closeAdwx').onclick = closeAdwx;
    bindMaskClose(adwxModal, closeAdwx);
    adwxModal.querySelectorAll('[data-fb]').forEach(b => b.addEventListener('click', () => hideModal(adwxModal)));
    document.addEventListener('click', e => {
      const b = e.target.closest && e.target.closest('[data-adwx]');
      if (!b) return;
      e.preventDefault();
      showModal(adwxModal);
    });
  }

  // 待审作品咨询弹窗（2026-12-25 站长）：「我的作品」待审行显示「待审核」，点开弹站长微信二维码；
  // 二维码与 /ads 投放弹窗同源 /promo-icons/zm94-group-qr.jpg，备注「审核」。
  const reviewWxModal = $('reviewWxModal');
  if (reviewWxModal) {
    const closeReviewWx = () => hideModal(reviewWxModal);
    $('closeReviewWx').onclick = closeReviewWx;
    bindMaskClose(reviewWxModal, closeReviewWx);
    reviewWxModal.querySelectorAll('[data-fb]').forEach(b => b.addEventListener('click', closeReviewWx));
    document.addEventListener('click', e => {
      if (!(e.target.closest && e.target.closest('[data-review-wx]'))) return;
      e.preventDefault();
      showModal(reviewWxModal);
    });
  }

  form.addEventListener('submit', async e => {
    e.preventDefault();
    const btn = $('feedbackSubmit');
    const content = form.content.value.trim();
    if (content.length < 5) { showToast('多写两句吧，至少 5 个字', undefined, 'err'); return; }
    btn.disabled = true;
    const old = btn.textContent;
    btn.textContent = '提交中…';
    try {
      const res = await fetch('/api/feedback', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: form.type.value, content, contact: form.contact.value.trim() })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || '提交失败');
      form.reset();
      // 本机留底：游客靠它回来看回复（登录用户也会按账号查到）
      if (data.id && data.token) fbStoreAdd({ id: data.id, token: data.token, createdAt: new Date().toISOString() });
      await fbLoadMine(true);
      if (data.id && !(state.myFeedback || []).some(x => x.id === data.id)) {
        // 服务端还没回来的兜底：先把刚提交的这条摆进列表
        state.myFeedback.unshift({
          id: data.id, type: form.type.value || '反馈', content, status: '待查看',
          createdAt: new Date().toISOString(), lastAt: new Date().toISOString(),
          thread: [{ from: 'user', fromName: '我', text: content, at: new Date().toISOString() }], unread: 0
        });
      }
      showToast(data.message || '收到啦，谢谢你的反馈！', undefined, 'err');
      setView('mine');
      if (data.id) openThread(data.id);
    } catch (err) {
      showToast(err.message, undefined, 'err');
    } finally {
      btn.disabled = false;
      btn.textContent = old;
    }
  });

  // 支持 /?feedback=1 直接打开（SEO 页底部入口用）
  if (new URLSearchParams(location.search).get('feedback') === '1') {
    setTimeout(() => openFeedback(), 300);
  }
}

// ---------- 安装到桌面（PWA） ----------
// Chrome/Edge/安卓会派发 beforeinstallprompt，攒起来给「一键安装」按钮用；
// iOS Safari 不派发，只能走扫码 + 手动添加到主屏幕的指引
// 站头「更多」下拉（2026-11-26 参考图复刻）。
// 菜单内容由服务端从 site-shell.html 注入，这里只管开合；小程序按钮的 onclick
// 仍由 setupInstall 里的 .hero-mini-open 委托绑定，二者互不干扰。
function setupNavMore() {
  const wrap = $('navMore'), btn = $('navMoreBtn'), menu = $('navMoreMenu');
  if (!wrap || !btn || !menu) return;
  const close = (refocus) => {
    if (menu.hidden) return;
    menu.hidden = true;
    btn.setAttribute('aria-expanded', 'false');
    wrap.classList.remove('is-open');
    if (refocus) btn.focus();
  };
  btn.onclick = (e) => {
    e.stopPropagation();
    const open = menu.hidden;
    menu.hidden = !open;
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    wrap.classList.toggle('is-open', open);
  };
  menu.addEventListener('click', e => { if (e.target.closest('.nav-menu-item')) close(); });
  document.addEventListener('click', e => { if (!wrap.contains(e.target)) close(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') close(true); });
}

let installPromptEvent = null;
window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  installPromptEvent = e;
});

function setupInstall() {
  const modal = $('installModal');
  if (!modal) return;

  // 2026-12-22：已经装到桌面 / 在安卓 APP 里就别再打扰，藏起右下角浮标，页脚入口保留。
  // 判断统一走 zmInstalledClient()：认 dm_cli=app/pwa（安卓原生桥 / PWA），并兜底
  // display-mode / navigator.standalone——原来的判断只认 standalone，安卓 APP 漏藏。
  if (zmInstalledClient()) {
    const fab = $('installFab');
    if (fab) fab.style.display = 'none';
  }

  function openInstall() {
    // 二维码指向当前站点地址（取 location.origin），扫码直达。
    // 弹窗立刻出来，二维码库在后台拉——不为了一张码让用户对着空白等网络。
    const box = $('installQrBox');
    if (!box.dataset.done) {
      ensureScript('/vendor/qrcode.js', 'qrcode').then(ok => {
        if (!ok || typeof qrcode !== 'function') {
          box.innerHTML = '<div class="install-qr-err">二维码没加载出来，直接复制下面的链接也可以</div>';
          return;
        }
        try {
          const qr = qrcode(0, 'M');
          qr.addData(location.origin);
          qr.make();
          box.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 0 });
          box.dataset.done = '1';
        } catch { box.innerHTML = '<div class="install-qr-err">二维码生成失败，直接在浏览器输入网址也可以</div>'; }
      });
    }
    // 一键安装入口下线（2026-11-08）：不再亮「一键安装」，引导改为去小程序（见页脚与弹窗底部横幅）。
    // beforeinstallprompt 仍照常攒着、onclick 逻辑留着，哪天要恢复只改这一行。
    const native = $('installNative');
    native.style.display = 'none';
    native.onclick = async () => {
      if (!installPromptEvent) return;
      installPromptEvent.prompt();
      try {
        const { outcome } = await installPromptEvent.userChoice;
        if (outcome === 'accepted') showToast('装好了，桌面见', undefined, 'ok');
      } catch { /* 用户关闭选择框，不用管 */ }
      installPromptEvent = null;
      native.style.display = 'none';
    };
    showModal(modal);
  }
  function closeInstall() { hideModal(modal); }

  // 右下角浮标 + 页脚入口，两处都能打开
  document.addEventListener('click', e => {
    const a = e.target.closest && e.target.closest('#installEntry, #installFab');
    if (!a) return;
    e.preventDefault();
    openInstall();
  });

  // 复制链接：发给电脑上的自己 / 微信里长按粘贴，去手机浏览器装
  $('installCopyLink').onclick = async () => {
    try {
      await navigator.clipboard.writeText(location.origin);
      showToast('链接已复制，去手机浏览器打开就能装', undefined, 'ok');
    } catch {
      // 剪贴板 API 被拒（非 HTTPS / 旧浏览器）的兜底
      const ta = document.createElement('textarea');
      ta.value = location.origin;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); showToast('链接已复制，去手机浏览器打开就能装', undefined, 'ok'); }
      catch { showToast('复制没成功，直接在浏览器输入网址也可以', undefined, 'err'); }
      ta.remove();
    }
  };

  $('closeInstall').onclick = closeInstall;
  $('installKnow').onclick = closeInstall;
  bindMaskClose(modal, closeInstall);

  // 小程序弹窗：和 PWA 指引互切，一次只开一个
  const mini = $('miniModal');
  if (mini) {
    const openMini = () => { hideModal(modal); showModal(mini); };
    const closeMini = () => hideModal(mini);
    $('openMiniModal').onclick = openMini;
    // 页脚「小程序版体验更佳」：同一个小程序弹窗，里面就是本站小程序码
    const footerMini = $('footerMiniLink');
    if (footerMini) footerMini.onclick = openMini;
    // hero 一句话里的「小程序版更顺手」：PC 在副标题、手机在定位文案行，同一个弹窗
    document.querySelectorAll('.hero-mini-open').forEach(n => { n.onclick = openMini; });
    // 编年史「小程序正式上架」条目里的「扫码即达」：点了也开这一个小程序弹窗
    document.querySelectorAll('.chron-mini-open').forEach(n => { n.onclick = openMini; });
    // 右下角「小程序」浮标：直接开小程序弹窗，不用先经过安装弹窗
    $('miniFab').onclick = openMini;
    $('closeMini').onclick = closeMini;
    $('miniKnow').onclick = closeMini;
    bindMaskClose(mini, closeMini);
    $('miniToInstall').onclick = () => { closeMini(); openInstall(); };
  }

  // 落笔成画（2026-11-23）：header 导航 + 小住客面板共用 .paint-open。
  // 默认零加载：iframe 平时不带 src，第一次点开才灌 /paint；收起后卸掉，回到零开销。
  // 纸面层 z-index 低于各弹窗，header 保持可见可点——画是从 header 底下长出来的。
  const paintLayer = $('paintLayer');
  // 落笔成画打开提速（2026-11-28）：鼠标悬停/键盘聚焦入口就先把 /paint 和书法字体
  // 拉进浏览器缓存，点开时 iframe 直接命中，首屏也不会先出楷体再跳成马体。
  // 桌面才做：移动端没有 hover，不做无谓的 3MB 下载。真正没预取到也不影响，照常加载。
  // 2026-12-11 站长下架落笔成画与整站壁纸：入口已删，预取只认 .paint-open——
  // 别再挂 .decor-btn：那颗圆钮 2026-12-15 起换成头栏搜索图标，指着它预取 3MB 书法字体纯属浪费。
  let paintPrefetched = false;
  const prefetchPaint = () => {
    if (paintPrefetched) return;
    paintPrefetched = true;
    const bg = (getComputedStyle(document.documentElement).getPropertyValue('--bg') || '').trim();
    const url = '/paint' + (/^#[0-9a-f]{6}$/i.test(bg) ? '?paper=' + encodeURIComponent(bg) : '');
    const html = document.createElement('link');
    html.rel = 'prefetch'; html.href = url; document.head.appendChild(html);
    const font = document.createElement('link');
    font.rel = 'preload'; font.as = 'font'; font.type = 'font/woff2';
    font.href = '/fonts/MaShanZheng-Regular.woff2'; font.crossOrigin = 'anonymous';
    document.head.appendChild(font);
  };
  document.addEventListener('mouseover', e => {
    if (e.target.closest && e.target.closest('.paint-open')) prefetchPaint();
  });
  document.addEventListener('focusin', e => {
    if (e.target.closest && e.target.closest('.paint-open')) prefetchPaint();
  });
  // 头栏快捷搜索（2026-12-15 站长定）：原调色板「外观主题」圆钮改挂搜索图标，点了直接开全站快捷搜索弹层
  // （跟任意页面按 / 同一套，复用 #searchInput）。绑定不能待在 renderAuthBox 的登录分支里，
  // 否则游客点了没反应；外观主题入口已移到 /settings 账号设置页。
  const decorBtn = $('decorBtn');
  if (decorBtn) decorBtn.onclick = () => openQuickSearch();
  // 整站壁纸入口：装扮菜单里第二项；游客点了去登录
  const siteWallEntry = $('siteWallEntry');
  if (siteWallEntry) siteWallEntry.onclick = () => openSiteWallpaperModal();
  if (paintLayer) {
    const paintFrame = $('paintFrame'), paintWp = $('paintWp'),
      paintUnwall = $('paintUnwall'), paintWall = $('paintWall');
    let paintLoaded = false, unloadTimer = 0, paintTrigger = null;
    let wallReqId = 0, wallTimer = 0;
    const finishWall = () => {
      clearTimeout(wallTimer); wallTimer = 0;
      if (paintWall) { paintWall.disabled = false; paintWall.textContent = '设为壁纸'; }
    };
    const openPaint = trigger => {
      clearTimeout(unloadTimer);   // 快速收/开时别让上一次的 about:blank 把新纸清掉
      paintTrigger = trigger || null;
      if (window.closeBotPanel) window.closeBotPanel();
      paintLayer.classList.add('on');
      paintLayer.setAttribute('aria-hidden', 'false');
      document.body.classList.add('paint-sheet-open');
      if (!paintLoaded) {
        // 纸色跟着当前主题（2026-11-25）：把 --bg 传给 /paint，纸面和站点底色一致，滑下来才没有白边
        const bg = (getComputedStyle(document.documentElement).getPropertyValue('--bg') || '').trim();
        paintFrame.onload = () => {
          if (!paintLayer.classList.contains('on')) return;
          try { paintFrame.focus({ preventScroll: true }); } catch (_) { paintFrame.focus(); }
        };
        paintFrame.src = '/paint' + (/^#[0-9a-f]{6}$/i.test(bg) ? '?paper=' + encodeURIComponent(bg) : '');
        paintLoaded = true;
      } else {
        try { paintFrame.focus({ preventScroll: true }); } catch (_) {}
      }
    };
    const closePaint = () => {
      if (!paintLayer.classList.contains('on')) return;
      paintLayer.classList.remove('on');
      paintLayer.setAttribute('aria-hidden', 'true');
      document.body.classList.remove('paint-sheet-open');
      // 过渡完再卸 iframe：画不占内存，下次打开是一张新纸（「换纸」本来就是常态）
      clearTimeout(unloadTimer);
      unloadTimer = setTimeout(() => {
        if (paintLayer.classList.contains('on')) return;
        paintFrame.src = 'about:blank'; paintLoaded = false;
      }, 420);
      if (paintTrigger && document.contains(paintTrigger)) {
        try { paintTrigger.focus({ preventScroll: true }); } catch (_) {}
      }
      paintTrigger = null;
    };
    document.addEventListener('click', e => {
      const t = e.target.closest && e.target.closest('.paint-open');
      if (!t) return;
      e.preventDefault();
      paintLayer.classList.contains('on') ? closePaint() : openPaint(t);
    });
    $('paintClose').onclick = closePaint;
    // 焦点不在 iframe 里时（比如刚点开、还没 load），Esc 也能收笔；iframe 内 Esc 仍是换纸。
    // 若此时有更高层的弹窗抢着焦点，别连它一起收掉——只处理纸面自己 / 触发按钮 / body。
    document.addEventListener('keydown', e => {
      if (e.key !== 'Escape' || !paintLayer.classList.contains('on')) return;
      const ae = document.activeElement;
      if (ae && ae !== document.body && !paintLayer.contains(ae) && ae !== paintTrigger) return;
      closePaint();
    }, true);
    // 开着纸面时点了站内链接（头部导航 / 页脚 / 正文里都有）：先收纸再走路由。
    // 捕获阶段跑在路由劫持之前；头部里除了「落笔成画」自己的按钮，其它一律收纸。
    document.addEventListener('click', e => {
      if (!paintLayer.classList.contains('on')) return;
      const hit = e.target.closest && (e.target.closest('a[data-nav]') ||
        (e.target.closest('.site-header') && !e.target.closest('.paint-open')));
      if (hit) closePaint();
    }, true);

    // 壁纸（2026-11-23）：「设为壁纸」在纸面右上角——点一下发指令进纸面（paint.html 合成回传），
    // 收到 dataURL 存 localStorage 铺 #paintWp。
    // 那层 z-index:-1 + pointer-events:none，纯背景不挡任何点击；卡片白底自动盖住，
    // aurora 光斑由 body.paint-wp 淡出，画就在首屏露出来。取消壁纸 = 清存储回到原来的底。
    // 2026-11-25：壁纸从「不透明白纸 JPEG」换成「透明墨层 WebP」，存储 key 升一版；
    // 旧值必须主动清掉，否则回访者看到的还是白底图，会以为没改。
    // 2026-11-27：请求带 id + busy 态 + 15s 兜底；子页编码失败也会回执，按钮不会假死。
    const WP_KEY = 'dm_paint_wp2', WP_KEY_OLD = 'dm_paint_wp';
    const applyWp = data => {
      paintWpActive = !!data;
      if (!data) {
        paintWp.hidden = true; paintWp.style.backgroundImage = '';
        document.body.classList.remove('paint-wp');
        syncWallpaperChrome();
        return;
      }
      paintWp.style.backgroundImage = `url("${data}")`;
      paintWp.hidden = false;
      document.body.classList.add('paint-wp');
      syncWallpaperChrome();
    };
    clearPaintWpFn = () => {
      try { localStorage.removeItem(WP_KEY); } catch { /* 存储被禁就当没壁纸 */ }
      applyWp(null);
    };
    try {
      // 2026-12-11 站长下架整站背景（落笔成画墨层 / 账号壁纸），入口一并撤了。
      // 老访客 localStorage 里可能还压着几百 KB 的 dataURL 墨层，别再在首屏解码铺出来，直接清掉。
      localStorage.removeItem(WP_KEY_OLD);
      localStorage.removeItem(WP_KEY);
    } catch { /* 存储被禁就当没壁纸 */ }
    if (paintWall) paintWall.onclick = () => {
      if (!paintLoaded || paintWall.disabled) return;   // 纸还没灌进来，没什么可设
      wallReqId++;
      paintWall.disabled = true; paintWall.textContent = '生成中…';
      clearTimeout(wallTimer);
      wallTimer = setTimeout(() => {
        finishWall(); showToast('生成慢了点，再点一次试试', undefined, 'err');
      }, 15000);
      try {
        paintFrame.contentWindow.postMessage({ type: 'dm-paint-wall-req', id: wallReqId }, location.origin);
      } catch (_) {
        finishWall(); showToast('这张画没能生成壁纸，再试一次', undefined, 'err');
      }
    };
    if (paintUnwall) paintUnwall.onclick = () => {
      // 现在铺的是账号壁纸就走接口取消；否则还是清本机那张墨层
      if (SITE_WALL_KEY) { saveSiteWallpaper(''); return; }
      clearPaintWpFn();
      showToast('壁纸取消了，换回原来的底', undefined, 'ok');
    };
    window.addEventListener('message', e => {
      if (e.origin !== location.origin || e.source !== paintFrame.contentWindow) return;
      const d = e.data; if (!d) return;
      if (d.type === 'dm-paint-wall-fail') {
        if (d.id && d.id !== wallReqId) return;
        finishWall(); showToast('这张画没能生成壁纸，再试一次', undefined, 'err'); return;
      }
      if (d.type !== 'dm-paint-wallpaper' || !d.data) return;
      if (d.id && d.id !== wallReqId) return;
      try { localStorage.setItem(WP_KEY, d.data); }
      catch { finishWall(); showToast('这张画太大存不下，换个简单点的画面再试', undefined, 'err'); return; }
      // 一次只留一张：这张画上墙，账号里那张实景壁纸就得退掉（失败也不影响本机这张）
      if (SITE_WALL_KEY) {
        SITE_WALL_KEY = '';
        document.body.classList.remove('site-wallpaper');
        const layer = $('siteWallpaper');
        if (layer) { layer.hidden = true; layer.style.backgroundImage = ''; }
        syncWallpaperChrome(); syncSiteWallPick();
        if (state.user) fetch('/api/me/site-wallpaper', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ wallpaper: '' })
        }).then(r => r.json()).then(x => {
          if (state.user) state.user.siteWallpaper = '';
          saveMeSnapshot();
        }).catch(() => {});
      }
      applyWp(d.data); finishWall();
      showToast('设好了，这就是站里的壁纸', undefined, 'ok');
    });
  }

  // 独立开发者产品交流村（?group=1 弹窗；2026-12-24 起站头「更多」已无「公众号」入口，
  // 造梦星选公众号整体下线，改由 /promo-icons/zm94-group-qr.jpg 静态贴在首页/榜单/创造者/合集底部）。
  // document 委托照顾「关于本站」克隆的页脚/站头，?group=1 照顾不引 app.js 的独立页。
  const group = $('groupModal');
  if (group) {
    // 群码/有效期后台可配（后台「进群二维码」tab）：一次会话只拉一次，打开弹窗时覆盖内置兜底
    let groupCfgP = null;
    const applyGroupCfg = cfg => {
      if (!cfg) return;
      const img = $('groupQrImg'); if (img && cfg.qr) img.src = cfg.qr;
      const exp = $('groupExpire');
      if (exp) {
        const wrap = exp.closest('.wxgroup-expire');
        if (cfg.expire) { if (wrap) wrap.style.display = ''; exp.textContent = cfg.expire + ' 前有效'; }
        else if (wrap) wrap.style.display = 'none';   // 后台清空有效期 = 不展示这句，别留旧日期误导人
      }
    };
    const openGroup = () => {
      hideModal(modal); if (mini) hideModal(mini); showModal(group);
      if (!groupCfgP) groupCfgP = fetch('/api/group-config').then(r => r.ok ? r.json() : null).catch(() => null);
      groupCfgP.then(applyGroupCfg);
    };
    const closeGroup = () => hideModal(group);
    document.addEventListener('click', e => { if (e.target.closest('[data-group-open]')) openGroup(); });
    $('closeGroup').onclick = closeGroup;
    $('groupKnow').onclick = closeGroup;
    bindMaskClose(group, closeGroup);
    if (new URLSearchParams(location.search).has('group')) setTimeout(openGroup, 0);
  }
}

// ---------- PWA 安装奖励 ----------
// 在已添加到主屏幕的 App（standalone）里打开且已登录，一次性领 200 盏灯火。
// 服务端保证每账号只发一次：重复调用返回 already:true，前端静默不弹提示。
function isStandalonePwa() {
  // 安卓/桌面 Chrome 看显示模式；iOS Safari 加到主屏后 navigator.standalone 为 true
  return (window.matchMedia && (window.matchMedia('(display-mode: standalone)').matches
    || window.matchMedia('(display-mode: minimal-ui)').matches))
    || window.navigator.standalone === true;
}
async function claimPwaBonus() {
  if (!isStandalonePwa() || !state.user) return;
  try {
    const r = await (await fetch('/api/me/pwa-bonus', { method: 'POST' })).json();
    if (r && r.ok && !r.already && r.reward) {
      // 延后 2 秒再提示：新用户常带着「你有 N 条新消息」的 toast，别把它顶掉
      setTimeout(() => showToast(`用桌面图标打开成功，送你 ${r.reward} 盏灯火`, 5000, 'ok'), 2000);
    }
  } catch { /* 离线或失败不领，下次用桌面图标打开再试 */ }
}

// ---------- 站外灵感：链滴 AI 精选 ----------
// 只渲染标题 / 作者 / 热度 + 原文链接（后端已砍掉正文）；Token 没配时整块隐藏。
// 链滴文档禁止「以内容填充为目的」，所以这里定位是延伸阅读：卡片自带来源标注，
// 全部 nofollow + 新窗口，不把对方内容留在本站，也不给它带 SEO 权重。
async function loadLd246Ai() {
  const sec = $('ld246Section');
  if (!sec) return;
  try {
    const r = await fetch('/api/ld246/ai', { cache: 'no-store' });
    if (!r.ok) return;
    const d = await r.json();
    if (!d.enabled || !Array.isArray(d.items) || !d.items.length) return;
    const grid = $('ld246Grid');
    grid.innerHTML = d.items.map(x => {
      const t = Number(x.at) || 0;
      const when = t ? formatDate(t > 1e12 ? t : t * 1000) : '';
      const meta = [x.author || '链滴用户', x.comments ? x.comments + ' 回帖' : '', when].filter(Boolean).join(' · ');
      const tags = (x.tags || []).length ? '<span class="ld246-tags">' + escapeHtml(x.tags.join(' / ')) + '</span>' : '';
      // 2026-12-01：审计要「外链加 rel 与视觉标识」。rel 早就是 noopener/nofollow/noreferrer 三件套，
      // 缺的是让人一眼看出「点开会跳去站外」——meta 行末尾补一个淡色 ↗ + 卡片 title，纯提示、不改布局。
      return '<a class="ld246-card" href="' + escapeHtml(x.url) + '" target="_blank" rel="noopener nofollow noreferrer" title="站外链接：在新窗口打开链滴原文">'
        + '<span class="ld246-title">' + escapeHtml(x.title) + '</span>'
        + '<span class="ld246-meta">' + escapeHtml(meta) + ' <span class="ld246-ext" aria-hidden="true">↗</span></span>'
        + tags + '</a>';
    }).join('');
    if (grid.childElementCount) sec.hidden = false;
  } catch { /* 站外数据取不到就静默，绝不影响站内浏览 */ }
}

// ---------- 逛逛标签条（2026-12-09） ----------
// 首页「随便逛逛」+ 发现页上方各一条：两行标签，每个可「关注 / 不再提示」。
// 关注 → 复用 /api/tags/:key/follow（服务端让登录用户取卡时命中关注标签的作品加权，TAG_FOLLOW_BOOST）；
// 不再提示 → 只 POST /api/tags/:key/dismiss 落库，前端展示和推荐都不变，仅轻提示（站长 2026-12-09 口径）。
// 2026-12-09 站长定：标签每天换一批（不是每次刷新都换）——导航入口要稳定，否则刚看中的标签
// 一刷新就没了；每天一换既有新鲜感又不会躁。用北京时间日期当种子，同一天所有人看到同一批。
// 防 TDZ：本段是拼接后文件的后半。下面这些 async 函数只在 route 之后调用，绝不能在首屏同步阶段
// (01-core 的 syncSortToggle) 里同步跑；状态一律挂 window，不依赖本段模块级 const。
window.__wtagData = window.__wtagData || null;   // 缓存 /api/tags 候选池，跨首页/发现页复用

// 整条标签导航的显隐（2026-12-10）：点头部「不再展示」记在本机，账号设置页可恢复。
// 只管这一条导航露不露面，不改关注、不 POST dismiss、不影响推荐；游客也能用。
// 隐私模式写不进 localStorage 时用内存兜底，至少本次会话里不会刚藏上又冒出来。
const WTAG_HIDDEN_KEY = 'dm_wtag_strip_hidden';
// 2026-12-16 站长要求：全站去掉「按标签逛逛」整条导航（首页 + 发现页），对所有访客生效。
// 让显隐判定恒为真，两处渲染入口原有的 hidden 判断就会短路，连标签接口都不拉。
// 若要恢复，删掉下面这行 return、还原 05-pages.js 的设置开关即可（备份见 .bak-wtagoff-20261216）。
function wtagStripHidden() {
  return true;
}
function setWtagStripHidden(v) {
  window.__wtagStripHiddenMem = !!v;
  try {
    if (v) localStorage.setItem(WTAG_HIDDEN_KEY, '1');
    else localStorage.removeItem(WTAG_HIDDEN_KEY);
  } catch { /* 存不住就只认本次会话，恢复按钮照样有效 */ }
}
function hideWtagStrip() {
  setWtagStripHidden(true);
  document.querySelectorAll('.wtag-strip').forEach(h => { h.hidden = true; });
  showToast('已隐藏「按标签逛逛」，可在账号设置里恢复', undefined, 'ok');
}
function restoreWtagStrip() {
  setWtagStripHidden(false);
  showToast('已恢复展示「按标签逛逛」', undefined, 'ok');
}

// 从两条标签条里当场摘掉一个标签（2026-12-11）：关注 / 点 × 之后立刻生效，
// 不等明天重画，也不整条重绘——重绘会把其余十几个标签一起换掉，点一下换一批太跳。
// 缓存里的 following / dismissed 由调用方同步写，下次 pickDailyTags 会自己过滤掉。
function wtagDropChip(key) {
  if (!key) return;
  document.querySelectorAll('.wtag-grid').forEach(grid => {
    let hit = false;
    Array.prototype.forEach.call(grid.querySelectorAll('.wtag'), chip => {
      if (chip.dataset.key === key) { chip.remove(); hit = true; }
    });
    if (!hit) return;
    // 全被摘空（极端：关注了当天这一批全部）：整条收起，别留一个只有标题的空壳
    if (!grid.childElementCount) {
      const host = grid.closest('.wtag-strip');
      if (host) host.hidden = true;
      return;
    }
    fitWtagGrid(grid);   // 少一格后按新宽度重算能放几列
  });
}

// 登录 / 退出后作废候选池：游客态拉到的 following / dismissed 全是 false，
// 不作废的话登录完标签条还挂着「+ 关注」，把刚关注过的又画一遍（2026-12-11 关注即隐藏的配套）。
function resetWtagCache() {
  window.__wtagData = null;
  document.querySelectorAll('.wtag-strip').forEach(h => { delete h.dataset.painted; });
}

async function ensureWtagData() {
  if (window.__wtagData) return window.__wtagData;
  try {
    // 拉热度前 60 作为候选池（服务端 limit 上限 60），本地按日期种子洗牌选 16 个展示。
    // 不直接让服务端返回 16：那样每天都是同一批最热门的，没有轮换。
    const d = await (await fetch('/api/tags?limit=60', { cache: 'no-store' })).json();
    window.__wtagData = Array.isArray(d.items) ? d.items : [];
  } catch { window.__wtagData = []; }
  return window.__wtagData;
}

// 北京时间自然日 YYYY-MM-DD：不能用本地时区，否则同一时刻不同时区的用户看到不同批次。
function wtagDayKey() {
  const d = new Date(Date.now() + 8 * 3600 * 1000);
  return d.toISOString().slice(0, 10);
}
function wtagSeed(s) {
  let h = 2166136261;                              // FNV-1a，比 charCode 求和分布均匀
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
// 「换一批」的偏移：只存在本页内存，刷新就归零（回到当天那批），跨天也归零。
// 站长 2026-12-09 口径：手动换一批是临时的「再来一组」，不是永久改掉每天的口径。
window.__wtagBatchOffset = 0;
function wtagBatchDay() {
  const day = wtagDayKey();
  if (window.__wtagBatchDay !== day) { window.__wtagBatchDay = day; window.__wtagBatchOffset = 0; }
  return day;
}
// 从候选池里按「日期 + 换一批偏移」确定性洗牌，最多取 16 个（8 列 × 2 行）；
// 实际展示几个由 fitWtagGrid() 按容器宽度决定——放不下的整列收起，不出滚动条。
// day/offset 参数只给自测用：传不同值能在同一天验证批次真的会换，生产不传。
function pickDailyTags(items, day, offset) {
  // 2026-12-11 站长：「关注了的标签就不用展示在这里了」。这条导航是用来发现新题材的，
  // 已关注 = 已经在跟了，再占一格只是重复；自己点过 × 的同样不再入选，跟轻提示的承诺对上。
  const pool = (items || []).filter(t => t && t.name && t.count >= 3 && !t.following && !t.dismissed);
  // 线上 600+ 标签里一半只有 1 件作品，抽出来全是冷门；count>=3 才够当导航入口。
  const seedDay = day || wtagBatchDay();
  const seedOff = Number.isFinite(offset) ? offset : window.__wtagBatchOffset;
  let x = wtagSeed(seedDay + '#' + seedOff);   // 偏移参与种子：点一次换一批，但同一天同一批可复现
  const a = pool.slice();
  for (let i = a.length - 1; i > 0; i--) {           // Fisher-Yates，种子来自日期
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0; // LCG
    const j = x % (i + 1);
    const tmp = a[i]; a[i] = a[j]; a[j] = tmp;
  }
  const picked = a.slice(0, 16);
  // 2026-12-11：原来这里会把「已关注」的标签钉住最多 2 个，现在关注即隐藏，钉住的口子一并撤掉。
  return picked.sort((p, q) => q.count - p.count);   // 展示按热度排，选谁由日期决定
}

function wtagChipHtml(t) {
  const name = tagEsc(t.name);
  const on = !!t.following;
  return '<span class="wtag" data-key="' + tagEsc(t.key) + '">'
    + '<a class="wtag-name" href="' + tagHref(t.key) + '" data-nav title="看「' + name + '」下的作品">' + name + '</a>'
    + '<button type="button" class="wtag-follow' + (on ? ' is-on' : '') + '" data-wtag-follow="' + tagEsc(t.key) + '">' + (on ? '已关注' : '+ 关注') + '</button>'
    + '<button type="button" class="wtag-x" data-wtag-dismiss="' + tagEsc(t.key) + '" title="不再提示这个标签" aria-label="不再提示">×</button>'
    + '</span>';
}

// 自适应：两行列向排布，只留容器宽度放得下的整列；放不下的不滚动、直接收起。
// 2026-12-09 站长看了截图定的：横向滚动条碍眼，宁可少展示几个标签。
// 列宽按 grid 的一对 item 量（max-content 取决于标签名长度，不能写死列数）；
// 重绘/换一批/关注按钮文字变化/窗口缩放都会重算，隐藏宿主时先跳过（宽度为 0）。
function fitWtagGrid(grid) {
  if (!grid || !grid.clientWidth) return;
  let chips = Array.prototype.slice.call(grid.querySelectorAll('.wtag'));
  if (!chips.length) return;
  // 2026-12-11：原来这里先把「已关注」的挪到最前免得被裁掉；关注即隐藏后不会再有这种 chip。
  chips.forEach(c => { c.style.display = ''; });   // 先全放开再量，避免上次收起的残留影响
  const gap = parseFloat(window.getComputedStyle(grid).columnGap) || 10;
  const avail = grid.clientWidth;
  let used = 0, keep = 0;
  for (let i = 0; i < chips.length; i += 2) {
    const hasPair = i + 1 < chips.length;
    const w = hasPair ? Math.max(chips[i].offsetWidth, chips[i + 1].offsetWidth) : chips[i].offsetWidth;
    const need = w + (keep ? gap : 0);
    if (keep && used + need > avail) break;
    used += need;
    keep += hasPair ? 2 : 1;
  }
  if (!keep) keep = Math.min(2, chips.length);      // 再窄也至少留一列，避免整条空白
  chips.forEach((c, i) => { c.style.display = i < keep ? '' : 'none'; });
}

// 渲染到某个宿主容器。候选池为空就整条收起，不留空壳。
function paintWtagStrip(host, items) {
  if (!host) return;
  const list = pickDailyTags(items);                // 每天一批，见上面的种子洗牌
  if (!list.length) { host.innerHTML = ''; host.hidden = true; return; }
  host.hidden = false;
  // 给用户写清楚轮换规则：埋头写「每天更新」+ 悬停看详细说明（站长 2026-12-09 要求）。
  // 结尾放「换一批」：站长当天追加——不想等明天的人点一下就再看一组（临时的，刷新归零）。
  host.innerHTML = '<div class="wtag-head"><span class="wtag-title">按标签逛逛'
    + '<span class="wtag-note" title="默认每天换一批；点『换一批』马上再看一组；已关注或点过 × 的标签不再出现在这里，可在『全部标签』里管理关注">每天更新</span></span>'
    + '<span class="wtag-head-right">'
    + '<button type="button" class="wtag-refresh" data-wtag-refresh>⟳ 换一批</button>'
    + '<a class="wtag-all" href="/tags" data-nav>全部标签 ›</a>'
    + '<button type="button" class="wtag-hide" data-wtag-hide title="收起整条标签导航，可在账号设置里恢复">不再展示</button></span></div>'
    + '<div class="wtag-grid">' + list.map(wtagChipHtml).join('') + '</div>';
  host.querySelectorAll('[data-wtag-follow]').forEach(btn => { btn.onclick = () => wtagToggleFollow(btn); });
  host.querySelectorAll('[data-wtag-dismiss]').forEach(btn => { btn.onclick = () => wtagDismiss(btn); });
  const refresh = host.querySelector('[data-wtag-refresh]');
  if (refresh) refresh.onclick = () => wtagRefresh();
  const hide = host.querySelector('[data-wtag-hide]');
  if (hide) hide.onclick = hideWtagStrip;
  const grid = host.querySelector('.wtag-grid');
  fitWtagGrid(grid);
  // 宿主刚插入 DOM/刚取消 hidden 时首帧可能量到 0，下一帧再兜一次。
  if (grid) window.requestAnimationFrame(() => fitWtagGrid(grid));
}

// 「换一批」：偏移 +1 后重画。首页 + 发现页可能同时在 DOM 里，两条一起换，别只换看到的那条。
function wtagRefresh() {
  window.__wtagBatchOffset = (window.__wtagBatchOffset || 0) + 1;
  document.querySelectorAll('.wtag-strip').forEach(host => {
    paintWtagStrip(host, window.__wtagData);
  });
}

async function wtagToggleFollow(btn) {
  if (!state.user) { openAuth('login'); return; }
  if (btn.disabled) return;
  const key = btn.dataset.wtagFollow;
  const on = btn.classList.contains('is-on');
  // 记住标签名：「已关注」后 chip 会被摘掉，拿不到 DOM 了（toast 还要用它说清是哪个标签）
  const chip = btn.closest('.wtag');
  const nameEl = chip && chip.querySelector('.wtag-name');
  const name = nameEl ? nameEl.textContent : key;
  btn.disabled = true;
  try {
    const r = await fetch('/api/tags/' + encodeURIComponent(key) + '/follow', { method: on ? 'DELETE' : 'POST' });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || '操作失败');
    const nowOn = !on;
    // 首页 + 发现页可能有多个同标签按钮：一起更新，别只动点到的那个
    document.querySelectorAll('[data-wtag-follow]').forEach(b => {
      if (b.dataset.wtagFollow === key) {
        b.classList.toggle('is-on', nowOn);
        b.textContent = nowOn ? '已关注' : '+ 关注';
      }
    });
    if (window.__wtagData) { const t = window.__wtagData.find(x => x.key === key); if (t) t.following = nowOn; }
    // 2026-12-11：关注即从这里移出（这条导航只放没关注的）；取关时不必插回去，下次重画自然可能再入选。
    if (nowOn) wtagDropChip(key);
    document.querySelectorAll('.wtag-grid').forEach(g => fitWtagGrid(g)); // 「+ 关注」变「已关注」会改列宽
    showToast(nowOn ? `已关注「${name}」，不再出现在这里；随便逛逛会优先推给你` : '已取消关注这个标签');
  } catch (e) { showToast(e.message || '操作失败', undefined, 'err'); }
  finally { btn.disabled = false; }
}

async function wtagDismiss(btn) {
  if (!state.user) { openAuth('login'); return; }
  if (btn.disabled) return;
  const key = btn.dataset.wtagDismiss;
  const chip = btn.closest('.wtag');
  const nameEl = chip && chip.querySelector('.wtag-name');
  const name = nameEl ? nameEl.textContent : key;
  btn.disabled = true;
  try {
    const r = await fetch('/api/tags/' + encodeURIComponent(key) + '/dismiss', { method: 'POST' });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || '操作失败');
    // 2026-12-11：以前只落库、条上纹丝不动，用户点完一脸问号（站长当场问「这是啥意思」）。
    // 现在 × 就是「这条导航里别再给我看这个标签」：本地摘掉 + 记进缓存，服务端也已落库，明天重画不会再回来。
    if (window.__wtagData) { const t = window.__wtagData.find(x => x.key === key); if (t) t.dismissed = true; }
    wtagDropChip(key);
    showToast(`已记下，「${name}」不再出现在这里`);
  } catch (e) { showToast(e.message || '操作失败', undefined, 'err'); }
  finally { btn.disabled = false; }
}

// 首页标签条：动态插在 #worksHead 前，只在「随便逛逛 + 纯列表」时露出；别的排序/搜索/筛选都收起。
function ensureHomeWtagStrip() {
  let host = document.getElementById('wanderTagStrip');
  if (host) return host;
  const head = document.getElementById('worksHead');
  if (!head || !head.parentNode) return null;
  host = document.createElement('div');
  host.id = 'wanderTagStrip';
  host.className = 'wtag-strip';
  host.hidden = true;
  head.parentNode.insertBefore(host, head);
  return host;
}

async function syncHomeWtagStrip() {
  const host = ensureHomeWtagStrip();
  if (!host) return;
  if (wtagStripHidden()) { host.hidden = true; return; }   // 用户主动收起过，连标签接口都不用拉
  // 只在首页随便逛逛的纯列表视图展示；切最新/最热、进出搜索、加筛选都藏（跟 gallery 的口径一致）
  const show = zmPath() === '/' && state.sort === 'wander' && isPlainListView() && !state.q;
  if (!show) { host.hidden = true; return; }
  if (!host.dataset.painted) {
    const items = await ensureWtagData();
    // 拉数据期间用户可能已切走（换排序 / 搜索）：回来时先确认还在 wander
    if (!(state.sort === 'wander' && isPlainListView() && !state.q)) return;
    paintWtagStrip(host, items);
    host.dataset.painted = '1';
  }
  host.hidden = false;
  fitWtagGrid(host.querySelector('.wtag-grid'));   // 上面 paint 时宿主可能还是 hidden，量不到宽度
}

// 发现页标签条：插在 #discoverView 最前，横跨全宽；进发现页就显示（发现页没有 wander 排序概念）。
// PC(.disc-pc) 与移动(.disc-m) 共用一个宿主，避免两套 DOM 重复渲染。
async function mountDiscWtagStrip() {
  const view = document.getElementById('discoverView');
  if (!view) return;
  let host = document.getElementById('discTagStrip');
  if (!host) {
    host = document.createElement('div');
    host.id = 'discTagStrip';
    host.className = 'wtag-strip';
    view.insertBefore(host, view.firstChild);
  }
  if (wtagStripHidden()) { host.hidden = true; return; }
  const items = await ensureWtagData();
  paintWtagStrip(host, items);
}

// 窗口宽度变了（转屏/拖窗口）要按新宽度重算能放几列；隐藏的宿主宽度为 0，fit 会跳过。
let wtagFitTimer = 0;
window.addEventListener('resize', () => {
  window.clearTimeout(wtagFitTimer);
  wtagFitTimer = window.setTimeout(() => {
    document.querySelectorAll('.wtag-grid').forEach(g => fitWtagGrid(g));
  }, 120);
});

// ---------- 启动 ----------