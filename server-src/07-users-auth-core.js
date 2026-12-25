// ---------- 用户 / 会话 ----------
// 永久免登录：登录一次长期有效（cookie 与服务端会话都按年计），
// 活跃用户由下面的滑动续期不断续命，只有常年不来的号才会真正过期。
const REMEMBER_TTL = 365 * 86400e3;  // 兼容旧字段：勾「记住我」也是 1 年
const SESSION_TTL = 365 * 86400e3;   // 未勾选：同样 1 年（不再有 12 小时短会话）
const COOKIE_MAX_AGE = 365 * 86400;  // cookie Max-Age（秒）
// ---------- 账号名 / 昵称：保留词与冒充防护 ----------
// 站内有灯火、推荐位和榜单，冒充站方的收益是实打实的（骗信任、假冒客服代收钱）。
// 三层拦：① 精确保留词（老规则）② 词根命中（admin1 / 管理员01 / 官方客服）
// ③ 形近归一后再比（adm1n / admln / Ａdmin / admin_01 / ａｄｍｉｎ）
const RESERVED_NAMES = ['admin', 'administrator', '管理员', '匿名', 'root', 'system', '官方', 'official'];
// 2026-12-09 站长要求站内作品不再出现匿名：投稿、代传、Markdown 导入共用同一署名闸，
// 空值与「匿名 / anonymous」一律视为没写名字，不能落库；后台代传留空仍用公司默认署名。
const DEFAULT_WORK_AUTHOR = 'SUNFLOWER TECH PTE. LTD.';
const INVALID_WORK_AUTHOR = /^(?:匿名|anonymous|无名|未署名|未知作者)$/i;
function cleanWorkAuthor(v) {
  const name = String(v || '').replace(/[<>\r\n]/g, '').trim().slice(0, 50);
  return INVALID_WORK_AUTHOR.test(name) ? '' : name;
}
// 英文词根：出现在名字任意位置都算冒充（这些词在账号名里没有正当用法）
const RESERVED_ROOTS_EN = ['admin', 'administrator', 'moderator', 'webmaster', 'sysadmin', 'superuser', 'official', 'support', 'noreply'];
// 英文短词：只认「整词」（两边不是字母），避免 helper、teammate 这类正常名字被误伤
const RESERVED_WORDS_EN = ['root', 'system', 'staff', 'team', 'help', 'security', 'mod', 'mods', 'service'];
// 中文词根：名字里出现这些字样基本只有一个意思——冒充站方
const RESERVED_ROOTS_ZH = ['管理', '管理員', '官方', '客服', '站长', '站長', '小编', '小編', '审核', '審核',
  '版主', '系统', '系統', '公告', '通知', '站务', '站務', '版务', '版務', '小助手', '小住客'];
// 品牌词：只拦成词的品牌（不拦「造梦者」这种正常名字），防「造梦酒馆官方」这类号
const RESERVED_BRANDS = ['造梦酒馆', '造梦酒館', '酒馆官方', '酒館官方', 'zaomeng', 'dreamsaloon'];
// 导流 / 广告词：账号名和昵称都会出现在公开页，别让它们变成免费广告位
const AD_NAME_WORDS = ['加v', '加微', '加我', '代做', '接单', '刷单', '包过', '招代理', '免费领', '私聊'];

