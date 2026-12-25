// ================= 打赏（灯火转移，零和） =================
// 设计原则：打赏只做「灯火从 A 账户转到 B 账户」，平台不凭空产生灯火，
// 所以互刷在总量上没有收益 —— 这是防洗分的第一道闸。
// 其余闸门（全部落 IP 维度，IP 只存哈希）：
//   ① 必须登录；② 不能打赏自己的作品；
//   ③ 固定档位（1/2/5/10），没有自定义金额，杜绝奇怪的数值试探；
//   ④ 单人每天转出总额上限（防手滑 + 防小号集中转移）；
//   ⑤ 同一设备（IP）每天转出总额上限（一台机器上的一窝小号，一天能转走的灯火有限）；
//   ⑥ 同一设备对同一作者：每天笔数上限（5 笔，2026-11-14 起按作者算，不是整个网络 1 笔）+ 每天盏数上限（50 盏）；
//      同一作品另有终身上限（防长期小号养号灌分）；
//   ⑦ 请求级限流（每人每小时最多 10 次）。
const TIP_AMOUNTS = [1, 2, 5, 10];       // 固定档位
const TIP_DAILY_OUT = 60;                // 每人每天最多转出 60 盏（2026-11-14 站长要求从 30 放宽到 60，
                                         // 否则「同一设备对同一作者 50 盏」还没送到就先被个人总额截住）
const TIP_DAILY_OUT_OWNER = 100;         // 站长单独放宽：每天最多转出 100 盏（2026-11-13 站长要求）
const TIP_IP_DAILY_TOTAL = 60;           // 同一 IP 每天最多转出 60 盏（2026-11-14 从 30 放宽：要与
                                         // 个人转出上限 60 对齐，否则一台设备上的一个人连自己的额度都用不完；
                                         // 一窝小号在这个 IP 上一天合计也只有 60 盏）
const TIP_IP_PER_TARGET_COUNT = 5;       // 同一 IP 每天对「同一位作者」最多送 5 笔（2026-11-14 站长定：
                                         // 从「整个网络 1 笔」先改成「每位创作者 1 笔」，再放到 5 笔 ——
                                         // 5 笔 × 最高档 10 盏 = 50 盏，正好等于同一设备对同一作者的盏数上限。
                                         // 同一作者的多件作品 + 作者主页直送合计一本账；匿名作品没有作者，
                                         // 按「作品」算。看广告代送不算，站长豁免）
const TIP_IP_PER_AUTHOR_DAY = 50;        // 同一 IP 对同一作者每天最多 50 盏（2026-11-14 站长要求，20 → 50）
const TIP_IP_PER_WORK_TOTAL = 30;        // 同一 IP 对同一作品终身最多 30 盏（2026-11-06 从「按作者」改成「按作品」：
const TIP_PER_AUTHOR_DAY = 50;           // 每人（按账号）每天给同一位作者最多 50 盏（2026-11-14 与设备维度对齐，
                                         // 20 → 50；不抬这道闸的话账号层会先卡在 20 盏，设备层的 50 用不上）
const TIPS_RECENT_SHOW = 15;             // 详情页展示最近打赏人数

// 匿名期间收到的灯火，在作品绑定作者时一次性结算给作者
// （认领通过 / 后台指定归属都会走这里；已结算的记录打标记，反复解绑再认领不会重复发）
function settleAnonymousTips(w, uid) {
  if (!w || !uid) return 0;
  let total = 0;
  for (const t of tips) {
    if (t.workId !== w.id) continue;
    if (!t.onWorkOnly) continue;              // 当初已直接转给作者的记录不动
    if (t.settledToUserId) continue;          // 已结算过
    if (t.fromUserId && t.fromUserId === uid) continue; // 自己送过自己的，不重复入账
    t.settledToUserId = uid;
    t.settledAt = Date.now();
    total += t.amount || 0;
  }
  if (!total) return 0;
  saveTips();
  const balance = addPoints(uid, total, 'tip_in_claim', w.id);
  addNotice(uid, {
    kind: 'points',
    title: `「${w.title}」的 ${total} 盏灯火已归到你名下`,
    text: `这件作品在作者匿名期间收到 ${total} 盏灯火，现在归属已确认，一次性转到你的灯火余额（当前 ${balance} 盏）。之后新收到的灯火会直接进你的账户。`,
    points: balance,
    delta: total,
    workId: w.id
  });
  return total;
}

// 作品打赏聚合：{ total, count }（tips 量级很小，直接扫数组即可）
function tipAggOf(workId) {
  let total = 0, count = 0;
  for (const t of tips) {
    if (t.workId !== workId) continue;
    total += t.amount || 0;
    count++;
  }
  return { total, count };
}
// 打赏人数：累计有多少个不同用户送过灯火（打赏必须登录，fromUserId 都在；
// 同一人多笔只算 1 人）。账号注销后 fromUserId 保留，仍算 1 个人。
function tipTippersOf(workId) {
  const seen = new Set();
  for (const t of tips) {
    if (t.workId !== workId) continue;
    if (t.fromUserId) seen.add(t.fromUserId);
  }
  return seen.size;
}
// 同一天判断（打赏限额按自然日）
function tipSameDay(ts) { return dateKey(new Date(ts)) === dateKey(); }

// 打赏汇总（详情弹窗展开打赏面板时用）：总额 + 最近打赏名单。
// 登录状态下顺带带上「看广告送灯」的当日额度（小程序端好显示按钮还剩几次）
app.get('/api/works/:id/tips', (req, res) => {
  const w = works.find(x => x.id === req.params.id);
  if (!w) return res.status(404).json({ error: '作品不存在' });
  const recent = tips.filter(t => t.workId === w.id)
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, TIPS_RECENT_SHOW)
    // 打赏人名暂时不对公开：统一显示「一位访客」（2026-11-07 站长要求，恢复时改回 t.fromDisplay || '已注销用户'）
    .map(t => ({ name: '一位访客', amount: t.amount, at: t.createdAt }));
  const agg = tipAggOf(w.id);
  const viewer = currentUser(req);
  const out = { total: agg.total, count: agg.count, recent };
  if (viewer) out.adTip = tipAdView(shareRecOf(viewer.id), w.id);
  res.json(out);
});

