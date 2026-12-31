/**
 * 造梦橱窗 - 后端服务
 * 支持：作品（网站/小程序/App/智能体/其他）投稿、搜索、分页、精选、榜单、
 *       作者主页、点赞、投诉、审核、管理端、限流与敏感词风控、工具推荐位
 */
const express = require('express');
const multer = require('multer');
const QRCode = require('qrcode');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
// 2026-12-23：支付宝「支持作品」订单模块实例（20-ssr-pages 注册 alipay-pay 后回填）；
// 首页「梦友推荐」注入在投点亮条（14-ads-points-pay）时读它的 activeLights()。
let lightPayApi = null;
const { spawn } = require('child_process');
const seo = require('./seo');
const { PLATFORMS, EXTRA } = require('./promo-guide');
const Icons = require('./frontend/icons'); // 站点 SVG 图标统一管理（SSR 直出时用 ICONS.xxx）
const md = require('./frontend/md');       // 作品简介的 Markdown 渲染（与前端共用同一份白名单实现）
const miniShowcase = require('./mini-showcase'); // 小程序体验页（/mini/:id）：推广位/广告位的落地页
const siteMeta = require('./site-meta');
// 星梦期刊 → 公众号文章：纯渲染模块，后台「一键生成」和本地导出共用同一份版式
const { renderWechatArticle } = require('./wechat-article');
// 短信验证码（阿里云号码认证 · 短信认证）：发码、校验、频控、手机号加密，见 sms-auth.js
const { createSmsService } = require('./sms-auth');
// 邮箱验证码（阿里云邮件推送 · SingleSendMail）：绑定邮箱 + 邮箱找回密码，见 email-auth.js
// 与短信通道彼此独立：短信通道没开通也不影响邮箱找回，反之亦然。
const { createEmailService } = require('./email-auth');
// 星梦期刊邮件订阅（2026-12-02）：独立模块、独立名单/密钥/频控，不碰上面的验证码通道。
// 用 try 包一层与 captcha 同理：单独发 server.js 时缺这个文件不能让全站起不来。
let createJournalSubService = null;
try { createJournalSubService = require('./email-subscribe').createJournalSubService; }
catch (e) { console.error('[journal-sub] 订阅模块加载失败：', e.message); }
// 人机验证（滑块拼图）：发码前问一句「是不是人」，见 captcha.js
const { createCaptchaService } = require('./captcha');
// 本地开发用的环境切换（线上自动关闭）：可把 /api 与 /uploads 转发到生产，见 dev-env.js
const createDevEnv = require('./dev-env');
// 作品关键词：自动生成 + 清洗（纯函数，迁移 / 测试脚本共用同一份）
// watchHitsOf：代理 IP / 翻墙类服务的关键词识别，命中只转人工，不自动拒（见 keywords.js）
const { autoKeywords, sanitizeKeywords, KW_MAX, KW_LEXICON, KW_CANON, watchHitsOf, canonTag, classifyKeywords } = require('./keywords');
// 站内搜索打分：拼音（全拼/声母）+ 匹配质量 + 长度惩罚。前台、后台、SEO 页共用这一份，
// 别再各写一套 includes —— 分开写的结果就是「搜同一个词，搜索结果页和 SEO 页排序不一样」。
const { createSearcher, norm: normSearchText, unitsOf, matchFull, matchAbbr } = require('./search-rank');
// 作品固定链接的候选词：纯函数造词，能不能用仍由下面的 workSlugParse 判（2026-12-10）
const { workSlugSuggestions } = require('./work-slug-suggest');

const PORT = process.env.PORT || 3000;
const REVIEW_MODE = process.env.REVIEW_MODE === '1'; // 打开后新投稿需审核

// DATA_DIR / UPLOAD_DIR 允许用环境变量指到别处（跑自动化测试时用临时目录，别碰正式数据）
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(__dirname, 'data');
const UPLOAD_DIR = process.env.UPLOAD_DIR ? path.resolve(process.env.UPLOAD_DIR) : path.join(__dirname, 'uploads');
// 正式站点域名：默认 zm94.com，线上用环境变量 SITE_ORIGIN / SITE_URL 覆盖。
// 换域名只改环境变量 + Nginx，代码里不要再写死域名。
const SITE_ORIGIN_DEFAULT = String(process.env.SITE_ORIGIN || process.env.SITE_URL || 'https://zm94.com')
  .trim().replace(/\/+$/, '');
