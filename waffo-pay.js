// ---------- Waffo Pancake 国际收款（/waffo/*）：独立模块，不改既有微信 xpay / 支付宝 alipay-pay ----------
// 2026-12-21 站长接入：新增国际通道（Waffo Pancake 是 MoR，支持 Visa/Mastercard、Apple Pay、Google Pay），
// 卖的仍是同一套灯火包（唯一价源 XPAY_GOODS）。
// 接入方式：官方 SDK @waffo/pancake-ts 建收银台会话（API Key 签名：X-Merchant-Id/X-Timestamp/X-Signature）；
// Webhook 原始体验签（X-Waffo-Signature: t=...,v1=...，RSA-SHA256，input = `${t}.${rawBody}`，45 分钟容差）。
// 配置优先级：环境变量 WAFFO_MERCHANT_ID / WAFFO_PRIVATE_KEY / WAFFO_MODE / WAFFO_STORE_ID 优先，
// 其次读受保护文件 .waffo-pay.json（gitignore；privateKey 或 privateKeyFile 指向 PEM 文件）。
// 边界：新增路由 + waffo-orders.json / waffo-events.json，不碰既有 xpay / alipay 订单与 XPAY_GOODS；
// 现金账与灯火账分家口径同 alipay-pay：发货走 addPoints(uid, lamps, 'waffo_lamp')，返现走 onAffiliateRecord。
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');

module.exports = { register };

// SDK 惰性加载：本地还没装/部署漏带依赖时不让整站起不来，只是这条通道不启用。
let sdkLib = null;
try { sdkLib = require('@waffo/pancake-ts'); }
catch (e) { console.error('[waffo] SDK 未安装（@waffo/pancake-ts），Waffo 通道不启用：' + (e && e.message)); }

// 付款页 / 回跳页共用版式：与支付宝页同款结构（头图 + 四档卡 + 明确付款按钮）
const WAFFO_PAGE_CSS = `
<style>
.waffo-page,.waffo-return{max-width:880px;margin:0 auto;padding:28px 20px 40px}
.waffo-card{background:#fff;border:1px solid var(--tk90,#e8e8f0);border-radius:16px;padding:26px 28px;box-shadow:0 8px 30px rgba(60,50,110,.06)}
.waffo-hero{position:relative;overflow:hidden;margin:-6px -8px 16px;padding:20px 22px;border-radius:14px;background:linear-gradient(120deg,#453a96,#6752c7 55%,#b8782d);color:#fff}
.waffo-kicker{display:block;font-size:11px;letter-spacing:.5px;color:rgba(255,255,255,.78)}
.waffo-lang{display:flex;gap:6px;justify-content:flex-end;margin:0 0 10px}
.waffo-lang button{border:1px solid var(--tk90,#e8e8f0);background:#fff;color:var(--muted,#6b6b80);border-radius:999px;padding:5px 12px;font-size:11.5px;cursor:pointer}
.waffo-lang button.is-on{background:#453a96;border-color:#453a96;color:#fff}
.waffo-lang button:hover{border-color:#453a96}
.waffo-page h1{margin:6px 0 5px;font-size:24px;line-height:1.35;color:#fff}
.waffo-hero p{margin:0;font-size:13px;line-height:1.6;color:rgba(255,255,255,.85)}
.waffo-return h1{margin:0 0 8px;font-size:24px;line-height:1.35;color:var(--text,#26263a)}
.waffo-uses{display:flex;gap:8px;margin:0 0 16px}
.waffo-use{flex:1;padding:9px 6px;border:1px solid #ebeaf4;border-radius:10px;background:#fafaff;text-align:center;font-size:11.5px;color:#5f6478}
.waffo-use b{display:block;font-size:14px;color:#d48806}
.waffo-section-head{display:flex;align-items:baseline;justify-content:space-between;margin:0 2px 9px}
.waffo-section-head b{font-size:15px;color:var(--text,#26263a)}
.waffo-section-head span{font-size:11.5px;color:var(--muted,#6b6b80)}
.waffo-tip{margin:14px 0 0;font-size:12px;line-height:1.7;color:var(--muted,#6b6b80)}
.waffo-tip.waffo-legal{margin:7px 0 0}
.waffo-goods-row{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px}
.waffo-goods{display:flex;flex-direction:column;align-items:stretch;width:100%;padding:0;overflow:hidden;cursor:pointer;border-radius:14px;border:1.5px solid #f0dcb8;background:#fffdf7;color:var(--text,#26263a);text-align:left;transition:transform .15s,border-color .15s,box-shadow .15s}
.waffo-goods:hover,.waffo-goods.is-preset{transform:translateY(-2px);border-color:var(--primary,#6b5bd2);box-shadow:0 8px 22px rgba(107,91,210,.12)}
.waffo-goods-top{display:flex;align-items:center;gap:10px;padding:14px 14px 7px}
.waffo-goods-icon{width:42px;height:42px;flex:none;object-fit:contain;background:#fff3dc;border-radius:10px;padding:3px;box-sizing:border-box}
.waffo-goods-name{flex:1;min-width:0;font-size:13px;font-weight:600;line-height:1.45}
.waffo-goods-num{white-space:nowrap}
.waffo-goods-badge{display:inline-block;margin-left:5px;padding:1px 7px;border-radius:999px;background:#fff0d4;color:#a06a1e;font-size:10px;font-style:normal;font-weight:600;white-space:nowrap}
.waffo-goods-price{padding:0 14px 8px;font-size:22px;font-weight:700;color:#b8791f}
.waffo-goods-meta{display:flex;align-items:center;flex-wrap:wrap;gap:5px;margin:0 10px 10px;padding:7px 9px;border-radius:8px;background:#fff6e5;font-size:11px;font-style:normal}
.waffo-goods-meta b{color:#7a5218;font-weight:600}
.waffo-goods-meta i{color:#a68855;font-style:normal}
.waffo-goods-meta em{margin-left:auto;padding:1px 7px;border-radius:999px;background:#e9f6e6;color:#3c7a3c;font-size:10px;font-style:normal}
.waffo-goods-cta{display:block;margin:0 10px 10px;height:38px;line-height:38px;text-align:center;border-radius:9px;background:linear-gradient(90deg,#e6a23c,#cf7a13);color:#fff;font-size:13px;font-weight:600}
.waffo-msg{min-height:22px;margin-top:16px;font-size:13px;line-height:1.6;color:var(--danger,#e5484d)}
.waffo-state{display:flex;align-items:center;gap:14px;margin:22px 0 4px}
.waffo-spinner{width:26px;height:26px;flex:none;border-radius:50%;border:3px solid var(--tk90,#e8e8f0);border-top-color:var(--primary,#6b5bd2);animation:waffo-spin .8s linear infinite}
@keyframes waffo-spin{to{transform:rotate(360deg)}}
.waffo-return-msg{margin:0;font-size:14px;line-height:1.7;color:var(--text,#26263a)}
.waffo-return-actions{margin-top:24px;display:flex;gap:10px;flex-wrap:wrap}
.waffo-link{display:inline-flex;align-items:center;justify-content:center;padding:9px 18px;border-radius:999px;font-size:13px;text-decoration:none;color:var(--primary,#6b5bd2);border:1px solid var(--tk86,#ddd9f0);background:#fff}
.waffo-link:hover{background:var(--tk98,#f7f5ff)}
.waffo-done .waffo-spinner{position:relative;border-color:#12a05e;border-top-color:transparent;animation:none}
.waffo-done .waffo-spinner::after{content:'✓';position:absolute;inset:0;display:grid;place-items:center;color:#12a05e;font-weight:700}
@media(max-width:640px){.waffo-page,.waffo-return{padding:18px 14px 30px}.waffo-card{padding:20px 18px}.waffo-page h1,.waffo-return h1{font-size:20px}.waffo-goods-row{grid-template-columns:1fr}}
</style>
`;

