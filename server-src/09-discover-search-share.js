// ---------- 首页「随便逛逛」曝光统计（阶段 1：只上报 + 后台看板，首页展示逻辑未开） ----------
// 方案定稿：docs/discover-spec-v1.md。核心口径两条：
//   n = 这件作品被多少个「不同的人」在模块里看到（累计只增不减，没有次数上限、不做窗口衰减）；
//   推过 = 每个访客自己的已看名单（users[key].ids），阶段 2 取卡时用它做「推过不再推」硬去重。
// 2026-12-06 口径修订：「真看到」从 500ms 收紧到视口中心带 + 滚动停下 1.5s；delivered 由永久
//   名单改为 30 分钟短 TTL——没真看到的卡回池，不再白烧掉作品的一次机会。新老作品仍一视同仁。
// 2026-11-15 口径修订（站长拍板）：取卡从「按 n 升序分桶、最小桶优先」改为**全池等概率纯随机**——
//   既然新老作品一视同仁，单次抽样的概率就应该相等；长期公平交给「已看名单」保证：每个访客
//   都会把没看过的作品刷到，曝光人数自然收敛，不需要再用分桶去加速（原方案见
//   docs/discover-spec-v1.md §4/§5，已废弃，文档顶部有修订记录）。
//   站长保留的唯一干预手段：后台手动加权 lv∈[-2,+2]，w = max(0.1, 1 + k·lv)（k=0 时完全纯随机）。
// 曝光/点击计数都是「去重人头」累计，不设单件存储封顶（2026-12-28 站长拍板）：
//   早期 S_CAP 从 60 提到 1000 只是看板分档的保险丝；现网 1112 件作品单件最高 292 人、
//   总曝光 8.8 万，远达不到上限，硬封顶只会让热门作品数据到顶失真，
//   也与方案顶部「n 累计只增不减、没有次数上限」的口径矛盾，故取消 EXPO_S_CAP / EXPO_C_CAP。
//   点击 c 与曝光 s 同步不封顶，保证 c ⊆ s、CTR 分子分母同口径；
//   防刷仍由 IP 设备闸门（单 IP 单作品每天最多 3 个设备人数）与限频承担。
const DISCOVER_ENABLED = String(process.env.DISCOVER_ENABLED || 'off').trim().toLowerCase() === 'on';
const DISCOVER_K_MAX = 0.6;            // 后台 k 的上限：k 只放大手动加权档位，0.6 → +2 档约 2.2 倍、−2 档约 0.2 倍
const EXPO_USER_IDS_CAP = 2000;        // 每个访客「真看过」名单的上限（LRU：超了丢最早的）
                                       // 2026-12-17 200 → 2000：站长要求「还有 N 件没逛过」只认这份名单，
                                       // 站内公开作品已 800+，200 的上限会让计数卡在「总数−200」且
                                       // 看过 200 件后开始重复推；2000 足够覆盖整站，只有重度用户才会变长
const EXPO_DELIVERED_CAP = 150;        // 「发过」名单上限：覆盖整站，防刷新后 left 回弹（2026-11-17；2026-12-17 500 → 150，30 分钟 TTL 下用不到那么多）
const EXPO_DELIVERED_TTL_MS = 30 * 60e3; // 「发过」短 TTL（2026-12-06）：只挡同一次浏览的刷新回弹，
                                       // 没等到有效曝光就回池；真看到后由 ids 接管硬去重。
const EXPO_USER_TTL_DAYS = 60;         // 已看名单保留期：不活跃即清理（2026-12-17：180 → 60，两个月没来的人重新推荐一遍即可）
const EXPO_IP_DEVICES_PER_WORK_DAY = 3;// 单 IP 单作品每天最多计 3 个设备人数：防一台机器伪造多个 vid
const EXPO_REPORT_RPH = 240;           // 单 IP 每小时上报请求数（一屏合并一次，正常浏览用不到零头）
const DISCOVER_RPH = 300;              // 取卡接口限频：取卡本身只写「已看名单」，不碰 n

// 个人口味加权（2026-11-21）：取卡时在等概率抽样上乘两个小系数，都只作用在「发卡顺序」，
// 不碰作品侧 s/c、榜单、已看名单，关掉 cfg.smart 就退回纯手动加权/纯随机。
//   兴趣：点开详情时把那件作品的分类/形态/关键词记进这个人的口味画像；取卡时同口味的冷门件优先。
//         「冷门」按模块内曝光人数 s 判定（本身就是「曝光少」的正确口径），s 大的不吃这份加权，
//         免得热门件越推越热。半衰期 30 天，口味会随时间淡掉。
//   质量：逛逛内被点开过的件按平滑 CTR 给一点点加成，让好作品从一堆没数据的件里冒头。
//         幅度压得比手动 +1 档还小，按比率（c/s）不按绝对数，避免老件靠积累的绝对数一直占便宜。
const TASTE_HALF_DAYS = 30;            // 口味半衰期：30 天没再点过同类，权重减半
const TASTE_LABEL_CAP = 40;            // 每类标签最多留 40 个（按权重保留高的）
const TASTE_COLD_S = 30;               // 模块内曝光 >= 30 人就算「不算曝光少」，不吃兴趣加权
const TASTE_BOOST = 0.6;               // 兴趣加权最大加成 60%（满匹配 + 最冷门才到顶）
const TASTE_SAT = 6;                   // 匹配分饱和常数：raw/(raw+6)，要一定点击量才接近满权重
const CLICK_MIN_S = 8;                 // 平滑 CTR 的样本门槛：模块内曝光不到 8 人不参与质量加权
const CLICK_BOOST = 0.25;              // 质量加权最大加成 25%（比手动 +1 档的 30% 还克制）
const CLICK_BASE = 0.12;               // CTR 基线：低于此不加成（(c+1)/(s+6) 的平滑值）
// 关注标签加权（2026-12-09）：登录用户关注过的标签命中的作品，取卡时乘这个系数。
// 仍走概率采样（Efraimidis–Spirakis），所以是「明显优先」不是「霸屏」——命中一件也只是权重变大，
// 其它作品照常有机会；与手动加权 / 口味 / 质量三个系数相乘，不写作品侧 s/c，不动榜单。
const TAG_FOLLOW_BOOST = 4;
// 随便逛逛「坑位加权」（2026-12-11）：注册有佣金 / 在投 / 下单有佣金三类作品在取卡时的加成。
// 站长口径：注册有佣金×3、在投×2、下单有佣金×1（1 = 不加成，但保留坑位露出与角标）。
// 仍是概率采样（Efraimidis–Spirakis），只改被抽中概率，不写 s/c、不动榜单、不挤占普通作品曝光。
const PIT_BOOST_CPA = 3;      // 注册有佣金：CPA / mixed
const PIT_BOOST_PROMO = 2;    // 在投作品：有 live 投放单（非 mini 专属位）
const PIT_BOOST_CPS = 1;      // 下单才有佣金：纯 CPS（只露坑位，不额外加权）
// 系统优先加权（2026-12-22 站长：「包括随便看看里面，电脑也应该做成系统优先的，但系统优先不是让你
// 直接推荐 Windows / macOS 系统的，也不能影响 Web、App、小程序等其他产品」）：
//   随便逛逛取卡时，命中访客系统的作品只是概率 ×SYSTEM_OS_BOOST（权重翻倍，约多占 9~10 个百分点），
//   不是整组前置、更不排除其它形态，非命中作品权重不变照常出现；
//   电脑端「系统优先」排序（sort=mobile）用同比例的轻混排：每 SYSTEM_OS_SLOT_EVERY 张最多插 1 张。
const SYSTEM_OS_BOOST = 2;
const SYSTEM_OS_SLOT_EVERY = 5;
// 访客系统 → 命中作品形态：ios/android 沿用手机端；windows/macos/linux 各认各的；
// pc（认不出系统）→ 桌面三端都算命中；没送 / 其它值 → null（不加权，老行为）。
function osPriorityTypesOf(want) {
  const v = String(want || '');
  if (v === 'ios') return ['iOS'];
  if (v === 'android') return ['Android'];
  if (v === 'windows') return ['Windows'];
  if (v === 'macos') return ['macOS'];
  if (v === 'linux') return ['Linux'];
  if (v === 'pc') return ['Windows', 'macOS', 'Linux'];
  return null;
}

// 当前「在投作品」→ adId 映射：给取卡加权判在投、给前端坑位卡挂计费埋点。
// 口径与 activeAds() 一致：source=redeem、没下线、额度/期限没到、非 mini 专属位、有 workId。
// 一件作品可能投了多位（detail/rank/list-first），取第一条有效的即可——计费按 adId 走，
// 坑位曝光只消耗这一条自荐单的额度，与它原本投的位无关（站长 12-11：所有在投单自动进）。
function livePromoByWork(now) {
  const map = new Map();
  for (const a of ads) {
    if (!a || a.active === false || !a.workId) continue;
    if (a.source !== 'redeem') continue;
    if (String(a.slot || '').startsWith('mini-')) continue;   // 小程序专属位不进网页坑位
    if (!REDEEM_SLOT_KEYS.includes(a.slot)) continue;         // 只认产品位，商业位不是灯火投放
    if (!redeemAdAlive(a, now)) continue;
    if (!map.has(a.workId)) map.set(a.workId, a.id);
  }
  return map;
}

let expoData = (() => {
  const raw = readJSON('expo.json', null);
  const d = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  if (!d.works || typeof d.works !== 'object') d.works = {};
  if (!d.users || typeof d.users !== 'object') d.users = {};
  // 2026-12-06：delivered 由「永久发过」改为 30 分钟短 TTL。老数据没有时间戳一律按过期处理，
  // 下次取卡就回池——作品的机会不该因为历史上一张没真看到的卡被永久烧掉。
  for (const k in d.users) {
    const u = d.users[k];
    if (!u || typeof u !== 'object' || Array.isArray(u)) continue;
    if (!u.deliveredAt || typeof u.deliveredAt !== 'object' || Array.isArray(u.deliveredAt)) u.deliveredAt = {};
    if (Array.isArray(u.delivered)) {
      for (const id of u.delivered) if (typeof id === 'string' && !u.deliveredAt[id]) u.deliveredAt[id] = 1;
    }
  }
  if (!d.ips || typeof d.ips !== 'object') d.ips = {};
  if (!d.manual || typeof d.manual !== 'object') d.manual = {};
  // 不推荐名单（2026-11-13）：推广/导流件从「随便逛逛」彻底移出，与手动加权分开存
  if (!d.noRec || typeof d.noRec !== 'object' || Array.isArray(d.noRec)) d.noRec = {};
  if (!d.days || typeof d.days !== 'object') d.days = {};
  if (!d.cfg || typeof d.cfg !== 'object') d.cfg = {};
  d.cfg.on = d.cfg.on === true;
  // 口味/质量加权总开关：默认开；老数据没有这个字段时按开处理。关掉后取卡退回纯手动加权/纯随机。
  d.cfg.smart = d.cfg.smart !== false;
  const k = Number(d.cfg.k);
  d.cfg.k = Number.isFinite(k) ? Math.min(DISCOVER_K_MAX, Math.max(0, k)) : 0.3;
  const dks = Object.keys(d.days).sort();
  while (dks.length > 30) delete d.days[dks.shift()];
  return d;
})();

let expoSaveTimer = null;
// 2026-12-17 性能：expo.json 是最大的一份账本（曾 18MB），同步字符串化 + 写盘一次 ~0.26s；
// 取卡 / 曝光上报都会触发，每 3 秒写一次 = 每 3 秒全站卡一下。现在改异步写盘（见 writeJSONAsync）
// 并把节流从 3 秒拉到 15 秒：delivered 有 30 分钟 TTL、ids 是「看过」名单，晚落盘十几秒没有可感知影响。
const EXPO_SAVE_GAP_MS = 60000;   // 2026-12-24：15s → 60s，8.3MB 整份重写太贵（统计账本）
function scheduleExpoSave() {
  if (expoSaveTimer) return;
  expoSaveTimer = setTimeout(() => {
    expoSaveTimer = null;
    try { writeJSONAsync('expo.json', expoData); } catch (e) { /* 统计失败不影响主流程 */ }
  }, EXPO_SAVE_GAP_MS);
}
function saveExpoNow() {
  if (expoSaveTimer) { clearTimeout(expoSaveTimer); expoSaveTimer = null; }
  try { writeJSONAsync('expo.json', expoData); } catch (e) { /* 同上 */ }
}

// 认人：登录 u: / 小程序 d: / 网页·H5·App v:（dm_vid，与作品 PV/UV、广告计费同一个口径）
function expoPersonKey(req, body) {
  const user = currentUser(req);
  if (user && user.id) return 'u:' + user.id;
  const b = body || {};
  const mini = /^[A-Za-z0-9_-]{6,64}$/.test(String(b.deviceId || '')) ? String(b.deviceId) : '';
  if (mini) return 'd:' + mini;
  const vid = /^[A-Za-z0-9_-]{8,40}$/.test(String(b.vid || '')) ? String(b.vid) : '';
  if (vid) return 'v:' + vid;
  return '';
}

function expoWorkRec(id) {
  const r = expoData.works[id] || (expoData.works[id] = { s: [], c: [], at: 0 });
  if (!Array.isArray(r.s)) r.s = [];
  if (!Array.isArray(r.c)) r.c = [];
  return r;
}
function expoUserRec(key) {
  const r = expoData.users[key] || (expoData.users[key] = { ids: [], delivered: [], deliveredAt: {}, at: 0 });
  if (!Array.isArray(r.ids)) r.ids = [];
  if (!Array.isArray(r.delivered)) r.delivered = [];
  if (!r.deliveredAt || typeof r.deliveredAt !== 'object' || Array.isArray(r.deliveredAt)) r.deliveredAt = {};
  return r;
}
// 「发过」短 TTL 清理：只留 30 分钟内发出的卡。有效曝光上报（recordExpo）会把 id 提前移走，
// 所以这里清掉的都是「发了但没真看到」的——它们回池，继续等下一个偶遇机会。
function pruneDelivered(key, now) {
  const ur = expoData.users[key];
  if (!ur || !Array.isArray(ur.delivered) || !ur.deliveredAt) return;
  const kept = [];
  let changed = false;
  for (const id of ur.delivered) {
    const at = Number(ur.deliveredAt[id]) || 0;
    if (at && now - at <= EXPO_DELIVERED_TTL_MS) kept.push(id);
    else { delete ur.deliveredAt[id]; changed = true; }
  }
  if (changed || kept.length !== ur.delivered.length) {
    ur.delivered = kept;
    scheduleExpoSave();
  }
}
// 别处（发现/最新/最热/榜单/搜索/作者主页）点开详情也算「逛过」（2026-11-20 站长拍板）。
// 只把作品塞进这个人的 ids（随便逛逛去重名单），不碰作品侧 s/c —— CTR 口径是「模块内曝光」，
// 别处的浏览混进去会把 CTR 分母搞脏。走和 recordExpo 一样的 LRU 截断，名单封顶不变。
// key 只认 u:/d:/v: 三套，ip: 兜底（behaviorLog 也挡）直接跳过，宁可少记不可记错人。
function markWanderSeen(key, wid) {
  if (!key || !/^[udv]:[A-Za-z0-9_-]{3,64}$/.test(key)) return;
  if (!wid || typeof wid !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(wid)) return;
  const ur = expoUserRec(key);
  const ii = ur.ids.indexOf(wid);
  if (ii >= 0) ur.ids.splice(ii, 1);   // 老位置拿掉再push = LRU：最近点开的排最后
  ur.ids.push(wid);
  while (ur.ids.length > EXPO_USER_IDS_CAP) ur.ids.shift();
  ur.at = Date.now();
  scheduleExpoSave();
}
// 口味画像（2026-11-21）：点开详情时顺手把那件作品的分类/形态/关键词记进这个人的兴趣档案。
// 只从「点开详情」学，不从列表曝光学——刷到不算喜欢，点进去才算（和 markWanderSeen 同一时机）。
// 调用方 trackWorkVisit 已经在入口挡掉了作者本人，这里再用同一套人键正则挡掉 ip: 兜底，
// 所以「作者自己点 / 认不出人的」都不会进画像；同 IP 的不同人各有各的人键，天然不混。
// 权重按半衰期衰减：距上次记录越久，旧标签越淡，口味会跟着人变，不会一次点击记一辈子。
// 只写 users[key].taste，不碰 ids/delivered（去重）和作品侧 s/c（CTR 口径）。
function recordTaste(key, w) {
  if (!key || !/^[udv]:[A-Za-z0-9_-]{3,64}$/.test(key)) return;
  if (!w) return;
  const cats = catsOf(w), types = typesOf(w), kws = keyWordsOf(w);
  if (!cats.length && !types.length && !kws.length) return;
  const ur = expoUserRec(key);
  let t = ur.taste;
  if (!t || typeof t !== 'object' || !t.cats || !t.types || !t.kws) {
    t = ur.taste = { cats: {}, types: {}, kws: {}, at: 0 };
  }
  const now = Date.now();
  // 时间衰减：先按距上次记录的间隔把老标签整体缩小，再叠本次点击。
  // 间隔极短（连点几件）几乎不衰减；隔了 30 天老标签减半；隔半年基本淡光。
  if (t.at) {
    const decay = Math.pow(0.5, Math.max(0, now - t.at) / (TASTE_HALF_DAYS * 86400000));
    for (const bag of [t.cats, t.types, t.kws]) {
      for (const k in bag) {
        const v = (bag[k] || 0) * decay;
        if (v < 0.05) delete bag[k]; else bag[k] = v;
      }
    }
  }
  // 分类权重 1.0、形态 0.4、关键词 0.3：分类最能代表口味，形态太粗（Web 谁都有），关键词噪声多。
  for (const c of cats) t.cats[c] = (t.cats[c] || 0) + 1;
  for (const y of types) t.types[y] = (t.types[y] || 0) + 0.4;
  for (const k of kws) t.kws[k] = (t.kws[k] || 0) + 0.3;
  // 每类标签封顶：只留权重最高的若干个，防一个人乱点把档案撑爆。
  for (const bag of [t.cats, t.types, t.kws]) {
    const keys = Object.keys(bag);
    if (keys.length > TASTE_LABEL_CAP) {
      keys.sort((a, b) => bag[b] - bag[a]);
      for (const k of keys.slice(TASTE_LABEL_CAP)) delete bag[k];
    }
  }
  t.at = now;
  scheduleExpoSave();
}
// 清空口味画像：用户主动「清空浏览记录」时一并忘掉，免得嘴上说清了、推荐还偷偷记着偏好。
// 只删 users[key].taste，不动 ids/delivered（那是「重新推荐一遍」的职责）和作品侧 s/c。
function tasteClear(key) {
  if (!key || !/^[udv]:[A-Za-z0-9_-]{3,64}$/.test(key)) return;
  const ur = expoData.users[key];
  if (!ur || !ur.taste) return;
  delete ur.taste;
  scheduleExpoSave();
}
// 「发过」名单：发卡即记，但只保留 30 分钟（2026-12-06 改）。
// 原来它永久烧掉作品的一次机会：首屏闸挡住了 ids 统计，delivered 却早把那批卡排除了；
// 用户快速划过、切后台没真看到也是一样。现在只在这半小时里防刷新回弹（left 不回弹），
// 真看到后由 recordExpo 把 id 移到这里、交给 ids 做 180 天硬去重；没看到就到期回池。
// 与 ids 彻底分开——作品侧 s/c 曝光点击统计不碰，CTR 口径不变。
function recordDelivered(key, ids) {
  if (!key || !Array.isArray(ids) || !ids.length) return;
  const ur = expoUserRec(key);
  const now = Date.now();
  for (const id of ids) {
    const ii = ur.delivered.indexOf(id);
    if (ii >= 0) ur.delivered.splice(ii, 1);   // 又发到一次 → 重新计 TTL
    ur.delivered.push(id);
    ur.deliveredAt[id] = now;
  }
  while (ur.delivered.length > EXPO_DELIVERED_CAP) {
    const old = ur.delivered.shift();
    delete ur.deliveredAt[old];
  }
  ur.at = now;
  scheduleExpoSave();
}
// 单 IP 单作品每天的人数额度桶：数组里只存「真正计了数」的人，跨天自动重建
function expoIpDayRec(ipk) {
  const dk = dateKey();
  let r = expoData.ips[ipk];
  if (!r || r.day !== dk) r = expoData.ips[ipk] = { day: dk, works: {} };
  if (!r.works || typeof r.works !== 'object') r.works = {};
  return r;
}
function expoManualLv(id) {
  const m = expoData.manual[id];
  if (!m) return 0;
  if (m.until && m.until < Date.now()) return 0;
  return Math.max(-2, Math.min(2, Number(m.lv) || 0));
}
// 「不推荐」（2026-11-13）：从随便逛逛彻底移出——不参与取卡、不参与重温混填、也不参与
// 「继续随机」。与手动加权是两件事：加权只是提高/降低被抽中的概率，不推荐是「不出现在推荐位」，
// 所以两者互斥存储（设了不推荐会清掉加权档位，反之亦然）。
// until=0 表示长期有效：推广件通常没有到期日，等站长手动解除。
function expoNoRec(id) {
  const m = expoData.noRec[id];
  if (!m) return null;
  if (m.until && m.until < Date.now()) return null;
  return m;
}

