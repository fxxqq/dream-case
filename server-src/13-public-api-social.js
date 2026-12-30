// ---- 站内消息（积分变动、系统通知）----
app.get('/api/me/notices', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const mine = notices.filter(n => n.userId === user.id);
  // 私信不是实体通知：每个「有未读的会话」在这里合成一条，读完就消失。
  // 这样铃铛的未读数、分区角标、提示 toast 都只有一套口径，不用前端再加一路轮询。
  const dms = dmNoticeItems(user);
  // 分区口径由服务端给：前端只按 cat 过滤，不再自己维护一份 kind→分类 的表，
  // 两边各写一份迟早会漂。cats 里同时给「条数」和「未读数」，标签上的角标直接用。
  const cats = {};
  ['all', 'promo', 'system', 'ad', 'points', 'msg'].forEach(c => { cats[c] = { n: 0, u: 0 }; });
  mine.forEach(n => {
    const c = noticeCatOf(n.kind);
    cats.all.n++; cats[c].n++;
    if (!n.read) { cats.all.u++; cats[c].u++; }
  });
  dms.forEach(n => {
    cats.all.n++; cats.msg.n++;
    cats.all.u++; cats.msg.u++;
  });
  const items = mine.map(n => {
      // 意见反馈会话：往来消息以 feedback.thread 为准（站内消息只是入口，不另存一份，免得两边打架）
      let thread = Array.isArray(n.thread) ? n.thread : [];
      if (n.feedbackId) {
        const f = feedback.find(x => x.id === n.feedbackId);
        thread = f ? fbThread(f) : [];
      }
      const cat = noticeCatOf(n.kind);
      return {
        id: n.id, kind: n.kind, cat, title: n.title, text: n.text,
        points: n.points || 0, delta: n.delta || 0, read: !!n.read,
        workId: n.workId || null, commentId: n.commentId || null, createdAt: n.createdAt,
        tag: n.tag || '', tagKey: n.tagKey || '',      // 标签上新通知：前端据此给「上新提醒设置」按钮
        act: n.act || '',                              // 需要操作按钮的通知（如 topic-cls 的被归类告知＝classify）
        workTitle: n.workTitle || '',                  // 归类通知：标题里可点跳详情的作品名
        link: n.link || '',                            // 站内跳转（如 /chronicle）
        poster: n.poster || null,                      // 上榜海报数据（榜别/期号/名次）：点开自动弹分享卡画金榜横幅
        // muted 按当前偏好动态算（不只看落库标记）：用户刚关掉某板块，这条立即变「已屏蔽」
        muted: !!n.muted || catMuted(user, cat),
        feedbackId: n.feedbackId || null,
        thread, threadId: n.threadId || n.id,
        dmThreadId: n.dmThreadId || null
      };
    }).concat(dms)
    // 合并后按时间重排：原来的 notices 数组本身是「新的在前」，私信条目插进来不能直接拼在尾巴上
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, 60);
  res.json({ items, cats, unread: cats.all.u });
});

// 标记已读：带 id 标记单条，带 cat 只标记该分区，都不带就全部标记
app.post('/api/me/notices/read', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const id = String((req.body && req.body.id) || '');
  const cat = String((req.body && req.body.cat) || '');
  const byCat = cat && cat !== 'all';
  let changed = 0, bcReadDirty = false;
  notices.forEach(n => {
    if (n.userId !== user.id || n.read) return;
    if (id && n.id !== id) return;
    if (byCat && noticeCatOf(n.kind) !== cat) return;
    n.read = true;
    changed++;
    if (markBroadcastRead(n)) bcReadDirty = true;   // 群发记进已读台账（通知被 50 条上限挤掉也不丢）
  });
  if (changed) saveNotices();
  if (bcReadDirty) saveBroadcastReads();
  // 私信合成条目的「已读」落在会话水位上：
  //   · 带 id=dm:<threadId> → 只标那一个会话；
  //   · 按「消息」栏 / 全部已读 → 把我名下所有有未读的会话一起标掉。
  // 续聊不受影响：对方再发一条，水位之后的消息照样重新变未读。
  let dmChanged = 0;
  if (id && id.startsWith('dm:')) {
    const t = dmThreadByIdFor(id.slice(3), user.id);
    if (t) { t.reads = t.reads || {}; t.reads[user.id] = Date.now(); dmChanged++; }
  } else if (!id && (!byCat || cat === 'msg')) {
    dmUnreadThreads(user).forEach(t => { t.reads = t.reads || {}; t.reads[user.id] = Date.now(); dmChanged++; });
  }
  if (dmChanged) saveDms();
  // 打开消息列表 / 全部已读，等于也看过了反馈里的回复（反馈悬浮球的小红点跟着灭）。
  // 只标某一个分区时不碰反馈——反馈回复落在「消息」分区，标「灯火」不该顺手把它清掉。
  if (!byCat) {
    let fbChanged = 0;
    feedback.forEach(f => { if (f.userId === user.id) fbChanged += fbMarkReadByUser(f); });
    if (fbChanged) saveFeedback();
  }
  res.json({ ok: true, changed });
});

// 消息偏好：按板块屏蔽提示——不是拒收，消息照常进铃铛列表，只是不再弹提示（列表标 muted）。
// 请求两种写法：{ announce } 老开关（系统 + 营销一起切，向后兼容）；{ cat, muted } 单切一个板块。
app.post('/api/me/notices/prefs', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!user.noticePrefs || typeof user.noticePrefs !== 'object') user.noticePrefs = {};
  const b = req.body || {};
  if (typeof b.announce === 'boolean') {
    // 老口径翻译成新格式：announce=false → 系统、营销都静音；true → 两个都恢复
    if (!user.noticePrefs.cats || typeof user.noticePrefs.cats !== 'object') user.noticePrefs.cats = {};
    user.noticePrefs.cats.system = b.announce;
    user.noticePrefs.cats.promo = b.announce;
    user.noticePrefs.announce = b.announce;   // 留一份给老前端 / 排查用
  }
  if (b.cat && NOTICE_MUTABLE_CATS.includes(b.cat) && typeof b.muted === 'boolean') {
    if (!user.noticePrefs.cats || typeof user.noticePrefs.cats !== 'object') user.noticePrefs.cats = {};
    user.noticePrefs.cats[b.cat] = !b.muted;   // 存「是否正常提示」，false = 已屏蔽
  }
  saveUsers();
  res.json({ ok: true, noticePrefs: noticePrefsOut(user) });
});

// 作者回复管理员的精选 / 消息通知（双向会话：消息写回会话容器，后台「消息」页签轮询可见）
// 意见反馈的会话也复用这条通道：写回 feedback.thread，后台「意见反馈」页签里能看到
app.post('/api/me/notices/reply', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const threadId = String((req.body && req.body.threadId) || '');
  const text = String((req.body && req.body.text) || '').trim().slice(0, 500);
  if (!threadId || text.length < 1) return res.status(400).json({ error: '内容不能为空' });
  const container = notices.find(n => n.id === threadId && n.userId === user.id);
  if (!container) return res.status(404).json({ error: '对话不存在' });
  const now = new Date().toISOString();
  if (container.feedbackId) {
    const f = feedback.find(x => x.id === container.feedbackId);
    if (!f) return res.status(404).json({ error: '反馈不存在' });
    fbThread(f).push({ from: 'user', fromName: user.nickname || user.username || '作者', text, at: now, read: false });
    f.status = '待查看';
    f.lastAt = now;
    saveFeedback();
    return res.json({ ok: true });
  }
  container.thread = container.thread || [];
  container.thread.push({ from: 'user', fromId: user.id, fromName: user.username || '作者', text, at: now, read: false });
  saveNotices();
  res.json({ ok: true });
});

// 私信站长：用户从消息面板「给站长留言」发起新会话。
// 会话容器（kind:'dm'）挂在自己名下，thread 存在 notices 里，续聊走 /api/me/notices/reply；
// 后台「作者回复」收件箱按 thread 里有 from:'user' 自动收进来，站长回信走现有
// /api/admin/replies，不需要任何新增管理界面。
app.post('/api/me/dm', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const text = String((req.body && req.body.text) || '').trim().slice(0, 500);
  if (text.length < 1) return res.status(400).json({ error: '内容不能为空' });
  if (!rateLimit('dm:' + user.id, 1, 60000)) return res.status(429).json({ error: '发送太快了，稍等再发' });
  // 防刷：新会话每 24 小时最多开 3 个；往已有会话续聊不受此限
  const dayAgo = Date.now() - 86400000;
  const recent = notices.filter(n => n.userId === user.id && n.kind === 'dm' && new Date(n.createdAt).getTime() > dayAgo).length;
  if (recent >= 3) return res.status(429).json({ error: '今天开的新对话够多了，明天再来吧' });
  const n = addNotice(user.id, {
    kind: 'dm',
    title: '给站长的留言',
    text: text.length > 80 ? text.slice(0, 80) + '…' : text,
    thread: [{ from: 'user', fromId: user.id, fromName: user.username || '作者', text, at: new Date().toISOString(), read: false }]
  });
  if (n) { n.read = true; saveNotices(); }   // 自己写的留言别给自己挂未读角标
  res.status(201).json({ ok: true, threadId: n ? n.id : null });
});

// ---------- 用户私信 API（一对一，和上面的「私信站长」分开） ----------
// 会话列表：只列「我这边看得见消息」的会话（清空过且对方没再发的不占位置）。
// unread 按会话数而不是消息数给：铃铛角标一个会话只算一条，和站内消息合成的口径一致。
app.get('/api/dm/threads', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  // 内测：非站长只能看到「站长找上来的」那几条（没有就空列表，前端也不会有入口）
  const list = dmThreads
    .filter(t => Array.isArray(t.members) && t.members.indexOf(user.id) !== -1)
    .filter(t => dmPairAllowed(user, dmPeerUserOf(t, user.id)))
    .filter(t => dmVisibleMessages(t, user.id).length && dmPeerUserOf(t, user.id))
    .map(t => dmThreadOut(t, user.id))
    .sort((a, b) => new Date(b.lastAt).getTime() - new Date(a.lastAt).getTime());
  res.json({
    threads: list,
    unread: list.reduce((n, x) => n + (x.unread ? 1 : 0), 0),
    policy: dmPolicyOf(user),
    beta: dmBetaFor(user),
    // 保留期由服务端下发，前端只负责显示——改数字不用动两份代码
    retainDays: DM_RETAIN_DAYS
  });
});

// 从作者页 / 作品页点「私信」进来：按用户 id（也认账号名 / 个性地址）找会话；
// 没聊过就回一个空壳 + 对方能否接收（前端据此把输入框锁上并说明原因）。
app.get('/api/dm/with/:ref', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const ref = decodeURIComponent(req.params.ref || '');
  const peer = userByRef(ref);
  if (!peer) return res.status(404).json({ error: '用户不存在' });
  if (!dmPairAllowed(user, peer)) return dmBetaDenied(res);
  const requestedWork = String(req.query.workId || '').trim();
  const requestedContext = requestedWork ? dmWorkContextFor(requestedWork, peer.id) : null;
  if (requestedWork && !requestedContext) return res.status(400).json({ error: '只能联系这件公开作品的作者' });
  if (peer.id === user.id) {
    return res.json({
      threadId: null, peer: dmPeerOut(peer), peerWorks: { total: 0, items: [] }, workContext: requestedContext, messages: [], unread: 0, muted: false,
      blockedByMe: false, blockedMe: false, canSend: false, reason: '这是你自己的主页', policy: dmPolicyOf(peer)
    });
  }
  const t = dmThreadOfPair(user.id, peer.id);
  if (t) {
    const pay = dmThreadPayload(t, user.id);
    const ctx = pay.workContext || requestedContext;
    // 2026-12-26：带一次对方作品摘要（最多 4 件 + 总数），正在聊的那件排第一
    return res.json({ ...pay, workContext: ctx, peerWorks: dmPeerWorksOut(peer, user, ctx && ctx.id), reason: t.closed ? '这段私信已被关闭' : pay.reason });
  }
  const chk = dmCanSend(user, peer, null);
  const blockedByMe = Array.isArray(user.blockedUsers) && user.blockedUsers.indexOf(peer.username) !== -1;
  const blockedMe = Array.isArray(peer.blockedUsers) && peer.blockedUsers.indexOf(user.username) !== -1;
  res.json({
    threadId: null, peer: dmPeerOut(peer), peerWorks: dmPeerWorksOut(peer, user, requestedContext && requestedContext.id),
    workContext: requestedContext, messages: [], unread: 0, muted: false,
    blockedByMe, blockedMe,
    canSend: chk.ok, reason: chk.ok ? '' : chk.error, policy: dmPolicyOf(peer)
  });
});

// 单个会话：消息 + 对方资料 + 能不能继续发。GET 只读，已读由前端显式 POST /read 落水位。
app.get('/api/dm/threads/:id', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const t = dmThreadByIdFor(String(req.params.id || ''), user.id);
  if (!t) return res.status(404).json({ error: '会话不存在' });
  if (!dmPairAllowed(user, dmPeerUserOf(t, user.id))) return dmBetaDenied(res);
  const pay = dmThreadPayload(t, user.id);
  res.json({ ...pay, reason: t.closed ? '这段私信已被关闭' : pay.reason });
});

// 已读：把「我」的水位推到当前时间（不清消息，对方也看不到我读没读）
app.post('/api/dm/threads/:id/read', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const t = dmThreadByIdFor(String(req.params.id || ''), user.id);
  if (!t) return res.status(404).json({ error: '会话不存在' });
  if (!dmPairAllowed(user, dmPeerUserOf(t, user.id))) return dmBetaDenied(res);
  t.reads = t.reads || {};
  t.reads[user.id] = Date.now();
  saveDms();
  res.json({ ok: true });
});

// 免打扰：只影响「新消息要不要弹提示」，未读照算、列表照常
app.post('/api/dm/threads/:id/mute', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const t = dmThreadByIdFor(String(req.params.id || ''), user.id);
  if (!t) return res.status(404).json({ error: '会话不存在' });
  if (!dmPairAllowed(user, dmPeerUserOf(t, user.id))) return dmBetaDenied(res);
  t.muted = t.muted || {};
  t.muted[user.id] = !!(req.body && req.body.muted);
  saveDms();
  res.json({ ok: true, muted: t.muted[user.id] });
});

// 清空对话：只清我这边（对方记录不受影响）。清完对方再发消息，会话会重新出现
app.post('/api/dm/threads/:id/clear', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const t = dmThreadByIdFor(String(req.params.id || ''), user.id);
  if (!t) return res.status(404).json({ error: '会话不存在' });
  if (!dmPairAllowed(user, dmPeerUserOf(t, user.id))) return dmBetaDenied(res);
  const now = Date.now();
  t.cleared = t.cleared || {};
  t.reads = t.reads || {};
  t.cleared[user.id] = now;
  t.reads[user.id] = now;
  saveDms();
  res.json({ ok: true });
});

// 私信权限：all = 所有人都能发；known = 只接收聊过的人（新会话拦截，已有会话照常）
app.post('/api/dm/policy', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!dmBetaFor(user)) return dmBetaDenied(res);
  user.dmPolicy = (req.body && req.body.policy) === 'known' ? 'known' : 'all';
  saveUsers();
  res.json({ ok: true, policy: user.dmPolicy });
});

// 发一条私信：带 threadId = 续聊，带 to = 找会话 / 开新会话。
// 新会话有「每天 5 个」的止损，续聊只受每分钟 / 每天的消息条数限制。
app.post('/api/dm/send', async (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!publishGate(req, res)) return;
  const body = req.body || {};
  const text = String(body.text || '').trim();
  if (!text) return res.status(400).json({ error: '内容不能为空' });
  if (text.length > DM_TEXT_MAX) return res.status(400).json({ error: `最多 ${DM_TEXT_MAX} 字` });
  // 2026-12-21 站长定：私信全放开。敏感词 / 微信内容安全 / AI 初审不再拦发送，
  // 只在后台异步检测，命中风险落投诉队列给站长处理（见下方 dmRiskCheckAndReport）。
  if (!rateLimit('dmmsg:' + user.id, DM_MSG_PER_MIN, 60000)) {
    return res.status(429).json({ error: '发得太快了，歇一会儿再发' });
  }
  if (!rateLimit('dmmsgd:' + user.id, DM_MSG_PER_DAY, 86400000)) {
    return res.status(429).json({ error: '今天发的私信有点多，明天再来吧' });
  }

  const threadId = String(body.threadId || '');
  let t = threadId ? dmThreadByIdFor(threadId, user.id) : null;
  if (threadId && !t) return res.status(404).json({ error: '会话不存在' });

  let peer = null;
  if (t) {
    peer = dmPeerUserOf(t, user.id);
    if (!peer) return res.status(404).json({ error: '对方账号已注销' });
  } else {
    const to = String(body.to || '').trim();
    peer = to ? (users.find(u => u.id === to) || userByRef(to)) : null;
    if (!peer) return res.status(404).json({ error: '收信人不存在' });
    t = dmThreadOfPair(user.id, peer.id);
  }

  // 作品详情发来的第一条消息：作品必须公开且确属对方，不能拿作品 id 给任意账号私信。
  const requestedWork = String(body.workId || '').trim();
  const requestedContext = requestedWork ? dmWorkContextFor(requestedWork, peer.id) : null;
  if (requestedWork && !requestedContext) return res.status(400).json({ error: '只能联系这件公开作品的作者' });

  // 内测：站长随便发；普通人只能回到「站长找上来的」那条会话里
  if (!dmPairAllowed(user, peer)) return dmBetaDenied(res);
  const chk = dmCanSend(user, peer, t);
  if (!chk.ok) return res.status(403).json({ error: chk.error });

  // 开新会话的日限额：只数「我主动开出来的」，别人找我聊不算我的额度。
  // 2026-12-18 放开后所有账号同一档（5 个/天），不再按注册天数把新号压到 1 个。
  if (!t) {
    const dayAgo = Date.now() - 86400000;
    const opened = dmThreads.filter(x => x.createdBy === user.id && Number(x.createdAt || 0) > dayAgo).length;
    const cap = DM_NEW_PER_DAY;
    if (opened >= cap) {
      return res.status(429).json({
        error: `今天主动开的新对话够多了（${cap} 个），明天再来吧（已有对话照常能聊）`
      });
    }
  }

  // 2026-12-21 站长定：私信全放开——三道内容检测从「发送前拦截」改为「发送后台异步检测」。
  // 上面的敏感词、这里的微信 / AI 都不再拦人；命中风险只由 dmRiskCheckAndReport 落后台投诉队列。
  // 这样正常用户发消息秒到，只有明确违规的内容才进站长后台，不再误伤正常聊天。

  const now = Date.now();
  // 乐观发送下，首条还在微信/AI 内容检测里时用户可能已点发第二条；落盘前按 pair 再查一次，
  // 复用并发请求刚建好的会话，避免同一个人对同一对象被拆成两条会话（2026-12-21）
  if (!t) t = dmThreadOfPair(user.id, peer.id);
  if (!t) {
    t = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      members: [user.id, peer.id].sort(),
      createdBy: user.id,
      createdAt: now,
      lastAt: now,
      reads: {}, cleared: {}, muted: {},
      messages: []
    };
    dmThreads.push(t);
    // 极端情况兜底：全站会话超上限时，只丢「已经超过保留期」的最久没动静那条。
    // 全都还在保留期内就宁可暂时超上限——静默删掉活跃会话比超上限严重得多。
    const evictCut = now - DM_RETAIN_MS;
    while (dmThreads.length > DM_MAX_THREADS) {
      let oldest = -1;
      const tsOf = i => Number(dmThreads[i].lastAt || dmThreads[i].createdAt || 0);
      dmThreads.forEach((x, i) => {
        if (tsOf(i) >= evictCut) return;
        if (oldest < 0 || tsOf(i) < tsOf(oldest)) oldest = i;
      });
      if (oldest < 0) break;
      dmThreads.splice(oldest, 1);
    }
  }
  if (!t.workContext && requestedContext) t.workContext = requestedContext;
  const msg = {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    from: user.id,
    text,
    at: now
  };
  t.messages = Array.isArray(t.messages) ? t.messages : [];
  t.messages.push(msg);
  if (t.messages.length > DM_KEEP_PER_THREAD) t.messages = t.messages.slice(-DM_KEEP_PER_THREAD);
  t.lastAt = now;
  // 自己发的消息不该算成自己的未读：把发送者的水位推到这条之后
  t.reads = t.reads || {};
  t.reads[user.id] = now + 1;
  saveDms();
  res.status(201).json({
    ok: true,
    threadId: t.id,
    peer: dmPeerOut(peer),
    workContext: dmWorkContextOut(t),
    message: { id: msg.id, from: msg.from, mine: true, text: msg.text, at: new Date(msg.at).toISOString() }
  });
  // 异步风控：消息已送达、响应已回，检测在后台跑，命中风险才落投诉队列（不阻塞发送）。
  dmRiskCheckAndReport(user, peer, t, msg, text);
});

// 举报：私信是全站唯一「没有旁观者」的内容——公开内容站长刷站就能看到，私信只有当事双方知道，
// 举报是它唯一的出口。所以这里和作品/想法/酒馆举报最大的不同是：必须自带证据快照。
// 只截被举报那条 + 前后各 2 条，后台处理投诉时看证据即可，不给后台开「读所有人私信」的口子。
app.post('/api/dm/threads/:id/report', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!rateLimit('report:' + clientIp(req), 10, 3600000)) {
    return res.status(429).json({ error: '提交过于频繁，请稍后再试' });
  }
  const t = dmThreadByIdFor(String(req.params.id || ''), user.id);
  if (!t) return res.status(404).json({ error: '会话不存在' });
  const peer = dmPeerUserOf(t, user.id);
  if (!peer) return res.status(404).json({ error: '对方账号已注销，无需举报' });
  if (!dmPairAllowed(user, peer)) return dmBetaDenied(res);

  const body = req.body || {};
  const reason = String(body.reason || '');
  if (DM_REPORT_REASONS.indexOf(reason) === -1) return res.status(400).json({ error: '请选择举报原因' });
  const desc = String(body.description || '').trim().slice(0, 500);

  // 同一人对同一会话 24 小时内只落一条：再举一次只累加次数，不然一个人能一键刷爆处理队列
  const since = Date.now() - DM_REPORT_DEDUPE_MS;
  const dup = reports.find(r => r && r.target === 'dm' && r.dmThreadId === t.id &&
    r.reporterId === user.id && Number(r.createdAtMs || Date.parse(r.createdAt) || 0) > since);
  if (dup) {
    dup.count = (Number(dup.count) || 1) + 1;
    dup.lastAt = new Date().toISOString();
    dup.reason = reason;
    if (desc) dup.description = desc;
    saveReports();
    return res.json({ ok: true, duplicated: true, message: '已收到，这次补充会一并处理' });
  }

  const messageId = String(body.messageId || '');
  reports.push({
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
    target: 'dm',
    // workId / workTitle 是后台投诉列表的既有字段名，沿用它后台那一行不用改结构也能显示
    workId: t.id,
    workTitle: `【私信】${peer.nickname || peer.username} → ${user.nickname || user.username}`,
    reason,
    description: desc,
    contact: '',
    status: '待处理',
    createdAt: new Date().toISOString(),
    createdAtMs: Date.now(),
    count: 1,
    dmThreadId: t.id,
    reporterId: user.id,
    reporterName: user.username,
    peerId: peer.id,
    peerName: peer.username,
    messageId,
    evidence: dmEvidenceOf(t, user.id, messageId)
  });
  saveReports();

  // 「同时屏蔽」：举报和止损是两件事，用户勾了就顺手把通道关掉（复用作品拉黑名单，双向生效）
  let blocked = false;
  if (body.alsoBlock && peer.username) {
    user.blockedUsers = Array.isArray(user.blockedUsers) ? user.blockedUsers : [];
    if (user.blockedUsers.indexOf(peer.username) === -1 && user.username !== peer.username) {
      user.blockedUsers.push(peer.username);
      blocked = true;
      saveUsers();
    }
  }
  res.status(201).json({
    ok: true,
    blocked,
    blockedUsers: user.blockedUsers || [],
    message: blocked ? '举报已提交，并已屏蔽对方' : '举报已提交，我们会尽快处理'
  });
});

