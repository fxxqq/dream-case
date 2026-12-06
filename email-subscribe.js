/**
 * 星梦期刊 · 邮箱订阅（2026-12-02）
 *
 * 为什么单独一个模块，而不是塞进 email-auth.js：
 *   1. email-auth.js 管的是「绑定邮箱 / 找回密码」的事务邮件，频控严（同邮箱每天 10 条、
 *      全局每天 200 条）、验证码存内存、显式关退订链接。期刊订阅是主动订阅的营销邮件，
 *      要带退订链接、要群发、要长期留名单。两套逻辑混在一起，任何一边改动都可能把找回密码带崩。
 *   2. 状态、密钥、token 全部独立文件：data/journal-subscribers.json + data/journal-sub-key.txt。
 *      只有阿里云 DM 的 AK / 发信地址从 data/email.json 只读复用——同一家服务商，不重复配置。
 *   3. 本模块不 require email-auth.js，也不碰它的 codes.json / 内存 store。订阅群发再多，
 *      验证码那条路的计数器一分不动。
 *
 * 流程：
 *   填邮箱 → 发确认邮件（链接带 24h 有效的 token）→ 点链接确认 → 进名单。
 *   每封期刊邮件带独立退订 token，点退订页再确认一次（防邮件客户端预读链接误退订）。
 *
 * 刊种（2026-12-04）：week / month / both 三选一，订阅表单自选；已确认的邮箱改刊种
 *   直接生效、不再发确认信——站长反馈的「已经订阅过了还发确认邮件、又收不到」就是这封。
 *   退订同样按刊种：只退周刊 / 只退月刊 / 全退，同一条记录用 freq 表示当前生效范围。
 *
 * 合规：邮件正文自带明文退订链接；DM 的 UnSubscribeLinkType 保持 disabled（不叠阿里云的
 * 自动退订块），ClickTrace=0（不给营销邮件加点击追踪，降低进垃圾箱概率）。
 */

const https = require('https');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const API_HOST = 'dm.aliyuncs.com';
const API_VERSION = '2015-11-23';

const RULE = {
  resendMs: 60 * 1000,          // 同邮箱确认邮件重发间隔
  perIpHour: 10,                // 同 IP 每小时订阅请求上限
  globalPerDay: 200,            // 确认邮件日上限（与验证码的 200 分开算，只受阿里云总量约束）
  confirmTtlMs: 24 * 3600 * 1000,
  maxKeep: 20000,               // 名单上限，超了拒新订阅，防脚本灌库
};

// RFC3986 编码（阿里云签名专用：空格→%20，*→%2A，~ 不编码）
function pe(s) {
  return encodeURIComponent(String(s))
    .replace(/!/g, '%21').replace(/'/g, '%27').replace(/\(/g, '%28')
    .replace(/\)/g, '%29').replace(/\*/g, '%2A');
}

