// ---------- 站内消息 ----------
// 每个账号最多留 50 条，多了从最旧的丢；积分类消息带「变动后余额」，前端直接展示
//
// kind 分工：
//   points / system / idea / featured / reply / work-reply —— 与本人账号、作品、灯火相关，必达
//   announce —— 站方公告（群发、编年史这类运营推送），用户可在「账号设置」里屏蔽提示：
//               公告照常进铃铛列表（未读照算），只是不再弹提示，落库时标记 muted:true。
//   promo —— 营销推送（活动 / 上新 / 优惠），后台群发时选「营销」才落这个 kind，同样可屏蔽提示
//   ad —— 推荐位 / 广告位订单的进展（上线、排队、投完），只发给投放人自己
//         前台铃铛里这一栏叫「投放」（2026-11-13 从「广告」改名，避免和「营销」混）；
//         kind 标识符沿用 ad，不动。
//   bar-reply —— 造梦酒馆里有人回应了你发的闲聊（只发帖子作者，自己回自己不通知）。
//         不单开一栏：酒馆回应和作品评论、站长私信一样都是「有人跟你说话」，
//         归进「消息」栏，前端给这种条目挂一枚「酒馆」小标签 + 直接深链回那一楼。
const NOTICE_KEEP_PER_USER = 50;
// 消息分区：铃铛弹窗按「营销 / 系统 / 投放 / 灯火 / 消息」分栏（站内文案叫「投放」）。
// 分区只从 kind 推导、不回填老数据（kind 是唯一真相，分区是展示层）：
// 新增 kind 却忘了归类的，自动落到「消息」，不会凭空消失。
const NOTICE_CAT_OF = {
  promo: 'promo',                                              // 营销
  ad: 'ad',                                                    // 投放（推荐位 / 广告位订单进展）
  points: 'points',                                            // 灯火增删
  announce: 'system', system: 'system', tag: 'system',         // 系统通知
  'topic-cls': 'system',                                       // 作品主题归类告知（作者可自选/改归类，2026-12-22）
  'bar-reply': 'msg',                                          // 酒馆回应（和评论 / 私信同栏，靠小标签区分）
  'follow-new': 'msg',                                         // 关注的作者发新作（同上，靠标签区分）
  'tag-new': 'msg',                                            // 关注的标签有新作品（同上，靠「标签」小标签区分）
  'topic-new': 'msg',                                          // 关注的专题有新作品（同上，靠「专题」小标签区分）
  'dm-user': 'msg'                                             // 用户之间的私信（合成条目，见 dmNoticeItems）
};
function noticeCatOf(kind) { return NOTICE_CAT_OF[kind] || 'msg'; }
// 站内跳转目标只接受站内相对路径（和 safeNextPath 同口径），避免消息里塞外链钓鱼
function noticeLinkOf(v) {
  const s = String(v || '').trim();
  if (!s.startsWith('/') || s.startsWith('//')) return '';
  return s.slice(0, 300);
}
// 用户是否屏蔽了公告提示（默认不屏蔽）
function announceMuted(user) {
  return !!(user && user.noticePrefs && user.noticePrefs.announce === false);
}
// ---------- 板块提示屏蔽（2026-11-15：从单一「系统消息提示」扩展到五个板块） ----------
// 口径不变：屏蔽 ≠ 拒收，消息照常进铃铛列表（未读照算、标 muted），只是不再弹窗提示。
// 落库格式 noticePrefs.cats: { [cat]: false }——只记关掉的板块，没记的默认正常；
// 老账号只关过 announce 开关的，兜底映射成「系统 + 营销」都静音，行为和原来一致。
const NOTICE_MUTABLE_CATS = ['promo', 'system', 'ad', 'points', 'msg'];
function prefCats(user) {
  const p = (user && user.noticePrefs) || {};
  const cats = {};
  NOTICE_MUTABLE_CATS.forEach(c => { cats[c] = true; });
  if (p.cats && typeof p.cats === 'object') {
    NOTICE_MUTABLE_CATS.forEach(c => { if (p.cats[c] === false) cats[c] = false; });
  } else if (p.announce === false) {
    cats.system = false; cats.promo = false;   // 旧「系统消息提示」开关口径：公告与营销一起静音
  }
  return cats;
}
function catMuted(user, cat) { return prefCats(user)[cat] === false; }
// 登录 / 注册 / /api/me 统一用这个下发，前端不用自己拼
function noticePrefsOut(user) {
  return { announce: !announceMuted(user), cats: prefCats(user) };
}
// 造一条（不落盘）：key 用于去重，同一个人同一个 key 只发一次
function buildNotice(userId, data) {
  const uid = String(userId);
  const key = String((data && data.key) || '');
  if (key && notices.some(n => n.userId === uid && n.key === key)) return null;
  const kind = (data && data.kind) || 'system';
  const n = {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    userId: uid,
    key,
    kind,
    title: String((data && data.title) || '').slice(0, 60),
    text: String((data && data.text) || '').slice(0, 300),
    link: noticeLinkOf(data && data.link),        // 可选：站内页面（如 /chronicle），点了直接跳
    points: Number((data && data.points) || 0),   // 0 表示这条与积分无关
    delta: Number((data && data.delta) || 0),
    workId: (data && data.workId) || null,        // 可选：点了直接跳到对应作品详情
    commentId: (data && data.commentId) || null,  // 可选：来源评论
    thread: Array.isArray(data && data.thread) ? data.thread : [], // 双向会话：作者与管理员的往来消息
    threadId: (data && data.threadId) || null,    // 指向会话容器通知；容器自身 threadId 等于自己 id
    feedbackId: (data && data.feedbackId) || null, // 意见反馈会话：thread 实时取自 feedback.thread
    // 标签更新通知专用：tag 是展示名、tagKey 是归一化 key，前端拿它去「上新提醒设置」
    tag: (data && data.tag) || '',
    tagKey: (data && data.tagKey) || '',
    // 需要前端给操作按钮的通知才带（2026-12-22）：topic-cls 的「被归类告知」带 classify（显示调整/归得准按钮），
    // 提交/通过/驳回的回执不带 act，只当普通消息展示——不然作者会在回执上又看到「调整归类」按钮。
    act: (data && data.act) || '',
    // 作品名单独存一份（2026-12-22）：归类通知不让整条卡片跳详情，前端靠它把标题里的《作品名》单独做成可点链接
    workTitle: String((data && data.workTitle) || '').slice(0, 60),
    // 提示屏蔽按「板块」算：用户关了哪个板块，落库时这条就标 muted（照收、不弹提示）。
    // 投放 / 灯火 / 消息默认是必达的（漏了退款通知比多看一条广告的伤害大得多），
    // 但既然用户明确要求按板块屏蔽，就尊重选择——列表里都还在，随时能翻回来。
    muted: catMuted(users.find(u => u.id === uid), noticeCatOf(kind)),
    read: false,
    createdAt: new Date().toISOString()
  };
  if (!n.threadId) n.threadId = n.id; // 容器通知：threadId 指向自己
  notices.unshift(n);
  return n;
}
function trimNotices(uid) {
  const mine = notices.filter(x => x.userId === uid);
  if (mine.length <= NOTICE_KEEP_PER_USER) return;
  const drop = new Set(mine.slice(NOTICE_KEEP_PER_USER).map(x => x.id));
  notices = notices.filter(x => !drop.has(x.id));
}
// 第三参 noSave（2026-12-25）：批量场景（如一次挂多个位）只生成不落盘，由调用方最后 saveNotices() 一次，
// 免得 20 个位各写一遍 4.6MB 的 notices.json。
function addNotice(userId, data, noSave) {
  if (!userId) return null;
  const n = buildNotice(userId, data);
  if (!n) return null;
  trimNotices(n.userId);
  if (!noSave) saveNotices();
  return n;
}
// 批量发（一次性广播用）：全部造完再落盘一次，免得 N 个用户写 N 次文件
function addNoticeBatch(pairs) {
  let sent = 0;
  pairs.forEach(([uid, data]) => { if (buildNotice(uid, data)) sent++; });
  if (sent) {
    const uids = new Set(pairs.map(p => String(p[0])));
    uids.forEach(trimNotices);
    saveNotices();
  }
  return sent;
}

