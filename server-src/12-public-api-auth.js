// ================= 公共接口 =================

// ---- 注册 / 登录 ----
// 12-09 站长：账号名放开 emoji（具体约束见 nameEmojiError）；长度口径仍按字符数算。
const NAME_RE = /^[\w\u4e00-\u9fa5·\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u200D\uFE0F]{2,50}$/u;

// ---------- 人机验证（滑块拼图）：发码前必须先过 ----------
// 两个接口都不需要登录（注册页就得用），所以只按 IP 限速降温，真正的闸是 captcha 内部的失败锁定。
// 响应一律 no-store：题是一次性的，浏览器缓存住了会让用户拖一张过期的题。
app.get('/api/captcha/challenge', (req, res) => {
  if (!captcha) return res.status(503).json({ error: '验证服务不可用，请联系管理员', code: 'CAPTCHA_UNAVAILABLE' });
  const ip = clientIp(req);
  if (!rateLimit('cap:' + ip, 60, 3600e3)) {
    return res.status(429).json({ error: '请求过于频繁，请稍后再试' });
  }
  res.set('Cache-Control', 'no-store');
  res.json(captcha.issue(ip));
});

app.post('/api/captcha/verify', (req, res) => {
  if (!captcha) return res.status(503).json({ error: '验证服务不可用，请联系管理员', code: 'CAPTCHA_UNAVAILABLE' });
  const ip = clientIp(req);
  if (!rateLimit('capv:' + ip, 40, 3600e3)) {
    return res.status(429).json({ error: '请求过于频繁，请稍后再试' });
  }
  const b = req.body || {};
  const r = captcha.verify(ip, b.id, b.x, b.track);
  if (!r.ok) return res.status(400).json({ error: r.error, code: r.code });
  res.set('Cache-Control', 'no-store');
  res.json({ ok: true, ticket: r.ticket, ttl: r.ttl });
});

// ---------- 手机号核验：发码 / 绑定 ----------
// 发码按 IP + 手机号双维度限流，细则见 sms-auth.js 的 RULE（注册页已不用发码，核验都在登录态）
app.post('/api/sms/send', async (req, res) => {
  const ip = clientIp(req);
  if (!rateLimit('sms:' + ip, 30, 3600000)) {
    return res.status(429).json({ error: '请求过于频繁，请稍后再试' });
  }
  // 票一次性、绑 IP、90 秒有效（见 captcha.js）。这里消费掉，一张票只换一条短信——
  // 不消费的话，过一次滑块就能拿同一张票发无数条，前面所有频控都白设。
  if (captchaRequired()) {
    if (!captcha) {
      secLog('sms_send', req, secCtx(req, { ok: false, d: 'CAPTCHA_UNAVAILABLE' }));
      return res.status(503).json({ error: '验证服务暂不可用，请稍后再试', code: 'CAPTCHA_UNAVAILABLE' });
    }
    if (!captcha.consume(ip, req.body && req.body.ticket)) {
      secLog('sms_send', req, secCtx(req, { ok: false, d: 'NEED_CAPTCHA' }));
      return res.status(403).json({ error: '请先完成滑块验证', code: 'NEED_CAPTCHA' });
    }
  }
  const phone = String((req.body && req.body.phone) || '');
  const r = await sms.send(phone, ip);
  if (!r.ok) return res.status(400).json({ error: r.error, code: r.code, wait: r.wait });
  // outId 回给前端轮询投递结果（空号/停机等回执失败要提示用户换号）。伪通道没有 outId，前端据此跳过轮询。
  res.json({ ok: true, ttl: sms.status().validTime, outId: r.outId || '' });
});

// ---------- 短信投递回执：阿里云 HTTP 批量推送 ----------
// 阿里云在「号码认证控制台 → 短信认证参数配置 → 状态报告接收」开 HTTP 批量推送后，
// 把回执 POST 到本地址。回执里手机号是脱敏的，靠发码时透传的 OutId 关联（见 sms-auth.js 回执段）。
// 两个硬约束：
//   1) 阿里云要求 700ms 内响应，且响应体必须是 {"code":0} —— 这里只做内存 Map 写入，落盘是异步的；
//   2) 回执不保证幂等、可能重复推送，applyReports 内部按 report_time 去重（幂等覆盖）。
// 路径刻意不带 /api 前缀之外的鉴权：回执是阿里云服务器发起的，没法带本站登录态；
// 安全性靠「OutId 是随机 12 字节、且必须命中本站发码记录」兜底，伪造不了别人的投递状态。
app.post('/api/sms/report', (req, res) => {
  try {
    const body = Array.isArray(req.body) ? req.body : (req.body && Array.isArray(req.body.reports) ? req.body.reports : []);
    const n = sms.applyReports(body);
    secLog('sms_report', req, { got: body.length, matched: n });
    // 阿里云只校验 HTTP 200 + code 是数字，其他内容一律忽略；严格照文档回这个格式
    return res.json({ code: 0, msg: '成功' });
  } catch (e) {
    // 解析异常也要回 200 + code:0，否则阿里云会按 1/5/10 分钟重试三次，把坏请求反复打过来
    secLog('sms_report', req, { got: -1, err: String(e && e.message || e).slice(0, 200) });
    return res.json({ code: 0, msg: '成功' });
  }
});

// 前端轮询这条短信的投递结果：pending=还没回执 / delivered=送达 / failed=空号停机等 / unknown=无此 OutId。
// 不需要登录：OutId 本身就是一次发码的凭据，且是随机串，猜不到；带上登录反而会让未登录的核验页查不了。
app.get('/api/sms/delivery', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(sms.reportOf(String((req.query && req.query.out) || '')));
});

// 2026-12-22 起注册页也收手机号了（注册即实名，见 /api/register）；required 依旧表示通道是否强制核验，
// 前端据此决定注册表单要不要展开「手机号 + 验证码」两栏（打开后必须填）。
// 真正决定「这次发布要不要弹核验」的是 needPhone：2026-12-12 起所有发布/发消息动作都要求核验，
// 不再看发布次数（needPhoneOnPublish 留着只为兼容旧前端/小程序，值同 needPhone）。
app.get('/api/sms/status', async (req, res) => {
  const me = currentUser(req);
  const need = !!(me && phoneGateNeeded(me));
  // 海外投稿放宽（2026-12-17，见 ipGeoOf 上方注释）：非大陆出口 IP 的未核验账号可以直接投稿，
  // 前端据此把投稿那一路改弹「海外投稿确认」；needPhone 本身不动——私信 / 酒馆 / 想法仍要核验。
  const overseas = isOverseasGeo(await ipGeoOf(clientIp(req)));
  res.json({
    required: smsRequired(),
    needPhone: need,
    needPhoneOnPublish: need,
    worksNeedPhone: need && !overseas,
    overseas,
    publishActions: me ? publishActionCount(me) : 0,
    enabled: sms.mode() === 'live',
    // 前端据此决定发码前要不要弹滑块。必须跟服务端 403 的判断同源（都走 captchaRequired），
    // 否则会出现「前端不弹、后端拒收」的死循环：用户怎么点都发不出去，还不明白为什么。
    captcha: captchaRequired(),
    bound: !!(me && me.phoneHash),
    // 2026-12-29：换绑 / 设置页展示当前绑定号码用，只给脱敏号；passSet=false（OAuth/微信自动建号还没设密码）
    // 的账号不能直接换绑，要先在「账号与密码」里设密码（服务端换绑接口会验密码）
    masked: (me && me.phone) ? maskPhone(sms.decPhone(me.phone)) : '',
    passSet: !!(me && me.passSet !== false),
    // 预留态：通道还没开时前端据此显示「已预留，等核验开放」，并知道该发多少灯火
    kept: !!(me && me.phoneKeepHash),
    keepMasked: (me && me.phoneKeep) ? maskPhone(sms.decPhone(me.phoneKeep)) : '',
    bonus: phoneBonusPoints(),
  });
});

// 预留手机号（不验证、不发短信、不发灯火）。
// 通道开通前先把愿意配合的人收下来：开关一打开，这批人走一次真实验证就成了，
// 不用让全站人在同一天从零开始填。这里一分灯火都不发——奖励挂在核验通过那一刻（awardPhoneBonus），
// 所以这个接口被刷也刷不出东西，最多留下一堆待验证的号码。
app.post('/api/me/phone-keep', (req, res) => {
  const me = currentUser(req);
  if (!me) return res.status(401).json({ error: '请先登录' });
  if (me.phoneHash) return res.json({ ok: true, verified: true, bonus: 0 });
  if (!rateLimit('phonekeep:' + me.id, 20, 3600000)) {
    return res.status(429).json({ error: '操作过于频繁，请稍后再试' });
  }
  const norm = sms.normalizePhone(String((req.body && req.body.phone) || ''));
  if (!sms.phoneOk(norm)) return res.status(400).json({ error: '手机号格式不正确' });
  me.phoneKeep = sms.encPhone(norm);        // 与 phone 同一套加密，只是没经过验证
  me.phoneKeepHash = sms.hashPhone(norm);
  me.phoneKeepAt = new Date().toISOString();
  saveUsers();
  secLog('phone_keep', req, secCtx(req, { uid: me.id, u: me.username, ok: true, phone: maskPhone(norm) }));
  res.json({ ok: true, masked: maskPhone(norm), bonus: phoneBonusPoints() });
});

// 绑定手机：存量用户走这里（投稿 / 发帖 / 私信前的拦截弹窗调它）。
// 一次调用完成「校验验证码 + 落库」，所以前端不需要单独调 check——
// 单独先 check 会把一次性验证码消耗掉，紧接着的绑定必然失败。
app.post('/api/me/phone', async (req, res) => {
  const me = currentUser(req);
  if (!me) return res.status(401).json({ error: '请先登录' });
  if (!rateLimit('bindphone:' + me.id, 10, 3600000)) {
    return res.status(429).json({ error: '操作过于频繁，请稍后再试' });
  }
  const phone = String((req.body && req.body.phone) || '');
  const code = String((req.body && req.body.code) || '');
  const norm = sms.normalizePhone(phone);
  if (!sms.phoneOk(norm)) return res.status(400).json({ error: '手机号格式不正确' });
  const hash = sms.hashPhone(norm);
  // 老用户重复绑同一个号：直接当成功，别让他再收一次短信
  if (me.phoneHash === hash) return res.json({ ok: true, already: true, bonus: awardPhoneBonus(me) });
  // 2026-12-29：已绑定手机号的账号不能再用这个入口直接覆盖（原来只要新号码的验证码就能把号换走，
  // 会话被偷的人可以悄悄改绑）。换号一律走 /api/me/phone/change：还要验当前登录密码。
  if (me.phoneHash) {
    return res.status(400).json({ error: '已绑定手机号，请到「账号设置 → 更换手机号」里换绑（需要验证当前登录密码）', code: 'USE_CHANGE' });
  }
  const c = await sms.check(phone, code);
  if (!c.ok) {
    secLog('bind_phone', req, secCtx(req, { uid: me.id, u: me.username, ok: false, d: c.code, phone: maskPhone(norm) }));
    return res.status(400).json({ error: c.error, code: c.code });
  }
  // 与注册同理：查重放在码验过之后，否则这里就是一个免费的「号码是否已被占用」探测器
  const holder = users.find(u => u.phoneHash && u.phoneHash === hash && u.id !== me.id);
  if (holder) return res.status(400).json({ error: '这个手机号已绑定其他账号' });
  // 12-02：手机号现在也能登录，不能撞别人的账号名 / 登录名——
  // findUserLoose 会先按精确账号名命中，撞了则这个手机号永远登不进当前账号。
  // 只挡格式完全相同的（纯 11 位），不做模糊匹配，免得误伤正常用户。
  const nameHolder = users.find(u => u.id !== me.id && (u.username === norm || String(u.alias || '') === norm));
  if (nameHolder) return res.status(400).json({ error: '这个手机号已被用作其他账号的登录名，换一个吧' });
  me.phone = sms.encPhone(norm);   // 只存密文；users.json 是明文 JSON，不能裸存号码
  me.phoneHash = hash;             // 查重用的单向摘要
  me.phoneAt = new Date().toISOString();
  saveUsers();
  secLog('bind_phone', req, secCtx(req, { uid: me.id, u: me.username, ok: true, phone: maskPhone(norm) }));
  // 首次核验通过才发奖励（phoneBonusAt 防重，解绑重绑不再发）
  res.json({ ok: true, bonus: awardPhoneBonus(me) });
});

// 更换手机号（2026-12-29）：手机号换了的人把实名核验 / 登录手机号更新到新号码。
// 为什么要验当前登录密码：手机号既是登录凭证（手机号 + 密码）又是实名核验标识，
// 只凭「新号码的短信验证码」就能覆盖的话，会话被偷的人可以悄悄把号换走；而丢了旧手机号的人
// 收不到旧号验证码，所以走密码这条路（OAuth/微信自动建号还没设密码的，先去设密码再来）。
// 新号码仍要过短信验证码 + 查重（已被别的账号绑定 / 被当作别人的登录名都拦，查重放在验码之后防探测）。
// 换好后旧号码立即失效（phoneHash 被替换，按手机号登录 / 找回都只认新号），其他设备下线（同改密码口径）。
app.post('/api/me/phone/change', async (req, res) => {
  const me = requireUser(req, res);
  if (!me) return;
  if (!rateLimit('chgphone:' + me.id, 6, 3600e3)) {
    return res.status(429).json({ error: '操作太频繁了，请一小时后再试' });
  }
  if (!me.phoneHash) {
    return res.status(400).json({ error: '当前账号还没有绑定手机号，直接完成核验即可', code: 'NO_PHONE' });
  }
  if (me.passSet === false) {
    return res.status(400).json({ error: '请先在「账号与密码」里设置登录密码，再来换绑手机号', code: 'NEED_PASSWORD' });
  }
  const body = req.body || {};
  if (!checkPassword(me, String(body.password || ''))) {
    secLog('rebind_phone', req, secCtx(req, { uid: me.id, u: me.username, ok: false, d: 'BAD_PASSWORD' }));
    return res.status(400).json({ error: '当前登录密码不正确', code: 'BAD_PASSWORD' });
  }
  const phone = String(body.phone || '');
  const code = String(body.code || '');
  const norm = sms.normalizePhone(phone);
  if (!sms.phoneOk(norm)) return res.status(400).json({ error: '手机号格式不正确' });
  const hash = sms.hashPhone(norm);
  if (me.phoneHash === hash) {
    return res.status(400).json({ error: '新手机号和当前绑定的号码相同，不用更换', code: 'SAME_PHONE' });
  }
  const c = await sms.check(phone, code);
  if (!c.ok) {
    secLog('rebind_phone', req, secCtx(req, { uid: me.id, u: me.username, ok: false, d: c.code, phone: maskPhone(norm) }));
    return res.status(400).json({ error: c.error, code: c.code });
  }
  const holder = users.find(u => u.phoneHash && u.phoneHash === hash && u.id !== me.id);
  if (holder) return res.status(400).json({ error: '这个手机号已绑定其他账号' });
  const nameHolder = users.find(u => u.id !== me.id && (u.username === norm || String(u.alias || '') === norm));
  if (nameHolder) return res.status(400).json({ error: '这个手机号已被用作其他账号的登录名，换一个吧' });
  const oldMasked = me.phone ? maskPhone(sms.decPhone(me.phone)) : '';
  me.phone = sms.encPhone(norm);   // 只存密文；users.json 是明文 JSON，不能裸存号码
  me.phoneHash = hash;             // 查重用的单向摘要
  me.phoneAt = new Date().toISOString();
  // 预留态是「还没核验时先登记」用的，换绑成功它就没意义了，顺手清掉不留旧号码密文
  delete me.phoneKeep; delete me.phoneKeepHash; delete me.phoneKeepAt;
  saveUsers();
  secLog('rebind_phone', req, secCtx(req, { uid: me.id, u: me.username, ok: true, from: oldMasked, phone: maskPhone(norm) }));
  // 换了登录凭证：其他设备一律下线（当前会话保留，免得自己被登出），口径同改密码
  const sid = parseCookies(req).sid;
  let kicked = 0;
  for (const k of Object.keys(sessions)) {
    if (sessions[k].uid === me.id && k !== sid) { delete sessions[k]; kicked++; }
  }
  if (kicked) saveSessions();
  res.json({ ok: true, masked: maskPhone(norm), kicked });
});

// 「发布行为」计数口径（2026-11-28 定，12-12 后只用于展示，不再决定要不要核验）：
// 作品 / 酒馆帖 / 酒馆回应 / 想法 / 私信消息，各算一次发布行为；浏览、点赞、收藏不算。
// 身份只认 userId（author/username 会重名，见 /api/works 的归属口径）；
// 老数据缺 userId 时才回退到展示名，避免历史记录凭空消失。删掉的作品不再计数。
function publishActionCount(user) {
  if (!user) return 0;
  const uid = user.id, uname = user.username;
  const mine = x => !!x && ((uid && x.userId === uid) || (!x.userId && uname && x.author === uname));
  let n = works.filter(w => mine(w) && !w.deleted).length;
  for (const p of barPosts) {
    if (mine(p)) n++;
    for (const r of (Array.isArray(p.replies) ? p.replies : [])) if (mine(r)) n++;
  }
  n += ideas.filter(mine).length;
  for (const t of dmThreads) {
    for (const m of (Array.isArray(t.messages) ? t.messages : [])) {
      if (m && uid && m.from === uid) n++;
    }
  }
  return n;
}
// 账号没核验就拦：不再看「发过几次」，任何一次发布 / 发消息都要先验手机号。
// 2026-12-12 站长改口径：原先是「第一次发布放行、第二次起才核验」，现在取消宽限，
// 目的是尽量把号码收进来（通道已开通，1000 条套餐一年用不完也浪费）。
// 站长/管理员豁免（后台运营不能被自己的闸门挡住）。
function phoneGateNeeded(user) {
  // 逐案豁免：站长给特定账号打 phoneGateExempt 后，这个账号跳过发布闸门。
  // 与 phoneHash 的区别：不伪造实名核验、不进「已核验人数」统计、不发核验奖励。
  // 只影响这一个账号，全站强制核验开关照旧；要收回删掉用户上的标记即可。
  if (!user || user.phoneHash || user.phoneGateExempt || isAdminName(user.username)) return false;
  return smsRequired();
}

// 发布闸门（服务端硬校验）
// 前端那层拦截只是体验，这里防的是「绕过前端直接调接口」——网安做渗透测试最容易打这一点：
// 一个没核验的账号用 curl 直接 POST /api/works，照样能把内容发出去，前端拦得再漂亮也没用。
// 覆盖范围（2026-12-12 起）：发作品 / 私信 / 酒馆帖 / 酒馆回应 / 想法，全部先验手机号。
// 与短信通道共用 smsRequired() 这一个开关：通道没启用时一律放行，
// 否则「开关还关着、闸门已经落下」会把全站发布锁死（匿名投稿也会一起被挡），等于自伤。
// userOverride：调用方已解析好的当前用户（AI 发布密钥投稿走这里——密钥不进 currentUser，
// 只有 /api/works 这一个接口认密钥，见 userByPublishKey）
// opts.overseasOk：调用方（只有 POST /api/works）已核实本次请求来自海外出口，允许未核验账号投稿
// （2026-12-17 放宽）；私信 / 酒馆 / 想法不传这个参数，照旧拦。
function publishGate(req, res, userOverride, opts) {
  if (!smsRequired()) return true;
  const user = userOverride || currentUser(req);
  if (!user) {
    res.status(403).json({ error: '发布内容前需完成手机号核验，请先登录', needPhone: true, needLogin: true });
    return false;
  }
  if (!phoneGateNeeded(user)) return true;   // 已核验 / 管理员：直接放行
  if (opts && opts.overseasOk) {
    // 留痕：谁靠海外放宽过的闸，便于后台排查；不计「已核验」，也不发核验奖励
    secLog('gate_overseas_pass', req, secCtx(req, { uid: user.id, u: user.username, ok: true, d: req.path }));
    return true;
  }
  secLog('publish_block', req, secCtx(req, { uid: user.id, u: user.username, ok: false, d: req.path }));
  res.status(403).json({
    error: '按《网络安全法》要求，发布作品、发私信、发帖前需核验一次真实身份。手机号加密保存，核验一次永久有效',
    needPhone: true
  });
  return false;
}

app.post('/api/register', async (req, res) => {
  if (!rateLimit('reg:' + clientIp(req), 10, 3600000)) {
    return res.status(429).json({ error: '注册过于频繁，请稍后再试' });
  }
  const { username, password, nickname } = req.body || {};
  const name = String(username || '').trim();
  // 12-03 站长要求：手机号 / 邮箱可以直接当账号名。这类名字跳过 NAME_RE 与 nameImpersonation
  // （邮箱含 .com 会被冒名规则当成网址拦掉），但仍过敏感词，且下面做双向撞号查重。
  const contact = contactAccountKind(name);
  if (!contact) {
    if (!NAME_RE.test(name)) return res.status(400).json({ error: '用户名需 2-50 位，可为中文、字母、数字、下划线、emoji（最多 3 个、不能全是 emoji），也可直接用手机号或邮箱' });
    const shapeErr = nameShapeError(name);
    if (shapeErr) return res.status(400).json({ error: shapeErr });
    const impErr = nameImpersonation(name);
    if (impErr) return res.status(400).json({ error: impErr });
  }
  if (hitSensitive(name)) return res.status(400).json({ error: '用户名包含敏感词，换一个吧' });
  if (!password || String(password).length < 6) return res.status(400).json({ error: '密码至少 6 位' });
  // 查重不区分大小写：@Zhang 和 @zhang 在页面上分不清，也不能让抢注者用大小写仿冒
  if (users.find(u => u.username.toLowerCase() === name.toLowerCase())) {
    return res.status(400).json({ error: '用户名已被占用（不区分大小写）' });
  }
  // 12-03 放开纯数字/邮箱当账号名后必须补这一侧：号若已被别人绑定，
  // 再拿它当账号名注册，findUserLoose 会按账号名精确命中新号，真号主反而登不进自己的号。
  // 与 /api/me/phone、/api/me/email 绑定时拦「撞别人账号名」是同一条互斥规则的两个方向。
  if (contact) {
    const holder = users.find(u => contact.kind === 'phone'
      ? (u.phoneHash && u.phoneHash === contact.hash)
      : (u.emailHash && u.emailHash === contact.hash));
    if (holder) return res.status(400).json({ error: contact.kind === 'phone' ? '这个手机号已被绑定其他账号，不能直接当账号名' : '这个邮箱已被绑定其他账号，不能直接当账号名' });
  }
  // 账号名与个性地址互斥（见 slugParse）：注册晚一步就把别人的 /u/lin 抢成自己的作者页入口，不行
  if (users.some(u => slugOf(u) === name.toLowerCase())) {
    return res.status(400).json({ error: '这个用户名刚被别人用作个性地址，换一个吧' });
  }
  // 与别人的账号 id 也不互斥（同 slugParse 那条）：/u/ 解析 id 优先，撞了作者页会被 id 主人带走
  if (users.some(u => String(u.id || '').toLowerCase() === name.toLowerCase())) {
    return res.status(400).json({ error: '这个用户名和站内的账号 ID 撞了，换一个吧' });
  }
  // 昵称选填：作品上展示的名字，账号名只用于登录（不设置就先用账号名兜底）
  // 昵称允许重名（用户自己想叫什么叫什么）；但如果是**系统预填的随机名**（前端带 nickAuto），
  // 提交时发现撞了别人的昵称，就静默换一个没被占用的，别让用户为系统摇出来的名字买单。
  let nick = nickParse(nickname, null);
  if (nick.error) return res.status(400).json({ error: nick.error, code: nick.code });
  let nickAdjusted = false;
  if (nick.nick && req.body && req.body.nickAuto && nickTaken(nick.nick, null)) {
    nick = { nick: randomFreeNick() };
    nickAdjusted = true;
  }
  // AI 初审：手填昵称也过一遍智谱（系统随机名是站内词库摇的，不查）
  if (nick.nick && !nickAdjusted) {
    const ai = await aiReviewGate('用户昵称：' + nick.nick);
    if (ai.pass === false) {
      return res.status(400).json({ error: '这个昵称疑似违规' + (ai.reason ? '：' + ai.reason : '') + '，换一个吧' });
    }
  }

  // 2026-12-22 公安备案整改：注册即手机实名（浦东网安要求「交互式功能使用前须实名注册登录，
  // 至少手机验证码实名」）。先验码再查重，免得接口变成「号码是否注册过」探测器；
  // 与 publishGate 共用 smsRequired() 开关：通道未开时保持原流程，避免本地/未开通道把注册锁死。
  let verifiedPhone = null, verifiedHash = '';
  if (smsRequired()) {
    const phone = sms.normalizePhone(String((req.body && req.body.phone) || ''));
    if (!sms.phoneOk(phone)) return res.status(400).json({ error: '请填写正确的 11 位手机号' });
    const code = String((req.body && req.body.code) || '').trim();
    const v = await sms.check(phone, code);
    if (!v.ok) {
      secLog('register_phone', req, secCtx(req, { ok: false, d: v.code, phone: maskPhone(phone) }));
      return res.status(400).json({ error: v.error, code: v.code });
    }
    verifiedPhone = phone;
    verifiedHash = sms.hashPhone(phone);
    if (users.find(u => u.phoneHash && u.phoneHash === verifiedHash)) {
      return res.status(400).json({ error: '这个手机号已经注册过账号了，请直接登录', already: true });
    }
    // 允许手机号直接当账号名，但必须与实名号码一致，否则日后真号主会被 findUserLoose 带去这个号
    if (contact && contact.kind === 'phone' && contact.hash !== verifiedHash) {
      return res.status(400).json({ error: '用手机号当账号名时，请和实名验证的手机号保持一致' });
    }
  }

  const user = makeUser(name, String(password));
  if (nick.nick) user.nickname = nick.nick;   // 注：不写 nicknameChangedAt，注册后的第一次改名不受 7 天限制
  // 2026-12-29 站长定：昵称不在注册表单填，注册成功后前端弹窗补全。
  // 打 nickAutoAt 标记，避免 /api/me 的 ensureLegacyNick 抢先自动起名并推「给你起了个展示名」通知；
  // 用户跳过补全就继续用账号名展示，之后仍可在账号设置里随时改名（未写 nicknameChangedAt，不受 7 天冷却）。
  else user.nickAutoAt = new Date().toISOString();
  user.regIp = ipKeyOf(req);
  user.regIpRaw = ipRawOf(req);
  if (verifiedPhone) {
    user.phone = sms.encPhone(verifiedPhone);  // 只存密文；users.json 是明文 JSON，不能裸存号码
    user.phoneHash = verifiedHash;
    user.phoneAt = new Date().toISOString();
    user.regFrom = 'register-phone';
  }
  users.push(user);
  saveUsers();
  const regBonus = verifiedPhone ? awardPhoneBonus(user) : 0;
  secLog('register', req, secCtx(req, { uid: user.id, u: user.username, ok: true, phone: verifiedPhone ? maskPhone(verifiedPhone) : '' }));
  // 新用户上线第一件事：把「造梦编年史」当系统消息推给他（可屏蔽提示，不会拒收）
  try { pushChronicleWelcome(user); } catch (e) { /* 消息失败不影响注册 */ }
  // 邀请奖励：带上 ref 或者该 IP 7 天内有分享落地记录才计入（同 IP 有严格上限，见 creditShareRegister）
  const invite = creditShareRegister(req, user, (req.body && req.body.ref) || '');
  setSession(res, user, isRemember(req.body), 'pass');
  res.status(201).json({
    username: user.username,
    nickname: user.nickname || '',
    nickAdjusted,                               // true = 预填名撞了，服务端换了一个（前端提示一句）
    displayName: displayNameOf(user.username),
    noticePrefs: noticePrefsOut(user),                 // 新号默认全开，前端据此渲染「消息提示」设置
    invited: !!invite.credited,
    invitePoints: invite.credited ? (invite.points || 0) : 0,
    phoneVerified: !!verifiedPhone,             // 2026-12-22 注册即手机实名：注册完成即已核验
    bonus: regBonus
  });
});

// ================= 验证码注册（2026-12-03 站长定的并列入口） =================
// 与原「用户名 + 密码」注册并列，不替换、不强制：想用手机/邮箱验证的人走这条，
// 验码通过时把密码一并设好（注册后只能用「手机号/邮箱 + 密码」登录，不做验证码登录）。
// 为什么不在注册时收手机号就发灯火：核验奖励仍挂在 /api/me/phone 首次通过那一刻，
// 这里只是「拿验证码证明号是自己的 + 顺便建号」，避免两条路重复发奖。
//
// 账号名为什么不是手机号/邮箱本身：站内 NAME_RE 不含 @、nameShapeError 拒绝纯数字，
// 手机号/邮箱直接当 username 会破坏作者页与登录名体系。改用系统生成的 p_/e_ 前缀名，
// 用户感知到的「账号」就是自己填的手机号/邮箱——findUserLoose 已支持按摘要认人，
// 登录后作品归属全挂 user.id，换名字不影响历史数据（同 OAuth 自动建号口径）。

// 入口可见性：本地开发两种通道都未配置时是 off，仍然能发（控制台打码），所以不能只看 enabled。
// misconfigured = 后台开了开关但密钥不全，这时发码必失败，入口要藏起来别让用户白填。
app.get('/api/register/code/status', (req, res) => {
  const sm = sms.status(), em = emailAuth.status();
  // 2026-12-22 注册即手机实名：强制手机核验期间不再开放邮箱注册入口（与 /api/register 同口径）
  const reqd = smsRequired();
  res.json({
    phone: sm.mode !== 'misconfigured',
    email: !reqd && em.mode !== 'misconfigured',
    phoneRequired: reqd,
    captcha: captchaRequired(),
    phoneTtl: sm.validTime,
    emailTtl: em.validTime,
  });
});

// 发码：手机号走滑块（与 /api/sms/send 同闸），邮箱沿用 /api/email/send 的频控。
// scene='register' 让邮件标题写「注册账号验证码」，别让人以为在绑邮箱。
app.post('/api/register/code/send', async (req, res) => {
  const b = req.body || {};
  const ch = b.channel === 'email' ? 'email' : 'phone';
  // 2026-12-22 注册即手机实名：强制期间邮箱注册通道关闭（前端已藏，接口再拦一道）
  if (ch === 'email' && smsRequired()) return res.status(400).json({ error: '当前请使用手机号验证码注册' });
  const key = 'regsend:' + clientIp(req);
  if (!rateLimit(key, 20, 3600000)) return res.status(429).json({ error: '验证码发送过于频繁，请稍后再试' });
  if (ch === 'phone' && captchaRequired()) {
    if (!captcha) return res.status(503).json({ error: '验证服务暂不可用，请稍后再试', code: 'CAPTCHA_UNAVAILABLE' });
    if (!captcha.consume(clientIp(req), b.ticket)) {
      return res.status(403).json({ error: '请先完成滑块验证', code: 'NEED_CAPTCHA' });
    }
  }
  const r = ch === 'email'
    ? await emailAuth.send(b.email, clientIp(req), 'register')
    : await sms.send(b.phone, clientIp(req));
  secLog('regcode_send', req, secCtx(req, {
    ok: !!r.ok, ch,
    // 只留脱敏值：安全日志是给运维/网安翻的，不该变成一份完整的号码簿
    acct: ch === 'email' ? emailAuth.maskEmail(emailAuth.normalizeEmail(b.email)) : maskPhone(sms.normalizePhone(b.phone)),
    d: r.ok ? '' : (r.code || r.reason || ''),
  }));
  if (!r.ok) return res.status(400).json({ error: r.error, code: r.code, wait: r.wait });
  res.json({ ok: true, ttl: r.ttl || (ch === 'email' ? emailAuth.status().validTime : sms.status().validTime), outId: r.outId || '', mode: r.mode || '' });
});