// 形近归一（只用于比对，不改用户实际名字）：
// NFKC 把全角/兼容字转半角 → 小写 → 去掉零宽与分隔符 → 易混字符换成同一形状。
// adm1n / admln / Ａdmin / admin_01 / ａｄｍｉｎ 最终都会落到 admin 上。
function nameFingerprint(name) {
  let s = String(name || '');
  try { s = s.normalize('NFKC'); } catch (e) { /* 老 Node 不支持就跳过 */ }
  return s.toLowerCase()
    .replace(/[\u200b-\u200f\u202a-\u202e\ufeff]/g, '')   // 零宽 / 方向控制字符
    .replace(/[_\-·・.“”"'`、]/g, '')                     // 分隔符与引号
    .replace(/[1l|!íìîï]/g, 'i')                          // 1 / l / | → i
    .replace(/0/g, 'o')                                   // 0 → o
    .replace(/rn/g, 'm')                                  // rn → m
    .replace(/vv/g, 'w');                                 // vv → w
}

// 冒充站方 / 品牌 / 导流的判定（账号名和昵称共用）。
// 返回错误文案；没问题返回空串。
function nameImpersonation(name) {
  const raw = String(name || '').trim();
  if (!raw) return '';
  const low = raw.toLowerCase();
  if (RESERVED_NAMES.includes(low)) return '这个名字不可用，换一个吧';
  const fp = nameFingerprint(raw);
  const roots = RESERVED_ROOTS_EN.concat(RESERVED_ROOTS_ZH, RESERVED_BRANDS);
  if (roots.some(w => fp.includes(nameFingerprint(w)))) {
    return '这个名字容易被误认为站方，换一个吧';
  }
  // 短英文词按整词判：先把分隔符统一成空格，再要求两边不是字母
  let spaced = low;
  try { spaced = spaced.normalize('NFKC'); } catch (e) { /* 忽略 */ }
  spaced = spaced.replace(/[_\-·・.\s]+/g, ' ');
  if (RESERVED_WORDS_EN.some(w => new RegExp('(^|[^a-z])' + w + '([^a-z]|$)').test(spaced))) {
    return '这个名字容易被误认为站方，换一个吧';
  }
  // 导流 / 广告：联系方式、推广语、网址
  if (AD_NAME_WORDS.some(w => fp.includes(nameFingerprint(w)))) {
    return '名字里不要留联系方式或推广语';
  }
  if (/(https?:|www[._-]|\.(com|cn|net|org|top|xyz|cc)\b)/i.test(raw)) {
    return '名字里不要带网址';
  }
  if (/(^|[^a-z])(wx|vx|wechat|weixin|qq)([^a-z]|$)/i.test(spaced)) {
    return '名字里不要留联系方式';
  }
  return '';
}

// 12-03：手机号 / 邮箱也可以直接当账号名（站长拍板，注册表单照填即可）。
// 返回 null = 普通账号名，仍走 NAME_RE + nameShapeError；
// 返回 {kind, hash} = 联系方式账号名，注册时放行形状校验，但必须做下方查重：
// 号已被别人绑定 → 拒绝注册，否则 findUserLoose 精确命中账号名后，
// 真正的号主反而登不进自己绑的号（12-02 那条双向互斥规则在放开纯数字后必须补回来）。
function contactAccountKind(name) {
  const s = String(name || '').trim();
  const ph = sms.normalizePhone(s);
  if (sms.phoneOk(ph)) return { kind: 'phone', hash: sms.hashPhone(ph) };
  const em = emailAuth.normalizeEmail(s);
  if (emailAuth.emailOk(em)) return { kind: 'email', hash: emailAuth.hashEmail(em) };
  return null;
}

// 名称的 emoji 规则（2026-12-09 站长：放开 emoji，但不能全是、最多 3 个）：
// 纯 emoji 没有辨识度、刷屏影响认人，限 3 个是让名字还读得出来。
// 计数按可见 emoji 主体算，ZWJ / 变体符 / 国旗半码不算一个字。
const NAME_EMOJI_ALL_RE = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}]/gu;
const NAME_NON_EMOJI_RE = /[^\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u200D\uFE0F]/u;
function nameEmojiError(s, label) {
  const str = String(s || '');
  const emojis = str.match(NAME_EMOJI_ALL_RE) || [];
  if (!emojis.length) return '';
  if (!NAME_NON_EMOJI_RE.test(str)) return `${label}不能全是 emoji`;
  if (emojis.length > 3) return `${label}最多 3 个 emoji`;
  return '';
}

// 账号名的形状规则：全符号、单字符重复（aaa/___/1111）
// 12-03：纯数字不再一律拒绝——站长要手机号能直接当账号名（截图里那种全数字也要能注册）。
// 合法手机号走 contactAccountKind 另做撞号查重；其余纯数字只受 NAME_RE 长度约束。
function nameShapeError(name) {
  const s = String(name || '');
  if (/^\d+$/.test(s)) return '';
  const emojiErr = nameEmojiError(s, '账号名');   // 12-09：emoji 放开后单独拦「纯 emoji / 超 3 个」
  if (emojiErr) return emojiErr;
  if (/^[^A-Za-z0-9\u4e00-\u9fa5]+$/.test(s)) return '账号名不能全是符号';
  if (/^[\d_]+$/.test(s)) return '账号名不能只有数字和下划线';
  if (/(.)\1{3,}/.test(s)) return '账号名不要用连续重复的字符';
  return '';
}