// 打开后台看板 / 启动时顺手清一遍：过期名单、过期加权、旧日计数、跨天的 IP 桶
function pruneExpo() {
  const cutoff = Date.now() - EXPO_USER_TTL_DAYS * 86400000;
  for (const k in expoData.users) {
    const r = expoData.users[k];
    if (!r || (r.at || 0) < cutoff) delete expoData.users[k];
  }
  for (const id in expoData.manual) {
    const m = expoData.manual[id];
    if (m && m.until && m.until < Date.now()) delete expoData.manual[id];
  }
  for (const id in expoData.noRec) {
    const m = expoData.noRec[id];
    if (m && m.until && m.until < Date.now()) delete expoData.noRec[id];
  }
  const dks = Object.keys(expoData.days).sort();
  while (dks.length > 30) delete expoData.days[dks.shift()];
  const today = dateKey();
  for (const k in expoData.ips) {
    const r = expoData.ips[k];
    if (!r || r.day !== today) delete expoData.ips[k];
  }
}
// 2026-12-17：「发过」名单只有 30 分钟 TTL（EXPO_DELIVERED_TTL_MS），但以前只在本人下次取卡时
// 才顺手清（pruneDelivered 按人调），绝大多数人离开后记录就永久躺在盘上——12 月实测盘上
// 31.7 万条、delivered + deliveredAt 合计 12MB。这里全站扫一遍清掉过期项（含老数据 1 的占位戳），
// 放在启动 + 每 10 分钟定时跑；pruneExpo 每次取卡都会调，不能把全站名单扫一遍。
function pruneExpoDelivered() {
  const now = Date.now();
  let changed = false;
  for (const k in expoData.users) {
    const r = expoData.users[k];
    if (!r || !Array.isArray(r.delivered) || !r.delivered.length) continue;
    if (!r.deliveredAt || typeof r.deliveredAt !== 'object') r.deliveredAt = {};
    const kept = [];
    for (const id of r.delivered) {
      const t = Number(r.deliveredAt[id]) || 0;
      if (t > 1 && now - t <= EXPO_DELIVERED_TTL_MS) { kept.push(id); continue; }
      if (r.deliveredAt[id] !== undefined) delete r.deliveredAt[id];
      changed = true;
    }
    if (kept.length !== r.delivered.length) { r.delivered = kept; changed = true; }
  }
  return changed;
}
try {
  if (pruneExpoDelivered()) scheduleExpoSave();
} catch (e) { /* 启动清理失败不影响服务 */ }
const expoDeliveredTimer = setInterval(() => {
  try { if (pruneExpoDelivered()) scheduleExpoSave(); } catch (e) { /* 清理失败下次再试 */ }
}, 10 * 60 * 1000);
if (expoDeliveredTimer.unref) expoDeliveredTimer.unref();

// 记一次曝光：前端把一屏卡片合并成一个批量请求。
// 上报口径 2026-12-06 收紧：卡片要在视口中间 60% 带内、滚动停下后持续 1.5s 才算（原 500ms
// 会把一屏 12 张同时烧掉）。到了这里就是「真看到了」——写 ids 做硬去重，并从 delivered 移除。
// 幂等——同一个人对同一件作品无论上报多少次，n 都只加 1（所以阶段 2 的「继续随机」
// 模式照常上报也不会把 n 刷高）。同一件作品的名单照常记，哪怕今天这个 IP 的设备
// 额度用完：名单是阶段 2「推过不再推」的依据，少记会让用户重复看到同一张卡。
function recordExpo(req, body) {
  body = body || {};
  const key = expoPersonKey(req, body);
  if (!key) return { ok: true, skipped: 'no-person' };   // 必须认得出人：宁可少算不可错算（spec §8）
  const ua = String(req.headers['user-agent'] || '');
  if (!/Mozilla|Chrome|Safari|Firefox|Edg|MicroMessenger/i.test(ua)) return { ok: true, skipped: 'ua' };
  if (deviceOf(req, false) === 'bot') return { ok: true, skipped: 'bot' };
  const ids = (Array.isArray(body.ids) ? body.ids : [])
    .slice(0, 60).map(x => String(x || '').slice(0, 40)).filter(Boolean);
  if (!ids.length) return { ok: true, skipped: 'no-ids' };
  const ipk = ipKeyOf(req);
  if (!rateLimit('expo:' + ipk, EXPO_REPORT_RPH, 3600000)) return { ok: true, skipped: 'rate' };
  const user = currentUser(req);
  const ipDay = expoIpDayRec(ipk);
  const now = Date.now();
  let counted = 0;
  for (const wid of ids) {
    const w = works.find(x => x && x.id === wid);
    if (!w || !isVisible(w)) continue;
    if (user && w.userId && w.userId === user.id) continue;   // 作者自己不计（与 trackWorkAction 同一立场）
    const rec = expoWorkRec(wid);
    if (!rec.s.includes(key)) {
      const devs = ipDay.works[wid] || (ipDay.works[wid] = []);
      let countable = devs.includes(key);
      if (!countable && devs.length < EXPO_IP_DEVICES_PER_WORK_DAY) { devs.push(key); countable = true; }
      if (countable) {
        rec.s.push(key);
        counted++;
        const dk = dateKey();
        expoData.days[dk] = (expoData.days[dk] || 0) + 1;
      }
      rec.at = now;
    }
    const ur = expoUserRec(key);
    const ii = ur.ids.indexOf(wid);
    if (ii >= 0) ur.ids.splice(ii, 1);
    ur.ids.push(wid);
    while (ur.ids.length > EXPO_USER_IDS_CAP) ur.ids.shift();
    // 真看到了：ids 已承担 180 天硬去重，delivered 这条短 TTL 记录就没用了
    const di = ur.delivered.indexOf(wid);
    if (di >= 0) { ur.delivered.splice(di, 1); delete ur.deliveredAt[wid]; }
    ur.at = now;
  }
  scheduleExpoSave();
  return { ok: true, counted };
}

// 详情点击：单独字段，不改 n、不消耗曝光名额（方案 A 敲定）。
// 硬约束 c ⊆ s：没在模块里曝光过就点进来的不算模块 CTR，保证分子分母同口径（spec §8）。
function recordExpoClick(req, body) {
  body = body || {};
  const wid = String(body.workId || '').slice(0, 40);
  if (!wid) return { ok: true, skipped: 'no-work' };
  const key = expoPersonKey(req, body);
  if (!key) return { ok: true, skipped: 'no-person' };
  const ua = String(req.headers['user-agent'] || '');
  if (!/Mozilla|Chrome|Safari|Firefox|Edg|MicroMessenger/i.test(ua)) return { ok: true, skipped: 'ua' };
  if (deviceOf(req, false) === 'bot') return { ok: true, skipped: 'bot' };
  const w = works.find(x => x && x.id === wid);
  if (!w || !isVisible(w)) return { ok: true, skipped: 'invisible' };
  const user = currentUser(req);
  if (user && w.userId && w.userId === user.id) return { ok: true, skipped: 'owner' };
  const rec = expoWorkRec(wid);
  if (!rec.s.includes(key)) return { ok: true, skipped: 'not-exposed' };
  if (!rec.c.includes(key)) rec.c.push(key);
  rec.at = Date.now();
  // 行为流水：逛模块里的点击（曝光在别处记，这里只记「真点开了」）。
  // 上面对 c 去重但不封顶，流水照样记——同一人隔天又点一次，是「习惯」不是重复计数。
  behaviorLog(key, 'click', { w: wid, f: 'discover' });
  scheduleExpoSave();
  return { ok: true };
}

// ---------- 阶段 2：取卡（spec §3.3 / §4 / §5，docs/discover-spec-v1.md） ----------
// 字符串 → 32 位种子（xmur3 精简版）：把 vid+nonce 变成 mulberry32 能吃的种子
function strSeed32(str) {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^= h >>> 16) >>> 0;
}

