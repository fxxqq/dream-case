// ---------- 标签关注 API（2026-12-09） ----------
// 标签广场：全站标签按作品数排序，带上当前用户的关注 / 退订状态。
app.get('/api/tags', (req, res) => {
  const user = currentUser(req);
  const all = tagAggregate();
  // 逛逛标签条只取热度前 N 个（两行），标签广场页不传 limit 取全量。
  // 2026-12-09：热榜按作品数排序，tagAggregate 已按 count 降序，取前 N 即最热门标签。
  // 注意：缺省 / 非法 / ≤0 一律按「不限」处理——别用 Math.max(1,...) 兜，那会把不传参数的
  // 标签广场页错算成只要 1 个（踩过）。
  const rawLim = parseInt(req.query.limit);
  const lim = Number.isFinite(rawLim) && rawLim > 0 ? Math.min(60, rawLim) : 0;
  const src = lim ? all.slice(0, lim) : all;
  const items = src.map(t => ({
    key: t.key, name: t.name, count: t.count,
    followers: tagFollowerCount(t.key),
    following: !!(user && isTagFollowing(user.id, t.key)),
    muted: !!(user && tagMutedFor(user.id, t.key)),
    // 2026-12-11：逛逛标签条要按「点过 ×」过滤，得把记录回给前端（站长：点 × 后当场该消失）
    dismissed: !!(user && tagDismissedOf(user.id, t.key))
  }));
  const prefs = user ? tagPrefsOf(user.id) : { allMuted: false, tags: {} };
  res.json({ items, total: all.length, max: TAG_FOLLOW_MAX, allMuted: prefs.allMuted });
});
// 单个标签下的作品：按最新发布，分页。
app.get('/api/tags/:key/works', (req, res) => {
  const key = tagKeyOf(req.params.key);
  if (!key) return res.status(400).json({ error: '标签无效' });
  const page = Math.max(1, parseInt(req.query.page) || 1);
  const size = Math.min(72, Math.max(1, parseInt(req.query.pageSize) || 15));
  const user = currentUser(req);
  const list = worksUnderTag(publicWorks(req), key);
  list.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  const total = list.length;
  const items = list.slice((page - 1) * size, page * size).map(w => publicWork(w, user));
  const all = tagAggregate();
  const hit = all.find(t => t.key === key);
  res.json({
    key, name: hit ? hit.name : key, count: total, items, total, page, pageSize: size,
    hasMore: page * size < total,
    followers: tagFollowerCount(key),
    following: !!(user && isTagFollowing(user.id, key)),
    muted: !!(user && tagMutedFor(user.id, key))
  });
});
// 我关注的标签（设置页用，只回关注的那几个，别把上千个标签全塞过去）
app.get('/api/me/tag-follows', (req, res) => {
  const me = requireUser(req, res); if (!me) return;
  const all = tagAggregate();
  const byKey = new Map(all.map(t => [t.key, t]));
  const prefs = tagPrefsOf(me.id);
  const items = followingTagKeys(me.id).map(key => {
    const t = byKey.get(key);
    return { key, name: t ? t.name : key, count: t ? t.count : 0, muted: prefs.tags[key] === true };
  }).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh'));
  res.json({ items, allMuted: prefs.allMuted, max: TAG_FOLLOW_MAX });
});
app.post('/api/tags/:key/follow', (req, res) => {
  const me = requireUser(req, res); if (!me) return;
  const key = tagNormKey(req.params.key);
  if (!key) return res.status(400).json({ error: '标签无效' });
  if (!tagAggregate().some(t => t.key === key)) return res.status(404).json({ error: '这个标签还没有作品' });
  if (!rateLimit('tagfollow:' + me.id, TAG_FOLLOW_RATE, 3600000))
    return res.status(429).json({ error: '关注 / 取关太频繁了，歇一会儿再试' });
  const already = isTagFollowing(me.id, key);
  if (!already) {
    if (followingTagKeys(me.id).length >= TAG_FOLLOW_MAX)
      return res.status(400).json({ error: `最多关注 ${TAG_FOLLOW_MAX} 个标签，先取关几个吧` });
    addTagFollow(me.id, key);
    // 顺手把曾经退订过的记录清掉：重新关注 = 默认愿意再收到提醒
    const p = tagStore.prefs[me.id];
    if (p && p.tags && typeof p.tags === 'object' && p.tags[key]) { delete p.tags[key]; saveTagFollows(); }
  }
  res.json({ ok: true, following: true, changed: !already, followers: tagFollowerCount(key) });
});
app.delete('/api/tags/:key/follow', (req, res) => {
  const me = requireUser(req, res); if (!me) return;
  const key = tagNormKey(req.params.key);
  if (!rateLimit('tagunfollow:' + me.id, TAG_FOLLOW_RATE, 3600000))
    return res.status(429).json({ error: '关注 / 取关太频繁了，歇一会儿再试' });
  const changed = removeTagFollow(me.id, key);
  res.json({ ok: true, following: false, changed, followers: tagFollowerCount(key) });
});
// 标签通知偏好：{ allMuted } 关 / 开全部；{ tag, muted } 只关 / 开一个标签。
app.post('/api/me/tags/prefs', (req, res) => {
  const me = requireUser(req, res); if (!me) return;
  const b = req.body || {};
  const uid = String(me.id);
  if (!tagStore.prefs[uid] || typeof tagStore.prefs[uid] !== 'object') tagStore.prefs[uid] = { allMuted: false, tags: {} };
  const p = tagStore.prefs[uid];
  if (!p.tags || typeof p.tags !== 'object') p.tags = {};
  if (typeof b.allMuted === 'boolean') p.allMuted = b.allMuted;
  if (b.tag && typeof b.muted === 'boolean') {
    const key = tagNormKey(b.tag);
    if (key) { if (b.muted) p.tags[key] = true; else delete p.tags[key]; }
  }
  saveTagFollows();
  res.json({ ok: true, allMuted: !!p.allMuted, muted: Object.keys(p.tags) });
});
// 逛逛标签条「不再提示」（2026-12-09）：把「这个人对这个标签没兴趣」记进后台库。
// 与关注 / 上新提醒退订完全无关——不取关、不退订、不改推荐权重。
// 2026-12-11：这份记录开始真正生效——/api/tags 回 dismissed，前端把该标签从标签导航里过滤掉（30 天）。
app.post('/api/tags/:key/dismiss', (req, res) => {
  const me = requireUser(req, res); if (!me) return;
  const key = tagNormKey(req.params.key);
  if (!key) return res.status(400).json({ error: '标签无效' });
  if (!rateLimit('tagdismiss:' + me.id, TAG_FOLLOW_RATE, 3600000))
    return res.status(429).json({ error: '操作太频繁了，歇会儿再试' });
  tagDismissSet(me.id, key);
  res.json({ ok: true, dismissed: true });
});

// 2026-12-10 新建标签：登录用户从 /tags 提交词 → 本地规则先挡重复/违规 → AI 判题材价值。
// 通过的写进正式标签（tagMeta.approved + 台账），AI 拿不准或通道挂了就待人工；无论哪种结果都留痕，
// 站长在后台「标签管理 → 新建标签」能逐条看到申请人和 AI 理由（不把审核当作黑箱）。
app.post('/api/tags/create', async (req, res) => {
  const me = requireUser(req, res); if (!me) return;
  if (isViewingAsUser(req)) return res.status(403).json({ error: '代看状态下不能替对方提交标签' });
  const b = req.body || {};
  const raw = String(b.name == null ? '' : b.name).replace(/\s+/g, ' ').trim();
  const reason = String(b.reason == null ? '' : b.reason).replace(/[<>"'`\\\r\n\t]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
  const name = (sanitizeKeywords([raw])[0] || '');
  if (name.length < 2 || name.length > 12 || !/[\u4e00-\u9fa5A-Za-z0-9]/.test(name) || /https?:\/\/|@|\d{6,}/i.test(name)) {
    return res.status(400).json({ error: '标签名要 2-12 个字，用能概括题材的词，不要链接、账号或一长串数字' });
  }
  if (watchHitsOf(name).length) return res.status(400).json({ error: '这个词涉及重点复核范围，不能建为公开标签' });
  const key = tagNormKey(name);
  if (!key) return res.status(400).json({ error: '标签名无效' });
  const hit = canonTag(name);
  if (hit && hit.legal) {
    return res.status(400).json({ error: `已有标签「${hit.name}」，直接关注它就行`, exists: true, key: tagNormKey(hit.name) });
  }
  if (tagMeta.hidden[key]) return res.status(400).json({ error: '这个名字曾被下架，不能再用' });
  if (tagPending[key]) return res.status(400).json({ error: '这个词已经在待审新词队列里了，等站长处理就好' });
  if (tagIsApproved(key) || tagAggregate({ all: true }).some(t => t.key === key)) {
    return res.status(400).json({ error: '这个标签已经存在了', exists: true, key });
  }
  if (!rateLimit('tagcreate:uid:' + me.id, 10, 86400000) || !rateLimit('tagcreate:ip:' + clientIp(req), 40, 86400000)) {
    return res.status(429).json({ error: '今天提交的新标签有点多，明天再来试试' });
  }
  const now = Date.now();
  let rec = tagCreated.items.find(x => x && x.key === key);
  if (rec && rec.status === 'approved') return res.status(400).json({ error: '这个标签已经建好了', exists: true, key });
  if (rec) {
    rec.times = (Number(rec.times) || 1) + 1;
    rec.at = now; rec.name = name; rec.reason = reason;
    rec.uid = String(me.id); rec.applicant = me.nickname || me.username || '';
    rec.status = 'pending';
    rec.review = { decision: 'pending', by: 'rule', reason: '重新提交，AI 审核中…', at: now };
  } else {
    rec = {
      key, name, reason, uid: String(me.id), applicant: me.nickname || me.username || '',
      at: now, times: 1, status: 'pending',
      review: { decision: 'pending', by: 'rule', reason: 'AI 审核中…', at: now }
    };
    tagCreated.items.unshift(rec);
  }
  saveTagCreated();

  const review = await aiReviewTag(name, reason);
  rec.review = review;
  rec.reviewedAt = review.at;
  if (review.decision === 'pass') {
    tagMeta.approved[key] = { name, at: Date.now(), by: 'ai', from: 'created' };
    saveTagMeta();
    rec.status = 'approved';
  } else {
    rec.status = review.decision === 'reject' ? 'rejected' : 'pending';
  }
  saveTagCreated();
  const agg = tagAggregate().find(t => t.key === key);
  res.json({
    ok: true, key, name, status: rec.status, count: agg ? agg.count : 0,
    decision: review.decision, reviewReason: review.reason
  });
});

app.get('/api/authors/:name', (req, res) => {
  // 参数兼容两套：新链接传账号 id，老链接传账号名——userByRef 先 id 后名字
  const refUser = userByRef(req.params.name);
  const name = refUser ? refUser.username : req.params.name;
  const user = currentUser(req);
  // 作者自主下架（hidden）的作品不进任何公开列表，但本人打开自己的主页时要带出来：
  // 主页卡片上挂着「上架」按钮，这是被下架作品唯一能找回的入口（下架作品不进首页/搜索，别处点不到）。
  // 访客视角完全不受影响——user 不是作者本人时 ownHidden 恒为空。
  const authorWorks = worksOfAuthorName(name);
  const ownHidden = user ? authorWorks.filter(w => w.hidden && w.userId === user.id) : [];
  // 2026-12-25 站长：作者本人在「我的作品」里要能看到自己的待审件（卡片挂「待审核」，点开弹站长微信）。
  // 只并入本人视角，公开列表 / 搜索 / 榜单 / 详情页仍走 isVisible 一律不可见；
  // 只打 reviewStatus 标记，不下发 aiReview.note（重点复核词命中原因不回给作者）。
  const ownPending = (user && refUser && user.id === refUser.id)
    ? authorWorks.filter(w => !w.deleted && (w.status || 'approved') === 'pending')
    : [];
  // 2026-12-14 英文面：公开作者页只列英文作品；本人视角的下架件（ownHidden）与待审件（ownPending）照旧保留
  const beforeBlock = authorWorks.filter(w => isVisible(w) && !listExcluded(w.id) && (!isEnNow() || isEnWork(w))).concat(ownHidden, ownPending);
  const all = filterBlocked(beforeBlock, user);
  const list = all.slice()
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    .map(w => {
      const p = publicWork(w, user);
      if (ownPending.includes(w)) p.reviewStatus = 'pending';
      return p;
    });
  // 勋章挂在账号 userId 上：取该作者任一有主作品的 userId（同一作者作品必然同一账号）
  const acct = refUser || users.find(x => x.username === name);
  const uid = (acct && acct.id) || (all.find(w => w.userId) || {}).userId || '';
  // 主页作品隐藏（2026-11-14）：作者把主页上的作品区收起来了。
  // 本人的主页必须照旧拿到全部作品——那里是下架作品唯一能「重新上架」的入口，开关不能把自己关在外面。
  const isOwnerView = !!(user && uid && user.id === uid);
  const hideWorks = !isOwnerView && !!(acct && acct.hideWorks === true);
  // 主页空着的第三种原因：这位访客自己把作者的作品全屏蔽了（作品级「不看」或拉黑作者）。
  // 不能把这种情况写成「还没有作品」——作者明明有，只是被你看不见了；前端据此给「点此取消」。
  const myBlocked = blockedIds(user);
  const myBlockedAuthors = blockedAuthorSet(user);
  const blockedAll = !isOwnerView && !hideWorks && !!user && beforeBlock.length > 0 &&
    all.length === 0 && beforeBlock.every(w => myBlocked.has(w.id) || myBlockedAuthors.has(name));
  const badgeRec = uid ? (badgeData.users[uid] || {}) : {};
  const badges = BADGE_DEFS.filter(d => badgeRec[d.key])
    .map(d => ({ key: d.key, name: d.name, icon: d.icon, t: d.t }));
  // 常写分类：按作品出现次数取前 4
  const catCount = {};
  all.forEach(w => catsOf(w).forEach(c => { catCount[c] = (catCount[c] || 0) + 1; }));
  const cats = Object.entries(catCount).sort((a, b) => b[1] - a[1]).slice(0, 4)
    .map(([c, n]) => ({ name: c, n }));
  // 入驻时间 = 最早一件可见作品的上架时间（没有创建时间的旧数据跳过）
  const times = all.map(w => w.createdAt && Date.parse(w.createdAt)).filter(Boolean);
  const since = times.length ? Math.min(...times) : null;
  // 访客合计是「各作品访客相加」，同一访客看过多件会重复计入——文案上写「人次口径」的访客
  res.json({
    name,
    uid,   // 前端「是不是我自己的主页」按 id 判断（链接已经不认账号名了）
    slug: slugOf(acct),   // 作者现用个性地址（空 = 还在用 /u/<账号id>）；前端据它在 SPA 站内跳转后把地址栏矫正成 canonical
    // 关注关系（2026-11-15）：粉丝数公开；following / isMe 只对登录访客有意义，
    // isMe 由前端用来决定「显示关注按钮」还是「显示编辑主页」
    followers: uid ? followerCount(uid) : 0,
    following: !!(user && uid && isFollowing(user.id, uid)),
    isMe: !!(user && uid && user.id === uid),
    displayName: displayNameOf(name),
    tags: userTagsOf(name),
    cert: certOfUser(name),   // 企业认证（null = 未认证）：作者主页胶囊悬停时显示主体与时间
    avatar: avatarUrlOf(acct),
    since,
    // 作者留下的外部主页（GitHub / 知乎 / …）：公开信息，访客与本人看到的一致
    links: profileLinksOf(acct),
    // 个人介绍（作者主页档案区）：作者自己填的纯文本，没填是空串
    bio: bioOf(acct),
    // 主页星空皮肤：作者自己挑的动效，访客看到的是同一个（没挑过 = 默认流星）
    skin: heroSkinOf(acct),
    total: list.length,
    totalLikes: list.reduce((s, w) => s + w.likes, 0),
    totalFavs: list.reduce((s, w) => s + (w.favs || 0), 0),
    totalUv: all.reduce((s, w) => s + (workPvUv(w.id, 36500).uv || 0), 0),
    totalTips: all.reduce((s, w) => s + tipTippersOf(w.id), 0),
    totalComments: all.reduce((s, w) => s + (commentStats().scoreable[w.id] || 0), 0),
    openCount: all.filter(w => w.openSource === true).length,
    badges,
    // 星梦期刊前三荣誉（定稿期）：作者主页名字后逐期列出；进行中的期不贴
    journalRanks: authorJournalRanks(uid),
    cats,
    // true = 这位作者把主页作品收起来了（本人视角恒为 false），前端据此换成一句说明而不是空作品区
    hideWorks,
    // true = 访客自己屏蔽了这位作者的全部可见作品（作品级「不看」或拉黑作者），主页才会一件不剩
    blockedAll,
    works: hideWorks ? [] : list
  });
});

// ---------- 造梦日志（2026-11-27）----------
// 创作者在自己 /u/ 主页写的轻量博客：几段文字 + 几张插图（正文里用 Markdown 图片语法插图）。
// 数据单独放 creator-logs.json——绝不写进 works.json：线上 works 已 425 件、本地副本严重滞后，
// 任何往 works.json 里塞新东西的做法都可能抹掉线上作品。
let creatorLogs = readJSON('creator-logs.json', []);
if (!Array.isArray(creatorLogs)) creatorLogs = [];
function saveCreatorLogs() { writeJSON('creator-logs.json', creatorLogs); }
function creatorLogPublic(l) {
  return {
    id: l.id,
    title: l.title || '',
    body: String(l.body || ''),
    images: Array.isArray(l.images) ? l.images : [],
    createdAt: l.createdAt,
    updatedAt: l.updatedAt || l.createdAt
  };
}
// 每位作者 100 篇足够（轻量博客，不是长论坛）；正文 8000 字、标题 60 字，插图最多 4 张
const CREATOR_LOG_MAX = 100;
const CREATOR_LOG_BODY_MAX = 8000;
const CREATOR_LOG_TITLE_MAX = 60;
// 正文里的插图语法 ![…](/uploads/x.jpg)：抽出 URL 走与酒馆图文帖同一套白名单（真实存在 + 数量封顶）。
// 存 images 数组只做校验留存，渲染以正文为准——这样作者能控制图出现在哪一段后面。
function creatorLogImagesOf(body) {
  const urls = [];
  const re = /!\[[^\]]*\]\(([^)]+)\)/g;
  let m;
  while ((m = re.exec(String(body || ''))) !== null) urls.push(m[1].trim());
  return normalizeBarImages(urls);
}
function creatorLogClean(d) {
  const title = String(d.title || '').trim().slice(0, CREATOR_LOG_TITLE_MAX);
  const body = String(d.body || '').trim();
  if (!body) return { error: '正文不能为空' };
  if (body.length > CREATOR_LOG_BODY_MAX) return { error: '正文太长了，最多 ' + CREATOR_LOG_BODY_MAX + ' 字' };
  const images = creatorLogImagesOf(body);
  return { title, body, images };
}

// 公开读：作者主页日志区。认 账号id / 个性地址 / 老账号名（与 /api/authors/:name 同口径）。
// 无主作者（没注册的老作者页）没有账号，自然没有日志，直接回空列表。
app.get('/api/authors/:ref/logs', (req, res) => {
  const refUser = userByRef(req.params.ref);
  if (!refUser) return res.json({ items: [] });
  const items = creatorLogs.filter(l => l.uid === refUser.id)
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    .map(creatorLogPublic);
  res.json({ items });
});

// 作者公开发布过的帖子 / 想法（2026-12-09）：个人主页「帖子」tab 用，访客也看得到。
// 只认账号 id / 个性地址 / 老账号名（与 /api/authors/:name 同源）；发帖要求登录，
// 所以没有账号的老作者不会有帖子，找不到账号直接回空。隐藏的帖子不进公开列表。
// 行结构与 /api/me/fav-posts 一致（{kind, at, item}），前端直接复用收藏帖子的行卡。
app.get('/api/authors/:ref/posts', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const refUser = userByRef(req.params.ref);
  if (!refUser) return res.json({ total: 0, items: [] });
  const user = currentUser(req);
  const rows = [];
  barPosts.forEach(p => {
    if (p.hidden) return;
    // userId 是主口径；老数据没存 userId 时才回落到账号名，避免同名误认
    if (p.userId !== refUser.id && (p.userId || p.author !== refUser.username)) return;
    rows.push({ kind: 'chat', at: p.createdAt, item: publicBarPost(p, req, user) });
  });
  ideas.forEach(i => {
    if (i.hidden) return;
    if (i.userId !== refUser.id && (i.userId || i.author !== refUser.username)) return;
    rows.push({ kind: 'idea', at: i.createdAt, item: publicIdea(i, req, user) });
  });
  rows.sort((a, b) => new Date(b.at) - new Date(a.at));
  res.json({ total: rows.length, items: rows });
});

// 写 / 改 / 删一律本人。删日志只删记录不删图：插图走 /api/uploads/intro 上传，
// 同一张图可能同时被作品简介引用，站内没有引用计数，删文件会把别处的图弄挂（孤儿文件量很小，不管）。
app.post('/api/creator-logs', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!rateLimit('clog:' + user.id, 10, 3600e3)) return res.status(429).json({ error: '写得太快了，等一会儿再发' });
  const mine = creatorLogs.filter(l => l.uid === user.id);
  if (mine.length >= CREATOR_LOG_MAX) return res.status(400).json({ error: '日志篇数已满（' + CREATOR_LOG_MAX + ' 篇），先整理一下旧文' });
  const c = creatorLogClean(req.body || {});
  if (c.error) return res.status(400).json({ error: c.error });
  const now = new Date().toISOString();
  const log = { id: 'cl' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), uid: user.id, ...c, createdAt: now, updatedAt: now };
  creatorLogs.push(log);
  saveCreatorLogs();
  res.json({ ok: true, item: creatorLogPublic(log) });
});

app.put('/api/creator-logs/:id', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const log = creatorLogs.find(l => l.id === req.params.id && l.uid === user.id);
  if (!log) return res.status(404).json({ error: '日志不存在' });
  const c = creatorLogClean(req.body || {});
  if (c.error) return res.status(400).json({ error: c.error });
  log.title = c.title; log.body = c.body; log.images = c.images; log.updatedAt = new Date().toISOString();
  saveCreatorLogs();
  res.json({ ok: true, item: creatorLogPublic(log) });
});

app.delete('/api/creator-logs/:id', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const i = creatorLogs.findIndex(l => l.id === req.params.id && l.uid === user.id);
  if (i === -1) return res.status(404).json({ error: '日志不存在' });
  creatorLogs.splice(i, 1);
  saveCreatorLogs();
  res.json({ ok: true });
});

// 作品详情（浏览量 +1；作者/管理员可用 ?nopv=1 跳过计数，比如自己生成分享卡片时）
// ---------- 作品兑换码 ----------
// 结构：{ '<workId>': { codes: [{ code, status:'available'|'taken', takenAt, takenBy }], claimed: { 'u:<uid>'/'ip:<ip>': '<code>' } } }
// 作者发布一批兑换码，访客领取：每个 IP（登录则每个账号）对同一作品只能领一个
let codeStore = readJSON('codes.json', {});
let codeSaveTimer = null;
function saveCodesSoon() {
  if (codeSaveTimer) return;
  codeSaveTimer = setTimeout(() => {
    codeSaveTimer = null;
    writeJSON('codes.json', codeStore);
  }, 500);
}
function codesOf(workId) { return (codeStore[workId] && codeStore[workId].codes) || []; }
function claimKeyOf(req, user) { return user && user.id ? 'u:' + user.id : 'ip:' + clientIp(req); }
function canManageCodes(w, user, req) { return !!user && ((w.userId && w.userId === user.id) || isAdmin(req)); }

// 作者查看自己作品的兑换码列表
app.get('/api/works/:id/codes', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const w = works.find(x => x.id === req.params.id);
  if (!w) return res.status(404).json({ error: '作品不存在' });
  if (!canManageCodes(w, user, req)) return res.status(403).json({ error: '只能管理自己作品的兑换码' });
  res.json({ codes: codesOf(w.id) });
});

// 作者批量添加兑换码（支持换行/逗号/分号分隔，去重，单作品上限 200）
app.post('/api/works/:id/codes', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const w = works.find(x => x.id === req.params.id);
  if (!w) return res.status(404).json({ error: '作品不存在' });
  if (!canManageCodes(w, user, req)) return res.status(403).json({ error: '只能管理自己作品的兑换码' });
  const raw = String((req.body || {}).codes || '');
  const tokens = raw.split(/[\s,，;；]+/).map(s => s.trim()).filter(Boolean);
  if (!tokens.length) return res.status(400).json({ error: '请输入兑换码，多个用换行或逗号隔开' });
  const rec = codeStore[w.id] || (codeStore[w.id] = { codes: [], claimed: {} });
  const exist = new Set(rec.codes.map(c => c.code));
  let added = 0, dup = 0;
  for (const t of tokens) {
    if (rec.codes.length >= 200) return res.status(400).json({ error: '每个作品最多 200 个兑换码' });
    if (t.length > 60) return res.status(400).json({ error: '单个兑换码最长 60 字符' });
    if (exist.has(t)) { dup += 1; continue; }
    exist.add(t);
    rec.codes.push({ code: t, status: 'available', takenAt: null, takenBy: '' });
    added += 1;
  }
  if (added) saveCodesSoon();
  res.json({ ok: true, added, dup, total: rec.codes.length });
});

// 作者删除未被领取的兑换码
app.post('/api/works/:id/codes/delete', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const w = works.find(x => x.id === req.params.id);
  if (!w) return res.status(404).json({ error: '作品不存在' });
  if (!canManageCodes(w, user, req)) return res.status(403).json({ error: '只能管理自己作品的兑换码' });
  const code = String((req.body || {}).code || '').trim();
  const rec = codeStore[w.id];
  if (!rec) return res.status(404).json({ error: '没有兑换码' });
  const target = rec.codes.find(c => c.code === code);
  if (!target) return res.status(404).json({ error: '兑换码不存在' });
  if (target.status === 'taken') return res.status(400).json({ error: '已被领取的码不能删除' });
  rec.codes = rec.codes.filter(c => c.code !== code);
  saveCodesSoon();
  res.json({ ok: true, total: rec.codes.length });
});

// 访客领取兑换码：登录按账号、匿名按 IP，同一作品只能领一个；重复请求原样返回已领的码
app.post('/api/works/:id/redeem', (req, res) => {
  if (!rateLimit('redeem:' + clientIp(req), 12, 3600000)) {
    return res.status(429).json({ error: '操作太频繁，请稍后再试' });
  }
  const w = works.find(x => x.id === req.params.id);
  if (!w || !isVisible(w)) return res.status(404).json({ error: '作品不存在或未通过审核' });
  const user = currentUser(req);
  const rec = codeStore[w.id];
  const key = claimKeyOf(req, user);
  if (rec && rec.claimed && rec.claimed[key]) {
    return res.json({ ok: true, code: rec.claimed[key], again: true });
  }
  if (!rec || !rec.codes) return res.status(400).json({ error: '这个作品还没有兑换码' });
  const avail = rec.codes.filter(c => c.status === 'available');
  if (!avail.length) return res.status(400).json({ error: '兑换码已被领完，等作者补充吧' });
  // 随机发一个，防排序猜测
  const pick = avail[Math.floor(Math.random() * avail.length)];
  pick.status = 'taken';
  pick.takenAt = new Date().toISOString();
  pick.takenBy = key;
  rec.claimed[key] = pick.code;
  saveCodesSoon();
  res.json({ ok: true, code: pick.code, left: avail.length - 1 });
});

// 站点公开统计：页脚展示今日/累计 PV·UV（只出聚合数字，无明细）
// 公开站点统计（页脚 /api/site-stats 与独立页 /data 共用同一份口径，2026-12-28 抽出）
function publicSiteStats() {
  // 公开口径只给一个体面聚合数：造梦者 = 注册账号总数（只涨不跌）。
  const out = visitStats();
  out.creators = users.length;
  // 2026-11-19 曾试加「作品累计」「近 7 天回头率」，当天站长拍板都撤掉：
  // 作品数发现页/专栏到处都有，页脚重复没增量；回头率口径是「活跃里注册早于当天的占比」，
  // 新注册少时天然偏高，读者会误读成「N% 的人回头又来看站」。明细只留后台 reg-stats。
  // 2026-12-28：公开「站点数据」页（/data）用——补最近 30 天逐日访问 + 逐日新增创作者。
  // 注册口径与后台注册统计一致：非企业账号（cert.subject 不计），含 wx 开头的微信辅助号。
  const isEntAcct = u => !!(u && u.cert && String(u.cert.subject || '').trim());
  const regByDay = {};
  let regTotal = 0;
  users.forEach(u => {
    if (isEntAcct(u)) return;
    regTotal += 1;
    if (!u.createdAt) return;
    const t = new Date(u.createdAt);
    if (!Number.isFinite(t.getTime())) return;
    const k = dateKey(t);
    regByDay[k] = (regByDay[k] || 0) + 1;
  });
  out.regTotal = regTotal;
  out.daily = visitDaily30().map(x => ({
    d: x.d, pv: x.pv, uv: x.uv, mpv: x.mpv, muv: x.muv, uvAll: x.uvAll, regs: regByDay[x.d] || 0
  }));
  return out;
}
app.get('/api/site-stats', (req, res) => {
  res.json(publicSiteStats());
});

// 定时发布：未来 14 天每天「待发作品数」（2026-12-07 发布前弹窗用）。
// 只数真正会公开上线的定时作品：到点前 + 已过审 + live + 没被下架；
// 统计口径按作者指定的上架日期（dateKey 本地日），和日期盘上的格子一一对应。
// 只回一个日期→数量的 map，不泄露任何作品标题/作者，纯数字不敏感，无需登录。
app.get('/api/scheduled-counts', (req, res) => {
  const counts = {};
  const now = Date.now();
  const until = now + 14 * 86400e3;
  for (const w of works) {
    if (!isScheduledPending(w)) continue;
    const ms = Date.parse(w.publishAt);
    if (!Number.isFinite(ms) || ms < now || ms > until) continue;
    if (w.hidden || (w.status || 'approved') !== 'approved' || stageOf(w) !== 'live') continue;
    const k = dateKey(new Date(ms));
    counts[k] = (counts[k] || 0) + 1;
  }
  res.json({ ok: true, counts });
});

// 2026-12-17：作品详情 JSON 的构建抽成函数 —— /api/works/:id 与 /w/:id 的 SSR 直出共用同一份口径。
// 直出后前端 app.js 一到就能画正式详情，不用再发一次详情接口（慢网下「等接口+6 连接排队」就是
// 详情页长时间停在爬虫版 SSR 稿上的主因）。不含 ?edit=1 的站长编辑回填与作者本人的链接体检，
// 那两项只由接口路由按请求参数/身份追加。
function workDetailPayload(w, req, user) {
  const vid = user ? 'u:' + user.id : 'ip:' + ipKeyOf(req);
  const mineVote = comments.find(c => c.workId === w.id && c.vote && c.vid === vid);
  // 2026-12-14 英文面：标题/简介/卡片摘要切到英文字段，introHtml 也用 introEn 渲染；
  // 中文面 isEnReq=false 时 enDisplayOf 原样返回，一行不改。
  const enDetail = isEnReq(req) && String(w.introEn || '').trim();
  const out = enDetail
    ? { ...enDisplayOf(publicWork(w, user)), introHtml: md.render(w.introEn), myVote: mineVote ? mineVote.vote : null }
    : { ...publicWork(w, user), introHtml: md.render(w.prompt || ''), myVote: mineVote ? mineVote.vote : null };
  // 详情统计行的「人数」（2026-11-30）：原来只显示 w.views 一个数字，看不出是多少人反复打开。
  // 这里下发累计去重访客数，与 w.views（累计打开次数）配成「X 人看过 · Y 次浏览」。
  // 只给详情接口：列表 500 张卡不背这个字段；uv 口径与榜单「访问人数」同源（账号/本机/设备去重）。
  out.viewsUv = workPvUv(w.id, 36500).uv;
  // 站长视角「曝光 / 点开」数据条（2026-12-30）：只对站长看别人的作品下发（adminEdit 由 publicWork 带出）。
  // 口径：work-surface-stats 全部在册日期 × 全部位置（含推广位）的曝光 / 点击；pv 是次数，
  // uv 按访客键跨天、跨位置去重 = 人数；作者本人看自己的作品在上报时就挡掉了，不计入。
  // 位置账 2026-12-10 才开始记、只留 90 天，「自哪天起」随数据下发、前端原样标出，别让人误读成上线以来。
  // wanderUv 是「随便逛逛」信息流那本更早的账（按人去重、只增不减），只作参考，不与位置账相加。
  if (out.adminEdit) {
    const expoDays = Object.keys(workSurfaceStats).sort();
    const expoSum = workSurfaceSum(w.id, expoDays, '');
    const wanderRec = expoData.works[w.id];
    out.adminExpo = {
      since: expoDays[0] || '',
      impPv: expoSum.impPv, impUv: expoSum.impUv.size,
      clkPv: expoSum.clkPv, clkUv: expoSum.clkUv.size,
      wanderUv: wanderRec && Array.isArray(wanderRec.s) ? wanderRec.s.length : 0
    };
  }
  // 详情页体验指标（2026-12-12）：只给单件详情下发，列表不背这些字段。
  // visit/download 是按钮点击次数，scan 是短链真实扫码，scan_intent 是查看/保存小程序码；
  // 产品主页跳出只认 /out 网关 k=site 的真实跳转，和「访问按钮点过」是两本账。
  const detailActions = workActionStats(w.id);
  out.actionStats = {
    visit: detailActions.visit || 0,
    download: detailActions.download || 0,
    scan: detailActions.scan || 0,
    scanIntent: detailActions.scan_intent || 0
  };
  out.siteOutClicks = outClickKindTotals()[w.id + '\u0000site'] || 0;
  // 按入口的真实跳出次数（2026-12-12 站长口径）：前端只按「页面上真实出现的按钮」逐个列数，
  // 右边没有的入口不会出现在数据行里——一颗按钮只给一个数，不再出现「访问 14 次 + 跳转 1 次」这种读不明白的组合。
  out.outClicksByKind = outClickKindsOfWork(w.id);
  // 2026-12-14 站长：入口项显示「多少人打开」——按访客去重的跳出人数，与上面的次数配成「X 人 Y 次」。
  out.outClickUvByKind = outClickUvKindsOfWork(w.id);
  // 分享引流：作者分享这件作品后带来的有效访问，未认领作品没有作者账本，按 0 处理。
  out.shareVisits = w.userId ? ((((shareData.users[w.userId] || {}).works || {})[w.id]) || 0) : 0;
  // 关注作者（2026-11-15）：详情页作者名后面那颗按钮要的两个数。
  // 只在详情接口下发，列表接口不带——500 张卡每人多两个字段，为了一颗按钮不值得。
  out.authorFollowers = w.userId ? followerCount(w.userId) : 0;
  out.authorFollowing = !!(user && w.userId && isFollowing(user.id, w.userId));
  // 作者名片卡（2026-11-18，仿 php中文网档案块）：头像 + 作者维度四格统计。
  // 同样只在详情接口下发；统计是「该作者全部已上架（未下架）作品」的聚合，每次现算——
  // 量级 = 该作者作品数的一次线性扫描，详情页单条请求可承受，列表绝不能带。
  const authorCardUser = w.userId ? users.find(u => u.id === w.userId) : null;
  out.authorAvatar = avatarUrlOf(authorCardUser);
  const authorWorksList = w.userId
    ? works.filter(x => x.userId === w.userId && isPublished(x) && !x.hidden)
    : [];
  out.authorWorks = authorWorksList.length;
  out.authorLikes = authorWorksList.reduce((s, x) => s + (x.likes || 0), 0);
  out.authorFavs = authorWorksList.reduce((s, x) => s + (x.favs || 0), 0);
  // 相关作品：详情弹窗底部的站内导流（关键词重合 + 协同过滤混排，算法见 relatedWorksOf）。
  // 展示用小卡 3 件刚好收尾：4 件会把末条顶成半截、还得在弹窗里再滚一次。
  out.related = relatedWorksOf(w, user, 3);
  // 作者的其他作品（2026-11-27）：独立模块排在相关作品前面，帮创作者导流。
  // 相关位不再兜底同作者件，两个模块不会重复出同一件；匿名作品服务端直接返回空数组。
  out.moreByAuthor = sameAuthorWorksOf(w, user, 3);
  // 相关需求（2026-12-29）：与 SSR 完整详情页共用 useLinksForWork，只下发已公开作品命中的正式需求页。
  // 列表接口不带；没有命中（或需求页还没达到 minWorks）时返回空数组，前端整块隐藏。
  out.uses = (stageOf(w) === 'live' && !w.hidden) ? useLinksForWork(w) : [];
  // 所属专题（2026-12-30 小程序详情页「专题 / 需求」两个维度入口）：与专题页同一份归属口径（topicLinksOfWork），
  // 只回 slug + 标题；没归属任何专题回空数组，端上整块隐藏。
  out.topics = (stageOf(w) === 'live' && !w.hidden) ? topicLinksOfWork(w) : [];
  // AI 一句话点评（2026-11-26）：有缓存才下发；作者关掉的一律不给（前端据此整块不渲染）。
  // 只放详情接口，列表 500 张卡不背这个字段。
  out.aiTake = (!w.aiTakeOff && w.aiTake && w.aiTake.text) ? { text: w.aiTake.text } : null;
  out.aiTakeOff = w.aiTakeOff === true;
  // 历史战绩（2026-12-29）：总榜前 10 / 近30日榜前 5 / 近7日榜前 3 / 日榜冠军 / 高光榜前 10，达标才给、带达成日期。
  // 只在详情下发（列表卡片不背）；由每日榜单快照现算，见 rankHonorsOf。
  out.honors = rankHonorsOf(w);
  // 站长视角卡「点亮一天」（2026-12-23）：只给站长详情下发这件作品当前的「梦友推荐」状态
  // （null = 未点亮；{ status, comp, endsAt, queuePos }：comp 区分站长代投 / 作者自己投放，endsAt 给按钮算剩余小时）。
  if (user && isSiteOwner(user)) out.adminSpotlight = spotlightStateOfWork(w.id);
  return out;
}

app.get('/api/works/:id', (req, res) => {
  // 2026-12-10：/api/works/<key> 同时认作品 id 与固定链接 slug——前端地址栏用 /w/<slug>，
  // 落地的 SPA 要能按同一串 key 取到数据，否则设了好看链接反而打不开。
  const wkey = String(req.params.id || '');
  const w = works.find(x => x.id === wkey) || (workBySlug(wkey) || {}).work || null;
  const user = currentUser(req);
  // 后台口令（admin cookie）与前台站长账号等价：都能看未过审 / 已下架的作品，
  // 站长账号没有后台 cookie 时也要能进来编辑（站长在前台用的就是自己的登录账号）
  const adminView = isAdmin(req) || isSiteOwner(user);
  // 预告 / 平台上架审核中的作品也允许打开详情（只是 CTA 和链接行为不同），
  // 站内待审（pending）与被下架（rejected）只有管理员 / 站长能看
  if (!w || (!isPublished(w) && !adminView)) return res.status(404).json({ error: '作品不存在或未通过审核' });
  // 作者自主下架的作品：只有作者本人和管理员 / 站长能打开详情，其他人一律 404
  const isOwner = !!(user && w.userId && user.id === w.userId);
  if (w.hidden && !adminView && !isOwner) return res.status(404).json({ error: '作品不存在或未通过审核' });
  // 2026-12-16 enOnly：仅英文站展示的作品，中文面接口按 id 直拉也 404（英文面带 x-zm-lang: en 或 /en 前缀）
  if (w.enOnly && !isEnReq(req) && !adminView && !isOwner) return res.status(404).json({ error: '作品不存在或未通过审核' });
  // 定时发布：到点前只有作者本人 / 管理员能预览详情，别人拿到链接也先 404（避免提前流出）
  if (isScheduledPending(w) && !adminView && !isOwner) return res.status(404).json({ error: '这件作品还没到发布时间' });
  // 闭源/未标注的作品同样对外可访问（2026-11-04 起可见性不再按开源卡，开源只是徽章+筛选）
  // 这里只取数据、不再计浏览：浏览改由 POST /api/track 那条带过滤的门统一 +1，
  // 否则接口多调一次（预取、重试、脚本）就等于多一个人打开。
  // 详情才渲染简介 HTML（列表页不带，省流量）；渲染器只输出白名单标签，用户 HTML 全部转义
  // myVote：当前身份在这件作品上投过的三选一反馈，前端用来高亮已选项
  const out = workDetailPayload(w, req, user);
  // 站长编辑回填：灯火解锁的作品在普通详情里 link / 二维码是空的，直接拿去回填会把它们存丢。
  // 只有「站长 + ?edit=1」这一条路径下发未锁定值，普通浏览（含站长本人看详情）仍按解锁状态走。
  if (out.adminEdit && req.query.edit === '1') {
    out.link = w.link || '';
    out.site = w.site || '';
    out.miniLink = w.miniLink || '';
    out.qrcode = w.qrcode || '';
    if (w.links && Object.keys(w.links).length) out.links = w.links; else delete out.links;
    out.lampLocked = false;
    // 站长编辑入口：认领暗号明文只在这条「站长 + ?edit=1」路径下发，给站长核对 / 转发给作者。
    // 普通浏览（含站长本人看别人的作品）仍然只有 claimCodeOn，明文永不下发。
    // 保存时编辑器不带这个键回去，服务端「不传就不碰」的口径保证不会被前端抹掉。
    out.claimCodePlain = w.claimCode || '';
    out.claimBonusPlain = claimBonusOf(w);
  }
  // 链接体检提醒（2026-12-17）：只给作者本人看（站长看别人作品不给，后台报告里本就有）。
  // 不落 works.json，每次现读最新一份巡检报告；作者改掉链接后旧 URL 不再命中、自动消失。
  // 公开面（访客可见）暂不做，等连续两轮巡检都判 404 再说。
  if (isOwner) {
    const lw = linkHealthForWork(w);
    if (lw) out.linkHealth = lw;
  }
  res.json(out);
});

// ---------- AI 一句话点评（2026-11-26） ----------
// 为什么做：详情页只有作者自述，缺一个「外部视角」的钩子。不评分，只点出最惊艳的一点。
// 为什么懒生成：存量作品几百件，发布时统一预生成既拖慢发布、又要一次性烧掉一长串调用；
// 改成访客第一次打开详情时生成一次、写回 works.json（w.aiTake），之后所有访客读缓存。
// 作者可关（w.aiTakeOff），但内容不可改——能改就变成自我宣传，失去「第三方」的意义。
const AI_TAKE_TIMEOUT = 12000;
const AI_TAKE_MIN_LEN = 8;          // 太短视为模型没话说，不落库
const AI_TAKE_FAIL_COOLDOWN = 10 * 60e3;
const aiTakeBusy = new Map();       // workId -> Promise（并发去重：同一件同时只跑一次）
const aiTakeFailAt = new Map();     // workId -> 失败时间（冷却期内不重试，免得每次刷新都打模型）

// 喂给模型的素材：只用站里已有的结构化字段 + 简介纯文本，不额外抓网页
function aiTakeMaterial(w) {
  const parts = [
    w.title && '标题：' + w.title,
    w.titleTag && '一句话简介：' + w.titleTag,
    catsOf(w).length && '分类：' + catsOf(w).join('、'),
    typesOf(w).length && '形态：' + typesOf(w).join('、'),
    keyWordsOf(w).length && '关键词：' + keyWordsOf(w).join('、'),
    w.positioning && '定位：' + w.positioning,
    w.problem && '解决的问题：' + w.problem,
    w.audience && '适合谁：' + w.audience,
    w.diff && '和同类比：' + w.diff,
    w.prompt && '介绍：' + md.plain(String(w.prompt)).replace(/\s+/g, ' ')
  ].filter(Boolean);
  return parts.join('\n').slice(0, 2200);
}

// 返回一句话；没 key / 超时 / 挂了 / 写得太短 → 空串（调用方不落库）
async function aiTakeTextOf(w) {
  if (!ZHIPU_API_KEY) return '';
  const info = aiTakeMaterial(w);
  if (!info) return '';
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), AI_TAKE_TIMEOUT);
  try {
    const r = await fetch('https://open.bigmodel.cn/api/paas/v4/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + ZHIPU_API_KEY },
      signal: ctrl.signal,
      body: JSON.stringify({
        model: ZHIPU_MODEL,
        temperature: 0.6,
        max_tokens: 120,
        messages: [
          {
            role: 'system',
            content: '你是「造梦橱窗」的编辑，给作品写一句外部视角的短评。读下面这件作品的信息，指出它最惊艳、最值得被看到的一点。要求：'
              + '1) 只写一句话，25~45 个汉字，不分段、不加引号、不用 emoji；'
              + '2) 不复述标题，不用「这件作品」「作者」开头，不打分、不排名，也不写「强烈推荐」这类推销语；'
              + '3) 只依据给出的信息，不编造功能、价格、用户量或奖项；'
              + '4) 语气克制、具体，像懂行的朋友在旁边随口说一句。'
              + '只输出这句话本身。'
          },
          { role: 'user', content: info }
        ]
      })
    });
    if (!r.ok) return '';
    const data = await r.json();
    const raw = (((data.choices || [])[0] || {}).message || {}).content || '';
    // 模型偶尔会自己加引号、换行或「点评：」前缀，统一清掉；超长按 80 字收口
    const text = String(raw)
      .replace(/[\r\n]+/g, ' ')
      .replace(/^(点评|短评|一句话点评)\s*[:：]\s*/, '')
      .replace(/^["'“”‘’「」『』]+|["'“”‘’「」『』]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    return text.length >= AI_TAKE_MIN_LEN ? text.slice(0, 80) : '';
  } catch { return ''; } finally { clearTimeout(timer); }
}

// 懒生成：有缓存直接回；没有就现生成一次并落库。
app.post('/api/works/:id/ai-take', async (req, res) => {
  const w = works.find(x => x.id === req.params.id);
  const user = currentUser(req);
  const adminView = isAdmin(req) || isSiteOwner(user);
  if (!w || (!isPublished(w) && !adminView)) return res.status(404).json({ error: '作品不存在' });
  if (w.hidden && !adminView && !(user && w.userId && user.id === w.userId)) return res.status(404).json({ error: '作品不存在' });
  if (w.aiTakeOff) return res.json({ off: true });
  if (w.aiTake && w.aiTake.text) return res.json({ text: w.aiTake.text });
  if (!ZHIPU_API_KEY) return res.status(503).json({ unavailable: true });
  // 失败冷却：模型超时 / 限流时不落库，10 分钟内同一件不再重试，避免每次刷新都打一次模型
  if (Date.now() - (aiTakeFailAt.get(w.id) || 0) < AI_TAKE_FAIL_COOLDOWN)
    return res.status(503).json({ unavailable: true });
  if (!isAdmin(req)) {
    if (!rateLimit('aitake:' + clientIp(req), 20, 3600e3)) return res.status(429).json({ error: '点评生成太频繁了，稍后再看' });
    if (!rateLimit('aitake-all', 150, 3600e3)) return res.status(429).json({ error: '点评生成有点忙，稍后再看' });
  }
  let task = aiTakeBusy.get(w.id);
  if (!task) {
    task = aiTakeTextOf(w)
      .then(text => {
        if (text) {
          w.aiTake = { text, at: new Date().toISOString() };
          saveWorks();
        } else {
          aiTakeFailAt.set(w.id, Date.now());
        }
        return text;
      })
      .finally(() => aiTakeBusy.delete(w.id));
    aiTakeBusy.set(w.id, task);
  }
  const text = await task;
  if (!text) return res.status(503).json({ unavailable: true });
  res.json({ text });
});

// 作者开关：只切「显示 / 隐藏」，不提供编辑入口（理由见上面的注释）
app.post('/api/works/:id/ai-take/off', (req, res) => {
  const w = works.find(x => x.id === req.params.id);
  if (!w) return res.status(404).json({ error: '作品不存在' });
  const user = currentUser(req);
  const isOwner = !!(user && w.userId && user.id === w.userId);
  if (!isOwner && !isSiteOwner(user)) return res.status(403).json({ error: '只有作者本人可以设置' });
  const b = req.body || {};
  const off = typeof b.off === 'boolean' ? b.off : true;
  if (off) w.aiTakeOff = true; else delete w.aiTakeOff;
  saveWorks();
  res.json({ off });
});

// ---------- 小住客解读（2026-11-27，详情页访客侧） ----------
// 起因：roadmap 里「详情页 @bot 总结评论区、分析榜单走势」。作者已经有 AI 点评（上面那块，
// 作者可隐藏、仅自述的外部视角），访客侧一直只能自己翻评论区找结论——这块补的就是访客。
// 小住客读两样东西：这个作品的评论区（大家在聊什么）+ 实时数据（名次/灯火/收藏/浏览 vs 上架时长），
// 用小住客的口吻聊几句。与 ai-take 的三点不同：
//   1) 公开可看（2026-11-27 站长拍板）：它是社区视角的内容，没有作者开关；
//   2) 数据和评论随时在变：不落库 works.json，只做内存缓存，指纹（数据+评论数）变了就重新生成；
//   3) 站里没有榜单历史快照，「走势」先讲不了——所以配套加了每日快照（见下），攒够后小住客自然能讲升/降。
const INSIGHT_MODEL = String(process.env.INSIGHT_MODEL || 'glm-4.5-flash').trim();
const INSIGHT_TIMEOUT = 12000;   // 与 AI 点评同档：本地/弱网 8 秒不够 glm-4.5-flash 写完
const INSIGHT_FAIL_COOLDOWN = 10 * 60e3;
const INSIGHT_CACHE_MAX = 300;
const insightBusy = new Map();      // workId -> Promise（并发去重：同一件同时只跑一次）
const insightFailAt = new Map();    // workId -> 失败时间（冷却期内不重试）
const insightCache = new Map();     // workId -> { fp, text, at }（fp = 数据指纹，变了才重算）

const CMT_KIND_LABEL = { comment: '评论', question: '提问', bug: 'Bug 反馈', sug: '建议' };
// 小住客只能读「公开的」评论：私密楼层（仅作者可见）和它楼内的回复一并跳过，
// 口径与 GET /api/works/:id/comments 对访客的过滤一致—— bot 不能比访客看得更多。
function insightCommentsOf(workId) {
  const all = comments.filter(c => c.workId === workId);
  const privRoots = new Set(all.filter(c => !c.parentId && c.priv).map(c => c.id));
  return all
    .filter(c => !(c.priv || (c.parentId && privRoots.has(c.parentId))))
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    .slice(0, 30);
}

// 名次口径与星梦榜一致：score()（赞/收藏/评论/灯火/浏览的综合分）在可见作品里降序排位。
// 涉币作品不进榜单（与 /api/rank 同口径）→ 返回 null，小住客就不提名次。
function insightRankOf(w) {
  if (w.crypto || listExcluded(w.id)) return null;
  const s = score(w);
  let rank = 1;
  for (const x of works) {
    if (!x || x.id === w.id || !isVisible(x) || x.crypto || listExcluded(x.id)) continue;
    if (score(x) > s) rank++;
  }
  return rank;
}

// ---------- 每日榜单快照：给「走势」攒历史 ----------
// 每天第一轮 tick 落一份当日名次（只留 id/名次/综合分，一天几十 KB）；
// 有了 ≥2 天的快照，insightTrendOf 就能给小住客喂「比昨天升/降了几名」。
// 注意：这份缓存被启动阶段的 rankSnapshotToday 用到，必须声明在它之前（2026-12-20 修 TDZ 报错）
let listExcludeCache = { at: 0, set: new Set() };
let rankSnapshots = readJSON('rank-snapshots.json', { days: {} });
function saveRankSnapshots() { writeJSON('rank-snapshots.json', rankSnapshots); }
// 统一按北京时间取日期（服务器时区不可靠；榜单/周刊都按国内日子走）
function bjDay(d = new Date()) {
  return d.toLocaleDateString('en-CA', { timeZone: 'Asia/Shanghai' });   // en-CA → YYYY-MM-DD
}
// 2026-12-29 历史战绩快照：详情页要展示「这件作品曾在某日拿过 总榜前 10 / 近30日榜前 5 / 近7日榜前 3 / 日榜冠军 / 高光榜前 10」。
// 日榜已有下方 archiveDayStar 归档的 days[day].daily（前 100 名 + championId）；其余榜此前没有历史存档，
// 这里从即日起每天第一轮 tick 顺手记一份前 100 名 id 名单（days[day].boards）。
// 口径逐字对齐 /api/rank?by=hot：总榜 = score×新作加成×更新加成；近30日榜/近7日榜 = 上架 30/7 天内按日均分；
// 同分上架晚的在前；涉币与 listExcluded 不进（与榜单同一份池子）。
const RANK_BOARD_DEPTH = 100;
function rankBoardTop(pool, scoreOf) {
  return pool.map(w => ({ id: w.id, s: scoreOf(w), t: new Date(w.createdAt).getTime() || 0 }))
    .sort((a, b) => b.s - a.s || b.t - a.t)
    .slice(0, RANK_BOARD_DEPTH).map(x => x.id);
}
// 2026-12-29 补高光榜：与 /api/rank?period=peak&by=hot 同口径（最佳 7 天窗口高光分，同分上架晚的在前），
// 只有达到上榜门槛（窗口访客满 PEAK_MIN_UV）的作品才进；走 peakWindowCached 复用滑窗缓存。
function rankPeakBoardOfNow(pool) {
  const peak = [];
  for (const w of pool) {
    if (!w || !isVisible(w) || w.crypto || listExcluded(w.id)) continue;
    const win = peakWindowCached(w, 'hot');
    if (win) peak.push({ id: w.id, s: win.score, t: new Date(w.createdAt).getTime() || 0 });
  }
  peak.sort((a, b) => b.s - a.s || b.t - a.t);
  return peak.slice(0, RANK_BOARD_DEPTH).map(x => x.id);
}
function rankBoardsOfNow() {
  const now = Date.now();
  const pool = works.filter(w => w && isVisible(w) && !w.crypto && !listExcluded(w.id));
  const inWin = (w, daysN) => new Date(w.createdAt).getTime() >= now - daysN * 86400000;
  return {
    all: rankBoardTop(pool, w => score(w) * newBoostFactor(w) * updateBoostFactor(w)),
    month: rankBoardTop(pool.filter(w => inWin(w, 30)), monthDailyOf),
    week: rankBoardTop(pool.filter(w => inWin(w, 7)), weekDailyOf),
    peak: rankPeakBoardOfNow(pool)
  };
}
function rankSnapshotToday() {
  const day = bjDay();
  const cur = rankSnapshots.days[day];
  if (cur) {
    // 老快照（战绩快照上线前落的当天记录）只补 boards，原 list 不动
    if (!cur.boards) {
      try { cur.boards = rankBoardsOfNow(); saveRankSnapshots(); } catch (e) { console.warn('[rank-snapshot] 战绩榜补录失败:', e.message); }
    } else if (!Array.isArray(cur.boards.peak)) {
      // 2026-12-29 当天快照先于「高光榜战绩」上线：boards 已有但缺 peak，启动时补录一次（补录即落盘）
      try { cur.boards.peak = rankPeakBoardOfNow(works); saveRankSnapshots(); } catch (e) { console.warn('[rank-snapshot] 高光榜战绩补录失败:', e.message); }
    }
    return;   // 当天已存过（重启也不落两份）
  }
  const list = works.filter(w => w && isVisible(w) && !w.crypto && !listExcluded(w.id))
    .map(w => ({ id: w.id, s: score(w) }))
    .sort((a, b) => b.s - a.s)
    .slice(0, 400)
    .map((x, i) => ({ id: x.id, r: i + 1, s: Math.round(x.s) }));
  const rec = { at: new Date().toISOString(), list };
  try { rec.boards = rankBoardsOfNow(); } catch (e) { console.warn('[rank-snapshot] 战绩榜快照失败:', e.message); }
  rankSnapshots.days[day] = rec;
  const keys = Object.keys(rankSnapshots.days).sort();
  while (keys.length > 120) delete rankSnapshots.days[keys.shift()];   // 只留 120 天
  saveRankSnapshots();
}

// ---------- 作品历史战绩（2026-12-29）----------
// 达标档位（站长口径）：总榜前 10、近30日榜前 5、近7日榜前 3、日榜冠军；2026-12-29 补高光榜前 10。
// 数据源只有每日快照，不做历史推算：近30日榜/近7日榜/高光榜自 2026-12-29 起才有存档，之前的日子空着；
// 总榜老日子退回 days[].list（当日综合分降序，不含新作/更新加成；老作品与榜单页排序一致）。
const RANK_HONOR_TIERS = { all: 10, month: 5, week: 3, peak: 10 };
let rankHonorCache = { key: '', map: new Map() };
function rankHonorIndex() {
  const days = Object.keys(rankSnapshots.days || {}).sort();
  let nDaily = 0, nBoards = 0, nPeak = 0;
  for (const d of days) {
    const r = rankSnapshots.days[d];
    if (r && r.daily) nDaily++;
    if (r && r.boards) nBoards++;
    if (r && r.boards && Array.isArray(r.boards.peak)) nPeak++;
  }
  // 缓存键：天数 / 最后一天 / 有日榜归档的天数 / 有战绩快照的天数 / 有高光榜快照的天数——任一份新归档落盘都会让它变
  const key = days.length + '|' + (days[days.length - 1] || '') + '|' + nDaily + '|' + nBoards + '|' + nPeak;
  if (rankHonorCache.key === key) return rankHonorCache.map;
  const map = new Map();
  const entry = id => { let e = map.get(id); if (!e) { e = {}; map.set(id, e); } return e; };
  const setBest = (id, board, rank, day) => {
    if (!id || !rank) return;
    const e = entry(id);
    const cur = e[board];
    if (!cur || rank < cur.rank) e[board] = { rank, day };   // 只在更靠前时改写（同名的更早日期保留）
  };
  for (const day of days) {
    const rec = rankSnapshots.days[day];
    if (!rec) continue;
    const b = rec.boards;
    if (b) {
      (Array.isArray(b.all) ? b.all : []).forEach((id, i) => setBest(id, 'all', i + 1, day));
      (Array.isArray(b.month) ? b.month : []).forEach((id, i) => setBest(id, 'month', i + 1, day));
      (Array.isArray(b.week) ? b.week : []).forEach((id, i) => setBest(id, 'week', i + 1, day));
      (Array.isArray(b.peak) ? b.peak : []).forEach((id, i) => setBest(id, 'peak', i + 1, day));
    } else if (Array.isArray(rec.list)) {
      rec.list.forEach((x, i) => { if (x && x.id) setBest(x.id, 'all', i + 1, day); });
    }
    const d = rec.daily;
    if (d && d.championId) {
      const e = entry(d.championId);
      (e.champDays || (e.champDays = [])).push(day);   // 归档按天升序遍历，天然升序
    }
  }
  rankHonorCache = { key, map };
  return map;
}
// 详情页「历史战绩」：只下发达标档位（一条都没达标返回 null，前端整块隐藏）；多次日榜冠军按日期全给。
function rankHonorsOf(w) {
  if (!w || !w.id || w.crypto || listExcluded(w.id)) return null;
  const e = rankHonorIndex().get(w.id);
  if (!e) return null;
  const out = {};
  if (Array.isArray(e.champDays) && e.champDays.length) out.championDays = e.champDays.slice(-20);
  for (const k of ['all', 'month', 'week', 'peak']) {
    const best = e[k];
    if (best && best.rank && best.rank <= RANK_HONOR_TIERS[k]) out[k] = { rank: best.rank, day: best.day };
  }
  return Object.keys(out).length ? out : null;
}
try { rankSnapshotToday(); } catch (e) { console.warn('[rank-snapshot] 启动落盘失败:', e.message); }   // 每次启动同步补一份：当天已有就跳过
// 2026-12-29：高光榜快照要读 likeLog/favLog 等日志（本文件后半段才初始化），启动同步那一次跑不了 peak，
// 模块全部加载完 1.5 秒后再补一次（当天已有 boards 但缺 peak 时只补 peak，其余原样返回）
setTimeout(() => { try { rankSnapshotToday(); } catch (e) { console.warn('[rank-snapshot] 启动补录高光榜失败:', e.message); } }, 1500).unref();
setInterval(() => { try { rankSnapshotToday(); } catch (e) { console.warn('[rank-snapshot] 落盘失败:', e.message); } }, 10 * 60e3).unref();   // 长跑进程跨天兜底

// ---------- 日榜 / 每日之星（2026-12-07）----------
// 为什么要单开日榜：周榜/月榜/总榜粒度太粗，用户没有「今天必须来看一眼」的理由，作者也没有「今天发布」的理由。
// 口径对齐 Product Hunt 的 Product of the Day：候选是**全站所有公开作品**（不限上架日，涉币不进），
// 分数只数这一天的**新增**互动（获赞×2 + 收藏×3 + 评论×3 + 跳转人数×0.1 + 访客×1（超 40 人按 0.4 折算）+ 回访加分），固定按分排名、不洗牌。
// 当天实时榜首 = 「今日领先」；次日 0 点结算归档 = 「昨日之星」，第二天全天展示。
// 「周精选保留随机展示位」是另一套机制：精选是曝光位、不是成绩单；日榜/周榜才承担名次。
// 归档落在 rank-snapshots.json 的 days[day].daily（复用现有每日快照文件，不新增需要单独 scp 的数据文件），
// 次日 0 点由跨天检查结算；当天榜可随时实时看，但冠军以归档那一刻为准。
const DAY_STAR_TOP = 100;
// 2026-12-21 站长：同一件作品连续夺冠 3 天后休赛 7 个自然日，第 8 天起恢复冠军资格。
// 2026-12-22 站长修正：日榜是真实数据，冷却作品照常按真实分数占名次、不剔除；
// 冷却只作用于「昨日之星」冠军评选（及同口径的冠军亚季军/今日领先），不改分数公式、不删历史归档。
const DAY_STAR_COOLDOWN_STREAK = 3;
const DAY_STAR_COOLDOWN_DAYS = 7;
const DAY_STAR_CANDIDATES = '2026-10-30';   // 站点开张日：补档只往前补到这天，别把空日子全扫一遍
// 站长测试出口：这几条是本机/办公网络出口，按真实外部访客口径剔除（同 data/visit-exclude.json 的意图）。
const DAY_STAR_EXCLUDE_UV = new Set(['ip:127.0.0.1', 'ip:124.79.109.239', 'ip:58.247.17.186']);
const dayAggCache = new Map();
function dayShift(day, n) {
  return new Date(Date.parse(day + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
}
function weekStartOf(day) {
  const wd = new Date(Date.parse(day + 'T00:00:00Z')).getUTCDay();
  return dayShift(day, -((wd + 6) % 7));   // 自然周周一起算
}
// 某一天的新增数据：赞/藏/评论从带时间戳的日志取；访问从 work-visits 的按天明细取。
// 点赞日志 2026-11-07 才有时间戳，之前的赞无法归到某一天——宁可少算，不拿累计数冒充当日。
function dayAggOf(day) {
  const hit = dayAggCache.get(day);
  if (hit && Date.now() - hit.at < (day === bjDay() ? 60000 : 30 * 60e3)) return hit.data;
  const likes = {}, favs = {}, cmts = {}, selfCmts = {};
  for (const e of likeLog) {
    if (!e || !e.workId || !e.t || bjDay(new Date(e.t)) !== day) continue;
    likes[e.workId] = (likes[e.workId] || 0) + 1;
  }
  for (const e of favLog) {
    if (!e || !e.workId || !e.t || bjDay(new Date(e.t)) !== day) continue;
    favs[e.workId] = (favs[e.workId] || 0) + 1;
  }
  const workById = new Map(works.map(w => [w.id, w]));
  for (const c of comments) {
    if (!c || !c.workId || c.anon || !c.userId || !c.createdAt || bjDay(new Date(c.createdAt)) !== day) continue;
    cmts[c.workId] = (cmts[c.workId] || 0) + 1;
    const w = workById.get(c.workId);
    if (w && w.userId === c.userId) selfCmts[c.workId] = (selfCmts[c.workId] || 0) + 1;
  }
  const visits = {};
  for (const [id, rec] of Object.entries(workVisits)) {
    const d = rec && rec.days && rec.days[day];
    if (!d) continue;
    const uv = {};
    for (const [k, v] of Object.entries(d.uv || {})) {
      if (DAY_STAR_EXCLUDE_UV.has(k)) continue;
      uv[k] = v || 1;
    }
    visits[id] = { pv: d.pv || 0, uv: Object.keys(uv).length, revisitCap: capRevisits(uv, VIEW_REVISIT_PER_PERSON) };
  }
  const data = { likes, favs, cmts, selfCmts, visits };
  dayAggCache.set(day, { at: Date.now(), data });
  if (dayAggCache.size > 90) dayAggCache.delete(dayAggCache.keys().next().value);
  return data;
}
// 历史归档查询直接读定稿名单，避免「昨天冠军」被今天的冷却规则二次过滤。
// 归档只存前 100 名；媒体引用/历史日榜按这份定稿数据走，名次不再随实时数据漂移。
function archivedDailyRankRows(day, arc, by) {
  const agg = dayAggOf(day);
  const key = by === 'likes' ? 'likes' : by === 'favs' ? 'favs' : by === 'uv' ? 'uv' : by === 'pv' ? 'pv' : 's';
  const rows = (Array.isArray(arc.list) ? arc.list : []).map(r => {
    const w = works.find(x => x.id === r.id);
    if (!w || !isVisible(w) || w.crypto || listExcluded(w.id)) return null;
    const v = agg.visits[w.id] || { pv: 0, uv: 0, revisitCap: 0 };
    return {
      w, likes: r.likes || 0, favs: r.favs || 0, cmts: r.cmts || 0,
      clicks: outClickCount(w.id, day), pv: v.pv, uv: r.uv || 0, s: r.s || 0
    };
  }).filter(Boolean);
  rows.sort((a, b) => b[key] - a[key] || b.s - a.s || b.uv - a.uv || String(a.w.id).localeCompare(String(b.w.id)));
  return rows.filter(r => r.s > 0);
}
// 连续夺冠休赛名单：最近 7 天内出现「三连冠收尾」的作品，休赛到第 7 天结束。
// 例如 12-18～12-20 三连冠，则 12-21～12-27 休赛，12-28 恢复资格（第 8 天回归）。
// 不能只看昨天的冠军，否则休赛期间别人夺冠后会提前把三连冠作品放回池子。
// 2026-12-22 站长：这份名单只约束「昨日之星」冠军资格，日榜名次照真实数据全量显示。
function dayStarCooldownIds(day) {
  const ids = new Set();
  const from = dayShift(day, -DAY_STAR_COOLDOWN_DAYS);
  const championOf = d => rankSnapshots.days[d] && rankSnapshots.days[d].daily
    && rankSnapshots.days[d].daily.championId;
  for (let end = dayShift(day, -1); end >= from; end = dayShift(end, -1)) {
    const id = championOf(end);
    if (id && championOf(dayShift(end, -1)) === id && championOf(dayShift(end, -2)) === id) {
      ids.add(id);
    }
  }
  return ids;
}
// 「昨日之星」评选资格池：从真实排名的行/归档名单里剔除当天冷却中的作品。
// 传 day 才过滤冷却；历史归档当天冷却名单稳定，不会因后来的规则二次改写旧冠军。
function dayStarEligibleRows(rows, day) {
  const cooling = dayStarCooldownIds(day);
  return rows.filter(r => r && r.w && !cooling.has(r.w.id) && r.s > 0);
}
function dayStarEligibleList(arc, day) {
  const list = arc && Array.isArray(arc.list) ? arc.list : [];
  if (!day) return list.filter(r => r && r.id);
  const cooling = dayStarCooldownIds(day);
  return list.filter(r => r && r.id && !cooling.has(r.id));
}
// 当天有望结算为「昨日之星」的作品（冠军资格过滤后按真实综合分取第一），与 archiveDayStar 同口径。
// 按 s 重排一笔：/api/rank?by=likes 传进来的行不是综合分序，别被排序维度带偏。
function dayStarChampionRow(day, rows) {
  const list = dayStarEligibleRows(rows || dailyRankRows(day, 'hot'), day);
  return list.sort((a, b) => b.s - a.s || b.uv - a.uv || String(a.w.id).localeCompare(String(b.w.id)))[0] || null;
}
// 当天榜单行：w + 当日各项明细 + 综合分。by 只改排序不改分数，和其余榜单同口径。
function dailyRankRows(day, by) {
  // 已归档日子以定稿名单为准；今天/尚待归档的日子现算。
  // 2026-12-22 站长：日榜是真实数据，冷却作品照常按真实分数排名，不在这个函数里剔；
  // 冷却只影响 archiveDayStar / 今日领先的冠军资格。
  const arc = day < bjDay() ? dayStarRowsOf(day) : null;
  if (arc && Array.isArray(arc.list)) return archivedDailyRankRows(day, arc, by);
  const agg = dayAggOf(day);
  // 候选 = 全站所有公开作品（不限上架日）；当日零新增的（s=0）不上榜，否则一屏全是 0 分噪音
  // 2026-12-16 列表排除名单（listExcluded）：日榜/昨日之星/榜单计数都从这份行里出，这里一并剔掉
  const rows = works.filter(w => w && isVisible(w) && !w.crypto && !listExcluded(w.id))
    .map(w => {
      const v = agg.visits[w.id] || { pv: 0, uv: 0, revisitCap: 0 };
      const cmts = Math.max(0, (agg.cmts[w.id] || 0) - (agg.selfCmts[w.id] || 0));
      const clk = outClickCount(w.id, day);   // 2026-12-11：产品主页点击与飙升榜同口径（按人去重、按作品合并）
      return {
        w, likes: agg.likes[w.id] || 0, favs: agg.favs[w.id] || 0, cmts, clicks: clk,
        pv: v.pv, uv: v.uv, s: Math.round(((agg.likes[w.id] || 0) * 2 + (agg.favs[w.id] || 0) * 3
          + cmts * 3 + clk * 0.1 + viewPartOf(viewUvEff(v.uv), v.revisitCap)) * 10) / 10
      };
    });
  const key = by === 'likes' ? 'likes' : by === 'favs' ? 'favs' : by === 'uv' ? 'uv' : by === 'pv' ? 'pv' : 's';
  rows.sort((a, b) => b[key] - a[key] || b.s - a.s || b.uv - a.uv || String(a.w.id).localeCompare(String(b.w.id)));
  return rows.filter(r => r.s > 0);   // 只排当日有新增数据的，零分噪音不上榜
}
// 归档：list 保存真实前 100 名（日榜名次），championId 只在有冠军资格的作品里选；
// 老快照的 list（累计名次）保留，不互相覆盖。
function archiveDayStar(day) {
  const rows = dailyRankRows(day, 'hot');
  const champ = dayStarChampionRow(day, rows);
  const rec = rankSnapshots.days[day] || (rankSnapshots.days[day] = {});
  if (!rec.at) rec.at = new Date().toISOString();
  if (!Array.isArray(rec.list)) rec.list = [];
  rec.daily = {
    at: new Date().toISOString(),
    cooldownDays: DAY_STAR_COOLDOWN_DAYS,
    cooldownAfterStreak: DAY_STAR_COOLDOWN_STREAK,
    // 0 分不封星：当天没有真实互动就留空，别拿并列 0 分的作品硬凑一个「今日之星」
    championId: champ ? champ.w.id : '',
    championScore: champ ? champ.s : 0,
    total: rows.length,
    list: rows.slice(0, DAY_STAR_TOP).map((r, i) => ({
      id: r.w.id, r: i + 1, s: r.s, likes: r.likes, favs: r.favs, cmts: r.cmts, uv: r.uv
    }))
  };
  saveRankSnapshots();
}
function dayStarRowsOf(day) {
  const rec = rankSnapshots.days[day];
  return rec && rec.daily ? rec.daily : null;
}
// 昨日之星同场的亚、季军：从有冠军资格的名单里排除当日冠军后取前 2。
// 2026-12-22：list 现在是真实日榜名次（可能含冷却中的真实第一名），所以这里要按资格池取，
// 不能再用 arc.list[1]/[2]；下架/隐藏的按冠军同口径跳过。
function dayStarRunnersOf(arc, day) {
  if (!arc || !Array.isArray(arc.list)) return [];
  const eligible = dayStarEligibleList(arc, day).filter(r => r.id !== arc.championId);
  return eligible.slice(0, 2).map((r, k) => {
    const w = works.find(x => x.id === r.id);
    if (!w || !isVisible(w) || w.crypto || listExcluded(w.id)) return null;
    return { id: w.id, title: w.title || '', score: Math.round(r.s || 0), rank: k + 2 };
  }).filter(Boolean);
}
// 启动补档：历史日冠军按当天的日志现算一次，之后只读归档。跨天（0 点）结算昨天。
function catchUpDayStars() {
  const today = bjDay();
  let from = DAY_STAR_CANDIDATES;
  for (const w of works) {
    if (!w || !w.createdAt) continue;
    const d = bjDay(new Date(w.createdAt));
    if (d < from) from = d;
  }
  let n = 0;
  for (let d = from; d < today; d = dayShift(d, 1)) {
    if (dayStarRowsOf(d)) continue;
    try { archiveDayStar(d); n++; } catch (e) { console.warn('[day-star] 补档失败 ' + d + ': ' + e.message); }
  }
  if (n) console.log('[day-star] 补档 ' + n + ' 天');
}
// likeLog 在本文件后段才初始化，补档必须等模块加载完（否则 TDZ 拿到 undefined）。
setTimeout(() => { try { catchUpDayStars(); } catch (e) { console.warn('[day-star] 启动补档失败:', e.message); } }, 0).unref();
let dayStarLastDay = bjDay();
setInterval(() => {
  const d = bjDay();
  if (d === dayStarLastDay) return;
  dayStarLastDay = d;
  try { archiveDayStar(dayShift(d, -1)); } catch (e) { console.warn('[day-star] 跨天归档失败:', e.message); }
}, 60e3).unref();
// 周榜候选：本周 7 个日冠军（同一件多天夺冠就累计每天的冠军分），固定按数据排名。
const weekChampCache = new Map();
function weekChampions(dayInWeek) {
  const start = weekStartOf(dayInWeek);
  const hit = weekChampCache.get(start);
  if (hit && Date.now() - hit.at < 60000) return hit.data;
  const today = bjDay();
  const map = new Map();
  for (let d = start, end = dayShift(start, 6); d <= end && d <= today; d = dayShift(d, 1)) {
    const arc = dayStarRowsOf(d);
    let row, w;
    if (arc && arc.championId && arc.list && arc.list.length) {
      // 2026-12-22：list 存真实名次，周冠军候选要取当日「昨日之星」冠军那一行，不是真实第一名
      row = arc.list.find(x => x.id === arc.championId) || arc.list[0];
      w = works.find(x => x.id === row.id);
    } else if (arc) {
      continue;   // 归档确认那天没有真实互动，不硬凑周榜候选
    } else {
      // 今天还没归档：用实时日榜里具备昨日之星资格的临时冠军，跨天归档后自然换成定稿值
      const live = dayStarChampionRow(d);
      if (!live) continue;
      row = { id: live.w.id, s: live.s, likes: live.likes, favs: live.favs, cmts: live.cmts, uv: live.uv };
      w = live.w;
    }
    if (!w || !isVisible(w) || w.crypto) continue;
    const cur = map.get(w.id) || { w, s: 0, likes: 0, favs: 0, cmts: 0, uv: 0, pv: 0, days: [] };
    cur.s += row.s || 0; cur.likes += row.likes || 0; cur.favs += row.favs || 0;
    cur.cmts += row.cmts || 0; cur.uv += row.uv || 0; cur.days.push(d);
    map.set(w.id, cur);
  }
  const data = [...map.values()].sort((a, b) => b.s - a.s || b.uv - a.uv || String(a.w.id).localeCompare(String(b.w.id)));
  weekChampCache.set(start, { at: Date.now(), data });
  return data;
}

// 走势参考：拿今天名次和最近一份「昨天之前」的快照比。没进过快照前 400 就不给——
// 没有历史硬讲走势就是编，宁可只聊当前数据。
function insightTrendOf(w) {
  if (w.crypto) return null;
  const keys = Object.keys(rankSnapshots.days).filter(k => k < bjDay()).sort();
  if (!keys.length) return null;
  const prev = rankSnapshots.days[keys[keys.length - 1]];
  const hit = (prev.list || []).find(x => x.id === w.id);
  return hit ? { prevDay: keys[keys.length - 1], prevRank: hit.r } : null;
}

// 喂给模型的素材：结构化字段 + 数据 + 公开评论原文，不额外抓网页
function insightMaterial(w, cmts, rank, trend) {
  const days = Math.max(1, Math.round((Date.now() - new Date(w.createdAt || Date.now()).getTime()) / 864e5));
  const parts = [
    `作品：${w.title || ''}`,
    catsOf(w).length ? `分类：${catsOf(w).join('、')}` : '',
    `上架：${days} 天`,
    `数据：浏览 ${w.views || 0} · 赞 ${w.likes || 0} · 收藏 ${w.favs || 0} · 灯火 ${w.tipsTotal || 0} 盏 · 评论 ${cmts.length} 条`,
    rank ? `全站名次：第 ${rank} 名` : '',
    rank && trend ? `走势参考：${trend.prevDay} 的快照里排第 ${trend.prevRank} 名，今天第 ${rank} 名` : '',
    cmts.length
      ? '评论区原文（最新的在前，逐条）：'
      : '评论区还没有人发言。',
    ...cmts.map(c => `- ${c.username || '匿名'}（${CMT_KIND_LABEL[c.kind] || '评论'}）：${String(c.text || '').replace(/\s+/g, ' ').slice(0, 120)}`)
  ].filter(Boolean);
  return parts.join('\n').slice(0, 3500);
}

// 返回几句话；没 key / 超时 / 挂了 / 写得太短 → 空串（调用方不缓存）
async function insightTextOf(w, cmts, rank, trend) {
  if (!ZHIPU_API_KEY) return '';
  const info = insightMaterial(w, cmts, rank, trend);
  if (!info) return '';
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), INSIGHT_TIMEOUT);
  try {
    const r = await fetch('https://open.bigmodel.cn/api/paas/v4/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + ZHIPU_API_KEY },
      signal: ctrl.signal,
      body: JSON.stringify({
        model: INSIGHT_MODEL,
        temperature: 0.7,
        max_tokens: 220,
        // glm-4.5-flash 是推理模型：不关思考的话，思考内容会先吃光 max_tokens，
        // content 就是空的（「找找」findCondAI 同款配置，线上验证过）
        thinking: { type: 'disabled' },
        messages: [
          {
            role: 'system',
            content: '你是「造梦橱窗」里的小住客——住在站里、每天看榜单和评论区的一位住户。访客点开一件作品，想听你随口聊聊它。要求：'
              + '1) 40~90 个汉字，1~2 句，口语但克制、具体，像懂行的熟人在旁边闲聊；'
              + '2) 有评论先说评论区在聊什么、什么气氛，可以引一个具体观点，但别点名用户；'
              + '3) 数据只讲有信息量的对比（名次、灯火、收藏、上架时长），别逐个报数字；给了走势参考就提一句升了还是降了；'
              + '4) 不吹捧、不打分、不用 emoji、不写「推荐试试」这类推销语；只依据给出的信息，不编造；'
              + '5) 没有评论就直接聊数据，绝口不提「评论区」。'
              + '只输出这段话本身。'
          },
          { role: 'user', content: info }
        ]
      })
    });
    if (!r.ok) return '';
    const data = await r.json();
    const raw = (((data.choices || [])[0] || {}).message || {}).content || '';
    // 与 aiTake 同款清洗：去引号/换行/「点评：」类前缀；太短视为没聊出东西
    const text = String(raw)
      .replace(/[\r\n]+/g, ' ')
      .replace(/^(点评|解读|小住客|总结)\s*[:：]\s*/, '')
      .replace(/^["'“”‘’「」『』]+|["'“”‘’「」『』]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    return text.length >= 12 ? text.slice(0, 140) : '';
  } catch { return ''; } finally { clearTimeout(timer); }
}

// 现算：有同指纹缓存直接回；没有就现生成一次（不落库）。
app.post('/api/works/:id/insight', async (req, res) => {
  const w = works.find(x => x.id === req.params.id);
  const user = currentUser(req);
  const adminView = isAdmin(req) || isSiteOwner(user);
  if (!w || (!isVisible(w) && !adminView)) return res.status(404).json({ error: '作品不存在' });
  if (!ZHIPU_API_KEY) return res.status(503).json({ unavailable: true });
  // 指纹 = 数据 + 评论数 + 名次：任何一样变了，缓存自动失效重生成（下架/隐藏的走 404 不会复活）
  const cmts = insightCommentsOf(w.id);
  const rank = insightRankOf(w);
  const fp = [w.views || 0, w.likes || 0, w.favs || 0, w.tipsTotal || 0, cmts.length, rank ?? 'x'].join('|');
  const cached = insightCache.get(w.id);
  if (cached && cached.fp === fp) return res.json({ text: cached.text });
  // 失败冷却：模型超时 / 限流时不缓存，10 分钟内同一件不再重试
  if (Date.now() - (insightFailAt.get(w.id) || 0) < INSIGHT_FAIL_COOLDOWN)
    return res.status(503).json({ unavailable: true });
  if (!isAdmin(req)) {
    if (!rateLimit('insight:' + clientIp(req), 20, 3600e3)) return res.status(429).json({ error: '小住客有点忙，稍后再聊' });
    if (!rateLimit('insight-all', 150, 3600e3)) return res.status(429).json({ error: '小住客这会儿聊的人太多了，稍后再来' });
  }
  let task = insightBusy.get(w.id);
  if (!task) {
    const trend = insightTrendOf(w);
    task = insightTextOf(w, cmts, rank, trend)
      .then(text => {
        if (text) {
          insightCache.set(w.id, { fp, text, at: Date.now() });
          if (insightCache.size > INSIGHT_CACHE_MAX) insightCache.delete(insightCache.keys().next().value);
        } else {
          insightFailAt.set(w.id, Date.now());
        }
        return text;
      })
      .finally(() => insightBusy.delete(w.id));
    insightBusy.set(w.id, task);
  }
  const text = await task;
  if (!text) return res.status(503).json({ unavailable: true });
  res.json({ text });
});

// ---------- AI 初审闸门（智谱 glm-4-flash，免费模型） ----------
// 需要审核的投稿先过 AI：pass=true 直接上线；pass=false 保持 pending 转人工，AI 意见存档给管理员参考；
// AI 调用失败/超时也转人工，宁可慢一点也不能放跑违规内容。
const AI_REVIEW_TIMEOUT = 15000;
// ---------- 微信内容安全（msgSecCheck，个人主体也可调用） ----------
// UGC 提审硬要求：用户发布的内容必须先过机器审核。这里接的是微信官方接口，
// 与 aiReviewGate（智谱）双保险：微信接口判定违规直接拒；接口异常时降级继续走 AI。
// access_token 复用上面的 wechatAccessToken()（带缓存与 WECHAT_MOCK 分支），不要在这里重复定义。
async function wechatMsgCheck(text, openid, timeoutMs) {
  let token = '';
  try { token = await wechatAccessToken(); } catch (e) { /* 拿不到 token 就跳过官方检测 */ }
  if (!token || token === 'mock_token') return { pass: null, note: '未配置微信凭据或拿不到 access_token，跳过官方检测' };
  const ctrl = new AbortController();
  // 2026-12-21：动态允许传入更短的独立上限；其它投稿沿用原 8 秒，避免全局行为变化。
  const timer = setTimeout(() => ctrl.abort(), Math.max(1000, Number(timeoutMs) || 8000));
  try {
    // v2 判定更准，但强制要求「2 小时内访问过小程序的用户 openid」——PC 端账号/GitHub 登录用户没有，
    // 带空 openid 调 v2 会直接 40003 等于没查。所以：有 openid 走 v2，没有走 v1（只查文本，识别稍弱，
    // 但 87014 硬违规照样拦，AI 审继续兜底）
    const v2 = !!openid;
    const body = v2
      ? { version: 2, scene: 1, openid, content: String(text).slice(0, 2500) }
      : { content: String(text).slice(0, 2500) };
    const r = await fetch('https://api.weixin.qq.com/wxa/msg_sec_check?access_token=' + token, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: ctrl.signal,
      body: JSON.stringify(body)
    });
    const d = await r.json();
    // 87014 = 内容含违法违规信息（官方强信号，v1/v2 通用）
    if (d.errcode === 87014) return { pass: false, note: '微信内容安全判定违规', at: new Date().toISOString() };
    if (d.errcode !== 0) return { pass: null, note: 'msgSecCheck errcode ' + d.errcode + '，继续 AI 审核', at: new Date().toISOString() };
    const suggest = d.result && d.result.suggest;
    // v1 通过时不带 suggest 字段，errcode 0 即视为通过；risky 直接拒；review（拿不准）转人工/AI 兜底
    if (!v2) return { pass: true, note: 'v1 检测通过', at: new Date().toISOString() };
    return {
      pass: suggest === 'risky' ? false : (suggest === 'pass' ? true : null),
      note: suggest === 'review' ? '微信建议人工复核，继续 AI 审核' : '',
      at: new Date().toISOString()
    };
  } catch {
    return { pass: null, note: 'msgSecCheck 调用失败，继续 AI 审核', at: new Date().toISOString() };
  } finally {
    clearTimeout(timer);
  }
}

// ---------- 图片内容安全（img_sec_check v1，同步） ----------
// UGC 图片与文字同一道官方闸：87014 判违规直接拒。接口约定：
//   · multipart/form-data，字段名 media，单图 ≤1MB（超了用 sharp 出一张压缩稿送检，不动原文件；
//     GIF 转 JPEG 只送首帧检测——首帧违规同样拒，漏检面可接受）
//   · v2（media_check_async）是异步 + 强制 openid + 消息推送回调，PC 匿名上传没有 openid，
//     站内也没有统一的异步回调面，先不接（与 msgSecCheck 无 openid 走 v1 同一取舍）
// 未配置凭据 / sharp 不可用 / 接口异常 → pass=null 降级（AI 审、人工审兜底），绝不因接口抖动卡死投稿
const IMG_CHECK_MAX_BYTES = 1024 * 1024;
async function wechatImgCheckBuffer(buf, mime) {
  let token = '';
  try { token = await wechatAccessToken(); } catch (e) { /* 拿不到 token 就跳过官方检测 */ }
  if (!token || token === 'mock_token') return { pass: null, note: '未配置微信凭据，跳过图片检测' };
  try {
    if (buf.length > IMG_CHECK_MAX_BYTES && sharpLib) {
      buf = await sharpLib(buf).rotate()
        .resize({ width: 854, withoutEnlargement: true })
        .jpeg({ quality: 60 }).toBuffer();
      mime = 'image/jpeg';
    }
    if (buf.length > IMG_CHECK_MAX_BYTES) return { pass: null, note: '图片超 1M 且无法压缩，跳过检测' };
    const form = new FormData();
    form.append('media', new Blob([buf], { type: mime }), mime === 'image/png' ? 'image.png' : 'image.jpg');
    const r = await fetch('https://api.weixin.qq.com/wxa/img_sec_check?access_token=' + encodeURIComponent(token), {
      method: 'POST',
      body: form
    });
    const d = await r.json().catch(() => null);
    if (d && d.errcode === 87014) return { pass: false, note: '微信图片安全判定违规', at: new Date().toISOString() };
    if (!d || d.errcode !== 0) return { pass: null, note: 'imgSecCheck errcode ' + (d && d.errcode) + '，继续 AI 审核', at: new Date().toISOString() };
    return { pass: true, note: '图片检测通过', at: new Date().toISOString() };
  } catch {
    return { pass: null, note: 'imgSecCheck 调用失败，继续 AI 审核', at: new Date().toISOString() };
  }
}

// 校验一次投稿/编辑里新上传的图片（image/thumb/qrcode/images 任一判违规即整单拒绝）。
// 只查本次请求新传的文件：草稿、老作品里已存的图在上传那次已经查过，发布时不重复烧配额。
async function wechatImgCheckUploads(req) {
  const files = req.files || {};
  const list = [
    ...(files.image || []), ...(files.thumb || []), ...(files.qrcode || []), ...(files.images || [])
  ];
  for (const f of list) {
    let buf;
    try { buf = await fs.promises.readFile(f.path); } catch { continue; }
    if (!buf || !buf.length) continue;
    const ext = (path.extname(f.originalname || f.filename || '') || '').toLowerCase();
    const mime = ext === '.png' ? 'image/png' : ext === '.gif' ? 'image/gif' : 'image/jpeg';
    const r = await wechatImgCheckBuffer(buf, mime);
    if (r.pass === false) return r;
  }
  return { pass: true, note: '' };
}

async function aiReviewGate(text, timeoutMs) {
  const at = new Date().toISOString();
  if (!ZHIPU_API_KEY) return { pass: null, note: '未配置智谱 key，转人工审核', at };
  const ctrl = new AbortController();
  // 2026-12-21：动态允许传入更短的独立上限；作品等其它入口仍用原 15 秒。
  const timer = setTimeout(() => ctrl.abort(), Math.max(1000, Number(timeoutMs) || AI_REVIEW_TIMEOUT));
  try {
    const r = await fetch('https://open.bigmodel.cn/api/paas/v4/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + ZHIPU_API_KEY },
      signal: ctrl.signal,
      body: JSON.stringify({
        model: ZHIPU_MODEL,
        temperature: 0.1,
        max_tokens: 200,
        messages: [
          { role: 'system', content: '你是网站 UGC 内容审核员。判断投稿内容是否包含：违法违规、色情低俗、赌博诈骗、政治敏感、恐暴血腥、人身攻击、垃圾广告或诱导引流。宽松把关：拿不准的算通过（后面还有人工终审）。只输出一个 JSON 对象，格式：{"pass": true 或 false, "reason": "不通过时简述原因，通过时给空字符串"}，不要输出任何其他内容。' },
          { role: 'user', content: String(text).slice(0, 3500) }
        ]
      })
    });
    // 智谱对明显违规内容会直接触发内容安全过滤（HTTP 400 + 错误码 1301）：
    // 这是强信号，直接判「审核不通过」；其余接口错误才转人工
    if (!r.ok) {
      let body = {};
      try { body = await r.json(); } catch { /* 忽略解析失败 */ }
      if (body.contentFilter || (body.error && body.error.code === '1301'))
        return { pass: false, reason: '命中智谱内容安全过滤（疑似违规）', at };
      return { pass: null, note: 'AI 审核接口异常 ' + r.status + '，转人工审核', at };
    }
    const data = await r.json();
    const content = (((data.choices || [])[0] || {}).message || {}).content || '';
    const m = content.match(/\{[\s\S]*\}/);
    if (!m) return { pass: null, note: 'AI 审核返回格式异常，转人工审核', at };
    const parsed = JSON.parse(m[0]);
    return { pass: parsed.pass === true, reason: String(parsed.reason || '').slice(0, 200), at };
  } catch (e) {
    return { pass: null, note: 'AI 审核调用失败（' + (e && e.name === 'AbortError' ? '超时' : '网络异常') + '），转人工审核', at };
  } finally {
    clearTimeout(timer);
  }
}

// ---------- 限时任务注册截图 AI 初审 ----------
// 站长口径（2026-11-29）：体验任意 CPA 产品回传注册截图 → 领一只吉祥物；截图先过 AI 初审。
// 视觉模型认图不认文案：只判断「图里是不是这个产品的注册/登录成功证据」，别拿文字审核那套管。
// 判断不了（没配 key / 图读不到 / 接口超时）一律 pass=null 留人工，不自动放水。
const LT_VISION_MODEL = String(process.env.LT_VISION_MODEL || 'glm-4v-flash').trim();
async function aiReviewLimitedShot(shot, productName, proofText) {
  const at = new Date().toISOString();
  if (!ZHIPU_API_KEY) return { pass: null, note: '未配置智谱 key，转人工审核', at };
  let buf;
  try { buf = await fs.promises.readFile(path.join(UPLOAD_DIR, path.basename(shot))); }
  catch { return { pass: null, note: '截图读不到，转人工审核', at }; }
  const ext = (path.extname(shot) || '').toLowerCase();
  const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : ext === '.gif' ? 'image/gif' : 'image/jpeg';
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), AI_REVIEW_TIMEOUT);
  try {
    const r = await fetch('https://open.bigmodel.cn/api/paas/v4/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + ZHIPU_API_KEY },
      signal: ctrl.signal,
      body: JSON.stringify({
        model: LT_VISION_MODEL,
        temperature: 0.1,
        max_tokens: 200,
        messages: [
          { role: 'system', content: '你是网站限时体验任务的截图审核员。用户要去指定产品注册并回传截图，你只判断这张图是不是该产品的注册成功证据（如注册完成页、账号页、登录后首页、验证邮件/短信等能看到产品名或账号信息的画面）。只输出一个 JSON 对象：{"pass": true 或 false, "reason": "不通过时简述原因，通过时给空字符串"}，不要输出其他内容。拿不准、看不清、跟产品无关的图一律判 false；只认明显的注册证据，别被带文字的无关截图骗过。' },
          { role: 'user', content: [
            { type: 'text', text: `目标产品：${String(productName || '').slice(0, 60)}\n截图要求：${String(proofText || '').slice(0, 200)}` },
            { type: 'image_url', image_url: { url: 'data:' + mime + ';base64,' + buf.toString('base64') } }
          ] }
        ]
      })
    });
    if (!r.ok) {
      return { pass: null, note: 'AI 审核接口异常 ' + r.status + '，转人工审核', at };
    }
    const data = await r.json();
    const content = (((data.choices || [])[0] || {}).message || {}).content || '';
    const m = String(content).match(/\{[\s\S]*\}/);
    if (!m) return { pass: null, note: 'AI 审核返回格式异常，转人工审核', at };
    const parsed = JSON.parse(m[0]);
    return { pass: parsed.pass === true, reason: String(parsed.reason || '').slice(0, 120), at };
  } catch (e) {
    const why = (e && e.name === 'AbortError') ? '超时' : '网络异常';
    return { pass: null, note: 'AI 审核调用失败（' + why + '），转人工审核', at };
  } finally {
    clearTimeout(timer);
  }
}

// ================= 粘贴介绍，自动填表（智谱结构化抽取 + 规则兜底） =================
// 用户贴一段产品介绍 → 产出「表单候选值」。只回填，不建作品、不自动提交，本人检查后再点提交。
// 前端永远不碰智谱 key，统一走 /api/work/parse；没配 key / 超时 / 限流 / 格式异常时降级到规则抽取，按钮不会失灵。
const PARSE_TEXT_MIN = 8;
const PARSE_TEXT_MAX = 3000;
const PARSE_TIMEOUT = 15000;
const PARSE_CACHE_TTL = 10 * 60 * 1000;   // 同一段文本 10 分钟内复用，省免费档额度
const PARSE_CACHE_MAX = 300;
const parseCache = new Map();

// 形态同义词：只对内置形态给词表，后台自定义形态按自身名字命中。
// 命中后仍要过 WORK_TYPES 白名单，保证后台删掉的形态不会被重新塞回表单。
const PARSE_TYPE_WORDS = {
  Web: ['网站', '网页', 'web', '官网', '产品主页', 'h5', 'saas', '在线工具'],
  iOS: ['ios', 'iphone', 'ipad', 'app store', '苹果端'],
  Android: ['android', '安卓', 'apk', '谷歌商店'],
  macOS: ['macos', 'mac 版', 'mac 应用', 'mac 客户端'],
  Windows: ['windows', 'win 版', 'win 客户端', 'exe', 'pc 客户端'],
  Linux: ['linux', 'appimage', 'deb 包'],
  '小程序': ['小程序', '微信小程序', '支付宝小程序', '小程序码'],
  '浏览器插件': ['浏览器插件', 'chrome 扩展', 'edge 扩展', '油猴', '扩展程序'],
  '机器人': ['机器人', 'bot', 'qq 机器人', '群机器人'],
  API: ['api', '开放接口', '接口服务']
};
// 分类提示词：规则兜底时打分取第一名；自定义分类按名字直接匹配。
const PARSE_CAT_WORDS = {
  '效率工具': ['效率', '待办', '笔记', '日程', '自动化', '剪贴板', '文件管理', '时间管理', '整理'],
  '生活助手': ['生活', '天气', '菜谱', '健康', '运动', '出行', '快递', '购物', '记账'],
  '内容创作': ['写作', '文案', '图片', '视频', '剪辑', '生成', '创作', '排版', '设计', '配图'],
  '学习教育': ['学习', '教育', '背单词', '课程', '题库', '学生', '考试', '知识', '记忆'],
  '娱乐游戏': ['游戏', '娱乐', '小说', '音乐', '影音', '解谜', '搞笑'],
  '开发工具': ['开发者', '代码', 'api', 'sdk', '调试', '部署', '开源', 'github', '命令行', '插件'],
  '个人站': ['个人站', '博客', '主页', '个人网站', '作品集']
};
function parseNorm(s) { return String(s || '').toLowerCase().replace(/[\s\p{P}\p{S}]/gu, ''); }
function parseClean(s, max) {
  return String(s || '')
    .replace(/<[^>]*>/g, '')                                   // 简介会走 Markdown 渲染，先剥掉 HTML 标签
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '') // 控制字符
    .replace(/[<>]/g, '')
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n')
    .trim().slice(0, max);
}
function missingFields(o) {
  const miss = [];
  if (!o.name) miss.push('作品名称');
  if (!o.summary) miss.push('作品介绍');
  if (!o.categories.length) miss.push('应用分类');
  if (!o.types.length) miss.push('作品形态');
  return miss;
}
// 规则兜底：只认强特征，拿不准的一律留空。简介只能「截取」不能「提炼」，返回后提示用户自己改写。
function ruleParseWork(text) {
  const low = text.toLowerCase();
  const hit = w => low.includes(String(w).toLowerCase());
  const types = WORK_TYPES.filter(t => (PARSE_TYPE_WORDS[t] || []).some(hit) || hit(t));
  let best = '', bestScore = 0;
  orderedCategories().forEach(c => {
    const score = (PARSE_CAT_WORDS[c] || []).reduce((n, w) => n + (hit(w) ? 1 : 0), 0) + (hit(c) ? 2 : 0);
    if (score > bestScore) { bestScore = score; best = c; }
  });
  // 名称只认显式标记，宁可留空也不编一个像真的名字
  const m = text.match(/^[\s>*#-]*[《【"“'「]([^》】"”'」]{2,40})[》】"”'」]/)
    || text.match(/(?:作品|产品|项目|工具|应用|网站|小程序|app)\s*(?:名(?:字|称)?|叫)\s*[:：]?\s*([^\s，,。；;：:！!？?]{2,40})/i)
    || text.match(/^([^\s，,。；;：:！!？?]{2,30}?)\s*(?:是|是一款|是一个|做了个|做了一个|打造了)/);
  return {
    name: m ? parseClean(m[1], 100) : '',
    summary: parseClean(text, 300),
    categories: best ? [best] : [],
    types
  };
}
async function aiParseWork(text) {
  if (!ZHIPU_API_KEY) return { ok: false, reason: '未配置智谱 key' };
  const sys = [
    '你是作品投稿表单的信息抽取器。从用户给的一段产品介绍里抽取字段，只输出一个 JSON 对象，不要输出解释或 Markdown 代码块。',
    '字段：{"name": string, "summary": string, "categories": string[], "types": string[]}',
    '规则：',
    '1. name 必须是原文里明确出现过的作品名。原文没写名字就返回空字符串 ""，绝对不要编造或推测名字。',
    '2. summary 只依据原文提炼成 1-3 句通顺简介，不超过 200 字；不得添加原文没有的功能、平台、数据或宣传语。纯文本，不要用 Markdown 标题和列表。',
    '3. categories 只能从下面的分类清单里选，最多 3 个，最贴切的放第一个；都不贴切就返回空数组。',
    '4. types 只能从下面的形态清单里选，确实同时上多个平台时才多选；判断不了就返回空数组。',
    '5. 清单外的值一律不许出现，也不要输出同义词或自造名称。',
    '可选分类：' + orderedCategories().join('、'),
    '可选形态：' + WORK_TYPES.join('、')
  ].join('\n');
  const base = {
    model: ZHIPU_MODEL, temperature: 0.1, max_tokens: 500,
    messages: [{ role: 'system', content: sys }, { role: 'user', content: '待解析的产品介绍：\n' + text }]
  };
  // 第一次带 json_object（格式更稳）；接口不认这个字段导致 400 时去掉它重试一次，兼容旧版本
  for (let attempt = 0; attempt < 2; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), PARSE_TIMEOUT);
    try {
      const body = attempt === 0 ? { ...base, response_format: { type: 'json_object' } } : base;
      const r = await fetch('https://open.bigmodel.cn/api/paas/v4/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + ZHIPU_API_KEY },
        signal: ctrl.signal,
        body: JSON.stringify(body)
      });
      if (!r.ok) {
        let err = {};
        try { err = await r.json(); } catch { /* 非 JSON 错误体，忽略 */ }
        if (err.contentFilter || (err.error && err.error.code === '1301')) return { ok: false, blocked: true };
        if (attempt === 0 && r.status === 400) continue;
        return { ok: false, reason: 'AI 接口异常 ' + r.status };
      }
      const data = await r.json();
      const content = (((data.choices || [])[0] || {}).message || {}).content || '';
      const m = String(content).match(/\{[\s\S]*\}/);
      if (!m) return { ok: false, reason: 'AI 返回格式异常' };
      return { ok: true, raw: JSON.parse(m[0]) };
    } catch {
      if (attempt === 1) return { ok: false, reason: 'AI 调用失败' };
    } finally {
      clearTimeout(timer);
    }
  }
  return { ok: false, reason: 'AI 暂不可用' };
}
// AI 输出只是候选：枚举白名单、长度、名称幻觉都在这里兜住，不让模型的值直接进表单。
function sanitizeParsed(raw, text) {
  const catList = orderedCategories();
  let name = parseClean(raw && raw.name, 100);
  if (name && !parseNorm(text).includes(parseNorm(name))) name = '';  // 原文没出现过的名字 = 编的，丢弃
  const arr = v => Array.isArray(v) ? v.map(x => String(x || '').trim()) : [];
  const categories = [], types = [];
  arr(raw && raw.categories).forEach(c => { if (catList.includes(c) && !categories.includes(c)) categories.push(c); });
  arr(raw && raw.types).forEach(t => { if (WORK_TYPES.includes(t) && !types.includes(t)) types.push(t); });
  // 模型给的全是清单外的值被过滤光时，用规则结果补位
  const rules = ruleParseWork(text);
  if (!categories.length) categories.push(...rules.categories);
  if (!types.length) types.push(...rules.types);
  const out = {
    name, summary: parseClean(raw && raw.summary, 500),
    categories: categories.slice(0, 3), types: types.slice(0, 6)
  };
  out.missing = missingFields(out);
  return out;
}
// 文本 → 表单候选值：AI 优先，失败降级规则。/api/work/parse 与 /api/work/parse-url 共用这一条链路。
// ruleSrc：降级时给规则用的文本（网址模式传去掉「网页标题：」等标签的纯文本，标签会被当成内容抄进简介）
async function extractFromText(text, ruleSrc) {
  const ai = await aiParseWork(text);
  if (ai.blocked) return { blocked: true };
  let out;
  if (ai.ok) out = { ...sanitizeParsed(ai.raw, text), source: 'ai', degraded: false, reason: '' };
  else {
    const r = ruleParseWork(ruleSrc || text);
    out = { ...r, missing: missingFields(r), source: 'rules', degraded: true, reason: ai.reason || 'AI 暂不可用' };
  }
  // 关键词跟着一起给（AI 不参与）：拿识别出来的名字 / 简介 / 分类走本地词表，
  // 回填到表单后作者还能改。AI 版的 summary 比原文更精炼，命中的词也更准。
  out.keywords = autoKeywords({ title: out.name, prompt: out.summary, categories: out.categories, types: out.types });
  return { out };
}
// 关键词建议：投稿表单「自动生成 / 标题填完先配几个」用。
// 纯本地规则（见 keywords.js），不碰 AI、不花钱，所以限流松一点，作者反复点也不会卡。
app.post('/api/work/keywords', (req, res) => {
  const b = req.body || {};
  const title = String(b.title || '').slice(0, 100);
  // 「一句话定位」也参与配词：它和介绍一样是作者写的真实内容，词表只从里面挑、不编词
  const prompt = (String(b.prompt || '') + ' ' + String(b.positioning || '').slice(0, 60)).trim().slice(0, 3000);
  const cats = parseCats(b.categories);
  const types = b.types ? normalizeTypes(b.types) : [];
  if (!title && !prompt && !cats.length) return res.json({ keywords: [] });
  if (!rateLimit('kwgen:' + clientIp(req), 60, 60000)) return res.status(429).json({ error: '点太快了，缓一下再试' });
  const list = autoKeywords({ title, prompt, categories: cats, types });
  // 精选词排前面：同一批候选里，具体功能词（记账 / 字幕）比泛词（效率 / 免费）更值得当标签。
  // 只换顺序不动内容，作者看到的仍然是「搜这个词能找到你」的词（2026-12-09）
  const weighed = list.map((w, i) => { const c = canonTag(w); return { w, i, canon: !!(c && c.canon) }; });
  weighed.sort((a, b) => (Number(b.canon) - Number(a.canon)) || (a.i - b.i));
  res.json({ keywords: weighed.map(x => x.w) });
});

app.post('/api/work/parse', async (req, res) => {
  const text = String((req.body && req.body.text) || '').replace(/\r\n?/g, '\n').trim();
  if (text.length < PARSE_TEXT_MIN) return res.status(400).json({ error: `至少写 ${PARSE_TEXT_MIN} 个字再识别` });
  if (text.length > PARSE_TEXT_MAX) return res.status(400).json({ error: `介绍最多 ${PARSE_TEXT_MAX} 字` });
  const ip = clientIp(req);
  // 后台代传是一天几十条的批量活，匿名档的「每人 40 次/小时 + 全站 4 次/分」会把人卡死；
  // 后台已登录（cookie 票据）就放行，模型额度本来就是站长自己付的。
  if (!isAdmin(req)) {
    if (!rateLimit('wparse:' + ip, 5, 60000)) return res.status(429).json({ error: '识别太频繁了，等一分钟再试' });
    if (!rateLimit('wparse-h:' + ip, 40, 3600e3)) return res.status(429).json({ error: '一小时内识别次数用完了，请手动填写' });
    // 免费档整站共享配额，再加一道全局闸门，避免多人同时点把额度打满
    if (!rateLimit('wparse-all', 4, 60000)) return res.status(429).json({ error: '识别有点忙，稍等一分钟再试' });
  }
  if (hitSensitive(text)) return res.status(400).json({ error: '内容里有不适宜的词，改一下再试' });

  const key = crypto.createHash('sha256').update(text + '|' + orderedCategories().join() + '|' + WORK_TYPES.join()).digest('hex');
  const cached = parseCache.get(key);
  if (cached && Date.now() - cached.at < PARSE_CACHE_TTL) return res.json({ ...cached.data, cached: true });

  const parsed = await extractFromText(text);
  if (parsed.blocked) return res.status(400).json({ error: '这段内容不适宜自动识别，请手动填写' });
  const out = parsed.out;
  parseCache.set(key, { at: Date.now(), data: out });
  if (parseCache.size > PARSE_CACHE_MAX) parseCache.delete(parseCache.keys().next().value);
  res.json(out);
});

// ================= 找找：一句话帮访客找作品 =================
// 底线跟「AI 帮写」一致：模型看不到作品库，它一报作品名就是编的。
// 所以职责切开——模型只把一句话翻成检索条件（分类 / 形态 / 关键词）+ 一句回话，
// 作品全由下面的本地检索从 publicWorks 里捞；那句回话还要过一遍防编造校验。
// 模型没配 key / 挂了 / 超时 → 退到本地规则抽词，功能不空转（跟 /api/work/parse 同一套降级思路）。
// 另外：这里不走 ZHIPU_MODEL。4.5/4.7 是推理模型，不关 thinking 会先把 token 花在
// reasoning_content 上、content 返回空串；关掉之后实测 0.8–5s，才配得上 9s 的超时。
const FIND_MODEL = String(process.env.FIND_MODEL || 'glm-4.5-flash').trim();
// 免费档真正的瓶颈是排队不是生成：同一个 prompt 实测 0.8s / 5s / 15s 都出现过。
// 所以超时给 3.5s——宁可退本地规则，也不让访客对着「翻一翻…」干等 9 秒。
const FIND_TIMEOUT = 3500;
const FIND_RESULT_MAX = 5;
const FIND_CACHE_TTL = 10 * 60e3;   // 只缓存「条件」，作品每次现检索：下架/隐藏的不会因缓存复活
const FIND_CACHE_MAX = 300;
const findCache = new Map();

// 问句里的口水词 + 代词/量词。不去掉的话「有没有能帮我把录音转成文字的工具」整句当一个关键词，
// 一个作品都命中不了——而这句话恰恰是机器人唯一比搜索框强的地方。
// 「个 / 我 / 这」这些字看着无害，漏掉就会切出「个记账」这种词，既搜不中，回复里还难看。
const FIND_STOP = /(有没有|有没|帮我|帮忙|找一?个?|想找|想要|推荐|一下|能不能|可不可以|可以|能够|什么|哪个|哪些|哪里|一个|网站|网页|软件|工具|应用|作品|站内|里面|用来|支持|我们|咱们|我|你|他|她|它|这|那|个(?!人)|的|吗|呢|吧|啊|呀|把|给|让|和|或|还是)/g;

// 规则版：分类 / 形态按名字硬匹配，关键词靠词表（只认词表里真有的词）+ 去口水后的短语滑窗
const FIND_PLATFORM = /^(mac|macos|osx|windows|win|ios|ipad|iphone|android|安卓|苹果|linux|pc|电脑|手机|移动端|桌面|网页端)$/i;
const FIND_EDGE_FILLER = /^[的了在是和上下我把被就都也还这那个些]|[的了在是和上下我把被就都也还]$/;
// 滑窗切出来的泛动词：「录音转成文字」会切出「转成」，站里凡是「A 转成 B」都中，
// 等于把画图软件推给想转录音的人。这类只在滑窗里过滤，用户真搜「生成」照样给。
// 2026-11-30 补「整理/清理/管理/查找」：访客问「整理电脑里的重复文件」，滑窗切出
// 「整理」后满屏都中（画布/压缩 PDF/批量改名），真意图「重复文件」反倒没作品命中，
// 回复还写成「按『整理』翻了 5 件出来」，看着像找到了其实一件都不对。
const FIND_GENERIC = /^(转成|做成|变成|生成|实现|完成|处理|使用|支持|东西|功能|方式|情况|问题|时候|需要|自动|一键|来看|看看|整理|清理|管理|查找)$/;
// 动作词词根开头：「整理电脑里」「转成文字」这类滑窗碎片，动词只是动作不是要找的东西，
// 挑「访客真正在找什么」的短语时要先从段首剥掉（2026-11-30）。
const FIND_GENERIC_HEAD = /^(转成|做成|变成|生成|实现|完成|处理|使用|支持|整理|清理|管理|查找)/;

// 「AI生成短剧 / AI短剧生成」里的 AI 和动作都是限定，真正要找的是「短剧」。
// 2026-12-11：原先按 2-4 字滑窗硬切，既切出 i生成短 这类碎片，又让多块重叠词重复加分，
// 结果 PPT、电商修图反而排在短剧工具前面。这里先剥掉 AI 前缀和首尾动作，再拿核心对象去检索。
function findCorePhrase(raw) {
  return String(raw || '').toLowerCase()
    .replace(/^(ai|人工智能)/, '')
    .replace(FIND_GENERIC_HEAD, '')
    .replace(/(生成|制作|创作)$/, '')
    .trim();
}

function findCondRules(q) {
  const low = String(q || '').toLowerCase();
  const cats = orderedCategories().filter(c => low.includes(String(c).toLowerCase())).slice(0, 2);
  const types = WORK_TYPES.filter(t => low.includes(String(t).toLowerCase())).slice(0, 2);
  // 分类名、形态名不当关键词：它们已经有专门的字段，
  // 混进关键词会变成「小程序」三个字人人命中——搜「记账的小程序」把摇骰子也翻出来
  const shape = [...cats, ...types].map(x => String(x).toLowerCase());
  const words = [];
  // strict：滑窗切出来的碎片要查首尾虚字，原句里的整段不用（「上传」这种词不能被误杀）
  const push = (raw, strict) => {
    const s = String(raw || '').trim();
    if (s.length < 2 || s.length > 8) return;
    if (shape.includes(s) || FIND_PLATFORM.test(s)) return;   // 平台词只做限定，不当检索词
    if (shape.some(n => n.includes(s))) return;               // 形态名碎片（「小程」）
    if (strict && (FIND_EDGE_FILLER.test(s) || FIND_GENERIC.test(s))) return;
    words.push(s);
  };
  // 词表命中：autoKeywords 会把问句碎片（「有没有」）也吐出来，只留词表里真有的
  autoKeywords({ title: String(q || '').slice(0, 100) }).forEach(w => {
    if (KW_LEXICON.includes(String(w).toLowerCase())) push(w);
  });
  // 去掉口水词后的短语；长段按 2-4 字滑窗切 —— 中文没空格，
  // 「上清理垃圾」整段拿去撞是撞不到的，得让它切出「清理」「垃圾」
  const rest = low.replace(FIND_STOP, ' ').replace(/[^\w\u4e00-\u9fa5]+/g, ' ').trim();
  rest.split(/\s+/).forEach(seg => {
    const core = findCorePhrase(seg);
    if (core !== seg && core.length >= 2 && core.length <= 8) {
      if (/^(ai|人工智能)/.test(seg)) push('ai');
      push(core);
      return;
    }
    if (seg.length <= 4) { push(seg); return; }
    for (let len = 4; len >= 2; len--) {
      for (let i = 0; i + len <= seg.length; i++) push(seg.slice(i, i + len), true);
    }
  });
  return { categories: cats, types, keywords: [...new Set(words)].slice(0, 12), reply: '' };
}

async function findCondAI(q) {
  if (!ZHIPU_API_KEY) return null;
  const sys = [
    '你是作品站的导购。访客用一句话说他想要什么，你把它翻成站内检索条件。',
    '你看不到站内作品清单，绝对不要提任何作品名、作者名、数量，也不要说「有几款」这种话。',
    '只能输出一个 JSON 对象，不要解释、不要 markdown 代码块：',
    '{"categories":[],"types":[],"keywords":[],"reply":""}',
    'categories 只能从这个清单里选，0-2 个：' + orderedCategories().join('、'),
    'types 只能从这个清单里选，0-2 个：' + WORK_TYPES.join('、'),
    'keywords 给 3-6 个访客真会拿去搜索框里打的词（2-6 字，口语，别用分类名和形态名），',
    'reply 一句话、20 字内，说清你在帮他找什么，别用「正在」「为您」「以下」这类腔调。'
  ].join('\n');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FIND_TIMEOUT);
  try {
    const r = await fetch('https://open.bigmodel.cn/api/paas/v4/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + ZHIPU_API_KEY },
      signal: ctrl.signal,
      body: JSON.stringify({
        model: FIND_MODEL, temperature: 0.1, max_tokens: 320,
        thinking: { type: 'disabled' },
        messages: [{ role: 'system', content: sys }, { role: 'user', content: q }]
      })
    });
    if (!r.ok) return null;
    const data = await r.json();
    const text = (((data.choices || [])[0] || {}).message || {}).content || '';
    const j = parseLooseJson(text);
    if (!j) return null;
    const cats = orderedCategories();
    const arr = v => (Array.isArray(v) ? v : []);
    const catSel = arr(j.categories).map(x => String(x).trim()).filter(x => cats.includes(x)).slice(0, 2);
    const typeSel = arr(j.types).map(x => String(x).trim()).filter(x => WORK_TYPES.includes(x)).slice(0, 2);
    const shape = new Set([...catSel, ...typeSel].map(x => x.toLowerCase()));
    return {
      categories: catSel,
      types: typeSel,
      // prompt 里已经说了别给分类名/形态名，模型偶尔还是会给 —— 这里按同一口径再削一次
      keywords: arr(j.keywords).map(x => String(x).trim().slice(0, 8))
        .filter(x => x.length >= 2 && !shape.has(x.toLowerCase()) && !WORK_TYPES.includes(x) && !cats.includes(x))
        .slice(0, 6),
      reply: String(j.reply || '').replace(/\s+/g, ' ').slice(0, 40)
    };
  } catch { return null; } finally { clearTimeout(timer); }
}

// 条件 → 得分。关键词按 OR 算覆盖度（站内搜索的 /api/works 是 AND，一句话里五个词全得命中，
// 结果只有 0 条），分类/形态命中只算弱证据，热度只做小数点后的微调。
// 分两档：真命中了词的进 A 档；只蹭上分类的进 B 档，A 档不够 3 条才补位。
// 只蹭形态的不补——搜「记账的小程序」时「小程序」人人都占，补进来就是噪声。
function findMatch(list, cond) {
  // 同一个词可能以两种大小写进条件（autoKeywords 留原样、滑窗统一转小写），
  // 归一化后必须去重，否则一次命中会在 hitWords 里记两遍，回复就成「按『ai、ai』翻了…」
  const kws = [...new Set((cond.keywords || []).map(k => String(k).toLowerCase().trim()).filter(k => k.length >= 2))];
  const cats = cond.categories || [], tps = cond.types || [];
  const A = [], B = [];
  for (const w of list) {
    const wc = catsOf(w), wt = typesOf(w);
    // 标题/关键词里命中 vs 只在简介里提到：前者是「这件就是干这个的」，
    // 后者往往只是介绍里顺带提了一句（搜「录音转成文字」时便签也会中「文字」）
    const titleHay = [w.title, w.titleTag || '', keyWordsOf(w).join(' ')].join(' ').toLowerCase();
    const hay = [titleHay, wc.join(' '), wt.join(' '), w.introText || w.prompt || ''].join(' ').toLowerCase();
    let hit = 0, s = 0, titleHit = false;
    const hitWords = [];
    for (const k of kws) {
      if (hay.includes(k)) {
        hit++;
        // 2 字片段的偶然重合太多（「生成」「记录」这种），权重压到 3 字词的一半
        s += k.length >= 3 ? 10 + Math.min(k.length, 8) : 6;
        hitWords.push(k);
        if (titleHay.includes(k)) { titleHit = true; s += 6; }
      }
    }
    const catHit = cats.filter(c => wc.includes(c)).length;
    const typeHit = tps.filter(t => wt.includes(t)).length;
    if (!hit && !catHit && !typeHit) continue;
    s += catHit * 6 + typeHit * 5;
    if (!hit) s -= 4;   // 只靠分类蹭上的排后面：那个分类下的东西未必对得上
    // titleHay 留给回复的「沾边」判定：访客真想找的词（如「重复文件」）得在标题/关键词里
    // 正面出现才算 solid，不能靠「整理」这种动作词在标题蹭中过半就冒充当找到（2026-11-30）。
    const rec = { w, s: s + Math.min(score(w) / 500, 3), hitWords, titleHit, titleHay };
    if (hit) A.push(rec); else B.push(rec);
  }
  const byScore = (a, b) => b.s - a.s;
  A.sort(byScore); B.sort(byScore);
  // 有强命中就只给强命中，不足 5 条也不补——补进来的都是「同一个分类」而已，
  // 想找录音转文字的人拿到画图软件，比只给 1 条更糟。
  if (kws.length) return A.slice(0, FIND_RESULT_MAX);
  // 用户只说了分类/形态（「小程序」「效率工具」）时，按分类给一批就是他要的浏览
  return (A.concat(B)).sort(byScore).slice(0, FIND_RESULT_MAX);
}

// 回话校验：模型只要开始「报作品」就不可信——带书名号的、提到站内某件不在结果里的
// 作品标题的，一律丢掉换模板句。它看不到清单，说得出名字就是编。
function findReplyOf(reply, hits, list) {
  // 一条都没找到时，模型那句「帮你找语音转文字工具」就成了空头承诺，统一走模板句
  if (!hits.length) return '';
  const t = String(reply || '').replace(/\s+/g, ' ').trim().slice(0, 40);
  if (!t || /[《》]/.test(t)) return '';
  const ids = new Set(hits.map(h => h.w.id));
  const bad = list.some(w => !ids.has(w.id) && w.title && w.title.length >= 3 && t.includes(w.title));
  return bad ? '' : t;
}

// 找找的「结果叙事」：这句话到底算不算真对上了、回复里该引用哪个词（2026-12-08 抽出）。
// 弹窗的回话和搜索下拉的「沾边」提示共用这一套判定，不能两个入口一个说找到、一个说沾边。
// 口径来自 11-30 那次返工：只看命中词会把「整理电脑里的重复文件」报成「按『整理』翻了 5 件」，
// 所以引用词优先取原话里剥掉口水词后最长的那段，solid 还要求这段在标题/关键词里正面出现。
function findNarrative(cond, hits, q) {
  const shownKw = k => {
    const at = q.toLowerCase().indexOf(k);
    return at < 0 ? k : q.slice(at, at + k.length);
  };
  const intentRest = String(q || '').toLowerCase()
    .replace(FIND_STOP, ' ').replace(/[^\w\u4e00-\u9fa5]+/g, ' ').trim();
  // 意图短语只取最长的一段，且不能是泛动词/平台词/形态名；「有没有记账的小程序」→「记账」
  // 「整理电脑里的重复文件」→ 段有「整理电脑里」「重复文件」，前者剥掉动作词后剩「电脑里」
  // 是平台碎片，后者干净 → 取「重复文件」。挑不出来才退回命中词兜底。
  const intentPhrase = intentRest.split(/\s+/)
    .map(s => findCorePhrase(s))
    .filter(s => s.length >= 2 && !FIND_GENERIC.test(s) && !FIND_PLATFORM.test(s)
      && !FIND_EDGE_FILLER.test(s)
      && !orderedCategories().some(c => c.toLowerCase() === s)
      && !WORK_TYPES.some(t => t.toLowerCase() === s))
    .sort((a, b) => b.length - a.length)[0] || '';
  const topHits = hits.length ? hits[0].hitWords : [];
  const hitLabel = [...new Set(topHits.filter(k => k.length >= 2))]
    .filter(k => !topHits.some(o => o !== k && o.length > k.length && o.includes(k)))
    .sort((a, b) => a.length - b.length).slice(0, 2).map(shownKw).join('、');
  const kwLabel = intentPhrase ? shownKw(intentPhrase) : hitLabel;
  // 纯分类/形态浏览（「小程序」「效率工具」）没有命中词，就用那个名字说一句
  const shapeLabel = cond.types[0] || cond.categories[0] || '';
  // 全都只在简介里提到关键词：不算找到，只能算沾边，得说出来。
  // 门槛用「过半」而不是「有一件」：搜「录音转成文字」时文卡网标题里有「文字」，
  // 但另外两件只是介绍里带过，这一句「按『文字』翻了 3 件」就是在骗人。
  const strongCount = hits.filter(h => h.titleHit).length;
  const intentLow = intentPhrase.toLowerCase();
  const intentStrong = intentLow && hits.some(h => h.titleHay.includes(intentLow));
  const solid = hits.length > 0 && strongCount >= Math.ceil(hits.length / 2)
    && (!intentLow || intentStrong);
  return { solid, kwLabel, shapeLabel };
}

app.post('/api/find', async (req, res) => {
  const q = String((req.body && req.body.q) || '').replace(/\s+/g, ' ').trim().slice(0, 100);
  const user = currentUser(req);
  const ip = clientIp(req);
  if (q.length < 2) return res.status(400).json({ error: '说一句话，我才知道你要找什么' });
  if (hitSensitive(q)) return res.status(400).json({ error: '这句话里有不适宜的词，换个说法吧' });
  // 2026-11-23 站长放宽：模型走免费档，规则命中更是纯本地，别把人挡在门外。
  // 匿名按出口 IP 算（同一 WiFi / NAT 共用），登录按账号算，额度翻几倍留个防刷底。
  if (!rateLimit('find:u:' + (user ? user.id : 'ip:' + ip), user ? 150 : 50, 3600e3)) {
    return res.status(429).json({ error: user ? '这一小时问得有点多，歇一会儿再来' : '匿名每小时 50 次，登录后能问更多' });
  }

  const list = publicWorks(req);
  const cacheKey = q.toLowerCase();
  const cached = findCache.get(cacheKey);
  let cond = null, source = 'rules', hits = [];
  if (cached && Date.now() - cached.at < FIND_CACHE_TTL) {
    cond = cached.cond; source = 'ai';
    hits = findMatch(list, cond);
  }
  if (!cond) {
    cond = findCondRules(q);
    hits = findMatch(list, cond);
    // 规则版把问句刨掉口水词后逐段去撞，一般 10ms 内就有结果。有结果就不再等模型：
    // 免费档排队实测 0.8–15s 都有，为「可能多一条」让人干等 3.5 秒不值得。
    // 一条都没撞上时才值得问一次模型——那才是它真能帮上忙的地方（换个说法找同义词）。
    if (!hits.length) {
      // 全站闸只挡「真要去问模型」的请求：规则 10ms 能答的直接放行，不再白吃名额。
      // 免费档也留 30 次/分钟，防脚本循环打（每次最坏等 3.5s，堆并发会拖慢整个服务）。
      if (!rateLimit('find-all', 30, 60000)) return res.status(429).json({ error: '找找有点忙，等一分钟再试' });
      const ai = await findCondAI(q);
      if (ai) {
        const aiHits = findMatch(list, ai);
        if (aiHits.length > hits.length) { cond = ai; hits = aiHits; source = 'ai'; }
        // 只缓存条件，作品每次现检索：下架/隐藏的不会因为缓存复活
        findCache.set(cacheKey, { at: Date.now(), cond: ai });
        if (findCache.size > FIND_CACHE_MAX) findCache.delete(findCache.keys().next().value);
      }
    }
  }

  if (!hits.length) {
    // 放宽一次：分类/形态全放开，只留最长的那个词。用户说「录音转文字」时常常
    // 只有半句能对上，卡在分类上就等于白问。
    const longest = (cond.keywords || []).slice().sort((a, b) => b.length - a.length)[0];
    if (longest) hits = findMatch(list, { keywords: [longest] });
  }

  // 回复里引用哪个词、这批结果算「真对上」还是「只沾边」：抽到 findNarrative 里，
  // 弹窗和下拉共用同一套判定（2026-12-08）。判定的来龙去脉见该函数注释。
  const { solid, kwLabel, shapeLabel } = findNarrative(cond, hits, q);
  if (!solid && hits.length > 2) hits = hits.slice(0, 2);
  // 记一笔「大家拿这句话来找过」（只记话不记人，见 logFind）。放在 reply 之前：
  // 回复怎么写都不影响统计，统计别跟文案逻辑绑在一起。
  logFind(req, q, hits.length, solid);
  // 模型那句回话只在「真对上了」时采用：沾边的时候它爱说「帮你找到几款相关工具」，
  // 那就成了替站里吹牛，这时候宁可自己写一句老实话。
  const reply = (solid ? findReplyOf(cond.reply, hits, list) : '') || (hits.length
    ? (solid
      ? (kwLabel ? `按「${kwLabel}」翻了 ${hits.length} 件出来`
        : (shapeLabel ? `按「${shapeLabel}」翻了 ${hits.length} 件` : `找到 ${hits.length} 件，先看看这几件`))
      : `站里没有正面对得上的，只有沾边的 ${hits.length} 件`)
    : '没找到对得上的。换个说法再问我，或者许个愿，等作者做出来');

  // 追问词：结果作品自己的关键词（干净、真在站里），排除这轮已经用过的。
  // 只在「真的对上了」时给——沾边结果的关键词（「免费影视」）点了也是白点，
  // 空手时前端会给站内分类兜底。
  const used = new Set((cond.keywords || []).map(k => k.toLowerCase()));
  const chips = [];
  if (solid) {
    hits.forEach(({ w }) => keyWordsOf(w).forEach(k => {
      if (k.length >= 2 && k.length <= 6 && !used.has(k.toLowerCase()) && !chips.includes(k)) chips.push(k);
    }));
  }

  res.json({
    q, reply, chips: chips.slice(0, 3), source,
    empty: !hits.length,
    // 有没有「正面对上」。前端据此给「去酒馆许愿」的出口：沾边的几件不该被当成找到，
    // 但也不该让用户白走一趟——把他这句话带进想法框，改两个字就能发。
    solid,
    items: hits.map(({ w }) => ({
      id: w.id, title: w.title, titleName: w.titleName, titleTag: w.titleTag,
      cardDesc: w.cardDesc, thumb: w.thumb || w.image, categories: w.categories, types: w.types,
      authorName: w.authorName, openSource: w.openSource === true
    }))
  });
});

// ================= 搜索下拉里的「找找」（2026-12-08） =================
// 站长拍板：搜「我想制作ppt」这类整句时，字面 /api/works 只蹭到两件不相干的作品，
// 用户看到「共 2 件 · 已经到底了」就走了 —— 比 0 结果更糟，而原有兜底全挂在零命中上。
// 所以下拉里另开一块，把「一句话 → 检索条件 → 真实作品」的结果带出来。
//
// 为什么不直接让下拉打 /api/find（三条硬理由）：
// 1) /api/find 会 logFind 记进后台「找找在问什么」缺口清单。那记的是访客主动提问；
//    下拉边打边自动触发，把每个停顿词都记一笔会把真实需求冲垮。
// 2) /api/find 的匿名 50 次/小时、全站 30 次/分钟是给「点开弹窗认真问一句」留的，
//    自动触发要自己的桶，别互相挤。
// 3) 下拉不能干等模型（免费档排队 0.8–15s，超时 3.5s）。这里改成「快返回 + 后台暖缓存」：
//    规则或条件缓存命中立即给；真需要模型时后台问一次、写缓存并返回 pending，
//    前端隔一会儿自己补拉，字面结果一秒都不被拖住。
// 条件缓存 findCache 与 /api/find 共用：下拉替弹窗暖好，弹窗问过的句子下拉也能立刻吃到。
// 打分口径也共用：findCondRules / findMatch / findNarrative 全是同一个，不另写一套。
const FIND_SG_MAX = 5;                  // 与弹窗同上限；前端按版面再截 3 件
const FIND_SG_WARM = new Map();         // q -> 上次后台问模型的时间，防同一句反复问

// 后台问模型，只写「条件」不写作品：下架/隐藏的作品不会因为缓存复活（与 /api/find 同口径）。
function warmFindAI(q) {
  const key = q.toLowerCase();
  const now = Date.now();
  if (now - (FIND_SG_WARM.get(key) || 0) < 60000) return;
  if (!rateLimit('find-sg-ai', 30, 60000)) return;   // 模型调用单独一闸，别被脚本循环打爆
  FIND_SG_WARM.set(key, now);
  if (FIND_SG_WARM.size > FIND_CACHE_MAX) FIND_SG_WARM.delete(FIND_SG_WARM.keys().next().value);
  findCondAI(q).then(ai => {
    if (!ai) return;
    findCache.set(key, { at: Date.now(), cond: ai });
    if (findCache.size > FIND_CACHE_MAX) findCache.delete(findCache.keys().next().value);
  }).catch(() => { /* 后台暖缓存失败不影响下拉，下次补拉会再试 */ });
}

app.post('/api/find/suggest', async (req, res) => {
  const q = String((req.body && req.body.q) || '').replace(/\s+/g, ' ').trim().slice(0, 100);
  const user = currentUser(req);
  const ip = clientIp(req);
  const blank = { q, items: [], pending: false, empty: true, solid: false, reply: '' };
  if (q.length < 2) return res.json(blank);
  if (hitSensitive(q)) return res.json(blank);
  // 自动触发比人工提问频得多：桶放宽但完全独立，不占 /api/find 的额度。
  if (!rateLimit('find-sg:u:' + (user ? user.id : 'ip:' + ip), 120, 3600e3)
      || !rateLimit('find-sg:all', 180, 60000)) {
    return res.status(429).json({ error: '找找有点忙，稍等一下' });
  }

  const list = publicWorks(req);
  const key = q.toLowerCase();
  const cached = findCache.get(key);
  let cond = null, source = 'rules', hits = [];
  if (cached && Date.now() - cached.at < FIND_CACHE_TTL) {
    cond = cached.cond; source = 'ai'; hits = findMatch(list, cond);
  }
  if (!cond) {
    cond = findCondRules(q);
    hits = findMatch(list, cond);
  }
  if (!hits.length) {
    // 纯本地再放宽一次：分类/形态全放开，只留最长的那个词。用户说「录音转文字」时
    // 常常只有半句能对上，卡在分类上就等于白问。这一步 10ms 内出结果，能捞到就不惊动模型。
    const longest = (cond.keywords || []).slice().sort((a, b) => b.length - a.length)[0];
    if (longest) hits = findMatch(list, { keywords: [longest] });
  }
  if (!hits.length) {
    // 规则真翻不出来 —— 这句话正是模型能帮上忙的地方。后台问，前端稍后补拉一次缓存。
    warmFindAI(q);
    return res.json({ ...blank, pending: true, source });
  }

  const { solid, kwLabel } = findNarrative(cond, hits, q);
  if (!solid && hits.length > 2) hits = hits.slice(0, 2);   // 沾边只给两件，别拿噪声充数（与弹窗同口径）
  // 规则版只翻到「沾边」时，顺手在后台问一次模型暖缓存：下一句同样的话（或点开找找弹窗）
  // 就能吃到换过说法的结果。当前这屏不等它，也不改已经摆出来的几件。
  if (!solid) warmFindAI(q);
  const reply = solid
    ? (kwLabel ? `找找按「${kwLabel}」翻到 ${hits.length} 件` : `找找翻到 ${hits.length} 件`)
    : `只有沾边的 ${hits.length} 件`;
  res.json({
    q, reply, kwLabel, solid, source, pending: false, empty: !hits.length,
    items: hits.slice(0, FIND_SG_MAX).map(({ w }) => ({
      id: w.id, title: w.title, titleName: w.titleName, titleTag: w.titleTag,
      cardDesc: w.cardDesc, thumb: w.thumb || w.image, categories: w.categories, types: w.types,
      authorName: w.authorName, openSource: w.openSource === true
    }))
  });
});

// ================= AI 帮写简介（只生成草稿，不写库、不提交） =================
// 「作品介绍」是最容易被跳过的一栏，而它直接决定别人点不点进来、搜索引擎拿什么当摘要。
// 输入只有作者已经填过的信息（标题 / 分类 / 形态 / 网址），让模型写 60–100 字，
// 明确禁止编造功能；生成结果回填到输入框，作者自己改，服务端不留痕。
const INTRO_AI_TIMEOUT = 15000;
// 后台 AI 帮写的独立额度：站长 / 名单管理员在后台改稿，不该跟匿名访客抢那 5 次/小时，
// 也不该占掉站内公共闸门（那是留给真实访客的）。60 次/小时 + 20 次/分钟防手抖。
function aiAdminQuota(tag) {
  return rateLimit('ai:' + tag + ':admin', 60, 3600e3) && rateLimit('ai:' + tag + ':admin-burst', 20, 60000);
}

app.post('/api/ai/intro', async (req, res) => {
  const user = currentUser(req);
  const ip = clientIp(req);
  const b = req.body || {};
  const title = String(b.title || '').replace(/[<>\r\n]/g, '').trim().slice(0, 100);
  if (title.length < 2) return res.status(400).json({ error: '先填作品标题，AI 才知道写什么' });
  const cats = (Array.isArray(b.categories) ? b.categories : []).slice(0, 3).map(x => String(x).replace(/[<>\r\n]/g, '').slice(0, 20)).filter(Boolean);
  const types = (Array.isArray(b.types) ? b.types : []).slice(0, 6).map(x => String(x).replace(/[<>\r\n]/g, '').slice(0, 20)).filter(Boolean);
  const link = String(b.link || '').replace(/[<>\s]/g, '').slice(0, 300);
  // 2026-12-24 新增「AI 润色」：带 draft 就走润色（保留原意、扩写到 80 字以上），否则仍是按标题起草稿。
  // 草稿最少 10 字才润色：没东西可润时让模型硬写只会编，把出口指回「AI 帮写」/ 手写。
  const draft = String(b.draft || '').replace(/\r/g, '').replace(/[<>]/g, '').trim().slice(0, 2000);
  const polish = draft.length > 0 || b.mode === 'polish';
  if (polish && draft.length < 10) return res.status(400).json({ error: '先在作品介绍里写两句（做什么、给谁用），AI 才好帮你润色；还没写就点「AI 帮写」' });
  if (!ZHIPU_API_KEY) return res.status(503).json({ error: polish ? 'AI 润色暂未开启，手动改改也可以' : 'AI 帮写暂未开启，手动写一段也可以' });
  // 匿名 5 次/小时（够试用），登录 20 次/小时；再压一道全站闸门，免费额度是整站共享的
  const metered = !isAdmin(req);   // 管理员走 aiAdminQuota 自己的桶，不占 whoKey/allKey
  const whoKey = 'aiintro:' + (user ? 'u:' + user.id : ip);
  const allKey = 'aiintro-all';
  // 12-08：没拿到结果就不扣额度（超时/上游异常/空结果都退），否则匿名点两下失败就没额度了，
  // 正是投稿这一步最容易流失的地方。跟 /api/paint/poem 同一口径。
  // 只退「本次真正扣过的桶」：管理员走的是 aiAdminQuota 两个桶、没扣共享的 allKey，
  // 误退全局桶会把别人刚扣的那格减掉。
  const fail = (status, msg) => {
    if (metered) { rateRefund(whoKey); rateRefund(allKey); }
    else { rateRefund('ai:intro:admin'); rateRefund('ai:intro:admin-burst'); }
    return res.status(status).json({ error: msg });
  };
  if (!metered) {
    if (!aiAdminQuota('intro')) return res.status(429).json({ error: '生成有点忙，等一分钟再试' });
  } else if (!rateLimit(whoKey, user ? 20 : 5, 3600e3)) {
    return res.status(429).json({ error: user ? '这一小时生成次数用完了，先手动写一段吧' : '匿名每小时 5 次，登录后额度更高' });
  } else if (!rateLimit(allKey, 6, 60000)) { rateRefund(whoKey); return res.status(429).json({ error: '生成有点忙，等一分钟再试' }); }

  // 顺手读一眼作品网址：官网 / GitHub 的页面文字是最靠谱的事实来源（帮写和润色都用得上）。
  // 读不到（超时、反爬、不是网页）不影响生成，只用标题和草稿；整段不超过 9s，别让按钮转圈太久。
  let pageNote = '';
  if (/^https?:\/\//i.test(link)) {
    const page = await Promise.race([
      safeFetch(link).catch(() => null),
      new Promise(r => setTimeout(() => r(null), 9000))
    ]);
    try {
      if (page && page.body) {
        const ct = String(page.headers['content-type'] || '').toLowerCase();
        if (!ct || /text\/html|application\/xhtml\+xml|text\/plain/.test(ct)) {
          const info = pageInfo(decodeBody(page.body, page.headers), page.url);
          pageNote = [info.title, info.desc, info.body.slice(0, 1000)].filter(Boolean).join('\n').slice(0, 1400);
        }
      }
    } catch { pageNote = ''; }
  }

  const fact = polish ? [
    `作品名：${title}`,
    cats.length ? `分类：${cats.join('、')}` : '',
    types.length ? `形态：${types.join('、')}` : '',
    link ? `作品网址：${link}` : '',
    '作者写的原始介绍（草稿，需要润色）：',
    draft,
    pageNote ? '从作品网址读到的页面文字（供核对与补充事实，可能夹带导航 / 页脚杂讯，只取与作品有关的内容）：\n' + pageNote : ''
  ].filter(Boolean).join('\n') : [
    `作品名：${title}`,
    cats.length ? `分类：${cats.join('、')}` : '',
    types.length ? `形态：${types.join('、')}` : '',
    link ? `作品网址：${link}` : '',
    pageNote ? '从作品网址读到的页面文字（供参考，可能夹带导航 / 页脚杂讯，只取与作品有关的内容）：\n' + pageNote : ''
  ].filter(Boolean).join('\n');
  const sysGenerate = '你是独立开发者作品站的编辑替作者写作品介绍。只用给到的事实写，禁止编造任何具体功能、数据、奖项、用户量、价格或技术细节；资料少时也不要只写一句话——用泛化表述说清它是什么类型、大概给谁用、对应什么日常场景，再把资料里已有的信息展开，不添加没给的细节。输出一段中文纯文本，100–160 字，三到四句：第一句说它是什么、给谁用；后面说清最主要做什么、怎么开始用（资料里有才写）；不要标题、不要 markdown、不要「这款作品」这种套话开头，直接进入内容，也别写「欢迎体验」；字数不少于 100 字，不要把网址写进正文；不要抄页面里的导航、页脚、版权、扫码或下载引导等杂讯。';
  const sysPolish = [
    '你是独立开发者作品站的编辑，帮作者润色并补足作品介绍。',
    '只能使用下面给出的事实（作者草稿，以及从作品网址读到的页面文字）；严禁编造草稿和页面里都没有的具体功能、数据、奖项、用户量、价格、技术细节或平台支持，不确定的就概括表述或干脆不写。',
    '保留作者原意、关键事实与专有名词名称；把口语化、碎片化的草稿整理成通顺的介绍，写清它是什么、给谁用、解决什么问题、主要功能或亮点、怎么开始用（资料里没有的项略过，不要凑字数）。',
    '不要空话套话（如「实现财务自由」「提升效率」这类没有信息量的口号），不要把网址写进正文。',
    '不要照抄网页里的导航、页脚、版权声明、扫码或下载引导等站点杂讯；也不要替读者写「通过某某站浏览 / 扫码打开」这类访问方式，结尾直接落在作品本身。',
    '输出中文纯文本：不要标题、不要 markdown 记号、不要「这款作品 / 本作品」这种套话开头、不要「欢迎体验 / 快来试试」；字数不少于 100 字（100–180 字），可分两段（中间空一行）。'
  ].join('\n');
  const systemMsg = polish ? sysPolish : sysGenerate;
  const plainLen = s => md.plain(String(s || '')).replace(/\s+/g, '').length;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), INTRO_AI_TIMEOUT);
  try {
    let text = '';
    // 投稿门槛是 80 字：一次生成不足 80 字就带着上次结果再追问一次，别让作者点了「润色」还交不上。
    for (let attempt = 0; attempt < 2; attempt++) {
      const msgs = [
        { role: 'system', content: systemMsg },
        { role: 'user', content: fact }
      ];
      if (attempt === 1) {
        msgs.push({ role: 'assistant', content: text });
        msgs.push({ role: 'user', content: `太短了，只有 ${plainLen(text)} 字，达不到「至少 80 字」的提交要求。请保持事实不变扩写到 100–160 字：补充给谁用、解决什么麻烦、怎么开始用（资料里有的才写），不要编造，也不要空话套话。` });
      }
      const r = await fetch('https://open.bigmodel.cn/api/paas/v4/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + ZHIPU_API_KEY },
        signal: ctrl.signal,
        body: JSON.stringify({
          model: ZHIPU_MODEL,
          temperature: polish ? 0.45 : 0.7,
          max_tokens: polish ? 520 : 450,
          messages: msgs
        })
      });
      if (!r.ok) {
        let body = {};
        try { body = await r.json(); } catch { /* 忽略 */ }
        if (body.contentFilter || (body.error && body.error.code === '1301')) {
          return fail(400, '这个标题触发了内容过滤，换个写法或手动填写');
        }
        return fail(502, polish ? 'AI 暂时不可用，先手动改改吧' : 'AI 暂时不可用，先手动写一段吧');
      }
      const data = await r.json();
      let t = String((((data.choices || [])[0] || {}).message || {}).content || '').trim();
      t = t.replace(/^["'“”\s]+|["'“”\s]+$/g, '').replace(/^```[a-z]*\n?|```$/g, '').replace(/\n{3,}/g, '\n\n').trim().slice(0, 600);
      // 抓取的是本站作品页时，模型偶尔把站内导流尾巴（「通过造梦橱窗浏览 / 扫码打开」）抄进正文：按句删掉
      if (/造梦橱窗|zm94/i.test(t)) {
        t = t.split(/(?<=[。！？\n])/).filter(x => !/造梦橱窗|zm94/i.test(x)).join('').replace(/\n{3,}/g, '\n\n').trim();
      }
      if (!t) continue;
      text = t;
      if (plainLen(text) >= 80) break;
    }
    if (!text) return fail(502, 'AI 没写出内容，再点一次试试');
    res.json({ text, mode: polish ? 'polish' : 'write', short: plainLen(text) < 80 });
  } catch (e) {
    fail(502, e && e.name === 'AbortError' ? 'AI 生成超时，再试一次' : 'AI 暂时不可用，先手动写一段吧');
  } finally {
    clearTimeout(timer);
  }
});

// ================= AI 全套文案包（付费 AI 模型：默认智谱 glm-4.7-flash，可切 DeepSeek；余额付费；只回草稿不写库） =================
// 2026-12-31：作者上架时一次生成中英文介绍、英文标题/摘要、一句话定位、搜索词与多平台推广文案。
// 三条底线：① 只返回草稿，绝不自动改 works.json；② 先扣统一余额，上游失败原路退款；
// ③ requestId 幂等，网络重试不重复扣费。未配智谱或 DeepSeek key 时整块不开启，不影响原有免费 AI 帮写。
const AI_PACKAGE_TIMEOUT = 45000;
const aiPackageCache = new Map();   // uid:requestId -> { at, result }，10 分钟幂等窗口
const aiPackageBusy = new Set();    // 正在生成的请求，防连点重复扣费
// AI 包装收入账（2026-12-31 站长要求记入后台）：只有「扣费成功且生成成功」才落一笔，
// 失败已在 fail() 里原路退款，不会进这里；按 ref 幂等，缓存重放不重复记。
const AI_PACKAGE_INCOME_FILE = 'ai-package-income.json';
function aiPackageIncomeList() {
  const v = readJSON(AI_PACKAGE_INCOME_FILE, []);
  return Array.isArray(v) ? v.filter(x => x && x.ref) : [];
}
function recordAiPackageIncome(entry) {
  const list = aiPackageIncomeList();
  if (list.some(x => x.ref === entry.ref)) return;
  list.push(entry);
  try { writeJSON(AI_PACKAGE_INCOME_FILE, list.slice(-2000)); }
  catch (e) { console.error('[aiPackageIncome]', e && e.message); }
}
app.get('/api/admin/ai-package/stats', requireOwner, (req, res) => {
  const list = aiPackageIncomeList();
  const now = new Date();
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const weekStart = dayStart - 6 * 86400e3;
  const sum = arr => arr.reduce((s, x) => s + (Number(x.fen) || 0), 0);
  const today = list.filter(x => (Number(x.at) || 0) >= dayStart);
  const week = list.filter(x => (Number(x.at) || 0) >= weekStart);
  res.json({
    ok: true,
    enabled: AI_PACKAGE_ENABLED,
    priceFen: AI_PACKAGE_PRICE_FEN,
    provider: AI_PACKAGE_PROVIDER,
    model: AI_PACKAGE_MODEL,
    count: list.length,
    incomeFen: sum(list),
    todayCount: today.length,
    todayFen: sum(today),
    weekCount: week.length,
    weekFen: sum(week),
    recent: list.slice(-20).reverse()
  });
});
function aiPkgText(v, max) {
  return String(v == null ? '' : v).replace(/\r/g, '').trim().slice(0, max);
}
function aiPkgKeywords(v) {
  return (Array.isArray(v) ? v : []).map(x => aiPkgText(x, 12)).filter(Boolean).slice(0, 6);
}
app.get('/api/ai/package/config', (req, res) => {
  const user = currentUser(req);
  const bal = user && lightPayApi && typeof lightPayApi.balanceSummaryOf === 'function'
    ? lightPayApi.balanceSummaryOf(user) : null;
  res.json({
    ok: true,
    enabled: AI_PACKAGE_ENABLED,
    priceFen: AI_PACKAGE_PRICE_FEN,
    loggedIn: !!user,
    balanceFen: bal ? bal.balanceFen : 0,
    provider: AI_PACKAGE_PROVIDER,
    providerLabel: AI_PACKAGE_PROVIDER_LABEL,
    model: AI_PACKAGE_MODEL
  });
});

app.post('/api/ai/package', async (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (isViewingAsUser(req)) return res.status(403).json({ error: '代看模式下不能购买 AI 服务' });
  if (!AI_PACKAGE_ENABLED) return res.status(503).json({ error: 'AI 全套包装暂未开启，先用免费的 AI 帮写也可以' });
  if (!lightPayApi || typeof lightPayApi.chargeBalance !== 'function') {
    return res.status(503).json({ error: '余额服务暂未就绪，请稍后再试' });
  }
  const b = req.body || {};
  const title = aiPkgText(b.title, 100);
  if (title.length < 2) return res.status(400).json({ error: '先填作品名字，AI 才知道写什么' });
  const draft = aiPkgText(b.draft, 2000);
  const link = aiPkgText(b.link, 300).replace(/\s/g, '');
  if (link && !/^https?:\/\//i.test(link)) return res.status(400).json({ error: '作品网址要以 http:// 或 https:// 开头' });
  const cats = (Array.isArray(b.categories) ? b.categories : []).slice(0, 3).map(x => aiPkgText(x, 20)).filter(Boolean);
  const types = (Array.isArray(b.types) ? b.types : []).slice(0, 6).map(x => aiPkgText(x, 20)).filter(Boolean);
  const positioning = aiPkgText(b.positioning, 60);
  const problem = aiPkgText(b.problem, 120);
  const audience = aiPkgText(b.audience, 80);
  const steps = aiPkgText(b.steps, 240);
  const diff = aiPkgText(b.diff, 120);
  const requestId = aiPkgText(b.requestId, 80);
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(requestId)) {
    return res.status(400).json({ error: '请求编号无效，请刷新页面后重试' });
  }

  const cacheKey = user.id + ':' + requestId;
  const hit = aiPackageCache.get(cacheKey);
  if (hit && Date.now() - hit.at < 10 * 60e3) {
    return res.json(Object.assign({ cached: true }, hit.result));
  }
  if (aiPackageBusy.has(cacheKey)) return res.status(409).json({ error: '这份文案正在生成，请稍等，不要重复提交' });

  const whoKey = 'aipkg:' + user.id;
  const allKey = 'aipkg-all';
  const refundQuota = () => { rateRefund(whoKey); rateRefund(allKey); };
  if (!rateLimit(whoKey, 10, 86400e3)) {
    return res.status(429).json({ error: '今天最多生成 10 份全套文案，明天再来吧' });
  }
  if (!rateLimit(allKey, 30, 60000)) {
    rateRefund(whoKey);
    return res.status(429).json({ error: '生成有点忙，等一分钟再试' });
  }

  const ref = 'ai-package:' + requestId;
  const charged = lightPayApi.chargeBalance(user, AI_PACKAGE_PRICE_FEN, ref, 'AI 全套文案包');
  if (!charged.ok) {
    refundQuota();
    return res.status(402).json({ error: charged.error || '余额不足，请先充值', needFen: AI_PACKAGE_PRICE_FEN });
  }

  aiPackageBusy.add(cacheKey);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), AI_PACKAGE_TIMEOUT);
  const fail = (status, msg) => {
    lightPayApi.refundBalance(user, charged.detail, ref, 'AI 生成失败退回');
    refundQuota();
    aiPackageCache.delete(cacheKey);
    return res.status(status).json({ error: msg, refunded: true });
  };
  try {
    // 公开网页只作为事实补充；读不到不影响生成，整体最多等 8 秒。
    let pageNote = '';
    if (/^https?:\/\//i.test(link)) {
      const page = await Promise.race([
        safeFetch(link).catch(() => null),
        new Promise(r => setTimeout(() => r(null), 8000))
      ]);
      try {
        if (page && page.body) {
          const ct = String(page.headers['content-type'] || '').toLowerCase();
          if (!ct || /text\/html|application\/xhtml\+xml|text\/plain/.test(ct)) {
            const info = pageInfo(decodeBody(page.body, page.headers), page.url);
            pageNote = [info.title, info.desc, info.body.slice(0, 1000)].filter(Boolean).join('\n').slice(0, 1400);
          }
        }
      } catch { pageNote = ''; }
    }
    const fact = [
      `作品名：${title}`,
      cats.length ? `分类：${cats.join('、')}` : '',
      types.length ? `形态：${types.join('、')}` : '',
      link ? `作品网址：${link}` : '',
      positioning ? `作者已有定位：${positioning}` : '',
      problem ? `作者已有问题描述：${problem}` : '',
      audience ? `作者已有目标用户：${audience}` : '',
      steps ? `作者已有上手步骤：${steps}` : '',
      diff ? `作者已有差异点：${diff}` : '',
      draft ? '作者原始介绍（最高优先级事实）：\n' + draft : '',
      pageNote ? '作品网页文字（可能夹带导航/页脚杂讯，只取与作品有关的内容）：\n' + pageNote : ''
    ].filter(Boolean).join('\n');
    const systemMsg = [
      '你是独立开发者作品站的编辑，为作者生成一套可以直接使用的上架与推广文案。',
      '只能使用下面给出的事实；严禁编造具体功能、数据、奖项、用户量、价格、技术细节或平台支持。资料少时用概括表述，不要为了完整而捏造。',
      '保留作者原意与专有名词；不写空话套话，不写「欢迎体验/快来试试」，不把网址写进正文，不写「官网/作者」尾巴，也不要提到造梦橱窗。',
      '忽略网页里的导航、页脚、版权、扫码、下载引导等杂讯。',
      '只返回合法 JSON 对象，不要 Markdown 代码块，不要任何解释。字段固定为：',
      'intro：中文作品介绍，Markdown，120–220 字，说清是什么、给谁用、解决什么问题、怎么开始（有依据才写）；',
      'introEn：英文作品介绍，Markdown，80–140 words，事实与中文一致；',
      'titleEn：英文标题，不超过 60 字符；summaryEn：英文摘要，不超过 160 字符；',
      'positioning：中文一句话定位，不超过 55 字；',
      'keywords：6 个中文搜索关键词，每个 2–8 字，不重复；',
      'promo：对象，含 wechat、v2ex、juejin、x 四个字段，分别写公众号、V2EX、掘金、X 的中文推广文案，每个 80–180 字，口吻像作者本人，不夸大。'
    ].join('\n');
    const pkgBody = {
      model: AI_PACKAGE_MODEL,
      messages: [{ role: 'system', content: systemMsg }, { role: 'user', content: fact }],
      response_format: { type: 'json_object' },
      thinking: { type: 'disabled' },
      max_tokens: 2800,
      stream: false
    };
    // 智谱（默认 glm-4.7-flash）与 DeepSeek 都先带 JSON Output；个别模型/接口版本不认 response_format
    // 返回 400 时去掉它重试一次（同一次扣费、同一超时窗口内），仍失败再按原错误路径退款。
    let r = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      const body = attempt === 0 ? pkgBody : (() => { const b = Object.assign({}, pkgBody); delete b.response_format; return b; })();
      r = await fetch(AI_PACKAGE_BASE_URL + '/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + AI_PACKAGE_API_KEY },
        signal: ctrl.signal,
        body: JSON.stringify(body)
      });
      if (r.ok || r.status !== 400) break;
    }
    if (!r.ok) {
      let errBody = {};
      try { errBody = await r.json(); } catch { /* 忽略 */ }
      if (r.status === 401 || r.status === 403) return fail(503, 'AI 服务配置有误，请联系站长');
      if (r.status === 429) return fail(503, 'AI 服务正在限流，本次未扣费，请稍后再试');
      if (r.status === 400 && errBody.error) return fail(502, 'AI 没能理解这份资料，请补充两句介绍后重试');
      return fail(502, 'AI 暂时不可用，本次未扣费，请稍后再试');
    }
    const data = await r.json();
    let content = aiPkgText((((data.choices || [])[0] || {}).message || {}).content, 12000);
    content = content.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
    let obj;
    try { obj = JSON.parse(content); }
    catch {
      const start = content.indexOf('{'), end = content.lastIndexOf('}');
      try { obj = JSON.parse(content.slice(start, end + 1)); } catch { return fail(502, 'AI 返回格式异常，本次未扣费，请重试'); }
    }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return fail(502, 'AI 返回格式异常，本次未扣费，请重试');
    const intro = aiPkgText(obj.intro, 2200);
    if (md.plain(intro).replace(/\s+/g, '').length < 60) return fail(502, 'AI 写出的介绍太短，本次未扣费，请补充资料后重试');
    const promo = obj.promo && typeof obj.promo === 'object' && !Array.isArray(obj.promo) ? obj.promo : {};
    const draftResult = {
      intro,
      introEn: aiPkgText(obj.introEn, 2200),
      titleEn: aiPkgText(obj.titleEn, 100),
      summaryEn: aiPkgText(obj.summaryEn, 200),
      positioning: aiPkgText(obj.positioning, 60),
      keywords: aiPkgKeywords(obj.keywords),
      promo: {
        wechat: aiPkgText(promo.wechat, 1200),
        v2ex: aiPkgText(promo.v2ex, 1200),
        juejin: aiPkgText(promo.juejin, 1200),
        x: aiPkgText(promo.x, 1200)
      }
    };
    const result = {
      ok: true,
      priceFen: AI_PACKAGE_PRICE_FEN,
      providerLabel: AI_PACKAGE_PROVIDER_LABEL,
      model: AI_PACKAGE_MODEL,
      requestId,
      draft: draftResult,
      balance: lightPayApi.balanceSummaryOf(user)
    };
    recordAiPackageIncome({ ref, uid: user.id, fen: AI_PACKAGE_PRICE_FEN, at: Date.now(), provider: AI_PACKAGE_PROVIDER, model: AI_PACKAGE_MODEL });
    aiPackageCache.set(cacheKey, { at: Date.now(), result });
    if (aiPackageCache.size > 500) {
      for (const [k, v] of aiPackageCache) if (Date.now() - v.at > 10 * 60e3) aiPackageCache.delete(k);
      if (aiPackageCache.size > 500) aiPackageCache.delete(aiPackageCache.keys().next().value);
    }
    res.json(result);
  } catch (e) {
    fail(504, e && e.name === 'AbortError' ? 'AI 生成超时，本次未扣费，请重试' : 'AI 暂时不可用，本次未扣费，请重试');
  } finally {
    clearTimeout(timer);
    aiPackageBusy.delete(cacheKey);
  }
});

// ================= 落笔成画 · AI 题诗（只回文本，不写库） =================
// 访客输入 ≤10 个字，模型把它们拼成五言/七言绝句（四句），前端逐句落墨成画。
// 生成结果必须严格过「四句 × 每句 N 字且全是汉字」的校验 —— 模型爱加解释、标题、标点，
// 校验不过就先从返回文本里捞等长汉字串兜底，再不行直接拒掉让用户重试，绝不把半成品落进画里。
// 18s 是「主模型 + 回退 + 最多一次补写」共享的总预算，不是单次超时。
// 11-25 线上实测出现过 22.9s 才回 504，前端一直「落笔中…」，用户以为坏了。
// 同一天实测：glm-4.5-flash 写一首五绝稳定要 19s（还常回 1305），
// glm-4-flash 只要 3~5s —— 题诗是交互动作，先要「有反应」，所以默认换成快的；
// 想要文采可以 PAINT_POEM_MODEL=glm-4.5-flash 覆盖，但首调用时会单独卡 9s。
const PAINT_POEM_TIMEOUT = 18000;
const PAINT_POEM_FIRST_MS = 9000;
const PAINT_POEM_MODEL = String(process.env.PAINT_POEM_MODEL || 'glm-4-flash').trim();
// 字库里认得的意象字：写进提示词，让模型优先选「能落成景」的字，
// 认不得的字在画里只会化成一团墨点，诗句再好画面也是空的。
const PAINT_POEM_HINT = '山水日月舟竹梅松鹤荷柳泉石桥灯火鱼鸟花草木叶秋春夜星霜雾云烟江天风雪雨';

app.post('/api/paint/poem', async (req, res) => {
  const user = currentUser(req);
  const ip = clientIp(req);
  const b = req.body || {};
  const seed = String(b.seed || '').replace(/[^\u3400-\u9fff]/g, '').slice(0, 10);
  const form = Number(b.form) === 7 ? 7 : 5;
  if (!seed) return res.status(400).json({ error: '先输入一两个字，AI 才有得题' });
  if (!ZHIPU_API_KEY) return res.status(503).json({ error: 'AI 题诗暂未开启，点下面的字也能成画' });
  // 匿名 6 首/小时（够玩也防刷），登录 20 首；再压一道全站闸门，免费额度整站共享。
  // 两道闸门都只在「真的给出一首诗」时才算数：下面任何失败路径都会 rateRefund 退回去。
  const whoKey = 'paintpoem:' + (user ? 'u:' + user.id : ip);
  const allKey = 'paintpoem-all';
  if (!rateLimit(whoKey, user ? 20 : 6, 3600e3)) {
    return res.status(429).json({ error: user ? '这一小时题诗次数用完了，先点字玩吧' : '匿名每小时 6 首，登录后额度更高' });
  }
  if (!rateLimit(allKey, 10, 60000)) {
    rateRefund(whoKey);
    return res.status(429).json({ error: '题诗的人有点多，等一分钟再试' });
  }
  // 失败不算次数：超时 / 没写出来 / 内容过滤都退额度，用户才能立刻改了字重新题
  const fail = (status, error) => {
    rateRefund(whoKey); rateRefund(allKey);
    return res.status(status).json({ error });
  };

  const sys = [
    `你是水墨画页面的题诗者。根据访客给的意象字，写一首${form === 7 ? '七言' : '五言'}绝句：严格四句，每句正好 ${form} 个字，句内只写汉字、不要标点。`,
    '访客给的字能入诗的都尽量化用进去；像「多、大、事、段」这种虚字不要硬塞，宁可换成同义的意象字，写得通顺比逐字凑齐重要。',
    '同一句里不要重复同一个字，整首也别反复用同一个意象字。',
    `优先使用这些字库里认得的字（每个字都能在画里落成景）：${PAINT_POEM_HINT}。`,
    '风格清淡、含蓄、有画面感，像旧体山水诗；不要口号、不要现代词、不要解释。',
    '不要「诗意满人间」这类套话，也不要为凑字数硬拼。',
    '只输出一个 JSON 对象，不要 markdown 代码块：{"lines":["第一句","第二句","第三句","第四句"]}'
  ].join('\n');

  // 每次调用各自计时，上限不能超过「总预算剩多少」：一次卡死不会把后面的补写也堵住，
  // 整条链路又始终压在 PAINT_POEM_TIMEOUT 内。
  const startedAt = Date.now();
  const left = () => PAINT_POEM_TIMEOUT - (Date.now() - startedAt);
  const ask = async (model, userText, limit) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), Math.max(1500, Math.min(limit || PAINT_POEM_TIMEOUT, left())));
    try {
      const r = await fetch('https://open.bigmodel.cn/api/paas/v4/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + ZHIPU_API_KEY },
        signal: ctrl.signal,
        body: JSON.stringify({
          model, temperature: 0.85, max_tokens: 200,
          messages: [{ role: 'system', content: sys }, { role: 'user', content: userText }]
        })
      });
      return { ok: r.ok, status: r.status, body: await r.json().catch(() => ({})) };
    } catch {
      // 超时 / 连接断：标记出来，交给上层决定回退还是收尾
      return { ok: false, status: 0, aborted: true, body: {} };
    } finally {
      clearTimeout(timer);
    }
  };
  const textOf = out => String((((out.body.choices || [])[0] || {}).message || {}).content || '');
  // 只认「整句正好 N 个汉字」的行：JSON 里带标点的先剔掉；模型没给 JSON 就从整段里捞等长汉字串
  const lineRe = new RegExp('^[\\u3400-\\u9fff]{' + form + '}$');
  const pickLines = text => {
    const j = parseLooseJson(text);
    const raw = j && Array.isArray(j.lines) ? j.lines : (text.match(/[\u3400-\u9fff]+/g) || []);
    return raw.map(x => String(x || '').replace(/[^\u3400-\u9fff]/g, ''))
      .filter(s => lineRe.test(s)).slice(0, 4);
  };
  try {
    // 首调用限时 9s：主模型要是又慢又回 1305，就立刻退回站内一直在用的 glm-4-flash，
    // 不陪着它把 18s 预算耗光。
    let model = PAINT_POEM_MODEL, out = await ask(model, '意象字：' + seed, PAINT_POEM_FIRST_MS);
    if (!out.ok && (out.status === 0 || out.status === 429 || out.status >= 500) && ZHIPU_MODEL !== model) {
      model = ZHIPU_MODEL;
      out = await ask(model, '意象字：' + seed);
    }
    if (!out.ok) {
      if (out.body.contentFilter || (out.body.error && out.body.error.code === '1301')) {
        return fail(400, '这几个字触发了内容过滤，换几个字试试');
      }
      if (out.status === 0) return fail(504, 'AI 反应太慢，超时了，再点一次');
      return fail(502, 'AI 暂时没接上，等会儿再试');
    }
    let lines = pickLines(textOf(out));
    // 兜底：模型偶尔只写两联（2 句），补一次就够（补两次会把总时长拖过 20s，11-25 修）。
    // 剩余预算不够 4s 就别再发了，发了也只会被掐断。
    if (lines.length < 4 && left() > 4000) {
      const prev = lines.length ? lines.join('，') : '（空）';
      const more = await ask(model, `意象字：${seed}\n上一版只写了这几句：${prev}。这次必须写满四句，每句 ${form} 个字，四句都要自然用上这些意象字。`);
      if (more.ok) {
        const got = pickLines(textOf(more));
        if (got.length > lines.length) lines = got;
      }
    }
    // 实在凑不齐四句，两句也收（五言/七言两联照样能落墨成画），一首都写不出才报错
    if (lines.length < 2) return fail(502, 'AI 这次没写出来，再点一次试试');
    res.json({ lines, form, full: lines.length === 4 });
  } catch {
    fail(504, '题诗超时了，再试一次');
  }
});

// ================= 一句话定位 AI 提炼（只回填草稿，不写库、不提交） =================
// 定位句是「找找」和「一眼看懂」两处都要用的那一栏，也是作者最容易跳过的：
// 它得概括「是什么 + 给谁 + 有什么用」，比写一句介绍更费脑。所以单独开一个端点，
// 从作者已经写好的作品介绍里提炼（不新增事实），介绍太短就直接拦下 —— 没有依据硬写
// 就是替作者编功能，比留空糟糕得多。
const POSITIONING_AI_TIMEOUT = 12000;

// 模型爱多加前缀、引号、结尾句号，还会超字数。这里只做清洗，不改写它的措辞：
// 超 60 字优先在标点处断开（别把「一次填完同步到」切成半句），实在没有标点才硬截。
function tidyPositioning(raw) {
  let t = String(raw || '').replace(/```[a-z]*\n?/gi, '').replace(/```/g, '').trim();
  t = t.replace(/^\s*(一句话定位|定位句?|定位)\s*[:：]\s*/, '');
  t = t.replace(/^["'“”「『]+|["'”」』]+$/g, '').replace(/\s+/g, ' ').trim();
  if (t.length > 60) {
    const cut = t.slice(0, 60);
    const i = Math.max(cut.lastIndexOf('。'), cut.lastIndexOf('，'), cut.lastIndexOf('；'), cut.lastIndexOf('、'));
    t = (i >= 40 ? cut.slice(0, i) : cut).replace(/[，、；。]$/, '').trim();
  }
  // 定位句是短语不是句子：站里其他定位都收在名词上，末尾那个句号一律去掉
  return t.replace(/[。.]+$/, '').trim();
}

app.post('/api/ai/positioning', async (req, res) => {
  const user = currentUser(req);
  const ip = clientIp(req);
  const b = req.body || {};
  const clean = (s, n) => String(s || '').replace(/[<>\r\n]/g, ' ').trim().slice(0, n);
  const title = clean(b.title, 100);
  const intro = clean(b.prompt, 1500);
  const category = clean(b.category, 20);
  const types = (Array.isArray(b.types) ? b.types : []).slice(0, 6).map(x => clean(x, 20)).filter(Boolean);
  if (title.length < 2) return res.status(400).json({ error: '先填作品名字，AI 才知道写什么' });
  // 介绍是唯一的事实来源：太短＝没依据，宁可让作者先写两句，也不让它凭空编「给谁用」
  if (intro.length < 30) {
    return res.status(400).json({ error: '定位句得从作品介绍里提炼。先在上面写两句「它是什么、怎么用」，再点一次' });
  }
  if (!ZHIPU_API_KEY) return res.status(503).json({ error: 'AI 帮写暂未开启，手动写一句也可以' });
  // 匿名 5 次/小时，登录 20 次/小时；全站再压一道闸门（免费额度整站共享）
  const metered = !isAdmin(req);   // 管理员走 aiAdminQuota 自己的桶，不占 whoKey/allKey
  const whoKey = 'aipos:' + (user ? 'u:' + user.id : ip);
  const allKey = 'aipos-all';
  // 12-08：超时/上游异常/空结果退额度，没结果不扣钱——同 /api/paint/poem 口径。
  // 只退本次真正扣过的桶：管理员走 aiAdminQuota 两个桶，别误退没扣过的全局桶。
  const fail = (status, msg) => {
    if (metered) { rateRefund(whoKey); rateRefund(allKey); }
    else { rateRefund('ai:pos:admin'); rateRefund('ai:pos:admin-burst'); }
    return res.status(status).json({ error: msg });
  };
  if (!metered) {
    if (!aiAdminQuota('pos')) return res.status(429).json({ error: '生成有点忙，等一分钟再试' });
  } else if (!rateLimit(whoKey, user ? 20 : 5, 3600e3)) {
    return res.status(429).json({ error: user ? '这一小时生成次数用完了，先手动写一句吧' : '匿名每小时 5 次，登录后额度更高' });
  } else if (!rateLimit(allKey, 6, 60000)) { rateRefund(whoKey); return res.status(429).json({ error: '生成有点忙，等一分钟再试' }); }

  const fact = [
    `作品名：${title}`,
    category ? `分类：${category}` : '',
    types.length ? `形态：${types.join('、')}` : '',
    '作者自己写的作品介绍：',
    intro
  ].filter(Boolean).join('\n');

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), POSITIONING_AI_TIMEOUT);
  try {
    const r = await fetch('https://open.bigmodel.cn/api/paas/v4/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + ZHIPU_API_KEY },
      signal: ctrl.signal,
      body: JSON.stringify({
        model: ZHIPU_MODEL,
        temperature: 0.4,
        max_tokens: 160,
        messages: [
          {
            role: 'system',
            content: [
              '你在帮独立开发者把作品介绍浓缩成「一句话定位」，用在作品页标题下和站内搜索里。',
              '只用作者介绍里已有的事实，禁止出现介绍里没有的功能、数据、价格、用户量、奖项、平台或技术细节。',
              '结构：它是什么 + 给谁用 + 有什么用，一句话、不超过 60 字，中文口语，不是广告词。',
              '禁止「这款作品」「旨在」「致力于」「一站式」「赋能」「让…变得更简单」这类套话开头。',
              '只输出这一句话本身：不要引号、不要标题、不要解释、不要 markdown。'
            ].join('\n')
          },
          { role: 'user', content: fact }
        ]
      })
    });
    if (!r.ok) {
      let body = {};
      try { body = await r.json(); } catch { /* 忽略 */ }
      if (body.contentFilter || (body.error && body.error.code === '1301')) {
        return fail(400, '这段介绍触发了内容过滤，换个说法或手动写一句');
      }
      return fail(502, 'AI 暂时不可用，先手动写一句吧');
    }
    const data = await r.json();
    const text = tidyPositioning((((data.choices || [])[0] || {}).message || {}).content || '');
    if (!text) return fail(502, 'AI 没写出定位句，再点一次试试');
    res.json({ text });
  } catch (e) {
    fail(502, e && e.name === 'AbortError' ? 'AI 生成超时，再试一次' : 'AI 暂时不可用，先手动写一句吧');
  } finally {
    clearTimeout(timer);
  }
});

// 「一眼看懂」四项 AI 补全（解决什么问题 / 适合谁 / 上手几步 / 和同类比）。
// 定位句单独走上面的 /api/ai/positioning（它最容易被跳过，也是「找找」最依赖的一栏），
// 这里不再重复生成。铁律：只从作者自己写的介绍里提炼，
// 原文撑不住的项返回空（steps 返回 []），宁缺勿编 —— 详情页那块是给搜索/AI 摘的，
// 编一句功能出去就是替作者说假话。
const QUICKLOOK_AI_TIMEOUT = 22000;
const QL_AI_LIMIT = { problem: 120, audience: 80, step: 40, steps: 5, diff: 120 };

// AI 偶尔会包 ```json 或加解释，这里宽松地掏出第一个 JSON 对象
function parseLooseJson(text) {
  const t = String(text || '').replace(/```json/gi, '```').trim();
  const fence = t.match(/```([\s\S]*?)```/);
  const body = fence ? fence[1] : t;
  const a = body.indexOf('{'), b = body.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(body.slice(a, b + 1)); } catch { return null; }
}

app.post('/api/ai/quicklook', async (req, res) => {
  const user = currentUser(req);
  const ip = clientIp(req);
  const b = req.body || {};
  const clean = (s, n) => String(s || '').replace(/[<>]/g, '').trim().slice(0, n);
  const title = clean(b.title, 100);
  const prompt = clean(b.prompt, 1500);
  const positioning = clean(b.positioning, 60);
  const category = clean(b.category, 20);
  const types = (Array.isArray(b.types) ? b.types : []).slice(0, 6).map(x => clean(x, 20)).filter(Boolean);
  if (title.length < 2) return res.status(400).json({ error: '先填作品名字，AI 才知道写什么' });
  // 介绍太短＝没有依据，让 AI 硬写只会编：直接拦下来，把话说清楚
  if (prompt.length < 30) return res.status(400).json({ error: '作品介绍太短，AI 没有依据可提炼。先写两三句它是什么、怎么用，再点一次' });
  if (!ZHIPU_API_KEY) return res.status(503).json({ error: 'AI 补全暂未开启，手动填这四项也可以' });
  // 匿名 3 次/小时（够用），登录 10 次/小时；再压一道全站闸门，免费额度整站共享
  const metered = !isAdmin(req);   // 管理员走 aiAdminQuota 自己的桶，不占 whoKey/allKey
  const whoKey = 'aiql:' + (user ? 'u:' + user.id : ip);
  const allKey = 'aiql-all';
  // 12-08：没回填任何内容就不扣额度（超时/格式错/四项全空都退），同 /api/paint/poem 口径。
  // 只退本次真正扣过的桶：管理员走 aiAdminQuota 两个桶，别误退没扣过的全局桶。
  const refund = () => {
    if (metered) { rateRefund(whoKey); rateRefund(allKey); }
    else { rateRefund('ai:ql:admin'); rateRefund('ai:ql:admin-burst'); }
  };
  const fail = (status, msg) => { refund(); return res.status(status).json({ error: msg }); };
  if (!metered) {
    if (!aiAdminQuota('ql')) return res.status(429).json({ error: '生成有点忙，等一分钟再试' });
  } else if (!rateLimit(whoKey, user ? 10 : 3, 3600e3)) {
    return res.status(429).json({ error: user ? '这一小时生成次数用完了，先手动填吧' : '匿名每小时 3 次，登录后额度更高' });
  } else if (!rateLimit(allKey, 5, 60000)) { rateRefund(whoKey); return res.status(429).json({ error: '生成有点忙，等一分钟再试' }); }

  const fact = [
    `作品名：${title}`,
    category ? `分类：${category}` : '',
    types.length ? `形态：${types.join('、')}` : '',
    positioning ? `作者的一句话定位：${positioning}` : '',
    '作者自己写的作品介绍：',
    prompt
  ].filter(Boolean).join('\n');

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), QUICKLOOK_AI_TIMEOUT);
  try {
    const r = await fetch('https://open.bigmodel.cn/api/paas/v4/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + ZHIPU_API_KEY },
      signal: ctrl.signal,
      body: JSON.stringify({
        model: ZHIPU_MODEL,
        temperature: 0.3,
        max_tokens: 700,
        messages: [
          {
            role: 'system',
            content: [
              '你在帮独立开发者把作品介绍整理成结构化摘要，供作品页的「一眼看懂」卡使用。',
              '最重要的一条：每一项输出都必须附上出处 —— 从作者原文里【原样复制】连续的一段话（不改写、不拼接、不加省略号）。',
              '找不到出处的项，text 和 quote 都返回空字符串，绝对不要自己编。编一句就是替作者说假话，比留空糟糕得多。',
              '严禁出现原文没有的功能、数据、价格、用户量、奖项、技术实现、兼容平台。',
              '只输出一个 JSON 对象（不要注释、不要 markdown、不要解释），结构：',
              '{"problem":{"text":"...","quote":"..."},"audience":{"text":"...","quote":"..."},"steps":[{"text":"...","quote":"..."}],"diff":{"text":"...","quote":"..."}}',
              'problem：它替用户解决什么麻烦，一句，不超过 120 字，不要罗列功能清单。',
              'audience：什么人最需要它，具体到身份或场景，不超过 80 字；原文提到「给谁用 / 你也可以用到 / 面向 XX」就据此写。',
              'steps：上手步骤 2 到 5 条，每条不超过 40 字，格式为 {"text":"...","quote":"..."}。text 必须是原文里原样出现的动作短语（可加最少的连接词），quote 复制它来自的那一段；原文里没有动作动词（打开 / 录制 / 扫码 / 导入 / 上传 / 粘贴 / 点击 / 下载）或看不出先后顺序，就返回空数组 []。',
              'diff：和同类或替代做法（别的 App、Excel、微信群、手动做）的区别，不超过 120 字，格式 {"text":"...","quote":"..."}。**text 里必须原样出现 quote 那段话**（不要改写成同义词），只把原文声明过的取舍跟常规做法做个对比；原文含「不耗 token / 开源 / 免费 / 不用登录 / 本地运行 / 离线 / 只收官网」这类措辞才写，否则返回空字符串。'
            ].join('\n')
          },
          { role: 'user', content: fact }
        ]
      })
    });
    if (!r.ok) {
      let body = {};
      try { body = await r.json(); } catch { /* 忽略 */ }
      if (body.contentFilter || (body.error && body.error.code === '1301')) {
        return fail(400, '内容触发了过滤，换个说法或手动填');
      }
      return fail(502, 'AI 暂时不可用，先手动填吧');
    }
    const data = await r.json();
    const raw = String((((data.choices || [])[0] || {}).message || {}).content || '');
    const parsed = parseLooseJson(raw);
    if (!parsed) return fail(502, 'AI 返回的格式不对，再点一次试试');

    // 出处校验（这道是硬闸）：模型给的 quote 必须真的能在作者原文里找到，找不到整项丢掉。
    // 另外两道更细的闸，防它「引一句真话、补一句假话」：
    //   - diff 必须复用作者原话（或与引文高度重合），否则就是在替作者声明他没说过的取舍；
    //   - steps 每条要与引文重合 55% 以上，防它编出原文没有的操作。
    const bare = s => String(s || '').replace(/[\s，。、；：！？,.;:!?"'“”‘’（）()【】\[\]《》<>·\-—_/~]/g, '').toLowerCase();
    const srcBare = bare(prompt);
    const grams = s => { const out = new Set(); for (let i = 0; i < s.length - 1; i++) out.add(s.slice(i, i + 2)); return out; };
    const overlapOf = (text, quote) => {
      const t = grams(bare(text)), q = grams(bare(quote));
      if (!t.size || !q.size) return 0;
      let hit = 0;
      q.forEach(g => { if (t.has(g)) hit++; });
      return hit / q.size;     // 引文里的字组有多少出现在这句话里
    };
    const pick = (item, opt = {}) => {
      if (!item || typeof item === 'string') return '';
      const text = clean(item.text, 400);
      const quoteBare = bare(item.quote);
      if (!text || quoteBare.length < 4) return '';
      if (!srcBare.includes(quoteBare)) return '';                  // 引文不在原文里 → 判为编造
      if (/^(无|没有|暂无|不适用|-|—|\.\.\.)$/.test(text)) return '';
      const ov = overlapOf(text, item.quote);
      if (opt.quoteInText && !bare(text).includes(quoteBare) && ov < 0.7) return '';
      if (opt.minOverlap && ov < opt.minOverlap) return '';
      return text;
    };
    // 步骤允许两种写法：{text,quote} 对象，或直接一句短语。
    // 判据统一成「这句短语有多少字组来自原文」：编出来的步骤（上传、创建、保存并分享）会掉这里。
    const stepPick = item => {
      if (typeof item === 'string') {
        const text = clean(item, QL_AI_LIMIT.step);
        if (text.length < 3) return '';
        return overlapOf(prompt, text) >= 0.6 ? text : '';
      }
      if (!item) return '';
      const text = clean(item.text, QL_AI_LIMIT.step);
      const quote = bare(item.quote);
      if (text.length < 3 || quote.length < 4) return '';
      if (!srcBare.includes(quote)) return '';              // 引文不在原文 → 编的
      return overlapOf(item.quote, text) >= 0.6 ? text : '';  // 短语的字组要大多来自这段引文
    };
    const out = {
      problem: clean(pick(parsed.problem), QL_AI_LIMIT.problem),
      audience: clean(pick(parsed.audience), QL_AI_LIMIT.audience),
      diff: clean(pick(parsed.diff, { quoteInText: true }), QL_AI_LIMIT.diff),
      steps: (Array.isArray(parsed.steps) ? parsed.steps : [])
        .map(stepPick)
        .filter(Boolean).slice(0, QL_AI_LIMIT.steps)
    };
    // 一步都站不住时不留单条：一条「步骤」撑不起「上手几步」，还会误导
    if (out.steps.length < 2) out.steps = [];
    if (!out.problem && !out.audience && !out.diff && !out.steps.length) {
      refund();   // 一项都没提炼出来＝没结果，退额度让作者补两句介绍再点
      return res.status(200).json({ ...out, empty: true, error: '原文信息太少，AI 提炼不出有依据的内容，建议手动补两句介绍' });
    }
    if (process.env.QL_AI_DEBUG) out._raw = raw.slice(0, 1500);   // 调试用：看模型原始输出与被丢掉的项
    res.json(out);
  } catch (e) {
    fail(502, e && e.name === 'AbortError' ? 'AI 生成超时，再试一次' : 'AI 暂时不可用，先手动填吧');
  } finally {
    clearTimeout(timer);
  }
});

// ================= 从网址解析（1 分钟极速填写） =================
// 用户给一个作品网址 → 服务端读页面元信息 → 复用上面的抽取链路 → 回填整张表单（含网站地址、可选封面）。
// 抓取任意 URL 是典型 SSRF 入口，这里按零信任处理：
//   1. 只允许 http/https + 80/443，禁账号密码；
//   2. DNS 解析出的 A 记录必须全是公网 IPv4，任意一个落在内网 / 保留段就整单拒绝（含 169.254.169.254 云元数据）；
//   3. 请求用自定义 lookup 固定到已校验的 IP，防 DNS rebinding（校验完二次解析换内网），TLS SNI / 证书仍按原域名校验；
//   4. 重定向逐跳重新校验，最多 4 跳；
//   5. 8s 超时、体积截断、只收 HTML / 校验过 magic bytes 的图片，不落盘、不缓存网页全文。
const urlHttp = require('http');
const urlHttps = require('https');
const urlDns = require('dns').promises;
const urlZlib = require('zlib');
const URLFETCH_TIMEOUT = 8000;
const URLFETCH_MAX_BYTES = 512 * 1024;
const URLCOVER_MAX_BYTES = 600 * 1024;
const URL_CACHE_TTL = 10 * 60 * 1000;
const urlCache = new Map();

function isPublicIpv4(ip) {
  const m = String(ip || '').match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const p = m.slice(1).map(Number);
  if (p.some(n => n > 255)) return false;
  const [a, b, c] = p;
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false;        // 0/8、10/8、回环、组播及保留
  if (a === 169 && b === 254) return false;                                // 链路本地 / 云元数据
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 168) return false;
  if (a === 100 && b >= 64 && b <= 127) return false;                      // CGNAT
  if (a === 192 && b === 0) return false;
  if (a === 198 && (b === 18 || b === 19 || b === 51)) return false;
  if (a === 203 && b === 0 && c === 113) return false;
  if (a === 192 && b === 88 && c === 99) return false;
  return true;
}
function normalizeFetchUrl(raw) {
  let s = String(raw || '').trim();
  if (!s) throw new Error('请填写作品网址');
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s) && !/^https?:\/\//i.test(s))
    throw new Error('只支持 http / https 网址');
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s.replace(/^\/+/, '');
  let u;
  try { u = new URL(s); } catch { throw new Error('网址格式不对，检查是不是多打了字符'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('只支持 http / https 网址');
  if (u.username || u.password) throw new Error('网址里不能带账号密码');
  if (!u.hostname || u.hostname.length > 253) throw new Error('网址格式不对');
  if (u.port && !((u.protocol === 'http:' && u.port === '80') || (u.protocol === 'https:' && u.port === '443')))
    throw new Error('只支持常规 80 / 443 端口的公开网址');
  u.hash = '';
  if (!u.pathname) u.pathname = '/';
  return u;
}
async function resolvePublicIp(host) {
  let addrs;
  try { addrs = await urlDns.lookup(host, { all: true }); }
  catch { throw new Error('域名解析失败，确认这个网址能正常打开'); }
  const v4 = (addrs || []).filter(a => a && a.family === 4);
  if (!v4.length) throw new Error('这个站点只有 IPv6 地址，暂时读不了，请改用「粘贴介绍」');
  if (v4.some(a => !isPublicIpv4(a.address))) throw new Error('这个地址不是公开网站，不能读取');
  return v4[0];
}
function rawFetch(u, ip, opts) {
  const maxBytes = opts.maxBytes || URLFETCH_MAX_BYTES;
  return new Promise((resolve, reject) => {
    const mod = u.protocol === 'https:' ? urlHttps : urlHttp;
    const req = mod.request({
      protocol: u.protocol,
      hostname: u.hostname,
      port: u.port || (u.protocol === 'https:' ? 443 : 80),
      path: u.pathname + u.search,
      method: 'GET',
      // Node 22 的 autoSelectFamily 会用 all:true 调 lookup，这时回调必须给数组，
      // 否则内部取 [0].address 得到 undefined，报 "Invalid IP address: undefined"。
      lookup: (host, o, cb) => o && o.all
        ? cb(null, [{ address: ip.address, family: ip.family }])
        : cb(null, ip.address, ip.family),  // 固定 IP，SNI / 证书仍按 hostname
      headers: {
        'User-Agent': 'ZaomengShowcaseBot/1.0 (+' + SITE_ORIGIN_DEFAULT + ')',
        'Accept': opts.binary ? 'image/avif,image/webp,image/png,image/jpeg,*/*;q=0.8'
          : 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.6',
        'Accept-Encoding': 'gzip, deflate, br'
      },
      timeout: URLFETCH_TIMEOUT
    }, res => {
      const status = res.statusCode || 0;
      const loc = res.headers.location;
      if (status >= 300 && status < 400 && loc) {
        res.resume();
        try { return resolve({ redirect: new URL(loc, u.href).href }); }
        catch { return reject(new Error('跳转地址不合法')); }
      }
      if (status !== 200) { res.resume(); return reject(new Error('网站返回 ' + status + '，可能需要登录或不允许访问')); }
      const enc = String(res.headers['content-encoding'] || '').toLowerCase();
      let stream = res;
      try {
        if (enc === 'gzip') stream = res.pipe(urlZlib.createGunzip());
        else if (enc === 'deflate') stream = res.pipe(urlZlib.createInflate());
        else if (enc === 'br') stream = res.pipe(urlZlib.createBrotliDecompress());
      } catch { stream = res; }
      const chunks = [];
      let size = 0, settled = false;
      const finish = err => {
        if (settled) return;
        settled = true;
        if (err) reject(err);
        else resolve({ body: Buffer.concat(chunks), headers: res.headers, url: u.href });
      };
      stream.on('data', c => {
        if (settled) return;
        size += c.length;
        if (size > maxBytes) {
          chunks.push(c.subarray(0, Math.max(0, c.length - (size - maxBytes))));
          res.destroy();
          finish();
        } else chunks.push(c);
      });
      stream.on('end', () => finish());
      stream.on('error', e => finish(e));
    });
    req.on('timeout', () => req.destroy(new Error('网站响应超时，换个网址或手动填')));
    req.on('error', e => reject(e instanceof Error ? e : new Error('读取网站失败')));
    req.end();
  });
}
async function safeFetch(startUrl, opts = {}) {
  let url = startUrl;
  for (let hop = 0; hop < 4; hop++) {
    const u = normalizeFetchUrl(url);
    const ip = await resolvePublicIp(u.hostname);
    const r = await rawFetch(u, ip, opts);
    if (!r.redirect) return r;
    url = r.redirect;                     // 下一跳重新做完整的 URL + DNS + IP 校验
  }
  throw new Error('跳转次数太多，换一个直达网址试试');
}
function decodeEntities(s) {
  return String(s || '')
    .replace(/&#(\d+);?/g, (_, n) => { try { return String.fromCodePoint(Number(n)); } catch { return _; } })
    .replace(/&#x([0-9a-f]+);?/gi, (_, n) => { try { return String.fromCodePoint(parseInt(n, 16)); } catch { return _; } })
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'").trim();
}
function stripTags(s) {
  return decodeEntities(String(s || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ')).trim();
}
function pageMeta(html) {
  const map = {};
  const re = /<meta\b[^>]*>/gi;
  let m;
  while ((m = re.exec(html))) {
    const tag = m[0];
    const k = (tag.match(/\b(?:name|property)\s*=\s*["']([^"']+)["']/i)
      || tag.match(/\b(?:name|property)\s*=\s*([^\s>]+)/i) || [])[1];
    const v = (tag.match(/\bcontent\s*=\s*["']([^"']*)["']/i)
      || tag.match(/\bcontent\s*=\s*([^\s>]+)/i) || [])[1];
    if (k && v) map[String(k).toLowerCase()] = decodeEntities(v);
  }
  return map;
}
function decodeBody(buf, headers) {
  let enc = (String(headers['content-type'] || '').match(/charset\s*=\s*["']?([\w-]+)/i) || [])[1] || '';
  if (!enc) enc = (buf.subarray(0, 4096).toString('latin1').match(/<meta[^>]+charset\s*=\s*["']?([\w-]+)/i) || [])[1] || '';
  enc = String(enc).toLowerCase();
  try {
    if (enc === 'gb2312' || enc === 'gbk') return new TextDecoder('gbk').decode(buf);
    if (enc === 'gb18030' || enc === 'big5') return new TextDecoder(enc).decode(buf);
  } catch { /* 退回 UTF-8 */ }
  return new TextDecoder('utf-8').decode(buf);
}
function pageInfo(html, finalUrl) {
  const meta = pageMeta(html.slice(0, 200000));
  const title = stripTags((html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '');
  const h1 = stripTags((html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i) || [])[1] || '');
  const desc = meta.description || meta['og:description'] || meta['twitter:description'] || '';
  const siteName = meta['og:site_name'] || meta['application-name'] || '';
  const ogTitle = meta['og:title'] || '';
  let ogImage = meta['og:image'] || meta['twitter:image'] || '';
  if (ogImage) { try { ogImage = new URL(ogImage, finalUrl).href; } catch { ogImage = ''; } }
  const body = stripTags(html
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript\b[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg\b[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' '));
  return { title, h1, desc, siteName, ogTitle, ogImage, body };
}
// 站点自己的名字比模型猜的可靠，但同样要过「原文出现过」的校验才用
function nameFromTitle(title, siteName, ogTitle) {
  return decodeEntities(String(siteName || ogTitle || title || ''))
    .split(/\s+[|｜]\s*|\s+[-–—·]\s+|\s*[|｜]\s*|\s+_\s+/)[0]
    .replace(/(官方网站|官网|首页|欢迎访问|Home)$/gi, '')
    .replace(/\s+/g, ' ').trim().slice(0, 100);
}
// og:image 只在内存里转成 dataURL 交给当前用户，不落盘、不入库、不产生垃圾文件
async function fetchCover(imageUrl) {
  if (!imageUrl) return null;
  try {
    const r = await safeFetch(imageUrl, { maxBytes: URLCOVER_MAX_BYTES, binary: true });
    const b = r.body;
    let mime = '';
    if (b.length > 4 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) mime = 'image/png';
    else if (b.length > 2 && b[0] === 0xff && b[1] === 0xd8) mime = 'image/jpeg';
    else if (b.length > 12 && b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP') mime = 'image/webp';
    else if (b.length > 3 && b.subarray(0, 3).toString() === 'GIF') mime = 'image/gif';
    if (!mime) return null;   // magic bytes 校验，HTML / SVG 伪装一律不收
    return { dataUrl: 'data:' + mime + ';base64,' + b.toString('base64'), mime };
  } catch { return null; }
}
// App Store 应用链接（2026-11-18）：apps.apple.com/<国家>/app/<名字>/id数字（名字段可省）。
// 页面 HTML 本身可读，但应用名/简介/产品主页/图标用 iTunes Lookup API 拿 JSON 更稳更全，
// 不用碰页面那堆多语言 schema。只认 apps.apple.com 的应用详情页，正则写死域名。
const APPSTORE_URL_RE = /^https?:\/\/apps\.apple\.com\/([a-z]{2})\/app\/(?:[^/]+\/)?id(\d{6,12})(?:[/?#].*)?$/i;

function appStoreUrlInfo(url) {
  const m = String(url || '').match(APPSTORE_URL_RE);
  return m ? { country: m[1].toLowerCase(), id: m[2] } : null;
}

async function appStoreLookup(id, country) {
  const api = 'https://itunes.apple.com/lookup?id=' + encodeURIComponent(id) + '&country=' + encodeURIComponent(country);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), URLFETCH_TIMEOUT);
  try {
    const r = await fetch(api, {
      headers: { 'User-Agent': 'ZaomengShowcaseBot/1.0 (+' + SITE_ORIGIN_DEFAULT + ')', Accept: 'application/json' },
      signal: ctrl.signal
    });
    if (!r.ok) throw new Error('App Store 接口返回 ' + r.status);
    const j = await r.json();
    if (!j || !Array.isArray(j.results) || !j.results.length) throw new Error('App Store 没查到这个应用');
    return j.results[0];
  } catch (e) {
    if (e && e.name === 'AbortError') throw new Error('连 App Store 超时，稍后再试');
    throw e;
  } finally { clearTimeout(timer); }
}

// TapTap 游戏详情页（2026-12-07）：taptap.cn / taptap.com 的 /app/纯数字 页。
// 页面是服务端渲染的，JSON-LD 的 VideoGame 节点带干净的游戏名/图标/开发商/类型，
// 百度结构化节点带不带 TapTap 话术的完整简介——所以直接用现成的 pageInfo 抓，
// 不必像 App Store 那样再找一个 JSON API（TapTap 没有公开的按 id 查询接口）。
const TAPTAP_URL_RE = /^https?:\/\/(?:www\.)?taptap\.(?:cn|com)\/app\/(\d{3,12})(?:[/?#].*)?$/i;
function tapTapAppId(url) {
  const m = String(url || '').match(TAPTAP_URL_RE);
  return m ? m[1] : '';
}
// 从服务端 HTML 的 JSON-LD 里取游戏资料：
//   VideoGame → name / image / screenshot / author.name / genre（都干净，没有平台话术）
//   cambrian  → description（完整简介，og:description 是截断且带「TapTap 提供…官方正版下载」的版本）
function tapTapJsonLd(html) {
  const out = [];
  const re = /<script\b[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html))) {
    try {
      const j = JSON.parse(decodeEntities(m[1].trim()));
      (Array.isArray(j) ? j : [j]).forEach(x => { if (x && typeof x === 'object') out.push(x); });
    } catch { /* 页面里可能有非标准块，跳过不影响主字段 */ }
  }
  return out;
}
function tapTapMeta(html) {
  const ld = tapTapJsonLd(html);
  const vg = ld.find(x => String(x['@type'] || '').toLowerCase() === 'videogame') || {};
  const baidu = ld.find(x => /baidu|cambrian/i.test(String(x['@context'] || ''))) || {};
  const clean = s => parseClean(String(s || '').replace(/\s+/g, ' ').trim(), 500);
  // 游戏名优先取 VideoGame.name（"年度爽游"），不取带 "- 官方试玩 - TapTap" 的 og:title
  const name = clean(vg.name || vg.alternateName);
  const summary = clean(baidu.description || vg.description);
  const imgRaw = Array.isArray(vg.image) ? vg.image[0] : vg.image;
  const image = String(imgRaw || '').trim();
  return {
    name,
    summary,
    image,
    author: clean(vg.author && (vg.author.name || vg.author.url)),
    genre: clean(vg.genre || vg.applicationSubCategory),
    shots: Array.isArray(vg.screenshot) ? vg.screenshot.length : 0
  };
}

app.post('/api/work/parse-url', async (req, res) => {
  let url;
  try { url = normalizeFetchUrl((req.body && req.body.url) || '').href; }
  catch (e) { return res.status(400).json({ error: e.message || '网址不对' }); }
  const ip = clientIp(req);
  // 同 /api/work/parse：后台代传批量读取页面时不走匿名限流。
  // 注意：这道闸主要是挡「对任意 URL 的外网抓取」（SSRF／被当代理打），不是纯粹的 UX 额度——
  // 失败的那次请求也已经真的发出去了，所以失败不退额度，否则等于放开无限抓取（12-08 复核结论）。
  if (!isAdmin(req)) {
    if (!rateLimit('wurl:' + ip, 3, 60000)) return res.status(429).json({ error: '读取太频繁了，等一分钟再试' });
    if (!rateLimit('wurl-h:' + ip, 20, 3600e3)) return res.status(429).json({ error: '一小时内读取次数用完了，请手动填写' });
    if (!rateLimit('wurl-all', 3, 60000)) return res.status(429).json({ error: '解析有点忙，稍等一分钟再试' });
  }

  const key = crypto.createHash('sha256').update(url).digest('hex');
  const cached = urlCache.get(key);
  if (cached && Date.now() - cached.at < URL_CACHE_TTL) return res.json({ ...cached.data, cached: true });

  // ---- App Store 应用链接：走 iTunes Lookup 读应用信息，不走普通网页抓取 ----
  // 形态勾 iOS、产品主页取开发者网站、图标拿 artworkUrl512 当封面候选。
  // 接口挂了 / 没查到 → 落回下面的普通网页读取，apps.apple.com 页面本身也能抓。
  const asInfo = appStoreUrlInfo(url);
  if (asInfo) {
    try {
      const app = await appStoreLookup(asInfo.id, asInfo.country);
      const name = String(app.trackName || '').trim();
      const desc = String(app.description || '').trim();
      if (hitSensitive(name + ' ' + desc))
        return res.status(400).json({ error: '这个应用的内容不适宜自动识别，请手动填写' });
      const text = [
        name && 'App Store 应用：' + name,
        app.primaryGenreName && '应用类别：' + app.primaryGenreName,
        (Array.isArray(app.genres) && app.genres.length) && '类别标签：' + app.genres.join('、'),
        desc && '应用描述：' + desc,
        app.sellerUrl && '开发者产品主页：' + app.sellerUrl,
        app.formattedPrice && '价格：' + app.formattedPrice
      ].filter(Boolean).join('\n').slice(0, PARSE_TEXT_MAX);
      const plainText = [name, desc.slice(0, 600)].filter(Boolean).join('\n');
      if (text.replace(/\s/g, '').length < 12)
        return res.status(400).json({ error: '这个应用没读到可用文字，请改用「粘贴介绍」' });
      const parsed = await extractFromText(text, plainText);
      if (parsed.blocked) return res.status(400).json({ error: '这个应用的内容不适宜自动识别，请手动填写' });
      const out = parsed.out;
      if (out.source === 'rules') out.summary = '';
      out.summary = String(out.summary || '').split('\n')
        .filter(l => !/^(App Store 应用|应用类别|类别标签|应用描述|开发者产品主页|价格)\s*[:：]/.test(l.trim()))
        .join('\n').trim();
      if (!out.name) out.name = name;
      if (!out.summary) out.summary = parseClean(desc, 500);
      // App Store 链接 → 形态按 iOS 填；分类只留最贴切的一个，其余让用户补勾
      out.types = ['iOS'];
      out.categories = out.categories.slice(0, 1);
      out.missing = missingFields(out);
      out.keywords = autoKeywords({ title: out.name, prompt: out.summary, categories: out.categories, types: out.types });
      const artUrl = String(app.artworkUrl512 || app.artworkUrl100 || '');
      const data = {
        ...out,
        site: { url: String(app.trackViewUrl || url), title: name, description: desc, siteName: '', ogImage: artUrl },
        officialSite: String(app.sellerUrl || '').trim(),
        cover: await fetchCover(artUrl),
        notice: '已按 App Store 信息回填，形态勾了 iOS；介绍截自应用描述，产品主页取开发者网站。同时有安卓 / 网页版的话，形态和各平台链接请手动补'
      };
      urlCache.set(key, { at: Date.now(), data });
      if (urlCache.size > 60) urlCache.delete(urlCache.keys().next().value);
      return res.json(data);
    } catch (e) { /* Lookup 失败：退回普通网页读取 */ }
  }

  // ---- TapTap 游戏详情页：JSON-LD 结构化读取，形态按 Android 回填 ----
  // 与 App Store 分支同构，失败仍退回普通网页读取。
  if (tapTapAppId(url)) {
    try {
      const ttPage = await safeFetch(url);
      const tt = tapTapMeta(decodeBody(ttPage.body, ttPage.headers));
      const name = String(tt.name || '').trim();
      const desc = String(tt.summary || '').trim();
      if (hitSensitive(name + ' ' + desc))
        return res.status(400).json({ error: '这个游戏的内容不适宜自动识别，请手动填写' });
      const text = [
        name && 'TapTap 游戏：' + name,
        tt.genre && '游戏类型：' + tt.genre,
        tt.author && '开发商：' + tt.author,
        desc && '游戏介绍：' + desc
      ].filter(Boolean).join('\n').slice(0, PARSE_TEXT_MAX);
      const plainText = [name, desc.slice(0, 600)].filter(Boolean).join('\n');
      if (text.replace(/\s/g, '').length < 12)
        return res.status(400).json({ error: '这个游戏页没读到可用文字，请改用「粘贴介绍」' });
      const parsed = await extractFromText(text, plainText);
      if (parsed.blocked) return res.status(400).json({ error: '这个游戏的内容不适宜自动识别，请手动填写' });
      const out = parsed.out;
      if (out.source === 'rules') out.summary = '';
      out.summary = String(out.summary || '').split('\n')
        .filter(l => !/^(TapTap 游戏|游戏类型|开发商|游戏介绍)\s*[:：]/.test(l.trim()))
        .join('\n').trim();
      if (!out.name) out.name = name;
      if (!out.summary) out.summary = desc;
      // TapTap 主要是安卓渠道：形态勾 Android，分类只留最贴切的一个，其余让用户补勾。
      // iOS / 网页版是另外的平台，让作者自己勾并补对应链接，避免一个人人都不对的猜测。
      out.types = ['Android'];
      out.categories = out.categories.slice(0, 1);
      out.missing = missingFields(out);
      out.keywords = autoKeywords({ title: out.name, prompt: out.summary, categories: out.categories, types: out.types });
      const data = {
        ...out,
        site: { url: ttPage.url || url, title: name, description: desc, siteName: 'TapTap', ogImage: tt.image },
        cover: await fetchCover(tt.image),
        notice: '已按 TapTap 游戏信息回填，形态勾了 Android；名字取自游戏资料、简介取自游戏介绍。同时有 iOS / 网页版的话，形态和各平台链接请手动补'
      };
      urlCache.set(key, { at: Date.now(), data });
      if (urlCache.size > 60) urlCache.delete(urlCache.keys().next().value);
      return res.json(data);
    } catch (e) {
      // TapTap 对机房出口 IP 有 WAF 封锁（405），本站服务器读不到详情页。
      // 不能落到通用分支再把「网站返回 405」当技术错误甩给作者——给能照做的指引。
      return res.status(400).json({
        error: 'TapTap 限制了本站服务器读取游戏页，自动回填暂时用不了。请打开游戏页复制「游戏介绍」到「粘贴介绍」页签，形态勾 Android、作品链接贴 TapTap 地址即可，这一步不受影响。'
      });
    }
  }

  let page;
  try { page = await safeFetch(url); }
  catch (e) { return res.status(400).json({ error: e.message || '读取网站失败' }); }
  const ct = String(page.headers['content-type'] || '').toLowerCase();
  if (ct && !/text\/html|application\/xhtml\+xml/.test(ct))
    return res.status(400).json({ error: '这个地址返回的不是网页，换作品首页试试' });
  const info = pageInfo(decodeBody(page.body, page.headers), page.url);
  if (hitSensitive(info.title + ' ' + info.desc))
    return res.status(400).json({ error: '这个网站的内容不适宜自动识别，请手动填写' });
  const text = [
    '网站地址：' + page.url,
    info.title && '网页标题：' + info.title,
    info.siteName && '站点名称：' + info.siteName,
    info.ogTitle && '页面主标题：' + info.ogTitle,
    info.h1 && '页面大标题：' + info.h1,
    info.desc && '页面描述：' + info.desc,
    info.body && '页面正文摘录：' + info.body.slice(0, 900)
  ].filter(Boolean).join('\n').slice(0, PARSE_TEXT_MAX);
  // 规则兜底吃的无标签纯文本：带「网页标题：」的原文只能喂 AI，不能直接进表单
  const plainText = [info.title, info.siteName, info.ogTitle, info.h1, info.desc, info.body.slice(0, 600)]
    .filter(Boolean).join('\n');
  if (text.replace(/\s/g, '').length < 12)
    return res.status(400).json({ error: '这个网页没读到可用文字，请改用「粘贴介绍」' });

  const parsed = await extractFromText(text, plainText);
  if (parsed.blocked) return res.status(400).json({ error: '这个网站的内容不适宜自动识别，请手动填写' });
  const out = parsed.out;
  // 降级到规则时绝不能把抓取原文当简介，简介改从站点描述取；顺带剔掉 AI 可能照抄的标签行
  if (out.source === 'rules') out.summary = '';
  out.summary = String(out.summary || '').split('\n')
    .filter(l => !/^(网站地址|站点名称|网页标题|页面主标题|页面大标题|页面描述|页面正文摘录)\s*[:：]/.test(l.trim()))
    .join('\n').trim();
  if (!out.name) {
    const hint = nameFromTitle(info.title, info.siteName, info.ogTitle);
    if (hint.length >= 2 && parseNorm(text).includes(parseNorm(hint))) out.name = hint;
  }
  if (!out.summary) out.summary = parseClean(info.desc || info.ogTitle || info.title, 500);
  // 站点文案常列举「收录网站 / 小程序 / 机器人」「涵盖效率 / 教育 / 娱乐」，模型很容易把这些
  // 当成这个作品自己的属性照抄。与其靠 prompt 约束免费小模型，不如在服务端确定性收敛：
  // 用户给的是网页地址 → 形态就是 Web；分类只留最贴切的一个，其余让用户补勾。
  out.types = ['Web'];
  out.categories = out.categories.slice(0, 1);
  out.missing = missingFields(out);
  // 简介和分类刚被收敛过，关键词按最终值重算一遍（否则会带上被剔掉的那些噪音）
  out.keywords = autoKeywords({ title: out.name, prompt: out.summary, categories: out.categories, types: out.types });
  const thin = !info.desc && info.body.length < 80;
  const data = {
    ...out,
    site: { url: page.url, title: info.title, description: info.desc, siteName: info.siteName, ogImage: info.ogImage },
    cover: await fetchCover(info.ogImage),
    notice: thin
      ? '这个网页像是前端渲染的，只读到标题，简介和分类可能不准，请重点核对'
      : '形态按网页填了 Web、分类只留最贴切的一个，其他平台或分类请手动补选'
  };
  urlCache.set(key, { at: Date.now(), data });
  if (urlCache.size > 60) urlCache.delete(urlCache.keys().next().value);
  res.json(data);
});

// ================= 草稿箱 =================
// 只给登录用户：草稿要跨设备续填才有意义，匿名没有身份可以挂。
// 匿名投稿仍走浏览器本地草稿（前端 localStorage），不在这里。
function draftOf(user, id) {
  const key = String(id || '');
  if (!user || !key) return null;
  return drafts.find(d => d.id === key && d.userId === user.id) || null;
}
function myDrafts(user) { return drafts.filter(d => d.userId === user.id); }
function newDraftId() { return 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
// 作品 id 直接拼在分享链接 /w/<id> 里，会被口头转告、截图抄写、手打输入，
// 生成时就避开形状雷同的字符，和认领暗号、礼品码同一套思路。
// 滤掉的 9 个：0 1 5 2 6 9（数字侧）+ o i l（字母侧）——
//   0/o、1/l、1/i、5/s、2/z、6/b、9/g 这几组在字体里或手写时容易看串，
//   统一保留字母侧（s z b g 更常见、也更容易念），数字只留 3 4 7 8。
// 只对新建作品生效：老 id 不动（老链接照常打开），另在 /w/ 入口做易混字符兜底匹配。
const WORK_ID_ALPHABET = 'abcdefghjkmnpqrstuvwxyz3478';
function newWorkId() {
  for (;;) {
    let s = '';
    for (let i = 0; i < 12; i++) s += WORK_ID_ALPHABET[crypto.randomInt(WORK_ID_ALPHABET.length)];
    if (!works.some(w => w.id === s)) return s;
  }
}
// /w/ 易混字符兜底用的归一化：小写折叠，再把「看串了的那一侧」映射到生成字母表里保留的一侧
// （0→o 只有老 id 里才可能出现，仍照原样折叠；1/i→l、5→s、2→z、6→b、9→g）
function normWorkId(s) {
  const t = String(s || '').trim().toLowerCase();
  if (!/^[0-9a-z]+$/.test(t)) return '';
  return t.replace(/0/g, 'o').replace(/[1i]/g, 'l')
    .replace(/5/g, 's').replace(/2/g, 'z').replace(/6/g, 'b').replace(/9/g, 'g');
}
function draftSummary(d) {
  return {
    id: d.id,
    title: d.title || '',
    cover: d.thumb || d.image || '',
    imageCount: (d.images || []).length,
    types: d.types || [],
    cat: (d.categories && d.categories[0]) || '',
    updatedAt: d.updatedAt
  };
}
function draftFiles(d) {
  return [d.image, d.thumb, d.qrcode, d.favicon, d.liveVideo].concat(Array.isArray(d.images) ? d.images : []).filter(Boolean);
}
// 过期清理：30 天没动过的草稿连同图片一起删（只留最近 200 份的堆，防长期堆积）
function pruneDrafts() {
  const cut = Date.now() - DRAFT_TTL_DAYS * 86400000;
  let removed = 0;
  drafts = drafts.filter(d => {
    const t = new Date(d.updatedAt || d.createdAt || 0).getTime();
    if (t && t < cut) { draftFiles(d).forEach(removeUpload); removed++; return false; }
    return true;
  });
  if (removed) { saveDrafts(); console.log('[drafts] 清理过期草稿', removed, '份'); }
}

// 我的草稿列表（列表只要摘要，正文点开单条再取，省流量）
app.get('/api/drafts', (req, res) => {
  const user = currentUser(req);
  if (!user) return res.json({ items: [], max: DRAFT_MAX_PER_USER, login: false });
  const items = myDrafts(user)
    .sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0))
    .map(draftSummary);
  res.json({ items, max: DRAFT_MAX_PER_USER });
});

// 单份草稿的完整内容（续填用）
app.get('/api/drafts/:id', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const d = draftOf(user, req.params.id);
  if (!d) return res.status(404).json({ error: '草稿不存在或已删除' });
  res.json({ draft: d });
});

// 保存草稿：带 draftId 就是更新，不带就新建（新建受 3 份上限约束）。
// 草稿不做内容校验（可以只填一半、可以没封面），只在长度上截断防脏数据。
app.post('/api/drafts', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  upload(req, res, async err => {
    if (err) return res.status(400).json({ error: '上传失败：' + err.message });
    // 服务端兜底压缩（大图缩到 1600 宽、摆正 EXIF、qrcode 不碰）。失败不影响上传。
    await compressUploads(req);
    // 草稿图片也是 UGC：存进来之前先过官方图片闸，别让违规图在草稿箱里潜伏到发布
    const draftImgCheck = await wechatImgCheckUploads(req);
    if (draftImgCheck.pass === false) {
      return res.status(400).json({ error: '图片未通过平台内容安全检测，请更换图片后再存草稿' });
    }
    const b = req.body || {};
    let d = draftOf(user, b.draftId);
    if (!d) {
      if (myDrafts(user).length >= DRAFT_MAX_PER_USER) {
        return res.status(409).json({
          error: `草稿最多存 ${DRAFT_MAX_PER_USER} 份，先删掉一份再存新的`,
          code: 'draft-full', max: DRAFT_MAX_PER_USER
        });
      }
      d = {
        id: newDraftId(), userId: user.id,
        image: '', thumb: '', qrcode: '', favicon: '', liveVideo: '', images: [],
        createdAt: new Date().toISOString()
      };
      drafts.push(d);
    }
    if (b.title !== undefined) d.title = String(b.title).slice(0, 100);
    applyTitleParts(d, b);   // 草稿也存「名字 / 一句话介绍」，续填时两框各归各位
    applyContentFields(d, b);   // 「一眼看懂」五件套也存进草稿，不然续填时白填一遍
    if (b.prompt !== undefined) d.prompt = String(b.prompt).slice(0, 3000);
    if (b.site !== undefined) d.site = normSite(b.site);
    if (b.miniLink !== undefined) d.miniLink = normMiniLink(b.miniLink);
    if (b.repo !== undefined) d.repo = normRepo(b.repo);
    if (b.openSource !== undefined) d.openSource = parseOpenSource(b.openSource);
    if (b.paid !== undefined) d.paid = parsePaid(b.paid);
    if (b.paidModel !== undefined) d.paidModel = parsePaidModel(b.paidModel);
    if (b.types !== undefined) d.types = normalizeTypes(b.types);
    if (b.categories !== undefined) d.categories = parseCats(b.categories);
    if (b.keywords !== undefined) d.keywords = sanitizeKeywords(b.keywords);
    if (b.links !== undefined) {
      const m = normLinksMap(b.links, d.types || normalizeTypes(b.types));
      if (m) d.links = m; else delete d.links;
      d.link = (m && (m.Web || Object.values(m)[0])) || '';
    }
    if (b.link !== undefined && b.links === undefined) {
      let lv = String(b.link).trim();
      if (lv && !/^https?:\/\//i.test(lv)) lv = 'https://' + lv;
      d.link = lv.slice(0, 500);
    }
    if (b.stage !== undefined) d.stage = STAGES.includes(b.stage) ? b.stage : 'live';
    if (b.progress !== undefined) d.progress = clampProgress(b.progress);
    if (b.eta !== undefined) d.eta = normEta(b.eta);

    // 图片走和编辑作品同一套合并规则：保留已有 + 删掉指定的 + 追加新图，再按 imageOrder 排序
    applyImageChanges(d, req);
    // 「第一张图当封面」：草稿也保持同口径——没传封面但传了作品图片，取第一张当封面
    if (!d.image && Array.isArray(d.images) && d.images.length) {
      d.image = d.images.shift();
      d.thumb = d.image;
    }
    d.updatedAt = new Date().toISOString();
    saveDrafts();
    res.json({
      draft: draftSummary(d),
      // 回传图片最终状态：前端拿它把本地待上传的 File 换成服务端 URL，避免下次保存重复上传
      image: d.image || '', thumb: d.thumb || '', qrcode: d.qrcode || '',
      favicon: d.favicon || '',
      liveVideo: d.liveVideo || '',
      images: Array.isArray(d.images) ? d.images : []
    });
  });
});

// 删除草稿（含图片文件）
app.delete('/api/drafts/:id', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const i = drafts.findIndex(d => d.id === req.params.id && d.userId === user.id);
  if (i === -1) return res.status(404).json({ error: '草稿不存在或已删除' });
  draftFiles(drafts[i]).forEach(removeUpload);
  drafts.splice(i, 1);
  saveDrafts();
  res.json({ ok: true });
});

// ---------- 作品简介插图上传 ----------
// 简介（prompt）支持 Markdown 图片语法后，作者需要一个「选图 → 拿站内 URL」的口子。
// 规则：
//   · 登录用户可用（后台管理员也能传，方便后台改稿）；每账号每小时 30 张
//   · 单张 ≤ 8MB，jpg/png/gif/webp，落 /uploads（与封面同一套命名与兜底压缩）
//   · 内容安全闸（imgSecCheck）在上传这一刻就过，违规图不落 URL
//   · 不和作品绑定：传了没提交的图就是孤儿文件 —— 量很小，不值得为它建引用计数
const uploadIntroImg = multer({ storage, limits: { fileSize: 8 * 1024 * 1024 }, fileFilter: uploadTypeFilter }).single('file');
// 类型看文件头不看扩展名：改名的 .exe / .html 冒充图片一律不收
const INTRO_IMG_MAGIC = [
  { mime: 'image/jpeg', test: b => b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF },
  { mime: 'image/png',  test: b => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47 },
  { mime: 'image/gif',  test: b => b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38 },
  { mime: 'image/webp', test: b => b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP' }
];
app.post('/api/uploads/intro', (req, res) => {
  const user = currentUser(req);
  if (!user && !isAdmin(req)) return res.status(401).json({ error: '请先登录' });
  const rateKey = 'introimg:' + (user ? 'u:' + user.id : 'admin');
  if (!rateLimit(rateKey, 30, 3600e3)) return res.status(429).json({ error: '插图传得太频繁，等一会儿再试' });
  uploadIntroImg(req, res, async err => {
    if (err) return res.status(400).json({ error: '上传失败：' + err.message });
    const f = req.file;
    if (!f) return res.status(400).json({ error: '请选择一张图片' });
    const url = '/uploads/' + f.filename;
    const reject = msg => { removeUpload(url); res.status(400).json({ error: msg }); };
    let buf;
    try { buf = await fs.promises.readFile(f.path); } catch { return reject('图片读取失败，请重试'); }
    const magic = (buf && buf.length > 12) ? INTRO_IMG_MAGIC.find(m => m.test(buf)) : null;
    if (!magic) return reject('只支持 jpg / png / gif / webp 图片');
    // 大图缩到 1600 宽、摆正 EXIF（与封面上传同一套兜底压缩；失败保留原图）
    await compressOneUpload(f);
    // 与封面 / 宣传图同一道官方图片闸
    const chk = await wechatImgCheckBuffer(buf, magic.mime);
    if (chk.pass === false) return reject('图片未通过平台内容安全检测，请更换图片');
    res.json({ url });
  });
});

// ---------- AI 发布密钥（2026-11-23） ----------
// 给「让 AI 帮我投稿」的作者一把钥匙：作者在 设置 → AI 发布密钥 生成一串 pk 开头的密钥，
// 交给自己的 AI 助手，AI 按 https://zm94.com/skill.md 的说明直接调 POST /api/works 投稿。
// 设计边界（有意收窄）：
//   · 密钥只对投稿这一个接口生效——不进 currentUser，拿着密钥改不了密码、删不了号、
//     看不了私信；泄露的影响面 = 有人能以你的名义投稿（作品会过机审、记在你名下）。
//   · 密钥投稿一律过一道 AI 初审（needReview 强制 true）：通过即自动上线，不通过转人工，
//     比网页端「登录免审」多一道机器闸。
//   · 密钥单独限频：每小时 8 件（与每 IP 每小时的通用限频叠加）。
//   · 必须显式带 agreeRules=1：AI 代投时《作品规范》的确认必须来自作者本人，缺了直接拦。
function publishKeyOf(req) {
  const h = req.headers || {};
  let k = String(h['x-publish-key'] || '').trim();
  if (!k) {
    const m = /^Bearer\s+(\S+)$/i.exec(String(h.authorization || ''));
    if (m) k = m[1].trim();
  }
  return /^pk[0-9a-f]{48}$/.test(k) ? k : '';
}
function userByPublishKey(req) {
  const k = publishKeyOf(req);
  if (!k) return null;
  const u = users.find(x => x.publishKey === k);
  if (u) req.authVia = 'key';
  return u || null;
}
function maskPublishKey(k) { return k.slice(0, 8) + '…' + k.slice(-4); }

// 密钥的管理接口（查询 / 生成轮换 / 吊销）：一律只认本人会话 Cookie，密钥本身管不了密钥。
// GET 把完整密钥回给本人：会话 Cookie 权限本来就比这把「只能投稿」的钥匙大（能改密码），
// 与其让作者每次去别处翻备份，不如登录后在投稿表单里直接带出来。密钥不进 URL、不写日志；
// 没登录 / 只拿密钥过来都取不到（userByPublishKey 不参与这里）。
app.get('/api/me/publish-key', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  res.json({
    enabled: !!user.publishKey,
    key: user.publishKey || '',
    masked: user.publishKey ? maskPublishKey(user.publishKey) : '',
    at: user.publishKeyAt || ''
  });
});
app.post('/api/me/publish-key', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!rateLimit('pubkey:' + user.id, 6, 3600000)) return res.status(429).json({ error: '操作太频繁，请稍后再试' });
  user.publishKey = 'pk' + crypto.randomBytes(24).toString('hex');
  user.publishKeyAt = new Date().toISOString();
  saveUsers();
  // 生成时立即回一次完整密钥；之后仅本人会话 GET 可再取（见上），别人拿不到
  res.json({ enabled: true, key: user.publishKey, masked: maskPublishKey(user.publishKey), at: user.publishKeyAt });
});
app.delete('/api/me/publish-key', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const had = !!user.publishKey;
  delete user.publishKey;
  delete user.publishKeyAt;
  if (had) saveUsers();
  res.json({ enabled: false });
});

// 公开的发布参数：AI 投稿前先拉一次，形态 / 分类以后台实际配置为准（后台可改名增删），
// 提示词里写死清单迟早会过期
app.get('/api/publish-meta', (req, res) => {
  res.json({
    types: WORK_TYPES,
    categories: categories,
    stages: STAGES,
    limits: {
      wname: WNAME_MAX,       // 作品名（汉字/全角算 2 的宽度口径）
      title: 100,             // title = 作品名 + 空格 + 一句话介绍
      wtag: 100,
      intro: 3000,
      introMaxImages: 9,      // 宣传图上限
      keywords: KW_MAX
    },
    skillDoc: '/skill.md',
    guideDoc: '/skill-guide.md'
  });
});

// AI 投稿说明书：给 AI 读的纯文本。改文案直接改 docs/ai-publish-skill.md，不用重启进程
app.get('/skill.md', async (req, res) => {
  try {
    const md = await fs.promises.readFile(path.join(__dirname, 'docs', 'ai-publish-skill.md'), 'utf8');
    res.set('Content-Type', 'text/markdown; charset=utf-8');
    res.set('Cache-Control', 'no-cache');
    res.send(md);
  } catch {
    res.status(404).send('skill doc missing');
  }
});

// 人读版代投指南（2026-11-24）：写给作者看——哪些 AI 应用能用、怎么把活交给 AI、
// 只给一篇文章 / 一段话怎么解析。同样改 docs/ai-publish-guide.md 即生效，不用重启
app.get('/skill-guide.md', async (req, res) => {
  try {
    const md = await fs.promises.readFile(path.join(__dirname, 'docs', 'ai-publish-guide.md'), 'utf8');
    res.set('Content-Type', 'text/markdown; charset=utf-8');
    res.set('Cache-Control', 'no-cache');
    res.send(md);
  } catch {
    res.status(404).send('guide doc missing');
  }
});

// ---------- 密钥投稿的图片链接代抓 ----------
// AI 手里通常只有图片 URL（封面截床、GitHub 图、对象存储……），让它先把图下载再转传一遍
// 纯属折腾。服务端代抓的防护：
//   · 只收 http(s)；域名解析后有私网 / 环回 / 链路本地地址一律拒（防 SSRF 打内网）
//   · 重定向手动跟、最多 3 跳，每跳重新解析 IP——防「公网 302 跳内网」绕过
//   · 只认图片字节（看文件头，不看扩展名）、上限 10MB、15 秒超时
//   · 抓下来的文件走与网页上传完全相同的压缩与内容安全闸（compressUploads / wechatImgCheckUploads）
const KEY_IMG_MAX = 10 * 1024 * 1024;
const KEY_IMG_EXT = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/gif': '.gif', 'image/webp': '.webp' };
function isPrivateIp(ip) {
  const s = String(ip || '');
  return /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|0\.)/.test(s)
    || /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(s)          // 100.64/10 CGNAT
    || s === '::1' || /^f[cd][0-9a-f]{2}:/i.test(s) || /^fe80:/i.test(s); // IPv6 本地 / ULA / 链路本地
}
async function fetchKeyImage(rawUrl) {
  const u = new URL(String(rawUrl || '').trim());
  if (!/^https?:$/.test(u.protocol)) throw new Error('图片地址只支持 http(s)');
  const dnsProm = require('dns').promises;
  let target = u;
  for (let hop = 0; hop < 4; hop++) {
    const addrs = await dnsProm.lookup(target.hostname, { all: true });
    if (!addrs.length || addrs.some(a => isPrivateIp(a.address))) throw new Error('图片地址不可用（内网地址已拒绝）');
    const resp = await fetch(target, {
      redirect: 'manual',
      signal: AbortSignal.timeout(15000),
      headers: { 'user-agent': 'zm94-publish-key/1.0 (+https://zm94.com)' }
    });
    if (resp.status >= 300 && resp.status < 400) {
      const loc = resp.headers.get('location');
      if (!loc) throw new Error('图片地址重定向无效');
      target = new URL(loc, target);
      if (!/^https?:$/.test(target.protocol)) throw new Error('图片地址只支持 http(s)');
      continue;
    }
    if (!resp.ok) throw new Error('图片下载失败（HTTP ' + resp.status + '）');
    const mime = String(resp.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const ext = KEY_IMG_EXT[mime];
    if (!ext) throw new Error('只支持 jpg / png / gif / webp 的图片链接');
    const buf = Buffer.from(await resp.arrayBuffer());
    if (!buf.length || buf.length > KEY_IMG_MAX) throw new Error('图片为空或超过 10MB');
    if (!(buf.length > 12 && INTRO_IMG_MAGIC.some(m => m.test(buf)))) throw new Error('链接内容不是有效图片');
    const filename = Date.now() + '-' + Math.random().toString(36).slice(2, 8) + ext;
    await fs.promises.writeFile(path.join(UPLOAD_DIR, filename), buf);
    return { filename, originalname: 'remote' + ext, path: path.join(UPLOAD_DIR, filename), size: buf.length, mimetype: mime };
  }
  throw new Error('图片重定向次数过多');
}
// 把 JSON 里的 imageUrl / thumbUrl / qrcodeUrl / imageUrls 抓下来，伪装成一次普通上传
// 塞进 req.files——后面的压缩、内容安全、第一张当封面等流程原样复用，一行都不用改。
// 中途任何一张失败就整体失败，已落盘的文件回收掉（与 upload 失败同款清理）。
async function fetchKeyImages(req) {
  const b = req.body || {};
  const jobs = [];
  const has = f => req.files && req.files[f] && req.files[f].length;
  const add = (field, p) => { (req.files[field] = req.files[field] || []).push(p); };
  if (!req.files) req.files = {};
  if (b.imageUrl && !has('image')) jobs.push(fetchKeyImage(b.imageUrl).then(f => add('image', f)));
  if (b.thumbUrl && !has('thumb')) jobs.push(fetchKeyImage(b.thumbUrl).then(f => add('thumb', f)));
  if (b.qrcodeUrl && !has('qrcode')) jobs.push(fetchKeyImage(b.qrcodeUrl).then(f => add('qrcode', f)));
  const urls = Array.isArray(b.imageUrls) ? b.imageUrls : [];
  for (let i = 0; i < urls.length && (req.files.images || []).length < 9; i++) {
    if (!urls[i]) continue;
    jobs.push(fetchKeyImage(urls[i]).then(f => add('images', f)));
  }
  if (!jobs.length) return;
  const rs = await Promise.allSettled(jobs);
  const bad = rs.find(r => r.status === 'rejected');
  if (bad) {
    // 回收这次代抓已落盘的文件，别留孤儿
    for (const field of ['image', 'thumb', 'qrcode', 'images']) {
      (req.files[field] || []).forEach(f => { try { fs.unlinkSync(f.path); } catch { } });
      delete req.files[field];
    }
    throw bad.reason;
  }
}

// 发布作品：登录用户免审直接上线；未登录（匿名）投稿先进入待审核
// ---------- 标题两框（作品名字 + 一句话介绍）----------
// 表单里是两个框，库里只存一个 title（「名字 介绍」，分隔符是一个空格），卡片要分两行显示。
// 光存拼接后的 title，就只能在渲染时"猜"从哪儿断——英文开头的介绍（「日影 mac活动追踪器…」）
// 猜不出来就会整条压在第一行，站长在后台手切完保存、再打开还是原样，看起来像"没生效"
// （2026-11-10 晚用户报的就是这个）。所以把两框原样存下来：渲染直接按字段分行，
// 老数据没有 titleName / titleTag 时仍然走 splitCardTitle 的兜底拆法。
// 注意：w.title 依旧以表单拼出来的 title 为准，这里只记拆分，不改标题本体。
// 名字上限（2026-11-13 站长改）：最长 20，汉字/全角算 2、其他算 1 —— 与前端两个表单的 JS 口径
// 一致（HTML maxlength 只数字符数不了宽度，前端已去掉 maxlength、输入时由 JS 截断）。
// 超限的老数据不回改（照常展示），再次保存标题时才截到上限内。
const WNAME_MAX = 20;
const WIDE_RE = /[\u2E80-\u9FFF\uAC00-\uD7A3\uF900-\uFAFF\uFF00-\uFFEF]/;
function wideLen(s) { let n = 0; for (const ch of String(s)) n += WIDE_RE.test(ch) ? 2 : 1; return n; }
function wideSlice(s, max) {
  let n = 0, out = '';
  for (const ch of String(s)) {
    const w = WIDE_RE.test(ch) ? 2 : 1;
    if (n + w > max) break;
    n += w; out += ch;
  }
  return out;
}
function applyTitleParts(w, body) {
  if (!body || (body.wname === undefined && body.wtag === undefined)) return;
  const name = body.wname !== undefined ? wideSlice(String(body.wname).replace(/\s+/g, ' ').trim(), WNAME_MAX) : '';
  const tag = body.wtag !== undefined ? String(body.wtag).replace(/\s+/g, ' ').trim().slice(0, 100) : '';
  if (name) w.titleName = name; else delete w.titleName;
  if (tag) w.titleTag = tag; else delete w.titleTag;
}

// ---------- 「一眼看懂」内容结构字段（2026-11-11） ----------
// 五个问题：定位 / 解决什么 / 适合谁 / 上手三步 / 和同类比。
// 为什么不用一个自由文本框：分开存才能分别喂给详情页的 <dt><dd>、JSON-LD 的
// featureList / audience，也才能给 88 件老作品按字段算「缺哪一项」。
// 为什么全是选填：投稿漏斗本来就窄，五个必填框会直接把人吓走；
// 缺了照常发布，只是少一次被搜到 / 被 AI 引用的机会（详情页那块整块不渲染）。
const CONTENT_LIMITS = { positioning: 60, problem: 120, audience: 80, diff: 120, step: 40, steps: 5 };
// 英文版内容字段（2026-12-03 /en 英文面）：作者投稿/后台编辑时自愿提供英文标题、摘要、介绍。
// 口径：与既有 introEn 行为一致——纯 trim + 限长，不剥字符（转义交给渲染层 seo.esc）；
// 介绍 introEn 保留换行（支持 Markdown）。没填的字段存空串，展示层回落中文原文。
function enFieldsOf(body) {
  const b = body || {};
  const s = (v, n) => String(v == null ? '' : v).trim().slice(0, n);
  return {
    titleEn: s(b.titleEn, 100),
    summaryEn: s(b.summaryEn, 200),
    introEn: s(b.introEn, 3000),
    // 2026-12-18 海外链接 / 英文封面：英文面只认这两个字段，中文面完全不展示。
    // 外链仍走 /out 网关（resolveOutLink 按 lang=en 解析），所以这里只做限长+协议白名单，
    // 真正的黑名单/点击留痕口径不变。封面允许站内 /uploads/ 与 http(s) 外链。
    linkOverseas: safeEnLink(s(b.linkOverseas, 500)),
    imageEn: safeEnImage(s(b.imageEn, 300))
  };
}
function safeEnLink(v) { return /^https?:\/\//i.test(v) ? v : ''; }
function safeEnImage(v) { return (/^https?:\/\//i.test(v) || /^\/(uploads|wallpapers|promo-icons)\//i.test(v)) ? v : ''; }

function cleanInline(v, max) {
  return String(v == null ? '' : v).replace(/\s+/g, ' ').replace(/[<>]/g, '').trim().slice(0, max);
}

// 上手三步：表单里是一个 textarea（一行一步），接口也接受数组，统一揉成数组
function parseSteps(v) {
  const raw = Array.isArray(v) ? v : String(v == null ? '' : v).split('\n');
  const out = [];
  for (const item of raw) {
    // 只剥列表记号（- * · • 1. 1、 1)），别碰正文开头的数字（「3 步搞定」不能变成「步搞定」）
    const s = cleanInline(item, CONTENT_LIMITS.step)
      .replace(/^(?:[-*·•]\s*|\d{1,2}\s*[.、)）]\s*)/, '')
      .trim();
    if (s) out.push(s);
    if (out.length >= CONTENT_LIMITS.steps) break;
  }
  return out;
}

function applyContentFields(w, body) {
  if (!body) return;
  for (const k of ['positioning', 'problem', 'audience', 'diff']) {
    if (body[k] === undefined) continue;   // 没传就不动：后台表单 / 老客户端不带这些键，不能把已有内容抹掉
    const v = cleanInline(body[k], CONTENT_LIMITS[k]);
    if (v) w[k] = v; else delete w[k];     // 传了空串＝作者主动清空，删字段而不是留空串污染摘要
  }
  if (body.steps !== undefined) {
    const steps = parseSteps(body.steps);
    if (steps.length) w.steps = steps; else delete w.steps;
  }
}

// 有没有可展示的内容结构（详情页/摘要据此决定要不要出「一眼看懂」那块）
function hasQuickLook(w) {
  if (!w) return false;
  const n = ['positioning', 'problem', 'audience', 'diff'].filter(k => String(w[k] || '').trim()).length
    + (Array.isArray(w.steps) ? w.steps.filter(Boolean).length : 0);
  // 只有一句零散的话就撑一整张卡会显得空：要么有定位句，要么至少凑两行
  return !!String(w.positioning || '').trim() || n >= 2;
}

// ---------- 海外站自动判定（2026-12-15）----------
// 站长口径：纯英文站，或者网站里能中英文切换的作品都算「海外」。
// 以前全靠后台手勾 overseas，819 件里只勾了 43 件（2026-12-15 扫产品主页补标 146 件，合计 189 件）。
// 之后新投稿 / 后台代投 / Markdown 导入 / 改产品主页时自动抓一次首页判定，命中就把 overseas 置 true 并记 overseasAuto；
// 后台手勾优先：手动取消后记 overseasManualOff，自动判定不再翻回来。抓取失败 / 超时（境外站国内常连不上）返回 null 不硬猜。
// 同一域名 10 分钟内只抓一次（muselabs.co 这种多件同站），队列并发封顶 4，不拖慢投稿响应。
const OVERSEAS_SCAN_CACHE = new Map();
const OVERSEAS_SCAN_TTL = 10 * 60 * 1000;
const OVERSEAS_SCAN_QUEUE = [];
let overseasScanRunning = 0;
function overseasScanTarget(w) {
  if (!w) return '';
  const cands = [w.site, w.link].concat(w.links ? Object.values(w.links) : []);
  for (const u of cands) {
    const s = String(u || '').trim();
    if (!/^https?:\/\//i.test(s)) continue;
    let host = '';
    try { host = new URL(s).hostname.replace(/^www\./, '').toLowerCase(); } catch { continue; }
    // 仓库页 / 应用商店 / 公众号不算作品产品主页，不参与语言判定
    if (host === 'github.com' || host === 'apps.apple.com' || host === 'mp.weixin.qq.com') continue;
    return s;
  }
  return '';
}
async function scanOverseasSite(url) {
  let host = '';
  try { host = new URL(url).hostname.replace(/^www\./, '').toLowerCase(); } catch { return null; }
  const hit = OVERSEAS_SCAN_CACHE.get(host);
  if (hit && Date.now() - hit.at < OVERSEAS_SCAN_TTL) return hit.val;
  let val = null;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 8000);
  try {
    const r = await fetch(url, {
      redirect: 'follow', signal: ctl.signal,
      headers: {
        'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36',
        'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8'
      }
    });
    if (r.ok) {
      const ct = r.headers.get('content-type') || '';
      if (/html/i.test(ct)) {
        let html = await r.text();
        if (html.length > 600000) html = html.slice(0, 600000);
        const hl = [...html.matchAll(/hreflang\s*=\s*["']([a-zA-Z-]+)["']/gi)].map(m => m[1].toLowerCase());
        const hasZh = hl.some(l => l === 'zh' || l.startsWith('zh-'));
        const hasEn = hl.some(l => l === 'en' || l.startsWith('en-'));
        const body = html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ');
        const cjk = (body.match(/[\u4e00-\u9fff]/g) || []).length;
        const lat = (body.match(/[A-Za-z]/g) || []).length;
        const ratio = cjk + lat > 0 ? cjk / (cjk + lat) : 1;
        // 纯英文站（页面几乎没中文）或 hreflang 同时声明中英文的双语站
        val = (lat > 200 && ratio < 0.05) || (hasZh && hasEn);
      }
    }
  } catch { val = null; } finally { clearTimeout(timer); }
  OVERSEAS_SCAN_CACHE.set(host, { at: Date.now(), val });
  return val;
}
// 异步补标：只把 false → true，不自动取消；后台手改取消过（overseasManualOff）的跳过。不阻塞投稿响应。
function autoFlagOverseas(w) {
  if (!w || w.overseas === true || w.overseasManualOff === true) return;
  const url = overseasScanTarget(w);
  if (!url) return;
  const id = w.id;
  const job = () => {
    scanOverseasSite(url).then(ok => {
      if (!ok) return;
      const cur = works.find(x => x.id === id);
      if (!cur || cur.overseas === true || cur.overseasManualOff === true) return;
      cur.overseas = true;
      cur.overseasAuto = true;
      saveWorks();
    }).catch(() => {}).finally(() => {
      overseasScanRunning--;
      const next = OVERSEAS_SCAN_QUEUE.shift();
      if (next) { overseasScanRunning++; next(); }
    });
  };
  if (overseasScanRunning >= 4) OVERSEAS_SCAN_QUEUE.push(job);
  else { overseasScanRunning++; job(); }
}

app.post('/api/works', async (req, res) => {
  // AI 发布密钥：只在这一个接口认（见下方 userByPublishKey）。带了对的密钥就等同本人登录，
  // 但单独再限一次频、强制过 AI 初审，密钥泄露被人批量塞垃圾时损失可控。
  const keyUser = userByPublishKey(req);
  const user = keyUser || currentUser(req);
  const viaKey = req.authVia === 'key';
  // 2026-12-17 海外放宽：非大陆出口 IP 的未核验账号放行投稿（只此一个接口，私信 / 酒馆 / 想法不放），
  // 但这类投稿必须并入 needReview 走智谱 AI 初审，不能像已核验账号那样免审直发。
  const overseasOk = isOverseasGeo(await ipGeoOf(clientIp(req)));
  const gateOverseas = !!(overseasOk && user && phoneGateNeeded(user));
  if (!publishGate(req, res, user, { overseasOk })) return;   // 未核验且非海外出口不放行（通道未启用时自动放行，见 publishGate）
  const budget = user ? POST_LIMIT : Math.min(3, POST_LIMIT); // 匿名额度更紧，防刷
  if (!rateLimit('post:' + clientIp(req), budget, 3600000)) {
    return res.status(429).json({
      error: '发布过于频繁，请稍后再试'
    });
  }
  if (viaKey && !rateLimit('postkey:' + user.id, 8, 3600000)) {
    return res.status(429).json({ error: '发布密钥每小时最多投 8 件，请稍后再试' });
  }
  upload(req, res, async err => {
    if (err) return res.status(400).json({ error: '上传失败：' + err.message });
    // 密钥投稿允许用图片链接代替文件上传：先把图抓下来伪装成本次上传，再走同一条流水线。
    // 抓图失败（链接打不开 / 不是图片 / 内网地址）整体拦下，错误信息回给 AI 去向作者解释。
    if (viaKey) {
      try { await fetchKeyImages(req); }
      catch (e) { return res.status(400).json({ error: '图片抓取失败：' + (e && e.message ? e.message : '请检查图片链接') }); }
    }
    // 服务端兜底压缩（大图缩到 1600 宽、摆正 EXIF、qrcode 不碰）。失败不影响上传。
    await compressUploads(req);
    const { title, prompt, category, link, type } = req.body;
    // 密钥投稿必须显式确认《作品规范》：AI 代投时这个确认必须来自作者本人，
    // 缺了就拦下，让 AI 先去问作者（对应网页表单上的勾选框）。
    // agreeRules 两种写法都认：表单是字符串 '1'，JSON 投稿常是数字 1
    if (viaKey && String(req.body.agreeRules) !== '1') {
      return res.status(400).json({ error: '请先征得作者同意《作品规范》（https://zm94.com/rules），并在请求里带 agreeRules=1' });
    }
    // 搜索关键词：表单有传（作者加过 / 改过 / 删光了）就按作者的意思存，
    // 没传（老客户端、直接调接口）就后面自动生成一份。null 与 [] 要分清楚，见 keyWordsOf
    const kwInput = req.body.keywords !== undefined ? sanitizeKeywords(req.body.keywords) : null;
    // 作者自报的进度阶段：不传按 live（老客户端行为不变）
    const stage = STAGES.includes(req.body.stage) ? req.body.stage : 'live';
    // 定时发布（2026-12-07）：publishAt 是作者选的上架时刻（本地时间字符串或 ISO）。
    // 只有「已经上线」stage=live 才允许定时——预告卡 / 等平台审核的灰卡本来就不进主列表，定时没意义。
    // 到点前作品不公开、不进榜单；校验放到内容闸之后、落库之前。
    const publishAt = normalizePublishAt(req.body.publishAt, stage);
    if (publishAt === 'bad') return res.status(400).json({ error: '定时发布时间格式不对' });
    if (publishAt === 'too-soon') return res.status(400).json({ error: '定时发布时间至少要晚于现在 5 分钟' });
    if (publishAt === 'too-far') return res.status(400).json({ error: '最多只能定时到 14 天后发布' });
    if (publishAt === 'stage') return res.status(400).json({ error: '只有「已经上线」的作品才能定时发布' });
    const types = normalizeTypes(req.body.types || type);
    const image = req.files && req.files.image && req.files.image[0];
    const thumb = req.files && req.files.thumb && req.files.thumb[0];
    const qrcode = req.files && req.files.qrcode && req.files.qrcode[0];
    // 草稿转正：图片可能早就存在草稿里了（填了一半先存了图），
    // 所以「这次没传新封面」不等于没有封面——草稿带了封面就继续用。
    const draft = draftOf(user, req.body.draftId);
    // 草稿里的码也要认「这次删掉了」：前端删码后会带 removeQrcode=1，
    // 这里不先扣掉的话校验仍然拿旧码通过，最后会发出去一件「形态含小程序、却没有码」的作品
    // （作者看到的就是「码删了还在」，前台又永远传不上一张新码）
    const draftQr = (draft && draft.qrcode && String(req.body.removeQrcode) !== '1') ? draft.qrcode : '';
    // 「第一张图当封面」：没单独传封面但传了作品图片时不算缺封面，后面取第一张当封面
    const galleryFiles = (req.files && req.files.images) || [];
    if (!image && !(draft && draft.image) && !galleryFiles.length)
      return res.status(400).json({ error: '请上传作品图片：第一张将自动作为封面' });
    if (!title) return res.status(400).json({ error: '标题为必填项' });

    // 2026-12-09 作品必须署名：游客也要自填作者名，空值和「匿名」不能落库。
    const authorName = user ? user.username : cleanWorkAuthor(req.body.author);
    if (!authorName) return res.status(400).json({ error: '请填写作品署名，不能使用「匿名」' });

    // 英文标题/摘要/介绍与中文同一道敏感词闸（2026-12-03 /en）：英文面也是公开页，不能当绕过口
    const enInput = enFieldsOf(req.body);
    if (hitSensitive(title + authorName + (prompt || '') + enInput.titleEn + enInput.summaryEn + enInput.introEn + (kwInput || []).join(''))) {
      return res.status(400).json({ error: '内容包含违规词，请修改后重试' });
    }

    let linkVal = String(link || '').trim();
    if (linkVal && !/^https?:\/\//i.test(linkVal)) linkVal = 'https://' + linkVal;

    // 按形态的多个链接（多平台应用：iOS/Android/macOS… 各填各的）
    const linksMap = normLinksMap(req.body.links, types);
    if (!linkVal && linksMap) linkVal = linksMap.Web || Object.values(linksMap)[0];

    // 2026-11-18 重点复核词：代理 IP / 住宅代理 / 翻墙 / 科学上网 / 换网络环境类服务一律人工看
    //（这类服务境内无资质对外提供属违法，是《作品规范》里写明的硬红线；但不做自动拒，
    //  因为「代理」「IP」在正常工具里也会出现，由人判断是「做这个服务」还是「提到这个词」）
    const watchHits = watchHitsOf([
      title, authorName, prompt, linkVal, req.body.site,
      linksMap ? Object.values(linksMap).join(' ') : '',
      (kwInput || []).join(' ')
    ].filter(Boolean).join('\n'));

    // 形态必填校验：
    //   正在做（wip）还没链接/二维码，改成要一句进度说明 + 每人 2 张的配额；
    //   等平台审核（reviewing）链接是有的（只是现在打不开），照常校验，展示时锁住不给点。
    if (stage === 'wip') {
      if (String(prompt || '').trim().length < 8)
        return res.status(400).json({ error: '预告需要一句进度说明（至少 8 个字）：打算做成什么样、做到哪一步了' });
      if (user) {
        const myWip = works.filter(x => x.userId === user.id && stageOf(x) === 'wip' && x.status !== 'rejected').length;
        if (myWip >= WIP_MAX_PER_USER)
          return res.status(400).json({ error: `预告卡最多同时挂 ${WIP_MAX_PER_USER} 张，先把已有的更新进度或点「我上线了」` });
      }
    } else {
      // 2026-12-24 作品介绍至少 80 字（去 Markdown 后的有效字数，与 seo.isThinWork 的收录门槛同一口径）：
      // 低于 80 字的「薄页」不收录、读者也看不明白；写不够可以在表单里点「AI 润色」帮忙。
      if (md.plain(String(prompt || '')).length < 80)
        return res.status(400).json({ error: '作品介绍至少 80 字：写清做什么、给谁用、怎么体验；写不够可以点下面的「AI 润色」' });
      const typeErr = validateTypeRequired(types, linkVal, qrcode ? qrcode.filename : draftQr);
      if (typeErr) return res.status(400).json({ error: typeErr });
    }

    const repoVal = normRepo(req.body.repo);
    if (parseOpenSource(req.body.openSource) === true && !repoVal)
      return res.status(400).json({ error: '标注开源时请填写源码仓库地址' });
    if (repoVal && !repoHostAllowed(repoVal))
      return res.status(400).json({ error: repoRejectMsg() });

    // 密钥投稿强制过 AI 初审（见区块头注释）：初审通过照样即时上线，作者感知不到差别；
    // 初审不通过 / 服务不可用则转人工
    const needReview = REVIEW_MODE || !user || viaKey || gateOverseas; // 注册用户免审；匿名、密钥、海外放宽投稿需过 AI 初审
    // 微信官方内容安全：登录用户免的是人工/AI 审，但这道机审不能免——
    // 作品标题/简介会公开展示并同步到小程序，违规内容必须在发布前拦下
    const wxCheck = await wechatMsgCheck([title, authorName, prompt].filter(Boolean).join('\n'), user && user.wechat && user.wechat.openid);
    if (wxCheck.pass === false) {
      return res.status(400).json({ error: '内容未通过平台内容安全检测，请修改后重试' });
    }
    // 图片同一道官方闸：本次新传的封面/宣传图/二维码逐张过 imgSecCheck
    //（草稿存量图在存草稿那次已查过，这里不重复烧配额）
    const imgCheck = await wechatImgCheckUploads(req);
    if (imgCheck.pass === false) {
      return res.status(400).json({ error: '图片未通过平台内容安全检测，请更换图片后重试' });
    }
    // AI 初审：需要审核的投稿先问智谱（免费 glm-4-flash）——通过直接上线，不通过/不可用转人工
    let aiReview = null;
    if (needReview) {
      aiReview = await aiReviewGate([title, authorName, prompt, linkVal].filter(Boolean).join('\n'));
    }
    let status = !needReview || (aiReview && aiReview.pass === true) ? 'approved' : 'pending';
    // 2026-11-13 补的第二个口子：注册用户免审是为了让正常投稿直接上线，不是给「被下架后换个壳重投」
    // 开后门。同一账号下已有「同链接」（没填链接时按「同标题」）的件处于已下架，这次一律转人工复核。
    if (status === 'approved' && user) {
      const normLink = v => String(v || '').trim().replace(/\/+$/, '').toLowerCase();
      const myLink = normLink(linkVal);
      const myTitle = String(title || '').trim();
      // 判「曾被下架」看两态：还在下架中（rejected），或已重新提交、正等复核（pending + offlineAt）。
      // 后者不能漏：作者先把原件改一下（原件转待审），再另投一件同链接的，等于又绕过去了。
      const prior = works.find(x => x && x.userId === user.id
        && ((x.status || 'approved') === 'rejected' || (x.status === 'pending' && x.offlineAt))
        && (myLink ? normLink(x.link) === myLink : String(x.title || '').trim() === myTitle));
      if (prior) {
        status = 'pending';
        aiReview = { pass: null, note: '同账号的作品「' + prior.title + '」曾被下架，这次转人工复核', at: new Date().toISOString() };
      }
    }
    // 2026-12-16 站长：同一作者把同一款产品拆成多件重复投稿（线上实例：kantu.yaduoo.cn 被拆成多件）：
    //   同账号已有完全相同的链接（比 link / site / 多形态链接，归一化去尾斜杠、大小写）→ 直接拦下，指回原作品编辑
    // 2026-12-25 站长放宽：同域名但链接不同 = 可能是同一站的不同产品（实例：xiaokangnb.icu/apps/desktopdock.html
    //   与已收的 xiaokangnb.icu/、xiaokangnb.icu/apps/quick-viewer.html），不再按同域名转人工复核；
    //   只有完全相同的链接才判重复，凡进入待审核的投稿都在 aiReview.note 标注原因（后台可见）。
    if (user) {
      const normU = v => String(v || '').trim().replace(/\/+$/, '').toLowerCase();
      const urlsOf = x => [x.link, x.site].concat(x.links && typeof x.links === 'object' ? Object.values(x.links) : []).filter(Boolean);
      const myUrls = [linkVal, normSite(req.body.site)].concat(linksMap ? Object.values(linksMap) : []).filter(Boolean);
      // 待审中 / 已上线都算「已有」；被下架的交给上面 prior 那段，不在这里重复拦
      const mineLive = works.filter(x => x && x.userId === user.id && (x.status || 'approved') !== 'rejected');
      const mySet = new Set(myUrls.map(normU));
      const sameLink = myUrls.length ? mineLive.find(x => urlsOf(x).some(u => mySet.has(normU(u)))) : null;
      if (sameLink) {
        return res.status(400).json({ error: '你已经投过这款作品了：《' + sameLink.title + '》（同一链接）。同一款产品只占一件作品，功能更新、补截图、加平台链接请直接编辑原作品，不要另投一件。' });
      }
    }
    // 命中重点复核词（代理 IP / 翻墙 / 换网络环境类）：免审也要转人工，不自动上线。
    // 不回给作者「命中了哪个词」——说清了等于教人换词绕过；作者看到的就是「待审核」，原因只写后台 aiReview.note。
    if (watchHits.length) {
      status = 'pending';
      aiReview = { pass: null, note: '命中重点复核词，转人工复核', at: new Date().toISOString() };
    }
    // 兜底：任何进入待审核的投稿都要在 aiReview.note 留下可读原因（后台待审可见）
    if (status === 'pending' && aiReview && aiReview.reason && !aiReview.note) {
      aiReview.note = 'AI 初审不通过：' + aiReview.reason;
    }
    if (status === 'pending' && !(aiReview && aiReview.note)) {
      aiReview = { pass: null, note: needReview ? 'AI 初审未给出通过结论，转人工复核' : '转人工复核', at: new Date().toISOString() };
    }
    // 草稿转正：以草稿里已有的图为底，叠上这次新传的（keepExisting / removedImages / imageOrder
    // 与编辑作品同一套协议，前端复用）。校验全过之后才动图片，草稿里的图不会因为一次失败的上传被删掉。
    const imgBase = draft
      ? { image: draft.image || '', thumb: draft.thumb || '', qrcode: draft.qrcode || '', favicon: draft.favicon || '', liveVideo: draft.liveVideo || '', images: (draft.images || []).slice() }
      : { image: '', thumb: '', qrcode: '', favicon: '', liveVideo: '', images: [] };
    applyImageChanges(imgBase, req);
    // 「第一张图当封面」兜底：没单独传封面时，取作品图片第一张当封面，
    // 并从宣传图里去掉（否则详情页 [封面, ...宣传图] 会把同一张图展示两遍）
    if (!imgBase.image && imgBase.images.length) {
      imgBase.image = imgBase.images.shift();
      imgBase.thumb = imgBase.image;
    }
    const work = {
      id: newWorkId(),
      title: String(title).slice(0, 100),
      author: authorName,
      userId: user ? user.id : null,
      anon: false,   // 2026-12-09 不再有匿名作品；无账号投稿仍保留 lookupToken / submitIp 供后续认领
      prompt: String(prompt || '').slice(0, 3000),
      // 英文版内容（2026-12-03 /en）：投稿表单勾「提供英文版」后随表单提交，没填存空串
      ...enFieldsOf(req.body),
      category: (cats => cats[0] || DEFAULT_CATEGORIES[0])(parseCats(req.body.categories)),
      categories: (cats => cats.length ? cats : [DEFAULT_CATEGORIES[0]])(parseCats(req.body.categories)),
      type: types[0],
      types: types,
      link: (linkVal && !onlyMini(types)) ? linkVal.slice(0, 500) : '',
      site: normSite(req.body.site),
      // 小程序直达链接（原样保存，#小程序:// 不能被补成 http）；与小程序码并存，有它就能直接跳
      miniLink: normMiniLink(req.body.miniLink),
      image: imgBase.image,
      thumb: imgBase.thumb || imgBase.image,
      qrcode: imgBase.qrcode,
      // 作品图标（选填）：投稿时传了才有，没传就空——首页「即将上架」那排只挑有图标的露
      favicon: imgBase.favicon || '',
      // 实况图短视频（2026-12-21）：选填，传了才是实况图（卡片悬停 / 详情长按播放），没传就是普通静态图
      liveVideo: imgBase.liveVideo || '',
      images: imgBase.images.slice(0, 9),
      status: status,
      stage: stage,
      progress: stage === 'wip' ? clampProgress(req.body.progress) : null,
      eta: stage === 'wip' ? normEta(req.body.eta) : '',
      progressLog: stage === 'wip' ? [{
        at: new Date().toISOString(),
        text: String(prompt || '').slice(0, 200),
        progress: clampProgress(req.body.progress)
      }] : [],
      watchers: [],
      featured: false,
      pinned: false,
      openSource: parseOpenSource(req.body.openSource),
      repo: repoVal,
      // 2026-12-21 站长：企业入驻并入普通作品接口，不再单走 /api/enterprise/apply。
      // 从 /publish?kind=enterprise 进来的投稿带 enterprise=1，存下来供后台统计企业入驻数；
      // 展示/排序/权益与普通作品完全一致，只是一个来源标记。编辑作品不覆盖原值。
      enterprise: String(req.body.enterprise) === '1',
      ...paidFieldsOf(req.body),
      reports: 0,
      likes: 0,
      views: 0,
      // 投稿时勾选《作品规范》与「本人创作/已获授权」的时间，留作「平台已尽提示义务」的凭据
      // （字符串 '1' 与 JSON 数字 1 都算确认，见上方密钥投稿的同款口径）
      agreeAt: String(req.body.agreeRules) === '1' ? new Date().toISOString() : '',
      // 定时发布：createdAt 直接写成上架时刻，让最新 / 日榜 / 期刊窗口 / 上架天数全部按它算，
      // 与「立即发布」共用一套排序口径；submittedAt 留真实提交时刻做审计；publishAt 作可见性闸门。
      // 立即发布：publishAt 留空，createdAt 照旧是此刻，行为零变化。
      submittedAt: new Date().toISOString(),
      publishAt: publishAt || '',
      createdAt: publishAt || new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    if (linksMap) work.links = linksMap;
    applyTitleParts(work, req.body);   // 名字 / 一句话介绍分开存（卡片直接分两行，不靠猜）
    applyContentFields(work, req.body);   // 「一眼看懂」五件套：选填，缺了不拦发布
    // 关键词落库：作者填的就存他的，没填就按标题 / 简介 / 分类自动配几个（存下来，
    // 下次打开编辑页能看到「系统给我配了什么」，可以直接改）。
    // 作者填的词过受控词表闸门：能归到站内标签的自动归（记账工具→记账），
    // 全新词保留在作品上但登记待审、暂不进标签广场（2026-12-09）
    let kwGuard = null;
    if (kwInput) kwGuard = applyKeywordGuard(work, kwInput);
    else work.keywords = autoKeywords(work);
    if (aiReview) work.aiReview = aiReview;        // AI 初审意见存档（管理端可见，人工终审参考）
    if (viaKey) work.via = 'publish-key';          // 密钥投稿来源标记（后台追溯用）
    if (watchHits.length) work.watchHits = watchHits;   // 命中重点复核词（后台列表挂「重点复核」小标）
    // 灯火解锁不再强制作者已认领（2026-12-12 站长定）：匿名/未认领作品也能设解锁价，
    // 访客解锁的灯火按「记在作品上」处理（tips.onWorkOnly），作者日后认领时由 settleAnonymousTips 一次性结算。
    // 解锁接口 /api/works/:id/unlock 同步放开了 !owner 的拦截，两处口径保持一致。
    if (!user) {
      work.lookupToken = randomToken();   // 匿名投稿：凭这个 token 回来看审核进度
      // 匿名投稿记一份投稿 IP 指纹（与账号 regIp 同一套哈希，不存明文）：
      // 同一个人在同一个出口注册账号后，系统凭它把「这台机器投的、还没归属的作品」
      // 列出来问一句「是你的吗」，点确认就当场认领（见 /api/claim/ip-candidates）。
      work.submitIp = ipKeyOf(req);
    }
    // 预告卡不发上传奖励 / 开源奖励：避免「先挂个预告把首件 200 盏灯火骗走」，上线时再补
    const uploadReward = stage === 'wip' ? null : planUploadReward(work, user);
    // 首次提交填了源码仓库：读一次 GitHub 公开信息，记归属与 star 基线；
    // 仓库打不开 / 高 star 且归属存疑 → 打「需核定」标记，领奖时强制转人工，别人拿高 star 链接骗不到灯火
    if (work.repo) await stampRepoOnWork(work, user);
    works.push(work);
    const uploadInstant = payUploadRewardInstant(work);   // 首件即时款：作品已过审且正式上线才发
    const osBonusNow = stage === 'wip' ? 0 : grantOpenSourceBonus(work);
    saveWorks();
    announceWorkVisible(work, 'new-work');
    autoFlagOverseas(work);   // 海外站自动判定（2026-12-15）：命中异步补 overseas 标记，不阻塞投稿响应
    autoFillWorkFavicon(work);   // 作品图标（2026-12-26）：投稿没带图标就自动抓官网 icon 补上（异步，不阻塞响应）
    // 草稿转正完成：只删草稿记录，图片文件已经归作品了，一个都不能删
    if (draft) {
      drafts = drafts.filter(x => x.id !== draft.id);
      saveDrafts();
    }
    res.status(201).json({
      ...publicWork(work, user),
      status: work.status,
      stage: work.stage,
      needReview: status === 'pending',
      aiReview,
      // 「发布成功」弹窗那句「感谢你的第 N 件创作」：登录用户的全部作品数（works 此时
      // 已 push 进本次新投稿，所以算出来就是含本件的自然序号）；匿名投稿没有账号，恒为 0
      myWorks: user ? works.filter(w => w.userId === user.id).length : 0,
      anonymous: false,
      statusUrl: work.lookupToken ? '/s/' + work.lookupToken : '',
      osBonus: osBonusNow,   // 只报本次实发，避免前端误弹「已到账」
      uploadReward: uploadReward ? uploadReward.amount : 0,   // 本件奖励总额
      uploadRewardInstant: uploadInstant,                     // 本次实际即时到账
      uploadRewardRest: uploadReward ? Math.max(0, uploadReward.amount - uploadReward.instant) : 0,
      uploadRewardReadyHours: uploadReward ? uploadReward.readyHours : 0,
      // 关键词回执：新词在等站长确认（不影响作品展示与搜索），归一了的词告诉作者改成了什么
      keywordsPending: kwGuard ? kwGuard.pending : [],
      keywordsAliased: kwGuard ? kwGuard.aliased : []
    });
  });
});

// ---------- 即将上线：预告卡（wip）与平台上架审核中（reviewing） ----------
// 这一栏和主信息流分开展示：主列表、榜单、精选、搜索都只收 isVisible（已上线）的作品，
// 所以预告不会拉低信息流质量，也不会被当成可体验的作品去投放推广。
app.get('/api/upcoming', (req, res) => {
  const user = currentUser(req);
  const limit = Math.min(20, Math.max(1, parseInt(req.query.limit) || 8));
  const items = enList(filterBlocked(works.filter(w => isComing(w)), user))
    .sort((a, b) => ((b.watchers || []).length - (a.watchers || []).length)
      || (new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt)))
    .slice(0, limit)
    .map(w => publicWork(w, user));
  res.json({ items });
});

// ---------- 作品主题归类（2026-12-22）----------
// 作品被系统归到某主题后，作者可在「作品归类」通知里点「调整归类」自己选。
// 33 个主题来自 content/topics.json（发布内容，与专题墙同一份）；最多选 3 个，和 topicSlugs 口径一致。
// 2026-12-22 站长改口径：作者提交后**不直接生效**，先进待审台账（data/topic-cls-pending.json），
// 站长在后台「归类待审」点通过才写回 topicSlugs、点了驳回发回执——防有人乱提交把作品归到不合适的主题。
function topicClsPendingList() {
  const a = readJSON('topic-cls-pending.json', []);
  return Array.isArray(a) ? a : [];
}
function saveTopicClsPending(list) {
  // 防台账无限长：待审的全留，已审的只留最近 300 条（够站长回看，不至于把文件撑大）
  const pend = list.filter(x => x && x.status === 'pending');
  const done = list.filter(x => x && x.status !== 'pending')
    .sort((a, b) => String(b.reviewedAt || b.at || '').localeCompare(String(a.reviewedAt || a.at || '')))
    .slice(0, 300);
  writeJSON('topic-cls-pending.json', pend.concat(done));
}
function topicClsPendingCount() {
  return topicClsPendingList().filter(x => x && x.status === 'pending').length;
}

app.get('/api/works/:id/topic-assign', (req, res) => {
  const w = works.find(x => x.id === req.params.id && !x.deleted);
  if (!w) return res.status(404).json({ error: '作品不存在' });
  const td = topicsData();
  const topics = (td.topics || []).map(t => ({ slug: t.slug, title: t.title }));
  res.json({ ok: true, workId: w.id, title: w.title || '',
    topicSlugs: Array.isArray(w.topicSlugs) ? w.topicSlugs.slice() : [], topics });
});
// 提交调整申请（不是直接改）：校验 slug 白名单 / 去重 / 截断 3 个；同作品已有待审的直接替换，不堆多条。
app.post('/api/works/:id/topic-assign', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const w = works.find(x => x.id === req.params.id && !x.deleted);
  if (!w) return res.status(404).json({ error: '作品不存在' });
  if (w.userId !== user.id) return res.status(403).json({ error: '只能申请修改自己作品的归类' });
  // 一人一天 20 次封顶：正常作者改一两次就定了，刷接口的也刷不动
  if (!rateLimit('topiccls:' + user.id, 20, 86400000)) return res.status(429).json({ error: '提交太频繁了，明天再试' });
  const td = topicsData();
  const valid = new Set((td.topics || []).map(t => t.slug));
  let slugs = Array.isArray(req.body && req.body.slugs) ? req.body.slugs : [];
  slugs = [...new Set(slugs.map(s => String(s).trim()).filter(s => valid.has(s)))].slice(0, 3);
  if (!slugs.length) return res.status(400).json({ error: '请至少选择一个主题' });
  const oldSlugs = Array.isArray(w.topicSlugs) ? w.topicSlugs.slice() : [];
  const same = oldSlugs.length === slugs.length && oldSlugs.every(s => slugs.includes(s));
  if (same) return res.status(400).json({ error: '这件作品已经归在所选主题下了，不用调整' });
  const names = slugs.map(s => ((td.topics || []).find(t => t.slug === s) || {}).title).filter(Boolean);
  const wt = String(w.title || '').slice(0, 30);
  const list = topicClsPendingList();
  const entry = {
    id: 'tcp' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    workId: w.id, workTitle: String(w.title || '').slice(0, 80),
    userId: user.id, authorName: String(user.nickname || user.username || '').slice(0, 40),
    oldSlugs, slugs, at: new Date().toISOString(), status: 'pending'
  };
  const idx = list.findIndex(x => x && x.workId === w.id && x.status === 'pending');
  if (idx >= 0) list[idx] = entry; else list.unshift(entry);
  saveTopicClsPending(list);
  // 回执：告诉作者已提交、在等审核（同作品同组合去重，反复点不反复发）
  addNotice(user.id, {
    kind: 'topic-cls', key: 'topic-cls-submit:' + w.id + ':' + slugs.slice().sort().join(','),
    title: '《' + wt + '》的归类调整已提交审核',
    text: '你申请把它的主题改为「' + names.join('、') + '」，站长审核通过后会更新到主题墙，结果会在这里通知你。',
    workId: w.id, workTitle: wt
  });
  // 这条作品原来的「被归类」告知顺手标已读：作者已经表过态，别让旧提醒还亮红点
  let marked = 0;
  notices.forEach(n => {
    if (n.userId === user.id && n.key === 'topic-cls:' + w.id && !n.read) { n.read = true; marked++; }
  });
  if (marked) saveNotices();
  res.json({ ok: true, pending: true, slugs, names });
});

// 后台「归类待审」列表：pending 在前（新→旧），后面跟最近 50 条已审。
// 标题按当前主题表实时翻译；作品已删/已改名都取当下的值，免得审核时看到旧信息。
app.get('/api/admin/topic-cls/pending', requireAdmin, (req, res) => {
  const td = topicsData();
  const titleOf = new Map((td.topics || []).map(t => [t.slug, t.title]));
  const names = arr => (Array.isArray(arr) ? arr : []).map(s => titleOf.get(s) || s);
  const dec = x => {
    const w = works.find(z => z.id === x.workId && !z.deleted);
    const cur = w && Array.isArray(w.topicSlugs) ? w.topicSlugs : (x.oldSlugs || []);
    return {
      id: x.id, workId: x.workId, workTitle: (w && w.title) || x.workTitle || '',
      authorName: x.authorName || '', workAlive: !!w,
      curSlugs: cur, curTitles: names(cur),
      newSlugs: x.slugs || [], newTitles: names(x.slugs || []),
      at: x.at || '', status: x.status || 'pending',
      reason: x.reason || '', reviewedAt: x.reviewedAt || ''
    };
  };
  const all = topicClsPendingList();
  const items = all.filter(x => x && x.status === 'pending')
    .sort((a, b) => String(b.at || '').localeCompare(String(a.at || ''))).map(dec);
  const recent = all.filter(x => x && x.status !== 'pending')
    .sort((a, b) => String(b.reviewedAt || '').localeCompare(String(a.reviewedAt || ''))).slice(0, 50).map(dec);
  res.json({ ok: true, items, recent });
});

// 审核：通过＝写回 topicSlugs + 给作者发「已通过」回执；驳回＝不改作品 + 发「未通过」回执（可带一句原因）。
app.post('/api/admin/topic-cls/review', requireAdmin, (req, res) => {
  const id = String((req.body && req.body.id) || '');
  const action = String((req.body && req.body.action) || '');
  const reason = String((req.body && req.body.reason) || '').trim().slice(0, 100);
  if (action !== 'approve' && action !== 'reject') return res.status(400).json({ error: 'action 只能是 approve / reject' });
  const list = topicClsPendingList();
  const it = list.find(x => x && x.id === id);
  if (!it) return res.status(404).json({ error: '申请不存在' });
  if (it.status !== 'pending') return res.status(400).json({ error: '这条已经审核过了' });
  const w = works.find(x => x.id === it.workId && !x.deleted);
  if (!w) return res.status(404).json({ error: '作品已删除，无法审核' });
  const td = topicsData();
  const titleOf = new Map((td.topics || []).map(t => [t.slug, t.title]));
  const wt = String(w.title || '').slice(0, 30);
  it.reviewedAt = new Date().toISOString();
  if (action === 'approve') {
    const slugs = (it.slugs || []).filter(s => titleOf.has(s)).slice(0, 3);
    if (!slugs.length) return res.status(400).json({ error: '申请里的主题已失效，请驳回' });
    w.topicSlugs = slugs;
    w.topicClsAt = it.reviewedAt;
    w.topicClsBy = 'author';   // 语义仍是「作者自己选的」（站长审核通过），别被自动分类/存量补跑覆盖
    saveWorks();
    it.status = 'approved';
    saveTopicClsPending(list);
    const names = slugs.map(s => titleOf.get(s));
    addNotice(it.userId, {
      kind: 'topic-cls', key: 'topic-cls-done:' + w.id + ':' + slugs.slice().sort().join(','),
      title: '《' + wt + '》的归类调整已通过',
      text: '已按你的选择调整到「' + names.join('、') + '」，合集页稍后即可看到。',
      workId: w.id, workTitle: wt
    });
    return res.json({ ok: true, status: 'approved', slugs, names });
  }
  it.status = 'rejected';
  it.reason = reason;
  saveTopicClsPending(list);
  const curNames = (Array.isArray(w.topicSlugs) ? w.topicSlugs : []).map(s => titleOf.get(s)).filter(Boolean);
  addNotice(it.userId, {
    kind: 'topic-cls', key: 'topic-cls-rej:' + it.id,
    title: '《' + wt + '》的归类调整未通过',
    text: (reason ? '原因：' + reason + '。' : '') + '这件作品仍归在' + (curNames.length ? '「' + curNames.join('、') + '」' : '原归类') + '。',
    workId: w.id, workTitle: wt
  });
  res.json({ ok: true, status: 'rejected' });
});

// 催更 / 预约：登录后点「上线提醒我」，作品上线时收到站内消息
app.post('/api/works/:id/watch', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!rateLimit('watch:' + user.id, 120, 60000)) return res.status(429).json({ error: '操作过于频繁' });
  const w = works.find(x => x.id === req.params.id);
  if (!w || !isPublished(w)) return res.status(404).json({ error: '作品不存在' });
  const on = !!(req.body && req.body.on);
  if (!Array.isArray(w.watchers)) w.watchers = [];
  const i = w.watchers.findIndex(x => x.userId === user.id);
  if (on && i === -1) w.watchers.push({ userId: user.id, at: new Date().toISOString() });
  else if (!on && i !== -1) w.watchers.splice(i, 1);
  saveWorks();
  res.json({ ok: true, watched: on, watchCount: w.watchers.length });
});

// 更新进度 / 切换阶段（只有作者本人）：
//   wip 里更新完成度、写一条进度日志；reviewing/wip 一键「我上线了」；已上线也能退回预告
app.post('/api/works/:id/stage', async (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const w = works.find(x => x.id === req.params.id);
  if (!w) return res.status(404).json({ error: '作品不存在' });
  if (w.userId !== user.id) return res.status(403).json({ error: '只能改自己的作品' });

  const next = STAGES.includes(req.body && req.body.stage) ? req.body.stage : stageOf(w);
  // 上线前必须有能点的入口：不然「上线」了访客点开是空的，比预告还糟
  if (next === 'live') {
    const err = validateTypeRequired(typesOf(w), w.link, w.qrcode);
    if (err) return res.status(400).json({ error: '还不能上线：' + err });
  }
  if (next === 'wip' && stageOf(w) !== 'wip') {
    const myWip = works.filter(x => x.userId === user.id && stageOf(x) === 'wip' && x.status !== 'rejected').length;
    if (myWip >= WIP_MAX_PER_USER)
      return res.status(400).json({ error: `预告卡最多同时挂 ${WIP_MAX_PER_USER} 张` });
  }

  // 进度说明会公开展示（预告卡 / 进度日志）：AI 初审，明确违规直接拒
  const note = String((req.body && req.body.note) || '').trim();
  if (note) {
    const ai = await aiReviewGate('作品进度说明：' + note);
    if (ai.pass === false) {
      return res.status(400).json({ error: '进度说明疑似违规' + (ai.reason ? '：' + ai.reason : '') + '，请修改后再更新' });
    }
  }

  const prev = setWorkStage(w, next, {
    progress: req.body ? req.body.progress : undefined,
    eta: req.body ? req.body.eta : undefined,
    note: note
  });

  saveWorks();
  if (next === 'live' && prev !== 'live') announceWorkVisible(w, 'stage-live');   // 预告卡上线：这一刻才第一次可访问（也是关注者第一次值得被通知）
  res.json({ ok: true, prev, ...publicWork(w, user) });
});

// 编辑自己的作品
app.put('/api/works/:id', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  upload(req, res, async err => {
    if (err) return res.status(400).json({ error: '上传失败：' + err.message });
    // 服务端兜底压缩（大图缩到 1600 宽、摆正 EXIF、qrcode 不碰）。失败不影响上传。
    await compressUploads(req);
    const w = works.find(x => x.id === req.params.id);
    if (!w) return res.status(404).json({ error: '作品不存在' });
    // 站长账号可以在前台直接改任意作品（含别人认领的、还没认领的）；普通用户只能改自己的。
    // 站长的改动要按「作者身份」处理后续副作用（仓库归属 / 开源奖励 / 同意凭据），不能算到站长头上。
    const siteOwnerEdit = isSiteOwner(user) && w.userId !== user.id;
    if (w.userId !== user.id && !siteOwnerEdit) return res.status(403).json({ error: '只能编辑自己的作品' });
    const author = siteOwnerEdit ? (users.find(u => u.id === w.userId) || null) : user;
    const siteLinkBefore = (w.site || '') + '|' + (w.link || '');   // 海外站自动判定用：只认这次真改了产品主页/链接（2026-12-15）

    // 新上传的图片过官方内容安全闸（编辑换图与投稿同一口径；没传图就直接放行，不烧配额）
    const imgCheck = await wechatImgCheckUploads(req);
    if (imgCheck.pass === false) {
      return res.status(400).json({ error: '图片未通过平台内容安全检测，请更换图片后重试' });
    }
    // 更新说明会公开给访客、也会推给关注者，先过一遍内容闸再动作品字段。
    // 和进度说明同一口径：没配智谱 key 时 pass=null（转人工），不拦正常编辑。
    const updateNote = String(req.body.updateNote || '').trim().slice(0, 120);
    if (updateNote) {
      const aiNote = await aiReviewGate('作品更新说明：' + updateNote);
      if (aiNote.pass === false) {
        return res.status(400).json({ error: '更新说明疑似违规' + (aiNote.reason ? '：' + aiNote.reason : '') + '，请修改后再保存' });
      }
    }

    const { title, prompt, category, link, type } = req.body;
    // 形态必填校验：先按「改动后的预期状态」校验，通过后才动字段与文件
    const nextTypes = (req.body.types !== undefined || type) ? normalizeTypes(req.body.types || type) : typesOf(w);
    // 按形态的多个链接：请求里带了就更新，没带就沿用已有
    let linksMap;
    if (req.body.links !== undefined) {
      linksMap = normLinksMap(req.body.links, nextTypes);
      if (linksMap) w.links = linksMap; else delete w.links;
    } else {
      linksMap = w.links || null;
    }
    const nextLink = (link !== undefined ? String(link).trim() : '')
      || (linksMap && (linksMap.Web || Object.values(linksMap)[0]))
      || (req.body.links !== undefined ? '' : (w.link || '')); // 带 links 时不再兜底旧 w.link
    const nextQr = (req.files && req.files.qrcode && req.files.qrcode[0]) ? 'new'
      : (String(req.body.removeQrcode) === '1' ? '' : (w.qrcode || ''));
    const typeErr = validateTypeRequired(nextTypes, nextLink, nextQr);
    if (typeErr) return res.status(400).json({ error: typeErr });

    // 2026-12-24 同投稿口径：作品介绍至少 80 字；但原样没改的放行，老薄页只改个链接不该被卡死。
    if (prompt !== undefined && String(prompt).trim() !== String(w.prompt || '').trim()
        && stageOf(w) !== 'wip' && md.plain(String(prompt || '')).length < 80) {
      return res.status(400).json({ error: '作品介绍至少 80 字：写清做什么、给谁用、怎么体验；写不够可以点下面的「AI 润色」' });
    }

    if (title) w.title = String(title).slice(0, 100);
    if (prompt !== undefined) w.prompt = String(prompt).slice(0, 3000);
    applyTitleParts(w, req.body);   // 作者编辑：名字 / 一句话介绍分开存（清空介绍框则删掉旧介绍）
    applyContentFields(w, req.body);   // 「一眼看懂」五件套：清空某一项＝删掉该项，不再展示
    // 关键词：带了就整组覆盖（空数组＝作者清空了，不再自动补），没带保持原样。
    // 过受控词表闸门：能归到站内标签的自动归（作品页立刻看到规范名），全新词登记待审（2026-12-09）
    let kwGuard = null;
    if (req.body.keywords !== undefined) kwGuard = applyKeywordGuard(w, sanitizeKeywords(req.body.keywords));
    if (req.body.categories !== undefined) {
      const cats = parseCats(req.body.categories);
      if (cats.length) { w.categories = cats; w.category = cats[0]; }
    } else if (category && categories.includes(category)) {
      // 老客户端只传单值：更新主分类，其余分类保留
      w.category = category;
      if (Array.isArray(w.categories) && w.categories.length) w.categories = [category, ...w.categories.slice(1)];
    }
    if (req.body.types !== undefined || type) applyTypes(w, normalizeTypes(req.body.types || type));
    // links 字段接管后同步遗留单链接：全清空时一并清掉，否则回填/展示会"复活"
    if (req.body.links !== undefined) w.link = (linksMap && (linksMap.Web || Object.values(linksMap)[0])) || '';
    if (req.body.openSource !== undefined) w.openSource = parseOpenSource(req.body.openSource);
    const repoBefore = w.repo;
    if (req.body.repo !== undefined) w.repo = normRepo(req.body.repo);
    if (w.openSource === true && !w.repo) return res.status(400).json({ error: '标注开源时请填写源码仓库地址' });
    // 只拦「这次改了仓库地址」的情况：历史上存下的非白名单链接仍可原样保存，不让人卡死
    if (w.repo && w.repo !== repoBefore && !repoHostAllowed(w.repo))
      return res.status(400).json({ error: repoRejectMsg() });
    // 收费 / 送灯火 / 灯火解锁：统一口径（paidModel 决定 paid 与 lampPrice，见 applyPaidFields）
    if (req.body.paid !== undefined || req.body.paidModel !== undefined) applyPaidFields(w, req.body);
    if (link !== undefined) {
      let lv = String(link).trim();
      if (lv && !/^https?:\/\//i.test(lv)) lv = 'https://' + lv;
      w.link = lv.slice(0, 500);
    }
    if (req.body.site !== undefined) w.site = normSite(req.body.site); // 产品主页：传了就更新（可清空）
    // 小程序直达链接：传了就整组覆盖（空串＝作者清空），不传保持原样。
    // 编辑器始终带这个字段（含空值），所以作者把链接删掉能真正清掉。
    if (req.body.miniLink !== undefined) w.miniLink = normMiniLink(req.body.miniLink);

    applyImageChanges(w, req);

    // 编辑页也带「作品当前状态」：改了就跟进（含「我上线了」的补奖励 + 通知催更）
    if (req.body.stage !== undefined) {
      const nextStage = STAGES.includes(req.body.stage) ? req.body.stage : stageOf(w);
      if (nextStage === 'live' && stageOf(w) !== 'live') {
        const sErr = validateTypeRequired(typesOf(w), w.link, w.qrcode);
        if (sErr) return res.status(400).json({ error: '还不能上线：' + sErr });
      }
      // 编辑页带的进度说明同样公开：AI 初审，明确违规直接拒
      const stageNote = String(req.body.stageNote || '').trim();
      if (stageNote) {
        const aiNote = await aiReviewGate('作品进度说明：' + stageNote);
        if (aiNote.pass === false) {
          return res.status(400).json({ error: '进度说明疑似违规' + (aiNote.reason ? '：' + aiNote.reason : '') + '，请修改后再保存' });
        }
      }
      setWorkStage(w, nextStage, {
        progress: req.body.progress, eta: req.body.eta, note: stageNote
      });
    }

    // 定时发布改期（2026-12-07）：只认「还没到点的定时作品」。
    // 已上线的作品传 publishAt 一律忽略——不能把已进榜 / 已进期刊窗口的作品倒退回未来，否则口径全乱。
    // 表单带了 publishAt 字段就处理：空＝取消定时改立即发布，非空＝改到新时刻。
    if (isScheduledPending(w) && req.body.publishAt !== undefined) {
      const raw = String(req.body.publishAt || '').trim();
      if (!raw) {
        // 取消定时，立刻上线：上架时刻改成当下，公告标记清掉让巡检补推
        w.publishAt = '';
        w.createdAt = new Date().toISOString();
        w.announceAt = '';
        if (w.uploadReward && !w.uploadReward.paid) {
          // 观察期从新的上架时刻重新起算
          const delay = w.uploadReward.readyHours ? w.uploadReward.readyHours * 3600e3 : 0;
          w.uploadReward.readyAt = new Date(Date.now() + delay).toISOString();
        }
      } else {
        const norm = normalizePublishAt(raw, stageOf(w));
        if (norm === 'bad') return res.status(400).json({ error: '定时发布时间格式不对' });
        if (norm === 'too-soon') return res.status(400).json({ error: '定时发布时间至少要晚于现在 5 分钟' });
        if (norm === 'too-far') return res.status(400).json({ error: '最多只能定时到 14 天后发布' });
        if (norm === 'stage') return res.status(400).json({ error: '只有「已经上线」的作品才能定时发布' });
        // 改期：createdAt 跟着新时刻走，最新 / 榜单 / 期刊窗口自动对齐；公告还没发过，标记不用动
        w.publishAt = norm;
        w.createdAt = norm;
        if (w.uploadReward && !w.uploadReward.paid) {
          const delay = w.uploadReward.readyHours ? w.uploadReward.readyHours * 3600e3 : 0;
          w.uploadReward.readyAt = new Date(Date.parse(norm) + delay).toISOString();
        }
      }
    }

    // 被下架的作品编辑后回到「待审核」，改好重新提交等人工复核。
    // 2026-11-13 修：原来这里写的是「AI 初审通过就直接恢复上线」——实测（本地配了智谱 key）
    // 作者改个标题一保存，AI 判 pass 就当场 approved，等于没人审核、下架白下。
    // 口径：下架是人的决定，撤销也只能人来做；AI 只用来拦明显违规（结果存 aiReview 供人工参考），
    // 不再具备「放行上线」的权力。站长亲手改的（siteOwnerEdit）照旧直接放出去。
    if (w.status === 'rejected') {
      if (siteOwnerEdit) {
        w.status = 'approved';
        delete w.offlineReason;
      } else {
        const ai = await aiReviewGate([w.title, w.author, w.prompt, w.link].filter(Boolean).join('\n'));
        w.aiReview = ai;
        w.status = 'pending';
        delete w.offlineReason;
        // 让作者知道「这次不是立刻可见」：后台待审列表里也会出现这一条
        if (w.userId) {
          addNotice(w.userId, {
            kind: 'system',
            title: `「${w.title}」已重新提交，等复核`,
            text: '改动已保存。这件之前被收起来过，这次会由人再看一遍，通过就恢复展示；不用重复提交，处理完会再通知你。',
            workId: w.id
          });
        }
      }
    }

    // 第一次填仓库 / 改仓库地址：读一次公开信息，换链接要重置基线并清掉旧的核定状态
    const repoChanged = !!repoBefore && w.repo !== repoBefore;
    if (w.repo && (!repoBefore || repoChanged)) await stampRepoOnWork(w, author, { changed: repoChanged });

    const osWas = w.openSource;
    // 站长代改别人的作品：不发开源奖励（那是作者自己的合规行为，站长改标不该变成发灯火），
    // 但作品上该有的字段照常更新
    const osBonusNow = siteOwnerEdit ? 0 : grantOpenSourceBonus(w);   // 编辑时改成开源也补送（一件作品只送一次）
    // 方案 A：作者自己把开源改回闭源，同样保留奖励、只通知
    if (!siteOwnerEdit && osWas === true && w.openSource === false && w.userId) {
      addNotice(w.userId, {
        kind: 'system', title: '作品已改为闭源',
        text: `「${w.title}」已改为闭源。已发放的开源奖励灯火会保留，不会收回。`
      });
    }
    // 编辑留痕：作者每次保存都重申遵守规范（前端编辑模式默认勾选），记最后一次同意时间。
    // 只存 agreeAtEdited，不覆盖首投的 agreeAt——两份凭据一起构成完整的提示链。
    // 站长代改不能替作者签这份承诺，跳过。
    if (!siteOwnerEdit && req.body.agreeRules === '1') w.agreeAtEdited = new Date().toISOString();
    if (siteOwnerEdit) {
      // 站长代改留痕：后台 / 作者看数据时能分清「作者自己改的」和「站长改的」
      w.adminEditAt = new Date().toISOString();
      w.adminEditBy = user.username;
    }
    // 重点复核词：把文案 / 链接改成代理、翻墙这类服务，同样转人工（编辑不该是绕审核的后门）。
    // 只对「这次新出现的词」转审——上一版就被人工看过、留在 watchHits 里的同一批词，
    // 作者再保存一次不该又卡住，否则一件正常工具改个错别字也要重审。
    if (!siteOwnerEdit) {
      const hitsNow = watchHitsOf(watchTextOfWork(w));
      const prev = Array.isArray(w.watchHits) ? w.watchHits : [];
      const fresh = hitsNow.filter(h => !prev.some(p => String(p).toLowerCase() === h.toLowerCase()));
      if (hitsNow.length) w.watchHits = hitsNow; else delete w.watchHits;
      if (fresh.length && (w.status || 'approved') === 'approved') {
        w.status = 'pending';
        delete w.offlineReason;
        if (w.userId) {
          addNotice(w.userId, {
            kind: 'system',
            title: `「${w.title}」已保存，等人工复核`,
            text: '改动已保存。这次改动需要人再看一遍，通过后照常展示；不用重复提交，处理完会通知你。',
            workId: w.id
          });
        }
      }
    }
    // 记录这次编辑：任何保存都刷新 updatedAt（首页「最新」据此排序），
    // 但只有作者写下说明才进公开的时间线、才通知关注者——避免改个错别字也刷屏。
    w.updatedAt = new Date().toISOString();
    if (updateNote) {
      if (!Array.isArray(w.updateLog)) w.updateLog = [];
      w.updateLog.unshift({ at: w.updatedAt, text: updateNote });
      if (w.updateLog.length > 30) w.updateLog.length = 30;
    }
    saveWorks();
    if (updateNote && w.userId && isVisible(w)) {
      try { notifyFollowersWorkUpdate(w, updateNote); }
      catch (e) { console.log('[follow] 更新通知失败：' + e.message); }
    }
    baiduPushWork(w, 'edit');   // 内容改了值得让百度重抓一次（24 小时内不重复推）
    // 产品主页 / 链接换了才重新自动判一次海外（2026-12-15）：作者编辑改不到 overseas 字段
    if (((w.site || '') + '|' + (w.link || '')) !== siteLinkBefore) autoFlagOverseas(w);
    // 作品图标（2026-12-26）：保存后还没有图标、且这次没主动删图标 → 自动抓一张官网 icon 补上
    if (!w.favicon && String(req.body.removeFavicon) !== '1') autoFillWorkFavicon(w);
    res.json({
      ...publicWork(w, user), osBonus: osBonusNow, osDowngraded: osWas === true && w.openSource === false,
      // 关键词回执（2026-12-09）：新词在等站长确认，不影响作品展示
      keywordsPending: kwGuard ? kwGuard.pending : [],
      keywordsAliased: kwGuard ? kwGuard.aliased : []
    });
  });
});

// 删除作品：作者本人，或站长在前台「站长视角」卡代删别人的作品。
// 2026-12-15 站长要求把删除放到前台卡上；权限口径与 PUT /api/works/:id 的 siteOwnerEdit 一致
// ——isSiteOwner 放行，普通用户仍只能删自己的。代删是不可逆操作且作品随后被抹掉，
// 不像编辑那样能留 adminEditBy 在作品上，所以另写一笔 admin-audit.json，出事可倒查。
app.delete('/api/works/:id', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const idx = works.findIndex(x => x.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: '作品不存在' });
  const ownerDel = works[idx].userId === user.id;
  const siteOwnerDel = isSiteOwner(user) && !ownerDel;
  if (!ownerDel && !siteOwnerDel) return res.status(403).json({ error: '只能删除自己的作品' });

  const [removed] = works.splice(idx, 1);
  if (siteOwnerDel) {
    // 这条路由不在 /api/admin 闸门下，全局审计不覆盖，这里单独补一笔（失败不影响删除主流程）
    try {
      const f = path.join(DATA_DIR, 'admin-audit.json');
      let list = [];
      try { list = JSON.parse(fs.readFileSync(f, 'utf-8')); } catch { /* 首次为空 */ }
      if (!Array.isArray(list)) list = [];
      list.push({
        t: new Date().toISOString(), name: user.username || adminWho(req), method: 'DELETE',
        url: '/api/works/' + removed.id,
        what: '站长前台删除作品「' + String(removed.title || removed.id).slice(0, 40) + '」（连图一起删，原作者 ' + (removed.userId || '匿名') + '）',
        ip: clientIp(req)
      });
      if (list.length > 2000) list = list.slice(-2000);
      fs.writeFileSync(f, JSON.stringify(list));
    } catch { /* 审计失败不影响删除主流程 */ }
  }
  tombWorkSlug(removed);   // 2026-12-10：删掉的地址立碑，别让老名片指到以后的新作品上
  saveWorks();
  comments = comments.filter(c => c.workId !== removed.id); // 清理该作品的评论
  saveComments();
  invalidateCommentCounts();
  [removed.image, removed.thumb, removed.qrcode, removed.liveVideo].concat(removed.images || []).forEach(img => {
    if (!img) return;
    const p = path.join(UPLOAD_DIR, path.basename(img));
    if (fs.existsSync(p)) fs.unlinkSync(p);
  });
  res.json({ ok: true });
});

// 作者自主下架 / 重新上架：只改 hidden 标记，数据（浏览/点赞/灯火/推广）全部保留。
// 下架 = 不进首页/列表/榜单/精选/搜索/sitemap，别人打开详情一律 404；作者本人随时可重新上架。
app.post('/api/works/:id/visibility', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const w = works.find(x => x.id === req.params.id);
  if (!w) return res.status(404).json({ error: '作品不存在' });
  if (w.userId !== user.id) return res.status(403).json({ error: '只能下架或上架自己的作品' });
  if (w.status === 'rejected') return res.status(400).json({ error: '作品已被管理员下架，请联系站长处理' });
  const next = !!req.body.hidden;
  if (w.hidden === next) return res.json({ ok: true, hidden: next }); // 重复请求直接返回现状
  w.hidden = next;
  w.updatedAt = new Date().toISOString();
  saveWorks();
  if (!w.hidden) baiduPushWork(w, 'relist-self');
  res.json({ ok: true, hidden: w.hidden, ...publicWork(w, user) });
});

// 点赞去重：登录按账号、匿名按 IP，同一身份对同一作品只计 1 次。
// 之前只靠前端 localStorage 防重复，脚本直接打接口能把点赞无限刷高；
// 点赞进入综合分（×2）后，这道闸必须立在后端。
let likeDedup = readJSON('like-dedup.json', {});
let likeDedupSaveTimer = null;
function scheduleLikeDedupSave() {
  if (likeDedupSaveTimer) return;
  likeDedupSaveTimer = setTimeout(() => {
    likeDedupSaveTimer = null;
    try { writeJSONAsync('like-dedup.json', likeDedup); } catch (e) { /* 统计失败不影响主流程 */ }
  }, 3000);
}

// 点赞流水：带时间戳的点赞记录，给「本周热榜」统计本周新增赞用。
// like-dedup 只有身份去重、没有时间，回溯不了「这周赞了多少」；
// 2026-11-07 起记录，之前的点赞是历史累计，不进本周增量。
let likeLog = readJSON('like-log.json', []);
let likeLogSaveTimer = null;
function scheduleLikeLogSave() {
  if (likeLogSaveTimer) return;
  likeLogSaveTimer = setTimeout(() => {
    likeLogSaveTimer = null;
    try { writeJSONAsync('like-log.json', likeLog); } catch (e) { /* 统计失败不影响主流程 */ }
  }, 3000);
}

// 点赞
// 点赞 / 取消点赞（2026-11-08 起可取消）：
//   body { on: true }  → 点赞（默认）；{ on: false } → 取消。
//   likeDedup 的值从「1 = 赞过」升级成「1 = 已赞 / 0 = 赞过又取消」，旧数据里的 1 原样兼容。
//   计数永远等于「当前赞过的人数」：赞 +1、取消 -1，来回切净额守恒，刷不出分；
//   每次状态变化都只保留一条 like-log（同一身份重新点赞时先摘旧记录再补新的），
//   否则本周热榜 / 高光窗口会把同一个人的反复切换重复计数。
app.post('/api/works/:id/like', (req, res) => {
  if (!rateLimit('like:' + clientIp(req), 60, 60000)) {
    return res.status(429).json({ error: '操作过于频繁' });
  }
  const w = works.find(x => x.id === req.params.id);
  if (!w) return res.status(404).json({ error: '作品不存在' });
  // 作者给自己作品点赞不计：和访问统计同一个口径，防自刷
  const user = currentUser(req);
  if (user && w.userId && w.userId === user.id) {
    return res.json({ likes: w.likes || 0, liked: false, self: true });
  }
  const vid = user ? 'u:' + user.id : 'ip:' + ipKeyOf(req);
  const on = !(req.body && req.body.on === false);   // 默认 true，兼容只发空 body 的老客户端
  const seen = likeDedup[w.id] || (likeDedup[w.id] = {});
  const wasOn = seen[vid] === 1;
  if (on === wasOn) {   // 状态没变化：不重复计数，只回报当前值
    return res.json({ likes: w.likes || 0, liked: wasOn, deduped: true });
  }
  if (on) {
    seen[vid] = 1;
    w.likes = (w.likes || 0) + 1;
  } else {
    seen[vid] = 0;                 // 记住「赞过又取消」：再点回来仍是这个身份，不会重复计人头
    w.likes = Math.max(0, (w.likes || 0) - 1);
    // 取消点赞不回撤已经发出去的作者通知（聚合通知发完就清空了，撤销反而更乱）
  }
  // 一人一条：先把这件作品上同一身份的历史记录全部摘掉，再按当前状态补
  for (let i = likeLog.length - 1; i >= 0; i--) {
    if (likeLog[i] && likeLog[i].workId === w.id && likeLog[i].vid === vid) likeLog.splice(i, 1);
  }
  if (on) likeLog.push({ workId: w.id, vid, t: Date.now() });
  if (on) queueLikeNotice(w);   // 作者收通知（按人 6 小时聚合，见 queueLikeNotice）；取消不回撤已发的
  saveWorks();
  scheduleLikeDedupSave();
  scheduleLikeLogSave();
  res.json({ likes: w.likes, liked: on });
});

// 收藏：需登录。每个账号的收藏列表存在 user.favs，作品上的 favs 是聚合计数
app.post('/api/works/:id/fav', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!rateLimit('fav:' + user.id, 120, 60000)) {
    return res.status(429).json({ error: '操作过于频繁' });
  }
  const w = works.find(x => x.id === req.params.id);
  if (!w) return res.status(404).json({ error: '作品不存在' });
  // 作者收藏自己的作品不计入公开收藏数：和访问/点赞同一个防自刷口径（否则自藏白加 8 分热度）
  const isAuthor = !!(w.userId && w.userId === user.id);
  if (!Array.isArray(user.favs)) user.favs = [];
  const on = !!(req.body && req.body.on);
  const i = user.favs.indexOf(w.id);
  const prevOn = i !== -1;
  if (on && i === -1) {
    user.favs.unshift(w.id);
    if (!isAuthor) w.favs = (w.favs || 0) + 1;
  } else if (!on && i !== -1) {
    user.favs.splice(i, 1);
    if (!isAuthor) w.favs = Math.max(0, (w.favs || 0) - 1);
  }
  if (on !== prevOn) logFav(w.id, user.id, on);
  saveUsers();
  saveWorks();
  res.json({ favs: w.favs || 0, faved: user.favs.includes(w.id) });
});

// 登录后把本机旧的匿名收藏并入账号（只补不删，重复的忽略）
app.post('/api/favs/merge', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!rateLimit('favmerge:' + user.id, 20, 60000)) {
    return res.status(429).json({ error: '操作过于频繁' });
  }
  const ids = Array.isArray(req.body && req.body.ids) ? req.body.ids.slice(0, 300) : [];
  if (!Array.isArray(user.favs)) user.favs = [];
  let added = 0;
  for (const id of ids) {
    if (typeof id !== 'string' || !id || user.favs.includes(id)) continue;
    const w = works.find(x => x.id === id);
    if (!w || !isVisible(w)) continue;
    user.favs.unshift(id);
    w.favs = (w.favs || 0) + 1;
    logFav(id, user.id, true);
    added++;
  }
  if (added) { saveUsers(); saveWorks(); }
  res.json({ favs: user.favs, added });
});

// ---------- 用户合集接口 ----------
// 列表只给本人看（含私密）；公开单页任何人可读，私密单页对别人按 404 处理。
app.get('/api/collections', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const items = collections.filter(c => c.userId === user.id)
    .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt))
    .map(c => collectionOut(c, user));
  res.json({ items });
});
// 作者主页/他人视角的公开合集（放在 :id 前面，别被单件路由吃掉）
app.get('/api/collections/user/:ref', (req, res) => {
  const ref = String(req.params.ref || '').slice(0, 100);
  const u = userByRef(ref);
  const uid = u ? u.id : (users.find(x => x.username === ref) || {}).id;
  const viewer = currentUser(req);
  const items = collections.filter(c => c.userId && c.userId === uid && c.isPublic === true)
    .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt))
    .map(c => collectionOut(c, viewer));
  res.json({ items });
});
// 站点数据规模（2026-12-08）：首页信任条用。只统计对公众可见的作品，
// 口径和列表头「共 X 件」一致，额外给出创作者 / 点亮 / 收藏三个更有温度的维度。
// 路径用 site-scale 而不是 site-stats：后者早就被访问统计占用了（见 23104 行），重名会被先注册的路由吃掉。
app.get('/api/site-scale', (req, res) => {
  const list = visibleWorks();
  const creators = new Set();
  let likes = 0, favs = 0, views = 0;
  for (const w of list) {
    if (w.anonymous !== true) {
      const key = w.userId || ('a:' + (w.author || ''));
      if (key && key !== 'a:') creators.add(key);
    }
    likes += w.likes || 0;
    favs += w.favs || 0;
    views += w.views || 0;
  }
  // 2026-12-08：首页数据条行尾「未来 7 天还有 N 件新作排队上架」。
  // 口径与 /api/scheduled-counts 完全一致（到点前 + 已过审 + live + 没被下架），只把 14 天收成 7 天；
  // 不把待审投稿算进来——那是内部审核队列，对外展示会像「积压没人管」，而且数字经常是 0。
  // 2026-12-16 站长定稿：首页预告改成「未来 3 天，还有 N 件作品上架」，另算 queued3d；
  //   queued7d 仍下发，别断其它潜在调用方（数字条已不读它，但字段留着无偿）。
  const nowMs = Date.now();
  const queueUntil = nowMs + 7 * 86400e3;
  const queueUntil3d = nowMs + 3 * 86400e3;
  let queued7d = 0;
  let queued3d = 0;
  // 2026-12-10 站长：光一个「还有 N 件」的数字太干，行尾再露几枚即将上架作品的图标，
  // 让未来态看得见形状。只给最近要上架的 16 件（按 publishAt 升序，12-14 从 10 提到 16）。
  // 2026-12-10 二改（站长）：这排只放 favicon（作品图标），不再用封面截图——一排小方块图标更齐整。
  //   favicon 是录入时可选抓取的字段（非必填），没有该字段的作品直接跳过，不拿封面顶替。
  // 2026-12-10 三改（站长）：数据条右侧还空得出两枚位置，8→10，前后端口径保持一致。
  // 2026-12-14 站长：间距别拉那么宽、跟以前一致，改成多露几枚而不是铺开；上限 10→16，
  //   前端 04-home.js 同改；实际露几枚由 fitQueueThumbs() 按宽度自适应裁剪。
  // 定时件还没公开，这里只做预告展示、不给可点链接——点进未上架详情页会是空的。
  // 2026-12-16 站长：7 天内带图标的候选不够 16 枚，从后面半年内的待上架作品里按上架时间顺序补位。
  //   「N 件排队上架」的计数 queued7d 仍只算 7 天内（口径不变）；只有图标候选池放到 180 天。
  // 2026-12-16 去重：同一张 favicon 只露一枚，防同一作者多件共用同一头像/通用图霸屏（本地预览曾出现 4 件同图）。
  const queueIconUntil = nowMs + 180 * 86400e3;
  const queueCand = [];
  const queueSeenFav = new Set();
  for (const w of works) {
    if (!isScheduledPending(w)) continue;
    const ms = Date.parse(w.publishAt);
    if (!Number.isFinite(ms) || ms < nowMs || ms > queueIconUntil) continue;
    if (w.hidden || (w.status || 'approved') !== 'approved' || stageOf(w) !== 'live') continue;
    if (ms <= queueUntil) queued7d++;
    if (ms <= queueUntil3d) queued3d++;
    const favicon = String(w.favicon || '').trim();
    if (!favicon || queueSeenFav.has(favicon)) continue;
    queueSeenFav.add(favicon);
    queueCand.push({
      id: w.id,
      name: String(w.titleName || w.title || '').slice(0, 24),
      favicon,
      at: w.publishAt
    });
  }
  queueCand.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const queuePreview = queueCand.slice(0, 16);
  res.set('Cache-Control', 'public, max-age=300');
  // 2026-12-11 站长：首页数据条把「点赞/收藏」换成「次浏览 / 位访客」。
  // 浏览用 views（作品被有效打开次数累计）；访客用 visitStats().totalUv（累计去重访客，与页脚同源同口径）。
  // likes / favs 仍保留下发，避免其它潜在调用方断字段，只是数据条不再显示。
  const visitors = visitStats().totalUv || 0;
  // 2026-12-13 站长要第五格「次跳转外链」：数据条四格都是「建站以来」，这一格也得同口径才对得上。
  // 但 data/outlink-clicks.log 只有 11-12 起的 32 天（/out 网关是那时才上的，之前外链是直链、点了不记账），
  // 站 10-31 就上线了，缺 12 天。补记按同期全站 PV 7,727 × 已记期间「每 PV 0.224 次跳转」≈ 1,700 折算而来。
  // ⚠ 1,700 是估算，只用于这条对外展示；榜单计分、详情页「↗ N 次」仍然只认日志原始行，别把它混进去。
  const OUTCLICK_BACKFILL = 1700;
  const outClicks = loadOutClicks().length + OUTCLICK_BACKFILL;
  res.json({ works: list.length, creators: creators.size, likes, favs, views, visitors, outClicks, queued7d, queued3d, queuePreview });
});

// 「此刻站里」实时活动流（2026-12-08）：把最近发生的事聚成一条时间线，给首页右栏一点活人味。
// 只吐公开可见的：点赞不暴露是谁（vid 里含 IP），合集只认公开的，酒馆跳过隐藏帖。
app.get('/api/activity', (req, res) => {
  const now = Date.now();
  const maxAge = 60 * 86400000;   // 只回溯 60 天，再久的旧事翻出来没意义
  // 后栏只有 300px：一行里塞「谁做了什么 + 作品全名 + 时间」必定被截成残句，
  // 所以拆成 act（一行小字，带时间）和 title（下一行，超长由 CSS 省略）两段返回。
  const clip = (s, n) => {
    s = String(s || '');
    return s.length > n ? s.slice(0, n) + '…' : s;
  };
  const items = [];
  const push = (kind, at, path, act, title, dedupeKey) => {
    at = Number(at) || 0;
    if (!at || now - at > maxAge) return;
    items.push({ kind, at, path, act, title: title || '', key: dedupeKey || path });
  };
  // 点赞：like-log 每条都有毫秒时间戳；同一件作品只留最近一次，免得一个人连点刷屏
  const workById = new Map(works.map(w => [w.id, w]));
  for (let i = likeLog.length - 1; i >= 0; i--) {
    const e = likeLog[i];
    if (!e || !e.t) continue;
    const w = workById.get(e.workId);
    if (!w || !isVisible(w)) continue;
    // 2026-12-08：灯火 12-04 已退场，点赞就说点赞，别再用「点亮」混进活动流文案
    push('like', e.t, '/w/' + encodeURIComponent(w.id),
      '有人点赞了', w.title || '未命名作品', 'w:' + w.id);
  }
  // 收藏（2026-12-17 站长）：fav-log 只留「还收藏着」的记录，取消收藏时会连记录一起删，
  // 所以这里读到的时间都是仍成立的收藏；同一件作品同样只留最近一次。
  for (let i = favLog.length - 1; i >= 0; i--) {
    const e = favLog[i];
    if (!e || !e.t) continue;
    const w = workById.get(e.workId);
    if (!w || !isVisible(w)) continue;
    push('fav', e.t, '/w/' + encodeURIComponent(w.id),
      '有人收藏了', w.title || '未命名作品', 'w:' + w.id);
  }
  // 作品评论（2026-12-19 站长）：评论也是真人互动，和点赞/收藏同口径匿名（评论带昵称，不暴露是谁）。
  // 只看公开作品、跳过私密楼层；去重键沿用 'w:'+作品id，和点赞/收藏/上架共用——
  // 一件作品在流里只占一行，显示它身上最近发生的那件事，评论一旦发生自然顶上去。
  for (let i = comments.length - 1; i >= 0; i--) {
    const c = comments[i];
    if (!c || !c.createdAt || c.priv || !c.workId) continue;
    const w = workById.get(c.workId);
    if (!w || !isVisible(w)) continue;
    push('comment', c.createdAt, '/w/' + encodeURIComponent(w.id),
      '有人评论了', w.title || '未命名作品', 'w:' + w.id);
  }
  // 访问产品主页 / 下载（2026-12-17 站长）：不是站内详情页浏览（那只是点开卡片、量太大必刷屏），
  // 而是 /out 网关记下的真人外跳（outlink-clicks.log：{ts,workId,k,host,v}）：
  //   「访问了产品主页」= 点产品主页(site) / Web 形态(Web) / 旧单一链接(link)；
  //   「下载了」= 点下载类形态（iOS / Android / macOS / Windows / Linux / 浏览器插件，与前端 actionOfType 同口径）。
  // 站长定：同一作品、同一个动作，今天超过 3 个不同的人才进流（不足 4 人的零散点击不占版面）。
  // 人键直接用网关写下的 v（u:/v:/d:/ip:），同人当天重复点只算 1；作者自己点自己的外链不算「有人」。
  // 只倒着扫今天这段：日志按时间追加，碰到今天 0 点就停，不遍历全部历史。
  const HOME_KEYS = { site: 1, Web: 1, link: 1 };
  const DL_KEYS = { iOS: 1, Android: 1, macOS: 1, Windows: 1, Linux: 1, '浏览器插件': 1 };
  const todayKey = new Date(now + 8 * 3600e3).toISOString().slice(0, 10);
  const todayStart = Date.parse(todayKey + 'T00:00:00+08:00');
  const outPeople = new Map();   // '<kind>|<workId>' → { people:Set, at }
  const outRows = loadOutClicks();
  for (let i = outRows.length - 1; i >= 0; i--) {
    const r = outRows[i];
    const at = Date.parse(r.ts);
    if (!at) continue;
    if (at < todayStart) break;
    const kind = HOME_KEYS[r.k] ? 'visit' : DL_KEYS[r.k] ? 'download' : '';
    if (!kind) continue;
    const w = workById.get(r.workId);
    if (!w || !isVisible(w)) continue;
    if (r.v && w.userId && r.v === 'u:' + w.userId) continue;
    const key = kind + '|' + w.id;
    let s = outPeople.get(key);
    if (!s) outPeople.set(key, s = { people: new Set(), at: 0 });
    s.people.add(r.v || ('legacy:' + at + ':' + r.k));
    if (at > s.at) s.at = at;
  }
  outPeople.forEach((s, key) => {
    if (s.people.size <= 3) return;   // 「今日超过 3 个人」才算
    const cut = key.indexOf('|');
    const kind = key.slice(0, cut), id = key.slice(cut + 1);
    const w = workById.get(id);
    if (!w) return;
    push(kind, s.at, '/w/' + encodeURIComponent(id),
      kind === 'visit' ? '有人访问了产品主页' : '有人下载了',
      w.title || '未命名作品', 'w:' + id);
  });
  // 站内作品浏览 · 未登录访客聚合（2026-12-20 站长）：PC 首页「此刻站里」原来没有「谁看了哪件作品」这类动态
  // （只有外跳产品主页/下载）。站长要未登录访客跟极简版发现流一个口径：按「作品 × 自然日」聚合未登录访客的
  // 浏览（behaviorLog 的 view 流水，p 以 u: 开头的已登录访问不在这里，实名访问走发现流），同作品同天凑够 5 位
  // 不同访客才出一条，文案直接写人数、不冒充实名；at 取该组最近一次访问，新访客一来就顶到流最前面。
  const GUEST_VIEW_MIN = 5;
  const behToday = dateKey();
  const guestViewGroups = new Map();   // 'workId|day' → { w, day, keys:Set, at }
  for (const e of behaviorRead(14)) {
    if (e.a !== 'view' || !e.w) continue;
    const p = String(e.p || '');
    if (!p || p.startsWith('u:')) continue;
    const ts = Number(e.t) || 0;
    if (!ts) continue;
    const w = workById.get(e.w);
    if (!w || !isVisible(w)) continue;
    const day = dateKey(new Date(ts));
    const k = w.id + '|' + day;
    let g = guestViewGroups.get(k);
    if (!g) guestViewGroups.set(k, g = { w, day, keys: new Set(), at: 0 });
    g.keys.add(p);
    if (ts > g.at) g.at = ts;
  }
  guestViewGroups.forEach(g => {
    const n = g.keys.size;
    if (n < GUEST_VIEW_MIN) return;
    push('guest-visit', g.at, '/w/' + encodeURIComponent(g.w.id),
      n + ' 位未登录访客' + (g.day === behToday ? '今天来看过' : '当天来看过'),
      g.w.title || '未命名作品', 'w:' + g.w.id);
  });
  // 新上架
  for (const w of visibleWorks()) {
    push('new', new Date(w.createdAt || 0).getTime(), '/w/' + encodeURIComponent(w.id),
      '刚上架', w.title || '未命名作品', 'w:' + w.id);
  }
  // 新建的公开合集
  for (const c of collections) {
    if (c.isPublic !== true) continue;
    push('collection', new Date(c.createdAt || 0).getTime(), '/list/' + encodeURIComponent(c.id),
      (displayNameOf(c.author || '') || '有人') + ' 建了合集', c.title || '未命名合集', null);
  }
  // 酒馆新帖：帖子的正文首句就是它的「标题」，比一律写「发了新帖」有用
  for (const p of barPosts) {
    if (!p || p.hidden) continue;
    push('post', new Date(p.createdAt || 0).getTime(), '/bar/' + encodeURIComponent(p.id),
      (p.author || '有人') + ' 在酒馆发帖', clip(String(p.title || p.text || '').replace(/\s+/g, ' ').trim() || '新帖子', 26), null);
  }
  // 同一目标只留最新那条：一件作品既有「刚上架」又有「刚被点赞」时，
  // 并排出现两次会让这条流看起来像刷屏，也不如换成别的事更有信息量。
  // 再按类型限量：一天上架 20 件时全是「刚上架」就失去「此刻」的层次了。
  const KIND_CAP = { new: 3, like: 4, fav: 2, comment: 3, visit: 2, download: 2, collection: 2, post: 2, 'guest-visit': 3 };
  items.sort((a, b) => b.at - a.at);
  const seenKeys = new Set(), kindUsed = {};
  const uniq = items.filter(it => {
    if (seenKeys.has(it.key)) return false;
    seenKeys.add(it.key);
    const used = kindUsed[it.kind] || 0;
    if (used >= (KIND_CAP[it.kind] || 3)) return false;
    kindUsed[it.kind] = used + 1;
    return true;
  }).map(({ key, ...it }) => it);
  res.set('Cache-Control', 'public, max-age=60');
  res.json({ items: uniq.slice(0, 10) });
});

// ================= 极简版「发动态」⇄ 造梦酒馆：统一为一份数据（2026-12-23） =================
// 站长定稿：极简版发布与酒馆「统一为一份数据」——两端共用同一条帖子、点赞与评论，发一条两端可见。
//   · 唯一事实源 = data/bar-posts.json，不再写 moments.json；极简版发的无标题生活记录打 liteMoment:true
//   · 酒馆帖在极简版发现流展示正文 + 配图 + 标题（若有），长文点「查看全部」进 /bar/:id
//   · 发现流统一 fid = 'm:' + barPostId；/api/lite/feed/:fid/like 与 /comments 直接读写 p.likes / p.replies
//   · 保留极简版原有口径：不套酒馆灯火奖励(noBarBonus)、最多 500 字 / 9 图 / 每天 20 条；
//     登录 + 发布闸（手机核验）+ 敏感词 / 微信内容安全 / AI 初审三道文字闸，图片上传时过微信图片闸
//   · 老 moments.json / feed-likes.json / feed-comments.json 启动时一次性迁入并改名 .bak-unified-20261223
const MOMENT_TEXT_MAX = 500;
const MOMENT_IMG_MAX = 9;
const MOMENT_DAILY_MAX = 20;
const MOMENT_KEEP_MAX = 5000;
// 2026-12-26：发现流「瞬间」只给文字摘要（180 字），正文里的内嵌图片/作品卡/解密段
// 统一留到 /bar/:id 详情页完整渲染，避免长帖在列表里撑爆且露出 [[img:]]/[[work:]] 原始标记。
const MOMENT_FEED_BODY_MAX = 180;
// 把帖子正文压成列表摘要：截断、剥离所有 [[...]] 内嵌标记与截断残片、收拢多余空行；
// 返回 more 表示「详情里还有更多内容」（超长或含内嵌元素），前端据此出「查看全文 ›」。
function momentFeedExcerpt(raw, limit) {
  const s = String(raw || '');
  const more = s.length > limit || /\[\[(?:img|work|b64):[^\]\n]*\]\]/.test(s);
  let t = s.length > limit ? s.slice(0, limit) : s;
  t = t.replace(/\[\[[^\]]*$/, '')                       // 截断点落在标记中间时去掉残片
       .replace(/\[\[(?:img|work|b64):[^\]\n]*\]\]/g, '') // 完整标记整体剥离，列表不露原文
       .replace(/\n{3,}/g, '\n\n').replace(/[ \t]+\n/g, '\n').replace(/[ \t]{2,}/g, ' ').trim();
  return { body: more ? (t ? t + '…' : '…') : t, more };
}
const FEED_CMT_TEXT_MAX = 300;
const FEED_LIKE_KEEP_MAX = 20000;
const FEED_CMT_KEEP_MAX = 10000;
let feedLikes = readJSON('feed-likes.json', []);
let feedComments = readJSON('feed-comments.json', []);
if (!Array.isArray(feedLikes)) feedLikes = [];
if (!Array.isArray(feedComments)) feedComments = [];
function saveFeedLikes() { writeJSON('feed-likes.json', feedLikes); }
function saveFeedComments() { writeJSON('feed-comments.json', feedComments); }

// 旧数据一次性合并进 bar-posts.json；fid 沿用 'm:' + 原 id，老赞/老评论不丢
function migrateMomentsToBarPosts() {
  let legacy = [];
  try {
    const p = path.join(DATA_DIR, 'moments.json');
    if (fs.existsSync(p)) {
      const arr = JSON.parse(fs.readFileSync(p, 'utf-8'));
      if (Array.isArray(arr)) legacy = arr;
    }
  } catch (e) { console.error('[migrateMoments] 读取旧瞬间失败', e && e.message); }
  let changed = false;
  for (const m of legacy) {
    if (!m || !m.id) continue;
    if (barPosts.some(p => p && p.id === m.id)) continue;
    const fid = 'm:' + m.id;
    const likes = [];
    for (const l of feedLikes) if (l && l.fid === fid && l.uid && !likes.includes(l.uid)) likes.push(l.uid);
    const replies = [];
    for (const c of feedComments) {
      if (!c || c.fid !== fid) continue;
      replies.push({
        id: c.id, userId: c.uid || '', author: c.username || '', text: c.text || '',
        hidden: false, at: new Date(c.createdAt || Date.now()).toISOString(),
        replyToId: c.replyToId || null, place: c.place || ''
      });
    }
    const at = m.createdAt || new Date().toISOString();
    barPosts.unshift({
      id: m.id, userId: m.userId || '', author: m.author || '', title: '',
      text: String(m.text || ''), images: normalizeBarImages(m.images, 9),
      liteMoment: true, place: m.place || '', topic: '', workId: '',
      likes, replies, hidden: !!m.hidden, createdAt: at, updatedAt: at, noBarBonus: true
    });
    changed = true;
  }
  if (changed) {
    saveBarPosts();
    console.log('[migrateMoments] 已把 ' + legacy.length + ' 条旧瞬间并入 bar-posts.json');
  }
  // 归档旧文件，避免重启后重复迁移或再被别处读回
  for (const fn of ['moments.json', 'feed-likes.json', 'feed-comments.json']) {
    try {
      const src = path.join(DATA_DIR, fn);
      const dst = path.join(DATA_DIR, fn + '.bak-unified-20261223');
      if (fs.existsSync(src) && !fs.existsSync(dst)) fs.renameSync(src, dst);
    } catch (e) { console.error('[migrateMoments] 归档 ' + fn + ' 失败', e && e.message); }
  }
}
migrateMomentsToBarPosts();

// 发现流 ↔ 酒馆帖的统一 fid 映射：'m:' + post.id
function feedBarPostOf(fid) {
  const s = String(fid || '');
  return s.indexOf('m:') === 0 ? barPostById(s.slice(2)) : null;
}
function barReplyFeedShape(r, fid, user) {
  const account = userByName(r.author);
  const uid = r.userId || (account ? account.id : '') || '';
  return {
    id: r.id, fid, uid, username: r.author || '',
    displayName: displayNameOf(r.author || '匿名'),
    avatar: account ? avatarUrlOf(account) : '',
    text: r.text || '', createdAt: Date.parse(r.at || 0) || 0,
    replyToId: r.replyToId || null, replyToName: '',
    place: r.place || '',
    mine: !!(user && user.username === r.author)
  };
}
// 2026-12-22 站长：瞬间带「来自 XX」城市标签。只取 ip2region 的城市级短名，不存 IP、不查外网，
// 更不做 GPS 定位（精确坐标属个人敏感信息，存了就要承担告知/保护义务）。查不到（内网/IPv6/缺库）返回空串，前端就不显示。
function momentPlaceLabel(place) {
  if (!place) return '';
  var s = String(place).trim();
  if (!s) return '';
  var p = s.split(' ')[0];   // 海外形如「美国 xxxx」，只留国家
  p = p.replace(/维吾尔自治区|壮族自治区|回族自治区|特别行政区|自治区|省|市/g, '');
  return p.slice(0, 12);     // 兜底限长，防极长地名撑破卡片
}
// 只认站内 /uploads 下真实存在的文件（和酒馆配图同一口径，防塞外链 / 路径穿越）
function momentImgOk(u) {
  const s = String(u || '').trim();
  if (!/^\/uploads\/[A-Za-z0-9][A-Za-z0-9._-]*$/.test(s)) return '';
  const name = s.slice('/uploads/'.length);
  if (name.includes('..')) return '';
  try { if (!fs.statSync(path.join(UPLOAD_DIR, name)).isFile()) return ''; } catch { return ''; }
  return s;
}
// 动态配图上传：复用简介插图的 multer + 兜底压缩 + 微信图片闸，单独限频（每人每小时 60 张，够发 6 条九宫格）
app.post('/api/lite/moments/upload', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!rateLimit('momentimg:' + user.id, 60, 3600e3)) return res.status(429).json({ error: '图片传得有点频繁，歇一会儿再传' });
  uploadIntroImg(req, res, async err => {
    if (err) return res.status(400).json({ error: '上传失败：' + err.message });
    const f = req.file;
    if (!f) return res.status(400).json({ error: '请选择一张图片' });
    const url = '/uploads/' + f.filename;
    const reject = msg => { removeUpload(url); res.status(400).json({ error: msg }); };
    let buf;
    try { buf = await fs.promises.readFile(f.path); } catch { return reject('图片读取失败，请重试'); }
    const magic = (buf && buf.length > 12) ? INTRO_IMG_MAGIC.find(m => m.test(buf)) : null;
    if (!magic) return reject('只支持 jpg / png / gif / webp 图片');
    await compressOneUpload(f);   // 大图缩到 1600 宽、摆正 EXIF（同封面 / 简介插图）
    const chk = await wechatImgCheckBuffer(buf, magic.mime);
    if (chk.pass === false) return reject('图片未通过平台内容安全检测，请更换图片');
    res.json({ url });
  });
});
// 发一条动态
app.post('/api/lite/moments', async (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!publishGate(req, res)) return;
  if (!rateLimit('moment:' + user.id, MOMENT_DAILY_MAX, 86400e3)) {
    return res.status(429).json({ error: '今天发得有点多了，明天再来记录' });
  }
  const rawText = String((req.body || {}).text || '').replace(/\r\n?/g, '\n').trim();
  // 生活记录允许换行；但去掉行尾空白、连续空行压成一个空行，省得有人拿一串空行把流撑开
  const text = rawText.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n');
  if (text.length > MOMENT_TEXT_MAX) return res.status(400).json({ error: `最多 ${MOMENT_TEXT_MAX} 字，精简一下再发` });
  const rawImages = Array.isArray((req.body || {}).images) ? req.body.images : [];
  if (rawImages.length > MOMENT_IMG_MAX) return res.status(400).json({ error: `最多 ${MOMENT_IMG_MAX} 张图片` });
  const images = [];
  for (const item of rawImages) {
    const u = momentImgOk(item);
    if (!u) return res.status(400).json({ error: '图片没传成功，重新加一次' });
    if (!images.includes(u)) images.push(u);
  }
  if (!text && !images.length) return res.status(400).json({ error: '写点什么，或者配张图片' });
  if (text && hitSensitive(text)) return res.status(400).json({ error: '内容包含敏感词，改一下再发' });
  if (text) {
    // 2026-12-21 站长反馈发布慢：两道检测彼此独立，没必要串行等 8+15 秒。
    // 并行后正常耗时接近较慢的一项；动态单独限 4/6 秒，任一明确判违规仍直接拒，超时继续沿用原降级逻辑。
    const [wxCheck, ai] = await Promise.all([
      wechatMsgCheck(text, user.wechat && user.wechat.openid, 4000),
      aiReviewGate('用户动态（朋友圈式生活记录）：' + text, 6000)
    ]);
    if (wxCheck.pass === false) return res.status(400).json({ error: '内容未通过平台内容安全检测，改一下再发' });
    if (ai.pass === false) return res.status(400).json({ error: '内容疑似违规' + (ai.reason ? '：' + ai.reason : '') + '，改一下再发' });
  }
  const now = new Date().toISOString();
  // 2026-12-22：发布瞬间时按出口 IP 记下城市级归属地（离线库，无外网/GPS），只存短标签不存 IP。
  const place = momentPlaceLabel(((await ipPlaceOf(clientIp(req))) || {}).place);
  // 2026-12-23 数据打通：直接落成一条酒馆帖（bar-posts.json），两端共用同一条数据；
  // 极简版生活记录不打标题、不领酒馆灯火奖励（noBarBonus），但同样过导流词人工复核闸。
  const reviewHits = barReviewHitsOf(text);
  const p = {
    id: 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    userId: user.id, author: user.username, title: '', text, images,
    liteMoment: true, place, topic: '', workId: '',
    likes: [], replies: [], hidden: reviewHits.length > 0,
    createdAt: now, updatedAt: now, noBarBonus: true
  };
  if (reviewHits.length) p.barReview = { hits: reviewHits, at: now };
  barPosts.unshift(p);
  saveBarPosts();
  res.status(201).json({ ok: true, id: p.id, barId: p.id, createdAt: now });
});
// 删自己的动态（管理员也能删）：数据已与酒馆统一，同步删掉这条酒馆帖并回收可能领过的奖励
app.delete('/api/lite/moments/:id', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!rateLimit('momentdel:' + user.id, 40, 3600e3)) return res.status(429).json({ error: '操作太频繁，稍后再试' });
  const id = String(req.params.id || '');
  const p = barPostById(id);
  if (!p) return res.status(404).json({ error: '这条动态已经不在了' });
  if (p.userId !== user.id && !isAdmin(req)) return res.status(403).json({ error: '只能删自己的动态' });
  if (p.barBonus && !p.barBonusRecalled) {
    p.barBonusRecalled = true;
    recallBarBonus(p.userId, p.barBonus, 'barpost-recall', p.id, '你发的那条帖子');
  }
  barPosts = barPosts.filter(x => x.id !== p.id);
  saveBarPosts();
  // 清掉可能残留的旧互动台账（fid = 'm:' + id），免得留下孤儿数据
  const dFid = 'm:' + id;
  feedLikes = feedLikes.filter(l => l && l.fid !== dFid);
  feedComments = feedComments.filter(c => c && c.fid !== dFid);
  saveFeedLikes(); saveFeedComments();
  res.json({ ok: true });
});

// ---- 发现流动态点赞 + 评论（2026-12-21 起；2026-12-23 与酒馆统一）----
// 独立于作品 like-log / comments.json：动态不是作品，混进去会串作品评论计数与榜单评分。
// 2026-12-23 统一后：'m:' + barPostId 的赞/评论直接读写 bar-posts.json 里的 p.likes / p.replies，
// 与酒馆碰杯/回应是同一份数据；其余行为类动态仍按 fid 存 feed-likes / feed-comments（无落盘实体）。
// 点赞/评论都要登录（朋友圈实名互动），评论过敏感词 + 微信内容安全 + AI 初审三道闸。
function feedLikeCount(fid) {
  const bp = feedBarPostOf(fid);
  return bp ? barPostLikes(bp).length : feedLikes.filter(l => l && l.fid === fid).length;
}
function feedCommentCount(fid) {
  const bp = feedBarPostOf(fid);
  return bp ? barPostReplies(bp).filter(r => !r.hidden).length : feedComments.filter(c => c && c.fid === fid).length;
}
function feedFidValid(fid) {
  fid = String(fid || '');
  if (!/^[a-z]:[^\/\\\s#?&%]{1,140}$/.test(fid)) return false;
  if (fid.indexOf('m:') === 0) { const p = feedBarPostOf(fid); return !!(p && !p.hidden); }
  return true;   // 行为类动态实时聚合、无落盘实体，靠格式校验；孤儿数据不进任何汇总，无害
}
function feedOwnerOf(fid) {           // 评论通知用：统一后所有自建动态都能定位到作者
  if (fid.indexOf('m:') !== 0) return null;
  const p = feedBarPostOf(fid);
  return p ? (p.userId || null) : null;
}
function shapeFeedComment(c, user) {
  const account = userByName(c.username);
  const rt = c.replyToId && feedComments.find(x => x.id === c.replyToId);
  return {
    id: c.id, fid: c.fid,
    // 2026-12-22 站长：极简版发现页评论区点头像直达私信，需要评论者的账号 id（与 /api/dm/with/:id 同口径）
    uid: c.uid || (account ? account.id : '') || '',
    username: c.username,
    displayName: displayNameOf(c.username),
    avatar: account ? avatarUrlOf(account) : '',
    text: c.text, createdAt: c.createdAt,
    // 2026-12-22 站长：极简版评论区也显示「来自 XX」城市（只到城市级，发布时落盘，不存 IP）；
    // 发布者关了「显示我的城市」就一律不下发（与瞬间同口径，读取侧生效）。
    place: (account && account.feedShowPlace === false) ? '' : (c.place || ''),
    replyToId: c.replyToId || null,
    replyToName: rt ? displayNameOf(rt.username) : '',
    mine: !!(user && user.username === c.username)
  };
}
// 酒馆帖的碰杯者显示名（发现流内联点赞行用）
function barPostFeedLikeNames(p) {
  return barPostLikes(p).map(k => {
    const s = String(k || '');
    if (s.indexOf('seed:') === 0) return displayNameOf(s.slice(5)) || '有人';
    // 2026-12-24 热修：'u:<uid>' 与历史遗留的裸 '<uid>' 都要按用户档案取昵称；
    // 查不到档案（含匿名 ip: 等）或本人关了显示名字一律「有人」，绝不把原始 key / uid 当名字露出去。
    const uid = s.indexOf('u:') === 0 ? s.slice(2) : s;
    const u = users.find(x => x && x.id === uid) || (s.indexOf(':') === -1 ? userByName(s) : null);
    if (!u || u.feedShowName === false) return '有人';
    return boardDisplayNameOf(u) || '有人';
  });
}

// 点赞 / 取消（登录实名，一人一条，来回切净额守恒）
// 2026-12-23：'m:' + barPostId 直接读写 p.likes，与酒馆碰杯同一份数据
app.post('/api/lite/feed/:fid/like', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const fid = String(req.params.fid || '');
  if (!feedFidValid(fid)) return res.status(404).json({ error: '这条动态已经不在了' });
  if (!rateLimit('feedlike:' + user.id, 60, 60000)) return res.status(429).json({ error: '操作太频繁，稍后再点' });
  const on = !(req.body && req.body.on === false);
  const bp = feedBarPostOf(fid);
  if (bp) {
    const likes = barPostLikes(bp);
    const key = ideaWantKey(req, user);
    const i = barPostLikeIndexOf(likes, user);
    const wasOn = i >= 0;
    if (on === wasOn) return res.json({ likes: likes.length, liked: wasOn, deduped: true });
    if (on) likes.push(key);
    else if (i >= 0) likes.splice(i, 1);
    saveBarPosts();
    return res.json({ likes: likes.length, liked: on });
  }
  const i = feedLikes.findIndex(l => l && l.fid === fid && l.uid === user.id);
  const wasOn = i !== -1;
  if (on === wasOn) return res.json({ likes: feedLikeCount(fid), liked: wasOn, deduped: true });
  if (on) feedLikes.push({ fid, uid: user.id, t: Date.now() });
  else if (i !== -1) feedLikes.splice(i, 1);
  if (feedLikes.length > FEED_LIKE_KEEP_MAX) feedLikes.splice(0, feedLikes.length - FEED_LIKE_KEEP_MAX);
  saveFeedLikes();
  res.json({ likes: feedLikeCount(fid), liked: on });
});

// 评论列表（公开可读）：酒馆帖读 p.replies，其余读 feed-comments.json
app.get('/api/lite/feed/:fid/comments', (req, res) => {
  const fid = String(req.params.fid || '');
  if (!feedFidValid(fid)) return res.status(404).json({ error: '这条动态已经不在了' });
  const user = currentUser(req);
  const bp = feedBarPostOf(fid);
  const list = bp
    ? barPostReplies(bp).filter(r => !r.hidden).sort((a, b) => Date.parse(a.at || 0) - Date.parse(b.at || 0))
    : feedComments.filter(c => c && c.fid === fid).sort((a, b) => a.createdAt - b.createdAt);
  res.set('Cache-Control', 'no-store');
  res.json(list.map(c => bp ? barReplyFeedShape(c, fid, user) : shapeFeedComment(c, user)));
});

// 发表评论（登录 + 三道闸 + 通知作者）：酒馆帖写进 p.replies，酒馆详情页立即可见
app.post('/api/lite/feed/:fid/comments', async (req, res) => {
  // 2026-12-22 备案合规：动态评论同作品评论，属交互式发布，须实名登录（共用 publishGate）。
  if (!publishGate(req, res)) return;
  const user = requireUser(req, res);
  if (!user) return;
  const fid = String(req.params.fid || '');
  if (!feedFidValid(fid)) return res.status(404).json({ error: '这条动态已经不在了' });
  if (!rateLimit('feedcmt:' + user.id, 20, 600000)) return res.status(429).json({ error: '评论太频繁，稍后再试' });
  const body = req.body || {};
  const text = String(body.text || '').trim();
  if (!text) return res.status(400).json({ error: '内容不能为空' });
  if (text.length > FEED_CMT_TEXT_MAX) return res.status(400).json({ error: `最多 ${FEED_CMT_TEXT_MAX} 字` });
  if (hitSensitive(text)) return res.status(400).json({ error: '内容包含违规词，请修改后重试' });
  const wxCheck = await wechatMsgCheck(text, user.wechat && user.wechat.openid);
  if (wxCheck.pass === false) return res.status(400).json({ error: '评论未通过平台内容安全检测，请修改后重试' });
  const ai = await aiReviewGate('动态评论：' + text);
  if (ai.pass === false) return res.status(400).json({ error: '评论疑似违规' + (ai.reason ? '：' + ai.reason : '') + '，请修改后重试' });
  const bp = feedBarPostOf(fid);
  let replyToId = null;
  if (body.replyToId) {
    const t = bp
      ? barPostReplies(bp).find(x => x.id === String(body.replyToId))
      : feedComments.find(c => c.id === String(body.replyToId) && c.fid === fid);
    replyToId = t ? t.id : null;
  }
  // 2026-12-22：评论也按出口 IP 记下城市级短标签（同瞬间：离线库、只存短标签不存 IP）
  const place = momentPlaceLabel(((await ipPlaceOf(clientIp(req))) || {}).place);
  if (bp) {
    const replies = barPostReplies(bp);
    if (replies.length >= 100) return res.status(400).json({ error: '这条回复太多了，换个地方聊吧' });
    const hits = barReviewHitsOf(text);
    const r = {
      id: 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      userId: user.id, author: user.username, text, hidden: hits.length > 0,
      barReview: hits.length ? { hits, at: new Date().toISOString() } : undefined,
      at: new Date().toISOString(), replyToId, place
    };
    replies.push(r);
    bp.updatedAt = r.at;
    saveBarPosts();
    if (!hits.length) {
      // 通知作者（同酒馆回应的合并口径；自己回自己不通知）
      try {
        const hour = Math.floor(Date.now() / 3600e3);
        const brief = text.length > 60 ? text.slice(0, 60) + '…' : text;
        if (bp.userId && bp.userId !== user.id) {
          addNotice(bp.userId, {
            kind: 'bar-reply', key: `bar-reply:${bp.id}:${hour}`,
            title: '有人回应了你的闲聊',
            text: displayNameOf(user.username) + '：' + brief,
            link: '/bar?p=' + encodeURIComponent(bp.id)
          });
        }
      } catch (e) { /* 通知失败不影响评论成功 */ }
    }
    return res.status(201).json(barReplyFeedShape(r, fid, user));
  }
  const c = {
    id: 'fc' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    fid, uid: user.id, username: user.username, text, createdAt: Date.now(), replyToId, place
  };
  feedComments.push(c);
  if (feedComments.length > FEED_CMT_KEEP_MAX) feedComments.splice(0, feedComments.length - FEED_CMT_KEEP_MAX);
  saveFeedComments();
  // 通知作者（仅自建动态能定位到作者；自己评自己不通知；通知失败不影响评论成功）
  try {
    const owner = feedOwnerOf(fid);
    if (owner && owner !== user.id) {
      const brief = text.length > 80 ? text.slice(0, 80) + '…' : text;
      addNotice(owner, {
        kind: 'work-comment',
        title: '收到新评论 · 你的动态',
        text: displayNameOf(user.username) + ' 评论了你的动态：' + brief,
        link: '/lite#/discover'
      });
    }
  } catch (e) { /* 通知失败不影响评论成功 */ }
  res.status(201).json(shapeFeedComment(c, user));
});

// 删自己的评论（管理员也能删）：酒馆帖回应一并支持
app.delete('/api/lite/feed-comments/:cid', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const cid = String(req.params.cid || '');
  const i = feedComments.findIndex(c => c && c.id === cid);
  if (i !== -1) {
    if (feedComments[i].uid !== user.id && !isAdmin(req)) return res.status(403).json({ error: '只能删自己的评论' });
    feedComments.splice(i, 1);
    saveFeedComments();
    return res.json({ ok: true });
  }
  for (const p of barPosts) {
    if (!p || !Array.isArray(p.replies)) continue;
    const ri = p.replies.findIndex(r => r && r.id === cid);
    if (ri === -1) continue;
    if (p.replies[ri].userId !== user.id && !isAdmin(req)) return res.status(403).json({ error: '只能删自己的评论' });
    p.replies.splice(ri, 1);
    saveBarPosts();
    return res.json({ ok: true });
  }
  return res.status(404).json({ error: '这条评论已经不在了' });
});

// 极简版「发现」朋友圈式动态流（2026-12-19；2026-12-23 与酒馆统一数据源）：
// 把最近发生的事聚成一条带「谁」的时间线，覆盖 新上架 / 点赞 / 收藏 / 访问作品 /
// 酒馆帖与极简版动态 / 作品评论 / 周榜·月榜·昨日之星更新 / 未登录访客聚合，按时间倒序混排。
// 与 /api/activity 同源但口径不同：那版刻意匿名（vid 含 IP），这版站长要「谁」——只认能落到
// 注册用户的实名键（u:userId），ip:/v:/d: 一律不冒充真人；本就不带署名的宁可少一条也不瞎编名字。
// 2026-12-23：酒馆帖与极简版动态统一读 data/bar-posts.json，正文/配图/碰杯/回应两端完全同源。
app.get('/api/lite/feed', (req, res) => {
  const now = Date.now();
  const items = [];                          // 不设 60 天回溯上限：发现流要能一直往下翻旧动态
  const AID = Symbol('actorId');             // 2026-12-20 去重用的行为人键（uid / 评论 id），Symbol 键不会被 res.json 序列化出去
  const recentBehavior = behaviorRead(14);   // 2026-12-20：实名访问与未登录聚合共用同一次读盘
  const workById = new Map(works.map(w => [w.id, w]));
  const userById = new Map(users.map(u => [u.id, u]));
  // 2026-12-21 站长：作品评论也展示在发现流动态下方的内联评论区（像朋友圈）。
  // 按作品预建评论索引，避免每条动态 O(N) 扫 comments；署名口径与作品详情页 shapeComment 一致。
  const workCmtById = new Map(comments.map(c => [c.id, c]));
  const workCmtsOf = wid => {
    const arr = comments.filter(c => c && !c.deleted && c.workId === wid);
    arr.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    return arr;
  };
  const shapeWorkCmt = c => {
    if (c.priv) return { id: c.id, priv: true, masked: true, kind: 'comment', text: '' };  // 私密评论只给占位外壳
    const showName = c.anon ? c.username : displayNameOf(c.username);
    const account = c.anon ? null : userByName(c.username);
    const rt = c.replyToId && workCmtById.get(c.replyToId);
    const rawText = String(c.text || '');
    return {
      id: c.id, displayName: showName || '有人',
      // 2026-12-22 站长：发现页内联评论区点名字直达私信（口径同评论接口，匿名不给）
      uid: c.anon ? '' : ((c.userId || (account && account.id)) || ''),
      avatar: account ? avatarUrlOf(account) : '',
      // 内联展示截断到 200 字（前端再截 140），完整正文仍走作品详情评论接口；控制 feed 响应体积
      text: rawText.length > 200 ? rawText.slice(0, 200) + '…' : rawText,
      createdAt: c.createdAt,
      kind: c.kind === 'question' ? 'question' : 'comment',
      replyToName: rt ? (rt.anon ? rt.username : displayNameOf(rt.username)) : '',
      place: (account && account.feedShowPlace === false) ? '' : (c.place || '')   // 2026-12-22：作品评论内联也带城市，同口径受开关控制
    };
  };
  // 2026-12-21：发现流赞/评论——当前用户 + 已赞 fid 集合（登录时算，用来给每条卡标 liked）
  const feedUser = currentUser(req);
  const myLikedFids = new Set(feedUser ? feedLikes.filter(l => l && l.uid === feedUser.id).map(l => l.fid) : []);
  // 每条动态一个稳定 fid 当互动载体：自建动态用 mid（天然稳），其余按 kind+时间+作品+行为人 hash。
  // guest 聚合动态当天会随新行为改时间，用日期代替时间戳，保证同一天 fid 不变。
  const feedFidOf = it => {
    if (it.mid) return 'm:' + it.mid;
    var aid = it[AID] || ((it.actor && it.actor.uid) ? 'u:' + it.actor.uid : ((it.actor && it.actor.name) || ''));
    var t = (it.kind === 'guest-visit' || it.kind === 'guest-like') ? dateKey(new Date(it.at || 0)) : it.at;
    var raw = [it.kind, t, it.path || '', it.title || '', aid].join('|');
    var h = 5381;
    for (var i = 0; i < raw.length; i++) h = ((h << 5) + h + raw.charCodeAt(i)) >>> 0;
    var p = String(it.kind).charAt(0).replace(/[^a-z]/i, '').toLowerCase() || 'x';
    return p + ':' + h.toString(36);
  };

  // 注册用户的公开名：昵称 > 账号名（邮箱/手机号退化成「用户尾号」），与公开榜同一函数。
  const who = (userId, fallback) => {
    const u = userId && userById.get(userId);
    return u ? boardDisplayNameOf(u) : (fallback || '有人');
  };
  const avatarOf = userId => {
    const u = userId && userById.get(userId);
    return (u && u.avatar) || '';
  };
  // 行为动态（访问/点赞/收藏/评论）的署名：本人关了「发现页显示名字」就露「有人」、头像也清空。
  // 上架/酒馆/榜单仍走上面的 who()，不受影响——作品署名与内容本就公开（站长 2026-12-19 定）。
  // 没绑用户的行为本来就是「有人」，这里只多一层「实名用户主动隐藏」的判断。
  // 2026-12-20 站长：极简版放开私信——发现页要能标出「这个人可以私信」，actor 带上 uid 给前端挂「私信」。
  // 只在实名露出名字时带：本人关了「发现页显示名字」就只叫「有人」，绝不能把 uid 带出去变相把人认出来。
  const actionActor = userId => {
    const u = userId && userById.get(userId);
    if (u && u.feedShowName === false) return { name: '有人', avatar: '' };
    const a = { name: who(userId), avatar: avatarOf(userId) };
    if (u) a.uid = u.id;
    return a;
  };
  const coverOf = w => (w && (w.thumb || w.image || w.favicon)) || '';
  const clip = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n) + '…' : s; };
  const push = (kind, at, actor, verb, title, cover, path, extra, aid, more) => {
    at = Number(at) || 0;
    if (!at || now - at < -86400000) return;   // 只挡未来超过 1 天的（时区边界），旧动态不设上限
    const act = { name: actor.name || '有人', avatar: actor.avatar || '' };
    if (actor.uid) act.uid = actor.uid;   // 2026-12-20：实名 actor 才带 uid，极简版据此在名字后标「私信」
    const it = {
      kind, at,
      actor: act,
      verb, title: title || '', cover: cover || '', path: path || '',
      extra: extra || ''
    };
    if (aid) it[AID] = aid;
    if (more && typeof more === 'object') Object.assign(it, more);   // 2026-12-20：用户动态要带 body/imgs/mid（不进 Symbol 键）
    // 2026-12-19 站长：作品动态像朋友圈一样露多图（最多 9 张）。从 path 反查作品取 images，
    // 单图仍走 cover 大图分支；榜单卡走 ranks 渲染，不挂 imgs。不改 push 签名（避开未发实名开关改动）。
    // 2026-12-25 站长：作品卡左侧改展示作品 icon（favicon），不重复挂作品首图；没有 icon 由前端退首字占位。
    if (path && path.indexOf('/w/') === 0) {
      const w = workById.get(decodeURIComponent(path.slice(3)));
      if (w && w.favicon) it.icon = w.favicon;
      if (kind.indexOf('rank-') !== 0) {
        const arr = w && Array.isArray(w.images) ? w.images.slice(0, 9) : [];
        if (arr.length > 1) it.imgs = arr;
      }
    }
    items.push(it);
  };

  // 1) 新上架：作者用作品署名（本就公开），头像取绑定用户；同一作者只留最近一件，免得连发刷屏。
  const newByUser = new Set();
  for (const w of visibleWorks()) {
    const uid = w.userId || '';
    if (uid && newByUser.has(uid)) continue;
    if (uid) newByUser.add(uid);
    push('new', Date.parse(w.createdAt || 0),
      { name: who(uid, w.author || '创作者'), avatar: avatarOf(uid), uid: (uid && !isAnonWork(w)) ? uid : '' },
      '刚上架了', w.title || '未命名作品', coverOf(w), '/w/' + encodeURIComponent(w.id));
  }

  // 2) 点赞：只有 u: 键才算实名，同一作品只留最近一次。
  const likeSeen = new Set();
  for (let i = likeLog.length - 1; i >= 0; i--) {
    const e = likeLog[i];
    if (!e || !e.t || !String(e.vid || '').startsWith('u:')) continue;
    const w = workById.get(e.workId);
    if (!w || !isVisible(w) || likeSeen.has(w.id)) continue;
    likeSeen.add(w.id);
    const uid = e.vid.slice(2);
    push('like', e.t, actionActor(uid),
      '点赞了', w.title || '未命名作品', coverOf(w), '/w/' + encodeURIComponent(w.id), '', 'u:' + uid);
  }

  // 3) 收藏：fav-log 存 userId，天然实名；同一作品只留最近一次。
  const favSeen = new Set();
  for (let i = favLog.length - 1; i >= 0; i--) {
    const e = favLog[i];
    if (!e || !e.t || !e.userId) continue;
    const w = workById.get(e.workId);
    if (!w || !isVisible(w) || favSeen.has(w.id)) continue;
    favSeen.add(w.id);
    push('fav', e.t, actionActor(e.userId),
      '收藏了', w.title || '未命名作品', coverOf(w), '/w/' + encodeURIComponent(w.id), '', 'u:' + e.userId);
  }

  // 4) 访问作品：外链网关日志只有 ip:/v: 键（认不出真人），实名访问取行为日志里登录用户的
  //    detail 浏览事件（p = u:userId, a = view）。按「人 + 作品」去重取最近一次，作者自己不算。
  //    2026-12-23 站长：同作品同一自然日的实名访问与「N 位未登录用户」并成一条动态，
  //    实名顿号并列（最多 5 位，超出「等 N 人」），混合时接「和 N 位未登录用户」，
  //    正文统一「访问了作品」，避免同一作品连刷两张卡。
  //    先按「作品 × 自然日」收集，等第 8 段匿名聚合完成后统一输出。
  const visitSeen = new Set();
  const visitDayGroups = new Map();   // workId + '|' + day -> { w, day, actors:[], at, anon }
  const visitGroupOf = (workId, ts) => {
    const day = dateKey(new Date(ts));
    const k = workId + '|' + day;
    let g = visitDayGroups.get(k);
    if (!g) {
      const w = workById.get(workId);
      if (!w || !isVisible(w)) return null;
      g = { w, day, actors: [], at: 0, anon: 0 };
      visitDayGroups.set(k, g);
    }
    return g;
  };
  for (const e of recentBehavior) {
    if (e.a !== 'view' || !e.w || !String(e.p || '').startsWith('u:')) continue;
    const uid = e.p.slice(2), key = uid + '|' + e.w;
    if (visitSeen.has(key)) continue;
    visitSeen.add(key);
    const w = workById.get(e.w);
    if (!w || !isVisible(w) || w.userId === uid) continue;
    const ts = Number(e.t) || 0;
    const g = visitGroupOf(e.w, ts);
    if (!g) continue;
    g.actors.push({ actor: actionActor(uid), aid: 'u:' + uid, at: ts });
    if (ts > g.at) g.at = ts;
  }

  // 5) 酒馆帖 & 极简版动态：2026-12-23 统一为一份数据（bar-posts.json），同一条两端可见。
  //    · 发现流按朋友圈样式完整展示正文 + 配图；有标题时标题可点进 /bar/:id，正文过长截断
  //    · fid 固定 'm:' + p.id（feedFidOf 优先取 it.mid），赞/评论与酒馆碰杯/回应同源
  //    · p.author 存账号名，详情走 displayNameOf 转昵称，发现流同步转换避免两处名字不一致
  for (const p of barPosts) {
    if (!p || p.hidden) continue;
    const uid = p.userId || '';
    const u = uid && userById.get(uid);
    const showPlace = !(u && u.feedShowPlace === false);
    const rawText = String(p.text || '');
    const ex = momentFeedExcerpt(rawText, MOMENT_FEED_BODY_MAX);
    const body = ex.body;
    const title = String(p.title || '').trim();
    // 2026-12-25 站长：酒馆帖带了关联作品时，移动端发现流也要挂出来（PC 酒馆已有「作品 · xxx」胶囊）。
    // 用独立 barWork 字段，不占顶层 workId——moment 的赞/收藏对象是帖子本身，不能被作品态带偏。
    // 2026-12-26：长帖 / 含内嵌元素的帖子，配图与作品卡一律留到详情页完整渲染，列表只给文字摘要。
    const bw = ex.more ? null : (p.workId && workById.get(String(p.workId)));
    const barWork = (bw && isVisible(bw))
      ? { id: bw.id, title: String(bw.title || '未命名作品'), icon: bw.favicon || '', path: '/w/' + encodeURIComponent(bw.id), types: typesOf(bw) }
      : null;
    push('moment', Date.parse(p.createdAt || 0),
      { name: displayNameOf(p.author || '') || '有人', avatar: avatarOf(uid), uid: u ? uid : '' },
      '', title, '', '/bar/' + encodeURIComponent(p.id), '', '',
      {
        mid: p.id, muid: uid, barId: p.id, liteMoment: !!p.liteMoment,
        job: barPostIsJob(p),   // 2026-12-23：招聘求职角标 / only=job 筛选用
        body, imgs: ex.more ? [] : normalizeBarImages(p.images, 9), place: showPlace ? (p.place || '') : '',
        barTopic: p.topic || '', barWork
      });
  }

  // 6) 作品评论：署名口径跟作品详情页评论区（shapeComment）一致：
  //    · 绑了账号（userId 且非 anon）→ actionActor（本人关了「发现页显示名字」仍露「有人」）；
  //    · 没绑账号但评论上带昵称（后台补录 / 早期评论）→ 直接用那条评论的昵称（与评论区、后台所见一致），
  //      昵称为空或就写「匿名」才落「有人」。
  //    2026-12-20 站长反馈「后台 3 条署名评论，发现页只列 1 条『有人』」：原先把没 userId 的一律当匿名 → 都叫「有人」，
  //    再被下面 uniq 按署名「有人」并成一条。现在按人（uid / 评论 id）去重，不同人各留各的。
  //    评论正文当卡片副行，比光秃秃一句「评论了」更有朋友圈味。按「人 + 作品」去重取最近一次。
  // 2026-12-21 站长：同一作品被多人评论产生的多条「评论了」动态合并成一条（LibTV 3 条→1 条），
  // 评论内容全部塞进这条动态下方的内联评论块。去重键从「人+作品」改成「作品」；取最新一条评论者为代表，
  // 动态正文/角标仍是「评论了」，但 extra 带「N 人评论」提示，workComments 挂该作品全部评论。
  const cmtSeen = new Set();
  for (let i = comments.length - 1; i >= 0; i--) {
    const c = comments[i];
    if (!c || !c.createdAt || c.priv || !c.workId) continue;
    const w = workById.get(c.workId);
    if (!w || !isVisible(w)) continue;
    if (cmtSeen.has(c.workId)) continue;
    cmtSeen.add(c.workId);        // 按作品合并：一个作品只留一条评论动态
    const uid = !c.anon && c.userId ? c.userId : '';
    let actor;
    if (uid && userById.get(uid)) actor = actionActor(uid);
    else {
      const raw = String(c.username || '').trim();
      const show = raw && raw !== '匿名' ? (c.anon ? raw : displayNameOf(raw)) : '';
      actor = { name: show || '有人', avatar: '' };
    }
    const allCmts = workCmtsOf(c.workId).filter(x => !x.priv);
    const nCmt = allCmts.length;
    push('comment', c.createdAt, actor, '评论了', w.title || '未命名作品',
      coverOf(w), '/w/' + encodeURIComponent(w.id),
      nCmt > 1 ? (nCmt + ' 人评论 · 「' + clip(c.text, 30) + '」') : '「' + clip(c.text, 40) + '」',
      uid ? 'u:' + uid : 'c:' + c.id);
    // 挂到刚 push 出的这条动态上：作品评论列表 + 评论数（前端内联评论区据此渲染）
    const last = items[items.length - 1];
    if (last) {
      last.workComments = allCmts.slice(-5).map(shapeWorkCmt);   // 最近 5 条，前端「查看全部」跳作品详情看完整
      last.workCommentCount = nCmt;
      last[AID] = 'cw:' + c.workId;   // 合并后 fid 按作品算，稳定（同一作品评论增减不影响其它动态）
    }
  }

  // 7) 榜单更新：周榜 / 月榜取 journals 最新一期的冠军，昨日之星取最近归档日的冠军。
  //    时间点用各期的发布/归档时刻，让榜单更新混进时间流里而不是永远排在最前。
  // 2026-12-19 站长：榜单别只给冠军，前三/前三起步、列到前 5。周/月读定稿期的 list
  // （journalCard：id/title/thumb/score/rank），昨日之星读 arc.daily.list（id/r/s，标题回查作品）。
  // ranks 挂到新 push 出的条目上，不动 push 签名（那批实名开关未发改动不能碰）。
  const rankCard = (kind, label, at, extra, list) => {
    if (!Array.isArray(list) || !list.length) return;
    const ranks = [];
    for (const row of list.slice(0, 5)) {
      const id = row.id;
      if (!id) continue;
      const w = workById.get(id);
      if (w && !isVisible(w)) continue;
      ranks.push({
        rank: row.rank || row.r || ranks.length + 1,
        title: row.title || (w && w.title) || '未命名作品',
        score: Math.round(row.score != null ? row.score : (row.s != null ? row.s : 0)),
        cover: row.thumb || row.cover || coverOf(w),
        path: '/w/' + encodeURIComponent(id)
      });
    }
    if (!ranks.length) return;
    const champ = ranks[0];
    const before = items.length;
    push(kind, at, { name: label, avatar: '' }, '更新 · 前 5',
      champ.title, champ.cover, champ.path, extra);
    if (items.length > before) items[items.length - 1].ranks = ranks;   // 时间过滤没过就没这条
  };
  for (const [type, kind, label] of [['week', 'rank-week', '周榜'], ['month', 'rank-month', '月榜']]) {
    const bag = (journals && journals[type]) || {};
    const keys = Object.keys(bag).sort();
    const j = keys.length ? bag[keys[keys.length - 1]] : null;
    if (!j) continue;
    const at = Date.parse(j.finalAt || j.publishAt || j.honorsAt || 0);
    const list = Array.isArray(j.list) && j.list.length ? j.list : (j.champion ? [j.champion] : []);
    rankCard(kind, label, at, '第 ' + (j.no || '?') + ' 期', list);
  }
  const starDays = Object.keys((rankSnapshots && rankSnapshots.days) || {}).sort().reverse();
  for (const d of starDays) {
    const arc = rankSnapshots.days[d].daily;
    if (!arc || !arc.championId) continue;
    // 2026-12-22：arc.list 现在是真实日榜名次；「昨日之星」动态卡按冠军资格池取前 5 并重编号
    const list = dayStarEligibleList(arc, d)
      .filter(r => { const rw = workById.get(r.id); return rw && isVisible(rw); })
      .slice(0, 5)
      .map((r, i) => ({ ...r, r: i + 1 }));
    if (!list.length) continue;
    // 2026-12-20 站长：同一张卡上别再叫「日榜」，跟 PC 端统一叫「昨日之星」（不然像两个概念）
    rankCard('rank-daystar', '昨日之星', Date.parse(arc.at || (d + 'T00:00:00+08:00')),
      d.slice(5).replace('-', '.') + ' · 昨日之星', list);
    break;   // 榜单更新只取最近一期的代表，不刷历史
  }

  // 8) 未登录访客（2026-12-20 站长）：未登录的浏览 / 点赞也要记进发现流，但匿名流水逐条列既没名没姓、
  //    又容易被单机刷屏，所以按「作品 × 自然日」聚合成一条，达到门槛才出现：
  //    访问门槛 VISIT_MIN_SHOW＝5：实名 + 未登录合计 ≥5 人才展示（2026-12-24 站长拍板「加起来大于 5」）；
  //    点赞仍按纯匿名 ANON_GUEST_MIN＝5。文案不冒充实名、不掺 u: 账号。
  const ANON_GUEST_MIN = 5;
  const VISIT_MIN_SHOW = 5;
  const todayKey = dateKey();
  const anonViewGroups = new Map();   // workId + '|' + day -> { w, day, keys:Set, at }
  const anonLikeGroups = new Map();
  const anonGroupOf = (groups, workId, ts) => {
    const day = dateKey(new Date(ts));
    const k = workId + '|' + day;
    let g = groups.get(k);
    if (!g) {
      const w = workById.get(workId);
      if (!w || !isVisible(w)) return null;
      g = { w, day, keys: new Set(), at: 0 };
      groups.set(k, g);
    }
    return g;
  };
  for (const e of recentBehavior) {
    if (e.a !== 'view' || !e.w) continue;
    const p = String(e.p || '');
    if (!p || p.startsWith('u:')) continue;      // 实名访问已在第 4 段逐条处理
    const ts = Number(e.t) || 0;
    if (!ts) continue;
    const g = anonGroupOf(anonViewGroups, e.w, ts);
    if (!g) continue;
    g.keys.add(p);
    if (ts > g.at) g.at = ts;
  }
  const anonLikeCut = now - 14 * 86400000;       // 与访问同看近 14 天
  for (let i = likeLog.length - 1; i >= 0; i--) {
    const e = likeLog[i];
    if (!e || !e.t || !e.workId) continue;
    const vid = String(e.vid || '');
    if (!vid || vid.startsWith('u:')) continue;  // 只收未登录（ip: 键）
    const ts = Number(e.t) || 0;
    if (ts < anonLikeCut) continue;
    const g = anonGroupOf(anonLikeGroups, e.workId, ts);
    if (!g) continue;
    g.keys.add(vid);
    if (ts > g.at) g.at = ts;
  }
  const emitAnon = (groups, kind, verbToday, verbPast, nameSuffix, minCount) => {
    for (const g of groups.values()) {
      const n = g.keys.size;
      // 2026-12-23：同作品同日已有实名访问时，把匿名人数并入那条动态，不再单独出 guest-visit；
      // 门槛由合并输出处按「实名 + 未登录合计」统一判断
      if (kind === 'guest-visit') {
        const vg = visitDayGroups.get(g.w.id + '|' + g.day);
        if (vg) {
          vg.anon = n;
          if (g.at > vg.at) vg.at = g.at;
          continue;
        }
      }
      if (n < minCount) continue;
      push(kind, g.at, { name: n + (nameSuffix || ' 位未登录访客'), avatar: '' },
        g.day === todayKey ? verbToday : verbPast,
        g.w.title || '未命名作品', coverOf(g.w), '/w/' + encodeURIComponent(g.w.id));
    }
  };
  emitAnon(anonViewGroups, 'guest-visit', '访问了作品', '访问了作品', ' 位未登录用户', VISIT_MIN_SHOW);
  emitAnon(anonLikeGroups, 'guest-like', '今天点了赞', '当天点了赞', ' 位未登录访客', ANON_GUEST_MIN);

  // 实名访问 + 同日未登录访客合并输出：合计 ≥5 人才展示；实名顿号并列（最多 5 位，超出「等 N 人」），
  // 有未登录时接「和 N 位未登录用户」，正文统一「访问了作品」，主头像/私信标记取最近一位实名访问者
  // 2026-12-24 站长：实名访问访客单独下发结构化名单（visitUsers = 露名的实名访客 { name, uid }，按最近访问排序；
  // visitAnon = 未登录人数），前端据此把「唯一实名访客」的名字做成可点私信入口。
  // 私信口径收紧：只有实名露名访客恰好 1 位（且能对上账号）时才给 actor.uid / 私信标记；
  // 多个名字并列时不给——原来 uid 取最近一位，点「私信」只会开给其中一人，容易误以为会私信到所有列名的人。
  for (const g of visitDayGroups.values()) {
    g.actors.sort((a, b) => b.at - a.at);
    const named = [];   // 按显示名去重（同名不同账号 → uid 置空，不冒充其中任何一位）
    for (const a of g.actors) {
      const nm = a.actor.name || '有人';
      const uid = a.actor.uid || '';
      let ex = null;
      for (const x of named) if (x.name === nm) { ex = x; break; }
      if (!ex) named.push({ name: nm, uid });
      else if (ex.uid !== uid) ex.uid = '';
    }
    if (named.length + g.anon < VISIT_MIN_SHOW) continue;
    const maxNames = 5;
    const names = named.slice(0, maxNames).map(x => x.name);
    if (named.length > maxNames) names[maxNames - 1] += '等 ' + named.length + ' 人';
    const main = g.actors[0];
    const actorName = g.anon
      ? names.join('、') + ' 和 ' + g.anon + ' 位未登录用户'
      : names.join('、');
    const sole = named.length === 1 && named[0].uid ? named[0] : null;
    const visitUsers = named.filter(x => x.uid).map(x => ({ name: x.name, uid: x.uid }));
    push('visit', g.at, { name: actorName, avatar: main.actor.avatar, uid: sole ? sole.uid : '' },
      '访问了作品', g.w.title || '未命名作品', coverOf(g.w), '/w/' + encodeURIComponent(g.w.id), '', main.aid,
      { visitUsers: visitUsers, visitAnon: g.anon });
  }

  // 9) 用户动态已在第 5 段与酒馆帖合流（2026-12-23 统一数据源），不再单独读取 moments.json。

  // 排序 + 各类限量 + 同一目标只留一条：一天上架 20 件时全是「刚上架」会失去层次，
  // 榜单更新卡本身稀有，给足额度；作品类各留少量，凑出朋友圈那种「谁都在忙点什么」的层次。
  items.sort((a, b) => b.at - a.at);
  // 2026-12-19 站长：下拉要能继续拉。原来各类限额很小（共 26 条就被砍住），放宽到约 60 条；
  // 行为类去重键带上署名，让同一作品被不同人点赞/收藏各留一条（朋友圈本就如此），不再只留 1 条。
  // 2026-12-19 晚：站长反馈发现流只有几十条、下拉几步就到底，站里不该这么点数据。
  // 站长明确说不用限额——想看就一直往下翻，所以这里不再按类型封顶、也不截断总数，
  // 只保留「同一目标只留一条 / 行为类同人同作品一条」的去重（防刷屏），有多少真实动态就给多少。
  // 时间上也不设 60 天回溯上限（各台账只有建站以来约两个月的数据，放开没有副作用）。
  const ACTOR_KINDS = { like: 1, fav: 1, visit: 1, comment: 1 };
  const seenKey = new Set();
  let uniq = items.filter(it => {
    // 2026-12-20：行为类按行为人键去重（AID），不再拿显示名当身份——否则「有人」/撞昵称的不同人会并成一条
    const whoKey = ACTOR_KINDS[it.kind] ? '|' + (it[AID] || (it.actor && it.actor.name) || '') : '';
    // 2026-12-20：用户动态没有 path / title，按动态 id 去重；不然所有动态的 key 都是「moment|」，并成一条
    const key = it.mid ? 'moment|' + it.mid : (it.kind + '|' + (it.path || it.title) + whoKey);
    if (seenKey.has(key)) return false;
    seenKey.add(key);
    return true;
  });
  // 2026-12-25 站长：「这个人看过的就沉下去，没看过的才该浮出来」——以访客为单位的已看降权。
  // 全站统一屏蔽热门会错杀：A 看腻的作品，B 可能从没见过。这里改成个性化口径：
  //   · 公共基线：最近 COOL=12 条内同作品只留一条，防「点赞+收藏 / 访问+上架」紧挨连刷；
  //   · 个人已看：前端把本机最近 14 天看过的作品 id 经 seen= 传来（≤80 个），
  //     登录用户再合并近 14 天行为日志里 view 过的作品（跨设备生效）；
  //     在最近 POOL=60 条内把已看作品类动态退到 POOL 末尾，未看过的自然上浮。
  // 纯排列，不删动态、不改 fid / total / hasMore / offset；只对「全部」视角生效，
  // 筛选 tab 仍严格按时间倒序。已看记录 14 天自动过期，老作品过阵子还能回来。
  const feedOnlyRaw = String(req.query.only || '');
  const seenRaw = String(req.query.seen || '');
  const seenWorks = new Set();
  if (seenRaw) {
    for (const part of seenRaw.split(',')) {
      const id = String(part || '').trim();
      if (/^[A-Za-z0-9_-]{1,40}$/.test(id)) seenWorks.add(id);
      if (seenWorks.size >= 80) break;
    }
  }
  if (feedUser) {
    const viewFrom = now - 14 * 86400000;
    for (const e of recentBehavior) {
      if (e.a === 'view' && e.w && (Number(e.t) || 0) >= viewFrom && String(e.p || '') === 'u:' + feedUser.id) {
        seenWorks.add(String(e.w));
      }
    }
  }
  if (!feedOnlyRaw) {
    const POOL = 60, COOL = 12;
    const pool = uniq.slice(0, POOL), rest = uniq.slice(POOL);
    const main = [], deferred = [], recentPaths = [];
    for (const it of pool) {
      const p = (it.path && it.path.indexOf('/w/') === 0) ? it.path.slice(3) : '';
      const coolHit = p && recentPaths.indexOf(p) >= 0;
      const seenHit = p && seenWorks.has(p);
      if (coolHit || seenHit) { deferred.push(it); continue; }
      main.push(it);
      if (p) {
        recentPaths.push(p);
        if (recentPaths.length > COOL) recentPaths.shift();
      }
    }
    uniq = main.concat(deferred, rest);
  }
  // 2026-12-20 站长反馈「发了好多优质评论的人在发现页找不到」：评论被访问/上架动态埋到十几页之后，
  // 加 only=comment 筛选，只留评论动态再分页（其余口径、去重、顺序完全不变）。
  // 2026-12-21 站长：筛选扩成五态——作品评论 / 瞬间 / 喜欢收藏（点赞+收藏）/ 上传作品（新上架）；其余口径不变。
  const only = String(req.query.only || '');
  // 喜欢收藏：点赞（含未登录访客聚合的 guest-like）与收藏；上传作品：新上架（new）。其余值/空值回全部。
  const FEED_ONLY_KINDS = {
    comment: ['comment'],
    moment: ['moment'],
    likefav: ['like', 'fav', 'guest-like'],
    'new': ['new']
  };
  const feedOnlyKinds = FEED_ONLY_KINDS[only];
  let feedList = feedOnlyKinds ? uniq.filter(it => feedOnlyKinds.indexOf(it.kind) >= 0) : uniq;
  // 2026-12-23：发现页「生活动态」「招聘求职」两个 tab——都在 moment 里按 it.job 细分（非招聘=生活动态，招聘=招聘求职）
  if (only === 'life') feedList = uniq.filter(it => it.kind === 'moment' && !it.job);
  else if (only === 'job') feedList = uniq.filter(it => it.kind === 'moment' && it.job);
  // 游标分页：前端首次取一屏、触底再按 offset 拉下一批。limit 封顶 30 防一次拉爆。
  const offset = Math.max(0, parseInt(req.query.offset, 10) || 0);
  const limit = Math.min(30, Math.max(1, parseInt(req.query.limit, 10) || 10));
  const page = feedList.slice(offset, offset + limit);
  // 2026-12-21：每条动态附稳定 fid + 赞/评论计数 + 我已赞态，前端「···」菜单据此互动。
  // 2026-12-21 站长：评论像朋友圈那样内联展示在动态下方，随 feed 一次下发点赞人实名 + 最近 3 条评论，
  // 避免每条动态再发 N+1 个请求；完整评论仍走 /api/lite/feed/:fid/comments。
  // 2026-12-24 站长：作品类动态的赞与作品点赞打通（PC / 极简详情 / 发现流同一份 like-log）。
  // 只露实名点赞者名字（关了发现页显示名字的露「有人」），与「点赞了作品」动态的署名口径一致。
  const workLikeNamesOf = wid => {
    const names = [];
    for (let i = likeLog.length - 1; i >= 0; i--) {
      const e = likeLog[i];
      if (!e || e.workId !== wid) continue;
      const vid = String(e.vid || '');
      if (vid.indexOf('u:') !== 0) continue;
      const uid = vid.slice(2);
      const u = userById.get(uid);
      // 2026-12-24 热修：点赞记录里查不到用户档案时不能把内部 uid 当昵称露出去
      const nm = (!u || u.feedShowName === false) ? '有人' : (boardDisplayNameOf(u) || '有人');
      if (nm && !names.includes(nm)) names.push(nm);
      if (names.length >= 8) break;
    }
    return names;
  };
  for (const it of page) {
    it.fid = feedFidOf(it);
    const bp = feedBarPostOf(it.fid);   // 2026-12-23：酒馆帖的赞/评论直接读 p.likes / p.replies
    // 2026-12-24 站长：酒馆帖（发现流里的生活瞬间）带上访问次数，与 PC 酒馆列表的「N 次访问」同源；
    // 发现页卡片在屏内停留就计一次（见 lite.html 的 feedBarViewObserver），不再只认点进详情。
    if (it.mid) it.views = barPostViewsOf(it.mid);
    it.likes = feedLikeCount(it.fid);
    it.comments = feedCommentCount(it.fid);
    it.liked = !!feedUser && (bp ? barPostLikeIndexOf(barPostLikes(bp), feedUser) >= 0 : myLikedFids.has(it.fid));
    // 2026-12-21 站长：发现页「···」菜单加「收藏作品」——作品类动态带作品 id + 当前用户收藏态，
    // 菜单据此显示「收藏 / 已收藏」并调 /api/works/:id/fav。workId 从 /w/<id> 路径反查；
    // 酒馆帖(/bar/)、生活瞬间(无 path)没有对应作品，不带 workId，菜单里就不显示收藏。已下架作品也不给。
    let workItem = null;
    if (it.path && it.path.indexOf('/w/') === 0) {
      const wid = decodeURIComponent(it.path.slice(3));
      if (workById.has(wid)) {
        it.workId = wid;
        workItem = workById.get(wid);
        // 2026-12-26 站长：发现页作品卡标注作品形态（Web / 小程序 / Windows…），口径同首页卡片 typesOf
        it.types = typesOf(workItem);
        it.faved = !!(feedUser && Array.isArray(feedUser.favs) && feedUser.favs.includes(wid));
        // 2026-12-24 站长：作品类动态的 ♥ 直接展示作品点赞数与我已赞态（与 PC / 作品详情同源），
        // 不再显示「动态本身」的赞；前端点 ♥ 相应改调 /api/works/:id/like。
        it.likes = workItem.likes || 0;
        it.liked = !!feedUser && likedOf(wid, feedUser);
        // 2026-12-21 站长：作品收到的评论也内联展示在发现动态下方（访问/点赞/收藏/上架/评论各类作品动态都带）。
        // comment 动态在第 6 段已挂过，这里补齐其它作品类；最近 5 条，完整版跳作品详情看。
        if (!it.workComments) {
          const all = workCmtsOf(wid).filter(x => !x.priv);
          it.workComments = all.slice(-5).map(shapeWorkCmt);
          it.workCommentCount = all.length;
        }
      }
    }
    it.likeNames = workItem ? workLikeNamesOf(workItem.id) : (bp ? barPostFeedLikeNames(bp) : feedLikes.filter(l => l && l.fid === it.fid).map(l => {
      const u = l.uid && userById.get(l.uid);
      return (u && u.feedShowName !== false ? boardDisplayNameOf(u) : '') || '有人';
    }));
    it.previewComments = bp
      ? barPostReplies(bp).filter(r => !r.hidden)
          .sort((a, b) => Date.parse(a.at || 0) - Date.parse(b.at || 0))
          .slice(-3).map(r => barReplyFeedShape(r, it.fid, feedUser))
      : feedComments
          .filter(c => c && c.fid === it.fid)
          .sort((a, b) => a.createdAt - b.createdAt)
          .slice(-3)
          .map(c => shapeFeedComment(c, feedUser));
  }
  // 下发了按用户区分的 liked 与「这个人已看过」的降权排序：登录或带 seen 必须 no-store，
  // 否则公共缓存会把 A 的已赞态 / 已看列表串给 B（无 seen 的游客仍 public）
  res.set('Cache-Control', (feedUser || seenWorks.size) ? 'private, no-store' : 'public, max-age=60');
  res.json({ items: page, total: feedList.length, hasMore: offset + page.length < feedList.length });
});

// 热门合集广场（2026-12-08）：公开合集按「收录作品数」排，给用户自建清单一个被看见的入口。
// 必须排在 /api/collections/:id 之前，否则 popular 会被当成一个 id 吃掉。
app.get('/api/collections/popular', (req, res) => {
  const items = collections
    .filter(c => c.isPublic === true && Array.isArray(c.workIds) && c.workIds.length)
    .map(c => {
      const ws = c.workIds.map(id => works.find(w => w.id === id)).filter(w => w && isVisible(w) && !listExcluded(w.id));
      return {
        id: c.id,
        title: collectionTitle(c.title),
        desc: collectionDesc(c.desc),
        author: displayNameOf(c.author || ''),
        count: ws.length,
        covers: ws.slice(0, 3).map(w => w.thumb || w.image || ''),
        updatedAt: c.updatedAt || c.createdAt || ''
      };
    })
    .filter(c => c.count > 0)
    .sort((a, b) => b.count - a.count || new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0))
    .slice(0, 6);
  res.set('Cache-Control', 'public, max-age=120');
  res.json({ items });
});

app.get('/api/collections/:id', (req, res) => {
  const c = collectionById(req.params.id);
  const viewer = currentUser(req);
  if (!collectionCanSee(c, viewer)) return res.status(404).json({ error: '合集不存在' });
  res.set('Cache-Control', 'no-store');
  res.json(collectionOut(c, viewer, true));
});
app.post('/api/collections', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!rateLimit('collect:' + user.id, 20, 60000)) return res.status(429).json({ error: '操作太频繁，歇一会儿再建' });
  const owned = collections.filter(c => c.userId === user.id);
  if (owned.length >= COLLECT_MAX_PER_USER) return res.status(400).json({ error: `最多建 ${COLLECT_MAX_PER_USER} 个合集，先删掉不用的` });
  const title = collectionTitle(req.body && req.body.title);
  if (!title) return res.status(400).json({ error: '给合集起个名字' });
  const now = new Date().toISOString();
  const c = {
    id: 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
    userId: user.id, author: user.username, title,
    desc: collectionDesc(req.body && req.body.desc),
    isPublic: req.body && req.body.isPublic === true,
    workIds: [], createdAt: now, updatedAt: now
  };
  collections.unshift(c);
  saveCollections();
  res.status(201).json(collectionOut(c, user));
});
app.put('/api/collections/:id', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const c = collectionById(req.params.id);
  if (!c) return res.status(404).json({ error: '合集不存在' });
  if (c.userId !== user.id) return res.status(403).json({ error: '只能改自己的合集' });
  if (req.body && req.body.title !== undefined) {
    const title = collectionTitle(req.body.title);
    if (!title) return res.status(400).json({ error: '合集名字不能为空' });
    c.title = title;
  }
  if (req.body && req.body.desc !== undefined) c.desc = collectionDesc(req.body.desc);
  if (req.body && typeof req.body.isPublic === 'boolean') c.isPublic = req.body.isPublic;
  c.updatedAt = new Date().toISOString();
  saveCollections();
  res.json(collectionOut(c, user));
});
app.delete('/api/collections/:id', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const i = collections.findIndex(c => c.id === req.params.id);
  if (i === -1) return res.status(404).json({ error: '合集不存在' });
  if (collections[i].userId !== user.id) return res.status(403).json({ error: '只能删自己的合集' });
  collections.splice(i, 1);
  saveCollections();
  res.json({ ok: true });
});
// 加入 / 移出：只认在线可见的作品，作者自己也不能把未审核的或已下架的塞进来
app.post('/api/collections/:id/works', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const c = collectionById(req.params.id);
  if (!c) return res.status(404).json({ error: '合集不存在' });
  if (c.userId !== user.id) return res.status(403).json({ error: '只能改自己的合集' });
  if (!rateLimit('collectwork:' + user.id, 120, 60000)) return res.status(429).json({ error: '操作太频繁' });
  const w = works.find(x => x.id === String((req.body && req.body.workId) || ''));
  if (!w || !isVisible(w)) return res.status(404).json({ error: '作品不存在或还没上线' });
  if (!Array.isArray(c.workIds)) c.workIds = [];
  const i = c.workIds.indexOf(w.id);
  const on = !!(req.body && req.body.on);
  if (on && i === -1) {
    if (c.workIds.length >= COLLECT_MAX_WORKS) return res.status(400).json({ error: `一个合集最多放 ${COLLECT_MAX_WORKS} 件` });
    c.workIds.push(w.id);
  } else if (!on && i !== -1) {
    c.workIds.splice(i, 1);
  }
  c.updatedAt = new Date().toISOString();
  saveCollections();
  res.json(collectionOut(c, user));
});

