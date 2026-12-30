// ---------- 后台鉴权 ----------
// 口令只用来「换一张 HttpOnly 票据」，此后每个请求带 cookie，口令不再出现在 URL 里。
// 之前每个后台请求都拼 ?key=xxx，等于把管理口令明文写进 nginx access.log、浏览器历史和 Referer。
const ADMIN_COOKIE = 'dm_admin';
// 站长代看管理员视角时，站长本人的票暂存在这里；切回 / 再切别人都凭它。
// 不落盘、跟代看票一样是会话 cookie，浏览器一关两票同灭，不会挂着管理员身份过夜。
const ADMIN_ROOT_COOKIE = 'dm_admin_root';
// 2026-12-02：站长从后台「用户管理」点「站长登录」进对方账号看前台效果。
// 这是一张特殊的站内 sid 会话：只读、短时、不改对方活跃 / 到访账；浏览器一关就没。
const VIEW_AS_USER_VIA = 'admin-user-view';
const VIEW_AS_USER_TTL = 2 * 3600 * 1000;
const VIEW_AS_COOKIE = 'dm_viewas';        // 非 HttpOnly，只给前台横幅读，不含敏感信息
const VIEW_AS_BACK_COOKIE = 'dm_viewas_back';  // 原 sid 备份，HttpOnly，退出代看时还原
const ADMIN_TTL = 30 * 24 * 3600 * 1000;   // 勾「记住」时 cookie 最长保留 30 天
const ADMIN_TICKET_TTL = 30 * 24 * 3600 * 1000; // 票据本身绝对有效期 30 天（防泄漏 cookie 长期可用）
// 2026-12-30：?key= 明文口令会进 nginx access.log / 浏览器历史 / Referer。
// 线上（配了 SITE_ORIGIN / SITE_URL）默认禁用，只留 header / HttpOnly cookie 两条路；
// 本地开发或显式 ALLOW_QUERY_ADMIN_KEY=1 时兼容老脚本。
const ALLOW_QUERY_ADMIN_KEY = process.env.ALLOW_QUERY_ADMIN_KEY === '1'
  || (!process.env.SITE_ORIGIN && !process.env.SITE_URL && process.env.NODE_ENV !== 'production');