// 凭据预检：认领弹窗要显示「你正要认领的是哪件作品」，但作品信息不能白给没有凭据的人。
// 只回标题和投稿时间；按 IP 限流，避免被当成「token 猜没猜中」的探针。
app.get('/api/claim/preview', (req, res) => {
  const token = String(req.query.token || '').trim();
  if (!token) return res.status(400).json({ error: '缺少认领凭据' });
  if (!rateLimit('claimpre:' + clientIp(req), 30, 3600000)) return res.status(429).json({ error: '操作过于频繁，请稍后再试' });
  const w = works.find(x => x.lookupToken && x.lookupToken === token);
  if (!w) return res.status(404).json({ error: '凭据无效' });
  res.json({ ok: true, title: w.title, createdAt: w.createdAt, claimed: !!w.userId });
});

// 匿名投稿「凭据认领」：投稿时服务端发过查询令牌（lookupToken，即 /s/<token> 那个链接）。
// 这个令牌只证明「你手里有这个链接」，不证明「链接是发给你的」——链接会被转发、被截图、
// 被贴到群里问「帮我看看进度」，谁先点谁就能把它拿走，人和灯火一起走。
// 所以这里不直接转移归属，而是落一条免填证据的认领申请（channel='token'），
// 管理员在后台看一眼、点一下「通过并归属」，才真正生效，口径仍走 finalizeClaimTransfer。
// 凭据本身是强证据，后台会单独标注；同时记 IP 指纹，同 IP 短时间连提几条会被标记。
app.post('/api/claim/by-token', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!rateLimit('claimtok:' + user.id, 10, 3600000)) return res.status(429).json({ error: '操作过于频繁，请稍后再试' });
  const token = String((req.body && req.body.token) || '').trim();
  if (!token) return res.status(400).json({ error: '缺少认领凭据' });
  const w = works.find(x => x.lookupToken && x.lookupToken === token);
  if (!w) return res.status(404).json({ error: '凭据无效：请用投稿成功后那个「投稿进度」链接里的完整地址' });
  if (w.userId === user.id) return res.json({ ok: true, already: true, workId: w.id, title: w.title });
  if (w.userId) return res.status(400).json({ error: '这件作品已经有归属了' });
  // 一件作品同时只挂一条待审申请，避免多人抢同一条时后台出现一堆重复记录
  const dup = claims.find(c => c.workId === w.id && c.status === 'pending');
  if (dup) {
    if (dup.userId === user.id) return res.json({ ok: true, pending: true, duplicate: true, claimId: dup.id, title: w.title });
    return res.status(409).json({ error: '这件作品已经有人凭凭据提交了认领，正在等管理员确认。如果作品是你投的，可以在页面底部「意见建议」里说明情况。' });
  }
  const ip = clientIp(req);
  const ipKey = crypto.createHash('sha256').update('claimtok|' + ip).digest('hex').slice(0, 12);
  const sameIp24h = claims.filter(c => c.channel === 'token' && c.ipKey === ipKey
    && Date.now() - new Date(c.createdAt).getTime() < 864e5).length;
  const claim = {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    workId: w.id,
    userId: user.id,
    username: user.username,
    channel: 'token',
    evidence: `凭投稿凭据认领：令牌与这件作品投稿时生成的「进度链接」完全一致（作品投稿于 ${String(w.createdAt || '').slice(0, 16).replace('T', ' ')}）。`
      + `凭据能证明持有人拿到过投稿成功页，但链接可能被转发，请再确认申请人就是投稿人。`,
    tokenHash: crypto.createHash('sha256').update('claim|' + token).digest('hex').slice(0, 12),
    ipKey,
    ip,
    flagged: sameIp24h >= 2,
    status: 'pending',
    createdAt: new Date().toISOString()
  };
  claims.unshift(claim);
  saveClaims();
  addNotice(user.id, {
    kind: 'system',
    title: `「${w.title}」认领已提交，等待确认`,
    text: `系统已经核对过投稿凭据，管理员确认后这件作品就会归到你名下（署名、数据看板、编辑与推广权限一起生效，上传奖励全额到账）。`
      + `一般当天就会处理；如果长时间没动静，可以在页面底部「意见建议」催一下。`
  });
  res.status(201).json({ ok: true, pending: true, claimId: claim.id, title: w.title });
});

// ---------- 注册后按 IP 自助认领（2026-11-12） ----------
// 场景：游客没账号直接投稿（作品挂「匿名」、没有归属），之后在同一个出口注册了账号——
// 系统把「这个 IP 投的、还没有归属的作品」列出来问一句「这些是你投的吗」，
// 作者点确认就当场归属，不进审核队列，后台只留一条 channel='ip' 的已通过记录备查。
//
// 判据：投稿时记在作品上的 IP 指纹（work.submitIp）与本账号的注册 IP（user.regIp）/
// 当前请求 IP 的指纹一致。两者都是 ipKeyOf() 的哈希，不存明文 IP。
// 止损（出口 IP 会被公司/校园网/基站共用，不能当成铁证）：
//   · 单账号最多自助认领 5 件，同一出口 24h 内最多 8 件；
//   · 站长点过「关闭认领」的作品、已被别人挂了待审申请的作品，一律不参与；
//   · 每次确认都落一条记录（谁、什么时候、哪件、什么 IP），站长发现误认领可在后台改归属。
const IP_CLAIM_MAX_PER_USER = 5;
const IP_CLAIM_MAX_PER_IP_DAY = 8;
const IP_CLAIM_LIST_MAX = 5;   // 一次弹窗最多列几件：再多用户也没法一眼判断是不是自己的

function ipClaimIpKey(ip) {
  return crypto.createHash('sha256').update('ipclaim|' + ip).digest('hex').slice(0, 12);
}

// 当前账号 + 当前请求 IP 能对上的「无归属匿名作品」
function ipClaimCandidates(user, ipk) {
  const mine = new Set([user && user.regIp, ipk].filter(Boolean));
  if (!mine.size) return [];
  return works.filter(w => {
    if (w.userId) return false;                                  // 已经有归属了
    if (!w.submitIp || !mine.has(w.submitIp)) return false;      // 不是这个 IP 投的
    if (w.status === 'rejected') return false;                   // 被拒的作品别拿来送
    if (!isClaimable(w)) return false;                           // 站长关过认领的作品不给
    // 别人已经提交了认领申请：先不动，免得「点一下」把别人的待审申请顶掉、变成抢作品
    if (claims.some(c => c.workId === w.id && c.status === 'pending')) return false;
    return true;
  }).sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
}

// 弹窗候选：注册/登录后前端拉一次。已经答过（认了或说了「不是我的」）就不再打扰。
app.get('/api/claim/ip-candidates', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (user.ipClaimAnsweredAt) return res.json({ ok: true, answered: true, items: [] });
  if (!rateLimit('ipcand:' + user.id, 40, 3600000)) return res.status(429).json({ error: '操作过于频繁，请稍后再试' });
  const items = ipClaimCandidates(user, ipKeyOf(req)).slice(0, IP_CLAIM_LIST_MAX).map(w => ({
    id: w.id,
    title: w.title,
    thumb: w.thumb || w.image || '',
    createdAt: w.createdAt,
    stage: stageOf(w),
    status: w.status
  }));
  res.json({ ok: true, items });
});

// 确认认领：ids 只认服务端算出来的候选，客户端传什么都不信（会重新核一遍 IP）
app.post('/api/claim/ip-claim', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!rateLimit('ipclaim:' + user.id, 8, 3600000)) return res.status(429).json({ error: '操作过于频繁，请稍后再试' });
  const ip = clientIp(req);
  const ipKey = ipClaimIpKey(ip);
  const usedByMe = claims.filter(c => c.channel === 'ip' && c.userId === user.id).length;
  const usedByIp = claims.filter(c => c.channel === 'ip' && c.ipKey === ipKey
    && Date.now() - new Date(c.createdAt).getTime() < 864e5).length;
  if (usedByMe >= IP_CLAIM_MAX_PER_USER) {
    return res.status(400).json({ error: `一个账号最多自助认领 ${IP_CLAIM_MAX_PER_USER} 件，剩下的请在「意见建议」里联系站长核对` });
  }
  if (usedByIp >= IP_CLAIM_MAX_PER_IP_DAY) {
    return res.status(429).json({ error: '这个网络今天已经自助认领过几次了，剩下的请联系站长核对' });
  }
  const ids = Array.isArray(req.body && req.body.ids) ? new Set(req.body.ids.map(String)) : null;
  const budget = Math.min(IP_CLAIM_LIST_MAX, IP_CLAIM_MAX_PER_USER - usedByMe, IP_CLAIM_MAX_PER_IP_DAY - usedByIp);
  const targets = ipClaimCandidates(user, ipKeyOf(req))
    .filter(w => !ids || ids.has(w.id))
    .slice(0, Math.max(0, budget));
  if (!targets.length) return res.status(400).json({ error: '没有匹配到可认领的作品，刷新一下再试' });

  const now = new Date().toISOString();
  const done = [];
  targets.forEach(w => {
    // 先落记录再转账：后台认领页能看到是谁、什么时候、按哪个 IP 认的（不写作品标题以外的隐私）
    claims.unshift({
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      workId: w.id,
      userId: user.id,
      username: user.username,
      channel: 'ip',
      status: 'approved',
      evidence: `按投稿 IP 自助认领：这件作品是匿名投的，投稿 IP 指纹与本账号的注册 IP 一致，`
        + `${user.username} 在登录/注册后点了确认「是我的」，系统当场归属（未走人工审核）。`
        + `出口 IP 可能被多人共用，如有疑问可在后台改归属。`,
      ip,
      ipKey,
      createdAt: now,
      handledAt: now,
      note: 'IP 自助认领 · 即时通过'
    });
    const r = finalizeClaimTransfer(w, user.id, user.username, 'claim');
    done.push({
      id: w.id,
      title: w.title,
      settledTips: r.settledTips || 0,
      osBonus: r.osBonus || 0,
      uploadReward: r.uploadReward ? r.uploadReward.amount : 0,
      uploadInstant: r.uploadReward ? r.uploadReward.instant : 0
    });
  });
  user.ipClaimAnsweredAt = now;
  saveUsers();
  saveWorksNow();   // 归属 + 发奖必须和记录同批落盘（saveWorks 是 300ms 合并，这里不等）
  const titles = done.map(d => `「${d.title}」`).join('、');
  const rewardTotal = done.reduce((s, d) => s + (d.uploadInstant || 0) + (d.osBonus || 0) + (d.settledTips || 0), 0);
  addNotice(user.id, {
    kind: 'system',
    title: `认领成功：${titles}已归到你名下`,
    text: `系统按投稿 IP 认出了你注册前投的作品，${titles}已经归到你名下：署名、数据看板、编辑与推广权限都已生效。`
      + (rewardTotal > 0 ? `这次一共到账 ${rewardTotal} 盏灯火（含上传奖励 / 开源奖励 / 匿名期间收到的打赏）。` : '')
      + `如果不是你投的，可以在页面底部「意见建议」里说明，站长会帮你撤回。`
  });
  res.json({ ok: true, claimed: done });
});

// 「都不是我的」：记一笔，以后不再弹
app.post('/api/claim/ip-dismiss', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  user.ipClaimAnsweredAt = new Date().toISOString();
  saveUsers();
  res.json({ ok: true });
});

app.get('/api/me/claims', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  res.json(claims.filter(c => c.userId === user.id)
    .map(c => ({ id: c.id, workId: c.workId, status: c.status, createdAt: c.createdAt })));
});

// 作者数据看板：我发布 / 已认领的作品，含累计数据与可选范围（7/30/180 天）的浏览趋势
// ---------- 灯光明细（只读） ----------
// 数据来自 share.json 里的逐笔流水（addPoints / pushShareLog 记的 {t, kind, workId, points}）。
// 目的只有一个：让用户看清每一盏灯火从哪来、花到哪去，不用靠站内消息那一下弹窗去记。
// 只读，不动任何余额。也不给「余额快照」——流水只保留最近 SHARE_LOG_MAX 笔，
// 按它倒推历史余额会算出假账（尤其扣款那几笔之后），所以只给每笔的加减。
const POINTS_KIND_TEXT = {
  arrive: '每天来逛逛',
  visit: '分享链接带来访问',
  scan: '有人扫了你的分享码',
  reg: '好友通过你的链接注册',
  refwork: '邀请好友投稿奖励',
  promo: '外宣里程碑奖励',
  upload: '上传作品奖励',
  claimbonus: '暗号认领额外奖励',
  os: '开源作品奖励',
  'os-recall': '开源奖励已收回',
  oslist: '开源收录奖励',
  star: 'GitHub star 奖励',
  checkin: '每日签到',
  makeup: '补签（看激励视频）',
  journal: '星梦期刊上榜奖励',
  jar: '星星罐攒星',
  adreward: '看激励视频奖励',
  pwa: '添加到桌面奖励',
  ghbind: '绑定 GitHub / 完善账号奖励',
  wxbind: '绑定微信 / 完善账号奖励',
  wxmerge: '合并账号：灯火取多的那份',
  barpost: '酒馆发帖奖励',
  'barpost-recall': '酒馆发帖奖励已收回',
  barreply: '酒馆回应奖励',
  'barreply-recall': '酒馆回应奖励已收回',
  bounty: '酒馆悬赏奖励',
  limitedtask: '限时任务奖励',
  gift: '站长激励',
  admin: '站长调整',
  tip_in: '收到打赏',
  tip_in_claim: '匿名期间收到的灯火归账',
  tipad_in: '有人看完广告为你的作品点灯',
  tip_out: '打赏给作者',
  lamp_out: '解锁作品',
  lamp_in: '作品被解锁',
  mascot_buy: '购买小住客',
  redeem: '换推荐位',
  refund: '推广撤回 / 到期退回',
  test_recharge: '内测充值（模拟到账）',
  xpay_bonus: '现金直购赠送',
  xpay_lamp: '小程序灯火包',
  watchapay: '支付宝购买灯火',
  waffo_lamp: 'Waffo 国际支付灯火包'
};

// ---------- 内测充值（模拟到账，不走钱） ----------
// 仅白名单账号 + 总开关同时打开才生效，给站长看充值入口的视觉效果用。
// 不发真钱、不接微信支付，账本 kind='test_recharge' 单独可查，随时能按账清回。
// 关掉 RECHARGE_BETA 后：入口接口和入账接口一起失效，不残留任何用户可见状态。
const RECHARGE_BETA_ENABLED = /^(1|on|true|yes)$/i.test(String(process.env.RECHARGE_BETA || ''));
const RECHARGE_BETA_CONF = path.join(DATA_DIR, 'recharge-beta.json');
const RECHARGE_BETA_USERS = new Set(
  (String(process.env.RECHARGE_BETA_USERS || 'umvvz1cl5xcs7').match(/[A-Za-z0-9_-]+/g) || [])
);
const RECHARGE_BETA_TIERS = [100, 500, 1000];
const RECHARGE_BETA_DAILY_CAP = 3000;

// 总开关也可以写 data/recharge-beta.json（热读，不用重启）：{"enabled":true,"users":["..."]}。
// env 优先级更高；没配文件时按默认白名单走，关掉就把文件 enabled 改 false（或删掉文件）。
function rechargeBetaConf() {
  try {
    const c = JSON.parse(fs.readFileSync(RECHARGE_BETA_CONF, 'utf-8'));
    return c && typeof c === 'object' ? c : {};
  } catch { return {}; }
}
function rechargeBetaOn() {
  return RECHARGE_BETA_ENABLED || rechargeBetaConf().enabled === true;
}
function rechargeBetaAllows(user) {
  const conf = rechargeBetaConf();
  const ids = Array.isArray(conf.users) ? conf.users : Array.from(RECHARGE_BETA_USERS);
  return ids.map(String).includes(String(user.id));
}

function rechargeBetaState(user) {
  const rec = shareRecOf(user.id);
  const rb = rec.betaRecharge && rec.betaRecharge.day === dateKey() ? rec.betaRecharge : { day: dateKey(), used: 0 };
  return {
    enabled: rechargeBetaOn() && rechargeBetaAllows(user),
    tiers: RECHARGE_BETA_TIERS,
    dailyCap: RECHARGE_BETA_DAILY_CAP,
    usedToday: rb.used || 0,
    points: rec.points || 0
  };
}

app.get('/api/me/recharge-beta', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  res.json(rechargeBetaState(user));
});

app.post('/api/me/recharge-beta', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!rechargeBetaOn() || !rechargeBetaAllows(user)) {
    return res.status(403).json({ error: '内测充值未开放' });
  }
  const amount = Math.floor(Number((req.body || {}).amount));
  if (!RECHARGE_BETA_TIERS.includes(amount)) {
    return res.status(400).json({ error: '内测档位只能是 ' + RECHARGE_BETA_TIERS.join(' / ') + ' 盏' });
  }
  if (!rateLimit('recharge-beta:' + user.id, 8, 60000)) {
    return res.status(429).json({ error: '操作太频繁，稍等一下' });
  }
  const rec = shareRecOf(user.id);
  const rb = rec.betaRecharge && rec.betaRecharge.day === dateKey() ? rec.betaRecharge : { day: dateKey(), used: 0 };
  if ((rb.used || 0) + amount > RECHARGE_BETA_DAILY_CAP) {
    return res.status(400).json({ error: `今天内测到账已用 ${rb.used || 0} / ${RECHARGE_BETA_DAILY_CAP} 盏，明天再来` });
  }
  const points = addPoints(user.id, amount, 'test_recharge');
  rb.used = (rb.used || 0) + amount;
  rec.betaRecharge = rb;
  saveShareSoon();
  console.log('[recharge-beta] 模拟到账', { userId: user.id, username: user.username, amount, points, usedToday: rb.used });
  res.json({ ok: true, amount, points, usedToday: rb.used, dailyCap: RECHARGE_BETA_DAILY_CAP });
});

app.get('/api/me/points-log', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const rec = shareRecOf(user.id);
  const raw = Array.isArray(rec.log) ? rec.log.slice(0, SHARE_LOG_MAX) : [];
  // 只给用到的那几个作品建索引，别为了 60 条流水把整个作品库遍历成 Map
  const need = new Set(raw.map(e => e && e.workId).filter(Boolean));
  const wmap = new Map();
  if (need.size) works.forEach(w => { if (need.has(w.id)) wmap.set(w.id, w); });
  const log = raw.map(e => {
    const points = Number(e.points) || 0;
    const kind = String(e.kind || '');
    const w = e.workId ? wmap.get(e.workId) : null;
    let text = POINTS_KIND_TEXT[kind] || '灯火变动';
    if (kind === 'admin') text = points >= 0 ? '站长赠送' : '站长收回';
    return {
      t: Number(e.t) || 0,
      kind,
      text,
      points,
      work: w ? { id: w.id, title: w.title || '' } : null
    };
  });
  res.json({ points: rec.points || 0, log, max: SHARE_LOG_MAX });
});

app.get('/api/me/stats', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  // 趋势图范围：7 天 / 1 个月 / 半年。不传时保持老的 14 天，避免别的调用方被悄悄改口径。
  const wantDays = Number(req.query.days);
  const rangeDays = [7, 30, 180].includes(wantDays) ? wantDays : 14;
  const days = [];
  const now = new Date();
  for (let i = rangeDays - 1; i >= 0; i--) days.push(dateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - i)));

  const mine = works.filter(w => w.userId === user.id && !w.deleted);
  // 近 7 天浏览来源按本人作品聚合；固定 7 天，不随趋势图窗口变（2026-12-07）
  const sourceView = authorSourceStats(mine.map(w => w.id), 7);
  // 近 7 天「搜了什么词点开了我的作品」：和来源块同一份流水、同一窗口（2026-12-14）
  const searchWordView = authorSearchWordStats(mine.map(w => w.id), 7);
  const shareRec = shareData.users[user.id] || { points: 0, visits: 0, regs: 0, works: {} };
  const myShareWorks = shareRec.works || {};
  // 真实跳出统计（/out 网关口径）：outlink-clicks.log 只在后台「外链点击」tab 露过面，
  // 这里按本作者的作品聚合一次下发给数据板，把 server.js 外链段「作者能对出真的被点过几次」
  // 那句承诺兑现掉。网关 2026-11-12 才上线，更早的日子没有数；口径是「真的跳出到对方网站」，
  // 与 work-actions 的「点了访问/下载按钮」（含没跳出去的）是两本账，前端文案要分开说。
  const outByWork = new Map();
  const OUT_NOW = Date.now();
  loadOutClicks().forEach(r => {
    let e = outByWork.get(r.workId);
    if (!e) { e = { total: 0, d7: 0, kinds: {} }; outByWork.set(r.workId, e); }
    e.total++;
    e.kinds[r.k] = (e.kinds[r.k] || 0) + 1;
    if (OUT_NOW - (Date.parse(r.ts) || 0) <= 7 * 86400000) e.d7++;
  });
  // 近 7 天成绩单（看板顶部的账单卡）要用的两个字段：近 7 天独立访客（跨天去重）与全站排名。
  // 排名对所有未删除作品统一算一遍（几十件、开销可忽略），不能只在作者自己的作品里排；
  // active7 = 近 7 天有曝光的作品数，用来给「超过 X% 的作品」当分母口径。
  const days7 = days.slice(-7);
  const board7 = works.filter(w => !w.deleted)
    .map(w => {
      const rec = workVisits[w.id] || {};
      let p = 0;
      days7.forEach(k => { const x = (rec.days || {})[k]; if (x) p += x.pv || 0; });
      return { id: w.id, pv7: p };
    })
    .sort((a, b) => b.pv7 - a.pv7);
  const active7 = board7.filter(x => x.pv7 > 0).length;
  const rank7Map = new Map();
  board7.forEach((r, i) => rank7Map.set(r.id, { rank: i + 1, total: board7.length, active: active7 }));
  const allUv7 = new Set();   // 跨本人作品去重的近 7 天访客，跳出率的分母（2026-12-07）
  const items = mine.map(w => {
    const rec = workVisits[w.id] || {};
    const trend = days.map(k => (rec.days && rec.days[k] && rec.days[k].pv) || 0);
    // 近 7 天 UV：把 7 天里每天的 uv 集合并起来再数（跨天去重，和账单原型同口径）
    const uv7set = new Set();
    days7.forEach(k => { const x = (rec.days || {})[k]; if (x) Object.keys(x.uv || {}).forEach(u => { uv7set.add(u); allUv7.add(u); }); });
    return {
      id: w.id,
      title: w.title,
      thumb: w.thumb || w.image || '',
      category: w.category,
      createdAt: w.createdAt,
      online: isVisible(w),                       // false = 审核中/未上线/已自主下架
      hidden: !!w.hidden,                         // 作者自主下架：仅自己可见
      status: w.status || 'approved',             // 站内审核：approved / pending / rejected
      stage: stageOf(w),                          // 作者进度：live / reviewing / wip
      reason: w.offlineReason || '',              // 被下架的原因（管理员填）
      progress: typeof w.progress === 'number' ? w.progress : null,
      eta: w.eta || '',
      watch: Array.isArray(w.watchers) ? w.watchers.length : 0,
      views: w.views || 0,
      likes: w.likes || 0,
      favs: w.favs || 0,
      comments: countComments(w.id),
      uv: rec.uv ? Object.keys(rec.uv).length : 0,
      shareVisits: myShareWorks[w.id] || 0,       // 这件作品被分享后带来的有效访问
      // 体验维度：真的点了「访问 / 下载」，或真的要「看/存小程序码」
      actions: workActionStats(w.id),
      actions7: workActionStats(w.id, 7),
      // 真实跳出（/out 网关）：kinds 按链接键分组（repo/site/link 或作者自起的形态名），
      // 前端只在 total > 0 时展示——网关上线前的老作品别顶着个 0 吓人
      out: (() => {
        const e = outByWork.get(w.id);
        return {
          total: e ? e.total : 0,
          d7: e ? e.d7 : 0,
          kinds: e ? Object.entries(e.kinds).sort((a, b) => b[1] - a[1]).map(([k, n]) => ({ k, n })) : []
        };
      })(),
      pv7: trend.slice(-7).reduce((a, b) => a + b, 0),
      uv7: uv7set.size,
      rank7: rank7Map.get(w.id) || null,   // { rank, total, active }：近 7 天全站排名（账单卡用）
      trend
    };
  });

  const totals = items.reduce((a, it) => ({
    works: a.works + 1,
    views: a.views + it.views,
    likes: a.likes + it.likes,
    favs: a.favs + it.favs,
    comments: a.comments + it.comments,
    shareVisits: a.shareVisits + it.shareVisits,
    visit: a.visit + it.actions.visit,
    download: a.download + it.actions.download,
    scan: a.scan + it.actions.scan,
    scanIntent: a.scanIntent + (it.actions.scan_intent || 0),
    out: a.out + it.out.total,
    // 近 7 天的跳出次数与「打开网站」按钮点击：给作者算「点开率/跳出」，两本账分开记（2026-12-07）
    out7: a.out7 + it.out.d7,
    actVisit7: a.actVisit7 + (it.actions7.visit || 0),
    pv7: a.pv7 + it.pv7
  }), { works: 0, views: 0, likes: 0, favs: 0, comments: 0, shareVisits: 0, visit: 0, download: 0, scan: 0, scanIntent: 0, out: 0, out7: 0, actVisit7: 0, pv7: 0 });

  const trend = days.map((_, i) => items.reduce((s, it) => s + it.trend[i], 0));
  const share = shareStatsOf(user.id);
  res.json({
    // uv7 跨本人作品去重（不是各作品 uv7 直接相加），才当得住跳出率的分母
    totals: { ...totals, uv7: allUv7.size, shareRegs: share.regs, points: share.points },
    days, trend,
    // 近 7 天浏览来源：站内各入口的 view 次数与占比，和后台 sources 同一套桶名
    sources: sourceView.sources,
    sourceViews: sourceView.views,
    // 近 7 天搜索词带来浏览：[{q,clicks,people,works:[{id,title,n}]}]，同人30分钟内近似归因
    searchWords: searchWordView.words,
    searchWordClicks: searchWordView.totalClicks,
    share: {
      points: share.points, visits: share.visits, regs: share.regs, rank: share.rank, totalRanked: share.totalRanked,
      promoVisits: share.promoVisits, promoRegs: share.promoRegs, promoBy: share.promoBy,
      promoMilestone: share.promoMilestone, promoMilestoneAt: share.promoMilestoneAt,
      promoMilestonePoints: share.promoMilestonePoints, promoRegBonus: share.promoRegBonus,
      invMile: share.invMile, invMileStep: share.invMileStep,
      invMileFirstPoints: share.invMileFirstPoints, invMileStepPoints: share.invMileStepPoints,
      today: share.today
    },
    checkin: checkinView(user),
    board: shareBoard(10),
    checkinBoard: checkinBoard(8),
    checkinRank: checkinRankOf(user.id),
    works: items.sort((a, b) => b.views - a.views)
  });
});

