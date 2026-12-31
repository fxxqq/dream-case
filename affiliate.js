// ---------- 推广联盟 · 现金返现（2026-12-10 站长定）----------
// 口径（站长 12-10 逐条拍板）：
//   1. 只做一级返佣：A 邀请 B，B 充值消费 → A 拿返现；不向上递归（多级踩传销红线）。
//   2. 返现基数 = 充值实付金额（分），返现比例 30%（AFFILIATE_RATE）。
//   3. 只认注册后 365 天内的充值消费；归属取被邀请人身上的 invitedBy（注册时绑定，见 server.js creditShareRegister）。
//   4. 冷静期 30 天：支付成功后记 pending，满 30 天且订单未退款 → available 可提现。
//   5. 提现门槛累计满 ¥5（500 分）才能申请；申请填「支付宝账号 + 真实姓名」（12-10 定 ¥30，12-29 下调为 ¥5）。
//   6. 人工审核 + 站长手动转账（不接支付宝转账接口，绕开个人主体拿不到 fund.trans 资质的问题）。
//   7. 订单退款 → 对应返现作废（void）；已打款后才退款的打 voidAfterPaid 标记，人工追偿。
// 边界：
//   - 返现是【现金账】，和灯火账彻底分家：不走 addPoints，不动灯火余额、分享达人榜。
//   - 幂等键 = 订单号，一个订单只返一次；两个支付通道（支付宝 / 微信虚拟支付）都记。
//   - 钱的事同步落盘，不做 debounce 合并写（同 xpayOrders / alipayOrders 口径）。
//   - 自买自刷不在系统侧硬拦（邀请人≠被邀请人已由 inviterOf 保证），靠提现人工审核兜底。
'use strict';

const crypto = require('crypto');

module.exports = { register };

const REBATE_FILE = 'affiliate-rebates.json';
const AFFILIATE_RATE = 0.30;                    // 返现 30%（站长 12-10 定）
const AFFILIATE_WINDOW_MS = 365 * 86400e3;     // 注册后 1 年内充值的消费才算
const AFFILIATE_COOLDOWN_MS = 30 * 86400e3;    // 冷静期 30 天（站长 12-10 定）
const AFFILIATE_MIN_WITHDRAW_FEN = 500;       // 满 ¥5 才能申请提现（12-10 定 ¥30，12-29 下调为 ¥5）
const WITHDRAW_STATUSES = ['available', 'rejected']; // 可提现池：可提 + 被驳回（驳回后允许改资料重提）