function isHttpsReq(req) {
  const proto = String((req && req.headers && req.headers['x-forwarded-proto']) || '').split(',')[0].trim();
  return !!(req && req.secure) || proto === 'https';
}
// 2026-12-30：票据带签发/过期时间（iat.exp.sig），由 ADMIN_KEY 派生、不落盘。
// 旧版无过期时间的静态 HMAC 票据随之作废，站长/名单管理员重新登录一次即可；
// 改口令依旧会让全部旧票据立刻失效。
function signAdminTicket(scope, iat, exp) {
  const body = `${iat.toString(36)}.${exp.toString(36)}`;
  const sig = crypto.createHmac('sha256', ADMIN_KEY || 'unset')
    .update(`dm-admin-v3:${scope}:${body}`).digest('base64url');
  return `${body}.${sig}`;
}
function issueAdminToken(scope) {
  const iat = Date.now();
  return signAdminTicket(scope, iat, iat + ADMIN_TICKET_TTL);
}
function verifyAdminTicket(ticket, scope) {
  const parts = String(ticket || '').split('.');
  if (parts.length !== 3) return false;
  const [iat36, exp36] = parts;
  if (!/^[0-9a-z]+$/.test(iat36) || !/^[0-9a-z]+$/.test(exp36)) return false;
  const iat = parseInt(iat36, 36), exp = parseInt(exp36, 36);
  const now = Date.now();
  if (!Number.isFinite(iat) || !Number.isFinite(exp)) return false;
  if (exp <= now || iat > now + 60000 || exp - iat > ADMIN_TICKET_TTL) return false;
  return safeEqualStr(ticket, signAdminTicket(scope, iat, exp));
}
function adminCookieAttrs(scope, remember, secure) {
  const attrs = [`${ADMIN_COOKIE}=${issueAdminToken(scope)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax'];
  if (remember) attrs.push(`Max-Age=${Math.floor(ADMIN_TTL / 1000)}`);
  if (secure) attrs.push('Secure');
  return attrs.join('; ');
}
function safeEqualStr(a, b) {
  if (!a || !b) return false;
  // 先哈希再比固定 32 字节，避免逐字符长度差带来的时间侧信道
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}
function isAdmin(req) {
  if (!ADMIN_KEY) return false; // 未配置后台口令时后台整体禁用，避免空口令放行
  // 1) header 口令：curl / 本地回归脚本用（不进 URL，不会留日志）
  if (safeEqualStr(req.headers['x-admin-key'], ADMIN_KEY)) return true;
  // 2) ?key= 仅本地开发兼容（线上禁用，避免口令进 access.log）
  if (ALLOW_QUERY_ADMIN_KEY && safeEqualStr(req.query.key, ADMIN_KEY)) return true;
  // 3) 正常路径：登录换来的 HttpOnly 票据（站长口令票据 或 管理员名单内账号的票据）
  return !!adminTicketName(req);
}
// ---------- 权限模块定义 ----------
// 站长（ADMIN_KEY 口令 / 口令票据）拥有全部权限，不可被修改；
// 名单管理员由站长在后台「管理员」页按模块授权，存 data/admins.json 的 perms 字段。
// perms=null 或 perms=undefined → 全权限（兼容 2026-11-12 之前不分级的老名单）
// perms=[] → 一个模块都没有（能进后台，左侧菜单只剩空壳）
// perms=['works','users'] → 只能碰作品和用户
// tabs 是左侧菜单的归属：前端按它裁剪菜单，后端按 ADMIN_API_PERM 拦接口，两边同一套 key。
const ADMIN_PERMS = [
  // 2026-11-30「屏蔽记录」并进作品模块：它读的就是作品表「屏蔽 N」角标那份反查账，
  // 单独拆一个权限模块只会让站长多勾一次，名单管理员看作品表时本来也能看到那个角标。
  // 2026-12-09：已发布与全部作品合并为「作品列表」一个入口（默认已发布、列表头可切全部），
  // published 这个 key 只留给老权限配置兼容（点了会归到 all），名单管理员按作品审核权限放行。
  { key: 'works',   label: '作品审核', desc: '作品列表（已发布/全部）/ 发布设置 / 待审核 / 已下架 / 屏蔽记录：通过、驳回、下架、精选置顶、认领归属、清除降权', tabs: ['pending','offline','all','blockrec','published','scheduled'] },
  { key: 'users',   label: '用户与灯火', desc: '用户列表、标签、重置密码、调灯火、灯火明细、主理人名单', tabs: ['users','points'] },
  { key: 'content', label: '内容运营', desc: '评论、造梦酒馆、造梦勋章：隐藏 / 删除 / 授勋', tabs: ['comments','ideas','badges'] },
  { key: 'review',  label: '审核处理', desc: '投诉、认领申请、匿名投稿排查、意见反馈、微信客服、账号申诉、限时任务截图', tabs: ['reports','claims','anonip','feedback','wxkf','appeals','limited'] },
  // work-surface-stats（2026-12-10）：各浏览位置的作品曝光/点击账，跟流量构成同属只读数据查看
  { key: 'data',    label: '数据查看', desc: '搜索词、行为流水、注册统计、推荐效果、流量构成、作品位置统计、产品推荐、谷歌广告、对比工具', tabs: ['searchkw','behavior','regstats','redeem','traffic','worksurface','promos','adsense','comparestats'] },
  { key: 'config',  label: '站点配置', desc: '分类 / 标签 / 形态 / 推荐位 / 广告 / 群发 / 定时消息 / 作者回复 / 兑换码 / 友链 / 实名核验', tabs: ['categories','tags','types','tools','ads','broadcast','scheduled','schedmsg','replies','gift','friends','smsauth'] },
  // 四个独立小模块（2026-11-17 从 data / config 拆出）：给名单管理员只开「看」，
  // 写操作（巡检 / 白名单 / 定时 / 开源收录审核 / 逛逛开关与加权）在统一闸门里只认站长，见 ADMIN_OWNER_WRITE_SEGS。
  { key: 'discover',   label: '随便逛逛', desc: '首页随机推荐的曝光看板（只读）：模块开关 / 加权强度 / 手动加权只有站长', tabs: ['discover'] },
  { key: 'outlinks',   label: '外链点击', desc: '站外链接点击统计（只读）', tabs: ['outlinks'] },
  { key: 'linkhealth', label: '外链巡检', desc: '外链健康报告（只读）：发起巡检 / 白名单 / 定时设置只有站长', tabs: ['linkhealth'] },
  { key: 'opensub',    label: '开源收录', desc: '开源收录列表（只读）：收录审核 / 分类管理 / star 结算只有站长', tabs: ['opensub'] },
  { key: 'admins',  label: '管理员管理', desc: '增删管理员、审批申请、分配权限 —— 只属于站长，不对外分配', tabs: ['admins'], ownerOnly: true },
  // 推广清单（2026-11-17）：站长自己记的合作产品（访问地址 / 账号 / 产品名字 / 备注），
  // 不上前台、不进小程序；整栏站长专属，名单管理员连看都看不到。
  { key: 'promote', label: '推广', desc: '支付订单、推广产品清单、返现提现审核、鸡腿提现审核、星梦期刊一键生成公众号文章 —— 只有站长能看和改', tabs: ['promote', 'invite', 'wechat', 'orders', 'affiliate', 'eggwd', 'eggvote'], ownerOnly: true },
  { key: 'deploy',  label: '部署实例', desc: '看还有哪些域名在跑同一套站', tabs: ['deploy'] },
];
const ALL_PERM_KEYS = ADMIN_PERMS.map(p => p.key);
const OWNER_ONLY_PERMS = ADMIN_PERMS.filter(p => p.ownerOnly).map(p => p.key);
// 新增管理员（直接添加 / 通过申请）没显式指定权限时的默认值（2026-11-17 扩）：
// 审核类活最常用；随便逛逛 / 外链点击 / 外链巡检 / 开源收录四个只读模块也默认带上——
// 它们对名单管理员本来就是只读（写操作 ADMIN_OWNER_WRITE_SEGS 闸着），勾错也无风险
const NEW_ADMIN_DEFAULT_PERMS = ['works', 'content', 'review', 'discover', 'outlinks', 'linkhealth', 'opensub'];
// 接口一级路径 → 权限模块。挂在 /api/admin 下的每个资源都要在这里登记，
// 漏登记的接口会被闸门直接拒绝（宁可挡住，也不让新接口悄悄对所有人开放）。
const ADMIN_API_PERM = {
  works: 'works', github: 'works', 'block-records': 'works',
  users: 'users', points: 'users', 'points-ledger': 'users', taglib: 'users', owners: 'users',
  comments: 'content', ideas: 'content', 'idea-discussions': 'content', 'bar-posts': 'content', badges: 'content',
  reports: 'review', claims: 'review', 'anon-submits': 'review', feedback: 'review', kf: 'review', appeals: 'review',
  'search-block': 'data', 'hot-seeds': 'data', behavior: 'data', 'reg-stats': 'data', 'redeem-overview': 'data',
  'work-surface-stats': 'data',   // 2026-12-10：后台「作品位置统计」只读账，归数据查看权限
  'adsense-stats': 'data',        // 2026-12-11：后台「谷歌广告」页面×位置曝光账（只读）
  'compare-stats': 'data',        // 2026-12-17：后台「对比工具」使用账（只读）
  outlinks: 'outlinks', 'link-health': 'linkhealth', 'baidu-push': 'data', 'promo-priority': 'data',
  'promo-price': 'data',   // 投放价格后台可配（2026-12-01）：看归 data，改价只认站长（见 ADMIN_OWNER_WRITE_SEGS）
  'promo-buyer': 'data',
  categories: 'config', tags: 'config', types: 'config', tools: 'config', ads: 'config', 'ad-gate': 'config', 'ad-display': 'config',
  'tag-pending': 'config', 'tag-created': 'config', 'tag-review-log': 'config',   // 标签待审池 / 用户新建标签台账 / 审核留痕（2026-12-10 补登记）
  redemptions: 'config', gift: 'config', friends: 'config', 'friend-requests': 'config',
  discover: 'discover', broadcast: 'config', 'guest-notice': 'config', 'image-upload': 'config',
  'scheduled-messages': 'config', // 定时发消息：跟群发同属 config；写操作只认站长（见 ADMIN_OWNER_WRITE_SEGS）
  scenes: 'config',
  replies: 'config', open: 'opensub', starsync: 'opensub', 'notify-old-comments': 'config',
  'sms-config': 'config',   // 实名核验开关：看归 config，改只认站长（见下一条）
  'limited-tasks': 'review', // 限时任务截图审核：名单管理员可看，通过/驳回/改配置只认站长
  admins: 'admins',
  promotions: 'promote',   // 推广清单：只有站长能看和改（模块 ownerOnly，接口再挂 requireOwner 双保险）
  'invite-products': 'promote', // 邀请/返佣链接产品登记册：同推广清单，站长专属可编辑（编辑走作品编辑器 + 登记册同步）
  'wechat-articles': 'promote', // 星梦期刊 → 公众号文章：站长专属推广内容生成
  'rank-articles': 'promote',   // 榜单 → 酒馆讨论帖：官方身份发帖，站长专属（handler 再挂 requireOwner 双保险）
  'xpay-orders': 'promote',     // 支付订单（列表 + 退款/补发货）：钱的事只有站长能动
  'affiliate-rebates': 'promote', // 推广联盟现金返现提现审核（2026-12-10）：钱的事只有站长能动
  'egg-withdrawals': 'promote',   // 鸡腿打赏收益提现审核（2026-12-23）：钱的事只有站长能动
  'egg-vote': 'promote',          // 鸡腿打赏作者投票结果与原因（2026-12-23）：只给站长看
  deploy: 'deploy', 'site-list': 'deploy',
  // /stats 是每个 tab 都要用的待办数，任何管理员都放行；session/login/apply 走免鉴权白名单
  stats: 'any'
};
// 这几个模块对名单管理员只开「看」：写操作（非 GET）一律只认站长（2026-11-17）。
// 口径同「随便逛逛」只读化：前端藏按钮只是体验，闸门在这里；GET 看板按权限模块正常放行。
// sms-config（实名核验开关，2026-11-19）：一开就全站强制核验 + 开始烧短信费，只有站长能拨。
const ADMIN_OWNER_WRITE_SEGS = new Set(['discover', 'link-health', 'open', 'starsync', 'anon-submits', 'sms-config', 'limited-tasks', 'scheduled-messages', 'promo-price', 'tags', 'tag-pending', 'tag-created']); // tags（2026-12-09）：改标签会动全站作品与关注关系，名单管理员只读；后两个是同一片台账（2026-12-10）
// 取 /api/admin 之后的一级路径段：'/api/admin/works/abc/approve' → 'works'
function adminApiSeg(p) {
  const rest = String(p || '').split('?')[0].replace(/^\/api\/admin(?=\/|$)/, '');
  return rest.split('/').filter(Boolean)[0] || '';
}
// 站长判定：口令头 / ?key= 口令 / 口令票据都算（adminWho 里 '站长(口令)' 的来路）；
// 名单管理员一律不算——他不该能给自己加权限
function adminIsOwner(req) {
  if (!isAdmin(req)) return false;
  if (safeEqualStr(req.headers['x-admin-key'], ADMIN_KEY)
    || (ALLOW_QUERY_ADMIN_KEY && safeEqualStr(req.query.key, ADMIN_KEY))) return true;
  return adminTicketName(req) === '站长';
}
// 把前端传来的一堆 key 洗成合法权限数组（去重、丢掉不存在的、丢掉站长专属）
function cleanPermKeys(v) {
  if (!Array.isArray(v)) return null;
  const out = [];
  for (const raw of v) {
    const k = String(raw || '').trim();
    if (!ALL_PERM_KEYS.includes(k) || OWNER_ONLY_PERMS.includes(k) || out.includes(k)) continue;
    out.push(k);
  }
  return out;
}
// 查某管理员拥有的权限 key 数组；站长 → 全部；旧名单管理员（无 perms 字段）→ 除站长专属外全部
function adminPerms(req) {
  if (!isAdmin(req)) return null;
  if (adminIsOwner(req)) return ALL_PERM_KEYS;
  const name = adminTicketName(req);
  if (!name) return null;
  const a = loadAdmins().admins.find(x => String(x.username || '').toLowerCase() === String(name).toLowerCase());
  if (!a) return null;
  // 兼容旧数据：没有 perms 字段 → 除站长专属外全权限
  if (!Array.isArray(a.perms)) return ALL_PERM_KEYS.filter(k => !OWNER_ONLY_PERMS.includes(k));
  return a.perms.filter(k => ALL_PERM_KEYS.includes(k) && !OWNER_ONLY_PERMS.includes(k));
}
// 判断当前管理员是否拥有某个权限 key
function hasPerm(req, permKey) {
  const perms = adminPerms(req);
  if (!perms) return false;
  if (perms === ALL_PERM_KEYS || perms.includes(permKey)) return true;
  return false;
}
// 根据 tab 名查所属权限 key（一个 tab 只属于一个权限模块）
function permKeyOfTab(tab) {
  for (const p of ADMIN_PERMS) {
    if (p.tabs.includes(tab)) return p.key;
  }
  return null;
}
// 中间件：要求某个权限 key（先过 requireAdmin 的鉴权逻辑，再查细粒度权限）
function requirePerm(permKey) {
  return (req, res, next) => {
    if (!isAdmin(req)) return res.status(403).json({ error: '无权限，请检查管理口令' });
    auditAdmin(req);
    if (!hasPerm(req, permKey)) return res.status(403).json({ error: '你没有该模块的操作权限' });
    next();
  };
}
// 多管理员（2026-11-12）：名单存 data/admins.json，管理员用「站内账号 + 站内账号密码」登录，
// 密码复用 checkPassword，不另设一套；站长旧口令 ADMIN_KEY 继续有效，是兜底入口。
// 名单按 mtime 热加载（同 beta.json 的做法），后台增删管理员即改即生效。
let adminsCache = null;
function loadAdmins() {
  try {
    const f = path.join(DATA_DIR, 'admins.json');
    const st = fs.statSync(f);
    if (!adminsCache || adminsCache.mtime !== st.mtimeMs) {
      adminsCache = { mtime: st.mtimeMs, data: JSON.parse(fs.readFileSync(f, 'utf-8')) };
    }
  } catch { adminsCache = { mtime: 0, data: null }; }
  if (!adminsCache.data || typeof adminsCache.data !== 'object') adminsCache.data = {};
  if (!Array.isArray(adminsCache.data.admins)) adminsCache.data.admins = [];
  if (!Array.isArray(adminsCache.data.applications)) adminsCache.data.applications = [];
  return adminsCache.data;
}
// 落盘：data 默认取内存里这一份（调用方刚改过的就是它）。
// 旧写法是 saveAdmins() 再 loadAdmins() 一次——文件还不存在时那次读会造一份新的空对象，
// 于是「第一次加管理员」永远存不进去（列表返回有、重启就没了）。顺手改成临时文件 + rename。
function saveAdmins(data) {
  const cur = data || (adminsCache && adminsCache.data) || loadAdmins();
  const f = path.join(DATA_DIR, 'admins.json');
  try {
    const tmp = f + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(cur, null, 2));
    fs.renameSync(tmp, f);
  } catch (e) { console.error('[admins] 写入失败:', e.message); }
  adminsCache = null;   // 让 mtime 缓存失效，下次读盘拿真实 mtime
}
function isAdminName(username) {
  const n = String(username || '').trim().toLowerCase();
  if (!n) return false;
  return loadAdmins().admins.some(a => String(a.username || '').trim().toLowerCase() === n);
}
// 当前票据对应的管理员名：站长票 → '站长'；名单管理员票 → 用户名；无效/过期 → null
function adminTicketName(req) {
  const c = parseCookies(req)[ADMIN_COOKIE];
  if (!c) return null;
  if (verifyAdminTicket(c, 'root')) return '站长';
  const list = loadAdmins().admins;
  for (const a of list) {
    if (a && verifyAdminTicket(c, 'admin:' + String(a.username).toLowerCase())) return a.username;
  }
  return null;
}
function adminWho(req) {
  // 操作留痕用：header / 允许的 query 口令也认成「站长」
  if (safeEqualStr(req.headers['x-admin-key'], ADMIN_KEY)
    || (ALLOW_QUERY_ADMIN_KEY && safeEqualStr(req.query.key, ADMIN_KEY))) return '站长(口令)';
  return adminTicketName(req) || '';
}
// 代看视角：切身份时站长原票暂存在 dm_admin_root，凭它能切回站长 / 直接再切别人
function adminRootOk(req) {
  return verifyAdminTicket(parseCookies(req)[ADMIN_ROOT_COOKIE], 'root');
}
// 把一笔后台写操作翻成人话：按接口 + 关键参数拼一句「干了啥」。
// 注意：留痕发生在 handler 校验之前，参数可能不完整/操作可能没成功，所以宁可少说不可说错；
// 没匹配到的接口退回「METHOD 路径」。
function auditDescribe(req) {
  // 用 originalUrl 而不是 path：统一闸门是 app.use('/api/admin') 挂上去的，
  // 在那里 req.path 只剩 '/works/abc'，匹配不到下面按 '/api/admin/...' 写的规则
  const p = String(req.originalUrl || req.path || '').split('?')[0];
  const b = (req.body && typeof req.body === 'object') ? req.body : {};
  const s = v => String(v == null ? '' : v).trim().slice(0, 40);
  const at = s(b.action);
  const userRef = b.username ? '@' + s(b.username)
    : (b.id || b.userId ? '用户 ' + s(b.id || b.userId) : '');
  const arr = v => Array.isArray(v) ? v.map(x => s(x)).filter(Boolean).slice(0, 6).join('、') : '';
  let m;
  // 作品主线
  if (p === '/api/admin/works') return '管理员代投新作品';
  m = p.match(/^\/api\/admin\/works\/([^/]+)(?:\/([a-z-]+))?$/);
  if (m) {
    const W = {
      approve: '审核通过作品', reject: '下架/驳回作品', relist: '恢复上架作品',
      feature: '切换作品精选', pin: '切换作品置顶', 'block-reset': '清除作品屏蔽降权',
      'claim-open': '切换作品开放认领', 'claim-auth': '设置作品归属授权',
      'claim-code': '设置作品认领暗号', anonymous: '作品转为匿名（开放认领）',
      assign: '指定作品归属账号', 'recall-os-bonus': '收回作品开源奖励',
      merge: '合并作品（数据并入保留件）', scenes: '人工纠偏作品场景'
    };
    const op = m[2] || (req.method === 'PUT' ? 'edit' : req.method === 'DELETE' ? 'del' : 'create');
    const label = op === 'edit' ? '编辑作品' : op === 'del' ? '删除作品' : (W[op] || '作品操作:' + op);
    return label + ' ' + m[1] + (op === 'del' ? '（连图一起删）' : '');
  }
  m = p.match(/^\/api\/admin\/claims\/([^/]+)\/([a-z-]+)$/);
  if (m) return (m[2] === 'approve' ? '通过认领申请 ' : '驳回认领申请 ') + m[1];
  m = p.match(/^\/api\/admin\/limited-tasks\/([^/]+)\/review$/);
  if (m) return (s(b.action) === 'approve' ? '通过限时任务截图 ' : '驳回限时任务截图 ') + m[1];
  if (p === '/api/admin/limited-tasks/config') return '改限时任务配置';
  if (p === '/api/admin/limited-tasks/points') return '改限时任务产品灯火 ' + s(b.id) + ' → ' + s(b.points);
  m = p.match(/^\/api\/admin\/reports\/([^/]+)\/([a-z-]+)$/);
  if (m) return m[2] === 'adopt-cat' ? '采纳分类建议（建议 ' + m[1] + '）'
    : (m[2] === 'takedown' ? '按投诉下架作品（投诉 ' : '标记投诉已处理（投诉 ') + m[1] + '）';
  m = p.match(/^\/api\/admin\/bar-posts\/([^/]+)(?:\/replies\/([^/]+))?$/);
  if (m) {
    if (req.method === 'DELETE') return '删除酒馆帖子 ' + m[1];
    return (m[2] ? '隐藏/恢复酒馆回复 ' + m[1] + '#' + m[2] : '隐藏/恢复酒馆帖子 ' + m[1]);
  }
  m = p.match(/^\/api\/admin\/ideas\/([^/]+)$/);
  if (m) return '隐藏/恢复吧台想法 ' + m[1];
  m = p.match(/^\/api\/admin\/idea-discussions\/([^/]+)$/);
  if (m) return '隐藏/恢复想法讨论 ' + m[1];
  m = p.match(/^\/api\/admin\/feedback\/([^/]+)(?:\/([a-z-]+))?$/);
  if (m) return req.method === 'DELETE' ? '删除用户反馈 ' + m[1]
    : (m[2] === 'reply' ? '回复用户反馈 ' + m[1] : '改反馈处理状态 ' + m[1]);
  m = p.match(/^\/api\/admin\/appeals\/([^/]+)$/);
  if (m) return req.method === 'DELETE' ? '删除账号申诉 ' + m[1] : '改申诉处理状态 ' + m[1];
  m = p.match(/^\/api\/admin\/kf\/([^/]+)/);
  if (m) return req.method === 'DELETE' ? '删除客服会话 ' + m[1] : '客服消息回复 ' + m[1];
  // 广告位
  if (p === '/api/admin/ads') return '新建广告位';
  if (p === '/api/admin/ads/import') return '粘贴复用广告素材';
  m = p.match(/^\/api\/admin\/ads\/([^/]+)(?:\/([a-z-]+))?$/);
  if (m) {
    if (m[2] === 'toggle') return '上线/下线广告 ' + m[1];
    if (m[2] === 'move') return '调整广告排序 ' + m[1];
    return req.method === 'DELETE' ? '删除广告 ' + m[1] : '编辑广告 ' + m[1];
  }
  m = p.match(/^\/api\/admin\/redemptions\/([^/]+)\/cancel$/);
  if (m) return '撤下推广订单 ' + m[1] + '（退款）';
  m = p.match(/^\/api\/admin\/redemptions\/([^/]+)\/prio$/);
  if (m) return '改代投展示优先级 ' + m[1] + ' → ' + s(b.prio || '跟随全局');
  m = p.match(/^\/api\/admin\/redemptions\/([^/]+)\/boost$/);
  if (m) return '改投放单权重 ' + m[1] + ' → ' + (b.boost === 'up' ? '升权' : b.boost === 'down' ? '降权' : '正常');
  m = p.match(/^\/api\/admin\/redemptions\/([^/]+)\/topup$/);
  if (m) return b.mode === 'click'
    ? '记点击消耗 ' + m[1] + ' +' + (Number(b.clicks) || 0) + ' 次（不动灯火）'
    : '记曝光消耗 ' + m[1] + ' +' + (Number(b.views) || 0) + ' 次（不动灯火）';
  if (p === '/api/admin/redemptions/comp') return '代投推荐位：作品 ' + s(b.workId) + ' → ' + s(b.slot) + ' ' + s(b.days) + ' 天';
  m = p.match(/^\/api\/admin\/gift\/([^/]+)\/([a-z-]+)$/);
  if (m) return (m[2] === 'toggle' ? '停用/恢复灯火活动 ' : '改灯火活动渠道 ') + m[1];
  m = p.match(/^\/api\/admin\/gift\/([^/]+)$/);
  if (m) return '删除灯火活动（连同码） ' + m[1];
  if (p === '/api/admin/gift') return '建灯火活动（' + (s(b.mode) || 'batch') + ' × ' + (s(b.count) || '?') + '）';
  // 用户 / 灯火 / 标签
  if (p === '/api/admin/points') {
    const d = parseInt(b.delta, 10);
    return '调灯火：' + (userRef || '?') + ' ' + (d > 0 ? '+' : '') + (Number.isFinite(d) ? d : '?') + ' 盏';
  }
  if (p === '/api/admin/users/reset-password') return '重置密码 ' + (userRef || '?');
  if (p === '/api/admin/users/tags') return '改用户标签 ' + (userRef || '?') + '：' + (arr(b.tags) || '清空');
  if (p === '/api/admin/taglib') return '新增标签「' + s(b.name) + '」';
  if (p === '/api/admin/taglib/rename') return '用户标签改名（同步所有人）：「' + s(b.name) + '」';
  if (p === '/api/admin/taglib/delete') return '删除用户标签（所有人身上摘掉）：「' + s(b.name) + '」';
  if (p === '/api/admin/tags/rename') return '作品标签改名（同步作品与关注）：「' + s(b.from) + '」→「' + s(b.name) + '」';
  if (p === '/api/admin/tags/delete') return '删除作品标签（同步作品与关注）：「' + s(b.key) + '」';
  if (p === '/api/admin/badges') return '授予/撤销用户勋章 ' + (userRef || '?');
  // 名单 / 申请
  if (p === '/api/admin/admins') {
    const A = { add: '加入管理员名单', remove: '移出管理员名单', approve: '通过管理员申请', reject: '拒绝管理员申请', perms: '调整管理员权限' };
    let tail = b.username ? ' @' + s(b.username) : '';
    if (at === 'perms' || at === 'add' || at === 'approve') {
      const keys = arr(b.perms);
      tail += '：' + (keys || (at === 'perms' ? '清空' : '默认模板'));
    }
    return (A[at] || '管理员名单操作') + tail;
  }
  if (p === '/api/admin/owners') return '更新主理人名单：' + (b.on === false ? '移出 ' : '加入 ') + (userRef || '?');
  // 分类 / 类型 / 友链
  if (p === '/api/admin/categories/reorder') return '调整分类排序';
  m = p.match(/^\/api\/admin\/categories\/([^/]+)\/rename$/);
  if (m) return '分类「' + decodeURIComponent(m[1]) + '」改名';
  m = p.match(/^\/api\/admin\/categories\/([^/]+)$/);
  if (m) return '删除分类「' + decodeURIComponent(m[1]) + '」';
  if (p === '/api/admin/types') return '新增作品类型「' + s(b.name) + '」';
  if (p === '/api/admin/types/reorder') return '调整类型排序';
  m = p.match(/^\/api\/admin\/types\/([^/]+)$/);
  if (m) return '删除类型「' + decodeURIComponent(m[1]) + '」';
  if (p === '/api/admin/friends') return '新增友链「' + s(b.name) + '」';
  if (p === '/api/admin/friends/reorder') return '调整友链排序';
  if (p === '/api/admin/friends/delete') return '删除友链「' + s(b.name) + '」';
  if (p === '/api/admin/friends/update') return '编辑友链「' + s(b.name) + '」';
  if (p === '/api/admin/promotions') return '新增推广「' + s(b.name) + '」';
  if (p === '/api/admin/invite-products') return '查看邀请链接产品清单';
  if (p === '/api/admin/invite-products/sync') return '同步邀请链接产品「' + s(b.id) + '」';
  m = p.match(/^\/api\/admin\/promotions\/([a-z-]+)$/);
  if (m) return ({ update: '编辑推广', delete: '删除推广' })[m[1]] || '推广操作';
  const FR = { approve: '通过友链申请', recheck: '复查友链申请', 'approve-verified': '通过已验证友链申请', reject: '拒绝友链申请' };
  m = p.match(/^\/api\/admin\/friend-requests\/([a-z-]+)$/);
  if (m) return FR[m[1]] || '友链申请处理';
  if (p === '/api/admin/tools') return '新增推荐链接「' + s(b.name) + '」';
  m = p.match(/^\/api\/admin\/tools\/([^/]+)$/);
  if (m) return '删除推荐链接 ' + m[1];
  // 内容运营开关
  if (p === '/api/admin/search-block') return (b.action === 'unblock' ? '解除热搜屏蔽词「' : '拉黑热搜词「') + s(b.q) + '」';
  if (p === '/api/admin/hot-seeds') {
    const act = { add: '加热词', remove: '删热词', pin: '置顶热词', unpin: '取消热词置顶' }[b.action];
    return act ? act + '「' + s(b.q) + '」' : (b.enabled === false ? '关闭前台热词种子' : '开启前台热词种子');
  }
  if (p === '/api/admin/behavior/clear') return '清空用户行为流水（' + s(b.p) + '）';
  if (p === '/api/admin/discover') {
    if (at === 'cfg') return '改「随便逛逛」设置（on=' + (b.on === undefined ? '?' : b.on) + ', k=' + (b.k === undefined ? '?' : b.k) + '）';
    if (at === 'manual') return '「随便逛逛」手动调权：' + s(b.q) + ' → lv ' + s(b.lv);
    return '随便逛逛设置操作';
  }
  if (p === '/api/admin/promo-priority') return '改推荐位投放优先级规则';
  if (p === '/api/admin/starsync') return '手动触发 GitHub star 结算';
  if (p === '/api/admin/notify-old-comments') return b.apply === true ? '补发历史评论通知（正式写入）' : '试算历史评论通知（试算，未写入）';
  if (p === '/api/admin/baidu-push') return '手动推送链接给百度收录';
  if (p === '/api/admin/scenes/rebatch') return '兼容旧入口：13 场景按分类同步';
  if (p === '/api/admin/broadcast') return '发全站站内信「' + s(b.title) + '」';
  if (p === '/api/admin/broadcast/recall') return '撤回群发「' + s(b.title || b.key) + '」';
  if (p === '/api/admin/scheduled-messages') return '新建定时消息「' + s(b.title) + '」';
  m = p.match(/^\/api\/admin\/scheduled-messages\/([^/]+)(?:\/([a-z-]+))?$/);
  if (m) {
    const SM = { toggle: '启停定时消息', send: '立即发送一次定时消息', recall: '撤回定时消息已发内容' };
    return (SM[m[2]] || (req.method === 'DELETE' ? '删除定时消息' : '编辑定时消息')) + ' ' + m[1];
  }
  if (p === '/api/admin/guest-notice') return '更新游客公告「' + s(b.title) + '」';
  m = p.match(/^\/api\/admin\/guest-notice\/([^/]+)$/);
  if (m) return '删除游客公告 ' + m[1];
  // 2026-12-02 站长只读预览：审计里要能一眼看出进的是谁，不然后面查账分不清是哪次代看
  if (p === '/api/admin/users/view-as') return '前台只读预览 → @' + (s(b.username) || s(b.id) || '?');
  if (p === '/api/admin/users/view-as/restore') return '退出前台只读预览';
  // 兜底：没匹配到的接口，至少写清方法和路径
  return req.method + ' ' + p;
}
// 后台操作审计：写操作（非 GET）记一笔「谁在什么时候动了哪个接口」，出事能倒查
function auditAdmin(req) {
  if (req.method === 'GET') return;
  try {
    const f = path.join(DATA_DIR, 'admin-audit.json');
    let list = [];
    try { list = JSON.parse(fs.readFileSync(f, 'utf-8')); } catch { /* 首次为空 */ }
    if (!Array.isArray(list)) list = [];
    list.push({
      t: new Date().toISOString(),
      name: adminWho(req),
      method: req.method,
      url: String(req.originalUrl || req.url || '').slice(0, 120),
      what: auditDescribe(req),
      ip: clientIp(req)
    });
    if (list.length > 2000) list = list.slice(-2000);
    fs.writeFileSync(f, JSON.stringify(list));
  } catch { /* 审计失败不影响主流程 */ }
}
function requireAdmin(req, res, next) {
  if (!isAdmin(req)) return res.status(403).json({ error: '无权限，请检查管理口令' });
  // 统一闸门在前面已经记过一笔了，别一条操作留两条痕
  if (!req.__adminAudited) auditAdmin(req);
  next();
}
// 站长专属操作（管理员名单 / 分配权限）：名单管理员就算被错授了 admins 也进不来
function requireOwner(req, res, next) {
  if (!isAdmin(req)) return res.status(403).json({ error: '无权限，请检查管理口令' });
  if (!req.__adminAudited) auditAdmin(req);
  if (!adminIsOwner(req)) return res.status(403).json({ error: '只有站长能管理管理员名单和权限', permDenied: true });
  next();
}

// ---------- 权限闸门（2026-11-15）----------
// 一个中间件管住整片 /api/admin/*，不靠在几百个 handler 上各挂一次 requirePerm（漏挂就是漏权）：
//   ① 白名单放行（登录换票 / 账号登录 / 申请 / 站长切视角——identity 接口自己验权）
//   ② 没票 → 403，同原来的 requireAdmin
//   ③ 站长 → 全放
//   ④ 名单管理员 → 按「接口一级路径 → 权限模块」查表，没有该模块就 403 并标 permDenied
// 表里查不到的新接口一律拒绝：以后加接口忘了登记，只有站长能用，不会悄悄对所有管理员开放。
// 注意：必须注册在所有 /api/admin 路由之前，Express 按注册顺序匹配。
const ADMIN_OPEN_PATHS = new Set(['/session', '/login', '/apply', '/identity']);
app.use('/api/admin', (req, res, next) => {
  const sub = String(req.originalUrl || req.url || '').split('?')[0].replace(/^\/api\/admin(?=\/|$)/, '').replace(/\/+$/, '') || '/';
  if (ADMIN_OPEN_PATHS.has(sub)) return next();
  if (!isAdmin(req)) return res.status(403).json({ error: '无权限，请检查管理口令' });
  auditAdmin(req);
  req.__adminAudited = true;
  if (adminIsOwner(req)) return next();
  const seg = adminApiSeg(req.originalUrl || req.url);
  // 只读模块的写闸：随便逛逛 / 外链巡检 / 开源收录，管理员拿了权限也只能看
  if (req.method !== 'GET' && ADMIN_OWNER_WRITE_SEGS.has(seg)) {
    return res.status(403).json({ error: '这个模块管理员只读，写操作只有站长能做', permDenied: true });
  }
  const need = ADMIN_API_PERM[seg];
  if (need === 'any') return next();
  if (!need) {
    console.warn('[admin-perm] 该接口还没登记权限模块，已默认拒绝：' + req.method + ' ' + (req.originalUrl || req.url));
    return res.status(403).json({ error: '这个接口还没有分配权限模块，暂时只有站长能用', permDenied: true });
  }
  const perms = adminPerms(req) || [];
  if (!perms.includes(need)) {
    const mod = ADMIN_PERMS.find(x => x.key === need);
    return res.status(403).json({ error: '你没有「' + (mod ? mod.label : need) + '」这个模块的权限', permDenied: true });
  }
  next();
});

// 登录换票：POST { key, remember } → Set-Cookie（HttpOnly，脚本读不到）
app.post('/api/admin/session', (req, res) => {
  if (!ADMIN_KEY) return res.status(503).json({ error: '后台未启用（未配置管理口令）' });
  const ip = clientIp(req);
  if (!rateLimit('adminlogin:' + ip, 10, 15 * 60 * 1000)) {
    return res.status(429).json({ error: '尝试次数过多，请 15 分钟后再试' });
  }
  const key = String((req.body && req.body.key) || req.headers['x-admin-key'] || '').trim();
  if (!safeEqualStr(key, ADMIN_KEY)) return res.status(403).json({ error: '口令错误' });
  // 线上走 nginx https；本地 http 调试不加 Secure，否则 cookie 写不进去
  res.setHeader('Set-Cookie', adminCookieAttrs('root', isRemember(req.body), isHttpsReq(req)));
  res.json({ ok: true });
});

// 退出：清掉票据
app.delete('/api/admin/session', (req, res) => {
  res.setHeader('Set-Cookie', `${ADMIN_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
  res.json({ ok: true });
});

// 站长视角切换（2026-11-16）：以名单管理员的身份打开后台，菜单/权限所见即所得，方便核对给出去的权限。
// 切换时站长原票暂存 dm_admin_root；「切回站长」「再切别人」都凭它。留痕写 admin-audit.json。
app.post('/api/admin/identity', (req, res) => {
  if (!ADMIN_KEY) return res.status(503).json({ error: '后台未启用（未配置管理口令）' });
  const body = req.body || {};
  const action = String(body.action || '');
  const rootOk = adminRootOk(req);
  // 站长本人（口令票据/口令头）或正在代看（root 票）都允许发；普通名单管理员不行
  if (!adminIsOwner(req) && !rootOk) return res.status(403).json({ error: '只有站长能切换后台视角' });
  const secure = isHttpsReq(req) ? '; Secure' : '';
  if (action === 'view') {
    const name = String(body.username || '').trim();
    const a = loadAdmins().admins.find(x => String(x.username || '').toLowerCase() === name.toLowerCase());
    if (!a) return res.status(404).json({ error: '名单里没有这个管理员' });
    res.setHeader('Set-Cookie', [
      `${ADMIN_COOKIE}=${issueAdminToken('admin:' + String(a.username).toLowerCase())}; Path=/; HttpOnly; SameSite=Lax${secure}`,
      `${ADMIN_ROOT_COOKIE}=${issueAdminToken('root')}; Path=/; HttpOnly; SameSite=Lax${secure}`
    ]);
    try {
      const f = path.join(DATA_DIR, 'admin-audit.json');
      let list = [];
      try { list = JSON.parse(fs.readFileSync(f, 'utf-8')); } catch { /* 空 */ }
      if (!Array.isArray(list)) list = [];
      list.push({
        t: new Date().toISOString(),
        name: rootOk ? '站长(代看)' : '站长',
        method: req.method,
        url: '/api/admin/identity',
        what: '后台视角切换 → @' + a.username,
        ip: clientIp(req)
      });
      if (list.length > 2000) list = list.slice(-2000);
      fs.writeFileSync(f, JSON.stringify(list));
    } catch { /* 审计失败不影响主流程 */ }
    return res.json({ ok: true, viewingAs: a.username });
  }
  if (action === 'restore') {
    if (!rootOk) return res.status(403).json({ error: '本地没有站长票据，无法切回；请用口令重新登录' });
    res.setHeader('Set-Cookie', [
      `${ADMIN_COOKIE}=${issueAdminToken('root')}; Path=/; HttpOnly; SameSite=Lax${secure}`,
      `${ADMIN_ROOT_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`
    ]);
    return res.json({ ok: true });
  }
  res.status(400).json({ error: '未知操作' });
});

// 站长从后台「用户管理」点「站长登录」：用对方的 sid 进前台看效果（2026-12-02）。
// 权限闸：只认站长本人，或正握着 root 票（代看管理员视角）的站长；名单管理员进不来。
// 原 sid 存两处：会话记录 backSid（防止 A→B→C 套娃）+ HttpOnly cookie（前台点了退出登录也能切回）。
app.post('/api/admin/users/view-as', (req, res) => {
  if (!ADMIN_KEY) return res.status(503).json({ error: '后台未启用（未配置管理口令）' });
  if (!adminIsOwner(req) && !adminRootOk(req)) return res.status(403).json({ error: '只有站长能以用户身份预览' });
  const id = String((req.body || {}).id || '').trim();
  const target = users.find(u => u.id === id);
  if (!target) return res.status(404).json({ error: '没找到这个用户，刷新列表再试' });
  const cookies = parseCookies(req);
  const cur = cookies.sid && sessions[cookies.sid];
  const backSid = (cur && cur.via === VIEW_AS_USER_VIA && cur.backSid)
    || (cur && cur.exp > Date.now() ? cookies.sid : '');
  const sid = crypto.randomBytes(24).toString('hex');
  sessions[sid] = {
    uid: target.id, exp: Date.now() + VIEW_AS_USER_TTL, iat: Date.now(),
    via: VIEW_AS_USER_VIA, backSid, viewName: target.username
  };
  for (const k of Object.keys(sessions)) if (sessions[k].exp < Date.now()) delete sessions[k];
  saveSessions();
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  const secure = req.secure || proto === 'https' ? '; Secure' : '';
  const attrs = `Path=/; SameSite=Lax${secure}`;
  const out = [`sid=${sid}; HttpOnly; ${attrs}`];
  out.push(backSid
    ? `${VIEW_AS_BACK_COOKIE}=${encodeURIComponent(backSid)}; HttpOnly; ${attrs}`
    : `${VIEW_AS_BACK_COOKIE}=; HttpOnly; ${attrs}; Max-Age=0`);
  out.push(`${VIEW_AS_COOKIE}=${encodeURIComponent(target.username)}; ${attrs}`);
  res.setHeader('Set-Cookie', out);
  // 审计由 /api/admin 统一闸门记一笔，auditDescribe 从这里带的 username 拼出「看了谁」
  res.json({ ok: true, username: target.username, nickname: target.nickname || '' });
});

// 退出代看：优先用 HttpOnly 备份票还原站长自己的站内会话；票过期就清掉，回到游客态。
app.post('/api/admin/users/view-as/restore', (req, res) => {
  if (!ADMIN_KEY) return res.status(503).json({ error: '后台未启用（未配置管理口令）' });
  if (!adminIsOwner(req) && !adminRootOk(req)) return res.status(403).json({ error: '只有站长能退出代看' });
  const cookies = parseCookies(req);
  let back = cookies[VIEW_AS_BACK_COOKIE] || '';
  if (!back && cookies.sid && sessions[cookies.sid]) back = sessions[cookies.sid].backSid || '';
  const rec = back && sessions[back];
  const valid = !!(rec && rec.exp > Date.now());
  if (valid) {
    rec.exp = Date.now() + SESSION_TTL;   // 切回来后按正常会话续期，不用重新登录
    saveSessions();
  }
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  const secure = req.secure || proto === 'https' ? '; Secure' : '';
  const attrs = `Path=/; SameSite=Lax${secure}`;
  res.setHeader('Set-Cookie', [
    valid ? `sid=${back}; HttpOnly; ${attrs}` : `sid=; HttpOnly; ${attrs}; Max-Age=0`,
    `${VIEW_AS_BACK_COOKIE}=; HttpOnly; ${attrs}; Max-Age=0`,
    `${VIEW_AS_COOKIE}=; ${attrs}; Max-Age=0`
  ]);
  res.json({ ok: true, restored: valid });
});

// 当前登录的管理员是谁 + 他有哪些权限（后台顶部展示、左侧菜单裁剪都靠它）
// 未登录返回 ok:false；名单管理员返回 isOwner:false 与自己的 perms；站长返回 isOwner:true 与全部 key。
app.get('/api/admin/session', (req, res) => {
  const name = adminWho(req);
  if (!name) return res.json({ ok: false, name: '' });
  const isOwner = adminIsOwner(req);
  const perms = adminPerms(req) || [];
  // 代看视角：站长原票还在 root cookie 里 → 标出「当前看到的是谁」，顶部给「切回站长」按钮；
  // 站长（本人或代看中）都带上可切换名单，前端下拉直接用，不用另拉 /admins
  const rootOk = adminRootOk(req);
  const viewingAs = rootOk && !isOwner && name !== '站长(口令)' ? name : '';
  const canSwitchId = isOwner || rootOk;
  res.json({
    ok: true,
    name,
    isOwner,
    perms,
    viewingAs,
    impersonatable: canSwitchId
      ? loadAdmins().admins.map(a => ({
          username: a.username,
          nickname: a.nickname || '',
          perms: Array.isArray(a.perms) ? a.perms.filter(k => ALL_PERM_KEYS.includes(k) && !OWNER_ONLY_PERMS.includes(k)).length : null
        }))
      : undefined,
    modules: ADMIN_PERMS.map(m => ({
      key: m.key, label: m.label, desc: m.desc, tabs: m.tabs, ownerOnly: !!m.ownerOnly
    })),
    // 前端「新增管理员」用的默认勾选，跟服务端 NEW_ADMIN_DEFAULT_PERMS 保持一处
    defaultPerms: NEW_ADMIN_DEFAULT_PERMS
  });
});

// 管理员登录：站内账号 + 站内账号密码（不是管理员名单内的账号会拿到 notAdmin，前端弹「申请」）
app.post('/api/admin/login', (req, res) => {
  if (!ADMIN_KEY) return res.status(503).json({ error: '后台未启用（未配置管理口令）' });
  const ip = clientIp(req);
  if (!rateLimit('adminlogin2:' + ip, 10, 15 * 60 * 1000)) {
    return res.status(429).json({ error: '尝试次数过多，请 15 分钟后再试' });
  }
  const { username, password } = req.body || {};
  const user = findUserLoose(username);
  // 12-02：登录名 / 账号名 / 邮箱 / 手机号都能认，且不能泄露账号是否注册（枚举防护）
  if (!user) return res.status(401).json({ error: '账号或密码错误' });
  // OAuth 建的号没设过密码：别让人对着一个不存在的密码反复试
  if (user.passSet === false && (user.github || user.google)) {
    return res.status(400).json({ error: '这个账号是用 GitHub / Google 建的，还没设密码；请先登录站点设置密码' });
  }
  if (!checkPassword(user, String(password || ''))) {
    secLog('admin-login', req, secCtx(req, { uid: user.id, u: user.username, ok: false, d: 'badpass' }));
    return res.status(401).json({ error: '账号或密码错误' });
  }
  if (!isAdminName(user.username)) {
    secLog('admin-login', req, secCtx(req, { uid: user.id, u: user.username, ok: false, d: 'notadmin' }));
    return res.json({ ok: false, notAdmin: true, username: user.username, nickname: user.nickname || '' });
  }
  res.setHeader('Set-Cookie', adminCookieAttrs('admin:' + String(user.username).toLowerCase(), isRemember(req.body), isHttpsReq(req)));
  secLog('admin-login', req, secCtx(req, { uid: user.id, u: user.username, ok: true, d: 'admin' }));
  res.json({ ok: true, name: user.username, nickname: user.nickname || '' });
});

// 申请成为管理员：登录即身份（不收账号密码，防冒名靠站内会话），进申请队列，站长在后台「管理员」页审批
app.post('/api/admin/apply', (req, res) => {
  if (!rateLimit('adminapply:' + clientIp(req), 5, 3600 * 1000)) {
    return res.status(429).json({ error: '申请太频繁，请 1 小时后再试' });
  }
  const user = currentUser(req);
  if (!user) return res.status(401).json({ error: '请先登录站内账号，再来提交申请', needLogin: true });
  if (isAdminName(user.username)) return res.status(400).json({ error: '你已经是管理员了，直接登录即可' });
  const store = loadAdmins();
  const low = user.username.toLowerCase();
  if (store.applications.some(a => String(a.username || '').toLowerCase() === low)) {
    return res.json({ ok: true, dup: true });   // 已申请过、还在排队：不重复记录
  }
  store.applications.push({
    username: user.username,
    uid: user.id,
    nickname: user.nickname || '',
    note: String((req.body || {}).note || '').slice(0, 200),
    at: new Date().toISOString()
  });
  if (store.applications.length > 100) store.applications = store.applications.slice(-100);
  saveAdmins();
  res.json({ ok: true });
});

// 管理员名单管理：看名单 + 申请队列 + 最近操作留痕；增删/审批/分配权限（全部站长专属）
app.get('/api/admin/admins', requireOwner, (req, res) => {
  const store = loadAdmins();
  let audit = [];
  try { audit = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'admin-audit.json'), 'utf-8')); } catch { /* 空 */ }
  if (!Array.isArray(audit)) audit = [];
  res.json({
    admins: store.admins,
    applications: store.applications,
    audit: audit.slice(-60).reverse(),
    modules: ADMIN_PERMS.map(m => ({ key: m.key, label: m.label, desc: m.desc, tabs: m.tabs, ownerOnly: !!m.ownerOnly })),
    defaultPerms: NEW_ADMIN_DEFAULT_PERMS
  });
});