// 打赏：登录用户对别人的作品转灯火
app.post('/api/works/:id/tip', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  // 2026-12-25 幂等回放：同一次打赏的 reqId 10 分钟内再来（双击 / 超时重试）只回放上次结果，不重复扣灯火
  const reqId = req.body && req.body.reqId;
  const replay = idemReplay('tipw:' + user.id, reqId);
  if (replay) return res.json({ ...replay, deduped: true });
  if (!rateLimit('tip:' + user.id, 10, 3600e3)) {
    return res.status(429).json({ error: '打赏太频繁了，一小时后再试' });
  }
  if (!rateLimit('tipip:' + clientIp(req), 30, 3600e3)) {
    return res.status(429).json({ error: '当前网络打赏太频繁，稍后再试' });
  }
  const w = works.find(x => x.id === req.params.id);
  if (!w) return res.status(404).json({ error: '作品不存在' });
  if (w.userId && w.userId === user.id) {
    return res.status(400).json({ error: '不能打赏自己的作品' });
  }
  // 作者绑定了账号 → 灯火转给作者；匿名/游客投稿（没有 userId）→ 照样能送，
  // 但灯火只记在这件作品上（计入灯火总数与热度），不转给任何人，等于「为作品点灯」。
  const toUser = w.userId ? users.find(u => u.id === w.userId) : null;
  if (w.userId && !toUser) return res.status(400).json({ error: '作者账号不存在，暂时收不了打赏' });

  const amount = Math.floor(Number(req.body && req.body.amount));
  if (!TIP_AMOUNTS.includes(amount)) {
    return res.status(400).json({ error: '打赏金额只能是 ' + TIP_AMOUNTS.join(' / ') + ' 盏' });
  }

  // 余额（灯火账本统一在 share.json）
  const rec = shareRecOf(user.id);
  const balance = rec.points || 0;
  if (balance < amount) {
    return res.status(400).json({ error: `灯火不够：还差 ${amount - balance} 盏（签到、分享、上传作品都能攒）` });
  }

  // 防洗分闸门：全部按 IP 哈希维度统计
  // 有作者时按「作者」限量（每天），匿名作品按「作品」限量（否则同一件匿名作品可被无限刷）；
  // 终身闸按「作品」算（2026-11-06 起），同一件作品不被一台设备无限输血，但不影响给同位作者的新作表心意。
  // 广告代送（via='ad'）完全不走这套闸：它有自己的额度（3 次/天、每作品每人 1 次/天、25s 间隔），
  // 且每次都对应一次真实广告曝光（平台有收入）——算进来会把自费额度一次吃满（旧版按作者终身闸的隐性 bug）
  const ipk = ipKeyOf(req);
  const day = dateKey();
  let myOutToday = 0, ipOutToday = 0, ipToAuthorToday = 0, ipToWorkTotal = 0, acctToAuthorToday = 0, ipToTargetCountToday = 0;
  for (const t of tips) {
    if (t.via === 'ad') continue;
    if (t.fromUserId === user.id && tipSameDay(t.createdAt)) myOutToday += t.amount;
    if (t.ipk === ipk && tipSameDay(t.createdAt)) ipOutToday += t.amount;
    const sameTarget = toUser ? (t.toUserId === toUser.id) : (!t.toUserId && t.workId === w.id);
    if (t.ipk === ipk && sameTarget && tipSameDay(t.createdAt)) { ipToAuthorToday += t.amount; ipToTargetCountToday++; }
    if (t.ipk === ipk && t.workId === w.id) ipToWorkTotal += t.amount;
    // 按账号（不只按设备）对同一位作者限日：2026-11-14 起 50 盏/天，作者页直送灯火也走同一本账
    if (t.fromUserId === user.id && toUser && t.toUserId === toUser.id && tipSameDay(t.createdAt)) acctToAuthorToday += t.amount;
  }
  const targetLabel = toUser ? '这位作者' : '这件作品';
  const altHint = toUser ? '换个作者可以接着送' : '换件作品可以接着送';
  // 站长（2026-11-13）：每天最多送 100 盏；设备/单作者等防小号闸对站长不生效（他自己一台机器就送得满 100）
  if (isSiteOwner(user)) {
    if (myOutToday + amount > TIP_DAILY_OUT_OWNER) {
      return res.status(400).json({ error: `今天已经送出去 ${myOutToday} 盏，站长每天最多送 ${TIP_DAILY_OUT_OWNER} 盏，明天再来` });
    }
  } else if (myOutToday + amount > TIP_DAILY_OUT) {
    return res.status(400).json({ error: `今天已经打赏出去 ${myOutToday} 盏，每人每天最多转出 ${TIP_DAILY_OUT} 盏，明天再来` });
  } else if (ipOutToday + amount > TIP_IP_DAILY_TOTAL) {
    return res.status(400).json({ error: `当前设备今天转出的灯火到上限了（${TIP_IP_DAILY_TOTAL} 盏/天），明天再来` });
  } else if (ipToTargetCountToday >= TIP_IP_PER_TARGET_COUNT) {
    return res.status(400).json({ error: `同一网络每天只能给${targetLabel}送 ${TIP_IP_PER_TARGET_COUNT} 笔灯火（今天已经送过了），明天再来；${altHint}` });
  } else if (acctToAuthorToday + amount > TIP_PER_AUTHOR_DAY) {
    return res.status(400).json({ error: `今天已经给${targetLabel}送了 ${acctToAuthorToday} 盏，每人每天给同一位作者最多 ${TIP_PER_AUTHOR_DAY} 盏，明天再来` });
  } else if (ipToAuthorToday + amount > TIP_IP_PER_AUTHOR_DAY) {
    return res.status(400).json({ error: `当前设备今天给${targetLabel}打赏的灯火到上限了（${TIP_IP_PER_AUTHOR_DAY} 盏/天）` });
  } else if (ipToWorkTotal + amount > TIP_IP_PER_WORK_TOTAL) {
    return res.status(400).json({ error: `当前设备给这件作品的打赏总量到上限了（${TIP_IP_PER_WORK_TOTAL} 盏），心意收到了；作者的新作品可以重新送` });
  }

  // 零和转移：打赏者扣分；有作者就转给作者，匿名作品则「燃尽」——只记在作品上
  const balanceAfter = addPoints(user.id, -amount, 'tip_out', w.id);
  let toBalance = null;
  if (toUser) toBalance = addPoints(toUser.id, amount, 'tip_in', w.id);
  const tip = {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    workId: w.id,
    fromUserId: user.id,
    fromDisplay: displayNameOf(user.username),
    toUserId: toUser ? toUser.id : null,
    onWorkOnly: !toUser,          // 匿名/未认领作品：灯火记在作品上，不进任何个人账户
    amount,
    ipk,
    createdAt: Date.now()
  };
  tips.push(tip);
  saveTips();

  // 作者收站内消息（带变动后余额）；匿名作品没有接收人，不发通知
  if (toUser) {
    addNotice(toUser.id, {
      kind: 'points',
      title: `收到打赏 +${amount} 盏灯火`,
      text: `${tip.fromDisplay} 打赏了你的作品「${w.title}」 ${amount} 盏灯火，当前余额 ${toBalance} 盏。灯火可以拿去「推荐」换推荐位。`,
      points: toBalance,
      delta: amount
    });
  }

  const agg = tipAggOf(w.id);
  const out = {
    ok: true,
    amount,
    points: balanceAfter,
    anonymousWork: !toUser,
    tipsTotal: agg.total,
    tipsCount: agg.count
  };
  idemRemember('tipw:' + user.id, reqId, out);
  res.json(out);
});