// 旧域名已不再做 301 跳转（备案通过后直接切主域）。这里保留空数组作为兼容位：
// 白名单与互链识别仍读它，以后要临时认某个别名域名往里加即可，不影响默认域名。
const LEGACY_SITE_HOSTS = [];
const SITE_HOST_DEFAULT = (() => {
  try { return new URL(SITE_ORIGIN_DEFAULT).hostname.toLowerCase().replace(/^www\./, ''); } catch { return 'zm94.com'; }
})();

// ---------- 进程级兜底：出问题要留痕，别静默重启 ----------
// 之前没有这两处兜底：任何一个 async 路由漏了 catch，Node 20 会直接结束进程，
// PM2 拉起来但没人知道崩过。现在统一落 logs/error.log，出问题能复盘。
const LOG_DIR = path.join(__dirname, 'logs');
function errText(e) { return e && (e.stack || e.message) ? (e.stack || e.message) : String(e); }
function logLine(file, text) {
  try {
    if (!fs.existsSync(LOG_DIR)) fs.mkdirSync(LOG_DIR, { recursive: true });
    fs.appendFileSync(path.join(LOG_DIR, file), `[${new Date().toISOString()}] ${text}\n`);
  } catch { /* 日志写不进去也不能影响主流程 */ }
}
// ---------- 安全日志（网络安全法第 21 条：网络日志留存不少于六个月） ----------
// 与 error.log 分开放：那边是异常栈，这边只记「谁在什么时候从哪里做了什么需要留痕的事」——
// 注册、登录成功/失败、退出、改密、后台登录。
// 按天一个文件、保留 180 天，出事能按日期段整段调取，也不用对着几 MB 的异常日志翻。
// 字段刻意压短（要存半年，量会累起来）：t 时间 / k 事件 / uid / u 账号名 / ip / ua / ok / d 备注。
const SEC_LOG_DIR = path.join(LOG_DIR, 'security');
const SEC_LOG_KEEP_DAYS = 180;   // 不少于 180 天，与网安要求对齐。改小即构成不合规，别为省磁盘动它。
// 日志里手机号一律脱敏（138****1234）：留痕不等于留全量个人信息
function maskPhone(v) {
  const s = String(v || '');
  return /^\d{7,}$/.test(s) ? s.slice(0, 3) + '****' + s.slice(-4) : s;
}
function secLog(kind, req, extra) {
  try {
    const now = new Date();
    const day = now.toISOString().slice(0, 10);
    if (!fs.existsSync(SEC_LOG_DIR)) fs.mkdirSync(SEC_LOG_DIR, { recursive: true });
    const rec = Object.assign({ t: now.toISOString(), k: kind }, extra || {});
    // 逐字段兜底：undefined / 超长串不该把一行写坏，半年后翻日志时断行最难查
    for (const key of Object.keys(rec)) {
      const v = rec[key];
      if (v === undefined || v === null) delete rec[key];
      else if (typeof v === 'string' && v.length > 300) rec[key] = v.slice(0, 300);
    }
    fs.appendFileSync(path.join(SEC_LOG_DIR, day + '.log'), JSON.stringify(rec) + '\n');
  } catch { /* 日志写不进去不能影响主流程 */ }
}
// 请求侧公共字段（ip / ua）：调用处只补 uid / u / ok / d，避免每处重复取值
function secCtx(req, extra) {
  const base = {
    ip: typeof clientIp === 'function' ? clientIp(req) : '',
    ua: String((req && req.headers && req.headers['user-agent']) || ''),
  };
  return Object.assign(base, extra || {});
}
function pruneSecLogs() {
  try {
    if (!fs.existsSync(SEC_LOG_DIR)) return;
    const cut = Date.now() - SEC_LOG_KEEP_DAYS * 86400e3;
    for (const f of fs.readdirSync(SEC_LOG_DIR)) {
      if (!/^\d{4}-\d{2}-\d{2}\.log$/.test(f)) continue;
      const p = path.join(SEC_LOG_DIR, f);
      try { if (fs.statSync(p).mtimeMs < cut) fs.unlinkSync(p); } catch { /* 单个删不掉下次再试 */ }
    }
  } catch { /* 清理失败不影响服务 */ }
}
pruneSecLogs();
if (typeof setInterval === 'function') {
  const t = setInterval(pruneSecLogs, 6 * 3600e3);
  if (t && t.unref) t.unref();
}