// ---------- 点赞通知：按作者聚合，别一条一个 ----------
// 点赞是最轻的动作，一条赞一个通知会把消息中心刷成噪音、作者干脆不看了。
// 规则：同一作者 6 小时内最多收一条；期间攒下的赞合起来说「收到 N 个赞」。
// 状态只放内存：重启最多丢掉几条待合并的赞（下次点赞会重新起算），不值得为它落盘。
const LIKE_NOTICE_GAP = 6 * 3600000;
const likeNoticeState = new Map();   // userId -> { n, works:[标题], lastAt }
function queueLikeNotice(w) {
  if (!w || !w.userId) return;                        // 匿名/未认领的作品没有收件人
  const st = likeNoticeState.get(w.userId) || { n: 0, works: [], lastAt: 0 };
  st.n += 1;
  if (w.title && !st.works.includes(w.title) && st.works.length < 3) st.works.push(w.title);
  likeNoticeState.set(w.userId, st);
  flushLikeNotice(w.userId, false);
}
function flushLikeNotice(uid, force) {
  const st = likeNoticeState.get(uid);
  if (!st || !st.n) return;
  if (!force && Date.now() - st.lastAt < LIKE_NOTICE_GAP) return;
  const n = st.n;
  const list = st.works.slice();
  const which = list.length === 1 ? `《${list[0]}》` : '';
  const what = list.length > 1 ? `${list.slice(0, 2).join('、')} 等 ${list.length} 件作品` : which;
  st.n = 0;
  st.works = [];
  st.lastAt = Date.now();
  addNotice(uid, {
    kind: 'work-like',
    title: n === 1 ? '作品收到 1 个赞' : `作品收到 ${n} 个赞`,
    text: `${what || '你的作品'} 收到 ${n} 个赞。`,
    // 只涉及一件作品时点了直接跳到它，多件就停在消息里
    workId: list.length === 1 ? (works.find(x => x.title === list[0] && x.userId === uid) || {}).id : undefined
  });
}
// 每 10 分钟扫一遍：攒够 6 小时的分批发出去（发完就清空，不会重复）
setInterval(() => { likeNoticeState.forEach((_, uid) => flushLikeNotice(uid, false)); }, 600000).unref?.();