// 作者页直送灯火（2026-11-13）：不经过具体作品，灯火全额转到作者账上。
// 入口在 /u/ 作者主页（绑定了账号的作者才显示）；限额与作品打赏同一套闸，
// 另加「每人每天给同一位作者最多 TIP_PER_AUTHOR_DAY 盏」的账号级闸（作品打赏也算进同一天的同一位作者）。
app.post('/api/authors/:ref/tip', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  // 2026-12-25 幂等回放：同一次送灯火的 reqId 10 分钟内再来只回放上次结果，不重复扣灯火
  const reqId = req.body && req.body.reqId;
  const replay = idemReplay('tipa:' + user.id, reqId);
  if (replay) return res.json({ ...replay, deduped: true });
  if (!rateLimit('tip:' + user.id, 10, 3600e3)) {
    return res.status(429).json({ error: '送灯火太频繁了，一小时后再试' });
  }
  if (!rateLimit('tipip:' + clientIp(req), 30, 3600e3)) {
    return res.status(429).json({ error: '当前网络送灯火太频繁，稍后再试' });
  }
  // 参数兼容两套：新链接传账号 id，老链接传账号名（与 /api/authors/:name 同口径）
  const toUser = userByRef(req.params.ref);
  if (!toUser) return res.status(404).json({ error: '作者不存在' });
  if (toUser.id === user.id) return res.status(400).json({ error: '不能给自己送灯火' });

  const amount = Math.floor(Number(req.body && req.body.amount));
  if (!TIP_AMOUNTS.includes(amount)) {
    return res.status(400).json({ error: '送灯火只能是 ' + TIP_AMOUNTS.join(' / ') + ' 盏' });
  }
  const rec = shareRecOf(user.id);
  const balance = rec.points || 0;
  if (balance < amount) {
    return res.status(400).json({ error: `灯火不够：还差 ${amount - balance} 盏（签到、分享、上传作品都能攒）` });
  }

  const ipk = ipKeyOf(req);
  let myOutToday = 0, ipOutToday = 0, acctToAuthorToday = 0, ipToAuthorToday = 0, ipToTargetCountToday = 0;
  for (const t of tips) {
    if (t.via === 'ad') continue;
    if (t.fromUserId === user.id && tipSameDay(t.createdAt)) myOutToday += t.amount;
    if (t.ipk === ipk && tipSameDay(t.createdAt)) ipOutToday += t.amount;
    if (t.fromUserId === user.id && t.toUserId === toUser.id && tipSameDay(t.createdAt)) acctToAuthorToday += t.amount;
    if (t.ipk === ipk && t.toUserId === toUser.id && tipSameDay(t.createdAt)) { ipToAuthorToday += t.amount; ipToTargetCountToday++; }
  }
  // 站长（2026-11-13）：每天最多送 100 盏，设备/单作者闸不生效（与作品打赏同一口径）
  if (isSiteOwner(user)) {
    if (myOutToday + amount > TIP_DAILY_OUT_OWNER) {
      return res.status(400).json({ error: `今天已经送出去 ${myOutToday} 盏，站长每天最多送 ${TIP_DAILY_OUT_OWNER} 盏，明天再来` });
    }
  } else if (myOutToday + amount > TIP_DAILY_OUT) {
    return res.status(400).json({ error: `今天已经打赏出去 ${myOutToday} 盏，每人每天最多转出 ${TIP_DAILY_OUT} 盏，明天再来` });
  } else if (ipOutToday + amount > TIP_IP_DAILY_TOTAL) {
    return res.status(400).json({ error: `当前设备今天转出的灯火到上限了（${TIP_IP_DAILY_TOTAL} 盏/天），明天再来` });
  } else if (ipToTargetCountToday >= TIP_IP_PER_TARGET_COUNT) {
    return res.status(400).json({ error: `同一网络每天只能给这位作者送 ${TIP_IP_PER_TARGET_COUNT} 笔灯火（今天已经送过了），明天再来；换个作者可以接着送` });
  } else if (acctToAuthorToday + amount > TIP_PER_AUTHOR_DAY) {
    return res.status(400).json({ error: `今天已经给这位作者送了 ${acctToAuthorToday} 盏，每人每天给同一位作者最多 ${TIP_PER_AUTHOR_DAY} 盏，明天再来` });
  } else if (ipToAuthorToday + amount > TIP_IP_PER_AUTHOR_DAY) {
    return res.status(400).json({ error: `当前设备今天给这位作者送灯火到上限了（${TIP_IP_PER_AUTHOR_DAY} 盏/天）` });
  }

  // 零和转移；workId 记 null（不挂作品，聚合统计会跳过它）
  const balanceAfter = addPoints(user.id, -amount, 'tip_out', null);
  const toBalance = addPoints(toUser.id, amount, 'tip_in', null);
  const tip = {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    workId: null,
    fromUserId: user.id,
    fromDisplay: displayNameOf(user.username),
    toUserId: toUser.id,
    onWorkOnly: false,
    authorGift: true,          // 作者页直送标记：区别于挂在具体作品上的打赏，便于审计
    amount,
    ipk,
    createdAt: Date.now()
  };
  tips.push(tip);
  saveTips();

  addNotice(toUser.id, {
    kind: 'points',
    title: `收到灯火 +${amount} 盏`,
    text: `${tip.fromDisplay} 在你的主页送了 ${amount} 盏灯火，当前余额 ${toBalance} 盏。灯火可以拿去「推荐」换推荐位。`,
    points: toBalance,
    delta: amount
  });

  const out = { ok: true, amount, points: balanceAfter };
  idemRemember('tipa:' + user.id, reqId, out);
  res.json(out);
});

// ---------- 用灯火解锁作品（送灯火才能体验） ----------
// 作者给作品定一个价（几盏灯火），访客花自己的灯火解锁后，Web 链接 / 下载链接 / 小程序码才下发。
// 口径和打赏一致：零和转移，访客扣 N 盏、作者得 N 盏，平台不抽成，也不产生新灯火。
// 一次解锁永久有效；作者本人不用解锁。
// 2026-12-12 站长定：不再要求作者先认领。未认领作品照样能解锁，访客扣的灯火记在作品上
// （tips 里 onWorkOnly=true、toUserId=null），和匿名打赏同一套口径；作者认领时由
// settleAnonymousTips 一次性结算到作者名下。这样「有人愿意为作品付灯火」这件事不会被认领状态卡住。
app.post('/api/works/:id/unlock', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const w = works.find(x => x.id === req.params.id);
  if (!w || w.deleted) return res.status(404).json({ error: '作品不存在' });
  const price = w.paidModel === 'lamp' ? normLampPrice(w.lampPrice) : 0;
  if (!price) return res.status(400).json({ error: '这件作品不需要用灯火解锁' });
  if (w.userId && w.userId === user.id) {
    return res.json({ ok: true, already: true, owner: true, price, points: shareRecOf(user.id).points, work: publicWork(w, user) });
  }
  if (lampUnlockOf(w.id, user.id)) {
    return res.json({ ok: true, already: true, price, points: shareRecOf(user.id).points, work: publicWork(w, user) });
  }
  const owner = w.userId ? users.find(u => u.id === w.userId) : null;
  // 未认领作品不再拦截：有作者就照常转给作者；没作者就把灯火记在作品上（onWorkOnly），
  // 作者认领时由 settleAnonymousTips 结算，避免「没人认领 → 灯火没处去 → 谁都解不开」的死锁。

  const rec = shareRecOf(user.id);
  const balance = rec.points || 0;
  if (balance < price) {
    return res.status(400).json({ error: `灯火不够：还差 ${price - balance} 盏（签到、分享、上传作品都能攒）`, need: price, balance });
  }
  const balanceAfter = addPoints(user.id, -price, 'lamp_out', w.id);
  let ownerBalance = null;
  if (owner) {
    ownerBalance = addPoints(owner.id, price, 'lamp_in', w.id);
  } else {
    // 匿名作品：灯火不进任何个人账户，只记在这件作品上，供认领时结算/统计展示。
    tips.push({
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      workId: w.id,
      fromUserId: user.id,
      fromDisplay: displayNameOf(user.username),
      toUserId: null,
      onWorkOnly: true,     // 认领时 settleAnonymousTips 会把这些灯一次性转给作者
      via: 'unlock',        // 与自费打赏/看广告代送分开，账上可审计来源
      amount: price,
      ipk: ipKeyOf(req),
      createdAt: Date.now()
    });
    saveTips();
  }
  lampUnlockStore[w.id] = lampUnlockStore[w.id] || {};
  lampUnlockStore[w.id][user.id] = Date.now();
  saveLampUnlocks();
  if (owner) {
    addNotice(owner.id, {
      kind: 'points',
      title: `作品被解锁 +${price} 盏灯火`,
      text: `${displayNameOf(user.username)} 用 ${price} 盏灯火解锁了你的作品「${w.title}」，当前余额 ${ownerBalance} 盏。`,
      points: ownerBalance,
      delta: price
    });
  }
  res.json({ ok: true, already: false, price, points: balanceAfter, anonymousWork: !owner, work: publicWork(w, user) });
});