// ---------- 手机号核验（网络安全法第 24 条：信息发布 / 即时通讯须核验真实身份） ----------
// 通道走阿里云「短信认证」（PNVS）：个人主体免报备，是当前唯一当天能跑通的路径。
// 未配置 data/sms.json 时整体降级——注册保持老流程，不因为「代码先上、密钥后到」把注册卡死。
const sms = createSmsService({
  dataDir: DATA_DIR,
  maskPhone,
  log: (kind, extra) => secLog(kind, null, extra),
  onAlert: (a) => notifySmsAlert(a),
});

// ---------- 邮箱验证码（绑定邮箱 + 找回密码） ----------
// 未配置 data/email.json 时降级为控制台打码（仅本地开发）；线上不配置则接口明确报「通道未配置」，
// 不会静默放行。发信走阿里云 DM，密钥读 data/email.json 或环境变量 ALIYUN_DM_AK_ID/SECRET。
const emailAuth = createEmailService({
  dataDir: DATA_DIR,
  log: (kind, extra) => secLog(kind, null, extra),
});
// 邮箱只下发脱敏形式（a***@zm94.com），前端展示「已绑定」用，完整地址不出 /api/me
function maskEmailView(v) { return emailAuth.maskEmail(emailAuth.decEmail(v)); }

// ---------- 星梦期刊邮件订阅 ----------
// 与验证码通道并排初始化，但状态/密钥/发信逻辑全独立：订阅群发再猛，也动不了找回密码的频控计数器。
const journalSub = createJournalSubService
  ? createJournalSubService({
    dataDir: DATA_DIR,
    log: (kind, extra) => secLog(kind, null, extra),
  })
  : null;

// ---------- 人机验证（滑块拼图） ----------
// 发码接口对未登录开放，没有这道闸，频控只是「限损」：别人换号换 IP 照样能把余额刷空。
// 细节与强度边界见 captcha.js 头部注释。
// 这里用 try 包一层：captcha.js 是后加的新文件，若只单独发 server.js（deploy-patch 支持按文件发），
// 直接 require 会让整个进程 MODULE_NOT_FOUND 起不来——一个短信功能把全站带走不值得。
// 缺模块时不是「悄悄放行」，而是让发码接口明确拒绝并报错：宁可注册暂时发不出码（人立刻会发现），
// 也不能无声地退回到没有滑块的状态（那才是真的被刷）。
let captcha = null;
try {
  const { createCaptchaService } = require('./captcha');
  captcha = createCaptchaService({ log: (kind, extra) => secLog(kind, null, extra) });
} catch (e) {
  console.error('[captcha] captcha.js 缺失，发码接口将拒绝服务：', e.message);
}

// 什么时候必须过滑块：通道真开着才强制。本地降级模式（没配密钥）不强制，
// 否则开发时每发一次码都得拖一次拼图；要连本地也测，起服务时加 CAPTCHA_FORCE=1。
function captchaRequired() {
  return smsRequired() || process.env.CAPTCHA_FORCE === '1';
}

/**
 * 短信用量告警：写控制台 + 给名单里的管理员发站内信。
 * key 里带日期与档位，靠 buildNotice 的去重保证「每档每天一条」——
 * 进程重启、告警重触发都不会在消息中心堆一屏重复的。
 */
