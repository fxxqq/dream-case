/* 造梦橱窗 · 右下角小住客形象库（2026-11-08）
 *
 * 名字口径（2026-11-18 站长定）：这一群统称「橱窗里的小住客」，面板/无障碍里简称「小住客」；
 * 不再叫「小助手」（听着像客服工具人）。12 个形象是住在橱窗里的不同住客，各有各的拿手事。
 *
 * 为什么要单独一个文件：形象要能让用户自己换，切换时只换 <svg> 内容，
 * 悬浮 / 打招呼气泡 / 弹出的功能窗口 / 30 秒靠边站这些行为与形象无关，
 * 全部留在 index.html 的内联脚本 + style.css 里。
 *
 * 约定：
 *   - viewBox 统一 0 0 120 132（机器人是老图 0 0 120 126，也照旧兼容）
 *   - 每项 { name 短名（切换器里显示）, bubble 招呼气泡, msg 窗口里那句话, svg, free?, act? }
 *   - act: { label 面板里那件「拿手事」, labelOff 可选（熄灯这种开/关两态的另一个名字）,
 *     ico 图标名（见 icons.js）, hint 无障碍说明 }。动作逻辑在 index.html 的 runAct 里，
 *     这里只描述「它是谁、它会什么」，保持本文件纯数据（/mascots 页也读同一份）。
 *     动作都不排他：每件拿手事都对应站内本来就有的入口，形象只是更顺手的那个门。
 *   - 拿手事口径（2026-11-25）：四件是真能用的——灯火「每日签到」（纯手动，点一下才算；
 *     在线自动补签已按站长要求下掉，见 server.js 的 /api/mascot/beat）、
 *     梦蝶「签到多六成」（领到/试用中的账号，手动签到与看视频补签都按 ×1.6 发，连签档位不变）、
 *     星星罐「攒灯火」（专属福利：领到星星罐才开始攒，在线每 5 分钟 10 盏、一天 10 次共 100 盏）、
 *     八音盒「放音乐」；
 *     机器人保留「找件工具」（默认形象得有个能点的）；其余形象一律标「功能开发中」，
 *     点了只给一句提示。要恢复哪件，把它的 act 换回去、index.html 的 ACTS 补回分发即可。
 *   - 开放口径（2026-11-17 改）：全部形象都开放，但默认只有 free:true 的「机器人」白送，
 *     其余每个都要在 /mascots 看一支激励视频才领得到，领到手就记在账号上（服务端 share.json
 *     的 mascots 字段）。原来那套 beta 内测标记随这次一起撤掉了，服务器只认「领没领」。
 *     名单要和服务端 MASCOT_IDS 一致：加一项这里，server.js 那边也要加，否则领不了。
 *   - 通用动效类名：.m-float 悬浮 / .m-shadow 影子 / .m-eye 眨眼
 *   - 皮肤私有类名前缀：lam- 灯火、jar- 星星罐、moo- 月亮、bf- 梦蝶、door- 小门、quill- 羽毛笔、
 *     bt- 纸船、cl- 云枕、lt- 梦信、mb- 八音盒、ct- 梦猫、xt- 圣诞松树、fw- 烟花、cn- 醒狮
 *   - 节日期限形象（2026-12-16）：标 seasonal:'christmas'|'yuandan'|'chunjie' + free:true，
 *     窗口表在 window.MASCOT_SEASONS，不写 localStorage，到季自动换上、节后自动退回原形象
 *   - 加新形象只要在这里加一项，切换器会自动多出一格（顺序＝这个对象的键顺序）
 */
/* 「功能开发中」的统一占位（2026-11-17）：dev:true 让首页面板点了只给一句提示，
   不进动作分发；/mascots 页只读 label，也会照着标。要恢复哪件，换回它自己的 act
   （旧文案看 git 历史即可），index.html 的 ACTS 再补回分发。 */
var DEV_ACT = { label: '功能开发中', ico: 'clock', dev: true, hint: '这个形象的拿手事还在开发，先试试别的' };
/* 前端隐藏（2026-11-23 站长口径）：moon/door/quill/boat/cloud/letter/cat 这 7 个的功能还没想好，
   先不在 /mascots 列表里展示。hidden:true 只管前端展示——数据本身、服务端 MASCOT_IDS、
   已领取/试用中的账号记录都保留（正用着的形象照常显示，只是不摆进列表）；
   功能想好了把对应项的 hidden:true 删掉就回来了，别删整段数据。 */
/* 限时形象的节日窗口（2026-12-16 扩展为三档）：按访客本地日期判断，不写 localStorage，
   窗口一过 isMascotInSeason 自动变 false，形象退回用户原来那只。
   圣诞窗口 2026-12-24 站长反馈后下线（xmasTree 数据保留但无窗口，自动/手动都不再出现）；
   元旦 12/31–1/3（跨年窗口按「跨月」判断：md>=a 或 md<=b）、新春 2/4–2/20
   （2027 除夕 2/5、正月十五 2/20）。新增节日只往这里加一行，再把形象挂到对应 seasonal 上。 */
