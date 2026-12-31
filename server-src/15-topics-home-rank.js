// ---------- 作品专题墙（/find 改造，2026-12-20）----------
// 专题内容在 content/topics.json（随代码发布，编辑内容）。gen-topics.js 生成，只纳入 status=approved。
// API 这一层再按 publicWorks 过一遍（屏蔽/下架/英文面口径全站统一），并只回卡片要用的字段。
const TOPICS_FILE = path.join(__dirname, 'content', 'topics.json');
let topicsCache = { mtime: 0, data: null };
function topicsData() {
  try {
    const st = fs.statSync(TOPICS_FILE);
    if (!topicsCache.data || st.mtimeMs !== topicsCache.mtime) {
      const raw = JSON.parse(fs.readFileSync(TOPICS_FILE, 'utf-8'));
      const topics = (Array.isArray(raw.topics) ? raw.topics : [])
        .filter(t => t && t.slug && t.title && Array.isArray(t.workIds))
        .sort((a, b) => (Number(a.no) || 0) - (Number(b.no) || 0));
      topicsCache = { mtime: st.mtimeMs, data: { updatedAt: raw.updatedAt || '', topics } };
    }
  } catch (e) { /* 文件缺失/写坏：给空墙，不影响别处 */ }
  return topicsCache.data || { updatedAt: '', topics: [] };
}

// ---------- 专题热度（2026-12-20）----------
// 账本 data/topic-stats.json（异步写盘）：
//   { v:1, topics: { [slug]: { pv: { 'YYYY-MM-DD': 进入次数 }, uv: { 访客键: 最近一次进入的日期 } } } }
// 「进入」以真正落到 /topic/:slug 页为准（前端 renderTopicPage 入口打一次 POST /api/work-topics/hit），
// 从首页「今日三题」、专题墙、其它专题、直接打开都算；爬虫不算。
// 热度口径（站长 2026-12-20 定）：人数 1 分、次数 0.25 分 —— 热度 = 近 30 天进入人数 + 次数 ÷ 4（四舍五入）。
// 为什么次数打 4 折：一人反复刷新不该顶成 4 个新人；发群里 50 人各点 1 次 = 50 人 54 次（热度 64），
// 一人刷 10 次 = 1 人 10 次（热度 4）。只算近 30 天：老专题不能躺在老本上永远霸榜，新专题靠近期点击排上来。
const TOPIC_HEAT_DAYS = 30;        // 热度窗口（含今天，共 30 天）
const TOPIC_STATS_KEEP = 45;       // 明细保留天数（比窗口多留半个月，滚动窗口不丢边）
const TOPIC_HEAT_PV_DIV = 4;       // 次数折算：4 次 = 1 分
let topicStats = readJSON('topic-stats.json', {});
if (!topicStats || typeof topicStats !== 'object') topicStats = {};
if (!topicStats.topics || typeof topicStats.topics !== 'object') topicStats.topics = {};