// 单件作品的数据（作品数据整页「按作品查」用，2026-12-10）
// /api/me/stats 下发的是「我全部作品」的汇总，来源那一栏（sources/sourceViews）也是全站聚合口径；
// 点开某一件时如果还拿全站数字，看着就像假筛选。这里只补「按这一件重算」的几项：
// 来源、近 7 天访客（跨天去重）、按钮点击、真实跳出。趋势/曝光/点赞收藏在主接口的 works[] 里已有，不重复下发。
// authorSourceStats 自带 60 秒缓存，来回切作品不会反复扫行为日志。
app.get('/api/me/stats/work/:id', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const w = works.find(x => x.id === req.params.id && !x.deleted);
  if (!w) return res.status(404).json({ error: '作品不存在' });
  if (w.userId !== user.id && !isAdmin(req)) return res.status(403).json({ error: '只能查看自己的作品数据' });
  const sv = authorSourceStats([w.id], 7);
  const sw = authorSearchWordStats([w.id], 7);
  const rec = workVisits[w.id] || {};
  const uvSet = new Set();
  const now = new Date();
  for (let i = 6; i >= 0; i--) {
    const k = dateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - i));
    const x = (rec.days || {})[k];
    if (x && x.uv) Object.keys(x.uv).forEach(u => uvSet.add(u));
  }
  const a7 = workActionStats(w.id, 7);
  const OUT_NOW = Date.now();
  let out7 = 0;
  loadOutClicks().forEach(r => {
    if (r.workId === w.id && OUT_NOW - (Date.parse(r.ts) || 0) <= 7 * 86400000) out7++;
  });
  res.json({ ok: true, id: w.id, days: 7, views: sv.views, sources: sv.sources, uv7: uvSet.size, actVisit7: a7.visit || 0, out7,
    searchWords: sw.words, searchWordClicks: sw.totalClicks });
});

// 编辑回填：统计面板「作品明细」里点「编辑」用。
// 和 /api/works/:id 的区别：待审 / 被下架的作品只有管理员能通过详情接口打开，
// 但作者本人恰恰要能改（改完重新进审核），所以这里按「本人或管理员」放行，不看对外展示状态。
app.get('/api/me/works/:id', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const w = works.find(x => x.id === req.params.id && !x.deleted);
  if (!w) return res.status(404).json({ error: '作品不存在' });
  if (w.userId !== user.id && !isAdmin(req)) {
    return res.status(403).json({ error: '只能编辑自己的作品' });
  }
  res.json({ ...publicWork(w, user), introHtml: md.render(w.prompt || '') });
});

// 分类
// 前端每次页面浏览上报一次（PV +1；UV 按账号 / 浏览器标识去重，见 trackVisit）
app.post('/api/track', (req, res) => {
  const body = req.body || {};
  const p = String(body.path || '/');
  if (p.startsWith('/admin')) return res.json({ ok: true, skipped: true });
  if (!rateLimit('track:' + clientIp(req), 900, 3600000)) return res.json({ ok: true, skipped: true });
  let wid = String(body.workId || '');
  if (!wid) {
    const m = p.match(/^\/w\/([A-Za-z0-9_-]+)/);
    if (m) wid = m[1];
  }
  // 动作埋点（点访问 / 点下载 / 看小程序码）：只记动作，不再重复计浏览
  const action = String(body.action || '');
  // 2026-12-23：真实手势信号（机器人防误伤试运行白名单），只记 bot-guard.json，不进任何现有口径
  if (action === 'engage') { botGuardEngage(req, body); return res.json({ ok: true }); }
  // 首页「随便逛逛」：曝光（批量 ids）与详情点击。按「人」去重，口径见 docs/discover-spec-v1.md。
  // 模块展示没开（阶段 1）也照常记录：先攒数据，阶段 2 开权重时才有 CTR 可算。
  if (action === 'expo') return res.json(recordExpo(req, body));
  if (action === 'expoClick') return res.json(recordExpoClick(req, body));
  // 小程序「一键直达」点击计入跳转（2026-12-14 站长定）：和产品主页 /out 跳转写同一本账
  // （outlink-clicks.log，k='miniLink'），自动进榜单按人去重 ×0.1 计分与「跳转次数」统计。
  // 访客键用 expoPersonKey（登录 u: > 小程序 deviceId d:），不走 outVisitorKey 的 IP 兜底——
  // 小程序用户都在运营商 NAT 后，按 IP 会把一堆真人并成一个，deviceId 才是这个端的人。
  // 作者本人点自己的作品不算（同 trackWorkAction 口径），机器人也不记；同人同天去重交给 outClickIndex。
  if (action === 'miniDirect') {
    if (wid) {
      const mw = works.find(x => x && x.id === wid);
      const mu = currentUser(req);
      if (mw && !(mu && mw.userId === mu.id) && deviceOf(req, false) !== 'bot') {
        const mvp = expoPersonKey(req, body);
        outClickLog({ ts: new Date().toISOString(), workId: wid, k: 'miniLink', host: 'wxapp', v: mvp || ('ip:' + clientIp(req)) });
      }
    }
    return res.json({ ok: true });
  }
  if (action) {
    if (wid) trackWorkAction(req, wid, action, String(body.type || ''));
    return res.json({ ok: true });
  }
  // site:false → 只记作品维度，不重复计站点 PV（弹窗打开作品时用）
  // platform:'mini' → 小程序来源：站点 PV/UV 存独立分桶，作品维度按 deviceId 去重
  const platform = body.platform === 'mini' ? 'mini' : 'web';
  const deviceId = platform === 'mini' && /^[A-Za-z0-9_-]{6,64}$/.test(String(body.deviceId || ''))
    ? String(body.deviceId) : '';
  // 网页 / H5 / App webview 的本机标识（前端 dm_vid，和广告计费同一个值）。
  // 只用来认「人」，不参与限频（限频仍按 IP）；格式校验跟前端生成规则一致。
  const webVid = platform === 'web' && /^[A-Za-z0-9_-]{8,40}$/.test(String(body.vid || ''))
    ? String(body.vid) : '';
  const opts = { platform, deviceId, vid: webVid };
  // 流量构成：ref 是前端传的 document.referrer（来源页），entry 表示这是本次打开的第一屏。
  // 都只是画像维度，缺了不影响 PV/UV 计数。
  opts.path = p;
  opts.ref = String(body.ref || '').slice(0, 300);
  opts.entry = body.entry === true;
  // 站点 PV/UV 只认真人浏览器：和作品浏览（trackWorkVisit）同一道 UA 闸——
  // curl / python 脚本没有正常浏览器 UA，deviceOf 识别出的爬虫（含 headless）也拦下，
  // 两关都过才进站点统计，页脚「今日 / 累计」的数字就是真实访问口径。
  // 叠加已有的防刷：单接口 900 次/小时限频、单访客单日 PV 计 50 次封顶、排除名单事后扣除。
  const uaOk = /Mozilla|Chrome|Safari|Firefox|Edg|MicroMessenger/i.test(String(req.headers['user-agent'] || ''));
  if (body.site !== false && uaOk && deviceOf(req, false) !== 'bot') {
    trackVisit(req, opts);
    botGuardRecord(req, opts);   // dry-run 对照账：和 trackVisit 同一道门，raw 才能对上
  }
  // 作品详情页额外记一份作品维度 PV / UV
  if (wid) trackWorkVisit(req, wid, opts);
  res.json({ ok: true });
});

// 扫码落地：记一次真实扫码 → 跳转。这条路径拿到的是「真的有人扫并打开了」，不是意图估算
// 短链统一走 /go/<code>；/s/ 曾和匿名投稿进度查询撞过路由（短链先注册把 /s/ 全拦了，
// 进度链接成了死代码），所以短链挪到 /go/，/s/ 让给进度查询——但已印出去的老二维码是 /s/ 码，
// 那边先查一遍短码索引兜底，老码不过期
function scanShortHit(code) {
  if (!code) return null;
  let hit = shortIndexMap().get(code);
  if (!hit) hit = shortIndexMap(true).get(code);   // 刚发布的作品索引还没刷新
  return hit || null;
}
function scanLanding(req, res, code) {
  // 防脚本兜底：正常扫码一个 IP 一小时撑死几十次
  if (!rateLimit('go:' + clientIp(req), 120, 3600000)) return res.status(429).type('html').send(qrMissPage('请求太频繁，稍后再试'));
  const hit = scanShortHit(code);
  if (!hit) return res.status(404).type('html').send(qrMissPage('这个短链不存在或已失效'));
  const w = works.find(x => x.id === hit.workId);
  if (!w || !isVisible(w)) return res.status(404).type('html').send(qrMissPage('作品已下架或还没上线'));
  // 作者可能刚改过链接：以作品当前数据为准，别把老访客送去过期地址
  const live = qrTargetsOf(w).find(e => e.t === hit.t);
  const url = (live && live.url) || hit.url;
  // 分享卡片上的码带 ?ref=<分享者>：扫码记「人数」并给分享者计灯火；详情页/海报上的码不带 ref，只记人数
  const ref = String(req.query.ref || '').trim().slice(0, 30);
  // 2026-12-12：扫码带 ref 时顺手把分享者种进 cookie，落到干净地址（和 /r/ 路径式分享同一套落地面）。
  // 不再往 Location 上拼 ?ref= —— 地址栏干净，且 /u/:name 的 301 也不会把归因参数吃掉。
  const refCk = (() => {
    const u = resolveShareUser(ref);
    return u ? `dm_ref=${encodeURIComponent(String(u.id))}; Path=/; Max-Age=${7 * 24 * 3600}; SameSite=Lax` : '';
  })();
  // 灯火解锁的作品：短链不能当免费入口——扫码一律回站内详情页，页面上有解锁按钮
  if (w.paidModel === 'lamp') {
    recordScan(req, w, hit.t === 'detail' ? '详情页' : (hit.t === 'site' ? '产品主页' : hit.t), ref);
    if (refCk) res.setHeader('Set-Cookie', refCk);
    return res.redirect(302, siteOrigin(req) + workPathOf(w));   // 2026-12-10：扫码落点用固定链接
  }
  // 'detail' 是分享卡片的默认落地点：扫码的人先看站内详情页，别直接送出站。
  // 仍记一次扫码（人数 + 分享者灯火），ref 继续往详情页带，注册归因那条链才不断。
  const isDetail = hit.t === 'detail';
  recordScan(req, w, isDetail ? '详情页' : (hit.t === 'site' ? '产品主页' : hit.t), ref);
  if (isDetail) {
    if (refCk) res.setHeader('Set-Cookie', refCk);
    return res.redirect(302, siteOrigin(req) + workPathOf(w));   // 2026-12-10：扫码落点用固定链接
  }
  res.redirect(302, url);
}
app.get('/go/:code', (req, res) => {
  scanLanding(req, res, String(req.params.code || '').replace(/[^a-z0-9]/gi, '').slice(0, 16));
});

// ---------- 分享链接：路径式归因 /r/<分享者id>（2026-12-12）----------
// 把原来的 ?ref=<id> 换成路径前缀，分享出去像「某个人的页面」，不再是一眼可辨的追踪参数。
//   /r/<id>             → 302 到首页
//   /r/<id>/w/<作品id>  → 302 到作品页（后面接任意站内路径都按同一规则剥掉前缀）
// 落地只做两件事：把分享者写进 cookie（前端 captureRef 照旧走 /api/ref/visit 上报），
// 然后 302 到干净地址。计分判定完全没动（仍是服务端按 IP 去重），老的 ?ref= 链接继续有效。
// 不复用 /go/：那是按作品预生成、只认固定落点的扫码短链，做不了「按人归因到任意页」。
function refPathTarget(rest) {
  if (!rest) return '/';
  if (!rest.startsWith('/') || rest.startsWith('//')) return '/';
  // 只放行站内相对路径：挡协议、反斜杠、上跳和换行（防开放重定向）
  if (/[\r\n\\]/.test(rest) || rest.includes('..')) return '/';
  return rest;
}
app.get('/r/*', (req, res) => {
  const raw = String(req.params[0] || '');
  const seg = raw.split('/');
  const code = String(seg.shift() || '').trim();
  const rest = refPathTarget(seg.length ? '/' + seg.join('/') : '');
  // 保留原 query（外宣链接的 ?fr= 要跟着落到目标页）
  const qi = (req.originalUrl || '').indexOf('?');
  const qs = qi >= 0 ? String(req.originalUrl || '').slice(qi) : '';
  const dest = siteOrigin(req) + rest + qs;
  res.setHeader('Cache-Control', 'no-store');
  const sharer = resolveShareUser(code);
  if (!sharer) return res.redirect(302, dest);   // 认不出的人：照常跳，不种 cookie
  // cookie 里统一写 id：路径上可能是账号名/emoji 名，落成 id 后前端上报不用再解析一次
  res.setHeader('Set-Cookie', `dm_ref=${encodeURIComponent(String(sharer.id || code))}; Path=/; Max-Age=${7 * 24 * 3600}; SameSite=Lax`);
  res.redirect(302, dest);
});
app.get('/r', (req, res) => res.redirect(302, siteOrigin(req) + '/'));