// ---------- 看广告替作品点灯（平台代送，观众不扣自己的灯火） ----------
// 小程序详情页看完一支激励视频，平台替观众给这件作品送 50 盏灯火：
// 不扣观众余额（灯火不是从观众账户转出去的），有作者就照常入作者账，匿名作品只记在作品上。
// 额度三道闸（都按观众维度，存在 share.json 的 tipAd 字段）：
//   ① 每天 3 次  ② 同一作品每人每天 1 次（防同一个人把广告全砸一个作品刷热度）  ③ 两次间隔 15 秒（防连点）
// 注意：广告代送不占自费打赏的 IP 闸门（每天 10 盏/作者、按作品终身 30 盏），/tip 统计时跳过 via='ad'；
// 也就是说「每天看广告送 50 盏」是独立于自费打赏的固定通道，不会被终身闸锁死，自费额度也不会被它吃掉。
// 账本：tips 里 via='ad' 单独标记，和自掏腰包的打赏分得开，可审计。
// 2026-11-12 站长定档：单次 30 → 50（每天仍 3 次，单日上限随之 90 → 150）。改价只动这一处，
// 小程序端一律读 /tips 返回的 adTip.amount，配置文件里的 50 只是断网兜底展示值。
const TIP_AD_AMOUNT = 50;
const TIP_AD_DAILY = 3;

// workId 可选：传了就多带两个「拉广告之前就该知道」的字段，
// 否则小程序会把同一作品今天的第二支广告完整看完、服务端才拒 —— 广告白看了。
//   done   = 这件作品今天已经点过灯（同一作品每人每天 1 次的闸）
//   waitMs = 距离下一支可送还差多少毫秒（两次间隔 15 秒的闸，0 = 不用等）
function tipAdView(rec, workId) {
  const ta = rec.tipAd || {};
  const today = dateKey();
  const isToday = ta.day === today;
  const used = isToday ? (ta.count || 0) : 0;
  const out = {
    amount: TIP_AD_AMOUNT,
    limit: TIP_AD_DAILY,
    used,
    left: Math.max(0, TIP_AD_DAILY - used),
    gapMs: AD_REWARD_GAP_MS
  };
  if (workId) {
    const works = isToday && Array.isArray(ta.works) ? ta.works : [];
    out.done = works.includes(workId);
    out.waitMs = isToday && ta.at ? Math.max(0, AD_REWARD_GAP_MS - (Date.now() - ta.at)) : 0;
  }
  return out;
}

app.post('/api/works/:id/tip-ad', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!rateLimit('tipad:' + user.id, 10, 60000)) {
    return res.status(429).json({ error: '操作太频繁，稍等一下' });
  }
  if (!rateLimit('tipadip:' + clientIp(req), 20, 3600e3)) {
    return res.status(429).json({ error: '当前网络操作太频繁，稍后再试' });
  }
  const w = works.find(x => x.id === req.params.id);
  if (!w) return res.status(404).json({ error: '作品不存在' });
  if (w.userId && w.userId === user.id) {
    return res.status(400).json({ error: '不能给自己的作品点灯' });
  }
  const toUser = w.userId ? users.find(u => u.id === w.userId) : null;
  if (w.userId && !toUser) return res.status(400).json({ error: '作者账号不存在，暂时收不了灯火' });

  const rec = shareRecOf(user.id);
  const ta = rec.tipAd || (rec.tipAd = { day: '', count: 0, at: 0, works: [] });
  const today = dateKey();
  if (ta.day !== today) { ta.day = today; ta.count = 0; ta.works = []; }
  if ((ta.count || 0) >= TIP_AD_DAILY) {
    return res.status(400).json({ error: `今天 ${TIP_AD_DAILY} 次看广告送灯已经用完了，明天再来`, adTip: tipAdView(rec, w.id) });
  }
  if (Array.isArray(ta.works) && ta.works.includes(w.id)) {
    return res.status(400).json({ error: '这件作品今天已经点过灯了，明天再来，或换个作品送', adTip: tipAdView(rec, w.id) });
  }
  if (ta.at && Date.now() - ta.at < AD_REWARD_GAP_MS) {
    return res.status(429).json({ error: '广告刚看完，稍等一下再送', adTip: tipAdView(rec, w.id) });
  }

  ta.count = (ta.count || 0) + 1;
  ta.at = Date.now();
  ta.works = (Array.isArray(ta.works) ? ta.works : []).concat(w.id);

  // 平台代送：观众不扣分；有作者就入作者账（kind=tipad_in 可审计），匿名作品「燃尽」记在作品上
  let toBalance = null;
  if (toUser) toBalance = addPoints(toUser.id, TIP_AD_AMOUNT, 'tipad_in', w.id);
  const tip = {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    workId: w.id,
    fromUserId: user.id,
    fromDisplay: displayNameOf(user.username),
    toUserId: toUser ? toUser.id : null,
    onWorkOnly: !toUser,
    amount: TIP_AD_AMOUNT,
    via: 'ad',          // 看广告平台代送的灯，和自掏腰包的打赏分开记
    ipk: ipKeyOf(req),
    createdAt: Date.now()
  };
  tips.push(tip);
  saveTips();

  if (toUser) {
    addNotice(toUser.id, {
      kind: 'points',
      title: `收到看广告送的 +${TIP_AD_AMOUNT} 盏灯火`,
      text: `${tip.fromDisplay} 看完广告为你的作品「${w.title}」点了 ${TIP_AD_AMOUNT} 盏灯（平台代送，不扣对方的灯火），当前余额 ${toBalance} 盏。灯火可以拿去「推荐」换推荐位。`,
      points: toBalance,
      delta: TIP_AD_AMOUNT
    });
  }

  const agg = tipAggOf(w.id);
  res.json({
    ok: true,
    amount: TIP_AD_AMOUNT,
    anonymousWork: !toUser,
    adTip: tipAdView(rec, w.id),
    tipsTotal: agg.total,
    tipsCount: agg.count
  });
});

// 投诉
app.post('/api/works/:id/report', (req, res) => {
  if (!rateLimit('report:' + clientIp(req), 10, 3600000)) {
    return res.status(429).json({ error: '提交过于频繁，请稍后再试' });
  }
  const w = works.find(x => x.id === req.params.id);
  if (!w) return res.status(404).json({ error: '作品不存在' });
  const { reason, description, contact } = req.body || {};
  const REASONS = ['违法违规', '涉嫌侵权/盗用他人作品', '我是原作者，希望移除', '内容不当', '虚假信息', '已不能使用', '其他'];
  if (!REASONS.includes(reason)) return res.status(400).json({ error: '请选择投诉原因' });
  reports.push({
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
    workId: w.id,
    workTitle: w.title,
    reason,
    description: String(description || '').slice(0, 500),
    contact: String(contact || '').slice(0, 100),
    status: '待处理',
    // 原作者主张移除：按「通知—删除」优先处理，后台排队置顶。
    // 小程序端没有单独的「我是原作者」选项（ActionSheet 上限 6 项，已并入涉嫌侵权），
    // 所以涉嫌侵权 + 说明里自称原作者的，同样按 high 处理。
    priority: reason === '我是原作者，希望移除' || (reason === '涉嫌侵权/盗用他人作品' && /原作者|盗用|盗图|抄袭/.test(String(description || ''))) ? 'high' : 'normal',
    createdAt: new Date().toISOString()
  });
  saveReports();
  w.reports = (w.reports || 0) + 1;
  saveWorks();
  res.status(201).json({
    ok: true,
    message: reason === '我是原作者，希望移除'
      ? '已收到，我们会优先核实并在 1-2 个工作日内处理'
      : '投诉已提交，我们会在 1-3 个工作日内处理'
  });
});