app.post('/api/admin/admins', requireOwner, (req, res) => {
  const body = req.body || {};
  const action = String(body.action || '');
  const store = loadAdmins();
  // 前端显式传了 perms 就用它（空数组也算显式 = 一个模块都不给）；
  // 没传（老脚本 / 老页面）走默认模板，别让新管理员一进来就是全权限
  const wantPerms = cleanPermKeys(body.perms);
  const applyPerms = () => (wantPerms ? wantPerms : NEW_ADMIN_DEFAULT_PERMS.slice());
  const findAdmin = name => store.admins.find(a => String(a.username || '').toLowerCase() === String(name || '').trim().toLowerCase());
  if (action === 'add') {
    const user = findUserLoose(body.username);
    if (!user) return res.status(404).json({ error: '站内没有这个用户名' });
    if (isAdminName(user.username)) return res.status(400).json({ error: 'TA 已经是管理员了' });
    store.admins.push({
      username: user.username,
      role: 'admin',
      perms: applyPerms(),
      addedAt: new Date().toISOString(),
      addedBy: adminWho(req)
    });
    // 手动加进名单的，顺带清掉同名的待审申请
    store.applications = store.applications.filter(a => String(a.username || '').toLowerCase() !== user.username.toLowerCase());
  } else if (action === 'remove') {
    const low = String(body.username || '').trim().toLowerCase();
    if (!low) return res.status(400).json({ error: '缺少用户名' });
    store.admins = store.admins.filter(a => String(a.username || '').toLowerCase() !== low);
  } else if (action === 'perms') {
    // 分配权限：只改 perms，不动名单；removed 后票据本来就失效，这里不用额外处理
    const a = findAdmin(body.username);
    if (!a) return res.status(404).json({ error: '名单里没有这个管理员' });
    if (!Array.isArray(body.perms)) return res.status(400).json({ error: 'perms 必须是数组（清空权限传 []）' });
    a.perms = wantPerms || [];   // 全是非法 key 时按「一个都不给」处理，别默默放大权限
    a.permsAt = new Date().toISOString();
    a.permsBy = adminWho(req);
  } else if (action === 'approve') {
    const i = store.applications.findIndex(a => a.username === body.username);
    if (i < 0) return res.status(404).json({ error: '申请不存在或已处理' });
    const ap = store.applications.splice(i, 1)[0];
    if (!isAdminName(ap.username)) {
      store.admins.push({
        username: ap.username,
        role: 'admin',
        perms: applyPerms(),
        addedAt: new Date().toISOString(),
        addedBy: adminWho(req)
      });
    }
    addNotice(ap.uid, {
      key: 'admin-approved:' + ap.username,
      kind: 'system',
      title: '管理员申请已通过',
      text: '你的管理员申请已通过，现在可以用站内账号直接登录后台了。'
    });
  } else if (action === 'reject') {
    const i = store.applications.findIndex(a => a.username === body.username);
    if (i < 0) return res.status(404).json({ error: '申请不存在或已处理' });
    const ap = store.applications.splice(i, 1)[0];
    addNotice(ap.uid, {
      key: 'admin-rejected:' + ap.username,
      kind: 'system',
      title: '管理员申请未通过',
      text: '很抱歉，这次的管理员申请没有通过。有疑问欢迎通过提问通道联系站长。'
    });
  } else {
    return res.status(400).json({ error: '未知操作' });
  }
  saveAdmins();
  res.json({ ok: true, admins: store.admins, applications: store.applications });
});