// ---------- 外链出口网关 /out/<workId>?k=<key> ----------
// 作品详情页（弹窗 + 服务端 SEO 页）的外链都从这里 302 跳出去：
//  · 防 SEO 权重外泄：落地页外链不再是直链，nofollow 跟着跳转链传下去
//  · 域名黑名单：已知钓鱼/恶意站点直接拦下（data/outlink-block.json，可选文件手工维护）
//  · 点击留痕：data/outlink-clicks.log 按行追加，作者/站长能对出「这个链接真的被点过几次」
//  · 不收任意 URL：k 是链接的键名（repo/site/link/形态名），真实地址永远从作品数据里现查，
//    作者改了链接也立刻生效，同时天然杜绝开放重定向（?u= 任意网址那种钓鱼温床）
const OUT_BLOCK_FILE = 'data/outlink-block.json';
let outBlockCache = { at: 0, hosts: new Set() };
function outBlockedHosts() {
  if (Date.now() - outBlockCache.at > 60000) {
    // 两种写法都认：{"hosts":["a.com","b.com"]}（推荐，以后好扩展字段）或纯 ["a.com","b.com"]
    const raw = readJSON(OUT_BLOCK_FILE.replace(/^data\//, ''), {});
    const arr = Array.isArray(raw) ? raw : (Array.isArray(raw.hosts) ? raw.hosts : []);
    const list = arr
      .map(s => String(s || '').trim().toLowerCase().replace(/^www\./, ''))
      .filter(Boolean);
    outBlockCache = { at: Date.now(), hosts: new Set(list) };
  }
  return outBlockCache.hosts;
}
// 内网/保留地址一律不放行：防止网关被拿来生成「看似本站、实则跳内网」的链接
function outHostBad(host) {
  const h = String(host || '').toLowerCase().replace(/\.$/, '');
  if (!h || h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) return true;
  // IPv6 字面量在 URL.hostname 里带方括号，只有它才按 ULA / 链路本地前缀拦；
  // 直接拿 startsWith('fc'/'fd'/'fe80') 会误伤 fc.awaw.cc、fd94d0e4.pinme.dev 这种正常域名。
  const ipv6 = h.match(/^\[([^\]]+)\]$/);
  if (ipv6) {
    const addr = ipv6[1];
    if (addr === '::1' || /^(fc|fd|fe[89ab])/i.test(addr)) return true;
  } else if (h === '::1') return true;
  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (m) {
    const o = m.slice(1).map(Number);
    if (o.some(x => x > 255)) return true;
    if (o[0] === 127 || o[0] === 10 || o[0] === 0 || o[0] === 169 && o[1] === 254) return true;
    if (o[0] === 192 && o[1] === 168) return true;
    if (o[0] === 172 && o[1] >= 16 && o[1] <= 31) return true;
    if (o[0] === 100 && o[1] >= 64 && o[1] <= 127) return true;
  }
  return outBlockedHosts().has(h.replace(/^www\./, ''));
}
function outMissingPage(msg) {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${msg}</title>
<style>body{font-family:system-ui,-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;background:#f6f7fb;color:#374151}main{text-align:center;padding:32px}b{font-size:18px}p{color:#9aa3b2;font-size:14px}a{color:#6366f1}</style></head>
<body><main><b>${msg}</b><p><a href="/">返回造梦橱窗</a></p></main></body></html>`;
}
function outClickLog(rec) {
  // 2026-12-17 实时统计：点击落盘成功后立刻让聚合缓存失效，详情页重拉就能看到最新跳出数（原来最长等 30s）。
  // 只置 at=0 不直接重算：真正重建推迟到下一次读数（outClickIndex 见缓存过期才扫），不在跳转路径上做重活。
  try { require('fs').appendFile(OUT_BLOCK_FILE.replace('outlink-block.json', 'outlink-clicks.log'), JSON.stringify(rec) + '\n', () => { outClickIdxCache.at = 0; }); } catch { /* 日志失败不影响跳转 */ }
}
// 外链点击留痕的机器人闸（2026-12-01）：实测代理脚本会直打 /out/<id>，没有来源页，
// UA 又是 Chrome/148.0.0.0 这种占位版本或 meta-externalagent 之类抓取器。真人从作品页点出去，
// 浏览器一定带本站 Referer；这里只卡「要不要记一笔」，不拦跳转，Referer 被隐私设置删掉的真人照样能出去。
// 登录用户直接放行：作品作者/站长从后台或书签点自己的链接，不该被统计闸挡在门外。
function outClickIsHuman(req) {
  if (currentUser(req)) return true;
  const h = req.headers || {};
  const ua = String(h['user-agent'] || '');
  if (deviceOf(req, false) === 'bot' || /externalagent|meta-externalagent|facebookexternalhit/i.test(ua)) return false;
  const ref = String(h.referer || '');
  if (!ref) return false;
  try {
    const refHost = new URL(ref).hostname.toLowerCase().replace(/^www\./, '');
    const selfHost = String(h.host || '').split(':')[0].trim().toLowerCase().replace(/^www\./, '');
    return !!refHost && !!selfHost && refHost === selfHost;
  } catch { return false; }
}
// 外链点击的访客键（2026-12-11）：产品主页点击从今天起参与「7日飙升」计分，必须按人认、按作品去重——
// 同一个人在一件多形态作品上把 Web / macOS / 源码挨个点一遍，只能算 1 次，否则多链接作品天然多拿分。
// 键的语义与 trackWorkVisit 完全一致：登录 u: / 小程序 d: / 网页本机 v:（dm_vid）/ IP 兜底。
// 这里只做归并，不参与 UV 计数，也不改任何现有统计口径。
function outVisitorKey(req) {
  try {
    const u = currentUser(req);
    if (u) return 'u:' + u.id;
    const m = String((req.headers || {}).cookie || '').match(/(?:^|;\s*)dm_vid=([^;]+)/);
    if (m) return 'v:' + decodeURIComponent(m[1]).slice(0, 48);
  } catch { /* 认不出人就走 IP 兜底 */ }
  return 'ip:' + clientIp(req);
}
// 2026-12-19 站长：外链跳出与浏览量同口径，作者点自己的产品链接不算跳出。
// 浏览量那边 trackWorkVisit 开头就把作者本人排除了；外链这边原来没排，作者刚发布去试一下链接，
// 详情页就会算出「1 人浏览了 2 次 其中 2 人去了产品主页」这种比浏览人数还多的怪数。
// 只在服务端拦：前端照常上报，这里不记账；跳转本身不受影响。读日志时也按同一规则过滤，历史脏行一并清掉。
let outAuthorCache = { len: -1, at: 0, map: null };
function outAuthorMap() {
  if (outAuthorCache.map && outAuthorCache.len === works.length && Date.now() - outAuthorCache.at < 15000) return outAuthorCache.map;
  const m = new Map();
  for (const w of works) if (w && w.id && w.userId) m.set(w.id, 'u:' + w.userId);
  outAuthorCache = { len: works.length, at: Date.now(), map: m };
  return m;
}
function outClickRowIsAuthor(r) {
  return !!(r && r.workId && r.v && outAuthorMap().get(r.workId) === r.v);
}
function outClickReqIsAuthor(req, workId) {
  const u = currentUser(req);
  return !!(u && outAuthorMap().get(workId) === 'u:' + u.id);
}
// 2026-12-30 站长：外链点击统计与详情页浏览同闸（反刷）。
// 12-29 实测：单个机房 IP 45.8.204.112 在 2 小时内换 372 个 dm_vid、轮换 11 种常规 UA、
// 带同源 Referer 打 /out，把 Mimi 的「打开产品主页」刷成 158 人 / 160 次；而浏览侧有
// 同 IP 每小时 30 PV / 每天 100 PV、每 IP 每天 50 台设备 UV 的闸，只留下 76 个当日 UV，
// 于是出现了「点出去的人比看过详情页的人还多」的怪数。
// 外链原来只有 240 次/小时/IP 且没有设备配额，脚本压着上限就能把次数变成人数；
// 现在对齐浏览侧三道闸，超限只不记统计，302 跳转照常，不影响真实访客。
const OUT_CLICK_PER_IP_HOUR = 30;
const OUT_CLICK_PER_IP_DAY = 100;
const OUT_CLICK_UV_DEVICES_PER_IP = 50;
const outClickUvIpDevices = new Map();   // '<workId>|<日期>' → Map<ipHash, Set<v>>
function outClickUvDeviceAllowed(workId, ipHash, v) {
  const dk = dateKey();
  if (outClickUvIpDevices.size > 5000) {
    for (const k of outClickUvIpDevices.keys()) if (!k.endsWith('|' + dk)) outClickUvIpDevices.delete(k);
  }
  const key = workId + '|' + dk;
  let m = outClickUvIpDevices.get(key);
  if (!m) { m = new Map(); outClickUvIpDevices.set(key, m); }
  let set = m.get(ipHash);
  if (!set) { set = new Set(); m.set(ipHash, set); }
  if (set.has(v)) return true;
  if (set.size >= OUT_CLICK_UV_DEVICES_PER_IP) return false;
  set.add(v);
  return true;
}
function outClickAllowedToLog(req, workId) {
  if (!outClickIsHuman(req) || outClickReqIsAuthor(req, workId)) return false;
  const ipHash = ipKeyOf(req);
  if (!rateLimit('out:' + workId + ':' + ipHash, OUT_CLICK_PER_IP_HOUR, 3600000)) return false;
  if (!rateLimit('outd:' + workId + ':' + ipHash, OUT_CLICK_PER_IP_DAY, 86400000)) return false;
  // 登录用户 u: 与 trackWorkVisit 一致不按设备配额卡；匿名按 v:（dm_vid）/ ip: 兜底归同 IP 设备配额
  if (currentUser(req)) return true;
  return outClickUvDeviceAllowed(workId, ipHash, outVisitorKey(req));
}
// ---------- 出站链接拼 utm_source ----------
// 给「真的跳出站外」的链接带上来源标记（utm_source=zm94.com）：对方装了 GA / 百度统计这类
// utm 体系的，就能在自家后台认出「这波流量来自造梦橱窗」，与本站 /out 的点击留痕一内一外对上账。
// 三条护栏，宁可不拼也不能把链接拼坏：
//  1) 安装包等文件直链不拼：很多 CDN 签名 URL 对参数敏感，多一个参数就 403/404；
//  2) 已带 utm_source 的不覆盖（那是作者自己的渠道归因）；带签名参数（X-Amz-*/token/sig）的也不拼；
//  3) 参数插在 #hash 之前、已有 query 用 & 接（URL#searchParams 天然如此）。
// 另：apps.apple.com / itunes.apple.com 不拼——苹果后台只认自己那套 App Analytics 活动链接
// （pt + ct，要开发者自己在 App Store Connect 生成），拼 utm 纯属死重，还把链接弄长。
const UTM_SOURCE = 'zm94.com';
const UTM_FILE_SKIP_RE = /\.(exe|msi|dmg|pkg|apk|ipa|zip|rar|7z|tar|gz|deb|rpm|appimage|iso)(?:[?#]|$)/i;
const UTM_SIGNED_RE = /(?:[?&])(?:x-amz-|token=|sig=|signature=|awsaccesskeyid=)/i;
const UTM_HOST_SKIP = new Set(['apps.apple.com', 'itunes.apple.com']);
function outUtmUrl(url) {
  try {
    const u = new URL(url);
    if (UTM_FILE_SKIP_RE.test(u.pathname)) return url;
    if (UTM_SIGNED_RE.test(u.search)) return url;
    if (UTM_HOST_SKIP.has(u.hostname.toLowerCase())) return url;
    if (u.searchParams.has('utm_source')) return url;
    u.searchParams.set('utm_source', UTM_SOURCE);
    return u.toString();
  } catch { return url; }
}
// 2026-12-17：把「校验真实地址」和「记录点击」拆开。详情页可提前解析并在点击后异步上报，
// 用户不必先等 /out 的 302；旧 /out 保留作兼容与未预取时的兜底。
function resolveOutLink(req) {
  const id = String((req.params && req.params.workId || req.query.workId) || '').slice(0, 40);
  const k = String(req.query.k || '').trim().slice(0, 30);
  const w = works.find(x => x.id === id);
  if (!w || !isVisible(w)) return { status: 404, msg: '作品不存在或还没上线' };
  let url = '';
  // 2026-12-18：英文面填了海外链接的作品，所有产品入口都只跳海外地址——
  // /out 是文件/接口，enHtmlRewrite 不会给它加 /en 前缀，所以语言靠链接上的 lang=en
  // （或英文面 fetch 自动带的 x-zm-lang: en）传递；中文面两条旗都不成立，走原来的国内链接。
  const wantEn = String(req.query.lang || '') === 'en' || isEnReq(req);
  const overseas = wantEn ? safeEnLink(String(w.linkOverseas || '')) : '';
  const affiliate = affiliateWebLinkOf(w);
  if (affiliate && k !== 'repo') url = affiliate;   // 返佣入口优先，中英文面都不能绕到直连主页
  else if (overseas && k !== 'repo') url = overseas;   // 源码仓库是独立证据，不跟着产品链接换海外
  else if (k === 'repo') url = w.repo || '';
  else if (k === 'site') url = w.site || '';
  else if (k === 'link') url = w.link || '';
  else if (k && w.links) url = w.links[k] || '';
  url = String(url || '').trim();
  if (!/^https?:\/\//i.test(url)) return { status: 404, msg: '这个链接不存在或已失效' };
  let host = '';
  try { host = new URL(url).hostname; } catch { return { status: 404, msg: '这个链接不存在或已失效' }; }
  if (outHostBad(host)) return { status: 403, msg: '这个链接已被拦截，如果你认为它没问题请联系站长' };
  return { status: 200, id, k, host, url: outUtmUrl(url) };
}
function outLinkError(res, r) {
  return res.status(r.status).type('html').send(outMissingPage(r.msg));
}
// 预取接口：只校验并返回最终地址，不记点击；结果必须现场取，作者改链接后下一次预取就生效。
app.get('/api/out/resolve', (req, res) => {
  if (!rateLimit('out-resolve:' + clientIp(req), 600, 3600e3)) return res.status(429).json({ error: '请求太频繁，稍后再试' });
  const r = resolveOutLink(req);
  if (r.status !== 200) return res.status(r.status).json({ error: r.msg });
  res.set('Cache-Control', 'no-store');
  res.json({ url: r.url });
});
// 点击上报接口：sendBeacon 异步调用，不阻塞新窗口打开；统计闸与详情页浏览同口径。
// 保留一道宽松的接口防滥用限频（240/h），真正决定「记不记账」的是 outClickAllowedToLog。
app.post('/api/out/click', (req, res) => {
  if (!rateLimit('out-req:' + clientIp(req), 240, 3600e3)) return res.status(429).end();
  const r = resolveOutLink(req);
  if (r.status !== 200) return res.status(r.status).end();
  if (outClickAllowedToLog(req, r.id)) outClickLog({ ts: new Date().toISOString(), workId: r.id, k: r.k, host: r.host, v: outVisitorKey(req) });
  res.status(204).end();
});
app.get('/out/:workId', (req, res) => {
  const r = resolveOutLink(req);
  if (r.status !== 200) return outLinkError(res, r);
  // 只给真人留痕；机器人和超闸流量照常 302，但不再污染作者/站长的外链点击看板。
  // v 从 2026-12-11 起写入：飙升榜「产品主页点击」要按人去重，老日志没有这个字段（按行计一次，见 outClickIndex）。
  if (outClickAllowedToLog(req, r.id)) outClickLog({ ts: new Date().toISOString(), workId: r.id, k: r.k, host: r.host, v: outVisitorKey(req) });
  res.set('Cache-Control', 'no-store');
  res.redirect(302, r.url);
});

// ---------- 后台「外链点击」看板 ----------
// 数据源就是上面 /out 网关按行追写的 outlink-clicks.log（{ts,workId,k,host}），不再另开一份计数。
// 只做增量解析：文件只会往后加，记住已读字节数，下次只读新尾巴；被清空或轮转（size 变小）就从头来。
// 两条口径（页面文案同步写死，免得以后自己看不懂）：
//  1) 这是「真的跳出去了」的次数，点一次记一次，不按人去重；
//  2) 网关 2026-11-12 才上线，之前外链是直链、服务端看不到，所以更早的日子没有数。
//     以前拿 work-actions 的按钮点击做过「历史近似」，口径不同（含「点了没跳出去」），2026-11-12 起不再在后台展示。
const OUT_LOG_MAX_ROWS = 200000;
const outLog = { file: '', size: 0, rows: [], partial: '', capped: false, head: '' };
function outLogPath() {
  // 网关写的是相对 cwd 的 data/；DATA_DIR 允许被环境变量挪到别处，两个位置都认，取最近写入的那个
  let best = '', at = -1;
  for (const p of [fileOf('outlink-clicks.log'), path.resolve('data/outlink-clicks.log')]) {
    try { const st = fs.statSync(p); if (st.mtimeMs > at) { at = st.mtimeMs; best = p; } } catch { /* 没有就换下一个 */ }
  }
  return best;
}
function loadOutClicks() {
  const file = outLogPath();
  if (!file) return outLog.rows;
  if (file !== outLog.file) { outLog.file = file; outLog.size = 0; outLog.rows = []; outLog.partial = ''; outLog.capped = false; outLog.head = ''; }
  let st;
  try { st = fs.statSync(file); } catch { return outLog.rows; }
  // 首行指纹：日志被 logrotate / 手工重写时 size 可能不减反增，只比大小会把旧数据和新数据串在一起。
  // 正常追加时首行永远不变，这道校验零成本；变了就整份重来。
  let head = '';
  try {
    const fd0 = fs.openSync(file, 'r');
    try { const b = Buffer.alloc(200); const n = fs.readSync(fd0, b, 0, 200, 0); head = b.slice(0, n).toString('utf8'); } finally { fs.closeSync(fd0); }
  } catch { /* 读不到就按大小判断 */ }
  if (head && outLog.head && head !== outLog.head) { outLog.size = 0; outLog.rows = []; outLog.partial = ''; outLog.capped = false; }
  outLog.head = head;
  if (st.size < outLog.size) { outLog.size = 0; outLog.rows = []; outLog.partial = ''; outLog.capped = false; }
  if (outLog.capped || st.size === outLog.size) return outLog.rows;
  try {
    const len = st.size - outLog.size;
    const buf = Buffer.alloc(len);
    const fd = fs.openSync(file, 'r');
    try { fs.readSync(fd, buf, 0, len, outLog.size); } finally { fs.closeSync(fd); }
    outLog.size = st.size;
    const parts = (outLog.partial + buf.toString('utf8')).split('\n');
    outLog.partial = parts.pop() || '';        // 最后可能是没写完的半行，留到下次
    for (const line of parts) {
      if (!line.trim()) continue;
      try {
        const r = JSON.parse(line);
        if (!r || !r.ts || !r.workId) continue;
        // 2026-12-19：作者本人的历史跳出记录不再进内存（写入口已拦，这里兼容旧日志）
        if (outClickRowIsAuthor(r)) continue;
        outLog.rows.push({ ts: String(r.ts), workId: String(r.workId), k: String(r.k || ''), host: String(r.host || ''), v: String(r.v || '') });
      } catch { /* 脏行/半行跳过，不影响其余统计 */ }
    }
    if (outLog.rows.length > OUT_LOG_MAX_ROWS) {
      outLog.rows = outLog.rows.slice(-OUT_LOG_MAX_ROWS);
      outLog.capped = true;                    // 保险丝：到这个量级该换真正的时序库了
    }
  } catch { /* 读不出来就按已有数据出页面，跳转本身不受影响 */ }
  return outLog.rows;
}
// ---------- 产品主页点击聚合（2026-12-11，给榜单计分用） ----------
// 一次遍历把日志建成「北京自然日 → 作品 → 访客集合」的索引，30 秒缓存：
//   · 日榜要「某一天」的点击，飙升榜要「近 7 天」的点击，两处共用一份索引，不各扫一遍 20 万行；
//   · 同一访客对同一作品在一个窗口里只算 1 次（多形态作品点 Web 再点 macOS 不算两次）；
//   · 老日志没有 v（网关 12-11 前不记身份），用 ts+k 造近似唯一的键按行计，历史数据不归零。
let outClickIdxCache = { at: 0, days: null };
function outClickIndex() {
  if (outClickIdxCache.days && Date.now() - outClickIdxCache.at < 30000) return outClickIdxCache.days;
  const days = new Map();
  for (const r of loadOutClicks()) {
    const t = new Date(r.ts).getTime();
    if (!t) continue;
    // 2026-12-12 修：这里原用 bjDay()（toLocaleDateString + timeZone）。
    // 那条路径每次调用要建一次 Intl 格式化，20 万行日志跑下来是秒级、并且是同步阻塞，
    // 直接把事件循环钉死（01:16 发版后整站不响应就是这个）。+8 小时取 ISO 日期，结果完全等价。
    const dk = new Date(t + 8 * 3600e3).toISOString().slice(0, 10);
    let dm = days.get(dk);
    if (!dm) days.set(dk, dm = new Map());
    let set = dm.get(r.workId);
    if (!set) dm.set(r.workId, set = new Set());
    set.add(r.v || ('legacy:' + t + ':' + r.k));
  }
  outClickIdxCache = { at: Date.now(), days };
  return days;
}
function outClickCount(workId, day) {
  const dm = outClickIndex().get(day);
  const set = dm && dm.get(workId);
  return set ? set.size : 0;
}
// 2026-12-12 修：这个函数是「按作品」被调用的（weekHotParts / weekHotActive 每件作品各来一次），
// 而它每次都要把整个索引重新合并一遍。852 件作品 = 852 遍全量聚合 → CPU 100%、整站请求排队。
// 现在按「索引版本 + 窗口天数」缓存：索引 30 秒一换，聚合结果跟着换，循环里调用就是查一次表。
// 2026-12-12 再扩 30 日窗口（飙升榜从「近 7 天」一档变成 7 天 / 30 天两档）：同一次页面加载
// 会先后取两档（首屏 7 天角标 + 榜单页 30 天），单槽缓存互相顶掉就变成每次调用全量重合并——
// 那正是 12-11 CPU 100% 的形状。改成按天数各存一格，两条窗口各算各的，互不覆盖。
const outClickAggCaches = new Map();   // days → { idxAt, win }
function outClickAgg(days = 7) {
  const idx = outClickIndex();
  const hit = outClickAggCaches.get(days);
  if (hit && hit.win && hit.idxAt === outClickIdxCache.at) {
    return hit.win;
  }
  const from = new Date(Date.now() - (days - 1) * 86400000 + 8 * 3600e3).toISOString().slice(0, 10);
  const map = new Map();
  for (const [dk, dm] of idx) {
    if (dk < from) continue;
    dm.forEach((set, id) => {
      let s = map.get(id);
      if (!s) map.set(id, s = new Set());
      set.forEach(v => s.add(v));   // 窗口内同一个人只算一次，不分天
    });
  }
  const counts = {};
  map.forEach((s, id) => { counts[id] = s.size; });
  outClickAggCaches.set(days, { idxAt: outClickIdxCache.at, win: counts });
  return counts;
}
// 产品主页点击的「累计」视图（2026-12-12）：新作 7日/30日榜的日均分和飙升榜同一套权重
// （2026-12-17 起 score() 自己已含「跳转人数×0.1」，这里不再另加；此前是 score() 不含、日均另加×6）。
// 所以这里单独给一份「按人跨天去重」的累计点击表：一个人这周点过、下周再点，累计只算 1 个，
// 与榜单「一人一票」的前提一致。跟着日志索引缓存走，30 秒最多重建一次。
// 不要改成在排序里调 outClickAgg(7)/outClickAgg(30)：那个缓存只存一个窗口，
// 首屏同时排 7 日榜和 30 日榜时会反复全量合并（12-11 那次 CPU 100% 就是这个形状）。
let outClickTotalCache = { idxAt: 0, map: null };
function outClickTotals() {
  const idx = outClickIndex();
  if (outClickTotalCache.map && outClickTotalCache.idxAt === outClickIdxCache.at) return outClickTotalCache.map;
  const union = new Map();
  for (const dm of idx.values()) {
    dm.forEach((set, id) => {
      let s = union.get(id);
      if (!s) union.set(id, s = new Set());
      set.forEach(v => s.add(v));
    });
  }
  const counts = {};
  union.forEach((s, id) => { counts[id] = s.size; });
  outClickTotalCache = { idxAt: outClickIdxCache.at, map: counts };
  return counts;
}
// 总榜行右侧「产品主页点击」展示用（2026-12-12 站长要）：这里数的是**跳出次数**，点一次记一次，
// 不按人去重——和计分用的 outClickTotals()（人×0.1）故意分开：一个回答「被点开几次」，
// 一个回答「多少人点过」。总榜综合分不含点击，这一项纯展示，别拿它去改排序。
// 跟着日志索引缓存走（30 秒），避免在列表循环里反复扫 20 万行。
let outClickRawCache = { idxAt: 0, totals: {} };
function outClickRawTotals() {
  outClickIndex();
  if (outClickRawCache.idxAt === outClickIdxCache.at) return outClickRawCache.totals;
  const totals = {};
  for (const r of loadOutClicks()) if (r.workId) totals[r.workId] = (totals[r.workId] || 0) + 1;
  outClickRawCache = { idxAt: outClickIdxCache.at, totals };
  return totals;
}
// k 的取值来自作品 links 的键名（作者自己起的名，如 Web / 小程序）或固定键 repo/site/link
const OUT_KIND_LABEL = { repo: '源码仓库', site: '产品主页', link: '作品链接', miniLink: '小程序直达' };
const outKindLabel = k => OUT_KIND_LABEL[k] || (k || '未标注');

// 详情页要按链接类型取真实跳出次数（2026-12-12）。榜单索引只存访客集合、不存 k，
// 所以单独按日志版本缓存一份「作品 + 链接类型」次数表；30 秒内多次打开详情不再反复扫 20 万行。
let outClickKindCache = { idxAt: 0, totals: {}, byWork: {}, byWorkUv: {} };
function outClickKindTotals() {
  outClickIndex();   // 先刷新增量日志，版本以索引缓存为准
  if (outClickKindCache.idxAt === outClickIdxCache.at) return outClickKindCache.totals;
  const totals = {}, byWork = {}, byWorkUv = {};
  for (const r of loadOutClicks()) {
    if (!r.workId || !r.k) continue;
    const key = r.workId + '\u0000' + r.k;
    totals[key] = (totals[key] || 0) + 1;
    // 2026-12-12：同一趟遍历顺手按作品归一份「入口 → 真实跳出次数」。
    // 详情页靠它按页面上真实存在的按钮逐个列数，不再拿一颗按钮算成「访问 + 跳转」两个数。
    const m = byWork[r.workId] || (byWork[r.workId] = {});
    m[r.k] = (m[r.k] || 0) + 1;
    // 2026-12-14 站长：入口项要像「看过/浏览」一样显示「多少人打开」——按访客键去重。
    // 口径与 outClickIndex 一致：有 v 用 v（登录 u:/本机 v:/IP 兜底），老日志没有 v 用 ts+k 按行兜底，历史不归零。
    const um = byWorkUv[r.workId] || (byWorkUv[r.workId] = {});
    const uset = um[r.k] || (um[r.k] = new Set());
    uset.add(r.v || ('legacy:' + (Date.parse(r.ts) || 0) + ':' + r.k));
  }
  const uvCounts = {};
  for (const wid in byWorkUv) {
    uvCounts[wid] = {};
    for (const k in byWorkUv[wid]) uvCounts[wid][k] = byWorkUv[wid][k].size;
  }
  outClickKindCache = { idxAt: outClickIdxCache.at, totals, byWork, byWorkUv: uvCounts };
  return totals;
}
// 某件作品按入口（k）的真实跳出次数：{ site: 1, link: 13, Web: 2, ... }
// 只含 /out 网关确认过的跳转；页面上没渲染出来的入口即使有历史数，前端也不会显示。
function outClickKindsOfWork(id) {
  outClickKindTotals();
  return (outClickKindCache.byWork || {})[id] || {};
}
// 某件作品按入口（k）的真实跳出「人数」（同一访客只算 1）：{ site: 1, Web: 2, ... }
// 与 outClickKindsOfWork 的次数同一趟遍历产出，详情数据行据此显示「X 人 Y 次」。
function outClickUvKindsOfWork(id) {
  outClickKindTotals();
  return (outClickKindCache.byWorkUv || {})[id] || {};
}

// 只读聚合，不改任何数据；后台每次切到「外链点击」拉一次
app.get('/api/admin/outlinks', requireAdmin, (req, res) => {
  const rows = loadOutClicks();
  const today = dateKey();
  const now = Date.now();
  const DAY = 86400000;
  const sum = { today: 0, d7: 0, d30: 0, total: rows.length };
  const byDayMap = new Map(), byKindMap = new Map(), byHostMap = new Map(), byWorkMap = new Map(), byLinkMap = new Map();
  // 完整链接还原：日志里只有 {workId,k,host}（/out 网关设计如此，真实地址永远现查），
  // 这里用和网关完全相同的取值规则把 workId+k 还原成完整 URL 再分组，
  // 「github.com 16 次」才能落到「github.com/某某/某仓库」。
  // 注意：作者是改过链接的，还原按当前作品数据算——改之前的点击会归到新地址，页面文案里说清这一点。
  const workIndex = new Map(works.filter(w => !w.deleted).map(w => [w.id, w]));
  rows.forEach(r => {
    const d = dateKey(new Date(r.ts));
    const age = now - (Date.parse(r.ts) || 0);
    if (d === today) sum.today++;
    if (age <= 7 * DAY) sum.d7++;
    if (age <= 30 * DAY) sum.d30++;
    byDayMap.set(d, (byDayMap.get(d) || 0) + 1);
    byKindMap.set(r.k, (byKindMap.get(r.k) || 0) + 1);
    byHostMap.set(r.host || '', (byHostMap.get(r.host || '') || 0) + 1);
    const w = byWorkMap.get(r.workId) || { id: r.workId, total: 0, kinds: {}, hosts: {}, firstAt: '', lastAt: '' };
    w.total++;
    w.kinds[r.k] = (w.kinds[r.k] || 0) + 1;
    w.hosts[r.host || ''] = (w.hosts[r.host || ''] || 0) + 1;
    if (!w.firstAt || r.ts < w.firstAt) w.firstAt = r.ts;
    if (!w.lastAt || r.ts > w.lastAt) w.lastAt = r.ts;
    byWorkMap.set(r.workId, w);
    // 按完整 URL 分组（还原失败——作品已删/链接已改没——就退回「域名+类型」占位，不丢次数）
    let lurl = '', lhost = r.host || '';
    const lw = workIndex.get(r.workId);
    if (lw) {
      let u = '';
      if (r.k === 'repo') u = lw.repo; else if (r.k === 'site') u = lw.site; else if (r.k === 'link') u = lw.link;
      else if (r.k && lw.links) u = lw.links[r.k];
      u = String(u || '').trim();
      if (/^https?:\/\//i.test(u)) {
        try { lurl = u; lhost = new URL(u).hostname; } catch { lurl = ''; }
      }
    }
    const lkey = lurl || '\u0000' + (r.host || '') + '\u0000' + r.workId + '\u0000' + r.k;
    const le = byLinkMap.get(lkey) || { url: lurl, host: lhost, workId: r.workId, k: r.k, n: 0 };
    le.n++;
    byLinkMap.set(lkey, le);
  });
  const byWork = [...byWorkMap.values()].map(w => {
    const rec = workIndex.get(w.id);
    return {
      id: w.id,
      title: rec ? String(rec.title || '') : '',
      status: rec ? String(rec.status || '') : 'gone',
      total: w.total,
      kinds: Object.entries(w.kinds).sort((a, b) => b[1] - a[1]).map(([k, n]) => ({ k, label: outKindLabel(k), n })),
      hosts: Object.entries(w.hosts).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([host, n]) => ({ host, n })),
      lastAt: w.lastAt,
      // 详情页累计浏览（work-visits.pv），给「每 100 次浏览跳出几次」当分母；0 时前端不显示比值
      pv: (workVisits[w.id] && Number(workVisits[w.id].pv)) || 0
    };
  }).sort((a, b) => b.total - a.total);
  const byDay = [...byDayMap.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([d, n]) => ({ d, n }));

  res.setHeader('Cache-Control', 'no-store');
  res.json({
    sum,
    byDay,
    byWork,
    byKind: [...byKindMap.entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => ({ k, label: outKindLabel(k), n })),
    byHost: [...byHostMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([host, n]) => ({ host, n })),
    // 完整链接榜：地址按当前作品数据还原（作者改链接后按新地址归组），还原不了的只剩域名
    byLink: [...byLinkMap.values()].sort((a, b) => b.n - a.n).slice(0, 12).map(e => {
      const rec = workIndex.get(e.workId);
      return { url: e.url, host: e.host, workId: e.workId, title: rec ? String(rec.title || '') : '', k: e.k, label: outKindLabel(e.k), n: e.n };
    }),
    recent: rows.slice(-60).reverse().map(r => {
      const rec = workIndex.get(r.workId);
      return { ts: r.ts, workId: r.workId, title: rec ? String(rec.title || '') : '', k: r.k, label: outKindLabel(r.k), host: r.host };
    }),
    firstAt: rows.length ? rows[0].ts : '',
    lastAt: rows.length ? rows[rows.length - 1].ts : '',
    capped: outLog.capped
  });
});

// 短链码图片：按需生成并缓存（码内容就是 /go/<code>，不会变）
const qrBufferCache = new Map();
app.get('/qr/:code', async (req, res) => {
  const code = String(req.params.code || '').replace(/\.png$/i, '').replace(/[^a-z0-9]/gi, '').slice(0, 16);
  if (!scanShortHit(code)) return res.status(404).end();
  try {
    let buf = qrBufferCache.get(code);
    if (!buf) {
      buf = await QRCode.toBuffer(siteOrigin(req) + '/go/' + code, {
        width: 600, margin: 2, errorCorrectionLevel: 'M',
        color: { dark: '#0f172a', light: '#ffffff' }
      });
      if (qrBufferCache.size > 500) qrBufferCache.clear();
      qrBufferCache.set(code, buf);
    }
    res.type('png').set('Cache-Control', 'public, max-age=86400').send(buf);
  } catch (e) {
    res.status(500).end();
  }
});

// ---- 分享归因：访客带着 ?ref= 落地时上报一次 ----
// 前端只在「首次落地 + 本机没记过这条 ref/work」时调，所以请求量很小；这里仍做限流兜底。
app.post('/api/ref/visit', (req, res) => {
  const ref = String((req.body && req.body.ref) || '').trim().slice(0, 30);
  const workId = String((req.body && req.body.workId) || '').trim().slice(0, 40);
  if (!ref) return res.json({ ok: true, credited: false });
  if (!rateLimit('refvisit:' + clientIp(req), 120, 3600e3)) return res.json({ ok: true, credited: false });
  // 小程序来源：访客身份用 deviceId（本地生成、随 storage 持久），不按出口 IP 去重
  const ipkOverride = miniIpkOf(req.body);
  const r = creditShareVisit(req, ref, workId, ipkOverride);
  res.json({ ok: true, credited: !!r.credited, points: r.points || 0 });
});

// ---- 外宣渠道归因：访客带着 ?fr=<平台key>&ref=<作者> 落地时上报一次 ----
// 分工：fr 记渠道（后台/作者看板用），ref 归属到作者。
// 访问本身不发灯火（复制粘贴式传播太容易被自己刷），但会给作者累计「外宣来访人数」，
// 满 100 人发一次性里程碑奖励；这台机器的渠道来路会被记下，之后从这里注册就带渠道加成。
app.post('/api/fr/visit', (req, res) => {
  const fr = String((req.body && req.body.fr) || '').trim().toLowerCase().slice(0, 24);
  const workId = String((req.body && req.body.workId) || '').trim().slice(0, 40);
  const ref = String((req.body && req.body.ref) || '').trim().slice(0, 30);
  if (!fr) return res.json({ ok: true });
  if (!rateLimit('frvisit:' + clientIp(req), 200, 3600e3)) return res.json({ ok: true });
  const tracked = trackPromoVisit(req, fr, workId);
  const reach = creditPromoReach(req, fr, workId, ref);
  res.json({ ok: tracked, credited: !!reach.credited, promoVisits: reach.promoVisits || 0, milestone: reach.milestone || 0 });
});

// 分享达人榜（公开，只给昵称和公开数字）
app.get('/api/shareboard', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ board: shareBoard(10) });
});

// ---- 大家最近在搜（前台热搜榜）----
// 榜单固定 22 条（11 条种子 + 11 条真实搜过的词，见 hotSearches）。2026-12-14 站长要两行铺满。
// 11-13 二改：真火词不再插队占前排——种子词被点一次就是一条真实搜索，会给它特权等于循环自我放大。
// 11-14 站长：首页「大家在找」不能固定露同一批词——当时每次请求现洗牌，谁上前排每次进页面都重抽。
// 2026-12-26 站长改回不随机：直接按搜索顺序给——热（种子词，按 search-seed.json 顺序）在前、
// 新（近 7 天真的被搜过，最近被搜的排前）在后，前端再把这两段拆开画（热门 / 最新各 2 行）。
// 所以这里仍 no-store：热词榜要跟着真实搜索即时变，不能被 60 秒缓存盖住。
// roll=1 保留（丢缓存让下一次现算），不再重新洗牌。
app.get('/api/search/hot', (req, res) => {
  const roll = req.query.roll === '1';
  if (roll) hotSearchCache = { at: 0, items: null };
  res.setHeader('Cache-Control', 'no-store');
  // 2026-12-14 站长：热词两行铺满，路由这一档也从 12 放到 22（与 hotSearches TOTAL 同值）。
  const d = hotSearches(22);
  // 三档排队：热（种子词）→ 新（近 7 天真被搜过）→ 其余（兜底补位的真实词，无角标）。
  // zero 词在这一层丢掉（点进去是空结果页）；组内保持 hotSearches 的搜索顺序，不再洗牌。
  const all = (d.items || []).filter(x => x && !x.zero);
  const seeds = all.filter(x => x.seed);
  const news = all.filter(x => !x.seed && x.win7);
  const rest = all.filter(x => !x.seed && !x.win7);
  d.items = seeds.concat(news, rest);
  res.json(d);
});

// 想法池的聚合口径（总数 / 已实现 / 正在做 / 征集中 / 本周新增 + 「愿望成真」Top6）。
// /api/ideas 与 /api/bar/feed 共用这一份：两个口子各算一套，数字对不上很容易被当成 bug。
function ideaBoardMeta(visible) {
  const now = Date.now();
  const weekAgo = now - 7 * 86400e3;
  const doneItems = visible.filter(i => (i.status === 'done' || i.workId) && i.workId && works.some(w => w.id === i.workId));
  const stats = {
    total: visible.length,
    done: doneItems.length,
    claimed: visible.filter(i => i.status === 'claimed').length,
    open: visible.filter(i => (i.status || 'open') === 'open' && !i.workId).length,
    weekNew: visible.filter(i => new Date(i.createdAt).getTime() >= weekAgo).length
  };
  const doneList = doneItems.slice()
    .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt))
    .slice(0, 6)
    .map(i => ({ id: i.id, title: i.title, wants: i.wants || 0,
      work: { id: i.workId, title: (works.find(w => w.id === i.workId) || {}).title || '' } }));
  return { stats, doneList };
}

// ---- 造梦酒馆 ----
// 列表：默认按「想要的人多」排序，可按最新；支持 limit
// mine=1：只返回自己提的想法（含被隐藏的，自己要知道发生了什么），按最近有动静排序
app.get('/api/ideas', (req, res) => {
  const mine = req.query.mine === '1' || req.query.mine === 'true';
  const sort = ['new', 'week'].includes(req.query.sort) ? req.query.sort : 'hot';
  const onlyOpen = req.query.status === 'open';
  const limit = Math.min(60, Math.max(1, parseInt(req.query.limit, 10) || 12));
  const user = currentUser(req);
  if (mine && !user) return res.status(401).json({ error: '登录后才能看自己的想法' });
  const visible = ideas.filter(i => !i.hidden);
  let list = mine ? ideas.filter(i => i.userId === user.id) : visible;
  // 「等我认领」：只留还没人接、也没挂作品的，创作者不用一张张翻卡片
  if (onlyOpen && !mine) list = list.filter(i => (i.status || 'open') === 'open' && !i.workId);
  const now = Date.now();
  // 近期热榜：按 想要数 / (1 + 提出天数 / 14) 衰减，避免老想法靠终身累计永远霸榜
  const freshScore = i => (i.wants || 0) /
    (1 + Math.max(0, now - new Date(i.createdAt).getTime()) / 86400e3 / 14);
  const sorted = list.slice().sort((a, b) => {
    if (mine) return new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt);
    if (sort === 'new') return new Date(b.createdAt) - new Date(a.createdAt);
    if (sort === 'week') {
      const d = freshScore(b) - freshScore(a);
      return d !== 0 ? d : new Date(b.createdAt) - new Date(a.createdAt);
    }
    const d = (b.wants || 0) - (a.wants || 0);
    return d !== 0 ? d : new Date(b.createdAt) - new Date(a.createdAt);
  });
  const { stats, doneList } = ideaBoardMeta(visible);
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    total: list.length,
    items: sorted.slice(0, limit).map(i => publicIdea(i, req, user)),
    stats, doneList
  });
});

// 酒馆时间线：想法 + 闲聊合并成一条流，按时间倒序、游标翻页。
// 为什么不在前端各拉两份再归并：两路各自翻页时，新到的一页里会有「比已渲染的某条更早、
// 但又比另一路更晚」的条目，只能插进已渲染段落中间 → 前端每次翻页都得整表重绘，
// 列表越长越卡；想法那边还卡着 limit≤60，翻到 60 条就再也翻不动（点了没反应）。
// 这里给一条统一的流，前端只管把新一页 append 到列表尾部，位置天然正确。
// 游标带上 id：时间戳完全相同的两条也不会被跳过或重复。
function feedCursorOf(at, id) { return `${at}|${id}`; }
function feedCursorParse(s) {
  const raw = String(s || '').trim();
  const k = raw.lastIndexOf('|');
  return k < 0 ? { at: raw, id: '' } : { at: raw.slice(0, k), id: raw.slice(k + 1) };
}

app.get('/api/bar/feed', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const user = currentUser(req);
  const limit = Math.min(40, Math.max(1, parseInt(req.query.limit, 10) || 20));
  // 话题模式只出闲聊：想法跟话题无关，混进来只会让「这个话题下」名不副实
  const tag = String(req.query.tag || '').trim().slice(0, BAR_TAG_LEN_MAX).toLowerCase();
  // 2026-12-02 三栏版式：左栏「主题」筛的是整条流（翻页也要接着筛），不能只在前端筛当前页。
  // 口径跟前端 barKindOf 对齐：先认发帖时选的 topic，老帖按「带作品=安利 / 找工具标签=找工具 / 其余闲聊」兜底。
  const topic = String(req.query.topic || '').trim().slice(0, BAR_TOPIC_LEN_MAX);
  const cur = req.query.before ? feedCursorParse(req.query.before) : null;
  const curAt = cur ? new Date(cur.at).getTime() : 0;
  const curId = cur ? cur.id : '';
  const postTheme = p => {
    if (p && p.topic) return p.topic;
    if (p && (p.work || p.workId)) return '安利';
    return barPostSeek(p) ? '找工具' : '闲聊';
  };

  const visIdeas = ideas.filter(i => !i.hidden && (!topic || topic === '找工具'));
  const visPosts = barPosts.filter(p => !p.hidden &&
    (!tag || barPostTagList(p).some(t => t.toLowerCase() === tag)) &&
    (!topic || postTheme(p) === topic));

  const rows = [];
  if (!tag) visIdeas.forEach(i => rows.push({ kind: 'idea', at: i.createdAt, id: i.id, raw: i }));
  visPosts.forEach(p => rows.push({ kind: 'chat', at: p.createdAt, id: p.id, raw: p }));
  // 时间倒序；同一时刻按 id 倒序兜底，保证「游标翻页不重不漏」
  rows.sort((a, b) => (new Date(b.at) - new Date(a.at)) ||
    (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
  const rest = curAt
    ? rows.filter(r => { const t = new Date(r.at).getTime(); return t < curAt || (t === curAt && r.id < curId); })
    : rows;
  const page = rest.slice(0, limit);
  const last = page[page.length - 1];

  // 剩余还有多少「想法」，随每页一起给：想法少的时候它们会被几十句闲聊压到很后面，
  // 前端靠这个在「加载更早的」按钮上明说「还有 1 条想法」，而不是让人盲点翻页（11-14）
  const left = { ideas: 0, chats: 0 };
  rest.slice(limit).forEach(r => { if (r.kind === 'idea') left.ideas++; else left.chats++; });

  const out = {
    items: page.map(r => r.kind === 'idea'
      ? { kind: 'idea', at: r.at, id: r.id, idea: publicIdea(r.raw, req, user) }
      : { kind: 'chat', at: r.at, id: r.id, post: publicBarPost(r.raw, req, user) }),
    next: (last && page.length === limit) ? feedCursorOf(last.at, last.id) : '',
    total: { ideas: tag ? 0 : visIdeas.length, chats: visPosts.length },
    left
  };
  // 统计与「愿望成真」只在第一页带：翻页时前端已经拿到了，重复算一遍是白烧 CPU
  if (!cur) Object.assign(out, ideaBoardMeta(visIdeas));
  res.json(out);
});

// ---------- 造梦酒馆 · 近7日热门 / 专栏书架 ----------
// 为什么单开一个接口：酒馆原来只服务「有想法要提的人」，普通访客（不投稿也不许愿）
// 进来只有一片需求池，没有可读、可追更的东西。这里把「最近有什么好看的」一次取齐，
// 首屏不用排两次队；两块共用一份数据，口径也只有一个。（周刊一行 2026-11-12 已整体下线）

app.get('/api/bar/board', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const now = Date.now();
  const user = currentUser(req);
  const visIdeas = ideas.filter(i => !i.hidden);
  const pool = publicWorks(req);              // 已排除隐藏 / 被屏蔽
  const visIds = new Set(pool.map(w => w.id));

  // 2026-11-13 站长定稿：热门只放两类——想法（还在征集的）和散座帖子。
  // 作品不再进热门：它有自己的综合榜，热门区再放一遍是同质内容；
  // 闲聊可以关联一件已上架作品，卡片上带出产品入口（发帖时选，读的时候现解析，
  // 作品下架/隐藏了自然消失，存量不用清）。
  // 想法热度：想要数按 14 天衰减——与 /api/ideas?sort=week 同一套公式，两处别各算一份
  const ideaHeat = i => (i.wants || 0) /
    (1 + Math.max(0, now - new Date(i.createdAt).getTime()) / 86400e3 / 14);
  const topIdeas = visIdeas.filter(i => (i.status || 'open') !== 'done' && !i.workId)
    .sort((a, b) => ideaHeat(b) - ideaHeat(a)).slice(0, 3);

  // 散座热度：barPostHeat 本身带 48 小时衰减，老帖子自然沉底；再卡一道 7 天窗口
  // 贴合「近7日」的标题——真没人说话就少放几条，宁短勿凑。
  // 2026-12-04 首页右栏「酒馆最热」复用这份热度口径，但要 5 条：开放 ?chats=N 指定条数，
  // 酒馆页不传仍是 3 条（右栏位置就这么多，不撑长）；首页传 5。钳在 1~10 防手滑传 999 拉爆响应。
  const chatN = Math.min(10, Math.max(1, parseInt(req.query.chats, 10) || 3));
  const ws = now - 7 * 86400e3, we = now;
  const inWeek = t => { const v = new Date(t || 0).getTime(); return v >= ws && v < we; };
  const hotChats = barPosts.filter(p => !p.hidden && inWeek(p.createdAt))
    .sort((a, b) => (barPostHeat(b) - barPostHeat(a)) || (new Date(b.createdAt) - new Date(a.createdAt)))
    .slice(0, chatN);
  const workOfPost = p => {
    const w = works.find(x => x.id === p.workId);
    return (w && visIds.has(w.id)) ? { id: w.id, title: w.title || '' } : null;
  };

  const hot = [];
  const pushIdea = i => i && hot.push({
    kind: 'idea', id: i.id, title: i.title,
    meta: `${i.wants || 0} 人想要 · 还在征集`, thumb: ''
  });
  const pushChat = p => p && hot.push({
    kind: 'chat', id: p.id,
    title: String(p.title || p.text || '').replace(/^\s+|\s+$/g, ''),
    // 2026-12-09 站长定：热门卡副标题改看浏览数，碰杯数不再露出；回应数为 0 就不显示，
    // 免得每张卡拖一截「0 条回应」的尾巴。浏览数沿用帖子详情的 barPostViewsOf 口径，别另算一份。
    meta: (() => {
      const replyN = barPostReplies(p).filter(r => !r.hidden).length;
      return `${barPostViewsOf(p.id)} 次浏览${replyN ? ` · ${replyN} 条回应` : ''}`;
    })(),
    thumb: '',
    work: workOfPost(p),
    // 角标文案前端按主题 > 带作品 > 找工具 > 闲聊 分流，这里把口径一并下发，别让热门卡跟散座对不上
    topic: p.topic || '',
    seek: barPostSeek(p)
  });
  // 分开摆（2026-11-13 站长定的，替代原来的「想法/闲聊交错」）：想要的归想要的、闲聊的归闲聊。
  // 本处 push 顺序只是数据顺序，展示顺序（闲聊在上、想法在下）由前端 renderBarHot 按 kind 分组决定；
  // 组内仍是热度优先，顺序固定不随机，便于二次找。
  topIdeas.forEach(pushIdea);
  hotChats.forEach(pushChat);

  // 周刊口径（周区间计数 / ISO 周号 / 按语）已随周刊一行整体下线（2026-11-12）

  // 书架：站方编辑挑的专栏（/column 前 4 个主题）+ 一个专题页。
  // 只放 5 个，是「书架最上面一排」不是导航大全；看全部还有 /column 兜着。
  // （小程序专栏 2026-11-19 站长提撤掉——顶部导航已有「小程序」入口，书架里再摆一遍是重复）
  const cols = (columnsData().topics || []);
  const shelf = cols.slice(0, 4).map(t => ({
    title: t.title, sub: t.subtitle || '', href: '/column/' + encodeURIComponent(t.slug),
    n: (t.items || []).length
  })).concat([
    { title: '开源好物', sub: 'GitHub 上能直接读源码的', href: '/open', n: 0 }
  ]);

  res.json({
    hot,
    shelf
  });
});

// ---------- 造梦酒馆 · 散座（随便聊） ----------
// 为什么不并进 ideas.json：想法池是创作者的信号源，「N 人想要」必须是真的需求；
// 闲聊一旦混进同一个列表，信号立刻被水贴稀释。散座放开聊、吧台只说需求，两条账各算各的。
// 认人口径跟「想要」共用 ideaWantKey（登录按账号、未登录按网络），碰杯-取消-再碰杯不会刷数。
// 2026-12-02：从 200 放宽到 1000 —— 酒馆新增独立写作页 /bar/new（大编辑区），
// 侧栏小框仍保留发短句；信息流里超过 240 字的正文先折叠，点「看全文」进帖子页，
// 别让一条长帖把整条时间线撑爆。前后端上限必须一起改，否则前端放得开、服务端静默截断。
// 2026-12-18 站长：要发长文（Sideidea 长访谈整理），1000 字放开到 20000。
// 不直接取消校验：正文会整段进 feed、进微信/AI 内容检测（各取前 2500/3500 字），留个天花板防灌水。
// 同值三处必须一起改：这里、app-src/09-bar.js 的 BAR_CHAT_TEXT_MAX、index.html #chatInput maxlength。
const BAR_POST_TEXT_MAX = 20000;
const BAR_POST_TITLE_MAX = 60;   // 2026-12-08：标题与正文分开存，列表只展示标题；老帖无标题时由前端截正文兜底
const BAR_POST_REPLY_MAX = 140;
const BAR_POST_KEEP_MAX = 3000;

// ---------- 散座话题（正文里的 #话题） ----------
// 话题不落库：`#话题` 本身就是分类，读的时候现解析。这样老帖子里的标签自动就认，
// 不用迁移数据；改错一个字也不会留下一条错账。
// 写法跟微博/小红书对齐（站长 2026-11-13 定的）：单个 # + 话题名，空格收尾就算一个话题；
// 常见标点也算收尾（「#AI绘画，真好玩」别把整句吞成话题），话题名直接写到句末同样算。
// 防刷屏口径不变：标签 1~20 字、内部不能有空格和 #，一条正文最多认 3 个，第 4 个起当普通文字。
const BAR_TAG_MAX = 3;
const BAR_TAG_LEN_MAX = 20;
// 能「收尾」一个话题的字符：空白、#、常见中英标点（不吞收尾符，正文照常渲染）
const BAR_TAG_STOP = '\\s#，。！？、；：·「」『』（）【】《》,.;:!?"\'()\\[\\]{}<>';
const BAR_TAG_RE_SRC = '#([^' + BAR_TAG_STOP + ']{1,20})(?=[' + BAR_TAG_STOP + ']|$)';
function barTagsOf(text) {
  const out = [];
  // 2026-12-23：URL 里的 # 锚点（如 jobs.mihoyo.com/#/position/9992）不是话题，先剔除再扫
  const s = String(text || '').replace(/https?:\/\/[^\s<>"'）)】\]]+/g, ' ');
  if (s.indexOf('#') < 0) return out;
  const re = new RegExp(BAR_TAG_RE_SRC, 'g');
  let m;
  while ((m = re.exec(s)) && out.length < BAR_TAG_MAX) {
    const t = m[1].trim();
    // 去重不分大小写：`#AI#` 和 `#ai#` 是同一个话题，不然话题会被拆成两份
    if (t && !out.some(x => x.toLowerCase() === t.toLowerCase())) out.push(t);
  }
  return out;
}
// 「找工具」这类帖子（2026-11-14）：散座里问「有没有人做过 XX 工具」的不少，
// 一律标「闲聊」太糊。用话题标签认——写 #找工具 / #求工具 / #找资源 就归到这一档，
// 不做正文启发式（「有没有」这种句式误伤太多，宁可只认显式标签）。
// 前端 BAR_SEEK_TAGS 必须跟这里同口径。
const BAR_SEEK_TAGS = ['找工具', '求工具', '找资源'];
// 主题（2026-11-14 主题化）：发帖时先选一个主题，落 p.topic。五档固定，也能自建（≤5 字、只收字和数字）。
// 选「找工具」走想法池（能认领），安利 / 分享 / 创作者故事 / 闲聊 走散座；老帖子没有这个字段，读时按老口径兜底
// （有没有关联作品、正文有没有 #找工具）。前端 BAR_TOPICS 必须跟这里同口径。
const BAR_TOPICS = ['闲聊', '安利', '找工具', '分享', '创作者故事'];
const BAR_TOPIC_LEN_MAX = 5;   // 2026-11-27 站长：4 放不下「创作者故事」，放宽到 5
// 宽容清洗：空格、#、标点一律剔掉再截 5 字（用户打「找 工具」和「找工具」是同一个主题）
function normalizeBarTopic(v) {
  return String(v == null ? '' : v)
    .replace(/[#\s]/g, '').replace(/[^\p{L}\p{N}]/gu, '').slice(0, BAR_TOPIC_LEN_MAX);
}
function barPostSeek(p) {
  // 有主题就以主题为准：选了「找工具」才算，选了「闲聊」正文里带 #找工具 也不算
  if (p && p.topic) return p.topic === '找工具';
  const tags = barTagsOf(p && p.text).map(t => t.toLowerCase());
  return BAR_SEEK_TAGS.some(s => tags.includes(s));
}
// 主题也当话题用：话题栏点「找工具」「安利」就能筛出这一档，不再另建一套筛选。
// 正文里的 #话题 照旧解析，两者合起来去重（主题在前）。
function barPostTagList(p) {
  const tags = barTagsOf(p && p.text);
  const t = p && p.topic;
  if (!t) return tags;
  return tags.some(x => x.toLowerCase() === t.toLowerCase()) ? tags : [t].concat(tags);
}
// 「开个话题」的姿势：整条正文除了标签一个字都没有（截图里那种只发一个 #xxx）
function barIsTopicStart(text) {
  const s = String(text || '');
  if (!barTagsOf(s).length) return false;
  const rest = s.replace(new RegExp(BAR_TAG_RE_SRC, 'g'), '');
  return !/[\p{L}\p{N}]/u.test(rest);
}
let barPosts = readJSON('bar-posts.json', []);
if (!Array.isArray(barPosts)) barPosts = [];
function saveBarPosts() {
  if (barPosts.length > BAR_POST_KEEP_MAX) barPosts.length = BAR_POST_KEEP_MAX;
  writeJSON('bar-posts.json', barPosts);
}
// 帖子访问次数单独存：2026-12-08 站长把列表卡里的碰杯换成访问数，只有「点开帖子详情」才计一次，
// 挂在 bar-posts.json 上会让每次浏览都重写整份帖子数据，拆出来 3 秒合并写一次。
const barPostViews = (() => {
  const raw = readJSON('bar-post-views.json', {});
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
})();
let barPostViewsSaveTimer = null;
function scheduleBarPostViewsSave() {
  if (barPostViewsSaveTimer) return;
  barPostViewsSaveTimer = setTimeout(() => {
    barPostViewsSaveTimer = null;
    try { writeJSONAsync('bar-post-views.json', barPostViews); } catch (e) { /* 计数失败不影响浏览 */ }
  }, 3000);
}
function recordBarPostView(id) {
  const key = String(id || '').trim();
  if (!key) return 0;
  barPostViews[key] = (Number(barPostViews[key]) || 0) + 1;
  scheduleBarPostViewsSave();
  return barPostViews[key];
}
function barPostViewsOf(id) { return Number(barPostViews[String(id || '')]) || 0; }
function barPostById(id) { return barPosts.find(p => p.id === id) || null; }
// 2026-12-23 站长：极简版发现页把「生活动态」与「招聘求职」拆成两个 tab，需要区分招聘帖。
// 判定：显式字段 cat==='job'，或标题以「招聘 / 求职 / 招人 / 内推」开头（站长手工录入的招聘帖均用「招聘｜…」格式）。
// 不改存量数据，读时判定；新录招聘帖建议直接带 cat:'job' 更稳。
function barPostIsJob(p) {
  if (!p) return false;
  if (p.cat === 'job') return true;
  return /^[\s【\[]*(招聘|求职|招人|内推)/.test(String(p.title || '').trim());
}
// 老数据/手改数据里 likes、replies 可能是缺字段的，统一在取用时兜底，别到处写 Array.isArray
function barPostLikes(p) { return Array.isArray(p.likes) ? p.likes : (p.likes = []); }
// 2026-12-24 热修：线上历史数据混有裸 uid 的赞（无 'u:' 前缀，早期迁移遗留）。
// 点赞态判断与取消点赞同时认 'u:<id>' 和裸 '<id>'，避免已赞显示成未赞、再点一次重复计数。
function barPostLikeIndexOf(likes, user) {
  const uid = user && user.id;
  if (!uid || !Array.isArray(likes)) return -1;
  const key = 'u:' + uid;
  return likes.findIndex(k => k === key || k === uid);
}
function barPostReplies(p) { return Array.isArray(p.replies) ? p.replies : (p.replies = []); }
// 热度：碰杯算 2、回应算 3（回应成本更高，说明这话题真有人接），按 48 小时衰减
function barPostHeat(p) {
  const like = barPostLikes(p).length;
  const reply = barPostReplies(p).filter(r => !r.hidden).length;
  const ageH = Math.max(0, Date.now() - new Date(p.createdAt).getTime()) / 3600e3;
  return (like * 2 + reply * 3) / (1 + ageH / 48);
}
// 2026-12-03：酒馆长帖进 SEO 的门槛。散座里大多是几十字的随手话，整批塞进 sitemap
// 只会稀释站点主题（作品收录榜）；只收写够 200 字、且真有人接话（回应或碰杯）的帖子。
// 200 字取站长定的 200~300 下限：先按最宽口径收，收紧只改这个常量。
// /bar SSR 内链与 sitemap 共用这一份筛选，免得两处口径打架（薄作品页已有同样的教训）。
const SEO_BAR_POST_MIN_LEN = 200;
const SEO_BAR_POST_MAX = 200;   // 帖子是滚动流，地图不能无限长；SSR 页另取前 30 条展示
function seoBarLongPosts() {
  return barPosts.filter(p => {
    if (!p || p.hidden) return false;
    if (String(p.text || '').length < SEO_BAR_POST_MIN_LEN) return false;
    return barPostReplies(p).some(r => !r.hidden) || barPostLikes(p).length > 0;
  }).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    .slice(0, SEO_BAR_POST_MAX);
}
// 2026-12-26：酒馆正文支持内嵌元素（站长：文章里的数据图、产品卡要放到对应段落中间，
// 不能只堆在正文末尾）。两种 token 与 [[b64:...]] 同一套语法，原文存在 text 里不另建结构：
//   · [[img:/uploads/xxx.png|图注]] → 整行大图 + 可选图注，点开看原图（data-bar-img 复用现有放大）
//   · [[work:作品ID]] → 内嵌产品卡（跟详情底部 .cp-work-card 同版式，位置由正文决定）
// 作品卡只认当前公开可见的作品：下架/隐藏的作品在下发的 inlineWorks 里没有，前端直接把 token 吞掉。
const BAR_INLINE_IMG_RE = /\[\[img:(\/uploads\/[A-Za-z0-9][A-Za-z0-9._-]*)(?:\|([^\]\n]{1,60}))?\]\]/g;
const BAR_INLINE_WORK_RE = /\[\[work:([A-Za-z0-9_-]{1,40})\]\]/g;
const BAR_INLINE_WORK_MAX = 6;
const BAR_WORK_GO_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17L17 7"/><path d="M9 7h8v8"/></svg>';
// 作品卡下发字段（详情底部关联作品与正文内嵌卡共用一份，只给公开的展示字段）
function barWorkBrief(w) {
  return {
    id: w.id,
    title: w.title || '',
    titleName: w.titleName || '',
    titleTag: w.titleTag || '',
    thumb: w.thumb || '',
    image: w.image || ''
  };
}
// 正文里 [[work:ID]] 引用的作品（去重、最多 6 件）；pub 传当前公开可见的作品数组
function barInlineWorks(text, pub) {
  const out = {}, seen = new Set();
  let m;
  BAR_INLINE_WORK_RE.lastIndex = 0;
  while ((m = BAR_INLINE_WORK_RE.exec(String(text || '')))) {
    const id = m[1];
    if (seen.has(id) || seen.size >= BAR_INLINE_WORK_MAX) continue;
    seen.add(id);
    const w = (pub || []).find(x => x.id === id);
    if (w) out[id] = barWorkBrief(w);
  }
  return out;
}
// 正文内嵌作品卡的 HTML（SSR 骨架用，前端 barInlineWorkHtml 同版式）
function barInlineWorkHtml(w) {
  const name = String(w.titleName || w.title || '').trim();
  const tag = String(w.titleTag || '').trim();
  const img = String(w.thumb || w.image || '');
  const src = img.indexOf('/uploads/') === 0 ? '/t/400/' + img.slice('/uploads/'.length) : img;
  const thumb = src
    ? '<img class="cp-work-thumb" src="' + seo.esc(src) + '" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.style.visibility=\'hidden\'">'
    : '<span class="cp-work-thumb cp-work-thumb-ph" aria-hidden="true"></span>';
  return '<a class="cp-work-card br-work-inline" href="/w/' + encodeURIComponent(w.id) + '?full=1" target="_blank" rel="noopener" title="打开《' + seo.esc(name) + '》作品页">'
    + thumb
    + '<span class="cp-work-main"><b class="cp-work-name">' + seo.esc(name) + '</b>'
    + (tag ? '<span class="cp-work-tag">' + seo.esc(tag) + '</span>' : '') + '</span>'
    + '<span class="cp-work-go" aria-hidden="true">' + BAR_WORK_GO_SVG + '</span>'
    + '</a>';
}
// 把正文里的《作品名》换成站内作品链接（SSR 骨架用，爬虫与无 JS 环境也能点）。
// 标题按长度降序替换：短标题是长标题前缀时，先替短的会留下替不动的残串。
function barPostTextHtml(text, links, inlineWorks) {
  let html = seo.esc(text);
  // 2026-12-26：[[img:...|图注]] 内嵌大图（HTML 仍合法：span/button 都是行内标签，靠 CSS display:block 撑整行）
  html = html.replace(BAR_INLINE_IMG_RE, (_, url, cap) => {
    const c = cap ? '<span class="br-fig-cap">' + cap + '</span>' : '';
    return '<span class="br-fig"><button type="button" class="br-fig-btn" data-bar-img="' + url + '" title="点开看大图"><img src="' + url + '" alt="' + (cap || '文章配图') + '" loading="lazy" decoding="async"></button>' + c + '</span>';
  });
  // 2026-12-26：[[work:ID]] 内嵌产品卡（作品不可见时连 token 一起吞掉，不露原文）
  html = html.replace(BAR_INLINE_WORK_RE, (_, id) => {
    const w = inlineWorks && inlineWorks[id];
    return w ? barInlineWorkHtml(w) : '';
  });
  // 2026-12-23：正文 [[b64:BASE64]] 加密联系方式 → 密文 + 解密按钮（SPA 接手后绑定真实解密）
  html = html.replace(/\[\[b64:([A-Za-z0-9+/=]{4,400})\]\]/g, (_, b64) =>
    '<span class="br-b64" data-b64="' + b64 + '">' + b64 + '</span><button type="button" class="br-decrypt" data-b64="' + b64 + '">解密</button>');
  // 2026-12-23：正文 http(s) 链接可点（与前端 barTextHtml 同口径，URL 里的 # 不再被当话题）
  html = html.replace(/(https?:\/\/[^\s<>"'）)】\]]+)/g, (_, url) => {
    const clean = url.replace(/[.,;!?，。；！？、]+$/, '');
    const tail = url.slice(clean.length);
    return '<a class="br-ext-link" href="' + clean + '" target="_blank" rel="noopener noreferrer">' + clean + '</a>' + tail;
  });
  if (!Array.isArray(links) || !links.length) return html;
  for (const it of links.slice().sort((a, b) => b.title.length - a.title.length)) {
    const key = '《' + seo.esc(it.title) + '》';
    const link = '<a class="br-work-link" href="/w/' + encodeURIComponent(it.id) + '?full=1" target="_blank" rel="noopener">《' + seo.esc(it.title) + '》</a>';
    html = html.split(key).join(link);
  }
  return html;
}

// 榜单播报帖（2026-12-08）：正文里《作品名》原本是纯文本，草稿里存着对应 workId。
// 这里按标题建一份「作品名 → id」映射随帖子下发，前端才能把《》渲染成可点链接。
// 已下架 / 被屏蔽的作品过滤掉，免得点进去是个 404；同名以第一次出现为准。
function barPostWorkLinks(p, req) {
  const art = p && p.rankArticle && rankArtData.drafts.find(d => d.key === p.rankArticle.key && d.postId === p.id);
  if (!art) return [];
  const rows = (art.boards || []).flatMap(b => b.list || []).concat(art.items || []);
  const visible = new Set(publicWorks(req).map(w => w.id));
  const out = [], seen = new Set();
  for (const it of rows) {
    const title = String(it && it.title || '').trim();
    const id = String(it && it.workId || '');
    if (!title || !id || !visible.has(id) || seen.has(title)) continue;
    seen.add(title);
    out.push({ title, id });
  }
  return out;
}

function publicBarPost(p, req, user) {
  const key = ideaWantKey(req, user);
  // 正文里没有 [[work:ID]]、底部也没挂作品时不碰 publicWorks（信息流一页 20 条，不必每条都全量筛一遍）
  const rawText = String(p.text || '');
  let pubWorksCache = null;
  const pubWorks = () => (pubWorksCache || (pubWorksCache = publicWorks(req)));
  const likes = barPostLikes(p);
  const replies = barPostReplies(p).filter(r => !r.hidden);
  // 同 publicIdea：11-17 晚起卡片上不放「关注作者」，改放「追更这一帖」。
  const au = userByName(p.author);
  return {
    id: p.id,
    author: displayNameOf(p.author || '匿名'),
    authorRef: au ? (au.id || au.username) : '',
    authorAvatar: avatarUrlOf(au),
    // 官方身份帖（榜单播报）：前端据此显示「官方」角标，跟普通闲聊区分开（2026-12-08）
    official: !!p.official,
    ...barWatchOut(p, req, user),
    ...barFavOut(p, req, user),
    title: String(p.title || '').trim(),
    text: p.text || '',
    // 榜单播报帖正文里的《作品名》可点：只下发当前可见作品的「标题 → id」映射，
    // 前端按这份表把《》渲染成站内作品链接；普通闲聊没有 rankArticle，自然是空数组。
    workLinks: barPostWorkLinks(p, req),
    // 图文帖：图片跟正文一起存，读的时候按当前文件裁剪，老帖自然是空数组
    // 2026-12-23 数据打通：极简版「发动态」最多 9 张，沿用 9 张上限，不按酒馆 4 张截断
    images: normalizeBarImages(p.images, p.liteMoment ? 9 : BAR_POST_IMG_MAX),
    // 来源标记：极简版发的无标题生活记录，酒馆列表/详情据此显示「动态」角标
    liteMoment: !!p.liteMoment,
    place: p.place || '',
    // 主题（发帖时选的四档之一或自建）：卡片角标直接读它，不再让前端去猜
    topic: p.topic || '',
    // 话题由正文现解析（见 barTagsOf），主题也并进来一起下发
    tags: barPostTagList(p),
    topicStart: barIsTopicStart(p.text),
    // 角标分流的口径（安利/话题/找工具/闲聊）跟着帖子一起下发，前端不用再猜一遍
    seek: barPostSeek(p),
    mine: !!(user && p.userId && p.userId === user.id),
    likes: likes.length,
    liked: barPostLikeIndexOf(likes, user) >= 0,
    replyCount: replies.length,
    // 2026-12-08：列表卡用访问次数替掉碰杯，只读取数不改历史 likes 口径
    views: barPostViewsOf(p.id),
    createdAt: p.createdAt,
    // 编辑过就带上时间，前台标「已编辑」（用户编辑自己的帖子，2026-11-17）
    editedAt: p.editedAt || '',
    // 关联的作品（发帖时选的）：读的时候现解析，下架/隐藏/被屏蔽了就自然消失，存量不用清。
    // 2026-12-01 站长要闲聊详情的作品入口「带上图片更直观」：这里补封面和后台切好的
    // 名字/一句话，前端才能画成带缩略图的卡片；只下发这几个公开字段，别把 prompt/token 漏出去。
    work: (() => {
      if (!p.workId) return null;
      const w = works.find(x => x.id === p.workId);
      return (w && pubWorks().some(x => x.id === w.id)) ? barWorkBrief(w) : null;
    })(),
    // 正文内嵌产品卡（2026-12-26）：[[work:作品ID]] 引用的作品映射（id → 卡片字段），
    // 前端按这份表把 token 画成跟底部同版式的卡片；不可见/没引用的不在表里，token 直接不画
    inlineWorks: rawText.indexOf('[[work:') >= 0 ? barInlineWorks(rawText, pubWorks()) : {},
    // 楼层只回最近 20 条：闲聊不是论坛，翻到第 100 楼的需求不存在
    // 11-17：回应下发头像 / 账号名 / 作者标记，前端才能画成作品评论同款楼层
    replies: replies.slice(-20).map(r => ({
      id: r.id, author: displayNameOf(r.author || '匿名'), text: r.text || '', at: r.at,
      username: r.author || '',
      avatar: avatarUrlOf(userByName(r.author)),
      isAuthor: !!(p.userId && r.userId && p.userId === r.userId),
      mine: !!(user && r.userId && r.userId === user.id)
    }))
  };
}

/* ===== 小程序「散座」只读（2026-11-14）=====
   微信审核口径：小程序端不提供任何发布 / 点赞 / 回复入口，只展示站长人工挑过的闲聊。
   白名单放 content/bar-mini.json（进部署包），按 mtime 热加载，改文件不用重启。
   刻意不做「自动下发最新 N 条」：线上随时有人发帖，没经过人眼的内容不该出现在审核员面前。
   下发字段也刻意裁掉作者、点赞数、楼层——小程序这边只认「一段话 + 话题 + 时间」，
   连身份痕迹都不给，才不像 UGC 社区。网页端不受影响，照旧是完整的散座。 */
const BAR_MINI_FILE = path.join(__dirname, 'content', 'bar-mini.json');
let barMiniCache = null;
function barMiniIds() {
  try {
    const st = fs.statSync(BAR_MINI_FILE);
    if (!barMiniCache || barMiniCache.mtime !== st.mtimeMs) {
      const raw = JSON.parse(fs.readFileSync(BAR_MINI_FILE, 'utf-8'));
      const ids = (raw && Array.isArray(raw.ids)) ? raw.ids.map(String) : [];
      barMiniCache = { mtime: st.mtimeMs, ids };
    }
  } catch { barMiniCache = { mtime: 0, ids: [] }; }
  return barMiniCache.ids;
}

app.get('/api/bar/mini', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const want = new Set(barMiniIds());
  const items = barPosts
    .filter(p => !p.hidden && want.has(p.id))
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    .slice(0, 60)
    .map(p => ({
      id: p.id,
      text: p.text || '',
      tags: barPostTagList(p),
      at: p.createdAt
    }));
  res.json({ total: items.length, items });
});

// 举报：只读页面同样必须有投诉通道，微信对内容展示类也查这条。
// 不用登录（按 IP 限流），复用作品举报的 reports 通道，后台同一个列表处理。
app.post('/api/bar/posts/:id/report', (req, res) => {
  if (!rateLimit('report:' + clientIp(req), 10, 3600000)) {
    return res.status(429).json({ error: '提交过于频繁，请稍后再试' });
  }
  const p = barPosts.find(x => x.id === req.params.id && !x.hidden);
  if (!p) return res.status(404).json({ error: '这条闲聊不在了' });
  const { reason } = req.body || {};
  const REASONS = ['违法违规', '涉嫌侵权', '内容不当', '垃圾广告', '其他'];
  if (!REASONS.includes(reason)) return res.status(400).json({ error: '请选择举报原因' });
  reports.push({
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
    target: 'bar',
    workId: p.id,
    workTitle: '【散座】' + String(p.text || '').slice(0, 30),
    reason,
    description: '',
    contact: '',
    status: '待处理',
    createdAt: new Date().toISOString()
  });
  saveReports();
  res.status(201).json({ ok: true, message: '举报已提交，我们会尽快处理' });
});

// 话题一览：散座上方那排标签用它。数的是「这个话题下有多少句闲聊」，
// 按条数排、条数一样新的在前；最多 12 个，再多就不像酒馆像索引了。
app.get('/api/bar/tags', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const map = new Map();
  for (const p of barPosts) {
    if (p.hidden) continue;
    for (const t of barPostTagList(p)) {
      const k = t.toLowerCase();
      const cur = map.get(k);
      if (cur) {
        cur.n++;
        // 显示名跟最新那条走，免得早年的错别字一直挂在那儿
        if (new Date(p.createdAt) > new Date(cur.lastAt)) { cur.tag = t; cur.lastAt = p.createdAt; }
      } else {
        map.set(k, { tag: t, n: 1, lastAt: p.createdAt });
      }
    }
  }
  const items = [...map.values()]
    .sort((a, b) => (b.n - a.n) || (new Date(b.lastAt) - new Date(a.lastAt)))
    .slice(0, 12);
  res.json({ total: map.size, items });
});

app.get('/api/bar/posts', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const user = currentUser(req);
  // 按 id 点名取单条（/bar?p=xxx 深链用）：首屏列表装不下更老的帖子，深链不能只对前 15 条有效
  const onlyId = String(req.query.id || '').trim();
  if (onlyId) {
    const p = barPosts.find(x => x.id === onlyId && !x.hidden);
    return res.json({ total: p ? 1 : 0, items: p ? [withBarAuthorFollow(publicBarPost(p, req, user), p, user)] : [], next: '' });
  }
  const sort = req.query.sort === 'hot' ? 'hot' : 'new';
  const limit = Math.min(30, Math.max(1, parseInt(req.query.limit, 10) || 8));
  const before = req.query.before ? new Date(req.query.before).getTime() : 0;
  // 话题筛选：只认「正文里的标签完全等于这个词」（不分大小写）。
  // 不做模糊匹配——点进一个话题就应该只看到这个话题的内容。
  const tag = String(req.query.tag || '').trim().slice(0, BAR_TAG_LEN_MAX).toLowerCase();
  const visible = barPosts.filter(p => !p.hidden &&
    (!tag || barPostTagList(p).some(t => t.toLowerCase() === tag)));
  let list = sort === 'new' && before
    ? visible.filter(p => new Date(p.createdAt).getTime() < before)
    : visible;
  list = list.slice().sort((a, b) => sort === 'hot'
    ? (barPostHeat(b) - barPostHeat(a)) || (new Date(b.createdAt) - new Date(a.createdAt))
    : new Date(b.createdAt) - new Date(a.createdAt));
  const items = list.slice(0, limit).map(p => publicBarPost(p, req, user));
  res.json({
    total: visible.length,
    items,
    next: items.length === limit ? items[items.length - 1].createdAt : ''
  });
});

// 酒馆帖子独立页：一条 URL 同时认闲聊和想法，前端 /bar/:id 直链靠它取数据。
// 单条接口早就有（/api/bar/posts?id= 与 /api/ideas/:id），这里只做合流，免得前端猜类型。
app.get('/api/bar/item/:id', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const user = currentUser(req);
  const id = String(req.params.id || '').trim();
  const p = barPostById(id);
  if (p && !p.hidden) return res.json({ kind: 'chat', item: withBarAuthorFollow(publicBarPost(p, req, user), p, user) });
  const i = ideaById(id);
  if (i && !i.hidden) return res.json({ kind: 'idea', item: withBarAuthorFollow(publicIdea(i, req, user), i, user) });
  res.status(404).json({ error: '这条帖子不在了' });
});

// 我收藏的帖子 / 想法（2026-12-01）：给「我的收藏」页第三栏拉列表用。
// 只读当前账号自己的 favKeys；帖子/想法删了自然从列表里消失，这里再按 visible 兜一道底。
// 排序用内容创建时间倒序（收藏时间没单独落盘，按内容新鲜度排对用户也够直观）。
app.get('/api/me/fav-posts', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const user = requireUser(req, res);
  if (!user) return;
  const key = barFavKey(user);
  if (!key) return res.json({ total: 0, items: [] });
  const rows = [];
  barPosts.forEach(p => { if (!p.hidden && barFavList(p).includes(key)) rows.push({ kind: 'chat', at: p.createdAt, item: publicBarPost(p, req, user) }); });
  ideas.forEach(i => { if (!i.hidden && barFavList(i).includes(key)) rows.push({ kind: 'idea', at: i.createdAt, item: publicIdea(i, req, user) }); });
  rows.sort((a, b) => new Date(b.at) - new Date(a.at));
  res.json({ total: rows.length, items: rows });
});

// ---------- 造梦酒馆 · 发帖/回应灯火（2026-11-16 站长拍板）----------
// 定位：社区冷启动激励，单价刻意压在「做一个真实贡献」之下（首投 200 / 开源 50）——
//   首帖任务 +50：一次性，任务页「发第一条帖子」，和开源奖励同档；
//   发帖：每天前 2 帖各 +10（≥15 字才算有效帖，挡「签个到」式灌水）；
//   回应：每天前 5 条各 +2（回自己的楼不发）。
// 日常档顶格 20/天（140/周），只略高于签到满勤 100，刷帖不如签到划算。
// 防薅口径沿用上传奖励那套：
//   ① 酒馆发帖 / 回应本来就要求登录（requireUser），匿名不发天然成立；
//   ② 计奖金额记在内容上（p.barBonus / r.barBonus），被隐藏或删除时按记录回收
//     （与开源奖励回收同款走负数流水），恢复不补发——奖励只发一次；
//   ③ 每日限量按「实际发出了奖励」计数，不够门槛的帖子不占额度；
//   ④ 计数走 share.json（barDay/barPosts/barReplies + barFirstPostAt），
//     首帖任务与 gh/wx 绑定一样记在账上，解绑换号也刷不走。
const BAR_FIRST_POST_POINTS = 50;    // 首帖任务：一次性
const BAR_POST_POINTS = 10;          // 常态发帖：每帖
const BAR_POST_DAILY_MAX = 2;        // 每天最多 2 帖计奖
const BAR_POST_MIN_LEN = 15;         // 计奖门槛：≥15 字
const BAR_REPLY_POINTS = 2;          // 回应：每条
const BAR_REPLY_DAILY_MAX = 5;       // 每天最多 5 条计奖
// 北京时间的自然日 key（和流量统计 / 看广告同一套口径）
function barDayKey() { return new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10); }
function barBonusRec(uid) {
  const rec = shareRecOf(uid);
  const day = barDayKey();
  if (rec.barDay !== day) { rec.barDay = day; rec.barPosts = 0; rec.barReplies = 0; }
  return rec;
}
// 首帖任务的 legacy 判定：奖励上线前就发过帖的老用户算完成、不补发（口径同「完善账号」）
function barHasPost(userId) {
  return barPosts.some(p => p.userId === userId);
}
// ===== 酒馆散座：导流类重点复核词（2026-11-19）=====
// 背景：11-19 混进一条「GPT 中转站测评榜」安利帖——文案是利他口吻、只挂 GitHub 链接，
// 敏感词和 AI 审都拦不住，实际是给灰产 AI 中转（API 转售）导流。作品投稿那边的
// keywords.js watchHitsOf 管不到酒馆，这里单起一张小词表。
// 口径沿用作品那边「命中只转人工、不自动拒」：正常聊天也可能提到这些词（反向代理、
// 真拼车、租号玩），一刀切会误杀。命中 = 帖子照常落库但先隐藏（p.hidden + p.barReview
// 记命中词），后台列表带出来给管理员看，确认没问题恢复即可。奖励不发——
// grantBarPostBonus / grantBarReplyBonus 对 hidden 内容本来就发 0。
const BAR_REVIEW_ALONE = [  // 这些词单出现就该看一眼
  '翻墙', '梯子', '科学上网', 'v2ray', 'clash', 'shadowsocks', 'vpn'
];
const BAR_REVIEW_PAIR_A = [ // 这些词要和 B 组词同框才算命中（避开真拼车 / 反向代理这类）
  '中转', '倍率', '拼车', '合租', '代充', '租号', '独享', '镜像', '机场'
];
const BAR_REVIEW_PAIR_B = [
  'gpt', 'chatgpt', 'openai', 'claude', 'gemini', 'grok', 'api', 'ai', 'cursor',
  'codex', '大模型', '模型', '镜像', '中转', '账号'
];
function barReviewHitsOf(text) {
  const s = String(text || '').toLowerCase();
  if (!s) return [];
  const hits = BAR_REVIEW_ALONE.filter(w => s.includes(w.toLowerCase()));
  const pairA = BAR_REVIEW_PAIR_A.filter(w => s.includes(w.toLowerCase()));
  if (pairA.length && BAR_REVIEW_PAIR_B.some(w => s.includes(w.toLowerCase()))) hits.push(...pairA);
  return [...new Set(hits)];
}
// 酒馆图文帖的图片：只收本站 /uploads/ 下真实存在的图片，最多 4 张。
// 图片本身在 /api/uploads/intro 上传时已过类型 / 大小 / 内容安全闸，这里只防
// 「伪造 URL / 外链 / 路径穿越」和一次塞几十张——正文的审核口径保持不变。
const BAR_POST_IMG_MAX = 4;
function normalizeBarImages(raw, max) {
  if (!Array.isArray(raw)) return [];
  const cap = Math.max(1, Number(max) || BAR_POST_IMG_MAX);
  const out = [];
  for (const item of raw) {
    const u = String(item || '').trim();
    if (!/^\/uploads\/[A-Za-z0-9][A-Za-z0-9._-]*$/.test(u)) continue;
    const name = u.slice('/uploads/'.length);
    if (name.includes('..')) continue;
    try { if (!fs.statSync(path.join(UPLOAD_DIR, name)).isFile()) continue; } catch { continue; }
    if (!out.includes(u)) out.push(u);
    if (out.length >= cap) break;
  }
  return out;
}
// 发帖奖励：返回实发金额（记在 p.barBonus 上供回收）。首帖任务奖励不看字数，
// 只要真发出去就算（任务页写的是「发第一条帖子」，不是「发第一条 15 字的帖子」）。
function grantBarPostBonus(user, p) {
  if (!user || !user.id || !p || p.hidden) return 0;
  const rec = barBonusRec(user.id);
  let total = 0;
  let firstPost = false;
  if (!rec.barFirstPostAt && !barHasPost(user.id)) {
    rec.barFirstPostAt = new Date().toISOString();
    firstPost = true;
    total += BAR_FIRST_POST_POINTS;
  }
  if ((p.text || '').length >= BAR_POST_MIN_LEN && (rec.barPosts || 0) < BAR_POST_DAILY_MAX) {
    rec.barPosts = (rec.barPosts || 0) + 1;
    total += BAR_POST_POINTS;
  }
  if (total > 0) {
    p.barBonus = total;
    p.barBonusAt = new Date().toISOString();
    const points = addPoints(user.id, total, 'barpost', p.id);
    addNotice(user.id, {
      kind: 'points',
      title: `发帖奖励 +${total} 盏灯火`,
      text: firstPost
        ? `第一条帖子发出去了，送 ${total} 盏灯火（其中 ${BAR_FIRST_POST_POINTS} 盏是「发第一条帖子」任务奖励），当前余额 ${points} 盏。以后每天前 ${BAR_POST_DAILY_MAX} 帖、每帖 ${BAR_POST_MIN_LEN} 字以上还有 ${BAR_POST_POINTS} 盏小奖励；回应别人的帖子也有灯火，把酒馆聊起来。`
        : `帖子发出去了，送 ${total} 盏灯火，当前余额 ${points} 盏。每天前 ${BAR_POST_DAILY_MAX} 帖有效，回应别人的帖子也有小奖励。`,
      points,
      delta: total
    });
  }
  return total;
}
// 回应奖励：单价小，不发站内信（逐条弹会把铃铛淹了），到账明细在灯光明细里看；
// 回自己的楼不发——自己跟自己聊两句就能刷钱，这个口子不能开。
function grantBarReplyBonus(user, p, r) {
  if (!user || !user.id || !p || !r || p.userId === user.id || r.hidden) return 0;
  const rec = barBonusRec(user.id);
  if ((rec.barReplies || 0) >= BAR_REPLY_DAILY_MAX) return 0;
  rec.barReplies = (rec.barReplies || 0) + 1;
  r.barBonus = BAR_REPLY_POINTS;
  r.barBonusAt = new Date().toISOString();
  // 只回本次发的金额（addPoints 的返回值是余额，直接回会把余额当成到账提示给用户）
  addPoints(user.id, BAR_REPLY_POINTS, 'barreply', p.id);
  return BAR_REPLY_POINTS;
}
// 计奖内容被隐藏 / 删除时按记录回收（恢复不再补发：奖励只发一次）
function recallBarBonus(uid, amount, kind, refId, label) {
  if (!uid || !amount) return;
  addPoints(uid, -amount, kind, refId);
  addNotice(uid, {
    kind: 'points',
    title: `酒馆奖励已收回 -${amount} 盏灯火`,
    text: `${label}被隐藏或删除，按规则把这次的 ${amount} 盏灯火收回了。内容改好重新发出来，还有奖励。`,
    delta: -amount
  });
}

app.post('/api/bar/posts', async (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!publishGate(req, res)) return;
  if (!rateLimit('barpost:' + user.id, 12, 86400e3)) {
    return res.status(429).json({ error: '今天说得有点多了，明天再来聊' });
  }
  const text = String((req.body || {}).text || '').replace(/\s+/g, ' ').trim();
  const title = String((req.body || {}).title || '').replace(/\s+/g, ' ').trim();
  if (!title) return res.status(400).json({ error: '先给这条闲聊起个标题' });
  if (title.length > BAR_POST_TITLE_MAX) return res.status(400).json({ error: `标题最多 ${BAR_POST_TITLE_MAX} 字` });
  if (text.length < 2) return res.status(400).json({ error: '正文至少写两个字' });
  if (text.length > BAR_POST_TEXT_MAX) {
    return res.status(400).json({ error: `最多 ${BAR_POST_TEXT_MAX} 字` });
  }
  const rawImages = Array.isArray((req.body || {}).images) ? req.body.images : [];
  const images = normalizeBarImages(rawImages);
  if (rawImages.length && !images.length) return res.status(400).json({ error: '图片没传成功，重新加一次' });
  if (hitSensitive(title + ' ' + text)) return res.status(400).json({ error: '内容包含敏感词，改一下再发' });
  // 主题（五档固定 / 自建 ≤5 字）：洗一遍再存。自建主题也要过敏感词，别让它变成第二个自由文本框
  const topic = normalizeBarTopic((req.body || {}).topic);
  if (topic && hitSensitive(topic)) return res.status(400).json({ error: '主题里有不合适的词，换一个' });
  const wxCheck = await wechatMsgCheck(title + '\n' + text, user.wechat && user.wechat.openid);
  if (wxCheck.pass === false) return res.status(400).json({ error: '内容未通过平台内容安全检测，改一下再发' });
  const ai = await aiReviewGate('造梦酒馆闲聊：' + title + '\n' + text);
  if (ai.pass === false) {
    return res.status(400).json({ error: '内容疑似违规' + (ai.reason ? '：' + ai.reason : '') + '，改一下再发' });
  }
  // 导流类词（中转站 / 倍率 / 翻墙……）转人工：不拒发，先隐藏等管理员确认
  // （见 barReviewHitsOf）。主题也一起过，别让敏感词只写进角标里绕过去。
  const reviewHits = barReviewHitsOf(title + ' ' + text + ' ' + (topic || ''));
  // 关联作品（选填）：支持作品页链接（含 /w/xxx 的完整 URL）或作品名全匹配。
  // 只认已上架的公开作品；解析不出来就明说，不悄悄丢掉——作者以为挂上了其实没挂，比拒绝更糟。
  const workRef = String((req.body || {}).workRef || '').trim().slice(0, 120);
  let workId = '';
  if (workRef) {
    const m = workRef.match(/\/w\/([A-Za-z0-9_-]+)/);
    const w = m
      ? works.find(x => x.id === m[1])
      : works.find(x => (x.title || '').trim().toLowerCase() === workRef.toLowerCase());
    if (!w || !publicWorks(req).some(x => x.id === w.id)) {
      return res.status(400).json({ error: '没找到这件作品（要已上架的）——可以粘贴作品页链接或填完整作品名，也可以留空' });
    }
    workId = w.id;
  }
  const now = new Date().toISOString();
  const p = {
    id: 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    userId: user.id,
    author: user.username,
    title,
    text,
    images,
    topic,
    workId,
    likes: [],
    replies: [],
    hidden: false,
    createdAt: now,
    updatedAt: now
  };
  // 命中导流词的帖子先隐藏：奖励自动发 0（grantBarPostBonus 看 hidden），
  // 帖子上带 barReview，后台列表能看到命中了什么，管理员确认后可恢复。
  if (reviewHits.length) {
    p.hidden = true;
    p.barReview = { hits: reviewHits, at: now };
  }
  // 发奖要赶在 unshift 之前：barHasPost 要数「之前的帖」判首帖，自己算自己就永远不发了；
  // bonus 金额记在帖子上，和帖子一起落盘，之后隐藏/删除才有账可回收。
  const barBonus = grantBarPostBonus(user, p);
  barPosts.unshift(p);
  saveBarPosts();
  res.status(201).json({
    ...publicBarPost(p, req, user), bonus: barBonus,
    pendingReview: reviewHits.length > 0, reviewHits
  });
});

// 访问次数（2026-12-08）：只有前端真正打开 /bar/:id 详情时调一次；列表/收藏/后台读取都不计。
// 不要求登录：访客点开帖子也应该算一次，匿名计数不是互动，不会进热门排序。
app.post('/api/bar/posts/:id/view', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const p = barPostById(String(req.params.id || '').trim());
  if (!p || p.hidden) return res.status(404).json({ error: '这条已经不在了' });
  res.json({ views: recordBarPostView(p.id) });
});