// 分类建议（2026-11-18）：列表里看到作品挂错分类，用户直接选一个更合适的分类提交，
// 进后台「投诉处理」队列，管理员/站长核实后一键采纳（采纳才真改分类）。
// 不设登录门槛（与投诉同口径，按 IP 限频），也不计 w.reports —— 那是投诉计数，分类建议不算投诉。
app.post('/api/works/:id/cat-suggest', (req, res) => {
  if (!rateLimit('catsug:' + clientIp(req), 8, 3600000)) {
    return res.status(429).json({ error: '提交过于频繁，请稍后再试' });
  }
  const w = works.find(x => x.id === req.params.id);
  if (!w) return res.status(404).json({ error: '作品不存在' });
  const want = String((req.body && req.body.want) || '').trim();
  if (!categories.includes(want)) return res.status(400).json({ error: '请选择一个分类' });
  const cur = catsOf(w);
  if (cur.includes(want)) return res.status(400).json({ error: '这件作品已经在这个分类下了' });
  const ip = clientIp(req);
  const since = Date.now() - 86400000;
  // 同一网络对同一件作品 24 小时内只留一条：防止反复点、也避免后台被同一人刷满
  const dup = reports.find(r => r && r.kind === 'cat' && r.workId === w.id && r.srcIp === ip &&
    Number(Date.parse(r.createdAt) || 0) > since);
  if (dup) return res.json({ ok: true, dup: true, message: '这件作品的分类建议你已经提过了，等我们核实' });
  reports.push({
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
    kind: 'cat',            // 与投诉共用 reports.json；kind='cat' 表示分类建议（后台按这个分支渲染）
    target: 'work',
    workId: w.id,
    workTitle: w.title,
    reason: '分类有误',
    currentCat: cur[0] || w.category || '',
    suggestCat: want,
    description: String((req.body && req.body.note) || '').slice(0, 200),
    srcIp: ip,             // 仅后台去重/倒查用，不在列表里展示
    status: '待处理',
    priority: 'normal',
    createdAt: new Date().toISOString()
  });
  saveReports();
  res.status(201).json({ ok: true, message: '建议已收到，核实后我们会调整分类' });
});

// ================= 评论 =================
// 结构：{ id, workId, userId, username, text, createdAt, parentId, kind, anon }
//   parentId  回复的顶级评论 id（只允许一层，回复的回复归到同一父级）
//   kind      'question' 提问 / 'comment' 普通评论
//   anon      匿名发言（未登录，只能由管理员删除）

// 作者身份只认账号 id（userId）；w.author 只是展示用的名字，谁都能注册同名。
// 旧评论可能没存 userId，这时才用名字反查账号 id 兜底；无主作品一律不认「同名即作者」。
function commentIsAuthor(c, w) {
  if (!w || !w.userId || !c) return false;
  if (c.userId) return c.userId === w.userId;
  const u = users.find(x => x.username === c.username);
  return !!(u && u.id === w.userId);
}

// 把评论整理成前端需要的形状
function shapeComment(c, w, user, admin, byId, answeredIds) {
  // 2026-12-21 站长：私密评论（仅作者可见）对无权看的人也要在列表里占个位——
  // 只露「仅作者可见」外壳，正文/昵称/头像/时间一律不下发，免得评论数 3 条而列表一片空白。
  if (c.masked) {
    return {
      id: c.id, parentId: c.parentId || null, priv: true, masked: true,
      kind: 'comment', text: ''
    };
  }
  // 匿名评论的 username 就是访客自己填的昵称，不能再拿它去对账号（可能撞名）
  const showName = c.anon ? c.username : displayNameOf(c.username);
  // 2026-11-30：评论昵称要能点进站内主页，头像/主页同样只认「实名 + 账号还在」，
  // 匿名昵称撞上账号名也不能乱跳。查一次复用，别让头像和链接的口径分叉。
  const account = c.anon ? null : userByName(c.username);
  return {
    id: c.id,
    username: c.username,
    displayName: showName,
    // 头像只给实名楼层：匿名楼层的 username 是访客随手填的字，撞上某个账号名就会串头像
    avatar: account ? avatarUrlOf(account) : '',
    // 有账号才给 /u/ 跳板；id 优先（个性地址变了也不会断链），老号没有 id 才退回账号名
    authorRef: account ? (account.id || account.username) : '',
    text: c.text,
    // 2026-12-22 站长：评论区显示「来自 XX」城市（同瞬间口径；发布者关掉城市开关则不下发）
    place: (account && account.feedShowPlace === false) ? '' : (c.place || ''),
    createdAt: c.createdAt,
    parentId: c.parentId || null,
    kind: c.kind === 'question' ? 'question' : 'comment',
    qtype: c.qtype || null,
    vote: c.vote || null,     // 三选一轻反馈（useful / confused / broken），普通评论为 null
    priv: !!c.priv,
    anon: !!c.anon,
    // 评论者就是作品作者（作者答疑会打「作者」标签）—— 按账号 id 认，不按名字
    isAuthor: commentIsAuthor(c, w),
    answered: c.kind === 'question' && answeredIds.has(c.id),
    owned: !!user && (user.username === c.username || admin),
    // 回复的对象：优先取具体被回复的那条，其次取楼层作者
    replyToName: (() => {
      const t = byId.get(c.replyToId || c.parentId);
      return t ? (t.anon ? t.username : displayNameOf(t.username)) : '';
    })()
  };
}

// 评论列表（公开，含回复；未回答的提问排在前面）
app.get('/api/works/:id/comments', (req, res) => {
  res.set('Cache-Control', 'no-store');   // 2026-12-21：响应随登录态/管理员身份变化，别让浏览器/CDN 串缓存
  const w = works.find(x => x.id === req.params.id);
  if (!w) return res.status(404).json({ error: '作品不存在' });
  const user = currentUser(req); // 可为空，用于标记自己的评论
  const admin = isAdmin(req);
  const all = comments.filter(c => c.workId === w.id);
  // 私密发言（仅作者可见）：只对 作品作者、发言者本人、管理员 可见；
  // 楼内回复跟楼层一起隐藏（回复落库时就继承了楼层的 priv）。
  // 2026-12-21 站长：别人不再"整条消失"（否则评论数 3 列表却空白），改成下发 masked 占位，
  // 前端只画「仅作者可见」外壳，正文和昵称都不出服务端。
  let vis = all;
  if (!admin) {
    const uid = user ? String(user.id) : null;
    const isOwner = !!(uid && w.userId && String(w.userId) === uid);
    if (!isOwner) {
      const privRoots = new Set(all.filter(c => !c.parentId && c.priv).map(c => c.id));
      const rootById = new Map(all.filter(c => !c.parentId).map(c => [c.id, c]));
      const floorOwnerOf = c => {
        if (!c.parentId || !privRoots.has(c.parentId)) return null;
        const root = rootById.get(c.parentId);
        return (root && root.userId) ? String(root.userId) : null;
      };
      const maskPriv = c => ({
        id: c.id, workId: c.workId, userId: null, username: null, text: '',
        createdAt: c.createdAt, parentId: c.parentId || null, replyToId: null,
        kind: 'comment', qtype: null, priv: true, masked: true
      });
      vis = all.map(c => {
        // 自己发的总能看到
        if (uid && c.userId && String(c.userId) === uid) return c;
        // 私密楼层：只有楼层主人（和作者/管理员）能看；其余人给占位
        if (c.priv) return (uid && c.parentId && floorOwnerOf(c) === uid) ? c : maskPriv(c);
        // 普通回复挂在私密楼层下：同样只有楼层主人能看；其余人给占位
        if (c.parentId && privRoots.has(c.parentId)) return (uid && floorOwnerOf(c) === uid) ? c : maskPriv(c);
        return c;
      });
    }
  }
  const byId = new Map(vis.map(c => [c.id, c]));
  // 作者回复过的提问 id（回复者是作品作者）
  const answered = new Set();
  for (const c of vis) {
    if (!c.parentId) continue;
    if (commentIsAuthor(c, w)) answered.add(c.parentId);
  }
  const top = vis.filter(c => !c.parentId);
  const replies = vis.filter(c => c.parentId);
  top.sort((a, b) => {
    const pa = a.kind === 'question' && !answered.has(a.id) ? 0 : 1;
    const pb = b.kind === 'question' && !answered.has(b.id) ? 0 : 1;
    return pa - pb || b.createdAt - a.createdAt;
  });
  replies.sort((a, b) => a.createdAt - b.createdAt);
  res.json([...top, ...replies].map(c => shapeComment(c, w, user, admin, byId, answered)));
});