// RPC 1.0 签名 + HTTPS 提交。与 email-auth.js 里的同名函数是「同算法的两份副本」，
// 刻意不共享：那边改签名参数时不会连累订阅，这边出问题也不会污染验证码发信。
function callApi(action, biz, conf) {
  return new Promise((resolve, reject) => {
    const now = new Date();
    const pad = n => String(n).padStart(2, '0');
    const ts = now.getUTCFullYear() + '-' + pad(now.getUTCMonth() + 1) + '-' + pad(now.getUTCDate())
      + 'T' + pad(now.getUTCHours()) + ':' + pad(now.getUTCMinutes()) + ':' + pad(now.getUTCSeconds()) + 'Z';
    const params = Object.assign({
      Format: 'JSON',
      Version: API_VERSION,
      AccessKeyId: conf.accessKeyId,
      SignatureMethod: 'HMAC-SHA1',
      SignatureVersion: '1.0',
      SignatureNonce: crypto.randomUUID(),
      Timestamp: ts,
      RegionId: conf.regionId || 'cn-hangzhou',
      Action: action,
    }, biz || {});
    const canonical = Object.keys(params).sort()
      .map(k => pe(k) + '=' + pe(params[k])).join('&');
    const stringToSign = 'POST&' + pe('/') + '&' + pe(canonical);
    const sig = crypto.createHmac('sha1', conf.accessKeySecret + '&')
      .update(stringToSign, 'utf8').digest('base64');
    const body = canonical + '&Signature=' + pe(sig);

    const req = https.request({
      host: API_HOST,
      path: '/',
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Content-Length': Buffer.byteLength(body, 'utf8'),
      },
      timeout: 15000,
    }, res => {
      let out = '';
      res.setEncoding('utf8');
      res.on('data', c => { out += c; });
      res.on('end', () => {
        let json;
        try { json = JSON.parse(out); }
        catch {
          return reject(Object.assign(new Error('邮件服务返回非法响应'),
            { code: 'BAD_RESPONSE_' + res.statusCode }));
        }
        if (res.statusCode < 200 || res.statusCode >= 300 || (json.Code && json.Code !== 'Success')) {
          return reject(Object.assign(new Error(json.Message || json.Code || '邮件服务异常'),
            { code: json.Code || ('HTTP_' + res.statusCode) }));
        }
        resolve(json);
      });
    });
    req.on('timeout', () => req.destroy(Object.assign(new Error('邮件服务超时'), { code: 'TIMEOUT' })));
    req.on('error', e => reject(Object.assign(e, { code: e.code || 'NETWORK' })));
    req.write(body);
    req.end();
  });
}

function makeCipher(secret) {
  const key = crypto.createHash('sha256').update(secret).digest();
  return {
    enc(plain) {
      const iv = crypto.randomBytes(12);
      const c = crypto.createCipheriv('aes-256-gcm', key, iv);
      const out = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
      return iv.toString('hex') + ':' + c.getAuthTag().toString('hex') + ':' + out.toString('hex');
    },
    dec(text) {
      const parts = String(text || '').split(':');
      if (parts.length !== 3) return '';
      try {
        const c = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(parts[0], 'hex'));
        c.setAuthTag(Buffer.from(parts[1], 'hex'));
        return Buffer.concat([c.update(Buffer.from(parts[2], 'hex')), c.final()]).toString('utf8');
      } catch { return ''; }
    },
  };
}

function normalizeEmail(raw) {
  return String(raw || '').trim().toLowerCase();
}
function emailOk(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) && email.length <= 120;
}
function maskEmail(email) {
  const s = String(email || '');
  const i = s.indexOf('@');
  if (i <= 0) return s.slice(0, 2) + '***';
  const name = s.slice(0, i), host = s.slice(i);
  const head = name.length <= 2 ? name.slice(0, 1) : name.slice(0, 2);
  return head + '***' + host;
}
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, m =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}
function todayKey() { return new Date().toISOString().slice(0, 10); }

// 刊种口径（2026-12-04）：只认这三个值，旧记录没 freq 或值脏了都按 both 兼容，别凭空多出一种状态。
function normFreq(v) {
  return v === 'week' || v === 'month' || v === 'both' ? v : 'both';
}
function freqSet(freq) {
  if (freq === 'both') return ['week', 'month'];
  return freq === 'week' || freq === 'month' ? [freq] : [];
}
function setToFreq(set) {
  const w = set.indexOf('week') >= 0, m = set.indexOf('month') >= 0;
  return w && m ? 'both' : (w ? 'week' : (m ? 'month' : ''));
}
function freqLabel(freq) {
  return freq === 'week' ? '周刊（每周一）' : freq === 'month' ? '月刊（每月 1 日）' : '周刊 + 月刊';
}