// 验码 + 建号 + 设密码，一次调用完成。验码放在查重之前——
// 否则这个接口就成了免费的「某手机号/邮箱注册过没」探测器。
app.post('/api/register/code', async (req, res) => {
  const b = req.body || {};
  const ch = b.channel === 'email' ? 'email' : 'phone';
  // 2026-12-22 注册即手机实名：强制期间不接受邮箱注册
  if (ch === 'email' && smsRequired()) return res.status(400).json({ error: '当前请使用手机号验证码注册' });
  const code = String(b.code || '');
  const pw = String(b.password || '');
  const ip = clientIp(req);
  if (!rateLimit('regcode:' + ip, 15, 3600000)) return res.status(429).json({ error: '尝试过于频繁，请稍后再试' });
  if (pw.length < 6 || pw.length > 64) return res.status(400).json({ error: '密码需 6-64 位' });

  const contact = ch === 'email' ? emailAuth.normalizeEmail(b.email) : sms.normalizePhone(b.phone);
  const okFmt = ch === 'email' ? emailAuth.emailOk(contact) : sms.phoneOk(contact);
  if (!okFmt) return res.status(400).json({ error: ch === 'email' ? '邮箱格式不正确' : '手机号格式不正确' });

  const v = ch === 'email' ? emailAuth.check(contact, code) : await sms.check(contact, code);
  if (!v.ok) {
    secLog('regcode_register', req, secCtx(req, { ok: false, ch, d: v.code }));
    return res.status(400).json({ error: v.error, code: v.code });
  }

  const hash = ch === 'email' ? emailAuth.hashEmail(contact) : sms.hashPhone(contact);
  const holder = users.find(u => (ch === 'email' ? u.emailHash === hash : u.phoneHash === hash));
  if (holder) {
    // 已经注册过：别在这儿偷偷登录（站长明确不做验证码登录），引导走密码登录
    return res.status(400).json({ error: ch === 'email' ? '这个邮箱已经注册过了，请用邮箱 + 密码登录' : '这个手机号已经注册过了，请用手机号 + 密码登录', already: true });
  }
  // 12-03：手机号/邮箱已被人直接当账号名注册时，同样不能再拿它验证码建号，
  // 否则两个号都能被这串凭证命中，findUserLoose 精确匹配账号名会把登录带去旧号。
  const nameHolder = users.find(u => u.username.toLowerCase() === contact.toLowerCase()
    || String(u.alias || '').toLowerCase() === contact.toLowerCase());
  if (nameHolder) {
    return res.status(400).json({ error: ch === 'email' ? '这个邮箱已经是账号名，请用邮箱 + 密码登录' : '这个手机号已经是账号名，请用手机号 + 密码登录', already: true });
  }

  // 昵称：与原注册同口径（系统预填的撞了就静默换一个，手填的过 AI 初审）
  let nick = nickParse(b.nickname, null);
  if (nick.error) return res.status(400).json({ error: nick.error, code: nick.code });
  let nickAdjusted = false;
  if (nick.nick && b.nickAuto && nickTaken(nick.nick, null)) {
    nick = { nick: randomFreeNick() };
    nickAdjusted = true;
  }
  if (nick.nick && !nickAdjusted) {
    const ai = await aiReviewGate('用户昵称：' + nick.nick);
    if (ai.pass === false) return res.status(400).json({ error: '这个昵称疑似违规' + (ai.reason ? '：' + ai.reason : '') + '，换一个吧' });
  }

  const uname = oauthUsernameFor('', ch === 'email' ? 'e_' : 'p_', crypto.randomBytes(8).toString('hex'));
  const user = makeUser(uname, pw);
  if (nick.nick) user.nickname = nick.nick;
  // 验证码注册时密码已设好，不是 OAuth 那种临时号
  user.passSet = true;
  user.regIp = ipKeyOf(req);
  user.regIpRaw = ipRawOf(req);
  user.regFrom = 'regcode-' + ch;   // 历史口径：旧验证码注册通道（前端入口已撤，后台统计页已下线 12-23）
  if (ch === 'email') {
    user.email = emailAuth.encEmail(contact);
    user.emailHash = hash;
    user.emailAt = new Date().toISOString();
  } else {
    user.phone = sms.encPhone(contact);
    user.phoneHash = hash;
    user.phoneAt = new Date().toISOString();
  }
  users.push(user);
  saveUsers();
  // 2026-12-22 注册即手机实名：本地验证过号码即算首次核验，奖励口径与 /api/me/phone 收口到同一函数
  const regCodeBonus = ch === 'phone' ? awardPhoneBonus(user) : 0;
  secLog('register', req, secCtx(req, { uid: user.id, u: user.username, ok: true, d: 'regcode-' + ch }));
  secLog('regcode_register', req, secCtx(req, { uid: user.id, u: user.username, ok: true, ch }));
  try { pushChronicleWelcome(user); } catch (e) { /* 消息失败不影响注册 */ }
  const invite = creditShareRegister(req, user, b.ref || '');
  setSession(res, user, isRemember(b), 'regcode');
  res.status(201).json({
    username: user.username, nickname: user.nickname || '', nickAdjusted,
    displayName: displayNameOf(user.username),
    noticePrefs: noticePrefsOut(user),
    ...avatarViewOf(user),
    invited: !!invite.credited,
    invitePoints: invite.credited ? (invite.points || 0) : 0,
    // 与 /api/login 同字段，前端 afterAuth 直接建登录态
    passSet: true, alias: '', aliasNextAt: 0, tempAcct: false, wechat: false,
    regChannel: ch,   // 前端 toast 里说明「用手机号/邮箱 + 密码登录」
    regContact: ch === 'email' ? emailAuth.maskEmail(contact) : maskPhone(contact),
    phoneVerified: ch === 'phone',
    bonus: regCodeBonus
  });
});

app.post('/api/login', (req, res) => {
  if (!rateLimit('login:' + clientIp(req), 20, 3600000)) {
    return res.status(429).json({ error: '尝试过于频繁，请稍后再试' });
  }
  const { username, password } = req.body || {};
  // 大小写不敏感地认人（历史重名数据只认精确匹配，见 findUserLoose）；
  // 12-02 起邮箱 / 手机号 + 密码也能登（同一个函数按 HMAC 摘要找人）
  const user = findUserLoose(username);
  // 用户名不存在：告诉前端「可一键转注册」（前端会展示确认提示，不会静默创建）。
  // 邮箱 / 手机号不存在则统一回 401「账号或密码错误」：既不泄露注册状态，
  // 也避免前端拿邮箱去一键注册（见 isContactCredential）。
  if (!user) {
    secLog('login', req, secCtx(req, { u: String(username || '').slice(0, 64), ok: false, d: 'nouser' }));
    if (isContactCredential(username)) {
      return res.status(401).json({ error: '账号或密码错误' });
    }
    return res.status(404).json({ error: '该用户名还没有注册', notFound: true });
  }
  // OAuth 建的号还没设过密码：别让用户以为自己记错了密码
  const via = (user.github && user.github.id) ? 'GitHub' : ((user.google && user.google.sub) ? 'Google' : '');
  if (user.passSet === false && via) {
    return res.status(400).json({ error: `这个账号是用 ${via} 登录的，请点下方「${via} 登录」；登录后可以再设一个密码`, oauthOnly: true });
  }
  if (!checkPassword(user, String(password || ''))) {
    secLog('login', req, secCtx(req, { uid: user.id, u: user.username, ok: false, d: 'badpass' }));
    // 12-02：现在账号名 / 登录名 / 邮箱 / 手机号都能登，文案不再说「用户名」
    return res.status(401).json({ error: '账号或密码错误' });
  }
  setSession(res, user, isRemember(req.body), 'pass');
  secLog('login', req, secCtx(req, { uid: user.id, u: user.username, ok: true, d: 'pass' }));
  touchActive(req, user);   // 登录即一次有效活跃，立刻记下
  ensureLegacyNick(user);   // 老用户没昵称的，登录时顺手补一个随机昵称
  res.json({
    username: user.username, nickname: user.nickname || '', displayName: displayNameOf(user.username),
    // 2026-12-02：前端 afterAuth 拿这个响应直接建登录态（不是每条路径都会再拉 /api/me），
    // 不带头像就只能画名字首字——站长登录后截图反馈「进来不会拉头像」。和 /api/me 同源，别再漏。
    ...avatarViewOf(user),
    noticePrefs: noticePrefsOut(user),                 // 登录响应就带上，省得前端再拉一次 /api/me
    // 登录态是前端拿这个响应直接建的（不走 /api/me）：passSet / 别名必须一起带上，
    // 否则「账号与密码」弹窗会把还没设过密码的 OAuth 临时号误判成已设密码，
    // 让用户填一个根本不存在的「当前密码」（2026-11-06 线上真实踩到）
    passSet: user.passSet !== false,
    alias: user.alias || '',
    aliasNextAt: aliasNextAt(user),
    // 自动建的临时号：前端据此决定「账号与密码」弹窗里给不给登录名栏
    // （网页版正常注册的账号账号名已定，不再给设置入口，与小程序同一口径）
    tempAcct: user.passSet === false || !!user.tempAcct,
    wechat: !!user.wechat
  });
});

app.post('/api/logout', (req, res) => {
  const who = currentUser(req);   // 先取人：clearSession 之后就只有一张空 cookie 了
  if (who) secLog('logout', req, secCtx(req, { uid: who.id, u: who.username, ok: true }));
  clearSession(req, res);
  res.json({ ok: true });
});

// ---- GitHub 登录 / 绑定 ----
// start?mode=login   → 未登录也能走，登录后回到 next（默认首页）
// start?mode=bind    → 必须是已登录账号，把 GitHub 挂到当前账号上
// ---------- 绑定 GitHub 一次性奖励（2026-11-16） ----------
// 与「绑定微信」同一套做法，只是额度轻一档（微信 300 / GitHub 200）：
// 微信那条还买了小程序免密登录；GitHub 换来的是「仓库归属验证」——发星标奖励时
// 单次上限放宽、不用站长抽查，值这个价，但没重到跟微信并列。
// 只对「已登录的老账号主动点绑定」发。GitHub 一键建号（mode=login 第一次进来）不算绑定，不发。
// 防刷两条：① 账号维度 rec.ghBindBonusAt；② GitHub 用户维度 shareData.ghBindIds[gh id]。
// 领取记录放 share.json 而不是 user 上：解绑（delete user.github）不会把记录带走，
// 所以「解绑再绑」领不到第二次；同一个 GitHub 号绑到另一个站内账号也领不到。
const GH_BIND_BONUS_POINTS = 200;
function ghBindIdKey(id) {
  return 'gh:' + String(id == null ? '' : id).replace(/[^0-9A-Za-z_-]/g, '').slice(0, 32);
}
function awardGhBindBonus(user, gh, opts) {
  const rec = shareRecOf(user.id);   // opts.setup = 这次是「完善账号」发的，不是「绑定」
  if (!shareData.ghBindIds || typeof shareData.ghBindIds !== 'object') shareData.ghBindIds = {};
  const gkey = ghBindIdKey(gh && gh.id);
  if (rec.ghBindBonusAt || shareData.ghBindIds[gkey]) {
    return { reward: 0, already: true, points: rec.points || 0 };
  }
  const at = new Date().toISOString();
  rec.ghBindBonusAt = at;
  shareData.ghBindIds[gkey] = { uid: user.id, at };
  const points = addPoints(user.id, GH_BIND_BONUS_POINTS, 'ghbind');
  const setup = !!(opts && opts.setup);   // 两条路（绑定 / 完善账号）共用同一笔额度与同一条领取记录
  addNotice(user.id, {
    key: 'ghbind-bonus:' + user.id,           // 同一个账号只发一条，重启/重放不会刷通知
    kind: 'points',
    title: (setup ? '完善账号奖励 +' : '绑定 GitHub 奖励 +') + GH_BIND_BONUS_POINTS + ' 盏灯火',
    text: setup
      ? `你把「${displayNameOf(user.username)}」的账号设置好了，一次性送 ${GH_BIND_BONUS_POINTS} 盏灯火，当前余额 ${points} 盏。以后换设备可以用「登录名 + 密码」登录，不用每次都走第三方登录。`
      : `GitHub @${(gh && gh.login) || ''} 已绑到「${displayNameOf(user.username)}」，一次性送 ${GH_BIND_BONUS_POINTS} 盏灯火，当前余额 ${points} 盏。以后能用 GitHub 一键登录；作品填了 GitHub 仓库的，星标奖励也能自动同步。`,
    points,
    delta: GH_BIND_BONUS_POINTS
  });
  saveShareNow();                             // 200 盏是当场到账的钱，和 GitHub id 记录一起同步落盘，别等 2 秒 debounce
  return { reward: GH_BIND_BONUS_POINTS, points };
}
// /api/me 下发给前端：分三态，弹窗与任务页按它选文案——
//   bindable = 还没绑，绑完给钱；setup = 自动建号的临时号，把账号设置好也给钱（同一笔）；
//   claimed  = 这个账号已经领过（解绑再绑不会重发）。
function ghBindBonusState(user) {
  const rec = shareData.users[user.id] || {};
  const claimed = !!rec.ghBindBonusAt;
  const bound = !!(user.github && user.github.id);
  // 完善账号这一路只对「GitHub / Google 自动建的临时号」开放：普通注册的号本来就是自己设的账号，不该再发一次
  const setup = !claimed && (bound || !!(user.google && user.google.sub)) && acctSetupPending(user);
  return {
    points: GH_BIND_BONUS_POINTS,
    claimed: claimed,
    bindable: !bound && !claimed,
    setup: setup,
    available: !claimed && (!bound || setup)
  };
}

app.get('/api/auth/github/start', (req, res) => {
  if (!GH_ENABLED) return ghErrorRedirect(res, 'github_disabled');
  if (!rateLimit('ghstart:' + clientIp(req), 30, 600e3)) return ghErrorRedirect(res, 'too_frequent');
  const mode = req.query.mode === 'bind' ? 'bind' : 'login';
  const user = currentUser(req);
  if (mode === 'bind') {
    if (!user) return ghErrorRedirect(res, 'bind_need_login');
    if (user.github && user.github.id) return ghErrorRedirect(res, 'github_already_bound');
  }
  ghPruneStates();
  const state = crypto.randomBytes(20).toString('hex');
  GH_STATES.set(state, {
    mode,
    uid: mode === 'bind' ? user.id : '',
    next: safeNextPath(req.query.next),
    ref: String(req.query.ref || '').slice(0, 120),
    exp: Date.now() + GH_STATE_TTL
  });
  const url = new URL(GH_CONF.oauthBase + '/login/oauth/authorize');
  url.searchParams.set('client_id', GH_CONF.clientId);
  url.searchParams.set('redirect_uri', ghCallbackUrl(req));
  url.searchParams.set('scope', GH_SCOPE);
  url.searchParams.set('state', state);
  res.redirect(url.toString());
});

app.get('/api/auth/github/callback', async (req, res) => {
  if (!GH_ENABLED) return ghErrorRedirect(res, 'github_disabled');
  const { code, state, error } = req.query;
  const rec = state && GH_STATES.get(String(state));
  if (state) GH_STATES.delete(String(state));   // 一次性，防重放
  if (!rec || Date.now() > rec.exp) return ghErrorRedirect(res, 'state_invalid');
  if (error) return ghErrorRedirect(res, String(error) === 'access_denied' ? 'denied' : 'oauth_error');
  if (!code) return ghErrorRedirect(res, 'oauth_error');
  if (!rateLimit('ghcb:' + clientIp(req), 30, 600e3)) return ghErrorRedirect(res, 'too_frequent');

  let gh, ghUser;
  try {
    const token = await ghExchangeToken(code, ghCallbackUrl(req));
    ghUser = await ghFetchUser(token);
    gh = ghProfileOf(ghUser);
  } catch (err) {
    console.warn('[github oauth] 换取用户信息失败:', err.message);
    return ghErrorRedirect(res, 'oauth_error');
  }

  // ① 绑定到已登录账号
  if (rec.mode === 'bind') {
    const user = users.find(u => u.id === rec.uid);
    if (!user) return ghErrorRedirect(res, 'bind_need_login');   // 跳转期间登出了
    const owner = users.find(u => u.github && u.github.id === gh.id && u.id !== user.id);
    if (owner) return ghErrorRedirect(res, 'github_taken');
    user.github = gh;
    saveUsers();
    // 绑定成功顺手发一次性奖励。发奖失败不能连累绑定本身：绑定丢了要重新走一遍授权，
    // 奖励可以后补（后台「送灯火」也能补）。
    let bonus = 0;
    try { bonus = awardGhBindBonus(user, gh).reward || 0; }
    catch (e) { console.warn('[gh-bind-bonus] 发放失败:', e.message); }
    return res.redirect(withQuery(rec.next, bonus ? 'github=bound&ghbonus=' + bonus : 'github=bound'));
  }

  // ② 登录：先按 github id 认人
  const existing = users.find(u => u.github && u.github.id === gh.id);
  if (existing) {
    // 头像 / 昵称可能改过，每次登录顺手同步一次；绑定时间保留最早那次
    existing.github = { ...gh, connectedAt: (existing.github && existing.github.connectedAt) || gh.connectedAt };
    saveUsers();
    ensureLegacyNick(existing);   // GitHub 建号时没取到显示名的老用户，登录时补随机昵称
    setSession(res, existing, true, 'oauth');
    return res.redirect(withQuery(rec.next, 'github=login'));
  }

  // ③ 第一次来：GitHub 建号（随机密码 + passSet=false，登录后可以自己设密码）
  const user = makeGithubUser(ghUser);
  user.regIp = ipKeyOf(req);
  user.regIpRaw = ipRawOf(req);
  users.push(user);
  saveUsers();
  try { pushChronicleWelcome(user); } catch (e) { /* 消息失败不影响登录 */ }
  try { creditShareRegister(req, user, rec.ref); } catch (e) { /* 邀请奖励失败不影响登录 */ }
  setSession(res, user, true, 'oauth');
  res.redirect(withQuery(rec.next, 'github=new'));
});

// 解绑：GitHub 建号且还没设密码的不能解（解了就进不来了）
app.post('/api/me/github/unbind', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!user.github || !user.github.id) return res.status(400).json({ error: '当前账号还没有绑定 GitHub' });
  if (user.passSet === false) {
    return res.status(400).json({ error: '请先设置一个登录密码，再解绑 GitHub，否则解绑后就登不进来了', needPassword: true });
  }
  delete user.github;
  saveUsers();
  res.json({ ok: true });
});

// ================= 微信小程序登录（登录 + 绑定） =================
// 与 GitHub/Google 不同：不是浏览器跳转授权，而是小程序端 wx.login() 拿一次性 code，
// 后端拿 code+appId+appSecret 去 code2session 换 openid（用户在本小程序的终身唯一 ID），
// 然后按 openid 认人。三种 mode：
//   check（默认）：openid 已绑账号 → 直接登录；未绑 → 返回 needAccount（不动数据，让前端选）
//   new          ：未绑则自动建号（随机密码 + passSet=false，可在账号设置里补密码后网页端登录）
//   bind         ：未绑则校验用户名密码，把 openid 挂到该账号（绑完即免密，密码只输这一次）
// 已绑定的 openid 无论传什么 mode 都幂等地直接登录。
// 2026-11-14 起虚拟支付的用户态签名也要 session_key（HMAC-SHA256），所以把 code2session 的
// 两个返回值都拿出来：登录链路只用 openid（wechatResolveOpenid 保持原签名不变），下单链路两个都要。
// session_key 每次下单现取现用、不落盘：它过期会报 -15007，前端每次支付前都重新 wx.login 拿新 code。
async function wechatResolveSession(code) {
  const c = String(code || '').trim();
  if (!c) throw new Error('缺少微信授权码');
  if (WECHAT_CONF.mock) {
    return { openid: 'mock_' + c.replace(/[^-~\w]/g, '').slice(0, 32), sessionKey: 'mock_sk_' + c };   // 本地测试：code 即 openid
  }
  const url = 'https://api.weixin.qq.com/sns/jscode2session'
    + '?appid=' + encodeURIComponent(WECHAT_CONF.appId)
    + '&secret=' + encodeURIComponent(WECHAT_CONF.appSecret)
    + '&js_code=' + encodeURIComponent(c)
    + '&grant_type=authorization_code';
  const r = await fetch(url, { signal: AbortSignal.timeout(12000) });
  const d = await r.json().catch(() => ({}));
  if (d.errcode) throw new Error('微信登录校验失败（' + d.errcode + (d.errmsg ? ' ' + d.errmsg : '') + '）');
  if (!d.openid) throw new Error('微信登录校验失败：未返回 openid');
  return { openid: String(d.openid), sessionKey: String(d.session_key || '') };
}
async function wechatResolveOpenid(code) {
  return (await wechatResolveSession(code)).openid;
}

// ---------- 绑定微信一次性奖励 ----------
// 「老账号绑定微信」要输一遍网站账号密码（下面的 mode=bind），有身份门槛才敢给大额：
// 一次性 300 盏灯火，按兑换价约等于一次首页推荐位（网页首页第一格 50 次 = 250 盏）。
// 微信一键建号（mode=new）不算绑定，不发；临时号合并（/api/me/wechat/merge）算绑定，会补发一次（见该路由）。
// 防刷两条：① 账号维度 rec.wxBindBonusAt；② 微信号维度 shareData.wxBindOpenids[openid 哈希]。
// 领取记录放在 share.json 而不是 user 上，解绑（delete user.wechat）不会把记录一起删掉；
// 同一个微信号拿去绑另一个老账号也领不到第二次。openid 只落哈希，不留明文身份。
const WX_BIND_BONUS_POINTS = 300;
function wxBindOpenidKey(openid) {
  return crypto.createHash('sha256').update('wxbind:' + String(openid)).digest('hex').slice(0, 32);
}
function awardWxBindBonus(user, openid, opts) {
  const rec = shareRecOf(user.id);
  if (!shareData.wxBindOpenids || typeof shareData.wxBindOpenids !== 'object') shareData.wxBindOpenids = {};
  const okey = wxBindOpenidKey(openid);
  if (rec.wxBindBonusAt || shareData.wxBindOpenids[okey]) {
    return { reward: 0, already: true, points: rec.points || 0 };
  }
  const at = new Date().toISOString();
  rec.wxBindBonusAt = at;
  shareData.wxBindOpenids[okey] = { uid: user.id, at };
  const points = addPoints(user.id, WX_BIND_BONUS_POINTS, 'wxbind');
  const setup = !!(opts && opts.setup);   // 「微信建号后完善账号」与「老账号绑微信」共用同一笔额度与领取记录
  addNotice(user.id, {
    key: 'wxbind-bonus:' + user.id,          // 同一个账号只发一条，重启/重放不会刷通知
    kind: 'points',
    title: (setup ? '完善账号奖励 +' : '绑定微信奖励 +') + WX_BIND_BONUS_POINTS + ' 盏灯火',
    text: setup
      ? `你把「${displayNameOf(user.username)}」的账号设置好了，一次性送 ${WX_BIND_BONUS_POINTS} 盏灯火，当前余额 ${points} 盏。以后换设备可以用「登录名 + 密码」登录，不用每次都走微信登录。`
      : `你把微信绑定到了「${displayNameOf(user.username)}」，一次性送 ${WX_BIND_BONUS_POINTS} 盏灯火，当前余额 ${points} 盏。以后这个微信打开小程序免密登录；灯火可在「推荐」换推荐位。`,
    points,
    delta: WX_BIND_BONUS_POINTS
  });
  saveShareNow();                           // 300 盏是当场到账的钱：和 openid 哈希一起同步落盘，别等 2 秒 debounce
  return { reward: WX_BIND_BONUS_POINTS, points };
}
// /api/me 下发给前端：与 GitHub 那笔同一套三态（bindable / setup / claimed）
function wxBindBonusState(user) {
  const rec = shareData.users[user.id] || {};
  const claimed = !!rec.wxBindBonusAt;
  const bound = !!(user.wechat && user.wechat.openid);
  const setup = !claimed && bound && acctSetupPending(user);
  return {
    points: WX_BIND_BONUS_POINTS,
    claimed: claimed,
    bindable: !bound && !claimed,
    setup: setup,
    available: !claimed && (!bound || setup)
  };
}

// ---------- 任务中心用：账号类任务的状态（2026-11-16） ----------
// 「自动建号的号把账号设置好」也算一次领取：GitHub / Google 建号发 200（GitHub 档），
// 微信建号发 300（微信档）。和「主动绑定」共用同一笔额度、同一条领取记录（rec.ghBindBonusAt /
// rec.wxBindBonusAt），所以一个账号最多拿一笔 200 + 一笔 300，不会因为换个入口就重复发。

// 还是「系统替我建的号」：tempAcct 建号时写入、一直不清（合并/解绑判定要用它）；
// passSet=false 是老数据的兜底。
function isAutoAcct(user) {
  return !!(user && (user.tempAcct === true || user.passSet === false));
}
// 账号还没交到用户手里：密码是系统随机给的、或者登录名还没起。
// 两个都齐了才算「设置好了」——任务页据此显示待办；领取本身只看有没有点过保存，见下面的调用点。
function acctSetupPending(user) {
  if (!isAutoAcct(user)) return false;
  return user.passSet === false || !user.alias;
}
// 这个账号「完善账号」该发多少：微信建号的走微信档，其余（GitHub / Google）走 GitHub 档
function setupPointsOf(user) {
  return (user && user.wechat && user.wechat.openid) ? WX_BIND_BONUS_POINTS : GH_BIND_BONUS_POINTS;
}
function awardAcctSetupBonus(user) {
  if (!user) return { reward: 0 };
  if (user.wechat && user.wechat.openid) return awardWxBindBonus(user, user.wechat.openid, { setup: true });
  if (user.github && user.github.id) return awardGhBindBonus(user, user.github, { setup: true });
  // Google 建号：用 'g'+sub 做身份键，GitHub id 是纯数字，不会撞车（ghBindIdKey 会拼成 gh:g<sub>）
  if (user.google && user.google.sub) {
    return awardGhBindBonus(user, { id: 'g' + user.google.sub, login: user.google.email || user.google.name || '' }, { setup: true });
  }
  return { reward: 0 };
}
// /api/me 下发给前端：「完善账号」这条任务还领不领得到（弹窗、设置页文案用）
function setupBonusStateOf(user) {
  const rec = (user && shareData.users[user.id]) || {};
  const claimed = !!(rec.ghBindBonusAt || rec.wxBindBonusAt);
  return { points: setupPointsOf(user), claimed: claimed, available: isAutoAcct(user) && !claimed };
}
// 任务页的数据源：状态全在服务端算，前端只负责画——以后加任务只改这一处
function taskBoardOf(user) {
  const gh = ghBindBonusState(user);
  const wx = wxBindBonusState(user);
  const setup = setupBonusStateOf(user);
  const ghBound = !!(user.github && user.github.id);
  const wxBound = !!(user.wechat && user.wechat.openid);
  const items = [];
  if (setup.available || setup.claimed) {
    items.push({
      key: 'setup', icon: 'key', action: 'pass',
      name: '完善账号', points: setup.points,
      // legacy = 奖励上线前就把账号设好了（有密码也有登录名）：算完成，但不补发，别给一个点了没用的按钮
      state: setup.claimed ? 'done' : (acctSetupPending(user) ? 'todo' : 'legacy'),
      desc: setup.claimed ? '账号已设好，换设备也能用「登录名 + 密码」进'
        : '设一个登录名和密码，换设备、换浏览器都能进自己的账号'
    });
  }
  // 站点没开通的登录方式不列：列出来也点不动，还会把「可领合计」算高
  if (GH_ENABLED) items.push({
    key: 'github', icon: 'github', action: 'gh',
    name: '绑定 GitHub', points: gh.points,
    state: gh.claimed ? 'done' : (ghBound ? 'bound' : 'todo'),
    desc: ghBound ? ('已绑定 @' + ((user.github && user.github.login) || '') + '，作品填了仓库的星标奖励能自动同步')
      : '一键登录不用记密码；作品填了 GitHub 仓库的，星标奖励能自动同步'
  });
  if (WECHAT_ENABLED) items.push({
    key: 'wechat', icon: 'wechat', action: 'wx',
    name: '绑定微信', points: wx.points,
    state: wx.claimed ? 'done' : (wxBound ? 'bound' : 'todo'),
    desc: wxBound ? '已绑定，小程序里打开就是你的账号，不用再输密码'
      : '小程序免密登录；手机上看作品、签到、收消息都少一步'
  });
  // 发帖任务：发没发过帖以账上的 barFirstPostAt 为准；奖励上线前就发过帖的老用户
  // 走 legacy（算完成不补发，口径同「完善账号」），再发一条也不会重复给这 50 盏
  const barRec = barBonusRec(user.id);
  const barPosted = !!barRec.barFirstPostAt || barHasPost(user.id);
  items.push({
    key: 'firstpost', icon: 'chat', action: 'bar',
    name: '发第一条帖子', points: BAR_FIRST_POST_POINTS,
    state: barRec.barFirstPostAt ? 'done' : (barPosted ? 'legacy' : 'todo'),
    doneText: barRec.barFirstPostAt ? '已领过' : '已发过',
    desc: barRec.barFirstPostAt ? '首帖奖励已领，每天前 2 帖、每条回应还有小奖励'
      : barPosted ? '已经在酒馆发过帖了；每天前 2 帖、每条回应都有小奖励'
      : '去造梦酒馆说一句话，灯火立刻到账；以后每天发帖、回应也有小奖励'
  });
  if (GOOGLE_ENABLED && user.google && user.google.sub) {
    items.push({ key: 'google', icon: 'google', action: 'g', name: 'Google 账号', points: 0,
      state: 'bound', desc: '已绑定，可以用 Google 一键登录' });
  }
  // 实名核验（2026-11-19）：挂在任务中心，口径是「法规要求」而不是「给个福利」——
  // 《网络安全法》第 24 条要求信息发布 / 即时通讯服务核验真实身份，这件事本来就得做，
  // 灯火只是给配合的人一点补偿。有奖励但要过一道验证，所以不放进 claimable——
  // 「现在就能领多少」里塞一笔拿不到的钱，用户会觉得被骗。state 三态：
  //   done = 已核验（不再拦发布）；kept = 号码已预留、等通道开；todo = 还没预留
  items.push({
    key: 'phone', icon: 'shield', action: 'phone',
    name: user.phoneHash ? '实名核验' : '预留手机号（法规要求）',
    points: phoneBonusPoints(),
    state: user.phoneHash ? 'done' : (user.phoneKeepHash ? 'kept' : 'todo'),
    doneText: user.phoneHash ? '已核验' : '已预留',
    desc: user.phoneHash
      ? '已完成实名核验，之后再发布内容不会再被拦'
      : user.phoneKeepHash
        ? '号码留好了。核验通道开放后会给你发一条验证短信，验证通过这笔灯火立刻到账'
        : '按《网络安全法》要求，信息发布 / 即时通讯需核验身份：第一次发布不打扰，第二次发布前验证一次即可。先留个号码，现在不发短信、不花钱'
  });
  // 绑定邮箱（2026-12-02）：原先只有「账号设置」里一行，藏得太深用户找不到，挪一份入口到任务中心。
  // 不发灯火、也不算进 claimable：这只是找回密码的通道，不是一次性奖励，
  // 通道没开（data/email.json 未配）时整条不显示，跟设置页的显示口径一致。
  if (emailAuth.status().enabled) items.push({
    key: 'email', icon: 'mail', action: 'email',
    name: '绑定邮箱', points: 0,
    state: user.emailHash ? 'bound' : 'todo',
    doneText: '已绑定',
    desc: user.emailHash
      ? `已绑定 ${maskEmailView(user.email)}，忘记密码可以用它自助找回`
      : '绑定后忘记密码可以用邮箱自助找回，邮箱加密保存，不会公开'
  });
  // 邀请朋友投稿：每位朋友上架第一件作品 +1000，可以一直累计。
  // 刻意不进 claimable —— 这笔钱取决于别人做不做，算不进「你现在就能领多少」；
  // 也不在入口上挂红点、不弹窗催，愿意做的人自己去做（2026-11-16 站长要求）。
  const ref = referralStatOf(user);
  items.push({
    key: 'refwork', group: 'invite', icon: 'share', action: 'invite',
    name: '邀请朋友来投稿', points: REF_FIRST_WORK_POINTS, state: 'go',
    desc: ref.paid
      ? `已经有 ${ref.paid} 位朋友上架了第一件作品，${ref.paid * REF_FIRST_WORK_POINTS} 盏到账；继续邀请，后续每位照样 +${REF_FIRST_WORK_POINTS}`
      : ref.invited
        ? `你已经把邀请链接给了 ${ref.invited} 位朋友，谁先上架第一件作品，你就多 ${REF_FIRST_WORK_POINTS} 盏`
        : `把邀请链接发给做东西的朋友：他注册并上架第一件作品，你得 ${REF_FIRST_WORK_POINTS} 盏，他自己也有投稿奖励`
  });
  // claimable = 「现在点一下就能到账」的钱。实名核验要等通道开放、还要过验证，
  // 和邀请任务一样不算进来（否则任务页抬头会凭空多出 300 盏领不到的数）
  const claimable = items.reduce((sum, it) => sum + (it.state === 'todo' && it.key !== 'phone' ? (it.points || 0) : 0), 0);
  return { points: shareStatsOf(user.id).points, claimable: claimable, items: items };
}

