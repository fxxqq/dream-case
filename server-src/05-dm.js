// ---------- 用户私信（一对一） ----------
// 和上面「私信站长」不是同一套：那个是用户 ↔ 站长的客服通道，落在 notices 的 thread 里；
// 这里是普通用户之间的私聊，单独一份 data/dms.json。
//
// 结构：
//   { threads: [{ id, members:[uidA,uidB], createdBy, createdAt,
//                 reads:{uid:ts}, cleared:{uid:ts}, muted:{uid:ts},
//                 messages:[{ id, from, text, at(ms) }] }] }
//   用户之间的拉黑直接复用 user.blockedUsers，不在这里再存一份。
//
// 几个口径：
//   · 一对用户只有一条 thread（members 排序后存，反查不靠遍历顺序）；
//   · reads / cleared 都是「按人」的时间水位：已读 = 把 reads[uid] 推到当前时间；
//     清空 = 同时把 cleared[uid] 推到现在（对方那边不受影响，新消息照样能进来）；
//   · 私信不进 notices 实体表，而是在 /api/me/notices 里按「有未读的会话」合成条目，
//     读完整个会话条目就消失——不会像普通通知那样留下一条过期红点。
const DM_TEXT_MAX = 500;
const DM_KEEP_PER_THREAD = 200;        // 每个会话最多留 200 条，超了从最旧的丢
const DM_MAX_THREADS = 5000;           // 全站会话上限（超出从最久没动静的丢，极端情况才触发）
// 2026-12-21 站长定：私信全放开。下面三个阈值调到正常聊天永远碰不到的程度，
// 只留作「防脚本高频刷爆 dms.json」的技术兜底，不再是业务限制；
// 真正的内容风险改走「先送达、异步报后台」那条路（见 dmRiskCheckAndReport）。
const DM_NEW_PER_DAY = 2000;           // 每人每天主动开新会话（原 5，放开）
const DM_MSG_PER_MIN = 600;            // 发消息限流（原 20，放开）
const DM_MSG_PER_DAY = 50000;          // 每天发消息（原 300，放开）

// 会话正文保留期：180 天。到期由 pruneDms() 逐条清掉，用户可见口径写在私信列表底部
// （/api/dm/threads 下发 retainDays，前端不写死数字）。
// 口径：私信不是本站主功能，180 天足够覆盖「你上次发的那个链接」；超期再留就不符合最小必要。
// 被举报的消息不靠这里保命——举报时已快照进 reports.json，按投诉记录单独留存。
const DM_RETAIN_DAYS = 180;
const DM_RETAIN_MS = DM_RETAIN_DAYS * 86400000;

// 举报原因（私信场景，「骚扰辱骂」「诈骗欺诈」比公开内容更常见，单独列出来）
const DM_REPORT_REASONS = ['骚扰辱骂', '违法违规', '诈骗欺诈', '垃圾广告', '涉嫌侵权', '内容不当', '其他'];
const DM_REPORT_DEDUPE_MS = 86400000;  // 同一人对同一会话 24 小时内只落一条投诉

// 开关（2026-11-19 站长定：正式放开）。
// 内测期（11-15 至 11-18）是「只有站长能用」，现在默认对所有人开放；出事想一键收口，
// 环境变量 DM_BETA=closed 就退回内测（接口 403 + 前端收起入口），不用改代码。
// 站长永远能用；站长主动找上来的会话，对方也能收到通知、也能回话。
const DM_OPEN = String(process.env.DM_BETA || '').toLowerCase() !== 'closed';
function dmBetaFor(u) { return DM_OPEN || isSiteOwner(u); }
// 这两个人之间的通道能不能用：站长对谁都行；普通人只有「对着站长」才行
function dmPairAllowed(u, peer) {
  if (!u || !peer) return false;
  return dmBetaFor(u) || isSiteOwner(peer);
}
// 内测拦截的统一回应：前端认 beta=true，只提示「内测中」，不当普通报错弹出
function dmBetaDenied(res) {
  return res.status(403).json({ error: '私信暂时关闭了，过阵子再来', beta: true });
}

