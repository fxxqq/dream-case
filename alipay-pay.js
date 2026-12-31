// ---------- 支付宝 AI 网页应用收款（/alipay/*）：独立模块，依赖注入，不改既有微信 xpay ----------
// 接入产品：AI 网页应用收款（alipay.trade.page.pay），接口固定、沙箱与生产同一套校验控制流。
// 边界：
//   1. 只在用户确认的目标项目内新增路由和 alipay-orders.json，不碰 xpayOrders / XPAY_GOODS 的既有状态；
//   2. 配置优先读生产环境变量，其次读本轮脚本生成并已校验的 .alipay-sandbox.json（绝对路径，绝不依赖 cwd）；
//   3. 私钥按语言选字段：Node.js 用 PKCS#1 的 appPrivatePkcsKey，不做任何 PEM 头尾/编码加工；
//   4. 支付结果只认验签通过的异步通知或主动查询，同步回跳仅作结束提醒；
//   5. 生产 appId / 应用私钥 / 支付宝公钥必须由部署方配置，禁止写入源码或日志。
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const QRCode = require('qrcode');
const { AlipaySdk } = require('alipay-sdk');

module.exports = { register };

const SANDBOX_GATEWAY = 'https://openapi-sandbox.dl.alipaydev.com/gateway.do';
const PROD_GATEWAY = 'https://openapi.alipay.com/gateway.do';

// ---------- 支持作品（2026-12-23 站长）：作品详情页右栏「加鸡腿」与「点亮作品」 ----------
// 两个都是真金白银的支付宝收款，复用本模块的订单表（alipay-orders.json）、验签通知、主动查单、
// 退款与后台订单总表，只在订单上多两个 kind：
//   · light 点亮作品：¥1 挂首页「梦友推荐」1 天 / ¥10 挂 14 天。站长口径：全部上、不排队，
//     从付款成功起算；不进作者余额，算平台收入。下单不依赖支付宝「当面付」（该产品未开通），
//     改成站内自绘二维码 → 手机扫码打开 /alipay/support/:单号 落地页 → 自动 POST 跳支付宝收银台。
//   · tip 加鸡腿：¥1 / ¥5 / ¥10 / ¥20 请作者吃鸡腿，钱记进作者的「我的余额」；
//     作者可提现比例 95%（EGG_AUTHOR_RATE），另 5% 作为通道手续费（站长 12-24 定，原 50%）。
const LIGHT_PLANS = [
  { id: 'light-1', days: 1, priceFen: 100, name: '点亮 1 天', tag: '挂 1 天' },
  { id: 'light-14', days: 14, priceFen: 1000, name: '点亮 14 天', tag: '更划算' }
];
const LIGHT_DAY_MS = 86400e3;
const EGG_PRESETS_FEN = [100, 500, 1000, 2000];
const EGG_AUTHOR_RATE = 0.95;            // 作者可提现 95%，其余 5% 为通道手续费（站长 12-24 改，原 50%/50%）
const EGG_MIN_WITHDRAW_FEN = 500;        // 可提现余额满 ¥5 才能申请提现（12-24 从 ¥10 下调）
const EGG_WITHDRAWAL_FILE = 'egg-withdrawals.json';
// 2026-12-29 站长：统一「我的余额」——充值 + 邀请返佣 + 鸡腿收益进同一本可用余额，
// 点亮作品 / 买灯火包可直接用余额付，不用每次跳支付宝。
// 资金口径（12-29 站长二次拍板：充值只是不返佣，余额都能提现，三本账不串账）：
//   · 充值到账不记推广返现（用余额买灯火消费时才按消费记返现），余额可消费也可提现；
//   · 邀请返佣只认过 30 天冷静期的 available 池，消费即标记 spent，自动退出返佣提现池；
//   · 鸡腿收益仍是原 95% 净收入，可提现也可站内消费；
//   · 消费扣款顺序：充值 → 返佣 → 鸡腿；提现一次提走三部分（充值走 withdraw 流水，驳回退回）。
const RECHARGE_PRESETS_FEN = [100, 600, 3000, 10000];   // ¥1 / ¥6 / ¥30 / ¥100，与灯火包同档
const WALLET_LEDGER_FILE = 'wallet-ledger.json';

// 付款页 / 回跳页共用一套版式（2026-12-10 改版）：付款页跟小程序「灯火小铺」同款
// 头图 + 四档对比卡 + 明确付款按钮；回跳页沿用原来的轻量卡，不跟着加戏。
const ALIPAY_PAGE_CSS = `
<style>
.alipay-page,.alipay-return{max-width:880px;margin:0 auto;padding:28px 20px 40px}
.alipay-card{background:#fff;border:1px solid var(--tk90,#e8e8f0);border-radius:16px;padding:26px 28px;box-shadow:0 8px 30px rgba(60,50,110,.06)}
.alipay-hero{position:relative;overflow:hidden;margin:-6px -8px 16px;padding:20px 22px;border-radius:14px;background:linear-gradient(120deg,#453a96,#6752c7 55%,#b8782d);color:#fff}
.alipay-kicker{display:block;font-size:11px;letter-spacing:.5px;color:rgba(255,255,255,.78)}
.alipay-page h1{margin:6px 0 5px;font-size:24px;line-height:1.35;color:#fff}
.alipay-hero p{margin:0;font-size:13px;line-height:1.6;color:rgba(255,255,255,.85)}
.alipay-return h1{margin:0 0 8px;font-size:24px;line-height:1.35;color:var(--text,#26263a)}
.alipay-uses{display:flex;gap:8px;margin:0 0 16px}
.alipay-use{flex:1;padding:9px 6px;border:1px solid #ebeaf4;border-radius:10px;background:#fafaff;text-align:center;font-size:11.5px;color:#5f6478}
.alipay-use b{display:block;font-size:14px;color:#d48806}
.alipay-section-head{display:flex;align-items:baseline;justify-content:space-between;margin:0 2px 9px}
.alipay-section-head b{font-size:15px;color:var(--text,#26263a)}
.alipay-section-head span{font-size:11.5px;color:var(--muted,#6b6b80)}
.alipay-tip{margin:14px 0 0;font-size:12px;line-height:1.7;color:var(--muted,#6b6b80)}
.alipay-tip.alipay-legal{margin:7px 0 0}
.alipay-goods-row{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px}
.alipay-goods{display:flex;flex-direction:column;align-items:stretch;width:100%;padding:0;overflow:hidden;cursor:pointer;border-radius:14px;border:1.5px solid #f0dcb8;background:#fffdf7;color:var(--text,#26263a);text-align:left;transition:transform .15s,border-color .15s,box-shadow .15s}
.alipay-goods:hover,.alipay-goods.is-preset{transform:translateY(-2px);border-color:var(--primary,#6b5bd2);box-shadow:0 8px 22px rgba(107,91,210,.12)}
.alipay-goods-top{display:flex;align-items:center;gap:10px;padding:14px 14px 7px}
.alipay-goods-icon{width:42px;height:42px;flex:none;object-fit:contain;background:#fff3dc;border-radius:10px;padding:3px;box-sizing:border-box}
.alipay-goods-name{flex:1;min-width:0;font-size:13px;font-weight:600;line-height:1.45}
.alipay-goods-num{white-space:nowrap}
.alipay-goods-badge{display:inline-block;margin-left:5px;padding:1px 7px;border-radius:999px;background:#fff0d4;color:#a06a1e;font-size:10px;font-style:normal;font-weight:600;white-space:nowrap}
.alipay-goods-price{padding:0 14px 8px;font-size:22px;font-weight:700;color:#b8791f}
.alipay-goods-meta{display:flex;align-items:center;flex-wrap:wrap;gap:5px;margin:0 10px 10px;padding:7px 9px;border-radius:8px;background:#fff6e5;font-size:11px;font-style:normal}
.alipay-goods-meta b{color:#7a5218;font-weight:600}
.alipay-goods-meta i{color:#a68855;font-style:normal}
.alipay-goods-meta em{margin-left:auto;padding:1px 7px;border-radius:999px;background:#e9f6e6;color:#3c7a3c;font-size:10px;font-style:normal}
.alipay-goods-cta{display:block;margin:0 10px 10px;height:38px;line-height:38px;text-align:center;border-radius:9px;background:linear-gradient(90deg,#e6a23c,#cf7a13);color:#fff;font-size:13px;font-weight:600}
.alipay-msg{min-height:22px;margin-top:16px;font-size:13px;line-height:1.6;color:var(--danger,#e5484d)}
.alipay-state{display:flex;align-items:center;gap:14px;margin:22px 0 4px}
.alipay-spinner{width:26px;height:26px;flex:none;border-radius:50%;border:3px solid var(--tk90,#e8e8f0);border-top-color:var(--primary,#6b5bd2);animation:alipay-spin .8s linear infinite}
@keyframes alipay-spin{to{transform:rotate(360deg)}}
.alipay-return-msg{margin:0;font-size:14px;line-height:1.7;color:var(--text,#26263a)}
.alipay-return-actions{margin-top:24px;display:flex;gap:10px;flex-wrap:wrap}
.alipay-link{display:inline-flex;align-items:center;justify-content:center;padding:9px 18px;border-radius:999px;font-size:13px;text-decoration:none;color:var(--primary,#6b5bd2);border:1px solid var(--tk86,#ddd9f0);background:#fff}
.alipay-link:hover{background:var(--tk98,#f7f5ff)}
.alipay-done .alipay-spinner{position:relative;border-color:#12a05e;border-top-color:transparent;animation:none}
.alipay-done .alipay-spinner::after{content:'✓';position:absolute;inset:0;display:grid;place-items:center;color:#12a05e;font-weight:700}
#alipayFormBox{position:fixed;inset:0;background:#fff;z-index:9999;display:none}
@media(max-width:640px){.alipay-page,.alipay-return{padding:18px 14px 30px}.alipay-card{padding:20px 18px}.alipay-page h1,.alipay-return h1{font-size:20px}.alipay-goods-row{grid-template-columns:1fr}}
</style>
`;