// ---------- 限时任务（2026-11-23）----------
// 站长口径：只看「注册有佣金」的作品——CPA / CPA+CPS（commissionType='CPA'/'mixed'），
// 纯 CPS（成交才抽成）和只送积分/额度的不算。名单从作品库现算，不在限时任务配置里另抄一份，
// 免得后台改了作品归属/链接/佣金模式，两边对不上。
// 两条硬口径：每个账号每个任务只发一次；每人每天最多提交 2 个不同任务。
const LIMITED_TASK_FILE = 'limited-tasks.json';
const LIMITED_TASK_SUB_FILE = 'limited-task-submits.json';
const LIMITED_SHOT_RE = /^\/uploads\/[A-Za-z0-9_.-]+\.(?:jpe?g|png|gif|webp)$/i;
function ltDayKey(ms) { return new Date((Number(ms) || Date.now()) + 8 * 3600e3).toISOString().slice(0, 10); }
// 每个产品单独的灯火数覆盖表：作品 id → 盏数。全局 cfg.points 只是默认值，
// 没覆盖的产品才用它。存配置里而不是作品上——灯火数是「限时任务」这个活动的设定，
// 不是作品固有属性；作品 id 稳定，下架再上架映射也不丢。
function limitedPointsById(v) {
  const out = {};
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    Object.keys(v).forEach(k => {
      const n = Number(v[k]);
      if (k && k.length <= 40 && Number.isFinite(n) && n >= 0 && n <= 10000) out[k] = Math.round(n);
    });
  }
  return out;
}
function limitedTaskConf() {
  const d = readJSON(LIMITED_TASK_FILE, null);
  if (!d || typeof d !== 'object') {
    return { enabled: false, title: '限时任务', desc: '', points: 2000, dailyLimit: 2, endsAt: '', proofText: '', updatedAt: '', pointsById: {} };
  }
  return {
    enabled: d.enabled !== false,
    title: String(d.title || '限时任务').slice(0, 40),
    desc: String(d.desc || '').slice(0, 200),
    points: Math.max(0, Math.min(10000, Number(d.points) || 2000)),
    dailyLimit: Math.max(1, Math.min(10, Number(d.dailyLimit) || 2)),
    endsAt: String(d.endsAt || '').slice(0, 30),
    proofText: String(d.proofText || '').slice(0, 200),
    pointsById: limitedPointsById(d.pointsById),
    updatedAt: d.updatedAt || ''
  };
}
function saveLimitedTaskConf(cfg) {
  writeJSON(LIMITED_TASK_FILE, { ...cfg, updatedAt: new Date().toISOString() });
}
// 任务名单 = 后台「只看注册有佣金的」同一个口径，外加在架可见；下架/隐藏的不给人做。
function limitedTaskItems(cfg) {
  return works.filter(w => (w.commissionType === 'CPA' || w.commissionType === 'mixed') && isVisible(w) && !listExcluded(w.id))
    .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0))
    .map(w => {
      // titleName 可能为空（如「商汤 Seko」「Loomy」）：整条 title 兜底，别截成半个名字
      const name = String(w.titleName || w.title || w.id).slice(0, 60);
      return {
        id: String(w.id), name,
        desc: String(w.titleTag || w.introText || '').slice(0, 160),
        link: String(w.link || ((w.links || {})['Web']) || '').slice(0, 500),
        proof: cfg.proofText, commissionType: w.commissionType,
        // 单品灯火数：没设过就用全局默认。前台展示、提交回执、审核发灯三处都读这个值。
        points: (cfg.pointsById || {})[String(w.id)] != null ? (cfg.pointsById || {})[String(w.id)] : cfg.points
      };
    })
    .filter(x => x.id && x.name && x.link);
}
// 审核/展示时取「当前生效」的灯火数。前台 /api/tasks 是现算的，改完灯火数用户看到的就是新值，
// 所以发灯也按当前值发——两边口径一致，别让用户看到 2000 却只收到 500。
function limitedGrantPoints(cfg, itemId) {
  const m = cfg.pointsById || {};
  const v = m[String(itemId || '')];
  return v != null ? v : cfg.points;
}
// 作品卡片上的「限时体验 · 送 N 盏」角标：只给当前能被领的作品（在架 + CPA/mixed + 活动没截止）。
// 每次现读配置有点浪费（列表一页几十件），按文件 mtime 缓存，后台一改配置立刻失效。
let _limitedRewardCache = { key: '', map: null };
function limitedRewardMap() {
  // 两个源都要进 key：后台改佣金模式 / 上下架（works.json）或改灯火数 / 截止日（配置）都得让角标跟着变
  let key = '';
  for (const f of [LIMITED_TASK_FILE, 'works.json']) {
    try { const st = fs.statSync(fileOf(f)); key += st.mtimeMs + ':' + st.size + '|'; } catch { /* 文件缺失照常算 */ }
  }
  if (_limitedRewardCache.map && _limitedRewardCache.key === key) return _limitedRewardCache.map;
  const cfg = limitedTaskConf();
  const map = {};
  if (!limitedTaskClosed(cfg)) {
    limitedTaskItems(cfg).forEach(it => { map[it.id] = Number(it.points) || 0; });
  }
  _limitedRewardCache = { key, map };
  return map;
}
function limitedRewardOf(w) {
  if (!w || !isVisible(w) || (w.commissionType !== 'CPA' && w.commissionType !== 'mixed')) return 0;
  return limitedRewardMap()[String(w.id)] || 0;
}
function limitedTaskSubmits() {
  const a = readJSON(LIMITED_TASK_SUB_FILE, []);
  return Array.isArray(a) ? a : [];
}
function saveLimitedTaskSubmits(a) { writeJSON(LIMITED_TASK_SUB_FILE, a); }
// 后台按作品看「完成人数」：只认审核通过（灯火已发），同一账号同一作品只算一次。
// 驳回后重传再通过的也只落一个 uid；pending/rejected 一并给出，方便对照转化。
function limitedTaskDoneByWork() {
  const acc = {};
  limitedTaskSubmits().forEach(s => {
    if (!s || !s.itemId || !['approved', 'pending', 'rejected'].includes(s.status)) return;
    const e = acc[s.itemId] || (acc[s.itemId] = { approved: new Set(), pending: new Set(), rejected: new Set() });
    e[s.status].add(String(s.uid));
  });
  const out = {};
  Object.keys(acc).forEach(id => {
    out[id] = { done: acc[id].approved.size, pending: acc[id].pending.size, rejected: acc[id].rejected.size };
  });
  return out;
}
function limitedTaskClosed(cfg) {
  if (!cfg.enabled) return true;
  if (!cfg.endsAt) return false;
  // 截止日用北京时间 23:59:59；留空就是「站长随时可在后台收口」
  const t = Date.parse(String(cfg.endsAt).slice(0, 10) + 'T23:59:59+08:00');
  return Number.isFinite(t) ? Date.now() > t : false;
}
function limitedTaskView(userId) {
  const cfg = limitedTaskConf();
  const mine = limitedTaskSubmits().filter(s => s && String(s.uid) === String(userId));
  const day = ltDayKey();
  const usedToday = new Set(mine.filter(s => ltDayKey(s.at) === day).map(s => s.itemId)).size;
  const closed = limitedTaskClosed(cfg);
  // 2026-12-01 站长口径：单品灯火设 0 就是从这批活动里撤下，前台整条不展示
  // （此前只按 it.points 藏了角标，卡片和「去体验」还在，容易误以为还能领）。
  // 只在前台名单过滤：后台配置列表仍要列出这些作品，否则设成 0 后没法改回来。
  const items = limitedTaskItems(cfg).filter(it => Number(it.points) > 0).map(it => {
    const recs = mine.filter(s => s.itemId === it.id).sort((a, b) => (b.at || 0) - (a.at || 0));
    const done = recs.find(s => s.status === 'approved');
    const waiting = recs.find(s => s.status === 'pending');
    const last = recs[0] || null;
    let state = 'todo';
    if (done) state = 'done';
    else if (waiting) state = 'pending';
    else if (closed) state = 'closed';
    else if (usedToday >= cfg.dailyLimit) state = 'dayfull';
    else if (last && last.status === 'rejected') state = 'rejected';
    return {
      ...it, state,
      note: last && last.status === 'rejected' ? String(last.handleNote || '截图没通过，看清要求可以再传一次') : '',
      submittedAt: waiting ? waiting.at : null,
      doneAt: done ? (done.handledAt || done.at) : null
    };
  });
  return {
    title: cfg.title, desc: cfg.desc, points: cfg.points, dailyLimit: cfg.dailyLimit,
    endsAt: cfg.endsAt, closed, usedToday, items,
    canSubmit: !closed && usedToday < cfg.dailyLimit
  };
}

// 微信建号：账号名 wx_<openid 尾部>（重名自动加后缀），随机密码 + passSet=false（同 GitHub 建号）
function makeWechatUser(openid) {
  const username = oauthUsernameFor('wx' + String(openid).slice(-10), 'wx_', openid);
  const user = makeUser(username, crypto.randomBytes(24).toString('hex'));
  user.passSet = false;
  user.tempAcct = true;          // 微信自动建的临时号：设了密码之后也仍允许合并到老账号
  user.wechat = { openid: String(openid), connectedAt: new Date().toISOString() };
  ensureLegacyNick(user);   // 微信拿不到昵称（无额外授权），用站内随机昵称词库补一个
  return user;
}
app.post('/api/auth/wechat/login', async (req, res) => {
  if (!WECHAT_ENABLED) return res.status(400).json({ error: '微信登录未配置' });
  if (!rateLimit('wxlogin:' + clientIp(req), 30, 3600e3)) {
    return res.status(429).json({ error: '尝试过于频繁，请稍后再试' });
  }
  const body = req.body || {};
  const mode = ['check', 'new', 'bind'].includes(body.mode) ? body.mode : 'check';

  let openid;
  try { openid = await wechatResolveOpenid(body.code); }
  catch (err) { return res.status(400).json({ error: err.message }); }

  // ① openid 已绑定账号：无论什么 mode 都直接登录（免密、幂等）
  const existing = users.find(u => u.wechat && u.wechat.openid === openid);
  if (existing) {
    // 例外：当前已登录别的账号（比如先微信建了临时号，现在想在「我的」里绑到老账号），
    // 直接登录会把用户悄悄换成另一个号，必须拦下来走合并
    const me = currentUser(req);
    if (mode === 'bind' && me && me.id !== existing.id) {
      return res.status(409).json({
        error: '这个微信已经登录过另一个账号了。请回到「我的」用「绑定已有账号」把那边的收藏和灯火合并过来，不要重复绑定',
        wxBoundOther: true,
      });
    }
    touchActive(req, existing);
    ensureLegacyNick(existing);
    setSession(res, existing, true, 'wechat');
    secLog('login', req, secCtx(req, { uid: existing.id, u: existing.username, ok: true, d: 'wechat' }));
    return res.json({
      bound: true, username: existing.username,
      nickname: existing.nickname || '', displayName: displayNameOf(existing.username)
    });
  }

  // ② 绑定已有账号：校验一次密码，把 openid 挂上去，之后永久免密
  if (mode === 'bind') {
    const username = String(body.username || '').trim();
    const user = findUserLoose(username);
    // 12-02：这里也按账号名 / 登录名 / 邮箱 / 手机号认人，统一文案防枚举
    if (!user) return res.status(401).json({ error: '账号或密码错误' });
    if (user.wechat && user.wechat.openid) {
      return res.status(400).json({ error: '该账号已绑定其他微信，请直接用微信一键登录' });
    }
    if (!checkPassword(user, String(body.password || ''))) {
      return res.status(401).json({ error: '账号或密码错误' });
    }
    user.wechat = { openid: String(openid), connectedAt: new Date().toISOString() };
    touchActive(req, user);
    saveUsers();
    // 密码已校验、openid 刚挂上，同一次请求里把奖励发掉，前端能直接拿到 {reward, points}
    const bonus = awardWxBindBonus(user, openid);
    setSession(res, user, true, 'pass');   // 密码刚验过，等同密码登录
    return res.json({
      bound: true, merged: true, username: user.username,
      nickname: user.nickname || '', displayName: displayNameOf(user.username),
      bonus
    });
  }

  // ③ 只是探测：未绑定，让前端决定「新建」还是「绑定已有」
  if (mode === 'check') {
    return res.json({ needAccount: true });
  }

  // ④ mode=new：自动建号（随机昵称 + 随机密码，网页端想用可再补密码）
  const user = makeWechatUser(openid);
  // 小程序来源：regIp 记 deviceId 桶而不是出口 IP（NAT 后几百人共享一个出口，
  // 按 IP 会把同运营商的合法邀请误判成「同机小号互刷」），归因/防刷和
  // /api/ref/visit 用同一个桶，「带 ref 落地 → 一键登录建号」整条链路按设备认人。
  const miniIpk = miniIpkOf(body);
  user.regIp = miniIpk || ipKeyOf(req);
  // 小程序建号不记 regIpRaw：这里的出口 IP 是运营商 NAT，几百个陌生人共用一个，
  // 记进注册 IP 会让后台「同IP」标签全是误报。最近 IP（lastIp）照常记，只作排查参考。
  // 注册端标记：只有小程序「微信一键登录」建号才带（游客不建号、绑定老账号不新增）。
  // 后台据此显示「小程序」标签并单独计数，历史账号没这个字段就不显示。
  if (body.platform === 'mini') user.regFrom = 'mini';
  users.push(user);
  saveUsers();
  try { pushChronicleWelcome(user); } catch (e) { /* 消息失败不影响登录 */ }
  try { creditShareRegister(req, user, String(body.ref || '').slice(0, 120), miniIpk); } catch (e) { /* 邀请奖励失败不影响登录 */ }
  setSession(res, user, true, 'wechat');
  secLog('register', req, secCtx(req, { uid: user.id, u: user.username, ok: true, d: body.platform === 'mini' ? 'wechat-mini' : 'wechat' }));
  res.json({
    created: true, username: user.username,
    nickname: user.nickname || '', displayName: displayNameOf(user.username)
  });
});
// 解绑：微信建号且还没设密码的不能解（解了就进不来了），同 GitHub
app.post('/api/me/wechat/unbind', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!user.wechat || !user.wechat.openid) return res.status(400).json({ error: '当前账号还没有绑定微信' });
  if (user.passSet === false) {
    return res.status(400).json({ error: '请先设置一个登录密码，再解绑微信，否则解绑后就登不进来了', needPassword: true });
  }
  delete user.wechat;
  saveUsers();
  res.json({ ok: true });
});

// ---- 微信临时号 → 已有账号的合并 ----
// 小程序现在是「先微信无感建号，进去随便逛，想起来了再绑老账号」。
// 中间这段时间攒下的收藏、想法、评论、作品、领的兑换码都挂在临时号上，
// 直接 bind 会把 openid 挪走、数据留在没人能进的临时号里 —— 用户看到的就是「数据丢了」。
// 所以合并要逐项搬完再删临时号：搬的东西和「注销账号」要清理的东西是同一份清单，漏一项就是一次投诉。
// **灯火只搬差额**（2026-11-08 拍板）：不相加，取两边较高的那份；签到记录/来源统计不搬，见 ⑧ 的说明。
function mergeWechatAccountInto(from, to) {
  const moved = { favs: 0, points: 0, pointsFrom: 0, pointsDropped: 0, works: 0, comments: 0, ideas: 0, notices: 0, codes: 0 };

  // ① 收藏 / 屏蔽作品 / 拉黑作者：取并集（目标账号原有的排在前面，那是更早的真实收藏）
  if (!Array.isArray(to.favs)) to.favs = [];
  const toFavSet = new Set(to.favs);
  const fromFavs = (Array.isArray(from.favs) ? from.favs : []).filter(Boolean);
  const dupFavs = fromFavs.filter(id => toFavSet.has(id));      // 两边都收藏过：合并后只能算一个人
  fromFavs.forEach(id => { if (!toFavSet.has(id)) { toFavSet.add(id); to.favs.push(id); moved.favs++; } });
  ['blocked', 'blockedUsers'].forEach(k => {
    const src = Array.isArray(from[k]) ? from[k] : [];
    if (!Array.isArray(to[k])) to[k] = [];
    src.forEach(v => { if (v && to[k].indexOf(v) === -1) to[k].push(v); });
  });

  // ② 作品：临时号发的作品改挂到目标账号（作者页、作者徽章、上传奖励都按 userId 认人）
  const fromAuthored = new Set(works.filter(w => w.userId === from.id).map(w => w.id));
  works.forEach(w => {
    if (w.userId !== from.id) return;
    w.userId = to.id;
    if (w.author === from.username) w.author = to.username;   // 署名只在没自己改过时才跟着改
    moved.works++;
  });
  // ③ 重复收藏的作品：公开收藏数要回退一格（作者自己收藏本来就不计数，跳过）
  dupFavs.forEach(id => {
    if (fromAuthored.has(id)) return;
    const w = works.find(x => x.id === id);
    if (w && w.userId !== to.id && typeof w.favs === 'number' && w.favs > 0) w.favs -= 1;
  });

  // ④ 评论：作者换成目标账号（评论内容原样保留）
  comments.forEach(c => {
    if (c.userId !== from.id) return;
    c.userId = to.id;
    if (c.username === from.username) c.username = to.username;
    moved.comments++;
  });

  // ⑤ 造梦酒馆：提的想法、认领、点过的「我也想要」
  ideas.forEach(i => {
    let hit = false;
    if (i.userId === from.id) {
      i.userId = to.id;
      if (i.author === from.username) i.author = to.username;
      hit = true;
    }
    if (Array.isArray(i.wantKeys)) {
      const fromKey = 'u:' + from.id, toKey = 'u:' + to.id;
      const at = i.wantKeys.indexOf(fromKey);
      if (at !== -1) {
        i.wantKeys.splice(at, 1);
        if (i.wantKeys.indexOf(toKey) === -1) i.wantKeys.push(toKey);
        else if (typeof i.wants === 'number' && i.wants > 0) i.wants -= 1;   // 两边都点过：热度只算一次
        hit = true;
      }
    }
    if (i.claimer && i.claimer.userId === from.id) { i.claimer.userId = to.id; hit = true; }
    if (hit) moved.ideas++;
  });
  // ⑤b 帖子/想法的收藏（favKeys，2026-12-01）：两个临时号都可能收藏过同一条，
  // 把 from 的 key 换成 to 的即可；两边都收藏过就只留一条 to key（收藏人数不重复算）。
  [ideas, barPosts].forEach(list => {
    const fromKey = 'u:' + from.id, toKey = 'u:' + to.id;
    list.forEach(item => {
      if (!Array.isArray(item.favKeys)) return;
      const at = item.favKeys.indexOf(fromKey);
      if (at === -1) return;
      item.favKeys.splice(at, 1);
      if (item.favKeys.indexOf(toKey) === -1) item.favKeys.push(toKey);
    });
  });

  // ⑥ 打赏 / 认领申请 / 进行中的广告投放
  let tipTouched = false;
  tips.forEach(t => {
    if (t.fromUserId === from.id) { t.fromUserId = to.id; tipTouched = true; }
    if (t.toUserId === from.id) { t.toUserId = to.id; tipTouched = true; }
  });
  if (tipTouched) saveTips();
  let claimTouched = false;
  claims.forEach(c => { if (c.userId === from.id) { c.userId = to.id; claimTouched = true; } });
  if (claimTouched) saveClaims();
  let redTouched = false;
  redemptions.forEach(r => { if (r.userId === from.id) { r.userId = to.id; redTouched = true; } });
  if (redTouched) saveRedemptions();

  // ⑦ 兑换码：临时号领走的码转到目标账号，目标账号也领过同一个作品的码就把临时号那张退回可领
  const codeFromKey = 'u:' + from.id, codeToKey = 'u:' + to.id;
  Object.keys(codeStore).forEach(wid => {
    const rec = codeStore[wid];
    if (!rec || !rec.claimed) return;
    const code = rec.claimed[codeFromKey];
    if (!code) return;
    delete rec.claimed[codeFromKey];
    const item = (rec.codes || []).find(c => c.code === code);
    if (!rec.claimed[codeToKey]) {
      rec.claimed[codeToKey] = code;
      if (item && item.takenBy === codeFromKey) item.takenBy = codeToKey;
      moved.codes++;
    } else if (item && item.takenBy === codeFromKey) {
      item.status = 'available';
      item.takenBy = '';
      item.takenAt = null;
    }
  });
  if (moved.codes) saveCodesSoon();

  // ⑧ 分享战绩（share.json 按 uid 存）+ 灯火取最高。
  // 灯火口径（2026-11-08 拍板）：**不相加，取两边较高的那份**。
  // 相加会把"多个微信号各自签到 / 看激励视频 → 并到一个号"变成 N 倍购买力；
  // 取最高则不增发：临时号记录删掉后余额随之作废，目标账号最多只拿到临时号原本那点数，
  // 全站灯火总量不增加，单账号余额天花板 = 一个号自己刷能刷到的最高值（多开不产生套利）。
  // 签到记录 checkin 不搬（会把连签和累计榜拉虚），灯火来源统计 promoPoints/adminPoints 也不搬（只服务达人榜）。
  // pointsFrom / pointsDropped：回给前端做提示，别让用户以为灯火"悄悄没了"。
  const fr = shareData.users[from.id];
  if (fr) {
    const tr = shareRecOf(to.id);
    const fromPts = Math.max(0, Number(fr.points) || 0);
    const toPts = Math.max(0, Number(tr.points) || 0);
    const gained = Math.max(0, fromPts - toPts);
    if (gained > 0) {
      tr.points = fromPts;
      pushShareLog(tr, 'wxmerge', '', gained);   // 余额变了必须补一条流水，否则明细合计和余额对不上
    }
    moved.points = gained;                       // 实际并进老账号的盏数（差额，不是临时号全额）
    moved.pointsFrom = fromPts;                  // 临时号原余额（前端解释"没叠加"用）
    moved.pointsDropped = fromPts - gained;      // 取最高后被作废的那部分
    ['visits', 'regs', 'promoVisits', 'promoRegs'].forEach(k => {
      if (fr[k]) tr[k] = (tr[k] || 0) + fr[k];
    });
    Object.keys(fr.works || {}).forEach(wid => { tr.works[wid] = (tr.works[wid] || 0) + (fr.works[wid] || 0); });
    Object.keys(fr.byDay || {}).forEach(day => {
      const a = tr.byDay[day] || {}, b = fr.byDay[day] || {};
      tr.byDay[day] = {
        visits: (a.visits || 0) + (b.visits || 0),
        regs: (a.regs || 0) + (b.regs || 0),
        vp: (a.vp || 0) + (b.vp || 0),
        rp: (a.rp || 0) + (b.rp || 0),
      };
    });
    Object.assign(tr.pairs, fr.pairs || {});
    Object.keys(fr.promoBy || {}).forEach(k => { tr.promoBy[k] = (tr.promoBy[k] || 0) + fr.promoBy[k]; });
    if (fr.promoMilestone) tr.promoMilestone = 1;
    delete shareData.users[from.id];   // 临时号余额随之作废（已按"取最高"补过差额），全站灯火总量不增加
  }

  // ⑨ 站内消息：搬过去，同一个 key 的只留一条（两边都收到过同一条公告是常态）
  notices.forEach(n => { if (n.userId === from.id) { n.userId = to.id; moved.notices++; } });
  const seenNoticeKey = new Set();
  notices = notices.filter(n => {
    if (n.userId !== to.id || !n.key) return true;
    const k = n.userId + '|' + n.key;
    if (seenNoticeKey.has(k)) return false;
    seenNoticeKey.add(k);
    return true;
  });

  // ⑩ 点赞去重表：不搬的话同一个微信换号后能再点一遍，热度就白涨了（计数不回退，历史账不重算）
  Object.keys(likeDedup).forEach(wid => {
    const seen = likeDedup[wid];
    if (!seen || !seen[codeFromKey]) return;
    delete seen[codeFromKey];
    if (!seen[codeToKey]) seen[codeToKey] = 1;
  });
  try { writeJSON('like-dedup.json', likeDedup); } catch (e) { /* 统计落盘失败不影响合并 */ }

  // ⑪ 收藏行为日志（口碑/热度统计用）
  favLog.forEach(e => { if (e.userId === from.id) e.userId = to.id; });
  likeLog.forEach(e => { if (e.vid === 'u:' + from.id) e.vid = 'u:' + to.id; });
  const seenFav = new Set();
  favLog = favLog.filter(e => {
    const k = e.workId + '|' + e.userId;
    if (seenFav.has(k)) return false;
    seenFav.add(k);
    return true;
  });
  try { writeJSON('fav-log.json', favLog); } catch (e) { /* 同上 */ }

  saveWorks();
  saveComments();
  saveIdeas();
  saveBarPosts();   // ⑤b 改过帖子的 favKeys，落盘
  saveNotices();
  try { writeJSON('share.json', shareData); } catch (e) { /* 灯火落盘失败：内存值已合并，下次写盘会带上 */ }

  // ⑫ 临时号退场：openid 转给目标账号，会话全清（临时号从此登不进来，也没人需要它）
  for (const k of Object.keys(sessions)) {
    if (sessions[k] && sessions[k].uid === from.id) delete sessions[k];
  }
  saveSessions();
  to.wechat = { openid: String(from.wechat.openid), connectedAt: from.wechat.connectedAt || new Date().toISOString() };
  const at = users.findIndex(u => u.id === from.id);
  if (at !== -1) users.splice(at, 1);
  saveUsers();
  return moved;
}

// 合并入口：当前登录的微信临时号 → 校验老账号密码后整份并进去，完成后直接以目标账号登录
app.post('/api/me/wechat/merge', (req, res) => {
  const from = requireUser(req, res);
  if (!from) return;
  if (!rateLimit('wxmerge:' + from.id, 10, 3600e3)) return res.status(429).json({ error: '操作过于频繁，请稍后再试' });
  if (!from.wechat || !from.wechat.openid) return res.status(400).json({ error: '当前账号还没有绑定微信' });
  // 只让「自动建的临时号」走合并：真账号互并不能撤回，别给误操作留口子。
  // 判定用 tempAcct 标记（建号时写入）；passSet=false 是老数据的兜底判定。
  // 不能再用 passSet 单独判定——现在引导临时号用户设密码，设完 passSet 就变了，
  // 若还按老规则拦，用户一设密码「合并到老账号」入口就消失，等于把人往注销重登的路上逼。
  if (from.passSet !== false && !from.tempAcct) {
    return res.status(400).json({ error: '只有自动创建的临时账号才能合并，正式账号不需要合并' });
  }
  const body = req.body || {};
  const target = findUserLoose(String(body.username || '').trim());
  // 12-02：这里也按账号名 / 登录名 / 邮箱 / 手机号认人，统一文案防枚举
  if (!target) return res.status(401).json({ error: '账号或密码错误' });
  if (target.id === from.id) return res.status(400).json({ error: '这就是当前账号，不用合并' });
  if (target.wechat && target.wechat.openid) {
    return res.status(400).json({ error: '该账号已经绑定了别的微信，请先用那个微信登录并解绑' });
  }
  if (!checkPassword(target, String(body.password || ''))) return res.status(401).json({ error: '账号或密码错误' });

  const openid = String(from.wechat.openid);
  const moved = mergeWechatAccountInto(from, target);
  // 合并等于"这个微信正式绑到了老账号上"（校验过老账号密码），原来走 mode=bind 能拿的 300 盏
  // 这里补发一次，否则扫码自动建号那条路会白丢一笔。幂等靠账号维度 wxBindBonusAt + 微信号哈希，
  // 一个微信号一辈子只能领一次，不会变成刷量口子，也不会重复发。
  const bonus = awardWxBindBonus(target, openid);
  touchActive(req, target);
  ensureLegacyNick(target);
  setSession(res, target, true, 'pass');   // 目标账号密码刚验过
  res.json({
    ok: true, merged: true,
    username: target.username,
    nickname: target.nickname || '',
    displayName: displayNameOf(target.username),
    moved,
    bonus,
  });
});