// 私信资格（2026-12-18 站长定：放开）：手机号核验是唯一的上线门槛。
// 发消息走 publishGate()（服务端硬校验），前端点发送时也会先弹核验窗；验过一次永久有效。
// 原来那套「注册满 3 天 + 酒馆 3 条 / 作品过审 / 绑微信」不再挡人：新号验完手机号就能主动开会话。
// 下面这些不是资格，继续保留：不能给自己发、互相拉黑、对方设为只收聊过的人、会话被举报关闭，
// 以及消息分钟 / 天限额和每天主动开新会话的上限——那是防批量骚扰的止损，不是「用不用得上私信」。

let dmStore = readJSON('dms.json', null);
if (!dmStore || typeof dmStore !== 'object') dmStore = { threads: [] };
if (!Array.isArray(dmStore.threads)) dmStore.threads = [];
const dmThreads = dmStore.threads;
function saveDms() { writeJSON('dms.json', dmStore); }

function dmPeerIdOf(t, uid) {
  const ms = Array.isArray(t && t.members) ? t.members : [];
  return ms[0] === uid ? ms[1] : ms[0];
}
// 一对用户只留一条会话。members 入栈时已按字典序排好，这里仍然两种顺序都认（老数据/手改数据兜底）
function dmThreadOfPair(a, b) {
  return dmThreads.find(t => Array.isArray(t.members) && t.members.length === 2 &&
    ((t.members[0] === a && t.members[1] === b) || (t.members[0] === b && t.members[1] === a))) || null;
}
function dmThreadByIdFor(id, uid) {
  const t = dmThreads.find(x => x && x.id === id);
  if (!t || !Array.isArray(t.members) || t.members.indexOf(uid) === -1) return null;
  return t;
}
function dmPeerUserOf(t, uid) {
  const pid = dmPeerIdOf(t, uid);
  return users.find(u => u.id === pid) || null;
}
function dmPeerOut(u) {
  if (!u) return null;
  return {
    id: u.id,
    username: u.username,
    name: u.nickname || u.username,
    avatar: avatarUrlOf(u),
    path: authorPathOf(u)
  };
}
// 2026-12-26 站长：私信窗顶部展示「TA 的作品」。数据只随 /api/dm/with 下发一次，不放进
// 6 秒轮询的会话接口（别每轮都扫一遍作品表）。口径＝访客真看得见的公开作品：非匿名、
// 已上线、不在站内排除名单、未被访客屏蔽；作者把主页作品收起来了（hideWorks）就尊重
// 本人意思不摆；带 ctxId（正在聊的那件）时把它提到第一张，其余按最新排。只带前 4 件，
// 更多件前端点「全部 N 件」再按需拉 /api/authors 全量。
const DM_PEER_WORKS_LIMIT = 4;
function dmPeerWorksOut(peer, viewer, ctxId) {
  if (!peer || !peer.id || (viewer && viewer.id === peer.id) || peer.hideWorks === true) return { total: 0, items: [] };
  const vis = works.filter(w => w && w.userId === peer.id && isVisible(w) && !isAnonWork(w)
    && !listExcluded(w.id) && (!isEnNow() || isEnWork(w)));
  const list = filterBlocked(vis, viewer).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  const ctx = ctxId ? String(ctxId) : '';
  if (ctx && list.some(w => w.id === ctx)) list.sort((a, b) => (a.id === ctx ? 0 : 1) - (b.id === ctx ? 0 : 1));
  return {
    total: list.length,
    items: list.slice(0, DM_PEER_WORKS_LIMIT).map(w => ({
      id: w.id,
      slug: workSlugOf(w),
      title: w.title || '未命名作品',
      thumb: w.thumb || w.image || '',
      likes: w.likes || 0
    }))
  };
}
// 2026-12-09：作品详情发起的私信带上作品上下文。只认公开且确属收信人的作品，
// 避免把作品 id 当成「能给任意人私信」的通行证；快照随会话保存，作品后来下架也不丢聊天语境。
function dmWorkContextFor(workId, peerId) {
  const id = String(workId || '').trim();
  if (!id) return null;
  const w = works.find(x => x && x.id === id);
  if (!w || !peerId || w.userId !== peerId || !isVisible(w) || isAnonWork(w)) return null;
  return { id: w.id, title: String(w.title || '未命名作品'), cover: String(w.thumb || w.image || ''), path: '/w/' + encodeURIComponent(w.id) };
}
function dmWorkContextOut(t) {
  const c = t && t.workContext;
  if (!c || !c.id) return null;
  return { id: String(c.id), title: String(c.title || '未命名作品'), cover: String(c.cover || ''), path: String(c.path || '/w/' + encodeURIComponent(c.id)) };
}
// 举报取证用的名字：报告落库时把 uid 翻成名字，后台看证据不用再查用户表
function dmUserName(uid) {
  const u = users.find(x => x.id === uid);
  if (!u) return '已注销用户';
  return (u.nickname || u.username || '') + (u.username ? '（@' + u.username + '）' : '');
}
// 举报取证：只截被举报那条 + 前后各 2 条（够判断语境，又不用把整段会话搬进后台）。
// messageId 缺省 = 会话级举报，取对方发来的最后一条当被举报对象。
function dmEvidenceOf(t, uid, messageId) {
  const list = Array.isArray(t.messages) ? t.messages : [];
  let idx = messageId ? list.findIndex(m => m.id === String(messageId)) : -1;
  if (idx < 0) {
    for (let i = list.length - 1; i >= 0; i--) { if (list[i].from !== uid) { idx = i; break; } }
  }
  if (idx < 0) return [];
  const hitId = list[idx].id;
  return list.slice(Math.max(0, idx - 2), idx + 3).map(m => ({
    at: new Date(m.at).toISOString(),
    from: m.from,
    name: dmUserName(m.from),
    text: String(m.text || '').slice(0, 500),
    hit: m.id === hitId
  }));
}
// 2026-12-21 站长定：私信全放开——风险内容不再拦着不让发，改成「先送达、后台检测、命中落审核队列」。
// 与「举报」的区别：举报是用户主动发起（带举报人、可关会话）；这里是系统风控自动提交，复用同一份
// reports.json 和后台「投诉」列表（target='dm'），站长照常在后台看到证据快照并决定要不要关会话。
// 只有明确判违规（命中敏感词 / pass=false）才落队列；接口拿不准（pass=null）不动，避免误伤。
// fire-and-forget：发送接口不 await，用户点发送秒回，检测在后台慢慢跑。
async function dmRiskCheckAndReport(user, peer, t, msg, text) {
  try {
    const hits = [];
    if (hitSensitive(text)) hits.push('命中敏感词库');
    let wx = null;
    try { wx = await wechatMsgCheck(text, user.wechat && user.wechat.openid); } catch (e) { /* 检测异常当没查到 */ }
    if (wx && wx.pass === false) hits.push('微信内容安全：' + (wx.note || '判定违规'));
    let ai = null;
    try { ai = await aiReviewGate('用户私信：' + text); } catch (e) { /* 检测异常当没查到 */ }
    if (ai && ai.pass === false) hits.push('AI 初审：' + (ai.reason || '疑似违规'));
    if (!hits.length) return;

    const now = Date.now();
    // 同一条消息只报一次（异步重入 / 重试兜底）
    if (reports.some(r => r && r.target === 'dm' && r.risk && r.messageId === msg.id)) return;
    reports.push({
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
      target: 'dm',
      risk: true,                                  // 系统风控提交，区别于用户举报
      workId: t.id,
      workTitle: `【私信风控】${dmUserName(user.id)} → ${dmUserName(peer.id)}`,
      reason: '系统风控',
      description: hits.join('；') + '。原文：' + String(text).slice(0, 300),
      contact: '',
      status: '待处理',
      createdAt: new Date().toISOString(),
      createdAtMs: now,
      count: 1,
      dmThreadId: t.id,
      reporterId: user.id,
      reporterName: '系统风控',
      peerId: user.id,                             // 被风控方 = 发信人，后台「关闭这段私信」通知他
      peerName: user.username,
      messageId: msg.id,
      evidence: dmEvidenceOf(t, user.id, msg.id)
    });
    saveReports();
  } catch (e) {
    // 风控落队列失败不能影响已经送达的私信；只记日志
    try { console.error('[dm-risk] 落队列失败', e && e.message); } catch (_) {}
  }
}