function hashPassword(pw, salt) {
  return crypto.scryptSync(String(pw), salt, 64).toString('hex');
}
function makeUser(username, password) {
  const salt = crypto.randomBytes(16).toString('hex');
  return {
    id: 'u' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    username,
    nickname: '',      // 展示用昵称（空 = 用账号名）
    salt,
    pass: hashPassword(password, salt),
    favs: [],          // 收藏的作品 id（按收藏时间倒序）
    createdAt: new Date().toISOString()
  };
}
function checkPassword(user, password) {
  const h = hashPassword(password, user.salt);
  const a = Buffer.from(h), b = Buffer.from(user.pass);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
// 微信扫码/小程序无感登录自动建的号，账号名是 wx<openid 尾部>（老数据也可能是 wx_ 前缀）。
// 站长口径：这是「辅助账号」，用户自己注册的才是「主账号」。只按账号名前缀认，
// 不碰 s/c 那些统计，也不改用户数据；合并进主账号后这个号会被删掉，自然不计。
function isWxAuxUser(u) {
  return /^wx/i.test(String((u && u.username) || ''));
}
// ================= 展示名（昵称） =================
// 账号名（username）是身份主键：登录、作品归属、/u/ 作者页、作者徽章都认它。
// 昵称只影响「显示成什么」，改了不动任何历史数据：
//   作品存的是账号名 → 展示时动态换成昵称；作者页仍按账号名访问。
function userByName(name) {
  if (!name) return null;
  if (!userIndex) {
    userIndex = new Map();
    for (const u of users) userIndex.set(u.username, u);
  }
  return userIndex.get(name) || null;
}

// 登录 / 绑定时按名字认人：先精确，再大小写不敏感。
// 历史数据里可能有 Zhang / zhang 并存（老规则查重区分大小写），
// 那种情况只认精确匹配，避免登进别人的号；注册与改名已按 lowercase 判重，新数据不会并存。
// alias（登录别名）同样能用来认人：微信/ OAuth 自动建号的号 username 是 wx_xxx 这类
// 系统生成的随机名，用户记不住，设了别名后「别名 + 密码」也能登录。
// 2026-12-02 站长要求「邮箱 / 手机号也能凭密码登录」：邮箱和手机号在 users.json 里
// 只存密文 + 单向 HMAC 摘要（见 /api/me/email、/api/me/phone），所以这里只能按摘要找人；
// 摘要撞了多个账号（历史脏数据）一律返回 null，宁可登录失败也不猜一个登进别人的号。
function findUserLoose(rawName) {
  const n = String(rawName || '').trim();
  if (!n) return null;
  const exact = users.find(u => u.username === n || u.alias === n);
  if (exact) return exact;
  const low = n.toLowerCase();
  const loose = users.filter(u => u.username.toLowerCase() === low || String(u.alias || '').toLowerCase() === low);
  if (loose.length) return loose.length === 1 ? loose[0] : null;
  // 邮箱 / 手机号：与用户名 / 别名互不冲突（账号名规则不含 @，但纯数字账号名可能像手机号），
  // 因此只在用户名 / 别名都没命中时才按摘要认人。
  const em = emailAuth.normalizeEmail(n);
  if (emailAuth.emailOk(em)) {
    const h = emailAuth.hashEmail(em);
    const hits = users.filter(u => u.emailHash && u.emailHash === h);
    return hits.length === 1 ? hits[0] : null;
  }
  const ph = sms.normalizePhone(n);
  if (sms.phoneOk(ph)) {
    const h = sms.hashPhone(ph);
    const hits = users.filter(u => u.phoneHash && u.phoneHash === h);
    return hits.length === 1 ? hits[0] : null;
  }
  return null;
}

// 12-02：输入长得像邮箱 / 手机号吗？用于登录失败时的分流——
// 这类凭证找不到账号时不能回 404 + notFound（前端会弹「一键转注册」，
// 邮箱含 @ 注册不了、手机号还会撞别人绑定的号），统一回「账号或密码错误」，
// 顺带防住「拿登录接口探测某个邮箱 / 手机号是否注册」。
function isContactCredential(raw) {
  const n = String(raw || '').trim();
  return emailAuth.emailOk(emailAuth.normalizeEmail(n)) || sms.phoneOk(sms.normalizePhone(n));
}

// 分享归因的 ref 解析：新链接带用户 id（纯 ASCII），旧的汉字账号名链接也继续兼容
function resolveShareUser(ref) {
  const r = String(ref || '').trim();
  if (!r) return null;
  const byName = userByName(r);
  if (byName) return byName;
  return users.find(u => u.id === r) || null;
}
function displayNameOf(name) {
  if (!name) return '';
  const u = userByName(name);
  return (u && u.nickname) ? u.nickname : name;
}
// 2026-12-14 站长「两榜别一个叫思绪到处飞、一个叫用户xcs7」：公开榜统一走这一个名字函数。
// 昵称 > 账号名（站内作品署名用的就是它，6 件作品同源），只有账号名本身像邮箱/手机号时才退化成「用户+id 尾号」，
// 避免公开榜把联系方式漏出去。灯火达人榜（shareBoard）与邀请达人榜（affiliate.leaderboardOf）必须都调它。
function boardDisplayNameOf(u) {
  if (!u) return '';
  const nick = String(u.nickname || '').trim();
  if (nick) return nick;
  const uname = String(u.username || '').trim();
  if (uname && !/[@]|^1[3-9]\d{9}$/.test(uname)) return uname;
  return '用户' + String(u.id || '').slice(-4);
}

function parseCookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach(p => {
    const i = p.indexOf('=');
    if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  });
  return out;
}
// 按 sid 找人（会话名册里查一遍，过期顺手清掉）。
// 从 cookie 里取 sid 的常规路径见 currentUser；单独拆出来是因为小程序上传文件时
// sid 只能走表单字段上来（见 /api/me/avatar 那段注释）。
function userBySid(sid) {
  if (!sid || typeof sid !== 'string') return null;
  const rec = sessions[sid];
  if (!rec || !rec.uid || Date.now() > rec.exp) {
    if (rec) { delete sessions[sid]; saveSessions(); }
    return null;
  }
  return users.find(u => u.id === rec.uid) || null;
}
function currentUser(req) {
  return userBySid(parseCookies(req).sid);
}
function isRemember(body) {
  const v = (body || {}).remember;
  return v === true || v === 1 || v === '1' || v === 'true' || v === 'on';
}
// via = 会话签发方式（pass=密码验证 / wechat=微信身份验证 / oauth=GitHub、Google），
// iat = 签发时间。微信绑定账号「免旧密码重设密码」要靠它确认「刚验过微信身份」（见 /api/me/password）。
function setSession(res, user, remember, via) {
  const sid = crypto.randomBytes(24).toString('hex');
  const ttl = remember ? REMEMBER_TTL : SESSION_TTL;
  sessions[sid] = { uid: user.id, exp: Date.now() + ttl, iat: Date.now(), via: via || '' };
  // 顺手清理过期会话
  for (const k of Object.keys(sessions)) if (sessions[k].exp < Date.now()) delete sessions[k];
  saveSessions();
  // 永久免登录：一律写持久 cookie（1 年），配合滑动续期，活跃用户不会再被登出
  res.setHeader('Set-Cookie', `sid=${sid}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${COOKIE_MAX_AGE}`);
}
function clearSession(req, res) {
  const sid = parseCookies(req).sid;
  if (sid) { delete sessions[sid]; saveSessions(); }
  res.setHeader('Set-Cookie', 'sid=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
}
// 当前会话的签发方式 / 签发时间（老会话没有这两个字段，按空处理）
function sessionVia(req) {
  const sid = parseCookies(req).sid;
  const rec = sid && sessions[sid];
  return rec ? { via: String(rec.via || ''), iat: Number(rec.iat || 0) } : null;
}
// 代看会话：只在「站长登录某用户」这一条路径上签发（见 /api/admin/users/view-as）。
// 单独拆一个函数是给两处闸门用：一处禁止替对方记活跃 / 领到访灯，一处拦掉前台写操作。
function sessionRecOf(req) {
  const sid = parseCookies(req).sid;
  const rec = sid && sessions[sid];
  if (!rec || Date.now() > rec.exp) return null;
  return { sid, rec };
}
function isViewingAsUser(req) {
  const hit = sessionRecOf(req);
  return !!(hit && hit.rec.via === VIEW_AS_USER_VIA);
}
function requireUser(req, res) {
  const user = currentUser(req);
  if (!user) { res.status(401).json({ error: '请先登录' }); return null; }
  return user;
}

// ================= GitHub OAuth（登录 + 绑定） =================
// 流程：start 生成一次性 state 并跳 GitHub → 用户授权 → callback 校验 state、
//       换 access_token、拉 /user，然后「按 github id 找账号」：找到就登录，找不到就建号。
// state 存内存（10 分钟、用一次就删），进程重启后旧的授权链接失效，重来一次即可。
const GH_STATES = new Map();
const GH_STATE_TTL = 10 * 60e3;

function ghPruneStates() {
  const now = Date.now();
  GH_STATES.forEach((v, k) => { if (now > v.exp) GH_STATES.delete(k); });
}
// 回调地址：GitHub 应用里登记的地址必须和这里完全一致
function ghCallbackUrl(req) {
  if (GH_CONF.callbackUrl) return GH_CONF.callbackUrl;
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
  const host = req.headers['x-forwarded-host'] || req.get('host');
  return `${proto}://${host}/api/auth/github/callback`;
}
// 站内跳转目标只接受相对路径，防 ?next= 被拿去做开放重定向
function safeNextPath(v) {
  const s = String(v || '');
  if (!s.startsWith('/') || s.startsWith('//')) return '/';
  return s;
}
function withQuery(url, kv) {
  const sep = url.includes('?') ? '&' : '?';
  return url + sep + kv;
}
function ghErrorRedirect(res, code) {
  res.redirect('/' + '?auth_error=' + encodeURIComponent(code));
}
function goErrorRedirect(res, code) {
  res.redirect('/' + '?auth_error=' + encodeURIComponent(code));
}
// GitHub 域名在机房解析出多个 IP，其中常有 1~2 个连不上（2026-12-23 实测 github.com 三个 A 记录：
// 一个必超时、一个 2/3 超时、只有 20.247.166.64 稳定），单次 fetch 偶发「fetch failed / timeout」
// 就会让用户授权回来直接登录失败。改成每次 3s 超时、最多 3 次重试——每次都重新解析 DNS，
// 换到可用 IP 就通；4xx 是业务结果（如 code 无效）不重试，5xx 偶发才重试。
async function ghFetchJson(url, opts) {
  const ATTEMPTS = 3, PER_TRY_MS = 3000;
  let lastErr;
  for (let i = 1; i <= ATTEMPTS; i++) {
    let r;
    try {
      r = await fetch(url, { ...opts, signal: AbortSignal.timeout(PER_TRY_MS) });
    } catch (e) {
      lastErr = e;
      if (i < ATTEMPTS) { await new Promise(res => setTimeout(res, 250)); continue; }
      throw new Error(`${e.message}（重试 ${ATTEMPTS} 次仍失败）`);
    }
    if (r.status >= 500 && i < ATTEMPTS) {
      await new Promise(res => setTimeout(res, 250));
      continue;
    }
    const d = await r.json().catch(() => ({}));
    return { ok: r.ok, status: r.status, data: d };
  }
  throw lastErr || new Error('GitHub 请求失败');
}
async function ghExchangeToken(code, redirectUri) {
  const r = await ghFetchJson(GH_CONF.oauthBase + '/login/oauth/access_token', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': 'dream-window'
    },
    body: new URLSearchParams({
      client_id: GH_CONF.clientId,
      client_secret: GH_CONF.clientSecret,
      code: String(code),
      redirect_uri: redirectUri
    }).toString()
  });
  const token = r.data && r.data.access_token;
  if (!token) throw new Error((r.data && (r.data.error_description || r.data.error)) || 'GitHub 授权失败');
  return token;
}
async function ghFetchUser(token) {
  const r = await ghFetchJson(GH_CONF.apiBase + '/user', {
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: 'Bearer ' + token,
      'User-Agent': 'dream-window'
    }
  });
  if (!r.ok || !r.data || !r.data.id) throw new Error('读取 GitHub 账号信息失败');
  return r.data;
}
/* GitHub 资料 → 站内用户 */
function ghProfileOf(u) {
  return {
    id: String(u.id),
    login: String(u.login || ''),
    name: String(u.name || ''),
    avatar: String(u.avatar_url || ''),
    url: String(u.html_url || ('https://github.com/' + (u.login || ''))),
    connectedAt: new Date().toISOString()
  };
}
// GitHub 登录名是「字母数字-」，站内账号名要求 2-50 位（中文/字母/数字/下划线）：
// 短横线换成下划线、截断到 50 位；重名就加 _2/_3…，实在挑不出来就用 gh_<id>。
function ghUsernameFor(login, ghId) {
  return oauthUsernameFor(login, 'gh_', ghId);
}
// OAuth 建号的账号名生成（GitHub 登录名 / 邮箱前缀共用）：
// 清洗成站内合法字符，重名加后缀，实在挑不出来就用 <前缀>_<id 尾部>
function oauthUsernameFor(seed, fbPrefix, fbId) {
  const clean = String(seed || '').replace(/[^\w]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '');
  let base = clean.slice(0, 50) || (fbPrefix + String(fbId || '').slice(-8));
  if (base.length < 2) base = (base + fbPrefix).slice(0, 50);
  // 第三方登录名可能是 admin / system / 12345 这类：不能原样搬进来，
  // 也不能只加个前缀洗白（gh_admin 照样像个站方号），直接退化成 gh_<id 尾部>
  if (nameImpersonation(base) || nameShapeError(base)) {
    base = (fbPrefix + String(fbId || '').slice(-8)).slice(0, 50);
  }
  const taken = n => !!users.find(u => u.username.toLowerCase() === n.toLowerCase());
  if (!taken(base)) return base;
  for (let i = 2; i < 100; i++) {
    const suffix = '_' + i;
    const cand = base.slice(0, 50 - suffix.length) + suffix;
    if (!taken(cand)) return cand;
  }
  return (fbPrefix + String(fbId || Date.now())).slice(0, 50);
}
// GitHub 建号：随机密码（用户改密码前不能走密码登录，见 passSet 标记）
function makeGithubUser(gh) {
  const username = ghUsernameFor(gh.login, gh.id);
  const user = makeUser(username, crypto.randomBytes(24).toString('hex'));
  user.passSet = false;          // 还没设过自己的密码
  user.tempAcct = true;          // OAuth 自动建的临时号：还能把数据整体合并进用户自己的老账号
  user.github = ghProfileOf(gh);
  // GitHub 的显示名优先当昵称（比 octocat_2 好看）；不合法就留空，回落到账号名
  const nick = nickParse((gh && gh.name) || '', user);
  if (nick.nick) user.nickname = nick.nick;
  return user;
}