// 往前第 n 天的日期键（YYYY-MM-DD，与 dateKey 同口径，可直接按字符串比大小）
function topicDayKey(offsetDays) {
  return dateKey(new Date(Date.now() - (offsetDays || 0) * 86400000));
}
function topicHeatOf(slug) {
  const rec = topicStats.topics[slug];
  if (!rec) return { uv: 0, pv: 0, heat: 0 };
  const since = topicDayKey(TOPIC_HEAT_DAYS - 1);
  let pv = 0, uv = 0;
  const pvMap = rec.pv || {}, uvMap = rec.uv || {};
  for (const d in pvMap) if (d >= since) pv += Number(pvMap[d]) || 0;
  for (const k in uvMap) if (String(uvMap[k] || '') >= since) uv += 1;
  return { uv, pv, heat: Math.round(uv + pv / TOPIC_HEAT_PV_DIV) };
}
// ---------- 专题关注（2026-12-20）----------
// 存储：data/topic-follows.json
//   { edges: [{ uid, slug, at }], notices: { '<slug>|<uid>': { noticeId, at, n } } }
// 关注专题 = 订阅它的上新：作品刚上线、被 AI 归进这个专题后，给关注者发一条站内消息（24h 内同专题合并）。
// 和「关注作者」「关注标签」平行，独立账本；取关即退订，不另设退订偏好。
const TOPIC_FOLLOW_MAX = 100;              // 一个人最多关注 100 个专题（全站专题几十个，只是防刷）
const TOPIC_FOLLOW_RATE = 60;              // 关注 / 取关每小时各 60 次
const TOPIC_NOTICE_MAX_FANS = 500;         // 一个专题单次最多通知 500 人（防意外刷屏）
const TOPIC_NOTICE_MAX_AGE = 48 * 3600000; // 只通知「刚上线」的作品：存量补跑 / 重分类的老作品不打扰关注者
let topicFollowStore = readJSON('topic-follows.json', null);
if (!topicFollowStore || typeof topicFollowStore !== 'object') topicFollowStore = {};
if (!Array.isArray(topicFollowStore.edges)) topicFollowStore.edges = [];
if (!topicFollowStore.notices || typeof topicFollowStore.notices !== 'object') topicFollowStore.notices = {};
let topicFollowEdges = topicFollowStore.edges;
const topicFollowOut = new Map();   // uid  -> Set(slug)
const topicFollowIn = new Map();    // slug -> Set(uid)
function topicFollowReindex() {
  topicFollowOut.clear(); topicFollowIn.clear();
  topicFollowEdges.forEach(e => {
    if (!e || !e.uid || !e.slug) return;
    if (!topicFollowOut.has(e.uid)) topicFollowOut.set(e.uid, new Set());
    topicFollowOut.get(e.uid).add(e.slug);
    if (!topicFollowIn.has(e.slug)) topicFollowIn.set(e.slug, new Set());
    topicFollowIn.get(e.slug).add(e.uid);
  });
}
topicFollowReindex();
function saveTopicFollows() { writeJSON('topic-follows.json', topicFollowStore); }
function isTopicFollowing(uid, slug) { const s = topicFollowOut.get(String(uid)); return !!(s && s.has(slug)); }
function topicFollowerCount(slug) { const s = topicFollowIn.get(slug); return s ? s.size : 0; }
function followingTopicSlugs(uid) { const s = topicFollowOut.get(String(uid)); return s ? Array.from(s) : []; }
function addTopicFollow(uid, slug) {
  uid = String(uid);
  if (!uid || !slug || isTopicFollowing(uid, slug)) return false;
  topicFollowStore.edges.push({ uid, slug, at: Date.now() });
  topicFollowEdges = topicFollowStore.edges;
  if (!topicFollowOut.has(uid)) topicFollowOut.set(uid, new Set());
  topicFollowOut.get(uid).add(slug);
  if (!topicFollowIn.has(slug)) topicFollowIn.set(slug, new Set());
  topicFollowIn.get(slug).add(uid);
  saveTopicFollows();
  return true;
}
function removeTopicFollow(uid, slug) {
  uid = String(uid);
  if (!isTopicFollowing(uid, slug)) return false;
  topicFollowStore.edges = topicFollowStore.edges.filter(e => !(e.uid === uid && e.slug === slug));
  topicFollowEdges = topicFollowStore.edges;
  const o = topicFollowOut.get(uid); if (o) { o.delete(slug); if (!o.size) topicFollowOut.delete(uid); }
  const i = topicFollowIn.get(slug); if (i) { i.delete(uid); if (!i.size) topicFollowIn.delete(slug); }
  delete topicFollowStore.notices[slug + '|' + uid];
  saveTopicFollows();
  return true;
}
function topicFollowPurgeUser(uid) {
  uid = String(uid);
  if (!topicFollowEdges.some(e => e.uid === uid)) return 0;
  const n = topicFollowEdges.filter(e => e.uid === uid).length;
  topicFollowStore.edges = topicFollowEdges.filter(e => e.uid !== uid);
  topicFollowEdges = topicFollowStore.edges;
  Object.keys(topicFollowStore.notices).forEach(k => { if (k.split('|').includes(uid)) delete topicFollowStore.notices[k]; });
  topicFollowReindex(); saveTopicFollows();
  return n;
}
function pruneTopicNotices() {
  const cut = Date.now() - 7 * 86400000;
  Object.keys(topicFollowStore.notices).forEach(k => {
    if ((Number(topicFollowStore.notices[k] && topicFollowStore.notices[k].at) || 0) < cut) delete topicFollowStore.notices[k];
  });
}
// 作品归类进专题后通知关注者：每位关注者一次；24h 内同专题合并成一条（文案照标签上新那套）。
function notifyTopicFollowersNewWork(w) {
  if (!w || !isVisible(w)) return 0;
  if (!Array.isArray(w.topicSlugs) || !w.topicSlugs.length) return 0;
  const age = Date.now() - new Date(w.createdAt || 0).getTime();
  if (!(age >= 0 && age < TOPIC_NOTICE_MAX_AGE)) return 0;   // 只给刚上线的作品发
  const authorId = w.userId ? String(w.userId) : '';
  const now = Date.now(); const wtitle = String(w.title || '新作品').slice(0, 40);
  const allTopics = topicsData().topics;
  const done = new Set();      // 一件作品归两个专题时，同一个关注者只通知一次
  const fresh = []; let sent = 0, merged = 0;
  w.topicSlugs.forEach(slug => {
    const t = allTopics.find(x => x.slug === slug);
    if (!t) return;
    const fans = topicFollowIn.get(slug);
    if (!fans || !fans.size) return;
    let i = 0;
    fans.forEach(uid => {
      if (++i > TOPIC_NOTICE_MAX_FANS) return;
      if (authorId && uid === authorId) return;          // 自己的作品不通知自己
      if (done.has(uid)) return;
      if (!users.some(u => u.id === uid)) return;        // 已注销
      done.add(uid);
      const bk = slug + '|' + uid;
      const rec = topicFollowStore.notices[bk];
      if (rec && now - (Number(rec.at) || 0) < FOLLOW_NOTICE_GAP) {
        const old = notices.find(n => n.id === rec.noticeId && n.userId === uid);
        if (old) {
          if (old.workId === w.id) return;
          rec.n = (Number(rec.n) || 1) + 1; rec.at = now;
          old.title = `合集「${t.title}」有新作品`.slice(0, 60);
          old.text = `你关注的合集又有新作品：《${wtitle}》，这段时间的第 ${rec.n} 件。`.slice(0, 300);
          old.workId = w.id;
          merged++;
          return;
        }
      }
      fresh.push([uid, {
        kind: 'topic-new',
        key: 'topicnew:' + w.id + ':' + uid + ':' + slug,
        title: `合集「${t.title}」有新作品`.slice(0, 60),
        text: `《${wtitle}》刚上线，去看看 ›`,
        workId: w.id,
        link: '/topic/' + encodeURIComponent(slug)
      }, slug]);
      topicFollowStore.notices[bk] = { noticeId: '', at: now, n: 1 };
    });
  });
  if (fresh.length) {
    sent = addNoticeBatch(fresh.map(x => [x[0], x[1]]));
    fresh.forEach(([uid, data, slug]) => {
      const n = notices.find(x => x.userId === uid && x.key === data.key);
      if (n) { const rec = topicFollowStore.notices[slug + '|' + uid]; if (rec) rec.noticeId = n.id; }
    });
  }
  pruneTopicNotices();
  if (sent || merged) saveTopicFollows();
  return sent + merged;
}
// 清理超过保留期的明细（每次打点顺手做，映射都很小）
function pruneTopicStats() {
  const before = topicDayKey(TOPIC_STATS_KEEP);
  for (const slug in topicStats.topics) {
    const rec = topicStats.topics[slug];
    if (!rec) continue;
    for (const d in (rec.pv || {})) if (d < before) delete rec.pv[d];
    for (const k in (rec.uv || {})) if (String(rec.uv[k] || '') < before) delete rec.uv[k];
  }
}
// 单个专题展开成卡片数据，只回已上线且当前可见的作品；workIds 顺序即推荐顺序。
// 2026-12-22 站长：所有专题页支持「最热 / 最新」排序。默认最热走全站 score() 口径
// （与首页最热一致：点赞×2 + 收藏×3 + 评论×3 + 访问 + 外链点击×0.1），
// 原先仅按 views 排会让互动多但访问少的作品沉底；new 只认 createdAt，编辑不改名次。
function topicWorks(slug, req, sort, opts) {
  const t = topicsData().topics.find(x => x.slug === slug);
  if (!t) return null;
  const byId = new Map(publicWorks(req).map(w => [w.id, w]));
  const user = currentUser(req);
  let list = worksForTopic(t, byId);
  if (sort === 'new') list.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  else list.sort((a, b) => score(b) - score(a) || (b.views || 0) - (a.views || 0));
  // 2026-12-23：专题详情分页（原 ai-assistant 182 件 434KB 一次全下发）。
  // count 仍是全量件数，works 为当页；pageSize=all 兼容老调用。
  const o = opts || {};
  const page = Math.max(1, parseInt(o.page) || 1);
  const pageSize = o.all ? Number.MAX_SAFE_INTEGER : Math.min(96, Math.max(1, parseInt(o.pageSize) || 36));
  const count = list.length;
  const works = list.slice((page - 1) * pageSize, page * pageSize).map(w => discoverCardWork(w, user));
  const h = topicHeatOf(slug);
  return { slug: t.slug, no: t.no, title: t.title, subtitle: t.subtitle, summary: t.summary,
    tags: t.tags || [], count, works, page, pageSize, hasMore: page * pageSize < count,
    heat: h.heat, uv: h.uv, pv: h.pv,
    followers: topicFollowerCount(slug), following: !!(user && isTopicFollowing(user.id, slug)),
    sort: sort === 'new' ? 'new' : 'hot' };
}
// 专题的作品来源：优先按作品上的 topicSlugs（AI 自动分类）现算；
// 存量还没重分完的作品，用 topics.json 里的静态 workIds 兜底，两者合并去重。
// 两条路都过 publicWorks，所以下架/屏蔽/定时未到点的作品自动消失。
function worksForTopic(t, byId) {
  const ids = new Set(Array.isArray(t.workIds) ? t.workIds : []);
  for (const w of byId.values()) {
    if (Array.isArray(w.topicSlugs) && w.topicSlugs.includes(t.slug)) ids.add(w.id);
  }
  return [...ids].map(id => byId.get(id)).filter(Boolean)
    .sort((a, b) => (b.views || 0) - (a.views || 0));
}
// 一件作品归属哪些专题（2026-12-30 小程序详情页「所属专题」维度入口）：
// 口径与 worksForTopic 相同（topics.json 静态 workIds + 作品上的 topicSlugs 两条路合并），只回 slug + 标题，
// 按专题编号排。只在详情接口下发（workDetailPayload），列表卡不背这个字段。
function topicLinksOfWork(w) {
  if (!w || !w.id) return [];
  return topicsData().topics
    .filter(t => (Array.isArray(t.workIds) && t.workIds.includes(w.id))
      || (Array.isArray(w.topicSlugs) && w.topicSlugs.includes(t.slug)))
    .map(t => ({ slug: t.slug, title: t.title }));
}
// 专题墙作品卡的公平轮转（2026-12-21 站长：4 件作品老是被浏览量前 4 霸占，不公平）。
// 思路跟首页专题轮转一致：每个专题一条洗牌队列 + 游标，每次请求往后取 4 件、游标前移；
// 一轮走完重新洗牌开下一轮。这样刷新看到的会变（站长要的「随机」），但每件作品每轮恰好
// 露一次，长期曝光相等——不是纯 Math.random：纯随机会让个别作品反复露、个别长期不露，反而更不公平。
// 状态落盘 data/topic-work-rotation.json，重启不丢；counts 记每件作品累计露出次数方便核对。
// 爬虫只读不推进（同 /daily：算完回滚快照，不让搜索引擎抓一次就吃掉一次露出）。
const TOPIC_WORK_ROT_FILE = 'topic-work-rotation.json';
let topicWorkRotState = readJSON(TOPIC_WORK_ROT_FILE, {});
if (!topicWorkRotState || typeof topicWorkRotState !== 'object' || Array.isArray(topicWorkRotState)) topicWorkRotState = {};
function topicWorkRotSave() { try { writeJSONAsync(TOPIC_WORK_ROT_FILE, topicWorkRotState); } catch (e) { /* 写失败不影响出页 */ } }
// 确定性洗牌（mulberry32）：cycle + slug 派生种子，同一轮同一专题洗出来永远一样，重启/重算不乱。
function topicWorkShuffle(ids, cycle, slug) {
  const a = ids.slice();
  let h = 2166136261 >>> 0;                       // FNV-1a 把 slug 折进种子，不同专题洗法不同
  const s0 = String(slug || '');
  for (let i = 0; i < s0.length; i++) { h ^= s0.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  let s = (h ^ Math.imul((Number(cycle) || 0) + 1, 0x9E3779B1)) >>> 0;
  for (let i = a.length - 1; i > 0; i--) {
    s = (s + 0x6D2B79F5) >>> 0; let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    const j = Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
// 剔除已下线作品；新上线的补到队尾（本轮也能露一次），游标随已露数量缩，避免错位跳过。
function topicWorkReconcile(st, liveIds) {
  const liveSet = new Set(liveIds);
  const q = Array.isArray(st.queue) ? st.queue : [];
  const cur = Math.min(Number(st.cursor) || 0, q.length);
  const before = q.slice(0, cur).filter(id => liveSet.has(id));
  const after = q.slice(cur).filter(id => liveSet.has(id));
  const seen = new Set(before.concat(after));
  for (const id of liveIds) if (!seen.has(id)) after.push(id);
  st.queue = before.concat(after);
  st.cursor = before.length;
  for (const k of Object.keys(st.counts || {})) if (!liveSet.has(k)) delete st.counts[k];
}
// 取该专题接下来 need 件作品的 id（按展示顺序）；推进游标 + 记露出次数。纯同步，无并发插入。
function topicWorkPick(slug, liveIds, need) {
  if (!need || !liveIds.length) return [];
  // 作品数不够一轮：全露，轮转无意义，别空转死循环
  if (liveIds.length <= need) {
    const st = topicWorkRotState[slug] || (topicWorkRotState[slug] = { cycle: 0, queue: [], cursor: 0, counts: {} });
    if (!st.counts || typeof st.counts !== 'object' || Array.isArray(st.counts)) st.counts = {};
    for (const id of liveIds) st.counts[id] = (Number(st.counts[id]) || 0) + 1;
    return liveIds.slice();
  }
  let st = topicWorkRotState[slug];
  if (!st || typeof st !== 'object') st = topicWorkRotState[slug] = { cycle: 0, queue: [], cursor: 0, counts: {} };
  if (!st.counts || typeof st.counts !== 'object' || Array.isArray(st.counts)) st.counts = {};
  const base = liveIds.slice().sort();
  if (!st.cycle || !st.queue.length) {
    st.cycle = (Number(st.cycle) || 0) + 1;
    st.queue = topicWorkShuffle(base, st.cycle, slug);
    st.cursor = 0;
  }
  topicWorkReconcile(st, liveIds);
  const out = [];
  const used = new Set();
  let guard = 0;
  while (out.length < need && guard++ < liveIds.length * 2 + need) {
    if (st.cursor >= st.queue.length) {
      // 一轮走完：重新洗牌开下一轮；本批刚露过的挪到队尾，下一轮它们仍会各露一次（删了就少一次）
      st.cycle = (Number(st.cycle) || 0) + 1;
      st.queue = topicWorkShuffle(base, st.cycle, slug);
      st.cursor = 0;
      if (used.size) st.queue = st.queue.filter(id => !used.has(id)).concat(st.queue.filter(id => used.has(id)));
      if (!st.queue.length) break;
    }
    const id = st.queue[st.cursor++];
    if (used.has(id)) continue;
    used.add(id); out.push(id);
  }
  for (const id of out) st.counts[id] = (Number(st.counts[id]) || 0) + 1;
  return out;
}
// 专题列表（发现页专题墙）：每个专题带 4 件作品卡 + 热度。全部已上线、已过滤。
// 2026-12-20 站长：专题墙按热度从高到低排（热度相同——比如都还是 0——按原编号，不来回跳）。
  // 2026-12-21 站长：露出的 4 件改成公平轮转（见上），不再固定浏览量前 4。
  // ?lite=1（2026-12-30 小程序专题列表页）：不带 4 件作品卡，只多回一个 cover（轮到的那组里第一张图），
  // 整份响应从 ~290KB 降到几 KB——手机列表页只画标题 / 简介 / 件数，点进专题页再拉作品。
  app.get('/api/work-topics', (req, res) => {
  const data = topicsData();
  const byId = new Map(publicWorks(req).map(w => [w.id, w]));
  const user = currentUser(req);
  const bot = deviceOf(req, false) === 'bot';
  const lite = String(req.query.lite || '') === '1';
  // 爬虫只读：快照整份轮转状态，算完回滚（同 /daily，别让搜索引擎抓一次就吃掉一次露出）
  const snap = bot ? JSON.parse(JSON.stringify(topicWorkRotState)) : null;
  const topics = data.topics.map(t => {
    const all = worksForTopic(t, byId);
    const picked = topicWorkPick(t.slug, all.map(w => w.id), 4);
    const pickedWorks = picked.map(id => byId.get(id)).filter(Boolean);
    const h = topicHeatOf(t.slug);
    const out = { slug: t.slug, no: t.no, title: t.title, subtitle: t.subtitle, summary: t.summary,
      tags: t.tags || [], count: all.length,
      heat: h.heat, uv: h.uv, pv: h.pv,
      followers: topicFollowerCount(t.slug), following: !!(user && isTopicFollowing(user.id, t.slug)) };
    if (lite) {
      out.cover = pickedWorks.map(w => w.image || w.thumb || '').filter(Boolean)[0] || '';
    } else {
      out.works = pickedWorks.map(w => discoverCardWork(w, user));
    }
    return out;
  }).filter(t => t.count > 0)
    .sort((a, b) => (b.heat - a.heat) || ((Number(a.no) || 0) - (Number(b.no) || 0)));
  if (bot) topicWorkRotState = snap; else topicWorkRotSave();
  // 每次刷新换一组，不能被浏览器/代理缓存吃掉（同 /daily）
  res.set('Cache-Control', 'no-store');
  res.json({ ok: true, updatedAt: data.updatedAt, topics });
});
// 首页「今天逛什么」板块（2026-12-20 站长定：曝光公平，不偏袒任何专题）。
// 站长要的是「每个专题在首页被曝光的次数相等」——不能按自然日轮：周日和工作日访问量差几倍，
// 忙的那天一个专题被曝光几千次、冷清那天才几百次，一年下来各专题曝光差得很远。
// 所以改成按曝光次数轮转：首页每展示一次（一次 /daily 请求 = 一次曝光）就往后取 3 个专题，
// 一轮内每个专题恰好曝光一次（33 个专题 = 11 次曝光一轮），排完重新洗牌开下一轮（顺序会变，不会永远同三个绑一起）。
// 热度（近 30 天人数+次数÷4）只用于 /find 排序和徽章展示，不参与首页选谁。
// 中途新上线的专题补到当前轮队尾（本轮也曝光一次，不跳过）；下线/没作品的跳过。
// 状态落盘 data/topic-daily.json，重启不丢；counts 记每个专题累计曝光次数，方便核对是否均衡。
// 爬虫请求只读下一组、不推进轮转也不记曝光（不能让搜索引擎抓一次就吃掉一次曝光）。
const TOPIC_DAILY_FILE = 'topic-daily.json';
let topicDailyState = readJSON(TOPIC_DAILY_FILE, {});
if (!topicDailyState || typeof topicDailyState !== 'object') topicDailyState = {};
if (typeof topicDailyState.cycle !== 'number' || !(topicDailyState.cycle >= 0)) topicDailyState.cycle = 0;
if (!Array.isArray(topicDailyState.queue)) topicDailyState.queue = [];
if (typeof topicDailyState.cursor !== 'number' || !(topicDailyState.cursor >= 0)) topicDailyState.cursor = 0;
if (typeof topicDailyState.seq !== 'number' || !(topicDailyState.seq >= 0)) topicDailyState.seq = 0;
if (!topicDailyState.counts || typeof topicDailyState.counts !== 'object' || Array.isArray(topicDailyState.counts)) topicDailyState.counts = {};
// 老「按天轮转」状态（day/done/picks）升级：旧字段作废，从头开一轮（重新洗牌），避免把今天已上过的当成已曝光
if ('day' in topicDailyState || 'done' in topicDailyState || 'picks' in topicDailyState) {
  delete topicDailyState.day; delete topicDailyState.done; delete topicDailyState.picks;
  topicDailyState.queue = []; topicDailyState.cursor = 0; topicDailyState.cycle = 0;
}
function topicDailySave() { try { writeJSONAsync(TOPIC_DAILY_FILE, topicDailyState); } catch (e) { /* 写失败不影响出页，下次再写 */ } }
// 确定性洗牌（mulberry32）：同一轮次算出来永远一样，重启/重算不会把这一轮排乱
function topicDailyShuffle(list, cycle) {
  const a = list.slice();
  let s = (Math.imul((Number(cycle) || 0) + 1, 0x9E3779B1) ^ 0x85EBCA6B) >>> 0;
  for (let i = a.length - 1; i > 0; i--) {
    s = (s + 0x6D2B79F5) >>> 0; let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    const j = Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
function topicDailyStartCycle(liveSlugs) {
  topicDailyState.cycle += 1;
  topicDailyState.queue = topicDailyShuffle(liveSlugs, topicDailyState.cycle);
  topicDailyState.cursor = 0;
}
// 剔除已下线专题；新上线、本轮还没轮到过的补到队尾（本轮也能曝光一次）。
// 游标之前的已轮过、之后的还没轮到，删掉下线专题时游标要跟着已轮过数量缩，不然会错位跳过。
function topicDailyReconcile(liveSlugs) {
  const liveSet = new Set(liveSlugs);
  const q = topicDailyState.queue;
  const cur = Math.min(topicDailyState.cursor, q.length);
  const before = q.slice(0, cur).filter(s => liveSet.has(s));
  const after = q.slice(cur).filter(s => liveSet.has(s));
  const seen = new Set(before.concat(after));
  for (const s of liveSlugs) if (!seen.has(s)) after.push(s);
  topicDailyState.queue = before.concat(after);
  topicDailyState.cursor = before.length;
  for (const k of Object.keys(topicDailyState.counts)) if (!liveSet.has(k)) delete topicDailyState.counts[k];
}
// 取下一次曝光要展示的 3 个专题 slug（liveSlugs 由调用方按专题编号排好），并推进轮转 + 记曝光次数。
// 调用方随后 topicDailySave()；爬虫只读时会回滚状态，不调这里后续步骤（见路由内注释）。
function topicDailyPick(liveSlugs) {
  const need = Math.min(3, liveSlugs.length);
  if (!need) return [];
  if (!topicDailyState.cycle || !topicDailyState.queue.length) topicDailyStartCycle(liveSlugs);
  topicDailyReconcile(liveSlugs);
  const out = [];
  while (out.length < need) {
    if (topicDailyState.cursor >= topicDailyState.queue.length) {
      // 本轮每个在线专题都曝光过一轮了：重新洗牌开下一轮；
      // 跨轮补位时把本批已取过的挪到队尾（不能删掉——它们在新一轮还没轮到，删了就少一次曝光）
      topicDailyStartCycle(liveSlugs);
      if (out.length) {
        const used = new Set(out);
        topicDailyState.queue = topicDailyState.queue.filter(s => !used.has(s))
          .concat(topicDailyState.queue.filter(s => used.has(s)));
      }
      if (!topicDailyState.queue.length) break;
    }
    const s = topicDailyState.queue[topicDailyState.cursor++];
    if (!out.includes(s)) out.push(s);
  }
  for (const s of out) topicDailyState.counts[s] = (Number(topicDailyState.counts[s]) || 0) + 1;
  topicDailyState.seq += 1;
  topicDailyState.lastAt = new Date().toISOString();
  return out;
}
// 注意：/daily 必须定义在 /:slug 之前，否则会被当成 slug='daily' 吃掉。
app.get('/api/work-topics/daily', (req, res) => {
  const data = topicsData();
  const byId = new Map(publicWorks(req).map(w => [w.id, w]));
  const user = currentUser(req);
  const cands = data.topics.map(t => {
    const all = worksForTopic(t, byId);
    const h = topicHeatOf(t.slug);
    return { t, all, slug: t.slug, no: t.no, heat: h.heat, uv: h.uv, pv: h.pv };
  }).filter(x => x.all.length > 0);
  const day = dateKey();
  // 按曝光次数公平轮转：只按在线专题的编号顺序 + 轮转队列选，不看热度（2026-12-20 站长定）。
  // 每个非爬虫请求 = 首页这次展示会看到的一组 = 1 次曝光，取完后推进轮转并落盘；
  // 爬虫只取下一组看看、不推进也不记曝光（内存状态回滚，同步代码里不会有并发插进来）。
  const slugs = cands.map(x => x.slug);
  let pickedSlugs;
  if (deviceOf(req, false) === 'bot') {
    const snap = {
      queue: topicDailyState.queue.slice(), cursor: topicDailyState.cursor, cycle: topicDailyState.cycle,
      seq: topicDailyState.seq, counts: Object.assign({}, topicDailyState.counts)
    };
    pickedSlugs = topicDailyPick(slugs);
    topicDailyState.queue = snap.queue; topicDailyState.cursor = snap.cursor; topicDailyState.cycle = snap.cycle;
    topicDailyState.seq = snap.seq; topicDailyState.counts = snap.counts;
  } else {
    pickedSlugs = topicDailyPick(slugs);
    topicDailySave();
  }
  const bySlug = new Map(cands.map(x => [x.slug, x]));
  const topics = pickedSlugs.map(s => bySlug.get(s)).filter(Boolean).map(x => {
    // 2026-12-31 站长：合集卡多展示几件作品（3→6），优先挑有 icon（favicon）的作品，
    // 没 icon 的按原顺序补位；前端再按 favicon → 首图兜底，尽量一排全是图标。
    const works = x.all.map(w => {
      const c = discoverCardWork(w, user);
      c.favicon = w.favicon || '';
      return c;
    });
    const shown = works.filter(w => w.favicon).concat(works.filter(w => !w.favicon)).slice(0, 6);
    return { slug: x.t.slug, no: x.t.no, title: x.t.title, subtitle: x.t.subtitle, summary: x.t.summary,
      tags: x.t.tags || [], count: works.length, works: shown,
      heat: x.heat, uv: x.uv, pv: x.pv,
      followers: topicFollowerCount(x.t.slug), following: !!(user && isTopicFollowing(user.id, x.t.slug)) };
  });
  // 每次曝光换一组，不能再让浏览器/代理缓存 60 秒（否则一次曝光被多人共用、轮转卡住）
  res.set('Cache-Control', 'no-store');
  res.json({ ok: true, day, cycle: topicDailyState.cycle, seq: topicDailyState.seq, topics });
});
// 进专题打点（POST { slug }）：每进一次专题页算 1 次；人数按访客键（登录 u: / 本机 dm_vid / 兜底 IP）去重。
// 爬虫不算；同一访客对同一专题每分钟最多记 30 次（连点/脚本刷不出来）。
app.post('/api/work-topics/hit', (req, res) => {
  const slug = String((req.body && req.body.slug) || '').trim();
  if (!slug || !topicsData().topics.some(t => t.slug === slug)) return res.status(404).json({ ok: false });
  if (deviceOf(req, false) === 'bot') return res.json({ ok: true, skipped: true });
  const key = adVisitorKey(req);
  if (!rateLimit('topic-hit:' + key + ':' + slug, 30, 60000)) return res.json({ ok: true, skipped: true });
  const day = dateKey();
  const rec = topicStats.topics[slug] || (topicStats.topics[slug] = { pv: {}, uv: {} });
  if (!rec.pv || typeof rec.pv !== 'object') rec.pv = {};
  if (!rec.uv || typeof rec.uv !== 'object') rec.uv = {};
  rec.pv[day] = (Number(rec.pv[day]) || 0) + 1;
  rec.uv[key] = day;
  pruneTopicStats();
  try { writeJSONAsync('topic-stats.json', topicStats); } catch (e) { /* 统计失败不影响浏览 */ }
  const h = topicHeatOf(slug);
  res.json({ ok: true, heat: h.heat, uv: h.uv, pv: h.pv });
});
// 关注专题（2026-12-20）：关注 = 订阅这个专题的新作品（归类进来时发站内消息）。只认站内已有专题的 slug。
app.post('/api/work-topics/:slug/follow', (req, res) => {
  const me = requireUser(req, res); if (!me) return;
  const slug = String(req.params.slug || '').trim();
  if (!slug || !topicsData().topics.some(t => t.slug === slug)) return res.status(404).json({ error: '这份合集不存在' });
  if (!rateLimit('topicfollow:' + me.id, TOPIC_FOLLOW_RATE, 3600000))
    return res.status(429).json({ error: '关注 / 取关太频繁了，歇一会儿再试' });
  const already = isTopicFollowing(me.id, slug);
  if (!already) {
    if (followingTopicSlugs(me.id).length >= TOPIC_FOLLOW_MAX)
      return res.status(400).json({ error: `最多关注 ${TOPIC_FOLLOW_MAX} 份合集，先取关几个吧` });
    addTopicFollow(me.id, slug);
  }
  res.json({ ok: true, following: true, changed: !already, followers: topicFollowerCount(slug) });
});
app.delete('/api/work-topics/:slug/follow', (req, res) => {
  const me = requireUser(req, res); if (!me) return;
  const slug = String(req.params.slug || '').trim();
  if (!rateLimit('topicunfollow:' + me.id, TOPIC_FOLLOW_RATE, 3600000))
    return res.status(429).json({ error: '关注 / 取关太频繁了，歇一会儿再试' });
  const changed = removeTopicFollow(me.id, slug);
  res.json({ ok: true, following: false, changed, followers: topicFollowerCount(slug) });
});
// 我关注的专题（/following 页用）：正常返回专题信息；已下线的专题也回出来，方便取关。
app.get('/api/me/topic-follows', (req, res) => {
  const me = requireUser(req, res); if (!me) return;
  const bySlug = new Map(topicsData().topics.map(t => [t.slug, t]));
  const items = followingTopicSlugs(me.id).map(slug => {
    const t = bySlug.get(slug);
    const h = topicHeatOf(slug);
    return t
      ? { slug, no: t.no, title: t.title, subtitle: t.subtitle || '', heat: h.heat, followers: topicFollowerCount(slug) }
      : { slug, no: 0, title: slug, subtitle: '', heat: h.heat, followers: topicFollowerCount(slug), gone: true };
  }).sort((a, b) => (Number(a.no) || 0) - (Number(b.no) || 0) || String(a.title).localeCompare(String(b.title), 'zh'));
  res.json({ ok: true, items, max: TOPIC_FOLLOW_MAX });
});
// 单个专题（专题主页）：全部作品卡。其它专题按热度降序给前 6 个。
// 2026-12-22：?sort=hot|new 切专题作品排序，缺省 hot（老链接行为不变）。
app.get('/api/work-topics/:slug', (req, res) => {
  const t = topicWorks(req.params.slug, req, req.query.sort === 'new' ? 'new' : 'hot', {
    page: req.query.page, pageSize: req.query.pageSize, all: req.query.pageSize === 'all'
  });
  if (!t) return res.status(404).json({ ok: false, code: 'not-found' });
  const others = topicsData().topics.filter(x => x.slug !== t.slug)
    .map(x => ({ slug: x.slug, no: x.no, title: x.title, subtitle: x.subtitle, heat: topicHeatOf(x.slug).heat }))
    .sort((a, b) => (b.heat - a.heat) || ((Number(a.no) || 0) - (Number(b.no) || 0)))
    .slice(0, 6);
  res.json({ ok: true, topic: t, others });
});

// 详情页右栏「相关专题」（2026-12-21 站长：AI 点评下边加一块相关专题，每次随机列 3 件作品）。
// 选题：优先作品归属的专题（worksForTopic 合并 topicSlugs 与 topics.json workIds），
// 归属多个专题时每次随机挑一个；作品不在任何专题（或所属专题里只剩它自己）就从全部有作品的专题随机兜底。
// 选品：该专题的可见作品里剔除当前作品后洗牌取 3 件——每次请求都换一组，不落盘、不推进任何轮转状态。
// 只读接口：no-store 防缓存吃掉「每次随机」，爬虫也照常能拿到一份。
app.get('/api/works/:id/related-topic', (req, res) => {
  res.set('Cache-Control', 'no-store');
  const data = topicsData();
  const byId = new Map(publicWorks(req).map(w => [w.id, w]));
  const wkey = String(req.params.id || '');
  const cur = byId.get(wkey) || [...byId.values()].find(x => x.slug === wkey) || null;
  const curId = cur ? cur.id : '';
  const pools = [];
  for (const t of data.topics) {
    const all = worksForTopic(t, byId);
    if (!all.length) continue;
    const rest = curId ? all.filter(x => x.id !== curId) : all;
    if (!rest.length) continue;   // 专题里只够列当前这一件，没有可推荐的别件
    pools.push({ t, all, rest, mine: !!curId && all.some(x => x.id === curId) });
  }
  if (!pools.length) return res.json({ ok: false });
  const mine = pools.filter(p => p.mine);
  const cands = mine.length ? mine : pools;
  const pickInt = n => (n > 0 && typeof crypto.randomInt === 'function')
    ? crypto.randomInt(n) : Math.floor(Math.random() * n);
  const pool = cands[pickInt(cands.length)];
  const list = pool.rest.slice();
  for (let i = list.length - 1; i > 0; i--) {
    const j = pickInt(i + 1);
    [list[i], list[j]] = [list[j], list[i]];
  }
  const user = currentUser(req);
  res.json({
    ok: true,
    topic: {
      slug: pool.t.slug, no: pool.t.no, title: pool.t.title,
      subtitle: pool.t.subtitle || '', summary: pool.t.summary || '', count: pool.all.length
    },
    works: list.slice(0, 3).map(x => discoverCardWork(x, user))
  });
});

// —— 专题分类运维（站长）——
// 查看进度：总数 / 已分 / 未分。
app.get('/api/admin/topics/classify-status', requireAdmin, (req, res) => {
  const live = works.filter(w => w && isVisible(w));
  const done = live.filter(w => Array.isArray(w.topicSlugs) && w.topicSlugs.length);
  res.json({ ok: true, total: live.length, done: done.length, pending: live.length - done.length,
    active: topicClsBusy.size, queued: topicClsWait.length });
});
// 触发全量补跑（幂等：已分过的跳过）。存量作品用它分批跑完。
app.post('/api/admin/topics/classify-all', requireAdmin, (req, res) => {
  const n = scheduleAllTopicCls();
  res.json({ ok: true, queued: n });
});
// 单件重分（改了内容想重新归类时用）：清掉旧标签重新排队。
app.post('/api/admin/topics/classify-one', requireAdmin, (req, res) => {
  const w = works.find(x => x.id === req.body.id);
  if (!w) return res.status(404).json({ ok: false, error: '作品不存在' });
  delete w.topicSlugs;
  scheduleTopicCls(w);
  res.json({ ok: true, id: w.id });
});
// 全量重分（改了分类规则后）：清掉所有旧标签重新排队。
app.post('/api/admin/topics/classify-reset', requireAdmin, (req, res) => {
  let cleared = 0;
  for (const w of works) {
    if (w && Array.isArray(w.topicSlugs) && w.topicSlugs.length) { delete w.topicSlugs; cleared++; }
  }
  const queued = scheduleAllTopicCls();
  res.json({ ok: true, cleared, queued });
});

// 作品列表：搜索 + 筛选 + 分页 + 排序
// 场景选项 + 计数：只回有作品的场景（前端据此渲染下拉/胶囊，空场景不出现）
app.get('/api/scene-meta', (req, res) => {
  const scenes = loadScenes();
  const list = publicWorks(req);
  const keys = list.map(w => effectiveSceneKeysOf(w, scenes));
  res.json(scenes.map(s => ({
    key: s.key, name: s.name, desc: s.desc,
    count: keys.reduce((n, ks) => n + (ks.includes(s.key) ? 1 : 0), 0)
  })).filter(s => s.count > 0));
});

app.get('/api/works', (req, res) => {
  const { q, category, type, sort } = req.query;
  const page = Math.max(1, parseInt(req.query.page) || 1);
  // pageSize=all（兼容旧的 limit=500）→ 返回全部，用于全量统计
  const rawSize = String(req.query.pageSize || req.query.limit || '15');
  // 2026-12-08：首页一批 10 行（6 列 60 条 + 推广位），原上限 48 不够，抬到 72
  const pageSize = rawSize === 'all' ? Number.MAX_SAFE_INTEGER : Math.min(72, Math.max(1, parseInt(rawSize) || 15));

  const user = currentUser(req);
  let list = publicWorks(req);
  // 2026-12-23：按指定 id 批量取卡片（「最近看过」弹窗等），按给定顺序、最多 60 个；
  // 替代前端过去为了映射 20 个本地 id 而拉全站 4.6MB 全量池。
  const idsRaw = String(req.query.ids || '').trim();
  let wantIds = [];
  if (idsRaw) {
    wantIds = [...new Set(idsRaw.split(',').map(s => s.trim()).filter(Boolean))].slice(0, 60);
    const byId = new Map(list.map(w => [w.id, w]));
    list = wantIds.map(id => byId.get(id)).filter(Boolean);
  }
  // 替代品对照不跟筛选走：搜产品名时给的是「同类自制工具」全景，下面各筛选项只管普通结果列表。
  const allVisible = list;
  // 发现页专用口径（2026-11-18）：带 disc=1 时摘掉站长标了「发现页不展示」的件
  // （w.discHide，后台作品列表「操作」里切换）。站内搜索 / 分类页 / 作者页 / 收藏页都不带这个参数，
  // 所以一件作品可以「站内还在、发现页不推」——比整件下架温和，也不动它的浏览与收录记录。
  const isDisc = String(req.query.disc || '') === '1';
  if (isDisc) list = list.filter(w => w.discHide !== true);
  // 2026-12-02：侧栏计数以前只在 /discover 的 SSR 直出里有，SPA 内从别页点进「发现」走的是本接口，
  // 于是平台/分类整列挂「—」直到用户点筛选补全池子（补全要 1.36MB，不能为几个数字去拉）。
  // 这里按 discoverBoot 同一份已过滤列表数好一并下发；带其它筛选的请求不下发，免得搜索结果把侧栏计数改小。
  const discCountsList = isDisc && !q && !category && !type && !req.query.os && !req.query.range
    && !req.query.payment && !req.query.scene && req.query.fav !== '1' && req.query.liked !== '1'
    ? list : null;
  if (category && category !== '全部') list = list.filter(w => catsOf(w).includes(category));
  if (type && type !== '全部') list = list.filter(w => typesOf(w).includes(type));
  // 是否开源筛选：open → 标注开源；closed → 非开源（含未标注的老作品）
  if (req.query.os === 'open') list = list.filter(w => w.openSource === true);
  else if (req.query.os === 'closed') list = list.filter(w => w.openSource !== true);
  // 发布时间筛选：3d / 7d / 30d（不传或其它值＝全部时间）
  const RANGE_DAYS = { '3d': 3, '7d': 7, '30d': 30 };
  const rangeDays = RANGE_DAYS[String(req.query.range || '')];
  if (rangeDays) {
    const since = Date.now() - rangeDays * 86400000;
    list = list.filter(w => new Date(w.createdAt).getTime() >= since);
  }
  // 付费情况筛选：free / freemium / paid（与前端 PAYMENT_PARAM 一致）。
  // 三档互斥，每件作品只落一档（数据里 freemium/freeuse 的 paid 也是 true，要从 paid 档剔除）：
  // free = 未标付费（paid!==true；灯火解锁 lamp 的 paid 也是 false，算免费，作品本身不标价）；
  // freemium = 免费能用但有付费功能（部分免费 freemium + 免费能用 freeuse）；
  // paid = 真要付钱才用（paid===true 且不是上面两类，含形式不定 / 会员 / 单篇 / 订阅 / 买断 / 试用）。
  const paymentKey = String(req.query.payment || '');
  if (paymentKey === 'free') list = list.filter(w => w.paid !== true);
  else if (paymentKey === 'freemium') list = list.filter(w => w.paidModel === 'freemium' || w.paidModel === 'freeuse');
  else if (paymentKey === 'paid') list = list.filter(w => w.paid === true && w.paidModel !== 'freemium' && w.paidModel !== 'freeuse');
  // 场景筛选：scene=work / study / life / create / relax / family。
  // 不认识的值当作「不筛」而不是「筛出空」——老链接、写错参数的收藏夹不该给一张白页。
  const sceneKey = String(req.query.scene || '');
  if (sceneKey && sceneKey !== '全部') {
    const scenes = loadScenes();
    if (scenes.some(s => s.key === sceneKey)) {
      list = list.filter(w => effectiveSceneKeysOf(w, scenes).includes(sceneKey));
    }
  }
  // 只看我收藏的（需登录，未登录返回空列表）
  if (req.query.fav === '1') {
    const favIds = new Set(user && Array.isArray(user.favs) ? user.favs : []);
    list = list.filter(w => favIds.has(w.id));
  }
  // 只看我点赞的（需登录，未登录返回空列表）。
  // 点赞身份在 like-dedup（'u:用户id' → 1=已赞 / 0=赞过又取消），like-log 只留当前赞、带时间戳；
  // likeTimeOrder 记录每件的点赞时间，列表排完序后再按它倒序重排（见下方）
  let likeTimeOrder = null;
  if (req.query.liked === '1') {
    likeTimeOrder = {};
    if (user) {
      const uid = 'u:' + user.id;
      for (const [wid, seen] of Object.entries(likeDedup)) {
        if (seen && seen[uid] === 1) likeTimeOrder[wid] = 0;
      }
      for (const e of likeLog) {
        if (e && e.vid === uid && likeTimeOrder[e.workId] !== undefined) {
          likeTimeOrder[e.workId] = Math.max(likeTimeOrder[e.workId], e.t || 0);
        }
      }
      list = list.filter(w => likeTimeOrder[w.id] !== undefined);
    } else {
      list = [];
    }
  }
  // 搜索：命中留、不命中丢，同时算好相关度（排序用）和「你是不是想搜」的候选。
  // 打分细节见 search-rank.js：拼音（jz / jizhang）+ 匹配质量（完全/前缀/中间）+ 长度惩罚，
  // 外加错字容错（记帐→记账、jizhangg→jizhang）—— 容错只在「这个词全站 0 命中」时才启用，
  // 所以有结果的查询排序跟改造前完全一致。
  let ranked = null, suggest = null, expanded = false, loose = false;
  if (q) {
    // expand 只在零结果时由 search-rank 内部启用，不改有结果查询的排序（见该层注释）。
    const r = SEARCH.rank(list, q, { expand: SEARCH_EXPAND });
    ranked = r.rows;
    suggest = r.suggest;
    expanded = !!r.expanded;
    // 2026-12-25：loose=true 表示结果里掺了「长词切 2 字片段」的补充项（字面假命中），
    // 前端据此让「找找」也翻一遍，而不是把 10+ 件片段兜底当成完整答案。
    loose = !!r.loose;
  }

  if (ranked) {
    // 相关度优先 → 置顶 → 热一点的在前面 → 新的在前。
    // 同分的情况现在很少（匹配质量和长度惩罚已经把它们拉开了），但热榜词这种
    // 「一堆作品都命中同一个标签」的场景仍会并列；并列时用点赞/收藏做一个
    // 极轻的兜底，别让「谁早发谁在前」决定搜索结果（这是改造前被吐槽的点）。
    ranked.sort((a, b) => b.s - a.s
      || (b.w.pinned ? 1 : 0) - (a.w.pinned ? 1 : 0)
      || heatTieBreak(b.w) - heatTieBreak(a.w)
      || new Date(b.w.createdAt) - new Date(a.w.createdAt));
    list = ranked.map(r => r.w);
  } else if (sort === 'hot') {
    list.sort((a, b) => score(b) - score(a));
  } else {
    // 「最新发布」只认 createdAt（2026-11-24 站长拍板改回）：编辑/换图/上下架都不再改变名次。
    // 此前按 updatedAt 排，本意是让老作品更新后也能露面，但改个错别字就能顶到首屏，
    // 与「最新发布」的文案不符，也成了反复刷曝光的口子。老作品的更新动态仍可在
    // /following、详情页更新日志和后台「最近更新」排序里看到，不再占用首页最新位。
    list.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
    // 置顶优先（最新列表里；搜索结果已经按相关度排好，不再重排）
    list.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0));
    // sort=mobile 也走「最新」打底；对应平台的加权分区放在 blockShift 之后（见下方），
    // 这样组内顺序仍是「最新 + 屏蔽降权」，分区只是最后在两组之间划一条线。
  }

  // 我的点赞：最后按点赞时间倒序（覆盖上面的默认排序；置顶作品不该插队「我最近赞的」）。
  // 老赞（2026-11-07 前 like-log 上线前点的）没有时间戳，稳定排在有时间的后面
  if (likeTimeOrder) list.sort((a, b) => (likeTimeOrder[b.id] || 0) - (likeTimeOrder[a.id] || 0));

  // 2026-12-23：order=fav 按账号收藏顺序（user.favs 倒序＝最近收藏在前）排，
  // 与前端 state.favs 的展示顺序同源；收藏列表/预览可直接服务端分页，不再拉全量。
  if (req.query.fav === '1' && String(req.query.order || '') === 'fav' && user && Array.isArray(user.favs)) {
    const favOrder = new Map(user.favs.map((id, i) => [id, i]));
    list.sort((a, b) => (favOrder.has(a.id) ? favOrder.get(a.id) : 1e9) - (favOrder.has(b.id) ? favOrder.get(b.id) : 1e9));
  }
  // ids 批量查询保持调用方给定的顺序（如「最近看过」的浏览时间倒序）
  if (idsRaw) {
    const idOrder = new Map(wantIds.map((id, i) => [id, i]));
    list.sort((a, b) => (idOrder.has(a.id) ? idOrder.get(a.id) : 1e9) - (idOrder.has(b.id) ? idOrder.get(b.id) : 1e9));
  }

  // 首页「最新」的屏蔽降权：只在「无任何筛选的全量最新列表」生效。
  // 搜索（按相关度）、分类/形态/时间/开源筛选、我的收藏、作者主页（走 /api/authors）一律不受影响——
  // 尤其不能波及作者主页，那是把作品在作者自己家门口往后排，解释不通。
  const blockEligible = !ranked && sort !== 'hot' && !req.query.os && !rangeDays
    && req.query.fav !== '1' && req.query.liked !== '1' && (!category || category === '全部') && (!type || type === '全部')
    && (!req.query.scene || req.query.scene === '全部');
  if (blockEligible) list = applyBlockShift(list, blockShiftMap(list.map(w => w.id)));

  // 手机优先（2026-12-21 站长）：sort=mobile 把访客本机对应平台的 App 提到前面。
  // · 设备由前端判后用 mobileOS 参数送来（服务端拿不到触屏点数，纯 UA 会把
  //   iPadOS 桌面模式 / Mac 误判）：ios→iOS、android→Android。
  // · 2026-12-22 站长：「电脑访客是系统优先」——PC 访客不再把 iOS / Android 手机 App 顶前面，
  //   改按本机系统优先：windows→Windows、macos→macOS、linux→Linux；未识别 / 老前端送 pc →
  //   桌面三端（Windows / macOS / Linux）都算命中。
  // · 手机端沿用 12-21 口径：命中平台的一组在前、其余原样跟在后面（仍是「最新 + 置顶 + 屏蔽降权」），
  //   组内按天确定性洗牌（iOS 与 Android 各自 salt、同一天同一副牌、翻页不重复）。
  // · 电脑端（2026-12-22 站长纠偏）：系统优先 ≠ 整屏只推 Windows / macOS，也不能挤掉 Web / App / 小程序。
  //   改成「轻混排」：原顺序照常走，每 SYSTEM_OS_SLOT_EVERY 张最多插 1 张命中本机系统的作品
  //   （约 2 成上下，同随机加权 ×2 的量级），命中组用完了就全是原顺序；桌面作品永远不整组置顶。
  // · 搜索（ranked/q）不参与：搜索按相关度排，不能被平台分区打乱；只认纯 sort=mobile 的无筛选流。
  // · 只作用于列表数据，不改返回结构；主站 /api/works 不传 sort=mobile 时行为与从前逐字节一致。
  if (sort === 'mobile' && !ranked && !q) {
    const want = String(req.query.mobileOS || '');
    const hitOS = osPriorityTypesOf(want);
    if (hitOS) {
      const hit = [], rest = [];
      for (const w of list) (hitOS.some(os => typesOf(w).includes(os)) ? hit : rest).push(w);
      // 按天确定性洗牌：mulberry32(日期 ^ 端 salt)；Fisher-Yates，纯函数不改原数组。
      const d = new Date();
      const daySeed = d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
      const rng = mulberry32((daySeed ^ strSeed32(want || 'pc')) >>> 0);
      for (let i = hit.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        const t = hit[i]; hit[i] = hit[j]; hit[j] = t;
      }
      if (want === 'ios' || want === 'android') {
        list = hit.concat(rest);
      } else if (hit.length) {
        const merged = [];
        let hi = 0, ri = 0;
        while (ri < rest.length || hi < hit.length) {
          if (ri < rest.length) {
            merged.push(rest[ri++]);
            if (merged.length % SYSTEM_OS_SLOT_EVERY === SYSTEM_OS_SLOT_EVERY - 1 && hi < hit.length) merged.push(hit[hi++]);
          } else {
            merged.push(hit[hi++]);
          }
        }
        list = merged;
      }
    }
  }

  const total = list.length;
  // 记一次搜索（只在第一页记：翻页、重试、预取都不算新的搜索意图）
  if (q && page === 1) logSearch(req, q, total);
  // brief=1：卡片/列表/统计场景瘦身（去掉详情正文与截图数组等重字段），口径与排序不变
  const brief = req.query.brief === '1';
  const items = list.slice((page - 1) * pageSize, page * pageSize)
    .map(w => brief ? workBrief(publicWork(w, user)) : publicWork(w, user));
  // suggest：「你是不是想搜」。
  //   ① 纯字母查询、全靠拼音才命中（jz → 记账）—— 要求这批结果里没有一条靠原文命中，
  //      否则搜 ai 命中「AI 写作助手」也会弹提示，纯噪音；
  //   ② 中文查询靠同音白字才命中（记帐 → 记账）—— 这种情况一定意味着该词严格匹配 0 结果。
  // 前端在列表标题旁边显示，点一下换成提示里的词重搜。
  res.json({
    items, total, page, pageSize, hasMore: page * pageSize < total, suggest,
    // expanded=true 表示原文零命中、是按概念词近似找到的，前端据此提示「按同类词为你找到」。
    expanded,
    // loose=true：结果含长词切片兜底补充项（见 search-rank.js 第 5 层），字面不算严格命中。
    loose,
    // 替代品对照（2026-12-08）：只在查询命中映射表里的产品名时下发，普通搜索一个字节不变。
    alt: altViewOf(altMatchOf(q), allVisible, user),
    ...(discCountsList ? { zoneCounts: discZoneCountsOf(discCountsList), catCounts: discCatCountsOf(discCountsList) } : {})
  });
});

// 本周精选：按「近 14 天综合分」取分数榜前 N 件（2026-11-15 站长定口径；2026-11-17 扩站长自定）
//   分数 = 窗口获赞×2 ＋ 收藏×3 ＋ 评论×3 ＋ 跳转人数×0.1 ＋ 窗口访客×1（超 40 人部分按 0.4 折算）＋ 回访加分，
//   （2026-12-04 送灯火下线，灯火人数×10 一项从计分里同步摘掉）
//   与「本周热榜」共用同一套权重（weekHotScore），全站只有这一套算法。
//   2026-11-27 站长定窗口 7 → 14 天：7 天数据太少，作品随便被点几个赞就被顶上来；
//   从此精选和热榜窗口解耦（weekAgg 按天数各存一份缓存），热榜仍是 7 天。
//   2026-11-18 起站长保留两项干预（后台「本周精选」tab，仅站长可写）：
//     · 增补：把任意在架作品塞进精选，占一个名额、顶掉当前分数最低的一件（靠后顺位剔除）；
//     · 移出：把某件作品从精选里拿掉，由分数榜后一位顺位递补（进位）。
//     榜单总数恒定 = N，增删不改总数。
//   入选仍不做分数以外的调解：不按作者去重、不设「窗口分 > 0」门槛。
//   并列时依次比窗口访客 → 累计浏览 → id，任何时刻只有一种排法。
//   展示顺序（2026-11-16 站长改口径）：入选严格按分数，但顺序每天用日期当种子重洗一次、
//   当天内固定 —— 分数榜长期不变会让前排作品一直吃点击，新作品没露头机会；
//   卡片左上角的序号是「当天排位」，不再是分数名次；增补件同样参与洗牌、不排前面。
//   卡片上的数据是累计口径（pvAll/uvAll），窗口分只用于排名，不对外展示
const FEATURED_TOP_DEFAULT = 25;      // 精选个数（固定 25，后台可调 4~60，存 data/featured.json）
const FEATURED_TOP_MIN = 4, FEATURED_TOP_MAX = 60;
const FEATURED_DAYS = 14;            // 精选打分窗口（2026-11-27 站长定 7 → 14）；热榜窗口独立在 WEEKHOT_DAYS

// 站长自定配置（2026-11-17）：data/featured.json
//   { top, add:[作品ID…], remove:[作品ID…], tagText, tagColor, tags:{ 作品ID: {text, color} } }
// tags 是「每件作品一个标签」（2026-11-17 晚改）：按作品 ID 存，选中哪件就显示哪件的标签，
//   算法入选的也能单独打标签（打了就压掉自动角标「人气最高/收藏飙升…」）。
// tagText/tagColor 降级成「默认标签」：只给「没单独设标签的站长增补件」兜底（≤8 字，留空默认「站长精选」），
//   没打独立标签的算法件照旧按数据自动变角标。优先级：独立标签 > 增补默认标签 > 自动角标。
// tagColor（含每件的 color）从 FEAT_TAG_COLORS 里选 key；紫罗兰是默认——七种自动角标里没这种颜色，一眼能认出是站长推的
const FEAT_TAG_COLORS = {
  violet: { name: '紫罗兰（推荐，跟自动角标都不同色）', color: '#7048e8', bg: '#f1ecfe', border: '#ddd6fe' },
  blue:   { name: '青蓝',       color: '#2f7fd0', bg: '#eef7ff', border: '#d3e8ff' },
  purple: { name: '靛紫',       color: '#5b5bd6', bg: '#eeedff', border: '#ddd9ff' },
  coral:  { name: '珊瑚红',     color: '#d6455b', bg: '#fff0f2', border: '#ffd9e0' },
  amber:  { name: '琥珀橙',     color: '#c9740a', bg: '#fff6e5', border: '#ffe3b3' },
  teal:   { name: '青碧',       color: '#0e7c86', bg: '#edfafb', border: '#c9eef2' },
  green:  { name: '松绿',       color: '#2f9e6a', bg: '#eefaf3', border: '#cfefdd' }
};
const FEAT_TAG_DEFAULT_TEXT = '站长精选';
const featuredCfg = (() => {
  const raw = readJSON('featured.json', null);
  const c = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const top = Math.round(Number(c.top));
  c.top = Number.isFinite(top) ? Math.min(FEATURED_TOP_MAX, Math.max(FEATURED_TOP_MIN, top)) : FEATURED_TOP_DEFAULT;
  // 名单只收合法 ID、去重、封顶 100：手滑粘一大段不至于把配置撑爆
  const idList = v => Array.isArray(v)
    ? [...new Set(v.map(x => String(x || '').trim()).filter(x => /^[A-Za-z0-9_-]{4,32}$/.test(x)))].slice(0, 100)
    : [];
  c.add = idList(c.add);
  c.remove = idList(c.remove);
  // 兼容 11-17 上午那版 badgeText/badgeColor 字段名（当时误做成全卡统一角标），读进来当同一个东西
  c.tagText = typeof c.tagText === 'string' ? c.tagText.trim().slice(0, 8)
    : (typeof c.badgeText === 'string' ? c.badgeText.trim().slice(0, 8) : '');
  const colorKey = c.tagColor || c.badgeColor;
  c.tagColor = FEAT_TAG_COLORS[colorKey] ? colorKey : 'violet';
  // 每件作品的独立标签：{ 作品ID: { text, color } }。ID 不合法的直接丢，文字为空的不存（等于「没单独设」），
  // 颜色不认识回落紫罗兰；上限 200 件——精选池最多 60 件，200 是给「增补过又撤掉」的残留留余量
  const srcTags = (c.tags && typeof c.tags === 'object' && !Array.isArray(c.tags)) ? c.tags : {};
  const tags = {};
  for (const [k, v] of Object.entries(srcTags)) {
    const id = String(k || '').trim();
    if (!/^[A-Za-z0-9_-]{4,32}$/.test(id)) continue;
    const t = (v && typeof v === 'object') ? v : {};
    const text = typeof t.text === 'string' ? t.text.trim().slice(0, 8) : '';
    if (!text) continue;
    tags[id] = { text, color: FEAT_TAG_COLORS[t.color] ? t.color : 'violet' };
    if (Object.keys(tags).length >= 200) break;
  }
  c.tags = tags;
  // 首屏叠层轮播的换卡间隔（2026-11-27）：站长要能在后台调，别每次都改代码发版。
  // 沿用 featured.json 这份「首页配置」存，默认 20 秒，5~120 秒之间才收；前端从 #dm-boot 取。
  const cycle = Number(c.heroCycleSec);
  c.heroCycleSec = Number.isFinite(cycle) && cycle >= 5 && cycle <= 120 ? Math.round(cycle) : 20;
  return c;
})();
function saveFeaturedCfgNow() {
  try { writeJSON('featured.json', featuredCfg); } catch (e) { /* 配置写盘失败不阻断主流程 */ }
}
// 站长增补标签的内联样式：text 留空回落「站长精选」，颜色跟 tagColor 走
function featuredTagCss() {
  const c = FEAT_TAG_COLORS[featuredCfg.tagColor] || FEAT_TAG_COLORS.violet;
  return { text: featuredCfg.tagText || FEAT_TAG_DEFAULT_TEXT, color: c.color, bg: c.bg, border: c.border };
}
// 单件作品的独立标签（2026-11-17 晚）：有就返回同一套内联样式，没有返回 null
// —— null 时下游自己回落：增补件用 featuredTagCss()，算法件用自动角标
function featuredTagOf(id) {
  const t = featuredCfg.tags && featuredCfg.tags[id];
  if (!t || !t.text) return null;
  const c = FEAT_TAG_COLORS[t.color] || FEAT_TAG_COLORS.violet;
  return { text: t.text, color: c.color, bg: c.bg, border: c.border };
}

// 固定种子伪随机（mulberry32）：同一种子产生的序列稳定，「继续随机」的发牌顺序靠它复现
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 精选候选：所有公开作品按近 14 天综合分降序（完整榜单，供精选出榜与后台看板取用）。
//   API 与 SEO 首屏预载共用这一份，免得两处各算一遍、预载的图和真展示的图对不上。
//   排名本体按 15s 缓存：500 件作品时一次全量算要 0.1~0.3s，而首页 HTML 的预载
//   和 /api/featured 都会调它，页面渲染再来一遍不值得。本周精选本来就是窗口榜口径，
//   15 秒的时差看不出来；屏蔽过滤按人做，不进缓存。
let featuredCache = { at: 0, rows: null, en: false };
function featuredRankAll(agg) {
  const en = isEnNow();
  if (featuredCache.rows && featuredCache.en === en && Date.now() - featuredCache.at < 15000) return featuredCache.rows;
  const rows = works.filter(w => isVisible(w) && !listExcluded(w.id))
    .map(w => {
      const p = weekHotParts(w, agg);
      const vr = workVisits[w.id] || {};
      return {
        w, uv7: p.uv, pv7: p.pv, parts: p,
        score: p.score,   // 窗口获赞×2 + 收藏×3 + 评论×3 + 跳转×0.1 + 窗口访客×1（超 40 人按 0.4 折算）+ 回访加分（2026-12-04 起灯火不计分）
        pvAll: vr.pv || 0,
        uvAll: Object.keys(vr.uv || {}).length
      };
    })
    // 顺序即排名：分数高的在前；同分看窗口访客，再同看累计浏览，最后按 id 定死，
    // 保证同一份数据任何时刻只有一种排法（不再靠洗牌制造变化）
    .sort((a, b) =>
      b.score - a.score || b.uv7 - a.uv7 || b.pvAll - a.pvAll || String(a.w.id).localeCompare(String(b.w.id)));
  featuredCache = { at: Date.now(), rows, en };
  return rows;
}
// 按人剔掉他自己屏蔽过的作品（匿名访客传 null 即可）。屏蔽是「我的列表」口径，
// 不该进全站缓存，所以单独一层。
function featuredRankFiltered(agg, user, rows) {
  const set = blockedIds(user), authors = blockedAuthorSet(user);
  if (!set.size && !authors.size) return rows;
  return rows.filter(r => !set.has(r.w.id) && !authors.has(r.w.author));
}
function featuredRank(agg, user) {
  return featuredRankFiltered(agg, user, featuredRankAll(agg));
}

// 展示位每天轮换（2026-11-16 站长改口径；2026-12-07 定名「展示位」）：精选是曝光分摊，不是成绩单，
// 固定名次由日榜 / 新作7日榜承担。入选仍严格按分数取前 N（默认 25），但队列顺序
// 用「今天的日期」当种子重洗一次、当天内固定 —— 刷新不跳、API/首屏直出/preload
// 三处口径一致；跨天自动换一副牌，前排作品不会整周蹲在头部吃点击，新作品也有露头位。
// 种子取本地日期的 YYYYMMDD，纯确定性：任何时候重算，当天的顺序都一样。
function featuredDayOrder(list) {
  const d = new Date();
  const rng = mulberry32(d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate());
  const arr = list.slice();
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
  }
  return arr;
}
// 精选出榜池（2026-11-18 口径）：分数前 N（N=25）＋ 站长增补，总数恒为 N。
//   · 增补占名额：加进一件，分数榜末位就被顶掉（从排名靠后的几个剔除）；
//   · 移出件先滤掉，再由分数榜后一位顺位递补（进位）；总数不因增删而变；
//   · 增补件已下架/已在移出名单的自动失效（记录保留，重新上架即恢复）；
//   · 行结构与 featuredRankAll 完全一致（w/uv7/pv7/parts/score/pvAll/uvAll），下游不用分叉。
//   增补件也照算窗口分（weekHotParts），只是以「强制入选」的方式占位，不跟算法件抢排序。
function featuredPoolRows(agg) {
  const rm = new Set(featuredCfg.remove);
  // 2026-12-14 英文面：先过滤再取前 N，英文站才能选出「英文作品里的前 N」；
  // 如果等 featuredDayList 再筛，中文作品占满前 N 时英文精选会整栏空掉。
  const ranked = featuredRankAll(agg).filter(r => !rm.has(r.w.id) && (!isEnNow() || isEnWork(r.w)));
  const N = featuredCfg.top;
  // 算法名次（2026-11-19 站长要求）：把增补件也按分数排进队里，算出「不增补的话它排第几」，
  // 名次在算法位以内就说明分数本来也够入选 —— 只在后台做标记，不影响出榜结果。
  // 名次按「非增补作品数 + 1」计：增补件之间不互相挤名次，跟算法件的口径一致。
  const addCfgIds = new Set(featuredCfg.add);
  const rankNoAdd = new Map();
  let nonAddSeen = 0;
  for (const r of ranked) {
    if (addCfgIds.has(r.w.id)) rankNoAdd.set(r.w.id, nonAddSeen + 1);
    else rankNoAdd.set(r.w.id, ++nonAddSeen);
  }
  const adds = [];
  const addIds = new Set();
  for (const id of featuredCfg.add) {
    if (addIds.has(id) || rm.has(id) || adds.length >= N) continue;
    const w = works.find(x => x && x.id === id);
    if (!w || !isVisible(w) || listExcluded(w.id) || (isEnNow() && !isEnWork(w))) continue;
    const p = weekHotParts(w, agg);
    const vr = workVisits[w.id] || {};
    addIds.add(id);
    adds.push({
      w, uv7: p.uv, pv7: p.pv, parts: p, score: p.score,
      pvAll: vr.pv || 0, uvAll: Object.keys(vr.uv || {}).length, manual: true,
      algoRank: rankNoAdd.get(id) || 0
    });
  }
  // 算法件只补剩下的名额：增补占几位就少收几位末位作品，榜单总数锁死在 N。
  const need = Math.max(0, N - adds.length);
  const algo = ranked.filter(r => !addIds.has(r.w.id)).slice(0, need)
    .map(r => Object.assign({}, r, { algoRank: rankNoAdd.get(r.w.id) || 0 }));
  // 「分数也够」的判定：假设这件不增补，增补位就空出一个、算法位多一个（N-(k-1)），
  // 它的算法名次掉在这以内 —— 就是说这件其实靠分数也进得来，增补只是提前给它占了个位。
  const algoSlotsIfUnadded = Math.max(0, N - Math.max(0, adds.length - 1));
  for (const r of adds) r.algoOk = r.algoRank > 0 && r.algoRank <= algoSlotsIfUnadded;
  return algo.concat(adds);
}
// 精选的完整出榜口径：出榜池 + 按人过滤 + 当日洗牌。所有消费点（/api/featured、
// 首屏直出 featuredBootRows、<head> preload 图）都走这一层，不许各自 slice。
function featuredDayList(agg, user) {
  const all = featuredDayOrder(featuredRankFiltered(agg, user, featuredPoolRows(agg)));
  // 2026-12-14 英文面：这里再兜一道（行对象是 {w, ...}，必须按 r.w 判英文，不能直接对行调 enList）；
  // 主过滤在 featuredPoolRows 取前 N 之前，这里只防「按人过滤」后混回非英文件。
  const rows = isEnNow() ? all.filter(r => isEnWork(r.w)) : all;
  // 2026-11-30：只给「本来会显示最近新上」的那几件预约 AI 四字标签。
  // 站长已单独打标签的前端根本不显示自动角标，不烧这个额度；生成走后台队列，不拖慢出榜。
  for (const r of rows) {
    if (featuredTagOf(r.w.id)) continue;
    if (featuredFreshOf(r, agg, featuredTopWhy(r))) scheduleFeatAi(r.w);
  }
  return rows;
}

// ---------- 首页「随便逛逛」榜单角标（2026-12-17 站长定）----------
// 站长：随便逛逛的卡片也要挂「xx榜第几」。口径与 /api/rank?by=hot 一致（公开、非涉币）；
// 各榜只收前 N 名：高光榜/总榜前 50、近30日榜/30日飙升前 20、近7日榜/7日飙升前 10、日榜前 5。
// 一件作品同时在多个榜上只出一枚，优先级：高光榜 > 总榜 > 近30日榜 > 30日飙升 > 近7日榜 > 7日飙升 > 日榜。
// 整张映射表缓存 60 秒：算一遍要排七个榜（高光榜走 peakWindowCached），不能每张卡都重算。
const WANDER_RANK_CUTOFF = { peak: 50, all: 50, month: 20, monthhot: 20, week: 10, weekhot: 10, day: 5 };
let wanderRankCache = { at: 0, map: null };
function wanderRankMapBuild() {
  const map = new Map();
  const base = works.filter(w => w && isVisible(w) && !listExcluded(w.id) && !w.crypto);
  // 按优先级顺序取，先占位者胜（同一件作品不覆盖）
  const take = (kind, sorted) => {
    const cap = WANDER_RANK_CUTOFF[kind];
    for (let i = 0; i < sorted.length && i < cap; i++) {
      const w = sorted[i];
      if (w && w.id && !map.has(w.id)) map.set(w.id, { kind, n: i + 1 });
    }
  };
  const byNew = (a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
  // 1) 高光榜（优先级最高）：最佳 7 天窗口综合分，与 /api/rank?period=peak&by=hot 同排序
  const peakRows = base.map(w => ({ w, win: peakWindowCached(w, 'hot') })).filter(x => x.win)
    .sort((a, b) => peakCmpBy(b.win, a.win, 'hot') || byNew(a.w, b.w));
  take('peak', peakRows.map(x => x.w));
  // 2) 总榜：综合分 × 新作加成 × 更新加成
  const allSorted = base.slice().sort((a, b) =>
    (score(b) * newBoostFactor(b) * updateBoostFactor(b)) - (score(a) * newBoostFactor(a) * updateBoostFactor(a))
    || byNew(a, b));
  take('all', allSorted);
  // 3) 近30日榜：只收近 30 天上架的作品，按日均分
  const now = Date.now();
  const monthSorted = base.filter(w => new Date(w.createdAt || 0).getTime() >= now - 30 * 86400000)
    .sort((a, b) => monthDailyOf(b) - monthDailyOf(a) || byNew(a, b));
  take('month', monthSorted);
  // 4) 30日飙升：近 30 天窗口内有动静的作品，按窗口新增分（与 /api/rank?period=monthhot 同口径）
  const agg30 = weekAgg(30);
  const sc30 = new Map();
  const hot30 = w => { if (!sc30.has(w.id)) sc30.set(w.id, weekHotScore(w, agg30)); return sc30.get(w.id); };
  take('monthhot', base.filter(w => weekHotActive(w, agg30))
    .sort((a, b) => hot30(b) - hot30(a) || byNew(a, b)));
  // 5) 近7日榜：只收近 7 天上架的作品，按日均分
  const weekSorted = base.filter(w => new Date(w.createdAt || 0).getTime() >= now - 7 * 86400000)
    .sort((a, b) => weekDailyOf(b) - weekDailyOf(a) || byNew(a, b));
  take('week', weekSorted);
  // 6) 7日飙升：近 7 天窗口内有动静的作品
  const agg7 = weekAgg(WEEKHOT_DAYS);
  const sc7 = new Map();
  const hot7 = w => { if (!sc7.has(w.id)) sc7.set(w.id, weekHotScore(w, agg7)); return sc7.get(w.id); };
  take('weekhot', base.filter(w => weekHotActive(w, agg7))
    .sort((a, b) => hot7(b) - hot7(a) || byNew(a, b)));
  // 7) 日榜：当天有新增数据的作品（dailyRankRows 内部已按公开/非涉币/排除名名单过完）
  take('day', dailyRankRows(bjDay(), 'hot').map(r => r.w));
  return map;
}
function wanderRankMap() {
  if (wanderRankCache.map && Date.now() - wanderRankCache.at < 60000) return wanderRankCache.map;
  try {
    const map = wanderRankMapBuild();
    wanderRankCache = { at: Date.now(), map };
    return map;
  } catch (e) {
    // 算失败别把逛逛接口带崩：沿用上一份（可能为空），只记日志
    console.error('随便逛逛榜单角标计算失败：' + e.message);
    return wanderRankCache.map || new Map();
  }
}

// 2026-12-16 晚取卡只下发卡片字段：publicWork 一份 96 个字段（prompt 全文 intro、英文简介、
// 五件套、图片集、小程序码/链接…）约 3.4KB，桌面 60 张卡 270KB；逛页面一张卡只用得到下面这些，
// 点开详情是按 id 另取 /api/works/:id。白名单从 publicWork 结果里挑（英文面 enDisplayOf 已套好）。
const DISCOVER_CARD_FIELDS = [
  'id', 'title', 'titleName', 'titleTag', 'cardDesc', 'introText', 'titleEn', 'summaryEn', 'introEn',
  'slug', 'author', 'authorId', 'authorName', 'anonymous', 'authorTags', 'authorCert', 'certProduct',
  'category', 'categories', 'type', 'types', 'keywords',
  'createdAt', 'updatedAt', 'lastActivity', 'repo', 'updateLog',
  'thumb', 'image', 'openSource', 'overseas', 'crypto', 'paid', 'paidModel', 'lampPrice', 'limitedReward',
  'stage', 'progress', 'eta', 'watchCount', 'pinned',
  'likes', 'favs', 'liked', 'faved', 'views', 'commentCount', 'weekUv', 'weekUvPrev', 'owned', 'hidden'
];
function discoverCardWork(w, user) {
  const p = publicWork(w, user);
  const out = {};
  for (const k of DISCOVER_CARD_FIELDS) { if (p[k] !== undefined) out[k] = p[k]; }
  // 2026-12-17：榜单名次角标（一枚，按 wanderRankMap 的优先级挑好），前端拼「高光榜第N」等
  const rb = wanderRankMap().get(w.id);
  if (rb) { out.rankKind = rb.kind; out.rankNo = rb.n; }
  return out;
}

// 极简版·随便看看第一格自荐卡（2026-12-21 站长）：按设备形态精准下发一条 lite-first 在投广告。
// · 只从「极简版·随便看看第一格」的在投单里取（activeAds 已过额度/到期/目标作品可见三道闸）；
// · 作品形态按访问设备匹配：ios→优先 iOS 作品、android→优先安卓作品、pc/未送→两端都算，
//   与 /api/works?sort=mobile 的 mobileOS 口径一致（设备由前端 deviceKind() 判定后送来）；
//   没有匹配形态的在投单时回退展示其它形态的 lite-first 在投单（2026-12-22，见下方说明）；
// · 一次一条、多条在投随机挑一条（onePerView 口径，浏览期间前端不切换）；
// · 走 publicAd 下发作品快照，前端按原生作品卡渲染、挂 data-ad 供曝光计费；
// · 与逛逛发牌池完全独立：不进 list、不计 total/unseen、不写 delivered，只是第一格多一张卡。
function liteFirstPromoFor(req) {
  const want = String(req.query.mobileOS || '');
  let hitOS = null;
  // 2026-12-22 站长：小程序也能投 lite-first（保存图片扫码很方便）——小程序两端通用，iOS / 安卓访客都算命中；
  // windows / macos / pc 等电脑访客走 else：两端 App + 小程序都算命中。
  if (want === 'ios') hitOS = ['iOS', '小程序'];
  else if (want === 'android') hitOS = ['Android', '小程序'];
  else hitOS = ['iOS', 'Android', '小程序'];   // pc / 未送：两端 + 小程序都算
  try {
    const pool = activeAds().filter(a =>
      a.slot === 'lite-first' && !adViewCapReached(a, req) && a.workId
      && (!adGeoOf(a) || geoAudienceMatch(adGeoOf(a), req._visitorArea))   // 定点投放：只给匹配地区的访客
    ).map(a => ({ ad: a, w: works.find(x => x.id === a.workId) }))
      .filter(x => x.w);
    if (!pool.length) return null;
    // 2026-12-22 兜底：后台代投可以给小程序等其它形态下 lite-first 单（销售侧 allowedTypes
    // 仍只收 iOS/Android），但下发侧若严格滤掉非 App 形态，就会出现「推广页显示有人在投、
    // 极简版随便看看第一格却永远空着」。优先按设备精准推 App，没有匹配形态单时回退展示其余
    // 在投单；有 App 单时仍按 iPhone→iOS / 安卓→Android 精准匹配，不动计费与销售口径。
    const matched = pool.filter(x => hitOS.some(os => typesOf(x.w).includes(os)));
    const candidates = matched.length ? matched : pool;
    // 自荐卡一次一条，多条在投随机挑一条（与首页第一格同口径；不翻页、顺序稳定无所谓）
    const ad = candidates[Math.floor(Math.random() * candidates.length)].ad;
    return publicAd(ad);
  } catch (e) {
    return null;   // 自荐卡是锦上添花，算失败不能把逛逛接口带崩
  }
}

// 2026-12-23：把 pool 分支的响应体抽成函数，/api/discover 与首页首屏直出（renderHomePage 的
// #dm-boot.wander）共用同一份 —— 直出就是「把这次 /api/discover 的响应体直接写进 HTML」，
// 两边口径（取卡、记 delivered、扣 left、revisit 标记、自荐卡）必须一字不差，否则前端接管会错牌。
function discoverPoolPayload(req, user, key, size, exclude) {
  // 「新」角标的分界线（毫秒时间戳），前端拿它跟卡片的 createdAt 比；
  // 同一次浏览的多批请求会返回同一个值（水位线半小时才推进一次），翻到后面新标也不会飘
  const freshSince = wanderFreshSince(key, Date.now());
  const r = discoverPick(req, key, size, exclude);
  // 发卡即记「发过」：下次请求（含刷新）从池子里扣掉，left 同步下降、不回弹。
  // 只记 pool 模式——random 是「看过的也会再出现」的洗牌玩法，不该烧掉池子。
  const revisitSet = new Set(r.revisit);
  const freshIds = r.list.filter(w => !revisitSet.has(w.id)).map(w => w.id);
  recordDelivered(key, freshIds);
  // discoverPick 算 left 时还没记这一批，这里补扣本批新发的件数，让返回的 left 就是「发完之后剩多少」
  if (r.state === 'drained') r.left = 0;
  else r.left = Math.max(0, r.left - freshIds.length);
  r.list = r.list.map(w => ({ ...discoverCardWork(w, user), revisit: revisitSet.has(w.id) }));
  // unseen 不扣本批：发出去了不等于看过，等有效曝光上报（recordExpo 写 ids）才算（2026-12-17）
  // 自荐卡只在首批（前端没带屏上已有 id）下发，加载更多不重复插第一格（2026-12-21）
  const promo = exclude.size === 0 ? liteFirstPromoFor(req) : null;
  return { ok: true, state: r.state, total: r.total, left: r.left, unseen: r.unseen, freshSince, promo, list: r.list };
}

// 「随便逛逛」取卡（spec §3.3/§3.4）：mode=pool 分层随机；mode=random 洗牌发牌。
// 逻辑实现在上方 expo 区块（discoverPick / discoverRandom），这里只做闸门和参数收口
app.get('/api/discover', (req, res) => {
  // 双闸：env 总开关 + 后台模块开关。关掉 404，前端整段不渲染、不留空壳
  if (!DISCOVER_ENABLED || expoData.cfg.on !== true) return res.status(404).json({ ok: false, code: 'off' });
  if (!rateLimit('discover:' + ipKeyOf(req), DISCOVER_RPH, 3600000)) return res.status(429).json({ ok: false, code: 'rate' });
  // 认人：登录 u: / 网页 v:<dm_vid> / 小程序 d:<deviceId>（2026-11-12 二期接入）。
  // 优先级与 expoPersonKey 完全一致（登录 > deviceId > vid）：曝光上报走 POST /api/track
  // 认出来是 d:，取卡也必须认成 d:，两边的「已看名单」才是同一份。
  const user = currentUser(req);
  const devId = /^[A-Za-z0-9_-]{6,64}$/.test(String(req.query.deviceId || '')) ? String(req.query.deviceId) : '';
  const vid = /^[A-Za-z0-9_-]{8,40}$/.test(String(req.query.vid || '')) ? String(req.query.vid) : '';
  const key = user && user.id ? 'u:' + user.id : (devId ? 'd:' + devId : (vid ? 'v:' + vid : ''));
  if (!key) return res.status(400).json({ ok: false, code: 'no-person' });
  // 2026-12-08：首页随便逛逛一批 10 行（6 列 60 张），原上限 30 不够，抬到 72
  const size = Math.max(1, Math.min(72, Number(req.query.size) || 12));
  // 「新」角标的分界线（毫秒时间戳），前端拿它跟卡片的 createdAt 比；
  // 同一次浏览的多批请求会返回同一个值（水位线半小时才推进一次），翻到后面新标也不会飘
  const freshSince = wanderFreshSince(key, Date.now());
  if (req.query.mode === 'random') {
    const seed = /^[A-Za-z0-9_-]{1,64}$/.test(String(req.query.seed || '')) ? String(req.query.seed) : '';
    const page = Math.max(0, Math.min(50, Number(req.query.page) || 0));
    const r = discoverRandom(req, key, seed, page, size);
    r.list = r.list.map(w => ({ ...discoverCardWork(w, user), revisit: false }));
    return res.json({ ok: true, freshSince, promo: page === 0 ? liteFirstPromoFor(req) : null, ...r });
  }
  // 屏上已存在的作品（「加载更多」时前端带上）：发牌前先排掉，避免重复发同一批。
  // 只收合法 id、最多 300 个——URL 长度可控，乱传也不至于拖慢接口。
  const exclude = new Set(String(req.query.exclude || '')
    .split(',')
    .filter(id => /^[A-Za-z0-9_-]{4,32}$/.test(id))
    .slice(0, 300));
  res.json(discoverPoolPayload(req, user, key, size, exclude));
});

// 清空已看名单（用户主动要求「重新推荐一遍」）：清 users[key].ids（真看过）
// + delivered / deliveredAt（发过及其时间戳）——都是取卡去重的依据，少清一个刷新后又没得推。
// 不碰 works 侧的 s/c 曝光点击名单——那是作品 CTR 统计，跟「我看过谁」是两回事，
// 清了会把作品的被看人数冲掉，榜单口径也不能动（/api/track 与本接口零交集）。
app.post('/api/discover/reset', (req, res) => {
  if (!DISCOVER_ENABLED || expoData.cfg.on !== true) return res.status(404).json({ ok: false, code: 'off' });
  // 2026-12-23：原 6 次/小时/IP 在共享出口（公司/校园/CGNAT）下反复点几下就撞限流，像「点了没反应」；
  // 放宽到 20 次/小时/IP，配合前端失败保留弹窗说明原因，既挡脚本滥用又不误伤正常清空。
  if (!rateLimit('discover-reset:' + ipKeyOf(req), 20, 3600000)) return res.status(429).json({ ok: false, code: 'rate' });
  const key = expoPersonKey(req, req.body);
  if (!key) return res.status(400).json({ ok: false, code: 'no-person' });
  const ur = expoData.users[key];
  const cleared = ur && Array.isArray(ur.ids) ? ur.ids.length : 0;
  if (ur) { ur.ids = []; ur.delivered = []; ur.deliveredAt = {}; ur.at = Date.now(); }
  // 2026-12-12：站长要「清空已看」给用户两个选择——只重置推荐（标记留着，因为确实看过），
  // 或者连标记一起清。默认保留：只有显式 clearMarks 才记清除时刻；再次只重置推荐不会把
  // 旧时间戳抹掉（否则用户以为清了标记，过一会又自己长回来）。
  const clearMarks = !!(req.body && req.body.clearMarks === true);
  if (ur && clearMarks) ur.mkClearAt = Date.now();
  saveExpoNow();
  res.json({ ok: true, cleared, marksCleared: !!(ur && clearMarks) });
});

// 小助手「纸船」：漂一件几乎没人看过的作品（2026-11-09）
//   曝光口径与站内其它地方一致：workVisits[id].pv（累计），不用 w.views。
//   取曝光最少的那 30% 里随机——只取最冷门那一件的话，会被反复推成新的「熟脸」。
//   排除自己的作品；不要求登录（游客也能顺手给冷门作品带一次浏览）。
app.get('/api/mascot/quiet', (req, res) => {
  if (!rateLimit('mascot-quiet:' + ipKeyOf(req), 60, 3600000)) return res.status(429).json({ ok: false, code: 'rate' });
  const user = currentUser(req);
  const pool = publicWorks(req).filter(w => !(user && w.userId && w.userId === user.id));
  if (!pool.length) return res.json({ ok: false, code: 'empty' });
  const rows = pool
    .map(w => ({ w, pv: (workVisits[w.id] && workVisits[w.id].pv) || 0 }))
    .sort((a, b) => a.pv - b.pv || String(a.w.id).localeCompare(String(b.w.id)));
  const quietPool = rows.slice(0, Math.max(1, Math.ceil(rows.length * 0.3)));
  const pick = quietPool[Math.floor(Math.random() * quietPool.length)];
  res.json({ ok: true, id: pick.w.id, title: pick.w.title, pv: pick.pv });
});

// 「摇一颗星」已下线（2026-11-18）：星星罐现在专职攒灯火（/api/mascot/beat + /jar/collect），
//   空罐时随机跳一件旧作品对用户没什么用（用户反馈），前端不再调用，接口一并撤掉。
//   原先与纸船（/api/mascot/quiet，最冷门 30%）做的池子区分随之作废。

// ---------- 形象在线心跳：星星罐攒灯火（2026-11-10 上线，2026-11-17 全量开放） ----------
// 口径（2026-11-17 站长拍板：别抠搜——每在线 5 分钟给 10 盏，一天最多 10 次，封顶 100 盏）：
//   星星罐    = 每在线 5 分钟攒 1 波（= 10 盏灯火，JAR_STAR_POINTS），一天最多 10 波（共 100 盏），
//               kind='jar'；罐子攒上限 6 波（60 盏）——满了「快收我」，不收就不再进（溢出的浪费掉）。
//               收取必须点一下（前端把拿手事变「收灯火」）：纯在线 + 自动到账等于挂机白拿，
//               点一下人至少还在页面前，而且「满了快收我」的动画必须有一个收取动作才形成闭环。
// 2026-11-18：站长要求下掉「在线满 5 分钟自动签到」——心跳从此只服务星星罐，不再碰签到。
//           签到回到纯手动（顶栏按钮 / 灯火形象的拿手事），断签、连签榜照旧按用户亲手那一天算。
// 心跳协议：前端每 60 秒 POST /api/mascot/beat 一拍（轻请求），服务端按距上一拍的间隔累加在线秒数
//           （单拍最多记 2 分钟；间隔超过 10 分钟按新会话处理，防止「下午才回来」把上午的空档白记）。
const JAR_STAR_SEC = 300;       // 每 5 分钟长 1 波
const JAR_STAR_POINTS = 10;     // 1 波 = 10 盏灯火
const JAR_DAILY = 10;           // 每天最多长 10 波（= 100 盏）
const JAR_STORE_CAP = 6;        // 罐子攒上限（波；满了不再进星，催人收）

// 罐子给前端看的视图
function jarViewOf(rec) {
  const jar = rec.jar || {};
  const sec = (rec.mascot && rec.mascot.sec) || 0;
  const pending = jar.pending || 0;
  return {
    pending,
    got: jar.got || 0,                              // 今天已经收进账的星
    capStore: JAR_STORE_CAP,
    capDaily: JAR_DAILY,
    full: pending >= JAR_STORE_CAP,                 // 罐满了（前端亮「快收我」）
    dayDone: (jar.got || 0) >= JAR_DAILY,           // 今天 8 颗长满了
    nextStarIn: Math.max(0, JAR_STAR_SEC - (sec % JAR_STAR_SEC))   // 距下一颗星还有几秒（前端可做进度）
  };
}

app.post('/api/mascot/beat', (req, res) => {
  const user = currentUser(req);
  if (!user) { botGuardBeat(req); return res.json({ ok: true, jar: null }); }   // 游客空跑，前端不弹任何东西
  if (!rateLimit('mascot-beat:' + user.id, 8, 60000)) return res.status(429).json({ ok: false, code: 'rate' });
  const rec = shareRecOf(user.id);
  const today = dateKey();
  // 在线秒数挂在 rec.mascot 上，只服务星星罐；跟 jar 领取资格无关也先记上（成本是一个小对象）
  const ms = rec.mascot || (rec.mascot = { day: '', sec: 0, at: 0 });
  if (ms.day !== today) { ms.day = today; ms.sec = 0; }
  const now = Date.now();
  const gap = ms.at ? now - ms.at : 0;
  ms.at = now;
  // 两拍之间最多记 2 分钟（60 秒一拍留出网络抖动的余量）；离页超过 10 分钟按新会话从零起算
  if (gap > 0 && gap < 10 * 60000) ms.sec += Math.min(120000, gap) / 1000;
  ms.sec = Math.round(ms.sec);

  // 星星罐：按在线秒数把该攒的攒出来（攒了就进罐，收不收由用户点）。
  // 2026-11-17 绑定：要先有「星星罐」形象才攒（试用期内也算，见 mascotUsableOf；站长豁免）；
  // 没有的 jar=null，前端据此把 ✦ 角标收掉，跟游客一个待遇。
  let jar = null;
  if (mascotUsableOf(user.id, isAdmin(req)).indexOf('jar') >= 0) {
    const jr = rec.jar || (rec.jar = { day: '', pending: 0, got: 0 });
    if (jr.day !== today) { jr.day = today; jr.pending = 0; jr.got = 0; }
    const want = Math.min(Math.floor(ms.sec / JAR_STAR_SEC), JAR_DAILY);   // 今天一共该攒出来的波数
    const have = jr.got + jr.pending;                                      // 已经攒出来的（收掉的 + 罐里的）
    const add = Math.max(0, want - have);
    if (add > 0) jr.pending = Math.min(jr.pending + add, JAR_STORE_CAP);   // 罐满就不再进（溢出的浪费）
    jar = jarViewOf(rec);
  }

  saveShareSoon();
  res.json({ ok: true, jar });
});

// 收灯火：把罐里攒的星换成灯火。1 波 = 10 盏（JAR_STAR_POINTS），kind='jar'（与签到/到访一样是系统赠送，
// 不进「推荐」的分享成绩统计口径）。当场落盘，重启不丢。
app.post('/api/mascot/jar/collect', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!rateLimit('jar-collect:' + user.id, 6, 60000)) return res.status(429).json({ error: '点太快啦，罐子会晕' });
  // 绑定口径（2026-11-17）：攒灯火是「星星罐」形象的专属福利，没领的先去 /mascots 领（试用期内也算）
  if (mascotUsableOf(user.id, isAdmin(req)).indexOf('jar') < 0) {
    return res.status(400).json({ error: '先去「换个形象」页看一支广告，把星星罐领到手才开始攒' });
  }
  const rec = shareRecOf(user.id);
  const today = dateKey();
  const jr = rec.jar || (rec.jar = { day: '', pending: 0, got: 0 });
  if (jr.day !== today) { jr.day = today; jr.pending = 0; jr.got = 0; }
  const n = Math.min(jr.pending || 0, Math.max(0, JAR_DAILY - jr.got));   // 双保险：超日上限的存量不收（单位：波）
  if (n <= 0) return res.status(400).json({ error: '罐子里暂时没有能收的灯火', jar: jarViewOf(rec) });
  jr.pending -= n;
  jr.got += n;
  const lights = n * JAR_STAR_POINTS;                                     // 1 波 = 10 盏
  const points = addPoints(user.id, lights, 'jar');
  saveShareNow();
  res.json({ ok: true, reward: n, lights, points, jar: jarViewOf(rec) });
});

// 入选理由 = 该作品各项里贡献最大的那一项（乘完权重再比），
// 一眼能说出「它凭什么在这」，而不是只丢一堆数字；完全没有数据的作品不给编理由（走 new）。
// /api/featured 与首屏直出共用这一份：两处的角标必须字字一样，卡片接管时看不出换过。
const FEAT_REASON_PARTS = [
  // 2026-12-04 送灯火下线、灯火退出计分：tippers×10 一项从入选理由里同步摘掉，
  // 老缓存里已生成的 'tip' 角标仍走 FEAT_REASONS 的映射兜底显示，不丢不闪
  ['favs', 8, 'fav'],
  ['likes', 5, 'like'],
  ['cmts', 3, 'cmt'],
  ['uv', 2, 'uv']
];
function featuredTopWhy(r) {
  let best = '', bestVal = 0;
  for (const [field, weight, key] of FEAT_REASON_PARTS) {
    const v = (r.parts[field] || 0) * weight;
    if (v > bestVal) { bestVal = v; best = key; }
  }
  return { best, bestVal };
}
function featuredFreshOf(r, agg, why) {
  const born = Date.parse(r.w.createdAt) || 0;
  return born >= agg.since && (!why.best || why.best === 'uv');
}
function featuredReasonOf(r, agg) {
  const why = featuredTopWhy(r);
  // 2026-11-30：原来这一支标「最近新上」，站长说这个标签没有意义。
  // 现在改成 AI 按作品详情打的四字标签：已经生成好就返回 'ai'，还在生成/失败时先回落到
  // 数据角标（本周热看 / 新晋上榜），绝不再把「最近新上」露给用户。其他入选理由口径不动。
  if (featuredFreshOf(r, agg, why)) return featAiTagOf(r.w) ? 'ai' : (why.best || 'new');
  return why.best || 'new';
}

// —— AI 四字标签（2026-11-30）——
// 只服务上面那一支：作品进精选且落在「新上架、没人认真表态」这一格时，预约一次生成。
// 跟 AI 一句话点评共用素材和智谱 key，生成一次写回 works.json，后续所有入口读缓存，
// 不给每张卡反复打模型；失败只冷却，不写脏标签，也不影响入选/排序。
const FEAT_AI_TIMEOUT = 10000;
const FEAT_AI_CONCURRENCY = 3;
// 四个字符：汉字优先，AI / 3D 这类公认缩写也算一个字符；标点、空格一律不收
const FEAT_AI_RE = /^[A-Za-z0-9\u3400-\u9fff]{4}$/;
const featAiBusy = new Map();                 // 同一件作品只跑一次
const featAiFailAt = new Map();               // 失败冷却，别让每次刷新都重试
const featAiWait = [];
let featAiActive = 0;
function validFeatAiText(v) {
  const s = String(v || '');
  return FEAT_AI_RE.test(s) ? s : '';
}
function featAiTagOf(w) {
  return validFeatAiText(w && w.featAiTag && w.featAiTag.text);
}
function pumpFeatAi() {
  while (featAiActive < FEAT_AI_CONCURRENCY && featAiWait.length) runFeatAi(featAiWait.shift());
}
function scheduleFeatAi(w) {
  if (!ZHIPU_API_KEY || !w || featAiTagOf(w) || featAiBusy.has(w.id)) return;
  if (Date.now() - (featAiFailAt.get(w.id) || 0) < 60 * 60e3) return;
  featAiBusy.set(w.id, 1);
  if (featAiActive >= FEAT_AI_CONCURRENCY) { featAiWait.push(w); return; }
  runFeatAi(w);
}
// 模型偶尔会输出「AI编程助手」这种 5 字或「智编」这种 2 字，统一收口到 4 个字符：
// 超长的截前 4 个（AI编程助手 → AI编程）；不够 4 个的重试一次，仍不够就放弃、走数据角标兜底。
function cleanFeatAiRaw(raw) {
  let s = String(raw || '').replace(/[\r\n\t ]+/g, '').replace(/^[「『“"'']+|[」』”"'']+$/g, '').trim();
  if (s.length > 4) s = s.slice(0, 4);
  return validFeatAiText(s) ? s : '';
}
function featAiSystemPrompt(strict) {
  return '你是「造梦橱窗」的编辑。读作品信息，为它取一个短标签，用在首页精选卡上，让人一眼看出它是做什么的。'
    + (strict
      ? '只输出标签本身，尽量用四个汉字，例如：智能编程、简历工具、游戏空间；不要少于四个字。'
      : '只输出 4 个字符，汉字优先（AI、3D 这类公认缩写可各算 1 个字符）。')
    + '不要标点、空格、引号、emoji、前缀或解释；'
    + '不要用「新上架」「热门」「推荐」「精选」这类空泛词；只根据给出的信息，不编造功能。';
}
async function askFeatAiTag(info, strict, signal) {
  const r = await fetch('https://open.bigmodel.cn/api/paas/v4/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + ZHIPU_API_KEY },
    signal,
    body: JSON.stringify({
      model: ZHIPU_MODEL,
      temperature: 0.1,
      max_tokens: 32,
      messages: [
        { role: 'system', content: featAiSystemPrompt(strict) },
        { role: 'user', content: info }
      ]
    })
  });
  if (!r.ok) throw new Error('feat ai http ' + r.status);
  const data = await r.json();
  return (((data.choices || [])[0] || {}).message || {}).content || '';
}
async function runFeatAi(w) {
  featAiActive++;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FEAT_AI_TIMEOUT);
  try {
    const info = aiTakeMaterial(w);   // 与一句话点评同一份详情素材（标题/简介/分类/关键词/正文纯文本）
    if (!info) throw new Error('empty material');
    let text = cleanFeatAiRaw(await askFeatAiTag(info, false, ctrl.signal));
    if (!text) text = cleanFeatAiRaw(await askFeatAiTag(info, true, ctrl.signal));
    if (!text) throw new Error('bad feat tag');
    w.featAiTag = { text, at: new Date().toISOString() };
    saveWorks();
  } catch {
    featAiFailAt.set(w.id, Date.now());
  } finally {
    clearTimeout(timer);
    featAiActive--;
    featAiBusy.delete(w.id);
    pumpFeatAi();
  }
}