// ---------- 关注关系（2026-11-15） ----------
// 收藏是「作品级」的动作，关注是「人级」的：一位作者常常只有一两件作品，访客喜欢的其实是这个人。
// 站里之前没有这层关系（作者页只能塞一行外部链接），这里补上最小闭环：
// 关注 → 他发新作 → 站内信告诉我 → 我回来看。
//
// 存储：data/follows.json
//   { edges: [{ from, to, at }],                              // 一条边 = 一次关注
//     notices: { '<authorId>|<uid>': { noticeId, at, n } } }   // 新作通知的节流账
//   · 边单独存一张表，不塞进 users.json：关注是高频动作，不该每次都重写核心用户表；
//   · 内存里两个索引（我关注了谁 / 谁关注我），启动扫一遍，之后读写都是 O(1)；
//   · notices 只服务于「同一位作者 24 小时内只打扰一次」，连发多件合并成一条。
const FOLLOW_MAX_PER_USER = 300;          // 一个人最多关注 300 位作者（站子现在一百多位，够用且能防刷）
const FOLLOW_RATE_PER_HOUR = 60;          // 关注 / 取关：每小时各 60 次
const FOLLOW_NOTICE_GAP = 24 * 3600000;   // 同一作者的合并窗口
const FOLLOW_NOTICE_MAX_FANS = 500;       // 单次最多通知 500 人（纯防意外刷屏，正常远远到不了）
let followStore = readJSON('follows.json', null);
if (!followStore || typeof followStore !== 'object') followStore = {};
if (!Array.isArray(followStore.edges)) followStore.edges = [];
if (!followStore.notices || typeof followStore.notices !== 'object') followStore.notices = {};
let followEdges = followStore.edges;
const followOut = new Map();   // fromId -> Set(toId)
const followIn = new Map();    // toId   -> Set(fromId)
function followReindex() {
  followOut.clear();
  followIn.clear();
  followEdges.forEach(e => {
    if (!e || !e.from || !e.to || e.from === e.to) return;
    if (!followOut.has(e.from)) followOut.set(e.from, new Set());
    followOut.get(e.from).add(e.to);
    if (!followIn.has(e.to)) followIn.set(e.to, new Set());
    followIn.get(e.to).add(e.from);
  });
}
followReindex();
function saveFollows() { writeJSON('follows.json', followStore); }
function isFollowing(fromId, toId) {
  const s = followOut.get(String(fromId));
  return !!(s && s.has(String(toId)));
}
function followerCount(uid) {
  const s = followIn.get(String(uid));
  return s ? s.size : 0;
}
function followingIds(uid) {
  const s = followOut.get(String(uid));
  return s ? Array.from(s) : [];
}
function addFollow(fromId, toId) {
  fromId = String(fromId); toId = String(toId);
  if (!fromId || !toId || fromId === toId) return false;
  if (isFollowing(fromId, toId)) return false;
  followStore.edges.push({ from: fromId, to: toId, at: Date.now() });
  followEdges = followStore.edges;
  if (!followOut.has(fromId)) followOut.set(fromId, new Set());
  followOut.get(fromId).add(toId);
  if (!followIn.has(toId)) followIn.set(toId, new Set());
  followIn.get(toId).add(fromId);
  saveFollows();
  return true;
}
function removeFollow(fromId, toId) {
  fromId = String(fromId); toId = String(toId);
  if (!isFollowing(fromId, toId)) return false;
  followStore.edges = followStore.edges.filter(e => !(e.from === fromId && e.to === toId));
  followEdges = followStore.edges;
  const o = followOut.get(fromId);
  if (o) { o.delete(toId); if (!o.size) followOut.delete(fromId); }
  const i = followIn.get(toId);
  if (i) { i.delete(fromId); if (!i.size) followIn.delete(toId); }
  delete followStore.notices[toId + '|' + fromId];
  saveFollows();
  return true;
}
// 注销账号时清边：别人关注他的、他关注别人的都得断，否则粉丝数会挂着一个不存在的人
function followPurgeUser(uid) {
  uid = String(uid);
  if (!followEdges.some(e => e.from === uid || e.to === uid)) return 0;
  const n = followEdges.filter(e => e.from === uid || e.to === uid).length;
  followStore.edges = followStore.edges.filter(e => e.from !== uid && e.to !== uid);
  followEdges = followStore.edges;
  Object.keys(followStore.notices).forEach(k => { if (k.split('|').includes(uid)) delete followStore.notices[k]; });
  followReindex();
  saveFollows();
  return n;
}
// 节流账只留 7 天：过了合并窗口的记录再没用，留着只会让 follows.json 慢慢变胖
function pruneFollowNotices() {
  const cut = Date.now() - 7 * 86400000;
  const box = followStore.notices;
  Object.keys(box).forEach(k => {
    if ((Number(box[k] && box[k].at) || 0) < cut) delete box[k];
  });
}

// ---------- 标签关注（2026-12-09） ----------
// 作品上的「标签」就是作者可编辑的关键词（keyWordsOf）。关注标签 = 关注一个题材，
// 和「关注作者」平行：作者发新作通知粉丝，标签下新增作品通知关注这个标签的人。
// 存储：data/tag-follows.json
//   { edges:   [{ uid, tag, at }],                             // 一条边 = 一个人关注了一个标签
//     notices: { '<tag>|<uid>': { noticeId, at, n } },          // 同一标签 24h 内合并一条
//     prefs:   { '<uid>': { allMuted, tags: { '<tag>': true } } } } // 退订偏好：全关 / 单个标签关
// 标签的 key 用小写归一（URL / 存储 / 匹配都用它），name 保留首次出现的原样做展示。
const TAG_FOLLOW_MAX = 300;             // 一个人最多关注 300 个标签（站里标签上千，防刷）
const TAG_FOLLOW_RATE = 60;             // 关注 / 取关每小时各 60 次
const TAG_NOTICE_MAX_FANS = 500;        // 单个标签单次最多通知 500 人（纯防意外刷屏）
let tagStore = readJSON('tag-follows.json', null);
if (!tagStore || typeof tagStore !== 'object') tagStore = {};
if (!Array.isArray(tagStore.edges)) tagStore.edges = [];
if (!tagStore.notices || typeof tagStore.notices !== 'object') tagStore.notices = {};
if (!tagStore.prefs || typeof tagStore.prefs !== 'object') tagStore.prefs = {};
// 2026-12-09 逛逛标签条「不再提示」：只记这个人点过哪些标签，供后台统计。
// 前端零行为变化（不隐藏标签、不影响推荐、不取消关注）；跟 prefs（上新通知退订）分开存，
// 免得把「不想再被提醒」和「不想再看到」混成一份数据。
if (!tagStore.dismiss || typeof tagStore.dismiss !== 'object' || Array.isArray(tagStore.dismiss)) tagStore.dismiss = {};

// 2026-12-09 后台标签管理：作品标签来自关键词（含没存过词、现算出来的那部分），
// 改名/删除记在这一层映射里，不把全站作品关键词硬重写一遍——自动词重写后会被冻住，
// 以后同类新作品就再也长不出这个标签。显式存过的词另外同步，让后台编辑器看到的也是新名。
let tagMeta = readJSON('tag-meta.json', null);
if (!tagMeta || typeof tagMeta !== 'object') tagMeta = {};
if (!tagMeta.renames || typeof tagMeta.renames !== 'object') tagMeta.renames = {};
if (!tagMeta.hidden || typeof tagMeta.hidden !== 'object') tagMeta.hidden = {};
function saveTagMeta() { writeJSON('tag-meta.json', tagMeta); }