// ================= Google OAuth（登录 + 绑定） =================
// 与 GitHub 流程同构：start 生成一次性 state 跳授权页 → callback 校验 state、
// 换 access_token、拉 userinfo（OpenID Connect）。差异点：
//   - Google 没有全局登录名，用 sub（用户唯一 id）认人；
//   - 账号名从邮箱前缀生成，没给邮箱就 g_<sub 尾部>；
//   - 邮箱只在 email_verified 时才当可信资料展示（账号名仍可用前缀，认人不靠它）。
const GO_STATES = new Map();
const GO_STATE_TTL = 10 * 60e3;
function goPruneStates() {
  const now = Date.now();
  GO_STATES.forEach((v, k) => { if (now > v.exp) GO_STATES.delete(k); });
}
function goCallbackUrl(req) {
  if (GOOGLE_CONF.callbackUrl) return GOOGLE_CONF.callbackUrl;
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
  const host = req.headers['x-forwarded-host'] || req.get('host');
  return `${proto}://${host}/api/auth/google/callback`;
}
async function goFetchJson(url, opts) {
  const r = await fetch(url, { ...opts, signal: AbortSignal.timeout(12000) });
  const d = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, data: d };
}
async function goExchangeToken(code, redirectUri) {
  const r = await goFetchJson(GOOGLE_CONF.tokenBase + '/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: GOOGLE_CONF.clientId,
      client_secret: GOOGLE_CONF.clientSecret,
      code: String(code),
      grant_type: 'authorization_code',
      redirect_uri: redirectUri
    }).toString()
  });
  const token = r.data && r.data.access_token;
  if (!token) throw new Error((r.data && (r.data.error_description || r.data.error)) || 'Google 授权失败');
  return token;
}
async function goFetchUserinfo(token) {
  const r = await goFetchJson(GOOGLE_CONF.userinfoBase + '/v1/userinfo', {
    headers: { Authorization: 'Bearer ' + token }
  });
  if (!r.ok || !r.data || !r.data.sub) throw new Error('读取 Google 账号信息失败');
  return r.data;
}
/* Google userinfo → 站内用户 */
function goProfileOf(u) {
  return {
    sub: String(u.sub || ''),
    name: String(u.name || ''),
    email: String(u.email || ''),
    emailVerified: !!u.email_verified,
    picture: String(u.picture || ''),
    connectedAt: new Date().toISOString()
  };
}
// Google 建号：账号名从邮箱前缀来；随机密码 + passSet=false（同 GitHub）
function makeGoogleUser(g) {
  const username = oauthUsernameFor(String(g.email || '').split('@')[0], 'g_', g.sub);
  const user = makeUser(username, crypto.randomBytes(24).toString('hex'));
  user.passSet = false;
  user.tempAcct = true;          // OAuth 自动建的临时号：还能把数据整体合并进用户自己的老账号
  user.google = goProfileOf(g);
  // Google 的昵称优先；不合法就留空，回落到账号名
  const nick = nickParse((g && g.name) || '', user);
  if (nick.nick) user.nickname = nick.nick;
  return user;
}