window.MASCOT_SEASONS = {
  yuandan:   { from: [12, 31], to: [1, 3] },
  chunjie:   { from: [2, 4],  to: [2, 20] }
};
window.mascotSeasonNow = function () {
  var now = new Date(), md = (now.getMonth() + 1) * 100 + now.getDate();
  var keys = Object.keys(window.MASCOT_SEASONS || {});
  for (var i = 0; i < keys.length; i++) {
    var s = window.MASCOT_SEASONS[keys[i]];
    var a = s.from[0] * 100 + s.from[1], b = s.to[0] * 100 + s.to[1];
    if (a <= b ? (md >= a && md <= b) : (md >= a || md <= b)) return keys[i];
  }
  return '';
};
window.isMascotInSeason = function (id) {
  var m = window.MASCOTS && window.MASCOTS[id];
  if (!m || !m.seasonal) return true;
  return window.mascotSeasonNow() === m.seasonal;
};
window.MASCOTS = {

  /* 圣诞松树（2026-12-16）：原圣诞期限时形象，2026-12-24 站长反馈后下线；
     数据保留（服务端已领账号记录不动），因 MASCOT_SEASONS 无 christmas 窗口，列表隐藏、开机不再自动换上。 */
  xmasTree: {
    name: '圣诞松树',
    free: true,
    seasonal: 'christmas',
    act: { label: '圣诞模式', ico: 'sparkle', hint: '切换圣诞外观，12 月 24–26 日自动开启' },
    bubble: '圣诞快乐，灯火为你亮着',
    msg: '圣诞期间我会换上这身松树。愿你今年的努力，都长出一点新芽。',
    svg: `<svg class="bot-svg" viewBox="0 0 120 132" aria-hidden="true">
  <defs>
    <linearGradient id="xtB" x1="0" y1="0" x2=".3" y2="1"><stop offset="0" stop-color="#278566"/><stop offset="1" stop-color="#155c43"/></linearGradient>
    <radialGradient id="xtG"><stop offset="0" stop-color="#fff3b0" stop-opacity=".95"/><stop offset="1" stop-color="#f3c969" stop-opacity="0"/></radialGradient>
  </defs>
  <ellipse class="m-shadow" cx="60" cy="126" rx="23" ry="4" fill="rgba(31,122,90,.16)"/>
  <g class="m-float">
    <rect x="54" y="105" width="12" height="17" rx="3" fill="#8a5a3b"/>
    <path d="M60 17 82 54H70l20 29H74l19 25H17l19-25H26l20-29H38Z" fill="url(#xtB)"/>
    <path d="M60 17 49 54h11l-9 29h18l-9 25h18L69 83h9L60 54h11Z" fill="#3a9676" opacity=".55"/>
    <path d="m60 7 2.3 4.7L67 14l-4.7 2.3L60 21l-2.3-4.7L53 14l4.7-2.3Z" fill="#e2bd67"/>
    <g class="xt-light" style="animation-delay:0s"><circle cx="60" cy="38" r="8" fill="url(#xtG)"/><circle cx="60" cy="38" r="2.8" fill="#ffe6a0"/></g>
    <g class="xt-light" style="animation-delay:.8s"><circle cx="45" cy="65" r="7" fill="url(#xtG)"/><circle cx="45" cy="65" r="2.5" fill="#e7a3a0"/></g>
    <g class="xt-light" style="animation-delay:1.6s"><circle cx="74" cy="72" r="8" fill="url(#xtG)"/><circle cx="74" cy="72" r="2.8" fill="#ffe6a0"/></g>
    <g class="xt-light" style="animation-delay:2.4s"><circle cx="52" cy="94" r="7" fill="url(#xtG)"/><circle cx="52" cy="94" r="2.5" fill="#e7a3a0"/></g>
    <g class="xt-light" style="animation-delay:3s"><circle cx="78" cy="98" r="6" fill="url(#xtG)"/><circle cx="78" cy="98" r="2.2" fill="#ffe6a0"/></g>
  </g>
</svg>`
  },


  /* 元旦·烟花（2026-12-16）：元旦期限时形象，12/31–1/3 自动出现，节后自动退回原形象。
     2026-12-16 站长反馈旧版直筒像杯子：改为上宽下尖的斜纹圆锥礼花筒＋深色筒口，筒口喷出
     金/玫红/靛蓝三条卷曲彩带与纸屑；星火只做柔闪不频闪。 */
  firework: {
    name: '烟花',
    free: true,
    seasonal: 'yuandan',
    act: { label: '元旦模式', ico: 'sparkle', hint: '换上新年的启新金外观，12 月 31 日–1 月 3 日自动开启' },
    bubble: '新年好，一起放朵烟花',
    msg: '跨年这几天我会换上一身烟花。旧的一年辛苦了，新的一年慢慢来。',
    svg: `<svg class="bot-svg" viewBox="0 0 120 132" aria-hidden="true">
  <defs>
    <linearGradient id="fwC" x1=".15" y1="0" x2=".85" y2="1"><stop offset="0" stop-color="#ffe392"/><stop offset=".5" stop-color="#f3b84a"/><stop offset="1" stop-color="#dd9a2b"/></linearGradient>
    <linearGradient id="fwIn" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#35190b"/><stop offset="1" stop-color="#6b3a16"/></linearGradient>
    <clipPath id="fwClip"><path d="M38.5 77 58.5 122.2Q60 124.8 61.5 122.2L81.5 77Z"/></clipPath>
  </defs>
  <ellipse class="m-shadow" cx="60" cy="126" rx="21" ry="4" fill="rgba(38,48,94,.14)"/>
  <g class="m-float">
    <g class="fw-rock">
      <path d="M38.5 77 58.5 122.2Q60 124.8 61.5 122.2L81.5 77Z" fill="url(#fwC)"/>
      <g clip-path="url(#fwClip)" fill="none" stroke="#d8483b" stroke-width="5.6">
        <path d="M20 53 100 105M20 64 100 116M20 75 100 127M20 86 100 138M20 97 100 149M20 108 100 160"/>
      </g>
      <ellipse cx="60" cy="99" rx="12" ry="8.6" fill="#fff1c9" opacity=".92"/>
      <ellipse class="m-eye" cx="54" cy="96.5" rx="2.1" ry="2.7" fill="#6a3d0c"/>
      <ellipse class="m-eye" cx="66" cy="96.5" rx="2.1" ry="2.7" fill="#6a3d0c"/>
      <ellipse cx="52" cy="101.6" rx="2.4" ry="1.4" fill="#e2604f" opacity=".55"/>
      <ellipse cx="68" cy="101.6" rx="2.4" ry="1.4" fill="#e2604f" opacity=".55"/>
      <path d="M56.6 102.2c1.9 2 4.9 2 6.8 0" stroke="#6a3d0c" stroke-width="1.6" fill="none" stroke-linecap="round" opacity=".85"/>
      <ellipse cx="60" cy="77" rx="21.5" ry="7.5" fill="#f6cf6e" stroke="#c98a22" stroke-width="1.3"/>
      <ellipse cx="60" cy="76.6" rx="16.8" ry="5.2" fill="url(#fwIn)"/>
      <circle cx="51.5" cy="77.6" r="1.9" fill="#e0564a"/>
      <circle cx="59" cy="79" r="1.8" fill="#f0b23c"/>
      <circle cx="67.5" cy="77.2" r="1.8" fill="#5b6bb0"/>
      <g class="fw-burst">
        <g fill="none" stroke-linecap="round">
          <path d="M46 76 C 38 66 24 68 22 56 C 20 46 32 44 34 34 C 36 26 28 24 24 30" stroke="#e0564a" stroke-width="3.2"/>
          <path d="M74 76 C 82 66 96 68 98 56 C 100 46 88 44 86 34 C 84 26 92 24 96 30" stroke="#4a5a9c" stroke-width="3.2"/>
          <path d="M60 74 C 57 62 66 56 62 46 C 59 38 66 32 64 24" stroke="#e8a733" stroke-width="3"/>
        </g>
        <g>
          <rect x="-2.1" y="-3" width="4.2" height="6" rx="1" fill="#e0564a" transform="translate(12 64) rotate(-28)"/>
          <rect x="-2.1" y="-3" width="4.2" height="6" rx="1" fill="#f0b23c" transform="translate(11 42) rotate(22)"/>
          <rect x="-2.1" y="-3" width="4.2" height="6" rx="1" fill="#4a5a9c" transform="translate(22 16) rotate(-22)"/>
          <rect x="-2.1" y="-3" width="4.2" height="6" rx="1" fill="#e0564a" transform="translate(38 12) rotate(32)"/>
          <rect x="-2.1" y="-3" width="4.2" height="6" rx="1" fill="#f0b23c" transform="translate(82 12) rotate(-24)"/>
          <rect x="-2.1" y="-3" width="4.2" height="6" rx="1" fill="#4a5a9c" transform="translate(100 16) rotate(26)"/>
          <rect x="-2.1" y="-3" width="4.2" height="6" rx="1" fill="#f0b23c" transform="translate(106 42) rotate(14)"/>
          <rect x="-2.1" y="-3" width="4.2" height="6" rx="1" fill="#e0564a" transform="translate(106 64) rotate(-26)"/>
          <rect x="-2.1" y="-3" width="4.2" height="6" rx="1" fill="#4a5a9c" transform="translate(46 52) rotate(38)"/>
          <rect x="-2.1" y="-3" width="4.2" height="6" rx="1" fill="#f0b23c" transform="translate(76 54) rotate(-34)"/>
          <circle cx="33" cy="64" r="1.8" fill="#4a5a9c"/>
          <circle cx="88" cy="64" r="1.8" fill="#e0564a"/>
          <circle cx="60" cy="58" r="1.8" fill="#e0564a"/>
          <circle cx="30" cy="28" r="1.8" fill="#f0b23c"/>
          <circle cx="92" cy="44" r="1.6" fill="#4a5a9c"/>
        </g>
        <g class="fw-spark" style="animation-delay:0s"><g transform="translate(60 12) scale(1.15)"><path d="M0-5.4c.95 4.4.95 4.4 5.4 5.4-4.45 1-4.45 1-5.4 5.4-.95-4.4-.95-4.4-5.4-5.4 4.45-1 4.45-1 5.4-5.4z" fill="#f0b23c"/></g></g>
        <g class="fw-spark" style="animation-delay:.6s"><g transform="translate(90 26) scale(.85)"><path d="M0-5c.9 4.1.9 4.1 5 5-4.1.9-4.1.9-5 5-.9-4.1-.9-4.1-5-5 4.1-.9 4.1-.9 5-5z" fill="#e0564a"/></g></g>
        <g class="fw-spark" style="animation-delay:1.2s"><g transform="translate(28 18) scale(.8)"><path d="M0-4.6c.82 3.8.82 3.8 4.6 4.6-3.78.8-3.78.8-4.6 4.6-.82-3.8-.82-3.8-4.6-4.6 3.78-.8 3.78-.8 4.6-4.6z" fill="#4a5a9c"/></g></g>
        <g class="fw-spark" style="animation-delay:1.8s"><g transform="translate(104 52) scale(.7)"><path d="M0-5c.9 4.1.9 4.1 5 5-4.1.9-4.1.9-5 5-.9-4.1-.9-4.1-5-5 4.1-.9 4.1-.9 5-5z" fill="#f0b23c"/></g></g>
        <g class="fw-spark" style="animation-delay:2.2s"><g transform="translate(14 54) scale(.65)"><path d="M0-4.6c.82 3.8.82 3.8 4.6 4.6-3.78.8-3.78.8-4.6 4.6-.82-3.8-.82-3.8-4.6-4.6 3.78-.8 3.78-.8 4.6-4.6z" fill="#e0564a"/></g></g>
      </g>
    </g>
  </g>
</svg>`
  },

  /* 新春·醒狮（2026-12-16）：新春期限时形象，2/4–2/20（2027 除夕 2/5、正月十五 2/20）自动出现。
     2026-12-16 站长反馈旧版圆脸像花：按醒狮头特征重画——奶白绒边、金角、额心圆镜、环形大眼、
     红鼻球、宽嘴金牙；耳朵轻轻扇、绒球跟着摆；点它抬头一抖，像醒狮睁眼。 */
  lion: {
    name: '醒狮',
    free: true,
    seasonal: 'chunjie',
    act: { label: '新春模式', ico: 'sparkle', hint: '换上新春的朱砂红外观，2 月 4 日–2 月 20 日（腊月廿八到正月十五）自动开启' },
    bubble: '新春大吉，万事顺意',
    msg: '过年这几天我舞着醒狮来守橱窗。愿你新的一年，想做的事都开个好头。',
    svg: `<svg class="bot-svg" viewBox="0 0 120 132" aria-hidden="true">
  <defs>
    <linearGradient id="cnR" x1=".2" y1="0" x2=".8" y2="1"><stop offset="0" stop-color="#e5483a"/><stop offset="1" stop-color="#c4281f"/></linearGradient>
    <linearGradient id="cnG" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffe7a6"/><stop offset="1" stop-color="#e6ae42"/></linearGradient>
    <linearGradient id="cnF" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fffaf0"/><stop offset="1" stop-color="#ffe2ad"/></linearGradient>
  </defs>
  <ellipse class="m-shadow" cx="60" cy="126" rx="25" ry="4.4" fill="rgba(166,31,23,.14)"/>
  <g class="m-float">
    <g class="cn-lion">
      <g fill="url(#cnF)" stroke="#eed29a" stroke-width=".9">
        <circle cx="60" cy="33.5" r="11"/>
        <circle cx="77.75" cy="38.26" r="11"/>
        <circle cx="90.74" cy="51.25" r="11"/>
        <circle cx="95.5" cy="69" r="11"/>
        <circle cx="90.74" cy="86.75" r="11"/>
        <circle cx="77.75" cy="99.74" r="11"/>
        <circle cx="60" cy="104.5" r="11"/>
        <circle cx="42.25" cy="99.74" r="11"/>
        <circle cx="29.26" cy="86.75" r="11"/>
        <circle cx="24.5" cy="69" r="11"/>
        <circle cx="29.26" cy="51.25" r="11"/>
        <circle cx="42.25" cy="38.26" r="11"/>
      </g>
      <g class="cn-ear"><circle cx="21" cy="42" r="10.5" fill="#d0352a"/><circle cx="21" cy="42" r="5" fill="#fff2d2"/></g>
      <g class="cn-ear"><circle cx="99" cy="42" r="10.5" fill="#d0352a"/><circle cx="99" cy="42" r="5" fill="#fff2d2"/></g>
      <ellipse cx="60" cy="33.5" rx="10.5" ry="4.2" fill="#f6c964" stroke="#b8862f" stroke-width="1"/>
      <path d="M60 9 C 63.5 15 68 25 69.5 34 Q60 37.5 50.5 34 C 52 25 56.5 15 60 9Z" fill="url(#cnG)" stroke="#c48a2a" stroke-width=".9"/>
      <path d="M54.6 19 Q60 21.6 65.4 19M52.4 26.4 Q60 29.4 67.6 26.4" stroke="#d4952e" stroke-width="1.5" fill="none" stroke-linecap="round"/>
      <circle cx="60" cy="9" r="3.4" fill="#fff0b8" stroke="#d4952e" stroke-width=".9"/>
      <ellipse cx="60" cy="62" rx="31" ry="27" fill="url(#cnR)"/>
      <ellipse cx="60" cy="91" rx="24" ry="15.5" fill="#d0362a"/>
      <circle cx="60" cy="45" r="7.4" fill="#f6c964" stroke="#b8862f" stroke-width=".8"/>
      <circle cx="60" cy="45" r="5" fill="#2f8a5c"/>
      <circle cx="60" cy="45" r="2.7" fill="#e5483a"/>
      <circle cx="57.8" cy="42.8" r="1.2" fill="#fff" opacity=".85"/>
      <circle cx="45" cy="40" r="1.4" fill="#ffd98a"/>
      <circle cx="75" cy="40" r="1.4" fill="#ffd98a"/>
      <path d="M29 55 C 30 44 42 41 52 48" stroke="#fff2d2" stroke-width="6.4" stroke-linecap="round" fill="none"/>
      <path d="M91 55 C 90 44 78 41 68 48" stroke="#fff2d2" stroke-width="6.4" stroke-linecap="round" fill="none"/>
      <circle cx="43" cy="65" r="10.6" fill="#fff8ea" stroke="#e9b44c" stroke-width="1.2"/>
      <circle cx="77" cy="65" r="10.6" fill="#fff8ea" stroke="#e9b44c" stroke-width="1.2"/>
      <circle cx="43" cy="65" r="8.2" fill="#f2b23c"/>
      <circle cx="77" cy="65" r="8.2" fill="#f2b23c"/>
      <circle cx="43" cy="65" r="6" fill="#e5483a"/>
      <circle cx="77" cy="65" r="6" fill="#e5483a"/>
      <ellipse class="m-eye" cx="43" cy="65.6" rx="4.5" ry="4.9" fill="#241412"/>
      <ellipse class="m-eye" cx="77" cy="65.6" rx="4.5" ry="4.9" fill="#241412"/>
      <circle cx="41" cy="63.4" r="1.8" fill="#fff"/>
      <circle cx="75" cy="63.4" r="1.8" fill="#fff"/>
      <circle cx="44.8" cy="67.8" r=".8" fill="#fff" opacity=".7"/>
      <circle cx="78.8" cy="67.8" r=".8" fill="#fff" opacity=".7"/>
      <ellipse cx="60" cy="79.6" rx="6.8" ry="4.8" fill="url(#cnG)" stroke="#c48a2a" stroke-width=".9"/>
      <circle cx="60" cy="79.6" r="2" fill="#e5483a"/>
      <circle cx="53.2" cy="80" r="5.4" fill="#a8351f"/>
      <circle cx="66.8" cy="80" r="5.4" fill="#a8351f"/>
      <ellipse cx="51.4" cy="78" rx="1.8" ry="1.1" fill="#e8896b" opacity=".8"/>
      <ellipse cx="65" cy="78" rx="1.8" ry="1.1" fill="#e8896b" opacity=".8"/>
      <path d="M37.5 88.6 Q60 85 82.5 88.6 C 82 97.5 72.5 103 60 103 C 47.5 103 38 97.5 37.5 88.6Z" fill="#6e1712"/>
      <rect x="45" y="88" width="30" height="4.4" rx="2.2" fill="#fff8ea"/>
      <ellipse cx="60" cy="99.4" rx="7.6" ry="3.4" fill="#ef6b5c"/>
      <path d="M42 99 C 48 107.6 72 107.6 78 99" stroke="#f6c964" stroke-width="3.8" fill="none" stroke-dasharray="3 1.5"/>
      <path d="M35.8 88.5 C 28.5 87.5 24.5 83.5 24 77" stroke="#fff2d2" stroke-width="4.8" stroke-linecap="round" fill="none"/>
      <path d="M84.2 88.5 C 91.5 87.5 95.5 83.5 96 77" stroke="#fff2d2" stroke-width="4.8" stroke-linecap="round" fill="none"/>
      <g class="cn-pom"><path d="M20.5 52.5V66" stroke="#d4a437" stroke-width="2" stroke-linecap="round"/><circle cx="19" cy="72.5" r="6.4" fill="#f6c964" stroke="#d4952e" stroke-width=".8"/><circle cx="17" cy="70.5" r="2.1" fill="#fff3cf"/></g>
      <g class="cn-pom"><path d="M99.5 52.5V66" stroke="#d4a437" stroke-width="2" stroke-linecap="round"/><circle cx="101" cy="72.5" r="6.4" fill="#f6c964" stroke="#d4952e" stroke-width=".8"/><circle cx="99" cy="70.5" r="2.1" fill="#fff3cf"/></g>
    </g>
  </g>
</svg>`
  },

  /* A 灯火小精灵：纸灯笼 + 火苗里的一双眼。站内积分就叫灯火，形象与货币同一个词。 */
  lamp: {
    name: '灯火',
    act: { label: '每日签到', ico: 'lamp', hint: '点一下签到领灯火；一天一次，连签奖励逐天递增' },
    bubble: '灯亮着，要帮忙吗？',
    msg: '灯亮着，我就在。要装到桌面，还是先进小程序逛逛？',
    svg: `<svg class="bot-svg" viewBox="0 0 120 132" aria-hidden="true">
  <defs>
    <linearGradient id="lamB" x1="0" y1="0" x2=".3" y2="1">
      <stop offset="0" stop-color="#ffdcaa"/><stop offset=".55" stop-color="#ffb866"/><stop offset="1" stop-color="#ef8f43"/>
    </linearGradient>
    <radialGradient id="lamG" cx=".5" cy=".5" r=".5">
      <stop offset="0" stop-color="#fffdf0" stop-opacity=".95"/>
      <stop offset=".55" stop-color="#ffe6a8" stop-opacity=".5"/>
      <stop offset="1" stop-color="#ffd489" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <ellipse class="m-shadow" cx="60" cy="126" rx="20" ry="4.2"/>
  <g class="m-float"><g class="lam-sway">
    <path d="M60 7v7" stroke="#c9a874" stroke-width="1.6" stroke-linecap="round"/>
    <circle cx="60" cy="6" r="2.4" fill="#c9a874"/>
    <rect x="46" y="14" width="28" height="8" rx="3.6" fill="#8a6238"/>
    <rect x="26" y="20" width="68" height="80" rx="30" fill="url(#lamB)"/>
    <path d="M42 25c-6 22-6 48 0 70M78 25c6 22 6 48 0 70" stroke="#e08e4a" stroke-width="1.2" fill="none" opacity=".38"/>
    <ellipse cx="60" cy="58" rx="25" ry="31" fill="url(#lamG)"/>
    <g class="lam-flame">
      <path d="M60 33c9 8 13 16 13 24 0 9-6 15-13 15s-13-6-13-15c0-8 4-16 13-24z" fill="#fff6cc"/>
      <path d="M60 47c5 5 7.2 9 7.2 13.2 0 4.8-3.2 7.8-7.2 7.8s-7.2-3-7.2-7.8C52.8 56 55 52 60 47z" fill="#fffdf4"/>
      <g class="lam-eyes">
        <ellipse class="m-eye" cx="55" cy="56" rx="2" ry="2.5" fill="#8b5a26"/>
        <ellipse class="m-eye" cx="65" cy="56" rx="2" ry="2.5" fill="#8b5a26"/>
        <path d="M57.4 62.4c1.7 1.5 3.5 1.5 5.2 0" stroke="#8b5a26" stroke-width="1.4" fill="none" stroke-linecap="round" opacity=".7"/>
      </g>
    </g>
    <rect x="44" y="97" width="32" height="8" rx="3.6" fill="#8a6238"/>
    <path d="M60 105v8" stroke="#c9a874" stroke-width="1.5" stroke-linecap="round"/>
    <path d="M60 115l-3.4 7M60 115v8M60 115l3.4 7" stroke="#e0a94f" stroke-width="1.5" stroke-linecap="round"/>
  </g></g>
</svg>`
  },

  /* B 星星罐：一颗星＝一波灯火，讲的是「在线＝往罐子里攒一颗星」。
     「摇一颗星」（空罐随机跳旧作）已下线（2026-11-18）：攒灯火本身就有收的动作，随机跳转没用。 */
  jar: {
    name: '星星罐',
    act: { label: '攒灯火', ico: 'star', hint: '星星罐专属福利：领到它以后，在线每 5 分钟攒 10 盏、一天最多 10 次（100 盏）；攒好了点一下收' },
    bubble: '罐子里又多了颗星',
    msg: '罐子里装着在线攒的灯火，攒好了点一下收。',
    svg: `<svg class="bot-svg" viewBox="0 0 120 132" aria-hidden="true">
  <defs>
    <linearGradient id="jarG" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#ffffff" stop-opacity=".97"/>
      <stop offset=".55" stop-color="#e6ebfb" stop-opacity=".8"/>
      <stop offset="1" stop-color="#cbd3ee" stop-opacity=".95"/>
    </linearGradient>
    <radialGradient id="jarIn" cx=".5" cy=".5" r=".5">
      <stop offset="0" stop-color="#ffe9a8" stop-opacity=".85"/>
      <stop offset="1" stop-color="#ffe9a8" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <ellipse class="m-shadow" cx="60" cy="126" rx="19" ry="4"/>
  <g class="m-float">
    <g class="jar-cork">
      <rect x="47" y="12" width="26" height="15" rx="4.2" fill="#d8b184"/>
      <rect x="47" y="12" width="26" height="5.4" rx="2.7" fill="#e9cca6"/>
    </g>
    <rect x="42" y="24" width="36" height="9" rx="4.2" fill="#c3cbe6"/>
    <path d="M33 35h54a7 7 0 0 1 7 7v60a12 12 0 0 1-12 12H38a12 12 0 0 1-12-12V42a7 7 0 0 1 7-7z" fill="url(#jarG)" stroke="#c3cbe6" stroke-width="1.3"/>
    <rect x="38" y="47" width="5.5" height="46" rx="2.7" fill="#fff" opacity=".8"/>
    <ellipse cx="60" cy="78" rx="26" ry="22" fill="url(#jarIn)"/>
    <g class="jar-star" style="animation-delay:0s"><g transform="translate(51 71) scale(1.15)"><path d="M0-6.4C1.15-1.15 1.15-1.15 6.4 0 1.15 1.15 1.15 1.15 0 6.4-1.15 1.15-1.15 1.15-6.4 0-1.15-1.15-1.15-1.15 0-6.4Z" fill="#ffd977"/></g></g>
    <g class="jar-star" style="animation-delay:.55s"><g transform="translate(69 63) scale(.88)"><path d="M0-6.4C1.15-1.15 1.15-1.15 6.4 0 1.15 1.15 1.15 1.15 0 6.4-1.15 1.15-1.15 1.15-6.4 0-1.15-1.15-1.15-1.15 0-6.4Z" fill="#cfe0ff"/></g></g>
    <g class="jar-star" style="animation-delay:1.1s"><g transform="translate(58 88) scale(1)"><path d="M0-6.4C1.15-1.15 1.15-1.15 6.4 0 1.15 1.15 1.15 1.15 0 6.4-1.15 1.15-1.15 1.15-6.4 0-1.15-1.15-1.15-1.15 0-6.4Z" fill="#ffd977"/></g></g>
    <g class="jar-star" style="animation-delay:1.7s"><g transform="translate(72 86) scale(.72)"><path d="M0-6.4C1.15-1.15 1.15-1.15 6.4 0 1.15 1.15 1.15 1.15 0 6.4-1.15 1.15-1.15 1.15-6.4 0-1.15-1.15-1.15-1.15 0-6.4Z" fill="#ffe9b0"/></g></g>
    <g class="jar-star" style="animation-delay:2.2s"><g transform="translate(45 88) scale(.62)"><path d="M0-6.4C1.15-1.15 1.15-1.15 6.4 0 1.15 1.15 1.15 1.15 0 6.4-1.15 1.15-1.15 1.15-6.4 0-1.15-1.15-1.15-1.15 0-6.4Z" fill="#cfe0ff"/></g></g>
  </g>
</svg>`
  },

  /* K 八音盒：摇一摇发条就有一小段曲子飘出来，梦是被哄睡的那段旋律。
     2026-11-18：曲库从写死的 8 个音换成 12 首（原创 4 + 公有领域 8），每次点都不一样，
     再点一下停下；面板里还多一扇「自己生成一曲」的门，曲子只存种子、不存音频。 */
  box: {
    name: '八音盒',
    act: { label: '放音乐', ico: 'bell', hint: '现场合成，每点一次换一首；再点一下停下' },
    bubble: '给你放一小段',
    msg: '一次一首，再点一下停；想挑一首听，或者自己长一首，点下面那扇门。',
    svg: `<svg class="bot-svg" viewBox="0 0 120 132" aria-hidden="true">
  <defs>
    <linearGradient id="mbL" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#bcbcf6"/><stop offset="1" stop-color="#8383e0"/>
    </linearGradient>
    <linearGradient id="mbB" x1=".2" y1="0" x2=".8" y2="1">
      <stop offset="0" stop-color="#8f8fe8"/><stop offset="1" stop-color="#6262ca"/>
    </linearGradient>
  </defs>
  <ellipse class="m-shadow" cx="60" cy="122" rx="26" ry="4.4"/>
  <g class="m-float"><g class="mb-rock">
    <g class="mb-note" style="animation-delay:0s"><g transform="translate(44 52)"><ellipse cx="0" cy="0" rx="7.4" ry="5.4" fill="#ffd977"/><rect x="5.2" y="-26" width="2.6" height="26" rx="1.3" fill="#ffd977"/><path d="M6.5-24c6 3.4 9 7.6 9 13" stroke="#ffd977" stroke-width="2.6" fill="none" stroke-linecap="round"/></g></g>
    <g class="mb-note" style="animation-delay:1.1s"><g transform="translate(74 40) scale(.74)"><ellipse cx="0" cy="0" rx="7.4" ry="5.4" fill="#ffc766"/><rect x="5.2" y="-26" width="2.6" height="26" rx="1.3" fill="#ffc766"/><path d="M6.5-24c6 3.4 9 7.6 9 13" stroke="#ffc766" stroke-width="2.6" fill="none" stroke-linecap="round"/></g></g>
    <rect x="26" y="62" width="68" height="14" rx="5" fill="url(#mbL)"/>
    <path d="M30 72h60" stroke="#6c6cd0" stroke-width="1.4" opacity=".45"/>
    <path d="M30 76h60v32a8 8 0 0 1-8 8H38a8 8 0 0 1-8-8z" fill="url(#mbB)"/>
    <rect x="42" y="86" width="36" height="20" rx="6" fill="#a9a9f1" opacity=".45"/>
    <g class="mb-key"><circle cx="97" cy="92" r="6.6" fill="#ffd977"/><path d="M90 92h7" stroke="#d9ab35" stroke-width="2" stroke-linecap="round"/><circle cx="97" cy="92" r="2.2" fill="#fff" opacity=".7"/></g>
    <g transform="translate(60 96) scale(.72)"><path d="M0-6.4C1.15-1.15 1.15-1.15 6.4 0 1.15 1.15 1.15 1.15 0 6.4-1.15 1.15-1.15 1.15-6.4 0-1.15-1.15-1.15-1.15 0-6.4Z" fill="#ffe6a0"/></g>
  </g></g>
</svg>`
  },

  /* D 梦蝶：庄周梦蝶，翅膀一合一开就是「收起来 / 放出去」。
     2026-11-25 站长定：拿手事改成「签到加成」——服务端认账号里领没领
     （含 3 天试用），签到与补签档位乘 1.6；当前换的是不是梦蝶由前端本地记，不参与发灯火。
     倍率是站长定的（11-25 改过两轮：×2 → 1.2 → 1.6）。档位 5/10/20/30 全是 5 的倍数，
     ×1.6 得 8/16/32/48 全整数；×1.1 会出 5.5，与站内「单价整数盏」冲突，所以 1.1 不可用。
     改倍率只改 server.js 的 MASCOT_CHECKIN_BOOST，这里只写「多六成」这种不写死数字的说法。 */
  bfly: {
    name: '梦蝶',
    act: { label: '签到多六成', ico: 'lamp', hint: '领到梦蝶后，手动签到和看视频补签的灯火都多六成；连签档位不变' },
    bubble: '今天签了吗？多六成哦',
    msg: '有我在，手动签到和补签的灯火都多六成，连签档位照旧。点一下就领。',
    svg: `<svg class="bot-svg" viewBox="0 0 120 132" aria-hidden="true">
  <defs>
    <linearGradient id="bfL" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#bcc4ff"/><stop offset=".55" stop-color="#cdb2ff"/><stop offset="1" stop-color="#f4bbe8"/>
    </linearGradient>
    <linearGradient id="bfD" x1=".1" y1="0" x2=".9" y2="1">
      <stop offset="0" stop-color="#aab4f8"/><stop offset="1" stop-color="#d8a9ef"/>
    </linearGradient>
  </defs>
  <ellipse class="m-shadow" cx="60" cy="126" rx="15" ry="3.6"/>
  <g class="m-float">
    <g class="bf-wing">
      <path d="M58 56C46 24 20 12 14 30c-6 19 10 34 44 37z" fill="url(#bfL)" opacity=".96"/>
      <path d="M57 72C40 70 22 78 26 94c4 15 25 4 31-15z" fill="url(#bfD)" opacity=".93"/>
      <circle cx="29" cy="41" r="2.3" fill="#fff" opacity=".9"/>
      <circle cx="41" cy="86" r="1.8" fill="#fff" opacity=".85"/>
      <circle cx="38" cy="56" r="1.4" fill="#fff" opacity=".7"/>
    </g>
    <g class="bf-wing"><g transform="translate(120,0) scale(-1,1)">
      <path d="M58 56C46 24 20 12 14 30c-6 19 10 34 44 37z" fill="url(#bfL)" opacity=".96"/>
      <path d="M57 72C40 70 22 78 26 94c4 15 25 4 31-15z" fill="url(#bfD)" opacity=".93"/>
      <circle cx="29" cy="41" r="2.3" fill="#fff" opacity=".9"/>
      <circle cx="41" cy="86" r="1.8" fill="#fff" opacity=".85"/>
      <circle cx="38" cy="56" r="1.4" fill="#fff" opacity=".7"/>
    </g></g>
    <path d="M57 46C50 37 46 33 40 31M63 46c7-9 11-13 17-15" stroke="#5b5384" stroke-width="1.7" fill="none" stroke-linecap="round"/>
    <circle cx="40" cy="31" r="2.4" fill="#cdb2ff"/>
    <circle cx="80" cy="31" r="2.4" fill="#cdb2ff"/>
    <ellipse cx="60" cy="72" rx="3.4" ry="21" fill="#5b5384"/>
    <circle cx="60" cy="49" r="4.6" fill="#5b5384"/>
    <circle cx="58.4" cy="48" r=".85" fill="#fff"/>
    <circle cx="61.6" cy="48" r=".85" fill="#fff"/>
  </g>
</svg>`
  },

  /* C 月亮小梦：戴靛蓝睡帽的圆月，最直白地说「梦」。 */
  moon: {
    name: '月亮',
    hidden: true,
    act: DEV_ACT, // 旧款：熄灯（labelOff「点灯」）
    bubble: '夜深了，慢慢来',
    msg: '夜深了，慢慢来。要不要先把站装到桌面，明天一点就开？',
    svg: `<svg class="bot-svg" viewBox="0 0 120 132" aria-hidden="true">
  <defs>
    <linearGradient id="mooG" x1=".2" y1="0" x2=".8" y2="1">
      <stop offset="0" stop-color="#ffeeb8"/><stop offset="1" stop-color="#ffc766"/>
    </linearGradient>
    <linearGradient id="mooCap" x1=".1" y1="0" x2=".9" y2="1">
      <stop offset="0" stop-color="#7575e8"/><stop offset="1" stop-color="#4747b6"/>
    </linearGradient>
  </defs>
  <ellipse class="m-shadow" cx="60" cy="126" rx="20" ry="4.2"/>
  <g class="m-float">
    <g class="moo-face">
      <circle cx="60" cy="74" r="40" fill="url(#mooG)"/>
      <circle cx="43" cy="93" r="5" fill="#ffd98a" opacity=".85"/>
      <circle cx="77" cy="99" r="3.4" fill="#ffd98a" opacity=".7"/>
      <circle cx="36" cy="70" r="2.6" fill="#ffd98a" opacity=".6"/>
      <path d="M97 72a37 37 0 0 1-22 36" stroke="#eeb050" stroke-width="3.4" opacity=".28" fill="none" stroke-linecap="round"/>
      <ellipse cx="36" cy="84" rx="5.4" ry="3" fill="#ffab7a" opacity=".5"/>
      <ellipse cx="82" cy="84" rx="5.4" ry="3" fill="#ffab7a" opacity=".5"/>
      <path d="M42 74c3.2-3.2 7.4-3.2 10.6 0" stroke="#b07a3a" stroke-width="2.6" fill="none" stroke-linecap="round"/>
      <path d="M67 74c3.2-3.2 7.4-3.2 10.6 0" stroke="#b07a3a" stroke-width="2.6" fill="none" stroke-linecap="round"/>
      <path d="M55 88c3 3.4 7 3.4 10 0" stroke="#b07a3a" stroke-width="2.4" fill="none" stroke-linecap="round" opacity=".85"/>
    </g>
    <path d="M21 64C23 40 39 24 60 24s37 16 39 40c-13-10-26-14-39-14s-26 4-39 14z" fill="url(#mooCap)"/>
    <path d="M24 63C18 57 14 50 13 41c2-1 5 0 7 3 3 6 8 12 13 16z" fill="url(#mooCap)"/>
    <circle cx="12" cy="38" r="7.2" fill="#f5f7ff"/>
    <circle cx="10" cy="36" r="2.8" fill="#e5e9fb"/>
    <path d="M21 64c13-10 26-14 39-14s26 4 39 14" stroke="#9a9af3" stroke-width="1.6" fill="none" opacity=".55"/>
  </g>
</svg>`
  },

  /* E 梦之门：拱形小门，点一下门扇真的开、暖光从门缝漏。 */
  door: {
    name: '小门',
    hidden: true,
    act: DEV_ACT, // 旧款：推门进去（随机一件作品）
    bubble: '门开着，进来坐',
    msg: '门开着。进来看看能做点什么。',
    svg: `<svg class="bot-svg" viewBox="0 0 120 132" aria-hidden="true">
  <defs>
    <linearGradient id="drLit" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#fff8e2"/><stop offset=".55" stop-color="#ffe1a3"/><stop offset="1" stop-color="#ffc877"/>
    </linearGradient>
    <linearGradient id="drLeaf" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#7373e6"/><stop offset="1" stop-color="#4848b6"/>
    </linearGradient>
  </defs>
  <ellipse class="m-shadow" cx="60" cy="126" rx="22" ry="4.2"/>
  <g class="m-float">
    <path d="M26 120V60a34 34 0 0 1 68 0v60z" fill="#eef1fa" stroke="#d6dcee" stroke-width="2"/>
    <path class="door-glow" d="M35 120V61a25 25 0 0 1 50 0v59z" fill="url(#drLit)"/>
    <g class="door-star" style="animation-delay:.2s"><g transform="translate(48 76) scale(.6)"><path d="M0-6.4C1.15-1.15 1.15-1.15 6.4 0 1.15 1.15 1.15 1.15 0 6.4-1.15 1.15-1.15 1.15-6.4 0-1.15-1.15-1.15-1.15 0-6.4Z" fill="#fff"/></g></g>
    <g class="door-star" style="animation-delay:1.2s"><g transform="translate(74 100) scale(.45)"><path d="M0-6.4C1.15-1.15 1.15-1.15 6.4 0 1.15 1.15 1.15 1.15 0 6.4-1.15 1.15-1.15 1.15-6.4 0-1.15-1.15-1.15-1.15 0-6.4Z" fill="#fff"/></g></g>
    <g class="door-leaf">
      <path d="M35 116V61a25 25 0 0 1 50 0v55z" fill="url(#drLeaf)"/>
      <path d="M48 62h24" stroke="#9a9af2" stroke-width="1.6" opacity=".55"/>
      <path d="M48 74h24M48 86h24" stroke="#9a9af2" stroke-width="1.2" opacity=".33"/>
      <circle cx="76" cy="92" r="3" fill="#ffd98a"/>
    </g>
    <ellipse cx="60" cy="117" rx="27" ry="6.5" fill="#ffcf85" opacity=".55"/>
    <rect x="20" y="118" width="80" height="6.5" rx="3.2" fill="#dfe4f4"/>
  </g>
</svg>`
  },

  /* F 羽毛笔：笔尖划过落一颗星，把「创造」直接画出来。 */
  quill: {
    name: '羽毛笔',
    hidden: true,
    act: DEV_ACT, // 旧款：接着写（打开投稿编辑器续草稿）
    bubble: '刚写完一句',
    msg: '刚写了一句。要接着写，还是先做点别的？',
    svg: `<svg class="bot-svg" viewBox="0 0 120 132" aria-hidden="true">
  <defs>
    <linearGradient id="qPl" x1=".1" y1="0" x2=".9" y2="1">
      <stop offset="0" stop-color="#ffffff"/><stop offset=".6" stop-color="#eeeaff"/><stop offset="1" stop-color="#d2cbef"/>
    </linearGradient>
  </defs>
  <ellipse class="m-shadow" cx="58" cy="126" rx="18" ry="4"/>
  <g class="m-float">
    <g class="quill-body">
      <path d="M99 12C78 16 57 36 43 64c-6 12-10 22-13 32 10-6 22-12 34-22 16-13 30-38 35-62z" fill="url(#qPl)" stroke="#b3a7dc" stroke-width="1.6"/>
      <path d="M30 96C50 70 74 34 99 12" stroke="#a89bda" stroke-width="1.8" fill="none"/>
      <path d="M47 72l20 5M54 61l22 6M62 50l21 7M70 40l19 7M78 31l17 6" stroke="#bcafe6" stroke-width="1.5" opacity=".95"/>
      <path d="M49 76l-7 19M57 64l-3 21M66 52l0 18M75 41l3 15" stroke="#c6bce9" stroke-width="1.4" opacity=".8"/>
      <path d="M30 96l-3.6 9.4 9.6-4.6z" fill="#413a68"/>
      <circle cx="25" cy="112" r="8" fill="#ffd98a" opacity=".16"/>
      <path class="quill-spark" d="M25 103.5c1.1-5.6 1.1-5.6 6.7-6.7-5.6-1.1-5.6-1.1-6.7-6.7-1.1 5.6-1.1 5.6-6.7 6.7 5.6 1.1 5.6 1.1 6.7 6.7z" fill="#ffcb6b"/>
    </g>
  </g>
</svg>`
  },

  /* H 纸船：一只折好的梦，放进水里就该漂出去看人。桅杆顶一颗星＝刚点上的灯火。 */
  boat: {
    name: '纸船',
    hidden: true,
    act: DEV_ACT, // 旧款：放一只（漂一件几乎没人看过的作品）
    bubble: '折好了，放它走',
    msg: '折好了，一艘一只梦。要装到桌面，还是先进小程序逛逛？',
    svg: `<svg class="bot-svg" viewBox="0 0 120 132" aria-hidden="true">
  <defs>
    <linearGradient id="btP" x1=".2" y1="0" x2=".8" y2="1">
      <stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#e8ecf9"/>
    </linearGradient>
    <linearGradient id="btS" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#f4f1ff"/><stop offset="1" stop-color="#d8d1f5"/>
    </linearGradient>
    <linearGradient id="btW" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#bfd3f7"/><stop offset="1" stop-color="#9dbbee"/>
    </linearGradient>
  </defs>
  <ellipse class="m-shadow" cx="60" cy="124" rx="24" ry="4.2"/>
  <g class="m-float"><g class="bt-rock">
    <path d="M14 118c9-7 18-7 27 0s18 7 27 0 18-7 24-2" stroke="url(#btW)" stroke-width="3" fill="none" stroke-linecap="round" opacity=".7"/>
    <path d="M26 92h68l-10 22c-2 4-6 6-10 6H46c-4 0-8-2-10-6z" fill="url(#btP)" stroke="#d5d9ec" stroke-width="1.6"/>
    <path d="M60 92v26" stroke="#dfe3f2" stroke-width="1.3"/>
    <path d="M59 24v64H31z" fill="url(#btS)" stroke="#c9c1ec" stroke-width="1.4" stroke-linejoin="round"/>
    <path d="M62 32l26 56H62z" fill="#fbfaff" stroke="#c9c1ec" stroke-width="1.4" stroke-linejoin="round"/>
    <path d="M60 18v70" stroke="#b6aede" stroke-width="2" stroke-linecap="round"/>
    <g class="bt-star"><g transform="translate(60 14) scale(.92)"><path d="M0-6.4C1.15-1.15 1.15-1.15 6.4 0 1.15 1.15 1.15 1.15 0 6.4-1.15 1.15-1.15 1.15-6.4 0-1.15-1.15-1.15-1.15 0-6.4Z" fill="#ffd977"/></g></g>
    <path d="M36 96h48" stroke="#fff" stroke-width="2" opacity=".85" stroke-linecap="round"/>
  </g></g>
</svg>`
  },

  /* I 云枕：一朵自己会呼吸的云，软到可以当枕头——「梦慢一点」的那层意思。 */
  cloud: {
    name: '云枕',
    hidden: true,
    act: DEV_ACT, // 旧款：枕五分钟（静音，labelOff「醒来」）
    bubble: '先枕一会儿',
    msg: '枕头软，梦慢一点。想先做哪一件？',
    svg: `<svg class="bot-svg" viewBox="0 0 120 132" aria-hidden="true">
  <defs>
    <linearGradient id="clG" x1=".2" y1="0" x2=".8" y2="1">
      <stop offset="0" stop-color="#ffffff"/><stop offset=".6" stop-color="#f1efff"/><stop offset="1" stop-color="#dcd7f7"/>
    </linearGradient>
  </defs>
  <ellipse class="m-shadow" cx="60" cy="120" rx="26" ry="4.2"/>
  <g class="m-float"><g class="cl-drift"><g class="cl-breathe">
    <path d="M26 100a17 17 0 0 1-1-34 25 25 0 0 1 44-15 19 19 0 0 1 27 17 16 16 0 0 1 2 32z" fill="url(#clG)"/>
    <path d="M24 92c6 5 14 5 20 0" stroke="#fff" stroke-width="2.4" fill="none" opacity=".9" stroke-linecap="round"/>
    <ellipse cx="40" cy="88" rx="6" ry="3" fill="#ffb3c7" opacity=".4"/>
    <ellipse cx="84" cy="88" rx="6" ry="3" fill="#ffb3c7" opacity=".4"/>
    <path d="M43 78c3.6 4 8.4 4 12 0" stroke="#6f6b96" stroke-width="2.6" fill="none" stroke-linecap="round"/>
    <path d="M69 78c3.6 4 8.4 4 12 0" stroke="#6f6b96" stroke-width="2.6" fill="none" stroke-linecap="round"/>
    <path d="M57 90c2 2.2 3.8 2.2 5.8 0" stroke="#6f6b96" stroke-width="2.2" fill="none" stroke-linecap="round" opacity=".9"/>
    <g transform="translate(30 36) scale(.62)"><path class="cl-spark" d="M0-6.4C1.15-1.15 1.15-1.15 6.4 0 1.15 1.15 1.15 1.15 0 6.4-1.15 1.15-1.15 1.15-6.4 0-1.15-1.15-1.15-1.15 0-6.4Z" fill="#c3bcf0"/></g>
    <g transform="translate(94 44) scale(.48)"><path class="cl-spark" d="M0-6.4C1.15-1.15 1.15-1.15 6.4 0 1.15 1.15 1.15 1.15 0 6.4-1.15 1.15-1.15 1.15-6.4 0-1.15-1.15-1.15-1.15 0-6.4Z" fill="#c3bcf0"/></g>
  </g></g></g>
</svg>`
  },

  /* J 梦信：信纸自己往外探头，火漆是一颗星——「投出去才算数」的那层意思。 */
  letter: {
    name: '梦信',
    hidden: true,
    act: DEV_ACT, // 旧款：写封信（给站长留言）
    bubble: '有封信，给你的',
    msg: '信写好了，差一个收件人。想先做哪一件？',
    svg: `<svg class="bot-svg" viewBox="0 0 120 132" aria-hidden="true">
  <defs>
    <linearGradient id="ltB" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#eae7f8"/>
    </linearGradient>
    <linearGradient id="ltF" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#cfc9f0"/><stop offset="1" stop-color="#ada4e5"/>
    </linearGradient>
  </defs>
  <ellipse class="m-shadow" cx="60" cy="112" rx="30" ry="4.6"/>
  <g class="m-float">
    <g class="lt-paper">
      <rect x="32" y="28" width="56" height="54" rx="5" fill="#fff" stroke="#e2dff4" stroke-width="1.4"/>
      <path d="M42 42h36M42 52h36M42 62h24" stroke="#dcd8ef" stroke-width="2.2" stroke-linecap="round"/>
    </g>
    <path d="M25 108l28-24M95 108L67 84" stroke="#e0dcf2" stroke-width="1.6" fill="none"/>
    <path d="M24 50h72v52a8 8 0 0 1-8 8H32a8 8 0 0 1-8-8z" fill="url(#ltB)" stroke="#d6d2ee" stroke-width="1.6"/>
    <path d="M24 50l36 28 36-28" fill="none" stroke="#d6d2ee" stroke-width="1.6" stroke-linejoin="round"/>
    <g class="lt-seal">
      <circle cx="60" cy="86" r="9.5" fill="url(#ltF)"/>
      <circle cx="60" cy="86" r="9.5" fill="none" stroke="#9c92dd" stroke-width="1.2" opacity=".7"/>
      <g transform="translate(60 86) scale(.6)"><path d="M0-6.4C1.15-1.15 1.15-1.15 6.4 0 1.15 1.15 1.15 1.15 0 6.4-1.15 1.15-1.15 1.15-6.4 0-1.15-1.15-1.15-1.15 0-6.4Z" fill="#ffd977"/></g>
    </g>
    <g class="lt-spark" transform="translate(100 30) scale(.56)"><path d="M0-6.4C1.15-1.15 1.15-1.15 6.4 0 1.15 1.15 1.15 1.15 0 6.4-1.15 1.15-1.15 1.15-6.4 0-1.15-1.15-1.15-1.15 0-6.4Z" fill="#c3bcf0"/></g>
  </g>
</svg>`
  },

  /* L 梦猫：趴在梦上打盹的猫，尾巴一扫一扫——「别急，还没醒」的那层意思。 */
  cat: {
    name: '梦猫',
    hidden: true,
    act: DEV_ACT, // 旧款：撸一下（掉颗星 + 梦话）
    bubble: '喵…再睡五分钟',
    msg: '喵，刚梦见你的作品了。想先做哪一件？',
    svg: `<svg class="bot-svg" viewBox="0 0 120 132" aria-hidden="true">
  <defs>
    <linearGradient id="ctB" x1=".2" y1="0" x2=".8" y2="1">
      <stop offset="0" stop-color="#ffffff"/><stop offset=".65" stop-color="#efecfa"/><stop offset="1" stop-color="#ded9f0"/>
    </linearGradient>
  </defs>
  <ellipse class="m-shadow" cx="60" cy="118" rx="30" ry="4.6"/>
  <g class="m-float">
    <path class="ct-tail" d="M92 100c16 1 21-11 11-18" stroke="#d3cde8" stroke-width="7" fill="none" stroke-linecap="round"/>
    <g class="ct-body">
      <ellipse cx="62" cy="96" rx="32" ry="20" fill="url(#ctB)" stroke="#d8d3ea" stroke-width="1.4"/>
      <ellipse cx="44" cy="110" rx="8.4" ry="4.6" fill="#fff" stroke="#e2def0" stroke-width="1.2"/>
      <ellipse cx="62" cy="112" rx="8.4" ry="4.6" fill="#fff" stroke="#e2def0" stroke-width="1.2"/>
    </g>
    <g class="ct-head">
      <path d="M27 66l1-18 16 9z" fill="#e6e2f4" stroke="#d8d3ea" stroke-width="1.3" stroke-linejoin="round"/>
      <path d="M60 58l14-11 2 18z" fill="#e6e2f4" stroke="#d8d3ea" stroke-width="1.3" stroke-linejoin="round"/>
      <circle cx="46" cy="82" r="21" fill="url(#ctB)" stroke="#d8d3ea" stroke-width="1.4"/>
      <path d="M32 60l1-7 6 4" fill="none" stroke="#f0c7d4" stroke-width="1.6" stroke-linecap="round"/>
      <path d="M63 55l6-5 1 7" fill="none" stroke="#f0c7d4" stroke-width="1.6" stroke-linecap="round"/>
      <path d="M36 82c3 3.2 7 3.2 10 0" stroke="#6f6b96" stroke-width="2.4" fill="none" stroke-linecap="round"/>
      <path d="M50 82c3 3.2 7 3.2 10 0" stroke="#6f6b96" stroke-width="2.4" fill="none" stroke-linecap="round"/>
      <path d="M44 90h6l-3 3.4z" fill="#e9a2b9"/>
      <path d="M47 93.4c-1.6 2-3.4 2.4-5 1.6M47 93.4c1.6 2 3.4 2.4 5 1.6" stroke="#c98ca6" stroke-width="1.3" fill="none" stroke-linecap="round" opacity=".8"/>
      <path d="M14 84h10M14 91h10M68 84h10M68 91h10" stroke="#cfc9e2" stroke-width="1.5" stroke-linecap="round"/>
      <ellipse cx="36" cy="90" rx="4.6" ry="2.4" fill="#ffb3c7" opacity=".45"/>
      <ellipse cx="56" cy="90" rx="4.6" ry="2.4" fill="#ffb3c7" opacity=".45"/>
    </g>
    <g transform="translate(82 48) scale(.55)"><path class="ct-spark" d="M0-6.4C1.15-1.15 1.15-1.15 6.4 0 1.15 1.15 1.15 1.15 0 6.4-1.15 1.15-1.15 1.15-6.4 0-1.15-1.15-1.15-1.15 0-6.4Z" fill="#c3bcf0"/></g>
  </g>
</svg>`
  },

  /* G 原版机器人（Trae 风格）：默认就是它，也是唯一不要广告的那个——没领过别的形象的人
     看到的就是它，想换回去随时换（2026-11-17 起默认形象从「灯火」改成它）。 */
  robot: {
    name: '机器人',
    free: true,
    act: { label: '找件工具', ico: 'search', hint: '直接搜站内作品' },
    bubble: '嗨～需要帮忙吗？',
    msg: '嗨，我是橱窗里的小住客，这几件事都能帮你：',
    svg: `<svg class="bot-svg" viewBox="0 0 120 126" aria-hidden="true">
  <defs>
    <linearGradient id="botShell" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#dcdfe7"/>
    </linearGradient>
    <linearGradient id="botScreen" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#2c2e36"/><stop offset="1" stop-color="#141519"/>
    </linearGradient>
  </defs>
  <ellipse class="bot-shadow" cx="60" cy="119" rx="24" ry="5" fill="rgba(40,40,90,.14)"/>
  <g class="bot-float">
    <rect x="43" y="78" width="34" height="28" rx="12" fill="url(#botShell)" stroke="#c7cad4" stroke-width="1"/>
    <rect x="70" y="85" width="12" height="8" rx="4" fill="#e9eaf0" stroke="#c7cad4" stroke-width="1" transform="rotate(-18 76 89)"/>
    <g transform="rotate(8 85 92)">
      <rect x="76" y="85" width="18" height="14" rx="3.5" fill="#26272d"/>
      <circle cx="82" cy="90" r="1.6" fill="#8f939e"/>
      <circle cx="87" cy="93" r="1.6" fill="#5c606b"/>
    </g>
    <g class="bot-head">
      <g transform="rotate(-4 60 44)">
        <rect x="16" y="7" width="88" height="74" rx="20" fill="url(#botShell)" stroke="#c7cad4" stroke-width="1"/>
        <rect x="25" y="16" width="70" height="56" rx="12" fill="url(#botScreen)"/>
        <g class="bot-eyes">
          <rect class="bot-eye" x="43" y="38" width="13" height="13" rx="2.5" fill="#fff" transform="rotate(45 49.5 44.5)"/>
          <rect class="bot-eye" x="64" y="38" width="13" height="13" rx="2.5" fill="#fff" transform="rotate(45 70.5 44.5)"/>
        </g>
      </g>
    </g>
    <g class="bot-arm">
      <rect x="31" y="80" width="11" height="24" rx="5.5" fill="url(#botShell)" stroke="#c7cad4" stroke-width="1"/>
      <circle cx="36.5" cy="102.5" r="5.5" fill="#f7f8fb" stroke="#c7cad4" stroke-width="1"/>
    </g>
  </g>
</svg>`
  }
};