function register(deps) {
  const {
    app, seo, shell, sendHtml,
    readJSON, writeJSON, currentUser, requireUser, requireOwner, isAdmin,
    rateLimit, clientIp, addPoints, addNotice, users, XPAY_GOODS,
    onAffiliateRecord, onAffiliateVoid,
    supportConfig, registerSupportOrdersSource,
  } = deps;

  function log(...args) { try { console.log('[waffo]', ...args); } catch (_) { /* 日志失败不影响主流程 */ } }

  function readProtectedJson(name) {
    try { return JSON.parse(fs.readFileSync(path.join(__dirname, name), 'utf-8')); }
    catch (_) { return null; }
  }

  // ---- 配置加载：env > .waffo-pay.json（受保护文件，gitignore） ----
  function loadWaffoConfig() {
    const file = readProtectedJson('.waffo-pay.json') || {};
    const merchantId = String(process.env.WAFFO_MERCHANT_ID || file.merchantId || '').trim();
    const mode = String(process.env.WAFFO_MODE || file.mode || 'test').trim() === 'prod' ? 'prod' : 'test';
    const storeId = String(process.env.WAFFO_STORE_ID || file.storeId || '').trim();
    let privateKey = String(process.env.WAFFO_PRIVATE_KEY || file.privateKey || '').trim();
    if (!privateKey && file.privateKeyFile) {
      try { privateKey = fs.readFileSync(path.resolve(__dirname, String(file.privateKeyFile)), 'utf-8').trim(); }
      catch (e) { log('读取私钥文件失败：' + (e && e.message)); }
    }
    // env 里常见 "-----BEGIN...\nMIIE...\n-----END..." 单行转义写法，统一还原成真换行
    if (privateKey && privateKey.indexOf('\\n') >= 0 && privateKey.indexOf('\n') < 0) {
      privateKey = privateKey.replace(/\\n/g, '\n');
    }
    const products = Object.assign({}, (file.products && typeof file.products === 'object') ? file.products : {});
    if (process.env.WAFFO_PRODUCTS) {
      try { Object.assign(products, JSON.parse(process.env.WAFFO_PRODUCTS)); } catch (_) { /* 非法 JSON 忽略 */ }
    }
    if (!merchantId || !privateKey || !storeId || !Object.keys(products).length) {
      return { mode: 'off', merchantId, storeId, products };
    }
    return { mode, merchantId, privateKey, storeId, products };
  }

  let conf = loadWaffoConfig();
  let client = null;
  if (conf.mode !== 'off' && sdkLib) {
    try {
      client = new sdkLib.WaffoPancake({
        merchantId: conf.merchantId,
        privateKey: conf.privateKey,
        environment: conf.mode,
      });
    } catch (e) {
      console.error('[waffo] SDK 初始化失败，通道不启用：' + (e && e.message));
      conf.mode = 'off';
      client = null;
    }
  }
  function enabled() { return conf.mode !== 'off' && !!client && !!sdkLib; }
  // 入口闸门（2026-12-24 改）：
  // - Test 模式 / Prod 且 WAFFO_PUBLIC=1（手动强制）→ 原口径；Test 仅站长可见避免真实访客进测试收银台。
  // - Prod 未强制：不再出现「站长可见但下单必失败」的半开状态（KYB 未过时 createSession 必报
  //   Store is not approved for production payments，站长反馈容易误以为坏了/也容易忘去手动开）。
  //   改为自动探测店铺生产收款资格：定时（5 分钟）+ 访问时惰性（最多 1 分钟一次）GraphQL 查
  //   store.prodEnabled，一旦为 true 即全量开放并写日志；未通过前 prod 对所有人（含站长）都按未开通处理。
  let prodReady = String(process.env.WAFFO_PUBLIC || '') === '1'; // 手动强制放行
  let kybPassed = false;      // Waffo 侧 store.prodEnabled（KYB 通过）
  let prodCheckedAt = 0;
  let prodChecking = false;
  let prodLastErr = '';
  async function checkStoreProdEnabled(force) {
    if (!enabled() || conf.mode !== 'prod' || prodReady) return;
    if (prodChecking) return;
    if (!force && Date.now() - prodCheckedAt < 60 * 1000) return;
    prodChecking = true;
    try {
      const r = await client.graphql.query({
        query: 'query($id:String!){store(id:$id){id status prodEnabled}}',
        variables: { id: conf.storeId },
      });
      const st = r && r.data && r.data.store;
      prodCheckedAt = Date.now();
      prodLastErr = '';
      if (st && st.prodEnabled === true) {
        kybPassed = true;
        prodReady = true;
        log('店铺生产收款已放行（prodEnabled=true），国际卡入口自动全量开放');
      }
    } catch (e) {
      prodLastErr = String((e && e.message) || e).slice(0, 200);
      prodCheckedAt = Date.now() - 45 * 1000; // 失败 15 秒后再试
    } finally {
      prodChecking = false;
    }
  }
  function activeFor(req) {
    if (!enabled()) return false;
    if (conf.mode === 'prod') {
      if (prodReady) return true;
      checkStoreProdEnabled(false); // 惰性探测：审核刚通过最迟 1 分钟内自动放行（不阻塞本次请求）
      return false;
    }
    return typeof isAdmin === 'function' && !!isAdmin(req);
  }
  if (enabled() && conf.mode === 'prod' && !prodReady) {
    checkStoreProdEnabled(true);
    setInterval(() => { checkStoreProdEnabled(false); }, 5 * 60 * 1000).unref();
  }

  // ---- 订单持久化：同步落盘，钱的事不做合并写 ----
  let waffoOrders = readJSON('waffo-orders.json', []);
  if (!Array.isArray(waffoOrders)) waffoOrders = [];
  function saveOrders() {
    try { writeJSON('waffo-orders.json', waffoOrders); }
    catch (e) { console.error('[saveWaffoOrders]', e && e.message); }
  }
  function findOrder(outTradeNo) {
    return waffoOrders.find(o => o.outTradeNo === String(outTradeNo || '')) || null;
  }

  // ---- 事件去重表（eventType|eventId）：持久化，防 Waffo 重投导致重复处理 ----
  let waffoEvents = readJSON('waffo-events.json', []);
  if (!Array.isArray(waffoEvents)) waffoEvents = [];
  const EVENT_KEEP = 3000;
  function hasEvent(key) { return waffoEvents.some(x => x && x.k === key); }
  function rememberEvent(key, eventType) {
    waffoEvents.push({ k: key, t: Date.now(), eventType: String(eventType || '') });
    if (waffoEvents.length > EVENT_KEEP) waffoEvents = waffoEvents.slice(-EVENT_KEEP);
    try { writeJSON('waffo-events.json', waffoEvents); }
    catch (e) { console.error('[saveWaffoEvents]', e && e.message); }
  }

  // ---- 币种与定价：海外(Waffo)按美元取整价，国内仍按 XPAY_GOODS 人民币价 ----
  // 2026-12-24 站长拍板 USD 四档 $0.99 / $2.99 / $4.99 / $13.99；
  // 后台统一按人民币分记账，USD 单按固定汇率折算（可用 WAFFO_USD_CNY_RATE 覆盖）。
  const USD_PRICE = { starter: '0.99', standard: '2.99', premium: '4.99', exclusive: '13.99' };
  const USD_CNY_RATE = (() => {
    const n = Number(process.env.WAFFO_USD_CNY_RATE);
    return isFinite(n) && n > 0 ? n : 7.2;
  })();
  function currencySymbol(cur) { return cur === 'USD' ? '$' : '¥'; }
  function reqCurrency(req) {
    const q = String((req && req.query && req.query.currency) || '').toUpperCase();
    if (q === 'USD' || q === 'CNY') return q;
    const lang = String((req && req.headers && req.headers['x-zm-lang']) || '').toLowerCase();
    const orig = String((req && req.originalUrl) || '');
    if (lang === 'en' || /^\/en(?:\/|\?|$)/.test(orig)) return 'USD';
    return 'CNY';
  }
  function bodyCurrency(body, req) {
    const b = String((body && body.currency) || '').toUpperCase();
    if (b === 'USD' || b === 'CNY') return b;
    return reqCurrency(req);
  }
  function amountOf(g, cur) {
    if (cur === 'USD' && USD_PRICE[g.id]) return USD_PRICE[g.id];
    return (Number(g.priceFen) / 100).toFixed(2);
  }
  function priceFenOf(g, cur) {
    if (cur === 'USD' && USD_PRICE[g.id]) return Math.round(Number(USD_PRICE[g.id]) * 100 * USD_CNY_RATE);
    return Number(g.priceFen) || 0;
  }
  function amountMinorOf(g, cur) {
    return Math.round(Number(amountOf(g, cur)) * 100);
  }

  // ---- 2026-12-25：打赏（加鸡腿）与点亮作品的国际卡支付 ----
  // 与灯火同通道、同 KYB 闸门、同 Webhook 验签与幂等；金额用 priceSnapshot 会话级覆盖，
  // 无需在 Waffo 后台为 6 个档位另建商品。载体商品默认取灯火包 starter（可用 WAFFO_SUPPORT_PRODUCT 指定）。
  const {
    LIGHT_PLANS, EGG_PRESETS_FEN, EGG_AUTHOR_RATE, EGG_MIN_WITHDRAW_FEN,
    lightPlanOf, supportWork, supportSubject, ymt, supportOn,
  } = (supportConfig || {});
  const supportReady = !!(supportConfig && supportWork && lightPlanOf && LIGHT_PLANS && EGG_PRESETS_FEN && Array.isArray(EGG_PRESETS_FEN));
  const SUPPORT_USD_PRICE = {
    'egg-100': '0.99', 'egg-500': '2.99', 'egg-1000': '4.99', 'egg-2000': '9.99',
    'light-1': '0.99', 'light-14': '4.99',
  };
  const LIGHT_DAY_MS = 86400e3;
  function supportProductId() {
    return String(process.env.WAFFO_SUPPORT_PRODUCT || '').trim()
      || conf.products.starter || conf.products.standard || '';
  }
  function supportEnabled() {
    return supportReady && typeof supportOn === 'function' && supportOn();
  }
  function supportPriceFen(usd) { return Math.round(Number(usd) * 100 * USD_CNY_RATE); }
  function supportView(order) {
    return {
      ok: true, outTradeNo: order.outTradeNo, status: order.status, kind: order.kind,
      workId: order.workId || '', workTitle: order.workTitle || '', days: order.days || 0,
      amountText: order.amountText, currency: order.currency || 'USD',
      priceFen: order.priceFen || 0, authorNetFen: order.authorNetFen || 0,
      platformFeeFen: order.platformFeeFen || 0, lightEndsAt: order.lightEndsAt || 0,
    };
  }

  // ---- 商品映射：只卖 XPAY_GOODS 里的灯火包；没配 Waffo productId 的档位不出现 ----
  function payGoods(cur) {
    const c = cur === 'USD' ? 'USD' : 'CNY';
    return (XPAY_GOODS || [])
      .filter(g => g && g.kind === 'lamp' && conf.products[g.id])
      .map(g => ({
        id: g.id, name: g.name, desc: g.desc,
        priceFen: priceFenOf(g, c), lamps: g.lamps,
        amountText: amountOf(g, c), currency: c,
        amountMinor: amountMinorOf(g, c),
      }));
  }
  function goodOf(id) { return (XPAY_GOODS || []).find(g => g.id === String(id || '')) || null; }

  // 金额用"元"两位小数字符串比较，不用浮点
  function amountEquals(a, b) {
    const norm = (v) => {
      const m = String(v == null ? '' : v).trim().match(/^(\d+)(?:\.(\d{1,2}))?$/);
      return m ? `${BigInt(m[1])}.${(m[2] || '').padEnd(2, '0')}` : null;
    };
    const x = norm(a), y = norm(b);
    return x !== null && x === y;
  }

  // ---- 发货：幂等。只有 paid 才能发，delivered 直接返回 ----
  function deliverOrder(order) {
    if (order.status === 'delivered') return { ok: true, already: true };
    if (order.status !== 'paid') return { ok: false, error: '订单未支付' };
    // 2026-12-25 支持作品：点亮挂首页 / 打赏进作者余额，口径与 alipay-pay 一致（余额与在投状态由它统一汇总）
    if (order.kind === 'light' || order.kind === 'tip') {
      const at = Date.now();
      order.status = 'delivered';
      order.deliveredAt = at;
      delete order.lastError;
      saveOrders();
      const w = supportWork(order.workId);
      try {
        if (order.kind === 'light') {
          const days = Math.max(1, Math.floor(Number(order.days) || 1));
          order.lightEndsAt = (Number(order.paidAt) || at) + days * LIGHT_DAY_MS;
          saveOrders();
          if (w && w.userId && users.some(u => u.id === w.userId)) {
            const endText = new Date(order.lightEndsAt + 8 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
            addNotice(w.userId, {
              kind: 'system', workId: w.id,
              title: '你的作品被点亮了',
              text: `有人通过国际卡点亮了《${String(w.title || '').slice(0, 40)}》，作品会在首页「梦友推荐」展示 ${days} 天（至 ${endText}，北京时间）。`
            });
          }
          return { ok: true, status: 'delivered', lightEndsAt: order.lightEndsAt };
        }
        const gross = Math.max(0, Math.round(Number(order.priceFen) || 0));
        const net = Math.max(0, Math.round(typeof order.authorNetFen === 'number' ? order.authorNetFen : gross * (EGG_AUTHOR_RATE || 0.95)));
        order.authorNetFen = net;
        order.platformFeeFen = gross - net;
        saveOrders();
        const wt = String((w && w.title) || order.workTitle || '作品').slice(0, 40);
        if (w && w.userId && users.some(u => u.id === w.userId)) {
          addNotice(w.userId, {
            kind: 'system', workId: w.id,
            title: '收到一个鸡腿',
            text: `有人通过国际卡给《${wt}》加了个鸡腿（$${order.amountText}）。按 ${Math.round((EGG_AUTHOR_RATE || 0.95) * 100)}% 提现比例，¥${ymt(net)} 已计入你的可提现余额，可在「我的 → 我的余额」查看并申请提现。`
          });
        }
        if (order.uid && users.some(u => u.id === order.uid)) {
          addNotice(order.uid, {
            kind: 'system', workId: w ? w.id : null,
            title: '鸡腿已送出',
            text: `你给《${wt}》加的鸡腿（$${order.amountText}）已送到作者手里，谢谢你的支持。`
          });
        }
        return { ok: true, status: 'delivered', authorNetFen: net };
      } catch (e) { console.error('[waffo support notice]', e && e.message); }
      return { ok: true, status: 'delivered' };
    }
    const user = users.find(u => u.id === order.uid);
    if (!user) { order.lastError = '账号不存在'; saveOrders(); return { ok: false, error: order.lastError }; }
    const lamps = Math.max(1, Math.floor(Number(order.lamps) || 0));
    const points = addPoints(order.uid, lamps, 'waffo_lamp');
    order.status = 'delivered';
    order.deliveredAt = Date.now();
    order.points = points;
    delete order.lastError;
    saveOrders();
    addNotice(order.uid, {
      kind: 'points',
      title: '灯火包已到账',
      text: `你通过 Waffo 国际支付购买的「${order.subject}」已到账，${lamps} 盏灯火进了你的余额。Waffo 订单号 ${order.orderId || order.outTradeNo}。`,
    });
    // 推广联盟返现：发货成功后记一笔（订单号幂等，现金账不走灯火账本）
    if (typeof onAffiliateRecord === 'function') {
      try { onAffiliateRecord(order); } catch (e) { console.error('[affiliate] 记返现失败：' + (e && e.message)); }
    }
    return { ok: true, status: 'delivered', points };
  }

  // ---- Webhook 事件处理 ----
  function handleOrderCompleted(event) {
    const d = event.data || {};
    const meta = d.orderMetadata || {};
    const outTradeNo = String(d.orderMerchantExternalId || meta.outTradeNo || meta.orderId || '').trim();
    let order = outTradeNo ? findOrder(outTradeNo) : null;
    if (!order && d.orderId) order = waffoOrders.find(o => o.orderId && o.orderId === d.orderId) || null;
    if (!order) { console.warn('[waffo] order.completed 找不到本地订单：', outTradeNo || d.orderId); return; }
    if (order.status === 'delivered') return;
    if (d.paymentStatus && d.paymentStatus !== 'succeeded') return;
    // 金额校验：同币种时必须与下单时金额一致（Waffo 税率为 0%，chargedAmount 应等于售价）
    const amt = String(d.chargedAmount || d.amount || '').trim();
    if (d.currency === order.currency && amt && !amountEquals(order.amountText, amt)) {
      order.lastError = '金额不一致：' + amt + ' ' + d.currency;
      saveOrders();
      console.warn('[waffo] 金额校验失败：', order.outTradeNo, order.amountText, 'vs', amt);
      return;
    }
    if (d.currency && d.currency !== order.currency) order.currencyNote = 'webhook:' + d.currency;
    order.status = 'paid';
    order.paidAt = Date.now();
    order.orderId = d.orderId || order.orderId || '';
    order.paymentId = d.paymentId || '';
    order.buyerEmail = d.buyerEmail || '';
    order.payMethod = d.paymentMethod || '';
    delete order.lastError;
    saveOrders();
    deliverOrder(order);
    log('已支付并发货', order.outTradeNo, order.orderId || '', order.kind === 'lamp' ? (order.lamps + ' 盏') : (order.kind + ' $' + order.amountText));
  }

  function handleRefundSucceeded(event) {
    const d = event.data || {};
    const meta = d.orderMetadata || {};
    const outTradeNo = String(d.orderMerchantExternalId || meta.outTradeNo || '').trim();
    let order = outTradeNo ? findOrder(outTradeNo) : null;
    if (!order && d.orderId) order = waffoOrders.find(o => o.orderId && o.orderId === d.orderId) || null;
    if (!order) { console.warn('[waffo] refund.succeeded 找不到本地订单：', outTradeNo || d.orderId); return; }
    order.refunds = Array.isArray(order.refunds) ? order.refunds : [];
    const refundKey = String(event.eventId || event.id || d.refundId || '');
    const amtText = String(d.refundedAmount || d.amount || '').trim();
    if (amtText && !order.refunds.some(r => r && r.refundId === refundKey)) {
      // 退款金额是原币种（USD/CNY），统一折算成人民币分与 order.priceFen 比对
      const rate = order.currency === 'USD' ? USD_CNY_RATE : 1;
      const fen = Math.round(Number(amtText) * 100 * rate);
      if (isFinite(fen) && fen > 0) order.refunds.push({ refundId: refundKey, amountText: amtText, amountFen: fen, at: Date.now() });
    }
    const totalFen = order.refunds.reduce((s, r) => s + (Number(r.amountFen) || 0), 0);
    if (order.status !== 'refunded' && totalFen >= Number(order.priceFen || 0)) {
      if (order.status === 'delivered') {
        if (order.kind === 'lamp') {
          const lamps = Math.max(1, Math.floor(Number(order.lamps) || 0));
          addPoints(order.uid, -lamps, 'admin');
          if (typeof onAffiliateVoid === 'function') {
            try { onAffiliateVoid(order); } catch (e) { console.error('[affiliate] 作废返现失败：' + (e && e.message)); }
          }
          addNotice(order.uid, {
            kind: 'points',
            title: '订单已退款',
            text: `你的 Waffo 订单 ${order.outTradeNo}（${currencySymbol(order.currency)}${order.amountText}）已退款，同时扣回了这笔订单发放的 ${lamps} 盏灯火。`,
          });
        } else {
          // 打赏/点亮退款：置 refunded 后不再计入作者余额与首页点亮；通知付款人
          if (order.uid) addNotice(order.uid, {
            kind: 'system',
            title: '订单已退款',
            text: `你的 Waffo 订单 ${order.outTradeNo}（${currencySymbol(order.currency)}${order.amountText}）已退款，对应的${order.kind === 'light' ? '点亮' : '打赏'}权益已撤销。`,
          });
        }
      }
      order.status = 'refunded';
      order.refundedAt = Date.now();
    }
    saveOrders();
  }

  // ---- 主动查单（站长核实补发用）：按 orderMerchantExternalId 查 Waffo 一次性订单 ----
  async function queryOnetimeOrderByRef(ref) {
    if (!enabled()) return null;
    const resp = await client.graphql.query({
      query: `query($storeId: String!, $ref: String!) {
        onetimeOrders(storeId: $storeId, filter: { orderMerchantExternalId: { eq: $ref } }) {
          id buyerEmail status orderMerchantExternalId createdAt
        }
      }`,
      variables: { storeId: conf.storeId, ref: String(ref || '') },
    });
    const list = (resp && resp.data && resp.data.onetimeOrders) || [];
    return list.find(o => o && o.orderMerchantExternalId === ref) || list[0] || null;
  }

  // ============ 路由 ============

  // 商品与开关：前端据此渲染现金区（未开通时整块隐藏）
  app.get('/api/waffo/goods', (req, res) => {
    res.set('Cache-Control', 'no-cache');
    const user = currentUser(req);
    const on = activeFor(req);
    const cur = reqCurrency(req);
    res.json({ enabled: on, mode: conf.mode, currency: cur, goods: on && user ? payGoods(cur) : [] });
  });

  // 2026-12-25 打赏 / 点亮国际卡档位：与 /api/support/info 同结构，金额改 USD
  app.get('/api/waffo/support-info', (req, res) => {
    res.set('Cache-Control', 'no-cache');
    const on = activeFor(req) && supportEnabled();
    res.json({
      ok: true, enabled: on, mode: conf.mode, currency: 'USD',
      egg: on ? {
        presets: EGG_PRESETS_FEN.map(fen => {
          const usd = SUPPORT_USD_PRICE['egg-' + fen] || '';
          const netFen = Math.floor(supportPriceFen(usd) * (EGG_AUTHOR_RATE || 0.95));
          return { fen, usd, amountText: usd, netFen, netText: ymt(netFen) };
        }).filter(p => p.usd),
        ratePct: Math.round((EGG_AUTHOR_RATE || 0.95) * 100),
        minWithdrawFen: EGG_MIN_WITHDRAW_FEN,
      } : null,
      light: on ? {
        plans: LIGHT_PLANS.map(p => ({
          id: p.id, days: p.days, name: p.name, tag: p.tag,
          amountText: SUPPORT_USD_PRICE[p.id] || '',
        })).filter(p => p.amountText),
      } : null,
    });
  });

  // 2026-12-25 打赏 / 点亮国际卡下单：priceSnapshot 覆盖载体商品价，服务端定价不信任前端金额
  app.post('/api/waffo/support-create', async (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    if (!supportEnabled()) return res.status(403).json({ error: '鸡腿打赏与点亮作品暂时关闭了，过会儿再试试' });
    if (!activeFor(req)) return res.status(400).json({ error: 'Waffo 支付还没开通' });
    if (!rateLimit('waffo:support:' + user.id, 12, 60000)) return res.status(429).json({ error: '操作太频繁，稍等一下再试' });
    const wprod = supportProductId();
    if (!wprod) return res.status(400).json({ error: '国际卡暂不支持这个套餐' });
    const b = req.body || {};
    const type = String(b.type || '');
    const w = supportWork(b.workId);
    if (!w) return res.status(400).json({ error: '作品不存在或已下架' });
    let kind, productId, usd, days = 0, priceFen, authorNetFen = 0, platformFeeFen = 0, subject;
    if (type === 'light') {
      const p = lightPlanOf(b.planId);
      if (!p) return res.status(400).json({ error: '没有这个点亮档位' });
      usd = SUPPORT_USD_PRICE[p.id];
      if (!usd) return res.status(400).json({ error: '这个点亮档位暂不支持国际卡' });
      kind = 'light'; productId = p.id; days = p.days;
      priceFen = supportPriceFen(usd);
      subject = supportSubject('light', w, days);
    } else if (type === 'egg') {
      const au = w.userId ? users.find(x => x && x.id === w.userId) : null;
      if (au && au.tipOptOut) return res.status(400).json({ error: '作者暂时关闭了打赏，换个方式支持 TA 吧' });
      const fen = Math.round(Number(b.amountFen));
      if (!EGG_PRESETS_FEN.includes(fen)) return res.status(400).json({ error: '请选择鸡腿金额' });
      productId = 'egg-' + fen;
      usd = SUPPORT_USD_PRICE[productId];
      if (!usd) return res.status(400).json({ error: '这个打赏档位暂不支持国际卡' });
      kind = 'tip'; priceFen = supportPriceFen(usd);
      authorNetFen = Math.floor(priceFen * (EGG_AUTHOR_RATE || 0.95));
      platformFeeFen = priceFen - authorNetFen;
      subject = supportSubject('tip', w);
    } else {
      return res.status(400).json({ error: '未知的支持方式' });
    }

    const outTradeNo = 'ws' + Date.now().toString(36) + crypto.randomBytes(5).toString('hex');
    const order = {
      outTradeNo, uid: user.id, productId, kind,
      workId: w.id, workTitle: String(w.title || '').slice(0, 60), authorId: w.userId || '',
      days, priceFen, amountText: usd, amountMinor: Math.round(Number(usd) * 100),
      currency: 'USD', fxRate: USD_CNY_RATE, authorNetFen, platformFeeFen,
      subject, status: 'pending', createdAt: Date.now(),
      mode: conf.mode, storeId: conf.storeId, wprodId: wprod,
      priceSnapshotAmount: usd,
    };
    waffoOrders.push(order);
    saveOrders();

    let base = '';
    try { base = String(seo.baseUrl(req) || '').replace(/\/+$/, ''); } catch (_) { base = ''; }
    if (!/^https:\/\//i.test(base)) base = process.env.WAFFO_SUCCESS_ORIGIN || 'https://zm94.com';
    const en = reqCurrency(req) === 'USD';
    const params = {
      productId: wprod,
      currency: 'USD',
      priceSnapshot: { amount: usd, taxCategory: 'digital_goods' },
      successUrl: base + '/waffo/return?outTradeNo=' + encodeURIComponent(outTradeNo) + '&lang=' + (en ? 'en' : 'zh'),
      expiresInSeconds: 3600,
      orderMerchantExternalId: outTradeNo,
      language: 'en',
      metadata: { outTradeNo, uid: String(user.id), kind, workId: w.id, productId },
    };
    const email = String(user.email || '').trim().toLowerCase();
    if (email && email.length <= 64 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) params.buyerEmail = email;

    try {
      const session = await client.checkout.createSession(params);
      if (!session || !session.checkoutUrl) throw new Error('Waffo 未返回 checkoutUrl');
      order.sessionId = session.sessionId || '';
      order.checkoutUrl = session.checkoutUrl;
      order.expiresAt = session.expiresAt || '';
      delete order.lastError;
      saveOrders();
      res.json({ ok: true, outTradeNo, checkoutUrl: session.checkoutUrl, sessionId: order.sessionId, kind, amountText: usd, days });
    } catch (e) {
      order.status = 'failed';
      order.lastError = String((e && e.message) || e).slice(0, 200);
      saveOrders();
      console.error('[waffo] 创建支持订单收银台会话失败：' + order.lastError);
      res.status(500).json({ error: '下单失败，请稍后重试' });
    }
  });

  // 下单：登录用户，服务端按 productId 定价，向 Waffo 建收银台会话后返回 checkoutUrl
  app.post('/api/waffo/create', async (req, res) => {
    const user = requireUser(req, res);
    if (!user) return;
    if (!activeFor(req)) return res.status(400).json({ error: 'Waffo 支付还没开通' });
    if (!rateLimit('waffo:create:' + user.id, 6, 60000)) {
      return res.status(429).json({ error: '操作太频繁，稍等一下' });
    }
    const g = goodOf((req.body || {}).productId);
    if (!g || g.kind !== 'lamp') return res.status(400).json({ error: '没有这个套餐' });
    const wprod = conf.products[g.id];
    if (!wprod) return res.status(400).json({ error: '这个套餐暂不支持 Waffo 支付' });
    const cur = bodyCurrency(req.body, req);
    if (cur === 'USD' && !USD_PRICE[g.id]) return res.status(400).json({ error: '这个套餐暂不支持美元支付' });

    const outTradeNo = 'w' + Date.now().toString(36) + crypto.randomBytes(5).toString('hex');
    const order = {
      outTradeNo, uid: user.id, productId: g.id, kind: 'lamp',
      lamps: g.lamps, priceFen: priceFenOf(g, cur),
      amountText: amountOf(g, cur), amountMinor: amountMinorOf(g, cur),
      currency: cur, fxRate: cur === 'USD' ? USD_CNY_RATE : undefined,
      subject: g.name, status: 'pending', createdAt: Date.now(),
      mode: conf.mode, storeId: conf.storeId, wprodId: wprod,
    };
    waffoOrders.push(order);
    saveOrders();

    // successUrl 必须是绝对 https：本地 http 调试时退到线上回调页，避免 Waffo 侧报参数错误
    let base = '';
    try { base = String(seo.baseUrl(req) || '').replace(/\/+$/, ''); } catch (_) { base = ''; }
    if (!/^https:\/\//i.test(base)) base = process.env.WAFFO_SUCCESS_ORIGIN || 'https://zm94.com';
    const params = {
      productId: wprod,
      currency: cur,
      successUrl: base + '/waffo/return?outTradeNo=' + encodeURIComponent(outTradeNo),
      expiresInSeconds: 3600,
      orderMerchantExternalId: outTradeNo,
      metadata: { outTradeNo, uid: String(user.id), productId: g.id },
    };
    const email = String(user.email || '').trim().toLowerCase();
    if (email && email.length <= 64 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) params.buyerEmail = email;

    try {
      const session = await client.checkout.createSession(params);
      if (!session || !session.checkoutUrl) throw new Error('Waffo 未返回 checkoutUrl');
      order.sessionId = session.sessionId || '';
      order.checkoutUrl = session.checkoutUrl;
      order.expiresAt = session.expiresAt || '';
      delete order.lastError;
      saveOrders();
      res.json({ ok: true, outTradeNo, checkoutUrl: session.checkoutUrl, sessionId: order.sessionId });
    } catch (e) {
      order.status = 'failed';
      order.lastError = String((e && e.message) || e).slice(0, 200);
      saveOrders();
      console.error('[waffo] 创建收银台会话失败：' + order.lastError);
      res.status(500).json({ error: '下单失败，请稍后重试' });
    }
  });

  // Webhook：原始体已由 server.js 在 express.json 之前用 express.raw 解析成 Buffer
  // 验签 → 校验 storeId/mode → 事件去重 → 处理 → 落盘后再回 2xx（处理抛错回 500 让 Waffo 重投）
  app.post('/api/waffo/notify', (req, res) => {
    if (!enabled()) return res.status(503).end();
    const sig = String(req.get('X-Waffo-Signature') || '');
    const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : (typeof req.body === 'string' ? req.body : '');
    if (!raw) return res.status(400).end();
    let event;
    try {
      event = sdkLib.verifyWebhook(raw, sig, { environment: conf.mode });
    } catch (e) {
      console.warn('[waffo] webhook 验签失败：' + (e && e.message));
      return res.status(401).end();
    }
    if (!event || event.storeId !== conf.storeId || event.mode !== conf.mode) {
      console.warn('[waffo] webhook 店铺/环境不匹配：', event && event.storeId, event && event.mode);
      return res.status(403).end();
    }
    const evKey = String(event.eventType || '') + '|' + String(event.eventId || event.id || '');
    if (hasEvent(evKey)) return res.status(200).json({ ok: true, dup: true });
    try {
      if (event.eventType === 'order.completed') handleOrderCompleted(event);
      else if (event.eventType === 'refund.succeeded') handleRefundSucceeded(event);
      rememberEvent(evKey, event.eventType);
      return res.status(200).json({ ok: true });
    } catch (e) {
      console.error('[waffo] webhook 处理失败：' + (e && e.message));
      return res.status(500).end();
    }
  });

  // 订单查询（回跳页轮询 / 客服排查用，仅本人或站长）
  app.get('/api/waffo/order/:outTradeNo', (req, res) => {
    const user = currentUser(req);
    const order = findOrder(req.params.outTradeNo);
    if (!order) return res.status(404).json({ error: '订单不存在' });
    const isOwner = (user && user.id === order.uid) || (typeof isAdmin === 'function' && isAdmin(req));
    if (!isOwner) return res.status(403).json({ error: '无权查看' });
    res.json({
      ok: true, outTradeNo: order.outTradeNo, status: order.status,
      kind: order.kind || 'lamp', workId: order.workId || '', days: order.days || 0,
      subject: order.subject, amountText: order.amountText, currency: order.currency || 'CNY', lamps: order.lamps,
      paidAt: order.paidAt || null, deliveredAt: order.deliveredAt || null,
    });
  });

  // ---------- 后台订单总表：admin.html「支付订单」tab 的 Waffo 区块 ----------
  app.get('/api/admin/waffo-orders', requireOwner, (req, res) => {
    const list = waffoOrders.slice().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).map(o => {
      const u = users.find(x => x.id === o.uid);
      return {
        outTradeNo: o.outTradeNo, productId: o.productId, subject: o.subject,
        kind: o.kind || 'lamp', lamps: o.lamps || 0, priceFen: o.priceFen, amountText: o.amountText,
        currency: o.currency || 'CNY', amountMinor: o.amountMinor || 0, fxRate: o.fxRate || null,
        uid: o.uid, username: u ? (u.nickname || u.username) : ('（' + o.uid + '）'),
        status: o.status, orderId: o.orderId || '', sessionId: o.sessionId || '',
        lastError: o.lastError || '',
        createdAt: o.createdAt || 0, paidAt: o.paidAt || 0, deliveredAt: o.deliveredAt || 0,
      };
    });
    const sum = { all: list.length, pending: 0, paid: 0, delivered: 0, failed: 0, refunded: 0, incomeFen: 0, refundFen: 0 };
    for (const o of list) {
      sum[o.status] = (sum[o.status] || 0) + 1;
      if (o.status === 'paid' || o.status === 'delivered') sum.incomeFen += o.priceFen;
      if (o.status === 'refunded') sum.refundFen += o.priceFen;
    }
    res.json({ orders: list.slice(0, 200), sum, enabled: enabled(), mode: conf.mode, publicOpen: prodReady, kybPassed, kybCheckedAt: prodCheckedAt || 0, kybLastErr: prodLastErr });
  });

  // 核实补发（站长）：按 orderMerchantExternalId 向 Waffo 查单，completed 才标记 paid 并发货；deliverOrder 幂等
  app.post('/api/admin/waffo-orders/verify', requireOwner, async (req, res) => {
    const order = findOrder((req.body || {}).outTradeNo);
    if (!order) return res.status(404).json({ error: '找不到这笔订单' });
    if (order.status === 'delivered') return res.json({ ok: true, status: 'delivered', note: '这单早已发货' });
    if (order.status !== 'pending' && order.status !== 'paid') {
      return res.status(400).json({ error: '只有待支付 / 已支付未发货的单能核实，当前状态 ' + order.status });
    }
    if (!enabled()) return res.status(400).json({ error: 'Waffo 支付未启用，无法向 Waffo 核实' });
    let o;
    try { o = await queryOnetimeOrderByRef(order.outTradeNo); }
    catch (e) { return res.status(502).json({ error: '向 Waffo 查单失败：' + ((e && e.message) || e) }); }
    if (!o) return res.status(400).json({ error: 'Waffo 侧查不到对应订单（' + order.outTradeNo + '）', status: order.status });
    if (o.status === 'completed') {
      order.status = 'paid';
      order.paidAt = Date.now();
      order.orderId = o.id || order.orderId || '';
      order.buyerEmail = o.buyerEmail || order.buyerEmail || '';
      delete order.lastError;
      saveOrders();
      deliverOrder(order);
      return res.json({ ok: true, status: order.status, orderId: o.id });
    }
    return res.status(400).json({ error: 'Waffo 侧订单状态是 ' + (o.status || '未知') + '，不能发货', status: order.status, waffoStatus: o.status });
  });

  // 付款页：选套餐 -> 建单 -> 跳 Waffo 托管收银台（禁止 window.open，直接整页跳转）
  app.get('/waffo/pay', (req, res) => {
    const base = seo.baseUrl(req);
    if (!activeFor(req)) {
      const head = seo.head({ title: `Waffo 支付未开通 - ${seo.SITE_NAME}`, canonical: base + '/waffo/pay', noindex: true, type: 'website' });
      return sendHtml(res, shell(head, '<div class="seo-wrap"><h1>Waffo 国际支付还没开通</h1><p>请稍后再来。</p></div>'));
    }
    const cur = reqCurrency(req);
    const en = cur === 'USD';
    const sym = currencySymbol(cur);
    const T = en ? {
      title: 'Lamp Shop · Waffo International Checkout',
      desc: 'Buy DreamCase lamp packs with Visa / Mastercard / Apple Pay / Google Pay via Waffo Pancake. Lamps are credited automatically after payment.',
      siteName: 'DreamCase',
      kicker: 'Lamp Shop · Waffo International Checkout',
      h1: 'Pay with your card, light up works you love',
      hero: 'Visa / Mastercard / Apple Pay / Google Pay accepted. Waffo Pancake is the Merchant of Record; lamps are credited automatically after payment.',
      use1: 'Cards accepted', use2: 'Site-wide use', use3: 'Instant delivery',
      head: 'Choose a lamp pack', sub: 'More lamps, better value',
      badges: { starter: 'Try it', standard: 'Just right', premium: 'Stock up', exclusive: 'Best value' },
      best: 'Best unit price', unit: '/lamp', lamps: ' lamps', save: 'Save',
      cta: 'Pay with Waffo ›',
      tip: 'Priced in USD; your card issuer may settle in your local currency. Choosing a pack opens the Waffo hosted checkout, and lamps are credited automatically after payment.',
      legal: 'Lamps are virtual in-site items: no cash-out, no transfer, non-refundable except for platform errors.',
      creating: 'Creating order…', failed: 'Checkout failed', neterr: 'Network error, please retry',
      opening: 'Opening Waffo checkout for "', closing: '"…',
    } : {
      title: `灯火小铺 · Waffo 国际支付 - ${seo.SITE_NAME}`,
      desc: '用信用卡、Apple Pay、Google Pay 购买造梦橱窗灯火包（Waffo Pancake 收款），付款后灯火自动到账。',
      siteName: seo.SITE_NAME,
      kicker: '灯火小铺 · Waffo 国际支付',
      h1: '用国际卡，点亮喜欢的作品',
      hero: 'Visa / Mastercard / Apple Pay / Google Pay 均可；Waffo Pancake 为境外收单方（Merchant of Record），付款后灯火自动到账。',
      use1: '支持国际卡', use2: '全站通用', use3: '付款即到账',
      head: '挑一包灯火', sub: '越往后，每盏越划算',
      badges: { starter: '先试试', standard: '刚好够', premium: '多囤点', exclusive: '一次备足' },
      best: '单盏最低', unit: '/盏', lamps: ' 盏灯火', save: '比首档省 ',
      cta: '用 Waffo 付款 ›',
      tip: '按人民币（CNY）计价；发卡行可能按当地货币入账。点选套餐后会跳到 Waffo 托管收银台完成付款，付款后灯火自动到账。与微信扫码、支付宝同价。',
      legal: '灯火为站内虚拟道具，不可提现、不可转让；除平台原因外不退款。',
      creating: '正在创建订单…', failed: '下单失败', neterr: '网络错误，请重试',
      opening: '正在为你打开「', closing: '」的 Waffo 收银台…',
    };
    const headHtml = seo.head({
      title: en ? `${T.title} - ${T.siteName}` : T.title,
      description: T.desc,
      canonical: base + '/waffo/pay', noindex: true, type: 'website',
    });
    const list = payGoods(cur).slice().sort((a, b) => (Number(a.amountMinor) || 0) - (Number(b.amountMinor) || 0));
    const units = list.map(g => (Number(g.lamps) > 0 ? (Number(g.amountMinor) || 0) / 100 / Number(g.lamps) : 0));
    const baseUnit = units.length ? units[0] : 0;
    const minUnit = Math.min.apply(null, units.filter(n => n > 0).concat([Infinity]));
    const EN_PACK = { starter: 'Trial Pack', standard: 'Standard Pack', premium: 'Pro Pack', exclusive: 'Ultimate Pack' };
    const comma = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    const goodsHtml = list.map((g, i) => {
      const unit = units[i];
      const savePct = (baseUnit > 0 && unit > 0 && i > 0) ? Math.round((1 - unit / baseUnit) * 100) : 0;
      const badge = (minUnit !== Infinity && unit > 0 && unit === minUnit && list.length > 1) ? T.best : (T.badges[g.id] || '');
      const pid = seo.esc(g.id);
      const name = en && EN_PACK[g.id] ? `${EN_PACK[g.id]} · ${comma(Number(g.lamps) || 0)} Lamps` : g.name;
      const s = seo.esc(String(name || ''));
      const m = s.match(en ? /^(.*?)(\d[\d,]*\s*Lamps)$/ : /^(.*?)(\d[\d,]*\s*灯火)$/);
      const nameHtml = m ? `${m[1]}<b class="waffo-goods-num">${m[2]}</b>` : s;
      const saveHtml = savePct > 0 ? `<em>${seo.esc(T.save)}${savePct}%</em>` : '';
      return `
      <button type="button" class="waffo-goods" data-product="${pid}" data-name="${s}" data-amount="${g.amountText}" data-currency="${cur}">
        <span class="waffo-goods-top">
          <img class="waffo-goods-icon" src="/lamp-packs/${pid}.png" alt="" />
          <span class="waffo-goods-name">${nameHtml}${badge ? `<i class="waffo-goods-badge">${seo.esc(badge)}</i>` : ''}</span>
        </span>
        <span class="waffo-goods-price">${sym}${g.amountText}</span>
        <span class="waffo-goods-meta">
          <b>${comma(Number(g.lamps) || 0)}${seo.esc(T.lamps)}</b><i>${sym}${unit > 0 ? unit.toFixed(en ? 4 : 3) : (en ? '0.0000' : '0.000')}${seo.esc(T.unit)}</i>${saveHtml}
        </span>
        <span class="waffo-goods-cta">${seo.esc(T.cta)}</span>
      </button>`;
    }).join('');
    const block = `${WAFFO_PAGE_CSS}<div id="seoContent" class="seo-wrap waffo-page">
      <div class="waffo-card">
        <div class="waffo-lang" role="group" aria-label="Language / 语言">
          <button type="button" data-go="/waffo/pay" class="${en ? '' : 'is-on'}">中文 · CNY</button>
          <button type="button" data-go="/en/waffo/pay" class="${en ? 'is-on' : ''}">English · USD</button>
        </div>
        <div class="waffo-hero">
          <span class="waffo-kicker">${seo.esc(T.kicker)}</span>
          <h1>${seo.esc(T.h1)}</h1>
          <p>${seo.esc(T.hero)}</p>
        </div>
        <div class="waffo-uses">
          <div class="waffo-use"><b>💳</b>${seo.esc(T.use1)}</div>
          <div class="waffo-use"><b>✦</b>${seo.esc(T.use2)}</div>
          <div class="waffo-use"><b>✓</b>${seo.esc(T.use3)}</div>
        </div>
        <div class="waffo-section-head"><b>${seo.esc(T.head)}</b><span>${seo.esc(T.sub)}</span></div>
        <div class="waffo-goods-row">${goodsHtml}</div>
        <p class="waffo-tip">${seo.esc(T.tip)}</p>
        <p class="waffo-tip waffo-legal">${seo.esc(T.legal)}</p>
        <div id="waffoMsg" class="waffo-msg" role="status"></div>
      </div>
    </div>
    <script>
    (function(){
      var msg=document.getElementById('waffoMsg');
      var T={creating:${JSON.stringify(T.creating)},failed:${JSON.stringify(T.failed)},neterr:${JSON.stringify(T.neterr)},opening:${JSON.stringify(T.opening)},closing:${JSON.stringify(T.closing)}};
      Array.prototype.slice.call(document.querySelectorAll('.waffo-lang button')).forEach(function(b){
        b.addEventListener('click',function(){ location.href=b.getAttribute('data-go'); });
      });
      var btns=Array.prototype.slice.call(document.querySelectorAll('.waffo-goods'));
      var preset=new URLSearchParams(location.search).get('product')||'';
      function pay(btn){
        if(btn.disabled)return;
        msg.textContent=T.creating;
        btns.forEach(function(b){b.disabled=true;});
        fetch('/api/waffo/create',{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',
          body:JSON.stringify({productId:btn.getAttribute('data-product'),currency:btn.getAttribute('data-currency')||''})})
        .then(function(r){return r.json().then(function(d){return {ok:r.ok,d:d};});})
        .then(function(x){
          if(!x.ok||!x.d.checkoutUrl){msg.textContent=x.d.error||T.failed;btns.forEach(function(b){b.disabled=false;});return;}
          location.href=x.d.checkoutUrl;
        }).catch(function(){msg.textContent=T.neterr;btns.forEach(function(b){b.disabled=false;});});
      }
      btns.forEach(function(btn){ btn.addEventListener('click',function(){pay(btn);}); });
      if(preset){
        var hit=btns.filter(function(b){return b.getAttribute('data-product')===preset;})[0];
        if(hit){
          hit.classList.add('is-preset');
          history.replaceState(null,'',location.pathname);
          msg.textContent=T.opening+hit.getAttribute('data-name')+T.closing;
          pay(hit);
        }
      }
    })();
    </script>`;
    sendHtml(res, shell(headHtml, block));
  });

  // 回跳结果页：只显示"正在确认"，前端轮询订单状态（以 Webhook 落库为准，不信任 URL 参数）
  app.get('/waffo/return', (req, res) => {
    const base = seo.baseUrl(req);
    const en = String((req.query && req.query.lang) || '') === 'en' || reqCurrency(req) === 'USD';
    const T = en ? {
      title: 'Confirming payment',
      h1: 'Confirming your payment',
      wait: 'Payment received. Confirming delivery, please wait…',
      noOrder: 'No order number found. Check your site messages for delivery updates.',
      lampDone: 'Payment successful — lanterns credited! Taking you back to the shop…',
      lightDone: 'Payment successful — your work is now lit up on the homepage!',
      tipDone: 'Payment successful — your tip has been sent to the author!',
      paid: 'Paid, delivering now…',
      slow: 'Still confirming your payment. You will receive a site message once it is delivered. Order: ',
      neterr: 'Unable to confirm right now. Please check again shortly. Order: ',
      back: 'Back to home',
      lampLink: 'Go to lamp shop',
    } : {
      title: '支付结果确认',
      h1: '正在确认支付结果',
      wait: '支付已提交，正在确认到账，请稍候…',
      noOrder: '没有订单号，请到推荐页或站内消息查看灯火是否到账。',
      lampDone: '支付成功，灯火已到账！2 秒后带你回到推荐页…',
      lightDone: '点亮成功！作品已在首页「梦友推荐」展示，2 秒后返回作品页…',
      tipDone: '鸡腿已送到！作者会在「我的余额」看到这笔打赏，2 秒后返回作品页…',
      paid: '已支付，正在把权益送进账户…',
      slow: '支付结果还在确认中，到账后会有站内消息。订单号：',
      neterr: '暂时无法确认，请稍后到推荐页查看。订单号：',
      back: '返回首页',
      lampLink: '去推荐页看灯火',
    };
    const headHtml = seo.head({
      title: `${T.title} - ${seo.SITE_NAME}`,
      canonical: base + '/waffo/return', noindex: true, type: 'website',
    });
    const block = `${WAFFO_PAGE_CSS}<div id="seoContent" class="seo-wrap waffo-return">
      <div class="waffo-card">
        <h1>${seo.esc(T.h1)}</h1>
        <div class="waffo-state" id="waffoState">
          <span class="waffo-spinner"></span>
          <p id="waffoReturnMsg" class="waffo-return-msg" role="status">${seo.esc(T.wait)}</p>
        </div>
        <div class="waffo-return-actions">
          <a class="waffo-link" href="/promote">${seo.esc(T.lampLink)}</a>
          <a class="waffo-link" href="/">${seo.esc(T.back)}</a>
        </div>
      </div>
    </div>
    <script>
    (function(){
      var q=new URLSearchParams(location.search);
      var outTradeNo=q.get('outTradeNo')||'';
      var en=${JSON.stringify(en)};
      var T={noOrder:${JSON.stringify(T.noOrder)},lampDone:${JSON.stringify(T.lampDone)},lightDone:${JSON.stringify(T.lightDone)},tipDone:${JSON.stringify(T.tipDone)},paid:${JSON.stringify(T.paid)},slow:${JSON.stringify(T.slow)},neterr:${JSON.stringify(T.neterr)}};
      var msg=document.getElementById('waffoReturnMsg');
      var state=document.getElementById('waffoState');
      if(!outTradeNo){msg.textContent=T.noOrder;return;}
      var tries=0;
      function poll(){
        fetch('/api/waffo/order/'+encodeURIComponent(outTradeNo),{credentials:'same-origin',cache:'no-store'})
        .then(function(r){return r.json();})
        .then(function(d){
          if(d && d.status==='delivered'){
            state.classList.add('waffo-done');
            var workUrl=d.workId?(en?'/en/w/':'/w/')+encodeURIComponent(d.workId):'';
            var backUrl=d.kind==='lamp'?(en?'/en/promote':'/promote'):(workUrl||(en?'/en':'/'));
            msg.textContent=d.kind==='light'?T.lightDone:(d.kind==='tip'?T.tipDone:T.lampDone);
            setTimeout(function(){location.replace(backUrl);},2000);
            return;
          }
          if(d && d.status==='paid'){msg.textContent=T.paid;}
          if(++tries<12){setTimeout(poll,1500);}
          else{msg.textContent=T.slow+outTradeNo;}
        }).catch(function(){ if(++tries<12){setTimeout(poll,1500);} else{msg.textContent=T.neterr+outTradeNo;} });
      }
      poll();
    })();
    </script>`;
    sendHtml(res, shell(headHtml, block));
  });

  // 2026-12-25：已发货的打赏/点亮单并入作者余额与首页点亮状态（alipay-pay 统一口径）
  if (typeof registerSupportOrdersSource === 'function') {
    registerSupportOrdersSource(() => waffoOrders.filter(o => o && (o.kind === 'tip' || o.kind === 'light') && o.status === 'delivered'));
  }

  // 启动提示：启用且有待支付单时记一笔日志（Waffo 的回调走 Webhook，无需主动补单循环）
  if (enabled()) log('已启用，模式 ' + conf.mode + '，店铺 ' + conf.storeId + '，商品档位 ' + Object.keys(conf.products).join('/'));
}