// 发表评论 / 提问（登录用户或匿名均可）
app.post('/api/works/:id/comments', async (req, res) => {
  // 2026-12-22 备案合规：评论属《网络安全法》交互式发布，须实名登录（至少手机验证码核验）。
  // 加这道闸后游客/未核验账号一律 403，匿名评论通道随之关闭——匿名既绕实名（网安照样判不合规），
  // 又让短信套餐白买（人人走匿名就没人验证）。与发作品/私信/酒馆帖共用 publishGate 同一口径。
  if (!publishGate(req, res)) return;
  const user = currentUser(req);
  const ip = clientIp(req);
  const anon = !user;   // 闸门后恒为 false，保留变量只为下方限流文案兼容
  // 匿名额度更紧：10 分钟 5 条；登录用户 10 分钟 20 条
  if (!rateLimit('comment:' + ip, anon ? 5 : 20, 600000)) {
    return res.status(429).json({
      error: anon ? '匿名发言太频繁了，登录后可继续评论' : '评论太频繁，请稍后再试'
    });
  }
  const w = works.find(x => x.id === req.params.id);
  if (!w) return res.status(404).json({ error: '作品不存在' });

  const body = req.body || {};
  const text = String(body.text || '').trim();
  if (!text) return res.status(400).json({ error: '内容不能为空' });
  if (text.length > 500) return res.status(400).json({ error: '最多 500 字' });
  if (anon && text.length < 2) return res.status(400).json({ error: '至少写 2 个字吧' });

  let username = user
    ? user.username
    : String(body.nickname || '').replace(/[<>\r\n]/g, '').trim().slice(0, 20);
  if (!username) username = '匿名';
  if (hitSensitive(text + username)) {
    return res.status(400).json({ error: '内容包含违规词，请修改后重试' });
  }

  // 第一道：微信官方内容安全接口（UGC 提审硬要求，评论/回复跟发想法同一个待遇）
  const wxCheck = await wechatMsgCheck(text, user && user.wechat && user.wechat.openid);
  if (wxCheck.pass === false) {
    return res.status(400).json({ error: '评论未通过平台内容安全检测，请修改后重试' });
  }

  // AI 初审：明确违规直接拒；AI 不可用时放行（敏感词 + 限流兜底，管理员还能删）
  const ai = await aiReviewGate('作品评论：' + text);
  if (ai.pass === false) {
    return res.status(400).json({ error: '评论疑似违规' + (ai.reason ? '：' + ai.reason : '') + '，请修改后重试' });
  }

  // 回复：必须挂在本作品的顶级评论下，只允许一层
  let parentId = null;
  let replyToId = null;
  if (body.parentId) {
    const p = comments.find(c => c.id === String(body.parentId) && c.workId === w.id);
    if (!p) return res.status(400).json({ error: '要回复的评论不存在' });
    parentId = p.parentId || p.id;
    // 具体回复的是哪一条（可能是一楼本身，也可能是楼里的某条回复）
    const t = comments.find(c => c.id === String(body.replyToId || '') && c.workId === w.id);
    replyToId = t ? t.id : parentId;
  }
  // 顶级发言类型：comment 评论 / question 提问 / bug Bug反馈 / sug 建议
  // bug 和 sug 本质也是提问（走提问的排序、通知、回复闭环），只是多了个类型标签
  const QTYPES = { question: null, bug: 'bug', sug: 'sug' };
  let kind = 'comment';
  let qtype = null;
  if (!parentId && QTYPES[body.kind] !== undefined) {
    kind = 'question';
    qtype = QTYPES[body.kind];
  }

  // 私密发言（仅作者可见）：只有登录用户能勾；匿名没有身份，勾了下次自己也看不见、作者回复也送不到
  // 楼层私密时楼里回复跟着私密；且看不见该楼层的人不允许回复（API 直发也不行）
  const privRoot = parentId ? comments.find(c => c.id === parentId && c.priv) : null;
  if (privRoot) {
    const isOwner = !!(user && w.userId && user.id === w.userId);
    const isFloorOwner = !!(user && privRoot.userId && user.id === privRoot.userId);
    if (!isOwner && !isFloorOwner && !isAdmin(req)) {
      return res.status(403).json({ error: '这条仅作者可见' });
    }
  }
  const priv = privRoot ? true : !!(user && !parentId && body.priv);

  // 2026-12-22：评论也按出口 IP 记下城市级短标签（同瞬间：离线库、只存短标签不存 IP）
  const place = momentPlaceLabel(((await ipPlaceOf(clientIp(req))) || {}).place);
  const c = {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    workId: w.id,
    userId: user ? user.id : null,
    username,
    text,
    place,
    createdAt: Date.now(),
    parentId,
    replyToId,
    kind,
    qtype,
    priv,
    anon
  };
  comments.push(c);
  saveComments();
  invalidateCommentCounts();

  // ---- 评论 / 提问通知 ----
  // 有账号的作者/被回复者才能收到；自己给自己留言不通知。文本截断，避免撑爆消息气泡。
  const brief = text.length > 80 ? text.slice(0, 80) + '…' : text;
  const say = c.anon ? username : displayNameOf(username);
  if (!parentId) {
    // 顶级评论 / 提问 / Bug反馈 / 建议 → 通知作品作者
    const isSelf = !!w.userId && ((user && user.id === w.userId) || (c.userId && c.userId === w.userId));
    if (w.userId && !isSelf) {
      let nKind = 'work-comment', nTitle = `收到新评论 · ${w.title}`, nVerb = ' 评论了你的作品：';
      if (kind === 'question') {
        const tpl = {
          question: { k: 'work-question', t: `收到新提问 · ${w.title}`, v: ' 向你提问：' },
          bug: { k: 'work-question', t: `收到 Bug 反馈 · ${w.title}`, v: ' 反馈了 Bug：' },
          sug: { k: 'work-question', t: `收到新建议 · ${w.title}`, v: ' 提了建议：' }
        }[qtype || 'question'];
        nKind = tpl.k; nTitle = tpl.t; nVerb = tpl.v;
        if (priv) nTitle += '（仅作者可见）';
      }
      addNotice(w.userId, {
        kind: nKind,
        title: nTitle,
        text: `${say}${nVerb}${brief}${priv ? '（仅作者可见）' : ''}`,
        workId: w.id,
        commentId: c.id
      });
    }
  } else {
    // 楼内回复 → 通知被回复的那条评论的主人（父楼层作者）
    const target = comments.find(x => x.id === replyToId) || comments.find(x => x.id === parentId);
    if (target && target.userId && target.userId !== (user && user.id) && target.username !== username) {
      addNotice(target.userId, {
        kind: 'work-reply',
        title: `收到新回复 · ${w.title}`,
        text: `${say} 回复了你：${brief}`,
        workId: w.id,
        commentId: c.id
      });
    }
  }

  const byId = new Map(comments.filter(x => x.workId === w.id).map(x => [x.id, x]));
  res.status(201).json(shapeComment(c, w, user, isAdmin(req), byId, new Set()));
});