// 屏蔽（不感兴趣）：存在用户记录里的作品 id 数组，只影响该用户自己看到的列表
function blockedIds(user) {
  return new Set(user && Array.isArray(user.blocked) ? user.blocked : []);
}
// 拉黑作者：存在用户名数组里，TA 的所有作品（含以后新发的）都不再出现在我的列表里
function blockedAuthorSet(user) {
  return new Set(user && Array.isArray(user.blockedUsers) ? user.blockedUsers : []);
}
function filterBlocked(list, user) {
  const set = blockedIds(user);
  const authors = blockedAuthorSet(user);
  if (!set.size && !authors.size) return list;
  return list.filter(w => !set.has(w.id) && !authors.has(w.author));
}

// 历史数据迁移：为旧作品作者创建演示账号（密码 123456，可在 data/users.json 删除）
if (!fs.existsSync(fileOf('users.json'))) {
  ['张三', '李四', '王五'].forEach(n => {
    if (!users.find(u => u.username === n)) {
      const u = makeUser(n, '123456');
      users.push(u);
      works.filter(w => w.author === n).forEach(w => { w.userId = u.id; });
    }
  });
  saveUsers();
  saveWorks();
  console.log('已为历史作者创建演示账号（张三/李四/王五，密码 123456），请及时修改或删除');
}

