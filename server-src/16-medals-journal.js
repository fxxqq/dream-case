// ================= 造梦勋章 =================
// 定位：勋章是「记录」不是「奖励」——点亮只写一个时间戳，既不发灯火也不进积分账本。
// 所以刷成就零收益：刷子费劲编一个「被拒稿再重做」的剧本，最后只换到一张图。
// 数据落 data/badges.json：
//   users:   { <userId>: { <badgeKey>: <点亮时间戳> } }   一律「拿过就留身上」，不做扣除
//   board:   { week|month|all|peak|weekhot: { workId, userId, at } }  各榜当前冠军（/api/rank 请求时登记）
//   applies: { <userId>: { <badgeKey>: { at, text } } }   L3 开放申请的几枚
const BADGE_FILE = 'badges.json';
let badgeData = readJSON(BADGE_FILE, null);
if (!badgeData || typeof badgeData !== 'object' || Array.isArray(badgeData)) badgeData = {};
for (const k of ['users', 'board', 'applies']) {
  if (!badgeData[k] || typeof badgeData[k] !== 'object' || Array.isArray(badgeData[k])) badgeData[k] = {};
}
let badgeSaveTimer = null;
function saveBadgesSoon() {
  if (badgeSaveTimer) return;
  badgeSaveTimer = setTimeout(() => {
    badgeSaveTimer = null;
    try { writeJSON(BADGE_FILE, badgeData); } catch (e) { console.error('badges 落盘失败：' + e.message); }
  }, 2000);
}

// 待处理的 L3 申请条数（后台 tab 角标用）
function countBadgeApplies() {
  let n = 0;
  for (const uid in badgeData.applies) {
    const box = badgeData.applies[uid];
    if (box && typeof box === 'object') n += Object.keys(box).length;
  }
  return n;
}

// 三层：L1 人人可得（管留存）、L2 有难度（代表能力）、L3 站长授予（造梦者名录）
const BADGE_TIER_DEFS = [
  { key: 'L1', name: '梦的开始', desc: '自动结算 · 人人可得 · 管留存' },
  { key: 'L2', name: '橱窗陈列', desc: '有难度 · 会稀缺 · 代表能力' },
  { key: 'L3', name: '造梦者名录', desc: '站长授予 · 开放的勋章可申请' }
];

// 文案在前端也有一份（预览页），以这里为准：接口直接下发 name/cond/note，前端不再维护第二份
const BADGE_DEFS = [
  { key: 'first_checkin', t: 'L1', icon: 'flame', name: '初入梦境', cond: '首次签到',
    note: '第一次推门进来，就算入梦了。以后来不来都随你，但这枚只有一次机会。' },
  { key: 'streak7', t: 'L1', icon: 'stars', name: '七日不醒', cond: '连续签到 7 天',
    note: '连着七天没醒过来。中间断了重新数，已经拿到的不会掉。' },
  { key: 'days20', t: 'L1', icon: 'door', name: '梦乡常客', cond: '累计签到 20 天',
    note: '不要求连续，来够二十天就行。断签不归零，慢慢攒。' },
  { key: 'comeback', t: 'L1', icon: 'back', name: '梦回旧地', cond: '断签 7 天后再连续签到 7 天',
    note: '走了一阵又回来的人，比一直没走的人更难得。这枚只奖回来，不罚离开。' },
  { key: 'night', t: 'L1', icon: 'moon', name: '三更造梦', cond: '凌晨 0 点至 5 点之间签到',
    note: '别人睡着的时候你还在做东西。一次就够，这枚是给夜里的那点力气。' },
  { key: 'wechat', t: 'L1', icon: 'phone', name: '掌上梦游', cond: '绑定微信（含小程序一键登录）',
    note: '把微信牵到账号上：网页里绑一次，或者用小程序一键登录，都算。之后口袋里也装着一座酒馆。' },

  { key: 'first_work', t: 'L2', icon: 'window', name: '橱窗开张', cond: '首次投稿并通过审核',
    note: '把自己的梦摆进橱窗。作品过审那天自动点亮。' },
  { key: 'works3', t: 'L2', icon: 'shelf', name: '三件成窗', cond: '累计 3 件作品过审',
    note: '一件是兴致，三件才撑得起一扇橱窗。不要求同类，也不要求连续。' },
  { key: 'views1000', t: 'L2', icon: 'chart', name: '千人驻足', cond: '单件作品访问量破 1000',
    note: '橱窗前有人停下脚步，才叫陈列。按作品累计访问算，不看点赞和收藏。' },
  { key: 'week_top', t: 'L2', icon: 'podium', name: '一梦当先', cond: '星梦期刊周榜第一名',
    note: '七天里最亮的那件新作。期刊周榜每周重排，出刊后再过 7 天名次定稿——定稿那一刻的第一才算数，拿过就留在身上。' },
  { key: 'month_top', t: 'L2', icon: 'crown', name: '独占一窗', cond: '星梦期刊月榜第一名',
    note: '一整个月，最好的位置就那一扇窗。每月重排，名次定稿后才揭晓归属，拿过就留在身上。' },
  { key: 'all_top', t: 'L2', icon: 'steps', name: '众梦之首', cond: '总榜第一名',
    note: '全站所有作品里排在最前的那一件。不是一周也不是一月，得一直有人记着它。' },
  { key: 'nanke', t: 'L2', icon: 'cloud', name: '南柯一梦', cond: '坐过高光榜第一，如今已被超越',
    note: '高光榜记的是每件作品最亮的七天。你那七天被人超过了，位置还在榜上留着——做过一场，醒来只剩这个。' },
  { key: 'github', t: 'L2', icon: 'link', name: '心有灵犀', cond: '绑定 GitHub 账号',
    note: '同一个名字，两边都认你。绑上那天自动点亮，不用标开源，也不用等审核。' },
  { key: 'opensource', t: 'L2', icon: 'code', name: '后院开放', cond: '绑定 GitHub 并标注作品开源',
    note: '橱窗在后头，后院也在后头。把代码放出来，别人才学得走。星级不算条件。' },
  { key: 'invite', t: 'L2', icon: 'pass', name: '带你入梦', cond: '邀请 1 位作者注册并投稿',
    note: '把人带进门，还得让他真的摆出一件梦。只算注册不算完成。' },
  { key: 'browse100', t: 'L2', icon: 'eye', name: '梦游橱窗', cond: '累计浏览 100 件作品',
    note: '光看不做也算数。比完就走、挨个点开都算，看客也有看客的勋章。' },
  { key: 'comment20', t: 'L2', icon: 'chat', name: '同梦之人', cond: '在他人作品下留言 20 条',
    note: '一句「我用了，好用」比点赞有用。自己作品下的留言不算。' },
  // 百炼成金（2026-12-11 站长定）：单件作品收藏满 100。归 L2 自动结算——站长给的成品 SVG
  // 是 L3 金棕色系，但 L3 在本站语义是「站长授予」，自动结算塞进去会冒出申请框/待授予文案，
  // 所以层级按结算方式走 L2，「造梦者名录」的金棕质感由 svg 成品图保留。svg 字段随 def 下发，
  // 前端 medals.html 见到就渲染彩色图，没这张图时回落到 icon+形状剪影。
  { key: 'fav100', t: 'L2', icon: 'crown', name: '百炼成金', cond: '单件作品累计 100 个收藏',
    note: '一件作品被收藏一百次，比一百件作品各被收藏一次难。有人反复回来看，才愿意把它存起来。',
    svg: '/badges/bailian.svg' },

  // 造梦元老：判据只有一条——按注册时间排序取前 50 个账号（见 veteranIds）。名字还是手授类的，
  // 但不用站长一枚枚点：谁够格自己算得出来，条件文案也照着这条线写，别写成没法核的说法。
  { key: 'veteran', t: 'L3', icon: 'key', name: '造梦元老', cond: '前 50 个注册用户',
    note: '按注册时间算，最早注册的五十个账号一人一枚。满五十就封口，往后的再早也进不来了。', by: '站长', limit: 50 },
  { key: 'first_window', t: 'L3', icon: 'flag', name: '开窗之人', cond: '站内最早 10 件作品的作者',
    note: '最早把东西摆上来的十个人。这扇橱窗是他们开的，一共十枚，不再新增。', by: '站长' },
  { key: 'idea_maker', t: 'L3', icon: 'hand', name: '圆梦之人', cond: '提的建议改动了产品本身',
    note: '不是提需求，是发现了问题并说清了怎么改。你的话让别人的梦更好做。', by: '站长', canApply: true },
  { key: 'guardian', t: 'L3', icon: 'shield', name: '守梦之人', cond: '长期维持站点秩序、带新人',
    note: '审核、答疑、劝架、补漏——这些没人看见的活，都是他们在撑。一年最多授几位。', by: '站长', canApply: true },
  // 铸梦之人：给参与本站开发的人（写代码 / 修 Bug / 补底层），和「圆梦之人」分开——
  // 那枚奖的是「说清了怎么改」，这枚奖的是「自己动手改了」。条件写「改动已并入站点」而不是
  // 「参与开发」，是为了有个能核的凭据：口头聊过不算，得真有一处改动落在站上。
  { key: 'forge_maker', t: 'L3', icon: 'hammer', name: '铸梦之人', cond: '参与本站开发，改动已并入站点',
    note: '写代码、修 Bug、补底层——这些活在页面上看不见，但橱窗能立住，是因为后面有人在打铁。', by: '站长', canApply: true },
  // 解梦之人（2026-12-19 站长定）：奖给优质评论。质量机器判不了，纯站长手授、不开放申请。
  // 和 L2 的 comment20「同梦之人」错开——那枚按条数自动结算，这枚按质量由站长点名，守住稀缺。
  { key: 'interpreter', t: 'L3', icon: 'chat', name: '解梦之人', cond: '一条评论被站长记住',
    note: '好评论比点赞难写。有人读完一个梦，肯把它读懂了再说出来，做东西的人看了会记着。这枚不多给，碰到一条算一条。', by: '站长' }
];

// 造梦元老的名单：按 createdAt 排序取前 VETERAN_LIMIT 个账号。每次现算不缓存——
// 站里就几十上百个账号，一次排序的开销可以忽略，缓存反而要额外处理「有人新注册」的失效。
// 只认注册时间，不认「有没有投过稿」：签到就走的看客也是前五十个进来的人。
const VETERAN_LIMIT = 50;
function veteranIds() {
  return new Set(users.filter(u => u && u.id && u.createdAt)
    .sort((a, b) => (Date.parse(a.createdAt) || 0) - (Date.parse(b.createdAt) || 0))
    .slice(0, VETERAN_LIMIT).map(u => u.id));
}

// 榜单三枚里的周/月两枚（2026-11-18 站长定）：只认「定榜后」的结果。
// 起因：原来 /api/rank 每次算出结果就顺手发勋章，一周之内名次来回换，一梦当先发出去 7 个人——
// 「周榜第一名」一周只该有一个。星梦期刊的定稿档案（data/journals.json，phase=closed）里
// 每期名次冻结不再改写，正好是「定榜后」的权威名单：定稿那一刻的第 1 名才发。
// 无主作品（匿名投稿、种子作品）没有 authorId，勋章发不到人身上，跳过往后找下一位。
function journalChampionUid(issue) {
  const list = Array.isArray(issue && issue.list) ? issue.list : [];
  const hit = list.slice().sort((a, b) => (a.rank || 99) - (b.rank || 99)).find(e => e && e.authorId);
  if (!hit) return null;
  // 点亮日期用定稿日（finalAt），比 awardBadge 落档时间更贴近「定榜那一刻」
  const at = Date.parse((issue.finalAt || '') + 'T00:00:00')
    || Date.parse(issue.frozenAt || '') || Date.now();
  return { uid: hit.authorId, at };
}

let champHonorsCache = { at: 0, data: null };
function championHonors() {
  if (champHonorsCache.data && Date.now() - champHonorsCache.at < 60e3) return champHonorsCache.data;
  const out = { week: {}, month: {} };
  for (const type of ['week', 'month']) {
    for (const key of Object.keys(journals[type] || {})) {
      const iss = journals[type][key];
      if (!iss || iss.phase !== 'closed') continue;
      const c = journalChampionUid(iss);
      // 同一个人多期夺冠只记最早那次的定稿日（点亮日期取第一回）
      if (c && (!out[type][c.uid] || c.at < out[type][c.uid])) out[type][c.uid] = c.at;
    }
  }
  champHonorsCache = { at: Date.now(), data: out };
  return out;
}

// 定稿档案里已有的冠军补点亮：启动时跑一遍（幂等，silent——往期的荣誉不该在今天刷一波通知）。
// 之后的期由 journalCut 定稿那一刻实时发（不 silent，正常推通知）。
function awardJournalChampions() {
  const h = championHonors();
  let n = 0;
  for (const [key, map] of [['week_top', h.week], ['month_top', h.month]]) {
    for (const uid of Object.keys(map)) if (awardBadge(uid, key, true)) n++;
  }
  return n;
}

// 把「某个人现在够不够格」需要的数据一次算完：20 枚勋章里十几枚都要扫作品/评论/访问，
// 分开写就是十几次全量遍历。数据量不大（几十件作品），但没必要每条都重扫一遍。
// 整站索引（2026-12-24 加）：badgeFacts 原本每算一个用户就把 works/users/comments/workVisits 全表扫一遍，
// 280 个账号 × 每账号扫全表，autoBadgeCounts 一轮 ~4 秒把事件循环堵住（每 5 分钟一次）。
// 改成整站索引算一次（15 秒内复用）、每个用户只读自己那一份。
let badgeFactsIndexCache = null;
const BADGE_FACTS_INDEX_TTL = 15 * 1000;
function badgeFactsIndex() {
  if (badgeFactsIndexCache && Date.now() - badgeFactsIndexCache.at < BADGE_FACTS_INDEX_TTL) return badgeFactsIndexCache.idx;
  const ownerOf = new Map();
  const mineByUser = new Map();   // uid -> 该用户未删作品（口径同 works.filter(w => w.userId === uid && !w.deleted)）
  const workByUser = new Map();   // uid -> 是否有未删作品（邀请口径）
  for (const w of works) {
    if (!w) continue;
    ownerOf.set(w.id, w.userId);
    if (!w.userId || w.deleted) continue;
    let arr = mineByUser.get(w.userId);
    if (!arr) mineByUser.set(w.userId, arr = []);
    arr.push(w);
    workByUser.set(w.userId, true);
  }
  const browsedBy = new Map();    // uid -> 浏览过的作品数（workVisits 的 uv 键以 u:<uid> 开头）
  for (const id in workVisits) {
    const v = workVisits[id];
    if (!v || !v.uv) continue;
    for (const k in v.uv) {
      if (k.charCodeAt(0) === 117 && k.charCodeAt(1) === 58) {
        const uid = k.slice(2);
        browsedBy.set(uid, (browsedBy.get(uid) || 0) + 1);
      }
    }
  }
  const cmtsBy = new Map();       // uid -> 在别人作品下的非匿名留言数
  for (const c of comments) {
    if (!c || c.anon || !c.userId) continue;
    const owner = ownerOf.get(c.workId);
    if (owner && owner !== c.userId) cmtsBy.set(c.userId, (cmtsBy.get(c.userId) || 0) + 1);
  }
  const invitedOk = new Set();    // 邀请人 username：被邀请人至少有一件未删作品
  for (const u of users) {
    if (u && u.invitedBy && workByUser.get(u.id)) invitedOk.add(u.invitedBy);
  }
  const idx = { ownerOf, mineByUser, browsedBy, cmtsBy, invitedOk, veterans: veteranIds(), champs: championHonors() };
  badgeFactsIndexCache = { at: Date.now(), idx };
  return idx;
}
function badgeFacts(user) {
  const uid = user.id;
  const rec = shareRecOf(uid);
  const ck = rec.checkin || {};
  // 签到流水：老数据没有逐日记录，只能靠积分流水里的 checkin 条目兜底（上限 60 条，够到 20 天门槛）
  const logs = (Array.isArray(rec.log) ? rec.log : []).filter(e => e && e.kind === 'checkin' && e.t);
  const ckDays = Math.max(Number(ck.days || 0), logs.length, ck.last ? 1 : 0);
  const bestStreak = Math.max(Number(ck.maxStreak || 0), Number(ck.streak || 0));
  const nightAt = Number(ck.nightAt || 0) || logs.reduce((hit, e) => {
    if (hit) return hit;
    const h = new Date(e.t).getHours();
    return h >= 0 && h < 5 ? e.t : 0;
  }, 0);
  // 断签 7 天、回来又连签 7 天：新字段优先；历史数据用流水里的签到日期序列倒推
  let comeback = !!(Number(ck.backGap || 0) >= 7 && Number(ck.backStreak || 0) >= 7);
  if (!comeback && logs.length > 1) {
    const days = [...new Set(logs.map(e => dateKey(new Date(e.t))))].sort();
    for (let i = 1; i < days.length && !comeback; i++) {
      const gap = Math.round((Date.parse(days[i]) - Date.parse(days[i - 1])) / 86400e3);
      if (gap < 8) continue;
      let run = 1;
      for (let j = i + 1; j < days.length; j++) {
        if (Math.round((Date.parse(days[j]) - Date.parse(days[j - 1])) / 86400e3) !== 1) break;
        run++;
      }
      if (run >= 7) comeback = true;
    }
  }
  const idx = badgeFactsIndex();
  const mine = idx.mineByUser.get(uid) || [];
  const approved = mine.filter(w => isPublished(w));
  const maxPv = mine.reduce((m, w) => Math.max(m, (workPvUv(w.id, 36500) || {}).pv || 0), 0);
  // 百炼成金（2026-12-11）：单件作品最高收藏数。w.favs 是聚合计数（收藏动作在它上面 +1），
  // 只算作者自己的未删作品，跟 maxPv 一个口径——收藏不到别人作品头上。
  const maxFav = mine.reduce((m, w) => Math.max(m, Number(w.favs) || 0), 0);
  // 浏览过的作品数：work-visits 的 uv 键里有 u:<uid> 就说明这个人点开过（uv 不按天过期）
  // 浏览过的作品数：work-visits 的 uv 键里有 u:<uid> 就说明这个人点开过（uv 不按天过期）
  const browsed = idx.browsedBy.get(uid) || 0;
  // 在别人作品下的留言：排除匿名（匿名没有 userId 也算不出）和自己的作品
  const myCmts = idx.cmtsBy.get(uid) || 0;
  // 邀请：只有一端记录 invitedBy（被邀请人身上），被邀请人还得真投过稿
  const invitedOk = idx.invitedOk.has(user.username);
  const champs = idx.champs;
  return {
    veteran: idx.veterans.has(uid),
    ckDays, bestStreak, nightAt, comeback,
    wechat: !!(user.wechat && user.wechat.openid),
    github: !!(user.github && user.github.id),
    opensource: !!(user.github && user.github.id) && mine.some(w => w.openSource === true),
    approved: approved.length,
    maxPv,
    maxFav,
    invite: invitedOk,
    browsed,
    comments: myCmts,
    // 周/月两枚榜单勋章的点亮依据：定稿档案现算（总榜没有定稿那一刻，仍走 badges 记录）
    weekChampAt: champs.week[uid] || 0,
    monthChampAt: champs.month[uid] || 0,
    badges: badgeData.users[uid] || {}
  };
}

// 每枚勋章的进度：ok = 够格；now/goal 都有值时前端画进度条
function badgeProgress(key, f) {
  switch (key) {
    case 'first_checkin': return { ok: f.ckDays >= 1, now: f.ckDays, goal: 1 };
    case 'streak7':       return { ok: f.bestStreak >= 7, now: f.bestStreak, goal: 7 };
    case 'days20':        return { ok: f.ckDays >= 20, now: f.ckDays, goal: 20 };
    case 'comeback':      return { ok: f.comeback };
    case 'night':         return { ok: !!f.nightAt };
    case 'wechat':        return { ok: f.wechat };
    case 'first_work':    return { ok: f.approved >= 1, now: f.approved, goal: 1 };
    case 'works3':        return { ok: f.approved >= 3, now: f.approved, goal: 3 };
    case 'views1000':     return { ok: f.maxPv >= 1000, now: f.maxPv, goal: 1000 };
    case 'fav100':        return { ok: f.maxFav >= 100, now: f.maxFav, goal: 100 };
    case 'week_top':      return { ok: !!f.weekChampAt };
    case 'month_top':     return { ok: !!f.monthChampAt };
    // 总榜没有定稿那一刻（实时分一直在变），这枚保持实时口径：badges.json 里记了就算
    case 'all_top':       return { ok: !!f.badges.all_top };
    case 'nanke':         return { ok: !!f.badges.nanke };
    case 'github':        return { ok: f.github };
    case 'opensource':    return { ok: f.opensource };
    case 'invite':        return { ok: f.invite };
    case 'browse100':     return { ok: f.browsed >= 100, now: f.browsed, goal: 100 };
    case 'comment20':     return { ok: f.comments >= 20, now: f.comments, goal: 20 };
    case 'veteran':       return { ok: f.veteran };
    default:              return { ok: false };   // L3 只能手授
  }
}

// 点亮一枚：一次性，拿过不再重发。silent = 只在用户主动打开勋章页补录，不推通知
// （第一次进页面可能一口气补上五六枚，全推通知会刷屏）
function awardBadge(uid, key, silent) {
  if (!uid) return false;
  const def = BADGE_DEFS.find(d => d.key === key);
  if (!def) return false;
  const rec = badgeData.users[uid] || (badgeData.users[uid] = {});
  if (rec[key]) return false;
  rec[key] = Date.now();
  saveBadgesSoon();
  if (!silent) {
    try {
      addNotice(uid, {
        kind: 'system',
        key: 'badge:' + key,
        title: '点亮勋章 · ' + def.name,
        text: '「' + def.name + '」：' + def.cond,
        // 2026-12-07 带 #embedBand 锚点：勋章页底部就是「可外挂徽章」领取区，
        // 点通知进来直接落在那里，别让人滚半天才发现（入口深是这个功能最大短板）
        link: '/medals#embedBand'
      });
    } catch (e) { /* 通知失败不影响点亮 */ }
  }
  return true;
}

