// ---------- 存储层（JSON + 原子写入 + 内存缓存） ----------
function fileOf(name) { return path.join(DATA_DIR, name); }

function readJSON(name, fallback) {
  try { return JSON.parse(fs.readFileSync(fileOf(name), 'utf-8')); }
  catch { return fallback; }
}

// 默认写紧凑 JSON：data/*.json 只给程序读，不给人手改，
// 去掉 2 空格美化后 works.json 从 148K 降到 ~90K，序列化与写盘时间同比例下降约 40%。
// 需要人肉排查数据时用 PRETTY_JSON=1 起服务即可恢复美化输出。
const PRETTY_JSON = process.env.PRETTY_JSON === '1';

const writeGen = new Map();   // name -> 落盘代数：同步写 / 异步写完成都 +1，异步写发现代数变了就丢弃旧快照
function writeJSON(name, data) {
  const target = fileOf(name);
  const tmp = target + '.tmp';
  fs.writeFileSync(tmp, PRETTY_JSON ? JSON.stringify(data, null, 2) : JSON.stringify(data));
  fs.renameSync(tmp, target);
  writeGen.set(name, (writeGen.get(name) || 0) + 1);
}

// 异步写盘（2026-12-17 性能）：writeJSON 是同步序列化 + writeFileSync + renameSync，统计类大文件
// （expo.json 曾 18MB，visits.json 5MB，work-visits / ad-stats / work-surface-stats 各 1.4MB 上下）
// 每次落盘都把事件循环整段卡住几十到几百毫秒——卡的那一下全站所有请求一起排队，这就是
// 「随便逛逛有时候转很久」的根因。给 3 秒节流的统计文件一条异步通道：
//   · 同一文件同一时刻只写一份（独立的 .tmp-async + rename 仍是原子替换，不和同步写抢 .tmp）；
//   · 在途期间又有新改动只记一次 pending，写完拿最新数据补写一份 —— 天然合并，不会堆积回调；
//   · 退出钩子 flushPendingWrites 会调 flushAsyncWriters 把在途 / 待写的用同步写补齐。
//
// 2026-12-23 性能：works.json 涨到 6.4MB、visits/expo 线上 8MB 后，writeJSONAsync 里那句
// JSON.stringify 本身成了主线程长任务（线上实测 works 78ms / visits 94ms / expo 114ms），
// 只异步化 fs.writeFile 压不住。试过把 stringify 丢进 worker_threads：postMessage 的结构化克隆
// 同步发生在主线程，6.4MB 实测 34ms vs stringify 28ms，成本相当，并不能消掉卡顿。
// 改为「分片异步 stringify」：按对象/数组结构边界递归拼串，每片 ≤ ASYNC_SLICE_MS 就 setImmediate
// 让出事件循环，把一次百毫秒级长任务拆成多次几毫秒短任务；输出与 JSON.stringify 逐字节一致，
// 小对象仍走原生 stringify 保持快路径；PRETTY_JSON=1 调试模式直接走原生同步路径。
const ASYNC_SLICE_MS = 3;
const ASYNC_CHUNK_KEYS = 120;
function bigInsideJSON(val, depth) {
  if (!val || typeof val !== 'object' || typeof val.toJSON === 'function') return false;
  const keys = Object.keys(val);
  if (keys.length > ASYNC_CHUNK_KEYS) return true;
  if (depth <= 0) return false;
  for (const k of keys) if (bigInsideJSON(val[k], depth - 1)) return true;
  return false;
}
async function stringifyChunked(data, isStale) {
  let sliceStart = performance.now();
  const step = async () => {
    if (isStale()) return false;
    if (performance.now() - sliceStart >= ASYNC_SLICE_MS) {
      await new Promise(r => setImmediate(r));
      sliceStart = performance.now();
    }
    return !isStale();
  };
  async function emit(val) {
    if (val === null || typeof val !== 'object') return JSON.stringify(val);
    if (typeof val.toJSON === 'function') return emit(val.toJSON());
    if (!bigInsideJSON(val, 3)) return JSON.stringify(val);
    const keys = Object.keys(val);
    const arr = Array.isArray(val);
    const out = [];
    if (arr) {
      out.push('[');
      for (let i = 0; i < val.length; i++) {
        if (i) out.push(',');
        const s = await emit(val[i]);
        if (s === null) return null;
        out.push(s === undefined ? 'null' : s);
        if ((i & 15) === 0 && !(await step())) return null;
      }
      out.push(']');
    } else {
      out.push('{');
      let first = true;
      for (const k of keys) {
        const v = val[k];
        if (v === undefined || typeof v === 'function' || typeof v === 'symbol') continue;
        const s = await emit(v);
        if (s === null) return null;
        if (s === undefined) continue;
        if (!first) out.push(',');
        first = false;
        out.push(JSON.stringify(k), ':', s);
        if (!(await step())) return null;
      }
      out.push('}');
    }
    return out.join('');
  }
  const res = await emit(data);
  return res === null ? null : res;   // null 表示写代际已变，放弃这份旧快照
}
const asyncWriters = new Map();   // name -> { busy, pending, lastData }
function writeJSONAsync(name, data) {
  let st = asyncWriters.get(name);
  if (!st) { st = { busy: false, pending: false, lastData: null }; asyncWriters.set(name, st); }
  st.lastData = data;
  if (st.busy) { st.pending = true; return; }
  st.busy = true;
  const gen0 = writeGen.get(name) || 0;
  const isStale = () => (writeGen.get(name) || 0) !== gen0;
  const done = (e2) => {
    st.busy = false;
    if (e2) console.error('[writeJSONAsync]', name, e2.message || 'write failed');
    if (st.pending) { st.pending = false; writeJSONAsync(name, st.lastData); }
  };
  (async () => {
    let json;
    try {
      json = PRETTY_JSON ? JSON.stringify(data, null, 2) : await stringifyChunked(data, isStale);
    } catch (e) {
      return done(e);
    }
    if (json === null || isStale()) return done(null);   // 序列化期间被同步写覆盖，旧快照作废
    if (json === undefined) return done(new Error('JSON.stringify 返回 undefined'));
    const target = fileOf(name);
    const tmp = target + '.tmp-async';
    fs.writeFile(tmp, json, (err) => {
      if (err) return done(err);
      // 写盘期间同一文件被同步写（如 saveWorksNow）落过更新数据：这份旧快照作废，别把新数据盖回去
      if (isStale()) {
        fs.unlink(tmp, () => {});
        return done(null);
      }
      fs.rename(tmp, target, (e2) => {
        if (!e2) writeGen.set(name, gen0 + 1);
        done(e2);
      });
    });
  })();
}
// 退出前把异步通道里没落完的文件（在途 / 待写）用同步写补齐，别让最后几秒的统计随重启丢掉。
function flushAsyncWriters() {
  for (const [name, st] of asyncWriters) {
    if (!st.busy && !st.pending) continue;
    st.busy = false;
    st.pending = false;
    try { writeJSON(name, st.lastData); } catch { /* 退出路径上不再抛 */ }
  }
}