// 我这边可见的消息：清空会话之前的旧消息不再回给本人
function dmVisibleMessages(t, uid) {
  const cleared = Number((t.cleared || {})[uid] || 0);
  return (Array.isArray(t.messages) ? t.messages : []).filter(m => m.at > cleared);
}
// 我这边还是未读的消息：别人发的、且晚于「已读水位」和「清空水位」
function dmUnreadMessages(t, uid) {
  const since = Math.max(Number((t.reads || {})[uid] || 0), Number((t.cleared || {})[uid] || 0));
  return (Array.isArray(t.messages) ? t.messages : []).filter(m => m.from !== uid && m.at > since);
}
// 有未读、且这条通道对「我」开放（内测期间普通人只算和站长的会话）
function dmUnreadThreads(u) {
  if (!u || !u.id) return [];
  return dmThreads.filter(t => Array.isArray(t.members) && t.members.indexOf(u.id) !== -1 &&
    dmPairAllowed(u, dmPeerUserOf(t, u.id)) && dmUnreadMessages(t, u.id).length);
}
function dmUnreadCount(u) { return dmUnreadThreads(u).length; }
// 互相拉黑任何一方，私信通道就关掉（复用「拉黑作者」那份名单：作品看不到了，话也别说了）
function dmBlockedBetween(a, b) {
  const an = a && a.username, bn = b && b.username;
  if (!an || !bn) return false;
  return (Array.isArray(a.blockedUsers) && a.blockedUsers.indexOf(bn) !== -1)
      || (Array.isArray(b.blockedUsers) && b.blockedUsers.indexOf(an) !== -1);
}
function dmPolicyOf(u) { return u && u.dmPolicy === 'known' ? 'known' : 'all'; }
// 能不能发：自己不能发自己；任一方拉黑都不行；对方设了「只收聊过的人」时，新会话不允许（续聊照旧）
function dmCanSend(from, to, existing) {
  if (!from || !to) return { ok: false, error: '收信人不存在' };
  if (from.id === to.id) return { ok: false, error: '不能给自己发私信' };
  if (dmBlockedBetween(from, to)) return { ok: false, error: '你们之间已拉黑，不能发私信' };
  if (existing && existing.closed) return { ok: false, error: '这段私信已被关闭' };
  if (!existing && dmPolicyOf(to) === 'known') {
    return { ok: false, error: '对方设置了只接收聊过的人的私信' };
  }
  // 2026-12-18 起这里不再看注册天数 / 发言 / 作品 / 微信：核验手机号由 /api/dm/send 的
  // publishGate() 统一把关，验过就能发。其余拦截（拉黑、隐私设置、关闭会话）上面已处理。
  return { ok: true };
}
function dmThreadOut(t, uid) {
  const peer = dmPeerUserOf(t, uid);
  const msgs = dmVisibleMessages(t, uid);
  const last = msgs[msgs.length - 1] || null;
  const unread = dmUnreadMessages(t, uid);
  return {
    id: t.id,
    peer: dmPeerOut(peer),
    workContext: dmWorkContextOut(t),
    lastText: last ? (last.text.length > 60 ? last.text.slice(0, 60) + '…' : last.text) : '',
    lastAt: last ? new Date(last.at).toISOString() : new Date(t.createdAt || Date.now()).toISOString(),
    lastFrom: last ? last.from : '',
    unread: unread.length,
    muted: !!(t.muted && t.muted[uid]),
    closed: !!t.closed
  };
}
function dmMessagesOut(t, uid) {
  return dmVisibleMessages(t, uid).slice(-DM_KEEP_PER_THREAD).map(m => ({
    id: m.id,
    from: m.from,
    mine: m.from === uid,
    text: m.text,
    at: new Date(m.at).toISOString()
  }));
}
function dmThreadPayload(t, uid) {
  const peer = dmPeerUserOf(t, uid);
  const me = users.find(u => u.id === uid) || {};
  // 2026-12-15：站长要求在「我发出的消息」下显示已读。reads 本来按人各自存、互不外露，
  // 这里只把对方的水位读出来当只读字段下发；不写库、不改未读口径，对方没读过就是 null。
  const peerReadTs = Number((t.reads || {})[dmPeerIdOf(t, uid)] || 0);
  const peerReadAt = peerReadTs ? new Date(peerReadTs).toISOString() : null;
  const blockedByMe = !!(peer && Array.isArray(me.blockedUsers) && me.blockedUsers.indexOf(peer.username) !== -1);
  const blockedMe = !!(peer && Array.isArray(peer.blockedUsers) && peer.blockedUsers.indexOf(me.username) !== -1);
  // 资格不足也锁输入框：canSend=false + reason，前端就地显示差多少（不用另做 UI）
  const gateChk = peer && !t.closed ? dmCanSend(me, peer, t) : { ok: true };
  return {
    threadId: t.id,
    peer: dmPeerOut(peer),
    workContext: dmWorkContextOut(t),
    messages: dmMessagesOut(t, uid),
    peerReadAt,               // 2026-12-15：对方已读水位，前端给「我发出的消息」标已读用
    unread: dmUnreadMessages(t, uid).length,
    muted: !!(t.muted && t.muted[uid]),
    blockedByMe, blockedMe,
    // closed：被举报后由后台关闭的会话。双方都不能再发，历史记录照常读到保留期满
    closed: !!t.closed,
    canSend: !!peer && !blockedByMe && !blockedMe && !t.closed && gateChk.ok,
    reason: gateChk.ok ? '' : (gateChk.error || '暂时不能给对方发私信')
  };
}
// 保留期清理：正文超过 180 天的消息逐条丢掉；清完一条不剩、且最后动静也在保留期外的会话连壳删掉。
// 按「每条消息」算而不是按会话算——活跃会话里的老消息照删，不会因为昨天聊过就多留半年。
// 举报证据不在这里：它已经快照进 reports.json，跟投诉处理记录一起留。
function pruneDms(nowTs) {
  const at = Number(nowTs) || Date.now();
  const cut = at - DM_RETAIN_MS;
  let changed = false;
  for (let i = dmThreads.length - 1; i >= 0; i--) {
    const t = dmThreads[i];
    if (!t || typeof t !== 'object') { dmThreads.splice(i, 1); changed = true; continue; }
    const msgs = Array.isArray(t.messages) ? t.messages : [];
    const kept = msgs.filter(m => Number(m && m.at || 0) > cut);
    if (kept.length !== msgs.length) { t.messages = kept; changed = true; }
    const lastActivity = Number(t.lastAt || t.createdAt || 0);
    if (!kept.length && lastActivity < cut) { dmThreads.splice(i, 1); changed = true; }
  }
  if (changed) saveDms();
  return changed;
}
try { pruneDms(); } catch (e) { /* 启动时清一次，坏数据不该拦住服务起来 */ }
// 站内消息里的「合成私信条目」：一个会话只出一条，内容取最后一条未读。
// 用独立的 kind（dm-user）是为了前端能挂「私信」标签并直接打开会话，而不是走评论那套回复框。
function dmNoticeItems(user) {
  // 内测：只给「通道对我开放」的会话合成条目（普通人只有站长找上来的那条能进铃铛）
  return dmUnreadThreads(user).map(t => {
    const peer = dmPeerUserOf(t, user.id);
    const unread = dmUnreadMessages(t, user.id);
    const last = unread[unread.length - 1];
    const name = peer ? (peer.nickname || peer.username) : '有人';
    return {
      id: 'dm:' + t.id,
      kind: 'dm-user',
      cat: 'msg',
      title: `${name} 给你发了私信`,
      text: last.text.length > 80 ? last.text.slice(0, 80) + '…' : last.text,
      points: 0,
      delta: 0,
      read: false,
      workId: null,
      commentId: null,
      createdAt: new Date(last.at).toISOString(),
      link: '',
      // 会话被设置免打扰时，这条只进列表不弹提示（和公告屏蔽同一个口径）
      muted: !!(t.muted && t.muted[user.id]),
      feedbackId: null,
      thread: [],
      threadId: 'dm:' + t.id,
      dmThreadId: t.id
    };
  });
}

