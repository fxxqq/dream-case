/* 造梦橱窗 · 首屏面板初始化（小住客浮窗 / 形象等）
 * 2026-12-20 P2：从 frontend/index.html 中段内联 <script> 原样外置。
 * 为什么：这段 33.5KB（gzip 15.6KB）原来是 HTML 的一部分，每次下发都要跟着传、且不能单独缓存；
 *   外置后用 defer 加载（在 DOMContentLoaded 之前执行，内部注册的 DOMContentLoaded 回调照常触发），
 *   带 ?v=<mtime> 强缓存一年。正文与拆分前逐字一致，逻辑未改。
 * 源文件即产物（未压缩）；改完即可，withAssetVer 自动换 ?v=。 */
  document.addEventListener('DOMContentLoaded', function () {
  (function(){
    var bot = document.getElementById('siteBot'), panel = document.getElementById('botPanel');
    if (!bot || !panel) return;

    /* ---------------- 换个形象（2026-11-08 / 2026-11-09 改成独立页） ----------------
       形象库在 mascots.js（window.MASCOTS）；窗口里只留一个入口，挑形象去 /mascots。
       为什么搬出去：12 个形象塞进 264px 的窗口太小、还看不清动效，专门一页能放大看。
       默认形象改 DEFAULT_SKIN 这一个词；用户选过的存 localStorage（换设备回默认）。 */
    /* 2026-11-17 改口径：形象要「领了才能用」——默认只有免费的「机器人」，
       其余 11 个在 /mascots 各看一支激励视频才领得到，领到就记在账号上。
       所以本地只存「用哪个」，领到哪几个的真账在服务端（/api/mascots/state 的 owned）。 */
    var DEFAULT_SKIN = 'robot';
    var SKIN_KEY = 'dm_mascot';
    var OWNED_KEY = 'dm_mascot_owned';   // 领到哪几个的缓存：真账在服务端，这里只给首屏和 bfcache 用
    /* 2026-11-18 试用口径：11 个付费形象各给 3 天，第一次换上桌开始算，一人一个形象只给一次；
       到期退回机器人，想一直留着还是看一支广告领到手（/mascots 页）。 */
    var TRIAL_KEY = 'dm_mascot_trial';        // { 形象id: 到期时间戳 }：游客的账本，也是服务端那本的缓存
    var TRIAL_NOTICE = 'dm_mascot_trial_end'; // 到期提示每个形象只念一次，别天天烦人
    var TRIAL_MS = 3 * 24 * 3600 * 1000;      // 与 server.js 的 MASCOT_TRIAL_MS 对齐
    var M = window.MASCOTS || {};
    var figure  = document.getElementById('botFigure');
    var avatar  = document.getElementById('botAvatar');
    var msgEl   = document.getElementById('botPanelMsg');
    var bubbleEl = bot.querySelector('.bot-bubble');
    var skinNameEl = document.getElementById('botSkinName');
    var trialEl   = document.getElementById('botTrial');
    var curSkin = '';

    /* 小住客气泡（2026-12-16）：默认机器人轮换站内功能提示，避免每次都只看到一句空泛招呼。
       为什么只轮换默认形象：其他形象和节日皮肤已有专属台词，覆盖会丢角色感。
       12 秒与气泡 CSS 动画同周期；只换文字，不新增动画，也不打断 hover 查看。 */
    var BOT_HINTS = [
      '按 / 搜索，也可以直接说「我想找……」',
      '想找的工具还没出现？去「许愿」说说看',
      '不知道看什么？去「榜单」捡点灵感',
      '今天签到了吗？灯火攒着有用',
      '挖到好作品，别忘点个「推荐」',
      '每周只逛一会儿，也能跟上独立开发圈的新鲜事',
      '有想做的点子？先发出来聊聊',
      '喜欢就关注，更新了第一时间告诉你'
    ];
    function updateBotBubble(){
      if (!bubbleEl || (curSkin && curSkin !== DEFAULT_SKIN)) return;
      var i = Math.floor(Date.now() / 12000) % BOT_HINTS.length;
      if (bubbleEl.textContent !== BOT_HINTS[i]) bubbleEl.textContent = BOT_HINTS[i];
    }
    updateBotBubble();
    setInterval(updateBotBubble, 12000);

    /* ---------------- 形象专属动作（2026-11-09） ----------------
       每个形象带一件「拿手事」（mascots.js 里的 act），面板第一条按钮就是它。
       这里只做两件事：按当前形象换按钮文案，点击后按 id 分发。
       为什么动作写在 index.html 而不是 mascots.js：动作要用面板、toast、路由这些页面上下文，
       而 mascots.js 被 /mascots 页共用，那边没有 app.js。数据留在 mascots.js，逻辑留在这。
       原则：不排他——每件拿手事都对应站内本来就有的入口（签到/搜索/投稿/私信…），
       形象只是更顺手的那个门，用户不知道也能从别处走到。 */
    var actBtn     = document.getElementById('botAct');
    var actIcoEl   = document.getElementById('botActIco');
    var actLabelEl = document.getElementById('botActLabel');

    // 熄灯、静音是「状态型」动作，要在首屏就恢复，晚一步会先亮一下再变暗
    try {
      if (localStorage.getItem('dm_night') === '1') document.documentElement.classList.add('dm-night');
      if (Number(localStorage.getItem('dm_quiet_until') || 0) > Date.now()) document.documentElement.classList.add('dm-quiet');
    } catch (e) {}

    function actToast(msg, type){
      if (typeof window.showToast === 'function'){ window.showToast(msg, undefined, type); return; }
      // app.js 没到或出错时的兜底：不能让动作变成「点了没反应」
      var t = document.createElement('div');
      t.textContent = msg;
      t.style.cssText = 'position:fixed;left:50%;bottom:40px;transform:translateX(-50%);background:rgba(31,35,48,.92);color:#fff;font-size:13px;padding:9px 16px;border-radius:10px;z-index:99999';
      document.body.appendChild(t);
      setTimeout(function(){ t.remove(); }, 2200);
    }
    function actNeedLogin(what){
      if (typeof window.openAuth === 'function') window.openAuth('login');
      else actToast(what || '先登录一下');
    }

    // 按当前形象刷新按钮：文案 / 图标 / 无障碍说明；熄灯与静音有「开/关两态」
    function refreshAct(){
      if (!actBtn) return;
      var a = (M[curSkin] && M[curSkin].act) || null;
      // 「自己生成一曲」只属于八音盒：别的形象身上不出现，免得成了人人都有的空门
      var genBtn = document.getElementById('botGen');
      if (genBtn) genBtn.hidden = (curSkin !== 'box');
      if (!a || !a.label){ actBtn.hidden = true; return; }
      actBtn.hidden = false;
      var label = a.label;
      if (a.labelOff){
        if (curSkin === 'moon' && document.documentElement.classList.contains('dm-night')) label = a.labelOff;
        if (curSkin === 'cloud' && document.documentElement.classList.contains('dm-quiet')) label = a.labelOff;
      }
      /* 星星罐（2026-11-17 全量）：罐里有攒好的灯火时，拿手事变「收灯火」，收完自动换回「攒灯火」。
         罐里记的是「波」（每在线 5 分钟 1 波），1 波 = 10 盏，展示统一按盏算。
         状态由心跳（updateJarUi）维护在 window.dmJarPending 上，这里只负责照着念。 */
      if (curSkin === 'jar' && window.dmJarPending > 0){
        label = '收灯火（' + (window.dmJarPending * 10) + ' 盏）';
      }
      /* 八音盒两态（2026-11-18）：正在响的时候按钮写「停下」。
         不写的话用户不知道还能再点一下——旧版就卡在这儿，只能等它自己放完。 */
      if (curSkin === 'box' && window.MusicBox && window.MusicBox.isPlaying()) label = '停下';
      if (actLabelEl) actLabelEl.textContent = label;
      actBtn.setAttribute('title', a.hint || label);
      actBtn.setAttribute('aria-label', a.hint || label);
      if (actIcoEl && window.Icons) actIcoEl.innerHTML = window.Icons.icon(a.ico || 'sparkle', 15);
    }

    /* 拿手事分发（2026-11-17 收敛）。共同约定：
       - 未登录的走 actNeedLogin（app.js 的登录框），不自己造表单
       - 网络失败给一句人话，不静默失败
       - 只在点击时才访问 window.doCheckin / openDmToOwner / ShareCard：
         本段脚本在 app.js 之前执行，提前缓存会是 undefined
       - 现在五件真的能做：灯火（签到）、梦蝶（签到多六成，跟灯火同一扇门）、
         星星罐（攒灯火/收灯火）、机器人（找工具）、八音盒（放音乐）；
         mascots.js 里标了 dev:true 的形象在 actBtn 那里就被拦下，到不了这里。
         下线的动作文案在 mascots.js 的行内注释里留了旧款说明。 */
    /* 节日限时形象（2026-12-16）：三只（圣诞松树/烟花/醒狮）的拿手事都是打开「外观主题」弹层，
       里面挂着各自的节日主题（只在节日窗口内可选，窗口外回落默认）。找不到入口就给一句人话。 */
    function openFestTheme(name){
      var entry = document.querySelector('[data-theme-open]');
      if (entry){ entry.click(); return; }
      actToast('可在设置页的外观主题里切换' + name + '模式');
    }
    var ACTS = {
      xmasTree: function(){ openFestTheme('圣诞'); },
      firework: function(){ openFestTheme('元旦'); },
      lion: function(){ openFestTheme('新春'); },
      /* 灯火：点一下立刻签到。doCheckin 自己处理「没登录 → 打开登录框」「今天签过了」；
         2026-11-18 起签到只有这一扇门（在线自动补签已按站长要求下掉，心跳不再碰签到）。 */
      lamp: function(){
        if (typeof window.doCheckin === 'function') window.doCheckin();
        else actNeedLogin();
      },
      /* 梦蝶（2026-11-25）：同灯火走 doCheckin，加成倍率由服务端按账号里领没领算，
         前端不传「我加倍」这种自己说了算的参数。 */
      bfly: function(){
        if (typeof window.doCheckin === 'function') window.doCheckin();
        else actNeedLogin();
      },
      /* 星星罐：专属福利——领到星星罐形象才开始攒（服务端认 share.json 的 mascots），
         在线每 5 分钟攒 10 盏、一天 10 次共 100 盏封顶。罐里有先把灯火收了
         （点击到账 + 撒星动画）。空罐时只报进度，不再「摇一件别人的作品」
         （随机跳转对用户没什么用，2026-11-18 下线，接口 /api/mascot/star 一并撤了）。
         游客 / 没领的拿不到 pending，只会看到「先领星星罐」。服务端回 lights（= 波 × 10）。 */
      jar: function(){
        if (window.dmJarPending > 0){
          fetch('/api/mascot/jar/collect', { method: 'POST', credentials: 'same-origin' })
            .then(function(r){ return r.json().catch(function(){ return null; }); })
            .then(function(d){
              if (d && d.ok){
                var got = d.lights || (d.reward || 0) * 10;
                actToast('从罐里收了 ' + got + ' 盏灯火', 'ok');
                jarStarFly(d.reward);
                updateJarUi(d.jar);
              } else {
                actToast((d && d.error) || '罐子卡住了，待会儿再收', 'err');
                if (d && d.jar) updateJarUi(d.jar);
              }
            })
            .catch(function(){ actToast('网络有点慢，待会儿再收', 'err'); });
          return;
        }
        if (window.dmJarDayDone){ actToast('今天攒满了，明天再来', 'ok'); return; }
        var left = Number(window.dmJarNextIn) || 0;
        actToast(left > 0 ? '罐子还在攒，下一颗星约 ' + Math.ceil(left / 60) + ' 分钟后好' : '罐子还在攒，待会儿再来看');
      },
      /* 机器人：打开站内快捷搜索（跟按 / 和头部放大镜同一扇门）。
         2026-12-28 站长反馈点「找件工具」没反应：首页首屏的搜索区（hero-search-combo）已整块收起，
         #searchInput 还留在 display:none 的 #heroSearchSlot 里，scrollIntoView / focus 全都无效。
         openQuickSearch 会把同一个 #searchInput 临时搬进顶部弹层，桌面/手机、首页/内页都能用；
         拿不到（app.js 还没到）时才退回旧逻辑：先试聚焦，不行就回首页。 */
      robot: function(){
        if (typeof window.openQuickSearch === 'function'){ window.openQuickSearch(); return; }
        var q = document.getElementById('searchInput');
        if (!q){ location.href = '/'; return; }
        var box = q.closest('.search-box');
        if (!q.offsetParent){ location.href = '/'; return; }   // 搜索框被藏在看不到的容器里，聚焦也没用
        try { q.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e){ q.scrollIntoView(); }
        try { q.focus({ preventScroll: true }); } catch (e){ q.focus(); }
        if (box){ box.classList.add('is-focus'); setTimeout(function(){ box.classList.remove('is-focus'); }, 1200); }
      },
      /* 八音盒：点一下放一首（12 首里随机，避开上一首），再点停下。
         2026-11-18 重写。旧版是写死的 8 个音（C-D-E-G-A-G-E-D，3.6 秒），每次点都新建一个
         AudioContext —— 连点两下会同时响两遍、也越来越响，而且停不下来，只能等它自己结束。
         现在只有 window.MusicBox 一个实例：再点就是停，曲库和合成都在 /musicbox.js。 */
      box: function(){
        var MB = window.MusicBox;
        if (!MB){ actToast('这台设备放不出声音'); return; }
        if (MB.isPlaying()){ MB.stop(); actToast('停下了'); return; }
        var r = MB.random();
        if (!r){ actToast('这台设备放不出声音'); return; }
        actToast('《' + r.name + '》· 约 ' + Math.round(r.secs) + ' 秒 · 再点一下停止', 'ok');
      }
    };

    /* 试用提示（2026-11-18）：当前形象还在 3 天试用里，就在「换个形象」下面写还剩多久。
       只写试用中的——免费默认形象、已领取的都不写（窗口本来就窄，别塞废话）。 */
    function syncTrialLine(){
      if (!trialEl) return;
      var at = Number(localTrials[curSkin]) || 0;
      var own = readOwned();
      var left = at - Date.now();
      if (!at || left <= 0 || (own && own.indexOf(curSkin) >= 0) || curSkin === DEFAULT_SKIN){
        trialEl.hidden = true;
        trialEl.innerHTML = '';
        return;
      }
      trialEl.hidden = false;
      trialEl.innerHTML = '试用中 · 还剩 <b>' + trialLeftText(curSkin) + '</b> · 看一支广告就能一直留着';
    }

    function applySkin(id, remember){
      if (M[id] && M[id].seasonal && (!window.isMascotInSeason || !window.isMascotInSeason(id))) id = DEFAULT_SKIN;
      if (!M[id]) id = M[DEFAULT_SKIN] ? DEFAULT_SKIN : Object.keys(M)[0];
      if (!M[id]) return;                       // mascots.js 没加载出来：保持 HTML 里的兜底机器人
      curSkin = id;
      var skin = M[id];
      if (figure) figure.innerHTML = skin.svg;
      if (avatar) avatar.innerHTML = skin.svg;
      if (msgEl && skin.msg) msgEl.textContent = skin.msg;
      if (bubbleEl && skin.bubble) bubbleEl.textContent = skin.bubble;
      updateBotBubble();
      if (skinNameEl) skinNameEl.textContent = skin.name;   // 入口右侧显示当前名字
      bot.setAttribute('aria-label', '打开小住客（' + skin.name + '）');
      refreshAct();                                            // 拿手事跟着形象换
      syncJarBadge();                                          // ✦ 角标只该亮在星星罐上，换形象时重新判一次
      syncTrialLine();                                         // 试用中的形象补一句还剩多久
      if (remember){ try { localStorage.setItem(SKIN_KEY, id); } catch(e){} }
      bindEyes();
      if (remember && !reduce){
        bot.classList.remove('bot-hi'); void bot.offsetWidth; bot.classList.add('bot-hi');
        setTimeout(function(){ bot.classList.remove('bot-hi'); }, 620);
      }
    }

    function readSkin(){
      try { return localStorage.getItem(SKIN_KEY) || ''; } catch(e){ return ''; }
    }
    // 领到哪几个：缓存（可能为 null＝这台设备还没问过服务端）
    function readOwned(){
      try {
        var v = JSON.parse(localStorage.getItem(OWNED_KEY) || 'null');
        return Array.isArray(v) ? v : null;
      } catch(e){ return null; }
    }
    function ownedHas(id, owned){
      if (id === DEFAULT_SKIN || (M[id] && M[id].free)) return true;
      if (M[id] && M[id].seasonal && (!window.isMascotInSeason || !window.isMascotInSeason(id))) return false;
      if (owned && owned.indexOf(id) >= 0) return true;
      return trialLeft(id) > 0;             // 试用期内跟领到的一个待遇（2026-11-18）
    }

    /* 试用账本。登录了以 /api/mascots/state 的 trials 为准（换设备接着算），
       游客只能记本机——清了缓存就没了，这是「不登录也能试」的代价。 */
    var localTrials = readTrials();
    function readTrials(){
      try {
        var v = JSON.parse(localStorage.getItem(TRIAL_KEY) || 'null');
        return (v && typeof v === 'object') ? v : {};
      } catch(e){ return {}; }
    }
    function trialLeft(id){
      var at = Number(localTrials[id]) || 0;
      return at > Date.now() ? at - Date.now() : 0;
    }
    function trialLeftText(id){
      var ms = trialLeft(id);
      if (!ms) return '已到期';
      var h = Math.floor(ms / 3600000);
      if (h >= 24) return Math.floor(h / 24) + ' 天 ' + (h % 24) + ' 小时';
      if (h >= 1) return h + ' 小时';
      return Math.max(1, Math.floor(ms / 60000)) + ' 分钟';
    }
    /* 试用到期说一句（每个形象只说一次）：只在这个形象确实试过、现在又过期时才念，
       免得换设备/清缓存那种「本来就没试过」的情况也被念一句。 */
    function noteTrialEnd(id){
      var at = Number(localTrials[id]) || 0;
      if (!id || !at || at > Date.now()) return;
      var shown = [];
      try { shown = (localStorage.getItem(TRIAL_NOTICE) || '').split(',').filter(Boolean); } catch(e){}
      if (shown.indexOf(id) >= 0) return;
      shown.push(id);
      try { localStorage.setItem(TRIAL_NOTICE, shown.join(',')); } catch(e){}
      var nm = (M[id] && M[id].name) || '这个形象';
      if (typeof actToast === 'function'){
        actToast('「' + nm + '」的 3 天试用到期了，去「换个形象」看一支广告就能一直留着', 'ok');
      }
    }

    /* 游客试了一半再登录：本机还留着没到期的试用，按它原本的开始时间补录到账号上，
       接着剩下的钟点走（服务端会把 since 夹在 72 小时内，报「刚点」也拿不到更多）。
       一个形象只补一次——账号上已经有记录时接口直接回原到期时间。 */
    function pendingGuestTrials(local){
      var out = [], now = Date.now();
      Object.keys(local || {}).forEach(function(id){
        if (!M[id] || id === DEFAULT_SKIN) return;
        var at = Number(local[id]) || 0;
        if (at <= now) return;                        // 已经到期的不用补
        if ((Number(localTrials[id]) || 0) > 0) return; // 账号上已经有记录（哪怕过期）就不动
        out.push(id);
      });
      return out;
    }
    function runGuestMigrate(ids, local){
      ids.forEach(function(id){
        fetch('/api/mascots/trial', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: id, since: (Number(local[id]) || 0) - TRIAL_MS })
        })
          .then(function(r){ return r.json(); })
          .then(function(d){
            if (!d || !d.trials) return;
            localTrials = d.trials;
            try { localStorage.setItem(TRIAL_KEY, JSON.stringify(localTrials)); } catch(e){}
            // 补上了就把形象换回去；没补上（这个形象账号上早用过了）就回机器人并说明
            if (ownedHas(id, readOwned())) applySkin(id, false);
            else if (!ownedHas(curSkin, readOwned())){ noteTrialEnd(curSkin); applySkin(DEFAULT_SKIN, true); }
            syncTrialLine();
          })
          .catch(function(){});
      });
    }

    var bootSkin = readSkin();
    // 节日限时自动换肤（2026-12-16 起三档）：自动期与 head 里节日主题的自动期一致，不写 dm_mascot，
    // 节后自然回到用户自己选的形象。圣诞松树（12/24–26）2026-12-24 站长反馈后下线，不再自动换上；
    // 烟花（元旦）12/31–1/3、醒狮（新春）2/4–2/20。
    var _fAuto = new Date(), _fAutoMd = (_fAuto.getMonth() + 1) * 100 + _fAuto.getDate();
    var _fAutoIn = function (a, b) { return a <= b ? (_fAutoMd >= a && _fAutoMd <= b) : (_fAutoMd >= a || _fAutoMd <= b); };
    if (_fAutoIn(1231, 103)) bootSkin = 'firework';
    else if (_fAutoIn(204, 220)) bootSkin = 'lion';
    var bootOwned = readOwned();
    /* 本地存着的形象先用着——只有「缓存明确说这个不归我」时才一开始就落到默认形象上，
       免得先闪一下别人的形象。缓存是空的（新设备）就先信本地，接口回来再校正。 */
    var bootOk = M[bootSkin] && ownedHas(bootSkin, bootOwned);
    applySkin(bootOk ? bootSkin : DEFAULT_SKIN, false);
    // 开机就落在默认形象上：如果是因为试用到期，说明一句（每个形象只说一次）
    if (M[bootSkin] && bootSkin !== DEFAULT_SKIN && !bootOk) noteTrialEnd(bootSkin);
    /* 形象要「领了才能用」（2026-11-17）：只要本地存的不是默认形象，就问一次服务端对不对得上。
       对不上（换设备、清过缓存、别人的旧记录）就退回机器人并把本地记录改掉。
       同一个响应顺手把「我领了哪几个」和「哪几个还在试用」缓存下来，给 pageshow 用。 */
    if (M[bootSkin] && bootSkin !== DEFAULT_SKIN){
      fetch('/api/mascots/state', { credentials: 'same-origin' })
        .then(function(r){ return r.json(); })
        .then(function(s){
          var owned = (s && Array.isArray(s.owned)) ? s.owned : [];
          try { localStorage.setItem(OWNED_KEY, JSON.stringify(owned)); } catch(e){}
          /* 试用账本：登录了换成服务端那本（换设备也接着算）；游客没有账号，继续用本机那份。
             换之前先把本机那本留一份——游客试了两天再登录的，得按原开始时间补录到账号上。 */
          var guest = localTrials;
          var pending = [];
          if (s && s.loggedIn && s.trials && typeof s.trials === 'object'){
            localTrials = s.trials;
            try { localStorage.setItem(TRIAL_KEY, JSON.stringify(localTrials)); } catch(e){}
            pending = pendingGuestTrials(guest);
          }
          // 现在能用、或正等着补录（补完就能用）的，都不该退回机器人
          var usable = ownedHas(bootSkin, owned) || pending.indexOf(bootSkin) >= 0;
          if (!usable){
            noteTrialEnd(bootSkin);
            applySkin(DEFAULT_SKIN, true);
            return;
          }
          // 首屏只按本机账本画，可能是「本机没记、服务端说还在试用」——这时要把它换回来
          if (!bootOk) applySkin(bootSkin, false);
          syncTrialLine();
          if (pending.length) runGuestMigrate(pending, guest);
        })
        .catch(function(){
          if (!ownedHas(bootSkin, readOwned())) applySkin(DEFAULT_SKIN, true);
        });
    }
    // 从 /mascots 挑完返回：bfcache 恢复的页面不会再执行一遍上面的初始化，这里补一次
    window.addEventListener('pageshow', function(){
      var s = readSkin();
      if (s && s !== curSkin && M[s] && ownedHas(s, readOwned())) applySkin(s, false);
    });

    // 旧版「窗口里挑形象」的 skinGrid 网格已随独立页 /mascots 下线。
    // 注意：这里曾残留两段引用未定义 skinGrid 的死代码，ReferenceError 会中断
    // 整个 IIFE——机器人挥手、开关窗口、靠边停靠全部失效（2026-11-09 清掉）。

    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    var waveTimer = null;
    function wave(ms){
      clearTimeout(waveTimer);
      bot.classList.remove('bot-wave'); void bot.offsetWidth;
      bot.classList.add('bot-wave');
      waveTimer = setTimeout(function(){ bot.classList.remove('bot-wave'); }, ms || 1800);
    }
    function setPanel(open){
      panel.classList.toggle('open', open);
      panel.setAttribute('aria-hidden', open ? 'false' : 'true');
      /* aria-hidden 容器里仍有可聚焦按钮：同步 inert，关闭时 Tab 不再钻进看不见的窗口 */
      if (open) panel.removeAttribute('inert'); else panel.setAttribute('inert', '');
      bot.setAttribute('aria-expanded', open ? 'true' : 'false');
      bot.closest('.bot-wrap').classList.toggle('panel-open', open);
      if (open){ bot.classList.remove('bot-hi'); void bot.offsetWidth; bot.classList.add('bot-hi'); wave(1600); }
      bot.classList.remove('bot-talk');
    }
    /* 落笔成画（2026-11-23）：app.js 开纸面时顺手把窗口收起来，别让面板浮在宣纸上 */
    window.closeBotPanel = function(){ if (panel.classList.contains('open')) setPanel(false); };
    function toggle(){
      setPanel(!panel.classList.contains('open'));
    }

    /* 长时间没人理就靠边站（2026-11-07）：30s 没碰机器人且窗口关着，
       容器加 bot-docked 滑到右缘只露一条边（样式在 style.css）；
       悬停 / 点一下耳朵就滑回来。窗口开着时不停靠（关掉后最迟 10s 再靠）。
       H5（手机端）：默认直接趴在墙角，点一下才滑出来——
       第一脚只把机器人叫出来（不开聊天窗），再点才弹窗（wasDocked 在 pointerdown 记账）。
       手机没有悬停，不挂 pointerenter，全走点击路径；
       切走标签页再回来：手机继续趴着，桌面重新计时。 */
    var wrap = bot.closest('.bot-wrap');
    var idleTimer = null;
    var isMobile = window.matchMedia && window.matchMedia('(max-width: 640px)').matches;
    var wasDocked = false;

    /* 常驻（2026-11-18）：面板标题栏的图钉。开着时小住客一直站在右下角，
       30s 靠边站不再生效（dock() 直接短路）；默认不常驻，偏好存本地
       （跟形象一样是设备级偏好，不进服务端账号）。
       关掉常驻不做任何「立刻靠边」，只把 30s 计时重新走一遍，给人反应时间。 */
    var PIN_KEY = 'dm_bot_pin';
    var pinned = false;
    var pinBtn = document.getElementById('botPanelPin');
    try { pinned = localStorage.getItem(PIN_KEY) === '1'; } catch (e) {}
    function syncPin(){
      if (!pinBtn) return;
      pinBtn.classList.toggle('on', pinned);
      pinBtn.setAttribute('aria-pressed', pinned ? 'true' : 'false');
      pinBtn.setAttribute('aria-label', pinned ? '取消常驻' : '常驻右下角');
      pinBtn.title = pinned ? '已常驻：小住客会一直留在右下角（再点一下取消）'
                            : '常驻：让小住客一直站在右下角，不再自动靠边';
    }
    if (pinBtn) pinBtn.addEventListener('click', function(e){
      e.stopPropagation();
      pinned = !pinned;
      try { localStorage.setItem(PIN_KEY, pinned ? '1' : '0'); } catch (err) {}
      syncPin();
      if (pinned){
        wrap.classList.remove('bot-docked');
        clearTimeout(idleTimer);
        actToast('小住客常驻右下角了，不会再来靠边站', 'ok');
      } else {
        actToast('已取消常驻，30 秒没人理会继续靠边站');
      }
    });
    syncPin();

    function dock(){
      if (pinned) return;                       // 常驻：永不靠边
      if (panel.classList.contains('open')){ idleTimer = setTimeout(dock, 10000); return; }
      wrap.classList.add('bot-docked');
    }
    function wake(){
      clearTimeout(idleTimer);
      wrap.classList.remove('bot-docked');
      if (!pinned) idleTimer = setTimeout(dock, 30000);
    }

    bot.addEventListener('click', function(e){
      e.stopPropagation();
      /* 手机端趴在墙角时，第一下只把机器人点出来，别顺手把聊天窗也弹了 */
      if (isMobile && wasDocked){ wake(); return; }
      /* 桌面端靠边站时点一下先滑回来再开窗，否则窗口跟着停靠位移跑到屏幕外 */
      if (wrap.classList.contains('bot-docked')) wake();
      toggle();
    });
    bot.addEventListener('keydown', function(e){
      if (e.key === 'Enter' || e.key === ' '){ e.preventDefault(); toggle(); }
    });
    document.getElementById('botPanelClose').addEventListener('click', function(){ setPanel(false); });

    /* 形象专属动作：会跳走 / 开别的界面的先把面板收起来；
       留在面板里玩的（放音乐）不关，不然连反应都看不见；
       dev:true 的（功能开发中）给一句人话就停，不进分发 */
    if (actBtn) actBtn.addEventListener('click', function(e){
      e.stopPropagation();
      var id = curSkin || DEFAULT_SKIN;
      var a = M[id] && M[id].act;
      if (!a) return;
      if (a.dev){ actToast('「' + M[id].name + '」的拿手事还在开发中，先试试灯火、星星罐或八音盒'); return; }
      if (id !== 'box') setPanel(false);
      try { ACTS[id] && ACTS[id](); }
      catch (err){ actToast('这一步没走通，换条路试试'); }
    });
    /* 带我找作品（2026-11-14）：面板里的第二扇门，通向第一屏那颗「说不清叫什么」的找找弹层。
       只借门，不重写逻辑：openFindBot 在 app.js 里，同页同步加载，点下去时一定就位；
       万一没就位（脚本还没到），退回去点第一屏那颗胶囊，行为一样。
       为什么不干脆让它变成对话：找找是一次性检索、宁空勿糊弄，当聊天窗用只会先崩口碑。 */
    var findBtn = document.getElementById('botFind');
    if (findBtn) findBtn.addEventListener('click', function(e){
      e.stopPropagation();
      setPanel(false);
      setTimeout(function(){
        if (typeof window.openFindBot === 'function') { window.openFindBot(''); return; }
        var hero = document.getElementById('heroFindBtn');
        if (hero) hero.click();
      }, 180);
    });
    /* 八音盒（2026-11-18）：状态一变就把按钮文案改成「放音乐 / 停下」。
       MusicBox 在 /musicbox.js 里，脚本同步加载，这里一定拿得到。 */
    if (window.MusicBox){
      window.MusicBox.onChange = function(){
        if (curSkin === 'box') refreshAct();
        markPlaying();
      };
    }

    /* 自己生成一曲（2026-11-18）：只存种子，不存音频。
       生成规则在 musicbox.js，同一个种子 + 同一组参数必然长出同一首，
       所以「分享」= 把这串字符给朋友，他粘回来听到的是一模一样的一首。
       没有服务端、没有作品库：它是一件玩具，不做成内容。 */
    /* 2026-11-30：弹窗 DOM 改成 template 按需克隆后，原生 getElementById 摸不到模板里的
       八音盒弹窗（只有 app.js 的 $ 会把模板挂进文档）。不先克隆，下面这一串按钮全是 null，
       点「挑一首 / 自己生成」就只收起面板、不开弹窗，看着像没反应。 */
    if (typeof $ === 'function') $('musicModal');
    var genBtn      = document.getElementById('botGen');
    var musicModal  = document.getElementById('musicModal');
    var musicListEl = document.getElementById('musicList');
    var musicSeedEl = document.getElementById('musicSeed');
    var musicSeedIn = document.getElementById('musicSeedIn');
    var musicBpmEl  = document.getElementById('musicBpm');
    var musicBpmV   = document.getElementById('musicBpmV');
    var musicRecentEl = document.getElementById('musicRecent');
    var lastSeed    = '';

    function musicOpts(){
      var moodEl = document.getElementById('musicMood');
      var denEl  = document.getElementById('musicDensity');
      var barEl  = document.getElementById('musicBars');
      return {
        mood:    (moodEl && moodEl.value) || 'night',
        bpm:     Number(musicBpmEl && musicBpmEl.value) || 84,
        density: (denEl && denEl.value) || 'mid',
        bars:    Number(barEl && barEl.value) || 16
      };
    }

    /* 曲目单：三组，改了 musicbox.js 的曲库这里不用动 */
    function renderMusicList(){
      var MB = window.MusicBox;
      if (!musicListEl || !MB || !MB.listAll) return;
      musicListEl.innerHTML = MB.listAll().map(function(g){
        return '<div class="ml-group"><span class="ml-t">' + g.t + '</span>'
          + g.items.map(function(it){
              return '<button type="button" class="ml-chip" data-id="' + it.id + '" title="点一下听这首">'
                   + it.name + '<i>' + Math.round(it.secs) + 's</i></button>';
            }).join('')
          + '</div>';
      }).join('');
      markPlaying();
    }
    /* 正在放的那首亮起来；换曲时旧的自己灭掉 */
    function markPlaying(){
      var MB = window.MusicBox;
      if (!musicListEl || !MB) return;
      var st = MB.state();
      var chips = musicListEl.querySelectorAll('.ml-chip');
      for (var i = 0; i < chips.length; i++){
        if (st.playing && chips[i].getAttribute('data-id') === st.id) chips[i].classList.add('on');
        else chips[i].classList.remove('on');
      }
    }
    if (musicListEl) musicListEl.addEventListener('click', function(e){
      var chip = e.target.closest('.ml-chip');
      if (!chip) return;
      var MB = window.MusicBox;
      if (!MB) return;
      var id = chip.getAttribute('data-id');
      var st = MB.state();
      if (st.playing && st.id === id){ MB.stop(); return; }   // 点正在放的那首 = 停
      MB.play(id);
      if (musicSeedEl) musicSeedEl.hidden = true;
    });

    /* 最近生成过：只存种子。种子自带四个参数，所以点回来是原样那一首 */
    var RECENT_KEY = 'dm_music_recent', RECENT_MAX = 8;
    function readRecent(){
      try {
        var a = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
        return Object.prototype.toString.call(a) === '[object Array]' ? a : [];
      } catch (e){ return []; }
    }
    function renderRecent(){
      if (!musicRecentEl) return;
      var a = readRecent();
      if (!a.length){ musicRecentEl.hidden = true; return; }
      musicRecentEl.hidden = false;
      musicRecentEl.innerHTML = '<span class="mr-t">最近生成过</span>' + a.map(function(x){
        return '<button type="button" class="mr-chip" data-seed="' + x.seed + '" title="种子 ' + x.seed + '">'
             + x.name + '<i>' + x.secs + 's</i></button>';
      }).join('');
    }
    function pushRecent(r){
      if (!r || !r.seed) return;
      var a = readRecent().filter(function(x){ return x && x.seed !== r.seed; });
      a.unshift({ seed:r.seed, name:r.name, secs:Math.round(r.secs) });
      try { localStorage.setItem(RECENT_KEY, JSON.stringify(a.slice(0, RECENT_MAX))); } catch (e) {}
      renderRecent();
    }
    if (musicRecentEl) musicRecentEl.addEventListener('click', function(e){
      var chip = e.target.closest('.mr-chip');
      if (!chip) return;
      var MB = window.MusicBox;
      if (!MB) return;
      var r = MB.playSeed(chip.getAttribute('data-seed'));
      if (r) showSeed(r);
    });

    function showSeed(r){
      lastSeed = (r && r.seed) || '';
      if (!musicSeedEl) return;
      if (!lastSeed){ musicSeedEl.hidden = true; return; }
      musicSeedEl.hidden = false;
      musicSeedEl.innerHTML = '《' + r.name + '》· 约 ' + Math.round(r.secs) + ' 秒 · 种子 <b>' + r.seed + '</b>'
        + '<i>点这行复制，给谁都是同一首</i>';
    }

    function doGenerate(seed){
      var MB = window.MusicBox;
      if (!MB){ actToast('这台设备放不出声音'); return; }
      var o = musicOpts();
      if (seed) o.seed = seed;
      var r = MB.generate(o);
      if (!r){ actToast('这台设备放不出声音'); return; }
      showSeed(r);
      pushRecent(r);
      markPlaying();
    }
    if (genBtn) genBtn.addEventListener('click', function(e){
      e.stopPropagation();
      setPanel(false);
      if (musicModal) musicModal.style.display = 'flex';
      if (musicBpmV && musicBpmEl) musicBpmV.textContent = musicBpmEl.value + ' BPM';
      renderMusicList();
      renderRecent();
    });
    var closeMusicBtn = document.getElementById('closeMusic');
    if (closeMusicBtn) closeMusicBtn.addEventListener('click', function(){
      if (musicModal) musicModal.style.display = 'none';
    });
    if (musicBpmEl) musicBpmEl.addEventListener('input', function(){
      if (musicBpmV) musicBpmV.textContent = musicBpmEl.value + ' BPM';
    });
    var musicGoBtn = document.getElementById('musicGo');
    if (musicGoBtn) musicGoBtn.addEventListener('click', function(){ doGenerate(''); });
    var musicSeedGo = document.getElementById('musicSeedGo');
    if (musicSeedGo) musicSeedGo.addEventListener('click', function(){
      var s = (musicSeedIn && musicSeedIn.value || '').replace(/[^0-9a-zA-Z]/g, '').toUpperCase();
      if (!s){ actToast('先粘一串种子进来'); return; }
      doGenerate(s);
    });
    if (musicSeedIn) musicSeedIn.addEventListener('keydown', function(e){
      if (e.key === 'Enter'){ e.preventDefault(); if (musicSeedGo) musicSeedGo.click(); }
    });
    if (musicSeedEl) musicSeedEl.addEventListener('click', function(){
      if (!lastSeed) return;
      try {
        navigator.clipboard.writeText(lastSeed);
        actToast('种子已复制：' + lastSeed, 'ok');
      } catch (err){ actToast('种子：' + lastSeed); }
    });
    /* 点窗口里的功能项（装桌面/小程序/反馈都会开自己的界面），稍等片刻收起窗口；
       换形象那排不算，点完窗口要留着让人接着试 */
    panel.addEventListener('click', function(e){
      if (e.target.closest('button.install-fab, button.mini-fab, button.feedback-fab, button.bot-find')){
        setTimeout(function(){ setPanel(false); }, 200);
      }
    });
    document.addEventListener('click', function(e){
      if (panel.classList.contains('open') && !e.target.closest('.bot-wrap')) setPanel(false);
    });
    document.addEventListener('keydown', function(e){ if (e.key === 'Escape') setPanel(false); });

    bot.addEventListener('pointerdown', function(){ wasDocked = wrap.classList.contains('bot-docked'); });
    if (window.matchMedia && window.matchMedia('(hover: hover)').matches){
      bot.addEventListener('pointerenter', wake);
    }
    document.addEventListener('visibilitychange', function(){
      if (document.hidden) return;
      if (isMobile) dock(); else wake();
    });
    if (pinned){ wrap.classList.remove('bot-docked'); }   // 常驻：开屏就站直，手机也不趴墙角
    else if (isMobile) dock(); else wake();

    /* 进页面 2.2s 挥一次手打招呼（reduced-motion 不挥；手机默认趴墙角，挥了也看不见，跳过） */
    if (!reduce && !isMobile) setTimeout(function(){ wave(2000); }, 2200);

    /* ---------------- 在线心跳（2026-11-10 上线，2026-11-17 全量） ----------------
       60 秒一次轻心跳，只服务星星罐（登录用户人人有，beta 白名单已撤）：
       星星罐攒灯火（专属福利，领了星星罐形象才开始）：每在线 5 分钟攒 1 波（= 10 盏），
       一天 10 波（100 盏）封顶，罐攒满 6 波（60 盏）亮「快收我」。
       2026-11-18：站长要求下掉「在线满 5 分钟自动补签」，心跳不再碰签到，
       签到只在用户亲手点时发生（顶栏按钮 / 灯火形象的拿手事）。
       角标口径（2026-11-18 修）：✦ 只亮在**星星罐**头顶，别的形象不亮——收灯火只有星星罐
       的拿手事才做得到（refreshAct 里 curSkin === 'jar' 那段），挂在羽毛/月亮上就是个
       点开也收不了的死胡同。换到星星罐时 applySkin 会重新同步一次。 */
    var beatTimer = null;
    function beatOnce(){
      fetch('/api/mascot/beat', { method: 'POST', credentials: 'same-origin' })
        .then(function(r){ return r.ok ? r.json() : null; })
        .then(function(d){
          if (!d || !d.ok) return;
          updateJarUi(d.jar);
        })
        .catch(function(){});
    }
    /* 头顶那颗 ✦（2026-11-18）：只有当前形象是星星罐、且罐里有待收的灯火时才亮。
       为什么不再跟着所有形象亮：收灯火只写在星星罐的拿手事里（ACTS.jar），换成羽毛/月亮时
       点亮着 ✦、点开面板却是「接着写」，等于挂了个点进去收不了的提示。 */
    function syncJarBadge(){
      var on = curSkin === 'jar' && window.dmJarPending > 0;
      if (on){
        bot.classList.add('dm-jar-ready');
        bot.setAttribute('title', '星星罐攒了 ' + (window.dmJarPending * 10) + ' 盏灯火，点开小住客收一下');
      } else {
        bot.classList.remove('dm-jar-ready');
        if (bot.getAttribute('title') && bot.getAttribute('title').indexOf('星星罐') === 0) bot.removeAttribute('title');
      }
    }
    function updateJarUi(j){
      window.dmJarPending = (j && j.pending) || 0;
      window.dmJarDayDone = !!(j && j.dayDone);
      window.dmJarNextIn = (j && j.nextStarIn) || 0;
      syncJarBadge();                 // 角标跟形象绑着，这里只负责按最新存量重画
      if (curSkin === 'jar') refreshAct();
    }
    /* 收星动画：几颗 ✦ 从机器人头顶飘起来散掉（reduced-motion 不撒） */
    function jarStarFly(n){
      if (reduce) return;
      var r = bot.getBoundingClientRect();
      for (var i = 0; i < Math.min(n || 1, 5); i++){
        var s = document.createElement('span');
        s.className = 'jar-fly-star';
        s.setAttribute('aria-hidden', 'true');
        s.textContent = '✦';
        s.style.left = (r.left + r.width * (0.25 + Math.random() * 0.5)) + 'px';
        s.style.top = (r.top + 8) + 'px';
        s.style.setProperty('--jar-dx', ((Math.random() * 28 - 14) | 0) + 'px');
        s.style.animationDelay = (i * 0.12).toFixed(2) + 's';
        document.body.appendChild(s);
        (function(el){ setTimeout(function(){ el.remove(); }, 1500); })(s);
      }
    }
    if (!beatTimer){
      beatTimer = setInterval(beatOnce, 60000);
      setTimeout(beatOnce, 2500);   // 开场先拍一下：把罐子的存量状态拿回来（刷新后角标不丢）
    }

    /* 眼睛跟着鼠标看：按「形象→光标的单位方向」小幅平移眼睛，
       光标越近偏得越多，最远封顶 3 个单位（≈1.6px 渲染尺寸），只在小屏以上做。
       换形象后眼睛元素会换掉，bindEyes 在 applySkin 里重挂一次。 */
    var eyes = null;
    function bindEyes(){
      eyes = figure ? figure.querySelector('.bot-eyes, .lam-eyes') : null;
      if (eyes) eyes.style.transform = '';
    }
    if (!reduce && window.matchMedia && window.matchMedia('(min-width: 641px)').matches){
      var raf = null, mx = 0, my = 0;
      document.addEventListener('mousemove', function(e){
        if (!eyes) return;
        mx = e.clientX; my = e.clientY;
        if (raf) return;
        raf = requestAnimationFrame(function(){
          raf = null;
          if (!eyes) return;
          var r = bot.getBoundingClientRect();
          var dx = mx - (r.left + r.width / 2);
          var dy = my - (r.top + r.height * .42);
          var d = Math.sqrt(dx * dx + dy * dy) || 1;
          var k = Math.min(1, d / 220);
          eyes.style.transform = 'translate(' + (dx / d * 3 * k).toFixed(2) + 'px,' + (dy / d * 2.4 * k).toFixed(2) + 'px)';
        });
      }, { passive: true });
    }
    bindEyes();
  })();
  });