// 榜单冠军登记：/api/rank 每次算出结果时顺手比一下（只比 workId，没变就 return，开销接近 0）
// 只有「综合榜 + 没加形态筛选」才算数——切到点赞榜的第一名不是这枚勋章要的那个人。
// 站内有种子作品（seed*）没有 userId，够不到任何人；这类作品排在前面时不能把整枚勋章堵死，
// 所以取「榜单上第一个有主的作品」算冠军——文案说的还是那个榜的第一，只是不认无主作品。
function recordChampion(period, sorted) {
  const w = (sorted || []).find(x => x && x.userId);
  if (!w) return;
  const prev = badgeData.board[period];
  if (prev && prev.workId === w.id) return;
  badgeData.board[period] = { workId: w.id, userId: w.userId, at: Date.now() };
  // 周/月两枚 2026-11-18 起改「定稿才发」（见 championHonors / journalCut）：
  // 实时名次一天能换好几个主人，当场发等于把「周榜第一」发成「某一瞬间的第一」。
  // 总榜没有定稿那一刻（实时分一直在涨），这枚保留实时口径：谁是当下的第一就归谁，被超过不收回。
  if (period === 'all') awardBadge(w.userId, 'all_top');
  else if (period === 'peak') {
    // 高光榜是「每件作品最亮的七天」，只涨不跌：冠军被换掉只有一种可能——有人做出了更亮的七天。
    // 这枚不发给新冠军，发给旧冠军：你坐过那个位置，如今被超过了，这才是南柯。
    if (prev && prev.userId && prev.userId !== w.userId) awardBadge(prev.userId, 'nanke');
  }
  saveBadgesSoon();
}

// 开窗之人：站内最早 10 件作品的作者，启动时自动结算。
// 幂等（awardBadge 拿过不重发），每次启动都跑一遍也没副作用；种子作品（seed*）无主，天然被过滤。
// 只排除已删除的：哪怕作品后来转回草稿/待审，它「最早摆上来」的事实不变。
function awardFirstWindowBadges() {
  const early = works.filter(w => w && w.userId && !w.deleted)
    .sort((a, b) => (Date.parse(a.createdAt) || 0) - (Date.parse(b.createdAt) || 0))
    .slice(0, 10);
  let n = 0;
  for (const w of early) if (awardBadge(w.userId, 'first_window')) n++;
  if (n) console.log('[badges] 开窗之人 自动授予 ' + n + ' 人');
}
awardFirstWindowBadges();

// 造梦元老：启动时把已经在名单里的人一次点亮（silent，不推通知）。
// 之后新注册的人只要还落在前五十，打开勋章页时 computeBadges 会顺手补录，不必等下次重启。
function awardVeteranBadges() {
  let n = 0;
  for (const id of veteranIds()) if (awardBadge(id, 'veteran', true)) n++;
  if (n) console.log('[badges] 造梦元老 自动授予 ' + n + ' 人');
}
awardVeteranBadges();

// 榜单勋章（周/月两枚）按定稿档案补扫：启动后跑一遍（journals 在文件后段才加载完，所以挂 setTimeout）。
// 幂等：awardBadge 拿过不重发。之前按实时榜发出去的记录不在这里删——清账走一次性脚本（带备份），不写进启动流程。
setTimeout(() => {
  try {
    const n = awardJournalChampions();
    if (n) console.log('[badges] 榜单勋章按定稿补录 ' + n + ' 条');
  } catch (e) { console.error('[badges] 定稿冠军补扫失败：' + e.message); }
}, 9000).unref?.();

// 自动结算的勋章：人数按「现在真够格的人」算（2026-11-18）
// 起因：站长截图「心有灵犀」写 4 人已获得，可线上绑了 GitHub 的账号有 19 个；「三件成窗」也只剩 1 个。
// 根因是 badges.json 只在**这个用户自己打开勋章页**时才补录一条（computeBadges 里的懒补录），
// 绝大多数够格的人从没点进 /medals，所以拿它当人数，等于在数「点过勋章页的人」。
// 口径：
//   · def.by 的手授类还是数 badges.json —— 「已授 N / 上限」说的是站长点过名的人头，不能拿够格人数替；
//   · 其余自动结算的，数「够格人数」（badgeProgress 现算）。
// 代价是每个账号都要跑一遍 badgeFacts（要扫作品/评论/访问，线上 279 个账号一次约 0.3s）。
// 所以：缓存 5 分钟 + 启动后预热一次 + 每 5 分钟后台刷新一次，别让打开勋章页的那个人等这次全量扫描。
// 勋章人数是慢变量，就算晚 5 分钟才反映出「刚绑了 GitHub」，也没人会为这个较真。
let badgeAutoCountCache = { at: 0, counts: null };
const BADGE_AUTO_COUNT_TTL = 5 * 60e3;
function autoBadgeCounts(force) {
  if (!force && badgeAutoCountCache.counts && Date.now() - badgeAutoCountCache.at < BADGE_AUTO_COUNT_TTL) {
    return badgeAutoCountCache.counts;
  }
  const counts = {};
  for (const u of users) {
    if (!u || !u.id) continue;
    let f;
    try { f = badgeFacts(u); } catch { continue; }
    for (const def of BADGE_DEFS) {
      if (def.by) continue;                 // 手授类不走这条
      let p;
      try { p = badgeProgress(def.key, f); } catch { continue; }
      if (p && p.ok) counts[def.key] = (counts[def.key] || 0) + 1;
    }
  }
  badgeAutoCountCache = { at: Date.now(), counts };
  return counts;
}
// 预热 + 定时刷新（失败了不影响请求，请求时还会再算）
setTimeout(() => { try { autoBadgeCounts(true); } catch (e) { console.error('[badges] 人数预热失败：' + e.message); } }, 8000);
setInterval(() => { try { autoBadgeCounts(true); } catch { /* 下一轮再说 */ } }, BADGE_AUTO_COUNT_TTL).unref();

// 组装给前端的完整列表：state(on/doing/off) + 点亮时间 + 进度 + 申请状态 + 全站授予人数
function computeBadges(user) {
  const f = user ? badgeFacts(user) : null;
  // 两类人数分开数：手授类用 badges.json 的真记录（说明稀缺：「已授 12 / 50 人」），
  // 自动结算的用现算的够格人数（见上面 autoBadgeCounts 的口径说明）。
  const handed = {};
  for (const rec of Object.values(badgeData.users)) {
    for (const k in rec) if (rec[k]) handed[k] = (handed[k] || 0) + 1;
  }
  const auto = autoBadgeCounts();
  return BADGE_DEFS.map(def => {
    const out = { ...def, count: def.by ? (handed[def.key] || 0) : (auto[def.key] || 0) };
    if (!user) return { ...out, state: 'off' };
    // 周/月两枚的点亮状态跟「够格判定」同一个来源（定稿档案现算）：
    // badges.json 里的旧实时记录不能拿来当点亮依据，否则会出现「卡片亮着、人数里又没他」的对不上。
    const rec = badgeData.users[user.id] || {};
    const at = def.key === 'week_top' ? (f.weekChampAt || 0)
      : def.key === 'month_top' ? (f.monthChampAt || 0)
      : (rec[def.key] || 0);
    const p = badgeProgress(def.key, f);
    // 已经够格但还没记过（比如上线前就签过 20 天）：这次访问补录一条，不推通知
    if (!at && p.ok) { awardBadge(user.id, def.key, true); }
    const stamp = at || (p.ok ? Date.now() : 0);
    if (stamp) {
      out.state = 'on';
      out.at = dateKey(new Date(stamp));
    } else if (p.goal) {
      out.state = 'doing';
      out.now = p.now;
      out.goal = p.goal;
    } else {
      out.state = 'off';
    }
    const ap = (badgeData.applies[user.id] || {})[def.key];
    if (ap) out.applied = { at: dateKey(new Date(ap.at)), text: ap.text || '' };
    return out;
  });
}

app.get('/api/me/badges', (req, res) => {
  const user = currentUser(req);
  res.set('Cache-Control', 'no-store');
  const badges = computeBadges(user);
  res.json({
    loggedIn: !!user,
    name: user ? displayNameOf(user.username) : '',
    tiers: BADGE_TIER_DEFS,
    tally: { on: badges.filter(b => b.state === 'on').length, total: badges.length },
    badges
  });
});

// L3 里开放申请的两枚：提交一段说明，等站长在后台看
app.post('/api/me/badges/apply', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!rateLimit('badgeapply:' + user.id, 5, 60000)) return res.status(429).json({ error: '操作太频繁，稍等一下' });
  const key = String((req.body || {}).key || '');
  const text = String((req.body || {}).text || '').replace(/[<>]/g, '').trim().slice(0, 200);
  const def = BADGE_DEFS.find(d => d.key === key);
  if (!def || !def.canApply) return res.status(400).json({ error: '这枚不能申请' });
  if (!text) return res.status(400).json({ error: '写两句吧，站长得知道为什么该给你' });
  const box = badgeData.applies[user.id] || (badgeData.applies[user.id] = {});
  if (box[key]) return res.status(400).json({ error: '已经提交过了，等站长看一眼' });
  box[key] = { at: Date.now(), text };
  saveBadgesSoon();
  res.json({ ok: true, badges: computeBadges(user) });
});

app.delete('/api/me/badges/apply/:key', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const box = badgeData.applies[user.id];
  if (box && box[req.params.key]) {
    delete box[req.params.key];
    saveBadgesSoon();
  }
  res.json({ ok: true, badges: computeBadges(user) });
});

// ========== 可外挂徽章（2026-12-07）：今日第一 / 昨日之星 / 本周精选 / ... ==========
// 产品动机：站内的勋章只在站内生效，作者拿到名次后没有能带走的资产。六档 SVG 徽章让作者
// 贴到自己主页 / GitHub README / 小红书封面，变成持续的品牌曝光和回链流量。
// 快照制：领取那一刻把「档位 + 作品 + 名次 + 日期 + 作者唯一ID + 回链」全部写死进 token，
// 之后榜单怎么变、作品下不上架，已签发的徽章都不改（Product Hunt 的 Product of the Day 同款）。
// 回链走现成的外宣归因：?fr=badge&ref=<作者唯一ID>，落地 captureFr → /api/fr/visit，
// 既记渠道 badge 又给作者累计外宣来访人数，满 100 发里程碑灯火——不用另建一套统计。
const EMBED_BADGE_FILE = 'embed-badges.json';   // fileOf() 会拼 DATA_DIR，此处只传文件名
// 六档的判定口径，全部复用现成榜单选出来的真实作品，不另起一套分数。
// daily   = 已归档的「每日之星」冠军（昨天 0 点结算，稳定不再变）+ 今天实时领先
// daystar = 昨日之星：只认 0 点归档的每日冠军，可翻全部历史（与 /stars 档案同口径），
//           定格夺冠那一天；今天还没结算的实时领先不算，冠军以归档那一刻为准。
// weekly  = 本周精选出榜池（近 14 天综合分前 N + 站长增补，与首页精选同口径）
// top10   = 星梦榜综合总榜前 10（period=all&by=hot，带新作/更新加权的那份排序）
// week20  = 本周热榜前 20（period=weekhot&by=hot，本周有互动的作品按周增量分排；
//           注意不是已下线的日冠军周榜——那个池子只有本周 7 位冠军，根本没有第 8~20 名）
// month50 = 近 30 日榜前 50（period=month&by=hot，近 30 天上架作品按日均分排）
const EMBED_BADGE_TIERS = [
  { key: 'daily',   name: '今日第一',       en: 'DAILY #1',        color: '#f59e0b', color2: '#ffd66b' },
  { key: 'daystar', name: '昨日之星',       en: 'STAR OF THE DAY', color: '#b45309', color2: '#fcd34d' },
  { key: 'weekly',  name: '本周精选',       en: 'WEEKLY FEATURED', color: '#5b5bd6', color2: '#9a9af5' },
  { key: 'top10',   name: '星梦榜 Top 10',  en: 'TOP 10',          color: '#2b2b4a', color2: '#5b5bd6' },
  { key: 'week20',  name: '本周热榜 Top 20', en: 'WEEKLY HOT 20',  color: '#0e9f8a', color2: '#5eead4' },
  { key: 'month50', name: '近30日榜 Top 50', en: 'MONTHLY TOP 50', color: '#d4567b', color2: '#f9a8c4' }
];
let embedBadgeData = readJSON(EMBED_BADGE_FILE, null);
if (!embedBadgeData || typeof embedBadgeData !== 'object' || Array.isArray(embedBadgeData)) embedBadgeData = {};
if (!embedBadgeData.tokens || typeof embedBadgeData.tokens !== 'object' || Array.isArray(embedBadgeData.tokens)) embedBadgeData.tokens = {};
// 2026-12-09 达成通知：六档资格是实时榜算出来的，不能「一达成就推」——
// 今日第一 / Top10 / Top20 / Top50 天天换人，逐次推会把消息中心刷成噪音。
// notified 永久记住「这个作者这一档被告知过」，pending 记住「已达成但还没发出」，
// lastSentDay 做同一作者每个自然日最多一条的冷却。三份都落盘，重启不丢待通知。
// grants（2026-12-29）：通知发出那一刻的资格快照——「通知即承诺」。
// 此前只记 notified 时间戳，通知后掉榜（如今日凌晨实时领先的「今日第一」白天被反超）再点进勋章页
// 就变成「尚未达成 / 未解锁」，与通知自相矛盾。现在通知送达时把 pending 里的资格快照落进 grants，
// 之后无论榜单怎么变，这枚徽章都可领（领取仍按快照签发，符合外挂徽章的快照制）。
for (const k of ['notified', 'pending', 'lastSentDay', 'grants']) {
  if (!embedBadgeData[k] || typeof embedBadgeData[k] !== 'object' || Array.isArray(embedBadgeData[k])) embedBadgeData[k] = {};
}
let embedBadgeSaveTimer = null;
function saveEmbedBadgesSoon() {
  if (embedBadgeSaveTimer) return;
  embedBadgeSaveTimer = setTimeout(() => {
    embedBadgeSaveTimer = null;
    try { writeJSON(EMBED_BADGE_FILE, embedBadgeData); } catch (e) { console.error('[embed-badge] 落盘失败：' + e.message); }
  }, 800);
}

// 2026-12-29 一次性回填：老数据只有 notified 时间戳、没有 grants 快照，导致 12-29 前被通知过
// 但当时已掉榜的用户点进勋章页仍显示「未解锁」。这里按用户的通知正文找作品，补一份可领快照；
// 日期取通知当天，名次按档位默认值（日冠军 1、本周精选 0 星标、Top10/20/50 取门槛值）。
// 幂等：已有 grants 的档不动；补完记 grantsBackfilled，之后启动不再扫描。
function backfillEmbedBadgeGrants() {
  if (embedBadgeData.grantsBackfilled) return;
  const TIER_RANK = { daily: 1, daystar: 1, weekly: 0, top10: 10, week20: 20, month50: 50 };
  const noticeByUser = new Map();
  for (const n of notices) {
    if (!n || !n.userId || !/^embed-badge:/.test(String(n.key || ''))) continue;
    const arr = noticeByUser.get(n.userId) || [];
    arr.push(n);
    noticeByUser.set(n.userId, arr);
  }
  let added = 0;
  for (const uid of Object.keys(embedBadgeData.notified)) {
    const done = embedBadgeData.notified[uid];
    if (!done || typeof done !== 'object') continue;
    const grantBox = embedBadgeData.grants[uid] || (embedBadgeData.grants[uid] = {});
    const userWorks = works.filter(w => w && w.userId === uid && isVisible(w) && !w.crypto && !listExcluded(w.id));
    if (!userWorks.length) continue;
    // 优先用通知正文里《…》点名的那件作品，匹配不上退回该用户第一件可见作品
    let picked = null;
    for (const n of (noticeByUser.get(uid) || [])) {
      const m = /《([^》]+)》/.exec(String(n.text || ''));
      if (!m) continue;
      const t = m[1];
      const hit = userWorks.find(w => w.title === t)
        || userWorks.find(w => w.title && (w.title.startsWith(t.slice(0, 16)) || t.startsWith(String(w.title).slice(0, 16))));
      if (hit) { picked = hit; break; }
    }
    if (!picked) picked = userWorks[0];
    for (const k of Object.keys(done)) {
      if (!Object.prototype.hasOwnProperty.call(TIER_RANK, k)) continue;
      if (grantBox[k]) continue;
      const at = Number(done[k]) || Date.now();
      let day = '';
      try { day = bjDay(new Date(at)); } catch (e) { day = ''; }
      grantBox[k] = {
        workId: picked.id, title: String(picked.title || '').slice(0, 80),
        rank: TIER_RANK[k], day, at, backfilled: true
      };
      added++;
    }
  }
  embedBadgeData.grantsBackfilled = true;
  if (added) saveEmbedBadgesSoon();
  else { try { writeJSON(EMBED_BADGE_FILE, embedBadgeData); } catch (e) { /* 落标记失败下次再补，无副作用 */ } }
}
// 放到启动同步段之后再跑：isVisible / listExcluded 依赖后面模块里的 let 状态，模块加载期调用会 TDZ。
setTimeout(() => {
  try { backfillEmbedBadgeGrants(); } catch (e) { console.error('[embed-badge] grants 回填失败：' + e.message); }
}, 200).unref?.();

// 2026-12-09 首次达成才入队：同一档拿过就留，名次变化、掉出再进、重复领取都不再提醒。
// 入队不等于已通知——pending 持久化，发送时才写 notified，避免重启丢掉冷却期里的待发送项。
function queueEmbedBadgeAchievements(user, eligibility) {
  if (!user || !user.id || !Array.isArray(eligibility)) return 0;
  const uid = String(user.id);
  const done = embedBadgeData.notified[uid] || {};
  let box = embedBadgeData.pending[uid];
  let added = 0;
  for (const e of eligibility) {
    if (!e || !e.ok || done[e.key] || (box && box[e.key])) continue;
    if (!box) box = embedBadgeData.pending[uid] = {};
    box[e.key] = {
      workId: e.workId || '',
      title: String(e.title || '').slice(0, 80),
      rank: e.rank || 0,
      day: e.day || bjDay(),
      at: Date.now()
    };
    added++;
  }
  if (added) saveEmbedBadgesSoon();
  return added;
}

// 同一作者每个自然日最多一条，多档合并；当天发过后新达成的档位留到明天合并补发。
function flushEmbedBadgeNotices() {
  const today = bjDay();
  let sent = 0;
  for (const uid of Object.keys(embedBadgeData.pending)) {
    const box = embedBadgeData.pending[uid];
    const keys = box ? Object.keys(box) : [];
    if (!keys.length) continue;
    if (embedBadgeData.lastSentDay[uid] === today) continue;   // 冷却中，留在队列里明天发
    const defs = keys.map(k => EMBED_BADGE_TIERS.find(t => t.key === k)).filter(Boolean);
    if (!defs.length) continue;
    const titles = [...new Set(keys.map(k => box[k].title).filter(Boolean))];
    const workText = titles.length === 1 ? `你的作品《${titles[0]}》` : '你的作品';
    const names = defs.map(d => d.name);
    const title = names.length === 1
      ? '新徽章可领取 · ' + names[0]
      : '新徽章可领取 · ' + names.length + ' 枚';
    // 2026-12-21：徽章回链自带邀请归因，通知里把现金返现与灯火双重奖励讲清；不写进 SVG 图。
    const rewardText = '徽章回链会自动记录邀请关系，好友注册后你可获得充值返现，并累计邀请灯火奖励。';
    const text = names.length === 1
      ? `${workText}拿下了「${names[0]}」，去勋章页领取专属徽章，贴到主页或 GitHub README 带走这份成绩。${rewardText}`
      : `${workText}拿下了 ${names.length} 枚可外挂徽章：${names.join('、')}。去勋章页领取，贴到主页或 GitHub README 带走这些成绩。${rewardText}`;
    let n = null;
    try {
      n = addNotice(uid, {
        kind: 'system',
        key: 'embed-badge:' + uid + ':' + today,   // 按天去重兜底，防重启后重复发
        title,
        text,
        link: '/medals#embedBand'
      });
    } catch (e) {
      console.error('[embed-badge] 通知发送失败 ' + uid + '：' + e.message);
      continue;   // 保留 pending，下一轮再试
    }
    // buildNotice 返回 null 只可能是同 key 已存在，说明今天已发过；按送达处理，别让队列卡死。
    if (!n && !notices.some(x => x.userId === uid && x.key === 'embed-badge:' + uid + ':' + today)) continue;
    const done = embedBadgeData.notified[uid] || (embedBadgeData.notified[uid] = {});
    const grantBox = embedBadgeData.grants[uid] || (embedBadgeData.grants[uid] = {});
    for (const k of keys) {
      done[k] = Date.now();
      // 通知即承诺：送达时把达成快照定格，之后掉榜也能凭快照领取（老据已有则保留首次）。
      if (!grantBox[k]) {
        const b = box[k] || {};
        grantBox[k] = {
          workId: b.workId || '', title: b.title || '', rank: b.rank || 0,
          day: b.day || today, at: Date.now()
        };
      }
    }
    delete embedBadgeData.pending[uid];
    embedBadgeData.lastSentDay[uid] = today;
    saveEmbedBadgesSoon();
    sent++;
  }
  return sent;
}

// 后台扫描：只扫真有可见作品的作者，避免为纯访客重复算六档。
// 启动后延迟跑一次（当前已达成的作为首批提醒），之后每 10 分钟扫增量。
let embedBadgeScanning = false;
function scanEmbedBadgeAchievements() {
  if (embedBadgeScanning) return;
  embedBadgeScanning = true;
  try {
    const byId = new Map(users.filter(u => u && u.id).map(u => [u.id, u]));
    const ids = new Set(works
      .filter(w => w && w.userId && isVisible(w) && !listExcluded(w.id) && !w.anonymous && !w.crypto)
      .map(w => w.userId));
    for (const uid of ids) {
      const user = byId.get(uid);
      if (!user) continue;
      try {
        queueEmbedBadgeAchievements(user, embedBadgeEligibility(user, { stable: true }));
      } catch (e) {
        console.error('[embed-badge] 资格计算失败 ' + uid + '：' + e.message);
      }
    }
    flushEmbedBadgeNotices();
  } finally {
    embedBadgeScanning = false;
  }
}
setTimeout(() => {
  try { scanEmbedBadgeAchievements(); } catch (e) { console.error('[embed-badge] 首次达成扫描失败：' + e.message); }
}, 30000).unref?.();
setInterval(() => {
  try { scanEmbedBadgeAchievements(); } catch (e) { console.error('[embed-badge] 达成扫描失败：' + e.message); }
}, 600000).unref?.();