// 2026-12-09 新词待审池：受控词表外的新词先落这里，暂不进 /tags 广场（作品详情页、搜索照常）。
// 站长在后台「标签管理 → 待审新词」里点通过 / 合并 / 忽略；不处理就等于一直拦着，
// 所以日常零维护，也不会因为「忘了清理」把广场弄脏。
// approved：站长通过过的词存这里（词表是打包在代码里的常量，后台点通过不该逼着改代码发版）。
let tagPending = readJSON('tag-pending.json', null);
if (!tagPending || typeof tagPending !== 'object' || Array.isArray(tagPending)) tagPending = {};
if (!tagMeta.approved || typeof tagMeta.approved !== 'object') tagMeta.approved = {};
function saveTagPending() { writeJSON('tag-pending.json', tagPending); }
function tagIsApproved(name) { const k = tagNormKey(name); return !!(k && tagMeta.approved[k]); }

// 2026-12-10 用户自建标签：标签广场里点「新建标签」提交的词，走 AI 审核后落这份台账。
// 为什么要单独存：作品关键词是作品自己的属性，不能因为用户申请了一个词就改到作品上；
// 另外站长要能回头看见「谁在什么时候申请了什么、AI 为什么放行/拦下」，所以每次申请都留痕。
let tagCreated = readJSON('tag-created.json', null);
if (!tagCreated || typeof tagCreated !== 'object' || !Array.isArray(tagCreated.items)) tagCreated = { items: [] };
function saveTagCreated() { writeJSON('tag-created.json', tagCreated); }

// AI 只判「适不适合当全站题材标签」，不替用户编词：放行就用提交的原文，省得模型顺手造词。
// 判不了（没配 key / 超时 / 返回乱了）一律落 pending 转人工，绝不让故障变成默认通过。
const TAG_CREATE_AI_TIMEOUT = 12000;
async function aiReviewTag(name, reason) {
  const at = Date.now();
  if (!ZHIPU_API_KEY) {
    return { decision: 'pending', by: 'rule', reason: '还没配 AI 审核通道，已转人工确认', at };
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TAG_CREATE_AI_TIMEOUT);
  try {
    const samples = KW_CANON.slice(0, 180).join('、');
    const r = await fetch('https://open.bigmodel.cn/api/paas/v4/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + ZHIPU_API_KEY },
      signal: ctrl.signal,
      body: JSON.stringify({
        model: ZHIPU_MODEL, temperature: 0.1, max_tokens: 200,
        messages: [
          { role: 'system', content:
            '你是独立开发者作品站的标签审核员。判断用户申请的词适不适合作为全站「题材标签」：' +
            '只收具体题材/功能/场景（如记账、字幕、开源、旅行、招聘），不收泛词（好用、推荐、精品、工具）、' +
            '个人名/公司名/广告语/联系方式/违法违规词；意思和已有标签重复的算 reject。\n' +
            '已有标签示例：' + samples + '\n' +
            '只输出一个 JSON 对象：{"decision":"pass|reject","reason":"不超过40字的中文判断"}，不要输出其他内容。' },
          { role: 'user', content: JSON.stringify({ name, reason: String(reason || '').slice(0, 120) }) }
        ]
      })
    });
    if (!r.ok) return { decision: 'pending', by: 'ai', reason: 'AI 审核暂时不可用，已转人工确认', at: Date.now() };
    const data = await r.json();
    const content = (((data.choices || [])[0] || {}).message || {}).content || '';
    const m = content.match(/\{[\s\S]*\}/);
    if (!m) return { decision: 'pending', by: 'ai', reason: 'AI 没给出明确结论，已转人工确认', at: Date.now() };
    const parsed = JSON.parse(m[0]);
    const decision = parsed.decision === 'pass' ? 'pass' : parsed.decision === 'reject' ? 'reject' : 'pending';
    const why = String(parsed.reason || '').replace(/\s+/g, ' ').slice(0, 80);
    return {
      decision, by: 'ai', model: ZHIPU_MODEL, at: Date.now(),
      reason: why || (decision === 'pass' ? 'AI 审核通过' : decision === 'reject' ? 'AI 建议换个更通用的标签名' : 'AI 未给出结论，转人工')
    };
  } catch {
    return { decision: 'pending', by: 'ai', reason: 'AI 审核超时，已转人工确认', at: Date.now() };
  } finally { clearTimeout(timer); }
}

// 关键词入口统一闸门：受控词表归类 → 站长批准过的词追加为合法 → 新词登记待审池。
// 只作用于「作者显式提交的词」；没提交时走 autoKeywords（词本来就出自官方词表，天然合法）。
function classifyWithApproved(list) {
  const r = classifyKeywords(list);
  r.items.forEach(it => { if (!it.legal && tagIsApproved(it.name)) it.legal = true; });
  r.pending = r.items.filter(it => !it.legal).map(it => it.name);
  r.aliased = r.items.filter(it => it.legal && it.from && it.from !== it.name && it.from.toLowerCase() !== it.name.toLowerCase())
    .map(it => ({ from: it.from, to: it.name }));
  return r;
}

// 登记待审新词：同一件作品只记一次；站长已经忽略（ignored）或删除（hidden）的词不再打扰。
function notePendingTags(w, names) {
  if (!w || !Array.isArray(names) || !names.length) return 0;
  const now = Date.now();
  const id = String(w.id || '');
  let n = 0;
  names.forEach(raw => {
    const name = String(raw || '').trim();
    const key = tagNormKey(name);
    if (!key || tagMeta.hidden[key]) return;
    let rec = tagPending[key];
    if (!rec) { rec = tagPending[key] = { name, firstAt: now, lastAt: now, works: [] }; }
    if (Array.isArray(rec.works) === false) rec.works = [];
    rec.lastAt = now;
    if (name && name !== rec.name) rec.name = name;   // 以最近一次的写法为准（作者可能改了大小写）
    if (id && rec.works.indexOf(id) < 0) {
      rec.works.push(id);
      if (rec.works.length > 20) rec.works.splice(0, rec.works.length - 20);   // 只留最近 20 件，够判断了
    }
    n++;
  });
  if (n) saveTagPending();
  return n;
}