// 碰杯：要登录。匿名也能碰的话，一个脚本就能把一条闲聊刷成「热门」
app.post('/api/bar/posts/:id/like', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const p = barPostById(req.params.id);
  if (!p || p.hidden) return res.status(404).json({ error: '这条已经不在了' });
  const likes = barPostLikes(p);
  const key = ideaWantKey(req, user);
  const i = barPostLikeIndexOf(likes, user);
  if (i >= 0) likes.splice(i, 1); else likes.push(key);
  saveBarPosts();
  res.json({ likes: likes.length, liked: i < 0 });
});

// 追更（2026-11-17）：想听这条帖子的后续回应，不是关注发帖的人。
app.post('/api/bar/posts/:id/watch', (req, res) => {
  const p = barPostById(req.params.id);
  if (!p) return res.status(404).json({ error: '这条已经不在了' });
  toggleBarWatch(req, res, p, saveBarPosts, publicBarPost);
});

// 收藏（2026-12-01）：把这条帖子/想法存进「我的收藏」，跟追更分开——追更是等后续，收藏是自己留档。
app.post('/api/bar/posts/:id/fav', (req, res) => {
  const p = barPostById(req.params.id);
  if (!p) return res.status(404).json({ error: '这条已经不在了' });
  toggleBarFav(req, res, p, saveBarPosts, publicBarPost);
});