// ================= 微信扫码登录（电脑网页 + 小程序码中转） =================
// 个人主体拿不到微信开放平台的「网站应用扫码登录」，用小程序码中转：
//   ① 网页 POST /api/auth/wxscan/start → 生成一次性 ticket（3 分钟有效）
//      → 服务端拿 access_token 调 getUnlimited 生成小程序码（scene=ticket）→ base64 直接给网页显示
//   ② 网页每 2 秒 GET /api/auth/wxscan/poll/:ticket
//   ③ 用户扫码打开小程序确认页（pages/wxlogin/index，scene 带回 ticket）
//      → 页内 wx.login 拿 code → POST /api/auth/wxscan/confirm
//   ④ 后端 code2session 换 openid → 已绑账号则把 ticket 置 confirmed
//   ⑤ 网页轮询到 ok → setSession 种 cookie → 销毁 ticket（取走即焚，一次性）
// 注意：扫码打开的是线上版小程序，确认页要随下个版本发布后才真正可用（生成码用 check_path:false 先放行）。
const WXSCAN_TTL = 3 * 60e3;                 // ticket 3 分钟有效
const wxscanTickets = new Map();             // ticket -> { createdAt, status: 'pending'|'confirmed', uid }
function wxscanCleanup() {
  const now = Date.now();
  for (const [t, s] of wxscanTickets) if (now - s.createdAt > WXSCAN_TTL) wxscanTickets.delete(t);
}
// 2026-12-03 修：原先这里用老接口 cgi-bin/token 自己缓存一份，B 端虚拟支付查单
// 又用 cgi-bin/stable_token 另存一份。同一个 appid 下后拿的 token 会把前一个顶废，
// 但两边缓存都以为手里的还有效 → 出小程序码撞 40001「access_token is invalid or
// not latest」（微信报错文案自己也建议改 stable_token）。现在共用 xpayToken 一份缓存。
async function wechatAccessToken(force) {
  if (WECHAT_CONF.mock) return 'mock_token';
  return xpayAccessToken(force);
}
// 出码统一入口：真撞上 40001（token 被顶掉）时强制刷新一次再试，
// 不然用户点「重新生成」还是读同一个坏缓存，只能干等两小时过期。
async function wxGetUnlimited(body) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await wechatAccessToken(attempt === 1);
    const r = await fetch('https://api.weixin.qq.com/wxa/getwxacodeunlimit?access_token=' + encodeURIComponent(token), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000)
    });
    const buf = Buffer.from(await r.arrayBuffer());
    const wxType = (r.headers.get('content-type') || '').split(';')[0].trim();
    if (wxType.startsWith('image/')) { buf.wxType = wxType; return buf; }
    let d = {}; try { d = JSON.parse(buf.toString('utf-8')); } catch { /* 非 JSON 也当失败 */ }
    if (d.errcode === 40001 && attempt === 0) continue;
    throw new Error('生成小程序码失败（' + (d.errcode || '?') + ' ' + (d.errmsg || '') + '）');
  }
}
// ① 网页发起：出码。WECHAT_MOCK 本地测试时不出真码，给一张占位 SVG（UI/轮询流程可测，扫不了）
app.post('/api/auth/wxscan/start', async (req, res) => {
  if (!WECHAT_ENABLED) return res.status(400).json({ error: '微信登录未配置' });
  if (!rateLimit('wxscan:' + clientIp(req), 30, 3600e3)) return res.status(429).json({ error: '操作过于频繁，请稍后再试' });
  wxscanCleanup();
  const ticket = crypto.randomBytes(12).toString('hex');
  wxscanTickets.set(ticket, { createdAt: Date.now(), status: 'pending', uid: null });
  try {
    if (WECHAT_CONF.mock) {
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="280" height="280" viewBox="0 0 280 280"><rect width="280" height="280" fill="#fff"/><rect x="8" y="8" width="264" height="264" fill="none" stroke="#07c160" stroke-width="4" stroke-dasharray="10 6"/><text x="140" y="132" text-anchor="middle" font-family="sans-serif" font-size="14" fill="#07c160">MOCK 二维码</text><text x="140" y="156" text-anchor="middle" font-family="monospace" font-size="11" fill="#666">${ticket.slice(0, 16)}</text></svg>`;
      return res.json({ ticket, qr: 'data:image/svg+xml;utf8,' + encodeURIComponent(svg), expiresIn: WXSCAN_TTL / 1000, mock: true });
    }
    const buf = await wxGetUnlimited({ scene: ticket, page: 'pages/wxlogin/index', check_path: false });
    res.json({ ticket, qr: 'data:image/png;base64,' + buf.toString('base64'), expiresIn: WXSCAN_TTL / 1000 });
  } catch (err) {
    wxscanTickets.delete(ticket);
    res.status(502).json({ error: err.message || '生成二维码失败，请稍后再试' });
  }
});
// ③ 小程序确认页调用：code + 二维码 scene 里的 ticket
app.post('/api/auth/wxscan/confirm', async (req, res) => {
  if (!WECHAT_ENABLED) return res.status(400).json({ error: '微信登录未配置' });
  if (!rateLimit('wxconfirm:' + clientIp(req), 60, 3600e3)) return res.status(429).json({ error: '操作过于频繁，请稍后再试' });
  wxscanCleanup();
  const body = req.body || {};
  const ticket = String(body.ticket || '').trim();
  const t = wxscanTickets.get(ticket);
  if (!t) return res.status(404).json({ error: '登录请求不存在或已过期，请回到电脑刷新二维码', expired: true });
  if (t.status === 'confirmed') return res.json({ ok: true, already: true });   // 幂等：重复确认不报错
  let openid;
  try { openid = await wechatResolveOpenid(body.code); }
  catch (err) { return res.status(400).json({ error: err.message }); }
  let user = users.find(u => u.wechat && u.wechat.openid === openid);
  let created = false;
  if (!user) {
    // 这个微信还没绑账号 —— 直接建号，把这次扫码登录做完。
    // 以前是回 needAccount 让用户在手机确认页二选一（绑定已有 / 创建新的），
    // 但扫码的人九成是"没有账号的新用户"，多这一问就把人卡在确认页（旧版小程序还会
    // 落到「出了点问题」）。少一步比多问一句重要：新号当场建好，电脑直接登录。
    // 真有老账号的：登录后到小程序「我的 → 绑定已有账号」，走 acct-choice-sheet 把
    // 收藏/灯火/作品整份合并过来（makeWechatUser 建的号 tempAcct=true，允许合并）。
    user = makeWechatUser(openid);
    user.regIp = ipKeyOf(req);
    user.regIpRaw = ipRawOf(req);   // 网页扫码建的号：出口就是本人网络，可以记
    users.push(user);
    saveUsers();
    created = true;
    try { pushChronicleWelcome(user); } catch (e) { /* 消息失败不影响登录 */ }
  }
  touchActive(req, user);
  ensureLegacyNick(user);
  t.status = 'confirmed';
  t.uid = user.id;
  t.created = created;
  res.json({ ok: true, created, username: user.username, displayName: displayNameOf(user.username) });
});
// ②⑤ 网页轮询：pending / expired / ok（ok 时种会话并销毁 ticket）
app.get('/api/auth/wxscan/poll/:ticket', (req, res) => {
  wxscanCleanup();
  const ticket = String(req.params.ticket || '').trim();
  const t = wxscanTickets.get(ticket);
  if (!t) return res.json({ status: 'expired' });
  if (t.status !== 'confirmed') return res.json({ status: t.status });
  const user = users.find(u => u.id === t.uid);
  wxscanTickets.delete(ticket);
  if (!user) return res.json({ status: 'expired' });
  setSession(res, user, true, 'wechat');
  touchActive(req, user);
  // 同 /api/login：前端拿这个响应直接建登录态，passSet / 别名必须带上（否则弹窗误判「当前密码」）
  // created：这次扫码顺手建的新号（网页端要提示一句，否则用户会纳闷"我啥时候建的号"）
  res.json({ status: 'ok', created: !!t.created, username: user.username, nickname: user.nickname || '', displayName: displayNameOf(user.username),
    // 同 /api/login：扫码登录也是拿响应直接建登录态，头像一起带上，别只给首字（2026-12-02）。
    ...avatarViewOf(user),
    passSet: user.passSet !== false, alias: user.alias || '', aliasNextAt: aliasNextAt(user),
    tempAcct: user.passSet === false || !!user.tempAcct,   // 同 /api/login：弹窗据此决定给不给登录名栏
    wechat: !!user.wechat });
});

// ---- 小程序分享海报二维码 ----
// 海报上印的小程序码：scene 带「作品 id + 分享者 id」，扫码直达小程序详情页，
// 详情页解析 scene 后上报 /api/ref/visit，走和网页分享链接同一套送灯火体系。
// scene 预算：'w:' + workId(12) + ':' + uid(13) = 28 字符 ≤ 微信 32 上限；超长就退化为不带归因的码。
// 同一 workId+ref 的 scene 是确定的，码永远长一样 → 内存缓存，不重复消耗微信生成配额。
const POSTER_SCENE_MAX = 32;
const posterQrCache = new Map();   // key: workId|uid → dataURL
const POSTER_QR_CACHE_MAX = 300;

// 海报封面跟二维码一起下发：小程序里 wx.getImageInfo / <image> 属于 downloadFile 请求，
// 后台没配合法域名时封面拉不到，海报会整块退化成「渐变+首字」占位。这里在服务端把封面
// 压成 jpeg base64，走 /api/mini/poster 这条已经配好的 wx.request 通道，彻底绕开域名白名单。
// 缓存键带 mtime：作者换封面（新文件名或覆盖旧文件）后下次生成就能拿到新图。
const posterCoverCache = new Map();   // key: 封面路径|mtime → { cover, coverW, coverH }
const POSTER_COVER_CACHE_MAX = 120;
async function posterCoverOf(w) {
  const rel = String(w.image || w.thumb || '').trim();
  if (!/^\/uploads\/[^/\\]+$/.test(rel)) return {};   // 只认站内上传文件，外链与目录穿越一律不下发
  const src = path.join(UPLOAD_DIR, path.basename(rel));
  if (!fs.existsSync(src) || !sharpLib) return {};    // sharp 没装就别塞原图，小程序端会退回老路
  let mtime = 0;
  try { mtime = fs.statSync(src).mtimeMs; } catch { return {}; }
  const key = rel + '|' + mtime;
  if (posterCoverCache.has(key)) return posterCoverCache.get(key);
  try {
    // 海报导出 1125×1800、封面区 1125×630：1125 宽足够清晰；jpeg 在小程序 canvas 里最稳
    const { data, info } = await sharpLib(src).rotate()
      .resize({ width: 1125, withoutEnlargement: true })
      .jpeg({ quality: 82 })
      .toBuffer({ resolveWithObject: true });
    const val = {
      cover: 'data:image/jpeg;base64,' + data.toString('base64'),
      coverW: info.width, coverH: info.height
    };
    if (posterCoverCache.size >= POSTER_COVER_CACHE_MAX) {
      posterCoverCache.delete(posterCoverCache.keys().next().value);
    }
    posterCoverCache.set(key, val);
    return val;
  } catch { return {}; }
}

app.post('/api/mini/poster', async (req, res) => {
  if (!rateLimit('poster:' + clientIp(req), 30, 3600e3)) return res.status(429).json({ error: '操作过于频繁，请稍后再试' });
  const body = req.body || {};
  const workId = String(body.workId || '').trim().slice(0, 40);
  const w = works.find(x => x.id === workId && isVisible(x));
  if (!w) return res.status(404).json({ error: '作品不存在或未上线' });
  const user = currentUser(req);
  const uid = user ? user.id : '';
  let scene = 'w:' + workId + (uid ? ':' + uid : '');
  if (scene.length > POSTER_SCENE_MAX) { scene = 'w:' + workId; }   // 归因放不下：出无归因的码，海报照常能用
  const cacheKey = scene;
  const posterExtra = await posterCoverOf(w);   // 封面随码一起下发；拿不到就返回 {}，小程序端自己兜底
  if (posterQrCache.has(cacheKey)) return res.json({ qr: posterQrCache.get(cacheKey), cached: true, ...posterExtra });
  try {
    if (WECHAT_CONF.mock) {
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="430" height="430"><rect width="430" height="430" fill="#fff"/><rect x="10" y="10" width="410" height="410" fill="none" stroke="#c8cbe0" stroke-width="6" stroke-dasharray="14 10"/><text x="215" y="205" text-anchor="middle" font-size="26" fill="#8a8fa3" font-family="sans-serif">MOCK 小程序码</text><text x="215" y="245" text-anchor="middle" font-size="18" fill="#b0b4c8" font-family="sans-serif">' + scene + '</text></svg>';
      const url = 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
      if (posterQrCache.size >= POSTER_QR_CACHE_MAX) {
        const first = posterQrCache.keys().next().value;
        posterQrCache.delete(first);
      }
      posterQrCache.set(cacheKey, url);
      return res.json({ qr: url, mock: true, scene, ...posterExtra });
    }
    if (!WECHAT_ENABLED) return res.status(400).json({ error: '海报二维码暂不可用（微信未配置）' });
    const buf = await wxGetUnlimited({ scene, page: 'pages/detail/index', check_path: false, width: 430 });
    const qr = 'data:image/png;base64,' + buf.toString('base64');
    if (posterQrCache.size >= POSTER_QR_CACHE_MAX) {
      const first = posterQrCache.keys().next().value;
      posterQrCache.delete(first);
    }
    posterQrCache.set(cacheKey, qr);
    res.json({ qr, scene, ...posterExtra });
  } catch (err) {
    res.status(502).json({ error: err.message || '生成海报二维码失败，请稍后再试' });
  }
});

// 小程序专栏用：本站小程序自己的码（扫码直接进橱窗首页，不带任何归因）
// 和海报码同一个缓存池，生一次存一天够用
app.get('/api/mini/self-qr', async (req, res) => {
  if (!rateLimit('selfqr:' + clientIp(req), 120, 3600e3)) return res.status(429).json({ error: '请求太频繁' });
  const cacheKey = 'self:home';
  if (posterQrCache.has(cacheKey)) return res.json({ qr: posterQrCache.get(cacheKey), cached: true });
  try {
    if (WECHAT_CONF.mock) {
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="430" height="430"><rect width="430" height="430" fill="#fff"/><rect x="10" y="10" width="410" height="410" fill="none" stroke="#c8cbe0" stroke-width="6" stroke-dasharray="14 10"/><text x="215" y="205" text-anchor="middle" font-size="26" fill="#8a8fa3" font-family="sans-serif">MOCK 小程序码</text><text x="215" y="245" text-anchor="middle" font-size="18" fill="#b0b4c8" font-family="sans-serif">造梦橱窗</text></svg>';
      const url = 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
      posterQrCache.set(cacheKey, url);
      return res.json({ qr: url, mock: true });
    }
    if (!WECHAT_ENABLED) return res.status(400).json({ error: '小程序码暂不可用（微信未配置）' });
    const buf = await wxGetUnlimited({ scene: 'col', page: 'pages/index/index', check_path: false, width: 430 });
    const qr = 'data:image/png;base64,' + buf.toString('base64');
    if (posterQrCache.size >= POSTER_QR_CACHE_MAX) posterQrCache.delete(posterQrCache.keys().next().value);
    posterQrCache.set(cacheKey, qr);
    res.json({ qr });
  } catch (err) {
    res.status(502).json({ error: err.message || '生成小程序码失败' });
  }
});

// ---- 推广联盟专属邀请码（2026-12-11）----
// 小程序「推广联盟」页「保存邀请海报」用：scene = 'r:<邀请人 uid>'，落地 pages/index/index。
// 首页 onLoad 解析出 r: 前缀 → setPendingRef + refVisit；好友之后微信一键登录建号时，
// creditShareRegister 会把邀请人记成 invitedBy，返现（affiliate.js）与邀请注册奖励都认这条关系。
// 同一邀请人的码恒定 → 和作品海报共用缓存池，不重复消耗微信生成配额。
// 必须登录：邀请码 = 身份，游客拿不到（未登录时前端只给「登录」按钮）。
app.post('/api/mini/invite-poster', async (req, res) => {
  const user = currentUser(req);
  if (!user) return res.status(401).json({ error: '登录后才能生成专属邀请码' });
  if (!rateLimit('inviteposter:' + user.id, 30, 3600e3)) return res.status(429).json({ error: '操作太频繁，请稍后再试' });
  const scene = 'r:' + user.id;
  const nickname = displayNameOf(user.username) || user.nickname || '朋友';
  if (posterQrCache.has(scene)) return res.json({ qr: posterQrCache.get(scene), cached: true, scene, nickname });
  try {
    if (WECHAT_CONF.mock) {
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="430" height="430"><rect width="430" height="430" fill="#fff"/><rect x="10" y="10" width="410" height="410" fill="none" stroke="#c8cbe0" stroke-width="6" stroke-dasharray="14 10"/><text x="215" y="205" text-anchor="middle" font-size="26" fill="#8a8fa3" font-family="sans-serif">MOCK 邀请码</text><text x="215" y="245" text-anchor="middle" font-size="18" fill="#b0b4c8" font-family="sans-serif">' + scene + '</text></svg>';
      const url = 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
      posterQrCache.set(scene, url);
      return res.json({ qr: url, mock: true, scene, nickname });
    }
    if (!WECHAT_ENABLED) return res.status(400).json({ error: '邀请码暂不可用（微信未配置）' });
    const buf = await wxGetUnlimited({ scene, page: 'pages/index/index', check_path: false, width: 430 });
    const qr = 'data:image/png;base64,' + buf.toString('base64');
    if (posterQrCache.size >= POSTER_QR_CACHE_MAX) posterQrCache.delete(posterQrCache.keys().next().value);
    posterQrCache.set(scene, qr);
    res.json({ qr, scene, nickname });
  } catch (err) {
    res.status(502).json({ error: err.message || '生成邀请码失败，请稍后再试' });
  }
});

// 网页「用微信头像」（2026-12-10 站长定）：网页端取不到微信头像（chooseAvatar 是小程序专属、
// 站上也没有公众号网页授权），所以点按钮出小程序码、直达「我的」页，让用户在小程序里点
// 「用微信头像」设好再回网页刷新。落 pages/mine/index；同码恒定 → 进海报码缓存池，不重复消耗微信配额。
app.get('/api/mini/avatar-qr', async (req, res) => {
  if (!rateLimit('avatarqr:' + clientIp(req), 120, 3600e3)) return res.status(429).json({ error: '请求太频繁' });
  const cacheKey = 'avatar:mine';
  if (posterQrCache.has(cacheKey)) return res.json({ qr: posterQrCache.get(cacheKey), cached: true });
  try {
    if (WECHAT_CONF.mock) {
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="430" height="430"><rect width="430" height="430" fill="#fff"/><rect x="10" y="10" width="410" height="410" fill="none" stroke="#c8cbe0" stroke-width="6" stroke-dasharray="14 10"/><text x="215" y="205" text-anchor="middle" font-size="26" fill="#8a8fa3" font-family="sans-serif">MOCK 小程序码</text><text x="215" y="245" text-anchor="middle" font-size="18" fill="#b0b4c8" font-family="sans-serif">造梦橱窗·我的</text></svg>';
      const url = 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
      posterQrCache.set(cacheKey, url);
      return res.json({ qr: url, mock: true });
    }
    if (!WECHAT_ENABLED) return res.status(400).json({ error: '小程序码暂不可用（微信未配置）' });
    const buf = await wxGetUnlimited({ scene: 'av', page: 'pages/mine/index', check_path: false, width: 430 });
    const qr = 'data:image/png;base64,' + buf.toString('base64');
    if (posterQrCache.size >= POSTER_QR_CACHE_MAX) posterQrCache.delete(posterQrCache.keys().next().value);
    posterQrCache.set(cacheKey, qr);
    res.json({ qr });
  } catch (err) {
    res.status(502).json({ error: err.message || '生成小程序码失败' });
  }
});

// 网页「送灯火」面板的「小程序看广告，替 TA 送 50 盏」：出一张直达该作品详情页的小程序码，
// scene='w:<作品id>' 和海报码同一套解析——扫码落在小程序详情页，底部就是「看广告替作品点灯」。
// 同作品 scene 确定，码永远长一样 → 进海报码同一个缓存池，不重复消耗微信生成配额。
app.get('/api/mini/tip-qr', async (req, res) => {
  const workId = String(req.query.workId || '').trim().slice(0, 40);
  if (!works.find(x => x.id === workId && isVisible(x))) return res.status(404).json({ error: '作品不存在或未上线' });
  if (!rateLimit('tipqr:' + clientIp(req), 60, 3600e3)) return res.status(429).json({ error: '请求太频繁' });
  const cacheKey = 'tipqr:' + workId;
  if (posterQrCache.has(cacheKey)) return res.json({ qr: posterQrCache.get(cacheKey), cached: true, scene: 'w:' + workId });
  try {
    if (WECHAT_CONF.mock) {
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="430" height="430"><rect width="430" height="430" fill="#fff"/><rect x="10" y="10" width="410" height="410" fill="none" stroke="#c8cbe0" stroke-width="6" stroke-dasharray="14 10"/><text x="215" y="205" text-anchor="middle" font-size="26" fill="#8a8fa3" font-family="sans-serif">MOCK 小程序码</text><text x="215" y="245" text-anchor="middle" font-size="18" fill="#b0b4c8" font-family="sans-serif">' + workId + '</text></svg>';
      const url = 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
      posterQrCache.set(cacheKey, url);
      return res.json({ qr: url, mock: true, scene: 'w:' + workId });
    }
    if (!WECHAT_ENABLED) return res.status(400).json({ error: '小程序码暂不可用（微信未配置）' });
    const buf = await wxGetUnlimited({ scene: 'w:' + workId, page: 'pages/detail/index', check_path: false, width: 430 });
    const qr = 'data:image/png;base64,' + buf.toString('base64');
    if (posterQrCache.size >= POSTER_QR_CACHE_MAX) posterQrCache.delete(posterQrCache.keys().next().value);
    posterQrCache.set(cacheKey, qr);
    res.json({ qr, scene: 'w:' + workId });
  } catch (err) {
    res.status(502).json({ error: err.message || '生成小程序码失败，请稍后再试' });
  }
});

// ---- 「查看投放效果」：每个小程序推广位出一张直达对应页面的码 ----
// 小程序里的页面在网页上看不到，投放的人想亲眼确认位子长什么样、广告落在哪——
// 按位出码：扫开直达对应页面（首页 / 酒馆 / 详情 / 星梦榜 / 发现）。
// 2026-12-01 起 mini-rank-line（榜单）与 mini-feat-line（发现）各出一张码；
// 旧合并单 mini-line-combined 仍由前端拆成这两张码，不用再多存一个页面路径。
// 位数固定 → 每位只真正调微信一次。这里单开一个池子，存「原始二进制 + 类型」而不是 dataURI：
// 前端走 ?raw=1 直接把它当图片加载，就能吃到浏览器 HTTP 缓存，第二次打开是瞬开
//（dataURI 塞在 JSON 里是存不进浏览器缓存的，每次都得等接口跑一趟）。
// 不带 raw 的老形态照旧返回 dataURI，兼容别的调用方。
const MINI_PEEK_PAGES = {
  'mini-home-first': 'pages/index/index',
  'mini-bar': 'pages/bar/index',
  'mini-detail': 'pages/detail/index',
  'mini-rank-line': 'pages/rank/index',
  'mini-feat-line': 'pages/featured/index',
  // 推广补灯：兑换页灯火不够时引导创作者去小程序看广告补灯，码直达「我的」页（scene=pad 页内亮卡）
  'promo-ad': 'pages/mine/index',
  // 网页签到卡的「看广告 +30」：码直达「我的」页（scene=ad 页内高亮签到卡里那张看视频卡）
  'ck-ad': 'pages/mine/index'
};
const peekQrCache = new Map();   // key: peek:<slot>[:<scene>] → { type, buf, etag }
const PEEK_QR_CACHE_MAX = 40;

// 详情页的码必须落在某一件真实作品上：详情页只认 ?id= / scene=w:<作品id>，
// 不带编号的码扫开就是一张「缺少作品编号」的死页。挑一件最热、且不需要灯火解锁的——
// 扫进去能看到完整内容，才看得出评论区上方那条广告落在哪。
// 指定了就用指定那件（《怀旧游戏收纳盒》：内容完整、评论区有人聊，看效果更直观）；
// 它下架或被隐藏了就退回自动挑最热的一件，码不会因此生成失败。
const MINI_PEEK_DETAIL_WORK = 'mw6a551zc4p9';
function peekDetailScene(req) {
  const list = publicWorks(req).filter(w => !(w.paidModel === 'lamp' && normLampPrice(w.lampPrice) > 0));
  if (!list.length) return '';
  const pick = list.find(w => w.id === MINI_PEEK_DETAIL_WORK);
  if (pick) return 'w:' + pick.id;
  list.sort((a, b) => score(b) - score(a));
  return 'w:' + list[0].id;
}

function putPeekQr(key, type, buf) {
  const rec = { type, buf, etag: crypto.createHash('sha1').update(buf).digest('hex').slice(0, 16) };
  if (peekQrCache.size >= PEEK_QR_CACHE_MAX) peekQrCache.delete(peekQrCache.keys().next().value);
  peekQrCache.set(key, rec);
  return rec;
}

function sendPeekQr(req, res, rec, cached) {
  if (String(req.query.raw || '') === '1') {
    // 码的内容是定的（位固定、详情页挑中的作品也钉在 key 里），给一周浏览器缓存：
    // 再点「看效果」直接读本地，不用等微信生码
    res.set('Cache-Control', 'public, max-age=604800');
    res.set('ETag', '"' + rec.etag + '"');
    res.type(rec.type);
    return res.send(rec.buf);
  }
  return res.json({ qr: 'data:' + rec.type + ';base64,' + rec.buf.toString('base64'), cached: !!cached });
}

app.get('/api/mini/peek-qr', async (req, res) => {
  const slot = String(req.query.slot || '').trim();
  const page = MINI_PEEK_PAGES[slot];
  if (!page) return res.status(400).json({ error: '未知的位置' });
  if (!rateLimit('peekqr:' + clientIp(req), 60, 3600e3)) return res.status(429).json({ error: '请求太频繁' });
  // 详情页那一位：第一次挑中的作品就钉住（scene 进缓存 key），别每次换一件
  let scene = 'peek';
  if (slot === 'promo-ad') scene = 'pad';   // 推广补灯：固定落「我的」页，页内按 scene 亮推广补灯卡
  // 网页签到卡看广告：码里带上网页账号 id（scene=ad:<uid>），小程序落地时比对当前登录
  // 的账号——不是同一个就当场警告「灯火会记到当前账号、网页不会到账」，别让人白看一支
  // 广告才发现记错账。缓存 key 也按 scene 走（不同账号的码内容不同）。
  if (slot === 'ck-ad') {
    const u = requireUser(req, res);
    if (!u) return;
    scene = 'ad:' + u.id;
  }
  if (slot === 'mini-detail') {
    const prefix = 'peek:mini-detail:';
    const pinned = [...peekQrCache.keys()].find(k => k.startsWith(prefix));
    scene = pinned ? pinned.slice(prefix.length) : peekDetailScene(req);
    if (!scene) return res.status(400).json({ error: '站里还没有能打开的作品，先去逛逛再来' });
  }
  const cacheKey = 'peek:' + slot + (slot === 'mini-detail' || slot === 'ck-ad' ? ':' + scene : '');
  const hit = peekQrCache.get(cacheKey);
  if (hit) return sendPeekQr(req, res, hit, true);
  try {
    if (WECHAT_CONF.mock) {
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="430" height="430"><rect width="430" height="430" fill="#fff"/><rect x="10" y="10" width="410" height="410" fill="none" stroke="#c8cbe0" stroke-width="6" stroke-dasharray="14 10"/><text x="215" y="205" text-anchor="middle" font-size="26" fill="#8a8fa3" font-family="sans-serif">MOCK 小程序码</text><text x="215" y="245" text-anchor="middle" font-size="18" fill="#b0b4c8" font-family="sans-serif">' + page + '</text></svg>';
      return sendPeekQr(req, res, putPeekQr(cacheKey, 'image/svg+xml', Buffer.from(svg)), false);
    }
    if (!WECHAT_ENABLED) return res.status(400).json({ error: '小程序码暂不可用（微信未配置）' });
    const buf = await wxGetUnlimited({ scene, page, check_path: false, width: 430 });
    const wxType = buf.wxType || 'image/png';
    // 微信回的是 jpeg 还是 png 不一定，按它给的类型回，别写死
    return sendPeekQr(req, res, putPeekQr(cacheKey, wxType, buf), false);
  } catch (err) {
    res.status(502).json({ error: err.message || '生成小程序码失败，请稍后再试' });
  }
});

// ---- 「看广告」通用场景码：网页上任何「先看支广告才放行」的操作，出这张码让人扫码 ----
// 一件事：用户扫这张码 → 小程序里看完一支广告 → 服务端记下「这个人在这个场景看完了」。
// 与灯火无关：不发灯火、不占看广告领灯火那 3 次额度、不看余额。
// scene 是业务自己起的名字（≤24 位小写字母数字 - _），扫开直达 pages/adview 并原样透传；
// 一个场景一张码，内容固定，生成一次就进缓存（raw=1 直接当图片加载，吃浏览器缓存）。
// 长度上限 24 是给微信 scene 32 字符留余量。
const AD_SEEN_SCENE_RE = /^[a-z0-9][a-z0-9_-]{0,23}$/;
app.get('/api/qr/ad', async (req, res) => {
  // 跨站票据：?t=<票号> 出的码，里面塞 tk<票号>，扫开还是同一个 pages/adview
  if (req.query.t) {
    const id = String(req.query.t).trim().toLowerCase();
    if (!AD_TICKET_ID_RE.test(id)) return res.status(400).json({ error: '票据号不合法' });
    if (!adTicketsLoad()[id]) return res.status(404).json({ error: '这张票已经过期，回页面刷新出一张新的' });
    if (!rateLimit('adqr:' + clientIp(req), 60, 3600e3)) return res.status(429).json({ error: '请求太频繁' });
    return adSceneQr(req, res, AD_TICKET_SCENE_PREFIX + id, 'adt:' + id);
  }
  const scene = String(req.query.scene || '').trim().toLowerCase();
  if (!AD_SEEN_SCENE_RE.test(scene)) return res.status(400).json({ error: '场景标识不合法（小写字母数字 - _，最多 24 位）' });
  if (!rateLimit('adqr:' + clientIp(req), 60, 3600e3)) return res.status(429).json({ error: '请求太频繁' });
  return adSceneQr(req, res, scene, 'ad:' + scene);
});

// 真出码：场景码与票据码共用同一段（只有 scene 和缓存 key 不同）
async function adSceneQr(req, res, scene, cacheKey) {
  const hit = peekQrCache.get(cacheKey);
  if (hit) return sendPeekQr(req, res, hit, true);
  try {
    if (WECHAT_CONF.mock) {
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="430" height="430"><rect width="430" height="430" fill="#fff"/><rect x="10" y="10" width="410" height="410" fill="none" stroke="#c8cbe0" stroke-width="6" stroke-dasharray="14 10"/><text x="215" y="205" text-anchor="middle" font-size="26" fill="#8a8fa3" font-family="sans-serif">MOCK 小程序码</text><text x="215" y="245" text-anchor="middle" font-size="18" fill="#b0b4c8" font-family="sans-serif">ad: ' + scene + '</text></svg>';
      return sendPeekQr(req, res, putPeekQr(cacheKey, 'image/svg+xml', Buffer.from(svg)), false);
    }
    if (!WECHAT_ENABLED) return res.status(400).json({ error: '小程序码暂不可用（微信未配置）' });
    const buf = await wxGetUnlimited({ scene, page: 'pages/adview/index', check_path: false, width: 430 });
    const wxType = buf.wxType || 'image/png';
    return sendPeekQr(req, res, putPeekQr(cacheKey, wxType, buf), false);
  } catch (err) {
    res.status(502).json({ error: err.message || '生成小程序码失败，请稍后再试' });
  }
}

// ---- Google 登录 / 绑定（与 GitHub 同构） ----
// start?mode=login   → 未登录也能走，登录后回到 next（默认首页）
// start?mode=bind    → 必须是已登录账号，把 Google 挂到当前账号上
app.get('/api/auth/google/start', (req, res) => {
  if (!GOOGLE_ENABLED) return goErrorRedirect(res, 'google_disabled');
  if (!rateLimit('gostart:' + clientIp(req), 30, 600e3)) return goErrorRedirect(res, 'too_frequent');
  const mode = req.query.mode === 'bind' ? 'bind' : 'login';
  const user = currentUser(req);
  if (mode === 'bind') {
    if (!user) return goErrorRedirect(res, 'bind_need_login');
    if (user.google && user.google.sub) return goErrorRedirect(res, 'google_already_bound');
  }
  goPruneStates();
  const state = crypto.randomBytes(20).toString('hex');
  GO_STATES.set(state, {
    mode,
    uid: mode === 'bind' ? user.id : '',
    next: safeNextPath(req.query.next),
    ref: String(req.query.ref || '').slice(0, 120),
    exp: Date.now() + GO_STATE_TTL
  });
  const url = new URL(GOOGLE_CONF.authBase + '/o/oauth2/v2/auth');
  url.searchParams.set('client_id', GOOGLE_CONF.clientId);
  url.searchParams.set('redirect_uri', goCallbackUrl(req));
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', GOOGLE_SCOPE);
  url.searchParams.set('state', state);
  url.searchParams.set('prompt', 'select_account');   // 多账号时让用户选哪个 Gmail
  res.redirect(url.toString());
});

app.get('/api/auth/google/callback', async (req, res) => {
  if (!GOOGLE_ENABLED) return goErrorRedirect(res, 'google_disabled');
  const { code, state, error } = req.query;
  const rec = state && GO_STATES.get(String(state));
  if (state) GO_STATES.delete(String(state));   // 一次性，防重放
  if (!rec || Date.now() > rec.exp) return goErrorRedirect(res, 'state_invalid');
  if (error) return goErrorRedirect(res, String(error) === 'access_denied' ? 'denied' : 'oauth_error');
  if (!code) return goErrorRedirect(res, 'oauth_error');
  if (!rateLimit('gocb:' + clientIp(req), 30, 600e3)) return goErrorRedirect(res, 'too_frequent');

  let g, gUser;
  try {
    const token = await goExchangeToken(code, goCallbackUrl(req));
    gUser = await goFetchUserinfo(token);
    g = goProfileOf(gUser);
  } catch (err) {
    console.warn('[google oauth] 换取用户信息失败:', err.message);
    return goErrorRedirect(res, 'oauth_error');
  }

  // ① 绑定到已登录账号
  if (rec.mode === 'bind') {
    const user = users.find(u => u.id === rec.uid);
    if (!user) return goErrorRedirect(res, 'bind_need_login');   // 跳转期间登出了
    const owner = users.find(u => u.google && u.google.sub === g.sub && u.id !== user.id);
    if (owner) return goErrorRedirect(res, 'google_taken');
    user.google = g;
    saveUsers();
    return res.redirect(withQuery(rec.next, 'google=bound'));
  }

  // ② 登录：按 sub 认人
  const existing = users.find(u => u.google && u.google.sub === g.sub);
  if (existing) {
    // 头像 / 昵称可能改过，每次登录顺手同步一次；绑定时间保留最早那次
    existing.google = { ...g, connectedAt: (existing.google && existing.google.connectedAt) || g.connectedAt };
    saveUsers();
    ensureLegacyNick(existing);
    setSession(res, existing, true, 'oauth');
    return res.redirect(withQuery(rec.next, 'google=login'));
  }

  // ③ 第一次来：Google 建号（随机密码 + passSet=false，登录后可以自己设密码）
  const user = makeGoogleUser(gUser);
  user.regIp = ipKeyOf(req);
  user.regIpRaw = ipRawOf(req);
  users.push(user);
  saveUsers();
  try { pushChronicleWelcome(user); } catch (e) { /* 消息失败不影响登录 */ }
  try { creditShareRegister(req, user, rec.ref); } catch (e) { /* 邀请奖励失败不影响登录 */ }
  setSession(res, user, true, 'oauth');
  res.redirect(withQuery(rec.next, 'google=new'));
});

// 解绑：Google 建号且还没设密码的不能解（同 GitHub 规则）
app.post('/api/me/google/unbind', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!user.google || !user.google.sub) return res.status(400).json({ error: '当前账号还没有绑定 Google' });
  if (user.passSet === false) {
    return res.status(400).json({ error: '请先设置一个登录密码，再解绑 Google，否则解绑后就登不进来了', needPassword: true });
  }
  delete user.google;
  saveUsers();
  res.json({ ok: true });
});

app.get('/api/me', (req, res) => {
  const user = currentUser(req);
  if (user) ensureLegacyNick(user);   // 永久免登录的老用户不会走登录接口，这里兜住「用账号」这个时机
  // 每天第一次打开站点就把「到访」那 2 盏发掉：网页首屏和小程序首页都会拉这个接口，漏不掉。
  // 不另开接口是刻意的——多一个接口就多一处「前端忘了调」，而到访奖励最怕的就是漏发。
  const arrived = grantArrive(user, req);
  const providers = { github: GH_ENABLED, google: GOOGLE_ENABLED, wechat: WECHAT_ENABLED };   // 没配对应登录方式时前端不显示入口
  // 任务角标（顶栏 /「我的」/ 设置页共用）：只有真登录了才算，游客恒为 0
  const taskClaimable = user ? taskBoardOf(user).claimable : 0;
  res.json(user
    ? {
        id: user.id,
        username: user.username, createdAt: user.createdAt,
        nickname: user.nickname || '',
        // 头像：avatar 空串 = 用首字母色块（前端据此决定渲不渲染 <img>）
        ...avatarViewOf(user),
        displayName: displayNameOf(user.username),
        nicknameNextAt: nickNextAt(user),
        blocked: Array.isArray(user.blocked) ? user.blocked : [],
        blockedUsers: Array.isArray(user.blockedUsers) ? user.blockedUsers : [],
        favs: Array.isArray(user.favs) ? user.favs : [],
        checkin: checkinView(user),
        // 「看广告」行为记录（与灯火无关）：{ <scene>: { done, day, count, at } }，网页拿它判断放行
        adSeen: adSeenView(user),
        arrive: { ...arriveView(user), given: arrived },   // given=true 只在「这一趟刚发」时为真，前端据此弹一次提示
        points: shareStatsOf(user.id).points,
        unreadNotices: notices.filter(n => n.userId === user.id && !n.read).length + dmUnreadCount(user),
        // 私信权限：all = 谁都能发；known = 只接收聊过的人（新会话会被拦，旧会话照常）
        dmPolicy: dmPolicyOf(user),
        // 私信内测：false = 这个账号还用不上私信（前端据此把 5 处入口全藏掉）。
        // 站长在主站点的数据里就是 site-owners.json / SITE_OWNERS 里那些人，不用另设白名单。
        dmBeta: dmBetaFor(user),
        // 消息提示偏好：{ announce, cats }——cats 里 false 的板块只进列表不弹窗
        noticePrefs: noticePrefsOut(user),
        // 发现页分类自定义（2026-11-18）：用户自己排的分类顺序 + 收起的分类。
        // 没存过是 null，前端当全默认；名字不校验是否在当前分类表里——后台改名/删分类后
        // 旧名留在档案里无害，前端渲染时自己过滤
        discLayout: discLayoutView(user),
        worksCount: works.filter(w => w.userId === user.id && !w.deleted).length,
        // 关注关系（2026-11-15）：个人中心的「关注 N」直接用它，不额外开接口
        followingCount: followingIds(user.id).length,
        followerCount: followerCount(user.id),
        // 个性地址：slug 为空表示还在用 /u/<账号id>；slugEligible 决定设置入口是否可点（前端不自己数作品）
        slug: slugOf(user),
        slugPath: authorPathOf(user),
        slugNextAt: slugNextAt(user),
        slugEligible: slugEligible(user),
        // 我的链接：作者主页档案行下面那一排小胶囊。绑过 GitHub 的自动算一条，不用作者手填
        links: profileLinksOf(user),
        // 个人介绍（作者主页档案区）：作者自己填的纯文本，没填是空串
        bio: bioOf(user),
        // 主页作品隐藏：true = 别人打开 /u/xxx 只看得到档案，看不到作品卡片（本人不受影响）
        hideWorks: user.hideWorks === true,
        // 整站壁纸：只给本人铺背景，不进公开主页数据；空串 = 没选
        siteWallpaper: siteWallpaperOf(user),
        passSet: user.passSet !== false,            // false = OAuth 建号还没设密码
        isSiteOwner: isSiteOwner(user),             // 站长：编辑作品时不显示「内容由我负责」承诺框（前端显示依据）
        // 管理后台入口显示依据：站长或名单管理员才亮「管理后台」；真正的鉴权仍在后台接口，这里只管显隐
        isAdmin: isSiteOwner(user) || isAdminName(user.username),
        alias: user.alias || '',                    // 登录别名（自己起的好记名字，登录用，不对外展示）
        aliasNextAt: aliasNextAt(user),
        // 临时号标记：还能不能走「合并到老账号」（passSet=false 是老数据兜底，见 merge 路由注释）
        tempAcct: user.passSet === false || !!user.tempAcct,
        // 邮箱绑定状态：只下发布尔值和脱敏地址，完整邮箱绝不出这个接口（密文也不下）
        hasEmail: !!user.emailHash,
        emailMasked: (user && user.email) ? maskEmailView(user.email) : '',
        // 实名核验状态：只下发 true/false，手机号本身绝不出这个接口（密文也不下，前端用不着）
        hasPhone: !!user.phoneHash,
        // 脱敏手机号（2026-12-29）：设置页「更换手机号」行显示当前绑定用；完整号码绝不出接口
        phoneMasked: (user && user.phone) ? maskPhone(sms.decPhone(user.phone)) : '',
        // 预留态（2026-11-19）：填过号码但还没验证。只给布尔值，号码同样不出接口；
        // 前端据此把「预留手机号」的入口换成「已预留，等核验开放」
        phoneKept: !!(user.phoneKeepHash && !user.phoneHash),
        // 首次核验的灯火额度（后台可调）：前端文案要显示具体数字，不能写死在页面里
        phoneBonus: phoneBonusPoints(),
        github: user.github && user.github.id
          ? {
              login: user.github.login || '',
              name: user.github.name || '',
              avatar: user.github.avatar || '',
              url: user.github.url || '',
              connectedAt: user.github.connectedAt || ''
            }
          : null,
        google: user.google && user.google.sub
          ? {
              sub: user.google.sub,
              name: user.google.name || '',
              email: user.google.email || '',
              emailVerified: user.google.emailVerified !== false,
              picture: user.google.picture || '',
              connectedAt: user.google.connectedAt || ''
            }
          : null,
        wechat: user.wechat && user.wechat.openid
          ? { connectedAt: user.wechat.connectedAt || '' }   // openid 不回传前端，用不上还泄露身份
          : null,
        // 没绑微信且没领过 → 前端在「微信未绑定」那一行显示「绑定 +300 盏灯火」
        wxBindBonus: wxBindBonusState(user),
        ghBindBonus: ghBindBonusState(user),
        // 「自动建号的号把账号设置好」这一笔：额度按来源分（微信建号 300 / GitHub·Google 建号 200）
        setupBonus: setupBonusStateOf(user),
        // 任务中心还有多少盏没领：入口上那个小红标就是它，别让前端自己算（口径要和服务端一致）
        taskClaimable: taskClaimable,
        providers
      }
    : { user: null, providers });
});

// 站头专用轻量登录态（2026-11-25）：独立页公共站头 /site-shell.js 拉这个。
// 刻意不复用 /api/me——那个会触发 grantArrive（到访奖励）和旧昵称兜底，
// 在勋章/形象/作曲这类私人页上拉它属于副作用。这里只回渲染胶囊需要的两样，没有写操作。
app.get('/api/me/brief', (req, res) => {
  res.set('Cache-Control', 'no-store');
  const u = currentUser(req);
  // 2026-12-11 站长定：独立页站头账户胶囊与首页用同款（真实头像+昵称+下拉菜单），
  // 不再另画灰色 user 图标版。这里多回头像与主页标识，仍是纯读、不触发 grantArrive/昵称兜底，
  // 守住「站头接口无副作用」的约定；头像白名单与前端 safeAvatarUrl(AVA_RE) 逐字一致。
  res.json({
    loggedIn: !!u,
    // 极简版分享归因（2026-12-19）：/r/<用户id> 认的只有 id（resolveShareUser 不认个性地址 slug），
    // 只回给登录者本人，极简版分享时用它拼带归因的地址；未登录给空串。
    id: u ? u.id : '',
    name: u ? displayNameOf(u.username) : '',
    avatar: u && /^\/uploads\/av-[A-Za-z0-9_-]+\.webp$/.test(String(u.avatar || '')) ? u.avatar : '',
    slug: u ? (slugOf(u) || u.id || '') : '',
    // 发现页名字开关（2026-12-19）：false = 本人选择隐藏，动态里只显示「有人」；默认 true 显示。
    // 纯读字段，不改 brief 的无副作用约定；极简版据此渲染开关初始态。
    feedShowName: u ? u.feedShowName !== false : true,
    // 2026-12-22：瞬间 IP 归属地开关，false = 本人选择不在瞬间上显示「来自 XX」；默认 true 显示。
    feedShowPlace: u ? u.feedShowPlace !== false : true,
    // 私信开关（2026-12-20 极简版放开私信）：与 /api/me 的 dmBeta 同源；false = 站长收口回内测，
    // 极简版据此收起私信入口和发现页「私信」标记，服务端 DM_BETA=closed 照旧 403 兜底。
    // 游客也要知道全站 DM 是否开着（dmOpen），不然发现页对游客还会标「私信」、登录后才发现关了。
    dmBeta: u ? dmBetaFor(u) : false,
    dmOpen: DM_OPEN
  });
});

// 发现页名字开关（2026-12-19）：决定本人在「发现」动态流里是否露出名字/头像。
// 口径（站长拍板）：
//   · 只作用于行为类动态（访问/点赞/收藏/评论）——这些是「我做过什么」，本人有权匿名；
//   · 上架、酒馆发帖、榜单冠军照旧实名（作品署名/内容本就公开，不在这个开关范围内）；
//   · 默认显示名字。关掉只在档案里存 feedShowName=false，开着不落字段（users.json 不攒 true）。
//   · 开关是本人意愿，判定放在读取侧（/api/lite/feed），这里只存，不做权限判断。
app.post('/api/me/feed-show-name', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!rateLimit('feedshow:' + user.id, 30, 60000)) {
    return res.status(429).json({ error: '改得太频繁了，稍后再试' });
  }
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  if (b.on === false) user.feedShowName = false;
  else delete user.feedShowName;   // 默认 = 显示，不留字段
  saveUsers();
  res.json({ ok: true, feedShowName: user.feedShowName !== false });
});

// 瞬间 IP 归属地开关（2026-12-22）：决定本人在「发现」瞬间动态上是否露出「来自 XX」城市标签。
// 与 feedShowName 同构：只存 false（关闭），开着不落字段；真正判定放在读取侧 /api/lite/feed。
app.post('/api/me/feed-show-place', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!rateLimit('feedshowplace:' + user.id, 30, 60000)) {
    return res.status(429).json({ error: '改得太频繁了，稍后再试' });
  }
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  if (b.on === false) user.feedShowPlace = false;
  else delete user.feedShowPlace;   // 默认 = 显示，不留字段
  saveUsers();
  res.json({ ok: true, feedShowPlace: user.feedShowPlace !== false });
});

// 任务中心（/tasks）：状态在服务端算好，前端只画。未登录 401，页面自己弹登录。
app.get('/api/tasks', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!rateLimit('tasks:' + user.id, 120, 3600e3)) return res.status(429).json({ error: '刷新太频繁，稍后再试' });
  const board = taskBoardOf(user);
  res.json({
    points: board.points,
    claimable: board.claimable,
    items: board.items,
    // 限时体验任务：注册合作产品 → 回传截图 → 审核后发灯火（与一次性账号任务分开算）
    limited: limitedTaskView(user.id),
    // 「更多赚灯火」那几条的实时状态：签到今天签没签、看广告还能不能看（前端不重复算规则）
    checkin: checkinView(user),
    setupBonus: setupBonusStateOf(user),
    providers: { github: GH_ENABLED, google: GOOGLE_ENABLED, wechat: WECHAT_ENABLED }
  });
});

// 限时任务：交注册截图。图先走 /api/uploads/intro 拿到站内 URL，这里只收 URL 不走 multer，
// 免得同一张图在两条上传链路上各存一份；服务端再验一次路径与文件是否真在盘上。
app.post('/api/tasks/limited/submit', async (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!rateLimit('ltask:' + user.id, 20, 3600e3)) return res.status(429).json({ error: '提交太频繁，稍后再试' });
  const b = req.body || {};
  const cfg = limitedTaskConf();
  if (limitedTaskClosed(cfg)) return res.status(400).json({ error: '这批限时任务已经结束' });
  // 灯火 0 的作品已从前台名单撤下：旧链接/缓存页面也不许再交截图领吉祥物（2026-12-01 同上）。
  const item = limitedTaskItems(cfg).find(x => x.id === String(b.itemId || '').slice(0, 40) && Number(x.points) > 0);
  if (!item) return res.status(400).json({ error: '这个产品不在当前任务名单里' });
  const shot = String(b.shot || '');
  if (!LIMITED_SHOT_RE.test(shot) || !fs.existsSync(path.join(UPLOAD_DIR, path.basename(shot)))) {
    return res.status(400).json({ error: '请先上传一张注册截图（jpg / png / webp，≤8MB）' });
  }
  const subs = limitedTaskSubmits();
  const mine = subs.filter(s => s && String(s.uid) === String(user.id));
  if (mine.some(s => s.itemId === item.id && s.status === 'approved')) {
    return res.status(400).json({ error: '这个任务已经领过灯火和吉祥物了，每个账号每个任务只发一次' });
  }
  if (mine.some(s => s.itemId === item.id && s.status === 'pending')) {
    return res.status(400).json({ error: '这份截图还在审核中，别重复提交' });
  }
  const day = ltDayKey();
  const used = new Set(mine.filter(s => ltDayKey(s.at) === day).map(s => s.itemId));
  if (!used.has(item.id) && used.size >= cfg.dailyLimit) {
    return res.status(400).json({ error: `每天最多做 ${cfg.dailyLimit} 个限时任务，明天再来` });
  }
  // 从 /mascots 点「体验产品领一只」进来时 URL 带 mascot，这里落库，审核通过就发这一只。
  // 没带 / 带了非法 id / 带免费的机器人：留空，让发放时自动挑一只没领过的。
  const wantMascot = String(b.mascot || '').trim().toLowerCase();
  const mascot = MASCOT_IDS.indexOf(wantMascot) >= 0 && wantMascot !== MASCOT_FREE_ID ? wantMascot : '';
  const rec = {
    id: 'lt-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    uid: String(user.id), itemId: item.id, itemName: item.name,
    shot, note: String(b.note || '').slice(0, 100), mascot,
    status: 'pending', at: Date.now(), handledAt: 0, handledBy: '', handleNote: '', points: 0
  };
  subs.push(rec);
  try { saveLimitedTaskSubmits(subs); }
  catch (e) {
    const idx = subs.indexOf(rec); if (idx >= 0) subs.splice(idx, 1);
    return res.status(500).json({ error: '提交没存上，请重试' });
  }
  // AI 初审（2026-11-29）：截图像注册证据就当场通过、灯火 + 一只吉祥物一起发；
  // 看不准 / 接口不可用留 pending 给人工，绝不自动放水。AI 要几秒，先落盘再审核，
  // 审核完重新读一份文件，免得这几秒里别人提交被旧数组覆盖。
  const ai = await aiReviewLimitedShot(shot, item.name, cfg.proofText);
  let autoApproved = false;
  try {
    const fresh = limitedTaskSubmits();
    const target = fresh.find(s => s && s.id === rec.id);
    if (target) {
      target.aiReview = ai;
      if (ai.pass === true) {
        target.status = 'approved';
        target.handledAt = Date.now();
        target.handledBy = 'AI 初审';
        target.handleNote = 'AI 识别为注册截图';
        target.points = limitedGrantPoints(cfg, item.id);
        saveLimitedTaskSubmits(fresh);
        grantLimitedTaskReward(target);
        autoApproved = true;
      } else {
        saveLimitedTaskSubmits(fresh);
        addNotice(user.id, {
          kind: 'system', link: '/tasks',
          title: `「${item.name}」注册截图已收到`,
          text: ai.pass === false
            ? 'AI 初审没能确认这是注册截图，已转人工核对；通过后灯火和一只吉祥物一起到账。'
            : `${ai.note || 'AI 初审暂不可用'}，已转人工核对；通过后灯火和一只吉祥物一起到账。`
        });
      }
    }
  } catch (e) {
    // 发奖失败不能把状态留在 approved：退回 pending，人工后台还能接着处理
    try {
      const fresh = limitedTaskSubmits();
      const target = fresh.find(s => s && s.id === rec.id);
      if (target && target.status === 'approved') {
        target.status = 'pending'; target.handledAt = 0; target.handledBy = ''; target.handleNote = ''; target.points = 0;
        saveLimitedTaskSubmits(fresh);
      }
    } catch { /* 回滚也失败就留给后台兜底 */ }
    autoApproved = false;
  }
  res.status(201).json({ ok: true, view: limitedTaskView(user.id), autoApproved });
});

// 后台：限时任务的待审队列 + 配置。名单本身从作品库现算，后台只改开关/截止/额度/截图要求。
app.get('/api/admin/limited-tasks', requireAdmin, (req, res) => {
  const cfg = limitedTaskConf();
  const all = limitedTaskSubmits().slice().sort((a, b) => (b.at || 0) - (a.at || 0));
  const doneByItem = limitedTaskDoneByWork();
  res.json({
    config: cfg,
    items: limitedTaskItems(cfg).map(it => ({
      ...it, stats: doneByItem[it.id] || { done: 0, pending: 0, rejected: 0 }
    })),
    doneByItem,
    pending: all.filter(s => s.status === 'pending').map(s => ({ ...s, grantPoints: limitedGrantPoints(cfg, s.itemId), user: (users.find(u => String(u.id) === String(s.uid)) || {}).username || '' })),
    handled: all.filter(s => s.status !== 'pending').slice(0, 80).map(s => ({ ...s, user: (users.find(u => String(u.id) === String(s.uid)) || {}).username || '' })),
    // AI 初审意见随记录下发（pending 的 spread 已经带了），后台列表统一显示，人工终审参考
    aiReviewed: all.filter(s => s && s.aiReview).length,
    stats: {
      pending: all.filter(s => s.status === 'pending').length,
      approved: all.filter(s => s.status === 'approved').length,
      rejected: all.filter(s => s.status === 'rejected').length,
      today: all.filter(s => ltDayKey(s.at) === ltDayKey()).length
    }
  });
});
app.post('/api/admin/limited-tasks/config', requireAdmin, (req, res) => {
  const b = req.body || {};
  const cfg = limitedTaskConf();
  cfg.enabled = b.enabled !== false;
  cfg.title = String(b.title || cfg.title).slice(0, 40);
  cfg.desc = String(b.desc || '').slice(0, 200);
  cfg.points = Math.max(0, Math.min(10000, parseInt(b.points, 10) || cfg.points));
  cfg.dailyLimit = Math.max(1, Math.min(10, parseInt(b.dailyLimit, 10) || cfg.dailyLimit));
  cfg.endsAt = String(b.endsAt || '').slice(0, 10);
  cfg.proofText = String(b.proofText || '').slice(0, 200);
  saveLimitedTaskConf(cfg);
  res.json({ ok: true, config: cfg });
});
// 单独改某个产品的灯火数：points 传 null / 空 = 撤掉覆盖，回到全局默认。
// 只动这一项，避免整份配置覆盖把别人刚改的开关/截止日冲掉。
app.post('/api/admin/limited-tasks/points', requireAdmin, (req, res) => {
  const b = req.body || {};
  const id = String(b.id || '').slice(0, 40);
  if (!id) return res.status(400).json({ error: '缺少作品 id' });
  const raw = b.points;
  let points = null;
  if (raw !== null && raw !== '' && raw !== undefined) {
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0 || n > 10000) return res.status(400).json({ error: '灯火数请填 0–10000 的整数' });
    points = Math.round(n);
  }
  const cfg = limitedTaskConf();
  const map = limitedPointsById(cfg.pointsById);
  if (points === null) delete map[id]; else map[id] = points;
  saveLimitedTaskConf({ ...cfg, pointsById: map });
  res.json({ ok: true, points: points == null ? cfg.points : points, pointsById: map });
});
app.post('/api/admin/limited-tasks/:id/review', requireAdmin, (req, res) => {
  const rec = limitedTaskSubmits().find(s => s && s.id === req.params.id);
  if (!rec) return res.status(404).json({ error: '找不到这份提交' });
  if (rec.status !== 'pending') return res.status(400).json({ error: '这条已经处理过了' });
  const action = (req.body || {}).action;
  if (action !== 'approve' && action !== 'reject') return res.status(400).json({ error: '操作不合法' });
  const note = String((req.body || {}).note || '').slice(0, 100);
  const cfg = limitedTaskConf();
  rec.status = action === 'approve' ? 'approved' : 'rejected';
  rec.handledAt = Date.now();
  rec.handledBy = adminWho(req) || '后台';
  rec.handleNote = note;
  rec.points = action === 'approve' ? limitedGrantPoints(cfg, rec.itemId) : 0;
  try { saveLimitedTaskSubmits(limitedTaskSubmits().map(s => s.id === rec.id ? rec : s)); }
  catch (e) { return res.status(500).json({ error: '保存审核结果失败' }); }
  if (action === 'approve') {
    grantLimitedTaskReward(rec);
  } else {
    addNotice(rec.uid, {
      kind: 'system', link: '/tasks',
      title: `「${rec.itemName || '限时任务'}」截图没通过`,
      text: note ? `审核意见：${note}。看清截图要求后可以重新上传，今天的任务名额不另扣。` : '截图没通过，看清截图要求后可以重新上传。'
    });
  }
  res.json({ ok: true, status: rec.status, points: rec.points });
});

// ================= 头像 =================
// 三个来源：本地上传 / GitHub / 微信（小程序 chooseAvatar），**落盘一律存站内**。
// 为什么不直接引用第三方 URL：GitHub 换头像后旧链接会 404（哈希路径），微信那边根本没有
// 可引用的地址（chooseAvatar 只给临时文件）；头像又是全站最高频的元素，挂一个空就是一片空白。
// 存本地还能顺手裁成 256 见方的 webp —— 40px 的评论头像不用再拉 460×460 的原图。
const AVATAR_FILE_RE = /^\/uploads\/av-[A-Za-z0-9_-]+\.webp$/;
const AVATAR_SRC_LABEL = { upload: '自己传的', github: 'GitHub 头像', wx: '微信头像' };
// 生效中的头像：只认自己写出来的那套文件名，脏数据/手改字段一律当没有（回落到首字母）
function avatarUrlOf(user) {
  const p = user && user.avatar;
  return (typeof p === 'string' && AVATAR_FILE_RE.test(p)) ? p : '';
}
function avatarSrcOf(user) {
  if (!avatarUrlOf(user)) return '';
  const s = user.avatarSrc;
  return AVATAR_SRC_LABEL[s] ? s : 'upload';
}
// 换头像时把上一张删掉，别让 /uploads 里堆一辈子用不上的图（失败不影响这次保存）
function dropAvatarFile(rel) {
  if (!rel || !AVATAR_FILE_RE.test(rel)) return;
  try { removeUpload(rel); } catch (e) { /* 删不掉就算了，不值得让用户重传 */ }
}
// 任何来源的图都走这里：解方向 → 居中裁 256 见方 → webp。
// 用 buffer 而不是文件路径：multer 刚写完的文件在 Windows 上让 libvips 直接 open 会偶发失败。
async function writeAvatarFile(buf, userId) {
  if (!sharpLib) throw new Error('服务器缺少图片处理组件');
  const name = 'av-' + String(userId || 'u').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 16)
    + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6) + '.webp';
  const out = path.join(UPLOAD_DIR, name);
  await sharpLib(buf, { failOn: 'none' }).rotate()
    .resize(256, 256, { fit: 'cover', position: 'attention' })   // attention：优先保住人脸所在的那块
    .webp({ quality: 82, effort: 4 }).toFile(out);
  return '/uploads/' + name;
}
// 落库 + 清旧图：三个来源共用，字段口径只写一遍
function applyAvatar(user, rel, src) {
  const old = avatarUrlOf(user);
  user.avatar = rel;
  user.avatarSrc = src;
  user.avatarAt = new Date().toISOString();
  saveUsers();
  if (old && old !== rel) dropAvatarFile(old);
}
function resetAvatar(user) {
  const old = avatarUrlOf(user);
  delete user.avatar;
  delete user.avatarSrc;
  delete user.avatarAt;
  saveUsers();
  if (old) dropAvatarFile(old);
}
// 上传通道：单文件、8MB 上限（头像用不着更大的，超了也白占内存）
const uploadAvatarFile = multer({
  storage,
  limits: { fileSize: 8 * 1024 * 1024, files: 1 },
  fileFilter: uploadTypeFilter
}).single('avatar');
// 前端据此显示「当前是哪种头像」，空串 = 首字母
function avatarViewOf(user) {
  return {
    avatar: avatarUrlOf(user),
    avatarSrc: avatarSrcOf(user),
    avatarSrcLabel: AVATAR_SRC_LABEL[avatarSrcOf(user)] || '',
    hasGithubAvatar: !!(user && user.github && user.github.avatar)
  };
}

// 上传一张图当头像（网页拖/选文件、小程序 chooseAvatar 都走这里，source=wx 只是记个来源）
// 会话识别放在收完文件之后：微信小程序**真机**的 wx.uploadFile 会把自定义的 Cookie 头
// 覆盖成空（HTTPS 下几乎必然，开发者工具里却正常），cookie 里的 sid 到不了服务端 ——
// 所以小程序把 sid 同时放进 multipart 表单，这里补一条表单 sid 通道（见
// zaomeng-mini/utils/api.js 的 uploadAvatar）。未登录时没账号可限流，先用 IP 兜一道，
// 免得白发请求白写临时文件。
app.post('/api/me/avatar', (req, res) => {
  if (!rateLimit('avatar-ip:' + clientIp(req), 30, 600000)) {
    return res.status(429).json({ error: '上传太频繁了，稍后再试' });
  }
  uploadAvatarFile(req, res, async (err) => {
    const tmp = req.file && req.file.path;
    const dropTmp = () => { if (tmp) fs.promises.unlink(tmp).catch(() => {}); };
    if (err) {
      dropTmp();
      const msg = err.code === 'LIMIT_FILE_SIZE' ? '图片不能超过 8MB' : '上传失败，换一张再试';
      return res.status(400).json({ error: msg });
    }
    if (!req.file) return res.status(400).json({ error: '没有收到图片' });
    const user = currentUser(req) || userBySid(String((req.body && req.body.sid) || ''));
    if (!user) {
      dropTmp();
      return res.status(401).json({ error: '请先登录' });
    }
    if (!rateLimit('avatar:' + user.id, 12, 600000)) {
      dropTmp();
      return res.status(429).json({ error: '换头像太频繁了，10 分钟后再试' });
    }
    // 只认图片 MIME：有人把 .html 改名成 .jpg 传上来，multer 不拦这个
    if (!/^image\//.test(String(req.file.mimetype || ''))) {
      dropTmp();
      return res.status(400).json({ error: '只能上传图片' });
    }
    try {
      const buf = await fs.promises.readFile(tmp);
      const rel = await writeAvatarFile(buf, user.id);
      const src = req.body && req.body.source === 'wx' ? 'wx' : 'upload';
      applyAvatar(user, rel, src);
      res.json({ ok: true, ...avatarViewOf(user) });
    } catch (e) {
      console.warn('[avatar] 处理失败:', e.message);
      res.status(400).json({ error: '这张图处理不了，换一张（jpg/png/webp）试试' });
    } finally {
      dropTmp();
    }
  });
});

// 用 GitHub 头像：服务端把图拉回来存本地，之后前端一律读 /uploads/av-*.webp
app.post('/api/me/avatar/github', async (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const url = (user.github && user.github.avatar) || '';
  if (!url) return res.status(400).json({ error: '先绑定 GitHub，才能用 GitHub 头像' });
  // 只允许 GitHub 的头像域名：这个 URL 虽然是 GitHub API 给的，仍然按外部输入对待（防 SSRF）
  let host = '';
  try { host = new URL(url).hostname.toLowerCase(); } catch (e) { /* 下面统一报错 */ }
  if (host !== 'avatars.githubusercontent.com') {
    return res.status(400).json({ error: 'GitHub 头像地址不可用，重新绑定一次 GitHub 试试' });
  }
  if (!rateLimit('avatar:' + user.id, 12, 600000)) {
    return res.status(429).json({ error: '换头像太频繁了，10 分钟后再试' });
  }
  try {
    const r = await fetch(url, {
      headers: { 'User-Agent': 'dream-window', Accept: 'image/*' },
      signal: AbortSignal.timeout(12000)
    });
    if (!r.ok) throw new Error('http ' + r.status);
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > 5 * 1024 * 1024) throw new Error('图片过大');
    const rel = await writeAvatarFile(buf, user.id);
    applyAvatar(user, rel, 'github');
    res.json({ ok: true, ...avatarViewOf(user) });
  } catch (e) {
    console.warn('[avatar] 拉取 GitHub 头像失败:', e.message);
    res.status(502).json({ error: '拉取 GitHub 头像失败，稍后再试' });
  }
});

// 恢复首字母头像
app.post('/api/me/avatar/reset', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  resetAvatar(user);
  res.json({ ok: true, ...avatarViewOf(user) });
});

// ================= 改昵称 =================
const NICK_COOLDOWN_MS = 7 * 24 * 3600e3;   // 昵称 7 天才能改一次，防改名刷屏
const NICK_GRACE_MS = 3 * 60e3;             // 改完 3 分钟内算「同一次改名的修正」：填错可立刻改回；7 天起算点不变，不能借此无限续期
// 12-09 站长：昵称同样放开 emoji（约束见 nameEmojiError），长度仍按字符数算。
const NICK_RE = /^[\w\u4e00-\u9fa5·\- \p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u200D\uFE0F]{2,16}$/u;

// 下次可改时间（毫秒时间戳，0 表示现在就能改）
function nickNextAt(user) {
  const last = user && Number(user.nicknameChangedAt || 0);
  if (!last) return 0;
  // 容错窗口内放行（给前端的 nicknameNextAt 也返回 0，网页/小程序都不拦）；
  // 窗口一过立刻恢复 7 天冷却，服务端 /api/me/nickname 再做一次硬校验兜底。
  if (Date.now() - last < NICK_GRACE_MS) return 0;
  const next = last + NICK_COOLDOWN_MS;
  return next > Date.now() ? next : 0;
}

// 是否处于「刚改完 3 分钟」的修正窗口：写入处据此决定要不要沿用原起算点
function nickInGrace(user) {
  const last = user && Number(user.nicknameChangedAt || 0);
  return !!last && (Date.now() - last < NICK_GRACE_MS);
}

// 昵称清洗 + 校验：注册、GitHub 建号、改昵称三处共用，规则只写一遍
// 返回 { nick, error, code }：nick 为空表示「用账号名当展示名」
// 昵称**允许重名**（和微信 / 微博 / 小红书一样：昵称是展示用的马甲，身份锚点是唯一的账号名 +
// 唯一的作者页 /u/<账号>）。硬性唯一会带来三个真问题：GitHub / Google 授权带回来的显示名可能是
// 别人已经在用的，建号就得偷偷给你改名；用户自己就想叫「老张」却不让注册；以及抢到「做产品的阿吉」
// 之后第二个人叫「做产品的阿吉 2」看着还是同一个人，治不了根。
// 所以唯一性只约束「系统随机生成的名字」这一条路径（randomFreeNick），用户手填的一律放行。
function nickTaken(nick, self) {
  if (!nick) return false;
  const low = nick.toLowerCase();   // 阿May / 阿may 视为同一个，别靠大小写钻空子
  return users.some(u => (!self || u.id !== self.id) && (u.nickname || '').toLowerCase() === low);
}
function nickParse(input, self) {
  const nick = String(input || '').replace(/[<>\r\n\t]/g, '').trim();
  if (!nick) return { nick: '' };
  if (self && nick === self.username) return { nick: '' };   // 填回账号名 = 恢复默认
  const emojiErr = nameEmojiError(nick, '昵称');
  if (emojiErr) return { error: emojiErr };   // 12-09：先给纯 emoji / 超量的专门提示
  if (!NICK_RE.test(nick)) {
    return { error: '昵称需 2-16 个字，可用中文、字母、数字、下划线、短横线、空格、emoji（最多 3 个、不能全是 emoji）' };
  }
  // 昵称才是公开展示的那个名字，冒充站方的风险比账号名更高：
  // 保留词、词根、形近（管理員/官方客服/adm1n）、导流词都按同一套规则拦
  const impErr = nameImpersonation(nick);
  if (impErr) {
    // 文案里保留「昵称」二字：前端靠它判断「随机名被拦 → 自动换一个」
    const msg = impErr.replace(/^这个名字/, '这个昵称').replace(/^名字里/, '昵称里');
    return { error: msg };
  }
  if (hitSensitive(nick)) return { error: '昵称包含敏感词，换一个吧' };
  // 昵称不能跟别人的账号名一模一样（也不分大小写），否则在页面上分不清是谁（防冒名）
  const clash = users.find(u => u.username.toLowerCase() === nick.toLowerCase() && (!self || u.id !== self.id));
  if (clash) return { error: '这个昵称和别人的账号名重了，换一个吧', code: 'name_taken' };
  return { nick };
}

// ================= 老用户补随机昵称 =================
// 现在注册都会带一个随机昵称，但更早的老用户 nickname 是空的，展示名直接回落到
// 随手拼的账号名（gallerytest1172 这种），上墙不好看。用账号（登录 / 带着 session 访问）时补一个。
// 规则（用户拍板）：
//   · 已经有昵称的 → 不动
//   · 账号名是汉字的 → 不动（汉字账号名本身就是不错的展示名）
//   · 其余（昵称空 + 字母数字账号名）→ 随机补一个昵称（注册同款词库），并发站内通知告知
// 只自动补一次（nickAutoAt 标记）：之后用户把昵称清空恢复默认，也不再自动塞名字。
// 词库与 frontend/app.js 注册预填保持一致（新老用户风格统一），改一边必须同步另一边。
//
// 2026-11-14 扩充：原来只有「做小程序的老张」一个句式（45×65≈2900 种），人一多就全是
// 「XX 的老X」，像同一批脚本注册的号。现在八套句式按权重摇：
//   A 做小程序的清和 20% / B 凌晨三点的小林 12% / C 需求翻译官老周 12% / D 在改第九版的老王 10%
//   E 夜里发光的猫 20% / F 第七个做插件的 8% / G 国服第一调参侠 12% / H 分号研究所所长 6%
// 组合数约 1.9 万。前 11 个动作 / 前 14 个称呼必须留在原位、不改顺序——
// 已经发出去的老名字都长这样，改了风格就断了。act 以英文字母收尾时和「的」之间留空格。
const NICK_ACTS = [
  // —— 原始词库（保留）——
  '做小程序', '做网站', '做 AI 应用', '做插件', '做游戏', '写代码', '做工具', '折腾 AI', '独立开发', '做产品', '做设计',
  // —— 端上 / 模型 / 数据 / 内容 / 增长 ——
  '做 App', '写前端', '写后端', '做自动化', '做机器人', '训练模型', '调模型', '玩提示词', '做副业', '做开源',
  '做笔记', '做效率工具', '做浏览器插件', '做小工具', '做数据看板', '做落地页', '做知识库', '做 Agent', '做工作流', '写脚本',
  '做爬虫', '做 SaaS', '做公众号', '做视频', '做内容', '做自媒体', '做增长', '做界面', '画原型', '做导航站',
  '做书签', '做翻译工具', '做问答机器人', '做语音应用',
  // —— 小东西 / 生活向：这块是「造梦橱窗」的主场，别只写技术名词 ——
  '做小游戏', '做记账本', '做倒数日', '做习惯打卡', '做电子书', '做播客', '做菜谱', '做像素画',
  '做壁纸站', '做配色工具', '做表单', '做简历', '做闹钟', '做便签', '做旅行手账', '做课程表',
  '做自习室', '做截图工具', '做词云', '做日程表', '做电子宠物', '做桌面挂件', '做图标', '做动效',
  '剪视频', '做数据清洗', '做订阅提醒', '做小夜灯'
];
const NICK_WHOS = [
  // —— 原始词库（保留）——
  '老张', '小李', '小王', '老陈', '阿May', '小周', '阿灿', '小满', '阿吉', '大鹏', '阿星', '小鹿', '老白', '阿飞',
  // —— 老X / 小X / 阿X / 大X 四组，都控制在 4 字以内，拼出来不超过昵称 16 字上限 ——
  '老刘', '老李', '老王', '老赵', '老孙', '老徐', '老黄', '老吴', '老郑', '老马', '老范', '老许',
  '小陈', '小林', '小杨', '小黄', '小徐', '小郭', '小何', '小高', '小罗', '小郑', '小梁', '小宋', '小唐', '小冯', '小苏', '小丁',
  '阿杰', '阿伟', '阿涛', '阿锋', '阿亮', '阿龙', '阿明', '阿华', '阿坤', '阿诚', '阿哲', '阿宁', '阿原', '阿泽', '阿木', '阿海', '阿德', '阿俊', '阿峰',
  '大熊', '大伟', '大康', '大川',
  // —— 再补一轮常见姓，摊薄「老张/小李」的密度 ——
  '老杨', '老何', '老罗', '老唐', '老宋', '老冯', '老蒋', '老谢', '老韩', '老曹', '老彭', '老程',
  '小魏', '小蒋', '小薛', '小潘', '小顾', '小钟', '小夏', '小常', '小温', '小严',
  '阿元', '阿楠', '阿鑫', '阿骏', '阿朗', '阿墨', '阿岚', '阿树',
  '大志', '大勇', '大磊', '大山',
  // —— 正名式的两个字名字：不是「老/小/阿」，读起来更像一个人 ——
  '清和', '子昂', '亦舟', '南风', '木木', '小野', '知夏', '半夏', '望舒', '拾一', '一鸣', '青禾',
  // —— 昵称式的名字：站里很多作者本来就用这种 id ——
  '橘子', '年糕', '薄荷', '青柠', '栗子', '柚子', '豆浆', '芝麻', '布丁', '芋圆', '麦芽', '馒头'
];
// B：时间 / 场景（自带「的」）
const NICK_SCENES = [
  '凌晨三点的', '下班路上的', '周日下午的', '周一早上的', '通宵之后的', '等编译的', '跑测试的', '加完班的',
  '深夜十二点的', '周末不休息的', '在改 bug 的', '被需求追着跑的', '看着进度条发呆的', '洗完澡才想到功能的',
  '孩子睡了以后的', '通勤四十分钟的', '午休做副业的', '在地铁上画原型的', '一边带娃一边写代码的', '开着两个编辑器的'
];
// C：职业绰号（不带姓）
const NICK_TITLES = [
  '前端焊工', '接口接线员', '需求翻译官', '像素修补匠', '配色纠结者', '排版强迫症', '命名困难户', '按钮调色师',
  '正则玩家', '日志侦探', '加载动画师', '空状态设计师', '报错观察员', '原型画手', '滚动条美学家', '弹窗守门人',
  '表格魔法师', '动效手艺人', '像素搬运工', '需求拆解员', '小屏适配员', '暗色模式信徒', '字体纠结者', '间距校准员'
];
// D：一句近况（自带「的」）
const NICK_STAGES = [
  '需求又改了的', '在改第九版的', '刚把 bug 修好的', '上线前夜的', '刚跑通第一版的', '正在删代码的',
  '准备重构的', '代码刚写完的', '刚被评审的', '第一版就上线的', '把 demo 存下来的', '又加了个功能的',
  '正在补注释的', '刚回滚完的', '还在调间距的', '刚把需求翻译完的', '刚下掉一个功能的', '正在想名字的',
  '在收尾的', '上线第二天又改的'
];
// E：造梦橱窗的意象（整名，不再拼称呼）
const NICK_IMAGES = [
  '夜里发光的猫', '会走路的台灯', '住在云端的鲸', '橱窗里的月亮', '修星星的人', '收集回声的人',
  '折纸飞机的人', '会自己充电的猫', '怕黑的萤火虫', '睡在键盘上的猫', '抽屉里的星星', '替月亮值班的人',
  '会写日记的闹钟', '住在玻璃罐里的海', '只在下雨出现的猫', '会飞的小台灯', '云上的守夜人', '深夜的缝补匠',
  '给月亮打补丁的人', '把梦折起来的人', '会说话的纸飞机', '窗台上的小行星', '把星星放回去的人',
  '夜市里的灯匠', '会走路的抽屉', '住在网页里的猫', '替人许愿的猫', '住在橱窗里的灯', '凌晨的摆渡人', '收灯的人'
];
// F：编号梗（「第七个做插件的」）
const NICK_NUMS = ['二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十七', '二十三', '四十二', '八十八'];
// G：自称头衔（「国服第一调参侠」「小区第一像素警察」）——段子味，但一读就知道在自嘲。
// 段位从「国服」一档档掉到「家里」，越掉越好笑，别只留国服那一个。
const NICK_RANKS = [
  '国服第一', '省服第一', '市服第一', '区服第一', '小区第一', '楼道第一', '工位第一', '家里第一', '全家第一',
  '楼下第一', '楼栋第一', '办公室第一'
];
const NICK_RANK_TITLES = [
  '调参侠', '复制粘贴大师', '删代码选手', '改需求选手', '像素警察', '分号守护者', '报错收藏家',
  '快捷键大师', '原型速写师', '空状态大师', '起名困难选手', '空格敏感者', '深夜提交选手',
  '自动化狂人', '加载动画专家', '间距测量员', '手搓轮子大师', '脚手架收藏家', '注释补写员',
  '样式调试员', '代码考古员', '视觉走查员', '配色辩论冠军', '两像素校准师', '发版选手', '回滚选手'
];
// H：江湖名号（「分号研究所所长」「报错收容所看门人」）——三截拼，比 G 更冷一点。
// 注意别用「管理员」：那两个字被 nameImpersonation 当冒充站方拦掉（RESERVED_ROOTS_ZH）。
const NICK_ORGS = ['研究所', '俱乐部', '收容所', '同好会', '互助会', '档案馆', '观察站'];
const NICK_ORG_THINGS = ['分号', '报错', '空状态', '暗色模式', '加载动画', '像素', '快捷键', '需求变更', '重构', '起名', '间距', '进度条', '按钮', '字体', '图标', '文案'];
const NICK_ORG_ROLES = ['所长', '会员', '会长', '常驻', '看门人', '荣誉会员', '名誉所长'];

const nickPick = arr => arr[(Math.random() * arr.length) | 0];
// 权重加起来 100：摇一个 0-100 的数，落到哪套用哪套
const NICK_MAKERS = [
  { w: 20, f: () => { const act = nickPick(NICK_ACTS); return act + (/[\w]$/.test(act) ? ' 的' : '的') + nickPick(NICK_WHOS); } },
  { w: 12, f: () => nickPick(NICK_SCENES) + nickPick(NICK_WHOS) },
  { w: 12, f: () => nickPick(NICK_TITLES) + nickPick(NICK_WHOS) },
  { w: 10, f: () => nickPick(NICK_STAGES) + nickPick(NICK_WHOS) },
  { w: 20, f: () => nickPick(NICK_IMAGES) },
  { w: 8, f: () => { const act = nickPick(NICK_ACTS); return '第' + nickPick(NICK_NUMS) + '个' + act + (/[\w]$/.test(act) ? ' 的' : '的'); } },
  { w: 12, f: () => nickPick(NICK_RANKS) + nickPick(NICK_RANK_TITLES) },
  { w: 6, f: () => nickPick(NICK_ORG_THINGS) + nickPick(NICK_ORGS) + nickPick(NICK_ORG_ROLES) }
];
function nickByTemplate() {
  let r = Math.random() * 100;
  for (const m of NICK_MAKERS) { r -= m.w; if (r < 0) return m.f(); }
  return NICK_MAKERS[0].f();
}
// 系统生成的随机名一律避开已被占用的（昵称允许用户手填重名，但系统自己造的名字不能撞：
// 一堆「做产品的阿吉」挂在墙上，是系统造成的困扰，不是用户造成的）。
// 两个调用方：老用户补名 ensureLegacyNick / 注册时预填名被占用的自动换名。
function randomFreeNick() {
  const taken = new Set(users.map(u => (u.nickname || '').toLowerCase()));
  for (let i = 0; i < 200; i++) {
    let cand = nickByTemplate();
    if (cand.length > 16) continue;                                  // 超长（理论上不会）直接重摇
    if (i > 60) cand = nickPick(NICK_WHOS) + String(((Math.random() * 90) | 0) + 10); // 组合快撞完时换小号格式兜底
    const { nick, error } = nickParse(cand, null);                   // 复用注册同一套校验（敏感词/保留字/撞账号名）
    if (nick && !error && !taken.has(nick.toLowerCase())) return nick;
  }
  return '小可爱' + String(Date.now()).slice(-5);                     // 兜底，理论上到不了
}
function ensureLegacyNick(user) {
  if (!user || user.nickname) return;                              // 有名字：不改
  if (/[\u4e00-\u9fa5]/.test(user.username || '')) return;         // 账号名是汉字：不改
  if (user.nickAutoAt) return;                                     // 只自动补一次
  const nick = randomFreeNick();
  if (!nick) return;
  user.nickname = nick;
  user.nickAutoAt = new Date().toISOString();
  // 注：不写 nicknameChangedAt —— 自动补名不算用户改名，之后第一次自己改名不受 7 天冷却限制
  saveUsers();
  addNotice(user.id, {
    kind: 'system',
    title: '给你起了个展示名：' + nick,
    text: '你之前一直顶着账号名「' + user.username + '」展示，不太上镜。系统刚随机给了你一个昵称「' + nick +
      '」，作品署名和评论都会用它。账号、登录、作品归属都不变；不喜欢的话，去「账号设置 → 改昵称」马上就能换成自己的（改完 3 分钟内填错可立刻改回；超过 3 分钟后，7 天内不能再改）。'
  });
}

app.post('/api/me/nickname', async (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!rateLimit('nick:' + clientIp(req), 10, 3600e3)) {
    return res.status(429).json({ error: '改得太频繁了，稍后再试' });
  }
  const raw = String((req.body && req.body.nickname) || '').replace(/[<>\r\n\t]/g, '').trim();
  // 传空 = 恢复默认（显示账号名），随时可以恢复，不受冷却限制
  const back = !raw || raw === user.username;
  if (!back) {
    const { error } = nickParse(raw, user);
    if (error) return res.status(400).json({ error });
    // AI 初审：昵称也过一遍智谱（免费），明确违规直接拒绝；AI 不可用时放行（敏感词兜底 + 后台可改）
    const ai = await aiReviewGate('用户昵称：' + raw);
    if (ai.pass === false) {
      return res.status(400).json({ error: '这个昵称疑似违规' + (ai.reason ? '：' + ai.reason : '') + '，换一个吧' });
    }
    const next = nickNextAt(user);
    if (next) {
      const days = Math.ceil((next - Date.now()) / 864e5);
      return res.status(429).json({ error: `昵称 7 天只能改一次，还有 ${days} 天可以再改`, nextAt: next });
    }
  }
  user.nickname = back ? '' : raw;
  // 容错窗口内的重改算「同一次修正」：沿用原来的 nicknameChangedAt，不重新计 7 天
  // （否则连改两次就能把冷却不断往后推，7 天限制形同虚设）。窗口外的正常改名才写新时间戳。
  if (!back && !nickInGrace(user)) user.nicknameChangedAt = Date.now();
  saveUsers();
  res.json({ ok: true, nickname: user.nickname, displayName: displayNameOf(user.username), nicknameNextAt: nickNextAt(user) });
});

// ---- 我的链接（GitHub / 知乎 / 掘金 / V2EX / 微博）----
// 作者主页上的一行小链接，给访客一个「去别处继续关注这个人」的落点——站里没有关注关系，
// 这是唯一能让访客记住作者的地方。
// 只认白名单域名，**不接受自由网址**：这个位置一旦能填任意链接，它就是免费广告位，
// 而站子正在跟推广件较劲（众人小法官那套），不能自己开这个后门。
// 存 { key, url }，展示文案由 key 推出来，作者只需要贴一条链接，不用理解各站的路径结构。
const PROFILE_LINK_SITES = [
  { key: 'github', label: 'GitHub', hosts: ['github.com'] },
  { key: 'zhihu', label: '知乎', hosts: ['zhihu.com'] },
  { key: 'juejin', label: '掘金', hosts: ['juejin.cn'] },
  { key: 'v2ex', label: 'V2EX', hosts: ['v2ex.com'] },
  { key: 'weibo', label: '微博', hosts: ['weibo.com', 'weibo.cn'] }
];
const PROFILE_LINKS_MAX = 3;
const PROFILE_LINKS_HINT = PROFILE_LINK_SITES.map(s => s.label).join(' / ');

// ---- 主页星空（作者页顶部渐变带上的动效皮肤，2026-11-14）----
// 只存一个 key，具体长什么样全在 CSS（.hs-*）：换皮肤不动前端逻辑，加一种皮肤 = 加一条 CSS + 这里加一个 key。
// 默认 meteor（流星）而不是空：第一次进来的作者主页就该是「天上在动」的，指定皮肤后才覆盖。
const HERO_SKINS = [
  'meteor', 'dots', 'galaxy', 'aurora', 'trail', 'deep',        // 星空
  'dawn', 'rain', 'neon', 'ocean', 'paper', 'dune',              // 别样（非星空）
  'mist', 'candy', 'film', 'snow', 'sakura', 'window', 'vinyl', 'grid',  // 质感
  'lake', 'cloud', 'forest', 'peak', 'ink', 'moon',                       // 静态壁纸（纯 CSS 渐变）
  'catnap', 'meadow', 'pasture', 'snowpalace', 'vortex'                   // 静态壁纸（站长提供的实景图片）
];
const HERO_SKIN_DEFAULT = 'meteor';
// 库里的值可能是旧数据/脏值（手改过 json、删过皮肤），取不到就退回默认
// 2026-12-08：空串是「清空背景」的合法存值（站长要求可清空），要原样返回；
// 真正没存过是 undefined，那种才落默认流星 —— 所以这里不能用 HERO_SKINS.includes 一刀切。
function heroSkinOf(user) {
  const k = user && user.heroSkin;
  if (k === '') return '';
  return HERO_SKINS.includes(k) ? k : HERO_SKIN_DEFAULT;
}

// 整站壁纸（2026-11-28）：只给登录用户自己用，不存在公开主页上。图片放 frontend/wallpapers/，
// 这里只存一个 key；空串 = 没铺壁纸。和主页卡头皮肤（heroSkin）是两回事，别混用一个字段。
const SITE_WALLPAPERS = ['catnap', 'meadow', 'pasture', 'snowpalace', 'vortex'];
function siteWallpaperOf(user) {
  const k = user && user.siteWallpaper;
  return SITE_WALLPAPERS.indexOf(k) !== -1 ? k : '';
}

// 解析一条链接：允许不带协议（github.com/xxx 直接粘也行），去掉 www./m. 前缀再比域名
// ——手机上从知乎 App 分享出来的常是 m.zhihu.com，按字面比会白白拒掉。
// 只留「域名 + 路径」，query/fragment 一律丢掉：那里面常带 utm 之类的分享尾巴。
function profileLinkParse(raw) {
  let s = String(raw == null ? '' : raw).trim();
  if (!s) return { empty: true };
  if (s.length > 200) return { error: '这条链接太长了' };
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  let u;
  try { u = new URL(s); } catch { return { error: '网址格式不对，把主页链接整条贴进来就行' }; }
  if (!/^https?:$/.test(u.protocol)) return { error: '只支持 http / https 链接' };
  const host = u.hostname.toLowerCase().replace(/^(www|m)\./, '');
  const site = PROFILE_LINK_SITES.find(x => x.hosts.includes(host));
  if (!site) return { error: `只支持 ${PROFILE_LINKS_HINT} 的链接` };
  const path = u.pathname.replace(/\/+$/, '');
  // 只有域名、没有具体人（github.com 首页）等于没填，收了也是把访客带到对方首页
  if (path.length < 2) return { error: `要填${site.label}上你自己的主页地址，不是网站首页` };
  return { key: site.key, label: site.label, url: 'https://' + host + path };
}

// 生效中的链接：先取自己填的（按 key 去重、最多 3 条），再补一条自动的 GitHub。
// 自动那条来自 OAuth 绑定（user.github.login 本来就在库里），作者不必再手抄一遍；
// 自己填过 GitHub 就以自己填的为准，不会出现两条。
function profileLinksOf(user) {
  if (!user) return [];
  const out = [];
  const seen = {};
  (Array.isArray(user.links) ? user.links : []).forEach(l => {
    const p = profileLinkParse(l && l.url);
    if (p.error || p.empty || seen[p.key]) return;
    seen[p.key] = 1;
    out.push({ key: p.key, label: p.label, url: p.url });
  });
  if (!seen.github && user.github && user.github.login) {
    out.push({ key: 'github', label: 'GitHub', url: 'https://github.com/' + user.github.login, auto: true });
  }
  return out.slice(0, PROFILE_LINKS_MAX);
}

// 保存：三个输入框一起提交（空着的就是删掉）。校验一条失败整批拒——
// 部分成功会让作者看着「保存了」但少一条，比直接报错难受得多。
app.post('/api/me/links', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!rateLimit('links:' + clientIp(req), 30, 3600e3)) {
    return res.status(429).json({ error: '改得太频繁了，稍后再试' });
  }
  const raw = (req.body && Array.isArray(req.body.links)) ? req.body.links : [];
  const out = [], seen = {};
  for (const item of raw) {
    const p = profileLinkParse(item);
    if (p.empty) continue;
    if (p.error) return res.status(400).json({ error: p.error });
    if (seen[p.key]) return res.status(400).json({ error: `${p.label} 只能填一个` });
    if (out.length >= PROFILE_LINKS_MAX) return res.status(400).json({ error: `最多填 ${PROFILE_LINKS_MAX} 个` });
    seen[p.key] = 1;
    out.push({ key: p.key, url: p.url });
  }
  user.links = out;
  saveUsers();
  res.json({ ok: true, links: profileLinksOf(user), saved: out.map(l => l.url) });
});

// 个人介绍（作者自己填，展示在 /u/ 档案区）：纯文本，最多 100 字，去掉首尾空白和控制字符。
// 不放富文本/链接——这段会出现在公开主页上，富文本等于给 XSS 和垃圾外链开后门。
const BIO_MAX = 100;
function bioOf(user) {
  const s = String((user && user.bio) || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  return s.slice(0, BIO_MAX);
}
app.post('/api/me/bio', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!rateLimit('bio:' + user.id, 30, 3600e3)) {
    return res.status(429).json({ error: '改得太频繁了，稍后再试' });
  }
  const raw = String((req.body && req.body.bio) || '').trim();
  if (raw.length > BIO_MAX) return res.status(400).json({ error: `最多写 ${BIO_MAX} 个字` });
  const bio = bioOf({ bio: raw });   // bioOf 读的是 .bio 属性，这里包一层对象
  user.bio = bio;
  saveUsers();
  res.json({ ok: true, bio });
});

// 换主页星空：一个 key 就是一个 CSS 皮肤（白名单校验，别让前端塞任意字符串进 DOM 类名）
app.post('/api/me/hero-skin', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!rateLimit('heroskin:' + user.id, 60, 600000)) {
    return res.status(429).json({ error: '换得太频繁了，稍后再试' });
  }
  const skin = String((req.body && req.body.skin) || '');
  // 空串 = 清空背景（2026-12-08）；其余仍走白名单，别让前端塞任意字符串进 DOM 类名
  if (skin !== '' && !HERO_SKINS.includes(skin)) return res.status(400).json({ error: '没有这个背景效果' });
  user.heroSkin = skin;
  saveUsers();
  res.json({ ok: true, skin: heroSkinOf(user) });
});

// 整站壁纸：登录用户自己挑，空串 = 取消。只存 key，背景图由前端按 key 取 /wallpapers/<key>.png。
app.post('/api/me/site-wallpaper', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!rateLimit('sitewall:' + user.id, 60, 600000)) {
    return res.status(429).json({ error: '换得太频繁了，稍后再试' });
  }
  const raw = String((req.body && req.body.wallpaper) || '');
  if (raw && SITE_WALLPAPERS.indexOf(raw) === -1) return res.status(400).json({ error: '没有这张壁纸' });
  user.siteWallpaper = raw;
  saveUsers();
  res.json({ ok: true, wallpaper: siteWallpaperOf(user) });
});

// ---------- 发现页「分类」自定义（2026-11-18） ----------
// 用户在发现页左侧分类栏里自己增删/排序/还原：order = 想要的展示顺序，hidden = 自己收起的分类。
// 游客记在浏览器 localStorage；登录用户存进账号（换设备也生效）。这是账号侧的存取口。
// 名字只当不透明字符串存（≤30 字、每列 ≤120 条、去重），不校验当前分类表——
// 后台改名/删分类后旧名留在档案里无害，前端渲染时自己过滤。
function normDiscLayoutArr(v) {
  const out = [];
  (Array.isArray(v) ? v : []).forEach(x => {
    const s = String(x || '').trim().slice(0, 30);
    if (s && out.indexOf(s) === -1 && out.length < 120) out.push(s);
  });
  return out;
}
function discLayoutView(user) {
  const d = user && user.discLayout;
  if (!d || typeof d !== 'object') return null;
  const order = normDiscLayoutArr(d.order), hidden = normDiscLayoutArr(d.hidden);
  return (order.length || hidden.length) ? { order, hidden } : null;
}
app.post('/api/me/disc-layout', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!rateLimit('disclayout:' + user.id, 30, 60000)) {
    return res.status(429).json({ error: '保存太频繁了，稍后再试' });
  }
  const b = (req.body && typeof req.body === 'object') ? req.body : {};
  const order = normDiscLayoutArr(b.order), hidden = normDiscLayoutArr(b.hidden);
  if (order.length || hidden.length) user.discLayout = { order, hidden };
  else delete user.discLayout;   // 全空 = 还原默认：档案里不留空壳
  saveUsers();
  res.json({ ok: true, discLayout: discLayoutView(user) });
});

// 主页作品隐藏（2026-11-14）：只存一个布尔，管的是「别人打开 /u/xxx 时看到的作品区」。
// 口径（站长拍板）：
//   · 作品本身照旧在首页 / 榜单 / 搜索 / 找找里，隐藏的只是「主页那一栏卡片」，不是下架；
//   · 统计数字照实显示（作品 8 / 获赞 42 …），不让老访客以为数据蒸发了；
//   · 本人登录后打开自己的主页照旧能看到全部作品并管理——开关只对访客生效，所以不做权限判断，
//     判定放在读取侧（/api/authors 与 /u/ 的 SSR）。
app.post('/api/me/hide-works', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!rateLimit('hideworks:' + user.id, 30, 600000)) {
    return res.status(429).json({ error: '改得太频繁了，稍后再试' });
  }
  if (req.body && req.body.on === true) user.hideWorks = true;
  else delete user.hideWorks;   // 关掉就不留字段，users.json 别攒一堆 false
  saveUsers();
  res.json({ ok: true, hideWorks: user.hideWorks === true });
});

// ---- 个性地址（作者页 /u/<自定义>）----
// 查重单独一个接口：输入框边打边判「这个地址能不能用」，比等点保存才报错舒服。
// 只读不写、不限流（前端 400ms 防抖）；真正的落地判定在 POST 里再做一遍，前端校验只算提示。
app.get('/api/me/slug/check', (req, res) => {
  const user = currentUser(req);
  if (!user) return res.status(401).json({ error: '请先登录' });
  if (!slugEligible(user)) {
    return res.json({ ok: false, error: '发布至少 1 件已上线的作品后就能设个性地址', code: 'no_work' });
  }
  const parsed = slugParse(req.query.slug, user);
  if (parsed.error) return res.json({ ok: false, error: parsed.error, code: parsed.code || '' });
  res.json({ ok: true, slug: parsed.slug, path: '/u/' + parsed.slug, same: parsed.slug === slugOf(user) });
});

app.post('/api/me/slug', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!rateLimit('slug:' + user.id, 10, 3600e3)) {
    return res.status(429).json({ error: '改得太频繁了，稍后再试' });
  }
  const raw = String((req.body && req.body.slug) || '').trim().toLowerCase();
  // 传空 = 取消个性地址，回到 /u/<账号id>；已发出去的旧地址留着 301，不算「断链」
  if (!raw) {
    if (!slugOf(user)) return res.json({ ok: true, slug: '', path: '/u/' + user.id });
    const next = slugNextAt(user);
    if (next) {
      const days = Math.ceil((next - Date.now()) / 864e5);
      return res.status(429).json({ error: `个性地址 30 天只能改一次，还有 ${days} 天可以再改`, nextAt: next });
    }
    retireSlug(user, '');
    user.slug = '';
    user.slugChangedAt = Date.now();
    saveUsers();
    return res.json({ ok: true, slug: '', path: '/u/' + user.id, slugNextAt: slugNextAt(user) });
  }
  if (!slugEligible(user)) {
    return res.status(403).json({ error: '发布至少 1 件已上线的作品后就能设个性地址' });
  }
  const parsed = slugParse(raw, user);
  if (parsed.error) return res.status(400).json({ error: parsed.error, code: parsed.code || '' });
  if (parsed.slug === slugOf(user)) {
    return res.json({ ok: true, slug: parsed.slug, path: '/u/' + parsed.slug, unchanged: true, slugNextAt: slugNextAt(user) });
  }
  const next = slugNextAt(user);
  if (next) {
    const days = Math.ceil((next - Date.now()) / 864e5);
    return res.status(429).json({ error: `个性地址 30 天只能改一次，还有 ${days} 天可以再改`, nextAt: next });
  }
  retireSlug(user, parsed.slug);
  user.slug = parsed.slug;
  user.slugChangedAt = Date.now();
  saveUsers();
  res.json({ ok: true, slug: user.slug, path: '/u/' + user.slug, slugNextAt: slugNextAt(user) });
});

// ---- 作品固定链接 /w/<slug>（2026-12-10 站长拍板）----
// 收费口径：短位按长度一口价，7 位起首设 200 盏、之后每换一次 500 盏（改贵是为了压住「今天换明天换」）；
// 站长不免费（2026-12-11 站长要求）：站长也照价扣，才能跟普通作者一样走通扣费/余额不足的完整流程。
// 设置必须有登录用户——要扣灯火就得有扣谁的钱；admin 只放行「能改别人作品」，不免单。
// 钱与地址必须同批落盘（saveWorksNow + addPoints 内部落账）：收了灯火地址没存 = 作者花钱买空。
app.post('/api/works/:id/slug', (req, res) => {
  const user = currentUser(req);
  const admin = isAdmin(req) || isSiteOwner(user);
  if (!user) return res.status(401).json({ error: '请先登录后再设置固定链接' });
  const w = works.find(x => x.id === String(req.params.id || ''));
  if (!w) return res.status(404).json({ error: '作品不存在' });
  const isOwner = !!(user && w.userId && user.id === w.userId);
  if (!isOwner && !admin) return res.status(403).json({ error: '只有作者本人能设这件作品的固定链接' });

  const parsed = workSlugParse((req.body || {}).slug, w);
  if (parsed.error) return res.status(400).json({ error: parsed.error, code: parsed.code || '' });
  if (parsed.slug === workSlugOf(w)) {
    return res.json({ ok: true, slug: parsed.slug, path: workPathOf(w), unchanged: true, price: 0, points: user ? Number(shareRecOf(user.id).points || 0) : 0 });
  }

  const first = !workSlugOf(w);
  // 算价只有 workSlugPriceOf 一个入口：短位按长度一口价，7 位以上才分首设/改（2026-12-10）
  // 站长不免单（2026-12-11）：admin 只决定能不能改这件作品，价格对所有人一个口径。
  const price = workSlugPriceOf(parsed.slug, first);
  const bal = user ? Number(shareRecOf(user.id).points || 0) : 0;
  if (price > 0 && bal < price) {
    return res.status(402).json({
      error: `灯火不够：还差 ${price - bal} 盏（这次要 ${price} 盏）`,
      need: price, points: bal
    });
  }

  if (price > 0) addPoints(user.id, -price, 'slug', w.id);
  retireWorkSlug(w, parsed.slug);
  w.slug = parsed.slug;
  w.slugAt = new Date().toISOString();
  if (!first) w.slugChanges = Number(w.slugChanges || 0) + 1;
  saveWorksNow();

  res.json({
    ok: true, slug: w.slug, path: workPathOf(w), price,
    points: user ? Number(shareRecOf(user.id).points || 0) : 0,
    first
  });
});

// 输入框实时校验用：只报「能不能用」，不扣钱、不写盘
app.get('/api/works/:id/slug/check', (req, res) => {
  const user = currentUser(req);
  const admin = isAdmin(req) || isSiteOwner(user);
  if (!user && !admin) return res.status(401).json({ ok: false, error: '请先登录' });
  const w = works.find(x => x.id === String(req.params.id || ''));
  if (!w) return res.status(404).json({ ok: false, error: '作品不存在' });
  const isOwner = !!(user && w.userId && user.id === w.userId);
  if (!isOwner && !admin) return res.status(403).json({ ok: false, error: '只有作者本人能设' });
  const parsed = workSlugParse(String(req.query.slug || ''), w);
  if (parsed.error) return res.json({ ok: false, error: parsed.error, code: parsed.code || '' });
  const first = !workSlugOf(w);
  res.json({
    ok: true, slug: parsed.slug, path: workPathOf({ slug: parsed.slug }),
    same: parsed.slug === workSlugOf(w),
    price: workSlugPriceOf(parsed.slug, first)   // 站长也照价显示，免得站长测不出扣费那一步（2026-12-11）
  });
});

// 候选地址（2026-12-10）：从标题/英文名/关键词/简介造几个还没被占用的词，点一下填进输入框。
// 只给作者本人 / 站长看，判定复用的还是 workSlugParse——所以这里绝不会推荐「点了才说被占用」的词。
app.get('/api/works/:id/slug/suggest', (req, res) => {
  const user = currentUser(req);
  const admin = isAdmin(req) || isSiteOwner(user);
  if (!user && !admin) return res.status(401).json({ ok: false, error: '请先登录' });
  const w = works.find(x => x.id === String(req.params.id || ''));
  if (!w) return res.status(404).json({ ok: false, error: '作品不存在' });
  const isOwner = !!(user && w.userId && user.id === w.userId);
  if (!isOwner && !admin) return res.status(403).json({ ok: false, error: '只有作者本人能看' });
  const slugs = workSlugSuggestions(
    { title: w.title, titleEn: w.titleEn, keywords: keyWordsOf(w), prompt: w.prompt },
    s => s !== workSlugOf(w) && !workSlugParse(s, w).error,
    6
  );
  res.json({ ok: true, items: slugs.map(s => ({ slug: s, path: '/w/' + s })) });
});

// ---- 修改密码 ----
app.post('/api/me/password', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!rateLimit('pwd:' + user.id, 5, 3600e3)) {
    return res.status(429).json({ error: '尝试太频繁了，请一小时后再试' });
  }
  const { currentPassword, newPassword } = req.body || {};
  // 进来时先记一笔：这一趟之前是不是「系统替我建的号还没设置好」。设完就不再是 pending，得用进门时的快照判断
  const setupPending = acctSetupPending(user);
  // GitHub 建号的账号没有可用密码（随机生成且用户不知道），这里允许直接设置新密码
  const hasPass = user.passSet !== false;
  // ---- 微信验证重设（找回密码的落地形式）----
  // 绑了微信的号设完密码又忘了：微信登录本身就是身份验证，允许免旧密码重设。
  // 但要求当前会话是「微信登录签发且 10 分钟内」——防止会话被偷后攻击者顺手改密码锁死账号；
  // 过期就让用户退出后重新微信扫码登录（等于重新验一次身份），不提供绕过路径。
  const WX_RESET_FRESH_MS = 10 * 60e3;
  const sess = sessionVia(req);
  const wxFresh = !!(sess && sess.via === 'wechat' && sess.iat > Date.now() - WX_RESET_FRESH_MS);
  if (req.body && req.body.wechatReset) {
    if (!(user.wechat && user.wechat.openid)) {
      return res.status(400).json({ error: '这个账号没有绑定微信，无法用微信验证重设密码' });
    }
    if (!wxFresh) {
      return res.status(401).json({
        error: '微信验证已过期：退出登录后重新用微信扫码登录，再回来重设密码',
        needWxLogin: true,
      });
    }
  } else if (hasPass && !checkPassword(user, String(currentPassword || ''))) {
    return res.status(400).json({ error: '当前密码不正确' });
  }
  const np = String(newPassword || '');
  if (np.length < 6) return res.status(400).json({ error: '新密码至少 6 位' });
  if (np.length > 64) return res.status(400).json({ error: '新密码最多 64 位' });
  if (hasPass && checkPassword(user, np)) return res.status(400).json({ error: '新密码不能和当前密码一样' });
  // 换新盐重新哈希
  user.salt = crypto.randomBytes(16).toString('hex');
  user.pass = hashPassword(np, user.salt);
  user.passSet = true;
  user.passChangedAt = new Date().toISOString();
  saveUsers();
  secLog('password', req, secCtx(req, { uid: user.id, u: user.username, ok: true, d: (req.body && req.body.wechatReset) ? 'wxreset' : 'normal' }));
  // 改密后把其他设备全部踢下线（当前这个会话保留，免得自己被登出）
  const sid = parseCookies(req).sid;
  let kicked = 0;
  for (const k of Object.keys(sessions)) {
    if (sessions[k].uid === user.id && k !== sid) { delete sessions[k]; kicked++; }
  }
  if (kicked) saveSessions();
  // 自动建号的号把密码设好 → 一次性账号奖励当场到账（微信建号 300 / GitHub·Google 建号 200）。
  // 发奖失败不能连累改密码本身：密码已经落盘，奖励后台能补。
  let bonus = null;
  if (setupPending) {
    try { const b = awardAcctSetupBonus(user); if (b && b.reward) bonus = b; }
    catch (e) { console.warn('[acct-setup-bonus] 发放失败:', e.message); }
  }
  res.json({ ok: true, kicked, bonus: bonus });
});

// ================= 邮箱绑定 / 邮箱找回密码 =================
// 2026-11-28 加。站点原本只有微信验证重设 + 站长后台重置两条找回路径，
// 这里补上「先绑邮箱，再靠邮箱找回」这条自助通道，发信走阿里云 DM（mail.zm94.com）。
// 设计要点：
//   · 找回时对不存在的邮箱也回 ok，只是不发信——防账号枚举（否则接口就是「查某邮箱注册过没」的工具）。
//   · 邮箱密文存 users.json，查重靠 HMAC 摘要；/api/me 只下发脱敏形式。
//   · 一个邮箱只能绑一个账号；改绑时旧邮箱立即失效。
//   · 重置成功后踢掉该账号所有会话（与改密码同口径）。

// 通道状态：前端据此决定要不要显示「绑定邮箱 / 忘记密码（邮箱）」入口
app.get('/api/email/status', (req, res) => {
  const me = currentUser(req);
  const st = emailAuth.status();
  res.json({
    enabled: st.enabled,
    mode: st.mode,
    bound: !!(me && me.emailHash),
    masked: (me && me.email) ? maskEmailView(me.email) : '',
    ttl: st.validTime,
  });
});

// 发码：登录态 = 绑定场景；未登录 = 找回场景。
// 找回场景不暴露「邮箱是否存在」，两种情况都回 ok。
app.post('/api/email/send', async (req, res) => {
  const me = currentUser(req);
  const email = emailAuth.normalizeEmail((req.body && req.body.email) || '');
  const scene = me ? 'bind' : 'recover';
  if (!emailAuth.emailOk(email)) return res.status(400).json({ error: '邮箱格式不正确' });
  if (!rateLimit('emailsend:' + (me ? me.id : clientIp(req)), 30, 3600000)) {
    return res.status(429).json({ error: '请求过于频繁，请稍后再试' });
  }
  // 找回：邮箱没绑过任何账号 → 假装发送成功，不发信
  if (scene === 'recover') {
    const hash = emailAuth.hashEmail(email);
    const holder = users.find(u => u.emailHash && u.emailHash === hash);
    if (!holder) {
      secLog('email_send', req, secCtx(req, { ok: true, d: 'RECOVER_UNKNOWN' }));
      return res.json({ ok: true, ttl: emailAuth.status().validTime });
    }
  }
  // 绑定：已经绑在自己账号上的邮箱，直接提示不用再验
  if (scene === 'bind' && me.emailHash === emailAuth.hashEmail(email)) {
    return res.json({ ok: true, already: true });
  }
  const r = await emailAuth.send(email, clientIp(req), scene);
  if (!r.ok) return res.status(400).json({ error: r.error, code: r.code, wait: r.wait });
  res.json({ ok: true, ttl: r.ttl || emailAuth.status().validTime, mode: r.mode });
});

// 绑定邮箱（需登录）：验码 + 查重 + 落库。
// 与 /api/me/phone 同口径：查重放在验码之后，否则就是免费的「邮箱是否被占用」探测器。
app.post('/api/me/email', (req, res) => {
  const me = currentUser(req);
  if (!me) return res.status(401).json({ error: '请先登录' });
  if (!rateLimit('bindemail:' + me.id, 10, 3600000)) {
    return res.status(429).json({ error: '操作过于频繁，请稍后再试' });
  }
  const email = emailAuth.normalizeEmail((req.body && req.body.email) || '');
  const code = String((req.body && req.body.code) || '');
  if (!emailAuth.emailOk(email)) return res.status(400).json({ error: '邮箱格式不正确' });
  const hash = emailAuth.hashEmail(email);
  if (me.emailHash === hash) return res.json({ ok: true, already: true, masked: maskEmailView(me.email) });
  const v = emailAuth.check(email, code);
  if (!v.ok) {
    secLog('bind_email', req, secCtx(req, { uid: me.id, u: me.username, ok: false, d: v.code, email: emailAuth.maskEmail(email) }));
    return res.status(400).json({ error: v.error, code: v.code });
  }
  const holder = users.find(u => u.emailHash === hash && u.id !== me.id);
  if (holder) return res.status(400).json({ error: '这个邮箱已绑定其他账号' });
  // 12-03 放开邮箱当账号名后补：邮箱若已是别人的账号名，绑定后 findUserLoose
  // 会按账号名精确命中那个人，这个人就登不进自己绑的邮箱。与手机号绑定同一规则。
  const nameHolder = users.find(u => u.id !== me.id && (u.username === email || String(u.alias || '') === email));
  if (nameHolder) return res.status(400).json({ error: '这个邮箱已被用作其他账号的登录名，换一个吧' });
  me.email = emailAuth.encEmail(email);   // 只存密文（users.json 是明文 JSON，不能裸存）
  me.emailHash = hash;                    // 单向摘要，查重与找回定位用
  me.emailAt = new Date().toISOString();
  saveUsers();
  secLog('bind_email', req, secCtx(req, { uid: me.id, u: me.username, ok: true, email: emailAuth.maskEmail(email) }));
  res.json({ ok: true, masked: emailAuth.maskEmail(email) });
});

// 邮箱找回密码（无需登录）：输入邮箱 + 验证码 + 新密码。
// 定位账号靠 emailHash；验码通过才认账号，不存在的邮箱在发码阶段就已经假装成功，
// 这里再兜一次底，同样回「验证码不正确」，不泄露账号是否存在。
app.post('/api/email/recover', (req, res) => {
  const email = emailAuth.normalizeEmail((req.body && req.body.email) || '');
  const code = String((req.body && req.body.code) || '');
  const np = String((req.body && req.body.newPassword) || '');
  if (!emailAuth.emailOk(email)) return res.status(400).json({ error: '邮箱格式不正确' });
  if (!rateLimit('emailrecover:' + clientIp(req), 10, 3600000)) {
    return res.status(429).json({ error: '操作过于频繁，请稍后再试' });
  }
  const v = emailAuth.check(email, code);
  if (!v.ok) {
    secLog('email_recover', req, secCtx(req, { ok: false, d: v.code, email: emailAuth.maskEmail(email) }));
    return res.status(400).json({ error: v.error, code: v.code });
  }
  const hash = emailAuth.hashEmail(email);
  const user = users.find(u => u.emailHash === hash);
  if (!user) return res.status(400).json({ error: '验证码不正确', code: 'WRONG_CODE' });
  if (np.length < 6) return res.status(400).json({ error: '新密码至少 6 位' });
  if (np.length > 64) return res.status(400).json({ error: '新密码最多 64 位' });
  if (checkPassword(user, np)) return res.status(400).json({ error: '新密码不能和当前密码一样' });
  user.salt = crypto.randomBytes(16).toString('hex');
  user.pass = hashPassword(np, user.salt);
  user.passSet = true;
  user.passChangedAt = new Date().toISOString();
  user.passResetAt = new Date().toISOString();
  saveUsers();
  secLog('email_recover', req, secCtx(req, { uid: user.id, u: user.username, ok: true, email: emailAuth.maskEmail(email) }));
  // 改密后踢掉全部会话。找回场景没有「当前会话要保留」一说——
  // 攻击者可能正拿着旧会话，必须全部失效。
  let kicked = 0;
  for (const k of Object.keys(sessions)) {
    if (sessions[k].uid === user.id) { delete sessions[k]; kicked++; }
  }
  if (kicked) saveSessions();
  addNotice(user.id, {
    kind: 'system',
    title: '登录密码已通过邮箱重置',
    text: '有人用你绑定的邮箱重置了登录密码。如果不是你本人操作，请立刻联系站长。',
  });
  res.json({ ok: true, kicked });
});

// ---- 设置登录别名 ----
// username 是身份主键（历史分享链接 ref、@提及、认领、后台引用都认它），直接改牵连太广，
// 所以微信 / OAuth 自动建号的号通过 alias 拿到一个自己记得住的登录名：
// 登录时「别名 或 账号名 + 密码」都认（findUserLoose），所有数据关联全挂在 user.id 上，改别名不碰历史。
// 不展示、不进任何公开页，纯粹是登录凭证之一 —— 和昵称（展示名）是两回事。
const ALIAS_COOLDOWN_MS = 30 * 24 * 3600e3;   // 首次设置不限次数，之后 30 天才能改一次（防来回换名冒充）
function aliasNextAt(user) {
  const last = user && Number(user.aliasChangedAt || 0);
  if (!last) return 0;
  const next = last + ALIAS_COOLDOWN_MS;
  return next > Date.now() ? next : 0;
}
app.post('/api/me/alias', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!rateLimit('alias:' + user.id, 5, 3600e3)) {
    return res.status(429).json({ error: '尝试太频繁了，请一小时后再试' });
  }
  const name = String((req.body && req.body.alias) || '').trim();
  const setupPending = acctSetupPending(user);   // 同 /api/me/password：用进门时的状态判断要不要发奖
  if (!NAME_RE.test(name)) return res.status(400).json({ error: '登录名需 2-50 位，可为中文、字母、数字、下划线、emoji（最多 3 个、不能全是 emoji）' });
  if (user.alias && name.toLowerCase() === String(user.alias).toLowerCase()) {
    return res.json({ ok: true, alias: user.alias, aliasNextAt: aliasNextAt(user) });
  }
  const shapeErr = nameShapeError(name);
  if (shapeErr) return res.status(400).json({ error: shapeErr });
  const impErr = nameImpersonation(name);
  if (impErr) return res.status(400).json({ error: impErr });
  if (hitSensitive(name)) return res.status(400).json({ error: '登录名包含敏感词，换一个吧' });
  // 冒充防线：不能撞别人的账号名 / 别人的登录别名（与注册同一套规则）
  if (users.find(u => u.id !== user.id && u.username.toLowerCase() === name.toLowerCase())) {
    return res.status(400).json({ error: '这个登录名和别人的账号名重复了，换一个吧' });
  }
  if (users.find(u => u.id !== user.id && String(u.alias || '').toLowerCase() === name.toLowerCase())) {
    return res.status(400).json({ error: '这个登录名已经被占用，换一个吧' });
  }
  // 12-02 注：同注册那条，纯数字登录名被 nameShapeError 拒绝，撞手机号不可能发生，
  // 查重只做在另一侧（绑定手机号时拦撞账号名，见 /api/me/phone）。
  // 已经设过别名：30 天冷却；已设密码的还要输当前密码确认身份（防止会话被偷后悄悄换登录名）
  if (user.alias) {
    const next = aliasNextAt(user);
    if (next) {
      const days = Math.ceil((next - Date.now()) / 864e5);
      return res.status(429).json({ error: `登录名 30 天只能改一次，还有 ${days} 天可以再改`, nextAt: next });
    }
    if (user.passSet !== false && !checkPassword(user, String((req.body && req.body.currentPassword) || ''))) {
      return res.status(400).json({ error: '请先输入当前登录密码确认身份', needPassword: true });
    }
  }
  user.alias = name;
  user.aliasChangedAt = Date.now();
  saveUsers();
  // 只起了登录名、没改密码也算「设置账号」：自动建号的号照样把一次性奖励发掉（幂等靠 rec 上的领取时间）
  let bonus = null;
  if (setupPending) {
    try { const b = awardAcctSetupBonus(user); if (b && b.reward) bonus = b; }
    catch (e) { console.warn('[acct-setup-bonus] 发放失败:', e.message); }
  }
  res.json({ ok: true, alias: user.alias, aliasNextAt: aliasNextAt(user), bonus: bonus });
});

// ---- 注销账号（不可恢复） ----
// 双确认：密码 + 完整账号名。作品可选「保留（解除归属，署名保留）」或「一并删除」；
// 评论/造梦酒馆内容保留但匿名化；认领申请、广告投放、积分与分享记录、被领兑换码一并清理。
const DELETED_AUTHOR = '已注销用户';

app.post('/api/me/delete', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!rateLimit('delacct:' + user.id, 5, 3600e3)) {
    return res.status(429).json({ error: '操作太频繁了，请稍后再试' });
  }
  const body = req.body || {};
  // 双确认输入的是账号名或登录别名（别名用户可能压根不知道自己的 wx_xxx 系统账号名）
  const confirmName = String(body.confirmName || '').trim();
  if (confirmName !== user.username && confirmName.toLowerCase() !== String(user.alias || '').toLowerCase()) {
    return res.status(400).json({ error: '请完整输入你的账号名以确认注销' });
  }
  // GitHub 建号的账号从没设过密码，就没法拿密码做二次校验了，只认账号名
  if (user.passSet !== false && !checkPassword(user, String(body.password || ''))) {
    return res.status(400).json({ error: '密码不正确' });
  }

  const wipeWorks = body.deleteWorks === true || String(body.deleteWorks) === '1';
  const mine = works.filter(w => w.userId === user.id && !w.deleted);
  let worksDeleted = 0;

  // 草稿箱：账号没了就不该留残留（连同图片一起清，不留孤儿文件）
  {
    const myDr = drafts.filter(d => d.userId === user.id);
    if (myDr.length) {
      myDr.forEach(d => draftFiles(d).forEach(removeUpload));
      drafts = drafts.filter(d => d.userId !== user.id);
      saveDrafts();
    }
  }

  if (wipeWorks) {
    const ids = new Set(mine.map(w => w.id));
    works = works.filter(w => !ids.has(w.id));
    worksDeleted = ids.size;
    comments = comments.filter(c => !ids.has(c.workId));
    invalidateCommentCounts();
    mine.forEach(w => {
      [w.image, w.thumb, w.qrcode].concat(w.images || []).forEach(img => {
        if (!img) return;
        const p = path.join(UPLOAD_DIR, path.basename(img));
        if (fs.existsSync(p)) { try { fs.unlinkSync(p); } catch (e) { /* 图片删不掉不影响注销 */ } }
      });
      delete codeStore[w.id];   // 作品的兑换码一起清掉
    });
    saveCodesSoon();
    saveWorks();
    saveComments();
    // 别人的合集里指向这些作品的一并摘掉，免得公开页留一排空卡
    let collectChanged = false;
    collections.forEach(c => {
      if (!Array.isArray(c.workIds)) return;
      const left = c.workIds.filter(id => !ids.has(id));
      if (left.length !== c.workIds.length) { c.workIds = left; collectChanged = true; }
    });
    if (collectChanged) saveCollections();
  } else {
    // 保留作品：解除账号归属（别人 / 同名新账号都接管不了），署名原样保留
    mine.forEach(w => {
      delete w.userId;
      delete w.ownerReal;
      delete w.authorReal;
      w.claimOpen = false;
    });
    if (mine.length) saveWorks();
  }

  // 收藏：作品上的聚合计数回退，行为日志清掉
  let favRollback = false;
  (user.favs || []).forEach(id => {
    const w = works.find(x => x.id === id);
    if (w && typeof w.favs === 'number' && w.favs > 0) { w.favs -= 1; favRollback = true; }
  });
  if (favRollback) saveWorks();
  favLog = favLog.filter(e => e.userId !== user.id);

  // 帖子/想法收藏（2026-12-01）：从两表的 favKeys 名单里摘掉这个人，别让注销后还占着一个收藏位
  const favKeyGone = 'u:' + user.id;
  let postFavTouched = false, ideaFavTouched = false;
  barPosts.forEach(p => {
    if (Array.isArray(p.favKeys) && p.favKeys.includes(favKeyGone)) {
      p.favKeys = p.favKeys.filter(k => k !== favKeyGone);
      postFavTouched = true;
    }
  });
  ideas.forEach(i => {
    if (Array.isArray(i.favKeys) && i.favKeys.includes(favKeyGone)) {
      i.favKeys = i.favKeys.filter(k => k !== favKeyGone);
      ideaFavTouched = true;
    }
  });
  if (postFavTouched) saveBarPosts();
  if (ideaFavTouched) saveIdeas();

  // 评论 / 造梦酒馆：内容保留，作者名匿名化（不留下昵称线索）
  let cmtAnon = false;
  comments.forEach(c => {
    if (c.userId !== user.id) return;
    delete c.userId;
    c.username = DELETED_AUTHOR;
    cmtAnon = true;
  });
  if (cmtAnon) saveComments();
  let ideaAnon = false;
  ideas.forEach(i => {
    if (i.userId !== user.id) return;
    delete i.userId;
    i.author = DELETED_AUTHOR;
    ideaAnon = true;
  });
  if (ideaAnon) saveIdeas();
  // 想法下的讨论同样是 UGC，注销后内容保留、署名匿名化
  let discAnon = false;
  ideaDiscussions.forEach(d => {
    if (d.userId !== user.id) return;
    delete d.userId;
    d.author = DELETED_AUTHOR;
    discAnon = true;
  });
  if (discAnon) saveIdeaDiscussions();

  // 打赏记录：账本保留（对账），打赏者名匿名化
  let tipAnon = false;
  tips.forEach(t => {
    if (t.fromUserId !== user.id) return;
    delete t.fromUserId;
    t.fromDisplay = DELETED_AUTHOR;
    tipAnon = true;
  });
  if (tipAnon) saveTips();

  // 认领申请：随账号撤回
  const claimBefore = claims.length;
  claims = claims.filter(c => c.userId !== user.id);
  if (claims.length !== claimBefore) saveClaims();

  // 进行中的广告投放：结束（账号没了，没人能管理，继续挂只会白烧曝光）
  let adEnded = false;
  redemptions.forEach(r => {
    if (r.userId !== user.id) return;
    adEnded = true;
    if (r.status === 'active') { r.status = 'cancelled'; r.endedAt = Date.now(); }
  });
  if (adEnded) saveRedemptions();

  // 兑换码：这个账号领走的码退回「未领」，别人还能领
  let codesFreed = 0;
  Object.keys(codeStore).forEach(wid => {
    const rec = codeStore[wid];
    if (!rec || !rec.claimed) return;
    const key = 'u:' + user.id;
    const code = rec.claimed[key];
    if (!code) return;
    delete rec.claimed[key];
    const item = (rec.codes || []).find(c => c.code === code);
    if (item && item.takenBy === key) { item.status = 'available'; item.takenBy = ''; item.takenAt = null; }
    codesFreed++;
  });
  if (codesFreed) saveCodesSoon();

  // 积分与分享记录（含 IP 明细里指向该账号的键）
  delete shareData.users[user.id];
  Object.keys(shareData.ips || {}).forEach(ip => {
    const rec = shareData.ips[ip];
    if (!rec || typeof rec !== 'object') return;
    ['v', 'd'].forEach(k => {
      if (!rec[k]) return;
      Object.keys(rec[k]).forEach(x => { if (String(x).startsWith(user.id + '|')) delete rec[k][x]; });
    });
    if (rec.refRegs && rec.refRegs[user.id]) delete rec.refRegs[user.id];
    if (rec.attr && rec.attr.uid === user.id) delete rec.attr;
  });
  saveShareSoon();

  // 关注关系：别人关注他的、他关注别人的边都要断（不然粉丝数会一直挂着个不存在的人）
  followPurgeUser(user.id);
  tagPurgeUser(user.id);
  topicFollowPurgeUser(user.id);

  // 自建合集：本人建的整个删掉；作品被注销清掉的，从别人合集里摘掉，别留死链卡
  const collectBefore = collections.length;
  collections = collections.filter(c => c.userId !== user.id);
  if (collections.length !== collectBefore) saveCollections();

  // 站内消息：随账号一起清除
  const noticeBefore = notices.length;
  notices = notices.filter(n => n.userId !== user.id);
  if (notices.length !== noticeBefore) saveNotices();

  // 账号本体 + 所有会话
  const idx = users.findIndex(u => u.id === user.id);
  if (idx !== -1) users.splice(idx, 1);
  saveUsers();
  forgetUserBlocks(user.id);   // 屏蔽票随账号一起撤掉，别留在统计里虚高
  for (const k of Object.keys(sessions)) {
    if (sessions[k] && sessions[k].uid === user.id) delete sessions[k];
  }
  saveSessions();
  clearSession(req, res);
  res.json({ ok: true, worksDeleted, worksKept: wipeWorks ? 0 : mine.length, codesFreed });
});

// 屏蔽 / 取消屏蔽某个作品（仅影响当前登录用户看到的列表）
app.post('/api/works/:id/block', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!rateLimit('block:' + user.id, 60, 60000)) {
    return res.status(429).json({ error: '操作过于频繁，稍后再试' });
  }
  const w = works.find(x => x.id === req.params.id);
  if (!w) return res.status(404).json({ error: '作品不存在' });
  if (w.userId && w.userId === user.id) {
    return res.status(400).json({ error: '不能屏蔽自己发布的作品' });
  }
  if (!Array.isArray(user.blocked)) user.blocked = [];
  const on = !(req.body && req.body.on === false); // 默认屏蔽；传 on:false 为取消
  const i = user.blocked.indexOf(w.id);
  if (on && i === -1) user.blocked.unshift(w.id);
  if (!on && i !== -1) user.blocked.splice(i, 1);
  saveUsers();
  // 首页「最新」的降权计数（只统计人数/权重，不看次数；作者自己的屏蔽被上面的校验挡掉了）
  recordBlockStat(user, w.id, on);
  res.json({ blocked: user.blocked, on });
});

// 我屏蔽的作品（用于「已屏蔽」列表里恢复）
app.get('/api/blocked', (req, res) => {  const user = requireUser(req, res);
  if (!user) return;
  const ids = Array.isArray(user.blocked) ? user.blocked : [];
  const map = new Map(works.map(w => [w.id, w]));
  const list = ids.map(id => map.get(id)).filter(w => w && isVisible(w)).map(w => publicWork(w, user));
  res.json(list);
});

// 拉黑 / 取消拉黑某个作者：TA 的所有作品都不再出现在我的列表里（含以后新发的）
app.post('/api/users/:name/block', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!rateLimit('ublock:' + user.id, 30, 60000)) {
    return res.status(429).json({ error: '操作过于频繁，稍后再试' });
  }
  const name = decodeURIComponent(req.params.name || '');
  const target = users.find(u => u.username === name);
  if (!target) return res.status(404).json({ error: '用户不存在' });
  if (target.id === user.id) return res.status(400).json({ error: '不能拉黑自己' });
  if (!Array.isArray(user.blockedUsers)) user.blockedUsers = [];
  const on = !(req.body && req.body.on === false); // 默认拉黑；传 on:false 为取消
  const i = user.blockedUsers.indexOf(name);
  if (on && i === -1) user.blockedUsers.unshift(name);
  if (!on && i !== -1) user.blockedUsers.splice(i, 1);
  saveUsers();
  res.json({ blockedUsers: user.blockedUsers, on });
});

// 作者主页「你已屏蔽 TA 的全部作品」里的取消入口：一次清掉这位作者名下的所有屏蔽。
// 只改当前登录用户自己的名单；作品级「不看」和拉黑作者两种都清，避免取消后还剩一半看不见。
app.post('/api/authors/:ref/unblock', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!rateLimit('unblockauthor:' + user.id, 30, 60000)) {
    return res.status(429).json({ error: '操作过于频繁，稍后再试' });
  }
  const ref = String(req.params.ref || '');
  const target = userByRef(ref);
  const authorName = target ? target.username : ref;
  if (!authorName) return res.status(404).json({ error: '作者不存在' });
  const ids = new Set(worksOfAuthorName(authorName).map(w => w.id));
  if (!target && !ids.size) return res.status(404).json({ error: '作者不存在' });

  // 作品级屏蔽：只删这位作者名下的 id，顺手撤掉首页「最新」的降权票
  let removed = 0;
  if (Array.isArray(user.blocked) && ids.size) {
    const keep = [];
    user.blocked.forEach(id => {
      if (ids.has(id)) { removed++; recordBlockStat(user, id, false); }
      else keep.push(id);
    });
    if (removed) user.blocked = keep;
  }
  // 作者级拉黑：同一个「取消」按钮一起清掉
  let removedAuthor = false;
  if (target && Array.isArray(user.blockedUsers)) {
    const i = user.blockedUsers.indexOf(target.username);
    if (i !== -1) { user.blockedUsers.splice(i, 1); removedAuthor = true; }
  }
  if (removed || removedAuthor) saveUsers();
  res.json({
    ok: true,
    blocked: Array.isArray(user.blocked) ? user.blocked : [],
    blockedUsers: Array.isArray(user.blockedUsers) ? user.blockedUsers : [],
    removed, removedAuthor
  });
});

// 我拉黑的作者列表（含各自当前可见作品数，用于解除拉黑）
app.get('/api/blocked-users', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const names = Array.isArray(user.blockedUsers) ? user.blockedUsers : [];
  const list = names.map(name => {
    const u = users.find(x => x.username === name);
    return {
      username: name,
      nickname: u ? (u.nickname || u.username) : name,
      works: works.filter(w => w.author === name && isVisible(w) && !(w.anonymous === true)).length
    };
  });
  res.json(list);
});

// ---- 认领作品：提交证据 → 管理员审核 ----
const CLAIM_EVIDENCE_MIN = 10;

// 认领时作者自选的上线时刻（2026-12-15 站长改口径）：只在作品「定时待发」时读取并校验。
// 返回 undefined=没带该字段（走旧行为=立即上线，兼容老前端与授权/审核/IP 等其它认领路径）、
// ''=立即发布、ISO=定时到点发布；校验失败回错误并返 false（调用方据此提前 return）。
function readClaimPublishAt(body, w, res) {
  const raw = body && body.claimPublishAt;
  if (raw === undefined || raw === null) return undefined;
  if (!isScheduledPending(w)) return undefined;   // 已上线的作品忽略这个字段，别把它倒退回未来
  if (String(raw).trim() === '') return '';
  const norm = normalizePublishAt(raw, 'live', SCHED_MAX_LEAD);
  if (norm === 'bad') { res.status(400).json({ error: '上线时间格式不对' }); return false; }
  if (norm === 'stage') { res.status(400).json({ error: '这件作品不能定时发布' }); return false; }
  if (norm === 'too-soon') { res.status(400).json({ error: '上线时间至少要晚于现在 5 分钟' }); return false; }
  if (norm === 'too-far') { res.status(400).json({ error: '最多只能定时到 14 天后发布' }); return false; }
  return norm;
}

// 认领收尾（共用）：归属转移 + 其它待审申请自动关闭 + 匿名灯火结算
// + 上传奖励（人工路径，当场全额）+ 开源奖励。「管理员审核认领通过」、
// 「授权一键认领」、暗号认领都走这里，保证各路口径一致。
function finalizeClaimTransfer(w, userId, username, via, claimPublishAt) {
  const now = new Date().toISOString();
  // 作品归到认领人名下：作者名同步改为用户名，之后就能在「我的作品」里编辑/管理
  w.userId = userId;
  w.author = username;
  delete w.anonymous;        // 认领成功后翻牌成实名作者
  delete w.authorReal;
  delete w.claimAuthorized; delete w.claimAuthAt;   // 授权认领用完即清
  w.claimedAt = now;
  w.claimOpen = false;   // 认领成功后自动关闭入口
  // 定时待发的作品被作者认领：上线时刻由作者认领时自己选（2026-12-15 站长改口径，
  // 取代 12-08 的「认领即立刻上线」）。claimPublishAt 是接口层校验过的作者选择：
  //   ''（或老路径没传）→ 立即上线：解除 publishAt 闸门、createdAt 拉回此刻，
  //                        公告副作用这里补一次（到点巡检靠 publishAt 找定时件，闸门清掉后它不会再管），
  //                        announceAt 落盘防重；作者点认领链接打开底页也不再是 404。
  //   ISO           → 改用作者挑的时刻：publishAt / createdAt 都改成新时刻（定时口径里 createdAt 就是
  //                    上架时刻，必须对齐，否则会按旧 createdAt 排进日榜/期刊窗口）。不在这里公告——
  //                    作品还没到点、仍不可见，留给到点巡检 announceDueScheduledWorks 补那套副作用。
  // 无论哪种，submittedAt 都保留真实提交时刻做审计。
  let publishedNow = false, scheduledAt = '';
  if (isScheduledPending(w)) {
    if (claimPublishAt) {
      w.publishAt = claimPublishAt;
      w.createdAt = claimPublishAt;
      scheduledAt = claimPublishAt;
    } else {
      delete w.publishAt;
      w.createdAt = now;
      if (!w.announceAt) {
        w.announceAt = now;
        announceWorkVisible(w, 'claim-publish');
      }
      publishedNow = true;
    }
  }
  // 同一作品的其它待审申请自动关闭，避免重复认领
  claims.forEach(o => {
    if (o.workId === w.id && o.status === 'pending') {
      o.status = 'rejected'; o.handledAt = now;
      // 2026-12-22：同一账号先交证据审核、几秒后又凭暗号认领成功时，
      // 旧文案「作品已被其他申请人认领」会误导成被别人抢走（ScreenBench 实测），
      // 同人重复提交单独说明，只有真被他人认领才用旧文案。
      o.note = (o.userId === userId)
        ? '同一账号已完成认领，此条重复申请自动关闭'
        : '作品已被其他申请人认领';
    }
  });
  // 认领人此前以访客/路人身份给这件作品留的「三选一」轻反馈一并撤掉——
  // 作品一到 TA 名下，那条「用过，挺有用」就成了挂着「作者」徽标的自夸（2026-11-10 knovum 实测踩到）。
  // 只删 vote 评论（fixed 文案、可安全重建），手写的正常评论不动。
  let ownVoteN = 0;
  for (let i = comments.length - 1; i >= 0; i--) {
    const c = comments[i];
    if (c.workId === w.id && c.vote && (c.userId === userId || c.vid === 'u:' + userId)) {
      comments.splice(i, 1); ownVoteN++;
    }
  }
  if (ownVoteN) { saveComments(); invalidateCommentCounts(); }
  saveWorks(); saveClaims();
  // 匿名期间收到的灯火，认领成功后归到认领者名下（一次性结算，带防重标记）
  const settledTips = settleAnonymousTips(w, userId);
  // 认领通过 = 管理员确认归属，比自助投稿可信：奖励当场全额到账、不挂观察期
  // （首件 200 / 后续件 50 一次发完）。作品还没上线的先记好计划，等它正式上线时由巡检补发。
  const uploadReward = w.uploadReward ? null : planUploadReward(w, { id: userId }, via);
  payUploadRewardInstant(w);
  // 匿名期间标了开源的，之前没有账号发不出去，认领时一并补上
  const osBonus = grantOpenSourceBonus(w);
  saveWorks();
  return { settledTips, uploadReward, osBonus, publishedNow, scheduledAt };
}

// 暗号认领的公共落账：摘暗号（用完即废）→ 落 channel='code' 已通过记录 → 转账归属 → 发通知。
// 两条入口共用：作品详情页（/api/works/:id/claim 带暗号）和数据看板空状态（/api/claim/by-code 只凭暗号）。
function finishCodeClaim(w, code, user, ip, claimPublishAt) {
  // 额外奖励先取出来：这是站长对这件作品单独承诺的一笔（后台建 / 编辑作品时填的），
  // 只在暗号认领这条路发，金额和原因都要落进认领记录 + 站内消息，事后好对账。
  const bonus = claimBonusOf(w);
  // 用完即废：先摘掉暗号再转账，认领成功后这个暗号就再也用不了（后台重新设即可再开）
  delete w.claimCode;
  delete w.claimBonus;   // 和暗号同一条命：暗号没了，这笔奖励也不该再挂在作品上
  saveWorks();
  const now = new Date().toISOString();
  // 先落一条「已通过」的记录再转账：后台认领页能看到是谁、什么时候、从哪个 IP 用暗号认领的。
  // 暗号本身不写进记录（后台截图会把它带出去），只留 6 位指纹，便于和后台记录里的暗号对照。
  claims.unshift({
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    workId: w.id,
    userId: user.id,
    username: user.username,
    channel: 'code',
    status: 'approved',
    evidence: `暗号认领：${user.username} 于 ${now.slice(0, 16).replace('T', ' ')} 填对了这件作品单独设置的认领暗号。`,
    codeHash: crypto.createHash('sha256').update('claimcode|' + normClaimCode(code)).digest('hex').slice(0, 6),
    ip,
    ipKey: crypto.createHash('sha256').update('claimcode|' + ip).digest('hex').slice(0, 12),
    // 额外奖励留档：事后查「这笔灯火为什么发」不用再去翻作品字段（认领时已被清掉）
    bonusPoints: bonus ? bonus.points : 0,
    bonusReason: bonus ? bonus.reason : '',
    createdAt: now,
    handledAt: now,
    note: '暗号认领 · 即时通过' + (bonus ? ` · 额外奖励 ${bonus.points} 盏` : '')
  });
  saveClaims();
  const r = finalizeClaimTransfer(w, user.id, user.username, 'claim', claimPublishAt);
  // 暗号额外奖励：在默认上传奖励（首件 200 / 后续 50）之外另发一笔，是加法不是覆盖。
  // 放在 finalizeClaimTransfer 之后发（站内消息是 unshift，后写的在上面），
  // 于是「认领成功 + 上传奖励」的总述压在顶上，这笔的明细解释紧跟在它下面；
  // 单独记一种流水（claimbonus），用户能在灯光明细里把这两笔分开看清。
  if (bonus) {
    const left = addPoints(user.id, bonus.points, 'claimbonus', w.id);
    addNotice(user.id, {
      kind: 'points',
      title: `暗号认领额外奖励 +${bonus.points} 盏灯火已到账`,
      text: `「${w.title}」${bonus.reason ? `：${bonus.reason}` : '：站长给这件作品单独设了暗号认领奖励'}。`
        + `这笔 ${bonus.points} 盏是在上传奖励之外额外送的，当前余额 ${left} 盏。`,
      points: left,
      delta: bonus.points
    });
  }
  addNotice(user.id, {
    kind: 'system',
    title: `「${w.title}」认领成功`,
    text: `口令正确，这件作品已归到你名下：署名、数据看板、编辑与推广权限都已生效。`
      + (r.publishedNow ? `这件作品原本排在之后定时发布，你选了立即上线，现在就能在列表里看到。` : '')
      + (r.scheduledAt ? `这件作品已按你选的时间定时上线，到点前不会公开，也不进日榜。` : '')
      + (r.uploadReward ? (r.uploadReward.instantPaid
          ? `上传奖励 ${r.uploadReward.amount} 盏灯火已全额到账（不用等观察期），现在就能去「推荐自己的作品」换个推荐位。`
          : `上传奖励 ${r.uploadReward.amount} 盏灯火会在作品正式上线后全额到账（不用再等观察期）。`) : '')
      + (bonus ? `另有暗号认领额外奖励 ${bonus.points} 盏${bonus.reason ? `（${bonus.reason}）` : ''}已单独到账。` : '')
      + (r.osBonus ? `已按开源作品补发 ${r.osBonus} 盏灯火。` : '')
      + (r.settledTips ? `这件作品此前收到的 ${r.settledTips} 盏灯火，也已转到你的余额里。` : '')
  });
  return { settledTips: r.settledTips, osBonus: r.osBonus, bonusPoints: bonus ? bonus.points : 0 };
}

// 一个暗号可能被站长同时设在同一位作者的几件作品上（一次收录 TA 一批作品）。
// 这种情形填对一次就该整批归属，所以两条入口都先算「这个暗号该认领哪几件」：
//   · 只收「作者名相同」的件 —— 暗号被误设到别人作品上时，不能顺手把别人的作品也划走；
//   · 优先把「作者名就是当前账号」的那件当主件 —— 暗号先后发给不同作者时，
//     不会把上一位作者还没认领的作品错划给这一位。
// anchor（可选）= 详情页里作者正在看的那件：有它就以它为准，批次只收同作者同暗号的件。
function codeClaimTargets(code, user, anchor) {
  const norm = normClaimCode(code);
  const who = String((user && user.username) || '').trim().toLowerCase();
  const key = w => String(w.author || '').trim().toLowerCase();
  const usable = w => !w.userId && w.userId !== user.id && isClaimable(w);
  const hits = works.filter(w => claimCodeOn(w) && normClaimCode(w.claimCode) === norm);
  if (!hits.length) return { primary: null, targets: [] };
  const primary = (anchor && usable(anchor))
    ? anchor
    : hits.find(w => usable(w) && key(w) === who) || hits.find(usable) || hits[0];
  // 作者名是空的（匿名且没留名字）就不做同批：没有名字可比，凑批等于把别人的作品划走
  const pk = key(primary);
  const targets = usable(primary)
    ? (pk ? hits.filter(w => usable(w) && key(w) === pk) : [primary])
    : [];
  return { primary, targets };
}

// 整批按同一套口径落账（每件各走一次 finishCodeClaim：摘暗号 + 落记录 + 公告 + 发奖），
// 各件的数字加总后一次性回给前端；titles 让前端能说清「哪几件归了你」。
function claimByCodeBatch(targets, code, user, ip, claimPublishAt) {
  const out = { title: '', titles: [], count: 0, settledTips: 0, osBonus: 0, bonusPoints: 0, scheduledAt: '' };
  targets.forEach(w => {
    const r = finishCodeClaim(w, code, user, ip, claimPublishAt);
    out.titles.push(w.title);
    out.count += 1;
    out.settledTips += Number(r.settledTips) || 0;
    out.osBonus += Number(r.osBonus) || 0;
    out.bonusPoints += Number(r.bonusPoints) || 0;
    if (r.scheduledAt) out.scheduledAt = r.scheduledAt;
  });
  out.title = out.titles[0] || '';
  return out;
}

// 认领前探测（2026-12-15）：这个暗号命中的作品是不是「定时待发、还没上线」。
// 前端在详情页锚点认领 / 主链 ?c= / 数据看板填暗号三条路径里，只有暗号、未必拿得到作品状态，
// 所以由服务端按 codeClaimTargets 同一口径算一次，告诉前端要不要弹「发布时机」选择窗。
// 只读、不下发明文暗号、不泄露作品标题以外的信息；错误码与 by-code 一致（都对「不正确」），
// 并共用撞库限速。前端拿到 pending=true 才弹窗，false 就走原来的「认领即上线」。
app.post('/api/claim/schedule-preview', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const code = String((req.body && req.body.code) || '').trim();
  const workId = String((req.body && req.body.workId) || '').trim();
  if (!code) return res.json({ pending: false });
  if (!rateLimit('claimsched:' + user.id, 30, 3600000)) return res.json({ pending: false });
  const anchor = workId ? works.find(x => x.id === workId) : null;
  const { targets } = codeClaimTargets(code, user, anchor);
  const list = targets.length ? targets : (anchor && isClaimable(anchor) && claimCodeOn(anchor) ? [anchor] : []);
  res.json({ pending: list.some(isScheduledPending) });
});

app.post('/api/works/:id/claim', async (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const w = works.find(x => x.id === req.params.id);
  if (!w) return res.status(404).json({ error: '作品不存在' });
  if (w.userId === user.id) return res.status(400).json({ error: '这是你自己发布的作品，无需认领' });
  // 授权一键认领：站长直接向作者约稿收录的作品，可预先授权给作者的账号——
  // TA 点一下就按「认领通过」的同一套口径归到名下，不用交证据、不用再审核。
  // 冒名防护：授权可能给还没注册的名字先授，这里要求认领账号的注册时间早于授权时间——
  // 比站长授权更早抢注同名号的直接拒（防假冒认领）；授权之后才注册的也拒，让真作者走暗号/人工审核。
  const isAuthed = !!(w.claimAuthorized && String(w.claimAuthorized).toLowerCase() === user.username.toLowerCase())
    && !(w.claimAuthAt && user.createdAt && new Date(user.createdAt) > new Date(w.claimAuthAt));
  if (!isAuthed && w.claimAuthorized && String(w.claimAuthorized).toLowerCase() === user.username.toLowerCase()
    && w.claimAuthAt && user.createdAt && new Date(user.createdAt) > new Date(w.claimAuthAt)) {
    return res.status(403).json({ error: '授权仅对授权时已注册的账号生效（你的账号注册晚于授权时间，已按抢注拦截）。如你是作者本人，请向站长要认领暗号，或提交创作证据走人工审核' });
  }
  // 认领由管理员逐条开放；无归属作品（匿名投稿 / 后台代传）默认开放；被授权人不受开关限制
  if (!isAuthed && !isClaimable(w)) return res.status(400).json({ error: '该作品暂未开放认领' });
  if (isAuthed) {
    const r = finalizeClaimTransfer(w, user.id, user.username, 'claim');
    addNotice(user.id, {
      kind: 'system',
      title: `「${w.title}」认领成功`,
      text: `站长已把这件作品授权给你，一键认领成功，归到你的名下：署名、数据看板、编辑与推广权限都已生效。`
        + (r.publishedNow ? `这件作品原本排在之后定时发布，认领成功后已立即上线，现在就能在列表里看到。` : '')
        + (r.uploadReward ? (r.uploadReward.instantPaid
            ? `上传奖励 ${r.uploadReward.amount} 盏灯火已全额到账（不用等观察期），现在就能去「推荐自己的作品」换个推荐位。`
            : `上传奖励 ${r.uploadReward.amount} 盏灯火会在作品正式上线后全额到账（不用再等观察期）。`) : '')
        + (r.osBonus ? `已按开源作品补发 ${r.osBonus} 盏灯火。` : '')
        + (r.settledTips ? `这件作品此前收到的 ${r.settledTips} 盏灯火，也已转到你的余额里。` : '')
    });
    return res.json({ ok: true, claimed: true, settledTips: r.settledTips, osBonus: r.osBonus });
  }
  // 认领暗号：站长在后台给这件作品单独设的 ≤10 位字符串（比如 abc123），告诉作者就行。
  // 作者填对本件暗号 → 当场按「认领通过」的同一套口径归属 + 发奖，不进审核队列；
  // 认领成功后暗号自动删除（用完即废，和授权认领 claimAuthorized 用完即清同一口径）。
  // 安全边界：仍然只对「开放认领、还没有归属」的作品生效（上面已拦），暗号永不下发到前端，
  // 错误尝试按 IP 限速，每次成功都留一条 channel='code' 的已通过记录供后台追溯。
  const code = String((req.body && req.body.code) || '').trim();
  if (code && !isAuthed) {
    if (!claimCodeOn(w)) return res.status(400).json({ error: '这件作品没有设置认领暗号，请提交创作证据走人工审核' });
    if (!rateLimit('claimcode:' + user.id, 30, 3600000)) {
      return res.status(429).json({ error: '暗号认领太频繁了，请 1 小时后再试' });
    }
    const ip = clientIp(req);
    // 同一出口 IP（公司 / 校园网 / 手机基站）下多个作者同时认领是正常的，所以只有「猜错」才计数；
    // 但一旦错到 10 次，这个 IP 就整体锁一小时——锁住之后连对的口令也不放行，
    // 否则「错=429、对=200」等于把 400/200 的答案又还给了撞库的人。
    const ipKey = 'claimcodeip:' + ip;
    if (rateUsedUp(ipKey, 10, 3600000)) {
      return res.status(429).json({ error: '口令尝试次数过多，请 1 小时后再试' });
    }
    if (normClaimCode(code) !== normClaimCode(w.claimCode)) {
      rateLimit(ipKey, 10, 3600000);
      return res.status(400).json({ error: '认领暗号不正确，请向站长核对后再试' });
    }
    // 用完即废、落已通过记录、转账归属、发通知：公共落账见 finishCodeClaim。
    // 详情页以「这件」为准（anchor=w）：同暗号、同一作者的其它件一并归属，
    // 填一次就把这一批都拿到手，不用回头逐件再填。
    // 作者认领时自选的上线时刻（2026-12-15）：只对定时待发的作品生效，校验失败直接回错误。
    // 一批同作者同暗号的作品共用一个选择——pick 一个时间，整批按它上线。
    const claimPublishAt = readClaimPublishAt(req.body, w, res);
    if (claimPublishAt === false) return;
    const { targets } = codeClaimTargets(code, user, w);
    const r = claimByCodeBatch(targets.length ? targets : [w], code, user, ip, claimPublishAt);
    return res.json({ ok: true, claimed: true, ...r });
  }
  // 交证据走人工审核这条路，才吃 5 次/小时 的限制（口令认领在上面有自己的一套）
  if (!rateLimit('claim:' + user.id, 5, 3600000)) {
    return res.status(429).json({ error: '提交过于频繁，请稍后再试' });
  }
  const evidence = String((req.body && req.body.evidence) || '').trim();
  if (evidence.length < CLAIM_EVIDENCE_MIN) {
    return res.status(400).json({ error: `请提供能证明你是作者的证据（至少 ${CLAIM_EVIDENCE_MIN} 个字）` });
  }
  if (evidence.length > 1000) return res.status(400).json({ error: '证据描述最多 1000 字' });
  if (claims.some(c => c.workId === w.id && c.userId === user.id && c.status === 'pending')) {
    return res.status(400).json({ error: '你已提交过认领申请，正在审核中' });
  }
  // AI 初审：认领本来就要人工审，AI 意见只存档给管理员参考，不直接拒绝（避免误伤真作者）
  const ai = await aiReviewGate('作品认领申请证据：' + evidence);
  const claim = {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    workId: w.id,
    userId: user.id,
    username: user.username,
    evidence: evidence.slice(0, 1000),
    contact: String((req.body && req.body.contact) || '').trim().slice(0, 100),
    status: 'pending',
    aiReview: ai,
    createdAt: new Date().toISOString()
  };
  claims.unshift(claim);
  saveClaims();
  res.status(201).json({ ok: true, claim: { id: claim.id, status: claim.status } });
});

// 只凭暗号认领：数据看板空状态点「认领」进来的作者手里只有作品的暗号，
// 不该要求 TA 先去站内翻到那件作品再走详情页。这里全站扫一遍匹配暗号的作品，
// 命中且「开放认领、无归属」就按同一套口径当场归属（finishCodeClaim）；
// 同一暗号覆盖同一位作者的好几件时整批归属，填一次就全部到手（见 codeClaimTargets）。
// 防撞库与详情页入口同一套限速：按用户 30 次/时 + 猜错按 IP 锁 10 次/时；
// 暗号不存在和暗号错误都只回同一句「不正确」，不泄露「有没有这个暗号」。
// 暗号能对上但作品不可认领时可以如实说——能对上说明请求方本来就持有暗号，不算泄露。
app.post('/api/claim/by-code', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  const code = String((req.body && req.body.code) || '').trim();
  if (!code) return res.status(400).json({ error: '请填写站长发你的认领暗号' });
  if (!rateLimit('claimcode:' + user.id, 30, 3600000)) {
    return res.status(429).json({ error: '暗号认领太频繁了，请 1 小时后再试' });
  }
  const ip = clientIp(req);
  const ipKey = 'claimcodeip:' + ip;
  if (rateUsedUp(ipKey, 10, 3600000)) {
    return res.status(429).json({ error: '口令尝试次数过多，请 1 小时后再试' });
  }
  // 查找口径与详情页入口同一条（codeClaimTargets）：先挑「无归属且开放认领」的那件，
  // 再把同暗号、同一作者的其它件一起收进来——站长把同一个暗号设在几件作品上时填一次就整批归属。
  const { primary, targets } = codeClaimTargets(code, user);
  if (!primary) {
    rateLimit(ipKey, 10, 3600000);   // 猜错才计数：输对的作者不消耗 IP 预算（与详情页入口同一口径）
    return res.status(400).json({ error: '认领暗号不正确，请向站长核对后再试' });
  }
  // 命中但不可认领时才给具体解释：能对上说明请求方本来就持有暗号，不算泄露
  if (primary.userId === user.id) return res.status(400).json({ error: '这件作品已经在你名下了' });
  if (primary.userId) return res.status(400).json({ error: '这个暗号对应的作品已经有归属了' });
  if (!isClaimable(primary)) return res.status(400).json({ error: '这个暗号对应的作品暂未开放认领，请联系站长' });
  // 作者认领时自选的上线时刻（2026-12-15）：只对定时待发的作品生效，校验失败直接回错误。
  const claimPublishAt = readClaimPublishAt(req.body, primary, res);
  if (claimPublishAt === false) return;
  const r = claimByCodeBatch(targets.length ? targets : [primary], code, user, ip, claimPublishAt);
  return res.json({ ok: true, claimed: true, ...r });
});

// 我的认领记录（前端用来显示「审核中 / 已通过」状态）