// —— 作品专题自动分类（2026-12-20）——
// 作品首次上线时用智谱从 33 个专题里挑最贴的 1-2 个，写回 w.topicSlugs，
// 专题墙 API 按它现算（不再靠生成脚本里那张静态 workIds 表）。
// 队列套路照 featAi：限并发、同一件只跑一次、失败只留空不写脏数据、全程不阻塞响应。
const TOPIC_CLS_TIMEOUT = 12000;          // 单件硬超时（Promise.race，不靠 fetch 的 abort）
const TOPIC_CLS_CONCURRENCY = 6;
const topicClsBusy = new Set();
const topicClsWait = [];
const topicClsSince = new Map();          // id -> 开始时刻，看门狗用它揪出假死的请求
// 并发数以 topicClsBusy.size 为准（唯一真相），不用单独计数器——避免看门狗与 finally 重复递减变负数。
function topicCandidates() {
  return topicsData().topics.map(t => ({ slug: t.slug, title: t.title, tags: t.tags || [] }));
}
function pumpTopicCls() {
  while (topicClsBusy.size < TOPIC_CLS_CONCURRENCY && topicClsWait.length) {
    const w = topicClsWait.shift();
    if (!w || topicClsBusy.has(w.id)) continue;
    topicClsBusy.add(w.id);   // 必须先占位，否则并发判断失效、会把整队一次性打出
    runTopicCls(w);
  }
}
// 看门狗：智谱偶尔会返回 200 但 body 挂住不结束，fetch 的 abort 也不一定生效。
// 每 10 秒扫一次，超过 30 秒还在 busy 的强制释放、推进队列，避免整条队列卡死。
setInterval(() => {
  const now = Date.now();
  for (const [id, since] of topicClsSince) {
    if (now - since > 30000) {
      console.error('[topicCls] 看门狗强制释放卡住的请求:', id);
      topicClsSince.delete(id);
      topicClsBusy.delete(id);
    }
  }
  if (topicClsWait.length) pumpTopicCls();
}, 10000).unref();
// 作品首次对公众可见时调用；已经分过、没 key、正在跑的都跳过。
function scheduleTopicCls(w) {
  if (!ZHIPU_TOPIC_KEY || !w || !w.id) return;
  if (Array.isArray(w.topicSlugs) && w.topicSlugs.length) return;
  if (topicClsBusy.has(w.id)) return;
  if (topicClsBusy.size >= TOPIC_CLS_CONCURRENCY) { topicClsWait.push(w); return; }
  topicClsBusy.add(w.id);
  runTopicCls(w);
}
function topicClsSystemPrompt() {
  const list = topicCandidates().map(c => '- ' + c.slug + '：' + c.title).join('\n');
  return '你是「造梦橱窗」工具站的专题编辑。读作品信息，从下面的专题列表里挑最贴合的专题，用 slug 回答。\n'
    + '专题列表：\n' + list + '\n'
    + '你的回复必须且只能是一个 JSON 数组，例如 ["ai-coding"]，开头就是 [，结尾就是 ]。'
    + '绝对不要输出任何解释、前后缀、markdown 或列表里没有的 slug。\n'
    + '原则是「一件作品只归它最主要的那一类」：绝大多数情况只给 1 个 slug，只有这件作品确实平分秋色地横跨两个不同领域才给 2 个。\n'
    + 'ai-assistant（AI 搜索与问答）只收真正做联网搜索、问答对话、翻译、聊天陪伴的工具，它不是兜底分类——'
    + '输入法、浏览器插件、系统小工具、刷题题库、播放器这些各有各的专题，不要因为「带点 AI」就塞进 ai-assistant。\n'
    // 2026-12-22 站长：自动分类一度把 142 件作品塞进 ai-assistant（应为约 100）。
    // 这批是非问答工具被"带点 AI"误判的典型，明确列出来堵住兜底；存量已用 tools/fix-topic-misclassify.cjs 修正。
    + '尤其这些不是 ai-assistant：API/模型中转与额度查询、代理IP/住宅IP、PPT/演示制作、语音输入与录音转写、'
    + '白噪音/氛围音、工具导航站、RSS简报、电商选品与数据分析、邮箱整理、开源客户端。它们各有对应专题，'
    + '宁可归到别的专题也不要塞进 ai-assistant。只有作品的核心功能就是「提问得到答案 / 与人或 AI 对话 / 翻译」才选 ai-assistant。\n'
    + '标题里的 iOS/安卓/macOS/小程序等只是运行平台，不算主题，别据此选 mobile；功能才是主题。';
}
function parseTopicSlugs(raw) {
  if (!raw) return [];
  const valid = new Set(topicCandidates().map(c => c.slug));
  let arr = null;
  try { arr = JSON.parse(raw); } catch {
    const m = String(raw).match(/\[[\s\S]*\]/);
    if (m) { try { arr = JSON.parse(m[0]); } catch { /* 解析不了就走正则兜底 */ } }
  }
  if (Array.isArray(arr)) {
    const ok = [...new Set(arr.map(s => String(s).trim()).filter(s => valid.has(s)))].slice(0, 2);
    if (ok.length) return ok;
  }
  // 输出被截断或带了说明文字：直接从文本里捞合法 slug（slug 都是小写字母+连字符）
  const found = String(raw).match(/[a-z][a-z0-9-]{2,}/g) || [];
  return [...new Set(found.filter(s => valid.has(s)))].slice(0, 2);
}
// AI 没给有效结果时的兜底：拿专题标题/tags 去作品文本里字面匹配，聊胜于无。
function keywordTopicSlugs(w) {
  const text = [w.title, w.titleTag, (w.keywords || []).join(' '), w.positioning, w.problem, w.prompt]
    .filter(Boolean).join(' ').toLowerCase();
  if (!text) return [];
  return topicCandidates().map(c => {
    let s = 0;
    for (const t of [c.title].concat(c.tags || [])) {
      const tl = String(t || '').toLowerCase();
      if (tl && text.includes(tl)) s += 2;
    }
    return { slug: c.slug, s };
  }).filter(x => x.s > 0).sort((a, b) => b.s - a.s).slice(0, 2).map(x => x.slug);
}
// 归类告知的文案与字段：批量补发接口与「新作品自动归类后即时告知」共用一份，避免文案两处分叉（2026-12-22）。
// act=classify：前端只给这类告知挂「调整归类 / 归得准」按钮；提交/通过/驳回回执不带 act。
function topicClsNoticeOf(w, titleOf) {
  const slugs = Array.isArray(w.topicSlugs) ? w.topicSlugs : [];
  const names = slugs.slice(0, 3).map(s => titleOf.get(s)).filter(Boolean);
  if (!names.length) return null;
  const wt = String(w.title || '').slice(0, 34);
  return {
    kind: 'topic-cls',
    key: 'topic-cls:' + w.id,
    act: 'classify',
    title: '你的《' + wt + '》归到「' + names[0] + '」了',
    text: '系统按内容把它放进了合集的「' + names.join('、') + '」，逛这份合集的人更容易发现它。归得准就点「归得准」；觉得不对就点「调整归类」，33 份合集自己挑、最多选 3 个，提交后站长审核通过即更新。',
    workId: w.id,
    workTitle: wt
  };
}
// 新作品首次上线自动归类成功后，立刻给作者发归类告知（2026-12-22）。
// 只发刚上线（48h 窗口，与专题关注者通知同一口径）：存量补跑 / 站长手动重分不打扰作者；
// 台账 topic-cls-sent.json 与批量补发接口共用——已发过的不会再发，之后站长点批量补发也会跳过这件。
function notifyAuthorTopicCls(w) {
  if (!w || !w.userId || !isVisible(w)) return null;
  if (!Array.isArray(w.topicSlugs) || !w.topicSlugs.length) return null;
  const age = Date.now() - new Date(w.createdAt || 0).getTime();
  if (!(age >= 0 && age < TOPIC_NOTICE_MAX_AGE)) return null;
  const sentMap = readJSON('topic-cls-sent.json', {}) || {};
  if (sentMap[w.id]) return null;
  const titleOf = new Map((topicsData().topics || []).map(t => [t.slug, t.title]));
  const data = topicClsNoticeOf(w, titleOf);
  if (!data) return null;
  const n = addNotice(w.userId, data);
  if (n) { sentMap[w.id] = new Date().toISOString(); writeJSON('topic-cls-sent.json', sentMap); }
  return n;
}
async function runTopicCls(w) {
  topicClsSince.set(w.id, Date.now());
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TOPIC_CLS_TIMEOUT);
  try {
    // 分类只要判断「这是什么工具」，素材精简到标题/一句话/分类/关键词/定位/简介前 400 字，
    // 比 aiTakeMaterial 的 2200 字短得多，批量跑更快也不影响判断。
    const info = [
      w.title && '标题：' + w.title,
      w.titleTag && '一句话：' + w.titleTag,
      catsOf(w).length && '分类：' + catsOf(w).join('、'),
      keyWordsOf(w).length && '关键词：' + keyWordsOf(w).slice(0, 12).join('、'),
      w.positioning && '定位：' + w.positioning,
      w.prompt && '简介：' + String(w.prompt).replace(/[#*`>\n]/g, ' ').replace(/\s+/g, ' ').slice(0, 400)
    ].filter(Boolean).join('\n').slice(0, 900);
    if (!info) throw new Error('empty material');
    const reqOne = (async () => {
      const r = await fetch('https://open.bigmodel.cn/api/paas/v4/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + ZHIPU_TOPIC_KEY, Connection: 'close' },
        signal: ctrl.signal,
        body: JSON.stringify({
          model: ZHIPU_MODEL, temperature: 0.1, max_tokens: 128,
          messages: [
            { role: 'system', content: topicClsSystemPrompt() },
            { role: 'user', content: info }
          ]
        })
      });
      if (!r.ok) throw new Error('topic classify http ' + r.status);
      const data = await r.json();
      return (((data.choices || [])[0] || {}).message || {}).content || '';
    })();
    // 硬超时：即便 undici 的 socket 假死，到点也强制 reject，绝不把队列吊死。
    const content = await Promise.race([
      reqOne,
      new Promise((_, rej) => setTimeout(() => rej(new Error('topic classify hard timeout')), TOPIC_CLS_TIMEOUT))
    ]);
    let slugs = parseTopicSlugs(content);
    if (!slugs.length) slugs = keywordTopicSlugs(w);   // AI 没给有效 slug 就退回关键词兜底
    if (!slugs.length) throw new Error('no topics');
    w.topicSlugs = slugs;
    w.topicClsAt = new Date().toISOString();
    saveWorks();
    // 刚上线的作品归类后通知关注了该专题的人（老作品补跑/重分类在函数内按 48h 窗口过滤）
    try { notifyTopicFollowersNewWork(w); } catch (e) { console.log('[topicfollow] 专题新作通知失败：' + e.message); }
    // 2026-12-22 站长：新作品上传自动归类后，要立刻告诉作者本人归到哪了（可点「调整归类」提交审核）。
    // 同样只覆盖刚上线的（48h 窗口 + 台账去重），存量补跑 / 手动重分不打扰作者。
    try { notifyAuthorTopicCls(w); } catch (e) { console.log('[topiccls-notice] 作者归类告知失败：' + e.message); }
  } catch (e) {
    console.error('[topicCls]', w.id, e.message);       // 失败不写脏数据，下次上线/全量补跑会重试
  } finally {
    clearTimeout(timer);
    topicClsSince.delete(w.id);
    topicClsBusy.delete(w.id);
    pumpTopicCls();
  }
}