function register(deps) {
  const {
    app, seo, shell, sendHtml,
    readJSON, writeJSON, currentUser, requireUser, requireOwner, isAdmin,
    rateLimit, clientIp, addPoints, addNotice, users, XPAY_GOODS,
    onAffiliateRecord, onAffiliateVoid,
  } = deps;
  // 2026-12-23 支持作品（点亮 / 鸡腿）新增依赖：查作品、公开判定、用户展示名、后台权限登记
  const getWork = typeof deps.getWork === 'function' ? deps.getWork : () => null;
  const isWorkPublic = typeof deps.isWorkPublic === 'function' ? deps.isWorkPublic : (w => !!w && (w.status || 'approved') === 'approved' && !w.hidden);
  const displayNameOf = typeof deps.displayNameOf === 'function' ? deps.displayNameOf : (u => (u && (u.nickname || u.username)) || '');
  const adminApiPermRegister = typeof deps.adminApiPermRegister === 'function' ? deps.adminApiPermRegister : null;
  const saveUsers = typeof deps.saveUsers === 'function' ? deps.saveUsers : () => {};
  // 2026-12-29：统一余额要扣「已过冷静期的邀请返佣」，由 affiliate.js 原子标记 spent
  const affiliateApi = deps.affiliateApi || null;
  // 2026-12-23：小程序虚拟支付那边的点亮单（xpay-orders.json）合并进在投列表，口径见 14-ads xpayActiveLights()
  const extraLights = typeof deps.extraLights === 'function' ? deps.extraLights : () => [];

  // ---- 配置加载：env > 受保护生产文件 > 本轮沙箱文件（绝对路径，不依赖 cwd） ----
  function readProtectedJson(name) {
    try { return JSON.parse(fs.readFileSync(path.join(__dirname, name), 'utf-8')); }
    catch (_) { return null; }
  }

  function loadAlipayConfig() {
    // 1) 生产环境变量（适合容器/CI 注入），三项齐全才走生产
    const prodAppId = String(process.env.ALIPAY_APP_ID || '').trim();
    const prodPrivate = String(process.env.ALIPAY_PRIVATE_KEY || '').trim();
    const prodPublic = String(process.env.ALIPAY_PUBLIC_KEY || '').trim();
    if (prodAppId && prodPrivate && prodPublic) {
      return {
        mode: 'prod',
        appId: prodAppId,
        privateKey: prodPrivate,
        alipayPublicKey: prodPublic,
        sellerId: String(process.env.ALIPAY_SELLER_ID || '').trim(),
        gateway: String(process.env.ALIPAY_GATEWAY || PROD_GATEWAY).trim(),
      };
    }

    // 2) 受保护的生产配置文件 .alipay-prod.json（600、gitignored，私钥由部署方自行填入）。
    //    私钥为空视为未完成，回退沙箱，绝不带着空私钥误启生产。
    const prodFile = readProtectedJson('.alipay-prod.json');
    if (prodFile && prodFile.appId && prodFile.appPrivatePkcsKey && prodFile.alipayPublicKey) {
      return {
        mode: 'prod',
        appId: String(prodFile.appId).trim(),
        privateKey: String(prodFile.appPrivatePkcsKey).trim(),
        alipayPublicKey: String(prodFile.alipayPublicKey).trim(),
        sellerId: String(prodFile.sellerId || '').trim(),
        gateway: String(prodFile.gateway || PROD_GATEWAY).trim(),
      };
    }

    // 3) 本轮已校验的沙箱配置
    const sandbox = readProtectedJson('.alipay-sandbox.json');
    const appEntry = sandbox && Array.isArray(sandbox.appIds) ? sandbox.appIds[0] : null;
    if (!appEntry || !appEntry.appId || !appEntry.appPrivatePkcsKey || !appEntry.alipayPublicKey) {
      return { mode: 'off' };
    }
    return {
      mode: 'sandbox',
      appId: appEntry.appId,
      // Node.js 非 Java：PKCS#1 私钥字段，原样使用，不加 PEM 头尾、不做格式转换
      privateKey: appEntry.appPrivatePkcsKey,
      alipayPublicKey: appEntry.alipayPublicKey,
      sellerId: String(appEntry.pid || '').trim(),
      gateway: SANDBOX_GATEWAY,
    };
  }

  // alipay-sdk 默认把私钥当 PKCS#1 包装；PKCS#8 私钥必须显式 keyType:'PKCS8'，
  // 否则签名无效（支付宝报 invalid-signature）。按私钥内容自动识别，两种格式都支持。
  function detectPrivateKeyType(privateKey) {
    const s = String(privateKey || '').trim();
    if (/BEGIN\s+RSA\s+PRIVATE\s+KEY/.test(s)) return 'PKCS1';
    if (/BEGIN\s+(?:ENCRYPTED\s+)?PRIVATE\s+KEY/.test(s)) return 'PKCS8';
    const b64 = s.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
    let der;
    try { der = Buffer.from(b64, 'base64'); } catch (_) { return ''; }
    // PKCS#8 含 rsaEncryption 算法标识：30 0D 06 09 2A 86 48 86 F7 0D 01 01 01
    const pkcs8Marker = Buffer.from([0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01]);
    if (der.includes(pkcs8Marker)) return 'PKCS8';
    // PKCS#1：SEQUENCE{ version 02 01 00, modulus 02 ... }
    if (der[0] === 0x30 && der[4] === 0x02 && der[5] === 0x01 && der[6] === 0x00 && der[7] === 0x02) return 'PKCS1';
    return ''; // 识别不了就交给 SDK 默认行为
  }

  let conf = loadAlipayConfig();
  const keyType = detectPrivateKeyType(conf.privateKey);
  let sdk = conf.mode === 'off' ? null : new AlipaySdk({
    appId: conf.appId,
    privateKey: conf.privateKey,
    ...(keyType ? { keyType } : {}),
    alipayPublicKey: conf.alipayPublicKey,
    gateway: conf.gateway,
    signType: 'RSA2',
  });

  function enabled() { return conf.mode !== 'off' && !!sdk; }

  // 2026-12-23 21:2x 站长令：功能上线并放开入口。
  // 默认开（网页端 + 小程序端共用这一个闸：supportOn() 关着时 /api/support/* 403、lightAdsFor 空、xpay lightGoods 空）。
  // 需要紧急收起时不用改代码：SUPPORT_PAY_ON=0 node server.js / pm2 restart ai-works --update-env 即可。
  const SUPPORT_PAY_ON = process.env.SUPPORT_PAY_ON !== '0';
  function supportOn() { return SUPPORT_PAY_ON && enabled(); }

  // 2026-12-25：其他支付通道（Waffo 国际卡）的已发货支持单来源。
  // 只并入「作者余额」与「首页梦友推荐点亮状态」的统一口径，不进支付宝订单表与验签流程。
  const supportOrderSources = [];
  function registerSupportOrdersSource(fn) {
    if (typeof fn === 'function' && supportOrderSources.indexOf(fn) < 0) supportOrderSources.push(fn);
  }
  function externalSupportOrders() {
    let out = [];
    for (const fn of supportOrderSources) {
      try { const list = fn(); if (Array.isArray(list)) out = out.concat(list); }
      catch (e) { console.error('[supportOrderSources]', e && e.message); }
    }
    return out;
  }

  // ---- 订单持久化：与 xpay 同样同步落盘，钱的事不做合并写 ----
  let alipayOrders = readJSON('alipay-orders.json', []);
  if (!Array.isArray(alipayOrders)) alipayOrders = [];
  function saveOrders() {
    try { writeJSON('alipay-orders.json', alipayOrders); }
    catch (e) { console.error('[saveAlipayOrders]', e && e.message); }
  }
  function findOrder(outTradeNo) {
    return alipayOrders.find(o => o.outTradeNo === String(outTradeNo || '')) || null;
  }

  // ---- 鸡腿收益提现申请：单独一本账，钱的事同步落盘（同 alipay-orders 口径） ----
  let eggWithdrawals = readJSON(EGG_WITHDRAWAL_FILE, []);
  if (!Array.isArray(eggWithdrawals)) eggWithdrawals = [];
  function saveWithdrawals() {
    try { writeJSON(EGG_WITHDRAWAL_FILE, eggWithdrawals); }
    catch (e) { console.error('[saveEggWithdrawals]', e && e.message); }
  }
  function ymt(fen) { return (Math.max(0, Math.round(Number(fen) || 0)) / 100).toFixed(2); }
  function lightPlanOf(id) { return LIGHT_PLANS.find(p => p.id === String(id || '')) || null; }
  function supportWork(workId) {
    const w = getWork(String(workId || ''));
    if (!w || !isWorkPublic(w)) return null;
    return w;
  }
  // 在投的点亮单（已付款发货、到期时间未到）：首页梦友推荐注入与详情页状态共用这一份口径
  function activeLights() {
    if (!supportOn()) return [];
    const now = Date.now();
    const out = [];
    for (const o of alipayOrders.concat(extraLights(), externalSupportOrders())) {
      if (!o || o.kind !== 'light' || o.status !== 'delivered' || !o.lightEndsAt || o.lightEndsAt <= now) continue;
      const w = getWork(o.workId);
      if (!w || !isWorkPublic(w)) continue;
      out.push({ outTradeNo: o.outTradeNo, workId: o.workId, lightEndsAt: o.lightEndsAt, days: o.days || 1, createdAt: o.createdAt || 0 });
    }
    return out;
  }
  function lightActiveOf(workId) {
    const now = Date.now();
    let hit = null;
    for (const o of alipayOrders.concat(extraLights(), externalSupportOrders())) {
      if (!o || o.kind !== 'light' || o.status !== 'delivered' || !o.lightEndsAt || o.lightEndsAt <= now) continue;
      if (o.workId !== workId) continue;
      if (!hit || (o.lightEndsAt || 0) > (hit.lightEndsAt || 0)) hit = o;
    }
    return hit;
  }
  function tipOrdersOf(authorId) {
    return alipayOrders.concat(externalSupportOrders()).filter(o => {
      if (!o || o.kind !== 'tip' || o.status !== 'delivered') return false;
      if (o.authorId) return o.authorId === authorId;
      const w = getWork(o.workId);
      return !!(w && w.userId === authorId);
    });
  }
  // ---- 统一余额流水（同步落盘，钱的事不做合并写）----
  // kind: recharge_in（支付宝充值到账）/ spend（余额消费：bucket=recharge|rebate|tip）
  let walletLedger = readJSON(WALLET_LEDGER_FILE, { entries: [] });
  if (!walletLedger || !Array.isArray(walletLedger.entries)) walletLedger = { entries: [] };
  function saveWalletLedger() {
    try { writeJSON(WALLET_LEDGER_FILE, walletLedger); }
    catch (e) { console.error('[saveWalletLedger]', e && e.message); }
  }
  function ledgerAdd(uid, kind, bucket, fen, ref, note) {
    walletLedger.entries.push({
      id: 'wl' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex'),
      uid, kind, bucket, fen: Math.max(0, Math.round(Number(fen) || 0)),
      ref: String(ref || ''), note: String(note || '').slice(0, 100), at: Date.now()
    });
    if (walletLedger.entries.length > 3000) walletLedger.entries = walletLedger.entries.slice(-3000);
    saveWalletLedger();
  }
  function ledgerSum(uid, kind, bucket) {
    return walletLedger.entries
      .filter(e => e && e.uid === uid && e.kind === kind && (!bucket || e.bucket === bucket))
      .reduce((s, e) => s + (Number(e.fen) || 0), 0);
  }
  function ledgerView(uid) {
    return walletLedger.entries.filter(e => e && e.uid === uid)
      .slice().sort((a, b) => (b.at || 0) - (a.at || 0)).slice(0, 60)
      .map(e => ({ id: e.id, kind: e.kind, bucket: e.bucket || '', fen: e.fen || 0, ref: e.ref || '', note: e.note || '', at: e.at || 0 }));
  }

  // 一笔提现单里鸡腿部分的金额（新单带 parts；老单全是鸡腿，按全额算）
  function tipPartOf(x) {
    if (!x) return 0;
    if (x.parts) return Math.max(0, Number(x.parts.tipFen) || 0);
    return Math.max(0, Number(x.amountFen) || 0);
  }
  // 鸡腿净收入可提现部分（= 到手 95% − 审核中 − 已打款 − 已用余额消费的鸡腿部分）
  function tipBalanceOf(uid) {
    const tips = tipOrdersOf(uid);
    const totalNetFen = tips.reduce((s, o) => s + (Number(o.authorNetFen) || 0), 0);
    const wds = eggWithdrawals.filter(x => x && x.uid === uid);
    const pendingFen = wds.filter(x => x.status === 'pending').reduce((s, x) => s + tipPartOf(x), 0);
    const paidFen = wds.filter(x => x.status === 'paid').reduce((s, x) => s + tipPartOf(x), 0);
    const spentFen = ledgerSum(uid, 'spend', 'tip');
    const refundFen = ledgerSum(uid, 'spend_back', 'tip');
    return Math.max(0, totalNetFen - pendingFen - paidFen - spentFen + refundFen);
  }

  // 充值余额：充值到账 − 余额消费 − 已提现（提现申请时即扣，驳回退回）
  function rechargeBalanceOf(uid) {
    return Math.max(0,
      ledgerSum(uid, 'recharge_in')
      - ledgerSum(uid, 'spend', 'recharge')
      - ledgerSum(uid, 'withdraw', 'recharge')
      + ledgerSum(uid, 'withdraw_back', 'recharge')
      + ledgerSum(uid, 'spend_back', 'recharge'));
  }

  // 统一「我的余额」：充值（不返佣）+ 已过冷静期返佣 + 鸡腿，三者都可消费、都可提现
  function balanceSummaryOf(user) {
    const uid = user && user.id;
    if (!uid) return { balanceFen: 0, rechargeFen: 0, tipFen: 0, rebateFen: 0, withdrawableFen: 0, rebatePendingFen: 0, spentFen: 0 };
    const rechargeFen = rechargeBalanceOf(uid);
    const tipFen = tipBalanceOf(uid);
    const aff = affiliateApi && typeof affiliateApi.viewOf === 'function' ? affiliateApi.viewOf(uid) : null;
    const rebateFen = aff ? (Number(aff.availableFen) || 0) : 0;
    const rebatePendingFen = aff ? (Number(aff.pendingFen) || 0) : 0;
    const spentFen = ledgerSum(uid, 'spend', 'recharge')
      + ledgerSum(uid, 'spend', 'tip')
      + (aff ? (Number(aff.spentFen) || 0) : 0);
    return {
      balanceFen: rechargeFen + tipFen + rebateFen,
      rechargeFen, tipFen, rebateFen,
      withdrawableFen: rechargeFen + tipFen + rebateFen,   // 充值不返佣即可，余额可提现（12-29 站长）
      rebatePendingFen, spentFen,
      rechargePresetsFen: RECHARGE_PRESETS_FEN
    };
  }

  // 原子扣款（同步无 await）：先花不可提现的充值，再花返佣，最后花鸡腿
  function chargeBalance(user, fen, ref, note) {
    fen = Math.round(Number(fen) || 0);
    if (fen <= 0) return { ok: false, error: '金额无效' };
    const s = balanceSummaryOf(user);
    if (s.balanceFen < fen) return { ok: false, error: '余额不足，还差 ¥' + ymt(fen - s.balanceFen) + '，可先充值' };
    let left = fen;
    const takeRecharge = Math.min(s.rechargeFen, left);
    if (takeRecharge > 0) { ledgerAdd(user.id, 'spend', 'recharge', takeRecharge, ref, note); left -= takeRecharge; }
    let takeRebate = 0;
    if (left > 0 && affiliateApi && typeof affiliateApi.consumeAvailable === 'function') {
      takeRebate = affiliateApi.consumeAvailable(user.id, left, ref);
      if (takeRebate > 0) { ledgerAdd(user.id, 'spend', 'rebate', takeRebate, ref, note); left -= takeRebate; }
    }
    const takeTip = Math.max(0, left);
    if (takeTip > 0) { ledgerAdd(user.id, 'spend', 'tip', takeTip, ref, note); left -= takeTip; }
    if (left > 0) return { ok: false, error: '余额扣减失败，请重试' };
    return { ok: true, detail: { recharge: takeRecharge, rebate: takeRebate, tip: takeTip } };
  }

  // 消费失败原路退回：recharge / tip 写 spend_back 流水；rebate 调 affiliate 的按 ref 退回。
  // ref 必须与 chargeBalance 时完全一致，否则不退款（防止串单）。
  function refundBalance(user, detail, ref, note) {
    if (!user || !detail || !ref) return { ok: false, error: '退款参数不完整' };
    let recharge = Math.max(0, Math.round(Number(detail.recharge) || 0));
    let rebate = Math.max(0, Math.round(Number(detail.rebate) || 0));
    let tip = Math.max(0, Math.round(Number(detail.tip) || 0));
    if (!recharge && !rebate && !tip) return { ok: true, detail: { recharge: 0, rebate: 0, tip: 0 } };
    if (recharge) ledgerAdd(user.id, 'spend_back', 'recharge', recharge, ref, note || '消费失败退回');
    if (tip) ledgerAdd(user.id, 'spend_back', 'tip', tip, ref, note || '消费失败退回');
    if (rebate && affiliateApi && typeof affiliateApi.refundConsumed === 'function') {
      const back = affiliateApi.refundConsumed(user.id, rebate, ref);
      if (back !== rebate) console.error('[refundBalance] 返佣退回不足', user.id, rebate, back, ref);
    }
    return { ok: true, detail: { recharge, rebate, tip } };
  }

  // 我的余额：统一现金账（充值 + 返佣 + 鸡腿）与鸡腿提现明细
  function walletViewOf(user) {
    const tips = tipOrdersOf(user.id).slice().sort((a, b) => (b.deliveredAt || 0) - (a.deliveredAt || 0));
    const totalGrossFen = tips.reduce((s, o) => s + (Number(o.priceFen) || 0), 0);
    const totalNetFen = tips.reduce((s, o) => s + (Number(o.authorNetFen) || 0), 0);
    const totalFeeFen = totalGrossFen - totalNetFen;
    const wds = eggWithdrawals.filter(x => x && x.uid === user.id).slice().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    const pendingFen = wds.filter(x => x.status === 'pending').reduce((s, x) => s + (Number(x.amountFen) || 0), 0);
    const paidFen = wds.filter(x => x.status === 'paid').reduce((s, x) => s + (Number(x.amountFen) || 0), 0);
    const availableFen = tipBalanceOf(user.id);
    const aff = affiliateApi && typeof affiliateApi.viewOf === 'function' ? affiliateApi.viewOf(user.id) : null;
    const bal = balanceSummaryOf(user);
    return {
      ok: true,
      balance: bal,
      affiliate: aff ? {
        availableFen: Number(aff.availableFen) || 0,
        pendingFen: Number(aff.pendingFen) || 0,
        paidFen: Number(aff.paidFen) || 0,
        spentFen: Number(aff.spentFen) || 0,
        totalFen: Number(aff.totalFen) || 0,
        minWithdrawFen: aff.minWithdrawFen
      } : null,
      ledger: ledgerView(user.id),
      summary: {
        totalGrossFen, totalNetFen, totalFeeFen, pendingFen, paidFen,
        availableFen: bal.withdrawableFen,   // 可提现合计 = 充值 + 返佣 + 鸡腿
        tipAvailableFen: availableFen,
        tipCount: tips.length, ratePct: Math.round(EGG_AUTHOR_RATE * 100), minWithdrawFen: EGG_MIN_WITHDRAW_FEN,
        acceptTips: !user.tipOptOut   // 作者可在余额页关掉「接收读者鸡腿打赏」（users.tipOptOut）
      },
      tips: tips.slice(0, 60).map(o => {
        const payer = o.uid ? users.find(u => u.id === o.uid) : null;
        return {
          id: o.outTradeNo, workId: o.workId || '', workTitle: o.workTitle || '',
          grossFen: o.priceFen || 0, netFen: o.authorNetFen || 0, feeFen: o.platformFeeFen || 0,
          at: o.deliveredAt || o.paidAt || o.createdAt || 0,
          from: payer ? (displayNameOf(payer.username) || payer.nickname || payer.username) : '一位读者'
        };
      }),
      withdrawals: wds.slice(0, 30).map(x => ({
        id: x.id, amountFen: x.amountFen, status: x.status, alipayAccount: x.alipayAccount || '',
        parts: x.parts || null,
        createdAt: x.createdAt || 0, reviewedAt: x.reviewedAt || 0, paidAt: x.paidAt || 0, note: x.note || ''
      }))
    };
  }

  // 售卖的仍是站内灯火包（与微信 xpay 同一套商品与价格，唯一价源 XPAY_GOODS）
  function payGoods() {
    return (XPAY_GOODS || []).filter(g => g && g.kind === 'lamp').map(g => ({
      id: g.id, name: g.name, desc: g.desc,
      priceFen: g.priceFen, lamps: g.lamps,
      amountText: (Number(g.priceFen) / 100).toFixed(2),
    }));
  }
  function goodOf(id) { return (XPAY_GOODS || []).find(g => g.id === String(id || '')) || null; }

  function amountOf(g) { return (Number(g.priceFen) / 100).toFixed(2); }

  // 点亮成功通知作者（支付宝扫码 / 余额支付共用同一套口径）
  function notifyLightDelivered(order) {
    try {
      const w = getWork(order.workId);
      const days = Math.max(1, Math.floor(Number(order.days) || 1));
      if (w && w.userId && users.some(u => u.id === w.userId)) {
        const endText = new Date((order.lightEndsAt || Date.now()) + 8 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
        const via = order.payMethod === 'balance' ? '用站内余额' : '通过支付宝';
        addNotice(w.userId, {
          kind: 'system', workId: w.id,
          title: '你的作品被点亮了',
          text: `有人${via}点亮了《${String(w.title || '').slice(0, 40)}》，作品会在首页「梦友推荐」展示 ${days} 天（至 ${endText}，北京时间）。`
        });
      }
    } catch (e) { console.error('[light notice]', e && e.message); }
  }
  // 充值到账（现金进统一余额，可消费也可提现；充值本身不返佣，站长 12-29 定）
  function deliverRecharge(order) {
    const at = Date.now();
    order.status = 'delivered';
    order.deliveredAt = at;
    delete order.lastError;
    saveOrders();
    ledgerAdd(order.uid, 'recharge_in', 'recharge', order.priceFen, order.outTradeNo, '支付宝充值');
    const user = users.find(u => u.id === order.uid);
    addNotice(order.uid, {
      kind: 'points',
      title: '充值已到账',
      text: `你充值了 ¥${ymt(order.priceFen)}，已计入「我的余额」，可直接用来点亮作品或购买灯火包，也可满 ¥${ymt(EGG_MIN_WITHDRAW_FEN)} 后申请提现（充值本身不参与邀请返现）。`
    });
    // 12-29 站长：充值只是不返佣，不再记推广返现（用余额买灯火时才按消费记返现，见 buy-lamps）
    return { ok: true, status: 'delivered', balance: balanceSummaryOf(user) };
  }

  // ---- 发货：幂等。只有 paid 才能发，delivered 直接返回 ----
  function deliverOrder(order) {
    if (order.status === 'delivered') return { ok: true, already: true };
    if (order.status !== 'paid') return { ok: false, error: '订单未支付' };
    if (order.kind === 'recharge') return deliverRecharge(order);
    // 点亮作品：从付款成功起算 N 天，记录到期时间；不涉及灯火，只通知作品作者
    if (order.kind === 'light') {
      const at = Date.now();
      const days = Math.max(1, Math.floor(Number(order.days) || 1));
      order.lightEndsAt = (Number(order.paidAt) || at) + days * LIGHT_DAY_MS;
      order.status = 'delivered';
      order.deliveredAt = at;
      delete order.lastError;
      saveOrders();
      notifyLightDelivered(order);
      return { ok: true, status: 'delivered', lightEndsAt: order.lightEndsAt };
    }
    // 加鸡腿：钱进作者「我的余额」，作者可提现 95%（authorNetFen 下单时按比例算好）；
    // 通知作品作者，也通知登录态下的打赏人（游客打赏没有账号可通知）
    if (order.kind === 'tip') {
      const at = Date.now();
      const gross = Math.max(0, Math.round(Number(order.priceFen) || 0));
      const net = Math.max(0, Math.round(typeof order.authorNetFen === 'number' ? order.authorNetFen : gross * EGG_AUTHOR_RATE));
      order.authorNetFen = net;
      order.platformFeeFen = gross - net;
      order.status = 'delivered';
      order.deliveredAt = at;
      delete order.lastError;
      saveOrders();
      try {
        const w = getWork(order.workId);
        const wt = String((w && w.title) || order.workTitle || '作品').slice(0, 40);
        if (w && w.userId && users.some(u => u.id === w.userId)) {
          addNotice(w.userId, {
            kind: 'system', workId: w.id,
            title: '收到一个鸡腿',
            text: `有人给《${wt}》加了个鸡腿（¥${ymt(gross)}）。按 ${Math.round(EGG_AUTHOR_RATE * 100)}% 提现比例，¥${ymt(net)} 已计入你的可提现余额，可在「我的 → 我的余额」查看并申请提现。`
          });
        }
        if (order.uid && users.some(u => u.id === order.uid)) {
          addNotice(order.uid, {
            kind: 'system', workId: w ? w.id : null,
            title: '鸡腿已送出',
            text: `你给《${wt}》加的鸡腿（¥${ymt(gross)}）已送到作者手里，谢谢你的支持。`
          });
        }
      } catch (e) { console.error('[tip notice]', e && e.message); }
      return { ok: true, status: 'delivered', authorNetFen: net };
    }
    const user = users.find(u => u.id === order.uid);
    if (!user) { order.lastError = '账号不存在'; saveOrders(); return { ok: false, error: order.lastError }; }
    const lamps = Math.max(1, Math.floor(Number(order.lamps) || 0));
    const points = addPoints(order.uid, lamps, 'alipay_lamp');
    order.status = 'delivered';
    order.deliveredAt = Date.now();
    order.points = points;
    delete order.lastError;
    saveOrders();
    addNotice(order.uid, {
      kind: 'points',
      title: '灯火包已到账',
      text: `你通过支付宝网页支付购买的「${order.subject}」已到账，${lamps} 盏灯火进了你的余额。支付宝订单号 ${order.outTradeNo}。`,
    });
    // 推广联盟返现：发货成功后记一笔（订单号幂等，现金账不走灯火账本）
    if (typeof onAffiliateRecord === 'function') {
      try { onAffiliateRecord(order); } catch (e) { console.error('[affiliate] 记返现失败：' + e.message); }
    }
    return { ok: true, status: 'delivered', points };
  }

  // ---- 交易查询结果统一映射：不把"调用成功"当"支付成功" ----
  function mapTradeStatus(result) {
    if (!result || result.code !== '10000') return 'UNKNOWN';
    // alipay-sdk 4.x 把响应键转成驼峰（tradeStatus），异步通知才是下划线（trade_status）。两边都要认。
    const st = result.tradeStatus || result.trade_status;
    return ({
      TRADE_SUCCESS: 'PAID',
      TRADE_FINISHED: 'PAID',
      WAIT_BUYER_PAY: 'PENDING',
      TRADE_CLOSED: 'CLOSED',
    })[st] || 'UNKNOWN';
  }

  // 主动查单：核对订单号 / 金额 / 支付宝 app_id 后，才标记 paid 并发货
  async function verifyAndSettle(order) {
    if (!enabled() || order.status === 'delivered') return mapTradeStatus(null);
    let result;
    try {
      result = await sdk.exec('alipay.trade.query', {
        bizContent: { out_trade_no: order.outTradeNo },
      });
    } catch (e) {
      order.lastError = 'query_failed';
      saveOrders();
      return 'UNKNOWN';
    }
    const state = mapTradeStatus(result);
    if (state === 'PAID') {
      const amountOk = result && amountEquals(order.amountText, result.totalAmount || result.total_amount);
      const resultAppId = result && (result.appId || result.app_id);
      const appOk = !resultAppId || resultAppId === conf.appId;
      if (amountOk && appOk && order.status !== 'paid' && order.status !== 'delivered') {
        order.status = 'paid';
        order.paidAt = Date.now();
        order.tradeNo = result.tradeNo || result.trade_no || '';
        delete order.lastError;
        saveOrders();
      }
      if (amountOk && appOk) deliverOrder(order);
    } else if (state === 'CLOSED' && order.status === 'pending') {
      order.status = 'closed';
      saveOrders();
    }
    return state;
  }

  // 金额用"元"两位小数字符串比较，不用浮点
  function amountEquals(a, b) {
    const norm = (v) => {
      const m = String(v == null ? '' : v).trim().match(/^(\d+)(?:\.(\d{1,2}))?$/);
      return m ? `${BigInt(m[1])}.${(m[2] || '').padEnd(2, '0')}` : null;
    };
    const x = norm(a), y = norm(b);
    return x !== null && x === y;
  }

  // ============ 路由 ============

  // 商品与开关：前端据此渲染现金区（未开通时整块隐藏，线上无感）
  app.get('/api/alipay/goods', (req, res) => {
    res.set('Cache-Control', 'no-cache');
    const user = currentUser(req);
    res.json({ enabled: enabled(), mode: conf.mode, goods: enabled() && user ? payGoods() : [] });
  });

  // 下单：登录用户，服务端按 productId 定价，返回支付表单 HTML
  app.post('/api/alipay/create', async (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    if (!enabled()) return res.status(400).json({ error: '支付宝网页支付还没开通' });
    if (!rateLimit('alipay:create:' + user.id, 6, 60000)) {
      return res.status(429).json({ error: '操作太频繁，稍等一下' });
    }
    const g = goodOf((req.body || {}).productId);
    if (!g || g.kind !== 'lamp') return res.status(400).json({ error: '没有这个套餐' });

    const outTradeNo = 'a' + Date.now().toString(36) + require('crypto').randomBytes(5).toString('hex');
    const order = {
      outTradeNo, uid: user.id, productId: g.id, kind: 'lamp',
      lamps: g.lamps, priceFen: g.priceFen, amountText: amountOf(g),
      subject: g.name, status: 'pending', createdAt: Date.now(),
      appId: conf.appId, sellerId: conf.sellerId,
    };
    alipayOrders.push(order);
    saveOrders();

    const requestOptions = {
      returnUrl: seo.baseUrl(req) + '/alipay/return',
      bizContent: {
        out_trade_no: outTradeNo,
        total_amount: amountOf(g),
        subject: g.name,
        product_code: 'FAST_INSTANT_TRADE_PAY',
      },
    };
    const notifyUrl = String(process.env.ALIPAY_NOTIFY_URL || '').trim();
    if (notifyUrl) requestOptions.notifyUrl = notifyUrl; // 没有公网通知地址就省略，靠主动查单兜底

    let paymentHtml;
    try {
      // 页面跳转类 API 必须用 pageExec + 'POST'，exec() 拿不到支付表单
      paymentHtml = sdk.pageExec('alipay.trade.page.pay', 'POST', requestOptions);
    } catch (e) {
      order.status = 'failed';
      order.lastError = 'pageExec_failed';
      saveOrders();
      return res.status(500).json({ error: '下单失败，请稍后重试' });
    }
    res.json({ ok: true, outTradeNo, paymentHtml, mode: conf.mode });
  });

  // 异步通知：支付宝 POST 表单，必须验签 + 校验订单/金额/归属 + 幂等，成功后回纯文本 success
  app.post('/api/alipay/notify', express.urlencoded({ extended: false }), async (req, res) => {
    if (!enabled()) return res.type('text/plain').send('fail');
    const params = Object.assign({}, req.body || {});
    try {
      // 用通知中的 app_id 选择本地配置，再用当前 SDK 验签
      if (params.app_id && params.app_id !== conf.appId) {
        return res.type('text/plain').send('fail');
      }
      if (typeof sdk.checkNotifySignV2 !== 'function') {
        return res.type('text/plain').send('fail');
      }
      if (!sdk.checkNotifySignV2(params)) {
        return res.type('text/plain').send('fail');
      }
      // 退款 / 关单 / 分账等事件不算付款成功
      if (params.out_biz_no || params.gmt_refund || params.refund_fee) {
        return res.type('text/plain').send('success');
      }
      const paid = params.trade_status === 'TRADE_SUCCESS' || params.trade_status === 'TRADE_FINISHED';
      if (!paid) return res.type('text/plain').send('success');

      const order = findOrder(params.out_trade_no);
      if (!order) return res.type('text/plain').send('fail');
      // app_id / 金额 / 卖家校验，预期值来自运行时配置，不从通知本身取
      const sellerOk = conf.sellerId
        ? (params.seller_id === conf.sellerId)
        : true;
      if (!amountEquals(order.amountText, params.total_amount) || !sellerOk) {
        return res.type('text/plain').send('fail');
      }
      // 幂等：notify_id + out_trade_no 已处理过就直接回 success
      if (order.status === 'delivered' || order.notifyId === params.notify_id) {
        return res.type('text/plain').send('success');
      }
      order.status = 'paid';
      order.paidAt = Date.now();
      order.tradeNo = params.trade_no || '';
      order.notifyId = params.notify_id || '';
      saveOrders();
      deliverOrder(order);
      return res.type('text/plain').send('success');
    } catch (_) {
      return res.type('text/plain').send('fail');
    }
  });

  // 前端确认：登录用户主动查单兜底（未收到异步通知时用），并据此发货
  app.post('/api/alipay/confirm', async (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    if (!enabled()) return res.status(400).json({ error: '支付宝网页支付还没开通' });
    const order = findOrder((req.body || {}).outTradeNo);
    if (!order || order.uid !== user.id) return res.status(404).json({ error: '订单不存在' });
    const state = await verifyAndSettle(order);
    res.json({ ok: true, status: order.status, tradeState: state });
  });

  // 订单查询（页面与客服排查用，仅本人或站长）
  app.get('/api/alipay/order/:outTradeNo', (req, res) => {
    const user = currentUser(req);
    const order = findOrder(req.params.outTradeNo);
    if (!order) return res.status(404).json({ error: '订单不存在' });
    const isOwner = (user && user.id === order.uid) || (typeof isAdmin === 'function' && isAdmin(req));
    if (!isOwner) return res.status(403).json({ error: '无权查看' });
    res.json({
      ok: true, outTradeNo: order.outTradeNo, status: order.status,
      subject: order.subject, amountText: order.amountText, lamps: order.lamps,
      paidAt: order.paidAt || null, deliveredAt: order.deliveredAt || null,
    });
  });

  // 退款（站长）：新退款用新 out_request_no，资金变化未明时用同一单号查退款确认
  app.post('/api/alipay/refund', requireOwner, async (req, res) => {
    if (!enabled()) return res.status(400).json({ error: '支付宝网页支付还没开通' });
    const body = req.body || {};
    const order = findOrder(body.outTradeNo);
    if (!order) return res.status(404).json({ error: '订单不存在' });
    if (order.status !== 'paid' && order.status !== 'delivered') {
      return res.status(400).json({ error: '订单未支付，不能退款' });
    }
    const refundAmount = String(body.refundAmount || order.amountText).trim();
    const outRequestNo = String(body.outRequestNo || ('r' + Date.now().toString(36) + require('crypto').randomBytes(4).toString('hex'))).trim();
    if (!amountEquals(refundAmount, order.amountText) && body.partial !== true) {
      return res.status(400).json({ error: '退款金额与订单金额不一致' });
    }
    try {
      const result = await sdk.exec('alipay.trade.refund', {
        bizContent: {
          out_trade_no: order.outTradeNo,
          refund_amount: refundAmount,
          refund_reason: String(body.reason || '正常退款').slice(0, 60),
          out_request_no: outRequestNo,
        },
      });
      const fundChange = result && (result.fundChange || result.fund_change);
      order.refunds = Array.isArray(order.refunds) ? order.refunds : [];
      order.refunds.push({ outRequestNo, refundAmount, fundChange, at: Date.now() });
      // 全额退款且资金已动（fundChange=Y）：状态置 refunded，已发货的灯火包同步扣回（与微信侧退款口径一致）
      const refundedNow = !!(result && result.code === '10000' && fundChange === 'Y' && amountEquals(refundAmount, order.amountText));
      let deducted = 0;
      if (refundedNow) {
        if (order.status === 'delivered' && order.kind === 'lamp') {
          deducted = Math.max(0, Math.floor(Number(order.lamps) || 0));
          if (deducted) addPoints(order.uid, -deducted, 'admin');
        }
        // 退款成功 → 对应推广返现作废（已打款的打标记供人工追偿）
        if (typeof onAffiliateVoid === 'function') {
          try { onAffiliateVoid(order); } catch (e) { console.error('[affiliate] 作废返现失败：' + e.message); }
        }
        order.status = 'refunded';
        order.refundedAt = Date.now();
        addNotice(order.uid, {
          kind: 'points',
          title: '订单已退款',
          text: `你的支付宝订单 ${order.outTradeNo}（¥${order.amountText}）已由站长退款，钱会原路退回你的支付宝。${deducted ? `同时扣回了这笔订单发放的 ${deducted} 盏灯火。` : ''}`,
        });
      }
      saveOrders();
      const needQuery = !result || result.code !== '10000' || fundChange !== 'Y';
      res.json({ ok: true, fundChange, needQuery, outRequestNo, deductedLamps: deducted });
    } catch (e) {
      res.status(500).json({ error: '退款请求失败', needQuery: true, outRequestNo });
    }
  });

  // 退款查询（站长）：refund_status=REFUND_SUCCESS 才算退款成功
  app.get('/api/alipay/refund-query', requireOwner, async (req, res) => {
    if (!enabled()) return res.status(400).json({ error: '支付宝网页支付还没开通' });
    const outRequestNo = String(req.query.outRequestNo || '').trim();
    const order = findOrder(req.query.outTradeNo);
    if (!outRequestNo || !order) return res.status(400).json({ error: '缺少退款单号' });
    try {
      const result = await sdk.exec('alipay.trade.fastpay.refund.query', {
        bizContent: { out_trade_no: order.outTradeNo, out_request_no: outRequestNo },
      });
      const refundStatus = result && (result.refundStatus || result.refund_status);
      res.json({ ok: true, refundStatus, success: !!refundStatus && refundStatus === 'REFUND_SUCCESS' });
    } catch (e) {
      res.status(500).json({ error: '退款查询失败' });
    }
  });

  // 关闭交易（站长）：仅未付款订单
  app.post('/api/alipay/close', requireOwner, async (req, res) => {
    if (!enabled()) return res.status(400).json({ error: '支付宝网页支付还没开通' });
    const order = findOrder((req.body || {}).outTradeNo);
    if (!order) return res.status(404).json({ error: '订单不存在' });
    if (order.status !== 'pending') return res.status(400).json({ error: '只有待支付订单能关闭' });
    try {
      const result = await sdk.exec('alipay.trade.close', {
        bizContent: { out_trade_no: order.outTradeNo },
      });
      if (result && result.code === '10000') { order.status = 'closed'; saveOrders(); }
      res.json({ ok: !!(result && result.code === '10000') });
    } catch (e) {
      res.status(500).json({ error: '关单失败' });
    }
  });

  // ---------- 后台订单总表（2026-11-25）：admin.html「支付订单」tab 的支付宝区块 ----------
  // 与微信 /api/admin/xpay-orders 同口径：列表 + 汇总磁贴，只站长能看。
  app.get('/api/admin/alipay-orders', requireOwner, (req, res) => {
    const list = alipayOrders.slice().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).map(o => {
      const u = users.find(x => x.id === o.uid);
      const refunds = Array.isArray(o.refunds) ? o.refunds : [];
      return {
        outTradeNo: o.outTradeNo, productId: o.productId, subject: o.subject,
        kind: o.kind || 'lamp', lamps: o.lamps || 0, priceFen: o.priceFen, amountText: o.amountText,
        payMethod: o.payMethod || 'alipay',   // 2026-12-29：balance=站内余额消费（不是新增现金收入，不重复计入 incomeFen）
        uid: o.uid, username: u ? (u.nickname || u.username) : (o.uid ? ('（' + o.uid + '）') : '游客（未登录）'),
        workId: o.workId || '', workTitle: o.workTitle || '', days: o.days || 0,
        authorNetFen: o.authorNetFen || 0, platformFeeFen: o.platformFeeFen || 0,
        lightEndsAt: o.lightEndsAt || 0,
        status: o.status, tradeNo: o.tradeNo || '',
        refunded: refunds.some(r => r && r.fundChange === 'Y'),
        lastError: o.lastError || '',
        createdAt: o.createdAt || 0, paidAt: o.paidAt || 0, deliveredAt: o.deliveredAt || 0,
      };
    });
    const sum = { all: list.length, pending: 0, paid: 0, delivered: 0, closed: 0, failed: 0, refunded: 0, incomeFen: 0, refundFen: 0, balancePayFen: 0, rechargeFen: 0 };
    for (const o of list) {
      sum[o.status] = (sum[o.status] || 0) + 1;
      if (o.status === 'paid' || o.status === 'delivered') {
        if (o.payMethod === 'balance') sum.balancePayFen += o.priceFen;
        else {
          sum.incomeFen += o.priceFen;
          if (o.kind === 'recharge') sum.rechargeFen += o.priceFen;
        }
      }
      if (o.status === 'refunded') sum.refundFen += o.priceFen;
    }
    res.json({ orders: list.slice(0, 200), sum, enabled: enabled(), mode: conf.mode });
  });

  // 核实补发（站长）：等价于用户点 confirm，但不需要用户在场。
  // 主动向支付宝查单，查到真实付款才标记 paid 并发货；deliverOrder 幂等，不会重复送灯。
  app.post('/api/admin/alipay-orders/verify', requireOwner, async (req, res) => {
    const order = findOrder((req.body || {}).outTradeNo);
    if (!order) return res.status(404).json({ error: '找不到这笔订单' });
    if (order.status === 'delivered') return res.json({ ok: true, status: 'delivered', note: '这单早已发货' });
    if (order.status !== 'pending' && order.status !== 'paid') {
      return res.status(400).json({ error: '只有待支付 / 已支付未发货的单能核实，当前状态 ' + order.status });
    }
    if (!enabled()) return res.status(400).json({ error: '支付宝支付未启用，无法向支付宝核实' });
    const state = await verifyAndSettle(order);
    if (order.status === 'delivered') return res.json({ ok: true, status: 'delivered', tradeState: state });
    return res.status(400).json({
      error: '支付宝侧不是已支付状态（' + state + '），不能发货',
      tradeState: state, status: order.status,
    });
  });

  // 付款页：选套餐 -> 下单 -> 渲染并自动提交支付宝表单（禁止 URL 直接跳转）
  app.get('/alipay/pay', (req, res) => {
    const base = seo.baseUrl(req);
    if (!enabled()) {
      const head = seo.head({ title: `支付宝支付未开通 - ${seo.SITE_NAME}`, canonical: base + '/alipay/pay', noindex: true, type: 'website' });
      return sendHtml(res, shell(head, '<div class="seo-wrap"><h1>支付宝网页支付还没开通</h1><p>请稍后再来。</p></div>'));
    }
    const headHtml = seo.head({
      title: `灯火小铺 · 支付宝付款 - ${seo.SITE_NAME}`,
      description: '用支付宝网页支付购买造梦橱窗灯火包，付款后灯火自动到账。',
      canonical: base + '/alipay/pay', noindex: true, type: 'website',
    });
    // 2026-12-10 改版：四档卡片和小程序同口径（单价 / 比首档省 / 真实最低单价徽标），
    // 只改展示，data-product / data-name / data-amount 与下单脚本一个不动。
    const list = payGoods().slice().sort((a, b) => (Number(a.priceFen) || 0) - (Number(b.priceFen) || 0));
    const units = list.map(g => (Number(g.lamps) > 0 ? (Number(g.priceFen) || 0) / Number(g.lamps) : 0));
    const baseUnit = units.length ? units[0] : 0;
    const minUnit = Math.min.apply(null, units.filter(n => n > 0).concat([Infinity]));
    const badgeById = { starter: '先试试', standard: '刚好够', premium: '多囤点', exclusive: '一次备足' };
    const comma = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    // 「1000 灯火」不能从中间断成「1000 灯 / 火」，数字和单位绑一块整体换行。
    const nameHtml = (n) => {
      const s = seo.esc(String(n || ''));
      const m = s.match(/^(.*?)(\d[\d,]*\s*灯火)$/);
      return m ? `${m[1]}<b class="alipay-goods-num">${m[2]}</b>` : s;
    };
    const goodsHtml = list.map((g, i) => {
      const unit = units[i];
      const unitYuan = unit / 100;
      const savePct = (baseUnit > 0 && unit > 0 && i > 0) ? Math.round((1 - unit / baseUnit) * 100) : 0;
      const badge = (minUnit !== Infinity && unit > 0 && unit === minUnit && list.length > 1) ? '单盏最低' : (badgeById[g.id] || '');
      const pid = seo.esc(g.id);
      return `
      <button type="button" class="alipay-goods" data-product="${pid}" data-name="${seo.esc(g.name)}" data-amount="${g.amountText}">
        <span class="alipay-goods-top">
          <img class="alipay-goods-icon" src="/lamp-packs/${pid}.png" alt="" />
          <span class="alipay-goods-name">${nameHtml(g.name)}${badge ? `<i class="alipay-goods-badge">${badge}</i>` : ''}</span>
        </span>
        <span class="alipay-goods-price">¥${g.amountText}</span>
        <span class="alipay-goods-meta">
          <b>${comma(Number(g.lamps) || 0)} 盏灯火</b><i>¥${unitYuan > 0 ? unitYuan.toFixed(3) : '0.000'}/盏</i>${savePct > 0 ? `<em>比首档省 ${savePct}%</em>` : ''}
        </span>
        <span class="alipay-goods-cta">用支付宝付款 ›</span>
      </button>`;
    }).join('');
    const block = `${ALIPAY_PAGE_CSS}<div id="seoContent" class="seo-wrap alipay-page">
      <div class="alipay-card">
        <div class="alipay-hero">
          <span class="alipay-kicker">灯火小铺 · 支付宝网页付款</span>
          <h1>点亮喜欢的作品</h1>
          <p>投推荐位、送作品、解锁付费内容都能用；付款后灯火立刻进站内余额。</p>
        </div>
        <div class="alipay-uses">
          <div class="alipay-use"><b>⚡</b>付款即到账</div>
          <div class="alipay-use"><b>✦</b>全站通用</div>
          <div class="alipay-use"><b>✓</b>官方支付</div>
        </div>
        <div class="alipay-section-head"><b>挑一包灯火</b><span>越往后，每盏越划算</span></div>
        <div class="alipay-goods-row">${goodsHtml}</div>
        <p class="alipay-tip">选择套餐后会直接打开这个档位的支付宝收银台，付款后灯火自动到账；微信扫码与支付宝两边同价。</p>
        <p class="alipay-tip alipay-legal">灯火为站内虚拟道具，不可提现、不可转让；除平台原因外不退款。</p>
        <div id="alipayMsg" class="alipay-msg" role="status"></div>
      </div>
    </div>
    <div id="alipayFormBox"></div>
    <script>
    (function(){
      var msg=document.getElementById('alipayMsg');
      var btns=Array.prototype.slice.call(document.querySelectorAll('.alipay-goods'));
      var preset=new URLSearchParams(location.search).get('product')||'';
      function pay(btn){
        msg.textContent='正在创建订单…';
        fetch('/api/alipay/create',{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({productId:btn.getAttribute('data-product')})})
        .then(function(r){return r.json().then(function(d){return {ok:r.ok,d:d};});})
        .then(function(x){
          if(!x.ok||!x.d.paymentHtml){msg.textContent=x.d.error||'下单失败';return;}
          var box=document.getElementById('alipayFormBox');
          box.innerHTML=x.d.paymentHtml;box.style.display='block';
          var form=box.querySelector('form');
          if(form){form.submit();}else{msg.textContent='支付表单异常';}
        }).catch(function(){msg.textContent='网络错误，请重试';});
      }
      btns.forEach(function(btn){
        btn.addEventListener('click',function(){pay(btn);});
      });
      if(preset){
        var hit=btns.filter(function(b){return b.getAttribute('data-product')===preset;})[0];
        if(hit){
          hit.classList.add('is-preset');
          // 从灯火包「支付宝付款」带档位进来，直接开对应档位收银台，不再让用户多点一次。
          // 先把参数从地址栏抹掉：取消支付返回时停在选档位页，不会反复自动跳。
          history.replaceState(null,'','/alipay/pay');
          msg.textContent='正在为你打开「'+hit.getAttribute('data-name')+'」的支付宝收银台…';
          pay(hit);
        }
      }
    })();
    </script>`;
    sendHtml(res, shell(headHtml, block));
  });

  // 同步回跳结果页：只显示"正在确认"，前端轮询查单；绝不信任同步参数判定支付成功
  app.get('/alipay/return', (req, res) => {
    const base = seo.baseUrl(req);
    const headHtml = seo.head({
      title: `支付结果确认 - ${seo.SITE_NAME}`,
      canonical: base + '/alipay/return', noindex: true, type: 'website',
    });
    const block = `${ALIPAY_PAGE_CSS}<div id="seoContent" class="seo-wrap alipay-return">
      <div class="alipay-card">
        <h1>正在确认支付结果</h1>
        <div class="alipay-state" id="alipayState">
          <span class="alipay-spinner"></span>
          <p id="alipayReturnMsg" class="alipay-return-msg" role="status">支付已提交，正在向支付宝核实，请稍候…</p>
        </div>
        <div class="alipay-return-actions">
          <a class="alipay-link" href="/promote">去推荐页看灯火</a>
          <a class="alipay-link" href="/">返回首页</a>
        </div>
      </div>
    </div>
    <script>
    (function(){
      var outTradeNo=new URLSearchParams(location.search).get('out_trade_no')||'';
      var msg=document.getElementById('alipayReturnMsg');
      var state=document.getElementById('alipayState');
      if(!outTradeNo){msg.textContent='没有订单号，请到推荐页或站内消息查看灯火是否到账。';return;}
      var tries=0;
      // 2026-12-23：支持作品（点亮 / 鸡腿）走 /api/support/confirm（游客也能确认）；灯火包老口径仍走 /api/alipay/confirm
      function confirmOnce(){
        return fetch('/api/support/confirm',{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({outTradeNo:outTradeNo})})
          .then(function(r){ if(r.status===404){ return fetch('/api/alipay/confirm',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({outTradeNo:outTradeNo})}); } return r; })
          .then(function(r){return r.json();});
      }
      function doneGo(url){ setTimeout(function(){location.replace(url);},2200); }
      function poll(){
        confirmOnce()
        .then(function(d){
          if(d.status==='delivered'){
            state.classList.add('alipay-done');
            if(d.kind==='light'){
              var days=Number(d.days)||1;
              msg.textContent='点亮成功！作品会在首页「梦友推荐」展示 '+days+' 天。2 秒后带你回到作品页…';
              doneGo(d.workId?('/w/'+encodeURIComponent(d.workId)):'/');
              return;
            }
            if(d.kind==='tip'){
              msg.textContent='鸡腿已送到，谢谢你的支持！2 秒后带你回到作品页…';
              doneGo(d.workId?('/w/'+encodeURIComponent(d.workId)):'/');
              return;
            }
            if(d.kind==='recharge'){
              msg.textContent='充值已到账！余额可用于点亮作品或购买灯火包，2 秒后带你回到我的余额…';
              doneGo('/wallet');
              return;
            }
            msg.textContent='支付成功，灯火已到账！2 秒后带你回到推荐页…';
            setTimeout(function(){location.replace('/promote');},2000);
            return;
          }
          if(d.status==='paid'){msg.textContent=(d.kind==='light'||d.kind==='tip')?'已支付，正在确认到账…':'已支付，正在把灯火送进你的余额…';}
          if(++tries<24){setTimeout(poll,1500);}
          else{msg.textContent='支付结果还在确认中，到账后会有站内消息。订单号：'+outTradeNo;}
        }).catch(function(){ if(++tries<24){setTimeout(poll,1500);} else{msg.textContent='暂时无法确认，请稍后到推荐页查看。订单号：'+outTradeNo;} });
      }
      poll();
    })();
    </script>`;
    sendHtml(res, shell(headHtml, block));
  });

  // ============ 支持作品（2026-12-23）：加鸡腿 / 点亮作品 ============
  // 商品：加鸡腿 ¥1/¥5/¥10/¥20（金额只能从预设里选，服务端定价）；点亮作品 ¥1/1天、¥10/14天。
  // 支付：本机商户未开通支付宝「当面付」，不做 precreate；改为站内生成二维码（指向 /alipay/support/:单号
  // 落地页），手机扫码打开后自动 POST 提交 alipay.trade.page.pay 表单跳到支付宝收银台；
  // 电脑上也可以直接点「打开支付宝收银台」在新标签提交同一份表单。支付结果只认验签 notify 或主动查单。
  function supportSubject(kind, w, days) {
    const t = String((w && w.title) || '作品').replace(/\s+/g, ' ').slice(0, 36);
    return kind === 'light' ? `点亮作品《${t}》· ${days}天` : `给《${t}》加鸡腿`;
  }
  function supportOrderView(o) {
    return {
      ok: true, outTradeNo: o.outTradeNo, status: o.status, kind: o.kind, workId: o.workId || '', workTitle: o.workTitle || '',
      days: o.days || 0, amountText: o.amountText || ymt(o.priceFen),
      lightEndsAt: o.lightEndsAt || 0, authorNetFen: o.authorNetFen || 0, platformFeeFen: o.platformFeeFen || 0,
      priceFen: o.priceFen || 0, payMethod: o.payMethod || 'alipay'
    };
  }
  function buildPagePayHtml(order, req) {
    const requestOptions = {
      returnUrl: seo.baseUrl(req) + '/alipay/return',
      bizContent: {
        out_trade_no: order.outTradeNo,
        total_amount: order.amountText,
        subject: order.subject,
        product_code: 'FAST_INSTANT_TRADE_PAY'
      }
    };
    const notifyUrl = String(process.env.ALIPAY_NOTIFY_URL || '').trim();
    if (notifyUrl) requestOptions.notifyUrl = notifyUrl;
    return sdk.pageExec('alipay.trade.page.pay', 'POST', requestOptions);
  }

  // 详情页右栏卡片用：两个档位、当前是否点亮中、作者本人还带余额摘要
  app.get('/api/support/info', (req, res) => {
    res.set('Cache-Control', 'no-cache');
    if (!supportOn()) return res.json({ ok: true, enabled: false });
    const w = supportWork(req.query.workId);
    if (!w) return res.json({ ok: false, error: '作品不存在或已下架' });
    const mine = lightActiveOf(w.id);
    const u = currentUser(req);
    const au = w.userId ? users.find(x => x && x.id === w.userId) : null;
    res.json({
      ok: true, enabled: enabled(), workId: w.id,
      light: {
        plans: LIGHT_PLANS.map(p => ({ id: p.id, days: p.days, amountText: ymt(p.priceFen), name: p.name, tag: p.tag })),
        active: mine ? { endsAt: mine.lightEndsAt, days: mine.days || 1, amountText: mine.amountText } : null
      },
      egg: {
        presets: EGG_PRESETS_FEN.map(fen => ({ fen, amountText: ymt(fen), netText: ymt(Math.floor(fen * EGG_AUTHOR_RATE)) })),
        ratePct: Math.round(EGG_AUTHOR_RATE * 100),
        minWithdrawFen: EGG_MIN_WITHDRAW_FEN,
        disabled: !!(au && au.tipOptOut)   // 作者关了打赏：作品页不再显示鸡腿按钮
      },
      wallet: (u && w.userId && w.userId === u.id) ? walletViewOf(u).summary : null,
      // 2026-12-29：登录用户的统一余额（点亮可直接用余额付），游客为 null
      balance: u ? balanceSummaryOf(u) : null
    });
  });

  // 下单：返回二维码（指向站内落地页）+ 收银台表单 HTML（电脑端直接打开用）
  app.post('/api/support/create', async (req, res) => {
    if (!supportOn()) return res.status(403).json({ error: '鸡腿打赏与点亮作品暂时关闭了，过会儿再试试' });
    if (!enabled()) return res.status(400).json({ error: '支付宝支付还没开通，请稍后再试' });
    if (!rateLimit('support:create:' + clientIp(req), 12, 60000)) return res.status(429).json({ error: '操作太频繁，稍等一下再试' });
    const b = req.body || {};
    const type = String(b.type || '');
    const w = supportWork(b.workId);
    if (!w) return res.status(400).json({ error: '作品不存在或已下架' });
    const user = currentUser(req);
    let kind, priceFen, days = 0, planId = '', subject, authorNetFen = 0, platformFeeFen = 0;
    if (type === 'light') {
      const p = lightPlanOf(b.planId);
      if (!p) return res.status(400).json({ error: '没有这个点亮档位' });
      kind = 'light'; planId = p.id; days = p.days; priceFen = p.priceFen;
      subject = supportSubject('light', w, days);
    } else if (type === 'egg') {
      const au = w.userId ? users.find(x => x && x.id === w.userId) : null;
      if (au && au.tipOptOut) return res.status(400).json({ error: '作者暂时关闭了打赏，换个方式支持 TA 吧' });
      const fen = Math.round(Number(b.amountFen));
      if (!EGG_PRESETS_FEN.includes(fen)) return res.status(400).json({ error: '请选择鸡腿金额' });
      kind = 'tip'; priceFen = fen;
      authorNetFen = Math.floor(fen * EGG_AUTHOR_RATE);
      platformFeeFen = fen - authorNetFen;
      subject = supportSubject('tip', w);
    } else {
      return res.status(400).json({ error: '未知的支持方式' });
    }
    const outTradeNo = 's' + Date.now().toString(36) + crypto.randomBytes(5).toString('hex');
    const order = {
      outTradeNo, uid: user ? user.id : '', kind,
      productId: kind === 'light' ? planId : ('egg-' + priceFen),
      workId: w.id, workTitle: String(w.title || '').slice(0, 60), authorId: w.userId || '',
      days, priceFen, amountText: ymt(priceFen), subject,
      authorNetFen, platformFeeFen,
      status: 'pending', createdAt: Date.now(), appId: conf.appId, sellerId: conf.sellerId
    };
    let qr = '', paymentHtml = '';
    try {
      const payUrl = seo.baseUrl(req) + '/alipay/support/' + outTradeNo;
      qr = await QRCode.toDataURL(payUrl, { errorCorrectionLevel: 'M', margin: 1, width: 300, color: { dark: '#1f1a44', light: '#ffffff' } });
      paymentHtml = buildPagePayHtml(order, req);
    } catch (e) {
      order.status = 'failed'; order.lastError = 'build_failed';
      alipayOrders.push(order); saveOrders();
      return res.status(500).json({ error: '下单失败，请稍后重试' });
    }
    alipayOrders.push(order);
    saveOrders();
    res.json(Object.assign(supportOrderView(order), { qr, paymentHtml, title: subject }));
  });

  // 二维码落地页：手机扫码打开 → 自动提交支付宝收银台表单（已发/已关单的给出明确提示）
  function supportLanding(req, res) {
    const order = findOrder(req.params.outTradeNo);
    if (!order || (order.kind !== 'light' && order.kind !== 'tip' && order.kind !== 'recharge')) return res.status(404).type('text/plain').send('订单不存在');
    if (order.status === 'delivered') return res.redirect(302, order.kind === 'recharge' ? '/wallet' : (order.workId ? ('/w/' + encodeURIComponent(order.workId)) : '/'));
    if (!enabled() || (order.status !== 'pending' && order.status !== 'paid')) return res.status(400).type('text/plain').send('订单已关闭，请回到作品页重新下单');
    let paymentHtml;
    try { paymentHtml = buildPagePayHtml(order, req); }
    catch (e) { return res.status(500).type('text/plain').send('下单失败，请回到作品页重试'); }
    const t = `支付宝付款 · ${order.subject} - ${seo.SITE_NAME}`;
    res.set('Cache-Control', 'no-store');
    res.type('html').send(`<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${seo.esc(t)}</title><style>
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#f6f4ff;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;color:#26263a}
.sp-box{text-align:center;padding:32px 24px}.sp-dot{width:34px;height:34px;margin:0 auto 14px;border-radius:50%;border:3px solid #e4dffa;border-top-color:#6b5bd2;animation:s .8s linear infinite}
@keyframes s{to{transform:rotate(360deg)}}.sp-t{margin:0 0 6px;font-size:16px;font-weight:600}.sp-s{margin:0;font-size:13px;color:#6b6b80}
</style></head><body><div class="sp-box"><div class="sp-dot"></div><p class="sp-t">正在打开支付宝收银台…</p><p class="sp-s">${seo.esc(order.subject)} · ¥${seo.esc(order.amountText)}</p></div>${paymentHtml}</body></html>`);
  }
  app.get('/alipay/support/:outTradeNo', supportLanding);
  app.get('/alipay/recharge/:outTradeNo', supportLanding);

  // 支持订单确认（游客可调：单号 64 位随机不可猜；只认主动查单结果，不信任前端报的“已付款”）
  // 2026-12-29：充值单也走这里确认（kind=recharge），返回最新余额供余额页/前端就地刷新
  app.post('/api/support/confirm', async (req, res) => {
    const no = String((req.body || {}).outTradeNo || '').trim();
    if (!no) return res.status(400).json({ error: '缺少订单号' });
    if (!rateLimit('support:confirm:' + clientIp(req), 150, 60000)) return res.status(429).json({ error: '操作太频繁，稍等一下' });
    const order = findOrder(no);
    if (!order || (order.kind !== 'light' && order.kind !== 'tip' && order.kind !== 'recharge')) return res.status(404).json({ error: '订单不存在' });
    if (!enabled()) return res.status(400).json({ error: '支付宝支付还没开通' });
    const state = await verifyAndSettle(order);
    const u = order.uid ? users.find(x => x && x.id === order.uid) : null;
    res.json(Object.assign(supportOrderView(order), { tradeState: state, balance: u ? balanceSummaryOf(u) : null }));
  });

  // ---------- 统一余额的消费与充值（2026-12-29） ----------
  // 充值：支付宝网页支付，固定档位（与灯火包同档 ¥1/¥6/¥30/¥100），到账进「我的余额」。
  // 口径（站长 12-29）：充值只是不返佣（不记推广返现），余额本身可消费也可提现。
  app.post('/api/me/wallet/recharge', async (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    if (!supportOn()) return res.status(403).json({ error: '充值功能暂时关闭了，过会儿再试试' });
    if (!rateLimit('wallet:recharge:' + user.id, 6, 60000)) return res.status(429).json({ error: '操作太频繁，稍等一下' });
    const fen = Math.round(Number((req.body || {}).amountFen));
    if (!RECHARGE_PRESETS_FEN.includes(fen)) return res.status(400).json({ error: '请选择充值档位' });
    const outTradeNo = 'r' + Date.now().toString(36) + crypto.randomBytes(5).toString('hex');
    const order = {
      outTradeNo, uid: user.id, kind: 'recharge', productId: 'recharge-' + fen,
      priceFen: fen, amountText: ymt(fen), subject: `余额充值 ¥${ymt(fen)}`,
      status: 'pending', createdAt: Date.now(), appId: conf.appId, sellerId: conf.sellerId
    };
    let qr = '', paymentHtml = '';
    try {
      const payUrl = seo.baseUrl(req) + '/alipay/recharge/' + outTradeNo;
      qr = await QRCode.toDataURL(payUrl, { errorCorrectionLevel: 'M', margin: 1, width: 300, color: { dark: '#1f1a44', light: '#ffffff' } });
      paymentHtml = buildPagePayHtml(order, req);
    } catch (e) {
      order.status = 'failed'; order.lastError = 'build_failed';
      alipayOrders.push(order); saveOrders();
      return res.status(500).json({ error: '下单失败，请稍后重试' });
    }
    alipayOrders.push(order);
    saveOrders();
    res.json({ ok: true, outTradeNo, priceFen: fen, amountText: ymt(fen), qr, paymentHtml, title: order.subject });
  });

  // 余额支付点亮作品：原子扣款 → 直接记一条已发货的 light 单（首页梦友推荐/详情状态/后台订单全自动复用）
  app.post('/api/support/pay-with-balance', (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    if (!supportOn()) return res.status(403).json({ error: '点亮功能暂时关闭了，过会儿再试试' });
    if (!rateLimit('support:balance:' + user.id, 20, 60000)) return res.status(429).json({ error: '操作太频繁，稍等一下' });
    const b = req.body || {};
    const w = supportWork(b.workId);
    if (!w) return res.status(400).json({ error: '作品不存在或已下架' });
    const p = lightPlanOf(b.planId);
    if (!p) return res.status(400).json({ error: '没有这个点亮档位' });
    const now = Date.now();
    const outTradeNo = 'sb' + now.toString(36) + crypto.randomBytes(5).toString('hex');
    const subject = supportSubject('light', w, p.days);
    const charged = chargeBalance(user, p.priceFen, outTradeNo, `${subject}（余额支付）`);
    if (!charged.ok) return res.status(400).json({ error: charged.error });
    const order = {
      outTradeNo, uid: user.id, kind: 'light', payMethod: 'balance',
      productId: p.id, workId: w.id, workTitle: String(w.title || '').slice(0, 60), authorId: w.userId || '',
      days: p.days, priceFen: p.priceFen, amountText: ymt(p.priceFen), subject,
      authorNetFen: 0, platformFeeFen: 0,
      status: 'delivered', createdAt: now, paidAt: now, deliveredAt: now,
      lightEndsAt: now + p.days * LIGHT_DAY_MS,
      payBuckets: charged.detail
    };
    alipayOrders.push(order);
    saveOrders();
    notifyLightDelivered(order);
    res.json(Object.assign(supportOrderView(order), {
      ok: true, payMethod: 'balance', balance: balanceSummaryOf(user)
    }));
  });

  // 余额购买灯火包：原子扣款 → 直接加灯火。返佣在「消费」这一步记（充值本身不返佣），
  // 与现金直接买灯火同一口径（按实付 30%、30 天冷静期），订单号幂等。
  app.post('/api/me/wallet/buy-lamps', (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    if (!supportOn()) return res.status(403).json({ error: '买灯火暂时关闭了，过会儿再试试' });
    if (!rateLimit('wallet:buylamps:' + user.id, 20, 60000)) return res.status(429).json({ error: '操作太频繁，稍等一下' });
    const g = goodOf((req.body || {}).productId);
    if (!g || g.kind !== 'lamp') return res.status(400).json({ error: '没有这个灯火包' });
    const now = Date.now();
    const outTradeNo = 'wb' + now.toString(36) + crypto.randomBytes(5).toString('hex');
    const charged = chargeBalance(user, g.priceFen, outTradeNo, `购买「${g.name}」（余额支付）`);
    if (!charged.ok) return res.status(400).json({ error: charged.error });
    const points = addPoints(user.id, g.lamps, 'wallet_lamp');
    const order = {
      outTradeNo, uid: user.id, kind: 'lamp', payMethod: 'balance', productId: g.id,
      lamps: g.lamps, priceFen: g.priceFen, amountText: ymt(g.priceFen), subject: g.name,
      status: 'delivered', createdAt: now, paidAt: now, deliveredAt: now, points,
      payBuckets: charged.detail
    };
    alipayOrders.push(order);
    saveOrders();
    if (affiliateApi && typeof affiliateApi.record === 'function') {
      try { affiliateApi.record(user.id, g.priceFen, outTradeNo, 'balance', `余额购买「${g.name}」`); }
      catch (e) { console.error('[affiliate] 余额买灯火记返现失败：' + e.message); }
    }
    addNotice(user.id, {
      kind: 'points', title: '灯火包已到账',
      text: `你用站内余额购买了「${g.name}」（¥${ymt(g.priceFen)}），${g.lamps} 盏灯火已到账，当前 ${points} 盏。`
    });
    res.json({ ok: true, outTradeNo, productId: g.id, lamps: g.lamps, priceFen: g.priceFen, points, balance: balanceSummaryOf(user) });
  });

  // ---------- 我的余额：鸡腿收益 + 提现申请（2026-12-23） ----------
  app.get('/api/me/wallet', (req, res) => {
    const user = currentUser(req);
    if (!user) return res.status(401).json({ error: '请先登录' });
    res.set('Cache-Control', 'no-store');
    if (!supportOn()) return res.status(403).json({ error: '「我的余额」暂时关闭了，过会儿再试试' });
    res.json(walletViewOf(user));
  });

  // 作者开关：是否接收读者「加鸡腿」打赏（默认接收，关掉后详情页不再显示鸡腿按钮，已收到的余额不受影响）
  app.post('/api/me/wallet/tips', (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    if (!supportOn()) return res.status(403).json({ error: '功能暂时关闭了，过会儿再试试' });
    const accept = !!(req.body && req.body.accept);
    if (accept) delete user.tipOptOut; else user.tipOptOut = true;
    saveUsers();
    res.json(Object.assign({ ok: true }, walletViewOf(user)));
  });

  // 申请提现：可提现余额（充值余额 + 邀请返佣 + 鸡腿收益）一次全额申请（人工审核 + 站长手动支付宝转账）
  app.post('/api/me/wallet/withdraw', (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    if (!supportOn()) return res.status(403).json({ error: '提现功能暂时关闭了' });
    if (!rateLimit('wallet:withdraw:' + user.id, 5, 60000)) return res.status(429).json({ error: '操作太频繁，稍等一下' });
    const b = req.body || {};
    const alipayAccount = String(b.alipayAccount || '').trim();
    const realName = String(b.realName || '').trim();
    if (!alipayAccount || !realName) return res.status(400).json({ error: '请填写支付宝账号和真实姓名' });
    if (alipayAccount.length > 120 || realName.length > 40) return res.status(400).json({ error: '账号或姓名太长' });
    if (eggWithdrawals.some(x => x && x.uid === user.id && x.status === 'pending')) {
      return res.status(400).json({ error: '你已有一笔提现申请在审核中，请等审核完成再申请' });
    }
    const bal = balanceSummaryOf(user);
    const takeRecharge = Math.max(0, Number(bal.rechargeFen) || 0);
    const takeTip = Math.max(0, Number(bal.tipFen) || 0);
    let takeRebate = 0;
    const totalEst = takeRecharge + takeTip + Math.max(0, Number(bal.rebateFen) || 0);
    if (totalEst < EGG_MIN_WITHDRAW_FEN) {
      return res.status(400).json({ error: `可提现余额满 ¥${(EGG_MIN_WITHDRAW_FEN / 100).toFixed(0)} 才能申请，当前 ¥${ymt(totalEst)}` });
    }
    const wdId = 'eg' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
    // 返佣部分：按可用余量锁进 requested（挂在这张钱包提现单下），审核通过/驳回由本站统一结算
    if (bal.rebateFen > 0 && affiliateApi && typeof affiliateApi.lockForWalletWithdraw === 'function') {
      takeRebate = affiliateApi.lockForWalletWithdraw(user.id, bal.rebateFen, wdId, { alipayAccount, realName });
    }
    const amountFen = takeRecharge + takeRebate + takeTip;
    if (amountFen < EGG_MIN_WITHDRAW_FEN) {
      // 返佣没锁上任何一笔（竞态）：不建单，什么都不扣
      return res.status(400).json({ error: `可提现余额满 ¥${(EGG_MIN_WITHDRAW_FEN / 100).toFixed(0)} 才能申请，当前 ¥${ymt(amountFen)}` });
    }
    // 充值余额：提现申请时立即从余额扣出（流水记 withdraw），驳回时退回（withdraw_back）
    if (takeRecharge > 0) ledgerAdd(user.id, 'withdraw', 'recharge', takeRecharge, wdId, '余额提现');
    // 鸡腿部分：由 pending 提现单自动冻结（tipBalanceOf 按 parts.tipFen 扣减）
    const wd = {
      id: wdId, uid: user.id, username: user.username, alipayAccount, realName,
      amountFen, parts: { rechargeFen: takeRecharge, rebateFen: takeRebate, tipFen: takeTip },
      status: 'pending', createdAt: Date.now()
    };
    eggWithdrawals.push(wd);
    saveWithdrawals();
    addNotice(user.id, {
      kind: 'system',
      title: '提现申请已提交',
      text: `¥${ymt(amountFen)} 余额提现申请已提交（支付宝 ${alipayAccount}）。站长核对实名后人工转账，到账会在这里通知你。`
    });
    res.json({ ok: true, id: wd.id, amountFen, parts: wd.parts, data: walletViewOf(user) });
  });

  // ---------- 后台：鸡腿提现审核（站长专属） ----------
  app.get('/api/admin/egg-withdrawals', requireOwner, (req, res) => {
    const list = eggWithdrawals.slice().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).map(x => {
      const u = users.find(y => y.id === x.uid);
      return Object.assign({}, x, { username: u ? (u.nickname || u.username) : (x.username || x.uid) });
    });
    const sum = { all: list.length, pending: 0, paid: 0, rejected: 0, pendingFen: 0, paidFen: 0, rejectedFen: 0 };
    for (const x of list) {
      sum[x.status] = (sum[x.status] || 0) + 1;
      if (x.status === 'pending') sum.pendingFen += x.amountFen || 0;
      if (x.status === 'paid') sum.paidFen += x.amountFen || 0;
      if (x.status === 'rejected') sum.rejectedFen += x.amountFen || 0;
    }
    const tips = alipayOrders.concat(externalSupportOrders()).filter(o => o && o.kind === 'tip' && o.status === 'delivered');
    const tipSum = { count: tips.length, grossFen: 0, netFen: 0, feeFen: 0 };
    for (const o of tips) {
      tipSum.grossFen += Number(o.priceFen) || 0;
      tipSum.netFen += Number(o.authorNetFen) || 0;
      tipSum.feeFen += Number(o.platformFeeFen) || 0;
    }
    res.json({
      ok: true, list: list.slice(0, 300), sum, tipSum,
      config: { ratePct: Math.round(EGG_AUTHOR_RATE * 100), minWithdrawFen: EGG_MIN_WITHDRAW_FEN }
    });
  });

  app.post('/api/admin/egg-withdrawals/review', requireOwner, (req, res) => {
    const b = req.body || {};
    const id = String(b.id || '').trim();
    const action = String(b.action || '');
    if (!id) return res.status(400).json({ error: '缺少提现单号' });
    if (action !== 'paid' && action !== 'rejected') return res.status(400).json({ error: '未知操作' });
    const wd = eggWithdrawals.find(x => x && x.id === id);
    if (!wd) return res.status(404).json({ error: '找不到提现申请' });
    if (wd.status !== 'pending') return res.status(400).json({ error: '这笔申请已处理过了' });
    const note = String(b.note || '').slice(0, 200);
    const proof = String(b.proof || '').slice(0, 200);
    const at = Date.now();
    wd.reviewedAt = at;
    wd.note = note;
    wd.proof = proof;
    if (action === 'paid') { wd.status = 'paid'; wd.paidAt = at; }
    else { wd.status = 'rejected'; wd.rejectedAt = at; }
    saveWithdrawals();
    // 统一余额提现（12-29）：返佣部分同步结算（返佣审核台不再重复审核），驳回时充值余额退回
    const parts = wd.parts || null;
    if (parts && affiliateApi && typeof affiliateApi.settleWalletWithdraw === 'function' && (Number(parts.rebateFen) || 0) > 0) {
      try { affiliateApi.settleWalletWithdraw(wd.id, action === 'paid' ? 'paid' : 'rejected', note, proof); }
      catch (e) { console.error('[wallet withdraw settle]', e && e.message); }
    }
    if (action === 'rejected' && parts && (Number(parts.rechargeFen) || 0) > 0) {
      ledgerAdd(wd.uid, 'withdraw_back', 'recharge', parts.rechargeFen, wd.id, '提现驳回退回');
    }
    addNotice(wd.uid, action === 'paid'
      ? { kind: 'system', title: '余额提现已打款', text: `你的余额提现 ¥${ymt(wd.amountFen)} 已由站长转入支付宝 ${wd.alipayAccount}，请查收。${note ? '说明：' + note : ''}` }
      : { kind: 'system', title: '余额提现未通过', text: `你的余额提现 ¥${ymt(wd.amountFen)} 未通过审核${note ? '：' + note : ''}。金额已退回可提现余额，修改支付宝账号后可重新申请。` });
    res.json({ ok: true, action, amountFen: wd.amountFen });
  });

  if (adminApiPermRegister) adminApiPermRegister('egg-withdrawals', 'promote');

  // 启动补单：异步通知没配公网地址，光靠回跳页轮询，用户一关页面就漏单。
  // 进程起来后把 7 天内仍 pending 的单子主动查一遍，查到真付款就补发货；deliverOrder 幂等，不会重复送灯。
  if (enabled() && alipayOrders.length) {
    const pending = alipayOrders.filter(o => o.status === 'pending' && Date.now() - (o.createdAt || 0) < 7 * 86400000);
    if (pending.length) {
      setTimeout(async () => {
        for (const order of pending) {
          try { await verifyAndSettle(order); } catch (_) { /* 单次失败下次重启再试 */ }
        }
      }, 3000);
    }
  }

  // 2026-12-23：首页「梦友推荐」注入在投点亮条用（14-ads-points-pay.js 读 lightPayApi.activeLights()）
  // 2026-12-25：Waffo 国际卡复用同一套支持档位与作者余额/点亮口径，避免两处价源与权益分家
  return {
    activeLights, lightActiveOf, supportOn,
    chargeBalance, refundBalance, balanceSummaryOf,
    registerSupportOrdersSource,
    supportConfig: {
      LIGHT_PLANS, EGG_PRESETS_FEN, EGG_AUTHOR_RATE, EGG_MIN_WITHDRAW_FEN,
      lightPlanOf, supportWork, supportSubject, ymt, supportOn
    }
  };
}