// 对外展示的形态（后台可管理；旧形态名已下线，但旧数据仍兼容识别，提交时会被映射成新形态）
let WORK_TYPES = workTypes.map(t => t.name);
let ALL_TYPES_LEGACY = Array.from(new Set(WORK_TYPES.concat(['游戏', '网站', 'App', '桌面应用', '浏览器扩展', '工具', '智能体'])));
function syncWorkTypes() {
  WORK_TYPES = workTypes.map(t => t.name);
  ALL_TYPES_LEGACY = Array.from(new Set(WORK_TYPES.concat(['游戏'])));
  seo.setTypeIcons(typeIconMap());
}
syncWorkTypes();
const SENSITIVE_WORDS = ['赌博', '色情', '毒品', '代开发票', '办证', '博彩'];

function hitSensitive(text) {
  const s = String(text || '');
  return SENSITIVE_WORDS.some(w => s.includes(w));
}

// ---------- 限流（内存滑动窗口） ----------
const POST_LIMIT = parseInt(process.env.RATE_POST_LIMIT || '5', 10); // 每 IP 每小时发布次数
const rateBuckets = new Map();
// 桶只增不减会长期吃内存：超过阈值时顺手清掉已过窗口的旧桶（按各自的窗口判断）
const RATE_BUCKETS_MAX = 5000;
function rateLimit(key, limit, windowMs) {
  const now = Date.now();
  if (rateBuckets.size > RATE_BUCKETS_MAX) {
    rateBuckets.forEach((v, k) => {
      if (now - v.start > (v.ms || 3600000)) rateBuckets.delete(k);
    });
  }
  const rec = rateBuckets.get(key);
  if (!rec || now - rec.start > windowMs) {
    rateBuckets.set(key, { start: now, count: 1, ms: windowMs });
    return true;
  }
  rec.count += 1;
  return rec.count <= limit;
}
// 只读一眼：这个桶是不是已经用满（不 +1）。认领口令用它做「猜错才计数」——
// 输对的作者不该消耗 IP 预算（同一栋楼 / 同一个基站下可能有几个作者同时在认领）。
function rateUsedUp(key, limit, windowMs) {
  const rec = rateBuckets.get(key);
  if (!rec) return false;
  if (Date.now() - rec.start > windowMs) return false;
  return rec.count >= limit;
}
// 退一格（2026-11-25）：请求最后没给出结果（模型超时/限流/没写出来），
// 不该算在用户头上——否则「点两次失败就再也不能重新输入」，用户只会以为坏了。
function rateRefund(key) {
  const rec = rateBuckets.get(key);
  if (rec && rec.count > 0) rec.count -= 1;
}