// —— 作品自动分配到 /use 需求合集（2026-12-29）——
// 与专题自动分类共用同一套智谱（ZHIPU_TOPIC_KEY / ZHIPU_MODEL）和队列/超时/看门狗套路。
// /use 的需求原来只靠 content/uses.json 的 kws 字面匹配作品标题/关键词/分类；
// 2026-12-29 已逐件复核全部 1746 件作品并写回 w.useSlugs（含待发布），需求扩到 92 类；
// 这里在作品首次上线时让 AI 从 content/uses.json 全量需求里挑最贴合的，写回 w.useSlugs，
// 20-ssr-pages.js 的 useMatch 认 useSlugs（写过就以显式归属为准），于是 /use/<slug> 与详情页需求内链自动收录。
// USE_AI_ASSIGN=0 可整体关闭；失败留空不写脏数据，字面匹配照常生效。
const USE_ASSIGN_TIMEOUT = 12000;
const USE_ASSIGN_CONCURRENCY = 6;
const USE_ASSIGN_MAX = 3;
const useAssignBusy = new Set();
const useAssignWait = [];
const useAssignSince = new Map();          // id -> 开始时刻，看门狗揪出假死请求
const useAssignRan = new Set();            // 同一件作品本次上线只跑一次

function pumpUseAssign() {
  while (useAssignBusy.size < USE_ASSIGN_CONCURRENCY && useAssignWait.length) {
    const w = useAssignWait.shift();
    if (!w || useAssignBusy.has(w.id)) continue;
    useAssignBusy.add(w.id);
    runUseAssign(w);
  }
}
setInterval(() => {
  const now = Date.now();
  for (const [id, since] of useAssignSince) {
    if (now - since > 30000) {
      console.error('[useAssign] 看门狗强制释放卡住的请求:', id);
      useAssignSince.delete(id);
      useAssignBusy.delete(id);
    }
  }
  if (useAssignWait.length) pumpUseAssign();
}, 10000).unref();