// 详情页「三选一」轻反馈：点一下就是一条评论，作者能收到通知，访客不用组织语言。
// 站内评论长期个位数，卡在「写评论成本太高」这一环；把它降到一次点击（2026-11-09）。
// 同一身份对同一作品只留一条，改选就改那条，不重复计数。
const VOTE_TEXTS = {
  useful: '用过，挺有用',
  confused: '还没太看懂，能简单说下怎么用吗',
  broken: '打不开，链接好像有问题'
};
app.post('/api/works/:id/vote', async (req, res) => {
  const w = works.find(x => x.id === req.params.id);
  if (!w) return res.status(404).json({ error: '作品不存在' });
  const v = String((req.body && req.body.vote) || '');
  if (!VOTE_TEXTS[v]) return res.status(400).json({ error: '不认识的选项' });
  const user = currentUser(req);
  if (user && w.userId && w.userId === user.id) return res.status(400).json({ error: '这是你自己的作品' });
  if (!rateLimit('vote:' + clientIp(req), 30, 600000)) return res.status(429).json({ error: '操作过于频繁，请稍后再试' });
  const vid = user ? 'u:' + user.id : 'ip:' + ipKeyOf(req);
  const text = VOTE_TEXTS[v];
  const place = momentPlaceLabel(((await ipPlaceOf(clientIp(req))) || {}).place);   // 2026-12-22：轻反馈评论也带城市（同评论区口径）
  let c = comments.find(x => x.workId === w.id && x.vote && x.vid === vid);
  const changed = !!c;
  if (c) {
    c.vote = v; c.text = text; c.place = place; c.createdAt = Date.now();
    if (user) { c.userId = user.id; c.username = user.username; c.anon = false; }
  } else {
    c = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      workId: w.id,
      userId: user ? user.id : null,
      username: user ? user.username : '匿名',
      text,
      place,
      createdAt: Date.now(),
      parentId: null,
      replyToId: null,
      kind: 'comment',
      qtype: null,
      priv: false,
      anon: !user,
      vote: v,
      vid
    };
    comments.push(c);
  }
  saveComments();
  invalidateCommentCounts();
  // 作者通知：改选不再打扰，只在第一次投的时候发一条
  if (!changed && w.userId) {
    addNotice(w.userId, {
      kind: 'work-comment',
      title: `有人给「${w.title}」投了反馈`,
      text: `${user ? displayNameOf(user.username) : '一位访客'}：${text}`,
      workId: w.id,
      commentId: c.id
    });
  }
  const byId = new Map(comments.filter(x => x.workId === w.id).map(x => [x.id, x]));
  res.json({ ok: true, vote: v, created: !changed, comment: shapeComment(c, w, user, isAdmin(req), byId, new Set()) });
});

// 删除评论（本人、管理员账号，或后台口令）
app.delete('/api/comments/:id', (req, res) => {
  const user = currentUser(req);
  const admin = isAdmin(req);
  if (!user && !admin) return res.status(401).json({ error: '请先登录' });
  const idx = comments.findIndex(c => c.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: '评论不存在' });
  const c = comments[idx];
  if ((!user || c.username !== user.username) && !admin) {
    return res.status(403).json({ error: '只能删除自己的评论' });
  }
  // 删父评论时，挂在它下面的回复一并删除，避免留下孤儿回复
  const doomed = new Set([c.id]);
  comments.filter(x => x.parentId === c.id).forEach(x => doomed.add(x.id));
  for (let i = comments.length - 1; i >= 0; i--) {
    if (doomed.has(comments[i].id)) comments.splice(i, 1);
  }
  saveComments();
  invalidateCommentCounts();
  res.json({ ok: true, removed: doomed.size });
});

// 后台：最近评论（新→旧，限 200 条）
app.get('/api/admin/comments', requireAdmin, (req, res) => {
  const list = comments
    .slice()
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 200)
    .map(c => {
      const w = works.find(x => x.id === c.workId);
      return { ...c, workTitle: w ? w.title : '（作品已删除）' };
    });
  res.json(list);
});