app.post('/api/bar/posts/:id/reply', async (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!publishGate(req, res)) return;
  const p = barPostById(req.params.id);
  if (!p || p.hidden) return res.status(404).json({ error: '这条已经不在了' });
  if (!rateLimit('barreply:' + user.id, 40, 86400e3)) {
    return res.status(429).json({ error: '今天回得有点多了，歇一会儿' });
  }
  const text = String((req.body || {}).text || '').replace(/\s+/g, ' ').trim();
  if (text.length < 1) return res.status(400).json({ error: '说一句再发' });
  if (text.length > BAR_POST_REPLY_MAX) return res.status(400).json({ error: `最多 ${BAR_POST_REPLY_MAX} 字` });
  if (hitSensitive(text)) return res.status(400).json({ error: '内容包含敏感词，改一下再发' });
  const wxCheck = await wechatMsgCheck(text, user.wechat && user.wechat.openid);
  if (wxCheck.pass === false) return res.status(400).json({ error: '内容未通过平台内容安全检测，改一下再发' });
  const ai = await aiReviewGate('造梦酒馆闲聊回应：' + text);
  if (ai.pass === false) {
    return res.status(400).json({ error: '内容疑似违规' + (ai.reason ? '：' + ai.reason : '') + '，改一下再发' });
  }
  const replies = barPostReplies(p);
  if (replies.length >= 100) return res.status(400).json({ error: '这条回复太多了，换个地方聊吧' });
  // 手滑连发拦截（2026-11-20）：同帖同人同文本 30 秒内只认一条。按住回车会把一句
  // 「谢谢」刷成二十条（pmwnjdmtlwyiw 实际发生，全部入库），前端有锁，这里兜底。
  let lastMine = null;
  for (let i = replies.length - 1; i >= 0; i--) {
    if (replies[i].userId === user.id) { lastMine = replies[i]; break; }
  }
  if (lastMine && lastMine.text === text && Date.now() - new Date(lastMine.at).getTime() < 30e3) {
    return res.status(400).json({ error: '刚才已经发过了，歇一下再说这句' });
  }
  // 回应同口径过导流词：命中先隐藏（r.hidden + r.barReview），奖励、通知都跳过
  const replyHits = barReviewHitsOf(text);
  replies.push({
    id: 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    userId: user.id,
    author: user.username,
    text,
    hidden: replyHits.length > 0,
    barReview: replyHits.length ? { hits: replyHits, at: new Date().toISOString() } : undefined,
    at: new Date().toISOString()
  });
  p.updatedAt = new Date().toISOString();
  // 回应的小奖励（每天前 5 条各 +2，回自己不发）：金额记在这层回应上，落盘一起存
  const barBonus = grantBarReplyBonus(user, p, replies[replies.length - 1]);
  saveBarPosts();
  if (replyHits.length) {
    // 转人工的回应不通知任何人：内容还没过人眼，别让它借通知扩散出去
    return res.status(201).json({
      ...publicBarPost(p, req, user), bonus: 0,
      pendingReview: true, reviewHits: replyHits
    });
  }
  // 有人接话了要给帖子作者一声（2026-11-13）：以前酒馆只有卡片上那个 💬 数字在悄悄涨，
  // 帖子沉下去以后本人永远不知道自己被回了什么。自己回自己的楼不通知。
  // 同一帖一小时最多一条（key 按小时分桶）——热帖一晚上能攒十几句，逐条弹会把铃铛淹了。
  const brief = text.length > 60 ? text.slice(0, 60) + '…' : text;
  const hour = Math.floor(Date.now() / 3600e3);
  if (p.userId && p.userId !== user.id) {
    addNotice(p.userId, {
      kind: 'bar-reply',
      key: `bar-reply:${p.id}:${hour}`,
      title: '有人回应了你的闲聊',
      text: `${displayNameOf(user.username)}：${brief}`,
      link: '/bar?p=' + encodeURIComponent(p.id)
    });
  }
  // 追更者（11-17）：作者已经单独收到了，别再发一份；自己回自己也不打扰。
  // 同样按帖+小时合并，热帖不会一人一条把铃铛淹掉。
  const watchers = watcherUids(p, user, [p.userId]);
  if (watchers.length) {
    addNoticeBatch(watchers.map(uid => [uid, {
      kind: 'bar-reply',
      key: BAR_WATCH_NOTICE_KEY('post', p.id, hour),
      title: '你追更的帖子有新回应',
      text: `${displayNameOf(user.username)}：${brief}`,
      link: '/bar?p=' + encodeURIComponent(p.id)
    }]));
  }
  res.status(201).json({ ...publicBarPost(p, req, user), bonus: barBonus });
});