function createJournalSubService(opts) {
  const dataDir = opts.dataDir;
  const log = opts.log || function () {};
  try { if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true }); }
  catch { /* 建不出来就走降级，不让全站起不来 */ }

  const stateFile = path.join(dataDir, 'journal-subscribers.json');
  const keyFile = path.join(dataDir, 'journal-sub-key.txt');
  const confFile = path.join(dataDir, 'email.json');

  // 独立密钥：不读 email-key.txt。以后重置邮箱绑定密钥也不会把订阅名单变成乱码。
  const secret = (() => {
    if (process.env.JOURNAL_SUB_SECRET) return String(process.env.JOURNAL_SUB_SECRET);
    try {
      const s = fs.readFileSync(keyFile, 'utf8').trim();
      if (s) return s;
    } catch { /* 首次运行 */ }
    const s = crypto.randomBytes(32).toString('hex');
    try { fs.writeFileSync(keyFile, s, { mode: 0o600 }); } catch { /* 用进程内的 */ }
    return s;
  })();
  const cipher = makeCipher(secret);
  const digest = v => crypto.createHmac('sha256', secret).update(String(v)).digest('hex');

  let conf = {};
  function loadConf() {
    try { conf = JSON.parse(fs.readFileSync(confFile, 'utf8')) || {}; }
    catch { conf = {}; }
  }
  loadConf();
  if (typeof setInterval === 'function') {
    const t = setInterval(loadConf, 5 * 60 * 1000);
    if (t && t.unref) t.unref();
  }
  function creds() {
    return {
      accessKeyId: process.env.ALIYUN_DM_AK_ID || conf.accessKeyId || '',
      accessKeySecret: process.env.ALIYUN_DM_AK_SECRET || conf.accessKeySecret || '',
    };
  }
  function ready() {
    const c = creds();
    return !!(conf.enabled && c.accessKeyId && c.accessKeySecret && conf.accountName);
  }
  function accountName() { return String(conf.accountName || 'noreply@mail.zm94.com'); }
  function fromAlias() { return String(conf.fromAlias || '造梦橱窗'); }

  let state = { list: [], sent: {} };
  function loadState() {
    try {
      const s = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
      if (s && typeof s === 'object') {
        state.list = Array.isArray(s.list) ? s.list : [];
        state.sent = (s.sent && typeof s.sent === 'object') ? s.sent : {};
      }
    } catch { /* 首次运行 */ }
  }
  loadState();
  function saveState() {
    try { fs.writeFileSync(stateFile, JSON.stringify(state), { mode: 0o600 }); }
    catch (e) { log('journal_sub_save_err', { d: e.message }); }
  }
  function flushPending() {
    // pending 记录保存的是 token 摘要 + 明文邮箱密文；确认前不进正式名单
    saveState();
  }

  // 频控状态只在内存里：重启后清掉即可，不值得为订阅再写一个文件
  const ipHits = {};
  function ipLimited(ip) {
    const k = String(ip || 'unknown');
    const now = Date.now();
    const arr = (ipHits[k] || []).filter(t => now - t < 3600000);
    if (arr.length >= RULE.perIpHour) { ipHits[k] = arr; return true; }
    arr.push(now);
    ipHits[k] = arr;
    return false;
  }

  function findByHash(h) { return state.list.find(x => x.hash === h); }
  function findByToken(token, field) {
    if (!token) return null;
    const h = digest(token);
    return state.list.find(x => x[field] === h) || null;
  }
  function pendingCount() {
    return state.list.filter(x => !x.confirmedAt && !x.unsubAt && (Date.now() - (x.createdAtMs || 0) < RULE.confirmTtlMs)).length;
  }

  // 邮件正文：纯 inline style + table，兼容 QQ / 163 / Gmail；不放外链图片（垃圾邮件特征）
  function wrapHtml(title, inner, unsubUrl) {
    const site = fromAlias();
    return `<div style="margin:0;padding:24px 0;background:#f5f5fa;font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',Arial,sans-serif;color:#1f2330">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;margin:0 auto;background:#fff;border-radius:16px;overflow:hidden">
        <tr><td style="padding:22px 28px 14px;border-bottom:1px solid #eef0f6">
          <b style="font-size:18px;color:#5b5bd6">✦ ${esc(site)} · 星梦期刊</b>
        </td></tr>
        <tr><td style="padding:22px 28px 8px;font-size:14px;line-height:1.8">${inner}</td></tr>
        <tr><td style="padding:14px 28px 26px;font-size:11px;line-height:1.8;color:#9aa0b3;border-top:1px solid #eef0f6">
          ${unsubUrl ? `不想再收到这类邮件？<a href="${esc(unsubUrl)}" style="color:#7a8095">一键退订</a><br>` : ''}
          此邮件由 ${esc(site)} 自动发送，请勿直接回复。
        </td></tr>
      </table>
    </div>`;
  }

  async function deliver(email, subject, html, text) {
    const params = {
      AccountName: accountName(),
      AddressType: 1,
      ToAddress: email,
      Subject: subject,
      HtmlBody: html,
      TextBody: text,
      FromAlias: fromAlias(),
      ReplyToAddress: 'false',
      // 用自己的退订链接，不让阿里云再叠一个；也不加点击追踪（营销邮件进箱率考虑）
      UnSubscribeLinkType: 'disabled',
      UnSubscribeFilterLevel: 'disabled',
      ClickTrace: '0',
    };
    const retry = /^(InvalidMailAddress\.NotFound|THROTTLING|SEND_COUNT_LIMIT|ServiceUnavailable|HTTP_5\d\d)$/i;
    let last;
    for (let i = 0; i < 3; i++) {
      try {
        await callApi('SingleSendMail', params, Object.assign({}, conf, creds()));
        return { ok: true };
      } catch (e) {
        last = e;
        if (!retry.test(e.code || '') || i === 2) break;
        await new Promise(r => setTimeout(r, 800 * (i + 1)));
      }
    }
    return { ok: false, error: last.message, code: last.code || 'SEND_FAIL' };
  }

  /**
   * 提交订阅：发确认邮件。返回 { ok, already?, devUrl?, error?, code? }
   * devUrl 只在通道未配置（本地开发）时给，生产环境永远不下发 token。
   */
  async function subscribe(emailRaw, ip, subOpts) {
    const email = normalizeEmail(emailRaw);
    if (!emailOk(email)) return { ok: false, error: '邮箱格式不正确', code: 'BAD_EMAIL' };
    if (ipLimited(ip)) return { ok: false, error: '操作太频繁，请稍后再试', code: 'LIMITED' };
    if (state.list.length >= RULE.maxKeep) return { ok: false, error: '订阅名额已满', code: 'FULL' };
    // 刊种前端单选传入；非法值落回 both，不给「两个都不订」的空记录留门
    const want = normFreq(subOpts && subOpts.freq);
    const label = freqLabel(want);

    const hash = digest(email);
    const found = findByHash(hash);
    const now = Date.now();
    let rec;
    if (found) {
      if (found.confirmedAt && !found.unsubAt) {
        // 12-04 站长反馈的核心问题：已确认的邮箱改刊种不该再收一封确认信，也根本收不到。
        // 双重确认的意义是「证明邮箱属于提交人」，这一步早已完成；改刊种只影响本人收件箱，直接生效。
        const have = normFreq(found.freq);
        if (have === want) return { ok: true, already: true, freq: have };
        found.freq = want;
        saveState();
        log('journal_sub_freq', { email: maskEmail(email), freq: want });
        return { ok: true, updated: true, freq: want };
      }
      if (found.unsubAt) {
        // 退订过又来订：换 token 重走确认，保留原记录（一条邮箱一行，不刷库）
        found.unsubAt = '';
        found.confirmedAt = '';
        found.token = '';
        found.confirmAtMs = 0;
      } else if (found.freq === want && now - (found.confirmSentAtMs || 0) < RULE.resendMs) {
        // 待确认且刊种没变：60 秒内重复点静默返回，不再发一封
        return { ok: true, pending: true, freq: want };
      }
      rec = found;
      // 待确认期间改了刊种就作废旧链接重发（邮件正文写的是旧刊种，不能让 token 对不上）
      rec.freq = want;
      rec.confirmSentAtMs = now;
      rec.createdAt = rec.createdAt || new Date(now).toISOString();
      rec.createdAtMs = rec.createdAtMs || now;
    } else {
      rec = {
        email: cipher.enc(email), hash, freq: want,
        token: '', unsub: '', confirmedAt: '', unsubAt: '',
        createdAt: new Date(now).toISOString(), createdAtMs: now,
        confirmSentAtMs: now,
      };
      state.list.push(rec);
    }

    if (pendingCount() > RULE.globalPerDay) {
      return { ok: false, error: '订阅通道繁忙，请明天再试', code: 'GLOBAL_LIMIT' };
    }

    const token = crypto.randomBytes(24).toString('base64url');
    const unsubToken = crypto.randomBytes(24).toString('base64url');
    rec.token = digest(token);              // 确认链接：只留摘要，点一次即作废
    rec.unsub = digest(unsubToken);         // 退订链接：摘要用来查人
    rec.unsubCipher = cipher.enc(unsubToken); // 密文留着发信时还原明文（不像确认 token 用一次就扔）
    flushPending();

    const link = ((subOpts && subOpts.origin) || opts.origin || 'https://zm94.com').replace(/\/+$/, '')
      + '/journal/sub/confirm?token=' + encodeURIComponent(token);
    const safeEmail = esc(email);
    const html = wrapHtml('确认订阅', `
      <p style="margin:0 0 14px">你（${safeEmail}）刚刚订阅了 <b>星梦期刊</b>：<b>${esc(label)}</b>，每期送上这一期上榜的好作品。</p>
      <p style="margin:0 0 18px">点下面这个按钮确认一下，就算订好了：</p>
      <p style="margin:0 0 16px"><a href="${esc(link)}" style="display:inline-block;background:#5b5bd6;color:#fff;text-decoration:none;padding:10px 22px;border-radius:10px;font-size:14px">确认订阅</a></p>
      <p style="margin:0;color:#7a8095;font-size:12px">链接 24 小时内有效。如果不是你本人操作，忽略这封邮件即可，不会订阅成功。</p>`);
    const text = `你（${email}）订阅了造梦橱窗星梦期刊（${label}）。\n确认订阅（24 小时内有效）：${link}\n\n如果不是你本人操作，请忽略这封邮件。`;

    if (!ready()) {
      // 本地没配通道：控制台打印链接，接口回 devUrl 供页面直接点，方便整条链路验证
      console.log(`[journal-sub:local] ${maskEmail(email)} [${want}] 确认链接 ${link}`);
      return { ok: true, mode: 'local', devUrl: link, freq: want };
    }
    const r = await deliver(email, '【造梦橱窗】确认订阅星梦期刊', html, text);
    if (!r.ok) {
      rec.confirmSentAtMs = 0;  // 发失败就放行重试，不占 60 秒冷却
      saveState();
      log('journal_sub_send', { email: maskEmail(email), ok: false, d: r.code });
      return { ok: false, error: '确认邮件发送失败，请稍后再试', code: r.code };
    }
    log('journal_sub_send', { email: maskEmail(email), ok: true, freq: want });
    return { ok: true, mode: 'live', freq: want };
  }

  /** 点确认链接：token 一次性、24h 有效。返回 { ok, email?, freq?, error? } */
  function confirm(token) {
    const rec = findByToken(token, 'token');
    if (!rec) return { ok: false, error: '链接无效，或已经确认过了' };
    if (rec.confirmedAt) return { ok: true, email: cipher.dec(rec.email), freq: normFreq(rec.freq), already: true };
    if (rec.unsubAt) return { ok: false, error: '这个链接已失效，请重新订阅' };
    if (Date.now() - (rec.confirmSentAtMs || rec.createdAtMs || 0) > RULE.confirmTtlMs) {
      return { ok: false, error: '链接已过期（24 小时），请重新订阅' };
    }
    rec.confirmedAt = new Date().toISOString();
    rec.freq = normFreq(rec.freq);
    rec.token = '';                 // 一次性：确认后立刻作废，防反复点
    saveState();
    log('journal_sub_confirm', { email: maskEmail(cipher.dec(rec.email)), ok: true, freq: rec.freq });
    return { ok: true, email: cipher.dec(rec.email), freq: rec.freq };
  }

  /** 退订页二次确认时用（GET 只读出邮箱和当前刊种，POST 才真退） */
  function previewUnsub(token) {
    const rec = findByToken(token, 'unsub');
    if (!rec || !rec.confirmedAt) return null;
    return {
      email: cipher.dec(rec.email), masked: maskEmail(cipher.dec(rec.email)),
      freq: rec.unsubAt ? '' : normFreq(rec.freq),
    };
  }

  /** 12-04：退订也分刊种。只退其一就改 freq、人还留着；两个都退了才打 unsubAt。 */
  function unsubscribe(token, freqRaw) {
    const rec = findByToken(token, 'unsub');
    if (!rec) return { ok: false, error: '链接无效，或已经退订过了' };
    const freq = normFreq(freqRaw);   // 老邮件里的链接没有 freq 参数 → 全退，跟旧行为一致
    const have = rec.unsubAt ? '' : normFreq(rec.freq);
    if (!have || !freqSet(freq).some(t => freqSet(have).indexOf(t) >= 0)) {
      return { ok: true, masked: maskEmail(cipher.dec(rec.email)), freq: have, noChange: true };
    }
    const left = freqSet(have).filter(t => freqSet(freq).indexOf(t) < 0);
    const next = setToFreq(left);
    if (next) rec.freq = next;
    else rec.unsubAt = new Date().toISOString();   // freq 保留最后一次的值，退订开关是 unsubAt
    saveState();
    log('journal_sub_unsub', { email: maskEmail(cipher.dec(rec.email)), ok: true, removed: freq, left: next });
    return { ok: true, masked: maskEmail(cipher.dec(rec.email)), freq: next, removed: freq };
  }

  function status(emailRaw) {
    const email = normalizeEmail(emailRaw);
    if (!emailOk(email)) return { subscribed: false, freq: '' };
    const rec = findByHash(digest(email));
    const active = !!(rec && rec.confirmedAt && !rec.unsubAt);
    return { subscribed: active, freq: active ? normFreq(rec.freq) : '' };
  }

  /** 后台看名单：只出脱敏邮箱 + 状态，密文和 token 不出后端 */
  function list() {
    return state.list.map(x => {
      const mail = cipher.dec(x.email);
      return {
        masked: maskEmail(mail),
        freq: x.freq,
        confirmedAt: x.confirmedAt || '',
        createdAt: x.createdAt || '',
        unsubAt: x.unsubAt || '',
      };
    }).sort((a, b) => String(b.confirmedAt || b.createdAt).localeCompare(String(a.confirmedAt || a.createdAt)));
  }
  function counts() {
    const active = state.list.filter(x => x.confirmedAt && !x.unsubAt);
    return {
      active: active.length,
      week: active.filter(x => x.freq === 'both' || x.freq === 'week').length,
      month: active.filter(x => x.freq === 'both' || x.freq === 'month').length,
      pending: pendingCount(),
      unsub: state.list.filter(x => x.unsubAt).length,
    };
  }

  /**
   * 出刊群发。key 形如 week:7，写过 sent 就不再发——服务器重启、定时任务重跑都不重复打扰。
   * issue 用 journalBuild 的快照，名次还在攒分中，邮件里会注明「终榜 7 天后落定」。
   */
  async function sendIssue(issue, key, origin) {
    if (!issue || !ready()) return { ok: false, skipped: true };
    if (state.sent[key]) return { ok: false, skipped: true };
    const type = issue.type === 'month' ? 'month' : 'week';
    const targets = state.list.filter(x =>
      x.confirmedAt && !x.unsubAt && (x.freq === 'both' || x.freq === type));
    if (!targets.length) return { ok: false, skipped: true };

    const base = String(origin || 'https://zm94.com').replace(/\/+$/, '');
    const label = type === 'month' ? '月榜' : '周榜';
    const subject = `【造梦橱窗】星梦期刊 · ${label}第 ${issue.no} 期`;
    const top = (issue.list || []).slice(0, 5);
    const ch = issue.champion;
    const cover = ch && ch.thumb
      ? `<img src="${esc(ch.thumb.indexOf('/uploads/') === 0 ? base + '/t/600' + ch.thumb.slice('/uploads'.length) : ch.thumb)}" alt="" style="width:100%;max-width:560px;height:auto;display:block;border-radius:10px;margin:0 0 14px" />`
      : '';
    const rows = top.map(w => {
      const url = base + '/w/' + encodeURIComponent(w.id);
      const author = w.anonymous ? '匿名' : '@' + w.author;
      return `<tr><td style="padding:9px 0;border-bottom:1px solid #eef0f6">
        <span style="display:inline-block;width:22px;color:#5b5bd6;font-weight:600">${esc(w.rank)}</span>
        <a href="${esc(url)}" style="color:#1f2330;text-decoration:none;font-weight:600">${esc(w.title)}</a>
        <span style="color:#9aa0b3;font-size:12px"> · ${esc(author)} · ${esc(w.score)} 分</span>
      </td></tr>`;
    }).join('');
    const st = issue.stats || {};
    const figures = [
      [issue.works || 0, '件新作'], [st.likes || 0, '获赞'],
      [st.favs || 0, '收藏'], [st.lamps || 0, '盏灯火'], [st.visitors || 0, '位访客'],
    ].map(x => `<td style="text-align:center;padding:10px 2px"><b style="display:block;font-size:17px;color:#5b5bd6">${esc(x[0])}</b><span style="font-size:11px;color:#9aa0b3">${x[1]}</span></td>`).join('');

    const fullUrl = base + '/journals?type=' + type + '&no=' + encodeURIComponent(issue.no);
    const inner = `
      <p style="margin:0 0 12px;font-size:16px;font-weight:600">第 ${esc(issue.no)} 期 · ${esc(issue.from)} – ${esc(issue.to)}</p>
      <p style="margin:0 0 14px;color:#7a8095">这一期的上榜作品，替你挑好了前 ${top.length} 件。周榜每周一出，月榜每月 1 日出。</p>
      ${cover}
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 14px;font-size:13px">${rows || '<tr><td style="padding:10px 0;color:#9aa0b3">这一期还没有作品上榜</td></tr>'}</table>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f7f7fb;border-radius:10px;margin:0 0 16px">${figures}</table>
      <p style="margin:0 0 14px"><a href="${esc(fullUrl)}" style="display:inline-block;background:#5b5bd6;color:#fff;text-decoration:none;padding:10px 22px;border-radius:10px;font-size:14px">翻开这一期 ›</a></p>
      <p style="margin:0;color:#9aa0b3;font-size:12px">名次暂定：上架不足 7 天的作品分数还会涨，终榜在 ${esc(issue.finalAt || '7 天后')} 落定。</p>`;

    let ok = 0, fail = 0;
    for (const rec of targets) {
      const email = cipher.dec(rec.email);
      if (!emailOk(email)) { fail++; continue; }
      const unsubUrl = base + '/journal/sub/unsubscribe?token=' + encodeURIComponent(cipher.dec(rec.unsubCipher || ''));
      const r = await deliver(email, subject, wrapHtml(label + '第 ' + issue.no + ' 期', inner, unsubUrl),
        `星梦期刊 ${label}第 ${issue.no} 期（${issue.from} – ${issue.to}）\n` +
        top.map(w => `${w.rank}. ${w.title} · ${w.score} 分`).join('\n') + `\n\n翻开这一期：${fullUrl}\n退订：${unsubUrl}`);
      if (r.ok) ok++; else fail++;
      // 阿里云单发有 QPS 限制，别一个循环猛打
      await new Promise(r2 => setTimeout(r2, 120));
    }
    if (ok > 0 || fail === 0) {
      state.sent[key] = new Date().toISOString();
      saveState();
    }
    log('journal_sub_issue', { key, ok, fail });
    return { ok: ok > 0, okCount: ok, failCount: fail };
  }

  function markKey(key) {
    if (!key || state.sent[key]) return false;
    state.sent[key] = new Date().toISOString();
    saveState();
    return true;
  }

  return {
    ready, subscribe, confirm, previewUnsub, unsubscribe, status,
    list, counts, sendIssue, markKey, maskEmail, normalizeEmail, emailOk, normFreq, freqLabel, RULE,
  };
}

module.exports = { createJournalSubService, RULE };