// ---------- 造梦编年史公告（系统消息） ----------
// 两路投递：
//   ① 新用户：注册成功即推一条欢迎语（告诉他有这条时间线，从今天起他也在写）
//   ② 老用户：服务启动时一次性广播，key 去重 —— 重启 / 反复发版只发第一次
// 都属于 announce（站方公告），用户屏蔽提示后照常收到、不弹窗。
const CHRON_URL = '/chronicle';
function pushChronicleWelcome(user) {
  if (!user || !user.id) return null;
  return addNotice(user.id, {
    kind: 'announce',
    key: 'chronicle-announce-1',   // 与老用户广播同 key：一个人这辈子只收一条编年史公告
    link: CHRON_URL,
    title: '「造梦编年史」上线了',
    text: '站里从第一位造梦者到今天的每一件作品、每一条被采纳的建议，都记在这条时间线上了。从今天起，你也在写它 —— 点开看看。'
  });
}
function broadcastChronicleOnce() {
  if (systemNoticeSuppressed('chronicle-announce-1')) return 0;
  const notice = {
    kind: 'announce',
    key: 'chronicle-announce-1',
    link: CHRON_URL,
    title: '「造梦编年史」上线了',
    text: '从第一位造梦者到今天，站里发生的事都记在这条时间线上了：第一批作品、第一批被采纳的建议、第一批被点亮的人。点开看看，你出现在哪一天。'
  };
  const sent = addNoticeBatch(users.filter(u => u && u.id).map(u => [u.id, notice]));
  if (sent) console.log(`[notices] 造梦编年史公告已推送给 ${sent} 位老用户`);
  return sent;
}