// 取卡权重（2026-11-21）：在后台手动加权之上叠两个小系数，都只改变「被抽中的概率」，
// 不写回作品侧 s/c、不改已看名单、不动榜单——和手动加权同一立场，纯发卡顺序。
//   兴趣：这个人的口味画像命中的分类/形态/关键词越多、作品曝光越少，加成越大。
//         s >= TASTE_COLD_S（不算「曝光少」）就完全不吃这份加权，专门帮冷门件找到对的人。
//   质量：逛逛内平滑 CTR = (点击+1)/(曝光+6)，过了基线才加一点点；按比率不按绝对数，
//         曝光大的作品 CTR 会被自然稀释，不会因为历史积累一直霸位。
// 概率下限仍钳在 0.1；三个系数都是乘上去的，没有画像、没手动加权时 weight=1，退化成纯洗牌。
function discoverWeightOf(w, k, taste, followKeys, promoIds, osTypes) {
  const lv = expoManualLv(w.id);
  let weight = Math.max(0.1, 1 + k * lv);
  // 关注标签（2026-12-09）：登录用户关注过的标签，作品关键词命中任意一个就乘加成。
  // followKeys 是 Set<归一化标签 key>，命中即乘一次（不按命中个数叠乘，防止堆关键词刷权重）。
  if (followKeys && followKeys.size) {
    let hit = false;
    for (const x of tagAggregateWordsOf(w)) { if (followKeys.has(tagNormKey(x))) { hit = true; break; } }
    if (hit) weight *= TAG_FOLLOW_BOOST;
  }
  // 坑位加权（2026-12-11）：注册有佣金 / 在投 / 下单有佣金，三类互斥取最高一档，不叠乘
  // （一件 mixed 且又在投的作品只吃 ×3，不会 ×3×2 变成霸屏）。仍是概率采样，只是更容易被抽中。
  const pitBoost = (promoIds && promoIds.has(w.id)) ? PIT_BOOST_PROMO
    : (w.commissionType === 'CPA' || w.commissionType === 'mixed') ? PIT_BOOST_CPA
    : (w.commissionType === 'CPS') ? PIT_BOOST_CPS : 1;
  weight *= pitBoost;
  // 系统优先（2026-12-22）：访客系统命中的作品乘 SYSTEM_OS_BOOST，只提概率不改其它形态权重；
  // Web / App / 小程序等照样有权重、照常被抽到，不会变成整屏只推 Windows / macOS。
  if (osTypes && osTypes.length) {
    const wt = typesOf(w);
    if (osTypes.some(t => wt.includes(t))) weight *= SYSTEM_OS_BOOST;
  }
  if (!taste) return weight;
  const rec = expoData.works[w.id];
  const s = rec && Array.isArray(rec.s) ? rec.s.length : 0;
  const c = rec && Array.isArray(rec.c) ? rec.c.length : 0;

  // 兴趣加权：只给「曝光少」的件。raw = 命中的分类/形态/关键词加权和，
  // 经 raw/(raw+SAT) 饱和到 (0,1)，再乘冷门度，最多 +TASTE_BOOST。
  if (s < TASTE_COLD_S) {
    let raw = 0;
    for (const x of catsOf(w)) raw += (taste.cats[x] || 0);
    for (const x of typesOf(w)) raw += (taste.types[x] || 0);
    for (const x of keyWordsOf(w)) raw += (taste.kws[x] || 0);
    if (raw > 0) {
      const cold = 1 - s / TASTE_COLD_S;
      const sat = raw / (raw + TASTE_SAT);
      weight *= 1 + TASTE_BOOST * cold * sat;
    }
  }
  // 质量加权：样本够（s>=门槛）且 CTR 过基线才加，幅度封顶 CLICK_BOOST。
  if (s >= CLICK_MIN_S) {
    const ctr = (c + 1) / (s + 6);
    if (ctr > CLICK_BASE) {
      weight *= 1 + CLICK_BOOST * Math.min(1, (ctr - CLICK_BASE) / (1 - CLICK_BASE));
    }
  }
  return weight;
}
// 全池抽样（2026-11-15 起）：Efraimidis–Spirakis，key = rand^(1/w)，key 大者胜，无放回一次出 take 张。
// taste 为 null 时权重只来自手动加权（或纯洗牌）；有画像时叠兴趣/质量两个小系数。
function discoverManualSample(list, take, k, taste, followKeys, promoIds, osTypes) {
  return list
    .map(w => {
      const weight = discoverWeightOf(w, k, taste, followKeys, promoIds, osTypes);
      return { w, key: Math.pow(Math.random() + 1e-12, 1 / weight) };
    })
    .sort((a, b) => b.key - a.key)
    .slice(0, take)
    .map(x => x.w);
}
function shuffleInPlace(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// 取卡主逻辑（mode=pool，2026-11-15 修订）：在「这个人没看过的作品」里全池等概率抽样，
// 不再按 n 分桶。空了不硬凑：全站看完 → state='empty'，交给前端空状态。
// 取卡是纯读：不写已看名单。「看过」的唯一写入点是 recordExpo（可视区 ≥50% 持续 500ms 的
// 真实曝光上报）——发卡时抢先写名单会导致刷新几轮就把池子刷空（2026-11-09 线上踩过）。
//
// 「新」角标分界线（2026-11-12）：这个人上次来逛之后上架的才算新。
// 为什么不用固定的「7 天内」：小站一次批量上架几十件，固定窗口会让半屏卡片都挂「新」
// （实测 31 张卡 16 张命中），等于没标。相对「上次来」才是「这里有新作」的本意。
// 口径：walkBase = 本次到访的基准时刻，整个到访期间保持不变；只有「离开超过半小时再回来」
// 才算新的一次到访（ur.at 由曝光上报持续刷新，一直逛就一直不算离开）。
// 两个兜底：① 第一次来 / 隔了 7 天以上 → 只看最近 24 小时（否则新用户一进来满屏「新」）；
// ② 同一到访内反复刷新、点进详情再回来，基准不动 → 「新」不会逛一圈就消失。
function wanderFreshSince(key, now) {
  let ur = expoData.users[key];
  if (!ur) ur = expoData.users[key] = { ids: [], delivered: [], deliveredAt: {}, at: 0 };   // at:0 → 走「第一次来」兜底
  const lastSeen = Number(ur.at) || 0;
  const newVisit = !Number(ur.walkBase) || (now - lastSeen) > 30 * 60e3;
  if (newVisit) {
    ur.walkBase = (lastSeen && now - lastSeen <= 7 * 86400e3) ? lastSeen : now - 86400e3;
  }
  ur.at = now;
  scheduleExpoSave();
  return ur.walkBase;
}
// exclude：前端「已经在屏上」的作品 id 集合，只在「加载更多」时传。
// 为什么需要它：已看名单（users[key].ids）只有**真的看到**（可视 ≥50% 持续 500ms）才写，
// 而「加载更多」追加的卡本来就在视口下方——没看过的池子一动不动，下一批照样把同一批
// 没看过的随机抽回来，前端只能去重丢掉。结果就是按钮一直亮、点一次只多两三张、
// 点到最后一张新的都没有（2026-11-13 线上手机端现象，PC 上因为老账号记着「最新」排序看不到）。
// 传了 exclude 之后：每批都能拿到整屏真没屏过的卡；池子发完返回 state='drained'，前端收按钮。
// 2026-12-12：随便逛逛「看过」标记的判定＝这件作品这个人真点开过（work-visits 的按人账）。
// 不用 expo.ids：那是推荐池的去重名单，会被「清空已看」清掉，但「看过」是事实，不该跟着消失。
// 站长另给了「连标记一起清」的选项，那个只在 expo.users[key].mkClearAt 记一个时刻，
// 账本本身一个字都不动——work-visits 是 PV/UV 和榜单分数的账，不能为了清标记去删。
function wanderSawWork(key, workId) {
  const rec = workVisits[workId];
  if (!rec || !rec.uv || !rec.uv[key]) return false;
  const ur = expoData.users && expoData.users[key];
  const clearedAt = (ur && Number(ur.mkClearAt)) || 0;
  if (!clearedAt) return true;
  // 清过标记：只有清完之后再来的才算「又看过」。优先用 uvAt 的时刻（精确到毫秒）；
  // 老数据没这个字段，退回 days 明细按天比——同一天清的只能等第二天再来才算，
  // 这是历史数据的能力边界，不影响新记录。
  const lastAt = rec.uvAt && Number(rec.uvAt[key]);
  if (lastAt) return lastAt > clearedAt;
  const dayKeys = Object.keys(rec.days || {}).sort();
  const clearDay = dateKey(new Date(clearedAt));
  for (let i = dayKeys.length - 1; i >= 0; i--) {
    const d = rec.days[dayKeys[i]];
    if (d && d.uv && d.uv[key]) return dayKeys[i] > clearDay;
  }
  return false;
}

function discoverPick(req, key, size, exclude) {
  pruneExpo();
  pruneDelivered(key, Date.now());   // 30 分钟没等到有效曝光的卡回池（2026-12-06）
  // 自己的作品不推荐给自己（2026-11-09 用户拍板）：作者天天看自己的东西，占推荐位纯浪费。
  // 只影响发卡顺序，不影响任何统计口径——曝光/点击上报、后台看板照常记录。
  const me = currentUser(req);
  const mine = me ? new Set(works.filter(w => w.userId === me.id).map(w => w.id)) : null;
  const seenRec = expoData.users[key];
  const seen = new Set(seenRec && Array.isArray(seenRec.ids) ? seenRec.ids : []);
  // 「发过」在 30 分钟内也算逛过：挡的是 exclude 消耗整池后刷新冒旧卡（2026-11-17）。
  // 超过 30 分钟没上报有效曝光就回池（2026-12-06），仍与 ids 分开存，s/c 口径不受影响。
  const delivered = new Set(seenRec && Array.isArray(seenRec.delivered) ? seenRec.delivered : []);
  // 不推荐件（推广/导流）在源头剔掉：取卡池、重温混填、total 共用这一份，不搞三处过滤
  const all = publicWorks(req).filter(w => !expoNoRec(w.id));
  const skip = exclude instanceof Set ? exclude : new Set();
  // 2026-12-17 口径纠偏（站长反馈「清空已看后 826 变 781，跟文案矛盾」）：
  //   recTotal = 这个人在逛逛里可能刷到的总件数（去掉自己的、不推荐的）；
  //   unseen   = recTotal − 已看名单里真看过的件数（只认 ids；发出去还没看到的卡不算）。
  // 「共 N 件 / 还有 N 件没逛过」用这两个数；delivered 只管这 30 分钟别再发同一张，不参与计数。
  let seenInAll = 0;
  let recTotal = 0;
  for (const w of all) {
    if (mine && mine.has(w.id)) continue;
    recTotal++;
    if (seen.has(w.id)) seenInAll++;
  }
  const unseenNow = Math.max(0, recTotal - seenInAll);
  const pool = [];
  for (const w of all) {
    if (mine && mine.has(w.id)) continue;
    if (seen.has(w.id) || delivered.has(w.id)) continue;
    pool.push(w);
  }
  // 待发池：还没发到过这个人的件数（30 分钟内发过未看的已扣掉），left 只给「还有没有下一批」用
  const unseenTotal = pool.length;
  if (!unseenTotal) return { state: 'empty', list: [], revisit: [], total: recTotal, left: 0, unseen: unseenNow };
  // 「猜你喜欢」前置（2026-12-12 站长）：首屏撤下来的推荐挪到随便逛逛最前面几张。
  // 只在第一批（前端没带 exclude）插，翻页/加载更多不再插——那时候用户已经在往下翻了，
  // 中间突然冒几张"猜的"只会打断浏览。口径跟首屏同一套（heroRecWorks），够线几张出几张，
  // 不够就不占位，直接由随机取卡补满。
  let recRows = [];
  if (!skip.size) {
    try {
      const exRec = new Set(delivered);
      if (mine) mine.forEach(id => exRec.add(id));
      recRows = heroRecWorks(me, HERO_REC_FRONT, { key }, exRec);
    } catch { recRows = []; }
  }
  const recIds = new Set(recRows.map(w => String(w.id)));
  // 屏上已有的直接不参与发牌；全被排掉 → drained（前端收按钮），不是「全站看完了」的 empty
  const poolOpen = pool.filter(w => !(skip.size && skip.has(w.id)) && !recIds.has(String(w.id)));
  if (!poolOpen.length && !recRows.length) return { state: 'drained', list: [], revisit: [], total: recTotal, left: unseenTotal, unseen: unseenNow };

  // 全池抽样：k 放大后台手动加权档位；有口味画像时再叠兴趣/质量两个小系数（见 discoverWeightOf）。
  // 三种系数都没有时就是纯洗牌，每件作品概率相等（2026-11-15 口径，cfg.smart=false 时回到这条）。
  const k = Number(expoData.cfg.k) || 0;
  const taste = expoData.cfg.smart !== false && seenRec && seenRec.taste ? seenRec.taste : null;
  // 关注标签（2026-12-09）：登录用户关注过的标签 key 集合，传给加权函数让命中作品优先。
  // 未登录（v:/d:）没有关注关系，followKeys 为空，退化成原逻辑。
  const followKeys = me ? new Set(followingTagKeys(me.id)) : null;
  // 在投作品映射（2026-12-11）：取卡判在投加权 + 返回给前端坑位卡挂计费埋点用。
  // 一次取卡算一次，多个候选作品共用，不逐件遍历 ads。
  const promoIds = livePromoByWork(Date.now());
  // 系统优先（2026-12-22）：只在「随便看看」取卡概率里轻加权（×SYSTEM_OS_BOOST），不筛掉任何形态。
  const osTypes = osPriorityTypesOf(req.query.mobileOS);
  const take = Math.max(0, size - recRows.length);
  const out = recRows.concat(poolOpen.length && take
    ? discoverManualSample(poolOpen, Math.min(take, poolOpen.length), k, taste, followKeys, promoIds, osTypes)
    : []);
  const revisit = [];

  // 有序补齐：填不满一屏才从全站随机混填（2026-11-11 起池子已含没看过的降级件）。
  // 2026-12-12 站长要「看过的作品给个轻标记」：补齐分两轮，先补这个人真看过的并记进 revisit
  // （前端打「看过」角标），不足再用没看过的凑满、不打标。
  // 旧实现是 rest 一把梭全标 revisit，注释写着「剩下的只有真看过的」但实际含没看过的，
  // 于是没点开过的卡也顶着「重温」，标记不可信。判定走 wanderSawWork（work-visits 永久账），
  // 跟 expo.ids 无关：清空已看只重置推荐池，标记留着。
  // 补齐同样跳过自己的作品——标也不该标到自己的东西上。
  if (out.length < size) {
    const picked = new Set(out.map(w => w.id));
    const rest = shuffleInPlace(all.filter(w => !picked.has(w.id) && !skip.has(w.id) && !(mine && mine.has(w.id)) && !expoNoRec(w.id)));
    const seenRest = [];
    const unseenRest = [];
    for (const w of rest) (wanderSawWork(key, w.id) ? seenRest : unseenRest).push(w);
    for (const w of seenRest) {
      if (out.length >= size) break;
      out.push(w); revisit.push(w.id);      // 真看过的才打标
    }
    for (const w of unseenRest) {
      if (out.length >= size) break;
      out.push(w);                          // 没看过的只凑满一屏，不打标
    }
  }
  const state = revisit.length ? 'partial' : 'full';
  // 2026-12-12：标记不能只挂在补齐卡上。清空已看之后，看过的作品会作为正常卡回到池子最前面，
  // 那时它们不是补齐卡、也就没有标，用户会以为「我的标记被清掉了」。所以出卡后统一再扫一遍：
  // 池子发的卡只要这个人真看过也标上。state 仍只看补齐——它决定前端「还有更多」按钮留不留。
  const markedIds = new Set(revisit);
  for (const w of out) if (!markedIds.has(w.id) && wanderSawWork(key, w.id)) markedIds.add(w.id);

  return {
    state, list: out, revisit: [...markedIds],
    total: recTotal,
    // left = 还没发到这个人的件数（本批还未扣，路由里再扣 freshIds）：只管「加载更多」按钮亮不亮
    left: Math.max(0, unseenTotal),
    // unseen = 真正没逛过的件数（只认已看名单 ids，发出去的卡不扣）：给「还有 N 件没逛过」文案用
    unseen: unseenNow
  };
}

// 继续随机（mode=random，spec §3.4）：种子 = vid+nonce 洗牌全站，按页发牌。
// 同一 seed 顺序稳定、翻页不重复、不撞车；换 nonce 换顺序；服务端无状态。
function discoverRandom(req, key, seedStr, page, size) {
  // 不推荐件同样不进「继续随机」：这条也是随便逛逛的翻法，推广件不该换个入口又冒出来
  const all = publicWorks(req).filter(w => !expoNoRec(w.id));
  // 随机翻翻同样跳过自己的作品（与 discoverPick 同一立场）；洗牌前的数组变短只会
  // 让页切片少掉那几件，同一 nonce 的顺序仍然稳定。
  const me = currentUser(req);
  const deck = me ? all.filter(w => w.userId !== me.id) : all;
  const rand = mulberry32(strSeed32(key + '|' + seedStr));
  const arr = deck.slice();
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return { state: 'random', list: arr.slice(page * size, page * size + size), revisit: [], total: deck.length, page };
}

// GET /api/discover 路由注册在 app 初始化之后（见 /api/featured 旁的 discoverRoute）

// 后台看板数据：分布 / 全站 CTR / Top20 / 从未曝光清单。
// 「从未曝光」清单最有用——它直接告诉你雨露均沾有没有生效（spec §7）。
function expoOverview() {
  pruneExpo();
  const visibleAll = works.filter(w => isVisible(w));
  // 后台三张表（Top / 从未曝光 / 不推荐）要能按作者搜：站长常是「那谁的作品别再推了」，
  // 手里只有昵称没有 ID。署名号与昵称都给一份；匿名件只给「匿名」，别在后台泄露匿名作者。
  const dscAuthor = w => (w.anonymous === true
    ? { author: '', authorName: '匿名' }
    : { author: w.author || '', authorName: displayNameOf(w.author) || '' });
  // 不推荐件不参与曝光分布与 Top/从未曝光两张表（它们本来就不该被推），单独列一张清单
  const blocked = visibleAll.filter(w => expoNoRec(w.id)).map(w => {
    const m = expoNoRec(w.id) || {};
    return {
      id: w.id, title: w.title || '（无标题）', at: m.at || 0, until: m.until || 0,
      ...dscAuthor(w)
    };
  }).sort((a, b) => b.at - a.at);
  const visible = visibleAll.filter(w => !expoNoRec(w.id));
  // 2026-12-01 站长改分档：旧档 30+ 挤了 437 件（其中 365 件卡在旧 S_CAP=60）看不出梯队；
  // 新档按 50/200/500 切，边界用前闭后闭写成 1-50 / 51-200 / 201-500 / 500+，与后台 __dscBucketOf 一致。
  const buckets = { '0': 0, '1-50': 0, '51-200': 0, '201-500': 0, '500+': 0 };
  let sSum = 0, cSum = 0;
  const rows = [], never = [];
  for (const w of visible) {
    const rec = expoData.works[w.id];
    const n = rec ? rec.s.length : 0;
    const c = rec ? rec.c.length : 0;
    sSum += n; cSum += c;
    const row = {
      id: w.id, title: w.title || '（无标题）', n, clicks: c,
      ctr: n ? +((c / n) * 100).toFixed(1) : 0,
      at: rec ? (rec.at || 0) : 0,
      manual: expoManualLv(w.id),
      ...dscAuthor(w)
    };
    if (n === 0) { buckets['0']++; never.push(row); }
    else {
      if (n <= 50) buckets['1-50']++;
      else if (n <= 200) buckets['51-200']++;
      else if (n <= 500) buckets['201-500']++;
      else buckets['500+']++;
      rows.push(row);
    }
  }
  rows.sort((a, b) => b.n - a.n || b.clicks - a.clicks || String(a.id).localeCompare(String(b.id)));
  return {
    cfg: {
      envEnabled: DISCOVER_ENABLED, on: expoData.cfg.on === true, k: Number(expoData.cfg.k) || 0,
      smart: expoData.cfg.smart !== false,
      kMax: DISCOVER_K_MAX, userTtlDays: EXPO_USER_TTL_DAYS
    },
    totals: {
      works: visibleAll.length, exposed: rows.length, never: never.length,
      blocked: blocked.length,
      persons: sSum, clicks: cSum, ctr: sSum ? +((cSum / sSum) * 100).toFixed(2) : 0
    },
    buckets,
    top: rows,            // 不再截断 Top 20，后台前端分页查看全部
    never: never,         // 不再截断前 100，后台前端分页查看全部
    blocked: blocked,     // 不推荐清单（推广/导流件），按设置时间倒序
    days: Object.keys(expoData.days).sort().map(k => ({ day: k, n: expoData.days[k] })),
    manual: Object.entries(expoData.manual).map(([id, m]) => ({ id, lv: m.lv, until: m.until || 0 }))
  };
}

// ---------- 站内搜索词：大家到底在找什么 ----------
// 只回答「大家在找什么」：存 词 / 次数 / 0 结果次数 / 最近时间，另存一份「搜过这个词的人数花名册」——
// 花名册只放认人键（u:账号 / v:dm_vid / ip:哈希）和最后搜索日期，用来把前台榜单按人数去重；不存原始 IP、不存搜索内容。
// 数据来源是 /api/works?q= 真正执行搜索的那一刻，顺手记下命中条数——
// 「搜到了但没有结果」比「搜得多」更有价值：它直接告诉我们站里缺哪类作品。
const SEARCH_LOG_RETENTION_DAYS = 180;
const SEARCH_KW_MAX = 600;             // 最多留 600 个不同词，超出按「冷 + 少」淘汰
const SEARCH_KW_PER_IP_HOUR = 200;     // 单 IP 每小时上报上限，防刷热词
const SEARCH_KW_REPEAT_HOUR = 2;       // 同一 IP 同一个词每小时最多记 2 次（反复刷新不重复计数）
const SEARCH_KW_MAXLEN = 30;

function normSearchQ(q) {
  return String(q || '').replace(/\s+/g, ' ').trim().slice(0, SEARCH_KW_MAXLEN);
}

let searchLog = (() => {
  const raw = readJSON('search-log.json', {});
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const from = dateKey(new Date(Date.now() - SEARCH_LOG_RETENTION_DAYS * 86400000));
  const out = {};
  for (const [k, rec] of Object.entries(raw)) {
    if (!rec || typeof rec !== 'object') continue;
    const days = {};
    for (const [d, n] of Object.entries(rec.days || {})) if (d >= from) days[d] = Number(n) || 0;
    // 按人去重的花名册（人数口径用）：personKey -> 最后一次搜索的日期，过期条目一并清掉；
    // 空的不挂字段，让下游能靠「有没有 us」区分老数据退回按次数
    const us = {};
    for (const [p, d] of Object.entries(rec.us || {})) if (d >= from) us[p] = d;
    const n = Number(rec.n) || 0;
    if (!n) continue;
    out[k] = { w: String(rec.w || k).slice(0, SEARCH_KW_MAXLEN), n, zero: Number(rec.zero) || 0, last: rec.last || '', days };
    if (Object.keys(us).length) out[k].us = us;
  }
  return out;
})();

let searchLogTimer = null;
function scheduleSearchLogSave() {
  if (searchLogTimer) return;
  searchLogTimer = setTimeout(() => {
    searchLogTimer = null;
    try {
      // 花名册只服务「近 7 天 / 近 30 天人数」两个窗口，35 天没露面的人不再留，控文件体积
      const cutoff = dateKey(new Date(Date.now() - 35 * 86400000));
      Object.values(searchLog).forEach(r => {
        if (!r.us) return;
        for (const p of Object.keys(r.us)) if (r.us[p] < cutoff) delete r.us[p];
        if (!Object.keys(r.us).length) delete r.us;
      });
      writeJSONAsync('search-log.json', searchLog);
    } catch (e) { /* 统计失败不影响主流程 */ }
  }, 3000);
}

// delta 允许传 -1：用来撤掉「边打边搜」留下的半截词
// pk = 认人的键（u:账号 / v:dm_vid），只用于人数花名册 rec.us：同一人反复搜同一个词，次数照加，人数只记 1
function bumpSearch(key, word, hits, delta, pk) {
  const rec = searchLog[key] || (searchLog[key] = { w: word, n: 0, zero: 0, last: '', days: {} });
  if (!rec.days) rec.days = {};
  if (word) rec.w = word;
  rec.n = Math.max(0, (rec.n || 0) + delta);
  const dk = dateKey();
  rec.days[dk] = Math.max(0, (rec.days[dk] || 0) + delta);
  if (!rec.days[dk]) delete rec.days[dk];
  if (!hits) rec.zero = Math.max(0, (rec.zero || 0) + delta);   // 命中 0 条单独计数
  if (delta > 0) {
    rec.last = new Date().toISOString();
    if (pk) { if (!rec.us) rec.us = {}; rec.us[pk] = dk; }
  }
  if (rec.n <= 0) { delete searchLog[key]; return; }
  const ks = Object.keys(rec.days).sort();
  while (ks.length > SEARCH_LOG_RETENTION_DAYS) delete rec.days[ks.shift()];
}

function trimSearchLog() {
  const keys = Object.keys(searchLog);
  if (keys.length <= SEARCH_KW_MAX) return;
  // 先淘汰「搜得少且很久没出现」的长尾，热门词不动
  keys.sort((a, b) => (searchLog[a].n || 0) - (searchLog[b].n || 0)
    || String(searchLog[a].last || '').localeCompare(String(searchLog[b].last || '')));
  keys.slice(0, keys.length - SEARCH_KW_MAX).forEach(k => { delete searchLog[k]; });
}

// 内存里记「这个 IP 上一次搜的词」，只用于合并输入过程中的前缀，不落盘
const searchPrevByIp = new Map();

function logSearch(req, q, hits) {
  const word = normSearchQ(q);
  if (!word) return;
  const ua = String(req.headers['user-agent'] || '');
  if (!/Mozilla|Chrome|Safari|Firefox|Edg|MicroMessenger/i.test(ua)) return;   // 脚本 / 爬虫不算「人」
  const ip = ipKeyOf(req);
  if (!rateLimit('sk:' + ip, SEARCH_KW_PER_IP_HOUR, 3600000)) return;
  const key = word.toLowerCase();
  if (!rateLimit('skw:' + ip + ':' + key, SEARCH_KW_REPEAT_HOUR, 3600000)) return;

  // 边打边搜：先搜「小」再搜「小程序」，前一次只是中间态——扣掉它，否则热词榜全是半截词
  const prev = searchPrevByIp.get(ip);
  if (prev && Date.now() - prev.t < 150000 && prev.key !== key
      && key.startsWith(prev.key) && searchLog[prev.key]) {
    bumpSearch(prev.key, prev.word, prev.hits, -1);
  }
  // 认人口径与 PV/UV / 广告计费一致：登录按账号，未登录按前端带上的 dm_vid；认不出就退回 IP（同网络算同一人）
  const pk = expoPersonKey(req, { vid: req.query && req.query.vid }) || ('ip:' + ip);
  bumpSearch(key, word, hits, 1, pk);
  trimSearchLog();
  if (searchPrevByIp.size > 5000) searchPrevByIp.clear();
  searchPrevByIp.set(ip, { key, word, hits, t: Date.now() });
  // 行为流水：谁搜的。未登录网页靠前端列表请求带上的 vid 认人，
  // 登录用户直接按账号——和 UV / 广告计费同一套人键。认不出人就不记。
  behaviorLog(expoPersonKey(req, { vid: req.query && req.query.vid }), 'search', { q: word, n: hits });
  scheduleSearchLogSave();
}

// 后台统计：Top N + 今日 / 近 30 天 / 累计总量 + 「0 结果」次数（缺内容的信号）
// 2026-11-21 站长拍板把「近 7 天」口径放宽到近 30 天：7 天窗口太短，看不出趋势。
// 排行仍按累计 n 排（= 所有数据），副标题另给累计数，近 30 天和全部两个口径都能看到。
function searchStatsForAdmin(limit = 30) {
  const today = dateKey();
  const monthAgo = dateKey(new Date(Date.now() - 29 * 86400000));
  let todayN = 0, monthN = 0;
  const rows = Object.entries(searchLog).map(([k, r]) => {
    let n30 = 0;
    Object.entries(r.days || {}).forEach(([d, n]) => { if (d >= monthAgo) n30 += n; });
    todayN += (r.days && r.days[today]) || 0;
    monthN += n30;
    // u = 按人去重的人数（花名册留 35 天，所以是「近 35 天搜过这个词的人数」）；
    // 花名册 11-14 起才记录，更早的词不带 u，前端显示「—」而不是误导性的 0
    const base = { q: r.w || k, n: r.n, zero: r.zero || 0, last: r.last || '', n30 };
    if (r.us) base.u = Object.keys(r.us).length;
    return base;
  });
  rows.sort((a, b) => b.n - a.n || String(b.last).localeCompare(String(a.last)));
  // 给后台标一下哪些词已被拉黑（统计数字不受影响，只影响搜索词 tab 上的按钮状态）
  const blockedSet = searchBlockSet();
  rows.forEach(r => { r.blocked = blockedSet.has(String(r.q || '').toLowerCase()); });
  // 后台展示把「已屏蔽」整块摘出来：正常排行只留还会上热榜的词，
  // 否则拉黑几个大词之后，前 30 名会被这些前台根本看不见的词白占位置。
  // blockedTop 单独回给后台，顺带让屏蔽名单能显示每个词的真实次数（值不值得放出来）。
  const liveRows = rows.filter(r => !r.blocked);
  const blockedRows = rows.filter(r => r.blocked);
  return {
    total: rows.reduce((s, r) => s + r.n, 0),
    todayN, monthN, words: rows.length,
    top: liveRows.slice(0, limit),
    blockedTop: blockedRows.slice(0, limit)
  };
}

// ---------- 找找（/api/find）的提问记录 ----------
// 跟 search-log 故意分两份：找找吃的是整句描述（「能把录音转成文字的工贝」），
// 混进搜索词排行会把 600 个短词的位置挤掉，前台「大家最近在搜」也会被整句冲垮；
// 而且「屏蔽」按钮对整句没意义（它不进热榜）。单独一份，后台「搜索词」tab 单开一块。
// 只记话不记人：不存 IP、不存账号，跟搜索词统计同一口径。
// 2026-11-22 站长定：提问按全历史累计，不按 7 天窗口；日期桶也不再按 180 天丢。
const FIND_LOG_MAX = 500;                 // 最多留 500 个不同提问，超出按「问得少 + 很久没出现」淘汰
const FIND_DEDUPE_HOUR = 5;               // 同一 IP 同一句话每小时最多记 5 次（重试算同一需求）

let findLog = (() => {
  const raw = readJSON('find-log.json', {});
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  for (const [k, rec] of Object.entries(raw)) {
    if (!rec || typeof rec !== 'object') continue;
    const n = Number(rec.n) || 0;
    if (!n) continue;
    const days = {};
    for (const [d, v] of Object.entries(rec.days || {})) days[d] = Number(v) || 0;
    out[k] = {
      w: String(rec.w || k).slice(0, 100), n,
      zero: Number(rec.zero) || 0,
      blunt: Number(rec.blunt) || 0,      // 沾边（只简介里提到，没正面对上）
      last: rec.last || '', days
    };
  }
  return out;
})();

let findLogTimer = null;
function scheduleFindLogSave() {
  if (findLogTimer) return;
  findLogTimer = setTimeout(() => {
    findLogTimer = null;
    try { writeJSONAsync('find-log.json', findLog); } catch (e) { /* 统计失败不影响找找本身 */ }
  }, 3000);
}

function trimFindLog() {
  const keys = Object.keys(findLog);
  if (keys.length <= FIND_LOG_MAX) return;
  keys.sort((a, b) => (findLog[a].n || 0) - (findLog[b].n || 0)
    || String(findLog[a].last || '').localeCompare(String(findLog[b].last || '')));
  keys.slice(0, keys.length - FIND_LOG_MAX).forEach(k => { delete findLog[k]; });
}

// hits = 命中件数；solid = 有没有「正面对上」。0 结果是站里缺内容的信号，单独计数。
function logFind(req, q, hits, solid) {
  const word = String(q || '').replace(/\s+/g, ' ').trim().slice(0, 100);
  if (word.length < 2) return;
  const ua = String(req.headers['user-agent'] || '');
  if (!/Mozilla|Chrome|Safari|Firefox|Edg|MicroMessenger/i.test(ua)) return;   // 脚本 / 爬虫不算「人」
  const ip = ipKeyOf(req);
  const key = word.toLowerCase();
  if (!rateLimit('fk:' + ip + ':' + key, FIND_DEDUPE_HOUR, 3600000)) return;

  const rec = findLog[key] || (findLog[key] = { w: word, n: 0, zero: 0, blunt: 0, last: '', days: {} });
  if (!rec.days) rec.days = {};
  rec.w = word;                       // 用最近一次的说法（大小写 / 空格会被规整）
  rec.n = (rec.n || 0) + 1;
  const dk = dateKey();
  rec.days[dk] = (rec.days[dk] || 0) + 1;
  if (!hits) rec.zero = (rec.zero || 0) + 1;
  else if (!solid) rec.blunt = (rec.blunt || 0) + 1;
  rec.last = new Date().toISOString();
  trimFindLog();
  scheduleFindLogSave();
  // 找找整句也进「搜索词带来浏览」的归因链（2026-12-16 站长要）：
  // 上面那份 find-log 只记话不记人、给后台「找找在问什么」看；作者看板那条要按人把
  // 「问了一句 + 30 分钟内从结果点开作品」串起来，用的却是行为流水。这里补记一条
  // a='search'、f='find' 的流水，q 是整句话，n 是命中件数——与字面搜索同一套配对逻辑
  // （authorSearchWordStats），只是 f 标了来源，前端能挂「找找」小标区分。
  // 人键必须认得出才记（登录/设备/vid），和字面搜索同口径；认不出就跳过，不硬塞 IP。
  const fpk = expoPersonKey(req, req.body);
  if (fpk) behaviorLog(fpk, 'search', { q: word, n: hits || 0, f: 'find' });
}

// 后台「找找在问什么」：Top 提问 + 问了没找到的（缺口清单）+ 今日 / 累计总量
// 2026-11-22 站长定：统计窗口用全历史，不再只看近 7 天。
function findStatsForAdmin(limit = 30) {
  const today = dateKey();
  let todayN = 0, zeroAll = 0;
  const rows = Object.entries(findLog).map(([k, r]) => {
    Object.entries(r.days || {}).forEach(([d, n]) => { if (d === today) todayN += n; });
    // 0 结果按总次数给（days 里分不出「这天问的是不是有结果」），只用来排序看趋势
    zeroAll += r.zero || 0;
    return {
      q: r.w || k, n: r.n, zero: r.zero || 0, blunt: r.blunt || 0,
      last: r.last || ''
    };
  });
  const byN = (a, b) => (b.n || 0) - (a.n || 0) || String(b.last).localeCompare(String(a.last));
  const gaps = rows.filter(r => r.zero > 0).sort((a, b) => b.zero - a.zero || byN(a, b));
  return {
    total: rows.reduce((s, r) => s + r.n, 0),
    todayN, words: rows.length, zeroAll,
    top: rows.slice().sort(byN).slice(0, limit),
    gaps: gaps.slice(0, limit)
  };
}

// ---------- 大家最近在搜（前台热搜榜） ----------
// 两路数据物理隔离：真实搜索写 search-log.json（后台统计只看这一份，永远干净），
// 冷启动种子放 search-seed.json（站里真实搜索只有个位数时撑住榜单，真实词累积够了自然顶上去）。
// 关掉种子（enabled:false）榜单就退回纯真实数据，不需要改代码。
let hotSearchCache = { at: 0, items: null };

// 冷启动种子配置（11-26 站长改成 6 种子 + 6 新词，真火词不再插队）
// 前台 12 条 = pick 条种子（随机人数 peopleMin..peopleMax）
// + newPick 条真实搜索词（贴「新」，人数照实；优先近 newMin7 天被搜 ≥newMin7 次的，
//   不足时从近 30 天真实搜过的词里补——小站近 7 天词不够，别把「新」角标整排去掉）。
// 这里只读配置，不生成数字——数字在 hotSearches 里每次组榜时现抽，换一换就是换一批词。
// 配置缺字段 / 写错类型一律走默认值，文件坏了当没开种子（返回 null），不要让首页跟着挂。
// 11-22 站长要能在后台搜索词页管热词：words 里每项支持 { w, pin }，pin 的词必进种子区；
// 老配置是纯字符串数组也兼容，统一在这里洗成 { w, pin }，别把大小写变体留两份。
function hotSeedWords(raw) {
  const arr = Array.isArray(raw && raw.words) ? raw.words : [];
  const seen = new Set();
  const out = [];
  for (const x of arr) {
    const w = normSearchQ(String((x && typeof x === 'object' && x.w) || x || ''));
    if (!w || w.length > SEARCH_KW_MAXLEN) continue;
    const key = w.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ w, pin: !!(x && typeof x === 'object' && x.pin === true) });
  }
  return out.slice(0, 120);
}
function hotSeedInt(raw, key, d, lo, hi) {
  const n = Math.round(Number(raw && raw[key]));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
}
function readSearchSeed() {
  try {
    const raw = readJSON('search-seed.json', null);
    if (!raw || raw.enabled === false || !Array.isArray(raw.words)) return null;
    const list = hotSeedWords(raw);
    if (!list.length) return null;
    const words = list.map(x => x.w);
    const pins = list.filter(x => x.pin).map(x => x.w);
    // 种子人数区间：只是展示用的热度，默认压到 1..3（真实词人数超过 3 就照实展示，不掺假）
    const peopleMin = hotSeedInt(raw, 'peopleMin', 1, 1, 999);
    const peopleMax = hotSeedInt(raw, 'peopleMax', 3, 1, 999);
    return {
      words,
      pins,
      pick: hotSeedInt(raw, 'pick', 6, 0, 12),
      peopleMin: Math.min(peopleMin, peopleMax),
      peopleMax: Math.max(peopleMin, peopleMax),
      newPick: hotSeedInt(raw, 'newPick', 6, 0, 12),
      newMin7: hotSeedInt(raw, 'newMin7', 1, 1, 999),
    };
  } catch (e) { return null; }
}