// ---------- 后台「随便逛逛」：看板 + 开关 + 手动加权（口径见 docs/discover-spec-v1.md） ----------
app.get('/api/admin/discover', requireAdmin, (req, res) => {
  res.json(expoOverview());
});

app.post('/api/admin/discover', requireAdmin, (req, res) => {
  // 写操作只认站长（2026-11-17）：名单管理员哪怕拿到「站点配置」模块，随便逛逛也只读——
  // 前端只是不渲染按钮，真正的闸门在这里；看板 GET 不受影响。
  if (!adminIsOwner(req)) {
    return res.status(403).json({ error: '「随便逛逛」的开关与加权只有站长能操作', permDenied: true });
  }
  const body = req.body || {};
  // 开关与加权强度：k 只放大手动加权档位，k=0 时连手动加权也不生效（完全纯随机），没有第二套代码路径
  if (body.action === 'cfg') {
    if (body.on !== undefined) expoData.cfg.on = body.on === true;
    // 口味/质量加权总开关：关掉后取卡只认手动加权档位，退回纯随机（2026-11-21）。
    if (body.smart !== undefined) expoData.cfg.smart = body.smart === true;
    if (body.k !== undefined) {
      const k = Number(body.k);
      if (!Number.isFinite(k) || k < 0 || k > DISCOVER_K_MAX) {
        return res.status(400).json({ error: 'k 必须在 0 ~ ' + DISCOVER_K_MAX + ' 之间（0 = 纯随机）' });
      }
      expoData.cfg.k = k;
    }
    saveExpoNow();
    return res.json({ ok: true, cfg: { on: expoData.cfg.on === true, k: expoData.cfg.k, smart: expoData.cfg.smart !== false } });
  }
  // 手动加权：在等概率随机的基础上提高/降低被抽中的机会（w = 1 + k·lv），lv=0 即撤销；默认 14 天自动失效
  // 2026-11-13 增「不推荐」：lv=-9 = 从随便逛逛彻底移出（推广/导流件用），days=0 表示长期不失效
  if (body.action === 'manual') {
    const q = String(body.q || '').trim().slice(0, 80);
    if (!q) return res.status(400).json({ error: '填作品 ID 或标题' });
    const ql = q.toLowerCase();
    const w = works.find(x => x && String(x.id) === q)
      || works.find(x => x && isVisible(x) && String(x.title || '').toLowerCase().includes(ql));
    if (!w) return res.status(404).json({ error: '找不到这件作品（只搜得到 ID 或标题含关键词的）' });
    const lv = Math.max(-9, Math.min(2, Math.round(Number(body.lv) || 0)));
    // 0 = 长期：只对「不推荐」有意义；加权档位最小 1 天，传 0 按默认 14 天算
    const days = Math.min(90, Math.max(0, Math.round(Number(body.days) || 0)));
    if (lv === -9) {
      delete expoData.manual[w.id];
      expoData.noRec[w.id] = { at: Date.now(), until: days > 0 ? Date.now() + days * 86400000 : 0 };
    } else {
      delete expoData.noRec[w.id];
      if (!lv) delete expoData.manual[w.id];
      else expoData.manual[w.id] = { lv, until: Date.now() + (days || 14) * 86400000 };
    }
    saveExpoNow();
    return res.json({
      ok: true, id: w.id, title: w.title,
      manual: expoData.manual[w.id] || null,
      noRec: expoData.noRec[w.id] || null
    });
  }
  return res.status(400).json({ error: '未知 action' });
});

// ---------- 后台：本周精选配置（2026-11-17，写操作仅站长） ----------
// GET  /api/admin/featured → 配置（个数/默认标签/色卡）＋ 每件作品的独立标签 ＋ 增补/移出名单 ＋ 当前出榜池
// POST /api/admin/featured → action: top(改个数) / add(增补) / unadd(撤销增补) /
//                             remove(移出) / unremove(恢复) / tag(带 id＝给单件打标签或清除；不带 id＝改默认标签) /
//                             search(增补框联想：按 ID/标题关键词搜候选，11-17 加)
// 出榜池实时算（featuredPoolRows 不进缓存），这里改完前台 15s 内随 featuredCache 过期自然生效
function featuredWorkBrief(id) {
  const w = works.find(x => x && x.id === id);
  return { id, title: w ? w.title : '(作品不存在或已删除)', live: !!(w && isVisible(w)) };
}
app.get('/api/admin/featured', requireAdmin, (req, res) => {
  const agg = weekAgg(FEATURED_DAYS);   // 精选打分窗口 14 天（2026-11-27），与前台出榜同口径
  const pool = featuredPoolRows(agg);
  res.json({
    cfg: {
      top: featuredCfg.top, topMin: FEATURED_TOP_MIN, topMax: FEATURED_TOP_MAX,
      tagText: featuredCfg.tagText, tagColor: featuredCfg.tagColor,
      tagColors: FEAT_TAG_COLORS, tagDefaultText: FEAT_TAG_DEFAULT_TEXT,
      heroCycleSec: featuredCfg.heroCycleSec, heroCycleMin: 5, heroCycleMax: 120
    },
    // 每件作品的独立标签（原始 {id:{text,color}}）：后台据此回填输入框、清空时删键
    tags: featuredCfg.tags,
    add: featuredCfg.add.map(featuredWorkBrief),
    remove: featuredCfg.remove.map(featuredWorkBrief),
    list: pool.map(r => ({
      id: r.w.id, title: r.w.title,
      author: r.w.anonymous ? '匿名' : (r.w.author || ''),
      score: r.score, manual: !!r.manual,
      // 算法名次 + 「分数也够入选」（2026-11-19）：增补件也可能是算法本来就会选的，
      // 后台要把这两种身份分开标；algoRank 是「不靠增补、按分数排第几」，0 = 不在架/已移出
      algoRank: r.algoRank || 0,
      algoOk: !!r.algoOk,
      // 算法件的自动角标 key（人气最高/收藏飙升…），后台「当前榜单」用它画出前台此刻真正展示的角标
      featReason: featuredReasonOf(r, agg),
      // 2026-11-30：AI 四字标签（原「最近新上」那格），后台列表也要显示成前台同一只胶囊
      featAiTag: featAiTagOf(r.w),
      // 已经解析好内联样式，后台列表直接画成和前台一样的胶囊；key 留着回填颜色下拉
      tag: featuredTagOf(r.w.id),
      tagKey: (featuredCfg.tags[r.w.id] || {}).color || ''
    }))
  });
});
app.post('/api/admin/featured', requireAdmin, (req, res) => {
  if (!adminIsOwner(req)) {
    return res.status(403).json({ error: '「本周精选」的配置只有站长能操作', permDenied: true });
  }
  const body = req.body || {};
  const action = String(body.action || '');
  // 找作品：优先精确 ID，兜底标题包含（跟「随便逛逛」的手动加权同一个习惯，不用先去查 ID）
  const findWork = q => {
    const s = String(q || '').trim().slice(0, 80);
    if (!s) return null;
    const sl = s.toLowerCase();
    return works.find(x => x && String(x.id) === s)
      || works.find(x => x && isVisible(x) && String(x.title || '').toLowerCase().includes(sl))
      || null;
  };
  if (action === 'top') {
    const n = Math.round(Number(body.n));
    if (!Number.isFinite(n)) return res.status(400).json({ error: '个数要是数字' });
    featuredCfg.top = Math.min(FEATURED_TOP_MAX, Math.max(FEATURED_TOP_MIN, n));
    saveFeaturedCfgNow();
    return res.json({ ok: true, cfg: { top: featuredCfg.top } });
  }
  // 首屏轮播间隔（2026-11-27）：改完不用重启，下次刷新页面随 #dm-boot 下发；
  // 已经在看的页面不动，避免正读到一半的进度条突然变速。
  if (action === 'heroCycle') {
    const sec = Math.round(Number(body.sec));
    if (!Number.isFinite(sec) || sec < 5 || sec > 120) {
      return res.status(400).json({ error: '轮播间隔要填 5～120 秒' });
    }
    featuredCfg.heroCycleSec = sec;
    saveFeaturedCfgNow();
    return res.json({ ok: true, cfg: { heroCycleSec: sec } });
  }
  if (action === 'add' || action === 'remove') {
    const w = findWork(body.q || body.id);
    if (!w) return res.status(404).json({ error: '找不到这件作品（只认作品 ID 或标题含关键词的）' });
    if (action === 'add') {
      if (!isVisible(w)) return res.status(400).json({ error: '这件作品不在架上（待审 / 已下架），先让它上线再增补' });
      // 增补 = 强制入选：顺手把它从移出名单里放出来，两边不打架
      const i = featuredCfg.remove.indexOf(w.id);
      if (i >= 0) featuredCfg.remove.splice(i, 1);
      if (!featuredCfg.add.includes(w.id)) featuredCfg.add.push(w.id);
    } else {
      // 移出对增补件 = 直接从增补名单删掉；对算法件 = 进移出名单、由分数顺位递补
      const j = featuredCfg.add.indexOf(w.id);
      if (j >= 0) featuredCfg.add.splice(j, 1);
      else if (!featuredCfg.remove.includes(w.id)) featuredCfg.remove.push(w.id);
    }
    saveFeaturedCfgNow();
    return res.json({ ok: true, id: w.id, title: w.title });
  }
  if (action === 'unadd' || action === 'unremove') {
    const id = String(body.id || '').trim();
    const list = action === 'unadd' ? featuredCfg.add : featuredCfg.remove;
    const i = list.indexOf(id);
    if (i < 0) return res.status(404).json({ error: '名单里没有这一件' });
    list.splice(i, 1);
    saveFeaturedCfgNow();
    return res.json({ ok: true, id });
  }
  if (action === 'search') {
    // 增补框的联想搜索：ID 精确命中排最前，其余按标题包含；架上的排前面，最多给 8 条。
    // 带上 inAdd/inRemove/inPool，前端能直接标「已增补 / 已在精选 / 在移出名单」，不用再对名单。
    const s = String(body.q || '').trim().slice(0, 80);
    if (!s) return res.json({ ok: true, results: [] });
    const sl = s.toLowerCase();
    const hits = [];
    const byId = works.find(x => x && String(x.id) === s);
    if (byId) hits.push(byId);
    for (const w of works) {
      if (w && w !== byId && String(w.title || '').toLowerCase().includes(sl)) hits.push(w);
      if (hits.length >= 24) break;
    }
    // 稳定排序：只在「是否在架上」上分组，组内保持 works 原序
    hits.sort((a, b) => (isVisible(b) ? 1 : 0) - (isVisible(a) ? 1 : 0));
    const poolIds = hits.length ? new Set(featuredPoolRows(weekAgg(FEATURED_DAYS)).map(r => r.w.id)) : null;
    return res.json({
      ok: true,
      results: hits.slice(0, 8).map(w => ({
        id: w.id, title: w.title || '',
        author: w.anonymous ? '匿名' : (w.author || ''),
        live: isVisible(w),
        inAdd: featuredCfg.add.includes(w.id),
        inRemove: featuredCfg.remove.includes(w.id),
        inPool: poolIds ? poolIds.has(w.id) : false
      }))
    });
  }
  if (action === 'badge' || action === 'tag') {
    // 带 id = 给「这一件」打独立标签（2026-11-17 晚）：text 空 = 清除、回落默认/自动角标
    const wid = String(body.id || '').trim();
    if (wid) {
      if (!works.find(x => x && x.id === wid)) return res.status(404).json({ error: '作品不存在' });
      const text = body.text === undefined ? undefined : String(body.text).trim().slice(0, 8);
      if (body.text !== undefined && !text) {
        // 清空：直接删键，不留空壳——前台立刻回到「默认标签 / 自动角标」
        delete featuredCfg.tags[wid];
        saveFeaturedCfgNow();
        return res.json({ ok: true, id: wid, tag: null });
      }
      let color = body.color;
      if (color !== undefined && !FEAT_TAG_COLORS[color]) return res.status(400).json({ error: '颜色要在候选色卡里选' });
      const cur = featuredCfg.tags[wid] || { text: '', color: featuredCfg.tagColor || 'violet' };
      if (text !== undefined) cur.text = text;
      if (color !== undefined) cur.color = color;
      if (!cur.text) return res.status(400).json({ error: '标签文字不能为空（要清空请用「清除」）' });
      featuredCfg.tags[wid] = { text: cur.text, color: FEAT_TAG_COLORS[cur.color] ? cur.color : 'violet' };
      saveFeaturedCfgNow();
      return res.json({ ok: true, id: wid, tag: featuredTagOf(wid) });
    }
    // 不带 id = 改「默认标签」（给没单独设标签的增补件兜底）
    if (body.text !== undefined) featuredCfg.tagText = String(body.text).trim().slice(0, 8);
    if (body.color !== undefined) {
      if (!FEAT_TAG_COLORS[body.color]) return res.status(400).json({ error: '颜色要在候选色卡里选' });
      featuredCfg.tagColor = body.color;
    }
    saveFeaturedCfgNow();
    return res.json({ ok: true, tag: featuredTagCss() });
  }
  return res.status(400).json({ error: '未知 action' });
});