// 当前登录作者在各档的真实资格：返回 [{ key, ok, workId, title, rank, day }]。
// 一档只给最有代表性的一条：daily 取最近一天夺冠，daystar 取最近一次归档夺冠，
// weekly 取出榜池里分数最高的一件，
// top10 取综合总榜名次最高的那件。owner 判定认 w.userId（身份主键），无主作品不发给任何人。
// 六档徽章资格共用的全站榜单表：整站算一次，每个作者 O(1) 查表。
// 2026-12-24 修：此前 embedBadgeEligibility 是逐作者现算——每调一次都把
// 本周精选 / 本周热榜（weekHotScore 进排序比较器）/ 近 30 日榜 / 总榜 Top10 重排一遍，
// workPvUv 又要逐日遍历 workVisits，乘上 250 个作者就是 ~110 秒的同步阻塞（每 10 分钟一次，全站卡死）。
// 口径与各榜单接口保持一致，只是把「排序 + 取前 N」挪出用户循环。
let embedBadgeTablesCache = null;   // { at, maps }
const EMBED_BADGE_TABLES_TTL = 30 * 1000;
function embedBadgeTables() {
  if (embedBadgeTablesCache && Date.now() - embedBadgeTablesCache.at < EMBED_BADGE_TABLES_TTL) return embedBadgeTablesCache.maps;
  const today = bjDay();
  const okWork = w => !!(w && isVisible(w) && !listExcluded(w.id) && w.anonymous !== true && !w.crypto && w.userId);
  const first = (map, uid, val) => { if (!map.has(uid)) map.set(uid, val); };
  const maps = {
    daily: new Map(), dailyStable: new Map(), daystar: new Map(), weekly: new Map(),
    top10: new Map(), week20: new Map(), month50: new Map()
  };
  // 今日第一：最近 7 天已归档日冠军，各自记给夺冠作品作者（先归档、后今日实时领先覆盖，同原逻辑）
  // dailyStable 只放已归档冠军：发通知认它，不认「今日实时领先」——凌晨刚过 0 点的实时领先
  // 只有几分钟数据，几乎天天被白天反超，拿它推「拿下了今日第一」就是误报。
  for (let d = dayShift(today, -1), i = 0; i < 7; i++, d = dayShift(d, -1)) {
    const arc = dayStarRowsOf(d);
    if (!arc || !arc.championId) continue;
    const w = works.find(x => x.id === arc.championId);
    if (okWork(w)) {
      const rec = { workId: w.id, title: w.title || '', rank: 1, day: d };
      first(maps.daily, w.userId, rec);
      first(maps.dailyStable, w.userId, rec);
    }
  }
  const live = dayStarChampionRow(today);
  if (live && live.s > 0 && okWork(live.w)) {
    maps.daily.set(live.w.userId, { workId: live.w.id, title: live.w.title || '', rank: 1, day: today });
  }
  // 昨日之星：只翻已归档的日子（倒序，近的优先）
  for (const d of Object.keys(rankSnapshots.days).sort().reverse()) {
    if (d >= today) continue;
    const arc = dayStarRowsOf(d);
    if (!arc || !arc.championId) continue;
    const w = works.find(x => x.id === arc.championId);
    if (okWork(w)) first(maps.daystar, w.userId, { workId: w.id, title: w.title || '', rank: 1, day: d });
  }
  // 本周精选：出榜池按分数降序，作者的第一件
  const featRows = featuredPoolRows(weekAgg(FEATURED_DAYS)).filter(r => r && okWork(r.w))
    .sort((a, b) => (b.score || 0) - (a.score || 0));
  for (const r of featRows) {
    first(maps.weekly, r.w.userId, { workId: r.w.id, title: r.w.title || '', rank: 0, day: today });
  }
  // 星梦榜 Top 10：综合总榜前 10，与 /api/rank?period=all&by=hot 同一套排序（含新作/更新加权）
  const byAll = (a, b) => score(b) * newBoostFactor(b) * updateBoostFactor(b) - score(a) * newBoostFactor(a) * updateBoostFactor(a)
    || new Date(b.createdAt) - new Date(a.createdAt);
  const topPool = works.filter(w => w && isVisible(w) && !listExcluded(w.id) && !w.crypto).sort(byAll).slice(0, 10);
  topPool.forEach((w, i) => {
    if (okWork(w)) first(maps.top10, w.userId, { workId: w.id, title: w.title || '', rank: i + 1, day: today });
  });
  // 本周热榜 Top20：与 /api/rank?period=weekhot&by=hot 同口径（分数只算一次，原写法每次比较都重算）
  const wkAgg = weekAgg();
  const wkRows = works.filter(w => w && isVisible(w) && !listExcluded(w.id) && !w.crypto && weekHotActive(w, wkAgg))
    .map(w => ({ w, s: weekHotScore(w, wkAgg), t: Number(new Date(w.createdAt)) || 0 }))
    .sort((a, b) => b.s - a.s || b.t - a.t)
    .slice(0, 20);
  wkRows.forEach((r, i) => {
    if (okWork(r.w)) first(maps.week20, r.w.userId, { workId: r.w.id, title: r.w.title || '', rank: i + 1, day: today });
  });
  // 近 30 日榜 Top50：近 30 天上架、按日均分（monthDailyOf）排
  const since = Date.now() - 30 * 86400000;
  const moRows = works.filter(w => w && isVisible(w) && !listExcluded(w.id) && !w.crypto && new Date(w.createdAt).getTime() >= since)
    .map(w => ({ w, v: monthDailyOf(w), t: Number(new Date(w.createdAt)) || 0 }))
    .sort((a, b) => b.v - a.v || b.t - a.t)
    .slice(0, 50);
  moRows.forEach((r, i) => {
    if (okWork(r.w)) first(maps.month50, r.w.userId, { workId: r.w.id, title: r.w.title || '', rank: i + 1, day: today });
  });
  embedBadgeTablesCache = { at: Date.now(), maps };
  return maps;
}
// opts.stable=true：发通知用的「稳定资格」，daily 只认已归档日冠军，不认今天随时会易主的实时领先。
// 其余档与可领口径一致；opts 省略时（勋章页 / 领取校验）daily 含实时领先 + 归档。
// 另外合并 grants：通知发出时定格的资格快照，之后掉榜也能凭它领取（通知即承诺）。
function embedBadgeEligibility(user, opts) {
  const maps = embedBadgeTables();
  const uid = user && user.id;
  const grants = (uid && embedBadgeData.grants[uid]) || {};
  const dailyMap = (opts && opts.stable) ? maps.dailyStable : maps.daily;
  const out = [];
  for (const pair of [['daily', dailyMap], ['daystar', maps.daystar], ['weekly', maps.weekly],
    ['top10', maps.top10], ['week20', maps.week20], ['month50', maps.month50]]) {
    let hit = uid ? pair[1].get(uid) : null;
    if (!hit && uid && grants[pair[0]]) hit = Object.assign({ granted: true }, grants[pair[0]]);
    out.push(hit ? Object.assign({ key: pair[0], ok: true }, hit) : { key: pair[0], ok: false });
  }
  return out;
}

// token 用 20 位随机 hex，不可枚举；徽章贴在公开站点上不暴露作者隐私以外的信息。
// 回链 path 用 canonical（避免 /u/:name → id 的 301 吞掉 query），ref 用作者 id（resolveShareUser 认 id）。
function embedBadgeToken() {
  return crypto.randomBytes(10).toString('hex');
}
// 已签发快照给前端的展示形态。
function publicEmbedBadge(token, rec) {
  // 回链用签发时定格的 canonical 地址：账号名会被 /u/:name 301 到 id，
  // 那次跳转会丢掉 query，fr=badge 归因就废了。ref 用 id（resolveShareUser 认 id，且是唯一标识）。
  const path = rec.path || ('/u/' + encodeURIComponent(rec.author || ''));   // 老快照没 path 时回落
  // 2026-12-12：回链改路径式 /r/<id><path>，只剩 fr=badge 留在 query；分享者由服务端 302 种 cookie 带过去
  const badgeRefId = String(rec.refId || rec.author || '');
  const refSeg = badgeRefId ? '/r/' + encodeURIComponent(badgeRefId) : '';
  const q = '?fr=badge';
  const pagePath = refSeg + path;
  return {
    token, tier: rec.tier, name: rec.name, title: rec.title, rank: rec.rank || 0,
    day: rec.day || '', at: rec.at || 0, author: rec.author || '', authorName: rec.authorName || '',
    svgUrl: '/badge/' + token + '.svg',
    pageUrl: pagePath + q,
    pageAbs: (rec.origin || '') + pagePath + q,
    svgAbs: (rec.origin || '') + '/badge/' + token + '.svg'
  };
}

// 登录作者查六档资格 + 已签发的快照
app.get('/api/me/embed-badges', (req, res) => {
  const user = currentUser(req);
  res.set('Cache-Control', 'no-store');
  if (!user) return res.json({ loggedIn: false, tiers: [], mine: [] });
  const eligibility = embedBadgeEligibility(user);
  // 12-07 站长加：每档「多少人已领取」——按作者去重现算（同一档重复领是更新快照，人头只算一个），
  // 不落库、不缓存：token 总量就几百枚，每次遍历一遍比维护一份计数再同步省心。
  const claimedByTier = {};
  for (const t of Object.keys(embedBadgeData.tokens)) {
    const rec = embedBadgeData.tokens[t];
    if (!rec || !rec.tier || !rec.userId) continue;
    const seen = rec.tier + '|' + rec.userId;
    if (claimedByTier[seen]) continue;
    claimedByTier[seen] = 1;
    claimedByTier[rec.tier] = (claimedByTier[rec.tier] || 0) + 1;
  }
  // 同一档重复领是设计内的（榜单变了想更新快照就再领一次），但 mine 列表按档去重只展示
  // 最新一枚——旧 token 不删（SVG 还挂在别人站上，照常 200），只是不再重复出现在面板里。
  // 12-07 修：原来把名下所有 token 全量返回，重复领过的档会出两张一模一样的徽章卡。
  const mine = Object.keys(embedBadgeData.tokens)
    .map(t => ({ token: t, rec: embedBadgeData.tokens[t] }))
    .filter(x => x.rec.userId === user.id)
    .sort((a, b) => (b.rec.at || 0) - (a.rec.at || 0));
  const seenTiers = {};
  const mineList = [];
  for (const x of mine) {
    if (seenTiers[x.rec.tier]) continue;
    seenTiers[x.rec.tier] = 1;
    mineList.push(publicEmbedBadge(x.token, x.rec));
  }
  res.json({
    loggedIn: true,
    tiers: EMBED_BADGE_TIERS.map(t => Object.assign({}, t, {
      eligible: (eligibility.find(e => e.key === t.key) || {}).ok || false,
      title: (eligibility.find(e => e.key === t.key) || {}).title || '',
      rank: (eligibility.find(e => e.key === t.key) || {}).rank || 0,
      day: (eligibility.find(e => e.key === t.key) || {}).day || '',
      claimed: claimedByTier[t.key] || 0
    })),
    mine: mineList
  });
});

// 领取：服务端重新校验当前资格（不信任前端），命中才签发快照。
// 同一作者同一档可重复领（榜单变了想更新快照就再领一次），新 token 作废旧的不物理删除——
// 旧的 SVG 还挂在别人站上，强制 404 反而是伤害；mine 列表只展示最新一枚。
app.post('/api/me/embed-badges/claim', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!rateLimit('embedbadge:' + user.id, 12, 60000)) return res.status(429).json({ error: '领取太频繁，稍等一下' });
  const key = String((req.body || {}).tier || '');
  const def = EMBED_BADGE_TIERS.find(t => t.key === key);
  if (!def) return res.status(400).json({ error: '没有这档徽章' });
  const elig = embedBadgeEligibility(user).find(e => e.key === key);
  if (!elig || !elig.ok) return res.status(403).json({ error: '你当前还没有拿到这一档，等上榜后再来领取' });
  // 作者显示名在签发时定死：之后改昵称，已贴出去的旧徽章不跟着变（与快照同口径）
  const token = embedBadgeToken();
  embedBadgeData.tokens[token] = {
    userId: user.id, author: user.username, authorName: displayNameOf(user.username),
    path: authorPathOf(user), refId: user.id,   // canonical 地址免 301 丢 query；ref 用唯一 id 保归因
    tier: def.key, name: def.name, en: def.en,
    title: String(elig.title || '').slice(0, 80), rank: elig.rank || 0,
    day: elig.day || bjDay(), at: Date.now(),
    // 回链域名也定格：徽章是可带走的资产，整套（图 + 回链）在领取那一刻写死，
    // 免得 CDN / 多域名访问时同一枚徽章跳到不同站，或被本地域名污染线上缓存。
    origin: seo.baseUrl(req)
  };
  saveEmbedBadgesSoon();
  res.json({ ok: true, badge: publicEmbedBadge(token, embedBadgeData.tokens[token]) });
});

// 2026-12-28 重设计（站长令：要好看、大气，带上站名 / 网址 / 定位，让人愿意挂到自己网站或 GitHub）：
//   版式 = 左侧奖牌（金色圆盘 + 名次）· 中间成绩（档位英文眉标 / 档位名 / 作品 / 作者·日期·说明）
//         · 右侧「造梦橱窗」品牌栏（月牙标 + 站名 / 定位「收录和发现独立开发者的好作品」/ zm94.com）。
//   两套配色：默认深色「颁奖礼」版（墨蓝底 + 金色奖牌，贴 GitHub README / 深色主页都压得住场）；
//   ?theme=light 浅色版（白底 + 各档强调色，贴浅色站点不抢戏）。
//   文案内容仍全部来自签发快照，只换皮；SVG 走 <img> 引入不能加载外部字体，一律用系统字体。
//   rec 需要：tier / name / en / title / rank / day / authorName。
function embedBadgeSvg(rec, theme, href) {
  const def = EMBED_BADGE_TIERS.find(t => t.key === rec.tier) || EMBED_BADGE_TIERS[0];
  const e = seo.esc;
  const dark = theme !== 'light';
  const cut = (s, n) => { s = String(s || '').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
  const c = dark
    ? { bg1: '#171a30', bg2: '#272b52', ink: '#ffffff', work: '#d3d6ec', sub: '#9aa0c4',
        au1: '#fbe7a2', au2: '#d9a441', frame: '#e6c56a', disc: '#1b1e38' }
    // 浅色版：奖牌渐变仍是 color→color2，但眉标 / RANK / 网址这类文字要够深才看得清，单独用档位主色
    : { bg1: '#ffffff', bg2: '#f2f4fb', ink: '#1f2330', work: '#4a5068', sub: '#7b81a0',
        au1: def.color, au2: def.color2, frame: def.color, disc: '#ffffff' };
  const name = e(rec.name || def.name);
  const en = e(rec.en || def.en);
  // 中栏可用宽约 254px：作品 13px 最多 18 字，作者行整行控制在 24 个全角字宽以内，超出截断不撞右侧品牌栏
  const authorName = e(cut(rec.authorName || rec.author || '', 12));
  const title = e(rec.title ? cut(rec.title, 18) : '我的作品');
  const day = e(String(rec.day || '').replace(/-/g, '.'));
  // 名次数字：本周精选是「入选」不是排名，用星标；其余档显示真实名次。
  const star = rec.tier === 'weekly';
  const rankNum = star ? '★' : e(String(rec.rank || 1));
  const sub = rec.tier === 'daily' ? '全站当日第一'
    : rec.tier === 'daystar' ? '昨日之星夺冠'
    : rec.tier === 'weekly' ? '本周精选作品'
    : rec.tier === 'week20' ? '本周热榜前二十'
    : rec.tier === 'month50' ? '近30日榜前五十'
    : '星梦榜综合总榜前十';
  const f = 'font-family="PingFang SC,Microsoft YaHei,Hiragino Sans GB,sans-serif"';
  const label = name + ' · ' + authorName + ' · 造梦橱窗';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="560" height="132" viewBox="0 0 560 132" role="img" aria-label="${label}">
<defs>
  <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c.bg1}"/><stop offset="1" stop-color="${c.bg2}"/></linearGradient>
  <linearGradient id="au" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c.au1}"/><stop offset="1" stop-color="${c.au2}"/></linearGradient>
  <linearGradient id="mk" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#8b6cf6"/><stop offset="1" stop-color="#5b5bd6"/></linearGradient>
  <radialGradient id="glow" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="${c.au2}" stop-opacity="${dark ? '0.30' : '0.16'}"/><stop offset="1" stop-color="${c.au2}" stop-opacity="0"/></radialGradient>
  <clipPath id="mid"><rect x="124" y="16" width="254" height="100"/></clipPath>
</defs>
<a href="${href}" target="_blank" rel="noopener noreferrer">
  <rect width="560" height="132" rx="18" fill="url(#bg)"/>
  <rect x="1" y="1" width="558" height="130" rx="17" fill="none" stroke="url(#au)" stroke-opacity="${dark ? '0.75' : '0.55'}"/>
  <rect x="7" y="7" width="546" height="118" rx="12" fill="none" stroke="${e(c.frame)}" stroke-opacity="0.18"/>
  <circle cx="62" cy="71" r="66" fill="url(#glow)"/>
  <!-- 奖牌 / 中栏 / 右栏统一对齐到 28~113 这条带：三块顶底齐平，不再左高右矮 -->
  <circle cx="62" cy="71" r="42" fill="url(#au)"/>
  <circle cx="62" cy="71" r="38.5" fill="${c.disc}"/>
  <circle cx="62" cy="71" r="34.5" fill="none" stroke="${e(c.frame)}" stroke-width="1" stroke-dasharray="1.4 2.5" stroke-opacity="0.9"/>
  <text x="62" y="${star ? 80 : 76}" text-anchor="middle" font-family="Georgia,Times New Roman,serif" font-size="${star ? 30 : 34}" font-weight="700" fill="url(#au)">${rankNum}</text>
  <text x="62" y="95" text-anchor="middle" ${f} font-size="7" letter-spacing="2.4" font-weight="600" fill="${e(c.au1)}">${star ? 'FEATURED' : 'RANK'}</text>
  <g clip-path="url(#mid)">
    <text x="124" y="36" ${f} font-size="9" letter-spacing="2.2" font-weight="700" fill="${e(c.au1)}">${en}</text>
    <text x="124" y="69" ${f} font-size="24" font-weight="700" fill="${c.ink}">${name}</text>
    <text x="124" y="92" ${f} font-size="13" fill="${c.work}">${title}</text>
    <text x="124" y="113" ${f} font-size="10.5" fill="${c.sub}">@${authorName} · ${day} · ${sub}</text>
  </g>
  <line x1="392" y1="28" x2="392" y2="112" stroke="${e(c.frame)}" stroke-opacity="${dark ? '0.32' : '0.45'}"/>
  <rect x="408" y="28" width="18" height="18" rx="5.5" fill="url(#mk)"/>
  <path d="M416 31.5a5.5 5.5 0 1 0 0 11 4.2 4.2 0 1 1 0-11z" fill="#ffffff"/>
  <circle cx="421.6" cy="33.6" r="1.2" fill="#ffffff"/>
  <text x="433" y="43" ${f} font-size="16" font-weight="700" fill="${c.ink}">造梦橱窗</text>
  <text x="408" y="62" ${f} font-size="9" letter-spacing="1.3" font-weight="600" fill="${e(c.frame)}">DREAM SHOWCASE</text>
  <text x="408" y="79" ${f} font-size="9" fill="${c.work}">收录和发现</text>
  <text x="408" y="92" ${f} font-size="9" fill="${c.work}">独立开发者的好作品</text>
  <text x="408" y="110" ${f} font-size="10.5" font-weight="700" letter-spacing="0.4" fill="${e(c.au1)}">zm94.com</text>