// Fisher-Yates：种子词 / 新词每次组榜都重新洗一次，「随机出 9 个」靠它
function shuffleArray(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// 搜索词屏蔽名单：后台手动拉黑的词不进「大家最近在搜」热搜榜。
// 只影响前台展示——后台「搜索词」tab 的统计口径不变，照样能看到全部真实词（含被屏蔽的），
// 方便先看数据再决定放不放出来。data/search-block.json 是字符串数组，按 mtime 热加载，
// 后台改完即时生效不用重启；文件不存在或解析失败一律视为空名单（安全兜底）。
let searchBlockCache = { mtime: -1, set: null };
function searchBlockSet() {
  try {
    const f = path.join(DATA_DIR, 'search-block.json');
    const st = fs.statSync(f);
    if (!searchBlockCache.set || searchBlockCache.mtime !== st.mtimeMs) {
      const raw = JSON.parse(fs.readFileSync(f, 'utf-8'));
      const arr = Array.isArray(raw) ? raw : [];
      // 屏蔽按「小写后的词」比：和热搜榜合词用的小写 key 同一套口径，大小写变体一起拦
      searchBlockCache = { mtime: st.mtimeMs, set: new Set(arr.map(x => normSearchQ(x).toLowerCase()).filter(Boolean)) };
    }
    return searchBlockCache.set;
  } catch { return new Set(); }
}

function hotSearches(limit = 12) {
  const now = Date.now();
  if (!hotSearchCache.items || now - hotSearchCache.at > 60000) {
    const weekAgo = dateKey(new Date(now - 6 * 86400000));
    const monthAgo = dateKey(new Date(now - 29 * 86400000));
    // 分类词不进榜：搜「效率工具」「生活助手」这类栏目名只是想逛分类，不是真实需求，
    // 混进榜单会把真正的需求词挤下去（分类入口首页本来就有）
    const catSet = new Set(categories.map(c => String(c).trim().toLowerCase()).filter(Boolean));
    const map = new Map();
    // c7 = 近 7 天搜索次数（不去重），只给「挑新冒头的词」用，不上前台展示
    const put = (w, n, n7, n30, zero, last, real, c7) => {
      const key = String(w).toLowerCase();
      const cur = map.get(key);
      if (cur) {
        cur.n += n; cur.n7 += n7; cur.n30 += n30; cur.zero += zero; cur.c7 += (c7 || 0);
        if (real) cur.real = true;
        if (last > cur.last) cur.last = last;
      } else {
        map.set(key, { w: String(w), n, n7, n30, zero, c7: c7 || 0, last: last || '', real: !!real });
      }
    };

    // 前台榜单按「人数」口径：同一人（账号 / dm_vid / 兜底 IP）反复搜同一个词只算 1 个，
    // 防止对着自己的作品刷搜索把词顶上榜。
    // 11-09 之前的老记录还没有按人花名册（rec.us），认不出是谁——这种只能确认「至少 1 个人搜过」，
    // 一律按 1 人计。宁可显示 1 人，也不能拿搜索次数冒充人数（Magpie 搜了 8 次 ≠ 8 个人）。
    // 另记一份「近 7 天搜索次数」c7（不去重）：挑「新冒头」的词要看次数——老记录认不出人，
    // 按人数挑永远是 1，等于挑不出来。
    const blocked = searchBlockSet();   // 后台拉黑的词：真实词 / 种子词都不放出来
    Object.entries(searchLog).forEach(([k, r]) => {
      const us = r.us && Object.keys(r.us).length ? r.us : null;   // 空花名册当老数据处理
      let u7 = 0, u30 = 0, uTotal = 0;
      if (us) {
        for (const d of Object.values(us)) {
          if (d >= weekAgo) u7++;
          if (d >= monthAgo) u30++;
        }
        uTotal = Object.keys(us).length;
      } else {
        let in7 = false, in30 = false;
        for (const d of Object.keys(r.days || {})) {
          if (d >= weekAgo) in7 = true;
          if (d >= monthAgo) in30 = true;
        }
        u7 = in7 ? 1 : 0;
        u30 = in30 ? 1 : 0;
        uTotal = (u7 || u30) ? 1 : 0;
      }
      if (!uTotal) return;   // 30 天内没出现过的老词不进榜（等着被 trimSearchLog 清掉）
      let c7 = 0;
      Object.entries(r.days || {}).forEach(([d, n]) => { if (d >= weekAgo) c7 += n; });
      put(r.w || k, uTotal, u7, u30, r.zero || 0, r.last ? String(r.last) : '', true, c7);
    });

    // 站内搜索量还小，按次数判「涨势 / 新冒头」的 48h NEW、↑ 标已去掉；
    // 角标只剩两种：种子/真火词贴「热」，近期真被搜过的补位词贴「新」，0 结果贴「缺」
    const reals = [];
    for (const v of map.values()) {
      const w = String(v.w || '').trim().slice(0, 14);
      // 单字和整句都不进榜：榜单要一眼扫完的词
      if (!w || w.length < 2 || !/[\u4e00-\u9fa5a-zA-Z]/.test(w)) continue;
      if (catSet.has(w.toLowerCase())) continue;   // 分类词（效率工具/生活助手…）不进榜
      if (blocked.has(w.toLowerCase())) continue;  // 屏蔽名单：不进前台热搜榜（SEO 尾部同源同拦）
      reals.push({ w, n: v.n, n7: v.n7, n30: v.n30, zero: v.zero, c7: v.c7 || 0, last: v.last || '', real: true });
    }
    // 边打边搜的残留兜底：同一个人打字会留下「做程序的小」这类半截词。实时扣减只在 150 秒内
    // 同一 IP 生效（进程重启就丢），历史残留还会留在 search-log 里；人数都是 1 人并列时，
    // 这些半截词会一起挤上榜。组榜时再折一次：短词是另一个更长词的前缀、且人数没比长词多
    // （说明它没带来独立的人），就不让它占位——「记账 / 记账本」这种人数有差的不受影响。
    const dropPrefix = new Set();
    for (const x of reals) {
      const xw = x.w.toLowerCase();
      for (const y of reals) {
        if (y === x) continue;
        const yw = y.w.toLowerCase();
        if (yw.length > xw.length && yw.startsWith(xw) && x.n30 <= y.n30) { dropPrefix.add(xw); break; }
      }
    }
    const items = reals.filter(x => !dropPrefix.has(x.w.toLowerCase()));

    // 组榜（11-26 站长定 6+6；2026-12-14 站长要首页两行铺满改 11+11）：固定 22 条 = 11 条种子
    // （人数 1..3 随机）+ 11 条真实搜索词贴「新」。原来 12 条排下来第二行只剩 1 枚，看着像坏了吧唧的。
    // 种子那段的数字是展示热度、不是搜索人数，所以只存在内存里，不写 search-log、不进后台统计。
    // 真火词（人数 >3 的真实词）不再给前排特权：一来小站冒出来的「真火词」几乎全是搜免费资源
    // 的 0 结果词（免费小火箭 / 免费小说…），7 条缺词把种子挤光，整榜看着像坏的；
    // 二来榜单词被点一次就是一条真实搜索，种子词自己会滚成真火词，给它特权等于循环自我放大。
    // 真实需求没有丢：后台「搜索词」tab 照样能看到全部真实词和人数。
    // 2026-12-14 站长：热词两行铺满，12 → 22（11 热 + 11 新，桌面一行约 11 枚）；
    // 词池够（线上近 30 天可用真实词 445 个），不怕凑不满。
    const TOTAL = 22;
    const cfg = readSearchSeed();
    let board;
    if (cfg) {
      board = [];
      const used = new Set();
      const take = x => { board.push(x); used.add(String(x.w).toLowerCase()); };

      // ① 种子补位：后台标了「置顶」的词先占座（11-22 站长要能管热词），剩下的名额
      //    按 search-seed.json 的 words 配置顺序取前几个（2026-12-26 站长：不要随机了，
      //    直接按顺序来——要换词或换位置改这个文件的顺序即可，别再洗牌）；
      //    每条配一个 peopleMin..peopleMax 的展示人数。词要是已经在榜上、是分类词、
      //    被后台拉黑，一律跳过。
      const seedQuota = Math.max(0, Math.min(cfg.pick, TOTAL - cfg.newPick));
      const okSeed = w => w.length >= 2 && !used.has(w.toLowerCase())
        && !catSet.has(w.toLowerCase()) && !blocked.has(w.toLowerCase());
      const makeSeed = w => {
        const n = cfg.peopleMin + Math.floor(Math.random() * (cfg.peopleMax - cfg.peopleMin + 1));
        return { w, n, n7: n, n30: n, zero: 0, seed: true };
      };
      // 置顶词按配置顺序来，不随机；超过种子名额就只取前几个，别挤掉「新」那几条
      const pinPool = cfg.pins.filter(okSeed).slice(0, seedQuota);
      pinPool.forEach(w => take(makeSeed(w)));
      const seedPool = cfg.words.filter(okSeed);
      seedPool.slice(0, Math.max(0, seedQuota - pinPool.length)).map(makeSeed).forEach(take);

      // ② 新：真实搜索词贴「新」，人数照实（老记录认不出人就是 1 人——新词人少反而合理）。
      //    先取近 7 天被搜 ≥ newMin7 次的；小站这一档常常只有三四个词，剩下的名额
      //    从近 30 天真实搜过的词里补——都是真有人搜过的，不造词，也别让「新」整排消失
      //    （11-26 站长定：6 热 + 6 新，新标签不许去掉）。
      //    0 结果词不进新词池：路由层 /api/search/hot 会丢 zero 词，混进来榜单就凑不满 12 条
      // 用 items（已经过前缀词清理）而不是 reals：别把「做程序的小」这种半截词贴上角标。
      // 中文词优先：小站真实词池里夹着 duansh / tubox 这类拼音残片，摆上首屏很扎眼。
      const realPool = items.filter(x => !x.zero && !used.has(x.w.toLowerCase()));
      const zhPool = realPool.filter(x => /[\u4e00-\u9fa5]/.test(x.w));
      const otherPool = realPool.filter(x => !/[\u4e00-\u9fa5]/.test(x.w));
      // 2026-12-26 站长：新词也不随机了，按搜索顺序来——最近被搜的排前（last 倒序），
      // 同一时刻再按近 7 天搜索次数、近 30 天人数，最后按词序兜底，刷新顺序稳定。
      const bySearchOrder = (a, b) => String(b.last || '').localeCompare(String(a.last || ''))
        || (b.c7 || 0) - (a.c7 || 0) || (b.n30 || 0) - (a.n30 || 0) || a.w.localeCompare(b.w);
      const ranked = pool => pool.filter(x => x.c7 >= cfg.newMin7).sort(bySearchOrder)
        .concat(pool.filter(x => x.c7 < cfg.newMin7 && x.n30 > 0).sort(bySearchOrder));
      ranked(zhPool).concat(ranked(otherPool)).slice(0, cfg.newPick)
        .forEach(x => take(Object.assign({}, x, { win7: true })));

      // ③ 兜底：名额没填满（种子词不够 / 符合条件的新词不够）就用剩下的真实词按人数补，
      //    首页不会只剩半排。补位顺序：先「有结果的」（0 结果词路由层会丢，补了白补），
      //    再「小词」（人数没超种子区间的），不然缺词大人数又会从兜底滚回榜上
      if (board.length < TOTAL) {
        reals.filter(x => !used.has(x.w.toLowerCase()))
          .sort((a, b) => (a.zero > 0) - (b.zero > 0)
            || ((b.n30 <= cfg.peopleMax) - (a.n30 <= cfg.peopleMax))
            || b.n30 - a.n30 || a.w.localeCompare(b.w))
          .forEach(x => { if (board.length < TOTAL) take(Object.assign({}, x)); });
      }
      board = board.slice(0, TOTAL);
    } else {
      // 种子没开（enabled:false）或配置坏了：退回纯真实榜，8 条按近 30 天人数 + 4 条按近 7 天人数
      const by30 = items.filter(x => x.n30 > 0)
        .sort((a, b) => b.n30 - a.n30 || a.w.localeCompare(b.w))
        .slice(0, 8);
      const picked = new Set(by30.map(x => x.w.toLowerCase()));
      const by7 = items.filter(x => x.n7 > 0 && !picked.has(x.w.toLowerCase()))
        .sort((a, b) => b.n7 - a.n7 || a.w.localeCompare(b.w))
        .slice(0, 4)
        .map(x => Object.assign({}, x, { win7: true }));
      board = by30.concat(by7);
    }
    hotSearchCache = { at: now, items: board };
  }
  return {
    total: hotSearchCache.items.length,
    items: hotSearchCache.items.slice(0, Math.max(limit, 12)),
    updatedAt: new Date(hotSearchCache.at).toISOString(),
  };
}

// ---------- 扫码短链：把「扫码」变成可数的真实动作 ----------
// 小程序码的载荷是加密的（解不出网址），扫码动作又发生在微信里，网页侧拿不到；
// 所以给「有链接的作品」自动生成一张自家短链码：扫码先落到 /go/<code>，服务端记一次真实扫码，
// 再 302 到真正的目标地址。码上编的是我们的网址，不依赖第三方统计，也不会和浏览量混算。
function shortCodeOf(workId, t) {
  return crypto.createHash('sha1').update(workId + '|' + (t || 'auto')).digest('hex').slice(0, 10);
}
// 扫码目标：产品主页优先，然后每个填了链接的形态各一个（顺序和详情页按钮一致）
function qrTargetsOf(w) {
  const out = [];
  const site = String(w.site || '').trim();
  if (site) out.push({ t: 'site', url: site });
  const types = typesOf(w);
  const miniOnly = types.length > 0 && types.every(t => t === '小程序');
  let any = false;
  types.forEach(t => {
    const u = String((w.links && w.links[t]) || '').trim();
    if (u) { out.push({ t, url: u }); any = true; }
  });
  // 纯小程序作品的 link 是「了解详情」网页、不是使用入口，给它生成码会误导，跳过
  if (!any && w.link && !miniOnly) out.push({ t: types[0] || '其他', url: String(w.link).trim() });
  return out;
}
// 详情页要展示的码：作者自己上传的码优先（小程序只能用它）；否则用自动短链码，扫码可数。
// targets：每个入口形态各一张码（产品主页/iOS/Android…），详情页可以切换——
// 只给第一个入口出码的话，其余形态的扫码永远数不到，等于白做
function workQrOf(w) {
  if (w.qrcode) return { src: w.qrcode, real: false, mini: true, targets: [] };
  const targets = qrTargetsOf(w).map(e => {
    const code = shortCodeOf(w.id, e.t);
    return { t: e.t, code, src: '/qr/' + code + '.png' };
  });
  if (!targets.length) return { src: '', real: false, mini: false, targets: [] };
  const first = targets[0];
  return { src: first.src, real: true, mini: false, code: first.code, targets };
}
// 分享卡片默认落在「本站详情页」：仍然走 /go 短链（扫码人数和分享者灯火都靠这一跳），
// 只是 302 的目标换成 /w/<id>，不把扫码的人直接送去作者的外部站点。
// 单独用 'detail' 这个 t，别和详情页自己的入口码（产品主页/iOS/Android）混用，否则同一个 code 两个落地目标。
function detailCodeOf(w) {
  return shortCodeOf(w.id, 'detail');
}

// code → { workId, t, url }。带 60s 缓存，作者改完链接最多一分钟内生效，不必每次遍历作品
let shortIndex = null, shortIndexAt = 0;
function shortIndexMap(force) {
  const now = Date.now();
  if (!force && shortIndex && now - shortIndexAt < 60000) return shortIndex;
  const m = new Map();
  for (const w of works) {
    if (w.deleted) continue;
    for (const e of qrTargetsOf(w)) m.set(shortCodeOf(w.id, e.t), { workId: w.id, t: e.t, url: e.url });
    // 分享卡片的「详情页」码：没有外链的作品也要能记扫码，所以不挂在 qrTargetsOf 上单独索引
    m.set(detailCodeOf(w), { workId: w.id, t: 'detail', url: '' });
  }
  shortIndex = m;
  shortIndexAt = now;
  return m;
}
function siteOrigin(req) {
  const env = String(process.env.SITE_ORIGIN || '').trim().replace(/\/+$/, '');
  if (env) return env;
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
  const host = req.headers['x-forwarded-host'] || req.get('host');
  return `${proto}://${host}`;
}
function qrMissPage(msg) {
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>链接已失效 · 造梦橱窗</title>
<body style="font-family:-apple-system,'PingFang SC',sans-serif;text-align:center;padding:64px 24px;color:#111">
<div style="font-size:44px">🪟</div>
<h2 style="margin:16px 0 8px;font-size:18px">${msg}</h2>
<p style="color:#888;font-size:14px;line-height:1.7">可能是作者换了链接，或作品已下架。<br>回站内看看别的作品吧。</p>
<p style="margin-top:24px"><a href="/" style="color:#6b5cff;font-size:14px">打开造梦橱窗 →</a></p>
</body>`;
}

// 扫码落地与短链码图片这两条路由需要 app 实例，注册在下面「访问统计」那一段（/api/track 旁边）

// ---------- 收藏时间日志（「本周收藏最多」用） ----------
// user.favs 里只有作品 id、没有时间，无法反推「本周新增」，
// 所以收藏动作单独记一条：{ workId, userId, t }，只保留最近 180 天。
const FAV_LOG_RETENTION_DAYS = 180;
let favLog = (() => {
  const raw = readJSON('fav-log.json', []);
  if (!Array.isArray(raw)) return [];
  const from = Date.now() - FAV_LOG_RETENTION_DAYS * 86400000;
  return raw.filter(e => e && typeof e.workId === 'string' && typeof e.t === 'number' && e.t >= from);
})();
let favLogTimer = null;
function scheduleFavLogSave() {
  if (favLogTimer) return;
  favLogTimer = setTimeout(() => {
    favLogTimer = null;
    try { writeJSON('fav-log.json', favLog); } catch (e) { /* 统计失败不影响主流程 */ }
  }, 1500);
}
// on=true 记一次收藏，on=false 撤掉这个人对这件作品的收藏记录
function logFav(workId, userId, on) {
  favLog = favLog.filter(e => !(e.workId === workId && e.userId === userId));
  if (on) favLog.push({ workId, userId, t: Date.now() });
  scheduleFavLogSave();
}

// ---------- 分享归因与积分奖励 ----------
// 分享链接形如 /w/<id>?ref=<账号名>。访客打开后按「IP + 分享者 + 作品 + 当天」去重，
// 计一次有效分享访问；被邀请人注册再计一次邀请注册。
// 所有去重都落在 IP 维度：换浏览器、清缓存、开无痕都不会重复加分（这是防刷的关键）。
const SHARE_VISIT_POINTS = 1;        // 一次有效分享访问
const SHARE_REG_POINTS = 100;        // 网页端一个有效邀请注册（冷启动阶段加大激励）
const SHARE_REG_POINTS_MINI = 10;    // 小程序内建号的邀请注册：微信一键建号几乎零成本，激励降到 1/10（2026-11-06 站长定）

// ---- 邀请好友投稿（2026-11-16 站长定）：被邀请人上架第一件作品，邀请人 +1000 ----
// 和上面那笔「邀请注册 +100」是两笔账：注册就到 vs 真把作品摆上橱窗才给。
// 口径：只认已上线可见的作品（草稿 / 待审 / 预告卡不算）；每位被邀请人只发一次；
//      上线之前投的稿不补发（改价不给历史数据凭空加钱，同上传奖励补齐的口径）。
const REF_FIRST_WORK_POINTS = 1000;
const REF_FIRST_WORK_SINCE = '2026-11-16T00:00:00+08:00';

// ---- 访问奖励：不设每日上限 ----
// 「满 50 就停」会打击真正带量的人：一个大 V 一天带 2000 次访问也只能拿 50 盏，
// 而且是静默停的 —— 用户只看到「我分享了怎么没加分」。所以这里改成：每次有效访问 +1，不封顶。
// 那刷分怎么办？靠「同一个人不重复计」，不靠「你最多只能拿多少」：
//   · 登录用户：同一账号 + 同一作品终身只计一次（rec.pairs）
//   · 游客：同 IP + 同分享者 + 同作品 + 当天只计一次（ip.v）
//   · 同一 IP 对同一分享者每天最多 3 次、同一 IP 全站每天最多 30 次（ip.d / ip.t）
// 唯一保留的是熔断线：单日访问计数超过 5000 次就停止计分 —— 那已经不是人能干出来的量，
// 只可能是脚本或统计异常；正常作者（哪怕百万粉）一天也就几百到一两千次。
const SHARE_VISIT_CIRCUIT = 5000;    // 单日访问熔断：超过只记访问、不再计分

const SHARE_DAILY_REGS = 5;          // 每人每天最多计 5 个邀请注册（网页 100 盏/个、小程序 10 盏/个，这是唯一真正「印钞」的口子）
const SHARE_DAILY_REG_POINTS = 500;  // 旧口径（= 5 次 × 100），仅用于历史数据展示，不再参与判定
const SHARE_IP_PER_REF_DAY = 3;      // 同一 IP 对同一分享者：每天最多计 3 次访问
const SHARE_IP_TOTAL_DAY = 30;       // 同一 IP 在全站：每天最多计 30 次访问（原来 10 次会误伤公司/校园 NAT 下的真实粉丝）
const SHARE_IP_MAX_REGS = 2;         // 同一 IP 最多计 2 个邀请注册（防同屋批量注册）
const SHARE_IP_REF_MAX_REGS = 1;     // 同一 IP 对同一分享者最多计 1 个邀请注册
const SHARE_ATTR_DAYS = 7;           // 点击后 7 天内注册才算归因
const SHARE_LOG_MAX = 60;
const SHARE_RETENTION_DAYS = 120;    // IP 明细保留天数（只留去重用的近期记录）

// ---------- 外宣渠道（外宣包 → V2EX / HN 等 8 个平台）的分工 ----------
// 访问：只统计、不计分。外宣包是复制粘贴，作者可以发到自己群里刷，1 分/次会直接变成白拿灯火的口子。
//      取而代之的是「渠道看板」（他能看到哪个平台真的带来了人）+ 一次性里程碑（门槛高，刷不动）。
// 注册：计分，且给渠道加成。注册是要过验证、有同 IP 上限的硬结果，刷不动，正好奖励平台最想要的东西。
const SHARE_PROMO_REG_BONUS = 50;   // 从外宣渠道来的注册，邀请人额外 +50（每个账号只享受一次）
const PROMO_MILESTONE_UV = 100;     // 外宣累计去重来访达到 100 人
const PROMO_MILESTONE_POINTS = 50;  // 一次性里程碑奖励
const SHARE_IP_PROMO_DAY = 10;      // 同一 IP 每天最多计入 10 次外宣来访（独立配额，不挤占站内分享的那 10 次）

// ---------- 扫码灯火（分享卡片上的码走 /go/<code>?ref=<分享者>） ----------
// 扫码是「真的把手机拿出来去用」，意图比点链接强，所以单价比访问（+1）高：
//   · 记「扫码人数」：同 IP + 同作品 + 当天只算 1 个人（换设备/换网络才会再算新的人）
//   · 每个新的扫码人 +5 盏，归分享者（码里带 ref）；自己扫自己的码不计（复用 self 检查）
//   · 同一 IP 每天最多计 10 次扫码分（换作品也刷不动）；扫码还会记 7 天首触，之后注册照常归因
const SHARE_SCAN_POINTS = 5;        // 一个新的扫码人
const SHARE_IP_SCAN_DAY = 10;       // 同一 IP 每天最多计 10 次扫码计分

let shareData = readJSON('share.json', null);
if (!shareData || typeof shareData !== 'object' || Array.isArray(shareData)) shareData = {};
if (!shareData.users || typeof shareData.users !== 'object') shareData.users = {};
if (!shareData.ips || typeof shareData.ips !== 'object') shareData.ips = {};

let shareSaveTimer = null;
function saveShareSoon() {
  if (shareSaveTimer) return;
  shareSaveTimer = setTimeout(() => {
    shareSaveTimer = null;
    try { writeJSON('share.json', shareData); } catch (e) { /* 奖励落盘失败不阻塞主流程 */ }
  }, 2000);
}
// 关键奖励当场落盘：addPoints 走的是 2 秒 debounce，若这一刻进程重启，
// 作品上「已发」的标记已写进 works.json，钱却没写进 share.json，用户就永远收不到。
// 首件即时款属于「说好当场到账」的钱，必须和标记一起同步落盘。
function saveShareNow() {
  if (shareSaveTimer) { clearTimeout(shareSaveTimer); shareSaveTimer = null; }
  try { writeJSON('share.json', shareData); } catch (e) { /* 同上，不阻塞主流程 */ }
  // 发奖的同时作品上会写「已发」标记。works 现在是 300ms 合并写，
  // 若这一刻重启，会出现「钱已到账、标记还没落盘」→ 下次启动重复发奖。
  // 两笔必须同批落盘，所以这里把 works 的缓冲一并刷掉。
  saveWorksNow();
}

// IP 只存哈希：既要按 IP 去重，又不在文件里留明文地址
function ipKeyOf(req) {
  return crypto.createHash('sha256').update('share:' + clientIp(req)).digest('hex').slice(0, 16);
}
// 原始 IP：只在用户档案里留一份给后台排查用（小号 / 刷量）。
// 统计、UV 去重、同 IP 判定照旧走上面的哈希，对外接口一个字都不返回。
function ipRawOf(req) {
  const ip = String(clientIp(req) || '');
  return ip && ip !== 'unknown' ? ip : '';
}

// ---------- IP 归属地（只在后台用户列表展示，离线库，不发任何外网请求） ----------
// ip2region 自带 xdb（npm 包内 11MB），返回「中国|0|江苏省|苏州市|电信」。
// 只认 IPv4：IPv6、内网、缺库一律返回 null，前端就只显示 IP 不显示城市。
let ipSearcher = null;
try {
  const IPS = require('ip2region-ts');
  ipSearcher = IPS.newWithVectorIndex(IPS.defaultDbFile, IPS.loadVectorIndexFromFile(IPS.defaultDbFile));
} catch (e) {
  console.warn('[ip2region] 归属地查询未启用（不影响其它功能）：' + e.message);
}
const IP_PLACE_CACHE = new Map();
const IPV4_ONLY_RE = /^\d{1,3}(\.\d{1,3}){3}$/;
async function ipPlaceOf(ip) {
  if (!ip || !ipSearcher || !IPV4_ONLY_RE.test(ip)) return null;
  if (IP_PLACE_CACHE.has(ip)) return IP_PLACE_CACHE.get(ip);
  let out = null;
  try {
    const r = await ipSearcher.search(ip);
    // 0 = 该级没有数据；内网库返回「0|0|0|内网IP|内网IP」
    const [country, , prov, city, isp] = String((r && r.region) || '').split('|').map(s => s.trim());
    if (city === '内网IP') out = { place: '内网', isp: '' };
    else {
      const c = city && city !== '0' ? city : '';
      const p = prov && prov !== '0' ? prov : '';
      const parts = [];
      if (country && country !== '0' && country !== '中国') parts.push(country);
      if (p && c) parts.push(c.startsWith(p) ? c : p + c);   // 江苏省+苏州市 → 江苏省苏州市；北京+北京市 → 北京市
      else if (p || c) parts.push(p || c);
      if (!parts.length) out = null;
      else out = { place: parts.join(' '), isp: isp && isp !== '0' ? isp : '' };
    }
  } catch (e) {
    out = null;   // 库外的 IP（含部分保留段）查不到就算了，别让后台报错
  }
  if (IP_PLACE_CACHE.size > 5000) IP_PLACE_CACHE.clear();   // 只防内存膨胀，清了重查很快
  IP_PLACE_CACHE.set(ip, out);
  return out;
}

// ---------- 海外投稿放宽（2026-12-17 站长定）----------
// 短信核验只认大陆 11 位手机号，海外用户根本没有能走的路；站长口径：按出口 IP 判「海外」就放开作品投稿，
// 挂梯子的国内出口在海外同样放行（不追查真人是否真在海外）；内容由前端弹窗确认 + 智谱 AI 初审兜底。
// 只看本次请求的出口 IP：不拿注册 IP / 最近 IP 做历史判定，否则海外用户回国或回国用户出海会被莫名拦住。
// 查不到（内网 / IPv6 / 缺库）一律返回 null → 按非海外处理，维持原闸门，宁可漏放不误放。
const IP_GEO_CACHE = new Map();
async function ipGeoOf(ip) {
  if (!ip || !ipSearcher || !IPV4_ONLY_RE.test(ip)) return null;
  if (IP_GEO_CACHE.has(ip)) return IP_GEO_CACHE.get(ip);
  let out = null;
  try {
    const r = await ipSearcher.search(ip);
    // 0 = 该级没有数据；内网库返回「0|0|0|内网IP|内网IP」
    const [country, , prov, city] = String((r && r.region) || '').split('|').map(s => s.trim());
    if (country && country !== '0' && city !== '内网IP') out = { country, prov: prov && prov !== '0' ? prov : '' };
  } catch (e) { out = null; }
  if (IP_GEO_CACHE.size > 5000) IP_GEO_CACHE.clear();
  IP_GEO_CACHE.set(ip, out);
  return out;
}

// ---------- 定点投放（2026-12-22 站长）----------
// 按曝光投放可选「投给哪个地区的访客」：中国大陆汇总 / 6 个热门城市 / 6 个热门省份 / 海外（海外及港澳台汇总 + 5 个国家），默认不选 = 全部访客。
// 规则：定点每次曝光多收 1 盏灯火（GEO_TARGET_EXTRA）；只支持按曝光的位（fixedPack 固定位、点击包都不吃定点）；
// 访客归属沿用站内同一套离线 ip2region（ipPlaceOf 同源），只在请求内存里判一次、不落 IP、不发外网请求。
// 近 30 天「访问次数」来自 Umami 会话表（可识别到城市/省份的部分，非全量），
// 口径是访问次数（Umami 一个 distinct_id 即一次会话，同一访客多次访问重复计），不是去重人数；
// 字段名 visitors / totalVisitors 是历史叫法，值都是次数，前端展示统一写「次访问」。
// 2026-12-23 站长：改成实时自动更新，不再手改写死——
//   服务器 cron 每 10 分钟跑 tools/geo-audience-refresh.cjs，直接查本机 Umami 会话表算近 30 天 Top6，
//   原子写入 data/geo-audience.json；这里按文件 mtime 惰性重载（全局 60 秒最多 stat 一次，mtime 没变就不读盘，
//   请求路径零查库，不影响性能），Cities/省份名单、次数、「数据截至」时间都跟着变；
//   JSON 缺失 / 解析失败 / 校验不过时退回下面 12-22 的内置快照（GEO_AUDIENCE_FALLBACK）兜底，面板不会开天窗。
// 中国大陆汇总 = country=CN 的全部次数（不含港澳台，与「海外及港澳台」互补，只投大陆就选它）；
// 城市/省份取「近 30 天 distinct_id」Top6（省份剔除直辖市，直辖市单列在城市）；海外汇总含港澳台，
// 具体国家取前 5，港澳台不算国家不单列；country 必须与 ip2region 返回的国家名一致。
const GEO_TARGET_EXTRA = 1;
const GEO_AUDIENCE_FALLBACK = {
  updatedAt: '2026-12-22',
  days: 30,
  totalVisitors: 6350,
  groups: [
    { type: 'mainland', name: '中国大陆', items: [
      { key: 'mainland', label: '中国大陆', visitors: 5927 }
    ] },
    { type: 'city', name: '热门城市', items: [
      { key: 'city:beijing',   label: '北京', prov: '北京', city: '北京', visitors: 1145 },
      { key: 'city:guangzhou', label: '广州', prov: '广东', city: '广州', visitors: 230 },
      { key: 'city:shanghai',  label: '上海', prov: '上海', city: '上海', visitors: 160 },
      { key: 'city:shenzhen',  label: '深圳', prov: '广东', city: '深圳', visitors: 110 },
      { key: 'city:wuhan',     label: '武汉', prov: '湖北', city: '武汉', visitors: 93 },
      { key: 'city:hangzhou',  label: '杭州', prov: '浙江', city: '杭州', visitors: 62 }
    ] },
    { type: 'province', name: '热门省份', items: [
      { key: 'province:guangdong', label: '广东', prov: '广东', visitors: 369 },
      { key: 'province:hubei',     label: '湖北', prov: '湖北', visitors: 104 },
      { key: 'province:zhejiang',  label: '浙江', prov: '浙江', visitors: 88 },
      { key: 'province:jiangsu',   label: '江苏', prov: '江苏', visitors: 73 },
      { key: 'province:shandong',  label: '山东', prov: '山东', visitors: 56 },
      { key: 'province:shaanxi',   label: '陕西', prov: '陕西', visitors: 36 }
    ] },
    { type: 'overseas', name: '海外', items: [
      { key: 'overseas',    label: '海外及港澳台', visitors: 423 },
      { key: 'country:us',  label: '美国',   country: '美国',   visitors: 203 },
      { key: 'country:jp',  label: '日本',   country: '日本',   visitors: 53 },
      { key: 'country:sg',  label: '新加坡', country: '新加坡', visitors: 44 },
      { key: 'country:kr',  label: '韩国',   country: '韩国',   visitors: 17 },
      { key: 'country:fr',  label: '法国',   country: '法国',   visitors: 13 }
    ] }
  ]
};
let GEO_AUDIENCE = GEO_AUDIENCE_FALLBACK;
const GEO_TARGETS = {};
const GEO_AUDIENCE_TYPES = new Set(['mainland', 'city', 'province', 'overseas']);
function geoAudienceBuildTargets() {
  for (const k of Object.keys(GEO_TARGETS)) delete GEO_TARGETS[k];
  GEO_AUDIENCE.groups.forEach(g => g.items.forEach(it => { GEO_TARGETS[it.key] = Object.assign({ type: g.type, group: g.name }, it); }));
}
// data/geo-audience.json 是外部脚本（cron）产物，按不可信输入校验：结构 / 必填字段 / 条数上限，坏数据整份丢弃退回兜底
function geoAudienceClean(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.groups)) return null;
  const groups = [];
  let items = 0;
  for (const g of raw.groups) {
    if (!g || !GEO_AUDIENCE_TYPES.has(g.type)) continue;
    const list = [];
    for (const it of (Array.isArray(g.items) ? g.items : [])) {
      if (list.length >= 12) break;
      if (!it || typeof it.key !== 'string' || !it.key || typeof it.label !== 'string' || !it.label) continue;
      const v = Number(it.visitors);
      if (!isFinite(v) || v < 0) continue;
      const row = { key: it.key.slice(0, 64), label: it.label.slice(0, 30), visitors: Math.round(v) };
      if (g.type === 'city') {
        if (typeof it.prov !== 'string' || !it.prov || typeof it.city !== 'string' || !it.city) continue;
        row.prov = it.prov.slice(0, 30); row.city = it.city.slice(0, 30);
      } else if (g.type === 'province') {
        if (typeof it.prov !== 'string' || !it.prov) continue;
        row.prov = it.prov.slice(0, 30);
      } else if (g.type === 'overseas' && typeof it.country === 'string' && it.country) {
        row.country = it.country.slice(0, 30);
      }
      list.push(row); items++;
    }
    if (list.length) groups.push({ type: g.type, name: typeof g.name === 'string' && g.name ? g.name.slice(0, 20) : g.type, items: list });
  }
  if (!groups.length || !items) return null;
  const days = Math.round(Number(raw.days));
  const total = Math.round(Number(raw.totalVisitors));
  return {
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt.slice(0, 24) : '',
    days: isFinite(days) && days > 0 ? days : 30,
    totalVisitors: isFinite(total) && total > 0 ? total : 0,
    groups
  };
}
let geoAudienceStatAt = 0;     // 上次 stat 的毫秒时间戳（全局节流）
let geoAudienceMtimeMs = 0;    // 已加载文件的 mtimeMs（没变就不重读）
function geoAudienceSync() {
  const now = Date.now();
  if (now - geoAudienceStatAt < 60000) return;   // 不管多少请求，最多每分钟 stat 一次
  geoAudienceStatAt = now;
  let st;
  try { st = fs.statSync(fileOf('geo-audience.json')); } catch { return; }
  if (!st.mtimeMs || st.mtimeMs === geoAudienceMtimeMs) return;
  const clean = geoAudienceClean(readJSON('geo-audience.json', null));
  if (!clean) return;
  GEO_AUDIENCE = clean;
  geoAudienceMtimeMs = st.mtimeMs;
  geoAudienceBuildTargets();
}
geoAudienceBuildTargets();
function geoAudienceTargetOf(key) {
  geoAudienceSync();
  return GEO_TARGETS[key] || null;
}
function geoAudiencePayload() {
  geoAudienceSync();
  return {
    extraPerView: GEO_TARGET_EXTRA,
    updatedAt: GEO_AUDIENCE.updatedAt,
    days: GEO_AUDIENCE.days,
    totalVisitors: GEO_AUDIENCE.totalVisitors,
    groups: GEO_AUDIENCE.groups.map(g => ({
      type: g.type, name: g.name,
      items: g.items.map(it => ({ key: it.key, label: it.label, visitors: it.visitors }))
    }))
  };
}
function geoNormRegion(s) {
  return String(s || '').trim().replace(/(壮族自治区|回族自治区|维吾尔自治区|特别行政区|自治区|省|市)$/, '');
}
// 访客地区（内存缓存）：与 ipPlaceOf 同一份离线库。查不到 / IPv6 / 缺库返回 null（不命中任何定点）。
const IP_AREA_CACHE = new Map();
async function ipAreaOf(ip) {
  if (!ip || !ipSearcher || !IPV4_ONLY_RE.test(ip)) return null;
  if (IP_AREA_CACHE.has(ip)) return IP_AREA_CACHE.get(ip);
  let out = null;
  try {
    const r = await ipSearcher.search(ip);
    const [country, , prov, city] = String((r && r.region) || '').split('|').map(s => s.trim());
    if (city !== '内网IP' && country && country !== '0') {
      const cn = country === '中国';
      const hmt = cn && /^(香港|澳门|台湾)/.test(prov || '');
      out = { kind: cn ? (hmt ? 'hmt' : 'cn') : 'oversea', country, prov: geoNormRegion(prov), city: geoNormRegion(city) };
    }
  } catch (e) { out = null; }
  if (IP_AREA_CACHE.size > 5000) IP_AREA_CACHE.clear();
  IP_AREA_CACHE.set(ip, out);
  return out;
}
// 订单/广告上存的目标地区（2026-12-22 站长改多选）：{ type:'multi', keys:[...], label:'北京、广东', items:[{ key, type, label, prov?, city?, country? }] }；
// 兼容旧单条格式 { key, type, label, ... }；空 = 不限地区（全部访客）。
function geoAudienceMatchOne(target, area) {
  if (!target || !target.type) return true;
  if (!area) return false;
  if (target.type === 'overseas') {
    // 具体国家（target.country 有值）：只认海外且国家名一致（港澳台不算国家，不命中）；
    // 没有 country = 「海外及港澳台」汇总档，海外 + 港澳台都算。
    if (target.country) return area.kind === 'oversea' && area.country === target.country;
    return area.kind === 'oversea' || area.kind === 'hmt';
  }
  if (area.kind !== 'cn') return false;
  // 2026-12-29 站长：单独「中国大陆」档 = 全部大陆访客（不含港澳台，与「海外及港澳台」互补）
  if (target.type === 'mainland') return true;
  if (target.type === 'city') return area.prov === target.prov && area.city === target.city;
  if (target.type === 'province') return area.prov === target.prov;
  return false;
}
// 多选 = 并集（命中任意一个所选地区即下发）；选多个地区不加价（仍只收 1 份定点加价 GEO_TARGET_EXTRA）。
function geoAudienceMatch(target, area) {
  if (!target) return true;
  if (Array.isArray(target.items)) return target.items.length ? target.items.some(t => geoAudienceMatchOne(t, area)) : true;
  return geoAudienceMatchOne(target, area);
}
function adGeoOf(a) { return a && a.geo && (a.geo.type || (Array.isArray(a.geo.items) && a.geo.items.length)) ? a.geo : null; }
// 2026-12-22 备案整改：公安要求交互式站点的发布动作一律实名核验（至少手机验证码）。
// 按出口 IP 放宽等于开了一条绕过实名的通道（挂梯子即可发布），审核必被打回，故整体关闭。
// 开关留着而不是删代码：日后若要恢复，改这里一个常量即可，两处调用（/api/sms/status、/api/works）自动跟随。
const OVERSEAS_PUBLISH_RELAX = false;
// 非大陆 = 国家不是中国，或港澳台：ip2region 把港澳台也记在「中国」下面（如「中国|0|香港|…|电讯盈科」），
// 只看国家字段会把港澳台误当大陆；他们同样没有大陆手机号，按海外口径一起放宽。
function isOverseasGeo(g) {
  if (!OVERSEAS_PUBLISH_RELAX) return false;
  if (!g || !g.country) return false;
  if (g.country !== '中国') return true;
  return /^(香港|澳门|台湾)/.test(g.prov || '');
}
// 小程序端没有可信出口 IP（运营商 NAT 后几百人共享一个），访客身份用 deviceId
//（本地生成、随 storage 持久）。返回和 ipKeyOf 同型的桶 key，可互换使用；
// 不是小程序请求（或 deviceId 不合规）返回 null，调用方退回 ipKeyOf。
function miniIpkOf(body) {
  const dId = String((body && body.deviceId) || '').trim();
  if (!body || body.platform !== 'mini' || !/^[A-Za-z0-9_-]{6,64}$/.test(dId)) return null;
  return crypto.createHash('sha256').update('mini:' + dId).digest('hex').slice(0, 16);
}
function shareRecOf(uid) {
  const r = shareData.users[uid] || (shareData.users[uid] = { points: 0, visits: 0, regs: 0, works: {}, byDay: {}, pairs: {}, log: [] });
  if (!r.works) r.works = {};
  if (!r.byDay) r.byDay = {};
  if (!r.pairs) r.pairs = {};
  if (!Array.isArray(r.log)) r.log = [];
  if (!r.promoBy) r.promoBy = {};   // 外宣渠道分布：{ v2ex: 12, hn: 5 }
  // 2026-12-29：邀请达人榜「邀请访问」展示口径 = 有效分享访问 + 带 ref 扫码 + 外宣落地 + 注册兜底。
  // 只记展示、不发灯火（不进 points / promoPoints），与 rec.visits 的「+1 灯火」口径解耦；
  // 老记录没这个字段的按 visits + scans + promoVisits 兜底起算（历史修复见 fixInviteBoardVisits）。
  if (r.boardVisits == null) r.boardVisits = (r.visits || 0) + (r.scans || 0) + (r.promoVisits || 0);
  if (r.adminPoints == null) r.adminPoints = 0;  // 管理员赠送的灯火累计（分享达人榜要剔除）
  if (r.promoPoints == null) {
    // 一次性补账：老数据没有逐笔分类账，按计数器折算「推广挣来的」灯火
    // （分享访问 +1、邀请注册 +100、外宣渠道注册加成 +50）；此后由加账处增量维护
    r.promoPoints = (r.visits || 0) * SHARE_VISIT_POINTS
      + (r.regs || 0) * SHARE_REG_POINTS
      + (r.promoRegs || 0) * SHARE_PROMO_REG_BONUS;
  }
  return r;
}
// 分享达人榜用的积分：只算产品推荐挣来的（分享访问 / 邀请注册 / 外宣里程碑）。
// 系统赠送（管理员调整、开源/上传奖励、签到、兑换码、他人转赠）一律不计——
// 榜单比的是「带来多少真实的人」，不是谁的余额大（余额里大多是人情灯火）。
function boardPointsOf(rec) {
  return Math.max(0, rec.promoPoints || 0);
}
function ipRecOf(ipk) {
  const r = shareData.ips[ipk] || (shareData.ips[ipk] = { v: {}, d: {}, t: {}, regs: 0, refRegs: {}, regIpUsers: [] });
  if (!r.v) r.v = {};
  if (!r.d) r.d = {};
  if (!r.t) r.t = {};
  if (!r.regs) r.regs = 0;
  if (!r.refRegs) r.refRegs = {};
  if (!Array.isArray(r.regIpUsers)) r.regIpUsers = [];
  if (!r.pfDone) r.pfDone = {};   // 这个 IP 已经给哪些作者贡献过「外宣来访人数」，终身一次
  if (!r.pd) r.pd = {};           // 外宣来访的每日次数（独立配额桶，和站内分享的 r.t 分开）
  if (!r.scans) r.scans = {};     // 扫码人数去重：作品|天 -> 1（同一台设备/同一网络对同一作品一天只算 1 个人）
  if (!r.s) r.s = {};             // 扫码计分的每日次数（独立配额，防换作品刷）
  return r;
}
function dayOf(rec) {
  const k = dateKey();
  if (!rec.byDay[k]) rec.byDay[k] = { visits: 0, regs: 0, vp: 0, rp: 0, scans: 0, sp: 0 };
  return rec.byDay[k];
}
function pushShareLog(rec, kind, workId, points) {
  rec.log.unshift({ t: Date.now(), kind, workId: workId || '', points });
  if (rec.log.length > SHARE_LOG_MAX) rec.log.length = SHARE_LOG_MAX;
}
// 清理：IP 明细只保留最近 N 天，避免文件无限膨胀
function pruneShare() {
  const cutoff = dateKey(new Date(Date.now() - SHARE_RETENTION_DAYS * 86400e3));
  Object.keys(shareData.ips).forEach(ipk => {
    const r = shareData.ips[ipk];
    ['v', 'd', 't', 'pd', 's', 'scans'].forEach(f => {
      Object.keys(r[f] || {}).forEach(k => {
        const m = k.match(/(\d{4}-\d{2}-\d{2})$/);
        if (m && m[1] < cutoff) delete r[f][k];
      });
    });
    if (r.attr && r.attr.at && Date.now() - r.attr.at > SHARE_ATTR_DAYS * 86400e3) delete r.attr;
    if (r.attrFr && r.attrFr.at && Date.now() - r.attrFr.at > SHARE_ATTR_DAYS * 86400e3) delete r.attrFr;
    const empty = !Object.keys(r.v).length && !Object.keys(r.d).length && !Object.keys(r.t).length
      && !Object.keys(r.pd || {}).length && !Object.keys(r.pfDone || {}).length
      && !Object.keys(r.s || {}).length && !Object.keys(r.scans || {}).length
      && !r.attr && !r.attrFr && !r.regs;
    if (empty) delete shareData.ips[ipk];
  });
  Object.keys(shareData.users).forEach(uid => {
    const r = shareData.users[uid];
    const keys = Object.keys(r.byDay || {}).sort();
    while (keys.length > SHARE_RETENTION_DAYS) delete r.byDay[keys.shift()];
  });
}

// 记录一次分享访问。返回 { credited, points, reason }
function creditShareVisit(req, refName, workId, ipkOverride) {
  const refUser = resolveShareUser(refName);
  if (!refUser) return { credited: false, reason: 'no_ref' };
  const me = currentUser(req);
  if (me && me.id === refUser.id) return { credited: false, reason: 'self' }; // 自己点自己的链接不算
  const day = dateKey();
  const wk = String(workId || '-');
  // ipkOverride：小程序访客没有可信 IP（运营商 NAT 后几百人共享一个出口），
  // 用 deviceId 哈希替代，去重/限频逻辑完全复用同一套 ip.* 桶
  const ipk = ipkOverride || ipKeyOf(req);
  const ip = ipRecOf(ipk);

  // 记录首次触达（注册归因用）；新的分享者或已过期则覆盖
  if (!ip.attr || ip.attr.uid !== refUser.id || Date.now() - ip.attr.at > SHARE_ATTR_DAYS * 86400e3) {
    ip.attr = { uid: refUser.id, at: Date.now() };
  }

  const rec = shareRecOf(refUser.id);
  // 登录用户：同一作品终身只计一次（换设备也刷不动）
  const pairKey = me ? `u:${me.id}|${wk}` : '';
  if (pairKey && rec.pairs[pairKey]) return { credited: false, reason: 'dup_user' };
  // 游客：同 IP + 同分享者 + 同作品 + 当天只计一次
  const visitKey = `${refUser.id}|${wk}|${day}`;
  if (ip.v[visitKey]) return { credited: false, reason: 'dup_ip' };

  // 同一 IP 对同一分享者、以及全站当天的总量上限
  const perRefKey = `${refUser.id}|${day}`;
  if ((ip.d[perRefKey] || 0) >= SHARE_IP_PER_REF_DAY) return { credited: false, reason: 'limit_ip_ref' };
  if ((ip.t[day] || 0) >= SHARE_IP_TOTAL_DAY) return { credited: false, reason: 'limit_ip_day' };

  // 不设每日上限：每次有效访问 +1；只有越过熔断线才停分（脚本级流量，正常作者碰不到）
  const d = dayOf(rec);
  const idx = (d.visits || 0) + 1;
  let award = SHARE_VISIT_POINTS;
  if (idx > SHARE_VISIT_CIRCUIT) {
    award = 0;
    if (!d.cut) {
      d.cut = idx;
      console.warn(`[share] 单日访问熔断：user=${refUser.id} day=${day} visits=${idx}`);
    }
  }

  ip.v[visitKey] = 1;
  ip.d[perRefKey] = (ip.d[perRefKey] || 0) + 1;
  ip.t[day] = (ip.t[day] || 0) + 1;
  if (pairKey) rec.pairs[pairKey] = 1;

  rec.visits = (rec.visits || 0) + 1;
  rec.boardVisits = (rec.boardVisits || 0) + 1;   // 邀请达人榜展示口径（只记展示，不额外发灯火）
  rec.works[wk] = (rec.works[wk] || 0) + 1;
  d.visits += 1;
  if (award > 0) {
    rec.points = (rec.points || 0) + award;
    rec.promoPoints = (rec.promoPoints || 0) + award;   // 达人榜只认推广挣的
    d.vp += award;
    pushShareLog(rec, 'visit', wk, award);
  }
  saveShareSoon();
  return { credited: true, points: award, todayVisits: idx, capped: award === 0 };
}

// 扫码落地（/go/<code>[?ref=]）：扫码改记「人数」，不再每次 +1。
// 去重落 IP 维度：同 IP + 同作品 + 当天 = 1 个人；带 ref 时给分享者计灯火（self 检查 + 每日配额）。
function recordScan(req, w, type, refName) {
  // 不像浏览器的请求（脚本批量打码、爬虫扫遍所有短链）不计人数
  const ua = String(req.headers['user-agent'] || '');
  if (!/Mozilla|Chrome|Safari|Firefox|Edg|MicroMessenger/i.test(ua)) return;
  const me = currentUser(req);
  // 作者在登录状态下扫自己作品的码：和「作者自己点按钮」同一条规则，不计数
  if (me && w.userId && me.id === w.userId) return;
  const ipk = ipKeyOf(req);
  const ip = ipRecOf(ipk);
  const day = dateKey();
  const key = w.id + '|' + day;
  if (ip.scans[key]) return;        // 这台设备/这个网络今天已经算过这件作品的一个人了
  ip.scans[key] = 1;
  bumpWorkAction(w.id, 'scan', type);
  if (refName) creditScanPoints(req, w, refName, ip, ipk, day);
  saveShareSoon();
}

// 给分享者记扫码灯火。扫码发生在站外、落地即走，注册归因靠 attr 首触（7 天内注册照常算 TA 带来的）。
function creditScanPoints(req, w, refName, ip, ipk, day) {
  const refUser = resolveShareUser(refName);
  if (!refUser) return { credited: false, reason: 'no_ref' };
  const me = currentUser(req);
  if (me && me.id === refUser.id) return { credited: false, reason: 'self' };  // 自己扫自己的码
  if (!ip.attr || ip.attr.uid !== refUser.id || Date.now() - ip.attr.at > SHARE_ATTR_DAYS * 86400e3) {
    ip.attr = { uid: refUser.id, at: Date.now() };
  }
  if ((ip.s[day] || 0) >= SHARE_IP_SCAN_DAY) return { credited: false, reason: 'limit_ip' };
  ip.s[day] = (ip.s[day] || 0) + 1;
  const rec = shareRecOf(refUser.id);
  const d = dayOf(rec);
  rec.points = (rec.points || 0) + SHARE_SCAN_POINTS;
  rec.promoPoints = (rec.promoPoints || 0) + SHARE_SCAN_POINTS;   // 达人榜只认推广挣的
  rec.scans = (rec.scans || 0) + 1;
  rec.boardVisits = (rec.boardVisits || 0) + 1;   // 邀请达人榜展示口径（带 ref 扫码也算带来的访问）
  rec.works[w.id] = (rec.works[w.id] || 0) + 1;
  d.scans += 1;
  d.sp += SHARE_SCAN_POINTS;
  pushShareLog(rec, 'scan', w.id, SHARE_SCAN_POINTS);
  return { credited: true, points: SHARE_SCAN_POINTS };
}

// 记录一次外宣渠道落地（外宣包文案里的 ?fr=<平台>&ref=<作者>）。
// 只统计、不给访问分：外宣包是复制粘贴，按次给分等于给了一条零成本刷分的路。
// 这里只做两件事：记下「这台机器从哪个渠道来的」（注册加成靠它判断），以及累计去重来访人数。
function creditPromoReach(req, fr, workId, refName) {
  const key = normFrKey(fr);
  if (!key) return { credited: false, reason: 'bad_key' };
  const refUser = resolveShareUser(refName);
  const me = currentUser(req);
  const ip = ipRecOf(ipKeyOf(req));
  const day = dateKey();

  // 记录来路渠道：body 里的 fr 可以伪造，这里记的 attrFr 才是注册加成的判定依据
  if (refUser && (!me || me.id !== refUser.id)) {
    if (!ip.attrFr || ip.attrFr.uid !== refUser.id || Date.now() - ip.attrFr.at > SHARE_ATTR_DAYS * 86400e3) {
      ip.attrFr = { uid: refUser.id, key, at: Date.now() };
      saveShareSoon();
    }
  }
  if (!refUser) return { credited: false, reason: 'no_ref' };
  const known = (shareData.users[refUser.id] || {}).promoVisits || 0;
  if (me && me.id === refUser.id) return { credited: false, reason: 'self', promoVisits: known };  // 自己点自己发的外宣链接
  if (ip.pfDone[refUser.id]) return { credited: false, reason: 'dup', promoVisits: known };        // 同一个 IP 对同一作者只算 1 个人
  if ((ip.pd[day] || 0) >= SHARE_IP_PROMO_DAY) return { credited: false, reason: 'limit_ip', promoVisits: known };

  ip.pd[day] = (ip.pd[day] || 0) + 1;
  ip.pfDone[refUser.id] = 1;

  const rec = shareRecOf(refUser.id);
  rec.promoVisits = (rec.promoVisits || 0) + 1;
  rec.boardVisits = (rec.boardVisits || 0) + 1;   // 邀请达人榜展示口径（外宣落地也算带来的访问）
  rec.promoBy[key] = (rec.promoBy[key] || 0) + 1;

  // 一次性里程碑：外宣累计带来 100 个不同的人来访 → 奖励 + 站内消息。只发一次，且门槛高到刷不动
  let milestone = 0;
  if (!rec.promoMilestone && rec.promoVisits >= PROMO_MILESTONE_UV) {
    rec.promoMilestone = Date.now();
    milestone = PROMO_MILESTONE_POINTS;
    const points = addPoints(refUser.id, milestone, 'promo');
    addNotice(refUser.id, {
      kind: 'points',
      title: `外宣里程碑 +${milestone} 盏灯火`,
      text: `你的作品通过外宣渠道累计带来了 ${PROMO_MILESTONE_UV} 位访客，送你 ${milestone} 盏灯火，当前余额 ${points} 盏。之后外宣带来的每一份访问照旧记在「推荐」的分享成绩里，继续发。`,
      points, delta: milestone
    });
  }
  saveShareSoon();
  return { credited: true, promoVisits: rec.promoVisits, milestone };
}

// 记录一次邀请注册。refName 来自注册请求 body 或该 IP 的首次触达。
// ipkOverride：小程序建号传 deviceId 桶（和 /api/ref/visit 记触达是同一个桶，
// 否则小程序里「带 ref 落地 → 一键登录」的归因永远对不上）。
function creditShareRegister(req, newUser, refName, ipkOverride) {
  const ipk = ipkOverride || ipKeyOf(req);
  const ip = ipRecOf(ipk);
  if (newUser && !newUser.regIp) newUser.regIp = ipk;

  // 渠道来源：优先用这台机器 7 天内的首触渠道（链接只有 ?fr= 没有 ref 时也算得清）。
  // 先落库再算邀请奖励 —— 下面有多处「防刷」提前 return，来源不能跟着一起丢掉。
  const chKey = ip.attrCh && Date.now() - ip.attrCh.at <= SHARE_ATTR_DAYS * 86400e3 ? ip.attrCh.key : '';
  if (newUser && chKey && !newUser.acqFr) {
    newUser.acqFr = chKey;
    newUser.acqAt = new Date().toISOString();
    saveUsers();
  }

  let refUser = resolveShareUser(refName);
  // 没有显式 ref 就用 7 天内的首次触达兜底
  if (!refUser && ip.attr && Date.now() - ip.attr.at <= SHARE_ATTR_DAYS * 86400e3) {
    refUser = users.find(u => u.id === ip.attr.uid) || null;
  }
  if (!refUser || !newUser) return { credited: false, reason: 'no_ref', channel: chKey };
  if (refUser.id === newUser.id) return { credited: false, reason: 'self' };
  // 同一台机器/同一出口 IP 上的账号互相邀请，不算（防小号互刷）
  if (refUser.regIp && refUser.regIp === ipk) return { credited: false, reason: 'same_ip' };

  if (ip.regs >= SHARE_IP_MAX_REGS) return { credited: false, reason: 'limit_ip' };
  if ((ip.refRegs[refUser.id] || 0) >= SHARE_IP_REF_MAX_REGS) return { credited: false, reason: 'limit_ip_ref' };

  const rec = shareRecOf(refUser.id);
  const d = dayOf(rec);
  // 按「次数」封顶：渠道加成会让单次积分变大，按积分封顶会把第 2 个注册也挡掉
  if (d.regs >= SHARE_DAILY_REGS) return { credited: false, reason: 'limit_daily' };

  // 外宣渠道加成：这台机器 7 天内的首次触达就来自外宣包，且归属同一位作者
  const viaPromo = ip.attrFr && ip.attrFr.uid === refUser.id
    && Date.now() - ip.attrFr.at <= SHARE_ATTR_DAYS * 86400e3 ? ip.attrFr.key : '';
  const bonus = viaPromo ? SHARE_PROMO_REG_BONUS : 0;
  // 小程序建号（ipkOverride = deviceId 桶）走低档激励，网页注册维持 100
  const basePoints = ipkOverride ? SHARE_REG_POINTS_MINI : SHARE_REG_POINTS;
  const gained = basePoints + bonus;

  ip.regs += 1;
  ip.refRegs[refUser.id] = (ip.refRegs[refUser.id] || 0) + 1;
  if (!ip.regIpUsers.includes(newUser.id)) ip.regIpUsers.push(newUser.id);

  rec.regs = (rec.regs || 0) + 1;
  rec.points = (rec.points || 0) + gained;
  rec.promoPoints = (rec.promoPoints || 0) + gained;    // 达人榜只认推广挣的
  d.regs += 1;
  d.rp += gained;
  if (bonus) {
    rec.promoRegs = (rec.promoRegs || 0) + 1;
    d.promoRegs = (d.promoRegs || 0) + 1;
    const pv = promoVisits[viaPromo] || (promoVisits[viaPromo] = { pv: 0, uv: {}, works: {}, lastAt: '', regs: 0 });
    pv.regs = (pv.regs || 0) + 1;
    schedulePromoVisitSave();
  }
  pushShareLog(rec, 'reg', '', gained);
  // 给邀请人发条站内消息：让他知道灯火从哪来的（铃铛 + 60 秒轮询弹提示）
  addNotice(refUser.id, {
    kind: 'points',
    title: `邀请注册奖励 +${gained} 盏灯火`,
    text: `好友 @${newUser.username} 通过你的${bonus ? `外宣链接（${viaPromo}）` : '分享链接'}注册成功，奖励 ${basePoints} 盏灯火`
      + `${bonus ? ` + 外宣渠道加成 ${bonus} 盏` : ''}，当前余额 ${rec.points} 盏。`,
    points: rec.points,
    delta: gained
  });
  newUser.invitedBy = refUser.username;
  // 邀请达人榜展示口径兜底（2026-12-29）：成功绑定邀请关系时，如果这次归因没有对应的已计访问
  // （小程序 scene 直达注册、直接带 ref 注册、7 天首触但中间没记过访问等），给邀请人补 1 次展示访问，
  // 避免榜单出现「0 访问 1 邀请」。只加 boardVisits，不动 points / promoPoints，不多发灯火。
  {
    const attrNow = Date.now();
    const hadVisit = (ip.attr && ip.attr.uid === refUser.id && attrNow - ip.attr.at <= SHARE_ATTR_DAYS * 86400e3)
      || (ip.attrFr && ip.attrFr.uid === refUser.id && attrNow - ip.attrFr.at <= SHARE_ATTR_DAYS * 86400e3);
    if (!hadVisit) rec.boardVisits = (rec.boardVisits || 0) + 1;
  }
  // 来源渠道落库：链接带 ?fr= 进来的，注册这一刻就把首触渠道记在用户身上（兑换码那条路见 creditFrRedeem）
  if (!newUser.acqFr && viaPromo) { newUser.acqFr = viaPromo; newUser.acqAt = new Date().toISOString(); }
  saveUsers();
  saveShareSoon();
  // 邀请注册里程碑：这次计账后若跨过 5 / 10 人档位，当场发里程碑奖励
  try { payInviteMilestones(refUser.id, newUser.username); } catch (e) { /* 里程碑失败不影响注册奖励 */ }
  return { credited: true, points: gained, bonus, viaPromo, inviter: displayNameOf(refUser.username) };
}

// ---------- 邀请好友投稿：被邀请人上架第一件作品，邀请人 +1000 ----------
// 被邀请人身上只记了用户名（invitedBy，见 creditShareRegister），顺着它反查邀请人。
// 邀请人已经注销 / 自作自受地指向自己，都当没有邀请人处理。
function inviterOf(user) {
  if (!user || !user.invitedBy || !user.id) return null;
  const inviter = users.find(u => u.username === user.invitedBy);
  return inviter && inviter.id !== user.id ? inviter : null;
}
// 某位作者名下最早的一件「已上线可见」作品：没有就返回 null。
// 奖励只认这一件 —— 后面再上多少件都不给第二笔，删了重传也还是这一件。
function firstLiveWorkOf(uid) {
  if (!uid) return null;
  let first = null;
  for (const w of works) {
    if (!w || w.userId !== uid || w.deleted || !isVisible(w)) continue;
    if (!first || String(w.createdAt) < String(first.createdAt)) first = w;
  }
  return first;
}
// 作品上线那一刻结算邀请奖励。幂等：同一对被邀请人 / 邀请人只发一次（rec.refWorkBonus 记着）。
// 各条上线路径（投稿直发 / 审核通过 / 预告转上线 / 后台代建）都会调到，重复调也安全。
function payReferralFirstWork(w) {
  if (!w || !w.userId || !isVisible(w)) return 0;
  if (!(Date.parse(w.createdAt) >= Date.parse(REF_FIRST_WORK_SINCE))) return 0;   // 奖励上线前的稿子不补
  const author = users.find(u => u.id === w.userId);
  const inviter = inviterOf(author);
  if (!inviter) return 0;
  const first = firstLiveWorkOf(author.id);
  if (!first || first.id !== w.id) return 0;
  const rec = shareRecOf(inviter.id);
  if (!rec.refWorkBonus) rec.refWorkBonus = {};
  if (rec.refWorkBonus[author.id]) return 0;
  rec.refWorkBonus[author.id] = new Date().toISOString();
  const points = addPoints(inviter.id, REF_FIRST_WORK_POINTS, 'refwork', w.id);
  // 达人榜比的是「带来多少真实的人」，这笔正是推广挣来的，跟着 promoPoints 一起涨
  rec.promoPoints = (rec.promoPoints || 0) + REF_FIRST_WORK_POINTS;
  saveShareNow();   // 钱和标记一起当场落盘，别等 2 秒 debounce（重启窗口会把钱弄丢）
  addNotice(inviter.id, {
    kind: 'points',
    title: `邀请好友投稿奖励 +${REF_FIRST_WORK_POINTS} 盏灯火`,
    text: `你邀请的 @${author.username} 上架了第一件作品「${w.title}」，${REF_FIRST_WORK_POINTS} 盏灯火已到账，当前余额 ${points} 盏。以后再有朋友上架第一件作品，奖励照样到账。`,
    points,
    delta: REF_FIRST_WORK_POINTS
  });
  return REF_FIRST_WORK_POINTS;
}
// 巡检兜底：恢复上架、后台改状态这些没走 announceWorkVisible 的路径在这里接住。
// 只遍历「身上有 invitedBy 的账号」，站里这类账号很少，比给每条路径单独打补丁可靠。
function payPendingReferralBonuses() {
  for (const u of users) {
    if (!u || !u.invitedBy) continue;
    const w = firstLiveWorkOf(u.id);
    if (w) payReferralFirstWork(w);
  }
}
// 任务中心那条「邀请朋友投稿」的进度：邀请了几位、几位已上架、已经发过几笔
function referralStatOf(user) {
  const invited = users.filter(u => u && u.invitedBy === user.username);
  const rec = shareRecOf(user.id);
  const paid = Object.keys(rec.refWorkBonus || {}).length;
  return {
    invited: invited.length,
    posted: invited.filter(u => !!firstLiveWorkOf(u.id)).length,
    paid,
    points: REF_FIRST_WORK_POINTS
  };
}

// ---- 邀请注册里程碑（2026-11-23 站长定）：累计有效邀请注册满 5 人一次性 +2000，
//      此后每满 5 人（10 / 15 / 20 / 25 …）再 +3000，站长拍板不设上限、一直发下去 ----
// 只认 creditShareRegister 里真正计过账的注册（rec.regs），防刷那套上限天然生效；
// 每个档位终身只发一次（rec.invMile 记档位 → 发放时间），启动巡检兜底给历史达标用户补发。
const INVITE_MILESTONE_FIRST_AT = 5;
const INVITE_MILESTONE_FIRST_POINTS = 2000;
const INVITE_MILESTONE_STEP = 5;          // 每满 5 人一档
const INVITE_MILESTONE_STEP_POINTS = 3000;
function payInviteMilestones(inviterId, newUserName) {
  if (!inviterId) return 0;
  const rec = shareRecOf(inviterId);
  if (!rec.invMile) rec.invMile = {};
  let lastPoints = 0;
  // 从首档起按 5 人步进逐档检查到当前累计数为止（不封顶，跨多档一次全发）
  for (let at = INVITE_MILESTONE_FIRST_AT; at <= (rec.regs || 0); at += INVITE_MILESTONE_STEP) {
    if (rec.invMile[at]) continue;
    const points = at === INVITE_MILESTONE_FIRST_AT ? INVITE_MILESTONE_FIRST_POINTS : INVITE_MILESTONE_STEP_POINTS;
    rec.invMile[at] = new Date().toISOString();
    lastPoints = addPoints(inviterId, points, 'promo');   // 达人榜口径：推广挣来的灯火
    addNotice(inviterId, {
      kind: 'points',
      title: `邀请注册里程碑奖励 +${points} 盏灯火`,
      text: `你邀请的注册人数累计满 ${at} 人${newUserName ? `（刚到位的是 @${newUserName}）` : ''}，里程碑奖励 ${points} 盏灯火已到账，当前余额 ${lastPoints} 盏。`
        + `每满 5 人就有一档，累计满 ${at + INVITE_MILESTONE_STEP} 人还有 +${INVITE_MILESTONE_STEP_POINTS} 盏，继续带朋友来。`,
      points: lastPoints,
      delta: points
    });
  }
  if (lastPoints) saveShareNow();   // 里程碑是当场到账的钱，和标记一起落盘，别等 2 秒 debounce
  return lastPoints;
}
// 巡检兜底：历史达标但没发过里程碑的用户在这里接住（幂等，rec.invMile 记着不会重复）
function payPendingInviteMilestones() {
  for (const uid of Object.keys(shareData.users)) {
    const rec = shareData.users[uid];
    if (!rec || !(rec.regs >= INVITE_MILESTONE_FIRST_AT)) continue;
    try { payInviteMilestones(uid); } catch (e) { /* 单个用户失败不拦整体 */ }
  }
}

// 邀请达人榜「邀请访问」口径对齐（2026-12-29）：
// 榜单改读 rec.boardVisits（有效分享访问 + 带 ref 扫码 + 外宣落地 + 注册兜底），老数据只有
// visits / scans / promoVisits 三个计数器，靠它们归因的路径（小程序 scene、扫码、外宣、7 天首触）
// 当时没写 visits，会出现「0 访问 1 邀请」。这里一次性按新口径折算历史展示值：
//   boardVisits = max(已有值, visits + scans + promoVisits, 现存邀请注册人数)
// 只写展示字段，绝不碰 points / promoPoints（灯火一分不动）；rec.boardVisitsFixedAt 记已修复，幂等不重复补。
function fixInviteBoardVisits() {
  const invMap = invitedCountMap();   // 邀请人用户名 -> users.json 里现存 invitedBy 人数
  const userById = new Map();
  for (const u of users) { if (u && u.id) userById.set(u.id, u); }
  const done = new Set();
  let changed = false;
  const fix = (u, invited) => {
    if (!u || !u.id || done.has(u.id)) return;
    done.add(u.id);
    const rec = shareRecOf(u.id);
    if (rec.boardVisitsFixedAt) return;
    const base = (Number(rec.visits) || 0) + (Number(rec.scans) || 0) + (Number(rec.promoVisits) || 0);
    rec.boardVisits = Math.max(Number(rec.boardVisits) || 0, base, invited || 0);
    rec.boardVisitsFixedAt = new Date().toISOString();
    changed = true;
  };
  // 先按 users.json 的邀请关系处理所有邀请人，再补齐 share.json 里其余老记录（保证今后增量口径一致）
  for (const [uname, cnt] of invMap) fix(users.find(x => x && x.username === uname), cnt);
  for (const uid of Object.keys(shareData.users)) {
    const u = userById.get(uid);
    fix(u, u ? (invMap.get(u.username) || 0) : 0);
  }
  if (changed) saveShareNow();
}

// 2026-12-14 站长「两地方数字对齐」：邀请人数一律按 users.json 里 invitedBy 的现存关系数展示，
// 和「邀请达人榜」（affiliate.js leaderboardOf）同一口径。
// 注意 share.json 的 rec.regs 是「历史累计发过邀请奖的次数」，含早期没留明细的账
// （线上实测某人 regs=14、现存关系只有 9 且无失联邀请人/幽灵账号），只留给里程碑发奖判断，不再对外展示——
// 否则同一件事在分享成绩页和返佣联盟页会显示两个数。
function invitedCountMap() {
  const m = new Map();
  for (const u of users) {
    if (!u || !u.invitedBy) continue;
    m.set(u.invitedBy, (m.get(u.invitedBy) || 0) + 1);
  }
  return m;
}

// 分享榜：按积分排序，只展示昵称与公开数字（管理员赠送的灯火不计入榜单分）
function shareBoard(limit = 10) {
  const invMap = invitedCountMap();
  const rows = Object.keys(shareData.users).map(uid => {
    const u = users.find(x => x.id === uid);
    if (!u) return null;
    const r = shareRecOf(uid); // 走 shareRecOf 顺便补齐 promoPoints 等字段
    const earned = boardPointsOf(r);
    if (!r || !(earned > 0)) return null;
    return {
      username: u.username,
      uid: uid,   // 作者页链接统一走 /u/<id>
      name: boardDisplayNameOf(u),   // 2026-12-14 与邀请达人榜共用同一个名字函数，别一榜一个叫法
      points: earned,
      visits: r.visits || 0,
      regs: invMap.get(u.username) || 0
    };
  }).filter(Boolean).sort((a, b) => b.points - a.points || b.visits - a.visits);
  return rows.slice(0, limit).map((row, i) => ({ ...row, rank: i + 1 }));
}
function shareStatsOf(userId) {
  const r = shareData.users[userId] || { points: 0, visits: 0, regs: 0, works: {}, byDay: {} };
  const me = users.find(u => u.id === userId) || {};
  const board = shareBoard(1000);
  const idx = board.findIndex(b => b.username === me.username);
  return {
    points: r.points || 0,
    visits: r.visits || 0,
    scans: r.scans || 0,
    // 2026-12-14 与邀请达人榜对齐：这里给「现存邀请关系」人数（分享成绩卡与里程碑进度都用它），
    // 历史发奖次数 r.regs 仍只服务 payInviteMilestones，不再下发展示，避免同一页面两个数打架。
    regs: me.username ? users.filter(u => u && u.invitedBy === me.username).length : 0,
    // 邀请注册里程碑：已发档位 + 步进配置（每满 5 人一档不封顶），前端拿去画进度
    invMile: r.invMile || {},
    invMileStep: INVITE_MILESTONE_STEP,
    invMileFirstPoints: INVITE_MILESTONE_FIRST_POINTS,
    invMileStepPoints: INVITE_MILESTONE_STEP_POINTS,
    works: r.works || {},
    byDay: r.byDay || {},
    // 外宣渠道：来访人数（同一 IP 只算 1 个）+ 各平台的分布，做成作者自己的渠道看板
    promoVisits: r.promoVisits || 0,
    promoRegs: r.promoRegs || 0,
    promoBy: r.promoBy || {},
    promoMilestone: r.promoMilestone ? 1 : 0,
    promoMilestoneAt: PROMO_MILESTONE_UV,
    promoMilestonePoints: PROMO_MILESTONE_POINTS,
    promoRegBonus: SHARE_PROMO_REG_BONUS,
    // 今天的进度：访问不设上限只报个数；扫码按人数去重后计分，也让作者看得见
    today: (() => {
      const d = (r.byDay || {})[dateKey()] || { visits: 0, regs: 0, vp: 0, scans: 0, sp: 0 };
      return { visits: d.visits || 0, regs: d.regs || 0, points: (d.vp || 0) + (d.sp || 0), scans: d.scans || 0 };
    })(),
    rank: idx >= 0 ? idx + 1 : 0,
    totalRanked: board.length
  };
}

// 消耗灯火（总花费口径）：平台消耗（买推荐位 / 展位）+ 打赏送出。
// 其余 kind（upload/checkin/tip_in/admin/gift/os 等）都是挣进来或系统调整，不计入消耗。
// 2026-11-14 改口径：以前从 share.json 的逐笔流水求和，但流水只留最近 60 笔，
// 老用户会被算少。现在改读两本台账——投放单（ad-redemptions.json）和打赏台账（tips.json），
// 都是全量，不随流水截断丢数；广告代送（via='ad'）不扣观众口袋，也不算 TA 的消耗。
function consumedLightsOf(uid) {
  let promoSpent = 0;
  for (const r of redemptions) {
    if (r.userId !== uid) continue;
    promoSpent += Math.max(0, (Number(r.price) || 0) - (Number(r.refunded) || 0));
  }
  let tippedOut = 0;
  for (const t of tips) {
    if (t.fromUserId !== uid || t.via === 'ad') continue;
    tippedOut += Number(t.amount) || 0;
  }
  return { consumed: promoSpent + tippedOut, promoSpent, tippedOut };
}