// ---------- 链滴 AI 精选：站外引用卡片（不抓正文、不落库） ----------
// 合规边界：链滴 API 文档写明「禁止用于以内容填充为目的应用或站点」。
// 这里只取标题 / 作者 / 热度 / 原文链接，作为「延伸阅读」推荐，正文一个字都不带回来。
// 前端卡片固定标注来源 + nofollow + 新窗口，读者点开去链滴看原文。
// Token 未配置时 /api/ld246/ai 直接返回 enabled:false，前端整块隐藏，零外部请求。
const LD246_CACHE_MS = 60 * 60 * 1000;   // 正常结果缓存 1 小时（文档要求每 IP <120 次/分钟）
const LD246_RETRY_MS = 5 * 60 * 1000;    // 失败 5 分钟后重试，别在故障时反复打人家
let ld246Cache = { at: 0, data: null, pending: null };

async function fetchLd246Ai() {
  const now = Date.now();
  const ttl = ld246Cache.data && ld246Cache.data.ok ? LD246_CACHE_MS : LD246_RETRY_MS;
  if (ld246Cache.data && now - ld246Cache.at < ttl) return ld246Cache.data;
  if (ld246Cache.pending) return ld246Cache.pending;

  const p = (async () => {
    const data = { enabled: true, ok: false, items: [], updatedAt: now };
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 10000);
      let resp;
      try {
        resp = await fetch('https://ld246.com/api/v2/articles/tag/' + encodeURIComponent(LD246_TAG) + '/hot?p=1', {
          headers: {
            'User-Agent': 'DreamCase/2.0 (+' + SITE_ORIGIN_DEFAULT + ')',
            'Authorization': 'token ' + LD246_TOKEN,
            'Accept': 'application/json',
          },
          signal: ctrl.signal,
        });
      } finally { clearTimeout(timer); }
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      const json = await resp.json();
      if (json && json.code !== 0) throw new Error('code ' + json.code + ' ' + (json.msg || ''));
      const d = json && json.data;
      const raw = Array.isArray(d) ? d : (d && (d.articles || d.list || d.items)) || [];
      // 只映射引用所需的字段；articleContent 一概不读、不回传
      data.items = raw.slice(0, 6).map(a => {
        const id = String(a.articleId || a.oId || a.id || '');
        const title = String(a.articleTitle || a.title || '').replace(/<[^>]*>/g, '').trim().slice(0, 120);
        const au = a.articleAuthor || {};
        const author = String(au.userNickname || au.nickname || au.userName || a.articleAuthorName || a.authorName || '链滴用户').slice(0, 40);
        const tags = String(a.articleTags || '').split(',').map(s => s.trim()).filter(Boolean).slice(0, 3);
        return {
          id, title, author, tags,
          comments: Number(a.articleCommentCount || a.articleReplyCount || a.commentCount) || 0,
          views: Number(a.articleViewCount || a.viewCount) || 0,
          at: Number(a.articleCreateTime || a.articleUpdated || a.createdAt) || 0,
          url: /^https?:\/\//.test(String(a.articlePermalink || '')) ? a.articlePermalink : 'https://ld246.com/article/' + encodeURIComponent(id),
        };
      }).filter(x => x.id && x.title);
      data.ok = data.items.length > 0;
      data.updatedAt = Date.now();
    } catch (e) {
      // 站外数据取不到就静默降级；详情写日志，不给前台暴露 token 或内部信息
      logLine('error.log', '[ld246] ' + errText(e));
      data.items = [];
      data.ok = false;
    }
    ld246Cache.at = Date.now();
    ld246Cache.data = data;
    ld246Cache.pending = null;
    return data;
  })();
  ld246Cache.pending = p;
  return p;
}

app.get('/api/ld246/ai', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!LD246_TOKEN) return res.json({ enabled: false, items: [] });
  try { return res.json(await fetchLd246Ai()); }
  catch (e) { return res.json({ enabled: true, ok: false, items: [], updatedAt: Date.now() }); }
});

// 轻量健康检查：给 uptime 监控 / 发布后自检用（不含任何敏感信息）
app.get('/api/health', (req, res) => {
  res.set('Cache-Control', 'no-store').json({
    ok: true,
    uptime: Math.round(process.uptime()),
    works: works.length,
    users: users.length,
    time: new Date().toISOString()
  });
});

siteMeta.routes(app, { dataDir: DATA_DIR, requireAdmin, rateLimit, clientIp });

// 删除 /uploads 下的图片文件（忽略不存在的），顺手清掉对应的缩略图缓存
function removeUpload(imgPath) {
  if (!imgPath || typeof imgPath !== 'string') return;
  const base = path.basename(imgPath);
  const p = path.join(UPLOAD_DIR, base);
  if (fs.existsSync(p)) fs.unlinkSync(p);
  // 缩略图是按 文件名 命名的（/uploads/x.jpg → .thumb/<宽>/x.webp），原图删了就别留着占地方
  const stem = base.replace(/\.[^.]+$/, '');
  for (const size of THUMB_SIZES) {
    const t = path.join(THUMB_DIR, String(size), stem + '.webp');
    try { if (fs.existsSync(t)) fs.unlinkSync(t); } catch { /* 删不掉不影响主流程 */ }
  }
}

// 解析前端传来的待删除宣传图列表（JSON 数组或逗号分隔）
function parseRemovedImages(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw.filter(x => typeof x === 'string');
  const s = String(raw);
  try {
    const arr = JSON.parse(s);
    if (Array.isArray(arr)) return arr.filter(x => typeof x === 'string');
  } catch (_) { /* 退化为逗号分隔 */ }
  return s.split(',').map(x => x.trim()).filter(Boolean);
}

// 应用图片变更：封面 / 二维码 / 宣传图（支持删除与保留已有）
// 解析前端提交的宣传图顺序：数组元素为已有图 URL，或 __new__<下标>（本次新上传的第几张）
function parseImageOrder(raw) {
  if (!raw) return null;
  try {
    const arr = JSON.parse(String(raw));
    return Array.isArray(arr) ? arr.filter(x => typeof x === 'string') : null;
  } catch (_) { return null; }
}

function applyImageChanges(w, req) {
  const files = req.files || {};

  // 封面：有新图则替换（删旧图），否则保持
  const newCover = files.image && files.image[0];
  if (newCover) {
    removeUpload(w.image);
    w.image = '/uploads/' + newCover.filename;
    w.thumb = files.thumb && files.thumb[0] ? '/uploads/' + files.thumb[0].filename : w.image;
  } else if (files.thumb && files.thumb[0]) {
    w.thumb = '/uploads/' + files.thumb[0].filename;
  }

  // 二维码：有新图替换；传 removeQrcode=1 则删除
  const newQr = files.qrcode && files.qrcode[0];
  if (newQr) {
    removeUpload(w.qrcode);
    w.qrcode = '/uploads/' + newQr.filename;
  } else if (String(req.body.removeQrcode) === '1' && w.qrcode) {
    removeUpload(w.qrcode);
    w.qrcode = '';
  }

  // 作品图标（favicon，选填）：有新图替换；传 removeFavicon=1 则删除。
  // 与 qrcode 同口径——不传这个键就保持原值，编辑时不至于把老作品的图标抹掉。
  const newFav = files.favicon && files.favicon[0];
  if (newFav) {
    removeUpload(w.favicon);
    w.favicon = '/uploads/' + newFav.filename;
  } else if (String(req.body.removeFavicon) === '1' && w.favicon) {
    removeUpload(w.favicon);
    w.favicon = '';
  }

  // 实况图短视频（2026-12-21）：有新视频替换（删旧的）；传 removeLiveVideo=1 则删除。
  // 与 favicon/qrcode 同口径——不传就保持原值，编辑时不抹掉老作品的实况视频。
  const newVideo = files.liveVideo && files.liveVideo[0];
  if (newVideo) {
    removeUpload(w.liveVideo);
    w.liveVideo = '/uploads/' + newVideo.filename;
  } else if (String(req.body.removeLiveVideo) === '1' && w.liveVideo) {
    removeUpload(w.liveVideo);
    w.liveVideo = '';
  }

  // 宣传图
  const newImgs = (files.images || []).map(f => '/uploads/' + f.filename);
  const removed = parseRemovedImages(req.body.removedImages);
  const keepExisting = String(req.body.keepExisting) === '1';
  const current = Array.isArray(w.images) ? w.images.slice() : [];

  if (keepExisting || (!newImgs.length && removed.length)) {
    // 增量模式：保留已有（去掉被删的）+ 追加新图
    let list = current.filter(img => {
      if (removed.includes(img)) { removeUpload(img); return false; }
      return true;
    }).concat(newImgs);
    list.slice(9).forEach(removeUpload); // 超出上限的新图清理掉
    w.images = list.slice(0, 9);
  } else if (newImgs.length) {
    // 整体替换：删掉全部旧图
    current.forEach(removeUpload);
    newImgs.slice(9).forEach(removeUpload);
    w.images = newImgs.slice(0, 9);
  }

  // 排序：按前端提交的最终顺序重排（已有图与新上传图可任意混排）
  const order = parseImageOrder(req.body.imageOrder);
  if (order && order.length && w.images.length > 1) {
    const pool = w.images.slice();
    const ordered = [];
    order.forEach(tok => {
      const m = /^__new__(\d+)$/.exec(tok);
      const val = m ? newImgs[Number(m[1])] : tok;
      if (val && pool.indexOf(val) !== -1 && ordered.indexOf(val) === -1) ordered.push(val);
    });
    pool.forEach(v => { if (ordered.indexOf(v) === -1) ordered.push(v); }); // 未提到的排在最后
    w.images = ordered;
  }
  w.updatedAt = Date.now();
}

// ---- 作品形态：支持多选（types 数组；type 保留为首个，兼容旧数据/旧链接）----
function normalizeTypes(input) {
  let arr = input;
  if (typeof arr === 'string') {
    const s = arr.trim();
    if (!s) arr = [];
    else if (s[0] === '[') { try { arr = JSON.parse(s); } catch { arr = s.split(','); } }
    else arr = s.split(',');
  }
  if (!Array.isArray(arr)) arr = [];
  const out = [];
  for (const t of arr) {
    const v = String(t || '').trim();
    if (ALL_TYPES_LEGACY.includes(v) && out.indexOf(v) === -1) out.push(v);
  }
  return out.length ? out : ['Web'];
}
function typesOf(w) {
  const arr = Array.isArray(w.types) ? w.types.filter(t => ALL_TYPES_LEGACY.includes(t)) : [];
  if (arr.length) return arr;
  return [ALL_TYPES_LEGACY.includes(w.type) ? w.type : 'Web'];
}
function applyTypes(w, types) {
  const arr = types && types.length ? types : ['Web'];
  w.types = arr;
  w.type = arr[0]; // 兼容旧字段与 /t/:type 路由
}

// 形态必填校验：只有 Web 必须有链接；小程序必须有小程序码；其余形态链接选填
const LINK_REQUIRED_TYPES = ['Web'];
// 预告用量：每人同时挂几件「开发中」，防刷占位
const WIP_MAX_PER_USER = 2;
// 完成度：只认 0-100 的整数，非法值按 null（前端显示「进度待更新」）
function clampProgress(v) {
  if (v === undefined || v === null || v === '') return null;
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : null;
}
// 预计上线：只留 YYYY-MM-DD；日期非法就清空，避免前端显示 Invalid Date
function normEta(v) {
  const s = String(v || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return '';
  const t = new Date(s + 'T00:00:00');
  return Number.isNaN(t.getTime()) ? '' : s;
}
// 匿名投稿查询凭证：无账号的人靠这个链接回来看审核进度
function randomToken() {
  return (Date.now().toString(36) + Math.random().toString(36).slice(2, 10)).slice(-12);
}

function validateTypeRequired(types, link, qrcode) {
  const list = types && types.length ? types : ['Web'];
  if (list.includes('Web') && !String(link || '').trim()) {
    return '作品形态含「Web」，请填写网站地址';
  }
  if (list.includes('小程序') && !String(qrcode || '').trim()) {
    return '作品形态含「小程序」，请上传小程序码 / 二维码';
  }
  return '';
}

// 纯小程序作品：只能微信扫码打开，没有可点的外链。
// 这类作品的 link 字段没有意义——存下来就会在详情页变成一个「打开小程序」却跳出网页的假按钮。
function onlyMini(types) {
  const list = types && types.length ? types : [];
  return list.length > 0 && list.every(t => t === '小程序');
}

// 按形态的多个链接：{ "iOS": "https://...", "Android": "..." }
// 只保留所选形态（小程序除外——它用二维码），逐个规范化 URL；无有效条目返回 null
function normLinksMap(raw, types) {
  if (!raw) return null;
  let obj = raw;
  if (typeof raw === 'string') {
    try { obj = JSON.parse(raw); } catch { return null; }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  const list = (types && types.length ? types : ['Web']).filter(t => t !== '小程序');
  const out = {};
  for (const t of list) {
    let s = String(obj[t] || '').trim();
    if (!s) continue;
    if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
    if (s.length <= 500) out[t] = s;
  }
  return Object.keys(out).length ? out : null;
}

// 小程序直达链接（2026-12-08）：作者在微信里打开自己的小程序 → 右上角「···」→「复制链接」，
// 得到形如 #小程序://名字/xxxx 的文本（也有 https://wxaurl.cn/xxx 的 URL Link 形式）。
// 小程序端用 wx.navigateToMiniProgram({ shortLink }) 直接跳进去，不用作者上传小程序码让用户扫码。
// 关键：这种链接以 # 开头，绝不能走 normLinksMap/normSite 的 http 补全，必须原样保存下发。
// 只认这两种微信官方前缀，挡住把普通网站链接误填进来当小程序入口；长度按微信实际文本留足余量。
function normMiniLink(raw) {
  let s = String(raw == null ? '' : raw).trim();
  if (!s) return '';
  if (s.length > 300) s = s.slice(0, 300);
  if (/^#小程序:\/\//.test(s) || /^https?:\/\/wxaurl\.cn\//i.test(s)) return s;
  return '';
}

// 产品主页（作品的主页/官方网站，所有形态通用，选填）
function normSite(raw) {
  let s = String(raw || '').trim();
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  return s.slice(0, 500);
}

// 每个作品的评论数：懒加载缓存，评论增删后置空重算
// plain = 全部评论（展示用）；scoreable = 可计热度分的评论（登录用户发的，匿名评论不算——匿名刷评论换不来排名分）
let commentCounts = null;
function commentStats() {
  if (!commentCounts) {
    const plain = {}, scoreable = {};
    for (const c of comments) {
      plain[c.workId] = (plain[c.workId] || 0) + 1;
      if (!c.anon && c.userId) scoreable[c.workId] = (scoreable[c.workId] || 0) + 1;
    }
    commentCounts = { plain, scoreable };
  }
  return commentCounts;
}
function countComments(id) { return commentStats().plain[id] || 0; }
function invalidateCommentCounts() { commentCounts = null; }

// 开源标识：'1'/true → 开源，'0'/false → 闭源，缺省/空 → 不标注（null）
function parseOpenSource(v) {
  if (v === true || v === '1' || v === 'true') return true;
  if (v === false || v === '0' || v === 'false') return false;
  return null;
}

// 是否收费：只有作者主动勾选才为 true（默认免费且不标注）
function parsePaid(v) {
  return v === true || v === '1' || v === 'true';
}

// 收费形式：标注付费时的可选模式（白名单，防脏数据；空/非法 → 不标注形式）
// lamp = 灯火解锁（花 N 盏灯火才看得到入口）
// donation（送灯火 / 接受打赏）2026-11-07 下线：打赏是全站通用能力，任何作品详情页都有
// 「送灯火」按钮，不需要作者在投稿时声明。旧数据里存了 donation 的作品按「免费（不标注）」
// 输出（见 publicWork），字段本身不做迁移，作者下次编辑保存就自然清掉。
const PAID_MODELS = ['freemium', 'freeuse', 'member', 'onetime', 'subscription', 'buyout', 'trial', 'lamp'];
// 灯火解锁不是「付费墙」：作品本身不标价，paid 标记保持 false，走自己的字段
const NON_PAID_MODELS = ['lamp'];
function parsePaidModel(v) {
  const s = String(v || '').trim();
  return PAID_MODELS.includes(s) ? s : '';
}

// ---------- 灯火解锁（送灯火才能体验）----------
// 作者设一个价（几盏灯火），访客花自己的灯火解锁后才看得到入口：
// Web 链接、下载链接（商店/安装包）、小程序码一律藏起来，解锁后才下发。
// 说明：链接一旦解锁就能被复制转发，站方只能挡住「白看」，挡不住二次传播——这点在表单提示里写明。
const LAMP_PRICE_DEFAULT = 1;
const LAMP_PRICE_MAX = 50;   // 2026-11-07 站长拍板：解锁价默认 1 盏、最高 50 盏（前端表单同口径）
function normLampPrice(v) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n) || n <= 0) return LAMP_PRICE_DEFAULT;
  return Math.min(LAMP_PRICE_MAX, Math.max(1, n));
}
// 收费/解锁标注统一落在作品上：4 个入口（用户投稿/编辑、后台代建/编辑）共用一套口径
function applyPaidFields(w, body) {
  const model = parsePaidModel(body.paidModel);
  if (model === 'lamp') {
    w.paidModel = 'lamp';
    w.paid = false;                          // 不是付费作品，是灯火解锁
    w.lampPrice = normLampPrice(body.lampPrice);
  } else {
    w.paidModel = model;
    w.paid = !!model || parsePaid(body.paid);
    if (!w.paid) w.paidModel = '';           // 改回免费则清掉形式
    delete w.lampPrice;
  }
  return w;
}
// 建作品时展开成对象字面量能用的字段（含 lamp 这个非付费标注）
function paidFieldsOf(body) {
  const t = {};
  applyPaidFields(t, body);
  const out = { paid: !!t.paid };
  if (t.paidModel) out.paidModel = t.paidModel;
  if (t.lampPrice) out.lampPrice = t.lampPrice;
  return out;
}