</a>
</svg>`;
}

// 样张：勋章页六档卡片和未登录态都展示真实徽章的样子（样张数据是占位，不签发 token）。
// 只缓存 1 小时且不 immutable——以后再改版，样张能自己刷新。
app.get('/badge/sample/:tier.svg', (req, res) => {
  const def = EMBED_BADGE_TIERS.find(t => t.key === String(req.params.tier || ''));
  if (!def) return res.status(404).type('text/plain').send('badge not found');
  const sampleRank = { daily: 1, daystar: 1, weekly: 0, top10: 3, week20: 8, month50: 16 };
  const rec = {
    tier: def.key, name: def.name, en: def.en,
    title: '你的作品名称', rank: sampleRank[def.key] || 1,
    authorName: '你的昵称', day: bjDay()
  };
  res.type('image/svg+xml').set('Cache-Control', 'public, max-age=3600')
    .send(embedBadgeSvg(rec, req.query.theme, seo.baseUrl(req) + '/'));
});

// 徽章 SVG 直出：内容全部来自签发时的快照，永久不变。token 是随机 hex，不可枚举。
// 缓存 immutable：贴到 GitHub / 自己站点后浏览器/CDN 长期缓存，不产生回源压力。
app.get('/badge/:token.svg', (req, res) => {
  const token = String(req.params.token || '');
  if (!/^[a-f0-9]{20}$/.test(token)) return res.status(404).type('text/plain').send('badge not found');
  const rec = embedBadgeData.tokens[token];
  if (!rec) return res.status(404).type('text/plain').send('badge not found');
  // 点击徽章回链到作者主页。SVG 里的 <a> 在独立打开 / 直接 <object> 引入时可点；
  // GitHub README 用 <img> 引 SVG 时内部链接会被浏览器策略吃掉，所以领取面板同时给 Markdown
  // 外链包法（[![..](svg)](回链)）和 HTML <a><img> 两种代码，覆盖 README / 主页 / 小红书封面。
  const badgePath = rec.path || ('/u/' + encodeURIComponent(rec.author || ''));
  const badgeRefId = String(rec.refId || rec.author || '');
  const badgeRefSeg = badgeRefId ? '/r/' + encodeURIComponent(badgeRefId) : '';   // 2026-12-12：路径式回链
  const href = seo.esc((rec.origin || seo.baseUrl(req)) + badgeRefSeg + badgePath + '?fr=badge');
  res.type('image/svg+xml').set('Cache-Control', 'public, max-age=31536000, immutable')
    .send(embedBadgeSvg(rec, req.query.theme, href));
});

// 站长授予 / 撤销（L3 专用，L1/L2 一律自动结算，不给后台留手改的口子）
app.post('/api/admin/badges', requireAdmin, (req, res) => {
  const body = req.body || {};
  const action = body.action === 'revoke' ? 'revoke' : 'grant';
  const def = BADGE_DEFS.find(d => d.key === String(body.key || ''));
  if (!def) return res.status(400).json({ error: '没有这枚勋章' });
  if (def.t !== 'L3') return res.status(400).json({ error: 'L1/L2 自动结算，不能手授' });
  const u = users.find(x => x.username === String(body.username || '') || x.id === String(body.userId || ''));
  if (!u) return res.status(404).json({ error: '找不到这个用户' });
  // 只清掉申请、不发勋章：后台看完了觉得不合适，把这条从队列里划掉
  if (body.action === 'ignore') {
    const box = badgeData.applies[u.id];
    if (box && box[def.key]) { delete box[def.key]; saveBadgesSoon(); }
    return res.json({ ok: true, action: 'ignore', key: def.key, username: u.username });
  }
  if (action === 'revoke') {
    const rec = badgeData.users[u.id];
    if (rec && rec[def.key]) { delete rec[def.key]; saveBadgesSoon(); }
    if (badgeData.applies[u.id]) { delete badgeData.applies[u.id][def.key]; saveBadgesSoon(); }
    return res.json({ ok: true, action, key: def.key, username: u.username });
  }
  awardBadge(u.id, def.key);
  if (badgeData.applies[u.id]) { delete badgeData.applies[u.id][def.key]; saveBadgesSoon(); }
  res.json({ ok: true, action, key: def.key, username: u.username, name: def.name });
});

// 后台看申请队列（谁申请了哪枚、写了什么）
app.get('/api/admin/badges/applies', requireAdmin, (req, res) => {
  const rows = [];
  for (const uid in badgeData.applies) {
    const u = users.find(x => x.id === uid);
    if (!u) continue;
    for (const key in badgeData.applies[uid]) {
      const def = BADGE_DEFS.find(d => d.key === key);
      const ap = badgeData.applies[uid][key];
      rows.push({
        userId: uid, username: u.username, name: displayNameOf(u.username),
        key, badge: def ? def.name : key, at: ap.at, text: ap.text || ''
      });
    }
  }
  rows.sort((a, b) => b.at - a.at);
  res.json(rows);
});

// 后台一览：每枚勋章现在有多少人拿到、最近几个人是谁、四个榜的当前冠军。
// 后台不需要「谁够格但还没点亮」——那是前台打开勋章页时自动补录的事，这里只看结果。
app.get('/api/admin/badges/overview', requireAdmin, (req, res) => {
  const counts = {}, holders = {};
  BADGE_DEFS.forEach(d => { counts[d.key] = 0; holders[d.key] = []; });
  for (const uid in badgeData.users) {
    const rec = badgeData.users[uid];
    if (!rec || typeof rec !== 'object') continue;
    const u = users.find(x => x.id === uid);
    for (const key in rec) {
      if (!Object.prototype.hasOwnProperty.call(counts, key)) continue;
      counts[key]++;
      if (u) holders[key].push({ username: u.username, name: displayNameOf(u.username), at: rec[key] });
    }
  }
  Object.keys(holders).forEach(k => holders[k].sort((a, b) => (b.at || 0) - (a.at || 0)));
  const board = {};
  for (const p in badgeData.board) {
    const b = badgeData.board[p] || {};
    const w = works.find(x => x.id === b.workId);
    const u = users.find(x => x.id === b.userId);
    board[p] = {
      period: p, workId: b.workId || '', userId: b.userId || '', at: b.at || 0,
      title: w ? w.title : '', username: u ? u.username : ''
    };
  }
  res.json({ tiers: BADGE_TIER_DEFS, defs: BADGE_DEFS, counts, holders, board, pending: countBadgeApplies() });
});

// 榜单结果短 TTL 缓存（2026-12-14）：切榜 / 切回刚看过的榜，服务端每次都要全站过滤+排序+
// 每件作品 publicWork 序列化，实测总榜 50 条 0.1~0.18s、高光榜 0.3~0.8s。
// 只缓存匿名访客：publicWork 带 liked/faved/灯火解锁等个人态，filterBlocked 还按账号屏蔽作品，
// 登录用户跨人复用会把 A 的已赞/已藏发给 B，甚至漏出 B 屏蔽过的作品，所以登录一律走原路径。
// 20 秒足够挡住连点筛选，又不至于让榜单名次明显滞后（日榜聚合本身也是 60s 缓存）。
const RANK_CACHE_TTL = 20000;
const rankResultCache = new Map();
function rankCacheGet(key) {
  const hit = rankResultCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > RANK_CACHE_TTL) { rankResultCache.delete(key); return null; }
  return hit.body;
}
function rankCacheSet(key, body) {
  if (rankResultCache.size > 200) {
    for (const [k, v] of rankResultCache) if (Date.now() - v.at > RANK_CACHE_TTL) rankResultCache.delete(k);
  }
  rankResultCache.set(key, { at: Date.now(), body });
}
// 网页榜单行真正用到的字段（06-author-rank.js 的 rankRowHtml / PC 行模板）。
// 小程序榜单页、works-skill 和外部 AI 调 /api/rank 时不带 brief=1，拿到的仍是完整 publicWork，
// 避免它们依赖的 qrcode / links / introEn / weekUv 等字段被网页端优化顺手砍掉。
const RANK_BRIEF_KEYS = [
  'id', 'rank', 'title', 'titleName', 'titleTag', 'cardDesc', 'introText',
  'thumb', 'image', 'author', 'authorName', 'category', 'categories', 'type', 'types',
  'createdAt', 'featured', 'isNew', 'isStar', 'isNewEntry', 'peakLive',
  'newBoost', 'recentUpdate', 'avgScore', 'peakFrom', 'peakTo', 'peakDays',
  'hotScore', 'likes', 'favs', 'commentCount', 'pv', 'uv', 'outClicks', 'outClickUv'
];
function rankBrief(w) {
  const o = {};
  for (const k of RANK_BRIEF_KEYS) if (w[k] !== undefined) o[k] = w[k];
  return o;
}
// 2026-12-22 榜单提速：网页榜单行（brief=1）直接拼 RANK_BRIEF_KEYS 需要的展示字段，
// 不再为每行跑整套 publicWorkBase（Markdown 摘要、二维码、近两周趋势、解锁态、勋章、场景…），
// 那些字段算完 75% 都会被 rankBrief 丢掉。口径逐个对齐 publicWorkBase，enDisplayOf 同 publicWork 一样只换展示文案。
// 只用于 brief=1：小程序 / works-skill / 外部 AI 不带 brief 拿到的仍是完整 publicWork。
function rankBriefBase(w) {
  const types = typesOf(w);
  const plain = md.plain(w.prompt || '');
  const shownAuthor = cleanWorkAuthor(w.author) || cleanWorkAuthor(w.authorReal) || DEFAULT_WORK_AUTHOR;
  const p = {
    id: w.id, title: w.title, titleName: w.titleName || '', titleTag: w.titleTag || '',
    cardDesc: cardDigest(plain, 22), introText: introDigest(plain, 160),
    thumb: w.thumb || w.image, image: w.image,
    author: shownAuthor, authorName: displayNameOf(shownAuthor),
    category: w.category, categories: catsOf(w), type: types[0], types,
    createdAt: w.createdAt, featured: isFeaturedActive(w),
    likes: w.likes || 0, favs: w.favs || 0, commentCount: countComments(w.id),
    // 英文面替换展示字段时 enDisplayOf 要读这几个原字段（rankBrief 随后会剥掉，不进响应）
    introEn: w.introEn || '', titleEn: w.titleEn || '', summaryEn: w.summaryEn || '',
    linkOverseas: w.linkOverseas || '', imageEn: w.imageEn || ''
  };
  return isEnNow() ? enDisplayOf(p) : p;
}

app.get('/api/rank', (req, res) => {
  // 2026-12-12 加 monthhot（30日飙升榜）：站长要「飙升」两个窗口——近 7 天和近 30 天。
  // 30 天窗口不替代 7 天：7 天看「这周谁在动」，30 天样本大 4 倍、噪声小，给老作品一个
  // 「这个月还在被点、被赞」也能上榜的位置。两榜都是绝对增量，不按天数归一（不奖励熬时间）。
  const period = ['day', 'week', 'month', 'all', 'weekhot', 'monthhot', 'peak'].includes(req.query.period) ? req.query.period : 'week';
  const by = Object.prototype.hasOwnProperty.call(RANK_BY, req.query.by) ? req.query.by : 'hot';
  const limit = Math.min(200, parseInt(req.query.limit) || 10);
  // 2026-12-23：榜单游标分页（原无 offset，只能从头取；默认 0 与老调用完全一致）
  const offset = Math.min(500, Math.max(0, parseInt(req.query.offset) || 0));
  // 形态筛选（可选）：与首页 /api/works 同一口径，按 typesOf 命中才算
  const type = (req.query.type || '').trim();
  // 分类筛选（可选）：作品分类是多选（categories 1-3 个），命中任意一个就算；
  // 「全部」当没传处理，与首页 /api/works 的 category 参数同名同口径
  const catRaw = (req.query.category || '').trim();
  const cat = catRaw && catRaw !== '全部' ? catRaw : '';
  const isWeekHot = period === 'weekhot';
  const isMonthHot = period === 'monthhot';
  const isHotWin = isWeekHot || isMonthHot;
  const hotWinDays = isMonthHot ? 30 : WEEKHOT_DAYS;
  const days = period === 'week' || isWeekHot ? 7 : period === 'month' || isMonthHot ? 30 : 36500;
  const isPeak = period === 'peak';
  const isDay = period === 'day';
  const since = Date.now() - days * 86400000;
  const today = dateKey();
  const user = currentUser(req);
  // 网页端榜单行只要展示字段；其他调用方不带 brief=1，字段一个不少。
  const brief = req.query.brief === '1';
  // 缓存键必须覆盖所有会改变结果的参数：date 是日榜历史归档参数，别把 12-12 的榜缓存给 12-13 的请求。
  // 2026-12-14 英文面：语言也必须进缓存键，否则匿名中文请求的缓存会把中文榜发给英文站。
  // 2026-12-22：brief=1 的行只含 RANK_BRIEF_KEYS 里的展示字段，没有 liked/faved/owned/解锁/屏蔽等个人态；
  // 没设屏蔽/拉黑列表的登录账号（含站长自己）拿到的行与匿名访客逐字段相同，可共用匿名缓存。
  // 有屏蔽列表的登录用户仍走原路径（要按 TA 的屏蔽名单过滤），非 brief 的登录请求也照旧不缓存。
  const hasBlockList = !!(user && ((Array.isArray(user.blocked) && user.blocked.length)
    || (Array.isArray(user.blockedUsers) && user.blockedUsers.length)));
  const cacheKey = (!user || (brief && !hasBlockList))
    ? [period, by, limit, offset, type, cat, brief ? 1 : 0, String(req.query.date || ''), isEnReq(req) ? 'en' : 'zh'].join('|')
    : '';
  const sendRank = list => {
    res.set('X-Rank-Offset', String(offset));
    res.set('X-Rank-Limit', String(limit));
    const out = brief ? list.map(rankBrief) : list;
    if (!cacheKey) return res.json(out);
    const body = JSON.stringify(out);
    rankCacheSet(cacheKey, body);
    return res.type('json').send(body);
  };
  if (cacheKey) {
    const cached = rankCacheGet(cacheKey);
    if (cached) return res.type('json').send(cached);
  }
  // 日榜：固定按当天新增数据排名（真实数据，冷却作品照常占位），可带 ?date=YYYY-MM-DD 看历史归档（媒体引用用），默认今天。
  // 2026-12-22 站长：「今日领先」= 今日可结算为昨日之星的作品，与冠军资格同口径，不再强绑真实第一名。
  if (isDay) {
    const want = String(req.query.date || '');
    const day = /^\d{4}-\d{2}-\d{2}$/.test(want) && want <= bjDay() ? want : bjDay();
    const raw = dailyRankRows(day, by);
    const champRow = dayStarChampionRow(day, raw);
    const list = raw
      // 2026-12-14 英文面：日榜独立于 publicWorks 池，这里单独按英文作品过滤
      .filter(r => !isEnReq(req) || isEnWork(r.w))
      .filter(r => !type || type === '全部' || typesOf(r.w).includes(type))
      .filter(r => !cat || catsOf(r.w).includes(cat))
      .slice(offset, offset + limit)
      .map((r, i) => ({
        ...(brief ? rankBriefBase(r.w) : publicWork(r.w, user)), rank: offset + i + 1, day,
        hotScore: r.s, likes: r.likes, favs: r.favs, cmts: r.cmts, uv: r.uv, pv: r.pv,
        // 2026-12-13 站长定：计分榜行上直接显示「跳转 N 人」（2026-12-17 起分数里按 ×0.1 计，当天按人去重）
        outClickUv: r.clicks,
        isStar: champRow ? r.w.id === champRow.w.id : (offset + i === 0) && r.s > 0,
        isNew: dateKey(new Date(r.w.createdAt)) === today
      }));
    return sendRank(list);
  }
  // 2026-12-08 站长拍板回退：period=week 恢复「新作7日榜」的近 7 天上架滚动窗口，
  // 不再复用本周日冠军池；日榜(day)、昨日之星归档、星梦期刊周榜各自独立、都不动。
  const usePvUv = by === 'pv' || by === 'uv';
  const metric = w => workPvUv(w.id, days)[by];
  const agg = isHotWin ? weekAgg(hotWinDays) : null;
  // peak 时 likes/favs/tips 一律取最佳窗口内的增量，行内「N 人点赞」等文案口径才一致
  const peakMemo = new Map();
  const bestOf = w => {
    if (!peakMemo.has(w.id)) peakMemo.set(w.id, peakWindowCached(w, by));
    return peakMemo.get(w.id);
  };
  // weekhot 时 likes/favs/tips 一律取本周增量，行内「N 人点赞」等文案口径才一致
  const wkLikes = w => agg.likes[w.id] || 0;
  const wkFavs = w => agg.favs[w.id] || 0;
  const wkTippers = w => agg.tippers[w.id] ? agg.tippers[w.id].size : 0;
  const wkTipAmt = w => agg.tipAmt[w.id] || 0;
  const scoreMemo = new Map();
  const hotOf = w => {
    if (!scoreMemo.has(w.id)) scoreMemo.set(w.id, weekHotScore(w, agg));
    return scoreMemo.get(w.id);
  };
  // 2026-12-22 切榜提速：新作7日/30日榜按综合排序时，比较器每比一次都要算 weekDaily/monthDaily→score(w)
  // （score 里要扫评论、翻访问账本、查跳转表），n log n 次比较对同一件作品重复算很多遍；
  // 总榜综合排序同理，score×新作加成×更新加成都按 id 记一次。下面排序和行上 hotScore 共用这份 memo，口径不变。
  const dailyMemo = new Map();
  const dailyHot = w => {
    if (!dailyMemo.has(w.id)) dailyMemo.set(w.id, period === 'week' ? weekDailyOf(w) : monthDailyOf(w));
    return dailyMemo.get(w.id);
  };
  const allSortMemo = new Map();
  const allSortScore = w => {
    if (!allSortMemo.has(w.id)) allSortMemo.set(w.id, score(w) * newBoostFactor(w) * updateBoostFactor(w));
    return allSortMemo.get(w.id);
  };
  // 涉币作品不进榜单（2026-11-18）：榜单是「站里在推荐什么」的表态位，
  // 而涉币内容只做信息展示，不参与推荐 —— 名次、勋章、众梦之首都不该由它来拿。
  let pool = publicWorks(req).filter(w => !w.crypto);
  if (isHotWin) {
    // 飙升榜（7 天 / 30 天两个窗口）：不看上架时间，只看窗口内有没有互动（老作品也能上榜）
    pool = pool.filter(w => weekHotActive(w, agg));
  } else if (isPeak) {
    // 高光榜：不看上架时间，只看有没有一个窗口达到上榜门槛（老作品的最好一周永久有效）
    pool = pool.filter(w => bestOf(w));
  } else {
    pool = pool.filter(w => new Date(w.createdAt).getTime() >= since);
  }
  // 新作7日/30日榜的日均分统一在模块级 dailyScoreOf 里算（含分母下限），勋章口径也复用它。
  const weekDaily = weekDailyOf;
  const monthDaily = monthDailyOf;
  const sorted = pool.filter(w => !type || type === '全部' || typesOf(w).includes(type))
    .filter(w => !cat || catsOf(w).includes(cat))
    .sort((a, b) => {
      if (usePvUv) return metric(b) - metric(a) || new Date(b.createdAt) - new Date(a.createdAt);
      if (isPeak) return peakCmpBy(bestOf(b), bestOf(a), by) || new Date(b.createdAt) - new Date(a.createdAt);
      if (isHotWin) {
        if (by === 'likes') return wkLikes(b) - wkLikes(a) || wkFavs(b) - wkFavs(a) || hotOf(b) - hotOf(a);
        if (by === 'favs') return wkFavs(b) - wkFavs(a) || wkLikes(b) - wkLikes(a) || hotOf(b) - hotOf(a);
        if (by === 'tips') return wkTippers(b) - wkTippers(a) || wkTipAmt(b) - wkTipAmt(a) || hotOf(b) - hotOf(a);
        return hotOf(b) - hotOf(a) || new Date(b.createdAt) - new Date(a.createdAt);
      }
      // 新作7日榜（week）：综合维度按日均排，其余维度（点赞/收藏/访客）保持原来的绝对值口径。
      if (period === 'week' && by === 'hot') {
        return dailyHot(b) - dailyHot(a) || new Date(b.createdAt) - new Date(a.createdAt);
      }
      // 新作30日榜（month）：同理由累计分改日均（2026-12-12），其余维度仍按绝对值。
      if (period === 'month' && by === 'hot') {
        return dailyHot(b) - dailyHot(a) || new Date(b.createdAt) - new Date(a.createdAt);
      }
      // 总榜综合排序套新作加成（见 newBoostFactor）：只改排序，行上 hotScore 仍返回真实综合分。
      // 勋章「众梦之首」跟着这份排序走——榜上看到谁是第一，勋章就发给谁，口径一致不玩两套。
      if (period === 'all' && by === 'hot') {
        return allSortScore(b) - allSortScore(a) || new Date(b.createdAt) - new Date(a.createdAt);
      }
      return RANK_BY[by](a, b) || new Date(b.createdAt) - new Date(a.createdAt);
    });
  // 高光榜：把当前进前 PEAK_TOP_N 的作品登记进「首次进榜」名册，新面孔据此标「新晋」。
  // 名册口径固定为综合（hot），不跟随请求的 by —— 换到收藏/点赞榜看，第 20/21 名会互换，
  // 但「进没进过高光榜前 20」只该有一个答案，不能取决于当天第一个访问者用的是哪个排序。
  // 加了形态/分类筛选时不算：筛出来的前 20 只是子集，拿它登记会把没进过全榜的作品误标「新晋」
  const filtered = !!type || !!cat;
  if (isPeak && !filtered) {
    // 综合口径的窗口要单独算：上面的 bestOf memo 是按当前 by 的窗口（收藏榜取「收藏最多的 7 天」），
    // 拿它登记名册等于名册口径也跟着 by 跑；按 by 达标的作品综合窗口也可能不达标，null 的跳过
    const hotMemo = new Map();
    const hotWin = w => {
      if (!hotMemo.has(w.id)) hotMemo.set(w.id, peakWindowCached(w, 'hot'));
      return hotMemo.get(w.id);
    };
    const peakTop = pool.map(w => ({ w, win: hotWin(w) }))
      .filter(x => x.win)
      .sort((a, b) => peakCmpBy(b.win, a.win, 'hot') || new Date(b.w.createdAt) - new Date(a.w.createdAt))
      .slice(0, PEAK_TOP_N).map(x => x.w.id);
    peakBoardRefresh(peakTop);
  }
  // 勋章登记：只有「综合榜 + 没加形态/分类筛选」时，第一名才是那一榜的第一名（切到点赞榜不算）
  if (!filtered && by === 'hot') recordChampion(period, sorted);
  // 总榜行尾「产品主页/作品链接」：累计跳出次数，纯展示（综合分不含），只给总榜下发，别让别的榜多出一份对不上的数
  const clickTotalsAll = period === 'all' ? outClickRawTotals() : null;
  // 计分榜行尾「跳转 N 人」（2026-12-13 站长定）：N 必须就是分数里「跳转人数×0.1」（2026-12-17 起）的那个数，作者才能自己对上账。
  // 三处数据源跟计分完全一致：飙升榜用窗口聚合（outClickAgg，按天数分槽缓存）、
  // 近7日/近30日榜用累计去重表（outClickTotals，跟索引版本走）、高光榜不计分所以没有。
  // 表只取一次、循环里只查表——不能在 map 里调 outClickAgg，那是 12-11 CPU 100% 的形状。
  const clickUvMap = isHotWin
    ? outClickAgg(hotWinDays)
    : (period === 'week' || period === 'month') ? outClickTotals() : null;
  const clickUvOf = clickUvMap ? (w => clickUvMap[w.id] || 0) : null;
  const list = sorted.slice(offset, offset + limit)
    .map((w, i) => {
      const best = isPeak ? bestOf(w) : null;
      const m = workPvUv(w.id, days);
      const base = brief ? rankBriefBase(w) : publicWork(w, user);
      if (isPeak) {
        return {
          ...base, rank: offset + i + 1,
          pv: best.pv, uv: best.uvN,
          hotScore: best.score, likes: best.likes, favs: best.favs, tipsTippers: best.tippers,
          peakFrom: best.from, peakTo: best.to, peakDays: best.days,
          isNewEntry: peakIsNewEntry(w.id),
          peakLive: peakIsLive(best),
          isNew: dateKey(new Date(w.createdAt)) === today
        };
      }
      return {
        ...base, rank: offset + i + 1, pv: m.pv, uv: m.uv,
        ...(period === 'all'
          ? { outClicks: (clickTotalsAll && clickTotalsAll[w.id]) || 0 }
          : (clickUvOf ? { outClickUv: clickUvOf(w) } : {})),
        // 新作7日/30日榜综合维度：行上显示日均（排序依据就是它），保留一位小数；其余周期/维度仍是原值。
        hotScore: isHotWin ? hotOf(w)
          : (period === 'week' && by === 'hot' ? Math.round(dailyHot(w) * 10) / 10
            : period === 'month' && by === 'hot' ? Math.round(dailyHot(w) * 10) / 10
              : score(w)),
        tipsTippers: isHotWin ? wkTippers(w) : tipTippersOf(w.id),
        ...(isHotWin ? { likes: wkLikes(w), favs: wkFavs(w) } : {}),
        // 总榜日均（2026-12-12）：只下发展示用，排序仍按累计分 + 新作加成，一个字不动。
        ...(period === 'all' && by === 'hot' ? { avgScore: Math.round(allAvgOf(w) * 10) / 10 } : {}),
        // 新作加成标记：只有总榜综合排序里系数 >1 的作品才带，前端据此挂「新作加成中」角标
        ...(period === 'all' && by === 'hot' && newBoostFactor(w) > 1 ? { newBoost: newBoostFactor(w) } : {}),
        ...(period === 'all' && by === 'hot' && updateBoostFactor(w) > 1 ? { recentUpdate: true } : {}),
        isNew: dateKey(new Date(w.createdAt)) === today
      };
    });
  sendRank(list);
});

// 榜单形态下拉的条数：按所选周期统计，与 /api/rank 完全同一套过滤口径（上架时间 + 公开）。
// 否则下拉里的数字是全站总量，「新作7日榜 + Web」显示 14 件、列表里其实只有 8 件，口径对不上。
// 2026-12-22：条数加短 TTL 缓存（同 /api/rank 20 秒）——切周期时前端并发拉条数，会和榜单请求抢
// 同一个事件循环（高光榜首次聚合时能把榜请求堵上几百毫秒）；条数没有个人态，没设屏蔽的登录用户可共用。
const rankCountsCache = new Map();
app.get('/api/rank/counts', (req, res) => {
  const period = ['day', 'week', 'month', 'all', 'weekhot', 'monthhot', 'peak'].includes(req.query.period) ? req.query.period : 'week';
  const cUser = currentUser(req);
  const cHasBlocks = !!(cUser && ((Array.isArray(cUser.blocked) && cUser.blocked.length)
    || (Array.isArray(cUser.blockedUsers) && cUser.blockedUsers.length)));
  const cKey = cHasBlocks ? '' : period + '|' + (isEnReq(req) ? 'en' : 'zh');
  if (cKey) {
    const hit = rankCountsCache.get(cKey);
    if (hit && Date.now() - hit.at < RANK_CACHE_TTL) return res.type('json').send(hit.body);
    if (hit) rankCountsCache.delete(cKey);
  }
  const isMonthHot = period === 'monthhot';
  const isWeekHot = period === 'weekhot' || isMonthHot;
  const hotWinDays = isMonthHot ? 30 : WEEKHOT_DAYS;
  const days = period === 'week' || period === 'weekhot' ? 7 : period === 'month' || isMonthHot ? 30 : 36500;
  const since = Date.now() - days * 86400000;
  const counts = {};
  const cats = {};   // 分类口径：一件作品可属多个分类，各计一次（与首页分类下拉同一算法）
  let total = 0;
  // 日榜的池子是当天有新增数据的作品；其余周期都用全站公开作品再按各自口径过滤
  const pool = period === 'day' ? dailyRankRows(bjDay(), 'hot').map(r => r.w) : publicWorks(req);
  const hit = isWeekHot
    ? w => weekHotActive(w, weekAgg(hotWinDays))   // 飙升榜：窗口内有互动/点击/访客的作品
    : period === 'peak'
      ? w => !!peakWindowCached(w, 'hot')       // 高光榜：有一个窗口达到上榜门槛（2026-12-17 走滑窗缓存，同 heroShowcaseRows）
      : period === 'day' ? () => true
        : w => new Date(w.createdAt).getTime() >= since;   // 新作7日榜/30日榜：周期内上架
  pool.filter(hit).forEach(w => {
    total++;
    typesOf(w).forEach(t => { counts[t] = (counts[t] || 0) + 1; });
    catsOf(w).forEach(c => { cats[c] = (cats[c] || 0) + 1; });
  });
  const cBody = JSON.stringify({ period, total, counts, cats });
  if (cKey) {
    if (rankCountsCache.size > 100) rankCountsCache.clear();
    rankCountsCache.set(cKey, { at: Date.now(), body: cBody });
  }
  res.type('json').send(cBody);
});

// 今日动态：给榜单页一行「今天站里发生了什么」的聚合数字。
// 只报总量、不做排名——站点体量还小时，日榜和「较昨日涨跌」都会被一两次偶然互动主导；
// 聚合数字即使今天只有 1 件新作品也不显空，还能给老访客一个回来的理由。
app.get('/api/today', (req, res) => {
  const today = dateKey();
  const onToday = t => t != null && dateKey(new Date(t)) === today;
  // 近 7 天口径：网页/小程序榜单页的动态条用，原 today 字段保留。
  // 2026-11-09 从「now - 7×24h 比时间戳」改成自然日：今天 + 前 6 天共 7 天，
  // 四个数字共用同一个日期边界。原来访客数按天桶汇总时会把第 8 个自然日整段算进来
  // （now-7d 落在某天的白天，那天的桶仍 > 边界），比另外三项多一天。
  const weekFrom = dateKey(new Date(Date.now() - 6 * 86400000));
  const onWeek = t => t != null && dateKey(new Date(t)) >= weekFrom;
  const publicIds = new Set(publicWorks(req).map(w => w.id));
  const day = (visits && visits.days && visits.days[today]) || {};
  // 近 7 天访客 = 各天 uv 键的并集（访问统计按天落盘，跨天去重在这里做）
  const weekUv = new Set();
  Object.entries((visits && visits.days) || {}).forEach(([k, d]) => {
    if (k < weekFrom) return;
    Object.keys((d && d.uv) || {}).forEach(x => weekUv.add(x));
  });
  const excl = visitExcludeSet();
  // 今日实时领先（全站当日新增分里具备昨日之星冠军资格的第一名）+ 近 7 天归档冠军（第一条 = 昨日之星）。
  const starDay = bjDay();
  const liveTop = dayStarChampionRow(starDay);
  const starTop = liveTop && liveTop.s > 0 ? liveTop : null;
  const starOf = (id, score) => {
    const w = works.find(x => x.id === id);
    return w ? { id: w.id, title: w.title || '', score: Math.round(score || 0) } : null;
  };
  const stars = [];
  for (let d = dayShift(starDay, -1), i = 0; i < 7; d = dayShift(d, -1), i++) {
    const arc = dayStarRowsOf(d);
    if (!arc || !arc.championId) continue;
    const s = starOf(arc.championId, arc.championScore);
    if (s) stars.push({ day: d, ...s });
  }
  res.json({
    date: today,
    star: starTop ? { id: starTop.w.id, title: starTop.w.title || '', score: starTop.s } : null,
    stars,
    works: publicWorks(req).filter(w => onToday(w.createdAt)).length,
    tips: tips.filter(t => onToday(t.createdAt)).reduce((n, t) => n + (Number(t.amount) || 0), 0),
    comments: comments.filter(c => onToday(c.createdAt) && publicIds.has(c.workId)).length,
    visitors: day.uv ? Object.keys(day.uv).filter(k => !excl.has(k)).length : 0,
    week: {
      works: publicWorks(req).filter(w => onWeek(w.createdAt)).length,
      tips: tips.filter(t => onWeek(t.createdAt)).reduce((n, t) => n + (Number(t.amount) || 0), 0),
      comments: comments.filter(c => onWeek(c.createdAt) && publicIds.has(c.workId)).length,
      visitors: [...weekUv].filter(k => !excl.has(k)).length
    }
  });
});

// 每日之星（昨日之星）档案：给媒体 / 作者引用一整段历史，只读已归档的日子，不含今天未结算的实时领先。
app.get('/api/day-stars', (req, res) => {
  const rows = Object.keys(rankSnapshots.days).sort().reverse()
    .map(day => {
      const arc = rankSnapshots.days[day].daily;
      if (!arc || !arc.championId) return null;
      const w = works.find(x => x.id === arc.championId);
      // 后来被下架/隐藏的冠军不再外显（档案页同口径），避免出现点进去 404 的卡片
      if (!w || !isVisible(w) || w.crypto) return null;
      // 2026-12-22：list 存真实日榜名次，冠军指标按 championId 回查，别误取冷却中的真实第一名
      const top = dayStarEligibleList(arc, day).find(x => x.id === arc.championId) || {};
      return {
        day, id: w.id, title: w.title || '', author: w.author || '',
        // 2026-12-11 站长：昨日之星卡片有作品图标就露图标，没有才回落作品截图（首页卡片也读这个接口）
        thumb: w.favicon || w.thumb || w.image || '',
        score: Math.round(arc.championScore || 0), total: arc.total || 0,
        likes: top.likes || 0, favs: top.favs || 0, cmts: top.cmts || 0, uv: top.uv || 0,
        runners: dayStarRunnersOf(arc, day)
      };
    }).filter(Boolean);
  res.json({ days: rows });
});

// ---------- 星梦期刊：把每一期周榜 / 月榜装订成册 ----------
// 榜单回答「此刻谁在前面」，期刊回答「那一期是谁在前面」：周榜期刊一周一期、月榜期刊一月一刊，
// 榜单页右栏的「期刊架」随手往前翻，点开是一页杂志式的存照。
//
// 收录口径：只收**这一期内上架的新作品**，计分取**每件作品上架后首 7 天的互动增量**
// （获赞×2 + 收藏×3 + 评论×3 + 访客×1（超 40 人按 0.4 折算）+ 回访加分，与综合分同一套权重；2026-12-04 起灯火不计分）。
// 为什么按「首 7 天」：2026-11-16 前按「期内增量」算，周一上架的有 7 天窗口、周日上架的只有几小时，
// 同样质量的作品分差好几倍——不公平。改成每件作品都计自己头 7 天，谁也不吃亏：
// 周日上架的窗口跨过截稿点往「后面」借几天，算满 7 天为止。周榜月榜同一口径。
//
// 截稿：自然周（周一 0 点起算）到下周一 0 点截稿；自然月到次月 1 日 0 点截稿。
// 定稿：出刊（截稿）那天先发「暂定榜」，等这一期里上架最晚的作品也攒满 7 天
// （截稿后再过 7 天）才定稿存档（data/journals.json），此后不再重算——
// 点赞可以取消、访客还在涨，但定稿后的名次不再改写。
// 进行中的期实时算，右栏先看到「本周谁在领跑」。
// 月榜第一期＝建站那个自然月，所以站点没满一个月时它还在筹备（右栏显示筹备卡＋当前领跑）。
const JOURNAL_TOP_N = 20;        // 一期收录前 20 名（详情弹窗滑两屏看完）
const JOURNAL_LIST_MAX = 12;     // 期刊架一次最多回多少期往期
const JOURNAL_SCORE_DAYS = 7;    // 每件作品只计上架后首 7 天的增量（周榜月榜同口径）；出刊后再过 7 天才定稿
// 第 1 期真正起算日：建站日 10-30 傍晚上线，周榜 / 月榜首期都从 10-30 00:00 裁起，
// 10-30 当天上架的作品计入第 1 期（2026-11-16 站长拍板改回建站日起算；此前裁到 10-31 是把
// 内测作品挡在刊外，月榜当时漏套这个裁剪才显示出 10.01 起头）。后续期次仍是自然周 / 自然月，
// 只有第 1 期的起点被裁短。要改首期起点，只改这一行。
const JOURNAL_FIRST_FROM = '2026-10-30';
let journals = readJSON('journals.json', { week: {}, month: {} });
if (!journals || typeof journals !== 'object' || Array.isArray(journals)) journals = { week: {}, month: {} };
['week', 'month'].forEach(t => { if (!journals[t] || typeof journals[t] !== 'object' || Array.isArray(journals[t])) journals[t] = {}; });
function saveJournals() { writeJSON('journals.json', journals); }

// ---------- 上榜灯火奖励（2026-11-16 站长定）----------
// 周榜前三 200 / 100 / 50，月榜前三 1000 / 500 / 200，**定稿才发**：
// 暂定榜（closing）期间最晚上架的作品还在涨分，名次会变，先发就得反复追账。
// 奖给作品的上传账号：匿名作品照发（站内信只写作品名，不写实名）；没有账号的作品（游客投稿、
// 未认领）没人可发，存档里记一笔 skip 便于后台核对；站长自己的作品留名次、不发灯火
// （领奖人就是发奖人，账面上没意义）。一件作品只会上架那一期的周榜 + 所在月的月榜，
// 所以「连着好几期霸榜」不存在，单件作品最多拿两份。
const JOURNAL_PRIZE = { week: [200, 100, 50], month: [1000, 500, 200] };
// 只给「上线之后才定稿」的期发：之前已经定稿的期不回头追账。想补发全站历史就把这行改早
// （回归测试用 JOURNAL_PRIZE_START 环境变量往前挪，别直接改这行再忘回去）。
const JOURNAL_PRIZE_START = process.env.JOURNAL_PRIZE_START || '2026-11-17';
function journalPrizeOf(type, rank) {
  const arr = JOURNAL_PRIZE[type] || [];
  return Number(arr[rank - 1]) || 0;
}
// 定稿那一刻的发奖名单：先落进存档（paidAt 记在每个人身上），再逐笔入账。
// 落档在前、入账在后 —— 万一两步之间进程挂了，下次翻到这一期会按 paidAt 补发，不会重复发。
function buildJournalPrizes(type, list) {
  const n = (JOURNAL_PRIZE[type] || []).length;
  const out = [];
  (list || []).slice(0, n).forEach(e => {
    const points = journalPrizeOf(type, e.rank);
    if (!points) return;
    const w = works.find(x => x.id === e.id);
    const uid = (w && w.userId) || e.authorId || '';
    const user = uid ? users.find(u => u.id === uid) : null;
    let skip = '';
    if (!user) skip = 'no_user';
    else if (isSiteOwner(user)) skip = 'owner';
    out.push({ rank: e.rank, workId: e.id, title: String(e.title || ''), userId: uid, points, skip, paidAt: 0 });
  });
  return out;
}
function payJournalPrizes(issue, reissue) {
  const list = Array.isArray(issue && issue.prizes) ? issue.prizes : [];
  if (!list.length) return 0;
  const kind = issue.type === 'month' ? '月榜' : '周榜';
  let paid = 0;
  for (const p of list) {
    if (!p || p.paidAt || p.skip) continue;
    const user = p.userId ? users.find(u => u.id === p.userId) : null;
    if (!user) { p.skip = 'no_user'; continue; }
    const total = addPoints(user.id, p.points, 'journal', p.workId);
    p.paidAt = Date.now();
    paid++;
    addNotice(user.id, {
      kind: 'points',
      title: `${reissue ? '补发 · ' : ''}星梦期刊 · ${kind}第 ${issue.no} 期第 ${p.rank} 名 +${p.points} 盏灯火`,
      text: `${reissue ? '这是往期定稿后的补发。' : ''}你的作品《${p.title}》在星梦期刊${kind}第 ${issue.no} 期（${issue.from} ~ ${issue.to}）排第 ${p.rank} 名，奖励 ${p.points} 盏灯火已到账，当前余额 ${total} 盏。这一期已定稿，名次不再改写；灯火可以在「推荐」换推荐位。`,
      points: total,
      delta: p.points,
      workId: p.workId
    });
  }
  if (paid) saveJournals();
  return paid;
}

// ---------- 上榜站内信 + 可分享海报（2026-11-27 站长加）----------
// 定稿那一刻，除前三名的灯火奖励（payJournalPrizes）外，给本期全部上榜作者推一条站内信。
// 消息带 poster 数据（榜别 / 期号 / 名次），前端点开消息 → 详情页自动弹分享卡，卡上画金榜横幅
// （sharecard.js 的 work.honor 分支）——海报复用现成的分享卡绘制链路，不另起一套。
// 口径同灯火奖励：只发「上线日之后定稿」的期（JOURNAL_HONOR_START），不回头给历史期补发
// （历史期在期刊架每次翻到都会走 journalCut 的已存档分支，没有起发日闸就会一上线全站补发一遍）；
// 无主作品（游客投稿 / 未认领）没账号可发，跳过；站长自己的作品留名次但不发（发信人=收信人，没意义）。
// 幂等双保险：issue.honorsAt 落档后不再扫（journalCut 每次翻旧刊都会重进这里）；
// 通知 key 带 期号+名次，buildNotice 层面同一个人同一个 key 也只落一条。
const JOURNAL_HONOR_START = process.env.JOURNAL_HONOR_START || '2026-11-27';
function sendJournalHonorNotices(issue) {
  if (!issue || !Array.isArray(issue.list) || !issue.list.length) return;
  if (issue.honorsAt) return;
  if (String(issue.finalAt || '') < JOURNAL_HONOR_START) return;
  const label = issue.type === 'month' ? '月榜' : '周榜';
  const pairs = [];
  issue.list.forEach(e => {
    if (!e || !e.id) return;
    const w = works.find(x => x.id === e.id);
    const uid = (w && w.userId) || e.authorId || '';
    const user = uid ? users.find(u => u.id === uid) : null;
    if (!user || isSiteOwner(user)) return;
    pairs.push([uid, {
      kind: 'system',
      key: `journal-honor-${issue.type}-${issue.from}-${e.rank}`,
      title: `《${String(e.title || '').slice(0, 18)}》登上${label}第 ${issue.no} 期第 ${e.rank} 名`,
      text: `星梦期刊${label}第 ${issue.no} 期（${issue.from} ~ ${issue.to}）已定稿，你的作品排第 ${e.rank} 名，名次不再改写。点开这条消息可以生成一张上榜海报分享给朋友；前三名的灯火奖励以「灯火」栏的到账通知为准。`,
      workId: e.id,
      poster: { rank: e.rank, period: issue.type, no: issue.no, from: issue.from, to: issue.to }
    }]);
  });
  if (!pairs.length) { issue.honorsAt = Date.now(); saveJournals(); return; }
  addNoticeBatch(pairs);
  issue.honorsAt = Date.now();
  saveJournals();
}

// 往期补发（11-16 站长拍板）：起发日之前已定稿的期，存档里 prizes 是空的，按当时冻结的名次
// 一次性补上名单、入账并发站内信。之后的期仍由 journalCut / settleJournals 定稿时自动发。
// 幂等：整期已有 prizes 就跳过，单笔 paidAt 保证不重发；无账号 / 站长作品照记 skip，不发灯火。
app.post('/api/admin/journal/reissue', requireAdmin, (req, res) => {
  const out = { issues: 0, paid: 0, points: 0, skipped: 0, details: [] };
  for (const type of ['week', 'month']) {
    for (const key of Object.keys(journals[type] || {})) {
      const issue = journals[type][key];
      if (!issue || !Array.isArray(issue.list)) continue;
      if (issue.phase !== 'closed' && issue.status !== 'closed') continue;
      if (Array.isArray(issue.prizes) && issue.prizes.length) continue;   // 已经发过 / 补过，整期跳过
      if (String(issue.finalAt || '') >= JOURNAL_PRIZE_START) continue;   // 起发日之后的期走自动发，不在这儿重复
      issue.prizes = buildJournalPrizes(type, issue.list);
      const paid = payJournalPrizes(issue, true);
      const points = issue.prizes.reduce((s, p) => s + (p.paidAt && !p.skip ? p.points : 0), 0);
      out.issues++;
      out.paid += paid;
      out.points += points;
      out.skipped += issue.prizes.filter(p => p.skip).length;
      out.details.push({ type, no: issue.no, from: issue.from, to: issue.to, paid, points, prizes: issue.prizes });
    }
  }
  // addPoints 是 2 秒 debounce：补发完把灯火、通知、存档一起刷到盘上，别留「钱还在内存里」的窗口
  if (out.issues) { saveJournals(); saveShareNow(); }
  res.json(out);
});

// 期刊计算要「站在访客视角」取公开作品（屏蔽名单是每个人自己的，存档不能带个人口味）
const JOURNAL_REQ = { headers: {}, socket: { remoteAddress: '127.0.0.1' } };

// 建站日：最早的作品 / 账号 / 访问记录里更早的那个，决定第 1 期从哪一周、哪一月起算。
// 缓存 5 分钟：作品每天在涨，但「最早的那一天」不会变，没必要每次请求都扫一遍。
let birthCache = { at: 0, ms: 0 };
function siteBirthMs() {
  if (birthCache.ms && Date.now() - birthCache.at < 300000) return birthCache.ms;
  let min = 0;
  const take = v => {
    const n = v instanceof Date ? v.getTime() : new Date(v).getTime();
    if (!isNaN(n) && n > 0 && (!min || n < min)) min = n;
  };
  works.forEach(w => w && take(w.createdAt));
  users.forEach(u => u && take(u.createdAt));
  Object.keys((visits && visits.days) || {}).forEach(k => take(k + 'T00:00:00'));
  birthCache = { at: Date.now(), ms: min || Date.now() };
  return birthCache.ms;
}

function dayStart(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; }
// 周一为一周之始（站内「每周换一届」一直是这个口径）
function weekStart(d) { const x = dayStart(d); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; }
function monthStart(d) { const x = dayStart(d); x.setDate(1); return x; }
function addDays(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }
function addMonths(d, n) { const x = new Date(d); x.setMonth(x.getMonth() + n); return x; }

// offset=0 是当前这一期，1 是上一期……end 是开区间（下一期 0 点）
function journalSpan(type, offset) {
  const now = new Date();
  if (type === 'month') {
    const start = addMonths(monthStart(now), -(offset || 0));
    return { start, end: addMonths(start, 1) };
  }
  const start = addDays(weekStart(now), -(offset || 0) * 7);
  return { start, end: addDays(start, 7) };
}

// 真实窗口：第 1 期（建站那期）的 start 被 JOURNAL_FIRST_FROM 裁短，其余期次原样返回。
// 所有对外算区间 / 算期号的地方都走这个，别直接用 journalSpan。
function journalSpanOf(type, offset) {
  const span = journalSpan(type, offset);
  const first = journalFirstStart(type);
  if (span.end.getTime() <= first.getTime()) return null;   // 整段都在第 1 期之前：这一期不存在
  if (span.start.getTime() >= first.getTime()) return span;
  return { start: new Date(first), end: span.end };
}

// 期号：第 1 期 = 建站那一周 / 那个月（建站周通常只有几天，标注「建站周」由前端做）
function journalNo(type, start) {
  const birth = new Date(siteBirthMs());
  if (type === 'month') {
    const b = monthStart(birth);
    return Math.max(1, (start.getFullYear() - b.getFullYear()) * 12 + (start.getMonth() - b.getMonth()) + 1);
  }
  const b = weekStart(birth);
  return Math.max(1, Math.round((weekStart(start) - b) / (7 * 86400000)) + 1);
}

// 一期之内每件作品的互动流水：计分窗口 = 上架后首 JOURNAL_SCORE_DAYS 天（可能跨过截稿点往「后面」借天数）。
// 点赞 / 收藏 / 评论按时间戳落在各自窗口里的那几条；
// 访客与 PV 按天桶取「上架日起 7 个自然日」（UV 是这些天里出现过的身份并集，跨天去重）；
// uvCap / revisitCap 是回访加分的口径：每人打开次数按人去重、回访次数（打开次数 - 1）每人按 VIEW_REVISIT_PER_PERSON 封顶后求和。
function journalAgg(pool, fromMs, toMs) {
  const scoreMs = JOURNAL_SCORE_DAYS * 86400000;
  const win = new Map();
  for (const w of pool) {
    const t = Date.parse(w.createdAt) || 0;
    // 上架时间缺失的兜底回「整期窗口」，与旧口径一致
    win.set(w.id, t > 0 ? { from: t, to: t + scoreMs } : { from: fromMs, to: toMs });
  }
  const hitWin = (id, t) => {
    const x = win.get(id);
    return !!x && t >= x.from && t < x.to;
  };
  const likes = {}, favs = {}, cmts = {}, tippers = {}, uv = {}, revisitCap = {}, pv = {};
  for (const e of likeLog) {
    if (!e || !e.workId || !hitWin(e.workId, e.t || 0)) continue;
    likes[e.workId] = (likes[e.workId] || 0) + 1;
  }
  for (const e of favLog) {
    if (!e || !e.workId || !hitWin(e.workId, e.t || 0)) continue;
    favs[e.workId] = (favs[e.workId] || 0) + 1;
  }
  for (const c of comments) {
    if (!c || !c.workId || c.anon || !c.userId || !hitWin(c.workId, c.createdAt || 0)) continue;
    cmts[c.workId] = (cmts[c.workId] || 0) + 1;
  }
  for (const t of tips) {
    if (!t || !t.workId || !hitWin(t.workId, t.createdAt || 0)) continue;
    const set = tippers[t.workId] || (tippers[t.workId] = new Set());
    set.add(t.fromUserId || 'anon');
  }
  Object.entries(workVisits).forEach(([id, rec]) => {
    const x = win.get(id);
    if (!x) return;
    // 访客按自然日算：从上架那天（含）起 7 个日历天，沿用「上架当天全天都算」的旧行为
    const dayFrom = dayStart(new Date(x.from)).getTime();
    const dayTo = dayFrom + scoreMs;
    let p = 0; const cnt = {};
    Object.entries((rec && rec.days) || {}).forEach(([k, dd]) => {
      const dms = new Date(k + 'T00:00:00').getTime();
      if (dms < dayFrom || dms >= dayTo) return;
      p += (dd && dd.pv) || 0;
      // uv 值 = 当天打开次数（老数据 1 = 来过 1 次）；2026-12-17 起回访次数 = 打开次数 - 1（每人封顶 10）
      Object.entries((dd && dd.uv) || {}).forEach(([k2, v]) => {
        cnt[k2] = (cnt[k2] || 0) + (v || 1);
      });
    });
    if (p) pv[id] = p;
    if (Object.keys(cnt).length) {
      uv[id] = Object.keys(cnt).length;
      revisitCap[id] = capRevisits(cnt, VIEW_REVISIT_PER_PERSON);
    }
  });
  return { likes, favs, cmts, tippers, uv, revisitCap, pv, win, fromMs, toMs };
}

// 把一期的候选作品折算成名次。口径与综合分一致：
// 评论只数登录用户、作者自评不计；灯火 2026-12-04 起不再计分（定稿期刊的名单已落盘存档，不回改）。
function journalEntries(pool, agg) {
  const out = [];
  for (const w of pool) {
    const likes = agg.likes[w.id] || 0;
    const favs = agg.favs[w.id] || 0;
    let cmts = agg.cmts[w.id] || 0;
    if (cmts && w.userId) {
      const wwin = agg.win.get(w.id) || { from: agg.fromMs, to: agg.toMs };
      for (const c of comments) {
        if (c.workId === w.id && !c.anon && c.userId === w.userId
          && (c.createdAt || 0) >= wwin.from && (c.createdAt || 0) < wwin.to) cmts--;
      }
      if (cmts < 0) cmts = 0;
    }
    const tippers = agg.tippers[w.id] ? agg.tippers[w.id].size : 0;
    const uv = agg.uv[w.id] || 0;
    const pv = agg.pv[w.id] || 0;
    // 2026-12-17 与综合分同一套新权重：喜欢×2 + 收藏×3 + 评论×3 + 访客×1（封顶 40 人）+ 回访加分（回访次数×0.01，每人最多 +0.1）；
    // 期刊窗口没有按人去重的跳转数据，这一项不计（此前也没计）
    const score = Math.round((likes * 2 + favs * 3 + cmts * 3
      + viewPartOf(viewUvEff(uv), agg.revisitCap[w.id] || 0)) * 10) / 10;
    if (!score && !pv) continue;   // 一点动静都没有的作品不进期刊，免得一期里躺一排 0 分
    const author = String(displayNameOf(w.author) || w.author || '');
    out.push({
      id: w.id, title: w.title, thumb: w.thumb || w.image || '',
      author: w.anonymous === true ? '' : author, authorId: w.userId || '',
      anonymous: w.anonymous === true,
      type: (typesOf(w)[0] || ''), cats: catsOf(w).slice(0, 2),
      score, likes, favs, cmts, tippers, uv, pv,
      createdAt: w.createdAt
    });
  }
  out.sort((a, b) => b.score - a.score || (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0));
  const ranked = journalYieldOwnerTop3(out);
  ranked.forEach((x, i) => { x.rank = i + 1; });
  return ranked;
}

// 2026-12-29 站长定：站长自己的作品照常参展、分数照实计，但不占星梦期刊前三，
// 把前三的曝光、灯火与「一梦当先」留给其他创作者（周榜月榜同一口径，每期自动生效）。
// 做法：先按真实分数排好，再把站长作品让到「第 3 件非站长作品之后」；
// 第 4 名起站长与其余作品仍按分数正常竞争，所以本期 110.6 分的站长作品落在第 4。
// 只影响未定稿的期（攒分中实时算 + 定稿那一刻），已定稿存档不回改。
function journalYieldOwnerTop3(list) {
  const owners = [], others = [];
  for (const e of list) {
    const u = e.authorId ? users.find(x => x.id === e.authorId) : null;
    if (isSiteOwner(u)) { e.owner = 1; owners.push(e); }
    else others.push(e);
  }
  if (!owners.length) return list;
  const merged = [];
  let oi = 0, ri = 0;
  while (ri < others.length || oi < owners.length) {
    if (merged.length < 3) {
      if (ri < others.length) merged.push(others[ri++]);
      else merged.push(owners[oi++]);   // 非站长不足 3 件时兜底，不丢作品
    } else if (oi < owners.length && (ri >= others.length || owners[oi].score >= others[ri].score)) {
      merged.push(owners[oi++]);
    } else if (ri < others.length) {
      merged.push(others[ri++]);
    } else {
      merged.push(owners[oi++]);
    }
  }
  return merged;
}

// 一期窗口内作品详情页被打开的总次数（PV）：累加 viewPages 里的 /w/ 与英文 /en/w/ 路径。
// 2026-12-17：viewPages 在 trackTrafficShape 里已排除站长/异常身份和单路径封顶，直接求和即可，不再二次过滤。
function journalDetailPv(fromMs, toMs) {
  let pv = 0;
  Object.entries((visits && visits.days) || {}).forEach(([k, d]) => {
    const t = new Date(k + 'T00:00:00').getTime();
    if (t < fromMs || t >= toMs) return;
    const vp = (d && d.viewPages) || {};
    Object.keys(vp).forEach(p => {
      if (p.indexOf('/w/') === 0 || p.indexOf('/en/w/') === 0) pv += Number(vp[p]) || 0;
    });
  });
  return pv;
}

// 一期的站点总量：上架件数 / 获赞 / 收藏 / 评论 / 详情页打开次数 / 访客（人）
// 2026-12-17：原「盏灯火」格换成详情页打开次数（PV）——灯火已在 12-04 退出计分与展示，
// 期刊这格还留着容易让人误以为灯火仍是热度指标；改成本期窗口内作品详情页被打开的总次数。
function journalStats(fromMs, toMs) {
  const inWin = t => t >= fromMs && t < toMs;
  const publicIds = new Set(publicWorks(JOURNAL_REQ).map(w => w.id));
  let likes = 0, favs = 0, cmts = 0, lamps = 0;
  const givers = new Set();
  likeLog.forEach(e => { if (e && inWin(e.t || 0)) likes++; });
  favLog.forEach(e => { if (e && inWin(e.t || 0)) favs++; });
  comments.forEach(c => { if (c && !c.anon && c.userId && inWin(c.createdAt || 0) && publicIds.has(c.workId)) cmts++; });
  tips.forEach(t => {
    if (!t || !inWin(t.createdAt || 0) || !publicIds.has(t.workId)) return;
    lamps += Number(t.amount) || 0;
    givers.add(t.fromUserId || 'anon');
  });
  const uv = new Set();
  Object.entries((visits && visits.days) || {}).forEach(([k, d]) => {
    if (!inWin(new Date(k + 'T00:00:00').getTime())) return;
    Object.keys((d && d.uv) || {}).forEach(x => uv.add(x));
  });
  const excl = visitExcludeSet();
  return { likes, favs, cmts, lamps, tippers: givers.size, visitors: [...uv].filter(x => !excl.has(x)).length, detailPv: journalDetailPv(fromMs, toMs) };
}

// 下发用的 stats：进行中/攒分期由 journalStats 现算已带 detailPv；已定稿期是落档旧数据没有这字段，
// 这里按该期窗口补算一份（2026-12-17）。不写回存档、不回改 lamps 等旧字段——存档保持原样，只对展示层生效。
// 注意：很老的期次若 visits.days 已被保留期裁掉，补算会偏小，与 visitors 口径一致，不另开历史账。
function journalStatsOut(issue) {
  const s = issue.stats || {};
  if (typeof s.detailPv === 'number') return s;
  const fromMs = new Date((issue.from || '') + 'T00:00:00').getTime();
  const toMs = new Date((issue.to || '') + 'T00:00:00').getTime() + 86400000;
  const pv = (Number.isFinite(fromMs) && Number.isFinite(toMs)) ? journalDetailPv(fromMs, toMs) : 0;
  return Object.assign({}, s, { detailPv: pv });
}

function journalCard(e) {
  return {
    id: e.id, title: e.title, thumb: e.thumb, author: e.author,
    anonymous: e.anonymous, authorId: e.authorId, score: e.score, rank: e.rank,
    owner: e.owner ? 1 : undefined
  };
}

// 作者主页「第 N 期周榜 / 月榜前三」荣誉标识的数据源（2026-11-16 站长定）：
// 只认已定稿（phase=closed）的期，攒分中的暂定名次不贴——名次还会变，贴出去隔天就错。
// 定稿期的 list 是 frozen 时落档的完整名次（journalEntries 打的 rank），带 authorId，
// 直接扫出这位作者进前三的期。返回 [{ type, no, rank, title, workId }]，前端拼胶囊。
// 一件作品只进上架那一期的周榜 + 所在月的月榜，不会连期霸榜；同一作者多件作品可多期上榜，逐条列。
function authorJournalRanks(uid) {
  if (!uid) return [];
  const out = [];
  for (const type of ['week', 'month']) {
    const issues = journals[type] || {};
    for (const key of Object.keys(issues)) {
      const iss = issues[key];
      if (!iss || iss.phase !== 'closed' || !Array.isArray(iss.list)) continue;
      for (const e of iss.list) {
        if (e && e.authorId === uid && e.rank >= 1 && e.rank <= 3) {
          out.push({ type, no: Number(iss.no) || 0, rank: e.rank, title: e.title || '', workId: e.id || '' });
        }
      }
    }
  }
  // 周榜在前、月榜在后，各自按期号升序；同作者同期多件都列（都是真实前三）
  out.sort((a, b) => (a.type === b.type ? a.no - b.no || a.rank - b.rank : (a.type === 'week' ? -1 : 1)));
  return out;
}

// 算一期。offset=0 为进行中的本期；出刊后、定稿前的「攒分中」期也走这里实时算。
function journalBuild(type, offset) {
  const { start, end } = journalSpanOf(type, offset) || journalSpan(type, offset);
  const fromMs = start.getTime(), toMs = end.getTime();
  const pool = publicWorks(JOURNAL_REQ).filter(w => {
    if (w.crypto) return false;   // 涉币作品不进期刊（口径同 /api/rank，2026-11-18）
    const t = Date.parse(w.createdAt) || 0;
    return t >= fromMs && t < toMs;
  });
  const agg = journalAgg(pool, fromMs, toMs);
  const list = journalEntries(pool, agg).slice(0, JOURNAL_TOP_N);
  const totalDays = Math.round((toMs - fromMs) / 86400000);
  const passedDays = Math.min(totalDays, Math.max(0, Math.floor((Date.now() - fromMs) / 86400000) + 1));
  // phase 三段：live=收稿中 / closing=出刊后攒分中（名次暂定，还会涨）/ closed=定稿。
  // status 兼容旧前端：定稿前一律 'live'。
  const scoreMs = JOURNAL_SCORE_DAYS * 86400000;
  const now = Date.now();
  const phase = now < toMs ? 'live' : now < toMs + scoreMs ? 'closing' : 'closed';
  return {
    type,
    no: journalNo(type, start),
    from: dateKey(start),
    to: dateKey(addDays(end, -1)),
    publishAt: dateKey(end),
    finalAt: dateKey(new Date(toMs + scoreMs)),
    status: phase === 'closed' ? 'closed' : 'live',
    phase,
    works: pool.length,
    count: list.length,
    daysLeft: phase === 'live' ? Math.max(0, Math.ceil((toMs - now) / 86400000)) : 0,
    progress: { passed: passedDays, total: totalDays },
    stats: journalStats(fromMs, toMs),
    champion: list.length ? journalCard(list[0]) : null,
    list
  };
}

// 已定稿的期：攒满 7 天（出刊后再过 7 天）后第一次被打开时定稿并存档，之后永远返回存档那一份
function journalCut(type, span) {
  const key = dateKey(span.start);
  const saved = journals[type][key];
  if (saved && Array.isArray(saved.list)) {
    payJournalPrizes(saved);   // 上次定稿了但没发完（进程重启之类）：翻到就补上，paidAt 保证不重发
    sendJournalHonorNotices(saved);   // 上榜通知同理：上次没发完（honorsAt 没落档）就补发，发过即跳过
    return saved;
  }
  const { start, end } = span;
  const fromMs = start.getTime(), toMs = end.getTime();
  const pool = publicWorks(JOURNAL_REQ).filter(w => {
    if (w.crypto) return false;   // 涉币作品不进期刊（口径同 /api/rank，2026-11-18）
    const t = Date.parse(w.createdAt) || 0;
    return t >= fromMs && t < toMs;
  });
  const agg = journalAgg(pool, fromMs, toMs);
  const list = journalEntries(pool, agg).slice(0, JOURNAL_TOP_N);
  const frozen = {
    type,
    no: journalNo(type, start),
    from: dateKey(start),
    to: dateKey(addDays(end, -1)),
    publishAt: dateKey(end),
    finalAt: dateKey(new Date(toMs + JOURNAL_SCORE_DAYS * 86400000)),
    status: 'closed',
    phase: 'closed',
    works: pool.length,
    count: list.length,
    daysLeft: 0,
    progress: { passed: Math.round((toMs - fromMs) / 86400000), total: Math.round((toMs - fromMs) / 86400000) },
    stats: journalStats(fromMs, toMs),
    champion: list.length ? journalCard(list[0]) : null,
    list,
    // 前三名灯火奖励：只在上线日之后定稿的期发（JOURNAL_PRIZE_START），先落档再入账
    prizes: String(dateKey(new Date(toMs + JOURNAL_SCORE_DAYS * 86400000))) >= JOURNAL_PRIZE_START
      ? buildJournalPrizes(type, list) : [],
    frozenAt: new Date().toISOString()
  };
  journals[type][key] = frozen;
  saveJournals();
  payJournalPrizes(frozen);
  // 定榜那一刻发榜单勋章（2026-11-18）：周榜 → 一梦当先，月榜 → 独占一窗。
  // 名次从这一刻起冻结不再改写，发出去的就是「定稿后的第一」；无主作品 champion 为 null，自然不发。
  champHonorsCache.at = 0;
  const champ = journalChampionUid(frozen);
  if (champ) awardBadge(champ.uid, type === 'week' ? 'week_top' : 'month_top');
  sendJournalHonorNotices(frozen);   // 定稿即给全部上榜作者发站内信（前 20 名，口径见函数注释）
  return frozen;
}

// 进行中的本期：算一次缓存 1 分钟（右栏 + 弹窗会连着问两次）
const journalLiveCache = {};
function journalLive(type) {
  const c = journalLiveCache[type];
  if (c && Date.now() - c.at < 60000) return c.issue;
  const issue = journalBuild(type, 0);
  journalLiveCache[type] = { at: Date.now(), issue };
  return issue;
}

// 系列的第一期从哪开始：建站那一周 / 那个月，再被 JOURNAL_FIRST_FROM 裁到首期起算日
// （之前的期不存在，期号也不占位）。周榜月榜都套这个裁剪。
function journalFirstStart(type) {
  const birth = new Date(siteBirthMs());
  const from = dayStart(new Date(JOURNAL_FIRST_FROM + 'T00:00:00'));   // 本地时区 0 点，和 weekStart / monthStart 同口径
  if (type === 'month') {
    const m = monthStart(birth);
    return from.getTime() > m.getTime() ? from : m;
  }
  const wk = weekStart(birth);
  return from.getTime() > wk.getTime() ? from : wk;
}

// ---------- 编辑手选 + 酒馆周报（2026-12-07）----------
// 编辑手选：跟算法榜单分开的一个「立调性」橱窗，站长手工维护 content/editor-picks.json。
// 放 content/ 不是 data/：这是编辑内容、要随代码一起发布（data/ 在部署包里被排除），跟 columns.json 同理。
// 只在期刊页展示一个小栏，不进榜单计分、不进星梦期刊、不占推荐位——它表达的是「我们喜欢」，不是「数据最高」。
const EDITOR_PICKS_FILE = path.join(__dirname, 'content', 'editor-picks.json');
let editorPicksCache = { at: 0, items: null };
function editorPicks() {
  // 2026-12-14 英文面：缓存只存「配置条目」不再存成品卡片——成品要按当前请求语言现出，
  // 否则中文请求先把缓存捂热，英文站会原样拿到中文标题的卡。
  let items = editorPicksCache.items;
  if (!items || Date.now() - editorPicksCache.at >= 5 * 60 * 1000) {
    try { items = (JSON.parse(fs.readFileSync(EDITOR_PICKS_FILE, 'utf8')).items || []).filter(p => p && p.workId); }
    catch { items = []; }
    editorPicksCache = { at: Date.now(), items };
  }
  const byId = new Map(works.map(w => [w.id, w]));
  const user = null;   // 公开接口，不带登录态；点赞/收藏等个人字段按游客口径
  return items
    .map(p => {
      const w = byId.get(String(p.workId));
      if (!w || !isVisible(w)) return null;   // 下架的手选件自动隐去，不用手改配置
      if (isEnNow() && !isEnWork(w)) return null;   // 2026-12-14 英文面只出英文作品
      return { ...publicWork(w, user), note: String(p.note || '').slice(0, 40) };
    })
    .filter(Boolean)
    .slice(0, 12);
}
app.get('/api/editor-picks', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ items: editorPicks() });
});

// 酒馆周报：本周酒馆里「已从想法变成作品」的交付清单，让需求—作品闭环可见。
// 判定：idea 有 workId（作者认领后回填）或状态写成 完成/上架/delivered/done；
// 时间窗口靠交付时间或认领时间或创建时间落在近 7 天——本地旧快照可能没有交付字段，
// 前端拿到空数组就不显示这一栏，不摆空壳。
function barWeeklyDelivered() {
  const since = Date.now() - 7 * 86400000;
  const byId = new Map(works.map(w => [w.id, w]));
  const doneRe = /完成|上架|已交付|delivered|done/i;
  const out = [];
  for (const idea of ideas) {
    if (!idea || !idea.title) continue;
    const done = !!(idea.workId && doneRe.test(String(idea.status || 'done')) || doneRe.test(String(idea.status || '')));
    if (!done) continue;
    const at = Date.parse(idea.deliveredAt || (idea.claimer && idea.claimer.at) || idea.createdAt || 0);
    if (!Number.isFinite(at) || at < since) continue;
    const w = idea.workId ? byId.get(String(idea.workId)) : null;
    if (w && !isVisible(w)) continue;
    out.push({
      idea: String(idea.title).slice(0, 60),
      workId: w ? w.id : '',
      title: w ? (w.titleName || w.title || '') : '',
      author: w ? String(displayNameOf(w.author) || w.author || '') : ''
    });
  }
  return out.slice(0, 8);
}

// 期刊架：右栏要的那一份——本期（进行中）+ 往期摘要（从新到旧）
app.get('/api/journals', (req, res) => {
  const type = req.query.type === 'month' ? 'month' : 'week';
  const limit = Math.min(JOURNAL_LIST_MAX, Math.max(1, parseInt(req.query.limit) || 6));
  res.set('Cache-Control', 'no-store');
  const firstStart = journalFirstStart(type);
  const live = journalLive(type);
  const scoreMs = JOURNAL_SCORE_DAYS * 86400000;
  const issues = [];
  for (let off = 1; off <= 260 && issues.length < limit; off++) {
    const span = journalSpanOf(type, off);
    if (!span) break;
    if (span.start.getTime() < firstStart.getTime()) break;
    if (span.end.getTime() > Date.now()) continue;
    // 出刊后 7 天内是「攒分中」：实时算不落档；攒满才交给 journalCut 定稿存档
    const closing = span.end.getTime() + scoreMs > Date.now();
    const issue = closing ? journalBuild(type, off) : journalCut(type, span);
    if (!issue.works) continue;   // 整期没有新作品上架：期刊架不摆空壳（期号照旧占位，翻期详情仍能打开）
    issues.push({
      no: issue.no, from: issue.from, to: issue.to, publishAt: issue.publishAt,
      phase: issue.phase || 'closed', status: issue.status, works: issue.works, count: issue.count,
      stats: journalStatsOut(issue), champion: issue.champion
    });
  }
  // 首期出刊日：第 1 期＝建站那一周 / 那个月，刊期结束的次日 0 点就是它上架的时间
  const firstSpan = journalSpanOf(type, Math.max(0, live.no - 1));
  res.json({
    type,
    birth: dateKey(new Date(siteBirthMs())),
    today: dateKey(),
    live: {
      no: live.no, from: live.from, to: live.to, publishAt: live.publishAt,
      phase: live.phase || 'live', finalAt: live.finalAt,
      status: live.status, daysLeft: live.daysLeft, progress: live.progress,
      works: live.works, count: live.count, stats: journalStatsOut(live),
      champion: live.champion, top: live.list.slice(0, 3).map(journalCard)
    },
    issues,
    // 本周酒馆交付（2026-12-07）：跟榜单并列的闭环展示，空数组则前端不显示。
    barDelivered: barWeeklyDelivered(),
    ready: issues.length > 0,
    firstPublishAt: dateKey(firstSpan.end)
  });
});

// 单期详情：期刊弹窗用，带完整前 20 名 + 前后期
app.get('/api/journal', (req, res) => {
  const type = req.query.type === 'month' ? 'month' : 'week';
  const no = parseInt(req.query.no) || 0;
  res.set('Cache-Control', 'no-store');
  const firstStart = journalFirstStart(type);
  for (let off = 0; off <= 260; off++) {
    const span = journalSpanOf(type, off);
    if (!span) break;
    if (span.start.getTime() < firstStart.getTime()) break;
    if (journalNo(type, span.start) !== no) continue;
    // 出刊（截稿）后 7 天内是「攒分中」：实时算；攒满 7 天才定稿
    const issue = span.end.getTime() + JOURNAL_SCORE_DAYS * 86400000 > Date.now()
      ? journalBuild(type, off) : journalCut(type, span);
    const newer = off > 0 ? journalSpanOf(type, off - 1) : null;
    const older = journalSpanOf(type, off + 1);
    res.json({
      ...issue,
      stats: journalStatsOut(issue),   // 已定稿期补算 detailPv，见函数注释（2026-12-17）
      // 前三名灯火奖励的价目随期次一起下发，前端别再抄一份数字
      prize: JOURNAL_PRIZE[type] || [],
      next: newer ? { no: issue.no + 1, from: dateKey(newer.start), to: dateKey(addDays(newer.end, -1)) } : null,
      prev: (older && older.start.getTime() >= firstStart.getTime())
        ? { no: Math.max(1, issue.no - 1), from: dateKey(older.start), to: dateKey(addDays(older.end, -1)) }
        : null
    });
    return;
  }
  res.status(404).json({ error: '没有这一期' });
});

// ---------- 星梦期刊邮件订阅（接口层） ----------
// 状态与发信全在 email-subscribe.js；这里只做入参校验、限流和渲染确认/退订页。
// 通道没配好（本地没 email.json）时接口照常走降级：确认链接打到控制台，devUrl 供本地直接点。
app.post('/api/journal-sub', async (req, res) => {
  if (!journalSub) return res.status(503).json({ error: '订阅功能暂不可用' });
  const email = journalSub.normalizeEmail((req.body && req.body.email) || '');
  if (!journalSub.emailOk(email)) return res.status(400).json({ error: '邮箱格式不正确' });
  if (!rateLimit('jsub:' + clientIp(req), 20, 3600000)) {
    return res.status(429).json({ error: '操作太频繁，请稍后再试' });
  }
  // 本地没配邮件通道时，确认链接要指向当前测试的 host；线上（发了版）一律走正式域名。
  // 用 journalSub.ready() 而不是 devEnv 判断：这才是「没真发信」的准确信号。
  const devOrigin = journalSub.ready() ? SITE_ORIGIN_DEFAULT
    : ((process.env.SITE_ORIGIN || process.env.SITE_URL)
      ? SITE_ORIGIN_DEFAULT
      : (req.protocol || 'http') + '://' + (req.get('host') || 'localhost:3000'));
  // 刊种（2026-12-04）：week / month / both，非法值在模块里落回 both
  const freq = journalSub.normFreq((req.body && req.body.freq) || 'both');
  const r = await journalSub.subscribe(email, clientIp(req), { origin: devOrigin, freq });
  if (!r.ok) return res.status(400).json({ error: r.error, code: r.code });
  // updated=已订阅用户改了刊种（没发信）；pending=待确认且没改刊种（没重复发信）；
  // already=刊种没变（没发信）。前端必须分开提示，别再一律说「确认邮件已发出」。
  res.json({
    ok: true, already: !!r.already, updated: !!r.updated, pending: !!r.pending,
    freq: r.freq || freq, mode: r.mode, devUrl: r.devUrl,
  });
});

// 前端查当前邮箱订阅状态（只读，不泄露名单：只回布尔值和当前刊种）
app.get('/api/journal-sub/status', (req, res) => {
  const email = journalSub ? journalSub.normalizeEmail(req.query.email || '') : '';
  const st = journalSub ? journalSub.status(email) : { subscribed: false, freq: '' };
  res.set('Cache-Control', 'no-store');
  res.json({ subscribed: !!st.subscribed, freq: st.freq || '' });
});

// 确认 / 退订落地页：独立 HTML 段 + 公共站头，不引 app.js（避免 SPA 抢路由）
function journalSubPage(title, heading, bodyHtml) {
  const html = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="robots" content="noindex,nofollow" /><title>${seo.esc(title)} · 造梦橱窗</title>
    <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
    <style>
      :root{--bg:#f7f7fb;--card:#fff;--text:#1f2330;--muted:#7a8095;--primary:#5b5bd6;--border:#e6e8f0}
      *{box-sizing:border-box}html{scrollbar-gutter:stable}
      body{margin:0;background:var(--bg);color:var(--text);font-family:"PingFang SC","Microsoft YaHei",-apple-system,sans-serif;line-height:1.7}
      .sub-wrap{max-width:560px;margin:0 auto;padding:70px 18px 90px}
      .sub-card{background:var(--card);border:1px solid var(--border);border-radius:18px;padding:34px 30px;text-align:center;box-shadow:0 12px 40px rgba(30,30,60,.05)}
      .sub-mark{font-size:30px;color:var(--primary);margin-bottom:8px}
      .sub-card h1{font-size:21px;font-weight:600;margin:0 0 12px}
      .sub-card p{font-size:14px;color:var(--muted);margin:0 0 22px}
      .sub-card a.go{display:inline-block;background:var(--primary);color:#fff;text-decoration:none;padding:10px 24px;border-radius:10px;font-size:14px}
      .sub-card form{display:inline-block}
      .sub-card button{background:var(--primary);color:#fff;border:0;border-radius:10px;padding:10px 26px;font-size:14px;cursor:pointer;font-family:inherit}
      .sub-card button.ghost{background:var(--soft,#f4f3ff);color:var(--primary)}
      /* 12-04 退订也分刊种：radio 列表，选中项高亮；:has 不支持时 radio 本身仍可用 */
      .sub-choices{display:flex;flex-direction:column;gap:8px;text-align:left;margin:0 0 18px}
      .sub-choice{display:flex;align-items:center;gap:8px;font-size:14px;color:var(--text);padding:9px 12px;border:1px solid var(--border);border-radius:10px;cursor:pointer}
      .sub-choice:has(input:checked){border-color:var(--primary);background:#f4f3ff}
      .sub-choice input{accent-color:var(--primary);margin:0}
      .sub-choice input:checked+span{color:var(--primary);font-weight:600}
      .sub-foot{text-align:center;font-size:12px;color:#9aa0b3;margin-top:22px}
      .sub-foot a{color:var(--primary);text-decoration:none}
      @media(max-width:600px){.sub-wrap{padding:48px 14px 70px}.sub-card{padding:28px 20px}}
    </style>
    <script src="/icons.js"></script></head><body>
    <!--SITE_HEADER-->
    <div class="sub-wrap"><div class="sub-card">
      <div class="sub-mark">✦</div><h1>${seo.esc(heading)}</h1>${bodyHtml}
    </div><p class="sub-foot"><a href="/journals">看看星梦期刊 ›</a></p></div>
    </body></html>`;
  return devEnv.injectInto(injectSiteShell(html, 'plain'));
}
app.get('/journal/sub/confirm', (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!journalSub) return sendHtml(res, journalSubPage('订阅确认', '订阅功能暂不可用',
    '<p>稍后再试，或直接到期刊页看看。</p>'), 503);
  const r = journalSub.confirm(String(req.query.token || ''));
  if (!r.ok) return sendHtml(res, journalSubPage('订阅确认', '没能确认订阅',
    `<p>${seo.esc(r.error)}</p><p><a class="go" href="/journals">回到星梦期刊</a></p>`));
  const label = journalSub.freqLabel(r.freq || 'both');
  return sendHtml(res, journalSubPage('订阅成功', '订阅成功，下一期见',
    `<p><b>${seo.esc(journalSub.maskEmail(r.email))}</b> 已订阅 <b>${seo.esc(label)}</b>。<br>出刊就送到邮箱，每封邮件都能按刊种退订。</p>
     <p><a class="go" href="/journals">去翻往期 ›</a></p>`));
});
app.get('/journal/sub/unsubscribe', (req, res) => {
  res.set('Cache-Control', 'no-store');
  const token = String(req.query.token || '');
  const rec = journalSub ? journalSub.previewUnsub(token) : null;
  if (!rec) return sendHtml(res, journalSubPage('退订', '链接无效',
    '<p>这个退订链接已失效。若想退订，请从最近一封期刊邮件里重新点退订。</p>'));
  // GET 只出确认页，不真退——邮件客户端的链接预读会把人悄悄退订掉
  // 2026-12-04：退订也按刊种选，跟订阅表单一一对应；只列出当前真的订着的刊种，免得选了没变化
  const cur = rec.freq || 'both';
  const choices = [];
  if (cur === 'both' || cur === 'week') choices.push(['week', '只退周刊（每周一）']);
  if (cur === 'both' || cur === 'month') choices.push(['month', '只退月刊（每月 1 日）']);
  choices.push(['both', cur === 'both' ? '周刊 + 月刊（全部退订）' : '剩下的刊种全部退订']);
  const radios = choices.map(([v, t]) =>
    `<label class="sub-choice"><input type="radio" name="freq" value="${v}" ${v === (cur === 'both' ? 'both' : cur) ? 'checked' : ''} /><span>${seo.esc(t)}</span></label>`
  ).join('');
  return sendHtml(res, journalSubPage('退订确认', '确认退订星梦期刊？',
    `<p><b>${seo.esc(rec.masked)}</b> 当前订阅：${seo.esc(journalSub.freqLabel(cur))}。想全退，还是只退其中一种？</p>
     <form method="post" action="/journal/sub/unsubscribe">
       <input type="hidden" name="token" value="${seo.esc(token)}" />
       <div class="sub-choices">${radios}</div>
       <button type="submit">确认退订</button>
       <a class="go" href="/journals" style="background:#f4f3ff;color:var(--primary);margin-left:8px">再想想</a>
     </form>`));
});
// 全站只挂了 express.json（urlencoded 仅给 alipay 回调），这里是唯一的表单 POST 落地页，
// 单独挂一份解析；否则 req.body 是 undefined，token 取不到，永远退订失败。
app.post('/journal/sub/unsubscribe', express.urlencoded({ extended: false, limit: '8kb' }), (req, res) => {
  if (!journalSub) return res.status(503).send('订阅功能暂不可用');
  const freq = journalSub.normFreq((req.body && req.body.freq) || 'both');
  const r = journalSub.unsubscribe(String((req.body && req.body.token) || ''), freq);
  if (!r.ok) return sendHtml(res, journalSubPage('退订', '没能退订', `<p>${seo.esc(r.error)}</p>`));
  if (r.noChange) return sendHtml(res, journalSubPage('退订', '不用改',
    `<p><b>${seo.esc(r.masked)}</b> 本来就没订 ${seo.esc(journalSub.freqLabel(freq))}，不用动。</p>
     <p><a class="go" href="/journals">回到星梦期刊 ›</a></p>`));
  const tail = r.freq
    ? `<p>还会收到：<b>${seo.esc(journalSub.freqLabel(r.freq))}</b>。想连这个也退，邮件里再点一次退订就行。</p>`
    : '<p>以后不会再收到星梦期刊邮件了。想回来的时候，榜单页右栏或期刊页再订一次就行。</p>';
  return sendHtml(res, journalSubPage('退订成功', '已退订',
    `<p><b>${seo.esc(r.masked)}</b> 已退订 ${seo.esc(journalSub.freqLabel(freq))}。</p>${tail}
     <p><a class="go" href="/journals">回到星梦期刊 ›</a></p>`));
});