// 把入口送来的关键词落进作品，返回归类结果（回包用它告诉作者「有几个新词在等审核」）
function applyKeywordGuard(w, rawList) {
  const r = classifyWithApproved(rawList);
  if (r.pending.length) notePendingTags(w, r.pending);
  w.keywords = r.items.map(it => it.name).slice(0, KW_MAX);
  if (r.aliased.length) w.keywordsAliased = r.aliased.slice(0, KW_MAX);
  else delete w.keywordsAliased;
  return r;
}
let tagEdges = tagStore.edges;
const tagOut = new Map();   // uid  -> Set(tagKey)
const tagIn = new Map();    // tagKey -> Set(uid)
function tagNormKey(t) { return String(t || '').trim().toLowerCase().slice(0, 40); }
function tagReindex() {
  tagOut.clear(); tagIn.clear();
  tagEdges.forEach(e => {
    if (!e || !e.uid || !e.tag) return;
    if (!tagOut.has(e.uid)) tagOut.set(e.uid, new Set());
    tagOut.get(e.uid).add(e.tag);
    if (!tagIn.has(e.tag)) tagIn.set(e.tag, new Set());
    tagIn.get(e.tag).add(e.uid);
  });
}
// 2026-12-10：关注记录的 key 跟广场用同一套归一（关注「AI」= 关注「人工智能」）。
// 广场聚合会归一，这里不迁就变成「关注过 AI，但人工智能页显示未关注」——一次迁移，之后新关注直接存归一 key。
function tagMigrateFollowKeys() {
  let changed = 0;
  const seen = new Set(tagStore.edges.map(e => e && (e.uid + '|' + e.tag)));
  tagStore.edges.forEach(e => {
    if (!e || !e.tag) return;
    const c = canonTag(e.tag);
    const to = tagNormKey(c ? c.name : e.tag);
    if (!to || to === e.tag) return;
    const sig = e.uid + '|' + to;
    if (seen.has(sig)) { e.drop = true; return; }   // 归一后和已有关注撞车，留一条就够
    seen.add(sig); e.tag = to; changed++;
  });
  if (tagStore.edges.some(e => e && e.drop)) {
    tagStore.edges = tagStore.edges.filter(e => !(e && e.drop));
    tagEdges = tagStore.edges;
  }
  // 通知去重记录（tag|uid）和退订偏好（prefs[uid].tags）也按同一 key 挪，否则老 key 会一直留着
  Object.keys(tagStore.notices).forEach(k => {
    const parts = String(k).split('|');
    if (parts.length !== 2) return;
    const c = canonTag(parts[0]);
    const to = tagNormKey(c ? c.name : parts[0]);
    if (!to || to === parts[0]) return;
    if (!tagStore.notices[to + '|' + parts[1]]) tagStore.notices[to + '|' + parts[1]] = tagStore.notices[k];
    delete tagStore.notices[k]; changed++;
  });
  Object.keys(tagStore.prefs).forEach(uid => {
    const p = tagStore.prefs[uid];
    if (!p || !p.tags || typeof p.tags !== 'object') return;
    Object.keys(p.tags).forEach(tag => {
      const c = canonTag(tag);
      const to = tagNormKey(c ? c.name : tag);
      if (!to || to === tag) return;
      if (p.tags[to] === undefined) p.tags[to] = p.tags[tag];
      delete p.tags[tag]; changed++;
    });
  });
  if (changed) saveTagFollows();
}
tagMigrateFollowKeys();
tagReindex();
function saveTagFollows() { writeJSON('tag-follows.json', tagStore); }
function isTagFollowing(uid, tag) { const s = tagOut.get(String(uid)); return !!(s && s.has(tag)); }
function tagFollowerCount(tag) { const s = tagIn.get(tag); return s ? s.size : 0; }
function followingTagKeys(uid) { const s = tagOut.get(String(uid)); return s ? Array.from(s) : []; }
function addTagFollow(uid, tag) {
  uid = String(uid); tag = tagNormKey(tag);
  if (!uid || !tag || isTagFollowing(uid, tag)) return false;
  tagStore.edges.push({ uid, tag, at: Date.now() });
  tagEdges = tagStore.edges;
  if (!tagOut.has(uid)) tagOut.set(uid, new Set());
  tagOut.get(uid).add(tag);
  if (!tagIn.has(tag)) tagIn.set(tag, new Set());
  tagIn.get(tag).add(uid);
  saveTagFollows();
  return true;
}
function removeTagFollow(uid, tag) {
  uid = String(uid); tag = tagNormKey(tag);
  if (!isTagFollowing(uid, tag)) return false;
  tagStore.edges = tagStore.edges.filter(e => !(e.uid === uid && e.tag === tag));
  tagEdges = tagStore.edges;
  const o = tagOut.get(uid); if (o) { o.delete(tag); if (!o.size) tagOut.delete(uid); }
  const i = tagIn.get(tag); if (i) { i.delete(uid); if (!i.size) tagIn.delete(tag); }
  delete tagStore.notices[tag + '|' + uid];
  saveTagFollows();
  return true;
}
function tagPurgeUser(uid) {
  uid = String(uid);
  if (!tagEdges.some(e => e.uid === uid)) return 0;
  const n = tagEdges.filter(e => e.uid === uid).length;
  tagStore.edges = tagStore.edges.filter(e => e.uid !== uid);
  tagEdges = tagStore.edges;
  Object.keys(tagStore.notices).forEach(k => { if (k.split('|').includes(uid)) delete tagStore.notices[k]; });
  delete tagStore.prefs[uid];
  if (tagStore.dismiss) delete tagStore.dismiss[uid];   // 2026-12-09 注销连「不再提示」记录一起清
  tagReindex(); saveTagFollows();
  return n;
}
function tagPrefsOf(uid) {
  const p = tagStore.prefs[String(uid)] || {};
  return { allMuted: p.allMuted === true, tags: (p.tags && typeof p.tags === 'object') ? p.tags : {} };
}
function tagMutedFor(uid, tag) {
  const p = tagPrefsOf(uid);
  return p.allMuted === true || p.tags[tag] === true;
}
// 2026-12-09 逛逛标签条「不再提示」：落库（uid→tag→时间）。
// 2026-12-11 起不再只是「给后台看的信号」：/api/tags 会回 dismissed，前端把它和已关注的标签
// 一起从标签导航里过滤掉；关注状态、推荐加权、上新提醒这些都不受影响。
function tagDismissSet(uid, tag) {
  uid = String(uid); tag = tagNormKey(tag);
  if (!uid || !tag) return false;
  const d = tagStore.dismiss[uid] || (tagStore.dismiss[uid] = {});
  d[tag] = Date.now();
  saveTagFollows();
  return true;
}
// 只认 30 天内的记录：标签条是给发现新题材的，× 多了会把它点空，给个自然过期的口子
// （30 天后这个词可能重新入选），免得变成永久关不掉也恢复不了的死结。
const TAG_DISMISS_TTL = 30 * 86400000;
function tagDismissedOf(uid, tag) {
  const d = tagStore.dismiss[String(uid)];
  const at = d && d[tagNormKey(tag)];
  return !!(at && Date.now() - Number(at) < TAG_DISMISS_TTL);
}
function pruneTagNotices() {
  const cut = Date.now() - 7 * 86400000;
  Object.keys(tagStore.notices).forEach(k => {
    if ((Number(tagStore.notices[k] && tagStore.notices[k].at) || 0) < cut) delete tagStore.notices[k];
  });
}
// 全站标签聚合：扫可见作品的关键词，按出现次数排序。数据量小（四百多件），现算即可，
// 不缓存——后台改了关键词 / 上下架后标签页要立刻跟着变。
//
// 2026-12-10（站长反馈「广场里还有人名 foamzou、Harness、Image、100、2.5」）：
// 写入闸门只挡新提交，存量八百多件作品的关键词还是当年随手填的样子，光靠闸门广场永远清不干净。
// 所以展示层再挡一道——广场只收「精选词表 / 站长通过 / 用户新建过审」的词；
// 作者名、作品名、英文碎片、纯数字这些留在作品上（详情页和搜索照旧命中，不白写），
// 只是不占广场的位子。后台传 { all: true } 拿全量，用来审核 / 合并 / 删除。
// 聚合时就地过一遍 canonTag：'AI' 与 '人工智能'、'Image' 与 '图片' 合成一个入口，
// 不然同一个概念被拆成两个各挂一半作品的标签（2026-12-09 实测 47 件 vs 66 件就是这毛病）。
function tagSquareOk(c) {
  return !!(c && (c.canon || tagIsApproved(c.name)));
}
function tagAggregate(opts) {
  const showAll = !!(opts && opts.all);
  const m = new Map();
  visibleWorks().forEach(w => {
    const seen = new Set();
    tagAggregateWordsOf(w).forEach(raw => {
      const c = canonTag(String(raw || ''));
      if (!c) return;                                   // 纯数字 / 链接 / 空词
      const name = c.name;
      const k = tagNormKey(name);
      if (!k || seen.has(k)) return;
      // 待审新词不进广场：作者的词照常留在作品上（详情页显示、搜索能命中），
      // 只是不参与 /tags 聚合，等站长在后台点头或合并（2026-12-09）
      if (tagPending[k]) return;
      if (!showAll && !tagSquareOk(c)) return;
      seen.add(k);
      let rec = m.get(k);
      // square：这个词够不够格进广场（后台全量列表里能一眼看出哪些被挡在外面）
      if (!rec) { rec = { key: k, name, count: 0, square: tagSquareOk(c) }; m.set(k, rec); }
      rec.count++;
    });
  });
  // 2026-12-10：用户新建、AI（或站长）审核通过的词即使暂时没有作品，也要能在广场里被搜到、被关注，
  // 否则「新建成功」却看不见，用户会以为没提交上。作品一旦挂上这个词，就走上面的正常计数，不重复占位。
  tagCreated.items.forEach(rec => {
    if (!rec || rec.status !== 'approved') return;
    const k = tagNormKey(rec.name);
    if (!k || m.has(k) || tagPending[k] || tagMeta.hidden[k]) return;
    m.set(k, { key: k, name: String(rec.name).slice(0, 40), count: 0, square: true });
  });
  return Array.from(m.values()).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh'));
}