// 源码仓库地址：补协议、截断；标注开源时必须非空（由调用方校验）
function normRepo(v) {
  let s = String(v || '').trim();
  if (s && !/^https?:\/\//i.test(s)) s = 'https://' + s;
  return s.slice(0, 500);
}

// 源码仓库只收国内外主流开源代码托管站：站方定位开源作品集，仓库链接要能公开访问、可核对，
// 随便填一个博客/网盘地址等于开源标注没有证据。
// 增删站点时前后端两处同改（frontend/app.js 的 REPO_HOSTS、frontend/admin.html 的同名常量）
const REPO_HOSTS = [
  // 国际
  'github.com', 'gitlab.com', 'bitbucket.org', 'sourceforge.net', 'codeberg.org', 'git.sr.ht', 'huggingface.co',
  // 国内
  'gitee.com', 'gitcode.com', 'atomgit.com', 'codeup.aliyun.com', 'coding.net', 'gitlink.org.cn'
];
// 报错文案里露脸的站点（太长没人看，列常见的几个就够）
const REPO_HOST_TIP = 'GitHub / Gitee / GitLab / Bitbucket / GitCode / AtomGit 等国内外开源代码托管站';

function repoHostOf(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : 'https://' + s);
    return u.hostname.toLowerCase().replace(/^www\./, '');
  } catch { return ''; }
}
// 允许子域名（gist.github.com、codeup.aliyun.com），但 github.com.evil.com 这种不算
function repoHostAllowed(raw) {
  const h = repoHostOf(raw);
  if (!h) return false;
  return REPO_HOSTS.some(base => h === base || h.endsWith('.' + base));
}
function repoRejectMsg() {
  return `源码仓库地址必须是开源代码托管站的页面：${REPO_HOST_TIP}；其他站点的链接请先把代码放到这些平台`;
}

// 作者荣誉标签：按登录账号查（works.author 就是账号名）。没有标签返回空数组
function userTagsOf(username) {
  const u = users.find(x => x.username === username);
  return u && Array.isArray(u.tags) ? u.tags : [];
}
// 清洗后台传入的标签：去空白、去重、单个 ≤20 字、最多 6 个
function sanitizeTags(arr, cap) {
  const max = Number(cap) > 0 ? Number(cap) : 6;
  const out = [];
  for (const t of (Array.isArray(arr) ? arr : [])) {
    const s = String(t).trim().slice(0, 20);
    if (s && !out.includes(s)) out.push(s);
    if (out.length >= max) break;
  }
  return out;
}

// 当前访客是否赞过这件作品：点赞改成可取消后，前端要靠它渲染「已赞」态，
// 不能只信 localStorage（换设备/换浏览器就不知道你赞过没）。
function likedOf(wid, user) {
  if (!user || !wid) return false;
  try {
    const seen = likeDedup[wid];
    return !!(seen && seen['u:' + user.id] === 1);
  } catch { return false; }   // likeDedup 还没初始化（启动极早期调用）就当没赞过
}

// 卡片/列表用的简介摘要：按句截断，不在半句话上砍断。
// 以前 introText 直接 slice(0, 160)，卡片上经常出现「……才能定位到原文的具体段」
// 这种半句话收尾。现在攒完整句子（不超上限为止），首句就超长才退回硬截加 …。
// 只在长度超限时才走切分；不满一句的兜底口径与 seo.js 的 truncate 保持一致。
function introDigest(s, max = 160) {
  const plain = String(s || '').replace(/\s+/g, ' ').trim();
  if (plain.length <= max) return plain;
  const parts = plain.split(/(?<=[。！？!?；;…])/).filter(Boolean);
  let out = '';
  for (const p of parts) {
    if ((out + p).length > max) break;
    out += p;
  }
  if (out) return out;
  return plain.slice(0, max - 1).replace(/[，,。.、\s]+$/, '') + '…';
}

// 卡片一句话：一行放得下的首句（约 18-22 个汉字），给 .card-desc / .row-intro 用。
// 为什么不直接用 introText：卡片描述是单行 nowrap，160 字的摘要到那儿必然被 CSS 二次切断，
// 于是又出现「…才能定位到原文的具体段」这种半句，英文 / 域名还会被切成「直达 Obsidi…」。
// 这里按句读收尾，没有句读退到逗号，最后才硬截（且不切断英文单词），末尾悬挂标点去掉。
function cardDigest(s, max = 22) {
  const plain = String(s || '').replace(/\s+/g, ' ').trim();
  if (!plain) return '';
  if (plain.length <= max) return plain;
  const chars = Array.from(plain);   // 按字符数算，emoji 不会被劈成两半
  const head = chars.slice(0, max).join('');
  const pickEnd = seps => seps.reduce((best, sep) => Math.max(best, head.lastIndexOf(sep)), -1);
  // ① 前半段里有句读：取到最后一个句读（含），语义天然收口
  const sentenceEnd = pickEnd(['。', '！', '？', '!', '?', '；', ';']);
  if (sentenceEnd >= 8) return chars.slice(0, sentenceEnd + 1).join('');
  // ② 没有句读就退到逗号 / 顿号；太短（<10 字）说明整句都是短语堆叠，宁可硬截。
  //    「·」也算分隔点：作者爱用「文本提取 · 内容翻译 · 信息整理」这种点分列表，
  //    切在最后一个点后面比切在「沉浸式…」上干净得多。
  const clauseEnd = pickEnd(['，', ',', '、', '—', '·']);
  if (clauseEnd >= 10) return chars.slice(0, clauseEnd).join('').trim();
  // ③ 硬截：截断点两侧都是字母数字就往前退到词首（域名 / 英文名不切半个），
  //    末尾的连接词和标点清掉 —— 「免费开源的 Android SSH 与 …」比「…SSH …」还怪。
  //    标点 / 空白与连接词要交替清：去掉「与」后往往又露出一个空格，一轮清不干净。
  const isWordChar = i => /[A-Za-z0-9]/.test(chars[i] || '');
  let cut = max;
  while (cut > 10 && isWordChar(cut - 1) && isWordChar(cut)) cut--;
  let body = chars.slice(0, cut).join('');
  for (let guard = 0; guard < 4; guard++) {
    const next = body
      .replace(/[，,。.、：:；;…\s]+$/, '')
      .replace(/[与和及或的之把被对为向从将]+$/, '');
    if (next === body) break;
    body = next;
  }
  // 括号没闭合就整段砍掉：留着「拼豆（Perler…」比直接断在「拼豆」更像出错
  const opens = (body.match(/[（(]/g) || []).length;
  const closes = (body.match(/[）)]/g) || []).length;
  if (opens > closes) {
    const idx = Math.max(body.lastIndexOf('（'), body.lastIndexOf('('));
    if (idx >= 8) body = body.slice(0, idx).replace(/[，,。.、：:；;…\s]+$/, '');
  }
  return body + '…';
}

// 本周精选卡的一句话简介：只取第一句（收在 。！？；），首句太长退到逗号；
// 上限 42 字（精选卡灰字两行放得下，44 字实测还会切掉两个字）。
// 2026-12-04 站长截图反馈：首屏叠层卡的简介断成「Skillry 是一个面向 Claude Code、Codex」，
// 并列列举被顿号切断，读着像句子没写完/词重复。顿号只分隔并列词、不是句子边界，不能当断点。
function featLineDigest(s, max = 42) {
  const plain = String(s || '').replace(/\s+/g, ' ').trim();
  if (!plain) return '';
  if (plain.length <= max) return plain;
  const chars = Array.from(plain);
  const head = chars.slice(0, max).join('');
  const firstStop = plain.search(/[。！？!?；;]/);
  if (firstStop >= 8 && firstStop + 1 <= max) return plain.slice(0, firstStop + 1).trim();
  // 只认逗号：顿号断会把「A、B、C 等」截成「A、B」，是最像 bug 的那种残句
  const clause = Math.max(head.lastIndexOf('，'), head.lastIndexOf(','));
  if (clause >= 10) return chars.slice(0, clause).join('').trim();
  // 没有句子边界时硬截，但退到最近的空格 / 顿号，别把英文单词切两半；
  // 末尾补「…」明示这是摘要——原来不补，半截句子看着就是显示错误。
  let cut = head;
  const breakAt = Math.max(cut.lastIndexOf(' '), cut.lastIndexOf('、'));
  if (breakAt >= 18) cut = cut.slice(0, breakAt);   // 退太多就宁可硬截，别只剩几个字
  return cut.replace(/[\s，,。.、：:；;]+$/, '').trim() + '…';
}