// 出刊自动发信：每 10 分钟看一眼上周/上月是否已出刊，出刊就发一次，sent key 防重。
// 起发日闸：上线前那些历史期不补发，否则订一次就收一堆过期期刊。
const JOURNAL_SUB_START = process.env.JOURNAL_SUB_START || '2026-12-02';
// 12-15 站长反馈：期刊邮件半夜 0 点送达很奇怪，统一挪到早上 10 点后再发。
// 出刊日判断（dateKey/publishAt）走服务器本地时间，这里同用本地 getHours，两个时钟不打架；
// tick 每 10 分钟一次，10 点后第一次巡检自然补发，sent key 照旧防重复打扰。
const JOURNAL_SEND_HOUR = 10;
async function journalSubTick() {
  if (!journalSub || !journalSub.ready()) return;
  if (new Date().getHours() < JOURNAL_SEND_HOUR) return;
  for (const type of ['week', 'month']) {
    const span = journalSpanOf(type, 1);
    if (!span) continue;
    const issue = journalBuild(type, 1);   // 出刊瞬间的快照：名次攒分中，邮件里已经说明了
    if (!issue || !issue.no || !issue.publishAt) continue;
    if (issue.publishAt < JOURNAL_SUB_START) continue;
    if (issue.publishAt > dateKey()) continue;
    await journalSub.sendIssue(issue, type + ':' + issue.no, SITE_ORIGIN_DEFAULT);
  }
}
if (typeof setInterval === 'function') {
  setTimeout(() => { journalSubTick().catch(() => {}); }, 60 * 1000).unref?.();  // 启动 1 分钟后先跑一次
  const subTimer = setInterval(() => { journalSubTick().catch(() => {}); }, 10 * 60 * 1000);
  subTimer.unref?.();
}

