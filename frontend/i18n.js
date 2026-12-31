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
    // 2026-12-30 站长定：PC 顶导「酒馆」改名「社区」（仍指向 /bar）；底栏与页面内文案暂沿用酒馆
    '社区': 'Community',
    '创作者': 'Creators',
    '专区': 'Discover',
    '主题': 'Topics',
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
    '作品搜索': 'Works search',
    'AI找找': 'AI find',
    '专题': 'Topic',
    '需求': 'Need',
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
    // 2026-12-23 标题右侧「独立作品 · 持续更新」按钮（含 title / aria-label）
    '独立作品 · 持续更新': 'Indie works · Updated daily',
    '查看最近持续上架的新作品': 'See newly listed works',
    '独立作品，持续更新，查看最近上架的新作品': 'Indie works, updated daily — see recently listed works',
    // 2026-12-16 老访客首屏收缩：H1 里那对收起/展开 hero 的按钮（各由 .returning 决定显示）
    '展开介绍': 'Show intro',
    '展开首页完整介绍': 'Show the full homepage intro',
    '收起介绍': 'Hide intro',
    '收起首页完整介绍': 'Hide the full homepage intro',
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
    // 2026-12-24：结果页出口改成「退出搜索，看全部作品 ×」，把「退出搜索后回到全部作品」说透
    '退出搜索，看全部作品 ×': 'Exit search · show all works ×',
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
    // 2026-12-29：注册用户名长提示改为「不符合哪条只提示哪条」，补齐逐条提示的英文翻译
    '用户名需 2-50 位': 'Username must be 2-50 characters',
    '用户名只能用中文、字母、数字、下划线或 emoji': 'Use only Chinese characters, letters, digits, underscores or emoji',
    '账号名不能全是 emoji': 'Username cannot be all emoji',
    '账号名最多 3 个 emoji': 'Username can contain at most 3 emoji',
    '账号名不能全是符号': 'Username cannot be all symbols',
    '账号名不能只有数字和下划线': 'Username cannot be only digits and underscores',
    '账号名不要用连续重复的字符': 'Avoid 4 or more repeated characters in a row',
    '这个名字不可用，换一个吧': 'This name is unavailable, please pick another',
    '这个名字容易被误认为站方，换一个吧': 'This name may be mistaken for the site staff, please pick another',
    '名字里不要留联系方式或推广语': 'Do not include contact details or promotional text',
    '名字里不要带网址': 'Do not include a URL',
    '名字里不要留联系方式': 'Do not include contact details',
    '用户名包含敏感词，换一个吧': 'Username contains a restricted word, please pick another',
    '用户名已被占用（不区分大小写）': 'Username is already taken (case-insensitive)',
    '这个手机号已被绑定其他账号，不能直接当账号名': 'This phone number is bound to another account',
    '这个邮箱已被绑定其他账号，不能直接当账号名': 'This email is bound to another account',
    '这个用户名刚被别人用作个性地址，换一个吧': 'This username is taken as a profile address, please pick another',
    '这个用户名和站内的账号 ID 撞了，换一个吧': 'This username conflicts with an account ID, please pick another',
    '昵称（作品上显示这个名字）': 'Nickname (shown on your works)',
    // 2026-12-29：昵称挪到注册成功后的补全弹窗，可随机 / 自填 / 跳过；placeholder 与按钮沿用
    '点「随机」生成，或自己填一个': 'Click "Random" to generate, or type your own',
    '随机生成一个昵称': 'Generate a random nickname',
    '随机': 'Random',
    '起个展示名': 'Pick a display name',
    '作品上显示这个名字，以后也能在账号设置里改。': 'This name appears on your works. You can change it later in account settings.',
    '保存昵称': 'Save nickname',
    '保存中…': 'Saving…',
    '先跳过，用账号名展示': 'Skip for now, use my username',
    '填一个昵称，或点「随机」生成，也可以先跳过': 'Enter a nickname, click "Random", or skip for now',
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
    '收笔 ✕': 'Done ✕',

    /* ---------- 2026-12-14 /en 全页巡检补全（浏览器实测可见中文）---------- */
    // 为什么：这些是首页 SPA 视图里写死的界面文案（公告条/导航/筛选/角标/页脚/统计单位
    // 等），此前没进词典，英文页浏览器里仍显示中文。作品标题/简介/作者名/帖子正文是作者
    // 内容，按 12-03 口径保留中文，故意不收。属性整句匹配，带变量的句子收不到就原样留着。
    // 顶部公告条
    '新功能': 'New',
    '「昨日之星」上线了': '"Star of the Day" is here',
    '每天 0 点结算出全站冠军，昨天的星落在谁家？点开档案页看看。':
      'The site champion is settled at midnight. Wonder who got yesterday\'s star? Open the archive.',
    '去看看': 'Take a look',
    '站内公告': 'Site notice',
    '关闭这条公告': 'Dismiss notice',
    // 导航
    '每日之星': 'Star of the Day',
    '标签广场': 'Tag Plaza',
    '每日之星：每天 0 点结算的全站冠军，历届档案都在这':
      'Star of the Day: the site champion settled at midnight, with the full archive',
    '标签广场：按标签逛作品，关注感兴趣的标签':
      'Tag Plaza: browse works by tag and follow the ones you like',
    '每天 0 点结算的全站冠军，历届档案都在这': 'The site champion settled at midnight — full archive inside',
    '按标签逛作品，关注感兴趣的标签，有新作品会提醒你':
      'Browse works by tag and follow what interests you — get notified about new works',
    // 广告位界面词（投放文案属内容，保留中文；这里只翻按钮/角标）
    '活动': 'Promo',
    '了解更多 →': 'Learn more →',
    '关闭这条广告': 'Close this ad',
    '不想看，关掉': 'Close, not interested',
    '不想看，关掉这条推荐': 'Close this recommendation',
    // 首页 hero / 找找
    '用': 'Use ',
    '找找': 'Finder',
    '深入探索': 'Explore further',
    '说不清叫什么？用一句话描述你想找的东西，找找去站里翻给你':
      'Can\'t remember the name? Describe what you want in one sentence and Finder will search the site',
    // 统计区单位与标题
    '此刻站里': 'Right now on the site',
    '站点数据': 'Site statistics',
    '件作品': ' works',
    '位创作者': ' makers',
    '位访客': ' visitors',
    '次作品浏览': ' work views',
    '次跳转外链': ' outbound clicks',
    '未来 7 天，还有': 'In the next 7 days, ',
    '件新作排队上架': ' new works are queued',
    '数据': 'Data',
    '昨日之星': 'Star of the Day',
    '亚军': 'Runner-up',
    '季军': 'Second runner-up',
    '今日': 'Today',
    '累计': 'Total',
    '网页': 'Web',
    '已运营': 'Running for',
    '双端累计': 'Combined total',
    '累计有多少人打开过：同一个人只算 1 个，作者本人打开不计':
      'Total unique visitors who opened it: one count per person, the author\'s own visits excluded',
    '累计被打开的次数：同一个人反复打开也会累加':
      'Total open count: repeat visits by the same person all add up',
    '被收藏的次数': 'Number of saves',
    '被点赞的次数：同一身份对同一作品只计 1 次，作者给自己点赞不计':
      'Number of likes: one per person per work, the author\'s own likes excluded',
    // 筛选 / 标签广场
    '形态': 'Format',
    '场景': 'Scenario',
    '分类': 'Category',
    '按标签逛逛': 'Browse by tag',
    '全部标签 ›': 'All tags ›',
    '不再展示': 'Hide',
    '每天更新': 'Updated daily',
    '⟳ 换一批': '⟳ Shuffle',
    '+ 关注': '+ Follow',
    '不再提示': 'Don\'t show again',
    '不再提示这个标签': 'Don\'t show this tag again',
    '收起整条标签导航，可在账号设置里恢复':
      'Collapse the whole tag bar; restore it in account settings',
    '默认每天换一批；点『换一批』马上再看一组；已关注或点过 × 的标签不再出现在这里，可在『全部标签』里管理关注':
      'Refreshes daily; tap Shuffle for another set. Followed or dismissed tags won\'t show here — manage them in All tags.',
    '勾选后记住上方形态/场景/分类/开源/时间这五项筛选，下次打开仍按它们显示；不勾则每次刷新都回到全部':
      'Remember the five filters above (format / scenario / category / open-source / time); uncheck to reset on refresh',
    // 角标 / 徽章
    '热': 'Hot',
    '新': 'New',
    '自荐': 'Self-pick',
    '企业认证': 'Verified business',
    '开源': 'Open source',
    '开放源代码': 'Open source',
    '试用后付费': 'Free trial, pay later',
    '付费作品（试用后付费）': 'Paid work (free trial, pay later)',
    'cli 命令行': 'CLI tool',
    '体验送 2000 盏': 'Try it, get 2,000 lanterns',
    '限时体验任务：注册这个产品、回传注册截图，审核通过送 2000 盏灯火，每人每任务一次':
      'Limited-time trial: sign up, send a registration screenshot, get 2,000 lanterns on approval — once per person per task',
    // 精选 / 编年史 / 酒馆入口
    '往期 ›': 'Past ›',
    '实时': 'Live',
    '造梦编年史 ›': 'Chronicle ›',
    '找✍️': 'Find ✍️',
    '作品排序说明': 'How works are ranked',
    '精选规则说明': 'Picks rules',
    '去造梦酒馆看更多': 'More in the Tavern',
    '看历届每日之星档案': 'Past Stars of the Day',
    '造梦橱窗大事记：这一路是怎么长起来的': 'DreamCase chronicle: how we got here',
    // 实时动态条
    '刚上架': 'Just listed',
    '有人点赞了': 'New like',
    // 视图 / 排序切换
    '排序方式': 'Sort by',
    '展示方式': 'View mode',
    '列表视图': 'List view',
    '卡片视图': 'Card view',
    '无图模式': 'No-image mode',
    // 推广 / 问卷 / 机器人 / 友链
    '我也想推荐自己的作品 →': 'I want to promote my work too →',
    '也想展示自己的作品': 'Want to showcase your work too',
    '查看已投放过的产品': 'See advertised products',
    '友情链接': 'Friends',
    '功能体验问卷': 'Feature experience survey',
    '哪里好用、哪里想改？告诉我们': 'What works well, what needs changing? Tell us',
    '花约 1 分钟告诉我们你的体验，全部题目选填':
      'About 1 minute — all questions optional',
    '企业入驻': 'List your business',
    '不收费，填一页资料，当场发布作品':
      'Free to list — fill in one page and publish your work right away',
    '嗨～需要帮忙吗？': 'Hi~ need a hand?',
    '按 / 搜索，也可以直接说「我想找……」': 'Press / to search, or just say what you are looking for',
    '想找的工具还没出现？去「许愿」说说看': 'Wish there were a tool for that? Leave a wish',
    '不知道看什么？去「榜单」捡点灵感': 'Not sure what to explore? Find inspiration on the leaderboard',
    '今天签到了吗？灯火攒着有用': 'Checked in today? Save up your lamps',
    '挖到好作品，别忘点个「推荐」': 'Found something great? Give it a recommendation',
    '每周只逛一会儿，也能跟上独立开发圈的新鲜事': 'A few minutes a week keeps you up with indie makers',
    '有想做的点子？先发出来聊聊': 'Have an idea? Post it and start a conversation',
    '喜欢就关注，更新了第一时间告诉你': 'Follow the works you love and never miss an update',
    '打开小住客（机器人）': 'Open the little resident (bot)',
    '提交你的作品': 'Submit your work',
    '站外收录的开源项目，只放外链': 'Open-source projects listed from elsewhere — external links only',
    // 页脚
    '© 2026 造梦橱窗': '© 2026 DreamCase',
    '邀请收录': 'Invite submissions',
    '投稿指南': 'Submission guide',
    '外宣指南': 'Outreach guide',
    '工具优惠': 'Tool deals',
    '合作洽谈': 'Partnerships',
    '站点地图': 'Sitemap',
    '往期周刊月刊': 'Past Weekly & Monthly Issues',
    '安装到桌面': 'Install to desktop',
    '小程序版体验更佳 ›': 'Better on Mini Program ›',
    'App 下载': 'Download App',
    '隐私政策': 'Privacy policy',
    '服务条款': 'Terms of Service',
    '定价': 'Pricing',
    '管理入口': 'Admin',
    '申请管理员': 'Apply as admin',
    '外观主题 ›': 'Appearance ›',
    '＋ 申请友链': '+ Apply for a link',
    // 2026-12-14 二轮巡检补漏（本地自测仍残留的界面文案）
    '广告': 'Ad',
    '本周热看': 'Trending this week',
    '站长精选': "Editor's pick",
    '收藏飙升': 'Saves surging',
    '本地': 'Local',
    '「造梦编年史」上线了': '"DreamCase Chronicle" is here',
    '从第一位造梦者到今天，站里发生的事都记在这条时间线上了：第一批作品、第一批被采纳的建议、第一批被点亮的人。点开看看，你出现在哪一天。':
      'From the first maker to today, everything that happened is on this timeline: the first works, the first accepted suggestions, the first people lit up. Open it and find the day you showed up.',
    '本站开源在': 'This site is open source at',
    '，欢迎 Star / PR · 服务器部署在': ' — stars and PRs welcome · hosted on',
    '阿里云': 'Alibaba Cloud',
    // 页脚六组分组名（fg-label，独立文本节点，整句安全）
    '逛逛': 'Browse', '参与': 'Join', '合作': 'Partner',
    '订阅': 'Subscribe', '客户端': 'Apps', '站务': 'Site',
    // 2026-12-14 三轮补漏：友链占位 / 统计单位 / 类型标签 / 站点说明
    '虚位以待': 'Slot open',
    // 统计格单位（独立 span 节点，整句只有单字，只命中这些单位节点）
    '次 /': ' /', '人': ' people', '天': ' days',
    '浏览器插件 ·': 'Browser extension ·',
    '收录独立开发者、创作者自制的网站、小程序、智能体、软件、游戏':
      'Websites, mini programs, AI agents, software and games made by independent developers and creators',

    /* ---------- 2026-12-22 /en/promote 与首页补全（浏览器实测可见中文）---------- */
    // 为什么：/en/promote 主体和首页右栏/专题/推广入口/页脚/小住客仍是中文，整页英文不完整。
    // 口径不变：只翻界面文案（含 title / aria-label / data-tip），作者标题/简介/帖子/友链描述原样。
    '选作品 → 挑位置 → 用灯火换；位置和用量都自己定': 'Pick a work → choose a spot → trade lanterns; you decide the placement and volume',
    '作品推广服务': 'Work promotion service',
    '先看真实成绩，再决定要不要投': 'See real results before deciding whether to promote',
    '查看投放效果 →': 'See campaign results →',
    '登录后才能投放：选一件自己的作品，用灯火换首页第一格、榜单、专区页这些位置上的曝光。': 'Sign in to promote: pick one of your works and trade lanterns for impressions on the first homepage slot, rankings, Discover and more.',
    '还没灯火？': 'No lanterns yet?',
    '注册送 100 盏': 'Get 100 lanterns on sign-up',
    '，签到、分享和开源作品的 star 也能攒。': '. You can also earn them by checking in, sharing, and getting GitHub stars on open-source works.',
    '先登录': 'Sign in first',
    '为什么开发这个推荐功能？': 'Why does this promotion feature exist?',
    '为了让还在认真往前走的产品被看见。投放的位置': 'So products that are still moving forward get seen. Each placement ',
    '最长挂 14 天就会自动下架': 'stays up for at most 14 days, then comes down automatically',
    '，谁也不能买断一个坑——榜上永远是最近还在往前推的作品，新东西永远有位置。': ' — no one can buy a spot forever. The boards always show works still being actively built, and there is always room for something new.',
    '愿意把作品放上全站人流量最大的位置，本身就说明这位作者': 'Putting a work on the busiest spot on the site already says this maker ',
    '认可自己的产品、还想继续把它打磨得更好': 'believes in their product and wants to keep improving it',
    '。这个位置，就是给这样的人留的。': '. This spot is reserved for people like them.',
    '投完发现点击率不太理想？先别急着加量：那多半说明作品页还有能改的地方——回头': 'Not happy with the click-through rate after a run? Don\'t rush to buy more: it usually means the work page itself can be improved — go back and ',
    '打磨打磨体验': 'polish the experience',
    '，或者想想': ', or think about ',
    '有没有更好的新点子': 'whether there is a better new idea',
    '。灯火一直在你账上，改好了随时带着更好的作品再来。': '. Your lanterns stay in your balance; come back anytime with a better version.',
    '怎么获得灯火？': 'How do I earn lanterns?',
    '最省事的是': 'The easiest way is ',
    '每天签到': 'checking in daily',
    '：网页右上角「签到」、小程序「我的」页的签到卡，点一下就行，7 天一共': ': tap "Check in" at the top right of the website or the check-in card on the Mini Program\'s "Me" tab. Over 7 days you get ',
    '100 盏': '100 lanterns',
    '。断一天就从第 1 天重新开始，已经拿到的不倒扣。': ' in total. Miss a day and the streak resets to Day 1, but you never lose lanterns already earned.',
    '最快的一招是': 'The fastest way is ',
    '把作品分享给朋友': 'sharing your work with friends',
    '：好友通过你的分享链接访问': ': a friend visiting through your share link earns ',
    '+1 盏': '+1 lantern',
    '扫码打开 +5 盏': '+5 lanterns for scanning a QR code',
    '（每人每天只计一次）、注册': ' (counted once per person per day), and signing up earns ',
    '+100 盏': '+100 lanterns',
    '一条分享链接就够：': 'One share link is all you need:',
    '去分享作品': 'Share a work',
    '投稿过审也有奖励（首件最多 +200 盏、之后每件 +50 盏），老账号绑定微信一次性 +300 盏。': 'Approved submissions earn rewards too (up to +200 lanterns for your first work, +50 for each after). Existing accounts linking WeChat get +300 lanterns once.',
    '拿到活动兑换码：': 'Have a promo code? ',
    '去兑换灯火': 'Redeem lanterns',
    '怎么扣灯火、能不能退？': 'How are lanterns spent, and can I get a refund?',
    '曝光包': 'Impression packs',
    '按「被看到」扣，用完自动下线；点开的人只计数、不另收费。没投完的随时能撤，剩下的按原价退回。位置都在真实访客每天经过的地方，先投一小档试试水，看数据再加量。': 'Charged per "seen", and the placement comes down automatically when used up. Clicks are counted but never billed separately. Cancel any time and unused lanterns are refunded at the original rate. Every spot sits where real visitors pass every day — start with a small pack, check the numbers, then scale up.',
    '一件作品可以同时投几个位置，': 'One work can run in several spots at once, and ',
    '每个位置单独计': 'each spot is billed separately',
    '：同一个人先在首页看到、点进详情又看到，就是两笔，各扣各自那一单——两块位置确实都露了面，不是同一笔重复收。同一笔投放哪怕在几个展示面都出现，同一个人一天也仍只扣一次。': ': if the same person sees it on the homepage, then again on the detail page, that is two charges, one for each placement — both spots genuinely showed the work, so it is not double-charging the same spot. Even if one placement appears in several surfaces, the same person is still charged only once per day for that placement.',
    '为什么值？只有真人真的看见了，才花你一盏灯火。': 'Why it\'s worth it: you only spend a lantern when a real person actually sees it.',
    '看见才算，没看见不收。': 'Seen means charged; unseen means free.',
    '作品卡要真的滚进屏幕、露出一半以上，才记一次。这一步由浏览器自带的 IntersectionObserver（可见性检测）盯着：挂在页面底部没滑到、轮播里还没轮到它，都不计数、也不扣灯火。': 'A work card counts only once it has actually scrolled into view with more than half visible. This is tracked by the browser\'s built-in IntersectionObserver (visibility detection): sitting at the bottom of the page before you scroll, or waiting its turn in a carousel, counts for nothing and costs no lanterns.',
    '同一个人不重复收。': 'No repeat charges for the same person.',
    '同一个访客一天只计一次（登录按账号、未登录按 IP），反复刷新、来回翻都不重复扣；超过当天上限后作品照常展示，但不再扣灯火，换来的次数只会被更多不同的人消耗。': 'Each visitor is counted once per day (by account when signed in, by IP otherwise). Refreshing or scrolling back and forth never charges twice. Once the daily cap is reached, the work keeps showing but no more lanterns are charged — the remaining impressions go to different people instead.',
    '自己看自己不收。': 'Viewing your own work is free.',
    '你打开自己的作品不消耗灯火，正在看的这件作品也不会在详情页里给自己推自己。': 'Opening your own work costs no lanterns, and a work will never promote itself on its own detail page.',
    '没用完能退。': 'Unused lanterns are refundable.',
    '额度用完自动下线；没投完随时可以撤下，剩下的按原价退回灯火，一分不差。投放期限到期还没投完，也会自动下线并退回。': 'The placement comes down automatically when the budget runs out; cancel any time before that and every unused lantern is refunded at the original rate, down to the last one. If the campaign expires before the budget is used, it also comes down and refunds automatically.',
    '只在推荐卡上算。': 'Only recommended cards are billed.',
    '只有带「推荐」角标的那张卡被看到、被点开才扣灯火。作品在「最新」「最热」「随便逛逛」里被正常浏览、点开、点赞收藏，都不扣你的灯火；投放也不会改变这几处的排序——不会让作品插队、也不会给它加分，那几处只按作品自己收到的赞、收藏、评论和真实访问排。': 'Only the card with the "Promoted" badge costs lanterns when seen or clicked. Normal browsing, opening, liking and saving in "Latest", "Hottest" or "Just Browsing" never costs you lanterns, and promoting does not change ranking there — no jumping the queue, no bonus points. Those lists are ordered purely by the work\'s own likes, saves, comments and real visits.',
    '按位置各算各的。': 'Each spot is billed on its own.',
    '一件作品同时投首页第一格和详情页，是两个位置：同一个人先在首页看到一次、点进详情又看到一次，就是两笔，各扣各自那一单。反过来，同一笔投放还可能在榜单页和酒馆、或在「随便逛逛」里多露一次面，同一个人一天仍只扣 1 次——露得多不会重复收。': 'Running a work in the first homepage slot and on the detail page means two spots: if the same person sees it once on the homepage and once on the detail page, that is two charges, one per placement. On the other hand, a single placement may also appear on the ranking or Tavern pages or in "Just Browsing"; the same person is still charged just once a day for it — extra visibility never means extra charges.',
    '一句话：灯火只花在「被真人看见」上，不为没人看的位置买单。': 'In one sentence: lanterns are only spent on "being seen by real people", never on spots nobody looks at.',
    '这个榜怎么算的？': 'How are these boards calculated?',
    '曝光最多': 'Most views',
    '点击最多': 'Most clicks',
    '点击率最高': 'Best CTR',
    '。三张切着看，每张榜下面写着这一榜的口径。': ' Switch between them; each board explains its own metric below.',
    '数字': 'The numbers ',
    '只算近 30 天别人在推广位上的曝光与点击': 'count only views and clicks on promoted spots by other people in the last 30 days',
    '——作者本人预览、自点不算，机器爬虫不算，作品在站内自然流量（首页、榜单、搜索等）里的浏览也不计入；': ' — the author\'s own previews and clicks, bots, and organic views elsewhere on the site (homepage, ranking, search, etc.) are all excluded; ',
    '访客按人去重': 'visitors are deduplicated by person',
    '，一个人看多少次都只算 1 个访客。点击率 = 点击 ÷ 曝光，': ', so however many times one person views it, they count as 1 visitor. Click-through rate = clicks ÷ views, ',
    '曝光满 30 次才参与排名': 'and at least 30 views are required to enter the ranking',
    '，样本太小的百分比不算数。': ' — percentages from tiny samples don\'t count.',
    '次曝光': ' views',
    '次点击': ' clicks',
    '点击率': 'CTR',
    '1 次曝光 = 作品被一位访客看到一次，同一个人一天看几次就计几次；旁边的人数是背后不同的访客，一个人看好几次也只算 1 个。': '1 view = the work was seen once by one visitor; the same person viewing several times a day counts several views. The number beside it is unique visitors behind those views — one person counts as 1 no matter how often they view.',
    '每一条都是花灯火投出来的。': 'Every entry here was promoted with lanterns.',
    '我也要投 →': 'I want to promote too →',
    '在投': 'Live',
    '看看你的广告出现在哪': 'See where your ads appear',
    '点一下新开页面，红框圈出这一位正在投的广告；小程序位在下面扫码看': 'Click to open a new page highlighting the live ad in this spot; scan the Mini Program codes below for in-app spots',
    '梦友推荐 · 点亮一天': 'Dreamer Pick · Light up a day',
    '查看效果 ↗': 'Preview ↗',
    '首页 · 第一格': 'Homepage · First slot',
    '首屏叠层卡': 'Above-the-fold overlay card',
    '榜单 · 右栏': 'Ranking · Right column',
    '酒馆 · 右栏': 'Tavern · Right column',
    '造梦者书架 · 右栏': 'Maker Bookshelf · Right column',
    '酒馆帖子 · 右栏': 'Tavern post · Right column',
    '专区页 · 第一格': 'Discover · First slot',
    '极简版 · 随便看看第一格': 'Lite mode · First browsing card',
    '一盏 · 专区第二排': 'One Lantern · Discover second row',
    '作品详情页 · 右栏': 'Work detail · Right column',
    '随机落点 · 六个网页端面': 'Random spot · Six web surfaces',
    '每日之星 · 右栏自荐': 'Star of the Day · Right column',
    '页脚 · 徽章位': 'Footer · Badge slot',
    '站头横幅': 'Header banner',
    '小程序位 · 扫码看真实位置': 'Mini Program spots · Scan to see the real placement',
    '小程序 · 首页第一格': 'Mini Program · First homepage slot',
    '正在生成小程序码…': 'Generating Mini Program code…',
    '扫开直达小程序首页：你的作品卡就在作品流第一格': 'Scan to open the Mini Program home: your work card sits in the first slot of the feed',
    '小程序 · 酒馆': 'Mini Program · Tavern',
    '扫开直达小程序造梦酒馆：你的卡位在页头下方、热搜板上方': 'Scan to open the Dream Tavern: your card sits below the header, above trending searches',
    '小程序 · 详情页': 'Mini Program · Detail page',
    '扫开直达小程序一件作品详情页：你的一行文字在评论区上方': 'Scan to open a work detail page: your line appears above the comments',
    '小程序 · 榜单一行': 'Mini Program · Ranking row',
    '扫开直达小程序星梦榜：你的一行文字在分段栏下方': 'Scan to open the Star Ranking: your line appears below the section bar',
    '小程序 · 发现一行': 'Mini Program · Discover row',
    '扫开直达小程序发现页：你的一行文字在平台/分类筛选下方': 'Scan to open Discover: your line appears below the platform/category filters',
    '投放过的商家': 'Advertisers',
    '和这些产品一起出现过': 'Featured alongside these products',
    '查看已投放过的产品 ›': 'See advertised products ›',
    '发现好用的独立作品：网站、小程序、软件与游戏。': 'Discover useful independent works: websites, mini programs, software and games.',
    '创作者入口': 'For makers',
    '有作品？发布并推广': 'Have a work? Publish and promote it',
    '把你的网站、小程序或': 'Put your website, mini program or ',
    '软件': 'software',
    '放进作品库，让同好第一时间发现它；也能用灯火换推荐位，让它被更多人看见。': ' into the library so fellow makers find it first; you can also trade lanterns for a featured spot to reach more people.',
    '推荐自己作品': 'Promote your work',
    '搜作品': 'Search works',
    'AI 找工具': 'AI Finder',
    '全部合集': 'All topics',
    '顺手的小工具凑一堆': 'Handy little tools in one place',
    '把想法变成能动起来的画面': 'Turn ideas into moving pictures',
    '天天在用的开发周边': 'Developer essentials you use every day',
    '查看每日之星档案': 'View the Star of the Day archive',
    '有人评论了': 'New comment',
    '即将上架': 'Coming soon',
    '排队中': 'In queue',
    '造梦星选 · 推广联盟': 'Dream Picks · Affiliate Program',
    '你的流量，也可以变现': 'Turn your traffic into income',
    '邀请好友得灯火，好友充值你得 30% 现金返现。': 'Invite friends for lanterns and earn 30% cash back on their top-ups.',
    '了解更多': 'Learn more',
    '3 列': '3 columns',
    '部分免费': 'Partially free',
    '一次买断': 'One-time purchase',
    '多形态': 'Multi-format',
    '浏览器插件': 'Browser extension',
    '作者自荐': 'Self-pick',
    '软件开发工具': 'Dev tools',
    '独立开发者': 'Indie makers',
    '智能体': 'AI agents',
    '推广联盟': 'Affiliate',
    '网站建设服务': 'Web building',
    '小程序开发': 'Mini Program dev',
    'AI视频创作': 'AI video',
    '低延迟控': 'Low latency',
    '保持唤醒': 'Keep awake',
    '笔记AI助手': 'AI notes',
    'AI面试助手': 'AI interview',
    '文件管理': 'File manager',
    '壁纸': 'Wallpaper',
    '质感背景': 'Textured background',
    '问卷': 'Survey',
    '群聊': 'Group chat',
    '监控': 'Monitoring',
    '商品信息': 'Product info',
    '图片': 'Images',
    '网站': 'Website',
    '压缩': 'Compression',
    '文件打包': 'File packing',
    '下载管理': 'Download manager',
    '多协议支持': 'Multi-protocol',
    '待办清单': 'To-do list',
    '今日上新': 'New today',
    '作品对比': 'Compare works',
    '年度盘点': 'Year in review',
    '热门友链': 'Popular friends',
    '更多友链': 'More friends',
    '小住客': 'Little resident',
    '在线': 'Online',
    '嗨，我是橱窗里的小住客，这几件事都能帮你：': 'Hi, I\'m the little resident of the showcase. I can help with these:',
    '找件工具': 'Find a tool',
    '帮我找作品': 'Find a work',
    '反馈': 'Feedback',
    '换个形象': 'Change look',
    '机器人': 'Bot',
    '造梦橱窗 最新作品': 'DreamCase — latest works',
    '描述你想要的东西，让 AI 帮你找': 'Describe what you need and let AI find it',
    '按主题逛作品：每个主题都有编号，从最热的开始排': 'Browse works by topic — numbered, hottest first',
    '按来访人数看看和造梦橱窗互链的站点，也欢迎申请': 'See sites linked with DreamCase by referrals — applications welcome',
    '按标签逛作品，关注感兴趣的标签': 'Browse works by tag and follow what interests you',
    '花 3 分钟告诉我们你的使用体验，无需登录': 'Tell us about your experience in 3 minutes — no sign-in needed',
    '去榜单看看热门作品': 'See popular works on the ranking',
    '即将上架的作品': 'Works coming soon',
    '下一批作品换批进度': 'Progress to the next batch of works',
    '用灯火给自己的作品换个推荐位': 'Trade lanterns for a featured spot for your work',
    '按键盘 / 键，任意页面都能快速搜作品': 'Press / on any page to search works quickly',
    '搜作品：点击搜索，或按键盘斜杠键 / 快速打开': 'Search works: click or press / to open quickly',
    'AI 找工具：说一句想要的，让 AI 帮你找': 'AI Finder: describe what you need and let AI help',
    '梦友推荐': 'Dreamer Pick',
    '花灯火把自己的作品点亮一天': 'Spend lanterns to light up your work for a day',
    '每次展示换 3 份合集，按曝光次数轮流上：一轮里每份合集各上一次，不按天、不按热度偏袒': '3 topics rotate per display, fair by impressions: each appears once per round, with no bias toward recency or popularity',
    '向左滑动': 'Swipe left',
    '向右滑动': 'Swipe right',
    '登录后管理自己的合集': 'Sign in to manage your collections',
    '统计规则与防刷说明': 'Statistics rules and anti-abuse notes',
    '推广联盟上线：邀请好友得灯火，好友消费你得 30% 现金返现': 'Affiliate program is live: invite friends for lanterns and earn 30% cash back on their spending',
    '已选筛选条件': 'Selected filters',
    '每行显示数量': 'Items per row',
    '每行 3 个（大图）': '3 per row (large cards)',
    '每行显示 3 个作品': 'Show 3 works per row',
    '每行 4 个（窗口变窄会自动减列）': '4 per row (auto-reduces on narrow screens)',
    '每行显示 4 个作品': 'Show 4 works per row',
    '再往下翻一批作品': 'Load another batch of works',
    '开启后滚到列表底部自动加载下一批，不用手点': 'When on, scrolling to the bottom loads the next batch automatically',
    '站外链接：在新窗口打开链滴 AI 话题': 'External link: open the LD246 AI topic in a new window',
    '书架分类': 'Bookshelf categories',
    '投稿到本站的开源作品里，GitHub star 达到 50 及以上的': 'Open-source works submitted here with 50 or more GitHub stars',
    '经过站方核验的企业产品，也跟普通作品一样参与榜单和随便看看，这里集中查看': 'Business products verified by the site join rankings and browsing just like any other work — see them all here',
    '统计周期': 'Statistics period',
    '找一位创作者…': 'Find a maker…',
    '按名字搜索创作者': 'Search makers by name',
    '书架分页': 'Bookshelf pagination',
    '最近上架的作品': 'Recently listed works',
    '造梦橱窗交流群': 'DreamCase Community Group',
    '造梦橱窗交流群微信二维码': 'DreamCase community WeChat QR code',
    '微信扫码加站长好友，备注「进群」，拉你进交流群。': 'Scan with WeChat to add the site owner; note "join group" to get invited.',
    '聊聊作品、提提建议，认识同路的独立开发者。': 'Talk about products, share feedback, and meet fellow indie makers.',
    '造梦橱窗小程序': 'DreamCase Mini Program',
    '造梦橱窗小程序码': 'DreamCase Mini Program QR code',
    '微信扫码打开小程序，逛作品、看动态、攒灯火。': 'Scan with WeChat to open the Mini Program — browse works, see updates and collect lamps.',
    '手机上随手翻，登录还能同步站内账号。': 'Browse on the go; sign in to sync with your site account.',
    '再看一批上榜作品': 'Load another batch of ranked works',
    '勾选后记住上方周期/排序/数量/形态/分类，下次打开榜单照旧；取消勾选会清掉已存的选择': 'Check to remember the period, sort, count, format and category above; unchecking clears your saved choices',
    '按类型看榜单': 'Filter ranking by type',
    '酒馆筛选': 'Tavern filters',
    '按主题看': 'Filter by topic',
    '发一条酒馆帖子': 'Post in the Tavern',
    '大编辑区，最多 20000 字': 'Large editor, up to 20,000 characters',
    '选个主题': 'Pick a topic',
    '自己起一个主题，最多 5 个字': 'Create your own topic, up to 5 characters',
    '5 字内': 'Up to 5 chars',
    '自定义主题，最多 5 个字': 'Custom topic, up to 5 characters',
    '我想要一个……（比如：能自动整理下载文件夹的小工具）': 'I want a tool that… (e.g. organizes my Downloads folder automatically)',
    '比如：希望能离线记录、导出成 PDF 给医生看，别做成必须联网的': 'E.g. works offline and exports to PDF for my doctor, no internet required',
    '标题：一句话说清你想聊什么': 'Title: one sentence on what you want to talk about',
    '帖子标题': 'Post title',
    '正文：展开说说……今天发现的好东西、踩到的坑、想问的问题': 'Body: tell us more — something great you found, a pitfall, or a question',
    '关联一件作品（选填）：粘贴作品页链接，或输入名字搜索': 'Link a work (optional): paste its URL or search by name',
    '移除关联': 'Remove link',
    '给这条闲聊挂一件已上架的作品，热门卡片上会显示入口': 'Attach a listed work to this chat so the trending card shows a link',
    '把这条闲聊归到一个话题下（也可以直接写 #话题）': 'Put this chat under a topic (or just write #topic in the text)',
    '给主页换一条背景': 'Change the homepage background',
    '修改我的昵称': 'Change my nickname',
    '把作者页链接换成好记的地址': 'Give your author page a memorable URL',
    '用你的灯火支持这位作者': 'Support this maker with lanterns',
    '给这位作者发私信': 'Send this maker a message',
    '看看自己的推荐记录：投在哪个位置、跑了多少、还能退多少': 'Your promotion history: placement, results and refundable lanterns',
    '灯火账本：签到、分享、看广告攒的，投放花掉的，都在这里': 'Lantern ledger: earned from check-ins, shares and ads, spent on promotions',
    '我关注的创作者：他们发新作品会在站内消息里提醒你': 'Makers you follow: get notified when they publish new works',
    '这台设备上看过的作品，换设备就没有；只当找回入口，不同步': 'Works viewed on this device only — a way to find them again, not synced across devices',
    '扫码在微信里打开自己的造梦橱窗小程序': 'Scan to open your DreamCase Mini Program in WeChat',
    '消息、勋章、邀请、屏蔽管理、账号设置都收在这里': 'Messages, badges, invites, blocks and account settings live here',
    '名片预览': 'Profile card preview',
    '输入标签名，回车或点添加关注': 'Enter a tag name and press Enter or click to follow',
    '要关注的标签名': 'Tag name to follow',
    '看看全部勋章和获取条件': 'See all badges and how to earn them',
    '邀请朋友来收录作品，你得充值返现和灯火奖励': 'Invite friends to submit works and earn cash back plus lanterns',
    '注销后账号与数据不可恢复': 'Deleting your account cannot be undone',
    '搜索作品': 'Search works',
    '进入对比模式：最多勾选 3 件作品并排看': 'Enter compare mode: select up to 3 works side by side',
    '退出对比模式': 'Exit compare mode',
    '主题页侧栏': 'Topic page sidebar',
    '换个方式逛': 'Browse another way',
    '其他合集': 'Other topics',
    '搜作品名或关键词，加入对比（最多 3 件）': 'Search by name or keyword to compare (up to 3 works)',
    '搜索要对比的作品': 'Search works to compare',
    '按时间范围看上新': 'Filter new works by time range',
    '推广与合作': 'Ads & partnerships',
    '阿里云·云大使：个人实名即可参加，现金返佣 10%–35%': 'Alibaba Cloud Ambassador: individuals can join, 10%–35% cash commission',
    '腾讯云推广者：新客首购返佣，老用户也有优惠': 'Tencent Cloud Partner: commission on new customers, deals for existing users too',
    '阿里云·云大使：个人实名即可参加': 'Alibaba Cloud Ambassador: open to verified individuals',
    'CakeGrowth：个人小站流量变现': 'CakeGrowth: monetize traffic on your personal site',
    '合集名字，比如「离线也能用的小工具」': 'Collection name, e.g. "Tools that work offline"',
    '一句话介绍（选填）': 'One-line intro (optional)',
    '搜标签，比如 AI、效率、记账': 'Search tags, e.g. AI, productivity, budgeting',
    '只调整这个标签的上新提醒，不影响关注': 'Only changes new-work alerts for this tag; does not unfollow it',
    '这些是与文章相关且您可能感兴趣的主题': 'Topics related to this article you may like',
    '底部导航': 'Bottom navigation',
    '落笔成画：点字生成水墨画': 'Ink painting: type words to generate ink art',
    '把当前画面设成站里的壁纸': 'Set the current artwork as the site wallpaper',
    '取消壁纸，换回原来的底色': 'Remove wallpaper and restore the default background',
    '收起落笔成画': 'Collapse ink painting',
    '点开看看本站小程序': 'Open our Mini Program',
    '页脚导航': 'Footer navigation',
    '查看全部友链，按来访人数分热门 / 最新 / 更多': 'See all friend links, sorted by referrals into Popular / Latest / More',
    '看看有哪些企业和个人在造梦橱窗投放过': 'See which businesses and individuals have promoted on DreamCase',
    '新合集名字，比如「离线也能用的小工具」': 'New collection name, e.g. "Tools that work offline"',
    '常驻：让小住客一直站在右下角，不再自动靠边': 'Pin: keep the little resident at the bottom right instead of stepping aside',
    '常驻右下角': 'Pin to bottom right',
    '收起小住客': 'Hide the little resident',
    '直接搜站内作品': 'Search works on this site',
    '说不出作品名也没事，用一句话描述，我去站里翻给你': 'Can\'t recall the name? Describe it in one sentence and I\'ll look through the site',
    '把本站装到桌面，点图标秒开': 'Install this site on your desktop for one-click access',
    '微信扫一扫 / 搜一搜「造梦橱窗」': 'Scan or search "造梦橱窗" in WeChat',
    '意见反馈，帮助我们把网站做得更好': 'Send feedback to help us improve the site',
    '打开小住客': 'Open the little resident',
    '去底部': 'Go to bottom',
    '找找：用一句话找作品': 'Finder: find a work in one sentence',
    '本功能由字节 火山引擎 免费支持，了解火山引擎': 'Powered for free by ByteDance Volcengine — learn more',
    '比如：能把录音转成文字的工具': 'E.g. a tool that transcribes audio to text',
    '描述你想找的东西': 'Describe what you are looking for',
    '当前位置': 'Current location',
    '点击全屏查看': 'Click to view full screen',
    '上一张': 'Previous',
    '上一张作品图片': 'Previous work image',
    '下一张': 'Next',
    '下一张作品图片': 'Next work image',
    '往左滚动': 'Scroll left',
    '缩略图向左滚动': 'Scroll thumbnails left',
    '往右滚动': 'Scroll right',
    '缩略图向右滚动': 'Scroll thumbnails right',
    '给这件作品点个赞': 'Like this work',
    '收藏后可在顶部「我的收藏」里找到': 'Saved works appear under "My Saves" at the top',
    '跳到评论区：说点什么，或向作者提问': 'Jump to comments: say something or ask the maker',
    '用灯火支持作者或这件作品': 'Support the maker or this work with lanterns',
    '看作者的主页': 'View the maker\'s profile',
    '生成一张带二维码的分享图，发朋友圈/小红书都行': 'Generate a share image with a QR code for Moments or Xiaohongshu',
    '复制这件作品的固定链接（干净地址，不带分享码）': 'Copy the permanent link (clean URL, no share code)',
    '把这件作品和别的作品并排对比': 'Compare this work with another side by side',
    '打开作品档案页：看公开数据、复制可嵌入的展示卡片': 'Open the work archive: public stats and embeddable cards',
    '按平台生成投稿文案，复制就能去外站投': 'Generate submission copy for each platform, ready to paste',
    '不再看这个作品（只对你生效）': 'Hide this work (only for you)',
    '作品违规？投诉给管理员核实处理': 'Report a violation to the moderators',
    '修改作品信息、图片和链接': 'Edit work details, images and links',
    '用灯火把这件作品换到首页、榜单等推荐位': 'Trade lanterns for a featured spot for this work',
    '只管理这件作品的兑换码：批量添加、查看领取情况': 'Manage redeem codes for this work only',
    '同步我名下所有开源作品的 GitHub star，按 1:1 换灯火': 'Sync GitHub stars of my open-source works, 1:1 for lanterns',
    '下架后别人看不到，只有你自己能看；数据保留，随时可重新上架': 'Unlisted works are visible only to you; stats are kept and you can relist anytime',
    '删除这件作品': 'Delete this work',
    '作者名片': 'Maker card',
    '就这件作品联系作者': 'Contact the maker about this work',
    '发言类型与快捷句': 'Comment type and quick phrases',
    '反馈 Bug：作者会收到通知': 'Report a bug: the maker will be notified',
    '提建议：作者会收到通知': 'Make a suggestion: the maker will be notified',
    '填入这句话，按「评论」发送': 'Fill this in and press "Comment" to send',
    '填入这句话，按「提问」发送': 'Fill this in and press "Question" to send',
    '填入这句话，按「建议」发送': 'Fill this in and press "Suggestion" to send',
    '填入这句话，按「Bug」发送': 'Fill this in and press "Bug" to send',
    '昵称（可不填）': 'Nickname (optional)',
    '取消回复': 'Cancel reply',
    '说点什么，或提出你的问题…': 'Say something, or ask your question…',
    '只有作品作者和你自己能看到这条': 'Only the work\'s maker and you can see this',
    '插入表情': 'Insert emoji',
    '不再在列表里看到这个作品': 'Hide this work from lists',
    '这个作者的每件作品都不再展示给我（含以后新发的）': 'Hide all works by this maker from me (including future ones)',
    '分类挂错了？告诉我们应该放哪个分类，核实后由我们调整': 'Wrong category? Tell us which one fits and we\'ll verify and adjust',
    '复制带你分享码的链接：好友通过它访问或注册，会算进你的分享成绩': 'Copy your share link: visits and sign-ups through it count toward your referrals',
    '发布步骤': 'Publishing steps',
    '关闭提示': 'Dismiss tip',
    '复制暗号发给作者': 'Copy the code and send it to the maker',
    '创建并选择新形态': 'Create and pick a new format',
    '列表里没有？输入新形态名，回车创建（如：浏览器主题）': 'Not in the list? Type a new format name and press Enter (e.g. Browser theme)',
    '标题写法提示': 'Title tips',
    '好记的名字，最长 20（汉字算 2），如：星空邮局': 'A memorable name, up to 20 chars (CJK counts as 2), e.g. Starlight Post Office',
    '它帮谁做什么，别重复作品名，20 字内，如：把心事寄给陌生人': 'Who it helps and what it does, under 20 chars, e.g. Send your thoughts to strangers',
    '输入新分类名称，回车确认': 'Type a new category name and press Enter',
    '审核通过后显示的作者名，不能填「匿名」': 'Author name shown after approval; "Anonymous" is not allowed',
    '从网站或 App Store 链接抓取图标': 'Fetch an icon from a website or App Store link',
    '鼠标停在这里或让它获得焦点时，按 Ctrl+C 复制图标': 'Hover or focus here and press Ctrl+C to copy the icon',
    '删除图标': 'Delete icon',
    '删除实况视频': 'Delete live video',
    '介绍一下：做什么用的、怎么体验、有什么亮点（支持 Markdown，切到「预览」看效果）': 'Introduce it: what it does, how to try it, highlights (Markdown supported; switch to Preview)',
    '它是什么 + 给谁 + 有什么用，如：独立开发者的作品发布清单，一次填完同步到 9 个平台': 'What it is + who it is for + what it does, e.g. a launch checklist that syncs to 9 platforms',
    '如：做出来的东西散在相册和朋友圈，过两周自己都找不到': 'E.g. things I build end up scattered in my camera roll and Moments',
    '如：手上有一两件作品、想让人看见的独立开发者': 'E.g. indie developers with one or two works who want them discovered',
    '输入关键词后回车添加，如：待办、番茄钟': 'Type a keyword and press Enter to add, e.g. to-do, Pomodoro',
    '删除二维码': 'Delete QR code',
    '比如：换新图标、修好了深色模式、加了导出功能': 'E.g. new icon, dark mode fixed, export added',
    '快捷搜索': 'Quick search',
    '有别人的种子？粘进来': 'Have someone else\'s magnet link? Paste it here',
    /* ---------- 2026-12-22 二轮补漏（专题名 / 卡片标签 / 运营文案 / 悬停）---------- */
    '截图与系统工具': 'Screenshots & System Tools',
    'AI 视频与短剧': 'AI Video & Short Drama',
    '开发者工具': 'Developer Tools',
    '建站与部署': 'Build & Deploy',
    '自己的东西自己托管': 'Host your own stuff',
    'AI 搜索与问答': 'AI Search & Q&A',
    '找答案、问问题、陪你练': 'Find answers, ask questions, practice',
    '阅读与书籍': 'Reading & Books',
    '把书和文章读舒服': 'Read books and articles in comfort',
    '有新更新': 'Updated',
    '流程图': 'Flowchart',
    '架构图': 'Architecture',
    '工作流': 'Workflow',
    '影视': 'Film & TV',
    '日语': 'Japanese',
    '打字练习': 'Typing practice',
    '开源项目': 'Open source',
    '字幕搜索': 'Subtitle search',
    '格式转换': 'Format converter',
    '思维导图': 'Mind map',
    '象棋': 'Chinese chess',
    '截图': 'Screenshots',
    '图形裁剪': 'Image crop',
    '远程控制': 'Remote control',
    '文档': 'Documents',
    '批量打印': 'Batch print',
    '生图': 'Image gen',
    '僵尸爱情': 'Zombie romance',
    '点赞': 'Like',
    '被收藏次数': 'Number of saves',
    '站长推荐': 'Editor\'s pick',
    'AI 生成的短标签': 'AI-generated short tags',
    'AI 根据作品详情生成的四字标签': 'Four-character tags generated from the work details',
    '近 14 天打开人数最多的作品之一': 'One of the most opened works in the last 14 days',
    '· 造梦编年史 ↗': '· Chronicle ↗',
    '访问数据': 'Visit stats',
    '圣诞将至，站长提前祝大家 2026 圣诞快乐。': 'Christmas is coming — early happy holidays from the maker of DreamCase!',
    '今年不送苹果，送灯火——500 盏灯火礼包已备好,限量500份，兑换口令【2026merrychristmas】': 'No apples this year, lanterns instead — 500 lantern gift packs ready, limited to 500. Redeem code: 2026merrychristmas',
    '连接 AI 产品与流量主：选产品推广拿佣金，小站流量也能变现。': 'Connecting AI products with traffic owners: pick a product to promote for commission, and monetize even a small site.',
    '商汤做的 AI 短剧工具，从剧本到成片一条龙；接了 Seedance 2.0，真人效果拉满、无需排队，新用户还送免费算力。': 'SenseTime\'s AI short-drama tool, from script to final cut; powered by Seedance 2.0 for lifelike results with no queue, plus free compute for new users.',
    '一句话生成小程序、APP 和网站的 AI 应用开发智能体，不用写代码；一键发布到多平台，还带独立后台，方便后续运营管理。': 'An AI app-building agent that turns one sentence into a mini program, app or website with no coding; one-click multi-platform publishing and a built-in admin panel.',
    /* ---------- 2026-12-22 三轮补漏（全站 33 专题 / 卡片标签 / 悬停提示）---------- */
    'AI 编程': 'AI Coding',
    'AI 开始自己读仓库、改代码': 'AI that reads repos and writes code',
    '给浏览器加点本事': 'Give your browser new powers',
    '记账与理财': 'Budget & Finance',
    '钱花哪了先记下来': 'Keep track of where your money goes',
    '笔记与知识库': 'Notes & Knowledge',
    '别让想法停在收藏夹': 'Don\'t let ideas die in your bookmarks',
    '文件多了就得有人管': 'Tame your growing pile of files',
    '小程序与移动端': 'Mini Programs & Mobile',
    '手机端好用的那些': 'Great tools for your phone',
    '开源与 GitHub': 'Open Source & GitHub',
    '能自己掌控的开源好东西': 'Open-source gems you control',
    '图片处理与设计': 'Image & Design',
    '图片和设计的具体环节': 'For every step of image and design work',
    'PDF 与文档处理': 'PDF & Documents',
    '文档格式那些麻烦事': 'All the fiddly document formats',
    '学习与考试': 'Learning & Exams',
    '背、练、考一条线': 'Study, practice and ace the exam',
    '游戏与休闲': 'Games & Leisure',
    '摸鱼五分钟的那种': 'A five-minute break well spent',
    '健康与生活': 'Health & Daily Life',
    '身体和日常的琐碎记录': 'Track your body and everyday routines',
    '社交与社区': 'Social & Communities',
    '找人说话的地方': 'Places to meet and talk',
    '隐私与安全': 'Privacy & Security',
    '别让自己的东西裸奔': 'Don\'t leave your data exposed',
    '亲子与儿童': 'Family & Kids',
    '给小孩用的那部分': 'Made for the little ones',
    'AI 绘图与修图': 'AI Art & Retouching',
    '出图、修图、改图，一条龙': 'Generate, retouch and edit in one flow',
    'AI 写作与论文': 'AI Writing & Papers',
    '写长文、改稿子、过查重': 'Draft long texts, revise and check originality',
    'AI Agent 与工作流': 'AI Agents & Workflows',
    '让 AI 自己把活干完': 'Let AI get the work done for you',
    'AI 音乐与配音': 'AI Music & Voiceover',
    '配音、作曲、克隆声音': 'Voiceover, composition and voice cloning',
    '效率与时间管理': 'Productivity & Time',
    '把时间和事理顺的小工具': 'Little tools to put your day in order',
    '视频剪辑与字幕': 'Video Editing & Subtitles',
    '剪片子、上字幕那些活': 'Cut clips and add subtitles with ease',
    '写作与排版': 'Writing & Layout',
    '写完还得排得好看': 'Make what you write look great',
    '音频与音乐': 'Audio & Music',
    '听、录、剪音频的家伙': 'Listen, record and edit audio',
    '旅行与地图': 'Travel & Maps',
    '出门前把路线理顺': 'Plan your route before you go',
    '求职与职场': 'Jobs & Career',
    '找工作那阵子的工具': 'Tools for the job hunt and beyond',
    '电商与购物': 'E-commerce & Shopping',
    '买东西之外的那些工具': 'Tools that go beyond checkout',
    '3D 与创意': '3D & Creativity',
    '建模、动画和乱画': 'Modeling, animation and playful experiments',
    '网页应用': 'Web app',
    '颜色转换': 'Color converter',
    '设计配色': 'Color palette',
    '命令行': 'CLI',
    '模板引擎': 'Template engine',
    'Go语言': 'Go',
    '生成式': 'Generative',
    '幻灯片制作': 'Slides',
    '防骚扰': 'Anti-spam',
    '股票': 'Stocks',
    '像素': 'Pixel art',
    '投放效果榜分类': 'Campaign performance categories',
    '点开看这件作品': 'Open this work',
    '新开页面，红框圈出这一位正在投的广告': 'Open a new page highlighting the live ad in this spot',
    'GitHub 优质原创作者': 'Featured GitHub maker',
    '个人小站赚取高额可持续佣金': 'Earn high, recurring commissions from your personal site',
    /* ---------- 2026-12-22 四轮补漏（悬停日期 / 榜单角标 / 卡片标签）---------- */
    '独立开发者社区': 'Indie maker community',
    '体验热门应用': 'Try popular apps',
    '3D设计': '3D design',
    '车膜定制': 'Car wrap',
    '隐私保护': 'Privacy',
    '商户采集': 'Merchant data',
    '白噪音': 'White noise',
    '混音台': 'Mixer',
    '广告管理': 'Ad management',
    '预算控制': 'Budgeting',
    '翻译': 'Translation',
    '内容营销': 'Content marketing',
    '短片制作': 'Short video',
    '基金': 'Funds',
    'Web / 小程序': 'Web / Mini Program',
    /* ---------- 2026-12-22 五轮补漏（角标 / 平台 / 卡片标签）---------- */
    '新上架': 'Newly listed',
    '文件预览': 'File preview',
    '作品展示': 'Portfolio',
    '钓鱼社区': 'Fishing community',
    '鱼获记录': 'Catch log',
    '上下文工程': 'Context engineering',
    '环境管理': 'Environment manager',
    '瑞士德语': 'Swiss German',
    '学习': 'Learning',
    '壁纸搜索': 'Wallpaper search',
    '知识库': 'Knowledge base',
    'IP查询': 'IP lookup',
    'DNS解析': 'DNS lookup',

    /* ---------- 2026-12-24 /en/lamp-shop 与全站头部补漏 ---------- */
    // 灯火小铺页头 / 游客态 / 空态（登录后正文由 10-grow.js 按语言直接输出英文，不走词典）
    '灯火小铺': 'Lamp Shop',
    '站内通用 · 投推荐位、送作品、解锁付费内容都能用，挑一包立刻到账': 'Site-wide use · promote works, tip makers and unlock paid content — credited instantly after purchase',
    '合集': 'Topics',
    '签到': 'Check in',
    '个人菜单': 'Account menu',
    '未读消息': 'Unread messages',
    '每日签到领 5 盏灯火，越签越多 · 点开签到': 'Check in daily for 5 lanterns and more each day · click to check in',
    '灯火余额，看明细走签到弹窗或头像菜单里的「灯光明细」': 'Lantern balance — see details in the check-in popup or "Lantern ledger" in the account menu',
    '打开小住客（圣诞松树）': 'Open the little resident (Christmas tree)',

    /* ---------- 2026-12-24 /en/promote 登录态全量补全（算价卡 / 档位 / 期限 / 汇总 / 预览盒 / 弹窗）---------- */
    // 口径不变：仍只翻界面文案；作品标题、作者昵称、帖子正文、商家名不翻。
    '可用灯火': 'Balance ',
    '盏': ' lanterns',
    '常见问题 →': 'FAQ →',
    '看分享成绩与达人榜 →': 'Sharing stats & leaderboard →',
    '算一算要花多少灯火': 'Work out the cost',
    '按曝光': 'Per view',
    '按位置固定': 'Fixed slot',
    '固定档期': 'Fixed term',
    '固定位置 + 固定档期，一档一价；页脚徽章位 / 站头通栏这类常驻、独占位': 'Fixed spot + fixed term at one price per tier — for always-on or exclusive spots such as the footer badge or header banner',
    '投放作品': 'Work',
    '投放位置': 'Placement',
    '还没选 · 在下面点一张卡（不默认选中）': 'Not picked · tap a card below (nothing preselected)',
    '网页端位置': 'Web placements',
    '手机端位置 · 小程序': 'Mobile · Mini Program',
    '/ 次曝光': '/ view',
    '看效果 ↗': 'Preview ↗',
    '预览': 'Preview',
    '近7天': 'Last 7 days',
    '曝光 ·': 'views ·',
    '点击': 'clicks',
    '每个位置每天': 'Daily per spot',
    '六个 2 盏位随机落一个': 'One of six 2-lantern spots at random',
    '热门': 'Hot',
    '一盏·发现第二排': 'One Lantern · Discover row 2',
    '随机·2 盏位': 'Random · 2-lantern spots',
    '榜单·右栏': 'Ranking · Sidebar',
    '酒馆·右栏': 'Tavern · Sidebar',
    '创作者·右栏': 'Creators · Sidebar',
    '作品详情页': 'Work detail page',
    '酒馆·帖子右栏': 'Tavern post · Sidebar',
    '每日之星·右栏自荐': 'Star of the Day · Sidebar promo',
    '首页第一格': 'Homepage first slot',
    '梦友推荐·点亮一天': 'Dreamer Pick · Lit for a day',
    '发现·第一格': 'Discover · First slot',
    '小程序·作品详情页': 'Mini Program · Work detail',
    '小程序·酒馆': 'Mini Program · Tavern',
    '小程序·榜单一行文字': 'Mini Program · Ranking text row',
    '小程序·发现一行文字': 'Mini Program · Discover text row',
    '小程序·首页第一格': 'Mini Program · Homepage first slot',
    '页脚友链区·徽章位': 'Footer badges',
    '站头横幅·全站通栏': 'Header banner · Site-wide',
    '主要在电脑上用：': 'Mostly used on desktop: ',
    '建议优先投网页端的位置': 'web placements are the better bet',
    '计费方式与档位': 'Billing & packs',
    '先选位置，再选方式和档位': 'Pick a placement first, then a pack',
    '先在上面「投放位置」里点一张卡，这里才会出现这一位的计费方式与档位。': 'Tap a card under "Placement" above and this spot\'s packs and pricing will appear here.',
    '投放给谁看': 'Who sees it',
    '不限地区': 'All regions',
    '近30天': '30d',
    '次访问': 'visits',
    '中国大陆': 'Mainland China',
    '热门城市': 'Top cities',
    '热门省份': 'Top provinces',
    '海外及港澳台': 'Overseas, HK, Macao & Taiwan',
    '北京': 'Beijing', '广州': 'Guangzhou', '上海': 'Shanghai', '深圳': 'Shenzhen',
    '武汉': 'Wuhan', '杭州': 'Hangzhou', '广东': 'Guangdong', '湖北': 'Hubei',
    '浙江': 'Zhejiang', '江苏': 'Jiangsu', '山东': 'Shandong', '陕西': 'Shaanxi',
    '美国': 'United States', '日本': 'Japan', '新加坡': 'Singapore', '韩国': 'South Korea', '法国': 'France',
    '不选就是全站所有访客，原价不变。下面的城市 / 省份 / 海外卡片可多选（再点一次取消），选了以后每次曝光多收': 'Leave it empty and the ad goes to all visitors at the base price. The mainland / city / province / overseas cards below can be multi-selected (tap again to clear); picking any region adds ',
    // 灯火小铺入口卡（投放页底部，2026-12-14 版）
    '灯火小铺 · 站内通用': 'Lamp Shop · Site-wide',
    '给作品多添一把火，让对的人看见': 'Add fuel to your work and put it in front of the right people',
    '投推荐位、送作品、解锁付费内容都能用；微信扫码或支付宝付款，灯火立刻到账。': 'Promote works, tip makers and unlock paid content — pay by WeChat QR or Alipay and lanterns arrive instantly.',
    '单盏最低': 'Best unit price',
    '去挑一包灯火 ›': 'Pick a lantern pack ›',
    '付款秒到 · 灯火全站通用': 'Instant credit · usable site-wide',
    '再补': 'Add ',
    '盏，就能投出去': ' more lanterns to launch it',
    // 投放预览示意图
    '一次投放 · 六个位置随机落一个': 'One campaign · lands on one of six spots at random',
    '作品详情': 'Work detail',
    '酒馆帖子': 'Tavern post',
    '↑ 你的作品卡每次展示时，在': '↑ On each display your work card lands in one of ',
    '榜单右栏 / 酒馆右栏 / 创作者右栏 / 作品详情页 / 酒馆帖子右栏 / 每日之星右栏': 'Ranking sidebar / Tavern sidebar / Creators sidebar / Work detail / Tavern post sidebar / Star of the Day sidebar',
    '这六个位置里随机落一个，': ' these six spots at random,',
    '同一时刻只在一个面出现、刷新后可能换位置；只扣一份灯火，机会均等': 'shown on only one surface at a time and may move on refresh; only one charge, equal chance for all',
    '↑ 你的作品会以一张原生卡片出现在': '↑ Your work appears as a native card in ',
    '首页作品列表的第一个位置': 'the first slot of the homepage work list',
    '↑ 你的作品会出现在首页右栏（作品列表右侧）的': '↑ Your work appears in the ',
    '「梦友推荐」区域': '"Dreamer Pick" area',
    '与在投点亮作品同屏展示，另补 1 条推荐作品（最多 5 席），带「今日点亮 · 剩 X 小时」角标 · 最多 24 小时，按曝光从余额扣 3 盏': 'Shown alongside other lit works plus 1 recommended pick (up to 5 cards), with a "Lit today · X h left" badge · up to 24 hours, 3 lanterns per view from your balance',
    '↑ 你的作品出现在': '↑ Your work appears in ',
    '页面最顶端那条全站通栏': 'the site-wide bar at the very top',
    '（登录/游客都可见），带「作者自荐」眉标，': ' (visible to signed-in and guest visitors), with a "Self-pick" kicker,',
    '和站内公告共用同一条；顶部只有一条，多人同投每次进页面随机展示一条，': 'sharing the bar with site notices; there is only one bar at the top, and with several campaigns one is shown at random per page load,',
    '没人投时这里显示站内公告': 'when nobody is promoting, the site notice shows here',
    '↑ 你的作品卡出现在': '↑ Your work card appears in ',
    '页脚友链区': 'the footer friends area',
    '，带「作者自荐」眉标，和新趣集 / CakeGrowth 徽章并排，': ', with a "Self-pick" kicker beside the Xinquji / CakeGrowth badges,',
    '全站每个页面拉到底都能看到；多位投放每次随机展示一条': 'seen at the bottom of every page site-wide; with several campaigns one is shown at random',
    '你的作品卡（第一格）': 'Your work card (first slot)',
    '你的作品出现在页面最顶端': 'Your work appears at the very top of the page',
    '小程序首页作品流的第一个位置（独占）': 'the first slot of the Mini Program home feed (exclusive)',
    '推广合作': 'Promo partner',
    '看看 →': 'View →',
    // 设置 / 期限 / 口径 / 汇总 / 空态
    '投放期限': 'Duration',
    '我的投放': 'My campaigns',
    '还没有投放记录。换一次推荐位，作品就会出现在你选的位置上。': 'No campaigns yet. Trade some lanterns for a spot and your work will show up where you picked.',
    '本次投放': 'This campaign',
    '作品': 'Work',
    '方式': 'Plan',
    '位置': 'Placement',
    '计费': 'Billing',
    '投放给谁': 'Audience',
    '套餐': 'Pack',
    '合计': 'Total',
    '还没选 · 点上面的位置卡': 'Not picked · tap a spot card above',
    '先选位置': 'Pick a placement',
    '按曝光 · 按效果计费': 'Per view · pay for results',
    '按位置固定 · 固定档期': 'Fixed slot · fixed term',
    '全部访客（默认不限定）': 'All visitors (default)',
    '灯火推广位为作者自荐，非站方背书。': 'Lantern-promoted spots are self-recommendations by makers, not site endorsements.',
    '卡片会显示作者署名，方便你辨认信息来源；发现违规内容可在作品页底部投诉。': 'The card shows the maker\'s name so you know the source; report inappropriate content from the bottom of the work page.',
    '防刷保护': 'Anti-fraud protection',
    '不再扣你的灯火': 'no more lanterns are charged',
    '同一个人（登录按账号，没登录按 IP），一天最多消耗你': 'One person (by account when signed in, by IP otherwise) can use up at most ',
    '；超出后作品照常展示、点击照常记录，但': ' of yours per day; beyond that the work keeps showing and clicks are still counted, but ',
    '。你买的次数只会被更多不同的人消耗。另外你自己点自己的作品，也一样不消耗灯火。': '. Your purchased views go to more different people instead. Your own clicks on your own work never cost lanterns either.',
    '已切到「按位置固定」：只列固定档期位，一档一价': 'Switched to "Fixed slot": fixed-term spots only, one price per tier',
    '已切到「按曝光」：只卖曝光包，可选投放城市定点': 'Switched to "Per view": impression packs only, with optional city targeting',
    '先在上面选好投放位置，再选这单最多挂几天。': 'Pick a placement above first, then choose how many days this campaign can run at most.',
    '先在上面选好投放位置，这里再讲这一单的计费口径。': 'Pick a placement above and the billing rules for this campaign will appear here.',
    '按曝光扣费': 'Pay per view',
    '从账户余额按次扣': 'charged per view from your balance',
    '每次有效曝光': 'Each valid view costs ',
    '，最多展示 24 小时；余额不足自动下线。': ', shown for up to 24 hours; it comes down automatically when your balance runs out.',
    '点亮时长': 'Lit duration',
    '最多 24 小时': 'Up to 24 hours',
    '24 小时': '24 hours',
    '展示最多': 'Shown for up to ',
    '，到点自动下线。': ', then taken down automatically.',
    '最多 24 小时 · 按次从余额扣费': 'Up to 24 hours · charged per view from balance',
    '曝光包档位': 'Impression pack',
    '点选档位；花费实时算': 'Pick a pack; cost updates live',
    '曝光包：被看到一次扣一次，点开的人只计数、': 'Impression pack: charged once per view; clicks are counted but ',
    '不另收费': 'not charged extra',
    '；去向固定为作品详情页。': '; it always links to the work detail page.',
    '包段位：': 'Term pack: ',
    '两档可选，被看到一次扣一次；点开的人只计数、': ' two tiers, charged once per view; clicks are counted but ',
    '，去向固定为作品详情页。': '; it always links to the work detail page.',
    '这单最多挂几天 · 从开始投放那天算起': 'Max days for this campaign · counted from the day it starts',
    '选天数 = 选套餐：': 'Choosing days picks the pack: ',
    '，随时可以撤下，没用完的按原价退回；到期自动下线，剩下的灯火一起退回。': ', cancel any time and unused lanterns are refunded at the original price; when it expires it comes down automatically and the rest is refunded too.',
    '按次算钱不变，随时可以撤下，没用完的按原价退回；': 'Pricing stays per view; cancel any time and unused lanterns are refunded at the original price; it comes down automatically after ',
    '后自动下线，剩下的灯火一起退回。': ' and the rest is refunded too.',
    '天数跟着档位：': 'Days follow the pack: ',

    /* ---------- 2026-12-24 /en/promote 弹窗（分享成绩与达人榜 / 明细 / FAQ / 投放效果榜）与属性补漏 ---------- */
    '分享成绩与达人榜': 'Sharing stats & leaderboard',
    '分享带来访问': 'Share visits',
    '扫码带来的人': 'Scan visitors',
    '邀请注册': 'Invite signups',
    '外宣带来来访': 'Outreach visits',
    '灯火余额': 'Lantern balance',
    '灯火': 'lanterns',
    '开源作品奖励': 'Open-source rewards',
    '标注「开源」自动送 50 盏': 'Marking a work as open source earns 50 lanterns automatically',
    '：一件作品一次，同一个源码仓库只认第一次。灯火能直接拿去「推荐」换个推荐位。': ': once per work, and only the first work for a given repo counts. Lanterns can be spent on Promotion to buy a spot.',
    'GitHub star 自己同步、自己领。': 'GitHub stars are synced and claimed by you.',
    'star 涨了以后点下面的「同步 GitHub star 奖励」，系统按还没结算的部分 1:1 发灯火；': 'When stars grow, tap "Sync GitHub star rewards" below and the system pays 1:1 lanterns for the unsettled part; ',
    '掉星不扣、回升不重发': 'lost stars are not deducted and recovered ones are not paid again',
    '同一件作品每天只能同步一次': 'each work can be synced only once a day',
    '（点入口时自动同步，当天再涨的 star 第二天再领），同一仓库每天最多 2000 盏。没绑 GitHub 的 100 star 以内当场到账、超过 100 由站长核定；绑定 GitHub 且仓库在自己名下的单次放宽到 500 star，再多也转站长抽查一次——归属验证证明仓库是你的，但 star 真假还得看一眼。': ' (auto-synced when you open this entry; stars gained later that day can be claimed the next day), up to 2000 lanterns per repo per day. Without GitHub linked, up to 100 stars are credited instantly and anything above 100 is reviewed by the site owner; with GitHub linked and the repo under your own account, a single sync can cover up to 500 stars, and beyond that it also goes to the owner for a spot check — ownership verification proves the repo is yours, but star authenticity still needs a look.',
    '其他托管站走人工。': 'Other hosting sites are handled manually.',
    'Gitee、GitLab、AtomGit 等平台读不到 star，同步后由站长人工核对发放。仓库链接打不开、或提交时归属存疑的，也会转人工核对。': 'Stars cannot be read from Gitee, GitLab, AtomGit and the like; after syncing, the site owner verifies and grants them manually. Works whose repo link does not open, or whose ownership is in doubt at submission, also go to manual review.',
    '读取同步状态…': 'Reading sync status…',
    '登录后可查看同步状态': 'Sign in to see sync status',
    '名下还没有开源作品，提交一件并填好源码地址就能同步 star': 'No open-source works under your account yet — submit one with its repo URL to sync stars',
    '同步状态加载失败，稍后再试': 'Failed to load sync status, please try again later',
    '还没同步过 star': 'No star sync yet',
    '点下面按钮同步一次，就能看到已结算多少': 'Tap the button below to sync once and see how much has been settled',
    '还没同步过': 'Never synced',
    '刚刚': 'Just now',
    '正在同步 star…': 'Syncing stars…',
    '同步失败，稍后再试': 'Sync failed, please try again later',
    '没有新的 star 可结算': 'No new stars to settle',
    '网络不给力，稍后再试': 'Network is slow, please try again later',
    '同步 GitHub star 奖励': 'Sync GitHub star rewards',
    'star 涨了点下面的按钮同步（': 'When stars grow, tap the button below to sync (',
    '同一件作品每天一次': 'once per work per day',
    '按还没结算的部分 1:1 发灯火': 'pays 1:1 lanterns for the unsettled part',
    '；掉星不扣、回升不重发，同一仓库每天最多 2000 盏。超过 100 star（绑定 GitHub 且仓库在自己名下放宽到 500）转站长核定。': '; lost stars are not deducted and recovered ones are not paid again, up to 2000 lanterns per repo per day. Above 100 stars (up to 500 when GitHub is linked and the repo is yours) goes to the site owner for review.',
    '用灯火换推荐位': 'Trade lanterns for a spotlight',
    '用灯火换推荐位 →': 'Trade lanterns for a spotlight →',
    '有兑换码？点这里领灯火': 'Have a gift code? Claim lanterns here',
    '灯火达人榜': 'Lantern leaderboard',
    '只统计': 'Counting only ',
    '推广挣来的': 'lanterns earned from promoting',
    '灯火（分享访问 / 扫码 / 邀请注册 / 外宣里程碑）——系统赠送、签到、兑换码都不算，这里比的是带来多少真实的人。': ' (share visits / scans / invite signups / outreach milestones) — system gifts, check-in and gift codes do not count; this board measures how many real people you brought.',
    '微信里转发小程序，一样计灯火': 'Sharing the Mini Program in WeChat earns lanterns too',
    '在小程序里打开作品 → 点底部「分享给朋友」→ 发给好友或群（也能发朋友圈）。好友点开就算一次分享访问': 'Open the work in the Mini Program → tap "Share with friends" at the bottom → send it to a friend or a group (Moments works too). When a friend opens it, that counts as a share visit',
    '，和网页链接同一个账。': ', on the same ledger as web links.',
    '小程序里先登录自己的账号，转发才记得上是你带来的': 'Sign in with your own account in the Mini Program first, so shares are credited to you',
    '看小程序码 ›': 'View Mini Program code ›',
    '常见问题': 'FAQ',
    '近期投放效果': 'Recent campaign results',
    '近 30 天还没有投放数据，等你来占第一个位置': 'No campaign data in the last 30 days — be the first to take a spot',
    '我也想推荐自己的作品': 'I want to promote my own work too',
    // 投放页属性（title / placeholder / aria-label）
    '投放方式': 'Campaign type',
    '新开页面，红框圈出这一位在哪儿露出；当前没人投就圈出空槽说明': 'Opens a new page with the spot outlined in red; if nobody is promoting it yet, an empty slot is outlined instead',
    '这个位置最近 7 天的曝光与点击人次，口径与后台「各推广位数据」一致': 'Views and clicks for this spot over the last 7 days, same definition as the admin placement stats',
    '扫码直达这个小程序页面，亲眼看看你的广告长什么样': 'Scan to open this Mini Program page and see what your ad looks like',
    '自己填次数：1-1000 之间任意整数都行': 'Custom views: any whole number from 1 to 1000',
    '自己填次数：1-500 之间任意整数都行': 'Custom views: any whole number from 1 to 500',
    '自定义': 'Custom',
    '自己填天数：1-14 之间任意整数都行': 'Custom days: any whole number from 1 to 14',
    '页脚 3 枚徽章并排展示；这里是其中 1 枚近 7 天的日均曝光与点击人次。': 'Three badges sit side by side in the footer; here is the average daily views and clicks for one of them over the last 7 days.',
    '站头横幅一天只挂 1 条；这里只统计横幅实际挂载期间的日均曝光与点击，空置天数不计入。': 'Only one banner runs on the header per day; this counts average daily views and clicks only while the banner was actually running — empty days are excluded.',
    '看灯光明细：每笔从哪来、花到哪去': 'Lantern ledger: where every lantern came from and went',
    '看造梦橱窗小程序码': 'View the Dream Window Mini Program code',
    '对话框': 'Dialog',
    '按合集逛作品：每份合集都有编号，从最热的开始排': 'Browse works by topic: each topic is numbered and sorted hottest first',
    'CakeGrowth — 个人小站赚取高额可持续佣金': 'CakeGrowth — earn high, sustainable commissions for your small site',
    // 每日签到弹窗 / 灯火明细 / star 提示
    '每日签到': 'Daily check-in',
    '今日已签 ✓': 'Checked in today ✓',
    '本周签到': 'This week',
    '本轮第': 'Day ',
    '已签': 'Checked in',
    '断签': 'Missed',
    '暂无记录': 'No record',
    '一轮': 'One round: ',
    '天共': ' days, ',
    '盏、断签从头记；攒的灯火可换「推荐」曝光位，也可送给喜欢的作品。': ' lanterns in total; a missed day restarts the round. Lanterns can buy a Promote spot or be tipped to works you like.',
    '看视频领灯火': 'Watch videos for lanterns',
    '不再显示': 'Hide this',
    '已领完': 'All claimed',
    '已领': 'Claimed',
    '下一个': 'Next',
    '最后一档': 'Last',
    '待领': 'Pending',
    '今日已领完': 'All claimed today',
    '看完一整支视频才到账，中途放弃不算 · 扫码进小程序看，回来自动认账': 'Lanterns arrive only after watching the whole video — quitting early does not count · scan the code to watch in the Mini Program and it credits automatically when you return',
    '「看视频领灯火」已隐藏': 'Watch videos for lanterns is hidden',
    '显示回来': 'Show again',
    '每天首次访问自动弹出签到框': 'Auto-show the check-in card on the first daily visit',
    '开启后，每天第一次打开本站会自动弹出这张签到卡，不用再去点顶部「签到」入口；领灯火仍需点卡里的「签到 +N」；默认不弹。': 'When on, the first time you open the site each day this check-in card pops up automatically — no need to tap Check in in the header. You still tap "Check in +N" on the card to collect; off by default.',
    '攒够了？给自己的作品换个推荐位': 'Saved up enough? Get your work a spotlight',
    '看分享成绩与达人榜': 'Sharing stats & leaderboard',
    '签到累计榜': 'Check-in leaderboard',
    '按': 'Ranked by ',
    '累计签到拿到的灯火': 'lanterns earned from check-ins',
    '排名，断签只清连续天数、不清累计——每天点一下，累计就多一点。': '; a missed day resets only your streak, not your total — check in daily and it keeps adding up.',
    '你': 'you',
    '还没有人签到，今天签一次就是榜一': 'Nobody has checked in yet — check in today and you top the board',
    '你目前第': 'You are ranked ',
    '你还没签过到，今天签一次就能上榜（第 1 天 +2 盏）。': 'You have not checked in yet — check in today to get on the board (day 1 +2 lanterns).',
    '当前可用灯火': 'Available lanterns',
    '还没有灯火流水。': 'No lantern transactions yet.',
    '每日签到、分享作品、邀请好友注册、上传作品都能攒灯火；攒到的每一笔都会记在这里。': 'Earn lanterns by checking in daily, sharing works, inviting friends and uploading works; every entry is recorded here.',
    '这里只记「已经到账」的灯火，到账即有站内消息提醒。': 'Only credited lanterns are listed here; each credit also sends a site message.',
    '刚同步过，24 小时后再试': 'Just synced — try again in 24 hours',
    '开启后每天第一次打开造梦橱窗，会自动弹出签到卡；领灯火仍需点卡里的签到按钮；默认不弹': 'When on, the check-in card pops up the first time you open Dream Showcase each day; you still tap the check-in button on the card to collect; off by default',
    '已开启：每天首次访问会自动弹出签到框': 'On: the check-in card will pop up automatically on your first daily visit',
    '已关闭：不再自动弹出签到框': 'Off: the check-in card will no longer pop up automatically',
    '这次没出来': 'Could not load this time',
    '生成失败，点这里重试': 'Generation failed, tap to retry',
    '小程序码': 'Mini Program code',
    '重新生成中…': 'Regenerating…',
    '小程序码生成中…': 'Mini Program code is being generated…',
    '微信扫码直达对应页面': 'Scan with WeChat to open the page',
    '你的作品卡在页面最底部友链区，和新趣集 / CakeGrowth 徽章并排（带「作者自荐」眉标）': 'Your work card is at the very bottom of the page in the friends area, beside the Xinquji / CakeGrowth badges (with a "Self-pick" kicker)',
    '暂时没有其他作品可以看，稍后再试': 'No other works to preview right now, please try again later',
    '详情页广告每次随机展示，多打开几个别人的作品就能刷到你的': 'Detail-page ads rotate randomly — open a few other works and you will run into yours',
    '加载失败，请稍后再试': 'Failed to load, please try again later',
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
    '基金股票': 'Investing', '节日工具': 'Holidays', '抽签工具': 'Random Picker',
    // 2026-12-14：/en 巡检，13 场景名 + 卡片类目里出现但此前没收的分类名
    '居家生活': 'Home & Living', '职场办公': 'Work & Office', '学习充电': 'Learning',
    '休闲放松': 'Relaxation', '投资理财': 'Finance', '旅行户外': 'Travel & Outdoors',
    '阅读资讯': 'Reading & News', '兴趣社区': 'Interest Communities',
    '发现好站': 'Great Sites', '求职应聘': 'Job Hunting', '运动健康': 'Health & Fitness',
    '游戏': 'Games', '视频': 'Video', '人工智能': 'Artificial Intelligence'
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
    '小程序：去小程序介绍页': 'Mini Program: learn more'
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
    '合集：按合集逛作品，每份合集都有编号，从最热的开始排':
      'Topics: browse works by topic, each numbered, hottest first',
    '← 回到合集': '← Back to topics',
    '今天逛什么': 'What to browse today',
    '专区：按平台和分类逛作品，iOS、安卓、小程序、游戏、效率工具都在这儿':
      'Discover: browse works by platform and category',
    '打开作品：': 'Open work: '
  };
  Object.keys(ARIA).forEach(function (k) { if (!(k in DICT)) DICT[k] = ARIA[k]; });

  // 2026-12-14：代码拼接出来的动态界面文案（相对时间/计数/上架提示），整句进不了上面的
  // 精确词典。这里只用「整节点 fully anchored」正则补翻：^...$ 锁死整句，且模式里只允许
  // 数字+固定单位，绝不做子串替换——作者标题/简介不会整句等于「9 小时前」，不会误伤内容。
  var PAT = [
    [/^\d+\s*分钟前$/, function (s) { return s.replace(/\s*分钟前$/, ' min ago'); }],
    [/^\d+\s*小时前$/, function (s) { return s.replace(/\s*小时前$/, ' h ago'); }],
    [/^\d+\s*天前$/, function (s) { return s.replace(/\s*天前$/, ' d ago'); }],
    [/^\d+\s*个月前$/, function (s) { return s.replace(/\s*个月前$/, ' mo ago'); }],
    [/^上架\s*\d+\s*天\s*·\s*\d+\s*人看过$/, function (s) {
      return s.replace(/^上架\s*(\d+)\s*天\s*·\s*(\d+)\s*人看过$/, 'Listed $1d ago · $2 views');
    }],
    [/^上架于\s*(\d+)\s*(分钟|小时|天)前$/, function (s) {
      var u = { '分钟': 'min', '小时': 'h', '天': 'd' };
      return s.replace(/^上架于\s*(\d+)\s*(分钟|小时|天)前$/, function (_, n, k) { return 'Listed ' + n + ' ' + u[k] + ' ago'; });
    }],
    [/^共\s*\d+\s*件\s*·\s*还有\s*\d+\s*件没逛过$/, function (s) {
      return s.replace(/^共\s*(\d+)\s*件\s*·\s*还有\s*(\d+)\s*件没逛过$/, '$1 works · $2 unseen');
    }],
    [/^点一下搜「.+$/, function (s) { return s.replace(/^点一下搜「(.+)」$/, 'Tap to search "$1"'); }],
    [/^看「.+$/, function (s) { return s.replace(/^看「(.+)」下的作品$/, 'Works under "$1"'); }],
    // 2026-12-29：下拉计数「共 62 件 · 3 个专题/需求」
    [/^共\s*\d+\s*件\s*·\s*\d+\s*个专题\/需求$/, function (s) {
      return s.replace(/^共\s*(\d+)\s*件\s*·\s*(\d+)\s*个专题\/需求$/, '$1 works · $2 topics/needs');
    }],
    [/^\d+\s*个专题\/需求$/, function (s) { return s.replace(/^(\d+)\s*个专题\/需求$/, '$1 topics/needs'); }],
    [/^共\s*\d+\s*件$/, function (s) { return s.replace(/^共\s*(\d+)\s*件$/, '$1 works'); }],
    // 2026-12-24：下拉底部「查看全部 27 件」（动态件数，精确词典翻不到，走正则）
    [/^查看全部\s*\d+\s*件$/, function (s) { return s.replace(/^查看全部\s*(\d+)\s*件$/, 'View all $1 works'); }],
    [/^赞\d+\s*藏\d+\s*评\d+\s*访\d+$/, function (s) {
      return s.replace(/^赞(\d+)\s*藏(\d+)\s*评(\d+)\s*访(\d+)$/, 'L$1 S$2 C$3 V$4');
    }],
    [/^(曝光最多|点击最多|点击率最高) \d+$/, function (s) {
    const map = { '曝光最多': 'Most views', '点击最多': 'Most clicks', '点击率最高': 'Best CTR' };
    return s.replace(/^(曝光最多|点击最多|点击率最高) (\d+)$/, function (_, k, n) { return map[k] + ' ' + n; });
  }],
    [/^投放效果榜 · 近 \d+ 天$/, function (s) { return s.replace(/^投放效果榜 · 近 (\d+) 天$/, 'Campaign Performance · Last $1 Days'); }],
    [/^真实数据，只算近 \d+ 天别人在推广位看到的$/, function (s) { return s.replace(/^真实数据，只算近 (\d+) 天别人在推广位看到的$/, 'Real numbers — only views by others on promoted spots in the last $1 days'); }],
    [/^近 \d+ 天里用灯火投过位的作品，按投放带来的真实效果排成三张榜：/, function (s) { return s.replace(/^近 (\d+) 天里用灯火投过位的作品，按投放带来的真实效果排成三张榜：$/, 'Works promoted with lanterns in the last $1 days, ranked on three boards by their real results: '); }],
    [/^近 \d+ 天所有投放加起来的成绩。/, function (s) { return s.replace(/^近 (\d+) 天所有投放加起来的成绩。如果点击率一直上不去，不妨回头想想：这个方向是不是真的适合大众，产品本身还能怎么改。$/, 'Combined results of all campaigns in the last $1 days. If the click-through rate stays low, it may be worth asking whether the idea really fits a wider audience and what else could be improved in the product.'); }],
    [/^(\d+) 次曝光$/, function (s) { return s.replace(/^(\d+) 次曝光$/, '$1 views'); }],
    [/^(\d+) 次点击(?: \/ (\d+) 次曝光)?$/, function (s) { return s.replace(/^(\d+) 次点击(?: \/ (\d+) 次曝光)?$/, function (_, a, b) { return b ? a + ' clicks / ' + b + ' views' : a + ' clicks'; }); }],
    [/^一次买好、按次扣减，投放期间不再额外扣灯火；/, function (s) {
    var m = s.match(/^一次买好、按次扣减，投放期间不再额外扣灯火；额度用完只计数、不再计费。每人同时最多 (\d+) 条在投（网页和小程序共用这个名额），同一件作品在同一个位置只能挂一条；花了多少、退多少都会列出来。(?:位置价格不同：(.*))?$/);
    if (!m) return s;
    var base = 'Buy once and deduct per impression — no extra lanterns are charged during the campaign; once the budget runs out, views are still counted but no longer billed. Each person can run up to ' + m[1] + ' placements at a time (shared between web and Mini Program), and one work can hold only one spot per placement. Every spend and refund is itemized.';
    if (!m[2]) return base;
    var prices = m[2]
      .replace(/极简版·随便看看第一格 (\d+) 盏\/次曝光/, 'Lite · Browse first slot $1 lanterns/view')
      .replace(/一盏·发现第二排 (\d+) 盏\/次曝光/, 'One Lantern · Discover row 2 $1 lanterns/view')
      .replace(/——位置越靠前、同屏同时可见的条数越多，曝光越值钱，贵的那部分换的就是位置。$/, ' — the more prominent the spot and the more spots visible on one screen, the more a view is worth; the premium buys placement.');
    return base + ' Prices vary by placement: ' + prices;
  }],
    [/^合集 \d+$/, function (s) { return s.replace(/^合集 (\d+)$/, 'Topic $1'); }],
    [/^热度 \d+$/, function (s) { return s.replace(/^热度 (\d+)$/, 'Heat $1'); }],
    [/^\d+ 款$/, function (s) { return s.replace(/^(\d+) 款$/, '$1 works'); }],
    [/^\d{2}-\d{2} 周[一二三四五六日] · \d+ 分$/, function (s) {
    const w = { '一': 'Mon', '二': 'Tue', '三': 'Wed', '四': 'Thu', '五': 'Fri', '六': 'Sat', '日': 'Sun' };
    return s.replace(/^(\d{2}-\d{2}) 周(.) · (\d+) 分$/, function (_, d, day, p) { return d + ' ' + w[day] + ' · ' + p + ' pts'; });
  }],
    [/^\d+ 分$/, function (s) { return s.replace(/^(\d+) 分$/, '$1 pts'); }],
    [/^\d+ 次$/, function (s) { return s.replace(/^(\d+) 次$/, '$1 views'); }],
    [/^\d+ 次浏览(?: · \d+ 条回应)?$/, function (s) {
    return s.replace(/^(\d+) 次浏览(?: · (\d+) 条回应)?$/, function (_, v, r) { return r ? v + ' views · ' + r + ' replies' : v + ' views'; });
  }],
    [/^.+ · 赞\d+\s*藏\d+\s*评\d+\s*访\d+$/, function (s) {
    return s.replace(/^(.+) · 赞(\d+)\s*藏(\d+)\s*评(\d+)\s*访(\d+)$/, '$1 · L$2 S$3 C$4 V$5');
  }],
    [/^\d+ 位未登录访客今天来看过$/, function (s) { return s.replace(/^(\d+) 位未登录访客今天来看过$/, '$1 guest visitors today'); }],
    [/^\d+ 位未登录访客今天来看过：/, function (s) { return s.replace(/^(\d+) 位未登录访客今天来看过：/, '$1 guest visitors today: '); }],
    [/^天（\d{4}-\d{2}-\d{2} 起）$/, function (s) { return s.replace(/^天（(\d{4}-\d{2}-\d{2}) 起）$/, 'days (since $1)'); }],
    [/^\d+ 列$/, function (s) { return s.replace(/^(\d+) 列$/, '$1 columns'); }],
    [/^下拉自动加载$/, function () { return 'Auto-load on scroll'; }],
    [/^下拉自动加载：(开|关)$/, function (s) { return s === '下拉自动加载：开' ? 'Auto-load on scroll: On' : 'Auto-load on scroll: Off'; }],
    [/^高光榜第\d+$/, function (s) { return s.replace(/^高光榜第(\d+)$/, 'Highlight #$1'); }],
    [/^查看《.+》完整页面$/, function (s) { return s.replace(/^查看《(.+)》完整页面$/, 'View full page for "$1"'); }],
    [/^查看《.+》$/, function (s) { return s.replace(/^查看《(.+)》$/, 'View "$1"'); }],
    [/^作者 .+$/, function (s) { return s.replace(/^作者 (.+)$/, 'Author: $1'); }],
    [/^刚上架：.+$/, function (s) { return s.replace(/^刚上架：(.+)$/, 'Just listed: $1'); }],
    [/^累计被打开 \d+ 次$/, function (s) { return s.replace(/^累计被打开 (\d+) 次$/, 'Opened $1 times in total'); }],
    [/^本周 \d+ 人看过，/, function (s) {
    return s.replace(/^本周 (\d+) 人看过，比上周(多|少) (\d+) 人$/, function (_, n, dir, d) {
      return n + ' views this week, ' + (dir === '多' ? '+' : '-') + d + ' vs last week';
    }).replace(/^本周 (\d+) 人看过，与上周持平$/, '$1 views this week, unchanged vs last week');
  }],
    [/^累计：详情页被打开 \d+ 次，共 \d+ 位访客打开过/, function (s) {
    return s.replace(/^累计：详情页被打开 (\d+) 次，共 (\d+) 位访客打开过（同一人只算 1 个，作者本人打开不计）$/,
      'Total: detail page opened $1 times by $2 unique visitors (one per person, author\'s own visits excluded)');
  }],
    [/^近 30 天 \d+ 人进过 · \d+ 次进入（热度 = 人数 \+ 次数÷4）$/, function (s) {
    return s.replace(/^近 (\d+) 天 (\d+) 人进过 · (\d+) 次进入（热度 = 人数 \+ 次数÷4）$/,
      'In the last $1 days: $2 visitors · $3 entries (heat = visitors + entries ÷ 4)');
  }],
    [/^进合集：.+$/, function (s) { return s.replace(/^进合集：(.+)$/, function (_, k) { return 'Open topic: ' + (DICT[k] || k); }); }],
    [/^.+(?: 即将上架)$/, function (s) { return s.replace(/^(.+) 即将上架$/, '$1 — coming soon'); }],
    [/^打开作品：(.+) · 高光榜第(\d+)$/, function (s) { return s.replace(/^打开作品：(.+) · 高光榜第(\d+)$/, 'Open work: $1 · Highlight #$2'); }],
    [/^打开作品：(.+) · 总榜第(\d+)$/, function (s) { return s.replace(/^打开作品：(.+) · 总榜第(\d+)$/, 'Open work: $1 · Overall #$2'); }],
    [/^打开作品：(.+) · (\d+)日榜第(\d+)$/, function (s) { return s.replace(/^打开作品：(.+) · (\d+)日榜第(\d+)$/, 'Open work: $1 · $2-day #$3'); }],
    [/^有人点赞了：.+$/, function (s) { return s.replace(/^有人点赞了：(.+)$/, 'New like: $1'); }],
    [/^查看第 \d+ 组作品$/, function (s) { return s.replace(/^查看第 (\d+) 组作品$/, 'View work group $1'); }],
    [/^最近更新 \d+ (分钟|小时|天)前，非实时$/, function (s) {
    const u = { '分钟': 'min', '小时': 'h', '天': 'd' };
    return s.replace(/^最近更新 (\d+) (分钟|小时|天)前，非实时$/, function (_, n, k) { return 'Last updated ' + n + ' ' + u[k] + ' ago, not real-time'; });
  }],
    [/^Listed \d+ 天前$/, function (s) { return s.replace(/^Listed (\d+) 天前$/, 'Listed $1 days ago'); }],
    [/^企业认证 · 已核验主体：.+$/, function (s) {
    return s.replace(/^企业认证 · 已核验主体：(.+)（(\d{4}-\d{2}-\d{2}) 核验）$/, 'Verified business · entity: $1 (checked $2)');
  }],
    [/^付费作品（(.+)）$/, function (s) {
    const m = { '部分免费': 'Partially free', '一次买断': 'One-time purchase', '免费能用（有付费功能）': 'Free with paid features', '试用后付费': 'Free trial, pay later' };
    return s.replace(/^付费作品（(.+)）$/, function (_, k) { return 'Paid work (' + (m[k] || k) + ')'; });
  }],
    [/^cli 命令行 ·$/, function () { return 'CLI tool ·'; }],
    [/^\d+ 盏$/, function (s) { return s.replace(/^(\d+) 盏$/, '$1 lanterns'); }],
    [/^\d+ 人在投$/, function (s) { return s.replace(/^(\d+) 人在投$/, '$1 active'); }],
    [/^已有 \d+ 人在投$/, function (s) { return s.replace(/^已有 (\d+) 人在投$/, '$1 already running'); }],
    [/^(.+) · (\d+) 人看到 · (\d+) 次点击（(\d+(?:\.\d+)?)%）$/, function (s) {
    return s.replace(/^(.+) · (\d+) 人看到 · (\d+) 次点击（(\d+(?:\.\d+)?)%）$/, '$1 · $2 views · $3 clicks ($4%)');
  }],
    [/^第 (\d+) 名$/, function (s) { return s.replace(/^第 (\d+) 名$/, 'Rank #$1'); }],
    [/^打开作品：(.+) · 七日飙升第(\d+)$/, function (s) { return s.replace(/^打开作品：(.+) · 七日飙升第(\d+)$/, 'Open work: $1 · 7-day rising #$2'); }],
    [/^打开作品：(.+) · (高光榜第\d+|总榜第\d+|\d+日榜第\d+|\d+日飙升第\d+|七日飙升第\d+|日榜第\d+)$/, function (s) {
    const rank = function (k) {
      return k.replace(/^高光榜第(\d+)$/, 'Highlight #$1')
        .replace(/^总榜第(\d+)$/, 'Overall #$1')
        .replace(/^(\d+)日榜第(\d+)$/, '$1-day #$2')
        .replace(/^(\d+)日飙升第(\d+)$/, '$1-day rising #$2')
        .replace(/^七日飙升第(\d+)$/, '7-day rising #$1')
        .replace(/^日榜第(\d+)$/, 'Daily #$1');
    };
    return s.replace(/^打开作品：(.+) · (.+)$/, function (_, title, k) { return 'Open work: ' + title + ' · ' + rank(k); });
  }],
    [/^打开作品：(.+)$/, function (s) { return s.replace(/^打开作品：(.+)$/, 'Open work: $1'); }],
    [/^上架于 \d{4}-\d{2}-\d{2}$/, function (s) { return s.replace(/^上架于 /, 'Listed '); }],
    [/^(小程序|cli 命令行|Web|iOS|Android|Windows|macOS|Linux)( \/ (小程序|cli 命令行|Web|iOS|Android|Windows|macOS|Linux))+$/, function (s) {
    const map = { '小程序': 'Mini Program', 'cli 命令行': 'CLI', 'Web': 'Web', 'iOS': 'iOS', 'Android': 'Android', 'Windows': 'Windows', 'macOS': 'macOS', 'Linux': 'Linux' };
    return s.split(' / ').map(k => map[k] || k).join(' / ');
  }],
    [/^小程序 ·$/, function () { return 'Mini Program ·'; }],
    [/^起）$/, function () { return ')'; }],

    /* ---------- 2026-12-24 /en/promote 登录态动态文案（整节点锚定，只认数字/固定词，不碰作者内容）---------- */
    [/^\+(\d+) 盏$/, function (s) { return s.replace(/^\+(\d+) 盏$/, '+$1 lanterns'); }],
    [/^\d+ 天$/, function (s) { return s.replace(/^(\d+) 天$/, function (_, n) { return n + (n === '1' ? ' day' : ' days'); }); }],
    [/^1-(\d+) 天$/, function (s) { return s.replace(/^1-(\d+) 天$/, '1-$1 days'); }],
    [/^1-(\d+) 次$/, function (s) { return s.replace(/^1-(\d+) 次$/, '1-$1 views'); }],
    [/^限时\s*\d+(?:\.\d+)?\s*折$/, function (s) {
      var m = s.match(/^限时\s*(\d+(?:\.\d+)?)\s*折$/);
      return 'Limited: ' + Math.round(100 - Number(m[1]) * 10) + '% off';
    }],
    [/^\d+(?:\.\d+)?\s*折$/, function (s) {
      var m = s.match(/^(\d+(?:\.\d+)?)\s*折$/);
      return Math.round(100 - Number(m[1]) * 10) + '% off';
    }],
    [/^(\d+) 盏 \/ (\d+) 天$/, function (s) { return s.replace(/^(\d+) 盏 \/ (\d+) 天$/, '$1 lanterns / $2 days'); }],
    [/^(\d+) 盏 \/ (\d+) 天 · (\d+) 盏 \/ (\d+) 天$/, function (s) { return s.replace(/^(\d+) 盏 \/ (\d+) 天 · (\d+) 盏 \/ (\d+) 天$/, '$1 lanterns / $2 days · $3 lanterns / $4 days'); }],
    [/^\d+ 盏 \/ 次曝光$/, function (s) { return s.replace(/^(\d+) 盏 \/ 次曝光$/, function (_, n) { return n + (n === '1' ? ' lantern / view' : ' lanterns / view'); }); }],
    [/^\d+ 盏 \/ 次曝光（按次扣）$/, function (s) { return s.replace(/^(\d+) 盏 \/ 次曝光（按次扣）$/, '$1 lanterns / view (from balance)'); }],
    [/^\d+ 盏 \/ 次点击$/, function (s) { return s.replace(/^(\d+) 盏 \/ 次点击$/, '$1 lanterns / click'); }],
    [/^\d+ 盏 \/ 点亮一天$/, function (s) { return s.replace(/^(\d+) 盏 \/ 点亮一天$/, '$1 lanterns / day lit'); }],
    [/^\/ \d+ 天起$/, function (s) { return s.replace(/^\/ (\d+) 天起$/, '/ $1 days+'); }],
    [/^当前：(.+)$/, function (s) { var m = s.match(/^当前：(.+)$/); return 'Selected: ' + (DICT[m[1]] || m[1]); }],
    [/^默认 \d+ 天 · 单价 \d+ 盏\/次$/, function (s) { return s.replace(/^默认 (\d+) 天 · 单价 (\d+) 盏\/次$/, 'Default $1 days · $2 lanterns/view'); }],
    [/^\d+ 灯火$/, function (s) { return s.replace(/^(\d+) 灯火$/, '$1 lanterns'); }],
    [/^[\d,]+ 盏灯火$/, function (s) { return s.replace(/^([\d,]+) 盏灯火$/, '$1 lanterns'); }],
    [/^原价 \d+$/, function (s) { return s.replace(/^原价 (\d+)$/, 'Was $1'); }],
    [/^原价 \d+ 盏起$/, function (s) { return s.replace(/^原价 (\d+) 盏起$/, 'Was from $1'); }],
    [/^\d+ 灯火 · 原价 \d+ 盏$/, function (s) { return s.replace(/^(\d+) 灯火 · 原价 (\d+) 盏$/, '$1 lanterns · was $2'); }],
    [/^\d+ 盏 · 限时\d+(?:\.\d+)?折$/, function (s) {
      return s.replace(/^(\d+) 盏 · 限时(\d+(?:\.\d+)?)折$/, function (_, n, d) { return n + ' lanterns · ' + Math.round(100 - Number(d) * 10) + '% off (limited)'; });
    }],
    [/^\d+ 次曝光 · 投 \d+ 天$/, function (s) { return s.replace(/^(\d+) 次曝光 · 投 (\d+) 天$/, '$1 views · runs $2 days'); }],
    [/^\d+ 天 · \d+ 盏$/, function (s) { return s.replace(/^(\d+) 天 · (\d+) 盏$/, '$1 days · $2 lanterns'); }],
    [/^可用灯火 \d+ 盏 · 够用$/, function (s) { return s.replace(/^可用灯火 (\d+) 盏 · 够用$/, 'Balance $1 lanterns · enough'); }],
    [/^可用灯火 \d+ 盏 · 还差 \d+ 盏（第 3 步下面能补灯火）$/, function (s) { return s.replace(/^可用灯火 (\d+) 盏 · 还差 (\d+) 盏（第 3 步下面能补灯火）$/, 'Balance $1 lanterns · short by $2 (top up below)'); }],
    [/^可用灯火 \d+ 盏 · 至少需 \d+ 盏才能开始$/, function (s) { return s.replace(/^可用灯火 (\d+) 盏 · 至少需 (\d+) 盏才能开始$/, 'Balance $1 lanterns · at least $2 needed to start'); }],
    [/^可用灯火 \d+ 盏 · 够开始，按次扣$/, function (s) { return s.replace(/^可用灯火 (\d+) 盏 · 够开始，按次扣$/, 'Balance $1 lanterns · enough to start, billed per view'); }],
    [/^按曝光从余额扣 · \d+ 盏\/次$/, function (s) { return s.replace(/^按曝光从余额扣 · (\d+) 盏\/次$/, 'Charged per view from balance · $1 lanterns/view'); }],
    [/^每次曝光 \d+ 盏（从余额扣）$/, function (s) { return s.replace(/^每次曝光 (\d+) 盏（从余额扣）$/, '$1 lanterns per view (from balance)'); }],
    [/^曝光包 · \d+ 盏\/次$/, function (s) { return s.replace(/^曝光包 · (\d+) 盏\/次$/, 'Impression pack · $1 lanterns/view'); }],
    [/^固定档位 · \d+ 盏 \/ 次曝光$/, function (s) { return s.replace(/^固定档位 · (\d+) 盏 \/ 次曝光$/, 'Fixed pack · $1 lanterns/view'); }],
    [/^(\d+) 人在投$/, function (s) { return s.replace(/^(\d+) 人在投$/, '$1 active'); }],
    [/^(\d+) 人随机中$/, function (s) { return s.replace(/^(\d+) 人随机中$/, '$1 random'); }],
    [/^你有 \d+ 条新消息，点右上角铃铛查看$/, function (s) { return s.replace(/^你有 (\d+) 条新消息，点右上角铃铛查看$/, 'You have $1 new messages — tap the bell at the top right'); }],
    [/^\d+ 条未读消息$/, function (s) { return s.replace(/^(\d+) 条未读消息$/, '$1 unread messages'); }],
    /* ---------- 2026-12-24 /en/promote 第三轮（投放页细节 + 弹窗动态句）---------- */
    [/^灯火余额 · 分享第 (\d+) 名$/, function (s) { return s.replace(/^灯火余额 · 分享第 (\d+) 名$/, 'Lantern balance · #$1 in sharing'); }],
    [/^灯火余额$/, function () { return 'Lantern balance'; }],
    [/^(\d+) 访问 · (\d+) 邀请$/, function (s) { return s.replace(/^(\d+) 访问 · (\d+) 邀请$/, '$1 visits · $2 invites'); }],
    [/^(\d+) 人看到$/, function (s) { return s.replace(/^(\d+) 人看到$/, '$1 views'); }],
    [/^(.+) · (\d+) 人看到$/, function (s) { return s.replace(/^(.+) · (\d+) 人看到$/, '$1 · $2 views'); }],
    [/^(\d+) 人看到 · (\d+) 次点击（(\d+(?:\.\d+)?)%）$/, function (s) { return s.replace(/^(\d+) 人看到 · (\d+) 次点击（(\d+(?:\.\d+)?)%）$/, '$1 views · $2 clicks ($3%)'); }],
    [/^(\d+) 次点击（(\d+(?:\.\d+)?)%）$/, function (s) { return s.replace(/^(\d+) 次点击（(\d+(?:\.\d+)?)%）$/, '$1 clicks ($2%)'); }],
    [/^(\d+) 人看到 · (\d+) 次点击$/, function (s) { return s.replace(/^(\d+) 人看到 · (\d+) 次点击$/, '$1 views · $2 clicks'); }],
    [/^(\d+) 人看到 ·$/, function (s) { return s.replace(/^(\d+) 人看到 ·$/, '$1 views ·'); }],
    [/^当前 (\d+) star$/, function (s) { return s.replace(/^当前 (\d+) star$/, 'Current $1 stars'); }],
    [/^已结算 (\d+)$/, function (s) { return s.replace(/^已结算 (\d+)$/, '$1 settled'); }],
    [/^待结算 (\d+)$/, function (s) { return s.replace(/^待结算 (\d+)$/, '$1 pending'); }],
    [/^还没同步 · 已结算 (\d+)$/, function (s) { return s.replace(/^还没同步 · 已结算 (\d+)$/, 'Not synced · $1 settled'); }],
    [/^归属已验证 · 单次 (\d+) 以内免人工$/, function (s) { return s.replace(/^归属已验证 · 单次 (\d+) 以内免人工$/, 'Ownership verified · up to $1 per sync without manual review'); }],
    [/^已同步 (\d+) \/ (\d+) 个 star$/, function (s) { return s.replace(/^已同步 (\d+) \/ (\d+) 个 star$/, 'Synced $1 / $2 stars'); }],
    [/^还有 (\d+) 个待结算$/, function (s) { return s.replace(/^还有 (\d+) 个待结算$/, '$1 pending settlement'); }],
    [/^已到账 (\d+) 盏灯火$/, function (s) { return s.replace(/^已到账 (\d+) 盏灯火$/, '$1 lanterns credited'); }],
    [/^(\d+) 件超过 100 star 或归属待核对，已提交站长核定$/, function (s) { return s.replace(/^(\d+) 件超过 100 star 或归属待核对，已提交站长核定$/, '$1 works above 100 stars or with pending ownership checks were sent to the site owner for review'); }],
    [/^另有 (\d+) 件已提交站长核定$/, function (s) { return s.replace(/^另有 (\d+) 件已提交站长核定$/, 'Plus $1 works sent to the site owner for review'); }],
    [/^已选 (\d+) 个地区：(.+) · 每次曝光 \+(\d+) 盏$/, function (s) {
      return s.replace(/^已选 (\d+) 个地区：(.+) · 每次曝光 \+(\d+) 盏$/, '$1 regions selected: $2 · +$3 lanterns per view');
    }],
    [/^可多选 · 默认不选 = 全部访客 · 定点每次曝光多 (\d+) 盏$/, function (s) {
      return s.replace(/^可多选 · 默认不选 = 全部访客 · 定点每次曝光多 (\d+) 盏$/, 'Multi-select · empty = all visitors · targeting adds $1 lanterns per view');
    }],
    [/^，只投给所选地区的访客；选多个地区也还是加 (\d+) 盏，不叠加。$/, function (s) {
      return s.replace(/^，只投给所选地区的访客；选多个地区也还是加 (\d+) 盏，不叠加。$/, ', shown only to visitors in the selected regions; several regions still add just $1 lanterns, not stacked.');
    }],
    [/^按被看到扣费（点开不另收费），位置多；可挑城市定点投放（每次曝光 \+(\d+) 盏）$/, function (s) {
      return s.replace(/^按被看到扣费（点开不另收费），位置多；可挑城市定点投放（每次曝光 \+(\d+) 盏）$/, 'Charged per view (clicks are free), many placements; optionally target cities (+$1 lanterns per view)');
    }],
    [/^近 30 天访问次数：按访问 IP 归属地统计的访问次数（同一访客多次访问重复计，非去重人数；数据截至 (.+?)（每 10 分钟自动更新），全站 ([\d,]+) 次访问中可识别归属地的部分），仅作选地区参考。「中国大陆」不含港澳台，港澳台计入「海外及港澳台」。$/, function (s) {
      return s.replace(/^近 30 天访问次数：按访问 IP 归属地统计的访问次数（同一访客多次访问重复计，非去重人数；数据截至 (.+?)（每 10 分钟自动更新），全站 ([\d,]+) 次访问中可识别归属地的部分），仅作选地区参考。「中国大陆」不含港澳台，港澳台计入「海外及港澳台」。$/,
        'Visits in the last 30 days: counted from visitor IP region (repeat visits count again, not unique people; data as of $1, auto-updated every 10 minutes, showing the geo-identifiable part of $2 site-wide visits), for region selection reference only. "Mainland China" excludes HK, Macao & Taiwan, which are included in "Overseas, HK, Macao & Taiwan".');
    }],
    [/^¥(\d+(?:\.\d+)?) 起 · ([\d,]+) 盏灯火$/, function (s) {
      return s.replace(/^¥(\d+(?:\.\d+)?) 起 · ([\d,]+) 盏灯火$/, 'From ¥$1 · $2 lanterns');
    }],
    [/^天数跟着档位：(\d+) 盏 \/ (\d+) 天 · (\d+) 盏 \/ (\d+) 天$/, function (s) {
      return s.replace(/^天数跟着档位：(\d+) 盏 \/ (\d+) 天 · (\d+) 盏 \/ (\d+) 天$/, 'Days follow the pack: $1 lanterns / $2 days · $3 lanterns / $4 days');
    }],
    [/^固定 (\d+) 天 · (\d+) 盏一档$/, function (s) {
      return s.replace(/^固定 (\d+) 天 · (\d+) 盏一档$/, 'Fixed $1 days · $2 lanterns per pack');
    }],
    [/^第 (\d+) \/ (\d+) 页$/, function (s) { return s.replace(/^第 (\d+) \/ (\d+) 页$/, 'Page $1 / $2'); }],
    [/^已选定点地区「(.+)」：只投给所选地区访客，每次曝光含 \+(\d+) 盏（多选不叠加）。$/, function (s) {
      return s.replace(/^已选定点地区「(.+)」：只投给所选地区访客，每次曝光含 \+(\d+) 盏（多选不叠加）。$/, 'Targeting "$1": shown only to visitors there, each view includes +$2 lanterns (not stacked for multiple regions).');
    }],
    /* ---------- 2026-12-24 每日签到弹窗 / 灯火明细 ---------- */
    [/^签到 \+(\d+)$/, function (s) { return s.replace(/^签到 \+(\d+)$/, 'Check in +$1'); }],
    [/^已签 (\d+) 天$/, function (s) { return s.replace(/^已签 (\d+) 天$/, '$1 days checked in'); }],
    [/^\/\s*(\d+) 天$/, function (s) { return s.replace(/^\/\s*(\d+) 天$/, '/ $1 days'); }],
    [/^每天 ([\d\/]+) 盏$/, function (s) { return s.replace(/^每天 ([\d\/]+) 盏$/, 'Daily $1 lanterns'); }],
    [/^(\d{4}-\d{2}-\d{2}) (已签到|断了|今天，点上方按钮签到|还没到|暂无记录)$/, function (s) {
      var m = s.match(/^(\d{4}-\d{2}-\d{2}) (已签到|断了|今天，点上方按钮签到|还没到|暂无记录)$/);
      var map = { '已签到': 'checked in', '断了': 'missed', '今天，点上方按钮签到': 'today — tap the button above to check in', '还没到': 'upcoming', '暂无记录': 'no record' };
      return m[1] + ' ' + map[m[2]];
    }],
    [/^还剩 (\d+) 次$/, function (s) { return s.replace(/^还剩 (\d+) 次$/, '$1 left'); }],
    [/^每天 (\d+) 次，单日最高 (\d+) 盏，0 点刷新$/, function (s) { return s.replace(/^每天 (\d+) 次，单日最高 (\d+) 盏，0 点刷新$/, '$1 times a day, up to $2 lanterns per day, resets at midnight'); }],
    [/^每天 (\d+) 次都领完了，明天 0 点刷新$/, function (s) { return s.replace(/^每天 (\d+) 次都领完了，明天 0 点刷新$/, 'All $1 daily claims done — resets at midnight'); }],
    [/^看视频 \+(\d+) 盏$/, function (s) { return s.replace(/^看视频 \+(\d+) 盏$/, 'Watch video +$1'); }],
    [/^现在共 (\d+) 盏灯火 · 点这里看明细（每笔从哪来、花到哪去）$/, function (s) { return s.replace(/^现在共 (\d+) 盏灯火 · 点这里看明细（每笔从哪来、花到哪去）$/, 'You have $1 lanterns · tap to see the ledger (where each came from and went)'); }],
    [/^累计签到 (\d+) 天$/, function (s) { return s.replace(/^累计签到 (\d+) 天$/, '$1 days checked in'); }],
    [/^名 · 累计 (\d+) 盏(?:，共 (\d+) 人上榜)?$/, function (s) {
      return s.replace(/^名 · 累计 (\d+) 盏(?:，共 (\d+) 人上榜)?$/, function (_, pts, tot) { return ' · ' + pts + ' lanterns total' + (tot ? ', ' + tot + ' on the board' : ''); });
    }],
    [/^连续 (\d+) 天$/, function (s) { return s.replace(/^连续 (\d+) 天$/, '$1-day streak'); }],
    [/^梦蝶 ×([\d.]+)$/, function (s) { return s.replace(/^梦蝶 ×([\d.]+)$/, 'Butterfly ×$1'); }],
    [/^一轮 (\d+) 天共$/, function (s) { return s.replace(/^一轮 (\d+) 天共$/, 'One round: $1 days,'); }],
  ];
  function lookup(key, fallback) {
    if (DICT[key]) return DICT[key];
    for (var i = 0; i < PAT.length; i++) {
      if (PAT[i][0].test(key)) return PAT[i][1](key);
    }
    return fallback;
  }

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
    var translated = lang === 'en' ? lookup(o.trim(), null) : null;
    var target = translated !== null ? translated : o;
    if (raw === target) {
      if (translated !== null && o.trim() !== target.trim()) textOrig.set(node, o);
      return;
    }
    if (translated !== null) textOrig.set(node, o);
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
      // 属性值可能由中文拼上数字（如「共 48 件」）；精确词典 + 锚定正则都翻，翻不了原样留
      var translated = lang === 'en' ? lookup(o.trim(), null) : null;
      var target = translated !== null ? translated : o;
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
    // 2026-12-16 站长定：胶囊只留「另一门语言」一枚按钮——中文站只给 EN（点去英文面），
    // 英文面只给 中（点回中文面）。当前语言那枚只是状态指示，留着既占地方又容易被当成可点。
    // 切换走 writeLang + reload，重建时 lang 已更新，自然换到反向的那一枚，不用事件里改 DOM。
    var toLang = lang === 'en' ? 'zh' : 'en';
    box.innerHTML = '<button type="button" class="zm-lang-btn" data-lang="' + toLang + '" title="Switch to ' +
      (toLang === 'en' ? 'English' : 'Chinese') + '">' + (toLang === 'en' ? 'EN' : '中') + '</button>';
    box.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-lang]') : null;
      if (!b) return;
      var v = b.getAttribute('data-lang');
      if (v === lang) return;
      // Umami 语言偏好（2026-12-18）：i18n.js 也用于独立页，这里不依赖 app.js 的 trackUmami；
      // Umami 上报带 keepalive，紧接着整页 reload 也不会丢。
      try {
        if (window.umami && typeof window.umami.track === 'function') {
          window.umami.track('lang_switch', { from: lang, to: v, path: location.pathname });
        }
      } catch (e) { /* 统计失败不影响切换 */ }
      // 2026-12-14 英文站口径：英文面只展示英文作品、详情正文也要切英文。
      // 以前非 /en 页无刷新换 DOM 只翻界面，已渲染的中文作品卡/中文正文会留在屏上；
      // 改为一律整页重载：地址切到 /en/...（或去掉 /en）后，服务端和接口按新语言重新出内容。
      writeLang(v);   // 先把地址栏换成目标语言前缀（/en/... ↔ /...）
      try { location.reload(); } catch (e2) { /* 忽略 */ }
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

  // 2026-12-23：i18n.js 改成 defer 加载（首屏瘦身）。defer 执行时 readyState 已是 interactive、
  // DOMContentLoaded 还没 dispatch —— 此时也要等它，start 的时机才和原来的同步版一致
  // （等 app.js 跑完首屏那一波再翻译/挂胶囊）。readyState 已是 complete 才直接 start。
  if (document.readyState === 'loading' || document.readyState === 'interactive') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();

  // 给业务模块读当前语言用（只暴露只读入口，别让外部改 lang 绕过同步）
  window.ZMI18n = {
    isEn: function () { return lang === 'en'; },
    lang: function () { return lang; },
    t: function (zh) { return lang === 'en' ? (DICT[zh] || zh) : zh; }
  };
})();