// 同一个标签在不同接口里必须走同一套归一，否则「广场写 96 件、点进去 0 件」。
// tagKeyOf 把 'AI' 归到 '人工智能'；worksUnderTag 用同一口径筛作品。
function tagKeyOf(raw) {
  const c = canonTag(String(raw || ''));
  return tagNormKey(c ? c.name : String(raw || ''));
}
function worksUnderTag(list, key) {
  return (list || []).filter(w => tagAggregateWordsOf(w).some(k => tagKeyOf(k) === key));
}

// 标签审核状态合成（2026-12-10）：广场里的词只有三条来路——作品关键词（没人审过）、
// 站长手动通过（tagMeta.approved）、用户新建且过审（tagCreated）。后台列表要能一眼分清
// 「审过 / 没审过」，所以这里合成一份状态，优先级按「越具体越优先」：用户新建 > 站长通过 > 受控词表 > 未审核。
// 返回一个 reviewOf(key, name) 函数，供后台列表和审核留痕共用，免得两处口径打架。
function buildTagReviewIndex() {
  const created = new Map();
  tagCreated.items.forEach(x => {
    if (!x || x.status !== 'approved') return;
    const k = tagNormKey(x.name);
    if (k) created.set(k, x);
  });
  return function reviewOf(key, name) {
    const cr = created.get(key);
    if (cr) {
      const rv = cr.review || {};
      return {
        review: 'created', reviewAt: Number(rv.at || cr.reviewedAt || cr.at) || 0,
        reviewBy: rv.by === 'ai' ? 'AI' : '站长', reviewNote: String(rv.reason || '')
      };
    }
    const ap = tagMeta.approved[key];
    if (ap) {
      return {
        review: 'approved', reviewAt: Number(ap.at) || 0, reviewBy: '站长',
        reviewNote: ap.from === 'created' ? '用户新建，站长复核通过' : '在待审池点通过'
      };
    }
    const hit = canonTag(name);
    if (hit && hit.legal) {
      return { review: 'canon', reviewAt: 0, reviewBy: '词表', reviewNote: hit.canon ? '受控词表·主题词' : '受控词表·合法词库' };
    }
    return { review: 'unreviewed', reviewAt: 0, reviewBy: '', reviewNote: '作品关键词直接聚合，没经过任何审核' };
  };
}
// 关注的标签上架新作品：每个关注者一条，24h 内同标签合并；已退订的不发。
// 和 notifyFollowersNewWork 平行，但多一层「单标签 / 全部」退订闸。
function notifyTagFollowersNewWork(w) {
  if (!w || !isVisible(w)) return 0;
  const tags = []; const seen = new Set();
  keyWordsOf(w).forEach(raw => {
    const name = String(raw || '').trim(); const k = tagNormKey(name);
    if (!k || seen.has(k)) return;
    seen.add(k); tags.push({ key: k, name });
  });
  if (!tags.length) return 0;
  const authorId = w.userId ? String(w.userId) : '';
  const now = Date.now(); const title = String(w.title || '新作品').slice(0, 40);
  const done = new Set();      // 一件作品有多个标签时，同一个关注者只通知一次
  const fresh = []; let sent = 0, merged = 0;
  tags.forEach(({ key, name }) => {
    const fans = tagIn.get(key);
    if (!fans || !fans.size) return;
    let i = 0;
    fans.forEach(uid => {
      if (++i > TAG_NOTICE_MAX_FANS) return;
      if (authorId && uid === authorId) return;          // 自己的作品不通知自己
      if (done.has(uid)) return;
      if (tagMutedFor(uid, key)) return;                 // 退订了这个标签 / 关了全部标签通知
      if (!users.some(u => u.id === uid)) return;        // 已注销
      done.add(uid);
      const bk = key + '|' + uid;
      const rec = tagStore.notices[bk];
      if (rec && now - (Number(rec.at) || 0) < FOLLOW_NOTICE_GAP) {
        const old = notices.find(n => n.id === rec.noticeId && n.userId === uid);
        if (old) {
          if (old.workId === w.id) return;
          rec.n = (Number(rec.n) || 1) + 1; rec.at = now;
          old.title = `标签「${name}」有新作品`.slice(0, 60);
          old.text = `你关注的标签又有新作品：《${title}》，这段时间的第 ${rec.n} 件。`.slice(0, 300);
          // 2026-12-17 站长定：合并进老通知只更新文案，不再把 read 翻回 false——
          // 翻红会让铃铛反复亮，点开却是几条看过的旧文案，像「没新消息却一直提示」。真正的新通知由 buildNotice 造，照常未读。
          old.tag = name; old.tagKey = key; old.workId = w.id;
          merged++;
          return;
        }
      }
      fresh.push([uid, {
        kind: 'tag-new',
        key: 'tagnew:' + w.id + ':' + uid + ':' + key,
        title: `标签「${name}」有新作品`,
        text: `《${title}》刚发布，去看看 ›`,
        workId: w.id, tag: name, tagKey: key,
        link: '/tag/' + encodeURIComponent(key)
      }]);
      tagStore.notices[bk] = { noticeId: '', at: now, n: 1 };
    });
  });
  if (fresh.length) {
    sent = addNoticeBatch(fresh);
    fresh.forEach(([uid, data]) => {
      const n = notices.find(x => x.userId === uid && x.key === data.key);
      if (n) { const rec = tagStore.notices[data.tagKey + '|' + uid]; if (rec) rec.noticeId = n.id; }
    });
  }
  pruneTagNotices();
  if (sent || merged) saveTagFollows();
  return sent + merged;
}