function notifySmsAlert(a) {
  const isBalance = a.level === 'balance';
  const pct = Math.round((a.pct || 0) * 100);
  const lvTag = String(a.level);
  const day = new Date().toISOString().slice(0, 10);
  // 两种情况要分开写文案：用量到顶是「花得太多」，余额不足是「已经花完了、现在发不出去」，
  // 后者更急——用户那边看到的是「一直收不到验证码」，不叫醒站长会一直查不出原因。
  const state = isBalance
    ? `阿里云返回余额或套餐不足（${a.code || '未知'}），验证码已无法发送`
    : (pct >= 100 ? '已用尽，今日停止发送' : (pct >= 80 ? '接近上限' : '用量偏高'));
  console.error(`[sms-alert] ${isBalance ? '余额不足' : `今日 ${a.used}/${a.limit} 条（${pct}%）`} ${state}`);
  let list = [];
  try { list = (loadAdmins().admins || []); } catch { list = []; }
  list.forEach((ad) => {
    const u = users.find(x => String(x.username || '').toLowerCase() === String(ad.username || '').toLowerCase());
    if (!u) return;   // 名单里的人不一定在站内有账号，没有就只留日志
    try {
      addNotice(u.id, {
        kind: 'system',
        key: isBalance ? `sms-balance-${day}` : `sms-alert-${day}-${lvTag}`,
        title: isBalance ? '短信账户余额不足，验证码发不出去' : `短信验证码用量告警（${pct}%）`,
        text: isBalance
          ? `阿里云短信认证返回「${a.code || '余额不足'}」。现在所有用户都收不到验证码，第二次发布前的核验会整体停摆。请尽快到阿里云控制台充值或续购套餐；恢复前可先关闭强制核验开关，避免把发布流程卡死。`
          : `今日已发 ${a.used}/${a.limit} 条。${state}。请到后台「实名核验」页查看用量；若非业务增长所致，建议先关闭强制核验开关，再看安全日志里的 sms_send 记录定位来源。`,
      });
    } catch { /* 单条通知失败不影响其余人 */ }
  });
}
// 什么时候强制核验（2026-12-22 站长复核：本地/测试环境也要强制，否则测不到「注册即手机实名」）：
//   live  = 真通道跑起来了 → 必须验（线上合规状态）
//   off   = 没配密钥：本地/测试默认仍强制，sms-auth.js 降级通道会把验证码打到控制台，
//           这样 localhost:3000 可以完整走「滑块发码→验码→注册」；线上仍以 sms.json.enabled 为准，
//           避免线上临时关通道时用户收不到码、把注册锁死。
//   显式覆盖：SMS_FORCE=1 强制、SMS_FORCE=0 退回仅 live 强制。
const IS_PROD_HOST = process.env.NODE_ENV === 'production'
  || /zm94\.com/i.test(String(process.env.SITE_ORIGIN || process.env.SITE_URL || ''));
const SMS_FORCE = process.env.SMS_FORCE === '1'
  || (process.env.SMS_FORCE !== '0' && !IS_PROD_HOST);
function smsRequired() { return sms.mode() === 'live' || (SMS_FORCE && sms.mode() === 'off'); }

// ---------- 手机号「预留」与核验奖励（2026-11-19） ----------
// 背景：短信通道要等提交审核才点亮（开通即产生费用），但那时用户全挤在同一天验证，
// 体验和成本都不好。所以先开一个「预留手机号」的入口：现在只收号码，不验证、不发短信、
// 不发灯火；等开关打开，这批人走一次真实验证，验证通过才发灯火。
//
// 为什么不是「填了就发灯火」：没验证的号码挡不住乱填（13800138000 也能过），
// 一笔 300 盏的奖励立刻变成刷号套利——注册 N 个号、填 N 个假号，转头全投自家推荐位。
// 更关键的是，审核时要的是「通过验证码方式核验」，没验证的号码不能当实名证据，
// 到期还得全量重验一遍，先前发的灯火等于白花。
//
// 预留不参与「一号一账号」的唯一性判断：号码还没验证，谁也不能证明归属，
// 先填的人把号码占死会让真正的主人在验证时被判「已被占用」。唯一性只在核验通过那一刻判。
const PHONE_BONUS_FALLBACK = 300;
function phoneBonusPoints() {
  const n = Number(sms.verifyBonus && sms.verifyBonus());
  return Number.isFinite(n) && n > 0 ? n : PHONE_BONUS_FALLBACK;
}
// 首次核验通过发一次（phoneBonusAt 防重：反复解绑重绑不会再发）。
// 注册时验证、存量用户补验、预留后验证，三条路都收口到这里，口径只有一份。
function awardPhoneBonus(user) {
  if (!user || user.phoneBonusAt) return 0;
  const pts = phoneBonusPoints();
  if (!pts) return 0;
  user.phoneBonusAt = new Date().toISOString();
  user.phoneBonus = pts;
  saveUsers();
  const points = addPoints(user.id, pts, 'phone');
  addNotice(user.id, {
    key: 'phone-bonus:' + user.id,           // 一个号只发一条，重启/重放不会刷通知
    kind: 'points',
    title: `实名核验奖励 +${pts} 盏灯火`,
    text: `手机号核验完成，一次性送 ${pts} 盏灯火，当前余额 ${points} 盏。号码以加密形式保存，只用于身份核验与账号找回，不对外展示、不发营销短信。`,
    points,
    delta: pts
  });
  saveShareNow();                            // 当场到账的钱，别等 debounce
  return pts;
}