// ---------- 星梦期刊 → 公众号文章（后台一键生成） ----------
// 只给已定稿（攒满 7 天、phase=closed）的期出稿；进行中和攒分中的期名次还会动，不写进对外文章。
// 版式在 wechat-article.js 里，接口这里只负责取存档期 + 补作品简介，别在路由里另拼一份 HTML。
function wechatClosedIssues(type) {
  const firstStart = journalFirstStart(type);
  const scoreMs = JOURNAL_SCORE_DAYS * 86400000;
  const out = [];
  for (let off = 1; off <= 260; off++) {
    const span = journalSpanOf(type, off);
    if (!span) break;
    if (span.start.getTime() < firstStart.getTime()) break;
    if (span.end.getTime() + scoreMs > Date.now()) continue;   // 还在攒分，不算定稿
    const issue = journalCut(type, span);
    if (!issue || (issue.phase !== 'closed' && issue.status !== 'closed')) continue;
    if (!issue.count) continue;   // 整期 0 分的空壳不摆进生成列表
    out.push({
      no: issue.no, from: issue.from, to: issue.to, publishAt: issue.publishAt,
      works: issue.works, count: issue.count, stats: issue.stats,
      champion: issue.champion, finalAt: issue.finalAt
    });
  }
  return out.sort((a, b) => b.no - a.no);
}