// ---------- 2026-11-06 上线通告：小程序上架 + 桌面 PWA 上线 ----------
// 站长流程：文案先在会话里审，确认后把 CHRON_LAUNCH_ANNOUNCE_ENABLED 改为 true 再发版。
// key 独立于编年史公告（chronicle-announce-1），每人只收一次，重启不重发。
const CHRON_LAUNCH_ANNOUNCE_ENABLED = true;   // 2026-11-06 13:01 站长确认文案后开启（发一次，key 去重）
const LAUNCH_ANNOUNCE = {
  key: 'chronicle-launch-2',
  link: '/install',
  title: '小程序上架了，扫一下就走进你的小程序',
  text: '「造梦橱窗」小程序正式上架，扫码即达；随小程序一起上线 3 个站内小程序推荐位，作品推荐从此能投给更精准的用户：他们可以在小程序里一键复制 App Store / 安卓下载链接，也可以直接扫码走进你的小程序——利好小程序、App 开发者'
};
function broadcastLaunchAnnounceOnce() {
  if (!CHRON_LAUNCH_ANNOUNCE_ENABLED || systemNoticeSuppressed(LAUNCH_ANNOUNCE.key)) return 0;
  const notice = { kind: 'announce', ...LAUNCH_ANNOUNCE };
  const sent = addNoticeBatch(users.filter(u => u && u.id).map(u => [u.id, notice]));
  if (sent) console.log(`[notices] 上线通告已推送给 ${sent} 位用户`);
  return sent;
}
function seedLaunchGuestOnce() {
  if (!CHRON_LAUNCH_ANNOUNCE_ENABLED || systemNoticeSuppressed(LAUNCH_ANNOUNCE.key)) return;
  if (guestNotices.some(n => n && n.key === LAUNCH_ANNOUNCE.key)) return;
  guestNotices.unshift({
    id: 'chronicle-launch-guest-2',
    ...LAUNCH_ANNOUNCE,
    active: true,
    createdAt: new Date().toISOString()
  });
  saveGuestNotices();
  console.log('[notices] 上线通告已补发到游客公告条');
}