// 只返回对外的字段（user 传入时附加 owned 标记）
function publicWorkBase(w, user) {
  const types = typesOf(w);
  // 卡片数据行的「本周趋势」：近 7 天 / 上一个 7 天的访客人数（见 weekTrendOf）
  const wk = weekTrendOf(w.id);
  // 详情页展示的二维码：作者原码（小程序）优先，否则自动短链码（扫码可数，见 /go/:code）
  const qr = workQrOf(w);
  // 灯火解锁：作者定价 > 0 且访客没解锁 → 所有入口（Web 链接 / 下载链接 / 小程序码）一律不下发。
  // 作者本人天然可见；解锁记录按账号存，所以同一账号换设备不用再付一次。
  const lampPrice = w.paidModel === 'lamp' ? normLampPrice(w.lampPrice) : 0;
  const lampOwner = !!(user && w.userId && user.id === w.userId);
  const lampUnlocked = lampPrice > 0 && (lampOwner || lampUnlockOf(w.id, user && user.id));
  const lampLocked = lampPrice > 0 && !lampUnlocked;
  // 2026-12-09 展示层也兜底：即使读到历史匿名记录，前台也只下发展示名，不再下发 anonymous=true。
  const shownAuthor = cleanWorkAuthor(w.author) || cleanWorkAuthor(w.authorReal) || DEFAULT_WORK_AUTHOR;
  return {
    id: w.id, title: w.title, author: shownAuthor, authorName: displayNameOf(shownAuthor), category: w.category,
    // 固定链接（2026-12-10）：设了 slug 前端就把地址栏、复制链接、分享卡都换成 /w/<slug>；
    // 空串 = 还在用 /w/<id>，前端一律 workPath 兜底
    slug: workSlugOf(w),
    // 作者页链接用的 id：/u/ 统一跳 id（纯 ASCII，链接里不再出现汉字），无主作品回落账号名
    authorId: w.userId || '',
    // 标题拆分（名字 / 一句话介绍）：表单存下的原样字段，卡片按它分两行，不再靠空格猜
    titleName: w.titleName || '', titleTag: w.titleTag || '',
    // 「一眼看懂」内容结构五件套：详情页速览卡 / 页面摘要 / JSON-LD 都用这一组（见 seo.quickLookHtml）
    positioning: w.positioning || '',
    problem: w.problem || '',
    audience: w.audience || '',
    diff: w.diff || '',
    steps: Array.isArray(w.steps) ? w.steps.filter(Boolean).slice(0, 5) : [],
    anonymous: false,   // 2026-12-09 站内作品统一展示署名，不再向前台下发匿名态
    categories: catsOf(w),
    type: types[0], types: types,
    // 适用场景名（2026-12-07）：走统一的生效场景口径（人工→AI→规则兜底），详情/卡片可展示。
    // loadScenes() 带 mtime 缓存，这里只是查表，不额外读盘。
    sceneNames: (() => {
      const ss = loadScenes();
      const keys = effectiveSceneKeysOf(w, ss);
      return keys.map(k => (ss.find(s => s.key === k) || {}).name).filter(Boolean).slice(0, 3);
    })(),
    // 最近有动静（2026-12-07）：开源件优先 GitHub pushed_at，否则作品 updatedAt。
    lastActivity: lastActivityOf(w),
    // 关键词：作者可编的搜索标签。详情页渲染成胶囊（点了进搜索），列表卡片不用
    keywords: keyWordsOf(w),
    intro: w.prompt || '', link: lampLocked ? '' : (w.link || ''),
    // 英文介绍（2026-12-03）：站点要做国际化，先在数据层开口子——后台录入/编辑存 introEn，
    // 这里跟着下发，将来前端切英文时直接读它；作者原文不翻译，没填就是空串由前端回落中文。
    introEn: w.introEn || '',
    // 英文标题/摘要（2026-12-03 /en）：英文面（/en）的卡片标题与页面 meta 用，没填回落中文
    titleEn: w.titleEn || '',
    summaryEn: w.summaryEn || '',
    // 简介是 Markdown 源码（编辑回填用）。卡片/列表只放得下纯文本，这里给去掉记号的摘要，
    // 免得卡片上出现 ** ## 这类符号；详情页再单独渲染成 HTML（见 /api/works/:id）
    introText: introDigest(md.plain(w.prompt || ''), 160),
    // 卡片/列表行专用的一句话（首句、约 22 字）：单行布局放不下 160 字摘要，
    // 交给 CSS 截会切在句子中间。详情/摘要仍用 introText 全文。
    cardDesc: cardDigest(md.plain(w.prompt || ''), 22),
    // 本周精选卡专用：第一句、约 44 字内收口，不补省略号。
    // 只给精选卡用，别改 cardDesc —— 首页列表 / 相关作品那套单行布局依赖 22 字上限。
    featLine: featLineDigest(md.plain(w.prompt || '')),
    site: lampLocked ? '' : (w.site || ''),
    // 小程序直达链接（原样下发，#小程序:// 不补全）；与小程序码同属入口，灯火解锁时一并锁住
    miniLink: lampLocked ? '' : normMiniLink(w.miniLink),
    ...(!lampLocked && w.links && Object.keys(w.links).length ? { links: w.links } : {}),
    image: w.image, thumb: w.thumb || w.image, qrcode: lampLocked ? '' : (w.qrcode || ''),
    // 实况图短视频（2026-12-21）：卡片悬停 / 详情长按播放；灯火解锁时同封面一起锁住不下发
    liveVideo: lampLocked ? '' : (w.liveVideo || ''),
    // 2026-12-18 英文面专用：海外产品链接 / 英文截图。中文面原样下发供后台回填，展示层一律不读；
    // 只有 enDisplayOf 在英文请求里拿它们覆盖 link / image / thumb。
    linkOverseas: w.linkOverseas || '', imageEn: w.imageEn || '',
    // 作品图标（favicon，选填）：编辑回填用；它是公开的品牌图标，不随灯火解锁锁住
    favicon: w.favicon || '',
    qrSrc: lampLocked ? '' : qr.src, qrReal: lampLocked ? false : !!qr.real,
    qrTargets: lampLocked ? [] : (qr.targets || []), qrDetailCode: lampLocked ? '' : detailCodeOf(w),
    images: Array.isArray(w.images) ? w.images.slice(0, 9) : [],
    likes: w.likes || 0, liked: likedOf(w.id, user), favs: w.favs || 0, commentCount: countComments(w.id), views: w.views || 0, featured: isFeaturedActive(w), featuredUntil: w.featuredUntil || null, pinned: !!w.pinned,
    // 卡片「本周趋势」：近 7 天访客 / 上一个 7 天访客（按人去重）。前端据此显示 🔥+N / ↓N，
    // 两周都为 0 时回落上面的累计 views——新上架作品的卡上不会出现一个空洞。
    weekUv: wk.cur, weekUvPrev: wk.prev,
    tipsTotal: tipAggOf(w.id).total, tipsCount: tipAggOf(w.id).count,
    openSource: w.openSource === true ? true : (w.openSource === false ? false : null),
    // 海外站标记：后台作品表单勾选后下发，发现页「海外」专区只认这个字段（2026-12-02）
    overseas: w.overseas === true,
    repo: w.repo || '',
    stars: typeof w.stars === 'number' ? w.stars : null,   // GitHub star 缓存（作者点「同步」时更新，非实时），详情页展示用
    starsAt: w.starsAt || null,
    paid: !!w.paid,
    // 旧数据兼容：donation（送灯火）已下线，一律按「免费」输出；其余非付费标注（lamp）照旧下发
    paidModel: w.paidModel === 'donation' ? '' : (w.paid || NON_PAID_MODELS.includes(w.paidModel) ? (w.paidModel || '') : ''),
    // 限时体验任务的奖励盏数（2026-11-24）：0 = 这件作品当前不在任务名单 / 活动已结束。
    // 名单口径跟 limitedTaskItems 完全一致（在架 + CPA/mixed + 活动没截止），别让卡片和任务页各算一套。
    limitedReward: limitedRewardOf(w),
    // 灯火解锁：定价 + 当前访客的锁定状态（前台据此渲染锁定卡片 / 解锁按钮）
    lampPrice: lampPrice,
    lampLocked: lampLocked,
    lampUnlocked: lampUnlocked,
    lampUnlocks: lampUnlockCountOf(w.id),
    authorTags: userTagsOf(w.author),
    // 企业认证信息（null = 未认证）：卡片小盾章与详情页胶囊的悬停主体。
    // 认证产品是「企业主体」而非本站用户，主体名不存在 users 表里，单独从作品字段取。
    authorCert: w.certProduct
      ? { subject: String(w.certSubject || w.author || ''), at: String(w.certAt || '') }
      : certOfUser(w.author),
    certProduct: !!w.certProduct,       // 企业认证产品：跟普通作品同池，但来源与返佣关系仍对访客标明
    partner: !!w.partner,
    // 联盟佣金模式（2026-12-11）：CPA=注册有佣金 / CPS=下单才有佣金 / mixed=两者都有。
    // 只用于「随便逛逛」坑位卡挂角标 + 取卡加权，跟后台「只看注册有佣金」同一口径；
    // 不暴露佣金比例/返佣链接等敏感信息。
    commissionType: (w.commissionType === 'CPA' || w.commissionType === 'CPS' || w.commissionType === 'mixed') ? w.commissionType : '',
    codesTotal: codesOf(w.id).length,
    codesLeft: codesOf(w.id).filter(c => c.status === 'available').length,
    faved: !!(user && Array.isArray(user.favs) && user.favs.includes(w.id)),
    owned: !!(user && w.userId && user.id === w.userId),
    // 站长账号：可以在前台直接编辑任意作品（详情页据此出「站长编辑」入口）。
    // 这里只是给前端一个显示依据，真正的写权限在 PUT /api/works/:id 里按 isSiteOwner 再验一次。
    adminEdit: !!(user && isSiteOwner(user) && w.userId !== user.id),
    hidden: !!w.hidden,
    // 涉币标记（2026-11-18）：站里收，但只当信息 / 工具展示——卡片挂提示、不进榜单与期刊、
    // 不许买推荐位。判定口径与处理流程见 /rules 第四条，后台在「操作」里逐件勾。
    crypto: w.crypto === true,
    claimed: !!w.userId,
    claimable: isClaimable(w),
    // 授权一键认领：站长预先授权给某账号的作品，只有被授权人本人能看到标记（不对外暴露授权给了谁）
    // 与认领接口同口径：账号注册时间晚于授权时间的视为抢注，不出入口（防假冒认领）
    claimAuthMine: !!(user && w.claimAuthorized && user.username.toLowerCase() === String(w.claimAuthorized).toLowerCase())
      && !(w.claimAuthAt && user.createdAt && new Date(user.createdAt) > new Date(w.claimAuthAt)),
    // 本作品是否设了认领暗号：只告诉前端「有没有这个入口」，暗号本身永不下发
    claimCodeOn: claimCodeOn(w),
    // 暗号认领的额外奖励：只在「还没归属 + 认领开放 + 真有额度」时下发，
    // 让作者在认领前就看到「填对暗号能多拿多少、为什么给」，暗号本身仍然永不下发。
    claimBonus: (claimCodeOn(w) && !w.userId && isClaimable(w)) ? claimBonusOf(w) : null,
    // 进度相关：预告卡 / 平台审核灰卡都靠这几个字段渲染
    stage: stageOf(w),
    progress: typeof w.progress === 'number' ? w.progress : null,
    eta: w.eta || '',
    progressLog: Array.isArray(w.progressLog) ? w.progressLog.slice(-3).reverse() : [],
    // 更新日志：作者编辑时写下的一句话说明，详情页按时间倒序列出（只下发最近 12 条）
    updateLog: Array.isArray(w.updateLog) ? w.updateLog.slice(0, 12) : [],
    watchCount: Array.isArray(w.watchers) ? w.watchers.length : 0,
    watched: !!(user && Array.isArray(w.watchers) && w.watchers.some(x => x.userId === user.id)),
    linkLocked: stageOf(w) === 'reviewing',
    // 定时发布：publishAt 有值且未到点＝还没公开；submittedAt 是真实提交时刻（审计 / 后台显示用）
    publishAt: w.publishAt || '',
    scheduledPending: isScheduledPending(w),
    submittedAt: w.submittedAt || w.createdAt,
    createdAt: w.createdAt,
    updatedAt: w.updatedAt || w.createdAt
  };
}
// 2026-12-14 英文面展示层：publicWork 下游太多（列表卡/相关作品/榜单/精选/首屏/SSR/JSON-LD），
// 逐个改漏一处就中英混排；这里在唯一出口按当前请求语言把展示字段换成英文字段。
// 中文请求（绝大多数）多一次 isEnNow() 判断，直接返回原对象；英文请求且 introEn 非空才复制覆盖。
function publicWork(w, user) {
  const p = publicWorkBase(w, user);
  if (isEnNow()) return enDisplayOf(p);
  // 2026-12-18：中文面连源码/接口都不漏海外地址与英文封面（站长口径「不展示海外字段」）。
  // 后台列表走独立的 admin 接口拿原始字段，不受这里影响。
  delete p.linkOverseas;
  delete p.imageEn;
  return p;
}

// 2026-12-23：列表/卡片/统计场景的字段瘦身出口（/api/works?brief=1）。
// 全站作品池（对比页 / 上新页 / 年度盘点）只需卡片与统计字段，不需要详情正文 Markdown、
// 英文全文、截图数组、二维码细节等重字段；单件约 3.9KB → 2.0KB，全量响应体积减半。
// 卡片 cardHtml、对比表 CMPG_ROWS、年度统计所需字段全部保留，排序与过滤口径不变。
const WORK_BRIEF_DROP = [
  'intro', 'introEn', 'summaryEn', 'positioning', 'problem', 'audience', 'diff', 'steps',
  'images', 'updateLog', 'progressLog', 'qrTargets', 'qrSrc', 'qrReal', 'qrDetailCode', 'featLine'
];
function workBrief(p) {
  for (const k of WORK_BRIEF_DROP) delete p[k];
  return p;
}

// ---------- 用户自建合集（2026-11-22） ----------
// 收藏是私人的「我存了什么」，合集是公开的「我觉得这些该一起看」。
// 只存作品 id，作品下架/删掉后展示时自然少一件，不用到处维护引用。
function collectionById(id) { return collections.find(c => c.id === String(id || '')); }
function collectionCanSee(c, user) {
  return !!c && (c.isPublic === true || !!(user && c.userId === user.id));
}
function collectionOut(c, user, withWorks = false) {
  const out = {
    id: c.id,
    title: String(c.title || '').slice(0, 60),
    desc: String(c.desc || '').slice(0, 300),
    author: displayNameOf(c.author || ''),
    authorRef: c.userId || String(c.author || ''),
    isPublic: c.isPublic === true,
    mine: !!(user && c.userId === user.id),
    createdAt: c.createdAt, updatedAt: c.updatedAt || c.createdAt
  };
  if (withWorks) {
    // 按加入顺序展示；看不到（下架/审核中/被自己屏蔽）的作品不露面
    const ids = Array.isArray(c.workIds) ? c.workIds : [];
    out.works = ids.map(id => works.find(w => w.id === id))
      .filter(w => w && isVisible(w) && !listExcluded(w.id) && (!isEnNow() || isEnWork(w)))
      .map(w => publicWork(w, user));
  } else {
    out.count = Array.isArray(c.workIds) ? c.workIds.filter(id => {
      const w = works.find(x => x.id === id);
      return w && isVisible(w) && !listExcluded(w.id) && (!isEnNow() || isEnWork(w));
    }).length : 0;
  }
  return out;
}
function collectionTitle(v) {
  const s = String(v || '').trim().replace(/\s+/g, ' ').slice(0, 60);
  return s;
}
function collectionDesc(v) { return String(v || '').trim().replace(/\s+/g, ' ').slice(0, 300); }

// 相关作品：关键词重合优先（词比重 > 分类比重——「简历」重合远比同挂一个「效率工具」像相关的），
// 2026-11-27 起再混入协同过滤共现分（看过同一批作品的人还看了什么，见下面 relatedCfCache）。
// 原来的「数量不够补同作者」兜底撤掉了：同作者件改由详情页独立的「作者的其他作品」模块出
// （sameAuthorWorksOf），两个模块各管各的，不然同一件作品会两头重复出现。
// SSR 详情页（/w/:id）和前端详情弹窗（/api/works/:id）共用这一份 —— 两处推荐必须是同一批，
// 否则搜索引擎看到的和用户看到的不一致，改算法时也只需要改这里。
// 只用 visibleWorks()（已过滤下架 / 未过审），不会把藏起来的作品漏给访客。
// 关键词里的泛词（免费 / 开源 / 极简这类到处都有的修饰词）不参与相关性打分，
// 否则「免费小火箭」会靠一个「免费」顶到简历作品前面。
const RELATED_KW_SKIP = ['免费', '开源', '效率', '极简', '离线', '无广告', '工具箱', 'ai', '人工智能'];
// 协同过滤分压在 3 分以内（对数归一）：共现 1 人 +1、3 人 +2、7 人及以上 +3。
// 行为是隐式信号，只能当平票加权用，不能盖过作者自己写的关键词（显式信号）。
function relatedCfBonus(c) { return c > 0 ? Math.min(3, Math.round(Math.log2(1 + c))) : 0; }
// 标题 + 标签语是作者最浓缩的自我描述。相关位不能只认「作者标的关键词」——
// 11-28 站长反馈：搜「钓鱼」出《空军基地 钓鱼佬的福音》和《收竿 钓友们自己的朋友圈》两件，
// 但前者关键词只标了「个人站」、分类也不同，两件互为相关作品一位都排不上。
// 搜索看 title/titleTag/prompt 多字段，相关位只认关键词，口径不一致才有这个落差。
// 这里补一路「跨标法命中」：对方的关键词出现在自己标题/标签语里也算相关信号，
// 权重低于关键词直接重合（kw*2 vs text 封顶 2），避免把一堆蹭词的作品顶上来。
const relatedTextOf = w => [w.titleName, w.title, w.titleTag].filter(Boolean).join(' ').toLowerCase();
function relatedWorksOf(w, user, limit = 6) {
  const cats = catsOf(w);
  const kws = keyWordsOf(w).map(k => String(k).toLowerCase()).filter(k => k.length >= 2 && !RELATED_KW_SKIP.includes(k));
  const wText = relatedTextOf(w);
  // 同作者件整体不进相关位（2026-11-27）：作者的其他作品已由独立模块（sameAuthorWorksOf）出，
  // 同作者件哪怕关键词/分类重合也不再来一遍，不然详情页两个模块会重复出同一件。
  // 作者匿名时这个值就是空串，等于不排除，老口径不受影响
  const author = w.anonymous === true ? '' : (w.author || '');
  // 协同过滤共现表：作品 id -> 看过它的人还看了哪些作品（带次数）。冷启动（站刚开 / 表没建好）为 null，
  // 这时自然回落到纯关键词/分类打分，不需要额外兼容逻辑
  const cf = relatedCfCache ? relatedCfCache.get(w.id) : null;
  const cands = [];
  visibleWorks().forEach(x => {
    if (x.id === w.id) return;
    if (author && x.author === author && x.anonymous !== true) return;
    // 站长在后台设了「随便逛逛不推荐」（expo.noRec，带到期时间）的件，
    // 相关位也一并不出 —— 不推荐就是全站推荐位里的隐形人，别从相关位绕回来
    if (expoNoRec(x.id)) return;
    const sharedCat = cats.length ? catsOf(x).filter(c => cats.includes(c)).length : 0;
    // 关键词对齐大小写再比（作者填的 AI 和自动生成的 ai 是同一个词）；
    // 关键词不存在或为空时 keyWordsOf 会现算，老数据也能命中
    const xkws = keyWordsOf(x).map(k => String(k).toLowerCase()).filter(k => k.length >= 2 && !RELATED_KW_SKIP.includes(k));
    const sharedKw = kws.length ? xkws.filter(k => kws.includes(k)).length : 0;
    // 跨标法命中：对方关键词出现在自己标题/标签语里，或自己关键词出现在对方标题/标签语里。
    // 关键词仍是「作者明确标注」的那一组（质量高），标题/标签语是补充信号，别把它当 keyword 直接比。
    const xText = relatedTextOf(x);
    const textHit = xkws.filter(k => wText.includes(k)).length + kws.filter(k => xText.includes(k)).length;
    // 共现候选：关键词分类都不沾边、但确实被同一批人看过的件，也要有资格进相关位——
    // 这正是协同过滤比内容匹配多捞出来的那部分（如「简历生成器」和「面试题库」毫无词面重合）
    const cfCnt = cf ? (cf.get(x.id) || 0) : 0;
    if (sharedCat > 0 || sharedKw > 0 || textHit > 0 || cfCnt > 0) {
      cands.push({ x, shared: sharedCat, kw: sharedKw, text: textHit, cf: cfCnt });
    }
  });
  // 文本命中封顶 2 分，压在关键词直接重合（每个 2 分）之下，排序不会让蹭词件翻上去
  const scoreOf = o => o.kw * 2 + Math.min(o.text, 2) + o.shared + relatedCfBonus(o.cf);
  cands.sort((a, b) => scoreOf(b) - scoreOf(a)
    || (new Date(b.x.createdAt) - new Date(a.x.createdAt)));
  // 2026-12-14 英文面：相关推荐也只出英文作品（先过滤再截断，别让英文列表缺位）
  return enList(cands.map(o => o.x))
    .slice(0, limit)
    .map(x => publicWork(x, user));
}
// 作者的其他作品（2026-11-27）：详情页独立模块、排在相关作品前面，帮创作者导流。
// 之前同作者件只是 relatedWorksOf 的兜底尾巴，要等关键词分类都匹配不上才露面，导流效果差。
// 匿名作品不出：前台连作者都不认，谈不上「他的其他作品」；站长设了「随便逛逛不推荐」的件同样排除。
// 两种匿名都不出（11-27 站长反馈）：anonymous=匿名发布（有归属但前台只显示「匿名」）、
// anon=匿名投稿（提交时没账号、作品无归属）——以前只判了 anonymous，匿名投稿的详情仍露出同署名作品。
function sameAuthorWorksOf(w, user, limit = 3) {
  if (isAnonWork(w)) return [];
  const author = w.author || '';
  if (!author) return [];
  const list = visibleWorks().filter(x =>
    x.id !== w.id && !isAnonWork(x) && x.author === author && !expoNoRec(x.id));
  // 2026-12-14 英文面：作者其他作品同样只出英文作品
  return byNewest(enList(list)).slice(0, limit).map(x => publicWork(x, user));
}
// 作品推进阶段（作者自己声明的进度，和站内审核是两条线）：
//   live      已上线：有可访问的入口，正常展示
//   reviewing 等平台上架审核：链接已经存在但现在打不开，展示成灰卡、不给人点
//   wip       还在做：连链接都还没有，展示成预告卡，收催更
// 用独立 stage 字段而不是塞进 status —— 老数据没有 stage 全按 live 走，零迁移；
// status 继续只管站内审核（approved / pending / rejected），两条线互不覆盖。
const STAGES = ['live', 'reviewing', 'wip'];
function stageOf(w) { return STAGES.includes(w.stage) ? w.stage : 'live'; }
// 定时发布（2026-12-07）：publishAt 是作者指定的「上架时刻」（ISO 字符串），到点前不算上线。
// 为了不改全站几十处按 createdAt 排序 / 圈窗口的代码（最新、日榜、期刊 7 天、上架天数都认它），
// 投稿落库时直接把 createdAt 写成 publishAt，另存 submittedAt 留真实提交时刻做审计。
// 于是「到点才可见」只需在 isVisible 这一处卡住，榜单 / 期刊 / SEO / 详情全部自动对齐。
// 普通作品没有 publishAt，行为与改动前完全一致（零迁移）。
function isScheduledPending(w) { return !!(w && w.publishAt && Date.parse(w.publishAt) > Date.now()); }
// 校验并规范化前台传来的 publishAt。
// datetime-local 给的是「年-月-日T时:分」本地时间串（无时区），按服务器本地时区解析成 ISO；
// 已经带时区的 ISO 也照收。返回 ISO 字符串 / ''（不定时）/ 错误哨兵。
const SCHED_MIN_LEAD = 5 * 60e3;          // 至少提前 5 分钟，给审核 / 巡检留余量
const SCHED_MAX_LEAD = 14 * 86400e3;      // 最多排到 14 天后（2026-12-07 站长从 30 天收紧）：跟前端日期盘保持一致
// 后台批量代录专用上限（2026-12-08 站长要按半年内容日历铺开 100+ 件作品）：
// 前台投稿 / 编辑 / 弹窗日期盘仍只认 14 天，不能因为运营排期把普通入口一起放开。
// 185 天覆盖 2026-12-09～2027-06-08 的半年窗口，留 3 天余量给时区与执行时延。
const SCHED_MAX_LEAD_ADMIN = 185 * 86400e3;
function normalizePublishAt(raw, stage, maxLead = SCHED_MAX_LEAD) {
  if (raw === undefined || raw === null || raw === '') return '';
  if (stage !== 'live') return 'stage';
  const s = String(raw).trim();
  if (!s) return '';
  // 无时区的 datetime-local 串按本地时间解析（new Date('2026-12-08T20:30') 即本地 20:30）
  const ms = Date.parse(/[zZ]|[+-]\d\d:\d\d$/.test(s) ? s : s);
  if (!Number.isFinite(ms)) return 'bad';
  if (ms < Date.now() + SCHED_MIN_LEAD) return 'too-soon';
  if (ms > Date.now() + maxLead) return 'too-far';
  return new Date(ms).toISOString();
}
// 主列表 / 榜单 / 精选 / SEO 只收真正上线的作品，预告与审核中不进信息流
// hidden = 作者自主下架：数据保留、作者本人可见，但不进任何公开列表（区别于管理员 rejected）
function isVisible(w) {
  if (isScheduledPending(w)) return false;   // 定时发布：还没到点，全站当它不存在
  // 2026-12-16 仅英文站展示（enOnly）：中文面（含无请求上下文的定时任务）当它不存在，
  // 英文面（/en 前缀或 x-zm-lang: en 头）照常可见。中文站列表/榜单/搜索/详情/sitemap 全走这里，一处收口。
  if (w.enOnly && !isEnNow()) return false;
  return !w.hidden && (w.status || 'approved') === 'approved' && stageOf(w) === 'live';
}