function wechatIssueByNo(type, no) {
  const firstStart = journalFirstStart(type);
  const scoreMs = JOURNAL_SCORE_DAYS * 86400000;
  for (let off = 0; off <= 260; off++) {
    const span = journalSpanOf(type, off);
    if (!span) break;
    if (span.start.getTime() < firstStart.getTime()) break;
    if (journalNo(type, span.start) !== no) continue;
    const issue = span.end.getTime() + scoreMs > Date.now() ? journalBuild(type, off) : journalCut(type, span);
    if (issue && (issue.phase === 'closed' || issue.status === 'closed')) return issue;
    return null;
  }
  return null;
}

function wechatMake(type, no, featured) {
  const issue = wechatIssueByNo(type, no);
  if (!issue) return null;
  const out = renderWechatArticle({ issue, works, featured, origin: SITE_ORIGIN_DEFAULT });
  return {
    type, no: issue.no, from: issue.from, to: issue.to, works: issue.works, count: issue.count,
    phase: issue.phase || 'closed', stats: issue.stats,
    ...out
  };
}

// 定稿期列表：后台下拉框用，不返回完整榜单，省得每次点开都把 20 条作品全拉一遍
app.get('/api/admin/wechat-articles/issues', requireAdmin, (req, res) => {
  const type = req.query.type === 'month' ? 'month' : 'week';
  res.set('Cache-Control', 'no-store');
  res.json({ type, issues: wechatClosedIssues(type) });
});

app.post('/api/admin/wechat-articles/generate', requireAdmin, (req, res) => {
  const type = req.body && req.body.type === 'month' ? 'month' : 'week';
  const no = parseInt(req.body && req.body.no) || 0;
  const featured = req.body && req.body.featured;
  const out = wechatMake(type, no, featured);
  if (!out) return res.status(404).json({ error: '这一期还没定稿，暂时不能生成文章' });
  res.json(out);
});

// 一次把某类期刊的所有定稿期都生成出来，按新期在前
app.post('/api/admin/wechat-articles/batch', requireAdmin, (req, res) => {
  const type = req.body && req.body.type === 'month' ? 'month' : 'week';
  const featured = req.body && req.body.featured;
  const articles = wechatClosedIssues(type).map(x => wechatMake(type, x.no, featured)).filter(Boolean);
  res.json({ type, articles });
});

// ========== 榜单 → 酒馆讨论帖（2026-12-08 站长定）==========
// 周榜/月榜取「已定稿」期刊名单（名次冻结不再变），日榜取每日之星归档的登台榜；
// 每件作品一句 AI 点评，复用 aiTakeTextOf（外部视角短评，跟作品卡片同一套口径）。
// 到点只「生成草稿」不直接发——站长在后台看过、点发布才进酒馆，避免 AI 胡说或刷屏。
// 发布身份 = 造梦店小二（官方署名标记，不建可登录账号）；改署名只动 RANKART_ASSISTANT 一处。
const RANKART_FILE = 'rank-articles.json';
const RANKART_ASSISTANT = '造梦店小二';
// 这批榜单文章统一挂的主题（12-08 站长定）：既是卡片角标，也会并进话题栏，
// 酒馆里点这个话题就能看到全部周/月/日榜文章。≤5 字（BAR_TOPIC_LEN_MAX 限制）。
const RANKART_TOPIC = '星梦榜单';
let rankArtData = readJSON(RANKART_FILE, { assistant: RANKART_ASSISTANT, drafts: [] });
if (!rankArtData || !Array.isArray(rankArtData.drafts)) rankArtData = { assistant: RANKART_ASSISTANT, drafts: [] };
function saveRankArt() { writeJSON(RANKART_FILE, rankArtData); }

// 定时发布（2026-12-08 站长定）：默认 10:30 = 11 点高峰前半小时，北京时间。
// 后台 datetime-local 给的是「墙上时间」，没有时区，按 Asia/Shanghai 解释后再存 UTC ISO；
// 至少晚 5 分钟、最多 30 天，避免误填成已经过去或远期到不了的时刻。
function raParseSchedule(input) {
  const s = String(input == null ? '' : input).trim();
  if (!s) return { error: '请选择发布时间' };
  let ms;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s)) ms = Date.parse(s + ':00+08:00');
  else ms = Date.parse(s);
  if (!Number.isFinite(ms)) return { error: '时间格式不对' };
  const now = Date.now();
  if (ms <= now + 5 * 60e3) return { error: '至少要比当前晚 5 分钟' };
  if (ms > now + 30 * 864e5) return { error: '最多只能排到 30 天内' };
  return { at: new Date(ms).toISOString() };
}