// 未处理的 Promise rejection：多数是某个接口漏了 catch，记下来，进程继续服务
process.on('unhandledRejection', (reason) => {
  console.error('[unhandledRejection]', reason);
  logLine('error.log', 'unhandledRejection: ' + errText(reason));
});
// 未捕获的同步异常：先留痕再退出，交给 PM2 拉起（进程状态已不可信，硬撑风险更大）
process.on('uncaughtException', (err) => {
  console.error('[uncaughtException]', err);
  logLine('error.log', 'uncaughtException: ' + errText(err));
  setTimeout(() => process.exit(1), 200);
});

// 站点上线日（页脚「已运营 N 天」从这天起算，含当天）
const SITE_LAUNCH = '2026-10-31';

// 后台口令：优先读环境变量 ADMIN_KEY，其次读 data/admin-key.txt（该目录不入库）
const ADMIN_KEY = (() => {
  if (process.env.ADMIN_KEY) return String(process.env.ADMIN_KEY).trim();
  try { return fs.readFileSync(path.join(DATA_DIR, 'admin-key.txt'), 'utf-8').trim(); }
  catch { return ''; }
})();

// ---------- 链滴 API Token（站外引用，只拉标题/作者/链接，不抓正文、不落库） ----------
// 优先环境变量 LD246_TOKEN，其次 data/ld246-token.txt（不入库），都没配时前端模块自动隐藏。
// 用途严格遵守链滴文档：做「社区联动」的引用卡片，不做内容填充；所有外链 nofollow + 新窗口。
const LD246_TOKEN = (() => {
  if (process.env.LD246_TOKEN) return String(process.env.LD246_TOKEN).trim();
  try { return fs.readFileSync(path.join(DATA_DIR, 'ld246-token.txt'), 'utf-8').trim(); }
  catch { return ''; }
})();
const LD246_TAG = 'AI';   // 链滴标签 URI；想换别的领域改这里

for (const dir of [DATA_DIR, UPLOAD_DIR]) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

// ---------- 智谱 AI 初审 ----------
// 用免费的 glm-4-flash 给需要审核的投稿做 AI 初审：通过直接上线，不通过转人工。
// key 优先环境变量 ZHIPU_API_KEY，其次 data/zhipu-key.txt（不入库）；都没配时跳过 AI、全部转人工（流程不变）。
const ZHIPU_API_KEY = (() => {
  if (process.env.ZHIPU_API_KEY) return String(process.env.ZHIPU_API_KEY).trim();
  try { return fs.readFileSync(path.join(DATA_DIR, 'zhipu-key.txt'), 'utf-8').trim(); }
  catch { return ''; }
})();
const ZHIPU_MODEL = String(process.env.ZHIPU_MODEL || 'glm-4-flash').trim();