// 后台：把历史上的评论补发成站内通知
//   · 只补「有账号的用户」发的评论（匿名的一律跳过）
//   · 自己评论自己的作品 / 自己回复自己 跳过
//   · 按 commentId 去重，可反复调用；通知时间用评论当时的时间，不会全部堆在今天
//   · 默认只试算（dryRun），传 { apply: true } 才真正写入
app.post('/api/admin/notify-old-comments', requireAdmin, (req, res) => {
  const apply = !!(req.body && req.body.apply);
  const known = new Set(notices.filter(n => n.commentId).map(n => n.commentId));
  const pend = [];
  const skip = { anon: 0, self: 0, noWork: 0, noUser: 0, done: 0 };
  const sorted = comments.slice().sort((a, b) => a.createdAt - b.createdAt);
  for (const c of sorted) {
    if (c.anon) { skip.anon++; continue; }
    if (known.has(c.id)) { skip.done++; continue; }
    const w = works.find(x => x.id === c.workId);
    if (!w || w.deleted) { skip.noWork++; continue; }
    const d = new Date(c.createdAt);
    const day = `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
    const brief = c.text.length > 80 ? c.text.slice(0, 80) + '…' : c.text;
    const say = displayNameOf(c.username) || c.username;
    let targetId = null, kind = '', title = '', verb = '';
    if (!c.parentId) {
      if (!w.userId) { skip.noUser++; continue; }
      if (commentIsAuthor(c, w)) { skip.self++; continue; }
      targetId = w.userId;
      kind = c.kind === 'question' ? 'work-question' : 'work-comment';
      title = kind === 'question' ? `收到新提问 · ${w.title}` : `收到新评论 · ${w.title}`;
      verb = kind === 'question' ? ' 向你提问：' : ' 评论了你的作品：';
    } else {
      const p = comments.find(x => x.id === (c.replyToId || c.parentId));
      if (!p || !p.userId) { skip.noUser++; continue; }
      if (p.username === c.username) { skip.self++; continue; }
      targetId = p.userId;
      kind = 'work-reply';
      title = `收到新回复 · ${w.title}`;
      verb = ' 回复了你：';
    }
    pend.push({
      id: 'bf' + c.id,
      userId: String(targetId),
      kind,
      title: title.slice(0, 60),
      text: `${say} 在 ${day}${verb}${brief}`.slice(0, 300),
      points: 0,
      delta: 0,
      workId: w.id,
      commentId: c.id,
      read: false,
      backfill: true,
      createdAt: d.toISOString()
    });
  }
  if (!apply) {
    return res.json({ ok: true, dryRun: true, wouldCreate: pend.length, skip, preview: pend.slice(-8) });
  }
  // 合进现有消息并按时间倒序；每人限 50 条（与新消息同一规则，超出的丢最旧）
  notices = notices.concat(pend).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  const kept = [];
  const perUser = new Map();
  for (const n of notices) {
    const used = perUser.get(n.userId) || 0;
    if (used >= NOTICE_KEEP_PER_USER) continue;
    perUser.set(n.userId, used + 1);
    kept.push(n);
  }
  notices = kept;
  saveNotices();
  res.json({ ok: true, dryRun: false, created: pend.length, skip });
});

// ================= 意见反馈（用户 ↔ 站长，双向对话） =================
// 一条反馈 = 一个会话，往来消息都存在 feedback.thread 里。
//   · 登录用户：站长回复时同推一条站内消息（铃铛），点「回复」就能继续聊
//   · 游客：提交时发一个 token 留在本机，靠它回来在「我的反馈」里看回复、继续聊
// 匿名也能提，登录用户自动带上用户名；后台可回复 / 标记处理 / 删除
const FB_TYPES = ['功能建议', '遇到问题', '内容建议', '合作/其他'];
function fbNewToken() { return Math.random().toString(36).slice(2, 12) + Date.now().toString(36).slice(-4); }
// 老数据没有 thread 字段：就地补上，并把最初的正文当成第一条用户消息
function fbThread(f) {
  if (!Array.isArray(f.thread)) {
    f.thread = f.content ? [{ from: 'user', fromName: f.username || '', text: f.content, at: f.createdAt, read: true }] : [];
  }
  return f.thread;
}
function fbLastAt(f) { return f.lastAt || f.createdAt; }
function fbSort(a, b) { return new Date(fbLastAt(b)) - new Date(fbLastAt(a)); }
// 用户侧看到的反馈：不带 token / ua 这些内部字段
function fbPublic(f) {
  return {
    id: f.id, type: f.type, content: f.content, status: f.status,
    createdAt: f.createdAt, lastAt: fbLastAt(f),
    thread: fbThread(f),
    unread: fbThread(f).filter(m => m.from === 'admin' && !m.read).length
  };
}
// 用户看过即标记：站长的消息置已读（反馈悬浮球上的小红点靠它）
function fbMarkReadByUser(f) {
  let changed = 0;
  fbThread(f).forEach(m => { if (m.from === 'admin' && !m.read) { m.read = true; changed++; } });
  return changed;
}

app.post('/api/feedback', (req, res) => {
  if (!rateLimit('feedback:' + clientIp(req), 5, 3600000)) {
    return res.status(429).json({ error: '反馈提交太频繁了，休息一会儿再试' });
  }
  const { type, content, contact } = req.body || {};
  const text = String(content || '').trim();
  if (text.length < 5) return res.status(400).json({ error: '多写两句吧，至少 5 个字' });
  if (text.length > 1000) return res.status(400).json({ error: '内容太长了，1000 字以内' });
  const me = currentUser(req);
  const now = new Date().toISOString();
  const item = {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
    token: fbNewToken(),                          // 游客凭证：只留在提交那台机器上，用来回来看回复
    type: FB_TYPES.includes(type) ? type : '功能建议',
    content: text,
    contact: String(contact || '').trim().slice(0, 100),
    username: me ? me.username : '',
    userId: me ? me.id : '',
    page: String(req.headers.referer || '').slice(0, 200),
    ua: String(req.headers['user-agent'] || '').slice(0, 200),
    status: '待查看',
    createdAt: now,
    lastAt: now,
    thread: [{ from: 'user', fromName: me ? (me.nickname || me.username) : '', text, at: now, read: false }]
  };
  feedback.push(item);
  saveFeedback();
  if (feedback.length > 2000) { feedback = feedback.slice(-2000); saveFeedback(); } // 防止无限增长
  res.status(201).json({
    ok: true, id: item.id, token: item.token,
    message: me ? '收到啦，站长回复会推到右上角消息里' : '收到啦，之后在「我的反馈」里可以看回复'
  });
});

// 我的反馈（登录用户，换设备也能查到）
app.get('/api/me/feedback', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const peek = req.query.peek === '1';           // peek=1：只数未读，不标已读（悬浮球红点用）
  const mine = feedback.filter(f => f.userId && f.userId === user.id).sort(fbSort);
  let changed = 0;
  // 先把「有几条没看」算出来再标记，打开列表时还能看出哪条是新回复
  const items = mine.map(f => {
    const pub = fbPublic(f);
    if (!peek) changed += fbMarkReadByUser(f);
    return pub;
  });
  if (changed) saveFeedback();
  res.json({ items });
});

// 我的反馈（游客 / 换设备：凭本机留的 id + token 取回）
app.post('/api/feedback/mine', (req, res) => {
  const list = Array.isArray(req.body && req.body.items) ? req.body.items.slice(0, 30) : [];
  const peek = !!(req.body && req.body.peek);
  const picked = [];
  list.forEach(it => {
    const id = String((it && it.id) || '');
    const tk = String((it && it.token) || '');
    const f = feedback.find(x => x.id === id && x.token && x.token === tk);
    if (!f || picked.includes(f)) return;           // token 对不上就当没这条（删掉的反馈也会自然消失）
    picked.push(f);
  });
  picked.sort(fbSort);
  let changed = 0;
  const items = picked.map(f => {
    const pub = fbPublic(f);
    if (!peek) changed += fbMarkReadByUser(f);
    return pub;
  });
  if (changed) saveFeedback();
  res.json({ items });
});

// 用户继续回复（登录用户凭会话，游客凭 token）
app.post('/api/feedback/:id/reply', (req, res) => {
  const f = feedback.find(x => x.id === req.params.id);
  if (!f) return res.status(404).json({ error: '反馈不存在' });
  const user = currentUser(req);
  const token = String((req.body && req.body.token) || '');
  if (!(user && f.userId && f.userId === user.id) && !(f.token && token && f.token === token)) {
    return res.status(403).json({ error: '没有权限回复这条反馈' });
  }
  if (!rateLimit('fbreply:' + clientIp(req), 40, 3600000)) {
    return res.status(429).json({ error: '回复太频繁了，歇一会儿再试' });
  }
  const text = String((req.body && req.body.text) || '').trim().slice(0, 500);
  if (!text) return res.status(400).json({ error: '写点什么再发吧' });
  const now = new Date().toISOString();
  fbThread(f).push({ from: 'user', fromName: user ? (user.nickname || user.username) : '', text, at: now, read: false });
  f.status = '待查看';                            // 又有新消息了，后台重新亮起来
  f.lastAt = now;
  saveFeedback();
  res.json({ ok: true, thread: fbThread(f) });
});

// 用户侧：清空自己的行为流水（「我的浏览记录」那个按钮打这里）。
// 登录用户清 u:<id>；未登录网页靠前端带 vid（这串是本人浏览器里的随机标识，别人猜不到）。
// 只能清自己这一条，不能指定别人的键——所以不接受任意 personKey 入参。
app.post('/api/behavior/clear', (req, res) => {
  const body = req.body || {};
  if (!rateLimit('bhclear:' + clientIp(req), 10, 3600000)) {
    return res.status(429).json({ error: '操作太频繁了，过一会儿再试' });
  }
  const user = currentUser(req);
  let key = '';
  if (user && user.id) {
    key = 'u:' + user.id;
  } else {
    const vid = /^[A-Za-z0-9_-]{8,40}$/.test(String(body.vid || '')) ? String(body.vid) : '';
    if (vid) key = 'v:' + vid;
  }
  if (!key) return res.status(400).json({ error: '认不出这台设备，无法清除' });
  const out = behaviorClear(key);
  res.json({ ok: true, removed: out.removed });
});