// 作品关键词（作者可增删的搜索标签）。字段的两种「空」含义不同，别搞混：
//   w.keywords 不存在（老数据、还没编辑过的）→ 按标题 / 简介 / 分类现算一份，搜索当场就能命中
//   w.keywords = []（作者自己删光了）        → 就当他不要关键词，别再自作聪明填回来
// 见 keywords.js 头注释：自动生成走本地规则，不调 AI。
function keyWordsOf(w) {
  // 没存过关键词的老作品现算一份：「一句话定位」和介绍一样是作者写的真内容，一起进词源
  const raw = Array.isArray(w.keywords) ? w.keywords
    : autoKeywords({ title: w.title, prompt: [w.prompt, w.positioning].filter(Boolean).join(' '), categories: catsOf(w), types: typesOf(w) });
  const out = [], seen = new Set();
  raw.forEach(k => {
    const name = String(k || '').trim();
    let key = tagNormKey(name);
    if (!key) return;
    // 后台改名可能串成 A→B→C；顺着映射走到底，环走不出去时停在当前名，别把页面卡死
    let finalName = name;
    const walked = new Set();
    while (tagMeta.renames[key] && !walked.has(key)) {
      walked.add(key);
      const nx = tagMeta.renames[key];
      finalName = String(nx.name || finalName).trim();
      const nk = tagNormKey(finalName);
      if (!nk || nk === key) break;
      key = nk;
    }
    if (!key || tagMeta.hidden[key] || tagMeta.hidden[tagNormKey(finalName)] || seen.has(key)) return;
    seen.add(key);
    out.push(finalName);
  });
  return out;
}

// 标签广场词源（2026-12-10）：作者关键词 + 三个结构化维度（形态 types / 分类 categories / 场景 scenes）。
// 为什么不直接塞进 keyWordsOf：那个函数还供详情页胶囊、搜索权重、相关作品用，维度词混进去会让每个作品
// 的胶囊多出「上班干活/职场办公」这类重复信息；广场单独用这个函数，只影响 /tags 聚合与点进标签取作品。
// 走 canonTag 归一后有白名单兜底（keywords.js 的 KW_DIMENSION），不会被待审闸拦下。
function tagAggregateWordsOf(w) {
  const out = keyWordsOf(w).slice();
  const seen = new Set(out.map(x => tagNormKey(x)));
  // 场景内部存的是英文 key（且多数靠 AI/规则实时兜底），必须走生效口径再映射中文名，
  // 不能读 w.sceneNames——那是公开接口现算的字段，data/works.json 里根本没有。与详情/筛选同一套口径。
  const ss = loadScenes();
  const sceneNames = effectiveSceneKeysOf(w, ss).map(k => (ss.find(s => s.key === k) || {}).name).filter(Boolean);
  const dims = []
    .concat(Array.isArray(w.types) ? w.types : (w.type ? [w.type] : []))
    .concat(catsOf(w))
    .concat(sceneNames);
  dims.forEach(x => {
    const k = tagNormKey(x);
    if (k && !seen.has(k)) { seen.add(k); out.push(String(x).trim()); }
  });
  return out;
}

// 后台改名/删除时同步显式存过的关键词；自动词不落盘，交给上面的 tagMeta 映射处理。
function rewriteStoredKeywords(fromKey, toName) {
  let changed = 0;
  works.forEach(w => {
    if (!Array.isArray(w.keywords) || !w.keywords.length) return;
    const out = [], seen = new Set();
    let hit = false;
    w.keywords.forEach(k => {
      let name = String(k || '').trim();
      if (tagNormKey(name) === fromKey) {
        hit = true;
        name = (toName === null || toName === undefined) ? '' : String(toName).trim();
      }
      const key = tagNormKey(name);
      if (!key || seen.has(key)) return;
      seen.add(key); out.push(name);
    });
    if (hit) { w.keywords = out; changed++; }
  });
  if (changed) saveWorks();
  return changed;
}

// 关注关系跟着标签 key 走：改名迁移，删除摘掉；顺带搬走退订偏好和合并通知的账。
function migrateTagFollows(fromKey, toKey) {
  if (toKey && toKey === fromKey) return 0;
  let affected = 0;
  if (toKey) {
    const kept = new Set(tagStore.edges.filter(e => e && e.tag === toKey).map(e => String(e.uid)));
    tagStore.edges = tagStore.edges.map(e => {
      if (!e || e.tag !== fromKey) return e;
      const uid = String(e.uid);
      if (kept.has(uid)) return null;   // 已经关注了新标签，别留两条重复边
      kept.add(uid); affected++;
      return Object.assign({}, e, { tag: toKey });
    }).filter(Boolean);
    Object.keys(tagStore.prefs).forEach(uid => {
      const p = tagStore.prefs[uid];
      if (!p || !p.tags || !p.tags[fromKey]) return;
      p.tags[toKey] = true;
      delete p.tags[fromKey];
    });
    Object.keys(tagStore.notices).forEach(k => {
      const prefix = fromKey + '|';
      if (k.indexOf(prefix) !== 0) return;
      const nk = toKey + '|' + k.slice(prefix.length);
      if (!tagStore.notices[nk]) tagStore.notices[nk] = tagStore.notices[k];
      delete tagStore.notices[k];
    });
  } else {
    const before = tagStore.edges.length;
    tagStore.edges = tagStore.edges.filter(e => e && e.tag !== fromKey);
    affected = before - tagStore.edges.length;
    Object.keys(tagStore.prefs).forEach(uid => {
      const p = tagStore.prefs[uid];
      if (p && p.tags) delete p.tags[fromKey];
    });
    Object.keys(tagStore.notices).forEach(k => { if (k.indexOf(fromKey + '|') === 0) delete tagStore.notices[k]; });
  }
  tagEdges = tagStore.edges;
  tagReindex();
  saveTagFollows();
  return affected;
}
// 已下架：管理员下架（rejected）或作者自主下架（hidden）。后台「已下架」视图按这个口径收
function isOffline(w) { return (w.status || 'approved') === 'rejected' || !!w.hidden; }
// 匿名：两种口径都算——匿名投稿（anon：提交时没账号，作品无归属）＋ 匿名发布（anonymous：有归属但前台只显示「匿名」）。
// 后台列表「只看匿名」按这个口径筛；前台展示不受影响。
function isAnonWork(w) { return !!(w.anon || w.anonymous); }
// 已过站内审核就算「可访问」，用来放开详情页（含预告、平台审核中的作品）
function isPublished(w) { return (w.status || 'approved') === 'approved'; }
// 即将上线：已过审但还没真正上线；stale 的预告不进公开列表
function isComing(w) { return isPublished(w) && stageOf(w) !== 'live' && !w.stale; }
// 精选有效期：featured 只表示「曾被设为精选」，是否仍在精选期看 featuredUntil；
// 老数据无 featuredUntil 时启动会统一补 3 天，这里兜底按「生效」处理
function isFeaturedActive(w) {
  if (!w || !w.featured) return false;
  if (!w.featuredUntil) return true;
  try { return new Date(w.featuredUntil).getTime() > Date.now(); } catch { return true; }
}

// 正式上线那一刻要做的事：补发预告阶段压着的奖励 + 给所有催更的人发站内消息
function promoteToLive(w) {
  if (!w) return 0;
  if (!w.uploadReward && w.userId) planUploadReward(w, users.find(u => u.id === w.userId));
  payUploadRewardInstant(w);     // 预告 / 审核中压着的即时款，真正上线这一刻补发
  if (w.openSource === true) grantOpenSourceBonus(w);
  const watchers = Array.isArray(w.watchers) ? w.watchers : [];
  let notified = 0;
  watchers.forEach(x => {
    if (!x || x.notified) return;
    addNotice(x.userId, {
      kind: 'system',
      title: '你等着的作品上线了',
      text: `「${w.title}」已经上线，可以直接体验了：/w/${w.id}`
    });
    x.notified = true;
    notified++;
  });
  w.watchers = [];
  w.lastNotifyCount = notified;
  return notified;
}

// 统一改阶段：写完成度 / 预计上线 / 进度日志，跨到 live 时触发上线副作用
function setWorkStage(w, next, opts = {}) {
  const prev = stageOf(w);
  if (opts.progress !== undefined) w.progress = clampProgress(opts.progress);
  if (opts.eta !== undefined) w.eta = normEta(opts.eta);
  w.stage = next;
  w.updatedAt = new Date().toISOString();
  delete w.stale;
  delete w.staleWarnedAt;
  const note = String(opts.note || '').trim().slice(0, 200);
  if (note) {
    if (!Array.isArray(w.progressLog)) w.progressLog = [];
    w.progressLog.push({ at: w.updatedAt, text: note, progress: typeof w.progress === 'number' ? w.progress : null });
    if (w.progressLog.length > 30) w.progressLog = w.progressLog.slice(-30);
  }
  if (prev !== 'live' && next === 'live') promoteToLive(w);
  return prev;
}


function statusLabelOf(w) {
  const status = w.status || 'approved';
  const stage = stageOf(w);
  if (status === 'rejected') return { text: '已下架', bg: '#FCEBEB', fg: '#A32D2D', tip: '作品被下架了。按原因改好内容重新提交，审核通过就会恢复展示。' };
  if (status === 'pending') return { text: '站内审核中', bg: '#FAEEDA', fg: '#854F0B', tip: '管理员正在人工审核，一般当天处理完；通过后会自动出现在首页。' };
  if (stage === 'wip') return {
    text: typeof w.progress === 'number' ? `开发中 · ${w.progress}%` : '开发中',
    bg: '#E6F1FB', fg: '#185FA5',
    tip: '还在做，先挂着预告收催更；上线后会给所有催更的人发站内消息。'
  };
  if (stage === 'reviewing') return { text: '等平台上架审核', bg: '#FAEEDA', fg: '#854F0B', tip: '在应用商店 / 小程序平台的审核中，通过后记得回来自助点「我上线了」。' };
  return { text: '已上线', bg: '#E1F5EE', fg: '#0F6E56', tip: '作品已上线，可以正常访问。' };
}
// SSR 用：带上展示名，页面显示昵称，作者页链接仍用账号
function withAuthorName(w) {
  const n = displayNameOf(w.author);
  return n === w.author ? w : { ...w, authorName: n };
}
const withAuthorNames = list => list.map(withAuthorName);
// 作者主页的作品来源：名字只用于展示，归属只认账号 id。
// 有同名账号时只列「真正归属这个账号」的作品——否则谁注册到这个账号名，谁就凭空接管别人的作品页；
// 还没有这个账号时（先有作品后有账号）才退回按署名列出。
function worksOfAuthorName(name) {
  const account = users.find(u => u.username === name);
  if (!account) return works.filter(w => w.author === name);
  return works.filter(w => w.userId === account.id);
}
// 认领开关：管理员显式设过就按设置走；没设过时「无归属作品」（匿名投稿 / 后台代传）默认可认领
// 注意顺序：显式关闭 > 一切默认。匿名作品默认开放，但站长点过「关闭认领」就该真的关掉
// （以前这对匿名作品无效，认领口令上线后等于给已关闭的作品留了个后门，11-12 修正）。
function isClaimable(w) {
  if (w.claimOpen === false) return false;
  if (w.claimOpen === true) return true;
  if (w.anonymous === true) return true;   // 匿名发布：默认开放认领，让真正的作者能认回去
  return !w.userId;
}