// ---------- 写操作幂等回放（2026-12-25 防重复提交） ----------
// 起因：后台「调整灯火」连点一次发出 17 笔 ×1000。统一约定：会动灯火/生成订单的写接口收 body.reqId，
// 同一个 reqId 在 10 分钟内再次到达（双击 / 响应丢了重试 / 前端报错但服务端其实已成功）直接回放上次结果，
// 不再执行第二次。scope 必须带上用户 id（防止猜到别人的 reqId 读到别人的结果）；
// 只记成功结果——失败（余额不足、参数错、限流）不缓存，用户改完再点不受影响。
const idemTables = new Map();   // scope -> Map(reqId -> { at, res })
const IDEM_TTL = 10 * 60e3;
function idemReplay(scope, reqId) {
  const id = String(reqId || '').trim().slice(0, 64);
  if (!id) return null;
  const t = idemTables.get(scope);
  if (!t) return null;
  const hit = t.get(id);
  if (!hit) return null;
  if (Date.now() - hit.at > IDEM_TTL) { t.delete(id); return null; }
  return hit.res;
}
function idemRemember(scope, reqId, res) {
  const id = String(reqId || '').trim().slice(0, 64);
  if (!id) return;
  let t = idemTables.get(scope);
  if (!t) idemTables.set(scope, (t = new Map()));
  t.set(id, { at: Date.now(), res });
  if (t.size > 400) {   // 每个 scope 只留最近 300 条，别无限长
    const keep = Array.from(t.entries()).sort((a, b) => b[1].at - a[1].at).slice(0, 300);
    t.clear();
    keep.forEach(([k, v]) => t.set(k, v));
  }
}
// 真实客户端 IP：只信「我们自己的代理追加的那一段」。
// nginx 用 $proxy_add_x_forwarded_for 时会把客户端自带的 XFF 原样带过来，再在末尾追加它看到的对端；
// 取第一段等于让请求方随便填 IP——限流、防刷、UV 统计全都能被绕过。取倒数第 TRUSTED_PROXY_HOPS 段才是可信的。
// 以后前面若再加一层 CDN，把这个环境变量调成对应的层数（默认 1 = 只信最后一段，即 nginx 追加的那段）。
const TRUSTED_PROXY_HOPS = Math.max(1, parseInt(process.env.TRUSTED_PROXY_HOPS || '1', 10) || 1);
// 只有「紧邻的上游是我们的代理」时才看 XFF：直连（绕过 nginx 直接打 node 端口）时一律用 socket 对端，
// 否则攻击者只要自己带一个 X-Forwarded-For 就能换成任意 IP。
// 默认认本机与内网（nginx 与 node 同机时对端是 127.0.0.1）；前面换负载均衡/容器网络时用 TRUSTED_PROXY_IPS 覆盖（逗号分隔）。
const PRIVATE_PEER_RE = /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::1$|::ffff:(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.))/;
const TRUSTED_PEER_LIST = String(process.env.TRUSTED_PROXY_IPS || '').split(',').map(s => s.trim()).filter(Boolean);
const stripMapped = ip => String(ip || '').replace(/^::ffff:/, '');
function isTrustedPeer(ip) {
  if (!ip) return false;
  if (TRUSTED_PEER_LIST.length) return TRUSTED_PEER_LIST.includes(ip) || TRUSTED_PEER_LIST.includes(stripMapped(ip));
  return PRIVATE_PEER_RE.test(ip);
}
const IPV4_RE = /^\d{1,3}(\.\d{1,3}){3}$/;
const IPV6_RE = /^[0-9a-fA-F:]+$/;
function clientIp(req) {
  const peer = (req.socket && req.socket.remoteAddress) || '';
  if (!peer) return 'unknown';
  if (!isTrustedPeer(peer)) return stripMapped(peer);   // 直连：XFF 一律不认
  const xff = String(req.headers['x-forwarded-for'] || '').split(',').map(s => s.trim()).filter(Boolean);
  const pick = xff[xff.length - TRUSTED_PROXY_HOPS];
  if (pick && (IPV4_RE.test(pick) || (pick.includes(':') && IPV6_RE.test(pick)))) return stripMapped(pick);
  // 代理没带 XFF（本机调试直连）：退回 socket 对端
  return stripMapped(peer);
}

