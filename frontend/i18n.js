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
    // 2026-12-16：昵称改成留空必填、点「随机」才生成，placeholder / 按钮 / title 都换了整句
    '点「随机」生成，或自己填一个': 'Click "Random" to generate, or type your own',
    '随机生成一个昵称': 'Generate a random nickname',
    '随机': 'Random',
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
    '不收费，填一页资料，当场发布品牌橱窗':
      'Free to list — fill in one page and publish your brand showcase right away',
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
    '造梦星选公众号 ›': 'Dream Picks (WeChat) ›',
    '站点地图': 'Sitemap',
    '安装到桌面': 'Install to desktop',
    '小程序版体验更佳 ›': 'Better on Mini Program ›',
    'App 下载': 'Download App',
    '隐私政策': 'Privacy policy',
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
      'Websites, mini programs, AI agents, software and games made by independent developers and creators'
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
    '发现好站': 'Great Sites', '求职应聘': 'Job Hunting',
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
    '主题：按主题逛作品，每个主题都有编号，从最热的开始排':
      'Topics: browse works by topic, each numbered, hottest first',
    '← 回到主题': '← Back to topics',
    '今天逛什么': 'What to browse today',
    '发现：按平台和分类逛作品，iOS、安卓、小程序、游戏、效率工具都在这儿':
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
    [/^上架于\s*.+$/, function (s) { return s.replace(/^上架于\s*/, 'Listed '); }],
    [/^共\s*\d+\s*件\s*·\s*还有\s*\d+\s*件没逛过$/, function (s) {
      return s.replace(/^共\s*(\d+)\s*件\s*·\s*还有\s*(\d+)\s*件没逛过$/, '$1 works · $2 unseen');
    }],
    [/^点一下搜「.+$/, function (s) { return s.replace(/^点一下搜「(.+)」$/, 'Tap to search "$1"'); }],
    [/^看「.+$/, function (s) { return s.replace(/^看「(.+)」下的作品$/, 'Works under "$1"'); }],
    [/^共\s*\d+\s*件$/, function (s) { return s.replace(/^共\s*(\d+)\s*件$/, '$1 works'); }],
    [/^赞\d+\s*藏\d+\s*评\d+\s*访\d+$/, function (s) {
      return s.replace(/^赞(\d+)\s*藏(\d+)\s*评(\d+)\s*访(\d+)$/, 'L$1 S$2 C$3 V$4');
    }]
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

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();

  // 给业务模块读当前语言用（只暴露只读入口，别让外部改 lang 绕过同步）
  window.ZMI18n = {
    isEn: function () { return lang === 'en'; },
    lang: function () { return lang; },
    t: function (zh) { return lang === 'en' ? (DICT[zh] || zh) : zh; }
  };
})();