function scheduleUseAssign(w) {
  if (process.env.USE_AI_ASSIGN === '0') return;
  if (!ZHIPU_TOPIC_KEY || !w || !w.id) return;
  if (!isVisible(w) || useAssignRan.has(w.id) || useAssignBusy.has(w.id)) return;
  useAssignRan.add(w.id);
  if (useAssignBusy.size >= USE_ASSIGN_CONCURRENCY) { useAssignWait.push(w); return; }
  useAssignBusy.add(w.id);
  runUseAssign(w);
}

function useAssignSystemPrompt() {
  const list = loadUses().list.map(u => '- ' + u.slug + '：' + u.name + '（关键词：' + u.kws.slice(0, 8).join('、') + '）').join('\n');
  return '你是「造梦橱窗」的需求分类编辑。读作品信息，从下面的需求列表里挑最贴合的 1～3 类，用 slug 回答。\n'
    + '需求列表：\n' + list + '\n'
    + '你的回复必须且只能是一个 JSON 数组，例如 ["jizhang"]，开头就是 [，结尾就是 ]。'
    + '绝对不要输出任何解释、前后缀、markdown 或列表里没有的 slug。\n'
    + '原则是「只归这件作品真正能办成的需求」：绝大多数情况给 1 个，确实横跨 2～3 种不同用途才给多个；'
    + '只沾一点边、或只是同属一个大类（如都是效率工具）不要选。没有合适的一类就返回 []。\n'
    + '标题里的 iOS/安卓/macOS/小程序只是运行平台，不算需求，别据此分类；看它实际解决什么问题。';
}
function parseUseSlugs(raw) {
  const valid = new Set(loadUses().list.map(u => u.slug));
  let arr = null;
  const s = String(raw || '').trim();
  try { arr = JSON.parse(s); } catch {
    const m = s.match(/\[[\s\S]*\]/);
    if (m) { try { arr = JSON.parse(m[0]); } catch { /* 解析不了就走正则兜底 */ } }
  }
  if (Array.isArray(arr)) {
    const ok = [...new Set(arr.map(x => String(x || '').trim().toLowerCase()).filter(x => valid.has(x)))].slice(0, USE_ASSIGN_MAX);
    if (ok.length) return ok;
  }
  const found = String(raw).match(/[a-z][a-z0-9-]{2,}/g) || [];
  return [...new Set(found.filter(x => valid.has(x)))].slice(0, USE_ASSIGN_MAX);
}

async function runUseAssign(w) {
  useAssignSince.set(w.id, Date.now());
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), USE_ASSIGN_TIMEOUT);
  try {
    const cfg = loadUses();
    if (!cfg.enabled || !cfg.list.length) return;
    const info = [
      w.title && '标题：' + w.title,
      w.titleTag && '一句话：' + w.titleTag,
      catsOf(w).length && '分类：' + catsOf(w).join('、'),
      keyWordsOf(w).length && '关键词：' + keyWordsOf(w).slice(0, 12).join('、'),
      w.positioning && '定位：' + w.positioning,
      w.problem && '解决什么问题：' + String(w.problem).slice(0, 200),
      w.prompt && '简介：' + String(w.prompt).replace(/[#*`>\n]/g, ' ').replace(/\s+/g, ' ').slice(0, 400)
    ].filter(Boolean).join('\n').slice(0, 1000);
    if (!info) throw new Error('empty material');
    const reqOne = (async () => {
      const r = await fetch('https://open.bigmodel.cn/api/paas/v4/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + ZHIPU_TOPIC_KEY, Connection: 'close' },
        signal: ctrl.signal,
        body: JSON.stringify({
          model: ZHIPU_MODEL, temperature: 0.1, max_tokens: 128,
          messages: [
            { role: 'system', content: useAssignSystemPrompt() },
            { role: 'user', content: info }
          ]
        })
      });
      if (!r.ok) throw new Error('use assign http ' + r.status);
      const data = await r.json();
      return (((data.choices || [])[0] || {}).message || {}).content || '';
    })();
    const content = await Promise.race([
      reqOne,
      new Promise((_, rej) => setTimeout(() => rej(new Error('use assign hard timeout')), USE_ASSIGN_TIMEOUT))
    ]);
    const slugs = parseUseSlugs(content);
    if (slugs.length) {
      w.useSlugs = slugs;
      w.useAssignAt = new Date().toISOString();
      saveWorks();
      console.log('[useAssign]', w.id, '→', slugs.join(','));
    }
  } catch (e) {
    console.error('[useAssign]', w.id, e.message);   // 失败不写脏数据，字面匹配照常生效
  } finally {
    clearTimeout(timer);
    useAssignSince.delete(w.id);
    useAssignBusy.delete(w.id);
    pumpUseAssign();
  }
}

// 存量/全量补跑：把符合条件的作品逐个丢进队列（已分过的自动跳过）。返回本次排队件数。
function scheduleAllTopicCls() {
  let n = 0;
  for (const w of works) {
    if (!w || !isVisible(w)) continue;
    if (Array.isArray(w.topicSlugs) && w.topicSlugs.length) continue;
    scheduleTopicCls(w);
    n++;
  }
  return n;
}

app.get('/api/featured', (req, res) => {
  const user = currentUser(req);
  const agg = weekAgg(FEATURED_DAYS);   // 精选打分窗口 14 天（2026-11-27 站长定 7 → 14），热榜仍是 7 天各自缓存
  // 入选 = 分数前 N ＋ 站长增补（占位、剔除末位） − 站长移出（后位递补），总数恒为 N；展示顺序每天洗一次牌、当天固定
  // （featuredDayList），序号是当天排位不是分数名次；featManual 标记站长增补件；
  // featTag = 这一件自己的标签（每件作品一个，2026-11-17 晚），为 null 时前端回落：
  //   增补件 → tag（默认标签）；算法件 → featReason 自动角标
  const reasonOf = r => featuredReasonOf(r, agg);
  // 发现页的「精选」栏复用这个接口，带 disc=1 时摘掉标了「发现页不展示」的件；
  // 首页精选不带参数，照旧完整（这里只影响发现页那一栏的张数）
  const rows = String(req.query.disc || '') === '1'
    ? featuredDayList(agg, user).filter(r => r.w && r.w.discHide !== true)
    : featuredDayList(agg, user);
  const list = rows.map(r => ({
    ...publicWork(r.w, user), uv7: r.uv7, pv7: r.pv7,
    // 累计口径给卡片展示用：数字比打分窗口厚，避免「12 次打开」看着单薄
    pvAll: r.pvAll, uvAll: r.uvAll,
    // featScore 前端不显示，留着是给「这件为什么没上」的排查当依据（口径写在规则气泡里，不算秘密）
    featScore: r.score, featReason: reasonOf(r), featManual: !!r.manual,
    // featFresh 只给前端「AI 标签还在生成中」时补一次角标用，不参与任何渲染口径
    featFresh: featuredFreshOf(r, agg, featuredTopWhy(r)),
    featTag: featuredTagOf(r.w.id), featAiTag: featAiTagOf(r.w)
  }));
  // top 给前端规则气泡用：后台改了精选个数后，页面不刷新也能把文案里的 N 校正过来（2026-12-07）
  res.json({ days: FEATURED_DAYS, top: featuredCfg.top, tag: featuredTagCss(), list });
});