// ---------- 2026-11-15 「找找」上线：只通知有作品的作者去主页补全 ----------
// 找找（/api/find）拿访客的一句话去撞标题 / 关键词 / 一句话定位 / 作品介绍；
// 定位和介绍都是选填，空着的作品只剩标题能撞。主页作品栏顶部已经有一条「去补全」提示条
// （authorFindStrip），这条消息负责把人带到那儿，顺手说清找找在干什么。
//
// 受众口径（站长要求：只给有作品的用户发）：
//   至少 1 件「已上线 + 非匿名」的作品，且作品挂在这个账号上（w.userId）——
//   主页上本来就空的人点进来只会看到一页档案，这条消息对他没有意义；
//   只有匿名作品的人也不发：主页作品区不显示匿名作品，同样落空。
//
// 不走后台群发：群发只能给一条固定 link，这里每条要落到「收件人自己的主页」，
// 点开就是那几件待补全的作品，少一步找入口。
//
// 站长流程沿用上线通告：文案先审，确认后把 FIND_FILL_ANNOUNCE 改成 true 再发版；
// key 去重，重启 / 反复发版只发第一次。本地预览用 FIND_FILL_ANNOUNCE=1 起一次即可（不写库到线上）。
const FIND_FILL_ANNOUNCE = process.env.FIND_FILL_ANNOUNCE === '1';   // 站长确认文案后改成 true
const FIND_FILL_NOTICE = {
  key: 'find-fill-1',
  title: '「找找」上线了，把作品介绍补上',
  text: '找找在搜索框边上：访客不用先知道作品叫什么，说一句「想把录音转成文字」就行——它把这句话翻成检索条件，去站里真翻一遍。它认标题、关键词、一句话定位和作品介绍；后两样空着，作品就只剩标题能撞。打开个人主页，「作品」栏顶部会列出还差哪几件、缺哪一栏，点「补全」直接跳进那一栏。不用写成广告，把「替谁、什么场景、省了哪一步」说清就够。'
};
function findFillTargets() {
  const owners = new Set(
    works.filter(w => w && w.userId && isVisible(w) && !isAnonWork(w)).map(w => w.userId)
  );
  return users.filter(u => u && u.id && owners.has(u.id));
}
function broadcastFindFillOnce() {
  if (!FIND_FILL_ANNOUNCE || systemNoticeSuppressed(FIND_FILL_NOTICE.key)) return 0;
  const pairs = findFillTargets().map(u => [u.id, {
    kind: 'announce',
    ...FIND_FILL_NOTICE,
    link: authorPathOf(u)          // 收件人自己的主页，落地默认停在「作品」栏
  }]);
  const sent = addNoticeBatch(pairs);
  if (sent) console.log(`[notices] 「找找」补全通告已推送给 ${sent} 位有作品的作者`);
  return sent;
}