// ---------- 高频写盘合并 ----------
// saveWorks() 在 40+ 处被调用，一次点赞就算一次；每次都同步序列化 + 写 148K，
// 并发时所有人一起等这一次盘。改成 300ms 内合并成一次写。
// 需要「立刻可见」的地方显式调 saveWorksNow()（例如发奖时钱与标记必须同批落盘）。
// 注意：下面第 1946 行附近的 worksSaveTimer 属于「浏览数 3 秒节流」的既有机制，
// 是另一层，二者不共用变量，避免互相 clearTimeout。
let worksFlushTimer = null;
function saveWorks() {
  if (worksFlushTimer) return;
  worksFlushTimer = setTimeout(() => {
    worksFlushTimer = null;
    try { writeJSONAsync('works.json', works); } catch (e) { console.error('[saveWorks]', e.message); }
  }, 1000);   // 2026-12-24：300ms → 1000ms（works.json 4.8MB，攒够 1s 再整份写一次；发奖等立刻可见的走 saveWorksNow）
}
function saveWorksNow() {
  if (worksFlushTimer) { clearTimeout(worksFlushTimer); worksFlushTimer = null; }
  try { writeJSON('works.json', works); } catch (e) { console.error('[saveWorksNow]', e.message); }
}
// 进程退出（pm2 restart / Ctrl+C / SIGTERM）时把缓冲补上，
// 否则最后几秒的点赞、浏览计数会随重启丢掉。
// 四层都要刷：300ms 合并（本层）、浏览数 3s 节流、work-visits 3s 节流、帖子访问数 3s 节流。
// 后几个变量在下面才定义，所以注册动作放在文件末尾 app.listen 之后（见 installFlushHooks）。
function flushPendingWrites() {
  if (worksFlushTimer) {
    clearTimeout(worksFlushTimer);
    worksFlushTimer = null;
    try { writeJSON('works.json', works); } catch { /* 退出路径上不再抛 */ }
  }
  try {
    if (worksSaveTimer) {
      clearTimeout(worksSaveTimer);
      worksSaveTimer = null;
      writeJSON('works.json', works);
    }
  } catch { /* 变量尚未初始化时静默跳过 */ }
  try {
    if (workVisitSaveTimer) {
      clearTimeout(workVisitSaveTimer);
      workVisitSaveTimer = null;
      writeJSON('work-visits.json', workVisits);
    }
  } catch { /* 同上 */ }
  try {
    if (barPostViewsSaveTimer) {
      clearTimeout(barPostViewsSaveTimer);
      barPostViewsSaveTimer = null;
      writeJSON('bar-post-views.json', barPostViews);
    }
  } catch { /* 同上：退出路径上不阻塞进程 */ }
  // 广告计费去重桶（data/ad-bill.json）：最后 500ms 里刚扣的几次也得落盘，
  // 否则重启后这几个访客当天又被允许扣一次 —— 就是 2026-11-14 查出来的重复扣费。
  // 2026-12-24：下面三本账的合并窗口拉长到 15~60 秒，退出时同步补齐（同上面 works / work-visits 的做法）
  try {
    if (visitSaveTimer) {
      clearTimeout(visitSaveTimer);
      visitSaveTimer = null;
      writeJSON('visits.json', visits);
    }
  } catch { /* 同上 */ }
  try {
    if (workSurfaceSaveTimer) {
      clearTimeout(workSurfaceSaveTimer);
      workSurfaceSaveTimer = null;
      writeJSON('work-surface-stats.json', workSurfaceStats);
    }
  } catch { /* 同上 */ }
  try {
    if (expoSaveTimer) {
      clearTimeout(expoSaveTimer);
      expoSaveTimer = null;
      writeJSON('expo.json', expoData);
    }
  } catch { /* 同上 */ }
  try { flushAdBill(); } catch { /* 变量尚未初始化时静默跳过 */ }
  try { flushAdViewCap(); } catch { /* 同上 */ }
  try { flushAsyncWriters(); } catch { /* 异步写盘通道里在途 / 待写的统计文件：退出前同步补写 */ }
}
function installFlushHooks() {
  process.on('exit', flushPendingWrites);
  process.on('SIGINT', () => { flushPendingWrites(); process.exit(0); });
  process.on('SIGTERM', () => { flushPendingWrites(); process.exit(0); });
}