// ---------- 首屏直出：本周精选卡 + 启动数据（2026-11-15） ----------
// 首屏第一块真内容就是「本周精选」。原先它要等 app.js（346KB）下载执行完、再发一次
// /api/featured 回来才开始画——4G 上首屏先空一块骨架一两秒，这就是「首屏不秒开」的主因之一。
// 现在把前 20 张卡挪到服务端直出：卡片跟着 HTML 一起到，FCP 那一刻首屏就是完整的。
//
// 两条铁律：
//  1. 结构必须与 frontend/app.js 的 featCardHtml 逐字一致（class、属性、文案、角标规则）。
//     app.js 接管时只绑事件、不重画，版式一改必须两边一起改，否则接管瞬间会闪。
//  2. 同一份数据再写进 #dm-boot，app.js 读它原地接管，首屏不再多发 /api/featured 与 /api/ads
//    （广告也要直出：第 1 页的条数取决于「第一格有没有推荐卡」，等接口回来才发取卡请求，
//     等于把首屏卡在白等一个 RTT 上）。
const FEAT_REASONS_SSR = {
  pick: { text: '本周热门', cls: 'is-pick', tip: '综合热度不错的作品之一' },
  edit: { text: '编辑精选', cls: 'is-pick', tip: '编辑手动收录的作品' },
  like: { text: '人气最高', cls: 'is-like', tip: '近 14 天获赞最多的作品之一' },
  fav: { text: '收藏飙升', cls: 'is-fav', tip: '近 14 天被收藏最多的作品之一' },
  cmt: { text: '话题热议', cls: 'is-cmt', tip: '近 14 天被评论最多的作品之一' },
  tip: { text: '灯火最亮', cls: 'is-tip', tip: '近 14 天收到灯火支持最多的作品之一' },
  uv: { text: '本周热看', cls: 'is-uv', tip: '近 14 天打开人数最多的作品之一' },
  // 旧缓存里可能还有 fresh；2026-11-30 起不再让用户看到「最近新上」，先按新晋上榜兜底
  fresh: { text: '新晋上榜', cls: 'is-new', tip: '综合热度不错，本周新进入精选' },
  ai: { text: '新晋上榜', cls: 'is-new', tip: 'AI 正在根据作品详情生成标签' },
  new: { text: '新晋上榜', cls: 'is-new', tip: '综合热度不错，本周新进入精选' }
};
// 图片地址规则同 app.js 的 imgUrl / imgSet（只认站内 /uploads/，档位只有 400/800/1200/1600）
function ssrImgUrl(u, width) {
  u = String(u || '');
  if (u.indexOf('/uploads/') !== 0) return u;
  return '/t/' + width + '/' + u.slice('/uploads/'.length);
}
function ssrImgSet(u) {
  return ssrImgUrl(u, 400) + ' 400w, ' + ssrImgUrl(u, 800) + ' 800w';
}
// 首字母头像底色：与 app.js 的 avaColor 同一套哈希，同一个人两端口径一致
function ssrAvaColor(key) {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return 'hsl(' + (h % 360) + ', 62%, 48%)';
}
function ssrAvaChip(w) {
  const nm = w.anonymous ? '匿名' : (w.authorName || w.author || '');
  const ch = (nm || '?').slice(0, 1).toUpperCase();
  const key = w.anonymous ? '' : (w.author || '');
  const style = key ? ' style="background:' + ssrAvaColor('u:' + key) + '"' : '';
  return '<span class="ava-chip" aria-hidden="true"' + style + '>' + seo.esc(ch) + '</span>';
}
function ssrFeatReasonHtml(w) {
  // 单件作品的独立标签优先（内联样式与 app.js 的 featReasonHtml 同一套值，接管时不闪）；
  // 没单独设的：增补件用默认标签，算法件照旧走按数据自动变的角标
  if (w.featTag && w.featTag.text) {
    const t = w.featTag;
    return '<span class="feat-reason" style="color:' + t.color + ';background:' + t.bg + ';border-color:' + t.border + '" title="站长推荐">' + seo.esc(t.text) + '</span>';
  }
  if (w.featManual) {
    const t = featuredTagCss();
    return '<span class="feat-reason" style="color:' + t.color + ';background:' + t.bg + ';border-color:' + t.border + '" title="站长推荐">' + seo.esc(t.text) + '</span>';
  }
  // 2026-11-30：原来那格「最近新上」换成 AI 四字标签；没生成好时走数据角标兜底
  const ai = w.featReason === 'ai' ? validFeatAiText(w.featAiTag) : '';
  if (ai) return '<span class="feat-reason is-new" title="AI 根据作品详情生成的四字标签">' + seo.esc(ai) + '</span>';
  const r = FEAT_REASONS_SSR[w.featReason] || FEAT_REASONS_SSR.new;
  return '<span class="feat-reason ' + r.cls + '" title="' + seo.esc(r.tip) + '">' + r.text + '</span>';
}
// 2026-12-17 站长：右栏列表标题后的 AI 短标签（与 app.js 的 featTitleTagHtml 逐字一致，接管不闪）。
// 独立标签 featTag 优先，没设回落 AI 四字标签；都没有留空，不拿数据角标凑数。
function ssrFeatTitleTagHtml(w) {
  // 2026-12-24 站长：与 app.js featTitleTagHtml 逐字一致——右栏标题标签统一用 FEAT_TAG 默认胶囊配色，
  // AI 四字标签不再走 .is-new 中性灰，避免浅色主题下只剩裸文字。
  const t = w.featTag && w.featTag.text ? w.featTag : null;
  const ai = t ? '' : validFeatAiText(w.featAiTag);
  const text = t ? t.text : ai;
  if (!text) return '';
  const c = featuredTagCss();
  const tip = t ? 'AI 生成的短标签' : 'AI 根据作品详情生成的四字标签';
  return '<span class="feat-reason feat-title-tag" style="color:' + c.color + ';background:' + c.bg + ';border-color:' + c.border + '" title="' + tip + '">' + seo.esc(text) + '</span>';
}
// 2026-11-25 三改：数据行文案与 app.js 的 featCardHtml 同步压成「次 / 人」，
// 首屏直出和接管后的 DOM 必须逐字一致，窄卡两三位数加收藏数才不会顶到边框。
// 精选卡作者行：与 app.js featAuthorHtml 同一套 DOM（首字头像 + 昵称），
// 直出和接管后逐字一致，避免首屏闪一下。匿名作品显示「匿名」，不猜作者身份。
function ssrFeatAuthorHtml(w) {
  const name = w.anonymous ? '匿名' : (w.authorName || w.author || '');
  return '<span class="feat-author" title="作者 ' + seo.esc(name) + '">' + ssrAvaChip(w)
    + '<span class="fa-name">' + seo.esc(name) + '</span></span>';
}
function ssrFeatCard(w, i) {
  const esc = seo.esc;
  // 前 4 张跟 <head> 的 preload 配套：preload 已经把它们下载好了，这里必须 eager，
  // 否则 lazy 会让浏览器等到临近视口才解码，等于白 preload（2026-11-25）。
  // 其余 16 张继续 lazy：手机上「本周精选」整块 display:none，隐藏容器里一张都不拉。
  const imgLoad = i < 4 ? ' loading="eager" fetchpriority="high"' : ' loading="lazy"';
  return '\n      <div class="featured-card" data-id="' + esc(w.id) + '" role="button" tabindex="0">'
    + '<span class="feat-no">' + (i + 1) + '</span>'
    // 2026-12-02：与前端 cardHtml 同步补 width/height（预留宽高比降 CLS，不改视觉）。
    + '<img src="' + esc(ssrImgUrl(w.thumb, 400)) + '" srcset="' + esc(ssrImgSet(w.thumb)) + '" sizes="(max-width: 640px) 45vw, 240px" alt="' + esc(w.title) + '" width="800" height="600"' + imgLoad + ' />'
    + '<div class="feat-sub">' + ssrFeatReasonHtml(w) + ssrFeatAuthorHtml(w) + '</div>'
    + '<div class="featured-body">'
    // 2026-12-04d 名字/一句话分两行：第一行 titleName 回落 title，第二行 titleTag 回落 featLine → introText。
    // title 属性（hover 提示）仍给完整标题，不丢信息。2026-12-17：名字包 .feat-name，标题后补右栏 AI 短标签。
    + '<div class="featured-title" title="' + esc(w.title) + '"><span class="feat-name">' + esc(w.titleName || w.title) + '</span>' + ssrFeatTitleTagHtml(w) + '</div>'
    + (((w.titleTag || w.featLine || w.introText)) ? '<div class="featured-intro">' + esc(w.titleTag || w.featLine || w.introText) + '</div>' : '')
    + '<div class="featured-meta" title="累计：详情页被打开 ' + (w.pvAll || 0) + ' 次，共 ' + (w.uvAll || 0) + ' 位访客打开过（同一人只算 1 个，作者本人打开不计）">'
    + '<span class="fm-i" title="累计被打开的次数：同一个人反复打开也会累加"><span class="ico s-ico">' + Icons.icon('eye') + '</span>' + (w.pvAll || 0) + ' 次</span>'
    + '<span class="fm-i" title="累计有多少人打开过：同一个人只算 1 个，作者本人打开不计"><span class="ico s-ico">' + Icons.icon('person') + '</span>' + (w.uvAll || 0) + ' 人</span>'
    + ((w.favs || 0) > 0 ? '<span class="fm-i fm-fav" title="被收藏次数"><span class="ico s-ico">' + Icons.icon('star') + '</span>' + w.favs + '</span>' : '')
    + '</div></div>'
    + '<span class="feat-arrow"><span class="ico">' + Icons.icon('arrowout') + '</span></span>'
    + '</div>';
}
// 直出用的精简行（够 featCardHtml 画，不含详情/链接等大字段）：20 条约 4KB，gzip 后 1KB 出头
// 2026-12-17 性能：匿名访客（user 为 null）的精选直出与「是谁」无关、没有屏蔽过滤，30 件作品
// 每件算一次 publicWork，实测 20~70ms；缓存 30 秒。登录用户带自己的屏蔽/过滤口径，不缓存。
let featBootMemo = { at: 0, en: false, rows: null };
function featuredBootRows(user) {
  const enNow = isEnNow();
  if (!user && featBootMemo.rows && featBootMemo.en === enNow && Date.now() - featBootMemo.at < 30000) return featBootMemo.rows;
  const rows = featuredBootRowsBuild(user);
  if (!user) featBootMemo = { at: Date.now(), en: enNow, rows };
  return rows;
}
function featuredBootRowsBuild(user) {
  const agg = weekAgg(FEATURED_DAYS);   // 精选窗口 14 天（2026-11-27），与 /api/featured 同口径
  return featuredDayList(agg, user).map(r => {
    const pw = publicWork(r.w, user);
    return {
      id: pw.id, title: pw.title, thumb: pw.thumb,
      // 2026-12-04d 名字/一句话分开下发：卡片第一行用 titleName（纯名字），
      // 第二行优先 titleTag（作者手填的一句话简介），都没有才回落正文摘要。
      // 之前第一行用完整 title（名字+一句话挤一起）、第二行用 featLine（正文首句），
      // 站长指出层级不对。/api/featured 走 publicWork 本来就带这两个字段，这里补直出。
      titleName: pw.titleName || '', titleTag: pw.titleTag || '',
      // 简介：精选卡那一行只放得下一行（CSS line-clamp:1，约 16~18 字），
      // 直出时按 48 字截断就够（多出来的必然被裁掉），20 张卡能省下近 8KB HTML。
      // app.js 接管时保留这段 DOM 不重画，所以截断与不截断在屏幕上完全一样。
      introText: truncateText(pw.introText || '', 48),
      // 精选卡改吃首句摘要（服务端直出就得带，接管时才不会退回 48 字截断版）
      featLine: pw.featLine || '',
      pvAll: r.pvAll, uvAll: r.uvAll, favs: pw.favs || 0,
      anonymous: !!pw.anonymous, author: pw.author || '', authorName: pw.authorName || '',
      createdAt: r.w.createdAt, featReason: featuredReasonOf(r, agg), featManual: !!r.manual,
      featFresh: featuredFreshOf(r, agg, featuredTopWhy(r)),
      featTag: featuredTagOf(r.w.id), featAiTag: featAiTagOf(r.w)
    };
  });
}
// 首屏叠层卡混合池（2026-11-27 起，2026-12-12 扩到九类）：作品混在一起轮播，20 秒换一批。
//   · self —— 作者用灯火买的 hero 位（付费自荐），角标「自荐」，曝光/点击照常扣额度；
//   · rec  —— 「猜你喜欢」：11-27 加入、12-12 撤出首屏（挪到随便逛逛最前面几张）。池子里不再有这一类，
//             heroRecWorks 现在只服务 /api/hero/recommend 与随便逛逛；
//   · cert —— 后台标了注册有佣金的（CPA / CPA+CPS），角标「企业认证」，纯展示不计费；
//   · peak —— 高光榜前 20（综合分口径），角标「高光榜前20」，纯展示不计费；
//   · weekhot —— 七日飙升前 15（全站近 7 日增量榜），角标「七日飙升」，12-11 站长加；
//   · all    —— 总榜前 30（累计），角标「总榜」，12-11 站长加；
//   · month  —— 30日榜前 20（近 30 天上架），角标「30日榜」，12-11 站长加；
//   · week   —— 周榜前 10（近 7 天上架），角标「周榜」，12-11 站长加；
//   · monthhot —— 30日飙升前 20（全站近 30 日增量榜），角标「30日飙升」，12-12 站长加。
// 12-11 站长口径：原来的自荐/猜你喜欢/企业认证/优秀作品都保留，四类榜单是「追加」不是替换。
// 作品快照都用 publicWork 取最小字段，跟 featuredBootRows 一个口径；付费自荐另带 adId
// 让前端走 adTrack 曝光/点击埋点。每次请求现洗牌（Fisher-Yates），刷新就换一副牌——
// 站长 2026-11-26 拍板「每次刷新重洗、完全等概率」，刻意不按日期做种子，也不给自荐保底格。
// 去重：同一件作品被多类命中时只留一次，优先级 self > rec > cert > peak > 四类榜单（付费的别被
// 免费层盖掉角标，个性化卡也别被公共标签吃掉——不然站长看不出猜你喜欢有没有生效）。
// ---------- 首屏「猜你喜欢」（2026-11-27，12-11 改准）----------
// 跟「随便逛逛」共用一套口味画像（expoData.users[key].taste），这边只读不写：
// 登录取 u:<id> 的画像 + 服务端点赞/收藏；未登录取本机 v:<vid> 的画像 + 浏览器送来的已赞/收藏/搜索词。
// 2026-12-11 站长定的口径：搜索/访问都算分，但「攒够分才算喜欢」——单次搜一个词、
// 单次点开一件作品都只是弱信号，不该直接把那类作品全当偏好推给他。
// 做法：每类标签有自己的过线分（HERO_LIKE_MIN），画像里累加，只有过线的标签才参与推荐打分；
// 收藏/点赞是明确正反馈，一次就顶过线；泛词（免费 / AI）继续用 RELATED_KW_SKIP 排除。
// 「真喜欢」过线分（2026-12-11 站长定）：画像里每类标签累加，够线才拿去猜你喜欢。
// 单次详情点击 cats+1 / types+0.4 / kws+0.3、单次搜索词 kws+0.3，都够不到线——
// 所以「搜一次」「点一下」不会立刻把那类作品霸屏；同类点第二三次、或搜完又点开，才过线。
// 收藏/点赞走强信号（见下面 heroTasteOfWork 的 1.6），一次即过 cats 线。
// 阈值略低于「两次累加」的整数值，避开浮点衰减尾差（0.4+0.4 落盘是 0.79999998，
// 卡在 0.8 会把「点两次」误挡掉）。cats 两次=2、kws 两次=0.6，都留一点余量。
const HERO_LIKE_MIN = { cats: 1.6, types: 0.75, kws: 0.55 };
// 2026-12-12 站长反馈「猜你喜欢有跟没有一样，推的完全不想点」——查下来不是门槛高低的问题：
// 分类只有 13 个（职场办公一件就装 148 件，占 24%），点两次同分类就过线，然后整个分类上百件
// 全部同分，同分只能按赞+藏排 —— 推出来的其实是「你最近碰过的那个分类里最热的 5 件」。
// 所以光提分数没用（分数再高还是同分），这里加两道：
//   ① 资格闸：分类过线只是「有资格」，还必须命中至少一个过线关键词、或两个过线形态，才进候选；
//      只有分类一条线的（浅用户）直接不出卡，宁可不猜。
//   ② IDF 折扣：被 60 件共用的词（站里「游戏」63 件、「小程序」59 件）权重自动打折，
//      只有几件共用的精确词给足权重，通用词再也没法靠命中数量压过精确词。
// 数量上不再硬凑 5 条：够线几条出几条，0 条就是 0 条。
const HERO_REC_CAT_MIN = 2.0;   // 分类要 2 次行为（2 次点开 / 1 点 1 藏）才算有资格
const HERO_REC_KW_MIN = 0.55;   // 关键词沿用画像过线分，两个维度必须各自过线
const HERO_REC_FRONT = 3;       // 随便逛逛最前面放几张
// 标签覆盖率 60 秒缓存：一件作品改标题/标签不频繁，没必要每次取卡都全站扫一遍。
let heroCoverCache = { at: 0, n: -1, en: false, cats: {}, types: {}, kws: {} };
function heroTagCoverage() {
  const now = Date.now();
  const en = isEnNow();
  if (heroCoverCache.at && now - heroCoverCache.at < 60000 && heroCoverCache.n === works.length && heroCoverCache.en === en) return heroCoverCache;
  const cats = {}, types = {}, kws = {};
  const inc = (bag, k) => { bag[k] = (bag[k] || 0) + 1; };
  for (const w of visibleWorks()) {
    new Set(catsOf(w)).forEach(c => inc(cats, c));
    new Set(typesOf(w)).forEach(y => inc(types, y));
    new Set(keyWordsOf(w)).forEach(k => {
      const kk = String(k).toLowerCase();
      if (!RELATED_KW_SKIP.includes(kk)) inc(kws, kk);
    });
  }
  heroCoverCache = { at: now, n: works.length, en, cats, types, kws };
  return heroCoverCache;
}
// 1/log2(2+n)：独有标签≈0.5、3 件共用 0.45、63 件共用 0.17，最低钳到 0.15 不归零。
const heroIdf = n => Math.max(0.15, 1 / Math.log2(2 + Math.max(0, Number(n) || 0)));
function heroEmptyTaste() { return { cats: {}, types: {}, kws: {}, q: [] }; }
function heroMergeTaste(dst, src, scale) {
  if (!src || typeof src !== 'object') return;
  for (const field of ['cats', 'types', 'kws']) {
    const bag = src[field];
    if (!bag || typeof bag !== 'object') continue;
    for (const k of Object.keys(bag)) {
      const v = Number(bag[k]);
      if (!isFinite(v) || v <= 0) continue;
      const key = field === 'kws' ? String(k).toLowerCase() : String(k);
      dst[field][key] = (dst[field][key] || 0) + v * scale;
    }
  }
}
function heroTasteOfWork(dst, w, scale) {
  if (!w) return;
  catsOf(w).forEach(c => { dst.cats[c] = (dst.cats[c] || 0) + scale; });
  typesOf(w).forEach(y => { dst.types[y] = (dst.types[y] || 0) + 0.4 * scale; });
  keyWordsOf(w).forEach(k => {
    const kk = String(k).toLowerCase();
    if (RELATED_KW_SKIP.includes(kk)) return;
    dst.kws[kk] = (dst.kws[kk] || 0) + 0.3 * scale;
  });
}
function heroRecTaste(user, local) {
  const t = heroEmptyTaste();
  if (user && user.id) {
    // 登录：服务端行为。画像只从「点开详情」学，再叠收藏与点赞（都是明确的正反馈，一次就过线）。
    const key = 'u:' + user.id;
    const ur = expoData.users[key];
    heroMergeTaste(t, ur && ur.taste, 1);
    for (const id of (Array.isArray(user.favs) ? user.favs : []).slice(0, 40)) {
      heroTasteOfWork(t, works.find(w => w && w.id === id), 1.6);
    }
    let n = 0;
    for (const id of Object.keys(likeDedup || {})) {
      if (n >= 40) break;
      if ((likeDedup[id] || {})[key] !== 1) continue;
      heroTasteOfWork(t, works.find(w => w && w.id === id), 1.6);
      n++;
    }
  } else {
    // 未登录：本机行为。服务端按 vid 记过看过哪些、口味是什么；已赞/收藏/搜索词只在浏览器里，
    // 由前端随请求送来。搜索词只记一个很低的弱信号（+0.3），单个词攒不过 kws 的 0.6 线——
    // 必须反复搜同类词或搜完又点开作品才过线，避免「搜一次就霸屏」。这里不写任何状态，纯读。
    // 2026-12-12：local.key 允许调用方直接给本机人键（随便逛逛的 v:<vid> / d:<deviceId>），
    // 这样小程序和网页未登录共用同一套判断，不用为了一个字母特判。
    const key = (local && local.key) || (local && local.vid ? 'v:' + local.vid : '');
    const ur = key ? expoData.users[key] : null;
    heroMergeTaste(t, ur && ur.taste, 1);
    if (local) {
      for (const id of (local.like || []).slice(0, 40)) {
        heroTasteOfWork(t, works.find(w => w && w.id === id), 1.6);
      }
      for (const id of (local.fav || []).slice(0, 40)) {
        heroTasteOfWork(t, works.find(w => w && w.id === id), 1.6);
      }
      // 搜索词不走 kws 桶：它分散在多个词上、每词才 +0.3，各自过不了线会被删光。
      // 单独存 t.q，在 heroRecWorks 里按「一个作品命中≥2个搜过的词」才算数（见打分处）。
      for (const q of (local.q || []).slice(0, 8)) {
        const k = String(q).trim().toLowerCase();
        if (k && k.length <= 20 && !RELATED_KW_SKIP.includes(k) && !t.q.includes(k)) t.q.push(k);
      }
    }
  }
  // 过线闸（2026-12-11）：先砍掉没攒够分的标签，再按权重留前 N 个。
  // 单次浏览/单次搜索都在这里被挡下——这正是「搜一次/点一下不算喜欢」的落点。
  for (const field of ['cats', 'types', 'kws']) {
    const bag = t[field], min = HERO_LIKE_MIN[field];
    for (const k of Object.keys(bag)) if (bag[k] < min) delete bag[k];
  }
  for (const field of ['cats', 'types', 'kws']) {
    const bag = t[field], keys = Object.keys(bag);
    if (keys.length <= TASTE_LABEL_CAP) continue;
    keys.sort((a, b) => bag[b] - bag[a]);
    for (const k of keys.slice(TASTE_LABEL_CAP)) delete bag[k];
  }
  return t;
}
// 取 N 件最对味的作品：标签命中分越高越靠前，同分挑互动多的，再按 id 定死，刷新不跳。
// 只做只读筛选：屏蔽 / 下架 / 涉币 / 站长标了不推荐 / 作者自己 / 调用方带来的重复件一律不进。
// 2026-12-12 重写打分（见 HERO_REC_CAT_MIN 上方注释）：分类过线只是资格，还必须有关键词/形态佐证；
// 标签权重乘 IDF，通用词不再霸榜。够几条给几条，不再硬凑 limit。
function heroRecWorks(user, limit, local, exclude) {
  if (!limit) return [];
  const t = heroRecTaste(user, local);
  const hasQ = Array.isArray(t.q) && t.q.length >= 2;
  if (!Object.keys(t.cats).length && !Object.keys(t.types).length && !Object.keys(t.kws).length && !hasQ) return [];
  const blocked = blockedIds(user), authors = blockedAuthorSet(user);
  const ex = exclude instanceof Set ? new Set(exclude) : (exclude ? new Set(exclude) : new Set());
  // 已经点开过 / 发过的别再当「猜你喜欢」推一遍：这是口味画像之外那份 ids 名单的唯一用途。
  const personKey = user && user.id ? 'u:' + user.id : ((local && (local.key || (local.vid && 'v:' + local.vid))) || '');
  const person = personKey ? expoData.users[personKey] : null;
  if (person && Array.isArray(person.ids)) person.ids.forEach(id => ex.add(String(id)));
  const cover = heroTagCoverage();
  const scored = [];
  // 2026-12-14 英文面：猜你喜欢也只从英文作品里挑
  for (const w of enList(visibleWorks())) {
    if (!w || w.crypto || expoNoRec(w.id) || ex.has(w.id)) continue;
    if (blocked.has(w.id) || authors.has(w.author)) continue;
    if (user && user.id && w.userId && w.userId === user.id) continue;
    // 三个维度各自先过自己的线，没过的维度一分都不给——这也是「一次点击不算喜欢」的落点。
    const catHit = catsOf(w).filter(c => (t.cats[c] || 0) >= HERO_REC_CAT_MIN);
    const typeHit = typesOf(w).filter(y => (t.types[y] || 0) >= HERO_LIKE_MIN.types);
    const kwHit = keyWordsOf(w).map(k => String(k).toLowerCase())
      .filter(k => !RELATED_KW_SKIP.includes(k) && (t.kws[k] || 0) >= HERO_REC_KW_MIN);
    // 资格闸：分类够 + 至少一个具体词（或两个形态）；跨分类但两个具体词都对得上也算。
    if (!((catHit.length && (kwHit.length || typeHit.length >= 2)) || kwHit.length >= 2)) continue;
    let score = 0, exact = 0;
    catHit.forEach(c => { score += (t.cats[c] || 0) * heroIdf(cover.cats[c]); });
    typeHit.forEach(y => { score += (t.types[y] || 0) * 0.5 * heroIdf(cover.types[y]); });
    kwHit.forEach(k => { score += (t.kws[k] || 0) * heroIdf(cover.kws[k]); exact += (t.kws[k] || 0); });
    // 搜索词（2026-12-11）：搜一个词命中一件作品只加 0.3，不够单独入选；
    // 同一件作品命中 2 个以上搜过的词，才给 0.3×命中数的加分——搜得越具体越对味。
    // 必须命中 ≥2 个词才算，避免「搜一次某个词就把它全是霸屏」。
    if (hasQ) {
      let hitQ = 0;
      for (const k of keyWordsOf(w)) {
        const kk = String(k).toLowerCase();
        if (t.q.includes(kk)) hitQ++;
      }
      if (hitQ >= 2) score += 0.3 * hitQ;
    }
    if (score > 0) scored.push({ w, score, exact });
  }
  // exact 当二级键：同样是「分类对上了」，命中关键词更硬的那几件排前面，
  // 不再让同分时直接掉回「赞+藏」的热度榜（那正是以前推得莫名其妙的原因）。
  scored.sort((a, b) =>
    b.score - a.score
    || b.exact - a.exact
    || ((b.w.likes || 0) + (b.w.favs || 0)) - ((a.w.likes || 0) + (a.w.favs || 0))
    || String(a.w.id).localeCompare(String(b.w.id)));
  return scored.slice(0, limit).map(x => x.w);
}
// 卡片行结构只有这一处：SSR 直出、登录混池、未登录接口三边共用，免得改了一处另一处角标/简介对不上。
function heroRowOf(w, user, kind, extra) {
  const p = publicWork(w, user);
  const vr = workVisits[w.id] || {};
  return {
    // 2026-12-14 根治首屏简介：名字 / 一句话分别下发（与本周精选同口径），卡片第一行放名字、
    // 第二行放 titleTag；titleTag 为空的旧件回落 featLine/cardDesc，仍显示不出就不渲染那行。
    id: p.id, title: p.title, titleName: p.titleName || p.title || '', titleTag: p.titleTag || '', thumb: p.thumb,
    desc: p.featLine || p.cardDesc || '',
    // 2026-12-14 站长：卡片第二行要「上架多少天，多少人看过」。createdAt 就是上架时刻（定时件同上架日），
    // 与榜单 workAgeText 同口径；SSR / 兜底接口都发这个字段，前端不再自己猜日期。
    createdAt: w.createdAt,
    pvAll: vr.pv || 0, uvAll: Object.keys(vr.uv || {}).length,
    // 首帧直接下发文案，JS 接管只读不重算，跨天瞬间也不会闪成差 1 天。
    metaText: heroMetaText({ createdAt: w.createdAt, pvAll: vr.pv || 0, uvAll: Object.keys(vr.uv || {}).length }),
    kind,
    ...(extra || {})
  };
}
// 首屏榜单池（2026-12-11 站长）：从各榜取头部的作品混进首屏轮播。排名口径必须与 /api/rank 一致，
// 所以这里抽一个「取某榜前 N 件」的只读函数，和榜单页共用同一套过滤/打分，避免两处口径漂移。
// 只挑作品对象，不写任何榜单状态（不登记冠军 / 不刷新高光名册 / 不落盘），纯展示位。
// period: weekhot=七日飙升（全站近 7 日增量）、monthhot=30日飙升（全站近 30 日增量，12-12 加）、
//          all=总榜（累计）、month=30日榜（近 30 天上架）、week=周榜（近 7 天上架）；
//          by 固定 hot（综合），与用户确认的口径一致。
function heroBoardTop(period, limit, user, blocked, authors) {
  // 日榜（2026-12-11 站长）：口径与 /api/rank?period=day&by=hot 完全一致——当天有新增数据才上榜，
  // 取前三混进首屏，角标「日榜第N」。dailyRankRows/bjDay 都是本文件顶层函数声明，这里可直接调。
  if (period === 'day') {
    return dailyRankRows(bjDay(), 'hot')
      .filter(r => r.w && isVisible(r.w) && !r.w.crypto && !expoNoRec(r.w.id)
        && !blocked.has(r.w.id) && !authors.has(r.w.author)
        && !(user && user.id && r.w.userId && r.w.userId === user.id))
      .slice(0, limit).map(r => r.w);
  }
  const days = period === 'weekhot' || period === 'week' ? 7 : period === 'month' ? 30 : 36500;
  const since = Date.now() - days * 86400000;
  // 飙升榜两窗口：weekhot 近 7 日、monthhot 近 30 日（12-12 加），与 /api/rank 的 weekAgg(hotWinDays) 同口径。
  const agg = period === 'weekhot' ? weekAgg() : period === 'monthhot' ? weekAgg(30) : null;
  const hotMemo = new Map();
  const hotOf = w => {
    if (!hotMemo.has(w.id)) hotMemo.set(w.id, weekHotScore(w, agg));
    return hotMemo.get(w.id);
  };
  const pool = works.filter(w =>
    isVisible(w) && !listExcluded(w.id) && !w.crypto && !expoNoRec(w.id) && !blocked.has(w.id) && !authors.has(w.author)
    && !(user && user.id && w.userId && w.userId === user.id)
    && ((period === 'weekhot' || period === 'monthhot') ? weekHotActive(w, agg) : new Date(w.createdAt).getTime() >= since));
  pool.sort((a, b) => {
    if (period === 'weekhot' || period === 'monthhot') return hotOf(b) - hotOf(a) || new Date(b.createdAt) - new Date(a.createdAt);
    // 总榜综合排序套新作/更新加成，与 /api/rank 的 period=all&by=hot 分支逐字一致
    if (period === 'all') {
      const sb = score(b) * newBoostFactor(b) * updateBoostFactor(b);
      const sa = score(a) * newBoostFactor(a) * updateBoostFactor(a);
      return sb - sa || new Date(b.createdAt) - new Date(a.createdAt);
    }
    // 新作7日/30日榜：与 /api/rank 同口径按日均排（2026-12-12），首屏角标写的「第N」必须和榜单对得上
    if (period === 'week') return weekDailyOf(b) - weekDailyOf(a) || new Date(b.createdAt) - new Date(a.createdAt);
    if (period === 'month') return monthDailyOf(b) - monthDailyOf(a) || new Date(b.createdAt) - new Date(a.createdAt);
    return RANK_BY.hot(a, b) || new Date(b.createdAt) - new Date(a.createdAt);
  });
  return pool.slice(0, limit);
}
// 首屏轮播池（2026-12-17 性能）：heroShowcaseRows 每次请求要把六张榜各算一遍 + 60 来件 publicWork，
// 实测 180~700ms，占首页 SSR（不用缓存时 ~0.35-0.45s）的六成以上。池子只跟「当前用户 + 语言」有关
// （匿名访客都同一份；登录用户带自己的屏蔽/过滤口径），与访客本机无关。缓存 20 秒；命中时只把
// 缓存行复制一份再洗牌 —— 每次刷新照样换一副牌，「每次请求重洗」的口径不变，洗牌不动缓存本体。
const HERO_POOL_MEMO_MS = 20000;
let heroPoolMemo = new Map();   // key -> { at, rows }
function heroShowcaseRows(req) {
  const user = currentUser(req);
  const key = (user && user.id ? 'u:' + user.id : 'anon') + (isEnNow() ? '|en' : '');
  const now = Date.now();
  let hit = heroPoolMemo.get(key);
  if (!hit || now - hit.at > HERO_POOL_MEMO_MS) {
    hit = { at: now, rows: heroShowcasePoolBuild(req) };
    if (heroPoolMemo.size >= 64) heroPoolMemo.clear();   // 防内存长尾：超过 64 个键整表清空重建
    heroPoolMemo.set(key, hit);
  }
  const rows = hit.rows.slice();
  for (let i = rows.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const t = rows[i]; rows[i] = rows[j]; rows[j] = t;
  }
  return rows;
}
function heroShowcasePoolBuild(req) {
  const user = currentUser(req);
  // 角标优先级（2026-12-13 定，12-14 站长调整 cert）：
  // 2026-12-14：企业认证降到倒数第二，只压「自荐」和「猜你喜欢」——它是佣金标记、不是成绩，
  // 不该盖过榜单/高光名次；「自荐」仍是倒数第一兜底（付费位只在不带任何成绩标记时才显示角标）。
  // 其余种类维持原有先后（日榜 > 高光榜 > 七日飙升 > 总榜 > 30日榜 > 7日榜 > 30日飙升）。
  // rec（猜你喜欢）12-12 已从首屏池撤掉，表里留着只为兼容旧缓存，实际倒数第一仍是自荐。
  // 同一件作品只出一枚角标，取优先级最高的一枚；自荐的埋点/外链字段与角标解耦，见下方 biz。
  const BADGE_PRIORITY = {
    day: 100, peak: 90, weekhot: 85, all: 80, month: 75, week: 70, monthhot: 65,
    cert: 20, self: 10, rec: 5
  };
  const seen = new Map();   // id -> row
  const add = (w, kind, extra) => {
    // 2026-12-14 英文面：首屏轮播池（自荐/认证/各榜单）统一只收英文作品，入口这一闸挡住所有 kind
    if (!w || !isVisible(w) || listExcluded(w.id) || (isEnNow() && !isEnWork(w))) return;
    const ex = extra || {};
    const prev = seen.get(w.id);
    if (!prev) { seen.set(w.id, heroRowOf(w, user, kind, ex)); return; }
    // 付费自荐的埋点 adId / 外链 url 与「显示哪枚角标」无关，谁胜出都得留住，
    // 否则角标让给榜单后，这条推广位的曝光统计和作者外链跳转就一起坏了。
    const biz = {
      adId: prev.adId || ex.adId || '',
      extUrl: prev.extUrl || ex.extUrl || false,
      url: prev.url || ex.url || ''
    };
    if ((BADGE_PRIORITY[prev.kind] || 0) >= (BADGE_PRIORITY[kind] || 0)) {
      // 现有角标更优先（或同级先到为准）：角标不动，只补商业字段
      if (prev.adId !== biz.adId || prev.url !== biz.url || prev.extUrl !== biz.extUrl) Object.assign(prev, biz);
      return;
    }
    // 新角标更优先：换角标（kind/rank 走 ex），商业字段照旧保留
    seen.set(w.id, Object.assign(heroRowOf(w, user, kind, ex), biz));
  };
  // 1) 付费自荐：activeAds 已经过了额度 / 到期 / 目标可见 / 产品位商业位拆分四道闸，
  //    这里只挑 hero 槽位；站长代投和作者自投同池同规则（不像 list-first 那样独占排队）。
  //    add 已改成按 BADGE_PRIORITY 选角标，先 add 自荐不再保证它占角标——同时上榜的作品
  //    角标会让给榜单名次，但 adId / 外链由 add 里的 biz 独立保住，推广统计和跳转不受影响。
  activeAds().filter(a => a.slot === 'hero').forEach(a => {
    const w = a.workId && works.find(x => x.id === a.workId);
    add(w, 'self', { adId: a.id, extUrl: !!a.extUrl, url: a.extUrl ? adUrlOf(a.url) : '' });
  });
  // 2) 「猜你喜欢」已从首屏撤掉（2026-12-12 站长）：首屏是黄金位，一张卡都不该是"猜的"；
  //    猜错一次就是白占一整格，用户连点的欲望都没有。改由随便逛逛最前面几张承接，
  //    那边本来就是「逛」，猜错成本低，而且 CTR 直接记进随便逛逛的曝光/点击看板，好坏可衡量。
  //    不要再往这里加回 rec：前端 loadHeroRecs 已同步删除，加了也没人补匿名访客那几张。
  const blocked = blockedIds(user), authors = blockedAuthorSet(user);
  // 3) 日榜前三（2026-12-11 站长）：角标「日榜第N」，与 /api/rank?period=day&by=hot 同口径。
  //    角标归属现由 BADGE_PRIORITY 定（day 权重最高），不再看 add 先后：日榜冠军即便同时挂企业认证、
  //    高光榜前20 或付费自荐，也照旧显示「日榜第N」；自荐的商业字段由 add 里的 biz 独立保留。
  //    heroBoardTop 已按榜内顺序返回，索引即名次；extra.rank 落到 row 上给 SSR / 前端画角标。
  heroBoardTop('day', 3, user, blocked, authors).forEach((w, i) => add(w, 'day', { rank: i + 1 }));
  // 4) 注册有佣金的作品（CPA / CPA+CPS）：与限时任务、后台「只看注册有佣金」同一个口径。
  //    2026-11-27 补 expoNoRec：站长标了「不推荐」的件不能借企业认证角标绕回首屏——
  //    「不推荐就是全站推荐位里的隐形人」（11-13 口径），rec 那条路已滤，cert 别成后门。
  works.filter(w => (w.commissionType === 'CPA' || w.commissionType === 'mixed') && isVisible(w) && !listExcluded(w.id) && !w.crypto && !expoNoRec(w.id))
    .forEach(w => add(w, 'cert'));
  // 5) 高光榜前 20：与 /api/rank?period=peak&by=hot 同口径（最佳 7 天窗口、综合分降序）。
  //    peakWindowOf 走 60s 缓存的 peakAgg，首页每次重算 20 件的排序可以接受；
  //    涉币作品不进（榜单口径），作者自己屏蔽的人也不推给他。
  //    2026-11-27 补 expoNoRec：同 cert，榜单归榜单，首屏推荐位不收「不推荐」的件；
  //    /api/rank 榜单页本身不动（那是公开成绩单，不是推荐位）。
  const peak = works.filter(w => isVisible(w) && !listExcluded(w.id) && !w.crypto && !expoNoRec(w.id) && !blocked.has(w.id) && !authors.has(w.author))
    .map(w => ({ w, win: peakWindowCached(w, 'hot') }))   // 2026-12-17：原调 peakWindowOf 每次请求给全站 861 件重算滑窗，是首页 SSR 最慢的一段
    .filter(x => x.win)
    .sort((a, b) => peakCmpBy(b.win, a.win, 'hot') || new Date(b.w.createdAt) - new Date(a.w.createdAt))
    .slice(0, 20);
  // 2026-12-14：角标带上榜内名次，i+1 与高光榜页顺序一致（同一份 peakCmpBy 排序）。
  peak.forEach((x, i) => add(x.w, 'peak', { rank: i + 1 }));
  // 6) 榜单头部（2026-12-11 站长，12-12 加 monthhot）：七日飙升 15 / 总榜前 30 / 30日榜前 20 / 周榜前 10 / 30日飙升 20，
  //    与上面几类同池去重，角标按 BADGE_PRIORITY 取最高的一枚（同名次榜取先 add 的那个），
  //    付费自荐的作品若也在榜上，这里显示的会是榜单名次而不是「自荐」。
  //    四条共用 heroBoardTop，与 /api/rank 同一套口径；这里传现成的 blocked/authors 免得重复算。
  //    2026-12-11 站长追加：榜单角标带上榜内名次（第N）。
  heroBoardTop('weekhot', 15, user, blocked, authors).forEach((w, i) => add(w, 'weekhot', { rank: i + 1 }));
  heroBoardTop('all', 30, user, blocked, authors).forEach((w, i) => add(w, 'all', { rank: i + 1 }));
  heroBoardTop('month', 20, user, blocked, authors).forEach((w, i) => add(w, 'month', { rank: i + 1 }));
  heroBoardTop('week', 10, user, blocked, authors).forEach((w, i) => add(w, 'week', { rank: i + 1 }));
  // 12-12 站长：30日飙升前 20 也接进首屏（原漏接），角标「30日飙升第N」，与榜单页同口径。
  heroBoardTop('monthhot', 20, user, blocked, authors).forEach((w, i) => add(w, 'monthhot', { rank: i + 1 }));
  return Array.from(seen.values());   // 洗牌交给 heroShowcaseRows 在缓存副本上做
}
// GET /api/hero/pool（2026-12-12）：整页打开的是 /rank、/w/ 等非首页 SSR 页时，服务端不下发
// #dm-boot / BOOT.heroPool，前端切回首页只能异步补池。原来补的是 /api/featured（本周精选），
// 没有 kind/rank 字段，首屏卡上的「日榜第N / 30日榜第N」角标就整批消失（站长 12-12 反馈）。
// 这里直接回 heroShowcaseRows，跟 SSR 的 BOOT.heroPool 同一份混合池，角标/名次一条不差。
// 只读展示位，不写榜单状态、不落盘；结果缓存 60 秒，避免切页来回刷时反复算五张榜。
let heroPoolCache = { at: 0, key: '', list: [] };
app.get('/api/hero/pool', (req, res) => {
  const user = currentUser(req);
  // 2026-12-14 英文面：缓存键必须带语言，否则英文请求拿到中文池（或反过来）
  const key = (user ? String(user.id) : 'anon') + (isEnReq(req) ? '|en' : '');
  if (Date.now() - heroPoolCache.at < 60000 && heroPoolCache.key === key && heroPoolCache.list.length) {
    return res.json({ ok: true, cached: true, list: heroPoolCache.list });
  }
  const list = heroShowcaseRows(req);
  heroPoolCache = { at: Date.now(), key, list };
  res.json({ ok: true, list });
});
// GET /api/hero/recommend（2026-11-27）：未登录访客的首屏「猜你喜欢」取卡。
// 只读接口：不写画像 / 不记已看 / 不动作品统计，限流也静默降级成空列表，别弹错给用户看。
// 前端带来的 exclude 是首屏池里已有的 id，接口这层再排一次，保证补进来的都是新卡。
app.get('/api/hero/recommend', (req, res) => {
  const size = Math.max(1, Math.min(5, Number(req.query.size) || 5));
  const vid = /^[A-Za-z0-9_-]{8,40}$/.test(String(req.query.vid || '')) ? String(req.query.vid) : '';
  // 按 vid 限流而不是 IP：公司 / 校园共享出口下按 IP 会把整楼的人一起掐掉。
  if (!rateLimit('hero-rec:' + (vid || ipKeyOf(req)), 120, 3600000)) return res.json({ ok: true, list: [] });
  const idsOf = (raw, cap) => String(raw || '').split(',')
    .map(x => String(x || '').trim()).filter(x => /^[A-Za-z0-9_-]{4,32}$/.test(x)).slice(0, cap);
  const local = {
    vid,
    like: idsOf(req.query.like, 40),
    fav: idsOf(req.query.fav, 40),
    q: String(req.query.q || '').split(',').map(x => x.trim()).filter(Boolean).slice(0, 8)
  };
  const user = currentUser(req);
  const list = heroRecWorks(user, size, local, idsOf(req.query.exclude, 40))
    .map(w => heroRowOf(w, user, 'rec'));
  res.json({ ok: true, list });
});

