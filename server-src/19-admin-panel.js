// ================= 管理端 =================

// 机器人防误伤试运行对照（只读，后台鉴权）：/api/admin/bot-guard?date=YYYY-MM-DD（默认今天）
// list=0 只看汇总不带明细。不改任何现有统计/展示，逐天抽样核对误伤用。
app.get('/api/admin/bot-guard', requireAdmin, (req, res) => {
  const out = botGuardSummary(String(req.query.date || ''));
  if (req.query.list === '0') out.flagged = out.flagged.length;
  res.json(out);
});

app.get('/api/admin/stats', requireAdmin, (req, res) => {
  // 注册用户：累计 / 今日新增 / 近 7 天新增（按本地日期算）。
  // 与 reg-stats 同一口径：企业认证账号（cert.subject）是批量入驻的产品主体，不算注册。
  const today = dateKey();
  const weekAgo = dateKey(new Date(Date.now() - 6 * 86400e3));
  const regUsers = users.filter(u => !(u.cert && String(u.cert.subject || '').trim()));
  let usersToday = 0, users7 = 0, usersTodayMini = 0;
  regUsers.forEach(u => {
    const d = u.createdAt ? dateKey(new Date(u.createdAt)) : '';
    if (d === today) {
      usersToday += 1;
      // 按建号来源拆：小程序「微信一键登录」建号带 regFrom='mini'，其余算网页
      if (u.regFrom === 'mini') usersTodayMini += 1;
    }
    if (d && d >= weekAgo) users7 += 1;
  });
  res.json({
    total: works.length,
    approved: works.filter(w => (w.status || 'approved') === 'approved').length,
    pending: works.filter(w => w.status === 'pending').length,
    // 已下架 = 管理员下架（rejected）+ 作者自主下架（hidden）
    offline: works.filter(isOffline).length,
    reports: reports.filter(r => r.status === '待处理').length,
    feedback: feedback.filter(f => f.status === '待查看').length,
    // 问卷答卷总数（2026-12-15）：后台「问卷」tab 角标要用。问卷是匿名按行追加进 jsonl 的，
    // 这里只数行数不读内容，文件还没人提交时按 0 处理；新增答卷 → 角标变红提醒站长。
    surveys: (() => {
      try {
        if (!fs.existsSync(SURVEY_FILE)) return 0;
        let n = 0;
        fs.readFileSync(SURVEY_FILE, 'utf8').split('\n').forEach(line => { if (line.trim()) n++; });
        return n;
      } catch { return 0; }
    })(),
    appeals: appeals.filter(a => a.status === '待查看').length,
    claims: claims.filter(c => c.status === 'pending').length,
    topicCls: topicClsPendingCount(),   // 后台「归类待审」角标：作者自提的归类调整等站长拍板
    limitedTasks: limitedTaskSubmits().filter(s => s.status === 'pending').length,
    friendReqs: friendReqs.length,
    // 开源好物提交队列：前台弹窗提交、star 没过自动线等着人工看的
    openSubmits: openSource.pendingSubmitCount(),
    // 微信客服未读（小程序消息推送过来的会话，后台「微信客服」页处理）
    kf: Object.keys(kfThreads).reduce((s, k) => s + (kfThreads[k].unread || 0), 0),
    // 待办角标补充（2026-11-14）：管理员申请 / 勋章申请 / 作者未读回信。
    // 这些原本只有点进对应 tab 才看得到，站长在外面不知道有人来申请了。
    adminApps: loadAdmins().applications.length,
    badgeApplies: Object.values(badgeData.applies || {}).reduce((s, box) => s + Object.keys(box || {}).length, 0),
    repliesUnread: notices.reduce((s, n) => {
      if (n.feedbackId || !Array.isArray(n.thread)) return s;
      return s + n.thread.filter(m => m && m.from === 'user' && !m.read).length;
    }, 0),
    views: works.reduce((s, w) => s + (w.views || 0), 0),
    likes: works.reduce((s, w) => s + (w.likes || 0), 0),
    users: regUsers.length,
    usersToday,
    usersTodayMini,
    users7,
    usersMini: regUsers.filter(u => u.regFrom === 'mini').length,
    promo: promoStatsForAdmin(),
    search: searchStatsForAdmin(),
    find: findStatsForAdmin(),
    traffic: trafficStats(),
    ...visitStats()
  });
});

// ---- 实名核验开关（2026-11-19）----
// 平时关着（不烧短信费、发布无门槛），提交安全评估 / 复核前在后台点一下开，
// 不用登服务器改 data/sms.json 再重启（手改 JSON 少个逗号服务就起不来）。
// 改的是 sms.json 的 enabled，与 publishGate、/api/register 共用同一个开关：
// 2026-12-22 起打开后注册也强制手机号验证码（注册即实名）；关着时注册与发布都不拦人，
// 所以本地/未配通道不会把注册锁死。
function smsSentToday() {
  try {
    const f = path.join(SEC_LOG_DIR, new Date().toISOString().slice(0, 10) + '.log');
    if (!fs.existsSync(f)) return 0;
    let n = 0;
    for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
      if (line.indexOf('sms_send') < 0) continue;
      try { const r = JSON.parse(line); if (r.k === 'sms_send' && r.ok === true) n += 1; } catch { /* 断行跳过 */ }
    }
    return n;
  } catch { return 0; }
}

app.get('/api/admin/sms-config', requireAdmin, (req, res) => {
  const st = sms.status();
  res.json({
    enabled: st.enabled,
    mode: st.mode,                 // live（真通道）/ off（关着）/ misconfigured（开了但配置不全）
    configured: st.configured,
    required: smsRequired(),       // 通道是否生效：此刻注册与发布是否强制手机号核验（2026-12-22 起注册也要）
    sign: st.sign,
    template: st.template,
    validTime: st.validTime,
    globalPerDay: st.globalPerDay,
    // 实时用量（内存/落盘计数，重启不丢）。sentToday 是读安全日志算出来的，事后取证用，
    // 两个数偶尔差 1~2 条属正常（写日志失败或进程崩在中间）。
    todayUsed: st.todayUsed,
    todayLeft: st.todayLeft,
    alerted: st.alerted,                // 今天已经报过的告警档位，如 ['0.6','0.8']
    captchaOn: captchaRequired(),       // 发码前是否强制滑块
    verified: users.filter(u => u.phoneHash).length,   // 已核验账号数（整改说明里要写这个数）
    kept: users.filter(u => u.phoneKeepHash && !u.phoneHash).length,   // 只预留、还没核验的人数
    verifyBonus: st.verifyBonus,        // 首次核验通过发多少盏（0 或留空 = 不发）
    total: users.length,
    sentToday: smsSentToday(),
  });
});

app.post('/api/admin/sms-config', requireAdmin, (req, res) => {
  // 只改额度：不动开关。后台那个数字框单独提交，避免「改个数字顺手把开关也拨了」
  // 验证码有效期同理：单独一个口，写入 data/sms.json 后 reload() 由 sms-auth 内部处理。
  if (req.body && req.body.validTime !== undefined) {
    const r = sms.setValidTime(req.body.validTime);
    if (!r.ok) return res.status(400).json({ error: r.error });
    secLog('sms_switch', req, secCtx(req, { ok: true, d: 'validTime:' + r.validTime }));
    return res.json({ ok: true, validTime: r.validTime });
  }
  if (req.body && req.body.verifyBonus !== undefined) {
    const r0 = sms.setVerifyBonus(req.body.verifyBonus);
    if (!r0.ok) return res.status(400).json({ error: r0.error });
    secLog('sms_switch', req, secCtx(req, { ok: true, d: 'bonus:' + r0.verifyBonus }));
    return res.json({ ok: true, verifyBonus: r0.verifyBonus });
  }
  const want = !!(req.body && (req.body.enabled === true || req.body.enabled === '1' || req.body.enabled === 'true'));
  const r = sms.setEnabled(want);
  if (!r.ok) return res.status(500).json({ error: r.error });
  secLog('sms_switch', req, secCtx(req, { ok: true, d: (want ? 'on' : 'off') + ':' + r.mode }));
  // 开着但配置不全：mode 会落到 misconfigured，smsRequired() 仍为 false——
  // 也就是说「点了开启却没人被拦」，容易被误当成已整改。这里必须说清楚。
  const warning = (want && !r.configured) ? '通道配置不完整（缺 AccessKey / 签名 / 模板），已写入开启状态但实际不会强制核验' : '';
  res.json({ ok: true, enabled: want, mode: r.mode, configured: r.configured, required: smsRequired(), warning });
});

// ---- 搜索词屏蔽名单（后台手动拉黑，不进前台热搜榜） ----
// GET：把名单整份读给后台；POST：block / unblock 一个词。
// 改完立刻作废热搜缓存——不用等 60 秒 TTL，前台下一次拉就是新榜单。
function readSearchBlockFile() {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'search-block.json'), 'utf-8'));
    return Array.isArray(raw) ? raw : [];
  } catch { return []; }
}

app.get('/api/admin/search-block', requireAdmin, (req, res) => {
  res.json({ words: readSearchBlockFile() });
});

app.post('/api/admin/search-block', requireAdmin, (req, res) => {
  const body = req.body || {};
  const action = body.action === 'unblock' ? 'unblock' : 'block';
  const word = normSearchQ(body.q);
  if (action === 'block' && !word) return res.status(400).json({ error: '词不能为空' });
  if (word.length > SEARCH_KW_MAXLEN) return res.status(400).json({ error: '词太长了' });
  const key = word.toLowerCase();
  // 同词不同写法只留一份（小写合并），unblock 也按小写匹配才能把当初拉黑的词真正删掉
  const words = readSearchBlockFile().filter(x => normSearchQ(x).toLowerCase() !== key);
  if (action === 'block') words.push(word);
  try {
    writeJSON('search-block.json', words);
  } catch (e) {
    return res.status(500).json({ error: '保存失败，请重试' });
  }
  hotSearchCache = { at: 0, items: null };   // 作废热搜缓存，前台立刻生效
  res.json({ ok: true, action, words });
});

// ---- 热词种子管理（后台「搜索词」页） ----
// 热词 = search-seed.json 里的冷启动种子，跟 search-log.json 的真实搜索统计物理隔离：
// 加热词不写进搜索次数/人数，后台排行数字不会被运营词污染；但会立刻影响前台「大家最近在搜」。
// 每项 { w, pin }，pin 的词在 6 条种子名额里优先占座，其余随机抽；老配置纯字符串数组也认。
function readHotSeedFile() {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'search-seed.json'), 'utf-8'));
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  } catch { return {}; }
}
function hotSeedConfig() {
  const raw = readHotSeedFile();
  const words = hotSeedWords(raw);
  const peopleMin = hotSeedInt(raw, 'peopleMin', 1, 1, 999);
  const peopleMax = hotSeedInt(raw, 'peopleMax', 3, 1, 999);
  return {
    enabled: raw.enabled !== false && words.length > 0,
    words,
    pick: hotSeedInt(raw, 'pick', 6, 0, 12),
    peopleMin: Math.min(peopleMin, peopleMax),
    peopleMax: Math.max(peopleMin, peopleMax),
    newPick: hotSeedInt(raw, 'newPick', 6, 0, 12),
    newMin7: hotSeedInt(raw, 'newMin7', 1, 1, 999),
  };
}

app.get('/api/admin/hot-seeds', requireAdmin, (req, res) => {
  res.json(hotSeedConfig());
});

app.post('/api/admin/hot-seeds', requireAdmin, (req, res) => {
  const body = req.body || {};
  const action = ['add', 'remove', 'pin', 'unpin', 'enable'].includes(body.action) ? body.action : 'add';
  const raw = readHotSeedFile();
  const words = hotSeedWords(raw);
  let changed = false;
  if (action === 'enable') {
    const want = body.enabled === true || body.enabled === '1' || body.enabled === 'true';
    changed = (raw.enabled !== false) !== want;
    raw.enabled = want;
  } else {
    const q = normSearchQ(body.q);
    if (!q) return res.status(400).json({ error: '词不能为空' });
    if (q.length > SEARCH_KW_MAXLEN) return res.status(400).json({ error: '词太长了' });
    const key = q.toLowerCase();
    const i = words.findIndex(x => x.w.toLowerCase() === key);
    if (action === 'add') {
      if (i < 0) { words.push({ w: q, pin: false }); changed = true; }
      raw.enabled = true;   // 手动加词就是想让它上前台，不用再去开开关
    } else if (i >= 0) {
      if (action === 'remove') { words.splice(i, 1); changed = true; }
      else if (words[i].pin !== (action === 'pin')) {
        words[i].pin = action === 'pin';
        changed = true;
        if (action === 'pin') raw.enabled = true;
      }
    }
    raw.words = words.slice(0, 120);
  }
  try {
    writeJSON('search-seed.json', raw);
  } catch (e) {
    return res.status(500).json({ error: '保存失败，请重试' });
  }
  hotSearchCache = { at: 0, items: null };   // 作废缓存，前台下一次拉就是新榜单
  res.json({ ok: true, changed, ...hotSeedConfig() });
});

// 行为流水看板：单独一个接口，不塞进 /api/admin/stats——
// stats 是后台每次刷新/定时都会拉的，流水要扫月度文件，没必要绑在一起跑。
app.get('/api/admin/behavior', requireAdmin, (req, res) => {
  try {
    res.json(behaviorStats(req.query.days));
  } catch (e) {
    res.status(500).json({ error: '统计失败：' + e.message });
  }
});

// 手动清掉某个人的流水（后台「人」那一栏的操作；用户自助清空走 /api/behavior/clear）
app.post('/api/admin/behavior/clear', requireAdmin, (req, res) => {
  const key = String((req.body && req.body.p) || '');
  if (!BEHAVIOR_PERSON_RE.test(key)) return res.status(400).json({ error: '人键格式不对' });
  res.json({ ok: true, ...behaviorClear(key) });
});

// ---------- 外链巡检（tools/link-guard.js 的后台入口） ----------
// 只出报告，不碰任何作品数据：所有写操作只有「白名单」这一处（data/link-skip.json）。
// 巡检本身是重活（118 条外链各自 curl 一遍，整轮约 45 秒），绝不能塞进请求里同步等，
// 所以 POST /run 起一个子进程，进度记内存，页面轮询 /job 拿百分比与增量日志。
const LINK_DIR = path.join(__dirname, 'tools', 'link-health');
const LINK_SKIP_FILE = 'link-skip.json';
// 与 tools/link-guard.js 的 BUILTIN_SKIP_HOSTS 保持一致：页面只展示、不许在页面删
// 2026-12-17 站长定：github.io（GitHub Pages）移出白名单，Pages 删了就是真 404，不能整段跳过
const LINK_SKIP_BUILTIN = [
  'github.com', 'githubusercontent.com', 'githubassets.com', 'ghcr.io',
  'apps.apple.com', 'chromewebstore.google.com'
];
const LINK_HOST_RE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
const LINK_REPORT_RE = /^report-\d{8}-\d{4}$/;

function readLinkSkipHosts() {
  const raw = readJSON(LINK_SKIP_FILE, null);
  const list = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.hosts) ? raw.hosts : []);
  return list.map(s => String(s || '').trim().toLowerCase()).filter(h => LINK_HOST_RE.test(h));
}

let linkJob = null;   // { id, startedAt, endedAt, total, done, phase, log[], error, report }

function linkJobPublic() {
  if (!linkJob) return null;
  return {
    id: linkJob.id, startedAt: linkJob.startedAt, endedAt: linkJob.endedAt,
    total: linkJob.total, done: linkJob.done, phase: linkJob.phase,
    error: linkJob.error, report: linkJob.report,
    log: linkJob.log.slice(-12)
  };
}

function linkReports(limit) {
  let files = [];
  try { files = fs.readdirSync(LINK_DIR).filter(f => /^report-\d{8}-\d{4}\.json$/.test(f)); } catch { return []; }
  return files.sort().reverse().slice(0, limit || 30).map(f => {
    const name = f.replace(/\.json$/, '');
    let at = 0, count = {}, total = 0;
    try {
      const d = JSON.parse(fs.readFileSync(path.join(LINK_DIR, f), 'utf-8'));
      at = Date.parse(d.at) || 0; count = d.count || {}; total = d.total || 0;
    } catch { /* 坏文件只给个名字 */ }
    return { name, at, total, count };
  });
}

// 巡检报告里有死链/风险页时告诉作品作者本人（站长后台本来就看得见，不用重复通知）。
// 一周同一个作者最多一条：自动巡检每天跑，链接没修好天天提醒只会让人关掉铃铛。
// 只看 work 来源，慢/跳转这类抖动不打扰；按作品聚合，一个 URL 挂在多件作品上也不会刷屏。
function notifyLinkHealthAuthors(reportName) {
  let rep;
  try { rep = linkReadReport(reportName); } catch { return 0; }
  const bad = (rep.results || []).filter(r => r.level === 'dead' || r.level === 'risky');
  if (!bad.length) return 0;
  const byOwner = new Map();
  bad.forEach(r => (Array.isArray(r.from) ? r.from : []).forEach(f => {
    if (!f || f.kind !== 'work' || !f.id) return;
    const w = works.find(x => x.id === f.id);
    if (!w || !w.userId || !users.some(u => u.id === w.userId)) return;
    let mine = byOwner.get(w.userId);
    if (!mine) { mine = new Map(); byOwner.set(w.userId, mine); }
    if (!mine.has(w.id)) mine.set(w.id, { id: w.id, title: f.title || w.title });
  }));
  const week = Math.floor(Date.now() / (7 * 86400000));
  let sent = 0;
  byOwner.forEach((items, uid) => {
    const arr = Array.from(items.values());
    const names = arr.slice(0, 3).map(x => `《${String(x.title).slice(0, 20)}》`).join('、')
      + (arr.length > 3 ? ` 等 ${arr.length} 件` : '');
    if (addNotice(uid, {
      kind: 'system',
      key: `link-health:${week}:${uid}`,
      title: '作品链接体检：有链接打不开了',
      text: `${names} 的外链在最近一次巡检里被标成死链或风险页。方便的话去作品页看一眼，换域名 / 下线了就编辑一下链接；机房抖动造成的误报不用管。`,
      workId: arr[0] && arr[0].id
    })) sent++;
  });
  return sent;
}

function linkReadReport(name) {
  const d = JSON.parse(fs.readFileSync(path.join(LINK_DIR, name + '.json'), 'utf-8'));
  // 只把页面要用的字段传出去：body / chain 这类探活中间态留在盘上
  const results = (Array.isArray(d.results) ? d.results : []).map(r => ({
    url: r.url, host: r.host, level: r.level, why: r.why || '', detail: r.detail || '',
    title: r.title || '', status: r.status || 0,
    from: (Array.isArray(r.from) ? r.from : []).map(f => ({ kind: f.kind, id: f.id, title: f.title }))
  }));
  return { name, at: d.at, total: d.total || results.length, hosts: d.hosts || 0, skipped: d.skipped || 0, count: d.count || {}, results };
}

// 作者本人的「链接体检提醒」（2026-12-17）：只认最新一份巡检报告里 level=dead 且 why=gone
// （HTTP 404/410，脚本已隔 2 秒复核过）的外链；报告超过 7 天视作过期不提示，
// 免得作者修好了还挂着旧结论。只用来在详情页提示作者本人，公开面不显示。
const LINK_HEALTH_TTL = 7 * 86400000;
let linkLatestCache = { key: '', data: null };
function linkLatestReport() {
  let files = [];
  try { files = fs.readdirSync(LINK_DIR).filter(f => /^report-\d{8}-\d{4}\.json$/.test(f)); } catch { return null; }
  if (!files.length) return null;
  files.sort();
  const newest = files[files.length - 1];
  let st;
  try { st = fs.statSync(path.join(LINK_DIR, newest)); } catch { return null; }
  const key = newest + ':' + st.mtimeMs;
  if (linkLatestCache.key !== key) {
    try {
      linkLatestCache = { key, data: JSON.parse(fs.readFileSync(path.join(LINK_DIR, newest), 'utf-8')) };
    } catch { return null; }
  }
  return linkLatestCache.data;
}
function workLinkUrlSet(w) {
  // 与 tools/link-guard.js 的 collect() 同口径：没写协议的按 https:// 补全后再比对
  const norm = u => { let s = String(u || '').trim(); if (!s) return ''; if (!/^https?:\/\//i.test(s)) s = 'https://' + s; return s; };
  const arr = [w.site, w.link, w.repo];
  if (w.links && typeof w.links === 'object') Object.values(w.links).forEach(v => arr.push(v));
  return new Set(arr.map(norm).filter(Boolean));
}
function linkHealthForWork(w) {
  const rep = linkLatestReport();
  if (!rep) return null;
  const atMs = Date.parse(rep.at || '') || 0;
  if (!atMs || Date.now() - atMs > LINK_HEALTH_TTL) return null;
  const urls = workLinkUrlSet(w);
  if (!urls.size) return null;
  const items = [];
  (Array.isArray(rep.results) ? rep.results : []).forEach(r => {
    if (!r || r.level !== 'dead' || r.why !== 'gone') return;
    if (!urls.has(String(r.url || '').trim())) return;
    items.push({ url: String(r.url || ''), status: Number(r.status) || 0, detail: String(r.detail || '') });
  });
  if (!items.length) return null;
  return { at: rep.at, items };
}

app.get('/api/admin/link-health', requireAdmin, (req, res) => {
  res.json({
    builtin: LINK_SKIP_BUILTIN,
    custom: readLinkSkipHosts(),
    job: linkJobPublic(),
    sched: readLinkSched(),
    reports: linkReports(30)
  });
});

app.get('/api/admin/link-health/job', requireAdmin, (req, res) => {
  res.json({ job: linkJobPublic() });
});

app.get('/api/admin/link-health/report', requireAdmin, (req, res) => {
  const name = String(req.query.name || '');
  if (!LINK_REPORT_RE.test(name)) return res.status(400).json({ error: '报告名不对' });
  try { res.json(linkReadReport(name)); }
  catch { res.status(404).json({ error: '报告不存在（可能已被清掉）' }); }
});

// 白名单增删：只落 data/link-skip.json，脚本每次跑现读现合并，改完即生效
app.post('/api/admin/link-health/skip', requireAdmin, (req, res) => {
  const body = req.body || {};
  const action = body.action === 'remove' ? 'remove' : 'add';
  const host = String(body.host || '').trim().toLowerCase()
    .replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, '');
  if (!LINK_HOST_RE.test(host)) return res.status(400).json({ error: '域名格式不对（只填域名，别带路径）' });
  if (action === 'add' && LINK_SKIP_BUILTIN.some(s => host === s || host.endsWith('.' + s))) {
    return res.status(400).json({ error: '该域名已在内置白名单里' });
  }
  let list = readLinkSkipHosts();
  if (action === 'add') {
    if (list.includes(host)) return res.status(400).json({ error: '已经在名单里了' });
    list.push(host);
  } else {
    list = list.filter(h => h !== host);
  }
  try { writeJSON(LINK_SKIP_FILE, { hosts: list, at: new Date().toISOString() }); }
  catch (e) { return res.status(500).json({ error: '保存失败：' + e.message }); }
  res.json({ ok: true, action, custom: list });
});

// 起一轮巡检。页面上的按钮和站内定时器都走这一个入口，同一时刻只允许跑一轮。
function startLinkJob() {
  if (linkJob && !linkJob.endedAt) {
    const e = new Error('上一轮还在跑，等它结束再开'); e.status = 409; throw e;
  }
  const js = path.join(__dirname, 'tools', 'link-guard.js');
  if (!fs.existsSync(js)) {
    const e = new Error('服务器上没有 tools/link-guard.js'); e.status = 500; throw e;
  }

  const job = {
    id: Date.now().toString(36), startedAt: Date.now(), endedAt: 0,
    total: 0, done: 0, phase: '启动中', log: [], error: '', report: ''
  };
  linkJob = job;

  let child;
  try {
    child = spawn(process.execPath, [js], {
      cwd: __dirname,
      env: Object.assign({}, process.env, { LINK_GUARD_PROGRESS: '1' })
    });
  } catch (e) {
    job.endedAt = Date.now();
    job.error = '起不来：' + e.message;
    const err = new Error(job.error); err.status = 500; throw err;
  }

  const eat = chunk => {
    String(chunk).split(/[\r\n]+/).forEach(line => {
      const s = line.trim();
      if (!s) return;
      const p = s.match(/^\[p\]\s+(\d+)\/(\d+)$/);
      if (p) { job.done = Number(p[1]); job.total = Number(p[2]); job.phase = '探活中'; return; }
      const t = s.match(/^待检\s+(\d+)\s+条/);
      if (t) { job.total = Number(t[1]); job.phase = '探活中'; }
      if (/^扫完/.test(s)) job.phase = '整理结果';
      if (/^报告：/.test(s)) job.report = s.replace(/^报告：/, '').trim();
      if (/^结果：/.test(s)) job.log.push(s);
      else if (job.log.length < 200 && !/^\d+\/\d+$/.test(s)) job.log.push(s.slice(0, 200));
    });
  };
  child.stdout.on('data', eat);
  child.stderr.on('data', eat);

  // 兜底：机房出口烂掉时 curl 可能一直不返回，10 分钟强行收尾，别把任务挂在内存里
  const killer = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* 已退出 */ } }, 10 * 60 * 1000);

  child.on('error', e => {
    clearTimeout(killer);
    job.endedAt = Date.now();
    job.phase = '失败';
    job.error = '子进程出错：' + e.message;
  });
  child.on('close', code => {
    clearTimeout(killer);
    job.endedAt = Date.now();
    job.done = job.total || job.done;
    // 脚本自己写报告，这里按落盘时间挑最新一份，比解析 stdout 稳
    try {
      const newest = fs.readdirSync(LINK_DIR).filter(f => /^report-\d{8}-\d{4}\.json$/.test(f))
        .map(f => ({ f, m: fs.statSync(path.join(LINK_DIR, f)).mtimeMs }))
        .sort((a, b) => b.m - a.m)[0];
      if (newest && newest.m >= job.startedAt - 5000) {
        job.report = newest.f.replace(/\.json$/, '');
        const d = JSON.parse(fs.readFileSync(path.join(LINK_DIR, newest.f), 'utf-8'));
        job.count = d.count || {};
      }
    } catch { /* 没落到盘上就算了，页面会提示 */ }
    job.phase = code === 0 && job.report ? '完成' : '失败';
    if (code !== 0 && !job.error) job.error = '脚本退出码 ' + code + '（看日志最后几行）';
    if (job.phase === '完成') {
      try { notifyLinkHealthAuthors(job.report); }
      catch (e) { console.log('[link-health] 作者通知失败：' + e.message); }
    }
  });

  return job;
}

app.post('/api/admin/link-health/run', requireAdmin, (req, res) => {
  try {
    startLinkJob();
    res.json({ ok: true, job: linkJobPublic() });
  } catch (e) {
    res.status(e.status || 409).json({ error: e.message });
  }
});

// ---------- 站内定时巡检（不依赖任何外部调度） ----------
// 站长会换机器、换托管账号、换 WorkBuddy 账号，外部的定时任务说断就断；
// 这套跟着站点进程走：每天到点自己跑一轮，报告落盘，后台打开就能看。
// 配置落 data/link-health-conf.json（auto / hour / lastDay），改完不用重启。
const LINK_SCHED_FILE = 'link-health-conf.json';

function readLinkSched() {
  const raw = readJSON(LINK_SCHED_FILE, null) || {};
  const h = Number(raw.hour);
  return {
    auto: raw.auto !== false,                                   // 默认开
    hour: Number.isInteger(h) && h >= 0 && h <= 23 ? h : 9,      // 默认每天 9 点
    lastDay: String(raw.lastDay || ''),
    lastRun: String(raw.lastRun || '')
  };
}

// 一分钟一跳：命中「设定的小时」且今天还没跑过才动手。
// 记 lastDay 而不是「距上次 24 小时」，是为了机器重启/进程重启后不会多跑一轮。
function linkSchedTick() {
  try {
    const conf = readLinkSched();
    if (!conf.auto) return;
    const now = new Date();
    if (now.getHours() !== conf.hour) return;
    const day = dateKey(now);
    if (conf.lastDay === day) return;
    if (linkJob && !linkJob.endedAt) return;
    startLinkJob();
    writeJSON(LINK_SCHED_FILE, Object.assign({}, conf, { lastDay: day, lastRun: now.toISOString() }));
    console.log('[link-health] 定时巡检触发：' + day + ' ' + conf.hour + ':00');
  } catch (e) {
    console.error('[link-health] 定时巡检没起来：' + e.message);
  }
}
setInterval(linkSchedTick, 60 * 1000);
// 启动后 20 秒先探一次：pm2 刚好在设定小时里重启，不至于漏掉当天那一轮
setTimeout(linkSchedTick, 20 * 1000);

app.get('/api/admin/link-health/schedule', requireAdmin, (req, res) => {
  res.json({ sched: readLinkSched() });
});

app.post('/api/admin/link-health/schedule', requireAdmin, (req, res) => {
  const body = req.body || {};
  const cur = readLinkSched();
  const next = { auto: cur.auto, hour: cur.hour, lastDay: cur.lastDay, lastRun: cur.lastRun };
  if (typeof body.auto === 'boolean') next.auto = body.auto;
  if (body.hour !== undefined) {
    const h = Number(body.hour);
    if (!Number.isInteger(h) || h < 0 || h > 23) return res.status(400).json({ error: '小时要是 0-23 的整数' });
    next.hour = h;
  }
  // 关掉再打开、或改了小时，允许当天再跑一次：把 lastDay 清掉
  if (body.resetDay) next.lastDay = '';
  try { writeJSON(LINK_SCHED_FILE, next); }
  catch (e) { return res.status(500).json({ error: '保存失败：' + e.message }); }
  res.json({ ok: true, sched: next });
});

// ---------- GitHub 仓库预览（后台「1 分钟极速填写」用，2026-11-16）----------
// 浏览器直连 GitHub API 在部分网络下会被限流（实测用户浏览器 403、Node 200），
// 改由服务端代取。线上已验证 api.github.com 可达；raw.githubusercontent.com 不通，
// 所以 README 走 API 的 /readme 端点，不碰 raw 域名。
// 匿名配额 60 次/小时，加 30 分钟内存缓存，重复读同一个仓库不重复消耗。
const GH_PREVIEW_CACHE = new Map();
const GH_PREVIEW_TTL = 30 * 60 * 1000;
const GH_PREVIEW_TIMEOUT = 9000;

function ghPreviewParse(raw) {
  const s = String(raw || '').trim().replace(/\.git$/i, '');
  let m = s.match(/^https?:\/\/(?:www\.)?github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)(?:[/?#].*)?$/i);
  if (!m) m = s.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/);
  return m ? { owner: m[1], repo: m[2] } : null;
}

async function ghPreviewFetchJson(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), GH_PREVIEW_TIMEOUT);
  try {
    const r = await fetch(url, {
      headers: { 'User-Agent': 'dm-site-gh-preview', Accept: 'application/vnd.github+json' },
      signal: ctrl.signal
    });
    if (!r.ok) {
      if (r.status === 403 || r.status === 429) throw new Error('GitHub 访问频率超限，半小时后再试');
      throw new Error('GitHub 返回 ' + r.status);
    }
    return await r.json();
  } catch (e) {
    if (e && e.name === 'AbortError') throw new Error('连 GitHub 超时，稍后再试');
    throw e;
  } finally { clearTimeout(timer); }
}

// README → 纯文本素材：喂给 AI 抽分类/形态/关键词用。去掉代码块、徽章、HTML 和 markdown 记号，
// 只留正文句子；README 越长噪声越多，截前 2400 字（和 /api/work/parse 的 3000 上限留余量）。
function ghPlainText(md) {
  return String(md || '')
    .replace(/```[\s\S]*?```/g, ' ')                 // 代码块（安装命令、示例）
    .split(/\r?\n/).filter(line => {
      const s = line.trim();
      return s && !/^\[!\[|^!\[|^#{1,6}\s|^\|/.test(s);  // 去徽章、图片、标题、表格
    }).join('\n')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')          // 链接留文字
    .replace(/<[^>]+>/g, '')                          // HTML 标签
    .replace(/[*_`~>]/g, '')
    .replace(/\s+/g, ' ')
    .trim().slice(0, 2400);
}

// 从 README 里抠「大标题 + 开头第一段简介」：跳过徽章、图片、表格、列表和「本地运行」之后的内容
function ghPreviewBrief(md) {
  const lines = String(md || '').split(/\r?\n/);
  let title = '';
  const para = [];
  for (let i = 0; i < Math.min(lines.length, 100); i++) {
    const line = lines[i].trim();
    if (!title) {
      const h = line.match(/^#{1,2}\s+(.+?)\s*#*$/);
      if (h) title = h[1];
      continue;
    }
    if (!line) { if (para.length) break; continue; }
    if (/^\[!\[|^!\[|^---+$|^\|/.test(line)) continue;
    if (/^[-*+]\s/.test(line) && !para.length) continue;
    if (/^(本地运行|安装|用法|功能|目录|简介|快速开始|Features?|Installation|Usage|Getting started)/i.test(line)) break;
    para.push(line);
    if (para.join('').length > 500) break;
  }
  const clean = s => String(s || '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return { title: clean(title), summary: clean(para.join(' ')) };
}

// 后台页签 / 前台投稿共用一份取数逻辑（30 分钟缓存也共用），避免两处口径分叉
async function ghPreviewData(raw) {
  const p = ghPreviewParse(String(raw || '').trim());
  if (!p) throw new Error('链接不像 GitHub 仓库，填完整地址或「用户名/仓库」');
  const key = p.owner + '/' + p.repo;
  const hit = GH_PREVIEW_CACHE.get(key);
  if (hit && Date.now() - hit.at < GH_PREVIEW_TTL) return Object.assign({ cached: true }, hit.data);
  const base = 'https://api.github.com/repos/' + encodeURIComponent(p.owner) + '/' + encodeURIComponent(p.repo);
  const info = await ghPreviewFetchJson(base);
  let brief = { title: '', summary: '' }, readmeOk = false, plain = '';
  try {
    const rm = await ghPreviewFetchJson(base + '/readme');
    if (rm && rm.content) {
      const md = Buffer.from(String(rm.content).replace(/\s/g, ''), 'base64').toString('utf8');
      brief = ghPreviewBrief(md);
      plain = ghPlainText(md);
      readmeOk = !!brief.summary;
    }
  } catch (_) { /* README 读不到就用 About 兜底，不算失败 */ }
  const about = String(info.description || '');
  let homepage = String(info.homepage || '').trim();
  if (homepage && !/^https?:\/\//i.test(homepage)) homepage = 'https://' + homepage;
  // 补分类 / 形态 / 关键词：复用 /api/work/parse 那条链路（extractFromText：AI 优先，
  // 无 key / 超时 / 挂了自动降级到本地词表 ruleParseWork + autoKeywords）。后台调用不受匿名限流。
  // 素材用 README 纯正文 + About，比只用第一段简介抽得准；模型给的分类/形态还要过站里白名单。
  let parsed = { categories: [], types: [], keywords: [], source: 'rules', degraded: true };
  const material = [brief.title || p.repo, plain || '', about].filter(Boolean).join('\n').slice(0, 3000);
  if (material.length >= 8) {
    try {
      const r = await extractFromText(material, plain || material);
      if (r && r.out) {
        const o = r.out;
        parsed = {
          categories: Array.isArray(o.categories) ? o.categories : [],
          types: Array.isArray(o.types) ? o.types : [],
          keywords: Array.isArray(o.keywords) ? o.keywords : [],
          source: o.source || 'rules',
          degraded: !!o.degraded
        };
      }
    } catch (_) { /* 解析挂了就留空，前端照常回填读到的原文 */ }
  }
  const data = {
    repoUrl: 'https://github.com/' + key,
    repoName: p.repo,
    readmeTitle: brief.title,
    about, homepage, readmeOk,
    summary: brief.summary || about,
    site: homepage || '',
    categories: parsed.categories,
    types: parsed.types,
    keywords: parsed.keywords,
    parseSource: parsed.source,
    parseDegraded: parsed.degraded
  };
  GH_PREVIEW_CACHE.set(key, { at: Date.now(), data });
  return data;
}

app.post('/api/admin/github/preview', requireAdmin, async (req, res) => {
  try { res.json(await ghPreviewData((req.body && req.body.url) || '')); }
  catch (e) { res.status(400).json({ error: e.message || '读取 GitHub 失败' }); }
});

// 前台投稿「1 分钟极速填写」用：匿名可调，闸门比后台严。
// GitHub 匿名 API 只有 60 次/小时，分类/形态抽取还走站长的模型额度，
// 所以按 IP 限 5 次/分 + 20 次/时，再加一道全站 20 次/时；缓存命中也照样计数，
// 避免有人拿同一个仓库反复刷。后台已登录的照旧不限。
app.post('/api/work/github-preview', async (req, res) => {
  const raw = String((req.body && req.body.url) || '').trim();
  if (!ghPreviewParse(raw)) return res.status(400).json({ error: '链接不像 GitHub 仓库，填完整地址或「用户名/仓库」' });
  if (!isAdmin(req)) {
    if (!rateLimit('wgh:' + clientIp(req), 5, 60000)) return res.status(429).json({ error: '读取太频繁了，等一分钟再试' });
    if (!rateLimit('wgh-h:' + clientIp(req), 20, 3600e3)) return res.status(429).json({ error: '一小时内读取次数用完了，请手动填写' });
    if (!rateLimit('wgh-all', 20, 3600e3)) return res.status(429).json({ error: 'GitHub 读取有点忙，稍后再试' });
  }
  try { res.json(await ghPreviewData(raw)); }
  catch (e) { res.status(400).json({ error: e.message || '读取 GitHub 失败' }); }
});

// ---------- 注册统计看板 ----------
// 单独接口，不塞进 /api/admin/stats：那边后台每次刷新都拉，这边口径多
// （按天 / 星期 / 来源 / 绑定 / 标签），独立成页，切时间窗时各查各的。
// 口径（后台页面上也写了一份，改这里记得同步文案）：
//  · 「注册」一律按 createdAt 的本地日期归天，企业认证账号（cert.subject）不计；KPI 指标固定全量口径，不随窗口切换
//  · 走势图按所选窗口补齐空天（从窗口首日到今天一天不落），累计 = 窗口前存量 + 逐日新增
//  · 「邀请注册」与端来源口径有重叠（小程序注册也可能带 invitedBy），页面上有说明
//  · 每日活跃 / 回头率读 data/user-days.json 台账（touchActive 逐日记），只能从部署日起算，
//    更早的日子显示「—」；回头率 ＝ 当日活跃里「注册早于当天」的用户占比
//  · 访客口径（主打）回补自 visits.json 日桶：访客 = 当天去重身份
//    （登录按账号 / 网页按 IP / 小程序按设备），回头客 = 开站以来之前也来过的人；
//    逐日真人身份账本（pvBy）2026-11-05 起才有，此前的天只有混着爬虫的粗账，
//    数不出真人 —— 站长拍板不采用，更早的天访客各列显示「—」（VISITOR_LEDGER_FROM）
function regStatsForAdmin(daysRaw) {
  const days = [7, 30, 90].includes(Number(daysRaw)) ? Number(daysRaw) : 0;   // 0 = 全部
  const fromMs = days > 0 ? Date.now() - days * 86400e3 : 0;
  const today = dateKey();
  const weekAgo = dateKey(new Date(Date.now() - 6 * 86400e3));
  const monthAgo = dateKey(new Date(Date.now() - 29 * 86400e3));

  // 注册口径（2026-11-22 站长补）：统计非企业账号，wx 开头的微信辅助号也算注册；
  // 企业认证账号（cert.subject 有主体）是批量入驻的产品主体，不算真人注册，全部注册口径剔除。
  // n = 非企业账号；main / aux 仍分开记，但只给格子 title / 来源卡参考，不当注册口径。
  // 注册列和注册率分子统一取 n，数和率严格同一个数。
  // 活跃 / 访客统计仍按全量人算，企业账号照样算活跃与访客。
  const isEnterpriseAcct = u => !!(u && u.cert && String(u.cert.subject || '').trim());
  const regUsers = users.filter(u => !isEnterpriseAcct(u));
  let usersToday = 0, users7 = 0, users30 = 0;
  let mainToday = 0, main7 = 0, main30 = 0;
  let auxToday = 0, aux7 = 0, aux30 = 0;
  const byDay = new Map();          // 注册日 -> { n, main, aux, mini, miniMain, miniAux, invited, gh, wx }
  const weekday = [0, 0, 0, 0, 0, 0, 0];   // 周一..周日，窗口内
  let miniAll = 0, invitedAll = 0, tempAll = 0, bindWx = 0, bindGh = 0;
  let mainAll = 0, auxAll = 0;
  const tagCount = new Map();
  const withAt = [];

  regUsers.forEach(u => {
    const at = u.createdAt ? new Date(u.createdAt) : null;
    const d = at ? dateKey(at) : '';
    const aux = isWxAuxUser(u);
    if (d === today) { usersToday += 1; aux ? auxToday += 1 : mainToday += 1; }
    if (d && d >= weekAgo) { users7 += 1; aux ? aux7 += 1 : main7 += 1; }
    if (d && d >= monthAgo) { users30 += 1; aux ? aux30 += 1 : main30 += 1; }
    if (at && (!fromMs || at.getTime() >= fromMs)) {
      const o = byDay.get(d) || { n: 0, main: 0, aux: 0, mini: 0, miniMain: 0, miniAux: 0, invited: 0, gh: 0, wx: 0 };
      o.n += 1;
      if (aux) o.aux += 1; else o.main += 1;
      if (u.regFrom === 'mini') {
        o.mini += 1;
        if (aux) o.miniAux += 1; else o.miniMain += 1;
      }
      if (u.invitedBy) o.invited += 1;
      if (u.github) o.gh += 1;
      if (u.wechat) o.wx += 1;
      byDay.set(d, o);
      weekday[(at.getDay() + 6) % 7] += 1;   // 星期分布按非企业账号（含微信辅助号，都是真实用户；企业认证账号不计）
    }
    if (aux) auxAll += 1; else mainAll += 1;
    if (u.regFrom === 'mini') miniAll += 1;
    if (u.invitedBy) invitedAll += 1;
    if (u.tempAcct) tempAll += 1;
    if (u.wechat) bindWx += 1;
    if (u.github) bindGh += 1;
    (Array.isArray(u.tags) ? u.tags : []).forEach(t => tagCount.set(t, (tagCount.get(t) || 0) + 1));
    if (at) withAt.push(u);
  });

  // 窗口起点：days=0 从第一个注册日起；空天也补齐，曲线才连续
  const startDay = days > 0 ? dateKey(new Date(fromMs)) : ([...byDay.keys()].sort()[0] || today);
  const beforeStart = regUsers.filter(u => {
    const dd = u.createdAt ? dateKey(new Date(u.createdAt)) : '';
    return dd && dd < startDay;
  });
  let cum = beforeStart.length;
  let cumMain = beforeStart.filter(u => !isWxAuxUser(u)).length;
  let cumAux = beforeStart.length - cumMain;

  // 每日活跃 / 回头率：读 data/user-days.json 台账（touchActive 逐日记）。
  // 回头率 ＝ 当日活跃里「注册早于当天」的用户占比；注册当天就来玩的算「新用户活跃」。
  // 台账只能从部署之日起积累，此前的日子 act 字段为 null，前端显示「—」。
  const createdDayOf = new Map();
  users.forEach(u => { if (u.createdAt && u.id) { try { createdDayOf.set(u.id, dateKey(new Date(u.createdAt))); } catch (e) { /* 脏数据跳过 */ } } });
  const ud = loadUserDays();
  const ledgerKeys = Object.keys(ud.days).sort();
  const ledgerFrom = ledgerKeys[0] || '';
  // 兜底：今天还没有台账（部署后第一个活跃刻度尚未落盘前 / 老请求只留了 actDay），
  // 用 users 现算一份，端按 lastClient.kind 分——和后台「用户管理」里的最后活跃端同一个口径
  const liveToday = users.filter(u => u.actDay === today);
  const todayRec = ud.days[today] || (liveToday.length
    ? Object.assign({}, ...liveToday.map(u => ({ [u.id]: ((u.lastClient && u.lastClient.kind) === 'mini') ? 1 : 2 })))
    : null);
  function actOf(k) {
    const rec = (k === today && todayRec) ? todayRec : ud.days[k];
    if (!rec) return null;
    let act = 0, actMini = 0, actNew = 0;
    for (const uid of Object.keys(rec)) {
      act += 1;
      if (rec[uid] === 1) actMini += 1;
      if (createdDayOf.get(uid) === k) actNew += 1;
    }
    const actOld = act - actNew;
    return { act, actMini, actWeb: act - actMini, actNew, actOld, ret: act ? Math.round(actOld / act * 1000) / 10 : null };
  }

  // 访客口径（回补自 visits.json 日桶）：
  // 「访客」= 当天来过的去重身份（登录按账号、网页未登录按 IP、小程序按设备，与页脚「访问人数」同一套认人规则）；
  // 回头访客 = 之前（这天之前）也来过的人；回头率 = 回头访客 / 当日访客。
  // 次日回访（2026-11-24 站长定）：当天访客里，次日自然日又来过的人；人天口径，逐日累加。
  // 今天和昨天没有完整次日， cohorts 只算到前天；端拆分按「当天在哪个端」归组。
  // pvBy 里只留下真人（排除名单在写入时就挡了），直接数 keys 即可。
  // 逐日真人身份账本 2026-11-05 起才有（此前只有混着百度蜘蛛的 uv 粗账，数不出真人，
  // 站长拍板不采用）——VISITOR_LEDGER_FROM 之前的天访客各列不出数，前端显示「—」。
  // 小程序访问单独存在 day.mini 子桶（devUv.mini 也记在子桶里），总账要主桶 + 子桶按 vid 并集去重
  // （登录用户两端是同一个 u: 身份，并集天然去重），拆分才能对上「网页回头 = 总回头 − 小程序回头」。
  // 端拆分以「当天主桶有没有 devUv 这本账」为准（11-16 起才记）：没账的天（更早）拆不出来，
  // 小程序访客 / 回头两列都显示「—」；有账而子桶缺 / devUv.mini 缺 = 当天没有小程序访客，照样拆（mini=0、网页=全部）。
  const VISITOR_LEDGER_FROM = '2026-11-05';
  const visitsData = readJSON('visits.json', { days: {} });
  const vDays = (visitsData.days && typeof visitsData.days === 'object') ? visitsData.days : {};
  const seenVids = new Set();
  const visitorDaily = {};   // day -> { v, vNew, vOld, ret, mini, oldMini, oldWeb }
  const visitorSets = {};    // day -> { all:Set, mini:Set|null }，次日回访要拿相邻两天的身份交集
  Object.keys(vDays).sort().forEach(k => {
    if (k < VISITOR_LEDGER_FROM) return;   // 账本起点之前不采用，也不进累计身份集合
    const b = vDays[k] || {};
    const miniBucket = (b.mini && typeof b.mini === 'object') ? b.mini : null;
    const allVids = new Set(Object.keys(b.pvBy || {}));
    if (miniBucket && miniBucket.pvBy) for (const vid of Object.keys(miniBucket.pvBy)) allVids.add(vid);
    let v = 0, vOld = 0, uOld = 0, uOldMini = 0;
    for (const vid of allVids) {
      v += 1;
      if (seenVids.has(vid)) {
        vOld += 1;
        // 回头注册用户：回头访客里已登录的注册账号（u: 身份）。站长 2026-11-22 要求单独列一栏。
        if (vid.startsWith('u:')) uOld += 1;
      }
    }
    let mini = null, miniOld = null, miniSetObj = null;
    if (b.devUv && typeof b.devUv === 'object') {
      const miniSet = (miniBucket && miniBucket.devUv && miniBucket.devUv.mini) || {};
      miniSetObj = new Set(Object.keys(miniSet));
      mini = miniSetObj.size;
      miniOld = 0;
      for (const vid of miniSetObj) if (seenVids.has(vid)) { miniOld += 1; if (vid.startsWith('u:')) uOldMini += 1; }
    }
    visitorDaily[k] = {
      vis: v, visNew: v - vOld, visOld: vOld,
      visRet: v ? Math.round(vOld / v * 1000) / 10 : null,
      visMini: mini,
      visOldMini: miniOld,
      visOldWeb: miniOld != null ? Math.max(0, vOld - miniOld) : null,
      // 回头注册用户及端拆分：端拆分账（devUv）从 11-16 起才有，没账的天端列显示「—」
      visRegOld: uOld,
      visRegOldMini: miniOld != null ? uOldMini : null,
      visRegOldWeb: miniOld != null ? Math.max(0, uOld - uOldMini) : null,
    };
    visitorSets[k] = { all: allVids, mini: miniSetObj };
    for (const vid of allVids) seenVids.add(vid);
  });

  // 次日回访：拿第 k 天和第 k+1 天的身份集合求交集。今天 / 昨天没有完整次日，cohort 只算到前天。
  const nextDayCut = dateKey(new Date(Date.now() - 86400e3));   // 允许的最晚「次日」= 昨天
  const nextDayLastCohort = dateKey(new Date(Date.now() - 2 * 86400e3));
  for (const k of Object.keys(visitorDaily)) {
    const cur = visitorSets[k] || { all: new Set(), mini: null };
    const nextK = dateKey(new Date(Date.parse(k + 'T00:00:00') + 86400e3));
    if (nextK > nextDayCut || nextK < VISITOR_LEDGER_FROM) {
      visitorDaily[k].visNext = null;
      visitorDaily[k].visNextRet = null;
      visitorDaily[k].visNextMini = null;
      visitorDaily[k].visNextWeb = null;
      continue;
    }
    const nextAll = (visitorSets[nextK] && visitorSets[nextK].all) || new Set();
    let n1 = 0, n1Mini = 0;
    for (const vid of cur.all) {
      if (!nextAll.has(vid)) continue;
      n1 += 1;
      if (cur.mini && cur.mini.has(vid)) n1Mini += 1;
    }
    visitorDaily[k].visNext = n1;
    visitorDaily[k].visNextRet = cur.all.size ? Math.round(n1 / cur.all.size * 1000) / 10 : null;
    visitorDaily[k].visNextMini = cur.mini ? n1Mini : null;
    visitorDaily[k].visNextWeb = cur.mini ? Math.max(0, n1 - n1Mini) : null;
  }

  const daily = [];
  for (let t = new Date(startDay + 'T00:00:00'); dateKey(t) <= today; t = new Date(t.getTime() + 86400e3)) {
    const k = dateKey(t);
    const o = byDay.get(k) || { n: 0, main: 0, aux: 0, mini: 0, miniMain: 0, miniAux: 0, invited: 0, gh: 0, wx: 0 };
    cum += o.n;
    cumMain += o.main;
    cumAux += o.aux;
    const a = actOf(k);
    // 账本起点之后没桶的天按「访客 0」补齐（真没记录的天用「—」区分：起点之前才有）
    const vv = visitorDaily[k] || (k >= VISITOR_LEDGER_FROM ? { vis: 0, visNew: 0, visOld: 0, visRet: null, visNext: 0, visNextRet: null, visNextMini: null, visNextWeb: null, visMini: null, visOldMini: null, visOldWeb: null, visRegOld: 0, visRegOldMini: null, visRegOldWeb: null } : {});
    if (vv.vis != null && k > nextDayLastCohort) {
      vv.visNext = null; vv.visNextRet = null; vv.visNextMini = null; vv.visNextWeb = null;
    }
    daily.push(Object.assign({ d: k, n: o.n, main: o.main, aux: o.aux, mini: o.mini, miniMain: o.miniMain, miniAux: o.miniAux, invited: o.invited, gh: o.gh, wx: o.wx, cum, cumMain, cumAux }, a || {}, vv));
  }

  // 近 7 天回头率：窗口最后 7 天里有台账的天加总（老用户活跃 / 总活跃）
  let a7 = 0, o7 = 0;
  daily.slice(-7).forEach(x => { if (x.act != null) { a7 += x.act; o7 += x.actOld; } });
  const ret7 = a7 ? Math.round(o7 / a7 * 1000) / 10 : null;
  const aToday = actOf(today);
  const vToday = visitorDaily[today];

  const tags = [...tagCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12)
    .map(([name, n]) => ({ name, n }));

  const recent = withAt
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    .slice(0, 20)
    .map(u => ({
      at: u.createdAt,
      name: u.nickname || u.username || '未命名',
      from: u.regFrom === 'mini' ? '小程序' : '网页',
      invited: u.invitedBy || '',
      temp: !!u.tempAcct,
      aux: isWxAuxUser(u),
      tags: (Array.isArray(u.tags) ? u.tags : []).join('、'),
      actDay: u.actDay || '',
      gh: (u.github && u.github.login) || '',
      wx: !!u.wechat,
    }));

  return {
    days,
    from: daily.length ? daily[0].d : today,
    to: today,
    visFrom: VISITOR_LEDGER_FROM,
    nextDayLastCohort,   // 次日回访 cohort 截止日；今天 / 昨天没有完整次日，不计
    total: regUsers.length,
    mainAll, auxAll,
    usersToday, users7, users30,
    mainToday, main7, main30,
    auxToday, aux7, aux30,
    activeToday: users.filter(u => u.actDay === today).length,
    visToday: vToday ? vToday.vis : null,
    visRetToday: vToday ? vToday.visOld : null,
    visRetRateToday: vToday ? vToday.visRet : null,
    actTodayWeb: aToday ? aToday.actWeb : 0,
    actTodayMini: aToday ? aToday.actMini : 0,
    actTodayOld: aToday ? aToday.actOld : 0,
    retToday: aToday ? aToday.ret : null,
    ret7, ledgerFrom,
    miniAll, invitedAll, tempAll, bindWx, bindGh,
    weekday, tags, recent, daily,
  };
}

app.get('/api/admin/reg-stats', requireAdmin, (req, res) => {
  try {
    res.json(regStatsForAdmin(req.query.days));
  } catch (e) {
    res.status(500).json({ error: '统计失败：' + e.message });
  }
});

// ---------- 推荐效果看板（作者用灯火买的自荐位） ----------
// 和「广告位」的分工：那边是全部广告（含站长人工挂的招商位）；这里只看 ad-redemptions.json
// 里的兑换单，回答一个问题——大家花灯火买的推荐，到底被看到多少、被点多少、值不值。
//
// 口径（后台页面上也写了一份，改这里记得同步文案）：
//  · 一张单子的活跃期和所选窗口有交集就纳入：在投的老单也算，否则看不到正在烧的效果
//  · 曝光 / 点击按 ad-stats 的每日明细在窗口内累加；UV 是窗口内去重人数，不是每天相加
//  · 「已消耗」按下单时锁住的单价折算（和退款同一口径），不按现价重算
//  · 点击明细 2026-11-04 起才有；更早的点击只留了累计总数，窗口内会算成 0，别当成没效果
const REDEEM_STATUS_TEXT = { active: '在投', queued: '排队中', used_up: '已投完', expired: '已到期', cancelled: '已撤下' };
const REDEEM_OVERVIEW_DAYS = [7, 30, 90, 0];   // 0 = 全部（ad-stats 只留 90 天，全部也看不回更早的明细）

// 单支广告在某个时间窗内的展示 / 点击：UV 是窗口内去重，不是把每天的人数相加。
// 注意：真正扣了多少次是订单级的（views - 剩余预算），不按窗口拆——后台那一列「计费曝光」
// 直接取 used，才能和「已消耗 = used × 单价」严格对上；窗口里的 PV 只是展示人次。
function adStatsWindow(adId, fromDay) {
  let pv = 0, clk = 0, closePv = 0;
  let bill = 0, clickBill = 0;   // 按天去重的有效次数：同一访客跨天可各算一次，跟真实扣费同一把尺子
  const uv = new Set(), clkUv = new Set(), closeUv = new Set();
  Object.keys(adStats).forEach(d => {
    if (fromDay && d < fromDay) return;
    const st = adStats[d] && adStats[d][adId];
    if (!st) return;
    pv += st.pv || 0;
    bill += Object.keys(st.uv || {}).length;
    Object.keys(st.uv || {}).forEach(k => uv.add(k));
    if (st.clk) {
      clk += st.clk.pv || 0;
      clickBill += Object.keys(st.clk.uv || {}).length;
      Object.keys(st.clk.uv || {}).forEach(k => clkUv.add(k));
    }
    if (st.close) {   // 关闭明细 2026-11-04 起才有，更早的只存在访客浏览器里，无从补记
      closePv += st.close.pv || 0;
      Object.keys(st.close.uv || {}).forEach(k => closeUv.add(k));
    }
  });
  return { pv, uv: uv.size, clk, clkUv: clkUv.size, closePv, closeUv: closeUv.size, bill, clickBill };
}

// 按「实际展示位置」在某时间窗内的曝光（2026-12-09）：从 ad-slot-exposure.json 聚合，UV 跨天去重。
// 只服务报表里 stars-promo 那一行——那里的卡靠随机位落点，按订单归集会显示 0。
function slotExposureWindow(slot, fromDay, today) {
  const NOW7 = Date.now() - 7 * 86400000;
  let pv = 0, todayPv = 0, d7pv = 0;
  const uv = new Set(), todayUv = new Set();
  Object.keys(adSlotExposure).forEach(d => {
    if (fromDay && d < fromDay) return;
    const st = adSlotExposure[d] && adSlotExposure[d][slot];
    if (!st) return;
    pv += st.pv || 0;
    Object.keys(st.uv || {}).forEach(k => uv.add(k));
    if ((Date.parse(d + 'T12:00:00') || 0) >= NOW7) d7pv += st.pv || 0;
    if (d === today) { todayPv = st.pv || 0; Object.keys(st.uv || {}).forEach(k => todayUv.add(k)); }
  });
  return { pv, uv: uv.size, todayPv, todayUv: todayUv.size, d7pv };
}

// 包段位（页脚徽章 / 站头横幅）的选位卡展示日均流量。
// 2026-12-21 站长：站头横幅空置的天数不能算进日均；但「昨日之星」这类实际挂载过的功能横幅
// 也占用了广告位，必须按它的真实挂载期计入。历史账只有累计值，按 key 日期到最后一次打点
// 推算每条横幅的挂载跨度，多条横幅同日在场只算一天；仍激活的横幅延伸到今天。
// 页脚徽章仍按近 7 天真实徽章曝光 / 3 枚。返回 avg:true 让前端标签写「日均」。
function slotD7DailyAvg(cfgKey) {
  if (cfgKey === 'footer-badge') {
    const NOW7 = Date.now() - 7 * 86400000;
    let pv = 0, clk = 0, days = 0;
    Object.keys(footerBadgeStats).forEach(d => {
      if ((Date.parse(d + 'T12:00:00') || 0) < NOW7) return;
      const dayMap = footerBadgeStats[d];
      if (!dayMap) return;
      days++;
      Object.keys(dayMap).forEach(b => {
        const rec = dayMap[b] || {};
        pv += (rec.imp && rec.imp.pv) || 0;
        clk += (rec.clk && rec.clk.pv) || 0;
      });
    });
    if (!days) return null;
    // 2026-12-14 站长：页脚徽章位是 3 枚徽章（新趣集 / Product Hunt / CakeGrowth）并排展示一个位，
    // 买位者的徽章只占其中 1 枚 → 单枚真实曝光 ≈ 三位合计 ÷ 3，不能把 3 枚的总和当成一个位的流量。
    const badgeCount = Object.keys(FOOTER_BADGES).length || 1;
    return { d7pv: Math.round(pv / days / badgeCount), d7clk: Math.round(clk / days / badgeCount), avg: true };
  }
  if (cfgKey === 'top-banner') {
    const activeKeys = new Set(topBanners.filter(b => b && b.active !== false).map(b => b.key));
    const activeDays = new Set();
    const now = Date.now();
    let views = 0, clicks = 0;
    Object.keys(topBannerStats).forEach(key => {
      const st = topBannerStats[key] || {};
      views += st.views || 0;
      clicks += st.clicks || 0;
      const banner = topBanners.find(b => b && b.key === key);
      const m = /(20\d{6})/.exec(key);
      const keyDay = m ? Date.parse(m[1].slice(0, 4) + '-' + m[1].slice(4, 6) + '-' + m[1].slice(6, 8) + 'T00:00:00') : 0;
      const start = keyDay || Date.parse((banner && banner.createdAt) || st.updatedAt || '') || 0;
      const end = activeKeys.has(key) ? now : (Date.parse(st.updatedAt || '') || start);
      if (!start || !end || end < start) return;
      const cursor = new Date(start);
      cursor.setHours(0, 0, 0, 0);
      while (cursor.getTime() <= end) {
        activeDays.add(dateKey(cursor));
        cursor.setDate(cursor.getDate() + 1);
      }
    });
    const days = activeDays.size;
    return { d7pv: days ? Math.round(views / days) : 0, d7clk: days ? Math.round(clicks / days) : 0, avg: true };
  }
  return null;
}

// 推广位近 7 天曝光 / 点击（2026-12-14 站长）：给前台投放页「选位置」卡片用。
// 口径必须和后台「各推广位数据」表格逐位一致——近 7 天按「今天往前推 7×24h」，
// 曝光取 ad-stats 的 pv、点击取 clk.pv（点击计费同口径）；今日快照不落账。
// stars-promo 的曝光按「实际展示位置」账算（卡靠随机位落点、没有真实订单），跟后台那一行同口径；
// 它的点击后台仍走订单口径，这里也保持一致，不在 bySlot 上覆盖 d7clk。
// 两个包段位（页脚徽章 / 站头横幅）走 slotD7DailyAvg：专属账的真实日均，见上。
function slotD7Stats(cfgKey, adIds, today) {
  const daily = slotD7DailyAvg(cfgKey);
  if (daily) return daily;
  const NOW7 = Date.now() - 7 * 86400000;
  let d7pv = 0, d7clk = 0;
  if (adIds && adIds.size) {
    Object.keys(adStats).forEach(d => {
      const bucket = adStats[d];
      if (!bucket || (Date.parse(d + 'T12:00:00') || 0) < NOW7) return;
      adIds.forEach(id => {
        const st = bucket[id];
        if (!st) return;
        d7pv += st.pv || 0;
        d7clk += (st.clk && st.clk.pv) || 0;
      });
    });
  }
  if (cfgKey === 'stars-promo') {
    const bySlot = slotExposureWindow('stars-promo', '', today || dateKey());
    d7pv = bySlot.d7pv;
  }
  return { d7pv, d7clk };
}

// 投放者画像（2026-11-16）：一个账号在本站投过多少单、各是什么包。
//   曝光包 = 有 views 的单；纯点击包 = 没有 views、只有 clicks；代投 = comp（不计费，单列一档）
// 口径是全历史（含已结束 / 已撤），跟列表右上角的时间窗无关——用来回答「这位是常客还是头一次」。
function promoBuyerSeed() {
  return { orders: 0, viewOrders: 0, viewUnits: 0, clickOrders: 0, clickUnits: 0, compOrders: 0, liveOrders: 0, lastAt: 0 };
}
function promoBuyerAdd(x, r) {
  x.orders += 1;
  x.lastAt = Math.max(x.lastAt, Number(r.createdAt) || 0);
  if (r.status === 'active' || r.status === 'queued') x.liveOrders += 1;
  if (r.comp === true) { x.compOrders += 1; return; }
  const views = Number(r.views) || 0, clicks = Number(r.clicks) || 0;
  if (!views && clicks) { x.clickOrders += 1; x.clickUnits += clicks; }
  else { x.viewOrders += 1; x.viewUnits += views; }
}
function promoBuyerStatsOf(userId) {
  const x = promoBuyerSeed();
  if (!userId) return x;
  redemptions.forEach(r => { if (r && r.userId === userId) promoBuyerAdd(x, r); });
  return x;
}
// 列表一次算好：几百单也只遍历一遍，别每行都 filter 一次（O(n²)）
function promoBuyerMap() {
  const m = new Map();
  redemptions.forEach(r => {
    if (!r || !r.userId) return;
    let x = m.get(r.userId);
    if (!x) { x = promoBuyerSeed(); m.set(r.userId, x); }
    promoBuyerAdd(x, r);
  });
  return m;
}
function redeemOverview(daysRaw) {
  const days = REDEEM_OVERVIEW_DAYS.includes(Number(daysRaw)) ? Number(daysRaw) : 30;
  const fromMs = days > 0 ? Date.now() - days * 86400e3 : 0;
  const fromDay = fromMs ? dateKey(new Date(fromMs)) : '';
  const today = dateKey();

  const buyerMap = promoBuyerMap();   // 投放者画像：全历史口径，见 promoBuyerStatsOf
  const rows = redemptions.filter(r => {
    if (!r) return false;
    if (!fromMs) return true;
    if ((Number(r.createdAt) || 0) >= fromMs) return true;
    if (r.status === 'active' || r.status === 'queued') return true;      // 老单还在投，效果要算进来
    return (Number(r.endedAt) || 0) >= fromMs;
  }).map(r => {
    const ad = ads.find(a => a.id === r.adId);
    const st = ad ? adStatsWindow(ad.id, fromDay) : { pv: 0, uv: 0, clk: 0, clkUv: 0, closePv: 0, closeUv: 0, bill: 0, clickBill: 0 };
    const w = works.find(x => x.id === r.workId) || {};
    const u = users.find(x => x.id === r.userId) || {};
    const cfg = redeemCfg(r.slot);
    const adSlot = AD_SLOTS.find(s => s.key === r.slot) || {};
    // 单价一律取订单锁住的那份：中途调价不能把老单的账算歪
    const showViews = r.showViews || cfg.showViews || 1;
    const showPts = (typeof r.showPoints === 'number' ? r.showPoints : cfg.showPoints) + (Number(r.geoSurcharge) || 0);
    const clickPts = typeof r.clickPoints === 'number' ? r.clickPoints : cfg.clickPoints;
    const viewsBought = r.views || 0;
    const clicksBought = r.clicks || 0;
    // 2026-12-08 站长：报表只看「曝光的次数和点击数」，谁投的不重要。
    // 代投单没有灯火额度（price=0/views=0/budget=0），原来这两列恒为 0，
    // 现在按同一把尺子（ad-stats 每日访客去重）只读折算，历史全量自动覆盖；
    // 不写回任何账本，下面的 spent 因 price=0 仍为 0，不动余额/退款/榜单门槛。
    const used = r.comp === true
      ? (st.bill || 0)
      : (r.status === 'active' && ad
        ? Math.max(0, viewsBought - (ad.budget || 0))
        : Math.max(0, r.used || 0));
    const clickUsed = r.comp === true
      ? (st.clickBill || 0)
      : (r.status === 'active' && ad
        ? Math.max(0, clicksBought - (ad.clickLeft || 0))
        : Math.max(0, r.clickUsed || 0));
    // 已消耗 = 用掉的展示额度 × 锁价 + 用掉的点击额度 × 锁价；不会超过实付
    const rawView = used / showViews * showPts, rawClick = clickUsed * clickPts, rawSum = rawView + rawClick;
    const spent = Math.min(r.price || 0, Math.round(rawSum));
    // 11-29 后台拆列用：按各自锁价把已消耗分摊到曝光包 / 点击包，两者相加恒等于 spent。
    // 同一位置不同时间锁价不同（11-11 前首页格 5 盏、小程序首页 8 盏、小程序详情 3 盏），
    // 老口径「总消耗 ÷ 计费曝光」会把老单锁价和点击包的钱一起摊进曝光，不能当现价看：
    // 比如小程序首页第一格现价 4 盏却显示 5.84，主要是老单 8 盏档拉高的。
    const spentView = rawSum ? Math.round(spent * rawView / rawSum) : 0;
    const spentClick = spent - spentView;
    return {
      id: r.id, adId: r.adId || '',
      userId: r.userId || '', userName: u ? (u.nickname || u.username || '未命名') : '（账号已注销）',
      workId: r.workId || '', workTitle: w.title || '（作品已下线）',
      thumb: w.thumb || w.image || '',
      slot: r.slot, slotName: cfg.name || r.slot,
      platform: adSlot.platform === 'mini' ? 'mini' : 'web',
      status: r.status, statusText: REDEEM_STATUS_TEXT[r.status] || r.status || '—',
      createdAt: Number(r.createdAt) || 0, startsAt: Number(r.startsAt) || 0, endsAt: Number(r.endsAt) || 0,
      days: redemptionDaysOf(r), extLink: r.extLink === true, link: r.link || '',
      comp: r.comp === true,   // 站长代投单：后台列表挂「站长代投」标，不显示额度进度与消耗
      geo: r.geo && r.geo.label ? { label: String(r.geo.label).slice(0, 80), keys: Array.isArray(r.geo.keys) ? r.geo.keys : [] } : null,
      // 代投单的展示优先级：老单没有这个字段，空串＝跟随右上角的全局投放权重
      prio: r.comp === true && COMP_PRIO_MODES.includes(String(r.prio || '')) ? String(r.prio) : '',
      prioLabel: r.comp === true ? (COMP_PRIO_LABEL[String(r.prio || '')] || '跟随全局') : '',
      // 投放单权重档：up 升权 / '' 正常 / down 降权（后台列表就地下拉改，走 /boost 接口）
      boost: PROMO_BOOSTS.includes(String(r.boost || '')) ? String(r.boost) : '',
      viewsBought, clicksBought, used, left: Math.max(0, viewsBought - used),
      clickUsed, clickLeft: Math.max(0, clicksBought - clickUsed),
      // 记曝光 / 记点击（2026-11-19）：纯记账、不动灯火，这里把锁价一起下发只为后台显示「每次值多少盏」
      showViews, showPoints: showPts, clickPoints: clickPts, paid: r.paid === true, topups: Array.isArray(r.topups) ? r.topups : [],
      pv: st.pv, uv: st.uv, clicks: st.clk, clickUv: st.clkUv,
      // 被关掉的情况（2026-11-04 起记录）：关掉后这条广告 90 天内不再给这个人看
      closePv: st.closePv || 0, closeUv: st.closeUv || 0,
      // 点击率分母沿用「展示人次」，与前台「投放效果榜」同一口径（2026-11-14 统一），
      // 别再按计费曝光算一遍——两边数字必须一样，对账看的是 bill × 单价 = spent
      ctr: st.pv ? Math.round(st.clk / st.pv * 1000) / 10 : 0,
      clicksAll: ad ? (ad.clicks || 0) : 0,       // 累计点击（含 11-04 前没有明细的部分）
      pvAll: ad ? adStatsOf(ad.id).pv : 0,
      price: r.price || 0, spent, refunded: r.refunded || 0,
      spentView, spentClick,   // 已消耗按包拆开：曝光包花费 / 点击包花费，相加 = spent
      // 这位投放者在本站的全部投放：几单、什么包、多少次（含当前这一单）
      buyer: buyerMap.get(r.userId) || null,
      // 还挂在页面上、没被消耗掉也没退的那部分：在投单才有意义
      pending: Math.max(0, (r.price || 0) - spent - (r.refunded || 0))
    };
  });

  const sum = k => rows.reduce((n, r) => n + (Number(r[k]) || 0), 0);
  // 2026-12-09：stars-promo 的曝光统一按位置账算——先把 rows 里该位的订单曝光剔除，
  // 再加位置账。这样现在 0 真实订单时能补上随机位落点的曝光；将来真有该位订单也不会双算。
  // 与「各推广位数据」合计行（前端按位相加）保持同一口径。
  const starsSlotExp = slotExposureWindow('stars-promo', fromDay, today);
  const starsOrderPv = rows.filter(r => r.slot === 'stars-promo').reduce((n, r) => n + (Number(r.pv) || 0), 0);
  const starsOrderUv = rows.filter(r => r.slot === 'stars-promo').reduce((n, r) => n + (Number(r.uv) || 0), 0);
  const totals = {
    orders: rows.length,
    active: rows.filter(r => r.status === 'active').length,
    queued: rows.filter(r => r.status === 'queued').length,
    ended: rows.filter(r => r.status !== 'active' && r.status !== 'queued').length,
    authors: new Set(rows.map(r => r.userId).filter(Boolean)).size,
    works: new Set(rows.map(r => r.workId).filter(Boolean)).size,
    extOrders: rows.filter(r => r.extLink).length,
    viewsBought: sum('viewsBought'), used: sum('used'), left: sum('left'),
    clicksBought: sum('clicksBought'), clickUsed: sum('clickUsed'),
    pv: sum('pv') - starsOrderPv + starsSlotExp.pv,
    uv: sum('uv') - starsOrderUv + starsSlotExp.uv,
    clicks: sum('clicks'), clickUv: sum('clickUv'),
    closePv: sum('closePv'), closeUv: sum('closeUv'),
    price: sum('price'), spent: sum('spent'), refunded: sum('refunded'), pending: sum('pending'),
    spentView: sum('spentView'), spentClick: sum('spentClick')
  };
  totals.ctr = totals.pv ? Math.round(totals.clicks / totals.pv * 1000) / 10 : 0;
  // costPerView 是老口径（总消耗 ÷ 计费曝光），会把点击包的钱摊进曝光，只留作兼容；
  // 跨包比较用下面两个：每计费曝光 / 每计费点击都只算对应包的实付。
  totals.costPerView = totals.used ? Math.round(totals.spent / totals.used * 100) / 100 : 0;
  totals.costPerViewPack = totals.used ? Math.round(totals.spentView / totals.used * 100) / 100 : 0;
  totals.costPerClickPack = totals.clickUsed ? Math.round(totals.spentClick / totals.clickUsed * 100) / 100 : 0;
  totals.costPerClick = totals.clicks ? Math.round(totals.spent / totals.clicks * 100) / 100 : 0;

  // 按位置：每个在售位都列出来（含这轮新加、还没人投的位），后台才能一眼看全
  // 「这个推广位到底有没有人看」。空位保留 0 值，前端下拉另过滤掉，不影响原有筛选。
  // 口径跟上面的 rows 走同一时间窗；今日 / 近 7 天是另外算的快照，不落到任何账本。
  const NOW7 = Date.now() - 7 * 86400000;
  const slots = REDEEM_SLOTS.filter(c => !c.legacy).map(cfg => {
    const list = rows.filter(r => r.slot === cfg.key);
    const s2 = k => list.reduce((n, r) => n + (Number(r[k]) || 0), 0);
    const pv = s2('pv'), clicks = s2('clicks'), used = s2('used'), spent = s2('spent');
    const viewSpent = s2('spentView'), clickSpent = s2('spentClick'), clickUsed = s2('clickUsed');
    // 今日 / 近 7 天只扫这位名下的广告，别把别的位流量算进来；UV 跨天按访客去重。
    const adIds = new Set(list.map(r => r.adId).filter(Boolean));
    let todayPv = 0, d7pv = 0, d7clk = 0;
    const todayUv = new Set();
    Object.keys(adStats).forEach(d => {
      const bucket = adStats[d];
      if (!bucket) return;
      const in7 = (Date.parse(d + 'T12:00:00') || 0) >= NOW7;
      const isToday = d === today;
      if (!in7 && !isToday) return;
      adIds.forEach(id => {
        const st = bucket[id];
        if (!st) return;
        if (in7) { d7pv += st.pv || 0; d7clk += (st.clk && st.clk.pv) || 0; }
        if (isToday) {
          todayPv += st.pv || 0;
          Object.keys(st.uv || {}).forEach(k => todayUv.add(k));
        }
      });
    });
    // 2026-12-09 站长：stars-promo 的曝光按「实际展示位置」算（卡靠随机位落点，0 真实订单），
    // 用位置账的 PV/UV/今日/近7天覆盖原本按订单归集恒为 0 的几列；点击/计费/消耗仍按订单口径（都是 0）。
    const bySlot = cfg.key === 'stars-promo' ? slotExposureWindow('stars-promo', fromDay, today) : null;
    const showPv = bySlot ? bySlot.pv : pv;
    const showUv = bySlot ? bySlot.uv : s2('uv');
    return {
      key: cfg.key, name: cfg.name || cfg.key,
      platform: (AD_SLOTS.find(s => s.key === cfg.key) || {}).platform === 'mini' ? 'mini' : 'web',
      offSale: cfg.offSale === true,      // 暂时停售的位仍要能看到历史数据，只是不下单
      showPoints: cfg.showPoints, clickPoints: cfg.clickPoints,
      orders: list.length,
      active: list.filter(r => r.status === 'active').length,
      queued: list.filter(r => r.status === 'queued').length,
      ended: list.filter(r => r.status !== 'active' && r.status !== 'queued').length,
      authors: new Set(list.map(r => r.userId).filter(Boolean)).size,
      viewsBought: s2('viewsBought'), used,
      clicksBought: s2('clicksBought'), clickUsed: s2('clickUsed'),
      pv: showPv, uv: showUv, clicks, clickUv: s2('clickUv'),
      closePv: s2('closePv'), closeUv: s2('closeUv'),
      todayPv: bySlot ? bySlot.todayPv : todayPv, todayUv: bySlot ? bySlot.todayUv : todayUv.size,
      d7pv: bySlot ? bySlot.d7pv : d7pv, d7clk,
      ctr: showPv ? Math.round(clicks / showPv * 1000) / 10 : 0,
      price: s2('price'), spent, refunded: s2('refunded'), pending: s2('pending'),
      spentView: viewSpent, spentClick: clickSpent,
      costPerView: used ? Math.round(spent / used * 100) / 100 : 0,
      costPerClick: clicks ? Math.round(spent / clicks * 100) / 100 : 0,
      // 11-29 拆列：只算各自包的实付 ÷ 各自的计费次数；没有该包的位返回 0，前端显示「—」
      costPerViewPack: used ? Math.round(viewSpent / used * 100) / 100 : 0,
      costPerClickPack: clickUsed ? Math.round(clickSpent / clickUsed * 100) / 100 : 0
    };
  }).sort((a, b) => b.spent - a.spent || b.pv - a.pv);

  // 按投放人：谁在为推荐花钱、效果如何
  const byAuthor = {};
  rows.forEach(r => {
    const k = r.userId || '?';
    const a = byAuthor[k] || (byAuthor[k] = {
      userId: k, name: r.userName, orders: 0, works: new Set(),
      pv: 0, uv: 0, clicks: 0, spent: 0, refunded: 0, used: 0
    });
    a.orders += 1; a.works.add(r.workId);
    a.pv += r.pv; a.uv += r.uv; a.clicks += r.clicks;
    a.spent += r.spent; a.refunded += r.refunded; a.used += r.used;
  });
  const authors = Object.values(byAuthor).map(a => ({
    ...a, works: a.works.size,
    ctr: a.pv ? Math.round(a.clicks / a.pv * 1000) / 10 : 0
  })).sort((x, y) => y.spent - x.spent || y.orders - x.orders);

  // 每日趋势（只数这些单子的广告）：图表最多看 30 天，太长就挤成一团看不清
  const adIds = new Set(rows.map(r => r.adId).filter(Boolean));
  const dayMap = {};
  Object.keys(adStats).forEach(d => {
    if (fromDay && d < fromDay) return;
    const bucket = adStats[d] || {};
    let pv = 0, clk = 0;
    adIds.forEach(id => {
      const st = bucket[id];
      if (!st) return;
      pv += st.pv || 0;
      clk += (st.clk && st.clk.pv) || 0;
    });
    if (pv || clk) dayMap[d] = { d, pv, clk };
  });
  const daily = [];
  const firstDay = fromDay || (Object.keys(dayMap).sort()[0] || today);
  const cur = new Date(firstDay + 'T00:00:00');
  const end = new Date(today + 'T00:00:00');
  while (cur <= end && daily.length < 400) {
    const d = dateKey(cur);
    daily.push(dayMap[d] || { d, pv: 0, clk: 0 });
    cur.setDate(cur.getDate() + 1);
  }

  return {
    days, from: daily.length ? daily[0].d : today, to: today,
    generatedAt: new Date().toISOString(),
    // 投放权重：优先用户 / 平级 / 优先站长（后台「投放单」页顶部可切，默认优先用户）
    priority: promoPriorityMode(),
    priorityLabel: PROMO_PRIORITY_LABEL[promoPriorityMode()],
    // 2026-12-03：代投弹窗只列还能下单的位。此前 map 全量 REDEEM_SLOTS，把 rank /
    // mini-line-combined / rank-top / discover-line 这些停售 legacy 位也画成可勾选，
    // 但服务端 comp 接口用 REDEEM_SALE_KEYS 校验并拦 offSale，勾了只会报「请选择推荐位」。
    // 跟 redeemSlotView 同一把尺子（!legacy && !offSale），别让 UI 和接口各说一套。
    slotsCfg: REDEEM_SLOTS.filter(c => !c.legacy && !c.offSale).map(c => ({ key: c.key, name: c.name || c.key })),
    // 2026-12-29 站长代投定点投放：代投弹窗直接拿实时地区名单（含近 30 天访问次数）
    geo: geoAudiencePayload(),
    totals, slots, authors, daily,
    orders: rows.sort((a, b) => b.createdAt - a.createdAt)
  };
}

app.get('/api/admin/redeem-overview', requireAdmin, (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(redeemOverview(req.query.days));
  } catch (e) {
    res.status(500).json({ error: '统计失败：' + e.message });
  }
});

// 投放权重切换：同一个推荐位有多条在投时谁先上，见 promoPriorityMode 的口径。
// 切换即时生效（/api/ads 每次现算，不缓存），不动已有订单、不退款、不改扣费规则。
app.post('/api/admin/promo-priority', requireAdmin, (req, res) => {
  const mode = String((req.body && req.body.mode) || '');
  if (!PROMO_PRIORITY_MODES.includes(mode)) {
    return res.status(400).json({ error: '只支持 user（优先用户）/ tie（平级）/ owner（优先站长）' });
  }
  promoPriorityCfg.mode = mode;
  promoPriorityCfg.updatedAt = Date.now();
  promoPriorityCfg.updatedBy = (currentUser(req) || {}).username || 'admin';
  savePromoPriority();
  res.json({ ok: true, priority: mode, priorityLabel: PROMO_PRIORITY_LABEL[mode] });
});

// GitHub star 同步：管理员排障用，按同一套结算规则跑全站（没有定时任务，手动触发才有）
app.post('/api/admin/starsync', requireAdmin, async (req, res) => {
  if (STAR_REWARD_RATE <= 0) return res.status(400).json({ error: 'STAR_REWARD_RATE 为 0，star 奖励已关闭' });
  try {
    const out = await syncStarsForUser(null, { admin: true });
    const repos = Object.entries(starSync.repos).map(([key, r]) => ({
      repo: key, count: r.count, at: r.at, day: r.day || '', dayAwarded: r.dayAwarded || 0, awardedStars: r.awardedStars || 0
    }));
    res.json({ ...out, lastAt: starSync.lastAt, rate: STAR_REWARD_RATE, dayCap: STAR_REWARD_DAY_CAP, repos });
  } catch (e) {
    return res.status(500).json({ error: '同步失败：' + e.message });
  }
});

// 相似作品软提示（2026-12-14）：后台代录时提醒「站内可能已有相似作品」，绝不拦截提交。
// 只认强信号——产品主页/链接/仓库归一化相等，或标题归一化完全相同；标题互相包含只在异作者时提示，
// 避免同人系列作品（「XX 清单」和「XX 清单 Pro」）被误伤。
// 返佣参数（ps_ref / cps_key 等）只在这里剥掉用于比对，存储仍按站长给的链接原样保留（参数就是收入）。
function dupNormUrl(raw) {
  let s = String(raw || '').trim();
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  try {
    const u = new URL(s);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    const path = u.pathname.replace(/\/+$/, '').toLowerCase();
    return host + (path && path !== '/' ? path : '');
  } catch { return ''; }
}
function dupNormRepo(raw) {
  let s = String(raw || '').trim().toLowerCase();
  if (!s) return '';
  return s.replace(/^https?:\/\//, '').replace(/^git@/, '').replace(/:/g, '/').replace(/\.git$/, '').replace(/\/+$/, '');
}
app.get('/api/admin/similar-works', requireAdmin, (req, res) => {
  const title = String(req.query.title || '').slice(0, 120);
  const site = String(req.query.site || '').slice(0, 500);
  const link = String(req.query.link || '').slice(0, 500);
  const repo = String(req.query.repo || '').slice(0, 500);
  const except = String(req.query.except || '').slice(0, 60);
  const author = normIdeaTitle(String(req.query.author || '').slice(0, 60));
  const nt = normIdeaTitle(title);
  const us = dupNormUrl(site), ul = dupNormUrl(link), ur = dupNormRepo(repo);
  if (!nt && !us && !ul && !ur) return res.json({ ok: true, items: [] });
  const items = [];
  for (const w of works) {
    if (except && w.id === except) continue;
    if (isOffline(w)) continue;   // 已下架 / 隐藏件不拿来骚扰站长
    let reason = '', score = 0;
    const ws = dupNormUrl(w.site), wl = dupNormUrl(w.link), wr = dupNormRepo(w.repo);
    if (us && ws && us === ws) { reason = '产品主页相同'; score = 3; }
    else if (ul && wl && ul === wl) { reason = '作品链接相同'; score = 3; }
    else if (ur && wr && ur === wr) { reason = '源码仓库相同'; score = 3; }
    else {
      const wt = normIdeaTitle(w.title || '');
      if (nt && wt) {
        if (nt === wt) { reason = '标题完全相同'; score = 2; }
        else if (nt.length >= 6 && wt.length >= 6 && (nt.includes(wt) || wt.includes(nt))
                 && !(author && author === normIdeaTitle(w.author || ''))) {
          reason = '标题相近'; score = 1;   // 同作者的系列作品不算重复
        }
      }
    }
    if (score) items.push({ id: w.id, title: w.title || '', author: String(w.author || ''), reason, score });
  }
  items.sort((a, b) => b.score - a.score);
  res.json({ ok: true, items: items.slice(0, 5) });
});

app.get('/api/admin/works', requireAdmin, (req, res) => {
  const status = req.query.status;
  let list = works.slice();
  // 后台作品表的「任务完成」列：限时任务审核通过的去重人数（一人一件只算一次）
  const ltDoneByWork = limitedTaskDoneByWork();
  if (status === 'offline') {
    // 「已下架」不是单一 status：管理员下架走 rejected，作者自主下架走 hidden，两条都收进来
    list = list.filter(isOffline);
  } else if (status === 'published') {
    // 2026-12-09 站长要求：作品后台默认看「已发布」——正常上线、且没有挂着未到点的定时发布（定时件归「发布设置」）
    list = list.filter(w => (w.status || 'approved') === 'approved' && !isScheduledPending(w));
  } else if (status === 'scheduled') {
    // 「发布设置」= 设了定时发布、到点前不公开的作品；状态可能是 approved 或待审核，只按 publishAt 判断
    list = list.filter(isScheduledPending);
  } else if (status && status !== '全部') list = list.filter(w => (w.status || 'approved') === status);
  // 只看「注册有佣金」的作品（站长代投弹窗的筛选项，2026-11-22）：CPA 和 CPA+CPS 都算，
  // 纯 CPS（成交才抽成）不算。放在 anonTotal 之前，让计数和筛选后的列表同一口径。
  if (req.query.commission === '1' || req.query.commission === 'true') {
    list = list.filter(w => w.commissionType === 'CPA' || w.commissionType === 'mixed');
  }
  // 只看匿名（后台作品列表的「只看匿名」勾选项，2026-11-15）：
  // 两种匿名都算——匿名投稿（w.anon：提交时没账号，作品无归属）＋ 匿名发布（w.anonymous：有归属但前台只显示「匿名」）。
  // 先数再筛：anonTotal 是「这个 status 下一共有多少匿名作品」，前端拿它显示「只看匿名 23」；
  // 滤完再算 totalAll，这样搜索时的「匹配 N 件 · 全部 M 件」两个数都是匿名口径，不会自相矛盾。
  const anonTotal = list.filter(isAnonWork).length;
  if (req.query.anon === '1' || req.query.anon === 'true') list = list.filter(isAnonWork);
  list.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  // 降权位次用「整个 status 列表」算，别被下面的搜索影响（否则搜一下名次就变了）
  const shifts = blockShiftMap(list.filter(w => !w.pinned).map(w => w.id));
  // 后台作品表表头排序（2026-11-23）：跟用户管理一样点表头切升降序。
  // 默认不传 sort 就是上面的发布时间倒序，老调用不变；只认白名单键，避免按任意字段排。
  // 注意：降权位次（shifts）在上面先按发布时间算好，换排序不改降权结果，只是换个看数据的角度。
  const wSort = String(req.query.sort || '');
  const wSortNumKeys = ['likes', 'views', 'pv', 'uv', 'favs', 'tips', 'reports'];
  // favs 在原始作品上；上面判定用 w[field]，这里不用特判即可
  const wSortMatch = wSort.match(/^(\w+)(Asc|Desc)$/);
  const wSortTimeKeys = { new: 'createdAt', old: 'createdAt', updatedNew: 'updatedAt', updatedOld: 'updatedAt' };
  if (wSort === 'old') {
    list.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
  } else if (wSort === 'updatedNew' || wSort === 'updatedOld') {
    const key = wSortTimeKeys[wSort];
    const sign = wSort === 'updatedOld' ? 1 : -1;
    list.sort((a, b) => sign * (new Date(a[key] || a.createdAt) - new Date(b[key] || b.createdAt))
      || new Date(b.createdAt) - new Date(a.createdAt));
  } else if (wSort === 'titleAsc' || wSort === 'titleDesc' || wSort === 'authorAsc' || wSort === 'authorDesc') {
    const field = wSort.startsWith('title') ? 'title' : 'author';
    const sign = wSort.endsWith('Asc') ? 1 : -1;
    list.sort((a, b) => sign * String(a[field] || '').localeCompare(String(b[field] || ''), 'zh-CN')
      || new Date(b.createdAt) - new Date(a.createdAt));
  } else if (wSortMatch && wSortNumKeys.includes(wSortMatch[1])) {
    const field = wSortMatch[1];
    const asc = wSortMatch[2] === 'Asc';
    const val = w => {
      if (field === 'pv' || field === 'uv') return workVisitStats(w.id)[field];
      if (field === 'tips') return tipAggOf(w.id).total;
      return Number(w[field]) || 0;
    };
    list.sort((a, b) => {
      const av = val(a), bv = val(b);
      return (asc ? av - bv : bv - av) || new Date(b.createdAt) - new Date(a.createdAt);
    });
  }
  // 关键词筛选（后台作品列表的搜索框）：标题 / 一句话介绍 / 作者账号与昵称 / 分类 / 形态 / 正文 / 链接 / 作品 ID。
  // 空格分隔多个词按「都要命中」算（AND），方便「记账 张三」这种组合；最多取 5 个词，避免长串拖慢。
  const q = String(req.query.q || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  // 后台筛选卡片的多字段筛选（2026-11-23）：每个字段独立、精确命中，跟上面的全文 q 可叠加。
  // 全部可选、不传就是老行为；放在 shifts 之后算，降权位次仍按整个 status 列表，不受筛选影响。
  // totalAll 在这些筛选之后取，前端「匹配 N 件 · 全部 M 件」的 M 才是同一口径。
  const fName = normSearchText(req.query.name || '').trim();
  const fId = String(req.query.id || '').trim().toLowerCase();
  const fAuthor = normSearchText(req.query.author || '').trim();
  const fType = String(req.query.type || '').trim();
  const fCategory = String(req.query.category || '').trim();
  const fState = String(req.query.state || '').trim();
  const fComm = String(req.query.commType || '').trim();
  const fOwner = String(req.query.owner || '').trim();   // real=实名 / anon=匿名（跟上面的 anon=1 兼容）
  if (fName || fId || fAuthor || fType || fCategory || fState || fComm || fOwner) {
    list = list.filter(w => {
      if (fName && !normSearchText([w.titleName || w.title, w.titleTag, w.introText].filter(Boolean).join(' ')).includes(fName)) return false;
      if (fId && !String(w.id || '').toLowerCase().includes(fId)) return false;
      if (fAuthor && !normSearchText([w.author, displayNameOf(w.author)].filter(Boolean).join(' ')).includes(fAuthor)) return false;
      if (fType && !(Array.isArray(w.types) ? w.types : [w.type]).some(t => String(t || '') === fType)) return false;
      if (fCategory && String(w.category || '') !== fCategory) return false;
      if (fState) {
        if (fState === 'offline') { if (!isOffline(w)) return false; }
        else if ((w.status || 'approved') !== fState) return false;
      }
      if (fComm) {
        const ct = w.commissionType || 'none';
        if (fComm === 'none' ? ct !== 'none' : ct !== fComm) return false;
      }
      if (fOwner === 'anon' && !isAnonWork(w)) return false;
      if (fOwner === 'real' && isAnonWork(w)) return false;
      return true;
    });
  }
  const totalAll = list.length;   // 只按 status（＋筛选卡片的各字段）筛完的总数，前端用来显示「匹配 3 件 · 全部 88 件」
  if (q) {
    // 规范化跟前台搜索共用一套（全角转半角、标点当分隔），后台搜「ＡＩ」也能命中「AI」
    const terms = normSearchText(q).split(' ').filter(Boolean).slice(0, 5);
    list = list.filter(w => {
      const hay = normSearchText([
        w.title, w.titleTag, w.id, w.author, displayNameOf(w.author), w.category,
        Array.isArray(w.types) ? w.types.join(' ') : w.type,
        w.prompt, w.introText, w.link, w.repo
      ].filter(Boolean).join(' '));
      return terms.every(t => hay.includes(t));
    });
  }
  // 分页：带 pageSize 才分页（每页上限 500，默认由前端传 200）；不带 pageSize 保持全量数组返回（旧脚本兼容）
  const rawSize = parseInt(req.query.pageSize, 10);
  const pageSize = rawSize > 0 ? Math.min(500, rawSize) : 0;   // 没传 / 乱填 → 0 = 不分页，别把「不传」钳成 1
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const mapOne = w => ({
    ...publicWork(w), status: w.status || 'approved', reports: w.reports || 0, anon: !!w.anon,
    // 关键词编辑回填用原始存档：publicWork 里的 keywords 是现算的展示版，两者含义不同
    keywordsRaw: Array.isArray(w.keywords) ? w.keywords : null,
    pubTimeCustom: !!w.pubTimeCustom,   // 发布时间是后台手动设置的（列表里挂「手动时间」小标）
    commissionType: w.commissionType || '',   // 联盟佣金模式（CPA/CPS/mixed），列表挂角标，仅后台可见
    limitedDone: (ltDoneByWork[w.id] || {}).done || 0,   // 限时任务审核通过人数（后台作品表「任务完成」列）
    aiReview: w.aiReview || null,   // AI 初审意见（pass/reason/note），待审列表展示给管理员参考
    watchHits: Array.isArray(w.watchHits) ? w.watchHits : [],   // 命中重点复核词（代理IP/翻墙/换网络环境）：列表挂「重点复核」小标
    crypto: w.crypto === true,   // 涉币标记：卡片挂提示、不进榜单期刊、不能买推荐位（列表挂「涉币」小标）
    featuredUntil: w.featuredUntil || null,
    discHide: w.discHide === true,   // 发现页不展示（后台「操作」里切换，不影响到站内其它入口）
    offlineReason: w.offlineReason || '',
    offlineAt: w.offlineAt || '',
    enOnly: w.enOnly === true,      // 2026-12-16 仅英文站展示（后台编辑回填）；不进 publicWork，前台不感知
    // 后台表的「发布时间 / 更新时间」两列用；publicWork 不带时间，这里补上（2026-11-23）
    createdAt: w.createdAt || '',
    updatedAt: w.updatedAt || w.createdAt,
    authorReal: w.authorReal || '',
    ownerReal: w.ownerReal ? ((users.find(u => u.id === w.ownerReal) || {}).username || '') : '',
    claimAuthorized: w.claimAuthorized || '',   // 授权认领：授权给的账号名（列表挂「已授权·@xxx」小标）
    claimCode: w.claimCode || '',               // 认领暗号：本作品单独的 ≤10 位暗号（列表挂「暗号·xxx」小标，明文仅后台可见）
    claimBonus: claimBonusOf(w),                // 暗号认领额外奖励：{ points, reason } 或 null（列表挂「认领+X盏」小标）
    ...workVisitStats(w.id),
    // 屏蔽统计：home 最新列表的降权依据，后台逐件可见（含站长自己的那一票）
    ...blockAdminStats(w)
  });
  if (pageSize) {
    // 分页返回 { items, total, page, pageSize, pages }：total/pages 给前端画「第 x / y 页」
    // totalAll = 没加关键词时的件数（搜索时前端拿来显示「匹配 N 件 · 全部 M 件」）
    const total = list.length;
    const items = list.slice((page - 1) * pageSize, page * pageSize).map(mapOne);
    return res.json({ items, total, totalAll, anonTotal, q, page, pageSize, pages: Math.max(1, Math.ceil(total / pageSize)) });
  }
  res.json(list.map(mapOne));
});

// 后台看到的一件作品的屏蔽情况：总人数、其中站长几人、当前降权位数、最近一次重置时间
function blockAdminStats(w) {
  const rec = blockStats[w.id] || {};
  const by = (rec && rec.by) || {};
  const since = Date.now() - BLOCK_RULE.windowDays * 86400000;
  const from = Math.max(since, Number(rec.resetAt) || 0);
  let count = 0, ownerCount = 0;
  Object.keys(by).forEach(uid => {
    if ((Number(by[uid]) || 0) <= from) return;
    count++;
    const u = users.find(x => x.id === uid);
    if (isSiteOwner(u)) ownerCount++;
  });
  return {
    blockCount: count,
    blockOwnerCount: ownerCount,
    blockShift: w.pinned ? 0 : (blockShiftOf(w.id) || 0),
    blockResetAt: rec.resetAt || 0,
    blockExpireAt: from ? from + BLOCK_RULE.windowDays * 86400000 : 0
  };
}

// 清除某件作品的降权：只清「计票」，不动用户自己的屏蔽列表——
// 他们仍然看不到这件作品（那是个人偏好），只是这票不再影响排序。
// 记下 resetAt，之后新的屏蔽才会重新计入，站长判断错了能立刻撤回。
app.post('/api/admin/works/:id/block-reset', requireAdmin, (req, res) => {
  const w = works.find(x => x.id === req.params.id);
  if (!w) return res.status(404).json({ error: '作品不存在' });
  const rec = blockStats[w.id] || (blockStats[w.id] = { by: {} });
  rec.by = {};
  rec.resetAt = Date.now();
  saveBlockStats();
  res.json({ ok: true, ...blockAdminStats(w) });
});

// 后台「屏蔽记录」页（2026-11-30）：把反查账按作品摊开，给站长一张能核对的名单。
// 不另写一份日志：用户个人 blocked 数组才是真相，block-stats.json 只是它的反查索引，
// 再记一本账两边迟早对不上。作品被删 / 账号注销留下的孤儿票也照实返回，标出来让站长判断，
// 不能在后台悄悄消失——否则「这件作品为什么被埋」就查不下去了。
app.get('/api/admin/block-records', requireAdmin, (req, res) => {
  const now = Date.now();
  const since = now - BLOCK_RULE.windowDays * 86400000;
  const uById = new Map(users.map(u => [u.id, u]));
  const wById = new Map(works.map(w => [w.id, w]));
  const items = Object.keys(blockStats).map(id => {
    const rec = blockStats[id] || {};
    const by = (rec && rec.by && typeof rec.by === 'object') ? rec.by : {};
    const resetAt = Number(rec.resetAt) || 0;
    const from = Math.max(since, resetAt);
    const voters = Object.keys(by).map(uid => {
      const at = Number(by[uid]) || 0;
      const u = uById.get(uid);
      const owner = isSiteOwner(u);
      return {
        id: uid,
        name: u ? (u.username || u.nickname || uid) : '（已注销）',
        at,
        owner,
        weight: owner ? BLOCK_RULE.ownerWeight : BLOCK_RULE.userWeight,
        active: at > from
      };
    }).sort((a, b) => b.at - a.at);
    const activeVoters = voters.filter(v => v.active);
    const score = activeVoters.reduce((n, v) => n + v.weight, 0);
    const w = wById.get(id);
    const activeAts = activeVoters.map(v => v.at);
    const shift = (w && w.pinned) ? 0
      : score >= BLOCK_RULE.threshold ? Math.min(Math.floor(score), BLOCK_RULE.cap) : 0;
    const state = !w ? 'orphan'
      : shift ? 'shifted'
        : (activeVoters.length ? 'active' : (resetAt ? 'reset' : 'expired'));
    return {
      id,
      title: w ? (w.title || w.titleName || id) : '（作品已删除）',
      intro: w ? String(w.introText || w.prompt || w.description || '').slice(0, 120) : '',
      author: w ? (w.author || '') : '',
      authorName: w ? displayNameOf(w.author) : '',
      status: w ? (w.status || 'approved') : 'deleted',
      offline: w ? isOffline(w) : false,
      link: '/w/' + encodeURIComponent(id),
      total: voters.length,
      active: activeVoters.length,
      ownerVotes: activeVoters.filter(v => v.owner).length,
      ownerTotal: voters.filter(v => v.owner).length,
      score,
      shift,
      state,
      firstAt: voters.length ? Math.min.apply(null, voters.map(v => v.at)) : 0,
      lastAt: voters.length ? voters[0].at : 0,
      resetAt,
      nextExpireAt: activeAts.length ? Math.min.apply(null, activeAts) + BLOCK_RULE.windowDays * 86400000 : 0,
      voters
    };
  });
  items.sort((a, b) => b.lastAt - a.lastAt || b.score - a.score || a.title.localeCompare(b.title, 'zh-CN'));
  const summary = {
    works: items.length,
    activeVotes: items.reduce((n, x) => n + x.active, 0),
    ownerVotes: items.reduce((n, x) => n + x.ownerVotes, 0),
    downweighted: items.filter(x => x.shift > 0).length,
    orphan: items.filter(x => x.state === 'orphan').length
  };
  res.json({ items, summary, rule: BLOCK_RULE, now });
});

// ---------- 场景归类：体检（audit）/ 兼容旧重跑入口（rebatch）/ 单件人工纠偏 ----------
// 优先级：人工纠偏（w.scenes）> 13 场景分类 > 关键词兜底。见 effectiveSceneKeysOf。
app.get('/api/admin/scenes/audit', requireAdmin, (req, res) => {
  const scenes = loadScenes();
  const rows = works.filter(w => w && w.title && (w.status || 'approved') !== 'rejected').map(w => {
    const keys = effectiveSceneKeysOf(w, scenes);
    const ownManual = Array.isArray(w.scenes) && w.scenes.some(k => scenes.some(s => s.key === k));
    const byCategory = catsOf(w).some(c => scenes.some(s => s.categories.includes(c)));
    return {
      id: w.id,
      title: w.title,
      status: w.status || 'approved',
      scenes: keys,
      source: ownManual ? 'manual' : (byCategory ? 'category' : 'rule')
    };
  });
  res.json({
    scenes: scenes.map(s => ({ key: s.key, name: s.name })),
    works: rows
  });
});

// 旧后台可能还缓存着「AI 重新归类」按钮；13 场景按分类实时同步，不再调用 AI 或改写作品数据。
app.post('/api/admin/scenes/rebatch', requireAdmin, (req, res) => {
  const total = works.filter(w => w && w.title && (w.status || 'approved') !== 'rejected').length;
  res.json({ ok: true, total, updated: 0, kept: total, message: '13 场景按作品分类自动同步，无需 AI 重跑' });
});

// 单件人工纠偏：scenes 传合法 key 数组（空数组 = 清掉纠偏，退回分类 / 关键词规则）
app.post('/api/admin/works/:id/scenes', requireAdmin, (req, res) => {
  const w = works.find(x => x && x.id === req.params.id);
  if (!w) return res.status(404).json({ error: '作品不存在' });
  const scenes = loadScenes();
  if (!scenes.length) return res.status(400).json({ error: '场景功能未开启' });
  const valid = Array.isArray(req.body && req.body.scenes)
    ? [...new Set(req.body.scenes.map(k => String(k || '').trim()).filter(k => scenes.some(s => s.key === k)))]
    : null;
  if (!valid) return res.status(400).json({ error: 'scenes 要是数组' });
  w.scenes = valid;
  w.scenesAt = new Date().toISOString();
  saveWorks();
  res.json({ ok: true, scenes: effectiveSceneKeysOf(w, scenes) });
});

// 站长账号（权重 3）：后台「用户管理」里点按钮设置，也可以直接用 SITE_OWNERS 环境变量预置
app.get('/api/admin/owners', requireAdmin, (req, res) => {
  // 账号注销后名字还留在名单里就会变成一个点不到的幽灵项，读的时候顺手剔掉
  const alive = siteOwners.filter(n => users.some(u => u.username === n));
  if (alive.length !== siteOwners.length) { siteOwners = alive; saveSiteOwners(); }
  res.json(siteOwners);
});
app.post('/api/admin/owners', requireAdmin, (req, res) => {
  const name = String((req.body && req.body.username) || '').trim();
  if (!name) return res.status(400).json({ error: '请指定账号名' });
  const on = !(req.body && req.body.on === false);
  // 加人要求账号存在；取消不限（账号可能已经被注销了，仍要能把他从名单里去掉）
  if (on && !users.some(u => u.username === name)) return res.status(404).json({ error: '账号不存在' });
  const i = siteOwners.indexOf(name);
  if (on && i === -1) siteOwners.push(name);
  if (!on && i !== -1) siteOwners.splice(i, 1);
  saveSiteOwners();
  res.json({ owners: siteOwners, on });
});

app.post('/api/admin/works/:id/approve', requireAdmin, (req, res) => {
  const w = works.find(x => x.id === req.params.id);
  if (!w) return res.status(404).json({ error: '作品不存在' });
  w.status = 'approved';
  w.updatedAt = new Date().toISOString();
  // 通过即恢复展示，上一次的下架记录一并清掉，免得列表里挂着过期的下架原因
  delete w.offlineReason;
  delete w.offlineAt;
  payUploadRewardInstant(w);   // 审核通过这一刻就是「正式上线」，把压着的首件即时款发掉，不用等 5 分钟巡检
  saveWorks();
  announceWorkVisible(w, 'approve');
  res.json({ ok: true });
});

// 后台下架 / 拒绝待审：原因必填（后台弹窗强制），下架同时把原话站内通知给作者 —
  // 只落一条「已下架」状态，作者不点进「我的作品」根本不知道发生了什么。
app.post('/api/admin/works/:id/reject', requireAdmin, (req, res) => {
  const w = works.find(x => x.id === req.params.id);
  if (!w) return res.status(404).json({ error: '作品不存在' });
  const wasPending = (w.status || 'approved') === 'pending';
  const note = String((req.body && req.body.reason) || '').trim().slice(0, 200);
  w.status = 'rejected';
  w.hidden = false;                 // 管理员下架优先：作者侧 hidden 合并成一条“已下架”
  w.offlineReason = note || w.offlineReason || '管理员手动下架';
  w.offlineAt = new Date().toISOString();
  w.updatedAt = w.offlineAt;
  saveWorks();
  // 有归属账号才收得到站内消息；匿名 / 无主作品没有收件人，原因只留在后台列表与作者可见的详情页上。
  // 申诉走「意见建议」（后台意见反馈页统一处理），和投诉下架那条路径同口径，不另开一套会话。
  let notified = false;
  if (w.userId) {
    // 措辞一律「说事不说人」：标题不说「未通过 / 已下架」，正文先摘掉对人的评判再讲怎么改回来。
    // 后台弹窗里的预设原因同口径（admin.html openTakedownModal），那边改了这里也要跟着看一遍。
    addNotice(w.userId, {
      kind: 'system',
      title: `「${w.title}」${wasPending ? '这次没收录' : '先收起来了'}`,
      text: `原因：${w.offlineReason}。这是站内统一的收录标准，不是针对你个人——按原因改好后重新提交，我们再看一遍；想聊两句，作品页底部「意见建议」随时找我们。`,
      workId: w.id
    });
    notified = true;
  }
  res.json({ ok: true, notified, reason: w.offlineReason });
});

// 恢复上架：管理员下架（rejected）与作者自主下架（hidden）都能一键复原，数据（浏览/点赞/灯火/推广）不动
app.post('/api/admin/works/:id/relist', requireAdmin, (req, res) => {
  const w = works.find(x => x.id === req.params.id);
  if (!w) return res.status(404).json({ error: '作品不存在' });
  if (!isOffline(w)) return res.json({ ok: true, changed: false, status: w.status || 'approved', hidden: !!w.hidden });
  const wasRejected = (w.status || 'approved') === 'rejected';
  w.status = 'approved';
  w.hidden = false;
  w.updatedAt = new Date().toISOString();
  delete w.offlineReason;
  delete w.offlineAt;
  payUploadRewardInstant(w);   // 恢复上架也补一次压着的即时款（幂等，发过就不会再发）
  saveWorks();
  baiduPushWork(w, 'relist');
  if (w.userId) {
    addNotice(w.userId, {
      kind: 'system',
      title: `「${w.title}」已恢复上架`,
      text: wasRejected
        ? '管理员复核后已恢复展示，作品重新出现在首页与榜单中。'
        : '作品已由管理员恢复上架，重新出现在首页与榜单中；如仍不想展示，可在「我的作品」里再次下架。'
    });
  }
  res.json({ ok: true, changed: true, status: 'approved', hidden: false });
});

// 精选 / 置顶 切换（精选支持有效期：1/3/7/15/30 天，默认 3 天；开启时通知作者，可回复）
app.post('/api/admin/works/:id/feature', requireAdmin, (req, res) => {
  const w = works.find(x => x.id === req.params.id);
  if (!w) return res.status(404).json({ error: '作品不存在' });
  const off = req.body && (req.body.off === true || req.body.off === 'true' || req.body.off === 1);
  const days = Number((req.body && req.body.days) || 0);
  if (off || (w.featured && !days)) {
    // 取消精选
    w.featured = false; w.featuredUntil = null;
    saveWorks();
    res.json({ ok: true, featured: false, featuredUntil: null });
    return;
  }
  // 设为精选（默认 3 天）
  const d = days >= 1 ? days : 3;
  w.featured = true;
  w.featuredUntil = new Date(Date.now() + d * 86400000).toISOString();
  saveWorks();
  // 通知作者（带空会话，作者可直接回复）
  if (w.userId) {
    addNotice(w.userId, {
      kind: 'featured',
      title: `「${w.title}」被选为精选`,
      text: `恭喜！你的作品已上精选位，将展示 ${d} 天。点开作品可查看效果，有疑问可直接回复这条消息。`,
      workId: w.id,
      thread: []
    });
  }
  res.json({ ok: true, featured: true, featuredUntil: w.featuredUntil });
});

// 反馈有新回复：给有账号的提交人推一条站内消息（同一条反馈只维护一个会话消息，不刷屏）
function pushFeedbackNotice(f, text) {
  if (!f || !f.userId) return null;
  const now = new Date().toISOString();
  let n = notices.find(x => x.feedbackId === f.id && x.userId === f.userId);
  if (!n) {
    n = buildNotice(f.userId, {
      kind: 'feedback',
      title: '你的意见反馈有回复了',
      text,
      threadId: null,          // 容器：threadId 指向自己，thread 实时取自 feedback.thread
      feedbackId: f.id
    });
  } else {
    n.title = '你的意见反馈有回复了';
    n.text = String(text || '').slice(0, 300);
    n.read = false;
    n.createdAt = now;                                // 顶成最新一条
    notices = [n, ...notices.filter(x => x.id !== n.id)];
  }
  if (n) { trimNotices(f.userId); saveNotices(); }
  return n;
}

// 后台收件箱：作者就精选 / 消息发起的回复会话（管理员无独立账号，靠此接口轮询）
app.get('/api/admin/replies', requireAdmin, (req, res) => {
  const threads = notices
    .filter(n => !n.feedbackId && Array.isArray(n.thread) && n.thread.some(m => m.from === 'user'))
    .map(n => {
      const w = n.workId ? works.find(x => x.id === n.workId) : null;
      const unread = n.thread.filter(m => m.from === 'user' && !m.read).length;
      return {
        id: n.id,
        workId: n.workId || null,
        workTitle: w ? w.title : '',
        authorId: n.userId,
        authorName: (users.find(u => u.id === n.userId) || {}).username || n.userId,
        messages: n.thread,
        unread,
        lastAt: n.thread.length ? n.thread[n.thread.length - 1].at : n.createdAt
      };
    })
    .sort((a, b) => new Date(b.lastAt) - new Date(a.lastAt));
  res.json({ threads });
});

// 管理员回信（写回会话容器，并给作者推一条「管理员回复了你」，作者可继续回复）
app.post('/api/admin/replies', requireAdmin, (req, res) => {
  const threadId = String((req.body && req.body.threadId) || '');
  const text = String((req.body && req.body.text) || '').trim().slice(0, 300);
  if (!threadId || text.length < 1) return res.status(400).json({ error: '内容不能为空' });
  const container = notices.find(n => n.id === threadId);
  if (!container) return res.status(404).json({ error: '对话不存在' });
  container.thread = container.thread || [];
  container.thread.push({ from: 'admin', fromId: 'admin', fromName: '管理员', text, at: new Date().toISOString(), read: true });
  saveNotices();
  if (container.userId) {
    addNotice(container.userId, {
      kind: 'reply',
      title: container.kind === 'dm' ? '站长回复了你的留言' : '管理员回复了你',
      text: text,
      workId: container.workId || null,
      threadId: container.id
    });
  }
  res.json({ ok: true });
});

// 管理员查看会话后标记用户消息已读（更新未读角标）
app.post('/api/admin/replies/:id/read', requireAdmin, (req, res) => {
  const container = notices.find(n => n.id === req.params.id);
  if (container && Array.isArray(container.thread)) {
    let changed = 0;
    container.thread.forEach(m => { if (m.from === 'user' && !m.read) { m.read = true; changed++; } });
    if (changed) saveNotices();
  }
  res.json({ ok: true });
});

app.post('/api/admin/works/:id/pin', requireAdmin, (req, res) => {
  const w = works.find(x => x.id === req.params.id);
  if (!w) return res.status(404).json({ error: '作品不存在' });
  w.pinned = !w.pinned;
  saveWorks();
  res.json({ ok: true, pinned: w.pinned });
});

// 发现页不展示（2026-11-18）：只摘掉「发现」页的曝光，作品本身照旧在线——
// 搜索、分类页、作者页、详情页、收藏全都不受影响。给代充 / 导购 / 纯聚合这类
// 「合法但不是作品」的件留一条不动内容档案的处理办法（整件下架会连收录记录一起断）。
app.post('/api/admin/works/:id/disc-hide', requireAdmin, (req, res) => {
  const w = works.find(x => x.id === req.params.id);
  if (!w) return res.status(404).json({ error: '作品不存在' });
  const raw = req.body && req.body.hide;
  const hide = raw === undefined ? w.discHide !== true : !!raw;
  if (hide) w.discHide = true; else delete w.discHide;
  saveWorks();
  res.json({ ok: true, discHide: w.discHide === true });
});

// 涉币标记（2026-11-18）：作品照常展示，但卡片挂「涉币 · 信息参考」提示、不进榜单 / 星梦期刊、
// 作者也不能拿它买推荐位。给「合法但敏感」的区块链资讯 / 数据 / 行情类作品用——
// 不收不行（工具本身没问题），照常推也不行（币类内容站方不背书），所以单独一档。
// 只站长能在后台勾（在 admin 的作品操作里），勾上/取消都留痕。
app.post('/api/admin/works/:id/crypto', requireAdmin, (req, res) => {
  const w = works.find(x => x.id === req.params.id);
  if (!w) return res.status(404).json({ error: '作品不存在' });
  const raw = req.body && req.body.on;
  const on = raw === undefined ? w.crypto !== true : !!raw;
  if (on) {
    w.crypto = true;
    w.cryptoAt = new Date().toISOString();
    w.cryptoBy = (currentUser(req) || {}).username || 'admin-key';
  } else {
    delete w.crypto;
    delete w.cryptoAt;
    delete w.cryptoBy;
  }
  // 已经买了推荐位的：勾上涉币时把在投 / 排队的一并撤下并退款，不然「不参与推荐」只是句空话
  let refunded = 0, cancelled = 0;
  if (on) {
    redemptions.filter(r => r.workId === w.id && (r.status === 'active' || r.status === 'queued')).forEach(r => {
      const ad = ads.find(a => a.id === r.adId);
      if (ad) { ad.active = false; ad.queued = false; }
      refunded += refundRedemption(r, 'cancelled');
      cancelled++;
      promoteQueued(r.slot);
    });
    if (cancelled) { saveAds(); }
  }
  saveWorks();
  res.json({ ok: true, crypto: w.crypto === true, cancelled, refunded });
});

// ---- 一键复查：把已上线的作品过一遍重点复核词（2026-11-18）----
// 为什么要有这个：投稿时和编辑时的预筛只管「新提交 / 新改动」，站里已经上线一两百件，
// 规则是后来才加的，老作品没人回头过。站长想「我点一下就看看最近上架 / 最近改过的有没有漏」。
// 口径：
//   - 只扫已上线（approved 且未 hidden）：待审的在审核队列里本来就要人看，下架的不必再提醒。
//   - 只算命中、只写 watchHits（列表挂「重点复核」小标），**不改 status、不下架、不发通知**。
//     扫描是排查动作，不能顺手把作品打成待审——那是另一个决定，得人点了才算。
//   - 文案已经改干净的，把旧的 watchHits 一并撤掉，否则小标一直亮着，人会以为还没处理。
function watchTextOfWork(w) {
  if (!w) return '';
  return [
    w.title, w.prompt, w.link, w.site, w.introText,
    Object.values(w.links || {}).join(' '), (w.keywords || []).join(' ')
  ].filter(Boolean).join('\n');
}

// 涉币线索：纯提示，不自动打 crypto 标记（「代理」那套是硬红线，涉币是灰区，得人判断）
const CRYPTO_HINT_RE = /虚拟货币|加密货币|数字货币|代币|稳定币|交易所|钱包|区块链|链上|合约地址|挖矿|以太坊|比特币|meme|web3|defi|nft|usdt|\bbtc\b|\beth\b|\bdex\b/i;

app.post('/api/admin/watch-scan', requireAdmin, (req, res) => {
  const body = req.body || {};
  const days = Math.max(0, Math.min(3650, Number(body.days) || 0));   // 0 = 全库已上线
  const since = days ? Date.now() - days * 864e5 : 0;
  const nowIso = new Date().toISOString();
  const hits = [];
  let scanned = 0, cleared = 0;
  works.forEach(w => {
    if ((w.status || 'approved') !== 'approved' || w.hidden) return;
    const created = Date.parse(w.createdAt) || 0;
    const edited = Date.parse(w.updatedAt) || 0;
    const last = Math.max(created, edited);
    if (since && last < since) return;
    scanned++;
    const text = watchTextOfWork(w);
    const h = watchHitsOf(text);
    if (!h.length) {
      if (Array.isArray(w.watchHits) && w.watchHits.length) { delete w.watchHits; cleared++; }
      return;
    }
    w.watchHits = h;
    hits.push({
      id: w.id,
      title: w.title || '(无标题)',
      authorName: w.authorName || '',
      link: w.link || w.site || '',
      hits: h,
      crypto: w.crypto === true,
      cryptoHint: !w.crypto && CRYPTO_HINT_RE.test(text),
      createdAt: w.createdAt || null,
      updatedAt: w.updatedAt || null,
      // 已经挂着小标还没处理的，和这次新扫出来的一起列，但标明哪件是「早就标了」
      promos: redemptions.filter(r => r.workId === w.id && r.status === 'active').length
    });
  });
  hits.sort((a, b) => (Date.parse(b.updatedAt || b.createdAt) || 0) - (Date.parse(a.updatedAt || a.createdAt) || 0));
  saveWorks();
  res.json({ ok: true, days, scanned, hits, cleared, at: nowIso });
});

// 开放 / 关闭认领（只有开放的作品，前台详情页才出现认领入口）
app.post('/api/admin/works/:id/claim-open', requireAdmin, (req, res) => {
  const w = works.find(x => x.id === req.params.id);
  if (!w) return res.status(404).json({ error: '作品不存在' });
  const raw = req.body && req.body.open;
  const open = raw === undefined ? !isClaimable(w) : !!raw;
  w.claimOpen = open;
  if (!open) {
    // 关闭时把待审申请一并关掉，避免挂在后台没人能处理
    const now = new Date().toISOString();
    claims.forEach(c => {
      if (c.workId === w.id && c.status === 'pending') {
        c.status = 'rejected'; c.handledAt = now; c.note = '管理员关闭了该作品的认领';
      }
    });
    saveClaims();
  }
  saveWorks();
  res.json({ ok: true, claimable: open });
});

// 授权认领：站长直接向作者约稿收录的作品，预先授权给作者的账号。
// TA 登录后打开作品详情即可一键认领（无需交证据、无需审核），
// 归属转移与「认领通过」同一套收尾（finalizeClaimTransfer）。username 留空 = 取消授权。
// 账号还没注册也允许先授权，但认领接口按注册时间拦截（注册晚于授权时间 = 抢注假冒，不放行）：
// 真作者请改用「认领暗号」或人工审核通道。
app.post('/api/admin/works/:id/claim-auth', requireAdmin, (req, res) => {
  const w = works.find(x => x.id === req.params.id);
  if (!w) return res.status(404).json({ error: '作品不存在' });
  const name = String((req.body && req.body.username) || '').trim().replace(/^@/, '');
  if (!name) {
    delete w.claimAuthorized; delete w.claimAuthAt;
    saveWorks();
    return res.json({ ok: true, claimAuthorized: '' });
  }
  // 大小写对齐到站内真实账号名
  const u = users.find(x => x.username === name)
    || users.find(x => (x.username || '').toLowerCase() === name.toLowerCase());
  const uname = u ? u.username : name;
  if (!NAME_RE.test(uname)) return res.status(400).json({ error: '账号名需 2-50 位，可为中文、字母、数字、下划线、emoji（最多 3 个、不能全是 emoji），请确认拼写' });
  w.claimAuthorized = uname;
  w.claimAuthAt = new Date().toISOString();
  saveWorks();
  // 作者已经注册的，顺手通知一声：作品给你留好了
  if (u) addNotice(u.id, {
    kind: 'system',
    title: `「${w.title}」已授权给你认领`,
    text: `站长已把这件作品授权给你：登录后打开作品详情，点「一键认领」即可归到你名下，无需提交创作证据、无需等待审核。`
  });
  res.json({ ok: true, claimAuthorized: w.claimAuthorized });
});

// 匿名发布：作品脱离原账号，看起来就是一件「没有归属的匿名投稿」——
// · 前台不再显示是谁发的（作者名换成「匿名」）
// · userId 摘掉，作者的「我的作品 / 数据看板 / 积分推广」里都不再出现它
// · 自动开放认领，真正的作者提交证据就能认回去（认领通过后归到申请人名下）
// 真实提交人只记在后台字段里（authorReal / ownerReal），方便你自己事后核对或取消匿名。
app.post('/api/admin/works/:id/anonymous', requireAdmin, (req, res) => {
  const w = works.find(x => x.id === req.params.id);
  if (!w) return res.status(404).json({ error: '作品不存在' });
  // 2026-12-09 站长要求作品不再匿名：这个接口只保留「恢复署名」的兼容入口，拒绝设为匿名。
  const raw = req.body && req.body.anonymous;
  if (raw === undefined ? !w.anonymous : !!raw) {
    return res.status(400).json({ error: '作品必须署名，不能再设为匿名' });
  }
  w.author = cleanWorkAuthor(w.authorReal) || cleanWorkAuthor(w.author) || DEFAULT_WORK_AUTHOR;
  if (w.ownerReal && users.some(u => u.id === w.ownerReal)) w.userId = w.ownerReal;
  w.anon = false;
  delete w.authorReal;
  delete w.ownerReal;
  delete w.anonymous;
  if (w.claimOpen === true) w.claimOpen = false;
  saveWorks();
  res.json({ ok: true, anonymous: w.anonymous === true, claimable: isClaimable(w), author: w.author });
});

// 管理员把作品指定给站内某个账号：作品归到该账号名下
// （影响：前台署名、TA 的「我的作品 / 数据看板」、推广与积分归属）
app.post('/api/admin/works/:id/assign', requireAdmin, (req, res) => {
  const w = works.find(x => x.id === req.params.id);
  if (!w) return res.status(404).json({ error: '作品不存在' });
  const name = String((req.body && req.body.username) || '').trim().replace(/^@/, '');
  if (!name) return res.status(400).json({ error: '请填写要指定给的账号名' });
  const u = users.find(x => x.username === name)
    || users.find(x => (x.username || '').toLowerCase() === name.toLowerCase());
  if (!u) return res.status(404).json({ error: `站内没有账号「${name}」，请到「用户」标签页确认` });
  const prevUserId = w.userId;
  w.author = u.username;
  w.userId = u.id;
  // 明确指定归属后，匿名发布 / 待认领状态一并清掉
  delete w.anonymous; delete w.authorReal; delete w.ownerReal;
  if (w.claimOpen === true) w.claimOpen = false;
  // 归属定下来后补发开源奖励：后台先建作品（userId=null）再指定作者时，
  // 这是它唯一能拿到 50 盏的机会——不补就只能靠人工再保存一次编辑，很容易漏。
  const osBonus = grantOpenSourceBonus(w);
  // 上传奖励：指定账号 = 管理员确认这件作品是 TA 的，比自助投稿可信，当场全额到账、不挂观察期
  // （首件 200 / 后续件 50 一次发完）。已发过的不重复；还没上线的先记计划，上线后由巡检补发。
  const uploadReward = w.uploadReward ? null : planUploadReward(w, u, 'assign');
  payUploadRewardInstant(w);
  const settledTips = settleAnonymousTips(w, u.id);   // 匿名期间收到的灯火归到新作者名下
  saveWorks();
  // 给被指定的用户发一条站内消息（指回同一个账号就不重复打扰）
  if (u.id !== prevUserId) {
    addNotice(u.id, {
      kind: 'system',
      title: `「${w.title}」已归到你的名下`,
      text: `管理员确认这件作品是你做的，已指定给你：前台署名、数据看板、推广与灯火归属都算你的。`
        + (uploadReward ? (uploadReward.instantPaid
            ? `上传奖励 ${uploadReward.amount} 盏灯火已全额到账（管理员已审核，不用等观察期），现在就能去「推荐自己的作品」换个推荐位。`
            : `上传奖励 ${uploadReward.amount} 盏灯火会在作品正式上线后全额到账（管理员已审核，不用再等观察期）。`) : '')
        + (settledTips ? `这件作品此前收到的 ${settledTips} 盏灯火也已一并转给你。` : '')
        + `如果不是你做的，可在作品页发起投诉。`
    });
  }
  res.json({
    ok: true, author: w.author, claimed: true, claimable: isClaimable(w), osBonus, settledTips,
    uploadReward: uploadReward ? { amount: uploadReward.amount, instant: uploadReward.instant || 0, instantPaid: !!uploadReward.instantPaid, rest: Math.max(0, uploadReward.amount - (uploadReward.instant || 0)), first: uploadReward.first, readyAt: uploadReward.readyAt, readyHours: typeof uploadReward.readyHours === 'number' ? uploadReward.readyHours : UPLOAD_REWARD_DELAY / 3600e3 } : null
  });
});

// 管理员一键收回某作品的开源奖励（扣回作者 50 盏灯火 + 站内通知）
// 用于虚假仓库 / 作弊等场景。osBonusAt 保留不清除 —— 收回后即便重新标注开源也不会再自动赠送（防刷）。
app.post('/api/admin/works/:id/recall-os-bonus', requireAdmin, (req, res) => {
  const w = works.find(x => x.id === req.params.id);
  if (!w) return res.status(404).json({ error: '作品不存在' });
  if (!w.osBonusAt) return res.status(400).json({ error: '该作品从未发放过开源奖励' });
  if (w.osBonusRecalled) return res.status(400).json({ error: '该作品的开源奖励已收回，无需重复操作' });
  if (!w.userId) return res.status(400).json({ error: '作品未归属账号，无法扣回灯火' });
  const user = users.find(u => u.id === w.userId);
  if (!user) return res.status(400).json({ error: '作者账号不存在' });
  const points = addPoints(w.userId, -OS_BONUS_POINTS, 'os-recall', w.id);
  w.osBonusRecalled = true;
  saveWorks();
  addNotice(w.userId, {
    kind: 'points',
    title: `开源奖励已收回 -${OS_BONUS_POINTS} 盏灯火`,
    text: `「${w.title}」的开源奖励 ${OS_BONUS_POINTS} 盏灯火已被站长收回（当前余额 ${points} 盏）。如有疑问请联系站长。`,
    points, delta: -OS_BONUS_POINTS
  });
  res.json({ ok: true, recalled: OS_BONUS_POINTS, points, osBonusRecalled: true });
});

// 管理员直接新增作品（可指定作者、状态、精选/置顶）
// 后台自定义发布时间：填过去的时间，作品在「最近 / 最新」流里按这个时间排，
// 不会顶到最前面（「刚发布 12 小时」买首页提醒、fresh 加成、「近 7 天」也会随之按老时间算）。
// 只收后台编辑器（/api/admin/works），前台投稿接口不受影响。
function normCustomPubTime(v) {
  const s = String(v || '').trim();
  if (!s) return { iso: null };                       // 留空 = 用现在（新建）/ 保持不变（编辑）
  const t = new Date(s).getTime();
  if (isNaN(t)) return { err: '发布时间格式不对，请重新选择' };
  if (t < new Date('2020-01-01T00:00:00').getTime()) return { err: '发布时间太早了，不能早于 2020-01-01' };
  if (t > Date.now() + 5 * 60e3) return { err: '发布时间不能晚于现在' };
  return { iso: new Date(t).toISOString() };
}

app.post('/api/admin/works', requireAdmin, (req, res) => {
  upload(req, res, async err => {
    if (err) return res.status(400).json({ error: '上传失败：' + err.message });
    // 服务端兜底压缩（大图缩到 1600 宽、摆正 EXIF、qrcode 不碰）。失败不影响上传。
    await compressUploads(req);
    const { title, prompt, category, link, type, author, status } = req.body;
    const types = normalizeTypes(req.body.types || type);
    const image = req.files && req.files.image && req.files.image[0];
    const thumb = req.files && req.files.thumb && req.files.thumb[0];
    const qrcode = req.files && req.files.qrcode && req.files.qrcode[0];
    // 作品图标（favicon）：选填，后台代录时可一起传（首页「即将上架」那排用它）
    const favicon = req.files && req.files.favicon && req.files.favicon[0];
    // 实况图短视频（2026-12-21）：选填，后台代录时也能一起传
    const liveVideo = req.files && req.files.liveVideo && req.files.liveVideo[0];
    // 展示阶段（与前台投稿同一口径，两处共用 STAGES）：
    //   live 已上线 / reviewing 等平台上架审核 / wip 还在做（预告卡）
    // status 只管站内审核，stage 管「作品走到哪一步了」，两条线互不覆盖
    const stage = STAGES.includes(req.body.stage) ? req.body.stage : 'live';
    if (!image) return res.status(400).json({ error: '请上传作品封面 / 截图' });
    if (!title) return res.status(400).json({ error: '标题为必填项' });
    // 自定义发布时间（选填）：不传 / 留空 = 现在发布
    const pubAt = normCustomPubTime(req.body.customCreatedAt);
    if (pubAt.err) return res.status(400).json({ error: pubAt.err });
    // 定时发布（2026-12-07 后台补齐）：与前台投稿共用 publishAt 闸门。后台代建也要能排到未来，
    // 否则站长代提的 GitHub 作品只能立刻上线。两个时间都传时定时优先：createdAt 写成上架时刻，
    // submittedAt 留真实建库时刻；到点前 isVisible 挡住全站，到点后巡检补公告。
    // 2026-12-08：后台代录走半年排期上限，前台投稿仍是 14 天（见 normalizePublishAt 注释）。
    const publishAt = normalizePublishAt(req.body.publishAt, stage, SCHED_MAX_LEAD_ADMIN);
    if (publishAt === 'bad') return res.status(400).json({ error: '定时发布时间格式不对' });
    if (publishAt === 'too-soon') return res.status(400).json({ error: '定时发布时间至少要晚于现在 5 分钟' });
    if (publishAt === 'too-far') return res.status(400).json({ error: '后台代录最多只能定时到 185 天后发布' });
    if (publishAt === 'stage') return res.status(400).json({ error: '只有「已经上线」的作品才能定时发布' });

    let linkVal = String(link || '').trim();
    if (linkVal && !/^https?:\/\//i.test(linkVal)) linkVal = 'https://' + linkVal;

    // 按形态的多个链接（多平台应用：iOS/Android/macOS… 各填各的）
    const linksMap = normLinksMap(req.body.links, types);
    if (!linkVal && linksMap) linkVal = linksMap.Web || Object.values(linksMap)[0];

    // 还在做（wip）的作品按预告卡走：本来就没有链接 / 码，前台投稿也是这个口径，后台代建不能更严
    if (stage !== 'wip') {
      const typeErr = validateTypeRequired(types, linkVal, qrcode ? qrcode.filename : '');
      if (typeErr) return res.status(400).json({ error: typeErr });
    }
    // 认领暗号（选填）：后台新建就直接设上，省得建完再回列表点一次「认领暗号」
    const claim = claimCodeInput(req.body.claimCode);
    if (claim.err) return res.status(400).json({ error: claim.err });
    // 暗号认领的额外奖励（选填）：没设暗号就没有发放入口，直接拦下来，
    // 别让站长以为「填了额度只是没生效」——建完发现没发比当场报错更难受。
    const claimBonus = claimBonusInput(req.body.claimBonusPoints, req.body.claimBonusReason);
    if (claimBonus.err) return res.status(400).json({ error: claimBonus.err });
    if (claimBonus.bonus && !claim.code) {
      return res.status(400).json({ error: '设了暗号认领额外奖励就要先填认领暗号，否则这笔灯火没有入口发放' });
    }

    const repoVal = normRepo(req.body.repo);
    if (parseOpenSource(req.body.openSource) === true && !repoVal)
      return res.status(400).json({ error: '标注开源时请填写源码仓库地址' });
    if (repoVal && !repoHostAllowed(repoVal))
      return res.status(400).json({ error: repoRejectMsg() });

    // 2026-12-09 后台也禁止匿名代传；留空继续用默认公司署名，显式写「匿名」直接拦下。
    if (['1', 'true', true].includes(req.body.anonymous)) {
      return res.status(400).json({ error: '作品必须署名，不能再新建匿名作品' });
    }
    const authorName = cleanWorkAuthor(author) || DEFAULT_WORK_AUTHOR;
    // 2026-12-16 仅英文站展示（enOnly）：必须同时有英文介绍，否则中文站隐藏 + 英文站也要 introEn 非空，两头落空
    const enOnlyNew = ['1', 'true', true].includes(req.body.enOnly);
    if (enOnlyNew && !String(req.body.introEn || '').trim()) {
      return res.status(400).json({ error: '仅英文站展示的作品必须填写英文介绍（introEn）' });
    }
    // 署名能对上站内账号就直接绑定归属：这样"指定作者"是绑账号，不是只写一个名字
    const authorAccount = users.find(u => u.username === authorName);
    const work = {
      id: newWorkId(),
      title: String(title).slice(0, 100),
      author: authorName,
      userId: authorAccount ? authorAccount.id : null,
      anonymous: false,
      prompt: String(prompt || '').slice(0, 3000),
      // 英文介绍（2026-12-03）：站点国际化的第一个数据字段，后台代录时随中文介绍一起存。
      // 不设默认值、不自动翻译：作者没交英文就留空，由前端回落中文原文。
      introEn: String(req.body.introEn || '').slice(0, 3000),
      // 2026-12-16 仅英文站展示：true 时中文站全部公开出口当它不存在，只走 /en
      ...(enOnlyNew ? { enOnly: true } : {}),
      // 英文标题/摘要（2026-12-03 /en）：英文面展示与 meta 用，同 introEn 的「没填留空」口径
      titleEn: String(req.body.titleEn || '').trim().slice(0, 100),
      summaryEn: String(req.body.summaryEn || '').trim().slice(0, 200),
      linkOverseas: safeEnLink(String(req.body.linkOverseas || '').trim().slice(0, 500)),
      imageEn: safeEnImage(String(req.body.imageEn || '').trim().slice(0, 300)),
      category: (cats => cats[0] || DEFAULT_CATEGORIES[0])(parseCats(req.body.categories)),
      categories: (cats => cats.length ? cats : [DEFAULT_CATEGORIES[0]])(parseCats(req.body.categories)),
      type: types[0],
      types: types,
      link: (linkVal && !onlyMini(types)) ? linkVal.slice(0, 500) : '',
      site: normSite(req.body.site),
      miniLink: normMiniLink(req.body.miniLink),   // 小程序直达链接（原样保存，见 normMiniLink）
      image: '/uploads/' + image.filename,
      thumb: thumb ? '/uploads/' + thumb.filename : '/uploads/' + image.filename,
      qrcode: qrcode ? '/uploads/' + qrcode.filename : '',
      favicon: favicon ? '/uploads/' + favicon.filename : '',
      liveVideo: liveVideo ? '/uploads/' + liveVideo.filename : '',
      images: ((req.files && req.files.images) || []).slice(0, 9).map(f => '/uploads/' + f.filename),
      status: ['approved', 'pending', 'rejected'].includes(status) ? status : 'approved',
      // 展示阶段：预告卡要带完成度 / 预计上线时间，首条进度日志直接取这次的介绍，
      // 与前台投稿（POST /api/works）落库的形状保持一致
      stage: stage,
      progress: stage === 'wip' ? clampProgress(req.body.progress) : null,
      eta: stage === 'wip' ? normEta(req.body.eta) : '',
      progressLog: stage === 'wip' ? [{
        at: new Date().toISOString(),
        text: String(prompt || '').slice(0, 200),
        progress: clampProgress(req.body.progress)
      }] : [],
      featured: false,
      pinned: false,
      openSource: parseOpenSource(req.body.openSource),
      overseas: ['1', 'true', true].includes(req.body.overseas),
      repo: repoVal,
      ...paidFieldsOf(req.body),
      reports: 0,
      likes: 0,
      views: 0,
      submittedAt: new Date().toISOString(),
      publishAt: publishAt || '',
      createdAt: publishAt || pubAt.iso || new Date().toISOString(),
      updatedAt: pubAt.iso || new Date().toISOString()
    };
    // 定时作品的 createdAt 已经是上架时刻，别再打「自定义发布时间」标（那是给过去时间排位用的）
    if (pubAt.iso && !publishAt) { work.createdAtReal = new Date().toISOString(); work.pubTimeCustom = true; } // 真实创建时间留档
    if (claim.code) work.claimCode = claim.code;   // 暗号明文只存后台，前台只下发「有没有」
    if (claim.code && claimBonus.bonus) work.claimBonus = claimBonus.bonus;   // 额外奖励只跟着暗号走
    if (linksMap) work.links = linksMap;
    applyTitleParts(work, req.body);   // 名字 / 一句话介绍分开存（卡片直接分两行，不靠猜）
    applyContentFields(work, req.body);   // 「一眼看懂」五件套：选填，缺了不拦发布
    // 搜索关键词：站长填了就按他的存（传空数组＝刻意不要，服务端别再自动补）；没传才按标题 / 简介 / 分类
    // 自动配一份（和前台投稿同一口径）。以前这里漏了，站长建作品时手填的词当场被自动词顶掉，
    // 得再进编辑器保存一次才生效。后台手填的新词同样走闸门（登记待审，不进广场）。
    if (req.body.keywords !== undefined) applyKeywordGuard(work, sanitizeKeywords(req.body.keywords));
    else work.keywords = autoKeywords({ title: work.title, prompt: work.prompt, categories: work.categories, types: work.types });
    works.push(work);
    // 后台代建但明确指定了账号：视同投稿且当场全额到账（人工指定归属 = 已审核，首件 200 / 后续每件 50）
    const uploadReward = authorAccount ? planUploadReward(work, authorAccount, 'assign') : null;
    payUploadRewardInstant(work);
    saveWorks();
    announceWorkVisible(work, 'admin-create');
    autoFlagOverseas(work);   // 海外站自动判定（2026-12-15）：未手勾时按产品主页语言自动补标
    autoFillWorkFavicon(work);   // 作品图标（2026-12-26）：录作品没带图标就自动抓官网 icon 补上
    res.status(201).json({
      ...publicWork(work), status: work.status,
      pubTimeCustom: !!work.pubTimeCustom, createdAtReal: work.createdAtReal || '',   // 手填发布时间留档
      authorBound: authorAccount ? authorAccount.username : '',
      // 2026-12-10 修：这里原来写 `!authorAccount && !anon`，但 12-09 禁匿名时把 anon 变量删了，
      // 残留引用会让整个新建接口在返回前抛 ReferenceError（作品建成了却没有响应，后台看着像卡死）。
      // 现在新建一律有署名，没对上账号就是「未认领」。
      authorPending: !authorAccount,
      uploadReward: uploadReward ? { amount: uploadReward.amount, instant: uploadReward.instant || 0, instantPaid: !!uploadReward.instantPaid, rest: Math.max(0, uploadReward.amount - (uploadReward.instant || 0)), first: uploadReward.first, readyAt: uploadReward.readyAt, readyHours: typeof uploadReward.readyHours === 'number' ? uploadReward.readyHours : UPLOAD_REWARD_DELAY / 3600e3 } : null
    });
  });
});

// ---------- md 一键导入：一份 md 清单批量建作品（后台专用，2026-11-16） ----------
// 口径：
//   1. 格式极简：`## 作品名字` 起一条，后面写「键: 值」；没带键的行算介绍正文。中文键 / 英文键都认。
//   2. 不收图片：所有导入作品统一挂 frontend/import-default-cover.png，站长之后在作品列表逐条换真实截图。
//      放 frontend/ 而不是 uploads/ —— deploy.sh 会把它随前端目录发版，uploads/ 被排除在包外。
//   3. 不逐条发通知、不发灯火奖励：批量代建是「补录」，不是「新投稿」，别给关注者刷屏也别凭空发奖。
//   4. 预览（dryRun）和正式导入共用同一个解析器：站长看到什么就建成什么。
const MD_IMPORT_COVER = '/import-default-cover.svg';
// 默认封面内联成 SVG 由本站路由吐出：*.png 被 gitignore，deploy-patch 也只按文本 hunk 发固定几个文件，
// 单独放图片文件必然漏发到线上，导入的作品就全是裂图。SVG 跟着 server.js 走，发版不用额外 scp。
const MD_IMPORT_COVER_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="675" viewBox="0 0 1200 675">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#f3f1ff"/>
      <stop offset="0.55" stop-color="#e9e5ff"/>
      <stop offset="1" stop-color="#dcd5fb"/>
    </linearGradient>
    <radialGradient id="glow" cx="50%" cy="42%" r="55%">
      <stop offset="0" stop-color="#ffffff" stop-opacity="0.92"/>
      <stop offset="1" stop-color="#ffffff" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="1200" height="675" fill="url(#bg)"/>
  <rect width="1200" height="675" fill="url(#glow)"/>
  <g fill="none" stroke="#c9c0f5" stroke-width="2" opacity="0.55">
    <circle cx="120" cy="108" r="62"/><circle cx="1086" cy="562" r="104"/>
    <circle cx="1044" cy="96" r="30"/><circle cx="168" cy="598" r="38"/>
  </g>
  <g transform="translate(600,214)" fill="none" stroke="#6b5bd2" stroke-width="7" stroke-linejoin="round" stroke-linecap="round">
    <rect x="-42" y="-36" width="84" height="72" rx="13"/>
    <path d="M0 -36v72M-42 0h84"/>
  </g>
  <text x="600" y="356" text-anchor="middle" font-family="Microsoft YaHei,PingFang SC,Noto Sans CJK SC,sans-serif" font-size="46" font-weight="700" fill="#3a3358">造梦橱窗</text>
  <text x="600" y="406" text-anchor="middle" font-family="Microsoft YaHei,PingFang SC,Noto Sans CJK SC,sans-serif" font-size="22" fill="#6f688c">默认封面 · 请在后台换成作品截图</text>
  <line x1="470" y1="438" x2="730" y2="438" stroke="#ded8f4" stroke-width="2"/>
  <text x="600" y="482" text-anchor="middle" font-family="Arial,sans-serif" font-size="14" letter-spacing="4" fill="#a9a2c6">IMPORTED · COVER PENDING</text>
</svg>`;
app.get(MD_IMPORT_COVER, (req, res) => {
  res.set('Content-Type', 'image/svg+xml; charset=utf-8');
  res.set('Cache-Control', 'public, max-age=86400');
  res.send(MD_IMPORT_COVER_SVG);
});
const MD_IMPORT_LIMIT = 100;   // 一次最多 100 件，防手滑把整本书粘进来
function mdKey(s) { return String(s == null ? '' : s).trim().toLowerCase().replace(/[\s_\-]/g, ''); }
const MD_FIELD_ALIAS = {
  '名字': 'name', '作品名': 'name', '作品名字': 'name', 'name': 'name', 'title': 'name',
  '一句话': 'tag', '一句话介绍': 'tag', 'tag': 'tag', 'slogan': 'tag', '口号': 'tag',
  '介绍': 'prompt', '简介': 'prompt', '正文': 'prompt', '说明': 'prompt', 'desc': 'prompt', 'description': 'prompt', 'prompt': 'prompt',
  '链接': 'link', '网址': 'link', '地址': 'link', 'url': 'link', 'link': 'link',
  '官网': 'site', '产品主页': 'site', 'site': 'site', '主页': 'site',
  '形态': 'types', '类型': 'types', 'type': 'types', 'types': 'types',
  '分类': 'categories', 'category': 'categories', 'categories': 'categories',
  '作者': 'author', 'author': 'author', '署名': 'author',
  '关键词': 'keywords', '标签': 'keywords', 'keyword': 'keywords', 'keywords': 'keywords', 'tags': 'keywords',
  '定位': 'positioning', 'positioning': 'positioning',
  '解决': 'problem', '解决什么': 'problem', 'problem': 'problem',
  '适合谁': 'audience', '受众': 'audience', 'audience': 'audience',
  '步骤': 'steps', '上手': 'steps', 'steps': 'steps',
  '亮点': 'diff', '差异': 'diff', '和同类比': 'diff', 'diff': 'diff',
  '收费': 'paid', 'paid': 'paid',
  '收费形式': 'paidModel', '形式': 'paidModel', 'paidmodel': 'paidModel',
  '解锁价': 'lampPrice', 'lampprice': 'lampPrice',
  '仓库': 'repo', '源码': 'repo', 'repo': 'repo', 'github': 'repo',
  '状态': 'status', 'status': 'status',
  '阶段': 'stage', 'stage': 'stage',
  '完成度': 'progress', 'progress': 'progress',
  '预计上线': 'eta', 'eta': 'eta',
  '匿名': 'anonymous', 'anonymous': 'anonymous',
  '发布时间': 'pubTime', 'pubtime': 'pubTime',
  '暗号': 'claimCode', 'claimcode': 'claimCode', '认领暗号': 'claimCode'
};
// 形态别名：站长写中文更顺手，映射后再过 normalizeTypes 白名单（后台删掉的形态不会漏进来）
const MD_TYPE_ALIAS = {
  'web': 'Web', '网站': 'Web', '网页': 'Web', '网址': 'Web', '浏览器': 'Web', 'web版': 'Web',
  'ios': 'iOS', '苹果': 'iOS', 'appstore': 'iOS', 'iphone': 'iOS',
  'android': 'Android', '安卓': 'Android',
  'macos': 'macOS', 'mac': 'macOS', '苹果电脑': 'macOS',
  'windows': 'Windows', 'win': 'Windows', '电脑版': 'Windows',
  'linux': 'Linux',
  '小程序': '小程序', 'mini': '小程序', '微信小程序': '小程序',
  '浏览器插件': '浏览器插件', '插件': '浏览器插件', '扩展': '浏览器插件', 'ext': '浏览器插件',
  '机器人': '机器人', 'bot': '机器人', 'api': 'API'
};
const MD_PAID_MODEL_ALIAS = {
  '部分免费': 'freemium', 'freemium': 'freemium',
  '免费能用': 'freeuse', '免费能用（有付费功能）': 'freeuse', 'freeuse': 'freeuse',
  '会员专享': 'member', 'member': 'member',
  '单篇购买': 'onetime', 'onetime': 'onetime',
  '订阅制': 'subscription', 'subscription': 'subscription',
  '一次买断': 'buyout', 'buyout': 'buyout',
  '试用后付费': 'trial', 'trial': 'trial',
  '灯火解锁': 'lamp', 'lamp': 'lamp'
};
const MD_SPLIT = /[,，、;；\/]+/;
function mdBool(v, def) {
  const s = mdKey(v);
  if (!s) return def;
  if (['是', 'yes', 'y', '1', 'true', '付费', '需要付费', 'on'].includes(s)) return true;
  if (['否', 'no', 'n', '0', 'false', '免费', 'off'].includes(s)) return false;
  return def;
}
// 分类宽松匹配：先精确，再唯一子串（站长写「效率」→ 站里的「效率工具」；一对多就不猜）
function mdCategory(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (categories.includes(s)) return s;
  const hits = categories.filter(c => c.includes(s) || s.includes(c));
  return hits.length === 1 ? hits[0] : '';
}
function mdPushText(cur, field, text) {
  const s = String(text || '').trim();
  if (!s) return;
  cur[field] = cur[field] ? cur[field] + '\n' + s : s;
}
/**
 * 解析 md 清单 → { items, fileTitle, errors }
 * 每条 item 的键与后台新建表单对齐，另带 line（起始行）和 warnings（逐条识别提示）。
 */
function parseMdImport(text) {
  const raw = String(text == null ? '' : text).replace(/\r\n?/g, '\n');
  const lines = raw.split('\n');
  const items = [], errors = [];
  let fileTitle = '', cur = null, lastField = null;
  const FIELD_RE = /^\s*(?:[-*+]\s+)?([^\s:：][^:：]{0,23}?)\s*[:：]\s*(.*)$/;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i], no = i + 1;
    const h2 = line.match(/^##\s+(.*)$/);
    if (h2) {
      const name = h2[1].replace(/[#*`\s]+$/g, '').trim().slice(0, 60);
      if (name) { cur = { line: no, wname: name, warnings: [] }; items.push(cur); }
      else { errors.push(`第 ${no} 行：## 后面没写名字，这一段跳过了`); cur = null; }
      lastField = null;
      continue;
    }
    if (/^#\s+\S/.test(line)) {
      if (!items.length && !fileTitle) fileTitle = line.replace(/^#\s+/, '').trim();
      continue;
    }
    if (!cur) continue;   // ## 之前的说明文字不进任何作品
    const m = line.match(FIELD_RE);
    if (m) {
      const keyRaw = m[1].trim(), field = MD_FIELD_ALIAS[mdKey(keyRaw)], val = m[2].trim();
      if (field) {
        lastField = null;
        switch (field) {
          case 'name': if (val) cur.wname = val.slice(0, 60); break;
          case 'tag': cur.wtag = val.slice(0, 100); break;
          case 'prompt':
            if (val) mdPushText(cur, 'prompt', val); else lastField = 'prompt';
            break;
          case 'link': cur.link = val; break;
          case 'site': cur.site = val; break;
          case 'types': {
            const names = [];
            val.split(MD_SPLIT).map(x => x.trim()).filter(Boolean).forEach(x => {
              const t = MD_TYPE_ALIAS[mdKey(x)];
              if (!t) cur.warnings.push(`第 ${no} 行：形态「${x}」没认出来，已跳过`);
              else if (!names.includes(t)) names.push(t);
            });
            cur.typesRaw = names;
            break;
          }
          case 'categories': {
            const cats = [];
            val.split(MD_SPLIT).map(x => x.trim()).filter(Boolean).forEach(x => {
              const c = mdCategory(x);
              if (!c) cur.warnings.push(`第 ${no} 行：分类「${x}」站里没有，已跳过`);
              else if (!cats.includes(c)) cats.push(c);
            });
            cur.categories = cats.slice(0, 3);
            break;
          }
          case 'keywords': cur.keywords = val; break;   // sanitizeKeywords 认逗号 / 顿号 / 空格
          case 'author': cur.author = val.slice(0, 50); break;
          case 'steps': {
            const v = val.replace(/[；;]+/g, '\n');   // 站长常写「打开；选择；播放」，拆成一步一行
            if (v) mdPushText(cur, 'steps', v); else lastField = 'steps';
            break;
          }
          case 'paid': cur.paid = mdBool(val, false); break;
          case 'paidModel': {
            const pm = MD_PAID_MODEL_ALIAS[mdKey(val)];
            if (val && !pm) cur.warnings.push(`第 ${no} 行：收费形式「${val}」没认出来，已按免费处理`);
            cur.paidModel = pm || '';
            break;
          }
          case 'lampPrice': cur.lampPrice = val; break;
          case 'repo': cur.repo = val; break;
          case 'status': {
            const st = { '已通过': 'approved', '待审核': 'pending', '已拒绝': 'rejected' }[val] || val;
            cur.status = ['approved', 'pending', 'rejected'].includes(st) ? st : '';
            if (val && !cur.status) cur.warnings.push(`第 ${no} 行：状态「${val}」没认出来，已按「已通过」处理`);
            break;
          }
          case 'stage': {
            const sg = { '已上线': 'live', '上线': 'live', '审核中': 'reviewing', '等审核': 'reviewing', '还在做': 'wip', '预告': 'wip', '开发中': 'wip' }[val] || val;
            cur.stage = STAGES.includes(sg) ? sg : '';
            if (val && !cur.stage) cur.warnings.push(`第 ${no} 行：阶段「${val}」没认出来，已按「已经上线」处理`);
            break;
          }
          case 'progress': cur.progress = val; break;
          case 'eta': cur.eta = val; break;
          case 'anonymous': cur.anonymous = mdBool(val, false); break;
          case 'pubTime': cur.pubTime = val; break;
          case 'claimCode': cur.claimCode = val; break;
          case 'positioning': case 'problem': case 'audience': case 'diff':
            cur[field] = val.slice(0, 200); break;
          default: mdPushText(cur, 'prompt', line.trim()); break;
        }
        continue;
      }
      // 没识别的「键: 值」当正文，并提示（站长写「备注: xxx」不至于整行丢掉）
      cur.warnings.push(`第 ${no} 行「${keyRaw}」不是认识的字段，已当介绍正文`);
    }
    // 没带键的行：归到上一条空值字段（介绍 / 步骤），否则进介绍
    if (lastField === 'steps') mdPushText(cur, 'steps', line.trim());
    else mdPushText(cur, 'prompt', line.trim());
  }
  const seen = new Map();
  items.forEach((it, idx) => {
    it.index = idx + 1;
    if (!String(it.wname || '').trim()) it.warnings.push('没写名字');
    if (!String(it.wtag || '').trim()) it.warnings.push('缺一句话介绍，卡片副标题会空着');
    const types = normalizeTypes(it.typesRaw || []);
    it.resolvedTypes = types;
    if (it.typesRaw && it.typesRaw.length && !types.includes(it.typesRaw[0]))
      it.warnings.push(`形态「${it.typesRaw[0]}」站里没有，已按「Web」处理`);
    if (types.includes('Web') && !String(it.link || '').trim() && !String(it.site || '').trim())
      it.warnings.push('形态含 Web 但没写链接 / 产品主页，前台打不开');
    if (types.includes('小程序')) it.warnings.push('形态含小程序：之后要在作品编辑器里补一张小程序码');
    if (it.repo && !repoHostAllowed(it.repo)) {
      it.warnings.push('仓库地址不是开源托管站，已忽略开源标注'); delete it.repo;
    }
    if (it.pubTime) {
      const p = normCustomPubTime(it.pubTime);
      if (p.err) { it.warnings.push('发布时间：' + p.err + '，已按现在处理'); it.pubTime = ''; }
    }
    const key = String(it.wname || '').trim().toLowerCase();
    if (seen.has(key)) it.warnings.push(`与第 ${seen.get(key)} 条同名，仍会单独建一件`);
    else seen.set(key, it.index);
    it.preview = {
      index: it.index, line: it.line, name: it.wname, tag: it.wtag || '',
      types: types, categories: (it.categories || []).slice(0, 3),
      author: it.author || 'SUNFLOWER TECH PTE. LTD.', introLen: String(it.prompt || '').length,
      keywords: sanitizeKeywords(it.keywords || []),
      status: it.status || 'approved', stage: it.stage || 'live',
      paid: it.paid ? { model: it.paidModel || '付费', lampPrice: String(it.lampPrice || '').slice(0, 8) } : null,
      quickLook: ['positioning', 'problem', 'audience', 'diff'].filter(k => String(it[k] || '').trim()).length
        + String(it.steps || '').split('\n').filter(Boolean).length,
      warnings: it.warnings.slice()
    };
  });
  return { items, fileTitle, errors };
}

app.post('/api/admin/works/import-md', requireAdmin, (req, res) => {
  const text = String((req.body && req.body.md) || '');
  if (!text.trim()) return res.status(400).json({ error: '先粘贴 md 内容再解析' });
  if (text.length > 500000) return res.status(400).json({ error: 'md 内容太长了（上限 50 万字）' });
  const parsed = parseMdImport(text);
  if (!parsed.items.length) return res.status(400).json({
    error: '没认出任何作品。至少写一条「## 作品名字」开头',
    errors: parsed.errors
  });

  // 预览：只解析，不碰数据
  if ([true, '1', 'true'].includes(req.body.dryRun)) {
    return res.json({
      dryRun: true, fileTitle: parsed.fileTitle, errors: parsed.errors,
      total: parsed.items.length, items: parsed.items.map(it => it.preview)
    });
  }

  if (parsed.items.length > MD_IMPORT_LIMIT) return res.status(400).json({
    error: `一次最多导入 ${MD_IMPORT_LIMIT} 件，这次认出了 ${parsed.items.length} 件，请拆成几份`
  });

  const now = new Date().toISOString();
  const created = [], failed = [], createdWorks = [];
  for (const it of parsed.items) {
    try {
      if (!String(it.wname || '').trim()) { failed.push({ line: it.line, name: it.wname, error: '没写名字' }); continue; }
      const types = it.resolvedTypes;
      const cats = (it.categories && it.categories.length ? it.categories : [DEFAULT_CATEGORIES[0]]).slice(0, 3);
      const name = wideSlice(String(it.wname).replace(/\s+/g, ' ').trim(), WNAME_MAX);
      const tag = String(it.wtag || '').replace(/\s+/g, ' ').trim().slice(0, 100);
      let link = String(it.link || '').trim();
      if (link && !/^https?:\/\//i.test(link)) link = 'https://' + link;
      const site = normSite(it.site);
      if (!link && site) link = site;
      if (!link && !onlyMini(types) && types.includes('Web')) {
        failed.push({ line: it.line, name: it.wname, error: '形态含 Web 但没写链接 / 产品主页' }); continue;
      }
      const claim = claimCodeInput(it.claimCode);
      if (claim.err) { failed.push({ line: it.line, name: it.wname, error: claim.err }); continue; }
      const pubAt = it.pubTime ? normCustomPubTime(it.pubTime) : { iso: null };
      if (pubAt.err) { failed.push({ line: it.line, name: it.wname, error: pubAt.err }); continue; }
      const stage = STAGES.includes(it.stage) ? it.stage : 'live';
      // 2026-12-09 Markdown 里的「匿名」标记不再生效，导入件必须有可见署名。
      const authorName = cleanWorkAuthor(it.author) || DEFAULT_WORK_AUTHOR;
      const authorAccount = users.find(u => u.username === authorName);
      const work = {
        id: newWorkId(),
        title: (name + (tag ? ' ' + tag : '')).slice(0, 100),
        author: authorName, userId: authorAccount ? authorAccount.id : null, anonymous: false,
        prompt: String(it.prompt || '').slice(0, 3000),
        category: cats[0] || DEFAULT_CATEGORIES[0], categories: cats,
        type: types[0] || 'Web', types: types,
        link: (link && !onlyMini(types)) ? link.slice(0, 500) : '',
        site: site,
        image: MD_IMPORT_COVER, thumb: MD_IMPORT_COVER, qrcode: '', images: [],
        status: ['approved', 'pending', 'rejected'].includes(it.status) ? it.status : 'approved',
        stage: stage,
        progress: stage === 'wip' ? clampProgress(it.progress) : null,
        eta: stage === 'wip' ? normEta(it.eta) : '',
        progressLog: stage === 'wip' ? [{
          at: now, text: String(it.prompt || '').slice(0, 200), progress: clampProgress(it.progress)
        }] : [],
        featured: false, pinned: false,
        openSource: it.repo ? true : null, repo: it.repo || '',
        ...paidFieldsOf({ paid: it.paid, paidModel: it.paid && it.paidModel ? it.paidModel : '', lampPrice: it.lampPrice }),
        reports: 0, likes: 0, favs: 0, views: 0,
        createdAt: pubAt.iso || now, updatedAt: pubAt.iso || now,
        keywords: (it.keywords !== undefined && String(it.keywords).trim())
          ? sanitizeKeywords(it.keywords)
          : autoKeywords({ title: name + ' ' + tag, prompt: it.prompt || '', categories: cats, types: types })
      };
      applyTitleParts(work, { wname: name, wtag: tag });
      applyContentFields(work, it);   // 一眼看懂五件套：选填，缺了不拦导入
      // md 里手填的关键词也过闸门（2026-12-09）：批量导入一次几十件，
      // 不拦的话广场会被成批的新造词冲乱；新词登记待审，等站长在后台统一处理
      if (it.keywords !== undefined && String(it.keywords).trim()) applyKeywordGuard(work, work.keywords);
      if (claim.code) work.claimCode = claim.code;
      if (pubAt.iso) { work.createdAtReal = now; work.pubTimeCustom = true; }
      works.push(work);
      createdWorks.push(work);
      created.push({ id: work.id, title: work.title, line: it.line, author: work.author, status: work.status });
    } catch (e) {
      failed.push({ line: it.line, name: it.wname, error: '建作品时出错：' + ((e && e.message) || '未知错误') });
    }
  }
  if (created.length) saveWorks();
  // 海外站自动判定（2026-12-15）：批量导入逐件入队（同域名只抓一次，并发 4）
  createdWorks.forEach(w => autoFlagOverseas(w));
  createdWorks.forEach(w => autoFillWorkFavicon(w));   // 作品图标（2026-12-26）：批量代录同样补抓官网 icon
  // 不逐条 announceWorkVisible：批量补录不该给关注者刷一屏站内信，也不发灯火奖励。
  res.status(created.length ? 201 : 400).json({
    ok: created.length, failed: failed, created: created, total: parsed.items.length,
    cover: MD_IMPORT_COVER,
    note: '统一用了默认封面，可在作品列表逐条换成真实截图。批量导入不发灯火奖励。'
  });
});

// 管理员编辑任意作品（可改作者、状态）
app.put('/api/admin/works/:id', requireAdmin, (req, res) => {
  upload(req, res, async err => {
    if (err) return res.status(400).json({ error: '上传失败：' + err.message });
    // 服务端兜底压缩（大图缩到 1600 宽、摆正 EXIF、qrcode 不碰）。失败不影响上传。
    await compressUploads(req);
    const w = works.find(x => x.id === req.params.id);
    if (!w) return res.status(404).json({ error: '作品不存在' });

    const { title, prompt, category, link, type, author, status } = req.body;
    const siteLinkBefore = (w.site || '') + '|' + (w.link || '');   // 海外站自动判定用（2026-12-15）
    const overseasWas = w.overseas === true;
    let overseasExplicitOff = false;   // 这次是站长主动取消的海外标记：拦掉自动判定，别再翻回来
    // 2026-12-09 编辑保存也不接受匿名；显式传匿名开关直接拒绝，避免旧表单把作品改回匿名。
    if (['1', 'true', true].includes(req.body.anonymous)) {
      return res.status(400).json({ error: '作品必须署名，不能设为匿名' });
    }
    if (author !== undefined && !cleanWorkAuthor(author)) {
      return res.status(400).json({ error: '请填写有效作者署名，不能使用「匿名」' });
    }
    // 自定义发布时间（选填）：传了且合法才改 createdAt；不传 / 留空 = 保持不变。
    // 先校验后动字段，别改到一半才报错。
    let pubAtIso = null;
    {
      const pubAt = normCustomPubTime(req.body.customCreatedAt);
      if (pubAt.err) return res.status(400).json({ error: pubAt.err });
      pubAtIso = pubAt.iso;
    }
    // 形态必填校验：按「改动后的预期状态」校验，通过后才动字段与文件
    const nextTypes = (req.body.types !== undefined || type) ? normalizeTypes(req.body.types || type) : typesOf(w);
    // 按形态的多个链接：请求里带了就更新，没带就沿用已有
    let linksMap;
    if (req.body.links !== undefined) {
      linksMap = normLinksMap(req.body.links, nextTypes);
      if (linksMap) w.links = linksMap; else delete w.links;
    } else {
      linksMap = w.links || null;
    }
    const nextLink = (link !== undefined ? String(link).trim() : '')
      || (linksMap && (linksMap.Web || Object.values(linksMap)[0]))
      || (req.body.links !== undefined ? '' : (w.link || '')); // 带 links 时不再兜底旧 w.link
    const nextQr = (req.files && req.files.qrcode && req.files.qrcode[0]) ? 'new'
      : (String(req.body.removeQrcode) === '1' ? '' : (w.qrcode || ''));
    // 展示阶段：表单带了 stage 就按「改动后的预期状态」算，没带就沿用原值
    const nextStage = req.body.stage !== undefined
      ? (STAGES.includes(req.body.stage) ? req.body.stage : stageOf(w))
      : stageOf(w);
    // 预告卡（wip）本来就没有链接 / 码，与前台投稿同一口径；其余阶段照常校验必填入口
    if (nextStage !== 'wip') {
      const typeErr = validateTypeRequired(nextTypes, nextLink, nextQr);
      if (typeErr) {
        return res.status(400).json({
          error: (nextStage === 'live' && stageOf(w) !== 'live') ? '还不能改成「已经上线」：' + typeErr : typeErr
        });
      }
    }

    // 认领暗号：编辑器表单会带上这个键（回填原值 / 改过 / 清空）。
    // 不传这个键的调用（列表里的快捷操作）一律不动暗号，避免把别人设的暗号抹掉。
    // 先校验再动字段：非法值不能改到一半才报错。
    let claimNext = null;
    if (req.body.claimCode !== undefined) {
      const claim = claimCodeInput(req.body.claimCode);
      if (claim.err) return res.status(400).json({ error: claim.err });
      claimNext = claim.code;   // '' = 清除
    }
    // 暗号认领额外奖励：和暗号同一套「不传这个键就不碰」的口径（列表快捷操作只改暗号时用得上）。
    // 最终留不留得住，看作品上到底还有没有暗号——见下面统一落库。
    let bonusNext = null, bonusTouch = false;
    if (req.body.claimBonusPoints !== undefined || req.body.claimBonusReason !== undefined) {
      const b = claimBonusInput(req.body.claimBonusPoints, req.body.claimBonusReason);
      if (b.err) return res.status(400).json({ error: b.err });
      bonusTouch = true;
      bonusNext = b.bonus;
    }

    // 2026-12-16 仅英文站展示（enOnly）：和 introEn 联动校验——最终要 enOnly 就必须有英文介绍。
    // 校验放最前：出错时还没动任何字段（下面才会改内存里的 w）。
    let enOnlyNext = null;
    const willEnOnly = req.body.enOnly !== undefined ? ['1', 'true', true].includes(req.body.enOnly) : w.enOnly === true;
    if (req.body.enOnly !== undefined) enOnlyNext = willEnOnly;
    {
      const enIntroNext = req.body.introEn !== undefined ? String(req.body.introEn || '').trim() : String(w.introEn || '').trim();
      if (willEnOnly && !enIntroNext) {
        return res.status(400).json({ error: '仅英文站展示的作品必须填写英文介绍（introEn）' });
      }
    }
    if (enOnlyNext === true) w.enOnly = true;
    else if (enOnlyNext === false) delete w.enOnly;

    if (title) w.title = String(title).slice(0, 100);
    applyTitleParts(w, req.body);   // 后台编辑：名字 / 一句话介绍分开存（清空介绍框则删掉旧介绍）
    applyContentFields(w, req.body);   // 后台也支持改「一眼看懂」；表单不带这些键时原样保留
    // 搜索关键词：编辑器表单会带上这个键（回填原值 / 改过 / 清空）。
    // 不传这个键（老客户端、列表快捷操作）一律不动，避免把自动配词的老作品冻结成「作者刻意清空」。
    // 过受控词表闸门（2026-12-09）：站长/作者手填的新词登记待审，不直接污染标签广场
    if (req.body.keywords !== undefined) applyKeywordGuard(w, sanitizeKeywords(req.body.keywords));
    if (prompt !== undefined) w.prompt = String(prompt).slice(0, 3000);
    // 英文介绍（2026-12-03）：和中文介绍同一套「不传就不动、传空串就清空」口径。
    // 表单没这个键的调用（列表快捷操作）不会误清空已存英文。
    if (req.body.introEn !== undefined) w.introEn = String(req.body.introEn || '').slice(0, 3000);
    // 英文标题/摘要（2026-12-03 /en）：同 introEn 口径——不传不动，传空串清空
    if (req.body.titleEn !== undefined) w.titleEn = String(req.body.titleEn || '').trim().slice(0, 100);
    if (req.body.summaryEn !== undefined) w.summaryEn = String(req.body.summaryEn || '').trim().slice(0, 200);
    // 海外链接 / 英文截图：不传不动、传空串清空，跟英文字段同一套口径。
    if (req.body.linkOverseas !== undefined) w.linkOverseas = safeEnLink(String(req.body.linkOverseas || '').trim().slice(0, 500));
    if (req.body.imageEn !== undefined) w.imageEn = safeEnImage(String(req.body.imageEn || '').trim().slice(0, 300));
    // 联盟佣金模式标记（后台代建/编辑用，仅后台可见）：CPA=注册/有效用户即结算，CPS=成交抽成，mixed=两者都有。
    // 只在后台列表挂角标，不进 publicWork，前台完全不下发。
    if (req.body.commissionType !== undefined) {
      const ct = String(req.body.commissionType).trim();
      if (['CPA', 'CPS', 'mixed'].includes(ct)) w.commissionType = ct;
      else if (!ct) delete w.commissionType;
    }
    if (req.body.categories !== undefined) {
      const cats = parseCats(req.body.categories);
      if (cats.length) { w.categories = cats; w.category = cats[0]; }
    } else if (category && categories.includes(category)) {
      w.category = category;
      if (Array.isArray(w.categories) && w.categories.length) w.categories = [category, ...w.categories.slice(1)];
    }
    if (req.body.types !== undefined || type) applyTypes(w, normalizeTypes(req.body.types || type));
    if (author) {
      const nextAuthor = cleanWorkAuthor(author);
      // 编辑框里把「匿名」改成真实作者名 → 视为取消匿名（账号归属一并还原）
      if (w.anonymous && nextAuthor !== w.author) {
        if (w.ownerReal && users.some(u => u.id === w.ownerReal)) w.userId = w.ownerReal;
        delete w.ownerReal;
        delete w.authorReal;
        delete w.anonymous;
        w.author = nextAuthor;
      } else if (!w.anonymous && nextAuthor !== w.author) {
        // 非匿名作品改署名：先按新名字重新落归属（见下面统一对齐），改不回账号就是「无主」
        w.author = nextAuthor;
        w.userId = null;
      }
      // 署名 ⇄ 账号对齐：名字能对上站内账号就绑定归属，否则保持无主。
      // 归属只认 userId —— 光改一个名字不会把作品"送"给以后注册同名的人。
      if (!w.anonymous) {
        const acc = users.find(u => u.username === w.author);
        if (acc) w.userId = acc.id;
      }
    }
    // 2026-12-09 保存即清除历史匿名态：老作品没传作者时用原署名，原署名也是「匿名」则用默认公司名。
    if (w.anonymous) {
      w.author = cleanWorkAuthor(author) || cleanWorkAuthor(w.authorReal) || cleanWorkAuthor(w.author) || DEFAULT_WORK_AUTHOR;
      if (w.ownerReal && users.some(u => u.id === w.ownerReal)) w.userId = w.ownerReal;
    }
    w.anon = false;
    delete w.anonymous; delete w.authorReal; delete w.ownerReal;
    // 后台编辑把作品绑到某个账号名下（改署名对上账号 / 匿名翻实名）也算「视同投稿」：
    // 当场记一笔上传奖励计划，别等到下次重启才被存量补齐悄悄发放
    let uploadPlanned = null;
    if (w.userId && !w.uploadReward && !w.anonymous && stageOf(w) === 'live') {
      uploadPlanned = planUploadReward(w, users.find(u => u.id === w.userId), 'assign');
    }
    if (status && ['approved', 'pending', 'rejected'].includes(status)) w.status = status;
    if (pubAtIso && pubAtIso !== w.createdAt) {
      if (!w.createdAtReal) w.createdAtReal = w.createdAt;   // 首次手改发布时间时留档真实创建时间
      w.createdAt = pubAtIso;
      w.pubTimeCustom = true;
    }
    const osWas = w.openSource;
    if (req.body.openSource !== undefined) w.openSource = parseOpenSource(req.body.openSource);
    // 海外站标记：后台表单始终带这个键（未勾选传 '0'），列表快捷操作不带就保持原样（2026-12-02）
    // 2026-12-15 自动判定上线：手勾 = 站长说了算，清掉自动标记；手取消记 overseasManualOff 防自动翻回
    if (req.body.overseas !== undefined) {
      const nextOv = ['1', 'true', true].includes(req.body.overseas);
      w.overseas = nextOv;
      delete w.overseasAuto;
      if (overseasWas && !nextOv) { w.overseasManualOff = true; overseasExplicitOff = true; }
      else if (nextOv) delete w.overseasManualOff;
    }
    const repoBefore = w.repo;
    if (req.body.repo !== undefined) w.repo = normRepo(req.body.repo);
    if (w.openSource === true && !w.repo) return res.status(400).json({ error: '标注开源时请填写源码仓库地址' });
    // 只拦「这次改了仓库地址」的情况：历史上存下的非白名单链接仍可原样保存，不让人卡死
    if (w.repo && w.repo !== repoBefore && !repoHostAllowed(w.repo))
      return res.status(400).json({ error: repoRejectMsg() });
    // 方案 A：开源→闭源不自动收回奖励（已得即属作者，防刷靠 osBonusAt 不重复送），只给作者一条站内通知
    const osDowngraded = osWas === true && w.openSource === false;
    if (osDowngraded && w.userId) {
      addNotice(w.userId, {
        kind: 'system', title: '作品已改为闭源',
        text: `「${w.title}」已改为闭源。已发放的开源奖励灯火会保留，不会收回。`
      });
    }
    // 收费 / 送灯火 / 灯火解锁：统一口径（paidModel 决定 paid 与 lampPrice，见 applyPaidFields）
    if (req.body.paid !== undefined || req.body.paidModel !== undefined) applyPaidFields(w, req.body);
    // links 字段接管后同步遗留单链接：全清空时一并清掉，否则回填/展示会"复活"
    if (req.body.links !== undefined) w.link = (linksMap && (linksMap.Web || Object.values(linksMap)[0])) || '';
    if (link !== undefined) {
      let lv = String(link).trim();
      if (lv && !/^https?:\/\//i.test(lv)) lv = 'https://' + lv;
      w.link = lv.slice(0, 500);
    }
    if (req.body.site !== undefined) w.site = normSite(req.body.site); // 产品主页：传了就更新（可清空）
    if (req.body.miniLink !== undefined) w.miniLink = normMiniLink(req.body.miniLink); // 小程序直达链接（后台编辑）

    applyImageChanges(w, req);

    // 展示阶段：和作者自助改阶段走同一套副作用（转正时 promoteToLive 补奖励 + 通知催更的人）。
    // 改成「已上线」要求入口齐全：用刚写回去的 w.link / w.qrcode 复校验，别放过空壳作品。
    if (req.body.stage !== undefined && nextStage !== stageOf(w)) {
      if (nextStage === 'live') {
        const sErr = validateTypeRequired(typesOf(w), w.link, w.qrcode);
        if (sErr) return res.status(400).json({ error: '还不能改成「已经上线」：' + sErr });
      }
      setWorkStage(w, nextStage, { progress: req.body.progress, eta: req.body.eta });
    } else if (nextStage === 'wip' && (req.body.progress !== undefined || req.body.eta !== undefined)) {
      // 阶段没变但改了完成度 / 预计上线时间：预告卡上这两个数要跟着走
      if (req.body.progress !== undefined) w.progress = clampProgress(req.body.progress);
      if (req.body.eta !== undefined) w.eta = normEta(req.body.eta);
    }

    // 认领暗号：表单带了这个键才动（'' = 站长清空了输入框 → 摘掉暗号，回到人工审核）
    if (claimNext !== null) {
      if (claimNext) w.claimCode = claimNext;
      else { delete w.claimCode; delete w.claimBonus; }   // 暗号没了，额外奖励跟着失效
    }
    if (bonusTouch) {
      // 只有作品上真有暗号，这笔奖励才留得住；否则删掉，免得挂在作品上却永远发不出去
      if (bonusNext && claimCodeOn(w)) w.claimBonus = bonusNext;
      else delete w.claimBonus;
    }

    const osBonusNow = grantOpenSourceBonus(w);   // 后台改成开源（且作品已归属某账号）同样补送一次
    payUploadRewardInstant(w);                   // 状态/归属这次都改完了，再补首件即时款
    saveWorks();
    baiduPushWork(w, 'admin-edit');
    // 改了产品主页 / 链接、且站长这次没主动取消海外标记：自动重判一次（2026-12-15）
    if (!overseasExplicitOff && ((w.site || '') + '|' + (w.link || '')) !== siteLinkBefore) autoFlagOverseas(w);
    // 作品图标（2026-12-26）：改完还没图标、且这次没主动删图标 → 自动抓一张官网 icon 补上
    if (!w.favicon && String(req.body.removeFavicon) !== '1') autoFillWorkFavicon(w);
    res.json({
      ...publicWork(w), status: w.status || 'approved', osBonus: osBonusNow, osDowngraded,
      pubTimeCustom: !!w.pubTimeCustom, createdAtReal: w.createdAtReal || '',   // 手填发布时间留档
      // 让后台知道这次保存把归属落到了哪：绑上了哪个账号 / 还是无主（名字还没有账号）
      authorBound: w.userId ? ((users.find(u => u.id === w.userId) || {}).username || '') : '',
      authorPending: !w.userId && w.anonymous !== true,
      uploadReward: uploadPlanned ? { amount: uploadPlanned.amount, instant: uploadPlanned.instant || 0, instantPaid: !!uploadPlanned.instantPaid, rest: Math.max(0, uploadPlanned.amount - (uploadPlanned.instant || 0)), first: uploadPlanned.first, readyAt: uploadPlanned.readyAt, readyHours: typeof uploadPlanned.readyHours === 'number' ? uploadPlanned.readyHours : UPLOAD_REWARD_DELAY / 3600e3 } : null
    });
  });
});

// 删除作品（同时删图）
app.delete('/api/admin/works/:id', requireAdmin, (req, res) => {
  const idx = works.findIndex(x => x.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: '作品不存在' });
  const [removed] = works.splice(idx, 1);
  tombWorkSlug(removed);   // 2026-12-10：删掉的地址立碑，别让老名片指到以后的新作品上
  saveWorks();
  comments = comments.filter(c => c.workId !== removed.id); // 清理该作品的评论
  saveComments();
  invalidateCommentCounts();
  [removed.image, removed.thumb, removed.qrcode].concat(removed.images || [], removed.liveVideo ? [removed.liveVideo] : []).forEach(img => {
    if (!img) return;
    const p = path.join(UPLOAD_DIR, path.basename(img));
    if (fs.existsSync(p)) fs.unlinkSync(p);
  });
  res.json({ ok: true });
});

// ---------- 上传目录容量 + 孤儿图清理（2026-12-08）----------
// 背景：uploads/ 是本地目录，作品 / 草稿 / 期刊 / 广告 / 酒馆帖都会往里写图。删作品时走 removeUpload
// 会删自带图，但「上传成功却没绑成功」「改图/改成文字留下旧图」「后台替传中途失败」会沉淀成孤儿，
// 慢慢撑爆磁盘。这里给后台一个容量条 + 手动清理入口；删除不可逆，必须先预览再确认，不设自动定时删。
// 孤儿判定口径（宁可漏删，不可误删）：
//   1) 候选只认「时间戳命名」的上传图：^\d{13}-随机串.扩展名 —— 上传都在 server.js 用 Date.now() 命名。
//      seed-*.svg（种子封面）、av-*.webp（头像）、qr-demo-* / clogtest-* 等固定名一律不碰。
//   2) 引用集合：递归扫 DATA_DIR 下所有 .json（排除 .bak-* 备份、behavior 明细目录），
//      抓字符串里的 /uploads/xxx 文件名。作品/用户/草稿/期刊/广告/帖子全覆盖，
//      不按字段白名单罗列——以后新增数据文件也能自动纳进来。
//   3) 孤儿 = 候选 - 引用。清理时 reload 引用再核一次，防「扫描后到删除前」被重新绑定。
// 参考上限默认 10GB（约等于评审说的「图片超过 10G 就迁对象存储」那条线）。
// 开放 STORAGE_CAP_GB 覆盖：不同机器磁盘不一样，站长按实际可用空间调；本地也能用极小值验证告警。
const STORAGE_CAP_BYTES = (() => {
  const gb = Number(process.env.STORAGE_CAP_GB);
  return Number.isFinite(gb) && gb > 0 ? Math.floor(gb * 1073741824) : 10 * 1073741824;
})();
const UPLOAD_FILE_RE = /^\d{13}-[A-Za-z0-9_-]+\.(png|jpe?g|webp|gif|svg|mp4|webm)$/i;
const UPLOAD_REF_RE = /\/uploads\/([A-Za-z0-9][A-Za-z0-9._-]*)/g;

function collectUploadRefs() {
  const refs = new Set();
  const walk = v => {
    if (typeof v === 'string') {
      let m; UPLOAD_REF_RE.lastIndex = 0;
      while ((m = UPLOAD_REF_RE.exec(v))) refs.add(m[1]);
    } else if (Array.isArray(v)) {
      for (const x of v) walk(x);
    } else if (v && typeof v === 'object') {
      for (const k of Object.keys(v)) {
        try { walk(v[k]); } catch { /* 取值失败跳过 */ }
      }
    }
  };
  let jsonCount = 0;
  const scan = dir => {
    let names = [];
    try { names = fs.readdirSync(dir); } catch { return; }
    for (const n of names) {
      if (n.startsWith('.') || n.includes('.bak-') || n === 'behavior') continue;
      const fp = path.join(dir, n);
      let st;
      try { st = fs.statSync(fp); } catch { continue; }
      if (st.isDirectory()) { scan(fp); continue; }
      if (!n.endsWith('.json')) continue;
      try { walk(JSON.parse(fs.readFileSync(fp, 'utf8'))); jsonCount++; }
      catch { /* 单个坏 json 跳过，不影响统计 */ }
    }
  };
  scan(DATA_DIR);
  return { refs, jsonCount };
}

function uploadUsage() {
  const { refs, jsonCount } = collectUploadRefs();
  let fileCount = 0, totalBytes = 0, orphanCount = 0, orphanBytes = 0;
  const orphans = [];
  let names = [];
  try { names = fs.readdirSync(UPLOAD_DIR); } catch { /* 目录不存在按空算 */ }
  for (const n of names) {
    if (n.startsWith('.')) continue;
    const fp = path.join(UPLOAD_DIR, n);
    let st;
    try { st = fs.statSync(fp); } catch { continue; }
    if (!st.isFile()) continue;
    fileCount++; totalBytes += st.size;
    if (UPLOAD_FILE_RE.test(n) && !refs.has(n)) {
      orphanCount++; orphanBytes += st.size;
      orphans.push({ name: n, size: st.size, mtime: st.mtimeMs });
    }
  }
  // 缩略图缓存单独统计（.thumb/<size>/<stem>.webp），让站长知道这块也能清
  let thumbCount = 0, thumbBytes = 0;
  for (const size of THUMB_SIZES) {
    const sd = path.join(THUMB_DIR, String(size));
    let tn = [];
    try { tn = fs.readdirSync(sd); } catch { continue; }
    for (const f of tn) {
      try { const st = fs.statSync(path.join(sd, f)); if (st.isFile()) { thumbCount++; thumbBytes += st.size; } }
      catch { /* 跳过 */ }
    }
  }
  orphans.sort((a, b) => a.mtime - b.mtime);
  return {
    fileCount, totalBytes,
    thumbCount, thumbBytes,
    jsonCount,
    orphanCount, orphanBytes,
    orphans: orphans.slice(0, 500),   // 最多返回 500 条预览，防超大响应；清理不受此限
    orphanTruncated: orphanCount > 500,
    capBytes: STORAGE_CAP_BYTES   // 参考线，前端画容量条用（STORAGE_CAP_GB 可覆盖）
  };
}

// ---------- 容量告警：到阈值主动提醒站长（2026-12-08）----------
// 跟短信用量告警（notifySmsAlert）同一套路子：控制台 + 管理员站内信。
// key 带日期档位，靠 buildNotice 去重保证「每档每天一条」——容量是慢变量，但站长可能漏看，
// 只要还在阈值上就每天提醒一次，不会静默撑爆磁盘。不自动删图：清理不可逆，删不删站长自己定。
function fmtUploadBytes(n) {
  n = Number(n) || 0;
  if (n >= 1073741824) return (n / 1073741824).toFixed(2) + 'GB';
  if (n >= 1048576) return (n / 1048576).toFixed(1) + 'MB';
  return Math.round(n / 1024) + 'KB';
}
function notifyStorageAlert() {
  let d;
  try { d = uploadUsage(); } catch (e) { console.error('[storage-alert] 统计失败:', e && e.message); return; }
  const cap = Number(d.capBytes) || STORAGE_CAP_BYTES;
  const used = Number(d.totalBytes) || 0;
  const pct = cap > 0 ? Math.round(used / cap * 100) : 0;
  // 50% 只在后台容量条变色，不发信（真实占用远没到时发信纯打扰）；80% 起才叫醒人。
  let level = '', label = '', advice = '';
  if (pct >= 100) {
    level = 'full'; label = '存储已到参考上限';
    advice = '磁盘可能即将写满，新的作品 / 头像上传会失败。请立即在后台「存储容量」页清理孤儿图或迁移对象存储。';
  } else if (pct >= 90) {
    level = 'critical'; label = '存储容量告警（90%）';
    advice = '离参考上限只剩一成。请尽快在后台「存储容量」页清理孤儿图，并规划迁移对象存储。';
  } else if (pct >= 80) {
    level = 'warn'; label = '存储容量提醒（80%）';
    advice = '图片占用在持续涨。可在后台「存储容量」页先清孤儿图；若业务还在长，按迁移触发线准备对象存储。';
  } else {
    return;   // 80% 以下不打扰
  }
  // 带上孤儿数：多数情况清一批就能降档，站长不用一上来就折腾迁移。
  const orphanTip = Number(d.orphanCount) > 0 ? `当前有 ${d.orphanCount} 张孤儿图（约 ${fmtUploadBytes(d.orphanBytes)}）可清理。` : '';
  const sizeText = `${fmtUploadBytes(used)} / ${fmtUploadBytes(cap)}（${pct}%）`;
  console.error(`[storage-alert] ${label}：已用 ${sizeText}`);
  const day = new Date().toISOString().slice(0, 10);
  let list = [];
  try { list = loadAdmins().admins || []; } catch { list = []; }
  list.forEach((ad) => {
    const u = users.find(x => String(x.username || '').toLowerCase() === String(ad.username || '').toLowerCase());
    if (!u) return;   // 名单里的人不一定有站内账号，没有就只留日志
    try {
      addNotice(u.id, {
        kind: 'system',
        key: `storage-${level}-${day}`,
        title: label,
        text: `已用 ${sizeText}。${orphanTip}${advice}`
      });
    } catch { /* 单条通知失败不影响其余人 */ }
  });
}
function storageAlertTick() {
  try { notifyStorageAlert(); } catch (e) { console.error('[storage-alert] 巡检失败:', e && e.message); }
}
// 启动跑一次接住「上次进程在阈值以上就退了」的场景，之后每 6 小时。
// 跟 pruneSecLogs 同频：uploadUsage 要 stat 几百个文件，没必要更勤。
storageAlertTick();
if (typeof setInterval === 'function') {
  const t = setInterval(storageAlertTick, 6 * 3600e3);
  if (t && t.unref) t.unref();
}

// 容量条数据（只读，后台「存储容量」tab 拉取）
app.get('/api/admin/uploads/usage', requireAdmin, (req, res) => {
  try { res.json(uploadUsage()); }
  catch (e) { res.status(500).json({ error: '容量统计失败：' + (e && e.message) }); }
});

// 清理孤儿图：服务端重新扫引用再删，只删「此刻仍是孤儿」的时间戳命名文件，
// 不信任前端传来的文件名（防构造请求删掉在用图）。removeUpload 会连缩略图一起清。
app.post('/api/admin/uploads/clean', requireAdmin, (req, res) => {
  try {
    const { refs } = collectUploadRefs();
    let names = [];
    try { names = fs.readdirSync(UPLOAD_DIR); } catch { /* 空目录 */ }
    let deleted = 0, freed = 0, failed = 0;
    for (const n of names) {
      if (!UPLOAD_FILE_RE.test(n) || refs.has(n)) continue;
      try {
        const st = fs.statSync(path.join(UPLOAD_DIR, n));
        const size = st.size;
        removeUpload('/uploads/' + n);   // 原图 + 各尺寸缩略图一起删，删不掉也不抛（函数内部吞了）
        deleted++; freed += size;
      } catch { failed++; }
    }
    res.json({ ok: true, deleted, freed, failed });
  } catch (e) { res.status(500).json({ error: '清理失败：' + (e && e.message) }); }
});

// 后台合并重复作品：body { target: 保留件id }
// 把「被合并件」（:id）的浏览 / 点赞 / 收藏 / 评论 / 打赏 / 访问统计（PV·UV·按天）/ 灯火解锁
// 全部并入「保留件」，然后删除被合并件；老链接 / 老二维码经 workRedirects 302 到保留件。
// 用于同一作者重复投稿同一作品的场景（如「解压小站」投了两条）。
app.post('/api/admin/works/:id/merge', requireAdmin, (req, res) => {
  const src = works.find(x => x.id === req.params.id);
  const dst = works.find(x => x.id === (req.body || {}).target);
  if (!src) return res.status(404).json({ error: '被合并的作品不存在' });
  if (!dst) return res.status(404).json({ error: '保留件不存在（target 无效）' });
  if (src.id === dst.id) return res.status(400).json({ error: '不能把作品合并到自己' });

  // 浏览数：直接累加（卡片 / 详情 / SEO 都读这个）
  dst.views = (dst.views || 0) + (src.views || 0);

  // 点赞：dedup 按人并集（两边都赞过的算 1 个人），计数简单累加——
  // 计数里可能含 like-dedup 上线前的老赞，重算会丢，宁多勿丢
  const seenSrc = likeDedup[src.id] || {};
  const seenDst = likeDedup[dst.id] || (likeDedup[dst.id] = {});
  Object.keys(seenSrc).forEach(vid => {
    if (seenDst[vid] === undefined) seenDst[vid] = seenSrc[vid];
    else if (seenSrc[vid] === 1) seenDst[vid] = 1;
  });
  dst.likes = (dst.likes || 0) + (src.likes || 0);
  // like-log（本周热榜 / 高光用）：挪到保留件名下，同一身份只留一条
  for (let i = likeLog.length - 1; i >= 0; i--) {
    const L = likeLog[i];
    if (!L || L.workId !== src.id) continue;
    likeLog.splice(i, 1);
    if (!likeLog.some(x => x && x.workId === dst.id && x.vid === L.vid)) {
      likeLog.push({ workId: dst.id, vid: L.vid, t: L.t || Date.now() });
    }
  }
  scheduleLikeDedupSave();
  scheduleLikeLogSave();

  // 收藏：用户收藏列表里的被合并件 id 换成保留件 id（同一人两边都收过只留一条），计数按人头重算
  users.forEach(u => {
    if (!Array.isArray(u.favs) || !u.favs.includes(src.id)) return;
    u.favs = u.favs.filter(f => f !== src.id);
    if (!u.favs.includes(dst.id)) u.favs.push(dst.id);
  });
  dst.favs = users.filter(u => Array.isArray(u.favs) && u.favs.includes(dst.id)).length;
  saveUsers();

  // 打赏记录：换到保留件名下（零和账本金额不动，只改挂在哪件作品上）
  let tipMoves = 0;
  tips.forEach(t => { if (t.workId === src.id) { t.workId = dst.id; tipMoves++; } });
  if (tipMoves) saveTips();

  // 灯火解锁：被合并件上已付费的人挪到保留件继续可看（保留件不再额外收费）
  const lu = lampUnlockStore[src.id];
  if (lu) {
    const dl = lampUnlockStore[dst.id] || (lampUnlockStore[dst.id] = {});
    Object.keys(lu).forEach(uid => { if (!dl[uid]) dl[uid] = lu[uid]; });
    delete lampUnlockStore[src.id];
    saveLampUnlocks();
  }

  // 评论：整楼挪到保留件名下
  let commentMoves = 0;
  comments.forEach(c => { if (c.workId === src.id) { c.workId = dst.id; commentMoves++; } });
  if (commentMoves) saveComments();
  invalidateCommentCounts();

  // 访问统计：pv 累加、uv 并集、按天合并，然后删掉被合并件的记录
  const sv = workVisits[src.id];
  if (sv) {
    const dv = workVisits[dst.id] || (workVisits[dst.id] = { pv: 0, uv: {}, days: {} });
    if (!dv.uv) dv.uv = {};
    if (!dv.days) dv.days = {};
    dv.pv = (dv.pv || 0) + (sv.pv || 0);
    Object.keys(sv.uv || {}).forEach(k => { dv.uv[k] = 1; });
    Object.keys(sv.days || {}).forEach(dk => {
      const sd = sv.days[dk] || { pv: 0, uv: {} };
      const dd = dv.days[dk] || (dv.days[dk] = { pv: 0, uv: {} });
      if (!dd.uv) dd.uv = {};
      dd.pv = (dd.pv || 0) + (sd.pv || 0);
      Object.keys(sd.uv || {}).forEach(k => { dd.uv[k] = 1; });
    });
    // 与 trackWorkVisit 同口径：每件作品只留最近 N 天明细（近半年）
    const keys = Object.keys(dv.days).sort();
    while (keys.length > WORK_VISIT_RETENTION_DAYS) delete dv.days[keys.shift()];
    delete workVisits[src.id];
    scheduleWorkVisitSave();
  }

  // 删除被合并件本体（图片清理与单独删除同一套）
  const idx = works.indexOf(src);
  if (idx !== -1) works.splice(idx, 1);
  [src.image, src.thumb, src.qrcode].concat(src.images || []).forEach(img => {
    if (!img) return;
    const p = path.join(UPLOAD_DIR, path.basename(img));
    if (fs.existsSync(p)) fs.unlinkSync(p);
  });

  // 老链接跳转：被合并件 id → 保留件 id
  workRedirects[src.id] = dst.id;
  // 固定链接（2026-12-10）：被合并件若买过 slug，别让它随合并变成 404——
  // 保留件还没 slug 就直接接管（作者花过钱，地址该继续好用），已经有就挂进 history 做 301。
  if (src.slug) {
    const keep = workSlugOf(dst);
    if (!keep) { dst.slug = src.slug; dst.slugAt = src.slugAt || new Date().toISOString(); }
    else if (src.slug !== keep) {
      const hist = Array.isArray(dst.slugHistory) ? dst.slugHistory : (dst.slugHistory = []);
      if (!hist.some(h => h.slug === src.slug)) hist.push({ slug: src.slug, at: new Date().toISOString() });
    }
  }
  saveWorkRedirects();

  saveWorks();

  // 通知作者（两件是同一人就一条说明；不同人则各自说明去向）
  if (src.userId) {
    addNotice(src.userId, {
      kind: 'system',
      title: `「${src.title}」已并入「${dst.title}」`,
      text: `站点整理重复作品时，这件作品的数据（浏览 / 点赞 / 收藏 / 评论 / 打赏等）已并入「${dst.title}」，本条作品已移除。之前分享出去的老链接会自动跳到「${dst.title}」，不受影响。`
    });
  }
  if (dst.userId && dst.userId !== src.userId) {
    addNotice(dst.userId, {
      kind: 'system',
      title: `「${src.title}」的数据并入了你的「${dst.title}」`,
      text: `站点整理重复作品时，把「${src.title}」的浏览 / 点赞 / 收藏 / 评论 / 打赏等数据并到了这件作品上，计数会有一次上涨，属正常合并。`
    });
  }

  res.json({
    ok: true,
    merged: { comments: commentMoves, tips: tipMoves, lampUnlocks: lu ? Object.keys(lu).length : 0 },
    target: { id: dst.id, title: dst.title, views: dst.views || 0, likes: dst.likes || 0, favs: dst.favs || 0 }
  });
});

// 投诉列表 / 处理
app.get('/api/admin/reports', requireAdmin, (req, res) => res.json(reports.slice().reverse()));
app.post('/api/admin/reports/:id/resolve', requireAdmin, (req, res) => {
  const r = reports.find(x => x.id === req.params.id) || reports[Number(req.params.id)];
  if (!r) return res.status(404).json({ error: '投诉不存在' });
  r.status = '已处理';
  saveReports();
  res.json({ ok: true });
});

// 采纳分类建议：把作品主分类换成建议的那个（原分类退到第二位，整组仍最多 3 个），
// 同作品、同建议分类的其他待处理建议一并结掉；作者收到站内信（分类是作者自己填的，改了要让他知道）。
app.post('/api/admin/reports/:id/adopt-cat', requireAdmin, (req, res) => {
  const r = reports.find(x => x.id === req.params.id);
  if (!r || r.kind !== 'cat') return res.status(404).json({ error: '分类建议不存在' });
  const w = works.find(x => x.id === r.workId);
  if (!w) return res.status(404).json({ error: '作品不存在或已删除' });
  const want = String(r.suggestCat || '');
  if (!categories.includes(want)) return res.status(400).json({ error: '这个分类已经不存在了（可能被改名或删除），请在作品管理里手动改' });
  const prev = catsOf(w);
  if (prev[0] !== want) {
    // 「采用」= 换掉主分类，不是并列加一个：用户反馈的就是「它挂错了」，
    // 旧主分类若留在数组里，作品照样出现在那个错误分类的筛选结果下，等于没改。
    // 其余附属分类（多有 2-3 个的）原样保留，只是挪到后面。
    const next = [want, ...prev.slice(1).filter(c => c !== want)].slice(0, 3);
    w.categories = next;
    w.category = next[0];
    w.catAdjustedAt = new Date().toISOString();
    saveWorks();
  }
  const at = new Date().toISOString();
  r.status = '已处理';
  r.action = 'cat';
  r.handledAt = at;
  reports.forEach(x => {
    if (x !== r && x.kind === 'cat' && x.workId === w.id && x.suggestCat === want && x.status === '待处理') {
      x.status = '已处理';
      x.action = 'cat';
      x.handledAt = at;
    }
  });
  saveReports();
  if (w.userId && prev[0] !== want) {
    addNotice(w.userId, {
      kind: 'system',
      title: `「${w.title}」的分类已调整`,
      text: `有用户反馈这件作品的分类不够准确，核实后把分类从「${prev[0] || '未分类'}」调整为「${want}」。不认同的话可以在作品编辑里自己改回来。`
    });
  }
  res.json({ ok: true, category: want });
});

// 投诉处理：下架作品并站内通知作者原因
app.post('/api/admin/reports/:id/takedown', requireAdmin, (req, res) => {
  const r = reports.find(x => x.id === req.params.id);
  if (!r) return res.status(404).json({ error: '投诉不存在' });
  if (r.target === 'dm') return res.status(400).json({ error: '私信投诉没有作品可下架，请用「关闭这段私信」' });
  const w = works.find(x => x.id === r.workId);
  if (!w) return res.status(404).json({ error: '作品不存在或已删除' });
  const note = String((req.body && req.body.note) || '').trim().slice(0, 200);
  const reason = note || `${r.reason}${r.description ? '：' + r.description : ''}`;
  w.status = 'rejected';
  w.hidden = false;
  w.offlineReason = reason;
  w.offlineAt = new Date().toISOString();
  saveWorks();
  r.status = '已处理';
  r.action = 'takedown';
  r.note = reason;
  r.handledAt = new Date().toISOString();
  saveReports();
  if (w.userId) {
    addNotice(w.userId, {
      kind: 'system',
      title: `「${w.title}」已被下架`,
      text: `原因：${reason}。修改内容后重新提交，审核通过即可恢复展示；如有异议可通过页面底部「意见建议」联系我们。`
    });
  }
  res.json({ ok: true });
});

// 私信投诉处理：没有作品可下架，动作是「关闭这段会话」——双方都不能再发，历史记录照常读到保留期满。
// 通知被举报方时不透露举报人是谁（这是私信，泄露举报人等于把人卖了）。
app.post('/api/admin/reports/:id/dm-close', requireAdmin, (req, res) => {
  const r = reports.find(x => x.id === req.params.id);
  if (!r || r.target !== 'dm') return res.status(404).json({ error: '投诉不存在' });
  const note = String((req.body && req.body.note) || '').trim().slice(0, 200);
  const reason = note || r.reason;
  const t = dmThreads.find(x => x.id === r.dmThreadId);
  if (t) {
    t.closed = true;
    t.closedAt = Date.now();
    t.closedReason = reason;
    saveDms();
  }
  r.status = '已处理';
  r.action = 'dm-close';
  r.note = reason;
  r.handledAt = new Date().toISOString();
  saveReports();
  if (r.peerId) {
    addNotice(r.peerId, {
      kind: 'system',
      title: '你的一条私信对话已被关闭',
      text: `原因：${reason}。这段对话不能再发新消息，之前的记录还在。如对处理有异议，可通过页面底部「意见建议」联系我们。`
    });
  }
  res.json({ ok: true, closed: !!t });
});

// 意见反馈管理（每条都带完整往来记录，后台直接在里面回复）
app.get('/api/admin/feedback', requireAdmin, (req, res) => {
  const list = feedback.slice().sort(fbSort).map(f => ({
    id: f.id,
    type: f.type,
    content: f.content,
    contact: f.contact || '',
    username: f.username || '',
    userId: f.userId || '',
    status: f.status,
    createdAt: f.createdAt,
    lastAt: fbLastAt(f),
    page: f.page || '',
    thread: fbThread(f),
    // 对方是否有账号：有账号才会推站内消息（游客只能等他回到「我的反馈」）
    canNotify: !!f.userId,
    // 有没有回信通道：改版前的老反馈既没账号也没本机凭证，回了对方也看不到
    canReply: !!(f.userId || f.token)
  }));
  // 后台看一眼就算读过（红点靠 status 待查看，不靠逐条未读）
  res.json(list);
});
app.post('/api/admin/feedback/:id/reply', requireAdmin, (req, res) => {
  const f = feedback.find(x => x.id === req.params.id);
  if (!f) return res.status(404).json({ error: '反馈不存在' });
  if (!f.userId && !f.token) return res.status(400).json({ error: '这条是改版前的老反馈，没有回信通道（可用联系方式直接联系）' });
  const text = String((req.body && req.body.text) || '').trim().slice(0, 500);
  if (!text) return res.status(400).json({ error: '回复内容不能为空' });
  const now = new Date().toISOString();
  fbThread(f).forEach(m => { if (m.from === 'user') m.read = true; });  // 回复即视为看过
  fbThread(f).push({ from: 'admin', fromName: '管理员', text, at: now, read: false });
  f.status = '已处理';
  f.lastAt = now;
  saveFeedback();
  if (f.userId) pushFeedbackNotice(f, text);
  res.json({ ok: true, thread: fbThread(f) });
});
app.post('/api/admin/feedback/:id/status', requireAdmin, (req, res) => {
  const f = feedback.find(x => x.id === req.params.id);
  if (!f) return res.status(404).json({ error: '反馈不存在' });
  f.status = req.body && req.body.status === '待查看' ? '待查看' : '已处理';
  saveFeedback();
  res.json({ ok: true });
});
app.delete('/api/admin/feedback/:id', requireAdmin, (req, res) => {
  const before = feedback.length;
  const gone = feedback.filter(x => x.id === req.params.id);
  feedback = feedback.filter(x => x.id !== req.params.id);
  if (feedback.length === before) return res.status(404).json({ error: '反馈不存在' });
  // 会话消息跟着删掉，免得铃铛里点进去是空壳
  if (gone.length) {
    const ids = new Set(gone.map(f => f.id));
    const keep = notices.filter(n => !ids.has(n.feedbackId));
    if (keep.length !== notices.length) { notices = keep; saveNotices(); }
  }
  saveFeedback();
  res.json({ ok: true });
});

// ================= 账号申诉（2026-11-20） =================
// 口径（和站长对齐过的）：IP / 设备 / 浏览器这类信号只当「参考快照」，不当判定依据——
//   匹配上了是加分、匹配不上不扣分（换手机 / 出差换网络 / 浏览器升级都会让真主对不上）。
// 真正扛冒领的是站内私密操作记忆（收藏了哪些、发过什么、注册方式），判定永远人工，不自动解封。
// 游客也能提（封禁了未必登得进来）；登录了自动带上账号，方便后台对上人。
// 提交时尽力把「账号名 / 个性地址 / 主页链接」解析成账号，后台详情里直接并排出用户档案。
// 同一账号 7 天只收一条（不管上次处理没处理）；同一 IP 24h 最多 3 条防刷。
// 回信通道：登录用户走站内信；游客靠留的联系方式。「补充材料 / 想聊」走页面底部意见建议。
const APPEAL_REPEAT_MS = 7 * 24 * 3600 * 1000;
// 账号解析：认 账号名 / 账号id / 个性地址 / 个性地址历史，也认直接贴过来的 /u/xxx 主页链接
function resolveAppealAccount(raw) {
  let name = String(raw || '').trim();
  const link = name.match(/\/u\/([A-Za-z0-9_-]+)/);   // 主页链接里抠出地址段
  if (link) name = link[1];
  name = name.replace(/^@/, '').trim();
  if (!name) return null;
  const low = name.toLowerCase();
  if (low.length > 64) return null;
  return users.find(u => (u.username || '').toLowerCase() === low)
    || users.find(u => u.id === name)
    || users.find(u => slugOf(u).toLowerCase() === low)
    || users.find(u => Array.isArray(u.slugHistory)
      && u.slugHistory.some(h => h.slug && String(h.slug).toLowerCase() === low))
    || null;
}
// 后台详情用的用户档案快照：注册方式 / IP（含归属地）/ 作品 / 收藏 / 灯火 / 微信绑定
// 只读展示，不写进用户档案；归属地用离线库现查（查不到留空，前端只显示 IP）。
async function appealProfileOf(u, submitIp) {
  const uw = works.filter(w => w.userId === u.id)
    .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  const favTitles = (Array.isArray(u.favs) ? u.favs : [])
    .map(id => works.find(w => w.id === id))
    .filter(Boolean)
    .slice(0, 10)
    .map(w => w.title);
  const [regPlace, lastPlace, submitPlace] = await Promise.all([
    u.regIpRaw ? ipPlaceOf(u.regIpRaw) : null,
    u.lastIp ? ipPlaceOf(u.lastIp) : null,
    submitIp ? ipPlaceOf(submitIp) : null
  ]);
  const placeOf = p => p ? (p.place || '') : '';
  return {
    username: u.username || '',
    name: displayNameOf(u.username),
    createdAt: u.createdAt || null,
    regFrom: u.regFrom || '',
    regIp: u.regIpRaw || '',
    regIpPlace: placeOf(regPlace),
    lastIp: u.lastIp || '',
    lastIpPlace: placeOf(lastPlace),
    lastIpAt: u.lastIpAt || null,
    lastClient: u.lastClient && u.lastClient.kind
      ? { kind: u.lastClient.kind, text: CLIENT_TEXT[u.lastClient.kind] || u.lastClient.kind, at: u.lastClient.at || null }
      : null,
    points: shareStatsOf(u.id).points,
    worksCount: uw.length,
    works: uw.slice(0, 10).map(w => ({ id: w.id, title: w.title, status: w.status || 'approved', hidden: !!w.hidden })),
    favsCount: Array.isArray(u.favs) ? u.favs.length : 0,
    favs: favTitles,
    wxBound: !!(u.wechat && (u.wechat.openid || u.wechat.unionid)),
    submitIpMatch: submitIp
      ? (submitIp === u.regIpRaw ? 'reg' : (submitIp === u.lastIp ? 'last' : 'none'))
      : '',
    submitIpPlace: placeOf(submitPlace)
  };
}
// 提交申诉（未登录可提）
app.post('/api/appeals', (req, res) => {
  const ip = clientIp(req);
  if (!rateLimit('appeal:ip:' + ip, 3, 24 * 3600 * 1000)) {
    return res.status(429).json({ error: '申诉提交太频繁了，一天最多 3 条，有补充材料可以通过「意见建议」说' });
  }
  const body = req.body || {};
  const me = currentUser(req);
  const account = String(body.account || '').trim().slice(0, 80);
  const contact = String(body.contact || '').trim().slice(0, 100);
  const content = String(body.content || '').trim();
  const workUrl = String(body.workUrl || '').trim().slice(0, 200);
  if (content.length < 20) return res.status(400).json({ error: '申诉理由太短了，至少 20 个字——写得越具体，越容易核对' });
  if (content.length > 2000) return res.status(400).json({ error: '内容太长了，2000 字以内' });
  // 提交了账号的：服务端先解析一遍；解析不到也收（可能只是手打错了），后台照样看得到原文。
  // 没填账号但登录了：默认就当申诉自己这个号。
  const u = resolveAppealAccount(account) || (!account && me ? me : null);
  if (u) {
    // 同一账号 7 天一条：不管上一次处理没处理，重复提只会把有用的那条顶没影
    const dup = appeals.find(a => a.userId && a.userId === u.id && (Date.now() - new Date(a.createdAt).getTime()) < APPEAL_REPEAT_MS);
    if (dup) return res.status(429).json({ error: '这个账号 7 天内已经提交过申诉了（提交于 ' + dup.createdAt.slice(0, 10) + '），等站长处理就好' });
  }
  if (!me && !contact) {
    return res.status(400).json({ error: '没登录的话，留一个联系方式（邮箱 / 微信 / QQ 都行），不然处理结果没法告诉你' });
  }
  const now = new Date().toISOString();
  appeals.push({
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
    account,                                        // 用户自己填的原文（可能打错）
    userId: u ? u.id : '',
    username: u ? u.username : '',
    contact,
    content,
    workUrl,
    // 参考快照：提交时的出口 IP 和 UA，后台和用户档案并排看，只当参考不当门槛
    ip,
    ua: String(req.headers['user-agent'] || '').slice(0, 200),
    fromUserId: me ? me.id : '',                    // 提交时登录的账号（可能不是申诉的那个号）
    status: '待查看',
    createdAt: now,
    handledAt: null
  });
  if (appeals.length > 500) appeals = appeals.slice(-500);
  saveAppeals();
  res.status(201).json({
    ok: true,
    message: me ? '收到啦，处理结果会通过站内消息告诉你'
      : '收到啦，处理结果会发到你留的联系方式',
    resolved: !!(u)
  });
});
// 后台：申诉列表（每条带用户档案快照）
app.get('/api/admin/appeals', requireAdmin, async (req, res) => {
  const list = [];
  for (const a of appeals.slice().sort((x, y) => new Date(y.createdAt) - new Date(x.createdAt))) {
    const u = (a.userId && users.find(x => x.id === a.userId)) || resolveAppealAccount(a.account);
    list.push({
      id: a.id,
      account: a.account || '',
      username: a.username || (u ? u.username : ''),
      resolved: !!u,
      contact: a.contact || '',
      content: a.content,
      workUrl: a.workUrl || '',
      ip: a.ip || '',
      ua: a.ua || '',
      fromUserId: a.fromUserId || '',
      fromName: a.fromUserId ? ((users.find(x => x.id === a.fromUserId) || {}).username || '') : '',
      status: a.status,
      createdAt: a.createdAt,
      handledAt: a.handledAt || null,
      profile: u ? await appealProfileOf(u, a.ip) : null
    });
  }
  res.json(list);
});
// 后台：改处理状态（只人工判，没有自动解封；解封 / 恢复作品去对应的既有页面操作）
app.post('/api/admin/appeals/:id/status', requireAdmin, (req, res) => {
  const a = appeals.find(x => x.id === req.params.id);
  if (!a) return res.status(404).json({ error: '申诉不存在' });
  a.status = req.body && req.body.status === '已处理' ? '已处理' : '待查看';
  a.handledAt = a.status === '已处理' ? new Date().toISOString() : null;
  saveAppeals();
  res.json({ ok: true });
});
app.delete('/api/admin/appeals/:id', requireAdmin, (req, res) => {
  const before = appeals.length;
  appeals = appeals.filter(x => x.id !== req.params.id);
  if (appeals.length === before) return res.status(404).json({ error: '申诉不存在' });
  saveAppeals();
  res.json({ ok: true });
});

// ================= 微信客服（小程序原生客服消息 → 落到本站后台） =================
// 两条链路并行，互不干扰：
//   ① 页面上的 <button open-type="contact">：用户进的是微信原生客服会话，消息在微信侧，
//      手机上用「小程序客服」回，本站不参与；
//   ② 小程序后台「开发管理 - 消息推送」把 URL 指到这里：用户每发一条消息，微信都会 POST
//      过来一份，本站落盘进 data/kf.json，后台「微信客服」页可以直接回复（走客服消息接口）。
// 配置项在 data/wechat-kf.json（不入库，首次载入自动生成随机值）：
//   { "token": "16 位随机串", "aesKey": "43 位随机串" }
// 把下面三样抄进小程序后台即可：URL = 本站 /api/wx/kf，Token、EncodingAESKey = 上面的值；
// 数据格式选 JSON、加解密方式选安全模式（明文模式也能收，只是签名只校验 signature）。
const KF_PATH = '/api/wx/kf';
const KF_CONF = (() => {
  const saved = readJSON('wechat-kf.json', null);
  if (saved && saved.token && saved.aesKey) {
    return { token: String(saved.token), aesKey: String(saved.aesKey) };
  }
  const conf = {
    token: crypto.randomBytes(8).toString('hex'),
    // EncodingAESKey 微信要求 43 位：32 字节 base64 去掉末尾的 '='
    aesKey: crypto.randomBytes(32).toString('base64').replace(/=+$/, '')
  };
  writeJSON('wechat-kf.json', conf);
  return conf;
})();
// 会话按 openid 存：一条会话 = 一个用户，msgs 里 from 区分谁说的
let kfThreads = readJSON('kf.json', null);
if (!kfThreads || typeof kfThreads !== 'object' || Array.isArray(kfThreads)) kfThreads = {};
function saveKf() { writeJSON('kf.json', kfThreads); }
function kfSha1(parts) {
  return crypto.createHash('sha1').update(parts.map(p => String(p == null ? '' : p)).sort().join('')).digest('hex');
}
// 会话最多留 300 个（按最后一条消息时间淘汰），单个会话最多留 200 条
function kfTrim() {
  const keys = Object.keys(kfThreads);
  if (keys.length <= 300) return;
  keys.sort((a, b) => new Date(kfThreads[b].lastAt || 0) - new Date(kfThreads[a].lastAt || 0));
  keys.slice(300).forEach(k => { delete kfThreads[k]; });
}
// 安全模式解密：AES-256-CBC，key = Base64(EncodingAESKey + '=')，iv = key 前 16 字节，
// 明文 = random(16B) + msg_len(4B，网络字节序) + msg + appid，PKCS#7 填充。
function kfDecrypt(encryptB64) {
  const key = Buffer.from(KF_CONF.aesKey + '=', 'base64');
  if (key.length !== 32) throw new Error('EncodingAESKey 长度不对，应为 43 位');
  const decipher = crypto.createDecipheriv('aes-256-cbc', key, key.slice(0, 16));
  decipher.setAutoPadding(false);          // 自己剥填充，微信用的 PKCS#7 和 node 默认实现一致但不能自动去
  let buf = Buffer.concat([decipher.update(Buffer.from(String(encryptB64), 'base64')), decipher.final()]);
  const pad = buf[buf.length - 1];
  if (pad > 0 && pad <= 32) buf = buf.slice(0, buf.length - pad);
  const msgLen = buf.readUInt32BE(16);
  const msg = buf.slice(20, 20 + msgLen).toString('utf8');
  const appId = buf.slice(20 + msgLen).toString('utf8');
  if (WECHAT_CONF.appId && appId && appId !== WECHAT_CONF.appId) throw new Error('appid 不匹配，可能不是本小程序的推送');
  return msg;
}
// 微信推的是扁平 XML（<xml><Key><![CDATA[v]]></Key>…</xml>），一层就够，不上解析库。
// 非 CDATA 分支只吃 [^<]*：否则外层 <xml> 会把整段吞成一个键，字段级就全没了。
function kfParseXml(xml) {
  const out = {};
  const re = /<([A-Za-z_]\w*)>\s*(?:<!\[CDATA\[([\s\S]*?)\]\]>|([^<]*))\s*<\/\1>/g;
  let m;
  while ((m = re.exec(String(xml || '')))) {
    if (m[1] === 'xml') continue;
    out[m[1]] = (m[2] != null ? m[2] : (m[3] || '')).trim();
  }
  return out;
}
// 验签 + 取消息体：失败抛错（调用方回 403），成功返回扁平对象
function kfReadPush(req) {
  const q = req.query || {};
  const body = (req.body && typeof req.body === 'object') ? req.body : kfParseXml(req.body);
  // 安全模式：body 只有一个 Encrypt，签名在 msg_signature 里（四参排序，不能拿 signature 验）
  if (body && body.Encrypt) {
    if (kfSha1([KF_CONF.token, q.timestamp, q.nonce, body.Encrypt]) !== String(q.msg_signature || '')) {
      throw new Error('msg_signature 校验失败');
    }
    let plain;
    try { plain = kfDecrypt(body.Encrypt); } catch (e) { throw new Error('解密失败：' + e.message); }
    try { return JSON.parse(plain); } catch { return kfParseXml(plain); }
  }
  // 明文 / 兼容模式：三参排序验 signature
  if (kfSha1([KF_CONF.token, q.timestamp, q.nonce]) !== String(q.signature || '')) {
    throw new Error('signature 校验失败');
  }
  return body || {};
}
// 原始流水另存一份按月 jsonl：后台只留最近 200 条，翻旧账靠这个
function kfLogRaw(m) {
  try {
    const dir = path.join(DATA_DIR, 'kf');
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, new Date().toISOString().slice(0, 7) + '.jsonl'), JSON.stringify(m) + '\n');
  } catch { /* 流水写不进去不能影响收消息 */ }
}
function kfRecord(m) {
  const openid = String((m && m.FromUserName) || '').trim();
  if (!/^[A-Za-z0-9_-]{10,64}$/.test(openid)) return;
  if (/^gh_/.test(openid)) return;   // gh_ 开头是系统/公众号侧的事件（审核结果等），不是用户，别建会话
  const type = String(m.MsgType || '');
  let text = '[' + (type || '未知') + ']';
  let url = '';
  if (type === 'text') text = String(m.Content || '').slice(0, 1000);
  else if (type === 'image') { text = '[图片]'; url = String(m.PicUrl || ''); }
  else if (type === 'miniprogrampage') text = '[小程序卡片] ' + String(m.Title || '');
  else if (type === 'event') {
    text = m.Event === 'user_enter_tempsession' ? '（进入了客服会话）' : '（' + String(m.Event || '事件') + '）';
  }
  const now = new Date().toISOString();
  const t = kfThreads[openid] || (kfThreads[openid] = { openid, msgs: [], unread: 0, lastAt: now });
  if (m.MsgId && t.lastMsgId === String(m.MsgId)) return;   // 微信超时重试：同一条只记一次
  t.lastMsgId = String(m.MsgId || '');
  t.msgs.push({ from: 'user', text, at: now, type, url });
  if (t.msgs.length > 200) t.msgs = t.msgs.slice(-200);
  t.unread = (t.unread || 0) + 1;
  t.lastAt = now;
  kfTrim();
  saveKf();
  kfLogRaw({ at: now, openid, type, text });
}
// 后台填进小程序后台的那个地址：反代后 req.protocol 靠 trust proxy 取 X-Forwarded-Proto，
// 也可以用 KF_PUBLIC_URL 写死（多域名/后端内网时更稳）
function kfPublicUrl(req) {
  if (process.env.KF_PUBLIC_URL) return String(process.env.KF_PUBLIC_URL).trim();
  return (req.protocol || 'https') + '://' + (req.get('host') || '') + KF_PATH;
}

// ① 小程序后台点「提交」时，微信先 GET 过来验地址：验签通过就原样回 echostr
app.get(KF_PATH, (req, res) => {
  const q = req.query || {};
  if (kfSha1([KF_CONF.token, q.timestamp, q.nonce]) !== String(q.signature || '')) {
    return res.status(403).type('text/plain').send('bad signature');
  }
  res.type('text/plain').send(String(q.echostr || ''));
});
// ② 用户发消息：微信 POST 过来。必须秒回，晚了用户侧会看到「该小程序提供的服务出现故障」，
//    所以先验签 → 立刻回 success → 再落盘（落盘失败只记日志，不能反悔已经回的包）。
app.post(KF_PATH, express.text({ type: (req) => !req.is('application/json'), limit: '1mb' }), (req, res) => {
  let msg;
  try { msg = kfReadPush(req); } catch (e) {
    logLine('error.log', 'kf push 被拒：' + errText(e));
    return res.status(403).type('text/plain').send('invalid');
  }
  res.type('text/plain').send('success');
  // xpay_* 事件（发货 / 代币 / 退款推送）与客服消息共用这个推送 URL，识别后分发
  if (msg && String(msg.MsgType || '') === 'event' && /^xpay_/i.test(String(msg.Event || ''))) {
    try { xpayHandlePushEvent(msg); } catch (e) { logLine('error.log', 'xpay push 处理失败：' + errText(e)); }
    return;
  }
  try { kfRecord(msg); } catch (e) { logLine('error.log', 'kf 落盘失败：' + errText(e)); }
});

// 后台：会话列表 + 消息推送配置（URL / Token / AESKey 直接抄到小程序后台）
app.get('/api/admin/kf', requireAdmin, (req, res) => {
  const list = Object.keys(kfThreads).map(k => kfThreads[k])
    .sort((a, b) => new Date(b.lastAt || 0) - new Date(a.lastAt || 0));
  let changed = 0;
  list.forEach(t => { if (t.unread) { t.unread = 0; changed++; } });   // 后台看一眼就算读过
  if (changed) saveKf();
  res.json({
    threads: list.map(t => ({ openid: t.openid, lastAt: t.lastAt, msgs: t.msgs || [] })),
    conf: {
      url: kfPublicUrl(req),
      token: KF_CONF.token,
      aesKey: KF_CONF.aesKey,
      appId: WECHAT_CONF.appId,
      mock: !!WECHAT_CONF.mock
    }
  });
});
// 后台回复：走官方客服消息接口。只在用户最后一次发消息后 48 小时内有效，过期微信直接拒（45015）
app.post('/api/admin/kf/:openid/reply', requireAdmin, async (req, res) => {
  const openid = String(req.params.openid || '');
  const text = String((req.body && req.body.text) || '').trim().slice(0, 500);
  if (!text) return res.status(400).json({ error: '回复内容不能为空' });
  const t = kfThreads[openid];
  if (!t) return res.status(404).json({ error: '没有这个会话（可能已被清理）' });
  try {
    if (!WECHAT_CONF.mock) {
      const token = await wechatAccessToken();
      const r = await fetch('https://api.weixin.qq.com/cgi-bin/message/custom/send?access_token=' + encodeURIComponent(token), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ touser: openid, msgtype: 'text', text: { content: text } }),
        signal: AbortSignal.timeout(15000)
      });
      const d = await r.json().catch(() => ({}));
      if (d && d.errcode) {
        const hint = d.errcode === 45015 ? '用户最后一次发消息已超过 48 小时，微信不允许再回复（等他再来找你）'
          : d.errcode === 45047 ? '客服消息下发条数已达上限，稍后再试'
          : (d.errmsg || '发送失败');
        return res.status(400).json({ error: hint, errcode: d.errcode });
      }
    }
  } catch (e) {
    return res.status(502).json({ error: '发送失败：' + e.message });
  }
  const now = new Date().toISOString();
  t.msgs.push({ from: 'admin', text, at: now, type: 'text' });
  if (t.msgs.length > 200) t.msgs = t.msgs.slice(-200);
  t.unread = 0;
  t.lastAt = now;
  saveKf();
  kfLogRaw({ at: now, openid, type: 'text', text, from: 'admin' });
  res.json({ ok: true, thread: { openid: t.openid, lastAt: t.lastAt, msgs: t.msgs } });
});
app.delete('/api/admin/kf/:openid', requireAdmin, (req, res) => {
  if (!kfThreads[req.params.openid]) return res.status(404).json({ error: '没有这个会话' });
  delete kfThreads[req.params.openid];
  saveKf();
  res.json({ ok: true });
});

// 分类管理
app.get('/api/admin/categories', requireAdmin, (req, res) => {
  const counts = {};
  works.forEach(w => catsOf(w).forEach(c => { counts[c] = (counts[c] || 0) + 1; }));
  res.json(orderedCategories().map(name => ({ name, count: counts[name] || 0 })));
});
app.post('/api/admin/categories/reorder', requireAdmin, (req, res) => {
  const names = Array.isArray(req.body && req.body.names) ? req.body.names.map(String) : null;
  if (!names) return res.status(400).json({ error: '缺少排序列表' });
  const known = new Set(categories);
  const next = names.filter(n => known.has(n));
  categories.forEach(c => { if (!next.includes(c)) next.push(c); }); // 漏掉的保持原相对顺序补到末尾
  categories = next;
  saveCategories();
  res.json(orderedCategories().map(name => ({ name })));
});
// 改名：作品里存的是分类名（category 单值 / categories 数组），不是 id，
// 所以改名必须把已发布作品的分类一起迁过去，否则那些作品会掉出这个分类。
app.post('/api/admin/categories/:name/rename', requireAdmin, (req, res) => {
  const oldName = decodeURIComponent(req.params.name);
  const name = String((req.body || {}).name || '').trim().slice(0, 20);
  if (!name) return res.status(400).json({ error: '分类名不能为空' });
  if (name === oldName) return res.json({ ok: true, categories: orderedCategories(), moved: 0 });
  const idx = categories.indexOf(oldName);
  if (idx === -1) return res.status(404).json({ error: '分类不存在' });
  if (categories.includes(name)) return res.status(400).json({ error: '已经有同名分类了；要并过去请用「合并」' });
  categories[idx] = name;   // 原位替换，顺序不变
  let moved = 0;
  works.forEach(w => {
    let hit = false;
    if (w.category === oldName) { w.category = name; hit = true; }
    if (Array.isArray(w.categories) && w.categories.includes(oldName)) {
      w.categories = w.categories.map(c => (c === oldName ? name : c));
      hit = true;
    }
    if (hit) moved++;
  });
  if (moved) saveWorks();
  saveCategories();
  res.json({ ok: true, categories: orderedCategories(), moved });
});
// 合并分类（2026-12-20 站长要求：组队减肥→运动健康、证件照→图片处理）：
// 改名撞上已有分类会被挡，所以单独给「合并」：把源分类的作品归到目标分类后，从分类列表里移除源。
// 作品的 category 单值指向源的一并改；categories 数组里的源换成目标并去重（不打乱原有顺序）。
// 只动分类字段，不删作品；源/目标任一不存在都拒绝，避免手滑把作品挂到不存在的分类上。
app.post('/api/admin/categories/merge', requireAdmin, (req, res) => {
  const b = req.body || {};
  const from = String(b.from || '').trim();
  const to = String(b.to || '').trim();
  if (!from || !to) return res.status(400).json({ error: '请填写要合并的分类和目标分类' });
  if (from === to) return res.status(400).json({ error: '不能合并到自己' });
  if (!categories.includes(from)) return res.status(404).json({ error: '要合并的分类不存在' });
  if (!categories.includes(to)) return res.status(404).json({ error: '目标分类不存在' });
  let moved = 0;
  works.forEach(w => {
    let hit = false;
    if (w.category === from) { w.category = to; hit = true; }
    if (Array.isArray(w.categories) && w.categories.includes(from)) {
      const next = [];
      w.categories.forEach(c => {
        const x = c === from ? to : c;
        if (x && !next.includes(x)) next.push(x);
      });
      w.categories = next;
      hit = true;
    }
    if (hit) { w.updatedAt = Date.now(); moved++; }
  });
  categories = categories.filter(c => c !== from);
  if (moved) saveWorks();
  saveCategories();
  res.json({ ok: true, from, to, moved, categories: orderedCategories() });
});
app.delete('/api/admin/categories/:name', requireAdmin, (req, res) => {
  const name = decodeURIComponent(req.params.name);
  const before = categories.length;
  categories = categories.filter(c => c !== name);
  if (categories.length === before) return res.status(404).json({ error: '分类不存在' });
  saveCategories();
  res.json({ ok: true, categories: orderedCategories() });
});

// 友情链接
// 公开接口只吐页脚要用的四样：名称 / 简介 / 链接 / 是否收进「更多」。
// friends 里现在还存着申请人留的联系方式、站内用户名、互链结果（后台审批用），
// 直接 res.json(friends) 会把这些一起送到前台源码里，所以这里白名单挑字段。
// more 在服务端算好：来量口径（refs）不对外吐，只给前端一个布尔值决定折叠位置。
app.get('/api/friends', (req, res) => {
  const { by30 } = friendRefStats();
  res.json(friends.map(f => ({
    name: f.name, desc: f.desc, url: f.url, more: friendGoesToMore(f, by30)
  })));
});

// 友链榜单（公开，2026-12-17 建，2026-12-18 站长改分组）：/friends 独立页用，按「来访人数」排名但绝不吐人数。
// 人数口径复用 friendRefStats 的 uv30（来源域名跨天去重访客）——这是友链真把人带进站的下限：
// 微信/App 内打开、复制粘贴、对方加 noreferrer 都统计不到，摆出来既偏低又不公平，还会诱导友链刷量。
// 2026-12-30 三组口径（站长定：近 30 天来访人数 ≥3 进热门）：
//   热门 = 近 30 天来访人数 >= 3「或」后台置顶（常住）；
//   最新 = 收录 30 天内（addedAt / appliedAt），只收最近 30 天的；
//   更多 = 其余链接，按来访人数降序。
// 顺序与互斥优先级：热门 > 最新 > 更多（刚上的若来访已 >=3 也算热门，符合「热门优先」；置顶老链不会是最新）。
// 只吐 group + hot/pinned/fresh 布尔给前端分组挂徽章；uv / by 次数一律不外露。数组顺序即排名。
const FRIEND_BOARD_NEW_MS = 30 * 24 * 60 * 60 * 1000;
const FRIEND_HOT_UV = 3;
app.get('/api/friends/board', (req, res) => {
  const { uv30 } = friendRefStats();
  const now = Date.now();
  const rows = friends.map(f => {
    const k = friendRefKey(f.url);
    const uv = k ? (uv30[k] || 0) : 0;
    const t = Date.parse((f && (f.addedAt || f.appliedAt)) || '') || 0;
    const fresh = !!t && (now - t < FRIEND_BOARD_NEW_MS);
    const hot = (uv >= FRIEND_HOT_UV) || !!f.pinned;
    return { f, uv, t, fresh, hot };
  });
  // 组内排序：热门按人数降序(置顶先)、新上按时间降序(越新越前)、更多按人数降序。
  const rank = (a, b) => a.groupRank - b.groupRank
    || (a.group === 'hot' ? (Number(!!b.f.pinned) - Number(!!a.f.pinned)) : 0)
    || (a.group === 'new' ? (b.t - a.t) : (b.uv - a.uv))
    || b.t - a.t || String(a.f.name).localeCompare(String(b.f.name));
  rows.forEach(r => { r.groupRank = r.hot ? 0 : (r.fresh ? 1 : 2); });
  rows.sort(rank);
  res.json(rows.map(r => ({
    name: r.f.name, desc: r.f.desc, url: r.f.url, icon: r.f.icon || '',
    group: r.hot ? 'hot' : (r.fresh ? 'new' : 'more'),
    hot: r.hot, pinned: !!r.f.pinned, fresh: r.fresh && !r.hot
  })));
});

// 造梦者书架（公开）：按创作者聚合访客数，纯访客降序。
// 口径与作者主页「访客」一致（各上线作品去重 UV 相加，人次口径）；
// 只剔匿名无主作品，站长与普通用户同口径；保留无站点账号的作者（小程序内建号）。公开数据只吐展示字段。
const CREATOR_BOARD_TTL = 5 * 60 * 1000;
// 2026-12-08：书架加时间周期（近 7 天 / 近 30 天 / 全部），三个周期各存一份缓存，
// 别让切周期时互相把「全部」那份挤掉。周期口径 = 作品在本窗口内上架，UV 也取同一窗口。
const CREATOR_PERIOD_DAYS = { week: 7, month: 30, all: 36500 };
let creatorBoardCache = {};
// 展示名兜底脱敏：昵称空着、账号名本身就是手机号时（确实有这样的老号），
// 别把整串号码摆到公开页面上；普通昵称原样返回。
function maskNamePhone(s) {
  const t = String(s || '');
  return /^1[3-9]\d{9}$/.test(t) ? t.slice(0, 3) + '****' + t.slice(-4) : t;
}
// 2026-12-12：创作者搜索复用全站搜索的拼音字典，中文、全拼、声母都能命中。
function creatorNameHit(raw, query) {
  const name = normSearchText(raw), q = normSearchText(query);
  if (!name || !q) return false;
  if (name.includes(q)) return true;
  if (!/^[a-z0-9]+$/.test(q)) return false;
  const units = unitsOf(name);
  if (q.length >= 2 && matchAbbr(units, q)) return true;
  return !!matchFull(units, q);
}
// 2026-12-16 创作者卡片改版：从作品分类/关键词/形态里提炼作者标签（最多 3 个），
// 分类权重最高（作者主阵地）、关键词次之、形态兜底；剔掉泛词/过长词/作者自己的名字，
// 也剔掉被已选标签包含的词（「AI」和「AI 绘画」不同时占两格）。
const CREATOR_TAG_SKIP = new Set(['免费', '工具', '作品', '应用', '软件', '其他', '整理', '记录', '网站', '效率', '生活助手', '效率工具']);
function pickCreatorTags(tagMap, name, loginName) {
  const out = [];
  const skip = v => !v || v.length < 2 || v.length > 8 || CREATOR_TAG_SKIP.has(v) || v === name || v === loginName;
  const list = Array.from(tagMap.entries())
    .filter(([t]) => !skip(t))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh'));
  for (const [t] of list) {
    if (out.length >= 3) break;
    if (out.some(o => o.includes(t) || t.includes(o))) continue;
    out.push(t);
  }
  return out;
}
function creatorBoardData(period = 'all', query = '') {
  const days = CREATOR_PERIOD_DAYS[period] || 36500;
  // 2026-12-12：站长也是普通用户，正常参与创作者榜；q 仅用于检索过滤。
  const q = String(query || '').trim().toLowerCase();
  const cacheKey = period + '|' + q;
  const cache = creatorBoardCache[cacheKey] || (creatorBoardCache[cacheKey] = { at: 0, data: null });
  if (cache.data && Date.now() - cache.at < CREATOR_BOARD_TTL) return cache.data;
  // 周 / 月榜按「窗口内的访客」算，不看作品是哪天上的：老作品这周有人看也算这周的活跃作者。
  // （早先按 createdAt 卡窗口，结果窗口内没人上架就是空榜，跟榜单语义也对不上。）
  // 下面的 uv 直接取 workPvUv(w.id, days) 的同窗口值，所以这里不需要再设起点。
  // 只剔「匿名」无主账号；站长是正常用户，不再按身份排除（2026-12-12 站长纠正）。
  const ownerNames = new Set(['匿名']);
  const usersById = new Map(users.map(u => [u.id, u]));
  const agg = new Map();
  for (const w of works) {
    if (w.anonymous === true || !isVisible(w)) continue;
    // 不再按 createdAt 卡窗口：老作品这周有人看，作者就该进这周的榜（uv 已按 days 取窗口值）。
    const u = usersById.get(w.userId);
    // 展示名必须走「昵称优先」（和作者页、作品卡一个口径）：账号名是登录用的，
    // 有人的账号名干脆就是手机号，之前直接拿 username 上墙，书架首屏就露了号码。
    const name = maskNamePhone((u && (u.nickname || u.username)) || w.author || '');
    const loginName = (u && u.username) || w.author || '';
    if (!name || ownerNames.has(loginName)) continue;      // 只剔匿名无主账号
    const uv = workPvUv(w.id, days).uv || 0;
    // 聚合键用 uid：昵称允许重名，按名字聚会把两个同昵称的人并成一行
    const key = w.userId ? 'u:' + w.userId : 'a:' + name;
    let row = agg.get(key);
    if (!row) {
      // cert：企业认证作者（站长人工核验营业执照后贴的 u.cert），书架卡片名字后面挂蓝V；
      // 只吐展示字段，不把整个 u 对象送到公开接口。
      row = {
        name, loginName, uid: w.userId || '', slug: slugOf(u), works: 0, uv: 0, likes: 0, favs: 0,
        cover: '', topUv: 0, topTitle: '',
        bio: u && u.bio ? String(u.bio).trim().slice(0, 140) : '',   // 作者主页写的个人介绍，没写就空（前台兜一句）
        _tags: new Map(),                                           // 内部标签计分表，输出前转成 tags 数组
        _works: [],                                                 // 2026-12-16：卡面要列一两件高赞作品（纯文字可点），输出前按赞取前 2
        topId: '',
        cert: u && u.cert && u.cert.subject
          ? { subject: String(u.cert.subject), at: u.cert.at || '' } : null
      };
      agg.set(key, row);
    }
    row.works++;
    row.uv += uv;
    row.likes += (w.likes || 0);
    row.favs += (w.favs || 0);
    // 2026-12-16：记下这件作品的文字信息，卡面底部列高赞作品用
    { const wt = String(w.titleName || w.title || '').trim();
      if (w.id && wt) row._works.push({ id: String(w.id), title: wt, likes: w.likes || 0, uv }); }
    // 2026-12-16：顺带累计这位作者的标签分（分类 3 分、关键词 1 分、作品形态 0.6 分）
    for (const c of (Array.isArray(w.categories) && w.categories.length ? w.categories : (w.category ? [w.category] : []))) {
      const t = String(c || '').trim(); if (t) row._tags.set(t, (row._tags.get(t) || 0) + 3);
    }
    for (const k of (Array.isArray(w.keywords) ? w.keywords : [])) {
      const t = String(k || '').trim(); if (t) row._tags.set(t, (row._tags.get(t) || 0) + 1);
    }
    for (const p of (Array.isArray(w.types) && w.types.length ? w.types : (w.type ? [w.type] : []))) {
      const t = String(p || '').trim(); if (t) row._tags.set(t, (row._tags.get(t) || 0) + 0.6);
    }
    // 单件最佳：这位作者访客数最高的一件作品（「按单件作品访客排名」的依据）
    if (uv > row.topUv) { row.topUv = uv; row.topTitle = w.title || ''; row.topId = w.id ? String(w.id) : ''; }
    const cover = w.thumb || w.image || '';
    if (cover && !row.cover) row.cover = cover;            // 代表作封面：取第一件有图的作品
  }
  const rows = Array.from(agg.values())
    .filter(r => r.uv > 0 &&
      (!q || creatorNameHit(r.name, q) || creatorNameHit(r.loginName, q)))
    .sort((a, b) => b.uv - a.uv)
    .map(r => ({
      name: r.name,
      uid: r.uid || '',
      path: r.uid ? '/u/' + (r.slug || r.uid) : '',
      works: r.works,
      uv: r.uv,
      topUv: r.topUv,
      topTitle: r.topTitle,
      likes: r.likes,
      favs: r.favs,
      cover: r.cover,
      followers: r.uid ? followerCount(r.uid) : 0,         // 卡片上的关注按钮要显示粉丝数
      avatar: r.uid ? avatarUrlOf(usersById.get(r.uid)) : '',
      bio: r.bio || '',
      tags: pickCreatorTags(r._tags, r.name, r.loginName),
      // 2026-12-16：卡面高赞作品（最多 2 件；同赞按访客多的在前），只吐卡面要用的字段
      worksTop: r._works.slice().sort((a, b) => b.likes - a.likes || b.uv - a.uv).slice(0, 2)
        .map(x => ({ id: x.id, title: x.title, likes: x.likes })),
      topId: r.topId || '',
      cert: r.cert
    }));
  creatorBoardCache[cacheKey] = { at: Date.now(), data: rows };
  return rows;
}
app.get('/api/creators', (req, res) => {
  const period = Object.prototype.hasOwnProperty.call(CREATOR_PERIOD_DAYS, req.query.period) ? req.query.period : 'all';
  const rows = creatorBoardData(period, req.query.q);
  // 2026-12-23：by=top（单件作品访客榜）在服务端按 topUv 降序，与前端 crSorted() 同口径，
  // 保证分页切片就是全榜该维度名次，而不是「总访客前 36 里再重排」。
  if (req.query.by === 'top') rows.sort((a, b) => (b.topUv || 0) - (a.topUv || 0) || (b.uv || 0) - (a.uv || 0));
  // 2026-12-23：服务端真分页（原全量 658 行 272KB，前端 12/页假分页）。
  // 默认一次 36 条（3 页卡片），翻到未加载页时前端再按需拉；pageSize=all 兼容老调用。
  const rawSize = String(req.query.pageSize || '');
  const page = Math.max(1, parseInt(req.query.page) || 1);
  const pageSize = rawSize === 'all' ? Number.MAX_SAFE_INTEGER : Math.min(60, Math.max(1, parseInt(rawSize) || 36));
  const total = rows.length;
  // 概览高亮区（位创作者 / 件作品 / 总访客）按全榜汇总下发，翻页不改数字
  const works = rows.reduce((n, r) => n + (Number(r.works) || 0), 0);
  const uv = rows.reduce((n, r) => n + (Number(r.uv) || 0), 0);
  res.json({
    total, period, page, pageSize, hasMore: page * pageSize < total, works, uv,
    creators: rows.slice((page - 1) * pageSize, page * pageSize)
  });
});

// 造梦者书架「企业认证」tab（公开）：两类企业主体产品合并展示，都是作品库里的普通作品——
//   1) 后台贴了 u.cert.subject 的认证作者发布的作品；
//   2) tools.json 里勾了「企业认证」的产品（syncCertToolWorks 已同步成作品）。
// 两边都从作品库现算：后台贴认证 / 加产品即时生效，详情页统一走站内 /w/<id>，
// 也都能在榜单和随便逛逛里被逛到；这里只负责「集中看一眼」，不是另一个流量池。
app.get('/api/cert-products', (req, res) => {
  // 归属优先认 userId（展示名 nickname 可能跟账号名不一样），老数据没绑 id 时再按作者名找
  const certById = new Map(users.filter(u => u && u.cert && u.cert.subject).map(u => [u.id, u.cert]));
  // 2026-11-26：注册有佣金（CPA / CPA+CPS）的企业产品排前面，组内仍按最新在前；
  // 跟后台「只看注册有佣金」、限时任务同一个佣金口径。佣金状态只用来排序，不下发前台。
  const isCpa = w => w.commissionType === 'CPA' || w.commissionType === 'mixed';
  const items = byNewest(publicWorks(req).filter(w =>
    w.certProduct === true || certById.has(w.userId) || !!certOfUser(w.author))).map(w => {
    const cert = w.certProduct
      ? { subject: w.certSubject || w.author || '', at: w.certAt || '' }
      : (certById.get(w.userId) || certOfUser(w.author) || {});
    return {
      _cpa: isCpa(w),
      id: String(w.id || ''),
      kind: 'work',
      name: String(w.titleName || w.title || ''),
      desc: String(w.titleTag || w.cardDesc || ''),
      cover: String(w.thumb || ''),
      path: '/w/' + encodeURIComponent(w.id),
      subject: String(cert.subject || ''),
      at: String(cert.at || ''),
      author: String(displayNameOf(w.author) || w.author || '')
    };
  }).filter(t => t.name && t.subject);
  // 稳定排序：有佣金的提权到前面，无佣金的保持原来的最新顺序
  items.sort((a, b) => (b._cpa ? 1 : 0) - (a._cpa ? 1 : 0));
  items.forEach(t => delete t._cpa);
  res.json({ total: items.length, items });
});

// 造梦者书架「GitHub Star」榜（公开）：只收录投稿到本站、标记开源、star≥50 的作品。
// 2026-12-07 站长拍板从 100 下调到 50，并把清单补全到 39 件（原先只有 12 件 >100），
// 清单自带展示字段，所以本地旧作品库缺件也能照常显示；服务端只做一件事：能查到的作品若已下架（!isVisible）就剔掉。
// star 数字每天自动核对一次——只改 star 与快照时间，不自动增删作品；
// GitHub 匿名接口 60 次/小时，39 个仓库一天 39 次，不影响页面响应。
const STAR_PICKS_FILE = path.join(__dirname, 'content', 'github-star-picks.json');
let starPicksCache = { at: 0, data: null };

// 仓库活跃度缓存（2026-12-07）：{ '<workId>': { pushedAt, at } }，单独存，不碰 works.json。
// 只在每天核对 star 时顺带写入（同一 GitHub 请求的 pushed_at，零额外请求），
// 作品库里没进 star 清单的开源件回落到 updatedAt。读接口只查内存，不读盘。
const REPO_ACTIVITY_FILE = path.join(__dirname, 'data', 'repo-activity.json');
const repoActivity = (() => {
  try { const raw = JSON.parse(fs.readFileSync(REPO_ACTIVITY_FILE, 'utf8')); return raw && typeof raw === 'object' ? raw : {}; }
  catch { return {}; }
})();
let repoActivitySaveTimer = null;
function scheduleRepoActivitySave() {
  if (repoActivitySaveTimer) return;
  repoActivitySaveTimer = setTimeout(() => {
    repoActivitySaveTimer = null;
    try {
      const tmp = REPO_ACTIVITY_FILE + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(repoActivity, null, 2) + '\n', 'utf8');
      fs.renameSync(tmp, REPO_ACTIVITY_FILE);   // 原子替换
    } catch (e) { /* 缓存写失败不影响主流程，下次核对再写 */ }
  }, 2000);
}
// 作品的「最近有动静」时间：优先 GitHub pushed_at（真代码更新），否则作品 updatedAt。
function lastActivityOf(w) {
  const rec = repoActivity[String(w.id || '')];
  if (rec && rec.pushedAt && !Number.isNaN(Date.parse(rec.pushedAt))) return rec.pushedAt;
  return w.updatedAt || w.createdAt || '';
}
function githubStarPicks() {
  if (starPicksCache.data && Date.now() - starPicksCache.at < 5 * 60 * 1000) return starPicksCache.data;
  let picks;
  try {
    picks = JSON.parse(fs.readFileSync(STAR_PICKS_FILE, 'utf8'));
  } catch { starPicksCache = { at: 0, data: { at: '', items: [] } }; return starPicksCache.data; }
  const byId = new Map(works.map(w => [w.id, w]));
  const usersById = new Map(users.map(u => [u.id, u]));
  const ownerNames = new Set((siteOwners || []).concat(['匿名']));  // 跟作者榜同口径：站长/匿名账号不给关注
  const items = (Array.isArray(picks.items) ? picks.items : [])
    .filter(p => p && p.id && Number(p.star) >= 50)
    .filter(p => { const w = byId.get(p.id); return !w || isVisible(w); })
    .sort((a, b) => Number(b.star) - Number(a.star))
    .map(p => {
      // 可关注的作者：快照里的作品能在本地库查到、实名投稿、作者账号存在且不是站长/「匿名」账号。
      // 只给这些出关注按钮（前端 crFollowBtnHtml 见 uid 才渲染）；匿名投稿、无账号的照常显示但不给关注。
      const w = byId.get(p.id);
      let uid = '', followers = 0;
      if (w && w.userId && w.anonymous !== true) {
        const u = usersById.get(w.userId);
        if (u && !ownerNames.has(u.username)) {
          uid = w.userId;
          followers = followerCount(uid);
        }
      }
      return {
        id: p.id,
        title: String(p.title || ''),
        author: String(p.author || ''),
        thumb: String(p.thumb || p.image || ''),
        image: String(p.image || p.thumb || ''),
        link: String(p.link || ''),
        repo: String(p.repo || ''),
        star: Number(p.star),
        uid,
        followers,
        url: '/w/' + encodeURIComponent(p.id)
      };
    });
  const out = { at: String(picks.at || ''), note: String(picks.note || ''), items };
  starPicksCache = { at: Date.now(), data: out };
  return out;
}
app.get('/api/github-stars', (req, res) => res.json(githubStarPicks()));

// 每天自动核对一次 star：复用上面 fetchGithubRepo 的 4 秒超时与可选 token。
// 2026-12-07 清单扩到 39 件后放宽「数据截至」推进条件：只要 80% 以上仓库查到就推进，
// 否则一个 404 / 改名仓库会让日期永远停在老那天；失败的仓库仍留旧数字，榜单不会清空。
const STAR_PICKS_REFRESH_MS = Math.max(60 * 60e3, Number(process.env.STAR_PICKS_REFRESH_MS) || 24 * 3600e3);
let starPicksLastTry = 0, starPicksRefreshing = false;
async function refreshGithubStarPicks() {
  if (starPicksRefreshing) return;
  starPicksRefreshing = true;
  starPicksLastTry = Date.now();
  try {
    const raw = JSON.parse(fs.readFileSync(STAR_PICKS_FILE, 'utf8'));
    const items = Array.isArray(raw.items) ? raw.items : [];
    let ok = 0, fail = 0, changed = false;
    for (const p of items) {
      if (!p || !p.repo) { fail++; continue; }
      const r = await fetchGithubRepo(p.repo);
      if (r && r.exists !== false && Number.isFinite(r.stars)) {
        if (Number(p.star) !== r.stars) { p.star = r.stars; changed = true; }
        // 活跃度：同一请求的 pushed_at 落到独立缓存，不碰 works.json（作品数据改动一律走 API）。
        if (p.id && r.pushedAt) {
          repoActivity[String(p.id)] = { pushedAt: r.pushedAt, at: new Date().toISOString() };
          scheduleRepoActivitySave();
        }
        ok++;
      } else {
        // 404 / 限流 / 超时：留旧数字，不在第三方故障时把榜单数字抹掉。
        fail++;
      }
    }
    if (!ok) { console.warn('[star-picks] 本轮没查到任何 star，保留旧快照'); return; }
    const today = new Date().toISOString().slice(0, 10);
    // 多数成功就推进快照时间（39 件里偶尔 1~2 件 404 是常态）；失败的旧数字照留。
    if (fail === 0 || ok >= Math.ceil(items.length * 0.8)) raw.at = new Date().toISOString();
    if (changed || String(raw.at || '').slice(0, 10) !== today) {
      const tmp = STAR_PICKS_FILE + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(raw, null, 2) + '\n', 'utf8');
      fs.renameSync(tmp, STAR_PICKS_FILE);   // 原子替换，接口不会读到半截 JSON
      starPicksCache.at = 0;                // 立刻让公开接口吃到新数字，不用等 5 分钟缓存
    }
    console.log(`[star-picks] 核对 ${ok} 个仓库${changed ? '，star 有更新' : ''}${fail ? `，${fail} 个失败留旧值` : ''}`);
  } catch (e) {
    console.warn('[star-picks] 刷新失败:', e.message);
  } finally {
    starPicksRefreshing = false;
  }
}
// 启动 1 分钟后先追一次（老快照隔天就能更新）；之后每小时检查一次，满 24 小时才真正请求 GitHub。
// 用「上次尝试」而不是「上次成功」算间隔：GitHub 挂了也不会每小时重试一圈。
setTimeout(() => { refreshGithubStarPicks().catch(() => {}); }, 60e3).unref();
setInterval(() => {
  if (Date.now() - starPicksLastTry < STAR_PICKS_REFRESH_MS) return;
  refreshGithubStarPicks().catch(() => {});
}, 60 * 60e3).unref();

// 后台列表顺手带上友链来量：一眼看出哪条友链真有人点、哪条挂了没人来。
// 只在后台接口加字段，公开的 /api/friends 保持原样 —— 来量数据不外露。
app.get('/api/admin/friends', requireAdmin, (req, res) => {
  const { by7, by30, uv7, uv30 } = friendRefStats();
  res.json(friends.map(f => {
    const k = friendRefKey(f.url);
    return Object.assign({}, f, {
      ref7: k ? (by7[k] || 0) : 0,
      ref30: k ? (by30[k] || 0) : 0,
      uv30: k ? (uv30[k] || 0) : 0,
      uv7: k ? (uv7[k] || 0) : 0,
      more: friendGoesToMore(f, by30)
    });
  }));
});
app.post('/api/admin/friends', requireAdmin, (req, res) => {
  const name = String((req.body || {}).name || '').trim();
  const desc = String((req.body || {}).desc || '').trim();
  const url = String((req.body || {}).url || '').trim();
  if (!name || name.length > 20) return res.status(400).json({ error: '名称需 1-20 字' });
  if (desc.length > FRIEND_DESC_MAX) return res.status(400).json({ error: `简介最多 ${FRIEND_DESC_MAX} 字` });
  if (!/^https?:\/\/.+/i.test(url)) return res.status(400).json({ error: '链接需以 http(s):// 开头' });
  if (url.length > 500) return res.status(400).json({ error: '链接过长' });
  if (friends.length >= FRIEND_MAX) return res.status(400).json({ error: `友情链接最多 ${FRIEND_MAX} 条` });
  if (friends.some(f => f.url === url)) return res.status(400).json({ error: '该链接已存在' });
  // addedAt：页脚隐藏闸按收录时间算。老友链没这个字段，按已满 10 天处理。
  // pinned：新增时就能勾「始终展示」，日后即使没来量也不隐藏
  const pinned = !!(req.body || {}).pinned;
  const fresh = { name, desc, url, addedAt: new Date().toISOString(), pinned };
  friends.push(fresh);
  saveFriends();
  res.status(201).json({ ok: true });
  ensureFriendIcon(fresh).catch(() => {});   // 异步抓图标，抓到自己写回，不阻塞后台保存
});
app.post('/api/admin/friends/reorder', requireAdmin, (req, res) => {
  const urls = Array.isArray(req.body && req.body.urls) ? req.body.urls.map(String) : null;
  if (!urls) return res.status(400).json({ error: '缺少排序列表' });
  const known = new Map(friends.map(f => [f.url, f]));
  const next = urls.map(u => known.get(u)).filter(Boolean);
  if (next.length !== friends.length) return res.status(400).json({ error: '顺序数据不完整，请刷新后重试' });
  friends = next;
  saveFriends();
  res.json({ ok: true });
});
app.post('/api/admin/friends/delete', requireAdmin, (req, res) => {
  const url = String((req.body || {}).url || '');
  const i = friends.findIndex(f => f.url === url);
  if (i === -1) return res.status(404).json({ error: '链接不存在' });
  friends.splice(i, 1);
  saveFriends();
  res.json({ ok: true });
});
// 编辑友链：旧链接当主键，原地替换（保持排序位置不变）
app.post('/api/admin/friends/update', requireAdmin, (req, res) => {
  const body = req.body || {};
  const oldUrl = String(body.oldUrl || '').trim();
  const name = String(body.name || '').trim();
  const desc = String(body.desc || '').trim();
  const url = String(body.url || '').trim();
  const i = friends.findIndex(f => f.url === oldUrl);
  if (i === -1) return res.status(404).json({ error: '链接不存在，请刷新后重试' });
  if (!name || name.length > 20) return res.status(400).json({ error: '名称需 1-20 字' });
  if (desc.length > FRIEND_DESC_MAX) return res.status(400).json({ error: `简介最多 ${FRIEND_DESC_MAX} 字` });
  if (!/^https?:\/\/.+/i.test(url)) return res.status(400).json({ error: '链接需以 http(s):// 开头' });
  if (url.length > 500) return res.status(400).json({ error: '链接过长' });
  if (url !== oldUrl && friends.some((f, k) => k !== i && f.url === url)) return res.status(400).json({ error: '该链接已存在' });
  const cur = friends[i];
  // 联系方式：只有请求里带了 contact 才动它（老友链是手动加的、根本没有这个字段，
  // 不能因为编辑一次名称就把别人留的邮箱顺手清空；想清空就传空串）
  const hasContact = Object.prototype.hasOwnProperty.call(body, 'contact');
  const contact = String(body.contact || '').trim().slice(0, 100);
  // pinned：站长勾选「始终展示」后，即使收录满 10 天没来量也留在页脚。请求里没带就不动它。
  const hasPinned = Object.prototype.hasOwnProperty.call(body, 'pinned');
  const pinned = hasPinned ? !!body.pinned : !!cur.pinned;
  if (cur.name === name && cur.url === url && String(cur.desc || '') === desc && pinned === !!cur.pinned && (!hasContact || String(cur.contact || '') === contact)) return res.json({ ok: true });   // 没改动，直接放过
  const urlChanged = url !== cur.url;
  const next = Object.assign({}, cur, { name, desc, url, pinned });
  if (urlChanged) delete next.icon;   // 网址换了旧图标就对不上了，先清掉再重抓
  if (hasContact) { if (contact) next.contact = contact; else delete next.contact; }
  friends[i] = next;   // 保留未来可能加的额外字段
  saveFriends();
  res.json({ ok: true });
  if (urlChanged) ensureFriendIcon(next).catch(() => {});   // 异步重抓新网址的图标
});

// ---------- 推广清单（2026-11-17，整栏站长专属）----------
// 后台「推广」栏的四个字段：产品名字 / 访问地址 / 账号 / 备注。只存后台，不上前台、不进小程序。
// 接口全挂 requireOwner：名单管理员即使被错授了 promote 模块也进不来；前端菜单也是 ownerOnly。
function promoFields(body, partial) {
  const b = body || {};
  const name = String(b.name || '').trim();
  const url = String(b.url || '').trim();
  const account = String(b.account || '').trim();
  const note = String(b.note || '').trim();
  const verify = String(b.verify || '').trim();
  if (!partial || b.name !== undefined || b.url !== undefined) {
    if (!name) return { error: '产品名字不能为空' };
    if (!url) return { error: '访问地址不能为空' };
  }
  if (name.length > PROMO_NAME_MAX) return { error: `产品名字最多 ${PROMO_NAME_MAX} 字` };
  if (url.length > PROMO_URL_MAX) return { error: `访问地址过长（最多 ${PROMO_URL_MAX} 字）` };
  if (url && !/^https?:\/\/\S+$/i.test(url)) return { error: '访问地址需以 http(s):// 开头' };
  if (account.length > PROMO_ACCOUNT_MAX) return { error: `账号最多 ${PROMO_ACCOUNT_MAX} 字` };
  if (note.length > PROMO_NOTE_MAX) return { error: `备注最多 ${PROMO_NOTE_MAX} 字` };
  if (!PROMO_VERIFY.includes(verify)) return { error: '认证只能是：待确认 / 个人可申请 / 需企业认证' };
  return { name, url, account, note, verify };
}
app.get('/api/admin/promotions', requireOwner, (req, res) => res.json(promotions));
// 邀请/返佣链接产品登记册（2026-11-20）：只给站长看，前台与小程序都不暴露。
// 登记册是「这批产品散落在作品库/推广清单/工具卡/专题页」的索引；前台状态以当前作品库为准，
// 后台改了上下架或本地待发上线后，这里立刻跟着变，不用回头改登记册。
app.get('/api/admin/invite-products', requireOwner, (req, res) => {
  let data = null;
  try { data = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'invite-products.json'), 'utf-8')); } catch { /* 没登记册就当空 */ }
  const items = Array.isArray(data && data.items) ? data.items : [];
  const out = items.map(it => {
    const w = it && it.workId ? works.find(x => x && x.id === it.workId) : null;
    return Object.assign({}, it, {
      workFound: !!w,
      workLive: !!(w && isVisible(w)),
      workHidden: !!(w && w.hidden)
    });
  });
  res.json({ updatedAt: (data && data.updatedAt) || '', items: out });
});
// 后台「邀请链接产品」页点编辑 → 走作品编辑器保存 → 这里把登记册的名称/链接/账号/状态从作品同步回来，
// 免得后台页显示的还是旧字段。登记册本身只是索引，数据源以作品库为准。
app.post('/api/admin/invite-products/sync', requireOwner, (req, res) => {
  const id = String((req.body || {}).id || '');
  let data;
  try { data = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'invite-products.json'), 'utf-8')); }
  catch { return res.status(404).json({ error: '登记册不存在' }); }
  const items = Array.isArray(data && data.items) ? data.items : [];
  const i = items.findIndex(x => x && x.id === id);
  if (i < 0) return res.status(404).json({ error: '这条登记不存在' });
  const w = items[i].workId ? works.find(x => x && x.id === items[i].workId) : null;
  if (!w) return res.status(404).json({ error: '这条还没有对应作品，先在作品库建一件' });
  const cur = items[i];
  const next = Object.assign({}, cur, {
    name: w.titleName || w.title || cur.name,
    link: w.link || cur.link,
    account: w.author || cur.account,
    visibility: (w.hidden || w.status === 'rejected') ? '前台隐藏（hidden）' : '前台在架'
  });
  if (JSON.stringify(cur) !== JSON.stringify(next)) {
    items[i] = next;
    data.updatedAt = new Date().toISOString();
    fs.writeFileSync(path.join(DATA_DIR, 'invite-products.json'), JSON.stringify(data, null, 2) + '\n');
  }
  res.json({ ok: true, item: next });
});
app.post('/api/admin/promotions', requireOwner, (req, res) => {
  const f = promoFields(req.body || {});
  if (f.error) return res.status(400).json({ error: f.error });
  if (promotions.length >= PROMO_MAX) return res.status(400).json({ error: `推广清单最多 ${PROMO_MAX} 条` });
  const now = new Date().toISOString();
  const item = {
    id: 'pm-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    name: f.name, url: f.url, account: f.account, note: f.note, verify: f.verify,
    createdAt: now, updatedAt: ''
  };
  promotions.push(item);
  savePromotions();
  res.status(201).json({ ok: true, item });
});
app.post('/api/admin/promotions/update', requireOwner, (req, res) => {
  const id = String((req.body || {}).id || '');
  const i = promotions.findIndex(p => p.id === id);
  if (i < 0) return res.status(404).json({ error: '这条推广不存在，刷新后重试' });
  const f = promoFields(req.body || {});
  if (f.error) return res.status(400).json({ error: f.error });
  const cur = promotions[i];
  if (cur.name === f.name && cur.url === f.url && cur.account === f.account && cur.note === f.note && String(cur.verify || '') === f.verify) {
    return res.json({ ok: true, item: cur });
  }
  const item = Object.assign({}, cur, f, { updatedAt: new Date().toISOString() });
  promotions[i] = item;
  savePromotions();
  res.json({ ok: true, item });
});
app.post('/api/admin/promotions/delete', requireOwner, (req, res) => {
  const id = String((req.body || {}).id || '');
  const i = promotions.findIndex(p => p.id === id);
  if (i < 0) return res.status(404).json({ error: '这条推广不存在，刷新后重试' });
  const [item] = promotions.splice(i, 1);
  savePromotions();
  res.json({ ok: true, item });
});

// ---------- 友链申请：访客前台提交，站长在「友情链接」tab 审批 ----------
// 查重用归一后的 url（协议尾斜杠大小写都抹平），入库保留用户原始写法
function normFriendUrl(u) {
  return String(u || '').trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '').toLowerCase();
}
// 名称自动解析要抓对方网页，先拦内网/环回地址（防 SSRF：不能拿自己的服务器去探内网）
function isPrivateHost(h) {
  // 2026-12-28 安全审计：URL.hostname 对 IPv6 带方括号（[::1]、[::ffff:7f00:1]），
  // 原判定漏掉 IPv6 环回与 IPv4-mapped IPv6，可能绕过 /api/favicon 等抓取入口的内网闸。
  const s = String(h || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!s) return true;
  if (s === 'localhost' || s.endsWith('.localhost') || s.endsWith('.local') || s.endsWith('.internal')) return true;
  if (/^(?:10|127)\.\d|^0\.\d|^169\.254\.\d|^192\.168\.\d|^172\.(?:1[6-9]|2\d|3[01])\.\d/.test(s)) return true;
  if (s === '::1' || s === '::' || s.startsWith('::ffff:') || s.startsWith('fc') || s.startsWith('fd') || s.startsWith('fe80')) return true;
  return false;
}
// title 常是「站名 - 描述」：分隔符两侧带空格的才砍尾巴（「XX-Studio」这种站名内的连字符不动）
function titleToName(raw) {
  let t = String(raw || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  const m = t.match(/^(.{2,}?)\s+[-–—|·»]\s+\S/);
  if (m) t = m[1].trim();
  return t.slice(0, 20);
}
// 抓对方首页：只抓公网 http(s)、只收 HTML、最多前 100KB。任何一步失败返回空串，
// 调用方自己兜底 —— 抓不到不能把申请卡死。
async function fetchHomeHtml(url) {
  let host = '';
  try { host = new URL(url).hostname; } catch { return ''; }
  if (isPrivateHost(host)) return '';
  try {
    const r = await fetch(url, {
      signal: AbortSignal.timeout(5000),
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; DreamCaseFriendBot/1.0; +' + SITE_ORIGIN_DEFAULT + ')', 'Accept': 'text/html' },
      redirect: 'follow'
    });
    if (!/text\/html/i.test(String(r.headers.get('content-type') || ''))) return '';
    return (await r.text()).slice(0, 100000);
  } catch { return ''; }
}
// 抓对方首页 <title> 当网站名（申请者只填网址，名称自己解析）
async function resolveSiteName(url) {
  const html = await fetchHomeHtml(url);
  if (!html) return '';
  const m = html.match(/<title[^>]*>([\s\S]{0,300}?)<\/title>/i);
  return m ? titleToName(m[1]) : '';
}

// ---------- 友链 icon（2026-12-18 站长要求「抓一下友链的icon」）----------
// 为什么抓下来存本地：友链卡片过去用首字母色块，分不清谁是谁；用第三方 favicon 服务
// 既泄露访客来源又受对方可用性影响，这里服务端抓对方站点图标、压成站内 webp，稳定可控。
// 抓取复用 fetchHomeHtml 的公网/内网闸（isPrivateHost），图标地址再单独过一遍防 SSRF。
const FRIEND_ICON_MAX = 2 * 1024 * 1024;
function parseFriendIconUrl(html, homeUrl) {
  let best = '';
  const re = /<link\b[^>]*>/gi;
  let m;
  while ((m = re.exec(html))) {
    const tag = m[0];
    const relM = tag.match(/\brel\s*=\s*["']?([^"'\s>]+)/i);
    const hrefM = tag.match(/\bhref\s*=\s*["']([^"']+)["']/i) || tag.match(/\bhref\s*=\s*([^\s>]+)/i);
    if (!relM || !/\bicon\b/i.test(relM[1]) || !hrefM) continue;   // 只认 rel 含 icon 的（含 shortcut/apple-touch）
    try {
      const abs = new URL(hrefM[1].trim(), homeUrl).toString();
      if (!/^https?:$/.test(new URL(abs).protocol)) continue;
      // apple-touch-icon 通常更清晰，p 优先；png/webp/svg 次之；ico 兜底记下第一个
      if (/apple-touch/i.test(relM[1]) || /\.(png|webp|svg)(\?|$)/i.test(abs)) return abs;
      if (!best) best = abs;
    } catch {}
  }
  if (best) return best;
  try { return new URL('/favicon.ico', homeUrl).toString(); } catch { return ''; }
}
async function fetchFriendIcon(homeUrl) {
  if (!sharpLib) return '';
  const html = await fetchHomeHtml(homeUrl);
  if (!html) return '';
  const iconUrl = parseFriendIconUrl(html, homeUrl);
  if (!iconUrl) return '';
  let host = '';
  try { host = new URL(iconUrl).hostname; } catch { return ''; }
  if (isPrivateHost(host)) return '';
  try {
    const r = await fetch(iconUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; DreamCaseFriendBot/1.0; +' + SITE_ORIGIN_DEFAULT + ')', 'Accept': 'image/*' },
      signal: AbortSignal.timeout(6000), redirect: 'follow'
    });
    if (!r.ok) return '';
    if (!/^image\//i.test(String(r.headers.get('content-type') || ''))) return '';
    const buf = Buffer.from(await r.arrayBuffer());
    if (!buf.length || buf.length > FRIEND_ICON_MAX) return '';
    // 文件名按归一 url 取哈希：同一站点每次抓取覆盖同一张，不堆积旧图
    const name = 'ff-' + crypto.createHash('sha1').update(normFriendUrl(homeUrl)).digest('hex').slice(0, 16) + '.webp';
    await sharpLib(buf, { failOn: 'none' }).rotate()
      .resize(64, 64, { fit: 'contain', background: { r: 255, g: 255, b: 255, alpha: 0 } })
      .webp({ quality: 82, effort: 4 }).toFile(path.join(UPLOAD_DIR, name));
    return '/uploads/' + name;
  } catch { return ''; }
}
// 给单条友链抓图标并落库（带并发去重：同一 url 同时只抓一次，失败不写字段下次可重试）
const friendIconPending = new Map();
async function ensureFriendIcon(f) {
  if (!f || !f.url || f.icon) return (f && f.icon) || '';
  const key = normFriendUrl(f.url);
  if (friendIconPending.has(key)) return friendIconPending.get(key);
  const job = (async () => {
    const icon = await fetchFriendIcon(f.url);
    if (icon) { f.icon = icon; saveFriends(); }
    return icon || '';
  })();
  friendIconPending.set(key, job);
  try { return await job; } finally { friendIconPending.delete(key); }
}
// 存量友链补抓（2026-12-18）：启动 15 秒后串行补抓，限速别一开机就打爆对方站。
// 上限 FRIEND_MAX（50）覆盖全部友链，一次重启补齐，不留「下次重启才轮到」的尾巴；
// 后台跑、unref 不阻塞启动。抓不到就留空，前端回退首字母头像。
setTimeout(() => {
  (async () => {
    let done = 0;
    for (const f of friends) {
      if (f.icon) continue;
      await ensureFriendIcon(f);
      if (++done >= FRIEND_MAX) break;   // 防御性上界：正常不会有这么多缺图标的
      await new Promise(r => setTimeout(r, 300));
    }
  })().catch(() => {});
}, 15e3).unref();

// ---------- 录作品自动抓图标（favicon，2026-12-26 站长）----------
// 站长口径：以后录作品（后台代录 / 前台投稿 / 改作品）直接抓作品官网的 icon 落成作品图标，抓不到再让人手动传。
// 三处共用这一套：后台代录 POST/PUT、前台投稿 POST/PUT 的异步兜底、投稿页自动抓取接口 /api/favicon。
// 抓取口径与 12-25 全站 favicon 补抓一致：只认作品自己的官网（排除代码托管 / 应用商店 / 扩展商店等通用平台），
// 优先页面声明的 <link rel=icon / apple-touch-icon>，兜底 /favicon.ico；App Store 链接走苹果 Lookup 取应用图标；
// 统一压成 256×256 PNG（透明底）存 uploads/wf-<hash>.png，首页「即将上架」那排和投放过的商家卡都读它。
const FAV_SKIP_HOST_RE = [
  /(^|\.)github\.com$/, /(^|\.)github\.io$/, /(^|\.)githubusercontent\.com$/,
  /(^|\.)gitee\.com$/, /(^|\.)gitee\.io$/, /(^|\.)gitlab\.com$/, /(^|\.)gitlab\.io$/,
  /(^|\.)bitbucket\.org$/, /(^|\.)codeberg\.org$/, /(^|\.)sourceforge\.net$/,
  /(^|\.)apps\.apple\.com$/, /(^|\.)itunes\.apple\.com$/,
  /(^|\.)play\.google\.com$/, /(^|\.)apps\.microsoft\.com$/,
  /(^|\.)chromewebstore\.google\.com$/, /(^|\.)chrome\.google\.com$/,
  /(^|\.)addons\.mozilla\.org$/, /(^|\.)microsoftedge\.microsoft\.com$/,
  /(^|\.)pgyer\.com$/, /(^|\.)hub\.docker\.com$/
];
const FAV_ICON_MAX_BYTES = 1536 * 1024;
const FAV_ICON_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
// App Store 链接（apps.apple.com/<国家>/app/<名字>/id数字 或 itunes.apple.com/...）→ { id, country }
function appStoreLinkOf(raw) {
  const m = String(raw || '').trim().match(/^https?:\/\/(?:apps|itunes)\.apple\.com\/([a-z]{2})\/(?:app\/)?(?:[^/?#]+\/)?id(\d{6,12})(?:[/?#].*)?$/i);
  return m ? { id: m[2], country: m[1].toLowerCase() } : null;
}
function favIconSourceKey(raw) {
  const s = String(raw || '').trim();
  const app = appStoreLinkOf(s);
  if (app) return 'app:' + app.id;
  try { const u = new URL(s); return u.protocol + '//' + u.host.toLowerCase(); } catch { return ''; }
}
function isFavSkippableHost(host) {
  const h = String(host || '').toLowerCase().replace(/^www\./, '');
  if (!h || isPrivateHost(h)) return true;
  return FAV_SKIP_HOST_RE.some(re => re.test(h));
}
// 下载图标字节（限大小、限时；跳转后的落点也必须是公网，防被当成 SSRF 跳板）
async function fetchFavIconBytes(url) {
  let host = '';
  try { host = new URL(url).hostname; } catch { return null; }
  if (isPrivateHost(host)) return null;
  try {
    const r = await fetch(url, {
      headers: { 'User-Agent': FAV_ICON_UA, 'Accept': 'image/*,*/*;q=0.8' },
      signal: AbortSignal.timeout(6000), redirect: 'follow'
    });
    if (!r.ok) return null;
    try { if (isPrivateHost(new URL(r.url).hostname)) return null; } catch {}
    const ct = String(r.headers.get('content-type') || '').toLowerCase();
    if (ct && !/^image\//.test(ct) && !/octet-stream/.test(ct)) return null;   // 有的站点 ico 给 octet-stream
    const len = Number(r.headers.get('content-length') || 0);
    if (len > FAV_ICON_MAX_BYTES) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    return buf.length && buf.length <= FAV_ICON_MAX_BYTES ? buf : null;
  } catch { return null; }
}
// —— .ico 解码（sharp 预编译版不认 ico，与 12-25 补抓脚本同一套）：优先最大帧，PNG 帧直接用，BMP 帧自行解成 RGBA ——
function favIcoDib(data) {
  if (data.length < 40) return null;
  const hdr = data.readUInt32LE(0);
  const width = data.readInt32LE(4);
  const height = Math.abs(data.readInt32LE(8)) / 2;
  const bpp = data.readUInt16LE(14);
  const comp = data.readUInt32LE(16);
  if (width <= 0 || width > 1024 || height <= 0 || height > 1024) return null;
  if (!(bpp === 32 || bpp === 24 || bpp === 8 || bpp === 4 || bpp === 1)) return null;
  if (!(comp === 0 || (comp === 3 && bpp === 32))) return null;
  let p = 40 + (comp === 3 && bpp === 32 ? 12 : 0);
  let palette = null;
  if (bpp <= 8) {
    const num = data.readUInt32LE(32) || (1 << bpp);
    palette = [];
    for (let i = 0; i < num; i++) {
      const o = 40 + i * 4;
      if (o + 3 >= data.length) break;
      palette.push([data[o + 2], data[o + 1], data[o]]);
    }
    p = 40 + num * 4;
  } else if (hdr > 40) p = hdr;
  const rowStride = Math.floor((bpp * width + 31) / 32) * 4;
  const pixelsLen = rowStride * height;
  if (p + pixelsLen > data.length) return null;
  const andStride = Math.floor((width + 31) / 32) * 4;
  const hasAnd = p + pixelsLen + andStride * height <= data.length;
  const andBase = p + pixelsLen;
  const out = Buffer.alloc(width * height * 4);
  let alphaAllZero = bpp === 32;
  for (let y = 0; y < height; y++) {
    const sy = height - 1 - y;
    const srow = p + sy * rowStride;
    const drow = y * width * 4;
    for (let x = 0; x < width; x++) {
      let r = 0, g = 0, b = 0, a = 255;
      if (bpp === 32) {
        const o = srow + x * 4;
        b = data[o]; g = data[o + 1]; r = data[o + 2]; a = data[o + 3];
        if (a) alphaAllZero = false;
      } else if (bpp === 24) {
        const o = srow + x * 3;
        b = data[o]; g = data[o + 1]; r = data[o + 2];
      } else if (bpp === 8) {
        const c = (palette && palette[data[srow + x]]) || [0, 0, 0];
        r = c[0]; g = c[1]; b = c[2];
      } else if (bpp === 4) {
        const byte = data[srow + (x >> 1)];
        const c = (palette && palette[(x & 1) ? (byte & 0x0f) : (byte >> 4)]) || [0, 0, 0];
        r = c[0]; g = c[1]; b = c[2];
      } else if (bpp === 1) {
        const idx = (data[srow + (x >> 3)] >> (7 - (x & 7))) & 1;
        const c = (palette && palette[idx]) || [0, 0, 0];
        r = c[0]; g = c[1]; b = c[2];
      }
      out[drow + x * 4] = r; out[drow + x * 4 + 1] = g; out[drow + x * 4 + 2] = b; out[drow + x * 4 + 3] = a;
    }
  }
  // AND 蒙版：透明位（1）置透明；32bpp 且自带非零 alpha 时以 alpha 为准
  if (hasAnd && (bpp !== 32 || alphaAllZero)) {
    for (let y = 0; y < height; y++) {
      const mrow = andBase + (height - 1 - y) * andStride;
      const drow = y * width * 4;
      for (let x = 0; x < width; x++) {
        const bit = (data[mrow + (x >> 3)] >> (7 - (x & 7))) & 1;
        if (bit) out[drow + x * 4 + 3] = 0;
        else if (alphaAllZero) out[drow + x * 4 + 3] = 255;
      }
    }
  }
  return { width, height, rgba: out };
}
function favIcoBestFrame(buf) {
  const n = buf.readUInt16LE(4);
  const frames = [];
  for (let i = 0; i < n && i < 64; i++) {
    const o = 6 + i * 16;
    if (o + 16 > buf.length) break;
    const w = buf[o] || 256, h = buf[o + 1] || 256;
    const size = buf.readUInt32LE(o + 8), off = buf.readUInt32LE(o + 12);
    if (!size || !off || off + size > buf.length || w > 1024 || h > 1024) continue;
    frames.push({ w, h, data: buf.slice(off, off + size) });
  }
  frames.sort((a, b) => (b.w * b.h) - (a.w * a.h));
  for (const f of frames) {
    const d = f.data;
    if (d[0] === 0x89 && d[1] === 0x50 && d[2] === 0x4e && d[3] === 0x47) return { kind: 'png', buf: d };
    const raw = favIcoDib(d);
    if (raw) return { kind: 'raw', width: raw.width, height: raw.height, rgba: raw.rgba };
  }
  return null;
}
// 字节 → 256×256 PNG（透明底）；不是图 / 太小 / 假图（HTML 报错页）一律当没抓到
async function favIconPngFromBytes(buf) {
  if (!sharpLib || !buf || !buf.length) return null;
  try {
    let input = buf;
    if (buf.length > 22 && buf[0] === 0 && buf[1] === 0 && buf[2] === 1 && buf[3] === 0) {
      const fr = favIcoBestFrame(buf);
      if (!fr) return null;
      input = fr.kind === 'png' ? fr.buf
        : await sharpLib(fr.rgba, { raw: { width: fr.width, height: fr.height, channels: 4 } }).png().toBuffer();
    }
    const img = sharpLib(input, { failOn: 'none' });
    const meta = await img.metadata();
    if (!meta || !meta.width || !meta.height || meta.width < 16 || meta.height < 16) return null;
    return await img.resize(256, 256, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
  } catch { return null; }
}
const FAV_ICON_CACHE = new Map();    // 来源 key → { at, icon }：抓过的（含没抓到的）半小时内不重复打对方站
const FAV_ICON_INFLIGHT = new Map(); // 来源 key → Promise<string>：同一站并发只抓一次
const FAV_ICON_TTL = 30 * 60 * 1000;
async function fetchFaviconForUrl(url) {
  if (!sharpLib) return '';
  const raw = String(url || '').trim();
  if (!/^https?:\/\//i.test(raw)) return '';
  let u;
  try { u = new URL(raw); } catch { return ''; }
  const app = appStoreLinkOf(raw);
  if (!app && isFavSkippableHost(u.hostname)) return '';
  const key = favIconSourceKey(raw);
  if (!key) return '';
  const hit = FAV_ICON_CACHE.get(key);
  if (hit && Date.now() - hit.at < FAV_ICON_TTL) return hit.icon;
  if (FAV_ICON_INFLIGHT.has(key)) return FAV_ICON_INFLIGHT.get(key);
  const job = (async () => {
    let png = null;
    if (app) {
      try {
        const r = await fetch('https://itunes.apple.com/lookup?id=' + app.id + '&country=' + app.country, {
          headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(6000)
        });
        const j = r.ok ? await r.json().catch(() => null) : null;
        const art = j && Array.isArray(j.results) && j.results[0] ? String(j.results[0].artworkUrl512 || j.results[0].artworkUrl100 || '') : '';
        if (art) png = await favIconPngFromBytes(await fetchFavIconBytes(art.replace(/\/100x100bb\.(jpg|png)$/i, '/512x512bb.$1')));
      } catch {}
    } else {
      const html = await fetchHomeHtml(raw);
      if (html) {
        const iconUrl = parseFriendIconUrl(html, raw);
        if (iconUrl) png = await favIconPngFromBytes(await fetchFavIconBytes(iconUrl));
        if (!png) {
          // 页面声明的图标地址打不开（或压根没声明）→ 兜底试站点根目录 /favicon.ico
          let icoUrl = '';
          try { icoUrl = new URL('/favicon.ico', raw).toString(); } catch {}
          if (icoUrl && icoUrl !== iconUrl) png = await favIconPngFromBytes(await fetchFavIconBytes(icoUrl));
        }
      }
    }
    let icon = '';
    if (png) {
      const name = 'wf-' + crypto.createHash('sha1').update(key).digest('hex').slice(0, 12) + '.png';
      try { fs.writeFileSync(path.join(UPLOAD_DIR, name), png); icon = '/uploads/' + name; } catch { icon = ''; }
    }
    FAV_ICON_CACHE.set(key, { at: Date.now(), icon });
    return icon;
  })();
  FAV_ICON_INFLIGHT.set(key, job);
  try { return await job; } finally { FAV_ICON_INFLIGHT.delete(key); }
}
// 作品该抓哪个链接：按形态链接（Web 优先）→ 产品主页 → 链接 → 其它平台链接（App Store 链接取应用图标）；
// 代码仓库 / 商店 / 内网等抓不到「作品自己的图标」的直接跳过。
function favIconTargetOf(w) {
  if (!w) return '';
  const cands = [];
  const links = (w.links && typeof w.links === 'object') ? w.links : {};
  if (links.Web) cands.push(links.Web);
  if (w.site) cands.push(w.site);
  if (w.link) cands.push(w.link);
  Object.keys(links).forEach(k => { if (k !== 'Web') cands.push(links[k]); });
  for (const c of cands) {
    const s = String(c || '').trim();
    if (!/^https?:\/\//i.test(s)) continue;
    if (appStoreLinkOf(s)) return s;
    try { if (isFavSkippableHost(new URL(s).hostname)) continue; } catch { continue; }
    return s;
  }
  return '';
}
// 异步补抓：录完/改完作品没有图标就抓一张写回（与 autoFlagOverseas 同款队列，最多并发 2，不拖慢接口响应）。
// 抓不到不写任何字段（下次录/改还能再试；失败的来源在 FAV_ICON_CACHE 里记半小时，不会反复打对方站）。
const FAV_FILL_QUEUE = [];
let favFillRunning = 0;
function autoFillWorkFavicon(w) {
  if (!w || w.favicon || !sharpLib) return;
  const id = w.id;
  const target = favIconTargetOf(w);
  if (!target) return;
  const job = () => {
    fetchFaviconForUrl(target).then(icon => {
      if (!icon) return;
      const cur = works.find(x => x.id === id);
      if (!cur || cur.favicon) return;   // 期间传了真图标（或已经补过）就不覆盖
      cur.favicon = icon;
      saveWorks();
    }).catch(() => {}).finally(() => {
      favFillRunning--;
      const next = FAV_FILL_QUEUE.shift();
      if (next) { favFillRunning++; next(); }
    });
  };
  if (favFillRunning >= 2) FAV_FILL_QUEUE.push(job);
  else { favFillRunning++; job(); }
}
// 投稿页自动抓图标接口（2026-12-26）：服务端代抓同一套（比浏览器直连第三方图标服务更快更稳）。
// 只代抓「链接页面声明的图标 / App Store 应用图标」，内网闸 + 限频同站内其它抓取接口。
app.get('/api/favicon', async (req, res) => {
  if (!rateLimit('favicon:' + clientIp(req), 40, 10 * 60 * 1000)) {
    return res.status(429).json({ ok: false, error: '抓取太频繁了，稍后再试' });
  }
  const raw = String(req.query.url || '').trim();
  const norm = /^https?:\/\//i.test(raw) ? raw : 'https://' + raw;
  const app = appStoreLinkOf(norm);
  let u = null;
  try { u = new URL(norm); } catch {}
  if (!u || !/^https?:$/.test(u.protocol) || !u.hostname) return res.status(400).json({ ok: false, error: '链接不对，检查一下再抓' });
  if (!app && isFavSkippableHost(u.hostname)) {
    return res.status(422).json({ ok: false, code: 'excluded', error: '这个链接是代码仓库 / 应用商店，抓不到作品自己的图标，请手动上传' });
  }
  const icon = await fetchFaviconForUrl(u.toString());
  if (!icon) return res.status(404).json({ ok: false, error: '没从这个链接抓到图标，请手动上传' });
  res.json({ ok: true, icon, label: app ? 'App Store' : u.hostname });
});
// 互链检测用的本站域名：正式域名 + 环境里配的（自定义域名 / 测试）。
// 只认指向本站的 <a href>，不看文字 —— 「造梦橱窗」四个字写一堆但没链接是不算的。
const BACKLINK_HOSTS = (() => {
  const s = new Set([SITE_HOST_DEFAULT].concat(LEGACY_SITE_HOSTS));
  [SITE_ORIGIN_DEFAULT, process.env.SITE_ORIGIN, process.env.SITE_URL].forEach(o => {
    try { s.add(new URL(String(o)).hostname.toLowerCase().replace(/^www\./, '')); } catch {}
  });
  return [...s];
})();
const BACKLINK_RE = new RegExp(
  '^\\s*(?:https?:)?//(?:[^/?#]*\\.)?(?:' + BACKLINK_HOSTS.map(h => h.replace(/\./g, '\\.')).join('|') + ')(?::\\d+)?(?:[/?#]|$)',
  'i'
);
function checkBacklink(html) {
  if (!html) return false;
  const re = /<a\b[^>]*\bhref\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/gi;
  let m;
  while ((m = re.exec(html))) {
    const href = m[2] != null ? m[2] : (m[3] != null ? m[3] : m[4]);
    if (href && BACKLINK_RE.test(href)) return true;
  }
  return false;
}
// 自助上友链（2026-12-18 站长定）：检测到对方已挂本站链接就即时上架，跳过人工审核。
// 为什么仍留容量闸：FRIEND_MAX 是页脚展示上限，满了就退回审核队列，不让申请凭空消失。
// 返回 { ok } / { listed } / { full }，调用方按结果决定回什么话。
function autoPublishFriend(name, url, intro, contact, me) {
  if (friends.some(f => normFriendUrl(f.url) === normFriendUrl(url))) return { listed: true };
  if (friends.length >= FRIEND_MAX) return { full: true };
  const now = new Date().toISOString();
  const f = {
    name, desc: String(intro || '').trim().slice(0, FRIEND_DESC_MAX), url,
    addedAt: now, appliedAt: now, linkBack: true
  };
  if (contact) f.contact = String(contact).slice(0, 100);
  if (me) { f.username = me.username; f.userId = me.id; }
  friends.push(f);
  saveFriends();
  ensureFriendIcon(f).catch(() => {});   // 异步抓图标，抓到自己写回
  return { ok: true };
}
app.post('/api/friends/apply', async (req, res) => {
  const body = req.body || {};
  const url = String(body.url || '').trim().slice(0, 500);
  const intro = String(body.intro || '').trim().slice(0, 60);
  const contact = String(body.contact || '').trim().slice(0, 100);
  if (!/^https?:\/\/.+/i.test(url)) return res.status(400).json({ error: '网址需以 http(s):// 开头' });
  if (friends.some(f => normFriendUrl(f.url) === normFriendUrl(url))) {
    return res.status(400).json({ error: '这个网站已经在友链里了', code: 'listed' });
  }
  const me = currentUser(req);
  // 还在队列里的同一个站：申请人自己再提一次 = 改申请，原地更新那条（不重复占位，也不动排队位置）。
  // 认人三选一：登录账号对得上 / 同 IP / 联系方式填的一样 —— 都能说明是同一个人在改自己的申请。
  const pend = friendReqs.find(r => normFriendUrl(r.url) === normFriendUrl(url));
  if (pend) {
    const mine = (me && pend.userId && pend.userId === me.id)
      || (pend.ip && pend.ip === clientIp(req))
      || (contact && pend.contact && contact.toLowerCase() === String(pend.contact).toLowerCase());
    if (!mine) {
      return res.status(409).json({ error: '这个网站已经在申请队列里了，等站长处理就好', code: 'pending' });
    }
    if (!rateLimit('friendedit:' + clientIp(req), 8, 3600000)) {
      return res.status(429).json({ error: '改得太频繁了，休息一会儿再试', code: 'pending' });
    }
    pend.intro = intro;
    // 登录用户改申请时没有联系方式输入框：别把原来留的联系方式洗掉
    if (contact) pend.contact = contact;
    pend.updatedAt = new Date().toISOString();
    pend.edits = (Number(pend.edits) || 0) + 1;
    // 顺手复检互链：申请完再回自己站上补挂链接是最常见的动作，不用等站长手动点「复检」
    const ehtml = await fetchHomeHtml(url);
    if (ehtml) {
      const etm = ehtml.match(/<title[^>]*>([\s\S]{0,300}?)<\/title>/i);
      if (etm) { const en = titleToName(etm[1]); if (en) pend.name = en; }
      pend.linkBack = checkBacklink(ehtml);
      pend.checkedAt = new Date().toISOString();
    }
    // 2026-12-18 自助上架：重复提交时若已检测到互链，直接上架，清掉队列里的那条
    if (pend.linkBack) {
      const auto = autoPublishFriend(pend.name, pend.url, pend.intro, pend.contact,
        (me && pend.userId && pend.userId === me.id) ? me : null);
      if (auto.ok) {
        const i = friendReqs.indexOf(pend);
        if (i !== -1) friendReqs.splice(i, 1);
        saveFriendReqs();
        return res.json({ ok: true, edited: true, autoApproved: true, name: pend.name,
          message: '检测到你站上已挂造梦橱窗，友链已直接上架，刷新页面就能看到。' });
      }
      if (auto.full) {
        saveFriendReqs();
        return res.json({ ok: true, edited: true, autoApproved: false, name: pend.name,
          message: '检测到互链了，但友链位已满，已保留在队列里，请稍后再试或联系站长。' });
      }
    }
    saveFriendReqs();
    return res.json({
      ok: true, edited: true, name: pend.name, linkBack: pend.linkBack,
      message: pend.linkBack
        ? '申请已更新，检测到你站上挂了造梦橱窗，会尽快上架'
        : '申请已更新，还是原来那条在排队，站长看到的就是你最新填的内容'
    });
  }
  if (!rateLimit('friendapply:' + clientIp(req), 3, 3600000)) {
    return res.status(429).json({ error: '提交太频繁了，休息一会儿再试' });
  }
  if (friendReqs.length >= FRIEND_REQ_MAX) {
    return res.status(400).json({ error: '申请队列已满，请过段时间再来' });
  }
  // 名称不问申请者：抓对方 <title> 自己解析；抓不到（站点挂了 / 非 HTML / 内网）退回域名兜底
  let name = String(body.name || '').trim();
  // 一次抓取同时拿站名和互链结果，别抓两遍
  const html = await fetchHomeHtml(url);
  if (!name && html) {
    const tm = html.match(/<title[^>]*>([\s\S]{0,300}?)<\/title>/i);
    if (tm) name = titleToName(tm[1]);
  }
  if (!name) { try { name = new URL(url).hostname.replace(/^www\./, ''); } catch {} }
  name = name.slice(0, 20);
  // 互链检测：把「对方有没有挂我们链接」这件费事的核查交给机器
  const linkBack = checkBacklink(html);
  // 2026-12-18 自助上架：检测到互链就直接进 friends，不用等审核、也不用留联系方式
  if (linkBack) {
    const auto = autoPublishFriend(name, url, intro, contact, me);
    if (auto.ok) {
      return res.status(201).json({ ok: true, autoApproved: true, name, linkBack: true,
        message: '检测到你站上已挂造梦橱窗，友链已直接上架，刷新页面就能看到。' });
    }
    if (auto.listed) {
      return res.status(400).json({ error: '这个网站已经在友链里了', code: 'listed' });
    }
    // auto.full：友链位满了，落到下面走审核队列（站长清理后处理）
  }
  // 没检测到互链 / 友链位已满 → 走人工审核。未登录必须留联系方式，否则审批结果没人通知。
  if (!me && !contact) {
    return res.status(400).json({ error: '未登录提交请留一个联系方式（邮箱 / 微信），审批结果发你那里' });
  }
  friendReqs.push({
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
    name, url, intro, contact,
    username: me ? me.username : '',
    userId: me ? me.id : '',
    ip: clientIp(req),
    linkBack,
    checkedAt: new Date().toISOString(),
    createdAt: new Date().toISOString()
  });
  saveFriendReqs();
  res.status(201).json({
    ok: true, autoApproved: false, name, linkBack,
    message: linkBack
      ? '检测到互链，但友链位暂时满了，已进队列，站长清理后会优先通过'
      : '已提交。没检测到你站上的造梦橱窗链接（页脚加一个，下次提交可直接上架）'
  });
});
// 我的友链申请记录：给弹窗「查看提交记录」用。认人口径与改申请一致（登录账号 / 同 IP），
// 只吐展示字段（不含联系方式 / IP / 账号）；已通过的下架记录不在审核队列里了，
// 前端拿公开 /api/friends 的名单自己对网址比对出「已收录」。
app.get('/api/friends/mine', (req, res) => {
  const me = currentUser(req);
  const ip = clientIp(req);
  const mine = friendReqs
    .filter(r => (me && r.userId && r.userId === me.id) || (r.ip && r.ip === ip))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    .map(r => ({
      url: r.url, name: r.name, intro: r.intro || '',
      linkBack: r.linkBack === true,
      createdAt: r.createdAt, updatedAt: r.updatedAt || ''
    }));
  res.json(mine);
});
app.get('/api/admin/friend-requests', requireAdmin, (req, res) => {
  res.json(friendReqs.slice().sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))));
});
// 申请通过时搬进 friends：除了页脚要显示的名称/简介/链接，把申请人留的联系方式、
// 站内账号、互链结果一起带过去存档。
// 2026-11-19 修：以前只 push 三个字段、申请记录随即删掉，等于对方留的邮箱跟着申请一起没了，
// 站长通过之后再也找不到人。联系方式只在后台接口吐，公开的 /api/friends 会白名单过滤。
function friendFromReq(r) {
  const f = {
    name: r.name,
    desc: String(r.intro || '').trim().slice(0, FRIEND_DESC_MAX),
    url: r.url
  };
  const c = String(r.contact || '').trim();
  if (c) f.contact = c.slice(0, 100);
  if (r.username) f.username = r.username;
  if (r.linkBack === true) f.linkBack = true;
  if (r.createdAt) f.appliedAt = r.createdAt;
  if (r.id) f.fromReq = r.id;
  return f;
}
// 通过：塞进 friends（追加到队尾，顺序后台可再调）+ 从申请堆删除
app.post('/api/admin/friend-requests/approve', requireAdmin, (req, res) => {
  const id = String((req.body || {}).id || '');
  const i = friendReqs.findIndex(r => r.id === id);
  if (i === -1) return res.status(404).json({ error: '申请不存在，请刷新后重试' });
  const r = friendReqs[i];
  if (friends.some(f => normFriendUrl(f.url) === normFriendUrl(r.url))) {
    friendReqs.splice(i, 1);   // 审批期间别处已经加过同站：清掉申请别留着占位
    saveFriendReqs();
    return res.status(400).json({ error: '这个网站已经在友链里了，申请已清掉' });
  }
  friends.push(friendFromReq(r));   // 申请里填的一句话介绍直接当页脚简介，联系方式等服务端留着备查
  saveFriends();
  friendReqs.splice(i, 1);
  saveFriendReqs();
  res.json({ ok: true, total: friends.length });
});
// 复检互链：对方申请时说还没挂，后来挂上了 —— 后台点一下重抓，不重新提交
app.post('/api/admin/friend-requests/recheck', requireAdmin, async (req, res) => {
  const id = String((req.body || {}).id || '');
  const r = friendReqs.find(x => x.id === id);
  if (!r) return res.status(404).json({ error: '申请不存在，请刷新后重试' });
  const html = await fetchHomeHtml(r.url);
  r.linkBack = checkBacklink(html);
  r.checkedAt = new Date().toISOString();
  r.recheckedAt = r.checkedAt;
  saveFriendReqs();
  res.json({ ok: true, linkBack: r.linkBack, fetched: !!html });
});
// 一键通过所有「互链已验证」的：省掉逐条点，但收录决定权仍在站长手里
app.post('/api/admin/friend-requests/approve-verified', requireAdmin, (req, res) => {
  const room = FRIEND_MAX - friends.length;
  if (room <= 0) return res.status(400).json({ error: `友情链接最多 ${FRIEND_MAX} 条，先清理列表里的旧友链` });
  const targets = friendReqs.filter(r => r.linkBack === true);
  if (!targets.length) return res.json({ ok: true, approved: 0, total: friends.length });
  let n = 0;
  for (const r of targets) {
    if (n >= room) break;
    if (friends.some(f => normFriendUrl(f.url) === normFriendUrl(r.url))) continue;
    friends.push(friendFromReq(r));   // 申请里填的一句话介绍直接当页脚简介，联系方式等服务端留着备查
    n++;
  }
  const ids = new Set(targets.map(r => r.id));
  for (let i = friendReqs.length - 1; i >= 0; i--) if (ids.has(friendReqs[i].id)) friendReqs.splice(i, 1);
  saveFriends();
  saveFriendReqs();
  res.json({ ok: true, approved: n, rest: friendReqs.length, total: friends.length, capped: n < targets.length });
});
// 忽略：直接删除（对方可以重新提交）
app.post('/api/admin/friend-requests/reject', requireAdmin, (req, res) => {
  const id = String((req.body || {}).id || '');
  const i = friendReqs.findIndex(r => r.id === id);
  if (i === -1) return res.status(404).json({ error: '申请不存在，请刷新后重试' });
  friendReqs.splice(i, 1);
  saveFriendReqs();
  res.json({ ok: true });
});

// 形态管理
app.get('/api/admin/types', requireAdmin, (req, res) => {
  const counts = {};
  works.forEach(w => typesOf(w).forEach(t => { counts[t] = (counts[t] || 0) + 1; }));
  res.json(workTypes.map(t => ({ name: t.name, icon: t.icon, svg: t.svg || '', count: counts[t.name] || 0 })));
});
app.post('/api/admin/types', requireAdmin, (req, res) => {
  const name = String((req.body && req.body.name) || '').trim().replace(/[<>]/g, '').slice(0, 10);
  const icon = String((req.body && req.body.icon) || '').trim().slice(0, 4);
  const svg = String((req.body && req.body.svg) || '').trim();
  if (!name) return res.status(400).json({ error: '形态名不能为空' });
  if (svg && !TYPE_ICON_KEYS.includes(svg)) return res.status(400).json({ error: '图标不存在，请从图标库里选' });
  // 只和当前形态列表比：ALL_TYPES_LEGACY 里带着「游戏」等历史名称，拿它判断会让「游戏」永远加不进来
  if (workTypes.some(t => t.name === name)) return res.status(400).json({ error: '该形态已存在' });
  workTypes.push({ name, icon: icon || '✨', svg: svg || '' });
  saveTypes(); syncWorkTypes();
  res.status(201).json(workTypes);
});
app.post('/api/admin/types/reorder', requireAdmin, (req, res) => {
  const names = Array.isArray(req.body && req.body.names) ? req.body.names.map(String) : null;
  if (!names) return res.status(400).json({ error: '缺少排序列表' });
  const map = new Map(workTypes.map(t => [t.name, t]));
  const next = names.map(n => map.get(n)).filter(Boolean);
  workTypes.forEach(t => { if (names.indexOf(t.name) === -1) next.push(t); });
  workTypes = next;
  saveTypes(); syncWorkTypes();
  res.json(workTypes);
});
app.delete('/api/admin/types/:name', requireAdmin, (req, res) => {
  const name = decodeURIComponent(req.params.name);
  if (name === 'Web') return res.status(400).json({ error: '「Web」是默认形态，不能删除' });
  const used = works.filter(w => typesOf(w).includes(name)).length;
  if (used) return res.status(400).json({ error: `还有 ${used} 件作品在用「${name}」，先改成其他形态再删` });
  const before = workTypes.length;
  workTypes = workTypes.filter(t => t.name !== name);
  if (workTypes.length === before) return res.status(404).json({ error: '形态不存在' });
  saveTypes(); syncWorkTypes();
  res.json(workTypes);
});

// 推荐位管理
app.get('/api/admin/tools', requireAdmin, (req, res) => res.json(tools));
app.post('/api/admin/tools', requireAdmin, (req, res) => {
  const { name, desc, url, feed, cert, partner } = req.body || {};
  if (!name || !url) return res.status(400).json({ error: '名称和链接必填' });
  // cert=true 的企业认证产品：同步进作品库当普通作品（榜单 / 随便逛逛 / 点赞收藏评论全可参与）；
  // 未认证的 feed=true 条目仍只是首页那张推广工具卡（角标「工具」），不参与作品的一切。
  // partner=带返佣/合作的推广链接，前台会标明「合作」。
  tools.push({
    id: Date.now().toString(36), name: String(name).slice(0, 40), desc: String(desc || '').slice(0, 120),
    url: String(url).slice(0, 300), active: true, createdAt: new Date().toISOString(),
    feed: !!feed, cert: !!cert, partner: !!partner
  });
  saveTools();
  syncCertToolWorks();
  res.status(201).json(tools);
});
app.delete('/api/admin/tools/:id', requireAdmin, (req, res) => {
  tools = tools.filter(t => t.id !== req.params.id);
  saveTools();
  syncCertToolWorks();   // 认证产品跟着下架，别在榜单和随便逛逛里留一条死链
  res.json({ ok: true });
});

// ---------- 广告位管理 ----------
// 同一广告位可以挂多支广告，sort 决定先后（前台按 sort 顺序轮流播放）
function adsOfSlot(slot) {
  return ads.filter(a => a.slot === slot)
    .sort((a, b) => (a.sort || 0) - (b.sort || 0) || String(a.createdAt).localeCompare(String(b.createdAt)));
}
function renumberAds(slot) {
  adsOfSlot(slot).forEach((a, i) => { a.sort = i; });
}
function adPayload(body, fallbackKind) {
  const rawKind = String(body.kind || '').toLowerCase();
  return {
    slot: String(body.slot || ''),
    // 图文 / 纯文字；没传就沿用原来的（新建默认图文）
    kind: rawKind === 'text' ? 'text' : (rawKind === 'image' ? 'image' : (fallbackKind || 'image')),
    title: String(body.title || '').trim().slice(0, 60),
    desc: String(body.desc || '').trim().slice(0, 120),
    url: adUrlOf(body.url),
    cta: String(body.cta || '').trim().slice(0, 20),
    // 角标文字（2026-12-10 站长）：运营广告左上角那个「广告」标签改成后台可配；
    // 留空回落前端默认「广告」，自荐位（source=redeem）不看这个字段，仍露「自荐/作者自荐」法规口径。
    badge: String(body.badge || '').trim().slice(0, 12),
    active: String(body.active) !== '0'
  };
}
function adListJson() {
  // 广告位页 = 站长的商业位管理（2026-11-22 拆分）：只出商业位的位子清单和广告，
  // 产品推广位（灯火兑换的单）归「推广合作」页管，两边后台视图也不混。
  return {
    slots: AD_SLOTS.filter(s => COMMERCIAL_SLOT_KEYS.includes(s.key)),
    gate: adGateDaily(),
    gateDefaults: AD_GATE_DEFAULTS,
    ads: ads.slice()
      .filter(a => COMMERCIAL_SLOT_KEYS.includes(a.slot))
      .sort((a, b) => AD_SLOT_KEYS.indexOf(a.slot) - AD_SLOT_KEYS.indexOf(b.slot)
      || (a.sort || 0) - (b.sort || 0))
      .map(a => {
        const st = adStatsOf(a.id);
        const clicks = a.clicks || 0;
        const base = { ...a, stats: { ...st, clicks, ctr: st.pv ? clicks / st.pv * 100 : 0 } };
        // 积分兑换来的广告：带上投放人 / 剩余曝光，后台一眼能看出是谁在占位
        if (a.source === 'redeem') {
          const u = users.find(x => x.id === a.ownerId);
          base.ownerName = u ? displayNameOf(u.username) : '（账号已注销）';
          base.budgetLeft = Math.max(0, a.budget || 0);
          // 计费口径：兑换单里真正扣掉额度的部分。PV / 点击里含防刷超额后的免费流量，两者不能混着算
          const r = redemptions.find(x => x.id === a.redemptionId);
          if (r) {
            const billedViews = r.status === 'active'
              ? Math.max(0, (r.views || 0) - (a.budget || 0)) : (r.used || 0);
            base.billed = {
              views: billedViews, viewsTotal: r.views || 0,
              clicks: Math.max(0, (r.clicks || 0) - (a.clickLeft || 0)), clicksTotal: r.clicks || 0
            };
          }
        }
        return base;
      })
  };
}

app.get('/api/admin/ads', requireAdmin, (req, res) => res.json(adListJson()));

app.post('/api/admin/ads', requireAdmin, (req, res) => {
  upload(req, res, async err => {
    if (err) return res.status(400).json({ error: '上传失败：' + err.message });
    // 服务端兜底压缩（大图缩到 1600 宽、摆正 EXIF、qrcode 不碰）。失败不影响上传。
    await compressUploads(req);
    const p = adPayload(req.body || {}, 'image');
    if (!COMMERCIAL_SLOT_KEYS.includes(p.slot)) return res.status(400).json({ error: '这个位子是产品推广位，只收灯火兑换的单；商业广告请选首页横幅 / 页脚等位置' });
    // 2026-12-21 站长：跳转链接可不填（公告/祝福类纯展示卡，前端不渲染按钮、不跳转、不记点击）
    const img = req.files && req.files.image && req.files.image[0];
    if (p.kind === 'text' && !p.title) return res.status(400).json({ error: '纯文字广告必须填标题' });
    if (!p.title && !img) return res.status(400).json({ error: '标题和图片至少填一个' });
    if (p.kind === 'text' && img) removeUpload('/uploads/' + img.filename);   // 纯文字不存图
    const ad = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      ...p,
      // 纯文字广告不存图
      image: (p.kind !== 'text' && img) ? '/uploads/' + img.filename : '',
      sort: adsOfSlot(p.slot).length,
      clicks: 0,
      createdAt: new Date().toISOString()
    };
    ads.push(ad);
    saveAds();
    res.status(201).json(adListJson());
  });
});

// 复制 / 粘贴广告：后台「复制」把一支广告压成 DMAD1:<base64(JSON)> 代码串，
// 「粘贴」在这里还原成一支新广告（换个位置一键复用素材，不用重传图、重填文案）。
// 只还原展示字段：兑换广告的计费属性（source / ownerId / budget / redemptionId）一概不带，
// 复制品是普通广告，不会串到买家的预算上。
app.post('/api/admin/ads/import', requireAdmin, (req, res) => {
  const body = req.body || {};
  const slot = String(body.slot || '');
  if (!COMMERCIAL_SLOT_KEYS.includes(slot)) return res.status(400).json({ error: '这个位子是产品推广位，只收灯火兑换的单；商业广告请选首页横幅 / 页脚等位置' });
  const raw = String(body.code || '').trim().replace(/^DMAD1:/, '');
  if (!raw) return res.status(400).json({ error: '请先粘贴广告代码' });
  let data;
  try { data = JSON.parse(Buffer.from(raw.replace(/\s+/g, ''), 'base64').toString('utf8')); }
  catch { return res.status(400).json({ error: '广告代码不完整或已损坏，请回到原广告重新复制' }); }
  if (!data || typeof data !== 'object') return res.status(400).json({ error: '广告代码不完整或已损坏，请回到原广告重新复制' });

  const p = adPayload({ ...data, slot }, 'image');
  // 2026-12-21：源广告可以没有跳转链接（纯公告卡），复制/粘贴时不再把空链接判成代码不完整
  if (p.kind === 'text' && !p.title) return res.status(400).json({ error: '纯文字广告必须填标题' });

  // 图片是同站 /uploads 里的文件：给新广告复制一份实体文件。
  // 否则两支广告共用同一个文件，删掉任何一支都会把另一支的图一起删掉。
  let image = '';
  const src = String(data.image || '');
  if (p.kind !== 'text' && /^\/uploads\/[^/\\]+$/.test(src)) {
    const from = path.join(UPLOAD_DIR, path.basename(src));
    if (fs.existsSync(from)) {
      const name = 'copy-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6)
        + (path.extname(from) || '.png');
      try { fs.copyFileSync(from, path.join(UPLOAD_DIR, name)); image = '/uploads/' + name; }
      catch { image = src; }
    } else image = '';   // 原图已经不在，就当没配图，别让新广告挂个 404
  }
  if (!p.title && !image) return res.status(400).json({ error: '标题和图片至少填一个' });

  const ad = {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    ...p,
    image,
    sort: adsOfSlot(slot).length,
    clicks: 0,
    createdAt: new Date().toISOString()
  };
  ads.push(ad);
  saveAds();
  res.status(201).json({ ...adListJson(), pastedId: ad.id });
});

app.put('/api/admin/ads/:id', requireAdmin, (req, res) => {
  upload(req, res, async err => {
    if (err) return res.status(400).json({ error: '上传失败：' + err.message });
    // 服务端兜底压缩（大图缩到 1600 宽、摆正 EXIF、qrcode 不碰）。失败不影响上传。
    await compressUploads(req);
    const a = ads.find(x => x.id === req.params.id);
    if (!a) return res.status(404).json({ error: '广告不存在' });
    const p = adPayload(req.body || {}, a.kind || (a.image ? 'image' : 'text'));
    if (!AD_SLOT_KEYS.includes(p.slot)) return res.status(400).json({ error: '请选择投放的广告位' });
    // 2026-12-21 站长：跳转链接可不填（同新建，空链接 = 不可点击的纯展示卡）
    const img = req.files && req.files.image && req.files.image[0];
    const removeImg = String(req.body && req.body.removeImage) === '1';
    const oldImage = a.image || '';
    const wantText = p.kind === 'text';
    // 纯文字形式不留图片：切成文字时旧图直接清掉；误传的新图也不要
    if (wantText && img) removeUpload('/uploads/' + img.filename);
    const nextImage = wantText ? '' : (img ? '/uploads/' + img.filename : (removeImg ? '' : oldImage));
    if (wantText && !p.title) return res.status(400).json({ error: '纯文字广告必须填标题' });
    if (!p.title && !nextImage) return res.status(400).json({ error: '标题和图片至少填一个' });

    const slotChanged = a.slot !== p.slot;
    Object.assign(a, p);                 // 注意：p 里没有 image，图片单独处理
    if (slotChanged) a.sort = adsOfSlot(p.slot).filter(x => x.id !== a.id).length;
    if (nextImage !== oldImage) {
      a.image = nextImage;
      removeUpload(oldImage);            // 换图/删图后再清理旧文件
    }
    if (slotChanged) renumberAds(a.slot);
    saveAds();
    res.json(adListJson());
  });
});

// 广告位展示频控（每人每天最多看到几次）：后台「广告位」页顶部那个输入框就是改这里。
// 只影响招商位（页脚、首页底部），作者花灯火买的曝光位不受限。
app.post('/api/admin/ad-gate', requireAdmin, (req, res) => {
  const body = req.body || {};
  const slot = String(body.slot || '');
  if (!(slot in AD_GATE_DEFAULTS)) return res.status(400).json({ error: '没有这个广告位' });
  const v = Number(body.value);
  if (!Number.isFinite(v) || v < 0 || v > AD_GATE_MAX) {
    return res.status(400).json({ error: `填 0-${AD_GATE_MAX} 之间的整数（0 = 不限制）` });
  }
  adGateCfg[slot] = Math.floor(v);
  saveAdGate();
  res.json(adListJson());
});

// 推荐位同屏条数（rankSide / barSide / crSide / detailSide 等）：后台「广告位」页顶部那张卡改这里，
// 2026-12-26 站长定：rankTop（榜单页头通栏）已撤，不再配条数；
// 一次请求带全五格统一校验，落 data/ad-display.json，下一次 /api/ads 就带新值。
app.get('/api/admin/ad-display', requireAdmin, (req, res) => {
  res.json({ display: readAdDisplay() });
});
app.post('/api/admin/ad-display', requireAdmin, (req, res) => {
  const body = req.body || {};
  const cur = readAdDisplay();
  const next = {};
  for (const k of Object.keys(AD_DISPLAY_DEFAULTS)) {
    const v = body[k] === undefined ? cur[k] : Number(body[k]);
    if (!Number.isInteger(v) || v < 1 || v > AD_DISPLAY_MAX) {
      return res.status(400).json({ error: `${k} 要填 1-${AD_DISPLAY_MAX} 的整数` });
    }
    next[k] = v;
  }
  try { writeJSON('ad-display.json', next); }
  catch (e) { return res.status(500).json({ error: '保存失败：' + e.message }); }
  res.json({ ok: true, display: next });
});

// 投放价格后台可配（2026-12-01）：GET 列出所有在售位的当前生效价（含覆盖）+ 代码默认价，
// POST 按位覆盖。存 data/promo-price.json；只认 PROMO_PRICE_FIELDS 白名单，开关类字段碰不到。
// 现读现改不用重启；改价只影响新单（老单下单时已锁单价，见 17760 行），在投的不受影响。
function promoPriceView() {
  const over = readPromoPrice();
  return REDEEM_SLOTS.filter(c => !c.legacy && c.onSale !== false).map(raw => {
    const adSlot = AD_SLOTS.find(s => s.key === raw.key) || {};
    const eff = effectiveRedeemCfg(raw);
    const fields = {};
    for (const f of PROMO_PRICE_FIELDS) {
      if (!(f in raw)) continue;
      fields[f] = { value: eff[f], default: raw[f], overridden: !!(over[raw.key] && f in over[raw.key]) };
    }
    return { key: raw.key, name: adSlot.name || raw.name || raw.key, platform: adSlot.platform === 'mini' ? 'mini' : 'web', fields };
  });
}
app.get('/api/admin/promo-price', requireAdmin, (req, res) => {
  res.json({ slots: promoPriceView(), limits: PROMO_PRICE_LIMITS });
});
app.post('/api/admin/promo-price', requireAdmin, (req, res) => {
  const body = req.body || {};
  // body = { [slotKey]: { field: value, ... }, ... }；merge 语义：只动提交到的位，
  // 其它位原样保留（后台一次只保存展开的那一位，不能把别人改过的覆盖清掉）。
  // 空对象 = 清掉该位覆盖回到代码默认价（「恢复默认」按钮走这里）。
  const next = Object.assign({}, readPromoPrice());
  for (const key of Object.keys(body)) {
    if (!REDEEM_SALE_KEYS.includes(key)) continue;
    const src = body[key];
    // 空对象 / null / 非对象 = 清掉该位覆盖
    if (!src || typeof src !== 'object' || Array.isArray(src) || Object.keys(src).length === 0) {
      delete next[key];
      continue;
    }
    const clean = {};
    for (const f of PROMO_PRICE_FIELDS) {
      if (!(f in src)) continue;
      const lim = PROMO_PRICE_LIMITS[f];
      if (PROMO_PRICE_ARRS.includes(f)) {
        const arr = src[f];
        if (Array.isArray(arr) && arr.length >= 1 && arr.length <= 4
            && arr.every(v => Number.isInteger(v) && v >= lim.min && v <= lim.max)) clean[f] = arr.slice();
      } else if (Number.isInteger(src[f]) && src[f] >= lim.min && src[f] <= lim.max) {
        clean[f] = src[f];
      }
    }
    // 上限不能小于最大预设档，否则前台选了预设档反而下单被挡
    if (clean.showPacks && clean.showMax && clean.showMax < Math.max(...clean.showPacks)) clean.showMax = Math.max(...clean.showPacks);
    if (clean.clickPacks && clean.clickMax && clean.clickMax < Math.max(...clean.clickPacks)) clean.clickMax = Math.max(...clean.clickPacks);
    if (Object.keys(clean).length) next[key] = clean;
    else delete next[key];
  }
  try { writeJSON('promo-price.json', next); }
  catch (e) { return res.status(500).json({ error: '保存失败：' + e.message }); }
  res.json({ ok: true, slots: promoPriceView() });
});

app.post('/api/admin/ads/:id/toggle', requireAdmin, (req, res) => {
  const a = ads.find(x => x.id === req.params.id);
  if (!a) return res.status(404).json({ error: '广告不存在' });
  // 排队中的兑换单还没轮到它：手动「启用」等于插队，队列会乱。等前面那单投完会自动扶正。
  if (a.source === 'redeem' && a.queued) {
    return res.status(400).json({ error: '这单还在排队，等前一位投完会自动开始；要取消请点「撤下并退款」' });
  }
  a.active = a.active === false;
  saveAds();
  res.json(adListJson());
});

// 同一位内上移 / 下移。
// 只在「同类」广告之间换位（自营 ↔ 自营、兑换 ↔ 兑换）：后台已经把两类拆到两个页面，
// 如果还按全量列表相邻交换，站长点「上移」时位置可能被看不见的兑换单吃掉，看起来像没反应。
app.post('/api/admin/ads/:id/move', requireAdmin, (req, res) => {
  const a = ads.find(x => x.id === req.params.id);
  if (!a) return res.status(404).json({ error: '广告不存在' });
  const dir = (req.body && req.body.dir) === 'down' ? 1 : -1;
  const list = adsOfSlot(a.slot);
  const i = list.findIndex(x => x.id === a.id);
  if (i < 0) return res.json(adListJson());
  const sameKind = x => (x.source === 'redeem') === (a.source === 'redeem');
  let j = -1;
  for (let k = i + dir; k >= 0 && k < list.length; k += dir) {
    if (sameKind(list[k])) { j = k; break; }
  }
  if (j < 0) return res.json(adListJson());
  [list[i], list[j]] = [list[j], list[i]];
  list.forEach((x, k) => { x.sort = k; });
  saveAds();
  res.json(adListJson());
});

// 后台撤下推广单（「产品推荐」页的撤下按钮、删除兑换广告都走这里）：
// 退款口径和作者自己点「撤下」完全一致（剩余曝光 / 点击按下单时锁的单价退回）。
// 2026-12-12：不再额外发站内信——站长悄悄撤，不打扰作者；原因见函数内注释。
function adminCancelPromo(r) {
  const ad = ads.find(a => a.id === r.adId);
  if (ad) { ad.active = false; ad.queued = false; }
  const back = refundRedemption(r, 'cancelled');   // 必须在这支广告还在 ads 里时调用，否则剩余额度读不到
  // 2026-12-12 站长定：后台撤下推广单一律静默，不发站内信。
  // 为什么：代投单作者本就不知情，撤下后再通知反而暴露了站长的投放动作；付费单的退款
  // 由 refundRedemption 走 addPoints 记进「分享明细」，作者自己能查到，不必再推一条消息。
  // 作者自己撤下走 /api/me/ads/:id/cancel，本来就不发通知，两边口径一致。
  if (ad) saveAds();
  promoteQueued(r.slot);   // 撤的正好是独占位在投单，队头立刻接上
  return back;
}

app.delete('/api/admin/ads/:id', requireAdmin, (req, res) => {
  const idx = ads.findIndex(x => x.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: '广告不存在' });
  const removed = ads[idx];
  // 先结算退款再删除：refundRedemption 要读这支广告的 budget / clickLeft，
  // 删完再退会把剩下的额度全算成已用（以前就是这个顺序，导致后台删兑换广告一分都不退）。
  let refunded = 0;
  if (removed.source === 'redeem' && removed.redemptionId) {
    const r = redemptions.find(x => x.id === removed.redemptionId);
    if (r && (r.status === 'active' || r.status === 'queued')) refunded = adminCancelPromo(r);
  }
  ads.splice(idx, 1);
  removeUpload(removed.image);
  renumberAds(removed.slot);
  // 清掉已删广告的 PV/UV 明细，不让统计文件无限膨胀
  Object.keys(adStats).forEach(d => { if (adStats[d]) delete adStats[d][removed.id]; });
  scheduleAdStatsSave();
  saveAds();
  res.json({ ...adListJson(), refunded });
});

// 站长代投核心（后台「＋站长代投」与前台详情页「站长视角 · 点亮一天」共用）：
// 把任意一件已上线的作品挂到某个推荐位，挂 1-30 天（买断位固定 1 天），到期自动下线。
// 与作者自荐单（POST /api/redeem）的区别：
//   - 不扣灯火、不退款、不进消耗统计（订单 price=0 + comp:true，退款/巡检/下发各处都认这个标记）
//   - 不占作者「同时最多 N 条在投」的额度（那是给付费投放的公平性约束）
//   - 其余排队 / 独占 / 展示 / 统计口径与付费单完全一致：首页第一格被占用时照样进队列，
//     排队等待不占天数；前台渲染的就是同款「推荐」作品卡。
//   - prio 是这一条的展示优先级（让位买家 / 齐平随机 / 优先这条），默认让位买家，
//     只影响同一个位上「谁先被挑中」，不动扣费与期限，见 applyPromoPriority。
// 成功返回 { ok, id, queued, queuePos, prio }；失败返回 { error }（可带 status）。
function createCompPromo(opts) {
  const body = opts || {};
  // 批量挂多个位时（comp-batch）：各单只改内存，落盘交给调用方循环结束后一次性保存
  const deferSave = body._defer === true;
  const workId = String(body.workId || '');
  const slot = REDEEM_SALE_KEYS.includes(String(body.slot || '')) ? String(body.slot) : '';
  if (!slot) return { error: '请选择推荐位' };
  const prio = COMP_PRIO_MODES.includes(String(body.prio || '')) ? String(body.prio) : 'user';
  const cfg = redeemCfg(slot);
  if (cfg.onSale === false || cfg.offSale) return { error: cfg.offSale ? '这个位置只做商业广告投放，不对个人作品开放' : (cfg.pendingNote || '这个位置还没开放') };
  // 买断位（梦友推荐·点亮一天）固定 1 天：后台代投弹窗默认填 7 天，这里统一压回 1，
  // 免得站长顺手给「点亮一天」挂成 7 天，和这个位的口径（顶一天）对不上。
  let days;
  if (cfg.fixedDays) {
    days = Math.min(cfg.maxDays || 1, cfg.defaultDays || 1);
  } else {
    const daysRaw = Math.round(Number(body.days));
    if (!Number.isFinite(daysRaw) || daysRaw < 1 || daysRaw > ADMIN_COMP_MAX_DAYS) {
      return { error: `天数填 1-${ADMIN_COMP_MAX_DAYS} 之间的整数` };
    }
    days = daysRaw;
  }
  const work = works.find(w => w.id === workId);
  if (!work || work.deleted) return { error: '作品不存在' };
  if (!isVisible(work)) return { error: '这件作品还没正式上线，上线后才能投放' };

  // 定点投放（2026-12-29 站长）：站长代投也能选「投给哪个城市 / 省份 / 海外」。
  // 与作者自投共用 data/geo-audience.json 白名单和 adGeoOf/geoAudienceMatch 下发过滤，
  // 默认不选 = 全部访客；多选取并集，命中任一地区即展示，不收加价（代投本就不扣灯火）。
  const geoRaw = body.geo;
  const geoKeys = [...new Set((Array.isArray(geoRaw) ? geoRaw : (geoRaw ? [geoRaw] : []))
    .map(k => String(k || '').trim()).filter(Boolean))];
  if (geoKeys.length > 30) return { error: '投放地区选得太多了，请精简后再试' };
  const geoItems = [];
  for (const k of geoKeys) {
    const t = geoAudienceTargetOf(k);
    if (!t) return { error: '投放地区选项不存在，请刷新页面重新选择' };
    geoItems.push(t);
  }
  const geoTarget = geoItems.length ? {
    type: 'multi',
    keys: geoItems.map(t => t.key),
    label: geoItems.map(t => t.label).join('、'),
    items: geoItems.map(t => ({ key: t.key, type: t.type, label: t.label, prov: t.prov || '', city: t.city || '', country: t.country || '' }))
  } : null;

  expireRedemptions();   // 先把到期 / 投完的收尾，空位才能算准
  promoteQueued(slot);

  // 同作品同位置不重复挂（作者自己的付费单和之前的代投单都算）
  if (redemptions.some(r => (r.status === 'active' || r.status === 'queued') && r.workId === workId && r.slot === slot)) {
    return { error: '这件作品已经在这个位置投放或排队了' };
  }

  const activeInSlot = redemptions.filter(r => r.slot === slot && r.status === 'active').length;
  const occupied = cfg.exclusive ? !!slotActiveRedemption(slot) : !!(cfg.capacity > 1 && activeInSlot >= cfg.capacity);
  if (cfg.capacity > 1 && occupied && slotQueue(slot).length >= (cfg.maxQueued || 0)) {
    return { error: `这个位置已满：展示 ${cfg.capacity} 席 + 排队最多 ${cfg.maxQueued || 0} 人` };
  }
  const now = Date.now();
  const redemptionId = 'rd' + now.toString(36) + Math.random().toString(36).slice(2, 6);
  const adId = 'ad' + now.toString(36) + Math.random().toString(36).slice(2, 6);
  const img = work.thumb || work.image || '';
  const adAuthorName = displayNameOf(work.author) || '';   // 代投也按作者自荐露出署名
  const ad = {
    id: adId,
    slot,
    kind: img ? 'image' : 'text',
    title: workPureName(work) || work.title,
    authorName: adAuthorName,
    // 同作者自荐位：小字也优先一句话（titleTag），口径与作者下单一致（2026-12-01）
    desc: truncateText(work.titleTag || work.prompt || work.desc || '', 60),
    image: img,
    url: '/w/' + encodeURIComponent(work.id),
    extUrl: false,            // 代投只走站内详情页，不带外链
    link: '',
    workId: work.id,
    cta: '看看这个作品',
    active: !occupied,
    queued: occupied,
    source: 'redeem',         // 前台当「推荐」卡渲染，与作者买的同款
    comp: true,               // 站长代投标记：不计费、不退款、不按额度判活
    geo: geoTarget,           // 定点投放：只投给所选城市 / 省份 / 海外的访客（null = 全部访客）
    prio,                     // 这条代投的展示优先级（user 让位 / tie 齐平 / owner 抢位）
    ownerId: work.userId,
    redemptionId,
    budget: 0,                // 没有额度概念：存活只看 endsAt（redeemAdAlive / expireRedemptions 已认 comp）
    clickLeft: 0,
    endsAt: occupied ? 0 : now + days * 86400e3,
    sort: adsOfSlot(slot).length,
    clicks: 0,
    createdAt: new Date(now).toISOString()
  };
  ads.push(ad);
  if (!deferSave) saveAds();
  redemptions.push({
    id: redemptionId, adId, userId: work.userId, workId: work.id, slot,
    views: 0, clicks: 0, showPrice: 0, clickPrice: 0, price: 0,
    comp: true,
    geo: geoTarget,           // 与 ad.geo 同一份快照，后台投放单可查这次定点投给了哪
    prio,                     // 与 ad.prio 同一口径：后台列表按它标「让位 / 齐平 / 优先这条」
    // 站长代投同样留一份发布者身份快照（口径同上，留档 3 年）
    publisher: (() => {
      const owner = users.find(u => u.id === work.userId) || {};
      return {
        userId: work.userId, username: owner.username || '', nickname: owner.nickname || '',
        phoneHash: owner.phoneHash || '', phoneVerified: !!owner.phoneHash,
        regIp: owner.regIp || '', workId: work.id, workTitle: work.title, at: now
      };
    })(),
    used: 0, clickUsed: 0, status: occupied ? 'queued' : 'active',
    createdAt: now,
    startsAt: occupied ? 0 : now,
    endsAt: occupied ? 0 : ad.endsAt,
    days,
    daysPicked: false
  });
  if (!deferSave) saveRedemptions();
  // 告诉作者：站长把你的作品放上推荐位了（免费）。用固定 key，重启重放也不会重复发
  addNotice(work.userId, {
    kind: 'ad',
    key: `ad-compstart-${redemptionId}`,
    title: `你的作品被站长推荐到「${cfg.name}」`,
    text: `「${work.title}」由站长代投到「${cfg.name}」${geoTarget ? `（定点投给 ${geoTarget.label} 的访客）` : ''}，最多展示 ${days} 天，这次推荐不消耗你的灯火。`
      + (occupied
        ? '这个位置目前有人在投，你的作品在队列里，轮到后开始计时；在「推荐」里可以随时查看或撤下。'
        : '在「推荐」里能看到实时曝光 / 点击，不想投了也可以随时撤下。'),
    workId: work.id
  }, deferSave);
  const queuedPos = occupied ? slotQueue(slot).findIndex(r => r.id === redemptionId) + 1 : 0;
  return { ok: true, id: redemptionId, queued: occupied, queuePos: queuedPos, prio, geo: geoTarget };
}

app.post('/api/admin/redemptions/comp', requireAdmin, (req, res) => {
  const out = createCompPromo(req.body || {});
  if (out.error) return res.status(out.status || 400).json({ error: out.error });
  res.json({ ...out, ...adListJson() });
});

// 一次挂多个位（2026-12-25）：弹窗勾了 5 个位以前要连发 5 个 POST，每个都同步写盘、串行等回包，
// 20 个位时又慢又看不到进度。改成一个请求：循环建单（只改内存）→ 最后统一落盘一次，逐位回结果。
app.post('/api/admin/redemptions/comp-batch', requireAdmin, (req, res) => {
  const body = req.body || {};
  const workId = String(body.workId || '').trim();
  if (!workId) return res.status(400).json({ error: '先选一件作品' });
  const slotsIn = Array.isArray(body.slots) ? body.slots : [];
  const slots = [];
  slotsIn.forEach(s => { const k = String(s || '').trim(); if (k && !slots.includes(k)) slots.push(k); });
  if (!slots.length) return res.status(400).json({ error: '至少勾一个推荐位' });
  if (slots.length > 30) return res.status(400).json({ error: '一次最多挂 30 个位' });
  const results = [];
  let added = 0;
  for (const slot of slots) {
    let out;
    try { out = createCompPromo({ workId, slot, days: body.days, prio: body.prio, geo: body.geo, _defer: true }); }
    catch (e) { out = { error: '提交失败：' + (e && e.message || '未知错误') }; }
    if (out && out.error) results.push({ slot, ok: false, error: out.error });
    else { added++; results.push({ slot, ok: true, queued: !!out.queued, queuePos: out.queuePos || 0, prio: out.prio || 'user' }); }
  }
  if (added) {
    try { saveAds(); saveRedemptions(); saveNotices(); } catch (e) { console.error('[comp-batch] 保存失败', e && e.message); }
  }
  res.json({ ok: added > 0, added, results, ...adListJson() });
});

// ---------- 前台详情页「站长视角」卡 · 点亮一天（2026-12-23 站长） ----------
// 站长在作品详情页直接点亮这件作品：等价于后台「＋站长代投」挂到「梦友推荐」（spotlight 买断位固定 1 天，
// comp=true 不扣灯火、不占作者名额）。权限按前台登录的站长账号（isSiteOwner）判，不要求后台票据；
// 与 PUT/DELETE /api/works/:id 的站长口径一致，并单独写一笔 admin-audit.json 留痕。
// 状态（供详情接口下发 / 点亮后回执）：这件作品当前在「梦友推荐」的投放单；comp 区分站长代投 / 作者自己投放。
function spotlightStateOfWork(workId) {
  const r = redemptions.find(x => x.workId === workId && x.slot === 'spotlight' && (x.status === 'active' || x.status === 'queued'));
  if (!r) return null;
  if (r.status === 'active' && r.endsAt && r.endsAt <= Date.now()) return null;   // 到点还没巡检收尾：不再当在投
  return {
    status: r.status,
    comp: r.comp === true,
    endsAt: r.endsAt || 0,
    queuePos: r.status === 'queued' ? (slotQueue('spotlight').findIndex(x => x.id === r.id) + 1) : 0
  };
}
function auditSiteOwnerWorkAction(req, user, method, url, what) {
  try {
    const f = path.join(DATA_DIR, 'admin-audit.json');
    let list = [];
    try { list = JSON.parse(fs.readFileSync(f, 'utf-8')); } catch { /* 首次为空 */ }
    if (!Array.isArray(list)) list = [];
    list.push({
      t: new Date().toISOString(), name: (user && user.username) || '站长', method, url,
      what, ip: clientIp(req)
    });
    if (list.length > 2000) list = list.slice(-2000);
    fs.writeFileSync(f, JSON.stringify(list));
  } catch { /* 审计失败不影响主流程 */ }
}
// 点亮：POST /api/works/:id/spotlight（prio 用 tie 齐平随机，跟站长代投弹窗里的常用选择一致）
app.post('/api/works/:id/spotlight', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!isSiteOwner(user)) return res.status(403).json({ error: '只有站长可以使用' });
  const w = works.find(x => x.id === req.params.id);
  if (!w || w.deleted) return res.status(404).json({ error: '作品不存在' });
  const out = createCompPromo({ workId: w.id, slot: 'spotlight', days: 1, prio: 'tie' });
  if (out.error) return res.status(out.status || 400).json({ error: out.error });
  auditSiteOwnerWorkAction(req, user, 'POST', '/api/works/' + w.id + '/spotlight',
    '站长前台点亮一天「' + String(w.title || w.id).slice(0, 40) + '」：梦友推荐 24 小时'
    + (out.queued ? '（排队第 ' + out.queuePos + ' 位）' : ''));
  res.json({ ok: true, queued: out.queued, queuePos: out.queuePos, spotlight: spotlightStateOfWork(w.id) });
});
// 站长视角「复制认领链接」（2026-12-24）：未归属作品一键拿到 /w/<id>?c=<暗号>，省掉手抄暗号再拼链接。
// 没设暗号时现场生成一个 8 位一次性暗号（≤10 位、避开易混字符、全局不撞号），存作品后返回链接；
// 只有站长前台登录态可调用，且仅限未归属 + 认领开放的作品，写过一笔 admin-audit 可倒查。
app.post('/api/works/:id/claim-link', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!isSiteOwner(user)) return res.status(403).json({ error: '只有站长可以使用' });
  const wkey = String(req.params.id || '');
  const w = works.find(x => x.id === wkey) || (workBySlug(wkey) || {}).work || null;
  if (!w || w.deleted) return res.status(404).json({ error: '作品不存在' });
  if (w.userId) return res.status(400).json({ error: '这件作品已有归属，不用认领链接' });
  if (!isClaimable(w)) return res.status(400).json({ error: '这件作品已关闭认领，请先在后台开放认领' });
  let created = false;
  if (!claimCodeOn(w)) {
    const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
    let code = '';
    for (let i = 0; i < 20; i++) {
      code = Array.from(crypto.randomBytes(8), b => alphabet[b % alphabet.length]).join('');
      if (!works.some(x => normClaimCode(x.claimCode) === normClaimCode(code))) break;
    }
    if (!code || works.some(x => normClaimCode(x.claimCode) === normClaimCode(code))) {
      return res.status(500).json({ error: '生成认领暗号失败，请重试' });
    }
    w.claimCode = code;
    saveWorks();
    created = true;
    auditSiteOwnerWorkAction(req, user, 'POST', '/api/works/' + w.id + '/claim-link',
      '站长前台生成认领暗号「' + String(w.title || w.id).slice(0, 40) + '」：' + code);
  }
  res.json({ ok: true, code: w.claimCode, created,
    url: '/w/' + encodeURIComponent(w.id) + '?c=' + encodeURIComponent(w.claimCode) });
});
// 撤下：DELETE /api/works/:id/spotlight —— 只撤站长代投单；作者自己付费投的「梦友推荐」请回后台「产品推荐」
app.delete('/api/works/:id/spotlight', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!isSiteOwner(user)) return res.status(403).json({ error: '只有站长可以使用' });
  const w = works.find(x => x.id === req.params.id);
  if (!w || w.deleted) return res.status(404).json({ error: '作品不存在' });
  const r = redemptions.find(x => x.workId === w.id && x.slot === 'spotlight' && (x.status === 'active' || x.status === 'queued'));
  if (!r) return res.status(400).json({ error: '这件作品当前没有点亮' });
  if (r.comp !== true) return res.status(400).json({ error: '这件作品的「梦友推荐」是作者自己投放的，请到后台「产品推荐」里撤下' });
  adminCancelPromo(r);
  auditSiteOwnerWorkAction(req, user, 'DELETE', '/api/works/' + w.id + '/spotlight',
    '站长前台撤下点亮一天「' + String(w.title || w.id).slice(0, 40) + '」的梦友推荐');
  res.json({ ok: true, spotlight: null });
});

// ---------- 前台详情页「站长视角」卡 · 站长代投（2026-12-29 站长） ----------
// 与后台「＋站长代投」共用 createCompPromo：不扣灯火、可多选位置与城市 / 省份 / 海外，
// 权限按前台登录的站长账号（isSiteOwner）判，不要求后台票据；每次操作写 admin-audit.json。
function compOptionsOfWork(workId) {
  return {
    geo: geoAudiencePayload(),
    slots: REDEEM_SLOTS.filter(c => !c.legacy && !c.offSale)
      .map(c => ({ key: c.key, name: c.name || c.key, where: c.where || '', fixedDays: c.fixedDays ? (c.defaultDays || 1) : 0 })),
    active: redemptions
      .filter(r => r.workId === workId && r.comp === true && (r.status === 'active' || r.status === 'queued'))
      .map(r => ({
        id: r.id, slot: r.slot, slotName: (redeemCfg(r.slot) || {}).name || r.slot,
        status: r.status, endsAt: r.endsAt || 0, days: redemptionDaysOf(r),
        geo: r.geo && r.geo.label ? r.geo.label : '',
        prio: r.prio || 'user'
      }))
  };
}
app.get('/api/works/:id/comp-options', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!isSiteOwner(user)) return res.status(403).json({ error: '只有站长可以使用' });
  const w = works.find(x => x.id === req.params.id);
  if (!w || w.deleted) return res.status(404).json({ error: '作品不存在' });
  res.set('Cache-Control', 'no-store');
  res.json({ ok: true, ...compOptionsOfWork(w.id) });
});
app.post('/api/works/:id/comp', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!isSiteOwner(user)) return res.status(403).json({ error: '只有站长可以使用' });
  const w = works.find(x => x.id === req.params.id);
  if (!w || w.deleted) return res.status(404).json({ error: '作品不存在' });
  const body = req.body || {};
  const out = createCompPromo({
    workId: w.id, slot: body.slot, days: body.days, prio: body.prio || 'tie', geo: body.geo
  });
  if (out.error) return res.status(out.status || 400).json({ error: out.error });
  const slotName = (redeemCfg(String(body.slot || '')) || {}).name || body.slot;
  const geoLabel = out.geo && out.geo.label ? '，定点 ' + out.geo.label : '';
  auditSiteOwnerWorkAction(req, user, 'POST', '/api/works/' + w.id + '/comp',
    '站长前台代投「' + String(w.title || w.id).slice(0, 40) + '」→ ' + slotName + geoLabel
    + (out.queued ? '（排队第 ' + out.queuePos + ' 位）' : ''));
  res.json({ ok: true, queued: out.queued, queuePos: out.queuePos, geo: out.geo || null,
    spotlight: spotlightStateOfWork(w.id), options: compOptionsOfWork(w.id) });
});
app.delete('/api/works/:id/comp', (req, res) => {
  const user = requireUser(req, res);
  if (!user) return;
  if (!isSiteOwner(user)) return res.status(403).json({ error: '只有站长可以使用' });
  const w = works.find(x => x.id === req.params.id);
  if (!w || w.deleted) return res.status(404).json({ error: '作品不存在' });
  const slot = String((req.body && req.body.slot) || req.query.slot || '');
  const r = redemptions.find(x => x.workId === w.id && x.comp === true
    && (x.status === 'active' || x.status === 'queued') && (!slot || x.slot === slot));
  if (!r) return res.status(400).json({ error: '这件作品当前没有站长代投单' });
  const slotName = (redeemCfg(r.slot) || {}).name || r.slot;
  adminCancelPromo(r);
  auditSiteOwnerWorkAction(req, user, 'DELETE', '/api/works/' + w.id + '/comp',
    '站长前台撤下「' + String(w.title || w.id).slice(0, 40) + '」在 ' + slotName + ' 的代投');
  res.json({ ok: true, spotlight: spotlightStateOfWork(w.id), options: compOptionsOfWork(w.id) });
});

// 改单条代投的展示优先级（2026-11-16）：后台列表里直接改，不用撤了重挂。
// 只对 comp 单有效；空串 = 跟随全局投放权重（老单的默认状态）。
// 改完两边一起写：ad.prio 决定前台挑谁（applyPromoPriority），r.prio 负责后台列表显示。
app.post('/api/admin/redemptions/:id/prio', requireAdmin, (req, res) => {
  const r = redemptions.find(x => x.id === req.params.id);
  if (!r) return res.status(404).json({ error: '投放单不存在' });
  if (r.comp !== true) return res.status(400).json({ error: '只有站长代投的单才有这条展示优先级' });
  const prio = String((req.body && req.body.prio) || '');
  if (prio !== '' && !COMP_PRIO_MODES.includes(prio)) return res.status(400).json({ error: '不认识的优先级' });
  r.prio = prio;
  const ad = ads.find(a => a.id === r.adId);
  // 排队中的单也写：轮到它时直接按新优先级参与挑选
  if (ad && ad.comp === true) ad.prio = prio;
  saveRedemptions();
  saveAds();
  res.json({ ok: true, prio, prioLabel: COMP_PRIO_LABEL[prio] || '跟随全局' });
});

// 投放单升降权（2026-11-18）：后台「产品推荐」列表里对任何在投 / 排队中的单（买家单、
// 代投单都行）单独调权重。升权 = 同位随机挑时约 3 倍概率、顺序位排前面；降权 = 约 1/3
// 概率、排位靠后——作品还照常上场、照常计费，只是不太显眼，不用拉下脸让朋友撤单。
// 与代投的 prio 正交（prio 管能不能上场，boost 管上场以后的权重），不动扣费与期限。
// 改完两边一起写：ad.boost 决定前台（加权随机 + 排序），r.boost 负责后台列表显示。
app.post('/api/admin/redemptions/:id/boost', requireAdmin, (req, res) => {
  const r = redemptions.find(x => x.id === req.params.id);
  if (!r) return res.status(404).json({ error: '投放单不存在' });
  const boost = String((req.body && req.body.boost) || '');
  if (boost && !PROMO_BOOSTS.includes(boost)) return res.status(400).json({ error: '不认识的权重档位' });
  r.boost = boost;
  const ad = ads.find(a => a.id === r.adId);
  // 排队中的单也写：轮到它时直接带权重上场
  if (ad) ad.boost = boost;
  saveRedemptions();
  saveAds();
  res.json({ ok: true, boost, boostLabel: PROMO_BOOST_LABEL[boost] || '正常' });
});

// 站长记曝光 / 记点击消耗：有些作品确实是营销性质，又不方便让朋友撤单，
// 站长把剩余额度手动记成「已投出」——次数记在「已消耗」（进度条分子）上，总额度不动，
// 剩余额度同步减少，扣完这单按正常口径投完下线。
// 2026-11-19 修：**纯记账，不动灯火**。买额度的钱在下单时已全额扣过（createRedeemCore 里
// addPoints(-price)），撤下时按剩余额度退；这里再扣一次等于同一批曝光收两遍钱，
// 作者会看到一条莫名的灯火支出。所以只改 ad.budget / clickLeft 与 r.used / clickUsed，
// 不发站内信（站长明确要求不惊动创作者），r.topups 记一笔 unit（锁价）方便对账。
// 只有站长能操作：名单管理员能进这一页看，但改别人订单的消耗记账是站长权限。
app.post('/api/admin/redemptions/:id/topup', requireAdmin, (req, res) => {
  if (!adminIsOwner(req)) return res.status(403).json({ error: '记曝光/记点击只有站长能操作' });
  const r = redemptions.find(x => x.id === req.params.id);
  if (!r) return res.status(404).json({ error: '投放单不存在' });
  if (r.comp) return res.status(400).json({ error: '站长代投单不计费，没有消耗可记' });
  if (r.paid) return res.status(400).json({ error: '现金直购单不走灯火，不能在这里记消耗' });
  if (r.status !== 'active' && r.status !== 'queued') return res.status(400).json({ error: '只有还在投 / 排队中的单能记消耗' });
  const ad = ads.find(a => a.id === r.adId);
  if (!ad) return res.status(400).json({ error: '这支投放的广告已经删除，没法记消耗' });
  // mode=view 记曝光（扣 budget）；mode=click 记点击（扣 clickLeft，曝光包带点击额度的也走这条）
  const mode = req.body && req.body.mode === 'click' ? 'click' : 'view';
  const addRaw = Math.round(Number(mode === 'click' ? (req.body && req.body.clicks) : (req.body && req.body.views)) || 0);
  if (!Number.isFinite(addRaw) || addRaw < 1 || addRaw > 10000) {
    return res.status(400).json({ error: '次数填 1-10000 之间的整数' });
  }
  const now = Date.now();
  if (mode === 'click') {
    const left = Math.max(0, ad.clickLeft || 0);
    if (left <= 0) return res.status(400).json({ error: '这单已经没有剩余点击额度了' });
    if (addRaw > left) return res.status(400).json({ error: `这单只剩 ${left} 次点击，最多记 ${left} 次`, left });
    const cfg = redeemCfg(r.slot);
    const clickPoints = typeof r.clickPoints === 'number' ? r.clickPoints : cfg.clickPoints;   // 下单锁价，外链单锁的是外链价
    // 2026-11-19 修：只记次数，不动灯火。钱在下单时已按全额扣过，撤下时按剩余额度退，
    // 这里再扣一次就是同一批曝光收两遍钱（流水会莫名多一笔支出），r.price 也不能跟着涨。
    ad.clickLeft = left - addRaw;
    r.clickUsed = Math.max(0, (r.clicks || 0) - ad.clickLeft);
    if (!Array.isArray(r.topups)) r.topups = [];
    r.topups.push({ at: now, by: adminTicketName(req) || '站长', clicks: addRaw, unit: clickPoints, mode: 'click' });
    let ended = false;
    if (ad.clickLeft <= 0 && (r.views || 0) === 0) {
      // 纯点击包投完静默下线，照常交接队列（曝光包点击记满只算点击额度用完，曝光继续投）
      ended = true;
      ad.active = false;
      ad.queued = false;
      r.status = 'used_up';
      r.endedAt = now;
      r.clickUsed = r.clicks || 0;
      promoteQueued(r.slot);
    }
    scheduleAdSave();
    saveRedemptions();
    return res.json({
      ok: true, added: addRaw, cost: 0, unit: clickPoints, left: ad.clickLeft, ended, mode,
      balance: shareStatsOf(r.userId).points, ...adListJson()
    });
  }
  if ((r.views || 0) <= 0) return res.status(400).json({ error: '这是纯点击包，没有曝光额度可记，请用「＋记点击」' });
  const left = Math.max(0, ad.budget || 0);
  if (left <= 0) return res.status(400).json({ error: '这单已经没有剩余曝光额度了' });
  if (addRaw > left) return res.status(400).json({ error: `这单只剩 ${left} 次曝光，最多记 ${left} 次`, left });
  const cfg = redeemCfg(r.slot);
  const showViews = Number(r.showViews) || cfg.showViews || 1;
  const showPoints = (typeof r.showPoints === 'number' ? r.showPoints : cfg.showPoints) + (Number(r.geoSurcharge) || 0);
  // 2026-11-19 修：同 click 分支——纯记账，不扣灯火、不涨 r.price（下单时已全额付过）
  // 总额度 r.views 不动：次数只记到「已消耗」，剩余额度从 ad.budget 里扣
  ad.budget = left - addRaw;
  // used 直接按「总额度 - 剩余额度」落账，和后台/前台实时口径永远一致（老单 used 字段可能没同步）
  r.used = Math.max(0, (r.views || 0) - ad.budget);
  if (!Array.isArray(r.topups)) r.topups = [];
  r.topups.push({ at: now, by: adminTicketName(req) || '站长', views: addRaw, unit: Math.round(showPoints / showViews * 100) / 100, mode: 'view' });
  let ended = false;
  if (ad.budget <= 0) {
    ended = true;
    ad.active = false;
    ad.queued = false;
    // 静默收尾：不走 finishRedemption，避免它给作者发「曝光投完了」的站内信
    r.status = 'used_up';
    r.endedAt = now;
    r.used = r.views || 0;
    r.clickUsed = Math.max(0, (r.clicks || 0) - (ad.clickLeft || 0));
    promoteQueued(r.slot);   // 独占位空出来，队头照常接上
  }
  scheduleAdSave();
  saveRedemptions();
  res.json({
    ok: true, added: addRaw, cost: 0, used: r.used, left: ad.budget, ended, mode: 'view',
    balance: shareStatsOf(r.userId).points, ...adListJson()
  });
});

// 投放者画像（代投弹窗里选中作品后拉一下，看这位作者在本站投过什么包、多少次）。
// 数字全历史：含已结束 / 已撤，不只是当前窗口。
app.get('/api/admin/promo-buyer/:userId', requireAdmin, (req, res) => {
  const u = users.find(x => x.id === req.params.userId);
  if (!u) return res.status(404).json({ error: '账号不存在' });
  res.json({
    userId: u.id,
    name: u.nickname || u.username || '未命名',
    username: u.username || '',
    ...promoBuyerStatsOf(u.id)
  });
});

// 「产品推荐」页的撤下按钮：按订单 id 撤（排队中的单也建好了广告，但 adId 不好当入口用，
// 订单 id 才是这一单的稳定标识）。后台撤下和用户自己撤下走同一套退款 + 队列交接。
app.post('/api/admin/redemptions/:id/cancel', requireAdmin, (req, res) => {
  const r = redemptions.find(x => x.id === req.params.id);
  if (!r) return res.status(404).json({ error: '投放单不存在' });
  if (r.status !== 'active' && r.status !== 'queued') return res.status(400).json({ error: '这单已经结束了，不用再撤' });
  const refunded = adminCancelPromo(r);
  res.json({ ok: true, refunded, ...adListJson() });
});


// 后台用户搜索打分（2026-12-25）：「后台搜人不准、也比较慢」——0 = 不命中；
// 分档 完全相等(100) > 前缀(80) > 包含(60) > 全拼整名(50) > 全拼前缀(45) > 全拼中间(40) > 声母前缀(30) > 声母中间(25)。
// 复用全站搜索同一张汉字→拼音表（search-rank.js）：中文能直接搜，打全拼（zhangsan）或声母（zs）也能搜出中文昵称 / 账号。
// 多个词用空格隔开时按 AND 语义（每个词都得命中任一字段），返回各词得分之和。
// 2026-12-29：登录别名 alias（自己起的好记名字，如「懒得记」）也纳入搜索——站长按别名搜不到人。
function adminUserMatchScore(u, tokens) {
  const rawFields = [String(u.username || '').toLowerCase(), String(u.nickname || '').trim().toLowerCase(), String(u.alias || '').trim().toLowerCase(), String(u.id || '').toLowerCase()].filter(Boolean);
  if (!rawFields.length) return 0;
  let sylFields = null;   // 拼音切分按需建：原文已经命中高分（≥60）就不用再切拼音
  let total = 0;
  for (const tok of tokens) {
    let best = 0;
    for (const raw of rawFields) {
      const at = raw.indexOf(tok);
      if (at < 0) continue;
      const sc = at > 0 ? 60 : (raw.length === tok.length ? 100 : 80);
      if (sc > best) best = sc;
    }
    // 只有纯拉丁字母 / 数字串才走拼音（汉字词条走上面的原文匹配即可）
    if (best < 60 && /^[a-z0-9]+$/.test(tok) && /[a-z]/.test(tok)) {
      if (!sylFields) sylFields = rawFields.map(raw => unitsOf(normSearchText(raw))).filter(units => units.some(Boolean));
      for (const units of sylFields) {
        let last = units.length - 1;
        while (last >= 0 && !units[last]) last--;
        if (last < 0) continue;
        const mf = matchFull(units, tok);
        if (mf) {
          const whole = mf.pos === 0 && mf.end > last;
          const sc = whole ? 50 : (mf.pos === 0 ? 45 : 40);
          if (sc > best) best = sc;
        }
        if (tok.length >= 2) {
          const ma = matchAbbr(units, tok);
          if (ma) {
            const sc = ma.pos === 0 ? 30 : 25;
            if (sc > best) best = sc;
          }
        }
      }
    }
    if (!best) return 0;
    total += best;
  }
  return total;
}

// ---- 用户管理（含灯火明细，2026-11-21 两页合并）----
// 一个表头可点的用户表：账号 / 灯火台账 / 作品 / 注册 / 活跃 / IP / 操作；q 走服务端搜索（含拼音），分页每页 20 条
// 2026-12-25 站长「后台搜人不准、也比较慢」：
//   ① 先筛人再算明细：以前是全部用户先跑一遍灯火台账 + shareStatsOf（每人一次 shareBoard，用户越多越慢）
//      再按 q 扔掉；现在 q / 来源 / 范围都在原始 users 上判，只有命中的人才算明细；消耗也按台账聚合一次，不逐人扫全表。
//   ② 打拼音能搜汉字，且按匹配好坏排前面（完全相等 → 前缀 → 包含 → 全拼 → 声母），不再只按活跃时间排。
app.get('/api/admin/users', requireAdmin, async (req, res) => {
  const qTokens = String(req.query.q || '').trim().toLowerCase().split(/\s+/).filter(Boolean).slice(0, 5);
  const hasQ = qTokens.length > 0;
  const src = normFrKey(req.query.src);   // 按来源渠道筛：链接来的和兑换码来的都在这里
  const sort = String(req.query.sort || 'active');   // 表头点击排序：活跃 / 注册 / 灯火台账各列，Desc/Asc 切换升降序
  const hasWorks = req.query.hasWorks === '1';   // 只看投过作品的人
  const hasLights = req.query.hasLights === '1'; // 只看有灯火往来的人（原来灯火明细页的默认筛选）
  const pageSize = Math.max(20, Math.min(100, parseInt(req.query.pageSize, 10) || 20));   // 2026-11-26 放开：前端可选每页 20/50/100
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  // 灯火台账跟原来的「灯火明细」页共用一套计算，合并后一张表直接拿到所有来源 / 消耗列
  const ledger = buildPointsLedger();
  const ledgerById = new Map(ledger.rows.map(r => [r.id, r]));
  // 同 IP 疑似同一用户：按注册 IP 聚类。老账号只有哈希（regIp），2026-11-09 起建号
  // 同时有原始 IP（regIpRaw），两种都成组取并集；管理后台只读展示，不写数据。
  const ipGroups = {};
  users.forEach(u => {
    if (u.regIp) (ipGroups['h:' + u.regIp] = ipGroups['h:' + u.regIp] || []).push(u.username);
    if (u.regIpRaw) (ipGroups['r:' + u.regIpRaw] = ipGroups['r:' + u.regIpRaw] || []).push(u.username);
  });
  const ipPeersOf = u => {
    const s = new Set();
    if (u.regIp) (ipGroups['h:' + u.regIp] || []).forEach(n => { if (n !== u.username) s.add(n); });
    if (u.regIpRaw) (ipGroups['r:' + u.regIpRaw] || []).forEach(n => { if (n !== u.username) s.add(n); });
    return [...s];
  };
  const todayKey = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10); // 北京时间的今天
  // 作品数只扫一遍作品表建索引，不能对每个用户各 filter 一次（用户 × 作品）。
  // 标题明细不在列表接口返回，点用户时再走 /api/admin/users/:id/works 按需查。
  const workCountById = new Map();
  works.forEach(w => workCountById.set(w.userId, (workCountById.get(w.userId) || 0) + 1));
  // 消耗（投放扣的 + 送出打赏）按台账各聚合一次：原来 consumedLightsOf 对每个人各扫一遍全量流水。
  const promoSpentById = new Map();
  for (const r of redemptions) promoSpentById.set(r.userId, (promoSpentById.get(r.userId) || 0) + Math.max(0, (Number(r.price) || 0) - (Number(r.refunded) || 0)));
  const tipOutById = new Map();
  for (const t of tips) {
    if (t.via === 'ad') continue;   // 看广告代送不扣观众口袋
    tipOutById.set(t.fromUserId, (tipOutById.get(t.fromUserId) || 0) + (Number(t.amount) || 0));
  }
  // 先筛人（q / 来源）：这一步只读原始用户字段，不碰消耗 / 勋章 / IP 这些贵计算
  const matched = [];
  for (const u of users) {
    if (src && (u.acqFr || '') !== src) continue;
    let score = 0;
    if (hasQ) {
      score = adminUserMatchScore(u, qTokens);
      if (!score) continue;
    }
    matched.push({ u, score });
  }
  const totalAll = matched.length;   // 搜索/来源筛选后的人数（不含「只看有作品 / 只看有灯火」），页眉用「共 X 位（全部 Y 位）」
  const lightKeys = ['points', 'checkin', 'wxbind', 'pwa', 'ghBind', 'adTotal', 'adToday', 'tipIn', 'tipOut', 'adminNet', 'promoSpent'];
  const picked = [];
  for (const { u, score } of matched) {
    if (hasWorks && !(workCountById.get(u.id) > 0)) continue;
    const led = ledgerById.get(u.id) || {};
    if (hasLights && !lightKeys.some(k => Number(led[k]) || 0)) continue;
    // 排序只用到下面这些轻量字段；整行（勋章 / 同 IP / 消耗明细 / 作品标题）等分页切完只给当前这一页拼
    picked.push({
      u, led, score,
      name: displayNameOf(u.username),
      createdAt: u.createdAt,
      lastActiveAt: u.lastActiveAt || null,
      // 排序用的毫秒戳提前算好：比较器里每次 new Date 解析 × 上万次比较是隐性大头
      createdAtMs: Date.parse(u.createdAt) || 0,
      lastActiveMs: u.lastActiveAt ? (Date.parse(u.lastActiveAt) || 0) : 0,
      points: led.points || 0,
      checkin: led.checkin || 0,
      wxbind: led.wxbind || 0,
      ghBind: led.ghBind || 0,
      pwa: led.pwa || 0,
      adTotal: led.adTotal || 0,
      adToday: led.adToday || 0,
      tipIn: led.tipIn || 0,
      tipOut: led.tipOut || 0,
      adminNet: led.adminNet || 0,
      promoSpent: led.promoSpent || 0,
      spendTotal: (Number(led.tipOut) || 0) + (Number(led.promoSpent) || 0),
      works: workCountById.get(u.id) || 0,
      todayVisits: u.actDay === todayKey ? (u.actToday || 0) : 0,
      blockedCount: Array.isArray(u.blocked) ? u.blocked.length : 0
    });
  }
  // 排序：默认最近活跃；其余由后台表头点击切换，键与前端 data-usort / data-ua 一一对应
  // 带搜索词时先按匹配分排（完全相等 > 前缀 > 包含 > 全拼 > 声母），同分再按当前排序键。
  const numKeys = ['points', 'checkin', 'wxbind', 'ghBind', 'pwa', 'adTotal', 'adToday', 'tipIn', 'tipOut', 'adminNet', 'promoSpent', 'spendTotal', 'works', 'todayVisits', 'blockedCount'];
  const numMatch = sort.match(/^(\w+)(Asc|Desc)$/);
  const nameMatch = sort.match(/^name(Asc|Desc)$/);
  let baseCmp;
  if (sort === 'regNew') {
    baseCmp = (a, b) => b.createdAtMs - a.createdAtMs;
  } else if (sort === 'regOld') {
    baseCmp = (a, b) => a.createdAtMs - b.createdAtMs;
  } else if (sort === 'activeOld') {
    baseCmp = (a, b) => {
      const ta = a.lastActiveMs || Infinity, tb = b.lastActiveMs || Infinity;
      if (ta !== tb) return ta - tb;
      return a.createdAtMs - b.createdAtMs;
    };
  } else if (nameMatch) {
    const sign = nameMatch[1] === 'Asc' ? 1 : -1;
    baseCmp = (a, b) => String(a.name).localeCompare(String(b.name), 'zh-CN') * sign || b.createdAtMs - a.createdAtMs;
  } else if (numMatch && numKeys.includes(numMatch[1])) {
    const field = numMatch[1], asc = numMatch[2] === 'Asc';
    baseCmp = (a, b) => {
      const av = Number(a[field]) || 0, bv = Number(b[field]) || 0;
      if (av !== bv) return asc ? av - bv : bv - av;
      return b.createdAtMs - a.createdAtMs;
    };
  } else {
    // active（默认）：最近活跃的排前面，没活跃记录的按注册时间垫底
    baseCmp = (a, b) => {
      if (b.lastActiveMs !== a.lastActiveMs) return b.lastActiveMs - a.lastActiveMs;
      return b.createdAtMs - a.createdAtMs;
    };
  }
  picked.sort(hasQ ? ((a, b) => (b.score - a.score) || baseCmp(a, b)) : baseCmp);
  const total = picked.length;
  // 整行只给当前这一页的人拼（原来是对全部用户先拼完整行再切页 / 再按 q 扔，用户上万时白算一大半）
  const users2 = picked.slice((page - 1) * pageSize, page * pageSize).map(({ u, led }) => {
    const promoSpent = promoSpentById.get(u.id) || 0;
    const tippedOut = tipOutById.get(u.id) || 0;
    return {
      ...led,
      id: u.id,
      username: u.username,
      name: displayNameOf(u.username),
      alias: u.alias || '',
      points: led.points || 0,   // 与 shareStatsOf(u.id).points 同源（shareData.users[u.id].points），不再为每人各跑一次 shareBoard
      createdAt: u.createdAt,
      lastActiveAt: u.lastActiveAt || null,
      // 最后活跃端：老用户没这个字段（功能上线前没记），前端显示「—」
      lastClient: u.lastClient && u.lastClient.kind
        ? { kind: u.lastClient.kind, text: CLIENT_TEXT[u.lastClient.kind] || u.lastClient.kind, at: u.lastClient.at || null }
        : null,
      todayVisits: u.actDay === todayKey ? (u.actToday || 0) : 0,
      consumed: { total: promoSpent + tippedOut, promo: promoSpent, tip: tippedOut },
      spendTotal: (Number(led.tipOut) || 0) + (Number(led.promoSpent) || 0),
      works: workCountById.get(u.id) || 0,
      isOwner: isSiteOwner(u),   // 站长：屏蔽作品时按 3 分计（首页最新降权用）
      blockedCount: Array.isArray(u.blocked) ? u.blocked.length : 0,
      tags: Array.isArray(u.tags) ? u.tags : [],
      // 勋章：后台据此在标签编辑里显示「待确认 / 已颁发」的一键开关（勋章标签不进标签库，防被改名/删除）
      ghBadge: (() => {
        const r = shareRecOf(u.id);
        return { tag: GH_BADGE_TAG, stars: GH_BADGE_STARS, granted: !!r.ghBadgeAt, pending: !!r.ghBadgeApplyAt };
      })(),
      // 造梦勋章：已点亮的那些（badges.json 里记了就算；L1/L2 是用户自己打开勋章页时补录的）
      badges: (() => {
        const rec = (badgeData.users && badgeData.users[u.id]) || {};
        return BADGE_DEFS.filter(d => rec[d.key]).map(d => ({ key: d.key, name: d.name, t: d.t, icon: d.icon }));
      })(),
      acqFr: u.acqFr || '',
      acqFrName: u.acqFr ? frNameOf(u.acqFr) : '',
      regFrom: u.regFrom || '',
      acqAt: u.acqAt || '',
      // IP：注册那次请求的原始出口 + 最近一次活跃请求的出口（仅后台可见）
      regIpRaw: u.regIpRaw || '',
      lastIp: u.lastIp || '',
      lastIpAt: u.lastIpAt || null,
      sameIp: ipPeersOf(u)
    };
  });
  // 归属地按需查（离线库，带缓存）：只在当前这一页的 20 个人里查，不写进用户档案，
  // 库更新后老数据也自动跟着变；查不到（IPv6 / 内网 / 库外）就留空，前端只显示 IP。
  const wantIps = new Set();
  users2.forEach(u => { if (u.regIpRaw) wantIps.add(u.regIpRaw); if (u.lastIp) wantIps.add(u.lastIp); });
  const placeMap = {};
  await Promise.all([...wantIps].map(async ip => { placeMap[ip] = await ipPlaceOf(ip); }));
  users2.forEach(u => {
    const reg = u.regIpRaw ? placeMap[u.regIpRaw] : null;
    const last = u.lastIp ? placeMap[u.lastIp] : null;
    u.regIpPlace = reg ? reg.place : '';
    u.regIpIsp = reg ? reg.isp : '';
    u.lastIpPlace = last ? last.place : '';
    u.lastIpIsp = last ? last.isp : '';
  });
  res.json({ users: users2, total, totalAll, page, pageSize, hasWorks, hasLights, ledgerTotals: ledger.totals });
});

// 用户管理列表只带作品数；展开某个用户时再查 TA 的作品标题，避免每页都全表过滤。
app.get('/api/admin/users/:id/works', requireAdmin, (req, res) => {
  const id = String(req.params.id || '');
  const u = users.find(x => x.id === id);
  if (!u) return res.status(404).json({ error: '用户不存在' });
  const list = works.filter(w => w.userId === id)
    .map(w => ({ id: w.id, title: w.title || '未命名作品', hidden: !!w.hidden || w.status === 'rejected' }));
  res.json({ works: list });
});

// ---- 单个用户的灯火余额（后台「送灯火 / 扣灯火」弹窗用）----
// 后台作品列表里点作者名也能给 TA 送灯火，但那一行手里只有作品数据，没有余额；
// 弹窗打开时现查一次这里。只回余额，不跑用户列表那套 IP / 作品 / 消耗统计。
app.get('/api/admin/users/balance', requireAdmin, (req, res) => {
  const u = users.find(x => x.id === String(req.query.id || ''));
  if (!u) return res.status(404).json({ error: '用户不存在' });
  res.json({
    id: u.id,
    username: u.username,
    name: displayNameOf(u.username),
    points: (shareData.users[u.id] || {}).points || 0   // 只读，不给没送过灯火的号凭空建记录
  });
});

// ---- 灯火明细总账（后台只读一页）----
// 站长要看的是「谁的灯火从哪来、花到哪去」，不是逐笔流水。逐笔流水只留最近 60 笔
// （share.json rec.log），拿它求和会把老用户算少，所以这里一律读各处的台账/计数器：
//   余额   share.json rec.points
//   签到   rec.checkin.total（累计签到灯火）+ rec.checkin.days（累计签到天数）
//   被送   tips.json 里 toUserId = 我 的打赏总额（含小程序「看广告代送」via='ad'，那确实进我账）
//   送出   tips.json 里 fromUserId = 我 且 via ≠ 'ad'（广告代送不扣观众口袋，不算 TA 花的）
//   站长送 rec.adminPoints（后台「送灯火 / 扣灯火」的净额：送 +、扣回 −，是净账不是单边）
//   投放   ad-redemptions.json 的 price − refunded（下单实付扣掉已退；在投还没烧完的也算了，钱已经扣了）
//   看广告 rec.adReward（今天 count 0~3 / 累计 total；total 是 2026-11-14 中途加的，之前的次数没有记录）
//        + tips.json 里 via='ad' 的「看广告替作品点灯」次数（观众自己没领灯，但确实看了一支广告；
//          2026-11-20 站长指出只看 adReward 会恒为 0，这里并进来才算真的「看广告累计」）
// 不含：作品被解锁的收入（lamp_in）、兑换码（gift）、签到以外的系统奖励（upload/star/os…），
// 这些在用户自己的「灯光明细」里能逐笔看到；这一页只回答站长最常问的那五个数。
// 灯火台账统一计算（2026-11-21）：用户管理 / 灯火明细合并成一张表后共用这一份口径
function buildPointsLedger() {
  const workById = new Map(works.map(w => [w.id, w]));
  // 作品数只扫一遍作品表：原来是 users.map 里每人 works.filter 一次（用户 × 作品），后台搜人卡就卡在这
  const workCountById = new Map();
  for (const w of works) workCountById.set(w.userId, (workCountById.get(w.userId) || 0) + 1);
  const workLabel = id => {
    const w = workById.get(id);
    return w ? (w.title || '未命名作品') : (id ? '已删作品 ' + String(id).slice(0, 6) : '作品已删');
  };
  // 按作品聚出笔数/盏数，给「被送 / 送出」的小字写清到底送给了哪件作品
  const bumpWork = (list, tip, amt) => {
    const id = tip.workId || '';
    let item = list.find(x => x.workId === id);
    if (!item) { item = { workId: id, title: workLabel(id), count: 0, amount: 0, adCount: 0 }; list.push(item); }
    item.count += 1;
    item.amount += amt;
    if (tip.via === 'ad') item.adCount += 1;
  };
  const rows = users.map(u => {
    const rec = shareData.users[u.id] || {};
    const ck = rec.checkin || {};
    const ar = rec.adReward || {};
    return {
      id: u.id,
      username: u.username,
      name: displayNameOf(u.username),
      isOwner: isSiteOwner(u),
      acctKind: isWxAuxUser(u) ? 'aux' : 'main',   // wx 开头 = 微信自动建的辅助号；自己注册的是主账号
      points: rec.points || 0,
      works: workCountById.get(u.id) || 0,
      checkin: Number(ck.total || 0),
      checkinDays: checkinDaysOf(u.id, ck),   // 走兜底：days 字段中途才加的，老账号要靠 maxStreak 补（站长 13 连签别再显示 6 天）
      checkinStreak: Number(ck.streak || 0),
      lastCheckin: ck.last || '',
      // 四个一次性来源：绑微信 +300 / 绑 GitHub +200（2026-11-16 起）/ 桌面 PWA 打开 +200 / 签到
      wxbind: rec.wxBindBonusAt ? WX_BIND_BONUS_POINTS : 0,
      wxBindAt: rec.wxBindBonusAt || '',
      ghBind: (u.github && u.github.id) ? 1 : 0,
      ghLogin: (u.github && u.github.login) || '',
      ghBonus: rec.ghBindBonusAt ? GH_BIND_BONUS_POINTS : 0,
      ghBonusAt: rec.ghBindBonusAt || '',
      pwa: rec.pwaBonusAt ? PWA_BONUS_POINTS : 0,
      pwaAt: rec.pwaBonusAt || '',
      // 看广告有两条互不相同的通道，都要算「看广告次数」：
      // ① /api/me/ad-reward 自己看广告领灯（今天 count 0~3 + 累计 total，total 2026-11-14 起才有）
      // ② /api/works/:id/tip-ad 看完广告替作品点灯（观众不扣灯、平台代送；累计从 tips 里数，历史可补）
      adToday: (ar.day === dateKey() && ar.day) ? Number(ar.count || 0) : 0,
      adSelfTotal: Number(ar.total || 0),
      adTipToday: (rec.tipAd && rec.tipAd.day === dateKey()) ? Number(rec.tipAd.count || 0) : 0,
      adTipTotal: 0,
      adTotal: Number(ar.total || 0),   // 下面加完 adTipTotal 再回填成两条通道之和
      tipIn: 0, tipInAd: 0, tipInCount: 0, tipInWorks: [],
      tipOut: 0, tipOutCount: 0, tipOutWorks: [],
      adminNet: Number(rec.adminPoints || 0),
      promoSpent: 0, promoOrders: 0, promoActive: 0,
      createdAt: u.createdAt || '',
      lastActiveAt: u.lastActiveAt || null
    };
  });
  const byId = new Map(rows.map(r => [r.id, r]));
  for (const t of tips) {
    const amt = Number(t.amount) || 0;
    const from = byId.get(t.fromUserId);
    if (from && t.via !== 'ad') { from.tipOut += amt; from.tipOutCount += 1; bumpWork(from.tipOutWorks, t, amt); }
    if (from && t.via === 'ad') { from.adTipTotal += 1; from.adTotal += 1; }
    const to = t.toUserId ? byId.get(t.toUserId) : null;
    if (to) {
      to.tipIn += amt; to.tipInCount += 1;
      if (t.via === 'ad') to.tipInAd += amt;
      bumpWork(to.tipInWorks, t, amt);
    }
  }
  // 作品名列表按笔数多的排前面，前端只展示前几个、其余折成「等 N 件」
  for (const r of rows) {
    r.tipInWorks.sort((a, b) => b.count - a.count || b.amount - a.amount);
    r.tipOutWorks.sort((a, b) => b.count - a.count || b.amount - a.amount);
  }
  for (const r of redemptions) {
    const u = byId.get(r.userId);
    if (!u) continue;
    u.promoOrders += 1;
    if (r.status === 'active' || r.status === 'queued') u.promoActive += 1;
    u.promoSpent += Math.max(0, (Number(r.price) || 0) - (Number(r.refunded) || 0));
  }
  const sum = k => rows.reduce((n, r) => n + (Number(r[k]) || 0), 0);
  return {
    rows,
    totals: {
      people: rows.length,
      points: sum('points'),
      checkin: sum('checkin'),
      wxbind: sum('wxbind'),
      pwa: sum('pwa'),
      ghBound: rows.reduce((n, r) => n + (r.ghBind ? 1 : 0), 0),
      ghBonus: sum('ghBonus'),
      tipIn: sum('tipIn'),
      tipOut: sum('tipOut'),
      adminNet: sum('adminNet'),
      promoSpent: sum('promoSpent'),
      adToday: sum('adToday'),
      adTipToday: sum('adTipToday'),
      adSelfTotal: sum('adSelfTotal'),
      adTipTotal: sum('adTipTotal'),
      adTotal: sum('adTotal')
    },
    generatedAt: new Date().toISOString()
  };}

app.get('/api/admin/points-ledger', requireAdmin, (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(buildPointsLedger());
});

// ---- 重置密码（后台手动兜底，不依赖邮件）----
// 场景：纯用户名/密码注册的用户忘了密码，账号又没绑可用邮箱 → 走提问通道找站长。
// 这里直接给账号写一个新的一次性临时密码，站长转告本人，用户登录后到「账号设置」自己改掉。
// · OAuth 建的号（passSet=false）也能重置：重置等于顺手给它开了密码登录，原来的 GitHub / Google 登录不受影响。
// · 明文密码只回给当前这次后台请求，不写站内消息（铃铛里的消息会长期留着，被旁人看到就白设了）。
app.post('/api/admin/users/reset-password', requireAdmin, (req, res) => {
  const u = users.find(x => x.id === String((req.body && req.body.id) || ''));
  if (!u) return res.status(404).json({ error: '用户不存在' });
  // 去掉 0/o/1/l/i 这类易混字符，方便站长口头或截图转告
  const CH = 'abcdefghjkmnpqrstuvwxyz23456789';
  const bytes = crypto.randomBytes(8);
  let pw = '';
  for (let i = 0; i < 8; i++) pw += CH[bytes[i] % CH.length];
  const salt = crypto.randomBytes(16).toString('hex');
  u.salt = salt;
  u.pass = hashPassword(pw, salt);
  const hadPassword = u.passSet !== false;
  u.passSet = true;                       // 重置后一定能用密码登录（OAuth 号等于顺手开了密码登录）
  u.passResetAt = new Date().toISOString();
  saveUsers();
  addNotice(u.id, {
    kind: 'system',
    title: '登录密码已被重置',
    text: '站长为你重设了登录密码。请向站长索取新的临时密码，登录后记得去「账号设置」里改成自己的密码。'
  });
  res.json({ ok: true, password: pw, username: u.username, name: displayNameOf(u.username), hadPassword });
});

// ---- 作者标签：后台给任意用户贴/摘标签；标签库支持新增、改名（改名同步所有人身上的标签） ----
app.post('/api/admin/users/tags', requireAdmin, (req, res) => {
  const u = users.find(x => x.id === String((req.body && req.body.id) || ''));
  if (!u) return res.status(404).json({ error: '用户不存在' });
  const raw = Array.isArray(req.body && req.body.tags) ? req.body.tags.slice() : [];
  // 企业认证闸（2026-11-17）：贴 / 摘都只有站长能做——徽章是站方资质背书，名单管理员不给这个权限
  const touchesCert = raw.includes(CERT_TAG) || (Array.isArray(u.tags) && u.tags.includes(CERT_TAG));
  if (touchesCert && !adminIsOwner(req)) {
    return res.status(403).json({ error: '企业认证只有站长能贴 / 摘', permDenied: true });
  }
  const certSubject = String((req.body && req.body.certSubject) || '').trim().slice(0, 40);
  const wantCert = raw.includes(CERT_TAG);
  // 首次贴企业认证必须带主体：没有主体名字，访客悬停徽章时就没法看「认证的是哪家公司」
  if (wantCert && !certSubject && !(u.cert && u.cert.subject)) {
    return res.status(400).json({ error: '贴企业认证要填认证主体（公司全称）' });
  }
  // 勋章 / 认证这类特殊标签先提到最前再清洗：不受「最多 6 个」限制（特殊标签 + 6 个手工标签），
  // 否则正好贴满 6 个的用户永远加不上勋章——被清洗截断在后面直接丢掉。
  const wantBadge = raw.includes(GH_BADGE_TAG);
  const specials = [wantBadge && GH_BADGE_TAG, wantCert && CERT_TAG].filter(Boolean);
  const plainRaw = raw.filter(t => t !== GH_BADGE_TAG && t !== CERT_TAG);
  const next = specials.length
    ? sanitizeTags([...specials, ...plainRaw], 6 + specials.length)
    : sanitizeTags(raw);
  const old = Array.isArray(u.tags) ? u.tags : [];
  const added = next.filter(t => !old.includes(t));
  const removed = old.filter(t => !next.includes(t));
  // 勋章标签：站长在这里「贴」= 确认颁发，「摘」= 不予/撤销。两种都算已处理并记档（ghBadgeAt），
  // 之后 applyGithubBadge 不再重复提报，免得来回拉锯。有勋章时永远排第一位——后台手工标签上限 6 个，排后面会被挤掉。
  const hasBadge = next.includes(GH_BADGE_TAG);
  const badgeAdded = added.includes(GH_BADGE_TAG);
  const badgeRemoved = removed.includes(GH_BADGE_TAG);
  if (hasBadge || badgeRemoved) {
    const rec = shareRecOf(u.id);
    rec.ghBadgeAt = new Date().toISOString();
    delete rec.ghBadgeApplyAt;
    saveShareNow();
  }
  // 企业认证落盘：贴标记主体与核验时间；只换主体名（等于重新核验）才刷新时间，原样重贴保留原时间
  const certAdded = wantCert && !(u.cert && u.cert.subject);
  const certRemoved = !wantCert && u.cert && u.cert.subject;
  if (wantCert) {
    const prev = u.cert || null;
    u.cert = {
      subject: certSubject || prev.subject,
      at: (!prev || (certSubject && certSubject !== prev.subject)) ? new Date().toISOString() : prev.at
    };
  } else if (u.cert) {
    delete u.cert;
  }
  // 特殊标签排最前（勋章 → 认证 → 手工标签）：卡片只露一枚，资质比荣誉更该先被看到
  u.tags = [...specials, ...next.filter(t => t !== GH_BADGE_TAG && t !== CERT_TAG)];
  saveUsers();
  // 贴标签 → 写进造梦编年史（公开荣誉，不涉数量）。
  // 编年史记「第一次」不记流水：每个标签只记**第一个**获得的人，
  // 之后别人再得到同名标签，只发本人站内消息，不再上公开页（荣誉徽章本身照常发放）。
  // 企业认证不进编年史：它是资质背书不是站点荣誉，而且家家都记「第一家」没有意义。
  const chronSeenTags = new Set(chronicle.map(e => String(e.tag || '')).filter(Boolean));
  added.forEach(t => {
    if (t === CERT_TAG || chronSeenTags.has(t)) return;
    chronSeenTags.add(t);
    addChronicleEvent({
      kind: 'tag', userId: u.id, username: u.username,
      name: displayNameOf(u.username), tag: t
    });
  });
  // 变动都通知本人（和认证开关一个口径），不带积分数字；勋章 / 企业认证单独一条，措辞不能和普通标签混
  const plainAdded = added.filter(t => t !== GH_BADGE_TAG && t !== CERT_TAG);
  const plainRemoved = removed.filter(t => t !== GH_BADGE_TAG && t !== CERT_TAG);
  if (badgeAdded) {
    addNotice(u.id, {
      kind: 'system',
      title: `获得勋章：${GH_BADGE_TAG}`,
      text: `站长已经确认你的 GitHub 仓库 ${GH_BADGE_STARS} star 门槛，勋章会展示在你的作品卡片、详情页和作者主页。`
    });
  } else if (badgeRemoved) {
    addNotice(u.id, { kind: 'system', title: `勋章已移除：${GH_BADGE_TAG}`, text: '站长移除了你账号上的勋章。' });
  }
  if (certAdded) {
    addNotice(u.id, {
      kind: 'system',
      title: `企业认证通过：${u.cert.subject}`,
      text: `站长已核验你提交的资质，「${CERT_TAG}」徽章会展示在你的作品卡片、详情页和作者主页上。`
    });
  } else if (certRemoved) {
    addNotice(u.id, { kind: 'system', title: '企业认证已取消', text: '站长取消了你账号上的企业认证，徽章会一并撤下。' });
  }
  if (plainAdded.length) addNotice(u.id, { kind: 'system', title: `获得新标签：${plainAdded.join('、')}`, text: '管理员给你的账号加上了荣誉标签，会展示在你的作品卡片和作者主页上。' });
  if (plainRemoved.length) addNotice(u.id, { kind: 'system', title: `标签已移除：${plainRemoved.join('、')}`, text: '管理员移除了你账号上的部分标签。' });
  res.json({ ok: true, tags: u.tags, cert: u.cert || null });
});

app.get('/api/admin/taglib', requireAdmin, (req, res) => res.json(taglib));

app.post('/api/admin/taglib', requireAdmin, (req, res) => { // 新增标签
  const s = String((req.body && req.body.name) || '').trim().slice(0, 20);
  if (!s) return res.status(400).json({ error: '标签名不能为空' });
  if (!taglib.includes(s)) { taglib.push(s); saveTaglib(); }
  res.json(taglib);
});

app.post('/api/admin/taglib/rename', requireAdmin, (req, res) => { // 改名：标签库 + 所有人身上的标签一起改
  const from = String((req.body && req.body.from) || '').trim();
  const to = String((req.body && req.body.to) || '').trim().slice(0, 20);
  if (!from || !to) return res.status(400).json({ error: '参数不完整' });
  if (!taglib.includes(from)) return res.status(404).json({ error: '标签不存在' });
  if (to !== from && taglib.includes(to)) return res.status(400).json({ error: '标签库里已有同名标签' });
  taglib = taglib.map(t => (t === from ? to : t));
  saveTaglib();
  let changed = 0;
  for (const u of users) {
    if (Array.isArray(u.tags) && u.tags.includes(from)) {
      u.tags = u.tags.map(t => (t === from ? to : t));
      changed++;
    }
  }
  if (changed) saveUsers();
  res.json({ ok: true, taglib, changed });
});

app.post('/api/admin/taglib/delete', requireAdmin, (req, res) => { // 删除标签：从库和所有用户身上摘掉
  const name = String((req.body && req.body.name) || '').trim();
  if (!taglib.includes(name)) return res.status(404).json({ error: '标签不存在' });
  taglib = taglib.filter(t => t !== name);
  saveTaglib();
  let changed = 0;
  for (const u of users) {
    if (Array.isArray(u.tags) && u.tags.includes(name)) {
      u.tags = u.tags.filter(t => t !== name);
      changed++;
    }
  }
  if (changed) saveUsers();
  res.json({ ok: true, taglib, changed });
});

// ---- 作品标签管理（2026-12-09）：前台 /tags 用的词，来自作品关键词，不另建标签表 ----
// 2026-12-10：这里拿全量（含被广场挡掉的词），站长要能删 / 合并 / 通过它们；
// 回包里的 square 字段标记「这个词现在有没有进广场」。
app.get('/api/admin/tags', requireAdmin, (req, res) => {
  const reviewOf = buildTagReviewIndex();
  res.json(tagAggregate({ all: true }).map(t => ({ ...t, followers: tagFollowerCount(t.key), ...reviewOf(t.key, t.name) })));
});
app.post('/api/admin/tags/rename', requireAdmin, (req, res) => {
  const b = req.body || {};
  const fromKey = tagNormKey(b.from || b.key);
  const name = String(b.name || '').trim().slice(0, 40);
  const toKey = tagNormKey(name);
  if (!fromKey || !toKey) return res.status(400).json({ error: '标签名不能为空' });
  const current = tagAggregate({ all: true });
  const rec = current.find(t => t.key === fromKey);
  if (!rec) return res.status(404).json({ error: '标签不存在' });
  if (toKey !== fromKey && current.some(t => t.key === toKey)) return res.status(400).json({ error: '已经有同名标签了' });
  if (tagMeta.hidden[toKey]) return res.status(400).json({ error: '这个名字已被删除，不能再用' });

  const at = Date.now();
  // 目标如果本身也是被改过的词，把指向它的旧映射一并对齐，避免 A→B、B→C 后 A 还停在 B
  Object.keys(tagMeta.renames).forEach(k => {
    const v = tagMeta.renames[k];
    if (v && v.key === fromKey) tagMeta.renames[k] = { name, key: toKey, at };
  });
  tagMeta.renames[fromKey] = { name, key: toKey, at };
  saveTagMeta();

  const movedWorks = rewriteStoredKeywords(fromKey, name);
  const movedFollows = migrateTagFollows(fromKey, toKey);
  res.json({ ok: true, key: toKey, name, movedWorks, movedFollows });
});
app.post('/api/admin/tags/delete', requireAdmin, (req, res) => {
  const key = tagNormKey((req.body || {}).key);
  const rec = tagAggregate({ all: true }).find(t => t.key === key);
  if (!key || !rec) return res.status(404).json({ error: '标签不存在' });

  const at = Date.now();
  tagMeta.hidden[key] = { name: rec.name, at };
  // 由旧词改名过来的入边也一起按住，否则老关键词还能把这个标签顶回来
  Object.keys(tagMeta.renames).forEach(k => {
    const v = tagMeta.renames[k];
    if (v && v.key === key) tagMeta.hidden[k] = { name: v.name || rec.name, at };
  });
  saveTagMeta();

  const removedWorks = rewriteStoredKeywords(key, null);
  const removedFollows = migrateTagFollows(key, null);
  res.json({ ok: true, removedWorks, removedFollows });
});

// ---- 待审新词（2026-12-09）：受控词表外的新词先在这里等站长点头 ----
// 不处理就等于一直拦着（作品详情页照常显示、搜索照常命中，只是不进 /tags 广场），
// 所以后台这块不需要「定期清空」，看到顺眼的点通过就行。
app.get('/api/admin/tag-pending', requireAdmin, (req, res) => {
  const list = Object.keys(tagPending).filter(k => !tagPending[k].ignored).map(k => {
    const rec = tagPending[k] || {};
    const ids = Array.isArray(rec.works) ? rec.works : [];
    const items = ids.map(id => {
      const w = works.find(x => String(x.id) === String(id));
      return w ? { id: w.id, title: String(w.title || '').slice(0, 60), visible: isVisible(w), status: w.status || '' } : null;
    }).filter(Boolean);
    return { key: k, name: rec.name || k, count: items.length, firstAt: rec.firstAt || 0, lastAt: rec.lastAt || 0, works: items.slice(0, 8), fromScan: rec.fromScan === true };
  }).sort((a, b) => (b.count - a.count) || String(a.name).localeCompare(String(b.name), 'zh'));
  res.json({ total: list.length, list });
});
// 通过：转成正式标签，广场立刻聚合（tagPending 删掉后 tagAggregate 不再跳过这个 key）
app.post('/api/admin/tag-pending/approve', requireAdmin, (req, res) => {
  const b = req.body || {};
  const key = tagNormKey(b.key);
  const rec = key && tagPending[key];
  if (!rec) return res.status(404).json({ error: '这个新词已经不在待审队列了' });
  const name = String(b.name || rec.name || key).trim().slice(0, 40);
  if (!name) return res.status(400).json({ error: '标签名不能为空' });
  const at = Date.now();
  tagMeta.approved[key] = { name, at };     // 以后同样写法直接算合法，不再进待审
  delete tagPending[key];
  saveTagMeta(); saveTagPending();
  const agg = tagAggregate({ all: true }).find(t => t.key === tagNormKey(name));
  res.json({ ok: true, name, works: agg ? agg.count : 0, movedWorks: rewriteStoredKeywords(key, name) });
});
// 合并到已有标签：等同于给这个词做一次全局改名，存量作品一起并过去（比通过更护广场）
app.post('/api/admin/tag-pending/merge', requireAdmin, (req, res) => {
  const b = req.body || {};
  const key = tagNormKey(b.key);
  const target = String(b.target || '').trim().slice(0, 40);
  const toKey = tagNormKey(target);
  if (!key || !tagPending[key]) return res.status(404).json({ error: '这个新词已经不在待审队列了' });
  if (!toKey) return res.status(400).json({ error: '请填要合并到的标签名' });
  if (toKey === key) return res.status(400).json({ error: '不能合并到自己' });
  const exist = tagAggregate({ all: true }).find(t => t.key === toKey);
  const hit = canonTag(target);
  if (!exist && !tagIsApproved(target) && !(hit && hit.legal)) {
    return res.status(400).json({ error: `站里没有「${target}」这个标签，可以先用「通过」把它建起来` });
  }
  const finalName = (exist && exist.name) || (hit && hit.name) || target;
  const finalKey = tagNormKey(finalName);
  const at = Date.now();
  tagMeta.renames[key] = { name: finalName, key: finalKey, at };
  delete tagPending[key];
  saveTagMeta(); saveTagPending();
  const movedWorks = rewriteStoredKeywords(key, finalName);
  const movedFollows = migrateTagFollows(key, finalKey);
  res.json({ ok: true, name: finalName, movedWorks, movedFollows });
});
// 忽略：不再是待审（列表里消失），但也不进广场（作者作品上照旧显示），以后同样写法不再打扰
app.post('/api/admin/tag-pending/ignore', requireAdmin, (req, res) => {
  const key = tagNormKey((req.body || {}).key);
  if (!key || !tagPending[key]) return res.status(404).json({ error: '这个新词已经不在待审队列了' });
  tagPending[key].ignored = true;
  tagPending[key].ignoredAt = Date.now();
  saveTagPending();
  res.json({ ok: true });
});
// 存量体检：找出「只被 1 件作品用到、又不在受控词表里」的老词（孤儿标签）。
// 两段式，别一步到位：默认只算不写（apply:false 返回预览），站长看到数量再点「转待审」才落库。
// 理由——广场长什么样是既成事实，一键扫描可能一次撤掉几百个标签，不该在点按钮的瞬间发生（2026-12-09）。
app.post('/api/admin/tag-pending/scan', requireAdmin, (req, res) => {
  const apply = !!(req.body && req.body.apply);
  const map = new Map();
  visibleWorks().forEach(w => {
    keyWordsOf(w).forEach(raw => {
      const name = String(raw || '').trim();
      const k = tagNormKey(name);
      if (!k) return;
      if (!map.has(k)) map.set(k, { name, ids: [] });
      map.get(k).ids.push(String(w.id || ''));
    });
  });
  const cand = [];
  map.forEach((rec, key) => {
    if (rec.ids.length !== 1) return;                      // 有多件作品在用，说明它真在聚合，留着
    if (tagPending[key] || tagMeta.hidden[key] || tagMeta.renames[key]) return;
    const hit = canonTag(rec.name);
    if (hit && hit.legal) return;                          // 受控词表里的不动
    cand.push({ key, name: rec.name, workId: rec.ids[0] });
  });
  if (!apply) {
    // 预览：只报数量 + 抽样，让站长先看清这批东西长什么样
    return res.json({ ok: true, preview: true, candidates: cand.length, samples: cand.slice(0, 12).map(x => x.name) });
  }
  const now = Date.now();
  cand.forEach(x => { tagPending[x.key] = { name: x.name, firstAt: now, lastAt: now, works: [x.workId], fromScan: true }; });
  if (cand.length) saveTagPending();
  res.json({ ok: true, added: cand.length, total: Object.keys(tagPending).filter(k => !tagPending[k].ignored).length });
});
// 批量忽略：只在待审队列里勾掉，不动作品关键词。
// 用途＝体检一次捞出几百个孤儿词，逐个看没意义；默认全忽略，广场立刻清爽，
// 作品页/搜索照旧（作者想推某个词，后台单条通过随时捞回来）。2026-12-09
app.post('/api/admin/tag-pending/ignore-bulk', requireAdmin, (req, res) => {
  const body = req.body || {};
  const onlyScan = body.source === 'scan';
  const keys = Array.isArray(body.keys) ? body.keys.map(k => tagNormKey(k)) : null;
  const now = Date.now();
  let n = 0;
  Object.keys(tagPending).forEach(k => {
    const rec = tagPending[k];
    if (!rec || rec.ignored) return;
    if (keys && keys.indexOf(k) < 0) return;
    if (onlyScan && !rec.fromScan) return;
    rec.ignored = true; rec.ignoredAt = now; n++;
  });
  if (n) saveTagPending();
  res.json({ ok: true, ignored: n, total: Object.keys(tagPending).filter(k => !tagPending[k].ignored).length });
});

// ---- 用户新建标签台账（2026-12-10）：站长要能看见谁申请了什么、AI 怎么判的 ----
app.get('/api/admin/tag-created', requireAdmin, (req, res) => {
  const agg = new Map(tagAggregate({ all: true }).map(t => [t.key, t]));
  const list = tagCreated.items.slice().sort((a, b) => (b.at || 0) - (a.at || 0)).map(rec => {
    const t = agg.get(rec.key);
    return {
      key: rec.key, name: rec.name, reason: rec.reason || '', status: rec.status || 'pending',
      applicant: rec.applicant || '', uid: rec.uid || '', at: rec.at || 0, times: Number(rec.times) || 1,
      review: rec.review || {}, reviewedAt: rec.reviewedAt || 0,
      count: t ? t.count : 0, followers: tagFollowerCount(rec.key)
    };
  });
  res.json({ total: list.length, list });
});
// 站长复核：AI 拒绝/拿不准的可以人工通过；已上线的可以整条撤销（连作品上的词和关注一起清）。
app.post('/api/admin/tag-created/decision', requireAdmin, (req, res) => {
  const b = req.body || {};
  const key = tagNormKey(b.key);
  const action = b.action === 'approve' || b.action === 'revoke' ? b.action : '';
  const rec = key && tagCreated.items.find(x => x && x.key === key);
  if (!rec) return res.status(404).json({ error: '这条新建申请不存在' });
  if (!action) return res.status(400).json({ error: '操作无效' });
  const now = Date.now();
  if (action === 'approve') {
    tagMeta.approved[key] = { name: rec.name, at: now, by: 'admin', from: 'created' };
    if (tagPending[key]) { delete tagPending[key]; saveTagPending(); }
    rec.status = 'approved';
    rec.review = { decision: 'pass', by: 'admin', reason: '站长审核通过', at: now };
    saveTagMeta(); saveTagCreated();
    const t = tagAggregate({ all: true }).find(x => x.key === key);
    return res.json({ ok: true, status: 'approved', name: rec.name, count: t ? t.count : 0 });
  }
  delete tagMeta.approved[key];
  tagMeta.hidden[key] = { name: rec.name, at: now };
  Object.keys(tagMeta.renames).forEach(k => {
    const v = tagMeta.renames[k];
    if (v && v.key === key) tagMeta.hidden[k] = { name: v.name || rec.name, at: now };
  });
  saveTagMeta();
  const removedWorks = rewriteStoredKeywords(key, null);
  const removedFollows = migrateTagFollows(key, null);
  rec.status = 'revoked';
  rec.review = { decision: 'reject', by: 'admin', reason: '站长撤销了这个标签', at: now };
  rec.reviewedAt = now;
  saveTagCreated();
  res.json({ ok: true, status: 'revoked', name: rec.name, removedWorks, removedFollows });
});

// ---- 标签审核留痕（2026-12-10）：站长问「最近审过哪些标签」，就把所有审核动作按时间倒序摊开 ----
// 为什么另开一个接口：/api/admin/tags 只给「每个标签现在是什么状态」，看不出动作发生在什么时候；
// 这里把新建 AI 结论、待审池通过、改名合并、删除、忽略全部并成一条时间线，一眼能翻最近的活。
app.get('/api/admin/tag-review-log', requireAdmin, (req, res) => {
  const lim = Math.min(300, Math.max(10, parseInt(req.query.limit, 10) || 60));
  const log = [];
  const push = (at, name, action, by, note, extra) => { if (Number(at) > 0) log.push({ at: Number(at), name, action, by, note, ...(extra || {}) }); };

  // 1) 用户新建标签：AI（或规则）给出的每一个结论都留痕，包括没通过的——
  //    「AI 拒过哪些词」跟「放过哪些」同样重要，站长复查时靠它判断是不是误判。
  tagCreated.items.forEach(r => {
    if (!r || !r.review) return;
    const d = r.review.decision;
    push(r.review.at, String(r.name || r.key || ''),
      d === 'pass' ? 'ai-pass' : d === 'reject' ? 'ai-reject' : 'ai-pending',
      r.review.by === 'ai' ? 'AI' : r.review.by === 'admin' ? '站长' : '规则',
      String(r.review.reason || ''), { applicant: String(r.applicant || '') });
  });
  // 2) 站长在待审池 / 台账里点通过
  Object.keys(tagMeta.approved).forEach(k => {
    const v = tagMeta.approved[k] || {};
    push(v.at, String(v.name || k), 'pass', '站长',
      v.from === 'created' ? '复核用户新建的标签，放行进广场' : '待审池通过，以后同写法直接算合法');
  });
  // 3) 改名 / 合并到已有标签
  Object.keys(tagMeta.renames).forEach(k => {
    const v = tagMeta.renames[k] || {};
    push(v.at, String(v.name || k), 'rename', '站长', '由「' + k + '」改名或合并而来');
  });
  // 4) 删除（不再出现在广场）。rename 的入边也会被一起按住，同一时刻同一批动作这里会多几条，
  //    对站长是好事——能看清「删一个词顺带按住了哪些旧写法」。
  Object.keys(tagMeta.hidden).forEach(k => {
    const v = tagMeta.hidden[k] || {};
    push(v.at, String(v.name || k), 'hide', '站长', '删除，不再进标签广场');
  });
  // 5) 待审池里被忽略的（作品关键词一个字没动，只是不进广场）
  Object.keys(tagPending).forEach(k => {
    const v = tagPending[k] || {};
    if (!v.ignored) return;
    push(v.ignoredAt, String(v.name || k), 'ignore', '站长', '忽略，不进广场（作品关键词不动）');
  });

  const items = log.sort((a, b) => b.at - a.at).slice(0, lim);

  // 覆盖率统计：口径跟 /api/admin/tags 的 review 字段同一份 reviewOf，数字对得上
  const reviewOf = buildTagReviewIndex();
  const stat = { total: 0, canon: 0, approved: 0, created: 0, unreviewed: 0 };
  const agg = tagAggregate({ all: true });
  agg.forEach(t => { const r = reviewOf(t.key, t.name); stat.total++; stat[r.review] = (stat[r.review] || 0) + 1; });
  stat.pending = Object.keys(tagPending).filter(k => !tagPending[k].ignored).length;  // 待审的词不在广场里，单独计
  stat.hidden = Object.keys(tagMeta.hidden).length;
  stat.reviewed = stat.canon + stat.approved + stat.created;
  res.json({ total: log.length, items, stat });
});

// ---- 管理员送灯火 / 扣灯火（delta 可负，账本统一走 addPoints）----
// 2026-12-25 防连点幂等：后台「调整灯火」弹窗以前连点会发十几个 POST（12-25 一次送成 17 笔 ×1000）。
//   ① 同一次弹窗提交带 reqId：10 分钟内同 reqId 再来（双击 / 网络重试）直接回放上次结果，不重复加账；
//   ② 老客户端没带 reqId：同管理员 + 同用户 + 同金额 + 同附言 8 秒内再次提交，按重复吞掉（只返回上次结果）。
const adminPointsReqIds = new Map();   // reqId -> { at, res }
let adminPointsLast = { fp: '', at: 0, res: null };
app.post('/api/admin/points', requireAdmin, (req, res) => {
  const { userId, delta, note } = req.body || {};
  const ptReqId = String((req.body && req.body.reqId) || '').trim().slice(0, 64);
  if (ptReqId) {
    const hit = adminPointsReqIds.get(ptReqId);
    if (hit && Date.now() - hit.at < 10 * 60e3) return res.json(Object.assign({}, hit.res, { deduped: true }));
  }
  // 后台「作者回复」页点作者名送灯火是站长专属入口：名单管理员就算带着「用户与灯火」模块，
  // 也不能从私信会话里给作者发灯火（前端连名字都不给点，这里再兜一道）。
  if (req.body && req.body.fromReplies && !adminIsOwner(req)) {
    return res.status(403).json({ error: '只有站长能从私信页送灯火', permDenied: true });
  }
  const u = users.find(x => x.id === String(userId || ''));
  if (!u) return res.status(404).json({ error: '用户不存在' });
  const d = parseInt(delta, 10);
  if (!Number.isFinite(d) || d === 0) return res.status(400).json({ error: '分值必须是 非0 整数' });
  if (Math.abs(d) > 100000) return res.status(400).json({ error: '单次最多 ±100000 盏灯火' });
  const fp = [adminWho(req), u.id, d, String(note || '').trim()].join('|');
  if (!ptReqId && adminPointsLast.fp === fp && Date.now() - adminPointsLast.at < 8000) {
    return res.json(Object.assign({}, adminPointsLast.res, { deduped: true }));
  }
  const points = addPoints(u.id, d, 'admin');
  const noteText = String(note || '').trim().slice(0, 100);
  // 标准化原因（站长之后会在后台先选原因再送）：像「提供优质建议」「元老认证」这类短语，
  // 编年史只展示 reason；note 仍是自由备注（可写聊天内容），不上公开页
  const reason = String((req.body && req.body.reason) || '').trim().slice(0, 30);
  // 送灯火（激励）→ 写进造梦编年史；送了多少保密，页面只显示「神秘灯火」。
  // 编年史记「第一次」不记流水，两条都满足才上公开页，否则只发站内消息：
  //   ① 这次鼓励同时贴了「编年史上还没出现过的标签」（= 这个标签的第一位获得者），
  //      会和标签事件同天并成一行「@X 被授予「新标签」荣誉勋章，获得站长神秘灯火」；
  //      纯送灯火、以及贴的是老标签的鼓励，都不再上公开页。
  //   ② 每位用户最多记录一次获赠灯火（chronTags 由后台「一键激励」传本次新增的标签）。
  const chronTags = Array.isArray((req.body || {}).chronTags)
    ? req.body.chronTags.map(t => String(t || '').trim().slice(0, 20)).filter(Boolean)
    : [];
  const chronSeenTags = new Set(chronicle.map(e => String(e.tag || '')).filter(Boolean));
  const firstTag = chronTags.find(t => !chronSeenTags.has(t)) || '';
  if (d > 0 && firstTag && !chronicle.some(e => e.kind === 'points' && e.userId === u.id)) {
    addChronicleEvent({
      kind: 'points', userId: u.id, username: u.username,
      name: displayNameOf(u.username), tag: firstTag, points: d, note: noteText, reason
    });
  }
  // 给用户发一条站内消息：登录后顶部铃铛能看到，也能解释积分从哪来的
  addNotice(u.id, {
    kind: 'points',
    title: d > 0 ? `灯火到账 +${d} 盏` : `灯火调整 ${d} 盏`,
    text: (d > 0 ? `管理员为你点亮了 ${d} 盏灯火` : `管理员调整了你的灯火：${d} 盏`) +
      (noteText ? `：${noteText}` : '') + `，当前余额 ${points} 盏。`,
    points, delta: d
  });
  const out = {
    ok: true,
    username: u.username,
    name: displayNameOf(u.username),
    delta: d,
    points,
    note: noteText
  };
  if (ptReqId) {
    adminPointsReqIds.set(ptReqId, { at: Date.now(), res: out });
    if (adminPointsReqIds.size > 500) {   // 只留最近的 300 条，别无限长
      const keep = Array.from(adminPointsReqIds.entries()).sort((a, b) => b[1].at - a[1].at).slice(0, 300);
      adminPointsReqIds.clear();
      keep.forEach(([k, v]) => adminPointsReqIds.set(k, v));
    }
  }
  adminPointsLast = { fp, at: Date.now(), res: out };
  res.json(out);
});

// ---- 群发通知：给「有作品的用户」（或全部用户）发一条站内消息 ----
// 场景：站内新增了展位/功能，想让创作者们知道（例：最近多了 xx 展位，可以用灯火把作品挂上去）。
// 走铃铛站内消息，默认只发给有作品的人，不打扰围观的路人。
// 发送记录（2026-11-17）：每次群发落一条进 broadcasts.json，支撑「撤回」——
//   撤回 = 按群发 key 把所有用户铃铛里的同 key 消息删掉，同 key 的游客公告条一并下架。
//   单独落盘而不是从 notices 里反推：notices 每人只留 50 条，老群发会被挤掉，账要自己记。
let broadcasts = readJSON('broadcasts.json', []);
if (!Array.isArray(broadcasts)) broadcasts = [];
function saveBroadcasts() { writeJSON('broadcasts.json', broadcasts); }
// ---- 群发已读台账（2026-12-24）----
// 发送记录要显示「已读 X 人」。已读标记原本只落在每人铃铛的通知上，而每人只留 50 条，
// 旧群发被挤掉后 read 也跟着没了，已读人数会越看越少。另记一份 key→[userId]（只增不减）：
// 用户标已读时顺手记（/api/me/notices/read → markBroadcastRead），查发送记录时再把
// 铃铛里还留着且已读的补录进来（兼容台账上线前读过的老数据）。
let broadcastReads = null;
function broadcastReadsStore() {
  if (!broadcastReads || typeof broadcastReads !== 'object' || Array.isArray(broadcastReads)) {
    const d = readJSON('broadcast-reads.json', {});
    broadcastReads = (d && typeof d === 'object' && !Array.isArray(d)) ? d : {};
  }
  return broadcastReads;
}
function saveBroadcastReads() { writeJSON('broadcast-reads.json', broadcastReadsStore()); }
function markBroadcastRead(n) {
  if (!n || !n.key || !n.userId) return false;
  if (!broadcasts.some(b => b && b.key === n.key)) return false;   // 只记群发，其它系统通知不占台账
  const log = broadcastReadsStore();
  const arr = Array.isArray(log[n.key]) ? log[n.key] : (log[n.key] = []);
  const uid = String(n.userId);
  if (arr.includes(uid)) return false;
  arr.push(uid);
  return true;
}
app.get('/api/admin/broadcast/count', requireAdmin, (req, res) => {
  const scope = req.query.scope === 'all' ? 'all' : 'with-works';
  const targets = scope === 'all'
    ? users
    : users.filter(u => works.some(w => w.userId === u.id));
  res.json({ count: targets.length, scope });
});
app.post('/api/admin/broadcast', requireAdmin, (req, res) => {
  const { title, text, scope, guest, key, cat } = req.body || {};
  const t = String(title || '').trim().slice(0, 60);
  const body = String(text || '').trim().slice(0, 300);
  if (!t && !body) return res.status(400).json({ error: '标题和正文至少填一个' });
  // 可选站内链接（2026-11-27）：填了就随消息带上，用户点消息直接跳（如 /?topics 打开合集）
  const link = noticeLinkOf(String(req.body.link || '').trim());
  // 分区只影响铃铛里的分栏，不影响投递：
  //   system → announce（站方公告，可被「系统消息提示」开关静音）
  //   promo  → 营销推广（活动 / 上新 / 优惠，同样可静音，别当骚扰推）
  //   ad     → 广告位规则 / 库存 / 调价（前台落在「投放」栏；必达，投放人漏看会亏灯火）
  const kind = cat === 'promo' ? 'promo' : cat === 'ad' ? 'ad' : 'announce';
  // 去重：管理员没填 key 时，用「标题+正文」的稳定哈希当 key ——
  // 同样的文案重复点发送，站内消息会被 buildNotice 的 key 去重挡掉（不进铃铛），
  // 游客公告条按同 key upsert（重发=更新置顶，不会多挂一条）；改了文案才算新公告。
  const dedupKey = String(key || '').trim()
    || 'bc-' + crypto.createHash('sha1').update(t + '\n' + body).digest('hex').slice(0, 12);
  const targets = scope === 'all'
    ? users.slice()
    : users.filter(u => works.some(w => w.userId === u.id));
  // 群发属于「站方公告」（announce）：屏蔽了提示的用户照收，只是不弹窗
  let sent = 0;
  targets.forEach(u => { if (addNotice(u.id, {
    kind,
    key: dedupKey,
    title: t || '站内通知',
    text: body,
    link
  })) sent++; });
  // 勾了「游客也可见」：同一条文案再挂到游客公告条（未登录访客的顶部横幅）
  let guestItem = null;
  if (guest) guestItem = upsertGuestNotice({ key: dedupKey, title: t || '站内通知', text: body, link });
  // 记一笔发送账：撤回按 key 找这条记录
  broadcasts.unshift({
    key: dedupKey,
    title: t || '站内通知',
    text: body,
    link: link || null,
    scope: scope === 'all' ? 'all' : 'with-works',
    cat: kind,
    guest: !!guestItem,
    sent,
    deduped: targets.length - sent,
    at: new Date().toISOString(),
    recalledAt: null
  });
  if (broadcasts.length > 200) broadcasts = broadcasts.slice(0, 200);   // 账本别无限长
  saveBroadcasts();
  res.json({
    ok: true, sent,
    deduped: targets.length - sent,   // 本次因 key 撞车被跳过的人数
    scope: scope === 'all' ? 'all' : 'with-works',
    guest: !!guestItem
  });
});

// 群发记录：撤回面板的数据源（含已撤回的，前端标灰）
app.get('/api/admin/broadcast/history', requireAdmin, (req, res) => {
  const list = broadcasts.slice(0, 50);
  // 已读人数 = 台账 ∪ 铃铛里还留着且 read 的；顺手把老数据补录进台账（只增不减）
  const keySet = new Set(list.map(b => b.key));
  let dirty = false;
  notices.forEach(n => {
    if (!n || !keySet.has(n.key) || !n.read) return;
    if (markBroadcastRead(n)) dirty = true;
  });
  if (dirty) saveBroadcastReads();
  const log = broadcastReadsStore();
  const items = list.map(b => {
    const set = new Set(Array.isArray(log[b.key]) ? log[b.key] : []);
    return Object.assign({}, b, { readCount: set.size });
  });
  res.json({ items });
});

// 作品归类通知（2026-12-22）：给所有「有作者 + 已归类」的作品各发一条「被归到某主题」告知。
// 一次性运营动作，做成接口是为了复用 addNotice 的去重/存盘/分栏口径，不另写一套落库逻辑。
// 幂等靠独立台账 topic-cls-sent.json（workId→发送时刻），不靠 notices 的 key：
//   作者作品多时（实测有 93 件的一位），NOTICE_KEEP_PER_USER=50 会把旧通知裁掉，
//   裁掉后 key 去重失效、重跑会重发。单独记一份发送台账，重跑只补没发过的。
// 文案里的作品名/主题名按每件作品现场拼；作者点「调整归类」进去自选。
// dry_run=1 只回数量不落库，发之前先核对范围。
app.post('/api/admin/topic-cls/notify', requireAdmin, (req, res) => {
  const dry = String(req.body && req.body.dry_run || '') === '1';
  const sentMap = readJSON('topic-cls-sent.json', {}) || {};
  const td = topicsData();
  const titleOf = new Map((td.topics || []).map(t => [t.slug, t.title]));
  const pairs = [];
  let skipped = 0;
  works.forEach(w => {
    if (!w || w.deleted || !w.userId) return;                 // 匿名 / 已删作品没有收件人
    if (!Array.isArray(w.topicSlugs) || !w.topicSlugs.length) return;  // 没归类的无可告知
    if (sentMap[w.id]) { skipped++; return; }                 // 台账里已发过：跳过，重跑不重复打扰
    // 文案与字段同「新作品自动归类后即时告知」共用一份（topicClsNoticeOf），避免两处分叉
    const data = topicClsNoticeOf(w, titleOf);
    if (!data) return;
    pairs.push([w.userId, data]);
  });
  if (dry) {
    const authors = new Set(pairs.map(p => p[0])).size;
    return res.json({ ok: true, dry_run: true, candidates: pairs.length, authors, skipped });
  }
  const sent = addNoticeBatch(pairs);
  // 台账记全部候选：候选已排除台账里的，剩下的都是本次要发的。
  // 不按「addNoticeBatch 后回查 notices」来记——作者作品超 50 件时，本轮新发的会被
  // trimNotices 裁掉一部分，回查会漏记 → 重跑又发，陷入循环。
  const now = new Date().toISOString();
  pairs.forEach(([uid, data]) => { sentMap[data.workId] = now; });
  writeJSON('topic-cls-sent.json', sentMap);
  res.json({ ok: true, candidates: pairs.length, sent, skipped, recorded: pairs.length, deduped: pairs.length - sent });
});
// 定点站内通知（2026-12-16）：按用户发一条站内消息，给站长处理单件/名单通知用。
// 之前只有全站群发（发给有作品的人/全部用户），点不到具体几个作者；这里只认 userId 或 username，逐条写 notices。
// body: { items: [{ userId|username, title, text, link?, workId?, key? }] }（也兼容单条对象）
// 同 key 重复提交会被 buildNotice 去重（计入 failed），不会给同一个人发两遍；发错了删 notices 里那条即可。
app.post('/api/admin/user-notice', requireAdmin, (req, res) => {
  const body = req.body || {};
  const raw = Array.isArray(body.items) ? body.items : [body];
  if (!raw.length) return res.status(400).json({ error: '没有要发的通知' });
  const sent = [], failed = [];
  raw.forEach(it => {
    const ref = String((it && (it.userId || it.username)) || '').trim();
    const u = users.find(x => x && (x.id === ref || x.username === ref));
    const title = String((it && it.title) || '').trim().slice(0, 60);
    const text = String((it && it.text) || '').trim().slice(0, 300);
    if (!u) return failed.push({ userId: ref, error: '用户不存在' });
    if (!title && !text) return failed.push({ userId: u.id, error: '标题和正文至少填一个' });
    const n = addNotice(u.id, {
      kind: 'system',
      key: String((it && it.key) || '').trim(),
      title: title || '站内通知',
      text,
      link: noticeLinkOf(String((it && it.link) || '').trim()),
      workId: (it && it.workId) || null
    });
    if (n) sent.push({ userId: u.id, username: u.username, noticeId: n.id });
    else failed.push({ userId: u.id, error: '同 key 已发过（去重跳过）' });
  });
  res.json({ ok: true, sent: sent.length, failed, sentList: sent });
});
// 撤回一次群发：按 key 删掉所有用户铃铛里的同 key 消息 + 同 key 游客公告条。
// 只认发送账里登记过的 key——系统公告（编年史/上线通告）key 不在账上，撤不了，防误伤。
app.post('/api/admin/broadcast/recall', requireAdmin, (req, res) => {
  const key = String((req.body || {}).key || '').trim();
  const rec = broadcasts.find(b => b.key === key);
  if (!rec) return res.status(404).json({ error: '群发记录不存在（系统公告不支持撤回）' });
  if (rec.recalledAt) return res.status(400).json({ error: '这条群发已经撤回过了' });
  const before = notices.length;
  notices = notices.filter(n => n.key !== key);
  const removed = before - notices.length;
  let guestRemoved = 0;
  const gb = guestNotices.length;
  guestNotices = guestNotices.filter(n => n.key !== key);
  guestRemoved = gb - guestNotices.length;
  if (guestRemoved) saveGuestNotices();
  rec.recalledAt = new Date().toISOString();
  rec.recalled = removed;
  // 系统公告 key 混在群发账里时，撤回必须写禁用账：否则下次重启启动任务看到铃铛里
  // 没这条了，就当「还没发过」原样再推一遍（2026-11-23 修）。
  const systemDisabled = disableSystemNotice(key, 'broadcast-recall');
  saveNotices();
  saveBroadcasts();
  res.json({ ok: true, removed, guestRemoved, recalledAt: rec.recalledAt, systemDisabled });
});

// 补发未读（2026-11-27）：换二维码这类场景——旧群发还有一批人没点开铃铛，
// 全量重发会骚扰已经读过的人，同 key 重发又会被去重整个挡掉。
// 规则：只发给「铃铛里还躺着旧消息但没读」+「压根没收到过旧消息」（后来新注册的）这两类人，
// 用新文案（新 key）走正常 addNotice；已读的一律不打扰。
// 游客公告条：旧的那条是旧文案，补发时若勾了游客可见就一并下架换新。
app.post('/api/admin/broadcast/resend-unread', requireAdmin, (req, res) => {
  const { key: oldKey, title, text, scope, guest, cat } = req.body || {};
  const old = broadcasts.find(b => b.key === oldKey);
  if (!old) return res.status(404).json({ error: '找不到这条群发记录（key 不对）' });
  if (old.recalledAt) return res.status(400).json({ error: '这条群发已撤回，直接用顶部表单发新消息就行' });
  const t = String(title || '').trim().slice(0, 60) || old.title;
  const body = String(text || '').trim().slice(0, 300) || old.text;
  // 链接：请求里带了就用新的，没带沿用旧群发的
  const link = 'link' in (req.body || {})
    ? noticeLinkOf(String(req.body.link || '').trim())
    : noticeLinkOf(String(old.link || ''));
  // 新文案必须和旧的不同：一样的话新 key 撞旧 key，已读的人会因去重永远收不到差异内容
  const newKey = 'bc-' + crypto.createHash('sha1').update(t + '\n' + body).digest('hex').slice(0, 12);
  if (newKey === oldKey) return res.status(400).json({ error: '文案和旧群发完全一样，改一下再补发（比如写上新二维码的有效期）' });
  const kind = cat === 'promo' ? 'promo' : cat === 'ad' ? 'ad' : old.cat || 'announce';
  // 补发范围：请求里没指定就沿用旧群发的范围（当时发的谁这次还是谁）
  const effScope = scope === 'all' ? 'all' : (scope === 'with-works' ? 'with-works' : (old.scope || 'with-works'));
  const inScope = u => effScope === 'all' ? true : works.some(w => w.userId === u.id);
  let unread = 0, neverGot = 0;
  const targets = users.filter(u => {
    if (!inScope(u)) return false;
    const had = notices.find(n => n.userId === u.id && n.key === oldKey);
    if (!had) { neverGot++; return true; }
    if (!had.read) { unread++; return true; }
    return false;   // 已读的不打扰
  });
  let sent = 0;
  targets.forEach(u => { if (addNotice(u.id, { kind, key: newKey, title: t, text: body, link })) sent++; });
  let guestItem = null;
  if (guest) {
    const gb = guestNotices.length;
    guestNotices = guestNotices.filter(n => n.key !== oldKey);   // 旧公告条下架，别新旧两条一起挂着
    if (gb !== guestNotices.length) saveGuestNotices();
    guestItem = upsertGuestNotice({ key: newKey, title: t, text: body });
  }
  broadcasts.unshift({
    key: newKey, title: t, text: body,
    link: link || null,
    scope: effScope,
    cat: kind, guest: !!guestItem,
    sent, deduped: targets.length - sent,
    at: new Date().toISOString(), recalledAt: null,
    resendOf: oldKey   // 记一笔来源，发送记录里能看到这是给哪条补发的
  });
  if (broadcasts.length > 200) broadcasts = broadcasts.slice(0, 200);
  saveBroadcasts();
  res.json({ ok: true, sent, unread, neverGot, skippedRead: Math.max(0, targets.length - sent), guest: !!guestItem, key: newKey });
});

// ---- 定时发消息（2026-11-23）----
// 后台排好一条站内消息，到点自动发，不用人守着。支持一次性 / 每天 / 每周 / 每月，
// 五个铃铛栏目全开（含「灯火」栏——旧群发接口只认系统/营销/投放，灯火通知只能靠一次性脚本塞，这里补上）。
// 配置与发送账落 data/scheduled-messages.json（跟 data/ 一起不入库）；每跳现读文件，后台改完不用重启。
// 幂等两道闸：① 每条消息的 key = 任务 key + '#' + 本次 slot，重复任务每期都是新 key，不会再被去重挡掉；
//              ② 任务记 lastRunSlot，同一期重启/多跳都只发一次；即便状态写盘失败，同一 key 也会被 buildNotice 挡住。
const SCHED_MSG_FILE = 'scheduled-messages.json';
const SCHED_MSG_KEEP_LOGS = 200;
const SCHED_MSG_KIND = { system: 'announce', promo: 'promo', ad: 'ad', points: 'points', msg: 'msg' };
const SCHED_MSG_SCOPES = ['all', 'with-works', 'users'];
function readSchedMessages() {
  const s = readJSON(SCHED_MSG_FILE, null);
  if (!s || typeof s !== 'object' || !Array.isArray(s.items)) return { version: 1, items: [], logs: [] };
  if (!Array.isArray(s.logs)) s.logs = [];
  return s;
}
function saveSchedMessages(s) { writeJSON(SCHED_MSG_FILE, s); }
function schedMsgId() { return 'sm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
function schedMsgTargets(m) {
  const scope = SCHED_MSG_SCOPES.includes(m.scope) ? m.scope : 'with-works';
  if (scope === 'all') return users.slice();
  if (scope === 'users') {
    const ids = new Set((Array.isArray(m.userIds) ? m.userIds : []).map(String));
    return users.filter(u => ids.has(String(u.id)));
  }
  return users.filter(u => works.some(w => w.userId === u.id));
}
// slot = 这一期的唯一标识。once 用 runAt（固定），重复任务用当天/当月，手动发用时间戳。
function schedMsgSlot(m, at, manual) {
  if (manual) return 'manual-' + Date.now().toString(36);
  if (m.mode === 'once') return 'once-' + String(m.runAt || '').replace(/[-:T]/g, '');
  const day = dateKey(at);
  if (m.mode === 'weekly') return 'w-' + day;
  if (m.mode === 'monthly') return 'm-' + day.slice(0, 7);
  return 'd-' + day;
}
function schedMsgDue(m, now) {
  if (!m || m.enabled === false) return null;
  const p = n => String(n).padStart(2, '0');
  if (m.mode === 'once') {
    const t = new Date(String(m.runAt || '').replace('T', ' ')).getTime();
    if (!Number.isFinite(t) || now.getTime() < t) return null;
    const grace = Number(m.catchUpHours);
    const hours = Number.isFinite(grace) && grace >= 0 ? grace : 48;
    // 停机太久错过的一次性任务不追发：记一条 expired 就收口，免得三个月前的活动突然弹出来。
    return { slot: schedMsgSlot(m, now), expired: now.getTime() - t > hours * 3600e3 };
  }
  const time = /^\d{2}:\d{2}$/.test(m.time || '') ? m.time : '09:00';
  if (p(now.getHours()) + ':' + p(now.getMinutes()) < time) return null;
  if (m.mode === 'weekly') {
    const wd = Number(m.weekday);
    if (!Number.isInteger(wd) || wd < 0 || wd > 6 || now.getDay() !== wd) return null;
  } else if (m.mode === 'monthly') {
    const md = Number(m.monthday);
    if (!Number.isInteger(md) || md < 1 || md > 31) return null;
    const last = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate(); // 31 号在短月落当月最后一天
    if (now.getDate() !== Math.min(md, last)) return null;
  }
  return { slot: schedMsgSlot(m, now) };
}
function schedMsgBaseKey(m) {
  return String(m.dedupKey || '').trim()
    || 'sm-' + crypto.createHash('sha1').update(String(m.title || '') + '\n' + String(m.text || '')).digest('hex').slice(0, 12);
}
function schedMsgSend(m, slot) {
  const key = schedMsgBaseKey(m) + '#' + slot;
  const kind = SCHED_MSG_KIND[m.cat] || 'announce';
  const targets = schedMsgTargets(m);
  const payload = { kind, key, title: m.title || '站内通知', text: m.text || '', link: m.link || '' };
  const sent = addNoticeBatch(targets.map(u => [u.id, payload]));
  let guest = false;
  if (m.guest) guest = !!upsertGuestNotice({ key, title: payload.title, text: payload.text, link: payload.link });
  return { sent, deduped: targets.length - sent, guest: !!guest, key };
}
function schedMsgRecord(s, m, r) {
  const entry = Object.assign({ at: new Date().toISOString(), taskId: m.id, title: m.title || '' }, r);
  s.logs.unshift(entry);
  if (s.logs.length > SCHED_MSG_KEEP_LOGS) s.logs.length = SCHED_MSG_KEEP_LOGS;
  if (!Array.isArray(m.logs)) m.logs = [];
  m.logs.unshift(entry);
  if (m.logs.length > 30) m.logs.length = 30;
  if (r.key && !Array.isArray(m.keys)) m.keys = [];
  if (r.key) { m.keys.unshift(r.key); if (m.keys.length > 60) m.keys.length = 60; }
}
function schedMsgTick() {
  try {
    const s = readSchedMessages();
    const now = new Date();
    let dirty = false;
    for (const m of s.items) {
      if (!m || m.enabled === false) continue;
      // 结束条件：次数用完 / 过了截止日，自己停掉，不再每跳空转
      if (m.endMode === 'times' && (Number(m.sentTimes) || 0) >= Math.max(1, Number(m.endTimes) || 1)) {
        m.enabled = false; m.stoppedReason = '次数已用完'; dirty = true; continue;
      }
      if (m.endMode === 'date' && dateKey(now) > String(m.endDate || '9999-12-31')) {
        m.enabled = false; m.stoppedReason = '已过截止日'; dirty = true; continue;
      }
      const due = schedMsgDue(m, now);
      if (!due || m.lastRunSlot === due.slot) continue;
      if (due.expired) {
        m.lastRunSlot = due.slot;
        schedMsgRecord(s, m, { slot: due.slot, status: 'expired', sent: 0, deduped: 0, guest: false });
        dirty = true;
        continue;
      }
      try {
        const r = schedMsgSend(m, due.slot);
        m.lastRunSlot = due.slot;
        m.lastRunAt = new Date().toISOString();
        m.sentTimes = (Number(m.sentTimes) || 0) + 1;
        schedMsgRecord(s, m, Object.assign({ status: 'sent' }, r));
        console.log('[scheduled-msg] ' + (m.title || m.id) + ' 发出 ' + r.sent + ' 人 slot=' + due.slot);
      } catch (e) {
        schedMsgRecord(s, m, { slot: due.slot, status: 'error', sent: 0, deduped: 0, guest: false, error: String(e && e.message || e).slice(0, 200) });
        console.error('[scheduled-msg] 发送失败：' + e.message);
      }
      dirty = true;
    }
    if (dirty) saveSchedMessages(s);
  } catch (e) { console.error('[scheduled-msg] 调度没起来：' + e.message); }
}
// 默认一分钟一跳；SCHED_MSG_TICK_MS 只给本地验证用（测「到点自动发」不用真等一分钟），生产不设就是 60s
const SCHED_MSG_TICK_MS = Math.max(1000, Number(process.env.SCHED_MSG_TICK_MS) || 60000);
setInterval(schedMsgTick, SCHED_MSG_TICK_MS).unref();
// 启动后先探一次：pm2 刚好在设定分钟里重启，不至于漏掉当期的消息（测试时跟 tick 同频）
setTimeout(schedMsgTick, Math.min(20 * 1000, SCHED_MSG_TICK_MS)).unref();

function schedMsgValidate(b) {
  const t = String(b.title || '').trim().slice(0, 60);
  const text = String(b.text || '').trim().slice(0, 300);
  if (!t && !text) return { error: '标题和正文至少填一个' };
  const mode = ['once', 'daily', 'weekly', 'monthly'].includes(b.mode) ? b.mode : 'once';
  if (mode === 'once' && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(String(b.runAt || ''))) {
    return { error: '请选好发送时间（日期 + 时分）' };
  }
  const cat = SCHED_MSG_KIND[b.cat] ? b.cat : 'system';
  const scope = SCHED_MSG_SCOPES.includes(b.scope) ? b.scope : 'with-works';
  const userIds = scope === 'users'
    ? Array.from(new Set(String(b.userIds || '').split(/[,，\s]+/).map(s => s.trim()).filter(Boolean))).slice(0, 200)
    : [];
  if (scope === 'users' && !userIds.length) return { error: '指定收件人时至少填一个用户 ID' };
  const weekday = Number(b.weekday);
  const monthday = Number(b.monthday);
  // 补发窗口：没传 / 传空 / 非数字 = 默认 48 小时。注意 0 是合法值（明确不允许补发），别用 `|| 48` 吞掉。
  const ch = Number(b.catchUpHours);
  const catchUpHours = (b.catchUpHours === undefined || b.catchUpHours === '' || !Number.isFinite(ch))
    ? 48 : Math.min(720, Math.max(0, Math.round(ch)));
  return {
    title: t || '站内通知', text, cat, scope, userIds, mode,
    link: noticeLinkOf(b.link), guest: !!b.guest,
    dedupKey: String(b.dedupKey || '').trim().replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40),
    runAt: mode === 'once' ? String(b.runAt) : '',
    time: /^\d{2}:\d{2}$/.test(b.time || '') ? b.time : '09:00',
    weekday: Number.isInteger(weekday) && weekday >= 0 && weekday <= 6 ? weekday : 1,
    monthday: Number.isInteger(monthday) && monthday >= 1 && monthday <= 31 ? monthday : 1,
    endMode: ['never', 'times', 'date'].includes(b.endMode) ? b.endMode : 'never',
    endTimes: Math.min(1000, Math.max(1, Math.round(Number(b.endTimes) || 1))),
    endDate: /^\d{4}-\d{2}-\d{2}$/.test(b.endDate || '') ? b.endDate : '',
    catchUpHours
  };
}
app.get('/api/admin/scheduled-messages', requireAdmin, (req, res) => {
  const s = readSchedMessages();
  res.json({ items: s.items, logs: s.logs.slice(0, 60), now: new Date().toISOString() });
});
app.get('/api/admin/scheduled-messages/count', requireAdmin, (req, res) => {
  const scope = SCHED_MSG_SCOPES.includes(req.query.scope) ? req.query.scope : 'with-works';
  const userIds = Array.from(new Set(String(req.query.userIds || '').split(/[,，\s]+/).map(s => s.trim()).filter(Boolean)));
  const count = schedMsgTargets({ scope, userIds }).length;
  res.json({ count, scope });
});
app.post('/api/admin/scheduled-messages', requireAdmin, (req, res) => {
  const v = schedMsgValidate(req.body || {});
  if (v.error) return res.status(400).json({ error: v.error });
  const s = readSchedMessages();
  const m = Object.assign(v, {
    id: schedMsgId(), enabled: true, sentTimes: 0, lastRunSlot: '', lastRunAt: '',
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), logs: [], keys: []
  });
  s.items.unshift(m);
  saveSchedMessages(s);
  res.json({ ok: true, item: m });
});
app.post('/api/admin/scheduled-messages/:id', requireAdmin, (req, res) => {
  const s = readSchedMessages();
  const m = s.items.find(x => x.id === req.params.id);
  if (!m) return res.status(404).json({ error: '任务不存在' });
  const v = schedMsgValidate(req.body || {});
  if (v.error) return res.status(400).json({ error: v.error });
  // 改了发送规则就把 lastRunSlot 清掉：同一时刻改文案/时间也要能重发一期
  if (v.mode !== m.mode || v.runAt !== m.runAt || v.time !== m.time || v.weekday !== m.weekday || v.monthday !== m.monthday) m.lastRunSlot = '';
  Object.assign(m, v, { updatedAt: new Date().toISOString() });
  saveSchedMessages(s);
  res.json({ ok: true, item: m });
});
app.post('/api/admin/scheduled-messages/:id/toggle', requireAdmin, (req, res) => {
  const s = readSchedMessages();
  const m = s.items.find(x => x.id === req.params.id);
  if (!m) return res.status(404).json({ error: '任务不存在' });
  m.enabled = !!(req.body || {}).enabled;
  if (m.enabled) { m.stoppedReason = ''; m.lastRunSlot = ''; } // 重新启用＝当期允许再发一次
  m.updatedAt = new Date().toISOString();
  saveSchedMessages(s);
  res.json({ ok: true, enabled: m.enabled });
});
// 立即发一次（试发/补发）：不改定时计划、不计入「已发次数」，但照常落发送账
app.post('/api/admin/scheduled-messages/:id/send', requireAdmin, (req, res) => {
  const s = readSchedMessages();
  const m = s.items.find(x => x.id === req.params.id);
  if (!m) return res.status(404).json({ error: '任务不存在' });
  try {
    const r = schedMsgSend(m, schedMsgSlot(m, new Date(), true));
    schedMsgRecord(s, m, Object.assign({ status: 'manual' }, r));
    saveSchedMessages(s);
    res.json({ ok: true, sent: r.sent, deduped: r.deduped, guest: r.guest });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
// 撤回该任务发出过的所有消息（按发过的 key 精确删，不误伤别的任务）
app.post('/api/admin/scheduled-messages/:id/recall', requireAdmin, (req, res) => {
  const s = readSchedMessages();
  const m = s.items.find(x => x.id === req.params.id);
  if (!m) return res.status(404).json({ error: '任务不存在' });
  const keys = new Set(Array.isArray(m.keys) ? m.keys.map(String) : []);
  if (!keys.size) return res.status(400).json({ error: '这个任务还没有发出过消息' });
  const before = notices.length;
  notices = notices.filter(n => !n.key || !keys.has(n.key));
  const removed = before - notices.length;
  const gb = guestNotices.length;
  guestNotices = guestNotices.filter(n => !n.key || !keys.has(n.key));
  const guestRemoved = gb - guestNotices.length;
  if (removed) saveNotices();
  if (guestRemoved) saveGuestNotices();
  m.keys = [];
  m.recalledAt = new Date().toISOString();
  schedMsgRecord(s, m, { status: 'recall', sent: 0, deduped: 0, guest: false, removed });
  saveSchedMessages(s);
  res.json({ ok: true, removed, guestRemoved });
});
app.delete('/api/admin/scheduled-messages/:id', requireAdmin, (req, res) => {
  const s = readSchedMessages();
  const i = s.items.findIndex(x => x.id === req.params.id);
  if (i < 0) return res.status(404).json({ error: '任务不存在' });
  s.items.splice(i, 1);
  saveSchedMessages(s); // 发送账 s.logs 留着，任务删了以后出过什么事还查得到
  res.json({ ok: true });
});

// ---- 游客公告条：未登录访客也能看到的全站公告（后台管理） ----
app.get('/api/admin/guest-notice', requireAdmin, (req, res) => {
  res.json({ items: guestNotices });
});
app.post('/api/admin/guest-notice', requireAdmin, (req, res) => {
  const { title, text, link, key } = req.body || {};
  const t = String(title || '').trim();
  const body = String(text || '').trim();
  if (!t && !body) return res.status(400).json({ error: '标题和正文至少填一个' });
  const item = upsertGuestNotice({ key, title: t, text: body, link });
  res.json({ ok: true, item });
});
app.delete('/api/admin/guest-notice/:id', requireAdmin, (req, res) => {
  const hit = guestNotices.find(n => n && n.id === req.params.id);
  const before = guestNotices.length;
  guestNotices = guestNotices.filter(n => n.id !== req.params.id);
  if (guestNotices.length === before) return res.status(404).json({ error: '公告不存在或已下架' });
  saveGuestNotices();
  // 系统公告的游客条被单独下架时同样写禁用账，免得 seedLaunchGuestOnce 重启补回来。
  const systemDisabled = hit ? disableSystemNotice(hit.key, 'guest-notice-delete') : false;
  res.json({ ok: true, systemDisabled });
});

// ---- 游客公告条：公开读取（不需要登录，首页顶部横幅的数据源） ----
app.get('/api/guest-notices', (req, res) => {
  const items = guestNotices
    .filter(n => n && n.active !== false)
    .slice(0, 3)                      // 最多同时挂 3 条，前端取第一条没被关掉的展示
    .map(n => ({ key: n.key, title: n.title, text: n.text, link: n.link }));
  res.set('Cache-Control', 'no-store');
  res.json({ items });
});

// ---- 全站置顶横幅（2026-12-07）：公开读取 + 后台管理 ----
// 这条是独立通栏，和上面的游客公告条不是一回事，别混用。
app.get('/api/top-banner', (req, res) => {
  const items = topBanners
    .filter(n => n && n.active !== false)
    .slice(0, 5)
    .map(n => ({ key: n.key, badge: n.badge, title: n.title, text: n.text, cta: n.cta, link: n.link }));
  res.set('Cache-Control', 'no-store');
  res.json({ items });
});
app.get('/api/admin/top-banner', requireAdmin, (req, res) => {
  res.json({ items: topBanners.map(n => ({
    ...n,
    stats: topBannerStats[n.key] || { views: 0, clicks: 0, clickUv: 0 }
  })) });
});
// 曝光/点击打点：公开接口，横幅内联脚本用 sendBeacon 调用（页面跳转也不丢）。
// key 必须是当前挂着的横幅，type 只认 view/click；曝光在服务端按 IP+当天去重。
app.post('/api/top-banner/track', (req, res) => {
  const b = req.body || {};
  const key = String(b.key || '').slice(0, 60);
  const type = String(b.type || '');
  if (!topBanners.some(n => n && n.key === key)) return res.status(404).json({ error: '横幅不存在' });
  if (type !== 'view' && type !== 'click') return res.status(400).json({ error: 'type 无效' });
  trackTopBanner(key, type, clientIp(req));
  res.json({ ok: true });
});
app.post('/api/admin/top-banner', requireAdmin, (req, res) => {
  const b = req.body || {};
  const key = String(b.key || '').trim();
  if (!String(b.title || '').trim() && !String(b.badge || '').trim()) {
    return res.status(400).json({ error: '标题和徽章至少填一个' });
  }
  const item = upsertTopBanner({ ...b, key });
  res.json({ ok: true, item });
});
app.delete('/api/admin/top-banner/:key', requireAdmin, (req, res) => {
  const before = topBanners.length;
  topBanners = topBanners.filter(n => n && n.key !== req.params.key);
  if (topBanners.length === before) return res.status(404).json({ error: '横幅不存在或已下架' });
  saveTopBanners();
  res.json({ ok: true });
});

// ---------- 活动兑换码：码 → 送灯火 ----------
// 场景：做活动时后台生成一批码（或一个公开口令），用户在前台输入即可领灯火。
// 结构 gift-codes.json：
//   { activities: [{ id, name, points, mode:'batch'|'public', perUser, expiresAt:'YYYY-MM-DD'|'', active, note, createdAt }],
//     codes: [{ code, activityId, maxUses, usedBy:[{ uid, at }], createdAt }] }
let giftStore = readJSON('gift-codes.json', null);
if (!giftStore || typeof giftStore !== 'object') giftStore = {};
if (!Array.isArray(giftStore.activities)) giftStore.activities = [];
if (!Array.isArray(giftStore.codes)) giftStore.codes = [];
let giftSaveTimer = null;
function saveGiftSoon() {
  if (giftSaveTimer) return;
  giftSaveTimer = setTimeout(() => {
    giftSaveTimer = null;
    writeJSON('gift-codes.json', giftStore);
  }, 500);
}
// 去掉空格/连字符并转小写：用户粘「dm-abcd-efgh」或「DM-ABCD-EFGH」都能兑
// 2026-11-30 站长口径：后台生成/展示小写，校验不区分大小写；旧大写码归一化后同样能兑。
function normGiftCode(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]/g, ''); }
// 生成 xx-xxxx-xxxx，去掉易混淆的 i o 0 1；前缀是渠道（vx=V2EX / gz=公众号），没配渠道用 dm
const GIFT_ALPHABET = 'abcdefghjklmnpqrstuvwxyz23456789';
function newGiftCode(prefix) {
  const pre = /^[a-z0-9]{2}$/.test(String(prefix || '')) ? prefix : 'dm';
  const pick = () => GIFT_ALPHABET[crypto.randomInt(GIFT_ALPHABET.length)];
  let s;
  do {
    const body = Array.from({ length: 8 }, pick).join('');
    s = pre + '-' + body.slice(0, 4) + '-' + body.slice(4);
  } while (giftStore.codes.some(c => normGiftCode(c.code) === normGiftCode(s)));
  return s;
}
function giftActOf(id) { return giftStore.activities.find(a => a.id === id) || null; }
function giftExpired(act) {
  if (!act || !act.expiresAt) return false;
  const end = Date.parse(act.expiresAt + 'T23:59:59');
  return Number.isFinite(end) && Date.now() > end;
}
function giftStatOf(actId) {
  const list = giftStore.codes.filter(c => c.activityId === actId);
  const used = list.reduce((n, c) => n + (c.usedBy || []).length, 0);
  const quota = list.reduce((n, c) => n + (c.maxUses || 1), 0);
  // 2026-12-15：后台手动标记「已给人」的码数（只做站长对账，不参与兑换校验）
  const given = list.filter(c => c.givenAt).length;
  return { codes: list.length, used, quota, given, left: Math.max(0, quota - used) };
}

// 兑换码带渠道 key（活动上配的 fr）：给用户记来源，并计入该渠道的渠道统计。
// 只记首触（acqFr 已有就不覆盖），另记最近一次（acqFrLast）；不写 user.tags ——
// tags 是公开荣誉标签，会展示在作品卡片和作者主页上，来源渠道是内部数据不该外露。
function creditFrRedeem(user, frRaw) {
  const key = normFrKey(frRaw);
  if (!key || !user) return '';
  const now = new Date().toISOString();
  if (!user.acqFr) { user.acqFr = key; user.acqAt = now; }
  user.acqFrLast = key;
  user.acqAtLast = now;
  saveUsers();
  const rec = promoVisits[key] || (promoVisits[key] = { pv: 0, uv: {}, works: {}, lastAt: '', regs: 0 });
  if (!rec.uv) rec.uv = {};
  rec.uv['u:' + user.id] = 1;   // 按 uid 去重，和链接来的人合并在同一个 UV 口径里
  rec.redeems = (rec.redeems || 0) + 1;
  rec.lastAt = now;
  schedulePromoVisitSave();
  return key;
}

// 用户兑换：登录必需（灯火要落到账号上）；同一个码每人只能兑一次，活动可再限制每人总次数
app.post('/api/gift/redeem', (req, res) => {
  const user = currentUser(req);
  if (!user) return res.status(401).json({ error: '请先登录再兑换，灯火要记到你的账号上' });
  if (!rateLimit('gift:' + user.id, 10, 600000)) {
    return res.status(429).json({ error: '试得太频繁了，歇 10 分钟再来' });
  }
  const raw = String((req.body || {}).code || '').trim();
  if (!raw) return res.status(400).json({ error: '请输入兑换码' });
  const norm = normGiftCode(raw);
  if (norm.length < 4) return res.status(400).json({ error: '兑换码太短了，检查一下有没有粘全' });
  const code = giftStore.codes.find(c => normGiftCode(c.code) === norm);
  if (!code) return res.status(404).json({ error: '兑换码不存在，检查一下字符有没有输错' });
  const act = giftActOf(code.activityId);
  if (!act) return res.status(400).json({ error: '这个兑换码所属的活动已结束' });
  if (!act.active) return res.status(400).json({ error: '活动已停止兑换' });
  if (giftExpired(act)) return res.status(400).json({ error: `活动已于 ${act.expiresAt} 结束，码不能再用了` });
  const usedBy = code.usedBy || (code.usedBy = []);
  if (usedBy.some(u => u.uid === user.id)) return res.status(400).json({ error: '这个兑换码你已经兑换过了' });
  const perUser = Math.max(1, act.perUser || 1);
  const mine = giftStore.codes.filter(c => c.activityId === act.id)
    .reduce((n, c) => n + (c.usedBy || []).filter(u => u.uid === user.id).length, 0);
  if (mine >= perUser) return res.status(400).json({ error: `「${act.name}」每人最多兑 ${perUser} 次` });
  if (usedBy.length >= (code.maxUses || 1)) return res.status(400).json({ error: '这个兑换码已经被兑完了' });
  usedBy.push({ uid: user.id, at: new Date().toISOString() });
  saveGiftSoon();
  const points = addPoints(user.id, act.points, 'gift');
  // 渠道＝活动上配的 fr；没配就从码前缀认（vx-… / gz-…）。两条路都落到用户 acqFr 上
  const channel = creditFrRedeem(user, act.fr || frOfGiftCode(code.code));
  addNotice(user.id, {
    kind: 'points',
    title: `兑换码到账 +${act.points} 盏灯火`,
    text: `你兑换了「${act.name}」的活动兑换码，${act.points} 盏灯火已到账，当前余额 ${points} 盏。`,
    points, delta: act.points
  });
  res.json({ ok: true, points, reward: act.points, activity: act.name, channel, left: Math.max(0, (code.maxUses || 1) - usedBy.length) });
});

// ---- 后台：活动列表（带兑换统计）----
app.get('/api/admin/gift', requireAdmin, (req, res) => {
  res.json(giftStore.activities.slice().reverse().map(a => ({
    ...a, frName: a.fr ? frNameOf(a.fr) : '', stat: giftStatOf(a.id), expired: giftExpired(a)
  })));
});

// ---- 后台：创建活动 + 生成码 ----
// mode=batch：生成 count 个一次性码；mode=public：1 个公开口令，最多 count 人各兑一次
app.post('/api/admin/gift', requireAdmin, (req, res) => {
  const b = req.body || {};
  const name = String(b.name || '').trim().slice(0, 40);
  if (!name) return res.status(400).json({ error: '给活动起个名字' });
  const points = parseInt(b.points, 10);
  if (!Number.isFinite(points) || points <= 0 || points > 100000) {
    return res.status(400).json({ error: '面额需是 1–100000 的整数' });
  }
  const mode = b.mode === 'public' ? 'public' : 'batch';
  const count = parseInt(b.count, 10);
  if (!Number.isFinite(count) || count < 1 || count > 500) {
    return res.status(400).json({ error: mode === 'public' ? '可兑人数需是 1–500' : '生成数量需是 1–500' });
  }
  const perUser = Math.max(1, Math.min(10, parseInt(b.perUser, 10) || 1));
  const expiresAt = /^\d{4}-\d{2}-\d{2}$/.test(String(b.expiresAt || '')) ? b.expiresAt : '';
  if (expiresAt && Date.parse(expiresAt + 'T23:59:59') < Date.now()) {
    return res.status(400).json({ error: '有效期不能早于今天' });
  }
  // 渠道 key：和投放链接 ?fr= 同一套命名，兑换成功后据此给用户记来源
  const frRaw = String(b.fr || '').trim();
  const fr = frRaw ? normFrKey(frRaw) : '';
  if (frRaw && !fr) {
    return res.status(400).json({ error: '渠道 key 只能用小写字母、数字、下划线、连字符，2–24 位（如 v2ex、wechat、xhs）' });
  }
  const act = {
    id: 'ga' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex'),
    name, points, mode, perUser, expiresAt, fr,
    active: true,
    note: String(b.note || '').trim().slice(0, 100),
    createdAt: new Date().toISOString()
  };
  const made = [];
  if (mode === 'public') {
    const custom = normGiftCode(b.code);
    if (custom && custom.length < 4) return res.status(400).json({ error: '自定义口令至少 4 个字符' });
    if (custom && giftStore.codes.some(c => normGiftCode(c.code) === custom)) {
      return res.status(400).json({ error: '这个口令已经被别的活动占用了，换一个' });
    }
    const code = custom ? String(b.code).trim().toLowerCase() : newGiftCode(fr ? frShortOf(fr) : 'dm');
    giftStore.codes.push({ code, activityId: act.id, maxUses: count, usedBy: [], createdAt: act.createdAt });
    made.push(code);
  } else {
    // 批量码带上渠道前缀：vx-… 一眼能看出是 V2EX 发的，兑换时也能靠前缀认渠道
    const prefix = fr ? frShortOf(fr) : 'dm';
    for (let i = 0; i < count; i++) {
      const code = newGiftCode(prefix);
      giftStore.codes.push({ code, activityId: act.id, maxUses: 1, usedBy: [], createdAt: act.createdAt });
      made.push(code);
    }
  }
  giftStore.activities.push(act);
  saveGiftSoon();
  res.json({ ok: true, activity: act, codes: made, stat: giftStatOf(act.id) });
});

// ---- 后台：停用 / 恢复 ----
app.post('/api/admin/gift/:id/toggle', requireAdmin, (req, res) => {
  const act = giftActOf(req.params.id);
  if (!act) return res.status(404).json({ error: '活动不存在' });
  act.active = !act.active;
  saveGiftSoon();
  res.json({ ok: true, active: act.active });
});

// ---- 后台：改活动的渠道 key（建活动时填错了不用重建，已经发出去的码照旧可用）----
app.post('/api/admin/gift/:id/fr', requireAdmin, (req, res) => {
  const act = giftActOf(req.params.id);
  if (!act) return res.status(404).json({ error: '活动不存在' });
  const raw = String((req.body && req.body.fr) || '').trim();
  const fr = raw ? normFrKey(raw) : '';
  if (raw && !fr) {
    return res.status(400).json({ error: '渠道 key 只能用小写字母、数字、下划线、连字符，2–24 位' });
  }
  act.fr = fr;
  saveGiftSoon();
  res.json({ ok: true, fr, frName: fr ? frNameOf(fr) : '' });
});

// ---- 后台：删除活动（连同它的码一起删，已兑换记录保留在用户账本里）----
app.delete('/api/admin/gift/:id', requireAdmin, (req, res) => {
  const i = giftStore.activities.findIndex(a => a.id === req.params.id);
  if (i < 0) return res.status(404).json({ error: '活动不存在' });
  const [act] = giftStore.activities.splice(i, 1);
  giftStore.codes = giftStore.codes.filter(c => c.activityId !== act.id);
  saveGiftSoon();
  res.json({ ok: true });
});

// ---- 后台：手动标记某个码「已给人」（2026-12-15）----
// 只给站长自己对账用：哪些码已经发出去了、哪些还在手里，不影响码的兑换资格。
app.post('/api/admin/gift/:id/given', requireAdmin, (req, res) => {
  const act = giftActOf(req.params.id);
  if (!act) return res.status(404).json({ error: '活动不存在' });
  const b = req.body || {};
  const norm = normGiftCode(b.code);
  const c = giftStore.codes.find(x => x.activityId === act.id && normGiftCode(x.code) === norm);
  if (!norm || !c) return res.status(404).json({ error: '这个码不在该活动下' });
  if (b.given) c.givenAt = new Date().toISOString();
  else delete c.givenAt;
  saveGiftSoon();
  res.json({ ok: true, code: String(c.code || '').toLowerCase(), given: !!c.givenAt, givenAt: c.givenAt || '' });
});

// ---- 后台：某个活动的码明细（谁兑的、什么时候）----
app.get('/api/admin/gift/:id/codes', requireAdmin, (req, res) => {
  const act = giftActOf(req.params.id);
  if (!act) return res.status(404).json({ error: '活动不存在' });
  const um = new Map(users.map(u => [u.id, displayNameOf(u.username)]));
  res.json(giftStore.codes.filter(c => c.activityId === act.id).map(c => ({
    // 2026-11-30：历史数据里的大写码在后台也按小写展示；兑换校验不区分大小写，不影响老码。
    code: String(c.code || '').toLowerCase(),
    maxUses: c.maxUses || 1,
    used: (c.usedBy || []).length,
    usedBy: (c.usedBy || []).map(u => ({ name: um.get(u.uid) || '(已注销账号)', at: u.at })),
    given: !!c.givenAt,
    givenAt: c.givenAt || ''
  })));
});

// ---- 认领暗号（每个作品单独一个 ≤10 位字符串，后台作品列表逐件设置）----
// 设了之后：作者在前台认领弹窗里填对本件暗号 → 当场归属 + 发奖，不进审核队列，
// 认领成功后暗号自动删除（用完即废）。保存为空 = 清除（这件作品回到「交证据 + 人工审核」）。
// 暗号跟随作品存储，一个暗号泄露不影响其他作品；列表响应里带明文，方便站长核对后转发给作者。
app.post('/api/admin/works/:id/claim-code', requireAdmin, (req, res) => {
  const w = works.find(x => x.id === req.params.id);
  if (!w) return res.status(404).json({ error: '作品不存在' });
  const raw = String((req.body && req.body.code) || '').trim();
  if (!raw) {
    delete w.claimCode;
    delete w.claimBonus;   // 暗号清掉，暗号认领的额外奖励一起作废（和编辑表单同一口径）
    saveWorks();
    return res.json({ ok: true, code: '', max: CLAIM_CODE_MAX, off: true });
  }
  if (/\s/.test(raw)) return res.status(400).json({ error: '暗号里不能带空格，作者手抄时容易多一位少一位' });
  if (claimCodeLen(raw) > CLAIM_CODE_MAX) {
    return res.status(400).json({ error: `暗号最多 ${CLAIM_CODE_MAX} 位` });
  }
  w.claimCode = raw;
  saveWorks();
  res.json({ ok: true, code: w.claimCode, max: CLAIM_CODE_MAX });
});

// ---- 认领申请审核 ----
app.get('/api/admin/claims', requireAdmin, (req, res) => {
  const map = new Map(works.map(w => [w.id, w]));
  const list = claims.map(c => {
    const w = map.get(c.workId);
    return {
      ...c,
      workTitle: w ? w.title : '(作品已删除)',
      workThumb: w ? (w.thumb || w.image) : '',
      workAuthor: w ? w.author : '',
      workGone: !w
    };
  }).sort((a, b) => (a.status === 'pending' ? 0 : 1) - (b.status === 'pending' ? 0 : 1)
    || (a.createdAt < b.createdAt ? 1 : -1));
  res.json(list);
});

app.post('/api/admin/claims/:id/approve', requireAdmin, (req, res) => {
  const c = claims.find(x => x.id === req.params.id);
  if (!c) return res.status(404).json({ error: '申请不存在' });
  if (c.status !== 'pending') return res.status(400).json({ error: '该申请已处理过' });
  const w = works.find(x => x.id === c.workId);
  if (!w) return res.status(404).json({ error: '作品已被删除' });
  const now = new Date().toISOString();
  c.status = 'approved';
  c.handledAt = now;
  // 归属转移 + 灯火/奖励收尾统一走 finalizeClaimTransfer（与「授权一键认领」同口径）
  const { settledTips, uploadReward, osBonus, publishedNow } = finalizeClaimTransfer(w, c.userId, c.username, 'claim');
  // 认领通过：站内通知申请人（前台铃铛可见）
  addNotice(c.userId, {
    kind: 'system',
    title: `「${w.title}」认领成功`,
    text: `管理员已确认这件作品是你做的，归到你的名下：署名、数据看板、编辑与推广权限都已生效。`
      + (publishedNow ? `这件作品原本排在之后定时发布，认领成功后已立即上线，现在就能在列表里看到。` : '')
      + (uploadReward ? (uploadReward.instantPaid
          ? `上传奖励 ${uploadReward.amount} 盏灯火已全额到账（管理员已审核，不用等观察期），现在就能去「推荐自己的作品」换个推荐位。`
          : `上传奖励 ${uploadReward.amount} 盏灯火会在作品正式上线后全额到账（管理员已审核，不用再等观察期）。`) : '')
      + (osBonus ? `已按开源作品补发 ${osBonus} 盏灯火。` : '')
      + (settledTips ? `这件作品在匿名期间收到的 ${settledTips} 盏灯火，也已转到你的余额里。` : '')
  });
  res.json({
    ok: true, work: publicWork(w), claim: c, settledTips, osBonus,
    uploadReward: uploadReward ? { amount: uploadReward.amount, instant: uploadReward.instant || 0, instantPaid: !!uploadReward.instantPaid, rest: Math.max(0, uploadReward.amount - (uploadReward.instant || 0)), first: uploadReward.first, readyAt: uploadReward.readyAt, readyHours: typeof uploadReward.readyHours === 'number' ? uploadReward.readyHours : UPLOAD_REWARD_DELAY / 3600e3 } : null
  });
});

app.post('/api/admin/claims/:id/reject', requireAdmin, (req, res) => {
  const c = claims.find(x => x.id === req.params.id);
  if (!c) return res.status(404).json({ error: '申请不存在' });
  if (c.status !== 'pending') return res.status(400).json({ error: '该申请已处理过' });
  c.status = 'rejected';
  c.handledAt = new Date().toISOString();
  c.note = String((req.body && req.body.note) || '').slice(0, 200);
  saveClaims();
  // 认领被拒：也通知一下，别让申请人一直等（作品可能已被删除，标题反查拿不到就用兜底文案）
  const rw = works.find(x => x.id === c.workId);
  addNotice(c.userId, {
    kind: 'system',
    title: `「${rw ? rw.title : '作品'}」认领未通过`,
    text: `很遗憾，你的认领申请没有通过审核${c.note ? `，原因：${c.note}` : ''}。如有异议可通过页面底部「意见建议」联系我们。`
  });
  res.json({ ok: true, claim: c });
});

// ---- 匿名投稿排查（2026-11-18）----
// 匿名（无归属）作品投稿时会记一份 IP 指纹（work.submitIp，只存哈希、不留明文）。
// 但出口会被公司网 / 校园网 NAT、甚至 Cloudflare WARP 这类轮换代理共用，「同一个人每次换一个 IP 投一件」
// 才是常态，光按 IP 分组会漏。所以两条线一起看：
//   ① 同 IP 多件（submitIp 完全相同）：入口没变，最硬的信号；
//   ② 同站点多件（link 的 host 相同）：换了 IP 也对得上——同一个站的不同页面拆成好几件投稿。
// 站长自己不列：当前请求 IP 的指纹、以及点过「忽略」的组，默认不出；?all=1 才带出来（用来撤销忽略）。
// 忽略名单存 data/anon-ip-ignore.json：{ ips: { <指纹>: <时间> }, sites: { <host>: <时间> } }
const ANON_IGNORE_FILE = 'anon-ip-ignore.json';
const ANON_LIST_MAX = 400;   // 匿名作品总共也就百来件，这里只是防御性上限

function anonIgnoreBox() {
  const b = readJSON(ANON_IGNORE_FILE, null) || {};
  return {
    ips: (b.ips && typeof b.ips === 'object') ? b.ips : {},
    sites: (b.sites && typeof b.sites === 'object') ? b.sites : {}
  };
}
function anonHostOf(link) {
  const raw = String(link || '').trim();
  if (!raw) return '';                      // 小程序等没有外链，不参与「同站点」判定
  try { return new URL(raw).hostname.replace(/^www\./i, '').toLowerCase(); }
  catch { return ''; }
}
// 商店 / 代码托管 / 博客平台：同一个 host 上挂的是不同作者的东西，按它分组只会造噪音。
// 注意 github.io 不在名单里——ulnae.github.io 这种用户子域正好是「同一个人」的强信号。
const ANON_HOST_IGNORE = new Set([
  'apps.apple.com', 'play.google.com', 'apps.microsoft.com', 'appgallery.huawei.com',
  // TapTap（2026-12-07）：游戏商店，同一 host 下挂的是不同作者的游戏，别按 host 当成同一个人
  'taptap.cn', 'taptap.com',
  'github.com', 'gitee.com', 'gitlab.com', 'itch.io', 'store.steampowered.com', 'steamcommunity.com',
  'mp.weixin.qq.com', 'juejin.cn', 'blog.csdn.net', 'zhuanlan.zhihu.com', 'www.xiaohongshu.com',
  'x.com', 'twitter.com', 'youtube.com', 'bilibili.com', 'zhihu.com'
]);
// 一人一个子域的托管平台：不同作者的项目长得像同一个站，按后缀一律不参与
const ANON_HOST_SUFFIX_IGNORE = ['.vercel.app', '.netlify.app', '.pages.dev', '.workers.dev', '.glitch.me', '.replit.app'];
function anonHostTooGeneric(host) {
  if (!host) return true;
  if (ANON_HOST_IGNORE.has(host)) return true;
  return ANON_HOST_SUFFIX_IGNORE.some(s => host.endsWith(s));
}
function anonItemOf(w) {
  return {
    id: w.id, title: w.title || '', author: w.author || '',
    link: w.link || '', host: anonHostOf(w.link),
    thumb: w.thumb || w.image || '',
    status: w.status || '', stage: w.stage || '',
    views: w.views || 0, likes: w.likes || 0, reports: w.reports || 0,
    createdAt: w.createdAt || '', ip: w.submitIp || ''
  };
}
const anonByNew = (a, b) => (a.createdAt < b.createdAt ? 1 : -1);

app.get('/api/admin/anon-submits', requireAdmin, (req, res) => {
  const showAll = String(req.query.all || '') === '1';
  const box = anonIgnoreBox();
  const myIp = ipKeyOf(req);
  const anon = works.filter(w => !w.userId && w.status !== 'deleted').slice(0, ANON_LIST_MAX).map(anonItemOf);

  const byIp = {}, byHost = {};
  for (const it of anon) {
    if (it.ip) (byIp[it.ip] = byIp[it.ip] || []).push(it);
    if (it.host && !anonHostTooGeneric(it.host)) (byHost[it.host] = byHost[it.host] || []).push(it);
  }

  const groups = [];
  const taken = new Set();
  for (const ip of Object.keys(byIp)) {
    const list = byIp[ip];
    if (list.length < 2) continue;
    list.forEach(x => taken.add(x.id));
    groups.push({
      kind: 'ip', key: ip, label: ip.slice(0, 10) + '…',
      ignored: !!box.ips[ip] || ip === myIp,
      items: list.sort(anonByNew)
    });
  }
  // 同站点：IP 组已经收走的不重复列（否则一件作品会同时挂在两个组里）
  for (const host of Object.keys(byHost)) {
    const list = byHost[host].filter(x => !taken.has(x.id));
    if (list.length < 2) continue;
    list.forEach(x => taken.add(x.id));
    groups.push({
      kind: 'site', key: host, label: host,
      ignored: !!box.sites[host],
      items: list.sort(anonByNew)
    });
  }
  groups.sort((a, b) => (b.items.length - a.items.length)
    || (a.kind === b.kind ? 0 : (a.kind === 'ip' ? -1 : 1))
    || anonByNew(a.items[0], b.items[0]));

  const singles = anon.filter(x => !taken.has(x.id)).sort(anonByNew);
  const mine = it => it.ip === myIp || !!box.ips[it.ip];

  res.json({
    anonTotal: anon.length,
    withIp: anon.filter(x => x.ip).length,
    groups: groups.filter(g => showAll || !g.ignored),
    singles: singles.filter(x => showAll || !mine(x)),
    ignoredCount: groups.filter(g => g.ignored).length + singles.filter(mine).length,
    showingAll: showAll
  });
});

// 忽略 / 恢复：只站长能改（见 ADMIN_OWNER_WRITE_SEGS，写操作在统一闸门里就挡掉了名单管理员）
app.post('/api/admin/anon-submits/ignore', requireAdmin, (req, res) => {
  const kind = String((req.body && req.body.kind) || '');
  const key = String((req.body && req.body.key) || '').trim();
  const off = !!(req.body && (req.body.off === true || req.body.off === '1'));
  if (kind !== 'ip' && kind !== 'site') return res.status(400).json({ error: 'kind 只认 ip / site' });
  if (key.length < 4 || key.length > 80) return res.status(400).json({ error: 'key 不合法' });
  const box = anonIgnoreBox();
  const bucket = kind === 'ip' ? box.ips : box.sites;
  if (off) delete bucket[key]; else bucket[key] = new Date().toISOString();
  writeJSON(ANON_IGNORE_FILE, box);
  res.json({ ok: true, ignored: !off, kind, key });
});