// 被关注也是消息：但关注一次就弹一条，取关再关注就能刷屏，所以按作者 24 小时合并一条。
// 作品被点赞是 6 小时窗，这里给一天：粉丝数本来就不是即时数字，攒一攒说「3 人关注了你」更体面。
function queueFollowerNotice(authorId, fanId) {
  const fan = users.find(u => u.id === fanId);
  if (!fan) return;
  const key = 'fans|' + authorId;
  const rec = followStore.notices[key];
  const now = Date.now();
  const fanName = displayNameOf(fan.username);
  if (rec && now - (Number(rec.at) || 0) < FOLLOW_NOTICE_GAP) {
    const old = notices.find(x => x.id === rec.noticeId && x.userId === authorId);
    if (old) {
      rec.n = (Number(rec.n) || 1) + 1;
      rec.at = now;
      old.title = `${rec.n} 人关注了你`.slice(0, 60);
      old.text = `最近的是 @${fanName}。他们会在你发新作品时收到一条提醒。`.slice(0, 300);
      // 2026-12-17 站长定：合并更新保留原已读状态，不再翻红（理由同标签上新合并处）
      saveNotices();
      saveFollows();
      return;
    }
  }
  const n = addNotice(authorId, {
    kind: 'follow-new',   // 和「关注的人发新作」共用同一个 kind：消息栏里都挂「关注」这枚标签
    title: `@${fanName} 关注了你`,
    text: '他会在你发新作品时收到一条提醒。'
  });
  if (n) {
    followStore.notices[key] = { noticeId: n.id, at: now, n: 1 };
    pruneFollowNotices();
    saveFollows();
  }
}