// 首屏叠层卡直出（2026-11-26，11-27 一批 4→5）：heroShowcaseRows 已经在 #dm-boot 里给了整个混合池，
// 但卡片 DOM 原本要等 app.js 下载解析完才画——首屏右侧会空一大块。这里把第一批 5 张
// 直接写进 #hsDeck，跟着 HTML 一起到；app.js 校验 id 一致后原地接管、不重画，换批才继续画。
// 两条铁律（同 ssrFeatCard）：结构/paint 首帧样式必须与 app.js 的 cardHtml + paint 逐字一致，
//   否则 JS 接管那一刻会闪或错位；服务端与前端的洗牌必须是同一份 BOOT.heroPool。
// 2026-12-11 扩池：新增 weekhot/all/month/week 四类榜单角标，与前端 KIND_LABEL 必须逐字一致
// 2026-12-14 站长：高光榜角标写清榜内名次（「高光榜第N」），不再用「高光榜前20」这种门槛文案；
// 名次取首屏高光池 i+1，与 /api/rank?period=peak&by=hot 同一套 peakCmpBy 排序（见 heroShowcaseRows）。
const HERO_KIND_LABEL = {
  self: '自荐', rec: '猜你喜欢', cert: '企业认证', peak: '高光榜',
  day: '日榜', weekhot: '七日飙升', all: '总榜', month: '30日榜', week: '7日榜', monthhot: '30日飙升'
};
// 2026-12-11 站长：榜单类角标写出榜内名次（第N）；2026-12-14 高光榜也进名次榜。
// 付费自荐 / 猜你喜欢 / 企业认证不是「名次榜」，保持原文案不加数字。
// 服务端与前端 04-home.js 的 badgeText 必须逐字一致，否则 JS 接管首帧会闪。
const HERO_RANKED_KINDS = { day: 1, peak: 1, weekhot: 1, all: 1, month: 1, week: 1, monthhot: 1 };
function heroBadgeText(w) {
  const base = HERO_KIND_LABEL[w.kind] || '';
  if (!base) return '';
  const rank = Number(w.rank);
  return HERO_RANKED_KINDS[w.kind] && rank > 0 ? `${base}第${rank}` : base;
}
// 2026-12-14 站长「第二行改成上架多少天，多少人看过」：与 app-src/04-home.js 的 metaText 逐字一致。
// 天数同榜单 workAgeText（createdAt=上架时刻，今天上架算 1 天）；人数优先去重的 uvAll，老数据回落到 pvAll。
function heroMetaText(w) {
  const born = Date.parse(w.createdAt || '');
  const days = born ? Math.max(1, Math.floor((Date.now() - born) / 86400000)) : 0;
  const seen = Number(w.uvAll) || Number(w.pvAll) || 0;
  return [days ? `上架 ${days} 天` : '', `${seen} 人看过`].filter(Boolean).join(' · ');
}
const HERO_COVER_TINTS = ['#f6efe3', '#eaf1ec', '#ecebf8', '#fbeef2', '#e9f4f7', '#f2ede6'];
function ssrHeroTint(id) {
  // 与 app.js setupHeroShowcase 的 tintOf 同一套哈希，同作品每帧底色一致
  let h = 7;
  for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return HERO_COVER_TINTS[h % HERO_COVER_TINTS.length];
}
function ssrHeroCardHtml(w, i) {
  const esc = seo.esc;
  // 2026-12-12 首屏改一列竖排 3 张（前一轮的 2×2 在 300px 宽里每格 136px，封面被裁窄）：
  // 首批 3 张都要在首屏，全部 eager、头张给 high 优先级；结构与前端 cardHtml 首帧逐字一致，JS 接管不闪。
  const src = ssrImgUrl(w.thumb, 400);
  const attrs = src ? ` src="${esc(src)}" srcset="${esc(ssrImgSet(w.thumb))}" sizes="(min-width: 1024px) 96px, 0px" width="800" height="600"` : '';
  const label = heroBadgeText(w);
  const badge = label ? `<span class="hs-kind hs-kind-${esc(w.kind)}">${label}</span>` : '';
  const meta = heroMetaText(w);
  // 2026-12-14 根治首屏简介：名字（titleName 回落 title）下面一句话（titleTag 回落 desc）。
  // 2026-12-14 站长：角标与名字同一行，不再单独占一行；人数/简介仍各占一行。
  // 与前端 04-home.js cardHtml 逐字一致，JS 接管首帧不闪。
  const tag = String(w.titleTag || w.desc || '').trim();
  return '<div class="hs-card"'
    + ` data-id="${esc(w.id)}" data-ad="${esc(w.adId || '')}" data-ext="${esc(w.url || '')}"`
    + ` role="button" tabindex="0"`
    + ` aria-label="打开作品：${esc(w.title)}${label ? ' · ' + label : ''}">`
    + '<div class="hs-inner">'
    + `<div class="hs-media" style="background:${ssrHeroTint(w.id)}"><img${attrs} alt="${esc(w.title)}" loading="eager"${i === 0 ? ' fetchpriority="high"' : ''} /></div>`
    + `<div class="hs-foot"><div class="hs-foot-top">${badge}<span class="hs-title">${esc(w.titleName || w.title)}</span><span class="hs-views">${esc(meta)}</span></div>${tag ? `<div class="hs-desc">${esc(tag)}</div>` : ''}</div>`
    + '</div></div>';
}

// ================= 首页主列表（随便逛逛）首屏卡直出（2026-12-23） =================
// 背景：PC 首页首屏的 LCP 元素是作品卡封面图，以前要等 app.js 下载执行 → /api/discover 往返 →
// 前端渲染三跳之后才出现（实测首卡 2.0~3.3s）。现在把第一批卡直接写进 #gallery 跟 HTML 一起来，
// 同时在 #dm-boot.wander 里带上一份与 /api/discover 完全相同的响应体：前端首屏不再请求接口，
// 直接用自己那套渲染函数覆盖这份静态卡。静态卡只是给首屏先看个准，结构对齐 app-src/03-cards-ads.js
// 的 cardHtml（匿名访客口径：无 owned / 已赞 / 已收藏态），最终以客户端渲染为准。
const SSR_HOME_CARD_N = 12;          // 静态直出几张：4 列 3 行 / 3 列 4 行，正好首屏一屏（ROWS_INITIAL=3）
const SSR_TYPE_SVG = { 'Web': 'web', 'iOS': 'ios', 'Android': 'android', 'macOS': 'mac', 'Windows': 'win', 'Linux': 'linux', '小程序': 'mini', '浏览器插件': 'ext', '机器人': 'robot', 'API': 'api' };
const SSR_PAID_LABEL = { freemium: '部分免费', freeuse: '免费能用（有付费功能）', member: '会员专享', onetime: '单篇购买', subscription: '订阅制', buyout: '一次买断', trial: '试用后付费', lamp: '灯火解锁' };
const SSR_TREND_SVG = {
  up: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 7l-8.5 8.5-5-5L2 17"/><path d="M16 7h6v6"/></svg>',
  down: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 17l-8.5-8.5 5 5L2 7"/><path d="M16 17h6v-6"/></svg>',
  flat: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12h16"/><path d="M17 9l3 3-3 3"/></svg>'
};
const SSR_GH_MEDAL = '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="9" r="6.2" fill="#e2a63c"/><path d="M10 5.2l1.15 2.33 2.57.37-1.86 1.81.44 2.56L10 11.06 7.7 12.27l.44-2.56-1.86-1.81 2.57-.37z" fill="#fff"/><path d="M7.1 14.2l-1.05 3.5 3.95-1.75 3.95 1.75-1.05-3.5" fill="#c8881d"/></svg>';
const SSR_CERT_MINI = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1l2 2h3v3l2 2-2 2v3h-3l-2 2-2-2H3v-3L1 8l2-2V3h3l2-2z" fill="#185FA5"/><path d="M5.2 8.2l2 2 3.6-4" stroke="#fff" stroke-width="1.8" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>';

// 标题拆分：口径同 app-src/03-cards-ads.js splitCardTitle（只认表单的「名字 介绍」一个空格）
function ssrCardSplitTitle(t) {
  const s = String(t || '').trim();
  const m = s.match(/^([^\s-]{1,10})\s+(.{1,20})$/);
  if (m && /[\u4e00-\u9fff]/.test(m[2][0]) && (/[\u4e00-\u9fff]/.test(m[1]) || m[1].length >= 3)) return [m[1], m[2]];
  return [s, ''];
}
// 两行文案：口径同 cardTitleLines（titleName/titleTag 优先，老数据按空格拆、第二行退摘要）
function ssrCardTitleLines(w) {
  const intro = String(w.cardDesc || w.introText || '').replace(/\s+/g, ' ').trim();
  const savedTag = String(w.titleTag || '').trim();
  if (savedTag) return [String(w.titleName || w.title || '').trim(), savedTag];
  const [name, tag] = ssrCardSplitTitle(w.title);
  return [name, tag || intro];
}
// 相对时间：口径同 cardAgeText（分钟 / 小时 / 天 / 月 / 年）
function ssrCardAgeText(iso) {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return '';
  const diff = Date.now() - t;
  if (diff < 60e3) return '刚刚';
  if (diff < 3600e3) return Math.max(1, Math.round(diff / 60e3)) + ' 分钟前';
  if (diff < 86400e3) return Math.max(1, Math.round(diff / 3600e3)) + ' 小时前';
  const days = Math.max(1, Math.round(diff / 86400e3));
  if (days < 31) return days + ' 天前';
  const months = Math.round(days / 30.44);
  if (months < 12) return months + ' 个月前';
  return Math.max(1, Math.round(days / 365.25)) + ' 年前';
}
// 卡片数据行：趋势 + 访问人数（口径同 cardStatsHtml）
function ssrCardStatsHtml(w) {
  const seg = [];
  const cur = Number(w.weekUv) || 0, prev = Number(w.weekUvPrev) || 0;
  if (cur > 0) {
    const d = cur - prev;
    if (d > 0) seg.push('<span class="stat-seg trend-seg is-up" data-cot-tip="本周 ' + cur + ' 人看过，比上周多 ' + d + ' 人" aria-label="本周 ' + cur + ' 人看过，比上周多 ' + d + ' 人"><span class="ico s-ico">' + SSR_TREND_SVG.up + '</span>+' + d + '</span>');
    else if (d < 0) seg.push('<span class="stat-seg trend-seg is-down" data-cot-tip="本周 ' + cur + ' 人看过，比上周少 ' + (-d) + ' 人" aria-label="本周 ' + cur + ' 人看过，比上周少 ' + (-d) + ' 人"><span class="ico s-ico">' + SSR_TREND_SVG.down + '</span>' + (-d) + '</span>');
    else seg.push('<span class="stat-seg trend-seg is-flat" data-cot-tip="本周 ' + cur + ' 人看过，与上周持平" aria-label="本周 ' + cur + ' 人看过，与上周持平"><span class="ico s-ico">' + SSR_TREND_SVG.flat + '</span>' + cur + '</span>');
  }
  const v = Number(w.views) || 0;
  if (v > 0) seg.push('<span class="stat-seg" title="累计被打开 ' + v + ' 次"><span class="ico s-ico">' + Icons.icon('eye') + '</span>' + v + '</span>');
  return seg.join('');
}
// 首屏静态卡（入参是 discoverCardWork 的输出，字段与客户端首屏拿到的完全一样）
function ssrHomeCardHtml(w, i) {
  const esc = seo.esc;
  const types = typesOf(w);
  const [ctName, ctIntro] = ssrCardTitleLines(w);
  const stage = ['live', 'reviewing', 'wip'].includes(w.stage) ? w.stage : 'live';
  const coming = stage !== 'live';
  const ageText = ssrCardAgeText(w.createdAt);
  const ageTitle = ageText ? ' title="上架于 ' + esc(String(w.createdAt || '').slice(0, 10)) + '"' : '';
  // 封面角标优先级同客户端：阶段 > 灯火解锁 > 付费 > 置顶
  let statusBadge = '';
  if (stage === 'wip') statusBadge = '<span class="stage-badge is-wip card-stage" title="作者还在做，点进去可以订阅上线提醒"><span class="ico">' + Icons.icon('construction') + '</span> 开发中' + (typeof w.progress === 'number' ? ' · ' + w.progress + '%' : '') + '</span>';
  else if (stage === 'reviewing') statusBadge = '<span class="stage-badge is-review card-stage" title="正在应用商店 / 平台的审核中，通过后才能访问">等上架审核</span>';
  else if (w.paidModel === 'lamp' && w.lampPrice) statusBadge = '<span class="os-badge paid img-paid" title="需要用 ' + Number(w.lampPrice) + ' 盏灯火解锁，才能看到网页 / 下载 / 小程序入口"><span class="ico">' + Icons.icon('lock') + '</span> ' + Number(w.lampPrice) + ' 盏解锁</span>';
  else if (w.paid) statusBadge = '<span class="os-badge paid img-paid" title="' + esc(SSR_PAID_LABEL[w.paidModel] ? '付费作品（' + SSR_PAID_LABEL[w.paidModel] + '）' : '需要付费或含付费版本') + '"><span class="ico">' + Icons.icon('coin') + '</span> ' + esc(SSR_PAID_LABEL[w.paidModel] || '付费') + '</span>';
  else if (w.pinned) statusBadge = '<span class="pin-badge">置顶</span>';
  const lt = Number(w.limitedReward) || 0;
  const ltHtml = lt ? '<a class="lt-reward card-lt" href="/tasks" data-nav title="' + esc('限时体验任务：注册这个产品、回传注册截图，审核通过送 ' + lt + ' 盏灯火，每人每任务一次') + '"><span class="ico">' + Icons.icon('lamp') + '</span>体验送 ' + lt + ' 盏</a>' : '';
  const lqip = w.thumb && String(w.thumb).indexOf('/uploads/') === 0 ? esc(ssrImgUrl(w.thumb, 32)) : '';
  const rawThumb = String(w.thumb || '');
  const thumbFallback = rawThumb.indexOf('/uploads/') === 0 ? rawThumb : '';
  const imgOnError = thumbFallback ? ' onerror="this.onerror=null;this.removeAttribute(\'srcset\');this.removeAttribute(\'onerror\');this.src=\'' + esc(thumbFallback) + '\'"' : '';
  // 2026-12-23 二轮瘦身：只给首屏第一行（前 4 张，和 head 里的 preload 对齐）高优先级；
  // 5–8 张正常下、9 张起懒加载 —— 原先前 8 张 high 会和 app.js/style 抢带宽。
  const imgLoad = i < 4 ? ' fetchpriority="high"' : (i < 8 ? '' : ' loading="lazy"');
  const typeHtml = types.length >= 3
    ? '<span class="ico tico">' + Icons.icon('other') + '</span> 多形态'
    : types.map(t => '<span class="ico tico">' + Icons.icon(SSR_TYPE_SVG[t] || 'other') + '</span> ' + esc(t)).join(' · ');
  // 关键词小标签：最多 2 枚，跳过与分类 / 标题重名的（同 cardTagChipsHtml）
  const kwSkip = new Set([String(w.category || '').trim().toLowerCase(), String(ctName || '').trim().toLowerCase()]);
  const kws = [];
  (Array.isArray(w.keywords) ? w.keywords : []).forEach(k => {
    const kw = String(k || '').trim(), low = kw.toLowerCase();
    if (!kw || kwSkip.has(low) || kws.some(o => o.toLowerCase() === low) || kws.length >= 2) return;
    kws.push(kw);
  });
  const kwRow = kws.length ? '<div class="card-kw-row">' + kws.map(k => '<span class="card-kw">' + esc(k) + '</span>').join('') + '</div>' : '';
  const author = w.authorName || w.author || '';
  const aname = author || '站内作者';
  const avaKey = w.anonymous ? '' : (w.author || author);
  const ava = '<span class="ava-chip" aria-hidden="true"' + (avaKey ? ' style="background:' + ssrAvaColor('u:' + avaKey) + '"' : '') + '>' + esc((aname || '?').slice(0, 1).toUpperCase()) + '</span>';
  const gh = Array.isArray(w.authorTags) && w.authorTags.includes('GitHub 优质原创作者') ? '<i class="gh-medal" title="GitHub 优质原创作者">' + SSR_GH_MEDAL + '</i>' : '';
  const cert = (w.authorCert && w.authorCert.subject)
    ? '<i class="cert-mini" title="' + esc('企业认证 · 已核验主体：' + w.authorCert.subject + (w.authorCert.at ? '（' + String(w.authorCert.at).slice(0, 10) + ' 核验）' : '')) + '">' + SSR_CERT_MINI + '</i>' : '';
  const osBadge = w.openSource === true ? '<span class="os-badge open" title="开放源代码"><span class="ico">' + Icons.icon('lock-open') + '</span> 开源</span>' : '';
  const comingMeta = coming
    ? '<div class="coming-bar"><span style="width:' + (typeof w.progress === 'number' ? w.progress : 0) + '%"></span></div>'
      + '<div class="coming-meta"><span><span class="ico">' + Icons.icon('bell') + '</span> ' + (w.watchCount || 0) + ' 人等着' + (w.eta ? ' · 预计 ' + esc(String(w.eta).replace(/^\d{4}-/, '').replace('-', '/')) + ' 上线' : '') + '</span></div>'
    : '';
  const actions = coming ? '' : '<div class="card-actions">'
    + '<button type="button" class="ca-item ca-like" data-likework="' + esc(w.id) + '" aria-label="点赞"><span class="ca-face">' + Icons.icon('heart') + '</span><span class="ca-tip">点赞</span></button>'
    + '<button type="button" class="ca-item ca-fav" data-fav="' + esc(w.id) + '" aria-label="收藏"><span class="ca-face">' + Icons.icon('fav') + '</span><span class="ca-tip">收藏</span></button>'
    + '</div>';
  return '<div class="card" data-id="' + esc(w.id) + '">'
    + '<a class="card-link" href="/w/' + esc(w.id) + '" aria-label="查看《' + esc(w.title) + '》完整页面"></a>'
    + '<div class="card-img-wrap"' + (lqip ? ' style="--lqip:url(\'' + lqip + '\')"' : '') + '>'
    + '<img class="card-img" src="' + esc(ssrImgUrl(w.thumb, 400)) + '" srcset="' + esc(ssrImgSet(w.thumb)) + '" sizes="(max-width: 640px) 45vw, (max-width: 1024px) 30vw, 260px" alt="' + esc(w.title) + '" width="800" height="600" decoding="async"' + imgLoad + imgOnError + ' onload="var p=this.closest(\'.card-img-wrap\');if(p)p.classList.add(\'img-ld\')" />'
    + '<span class="type-badge" title="' + esc(types.join(' / ')) + '">' + typeHtml + '</span>'
    + statusBadge + ltHtml + actions
    + '</div>'
    + '<div class="card-body">'
    + '<div class="card-title">' + esc(ctName) + '</div>'
    + '<div class="card-desc">' + esc(ctIntro) + '</div>'
    + kwRow
    + '<div class="card-meta"><span class="card-author">' + ava + gh + '<span class="author-name">' + esc(aname) + '</span>' + cert + '</span>'
    + '<span class="card-tags"><span class="card-cat">' + esc(w.category || '') + '</span>' + osBadge + '</span></div>'
    + comingMeta
    + '<div class="card-meta card-foot"><span class="stat-line">' + ssrCardStatsHtml(w) + '</span><span' + ageTitle + '>' + esc(ageText) + '</span></div>'
    + '</div></div>';
}

// 首页首屏直出的「随便逛逛」数据：与 /api/discover 同一份响应体（discoverPoolPayload），外加
// vid（前端核对「是不是同一个人」）与静态卡 HTML。返回 null = 这次不做直出，走原来的前端取卡：
//   · 模块没开（env 或后台开关关着，前端会 404 回落最新，直出也一起不做）
//   · 登录用户（卡面要带已赞/已收藏/我的作品态，池子也按账号算，静态卡表达不了）
//   · 没有 dm_vid cookie（认不出是谁，硬取一批会跟前端随后自己取的那批对不上牌）
//   · 英文面（卡面文案走英文，首屏直出暂只做中文主站）
//   · 爬虫（别让抓取把「发过」名单写脏）
function homeWanderBoot(req) {
  if (!DISCOVER_ENABLED || expoData.cfg.on !== true) return null;
  if (req.isEnPath) return null;
  if (currentUser(req)) return null;
  if (deviceOf(req, false) === 'bot') return null;
  const m = String(req.headers.cookie || '').match(/(?:^|;\s*)dm_vid=([A-Za-z0-9_-]{8,40})/);
  if (!m) return null;
  const vid = m[1];
  // 42 = 4 列 × 10 行（40 格） + 2 件「广告余量卡」：2026-12-30 站长口径——有谷歌广告（跨两列）时
  // 尾行缺的 2 个用余量卡补全，没广告时前端 syncGridAdTail 把多出来的收着下批再出（40 格整行）。
  // 与前端 /api/discover 请求 size（wanderSize + adTailExtra）同口径，直出与前端接管不会错牌。
  const payload = discoverPoolPayload(req, null, 'v:' + vid, 42, new Set());
  if (!payload || !Array.isArray(payload.list) || !payload.list.length) return null;
  return {
    wander: Object.assign({}, payload, { vid }),
    galleryHtml: payload.list.slice(0, SSR_HOME_CARD_N).map((w, i) => ssrHomeCardHtml(w, i)).join('')
  };
}

