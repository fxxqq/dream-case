/*
 * 全站中英文切换（2026-12-03）
 * ------------------------------------------------------------------
 * 为什么要这个：站长要「海外版」，但不想再维护一份独立页面——以后每加一个
 * 功能都要同步两处，迟早分叉。改成把界面文案抽成词典，前端按语言替换，
 * 一套 DOM 兼容所有页面（SPA 首页 / 独立页 / 服务端 SSR 块都覆盖）。
 *
 * 关键口径（别改错）：
 * 1) 只翻「界面文案」，不翻作者内容。作品标题/简介/帖子是作者原文，
 *    词典里没有就原样留着 —— 浏览器里不做假翻译，避免把别人的作品改头换面。
 * 2) 词典的 key 是「中文原文整句」，匹配节点时要求 trim 后完全相等。
 *    绝不做子串替换：一句里既有界面词又有作者内容时，子串会把内容也翻了。
 * 3) 属性（title / placeholder / aria-label）也整句匹配。站头的提示气泡
 *    写在 data-tip 上，用 CSS ::after 画出来，所以必须一起翻。
 * 4) 切回中文要能还原：每个被翻过的节点用 WeakMap 记住原文，
 *    值不等才写 —— 站头登录态会被重画，MutationObserver 反复赋值会死循环
 *    （12-02 独立页踩过这个坑，这里从一开始就避开）。
 */