// 标题偏长（造梦橱窗标题动辄三十字），榜单帖里先截到逗号/双空格前，卡片放得下
function raShortTitle(s, max = 24) {
  let t = String(s || '').replace(/\s+/g, ' ').trim();
  const cut = t.search(/[，,]\s|\s{2}/);
  if (cut > 4) t = t.slice(0, cut);
  return t.length > max ? t.slice(0, max) + '…' : t;
}
// 作品短评兜底清理：单行、去前缀、限长（AI 失败时空串，前端就不显示）
function raCleanComment(s) {
  return String(s || '').replace(/[\r\n]+/g, ' ').replace(/^(点评|短评)\s*[:：]\s*/, '')
    .replace(/^["'“”「」]+|["'“”「」]+$/g, '').replace(/\s+/g, ' ').trim().slice(0, 80);
}

// 取某定稿期的上榜作品（周/月），topN 条。返回 null 表示这期还没定稿
function raIssueWorks(type, no, topN) {
  const issue = wechatIssueByNo(type, no);
  if (!issue || (issue.phase !== 'closed' && issue.status !== 'closed')) return null;
  const byId = new Map(works.map(w => [w.id, w]));
  const out = [];
  for (const e of (issue.list || []).slice(0, topN)) {
    const w = byId.get(e.id);
    if (!w || !isVisible(w)) continue;
    out.push({
      workId: e.id, rank: out.length + 1, score: e.score || 0,
      title: raShortTitle(w.titleName || w.title || e.title || ''),
      author: String(displayNameOf(w.author) || w.author || ''),
      prompt: String(w.prompt || '')
    });
  }
  return { issue, items: out };
}

// 日榜某月四个登台榜（冠军王/亚军王/季军王/总登台）各前 N。口径照抄 /stars 页：
// 冠军按 id 裸键累计、亚/季军按「id-名次」累计、总登台按进前三（含夺冠）合并。
function raDayBoards(month, topN) {
  const champTimes = {}, rankTimes = {}, podiumTimes = {}, meta = {};
  const byId = new Map(works.map(w => [w.id, w]));
  const days = Object.keys(rankSnapshots.days || {}).filter(d => d.slice(0, 7) === month).sort();
  for (const day of days) {
    const arc = rankSnapshots.days[day].daily;
    if (!arc || !arc.championId || !(arc.championScore > 0)) continue;
    const cw = byId.get(arc.championId);
    if (!cw || !isVisible(cw) || cw.crypto) continue;
    champTimes[arc.championId] = (champTimes[arc.championId] || 0) + 1;
    podiumTimes[arc.championId] = (podiumTimes[arc.championId] || 0) + 1;
    if (!meta[arc.championId]) meta[arc.championId] = {
      id: arc.championId, title: raShortTitle(cw.titleName || cw.title || ''),
      author: String(displayNameOf(cw.author) || cw.author || ''), prompt: String(cw.prompt || '')
    };
    for (const rn of dayStarRunnersOf(arc, day)) {
      podiumTimes[rn.id] = (podiumTimes[rn.id] || 0) + 1;
      rankTimes[rn.id + '-' + rn.rank] = (rankTimes[rn.id + '-' + rn.rank] || 0) + 1;
      if (!meta[rn.id]) {
        const rw = byId.get(rn.id);
        meta[rn.id] = { id: rn.id, title: raShortTitle(rw ? (rw.titleName || rw.title) : rn.title || ''),
          author: rw ? String(displayNameOf(rw.author) || rw.author || '') : '', prompt: rw ? String(rw.prompt || '') : '' };
      }
    }
  }
  const collect = (rank, map) => {
    const out = [];
    for (const key of Object.keys(map)) {
      let id = key;
      if (rank > 1) { if (!key.endsWith('-' + rank)) continue; id = key.slice(0, -(String(rank).length + 1)); }
      const c = map[key];
      if (!(c > 0) || !id) continue;
      const m = meta[id] || {};
      out.push({ workId: id, rank: out.length + 1, title: m.title || id, author: m.author || '', prompt: m.prompt || '', count: c });
    }
    out.sort((a, b) => b.count - a.count || a.title.localeCompare(b.title, 'zh-CN'));
    // 名次在排序后重赋：上面 push 时按 map 遍历序占位，排序后必须跟着次数重排，否则序号乱跳
    const top = out.slice(0, topN);
    top.forEach((x, i) => { x.rank = i + 1; });
    return top;
  };
  return [
    { label: '冠军王', note: '夺冠', list: collect(1, champTimes) },
    { label: '亚军王', note: '获亚军', list: collect(2, rankTimes) },
    { label: '季军王', note: '获季军', list: collect(3, rankTimes) },
    { label: '总登台', note: '进前三', list: collect(0, podiumTimes) }
  ];
}

// 给一组作品补 AI 点评（串行，glm-4-flash 有 QPS 限；失败留空不硬凑）。返回 true=至少配置并试过
async function raFillComments(items) {
  const byId = new Map(works.map(w => [w.id, w]));
  for (const it of items) {
    const w = byId.get(it.workId);
    it.comment = '';
    if (!w || !ZHIPU_API_KEY) continue;
    try { it.comment = raCleanComment(await aiTakeTextOf(w)); } catch (e) { it.comment = ''; }
  }
  return !!ZHIPU_API_KEY;
}

// 组装正文。酒馆帖上限 1000 字，逐段累加、超 940 就收尾（保证不超、不切断整句）
function raComposeText(kind, header, intro, sections, footer) {
  const parts = [header, '', intro, ''];
  let len = parts.join('\n').length;
  for (const sec of sections) {
    const block = [];
    if (sec.label) block.push('【' + sec.label + '】' + (sec.note ? ' · ' + sec.note : ''));
    for (const it of sec.list) {
      const unit = String(it.rank || '') + '.《' + it.title + '》' + (it.author ? ' @' + it.author : '')
        + (it.count != null ? ' · ' + it.count + ' 次' : ' · ' + it.score + ' 分');
      block.push(unit);
      if (it.comment) block.push('　' + it.comment);
    }
    const text = block.join('\n');
    if (len + text.length + 2 > 940) break;   // 宁可少摆一条，也不发被截断的半句
    parts.push(text); parts.push(''); len += text.length + 2;
  }
  parts.push(footer);
  return parts.join('\n').trim().slice(0, 998);
}

// 生成一篇草稿（不发布）。kind=week|month|day；no=期号(周/月) 或 YYYY-MM(日)
async function raGenerate(kind, no) {
  const kindOk = ['week', 'month', 'day'].includes(kind);
  if (!kindOk) return { error: '榜单类型不对' };
  let draft, header, intro, sections = [], footer, period, key, title;
  if (kind === 'day') {
    const ym = /^\d{4}-\d{2}$/.test(String(no)) ? String(no) : bjDay().slice(0, 7);
    const boards = raDayBoards(ym, 3);
    if (!boards.some(b => b.list.length)) return { error: thisMonthEmpty(ym) };
    for (const b of boards) { for (const it of b.list) it.comment = ''; }
    await raFillComments(boards.flatMap(b => b.list));
    period = ym.replace('-', ' 年 ') + ' 月';
    key = 'day:' + ym;
    title = '每日之星 · ' + period + '登台榜';
    header = '【' + title + '】';
    intro = '这个月谁登台最多？冠军王、亚军王、季军王、总登台各前 3，每件配一句点评——';
    sections = boards.map(b => ({ label: b.label, note: b.note, list: b.list }));
    footer = '下个月你看谁能上榜？来聊两句。';
    draft = { boards };
  } else {
    const topN = kind === 'week' ? 5 : 10;
    const got = raIssueWorks(kind, parseInt(no, 10) || 0, topN);
    if (!got) return { error: '这一期还没定稿，暂时不能生成' };
    if (!got.items.length) return { error: '这一期没有可上榜的作品' };
    await raFillComments(got.items);
    const iss = got.issue;
    period = '第 ' + iss.no + ' 期 · ' + iss.from + ' — ' + iss.to;
    key = kind + ':' + iss.no;
    title = (kind === 'week' ? '星梦周榜' : '星梦月榜') + '第 ' + iss.no + ' 期作品点评';
    header = '【' + title + '】';
    intro = period + '（已定稿），上榜作品各一句外部视角短评——';
    sections = [{ label: '', note: '', list: got.items }];
    footer = '这几件里你最看好谁？来聊两句。';
    draft = { items: got.items };
  }
  draft.text = raComposeText(kind, header, intro, sections, footer);
  Object.assign(draft, { id: 'ra' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    kind, key, period, title, status: 'draft', createdAt: new Date().toISOString() });
  const idx = rankArtData.drafts.findIndex(d => d.key === key);
  if (idx >= 0 && rankArtData.drafts[idx].status === 'published') {
    return { error: '这期已经发过了', draft: rankArtData.drafts[idx] };
  }
  // 已排定时的草稿别被重新生成悄悄顶掉（定时字段会丢），要重生成先取消定时
  if (idx >= 0 && rankArtData.drafts[idx].status === 'scheduled') {
    return { error: '这期已定时发布，先取消定时再生成', draft: rankArtData.drafts[idx] };
  }
  if (idx >= 0) draft.id = rankArtData.drafts[idx].id;
  else rankArtData.drafts.push(draft);
  if (idx >= 0) rankArtData.drafts[idx] = draft;
  saveRankArt();
  return { draft };
}
function thisMonthEmpty(ym) { return ym + ' 还没有每日之星的登台记录'; }

// 发布草稿 → 酒馆帖子（官方身份、免用户侧风控，但敏感词仍过一遍）
function raPublish(id) {
  const d = rankArtData.drafts.find(x => x.id === id);
  if (!d) return { error: '找不到这篇草稿' };
  if (d.status === 'published') return { error: '这篇已经发过了' };
  const text = String(d.text || '').trim();
  if (text.length < 2) return { error: '正文是空的' };
  if (text.length > BAR_POST_TEXT_MAX) return { error: '正文超过 ' + BAR_POST_TEXT_MAX + ' 字，先精简再发' };
  if (hitSensitive(text)) return { error: '正文命中敏感词，改一下再发' };
  const now = new Date().toISOString();
  const p = {
    id: 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    userId: '', author: RANKART_ASSISTANT, official: true,
    text, images: [], topic: RANKART_TOPIC, workId: '',
    likes: [], replies: [], hidden: false, createdAt: now, updatedAt: now,
    rankArticle: { kind: d.kind, key: d.key, period: d.period }
  };
  barPosts.unshift(p); saveBarPosts();
  // 到点自动发 / 站长点「立即发布」都走这里：发掉就清定时状态，避免巡检再发一遍
  d.status = 'published'; d.publishedAt = now; d.postId = p.id;
  delete d.scheduledAt; delete d.scheduleError; saveRankArt();
  return { postId: p.id, draft: d };
}

// 到点补齐草稿：所有已定稿期（周/月）+ 从 11 月起的日榜月份。只补没有草稿的，不重复生成。
async function raTopUpAll() {
  const made = [], skipped = [];
  const want = [];
  for (const type of ['week', 'month']) {
    for (const x of wechatClosedIssues(type)) want.push({ kind: type, no: x.no, key: type + ':' + x.no });
  }
  const nowMonth = bjDay().slice(0, 7);
  for (let m = '2026-11'; m <= nowMonth; m = (() => {
    const [y, mm] = m.split('-').map(Number);
    const d = new Date(y, mm, 1); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
  })()) want.push({ kind: 'day', no: m, key: 'day:' + m });
  for (const w of want) {
    if (rankArtData.drafts.some(d => d.key === w.key)) { skipped.push(w.key); continue; }
    try {
      const r = await raGenerate(w.kind, w.no);
      if (r.draft) made.push(w.key); else skipped.push(w.key + '(' + (r.error || '跳过') + ')');
    } catch (e) { skipped.push(w.key + '(' + e.message + ')'); }
  }
  return { made, skipped };
}

// ---- 后台接口（站长专属：官方发帖只能站长动）----
app.get('/api/admin/rank-articles', requireOwner, (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ assistant: RANKART_ASSISTANT, drafts: rankArtData.drafts, keys: {
    week: wechatClosedIssues('week').map(x => ({ no: x.no, from: x.from, to: x.to, count: x.count })),
    month: wechatClosedIssues('month').map(x => ({ no: x.no, from: x.from, to: x.to, count: x.count }))
  } });
});
app.post('/api/admin/rank-articles/generate', requireOwner, async (req, res) => {
  const b = req.body || {};
  const r = await raGenerate(String(b.kind || ''), b.no);
  if (r.error && !r.draft) return res.status(400).json({ error: r.error });
  res.json(r);
});
app.post('/api/admin/rank-articles/topup', requireOwner, async (req, res) => {
  res.json(await raTopUpAll());
});
app.put('/api/admin/rank-articles/:id', requireOwner, (req, res) => {
  const d = rankArtData.drafts.find(x => x.id === req.params.id);
  if (!d) return res.status(404).json({ error: '找不到草稿' });
  if (d.status === 'published') return res.status(400).json({ error: '已发布的不能改，改了要重新生成一篇' });
  const b = req.body || {};
  if (typeof b.text === 'string') d.text = b.text.replace(/\s+$/, '').slice(0, BAR_POST_TEXT_MAX);
  if (typeof b.title === 'string' && b.title.trim()) d.title = b.title.trim().slice(0, 60);
  saveRankArt();
  res.json({ draft: d });
});
app.post('/api/admin/rank-articles/:id/publish', requireOwner, (req, res) => {
  const r = raPublish(req.params.id);
  if (r.error) return res.status(400).json({ error: r.error });
  res.json(r);
});
// 定时 / 改期 / 取消：一条接口搞定，at 空串就是取消回到草稿态。
// 已发布的不能再改时间（要改只能去酒馆删帖后重新生成一篇）。
app.post('/api/admin/rank-articles/:id/schedule', requireOwner, (req, res) => {
  const d = rankArtData.drafts.find(x => x.id === req.params.id);
  if (!d) return res.status(404).json({ error: '找不到草稿' });
  if (d.status === 'published') return res.status(400).json({ error: '已发布的不能改时间' });
  const b = req.body || {};
  if (b.cancel === true || b.at === '') {
    delete d.scheduledAt; delete d.scheduleError;
    if (d.status === 'scheduled') d.status = 'draft';
    saveRankArt();
    return res.json({ draft: d });
  }
  const p = raParseSchedule(b.at);
  if (p.error) return res.status(400).json({ error: p.error });
  d.scheduledAt = p.at; d.status = 'scheduled'; delete d.scheduleError;
  saveRankArt();
  res.json({ draft: d });
});
app.delete('/api/admin/rank-articles/:id', requireOwner, (req, res) => {
  const idx = rankArtData.drafts.findIndex(x => x.id === req.params.id);
  if (idx < 0) return res.status(404).json({ error: '找不到草稿' });
  if (rankArtData.drafts[idx].status === 'published') return res.status(400).json({ error: '已发布的删不掉（帖子还在酒馆里）' });
  rankArtData.drafts.splice(idx, 1); saveRankArt();
  res.json({ ok: true });
});

// 每天到点自动补草稿（不发布）：跟定时发布作品同一个巡检节奏，只在没跑过的那天跑
let raLastAutoDay = '';
setInterval(() => {
  if (!ZHIPU_API_KEY) return;
  const now = new Date();
  const bj = bjDay(now);
  const hour = Number(String(now.toLocaleString('en-US', { timeZone: 'Asia/Shanghai', hour: '2-digit', hour12: false })).slice(0, 2));
  if (hour < 4 || raLastAutoDay === bj) return;   // 每天 4 点后补一次，避免半夜打扰
  raLastAutoDay = bj;
  raTopUpAll().then(r => { if (r.made.length) console.log('[rank-article] 自动补草稿 ' + r.made.join(', ')); })
    .catch(e => console.warn('[rank-article] 自动补草稿失败：' + e.message));
}, 10 * 60e3).unref();

// 定时到点发榜文章：30 秒巡检一次，只认 status=scheduled 且时间已到的草稿。
// 失败（正文被改空 / 敏感词等）就退回草稿并留原因，不无限重试刷屏，站长改完再排一次。
setInterval(() => {
  const now = Date.now();
  for (const d of rankArtData.drafts) {
    if (d.status !== 'scheduled' || !d.scheduledAt) continue;
    const t = Date.parse(d.scheduledAt);
    if (!Number.isFinite(t) || t > now) continue;
    try {
      const r = raPublish(d.id);
      if (r.error) {
        d.status = 'draft'; delete d.scheduledAt; d.scheduleError = r.error;
        saveRankArt();
        console.warn('[rank-article] 定时发布失败「' + d.title + '」：' + r.error);
      } else console.log('[rank-article] 定时发布「' + d.title + '」→ ' + r.postId);
    } catch (e) {
      console.warn('[rank-article] 定时发布异常「' + d.title + '」：' + e.message);
    }
  }
}, 30e3).unref();

// 访客的口径三端统一（登录按账号 / 小程序按设备 / 网页·H5·App 按本机标识），
// 所以网页端和 App 里的访问现在跟小程序一样，都能被公平地算进来。
function viewScore(w) {
  if (!VIEW_SCORE_PER_UV) return 0;
  const m = workPvUv(w.id, 36500);
  // 2026-12-17 总榜访客也套 40 人封顶（超 40 按 0.4 折算），与日榜/飙升榜同一把尺
  return viewPartOf(viewUvEff(m.uv || 0), m.revisitCap || 0);
}
// 评论分：只数登录用户发的评论；作者自己在自己作品下的评论不计（自评刷分）
function commentScore(w) {
  const total = (commentStats().scoreable[w.id]) || 0;
  if (!total || !w.userId) return total;
  let self = 0;
  for (const c of comments) {
    if (c.workId === w.id && !c.anon && c.userId === w.userId) self++;
  }
  return Math.max(0, total - self);
}
// 综合分（2026-12-17 站长定新权重）= 获赞×2 + 收藏×3 + 评论×3 + 访客人数×1（超 40 人按 0.4 折算）+ 跳转人数×0.1 + 回访加分（回访次数×0.01，每人最多 10 次 → 同一人最多 +0.1）。
// 规则同时在榜单页图例里对用户写明；改这里必须同步改前端公式文案。
// 四项互动都是「登录账号一人一票」：账号维度换端不变，这是榜单能被用户信的前提；
// 访问那一项也是「一人一票」（设备/账号维度），同一个人多刷几次不会多拿分。
// 评论权重 3 分（2026-11-08 由 1 上调）：想让「引发讨论」在排名里真有分量，1 分连一次点赞都比不上，
// 而评论的成本远高于点赞。只数登录用户的评论、作者自评不计（见 commentScore），刷不上去。
// 灯火人数×10 一项 2026-12-04 起移除（送灯火入口当天全站下线，真实外部打赏只剩 13 笔，
// 继续算分会让页面公式和实际分数对不上）；tipTippersOf 保留，打赏数据与旧接口字段不动，随时可回滚。
function score(w) {
  const clicks = outClickTotals()[w.id] || 0;
  return Math.round(((w.likes || 0) * 2 + (w.favs || 0) * 3 + commentScore(w) * 3
    + viewScore(w) + clicks * 0.1) * 10) / 10;
}

// 新作7日/30日榜的「日均分」（2026-12-12）：两个榜的池子里都是「上架天数不等」的作品，比累计分
// 等于比谁上架早。改成 综合分 ÷ 在站天数 后，比的是「平均每天涨多少」，名次才对得上作品强弱。
// 分母下限不同：7 日榜 3 天（防止上架几小时来 2 个人就被放大成第一）、
// 30 日榜 7 天（不足一周的早期曝光归新作7日榜，否则两个榜前三会被同一批刚上架的作品占满）。
// 榜单接口和「近30日榜 Top 50」勋章都走这里，口径只能有一份。
function dailyScoreOf(w, capDays, floorDays) {
  const t = new Date(w.createdAt).getTime();
  const age = t ? (Date.now() - t) / 86400000 : capDays;
  // 2026-12-12 补产品主页点击（当时 ×6；2026-12-17 统一为「跳转人数×0.1」并并入 score()）：
  // 新作没有历史积累，点赞收藏稀薄，点击是可用信号。
  // 分子只用 score(w)，它自己已含「跳转人数×0.1」，这里不再另加，避免重复计分。
  // 2026-12-17 起 score(w) 自己已含「跳转人数×0.1」，这里不再另加，避免重复计分
  const base = score(w);
  return base / Math.min(capDays, Math.max(floorDays, age));
}
const weekDailyOf = w => dailyScoreOf(w, 7, 3);
const monthDailyOf = w => dailyScoreOf(w, 30, 7);
// 总榜的「日均」（2026-12-12 站长定）：只做展示，不参与排序。
// 为什么分子不像上面那样加产品主页点击：总榜行的分数就是 score(w)（历史累计，不含点击），
// 日均若掺进点击，会出现「日均 × 天数 ≠ 行上的累计分」，作者一眼就觉得算错了。
// 分母下限 7 天：上架两三天的作品按真实天数除会把 1 个赞放大成榜首，7 天与近30日榜同一档。
function allAvgOf(w) {
  const t = new Date(w.createdAt).getTime();
  const age = t ? (Date.now() - t) / 86400000 : 30;
  return score(w) / Math.max(7, age);
}

// 新作加成（2026-11-16）：总榜按综合排序时，给上架 14 天内的作品乘一个 >1 的排序系数——
// 首 7 天 ×1.3、8–14 天 ×1.15，之后恢复 1。只影响排序，不改变任何计数与展示分数：
// 榜行上的综合分还是真实的 score(w)，加成只在排序比较时生效，防止「数字注水」。
// 用乘法不用固定加分：空作品加完还是排不上去，只有真实互动被放大，才对认真攒口碑的作品公平。
// 周榜/月榜不需要它——那两榜本身就是同期作品同场竞技；高光榜/本周热榜口径独立，也不掺。
function newBoostFactor(w) {
  const t = new Date(w.createdAt).getTime();
  if (!t || isNaN(t)) return 1;
  const age = (Date.now() - t) / 86400000;   // 上架至今的天数（小数，满 24h 记 1 与 workAgeText 同口径起点）
  if (age <= 7) return 1.3;
  if (age <= 14) return 1.15;
  return 1;
}

// 更新加成（2026-11-22）：老作品认真改了一版，也该在总榜里喘口气。
// 只认作者写下的更新说明（updateLog），不认后台批量改字段的 updatedAt——
// 否则站长批量清数据就能把一堆老作品顶上来。7 天内 ×1.12，之后恢复 1；
// 和 newBoostFactor 一样只改排序比较，榜行上的综合分仍是真实 score(w)。
function updateBoostFactor(w) {
  const last = Array.isArray(w.updateLog) && w.updateLog.length ? w.updateLog[0] : null;
  const t = last ? new Date(last.at).getTime() : 0;
  if (!t || isNaN(t)) return 1;
  const age = (Date.now() - t) / 86400000;
  return age >= 0 && age <= 7 ? 1.12 : 1;
}

// 作者主页（创作者档案页）
// 2026-11-12 扩展：除了作品列表，把「这位创作者值不值得关注」的信号一次算全——
// 勋章（挂 userId，L1/L2 自动结算、L3 站长授予）、入驻时间（首件作品）、
// 访客/灯火/评论合计、常写分类、GitHub 头像。都是站内已有的真实数据，不造新概念。
// ---------- 关注创作者（2026-11-15） ----------
// 三个入口共用：作者页 / 作品详情作者行 / 个人中心「我关注的」。
// 地址解析一律走 userByRef（账号 id → 个性地址 → 账号名），所以作者改了个性地址，
// 别人手里那条旧链接上那颗按钮照样认得人。
app.post('/api/authors/:ref/follow', (req, res) => {
  const me = requireUser(req, res);
  if (!me) return;
  const target = userByRef(req.params.ref);
  if (!target) return res.status(404).json({ error: '这位创作者还没入驻' });
  if (target.id === me.id) return res.status(400).json({ error: '不能关注自己' });
  if (!rateLimit('follow:' + me.id, FOLLOW_RATE_PER_HOUR, 3600000))
    return res.status(429).json({ error: '关注 / 取关太频繁了，歇一会儿再试' });
  const already = isFollowing(me.id, target.id);
  if (!already) {
    if (followingIds(me.id).length >= FOLLOW_MAX_PER_USER)
      return res.status(400).json({ error: `最多关注 ${FOLLOW_MAX_PER_USER} 位创作者，先取关几个吧` });
    addFollow(me.id, target.id);
    queueFollowerNotice(target.id, me.id);   // 作者那边收到「有人关注了你」（同人 24h 合并一条）
  }
  res.json({ ok: true, following: true, changed: !already, followers: followerCount(target.id) });
});
app.delete('/api/authors/:ref/follow', (req, res) => {
  const me = requireUser(req, res);
  if (!me) return;
  const target = userByRef(req.params.ref);
  if (!target) return res.status(404).json({ error: '这位创作者还没入驻' });
  if (!rateLimit('unfollow:' + me.id, FOLLOW_RATE_PER_HOUR, 3600000))
    return res.status(429).json({ error: '关注 / 取关太频繁了，歇一会儿再试' });
  const changed = removeFollow(me.id, target.id);
  res.json({ ok: true, following: false, changed, followers: followerCount(target.id) });
});
// 我关注的创作者：按「最近更新」排（有新作的自然浮上来），一行给前端足够画卡片的信息。
// 不做「未读小红点」：那需要给每个人存一份「看到哪了」的水位，为一个小圆点多一份状态不划算；
// 「有新作」这件事交给站内信（见 notifyFollowersNewWork）。
app.get('/api/me/following', (req, res) => {
  const me = requireUser(req, res);
  if (!me) return;
  const rows = followingIds(me.id).map(id => {
    const u = users.find(x => x.id === id);
    if (!u) return null;                                  // 已注销的账号（清边漏网时兜一下）
    const list = byNewest(worksOfAuthorName(u.username).filter(w => isVisible(w) && !listExcluded(w.id) && w.anonymous !== true));
    const times = list.map(w => w.createdAt && Date.parse(w.createdAt)).filter(Boolean);
    return {
      id: u.id,
      name: u.username,
      displayName: displayNameOf(u.username),
      path: authorPathOf(u),
      avatar: avatarUrlOf(u),
      followers: followerCount(u.id),
      works: list.length,
      latest: list[0] ? { id: list[0].id, title: list[0].title, createdAt: list[0].createdAt } : null,
      since: times.length ? Math.min(...times) : null
    };
  }).filter(Boolean)
    .sort((a, b) => (Date.parse((b.latest && b.latest.createdAt) || 0) || 0) -
                    (Date.parse((a.latest && a.latest.createdAt) || 0) || 0));
  res.json({ items: rows, total: rows.length, max: FOLLOW_MAX_PER_USER });
});

