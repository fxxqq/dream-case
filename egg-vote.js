// 作品打赏（「加鸡腿」）作者投票（2026-12-23）
// ---------------------------------------------------------------------------
// 背景：详情页「给作者加鸡腿 / 点亮作品」已在本地做完，但入口先关着
// （alipay-pay.js 里 SUPPORT_PAY_ON = false）。上线前先给所有有作品的作者发站内信
// 听意见：支持 / 反对 / 无所谓，原因选填；顺带问一句「作者到手比例你怎么看」（发信时 50%，12-24 起已调整为 95%）。
// 页面：/egg-vote（独立静态页 frontend/egg-vote.html，站头走 site-shell.html 唯一源）。
// 数据：data/egg-vote.json = { votes: { [uid]: { uid, username, choice, ratio, reason, at } }, updatedAt }
//   - 一人一票、可随时改票（同 uid 覆盖）；
//   - 只有名下有作品的账号能投（口径与后台群发「有作品的用户」完全一致：
//     works.some(w => w.userId === u.id)）；未登录只能看说明和总人数，不能投；
//   - 票数只在「我投过」之后下发，免得先看到结果再跟随；原因文字不进公开接口，只在
//     站长专属的 /api/admin/egg-vote 里看。
const EGG_VOTE_FILE = 'egg-vote.json';
const EGG_VOTE_CHOICES = ['support', 'oppose', 'neutral'];
const EGG_VOTE_RATIOS = ['ok', 'low', 'high', 'unsure'];   // 作者到手比例看法（投票发起时 50%，12-24 起 95%）：合适 / 偏低 / 偏高 / 说不清
const EGG_VOTE_REASON_MAX = 200;

function registerEggVote(deps) {
  const { app, readJSON, writeJSON, currentUser, requireOwner, clientIp, rateLimit, users, works } = deps;

  let store = readJSON(EGG_VOTE_FILE, { votes: {} }) || {};
  if (!store || typeof store !== 'object') store = {};
  if (!store.votes || typeof store.votes !== 'object') store.votes = {};
  function save() {
    try { writeJSON(EGG_VOTE_FILE, store); }
    catch (e) { console.error('[saveEggVote]', e && e.message); }
  }
  function eligibleOf(u) {
    return !!u && works.some(w => w && w.userId === u.id);
  }
  function authorCount() {
    return users.filter(u => u && works.some(w => w && w.userId === u.id)).length;
  }
  function tally() {
    const t = { support: 0, oppose: 0, neutral: 0, total: 0 };
    Object.keys(store.votes).forEach(k => {
      const v = store.votes[k];
      if (v && EGG_VOTE_CHOICES.indexOf(v.choice) >= 0) { t[v.choice]++; t.total++; }
    });
    return t;
  }
  function myView(v) {
    return v ? { choice: v.choice, ratio: v.ratio || '', reason: v.reason || '', at: v.at || 0 } : null;
  }

  // 读：当前状态 + 我的投票；票数只在「我投过」之后给
  app.get('/api/egg-vote', (req, res) => {
    res.set('Cache-Control', 'no-store');
    const u = currentUser(req);
    const mine = u ? store.votes[u.id] || null : null;
    const t = tally();
    const out = { ok: true, loggedIn: !!u, author: eligibleOf(u), voted: !!mine, total: t.total };
    if (mine) { out.tally = t; out.my = myView(mine); }
    res.json(out);
  });

  // 投 / 改票：登录 + 名下有作品；choice 三选一必填，ratio 与 reason 选填
  app.post('/api/egg-vote', (req, res) => {
    const u = currentUser(req);
    if (!u) return res.status(401).json({ error: '请先登录再投票' });
    if (!eligibleOf(u)) return res.status(403).json({ error: '这个投票面向名下有作品的作者，你的账号下还没有作品' });
    if (rateLimit && !rateLimit('egg-vote:' + clientIp(req), 40, 60000)) return res.status(429).json({ error: '操作太频繁，稍等一会儿再试' });
    const b = req.body || {};
    const choice = String(b.choice || '');
    if (EGG_VOTE_CHOICES.indexOf(choice) < 0) return res.status(400).json({ error: '请选一项：支持 / 反对 / 无所谓' });
    const ratio = EGG_VOTE_RATIOS.indexOf(String(b.ratio || '')) >= 0 ? String(b.ratio) : '';
    const reason = String(b.reason || '').trim().slice(0, EGG_VOTE_REASON_MAX);
    const at = Date.now();
    store.votes[u.id] = { uid: u.id, username: u.username || '', choice, ratio, reason, at };
    store.updatedAt = at;
    save();
    const t = tally();
    res.json({ ok: true, voted: true, total: t.total, tally: t, my: myView(store.votes[u.id]) });
  });

  // 后台（站长专属）：全部票 + 原因文字 + 参与率分母
  app.get('/api/admin/egg-vote', requireOwner, (req, res) => {
    res.set('Cache-Control', 'no-store');
    const list = Object.values(store.votes)
      .filter(v => v && EGG_VOTE_CHOICES.indexOf(v.choice) >= 0)
      .sort((a, b) => (b.at || 0) - (a.at || 0))
      .map(v => {
        const u = users.find(x => x && x.id === v.uid) || null;
        return {
          uid: v.uid,
          username: v.username || (u && u.username) || '',
          nickname: (u && (u.nickname || '')) || '',
          workCount: works.filter(w => w && w.userId === v.uid).length,
          choice: v.choice,
          ratio: v.ratio || '',
          reason: v.reason || '',
          at: v.at || 0
        };
      });
    res.json({ ok: true, tally: tally(), authors: authorCount(), updatedAt: store.updatedAt || 0, list });
  });
}

module.exports = { register: registerEggVote };