// 编辑自己的帖子（2026-11-17）：发出去的话允许改错字、补半句，只限本人。
// 口径跟新发一遍不差——字数 / 敏感词 / 平台检测 / AI 审核全走，别让「编辑」变成绕审核的后门；
// 一个字没动就直接回现状，不重跑审核也不动时间。改过记 editedAt，前台标「已编辑」。
app.put('/api/bar/posts/:id', async (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const p = barPostById(req.params.id);
  if (!p || p.hidden) return res.status(404).json({ error: '这条已经不在了' });
  if (p.userId !== user.id) return res.status(403).json({ error: '只能改自己说的' });
  const text = String((req.body || {}).text || '').replace(/\s+/g, ' ').trim();
  const title = String((req.body || {}).title || '').replace(/\s+/g, ' ').trim();
  if (title.length > BAR_POST_TITLE_MAX) return res.status(400).json({ error: `标题最多 ${BAR_POST_TITLE_MAX} 字` });
  if (text.length < 2) return res.status(400).json({ error: '至少写两个字' });
  if (text.length > BAR_POST_TEXT_MAX) {
    return res.status(400).json({ error: `最多 ${BAR_POST_TEXT_MAX} 字` });
  }
  if (text === p.text && title === String(p.title || '').trim()) return res.json(publicBarPost(p, req, user));
  if (hitSensitive(title + ' ' + text)) return res.status(400).json({ error: '内容包含敏感词，改一下再发' });
  const wxCheck = await wechatMsgCheck(title + '\n' + text, user.wechat && user.wechat.openid);
  if (wxCheck.pass === false) return res.status(400).json({ error: '内容未通过平台内容安全检测，改一下再发' });
  const ai = await aiReviewGate('造梦酒馆闲聊：' + title + '\n' + text);
  if (ai.pass === false) {
    return res.status(400).json({ error: '内容疑似违规' + (ai.reason ? '：' + ai.reason : '') + '，改一下再发' });
  }
  p.title = title;
  p.text = text;
  p.updatedAt = new Date().toISOString();
  p.editedAt = p.updatedAt;
  // 编辑补审（2026-11-19）：改出导流类文案同样转人工——先隐藏再等管理员确认，
  // 已领的奖励按后台隐藏同款口径回收。之前人工放行过、现在又改干净的，不再自动
  // 恢复也不留旧标记：hidden 的帖子到这里进不来（404），走到这的必然是可见帖。
  const editHits = barReviewHitsOf(title + ' ' + text + ' ' + (p.topic || ''));
  if (editHits.length) {
    if (p.barBonus && !p.barBonusRecalled) {
      p.barBonusRecalled = true;
      recallBarBonus(p.userId, p.barBonus, 'barpost-recall', p.id, '你发的那条帖子');
    }
    p.hidden = true;
    p.barReview = { hits: editHits, at: p.updatedAt, via: 'edit' };
  }
  saveBarPosts();
  res.json({ ...publicBarPost(p, req, user), pendingReview: editHits.length > 0, reviewHits: editHits });
});

// 删除：只有本人和管理员。站长在后台没有这块的界面，先给接口留口子，别让人删不掉自己的话
app.delete('/api/bar/posts/:id', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const p = barPostById(req.params.id);
  if (!p) return res.status(404).json({ error: '这条已经不在了' });
  if (p.userId !== user.id && !isAdmin(req)) return res.status(403).json({ error: '只能删自己说的' });
  // 删帖也要回收：不然「发了领钱、删了再发」能把每日额度刷成无限
  if (p.barBonus && !p.barBonusRecalled) {
    p.barBonusRecalled = true;
    recallBarBonus(p.userId, p.barBonus, 'barpost-recall', p.id, '你发的那条帖子');
  }
  barPosts = barPosts.filter(x => x.id !== p.id);
  saveBarPosts();
  res.json({ ok: true });
});

/* ===== 后台：散座审核（2026-11-14）=====
   后台「造梦酒馆」这一页原来只有想法，散座里那些闲聊和楼层回应全在暗处，
   只能靠用户举报才会浮上来——站长要的是「所有帖子连同评论一起摊开看」。
   这里三个口子只给后台用：列全部（含已隐藏）、隐藏/恢复帖子、隐藏/恢复单层回应。
   刻意不给「删除」做默认动作：隐藏可逆，删除不可逆，后台误点一次就找不回来。 */
app.get('/api/admin/bar-posts', requireAdmin, (req, res) => {
  // 上限 300 条：散座落地最多存 3000 条，全量连评论一起下发会把这页撑成几万行。
  // 审核只关心「最近的」，更老的用 /bar 页面翻或直接搜；真需要时传 ?limit=。
  const limit = Math.min(1000, Math.max(20, parseInt(req.query.limit, 10) || 300));
  // barPosts 本身就是新的在前（发帖 unshift），不要再 reverse，否则最新那条跑到最后
  res.json({
    total: barPosts.length,
    hiddenTotal: barPosts.filter(p => p.hidden).length,
    items: barPosts.slice(0, limit).map(p => ({
      id: p.id,
      author: displayNameOf(p.author || '匿名'),
      account: p.userId || '',
      title: p.title || '',
      text: p.text || '',
      topic: p.topic || '',
      work: (() => {
        const w = p.workId ? works.find(x => x.id === p.workId) : null;
        return w ? { id: w.id, title: w.title || '' } : null;
      })(),
      likes: barPostLikes(p).length,
      hidden: !!p.hidden,
      // 导流词转人工的帖子（2026-11-19）：hidden + 命中词一起下发，前台标「转人工」
      review: p.barReview || null,
      createdAt: p.createdAt,
      replies: barPostReplies(p).map(r => ({
        id: r.id,
        author: displayNameOf(r.author || '匿名'),
        account: r.userId || '',
        text: r.text || '',
        at: r.at,
        hidden: !!r.hidden,
        review: r.barReview || null
      }))
    }))
  });
});
app.put('/api/admin/bar-posts/:id', requireAdmin, (req, res) => {
  const p = barPostById(req.params.id);
  if (!p) return res.status(404).json({ error: '这条闲聊不在了' });
  if (req.body && req.body.hidden !== undefined) {
    const was = !!p.hidden;
    p.hidden = !!req.body.hidden;
    // 领过奖励的帖子被隐藏 → 按记录回收；恢复不补发（奖励只发一次，防「藏了又亮」反复刷）
    if (!was && p.hidden && p.barBonus && !p.barBonusRecalled) {
      p.barBonusRecalled = true;
      recallBarBonus(p.userId, p.barBonus, 'barpost-recall', p.id, '你发的那条帖子');
    }
  }
  saveBarPosts();
  res.json({ ok: true, hidden: !!p.hidden });
});
app.put('/api/admin/bar-posts/:id/replies/:rid', requireAdmin, (req, res) => {
  const p = barPostById(req.params.id);
  if (!p) return res.status(404).json({ error: '这条闲聊不在了' });
  const r = barPostReplies(p).find(x => x.id === req.params.rid);
  if (!r) return res.status(404).json({ error: '这层回应不在了' });
  if (req.body && req.body.hidden !== undefined) {
    const was = !!r.hidden;
    r.hidden = !!req.body.hidden;
    // 回应的小奖励同口径：隐藏回收、恢复不补发
    if (!was && r.hidden && r.barBonus && !r.barBonusRecalled) {
      r.barBonusRecalled = true;
      recallBarBonus(r.userId, r.barBonus, 'barreply-recall', p.id, '你发的那条回应');
    }
  }
  saveBarPosts();
  res.json({ ok: true, hidden: !!r.hidden });
});
// 删除走后台口子：DELETE /api/bar/posts 要站内登录会话，站长用口令进来时没有，会 401
app.delete('/api/admin/bar-posts/:id', requireAdmin, (req, res) => {
  const p = barPostById(req.params.id);
  if (!p) return res.status(404).json({ error: '这条闲聊不在了' });
  // 后台删帖同样回收计奖金额（用户自己删走 /api/bar/posts 那条，同一套口径）
  if (p.barBonus && !p.barBonusRecalled) {
    p.barBonusRecalled = true;
    recallBarBonus(p.userId, p.barBonus, 'barpost-recall', p.id, '你发的那条帖子');
  }
  barPosts = barPosts.filter(x => x.id !== p.id);
  saveBarPosts();
  res.json({ ok: true });
});