// ---------- AI 全套文案包（2026-12-31）----------
// 付费功能只走环境变量，禁止把 key 写进源码或 .deploy.env；未配置时接口返回 503，前端隐藏入口。
// 默认优先用免费的智谱 GLM-4.7-Flash；也可设 AI_PACKAGE_PROVIDER=deepseek 切换 DeepSeek。
// 固定使用非思考模式 + JSON Output，单次成本可控；价格可由站长按运营情况调整。
const AI_PACKAGE_ZHIPU_KEY = (() => {
  if (process.env.AI_PACKAGE_ZHIPU_KEY) return String(process.env.AI_PACKAGE_ZHIPU_KEY).trim();
  try {
    const k = fs.readFileSync(path.join(DATA_DIR, 'ai-package-zhipu-key.txt'), 'utf-8').trim();
    if (k) return k;
  } catch { /* 没配独立 key 回退用户侧智谱 key */ }
  return ZHIPU_API_KEY;
})();
const AI_PACKAGE_ZHIPU_BASE_URL = String(process.env.AI_PACKAGE_ZHIPU_BASE_URL || 'https://open.bigmodel.cn/api/paas/v4').trim().replace(/\/+$/, '');
const AI_PACKAGE_ZHIPU_MODEL = String(process.env.AI_PACKAGE_ZHIPU_MODEL || 'glm-4.7-flash').trim();
const DEEPSEEK_API_KEY = String(process.env.DEEPSEEK_API_KEY || '').trim();
const DEEPSEEK_BASE_URL = String(process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com').trim().replace(/\/+$/, '');
const DEEPSEEK_MODEL = String(process.env.DEEPSEEK_MODEL || 'deepseek-flash').trim();
const AI_PACKAGE_PROVIDER = (() => {
  const wanted = String(process.env.AI_PACKAGE_PROVIDER || 'auto').trim().toLowerCase();
  // auto：优先智谱（含 AI_PACKAGE_ZHIPU_KEY 回退 ZHIPU_API_KEY / data/zhipu-key.txt）；没配智谱才退 DeepSeek。
  if (wanted === 'zhipu' || wanted === 'deepseek') return wanted;
  return AI_PACKAGE_ZHIPU_KEY ? 'zhipu' : (DEEPSEEK_API_KEY ? 'deepseek' : 'zhipu');
})();
const AI_PACKAGE_ENABLED = AI_PACKAGE_PROVIDER === 'zhipu' ? !!AI_PACKAGE_ZHIPU_KEY : !!DEEPSEEK_API_KEY;
const AI_PACKAGE_MODEL = AI_PACKAGE_PROVIDER === 'zhipu' ? AI_PACKAGE_ZHIPU_MODEL : DEEPSEEK_MODEL;
const AI_PACKAGE_BASE_URL = AI_PACKAGE_PROVIDER === 'zhipu' ? AI_PACKAGE_ZHIPU_BASE_URL : DEEPSEEK_BASE_URL;
const AI_PACKAGE_API_KEY = AI_PACKAGE_PROVIDER === 'zhipu' ? AI_PACKAGE_ZHIPU_KEY : DEEPSEEK_API_KEY;
const AI_PACKAGE_PROVIDER_LABEL = AI_PACKAGE_PROVIDER === 'zhipu' ? '智谱 AI' : 'DeepSeek';
const AI_PACKAGE_PRICE_FEN = (() => {
  const n = Number(process.env.AI_PACKAGE_PRICE_FEN);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 50;    // 默认 ¥0.5 / 次
})();

// ---------- 批量分类专用智谱 key（2026-12-29 站长指定）----------
// 分主题（专题自动分类）、分需求（/use 自动归属）、从 GitHub Trending 录作品筛选
// 这三条批量任务走 pocket-code 那把独立 key（前缀 e3f652），不再占用用户侧智谱 AI 的 key（ZHIPU_API_KEY）。
// 优先环境变量 ZHIPU_BATCH_KEY，其次 data/trending-zhipu-key.txt（与 tools/github-trending-daily.cjs 共用同一文件）；
// 都没配时退回 ZHIPU_API_KEY，保持旧行为不中断。
const ZHIPU_BATCH_KEY = (() => {
  if (process.env.ZHIPU_BATCH_KEY) return String(process.env.ZHIPU_BATCH_KEY).trim();
  try {
    const k = fs.readFileSync(path.join(DATA_DIR, 'trending-zhipu-key.txt'), 'utf-8').trim();
    if (k) return k;
  } catch { /* 没配独立 key 就走旧 key */ }
  return ZHIPU_API_KEY;
})();

// ---------- 专题分类 / 需求归属专用智谱 key（2026-12-31 站长指定）----------
// 生成主题（专题自动分类）与生成需求（/use 自动归属）单独用第三把 key：
// 优先环境变量 ZHIPU_TOPIC_KEY，其次 data/topic-zhipu-key.txt；都没配时退回 ZHIPU_BATCH_KEY，保持旧行为。
// 注意：GitHub Trending 录作品筛选（tools/github-trending-daily.cjs，e3f652）不在这里，仍走 ZHIPU_BATCH_KEY / trending-zhipu-key.txt。
const ZHIPU_TOPIC_KEY = (() => {
  if (process.env.ZHIPU_TOPIC_KEY) return String(process.env.ZHIPU_TOPIC_KEY).trim();
  try {
    const k = fs.readFileSync(path.join(DATA_DIR, 'topic-zhipu-key.txt'), 'utf-8').trim();
    if (k) return k;
  } catch { /* 没配独立 key 走旧批量 key */ }
  return ZHIPU_BATCH_KEY;
})();

// ---------- GitHub OAuth 配置 ----------
// 优先环境变量，其次 data/oauth.json（该目录不入库，适合直接在服务器上放密钥）：
//   { "github": { "clientId": "xxx", "clientSecret": "yyy", "callbackUrl": "https://站点/api/auth/github/callback" } }
// 没配置时 GitHub 登录入口自动隐藏，账号密码登录照旧可用。
const GH_CONF = (() => {
  const fromFile = (() => {
    try { return JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'oauth.json'), 'utf-8')).github || {}; }
    catch { return {}; }
  })();
  return {
    clientId: String(process.env.GITHUB_CLIENT_ID || fromFile.clientId || '').trim(),
    clientSecret: String(process.env.GITHUB_CLIENT_SECRET || fromFile.clientSecret || '').trim(),
    callbackUrl: String(process.env.GITHUB_CALLBACK_URL || fromFile.callbackUrl || '').trim(),
    // 测试/私有部署时可以改指向，默认走官方地址
    oauthBase: String(process.env.GITHUB_OAUTH_BASE || 'https://github.com').replace(/\/+$/, ''),
    apiBase: String(process.env.GITHUB_API_BASE || 'https://api.github.com').replace(/\/+$/, '')
  };
})();
const GH_ENABLED = !!(GH_CONF.clientId && GH_CONF.clientSecret);
const GH_SCOPE = 'read:user';   // 只要公开资料，不碰仓库和邮箱，用户授权时心理负担小