// 广告直出载荷：与 /api/ads 同一个收口，前端 applyAdsData 直接吃。
// req 用于展示频控：SSR 首屏就把当前访客/IP 今天看满的推广剔除，避免首屏闪一下再消失。
function bootAdPayload(req) {
  // 2026-12-15 走 packAdsPayload：作品快照按 workId 去重，原始 HTML 少 84KB（详见该函数注释）。
  return packAdsPayload(req);
}
// 梦友推荐补位池 24h 公平轮转（2026-12-21 站长：补位作品也要「每个产品展示满 24 小时后结束/换下一批」）。
// 为什么：以前补位固定按 score 取 top16，头部几件永远霸占、其余 CPA 作品长期露不到，跟付费点亮「24h 到期换人」口径不一致。
// 做法：CPA 候选池按"每个自然日一批"公平轮转——一天一批、一批取满 5 件，当天全网稳定（刷新不乱跳），次日 0 点换下一批；
//   一批内每件恰好露一次，池子走完重洗（cycle+1）再来，长期机会均等。不是每次请求都换（那样刷新就变、不像"展示 24h"）。
// 状态落 data/spotlight-fill-rotation.json，重启不丢；counts 记每件累计露出天数方便核对；爬虫只读不推进（同 topicWorkPick）。
const SPOTLIGHT_FILL_ROT_FILE = 'spotlight-fill-rotation.json';
const SPOTLIGHT_FILL_BATCH = 5;   // 一批取几件补位（= 梦友推荐同屏名额，前端 SPOTLIGHT_MIN）
let spotlightFillRot = readJSON(SPOTLIGHT_FILL_ROT_FILE, {});
if (!spotlightFillRot || typeof spotlightFillRot !== 'object' || Array.isArray(spotlightFillRot)) spotlightFillRot = {};
function spotlightFillRotSave() { try { writeJSONAsync(SPOTLIGHT_FILL_ROT_FILE, spotlightFillRot); } catch (e) { /* 写失败不影响出页 */ } }
// 确定性洗牌（mulberry32）：cycle 派生种子，同一轮洗出来永远一样，重启/重算不乱。
function spotlightFillShuffle(ids, cycle) {
  const a = ids.slice();
  let s = (2166136261 ^ Math.imul((Number(cycle) || 0) + 1, 0x9E3779B1)) >>> 0;
  for (let i = a.length - 1; i > 0; i--) {
    s = (s + 0x6D2B79F5) >>> 0; let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    const j = Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
// 剔除已下线作品；新上线的补到队尾（本轮也能露一次），游标随已露数量缩，避免错位跳过。
function spotlightFillReconcile(st, liveIds) {
  const live = new Set(liveIds);
  const q = Array.isArray(st.queue) ? st.queue : [];
  const cur = Math.min(Number(st.cursor) || 0, q.length);
  const before = q.slice(0, cur).filter(id => live.has(id));
  const after = q.slice(cur).filter(id => live.has(id));
  const seen = new Set(before.concat(after));
  for (const id of liveIds) if (!seen.has(id)) after.push(id);
  st.queue = before.concat(after);
  st.cursor = before.length;
  for (const k of Object.keys(st.counts || {})) if (!live.has(k)) delete st.counts[k];
}
// 本批到点时间：北京时间自然日次日 00:00（与付费点亮"24h"口径一致，前端据此显示"返佣推荐·剩 X 小时"）。
function spotlightFillEndsAt(now) {
  const bj = new Date(now + 8 * 3600e3);
  return Date.UTC(bj.getUTCFullYear(), bj.getUTCMonth(), bj.getUTCDate() + 1, 0, 0, 0) - 8 * 3600e3;
}
// 取本批要展示的补位作品 id（按展示顺序，最多 need 件）。当天全网稳定（缓存 st.batch），换日才从队列往后取新一批；
// 一批内每件恰好露一次，队列走完重洗（cycle+1）再来，长期机会均等。爬虫只读不推进（快照回滚）。
function spotlightFillPick(liveIds, need, req) {
  const endsAt = spotlightFillEndsAt(Date.now());
  if (!need || !liveIds.length) return { ids: [], endsAt };
  const today = dateKey();   // 北京时间自然日（server 时区即北京）
  const bot = deviceOf(req, false) === 'bot';
  const snap = bot ? JSON.parse(JSON.stringify(spotlightFillRot)) : null;
  let st = spotlightFillRot;
  if (!st.counts || typeof st.counts !== 'object' || Array.isArray(st.counts)) st.counts = {};
  const base = liveIds.slice().sort();
  if (!st.cycle || !Array.isArray(st.queue) || !st.queue.length) {
    st.cycle = (Number(st.cycle) || 0) + 1;
    st.queue = spotlightFillShuffle(base, st.cycle);
    st.cursor = 0;
    st.day = today;
    st.batch = [];
  }
  spotlightFillReconcile(st, liveIds);
  // 换日 或 本批未选：从游标往后取一批（取满 SPOTLIGHT_FILL_BATCH 件，首尾不重复），记一次露出天数。
  // 当天不再重选——刷新看到的还是这批，才像"展示满 24h"。
  if (st.day !== today || !Array.isArray(st.batch) || !st.batch.length) {
    st.day = today;
    const picked = [];
    const used = new Set();
    let guard = 0;
    while (picked.length < SPOTLIGHT_FILL_BATCH && guard++ < liveIds.length * 2 + SPOTLIGHT_FILL_BATCH) {
      if (st.cursor >= st.queue.length) {
        // 一轮走完：重新洗牌开下一轮；本批刚露过的挪到队尾，下一轮它们仍会各露一次。
        st.cycle = (Number(st.cycle) || 0) + 1;
        st.queue = spotlightFillShuffle(base, st.cycle);
        st.cursor = 0;
        if (used.size) st.queue = st.queue.filter(id => !used.has(id)).concat(st.queue.filter(id => used.has(id)));
        if (!st.queue.length) break;
      }
      const id = st.queue[st.cursor++];
      if (!id || used.has(id)) continue;
      used.add(id); picked.push(id);
    }
    st.batch = picked;
    for (const id of picked) st.counts[id] = (Number(st.counts[id]) || 0) + 1;
  }
  // 当天返回缓存的本批（过滤已下线，取前 need 件）；付费点亮占用名额时 front-end 会按 workId 去重另补。
  const live = new Set(liveIds);
  const out = st.batch.filter(id => live.has(id)).slice(0, need);
  if (bot) spotlightFillRot = snap; else spotlightFillRotSave();
  return { ids: out, endsAt };
}
// 梦友推荐补位池（2026-12-19 站长）：首页右栏「梦友推荐」不够 5 条时，从后端「注册就有返佣」的产品里补齐。
// 口径同限时任务 / 后台「只看注册有佣金」：CPA / CPA+CPS（commissionType='CPA'/'mixed'）且可见、不涉币、没标不推荐；
// 只带作品条要显示的字段，views 给真实累计打开数（BOOT.featured 没有 views，之前补位条浏览量才会全是 0）。
// 2026-12-21 站长：补位作品改按自然日 24h 公平轮转（见上 spotlightFillPick），每天一批、每个作品露满一天换下一批。
function spotlightFillRows(req) {
  const user = currentUser(req);
  const all = publicWorks(req)
    .filter(w => (w.commissionType === 'CPA' || w.commissionType === 'mixed') && !w.crypto && !expoNoRec(w.id));
  // 一批取满 5 件（前端最多补 SPOTLIGHT_MIN 条）；当日稳定，次日换批。
  const pick = spotlightFillPick(all.map(w => w.id), SPOTLIGHT_FILL_BATCH, req);
  const byId = new Map(all.map(w => [w.id, w]));
  return pick.ids.map(id => byId.get(id)).filter(Boolean).map(w => {
    const p = publicWork(w, user);
    return {
      id: p.id, title: p.title, titleName: p.titleName || '', titleTag: p.titleTag || '',
      cardDesc: p.cardDesc || '', introText: p.introText || '', featLine: p.featLine || '',
      thumb: p.thumb || p.image || '', author: p.author || '', authorName: p.authorName || '',
      views: p.views || 0, favs: p.favs || 0, commissionType: p.commissionType || '',
      fillEndsAt: pick.endsAt
    };
  });
}
// 内联 JSON：把 < 转义掉，避免正文里出现 </script> 提前收尾
function bootJsonOf(obj) {
  return JSON.stringify(obj).replace(/</g, '\\u003c');
}

// ---------- 本周增量统计（「本周热榜」专用） ----------
// 7日榜/30日榜看的是「谁上架得晚」，本周热榜看的是「这周谁表现好」：
// 老作品只要本周有人点赞/收藏/评论/送灯火/访问，就能和新作品同台排名。
// 点赞 2026-11-07 起才有时间戳（like-log.json），之前的赞算历史累计、不进本周增量。
const WEEKHOT_DAYS = 7;
// 按窗口天数各存一份缓存（2026-11-27 精选解耦）：热榜用 7 天、精选用 14 天，
// 同一份数据两条口径各算各的，互不覆盖；默认不传天数 = 热榜的 7 天（老调用方零改动）。
const weekAggCaches = new Map();   // days → { at, data }
function weekAgg(days = WEEKHOT_DAYS) {
  const cached = weekAggCaches.get(days);
  if (cached && cached.data && Date.now() - cached.at < 30000) return cached.data;
  const since = Date.now() - days * 86400000;
  const likes = {}, favs = {}, cmts = {}, tippers = {}, tipAmt = {};
  for (const e of likeLog) {
    if (!e || (e.t || 0) < since) continue;
    likes[e.workId] = (likes[e.workId] || 0) + 1;
  }
  for (const e of favLog) {
    if (!e || (e.t || 0) < since) continue;
    favs[e.workId] = (favs[e.workId] || 0) + 1;
  }
  for (const c of comments) {
    if (!c || (c.createdAt || 0) < since || c.anon || !c.userId) continue;
    cmts[c.workId] = (cmts[c.workId] || 0) + 1;
  }
  for (const t of tips) {
    if (!t || !t.workId || (t.createdAt || 0) < since) continue;   // 无 workId = 作者页直送灯火，不进作品维度聚合
    const set = tippers[t.workId] || (tippers[t.workId] = new Set());
    set.add(t.fromUserId || 'anon');
    tipAmt[t.workId] = (tipAmt[t.workId] || 0) + (Number(t.amount) || 0);
  }
  const data = { likes, favs, cmts, tippers, tipAmt, since, days };
  weekAggCaches.set(days, { at: Date.now(), data });
  return data;
}
// ---------- 访问参与排名：按「访客人数」计分，1 个访客 2 分（2026-11-08 定稿） ----------
// 为什么不用访问次数（PV）：PV 是「打开了几次」，同一个人刷新 100 次就是 100，随便刷。
// 为什么各端能一起比了：2026-11-08 起网页/H5/App webview 的 UV 也按「本机标识」认人
// （和广告计费共用的 dm_vid，见 trackWorkVisit），小程序按 deviceId、登录按账号，
// 三套键的语义统一成「一台设备一个人 / 一个账号一个人」，不再有「按出口 IP 认人」那一套
// （运营商 CGNAT 后面一个小区共用一个出口，会把几百人并成一个，网页端 UV 被严重低估）。
//
// 系数为什么是 2：点开看一眼是成本最低的动作，所以单个访客的分必须低于
// 评论(3) / 点赞(5) / 收藏(8) 这些要动手的表态；但访客基数大，量上仍撑得住榜单区分度
// （本地数据约占综合分的 36%~45%，和改之前相当，区别是从「可刷的 PV」换成「刷不动的 UV」）。
// 2026-12-17 站长定新权重：喜欢×2 / 收藏×3 / 评论×3 / 访客×1 / 跳转×0.1。
// 为什么访客降到 1：访客不封顶时累计分凭访客一项就冲到 700+ 甚至四位数（84~91% 都是访客项），
// 赞藏评失去分量；降权后访客靠量仍能区分，但不再一枝独大。
// 回访加分 2026-12-17 改为按「回访次数」计：同一人第 2 次打开起每次 +0.01，每人最多 10 次 → 每人最多 +0.1。
// 跳转人数×0.1 作轻维度：小程序跳不出站外、天生拿不到这项，权重给高了对小程序不公平。
const VIEW_SCORE_PER_UV = (() => {
  const raw = process.env.VIEW_SCORE_PER_UV;
  if (raw === undefined || raw === '') return 1;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : 1;
})();
// 回访加分（2026-12-17 站长定）：回访次数 × 0.01（第 2 次打开起算回访，同一人最多 10 次 → 每人最多 +0.1）。
// 不再按天数计。环境变量为 0 可关该项。
const VIEW_SCORE_PER_REVISIT = (() => {
  const raw = process.env.VIEW_SCORE_PER_REVISIT;
  if (raw === undefined || raw === '') return 0.01;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : 0.01;
})();
// 访问折算分的统一入口：总榜 / 本周热榜 / 高光榜 / 星梦期刊计分都走这里，
// 别再各写一遍系数，否则会出现「总榜按 2 分、热榜按 4 分」的半截状态。
// 2026-11-16 定案、2026-12-17 改新权重：访客人数×1（超 40 人部分按 0.4 折算），
// 另加一笔很轻的「回访加分」，奖励真有人反复回来看的优秀作品：
//   回访次数 × VIEW_SCORE_PER_REVISIT（第 2 次打开起算，同一人最多 VIEW_REVISIT_PER_PERSON 次 → 每人最多 0.1 分）
// 刷回访的效率只有拉新访客的十分之一（1 分/人 vs 最多 0.1 分/人），且要先过 UA / 频次 / 排作者三道闸。
// 注意：这里保留 0.01 精度（不能四舍五入到整数，否则 0.1 分的回访加分会被抹成 0）；
// 调用方再统一 ×10 四舍五入到 0.1 分。
function viewPartOf(uv, revisitCap) {
  if (!VIEW_SCORE_PER_UV) return 0;
  let s = (uv > 0) ? uv * VIEW_SCORE_PER_UV : 0;
  if (VIEW_SCORE_PER_REVISIT && revisitCap > 0) s += revisitCap * VIEW_SCORE_PER_REVISIT;
  return Math.round(s * 100) / 100;
}

// 访客分封顶（2026-12-11 站长定）：窗口内访客超过 40 人后，超出部分按 0.4 折算。
// 为什么封顶：一件被外链或搜索结果推了一把的作品，一周能拿几百个访客，
// 它靠这个把真正有互动的作品压死——那是「被导流」，不是「被认可」。
// 封顶后点赞（5）、收藏（8）、产品主页点击（6）才有分量；40 是起步值，改这一个常量就能调。
// 只用于榜单计分（日榜 / 飙升榜），总榜和高光榜的累计分不动，口径分开。
const VIEW_UV_CAP = 40;
function viewUvEff(uv) {
  const n = Math.max(0, Number(uv) || 0);
  return n <= VIEW_UV_CAP ? n : VIEW_UV_CAP + (n - VIEW_UV_CAP) * 0.4;
}

// 本周增量分：与总榜综合分同一套权重，但每一项只数窗口内的新增。
// 窗口长度跟着 agg.days 走（2026-11-27 解耦）：本周热榜 7 天、本周精选 14 天。
// 访问部分走 viewPartOf（访客人数 + 回访加分，全部按窗口内的按人口径）。
// 本周增量分的各项明细。本周热榜（求总分）和本周精选（挑主打项做入选理由）共用这一处，
// 避免两个榜单各算一遍、口径慢慢跑偏。
function weekHotParts(w, agg) {
  let cmts = agg.cmts[w.id] || 0;
  if (cmts && w.userId) {   // 作者自评不计，与 commentScore 同口径
    for (const c of comments) {
      if (c.workId === w.id && !c.anon && c.userId === w.userId && (c.createdAt || 0) >= agg.since) cmts--;
    }
  }
  if (cmts < 0) cmts = 0;
  const m = workPvUv(w.id, agg.days || WEEKHOT_DAYS);   // 访问账本按窗口天数取，与互动账同窗口
  const clicks = outClickAgg(agg.days || WEEKHOT_DAYS)[w.id] || 0;   // 产品主页点击（按人去重、多形态合并到作品）
  const parts = {
    likes: agg.likes[w.id] || 0,
    favs: agg.favs[w.id] || 0,
    cmts,
    clicks,
    tippers: agg.tippers[w.id] ? agg.tippers[w.id].size : 0,
    uv: m.uv,
    pv: m.pv,
    revisitCap: m.revisitCap
  };
  // 2026-12-17 站长定新权重：喜欢×2 + 收藏×3 + 评论×3 + 访客×1（封顶 40 人，超出按 0.4 折算）
  // + 产品主页/下载跳转人数×0.1（按人去重，作轻维度；系数小是因小程序跳不出站外拿不到这项）
  // + 回访加分（回访次数×0.01，每人最多 10 次 → 同一人最多再 +0.1）。
  parts.score = Math.round((parts.likes * 2 + parts.favs * 3 + parts.cmts * 3 + parts.clicks * 0.1
    + viewPartOf(viewUvEff(parts.uv), parts.revisitCap)) * 10) / 10;
  return parts;
}
function weekHotScore(w, agg) {
  return weekHotParts(w, agg).score;
}
// 本周是否有动静：本周有互动，或本周有人来过才算上榜候选。
// 关键看 UV 不看 PV——同一个人刷 100 次也只是 1 个访客，不会凭空多出榜位。
function weekHotActive(w, agg) {
  // 2026-12-12：窗口天数跟着 agg 走（7 天 / 30 天两档），不能再写死 WEEKHOT_DAYS，
  // 否则 30 日飙升榜的「有没有动静」还用 7 天账、和它自己的分数口径打架。
  const days = (agg && agg.days) || WEEKHOT_DAYS;
  const engage = (agg.likes[w.id] || 0) + (agg.favs[w.id] || 0) + (agg.cmts[w.id] || 0)
    + (agg.tippers[w.id] ? agg.tippers[w.id].size : 0);
  if (engage > 0) return true;
  // 2026-12-11：有产品主页点击也算有动静——点击前必然打开过详情页，正常情况下 UV 已经能兜住；
  // 这里多一道是因为访问账有设备闸（同一出口设备数超限只计 PV），别让真有转化的作品被闸在榜外。
  if (outClickAgg(days)[w.id]) return true;
  if (!VIEW_SCORE_PER_UV) return false;
  return workPvUv(w.id, days).uv > 0;
}

// ---------- 高光榜：每件作品上架以来最亮的 7 天 ----------
// 定位是荣誉榜不是竞技榜：max(窗口) 随候选窗口数单调上升，老作品候选窗口多、天然占优——
// 这是设计意图不是缺陷：它补的正是本周热榜的洞（老作品没有本周互动就永远上不了热榜），
// 高光榜让每件作品的最好一周永久留档；新作品窗口不足 7 天按实际天数算，发布当天就能上榜。
// 防刷：热榜刷一次会被冲掉，这里刷一次就永久挂榜，所以设上榜门槛（窗口内访客数）。
// 误刷/误榜可走后台把作品下架，下架即出榜。
const PEAK_WINDOW_DAYS = 7;     // 窗口长度：与「新作7日榜」同一个时间口径，作者容易理解；观察后想调就改这里
// 门槛支持 env 覆盖：本地演示数据访客很少，预览时用 PEAK_MIN_UV=1 就能看到榜
const PEAK_MIN_UV = Number(process.env.PEAK_MIN_UV) || 10;        // 上榜门槛：窗口内独立访客下限，把「发布当天朋友点几下」挡在榜外
// 互动门槛：2026-11-08 起默认 0（不再要求互动）。
// 原因：访客已按 ×2 计分，零互动作品进榜也有非零分数，不会出现一堆 0 分挂榜；
// 而站里互动本来就稀薄（投产 79 件里 50 件零赞零藏），要求互动只会把榜筛空。
// 想恢复「必须有过真实互动」：env PEAK_MIN_ENGAGE=1（或更大）。
const PEAK_MIN_ENGAGE = (() => {
  const raw = process.env.PEAK_MIN_ENGAGE;
  if (raw === undefined || raw === '') return 0;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : 0;
})();
const PEAK_NEW_ENTRY_DAYS = 7;  // 首次进榜 7 天内标「新晋」
const PEAK_TOP_N = 20;          // 记「首次进榜」的榜单深度（data/peak-board.json）
// 点赞 2026-11-07 起、灯火更晚才有时间戳：之前窗口这两项按 0 计，宁低不假；
// 收藏/评论全历史可回溯，老作品早期的高光照样能上榜（访问按「窗口访客×1」计分，见 VIEW_SCORE_PER_UV）。
let peakCache = { at: 0, data: null };
function peakAgg() {
  if (peakCache.data && Date.now() - peakCache.at < 60000) return peakCache.data;
  const likes = {}, favs = {}, cmts = {}, tipBy = {}, tipAmtBy = {};
  const dayOf = t => (t ? dateKey(new Date(t)) : null);
  for (const e of likeLog) {
    const d = e ? dayOf(e.t) : null; if (!d || !e.workId) continue;
    (likes[d] || (likes[d] = {}));
    likes[d][e.workId] = (likes[d][e.workId] || 0) + 1;
  }
  for (const e of favLog) {
    const d = e ? dayOf(e.t) : null; if (!d || !e.workId) continue;
    (favs[d] || (favs[d] = {}));
    favs[d][e.workId] = (favs[d][e.workId] || 0) + 1;
  }
  for (const c of comments) {
    if (!c || c.anon || !c.userId) continue;   // 与 commentScore 同口径：只数登录用户的评论
    const d = dayOf(c.createdAt); if (!d || !c.workId) continue;
    (cmts[d] || (cmts[d] = {}));
    cmts[d][c.workId] = (cmts[d][c.workId] || 0) + 1;
  }
  for (const t of tips) {
    if (!t || !t.createdAt || !t.workId) continue;
    const d = dayOf(t.createdAt);
    (tipBy[d] || (tipBy[d] = {}));
    (tipBy[d][t.workId] || (tipBy[d][t.workId] = new Set())).add(t.fromUserId || 'anon');
    (tipAmtBy[d] || (tipAmtBy[d] = {}));
    tipAmtBy[d][t.workId] = (tipAmtBy[d][t.workId] || 0) + (Number(t.amount) || 0);
  }
  // 作者自评按天就地扣除（与 commentScore「作者自评不计」同口径）
  const workById = new Map(works.map(w => [w.id, w]));
  const selfCmts = {};
  for (const c of comments) {
    if (!c || c.anon || !c.userId || !c.workId) continue;
    const w = workById.get(c.workId);
    if (!w || !w.userId || c.userId !== w.userId) continue;
    const d = dayOf(c.createdAt); if (!d) continue;
    const k = c.workId + '|' + d;
    selfCmts[k] = (selfCmts[k] || 0) + 1;
  }
  // 每件作品一条按天的增量序列（从上架日到今天）
  const series = new Map();
  const today = dateKey();
  for (const w of works) {
    const startT = new Date(w.createdAt).getTime();
    if (!isFinite(startT)) continue;
    const vrec = workVisits[w.id];
    const arr = [];
    for (let t = new Date(dateKey(new Date(startT)) + 'T12:00:00').getTime(),
      end = new Date(today + 'T12:00:00').getTime(); t <= end; t += 86400000) {
      const d = dateKey(new Date(t));
      const vd = vrec && vrec.days && vrec.days[d];
      arr.push({
        d,
        likes: (likes[d] && likes[d][w.id]) || 0,
        favs: (favs[d] && favs[d][w.id]) || 0,
        cmts: Math.max(0, ((cmts[d] && cmts[d][w.id]) || 0) - (selfCmts[w.id + '|' + d] || 0)),
        tips: (tipBy[d] && tipBy[d][w.id]) || null,
        tipAmt: (tipAmtBy[d] && tipAmtBy[d][w.id]) || 0,
        pv: vd ? (vd.pv || 0) : 0,
        uv: vd ? (vd.uv || null) : null
      });
    }
    if (arr.length) series.set(w.id, arr);
  }
  const data = { series };
  peakCache = { at: Date.now(), data };
  return data;
}
// 单作品最佳窗口：遍历所有长度 1..PEAK_WINDOW_DAYS 的连续窗口，按 by 择优。
// 返回 null = 没有任何窗口达到上榜门槛（不进高光榜）
function peakWindowOf(w, by) {
  const arr = peakAgg().series.get(w.id);
  if (!arr || !arr.length) return null;
  const cmp = (c, b) => {
    if (by === 'likes') return c.likes !== b.likes ? c.likes - b.likes : c.favs - b.favs;
    if (by === 'favs') return c.favs !== b.favs ? c.favs - b.favs : c.likes - b.likes;
    if (by === 'tips') return c.tippers !== b.tippers ? c.tippers - b.tippers
      : (c.tipAmt !== b.tipAmt ? c.tipAmt - b.tipAmt : c.score - b.score);
    if (by === 'pv') return c.pv !== b.pv ? c.pv - b.pv : c.score - b.score;
    if (by === 'uv') return c.uvN !== b.uvN ? c.uvN - b.uvN : c.score - b.score;
    return c.score - b.score;
  };
  let best = null;
  for (let i = 0; i < arr.length; i++) {
    let likes = 0, favs = 0, cmts = 0, tipAmt = 0, pv = 0;
    const tipSet = new Set(), uvCnt = {};
    for (let j = i; j < arr.length && j < i + PEAK_WINDOW_DAYS; j++) {
      const x = arr[j];
      likes += x.likes; favs += x.favs; cmts += x.cmts; tipAmt += x.tipAmt; pv += x.pv;
      if (x.tips) x.tips.forEach(t => tipSet.add(t));
      // 2026-11-16：uv 从「当天来过的人」标记改为「当天打开次数」（老数据值=1，同义）。
      // uvCnt 累计窗口内每人的打开次数；2026-12-17 起回访次数 = 打开次数 - 1，不再按天数算。
      if (x.uv) for (const k in x.uv) {
        uvCnt[k] = (uvCnt[k] || 0) + (x.uv[k] || 1);
      }
      const uvN = Object.keys(uvCnt).length;
      if (uvN < PEAK_MIN_UV || (likes + favs + cmts + tipSet.size) < PEAK_MIN_ENGAGE) continue;
      // 2026-12-17 统一新权重：喜欢×2 + 收藏×3 + 评论×3 + 访客×1（封顶 40 人）+ 回访加分。
      // 灯火不再计分（2026-12-04 全站下线）；高光榜是逐窗口回放，拿不到按人去重的跳转，不计这一项。
      const viewPart = viewPartOf(viewUvEff(uvN), capRevisits(uvCnt, VIEW_REVISIT_PER_PERSON));
      const cand = {
        score: Math.round((likes * 2 + favs * 3 + cmts * 3 + viewPart) * 10) / 10,
        likes, favs, cmts, tippers: tipSet.size, tipAmt, pv, uvN,
        from: arr[i].d, to: x.d, days: j - i + 1
      };
      // 分数打平时取更长的窗口：「高光区间」该给用户看最完整的那段，
      // 而不是刚好凑够分的那一截（访问分按人数算，多来几天的人本来也算分）
      const c = best ? cmp(cand, best) : 1;
      if (!best || c > 0 || (c === 0 && cand.days > best.days)) best = cand;
    }
  }
  return best;
}
// 高光榜滑窗结果跨请求复用（2026-12-14）：原来 bestOf 的 peakMemo 每个请求都是新 Map，
// 切一次高光榜就把全站几百件作品的最佳 7 天窗口重算一遍，实测 0.3~0.8s 的主因就在这。
// peakAgg 本身有 60s 缓存，同一份聚合数据没变时滑窗结果也不会变，所以按聚合对象引用做版本号：
// peakAgg 一刷新就整体作废，不碰榜单口径，也不缓存过期分数。
let peakWinCache = { agg: null, map: new Map() };
function peakWindowCached(w, by) {
  const agg = peakAgg();
  if (peakWinCache.agg !== agg) peakWinCache = { agg, map: new Map() };
  const key = w.id + '|' + by;
  if (!peakWinCache.map.has(key)) peakWinCache.map.set(key, peakWindowOf(w, by));
  return peakWinCache.map.get(key);
}
// 「首次进榜」登记：每次查高光榜都会刷一遍（防抖 2s 落盘，写盘频率与「每天一次」同级——
// 名册内容一天内本来就不怎么变）。firstSeen = 首次进入前 PEAK_TOP_N 的日期；
// 掉出榜再回来会重新记新晋，可接受（高光榜几乎只进不出）。
// 每次都刷（而不是每天第一次）是为了「当天进榜当天标新晋」：否则上午 10 点挤进前 20、
// 当天第一次查询却发生在 9 点的作品，要等到明天才被登记，少标一天甚至永远不标。
// 名册诞生之前就已经在榜上的老面孔：记这个哨兵日期，永不标「新晋」
const PEAK_BOARD_LEGACY = '2026-10-01';
let peakBoard = readJSON('peak-board.json', null);
let peakBoardSaveTimer = null;
function peakBoardRefresh(topIds) {
  const today = dateKey();
  if (!peakBoard || typeof peakBoard !== 'object' || Array.isArray(peakBoard)) peakBoard = { day: '', entries: {} };
  const old = peakBoard.entries || {};
  // 名册第一次成形（文件不存在/被清空后重建）：此刻榜上的作品在名册诞生前就已经在榜，
  // 真实进榜日无法回溯 —— 记哨兵，不记今天。否则整榜前 20 会被一起标成「新晋」
  // （2026-11-08 上线时踩过：首批 20 件全记成 11-08/11-09，接下来 7 天整榜都挂「新晋」）
  const virgin = !Object.keys(old).length;
  let changed = peakBoard.day !== today;
  const entries = {};
  topIds.forEach(id => {
    const v = old[id] || (virgin ? PEAK_BOARD_LEGACY : today);
    entries[id] = v;
    if (old[id] !== v) changed = true;
  });
  peakBoard = { day: today, entries };
  if (!changed) return;
  if (peakBoardSaveTimer) return;   // 已有待写的落盘任务，2s 内的连续变化由它一并带走
  peakBoardSaveTimer = setTimeout(() => {
    peakBoardSaveTimer = null;
    try { writeJSON('peak-board.json', peakBoard); } catch (e) { console.error('peak-board 落盘失败：' + e.message); }
  }, 2000);
}
function peakIsNewEntry(id) {
  const seen = peakBoard && peakBoard.entries && peakBoard.entries[id];
  if (!seen) return false;
  return Date.now() - new Date(seen + 'T12:00:00').getTime() < PEAK_NEW_ENTRY_DAYS * 86400000;
}
// 高光窗口是否还在最近 24 小时滚动：结束日 = 今天或昨天 → 还在冲榜、分数持续更新；
// 窗口停在过去（如 11-06）→ 高光已定格。前端据此挂「冲榜中」角标（新晋作品已有角标，不重复挂）。
function peakIsLive(win) {
  if (!win || !win.to) return false;
  const diff = new Date(dateKey() + 'T12:00:00').getTime() - new Date(win.to + 'T12:00:00').getTime();
  return diff >= 0 && diff <= 86400000;
}
// 高光榜排序比较（x、y 都是 peakWindowOf 的结果）：返回正数表示 x 排前面
function peakCmpBy(x, y, by) {
  if (by === 'likes') return x.likes !== y.likes ? x.likes - y.likes : x.favs - y.favs;
  if (by === 'favs') return x.favs !== y.favs ? x.favs - y.favs : x.likes - y.likes;
  // tips（打赏人数）维度 2026-12-04 撤掉：入口没了，老请求在 RANK_BY 处已回落 hot，走不到这里
  if (by === 'pv') return x.pv !== y.pv ? x.pv - y.pv : x.score - y.score;
  if (by === 'uv') return x.uvN !== y.uvN ? x.uvN - y.uvN : x.score - y.score;
  return x.score - y.score;
}

// 榜单：period = week（近 7 天上架）/ month（近 30 天上架）/ all（全部·累计）/ weekhot（全站·本周增量）/ peak（高光榜·历史最佳 7 天）
// by = hot（综合）/ likes（点赞）/ favs（收藏）/ pv / uv（tips「打赏人数」2026-12-04 随送灯火下线一并撤掉，
// 老链接 ?by=tips 走 hasOwnProperty 兜底回落到 hot，不报错）
const RANK_BY = {
  hot: (a, b) => score(b) - score(a),
  likes: (a, b) => (b.likes || 0) - (a.likes || 0) || (b.favs || 0) - (a.favs || 0),
  favs: (a, b) => (b.favs || 0) - (a.favs || 0) || (b.likes || 0) - (a.likes || 0),
  // PV / UV 默认按全部口径（/api/rank 里会按 period 覆盖）
  pv: (a, b) => workPvUv(b.id, 36500).pv - workPvUv(a.id, 36500).pv || score(b) - score(a),
  uv: (a, b) => workPvUv(b.id, 36500).uv - workPvUv(a.id, 36500).uv || score(b) - score(a)
};