// 作品第一次对公众可见：既要告诉百度，也要告诉关注这位作者的人。
// 只在「新东西上线」的三个时刻调用（投稿 / 预告卡上线 / 审核通过 / 后台代建）——
// 编辑、重新上架不打扰关注者：那不是新作品，反复通知等于教人关掉通知。
function announceWorkVisible(w, reason) {
  baiduPushWork(w, reason);
  // 专题自动分类：作品首次上线（投稿直发/审核通过/预告上线/后台代建）都走这里，
  // 用智谱挑最贴的 1-2 个专题写回 w.topicSlugs（异步、不阻塞响应）。
  try { scheduleTopicCls(w); } catch (e) { console.log('[topicCls] 调度失败：' + e.message); }
  // 需求自动分配：同一套智谱，从 /use 的 38 类需求里挑最贴合的写回 w.useSlugs
  // （异步、不阻塞响应；USE_AI_ASSIGN=0 可关）。
  try { scheduleUseAssign(w); } catch (e) { console.log('[useAssign] 调度失败：' + e.message); }
  try { notifyFollowersNewWork(w, reason); } catch (e) { console.log('[follow] 新作通知失败：' + e.message); }
  try { notifyTagFollowersNewWork(w); } catch (e) { console.log('[tagfollow] 标签新作通知失败：' + e.message); }
  // 若是「被邀请来的人」上架的第一件作品，顺手把邀请人的 1000 盏结算掉（幂等，重复调不会重发）
  try { payReferralFirstWork(w); } catch (e) { console.log('[refwork] 邀请奖励结算失败：' + e.message); }
}
function notifyFollowersNewWork(w, reason) {
  if (!w || !w.userId) return 0;                    // 匿名 / 无主作品没有作者，也就没有关注者
  if (!isVisible(w)) return 0;                      // 还在审核 / 还是预告卡：别人点进去看不到，别提前通知
  const authorId = String(w.userId);
  const fans = followIn.get(authorId);
  if (!fans || !fans.size) return 0;
  const author = users.find(u => u.id === authorId);
  if (!author) return 0;
  const shown = displayNameOf(author.username);
  const title = String(w.title || '新作品').slice(0, 40);
  const now = Date.now();
  const fresh = [];
  let merged = 0;
  let seen = 0;
  for (const uid of fans) {
    if (seen++ >= FOLLOW_NOTICE_MAX_FANS) break;
    if (!users.some(u => u.id === uid)) continue;   // 关注者已注销
    const key = authorId + '|' + uid;
    const rec = followStore.notices[key];
    if (rec && now - (Number(rec.at) || 0) < FOLLOW_NOTICE_GAP) {
      // 窗口内已经打扰过一次：改原来那条，不新增（三件连发 = 一条通知）
      const old = notices.find(x => x.id === rec.noticeId && x.userId === uid);
      if (old) {
        if (old.workId === w.id) continue;           // 同一件作品被第二次宣布（投稿→审核通过），不重复计数
        rec.n = (Number(rec.n) || 1) + 1;
        rec.at = now;
        old.text = `${shown} 又发了新作品《${title}》，这段时间的第 ${rec.n} 件。`.slice(0, 300);
        old.workId = w.id;
        // 2026-12-17 站长定：合并更新保留原已读状态，不再翻红（理由同标签上新合并处）
        merged++;
        continue;
      }
    }
    fresh.push([uid, {
      kind: 'follow-new',
      key: 'follow-new:' + w.id + ':' + uid,         // 同一件作品只发一次（重试 / 重复可见不会叠加）
      title: `${shown} 发了新作品`,
      text: `《${title}》刚发布，去看看 ›`,
      workId: w.id
    }]);
    followStore.notices[key] = { noticeId: '', at: now, n: 1 };
  }
  let sent = 0;
  if (fresh.length) {
    sent = addNoticeBatch(fresh);
    // 回填 noticeId（addNoticeBatch 不返回实体）：条数等于关注者数，按 key 反查一次足够
    fresh.forEach(([uid, data]) => {
      const n = notices.find(x => x.userId === uid && x.key === data.key);
      if (n) followStore.notices[authorId + '|' + uid].noticeId = n.id;
    });
  }
  pruneFollowNotices();
  if (sent || merged) saveFollows();
  return sent + merged;
}

// 作品改了东西、作者写了更新说明时才打扰关注者。和「发新作品」分开：
// 同一作者一天内的多次更新合进一条通知（复用 followStore.notices 的 24h 窗口，
// 但 key 前缀 upd| 与「粉丝关注了作者」「作者发新作」隔开，避免互相顶掉）。
function notifyFollowersWorkUpdate(w, note) {
  if (!w || !w.userId || !isVisible(w)) return 0;
  const authorId = String(w.userId);
  const fans = followIn.get(authorId);
  if (!fans || !fans.size) return 0;
  const author = users.find(u => u.id === authorId);
  if (!author) return 0;
  const shown = displayNameOf(author.username);
  const title = String(w.title || '新作品').slice(0, 40);
  const text = String(note || '').slice(0, 120);
  const now = Date.now();
  const fresh = [];
  let merged = 0;
  let seen = 0;
  for (const uid of fans) {
    if (seen++ >= FOLLOW_NOTICE_MAX_FANS) break;
    if (!users.some(u => u.id === uid)) continue;
    const key = 'work-update:' + w.id + ':' + dateKey() + ':' + uid;
    const own = notices.find(x => x.userId === uid && x.key === key);
    if (own) {
      own.text = `${shown} 的《${title}》又更新了：${text}`.slice(0, 300);
      // 2026-12-17 站长定：合并更新保留原已读状态，不再翻红（理由同标签上新合并处）
      merged++;
      continue;
    }
    const mergeKey = 'upd|' + authorId + '|' + uid;
    const rec = followStore.notices[mergeKey];
    if (rec && now - (Number(rec.at) || 0) < FOLLOW_NOTICE_GAP) {
      const old = notices.find(x => x.id === rec.noticeId && x.userId === uid);
      if (old) {
        rec.n = (Number(rec.n) || 1) + 1;
        rec.at = now;
        old.title = `${shown} 更新了 ${rec.n} 件作品`.slice(0, 60);
        old.text = `最新《${title}》：${text}`.slice(0, 300);
        old.workId = w.id;
        // 2026-12-17 站长定：合并更新保留原已读状态，不再翻红（理由同标签上新合并处）
        merged++;
        continue;
      }
    }
    fresh.push([uid, {
      kind: 'follow-new',
      key,
      title: `${shown} 更新了作品`,
      text: `《${title}》：${text}`,
      workId: w.id
    }]);
    followStore.notices[mergeKey] = { noticeId: '', at: now, n: 1 };
  }
  let sent = 0;
  if (fresh.length) {
    sent = addNoticeBatch(fresh);
    fresh.forEach(([uid, data]) => {
      const n = notices.find(x => x.userId === uid && x.key === data.key);
      const rec = followStore.notices['upd|' + authorId + '|' + uid];
      if (n && rec) rec.noticeId = n.id;
    });
  }
  pruneFollowNotices();
  if (merged) saveNotices();
  if (sent || merged) saveFollows();
  return sent + merged;
}