// ---------- Google OAuth 配置 ----------
// 优先环境变量，其次 data/oauth.json 的 google 段（与 github 段同一个文件）：
//   { "google": { "clientId": "xxx", "clientSecret": "yyy", "callbackUrl": "https://站点/api/auth/google/callback" } }
// 没配置时 Google 登录入口自动隐藏，账号密码 / GitHub 登录照旧可用。
const GOOGLE_CONF = (() => {
  const fromFile = (() => {
    try { return JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'oauth.json'), 'utf-8')).google || {}; }
    catch { return {}; }
  })();
  return {
    clientId: String(process.env.GOOGLE_CLIENT_ID || fromFile.clientId || '').trim(),
    clientSecret: String(process.env.GOOGLE_CLIENT_SECRET || fromFile.clientSecret || '').trim(),
    callbackUrl: String(process.env.GOOGLE_CALLBACK_URL || fromFile.callbackUrl || '').trim(),
    // OpenID Connect 三件套：授权页 / 换 token / 拉用户信息，各自独立域名
    authBase: String(process.env.GOOGLE_AUTH_BASE || 'https://accounts.google.com').replace(/\/+$/, ''),
    tokenBase: String(process.env.GOOGLE_TOKEN_BASE || 'https://oauth2.googleapis.com').replace(/\/+$/, ''),
    userinfoBase: String(process.env.GOOGLE_USERINFO_BASE || 'https://openidconnect.googleapis.com').replace(/\/+$/, '')
  };
})();
const GOOGLE_ENABLED = !!(GOOGLE_CONF.clientId && GOOGLE_CONF.clientSecret);
const GOOGLE_SCOPE = 'openid email profile';   // 只要 id + 邮箱 + 昵称头像，标准 OIDC 权限

// ---------- 微信小程序登录配置 ----------
// 优先环境变量，其次 data/oauth.json 的 wechat 段（与 github/google 同一个文件）：
//   { "wechat": { "appId": "wx...", "appSecret": "..." } }
// WECHAT_MOCK=1 是本地测试开关：code 直接当 openid 用（不上微信服务器换），生产绝不设。
const WECHAT_CONF = (() => {
  const fromFile = (() => {
    try { return JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'oauth.json'), 'utf-8')).wechat || {}; }
    catch { return {}; }
  })();
  return {
    appId: String(process.env.WECHAT_APPID || fromFile.appId || '').trim(),
    appSecret: String(process.env.WECHAT_APP_SECRET || fromFile.appSecret || '').trim(),
    mock: process.env.WECHAT_MOCK === '1'
  };
})();
const WECHAT_ENABLED = !!((WECHAT_CONF.appId && WECHAT_CONF.appSecret) || WECHAT_CONF.mock);