let works = readJSON('works.json', []);
// 存量精选（featured:true 但无 featuredUntil）统一补 3 天到期，避免永久精选（按用户要求：从当前时间算 3 天后消失）
{
  let patched = 0;
  const THREE_DAYS = 3 * 86400000;
  works.forEach(w => {
    if (w && w.featured && !w.featuredUntil) { w.featuredUntil = new Date(Date.now() + THREE_DAYS).toISOString(); patched++; }
  });
  if (patched) saveWorks();
}
// 草稿箱：登录用户没填完的作品暂存在这里（每人最多 3 份）。
// 字段结构与 works 对齐（image / thumb / qrcode / images 同名），所以图片合并逻辑直接复用
// applyImageChanges，草稿转正时也不用转换结构——删草稿记录、图片留给作品用。
let drafts = readJSON('drafts.json', []);
if (!Array.isArray(drafts)) drafts = [];
function saveDrafts() { writeJSON('drafts.json', drafts); }
const DRAFT_MAX_PER_USER = 3;    // 每人最多 3 份草稿
const DRAFT_TTL_DAYS = 30;       // 30 天没动过的草稿连同图片一起清掉
// 用户自建合集（2026-11-22）：[{ id, userId, author, title, desc, isPublic, workIds, createdAt, updatedAt }]
// 低频写，跟草稿一样直接原子落盘。作品只存 id，展示时按当前作品库现算，下架了自然消失。
let collections = readJSON('collections.json', []);
if (!Array.isArray(collections)) collections = [];
function saveCollections() { writeJSON('collections.json', collections); }
const COLLECT_MAX_PER_USER = 20;
const COLLECT_MAX_WORKS = 60;
let reports = readJSON('reports.json', []);
let tools = readJSON('tools.json', []);
let taglib = readJSON('taglib.json', null);   // 作者标签库：后台可新增 / 改名，贴给任意用户
if (!Array.isArray(taglib) || !taglib.length) taglib = ['优秀产品体验官'];
function saveTaglib() { writeJSON('taglib.json', taglib); }
let users = readJSON('users.json', []);        // 注册用户
// 造梦编年史：站点历史事件流水（公开页 /chronicle）。
// 只记「事件」不记数量——激励送了多少灯火对外保密，points 字段仅存在本地数据里，接口和页面都不输出。
// 结构：[{ id, at, userId, username, name, tag, points, note, kind }]  kind: 'tag' | 'points'
let chronicle = readJSON('chronicle.json', []);
if (!Array.isArray(chronicle)) chronicle = [];
function saveChronicle() { writeJSON('chronicle.json', chronicle); }
function addChronicleEvent(ev) {
  chronicle.push({
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    at: new Date().toISOString(),
    kind: ev.kind || 'points',
    userId: ev.userId || null,
    username: ev.username || '',
    name: ev.name || '',
    tag: ev.tag || '',
    reason: String(ev.reason || '').slice(0, 30),   // 标准化的送灯火原因（如「提供优质建议」），编年史只展示它不展示聊天原话
    points: Number(ev.points) || 0,   // 保密字段：仅存档，任何接口不吐
    note: String(ev.note || '').slice(0, 100)
  });
  if (chronicle.length > 500) chronicle = chronicle.slice(-500);
  saveChronicle();
}
let userIndex = null;                          // 账号 → 用户对象（懒建缓存，改动用户时置空）
let sessions = readJSON('sessions.json', {});  // sid -> { uid, exp }
let comments = readJSON('comments.json', []);  // 作品评论
// 站内消息：目前主要用来说明积分变动（管理员送分/扣分、扣费投放等），结构见 addNotice()
let notices = readJSON('notices.json', []);
if (!Array.isArray(notices)) notices = [];