// 单条想法：详情抽屉用。列表接口有分页，靠缓存取会漏掉「加载更多」之外的那部分。
app.get('/api/ideas/:id', (req, res) => {
  const idea = ideaById(req.params.id);
  if (!idea || idea.hidden) return res.status(404).json({ error: '想法不存在' });
  res.setHeader('Cache-Control', 'no-store');
  const user = currentUser(req);
  res.json(withBarAuthorFollow(publicIdea(idea, req, user), idea, user));
});

// 发布想法：需登录，每人每天最多 5 条
app.post('/api/ideas', async (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!publishGate(req, res)) return;
  if (!rateLimit('idea:' + user.id, 5, 86400e3)) {
    return res.status(429).json({ error: '今天发的想法有点多了，明天再来吧' });
  }
  const title = String((req.body && req.body.title) || '').replace(/\s+/g, ' ').trim();
  let detail = String((req.body && req.body.detail) || '').replace(/\s+/g, ' ').trim();
  if (detail.length > IDEA_DETAIL_MAX) detail = detail.slice(0, IDEA_DETAIL_MAX);
  if (title.length < 4) return res.status(400).json({ error: '想法至少 4 个字，说清楚一点' });
  if (title.length > IDEA_TITLE_MAX) return res.status(400).json({ error: `想法最多 ${IDEA_TITLE_MAX} 个字` });
  const rawImages = Array.isArray((req.body || {}).images) ? req.body.images : [];
  const images = normalizeBarImages(rawImages);
  if (rawImages.length && !images.length) return res.status(400).json({ error: '图片没传成功，重新加一次' });
  if (hitSensitive(title + detail)) return res.status(400).json({ error: '内容包含敏感词，改一下再发' });
  const fullText = title + (detail ? '\n' + detail : '');
  // 第一道：微信官方内容安全接口（UGC 提审硬要求）；异常时降级到第二道 AI 审
  const wxCheck = await wechatMsgCheck(fullText, user.wechat && user.wechat.openid);
  if (wxCheck.pass === false) {
    return res.status(400).json({ error: '想法未通过平台内容安全检测，改一下再发' });
  }
  // 第二道：AI 初审：想法直接公开展示，明确违规直接拒；AI 不可用时放行（敏感词兜底）
  const ai = await aiReviewGate('创意想法投稿：' + fullText);
  if (ai.pass === false) {
    return res.status(400).json({ error: '想法疑似违规' + (ai.reason ? '：' + ai.reason : '') + '，改一下再发' });
  }
  // 同一句话不许重复刷屏
  if (ideas.some(i => i.userId === user.id && i.title === title)) {
    return res.status(400).json({ error: '你已经发过一样的想法了' });
  }
  // 相似去重：全站有人提过近似的，先请用户确认「去顶一下」，别让想要票数分散到两张卡上。
  // ackSimilar 由前端二次确认后带上；规则在服务端，绕过 UI 也躲不过。
  if (!(req.body && req.body.ackSimilar)) {
    const similar = findSimilarIdea(title);
    if (similar) {
      return res.status(409).json({
        code: 'similar', error: '已经有人提过类似的想法了', idea: publicIdea(similar, req, user)
      });
    }
  }
  let category = String((req.body && req.body.category) || '').trim();
  if (category && !categories.includes(category)) category = '';

  const idea = {
    id: 'i' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
    title,
    detail,
    images,
    category,
    userId: user.id,
    author: user.username,
    wants: 0,
    wantKeys: [],
    status: 'open',
    claimer: null,
    workId: '',
    createdAt: new Date().toISOString()
  };
  ideas.unshift(idea);
  saveIdeas();
  res.status(201).json(publicIdea(idea, req, user));
});

// 我也想要：登录按账号 / 未登录按 IP，终身只计一次
app.post('/api/ideas/:id/want', (req, res) => {
  const idea = ideaById(req.params.id);
  if (!idea) return res.status(404).json({ error: '想法不存在' });
  if (!rateLimit('ideawant:' + clientIp(req), 120, 3600e3)) {
    return res.status(429).json({ error: '点太快了，歇一会儿' });
  }
  const user = currentUser(req);
  const key = ideaWantKey(req, user);
  if (!Array.isArray(idea.wantKeys)) idea.wantKeys = [];
  const wanted = idea.wantKeys.includes(key);
  if (wanted) {
    idea.wantKeys = idea.wantKeys.filter(k => k !== key);
  } else {
    idea.wantKeys.push(key);
  }
  idea.wants = idea.wantKeys.length;
  saveIdeas();
  res.json({ ok: true, wants: idea.wants, wanted: !wanted });
});

// 追更（2026-11-17）：跟「我也想要」是两回事——想要是表态，追更是想听后续讨论。
// 有人在这条想法下发新讨论时，追更者会收到一条合并站内信。
app.post('/api/ideas/:id/watch', (req, res) => {
  const idea = ideaById(req.params.id);
  if (!idea) return res.status(404).json({ error: '想法不存在' });
  toggleBarWatch(req, res, idea, saveIdeas, publicIdea);
});

// 收藏想法（2026-12-01）：和帖子收藏同一套开关，落 ideas.json
app.post('/api/ideas/:id/fav', (req, res) => {
  const idea = ideaById(req.params.id);
  if (!idea) return res.status(404).json({ error: '想法不存在' });
  toggleBarFav(req, res, idea, saveIdeas, publicIdea);
});

// 我来实现：认领（已认领的不能再抢，除非是自己的）
app.post('/api/ideas/:id/claim', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const idea = ideaById(req.params.id);
  if (!idea) return res.status(404).json({ error: '想法不存在' });
  if (idea.userId === user.id) return res.status(400).json({ error: '这是你自己提的想法' });
  if (idea.claimer && idea.claimer.userId !== user.id && idea.status !== 'open') {
    return res.status(400).json({ error: `已经有 @${idea.claimer.name} 在做了` });
  }
  idea.claimer = { userId: user.id, name: displayNameOf(user.username), at: new Date().toISOString() };
  idea.status = 'claimed';
  idea.updatedAt = new Date().toISOString();
  saveIdeas();
  // 站内通知提出者：个人主体小程序没有订阅消息，全站统一走这条铃铛通道
  if (idea.userId && idea.userId !== user.id) {
    addNotice(idea.userId, {
      kind: 'idea',
      title: '你的想法被认领了',
      text: `「${idea.title}」由 @${displayNameOf(user.username)} 认领，正在做，做完会挂到橱窗`,
    });
  }
  res.json(publicIdea(idea, req, user));
});

// 标记已实现：只有认领者 / 提出者 / 管理员能挂作品
app.post('/api/ideas/:id/done', (req, res) => {
  const idea = ideaById(req.params.id);
  if (!idea) return res.status(404).json({ error: '想法不存在' });
  const user = currentUser(req);
  const isClaimer = !!(user && idea.claimer && idea.claimer.userId === user.id);
  const isAuthor = !!(user && idea.userId === user.id);
  if (!isClaimer && !isAuthor && !isAdmin(req)) return res.status(403).json({ error: '只有认领者或提出者可以标记' });

  let wid = String((req.body && req.body.workId) || '').trim();
  const m = wid.match(/\/w\/([A-Za-z0-9_-]+)/);
  if (m) wid = m[1];
  if (!wid) { // 没填作品就退回「征集中」
    idea.status = 'open';
    idea.workId = '';
    idea.updatedAt = new Date().toISOString();
    saveIdeas();
    return res.json(publicIdea(idea, req, user));
  }
  if (!works.some(w => w.id === wid)) return res.status(400).json({ error: '没找到这个作品，检查一下链接' });
  const wasDone = idea.status === 'done';
  idea.workId = wid;
  idea.status = 'done';
  idea.updatedAt = new Date().toISOString();
  saveIdeas();
  // 站内通知提出者（带作品 id，铃铛里点了直接看作品）；重复标记不重复打扰
  if (!wasDone && idea.userId && (!user || idea.userId !== user.id)) {
    addNotice(idea.userId, {
      kind: 'idea',
      title: '你提的想法被做出来了',
      text: `「${idea.title}」已经实现，点开看看`,
      workId: wid,
    });
  }
  res.json(publicIdea(idea, req, user));
});

// 举报：UGC 合规硬要求——每个能发布的内容都要有投诉通道。
// 复用作品举报的 reports 通道（后台一起看），target=idea 区分来源；
// workId/workTitle 沿用作品举报的字段名，后台现有列表不用改也能显示。
app.post('/api/ideas/:id/report', (req, res) => {
  if (!rateLimit('report:' + clientIp(req), 10, 3600000)) {
    return res.status(429).json({ error: '提交过于频繁，请稍后再试' });
  }
  const idea = ideaById(req.params.id);
  if (!idea) return res.status(404).json({ error: '想法不存在' });
  const { reason } = req.body || {};
  const REASONS = ['违法违规', '涉嫌侵权', '内容不当', '垃圾广告', '其他'];
  if (!REASONS.includes(reason)) return res.status(400).json({ error: '请选择举报原因' });
  reports.push({
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
    target: 'idea',
    workId: idea.id,
    workTitle: '【想法】' + idea.title,
    reason,
    description: '',
    contact: '',
    status: '待处理',
    createdAt: new Date().toISOString()
  });
  saveReports();
  res.status(201).json({ ok: true, message: '举报已提交，我们会尽快处理' });
});

// ---- 想法详情：结构化讨论 ----
// 三条硬规矩：① 必须登录（不留匿名入口，跟作品评论的宽松口径不同）；
// ② 只有三种有信息量的发言类型，不做自由评论区；③ 内容安全双闸 + 举报 + 可删，UGC 闭环一个不少。
const IDEA_DISCUSSION_KIND_TEXT = { scene: '补充场景', solution: '推荐方案', progress: '进展更新' };

app.get('/api/ideas/:id/discussions', (req, res) => {
  const idea = ideaById(req.params.id);
  if (!idea || idea.hidden) return res.status(404).json({ error: '想法不存在' });
  const user = currentUser(req);
  const admin = isAdmin(req);
  const items = ideaDiscussions
    .filter(d => d.ideaId === idea.id && !d.hidden)
    .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt))
    .map(d => publicDiscussion(d, idea, user, admin));
  res.setHeader('Cache-Control', 'no-store');
  res.json({ total: items.length, items });
});

app.post('/api/ideas/:id/discussions', async (req, res) => {
  // 2026-12-22 备案合规：酒馆讨论同想法主帖，属交互式发布，须实名登录（共用 publishGate）。
  if (!publishGate(req, res)) return;
  const user = requireUser(req, res);
  if (!user) return;
  if (!rateLimit('ideadisc:' + user.id, 10, 3600e3)) {
    return res.status(429).json({ error: '一小时内说得够多了，歇一会儿' });
  }
  const idea = ideaById(req.params.id);
  if (!idea || idea.hidden) return res.status(404).json({ error: '想法不存在' });
  const body = req.body || {};
  const kind = String(body.kind || '');
  if (!IDEA_DISCUSSION_KINDS.includes(kind)) return res.status(400).json({ error: '请选择发言类型' });
  const admin = isAdmin(req);
  const isAuthor = idea.userId === user.id;
  const isClaimer = !!(idea.claimer && idea.claimer.userId === user.id);
  // 进展更新只有认领者 / 提出者能发，否则会变成「替别人宣布做完了」
  if (kind === 'progress' && !isAuthor && !isClaimer && !admin) {
    return res.status(403).json({ error: '只有认领者或提出者能更新进展' });
  }
  const text = String(body.text || '').replace(/\s+/g, ' ').trim();
  if (text.length < 4) return res.status(400).json({ error: '至少写 4 个字，说清楚一点' });
  if (text.length > IDEA_DISCUSSION_TEXT_MAX) {
    return res.status(400).json({ error: `最多 ${IDEA_DISCUSSION_TEXT_MAX} 字` });
  }
  if (hitSensitive(text)) return res.status(400).json({ error: '内容包含敏感词，改一下再发' });
  const wxCheck = await wechatMsgCheck(text, user.wechat && user.wechat.openid);
  if (wxCheck.pass === false) {
    return res.status(400).json({ error: '内容未通过平台内容安全检测，改一下再发' });
  }
  const ai = await aiReviewGate('造梦酒馆讨论：' + text);
  if (ai.pass === false) {
    return res.status(400).json({ error: '内容疑似违规' + (ai.reason ? '：' + ai.reason : '') + '，改一下再发' });
  }
  const d = {
    id: 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    ideaId: idea.id,
    kind, text,
    userId: user.id,
    author: user.username,
    hidden: false,
    createdAt: new Date().toISOString()
  };
  ideaDiscussions.push(d);
  saveIdeaDiscussions();
  // 通知提出者 + 认领者；自己不说给自己听，两个身份是同一人也只发一条
  const targets = new Set([idea.userId, idea.claimer && idea.claimer.userId].filter(Boolean));
  targets.delete(user.id);
  const brief = text.length > 80 ? text.slice(0, 80) + '…' : text;
  targets.forEach(uid => addNotice(uid, {
    kind: 'idea',
    title: kind === 'progress' ? '你关注的想法有进展了' : '你关注的想法有新讨论',
    text: `「${idea.title}」${IDEA_DISCUSSION_KIND_TEXT[kind]}：${brief}`
  }));
  // 追更者（11-17）：提出者和认领者上面已经收到，不重复发；同一想法同一人一小时合并一条。
  const watchers = watcherUids(idea, user, [idea.userId, idea.claimer && idea.claimer.userId]);
  if (watchers.length) {
    const hour = Math.floor(Date.now() / 3600e3);
    addNoticeBatch(watchers.map(uid => [uid, {
      kind: 'bar-reply',
      key: BAR_WATCH_NOTICE_KEY('idea', idea.id, hour),
      title: '你追更的想法有新讨论',
      text: `「${idea.title}」${IDEA_DISCUSSION_KIND_TEXT[kind]}：${brief}`
    }]));
  }
  res.status(201).json(publicDiscussion(d, idea, user, admin));
});

// 删除：本人 / 想法提出者（自己想法下的灌水有权清）/ 管理员
app.delete('/api/ideas/:id/discussions/:did', (req, res) => {
  const user = currentUser(req);
  const admin = isAdmin(req);
  if (!user && !admin) return res.status(401).json({ error: '请先登录' });
  const idea = ideaById(req.params.id);
  if (!idea) return res.status(404).json({ error: '想法不存在' });
  const idx = ideaDiscussions.findIndex(d => d.id === req.params.did && d.ideaId === idea.id);
  if (idx < 0) return res.status(404).json({ error: '这条讨论不存在' });
  const d = ideaDiscussions[idx];
  if (!admin && !(user && (d.userId === user.id || idea.userId === user.id))) {
    return res.status(403).json({ error: '只能删除自己的发言' });
  }
  ideaDiscussions.splice(idx, 1);
  saveIdeaDiscussions();
  res.json({ ok: true });
});

// 举报：复用作品举报通道，target 区分来源；后台现有列表不用改也能看到
app.post('/api/ideas/:id/discussions/:did/report', (req, res) => {
  if (!rateLimit('report:' + clientIp(req), 10, 3600000)) {
    return res.status(429).json({ error: '提交过于频繁，请稍后再试' });
  }
  const idea = ideaById(req.params.id);
  const d = idea && ideaDiscussions.find(x => x.id === req.params.did && x.ideaId === idea.id);
  if (!idea || !d) return res.status(404).json({ error: '这条讨论不存在' });
  const { reason } = req.body || {};
  const REASONS = ['违法违规', '涉嫌侵权', '内容不当', '垃圾广告', '其他'];
  if (!REASONS.includes(reason)) return res.status(400).json({ error: '请选择举报原因' });
  reports.push({
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
    target: 'idea-discussion',
    workId: d.id,
    workTitle: '【想法讨论】' + d.text.slice(0, 40),
    reason, description: '', contact: '',
    status: '待处理',
    createdAt: new Date().toISOString()
  });
  saveReports();
  res.status(201).json({ ok: true, message: '举报已提交，我们会尽快处理' });
});

// 后台：讨论列表 + 隐藏（审核兜底，和想法本身的 hidden 一个待遇）
app.get('/api/admin/idea-discussions', requireAdmin, (req, res) => {
  res.json(ideaDiscussions.slice().reverse().map(d => ({
    ...d,
    ideaTitle: (ideaById(d.ideaId) || {}).title || '（想法已删除）'
  })));
});
app.put('/api/admin/idea-discussions/:did', requireAdmin, (req, res) => {
  const d = ideaDiscussions.find(x => x.id === req.params.did);
  if (!d) return res.status(404).json({ error: '这条讨论不存在' });
  if (req.body && req.body.hidden !== undefined) d.hidden = !!req.body.hidden;
  saveIdeaDiscussions();
  res.json({ ok: true, hidden: !!d.hidden });
});

// 删除：提出者本人或管理员（连想法下的讨论一起清掉，不留孤儿数据）
app.delete('/api/ideas/:id', (req, res) => {
  const idea = ideaById(req.params.id);
  if (!idea) return res.status(404).json({ error: '想法不存在' });
  const user = currentUser(req);
  if (!(user && idea.userId === user.id) && !isAdmin(req)) return res.status(403).json({ error: '无权删除' });
  ideas = ideas.filter(i => i.id !== idea.id);
  ideaDiscussions = ideaDiscussions.filter(d => d.ideaId !== idea.id);
  saveIdeas();
  saveIdeaDiscussions();
  res.json({ ok: true });
});

// 后台：全部想法（含被隐藏的）
app.get('/api/admin/ideas', requireAdmin, (req, res) => {
  const user = currentUser(req);
  res.json(ideas.map(i => ({
    ...publicIdea(i, req, user),
    hidden: !!i.hidden,
    authorAccount: i.author,
    account: i.userId || ''
  })));
});

// 后台：隐藏 / 恢复
app.put('/api/admin/ideas/:id', requireAdmin, (req, res) => {
  const idea = ideaById(req.params.id);
  if (!idea) return res.status(404).json({ error: '想法不存在' });
  if (req.body && req.body.hidden !== undefined) idea.hidden = !!req.body.hidden;
  saveIdeas();
  res.json({ ok: true, hidden: !!idea.hidden });
});

// 分类顺序完全跟随后台配置（「其他」兜底项已下线，新增分类直接追加到末尾）
function orderedCategories() {
  return categories.slice();
}

app.get('/api/categories', (req, res) => res.json(['全部', ...orderedCategories()]));
// 前台新增分类：匿名可发（形态/分类本来就是按需建的具体项），
// 但名字全站公开展示且立即生效，所以和「想法」同一套闸门：限流 → 敏感词 → 智谱初审。
// 没有「待审核」状态，AI 不可用时放行（敏感词兜底），明确违规直接拒。
const CATEGORY_MAX_COUNT = 60;   // 防匿名灌水把分类列表撑爆
app.post('/api/categories', async (req, res) => {
  if (!rateLimit('cat-new:' + clientIp(req), 5, 3600e3)) {
    return res.status(429).json({ error: '新增太频繁了，歇一会儿再试' });
  }
  const name = String((req.body && req.body.name) || '').replace(/\s+/g, ' ').trim().slice(0, 20);
  if (!name) return res.status(400).json({ error: '分类名不能为空' });
  if (categories.length >= CATEGORY_MAX_COUNT) return res.status(400).json({ error: '分类太多了，先整理一下再新增' });
  if (categories.includes(name)) return res.status(400).json({ error: '分类已存在' });
  if (hitSensitive(name)) return res.status(400).json({ error: '分类名包含敏感词，换一个吧' });
  const ai = await aiReviewGate('作品分类名：' + name);
  if (ai.pass === false) {
    return res.status(400).json({ error: '分类名疑似违规' + (ai.reason ? '：' + ai.reason : '') + '，换一个吧' });
  }
  // AI 审核是异步的（要等几秒），同名请求可能同时通过上面的查重，写回前必须再查一次
  if (categories.includes(name)) return res.status(400).json({ error: '分类已存在' });
  categories.push(name);
  saveCategories();
  res.status(201).json(['全部', ...orderedCategories()]);
});

// 形态
app.get('/api/types', (req, res) => res.json(['全部', ...WORK_TYPES]));
// 前台投稿新增自定义形态（「＋ 新形态」起个具体名字）：校验与后台一致，新形态追加到末尾。
// 与分类同一套闸门：限流 → 敏感词 → 智谱初审（匿名可发，AI 不可用时放行走敏感词兜底）。
const TYPE_MAX_COUNT = 40;
app.post('/api/types', async (req, res) => {
  if (!rateLimit('type-new:' + clientIp(req), 5, 3600e3)) {
    return res.status(429).json({ error: '新增太频繁了，歇一会儿再试' });
  }
  const name = String((req.body && req.body.name) || '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 10);
  if (!name) return res.status(400).json({ error: '形态名不能为空' });
  if (workTypes.length >= TYPE_MAX_COUNT) return res.status(400).json({ error: '形态太多了，先整理一下再新增' });
  if (workTypes.some(t => t.name === name)) return res.status(400).json({ error: '该形态已存在' });
  if (hitSensitive(name)) return res.status(400).json({ error: '形态名包含敏感词，换一个吧' });
  const ai = await aiReviewGate('作品形态名：' + name);
  if (ai.pass === false) {
    return res.status(400).json({ error: '形态名疑似违规' + (ai.reason ? '：' + ai.reason : '') + '，换一个吧' });
  }
  // AI 审核是异步的（要等几秒），同名请求可能同时通过上面的查重，写回前必须再查一次
  if (workTypes.some(t => t.name === name)) return res.status(400).json({ error: '该形态已存在' });
  workTypes.push({ name, icon: '✨', svg: '' });
  saveTypes(); syncWorkTypes();
  res.status(201).json({ ok: true, types: WORK_TYPES });
});
// 形态元数据（名称 + emoji + 图标 key），供前端渲染 chips / 徽章
// 2026-12-17：形态元数据抽成函数，/api/type-meta 与页面壳首屏直出（shell 的 injectTypeMetaBoot）共用。
// 原来前端 init 要 await 它才 route()，慢网下白等一个来回；直出后首屏同步读取、零请求。
function typeMetaPayload() {
  const counts = {};
  works.filter(w => isVisible(w) && !listExcluded(w.id)).forEach(w => typesOf(w).forEach(t => { counts[t] = (counts[t] || 0) + 1; }));
  return workTypes.map(t => ({ name: t.name, icon: t.icon, svg: t.svg || '', count: counts[t.name] || 0 }));
}
app.get('/api/type-meta', (req, res) => {
  res.json(typeMetaPayload());
});
// 筛选条上的计数（形态 / 分类 / 开源 / 总数）：2026-11-15 首屏优化新增。
// 原来前端为了这几个数字去拉 /api/works?pageSize=all —— 全站 150 件约 85KB，
// 这一趟排在 app.js 启动后，跟首屏卡片抢同一条 1.6Mbps 的带宽。改成服务端直接数：一个 200 字节的包。
// 口径与 /api/works?pageSize=all 完全一致（同一个 publicWorks(req)，含拉黑过滤），
// 所以筛选条上的数字与列表里的件数仍然对得上。
app.get('/api/filter-counts', (req, res) => {
  const list = publicWorks(req);
  const types = {}, cats = {}, os = { open: 0, closed: 0 };
  for (const w of list) {
    typesOf(w).forEach(t => { types[t] = (types[t] || 0) + 1; });
    const cs = catsOf(w);
    (cs.length ? cs : (w.category ? [w.category] : [])).forEach(c => { cats[c] = (cats[c] || 0) + 1; });
    if (w.openSource === true) os.open++; else os.closed++;
  }
  res.set('Cache-Control', 'no-cache');
  res.json({ total: list.length, types, cats, os });
});

// 可选的图标库（后台「形态管理」用来渲染图标选择条）
app.get('/api/type-icons', (req, res) => res.json(TYPE_ICON_LIB));
// 推荐位（工具/资源）
// 公开工具清单只给「未认证」的推广工具：认证产品已同步成普通作品，详情页推荐位和首页工具卡
// 都不该再把它当外链工具挂一遍（管理员在后台仍能看到、管理全部条目）。
app.get('/api/tools', (req, res) => res.json(tools.filter(t => t.active !== false && !t.cert)));

// 外宣指南平台清单（前端「外宣指南」页与「外宣包」共用）
app.get('/api/platforms', (req, res) => res.json({ platforms: PLATFORMS, extra: EXTRA }));