(function () {
  'use strict';

  // 界面文案词典：中文原文 → 英文。持续补充即可覆盖更多页面，不碰业务逻辑。
  var DICT = {
    /* ---------- 站头 / 导航 ---------- */
    '造梦橱窗': 'DreamCase',
    '榜单': 'Ranking',
    '精选': 'Picks',
    '编辑精选': 'Editor picks',
    // 2026-12-07 撤顶导「精选」：这三条只服务那个 tab 的 data-tip/aria-label，随 tab 一起删；
    // 「精选」保留给作品卡角标，「编辑精选」保留给 SSR 索引行，都不是导航文案。
    '酒馆': 'Tavern',
    '创作者': 'Creators',
    '发现': 'Discover',
    '更多': 'More',
    'App': 'App',
    '小程序': 'Mini Program',
    '公众号': 'WeChat Blog',
    '开发者群': 'Developer Village',
    '登录 / 注册': 'Sign in / Join',
    '登录/注册': 'Sign in / Join',
    '回造梦橱窗首页': 'Back to DreamCase home',
    '主导航': 'Main navigation',
    '发布': 'Publish',
    '发布什么': 'What to publish',
    '搜索': 'Search',
    '取消': 'Cancel',
    '更多入口': 'More links',

    /* ---------- 发布菜单 ---------- */
    '提交作品': 'Submit a project',
    '网站、小程序、APP、应用程序都能收': 'Websites, mini programs, apps and tools are all welcome',
    '找工具': 'Find a tool',
    '想要什么，说一句帮你找': 'Tell us what you need and we will help find it',
    '发一条': 'Post something',
    '闲聊、安利、分享都行': 'Chat, recommend or share anything',
    '推荐自己的作品': 'Promote your work',
    '用灯火换个推荐位': 'Trade lanterns for a featured spot',
    '企业产品入驻': 'List your product',
    '不收费，只看产品': 'Free to list — we only look at the product',

    /* ---------- 搜索下拉 ---------- */
    '搜作品、作者、关键词，例如「开源作品」': 'Search works, makers or keywords, e.g. "open source"',
    // 2026-12-11 placeholder 整句（含 / 提示）：属性走整句匹配，这条必须写全，否则英文站只显示中文原文
    '搜作品、作者、关键词，例如「开源作品」 · 任意页面按 / 快捷搜索': 'Search works, makers or keywords, e.g. "open source" · press / on any page to search',
    '搜作品、作者、关键词': 'Search works, makers or keywords',
    '找到这些': 'Found these',
    '查看全部结果': 'View all results',
    '最近搜索': 'Recent searches',
    '清空': 'Clear',
    '在搜这些': 'Trending searches',
    '找不到？说一句话，让「找找」帮你翻': "Can't find it? Describe it and let Finder help",

    /* ---------- 首页 hero / 精选 / 列表 ---------- */
    '独立开发者作品库': 'A Library of Independent Makers',
    // hero 三句之间靠 <br>/<span> 紧贴排版，中文没问题；英文词间必须留空格，
    // 所以译文自带一个尾空格——原文节点没有空格，写回后正好拼成一句话。
    '每一个用心的作品，': 'Every work made with care, ',
    '都值得': 'deserves ',
    '被更多人看见': 'to be seen by more people',
    // 2026-12-03 站长截图指出副标题仍是中文：词典按整句精确匹配，这句定位原句没收录，
    // 里面「智能体、软件与游戏」只是被选中高亮，不是单独的文本节点，做子串替换也翻不到。
    '收录独立开发者与小团队自制的网站、小程序、智能体、软件与游戏。':
      'Websites, mini programs, AI agents, software and games made by independent developers and small teams.',
    // 2026-12-03 同一张截图里同排第二枚直达链接漏翻：另外两枚（提交作品/开源好物）早有词条，
    // 这枚当时没加；title 一起补，免得鼠标悬停还是中文。
    '投递灵感': 'Share an idea',
    '去造梦酒馆投递灵感': 'Head to the Tavern to share an idea',
    '大家的作品': 'Works from the community',
    '小程序版更顺手 ›': 'Try the Mini Program version ›',
    '点亮灯火': 'light up lanterns',
    '本周精选': 'Featured This Week',
    '酒馆最热': 'Tavern Favorites',
    '去酒馆 ›': 'Tavern ›',
    '随便逛逛': 'Just browsing',
    '最新': 'Latest',
    '最热': 'Hottest',
    '记住': 'Remember',
    // 2026-12-07 站长截图指出筛选条这枚下拉仍是中文；词典按整句精确匹配。
    '更多筛选': 'More filters',
    '全部作品': 'All Works',
    '加载中…': 'Loading…',
    '清空搜索 ×': 'Clear search ×',
    '大家在找': 'Trending now',
    '4 列': '4 columns',
    '5 列': '5 columns',
    '6 列': '6 columns',
    '机会均等': 'Equal chance',
    '这样才算「看过」': 'What counts as "seen"',
    '看过的不再推给你': 'Seen works will not be suggested again',
    '看遍全站之后': 'After you have seen everything',
    '先看没看过的': 'See unseen works first',
    '看过的先让位': 'Seen works step aside',
    '剩下的不够一屏': 'Fewer than a screen left',
    '想从头再看一遍': 'Start over',
    '清空已看': 'Clear history',
    '随便逛逛 · 排序规则': 'Just Browsing · How sorting works',
    '没有找到作品，换个关键词或分类试试？': 'No works found. Try another keyword or category.',
    '字面对不上，可能只是说法不一样': 'No literal match — maybe just different wording',
    '让「找找」用一句话帮我找': 'Let Finder help with one sentence',

    /* ---------- 卡片 / 详情弹窗 ---------- */
    '一眼看懂': 'At a Glance',
    '适合谁': 'Who it is for',
    '作者的其他作品': 'More by this maker',
    '相关作品': 'Related works',
    '打开作品': 'Open work',
    '源码': 'Source',
    '收藏': 'Save',
    '已收藏': 'Saved',
    '送灯火': 'Send lanterns',
    '分享': 'Share',
    '评论': 'Comments',
    '整理进合集': 'Add to collection',
    '推荐': 'Promote',
    '编辑': 'Edit',
    '查看小程序详情页效果': 'Preview the Mini Program detail page',
    '小程序详情页': 'Mini Program detail page',
    '开发中': 'In progress',
    '设置': 'Settings',
    '我的主页': 'My profile',

    /* ---------- 发现页 ---------- */
    '平台专区': 'Platforms',
    '分类专区': 'Categories',
    '海外专区': 'Global',
    '海外': 'Global',
    '加载全部作品': 'Load all works',
    '记住筛选条件': 'Remember filters',

    /* ---------- 底部 Tab ---------- */
    '橱窗': 'Showcase',
    '我的': 'Me',

    /* ---------- 页脚 ---------- */
    '作品合集': 'Collections',
    '这份合集还没有可展示的作品': 'This collection has no works to show yet',
    '关于本站': 'About',
    '规则说明': 'Rules',
    '投放合作': 'Advertising',
    '海外站': 'Global Site',
    '软件精选': 'Featured Software',
    '造梦者书架': 'Maker Bookshelf',
    '开源好物': 'Open Source Picks',
    '意见建议': 'Feedback',
    '回到顶部': 'Back to top',

    /* ---------- 登录 / 注册弹窗（2026-12-03 站长追加：中英都要） ---------- */
    // 这些词条要么在 <template> 里（弹窗打开时才进 DOM，靠 MutationObserver 翻译），
    // 要么由 switchAuth()/按钮回调用 textContent 现写——同样走整句匹配，原文必须一字不差。
    '登录': 'Log in',
    '注册': 'Sign up',
    '登录造梦橱窗': 'Log in to DreamCase',
    '注册造梦橱窗': 'Join DreamCase',
    '登录后才能投稿 · 作品上显示的是你的昵称，随时能改':
      'Sign in to submit a project · your nickname appears on your works and can be changed anytime',
    '账号 / 登录名 / 邮箱 / 手机号': 'Username / login name / email / phone',
    // 输入框宽度只够一行，长 placeholder 会被浏览器截成省略号，这里压短
    '用户名、登录名，或绑定的邮箱 / 手机号': 'Username, email or phone',
    '密码': 'Password',
    '显示 / 隐藏密码': 'Show / hide password',
    '一键注册并登录': 'Create account and log in',
    '不对，换个用户名': 'No, use a different username',
    '还没有账号？': 'No account yet?',
    '注册一个 →': 'Sign up →',
    '忘记密码？': 'Forgot password?',
    '用手机号 / 邮箱验证码注册 →': 'Sign up with a phone / email code →',
    '用户名（2-50 位，只用于登录）': 'Username (2-50 characters, for login only)',
    '可用中文、字母、数字、下划线，也可直接用手机号或邮箱当账号，不分大小写。不能用 admin、官方、客服、管理员这类容易被当成站方的名字。':
      'Chinese characters, letters, digits and underscores are allowed; your phone number or email can also be used as the account, case-insensitive. Names like admin, official or support that could be mistaken for the site are not allowed.',
    '昵称（作品上显示这个名字）': 'Nickname (shown on your works)',
    '不改就先用用户名': 'Leave blank to use your username',
    '随机换一个昵称': 'Generate another nickname',
    '换一个': 'Another',
    '密码（至少 6 位）': 'Password (at least 6 characters)',
    '手机号': 'Phone number',
    '手机号（实名核验，之后登录不再验）': 'Phone number (one-time identity check; not needed to log in)',
    '核验一次，永久有效。号码加密保存，不出现在主页和作品里。':
      'One-time check, valid forever. Your number is encrypted and never shown on your profile or works.',
    '11 位大陆手机号': '11-digit mainland China phone number',
    '短信验证码': 'SMS code',
    '6 位数字': '6 digits',
    '获取验证码': 'Get code',
    '注册并登录': 'Sign up and log in',
    '已有账号？': 'Already have an account?',
    '去登录 →': 'Log in →',
    '改用手机号 / 邮箱验证码注册 →': 'Use a phone / email code instead →',
    '用一个手机号或邮箱注册，验证码通过即建号；以后用「手机号 / 邮箱 + 密码」登录。':
      'Sign up with a phone number or email. Your account is created once the code is verified; log in with phone/email and password afterwards.',
    '注册方式': 'Sign-up method',
    '邮箱': 'Email',
    '不改就先用随机名': 'Leave blank to use a random name',
    '密码（至少 6 位，注册后用它登录）': 'Password (at least 6 characters; use it to log in)',
    '验证码': 'Verification code',
    '验证并注册': 'Verify and sign up',
    '普通注册 →': 'Standard sign-up →',
    '或': 'or',
    // 第三方按钮宽度按中文四字定死，英文长句会被截断——用短词，别去改布局
    '微信扫码登录': 'WeChat QR login',
    '使用 GitHub 登录': 'GitHub login',
    '使用 Google 登录': 'Google login',
    '微信扫码登录二维码': 'WeChat QR code for login',
    '二维码加载中…': 'Loading QR code…',
    '微信扫一扫 · 手机上确认后电脑自动登录': 'Scan with WeChat, then confirm on your phone to log in here',
    '保存二维码到相册': 'Save QR code to album',
    '二维码已过期，': 'QR code expired, ',
    '刷新重试': 'Refresh',
    '返回账号密码登录': 'Back to password login',
    // 按钮提交中的瞬时文案：JS 直接写 textContent，新增文本节点同样靠 observer 翻译
    '登录中...': 'Logging in...',
    '注册中...': 'Signing up...',
    '注册中…': 'Signing up…',
    '发送': 'Send',
    '发送中…': 'Sending…',
    '核验中…': 'Verifying…',
    '核验并继续': 'Verify and continue',
    '正在生成登录码…': 'Generating login code…',
    '请稍候…': 'Please wait…',
    '重新获取': 'Resend',
    '网络异常，稍后再试': 'Network error, please try again later',

    /* ---------- 通用表单 / 动作 ---------- */
    '确定': 'Confirm',
    '关闭': 'Close',
    '保存': 'Save',
    '删除': 'Delete',
    '提交': 'Submit',
    '返回': 'Back',
    '返回首页': 'Back to home',
    '下一页': 'Next',
    '上一页': 'Previous',
    '重试': 'Retry',
    '加载失败，稍后再来': 'Failed to load, please try again later',
    '没有找到作品': 'No works found',
    '取消壁纸': 'Remove wallpaper',
    '设为壁纸': 'Set as wallpaper',
    '收笔 ✕': 'Done ✕'
  };

  // 分类名（站头下拉与发现页筛选都用同一口径；与海外页 global.js 的分类表一致）
  var CAT = {
    '全部': 'All', '效率工具': 'Productivity', '生活助手': 'Daily Life',
    '内容创作': 'Content Creation', '学习教育': 'Education', '娱乐游戏': 'Games & Fun',
    '开发工具': 'Developer Tools', '自媒体工具': 'Creator Tools', '音乐媒体': 'Music',
    '手工 DIY': 'DIY & Crafts', '亲子时光': 'Family & Kids', '刷题网站': 'Exam Prep',
    '悠闲放松': 'Relaxation', '玄学占卜': 'Fortune', '广播播客': 'Podcasts',
    '众言社区': 'Community', '日常办公': 'Office', '导航系统': 'Navigation',
    '户外运动': 'Outdoors', '个人博客': 'Blogs', '创作设计': 'Design',
    '行业应用': 'Industry', '互动游戏': 'Interactive', '生活决策': 'Life Choices',
    '实体生意': 'Local Business', '客户拓展': 'Sales', '办公助手': 'Office Tools',
    '求职帮手': 'Job Hunting', '图片处理': 'Image Tools', '3D效果': '3D',
    '解压放松': 'Stress Relief', '卡牌游戏': 'Card Games', '旅游观光': 'Travel',
    '知识科普': 'Knowledge', '导航网站': 'Directories', '聊天工具': 'Chat',
    '广告联盟': 'Ad Networks', '图像工具': 'Image', '视频创作': 'Video',
    '创意设计': 'Creative Design', '办公效率': 'Workflow', 'AI智能体': 'AI Agents',
    '文本创作': 'Writing', '编程开发': 'Programming', '音频工具': 'Audio',
    '记账工具': 'Budgeting', '短剧生成': 'Short Drama', '设计工具': 'Design Tools',
    '基金股票': 'Investing', '节日工具': 'Holidays', '抽签工具': 'Random Picker'
  };
  Object.keys(CAT).forEach(function (k) { if (!(k in DICT)) DICT[k] = CAT[k]; });

  // 站头导航的提示气泡（写在 data-tip / aria-label 上）
  var TIPS = {
    '作品热度排行：访客、收藏、评论、灯火加权计分，每周换一届':
      'Weekly ranking by visits, saves, comments and lanterns',
    '说出你想要的作品，等创作者认领实现；也能闲聊、安利、分享':
      'Ask for a project and let makers pick it up — or just hang out',
    '认识认真造梦的创作者，看他们的作品与访客':
      'Meet the makers and browse what they have built',
    '按平台和分类逛作品——iOS、安卓、小程序、游戏、效率工具都在这儿':
      'Browse by platform and category: iOS, Android, mini programs, games and tools',
    '前往作品榜单': 'Go to the ranking',
    '前往造梦酒馆': 'Go to the Tavern',
    '前往创作者页': 'Go to creators',
    '前往发现页': 'Go to discover',
    '发布：提交作品 / 找工具 / 发一条 / 推荐自己的作品 / 企业产品入驻':
      'Publish: submit a project / find a tool / post / promote / list a product',
    '挑一张壁纸铺满整站（只对你自己生效）': 'Pick a wallpaper for the whole site (only visible to you)',
    '换一套配色，只在这台设备上生效': 'Change the color theme on this device',
    // 2026-12-11 落笔成画/整站壁纸下架后，头部只剩这一项，title 换成「外观主题」
    '外观主题': 'Appearance theme',
    '装扮：落笔成画 / 整站壁纸': 'Decorate: ink painting / site wallpaper',
    '小程序：扫小程序码': 'Mini Program: scan the code',
    '小程序：去小程序介绍页': 'Mini Program: learn more',
    '公众号：扫二维码': 'WeChat Blog: scan the QR code'
  };
  Object.keys(TIPS).forEach(function (k) { if (!(k in DICT)) DICT[k] = TIPS[k]; });

  // aria-label 里是整句「X：Y」的，单独建表：这类不会作为文本节点出现
  var ARIA = {
    '榜单：作品的热度排行，访客、收藏、评论、灯火加权计分，每周换一届':
      'Ranking: weekly popularity by visits, saves, comments and lanterns',
    '造梦酒馆：说出你想要的作品，等创作者认领实现，也能闲聊、安利、分享':
      'Tavern: ask for a project, share and chat',
    '创作者：认识认真造梦的创作者，看他们的作品与访客':
      'Creators: meet makers and see their works',
    '发现：按平台和分类逛作品，iOS、安卓、小程序、游戏、效率工具都在这儿':
      'Discover: browse works by platform and category',
    '打开作品：': 'Open work: '
  };
  Object.keys(ARIA).forEach(function (k) { if (!(k in DICT)) DICT[k] = ARIA[k]; });

  var LANG_KEY = 'zm-ui-lang';
  var ATTRS = ['title', 'placeholder', 'aria-label', 'data-tip', 'alt'];
  // 被翻过的节点/属性原文，切回中文时按它还原
  var textOrig = new WeakMap();
  var attrOrig = new WeakMap();
  var lang = 'zh';
  var observing = false;

  function $(id) { return document.getElementById(id); }
  function isEnUrl() { return /^\/en(\/|$)/.test(location.pathname); }
  function readLang() {
    // 2026-12-04 全站 /en 前缀：地址带 /en 就是英文面，优先级最高（爬虫/分享链接
    // 直接进英文页靠它，不能让 localStorage 偏好把服务端声明的 en 改回中文）。
    if (isEnUrl()) return 'en';
    var saved = 'zh';
    try { saved = localStorage.getItem(LANG_KEY) || 'zh'; } catch (e) { /* 隐私模式没存储就用中文 */ }
    var q = null;
    try { q = new URLSearchParams(location.search).get('lang'); } catch (e) { /* 老浏览器忽略 */ }
    if (q === 'en' || q === 'zh') {
      saved = q;
      try { localStorage.setItem(LANG_KEY, q); } catch (e) { /* 存不上不影响本次 */ }
    }
    return saved === 'en' ? 'en' : 'zh';
  }
  function writeLang(v) {
    try { localStorage.setItem(LANG_KEY, v); } catch (e) { /* 忽略 */ }
    // 同步到 URL：英文面走 /en 前缀（中文路径前加 /en，/ → /en），中文面去掉前缀。
    // 只 replaceState 不刷新，分享出去的链接就是当前语言的地址。
    try {
      var u = new URL(location.href);
      if (v === 'en' && !isEnUrl()) {
        u.pathname = u.pathname === '/' ? '/en' : '/en' + u.pathname;
      } else if (v === 'zh' && isEnUrl()) {
        u.pathname = u.pathname.replace(/^\/en/, '') || '/';
      }
      u.searchParams.delete('lang');   // 旧 ?lang=en 口径淘汰，统一成路径
      history.replaceState(history.state, '', u.pathname + u.search + u.hash);
    } catch (e) { /* file:// 等场景跳过 */ }
  }

  function originalText(node) {
    var o = textOrig.get(node);
    if (o === undefined) o = node.nodeValue;
    return o;
  }
  function applyText(node) {
    if (!node || node.nodeType !== 3) return;
    var raw = node.nodeValue;
    if (!raw || !raw.trim()) return;
    // 已经是英文译文：别再写，否则 MutationObserver 会来回触发（12-02 死循环坑）
    var o = originalText(node);
    var target = lang === 'en' ? (DICT[o.trim()] || o) : o;
    if (raw === target) {
      if (lang === 'en' && o.trim() !== target.trim()) textOrig.set(node, o);
      return;
    }
    if (lang === 'en' && DICT[o.trim()]) textOrig.set(node, o);
    node.nodeValue = target;
  }
  function applyAttr(el) {
    if (!el || el.nodeType !== 1) return;
    var store = attrOrig.get(el);
    if (!store) { store = {}; attrOrig.set(el, store); }
    for (var i = 0; i < ATTRS.length; i++) {
      var a = ATTRS[i];
      var cur = el.getAttribute(a);
      if (cur == null) continue;
      if (!(a in store)) store[a] = cur;
      var o = store[a];
      // 属性值可能由中文拼上数字（如「共 48 件」），整句匹配不到就原样留着
      var target = lang === 'en' ? (DICT[o.trim()] || o) : o;
      if (cur !== target) el.setAttribute(a, target);
    }
  }
  function applyTree(root) {
    if (!root) return;
    if (root.nodeType === 3) { applyText(root); return; }
    if (root.nodeType !== 1) return;
    applyAttr(root);
    // 跳过脚本/样式：里面有中文注释和字符串，翻了会改坏代码
    var tag = root.tagName && root.tagName.toLowerCase();
    if (tag === 'script' || tag === 'style' || tag === 'noscript' || tag === 'textarea') return;
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null, false);
    var n;
    while ((n = walker.nextNode())) applyText(n);
    var all = root.querySelectorAll ? root.querySelectorAll('*') : [];
    for (var i = 0; i < all.length; i++) {
      var t = all[i].tagName && all[i].tagName.toLowerCase();
      if (t !== 'script' && t !== 'style' && t !== 'noscript' && t !== 'textarea') applyAttr(all[i]);
    }
  }

  /* ---------- 站头「中 / EN」胶囊 ---------- */
  var pillEl = null;   // 持有节点引用：innerHTML 冲掉胶囊后 DOM 里查不到，得靠它重新归位
  function buildPill() {
    if (pillEl && pillEl.parentNode) return;
    if ($('zmLangSwitch')) return;
    var box = document.createElement('div');
    pillEl = box;
    box.id = 'zmLangSwitch';
    box.className = 'zm-lang-switch';
    box.innerHTML = '<button type="button" class="zm-lang-btn" data-lang="zh" title="Switch to Chinese">中</button>' +
      '<button type="button" class="zm-lang-btn" data-lang="en" title="Switch to English">EN</button>';
    box.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-lang]') : null;
      if (!b) return;
      var v = b.getAttribute('data-lang');
      if (v === lang) return;
      // 2026-12-04 全站 /en：/en 与 /en/column 是服务端手写的英文 SSR 页，结构和中文版
      // 完全不同，只能整页跳转让服务端重渲染；其余页面（/w、/discover…）中英共用一套 DOM，
      // 无刷新换 DOM 即可（爬虫直接拿服务端标签，不点按钮，SEO 不受影响）。
      var p = location.pathname;
      var specialPage = /^\/en(\/column)?\/?$/.test(p) || p === '/column' || p === '/';
      writeLang(v);   // 先把地址栏换成目标语言前缀（/en/... ↔ /...）
      if (specialPage) {
        try { location.reload(); } catch (e2) { /* 忽略 */ }
        return;
      }
      lang = v;
      document.documentElement.setAttribute('lang', v === 'en' ? 'en' : 'zh-CN');
      syncPill();
      // 全量重扫：切回中文要把译文还原成 WeakMap 里的原文
      applyTree(document.body);
      // 通知其它模块（如首页按语言调整推荐口径）重绘
      try { window.dispatchEvent(new CustomEvent('zmlangchange', { detail: { lang: v } })); } catch (e2) { /* 忽略 */ }
    });
    // 挂在铃铛左边（2026-12-03 站长定）：中/EN → ＋发布（09-bar.js 搬进来）→ 铃铛 → 签到/灯火 → 头像。
    // 铃铛是账户区的第一个渲染元素（02-auth.js renderAuthBox），插它前面正好落在整组最左；
    // 游客态只有登录按钮、独立页只有 .sh-login/.sh-user，退到 authBox 第一个元素前，视觉上仍是语言在最左。
    mountPill(box);
    syncPill();
  }
  function mountPill(explicitBox) {
    // 首次构建时 box 还没进 DOM；被 innerHTML 冲掉后 DOM 里也查不到——都靠闭包引用
    var box = explicitBox || pillEl || $('zmLangSwitch');
    var auth = $('authBox');
    if (!box) return;
    if (!auth) { document.body.insertBefore(box, document.body.firstChild); return; }
    // 首页登录态：铃铛在 authBox 内，插它前面；别用 id 认（首绘快照和 app.js 的 id 不同）
    // 2026-12-03 修：发布按钮归位到账户区后（中/EN → 发布 → 铃铛），
    // 若还死锚铃铛前，胶囊会被插到发布按钮右边，和 app.js 的归位互相挤。
    // 改成优先锚发布按钮前、退回铃铛前——守卫判「紧挨锚点左边」，两边一致就不会打架。
    var pub = auth.querySelector('#pubWrap');
    var bell = auth.querySelector('.notice-entry') || auth.querySelector('#noticeBtn');
    var anchor = pub || bell || auth.firstElementChild;
    if (anchor === box) return;               // 已经在最左，别动
    if (box.parentNode === auth && box.nextElementSibling === anchor) return; // 已在锚点左边
    if (anchor) auth.insertBefore(box, anchor);
    else auth.appendChild(box);
  }
  function syncPill() {
    var box = pillEl || $('zmLangSwitch');
    if (!box) return;
    Array.prototype.forEach.call(box.querySelectorAll('[data-lang]'), function (b) {
      var on = b.getAttribute('data-lang') === lang;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }
  function ensureStyle() {
    if ($('zmI18nStyle')) return;
    var css = [
      '.zm-lang-switch{display:inline-flex;align-items:center;gap:2px;padding:2px;border:1px solid rgba(107,60,228,.16);border-radius:999px;background:rgba(255,255,255,.7);flex:none;vertical-align:middle}',
      '.zm-lang-btn{border:0;background:transparent;color:#6b6b80;font-size:12px;line-height:1;font-weight:600;padding:5px 7px;border-radius:999px;cursor:pointer;white-space:nowrap}',
      '.zm-lang-btn:hover{color:var(--primary,#5b5bd6)}',
      '.zm-lang-btn.on{background:var(--primary,#5b5bd6);color:#fff}',
      '@media(max-width:640px){.zm-lang-switch{position:fixed;left:10px;top:10px;z-index:93;background:rgba(255,255,255,.92);box-shadow:0 3px 12px rgba(30,20,70,.12)}}'
    ].join('\n');
    var s = document.createElement('style');
    s.id = 'zmI18nStyle';
    s.textContent = css;
    document.head.appendChild(s);
  }

  function start() {
    // 独立英文页自带全英文 DOM 和自己的切换入口，别重复挂胶囊
    if (location.pathname === '/global' || location.pathname === '/global.html') return;
    lang = readLang();
    // 英文面（2026-12-03 /en）的 <html lang="en"> 由服务端声明（data-ssr-lang 标记），
    // 爬虫拿到的就是 en；这里只在用户「主动」切语言时才覆盖，初始 lang 跟服务端走，
    // 免得英文页被 i18n 初始化按 localStorage 偏好改回 zh-CN（语言声明与正文打架）。
    var ssrLang = document.documentElement.getAttribute('data-ssr-lang');
    if (!ssrLang) document.documentElement.setAttribute('lang', lang === 'en' ? 'en' : 'zh-CN');
    ensureStyle();
    buildPill();
    if (lang === 'en') applyTree(document.body);
    // SPA 切视图 / 详情弹窗 / 异步卡片都是新节点，只处理新增，不做全量轮询
    if (!observing && window.MutationObserver) {
      observing = true;
      new MutationObserver(function (records) {
        if (lang !== 'en') return;
        for (var i = 0; i < records.length; i++) {
          var r = records[i];
          for (var j = 0; j < r.addedNodes.length; j++) applyTree(r.addedNodes[j]);
          if (r.type === 'attributes' && r.target && r.target.nodeType === 1) applyAttr(r.target);
        }
      }).observe(document.body, {
        childList: true, subtree: true,
        attributes: true, attributeFilter: ATTRS
      });
    }
    // authBox 每次被 renderAuthBox() 整块重写都会冲掉胶囊；单独盯它，防抖后归位。
    // 独立 observer + setTimeout 是为了不和上面的 body observer 互相触发（刚才踩过递归坑）。
    var authEl = $('authBox');
    if (authEl && window.MutationObserver) {
      var repaintTimer = null;
      new MutationObserver(function () {
        if (repaintTimer) return;
        repaintTimer = setTimeout(function () {
          repaintTimer = null;
          try { mountPill(); syncPill(); } catch (e) { /* 归位失败就保持现状，别影响页面 */ }
        }, 0);
      }).observe(authEl, { childList: true });
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();

  // 给业务模块读当前语言用（只暴露只读入口，别让外部改 lang 绕过同步）
  window.ZMI18n = {
    isEn: function () { return lang === 'en'; },
    lang: function () { return lang; },
    t: function (zh) { return lang === 'en' ? (DICT[zh] || zh) : zh; }
  };
})();