// ---------- 2026-12-08 小程序直达链接：提醒存量小程序作品作者去补链接 ----------
// 站点小程序现在支持「小程序链接」一步直达作者的小程序，不用再对用户扫码。
// 存量小程序作品都只有小程序码、没有这个链接，发一条站内信把作者带到自己主页去补。
//
// 受众：至少 1 件「已上线 + 非匿名 + 有小程序形态 + 没填 miniLink」的作品，且作品挂在账号上。
// 只有匿名作品的人收不到（主页不显示匿名作品，也没有编辑入口）；纯 Web 作者不打扰。
// 不走后台群发：群发只能给固定 link，这里每条落到收件人自己的主页，点开就是他的作品栏。
//
// 站长流程沿用上线通告：文案先在会话里审，确认后带 MINILINK_FILL_ANNOUNCE=1 起一次即可；
// key 去重，重启 / 反复发版只发一次。默认关，绝不私自给真实作者发信。
const MINILINK_FILL_ANNOUNCE = process.env.MINILINK_FILL_ANNOUNCE === '1';
// 文案 2026-12-14 更正：右上角「⋯」→「复制链接」拿 #小程序:// 短链的门槛是微信认证，
// 跟手机系统无关——没认证的小程序安卓、苹果都拿不到；认证后两端都能复制。早上那版写成
// 「个人也能复制无需认证、iPhone 没菜单换安卓」是错的，已按此口径改正文并重发不了(去重)。
// 服务端 generateShortLink 另要求非个人主体，那是批量生成/永久链接，别和手动复制混为一谈。
const MINILINK_FILL_NOTICE = {
  key: 'mini-link-fill-1',
  title: '给你的小程序作品补一个一键直达链接',
  text: '你的小程序作品还没填「一键直达链接」，填上后别人点一下就能进你的小程序，不用扫码。获取方法：微信里打开你自己的小程序 → 右上角「⋯」→「复制链接」→ 粘贴到作品编辑的「小程序链接」。注意：这个菜单只有完成微信认证的小程序才有，跟手机系统无关——认证后安卓、苹果都能复制；没认证则都拿不到。拿不到就先不填，小程序码照常留着给网页访客扫，不影响投稿。点开这条消息进主页，作品栏点「编辑」，光标直接落在链接栏。'
};
function miniLinkFillTargets() {
  const owners = new Set(
    works.filter(w => w && w.userId && isVisible(w) && !isAnonWork(w)
      && (typesOf(w).indexOf('小程序') !== -1) && !normMiniLink(w.miniLink))
      .map(w => w.userId)
  );
  return users.filter(u => u && u.id && owners.has(u.id));
}
function broadcastMiniLinkFillOnce() {
  if (!MINILINK_FILL_ANNOUNCE || systemNoticeSuppressed(MINILINK_FILL_NOTICE.key)) return 0;
  const pairs = miniLinkFillTargets().map(u => [u.id, {
    kind: 'announce',
    ...MINILINK_FILL_NOTICE,
    link: authorPathOf(u)
  }]);
  const sent = addNoticeBatch(pairs);
  if (sent) console.log(`[notices] 小程序直达链接补全通告已推送给 ${sent} 位作者`);
  return sent;
}

// ---------- 游客公告条（未登录可见的全站公告） ----------
// 站内消息挂在账号上，未登录的访客没有铃铛收不到；这里另开一条公开通道：
// 页面顶部的公告条，游客也能看到。前端用 localStorage 记住已关闭的（按 key），
// 新增 / 下架由后台「群发通知」页管理。同 key 只保留一条（再发 = 更新文案重新置顶）。
let guestNotices = readJSON('guest-notices.json', []);
function saveGuestNotices() { writeJSON('guest-notices.json', guestNotices); }