function register(deps) {
  const {
    app, readJSON, writeJSON, currentUser, requireUser, requireOwner,
    rateLimit, addNotice, users, inviterOf, displayNameOf, adminApiPermRegister,
    maskEmailView, avatarUrlOf, miniWorksOf, shareVisitsOf,
    // 2026-12-14：榜单名字和灯火达人榜共用 server.js 的 boardDisplayNameOf，别再各自拼一套
    boardDisplayNameOf,
  } = deps;

  // ---- 账本读写 ----
  let data = readJSON(REBATE_FILE, { records: [] });
  if (!data || !Array.isArray(data.records)) data = { records: [] };
  function save() {
    try { writeJSON(REBATE_FILE, data); }
    catch (e) { console.error('[affiliate save]', e && e.message); }
  }
  function recOf(id) { return data.records.find(r => r.id === id) || null; }
  function byOrder(orderNo) { return data.records.find(r => r.orderNo === String(orderNo || '')) || null; }

  // ---- 记账：支付发货成功后调用（订单号幂等）----
  // payerUid 充值人 / inviterUid 由 invitedBy 反查；只认注册后 1 年内。
  function record(payerUid, paidFen, orderNo, channel, productName) {
    orderNo = String(orderNo || '');
    if (!orderNo || !payerUid) return null;
    if (byOrder(orderNo)) return null;          // 幂等：一个订单只返一次
    const payer = users.find(u => u.id === payerUid);
    if (!payer) return null;
    const inviter = typeof inviterOf === 'function' ? inviterOf(payer) : null;
    if (!inviter || inviter.id === payerUid) return null;  // 无邀请人 / 自己邀请自己
    const regAt = Date.parse(payer.createdAt || 0);
    const now = Date.now();
    // 1 年窗口：拿不到注册时间的老账号保守不记（无法确认在窗口内）
    if (!regAt || now - regAt > AFFILIATE_WINDOW_MS) return null;
    const fen = Math.floor((Number(paidFen) || 0) * AFFILIATE_RATE);
    if (fen <= 0) return null;
    const rec = {
      id: 'rb' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex'),
      orderNo, channel: String(channel || ''),
      payerUid, payerName: displayNameOf ? displayNameOf(payer.username) : payer.username,
      inviterUid: inviter.id, inviterName: displayNameOf ? displayNameOf(inviter.username) : inviter.username,
      paidFen: Number(paidFen), rebateFen: fen,
      productName: String(productName || ''),
      status: 'pending',
      createdAt: now,
      availableAt: now + AFFILIATE_COOLDOWN_MS,
      withdrawId: '',
      withdraw: null,
    };
    data.records.push(rec);
    save();                                     // 当场到账的钱，同步落盘，别等巡检
    addNotice(inviter.id, {
      kind: 'points',
      title: '推广返现已记账',
      text: `你邀请的 @${payer.username} 充值了 ¥${(Number(paidFen) / 100).toFixed(2)}，按 30% 返现 ¥${(fen / 100).toFixed(2)} 已记账。${AFFILIATE_COOLDOWN_MS / 86400e3} 天冷静期后可申请提现。`,
    });
    return rec;
  }

  // ---- 退款作废：订单退款成功处调用 ----
  function voidForOrder(orderNo) {
    const rec = byOrder(orderNo);
    if (!rec || rec.status === 'void') return;
    const wasPaid = rec.status === 'paid';
    rec.status = 'void';
    rec.voidAt = Date.now();
    rec.voidAfterPaid = wasPaid;                 // 已打款才退款：钱追不回，人工追偿
    save();
  }

  // ---- 冷静期巡检：pending 满 30 天 → available ----
  function sweep() {
    const now = Date.now();
    let changed = false;
    for (const r of data.records) {
      if (r.status === 'pending' && now >= (r.availableAt || 0)) {
        r.status = 'available'; r.availableAtDone = now; changed = true;
      }
    }
    if (changed) save();
  }
  sweep();                                       // 启动先跑一次，接住停机期间到期的
  if (typeof setInterval === 'function') {
    setInterval(sweep, 5 * 60 * 1000).unref?.();
  }

  // ---- 用户侧聚合 ----
  function sumOf(uid, statuses) {
    return data.records.filter(r => r.inviterUid === uid && statuses.includes(r.status))
      .reduce((s, r) => s + Math.max(0, (Number(r.rebateFen) || 0) - (Number(r.usedFen) || 0)), 0);
  }
  // 2026-12-29 站长：统一「我的余额」后，过了冷静期的返佣也能直接用来点亮 / 买灯火。
  // 只扣 available / rejected 池（pending 冷静期内仍冻结，防退款套利），按可用余量逐笔扣，
  // 记 usedFen 不改原始 rebateFen（后台对账仍看得到原始返现额）；扣满即标 spent，
  // 自动退出 /api/me/affiliate/withdraw 的可提现池，一笔钱不会提两次。
  function consumeAvailable(uid, fen, ref) {
    fen = Math.max(0, Math.round(Number(fen) || 0));
    if (!uid || fen <= 0) return 0;
    sweep();
    const pool = data.records
      .filter(r => r.inviterUid === uid && WITHDRAW_STATUSES.includes(r.status))
      .sort((a, b) => (a.availableAtDone || a.createdAt || 0) - (b.availableAtDone || b.createdAt || 0));
    let left = fen;
    for (const r of pool) {
      if (left <= 0) break;
      const free = Math.max(0, (Number(r.rebateFen) || 0) - (Number(r.usedFen) || 0));
      const take = Math.min(free, left);
      if (take <= 0) continue;
      r.usedFen = (Number(r.usedFen) || 0) + take;
      if (r.usedFen >= (Number(r.rebateFen) || 0)) {
        r.status = 'spent';
        r.spentAt = Date.now();
        r.spendRef = String(ref || '');
      }
      left -= take;
    }
    const used = fen - left;
    if (used > 0) save();
    return used;
  }
  // 2026-12-31：统一余额消费失败时原路退回（AI 工作台用）。只退 ref 对应且仍记在
  // usedFen 里的部分；已提现 / 已过账的不动。退回后恢复 available，防止重复消费同一笔钱。
  function refundConsumed(uid, fen, ref) {
    fen = Math.max(0, Math.round(Number(fen) || 0));
    if (!uid || fen <= 0 || !ref) return 0;
    let left = fen;
    const rows = data.records
      .filter(r => r.inviterUid === uid && r.spendRef === String(ref))
      .sort((a, b) => (b.spentAt || 0) - (a.spentAt || 0));
    for (const r of rows) {
      if (left <= 0) break;
      const back = Math.min(Number(r.usedFen) || 0, left);
      if (back <= 0) continue;
      r.usedFen = Math.max(0, (Number(r.usedFen) || 0) - back);
      if (r.status === 'spent' && r.usedFen < (Number(r.rebateFen) || 0)) {
        r.status = 'available';
        delete r.spentAt;
        delete r.spendRef;
      }
      left -= back;
    }
    const used = fen - left;
    if (used > 0) save();
    return used;
  }

  // 2026-12-29：统一余额提现（充值 + 返佣 + 鸡腿）由钱包提现单（/api/me/wallet/withdraw）一次性提走，
  // 返佣部分在这里按可用余量锁进 requested（withdrawId = 钱包提现单号、withdraw.wallet=true），
  // 结算由钱包提现审核统一调 settleWalletWithdraw，返佣审核台不再重复列出/审核这类单。
  function lockForWalletWithdraw(uid, fen, withdrawId, account) {
    fen = Math.max(0, Math.round(Number(fen) || 0));
    if (!uid || fen <= 0 || !withdrawId) return 0;
    sweep();
    const pool = data.records
      .filter(r => r.inviterUid === uid && WITHDRAW_STATUSES.includes(r.status))
      .sort((a, b) => (a.availableAtDone || a.createdAt || 0) - (b.availableAtDone || b.createdAt || 0));
    let left = fen;
    const at = Date.now();
    for (const r of pool) {
      if (left <= 0) break;
      const free = Math.max(0, (Number(r.rebateFen) || 0) - (Number(r.usedFen) || 0));
      const take = Math.min(free, left);
      if (take <= 0) continue;
      r.status = 'requested';
      r.withdrawId = withdrawId;
      r.withdraw = {
        alipayAccount: String((account && account.alipayAccount) || ''),
        realName: String((account && account.realName) || ''),
        requestedAt: at, requestedFen: take, wallet: true,
      };
      left -= take;
    }
    if (left < fen) save();
    return fen - left;
  }
  function settleWalletWithdraw(withdrawId, action, note, proof) {
    const group = data.records.filter(r => r.withdrawId === withdrawId && r.status === 'requested');
    if (!group.length) return 0;
    const at = Date.now();
    for (const r of group) {
      if (!r.withdraw) r.withdraw = {};
      r.withdraw.reviewedAt = at;
      if (note) r.withdraw.reviewNote = String(note).slice(0, 200);
      if (proof) r.withdraw.proof = String(proof).slice(0, 200);
      if (action === 'paid') { r.status = 'paid'; r.withdraw.paidAt = at; }
      else { r.status = 'rejected'; r.withdraw.rejectedAt = at; }
    }
    save();
    return group.reduce((s, r) => s + (Number(r.withdraw.requestedFen) || (Number(r.rebateFen) || 0)), 0);
  }
  function viewOf(uid) {
    const mine = data.records.filter(r => r.inviterUid === uid);
    // 作废订单不是收益：累计数、成员贡献和列表统计都把它排除，避免退款后账面还像赚过。
    const validMine = mine.filter(r => r.status !== 'void');
    const me = users.find(u => u.id === uid);
    const invited = users.filter(u => u && u.invitedBy === (me && me.username));
    const members = invited.map(u => {
      const own = validMine.filter(r => r.payerUid === u.id);
      const paidFen = own.reduce((s, r) => s + (Number(r.paidFen) || 0), 0);
      const rebateFen = own.reduce((s, r) => s + Math.max(0, (Number(r.rebateFen) || 0) - (Number(r.usedFen) || 0)), 0);
      const lastAt = own.reduce((at, r) => Math.max(at, Number(r.createdAt) || 0), 0);
      let emailMasked = '';
      // 联系方式只给邀请人看脱敏值，完整邮箱/手机号密文都不出接口。
      if (u.email && typeof maskEmailView === 'function') {
        try { emailMasked = maskEmailView(u.email); } catch { emailMasked = ''; }
      }
      // 成员作品缩略（2026-12-10 站长定）：卡片墙展示 TA 的作品，没有作品的走「去主页打个招呼」兜底。
      // 作品只取公开可见的前几件轻量字段，封面/标题/赞，绝不把整件作品数据下发。
      let works = [];
      if (typeof miniWorksOf === 'function') {
        try { works = miniWorksOf(u.id) || []; } catch { works = []; }
      }
      return {
        uid: u.id,
        username: u.username,
        displayName: displayNameOf ? displayNameOf(u.username) : (u.nickname || u.username),
        avatar: avatarUrlOf ? avatarUrlOf(u) : '',
        emailMasked,
        registeredAt: u.createdAt || '',
        lastActiveAt: u.lastActiveAt || '',
        paidFen,
        rebateFen,
        orderCount: own.length,
        lastRebateAt: lastAt || 0,
        works,
      };
    }).sort((a, b) => (Date.parse(b.registeredAt) || 0) - (Date.parse(a.registeredAt) || 0));
    const contributorCount = members.filter(m => m.orderCount > 0).length;
    return {
      pendingFen: sumOf(uid, ['pending']),
      availableFen: sumOf(uid, ['available', 'rejected']),
      requestedFen: sumOf(uid, ['requested']),
      paidFen: sumOf(uid, ['paid']),
      totalFen: validMine.reduce((s, r) => s + Math.max(0, (Number(r.rebateFen) || 0) - (Number(r.usedFen) || 0)), 0),
      spentFen: mine.reduce((s, r) => s + (Number(r.usedFen) || 0), 0),
      minWithdrawFen: AFFILIATE_MIN_WITHDRAW_FEN,
      rate: AFFILIATE_RATE,
      cooldownDays: AFFILIATE_COOLDOWN_MS / 86400e3,
      windowDays: AFFILIATE_WINDOW_MS / 86400e3,
      memberSummary: {
        invitedCount: members.length,
        contributorCount,
        paidFen: members.reduce((s, m) => s + m.paidFen, 0),
        rebateFen: members.reduce((s, m) => s + m.rebateFen, 0),
      },
      members,
      records: mine.slice().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 100),
    };
  }

  // ---- 全站邀请达人榜（2026-12-10 站长定）----
  // 口径：按「成功邀请注册人数」排名，同数按「产生返现的人数」排序。
  // 2026-12-11：每行同时给「邀请访问 / 邀请注册」两个数，访问取 share.json 累计数；排序口径不变。
  // 只露昵称/头像/人数，不露任何金额——钱是隐私，榜单只为激励大家邀请。未登录也能看。
  function leaderboardOf(viewerUid) {
    // invitedBy 记在被邀请人身上，值是邀请人的用户名，按它分组数人数。
    const byName = new Map(); // 邀请人用户名 -> 邀请注册数
    for (const u of users) {
      if (!u || !u.invitedBy) continue;
      byName.set(u.invitedBy, (byName.get(u.invitedBy) || 0) + 1);
    }
    // 产生返现的人数：按 inviterUid 聚合、payerUid 去重，作废订单不计。
    const contributors = new Map(); // inviterUid -> Set(payerUid)
    for (const r of data.records) {
      if (r.status === 'void' || !r.inviterUid || !r.payerUid) continue;
      let s = contributors.get(r.inviterUid);
      if (!s) { s = new Set(); contributors.set(r.inviterUid, s); }
      s.add(r.payerUid);
    }
    const rows = [];
    for (const [uname, cnt] of byName) {
      const inviter = users.find(x => x && x.username === uname);
      if (!inviter) continue;
      // 名字走 server.js 的 boardDisplayNameOf：昵称 > 站内账号名（与作品署名同源）> 用户+尾号，
      // 和灯火达人榜同一个函数，同一个人才不会一处叫「思绪到处飞」一处叫「用户xcs7」。
      // 账号名像邮箱/手机号时函数内部会自动退化成「用户+尾号」，公开接口不漏联系方式。
      const nameOf = typeof boardDisplayNameOf === 'function'
        ? boardDisplayNameOf
        : (x => (x.nickname || ('用户' + String(x.id || '').slice(-4))));
      rows.push({
        uid: inviter.id,
        displayName: nameOf(inviter),
        avatar: avatarUrlOf ? avatarUrlOf(inviter) : '',
        // 访问数取分享台账的 boardVisits 展示口径（有效分享访问 + 带 ref 扫码 + 外宣落地 + 注册兜底），
        // 只记展示不发灯火；2026-12-29 起替代原 visits，历史差值由 server.js fixInviteBoardVisits 折算补齐。
        visitCount: typeof shareVisitsOf === 'function' ? (Number(shareVisitsOf(inviter.id)) || 0) : 0,
        invitedCount: cnt,
        contributorCount: (contributors.get(inviter.id) || new Set()).size,
      });
    }
    rows.sort((a, b) => b.invitedCount - a.invitedCount || b.contributorCount - a.contributorCount || String(a.uid).localeCompare(String(b.uid)));
    const list = rows.slice(0, 10).map((r, i) => ({ ...r, rank: i + 1 }));
    let mine = null;
    if (viewerUid) {
      const idx = rows.findIndex(r => r.uid === viewerUid);
      if (idx >= 0) mine = { ...rows[idx], rank: idx + 1 };
    }
    return { list, mine, total: rows.length };
  }

  // ================= 用户接口 =================
  app.get('/api/me/affiliate', (req, res) => {
    const user = currentUser(req);
    if (!user) return res.status(401).json({ error: '请先登录' });
    res.json({ ok: true, data: viewOf(user.id) });
  });

  // 全站邀请达人榜（公开可看，隐私只露昵称头像与人数）
  app.get('/api/affiliate/leaderboard', (req, res) => {
    const user = currentUser(req);
    res.json({ ok: true, data: leaderboardOf(user && user.id) });
  });

  // 申请提现：把可提现池内全部记录归入同一笔申请（一个用户同时只有一笔待审）
  app.post('/api/me/affiliate/withdraw', (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    if (!rateLimit('affiliate:withdraw:' + user.id, 5, 60000)) {
      return res.status(429).json({ error: '操作太频繁，稍等一下' });
    }
    const b = req.body || {};
    const alipayAccount = String(b.alipayAccount || '').trim();
    const realName = String(b.realName || '').trim();
    if (!alipayAccount || !realName) {
      return res.status(400).json({ error: '请填写支付宝账号和真实姓名' });
    }
    if (alipayAccount.length > 120 || realName.length > 40) {
      return res.status(400).json({ error: '账号或姓名太长' });
    }
    if (data.records.some(r => r.inviterUid === user.id && r.status === 'requested')) {
      return res.status(400).json({ error: '你已有一笔提现申请在审核中，请等审核完成再申请' });
    }
    const pool = data.records.filter(r => r.inviterUid === user.id && WITHDRAW_STATUSES.includes(r.status));
    const freeOf = r => Math.max(0, (Number(r.rebateFen) || 0) - (Number(r.usedFen) || 0));
    const fen = pool.reduce((s, r) => s + freeOf(r), 0);
    if (fen < AFFILIATE_MIN_WITHDRAW_FEN) {
      return res.status(400).json({ error: `可提现金额需满 ¥${(AFFILIATE_MIN_WITHDRAW_FEN / 100).toFixed(0)}，当前 ¥${(fen / 100).toFixed(2)}` });
    }
    const withdrawId = 'wd' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
    const at = Date.now();
    for (const r of pool) {
      r.status = 'requested';
      r.withdrawId = withdrawId;
      r.withdraw = { alipayAccount, realName, requestedAt: at, requestedFen: freeOf(r) };
    }
    save();
    addNotice(user.id, {
      kind: 'points',
      title: '提现申请已提交',
      text: `¥${(fen / 100).toFixed(2)} 返现提现申请已提交（支付宝 ${alipayAccount}）。站长核对实名后人工转账，到账会在这里通知你。`,
    });
    res.json({ ok: true, fen, withdrawId, data: viewOf(user.id) });
  });

  // ================= 后台接口（站长专属）=================
  app.get('/api/admin/affiliate-rebates', requireOwner, (req, res) => {
    sweep();
    const status = String(req.query.status || '');
    // 钱包统一提现锁住的返佣（withdraw.wallet）走「余额提现审核」，这里不重复列、不重复计
    let list = data.records.filter(r => !(r.status === 'requested' && r.withdraw && r.withdraw.wallet));
    if (status) list = list.filter(r => r.status === status);
    list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    const sum = { all: list.length, pending: 0, available: 0, requested: 0, paid: 0, rejected: 0, void: 0, fen: 0 };
    for (const r of list) { sum[r.status] = (sum[r.status] || 0) + 1; sum.fen += (Number(r.rebateFen) || 0); }
    res.json({ records: list.slice(0, 500), sum, config: {
      rate: AFFILIATE_RATE, cooldownDays: AFFILIATE_COOLDOWN_MS / 86400e3,
      minWithdrawFen: AFFILIATE_MIN_WITHDRAW_FEN, windowDays: AFFILIATE_WINDOW_MS / 86400e3,
    } });
  });

  // 审核：按 withdrawId 整批通过 / 驳回
  app.post('/api/admin/affiliate-rebates/review', requireOwner, (req, res) => {
    const b = req.body || {};
    const withdrawId = String(b.withdrawId || '').trim();
    const action = String(b.action || '');
    if (!withdrawId) return res.status(400).json({ error: '缺少提现单号' });
    if (!['paid', 'rejected'].includes(action)) return res.status(400).json({ error: '未知操作' });
    const anyRec = data.records.find(r => r.withdrawId === withdrawId && r.withdraw && r.withdraw.wallet);
    if (anyRec) return res.status(400).json({ error: '这笔属于余额统一提现，请在「余额提现审核」里处理' });
    const group = data.records.filter(r => r.withdrawId === withdrawId && r.status === 'requested');
    if (!group.length) return res.status(400).json({ error: '找不到待审核的提现申请' });
    const note = String(b.note || '').slice(0, 200);
    const proof = String(b.proof || '').slice(0, 200);
    const at = Date.now();
    const fen = group.reduce((s, r) => s + (Number(r.withdraw && r.withdraw.requestedFen) || (Number(r.rebateFen) || 0)), 0);
    for (const r of group) {
      if (!r.withdraw) r.withdraw = {};
      r.withdraw.reviewedAt = at;
      r.withdraw.reviewNote = note;
      r.withdraw.proof = proof;
      if (action === 'paid') { r.status = 'paid'; r.withdraw.paidAt = at; }
      else { r.status = 'rejected'; r.withdraw.rejectedAt = at; }
    }
    save();
    const uid = group[0].inviterUid;
    addNotice(uid, action === 'paid'
      ? { kind: 'points', title: '返现提现已打款', text: `你的返现提现 ¥${(fen / 100).toFixed(2)} 已由站长人工转入支付宝 ${group[0].withdraw.alipayAccount}，请查收。${note ? '说明：' + note : ''}` }
      : { kind: 'points', title: '返现提现未通过', text: `你的返现提现 ¥${(fen / 100).toFixed(2)} 未通过审核${note ? '：' + note : ''}。金额已退回可提现，可修改支付宝账号后重新申请。` });
    res.json({ ok: true, action, fen, count: group.length });
  });

  if (typeof adminApiPermRegister === 'function') adminApiPermRegister('affiliate-rebates', 'promote');

  return { record, voidForOrder, sweep, viewOf, consumeAvailable, refundConsumed, lockForWalletWithdraw, settleWalletWithdraw };
}
